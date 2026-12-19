import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.ts";
import {
  REDRAGON_M719_PRO_BRIGHTNESS_PERCENTS,
  REDRAGON_M719_PRO_BUTTONS,
  REDRAGON_M719_PRO_BUTTON_ACTIONS,
  REDRAGON_M913_BUTTONS,
  REDRAGON_M719_PRO_COMMAND,
  REDRAGON_M719_PRO_COMMAND_REPORT_ID,
  REDRAGON_M719_PRO_COMMAND_USAGE_PAGE,
  REDRAGON_M719_PRO_DPI_MAX,
  REDRAGON_M719_PRO_DPI_MIN,
  REDRAGON_M719_PRO_DPI_OPTIONS,
  REDRAGON_M719_PRO_DPI_STEP,
  REDRAGON_M719_PRO_EEPROM,
  REDRAGON_M719_PRO_MAX_CHUNK_LENGTH,
  REDRAGON_M719_PRO_MAX_DPI_STAGES,
  REDRAGON_M719_PRO_NOTIFY_REPORT_ID,
  REDRAGON_M719_PRO_NOTIFY_USAGE_PAGE,
  REDRAGON_M719_PRO_POLLING_RATES,
  REDRAGON_M719_PRO_PRODUCTS,
  REDRAGON_M719_PRO_RESPONSE_REPORT_ID,
  REDRAGON_M719_PRO_RGB_EFFECT,
  REDRAGON_M719_PRO_SPEED_LEVELS,
  REDRAGON_M719_PRO_VENDOR_ID,
  REDRAGON_M719_PRO_WIRED_PRODUCT_ID,
  REDRAGON_M913_DPI_MAX,
  REDRAGON_M913_DPI_MIN,
  REDRAGON_M913_DPI_OPTIONS,
  REDRAGON_M913_WIRELESS_PRODUCT_ID,
  REDRAGON_M913_WIRED_PRODUCT_ID,
  redragonM913DecodeDpiStage,
  redragonM913DecodeMacro,
  redragonM913DecodeMacroAction,
  redragonM913EncodeDpiStage,
  redragonM913EncodeMacro,
  redragonM913EncodeMacroAction,
  redragonM913MacroRepeatFromCode,
  redragonM913MacroWrittenLength,
  redragonM913NearestDpi,
  REDRAGON_M913_MACRO_BASE,
  REDRAGON_M913_MACRO_STRIDE,
  type RedragonM913Macro,
  redragonM719ProDecodeBattery,
  redragonM719ProDecodeButtonAction,
  redragonM719ProDecodeConnectStatus,
  redragonM719ProDecodeDpiLedEffect,
  redragonM719ProDecodeDpiStage,
  redragonM719ProDecodeDpiStageColor,
  redragonM719ProDecodeHardwareNotification,
  redragonM719ProDecodePollingRate,
  redragonM719ProDecodeReadEeprom,
  redragonM719ProDecodeRgbLighting,
  redragonM719ProDecodeWriteEeprom,
  redragonM719ProEncodeButtonAction,
  redragonM719ProEncodeDpiLedEffect,
  redragonM719ProEncodeCommand,
  redragonM719ProEncodeDpiStage,
  redragonM719ProEncodeDpiStageColor,
  redragonM719ProEncodeGetBattery,
  redragonM719ProEncodeGetConnectStatus,
  redragonM719ProEncodeHandshake,
  redragonM719ProEncodePollingRate,
  redragonM719ProEncodeReadEeprom,
  redragonM719ProEncodeRgbLighting,
  redragonM719ProEncodeTellDriverStatus,
  redragonM719ProEncodeWriteEeprom,
  redragonM719ProNearestDpi,
  redragonM719ProNormalizeReply,
  redragonM719ProPacketChecksum,
  redragonM719ProPackScalar,
  redragonM719ProUnpackScalar,
  redragonM719ProVerifyDataChecksum,
  redragonM719ProVerifyHandshakeReply,
  redragonM719ProVerifyPacketChecksum,
  type RedragonM719ProDpiLedMode,
  type RedragonM719ProRgb,
  type RedragonM719ProRgbEffectCode,
  AQIRYS_POLARIS_BUTTONS,
  AQIRYS_POLARIS_DPI_MAX,
  AQIRYS_POLARIS_DPI_MIN,
  AQIRYS_POLARIS_DPI_OPTIONS,
  AQIRYS_POLARIS_HANDSHAKE_KEY,
  AQIRYS_POLARIS_LOD_ADDRESS,
  AQIRYS_POLARIS_MAX_DPI_STAGES,
  AQIRYS_POLARIS_PRODUCT_IDS,
  AQIRYS_POLARIS_WIRED_PRODUCT_ID,
  aqirysPolarisDecodeDpiStage,
  aqirysPolarisEncodeDpiStage,
  aqirysPolarisNearestDpi,
  REDRAGON_M991_BUTTONS,
  REDRAGON_M991_DPI_MAX,
  REDRAGON_M991_DPI_MIN,
  REDRAGON_M991_DPI_OPTIONS,
  REDRAGON_M991_DPI_STEP,
  REDRAGON_M991_PRODUCTS,
  REDRAGON_M991_WIRED_PRODUCT_ID,
  redragonM991DecodeDpiStage,
  redragonM991EncodeDpiStage,
  redragonM991NearestDpi,
} from "@openmouse/protocol/redragon";


/** What differs between the CompX mice that share this wire protocol and EEPROM layout. */
interface CompxModel {
  name: string;
  brand: MouseStatus["brand"];
  /** First byte of the handshake key when the OEM build differs from Redragon's 0x05. */
  handshakeKey?: number;
  /** Cfg.ini ShowDpiEffect=0: no configurable DPI-indicator LED zone. */
  mainLightingOnly?: boolean;
  /** DPI stages the mouse holds when it differs from the M719 family's 5. */
  maxDpiStages?: number;
  /** Lift-off distance record; absent on models where it was never captured. */
  liftOffAddress?: number;
  /** The vendor's Restore was captured as a bare 0x09 command. */
  factoryReset?: boolean;
  wiredProductId: number;
  dpiMin: number;
  dpiMax: number;
  dpiStep: number;
  dpiOptions: readonly number[];
  nearestDpi: (dpi: number) => number;
  encodeDpiStage: (dpi: number) => Uint8Array;
  decodeDpiStage: (bytes: ArrayLike<number>) => number;
  buttons: readonly { label: string; slot: number; offset: number }[];
}

const M719_PRO_MODEL: CompxModel = {
  brand: "Redragon",
  name: "Redragon M719RGB-PRO",
  wiredProductId: REDRAGON_M719_PRO_WIRED_PRODUCT_ID,
  dpiMin: REDRAGON_M719_PRO_DPI_MIN,
  dpiMax: REDRAGON_M719_PRO_DPI_MAX,
  dpiStep: REDRAGON_M719_PRO_DPI_STEP,
  dpiOptions: REDRAGON_M719_PRO_DPI_OPTIONS,
  nearestDpi: redragonM719ProNearestDpi,
  encodeDpiStage: redragonM719ProEncodeDpiStage,
  decodeDpiStage: redragonM719ProDecodeDpiStage,
  buttons: REDRAGON_M719_PRO_BUTTONS,
};

const M991_MODEL: CompxModel = {
  brand: "Redragon",
  name: "Redragon M991",
  wiredProductId: REDRAGON_M991_WIRED_PRODUCT_ID,
  dpiMin: REDRAGON_M991_DPI_MIN,
  dpiMax: REDRAGON_M991_DPI_MAX,
  dpiStep: REDRAGON_M991_DPI_STEP,
  dpiOptions: REDRAGON_M991_DPI_OPTIONS,
  nearestDpi: redragonM991NearestDpi,
  encodeDpiStage: redragonM991EncodeDpiStage,
  decodeDpiStage: redragonM991DecodeDpiStage,
  buttons: REDRAGON_M991_BUTTONS,
};

const M913_MODEL: CompxModel = {
  brand: "Redragon",
  name: "Redragon Impact Elite",
  wiredProductId: REDRAGON_M913_WIRED_PRODUCT_ID,
  dpiMin: REDRAGON_M913_DPI_MIN,
  dpiMax: REDRAGON_M913_DPI_MAX,
  dpiStep: 100,
  dpiOptions: REDRAGON_M913_DPI_OPTIONS,
  nearestDpi: redragonM913NearestDpi,
  encodeDpiStage: redragonM913EncodeDpiStage,
  decodeDpiStage: redragonM913DecodeDpiStage,
  buttons: REDRAGON_M913_BUTTONS,
};

const POLARIS_MODEL: CompxModel = {
  brand: "AQIRYS",
  handshakeKey: AQIRYS_POLARIS_HANDSHAKE_KEY,
  mainLightingOnly: true,
  maxDpiStages: AQIRYS_POLARIS_MAX_DPI_STAGES,
  liftOffAddress: AQIRYS_POLARIS_LOD_ADDRESS,
  factoryReset: true,
  name: "AQIRYS Polaris",
  wiredProductId: AQIRYS_POLARIS_WIRED_PRODUCT_ID,
  dpiMin: AQIRYS_POLARIS_DPI_MIN,
  dpiMax: AQIRYS_POLARIS_DPI_MAX,
  dpiStep: 100,
  dpiOptions: AQIRYS_POLARIS_DPI_OPTIONS,
  nearestDpi: aqirysPolarisNearestDpi,
  encodeDpiStage: aqirysPolarisEncodeDpiStage,
  decodeDpiStage: aqirysPolarisDecodeDpiStage,
  buttons: AQIRYS_POLARIS_BUTTONS,
};

/** Lift-off codes 1 and 2 (1 mm and 2 mm), in the Pulsar driver's naming. */
const LIFT_OFF_LEVELS = ["Medium", "High"] as const;

