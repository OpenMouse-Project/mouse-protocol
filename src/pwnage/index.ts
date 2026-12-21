export const PWNAGE_VENDOR_ID = 0x3662;

export const PWNAGE_REPORT_ID = 0;
export const PWNAGE_NOTIFICATION_REPORT_ID = 4;
export const PWNAGE_PACKET_LENGTH = 64;

export const PWNAGE_STATUS_OK = 0xa1;
export const PWNAGE_STATUS_ASLEEP = 0x02;

export const PWNAGE_PROFILE = 1;
export const PWNAGE_MAX_STAGES = 6;
export const PWNAGE_DPI_MIN = 50;
export const PWNAGE_DPI_MAX = 30_000;
export const PWNAGE_DPI_STEP = 50;
export const PWNAGE_DEBOUNCE_MAX_MS = 30;
export const PWNAGE_SLEEP_MIN_S = 30;
export const PWNAGE_SLEEP_MAX_S = 600;

export interface PwnageProduct {
  model: string;
  wireless: boolean;
  verified: boolean;
}

/**
 * Pwnage XVI-protocol mice from Pwnage Web Hub (`pwnage.com/pages/drivers-hub`,
 * `hub-3.5.4.min.js`, `rust_app_bg.wasm` `stormbreaker_1_*`).
 * All entries stay `verified: false` until exercised against live hardware.
 */
export const PWNAGE_PRODUCTS: ReadonlyMap<number, PwnageProduct> = new Map([
  [0x2001, { model: "StormBreaker V2", wireless: false, verified: false }],
  [0x2002, { model: "StormBreaker V2", wireless: true, verified: false }],
  [0x2003, { model: "StormBreaker Max CF", wireless: false, verified: false }],
  [0x2004, { model: "StormBreaker Max CF", wireless: true, verified: false }],
  [0x2005, { model: "Trinity CF", wireless: false, verified: false }],
  [0x2006, { model: "Trinity CF", wireless: true, verified: false }],
]);

export const PWNAGE_PRODUCT_IDS: readonly number[] = [...PWNAGE_PRODUCTS.keys()];

export const PWNAGE_POLLING_CODES: ReadonlyMap<number, number> = new Map([
  [125, 0x08],
  [250, 0x04],
  [500, 0x02],
  [1000, 0x01],
  [2000, 0x20],
  [4000, 0x40],
  [8000, 0x80],
]);

export const PWNAGE_POLLING_RATES: readonly number[] = [...PWNAGE_POLLING_CODES.keys()];

export const PWNAGE_LOD_LEVELS = ["Low", "Medium", "High"] as const;
export type PwnageLodLevel = (typeof PWNAGE_LOD_LEVELS)[number];

export const PWNAGE_SLEEP_OPTIONS: readonly number[] = [30, 60, 120, 180, 300, 600];

export const PwnageCommand = {
  getFirmware: 0x01,
  setSleep: 0x07,
  setDebounce: 0x08,
  getBattery: 0x83,
  getSleep: 0x87,
  getDebounce: 0x88,

  setPolling: 0x00,
  setDpiStages: 0x01,
  setActiveDpi: 0x02,
  setAngleSnap: 0x04,
  setLod: 0x08,
  setMotionSync: 0x09,
  setRippleControl: 0x0a,

  getPolling: 0x80,
  getDpiStages: 0x81,
  getActiveDpi: 0x82,
  getAngleSnap: 0x84,
  getLod: 0x88,
  getMotionSync: 0x89,
  getRippleControl: 0x8a,
} as const;

/**
 * Builds a 64-byte Pwnage XVI feature report:
 * `[0x00, 0x00, 0x02, length, commandClass, command, ...payload]`
 */
export function pwnageFrame(
  length: number,
  commandClass: number,
  command: number,
  payload: readonly number[] = [],
): Uint8Array<ArrayBuffer> {
  const packet = new Uint8Array(PWNAGE_PACKET_LENGTH);
  packet.set([0x02, length, commandClass, command, ...payload], 2);
  return packet;
}

/** Drops an optional leading report-id 0x00 byte so reply[0] is status (0xa1). */
export function pwnageNormalizeReply(reply: Uint8Array): Uint8Array {
  return reply.length > PWNAGE_PACKET_LENGTH || reply[0] === PWNAGE_REPORT_ID
    ? reply.subarray(1)
    : reply;
}

export function pwnageGetFirmwareRequest(): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x06, 0x00, PwnageCommand.getFirmware);
}

export function pwnageGetBatteryRequest(): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x00, PwnageCommand.getBattery);
}

