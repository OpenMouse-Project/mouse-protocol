/**
 * HyperX NGENUITY 3.x ("universal") protocol codecs for the Pulsefire Haste 2 S
 * and compatible newer-generation HyperX mice.
 *
 * Transport-independent: pure encode/decode helpers, constants, and types.
 * The WebHID driver lives in `src/drivers/hyperx/universal-hid.ts`.
 *
 * Protocol overview (cross-referenced with PMarinov1994/ngenuity-linux-cli and
 * verified on physical HyperX Pulsefire Haste 2 S hardware, 03F0:0BB8):
 * - Control channel: vendor HID collection with numbered 63-byte reports
 *   (64 bytes on the wire including the 1-byte report ID).
 *   On Pulsefire Haste 2 S (03F0:0BB8): Usage Page 0xFF90, Usage 0xFF00.
 * - Request packet: `reportId = cmd`, `data[0] = sub`, `data[1..] = payload`,
 *   zero-padded to 63 bytes.
 * - Replies arrive on `reportId = cmd + 1`, `data[0] = sub`, `data[1..] = payload`.
 * - ACKs arrive on `reportId = 0xFF`, `data[0] = 0x01`, `data[1..12] = deviceId`,
 *   `data[13] = echoed cmd (or cmd + 1)`, `data[14] = echoed sub`,
 *   `data[15] = status (0x00 accepted, 0x01 rejected)`.
 * - Profile slot: on the Pulsefire Haste 2 S, writing to slot 1 (`0x0001` LE)
 *   updates both live state (slot 0) and onboard flash (slot 1) atomically so
 *   settings take effect immediately and survive power cycles.  Slot 0 writes
 *   for DPI (`32 01`) and sensor (`36 01`) are ignored by Haste 2 S firmware.
 */

// ── Vendor & USB identity constants ─────────────────────────────────────────

export const HYPERX_UNIVERSAL_VENDOR_ID = 0x03f0;
export const HYPERX_HASTE_2_S_WIRED_PID = 0x0ab8;
export const HYPERX_HASTE_2_S_PID = 0x0bb8;
export const HYPERX_HASTE_2_WIRELESS_WIRED_PID = 0x0d97;
export const HYPERX_HASTE_2_WIRELESS_PID = 0x0f98;

export const HYPERX_UNIVERSAL_USAGE_PAGE = 0xff90;
export const HYPERX_UNIVERSAL_USAGE = 0xff00;
export const HYPERX_HASTE_2_WIRELESS_USAGE_PAGE = 0xff00;
export const HYPERX_HASTE_2_WIRELESS_USAGE = 0x0001;

/** WebHID report payload length (excluding the 1-byte numbered report ID). */
export const HYPERX_UNIVERSAL_PAYLOAD_SIZE = 63;

/** Live volatile slot (read-back mirror on Haste 2 S). */
export const HYPERX_UNIVERSAL_LIVE_SLOT = 0;
/** Onboard flash slot (updates both live and persisted state on Haste 2 S). */
export const HYPERX_UNIVERSAL_ONBOARD_SLOT = 1;
/** Base button layer for GeneralKeyAssignment commands. */
export const HYPERX_UNIVERSAL_BASE_LAYER = 1;

export const HYPERX_UNIVERSAL_ACK_REPORT_ID = 0xff;
export const HYPERX_UNIVERSAL_ACK_SUB = 0x01;
export const HYPERX_UNIVERSAL_EVENT_REPORT_ID = 0xfb;

// ── Product catalog ─────────────────────────────────────────────────────────

export interface HyperXUniversalProduct {
  readonly productId: number;
  readonly name: string;
  readonly verified: boolean;
  readonly connectionType: "Wired" | "Wireless";
  readonly connectionDetail: string;
  readonly usagePage: number;
  readonly usage: number;
  readonly dpiMin: number;
  readonly dpiMax: number;
  readonly dpiStep: number;
  readonly maxDpiStages: number;
  readonly pollingRates: readonly number[];
  readonly hasMotionSync: boolean;
  /** True when firmware may apply writes without emitting a dongle 0xFF ACK (verified via read-back). */
  readonly writeAckOptional?: boolean;
  readonly hasLighting: boolean;
  readonly lightingModes: readonly HyperXUniversalLightingMode[];
}

