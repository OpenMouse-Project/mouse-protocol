/**
 * RongYuan RY6601 / CH585 (`0x50xx`) individual-command codec on VID 0x3151
 * (qmk.top / GearHub).
 *
 * Unlike the legacy GearHub-V5 block protocol (`0xD3`/`0xD4`/`0xD0`), RY6601
 * firmware reads a unified parameter snapshot with `0x9F` and writes each
 * setting with its own Bit7-checksummed command (`0x04` debounce, `0x06`/`0x07`
 * sleep timers, `0x08` report rate, `0x10` DPI table, `0x12` angle snap,
 * `0x13` ripple control, `0x00` single-button remap).
 *
 * VID 0x3151 and PIDs 0x5043 / 0x5045 are shared across multiple brands on the
 * same ODM silicon, so the model is always identified from the `0x8F`
 * GET_USB_VERSION device id. Unrecognized device ids stay read-only.
 */

import {
  DPI_RGB_OFFSET,
  DPI_X_OFFSET,
  DPI_Y_OFFSET,
  GEARHUB_MAX_DPI_STAGES,
  GEARHUB_REPORT_SIZE,
  REPORT_RATE_DECODE,
  REPORT_RATE_ENCODE,
  type GearHubButton,
} from "./index.ts";

export const RY6601_CMD = {
  // Reads
  GET_FIRMWARE: 0x80,
  GET_ALL_KEYS: 0x81,
  GET_DEBOUNCE: 0x84,
  GET_SCROLL_UP_TIME: 0x85,
  GET_USB_VERSION: 0x8f,
  GET_DPI: 0x90,
  GET_ALL_PARAMS: 0x9f,
  // Writes
  SET_KEY: 0x00,
  SET_DEBOUNCE: 0x04,
  SET_SLEEP_24G: 0x06,
  SET_SLEEP_BT: 0x07,
  SET_REPORT_RATE: 0x08,
  SET_DPI: 0x10,
  SET_LINE_REPAIR: 0x12,
  SET_WAVE_REPAIR: 0x13,
} as const;

/** Byte offsets in a `0x9F` (GET_ALL_PARAMS) reply. */
export const RY6601_PARAM = {
  PROFILE: 8,
  DEBOUNCE: 9,
  SCROLL_UP_TIME: 10,
  SLEEP_24G: 11,
  SLEEP_BT: 13,
  REPORT_RATE: 15,
  SILENT_HEIGHT: 16,
  LINE_REPAIR: 17,
  WAVE_REPAIR: 18,
  MOTION_SYNC: 19,
  PROFILE_RATES: 20,
} as const;

/**
 * Hardware-verified debounce bounds: writing 0 ms is silently ignored on both
 * USB (0x5043) and 2.4 GHz (0x5045); qmk.top's slider spans 1..10 ms.
 */
export const RY6601_DEBOUNCE_MIN_MS = 1;
export const RY6601_DEBOUNCE_MAX_MS = 10;

/** Hardware-verified standby-time stops in seconds; 0 = never sleep. */
export const RY6601_SLEEP_OPTIONS: readonly number[] = [0, 15, 30, 60, 300, 600, 1800];

/** Polling rates supported by the 1K RY6601 wired/receiver pair. */
export const RY6601_RATES: readonly number[] = [125, 250, 500, 1000];

export const RY6601_KEY_SLOT_COUNT = 16;

/**
 * Assignable button actions for RY6601 mice.
 *
 * `DPI -` is intentionally omitted: qmk.top contains conflicting wire tables
 * (`[20, 0, 2, 0]` vs `[0, 2, 0, 20]`) and physical `DPI -` actuation has not
 * been verified on hardware. Unknown 4-byte actions (such as macros, keyboard
 * bindings, or the Pair slot `[10, 5, 0, 0]`) decode as `"Custom"` and remain
 * untouched.
 */
