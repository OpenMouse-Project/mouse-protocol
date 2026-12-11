/**
 * ROCCAT Kone Pro Air (`1e7d:2c8e` through the Stellar Wireless dongle,
 * `1e7d:2c92` over the USB cable): the settings protocol.
 *
 * Transport: the vendor collection (usage page 0xFF00 on the dongle's
 * interface 2, 0xFF13 on the cable's interface 1, usage 0x0001) carries
 * unnumbered 64-byte output reports, sent with `sendReport(0, payload64)`. The
 * mouse answers on the same interface's input stream. Other reports can arrive
 * in between, so answers are matched by their first two bytes.
 *
 * Frame layout: `<op> <command> <payload length> <block or 00> <payload…>`,
 * op `90` = read, `10` = write. Writes are answered with a status frame
 * `<op> <command> 03 00 ec <status> [code]`: `ac` = accepted, `fa <code>` =
 * refused (`0d` while the mouse sleeps). Reads answer with the data, or with a
 * status frame on error.
 *
 * Settings live in five onboard profiles. `10 13 01 00 <p>` selects the profile
 * the following reads return; `90 00 04 00 18 25 51 32` reads device info plus
 * block 0 (sensor and DPI), `90 01` block 1 (lighting), `90 11` the profile
 * table. A write sends the profile's table entry (`10 11`), then block 0
 * (`10 50 14 00 …`; its byte 0 names the profile every following block write
 * goes to), then any other changed block (`10 50 0b 01 …` for lighting). Writes
 * are stored at once; there is no separate save or commit. See
 * `docs/roccat-kone-pro-air-testing.md` for the full map.
 */

export const ROCCAT_VENDOR_ID = 0x1e7d; // ROCCAT GmbH (now Turtle Beach)

export const ROCCAT_KONE_PRO_AIR_WIRELESS_PID = 0x2c8e; // Stellar Wireless dongle
export const ROCCAT_KONE_PRO_AIR_WIRED_PID = 0x2c92; // the mouse over its USB cable
export const ROCCAT_KONE_PRO_PID = 0x2c8f; // wired Kone Pro, same Swarm family

export const ROCCAT_PRODUCT_NAMES: ReadonlyMap<number, string> = new Map([
  [ROCCAT_KONE_PRO_AIR_WIRELESS_PID, "ROCCAT Kone Pro Air"],
  [ROCCAT_KONE_PRO_AIR_WIRED_PID, "ROCCAT Kone Pro Air (Wired)"],
]);

export const ROCCAT_PRODUCT_IDS: readonly number[] = [
  ROCCAT_KONE_PRO_AIR_WIRELESS_PID,
  ROCCAT_KONE_PRO_AIR_WIRED_PID,
];

/** Vendor collection on the dongle's interface 2. */
export const ROCCAT_CONFIG_USAGE_PAGE = 0xff00;
/** Vendor collection on the cable's interface 1. */
export const ROCCAT_WIRED_CONFIG_USAGE_PAGE = 0xff13;
export const ROCCAT_CONFIG_USAGE = 0x0001;

/** The usage page of the vendor collection for a product id. */
export function roccatConfigUsagePage(productId: number): number {
  return productId === ROCCAT_KONE_PRO_AIR_WIRED_PID ? ROCCAT_WIRED_CONFIG_USAGE_PAGE : ROCCAT_CONFIG_USAGE_PAGE;
}

/** Payload size of every config frame; unnumbered report id 0. */
export const ROCCAT_PACKET_LENGTH = 64;
export const ROCCAT_REPORT_ID = 0x00;

export const ROCCAT_OP = { read: 0x90, write: 0x10 } as const;

export const ROCCAT_COMMAND = {
  info: 0x00,
  lighting: 0x01,
  activateProfile: 0x03,
  battery: 0x0a,
  profileTable: 0x11,
  selectProfile: 0x13,
  writeBlock: 0x50,
} as const;

/** Settings blocks written with `10 50 <length> <block>`. */
export const ROCCAT_BLOCK = { sensor: 0x00, lighting: 0x01 } as const;