export const HYPERX_UNIVERSAL_PRODUCTS: ReadonlyMap<number, HyperXUniversalProduct> = new Map([
  [
    HYPERX_HASTE_2_S_WIRED_PID,
    {
      productId: HYPERX_HASTE_2_S_WIRED_PID,
      name: "HyperX Pulsefire Haste 2 S",
      verified: true,
      connectionType: "Wired",
      connectionDetail: "USB-C",
      usagePage: HYPERX_UNIVERSAL_USAGE_PAGE,
      usage: HYPERX_UNIVERSAL_USAGE,
      dpiMin: 50,
      dpiMax: 26000,
      dpiStep: 50,
      maxDpiStages: 5,
      pollingRates: [125, 250, 500, 1000],
      hasMotionSync: true,
      hasLighting: true,
      lightingModes: ["Off", "Static", "Breathing single", "Wave", "Cycling", "Reactive"],
    },
  ],
  [
    HYPERX_HASTE_2_S_PID,
    {
      productId: HYPERX_HASTE_2_S_PID,
      name: "HyperX Pulsefire Haste 2 S",
      verified: true,
      connectionType: "Wireless",
      connectionDetail: "2.4 GHz receiver",
      usagePage: HYPERX_UNIVERSAL_USAGE_PAGE,
      usage: HYPERX_UNIVERSAL_USAGE,
      dpiMin: 50,
      dpiMax: 26000,
      dpiStep: 50,
      maxDpiStages: 5,
      pollingRates: [125, 250, 500, 1000],
      hasMotionSync: true,
      hasLighting: true,
      lightingModes: ["Off", "Static", "Breathing single", "Wave", "Cycling", "Reactive"],
    },
  ],
  [
    HYPERX_HASTE_2_WIRELESS_WIRED_PID,
    {
      productId: HYPERX_HASTE_2_WIRELESS_WIRED_PID,
      name: "HyperX Pulsefire Haste 2 Wireless",
      verified: true,
      connectionType: "Wired",
      connectionDetail: "USB-C",
      usagePage: HYPERX_HASTE_2_WIRELESS_USAGE_PAGE,
      usage: HYPERX_HASTE_2_WIRELESS_USAGE,
      dpiMin: 50,
      dpiMax: 26000,
      dpiStep: 50,
      maxDpiStages: 5,
      pollingRates: [125, 250, 500, 1000],
      hasMotionSync: false,
      writeAckOptional: true,
      hasLighting: true,
      lightingModes: ["Off", "Static", "Breathing single", "Cycling", "Reactive"],
    },
  ],
  [
    HYPERX_HASTE_2_WIRELESS_PID,
    {
      productId: HYPERX_HASTE_2_WIRELESS_PID,
      name: "HyperX Pulsefire Haste 2 Wireless",
      verified: true,
      connectionType: "Wireless",
      connectionDetail: "2.4 GHz receiver",
      usagePage: HYPERX_HASTE_2_WIRELESS_USAGE_PAGE,
      usage: HYPERX_HASTE_2_WIRELESS_USAGE,
      dpiMin: 50,
      dpiMax: 26000,
      dpiStep: 50,
      maxDpiStages: 5,
      pollingRates: [125, 250, 500, 1000],
      hasMotionSync: false,
      hasLighting: true,
      lightingModes: ["Off", "Static", "Breathing single", "Cycling", "Reactive"],
    },
  ],
]);

export const HYPERX_UNIVERSAL_PIDS: ReadonlySet<number> = new Set(HYPERX_UNIVERSAL_PRODUCTS.keys());

// ── Command definitions ─────────────────────────────────────────────────────

export interface HyperXUniversalCommand {
  readonly reportId: number;
  readonly sub: number;
  readonly replyId: number;
}

function cmd(reportId: number, sub: number): HyperXUniversalCommand {
  return { reportId, sub, replyId: reportId + 1 };
}

export const HYPERX_UNIVERSAL_CMD = {
  DEVICE_INFO: cmd(0x10, 0x01),
  KEY_HEADER: cmd(0x20, 0x01),
  KEY_PAGE: cmd(0x20, 0x02),
  KEY_PAGES_READ: cmd(0x20, 0x03),
  KEY_PAGE_READ: cmd(0x20, 0x04),
  KEY_RESET: cmd(0x20, 0x05),
  DPI_TABLE: cmd(0x32, 0x01),
  DPI_TABLE_READ: cmd(0x32, 0x02),
  SENSOR: cmd(0x36, 0x01),
  SENSOR_READ: cmd(0x36, 0x02),
  BRIGHTNESS: cmd(0x40, 0x01),
  BRIGHTNESS_READ: cmd(0x40, 0x02),
  LIGHTING_PRESET: cmd(0x42, 0x02),
  LIGHTING_READ: cmd(0x42, 0x03),
  BATTERY_ALERT: cmd(0x50, 0x01),
  BATTERY: cmd(0x50, 0x02),
  CONNECTION: cmd(0x52, 0x01),
} as const;

export interface HyperXUniversalPacket {
  readonly reportId: number;
  readonly data: Uint8Array;
}

/** Build a 63-byte WebHID output payload for a universal command. */
export function hyperxUniversalEncodeCommand(
  command: HyperXUniversalCommand,
  payload: Uint8Array | readonly number[] = [],
): HyperXUniversalPacket {
  const data = new Uint8Array(HYPERX_UNIVERSAL_PAYLOAD_SIZE);
  data[0] = command.sub;
  const maxCopy = Math.min(payload.length, HYPERX_UNIVERSAL_PAYLOAD_SIZE - 1);
  for (let i = 0; i < maxCopy; i += 1) {
    data[1 + i] = payload[i] & 0xff;
  }
  return { reportId: command.reportId, data };
}

/** Match an ACK report (reportId 0xFF, data[0] = 0x01). */
export function hyperxUniversalMatchAck(
  reportId: number,
  data: Uint8Array,
  command: HyperXUniversalCommand,
): { matched: true; status: number } | { matched: false } {
  // Wire offsets (with 1-byte report ID stripped in WebHID):
  // [0] = 0x01 (ACK_SUB)
  // [1..12] = 12-byte device ID
  // [13] = echoed report ID (either command.reportId or command.replyId)
  // [14] = echoed sub-command
  // [15] = status (0x00 ok, 0x01 rejected)
  if (
    reportId !== HYPERX_UNIVERSAL_ACK_REPORT_ID
    || data.length < 16
    || data[0] !== HYPERX_UNIVERSAL_ACK_SUB
    || (data[13] !== command.reportId && data[13] !== command.replyId)
    || data[14] !== command.sub
  ) {
    return { matched: false };
  }
  return { matched: true, status: data[15] };
}

/** True when an incoming WebHID input report is the data reply for `command`. */
export function hyperxUniversalIsReply(
  reportId: number,
  data: Uint8Array,
  command: HyperXUniversalCommand,
): boolean {
  return reportId === command.replyId && data.length >= 1 && data[0] === command.sub;
}

// ── Device info (10 01 -> 11 01) ────────────────────────────────────────────

