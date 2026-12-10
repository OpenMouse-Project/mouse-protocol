// Transport-independent codec for 0x1d57 Beken PAW3395 mice (e.g. VortexSeries
// IGNIX F3 Pro, wired 1d57:211b).
//
// Shares the 0xa0 staging handshake and 0x05 power/sleep/debounce layout with
// compx/x11-config.ts, but differs in three areas verified on live hardware
// (docs/vortexseries-ignix-f3-pro.md):
//
//   1. DPI report 0x04 uses linear 16-bit stage values (50-DPI steps up to
//      26,000; 100-DPI steps with the byte-6 double bit set up to 40,000) and
//      nibble-packed sensor switches in bytes 3-4 (LOD/ripple, angleSnap/motionSync).
//   2. Polling report 0x06 packs two 4-bit rate indices (wireless high nibble,
//      wired low nibble; index n -> 125 * 2^(n - 1) Hz) rather than the X11's
//      0x08/0x04/0x02/0x01 bitmask.
//   3. Button report 0x08 uses identity read/write slot order on IGNIX F3 Pro
//      (no slot permutation between read and write).

import {
  buildX11ButtonReport,
  buildX11QueryRequest,
  decodeX11PowerReport,
  normalizeX11Report,
  X11_BUTTON_REPORT_ID,
  X11_POLLING_REPORT_ID,
  X11_POWER_REPORT_ID,
  X11_VERSION_REPORT_ID,
  type X11ButtonAction,
  type X11PowerSettings,
} from "./x11-config.ts";

export const PAW3395_DPI_REPORT_ID = 0x04;
export const PAW3395_PROFILE_REPORT_ID = 0x0a;
export const PAW3395_DPI_STAGE_COUNT = 6;
export const PAW3395_DPI_MIN = 50;
export const PAW3395_DPI_STANDARD_MAX = 26000;
export const PAW3395_DPI_MAX = 40000;
export const PAW3395_DPI_STEP = 50;
export const PAW3395_DPI_HIGH_STEP = 100;
export const PAW3395_DPI_DEFAULT_ACTIVE = 1;

/** Factory DPI stages observed on VortexSeries IGNIX F3 Pro (1d57:211b). */
export const PAW3395_DPI_DEFAULT_STAGES: readonly number[] = [1600, 2400, 3200, 5600, 8000, 40000];

/** Factory stage indicator colours observed on VortexSeries IGNIX F3 Pro (stages 1-6). */
export const PAW3395_DPI_DEFAULT_COLORS: readonly string[] = [
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#ffff00",
  "#00ffff",
  "#ff00ff",
];

/** Lift-off distance stops: index 0 = 1 mm ("Low"), index 1 = 2 mm ("High"). */
export const PAW3395_LOD_LEVELS = ["Low", "High"] as const;
export type Paw3395Lod = (typeof PAW3395_LOD_LEVELS)[number];

/** Polling rates supported over the Full-Speed USB cable (codes 1..4). */
export const PAW3395_POLLING_RATES_WIRED: readonly number[] = [125, 250, 500, 1000];

/** Full dual-nibble polling index table (index n = 1..7 -> 125 * 2^(n - 1) Hz). */
export const PAW3395_POLLING_RATES_ALL: readonly number[] = [125, 250, 500, 1000, 2000, 4000, 8000];

/** Every encodable DPI value, ascending (50-step to 26,000; 100-step to 40,000). */
export const PAW3395_DPI_VALUES: readonly number[] = [
  ...Array.from({ length: PAW3395_DPI_STANDARD_MAX / PAW3395_DPI_STEP }, (_, i) => (i + 1) * PAW3395_DPI_STEP),
  ...Array.from(
    { length: (PAW3395_DPI_MAX - PAW3395_DPI_STANDARD_MAX) / PAW3395_DPI_HIGH_STEP },
    (_, i) => PAW3395_DPI_STANDARD_MAX + (i + 1) * PAW3395_DPI_HIGH_STEP,
  ),
];

