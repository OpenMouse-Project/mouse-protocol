import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.ts";
import {
  AM30_BUTTON_ACTIONS,
  AM30_CMD,
  AM30_DPI_RGB_OFFSET,
  AM30_DPI_X_OFFSET,
  AM30_DPI_Y_OFFSET,
  AM30_LIFT_OFF_LEVELS,
  AM30_MAX_DPI_STAGES,
  AM30_OPT0_ANGLE_SNAP,
  AM30_OPT0_DEBOUNCE,
  AM30_OPT0_FLAGS,
  AM30_OPT0_LIFT_OFF,
  AM30_OPT0_REPORT_RATE,
  AM30_OPT0_SLEEP_24G,
  AM30_RATE_DECODE,
  AM30_RATE_ENCODE,
  AM30_RATES,
  AM30_RELAY,
  AM30_RELAY_ATTEMPTS,
  AM30_RELAY_LENGTH,
  AM30_REPORT_ID,
  AM30_REPORT_SIZE,
  AM30_TARGET_MOUSE,
  AM30_TARGET_NONE,
  AM30_BT_BATTERY,
  AM30_BT_ENVELOPE,
  AM30_BT_REPORT_ID,
  AM30_BT_REPORT_SIZE,
  AM30_BT_SLEEPING,
  AM30_OPT0_SLEEP_BT,
  am30BluetoothPacket,
  ANGRY_MIAO_PRODUCT_NAME,
  am30EncodeCommand,
  ANGRY_MIAO_VENDOR_ID,
  type Am30LiftOff,
  type AngryMiaoProfile,
  type AngryMiaoTransport,
  AM30_DEBOUNCE_GEARS_MS,
  AM30_DEFAULT_BUTTON_MAPPINGS,
  AM30_GET_BATTERY,
  AM30_GET_BLAST_MODE,
  AM30_GET_PROFILE,
  AM30_GET_USB_VERSION,
  AM30_OPT0_DEBOUNCE_24G,
  AM30_OPT0_DEBOUNCE_BT,
  AM30_OPT0_FLAG_RIPPLE,
  AM30_OPT0_LIGHT,
  AM30_OPT0_LIGHT_COLOR,
  AM30_OPT0_LIGHT_COLOR_2,
  AM30_OPT0_MOTION_SYNC,
  AM30_PROFILE_COUNT,
  AM30_RECEIVER_BRIGHTNESS,
  AM30_RECEIVER_GET_LED_VERSION,
  AM30_RECEIVER_GET_LIGHT,
  AM30_RECEIVER_GET_LIGHT_SWITCH,
  AM30_RECEIVER_GET_RF_VERSION,
  AM30_RECEIVER_GET_USB_VERSION,
  AM30_RECEIVER_SET_LIGHT_SWITCH,
  AM30_RECEIVER_SPEEDS,
  AM30_SET_BLAST_MODE,
  AM30_SET_PROFILE,
  AM30_SLEEP_NEVER,
  AM30_SLEEP_OPTIONS,
  AM30_STATUS_MOUSE_OFFLINE,
  am30DebounceGear,
  am30DebounceRaw,
  am30DecodeBattery,
  am30DecodeButtonAction,
  am30DecodeReceiverLight,
  am30DecodeSpareBattery,
  am30EncodeButtonAction,
  am30EncodeReceiverLight,
  am30FirmwareLabels,
  am30ReceiverFirmwareLabels,
  ANGRY_MIAO_INFINITY_PROFILE,
  ANGRY_MIAO_PRODUCTS,
  ANGRY_MIAO_PROFILES,
} from "@openmouse/protocol/angry-miao";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Am30DpiStage {
  x: number;
  y: number;
  rgb: number;
}

/** Receiver light effects 1..8 in the vendor's order (always on, breathing, neon, light wave, ...). */
const RECEIVER_EFFECTS: readonly MouseLightingMode[] = [
  "Static", "Breathing single", "Neon", "Wave", "Marquee", "Ring", "Buffer", "Chase",
];

/**
 * Angry Miao Infinity .100 (AM30) on the Yichip protocol. This client owns its
 * whole stack: feature-report I/O, the receiver relay, the settings layout
 * (`@openmouse/protocol/angry-miao`), the battery, motion sync, Blast Mode and
 * both lights. Nothing is inherited from the other Yichip brands' driver.
 */
export class AngryMiaoHidClient {
  device: HIDDevice;
  currentProfile = 0;

  private readonly transportEntry: AngryMiaoTransport | undefined;
  /** False until `85` answers, so button mappings never go to a guessed profile. */
  private profileConfirmed = false;
  /** The model for the last `8F` device id, or null when it is not one we know. */
  private resolvedProfile: AngryMiaoProfile | null = null;
  /** The relay is stateful, so exchanges run one at a time. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Setting changes and status reads, one whole step at a time (see `exclusive`). */
  private settingsQueue: Promise<unknown> = Promise.resolve();
  /** Last Blast Mode write; on SoC firmware 1.1.1 `E2` does not reflect it. */
  private blastMode: boolean | null = null;
  /** `80` reply from the last status read. */
  private firmwareCode: number | null = null;
  /** Receiver version replies, kept once each answers, so a later status read retries only the missing ones. */
  private receiverFirmware: { usb: Uint8Array | null; rf: Uint8Array | null; led: Uint8Array | null } = {
    usb: null, rf: null, led: null,
  };
  /** `8F` device id from the last status read; writes need a known one. */
  private deviceId: number | null = null;

  constructor(device: HIDDevice) {
    this.device = device;
    this.transportEntry = ANGRY_MIAO_PRODUCTS.get(device.productId);
  }

