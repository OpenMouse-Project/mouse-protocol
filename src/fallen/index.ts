/**
 * Fallen Pantera Pro lighting codec.
 *
 * The Pantera Pro is a Compx/Areson JM03 mouse (25a7:fa7b cable, 25a7:fa7c
 * receiver; CID 0x2A, MID 0x02) whose settings are driven by
 * PulsarAresonHidClient. Its main RGB zone is the 7-byte EEPROM record at
 * 0x00a0, in the same layout as the Redragon M719RGB-PRO:
 * `[effect, r, g, b, speed, brightness, checksum]`, where the record sums to
 * 0x55.
 *
 * Every value below was read back from the mouse while Fallen's Windows
 * software (MouseFallenPanteraWireless.exe, run under Proton) set it: each of
 * its seven effects, colours, and the 1-10 speed and brightness sliders. The
 * software's Cfg.ini agrees on the defaults (`LedOpt1..7`: Steady has no speed
 * slider and defaults to brightness 6; Streaming defaults to speed 8 and
 * brightness 10; OFF has neither).
 */

export const FALLEN_RGB_ADDRESS = 0x00a0;
export const FALLEN_RGB_RECORD_LENGTH = 7;

/** Effect codes as Fallen's software writes them (its names in comments). */
export const FALLEN_RGB_EFFECT = {
  streaming: 0x00, // "Streaming": a multi-colour wave
  breathing: 0x01, // "Breathing"
  steady: 0x02, // "Steady"
  neon: 0x03, // "Neon"
  off: 0x04, // "OFF"
  singleColorFlow: 0x05, // "Single color flow"
  colorfulBreathing: 0x07, // "Colorful breathing"
} as const;

export type FallenRgbEffect = (typeof FALLEN_RGB_EFFECT)[keyof typeof FALLEN_RGB_EFFECT];

/** Speed byte for slider levels 1..10 (every effect except Streaming). Same as the M719's table. */
export const FALLEN_RGB_SPEED_LUT: readonly number[] = [0xff, 0xe6, 0xd2, 0xbe, 0xaa, 0x96, 0x82, 0x6e, 0x46, 0x28];
/** Brightness byte for slider levels 1..10 (every effect except Streaming). The M719's table with level 1 at 45. */
export const FALLEN_RGB_BRIGHTNESS_LUT: readonly number[] = [0x2d, 0x32, 0x4b, 0x64, 0x7d, 0x96, 0xaf, 0xc8, 0xe1, 0xff];
/** Streaming uses its own scales: speed counts down 10..1, brightness climbs 72..252 in steps of 20. */
export const FALLEN_RGB_STREAMING_SPEED_LUT: readonly number[] = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
export const FALLEN_RGB_STREAMING_BRIGHTNESS_LUT: readonly number[] = [72, 92, 112, 132, 152, 172, 192, 212, 232, 252];

export interface FallenRgbColor {
  r: number;
  g: number;
  b: number;
}

export interface FallenRgbConfig {
  effect: FallenRgbEffect;
  color: FallenRgbColor;
  /** Slider level 1..10. */
  speed: number;
  /** Slider level 1..10. */
  brightness: number;
}

export interface FallenRgbRecord extends FallenRgbConfig {
  /** Raw speed and brightness bytes, for values no slider level produces. */
  rawSpeed: number;
  rawBrightness: number;
  checksumValid: boolean;
}

/** Byte that makes `bytes` followed by it sum to 0x55. */
export function fallenDataChecksum(bytes: ArrayLike<number>): number {
  let sum = 0;
  for (let index = 0; index < bytes.length; index += 1) sum += bytes[index] ?? 0;
  return (0x55 - (sum & 0xff)) & 0xff;
}

function tablesFor(effect: number): { speed: readonly number[]; brightness: readonly number[] } {
  return effect === FALLEN_RGB_EFFECT.streaming
    ? { speed: FALLEN_RGB_STREAMING_SPEED_LUT, brightness: FALLEN_RGB_STREAMING_BRIGHTNESS_LUT }
    : { speed: FALLEN_RGB_SPEED_LUT, brightness: FALLEN_RGB_BRIGHTNESS_LUT };
}

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) throw new RangeError("Fallen lighting levels must be numbers from 1 to 10.");
  return Math.max(1, Math.min(10, Math.round(level)));
}

/** Slider level (1..10) whose table value is closest to `value`. */
function nearestLevel(table: readonly number[], value: number): number {
  let best = 0;
  for (let index = 1; index < table.length; index += 1) {
    if (Math.abs(table[index]! - value) < Math.abs(table[best]! - value)) best = index;
  }
  return best + 1;
}

export function isFallenRgbEffect(value: number): value is FallenRgbEffect {
  return (Object.values(FALLEN_RGB_EFFECT) as number[]).includes(value);
}

/** Encode the 7-byte record at 0x00a0. Steady writes speed byte 0xff, as Fallen's software does. */
export function fallenEncodeRgb(config: FallenRgbConfig): Uint8Array {
  if (!isFallenRgbEffect(config.effect)) throw new RangeError(`Unknown Fallen lighting effect 0x${Number(config.effect).toString(16)}.`);
  const tables = tablesFor(config.effect);
  const speed = config.effect === FALLEN_RGB_EFFECT.steady ? 0xff : tables.speed[clampLevel(config.speed) - 1]!;
  const brightness = tables.brightness[clampLevel(config.brightness) - 1]!;
  const bytes = [config.effect, config.color.r & 0xff, config.color.g & 0xff, config.color.b & 0xff, speed, brightness];
  return new Uint8Array([...bytes, fallenDataChecksum(bytes)]);
}

/** Decode the record at 0x00a0. Unknown effect codes are reported as-is by `effect`'s raw value. */
export function fallenDecodeRgb(bytes: ArrayLike<number>): FallenRgbRecord {
  if (bytes.length < FALLEN_RGB_RECORD_LENGTH) throw new RangeError("A Fallen lighting record is 7 bytes.");
  const record = Array.from({ length: FALLEN_RGB_RECORD_LENGTH }, (_, index) => bytes[index] ?? 0);
  const [effect, r, g, b, rawSpeed, rawBrightness] = record as [number, number, number, number, number, number];
  const tables = tablesFor(effect);
  return {
    effect: effect as FallenRgbEffect,
    color: { r, g, b },
    speed: nearestLevel(tables.speed, rawSpeed),
    brightness: nearestLevel(tables.brightness, rawBrightness),
    rawSpeed,
    rawBrightness,
    checksumValid: fallenDataChecksum(record.slice(0, 6)) === record[6],
  };
}
