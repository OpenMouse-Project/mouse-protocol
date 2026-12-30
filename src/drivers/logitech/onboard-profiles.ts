import {
  formatLogitechKeyChord,
  logitechConsumerUsageName,
} from "@openmouse/protocol/logitech";

/**
 * HID++ 0x8100 onboard profile decoding.
 *
 * Layouts recovered from Logitech's own registration code and verified against
 * a Pro X Superlight 2 (profile format 7) — see
 * docs/logitech-onboard-profiles.md. Pure functions only: the transport lives
 * in hidpp.ts, so everything here is testable against captured bytes.
 */

/** 0x8100 function ids. Write functions are deliberately absent. */
export const PROFILE_FN = {
  getInfo: 0x00,
  setMode: 0x10,
  getMode: 0x20,
  setCurrentProfile: 0x30,
  getCurrentProfile: 0x40,
  memoryRead: 0x50,
  memoryAddrWrite: 0x60,
  memoryWrite: 0x70,
  memoryWriteEnd: 0x80,
  // The stage the mouse is running, as a slot index of the current profile. Volatile.
  getCurrentDpiIndex: 0xb0,
  setCurrentDpiIndex: 0xc0,
} as const;

export const ONBOARD_MODE = { onboard: 0x01, host: 0x02 } as const;

/**
 * Names from the library's PROFILE_FORMAT enum, which stops at 6 — the
 * dispatcher handles 8. Ids 7 and 8 are newer formats the managed wrapper was
 * never updated for, so they are described by what they carry instead.
 */
const PROFILE_FORMAT_NAMES: Record<number, string> = {
  1: "PROTOSS_HYJAL",
  2: "LOGAN",
  3: "HEAT",
  4: "HARPY",
  5: "HOST_LAYER",
  6: "BAYMAX",
  7: "FORMAT 7", // (v6 + bunny hopping)
  8: "FORMAT 8", // (v6 + bunny hopping + analog buttons)
  10: "FORMAT 10", // (base v1; G502 X PLUS)
};

/** Whether a format uses base v6. The numbers are not ordered by layout: format 10 is base v1 again. */
export function isBaseV6(profileFormatId: number): boolean {
  return profileFormatId >= 6 && profileFormatId !== 10;
}

/**
 * Formats whose layout has been confirmed by decoding a real profile whose
 * checksum validates. Everything else is read out of vendor code only — the v6
 * base was wrong in two ways (DPI offset and endianness) until hardware
 * corrected it, so treat unverified layouts as display-only.
 *
 * Add a format here only after a dump from that device decodes sensibly with a
 * matching CRC.
 *
 * Format 2 (LOGAN) is trusted only for its report-rate field: the v1 base was
 * recovered from vendor code, the write sequence is the same one format 7
 * proved on hardware, and the rate byte decodes back as a polling interval. A
 * hardware sanity check on a G502/G403-family device is still required before
 * release — see docs/logitech-onboard-profiles.md.
 */
/**
 * Format 8 (PRO X 2 / PRO X 3 Superstrike) joins this set on a CRC-matching
 * full dump: profile sector 1 from a PRO X 3 diagnostic, all 255 bytes, checks
 * out against its own stored CRC (0x2a38, identical on the PRO X 2). That
 * confirms the layout, so profiles can be opened, switched and enabled.
 *
 * Format 5 joins on a G502 X PLUS dump: the directory and all five profile
 * sectors match their CRCs and decode on base v1.
 *
 * Format 10 joins on a second G502 X PLUS: its profile sector matches its CRC
 * and decodes on base v1.
 */
const VERIFIED_FORMATS = new Set([2, 3, 4, 5, 6, 7, 8, 10]);
/**
 * Format 8 is a testing-phase addition: the same base-v6 stage table and write
 * sequence format 7 already proved on hardware, and its layout is verified, but
 * a DPI write to it has been confirmed on hardware (a PRO X 3 Superstrike), and
 * the per-stage lift-off byte sits in the same 5-byte stage entries. Both are
 * written; openActiveProfile() still re-reads the live sector and refuses on a
 * bad CRC. Pull it back out if a write-then-reconnect check does not come back
 * clean.
 *
 * Format 5 (G502 X PLUS) is writable on Solaar and libratbag evidence, not on
 * an OpenMouse write: its DPI, rate, name and button fields sit where formats
 * 2-4 keep them, both tools write the same layout, and no encoder touches its
 * lighting bytes at 0xd0-0xfc. Pull it back out if the guided content probe
 * does not pass on a G502 X PLUS.
 *
 * Format 10 (a wired G502 X PLUS) is writable on OpenMouse writes read back from
 * the mouse: DPI on both axes and the report rate, each changing only its own
 * bytes and the CRC. Its Y axis has a table of its own at 0x56. Button, name and
 * receiver writes have not been run on it, and the guided content probe cannot:
 * it needs the legacy DPI and report-rate features.
 */
const WRITABLE_FORMATS = new Set([2, 3, 4, 5, 6, 7, 8, 10]);
const PROFILE_WRITE_PROBE_FORMATS = new Set([2, 3, 4, 5]);
const FACTORY_RESET_FORMATS = new Set([7, 8]);
const UNVERIFIED_MACRO_FORMATS = new Set([5, 10]);

/** Whether profile-content writes for `profileFormatId` are trusted at all. */
export function isProfileWritable(profileFormatId: number | null | undefined): boolean {
  return profileFormatId !== null && profileFormatId !== undefined && WRITABLE_FORMATS.has(profileFormatId);
}

/**
 * Format 7's per-stage lift-off byte (and the rest of its DPI-stage triplet
 * layout) was recovered from a Pro X Superlight 2 dump. A PID 0xc094 (the
 * original G Pro X Superlight, wpid 4093 — Logitech's "PRO X Wireless" in its
 * own tooling) was then reported to return HID++ error 0x05 ("Logitech
 * internal error") when a stage's lift-off byte is written, matching an
 * unresolved report of a differently-shifted DPI stage layout.
 *
 * That report was later pinned to format 7: a sector-1 dump from a real
 * 0xc094 (main app MPM25.01_B0018) reports profile format 4, i.e. the base v1
 * scalar table, which has no per-stage lift-off field at all — see the "PRO X
 * Wireless dump" test. The guard therefore cannot fire against a base-v1
 * layout and only matters if a unit ever reports a v6 format; it is kept for
 * that case, because lifting it on a real format-7 board would bring the 0x05
 * back. Everything else a format-7 profile carries — DPI x/y, report rate,
 * angle-snap, name, buttons — stays writable, and only the lift-off byte for
 * each stage is left untouched.
 */
const UNVERIFIED_LOD_PRODUCT_IDS = new Set([0xc094]);

/** Whether the per-stage lift-off byte is trusted to write on this specific device. */
export function isLodWritableForProduct(
  profileFormatId: number | null | undefined,
  productId: number | null | undefined,
): boolean {
  if (!isProfileWritable(profileFormatId)) return false;
  // Base v1 (formats 1-5) stores one scalar DPI per slot and has no lift-off
  // byte, so there is nothing for the product guard to refuse.
  if (!isBaseV6(profileFormatId ?? 0)) return true;
  if (productId !== null && productId !== undefined && UNVERIFIED_LOD_PRODUCT_IDS.has(productId)) return false;
  return true;
}

/** Whether this format has a reversible guided write probe. */
export function supportsProfileWriteProbe(profileFormatId: number | null | undefined): boolean {
  return profileFormatId !== null
    && profileFormatId !== undefined
    && PROFILE_WRITE_PROBE_FORMATS.has(profileFormatId);
}

/** Whether a complete, byte-for-byte reset image exists for this format. */
export function supportsFactoryReset(profileFormatId: number | null | undefined): boolean {
  return profileFormatId !== null
    && profileFormatId !== undefined
    && FACTORY_RESET_FORMATS.has(profileFormatId);
}

export function supportsOnboardMacros(profileFormatId: number | null | undefined): boolean {
  return isProfileWritable(profileFormatId) && !UNVERIFIED_MACRO_FORMATS.has(profileFormatId ?? -1);
}

export interface ProfileFormat {
  id: number;
  name: string;
  /** Which base layout applies; decides how a profile sector is decoded. */
  base: "v1" | "v6";
  /** A layout exists for this format. */
  supported: boolean;
  /** The layout has been confirmed against real hardware. */
  verified: boolean;
  /** Profile-content writes are trusted; WRITABLE_FORMATS records the evidence per format. */
  writable: boolean;
}

export function describeProfileFormat(profileFormatId: number): ProfileFormat {
  return {
    id: profileFormatId,
    name: PROFILE_FORMAT_NAMES[profileFormatId] ?? "unknown",
    base: isBaseV6(profileFormatId) ? "v6" : "v1",
    supported: (profileFormatId >= 1 && profileFormatId <= 8) || profileFormatId === 10,
    verified: VERIFIED_FORMATS.has(profileFormatId),
    writable: WRITABLE_FORMATS.has(profileFormatId),
  };
}

export type LiftOffLevel = "Low" | "Medium" | "High";

