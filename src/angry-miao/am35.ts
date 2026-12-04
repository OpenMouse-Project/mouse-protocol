/**
 * Angry Miao Infinity .97 (AM35) and .100R2 (AM30R2) on Airoha's RACE command
 * protocol (vendor id 0x0E8D, MediaTek). Every byte layout here follows the
 * vendor configurator (ammaster.angrymiao.com, bundle `index-9145eff3.js`),
 * which runs the .100R2 through its .97 driver and only renumbers the buttons.
 * Nothing here has been checked against a real mouse yet. See
 * docs/angry-miao-infinity-97-100R2.md.
 */

import {
  ANGRY_MIAO_BRAND,
  type AngryMiaoLiftOff,
  ANGRY_MIAO_LIFT_OFF_LEVELS,
  type AngryMiaoModel,
} from "./shared.ts";

export const AM35_VENDOR_ID = 0x0e8d;
/** The vendor app also routes 35A1:0035 to the .97. */
export const AM35_ALT_VENDOR_ID = 0x35a1;

export type Am35Family = "am35" | "am30r2";

export interface Am35Product {
  family: Am35Family;
  /** "either": a receiver when the product name says so, as the vendor app decides. */
  role: "mouse" | "receiver" | "either";
}

const key = (vendorId: number, productId: number) => `${vendorId}:${productId}`;

const PRODUCTS = new Map<string, Am35Product>([
  [key(AM35_VENDOR_ID, 0x0880), { family: "am35", role: "either" }],
  [key(AM35_ALT_VENDOR_ID, 0x0035), { family: "am35", role: "either" }],
  [key(AM35_VENDOR_ID, 0x0703), { family: "am35", role: "receiver" }],
  [key(AM35_VENDOR_ID, 0x0881), { family: "am30r2", role: "mouse" }],
  [key(AM35_VENDOR_ID, 0x0704), { family: "am30r2", role: "receiver" }],
]);

/** Every vendor and product id the vendor app routes to the .97 driver, for the picker. */
export const AM35_PRODUCT_IDS: ReadonlyArray<{ vendorId: number; productId: number; family: Am35Family }> =
  [...PRODUCTS].map(([id, { family }]) => {
    const [vendorId, productId] = id.split(":").map(Number);
    return { vendorId, productId, family };
  });

export function am35Product(vendorId: number, productId: number): Am35Product | undefined {
  return PRODUCTS.get(key(vendorId, productId));
}

/** The vendor app's receiver test for ids that can be either. */
export const AM35_RECEIVER_NAME = /dongle|receiver|2\.4/i;

export function am35IsReceiver(product: Am35Product, productName: string | undefined): boolean {
  return product.role === "receiver" || (product.role === "either" && AM35_RECEIVER_NAME.test(productName ?? ""));
}

/** Feature report 0x14 carries commands and replies; the vendor app's fallback is output 0x06 and input 0x07. */
export const AM35_FEATURE_REPORT = 0x14;
export const AM35_OUTPUT_REPORT = 0x06;
export const AM35_INPUT_REPORT = 0x07;
/** Reports are padded to at least 61 bytes: frame length, device id, then up to 59 frame bytes. */
export const AM35_REPORT_SIZE = 61;
export const AM35_CHUNK_SIZE = 59;

/** Device id 0 is whatever is plugged in; through the receiver the mouse answers on 0x80 once paired. */
export const AM35_LOCAL_DEVICE = 0x00;
export const AM35_REMOTE_DEVICE = 0x80;

export const AM35_RACE_COMMAND = 0x05;
export const AM35_RACE_MAGIC = 0x5a;

