/**
 * Pure encoding rules for the original wired Glorious Model I (USB `22d4:1503`).
 *
 * The Model I does not speak the "classic" Glorious protocol in
 * ../glorious-classic/ (one unnumbered 64-byte report). Its configuration
 * collection (usage page 0xff01, usage 0x02, interface 1) declares two
 * numbered feature reports:
 *
 * - `0xA1`, 64 bytes with the report id: commands and their short replies;
 * - `0xA0`, 1041 bytes with the report id: whole-profile replies and the
 *   combined performance write.
 *
 * A command is `A1 <group> <operation> 00 00 <profile> <value> ...`. After each
 * SET_REPORT the host reads the answer back with GET_REPORT; byte [1] of the
 * answer is a status (1 done, 3 and 4 still busy). The firmware puts `0xA0` in
 * byte [0] of every answer, including answers read through report `0xA1`.
 *
 * Offsets below are buffer indexes with the report id at [0].
 *
 * Evidence: the vendor's `model_i_dll.dll` (SHA-256 1f30b8e7...9c9562d) whose
 * exported encoders (Set_performance_settings, Update_lighting_settings,
 * Set_current_profile_id) were executed offline and compared byte for byte
 * with these encoders; Glorious CORE's own Model I handler (ModelISeries.js),
 * which sends polling rate, debounce, lift-off distance and the DPI table
 * together through Set_performance_settings and offers no angle snapping; and
 * before/after reads of a physical Model I.
 *
 * The DLL also exports one-setting commands (`A1 0D 01..04`). A physical
 * Model I acknowledges them but its stored profile does not change, and CORE
 * never sends them, so they are deliberately not offered here.
 *
 * The stored-profile layout is the compact one the captures show; it is NOT
 * the DLL's legacy full-profile layout, whose offsets differ. Unknown bytes
 * are preserved and checked, never written with guessed values.
 */

export const GLORIOUS_MODEL_I_VENDOR_ID = 0x22d4;
export const GLORIOUS_MODEL_I_PRODUCT_ID = 0x1503;
export const GLORIOUS_MODEL_I_USAGE_PAGE = 0xff01;
export const GLORIOUS_MODEL_I_USAGE = 0x02;

export const GLORIOUS_MODEL_I_COMMAND_REPORT_ID = 0xa1;
/** Command report length, report id included. */
export const GLORIOUS_MODEL_I_COMMAND_LENGTH = 64;
export const GLORIOUS_MODEL_I_BULK_REPORT_ID = 0xa0;
/** Profile / combined-performance report length, report id included. */
export const GLORIOUS_MODEL_I_BULK_LENGTH = 1041;

export const GLORIOUS_MODEL_I_STATUS_OK = 0x01;
/** Vendor-defined "still working" answers; the host polls again, never resends. */
export const GLORIOUS_MODEL_I_STATUS_BUSY: readonly number[] = [0x03, 0x04];

export const GLORIOUS_MODEL_I_PROFILE_COUNT = 3;
export const GLORIOUS_MODEL_I_MAX_DPI_STAGES = 6;
/** Range the stored-profile decoder accepts for a DPI value. */
export const GLORIOUS_MODEL_I_DPI_STORED_MIN = 50;
/** Glorious CORE's Model I range (DPIMin / DPIMax in its device table). */
export const GLORIOUS_MODEL_I_DPI_MIN = 100;
export const GLORIOUS_MODEL_I_DPI_MAX = 19000;
export const GLORIOUS_MODEL_I_DPI_STEP = 50;

/** Polling rate in Hz -> stored interval byte. */
export const GLORIOUS_MODEL_I_POLLING_RATES: ReadonlyArray<readonly [hertz: number, wire: number]> = [
  [125, 8],
  [250, 4],
  [500, 2],
  [1000, 1],
];
/** Even values 0-16 ms. */
export const GLORIOUS_MODEL_I_DEBOUNCE_MS: readonly number[] = [0, 2, 4, 6, 8, 10, 12, 14, 16];
/** Lift-off distance in millimetres; stored as mm - 1. */
export const GLORIOUS_MODEL_I_LOD_MM: readonly number[] = [1, 2];