/** Payload the vendor software sends with the info read; without it the mouse answers with error `03`. */
export const ROCCAT_INFO_KEY: readonly number[] = [0x18, 0x25, 0x51, 0x32];

export const ROCCAT_PROFILE_COUNT = 5;
export const ROCCAT_PROFILE_ENTRY_LENGTH = 5;
export const ROCCAT_SENSOR_LENGTH = 20;
export const ROCCAT_LIGHTING_LENGTH = 11;

/** Error codes in `ec fa <code>` status frames. */
export const ROCCAT_ERROR = {
  /** Answer to the bare `90 00` sent once after opening. */
  sync: 0x03,
  /** The dongle answers for a mouse that sleeps or is switched off. */
  asleep: 0x0d,
} as const;

export const ROCCAT_POLLING_TABLE = [125, 250, 500, 1000] as const;
/** Polling byte of block 0: 1000 Hz is 0x00, 125 Hz 0x03. */
export const ROCCAT_HZ_TO_POLLING_CODE: ReadonlyMap<number, number> = new Map([
  [1000, 0x00],
  [500, 0x01],
  [250, 0x02],
  [125, 0x03],
]);

/** DPI is stored per stage as a little-endian u16 in steps of 50; 0 = stage off. */
export const ROCCAT_DPI_MIN = 50;
export const ROCCAT_DPI_MAX = 19000;
export const ROCCAT_DPI_STEP = 50;
export const ROCCAT_DPI_STAGE_COUNT = 5;

/** Lift-off byte of block 0. `calibrated` is set by the lift-off calibration. */
export const ROCCAT_LOD = {
  low: 0x06,
  high: 0x07,
  calibrated: 0x08,
} as const;

export const ROCCAT_DEBOUNCE_MAX_MS = 10;

/** Effect byte of block 1. */
export const ROCCAT_EFFECT = {
  off: 0x00,
  static: 0x01,
  breathing: 0x02,
  heartbeat: 0x05,
  wave: 0x06,
  blinking: 0x08,
  aimo: 0x09,
  battery: 0x0a,
} as const;

export const ROCCAT_BRIGHTNESS_MAX = 100;
export const ROCCAT_SPEED_MIN = 1;
export const ROCCAT_SPEED_MAX = 11;

/** Byte offsets in block 0 (sensor and DPI). */
const SENSOR = {
  profile: 0,
  polling: 1,
  angleSnapping: 2,
  activeStage: 3,
  stages: 4,
  liftOff: 14,
  autoFlags: 15,
  /** Unknown; reads have shown bit 7 set, the vendor software writes it cleared. */
  flags: 16,
  debounce: 19,
} as const;

/** Byte offsets in block 1 (lighting). */
const LIGHTING = {
  effect: 0,
  brightness: 3,
  speed: 4,
  left: 5,
  right: 8,
} as const;

/** Offsets in the `90 00` info answer. */
const INFO = {
  length: 0x26,
  mouseFirmware: 5,
  sensor: 10,
  dongleFirmware: 30,
  debounce: 41,
  /** Payload length of the dongle's answer for a mouse that does not answer. */
  asleepLength: 0x39,
} as const;

const PAYLOAD_OFFSET = 4;
const STATUS_LENGTH = 0x03;
const STATUS_MARKER = 0xec;
const STATUS_ACCEPTED = 0xac;
const STATUS_REFUSED = 0xfa;

const BATTERY = { length: 0x04, cablePower: 4, charging: 6, percent: 10 } as const;

function frame(bytes: readonly number[]): Uint8Array<ArrayBuffer> {
  const view = new Uint8Array(ROCCAT_PACKET_LENGTH);
  view.set(bytes);
  return view;
}

function request(op: number, command: number, block: number, payload: ArrayLike<number>): Uint8Array<ArrayBuffer> {
  const view = frame([op, command, payload.length, block]);
  view.set(Array.from(payload), PAYLOAD_OFFSET);
  return view;
}