export function pwnageGetPollingRequest(profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x01, PwnageCommand.getPolling, [profile]);
}

export function pwnageSetPollingRequest(rateHz: number, profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  const code = PWNAGE_POLLING_CODES.get(rateHz);
  if (code === undefined) throw new Error(`Unsupported Pwnage polling rate: ${rateHz} Hz.`);
  return pwnageFrame(0x02, 0x01, PwnageCommand.setPolling, [profile, code]);
}

export function pwnageGetDpiStagesRequest(profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x01, PwnageCommand.getDpiStages, [profile]);
}

export function pwnageSetDpiStagesRequest(
  stages: ReadonlyArray<readonly [number, number]>,
  profile = PWNAGE_PROFILE,
): Uint8Array<ArrayBuffer> {
  const bytes = stages.flatMap(([x, y]) => [(x >> 8) & 0xff, x & 0xff, (y >> 8) & 0xff, y & 0xff]);
  return pwnageFrame(0x02 + stages.length * 4, 0x01, PwnageCommand.setDpiStages, [profile, stages.length, ...bytes]);
}

export function pwnageGetActiveDpiRequest(profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x01, PwnageCommand.getActiveDpi, [profile]);
}

export function pwnageSetActiveDpiRequest(stageZeroBased: number, profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x01, PwnageCommand.setActiveDpi, [profile, stageZeroBased + 1]);
}

export function pwnageGetLodRequest(profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x01, PwnageCommand.getLod, [profile]);
}

export function pwnageSetLodRequest(level: PwnageLodLevel, profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  const code = PWNAGE_LOD_LEVELS.indexOf(level);
  if (code < 0) throw new Error(`Unsupported Pwnage LOD level: ${level}.`);
  return pwnageFrame(0x02, 0x01, PwnageCommand.setLod, [profile, code]);
}

export function pwnageGetSleepRequest(profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x03, 0x00, PwnageCommand.getSleep, [profile]);
}

export function pwnageSetSleepRequest(seconds: number, profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x03, 0x00, PwnageCommand.setSleep, [profile, (seconds >> 8) & 0xff, seconds & 0xff]);
}

export function pwnageGetDebounceRequest(profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x00, PwnageCommand.getDebounce, [profile]);
}

export function pwnageSetDebounceRequest(ms: number, profile = PWNAGE_PROFILE): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x03, 0x00, PwnageCommand.setDebounce, [profile, ms & 0xff]);
}

export function pwnageGetFlagRequest(
  command:
    | typeof PwnageCommand.getAngleSnap
    | typeof PwnageCommand.getMotionSync
    | typeof PwnageCommand.getRippleControl,
  profile = PWNAGE_PROFILE,
): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x01, command, [profile]);
}

export function pwnageSetFlagRequest(
  command:
    | typeof PwnageCommand.setAngleSnap
    | typeof PwnageCommand.setMotionSync
    | typeof PwnageCommand.setRippleControl,
  enabled: boolean,
  profile = PWNAGE_PROFILE,
): Uint8Array<ArrayBuffer> {
  return pwnageFrame(0x02, 0x01, command, [profile, enabled ? 1 : 0]);
}

export function pwnageDecodeBattery(reply: Uint8Array): { charging: boolean; percent: number | null } {
  const charging = reply[6] === 1;
  const raw = reply[7] ?? 0xff;
  return { charging, percent: raw <= 100 ? raw : null };
}

export function pwnageDecodePollingRate(reply: Uint8Array): number {
  let code = reply[7] ?? 0x01;
  if (code === 0x10) code = 0x01;
  return [...PWNAGE_POLLING_CODES].find(([, value]) => value === code)?.[0] ?? 1000;
}

export function pwnageDecodeLod(reply: Uint8Array): PwnageLodLevel | null {
  const code = reply[7];
  if (code === 0 || code === 1 || code === 2) return PWNAGE_LOD_LEVELS[code]!;
  return null;
}

export function pwnageDecodeSleep(reply: Uint8Array): number | null {
  const seconds = ((reply[7] ?? 0) << 8) | (reply[8] ?? 0);
  if (seconds === 0 || seconds === 0xff00 || seconds === 0xffff) return null;
  return seconds;
}

export function pwnageDecodeDpiStages(reply: Uint8Array): Array<[number, number]> {
  const count = Math.min(reply[7] ?? 0, PWNAGE_MAX_STAGES);
  const word = (idx: number) => ((reply[idx] ?? 0) << 8) | (reply[idx + 1] ?? 0);
  return Array.from({ length: count }, (_, i): [number, number] => [word(8 + i * 4), word(10 + i * 4)]);
}