const GROUP_PROFILE = 0x0b;
const GROUP_LIGHTING = 0x0c;
const GROUP_PERFORMANCE = 0x0d;

const PROFILE_OP_ACTIVATE = 0x04;
const PROFILE_OP_ACTIVE = 0x03;
const PROFILE_OP_READ = 0x07;

/** `Set_performance_settings`: sent on report 0xA0 with the whole DPI table. */
const PERFORMANCE_OP_COMBINED = 0x1f;

// ---------------------------------------------------------------------------
// Stored profile layout (reply to A1 0B 07, report 0xA0, 1041 bytes)
// ---------------------------------------------------------------------------

/** Everything before this offset is reply header, not stored settings. */
export const GLORIOUS_MODEL_I_BODY_START = 16;
const OFFSET_PROFILE = 16;
export const GLORIOUS_MODEL_I_OFFSET_POLLING = 17;
export const GLORIOUS_MODEL_I_OFFSET_DEBOUNCE = 18;
export const GLORIOUS_MODEL_I_OFFSET_ANGLE = 19;
export const GLORIOUS_MODEL_I_OFFSET_LOD = 20;
const OFFSET_STAGE_COUNT = 21;
/** One-based on the wire; 0 means "not reported". */
const OFFSET_ACTIVE_STAGE = 22;
/** Six little-endian X/Y pairs, four bytes each. */
const OFFSET_DPI_PAIRS = 23;
/** Six packed RGB triplets. */
const OFFSET_STAGE_COLORS = 48;
/**
 * The vendor's combined write was observed to copy the debounce value here as
 * well. Its meaning is not established; a combined write may leave it as it
 * was or set it to the current debounce, and nothing else.
 */
export const GLORIOUS_MODEL_I_OFFSET_DEBOUNCE_ECHO = 69;
/** Effect, 13 RGB triplets, brightness, reserved, speed, sleep, colour count. */
export const GLORIOUS_MODEL_I_OFFSET_LIGHTING = 147;
export const GLORIOUS_MODEL_I_LIGHTING_LENGTH = 45;
export const GLORIOUS_MODEL_I_LIGHTING_COLOR_SLOTS = 13;
/**
 * Where the lighting block keeps its colour count. A physical Model I stored 0
 * here after every lighting write tried (single colour, breathing, wave, off,
 * Glorious), whatever count was sent, so a read-back should not insist on the
 * value {@link gloriousModelILightingStorage} predicts for it.
 */
export const GLORIOUS_MODEL_I_OFFSET_LIGHTING_COLOR_COUNT = 191;

/** Wire effect ids, after the DLL's translation of CORE's public enum (RVA 0x4180). */
export const GLORIOUS_MODEL_I_EFFECT_OFF = 0;
export const GLORIOUS_MODEL_I_EFFECT_SINGLE_COLOR = 1;
export const GLORIOUS_MODEL_I_EFFECT_WAVE = 2;
export const GLORIOUS_MODEL_I_EFFECT_BREATHING_SINGLE = 4;
export const GLORIOUS_MODEL_I_EFFECT_BREATHING_RGB = 6;
export const GLORIOUS_MODEL_I_EFFECT_GLORIOUS = 16;
export const GLORIOUS_MODEL_I_EFFECT_TAIL = 17;
export const GLORIOUS_MODEL_I_EFFECT_RAVE = 19;
export const GLORIOUS_MODEL_I_EFFECT_SEAMLESS_BREATHING = 21;

export const GLORIOUS_MODEL_I_EFFECTS: ReadonlyMap<number, string> = new Map([
  [GLORIOUS_MODEL_I_EFFECT_OFF, "LEDs off"],
  [GLORIOUS_MODEL_I_EFFECT_GLORIOUS, "Glorious"],
  [GLORIOUS_MODEL_I_EFFECT_SEAMLESS_BREATHING, "Seamless breathing"],
  [GLORIOUS_MODEL_I_EFFECT_BREATHING_RGB, "Breathing RGB"],
  [GLORIOUS_MODEL_I_EFFECT_SINGLE_COLOR, "Single color"],
  [GLORIOUS_MODEL_I_EFFECT_BREATHING_SINGLE, "Breathing single color"],
  [GLORIOUS_MODEL_I_EFFECT_TAIL, "Tail"],
  [GLORIOUS_MODEL_I_EFFECT_RAVE, "Rave"],
  [GLORIOUS_MODEL_I_EFFECT_WAVE, "Wave"],
]);

