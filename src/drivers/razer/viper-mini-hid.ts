import type { MouseLighting, MouseStatus } from "../mouse-types.ts";
import { VENDOR_ID } from "../vendors.ts";
import { openRazerDevice } from "./hid-open.ts";
import {
  RAZER_BUTTON_CONTROL_LABEL,
  RAZER_HYPERSHIFT_LAYER,
  RAZER_STANDARD_LAYER,
  VIPER_MINI_BUTTON_CONTROLS,
  VIPER_MINI_BUTTON_MAPPINGS,
  RAZER_READ,
  RAZER_REPORT_ID,
  RAZER_STORAGE,
  RAZER_STATUS,
  RAZER_TRANSACTION_ID_1F,
  RAZER_TRANSACTION_ID_3F,
  RazerProtocolError,
  decodeDpi,
  decodeFirmwareVersion,
  decodeLegacyPollingRate,
  decodeRazerResponse,
  decodeSerial,
  encodeRazerRequest,
  isRazerGetter,
  razerDecodeButtonMapping,
  razerDecodeDpiAction,
  razerDecodeKeyboardMapping,
  razerKeyLabel,
  razerButtonControlIndex,
  razerDecodeKeymapTable,
  razerReadButtonMappingCommand,
  razerReadKeymapTableCommand,
  razerSetButtonMappingCommand,
  razerSetKeyboardMappingCommand,
  razerSetDpiCommand,
  razerSetExtendedEffectCommand,
  razerSetLegacyPollingCommand,
  type RazerButtonControl,
  type RazerButtonMapping,
  type RazerCommand,
  type RazerExtendedEffect,
  type RazerKeyAction,
  type RazerReactiveSpeed,
} from "@openmouse/protocol/razer";

export const VIPER_MINI_PRODUCT_ID = 0x008a;

/**
 * Transaction id used by openrazer's legacy group (Viper / Viper Ultimate);
 * kept separate from `0x1f`, verified on the newer Viper V3 Pro firmware.
 */
export const VIPER_MINI_TRANSACTION_ID = 0xff;

/**
 * Class `0x02` is the exception to this model's legacy ids: its button-mapping
 * commands only answer on `0x1f`, the id the Viper V3 Pro family uses.
 *
 * Verified on a Viper Mini on firmware v1.3. Reading the back button answered
 * `01 01 04` (mouse button 4) under `0x1f`, and writing `0c 01 01` (Hypershift)
 * to the DPI button plus keyboard actions to the side buttons under the same id
 * changed what the hardware physically sent — confirmed with `wev`, not by
 * read-back alone. Unlike the V3 Pro, whose class `0x02` write silently no-ops
 * on `0x1f` and needs `RAZER_BUTTON_TRANSACTION_ID`, this firmware persists the
 * write on `0x1f`, which is what this client sends every command with.
 */
export const VIPER_MINI_KEYMAP_TRANSACTION_ID = RAZER_TRANSACTION_ID_1F;

// Openrazer reads DPI with the no-store byte and writes with the storage byte.
export const VIPER_MINI_DPI_READ: RazerCommand = {
  commandClass: 0x04,
  commandId: 0x85,
  dataSize: 0x07,
  args: [0x00],
};

// Wired-only, so the legacy polling command (a divisor of 1000) covers every rate.
const RATES_WIRED: readonly number[] = [125, 500, 1000];
const DPI_MIN = 100;
const DPI_MAX = 8500;
const RESPONSE_DELAY_MS = 100;
const RESPONSE_ATTEMPTS = 6;
// A stale reply has to be read out of the buffer before the right one arrives,
// so each exchange gets this many sends before it gives up.
const SEND_ATTEMPTS = 3;
// Let the mouse finish one class `0x02` read before asking the next.
const PROBE_GAP_MS = 20;
// Keymap reads are polled on the shared cadence: the mouse needs the same
// settle between feature reports here as everywhere else, and asking faster
// gets its previous answer back instead of the new one.
const KEYMAP_POLL_MS = RESPONSE_DELAY_MS;
const KEYMAP_ATTEMPTS = RESPONSE_ATTEMPTS;
// Controls left unresolved by a probe are retried a couple at a time on later
// status reads, so a stubborn one cannot stall every refresh.
const PROBE_RETRY_LIMIT = 2;
// A write lands in flash before the next read reflects it; reading instantly
// answers with the old action and reads as a refused change.
const KEYMAP_SETTLE_MS = 60;