export const RY6601_BUTTON_ACTIONS: ReadonlyArray<
  readonly [string, readonly [number, number, number, number]]
> = [
  ["Left Click", [1, 0, 0xf0, 0]],
  ["Right Click", [1, 0, 0xf1, 0]],
  ["Middle Click", [1, 0, 0xf2, 0]],
  ["Back", [1, 0, 0xf3, 0]],
  ["Forward", [1, 0, 0xf4, 0]],
  ["DPI Loop", [20, 0, 0, 0]],
  ["DPI +", [20, 0, 1, 0]],
  ["Disabled", [0, 0, 0, 0]],
];

export function decodeRy6601ButtonAction(bytes: readonly number[]): string {
  if (bytes.length < 4) return "Custom";
  for (const [label, value] of RY6601_BUTTON_ACTIONS) {
    if (value.every((b, i) => b === bytes[i])) return label;
  }
  return "Custom";
}

export function encodeRy6601ButtonAction(
  label: string,
): readonly [number, number, number, number] | null {
  return RY6601_BUTTON_ACTIONS.find(([l]) => l === label)?.[1] ?? null;
}

export { GEARHUB_RY6601_PRODUCTS, type GearHubRy6601Transport } from "./index.ts";

export interface Ry6601Profile {
  deviceId: number;
  brand: "XINMENG" | "GearHub";
  model: string;
  sensor: string;
  verified: boolean;
  maxPollingHz: number;
  minDpi: number;
  maxDpi: number;
  dpiStep: number;
  debounceMinMs: number;
  debounceMaxMs: number;
  supportsLiftOff: boolean;
  supportsMotionSync: boolean;
  buttons: readonly GearHubButton[];
  dpiStageCountIsCapacity: boolean;
  batteryPercentageOnly: boolean;
}

const DEFAULT_RY6601_BUTTONS: readonly GearHubButton[] = [
  { name: "Left", slot: 0 },
  { name: "Right", slot: 1 },
  { name: "Middle", slot: 2 },
  { name: "Back", slot: 3 },
  { name: "Forward", slot: 4 },
  { name: "DPI", slot: 5 },
];

/**
 * Xinmeng M3, device id 3854 (0x0F0E). Verified on USB cable (3151:5043) and
 * 2.4 GHz 1K receiver (3151:5045) with PixArt PAW3311 (50..24000 DPI in 50 DPI
 * steps, 1000 Hz, 1..10 ms debounce, swapped Back/Forward slots; slot 6 holds
 * the Pair action [10, 5, 0, 0] and is left untouched). See docs/xinmeng-m3.md.
 */
export const XINMENG_M3_PROFILE: Ry6601Profile = {
  deviceId: 3854,
  brand: "XINMENG",
  model: "M3",
  sensor: "PixArt PAW3311",
  verified: true,
  maxPollingHz: 1000,
  minDpi: 50,
  maxDpi: 24000,
  dpiStep: 50,
  debounceMinMs: RY6601_DEBOUNCE_MIN_MS,
  debounceMaxMs: RY6601_DEBOUNCE_MAX_MS,
  supportsLiftOff: false,
  supportsMotionSync: false,
  buttons: [
    { name: "Left", slot: 0 },
    { name: "Right", slot: 1 },
    { name: "Middle", slot: 2 },
    { name: "Back", slot: 4 },
    { name: "Forward", slot: 3 },
    { name: "DPI", slot: 5 },
  ],
  dpiStageCountIsCapacity: true,
  batteryPercentageOnly: true,
};

export const RY6601_DEVICE_PROFILES: ReadonlyMap<number, Ry6601Profile> = new Map([
  [XINMENG_M3_PROFILE.deviceId, XINMENG_M3_PROFILE],
]);