function assertProfile(profile: number): void {
  if (!Number.isInteger(profile) || profile < 1 || profile > ROCCAT_PROFILE_COUNT) {
    throw new RangeError(`ROCCAT: profile ${profile} is not 1-${ROCCAT_PROFILE_COUNT}`);
  }
}

/** The bare `90 00` sent once after opening; the mouse answers `90 00 03 00 ec fa 03`, which syncs the stream. */
export function roccatEncodeSync(): Uint8Array<ArrayBuffer> {
  return frame([ROCCAT_OP.read, ROCCAT_COMMAND.info]);
}

/** Device info plus block 0 of the selected profile. */
export function roccatEncodeInfoQuery(): Uint8Array<ArrayBuffer> {
  return request(ROCCAT_OP.read, ROCCAT_COMMAND.info, 0, ROCCAT_INFO_KEY);
}

/** Block 1 (saved lighting) of the selected profile. */
export function roccatEncodeLightingQuery(): Uint8Array<ArrayBuffer> {
  return frame([ROCCAT_OP.read, ROCCAT_COMMAND.lighting]);
}

/** The profile table: five entries of five bytes. */
export function roccatEncodeProfileTableQuery(): Uint8Array<ArrayBuffer> {
  return frame([ROCCAT_OP.read, ROCCAT_COMMAND.profileTable]);
}

/** Battery and power state, `90 0a`. */
export function roccatEncodeStatus(): Uint8Array<ArrayBuffer> {
  return frame([ROCCAT_OP.read, ROCCAT_COMMAND.battery]);
}

/** Selects the profile (1-5) the following reads return. */
export function roccatEncodeSelectProfile(profile: number): Uint8Array<ArrayBuffer> {
  assertProfile(profile);
  return request(ROCCAT_OP.write, ROCCAT_COMMAND.selectProfile, 0, [profile]);
}

/** Makes profile `profile` (1-5) the one the mouse uses. */
export function roccatEncodeActivateProfile(profile: number): Uint8Array<ArrayBuffer> {
  assertProfile(profile);
  return request(ROCCAT_OP.write, ROCCAT_COMMAND.activateProfile, 0, [profile]);
}

/** Writes entry `profile` of the profile table, as the vendor software does before the blocks of a profile. */
export function roccatEncodeProfileEntryWrite(profile: number, entry: Uint8Array): Uint8Array<ArrayBuffer> {
  assertProfile(profile);
  if (entry.length !== ROCCAT_PROFILE_ENTRY_LENGTH) {
    throw new RangeError(`ROCCAT: a profile table entry is ${ROCCAT_PROFILE_ENTRY_LENGTH} bytes, got ${entry.length}`);
  }
  return request(ROCCAT_OP.write, ROCCAT_COMMAND.profileTable, 0, [profile, ...entry]);
}

/** Block 0 as it is written: bit 7 of byte 16 cleared, as the vendor software writes it. */
export function roccatSensorWriteBytes(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  if (raw.length !== ROCCAT_SENSOR_LENGTH) {
    throw new RangeError(`ROCCAT: block 0 is ${ROCCAT_SENSOR_LENGTH} bytes, got ${raw.length}`);
  }
  const bytes = new Uint8Array(raw);
  bytes[SENSOR.flags] = bytes[SENSOR.flags]! & 0x7f;
  return bytes;
}

/** Writes block 0. Its byte 0 names the profile this and the following block writes go to. */
export function roccatEncodeSensorWrite(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  return request(ROCCAT_OP.write, ROCCAT_COMMAND.writeBlock, ROCCAT_BLOCK.sensor, roccatSensorWriteBytes(raw));
}

/** Writes block 1 (saved lighting) of the profile named by the last block 0 write. */
export function roccatEncodeLightingWrite(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  if (raw.length !== ROCCAT_LIGHTING_LENGTH) {
    throw new RangeError(`ROCCAT: block 1 is ${ROCCAT_LIGHTING_LENGTH} bytes, got ${raw.length}`);
  }
  return request(ROCCAT_OP.write, ROCCAT_COMMAND.writeBlock, ROCCAT_BLOCK.lighting, raw);
}