function decodeLiftOff(record: Uint8Array): "Medium" | "High" | null {
  const code = redragonM719ProUnpackScalar(record);
  return code === null ? null : LIFT_OFF_LEVELS[code - 1] ?? null;
}

function isM913Product(productId: number, productName = ""): boolean {
  if (productId !== REDRAGON_M913_WIRELESS_PRODUCT_ID && productId !== REDRAGON_M913_WIRED_PRODUCT_ID) return false;
  const name = productName.toLowerCase();
  return name.includes("m913") || name.includes("impact elite");
}

function compxModel(productId: number, productName = ""): CompxModel | undefined {
  // M913 shares its receiver/cable PIDs with M991. Product name is the only
  // reliable discriminator when a device exposes both pairs of IDs.
  if (productId === REDRAGON_M913_WIRELESS_PRODUCT_ID || productId === REDRAGON_M913_WIRED_PRODUCT_ID) {
    if (isM913Product(productId, productName)) return M913_MODEL;
    // Preserve M991 on the shared PIDs when the name is absent or does not
    // identify another model; simple PID-only matching cannot distinguish it.
    return M991_MODEL;
  }

  if (AQIRYS_POLARIS_PRODUCT_IDS.includes(productId)) return POLARIS_MODEL;
  if (REDRAGON_M719_PRO_PRODUCTS.has(productId)) return M719_PRO_MODEL;
  if (REDRAGON_M991_PRODUCTS.has(productId)) return M991_MODEL;
  return undefined;
}
const M913_DISPLAY_NAME = "Redragon Impact Elite";
const COMMAND_TIMEOUT_MS = 900;
const WRITE_RETRY_LIMIT = 4;
const WRITE_SETTLE_DELAY_MS = 15;
const OFFLINE_NOTE = "The mouse is off or asleep. Wake it or switch it on to read and change its settings.";

const MAIN_LIGHTING_MODES: readonly MouseLightingMode[] = [
  "Static",
  "Breathing single",
  "Neon",
  "Off",
];
const MAIN_COLOR_MODES: readonly MouseLightingMode[] = ["Static", "Breathing single"];
const MAIN_REACTIVE_MODES: readonly MouseLightingMode[] = ["Breathing single", "Neon"];
const M913_SPEED_LEVELS: readonly number[] = [1, 2, 3, 4, 5];
const M913_BRIGHTNESS_LEVELS: readonly number[] = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

function m913Lighting(mode: MouseLightingMode, color: string, speed: number, brightness: number): MouseLighting {
  return {
    zone: "Mouse",
    modes: MAIN_LIGHTING_MODES,
    mode,
    color,
    color2: null,
    colorModes: MAIN_COLOR_MODES,
    dualColorModes: [],
    reactiveModes: MAIN_REACTIVE_MODES,
    speeds: [...M913_SPEED_LEVELS],
    speed,
    brightness,
    brightnessLevels: [...M913_BRIGHTNESS_LEVELS],
  };
}

const DPI_INDICATOR_MODES: readonly MouseLightingMode[] = [
  "Static",
  "Breathing single",
  "Off",
];

/**
 * Format an `{ r, g, b }` object into a lowercase `#rrggbb` hex colour string.
 */