export const RY6601_FALLBACK_PROFILE: Ry6601Profile = {
  deviceId: 0,
  brand: "GearHub",
  model: "RY6601 mouse",
  sensor: "PixArt (RY6601)",
  verified: false,
  maxPollingHz: 1000,
  minDpi: 50,
  maxDpi: 24000,
  dpiStep: 50,
  debounceMinMs: RY6601_DEBOUNCE_MIN_MS,
  debounceMaxMs: RY6601_DEBOUNCE_MAX_MS,
  supportsLiftOff: false,
  supportsMotionSync: false,
  buttons: DEFAULT_RY6601_BUTTONS,
  dpiStageCountIsCapacity: true,
  batteryPercentageOnly: true,
};

/** Resolve a verified RY6601 device id to its profile, or null when unknown. */
export function ry6601ProfileFor(deviceId: number | null | undefined): Ry6601Profile | null {
  return (deviceId != null && RY6601_DEVICE_PROFILES.get(deviceId)) || null;
}

export interface Ry6601DpiStage {
  x: number;
  y: number;
  rgb: number;
}

export interface Ry6601AllParams {
  currentProfile: number;
  debounceMs: number;
  scrollUpTime: number;
  sleep24gSeconds: number;
  sleepBtSeconds: number;
  reportRateCode: number;
  pollingRateHz: number | null;
  silentHeight: number;
  angleSnapping: boolean;
  rippleControl: boolean;
  motionSync: boolean;
  profileRateCodes: readonly number[];
}

/** Build a 64-byte Bit7-checksummed RY6601 report without mutating input. */
export function encodeRy6601Command(bytes: readonly number[]): Uint8Array<ArrayBuffer> {
  if (bytes.length > GEARHUB_REPORT_SIZE) {
    throw new Error(`RY6601 command exceeds ${GEARHUB_REPORT_SIZE} bytes.`);
  }
  const out = new Uint8Array(GEARHUB_REPORT_SIZE);
  out.set(bytes);
  let sum = 0;
  for (let i = 0; i < 7; i++) sum = (sum + out[i]) & 0xff;
  out[7] = (255 - sum) & 0xff;
  return out;
}

/**
 * True when a feature-report reply carries no real answer: truncated, all-zero,
 * or an exact loopback of the 64-byte request (how RY6601 firmware responds to
 * unsupported opcodes or missing Bit7 checksums).
 */
export function isRy6601Unanswered(reply: Uint8Array, request: Uint8Array): boolean {
  if (reply.length < GEARHUB_REPORT_SIZE) return true;
  if (reply.every((byte) => byte === 0)) return true;
  if (request.length >= GEARHUB_REPORT_SIZE) {
    let identical = true;
    for (let i = 0; i < GEARHUB_REPORT_SIZE; i++) {
      if (reply[i] !== request[i]) {
        identical = false;
        break;
      }
    }
    if (identical) return true;
  }
  return false;
}

export function parseRy6601Identity(reply: Uint8Array): { deviceId: number; usbVersion: number } {
  if (reply.length < GEARHUB_REPORT_SIZE || reply[0] !== RY6601_CMD.GET_USB_VERSION) {
    throw new Error("Invalid RY6601 GET_USB_VERSION reply.");
  }
  const deviceId = (reply[1] | (reply[2] << 8) | (reply[3] << 16) | (reply[4] << 24)) >>> 0;
  const usbVersion = reply[5] | (reply[6] << 8);
  return { deviceId, usbVersion };
}

export function formatRy6601UsbVersion(version: number): string {
  return `v${(version >> 8) & 0xff}.${String(version & 0xff).padStart(2, "0")}`;
}