/**
 * Setting limits that vary by profile format rather than by model, keyed on the
 * format the mouse reports through 0x8100 getInfo. A new mouse on a known
 * format inherits them without a model check.
 */
/**
 * DPI slot limits for one format. Slot count and DPI range are properties of
 * the mouse, not of the app: an older format can hold fewer slots and a much
 * narrower range. Null means we have not established them for that format, in
 * which case slots are not offered at all rather than guessed at.
 */
export interface DpiStageCapabilities {
  maxStages: number;
  minDpi: number;
  maxDpi: number;
  stepDpi: number;
}

/**
 * Report-rate ceilings, which differ per connection: the radio and the USB
 * interface are not equally fast. Null when never established for a format.
 */
export interface ReportRateCapabilities {
  wirelessMaxHz: number;
  wiredMaxHz: number;
}

export interface ProfileFormatCapabilities {
  supportedLods: LiftOffLevel[];
  /**
   * Byte feature 0x2202 uses for each level. The same on every device — it is
   * the feature's enum, not the format's — but kept here so a format that ever
   * turns out to differ has somewhere to say so.
   */
  lodEncoding: Record<LiftOffLevel, number>;
  dpiStages: DpiStageCapabilities | null;
  reportRates: ReportRateCapabilities | null;
  /** Characters the name region holds, or null when the format has no name. */
  maxNameLength: number | null;
  /**
   * Whether the format has a bunny-hop byte at all. Kept separate from the
   * stored value: an unwritten byte reads 0xff and decodes to null, which
   * means "never set", not "not supported".
   */
  bunnyHop: boolean;
}

/** The name region is 0x30 bytes of UTF-16LE: 24 units, one kept for the
 * terminator so a full-length name still reads back with a clear end. */
const PROFILE_NAME_BYTES = 0x30;
export const PROFILE_NAME_MAX_CHARS = PROFILE_NAME_BYTES / 2 - 1;

/**
 * Feature 0x2202's lift-off enum: 0 means the sensor has no lift-off control,
 * and the levels count from one. This belongs to the feature, not to a profile
 * format — every device that exposes 0x2202 uses the same numbering.
 *
 * Confirmed twice over: captured from G HUB writing a Pro X Superlight 2
 * profile (02 -> 01 for medium to low, 01 -> 03 for low to high), and matching
 * OpenLogi's Lod enum { NotSupported = 0, Low = 1, Medium = 2, High = 3 }.
 *
 * The driver previously counted from zero, which made "Low" write 0 — a value
 * meaning "unsupported" that the mouse rejects — and reported every level one
 * step too high.
 */
const LOD_ENCODING: Record<LiftOffLevel, number> = { Low: 1, Medium: 2, High: 3 };

/**
 * Applied when the mouse does not report a format, or reports one whose limits
 * were never established.
 *
 * Only two levels are offered because no third was ever confirmed on such a
 * device — not because Low is unreachable. That was the old off-by-one talking:
 * Low used to write 0, which means "no lift-off control", so it always failed.
 */
const DEFAULT_FORMAT_CAPABILITIES: ProfileFormatCapabilities = {
  supportedLods: ["Medium", "High"],
  lodEncoding: LOD_ENCODING,
  // Base v1 has a scalar DPI table, but its sensor-specific conversion and
  // writable range are not verified. Unknown formats therefore offer no edits.
  dpiStages: null,
  // Ceilings are a property of the radio and the USB interface, so they cannot
  // be carried over from another mouse.
  reportRates: null,
  maxNameLength: null,
  bunnyHop: false,
};

const FORMAT_CAPABILITIES: Record<number, ProfileFormatCapabilities> = {
  // Format 1 capture: five scalar slots on a 252-4032 grid in steps of 84.
  1: {
    supportedLods: [],
    lodEncoding: LOD_ENCODING,
    dpiStages: { maxStages: 5, minDpi: 252, maxDpi: 4032, stepDpi: 84 },
    reportRates: { wirelessMaxHz: 1000, wiredMaxHz: 1000 },
    maxNameLength: null,
    bunnyHop: false,
  },
  // LOGAN is shared by G502 generations. The HERO capture advertises the
  // widest observed grid; callers narrow it to the connected sensor's live
  // DPI list so an older 12K G502 is never offered the HERO's 25.6K ceiling.
  2: {
    supportedLods: [],
    lodEncoding: LOD_ENCODING,
    dpiStages: { maxStages: 5, minDpi: 100, maxDpi: 25600, stepDpi: 50 },
    reportRates: { wirelessMaxHz: 1000, wiredMaxHz: 1000 },
    maxNameLength: PROFILE_NAME_MAX_CHARS,
    bunnyHop: false,
  },
  // A G703 on format 3 reported four of five scalar slots, 50-12000 DPI in
  // steps of 50, and 125/250/500/1000 Hz. Name, default-slot DPI, and wired
  // rate writes were applied, confirmed live, and restored.
  3: {
    supportedLods: [],
    lodEncoding: LOD_ENCODING,
    dpiStages: { maxStages: 5, minDpi: 50, maxDpi: 12000, stepDpi: 50 },
    reportRates: { wirelessMaxHz: 1000, wiredMaxHz: 1000 },
    maxNameLength: PROFILE_NAME_MAX_CHARS,
    bunnyHop: false,
  },
  // A G102 LIGHTSYNC on format 4 reported five scalar slots, 50-8000 DPI in
  // steps of 50, and 125/250/500/1000 Hz through the capability collector.
  // Its DPI, rate, and name writes were applied, read back live, and restored.
  4: {
    supportedLods: [],
    lodEncoding: LOD_ENCODING,
    dpiStages: { maxStages: 5, minDpi: 50, maxDpi: 8000, stepDpi: 50 },
    reportRates: { wirelessMaxHz: 1000, wiredMaxHz: 1000 },
    maxNameLength: PROFILE_NAME_MAX_CHARS,
    bunnyHop: false,
  },
  5: {
    supportedLods: [],
    lodEncoding: LOD_ENCODING,
    dpiStages: { maxStages: 5, minDpi: 100, maxDpi: 25600, stepDpi: 50 },
    reportRates: { wirelessMaxHz: 1000, wiredMaxHz: 1000 },
    maxNameLength: PROFILE_NAME_MAX_CHARS,
    bunnyHop: false,
  },
  // Format 10 carries format 5's fields, so it takes the same limits.
  10: {
    supportedLods: [],
    lodEncoding: LOD_ENCODING,
    dpiStages: { maxStages: 5, minDpi: 100, maxDpi: 25600, stepDpi: 50 },
    reportRates: { wirelessMaxHz: 1000, wiredMaxHz: 1000 },
    maxNameLength: PROFILE_NAME_MAX_CHARS,
    bunnyHop: false,
  },
  // Pro X Superlight 2. Three levels, counted from one. Five slots, from the
  // 5x5 stage table in the registration and confirmed against a real profile.
  7: {
    supportedLods: ["Low", "Medium", "High"],
    lodEncoding: LOD_ENCODING,
    dpiStages: { maxStages: 5, minDpi: 100, maxDpi: 32000, stepDpi: 50 },
    // Reported on hardware: the Lightspeed link runs to 8 kHz, the USB cable
    // is a 1 kHz charging connection rather than a full-rate wired mode.
    reportRates: { wirelessMaxHz: 8000, wiredMaxHz: 1000 },
    maxNameLength: PROFILE_NAME_MAX_CHARS,
    bunnyHop: true,
  },
  // Format 8 carries the analog-button block, so it is the PRO X 2 Superstrike
  // format. Confirmed from two user diagnostics, a PRO X 2 and a PRO X 3
  // Superstrike, whose profile sector 1 (raw memory reads) decode to the same
  // five factory stages - 800/1200/1600/2400/3200, all X=Y linked - at the
  // same 2-index + 5x5-byte layout base v6 already uses, matching format 7's
  // geometry exactly. Every stage's stored lift-off byte was 2, which
  // LOD_ENCODING reads as "Medium" - a level the old two-entry list never
  // allowed, so it was simply wrong, not just unconfirmed. The DPI range is
  // the widest grid seen: the PRO X 3's 0x2202 list runs 100-48000 (steps of
  // 1/2/5/10/20/50/100/125/200 across its ranges), stored as plain 16-bit
  // values; callers narrow it to the connected sensor's own list, so an older
  // sensor is never offered the X3's ceiling. Writable as a testing-phase step -
  // see WRITABLE_FORMATS.
  8: {
    supportedLods: ["Low", "Medium", "High"],
    lodEncoding: LOD_ENCODING,
    dpiStages: { maxStages: 5, minDpi: 100, maxDpi: 48000, stepDpi: 50 },
    // Captured behavior: the wireless link reaches 8 kHz while USB is capped
    // at 1 kHz. Transport selection is resolved from HID++ identity data.
    reportRates: { wirelessMaxHz: 8000, wiredMaxHz: 1000 },
    // The name region is part of base v6, which format 8 shares.
    maxNameLength: PROFILE_NAME_MAX_CHARS,
    bunnyHop: true,
  },
};