export interface GloriousModelIRgb { r: number; g: number; b: number }

export interface GloriousModelIStage {
  x: number;
  y: number;
  color: GloriousModelIRgb;
}

export interface GloriousModelILighting {
  effect: number;
  /** Thirteen slots; single-colour effects use the first. */
  colors: GloriousModelIRgb[];
  /** 0-100. */
  brightness: number;
  /** 0-100. */
  speed: number;
  /** Minutes before the LEDs sleep; 255 never. */
  sleepMinutes: number;
  /** How many slots multi-colour effects use. */
  colorCount: number;
}

export interface GloriousModelIProfile {
  /** 1-3. */
  profile: number;
  pollingHz: number;
  debounceMs: number;
  angleSnapping: boolean;
  lodMm: number;
  /** The enabled stages, in order. */
  stages: GloriousModelIStage[];
  /** All six stored X/Y slots, including disabled ones, exactly as stored. */
  slots: Array<{ x: number; y: number }>;
  /** 0-based; null when the mouse stores 0 (no active stage reported). */
  activeStage: number | null;
  /** Null when the stored lighting block holds values this codec does not know. */
  lighting: GloriousModelILighting | null;
}

export class GloriousModelIProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GloriousModelIProtocolError";
  }
}

function assertProfile(profile: number): void {
  if (!Number.isInteger(profile) || profile < 1 || profile > GLORIOUS_MODEL_I_PROFILE_COUNT) {
    throw new RangeError(`Model I profile must be 1-${GLORIOUS_MODEL_I_PROFILE_COUNT}, got ${profile}.`);
  }
}

function assertByte(name: string, value: number, max = 0xff): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`Model I ${name} must be an integer 0-${max}, got ${value}.`);
  }
}

function assertRgb(color: GloriousModelIRgb): void {
  assertByte("red", color.r);
  assertByte("green", color.g);
  assertByte("blue", color.b);
}

/** `A1 <group> <operation> 00 00 <profile> <value>`, zero-padded to 64 bytes. */
export function encodeGloriousModelICommand(group: number, operation = 0, profile = 0, value = 0): Uint8Array<ArrayBuffer> {
  assertByte("command group", group);
  assertByte("command operation", operation);
  assertByte("profile byte", profile);
  assertByte("value byte", value);
  const frame = new Uint8Array(GLORIOUS_MODEL_I_COMMAND_LENGTH);
  frame[0] = GLORIOUS_MODEL_I_COMMAND_REPORT_ID;
  frame[1] = group;
  frame[2] = operation;
  frame[5] = profile;
  frame[6] = value;
  return frame;
}

export function encodeGloriousModelIActiveProfileRequest(): Uint8Array<ArrayBuffer> {
  return encodeGloriousModelICommand(GROUP_PROFILE, PROFILE_OP_ACTIVE);
}

export function encodeGloriousModelIProfileRead(profile: number): Uint8Array<ArrayBuffer> {
  assertProfile(profile);
  return encodeGloriousModelICommand(GROUP_PROFILE, PROFILE_OP_READ, profile);
}

/** `Set_current_profile_id` (RVA 0x6e70). Confirm with a fresh active-profile read. */
export function encodeGloriousModelIActivateProfile(profile: number): Uint8Array<ArrayBuffer> {
  assertProfile(profile);
  return encodeGloriousModelICommand(GROUP_PROFILE, PROFILE_OP_ACTIVATE, profile);
}