/** The commands this driver sends. Anything else (reset, firmware update, pairing) is refused. */
export const AM35_CMD = {
  GET_DONGLE_MODE: 0x2c83,
  SET_DONGLE_LINK_TYPE: 0x2cb2,
  GET_DONGLE_DEVICE_LIST: 0x2c94,
  GET_DONGLE_PAIRED_LIST: 0x2c96,
  SET_DONGLE_LIGHT: 0x300d,
  GET_DONGLE_LIGHT: 0x300e,
  GET_DONGLE_BATTERY: 0x300f,
  SET_REPORT_RATE: 0x3010,
  GET_REPORT_RATE: 0x3011,
  SET_SLEEP_TIME: 0x3012,
  GET_SLEEP_TIME: 0x3013,
  SET_LIGHT_SETTINGS: 0x30b3,
  SET_KEY_REMAP: 0x30c2,
  GET_KEY_REMAP: 0x30c3,
  SET_DPI: 0x30c4,
  GET_DPI: 0x30c5,
  SET_DPI_LOOP_RANGE: 0x30c6,
  SET_CURRENT_DPI_STAGE: 0x30c7,
  SET_LOD: 0x30cc,
  GET_LOD: 0x30cd,
  GET_BATTERY: 0x30cf,
  SET_MOTION_SYNC: 0x30d2,
  GET_MOTION_SYNC: 0x30d3,
  SET_ANGLE_SNAPPING: 0x30d4,
  GET_ANGLE_SNAPPING: 0x30d5,
  SET_RIPPLE_CONTROL: 0x30d6,
  GET_RIPPLE_CONTROL: 0x30d7,
  SET_FPS_MODE: 0x30de,
  GET_FPS_MODE: 0x30df,
  SET_SW_DEBOUNCE: 0x30e8,
  GET_SW_DEBOUNCE: 0x30e9,
  READ_NV_DATA: 0x0a0c,
  GET_VERSION: 0x1c07,
} as const;

const ALLOWED = new Set<number>(Object.values(AM35_CMD));

/** `[0x05, 0x5A, length LE16, command LE16, payload]`; the length counts the command and the payload. */
export function am35Frame(command: number, payload: readonly number[] = []): number[] {
  if (!ALLOWED.has(command)) throw new Error(`RACE command 0x${command.toString(16)} is not one this driver sends.`);
  const length = payload.length + 2;
  return [AM35_RACE_COMMAND, AM35_RACE_MAGIC, length & 0xff, length >> 8, command & 0xff, command >> 8, ...payload.map((b) => b & 0xff)];
}

/** One report per 59-byte chunk: `[chunk length, device id, chunk]`, zero padded. */
export function am35Reports(deviceId: number, frame: readonly number[], size = AM35_REPORT_SIZE): Uint8Array<ArrayBuffer>[] {
  const chunks: number[][] = [];
  for (let i = 0; i < frame.length; i += AM35_CHUNK_SIZE) chunks.push(frame.slice(i, i + AM35_CHUNK_SIZE));
  return chunks.map((chunk) => {
    const report = new Uint8Array(Math.max(size, AM35_REPORT_SIZE));
    report[0] = chunk.length;
    report[1] = deviceId;
    report.set(chunk, 2);
    return report;
  });
}

export interface Am35Reply {
  command: number;
  /** Bytes after the command id; most replies start with a status byte, 0 = done. */
  payload: number[];
}

/** One complete frame at the start of `bytes`, or null. */
export function am35ParseFrame(bytes: ArrayLike<number>): Am35Reply | null {
  if (bytes.length < 6 || (bytes[0] !== 0x05 && bytes[0] !== 0x15)) return null;
  const total = (bytes[2] | (bytes[3] << 8)) + 4;
  if (bytes.length < total) return null;
  return { command: bytes[4] | (bytes[5] << 8), payload: Array.from(bytes).slice(6, total) };
}

/** Every complete frame in a row, as the vendor app reads a report that holds several. */
export function am35ParseFrames(bytes: ArrayLike<number>): Am35Reply[] {
  const frames: Am35Reply[] = [];
  let rest = Array.from(bytes);
  for (let frame = am35ParseFrame(rest); frame; frame = am35ParseFrame(rest)) {
    frames.push(frame);
    rest = rest.slice(frame.payload.length + 6);
  }
  return frames;
}