/** Nearest valid PAW3395 DPI value, clamped to [50, 40000]. */
export function nearestPaw3395Dpi(dpi: number): number {
  if (Number.isNaN(dpi)) {
    throw new RangeError("DPI must be a number.");
  }
  const clamped = Math.min(PAW3395_DPI_MAX, Math.max(PAW3395_DPI_MIN, dpi));
  if (clamped <= PAW3395_DPI_STANDARD_MAX) {
    return Math.max(PAW3395_DPI_MIN, Math.round(clamped / PAW3395_DPI_STEP) * PAW3395_DPI_STEP);
  }
  return Math.min(PAW3395_DPI_MAX, Math.round(clamped / PAW3395_DPI_HIGH_STEP) * PAW3395_DPI_HIGH_STEP);
}

/** Encode one DPI value into its 16-bit raw index and byte-6 double flag. */
export function encodePaw3395DpiStage(dpi: number): { value: number; raw: number; doubled: boolean } {
  const value = nearestPaw3395Dpi(dpi);
  if (value <= PAW3395_DPI_STANDARD_MAX) {
    return { value, raw: Math.floor((value - 50) / 50), doubled: false };
  }
  return { value, raw: Math.floor((value - 1) / 100), doubled: true };
}

/** Decode one 16-bit raw index and its double flag back into DPI. */
export function decodePaw3395DpiStage(raw: number, doubled: boolean): number {
  return (raw + 1) * (doubled ? PAW3395_DPI_HIGH_STEP : PAW3395_DPI_STEP);
}

export interface Paw3395DpiConfig {
  /** Six numeric stage values, in stage order. */
  stages: readonly number[];
  /** 1-based active stage (1..6). */
  activeStage: number;
  /** Lift-off distance: "Low" (1 mm, nibble 0) or "High" (2 mm, nibble 1). */
  lod: Paw3395Lod;
  rippleControl: boolean;
  angleSnap: boolean;
  motionSync: boolean;
  /** Stage-enabled bitmask (bit i = stage i + 1). Defaults to 0x3f. */
  enabledMask?: number;
  /** Optional stage indicator colours (#rrggbb) for stages 1..6. */
  stageColors?: readonly string[];
  /** Wired units expect 52 bytes (no trailing 4-byte padding). */
  wired?: boolean;
  /** Last read-back report (52 or 56 bytes) so untouched bytes survive writes. */
  base?: Uint8Array;
}

export interface Paw3395DpiReadBack extends Paw3395DpiConfig {
  enabledMask: number;
  stageColors: string[];
  base: Uint8Array;
}

function dpiChecksum(buffer: Uint8Array): number {
  let sum = 0;
  for (let i = 3; i <= 49; i++) sum = (sum + buffer[i]) & 0xffff;
  return sum;
}

function parseHexColor(color: string): readonly [number, number, number] {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) throw new TypeError("DPI stage colour must be #rrggbb.");
  return [
    Number.parseInt(match[1].slice(0, 2), 16),
    Number.parseInt(match[1].slice(2, 4), 16),
    Number.parseInt(match[1].slice(4, 6), 16),
  ];
}

function formatHexColor(buffer: Uint8Array, offset: number): string {
  const r = buffer[offset].toString(16).padStart(2, "0");
  const g = buffer[offset + 1].toString(16).padStart(2, "0");
  const b = buffer[offset + 2].toString(16).padStart(2, "0");
  return `#${r}${g}${b}`;
}

/**
 * Build the 0x04 DPI and sensor feature report (including leading report ID).
 * Callers send `report.subarray(1)` to `sendFeatureReport(0x04, payload)`.
 */