export function gloriousModelIPollingWire(hertz: number): number {
  const entry = GLORIOUS_MODEL_I_POLLING_RATES.find(([rate]) => rate === hertz);
  if (!entry) throw new RangeError(`Model I polling rate must be 125, 250, 500 or 1000 Hz, got ${hertz}.`);
  return entry[1];
}

export function gloriousModelIPollingHz(wire: number): number | null {
  return GLORIOUS_MODEL_I_POLLING_RATES.find(([, value]) => value === wire)?.[0] ?? null;
}

function effectiveColorCount(effect: number, count: number): number {
  // The DLL clamps these two before sending.
  if (effect === GLORIOUS_MODEL_I_EFFECT_GLORIOUS) return Math.max(1, Math.min(7, count));
  if (effect === GLORIOUS_MODEL_I_EFFECT_RAVE) return Math.max(1, Math.min(2, count));
  return count;
}

function validateLighting(lighting: GloriousModelILighting): void {
  if (!GLORIOUS_MODEL_I_EFFECTS.has(lighting.effect)) throw new RangeError(`Unknown Model I lighting effect ${lighting.effect}.`);
  if (lighting.colors.length !== GLORIOUS_MODEL_I_LIGHTING_COLOR_SLOTS) {
    throw new RangeError(`Model I lighting needs ${GLORIOUS_MODEL_I_LIGHTING_COLOR_SLOTS} colour slots.`);
  }
  lighting.colors.forEach(assertRgb);
  assertByte("brightness", lighting.brightness, 100);
  assertByte("speed", lighting.speed, 100);
  assertByte("sleep", lighting.sleepMinutes);
  assertByte("colour count", lighting.colorCount, GLORIOUS_MODEL_I_LIGHTING_COLOR_SLOTS);
}

/** `Update_lighting_settings` (RVA 0x5680): `A1 0C`, profile [5], the block at 16-60. */
export function encodeGloriousModelILighting(profile: number, lighting: GloriousModelILighting): Uint8Array<ArrayBuffer> {
  assertProfile(profile);
  validateLighting(lighting);
  const frame = encodeGloriousModelICommand(GROUP_LIGHTING, 0, profile);
  frame[16] = lighting.effect;
  lighting.colors.forEach((color, index) => frame.set([color.r, color.g, color.b], 17 + index * 3));
  frame[56] = lighting.brightness;
  frame[58] = lighting.speed;
  frame[59] = lighting.sleepMinutes;
  frame[60] = effectiveColorCount(lighting.effect, lighting.colorCount);
  return frame;
}

/**
 * The 45-byte block a profile stores at offset 147 after a lighting write, as
 * the vendor encodes it. See {@link GLORIOUS_MODEL_I_OFFSET_LIGHTING_COLOR_COUNT}
 * for the one byte hardware does not keep.
 */
export function gloriousModelILightingStorage(lighting: GloriousModelILighting): Uint8Array {
  validateLighting(lighting);
  const block = new Uint8Array(GLORIOUS_MODEL_I_LIGHTING_LENGTH);
  block[0] = lighting.effect;
  lighting.colors.forEach((color, index) => block.set([color.r, color.g, color.b], 1 + index * 3));
  block[40] = lighting.brightness;
  block[42] = lighting.speed;
  block[43] = lighting.sleepMinutes;
  block[44] = effectiveColorCount(lighting.effect, lighting.colorCount);
  return block;
}

function readRgb(bytes: Uint8Array, offset: number): GloriousModelIRgb {
  return { r: bytes[offset]!, g: bytes[offset + 1]!, b: bytes[offset + 2]! };
}

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function decodeLighting(report: Uint8Array): GloriousModelILighting | null {
  const block = report.subarray(GLORIOUS_MODEL_I_OFFSET_LIGHTING, GLORIOUS_MODEL_I_OFFSET_LIGHTING + GLORIOUS_MODEL_I_LIGHTING_LENGTH);
  const lighting: GloriousModelILighting = {
    effect: block[0]!,
    colors: Array.from({ length: GLORIOUS_MODEL_I_LIGHTING_COLOR_SLOTS }, (_, index) => readRgb(block, 1 + index * 3)),
    brightness: block[40]!,
    speed: block[42]!,
    sleepMinutes: block[43]!,
    colorCount: block[44]!,
  };
  try {
    validateLighting(lighting);
  } catch {
    return null;
  }
  // A reserved byte that is not zero means a layout this codec has not seen.
  return block[41] === 0 ? lighting : null;
}