export interface HyperXUniversalDeviceInfo {
  readonly vendorId: number;
  readonly productIds: readonly number[];
  readonly category: number;
  /** Receiver firmware version decoded from BCD u16 LE at [42..43] (matches receiver USB bcdDevice, e.g. 0x4101 -> "4.1.0.1"; 0x0000 on wired 0D97). */
  readonly firmware: string | null;
  /** Mouse firmware version decoded from BCD u16 LE at [46..47] (matches wired mouse USB bcdDevice, e.g. 0x1101 -> "1.1.0.1"). */
  readonly secondaryFirmware: string | null;
}

function decodeBcdVersion16(lo: number, hi: number): string | null {
  if (lo === 0 && hi === 0) return null;
  const d0 = (hi >> 4) & 0x0f;
  const d1 = hi & 0x0f;
  const d2 = (lo >> 4) & 0x0f;
  const d3 = lo & 0x0f;
  if (d0 > 9 || d1 > 9 || d2 > 9 || d3 > 9) return null;
  return `${d0}.${d1}.${d2}.${d3}`;
}

/**
 * Decode a `11 01` DeviceInformation reply (63-byte WebHID payload).
 *
 * Offsets (shifted -1 from 64-byte wire report):
 *   [0]      = 0x01 (sub)
 *   [1..12]  = 12-byte device ID (not exported to avoid exposing hardware IDs)
 *   [30]     = product category
 *   [34..35] = USB vendor ID (u16 LE)
 *   [36..39] = related USB product IDs (u16 LE, 0 when unused)
 *   [40..41] = 2.4 GHz receiver USB product ID (u16 LE)
 *   [42..43] = receiver firmware version (u16 LE BCD, matches receiver bcdDevice; 0 on wired 0D97)
 *   [44..45] = wired mouse USB product ID (u16 LE)
 *   [46..47] = mouse firmware version (u16 LE BCD, matches wired mouse bcdDevice)
 */
export function hyperxUniversalDecodeDeviceInfo(
  reportId: number,
  data: Uint8Array,
): HyperXUniversalDeviceInfo | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.DEVICE_INFO) || data.length < 48) {
    return null;
  }
  const vendorId = data[34] | (data[35] << 8);
  const productIds: number[] = [];
  for (const offset of [36, 38, 40, 44]) {
    const pid = data[offset] | (data[offset + 1] << 8);
    if (pid !== 0) productIds.push(pid);
  }
  return {
    vendorId,
    productIds,
    category: data[30],
    firmware: decodeBcdVersion16(data[42], data[43]),
    secondaryFirmware: decodeBcdVersion16(data[46], data[47]),
  };
}

// ── Connection status (52 01 -> 53 01) ──────────────────────────────────────

export function hyperxUniversalDecodeConnection(
  reportId: number,
  data: Uint8Array,
): boolean | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.CONNECTION) || data.length < 2) {
    return null;
  }
  return data[1] === 1;
}

// ── Battery (50 02 -> 51 02) ────────────────────────────────────────────────

export type HyperXUniversalBatteryState = "Charging" | "Discharging" | "Full" | "Unknown";

export interface HyperXUniversalBattery {
  readonly percent: number | null;
  readonly state: HyperXUniversalBatteryState;
  readonly temperatureC: number;
  readonly voltageMv: number | null;
  readonly lowBatteryWarning: number | null;
}

/**
 * Decode a `51 02` WirelessRFBatteryInformation reply (63-byte WebHID payload).
 *
 * Offsets:
 *   [0]    = 0x02 (sub)
 *   [1]    = battery percentage (0-100)
 *   [2]    = charge status (0 not charging, 1 charging, 2 full, 3 error, 0xFF unknown)
 *   [3..4] = temperature in C (i16 LE)
 *   [5..6] = battery voltage in mV (u16 LE)
 *   [9]    = low-battery warning threshold % (0 when unset)
 */
export function hyperxUniversalDecodeBattery(
  reportId: number,
  data: Uint8Array,
): HyperXUniversalBattery | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.BATTERY) || data.length < 10) {
    return null;
  }
  const rawPercent = data[1];
  const chargeCode = data[2];
  const rawTemp = data[3] | (data[4] << 8);
  const temperatureC = rawTemp >= 0x8000 ? rawTemp - 0x10000 : rawTemp;
  const rawVoltage = data[5] | (data[6] << 8);
  const rawLowWarning = data[9];

  const percent = rawPercent <= 100 ? rawPercent : null;
  let state: HyperXUniversalBatteryState;
  if (chargeCode === 0x01) state = "Charging";
  else if (chargeCode === 0x02) state = "Full";
  else if (chargeCode === 0x00) state = "Discharging";
  else state = "Unknown";

  return {
    percent,
    state,
    temperatureC,
    voltageMv: rawVoltage > 0 ? rawVoltage : null,
    lowBatteryWarning: rawLowWarning >= 5 && rawLowWarning <= 25 ? rawLowWarning : null,
  };
}

export const HYPERX_UNIVERSAL_BATTERY_ALERT_MIN = 5;
export const HYPERX_UNIVERSAL_BATTERY_ALERT_MAX = 25;

/**
 * Encode a `50 01` WirelessRFBatteryConfiguration command (low-battery warning 5–25%).
 */
export function hyperxUniversalEncodeBatteryAlert(
  percent: number,
  save = true,
): HyperXUniversalPacket | null {
  if (
    !Number.isInteger(percent)
    || percent < HYPERX_UNIVERSAL_BATTERY_ALERT_MIN
    || percent > HYPERX_UNIVERSAL_BATTERY_ALERT_MAX
  ) {
    return null;
  }
  return hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.BATTERY_ALERT, [
    percent & 0xff,
    save ? 1 : 0,
  ]);
}