export function buildPaw3395DpiReport(config: Paw3395DpiConfig): Uint8Array<ArrayBuffer> {
  const buffer = new Uint8Array(56);
  const base = config.base && config.base.length >= 52
    && config.base[0] === PAW3395_DPI_REPORT_ID && config.base[1] === 0x38
    ? config.base
    : null;
  if (base) {
    buffer.set(base.subarray(0, 56));
  } else {
    // Factory stage indicator colours observed on IGNIX F3 Pro (stages 1-8).
    const factoryColors = [
      0xff, 0x00, 0x00,
      0x00, 0xff, 0x00,
      0x00, 0x00, 0xff,
      0xff, 0xff, 0x00,
      0x00, 0xff, 0xff,
      0xff, 0x00, 0xff,
      0xff, 0x40, 0x00,
      0xff, 0xff, 0xff,
    ];
    buffer.set(factoryColors, 25);
    buffer[49] = 0x02;
  }

  buffer[0] = PAW3395_DPI_REPORT_ID;
  buffer[1] = 0x38;
  buffer[2] = 0x01;
  buffer[3] = ((config.lod === "High" ? 1 : 0) << 4) | (config.rippleControl ? 0x01 : 0x00);
  buffer[4] = ((config.angleSnap ? 1 : 0) << 4) | (config.motionSync ? 0x01 : 0x00);
  buffer[5] = config.enabledMask ?? (base ? base[5] : 0x3f);

  // Preserve bits 6-7 of byte 6 (unused stages 7-8).
  let doubleMask = buffer[6] & 0xc0;
  for (let i = 0; i < PAW3395_DPI_STAGE_COUNT; i++) {
    const dpi = config.stages[i] ?? PAW3395_DPI_DEFAULT_STAGES[i] ?? 1600;
    const bit = 1 << i;
    if (base && dpi === 0) {
      doubleMask |= base[6] & bit;
      continue;
    }
    const { raw, doubled } = encodePaw3395DpiStage(dpi);
    if (doubled) doubleMask |= bit;
    buffer[8 + i] = raw & 0xff;
    buffer[16 + i] = (raw >> 8) & 0xff;
  }
  buffer[6] = doubleMask;
  buffer[24] = Math.min(PAW3395_DPI_STAGE_COUNT, Math.max(1, config.activeStage));

  if (config.stageColors) {
    for (let i = 0; i < Math.min(PAW3395_DPI_STAGE_COUNT, config.stageColors.length); i++) {
      const rgb = parseHexColor(config.stageColors[i]);
      buffer.set(rgb, 25 + i * 3);
    }
  }

  const sum = dpiChecksum(buffer);
  buffer[50] = (sum >> 8) & 0xff;
  buffer[51] = sum & 0xff;

  return config.wired ? buffer.subarray(0, 52) : buffer;
}

/**
 * Decode a 0x04 DPI and sensor feature report (accepts with or without the
 * leading report ID byte). Returns null when the header or checksum fails.
 */
export function decodePaw3395DpiReport(data: Uint8Array): Paw3395DpiReadBack | null {
  let buffer = data;
  if (buffer.length >= 2 && buffer[0] === 0x38 && buffer[1] === 0x01) {
    const full = new Uint8Array(buffer.length + 1);
    full[0] = PAW3395_DPI_REPORT_ID;
    full.set(buffer, 1);
    buffer = full;
  }
  if (buffer.length < 52) return null;
  if (buffer[0] !== PAW3395_DPI_REPORT_ID || buffer[1] !== 0x38 || buffer[2] !== 0x01) return null;
  const expected = ((buffer[50] << 8) | buffer[51]) & 0xffff;
  if (dpiChecksum(buffer) !== expected) return null;

  const enabledMask = buffer[5];
  const stages: number[] = [];
  const stageColors: string[] = [];
  for (let i = 0; i < PAW3395_DPI_STAGE_COUNT; i++) {
    const raw = (buffer[16 + i] << 8) | buffer[8 + i];
    const doubled = ((buffer[6] >> i) & 0x01) === 1;
    const enabled = ((enabledMask >> i) & 0x01) === 1;
    if (!enabled && raw === 0 && !doubled) {
      stages.push(0);
    } else {
      const dpi = decodePaw3395DpiStage(raw, doubled);
      if (dpi < PAW3395_DPI_MIN || dpi > PAW3395_DPI_MAX) return null;
      stages.push(dpi);
    }
    stageColors.push(formatHexColor(buffer, 25 + i * 3));
  }

  const activeStage = Math.min(PAW3395_DPI_STAGE_COUNT, Math.max(1, buffer[24]));
  return {
    stages,
    activeStage,
    lod: ((buffer[3] >> 4) & 0x0f) !== 0 ? "High" : "Low",
    rippleControl: (buffer[3] & 0x01) === 1,
    angleSnap: ((buffer[4] >> 4) & 0x01) === 1,
    motionSync: (buffer[4] & 0x01) === 1,
    enabledMask,
    stageColors,
    base: buffer.slice(0, Math.min(buffer.length, 56)),
  };
}