/** True when `reply` answers `request`: the same op and command bytes. */
export function roccatIsReplyTo(request: Uint8Array, reply: Uint8Array): boolean {
  return reply.length >= 2 && reply[0] === request[0] && reply[1] === request[1];
}

export type RoccatStatus = { accepted: true } | { accepted: false; code: number };

/** The outcome of a status frame `<op> <cmd> 03 00 ec <ac | fa code>`, or null for any other frame. */
export function roccatDecodeStatus(reply: Uint8Array): RoccatStatus | null {
  if (reply.length < 7 || reply[2] !== STATUS_LENGTH || reply[3] !== 0 || reply[4] !== STATUS_MARKER) return null;
  if (reply[5] === STATUS_ACCEPTED) return { accepted: true };
  if (reply[5] === STATUS_REFUSED) return { accepted: false, code: reply[6]! };
  return null;
}

function isDataReply(reply: Uint8Array, command: number, length: number): boolean {
  return reply.length >= PAYLOAD_OFFSET + length
    && reply[0] === ROCCAT_OP.read
    && reply[1] === command
    && reply[2] === length
    && reply[3] === 0;
}

/** Block 0, decoded. `raw` keeps every byte for writing back. */
export interface RoccatSensor {
  readonly raw: Uint8Array<ArrayBuffer>;
  /** The profile (1-5) the block belongs to. */
  readonly profile: number;
  /** Null for a polling byte this codec does not know. */
  readonly pollingRateHz: number | null;
  readonly angleSnapping: boolean;
  /** 0-based index of the stage in use. */
  readonly activeStage: number;
  /** DPI of each of the five stages; null for a stage that is switched off. */
  readonly stages: readonly (number | null)[];
  /** Raw lift-off byte, see `ROCCAT_LOD`. */
  readonly liftOff: number;
  readonly debounceMs: number;
}

/** Decodes the 20 bytes of block 0. */
export function roccatDecodeSensor(raw: Uint8Array): RoccatSensor {
  if (raw.length !== ROCCAT_SENSOR_LENGTH) {
    throw new RangeError(`ROCCAT: block 0 is ${ROCCAT_SENSOR_LENGTH} bytes, got ${raw.length}`);
  }
  const bytes = new Uint8Array(raw);
  const pollingCode = bytes[SENSOR.polling]!;
  const pollingRateHz = [...ROCCAT_HZ_TO_POLLING_CODE].find(([, code]) => code === pollingCode)?.[0] ?? null;
  const stages: (number | null)[] = [];
  for (let stage = 0; stage < ROCCAT_DPI_STAGE_COUNT; stage += 1) {
    const offset = SENSOR.stages + stage * 2;
    const units = bytes[offset]! | (bytes[offset + 1]! << 8);
    stages.push(units === 0 ? null : units * ROCCAT_DPI_STEP);
  }
  return {
    raw: bytes,
    profile: bytes[SENSOR.profile]!,
    pollingRateHz,
    angleSnapping: bytes[SENSOR.angleSnapping] === 0x01,
    activeStage: bytes[SENSOR.activeStage]!,
    stages,
    liftOff: bytes[SENSOR.liftOff]!,
    debounceMs: bytes[SENSOR.debounce]!,
  };
}

/** Changes to block 0. Anything left out keeps the byte it was read with. */
export interface RoccatSensorPatch {
  pollingRateHz?: number;
  angleSnapping?: boolean;
  activeStage?: number;
  /** All five stages: a DPI, or null to switch the stage off. */
  stages?: readonly (number | null)[];
  liftOff?: number;
  debounceMs?: number;
}

/** Throws a RangeError unless `dpi` is a DPI the mouse stores. */
export function roccatValidateDpi(dpi: number): void {
  if (!Number.isInteger(dpi) || dpi < ROCCAT_DPI_MIN || dpi > ROCCAT_DPI_MAX || dpi % ROCCAT_DPI_STEP !== 0) {
    throw new RangeError(`ROCCAT: ${dpi} DPI is not ${ROCCAT_DPI_MIN}-${ROCCAT_DPI_MAX} in steps of ${ROCCAT_DPI_STEP}`);
  }
}