function greatestCommonDivisor(left: number, right: number): number {
  let a = Math.abs(left);
  let b = Math.abs(right);
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/** Narrows format storage limits to the DPI grid advertised by this sensor. */
export function dpiStageCapabilitiesForOptions(
  formatCapabilities: DpiStageCapabilities | null,
  dpiOptions: readonly number[],
): DpiStageCapabilities | null {
  if (formatCapabilities === null || dpiOptions.length === 0) return formatCapabilities;
  const values = [...new Set(dpiOptions)]
    .filter((value) => Number.isInteger(value) && value > 0)
    .sort((left, right) => left - right);
  if (values.length === 0) return formatCapabilities;
  const stepDpi = values.reduce(greatestCommonDivisor);
  return {
    maxStages: formatCapabilities.maxStages,
    minDpi: values[0],
    maxDpi: values.at(-1)!,
    stepDpi: stepDpi || formatCapabilities.stepDpi,
  };
}

export function capabilitiesForFormat(profileFormatId: number | null | undefined): ProfileFormatCapabilities {
  if (profileFormatId === null || profileFormatId === undefined) return DEFAULT_FORMAT_CAPABILITIES;
  return FORMAT_CAPABILITIES[profileFormatId] ?? DEFAULT_FORMAT_CAPABILITIES;
}

/** Turns a raw 0x2202 lift-off byte back into a level for the given format. */
export function decodeLiftOffLevel(
  raw: number | null | undefined,
  capabilities: ProfileFormatCapabilities,
): LiftOffLevel | null {
  if (raw === null || raw === undefined) return null;
  const level = (Object.keys(capabilities.lodEncoding) as LiftOffLevel[])
    .find((name) => capabilities.lodEncoding[name] === raw);
  // 0 is the feature's "not supported" value, and anything else unmapped is
  // simply unknown. Either way it is reported as no level rather than guessed
  // at — reading 0 as "Low" is how the off-by-one used to hide itself.
  return level ?? null;
}

export interface OnboardProfilesInfo {
  memoryModelId: number;
  profileFormatId: number;
  macroFormatId: number;
  profileCount: number;
  buttonCount: number;
  sectorCount: number;
  sectorSize: number;
}

export interface DirectoryEntry {
  sector: number;
  enabled: boolean;
}

export interface DpiStage {
  x: number;
  y: number;
  /** 0 marks an unused stage; real levels are 1-3 (low/medium/high). */
  lod: number;
}

export interface OnboardProfile {
  sector: number;
  enabled: boolean;
  isCurrent: boolean;
  name: string | null;
  dpiStages: DpiStage[];
  defaultDpiIndex: number | null;
  reportRateWireless: number | null;
  reportRateWired: number | null;
  angleSnapping: boolean | null;
  powerSaveTimeoutSeconds: number | null;
  powerOffTimeoutSeconds: number | null;
  /**
   * Bunny-hop timeout in milliseconds, or 0 when the feature is off. Stored as
   * ms / 10, so G HUB's 100-1000 ms range is 0x0a-0x64 and "off" is 0x00. All
   * three confirmed on hardware; 0xff is unwritten flash and decodes as null.
   */
  bunnyHoppingMs: number | null;
  buttonAssignments: OnboardButtonAssignment[];
  gShiftAssignments: OnboardButtonAssignment[];
  crcValid: boolean;
  /** Raw sector, kept so captures can diff before/after a vendor-app change. */
  raw: Uint8Array;
}

export type LogitechButtonAction =
  | "Disabled" | "Left click" | "Right click" | "Middle click" | "Back" | "Forward"
  | "Tilt left" | "Tilt right" | "Next DPI" | "Previous DPI" | "Cycle DPI"
  | "Default DPI" | "DPI Shift" | "Next profile" | "Previous profile"
  | "Cycle profiles" | "G-Shift" | "Battery indicator"
  | "Toggle performance mode" | "Host button" | "Scroll down" | "Scroll up";

export type DecodedOnboardButtonBinding =
  | { kind: "action"; action: LogitechButtonAction }
  | { kind: "keyboard"; key: number; modifiers: number; label: string }
  | { kind: "consumer"; usage: number; label: string }
  | { kind: "macro"; sector: number; offset: number; label: string }
  | { kind: "custom"; raw: readonly number[]; label: string };

export interface OnboardButtonAssignment {
  button: number;
  action: LogitechButtonAction | "Custom";
  /** Structured decode of keyboard chords, consumer/media usages, macros, and known actions. */
  binding?: DecodedOnboardButtonBinding;
  /** Human-readable description even for keyboard shortcuts, media keys, and macros. */
  label?: string;
  raw: readonly number[];
}

export type LogitechButtonBinding =
  | { kind: "action"; action: LogitechButtonAction }
  | { kind: "keyboard"; key: number; modifiers: number }
  | { kind: "consumer"; usage: number }
  | { kind: "stored"; raw: readonly number[] };

export interface LogitechMacroStep {
  key: number;
  buttons?: number;
  modifiers: number;
  /** Pause before this chord, in milliseconds. */
  delayMs: number;
  /** How long the key stays down, in milliseconds. */
  holdMs?: number;
  /** Pause after the chord is released, in milliseconds. */
  gapMs?: number;
}

export type LogitechMacroKind = "once" | "hold" | "sequence";

export interface LogitechMacroShape {
  kind?: LogitechMacroKind;
  release?: readonly LogitechMacroStep[];
}

const MACRO_WAIT_FOR_RELEASE = 0x01;
const MACRO_REPEAT_WHILE_PRESSED = 0x02;

/** Encodes the HID++ macro format used by G502 onboard-memory sectors. */
export function encodeMacroSector(sectorSize: number, steps: readonly LogitechMacroStep[], shape: LogitechMacroShape = {}): Uint8Array {
  const kind = shape.kind ?? "once";
  if (!["once", "hold", "sequence"].includes(kind)) throw new Error("Toggle macros can't be stored on the mouse.");
  const release = kind === "sequence" ? shape.release ?? [] : [];
  if (!Number.isInteger(sectorSize) || sectorSize < 6 || (!steps.length && !release.length)) {
    throw new Error("The macro sector geometry or sequence is invalid.");
  }
  const records: number[][] = [];
  macroRecords(steps, records);
  if (kind === "hold") records.push([MACRO_REPEAT_WHILE_PRESSED]);
  if (kind === "sequence") {
    records.push([MACRO_WAIT_FOR_RELEASE]);
    macroRecords(release, records);
  }
  records.push([0xff]);
  const length = records.reduce((sum, record) => sum + record.length, 0);
  if (length > sectorSize - 2) throw new Error("That sequence is too long for one onboard macro sector.");
  const result = new Uint8Array(sectorSize).fill(0xff);
  let offset = 0;
  for (const record of records) {
    result.set(record, offset);
    offset += record.length;
  }
  return applyCrc(result);
}

function macroRecords(steps: readonly LogitechMacroStep[], records: number[][]): void {
  for (const step of steps) {
    const buttons = step.buttons ?? 0;
    if (!Number.isInteger(step.key) || step.key < 0 || step.key > 0xff
      || !Number.isInteger(buttons) || buttons < 0 || buttons > 0xffff
      || (step.key > 0) === (buttons > 0)
      || !Number.isInteger(step.modifiers) || step.modifiers < 0 || step.modifiers > 0xff
      || !Number.isInteger(step.delayMs) || step.delayMs < 0 || step.delayMs > 0xffff
      || [step.holdMs ?? 0, step.gapMs ?? 0].some((ms) => !Number.isInteger(ms) || ms < 0 || ms > 0xffff)) {
      throw new Error("The macro contains an invalid key, modifier, or delay.");
    }
    if (step.delayMs > 0) records.push([0x40, step.delayMs >> 8, step.delayMs & 0xff]);
    const modifiers = Array.from({ length: 8 }, (_, bit) => 1 << bit)
      .filter((bit) => (step.modifiers & bit) !== 0);
    for (const modifier of modifiers) records.push([0x43, modifier, 0x00]);
    records.push(buttons ? [0x41, buttons >> 8, buttons & 0xff] : [0x43, 0x00, step.key]);
    if (step.holdMs) records.push([0x40, step.holdMs >> 8, step.holdMs & 0xff]);
    records.push(buttons ? [0x42, buttons >> 8, buttons & 0xff] : [0x44, 0x00, step.key]);
    for (const modifier of modifiers.reverse()) records.push([0x44, modifier, 0x00]);
    if (step.gapMs) records.push([0x40, step.gapMs >> 8, step.gapMs & 0xff]);
  }
}

export function macroJumpTargets(bytes: ArrayLike<number>): number[] | null {
  const targets: number[] = [];
  for (let index = 0; index < bytes.length - 2;) {
    const code = bytes[index]!;
    const size = code === 0xff || code < 0x40 ? 1 : code < 0x60 ? 3 : code < 0x80 ? 5 : 0;
    if (!size || index + size > bytes.length - 2) return null;
    if (size === 5) targets.push((bytes[index + 1]! << 8) | bytes[index + 2]!);
    index += size;
  }
  return targets;
}

export function isBlankSector(bytes: ArrayLike<number>): boolean {
  const all = Array.from(bytes);
  return all.every((byte) => byte === 0x00) || all.every((byte, index) => byte === 0xff || (index === all.length - 1 && byte === 0x00));
}

export function macroSectorOf(raw: ArrayLike<number> | undefined): number | undefined {
  if (!raw || raw[0] !== 0x00 || raw[2] !== 0x00 || !raw[1]) return undefined;
  return raw[1];
}

export function encodeMacroButtonAssignment(
  profile: Uint8Array,
  profileFormatId: number,
  layer: "primary" | "g-shift",
  button: number,
  macroSector: number,
): Uint8Array {
  if (!Number.isInteger(macroSector) || macroSector < 1 || macroSector > 0xff) {
    throw new Error("The macro sector cannot be represented by this profile format.");
  }
  const name = layer === "primary" ? "button_functions" : "g_shift_function";
  const component = componentsForFormat(profileFormatId).find((candidate) => candidate.name === name);
  if (!component || !Number.isInteger(button) || button < 0 || button >= component.size / 4) {
    throw new Error("That button is outside this profile format's assignment table.");
  }
  const result = profile.slice();
  result.set([0x00, macroSector, 0x00, 0x00], component.offset + button * 4);
  return applyCrc(result);
}

export const LOGITECH_BUTTON_ACTIONS: readonly LogitechButtonAction[] = [
  "Disabled", "Left click", "Right click", "Middle click", "Back", "Forward",
  "Tilt left", "Tilt right", "Next DPI", "Previous DPI", "Cycle DPI", "Default DPI",
  "DPI Shift", "Next profile", "Previous profile", "Cycle profiles", "G-Shift", "Battery indicator",
  "Toggle performance mode", "Host button", "Scroll down", "Scroll up",
];

const ACTION_RECORDS: Readonly<Record<LogitechButtonAction, readonly number[]>> = {
  Disabled: [0xff, 0xff, 0xff, 0xff],
  "Left click": [0x80, 0x01, 0x00, 0x01],
  "Right click": [0x80, 0x01, 0x00, 0x02],
  "Middle click": [0x80, 0x01, 0x00, 0x04],
  Back: [0x80, 0x01, 0x00, 0x08],
  Forward: [0x80, 0x01, 0x00, 0x10],
  "Tilt left": [0x90, 0x01, 0x00, 0x00],
  "Tilt right": [0x90, 0x02, 0x00, 0x00],
  "Next DPI": [0x90, 0x03, 0x00, 0x00],
  "Previous DPI": [0x90, 0x04, 0x00, 0x00],
  "Cycle DPI": [0x90, 0x05, 0x00, 0x00],
  "Default DPI": [0x90, 0x06, 0x00, 0x00],
  "DPI Shift": [0x90, 0x07, 0x00, 0x00],
  "Next profile": [0x90, 0x08, 0x00, 0x00],
  "Previous profile": [0x90, 0x09, 0x00, 0x00],
  "Cycle profiles": [0x90, 0x0a, 0x00, 0x00],
  "G-Shift": [0x90, 0x0b, 0x00, 0x00],
  "Battery indicator": [0x90, 0x0c, 0x00, 0x00],
  "Toggle performance mode": [0x90, 0x0e, 0x00, 0x00],
  "Host button": [0x90, 0x0f, 0x00, 0x00],
  "Scroll down": [0x90, 0x10, 0x00, 0x00],
  "Scroll up": [0x90, 0x11, 0x00, 0x00],
};

/**
 * Decodes a 4-byte onboard-profile button record into its structured action,
 * keyboard chord, HID consumer usage, macro sector pointer, or custom bytes.
 */
export function decodeOnboardButtonBinding(raw: readonly number[]): DecodedOnboardButtonBinding {
  const knownAction = (Object.entries(ACTION_RECORDS) as Array<[LogitechButtonAction, readonly number[]]>)
    .find(([, record]) => record.every((value, index) => value === raw[index]))?.[0];
  if (knownAction) return { kind: "action", action: knownAction };

  if (raw[0] === 0x80 && raw[1] === 0x02) {
    const modifiers = raw[2] ?? 0;
    const key = raw[3] ?? 0;
    return { kind: "keyboard", key, modifiers, label: formatLogitechKeyChord(modifiers, key) };
  }
  if (raw[0] === 0x80 && raw[1] === 0x03) {
    const usage = ((raw[2] ?? 0) << 8) | (raw[3] ?? 0);
    return { kind: "consumer", usage, label: logitechConsumerUsageName(usage) };
  }
  const sector = macroSectorOf(raw);
  if (sector) return { kind: "macro", sector, offset: raw[3] ?? 0, label: `Macro (sector ${sector})` };
  const hex = raw.map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
  return { kind: "custom", raw: [...raw], label: `Custom (${hex})` };
}

function decodeButtonAssignments(bytes: Uint8Array, component: ComponentSpec): OnboardButtonAssignment[] {
  const result: OnboardButtonAssignment[] = [];
  for (let button = 0; button < component.size / 4; button += 1) {
    const raw = [...bytes.slice(component.offset + button * 4, component.offset + button * 4 + 4)];
    if (raw.length < 4) break;
    const binding = decodeOnboardButtonBinding(raw);
    const action = binding.kind === "action" ? binding.action : "Custom";
    const label = binding.kind === "action" ? binding.action : binding.label;
    result.push({ button, action, binding, label, raw });
  }
  return result;
}

export function encodeButtonAssignment(
  sector: Uint8Array,
  profileFormatId: number,
  layer: "primary" | "g-shift",
  button: number,
  binding: LogitechButtonAction | LogitechButtonBinding,
): Uint8Array {
  const name = layer === "primary" ? "button_functions" : "g_shift_function";
  const component = componentsForFormat(profileFormatId).find((candidate) => candidate.name === name);
  if (!component || !Number.isInteger(button) || button < 0 || button >= component.size / 4) {
    throw new Error("That button is outside this profile format's assignment table.");
  }
  const normalized: LogitechButtonBinding = typeof binding === "string"
    ? { kind: "action", action: binding }
    : binding;
  if (normalized.kind === "stored" && (normalized.raw.length !== 4 || normalized.raw.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 0xff))) {
    throw new Error("A stored button record is four bytes.");
  }
  const record = normalized.kind === "action"
    ? ACTION_RECORDS[normalized.action]
    : normalized.kind === "stored"
      ? normalized.raw
      : normalized.kind === "keyboard"
        ? [0x80, 0x02, normalized.modifiers & 0xff, normalized.key & 0xff]
        : [0x80, 0x03, (normalized.usage >> 8) & 0xff, normalized.usage & 0xff];
  const result = sector.slice();
  result.set(record, component.offset + button * 4);
  return applyCrc(result);
}