// ── Polling rate & DPI table (32 02 -> 33 02 / 32 01) ───────────────────────

export const HYPERX_UNIVERSAL_POLLING_ENCODE: ReadonlyMap<number, number> = new Map([
  [125, 0x40],
  [250, 0x20],
  [500, 0x10],
  [1000, 0x08],
  [2000, 0x04],
  [4000, 0x02],
  [8000, 0x01],
]);

export const HYPERX_UNIVERSAL_POLLING_DECODE: ReadonlyMap<number, number> = new Map(
  [...HYPERX_UNIVERSAL_POLLING_ENCODE].map(([hz, code]) => [code, hz]),
);

export const HYPERX_UNIVERSAL_DPI_STEP = 50;
export const HYPERX_UNIVERSAL_MAX_STAGES = 5;

export function hyperxUniversalDpiToCode(dpi: number): number {
  return Math.round(dpi / HYPERX_UNIVERSAL_DPI_STEP) - 1;
}

export function hyperxUniversalCodeToDpi(code: number): number {
  return (code + 1) * HYPERX_UNIVERSAL_DPI_STEP;
}

export function hyperxUniversalFormatHexColor(r: number, g: number, b: number): string {
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function hyperxUniversalParseHexColor(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
  if (!match) return null;
  return [
    Number.parseInt(match[1], 16),
    Number.parseInt(match[2], 16),
    Number.parseInt(match[3], 16),
  ];
}

export interface HyperXUniversalDpiStage {
  readonly dpi: number;
  readonly color: string;
}

export interface HyperXUniversalDpiTable {
  readonly pollingRateHz: number;
  readonly enabledMask: number;
  readonly activeStage: number;
  /** Enabled stages in ascending slot order. */
  readonly stages: readonly HyperXUniversalDpiStage[];
  /** All 5 stored stage entries (including disabled trailing slots) for lossless read-modify-write. */
  readonly storedStages: readonly HyperXUniversalDpiStage[];
}

export function hyperxUniversalEncodeProfileQuery(
  command: HyperXUniversalCommand,
  slot: number = HYPERX_UNIVERSAL_LIVE_SLOT,
): HyperXUniversalPacket {
  return hyperxUniversalEncodeCommand(command, [slot & 0xff]);
}

/**
 * Decode a `33 02` DPI table reply (63-byte WebHID payload).
 *
 * Offsets:
 *   [0]        = 0x02 (sub)
 *   [1]        = polling rate code
 *   [2]        = enabled stage bitmask (bit i = stage i)
 *   [3]        = active stage index (0-based)
 *   [4 + 5*i]  = stage i: u16 LE dpiCode (DPI / 50 - 1), R, G, B (5 bytes each)
 */
export function hyperxUniversalDecodeDpiTable(
  reportId: number,
  data: Uint8Array,
  maxStages: number = HYPERX_UNIVERSAL_MAX_STAGES,
): HyperXUniversalDpiTable | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.DPI_TABLE_READ) || data.length < 4 + maxStages * 5) {
    return null;
  }
  const pollingRateHz = HYPERX_UNIVERSAL_POLLING_DECODE.get(data[1]);
  if (pollingRateHz === undefined) return null;

  const enabledMask = data[2];
  const rawActive = data[3];

  const storedStages: HyperXUniversalDpiStage[] = [];
  const enabledIndices: number[] = [];
  const stages: HyperXUniversalDpiStage[] = [];

  for (let i = 0; i < maxStages; i += 1) {
    const offset = 4 + i * 5;
    const code = data[offset] | (data[offset + 1] << 8);
    const dpi = hyperxUniversalCodeToDpi(code);
    const color = hyperxUniversalFormatHexColor(data[offset + 2], data[offset + 3], data[offset + 4]);
    const entry: HyperXUniversalDpiStage = { dpi, color };
    storedStages.push(entry);
    if ((enabledMask >> i) & 1) {
      enabledIndices.push(i);
      stages.push(entry);
    }
  }

  if (stages.length === 0) return null;
  const activeStage = enabledIndices.includes(rawActive) ? enabledIndices.indexOf(rawActive) : 0;

  return {
    pollingRateHz,
    enabledMask,
    activeStage,
    stages,
    storedStages,
  };
}

/**
 * Encode a `32 01` DPI table write command (63-byte WebHID payload).
 *
 * Offsets:
 *   [0]        = 0x01 (sub)
 *   [1..2]     = profile slot u16 LE (1 = onboard + live on Haste 2 S)
 *   [3]        = polling rate code
 *   [4]        = enabled stage bitmask
 *   [5]        = active stage index (0-based)
 *   [6 + 5*i]  = stage i: u16 LE dpiCode, R, G, B
 */
