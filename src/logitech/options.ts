/**
 * Logitech Options / Options+ HID++ 2.0 feature codecs beyond the core DPI,
 * wheel, haptics, and control-remapping modules:
 *
 * - `0x19C0` FORCE SENSING BUTTON — press threshold of the MX Master 4 thumb
 *   panel (from `Gingerbreadfork/familiar`, `force_button.rs`).
 * - `0x2205` POINTER SPEED — sensitivity scaling on Options mice that do not
 *   expose `0x2201` Adjustable DPI (from `pwr-Solaar/Solaar`,
 *   `settings_templates.py`).
 * - `0x2120` HI-RES SCROLLING (V1) — legacy high-resolution wheel toggle on
 *   older MX / Anywhere / M720 mice before `0x2121` (from Solaar).
 * - `0x2230` ANGLE SNAPPING — standalone HID++ angle-snapping toggle (from
 *   Solaar).
 * - `0x4531` MULTIPLATFORM — OS-mode discovery and switching (Windows, macOS,
 *   Linux, iOS, Android, ChromeOS; from Solaar).
 * - `0x1815` fn `0x40` SET HOST FRIENDLY NAME — chunked Easy-Switch host
 *   labeling (verified on MX Master 4 by `familiar`).
 */

// ---------------------------------------------------------------------------
// 0x19C0 — Force Sensing Button (MX Master 4 thumb panel threshold)
// ---------------------------------------------------------------------------

export const LOGITECH_FORCE_BUTTON = {
  /** getCount(): [count]. */
  count: 0x00,
  /** getInfo(index): [flags(2 BE), default(2 BE), max(2 BE), min(2 BE)]. */
  info: 0x10,
  /** getForce(index): [current(2 BE)]. */
  get: 0x20,
  /** setForce(index, value(2 BE)). */
  set: 0x30,
} as const;

export interface LogitechForceButtonInfo {
  index: number;
  changeable: boolean;
  defaultForce: number;
  minForce: number;
  maxForce: number;
}

export interface LogitechForceButton extends LogitechForceButtonInfo {
  currentForce: number;
}

export function decodeForceButtonCount(payload: Uint8Array | readonly number[]): number | null {
  return payload[0] ?? null;
}

export function decodeForceButtonInfo(
  index: number,
  payload: Uint8Array | readonly number[],
): LogitechForceButtonInfo | null {
  if (payload.length < 8) return null;
  const be16 = (offset: number): number => ((payload[offset] ?? 0) << 8) | (payload[offset + 1] ?? 0);
  return {
    index,
    changeable: (be16(0) & 0x01) !== 0,
    defaultForce: be16(2),
    maxForce: be16(4),
    minForce: be16(6),
  };
}

export function decodeForceButtonValue(payload: Uint8Array | readonly number[]): number | null {
  if (payload.length < 2) return null;
  return ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
}

export function buildForceButtonWrite(index: number, force: number): number[] {
  if (!Number.isInteger(force) || force < 0 || force > 0xffff) {
    throw new Error(`Force threshold ${force} must be an integer between 0 and 65535.`);
  }
  return [index & 0xff, (force >> 8) & 0xff, force & 0xff];
}

// ---------------------------------------------------------------------------
// 0x2205 — Pointer Speed (Logitech Options mice without 0x2201 Adjustable DPI)
// ---------------------------------------------------------------------------

export const LOGITECH_POINTER_SPEED = {
  /** getPointerSpeed(): [speed(2 BE)]. 256 (0x0100) is 1.0x nominal speed. */
  get: 0x00,
  /** setPointerSpeed(speed(2 BE)). */
  set: 0x10,
} as const;

/** Solaar's documented 0x2205 range (approx 0.18x to 2.0x where 256 = 1.0x). */
export const LOGITECH_POINTER_SPEED_MIN = 0x002e;
export const LOGITECH_POINTER_SPEED_MAX = 0x01ff;
export const LOGITECH_POINTER_SPEED_DEFAULT = 0x0100;

export function decodePointerSpeed(payload: Uint8Array | readonly number[]): number | null {
  if (payload.length < 2) return null;
  return ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
}

export function buildPointerSpeedWrite(speed: number): number[] {
  if (!Number.isInteger(speed) || speed < LOGITECH_POINTER_SPEED_MIN || speed > LOGITECH_POINTER_SPEED_MAX) {
    throw new Error(
      `Pointer speed must be an integer between ${LOGITECH_POINTER_SPEED_MIN} and ${LOGITECH_POINTER_SPEED_MAX}.`,
    );
  }
  return [(speed >> 8) & 0xff, speed & 0xff];
}

// ---------------------------------------------------------------------------
// 0x2120 — Hi-Res Scrolling V1 (legacy, predates 0x2121 HiRes Wheel)
// ---------------------------------------------------------------------------

export const LOGITECH_HIRES_SCROLLING_LEGACY = {
  /** getMode(): [enabled]. */
  get: 0x00,
  /** setMode(enabled): 0 = low-res, 1 = high-res. */
  set: 0x10,
} as const;

export function decodeLegacyHiresScrolling(payload: Uint8Array | readonly number[]): boolean | null {
  if (payload.length < 1) return null;
  return (payload[0] ?? 0) !== 0;
}

export function buildLegacyHiresScrollingWrite(enabled: boolean): number[] {
  return [enabled ? 0x01 : 0x00];
}