/** Report-rate bytes index this table, matching 0x8061's ordering. */
const REPORT_RATE_HZ = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

/**
 * Field offsets per profile format. Formats 1-5 use the v1 base, 6-8 the v6
 * base; only the fields the UI reads are listed here.
 */
interface ProfileLayout {
  reportRateWireless: number | null;
  reportRateWired: number | null;
  /** Start of the DPI block: two index bytes, then five 5-byte stages. */
  dpi: number | null;
  /** A second table of five little-endian Y values, on formats that store the axes apart from base v6. */
  dpiY: number | null;
  angleSnapping: number;
  powerSaveTimeout: number | null;
  powerOffTimeout: number | null;
  profileName: number;
  /** Only formats 7+ register this component. */
  bunnyHopping: number | null;
}

const LAYOUT_V1: ProfileLayout = {
  // Formats 1-5 store one shared report interval, regardless of transport.
  reportRateWireless: 0x00,
  reportRateWired: 0x00,
  dpi: 0x01,
  dpiY: null,
  angleSnapping: 0x11,
  powerSaveTimeout: 0x1c,
  powerOffTimeout: 0x1e,
  profileName: 0xa0,
  bunnyHopping: null,
};

const LAYOUT_V6: ProfileLayout = {
  reportRateWireless: 0x00,
  reportRateWired: 0x01,
  dpi: 0x02,
  dpiY: null,
  angleSnapping: 0x22,
  powerSaveTimeout: 0x2c,
  powerOffTimeout: 0x2e,
  profileName: 0xa0,
  bunnyHopping: null,
};

export function layoutForFormat(profileFormatId: number): ProfileLayout {
  const base = isBaseV6(profileFormatId) ? LAYOUT_V6 : LAYOUT_V1;
  return {
    ...base,
    // Format 10 keeps X where base v1 does and Y here. A G502 X PLUS ran 1500 x 800
    // while only the X table held 1500; the Y table held 800 in that slot.
    dpiY: profileFormatId === 10 ? 0x56 : null,
    bunnyHopping: isBaseV6(profileFormatId) && profileFormatId >= 7 ? 0x25 : null,
  };
}

export interface ComponentSpec {
  offset: number;
  size: number;
  name: string;
}

const COMPONENTS_V1: ComponentSpec[] = [
  { offset: 0x00, size: 1, name: "report_rate" },
  { offset: 0x01, size: 0x0c, name: "dpi_v1" },
  { offset: 0x0d, size: 3, name: "color" },
  { offset: 0x10, size: 1, name: "power_mode" },
  { offset: 0x11, size: 1, name: "angle_snapping" },
  { offset: 0x1c, size: 2, name: "power_save_timeout" },
  { offset: 0x1e, size: 2, name: "power_off_timeout" },
  { offset: 0x20, size: 0x40, name: "button_functions" },
  { offset: 0x60, size: 0x40, name: "g_shift_function" },
  { offset: 0xa0, size: 0x30, name: "profile_name" },
];