export function hyperxUniversalEncodeDpiTable(
  table: {
    pollingRateHz: number;
    activeStage: number;
    stages: readonly HyperXUniversalDpiStage[];
    storedStages?: readonly HyperXUniversalDpiStage[];
    enabledMask?: number;
  },
  slot: number = HYPERX_UNIVERSAL_ONBOARD_SLOT,
): HyperXUniversalPacket | null {
  const rateCode = HYPERX_UNIVERSAL_POLLING_ENCODE.get(table.pollingRateHz);
  if (rateCode === undefined) return null;
  if (table.stages.length < 1 || table.stages.length > HYPERX_UNIVERSAL_MAX_STAGES) return null;
  if (table.activeStage < 0 || table.activeStage >= table.stages.length) return null;

  const fullMask = (1 << HYPERX_UNIVERSAL_MAX_STAGES) - 1;
  const preservedSlots: number[] = [];
  if (table.enabledMask !== undefined) {
    const masked = table.enabledMask & fullMask;
    for (let i = 0; i < HYPERX_UNIVERSAL_MAX_STAGES; i += 1) {
      if ((masked >> i) & 1) preservedSlots.push(i);
    }
  }
  const preservePhysicalLayout = preservedSlots.length === table.stages.length;
  const enabledMask = preservePhysicalLayout
    ? (table.enabledMask! & fullMask)
    : (1 << table.stages.length) - 1;
  const activePhysicalSlot = preservePhysicalLayout
    ? preservedSlots[table.activeStage]
    : table.activeStage;

  const allStages: HyperXUniversalDpiStage[] = [];
  if (preservePhysicalLayout) {
    const highestSlot = preservedSlots[preservedSlots.length - 1];
    const totalSlots = Math.min(
      HYPERX_UNIVERSAL_MAX_STAGES,
      Math.max(table.storedStages?.length ?? 0, highestSlot + 1),
    );
    const slotToOrdinal = new Map<number, number>();
    for (let ordinal = 0; ordinal < preservedSlots.length; ordinal += 1) {
      slotToOrdinal.set(preservedSlots[ordinal], ordinal);
    }
    for (let i = 0; i < totalSlots; i += 1) {
      const ordinal = slotToOrdinal.get(i);
      if (ordinal !== undefined) {
        allStages.push(table.stages[ordinal]);
      } else if (table.storedStages && i < table.storedStages.length) {
        allStages.push(table.storedStages[i]);
      } else {
        allStages.push({ dpi: 800, color: "#ffffff" });
      }
    }
  } else {
    for (let i = 0; i < HYPERX_UNIVERSAL_MAX_STAGES; i += 1) {
      if (i < table.stages.length) {
        allStages.push(table.stages[i]);
      } else if (table.storedStages && i < table.storedStages.length) {
        allStages.push(table.storedStages[i]);
      }
    }
  }

  const payload = new Uint8Array(5 + allStages.length * 5);
  payload[0] = slot & 0xff;
  payload[1] = (slot >> 8) & 0xff;
  payload[2] = rateCode;
  payload[3] = enabledMask;
  payload[4] = activePhysicalSlot;

  for (let i = 0; i < allStages.length; i += 1) {
    const stage = allStages[i];
    const code = hyperxUniversalDpiToCode(stage.dpi);
    const rgb = hyperxUniversalParseHexColor(stage.color) ?? [0xff, 0xff, 0xff];
    const offset = 5 + i * 5;
    payload[offset] = code & 0xff;
    payload[offset + 1] = (code >> 8) & 0xff;
    payload[offset + 2] = rgb[0];
    payload[offset + 3] = rgb[1];
    payload[offset + 4] = rgb[2];
  }

  return hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.DPI_TABLE, payload);
}

// ── Sensor settings (36 02 -> 37 02 / 36 01) ────────────────────────────────

export type HyperXUniversalLod = "Low" | "High";

export const HYPERX_UNIVERSAL_ANGLE_TUNE_MIN = -30;
export const HYPERX_UNIVERSAL_ANGLE_TUNE_MAX = 30;

export interface HyperXUniversalSensorSettings {
  readonly angleSnapping: boolean;
  /** Signed angle tuning in degrees (-30..+30), 0 when disabled. */
  readonly angleTune: number;
  readonly angleTuneEnable: boolean;
  readonly liftOffDistance: HyperXUniversalLod;
  readonly motionSync: boolean;
}

/**
 * Decode a `37 02` SensorAdditionalCustomization reply (63-byte WebHID payload).
 *
 * Offsets:
 *   [0] = 0x02 (sub)
 *   [1] = angle_snap_enable (0/1)
 *   [2] = angle_tune (signed int8, -30..+30)
 *   [3] = angle_tune_enable (0/1)
 *   [4] = lift_off (0x00 = 1 mm Low, 0x02 = 2 mm High)
 *   [5] = motion_sync_enable (0/1)
 */
export function hyperxUniversalDecodeSensor(
  reportId: number,
  data: Uint8Array,
): HyperXUniversalSensorSettings | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.SENSOR_READ) || data.length < 6) {
    return null;
  }
  const lodByte = data[4];
  if (lodByte !== 0x00 && lodByte !== 0x02) return null;
  const rawAngle = data[2];
  const signedAngle = rawAngle >= 0x80 ? rawAngle - 0x100 : rawAngle;
  return {
    angleSnapping: data[1] !== 0,
    angleTune: signedAngle,
    angleTuneEnable: data[3] !== 0,
    liftOffDistance: lodByte === 0x02 ? "High" : "Low",
    motionSync: data[5] !== 0,
  };
}

export function hyperxUniversalEncodeSensor(
  settings: HyperXUniversalSensorSettings,
  slot: number = HYPERX_UNIVERSAL_ONBOARD_SLOT,
): HyperXUniversalPacket {
  const angleByte = settings.angleTune < 0 ? (256 + settings.angleTune) & 0xff : settings.angleTune & 0xff;
  return hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.SENSOR, [
    slot & 0xff,
    (slot >> 8) & 0xff,
    settings.angleSnapping ? 1 : 0,
    angleByte,
    settings.angleTuneEnable ? 1 : 0,
    settings.liftOffDistance === "High" ? 0x02 : 0x00,
    settings.motionSync ? 1 : 0,
  ]);
}

// ── Brightness (40 02 -> 41 02 / 40 01) ─────────────────────────────────────

export const HYPERX_UNIVERSAL_BRIGHTNESS_LEVELS = [0, 25, 50, 75, 100] as const;

export function hyperxUniversalPercentToBrightnessRaw(percent: number): number {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return Math.floor((clamped * 0xff) / 100);
}