/**
 * Block 0 with `patch` applied; unknown bytes are kept. Every value is
 * checked first, so an invalid patch throws before anything is built. A
 * stage that is switched off loses its AUTO flag, as in the vendor software;
 * the stage in use cannot be switched off.
 */
export function roccatPatchSensor(sensor: RoccatSensor, patch: RoccatSensorPatch): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(sensor.raw);
  if (patch.pollingRateHz !== undefined) {
    const code = ROCCAT_HZ_TO_POLLING_CODE.get(patch.pollingRateHz);
    if (code === undefined) throw new RangeError(`ROCCAT: ${patch.pollingRateHz} Hz is not a polling rate of this mouse`);
    bytes[SENSOR.polling] = code;
  }
  if (patch.angleSnapping !== undefined) bytes[SENSOR.angleSnapping] = patch.angleSnapping ? 0x01 : 0x00;
  // Stages are checked only when the patch touches them, so a profile stored
  // in an odd state still takes unrelated writes (debounce goes to every profile).
  if (patch.stages !== undefined || patch.activeStage !== undefined) {
    const stages = patch.stages ?? sensor.stages;
    if (stages.length !== ROCCAT_DPI_STAGE_COUNT) {
      throw new RangeError(`ROCCAT: the mouse has ${ROCCAT_DPI_STAGE_COUNT} DPI stages, got ${stages.length}`);
    }
    stages.forEach((dpi, stage) => {
      if (dpi !== null && dpi !== sensor.stages[stage]) roccatValidateDpi(dpi);
    });
    const activeStage = patch.activeStage ?? sensor.activeStage;
    if (!Number.isInteger(activeStage) || activeStage < 0 || activeStage >= ROCCAT_DPI_STAGE_COUNT) {
      throw new RangeError(`ROCCAT: stage ${activeStage} is not 0-${ROCCAT_DPI_STAGE_COUNT - 1}`);
    }
    if (stages[activeStage] === null) throw new RangeError(`ROCCAT: stage ${activeStage + 1} is switched off and cannot be the stage in use`);
    if (patch.stages !== undefined) {
      stages.forEach((dpi, stage) => {
        const units = dpi === null ? 0 : dpi / ROCCAT_DPI_STEP;
        bytes[SENSOR.stages + stage * 2] = units & 0xff;
        bytes[SENSOR.stages + stage * 2 + 1] = units >> 8;
        if (dpi === null) bytes[SENSOR.autoFlags] = bytes[SENSOR.autoFlags]! & ~(1 << stage);
      });
    }
    bytes[SENSOR.activeStage] = activeStage;
  }
  if (patch.liftOff !== undefined) {
    if (!Object.values(ROCCAT_LOD).includes(patch.liftOff as never)) {
      throw new RangeError(`ROCCAT: 0x${patch.liftOff.toString(16)} is not a lift-off setting`);
    }
    bytes[SENSOR.liftOff] = patch.liftOff;
  }
  if (patch.debounceMs !== undefined) {
    if (!Number.isInteger(patch.debounceMs) || patch.debounceMs < 0 || patch.debounceMs > ROCCAT_DEBOUNCE_MAX_MS) {
      throw new RangeError(`ROCCAT: a debounce time of ${patch.debounceMs} ms is not 0-${ROCCAT_DEBOUNCE_MAX_MS}`);
    }
    bytes[SENSOR.debounce] = patch.debounceMs;
  }
  return bytes;
}

/** Device info from the `90 00` answer, with block 0 of the selected profile. */
export interface RoccatInfo {
  /** Mouse firmware, e.g. "4.32". */
  readonly mouseFirmware: string;
  /** Dongle firmware, or null over the cable. */
  readonly dongleFirmware: string | null;
  readonly sensor: RoccatSensor;
}

function firmware(major: number, minor: number): string {
  return `${major}.${String(minor).padStart(2, "0")}`;
}