/** A report's frame bytes: drops a leading report id the browser may keep, then reads `[length, device id, chunk]`. */
export function am35ReportChunk(reportId: number, data: ArrayLike<number>): number[] {
  const bytes = Array.from(data);
  const body = bytes.length >= 62 && bytes[0] === reportId ? bytes.slice(1) : bytes;
  return body.slice(2, 2 + (body[0] ?? 0));
}

/** A firmware-version reply of just `00` only acknowledges the request; the version follows. */
export function am35IsVersionAck(reply: Am35Reply): boolean {
  return reply.command === AM35_CMD.GET_VERSION && reply.payload.length === 1 && reply.payload[0] === 0;
}

/** The receiver asks for mode 18, then link type 6, before it relays to the mouse (the vendor app's order). */
export const AM35_DONGLE_MODE_QUERY = [18, 0];
export const AM35_DONGLE_LINK_TYPE = [6];

/** Receiver device and paired lists: 10-byte records of address (7), device id, group and role. */
export function am35DecodeDeviceList(payload: readonly number[]): Array<{ deviceId: number }> {
  if (payload.length < 1 || payload[0] !== 0) return [];
  const devices: Array<{ deviceId: number }> = [];
  for (let at = 1; at + 9 < payload.length; at += 10) devices.push({ deviceId: payload[at + 7] ?? 0 });
  return devices;
}

const le16 = (bytes: readonly number[], at: number) => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u16 = (value: number) => [value & 0xff, (value >> 8) & 0xff];

// ── Settings ──────────────────────────────────────────────────────────────

/** Hz as LE16, not a code. */
export const am35EncodeReportRate = (hz: number) => u16(hz);
export const am35DecodeReportRate = (payload: readonly number[]) => (payload.length < 3 || payload[0] !== 0 ? 0 : le16(payload, 1));

/** Raw software debounce for the cable, 2.4 GHz and Bluetooth, from the shared per-rate tables. */
export const am35EncodeDebounce = (raw: { usb: number; rf: number; bt: number }) => [raw.usb, raw.rf, raw.bt];
export const am35DecodeDebounce = (payload: readonly number[]) => ({ usb: payload[1] ?? 0, rf: payload[2] ?? 0, bt: payload[3] ?? 0 });

export const am35EncodeLiftOff = (level: AngryMiaoLiftOff) => [ANGRY_MIAO_LIFT_OFF_LEVELS.indexOf(level)];
export const am35DecodeLiftOff = (payload: readonly number[]): AngryMiaoLiftOff =>
  ANGRY_MIAO_LIFT_OFF_LEVELS[payload[1] ?? 0] ?? ANGRY_MIAO_LIFT_OFF_LEVELS[0];

/** Motion sync, angle snapping and ripple control: byte 1 after the status. */
export const am35DecodeFlag = (payload: readonly number[]) => (payload[1] ?? 0) !== 0;
/** Blast Mode replies may come with or without the status byte. */
export const am35DecodeFpsMode = (payload: readonly number[]) =>
  (payload.length >= 2 && payload[0] === 0 ? payload[1] : payload[0]) !== 0;

/** The vendor app's "never". */
export const AM35_SLEEP_NEVER = 0xffff;

function splitSleep(seconds: number): number[] {
  const third = Math.floor(seconds / 3);
  return [third, third, seconds - third * 2].flatMap(u16);
}

/** 2.4 GHz then Bluetooth, each as three LE16 parts that add up, then the vendor's fixed tail. 0 = never. */
export function am35EncodeSleep(seconds24g: number, secondsBt: number): number[] {
  const raw = (s: number) => (s === 0 ? AM35_SLEEP_NEVER : Math.max(0, Math.min(0xffff, Math.trunc(s))));
  return [...splitSleep(raw(seconds24g)), 0, 0, ...splitSleep(raw(secondsBt)), 0, 0, 60, 0, 30, 0, 60, 0, 30, 0];
}