export function hyperxUniversalBrightnessRawToPercent(raw: number): number {
  return Math.round((Math.max(0, Math.min(0xff, raw)) * 100) / 0xff);
}

export function hyperxUniversalDecodeBrightness(
  reportId: number,
  data: Uint8Array,
): number | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.BRIGHTNESS_READ) || data.length < 2) {
    return null;
  }
  return hyperxUniversalBrightnessRawToPercent(data[1]);
}

export function hyperxUniversalEncodeBrightness(
  percent: number,
  slot: number = HYPERX_UNIVERSAL_ONBOARD_SLOT,
): HyperXUniversalPacket {
  return hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.BRIGHTNESS, [
    slot & 0xff,
    (slot >> 8) & 0xff,
    hyperxUniversalPercentToBrightnessRaw(percent),
  ]);
}

// ── Lighting preset (42 03 -> 43 03 / 42 02) ────────────────────────────────

export const HYPERX_UNIVERSAL_LIGHTING_MODES = [
  "Off",
  "Static",
  "Breathing single",
  "Wave",
  "Cycling",
  "Reactive",
] as const;

export type HyperXUniversalLightingMode = (typeof HYPERX_UNIVERSAL_LIGHTING_MODES)[number];

/** Firmware speed levels 1 (slowest) .. 5 (fastest). Lower duration = faster on Haste 2 firmware. */
export const HYPERX_UNIVERSAL_LIGHTING_SPEEDS = [1, 2, 3, 4, 5] as const;
const SPEED_TO_DURATION: readonly number[] = [160, 100, 50, 20, 10];

export function hyperxUniversalSpeedToDuration(speed: number): number {
  const index = Math.max(0, Math.min(SPEED_TO_DURATION.length - 1, Math.round(speed) - 1));
  return SPEED_TO_DURATION[index];
}

export function hyperxUniversalDurationToSpeed(duration: number): number {
  let bestIndex = 3; // speed 4 (duration 20 = factory default)
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < SPEED_TO_DURATION.length; i += 1) {
    const diff = Math.abs(SPEED_TO_DURATION[i] - duration);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIndex = i;
    }
  }
  return bestIndex + 1;
}

export interface HyperXUniversalLightingPreset {
  readonly mode: HyperXUniversalLightingMode;
  readonly rawMode: number;
  readonly duration: number;
  readonly speed: number;
  readonly direction: number;
  readonly colorType: number;
  readonly color: string;
}

/**
 * Decode a `43 03` LightingEffectControlPresetModeInformation reply (63-byte WebHID payload).
 *
 * Offsets:
 *   [0]      = 0x03 (sub)
 *   [1]      = layer-1 mode (0 Off, 1 Solid, 2 Breath, 3 Wave, 4 ColorCycle, 5 Confetti, 6 FrameLight, 9 Alternating)
 *   [2..3]   = layer-1 duration (u16 LE; firmware keeps low byte only)
 *   [4]      = layer-1 direction
 *   [5]      = layer-1 color type (1 single color, 0xFE spectrum, 0xFF random)
 *   [6..8]   = layer-1 color 1 RGB
 *   [15]     = layer-2 trigger mode (0 Off, 0x80 Fade, 0x81 Explosion, 0x82 HyperXFlame)
 *   [16..17] = layer-2 duration (u16 LE)
 *   [19]     = layer-2 color type
 *   [20..22] = layer-2 color 1 RGB
 */
export function hyperxUniversalDecodeLighting(
  reportId: number,
  data: Uint8Array,
): HyperXUniversalLightingPreset | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.LIGHTING_READ) || data.length < 23) {
    return null;
  }
  const rawMode = data[1];
  const triggerMode = data[15];

  if (rawMode === 0 && triggerMode >= 0x80) {
    const duration = data[16] | (data[17] << 8);
    const color = hyperxUniversalFormatHexColor(data[20], data[21], data[22]);
    return {
      mode: "Reactive",
      rawMode: triggerMode,
      duration,
      speed: hyperxUniversalDurationToSpeed(duration & 0xff),
      direction: data[18],
      colorType: data[19],
      color,
    };
  }

  const duration = data[2] | (data[3] << 8);
  const direction = data[4];
  const colorType = data[5];
  const color = hyperxUniversalFormatHexColor(data[6], data[7], data[8]);

  let mode: HyperXUniversalLightingMode;
  if (rawMode === 0) mode = "Off";
  else if (rawMode === 1) mode = "Static";
  else if (rawMode === 2) mode = "Breathing single";
  else if (rawMode === 3) mode = "Wave";
  else mode = "Cycling"; // ColorCycle (4), Confetti (5), FrameLight (6), Alternating (9)

  return {
    mode,
    rawMode,
    duration,
    speed: hyperxUniversalDurationToSpeed(duration & 0xff),
    direction,
    colorType,
    color,
  };
}

/**
 * Encode a `42 02` LightingEffectControlPresetModeSetup command (63-byte WebHID payload).
 */