/**
 * Checks a reply's framing and status. `bytes` has the report id (or the
 * firmware's 0xA0 marker) at [0].
 */
export function gloriousModelICheckReply(bytes: Uint8Array, length: number): void {
  if (bytes.length < length) {
    throw new GloriousModelIProtocolError(`Model I reply is ${bytes.length} bytes, expected ${length}.`);
  }
  if (bytes[0] !== GLORIOUS_MODEL_I_BULK_REPORT_ID && bytes[0] !== GLORIOUS_MODEL_I_COMMAND_REPORT_ID) {
    throw new GloriousModelIProtocolError(`Model I reply starts with 0x${bytes[0]!.toString(16)}, not 0xa0/0xa1.`);
  }
  if (bytes[1] !== GLORIOUS_MODEL_I_STATUS_OK) {
    throw new GloriousModelIProtocolError(`The Model I did not acknowledge the request (status 0x${bytes[1]!.toString(16)}).`);
  }
}

export function gloriousModelIIsBusy(bytes: Uint8Array): boolean {
  return GLORIOUS_MODEL_I_STATUS_BUSY.includes(bytes[1] ?? -1);
}

/** Stored bytes a performance write covers: polling to the end of the stage colours. */
export const GLORIOUS_MODEL_I_PERFORMANCE_REGION: readonly [start: number, end: number] = [GLORIOUS_MODEL_I_OFFSET_POLLING, 81];
/** Stored bytes a lighting write covers. */
export const GLORIOUS_MODEL_I_LIGHTING_REGION: readonly [start: number, end: number] = [GLORIOUS_MODEL_I_OFFSET_LIGHTING, GLORIOUS_MODEL_I_OFFSET_LIGHTING + GLORIOUS_MODEL_I_LIGHTING_LENGTH];

/**
 * True for a profile answer with no stage table (stage count 0), which no
 * stored profile has. A physical Model I sometimes gives answers like this to
 * every profile read after a write, until the write is sent again: the region
 * that write covers reads as zeros (see {@link GLORIOUS_MODEL_I_PERFORMANCE_REGION}
 * and {@link GLORIOUS_MODEL_I_LIGHTING_REGION}).
 */
export function gloriousModelIIsBlankProfile(report: Uint8Array): boolean {
  return report.length > OFFSET_STAGE_COUNT && report[OFFSET_STAGE_COUNT] === 0;
}

/** Active profile from the reply to {@link encodeGloriousModelIActiveProfileRequest}. */
export function decodeGloriousModelIActiveProfile(reply: Uint8Array): number {
  gloriousModelICheckReply(reply, GLORIOUS_MODEL_I_COMMAND_LENGTH);
  const profile = reply[16]!;
  if (profile < 1 || profile > GLORIOUS_MODEL_I_PROFILE_COUNT) {
    throw new GloriousModelIProtocolError(`The Model I reported active profile ${profile}.`);
  }
  return profile;
}

/**
 * Decodes the compact stored profile. Anything outside the layout seen on
 * hardware is rejected, so a different firmware is never edited by guesswork.
 */