  static isSupported(device: HIDDevice): boolean {
    const entry = ANGRY_MIAO_PRODUCTS.get(device.productId);
    if (device.vendorId !== ANGRY_MIAO_VENDOR_ID || !entry) return false;
    // Other brands reuse these product ids, so the name has to be Angry Miao's too.
    if (!ANGRY_MIAO_PRODUCT_NAME.test(device.productName ?? "")) return false;
    const hasControl = (collections: readonly HIDCollectionInfo[]): boolean =>
      collections.some((c) => (c.usagePage === entry.usagePage && c.usage === entry.usage) || hasControl(c.children ?? []));
    return hasControl(device.collections);
  }

  get transport(): "dongle" | "direct" | "bluetooth" {
    return this.transportEntry?.transport ?? "direct";
  }

  private get profile(): AngryMiaoProfile {
    return this.resolvedProfile ?? ANGRY_MIAO_INFINITY_PROFILE;
  }

  get supportedPollingRates(): number[] {
    return AM30_RATES.filter((hz) => hz <= this.profile.maxPollingHz);
  }

  /** Every writable DPI step; the app validates typed stage values against it. */
  getDpiOptions(): number[] {
    const { minDpi, maxDpi, dpiStep } = this.profile;
    return Array.from({ length: Math.floor((maxDpi - minDpi) / dpiStep) + 1 }, (_, i) => minDpi + i * dpiStep);
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close();
  }