export function parseRy6601AllParams(reply: Uint8Array): Ry6601AllParams {
  if (reply.length < GEARHUB_REPORT_SIZE || reply[0] !== RY6601_CMD.GET_ALL_PARAMS) {
    throw new Error("Invalid RY6601 GET_ALL_PARAMS reply.");
  }
  const reportRateCode = reply[RY6601_PARAM.REPORT_RATE];
  const profileRateCodes: number[] = [];
  for (let i = 0; i < 8; i++) {
    profileRateCodes.push(reply[RY6601_PARAM.PROFILE_RATES + i]);
  }
  return {
    currentProfile: reply[RY6601_PARAM.PROFILE],
    debounceMs: reply[RY6601_PARAM.DEBOUNCE],
    scrollUpTime: reply[RY6601_PARAM.SCROLL_UP_TIME],
    sleep24gSeconds: reply[RY6601_PARAM.SLEEP_24G] | (reply[RY6601_PARAM.SLEEP_24G + 1] << 8),
    sleepBtSeconds: reply[RY6601_PARAM.SLEEP_BT] | (reply[RY6601_PARAM.SLEEP_BT + 1] << 8),
    reportRateCode,
    pollingRateHz: REPORT_RATE_DECODE[reportRateCode] ?? null,
    silentHeight: reply[RY6601_PARAM.SILENT_HEIGHT],
    angleSnapping: reply[RY6601_PARAM.LINE_REPAIR] === 1,
    rippleControl: reply[RY6601_PARAM.WAVE_REPAIR] === 1,
    motionSync: reply[RY6601_PARAM.MOTION_SYNC] === 1,
    profileRateCodes,
  };
}

export function parseRy6601Dpi(reply: Uint8Array): {
  profile: number;
  activeIndex: number;
  count: number;
  stages: Ry6601DpiStage[];
} {
  if (reply.length < GEARHUB_REPORT_SIZE || reply[0] !== RY6601_CMD.GET_DPI) {
    throw new Error("Invalid RY6601 GET_DPI reply.");
  }
  const count = Math.min(reply[3], GEARHUB_MAX_DPI_STAGES);
  if (count === 0) throw new Error("RY6601 GET_DPI reported no DPI stages.");
  const activeIndex = reply[2];
  const stages: Ry6601DpiStage[] = [];
  for (let i = 0; i < count; i++) {
    stages.push({
      x: reply[DPI_X_OFFSET + i * 2] | (reply[DPI_X_OFFSET + 1 + i * 2] << 8),
      y: reply[DPI_Y_OFFSET + i * 2] | (reply[DPI_Y_OFFSET + 1 + i * 2] << 8),
      rgb:
        (reply[DPI_RGB_OFFSET + i * 3] << 16) |
        (reply[DPI_RGB_OFFSET + 1 + i * 3] << 8) |
        reply[DPI_RGB_OFFSET + 2 + i * 3],
    });
  }
  return { profile: reply[1], activeIndex, count, stages };
}

export function encodeRy6601SetReportRate(
  hz: number,
  allowedRates: readonly number[] = RY6601_RATES,
): Uint8Array<ArrayBuffer> {
  const code = REPORT_RATE_ENCODE[hz];
  if (code === undefined || !allowedRates.includes(hz)) {
    throw new Error(`Unsupported RY6601 polling rate ${hz} Hz. Supported: ${allowedRates.join(", ")}`);
  }
  return encodeRy6601Command([RY6601_CMD.SET_REPORT_RATE, code]);
}

export function encodeRy6601SetDebounce(
  ms: number,
  minMs = RY6601_DEBOUNCE_MIN_MS,
  maxMs = RY6601_DEBOUNCE_MAX_MS,
): Uint8Array<ArrayBuffer> {
  const lower = Math.max(0, minMs);
  const upper = Math.min(0xff, maxMs);
  if (!Number.isInteger(ms) || ms < lower || ms > upper) {
    throw new Error(`RY6601 debounce must be an integer between ${lower} and ${upper} ms.`);
  }
  return encodeRy6601Command([RY6601_CMD.SET_DEBOUNCE, ms]);
}

export function encodeRy6601SetSleep24g(seconds: number): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 0xffff) {
    throw new Error("RY6601 2.4 GHz sleep timeout must be an integer between 0 and 65535 seconds.");
  }
  return encodeRy6601Command([RY6601_CMD.SET_SLEEP_24G, seconds & 0xff, (seconds >> 8) & 0xff]);
}