// ---------------------------------------------------------------------------
// 0x2230 — Angle Snapping (standalone HID++ feature)
// ---------------------------------------------------------------------------

export const LOGITECH_ANGLE_SNAPPING = {
  /** getAngleSnapping(): [enabled]. */
  get: 0x00,
  /** setAngleSnapping(enabled). */
  set: 0x10,
} as const;

export function decodeAngleSnapping(payload: Uint8Array | readonly number[]): boolean | null {
  if (payload.length < 1) return null;
  return (payload[0] ?? 0) !== 0;
}

export function buildAngleSnappingWrite(enabled: boolean): number[] {
  return [enabled ? 0x01 : 0x00];
}

// ---------------------------------------------------------------------------
// 0x4531 — MultiPlatform (OS mode discovery & switching)
// ---------------------------------------------------------------------------

export const LOGITECH_MULTIPLATFORM = {
  /** getFeatureInfos(): [flags, ..., numDescriptors, ..., currentPlatform]. */
  info: 0x00,
  /** getPlatformDescriptor(index): [platformIndex, _, osFlags(2 BE), fromVer(2 BE), toVer(2 BE)]. */
  descriptor: 0x10,
  /** setHostPlatform(host=0xFF, platformIndex). */
  set: 0x30,
} as const;

export const LOGITECH_MULTIPLATFORM_OS_FLAG = {
  windows: 0x0100,
  winEmb: 0x0200,
  linux: 0x0400,
  chrome: 0x0800,
  android: 0x1000,
  macOS: 0x2000,
  iOS: 0x4000,
  webOS: 0x8000,
  tizen: 0x0001,
} as const;

export interface LogitechMultiplatformInfo {
  settable: boolean;
  descriptorCount: number;
  currentPlatform: number | null;
}

export interface LogitechMultiplatformDescriptor {
  platformIndex: number;
  osFlags: number;
  osNames: string[];
  fromVersion: number;
  toVersion: number;
}

export function decodeMultiplatformInfo(
  payload: Uint8Array | readonly number[],
): LogitechMultiplatformInfo | null {
  if (payload.length < 3) return null;
  const flags = payload[0] ?? 0;
  const descriptorCount = payload[2] ?? 0;
  const currentPlatform = payload.length >= 7 ? (payload[6] ?? null) : null;
  return {
    settable: (flags & 0x02) !== 0,
    descriptorCount,
    currentPlatform,
  };
}

export function decodeMultiplatformDescriptor(
  payload: Uint8Array | readonly number[],
): LogitechMultiplatformDescriptor | null {
  if (payload.length < 8) return null;
  const be16 = (offset: number): number => ((payload[offset] ?? 0) << 8) | (payload[offset + 1] ?? 0);
  const platformIndex = payload[0] ?? 0;
  const osFlags = be16(2);
  const fromVersion = be16(4);
  const toVersion = be16(6);

  const osNames: string[] = [];
  const entries: Array<[string, number]> = [
    ["Windows", LOGITECH_MULTIPLATFORM_OS_FLAG.windows],
    ["macOS", LOGITECH_MULTIPLATFORM_OS_FLAG.macOS],
    ["Linux", LOGITECH_MULTIPLATFORM_OS_FLAG.linux],
    ["iOS", LOGITECH_MULTIPLATFORM_OS_FLAG.iOS],
    ["Android", LOGITECH_MULTIPLATFORM_OS_FLAG.android],
    ["ChromeOS", LOGITECH_MULTIPLATFORM_OS_FLAG.chrome],
    ["WebOS", LOGITECH_MULTIPLATFORM_OS_FLAG.webOS],
    ["WinEmb", LOGITECH_MULTIPLATFORM_OS_FLAG.winEmb],
    ["Tizen", LOGITECH_MULTIPLATFORM_OS_FLAG.tizen],
  ];
  for (const [label, bit] of entries) {
    if ((osFlags & bit) !== 0) osNames.push(label);
  }

  return { platformIndex, osFlags, osNames, fromVersion, toVersion };
}

export function buildMultiplatformWrite(platformIndex: number, host = 0xff): number[] {
  return [host & 0xff, platformIndex & 0xff];
}

// ---------------------------------------------------------------------------
// 0x1815 fn 0x40 — Set Host Friendly Name (chunked 14-byte writes)
// ---------------------------------------------------------------------------

export const LOGITECH_HOST_SET_FRIENDLY_NAME = 0x40;
const HOST_NAME_CHUNK_BYTES = 14;

/**
 * Splits a UTF-8 host label into 14-byte `0x1815` fn `0x40` payloads:
 * `[slot, offset, ...chunk]`. Verified by `familiar` on MX Master 4.
 */
export function buildHostFriendlyNameWrites(
  slot: number,
  name: string,
  maxBytes?: number,
): number[][] {
  const bytes = new TextEncoder().encode(name);
  const truncated = maxBytes !== undefined ? bytes.slice(0, maxBytes) : bytes;
  if (truncated.length === 0) return [[slot & 0xff, 0x00]];
  const chunks: number[][] = [];
  for (let offset = 0; offset < truncated.length; offset += HOST_NAME_CHUNK_BYTES) {
    chunks.push([slot & 0xff, offset & 0xff, ...truncated.slice(offset, offset + HOST_NAME_CHUNK_BYTES)]);
  }
  return chunks;
}