/** Seconds per link, 0 = never; the reply may or may not lead with a status byte. */
export function am35DecodeSleep(payload: readonly number[]): { seconds24g: number; secondsBt: number } {
  if (payload.length < 14) return { seconds24g: 0, secondsBt: 0 };
  const at = payload.length >= 15 && payload[0] === 0 ? 1 : 0;
  const sum = (from: number) => le16(payload, from) + le16(payload, from + 2) + le16(payload, from + 4);
  const seconds = (raw: number) => (raw === AM35_SLEEP_NEVER ? 0 : raw);
  return { seconds24g: seconds(sum(at)), secondsBt: seconds(sum(at + 8)) };
}

export interface Am35DpiTable {
  count: number;
  activeIndex: number;
  stages: Array<{ x: number; y: number; color: string | null }>;
}

/** Byte 1 count, byte 2 active stage, then every X, every Y and, when present, an RGB per stage. */
export function am35DecodeDpi(payload: readonly number[]): Am35DpiTable {
  const count = payload[1] ?? 0;
  const slots = count > 0 && count <= 8 && payload.length >= 3 + 8 * 4 ? 8 : count;
  // Unlike the vendor app, a reply too short for its X and Y fields has no stages rather than zero DPI.
  if (payload.length < 3 + slots * 4) return { count: 0, activeIndex: 0, stages: [] };
  const yAt = 3 + slots * 2;
  const rgbAt = yAt + slots * 2;
  const hasRgb = payload.length >= rgbAt + slots * 3;
  const stages = Array.from({ length: slots }, (_, i) => ({
    x: le16(payload, 3 + i * 2),
    y: le16(payload, yAt + i * 2),
    color: hasRgb ? hex(payload.slice(rgbAt + i * 3, rgbAt + i * 3 + 3)) : null,
  }));
  return { count, activeIndex: payload[2] ?? 0, stages };
}

/** One stage's X and Y; the vendor app leaves the colour out of this write. */
export const am35EncodeDpiStage = (index: number, x: number, y: number) => [index, ...u16(x), ...u16(y)];

export interface Am35Battery {
  percent: number | null;
  charging: boolean;
}

/** As the vendor app reads it: byte 1 charging, the percent at byte 2 (or LE16 at 1-2 on a short reply). */
export function am35DecodeBattery(payload: readonly number[]): Am35Battery {
  if (payload.length < 3 || payload[0] !== 0) return { percent: null, charging: false };
  const valid = (value: number) => value >= 0 && value <= 100;
  const percent = payload.length >= 7 && valid(payload[2]) ? payload[2] : valid(le16(payload, 1)) ? le16(payload, 1) : null;
  return { percent, charging: payload.length >= 5 && payload[1] !== 0 };
}

/** Text after the status byte, e.g. "v1.2.3". */
export function am35DecodeVersion(payload: readonly number[]): string | null {
  const text = String.fromCharCode(...payload.filter((b) => b >= 32 && b <= 126));
  return text.match(/v?\d+\.\d+\.\d+/i)?.[0] ?? null;
}

// ── Stored data ───────────────────────────────────────────────────────────

/** Stored-data addresses the vendor app reads; this driver never writes them. */
export const AM35_NV_LIGHT_SETTINGS = 0x600a;
export const AM35_NV_LIGHT_COLOR = 0x6200;
export const AM35_NV_DPI_COLOR = 0x6221;
export const AM35_NV_READ_LENGTH = 1000;

export const am35EncodeNvRead = (address: number) => [...u16(address), ...u16(AM35_NV_READ_LENGTH)];

/** `[status, address LE16, length LE16, data]`; null for another address or a failed read. */
export function am35DecodeNvData(payload: readonly number[], address: number): number[] | null {
  if (payload.length < 6 || payload[0] !== 0 || le16(payload, 1) !== address) return null;
  const length = le16(payload, 3);
  const data = payload.slice(5);
  return length > 0 ? data.slice(0, length) : data;
}