const VIPER_MINI_LIGHTING_ZONE = "Logo";

const VIPER_MINI_EFFECT_MODES = [
  "Off",
  "Spectrum",
  "Static",
  "Reactive",
  "Breathing random",
  "Breathing single",
  "Breathing dual",
] as const satisfies readonly MouseLighting["modes"][number][];

const VIPER_MINI_COLOR_MODES = ["Static", "Reactive", "Breathing single", "Breathing dual"] as const satisfies readonly MouseLighting["modes"][number][];
const VIPER_MINI_DUAL_COLOR_MODES = ["Breathing dual"] as const satisfies readonly MouseLighting["modes"][number][];
const VIPER_MINI_REACTIVE_MODES = ["Reactive"] as const satisfies readonly MouseLighting["modes"][number][];
const VIPER_MINI_REACTIVE_SPEEDS = [1, 2, 3, 4] as const;

/**
 * Razer's lighting writes answer on the legacy 0x3f transaction id, unlike this
 * mouse's DPI and polling reads, which verified 0xff. A mismatch is silent: the
 * mouse never replies and the write times out.
 */
export const VIPER_MINI_EFFECT_TRANSACTION_ID = RAZER_TRANSACTION_ID_3F;

/**
 * Razer exposes its control channel on the interface whose only collection is
 * Generic Desktop Mouse. Every other interface either belongs to a different
 * function or is a protected collection the browser will not talk to.
 */
function isControlInterface(device: HIDDevice): boolean {
  const [collection, ...rest] = device.collections;
  return rest.length === 0 && collection?.usagePage === 0x01 && collection?.usage === 0x02;
}

/**
 * Razer's extended effect list is a superset of Synapse's modes; only the
 * single-colour breathing mode maps to a different id (a colour tuple of zeroes
 * instead of its own id).
 */
export function viperMiniLightingEffect(
  lighting: Pick<MouseLighting, "mode">,
): RazerExtendedEffect | null {
  switch (lighting.mode) {
    case "Off":
      return "off";
    case "Spectrum":
      return "spectrum";
    case "Static":
      return "static";
    case "Reactive":
      return "reactive";
    case "Breathing random":
      return "breathing-random";
    case "Breathing single":
      return "breathing-single";
    case "Breathing dual":
      return "breathing-dual";
    default:
      return null;
  }
}

export class RazerViperMiniHidClient {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly staticReads = new Map<string, Promise<Uint8Array | null>>();

  /**
   * Razer exposes no way to read the current effect back, so the driver keeps
   * the last value it wrote here, mirroring how Synapse's settings window
   * starts from whatever it last applied rather than from the device.
   */
  private lighting: MouseLighting | null = null;

  /**
   * Button mappings as last read or written. Read once per connection rather
   * than on every status poll, the same way the Viper V3 Pro client caches
   * them, and refreshed from each write it confirms.
   */
  private buttonMappings: Record<string, string> | null = null;
  private buttonMappingsKnown = false;
  private hypershiftMappings: Record<string, string> | null = null;
  /**
   * One probe at a time. The panel can ask for status while a previous read is
   * still in flight, and two interleaved probes answer each other's reads —
   * which is how one layer ends up holding the first few controls and the other
   * the rest.
   */
  private probing: Promise<void> | null = null;