function rgbToHex({ r, g, b }: RedragonM719ProRgb): string {
  return `#${[r, g, b].map((channel) => (channel & 0xff).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Parse a `#rrggbb` hex colour string into `{ r, g, b }` channels.
 */
function hexToRgb(color: string): RedragonM719ProRgb {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
  if (!match) throw new Error(`Expected a #rrggbb colour, got "${color}".`);
  return {
    r: parseInt(match[1]!, 16),
    g: parseInt(match[2]!, 16),
    b: parseInt(match[3]!, 16),
  };
}

/**
 * Convert an EEPROM RGB effect code (`0x00`, `0x01`, `0x02`, `0x04`) into a UI `MouseLightingMode`.
 */
function effectToMode(effect: RedragonM719ProRgbEffectCode): MouseLightingMode {
  switch (effect) {
    case REDRAGON_M719_PRO_RGB_EFFECT.steady:
      return "Static";
    case REDRAGON_M719_PRO_RGB_EFFECT.breathing:
      return "Breathing single";
    case REDRAGON_M719_PRO_RGB_EFFECT.neon:
      return "Neon";
    default:
      return "Off";
  }
}

/**
 * Convert a UI `MouseLightingMode` into the hardware RGB effect code for EEPROM `0x00a0`.
 */
function modeToEffect(mode: MouseLightingMode | null): RedragonM719ProRgbEffectCode {
  switch (mode) {
    case "Static":
      return REDRAGON_M719_PRO_RGB_EFFECT.steady;
    case "Breathing single":
      return REDRAGON_M719_PRO_RGB_EFFECT.breathing;
    case "Neon":
      return REDRAGON_M719_PRO_RGB_EFFECT.neon;
    case "Off":
      return REDRAGON_M719_PRO_RGB_EFFECT.off;
    default:
      throw new Error(`Unsupported Redragon M719RGB-PRO lighting mode: ${String(mode)}.`);
  }
}

/**
 * Convert a DPI indicator LED mode byte (`0`, `1`, `2`) into a UI `MouseLightingMode`.
 */
function dpiLedCodeToMode(code: RedragonM719ProDpiLedMode): MouseLightingMode {
  if (code === 1) return "Static";
  if (code === 2) return "Breathing single";
  return "Off";
}

/**
 * Convert a UI `MouseLightingMode` into a DPI indicator LED mode byte (`0`, `1`, `2`).
 */
function modeToDpiLedCode(mode: MouseLightingMode | null): RedragonM719ProDpiLedMode {
  switch (mode) {
    case "Static":
      return 1;
    case "Breathing single":
      return 2;
    case "Off":
      return 0;
    default:
      throw new Error(`Unsupported Redragon M719RGB-PRO DPI indicator mode: ${String(mode)}.`);
  }
}

/**
 * Recursively check whether any HID collection exposes a Feature Report with `reportId`.
 */
function hasFeatureReport(
  collections: readonly HIDCollectionInfo[] | undefined,
  reportId: number,
): boolean {
  for (const collection of collections ?? []) {
    if ((collection.featureReports ?? []).some((report) => report.reportId === reportId)) {
      return true;
    }
    if (hasFeatureReport(collection.children, reportId)) return true;
  }
  return false;
}

/**
 * Recursively check whether any HID collection exposes an Input Report with `reportId`.
 */
function hasInputReport(
  collections: readonly HIDCollectionInfo[] | undefined,
  reportId: number,
): boolean {
  for (const collection of collections ?? []) {
    if ((collection.inputReports ?? []).some((report) => report.reportId === reportId)) {
      return true;
    }
    if (hasInputReport(collection.children, reportId)) return true;
  }
  return false;
}

/**
 * Recursively check whether any HID collection matches `usagePage`.
 */
function hasUsagePage(
  collections: readonly HIDCollectionInfo[] | undefined,
  usagePage: number,
): boolean {
  for (const collection of collections ?? []) {
    if (collection.usagePage === usagePage) return true;
    if (hasUsagePage(collection.children, usagePage)) return true;
  }
  return false;
}

/**
 * Check whether `device` exposes the Redragon M719RGB-PRO command collection
 * (Feature Report `0x08` on Usage Page `0xff02`).
 */
function hasCommandChannel(device: HIDDevice): boolean {
  return hasFeatureReport(device.collections, REDRAGON_M719_PRO_COMMAND_REPORT_ID)
    || hasUsagePage(device.collections, REDRAGON_M719_PRO_COMMAND_USAGE_PAGE);
}

/**
 * Check whether `device` exposes the Redragon M719RGB-PRO response/notification
 * collection (Input Report `0x09` on Usage Page `0xff01`).
 */
function hasResponseChannel(device: HIDDevice): boolean {
  return hasInputReport(device.collections, REDRAGON_M719_PRO_RESPONSE_REPORT_ID)
    || hasUsagePage(device.collections, REDRAGON_M719_PRO_NOTIFY_USAGE_PAGE);
}

/**
 * Sleep for `ms` milliseconds between multi-chunk or retried EEPROM writes.
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * WebHID driver client for the Redragon M719RGB-PRO (INVADER PRO) gaming mouse
 * (`0x25a7:0xfa7e` 2.4 GHz wireless receiver and `0x25a7:0xfab0` wired USB).
 * Also drives the Redragon M991 (`0x25a7:0xfa07` receiver, `0x25a7:0xfa08`
 * wired), which runs the same CompX firmware protocol with a PAW3370 sensor
 * and a ninth button; the model follows the PID.
 */
export class RedragonM719ProHidClient {
  readonly device: HIDDevice;
  private readonly model: CompxModel;
  private cmdDevice: HIDDevice | null = null;
  private notifyDevice: HIDDevice | null = null;
  private ambiguousPeers = false;
  private channelsResolved = false;
  private handshakeCompleted = false;
  private queue: Promise<unknown> = Promise.resolve();
  private notificationListener: (() => void) | null = null;
  private lastRgbSpeed = 5;
  private lastRgbBrightness = 10;
  private lastRgbColor: RedragonM719ProRgb = { r: 0xff, g: 0x00, b: 0x00 };

  private waiter: {
    command: number;
    address?: number;
    resolve: (reply: Uint8Array) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    const raw = new Uint8Array(
      event.data.buffer.slice(event.data.byteOffset, event.data.byteOffset + event.data.byteLength),
    );
    const payload = redragonM719ProNormalizeReply(raw);

    // Asynchronous hardware push notifications (physical DPI button or Profile Switch button).
    if (
      event.reportId === REDRAGON_M719_PRO_NOTIFY_REPORT_ID
      || (event.reportId === REDRAGON_M719_PRO_RESPONSE_REPORT_ID
        && payload[0] === REDRAGON_M719_PRO_COMMAND.hardwareNotify)
    ) {
      const notification = redragonM719ProDecodeHardwareNotification(raw, event.reportId);
      if (notification) {
        this.notificationListener?.();
      }
      return;
    }

    if (
      event.reportId !== REDRAGON_M719_PRO_RESPONSE_REPORT_ID
      && event.reportId !== REDRAGON_M719_PRO_COMMAND_REPORT_ID
    ) {
      return;
    }

    if (!redragonM719ProVerifyPacketChecksum(payload, event.reportId)) return;

    const waiter = this.waiter;
    if (!waiter || payload[0] !== waiter.command) return;
    if (
      waiter.address !== undefined
      && ((((payload[2] ?? 0) << 8) | (payload[3] ?? 0)) & 0xffff) !== waiter.address
    ) {
      return;
    }
    clearTimeout(waiter.timer);
    this.waiter = null;
    waiter.resolve(payload);
  };

  /**
   * Create a new Redragon M719RGB-PRO WebHID client bound to `device`.
   */
  constructor(device: HIDDevice) {
    this.device = device;
    this.model = compxModel(device.productId, device.productName ?? "") ?? M719_PRO_MODEL;
  }

  /**
   * Return `true` when `device` is a Redragon M719RGB-PRO command or response HID collection.
   */
  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== REDRAGON_M719_PRO_VENDOR_ID) return false;
    if (!compxModel(device.productId, device.productName ?? "")) return false;
    return hasCommandChannel(device) || hasResponseChannel(device);
  }

  /**
   * Score how suitable `device` is as the primary handle for a Redragon M719RGB-PRO,
   * preferring combined or command (`0xff02`) collections over notify-only (`0xff01`) siblings.
   */
  static supportScore(device: HIDDevice): number {
    if (!this.isSupported(device)) return 0;
    let score = 2;
    if (hasCommandChannel(device)) score += 12;
    if (hasResponseChannel(device)) score += 8;
    if (device.productId === compxModel(device.productId, device.productName ?? "")?.wiredProductId) score += 2;
    return score;
  }

  /**
   * Return the human-readable model name (`"Redragon M719RGB-PRO"`).
   */
  displayName(): string {
    return this.isM913() ? M913_DISPLAY_NAME : this.model.name;
  }

  /**
   * Return the canonical brand identifier (`"Redragon"`, or `"AQIRYS"` for the Polaris).
   */
  deviceBrand(): MouseStatus["brand"] {
    return this.model.brand;
  }

  /**
   * Return `true` when connected via the 2.4 GHz wireless receiver.
   */
  isWireless(): boolean {
    return this.device.productId !== this.model.wiredProductId;
  }

  private isM913(): boolean {
    return isM913Product(this.device.productId, this.device.productName ?? "");
  }

  /**
   * Return all discrete DPI steps supported by the PAW3325 hardware lookup table.
   */
  private get maxDpiStages(): number {
    return this.model.maxDpiStages ?? REDRAGON_M719_PRO_MAX_DPI_STAGES;
  }

  getDpiOptions(): number[] {
    return [...this.model.dpiOptions];
  }

  /**
   * Return the supported USB polling rates in Hz (`[125, 250, 500, 1000]`).
   */
  getSupportedPollingRates(): number[] {
    return [...REDRAGON_M719_PRO_POLLING_RATES];
  }

  /**
   * Bind command (`0xff02`, Feature Report 8) and response (`0xff01`, Input Report 9)
   * collections whether the platform exposes them on one `HIDDevice` or across
   * sibling `HIDDevice` entries in `navigator.hid.getDevices()`.
   * Marks the pairing ambiguous if multiple distinct split devices match the missing channel.
   */
  bindPeers(devices: readonly HIDDevice[]): void {
    this.ambiguousPeers = false;
    if (hasCommandChannel(this.device) && hasResponseChannel(this.device)) {
      this.cmdDevice = this.device;
      this.notifyDevice = this.device;
      this.channelsResolved = true;
      return;
    }

    const peers = devices.filter(
      (candidate) =>
        candidate.vendorId === this.device.vendorId
        && candidate.productId === this.device.productId,
    );
    const pool = peers.length > 0 ? peers : [this.device];

    const selectPeer = (predicate: (candidate: HIDDevice) => boolean): HIDDevice | null => {
      if (predicate(this.device)) return this.device;
      let candidates = pool.filter(predicate);
      if (candidates.length > 1 && this.device.productName) {
        const sameName = candidates.filter((c) => c.productName === this.device.productName);
        if (sameName.length > 0) candidates = sameName;
      }
      if (candidates.length > 1) {
        this.ambiguousPeers = true;
        return null;
      }
      return candidates[0] ?? null;
    };

    this.cmdDevice = selectPeer(hasCommandChannel);
    this.notifyDevice = selectPeer(hasResponseChannel);
    this.channelsResolved = true;
  }

  /**
   * Open the command and response HID collections and attach the input report listener.
   */
  async open(): Promise<void> {
    if (!RedragonM719ProHidClient.isSupported(this.device)) {
      throw new Error(`The ${this.model.name} vendor configuration collection is not present on this HID interface.`);
    }
    if (!this.channelsResolved) {
      if (hasCommandChannel(this.device) && hasResponseChannel(this.device)) {
        this.cmdDevice = this.device;
        this.notifyDevice = this.device;
        this.ambiguousPeers = false;
        this.channelsResolved = true;
      } else {
        const authorized = typeof navigator !== "undefined" && navigator.hid?.getDevices
          ? await navigator.hid.getDevices().catch(() => [])
          : [];
        this.bindPeers(authorized);
      }
    }

    if (this.ambiguousPeers) {
      throw new Error(
        `Multiple ${this.model.name} split HID interfaces are authorized; cannot unambiguously pair command (0xff02) and response (0xff01) collections.`,
      );
    }
    const cmd = this.cmdDevice;
    if (!cmd || !hasCommandChannel(cmd)) {
      throw new Error(`The ${this.model.name} command collection (0xff02, feature report 8) is missing.`);
    }
    const notify = this.notifyDevice;
    if (!notify || !hasResponseChannel(notify)) {
      throw new Error(`The ${this.model.name} response collection (0xff01, input report 9) is missing.`);
    }

    if (!cmd.opened) await cmd.open();
    if (notify !== cmd && !notify.opened) await notify.open();

    notify.removeEventListener("inputreport", this.onInputReport);
    notify.addEventListener("inputreport", this.onInputReport);
    if (this.device !== notify) {
      if (!this.device.opened) await this.device.open();
      this.device.removeEventListener("inputreport", this.onInputReport);
      this.device.addEventListener("inputreport", this.onInputReport);
    }
  }

  /**
   * Abort any in-flight command waiter and close all bound HID interfaces in serialized order.
   */
  async close(): Promise<void> {
    this.failWaiter(new Error(`The ${this.model.name} device was closed.`));
    await this.serialized(async () => {
      this.failWaiter(new Error(`The ${this.model.name} device was closed.`));
      this.notificationListener = null;
      this.handshakeCompleted = false;
      const devices = new Set<HIDDevice>([
        this.device,
        ...(this.cmdDevice ? [this.cmdDevice] : []),
        ...(this.notifyDevice ? [this.notifyDevice] : []),
      ]);
      for (const dev of devices) {
        dev.removeEventListener("inputreport", this.onInputReport);
        if (dev.opened) await dev.close().catch(() => undefined);
      }
      this.cmdDevice = null;
      this.notifyDevice = null;
      this.ambiguousPeers = false;
      this.channelsResolved = false;
    });
  }

  /**
   * Subscribe to asynchronous hardware notifications (physical DPI stage or profile button changes).
   */
  async startNotifications(onChange?: () => void): Promise<boolean> {
    await this.open();
    this.notificationListener = onChange ?? null;
    return true;
  }

  /**
   * Read the full mouse configuration, battery state, DPI stages, lighting zones, and button mappings.
   */
  async readStatus(): Promise<MouseStatus> {
    return await this.serialized(async () => {
      await this.open();
      const wireless = this.isWireless();

      if (wireless) {
        const online = await this.checkOnline();
        if (!online) {
          return this.unreadyStatus(OFFLINE_NOTE);
        }
      }

      await this.ensureHandshake();

      let snapshot: Awaited<ReturnType<typeof this.readHardwareSnapshot>>;
      try {
        snapshot = await this.readHardwareSnapshot();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return this.unreadyStatus(message);
      }

      const battery = await this.readBattery().catch(() => null);
      let batteryPercent: number | null = null;
      let batteryState: MouseStatus["batteryState"] = wireless ? "Unknown" : "Charging";
      if (battery) {
        // The M913 receiver reports battery in ten-percent units (4 means 40),
        // while the M719 reports a percentage directly.
        batteryPercent = this.isM913()
          ? Math.max(0, Math.min(100, battery.rawLevel * 10))
          : battery.percent;
        if (wireless) {
          batteryState = battery.charging
            ? (batteryPercent >= 100 ? "Full" : "Charging")
            : "Discharging";
        } else {
          batteryState = batteryPercent >= 100 ? "Full" : "Charging";
        }
      }

      const stageCount = snapshot.stageCount;
      const activeStage = Math.min(snapshot.activeStage, stageCount - 1);
      const visibleStages = snapshot.stages.slice(0, stageCount);
      const visibleColors = snapshot.stageColors.slice(0, stageCount).map(rgbToHex);
      const activeColorHex = visibleColors[activeStage] ?? rgbToHex(snapshot.stageColors[0]!);

      const mainLighting = this.isM913()
        ? this.buildM913MainLighting(snapshot.rgb)
        : this.buildMainLighting(snapshot.rgb);
      const dpiIndicatorLighting = this.buildDpiIndicatorLighting(snapshot.dpiLedMode, activeColorHex);

      return {
        brand: this.model.brand,
        name: this.displayName(),
        ui: {
          family: "redragon",
          defaultDisplayName: this.displayName(),
          settingsReady: true,
          valuesVerified: snapshot.dpiLedMode !== null,
          hideUnsupportedPollingRates: true,
          dpiStageEditor: this.isM913()
            ? {
                maxStages: this.maxDpiStages,
                countEditable: true,
                minDpi: REDRAGON_M913_DPI_MIN,
                maxDpi: REDRAGON_M913_DPI_MAX,
                stepDpi: 100,
              }
            : {
                maxStages: this.maxDpiStages,
                countEditable: true,
                minDpi: this.model.dpiMin,
                maxDpi: this.model.dpiMax,
                stepDpi: this.model.dpiStep,
              },
        },
        batteryPercent,
        batteryState,
        dpi: visibleStages[activeStage] ?? snapshot.stages[0] ?? 800,
        dpiStages: visibleStages,
        dpiStageColors: visibleColors,
        activeDpiStage: activeStage,
        pollingRateHz: snapshot.pollingHz,
        supportedPollingRates: [...REDRAGON_M719_PRO_POLLING_RATES],
        activeProfile: null,
        buttonMappings: snapshot.buttonMappings,
        // The Impact Elite has no shared macro pool: every button owns one
        // named macro region, so a single "Macro" action binds that region.
        buttonOptions: this.isM913()
          ? [...REDRAGON_M719_PRO_BUTTON_ACTIONS, "Macro"]
          : [...REDRAGON_M719_PRO_BUTTON_ACTIONS],
        fixedButtons: snapshot.fixedButtons,
        connectionType: wireless ? "Wireless" : "Wired",
        connectionDetail: wireless ? "2.4 GHz receiver" : "USB",
        liftOffDistance: snapshot.liftOffDistance,
        ...(this.model.liftOffAddress === undefined ? {} : { supportedLiftOffDistances: [...LIFT_OFF_LEVELS] }),
        lighting: mainLighting,
         // M913 has no configurable DPI-indicator LED zone. Its indicator
         // colours are fixed by firmware, so do not expose the M719 control.
         lightingZones: this.isM913() || this.model.mainLightingOnly ? [mainLighting] : [mainLighting, dpiIndicatorLighting],
        firmware: [],
      };
    });
  }

  /**
   * Write and verify the USB polling rate (`125`, `250`, `500`, or `1000` Hz) at EEPROM `0x0000`.
   */
  async setPollingRate(hz: number): Promise<number> {
    const encoded = redragonM719ProEncodePollingRate(hz);
    return await this.serialized(async () => {
      await this.requireReady();
      await this.writeEeprom(REDRAGON_M719_PRO_EEPROM.pollingRate, encoded);
      const readBack = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.pollingRate, 2);
      if (readBack[0] !== encoded[0] || readBack[1] !== encoded[1]) {
        const confirmed = redragonM719ProDecodePollingRate(readBack);
        throw new Error(`The mouse kept ${confirmed} Hz instead of ${hz} Hz.`);
      }
      return hz;
    });
  }

  /**
   * Update the DPI value of the currently active DPI stage.
   */
  async setDpi(dpi: number): Promise<number> {
    const min = this.isM913() ? REDRAGON_M913_DPI_MIN : this.model.dpiMin;
    const max = this.isM913() ? REDRAGON_M913_DPI_MAX : this.model.dpiMax;
    if (!Number.isFinite(dpi) || dpi < min || dpi > max) {
      throw new RangeError(
        `Redragon ${this.displayName()} DPI must be between ${min} and ${max}.`,
      );
    }
    const target = this.isM913() ? redragonM913NearestDpi(dpi) : this.model.nearestDpi(dpi);
    return await this.serialized(async () => {
      await this.requireReady();
      const activeStage = await this.readActiveStageIndex();
      return await this.writeStageDpi(activeStage, target);
    });
  }

  /**
   * Update the DPI value for a specific 0-based stage index (`0..4`).
   */
  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    if (!Number.isInteger(stage) || stage < 0 || stage >= this.maxDpiStages) {
      throw new RangeError(`${this.model.name} DPI stage must be 0–${this.maxDpiStages - 1}.`);
    }
    const min = this.isM913() ? REDRAGON_M913_DPI_MIN : this.model.dpiMin;
    const max = this.isM913() ? REDRAGON_M913_DPI_MAX : this.model.dpiMax;
    if (!Number.isFinite(dpi) || dpi < min || dpi > max) {
      throw new RangeError(
        `Redragon ${this.displayName()} DPI must be between ${min} and ${max}.`,
      );
    }
    const target = this.isM913() ? redragonM913NearestDpi(dpi) : this.model.nearestDpi(dpi);
    return await this.serialized(async () => {
      await this.requireReady();
      return await this.writeStageDpi(stage, target);
    });
  }

  /**
   * Switch the active 0-based DPI stage index (`0..stageCount-1`) at EEPROM `0x0004`.
   */
  async setActiveDpiStage(stage: number): Promise<number> {
    if (!Number.isInteger(stage) || stage < 0 || stage >= this.maxDpiStages) {
      throw new RangeError(`${this.model.name} active DPI stage must be 0–${this.maxDpiStages - 1}.`);
    }
    return await this.serialized(async () => {
      await this.requireReady();
      const stageCount = await this.readStageCount();
      if (stage >= stageCount) {
        throw new RangeError(`Stage ${stage + 1} is disabled (only ${stageCount} stages active).`);
      }
      await this.writeEeprom(REDRAGON_M719_PRO_EEPROM.activeDpiStage, redragonM719ProPackScalar(stage));
      const confirmed = await this.readActiveStageIndex();
      if (confirmed !== stage) {
        throw new Error(`The mouse kept DPI stage ${confirmed + 1} instead of ${stage + 1}.`);
      }
      return confirmed;
    });
  }

  /**
   * Set the number of enabled DPI stages (`1..5`) at EEPROM `0x0002`, clamping
   * `activeDpiStage` first if the active stage index would exceed `count - 1`.
   */
  async setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > this.maxDpiStages) {
      throw new RangeError(`${this.model.name} supports 1–${this.maxDpiStages} DPI stages.`);
    }
    return await this.serialized(async () => {
      await this.requireReady();
      const currentActive = await this.readActiveStageIndex();
      if (currentActive >= count) {
        const targetActive = count - 1;
        await this.writeEeprom(REDRAGON_M719_PRO_EEPROM.activeDpiStage, redragonM719ProPackScalar(targetActive));
        const confirmedActive = await this.readActiveStageIndex();
        if (confirmedActive !== targetActive) {
          throw new Error(`The mouse kept DPI stage ${confirmedActive + 1} instead of ${targetActive + 1}.`);
        }
      }
      await this.writeEeprom(REDRAGON_M719_PRO_EEPROM.dpiStageCount, redragonM719ProPackScalar(count));
      const confirmed = await this.readStageCount();
      if (confirmed !== count) {
        throw new Error(`The mouse kept ${confirmed} DPI stages instead of ${count}.`);
      }
      return confirmed;
    });
  }

  /** Write and verify the lift-off distance: "Medium" is 1 mm, "High" is 2 mm. */
  async setLiftOffDistance(value: "Low" | "Medium" | "High"): Promise<"Medium" | "High"> {
    const address = this.model.liftOffAddress;
    if (address === undefined) throw new Error(`${this.model.name} has no configurable lift-off distance.`);
    const code = LIFT_OFF_LEVELS.indexOf(value as "Medium" | "High") + 1;
    if (code === 0) throw new RangeError(`${this.model.name} lift-off distance must be 1 mm or 2 mm.`);
    return await this.serialized(async () => {
      await this.requireReady();
      await this.writeEeprom(address, redragonM719ProPackScalar(code));
      const confirmed = decodeLiftOff(await this.readEeprom(address, 2));
      if (confirmed !== value) throw new Error("The mouse did not keep the lift-off distance.");
      return confirmed;
    });
  }

  /** Restore every onboard setting to the factory default, like the vendor's Restore. */
  async factoryReset(): Promise<void> {
    if (!this.model.factoryReset) throw new Error(`${this.model.name} does not support factory reset.`);
    await this.serialized(async () => {
      await this.requireReady();
      // 0x09 is named `commit` in the shared table; on the wire it restores defaults.
      await this.exchange(redragonM719ProEncodeCommand(REDRAGON_M719_PRO_COMMAND.commit));
      this.handshakeCompleted = false;
    });
  }

  /**
   * Set the indicator RGB colour (`#rrggbb`) for a specific 0-based DPI stage (`0..4`).
   */
  async setDpiStageColor(stage: number, color: string): Promise<string> {
    if (!Number.isInteger(stage) || stage < 0 || stage >= this.maxDpiStages) {
      throw new RangeError(`${this.model.name} DPI stage must be 0–${this.maxDpiStages - 1}.`);
    }
    const rgb = hexToRgb(color);
    const expectedHex = rgbToHex(rgb);
    return await this.serialized(async () => {
      await this.requireReady();
      const address = REDRAGON_M719_PRO_EEPROM.dpiColors + stage * 4;
      await this.writeEeprom(address, redragonM719ProEncodeDpiStageColor(rgb));
      const readBack = await this.readEeprom(address, 4);
      const confirmedHex = rgbToHex(redragonM719ProDecodeDpiStageColor(readBack));
      if (confirmedHex !== expectedHex) {
        throw new Error(`The mouse kept stage ${stage + 1} colour ${confirmedHex} instead of ${expectedHex}.`);
      }
      return confirmedHex;
    });
  }

  /**
   * Set the DPI indicator / logo LED mode (`0` Off, `1` Steady, `2` Breathing) at EEPROM `0x004c`.
   */
  async setDpiIndicatorMode(mode: RedragonM719ProDpiLedMode): Promise<RedragonM719ProDpiLedMode> {
    if (mode !== 0 && mode !== 1 && mode !== 2) {
      throw new RangeError(`${this.model.name} DPI indicator mode must be 0, 1, or 2.`);
    }
    if (this.isM913() || this.model.mainLightingOnly) throw new Error(`${this.model.name} has no configurable DPI-indicator LED mode.`);
    return await this.serialized(async () => {
      await this.requireReady();
      const activeStage = await this.readActiveStageIndex();
      await this.writeEeprom(
        REDRAGON_M719_PRO_EEPROM.dpiLedEffect,
        redragonM719ProEncodeDpiLedEffect(mode, activeStage),
      );
      const readBack = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.dpiLedEffect, 2);
      const confirmed = redragonM719ProDecodeDpiLedEffect(readBack);
      if (confirmed !== mode) {
        throw new Error(`The mouse kept DPI indicator mode ${confirmed} instead of ${mode}.`);
      }
      return confirmed;
    });
  }

  private async setM913Lighting(lighting: MouseLighting): Promise<MouseLighting> {
    if (lighting.zone === "DPI indicator") {
      // M913 has fixed DPI indicator colours (the OEM protocol does not expose
      // the M719-style DPI LED mode register). Treat the UI mode change as a
      // harmless no-op and keep the zone usable instead of sending an invalid
      // M719 EEPROM command.
      return this.buildDpiIndicatorLighting(
        lighting.mode === "Static" ? 1 : lighting.mode === "Breathing single" ? 2 : 0,
        lighting.color ?? "#ff0000",
      );
    }
    if (lighting.zone && lighting.zone !== "Mouse") {
      throw new Error(`Unknown Redragon Impact Elite lighting zone: ${lighting.zone}.`);
    }
    const mode = lighting.mode;
    if (mode == null || !MAIN_LIGHTING_MODES.includes(mode)) {
      throw new Error(`Unsupported Redragon Impact Elite lighting mode: ${String(mode)}.`);
    }

    const checksum = (values: ArrayLike<number>): number => {
      let sum = 0;
      for (let i = 0; i < values.length; i += 1) sum = (sum + (values[i] ?? 0)) & 0xff;
      return (0x55 - sum) & 0xff;
    };
    const clampInt = (value: number, min: number, max: number, fallback = min): number => {
      const safe = Number.isFinite(value) ? value : fallback;
      return Math.max(min, Math.min(max, Math.round(safe)));
    };

    return await this.serialized(async () => {
      await this.requireReady();
      // Preserve omitted fields: read current M913 color/brightness/speed. A failed
      // read stops here rather than writing made-up values over the stored ones.
      const currentRaw = await this.readEeprom(0x54, 8);
      const currentSpeed = await this.readEeprom(0x5c, 1);
      const currentColor = { r: (currentRaw[0] ?? 0xff) & 0xff, g: (currentRaw[1] ?? 0) & 0xff, b: (currentRaw[2] ?? 0) & 0xff };
      const currentBrightness = clampInt((currentRaw[6] ?? 255) / 2.55, 1, 100, 100);
      const color = lighting.color ? hexToRgb(lighting.color) : currentColor;
      const brightnessPercent = clampInt(lighting.brightness ?? currentBrightness, 1, 100, currentBrightness);
      const hardwareBrightness = Math.max(1, Math.min(255, Math.round(brightnessPercent * 2.55)));
      const speed = clampInt(lighting.speed ?? (currentSpeed[0] || 3), 1, 5, currentSpeed[0] || 3);

      if (mode === "Off") {
        const record = new Uint8Array([0x00, 0x55]);
        await this.writeEeprom(0x58, record);
        const readBack = await this.readEeprom(0x58, 2);
        if (readBack[0] !== 0x00 || readBack[1] !== 0x55) {
          throw new Error("The mouse did not confirm the requested lighting off state.");
        }
        return m913Lighting(mode, rgbToHex(color), speed, brightnessPercent);
      }

      const outputColor = mode === "Neon" ? { r: 0xff, g: 0x00, b: 0xff } : color;
      const effect = mode === "Breathing single" ? 0x02 : mode === "Neon" ? 0x03 : 0x01;
      const record = new Uint8Array([outputColor.r, outputColor.g, outputColor.b, 0, effect, 0, hardwareBrightness, 0]);
      record[3] = checksum(record.subarray(0, 3));
      record[5] = checksum(record.subarray(4, 5));
      record[7] = checksum(record.subarray(6, 7));
      await this.writeEeprom(0x54, record);
      this.lastRgbColor = { r: outputColor.r, g: outputColor.g, b: outputColor.b };

      const readBack = await this.readEeprom(0x54, 8);
      for (let i = 0; i < record.length; i += 1) {
        if (readBack[i] !== record[i]) {
          throw new Error(`The mouse did not confirm the requested lighting record byte ${i}.`);
        }
      }

      let verifiedSpeed = speed;
      if (effect !== 0x01) {
        const speedRecord = new Uint8Array([speed, checksum([speed])]);
        await this.writeEeprom(0x5c, speedRecord);
        const speedBack = await this.readEeprom(0x5c, 2);
        if (speedBack[0] !== speedRecord[0] || speedBack[1] !== speedRecord[1]) {
          throw new Error("The mouse did not confirm the requested lighting speed.");
        }
        verifiedSpeed = speedBack[0] ?? speed;
      }

      return m913Lighting(
        mode,
        rgbToHex(outputColor),
        verifiedSpeed,
        Math.round((readBack[6] ?? 0) / 2.55),
      );
    });
  }

  /**
   * Update either the main RGB zone (`"Mouse"`, EEPROM `0x00a0`) or the DPI indicator
   * LED zone (`"DPI indicator"`, EEPROM `0x004c`).
   */
  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    if (this.isM913()) return await this.setM913Lighting(lighting);
    if (lighting.zone === "DPI indicator") {
      const code = modeToDpiLedCode(lighting.mode);
      return await this.serialized(async () => {
        await this.requireReady();
        const activeStage = await this.readActiveStageIndex();
        await this.writeEeprom(
          REDRAGON_M719_PRO_EEPROM.dpiLedEffect,
          redragonM719ProEncodeDpiLedEffect(code, activeStage),
        );
        const readBack = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.dpiLedEffect, 2);
        const confirmed = redragonM719ProDecodeDpiLedEffect(readBack);
        if (confirmed !== code) {
          throw new Error("The mouse did not confirm the requested DPI indicator effect.");
        }
        const stageColorRaw = await this.readEeprom(
          REDRAGON_M719_PRO_EEPROM.dpiColors + activeStage * 4,
          4,
        );
        const activeStageColorHex = rgbToHex(redragonM719ProDecodeDpiStageColor(stageColorRaw));
        return this.buildDpiIndicatorLighting(confirmed, activeStageColorHex);
      });
    }

    if (lighting.zone && lighting.zone !== "Mouse") {
      throw new Error(`Unknown ${this.model.name} lighting zone: ${lighting.zone}.`);
    }

    const effect = modeToEffect(lighting.mode);
    const explicitColor = lighting.color ? hexToRgb(lighting.color) : null;

    return await this.serialized(async () => {
      await this.requireReady();
      const currentRaw = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.rgbLighting, 7);
      const current = redragonM719ProDecodeRgbLighting(currentRaw);
      this.lastRgbColor = current.color;
      if (current.effect !== REDRAGON_M719_PRO_RGB_EFFECT.off) {
        this.lastRgbSpeed = current.speed;
        this.lastRgbBrightness = current.brightness;
      }

      const color = explicitColor ?? this.lastRgbColor;
      const speed = lighting.speed != null
        ? Math.max(1, Math.min(10, Math.round(lighting.speed)))
        : this.lastRgbSpeed;
      const brightnessPercent = lighting.brightness != null
        ? Math.max(10, Math.min(100, Math.round(lighting.brightness / 10) * 10))
        : this.lastRgbBrightness * 10;
      const brightnessLevel = Math.max(1, Math.min(10, Math.round(brightnessPercent / 10)));

      this.lastRgbColor = color;
      this.lastRgbSpeed = speed;
      this.lastRgbBrightness = brightnessLevel;

      const encoded = redragonM719ProEncodeRgbLighting({
        effect,
        color,
        speed,
        brightness: brightnessLevel,
      });
      await this.writeEeprom(REDRAGON_M719_PRO_EEPROM.rgbLighting, encoded);
      const readBack = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.rgbLighting, 7);
      const confirmed = redragonM719ProDecodeRgbLighting(readBack);
      if (confirmed.effect !== effect) {
        throw new Error(`The mouse kept lighting mode ${effectToMode(confirmed.effect)} instead of ${lighting.mode}.`);
      }
      return this.buildMainLighting(confirmed);
    });
  }

  /**
   * Assign an action (direct click, DPI/profile control, multimedia key, or keyboard shortcut)
   * to one of the 8 physical buttons, ensuring at least one button retains `"Left click"`.
   */
  async setButtonMapping(button: string, action: string): Promise<void> {
    const entry = this.buttonDefinitions().find((candidate) => candidate.label === button);
    if (!entry) {
      throw new Error(`Unknown ${this.model.name} button: ${button}.`);
    }
    const macroSlot = this.isM913() ? /^Macro(?: ([1-9]|1[0-6]))?$/.exec(action) : null;
    const macroNumbered = this.isM913() ? null : /^Macro ([1-9]|1[0-6])$/.exec(action);

    await this.serialized(async () => {
      await this.requireReady();
      let encoded: ReturnType<typeof redragonM719ProEncodeButtonAction>;

      if (macroSlot) {
        // Re-selecting "Macro" in the button card must not reset the repeat
        // mode the macro editor stored for this button.
        const slot = macroSlot[1] ? Number(macroSlot[1]) - 1 : entry.slot;
        if (slot !== entry.slot) {
          throw new Error(`M913 ${button} can only bind its own macro region.`);
        }
        const existing = redragonM913DecodeMacroAction(await this.readEeprom(entry.offset, 4));
        const repeat = existing && existing.slot === slot
          ? redragonM913MacroRepeatFromCode(existing.repeat)
          : 1;
        encoded = { slotBytes: redragonM913EncodeMacroAction(slot, repeat) };
      } else if (macroNumbered) {
        const slot = Number(macroNumbered[1]) - 1;
        const existing = await this.readEeprom(entry.offset, 4);
        if (existing[0] !== 0x06 || (existing[1] ?? 0) !== slot) {
          throw new Error(`Cannot create ${button} macro binding ${action}; only reselect an existing macro on this model.`);
        }
        // M991 has no numbered-macro encoder. Reselecting its current binding
        // must leave repeat/reserved bytes and checksum exactly as stored.
        encoded = { slotBytes: Uint8Array.from(existing) };
      } else {
        encoded = redragonM719ProEncodeButtonAction(action);
      }

      const currentButtons = await this.readButtons();
      const nextMappings = { ...currentButtons.buttonMappings, [button]: action };
      if (!Object.values(nextMappings).includes("Left click")) {
        throw new Error("Keep Left click on at least one button before reassigning this one.");
      }

      if (encoded.comboPayload) {
        const comboAddress = REDRAGON_M719_PRO_EEPROM.comboBase + entry.slot * REDRAGON_M719_PRO_EEPROM.comboSlotStride;
        await this.writeEeprom(comboAddress, encoded.comboPayload);
      }

      // The OEM driver writes the button matrix in 8-byte (2-slot) aligned chunks.
      const pairBaseSlot = entry.slot & ~1;
      const pairAddress = REDRAGON_M719_PRO_EEPROM.buttonMatrix + pairBaseSlot * 4;
      const pairChunk = await this.readEeprom(pairAddress, 8);
      const inPairOffset = (entry.slot & 1) * 4;
      pairChunk.set(encoded.slotBytes, inPairOffset);
      await this.writeEeprom(pairAddress, pairChunk);

      if (encoded.comboPayload) {
        const comboAddress = REDRAGON_M719_PRO_EEPROM.comboBase + entry.slot * REDRAGON_M719_PRO_EEPROM.comboSlotStride;
        const comboBack = await this.readEeprom(comboAddress, encoded.comboPayload.length);
        for (let i = 0; i < encoded.comboPayload.length; i += 1) {
          if (comboBack[i] !== encoded.comboPayload[i]) {
            throw new Error(`The mouse did not confirm the ${button} shortcut payload.`);
          }
        }
      }

      const confirmedChunk = await this.readEeprom(entry.offset, 4);
      for (let i = 0; i < 4; i += 1) {
        if (confirmedChunk[i] !== encoded.slotBytes[i]) {
          throw new Error(`The mouse did not confirm the ${button} assignment.`);
        }
      }
    });
  }

  // ── M913 Per-Button Macros ───────────────────────────────────────────────

  /**
   * Read the macro region that belongs to each of the 16 M913 buttons.
   *
   * The Areson M913 stores one 384-byte region per button at
   * `0x0300 + slot * 0x0180`; there is no shared numbered pool. The region
   * starts with a UTF-16LE name, the event count sits at `0x1f`, and the
   * events follow at `0x20`. An erased region reads as all `0xff`.
   */
  async getM913Macros(): Promise<(RedragonM913Macro | null)[]> {
    if (!this.isM913()) throw new Error("M913 macros are only available on the Redragon Impact Elite.");
    return await this.serialized(async () => {
      await this.requireReady();
      const macros: (RedragonM913Macro | null)[] = [];
      for (const button of this.buttonDefinitions()) {
        const base = REDRAGON_M913_MACRO_BASE + button.slot * REDRAGON_M913_MACRO_STRIDE;
        const header = await this.readEeprom(base, 0x20);
        const count = header[0x1f] ?? 0;
        if (count === 0 || count > 70) {
          macros.push(null);
          continue;
        }
        const tailLength = redragonM913MacroWrittenLength(count) - 0x20;
        const region = new Uint8Array(0x20 + tailLength);
        region.set(header, 0);
        region.set(await this.readEeprom(base + 0x20, tailLength), 0x20);
        const macro = redragonM913DecodeMacro(region);
        if (!macro) {
          macros.push(null);
          continue;
        }
        const binding = redragonM913DecodeMacroAction(await this.readEeprom(button.offset, 4));
        macros.push(binding && binding.slot === button.slot
          ? { ...macro, repeat: redragonM913MacroRepeatFromCode(binding.repeat) }
          : macro);
      }
      return macros;
    });
  }

  /**
   * Write one M913 macro into a button's own region and bind that button to it.
   * `repeat` is stored in the button record, not in the macro region.
   */
  async setM913Macro(button: string, macro: RedragonM913Macro): Promise<void> {
    if (!this.isM913()) throw new Error("M913 macros are only available on the Redragon Impact Elite.");
    const entry = this.buttonDefinitions().find((candidate) => candidate.label === button);
    if (!entry) throw new Error(`Unknown Redragon Impact Elite button: ${button}.`);
    if (macro.events.length === 0) throw new Error(`Cannot write empty ${button} macro; use clearM913Macro() instead.`);
    const region = redragonM913EncodeMacro(macro);
    const written = redragonM913MacroWrittenLength(macro.events.length);
    const action = redragonM913EncodeMacroAction(entry.slot, macro.repeat);
    const base = REDRAGON_M913_MACRO_BASE + entry.slot * REDRAGON_M913_MACRO_STRIDE;

    await this.serialized(async () => {
      await this.requireReady();

      // Preserve Left click: never let a macro replace the only left-click button.
      const currentButtons = await this.readButtons();
      const nextMappings = { ...currentButtons.buttonMappings, [button]: "Macro" };
      if (!Object.values(nextMappings).includes("Left click")) {
        throw new Error("Keep Left click on at least one button before assigning a macro to this one.");
      }

      const previousRegion = Uint8Array.from(await this.readEeprom(base, REDRAGON_M913_MACRO_STRIDE));
      try {
        await this.writeEeprom(base, region.subarray(0, written));

        // Verify macro contents BEFORE installing the binding.
        const confirmedRegion = await this.readEeprom(base, written);
        for (let i = 0; i < written; i += 1) {
          if (confirmedRegion[i] !== region[i]) {
            throw new Error(`The mouse did not confirm the ${button} macro contents.`);
          }
        }
      } catch (error) {
        // A committed partial replacement must not remain for this binding or
        // for a later settings commit. Restore and verify the original region.
        let restorationDetail = "";
        try {
          await this.writeEeprom(base, previousRegion);
          const restoredRegion = await this.readEeprom(base, previousRegion.length);
          let restorationMismatch = restoredRegion.length !== previousRegion.length;
          for (let i = 0; !restorationMismatch && i < previousRegion.length; i += 1) {
            if (restoredRegion[i] !== previousRegion[i]) restorationMismatch = true;
          }
          if (restorationMismatch) restorationDetail = " Original macro restoration readback did not match.";
        } catch (restoreError) {
          const detail = restoreError instanceof Error ? restoreError.message : String(restoreError);
          restorationDetail = ` Original macro restoration failed: ${detail}`;
        }
        const originalDetail = error instanceof Error ? error.message : String(error);
        if (restorationDetail) throw new Error(`${originalDetail}${restorationDetail}`);
        throw error;
      }

      const pairBaseSlot = entry.slot & ~1;
      const pairAddress = REDRAGON_M719_PRO_EEPROM.buttonMatrix + pairBaseSlot * 4;
      const pairChunk = await this.readEeprom(pairAddress, 8);
      pairChunk.set(action, (entry.slot & 1) * 4);
      await this.writeEeprom(pairAddress, pairChunk);

      const confirmedAction = await this.readEeprom(entry.offset, 4);
      for (let i = 0; i < 4; i += 1) {
        if (confirmedAction[i] !== action[i]) {
          throw new Error(`The mouse did not confirm the ${button} macro binding.`);
        }
      }
    });
  }

  /**
   * Empty one M913 macro region. The button stays bound to the region, which
   * then runs nothing; remap it in the button card to give the button a job.
   */
  async clearM913Macro(button: string): Promise<void> {
    if (!this.isM913()) throw new Error("M913 macros are only available on the Redragon Impact Elite.");
    const entry = this.buttonDefinitions().find((candidate) => candidate.label === button);
    if (!entry) throw new Error(`Unknown Redragon Impact Elite button: ${button}.`);
    const base = REDRAGON_M913_MACRO_BASE + entry.slot * REDRAGON_M913_MACRO_STRIDE;
    await this.serialized(async () => {
      await this.requireReady();
      await this.writeEeprom(base, new Uint8Array(0x20));
      const confirmed = await this.readEeprom(base, 0x20);
      if (confirmed.some((byte) => byte !== 0)) {
        throw new Error(`The mouse did not clear the ${button} macro.`);
      }
    });
  }

  // ── Internal Transport & EEPROM Helpers ──────────────────────────────────

  /**
   * Build a placeholder `MouseStatus` when the wireless mouse is asleep or an EEPROM read fails.
   */
  private unreadyStatus(statusNote: string): MouseStatus {
    const wireless = this.isWireless();
    return {
      brand: this.model.brand,
      name: this.displayName(),
      ui: {
        family: "redragon",
        defaultDisplayName: this.displayName(),
        settingsReady: false,
        hideUnsupportedPollingRates: true,
        statusNote,
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 800,
      pollingRateHz: 1000,
      supportedPollingRates: [...REDRAGON_M719_PRO_POLLING_RATES],
      activeProfile: null,
      connectionType: wireless ? "Wireless" : "Wired",
      connectionDetail: wireless ? "2.4 GHz receiver" : "USB",
      liftOffDistance: null,
      firmware: [],
    };
  }

  /** Build an M913 main-lighting descriptor; snapshot brightness is already percent. */
  private buildM913MainLighting(rgb: {
    effect: RedragonM719ProRgbEffectCode;
    color: RedragonM719ProRgb;
    speed: number;
    brightness: number;
  }): MouseLighting {
    return m913Lighting(
      effectToMode(rgb.effect),
      rgbToHex(rgb.color),
      Math.max(1, Math.min(5, Math.round(rgb.speed))),
      Math.max(0, Math.min(100, Math.round(rgb.brightness))),
    );
  }

  /**
   * Build the `"Mouse"` main RGB zone descriptor from a decoded 7-byte EEPROM record.
   */
  private buildMainLighting(rgb: ReturnType<typeof redragonM719ProDecodeRgbLighting>): MouseLighting {
    const mode = effectToMode(rgb.effect);
    this.lastRgbColor = rgb.color;
    if (rgb.effect !== REDRAGON_M719_PRO_RGB_EFFECT.off) {
      this.lastRgbSpeed = rgb.speed;
      this.lastRgbBrightness = rgb.brightness;
    }
    const shownSpeed = rgb.effect === REDRAGON_M719_PRO_RGB_EFFECT.off ? this.lastRgbSpeed : rgb.speed;
    const shownBrightness = (rgb.effect === REDRAGON_M719_PRO_RGB_EFFECT.off ? this.lastRgbBrightness : rgb.brightness) * 10;
    return {
      zone: "Mouse",
      modes: MAIN_LIGHTING_MODES,
      mode,
      color: rgbToHex(rgb.color),
      color2: null,
      colorModes: MAIN_COLOR_MODES,
      dualColorModes: [],
      reactiveModes: MAIN_REACTIVE_MODES,
      speeds: [...REDRAGON_M719_PRO_SPEED_LEVELS],
      speed: shownSpeed,
      brightness: shownBrightness,
      brightnessLevels: [...REDRAGON_M719_PRO_BRIGHTNESS_PERCENTS],
    };
  }

  /**
   * Build the `"DPI indicator"` zone descriptor using the active stage's colour.
   */
  private buildDpiIndicatorLighting(modeCode: RedragonM719ProDpiLedMode | null, activeStageColorHex: string): MouseLighting {
    return {
      zone: "DPI indicator",
      modes: DPI_INDICATOR_MODES,
      mode: modeCode === null ? null : dpiLedCodeToMode(modeCode),
      color: activeStageColorHex,
      color2: null,
      colorModes: [],
      dualColorModes: [],
      reactiveModes: [],
      speeds: [],
      speed: null,
    };
  }

  /**
   * Ensure the HID interfaces are open, the wireless mouse is awake, and the handshake has run.
   */
  private async requireReady(): Promise<void> {
    await this.open();
    if (this.isWireless()) {
      const online = await this.checkOnline();
      if (!online) {
        throw new Error(OFFLINE_NOTE);
      }
    }
    await this.ensureHandshake();
  }

  /**
   * Query `GetConnectStatus` (`0x03`) to check whether the wireless mouse is awake.
   */
  private async checkOnline(): Promise<boolean> {
    try {
      const reply = await this.exchange(redragonM719ProEncodeGetConnectStatus());
      return redragonM719ProDecodeConnectStatus(reply);
    } catch {
      return false;
    }
  }

  /**
   * Perform the `Cmd 0x01` 4-byte challenge/response handshake and `Cmd 0x02` driver-status notice once per session.
   */
  private async ensureHandshake(): Promise<void> {
    if (this.handshakeCompleted) return;
    const challenge: [number, number, number, number] = [0x17, 0x2a, 0x3d, 0x50];
    try {
      const reply = await this.exchange(redragonM719ProEncodeHandshake(challenge));
      if (redragonM719ProVerifyHandshakeReply(challenge, reply, this.model.handshakeKey)) {
        await this.sendOnly(redragonM719ProEncodeTellDriverStatus(true)).catch(() => undefined);
      }
    } catch {
      // Some minimal receivers/mocks skip Cmd 0x01; EEPROM commands still validate directly.
    }
    this.handshakeCompleted = true;
  }

  /**
   * Query `GetBattery` (`0x04`) and decode the current battery percentage and charging flag.
   */
  private async readBattery() {
    const reply = await this.exchange(redragonM719ProEncodeGetBattery());
    return redragonM719ProDecodeBattery(reply);
  }

  /**
   * Read the number of active DPI stages (`1..5`) from EEPROM `0x0002`.
   */
  private async readStageCount(): Promise<number> {
    const raw = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.dpiStageCount, 2);
    const count = redragonM719ProUnpackScalar(raw);
    if (count === null) {
      throw new Error("The mouse returned a corrupt DPI stage count record.");
    }
    return Math.max(1, Math.min(this.maxDpiStages, count));
  }

  /**
   * Read the 0-based active DPI stage index (`0..4`) from EEPROM `0x0004`.
   */
  private async readActiveStageIndex(): Promise<number> {
    const raw = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.activeDpiStage, 2);
    const scalar = redragonM719ProUnpackScalar(raw);
    if (scalar === null) {
      throw new Error("The mouse returned a corrupt active DPI stage record.");
    }
    const index = scalar & 0x0f;
    return Math.max(0, Math.min(this.maxDpiStages - 1, index));
  }

  /**
   * Write a 4-byte PAW3325 DPI stage record and verify all 4 read-back bytes and checksum.
   */
  private async writeStageDpi(stage: number, targetDpi: number): Promise<number> {
    const address = REDRAGON_M719_PRO_EEPROM.dpiStages + stage * 4;
    const encoded = this.isM913()
      ? redragonM913EncodeDpiStage(targetDpi)
      : this.model.encodeDpiStage(targetDpi);
    await this.writeEeprom(address, encoded);
    const readBack = await this.readEeprom(address, 4);
    const confirmed = this.isM913()
      ? redragonM913DecodeDpiStage(readBack)
      : this.model.decodeDpiStage(readBack);
    const exactMatch =
      redragonM719ProVerifyDataChecksum(readBack)
      && readBack[0] === encoded[0]
      && readBack[1] === encoded[1]
      && readBack[2] === encoded[2]
      && readBack[3] === encoded[3];
    if (!exactMatch || confirmed !== targetDpi) {
      throw new Error(`The mouse kept ${confirmed} DPI instead of ${targetDpi} DPI.`);
    }
    return confirmed;
  }

  /**
   * Read all 8 physical button slots from the matrix at `0x0060` and any extended
   * 32-byte combo payloads from `0x0100 + slot * 0x20`.
   */
  private async readButtons(): Promise<{
    buttonMappings: Record<string, string>;
    fixedButtons: string[];
  }> {
    const definitions = this.buttonDefinitions();
    const slotMap = new Map<number, Uint8Array>();
    if (this.isM913()) {
      for (const button of definitions) {
        slotMap.set(button.slot, await this.readEeprom(button.offset, 4));
      }
    } else {
      const chunk60 = await this.readEeprom(0x0060, 8);
      const chunk68 = await this.readEeprom(0x0068, 8);
      const chunk70 = await this.readEeprom(0x0070, 8);
      const chunk80 = await this.readEeprom(0x0080, 8);
      const chunk88 = await this.readEeprom(0x0088, 8);
      slotMap.set(0, chunk60.subarray(0, 4));
      slotMap.set(1, chunk60.subarray(4, 8));
      slotMap.set(2, chunk68.subarray(0, 4));
      slotMap.set(3, chunk68.subarray(4, 8));
      slotMap.set(4, chunk70.subarray(0, 4));
      slotMap.set(8, chunk80.subarray(0, 4));
      slotMap.set(9, chunk80.subarray(4, 8)); // M991 adds a ninth button in slot 9.
      slotMap.set(10, chunk88.subarray(0, 4));
      slotMap.set(11, chunk88.subarray(4, 8));
    }

    const buttonMappings: Record<string, string> = {};
    const fixedButtons: string[] = [];

    for (const button of definitions) {
      const slotBytes = slotMap.get(button.slot)!;
      let comboBytes: Uint8Array | null = null;
      if (slotBytes[0] === 0x05) {
        const comboAddress = REDRAGON_M719_PRO_EEPROM.comboBase + button.slot * REDRAGON_M719_PRO_EEPROM.comboSlotStride;
        comboBytes = await this.readEeprom(comboAddress, REDRAGON_M719_PRO_EEPROM.comboSlotStride).catch(() => null);
      }
      const decoded = redragonM719ProDecodeButtonAction(slotBytes, comboBytes);
      // On the Impact Elite a macro action always points at the button's own
      // region, so surface the generic label instead of a pool slot number.
      const action = this.isM913() && slotBytes[0] === 0x06 ? "Macro" : decoded;
      buttonMappings[button.label] = action;
      // A macro button stays editable: overwriting its slot only unbinds the macro, the macro block is untouched.
      if (!REDRAGON_M719_PRO_BUTTON_ACTIONS.includes(action) && slotBytes[0] !== 0x06) {
        fixedButtons.push(button.label);
      }
    }

    return { buttonMappings, fixedButtons };
  }

  private buttonDefinitions(): ReadonlyArray<{ label: string; slot: number; offset: number }> {
    return this.model.buttons;
  }

  /**
   * Read the full EEPROM configuration snapshot (polling rate, stages, stage colours,
   * DPI indicator LED mode, button matrix, and main RGB lighting).
   */
  private async readHardwareSnapshot() {
    const pollingRaw = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.pollingRate, 2);
    const pollingHz = redragonM719ProDecodePollingRate(pollingRaw);
    const stageCount = await this.readStageCount();
    const activeStage = await this.readActiveStageIndex();

    const stagesRaw = await this.readStageRecords(REDRAGON_M719_PRO_EEPROM.dpiStages);
    const stages = this.isM913()
      ? Array.from({ length: this.maxDpiStages }, (_, i) =>
        redragonM913DecodeDpiStage(stagesRaw.subarray(i * 4, i * 4 + 4)))
      : Array.from({ length: this.maxDpiStages }, (_, i) =>
        this.model.decodeDpiStage(stagesRaw.subarray(i * 4, i * 4 + 4)));

    const colorsRaw = await this.readStageRecords(REDRAGON_M719_PRO_EEPROM.dpiColors);
    const stageColors = Array.from({ length: this.maxDpiStages }, (_, i) =>
      redragonM719ProDecodeDpiStageColor(colorsRaw.subarray(i * 4, i * 4 + 4)));

    const liftOffRaw = this.model.liftOffAddress === undefined
      ? null
      : await this.readEeprom(this.model.liftOffAddress, 2);
    const liftOffDistance = liftOffRaw ? decodeLiftOff(liftOffRaw) : null;

    // A failed read stays unknown (null) instead of being decoded as a made-up mode.
    const dpiLedRaw = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.dpiLedEffect, 6).catch(() => null);
    const dpiLedMode = dpiLedRaw ? redragonM719ProDecodeDpiLedEffect(dpiLedRaw) : null;

    const { buttonMappings, fixedButtons } = await this.readButtons();

    let rgb;
    if (this.isM913()) {
      const raw = await this.readEeprom(0x54, 8);
      const off = await this.readEeprom(0x58, 2).catch(() => new Uint8Array());
      const speedRaw = await this.readEeprom(0x5c, 1).catch(() => new Uint8Array());
      // M913: RGB at 0x54 [r,g,b,chk,mode,chk,brightness,chk]; off at 0x58; speed 1-5 at 0x5c.
      // M913 mode 1=static -> steady, 2=breathing -> breathing (reverse of M719); 3=neon; off.
      const off_ = off[0] === 0;
      const m913effect = raw[4] ?? 0;
      const effect = off_
        ? REDRAGON_M719_PRO_RGB_EFFECT.off
        : m913effect === 3
          ? REDRAGON_M719_PRO_RGB_EFFECT.neon
          : m913effect === 2
            ? REDRAGON_M719_PRO_RGB_EFFECT.breathing
            : m913effect === 1
              ? REDRAGON_M719_PRO_RGB_EFFECT.steady
              : REDRAGON_M719_PRO_RGB_EFFECT.off;
      const speed = Math.max(1, Math.min(5, speedRaw[0] || 3));
      const brightness = Math.round(((raw[6] ?? 255) / 2.55));
      rgb = {
        effect,
        color: { r: (raw[0] ?? 0xff) & 0xff, g: (raw[1] ?? 0) & 0xff, b: (raw[2] ?? 0) & 0xff },
        speed,
        brightness: Math.max(10, Math.min(100, brightness)),
      };
    } else {
      const rgbRaw = await this.readEeprom(REDRAGON_M719_PRO_EEPROM.rgbLighting, 7);
      rgb = redragonM719ProDecodeRgbLighting(rgbRaw);
    }

    return {
      pollingHz,
      stageCount,
      activeStage,
      stages,
      stageColors,
      dpiLedMode,
      buttonMappings,
      fixedButtons,
      rgb,
      liftOffDistance,
    };
  }

  /** One 4-byte record per DPI stage, read two records at a time. */
  private async readStageRecords(address: number): Promise<Uint8Array> {
    const out = new Uint8Array(this.maxDpiStages * 4);
    for (let offset = 0; offset < out.length; offset += 8) {
      out.set(await this.readEeprom(address + offset, Math.min(8, out.length - offset)), offset);
    }
    return out;
  }

  /**
   * Read `length` bytes from EEPROM starting at `address` in chunks of up to 10 bytes.
   */
  private async readEeprom(address: number, length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    for (let offset = 0; offset < length; offset += REDRAGON_M719_PRO_MAX_CHUNK_LENGTH) {
      const chunkLen = Math.min(REDRAGON_M719_PRO_MAX_CHUNK_LENGTH, length - offset);
      const currentAddr = address + offset;
      const packet = this.isM913()
        ? this.encodeM913ReadEeprom(currentAddr, chunkLen)
        : redragonM719ProEncodeReadEeprom(currentAddr, chunkLen);
      const reply = await this.exchange(packet);
      const decoded = redragonM719ProDecodeReadEeprom(reply, currentAddr, chunkLen);
      if (!decoded) {
        throw new Error(
          `${this.model.name} rejected EEPROM read at 0x${currentAddr.toString(16).padStart(4, "0")}.`,
        );
      }
      out.set(decoded, offset);
    }
    return out;
  }

  /**
   * Write `data` to EEPROM starting at `address` in chunks of up to 10 bytes, retrying on MCU busy replies.
   */
  private async writeEeprom(address: number, data: Uint8Array): Promise<void> {
    for (let offset = 0; offset < data.length; offset += REDRAGON_M719_PRO_MAX_CHUNK_LENGTH) {
      const chunk = data.subarray(offset, Math.min(data.length, offset + REDRAGON_M719_PRO_MAX_CHUNK_LENGTH));
      const currentAddr = address + offset;
      const packet = redragonM719ProEncodeWriteEeprom(currentAddr, chunk);

      let acked = false;
      for (let attempt = 0; attempt < WRITE_RETRY_LIMIT; attempt += 1) {
        const reply = await this.exchange(packet);
        const status = redragonM719ProDecodeWriteEeprom(reply);
        if (status === "ack") {
          acked = true;
          break;
        }
        if (status === "busy") {
          await delay(WRITE_SETTLE_DELAY_MS * (attempt + 1));
          continue;
        }
        break;
      }
      if (!acked) {
        throw new Error(
          `${this.model.name} did not acknowledge EEPROM write at 0x${currentAddr.toString(16).padStart(4, "0")}.`,
        );
      }
      if (this.isWireless() || offset + REDRAGON_M719_PRO_MAX_CHUNK_LENGTH < data.length) {
        await delay(WRITE_SETTLE_DELAY_MS);
      }
    }
    if (this.isM913()) {
      // M913 keeps EEPROM writes in a pending configuration buffer until the
      // OEM commit command is sent twice.
      const commit = new Uint8Array(16);
      commit[0] = 0x04;
      commit[15] = redragonM719ProPacketChecksum(commit, REDRAGON_M719_PRO_COMMAND_REPORT_ID);
      await this.sendOnly(commit);
      await delay(WRITE_SETTLE_DELAY_MS);
      await this.sendOnly(commit);
    }
  }

  /**
   * Send a 16-byte Feature Report `0x08` command without waiting for a response report.
   */
  private async sendOnly(payload: Uint8Array): Promise<void> {
    const cmd = this.cmdDevice ?? this.device;
    const copy = new Uint8Array(payload);
    await cmd.sendFeatureReport(REDRAGON_M719_PRO_COMMAND_REPORT_ID, copy);
  }

  /** M913 read packets contain an extra zero byte before the 16-bit address. */
  private encodeM913ReadEeprom(address: number, length: number): Uint8Array {
    const payload = new Uint8Array(16);
    payload[0] = REDRAGON_M719_PRO_COMMAND.readEeprom;
    payload[1] = 0x00;
    payload[2] = (address >> 8) & 0xff;
    payload[3] = address & 0xff;
    payload[4] = length & 0xff;
    payload[15] = redragonM719ProPacketChecksum(payload, REDRAGON_M719_PRO_COMMAND_REPORT_ID);
    return payload;
  }

  /**
   * Send a 16-byte Feature Report `0x08` command and await its matching Input Report `0x09` response.
   */
  private async exchange(payload: Uint8Array): Promise<Uint8Array> {
    this.failWaiter(new Error(`Superseded by another ${this.model.name} request.`));
    const command = payload[0]!;
    const address =
      command === REDRAGON_M719_PRO_COMMAND.readEeprom || command === REDRAGON_M719_PRO_COMMAND.writeEeprom
        ? (((payload[2] ?? 0) << 8) | (payload[3] ?? 0)) & 0xffff
        : undefined;
    const cmd = this.cmdDevice ?? this.device;

    const promise = new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiter?.resolve === resolve) this.waiter = null;
        reject(
          new Error(
            `The ${this.model.name} did not answer command 0x${command.toString(16).padStart(2, "0")}.`,
          ),
        );
      }, COMMAND_TIMEOUT_MS);
      this.waiter = { command, address, resolve, reject, timer };
    });

    const copy = new Uint8Array(payload);
    try {
      await cmd.sendFeatureReport(REDRAGON_M719_PRO_COMMAND_REPORT_ID, copy);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.failWaiter(new Error(`Could not write ${this.model.name} feature report 8 (${detail}).`));
    }
    return await promise;
  }

  /**
   * Reject and clear the current command waiter if one is active.
   */
  private failWaiter(error: Error): void {
    const waiter = this.waiter;
    if (!waiter) return;
    clearTimeout(waiter.timer);
    this.waiter = null;
    waiter.reject(error);
  }

  /**
   * Enqueue an async operation on the client's serial execution promise chain.
   */
  private serialized<T>(action: () => Promise<T>): Promise<T> {
    const next = this.queue.then(action, action);
    this.queue = next.then(() => undefined, () => undefined);
    return next;
  }
}