export function hyperxUniversalEncodeLighting(
  preset: {
    mode: HyperXUniversalLightingMode;
    color?: string | null;
    speed?: number | null;
  },
  slot: number = HYPERX_UNIVERSAL_ONBOARD_SLOT,
): HyperXUniversalPacket {
  const rgb = (preset.color ? hyperxUniversalParseHexColor(preset.color) : null) ?? [0xff, 0x00, 0x00];
  const duration = hyperxUniversalSpeedToDuration(preset.speed ?? 4);

  const payload = new Uint8Array(30);
  payload[0] = slot & 0xff;
  payload[1] = (slot >> 8) & 0xff;

  if (preset.mode === "Off") {
    payload[2] = 0;
  } else if (preset.mode === "Static") {
    payload[2] = 1;
    payload[6] = 1;
    payload[7] = rgb[0];
    payload[8] = rgb[1];
    payload[9] = rgb[2];
  } else if (preset.mode === "Breathing single") {
    payload[2] = 2;
    payload[3] = duration & 0xff;
    payload[6] = 1;
    payload[7] = rgb[0];
    payload[8] = rgb[1];
    payload[9] = rgb[2];
  } else if (preset.mode === "Wave") {
    payload[2] = 3;
    payload[3] = duration & 0xff;
    payload[6] = 0xfe;
  } else if (preset.mode === "Reactive") {
    // Layer-1 Off + Layer-2 Fade trigger (0x80)
    payload[2] = 0;
    payload[16] = 0x80;
    payload[17] = duration & 0xff;
    payload[20] = 0x01;
    payload[21] = rgb[0];
    payload[22] = rgb[1];
    payload[23] = rgb[2];
  } else {
    // Cycling (ColorCycle spectrum)
    payload[2] = 4;
    payload[3] = duration & 0xff;
    payload[6] = 0xfe;
  }

  return hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.LIGHTING_PRESET, payload);
}

// ── Button remapping (20 01..20 05) ─────────────────────────────────────────

export const HYPERX_UNIVERSAL_BUTTON_NAMES = [
  "Left",
  "Right",
  "Middle",
  "Back",
  "Forward",
  "DPI",
] as const;

export type HyperXUniversalButtonName = (typeof HYPERX_UNIVERSAL_BUTTON_NAMES)[number];

export const HYPERX_UNIVERSAL_BUTTON_CODES: Readonly<Record<HyperXUniversalButtonName, number>> = {
  Left: 0x01,
  Right: 0x02,
  Middle: 0x04,
  Back: 0x08,
  Forward: 0x10,
  DPI: 0x20,
};

const CODE_TO_BUTTON: ReadonlyMap<number, HyperXUniversalButtonName> = new Map(
  HYPERX_UNIVERSAL_BUTTON_NAMES.map((name) => [HYPERX_UNIVERSAL_BUTTON_CODES[name], name]),
);

export const HYPERX_UNIVERSAL_DEFAULT_BUTTON_MAPPINGS: Readonly<Record<HyperXUniversalButtonName, string>> = {
  Left: "Left click",
  Right: "Right click",
  Middle: "Middle click",
  Back: "Back",
  Forward: "Forward",
  DPI: "DPI cycle",
};

interface KeyActionSpec {
  readonly label: string;
  readonly type: number;
  readonly a: number;
  readonly b: number;
}

const KEY_ACTION_SPECS: readonly KeyActionSpec[] = [
  // Mouse buttons (type 0x01: a = MouseKeyCode, b = MouseKeyAction)
  { label: "Left click", type: 0x01, a: 0x01, b: 0x01 },
  { label: "Right click", type: 0x01, a: 0x02, b: 0x01 },
  { label: "Middle click", type: 0x01, a: 0x04, b: 0x01 },
  { label: "Back", type: 0x01, a: 0x08, b: 0x01 },
  { label: "Forward", type: 0x01, a: 0x10, b: 0x01 },
  { label: "DPI cycle", type: 0x01, a: 0x20, b: 0x01 },
  { label: "Double click", type: 0x01, a: 0x01, b: 0x02 },
  // Extra functions (type 0x04: a = ExtraKeyCode, b = 0)
  { label: "DPI +", type: 0x04, a: 0x01, b: 0x00 },
  { label: "DPI -", type: 0x04, a: 0x02, b: 0x00 },
  { label: "DPI cycle up", type: 0x04, a: 0x03, b: 0x00 },
  { label: "DPI cycle down", type: 0x04, a: 0x04, b: 0x00 },
  { label: "DPI sniper", type: 0x04, a: 0x05, b: 0x00 },
  { label: "Disabled", type: 0x04, a: 0x00, b: 0x00 },
  // Consumer / media (type 0x03: a,b = ConsumerKeyCode u16 LE)
  { label: "Play / Pause", type: 0x03, a: 205, b: 0x00 },
  { label: "Next track", type: 0x03, a: 181, b: 0x00 },
  { label: "Previous track", type: 0x03, a: 182, b: 0x00 },
  { label: "Stop", type: 0x03, a: 183, b: 0x00 },
  { label: "Mute", type: 0x03, a: 226, b: 0x00 },
  { label: "Volume up", type: 0x03, a: 233, b: 0x00 },
  { label: "Volume down", type: 0x03, a: 234, b: 0x00 },
];

export const HYPERX_UNIVERSAL_BUTTON_OPTIONS: readonly string[] = KEY_ACTION_SPECS.map((spec) => spec.label);

const SPEC_BY_LABEL: ReadonlyMap<string, KeyActionSpec> = new Map(
  KEY_ACTION_SPECS.map((spec) => [spec.label, spec]),
);

export interface HyperXUniversalKeyEntry {
  readonly type: number;
  readonly buttonCode: number;
  readonly a: number;
  readonly b: number;
}

export const HYPERX_UNIVERSAL_KEY_ENTRIES_PER_PAGE = 15;

export function hyperxUniversalEncodeKeyPagesQuery(
  slot: number = HYPERX_UNIVERSAL_LIVE_SLOT,
  layer: number = HYPERX_UNIVERSAL_BASE_LAYER,
): HyperXUniversalPacket {
  return hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.KEY_PAGES_READ, [slot & 0xff, layer & 0xff]);
}