export function decodeGloriousModelIProfile(report: Uint8Array, expectedProfile?: number): GloriousModelIProfile {
  gloriousModelICheckReply(report, GLORIOUS_MODEL_I_BULK_LENGTH);
  const profile = report[OFFSET_PROFILE]!;
  const pollingHz = gloriousModelIPollingHz(report[GLORIOUS_MODEL_I_OFFSET_POLLING]!);
  const debounceMs = report[GLORIOUS_MODEL_I_OFFSET_DEBOUNCE]!;
  const angle = report[GLORIOUS_MODEL_I_OFFSET_ANGLE]!;
  const lod = report[GLORIOUS_MODEL_I_OFFSET_LOD]!;
  const count = report[OFFSET_STAGE_COUNT]!;
  const active = report[OFFSET_ACTIVE_STAGE]!;
  const reject = (what: string) => new GloriousModelIProtocolError(`The Model I's stored ${what} is not in a layout OpenMouse knows.`);
  if (profile < 1 || profile > GLORIOUS_MODEL_I_PROFILE_COUNT || (expectedProfile !== undefined && profile !== expectedProfile)) {
    throw reject("profile number");
  }
  if (pollingHz === null || !GLORIOUS_MODEL_I_DEBOUNCE_MS.includes(debounceMs) || angle > 1 || lod > 1) {
    throw reject("performance settings");
  }
  if (count < 1 || count > GLORIOUS_MODEL_I_MAX_DPI_STAGES || active > count) throw reject("DPI stage table");
  const slots = Array.from({ length: GLORIOUS_MODEL_I_MAX_DPI_STAGES }, (_, index) => ({
    x: readU16(report, OFFSET_DPI_PAIRS + index * 4),
    y: readU16(report, OFFSET_DPI_PAIRS + index * 4 + 2),
  }));
  const stages = slots.slice(0, count).map((slot, index) => ({
    ...slot,
    color: readRgb(report, OFFSET_STAGE_COLORS + index * 3),
  }));
  const inRange = (value: number) => value >= GLORIOUS_MODEL_I_DPI_STORED_MIN && value <= GLORIOUS_MODEL_I_DPI_MAX;
  if (stages.some((stage) => !inRange(stage.x) || !inRange(stage.y))) throw reject("DPI values");
  return {
    profile,
    pollingHz,
    debounceMs,
    angleSnapping: angle === 1,
    lodMm: lod + 1,
    stages,
    slots,
    activeStage: active === 0 ? null : active - 1,
    lighting: decodeLighting(report),
  };
}

/** Everything `Set_performance_settings` writes. Angle snapping is carried over as stored. */
export interface GloriousModelIPerformance {
  pollingHz: number;
  debounceMs: number;
  lodMm: number;
  /** 1-6 enabled stages. */
  stages: GloriousModelIStage[];
  /** 0-based. */
  activeStage: number;
}

function validatePerformance(table: GloriousModelIPerformance): void {
  gloriousModelIPollingWire(table.pollingHz);
  if (!GLORIOUS_MODEL_I_DEBOUNCE_MS.includes(table.debounceMs)) {
    throw new RangeError(`Model I debounce must be an even number of milliseconds 0-16, got ${table.debounceMs}.`);
  }
  if (!GLORIOUS_MODEL_I_LOD_MM.includes(table.lodMm)) {
    throw new RangeError(`Model I lift-off distance must be 1 or 2 mm, got ${table.lodMm}.`);
  }
  const count = table.stages.length;
  if (count < 1 || count > GLORIOUS_MODEL_I_MAX_DPI_STAGES) {
    throw new RangeError(`The Model I has 1-${GLORIOUS_MODEL_I_MAX_DPI_STAGES} DPI stages, got ${count}.`);
  }
  if (!Number.isInteger(table.activeStage) || table.activeStage < 0 || table.activeStage >= count) {
    throw new RangeError(`Active DPI stage ${table.activeStage} is outside 0-${count - 1}.`);
  }
  for (const stage of table.stages) {
    for (const value of [stage.x, stage.y]) {
      if (!Number.isInteger(value) || value < GLORIOUS_MODEL_I_DPI_STORED_MIN || value > GLORIOUS_MODEL_I_DPI_MAX) {
        throw new RangeError(`Model I DPI must be ${GLORIOUS_MODEL_I_DPI_STORED_MIN}-${GLORIOUS_MODEL_I_DPI_MAX}, got ${value}.`);
      }
    }
    assertRgb(stage.color);
  }
}

/** The stored performance settings, ready to change and write back; null without an active stage. */
export function gloriousModelIPerformanceOf(profile: GloriousModelIProfile): GloriousModelIPerformance | null {
  if (profile.activeStage === null) return null;
  return {
    pollingHz: profile.pollingHz,
    debounceMs: profile.debounceMs,
    lodMm: profile.lodMm,
    stages: profile.stages.map((stage) => ({ ...stage, color: { ...stage.color } })),
    activeStage: profile.activeStage,
  };
}