const COMPONENTS_V6: ComponentSpec[] = [
  { offset: 0x00, size: 1, name: "report_rate_wireless" },
  { offset: 0x01, size: 1, name: "report_rate_wired" },
  { offset: 0x02, size: 0x1b, name: "dpi_v6" },
  { offset: 0x1d, size: 4, name: "dpi_delta" },
  { offset: 0x21, size: 1, name: "power_mode" },
  { offset: 0x22, size: 1, name: "angle_snapping" },
  { offset: 0x23, size: 2, name: "write_counter" },
  { offset: 0x2c, size: 2, name: "power_save_timeout" },
  { offset: 0x2e, size: 2, name: "power_off_timeout" },
  { offset: 0x30, size: 0x30, name: "button_functions" },
  { offset: 0x70, size: 0x30, name: "g_shift_function" },
  { offset: 0xa0, size: 0x30, name: "profile_name" },
  { offset: 0xd0, size: 0x0b, name: "lighting cluster_0_active" },
  { offset: 0xdb, size: 0x0b, name: "lighting cluster_1_active" },
  { offset: 0xe6, size: 0x0b, name: "lighting cluster_0_passive" },
  { offset: 0xf1, size: 0x0b, name: "lighting cluster_1_passive" },
  { offset: 0xfc, size: 1, name: "lighting_flag" },
];

const BUNNY_HOPPING: ComponentSpec = { offset: 0x25, size: 1, name: "bunny_hopping" };
const ANALOG_BUTTON: ComponentSpec = { offset: 0x26, size: 6, name: "analog_button" };

/** One primary button's HITS settings as the profile stores them. */
export interface AnalogButtonProfileValues {
  actuation: number;
  rapidTrigger: number;
  haptics: number;
  rapidTriggerEnabled: boolean;
}

const ANALOG_BUTTON_COUNT = 2;
const ANALOG_BUTTON_BYTES = 3;

/**
 * HITS settings held in a format 8+ profile's `analog_button` block (offset
 * 0x26, one three-byte entry per primary button). The bytes are the live 0x1B0C
 * values verbatim: [actuation << 2, rapid trigger << 2 | on, haptics << 2].
 *
 * This copy is what the mouse loads at power-on. Writing only the live feature
 * changes the working values, which a power cycle discards - a PRO X 3
 * Superstrike booted back to the stored 5 / 2 (off) / 3 after every live-only
 * change, and its stored block never changed in three captures.
 */
export function decodeAnalogButtons(
  sector: Uint8Array,
  profileFormatId: number,
): AnalogButtonProfileValues[] | null {
  if (!isBaseV6(profileFormatId) || profileFormatId < 8) return null;
  return Array.from({ length: ANALOG_BUTTON_COUNT }, (_, button) => {
    const base = ANALOG_BUTTON.offset + button * ANALOG_BUTTON_BYTES;
    return {
      actuation: (sector[base] ?? 0) >> 2,
      rapidTrigger: (sector[base + 1] ?? 0) >> 2,
      haptics: (sector[base + 2] ?? 0) >> 2,
      rapidTriggerEnabled: ((sector[base + 1] ?? 0) & 0x01) === 1,
    };
  });
}

/**
 * Writes HITS settings for the named primary buttons into a copy of the
 * profile, leaving every other byte alone. A button whose `rapidTriggerEnabled`
 * is left out keeps its stored on/off bit.
 */
export function encodeAnalogButtons(
  sector: Uint8Array,
  profileFormatId: number,
  buttons: ReadonlyArray<{
    button: number;
    actuation: number;
    rapidTrigger: number;
    haptics: number;
    rapidTriggerEnabled?: boolean;
  }>,
): Uint8Array {
  if (!isBaseV6(profileFormatId) || profileFormatId < 8) throw new Error("This profile format has no analog button settings.");
  const result = sector.slice();
  for (const entry of buttons) {
    if (!Number.isInteger(entry.button) || entry.button < 0 || entry.button >= ANALOG_BUTTON_COUNT) {
      throw new Error("Analog button settings exist for the left and right primary buttons only.");
    }
    for (const value of [entry.actuation, entry.rapidTrigger, entry.haptics]) {
      // Each value is stored in bits 7..2, so it has six bits.
      if (!Number.isInteger(value) || value < 0 || value > 0x3f) {
        throw new Error("An analog button setting is outside what the profile can store.");
      }
    }
    const base = ANALOG_BUTTON.offset + entry.button * ANALOG_BUTTON_BYTES;
    const enabledBit = entry.rapidTriggerEnabled === undefined
      ? (result[base + 1] ?? 0) & 0x01
      : entry.rapidTriggerEnabled ? 1 : 0;
    result[base] = entry.actuation << 2;
    result[base + 1] = (entry.rapidTrigger << 2) | enabledBit;
    result[base + 2] = entry.haptics << 2;
  }
  return applyCrc(result);
}

export function componentsForFormat(profileFormatId: number): ComponentSpec[] {
  const v6 = isBaseV6(profileFormatId);
  const components = v6 ? [...COMPONENTS_V6] : [...COMPONENTS_V1];
  if (profileFormatId === 10) {
    // The Y-DPI table sits inside base v1's button table, which therefore ends at 13 buttons.
    const index = components.findIndex((component) => component.name === "button_functions");
    components[index] = { ...components[index]!, size: 0x34 };
    components.push({ offset: 0x56, size: 0x0a, name: "dpi_y" });
  }
  if (v6 && profileFormatId >= 7) components.push(BUNNY_HOPPING);
  if (v6 && profileFormatId >= 8) components.push(ANALOG_BUTTON);
  return components.sort((left, right) => left.offset - right.offset);
}

/**
 * Names the field a byte belongs to, so a diff reads as "dpi_v6 +2" rather
 * than a bare offset. Returns null for bytes no component claims.
 */
export function describeOffset(profileFormatId: number, offset: number, sectorSize = 255): string | null {
  if (offset >= sectorSize - 2) return "checksum";
  const owner = componentsForFormat(profileFormatId)
    .find((component) => offset >= component.offset && offset < component.offset + component.size);
  return owner ? `${owner.name} +${offset - owner.offset}` : null;
}

export function parseProfilesInfo(reply: Uint8Array): OnboardProfilesInfo {
  return {
    memoryModelId: reply[3] ?? 0,
    profileFormatId: reply[4] ?? 0,
    macroFormatId: reply[5] ?? 0,
    profileCount: reply[6] ?? 0,
    buttonCount: reply[8] ?? 0,
    sectorCount: reply[9] ?? 0,
    sectorSize: ((reply[10] ?? 0) << 8) | (reply[11] ?? 0),
  };
}

/** Directory entries are 4 bytes: sector (big-endian), enabled, reserved. */
export function parseDirectory(bytes: Uint8Array): DirectoryEntry[] {
  const entries: DirectoryEntry[] = [];
  for (let offset = 0; offset + 4 <= bytes.length; offset += 4) {
    const sector = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (sector === 0xffff || sector === 0x0000) break;
    entries.push({ sector, enabled: bytes[offset + 2] === 0x01 });
  }
  return entries;
}