export type Am35MouseEffect = "Solid" | "Breathing" | "Neon";

export function am35DecodeMouseLight(data: readonly number[]): { enabled: boolean; effect: Am35MouseEffect; speed: number } | null {
  if (data.length < 3) return null;
  return { enabled: data[0] !== 0, effect: data[1] === 1 ? "Breathing" : data[1] === 2 ? "Neon" : "Solid", speed: data[2] };
}

export const am35EncodeMouseLight = (light: { enabled: boolean; effect: Am35MouseEffect; speed: number }) =>
  [light.enabled ? 1 : 0, light.effect === "Solid" ? 0 : light.effect === "Breathing" ? 1 : 2, Math.max(1, Math.min(10, Math.round(light.speed)))];

/** The mouse light colour and each DPI stage colour sit at bytes 4-6 of their record. */
export const am35DecodeStoredColor = (data: readonly number[]) => (data.length < 7 ? null : hex(data.slice(4, 7)));

// ── Receiver light ────────────────────────────────────────────────────────

/** The vendor's colour wheel: hue 0..1530, six 255-step ramps. */
const HUE_MAX = 1530;

export function am35HueFromColor(color: string): number {
  const [r, g, b] = rgb(color).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  let hue = 0;
  if (span !== 0) {
    hue = max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return Math.max(0, Math.min(HUE_MAX, Math.round((((hue % 360) + 360) % 360) / 360 * HUE_MAX)));
}

export function am35ColorFromHue(hue: number): string {
  const t = Math.round(hue);
  if (!Number.isFinite(hue) || t < 0 || t > HUE_MAX) return "#ffffff";
  const [r, g, b] = t <= 255 ? [255, t, 0]
    : t <= 510 ? [510 - t, 255, 0]
    : t <= 765 ? [0, 255, t - 510]
    : t <= 1020 ? [0, 1020 - t, 255]
    : t <= 1275 ? [t - 1020, 0, 255]
    : [255, 0, 1530 - t];
  return hex([r, g, b]);
}

export interface Am35ReceiverLight {
  enabled: boolean;
  /** 1..7: solid, breathing, flow, mosaic, aurora, night city, arc. */
  effect: number;
  /** Three hues (big-endian) with a saturation percent each. */
  hues: [number, number, number];
  saturations: [number, number, number];
  /** 1..20. */
  speed: number;
  /** 1..255. */
  brightness: number;
}

/** No status byte: the reply starts at the on/off byte. */
export function am35DecodeReceiverLight(payload: readonly number[]): Am35ReceiverLight | null {
  if (payload.length < 13) return null;
  const hue = (at: number) => (payload[at] << 8) | payload[at + 1];
  return {
    enabled: payload[0] !== 0,
    effect: payload[1] >= 1 && payload[1] <= 7 ? payload[1] : 1,
    hues: [hue(2), hue(5), hue(8)],
    saturations: [Math.max(1, payload[4]), Math.max(1, payload[7]), Math.max(1, payload[10])],
    speed: Math.max(1, Math.abs(payload[11] - 80)),
    brightness: Math.max(1, payload[12]),
  };
}

export function am35EncodeReceiverLight(light: Am35ReceiverLight): number[] {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  const hue = (i: number) => [(light.hues[i] >> 8) & 0xff, light.hues[i] & 0xff, clamp(light.saturations[i], 1, 100)];
  return [
    light.enabled ? 1 : 0,
    light.effect >= 1 && light.effect <= 7 ? light.effect : 1,
    ...hue(0), ...hue(1), ...hue(2),
    clamp(light.speed, 1, 20) + 80,
    clamp(light.brightness, 1, 255),
  ];
}

// ── Buttons ───────────────────────────────────────────────────────────────

/** OpenMouse's action labels as the vendor app writes them: action type, then its parameters. */
export const AM35_BUTTON_ACTIONS: ReadonlyArray<readonly [string, number, readonly number[]]> = [
  ["Left Click", 1, []],
  ["Right Click", 2, []],
  ["Middle Click", 3, []],
  ["Back", 5, []],
  ["Forward", 4, []],
  ["Scroll Up", 12, []],
  ["Scroll Down", 13, []],
  ["DPI Loop", 11, [3, 0, 0]],
  ["DPI +", 11, [0, 0, 0]],
  ["DPI -", 11, [1, 0, 0]],
  ["Volume Up", 6, [0xe9, 0, 0, 0]],
  ["Volume Down", 6, [0xea, 0, 0, 0]],
  ["Mute", 6, [0xe2, 0, 0, 0]],
  ["Play/Pause", 6, [0xcd, 0, 0, 0]],
  ["Disabled", 0, []],
];

export function am35EncodeButtonAction(keyId: number, label: string): number[] | null {
  const entry = AM35_BUTTON_ACTIONS.find(([l]) => l === label);
  return entry ? [keyId, entry[1], ...entry[2]] : null;
}

/** `[status, key, type, params]`. Keys, macros and rapid fire read as "Custom". */
export function am35DecodeButtonAction(payload: readonly number[]): { keyId: number; action: string } | null {
  if (payload.length < 3 || payload[0] !== 0) return null;
  const [, keyId, type] = payload;
  const params = payload.slice(3);
  const match = AM35_BUTTON_ACTIONS.find(([, t, p]) => {
    if (t !== type) return false;
    if (type === 11) return params[0] === p[0];
    if (type === 6) return le16(params, 0) === le16(p, 0);
    return true;
  });
  return { keyId, action: match?.[0] ?? "Custom" };
}

/** The .100R2 numbers its buttons 0xF0-0xF6 where the .97 uses 1-7; only the key commands carry them. */
export const AM30R2_KEY_OFFSET = 0xef;

// ── Models ────────────────────────────────────────────────────────────────

const AM35_BUTTONS = [
  { name: "Left", slot: 1 },
  { name: "Right", slot: 2 },
  { name: "Middle", slot: 3 },
  { name: "Forward", slot: 4 },
  { name: "Back", slot: 5 },
] as const;

/** From the vendor app: 8 stages of 50-30000 DPI in 50 DPI steps, 125 Hz to 8 kHz. It names no sensor. */
export const ANGRY_MIAO_INFINITY_97_MODEL: AngryMiaoModel = {
  brand: ANGRY_MIAO_BRAND,
  model: "Infinity .97",
  maxPollingHz: 8000,
  minDpi: 50,
  maxDpi: 30000,
  dpiStep: 50,
  maxDpiStages: 8,
  buttons: [...AM35_BUTTONS, { name: "Scroll Up", slot: 6 }, { name: "Scroll Down", slot: 7 }],
  defaultButtonMappings: {
    Left: "Left Click",
    Right: "Right Click",
    Middle: "Middle Click",
    Forward: "Forward",
    Back: "Back",
    "Scroll Up": "Scroll Up",
    "Scroll Down": "Scroll Down",
  },
};

/** The vendor app names buttons 6 and 7 "custom key 1/2" here, and restores them to scroll up and down. */
export const ANGRY_MIAO_INFINITY_100R2_MODEL: AngryMiaoModel = {
  ...ANGRY_MIAO_INFINITY_97_MODEL,
  model: "Infinity .100R2",
  buttons: [...AM35_BUTTONS, { name: "Custom 1", slot: 6 }, { name: "Custom 2", slot: 7 }],
  defaultButtonMappings: {
    Left: "Left Click",
    Right: "Right Click",
    Middle: "Middle Click",
    Forward: "Forward",
    Back: "Back",
    "Custom 1": "Scroll Up",
    "Custom 2": "Scroll Down",
  },
};

function rgb(color: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(color);
  if (!match) throw new Error(`Invalid colour: ${color}.`);
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function hex(bytes: readonly number[]): string {
  return `#${bytes.map((b) => (b ?? 0).toString(16).padStart(2, "0")).join("")}`;
}