/** Decodes the info answer, or returns null for any other frame (including the asleep answer). */
export function roccatDecodeInfo(reply: Uint8Array): RoccatInfo | null {
  if (!isDataReply(reply, ROCCAT_COMMAND.info, INFO.length) || reply.length <= INFO.debounce) return null;
  // Block 0 bytes 0-18 sit at 10-28; byte 19 (debounce) only at 41.
  const raw = new Uint8Array(ROCCAT_SENSOR_LENGTH);
  raw.set(reply.subarray(INFO.sensor, INFO.sensor + ROCCAT_SENSOR_LENGTH - 1));
  raw[SENSOR.debounce] = reply[INFO.debounce]!;
  const dongleMajor = reply[INFO.dongleFirmware]!;
  const dongleMinor = reply[INFO.dongleFirmware + 1]!;
  return {
    mouseFirmware: firmware(reply[INFO.mouseFirmware]!, reply[INFO.mouseFirmware + 1]!),
    dongleFirmware: dongleMajor === 0 && dongleMinor === 0 ? null : firmware(dongleMajor, dongleMinor),
    sensor: roccatDecodeSensor(raw),
  };
}

/** True for the dongle's info answer while the mouse sleeps: `90 00 39 00` and zeros. */
export function roccatIsAsleepInfo(reply: Uint8Array): boolean {
  return reply.length >= 4
    && reply[0] === ROCCAT_OP.read
    && reply[1] === ROCCAT_COMMAND.info
    && reply[2] === INFO.asleepLength
    && reply[3] === 0;
}

/** Block 1, decoded. `raw` keeps every byte for writing back. */
export interface RoccatLighting {
  readonly raw: Uint8Array<ArrayBuffer>;
  /** Effect byte, see `ROCCAT_EFFECT`. */
  readonly effect: number;
  readonly brightness: number;
  readonly speed: number;
  /** Left and right zone colours as `#rrggbb`. */
  readonly left: string;
  readonly right: string;
}

function hexColour(bytes: Uint8Array, offset: number): string {
  return `#${Array.from(bytes.subarray(offset, offset + 3), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** Decodes the 11 bytes of block 1. */
export function roccatDecodeLightingBlock(raw: Uint8Array): RoccatLighting {
  if (raw.length !== ROCCAT_LIGHTING_LENGTH) {
    throw new RangeError(`ROCCAT: block 1 is ${ROCCAT_LIGHTING_LENGTH} bytes, got ${raw.length}`);
  }
  const bytes = new Uint8Array(raw);
  return {
    raw: bytes,
    effect: bytes[LIGHTING.effect]!,
    brightness: bytes[LIGHTING.brightness]!,
    speed: bytes[LIGHTING.speed]!,
    left: hexColour(bytes, LIGHTING.left),
    right: hexColour(bytes, LIGHTING.right),
  };
}

/** Decodes the `90 01` answer, or returns null for any other frame. */
export function roccatDecodeLighting(reply: Uint8Array): RoccatLighting | null {
  if (!isDataReply(reply, ROCCAT_COMMAND.lighting, ROCCAT_LIGHTING_LENGTH)) return null;
  return roccatDecodeLightingBlock(reply.subarray(PAYLOAD_OFFSET, PAYLOAD_OFFSET + ROCCAT_LIGHTING_LENGTH));
}

/** Changes to block 1. Anything left out keeps the byte it was read with; the colour intensities are always kept. */
export interface RoccatLightingPatch {
  effect?: number;
  brightness?: number;
  speed?: number;
  /** `#rrggbb` */
  left?: string;
  right?: string;
}