export interface Paw3395PollingReadBack {
  wiredHz: number;
  wirelessHz: number;
  rawByte: number;
}

function pollingIndexToHz(index: number): number | null {
  if (index < 1 || index > PAW3395_POLLING_RATES_ALL.length) return null;
  return PAW3395_POLLING_RATES_ALL[index - 1] ?? null;
}

function pollingHzToIndex(hz: number): number | null {
  const idx = PAW3395_POLLING_RATES_ALL.indexOf(hz);
  return idx >= 0 ? idx + 1 : null;
}

/**
 * Decode report 0x06 (`06 09 01 <rate> <~rate> 00 00 00 00`) where the high
 * nibble holds the 2.4 GHz rate index and the low nibble holds the wired rate
 * index (1=125, 2=250, 3=500, 4=1000, 5=2000, 6=4000, 7=8000 Hz).
 */
export function decodePaw3395PollingReport(data: Uint8Array): Paw3395PollingReadBack | null {
  const report = normalizeX11Report(X11_POLLING_REPORT_ID, data);
  if (!report || report.length < 5 || report[2] !== 1) return null;
  const rawByte = report[3];
  if (((rawByte ^ report[4]) & 0xff) !== 0xff) return null;
  const wirelessHz = pollingIndexToHz((rawByte >> 4) & 0x0f);
  const wiredHz = pollingIndexToHz(rawByte & 0x0f);
  if (wirelessHz === null || wiredHz === null) return null;
  return { wiredHz, wirelessHz, rawByte };
}

/**
 * Build report 0x06 (9 bytes including leading report ID), preserving whichever
 * nibble is not being modified.
 */
export function buildPaw3395PollingReport(options: {
  wiredHz?: number;
  wirelessHz?: number;
  baseRawByte?: number;
}): Uint8Array<ArrayBuffer> {
  const base = options.baseRawByte ?? 0x44;
  let high = (base >> 4) & 0x0f;
  let low = base & 0x0f;
  if (options.wirelessHz !== undefined) {
    const idx = pollingHzToIndex(options.wirelessHz);
    if (idx === null) throw new RangeError(`Unsupported wireless polling rate: ${options.wirelessHz} Hz.`);
    high = idx;
  }
  if (options.wiredHz !== undefined) {
    const idx = pollingHzToIndex(options.wiredHz);
    if (idx === null || options.wiredHz > 1000) {
      throw new RangeError(`Unsupported wired polling rate: ${options.wiredHz} Hz.`);
    }
    low = idx;
  }
  const raw = ((high & 0x0f) << 4) | (low & 0x0f);
  return new Uint8Array([X11_POLLING_REPORT_ID, 0x09, 0x01, raw, (~raw) & 0xff, 0, 0, 0, 0]);
}

/**
 * Physical button slots in IGNIX F3 Pro's 0x08 report (verified on hardware:
 * read and write share identical slot order, with Back in slot 6 and Forward
 * in slot 7).
 */
export const PAW3395_BUTTON_SLOTS: Readonly<Record<string, number>> = {
  Left: 0,
  Right: 1,
  Middle: 2,
  Back: 6,
  Forward: 7,
};