  readonly device: HIDDevice;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === VENDOR_ID.razer
      && device.productId === VIPER_MINI_PRODUCT_ID
      && isControlInterface(device);
  }

  async open(): Promise<void> {
    // On Linux "Failed to open the device" means the hidraw node for 1532:008a
    // is root-owned or the razermouse kernel driver claimed the interface.
    // Fix: udev rule granting plugdev access to that vendor/product, then
    // `sudo rmmod razermouse`. On macOS the same message means the browser
    // lacks Input Monitoring permission — see `openRazerDevice`.
    await openRazerDevice(this.device);
  }

  async close(): Promise<void> {
    this.staticReads.clear();
    this.buttonMappings = null;
    this.buttonMappingsKnown = false;
    this.hypershiftMappings = null;
    if (this.device.opened) await this.device.close();
  }

  displayName(): string {
    return this.device.productName || "Razer Viper Mini";
  }

  isWireless(): boolean {
    return false;
  }

  maxDpi(): number {
    return DPI_MAX;
  }

  getSupportedPollingRates(): number[] {
    return [...RATES_WIRED];
  }

  /** Every whole value, because the control validates entries against this list. */
  getDpiOptions(): number[] {
    const options: number[] = [];
    for (let dpi = DPI_MIN; dpi <= this.maxDpi(); dpi += 1) options.push(dpi);
    return options;
  }

  async readStatus(): Promise<MouseStatus> {
    await this.open();
    const firmware = await this.once("firmware", () => this.request(RAZER_READ.firmware));
    if (!firmware) throw new Error("The mouse did not report a firmware version.");
    const serial = await this.once("serial", () => this.request(RAZER_READ.serial).catch(() => null));
    const dpi = decodeDpi(await this.request(VIPER_MINI_DPI_READ));
    const pollingRateHz = decodeLegacyPollingRate(await this.request(RAZER_READ.pollingRate));
    const buttonMappings = await this.currentButtonMappings();
    const hypershiftMappings = this.hypershiftMappings;
    return {
      brand: "Razer",
      name: this.displayName(),
      ui: {
        family: "razer",
        settingsReady: true,
        valuesVerified: true,
        hideUnsupportedPollingRates: true,
        // No lift-off or sensor-processing command is confirmed, so neither
        // control is offered rather than offered and left inert.
        hideProcessingCard: true,
        defaultDisplayName: "Viper Mini",
      },
      // Wired-only model: openrazer exposes no battery attribute, so neither
      // the level nor the charging query is sent.
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: dpi.x,
      dpiY: dpi.y,
      supportsSeparateDpiAxes: true,
      pollingRateHz,
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: null,
      connectionType: "Wired",
      connectionDetail: "Wired USB",
      unitId: serial ? decodeSerial(serial) : null,
      razerButtonMappings: buttonMappings ?? undefined,
      razerHypershiftMappings: hypershiftMappings ?? undefined,
      razerHypershiftWritable: true,
      // Hypershift is included here and only here — see VIPER_MINI_BUTTON_MAPPINGS.
      razerButtonOptions: [...VIPER_MINI_BUTTON_MAPPINGS],
      liftOffDistance: null,
      supportedLiftOffDistances: [],
      lighting: this.lightingFromCache(),
      firmware: [`Mouse ${decodeFirmwareVersion(firmware)}`],
    };
  }

  async setDpi(dpi: number, dpiY: number = dpi): Promise<number> {
    const ceiling = this.maxDpi();
    for (const value of [dpi, dpiY]) {
      if (!Number.isInteger(value) || value < DPI_MIN || value > ceiling) {
        throw new Error(`DPI must be a whole number between ${DPI_MIN} and ${ceiling.toLocaleString("en-US")}.`);
      }
    }
    await this.request(razerSetDpiCommand(dpi, dpiY));
    const confirmed = decodeDpi(await this.request(VIPER_MINI_DPI_READ));
    if (confirmed.x !== dpi || confirmed.y !== dpiY) {
      throw new Error(`The mouse kept ${confirmed.x.toLocaleString("en-US")} DPI instead of ${dpi.toLocaleString("en-US")}.`);
    }
    return confirmed.x;
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    if (!this.getSupportedPollingRates().includes(pollingRateHz)) {
      throw new Error(`This mouse does not support ${pollingRateHz.toLocaleString("en-US")} Hz on this connection.`);
    }
    await this.request(razerSetLegacyPollingCommand(pollingRateHz));
    const confirmed = decodeLegacyPollingRate(await this.request(RAZER_READ.pollingRate));
    if (confirmed !== pollingRateHz) {
      throw new Error(`The mouse kept ${confirmed.toLocaleString("en-US")} Hz instead of ${pollingRateHz.toLocaleString("en-US")} Hz.`);
    }
    return confirmed;
  }

  /**
   * Every control's current mapping, keyed by control name. Null when the class
   * refuses every read, so the Buttons card is hidden outright rather than
   * rendered empty.
   *
   * The button behind the scroll wheel is included: this firmware keeps a keyboard action in it
   * (`02 02 00 73`, F24) rather than the sensitivity toggle the V3 Pro uses, so
   * it behaves like any other cross-assignable control here.
   */
  async readButtonMappings(layer: number = RAZER_STANDARD_LAYER): Promise<Record<string, string> | null> {
    return (await this.probeButtonMappings(layer)).mappings;
  }

  /**
   * The whole keymap for one layer in a single reply, or null when the model
   * does not answer `0x8e` or answers a shape this driver does not recognise.
   */
  private async readKeymapTable(layer: number): Promise<Map<number, string> | null> {
    const reply = await this.request(
      razerReadKeymapTableCommand(RAZER_STORAGE, layer),
      VIPER_MINI_KEYMAP_TRANSACTION_ID,
      false,
      // The reply echoes profile, an unused byte and the layer.
      (packet) => packet[8] === RAZER_STORAGE && packet[10] === layer,
    ).catch(() => null);
    return reply ? razerDecodeKeymapTable(reply, RAZER_STORAGE, layer) : null;
  }

  /**
   * Reads every control one at a time, with a short gap between them.
   *
   * Firing them together lost rows on hardware: the mouse needs a moment
   * between feature reports, and the reads that lost that race came back as
   * another control's reply. `complete` stays false when any control did not
   * resolve, which makes the next status read probe again instead of caching a
   * map that is missing buttons.
   */
  private async probeButtonMappings(layer: number): Promise<{ mappings: Record<string, string> | null; complete: boolean }> {
    // One read of the whole table when the firmware offers it; twelve one at a
    // time only as a fallback, since that is what makes the card slow to fill.
    const table = await this.readKeymapTable(layer);
    if (table) {
      const mappings: Record<string, string> = {};
      let complete = true;
      for (const control of VIPER_MINI_BUTTON_CONTROLS) {
        const label = table.get(razerButtonControlIndex(control));
        if (label) mappings[control] = label;
        else complete = false;
      }
      if (complete || Object.keys(mappings).length > 0) return { mappings, complete };
    }
    const mappings: Record<string, string> = {};
    let complete = true;
    for (const control of VIPER_MINI_BUTTON_CONTROLS) {
      const reply = await this.readControlMapping(control, layer);
      const mapping = reply ? razerDecodeButtonMapping(reply) : null;
      if (mapping) {
        mappings[control] = mapping;
      } else {
        // A key assignment encodes as type 0x02, which the mouse-action
        // decoder reports as unknown. Reading it here keeps the row in the
        // panel instead of silently dropping the control from the card.
        const key = reply ? razerDecodeKeyboardMapping(reply) : null;
        if (key) {
          mappings[control] = razerKeyLabel(key);
        } else {
          // The wheel-side button's factory job is a DPI step, not a key — that is
          // why it reads as an unfamiliar type on a mouse nobody has remapped.
          const dpi = reply ? razerDecodeDpiAction(reply) : null;
          if (dpi) mappings[control] = dpi;
          else complete = false;
        }
      }
      await this.delay(PROBE_GAP_MS);
    }
    return { mappings: Object.keys(mappings).length > 0 ? mappings : null, complete };
  }

  /** Runs a probe, or waits for the one already running instead of starting a
   *  second that would answer its own reads. */
  private async probeOnce(probe: () => Promise<void>): Promise<void> {
    if (!this.probing) {
      this.probing = probe().finally(() => {
        this.probing = null;
      });
    }
    await this.probing;
  }

  /**
   * One control's reply, retried once.
   *
   * A reply is only accepted when it echoes the control that was asked for: the
   * class answers whatever it is still holding, so a stale packet decodes as
   * some other button's action and would otherwise be filed under the wrong row.
   */
  private async readControlMapping(control: RazerButtonControl, layer: number): Promise<Uint8Array | null> {
    const command = razerReadButtonMappingCommand(control, layer);
    const expected = command.args?.[1];
    // The reply's second argument echoes the control that was asked for. Reads
    // are not re-sent while the mouse is still emptying its buffer — one send,
    // and every reply before ours is discarded.
    const accept = expected === undefined ? undefined : (packet: Uint8Array) => packet[9] === expected;
    const fast = await this.request(
      command,
      VIPER_MINI_KEYMAP_TRANSACTION_ID,
      false,
      accept,
      { delay: KEYMAP_POLL_MS, attempts: KEYMAP_ATTEMPTS },
    ).catch(() => null);
    if (fast) return fast;
    // Second chance on the slower budget: right after a write the mouse can be
    // slower than the fast window, and giving up there reads as a timeout.
    return await this.request(command, VIPER_MINI_KEYMAP_TRANSACTION_ID, false, accept).catch(() => null);
  }

  /**
   * Probes once, then trusts what `setButtonMapping` leaves behind.
   *
   * A short map is read again before it is cached: a control whose action is
   * genuinely unknown decodes to nothing, but so does one whose read failed, and
   * caching the second case would hide a row for the rest of the session.
   */
  private async currentButtonMappings(): Promise<Record<string, string> | null> {
    if (!this.buttonMappingsKnown) {
      await this.probeOnce(async () => {
        const { mappings, complete } = await this.probeButtonMappings(RAZER_STANDARD_LAYER);
        this.buttonMappings = mappings ?? this.buttonMappings;
        this.buttonMappingsKnown = complete || Object.keys(mappings ?? {}).length >= VIPER_MINI_BUTTON_CONTROLS.length;
      });
      return this.buttonMappings;
    }
    // Nothing missing: nothing to do.
    const missing = VIPER_MINI_BUTTON_CONTROLS.filter((control) => this.buttonMappings?.[control] === undefined);
    if (missing.length === 0) return this.buttonMappings;
    // Fill in a couple of the gaps per refresh. Reading the whole map again on
    // every status poll is what made the panel crawl while one control stubbornly
    // failed to answer.
    for (const control of missing.slice(0, PROBE_RETRY_LIMIT)) {
      const reply = await this.readControlMapping(control, RAZER_STANDARD_LAYER);
      if (!reply) continue;
      const mapping = razerDecodeButtonMapping(reply);
      const key = mapping ? null : razerDecodeKeyboardMapping(reply);
      if (mapping) this.buttonMappings = { ...this.buttonMappings, [control]: mapping };
      else if (key) this.buttonMappings = { ...this.buttonMappings, [control]: razerKeyLabel(key) };
    }
    return this.buttonMappings;
  }

  /**
   * What this session has written to the Hypershift layer — never a read.
   *
   * The class `0x02` read ignores the layer argument and answers with whichever
   * layer was written last, so a read of Hypershift returns the Standard value
   * and would misrepresent the layer as untouched. Only writes are known, and
   * the behaviour itself (holding the modifier) is the proof.
   */
  async readHypershiftMappings(): Promise<Record<string, string> | null> {
    return this.hypershiftMappings;
  }

  private forgetBeforeWrite(control: RazerButtonControl, layer: number): boolean {
    const known = this.buttonMappingsKnown;
    if (layer === RAZER_STANDARD_LAYER) {
      this.buttonMappingsKnown = false;
    } else if (this.hypershiftMappings) {
      const { [control]: _dropped, ...rest } = this.hypershiftMappings;
      this.hypershiftMappings = Object.keys(rest).length > 0 ? rest : null;
    }
    return known;
  }

  /**
   * Sets one control's mapping and confirms it by reading the same control back.
   * The confirmation is the point: on this firmware a write is stored whatever
   * it contains, so a status-only check would happily ship a mapping the buttons
   * do not follow.
   */
  async setButtonMapping(
    control: RazerButtonControl,
    mapping: RazerButtonMapping,
    layer: number = RAZER_STANDARD_LAYER,
  ): Promise<RazerButtonMapping> {
    // The command object carries the V3 Pro's transaction id, but this client
    // passes its own to every exchange and that one wins on the wire.
    const known = this.forgetBeforeWrite(control, layer);
    await this.request(razerSetButtonMappingCommand(control, mapping, layer), VIPER_MINI_KEYMAP_TRANSACTION_ID);
    await this.delay(KEYMAP_SETTLE_MS);
    const reply = await this.readControlMapping(control, layer);
    const confirmed = reply ? razerDecodeButtonMapping(reply) : null;
    if (confirmed !== mapping) {
      throw new Error(
        `The mouse kept ${confirmed ?? "an unrecognised mapping"} for ${RAZER_BUTTON_CONTROL_LABEL[control]} instead of ${mapping}.`,
      );
    }
    if (known && layer === RAZER_STANDARD_LAYER) {
      this.buttonMappings = { ...this.buttonMappings, [control]: confirmed };
      this.buttonMappingsKnown = true;
    }
    if (layer === RAZER_HYPERSHIFT_LAYER) {
      this.hypershiftMappings = { ...this.hypershiftMappings, [control]: confirmed };
    }
    return confirmed;
  }

  /**
   * Assigns a keyboard key to a control and confirms it by read-back, the same
   * way `setButtonMapping` does — the firmware stores any bytes it is handed, so
   * only a read that shows the key back proves the assignment took.
   *
   * Returns the label the panel shows for the assignment (`Ctrl+F13`).
   */
  async setKeyboardMapping(
    control: RazerButtonControl,
    key: RazerKeyAction,
    layer: number = RAZER_STANDARD_LAYER,
  ): Promise<string> {
    const known = this.forgetBeforeWrite(control, layer);
    await this.request(razerSetKeyboardMappingCommand(control, key, layer), VIPER_MINI_KEYMAP_TRANSACTION_ID);
    await this.delay(KEYMAP_SETTLE_MS);
    const reply = await this.readControlMapping(control, layer);
    const confirmed = reply ? razerDecodeKeyboardMapping(reply) : null;
    const label = razerKeyLabel(key);
    if (!confirmed || confirmed.mods !== key.mods || confirmed.usage !== key.usage) {
      throw new Error(
        `The mouse kept ${confirmed ? razerKeyLabel(confirmed) : "a mouse action"} for ${RAZER_BUTTON_CONTROL_LABEL[control]} instead of ${label}.`,
      );
    }
    if (known && layer === RAZER_STANDARD_LAYER) {
      this.buttonMappings = { ...this.buttonMappings, [control]: label };
      this.buttonMappingsKnown = true;
    }
    if (layer === RAZER_HYPERSHIFT_LAYER) {
      this.hypershiftMappings = { ...this.hypershiftMappings, [control]: label };
    }
    return label;
  }

  /**
   * Writes a lighting zone. The effect commands have no read back, so unlike
   * DPI and polling there is nothing to confirm against; the value written is
   * cached and returned as the current state.
   */
  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    await this.open();
    if (lighting.zone !== VIPER_MINI_LIGHTING_ZONE) {
      throw new Error(`This mouse has no "${lighting.zone}" lighting zone.`);
    }
    const effect = viperMiniLightingEffect(lighting);
    if (!effect) throw new Error("Pick an effect first.");
    if (lighting.speed !== null && !VIPER_MINI_REACTIVE_SPEEDS.some((speed) => speed === lighting.speed)) {
      throw new Error(`Unknown reactive speed ${lighting.speed}.`);
    }
    const options: { color?: string; color2?: string; speed?: RazerReactiveSpeed } = {};
    if (lighting.color !== null) options.color = lighting.color;
    if (lighting.color2 !== null) options.color2 = lighting.color2;
    if (lighting.speed !== null) options.speed = lighting.speed as RazerReactiveSpeed;
    await this.request(razerSetExtendedEffectCommand(effect, options), VIPER_MINI_EFFECT_TRANSACTION_ID, true);
    this.lighting = { ...lighting };
    return this.lighting;
  }

  private lightingFromCache(): MouseLighting {
    this.lighting ??= {
      zone: VIPER_MINI_LIGHTING_ZONE,
      modes: VIPER_MINI_EFFECT_MODES,
      mode: null,
      color: null,
      color2: null,
      colorModes: VIPER_MINI_COLOR_MODES,
      dualColorModes: VIPER_MINI_DUAL_COLOR_MODES,
      reactiveModes: VIPER_MINI_REACTIVE_MODES,
      speeds: VIPER_MINI_REACTIVE_SPEEDS,
      speed: null,
      writeOnly: true,
    };
    return this.lighting;
  }

  private once(key: string, read: () => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
    const pending = this.staticReads.get(key);
    if (pending) return pending;
    const started = read();
    this.staticReads.set(key, started);
    started.catch(() => this.staticReads.delete(key));
    return started;
  }

  private async request(
    command: RazerCommand,
    transactionId: number = VIPER_MINI_TRANSACTION_ID,
    requireAck = false,
    /** Rejects a reply that answers this command but not the thing asked for. */
    accept?: (packet: Uint8Array) => boolean,
    timing: { delay: number; attempts: number } = { delay: RESPONSE_DELAY_MS, attempts: RESPONSE_ATTEMPTS },
  ): Promise<Uint8Array> {
    const run = this.queue.then(
      () => this.exchange(command, transactionId, requireAck, accept, timing),
      () => this.exchange(command, transactionId, requireAck, accept, timing),
    );
    this.queue = run.catch(() => undefined);
    return await run;
  }

  /**
   * One send, then reads until the reply for that command arrives.
   *
   * A stale reply is retried by sending again rather than thrown: this firmware
   * leaves the answer to an earlier, timed-out exchange in the buffer, and a
   * read that arrives after it belongs to the next command. Observed on a Viper
   * Mini where a polling-rate write was answered with a `0x05`/`0x81` profile
   * reply left over from a read the app had already given up on, reporting
   * "Class 0x00 command 0x05 was answered by a different command" and failing a
   * write that had in fact landed.
   */
  private async exchange(
    command: RazerCommand,
    transactionId: number,
    requireAck: boolean,
    accept?: (packet: Uint8Array) => boolean,
    timing: { delay: number; attempts: number } = { delay: RESPONSE_DELAY_MS, attempts: RESPONSE_ATTEMPTS },
  ): Promise<Uint8Array> {
    await this.open();
    const request = encodeRazerRequest(command, transactionId);
    const getter = isRazerGetter(command);
    // A getter can be asked again for free; a setter cannot, because a second
    // send could apply the write twice.
    const sends = getter ? SEND_ATTEMPTS : 1;
    for (let attempt = 0; attempt < sends; attempt += 1) {
      await this.device.sendFeatureReport(RAZER_REPORT_ID, request);
      const reply = await this.awaitReply(command, accept, timing);
      if (reply) return reply;
      // A lost acknowledgement is not a failed write: every setter on this
      // client confirms through a read of its own afterwards, so the ack is
      // never what proves it. Reporting the lost ack here is what turned a
      // stored button mapping into "Class 0x02 command 0x0c was answered by a
      // different command".
      if (!getter) {
        if (requireAck) throw new Error("The mouse did not confirm the change. Try again.");
        return new Uint8Array(0);
      }
    }
    throw new Error("The mouse kept answering an earlier command — replug it and try again.");
  }

  /**
   * Reads up to the response budget for one send. Returns null when the reply
   * was corrupt, belonged to an earlier exchange, or the budget ran out on busy
   * statuses — all cases where the caller should send again rather than fail.
   */
  private async awaitReply(
    command: RazerCommand,
    accept?: (packet: Uint8Array) => boolean,
    timing: { delay: number; attempts: number } = { delay: RESPONSE_DELAY_MS, attempts: RESPONSE_ATTEMPTS },
  ): Promise<Uint8Array | null> {
    for (let attempt = 0; attempt < timing.attempts; attempt += 1) {
      await this.delay(timing.delay);
      const reply = this.copyDataView(await this.device.receiveFeatureReport(RAZER_REPORT_ID));
      try {
        const args = decodeRazerResponse(reply, command);
        // The class answers for every control, so a reply addressed to this
        // command can still be the previous control's answer. Polling again
        // only returns that same packet, so hand back null and let the caller
        // send again — the re-send is what makes the mouse flush its queue and
        // answer the command we actually asked.
        if (accept && !accept(reply)) return null;
        if (this.isMappingRead(command) && command.args?.some((byte, i) => args[i] !== byte)) return null;
        return args;
      } catch (error) {
        if (!(error instanceof RazerProtocolError)) throw error;
        if (error.status === RAZER_STATUS.busy) continue;
        // A bad checksum or length carries no status, so it is transport
        // corruption rather than an answer the mouse decided on.
        if (error.status === null) return null;
        // Repeating a getter is free. A setter is not: re-sending it could
        // apply the write twice, so it keeps reading for its own ack instead.
        if (error.stale) {
          if (isRazerGetter(command)) return null;
          continue;
        }
        throw error;
      }
    }
    return null;
  }

  private isMappingRead(command: RazerCommand): boolean {
    return command.commandClass === RAZER_READ.buttonMapping.commandClass && command.commandId === RAZER_READ.buttonMapping.commandId;
  }

  private copyDataView(view: DataView): Uint8Array {
    return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
  }
}
