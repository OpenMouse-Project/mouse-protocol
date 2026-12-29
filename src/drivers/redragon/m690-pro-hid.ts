import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.js";
import {
  REDRAGON_M690_PRO_BLOCK_REPORT_ID,
  REDRAGON_M690_PRO_BUTTONS,
  REDRAGON_M690_PRO_BUTTON_OPTIONS,
  REDRAGON_M910_KS_BUTTON_OPTIONS,
  REDRAGON_M690_PRO_BUTTONS_LENGTH,
  REDRAGON_M690_PRO_BUTTONS_TRAILER,
  REDRAGON_M690_PRO_CMD_IDENTIFY,
  REDRAGON_M690_PRO_CMD_LINK,
  REDRAGON_M690_PRO_CMD_STATUS,
  REDRAGON_M690_PRO_COMMAND_REPORT_ID,
  REDRAGON_M690_PRO_CONFIG_LENGTH,
  REDRAGON_M690_PRO_DPI_LABELS,
  REDRAGON_M910_KS_BUTTONS,
  REDRAGON_M910_KS_DEVICE_ID,
  REDRAGON_M910_KS_DPI_LABELS,
  REDRAGON_M910_KS_EFFECT_BREATHING,
  REDRAGON_M910_KS_EFFECT_COLORFUL_STEADY,
  REDRAGON_M910_KS_EFFECT_FLICKER,
  REDRAGON_M910_KS_EFFECT_NEON,
  REDRAGON_M910_KS_EFFECT_OFF,
  REDRAGON_M910_KS_EFFECT_STEADY,
  REDRAGON_M910_KS_EFFECT_STREAMING,
  REDRAGON_M910_KS_EFFECT_TAIL,
  REDRAGON_M910_KS_EFFECT_TWINKLE,
  REDRAGON_M910_KS_EFFECT_WAVE,
  REDRAGON_M690_PRO_EFFECT_BREATHING,
  REDRAGON_M690_PRO_EFFECT_STEADY,
  REDRAGON_M690_PRO_EFFECT_STREAMING,
  REDRAGON_M690_PRO_POLLING_RATES,
  REDRAGON_M690_PRO_PRODUCTS,
  REDRAGON_M690_PRO_STAGE_COUNT,
  REDRAGON_M690_PRO_USAGE,
  REDRAGON_M690_PRO_USAGE_PAGE,
  REDRAGON_M690_PRO_VENDOR_ID,
  redragonM690ProCheckBlock,
  redragonM690ProCheckCommandReply,
  redragonM690ProDecodeButtons,
  redragonM690ProDecodeConfig,
  redragonM690ProDecodeIdentity,
  redragonM690ProDecodeLink,
  redragonM690ProDecodeStatus,
  redragonM690ProEncodeBlockWrite,
  redragonM690ProEncodeCommand,
  redragonM690ProIsEmptyButtonBlock,
  redragonM690ProNearestDpi,
  redragonM690ProWithActiveStage,
  redragonM690ProWithButtonAction,
  redragonM690ProWithLighting,
  redragonM690ProWithPollingRate,
  redragonM690ProWithStageColor,
  redragonM690ProWithStageDpi,
  redragonM910KsDecodeLighting,
  redragonM910KsWithLighting,
  type RedragonM690ProConfig,
  type RedragonM690ProLightingChange,
  type RedragonM690ProProduct,
  type RedragonM690ProRgb,
  type RedragonM910KsEffect,
  type RedragonM910KsLightingChange,
} from "@openmouse/protocol/redragon";
import {
  SINOWEALTH_CMD_LINK,
  SINOWEALTH_CMD_STATUS,
  SINOWEALTH_CONFIG_LENGTH,
  SINOWEALTH_KILONOVA_3335IC,
  SINOWEALTH_M690_PRO,
  sinowealthDecodeKilonovaConfig,
  sinowealthDecodeLink,
  sinowealthDecodeStatus,
  sinowealthDeviceOfBlock,
  sinowealthWithKilonovaActiveStage,
  sinowealthWithKilonovaPollingRate,
  sinowealthWithKilonovaStageDpi,
} from "@openmouse/protocol/sinowealth";

/** The vendor app reads an answer 50-60 ms after sending its command; match it. */
const COMMAND_DELAY_MS = 60;
/** Block reads are re-requested a few times before giving up; writes never are. */
const READ_ATTEMPTS = 3;
const READ_RETRY_DELAY_MS = 150;
/** The vendor app leaves 150-400 ms between the settings and button block writes. */
const BLOCK_WRITE_SETTLE_MS = 200;