export function encodeRy6601SetSleepBt(seconds: number): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 0xffff) {
    throw new Error("RY6601 Bluetooth sleep timeout must be an integer between 0 and 65535 seconds.");
  }
  return encodeRy6601Command([RY6601_CMD.SET_SLEEP_BT, seconds & 0xff, (seconds >> 8) & 0xff]);
}

export function encodeRy6601SetAngleSnapping(enabled: boolean): Uint8Array<ArrayBuffer> {
  return encodeRy6601Command([RY6601_CMD.SET_LINE_REPAIR, enabled ? 1 : 0]);
}

export function encodeRy6601SetRippleControl(enabled: boolean): Uint8Array<ArrayBuffer> {
  return encodeRy6601Command([RY6601_CMD.SET_WAVE_REPAIR, enabled ? 1 : 0]);
}

export function encodeRy6601SetDpi(
  profile: number,
  activeIndex: number,
  stages: readonly Ry6601DpiStage[],
): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(profile) || profile < 0 || profile > 7) {
    throw new Error("RY6601 profile index must be an integer between 0 and 7.");
  }
  if (stages.length === 0 || stages.length > GEARHUB_MAX_DPI_STAGES) {
    throw new Error(`RY6601 DPI table must contain 1..${GEARHUB_MAX_DPI_STAGES} stages.`);
  }
  if (!Number.isInteger(activeIndex) || activeIndex < 0 || activeIndex >= stages.length) {
    throw new Error("RY6601 active DPI stage index is out of range.");
  }
  const raw = new Array<number>(GEARHUB_REPORT_SIZE).fill(0);
  raw[0] = RY6601_CMD.SET_DPI;
  raw[1] = profile;
  raw[2] = activeIndex;
  raw[3] = stages.length;
  stages.forEach((stage, i) => {
    if (
      !Number.isInteger(stage.x) || stage.x < 0 || stage.x > 0xffff ||
      !Number.isInteger(stage.y) || stage.y < 0 || stage.y > 0xffff
    ) {
      throw new Error(`RY6601 DPI stage ${i} has out-of-range resolution.`);
    }
    if (!Number.isInteger(stage.rgb) || stage.rgb < 0 || stage.rgb > 0xffffff) {
      throw new Error(`RY6601 DPI stage ${i} has out-of-range RGB color.`);
    }
    raw[DPI_X_OFFSET + i * 2] = stage.x & 0xff;
    raw[DPI_X_OFFSET + 1 + i * 2] = (stage.x >> 8) & 0xff;
    raw[DPI_Y_OFFSET + i * 2] = stage.y & 0xff;
    raw[DPI_Y_OFFSET + 1 + i * 2] = (stage.y >> 8) & 0xff;
    raw[DPI_RGB_OFFSET + i * 3] = (stage.rgb >> 16) & 0xff;
    raw[DPI_RGB_OFFSET + 1 + i * 3] = (stage.rgb >> 8) & 0xff;
    raw[DPI_RGB_OFFSET + 2 + i * 3] = stage.rgb & 0xff;
  });
  return encodeRy6601Command(raw);
}

export function encodeRy6601SetKey(
  slot: number,
  action: readonly [number, number, number, number],
): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(slot) || slot < 0 || slot >= RY6601_KEY_SLOT_COUNT) {
    throw new Error(`RY6601 button slot must be an integer between 0 and ${RY6601_KEY_SLOT_COUNT - 1}.`);
  }
  const raw = new Array<number>(GEARHUB_REPORT_SIZE).fill(0);
  raw[0] = RY6601_CMD.SET_KEY;
  raw[1] = slot;
  raw[8] = action[0] & 0xff;
  raw[9] = action[1] & 0xff;
  raw[10] = action[2] & 0xff;
  raw[11] = action[3] & 0xff;
  return encodeRy6601Command(raw);
}