/** Factory 18-slot 0x08 table observed on VortexSeries IGNIX F3 Pro (checksum 0x0032). */
export const PAW3395_FACTORY_BUTTONS: readonly X11ButtonAction[] = [
  0x02, 0x03, 0x04, 0x01, 0x01, 0x01, 0x05, 0x06,
  0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
  0x09, 0x0a,
].map((code): X11ButtonAction => [code, 0, 0]);

export const PAW3395_DEFAULT_BUTTON_LABELS: Readonly<Record<string, string>> = {
  Left: "Left Click",
  Right: "Right Click",
  Middle: "Middle Click",
  Back: "Backward",
  Forward: "Forward",
};

export const PAW3395_BUTTON_ACTIONS: Readonly<Record<string, X11ButtonAction>> = {
  Off: [0x01, 0, 0],
  "Left Click": [0x02, 0, 0],
  "Right Click": [0x03, 0, 0],
  "Middle Click": [0x04, 0, 0],
  Backward: [0x05, 0, 0],
  Forward: [0x06, 0, 0],
  "Double Click": [0x07, 0, 0],
  "Scroll Up": [0x09, 0, 0],
  "Scroll Down": [0x0a, 0, 0],
  "Tilt Left": [0x0b, 0, 0],
  "Tilt Right": [0x0c, 0, 0],
  "DPI Cycle": [0x0d, 0, 0],
  "DPI Up": [0x0e, 0, 0],
  "DPI Down": [0x0f, 0, 0],
  "Media Player": [0x15, 0, 0],
  "Previous Track": [0x16, 0, 0],
  "Next Track": [0x17, 0, 0],
  "Play/Pause": [0x18, 0, 0],
  Stop: [0x19, 0, 0],
  Mute: [0x1a, 0, 0],
  "Volume Up": [0x1b, 0, 0],
  "Volume Down": [0x1c, 0, 0],
  Calculator: [0x1d, 0, 0],
  Email: [0x1e, 0, 0],
  "Browser Forward": [0x20, 0, 0],
  "Browser Back": [0x21, 0, 0],
  "Browser Stop": [0x22, 0, 0],
  "My Computer": [0x23, 0, 0],
  "Browser Refresh": [0x24, 0, 0],
  "Browser Home": [0x25, 0, 0],
  "Browser Search": [0x26, 0, 0],
};

export function paw3395ActionLabel(action: X11ButtonAction): string {
  const match = Object.entries(PAW3395_BUTTON_ACTIONS).find(([, bytes]) =>
    bytes[0] === action[0] && bytes[1] === action[1] && bytes[2] === action[2]);
  return match?.[0] ?? "Custom";
}

/**
 * Decode an identity-ordered 59-byte 0x08 button table (no slot permutation).
 * Accepts with or without the leading report ID.
 */
export function decodePaw3395ButtonReport(data: Uint8Array): X11ButtonAction[] | null {
  const report = normalizeX11Report(X11_BUTTON_REPORT_ID, data);
  if (!report || report.length < 59 || report[2] !== 1) return null;
  const sum = report.subarray(3, 57).reduce((total, byte) => (total + byte) & 0xffff, 0);
  if (sum !== ((report[57] << 8) | report[58])) return null;
  return Array.from({ length: 18 }, (_, slot) => {
    const offset = 3 + slot * 3;
    return [report[offset], report[offset + 1], report[offset + 2]];
  });
}

export { buildX11ButtonReport as buildPaw3395ButtonReport };

export interface Paw3395VersionInfo {
  /** Model id in byte 2 (e.g. 0xbc for VortexSeries IGNIX F3 Pro). */
  modelId: number;
  /** First 16-bit version word (bytes 2..3), formatted as 4 lowercase hex digits. */
  versionHex: string;
  /** Raw 6-byte payload (bytes 2..7). */
  raw: Uint8Array;
}