const MODE_STATIC: MouseLightingMode = "Static";
const MODE_WAVE: MouseLightingMode = "Wave";
const MODE_BREATHING: MouseLightingMode = "Breathing random";
const MODE_OFF: MouseLightingMode = "Off";
const MODE_SPECTRUM: MouseLightingMode = "Spectrum";
const MODE_CHASE: MouseLightingMode = "Chase";
const MODE_NEON: MouseLightingMode = "Neon";
const MODE_CYCLING: MouseLightingMode = "Cycling";
const MODE_FLICKER: MouseLightingMode = "Cycling Flash";
const MODE_TWINKLE: MouseLightingMode = "Single Flash";
const LIGHTING_MODES: readonly MouseLightingMode[] = [MODE_STATIC, MODE_WAVE, MODE_BREATHING, MODE_OFF];
const M910_KS_LIGHTING_MODES: readonly MouseLightingMode[] = [
  MODE_SPECTRUM,
  MODE_STATIC,
  MODE_BREATHING,
  MODE_CHASE,
  MODE_NEON,
  MODE_CYCLING,
  MODE_FLICKER,
  MODE_TWINKLE,
  MODE_WAVE,
  MODE_OFF,
];
const M910_KS_EFFECT_FOR_MODE: Partial<Record<MouseLightingMode, RedragonM910KsEffect>> = {
  [MODE_OFF]: REDRAGON_M910_KS_EFFECT_OFF,
  [MODE_SPECTRUM]: REDRAGON_M910_KS_EFFECT_STREAMING,
  [MODE_STATIC]: REDRAGON_M910_KS_EFFECT_STEADY,
  [MODE_BREATHING]: REDRAGON_M910_KS_EFFECT_BREATHING,
  [MODE_CHASE]: REDRAGON_M910_KS_EFFECT_TAIL,
  [MODE_NEON]: REDRAGON_M910_KS_EFFECT_NEON,
  [MODE_CYCLING]: REDRAGON_M910_KS_EFFECT_COLORFUL_STEADY,
  [MODE_FLICKER]: REDRAGON_M910_KS_EFFECT_FLICKER,
  [MODE_TWINKLE]: REDRAGON_M910_KS_EFFECT_TWINKLE,
  [MODE_WAVE]: REDRAGON_M910_KS_EFFECT_WAVE,
};
const M910_KS_MODE_FOR_EFFECT: Readonly<Record<number, MouseLightingMode>> = {
  [REDRAGON_M910_KS_EFFECT_OFF]: MODE_OFF,
  [REDRAGON_M910_KS_EFFECT_STREAMING]: MODE_SPECTRUM,
  [REDRAGON_M910_KS_EFFECT_STEADY]: MODE_STATIC,
  [REDRAGON_M910_KS_EFFECT_BREATHING]: MODE_BREATHING,
  [REDRAGON_M910_KS_EFFECT_TAIL]: MODE_CHASE,
  [REDRAGON_M910_KS_EFFECT_NEON]: MODE_NEON,
  [REDRAGON_M910_KS_EFFECT_COLORFUL_STEADY]: MODE_CYCLING,
  [REDRAGON_M910_KS_EFFECT_FLICKER]: MODE_FLICKER,
  [REDRAGON_M910_KS_EFFECT_TWINKLE]: MODE_TWINKLE,
  [REDRAGON_M910_KS_EFFECT_WAVE]: MODE_WAVE,
};
const M910_KS_REACTIVE_MODES: readonly MouseLightingMode[] = [
  MODE_SPECTRUM,
  MODE_BREATHING,
  MODE_CHASE,
  MODE_NEON,
  MODE_FLICKER,
  MODE_TWINKLE,
  MODE_WAVE,
];
const M910_KS_NO_BRIGHTNESS_EFFECTS = new Set<number>([
  REDRAGON_M910_KS_EFFECT_OFF,
  REDRAGON_M910_KS_EFFECT_TAIL,
]);
const M910_KS_NO_SPEED_EFFECTS = new Set<number>([
  REDRAGON_M910_KS_EFFECT_OFF,
  REDRAGON_M910_KS_EFFECT_STEADY,
  REDRAGON_M910_KS_EFFECT_COLORFUL_STEADY,
]);
/** The vendor sliders' five positions (Cfg.ini `LightUI`/`SpeedUI` 0-4); brightness 0 is Off. */
const BRIGHTNESS_PERCENT = [25, 50, 75, 100] as const;
const SPEEDS = [1, 2, 3, 4, 5] as const;
/**
 * Shown for effects without a speed (Static, Off) so that switching to Wave or
 * Breathing starts from a selected value: the factory speed byte 2, shown as 3.
 */
const DEFAULT_SPEED = 3;
/**
 * Shown when the stored brightness is 0 (Off, or an effect saved dark) so
 * that switching to an effect starts from a selected value, and written when
 * an effect stored at 0 is selected without one.
 */
const DEFAULT_BRIGHTNESS = 50;
const LIGHTING_EFFECT_FOR_MODE: Partial<Record<MouseLightingMode, RedragonM690ProLightingChange["effect"]>> = {
  [MODE_STATIC]: REDRAGON_M690_PRO_EFFECT_STEADY,
  [MODE_OFF]: REDRAGON_M690_PRO_EFFECT_STEADY,
  [MODE_WAVE]: REDRAGON_M690_PRO_EFFECT_STREAMING,
  [MODE_BREATHING]: REDRAGON_M690_PRO_EFFECT_BREATHING,
};

function hasVendorReports(collections: readonly HIDCollectionInfo[], found = new Set<number>()): Set<number> {
  for (const collection of collections) {
    if (collection.usagePage === REDRAGON_M690_PRO_USAGE_PAGE && collection.usage === REDRAGON_M690_PRO_USAGE) {
      for (const report of collection.featureReports ?? []) found.add(report.reportId);
    }
    hasVendorReports(collection.children ?? [], found);
  }
  return found;
}