function parseColour(colour: string): number[] {
  const match = /^#?([0-9a-f]{6})$/i.exec(colour.trim());
  if (!match) throw new RangeError(`ROCCAT: "${colour}" is not a #rrggbb colour`);
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Block 1 with `patch` applied; every value is checked before anything is built. */
export function roccatPatchLighting(lighting: RoccatLighting, patch: RoccatLightingPatch): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(lighting.raw);
  if (patch.effect !== undefined) {
    if (!Object.values(ROCCAT_EFFECT).includes(patch.effect as never)) {
      throw new RangeError(`ROCCAT: 0x${patch.effect.toString(16)} is not a lighting effect`);
    }
    bytes[LIGHTING.effect] = patch.effect;
  }
  if (patch.brightness !== undefined) {
    if (!Number.isInteger(patch.brightness) || patch.brightness < 0 || patch.brightness > ROCCAT_BRIGHTNESS_MAX) {
      throw new RangeError(`ROCCAT: brightness ${patch.brightness} is not 0-${ROCCAT_BRIGHTNESS_MAX}`);
    }
    bytes[LIGHTING.brightness] = patch.brightness;
  }
  if (patch.speed !== undefined) {
    if (!Number.isInteger(patch.speed) || patch.speed < ROCCAT_SPEED_MIN || patch.speed > ROCCAT_SPEED_MAX) {
      throw new RangeError(`ROCCAT: speed ${patch.speed} is not ${ROCCAT_SPEED_MIN}-${ROCCAT_SPEED_MAX}`);
    }
    bytes[LIGHTING.speed] = patch.speed;
  }
  if (patch.left !== undefined) bytes.set(parseColour(patch.left), LIGHTING.left);
  if (patch.right !== undefined) bytes.set(parseColour(patch.right), LIGHTING.right);
  return bytes;
}

/**
 * Whether the block read back holds the lighting that was written. With AIMO
 * the mouse reports the colours it currently shows, and for the battery
 * indication it sets colours, brightness and speed to the battery level
 * itself: for these two only the effect is compared.
 */
export function roccatLightingMatchesStored(written: Uint8Array, stored: Uint8Array): boolean {
  const effect = written[LIGHTING.effect];
  if (effect === ROCCAT_EFFECT.aimo || effect === ROCCAT_EFFECT.battery) return stored[LIGHTING.effect] === effect;
  return written.length === stored.length && written.every((byte, index) => byte === stored[index]);
}

/** Decodes the `90 11` answer into its five entries, or returns null for any other frame. */
export function roccatDecodeProfileTable(reply: Uint8Array): Uint8Array<ArrayBuffer>[] | null {
  const length = ROCCAT_PROFILE_ENTRY_LENGTH * ROCCAT_PROFILE_COUNT;
  if (!isDataReply(reply, ROCCAT_COMMAND.profileTable, length)) return null;
  const entries: Uint8Array<ArrayBuffer>[] = [];
  for (let index = 0; index < ROCCAT_PROFILE_COUNT; index += 1) {
    const start = PAYLOAD_OFFSET + index * ROCCAT_PROFILE_ENTRY_LENGTH;
    entries.push(new Uint8Array(reply.subarray(start, start + ROCCAT_PROFILE_ENTRY_LENGTH)));
  }
  return entries;
}

/** A profile slot is in use when byte 0 of its table entry is set. */
export function roccatProfileInUse(entry: Uint8Array): boolean {
  return entry[0] !== 0;
}

export interface RoccatBattery {
  /** Percent, or null for a value above 100. */
  readonly percent: number | null;
  /** Powered over the USB cable. */
  readonly cablePower: boolean;
  readonly charging: boolean;
}

/** Decodes the `90 0a` answer, or returns null for any other frame (an asleep mouse answers with an error). */
export function roccatDecodeBattery(reply: Uint8Array): RoccatBattery | null {
  if (!isDataReply(reply, ROCCAT_COMMAND.battery, BATTERY.length) || reply.length <= BATTERY.percent) return null;
  const percent = reply[BATTERY.percent]!;
  return {
    percent: percent <= 100 ? percent : null,
    cablePower: reply[BATTERY.cablePower] === 0x01,
    charging: reply[BATTERY.charging] === 0x01,
  };
}

/** True for any `90 0a` frame, data or error. */
export function roccatIsStatusReply(reply: Uint8Array): boolean {
  return reply.length >= 2 && reply[0] === ROCCAT_OP.read && reply[1] === ROCCAT_COMMAND.battery;
}

export * from "./kone-xp.ts";