/** Decode report 0x0b (`0b 08 <b2> <b3> <b4> <b5> <b6> <b7>`). */
export function decodePaw3395VersionReport(data: Uint8Array): Paw3395VersionInfo | null {
  const report = normalizeX11Report(X11_VERSION_REPORT_ID, data);
  if (!report || report.length < 8) return null;
  const word = (report[2] << 8) | report[3];
  return {
    modelId: report[2],
    versionHex: word.toString(16).padStart(4, "0"),
    raw: report.slice(2, 8),
  };
}

/**
 * Payload (report id excluded) for report 0xa0 asking the firmware to stage
 * `reportId`. Supports report 0x0a (128-byte full profile) in addition to the
 * standard X11 report IDs.
 */
export function buildPaw3395QueryRequest(reportId: number, flag = 0x01): Uint8Array<ArrayBuffer> {
  if (reportId === PAW3395_PROFILE_REPORT_ID) {
    return new Uint8Array([PAW3395_PROFILE_REPORT_ID, 0x80, 0x00, flag, 0x00, 0x00, 0x00]);
  }
  return buildX11QueryRequest(reportId, flag);
}

export interface Paw3395ProfileReadBack {
  polling: Paw3395PollingReadBack;
  dpi: Paw3395DpiReadBack;
  power: X11PowerSettings & { base: Uint8Array };
  buttons: X11ButtonAction[];
}

/**
 * Decode report 0x0a (128-byte full profile, with or without leading report ID).
 * Embeds polling (0x06), DPI/sensor (0x04), power/sleep/debounce (0x05), and
 * all 18 button slots (0x08) with little-endian checksums, letting the driver
 * refresh all four blocks in a single USB transfer.
 */
export function decodePaw3395ProfileReport(data: Uint8Array): Paw3395ProfileReadBack | null {
  let buf = data;
  if (buf.length >= 2 && buf[0] === 0x80 && buf[1] === 0x01) {
    const full = new Uint8Array(buf.length + 1);
    full[0] = PAW3395_PROFILE_REPORT_ID;
    full.set(buf, 1);
    buf = full;
  }
  if (buf.length < 121 || buf[0] !== PAW3395_PROFILE_REPORT_ID || buf[1] !== 0x80 || buf[2] !== 0x01) {
    return null;
  }

  const pollReport = new Uint8Array(9);
  pollReport.set([X11_POLLING_REPORT_ID, 0x09, 0x01, buf[3], buf[4]]);
  const polling = decodePaw3395PollingReport(pollReport);
  if (!polling) return null;

  // Embedded DPI bytes 5..51 map to 0x04 bytes 3..49; checksum at 53..54 is LE.
  const dpiReport = new Uint8Array(56);
  dpiReport.set([PAW3395_DPI_REPORT_ID, 0x38, 0x01]);
  dpiReport.set(buf.subarray(5, 52), 3);
  dpiReport[50] = buf[54];
  dpiReport[51] = buf[53];
  const dpi = decodePaw3395DpiReport(dpiReport);
  if (!dpi) return null;

  // Embedded power bytes 55..62 map to 0x05 bytes 3..10; checksum at 63..64 is LE.
  const powerReport = new Uint8Array(15);
  powerReport.set([X11_POWER_REPORT_ID, 0x0f, 0x01]);
  powerReport.set(buf.subarray(55, 63), 3);
  powerReport[11] = buf[64];
  powerReport[12] = buf[63];
  const power = decodeX11PowerReport(powerReport);
  if (!power) return null;

  // Embedded button bytes 65..118 map to 0x08 bytes 3..56; checksum at 119..120 is LE.
  const btnReport = new Uint8Array(59);
  btnReport.set([X11_BUTTON_REPORT_ID, 0x3b, 0x01]);
  btnReport.set(buf.subarray(65, 119), 3);
  btnReport[57] = buf[120];
  btnReport[58] = buf[119];
  const buttons = decodePaw3395ButtonReport(btnReport);
  if (!buttons) return null;

  return { polling, dpi, power, buttons };
}