function toHexColor({ r, g, b }: RedragonM690ProRgb): string {
  return `#${[r, g, b].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function parseColor(color: string): RedragonM690ProRgb {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) throw new Error(`Redragon M690 PRO colour "${color}" is not #rrggbb.`);
  return { r: parseInt(match[1]!, 16), g: parseInt(match[2]!, 16), b: parseInt(match[3]!, 16) };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class NotM690ProError extends Error {
  constructor() {
    super("This SinoWealth device's settings block is not the Redragon M690 PRO's; not touching it.");
  }
}

const KILONOVA_LIMITED = "OpenMouse can change only the Cosmic Byte Kilonova 3335IC's DPI stages, active stage and polling rate.";

/**
 * Redragon M690 PRO (`258a:002e` cable, `258a:002f` 2.4 GHz receiver) WebHID
 * control.
 *
 * SinoWealth framing (see `m690-pro.ts` in `@openmouse/protocol/redragon`):
 * a command on feature report 5 selects what feature report 8 answers.
 * Settings and buttons are each one block that is read, changed, and written
 * back whole, in the vendor app's order (settings, then buttons with its `a5`
 * trailer), then read back and compared. The cable and the receiver keep
 * separate settings banks; each PID reads and writes its own, as the vendor
 * app does.
 *
 * Through the receiver, the dongle answers reads even while the mouse is off
 * (with the last values it holds), so link state comes from command 0x80 and
 * writes are refused while the mouse is reported unreachable, as the vendor
 * app does.
 *
 * Short answers (identify `0x01`, link `0x80`, battery `0x90`) come back on
 * the 7-byte feature report 5, and the firmware STALLs that read unless it
 * asks for exactly 8 bytes. Chrome asks for the device's largest feature
 * report (520 bytes) on every read (captured over the cable), so in a browser
 * those answers can be unreadable. The mouse is therefore identified from its
 * settings block, and link and battery are read when the transport allows it
 * and otherwise reported as unknown.
 *
 * The receiver's ids are shared across SiNoWealth designs. The Cosmic Byte
 * Kilonova 3335IC's dongle presents the same collections and answers the same
 * framing with its own footprints: byte 9 of its settings block is 0x11 (the
 * M690 PRO's is 0x13) and identify answers "2315" ("2945"). Its bank layout
 * differs from the M690 PRO's where decoding matters, so it
 * gets its own codec: identity, link, battery, DPI stages and polling rate are
 * read, and only the DPI stages, active stage and polling rate are written
 * (one receiver, docs/kilonova-3335ic.md; the Kilonova's cable id is not
 * known).
 */
export class RedragonM690ProHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private identified = false;
  /** Detected model override when report-5 identify (`05 01`) is readable (e.g. "M910-KS"). */
  private modelName: string | null = null;
  private m910ks = false;
  private dpiLabels: readonly number[] = REDRAGON_M690_PRO_DPI_LABELS;
  /** True once the settings block proves a Kilonova 3335IC rather than an M690 PRO. */
  private kilonova = false;
  /** Whether report-5 answers can be read here: null until the first try. */
  private shortAnswers: boolean | null = null;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== REDRAGON_M690_PRO_VENDOR_ID) return false;
    if (!REDRAGON_M690_PRO_PRODUCTS.has(device.productId)) return false;
    const reports = hasVendorReports(device.collections);
    return reports.has(REDRAGON_M690_PRO_BLOCK_REPORT_ID) && reports.has(REDRAGON_M690_PRO_COMMAND_REPORT_ID);
  }

  get supportedPollingRates(): number[] {
    if (this.kilonova) return [125, 250, 500, 1000];
    return [...REDRAGON_M690_PRO_POLLING_RATES];
  }

  getDpiOptions(): number[] {
    if (this.kilonova) {
      const options: number[] = [];
      for (let dpi = 400; dpi <= 16000; dpi += 100) options.push(dpi);
      return options;
    }
    return [...this.dpiLabels];
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close();
  }

  /**
   * Reads everything the mouse can report. A device that cannot be opened
   * still fails, but a settings read that fails (or a settings block that is
   * not the M690 PRO's) gives an identity-only status with controls off, so
   * the connection stays up and the next refresh can try again.
   */
  async readStatus(): Promise<MouseStatus> {
    return await this.run(async () => {
      await this.open();
      try {
        return await this.readFullStatus();
      } catch (error) {
        return this.unavailableStatus(error);
      }
    });
  }

  private async readFullStatus(): Promise<MouseStatus> {
    const identityBlock = await this.identify();
    if (this.kilonova) return await this.kilonovaStatus();
    const block = identityBlock ?? await this.readConfig();
    const product = this.product();
    const wireless = product.connection === "Wireless";
    const linked = wireless ? await this.readLink() : true;
    const config = redragonM690ProDecodeConfig(block, this.dpiLabels);
    const buttonBlock = await this.readButtons();
    const buttonsReadable = !redragonM690ProIsEmptyButtonBlock(buttonBlock);
    const buttons = buttonsReadable
      ? redragonM690ProDecodeButtons(buttonBlock, this.m910ks ? REDRAGON_M910_KS_BUTTONS : REDRAGON_M690_PRO_BUTTONS)
      : null;
    const statusReply = await this.shortCommand(REDRAGON_M690_PRO_CMD_STATUS);
    const status = statusReply ? redragonM690ProDecodeStatus(statusReply) : null;
    const stages = config.stages.map((dpi) => dpi ?? 0);
    const name = `Redragon ${this.modelName ?? product.name}`;
    return {
      brand: "Redragon",
      name,
      ui: {
        family: "redragon-m690-pro",
        settingsReady: true,
        valuesVerified: true,
        hideUnsupportedPollingRates: true,
        hideProcessingCard: true,
        dpiStageEditor: {
          maxStages: REDRAGON_M690_PRO_STAGE_COUNT,
          countEditable: false,
          minDpi: this.dpiLabels[0]!,
          maxDpi: this.dpiLabels[this.dpiLabels.length - 1]!,
          stepDpi: 50,
        },
        defaultDisplayName: name,
        ...(linked === false ? {
          statusNote: "The mouse is off or asleep: the receiver shows its last values, and changes need the mouse awake.",
        } : wireless && linked === null ? {
          // A browser cannot read the battery or link answers (see the class
          // comment); OpenMouse Bridge can. Without the link check, a change
          // made while the mouse is off is undone when it reconnects
          // (captured), because the receiver only holds a copy.
          statusNote: "Battery level and the awake check need OpenMouse Bridge. Without it, changes made while the mouse is off or asleep are undone when it reconnects.",
        } : !wireless && status === null ? {
          statusNote: "Charging status needs OpenMouse Bridge.",
        } : {}),
      },
      batteryPercent: linked === false ? null : status?.batteryPercent ?? null,
      batteryState: linked !== false && status?.charge ? status.charge : "Unknown",
      dpi: stages[config.activeStage] ?? stages[0]!,
      dpiStages: stages,
      dpiStageColors: config.stageColors.map(toHexColor),
      activeDpiStage: config.activeStage,
      pollingRateHz: config.pollingHz ?? 0,
      supportedPollingRates: this.supportedPollingRates,
      activeProfile: null,
      ...(buttons ? {
        buttonMappings: buttons,
        buttonOptions: [...this.buttonOptions()],
        fixedButtons: Object.entries(buttons)
          .filter(([, action]) => !this.buttonOptions().includes(action))
          .map(([button]) => button),
      } : {}),
      lighting: this.m910ks ? this.m910ksLighting(block) : this.lighting(config),
      connectionType: product.connection,
      connectionDetail: wireless ? (linked === false ? "2.4 GHz receiver, mouse off or asleep" : "2.4 GHz receiver") : "USB cable",
      liftOffDistance: null,
      firmware: [],
    };
  }

  /**
   * The Kilonova 3335IC's status: identity, battery, link, and read-only DPI.
   * Its settings bank uses the same SiNoWealth framing as the M690 PRO but a
   * different interior layout (byte 9 = 0x11 vs 0x13, identify "2315" vs
   * "2945"). The DPI stage table is decoded as read-only data; writes are
   * still refused because the full bank layout is not understood.
   */
  private async kilonovaStatus(): Promise<MouseStatus> {
    const wireless = this.product().connection === "Wireless";
    const linkReply = wireless ? await this.shortCommand(SINOWEALTH_CMD_LINK) : null;
    const linked = wireless ? (linkReply ? sinowealthDecodeLink(linkReply) : null) : true;
    const statusReply = await this.shortCommand(SINOWEALTH_CMD_STATUS);
    const status = statusReply ? sinowealthDecodeStatus(statusReply) : null;

    // Read the settings bank for DPI/polling decode (0x21 command on wireless).
    let dpi = 0;
    let dpiStages: number[] = [];
    let activeDpiStage = 0;
    let pollingRateHz = 0;
    let supportedPollingRates: number[] | undefined;
    try {
      const block = await this.readBlock(0x21, SINOWEALTH_CONFIG_LENGTH);
      const config = sinowealthDecodeKilonovaConfig(block);
      dpiStages = config.dpiStages;
      activeDpiStage = config.activeStage;
      dpi = dpiStages[activeDpiStage] ?? dpiStages[0] ?? 0;
      pollingRateHz = config.pollingHz ?? 0;
      supportedPollingRates = [125, 250, 500, 1000];
    } catch {
      // Bank read failed; leave DPI at 0 and keep valuesVerified false.
    }

    const name = `${SINOWEALTH_KILONOVA_3335IC.brand} ${SINOWEALTH_KILONOVA_3335IC.name}`;
    const notes = [
      "OpenMouse reads and can change this Cosmic Byte Kilonova 3335IC's DPI and polling rate from its onboard memory; other settings are not decoded.",
    ];
    if (linked === false) notes.push("The mouse is off or asleep; the receiver shows its last values.");
    else if (wireless && linked === null) notes.push("The battery and awake check need OpenMouse Bridge.");
    else if (!wireless && status === null) notes.push("Charging status needs OpenMouse Bridge.");
    return {
      brand: SINOWEALTH_KILONOVA_3335IC.brand,
      name,
      ui: {
        family: "sinowealth-kilonova-3335ic",
        settingsReady: dpiStages.length > 0,
        valuesVerified: dpiStages.length > 0,
        forceShowBattery: true,
        hideProcessingCard: true,
        defaultDisplayName: name,
        statusNote: notes.join(" "),
        dpiStageEditor: dpiStages.length > 0 ? {
          maxStages: dpiStages.length,
          countEditable: false,
          minDpi: 400,
          maxDpi: 16000,
          stepDpi: 100,
        } : undefined,
      },
      batteryPercent: linked === false ? null : status?.batteryPercent ?? null,
      batteryState: linked !== false && status?.charge ? status.charge : "Unknown",
      dpi,
      dpiStages,
      activeDpiStage,
      pollingRateHz,
      ...(supportedPollingRates ? { supportedPollingRates } : {}),
      activeProfile: null,
      connectionType: this.product().connection,
      connectionDetail: wireless ? (linked === false ? "2.4 GHz receiver, mouse off or asleep" : "2.4 GHz receiver") : "USB cable",
      liftOffDistance: null,
      firmware: [],
    };
  }

  private kilonovaUnavailableStatus(error: unknown): MouseStatus {
    const name = `${SINOWEALTH_KILONOVA_3335IC.brand} ${SINOWEALTH_KILONOVA_3335IC.name}`;
    return {
      brand: SINOWEALTH_KILONOVA_3335IC.brand,
      name,
      ui: {
        family: "sinowealth-kilonova-3335ic",
        settingsReady: false,
        valuesVerified: false,
        forceShowBattery: true,
        hideProcessingCard: true,
        defaultDisplayName: name,
        statusNote: `The Cosmic Byte Kilonova 3335IC's settings could not be read (${error instanceof Error ? error.message : String(error)}); OpenMouse keeps trying.`,
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      connectionType: this.product().connection,
      liftOffDistance: null,
      firmware: [],
    };
  }

  /** Snaps to the nearest vendor DPI value, writes it, and returns that value. */
  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    let label = dpi;
    const kilonovaDpi = Math.min(16000, Math.max(400, Math.round(dpi / 100) * 100));
    await this.writeConfig(
      (block) => {
        label = redragonM690ProNearestDpi(dpi, this.dpiLabels);
        return redragonM690ProWithStageDpi(block, stage, label, this.dpiLabels);
      },
      (block) => sinowealthWithKilonovaStageDpi(block, stage, kilonovaDpi),
    );
    return this.kilonova ? kilonovaDpi : label;
  }

  /** Selects the active DPI stage (0-based), as the mouse's DPI buttons do. */
  async setActiveDpiStage(stage: number): Promise<number> {
    await this.writeConfig(
      (block) => redragonM690ProWithActiveStage(block, stage),
      (block) => sinowealthWithKilonovaActiveStage(block, stage),
    );
    return stage;
  }

  async setPollingRate(hz: number): Promise<number> {
    await this.writeConfig(
      (block) => redragonM690ProWithPollingRate(block, hz),
      (block) => sinowealthWithKilonovaPollingRate(block, hz),
    );
    return hz;
  }

  /**
   * Sets one stage's indicator colour (`#rrggbb`, 0-based stage), the
   * contract of OpenMouse's `applyDpiStageColor`. OpenMouse currently calls it
   * only when applying a saved game profile: the stage editor's per-stage
   * colour picker was dropped in openmouse 0fc6ae1 ("unified stage-based DPI
   * editor"), and works again unchanged if that picker returns.
   */
  async setDpiStageColor(stage: number, color: string): Promise<void> {
    const rgb = parseColor(color);
    await this.writeConfig((block) => redragonM690ProWithStageColor(block, stage, rgb));
  }

  /**
   * Selects an effect and writes the brightness, speed and colour requested
   * for it, as the panel shows them before Apply. A value left unset keeps
   * what that effect has stored, except a stored brightness of 0, which would
   * leave the chosen effect dark. Off is Steady at brightness 0, which keeps
   * the colour.
   */
  async setLighting(lighting: MouseLighting): Promise<void> {
    if (lighting.speed != null && !SPEEDS.includes(lighting.speed as 1)) {
      throw new Error(`Redragon M690 PRO lighting speed ${lighting.speed} is outside 1-${SPEEDS.length}.`);
    }
    if (lighting.brightness != null && !BRIGHTNESS_PERCENT.includes(lighting.brightness as 25)) {
      throw new Error(`Redragon M690 PRO brightness ${lighting.brightness}% is not one of ${BRIGHTNESS_PERCENT.join(", ")}.`);
    }
    const color = lighting.color == null ? null : parseColor(lighting.color);
    const color2 = lighting.color2 == null ? null : parseColor(lighting.color2);
    await this.writeConfig((block) => {
      if (this.m910ks) {
        const effect = lighting.mode ? M910_KS_EFFECT_FOR_MODE[lighting.mode] : undefined;
        if (effect === undefined) throw new Error(`The Redragon M910-KS has no "${lighting.mode}" lighting effect.`);
        const decoded = redragonM910KsDecodeLighting(block);
        const change: RedragonM910KsLightingChange = { effect };
        if (!M910_KS_NO_BRIGHTNESS_EFFECTS.has(effect)) {
          const stored = effect === REDRAGON_M910_KS_EFFECT_STREAMING ? decoded.streaming.brightness
            : effect === REDRAGON_M910_KS_EFFECT_STEADY ? decoded.steady.brightness
              : effect === REDRAGON_M910_KS_EFFECT_BREATHING ? decoded.breathing.brightness
                : effect === REDRAGON_M910_KS_EFFECT_NEON ? decoded.neon.brightness
                  : effect === REDRAGON_M910_KS_EFFECT_COLORFUL_STEADY ? decoded.colorfulSteady.brightness
                    : effect === REDRAGON_M910_KS_EFFECT_FLICKER ? decoded.flicker.brightness
                      : effect === REDRAGON_M910_KS_EFFECT_TWINKLE ? decoded.twinkle.brightness
                        : decoded.wave.brightness;
          if (lighting.brightness != null) {
            change.brightness = BRIGHTNESS_PERCENT.indexOf(lighting.brightness as 25) + 1;
          } else if (stored === 0) {
            change.brightness = BRIGHTNESS_PERCENT.indexOf(DEFAULT_BRIGHTNESS) + 1;
          }
        }
        if (!M910_KS_NO_SPEED_EFFECTS.has(effect) && lighting.speed != null) {
          change.speed = lighting.speed - 1;
        }
        if (effect === REDRAGON_M910_KS_EFFECT_STEADY && color) {
          change.color = color;
        } else if (effect === REDRAGON_M910_KS_EFFECT_FLICKER) {
          if (color) change.color = color;
          if (color2) change.color2 = color2;
        }
        return redragonM910KsWithLighting(block, change);
      }
      const effect = lighting.mode ? LIGHTING_EFFECT_FOR_MODE[lighting.mode] : undefined;
      if (effect === undefined) throw new Error(`The Redragon M690 PRO has no "${lighting.mode}" lighting effect.`);
      const config = redragonM690ProDecodeConfig(block);
      const change: RedragonM690ProLightingChange = { effect };
      if (lighting.mode === MODE_OFF) {
        change.brightness = 0;
      } else {
        const stored = effect === REDRAGON_M690_PRO_EFFECT_STEADY ? config.lighting.steady.brightness
          : effect === REDRAGON_M690_PRO_EFFECT_STREAMING ? config.lighting.streaming.brightness
            : config.lighting.breathing.brightness;
        if (lighting.brightness != null) {
          change.brightness = BRIGHTNESS_PERCENT.indexOf(lighting.brightness as 25) + 1;
        } else if (stored === 0) {
          change.brightness = BRIGHTNESS_PERCENT.indexOf(DEFAULT_BRIGHTNESS) + 1;
        }
        if (effect !== REDRAGON_M690_PRO_EFFECT_STEADY && lighting.speed != null) change.speed = lighting.speed - 1;
        if (effect === REDRAGON_M690_PRO_EFFECT_STEADY && color) change.color = color;
      }
      return redragonM690ProWithLighting(block, change);
    });
  }

  /**
   * Assigns an action from `buttonOptions` to one of the mouse's buttons.
   * Refuses to take away the last left click, which would leave the mouse
   * unable to click.
   */
  async setButtonMapping(button: string, action: string): Promise<void> {
    await this.writeButtons((block) => {
      const model = this.modelName ?? this.product().name;
      if (redragonM690ProIsEmptyButtonBlock(block)) {
        throw new Error(`This Redragon ${model} does not return its current button assignments on read; button remapping is skipped to avoid overwriting existing bindings.`);
      }
      if (!this.buttonOptions().includes(action)) {
        throw new Error(`The Redragon ${model} has no button action "${action}".`);
      }
      const layout = this.m910ks ? REDRAGON_M910_KS_BUTTONS : REDRAGON_M690_PRO_BUTTONS;
      const next = redragonM690ProWithButtonAction(block, button, action, layout);
      if (!Object.values(redragonM690ProDecodeButtons(next, layout)).includes("Left click")) {
        throw new Error("Keep Left click on at least one button, or the mouse cannot click.");
      }
      return next;
    });
  }

  private buttonOptions(): readonly string[] {
    return this.m910ks ? REDRAGON_M910_KS_BUTTON_OPTIONS : REDRAGON_M690_PRO_BUTTON_OPTIONS;
  }

  private m910ksLighting(block: Uint8Array): MouseLighting {
    const decoded = redragonM910KsDecodeLighting(block);
    const { effect } = decoded;
    let mode: MouseLightingMode | null = M910_KS_MODE_FOR_EFFECT[effect] ?? null;
    let brightness = 0;
    let speed: number | null = null;
    if (effect === REDRAGON_M910_KS_EFFECT_STEADY && decoded.steady.brightness === 0) {
      mode = MODE_OFF;
    } else if (effect === REDRAGON_M910_KS_EFFECT_STEADY) {
      brightness = decoded.steady.brightness;
    } else if (effect === REDRAGON_M910_KS_EFFECT_STREAMING) {
      brightness = decoded.streaming.brightness;
      speed = decoded.streaming.speed;
    } else if (effect === REDRAGON_M910_KS_EFFECT_BREATHING) {
      brightness = decoded.breathing.brightness;
      speed = decoded.breathing.speed;
    } else if (effect === REDRAGON_M910_KS_EFFECT_TAIL) {
      speed = decoded.tail.speed;
    } else if (effect === REDRAGON_M910_KS_EFFECT_NEON) {
      brightness = decoded.neon.brightness;
      speed = decoded.neon.speed;
    } else if (effect === REDRAGON_M910_KS_EFFECT_COLORFUL_STEADY) {
      brightness = decoded.colorfulSteady.brightness;
    } else if (effect === REDRAGON_M910_KS_EFFECT_FLICKER) {
      brightness = decoded.flicker.brightness;
      speed = decoded.flicker.speed;
    } else if (effect === REDRAGON_M910_KS_EFFECT_TWINKLE) {
      brightness = decoded.twinkle.brightness;
      speed = decoded.twinkle.speed;
    } else if (effect === REDRAGON_M910_KS_EFFECT_WAVE) {
      brightness = decoded.wave.brightness;
      speed = decoded.wave.speed;
    }
    const primaryColor = effect === REDRAGON_M910_KS_EFFECT_FLICKER ? decoded.flicker.colors[0] : decoded.steady.color;
    return {
      zone: "Mouse",
      modes: M910_KS_LIGHTING_MODES,
      mode,
      color: toHexColor(primaryColor),
      color2: toHexColor(decoded.flicker.colors[1]),
      colorModes: [MODE_STATIC, MODE_FLICKER],
      dualColorModes: [MODE_FLICKER],
      reactiveModes: M910_KS_REACTIVE_MODES,
      speeds: SPEEDS,
      speed: speed !== null && speed < SPEEDS.length ? speed + 1 : DEFAULT_SPEED,
      brightness: BRIGHTNESS_PERCENT[brightness - 1] ?? DEFAULT_BRIGHTNESS,
      brightnessLevels: [...BRIGHTNESS_PERCENT],
      brightnessModes: M910_KS_LIGHTING_MODES.filter((name) => name !== MODE_CHASE && name !== MODE_OFF),
    };
  }

  private lighting(config: RedragonM690ProConfig): MouseLighting {
    const { effect, steady, streaming, breathing, steadyColors } = config.lighting;
    let mode: MouseLightingMode | null = null;
    let brightness = 0;
    let speed: number | null = null;
    if (effect === REDRAGON_M690_PRO_EFFECT_STEADY && steady.brightness === 0) {
      mode = MODE_OFF;
    } else if (effect === REDRAGON_M690_PRO_EFFECT_STEADY) {
      mode = MODE_STATIC;
      brightness = steady.brightness;
    } else if (effect === REDRAGON_M690_PRO_EFFECT_STREAMING) {
      mode = MODE_WAVE;
      brightness = streaming.brightness;
      speed = streaming.speed;
    } else if (effect === REDRAGON_M690_PRO_EFFECT_BREATHING) {
      mode = MODE_BREATHING;
      brightness = breathing.brightness;
      speed = breathing.speed;
    }
    const color = steadyColors[steady.slot] ?? null;
    return {
      zone: "Mouse",
      modes: LIGHTING_MODES,
      mode,
      color: color ? toHexColor(color) : null,
      color2: null,
      colorModes: [MODE_STATIC],
      dualColorModes: [],
      reactiveModes: [MODE_WAVE, MODE_BREATHING],
      speeds: SPEEDS,
      speed: speed !== null && speed < SPEEDS.length ? speed + 1 : DEFAULT_SPEED,
      brightness: BRIGHTNESS_PERCENT[brightness - 1] ?? DEFAULT_BRIGHTNESS,
      // Always offered: OpenMouse shows brightness from the effect the mouse
      // reports, not the one just picked, so varying it would hide it on Static
      // after Off and show it on Off after Breathing. Off ignores it.
      brightnessLevels: [...BRIGHTNESS_PERCENT],
    };
  }

  private product(): RedragonM690ProProduct {
    return REDRAGON_M690_PRO_PRODUCTS.get(this.device.productId)!;
  }

  /**
   * Opens the device and, once per connection, checks that its settings block
   * is a bank-framing device it knows before anything is written
   * (`258a:002f` is a generic SinoWealth receiver id): the M690 PRO itself,
   * or a sibling such as the Kilonova 3335IC, which narrows this client to
   * reads. Returns the settings block it read for that, or null once the
   * device is known.
   */
  private async prepare(): Promise<Uint8Array | null> {
    await this.open();
    return await this.identify();
  }

  private async identify(): Promise<Uint8Array | null> {
    if (this.identified) return null;
    const block = await this.readConfig();
    const device = sinowealthDeviceOfBlock(block);
    if (device === null) throw new NotM690ProError();
    this.kilonova = device !== SINOWEALTH_M690_PRO;
    if (!this.kilonova) {
      const idReply = await this.shortCommand(REDRAGON_M690_PRO_CMD_IDENTIFY);
      if (idReply && redragonM690ProDecodeIdentity(idReply) === REDRAGON_M910_KS_DEVICE_ID) {
        this.m910ks = true;
        this.modelName = "M910-KS";
        this.dpiLabels = REDRAGON_M910_KS_DPI_LABELS;
      }
      if (idReply?.[2] || this.shortAnswers === false) this.identified = true;
    } else {
      this.identified = true;
    }
    return block;
  }

  private unavailableStatus(error: unknown): MouseStatus {
    if (this.kilonova) return this.kilonovaUnavailableStatus(error);
    const product = this.product();
    const name = `Redragon ${product.name}`;
    const statusNote = error instanceof NotM690ProError
      ? "This device's settings block is not the Redragon M690 PRO's, so its settings are left alone."
      : `The Redragon M690 PRO's settings could not be read (${error instanceof Error ? error.message : String(error)}); OpenMouse keeps trying.`;
    return {
      brand: "Redragon",
      name: error instanceof NotM690ProError ? this.device.productName?.trim() || name : name,
      ui: {
        family: "redragon-m690-pro",
        settingsReady: false,
        valuesVerified: false,
        hideProcessingCard: true,
        defaultDisplayName: name,
        statusNote,
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      connectionType: product.connection,
      liftOffDistance: null,
      firmware: [],
    };
  }

  /** Receiver link state, or null when report-5 answers cannot be read here. */
  private async readLink(): Promise<boolean | null> {
    const reply = await this.shortCommand(REDRAGON_M690_PRO_CMD_LINK);
    return reply ? redragonM690ProDecodeLink(reply) : null;
  }

  private async ensureLinked(): Promise<void> {
    if (this.product().connection !== "Wireless") return;
    if (await this.readLink() === false) {
      throw new Error("The Redragon M690 PRO is off or asleep. Move it or switch it on, then try again.");
    }
  }

  private async readConfig(): Promise<Uint8Array> {
    return await this.readBlock(this.product().configCommand, REDRAGON_M690_PRO_CONFIG_LENGTH);
  }

  private async readButtons(): Promise<Uint8Array> {
    return await this.readBlock(this.product().buttonsCommand, REDRAGON_M690_PRO_BUTTONS_LENGTH);
  }

  /**
   * Writes the settings block. The codec is picked inside the queued write,
   * after the device is identified: `change` for the M690 PRO,
   * `changeKilonova` for a Kilonova 3335IC (refused when absent).
   */
  private async writeConfig(
    change: (block: Uint8Array) => Uint8Array,
    changeKilonova?: (block: Uint8Array) => Uint8Array,
  ): Promise<void> {
    await this.writeBlocks(change, null, changeKilonova);
  }

  private async writeButtons(change: (block: Uint8Array) => Uint8Array): Promise<void> {
    await this.writeBlocks(null, change);
  }

  /**
   * The vendor app's write: on the M690 PRO, settings block then button block
   * with its trailer, both rewritten whole even when only one changed. On the
   * M910-KS, settings and buttons are written independently (its 0x22 button
   * bank reads back all zeros on firmware 0117, so rewriting it on a settings
   * change would wipe or fail read-back). An all-zero button bank is never
   * written, because the model is unknown while identify is unreadable.
   */
  private async writeBlocks(
    changeConfig: ((block: Uint8Array) => Uint8Array) | null,
    changeButtons: ((block: Uint8Array) => Uint8Array) | null,
    changeKilonova?: (block: Uint8Array) => Uint8Array,
  ): Promise<void> {
    await this.run(async () => {
      await this.prepare();
      if (this.kilonova) {
        if (!changeKilonova) throw new Error(KILONOVA_LIMITED);
        await this.ensureLinked();
        const original = await this.readConfig();
        const config = changeKilonova(original.slice());
        // Only the decoded fields may change: polling (0x0a low nibble), active
        // stage (0x0b high nibble) and the stage DPI table (0x0d-0x18).
        for (let i = 0; i < SINOWEALTH_CONFIG_LENGTH; i++) {
          if (original[i] === config[i]) continue;
          const allowed = i === 0x0a ? (original[i]! & 0xf0) === (config[i]! & 0xf0)
            : i === 0x0b ? (original[i]! & 0x0f) === (config[i]! & 0x0f)
              : i >= 0x0d && i <= 0x18;
          if (!allowed) throw new Error(KILONOVA_LIMITED);
        }
        if (sameBytes(original.subarray(0, SINOWEALTH_CONFIG_LENGTH), config.subarray(0, SINOWEALTH_CONFIG_LENGTH))) return;
        await this.sendBlock(redragonM690ProEncodeBlockWrite(config, SINOWEALTH_CONFIG_LENGTH));
        const configBack = await this.readConfig();
        if (!sameBytes(configBack.subarray(0, SINOWEALTH_CONFIG_LENGTH), config.subarray(0, SINOWEALTH_CONFIG_LENGTH))) {
          throw new Error("The Cosmic Byte Kilonova 3335IC did not keep the new settings (read-back differs).");
        }
        return;
      }
      await this.ensureLinked();
      if (this.m910ks) {
        if (changeConfig) {
          const config = changeConfig(await this.readConfig());
          await this.sendBlock(redragonM690ProEncodeBlockWrite(config, REDRAGON_M690_PRO_CONFIG_LENGTH));
          const configBack = await this.readConfig();
          if (!sameBytes(configBack, config)) {
            throw new Error("The Redragon M910-KS did not keep the new settings (read-back differs).");
          }
        }
        if (changeButtons) {
          const buttons = changeButtons(await this.readButtons());
          await this.sendBlock(redragonM690ProEncodeBlockWrite(buttons, REDRAGON_M690_PRO_BUTTONS_LENGTH, REDRAGON_M690_PRO_BUTTONS_TRAILER));
          const buttonsBack = await this.readButtons();
          if (!sameBytes(buttonsBack, buttons)) {
            throw new Error("The Redragon M910-KS did not keep the new settings (read-back differs).");
          }
        }
        return;
      }
      const config = (changeConfig ?? ((block: Uint8Array) => block))(await this.readConfig());
      const buttons = (changeButtons ?? ((block: Uint8Array) => block))(await this.readButtons());
      const buttonsReadable = !redragonM690ProIsEmptyButtonBlock(buttons);
      await this.sendBlock(redragonM690ProEncodeBlockWrite(config, REDRAGON_M690_PRO_CONFIG_LENGTH));
      if (buttonsReadable) {
        await this.sendBlock(redragonM690ProEncodeBlockWrite(buttons, REDRAGON_M690_PRO_BUTTONS_LENGTH, REDRAGON_M690_PRO_BUTTONS_TRAILER));
      }
      const configBack = await this.readConfig();
      const buttonsBack = buttonsReadable ? await this.readButtons() : buttons;
      if (!sameBytes(configBack, config) || !sameBytes(buttonsBack, buttons)) {
        throw new Error("The Redragon M690 PRO did not keep the new settings (read-back differs).");
      }
    });
  }

  private async sendBlock(frame: Uint8Array): Promise<void> {
    await this.device.sendFeatureReport(REDRAGON_M690_PRO_BLOCK_REPORT_ID, frame.slice(1).buffer as ArrayBuffer);
    await sleep(BLOCK_WRITE_SETTLE_MS);
  }

  /**
   * A short command answered on report 5, tried once: null when the answer
   * cannot be read. After a first failure on a transport that never answered,
   * later calls skip the doomed request (each one costs the mouse a STALL).
   */
  private async shortCommand(command: number): Promise<Uint8Array | null> {
    if (this.shortAnswers === false) return null;
    let reply: Uint8Array;
    try {
      await this.device.sendFeatureReport(REDRAGON_M690_PRO_COMMAND_REPORT_ID, redragonM690ProEncodeCommand(command).slice(1).buffer as ArrayBuffer);
      await sleep(COMMAND_DELAY_MS);
      reply = await this.receive(REDRAGON_M690_PRO_COMMAND_REPORT_ID);
    } catch {
      if (this.shortAnswers === null) this.shortAnswers = false;
      return null;
    }
    try {
      redragonM690ProCheckCommandReply(reply, command);
      this.shortAnswers = true;
      return reply;
    } catch {
      return null;
    }
  }

  private async readBlock(command: number, length: number): Promise<Uint8Array> {
    return await this.request(command, REDRAGON_M690_PRO_BLOCK_REPORT_ID, (block) => {
      redragonM690ProCheckBlock(block, command, length);
      return block.slice(0, length);
    });
  }

  /**
   * Sends a block read command on report 5 and collects the block from
   * `reportId`, re-sending the command if the block cannot be read yet or is
   * not the one asked for. Only read commands go through here.
   */
  private async request<T>(command: number, reportId: number, accept: (answer: Uint8Array) => T): Promise<T> {
    let failure: unknown = null;
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
      if (attempt > 0) await sleep(READ_RETRY_DELAY_MS);
      try {
        await this.device.sendFeatureReport(REDRAGON_M690_PRO_COMMAND_REPORT_ID, redragonM690ProEncodeCommand(command).slice(1).buffer as ArrayBuffer);
        await sleep(COMMAND_DELAY_MS);
        return accept(await this.receive(reportId));
      } catch (error) {
        failure = error;
      }
    }
    const reason = failure instanceof Error ? failure.message : String(failure);
    throw new Error(`The Redragon M690 PRO did not answer command 0x${command.toString(16).padStart(2, "0")} on report ${reportId} (${reason}).`);
  }

  /** WebHID keeps or strips the report id depending on platform; normalise to "id first". */
  private async receive(reportId: number): Promise<Uint8Array> {
    const view = await this.device.receiveFeatureReport(reportId);
    const bytes = new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
    if (bytes[0] === reportId) return bytes;
    const out = new Uint8Array(bytes.length + 1);
    out[0] = reportId;
    out.set(bytes, 1);
    return out;
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(() => undefined, () => undefined);
    return await result;
  }
}