export function hyperxUniversalEncodeKeyPageQuery(
  page: number,
  slot: number = HYPERX_UNIVERSAL_LIVE_SLOT,
): HyperXUniversalPacket {
  return hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.KEY_PAGE_READ, [slot & 0xff, page & 0xff]);
}

export function hyperxUniversalDecodeKeyPageCount(
  reportId: number,
  data: Uint8Array,
): number | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.KEY_PAGES_READ) || data.length < 2) {
    return null;
  }
  return data[1];
}

/**
 * Decode a `21 04` GeneralKeyAssignmentSettingsInformation page reply.
 *
 * Offsets (63-byte WebHID payload):
 *   [0]     = 0x04 (sub)
 *   [1]     = page index (or entry count on some firmwares)
 *   [2]     = reserved (0x00)
 *   [3..]   = up to 15 × 4-byte entries `[type, buttonCode, a, b]`, terminated by type == 0
 */
export function hyperxUniversalDecodeKeyPage(
  reportId: number,
  data: Uint8Array,
): HyperXUniversalKeyEntry[] | null {
  if (!hyperxUniversalIsReply(reportId, data, HYPERX_UNIVERSAL_CMD.KEY_PAGE_READ) || data.length < 3) {
    return null;
  }
  const entries: HyperXUniversalKeyEntry[] = [];
  for (let i = 0; i < HYPERX_UNIVERSAL_KEY_ENTRIES_PER_PAGE; i += 1) {
    const offset = 3 + i * 4;
    if (offset + 4 > data.length) break;
    const type = data[offset];
    if (type === 0) break;
    entries.push({
      type,
      buttonCode: data[offset + 1],
      a: data[offset + 2],
      b: data[offset + 3],
    });
  }
  return entries;
}

export function hyperxUniversalKeyEntryToLabel(entry: HyperXUniversalKeyEntry): string | null {
  for (const spec of KEY_ACTION_SPECS) {
    if (spec.type === entry.type && spec.a === entry.a && spec.b === entry.b) {
      return spec.label;
    }
  }
  return null;
}

export function hyperxUniversalLabelToKeyEntry(
  button: HyperXUniversalButtonName,
  label: string,
): HyperXUniversalKeyEntry | null {
  const spec = SPEC_BY_LABEL.get(label);
  if (!spec) return null;
  return {
    type: spec.type,
    buttonCode: HYPERX_UNIVERSAL_BUTTON_CODES[button],
    a: spec.a,
    b: spec.b,
  };
}

export function hyperxUniversalDecodeButtonMappings(
  entries: readonly HyperXUniversalKeyEntry[],
): {
  mappings: Record<string, string>;
  fixedButtons: string[];
  unknownEntries: HyperXUniversalKeyEntry[];
} {
  const mappings: Record<string, string> = { ...HYPERX_UNIVERSAL_DEFAULT_BUTTON_MAPPINGS };
  const fixedButtons: string[] = [];
  const unknownEntries: HyperXUniversalKeyEntry[] = [];

  for (const entry of entries) {
    const buttonName = CODE_TO_BUTTON.get(entry.buttonCode);
    if (!buttonName) {
      unknownEntries.push(entry);
      continue;
    }
    const label = hyperxUniversalKeyEntryToLabel(entry);
    if (label) {
      mappings[buttonName] = label;
    } else {
      unknownEntries.push(entry);
      if (!fixedButtons.includes(buttonName)) fixedButtons.push(buttonName);
    }
  }

  return { mappings, fixedButtons, unknownEntries };
}

export function hyperxUniversalEncodeKeyReset(
  slot: number = HYPERX_UNIVERSAL_ONBOARD_SLOT,
  resetMcu: boolean = slot !== HYPERX_UNIVERSAL_LIVE_SLOT,
): HyperXUniversalPacket {
  return hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.KEY_RESET, [
    slot & 0xff,
    (slot >> 8) & 0xff,
    resetMcu ? 1 : 0,
  ]);
}

/**
 * Encode `20 01` header + `20 02` page packets for non-default button remaps.
 * Returns an empty array when `entries` is empty (only `20 05` reset is needed).
 */
export function hyperxUniversalEncodeKeyAssignments(
  entries: readonly HyperXUniversalKeyEntry[],
  slot: number = HYPERX_UNIVERSAL_ONBOARD_SLOT,
  layer: number = HYPERX_UNIVERSAL_BASE_LAYER,
): HyperXUniversalPacket[] {
  if (entries.length === 0) return [];
  const totalPages = Math.ceil(entries.length / HYPERX_UNIVERSAL_KEY_ENTRIES_PER_PAGE);
  const packets: HyperXUniversalPacket[] = [
    hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.KEY_HEADER, [
      slot & 0xff,
      (slot >> 8) & 0xff,
      totalPages & 0xff,
      layer & 0xff,
      entries.length & 0xff,
    ]),
  ];

  for (let page = 0; page < totalPages; page += 1) {
    const slice = entries.slice(
      page * HYPERX_UNIVERSAL_KEY_ENTRIES_PER_PAGE,
      (page + 1) * HYPERX_UNIVERSAL_KEY_ENTRIES_PER_PAGE,
    );
    const payload = new Uint8Array(2 + slice.length * 4);
    payload[0] = page & 0xff;
    payload[1] = 0x00;
    for (let i = 0; i < slice.length; i += 1) {
      const entry = slice[i];
      const offset = 2 + i * 4;
      payload[offset] = entry.type & 0xff;
      payload[offset + 1] = entry.buttonCode & 0xff;
      payload[offset + 2] = entry.a & 0xff;
      payload[offset + 3] = entry.b & 0xff;
    }
    packets.push(hyperxUniversalEncodeCommand(HYPERX_UNIVERSAL_CMD.KEY_PAGE, payload));
  }

  return packets;
}