  // ── Feature-report I/O and the receiver relay ─────────────────────────────

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Runs a whole setting change or status read before the next one starts, as the 8BitDo driver does.
   * Reads, edits and writes inside it still go through `enqueue` one report at a time. Nothing else can
   * change the device id or the profile mid-step, so a step checks them once, at its start.
   */
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.settingsQueue.then(operation, operation);
    this.settingsQueue = run.catch(() => undefined);
    return run;
  }

  private async rawSend(bytes: readonly number[] | Uint8Array): Promise<void> {
    const buf = new Uint8Array(AM30_REPORT_SIZE);
    buf.set(bytes instanceof Uint8Array ? bytes.subarray(0, AM30_REPORT_SIZE) : bytes.slice(0, AM30_REPORT_SIZE));
    await this.device.sendFeatureReport(AM30_REPORT_ID, buf);
  }

  private async rawRead(): Promise<Uint8Array> {
    const view = await this.device.receiveFeatureReport(AM30_REPORT_ID);
    return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  }

  /** `F7`: byte 0 = 1 when a reply is ready, byte 5 = 1 when the receiver takes a command. */
  private async pollStatus(): Promise<Uint8Array> {
    await this.rawSend([AM30_RELAY.GET_STATUS]);
    await delay(10);
    return this.rawRead();
  }

  private async waitReady(byte: 0 | 5): Promise<boolean> {
    for (let attempt = 0; attempt < 8; attempt++) {
      await delay(100);
      if ((await this.pollStatus())[byte] === 1) return true;
    }
    return false;
  }

  /** The vendor app selects the mouse and sends `FE 40` before every relayed command. */
  private async prepareRelay(): Promise<void> {
    await this.rawSend([AM30_RELAY.SELECT_TARGET, AM30_TARGET_MOUSE]);
    await delay(50);
    if (!(await this.waitReady(5))) throw new Error("The 2.4 GHz receiver never became ready to send.");
    await this.rawSend([AM30_RELAY.SET_LENGTH, AM30_RELAY_LENGTH]);
    await delay(10);
  }

  /** A reply of 64 zeros means the command was not answered; most replies echo the command id. */
  private verifyReply(resp: Uint8Array, cmd: number, echoes: boolean): Uint8Array {
    const id = `0x${cmd.toString(16)}`;
    if (resp.length < AM30_REPORT_SIZE) throw new Error(`Command ${id} returned ${resp.length} bytes, expected ${AM30_REPORT_SIZE}.`);
    if (resp.every((byte) => byte === 0)) throw new Error(`Command ${id} was not answered (all-zero response).`);
    if (echoes && resp[0] !== cmd) throw new Error(`Command ${id} answered with id 0x${resp[0].toString(16)}.`);
    return resp;
  }

  /** Retries a relayed exchange, then sends `F6 00` so a failed relay does not leave the receiver stuck. */
  private async relay<T>(exchange: () => Promise<T>): Promise<T> {
    let failure: unknown;
    for (let attempt = 0; attempt < AM30_RELAY_ATTEMPTS; attempt++) {
      if (attempt > 0) await delay(100);
      try {
        return await exchange();
      } catch (error) {
        failure = error;
      }
    }
    await this.rawSend([AM30_RELAY.SELECT_TARGET, AM30_TARGET_NONE]).catch(() => undefined);
    throw failure;
  }

  /** One mouse command and its reply, relayed on 2.4 GHz. */
  async command(bytes: readonly number[], opts: { echoes?: boolean } = {}): Promise<Uint8Array> {
    // Copied now, so a caller that reuses its array cannot change a command still waiting in the queue.
    const request = [...bytes];
    const echoes = opts.echoes ?? true;
    return this.enqueue(() => this.exchange(request, echoes));
  }

  /** The body of `command`. Call it only from a task that already holds the queue. */
  private async exchange(bytes: readonly number[], echoes: boolean): Promise<Uint8Array> {
    const encoded = am30EncodeCommand(bytes);
    await this.open();
    if (this.transport === "bluetooth") return this.exchangeBluetooth(encoded, bytes[0], echoes);
    if (this.transport === "direct") {
      await this.rawSend(encoded);
      await delay(10);
      return this.verifyReply(await this.rawRead(), bytes[0], echoes);
    }
    return this.relay(async () => {
      await this.prepareRelay();
      await this.rawSend(encoded);
      if (!(await this.waitReady(0))) throw new Error("The 2.4 GHz receiver never became ready to read.");
      await this.rawSend([AM30_RELAY.NOTICE_READ]);
      await delay(10);
      return this.verifyReply(await this.rawRead(), bytes[0], echoes);
    });
  }

  /** Product ids and names are shared, so only a device id we have tested may be written to. */
  private async sendWrite(cmd: Uint8Array): Promise<void> {
    this.assertModelVerified();
    return this.enqueue(() => this.transmit(cmd));
  }

  /** The body of `sendWrite`. Call it only from a task that already holds the queue. */
  private async transmit(cmd: Uint8Array): Promise<void> {
    const encoded = am30EncodeCommand([...cmd]);
    await this.open();
    if (this.transport === "bluetooth") {
      await this.device.sendReport(AM30_BT_REPORT_ID, am30BluetoothPacket(encoded));
      await delay(60);
      return;
    }
    if (this.transport === "direct") {
      await this.rawSend(encoded);
      await delay(10);
      return;
    }
    // A retry only happens before the write is sent: `prepareRelay` is the step that can fail.
    await this.relay(() => this.prepareRelay());
    try {
      await this.rawSend(encoded);
    } catch (error) {
      // No retry, because the receiver may already hold the write. Release it so it does not stay on the mouse.
      await this.rawSend([AM30_RELAY.SELECT_TARGET, AM30_TARGET_NONE]).catch(() => undefined);
      throw error;
    }
    await delay(50);
  }

  private assertModelVerified(): void {
    if (!this.modelVerified) {
      throw new Error(`Device id ${this.deviceId ?? "unknown"} is not a verified Angry Miao model; settings are read-only.`);
    }
  }

  private get modelVerified(): boolean {
    return this.deviceId !== null && ANGRY_MIAO_PROFILES.has(this.deviceId);
  }

  /** Bluetooth replies arrive as input report 6; null from `decode` skips an unrelated report. */
  private requestBluetooth<T>(request: Uint8Array<ArrayBuffer>, decode: (packet: Uint8Array) => T | null): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.device.removeEventListener("inputreport", onReport);
      };
      const onReport = (event: HIDInputReportEvent) => {
        if (event.reportId !== AM30_BT_REPORT_ID) return;
        const packet = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
        if (packet.length !== AM30_BT_REPORT_SIZE) return;
        try {
          const result = decode(packet);
          if (result === null) return;
          cleanup();
          resolve(result);
        } catch (error) {
          cleanup();
          reject(error);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("The mouse did not answer over Bluetooth. Move it and try again."));
      }, 2000);
      this.device.addEventListener("inputreport", onReport);
      this.device.sendReport(AM30_BT_REPORT_ID, request).catch((error) => {
        cleanup();
        reject(error);
      });
    });
  }

  private exchangeBluetooth(encoded: Uint8Array, cmd: number, echoes: boolean): Promise<Uint8Array> {
    return this.requestBluetooth(am30BluetoothPacket(encoded), (packet) => {
      if (packet[0] !== AM30_BT_ENVELOPE) return null;
      const reply = packet.slice(1);
      if (echoes && reply[0] !== cmd) return null;
      return this.verifyReply(reply, cmd, echoes);
    });
  }

  /** `77`: battery percent in byte 1. The mouse answers `88` while asleep. */
  private bluetoothBattery(): Promise<number> {
    return this.enqueue(async () => {
      await this.open();
      const request = new Uint8Array(AM30_BT_REPORT_SIZE);
      request[0] = AM30_BT_BATTERY;
      return this.requestBluetooth(request, (packet) => {
        if (packet[0] === AM30_BT_SLEEPING) throw new Error("The mouse is asleep.");
        if (packet[0] !== AM30_BT_BATTERY) return null;
        if (packet[1] > 100) throw new Error("The mouse returned an invalid battery percentage.");
        return packet[1];
      });
    });
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  /** `8F` bytes 1-4, LE32. */
  async getDeviceId(): Promise<number> {
    const resp = await this.command([AM30_CMD.GET_DEVICE_ID]);
    return (resp[1] | (resp[2] << 8) | (resp[3] << 16) | (resp[4] << 24)) >>> 0;
  }

  async getFirmwareVersion(): Promise<number> {
    const resp = await this.command([AM30_CMD.GET_FIRMWARE]);
    this.firmwareCode = (resp[2] << 8) | resp[1];
    return this.firmwareCode;
  }

  async getOptionParam0(): Promise<Uint8Array> {
    return this.command([AM30_CMD.GET_OPTIONS]);
  }

  async getReportRate(): Promise<number> {
    const code = (await this.getOptionParam0())[AM30_OPT0_REPORT_RATE];
    const hz = AM30_RATE_DECODE[code];
    if (hz === undefined) throw new Error(`Unknown report-rate code ${code}.`);
    return hz;
  }

  /** 14 slots x 4 bytes with no echo byte. Read late in a status read, so it retries once. */
  async getKeyMatrix(profile = 0): Promise<Uint8Array> {
    const read = async () => {
      const reply = await this.command([AM30_CMD.GET_KEYMATRIX, profile], { echoes: false });
      // A lost relay reply can leave an echoed command buffered; actions never start at 0x80 or above.
      if (reply[0] >= 0x80) throw new Error("The mouse returned a stale command instead of button mappings.");
      return reply;
    };
    try {
      return await read();
    } catch {
      return await read();
    }
  }

  /**
   * Read-modify-write of the whole options block; bytes not overridden are written back as read.
   * The read and the write run as one exclusive step, so another change cannot land between them.
   */
  private patchOptionParam0(
    overrides: Record<number, number | ((current: number, block: Uint8Array) => number)>,
  ): Promise<void> {
    return this.exclusive(() => this.patchOptions(overrides));
  }

  /** The body of `patchOptionParam0`. Call it only from inside `exclusive`. */
  private async patchOptions(
    overrides: Record<number, number | ((current: number, block: Uint8Array) => number)>,
  ): Promise<void> {
    this.assertModelVerified();
    const current = await this.getOptionParam0();
    const block = new Uint8Array(AM30_REPORT_SIZE);
    block.set(current.subarray(8, AM30_REPORT_SIZE), 8);
    block[0] = AM30_CMD.SET_OPTIONS;
    for (const [offset, value] of Object.entries(overrides)) {
      const i = Number(offset);
      block[i] = (typeof value === "function" ? value(current[i], current) : value) & 0xff;
    }
    await this.sendWrite(block);
    // Read the block back, as the maintainer asked: the mouse reports every byte this setter changed.
    const kept = await this.getOptionParam0();
    const lost = Object.keys(overrides).map(Number).find((i) => kept[i] !== block[i]);
    if (lost !== undefined) {
      throw new Error(`The mouse did not keep the change: options byte ${lost} reads ${kept[lost]}, not ${block[lost]}.`);
    }
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  private buttonSlots() {
    return this.profile.buttons;
  }

  /** Active onboard profile, 0-based, or null when `85` is not answered. */
  private async readProfile(): Promise<number | null> {
    const active = (await this.command([AM30_GET_PROFILE]))[1];
    return active < AM30_PROFILE_COUNT ? active : null;
  }

  /** 1-based. The vendor app confirms with `85`, then always turns Blast Mode off. */
  setProfile(profile: number): Promise<number> {
    return this.exclusive(() => this.switchProfile(profile));
  }

  private async switchProfile(profile: number): Promise<number> {
    if (!Number.isInteger(profile) || profile < 1 || profile > AM30_PROFILE_COUNT) {
      throw new Error(`The Angry Miao Infinity .100 has onboard profiles 1 to ${AM30_PROFILE_COUNT}.`);
    }
    // Unknown from here on: the mouse may switch even if the send or every confirmation fails.
    this.profileConfirmed = false;
    await this.sendWrite(Uint8Array.from([AM30_SET_PROFILE, profile - 1, AM30_PROFILE_COUNT]));
    let active: number | null = null;
    for (let attempt = 0; attempt < 3 && active !== profile - 1; attempt++) {
      if (attempt > 0) await delay(100);
      // One unanswered read does not mean the switch failed, so the remaining attempts still run.
      try { active = await this.readProfile(); } catch { active = null; }
    }
    if (active !== profile - 1) {
      this.profileConfirmed = active !== null;
      if (active !== null) this.currentProfile = active;
      throw new Error(active === null
        ? `The mouse did not confirm the switch to profile ${profile}. Read the status again.`
        : `The mouse stayed on profile ${active + 1}.`);
    }
    this.currentProfile = active;
    this.profileConfirmed = true;
    await this.writeBlastMode(false);
    return profile;
  }

  /** `50` and `D0` name a profile, so the mappings stay read-only until `85` confirms the active one. */
  private confirmedProfile(): number {
    if (!this.profileConfirmed) {
      throw new Error("The active profile is unknown, so button mappings are read-only. Read the status again.");
    }
    return this.currentProfile;
  }

  getButtonOptions(): string[] {
    return AM30_BUTTON_ACTIONS.map(([label]) => label);
  }

  /** The vendor app locks Left to Left Click so the mouse always keeps a primary click. */
  setButtonMapping(button: string, action: string): Promise<void> {
    return this.exclusive(() => this.writeButton(this.confirmedProfile(), button, action));
  }

  private async writeButton(profile: number, button: string, action: string): Promise<void> {
    const target = this.buttonSlots().find((b) => b.name === button);
    if (!target) throw new Error(`Unknown button "${button}".`);
    const value = am30EncodeButtonAction(button === "Left" ? "Left Click" : action);
    if (!value) throw new Error(`Unsupported button action "${action}".`);
    const cmd = new Uint8Array(AM30_REPORT_SIZE);
    cmd.set([AM30_CMD.SET_KEYMATRIX, profile, target.slot]);
    cmd.set(value, 8);
    await this.sendWrite(cmd);
  }

  /** Rewrites each button that differs from its factory action, as the vendor's restore does. */
  resetButtonMappings(): Promise<void> {
    return this.exclusive(async () => {
      // The comparison and every write use the one profile read here.
      const profile = this.confirmedProfile();
      const matrix = await this.getKeyMatrix(profile);
      for (const { name, slot } of this.buttonSlots()) {
        const action = AM30_DEFAULT_BUTTON_MAPPINGS[name];
        if (am30DecodeButtonAction(matrix.subarray(slot * 4, slot * 4 + 4)) !== action) {
          await this.writeButton(profile, name, action);
        }
      }
    });
  }

  /** All eight stage slots; stages past the count keep their values for when it grows again. */
  async getDpi(): Promise<{ stages: Am30DpiStage[]; activeIndex: number; count: number }> {
    // No profile byte: `D4` answers for the active profile, as the vendor app reads it.
    const resp = await this.command([AM30_CMD.GET_DPI]);
    const count = Math.min(resp[3], AM30_MAX_DPI_STAGES);
    if (count === 0) throw new Error("The Angry Miao Infinity .100 reported no DPI stages.");
    const stages: Am30DpiStage[] = [];
    for (let i = 0; i < AM30_MAX_DPI_STAGES; i++) {
      const rgb = AM30_DPI_RGB_OFFSET + i * 3;
      stages.push({
        x: resp[AM30_DPI_X_OFFSET + i * 2] | (resp[AM30_DPI_X_OFFSET + 1 + i * 2] << 8),
        y: resp[AM30_DPI_Y_OFFSET + i * 2] | (resp[AM30_DPI_Y_OFFSET + 1 + i * 2] << 8),
        rgb: (resp[rgb] << 16) | (resp[rgb + 1] << 8) | resp[rgb + 2],
      });
    }
    return { stages, activeIndex: Math.min(resp[2], count - 1), count };
  }

  /** `54`: the whole eight-stage table with the active stage and the count. */
  private async writeStageTable(stages: Am30DpiStage[], active: number, count: number): Promise<void> {
    const cmd = new Uint8Array(AM30_REPORT_SIZE);
    cmd.set([AM30_CMD.SET_DPI, 0, active, count]);
    stages.forEach((stage, i) => {
      cmd.set([stage.x & 0xff, stage.x >> 8], AM30_DPI_X_OFFSET + i * 2);
      cmd.set([stage.y & 0xff, stage.y >> 8], AM30_DPI_Y_OFFSET + i * 2);
      cmd.set([(stage.rgb >> 16) & 0xff, (stage.rgb >> 8) & 0xff, stage.rgb & 0xff], AM30_DPI_RGB_OFFSET + i * 3);
    });
    await this.sendWrite(cmd);
  }

  setDpiForStage(x: number, y: number, index: number): Promise<number> {
    return this.exclusive(() => this.writeStageDpi(x, y, index));
  }

  /** Reads the table, edits one stage and writes it back; out-of-range `index` means the active stage. */
  private async writeStageDpi(x: number, y: number, index: number): Promise<number> {
    const { minDpi, maxDpi, dpiStep } = this.profile;
    if (![x, y].every((v) => Number.isInteger(v) && v >= minDpi && v <= maxDpi && (v - minDpi) % dpiStep === 0)) {
      throw new Error(`DPI must be ${minDpi}..${maxDpi} in ${dpiStep} DPI steps.`);
    }
    const { stages, activeIndex, count } = await this.getDpi();
    const target = index >= 0 && index < count ? index : activeIndex;
    stages[target] = { ...stages[target], x, y };
    await this.writeStageTable(stages, activeIndex, count);
    return x;
  }

  /** The stage editor's shared entry point; one value sets both axes. */
  setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.exclusive(() => this.writeStageDpi(dpi, dpi, stage));
  }

  async setDpi(dpi: number, dpiY = dpi): Promise<number> {
    // An out-of-range stage targets the active stage of the table `writeStageDpi` reads, so `D4` runs once.
    await this.exclusive(() => this.writeStageDpi(dpi, dpiY, -1));
    return dpi;
  }

  setDpiStageColor(index: number, color: string): Promise<string> {
    return this.exclusive(async () => {
      const match = /^#?([0-9a-f]{6})$/i.exec(color);
      if (!match) throw new Error(`Invalid DPI stage colour "${color}".`);
      const rgb = parseInt(match[1], 16);
      const { stages, activeIndex, count } = await this.getDpi();
      const target = index >= 0 && index < count ? index : activeIndex;
      stages[target] = { ...stages[target], rgb };
      await this.writeStageTable(stages, activeIndex, count);
      return `#${match[1].toLowerCase()}`;
    });
  }

  setActiveDpiStage(index: number): Promise<number> {
    return this.exclusive(async () => {
      const { stages, count } = await this.getDpi();
      const target = Math.max(0, Math.min(index, count - 1));
      await this.writeStageTable(stages, target, count);
      return target;
    });
  }

  /** The DPI button cycles through the first `count` stages; the active stage clamps to the last. */
  setDpiStageCount(count: number): Promise<number> {
    return this.exclusive(async () => {
      if (!Number.isInteger(count) || count < 1 || count > AM30_MAX_DPI_STAGES) {
        throw new Error(`The Angry Miao Infinity .100 holds 1 to ${AM30_MAX_DPI_STAGES} DPI stages.`);
      }
      const { stages, activeIndex } = await this.getDpi();
      // The vendor app fills a slot it does not hold with 800 DPI, red.
      const filled = stages.map((stage) => (stage.x === 0 ? { x: 800, y: 800, rgb: 0xff0000 } : stage));
      await this.writeStageTable(filled, Math.min(activeIndex, count - 1), count);
      return count;
    });
  }

  async setReportRate(hz: number): Promise<number> {
    const code = AM30_RATE_ENCODE[hz];
    if (code === undefined || !this.supportedPollingRates.includes(hz)) {
      throw new Error(`Unsupported rate ${hz} Hz. Supported: ${this.supportedPollingRates.join(", ")}`);
    }
    // Keep the debounce stop, as the vendor app does: its raw bytes are per rate.
    const raw = (block: Uint8Array) => am30DebounceRaw(
      hz,
      am30DebounceGear(AM30_RATE_DECODE[block[AM30_OPT0_REPORT_RATE]], block[AM30_OPT0_DEBOUNCE]),
    );
    await this.patchOptionParam0({
      [AM30_OPT0_REPORT_RATE]: code,
      [AM30_OPT0_DEBOUNCE]: (_, block) => raw(block).usb,
      [AM30_OPT0_DEBOUNCE_24G]: (_, block) => raw(block).rf,
      [AM30_OPT0_DEBOUNCE_BT]: (_, block) => raw(block).bt,
    });
    return hz;
  }

  async setPollingRate(rate: number): Promise<number> {
    return this.setReportRate(rate);
  }

  async setLiftOffDistance(level: Am30LiftOff): Promise<Am30LiftOff> {
    const index = AM30_LIFT_OFF_LEVELS.indexOf(level);
    if (index < 0) throw new Error(`Lift-off level "${level}" is not available on this model.`);
    await this.patchOptionParam0({ [AM30_OPT0_LIFT_OFF]: index });
    return level;
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    await this.patchOptionParam0({ [AM30_OPT0_ANGLE_SNAP]: enabled ? 1 : 0 });
    return enabled;
  }

  getDebounceMaxMs(): number {
    return Math.max(...AM30_DEBOUNCE_GEARS_MS);
  }

  getDebounceOptions(): number[] {
    return [...AM30_DEBOUNCE_GEARS_MS].sort((a, b) => a - b);
  }

  /** One slider sets all three links, as in the vendor app. */
  async setDebounceTime(ms: number): Promise<number> {
    const distance = AM30_DEBOUNCE_GEARS_MS.map((label) => Math.abs(label - ms));
    const gear = distance.indexOf(Math.min(...distance));
    const raw = (block: Uint8Array) => am30DebounceRaw(AM30_RATE_DECODE[block[AM30_OPT0_REPORT_RATE]], gear);
    await this.patchOptionParam0({
      [AM30_OPT0_DEBOUNCE]: (_, block) => raw(block).usb,
      [AM30_OPT0_DEBOUNCE_24G]: (_, block) => raw(block).rf,
      [AM30_OPT0_DEBOUNCE_BT]: (_, block) => raw(block).bt,
    });
    return AM30_DEBOUNCE_GEARS_MS[gear];
  }

  getSleepOptions(): number[] {
    return [...AM30_SLEEP_OPTIONS];
  }

  /** The vendor app edits each link's timer on its own, so only the current link's is written. */
  async setSleepTimeout(seconds: number): Promise<number> {
    const s = Math.max(0, Math.min(0xffff, Math.round(seconds)));
    const raw = s === 0 ? AM30_SLEEP_NEVER : s;
    const offset = this.sleepOffset;
    await this.patchOptionParam0({ [offset]: raw & 0xff, [offset + 1]: (raw >> 8) & 0xff });
    return s;
  }

  private get sleepOffset(): number {
    return this.transport === "bluetooth" ? AM30_OPT0_SLEEP_BT : AM30_OPT0_SLEEP_24G;
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    await this.patchOptionParam0({
      [AM30_OPT0_FLAGS]: (current) => enabled ? current | AM30_OPT0_FLAG_RIPPLE : current & ~AM30_OPT0_FLAG_RIPPLE,
    });
    return enabled;
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    await this.patchOptionParam0({ [AM30_OPT0_MOTION_SYNC]: enabled ? 1 : 0 });
    return enabled;
  }

  /** Angry Miao's "Blast Mode". */
  setTurboMode(enabled: boolean): Promise<boolean> {
    return this.exclusive(() => this.writeBlastMode(enabled));
  }

  private async writeBlastMode(enabled: boolean): Promise<boolean> {
    await this.sendWrite(Uint8Array.from([AM30_SET_BLAST_MODE, enabled ? 1 : 0]));
    this.blastMode = enabled;
    return enabled;
  }

  private mouseLight(opt0: Uint8Array): MouseLighting {
    const rgb = opt0.subarray(AM30_OPT0_LIGHT_COLOR, AM30_OPT0_LIGHT_COLOR + 3);
    return {
      zone: "Mouse",
      modes: ["Off", "Static"],
      mode: opt0[AM30_OPT0_LIGHT] ? "Static" : "Off",
      color: `#${Array.from(rgb, (b) => b.toString(16).padStart(2, "0")).join("")}`,
      color2: null,
      colorModes: ["Static"],
      dualColorModes: [],
      reactiveModes: [],
      speeds: [],
      speed: null,
    };
  }

  /** The vendor's mouse light panel writes its one colour into both RGB slots. */
  setLighting(
    lighting: Pick<MouseLighting, "mode" | "color"> & Partial<Pick<MouseLighting, "zone" | "speed" | "brightness">>,
  ): Promise<MouseLighting> {
    return this.exclusive(() => this.writeLighting(lighting));
  }

  private async writeLighting(
    lighting: Pick<MouseLighting, "mode" | "color"> & Partial<Pick<MouseLighting, "zone" | "speed" | "brightness">>,
  ): Promise<MouseLighting> {
    if (lighting.zone === "Receiver") return this.setReceiverLight(lighting);
    if (lighting.mode !== "Off" && lighting.mode !== "Static") {
      throw new Error(`Unsupported lighting mode: ${lighting.mode}.`);
    }
    const overrides: Record<number, number> = { [AM30_OPT0_LIGHT]: lighting.mode === "Static" ? 1 : 0 };
    if (lighting.mode === "Static" && lighting.color) {
      const match = /^#?([0-9a-f]{6})$/i.exec(lighting.color);
      if (!match) throw new Error(`Invalid lighting colour: ${lighting.color}.`);
      const value = parseInt(match[1], 16);
      [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff].forEach((byte, i) => {
        overrides[AM30_OPT0_LIGHT_COLOR + i] = byte;
        overrides[AM30_OPT0_LIGHT_COLOR_2 + i] = byte;
      });
    }
    await this.patchOptions(overrides);
    return this.mouseLight(await this.getOptionParam0());
  }

  /** Commands for the receiver itself: straight to it, never relayed to the mouse. */
  private receiverCommand(packet: Uint8Array, expectReply: boolean, echoes = true): Promise<Uint8Array | null> {
    return this.enqueue(async () => {
      await this.open();
      await this.rawSend(packet);
      await delay(10);
      return expectReply ? this.verifyReply(await this.rawRead(), packet[0], echoes) : null;
    });
  }

  /** Raw `F7` status reply, which carries no checksum and no echo byte. */
  private readReceiverStatus(): Promise<Uint8Array> {
    return this.enqueue(async () => {
      await this.open();
      await this.rawSend([AM30_RELAY.GET_STATUS]);
      await delay(10);
      return this.rawRead();
    });
  }

  /** The vendor app's order: USB, a 500 ms pause, RF, LED. */
  private async readReceiverFirmware(): Promise<string[]> {
    const known = this.receiverFirmware;
    const read = async (command: number, echoes = true) => {
      try { return await this.receiverCommand(am30EncodeCommand([command]), true, echoes); } catch { return null; }
    };
    // A failed read never replaces a version that is already known.
    if (!known.usb) {
      known.usb = await read(AM30_RECEIVER_GET_USB_VERSION) ?? known.usb;
      if (!known.rf) await delay(500);
    }
    if (!known.rf) known.rf = await read(AM30_RECEIVER_GET_RF_VERSION, false) ?? known.rf;
    if (!known.led) known.led = await read(AM30_RECEIVER_GET_LED_VERSION) ?? known.led;
    return am30ReceiverFirmwareLabels(known.usb, known.rf, known.led);
  }

  /** The receiver answers on its own while the mouse sleeps, is off, or is on another link. */
  private async receiverOnlyStatus(receiverStatus: Uint8Array): Promise<MouseStatus> {
    let receiverLight: MouseLighting | undefined;
    try { receiverLight = await this.readReceiverLight(); } catch { /* Optional: the zone stays hidden. */ }
    const firmware = await this.readReceiverFirmware();
    const spareBattery = am30DecodeSpareBattery(receiverStatus);
    const { brand } = ANGRY_MIAO_INFINITY_PROFILE;
    // No mouse answers, so the receiver gets its own name instead of the mouse's.
    const name = `${brand} Receiver`;
    return {
      brand,
      name,
      ui: {
        family: "angry-miao",
        settingsReady: false,
        receiverOnly: true,
        defaultDisplayName: name,
        hideAdvancedLighting: true,
        separateLightingZones: true,
        statusNote: "The receiver is connected, but the mouse is not answering. Wake it, or switch it to 2.4 GHz.",
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      liftOffDistance: null,
      connectionType: "Wireless",
      connectionDetail: "2.4 GHz",
      firmware,
      ...(spareBattery ? { spareBattery } : {}),
      ...(receiverLight ? { lightingZones: [receiverLight] } : {}),
    };
  }

  private async readReceiverLight(): Promise<MouseLighting> {
    const light = await this.receiverCommand(am30EncodeCommand([AM30_RECEIVER_GET_LIGHT]), true);
    const power = await this.receiverCommand(am30EncodeCommand([AM30_RECEIVER_GET_LIGHT_SWITCH]), true);
    const decoded = am30DecodeReceiverLight(light!, power!);
    return {
      zone: "Receiver",
      modes: ["Off", ...RECEIVER_EFFECTS],
      mode: decoded.enabled ? RECEIVER_EFFECTS[decoded.effect - 1] : "Off",
      color: decoded.color,
      color2: null,
      // The vendor panel hides the colour for neon and the speed for always on.
      colorModes: RECEIVER_EFFECTS.filter((mode) => mode !== "Neon"),
      dualColorModes: [],
      reactiveModes: RECEIVER_EFFECTS.filter((mode) => mode !== "Static"),
      speeds: [...AM30_RECEIVER_SPEEDS],
      speed: decoded.speed,
      brightness: decoded.brightness,
      brightnessLevels: [...AM30_RECEIVER_BRIGHTNESS],
    };
  }

  private async setReceiverLight(
    lighting: Pick<MouseLighting, "mode" | "color"> & Partial<Pick<MouseLighting, "speed" | "brightness">>,
  ): Promise<MouseLighting> {
    if (this.transport !== "dongle") throw new Error("The receiver light needs the 2.4 GHz receiver.");
    if (lighting.mode !== "Off") {
      const effect = lighting.mode ? RECEIVER_EFFECTS.indexOf(lighting.mode) + 1 : 0;
      if (effect < 1) throw new Error(`Unsupported receiver light effect: ${lighting.mode}.`);
      await this.receiverCommand(am30EncodeReceiverLight({
        effect,
        speed: lighting.speed ?? 1,
        brightness: lighting.brightness ?? 100,
        color: lighting.color ?? "#ffffff",
      }), false);
      await delay(30);
    }
    await this.receiverCommand(am30EncodeCommand([AM30_RECEIVER_SET_LIGHT_SWITCH, lighting.mode === "Off" ? 0 : 1]), false);
    return this.readReceiverLight();
  }

  readStatus(): Promise<MouseStatus> {
    return this.exclusive(() => this.readStatusNow());
  }

  private async readStatusNow(): Promise<MouseStatus> {
    await this.open();
    this.firmwareCode = null;
    // The last verified id stays until `8F` answers again, so a write made during this read still goes out.
    let receiverStatus: Uint8Array | null = null;
    if (this.transport === "dongle") {
      receiverStatus = await this.readReceiverStatus();
      if (receiverStatus[AM30_STATUS_MOUSE_OFFLINE] !== 0) {
        // The mouse is absent, so nothing it reported earlier holds any more.
        this.deviceId = null;
        this.resolvedProfile = null;
        this.profileConfirmed = false;
        return this.receiverOnlyStatus(receiverStatus);
      }
    }
    // Read first: `D0` and `50` take the profile index.
    let profile: number | null = null;
    try { profile = await this.readProfile(); } catch { /* Optional: the profile selector stays hidden. */ }
    this.profileConfirmed = profile !== null;
    if (profile !== null) this.currentProfile = profile;
    let deviceId: number | null = null;
    try { deviceId = await this.getDeviceId(); } catch { /* Unknown: settings stay read-only. */ }
    this.deviceId = deviceId;
    this.resolvedProfile = this.deviceId === null ? null : ANGRY_MIAO_PROFILES.get(this.deviceId) ?? null;
    const model = this.profile;
    const name = this.resolvedProfile
      ? `${model.brand} ${model.model}`
      : this.device.productName?.trim() || "Angry Miao mouse";

    // The DPI read has to work: it proves the relay and checksum path.
    const dpi = await this.getDpi();
    const active = dpi.stages[dpi.activeIndex] ?? dpi.stages[0];
    const [opt0Result, matrixResult] = await Promise.allSettled([
      this.getOptionParam0(),
      // Without a confirmed profile the mappings stay hidden rather than show a guessed profile's.
      profile !== null ? this.getKeyMatrix(profile) : Promise.resolve(null),
      this.getFirmwareVersion(),
    ]);
    const opt0 = opt0Result.status === "fulfilled" ? opt0Result.value : null;
    // Only this read's own `D0` reply, never another call's.
    const matrix = matrixResult.status === "fulfilled" ? matrixResult.value : null;
    const buttonMappings = matrix && Object.fromEntries(this.buttonSlots().map(({ name, slot }) => [
      name, am30DecodeButtonAction(matrix.subarray(slot * 4, slot * 4 + 4)),
    ]));
    const { count } = dpi;

    // F7 byte 2 mirrors the mouse battery through the receiver; D6 reads it from the mouse itself.
    let battery: ReturnType<typeof am30DecodeBattery> = { percent: null, state: "Unknown" };
    try { battery = am30DecodeBattery(await this.command([AM30_GET_BATTERY])); } catch { /* Optional. */ }
    if (battery.percent === null && this.transport === "bluetooth") {
      try { battery = { percent: await this.bluetoothBattery(), state: "Unknown" }; } catch { /* Optional. */ }
    }
    let turboMode: boolean | undefined;
    try {
      turboMode = this.blastMode ?? (await this.command([AM30_GET_BLAST_MODE]))[1] === 1;
    } catch { /* Optional: the switch stays hidden. */ }
    let usbCode: number | null = null;
    // The vendor app reads `AD` on the cable only; through the receiver it reads 0.
    if (this.transport === "direct") {
      try {
        const reply = await this.command([AM30_GET_USB_VERSION]);
        usbCode = reply[1] | (reply[2] << 8);
      } catch { /* Optional: the package version needs it. */ }
    }
    const firmware = am30FirmwareLabels(usbCode, this.firmwareCode || null);
    let receiverLight: MouseLighting | undefined;
    let spareBattery: ReturnType<typeof am30DecodeSpareBattery> = null;
    if (this.transport === "dongle") {
      try { receiverLight = await this.readReceiverLight(); } catch { /* Optional: the zone stays hidden. */ }
      firmware.push(...await this.readReceiverFirmware());
      if (receiverStatus) spareBattery = am30DecodeSpareBattery(receiverStatus);
    }
    const mouseLight = opt0 ? this.mouseLight(opt0) : undefined;
    const rawSleep = opt0 ? opt0[this.sleepOffset] | (opt0[this.sleepOffset + 1] << 8) : null;
    const wireless = this.transport !== "direct";

    return {
      brand: model.brand,
      name,
      ui: {
        family: "angry-miao",
        settingsReady: this.modelVerified,
        defaultDisplayName: name,
        hideAdvancedLighting: true,
        separateLightingZones: true,
        dpiStageEditor: {
          maxStages: AM30_MAX_DPI_STAGES,
          minDpi: model.minDpi,
          maxDpi: model.maxDpi,
          stepDpi: model.dpiStep,
          countEditable: true,
        },
        ...(this.modelVerified ? {} : {
          statusNote: `This mouse reports device id ${this.deviceId ?? "unknown"}, which OpenMouse has not verified, so its settings are read-only.`,
        }),
      },
      dpi: active.x,
      dpiY: active.y,
      supportsSeparateDpiAxes: true,
      dpiStages: dpi.stages.slice(0, count).map((stage) => stage.x),
      dpiStageColors: dpi.stages.slice(0, count).map((stage) => `#${stage.rgb.toString(16).padStart(6, "0")}`),
      activeDpiStage: dpi.activeIndex,
      pollingRateHz: (opt0 && AM30_RATE_DECODE[opt0[AM30_OPT0_REPORT_RATE]]) || 1000,
      supportedPollingRates: this.supportedPollingRates,
      connectionType: wireless ? "Wireless" : "Wired",
      connectionDetail: { bluetooth: "Bluetooth", dongle: "2.4 GHz", direct: "USB" }[this.transport],
      liftOffDistance: opt0 ? AM30_LIFT_OFF_LEVELS[opt0[AM30_OPT0_LIFT_OFF]] ?? AM30_LIFT_OFF_LEVELS[0] : null,
      angleSnapping: opt0 ? opt0[AM30_OPT0_ANGLE_SNAP] !== 0 : null,
      debounceMs: null,
      rippleControl: null,
      sleepTimeout: rawSleep === AM30_SLEEP_NEVER ? 0 : rawSleep,
      activeProfile: profile === null ? null : profile + 1,
      ...(profile !== null ? { profileCount: AM30_PROFILE_COUNT } : {}),
      firmware: [...firmware, model.sensor],
      batteryPercent: battery.percent,
      batteryState: battery.state,
      ...(spareBattery ? { spareBattery } : {}),
      ...(opt0 ? {
        debounceMs: AM30_DEBOUNCE_GEARS_MS[am30DebounceGear(AM30_RATE_DECODE[opt0[AM30_OPT0_REPORT_RATE]], opt0[AM30_OPT0_DEBOUNCE])],
        rippleControl: (opt0[AM30_OPT0_FLAGS] & AM30_OPT0_FLAG_RIPPLE) !== 0,
        motionSync: opt0[AM30_OPT0_MOTION_SYNC] === 1,
        lighting: mouseLight,
      } : {}),
      ...(receiverLight ? { lightingZones: [...(mouseLight ? [mouseLight] : []), receiverLight] } : {}),
      ...(turboMode !== undefined ? { turboMode } : {}),
      ...(buttonMappings ? {
        buttonMappings,
        buttonOptions: this.getButtonOptions(),
        defaultButtonMappings: { ...AM30_DEFAULT_BUTTON_MAPPINGS },
        fixedButtons: ["Left"],
      } : {}),
    };
  }
}