/** CRC-16/CCITT-FALSE over everything but the trailing two checksum bytes. */
export function profileCrc(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let index = 0; index < bytes.length - 2; index += 1) {
    crc ^= (bytes[index] ?? 0) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function storedCrc(bytes: Uint8Array): number {
  return ((bytes[bytes.length - 2] ?? 0) << 8) | (bytes[bytes.length - 1] ?? 0);
}

/** Writes the checksum into the last two bytes, big-endian. */
export function applyCrc(bytes: Uint8Array): Uint8Array {
  const crc = profileCrc(bytes);
  bytes[bytes.length - 2] = (crc >> 8) & 0xff;
  bytes[bytes.length - 1] = crc & 0xff;
  return bytes;
}

/**
 * Complete factory profile captured after G HUB/Onboard Memory Manager's
 * "reset all profiles" action on profile format 7. This is intentionally an
 * exact sector image rather than a list of guessed defaults: it resets button
 * assignments, G-Shift, lighting and currently-undecoded fields as well as the
 * settings OpenMouse exposes in the UI.
 */
const FACTORY_PROFILE_FORMAT_7 = `
  03 03 00 00 20 03 20 03 02 b0 04 b0 04 02 40 06
  40 06 02 60 09 60 09 02 80 0c 80 0c 02 00 00 00
  00 ff 00 ff ff ff ff ff ff ff ff ff 3c 00 2c 01
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  03 00 00 00 00 00 1f 40 00 00 00 03 00 00 00 00
  00 1f 40 00 00 00 03 00 00 00 00 00 1f 40 32 00
  00 03 00 00 00 00 00 1f 40 32 00 00 03 84 db
`;

/**
 * Complete factory profile for format 8 (PRO X 3 SUPERSTRIKE), captured over USB
 * while G HUB reset every profile: all five profile sectors received this exact
 * image, CRC 0x2a38. It includes the HITS defaults (actuation 5, rapid trigger 2
 * off, haptics 3).
 */
const FACTORY_PROFILE_FORMAT_8 = `
  03 03 00 00 20 03 20 03 02 b0 04 b0 04 02 40 06
  40 06 02 60 09 60 09 02 80 0c 80 0c 02 00 00 00
  00 ff 00 ff ff ff 14 08 0c 14 08 0c 3c 00 2c 01
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  03 00 00 00 00 00 1f 40 00 00 00 03 00 00 00 00
  00 1f 40 00 00 00 03 00 00 00 00 00 1f 40 32 00
  00 03 00 00 00 00 00 1f 40 32 00 00 03 2a 38
`;

const FACTORY_PROFILES: Record<number, string> = {
  7: FACTORY_PROFILE_FORMAT_7,
  8: FACTORY_PROFILE_FORMAT_8,
};

/** Returns a fresh, CRC-valid factory sector only for a captured geometry. */
export function factoryProfileForFormat(profileFormatId: number, sectorSize: number): Uint8Array | null {
  if (!supportsFactoryReset(profileFormatId) || sectorSize !== 255) return null;
  return Uint8Array.from(
    FACTORY_PROFILES[profileFormatId].trim().split(/\s+/),
    (byte) => Number.parseInt(byte, 16),
  );
}

/** Profile sectors a format 8 mouse ships with: 1 to 5, as G HUB's reset left them. */
const FACTORY_DIRECTORY_SECTORS_FORMAT_8 = [1, 2, 3, 4, 5];

/**
 * The directory (sector 0) of a factory mouse: every profile listed, only the
 * first enabled, rest of the sector erased. Captured from G HUB's reset on a
 * PRO X 3 SUPERSTRIKE (CRC 0x4037); only captured for format 8.
 */
export function factoryDirectoryForFormat(profileFormatId: number, sectorSize: number): Uint8Array | null {
  if (profileFormatId !== 8 || sectorSize !== 255) return null;
  const directory = new Uint8Array(sectorSize).fill(0xff);
  FACTORY_DIRECTORY_SECTORS_FORMAT_8.forEach((sector, index) => {
    directory.set([sector >> 8, sector & 0xff, index === 0 ? 0x01 : 0x00, 0xff], index * 4);
  });
  return applyCrc(directory);
}

/**
 * True when a directory sector lists no profiles at all, as on a mouse G HUB
 * has never linked. Erased flash reads 0xffff; a first entry of 0x0000 is the
 * other terminator parseDirectory stops on.
 */
export function isBlankDirectory(sector: Uint8Array): boolean {
  return sector.length >= 4 && parseDirectory(sector).length === 0;
}

/**
 * Returns a copy of the directory sector with one profile's enabled flag
 * changed and the checksum recomputed. Every other byte is carried through
 * untouched, so unknown directory fields survive.
 */
export function setDirectoryEnabled(sector: Uint8Array, profileSector: number, enabled: boolean): Uint8Array {
  const updated = sector.slice();
  for (let offset = 0; offset + 4 <= updated.length; offset += 4) {
    const entry = ((updated[offset] ?? 0) << 8) | (updated[offset + 1] ?? 0);
    if (entry === 0xffff || entry === 0x0000) break;
    if (entry === profileSector) {
      updated[offset + 2] = enabled ? 0x01 : 0x00;
      return applyCrc(updated);
    }
  }
  throw new Error(`Profile sector ${profileSector} is not listed in the directory.`);
}

function readUint16LE(bytes: Uint8Array, offset: number): number | null {
  const low = bytes[offset];
  const high = bytes[offset + 1];
  if (low === undefined || high === undefined) return null;
  const value = low | (high << 8);
  // Unwritten flash reads as 0xffff.
  return value === 0xffff ? null : value;
}

/** Profile names are UTF-16LE, despite the library calling them "utf8". */
function decodeName(bytes: Uint8Array, offset: number): string | null {
  const slice = bytes.slice(offset, offset + 0x30);
  if (slice.length === 0 || slice.every((byte) => byte === 0xff)) return null;
  const text = new TextDecoder("utf-16le").decode(slice).split("\0")[0].trim();
  return text.length > 0 ? text : null;
}

function decodeDpi(bytes: Uint8Array, offset: number): { stages: DpiStage[]; defaultIndex: number | null } {
  const defaultIndex = bytes[offset] ?? null;
  const stages: DpiStage[] = [];
  for (let stage = 0; stage < 5; stage += 1) {
    const base = offset + 2 + stage * 5;
    const x = readUint16LE(bytes, base);
    const y = readUint16LE(bytes, base + 2);
    const lod = bytes[base + 4];
    if (x === null || y === null || lod === undefined || x === 0) continue;
    stages.push({ x, y, lod });
  }
  return { stages, defaultIndex: defaultIndex === 0xff ? null : defaultIndex };
}

/** Base v1 stores one little-endian DPI value per slot, without LOD; format 10 adds a Y table (`yOffset`). */
function decodeLegacyDpi(bytes: Uint8Array, offset: number, yOffset: number | null = null): { stages: DpiStage[]; defaultIndex: number | null } {
  const rawDefaultIndex = bytes[offset];
  const stages: DpiStage[] = [];
  // Empty slots are dropped, so the stored default is translated to its place among the rest.
  let defaultIndex: number | null = null;
  for (let stage = 0; stage < DPI_STAGE_SLOTS; stage += 1) {
    const dpi = readUint16LE(bytes, offset + 2 + stage * 2);
    if (dpi === null || dpi === 0) continue;
    const y = yOffset === null ? null : readUint16LE(bytes, yOffset + stage * 2);
    if (stage === rawDefaultIndex) defaultIndex = stages.length;
    stages.push({ x: dpi, y: y || dpi, lod: 0 });
  }
  return { stages, defaultIndex };
}

function decodeReportRate(bytes: Uint8Array, offset: number | null): number | null {
  if (offset === null) return null;
  const raw = bytes[offset];
  return raw === undefined || raw === 0xff ? null : REPORT_RATE_HZ[raw] ?? null;
}

/** Formats 1-5 store the USB polling interval in milliseconds. */
function decodeLegacyReportRate(bytes: Uint8Array, offset: number | null): number | null {
  if (offset === null) return null;
  const intervalMs = bytes[offset];
  if (intervalMs === undefined || intervalMs === 0xff || intervalMs === 0) return null;
  const hz = 1000 / intervalMs;
  return Number.isInteger(hz) ? hz : null;
}

/**
 * USB transport ids (from the mouse's own HID++ identity, so they hold whether
 * it is on the cable, on its receiver or on Bluetooth) whose cable carries the
 * full report-rate range instead of the 1 kHz the rest of the format is capped
 * at. The cap belongs to a product's USB interface, not to its profile format:
 * the PRO X 2 Superstrike (C0A8) and PRO X 3 Superstrike (C0A9) share format 8,
 * but a PRO X 3 diagnostic taken on the cable shows its 0x8061 feature
 * advertising all seven rates through 8000 Hz (mask 0x7f) - the same mask it
 * reports wirelessly - and G HUB offers 8 kHz on the cable. The PRO X 2's
 * cable stays at its captured 1 kHz until it shows the same.
 */
const FULL_RATE_USB_TRANSPORT_IDS: ReadonlySet<string> = new Set(["C0A9"]);

/**
 * The report-rate ceilings for a mouse: the format's, with the cable lifted to
 * the wireless ceiling for a product known to run the full range over USB.
 */
export function reportRateCapabilitiesFor(
  profileFormatId: number | null | undefined,
  usbTransportId: string | null | undefined,
): ReportRateCapabilities | null {
  const capabilities = capabilitiesForFormat(profileFormatId).reportRates;
  if (!capabilities || !usbTransportId || !FULL_RATE_USB_TRANSPORT_IDS.has(usbTransportId.toUpperCase())) {
    return capabilities;
  }
  return { ...capabilities, wiredMaxHz: capabilities.wirelessMaxHz };
}

/** Rates the byte can index, filtered to the ceiling for that connection. */
export function reportRatesFor(
  capabilities: ReportRateCapabilities | null,
  link: "wireless" | "wired",
): number[] {
  if (!capabilities) return [];
  const ceiling = link === "wired" ? capabilities.wiredMaxHz : capabilities.wirelessMaxHz;
  return REPORT_RATE_HZ.filter((rate) => rate <= ceiling);
}

/**
 * Intersects format storage support with the rates advertised by the active
 * hardware link. Legacy formats share one interval byte, so their live list
 * applies to the whole profile; v6 formats retain the captured limit for the
 * inactive link because the mouse cannot advertise that link while disconnected.
 */
export function reportRatesForDevice(
  capabilities: ReportRateCapabilities | null,
  link: "wireless" | "wired",
  liveRates: readonly number[],
  activeLink: "wireless" | "wired",
  sharedInterval: boolean,
): number[] {
  const storedRates = reportRatesFor(capabilities, link);
  if (!sharedInterval && link !== activeLink) return storedRates;
  return storedRates.filter((rate) => liveRates.includes(rate));
}

export function validateReportRate(
  hz: number,
  capabilities: ReportRateCapabilities | null,
  link: "wireless" | "wired",
): string | null {
  const allowed = reportRatesFor(capabilities, link);
  if (allowed.length === 0) return "Report rates are not known for this profile format.";
  if (!allowed.includes(hz)) {
    return `${link === "wired" ? "Wired" : "Wireless"} report rate must be one of ${allowed.join(", ")} Hz.`;
  }
  return null;
}

/**
 * Returns a copy of the sector with one connection's report rate replaced and
 * the checksum reapplied. The two links are stored separately, so setting one
 * leaves the other alone.
 */
export function encodeReportRate(
  sector: Uint8Array,
  profileFormatId: number,
  link: "wireless" | "wired",
  hz: number,
  capabilitiesOverride?: ReportRateCapabilities | null,
): Uint8Array {
  const capabilities = capabilitiesOverride === undefined
    ? capabilitiesForFormat(profileFormatId).reportRates
    : capabilitiesOverride;
  const invalid = validateReportRate(hz, capabilities, link);
  if (invalid) throw new Error(invalid);
  const layout = layoutForFormat(profileFormatId);
  const offset = link === "wired" ? layout.reportRateWired : layout.reportRateWireless;
  if (offset === null) throw new Error("This profile format has no report-rate setting.");

  const result = sector.slice();
  // Base v1 (formats 1-5) stores the USB polling interval in milliseconds, the
  // same encoding legacy 0x8060 uses; base v6 and later index the rate table
  // 0x8061 shares. Writing the wrong one would read back as another rate.
  result[offset] = !isBaseV6(profileFormatId)
    ? Math.round(1000 / hz)
    : REPORT_RATE_HZ.indexOf(hz as (typeof REPORT_RATE_HZ)[number]);
  return applyCrc(result);
}

/** Returns why a profile name cannot be stored, or null when it fits. */
export function validateProfileName(name: string, maxLength: number | null): string | null {
  if (maxLength === null) return "This profile format has no name field.";
  const trimmed = name.trim();
  if (trimmed.length === 0) return "Enter a profile name.";
  if (trimmed.length > maxLength) return `Profile names are at most ${maxLength} characters.`;
  // The region is UTF-16 code units, so anything outside the BMP takes two of
  // them and would be cut in half by the length check above.
  if ([...trimmed].some((character) => (character.codePointAt(0) ?? 0) > 0xffff)) {
    return "Profile names cannot contain emoji or other characters outside the basic range.";
  }
  return null;
}

/**
 * Returns a copy of the sector with the profile name replaced and the checksum
 * reapplied. The region is zero-filled first so a shorter name cannot leave the
 * tail of the previous one behind it.
 */
export function encodeProfileName(
  sector: Uint8Array,
  profileFormatId: number,
  name: string,
  maxLengthOverride?: number | null,
): Uint8Array {
  const maxLength = maxLengthOverride === undefined
    ? capabilitiesForFormat(profileFormatId).maxNameLength
    : maxLengthOverride;
  const invalid = validateProfileName(name, maxLength);
  if (invalid) throw new Error(invalid);
  const offset = layoutForFormat(profileFormatId).profileName;

  const result = sector.slice();
  result.fill(0, offset, offset + PROFILE_NAME_BYTES);
  const trimmed = name.trim();
  for (let index = 0; index < trimmed.length; index += 1) {
    const code = trimmed.charCodeAt(index);
    result[offset + index * 2] = code & 0xff;
    result[offset + index * 2 + 1] = (code >> 8) & 0xff;
  }
  return applyCrc(result);
}

export const BUNNY_HOP_LIMITS = { minMs: 100, maxMs: 1000, stepMs: 10 } as const;

/**
 * Returns why a bunny-hop time is invalid, or null when it is acceptable.
 * The byte stores ms / 10, so anything off-step cannot be represented.
 */
export function validateBunnyHoppingMs(milliseconds: number): string | null {
  if (!Number.isFinite(milliseconds) || !Number.isInteger(milliseconds)) {
    return "Enter a whole number of milliseconds.";
  }
  if (milliseconds % BUNNY_HOP_LIMITS.stepMs !== 0) {
    return `Bunny hop time must be a multiple of ${BUNNY_HOP_LIMITS.stepMs} ms.`;
  }
  if (milliseconds === 0) return null; // off
  if (milliseconds < BUNNY_HOP_LIMITS.minMs || milliseconds > BUNNY_HOP_LIMITS.maxMs) {
    return `Bunny hop time must be between ${BUNNY_HOP_LIMITS.minMs} and ${BUNNY_HOP_LIMITS.maxMs} ms, or off.`;
  }
  return null;
}

/** The stage table always has room for five records; how many a format allows
 * is a per-format limit, so this is only the size of the region to clear. */
const DPI_STAGE_SLOTS = 5;

export interface DpiStagePlan {
  /** One entry per slot the user wants, within the format's limit. */
  stages: DpiStage[];
  /** Which slot the mouse starts on, as an index into `stages`. */
  defaultIndex: number;
}

/**
 * Returns why a stage plan cannot be written to this format, or null when it
 * is writable. Every limit comes from the format, so an older mouse holding
 * fewer slots or a narrower DPI range is checked against its own numbers.
 */
export function validateDpiStagePlan(
  plan: DpiStagePlan,
  capabilities: DpiStageCapabilities | null,
  legacyScalar = false,
  separateY = false,
): string | null {
  if (capabilities === null) {
    return "DPI slots are not known for this profile format.";
  }
  const { maxStages, minDpi, maxDpi, stepDpi } = capabilities;
  if (plan.stages.length < 1 || plan.stages.length > maxStages) {
    return `This profile holds 1 to ${maxStages} DPI slots.`;
  }
  if (!Number.isInteger(plan.defaultIndex) || plan.defaultIndex < 0 || plan.defaultIndex >= plan.stages.length) {
    return "The default slot must be one of the slots in use.";
  }
  for (const [index, stage] of plan.stages.entries()) {
    for (const [axis, value] of [["X", stage.x], ["Y", stage.y]] as const) {
      if (!Number.isInteger(value) || value < minDpi || value > maxDpi) {
        return `Slot ${index + 1} ${axis} DPI must be between ${minDpi} and ${maxDpi}.`;
      }
      if (value % stepDpi !== 0) {
        return `Slot ${index + 1} ${axis} DPI must be a multiple of ${stepDpi}.`;
      }
    }
    if (legacyScalar) {
      if (!separateY && stage.x !== stage.y) return `Slot ${index + 1} must use the same X and Y DPI.`;
      // Lift-off is not stored here and the writer ignores it, so UI defaults must not fail the flash.
    } else if (!Number.isInteger(stage.lod) || stage.lod < 1 || stage.lod > 3) {
      // 0 is the "unused stage" marker on formats with per-stage lift-off.
      return `Slot ${index + 1} has an invalid lift-off level.`;
    }
  }
  return null;
}

/**
 * Levels as stored inside a stage record, where 0 means the stage is unused.
 * This is a property of the record itself, so it does not vary with whatever
 * encoding feature 0x2202 happens to use on a given format.
 */
export const PROFILE_STAGE_LOD: Record<LiftOffLevel, number> = { Low: 1, Medium: 2, High: 3 };

export function stageLodLevel(lod: number): LiftOffLevel | null {
  return (Object.keys(PROFILE_STAGE_LOD) as LiftOffLevel[])
    .find((level) => PROFILE_STAGE_LOD[level] === lod) ?? null;
}

/** Snaps a typed DPI onto the step and into the range the format allows. */
export function clampDpi(value: number, capabilities: DpiStageCapabilities): number {
  const { minDpi, maxDpi, stepDpi } = capabilities;
  if (!Number.isFinite(value)) return minDpi;
  const stepped = Math.round(value / stepDpi) * stepDpi;
  return Math.min(maxDpi, Math.max(minDpi, stepped));
}

/**
 * Returns a copy of the sector with the DPI stage table replaced and the
 * checksum reapplied. Slots past the plan are zeroed, which is how the vendor
 * marks a stage unused, so the slot count is simply how many stages are set.
 */
export function encodeDpiStages(
  sector: Uint8Array,
  profileFormatId: number,
  plan: DpiStagePlan,
  capabilitiesOverride?: DpiStageCapabilities | null,
  /**
   * False on hardware where the per-stage lift-off byte is unverified (see
   * isLodWritableForProduct): the stage's x/y still get the plan's values,
   * but its lift-off byte is left exactly as read rather than overwritten,
   * since this format may not have lift-off storage there at all.
   */
  writeLod = true,
): Uint8Array {
  const legacyScalar = !isBaseV6(profileFormatId);
  const capabilities = capabilitiesOverride === undefined
    ? capabilitiesForFormat(profileFormatId).dpiStages
    : capabilitiesOverride;
  const layout = layoutForFormat(profileFormatId);
  const invalid = validateDpiStagePlan(plan, capabilities, legacyScalar, layout.dpiY !== null);
  if (invalid) throw new Error(invalid);
  if (layout.dpi === null) throw new Error("This profile format has no DPI stages.");

  const result = sector.slice();
  result[layout.dpi] = plan.defaultIndex;
  // 0x03 is the g-shift index. It is left alone unless it now points past the
  // slots in use, in which case it would select a zeroed stage.
  const gShift = result[layout.dpi + 1] ?? 0;
  if (gShift >= plan.stages.length) result[layout.dpi + 1] = plan.defaultIndex;

  if (legacyScalar) {
    for (let stage = 0; stage < DPI_STAGE_SLOTS; stage += 1) {
      writeUint16LE(result, layout.dpi + 2 + stage * 2, plan.stages[stage]?.x ?? 0);
      // An unused slot's Y is left as read: the zero in X is what disables the slot.
      const y = plan.stages[stage]?.y;
      if (layout.dpiY !== null && y !== undefined) writeUint16LE(result, layout.dpiY + stage * 2, y);
    }
    return applyCrc(result);
  }

  for (let stage = 0; stage < DPI_STAGE_SLOTS; stage += 1) {
    const base = layout.dpi + 2 + stage * 5;
    const entry = plan.stages[stage];
    if (!entry) {
      result[base] = 0; result[base + 1] = 0;
      result[base + 2] = 0; result[base + 3] = 0;
      if (writeLod) result[base + 4] = 0;
      continue;
    }
    writeUint16LE(result, base, entry.x);
    writeUint16LE(result, base + 2, entry.y);
    if (writeLod) result[base + 4] = entry.lod;
  }
  return applyCrc(result);
}

/**
 * Snaps a typed bunny-hop time into the range and step the byte can hold.
 * A number field only enforces min/max/step for its spinner, so a typed value
 * has to be corrected here instead of being rejected.
 */
export function clampBunnyHopMs(milliseconds: number): number {
  const { minMs, maxMs, stepMs } = BUNNY_HOP_LIMITS;
  if (!Number.isFinite(milliseconds)) return minMs;
  const stepped = Math.round(milliseconds / stepMs) * stepMs;
  return Math.min(maxMs, Math.max(minMs, stepped));
}

/** Stored as ms / 10: G HUB's 100-1000 ms range is 0x0a-0x64. */
function decodeBunnyHoppingMs(bytes: Uint8Array, offset: number | null): number | null {
  if (offset === null) return null;
  const raw = bytes[offset];
  return raw === undefined || raw === 0xff ? null : raw * 10;
}

function writeUint16LE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >> 8) & 0xff;
}