/**
 * The stored profile expected after writing `table`: the current reply with
 * polling, debounce, LOD, the stage count, active stage, enabled X/Y slots and
 * their colours replaced. Disabled slots and angle snapping keep what they
 * held. Byte 69 is not predicted; see {@link GLORIOUS_MODEL_I_OFFSET_DEBOUNCE_ECHO}.
 */
export function gloriousModelIWithPerformance(report: Uint8Array, table: GloriousModelIPerformance): Uint8Array {
  gloriousModelICheckReply(report, GLORIOUS_MODEL_I_BULK_LENGTH);
  validatePerformance(table);
  const next = report.slice(0, GLORIOUS_MODEL_I_BULK_LENGTH);
  next[GLORIOUS_MODEL_I_OFFSET_POLLING] = gloriousModelIPollingWire(table.pollingHz);
  next[GLORIOUS_MODEL_I_OFFSET_DEBOUNCE] = table.debounceMs;
  next[GLORIOUS_MODEL_I_OFFSET_LOD] = table.lodMm - 1;
  next[OFFSET_STAGE_COUNT] = table.stages.length;
  next[OFFSET_ACTIVE_STAGE] = table.activeStage + 1;
  table.stages.forEach((stage, index) => {
    const pair = OFFSET_DPI_PAIRS + index * 4;
    next.set([stage.x & 0xff, stage.x >> 8, stage.y & 0xff, stage.y >> 8], pair);
    next.set([stage.color.r, stage.color.g, stage.color.b], OFFSET_STAGE_COLORS + index * 3);
  });
  return next;
}

/**
 * `Set_performance_settings` (RVA 0x5070) for `table`, carrying angle
 * snapping and the disabled stage slots over from the stored profile `report`.
 *
 * Its five-byte colour records are not a slice of the stored reply: the
 * stored profile packs the colours three bytes apart, the command spaces them
 * five apart with a `01 <stage>` marker after each.
 */
export function encodeGloriousModelIPerformance(report: Uint8Array, table: GloriousModelIPerformance): Uint8Array<ArrayBuffer> {
  const expected = gloriousModelIWithPerformance(report, table);
  const profile = expected[OFFSET_PROFILE]!;
  assertProfile(profile);
  const frame = new Uint8Array(GLORIOUS_MODEL_I_BULK_LENGTH);
  frame[0] = GLORIOUS_MODEL_I_BULK_REPORT_ID;
  frame[1] = GROUP_PERFORMANCE;
  frame[2] = PERFORMANCE_OP_COMBINED;
  frame[5] = profile;
  // Polling, debounce, angle, LOD, count, active and all six X/Y slots. The
  // DLL leaves the angle byte 0; the stored value is carried instead.
  frame.set(expected.subarray(GLORIOUS_MODEL_I_OFFSET_POLLING, OFFSET_DPI_PAIRS + GLORIOUS_MODEL_I_MAX_DPI_STAGES * 4), 16);
  for (let index = 0; index < GLORIOUS_MODEL_I_MAX_DPI_STAGES; index++) {
    frame.set(expected.subarray(OFFSET_STAGE_COLORS + index * 3, OFFSET_STAGE_COLORS + index * 3 + 3), 50 + index * 5);
    frame.set([1, index + 1], 53 + index * 5);
  }
  return frame;
}

/** Indexes from {@link GLORIOUS_MODEL_I_BODY_START} where two stored profiles differ. */
export function gloriousModelIBodyDifferences(before: Uint8Array, after: Uint8Array): number[] {
  const differences: number[] = [];
  const end = Math.min(before.length, after.length, GLORIOUS_MODEL_I_BULK_LENGTH);
  for (let index = GLORIOUS_MODEL_I_BODY_START; index < end; index++) {
    if (before[index] !== after[index]) differences.push(index);
  }
  return differences;
}