/**
 * Rebuilds `before` with every field we can encode set to the value found in
 * `after`, then fixes the checksum.
 *
 * This is how a write path is proven without writing: if the result is
 * byte-identical to what the vendor software actually produced, our encoding,
 * offsets and CRC are all correct. Any byte that differs is something we either
 * model wrongly or cannot write yet.
 */
export function reproduceProfile(before: Uint8Array, after: Uint8Array, profileFormatId: number): Uint8Array {
  const layout = layoutForFormat(profileFormatId);
  const result = before.slice();
  const legacyLayout = !isBaseV6(profileFormatId);
  const isErased = (offset: number, size: number): boolean =>
    after.slice(offset, offset + size).every((byte) => byte === 0xff);

  const copyRate = (offset: number | null): void => {
    if (offset === null) return;
    const hz = legacyLayout ? decodeLegacyReportRate(after, offset) : decodeReportRate(after, offset);
    if (hz === null) return;
    if (legacyLayout) result[offset] = 1000 / hz;
    else {
      const index = REPORT_RATE_HZ.indexOf(hz as (typeof REPORT_RATE_HZ)[number]);
      if (index >= 0) result[offset] = index;
    }
  };
  copyRate(layout.reportRateWireless);
  copyRate(layout.reportRateWired);

  if (layout.dpi !== null) {
    const dpi = legacyLayout ? decodeLegacyDpi(after, layout.dpi, layout.dpiY) : decodeDpi(after, layout.dpi);
    if (dpi.defaultIndex !== null) result[layout.dpi] = dpi.defaultIndex;
    result[layout.dpi + 1] = after[layout.dpi + 1];
    // Stages are re-encoded from decoded values, not copied, so their
    // little-endian representation is what is actually under test.
    let stage = 0;
    for (const { x, y, lod } of dpi.stages) {
      const base = layout.dpi + 2 + stage * (legacyLayout ? 2 : 5);
      writeUint16LE(result, base, x);
      if (layout.dpiY !== null) writeUint16LE(result, layout.dpiY + stage * 2, y);
      if (!legacyLayout) {
        writeUint16LE(result, base + 2, y);
        result[base + 4] = lod;
      }
      stage += 1;
    }
  }

  const angleSnapping = after[layout.angleSnapping];
  if (angleSnapping !== undefined) result[layout.angleSnapping] = angleSnapping;

  if (layout.bunnyHopping !== null) {
    const milliseconds = decodeBunnyHoppingMs(after, layout.bunnyHopping);
    if (milliseconds !== null) result[layout.bunnyHopping] = Math.round(milliseconds / 10);
    // Factory reset returns the optional component to erased flash rather than
    // encoding "off" as zero. That distinction is visible in a vendor diff.
    else if (after[layout.bunnyHopping] === 0xff) result[layout.bunnyHopping] = 0xff;
  }

  for (const offset of [layout.powerSaveTimeout, layout.powerOffTimeout]) {
    if (offset === null) continue;
    const seconds = readUint16LE(after, offset);
    if (seconds !== null) writeUint16LE(result, offset, seconds);
  }

  const name = profileFormatId === 1 ? null : decodeName(after, layout.profileName);
  if (name !== null) {
    const encoded = new Uint8Array(0x30);
    encoded.set(after.slice(layout.profileName, layout.profileName + 0x30).map(() => 0));
    for (let index = 0; index < name.length && index * 2 + 1 < 0x30; index += 1) {
      const code = name.charCodeAt(index);
      encoded[index * 2] = code & 0xff;
      encoded[index * 2 + 1] = (code >> 8) & 0xff;
    }
    result.set(encoded, layout.profileName);
  } else if (isErased(layout.profileName, PROFILE_NAME_BYTES)) {
    // An unnamed factory profile uses erased bytes, not a zero-filled empty
    // UTF-16 string. Reproduce that representation exactly so its CRC matches.
    result.fill(0xff, layout.profileName, layout.profileName + PROFILE_NAME_BYTES);
  }

  // Reset-to-factory erases the complete G-Shift assignment component. We do
  // not claim to encode individual assignments yet, but an all-0xff target is
  // unambiguous and safe to reproduce for capture verification.
  const gShift = componentsForFormat(profileFormatId).find((component) => component.name === "g_shift_function");
  if (gShift && isErased(gShift.offset, gShift.size)) {
    result.fill(0xff, gShift.offset, gShift.offset + gShift.size);
  }

  return applyCrc(result);
}

export function decodeOnboardProfile(
  bytes: Uint8Array,
  profileFormatId: number,
  entry: DirectoryEntry,
  isCurrent: boolean,
): OnboardProfile {
  const layout = layoutForFormat(profileFormatId);
  const legacyLayout = !isBaseV6(profileFormatId);
  const dpi = layout.dpi === null
    ? { stages: [], defaultIndex: null }
    : legacyLayout ? decodeLegacyDpi(bytes, layout.dpi, layout.dpiY) : decodeDpi(bytes, layout.dpi);
  const angleSnappingByte = bytes[layout.angleSnapping];
  const components = componentsForFormat(profileFormatId);
  const buttons = components.find((component) => component.name === "button_functions")!;
  const gShift = components.find((component) => component.name === "g_shift_function")!;

  return {
    sector: entry.sector,
    enabled: entry.enabled,
    isCurrent,
    // The v1 region is byte text, not UTF-16. This G402 capture contains
    // non-text device data there, so do not manufacture a mojibake name.
    name: profileFormatId === 1 ? null : decodeName(bytes, layout.profileName),
    dpiStages: dpi.stages,
    defaultDpiIndex: dpi.defaultIndex,
    reportRateWireless: legacyLayout
      ? decodeLegacyReportRate(bytes, layout.reportRateWireless)
      : decodeReportRate(bytes, layout.reportRateWireless),
    reportRateWired: legacyLayout
      ? decodeLegacyReportRate(bytes, layout.reportRateWired)
      : decodeReportRate(bytes, layout.reportRateWired),
    angleSnapping: angleSnappingByte === undefined || angleSnappingByte === 0xff
      ? null
      : angleSnappingByte !== 0,
    powerSaveTimeoutSeconds: layout.powerSaveTimeout === null
      ? null
      : readUint16LE(bytes, layout.powerSaveTimeout),
    powerOffTimeoutSeconds: layout.powerOffTimeout === null
      ? null
      : readUint16LE(bytes, layout.powerOffTimeout),
    bunnyHoppingMs: decodeBunnyHoppingMs(bytes, layout.bunnyHopping),
    buttonAssignments: decodeButtonAssignments(bytes, buttons),
    gShiftAssignments: decodeButtonAssignments(bytes, gShift),
    crcValid: bytes.length > 2 && profileCrc(bytes) === storedCrc(bytes),
    raw: bytes,
  };
}
