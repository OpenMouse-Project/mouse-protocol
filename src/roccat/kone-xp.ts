/**
 * ROCCAT Kone XP (`1e7d:2c8b`, wired): codec for its configuration reports.
 *
 * Transport: interface 3 of the composite, vendor usage page 0xFF01 usage
 * 0x0001, numbered **feature reports**. This is a different channel from the
 * Kone Pro Air's 64-byte output frames on 0xFF00 (see `./index.ts`); none of
 * the Air constants apply here, so everything below carries a
 * `ROCCAT_KONE_XP_` / `roccatKoneXp` prefix.
 *
 * Profile-scoped reports (0x06 settings, 0x07 buttons, 0x08 macros) answer
 * with whichever record was selected last, so every read is
 * `SET 04 <profile> <request> 00`, an ack poll on `GET 04`, then the GET.
 *
 * Lengths below are TOTAL buffer lengths including the report-id byte, as
 * Linux HIDIOCGFEATURE and Chrome's `receiveFeatureReport` return them. A host
 * that strips the id (OpenMouse Desktop) hands back one byte less; see
 * `roccatKoneXpNormaliseFeature`.
 *
 * Evidence: konexp by cakebomb999 (GPL-3.0-or-later, v0.2.0, e95fbc4,
 * https://github.com/cakebomb999/konexp): its `docs/PROTOCOL.md`,
 * `konexp/device.py`, `konexp/reports.py`, `konexp/functions.py` and
 * `konexp/defaults.py` carry the report layout, the select/ack sequence, the
 * checksum, the button action codes and the polling table used here.
 * OpenRGB's RoccatKoneXPController by Mola19 (GPL-2.0-or-later,
 * https://gitlab.com/CalcProgrammer1/OpenRGB) documents the same 0x06 layout,
 * select/ack and checksum and served as a cross-check; no code was taken
 * from it. Also a read-only capture of one Kone XP on firmware 1.09
 * (`captures/roccat-kone-xp/`).
 *
 * Writes: the record select on report 0x04, and patched copies of a validated
 * read that keep every other byte: the 0x06 settings block with new DPI
 * stages (`roccatKoneXpPatchSettings`) or a new polling code
 * (`roccatKoneXpPatchPolling`), and the 0x07 button map with new entries
 * (`roccatKoneXpPatchButtons`). Report 0x09 is firmware info on GET and a
 * factory reset on SET; nothing here builds a 0x09, 0x0a, 0x10, 0x12, 0x13 or
 * 0x08 frame.
 */

export const ROCCAT_KONE_XP_PID = 0x2c8b;
export const ROCCAT_KONE_XP_NAME = "ROCCAT Kone XP";

/** Configuration collection on interface 3. */
export const ROCCAT_KONE_XP_USAGE_PAGE = 0xff01;
export const ROCCAT_KONE_XP_USAGE = 0x0001;

/** Feature report ids on the configuration collection that this module reads. */
export const ROCCAT_KONE_XP_REPORT = {
  /** SET selects a profile record; GET returns the ack status. */
  select: 0x04,
  /** Active profile: `05 04 <profile 0..4> <byte 3>`. */
  activeProfile: 0x05,
  /** Profile settings block (DPI, sensor, lighting). */
  settings: 0x06,
  /** Button assignments of one profile. */
  buttons: 0x07,
  /** Firmware info on GET. **SET is a factory reset: never send it.** */
  firmware: 0x09,
} as const;

/** Total lengths including the report-id byte (descriptor data size + 1). */
export const ROCCAT_KONE_XP_REPORT_LENGTH: ReadonlyMap<number, number> = new Map([
  [ROCCAT_KONE_XP_REPORT.select, 4],
  [ROCCAT_KONE_XP_REPORT.activeProfile, 4],
  [ROCCAT_KONE_XP_REPORT.settings, 174],
  [ROCCAT_KONE_XP_REPORT.buttons, 125],
  [ROCCAT_KONE_XP_REPORT.firmware, 9],
]);

/** Byte 2 of a select: which record of the profile the next GET returns. */
export const ROCCAT_KONE_XP_SELECT = {
  settings: 0x80,
  buttons: 0x90,
} as const;

/**
 * Byte 1 of `GET 04` after a select. Firmware 1.09 answered `04 01 00 00`
 * to every select in the capture (bytes 2-3 are not an echo of the request).
 */
export const ROCCAT_KONE_XP_ACK = {
  ok: 0x01,
  error: 0x02,
  busy: 0x03,
} as const;

/** konexp and ROCCAT Swarm wait this long after a SET before polling the ack. */
export const ROCCAT_KONE_XP_ACK_DELAY_MS = 150;

export const ROCCAT_KONE_XP_PROFILE_COUNT = 5;
export const ROCCAT_KONE_XP_DPI_STAGE_COUNT = 5;
/** DPI words store DPI / 50. */
export const ROCCAT_KONE_XP_DPI_STEP = 50;
export const ROCCAT_KONE_XP_DPI_MIN = 50;
export const ROCCAT_KONE_XP_DPI_MAX = 19000;

/**
 * Polling code at settings offset 0x1d, by index: 0 = 125 Hz ... 3 = 1000 Hz.
 *
 * Measured on FW 1.09 (5 Dec 2026): each code written to the active profile
 * gave a median input-report interval of 8 / 4 / 2 / 1 ms, and the rate
 * changed at once, with no reload. This matches konexp's table. The Kone Pro
 * Air uses the opposite order (`ROCCAT_HZ_TO_POLLING_CODE`), so the two
 * tables must not be shared.
 */
export const ROCCAT_KONE_XP_POLLING_RATES = [125, 250, 500, 1000] as const;

/** Offsets in the 174-byte settings block (report id at 0). */
export const ROCCAT_KONE_XP_SETTINGS_OFFSET = {
  length: 0x01,
  profile: 0x02,
  stageMask: 0x05,
  activeStage: 0x06,
  dpiX: 0x07,
  dpiY: 0x11,
  angleSnapping: 0x1b,
  polling: 0x1d,
  checksum: 0xac,
} as const;

/** Byte 2 of report 0x09: firmware as a decimal number, 109 = "1.09". */
export const ROCCAT_KONE_XP_FIRMWARE_OFFSET = 2;

/** Expected total length of a report id, or undefined for ids this module does not read. */
export function roccatKoneXpReportLength(reportId: number): number | undefined {
  return ROCCAT_KONE_XP_REPORT_LENGTH.get(reportId);
}

/**
 * Reports whose byte 1 is a length field. On an oversized read (see below) the
 * firmware fills that byte with the low byte of the host's requested length,
 * not with the report's own length.
 */
const LENGTH_BYTE_REPORTS: ReadonlySet<number> = new Set([
  ROCCAT_KONE_XP_REPORT.activeProfile,
  ROCCAT_KONE_XP_REPORT.settings,
  ROCCAT_KONE_XP_REPORT.buttons,
  ROCCAT_KONE_XP_REPORT.firmware,
]);

/**
 * Returns the full report (id at byte 0) for a feature read, whichever host
 * produced it:
 *
 * - exact length: the id is kept (Linux hidraw with the descriptor size);
 * - one byte short: the id was stripped (OpenMouse Desktop);
 * - longer, with the id at byte 0: Chrome on Linux reads every feature report
 *   into a buffer sized for the largest one (1043 bytes here), so the real
 *   report is followed by stale bytes. It is cut to the report's own length.
 *
 * On a Chrome read the mouse also answered `09 13 …` and `05 13 …` where an
 * exact-length read answers `09 09 …` and `05 04 …`: byte 1 carries the low
 * byte of the requested length (1043 = 0x413). For the reports whose byte 1 is
 * a length field, an oversized read therefore gets byte 1 set back to the
 * report's length, which is the value the stored checksum covers. The ack
 * report 0x04 keeps byte 1, because there it is the status.
 *
 * Anything else throws instead of being decoded at shifted offsets.
 */
export function roccatKoneXpNormaliseFeature(reportId: number, bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const total = roccatKoneXpReportLength(reportId);
  if (total === undefined) throw new Error(`Kone XP: report 0x${hex(reportId)} is not read by this driver`);
  if (bytes.length >= total) {
    if (bytes[0] !== reportId) {
      throw new Error(`Kone XP: report 0x${hex(reportId)} came back as 0x${hex(bytes[0]!)}`);
    }
    const full = Uint8Array.from(bytes.subarray(0, total));
    if (bytes.length > total && LENGTH_BYTE_REPORTS.has(reportId)) {
      // Only the two values seen on hardware are repaired: the report's own
      // length, or the low byte of the requested buffer length.
      if (full[1] !== total && full[1] !== (bytes.length & 0xff)) {
        throw new Error(`Kone XP: report 0x${hex(reportId)} came back with length byte 0x${hex(full[1]!)}`);
      }
      full[1] = total;
    }
    return full;
  }
  if (bytes.length === total - 1) {
    const full = new Uint8Array(total);
    full[0] = reportId;
    full.set(bytes, 1);
    return full;
  }
  throw new Error(`Kone XP: report 0x${hex(reportId)} is ${bytes.length} bytes, expected at least ${total - 1}`);
}

/** Payload (without the report id) of `SET 04 <profile> <request> 00`. */
export function roccatKoneXpEncodeSelect(profile: number, request: number): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(profile) || profile < 0 || profile >= ROCCAT_KONE_XP_PROFILE_COUNT) {
    throw new Error(`Kone XP: profile ${profile} out of range 0..${ROCCAT_KONE_XP_PROFILE_COUNT - 1}`);
  }
  if (request !== ROCCAT_KONE_XP_SELECT.settings && request !== ROCCAT_KONE_XP_SELECT.buttons) {
    throw new Error(`Kone XP: select request 0x${hex(request)} is not supported`);
  }
  return Uint8Array.of(profile, request, 0x00);
}

/** Ack status (byte 1) of a `GET 04` reply; values other than 01/02/03 are returned as-is. */
export function roccatKoneXpDecodeAck(report: Uint8Array): number {
  return roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.select, report)[1]!;
}

/**
 * Checksum of 0x06/0x07/0x08/0x11: the 16-bit sum of every byte except the
 * last two (report id included), stored little-endian in those two bytes.
 */
export function roccatKoneXpChecksum(report: Uint8Array): number {
  let sum = 0;
  for (let index = 0; index < report.length - 2; index += 1) sum += report[index]!;
  return sum & 0xffff;
}

/** True when the last two bytes hold `roccatKoneXpChecksum`. */
export function roccatKoneXpChecksumOk(report: Uint8Array): boolean {
  if (report.length < 3) return false;
  const stored = report[report.length - 2]! | (report[report.length - 1]! << 8);
  return stored === roccatKoneXpChecksum(report);
}

/** Active profile (0-based) from report 0x05, or null when the reply does not carry one. */
export function roccatKoneXpDecodeActiveProfile(report: Uint8Array): number | null {
  const full = roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.activeProfile, report);
  if (full[1] !== full.length) return null;
  const profile = full[2]!;
  return profile < ROCCAT_KONE_XP_PROFILE_COUNT ? profile : null;
}

/** Firmware string ("1.09") from report 0x09, or null when the reply does not carry one. */
export function roccatKoneXpDecodeFirmware(report: Uint8Array): string | null {
  const full = roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.firmware, report);
  if (full[1] !== full.length) return null;
  const value = full[ROCCAT_KONE_XP_FIRMWARE_OFFSET]!;
  if (value === 0) return null;
  return `${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}`;
}

/** Copy of `report` with its checksum written into the last two bytes. */
function withChecksum(report: Uint8Array): Uint8Array<ArrayBuffer> {
  const next = Uint8Array.from(report);
  const sum = roccatKoneXpChecksum(next);
  next[next.length - 2] = sum & 0xff;
  next[next.length - 1] = sum >> 8;
  return next;
}

/**
 * Normalises a profile record (0x06 or 0x07) and checks its header: the
 * length byte, the checksum and the profile byte, which must match
 * `expectedProfile` (the selected profile) when given. Byte 1 is the length
 * and byte 2 the profile in both records.
 */
function readRecord(reportId: number, report: Uint8Array, what: string, expectedProfile?: number): Uint8Array<ArrayBuffer> {
  const full = roccatKoneXpNormaliseFeature(reportId, report);
  if (full[1] !== full.length) {
    throw new Error(`Kone XP: ${what} length byte 0x${hex(full[1]!)} does not match ${full.length}`);
  }
  if (!roccatKoneXpChecksumOk(full)) throw new Error(`Kone XP: ${what} checksum mismatch`);
  const profile = full[2]!;
  if (profile >= ROCCAT_KONE_XP_PROFILE_COUNT) throw new Error(`Kone XP: ${what} profile ${profile} out of range`);
  if (expectedProfile !== undefined && profile !== expectedProfile) {
    throw new Error(`Kone XP: selected profile ${expectedProfile} but read ${what} for profile ${profile}`);
  }
  return full;
}

export interface RoccatKoneXpSettings {
  /** 0-based profile the block belongs to (byte 2). */
  profile: number;
  /** Stage enable mask (byte 5), bit i = stage i. */
  stageMask: number;
  /** Enabled flag per stage, from the mask. */
  stageEnabled: readonly boolean[];
  /** 0-based active stage (byte 6). */
  activeStage: number;
  /** Five X-axis stage values in DPI; 0 means the slot holds no value. */
  dpiX: readonly number[];
  /**
   * Five Y-axis stage values in DPI, null where the word is 0 (unset). The
   * vendor software writes X only, so a stored Y may be stale; whether the
   * sensor applies it is not established.
   */
  dpiY: readonly (number | null)[];
  /** Raw polling code at 0x1d. */
  pollingCode: number;
  /** Polling rate from the measured code table, null for an unknown code. */
  pollingRateHz: number | null;
  /** Angle snapping, bit 0 of 0x1b. */
  angleSnapping: boolean;
}

/**
 * Decodes a 0x06 settings block. Throws when the length byte, the profile or
 * the checksum do not match, so a stale or foreign record never becomes a
 * reading. `expectedProfile` is the profile that was selected.
 */
export function roccatKoneXpDecodeSettings(report: Uint8Array, expectedProfile?: number): RoccatKoneXpSettings {
  const full = readRecord(ROCCAT_KONE_XP_REPORT.settings, report, "settings", expectedProfile);
  const at = ROCCAT_KONE_XP_SETTINGS_OFFSET;
  const profile = full[at.profile]!;
  const activeStage = full[at.activeStage]!;
  if (activeStage >= ROCCAT_KONE_XP_DPI_STAGE_COUNT) throw new Error(`Kone XP: active stage ${activeStage} out of range`);
  const word = (offset: number): number => full[offset]! | (full[offset + 1]! << 8);
  const dpiX: number[] = [];
  const dpiY: (number | null)[] = [];
  for (let stage = 0; stage < ROCCAT_KONE_XP_DPI_STAGE_COUNT; stage += 1) {
    const x = word(at.dpiX + stage * 2) * ROCCAT_KONE_XP_DPI_STEP;
    const y = word(at.dpiY + stage * 2) * ROCCAT_KONE_XP_DPI_STEP;
    if (x > ROCCAT_KONE_XP_DPI_MAX || y > ROCCAT_KONE_XP_DPI_MAX) {
      throw new Error(`Kone XP: stage ${stage} DPI out of range`);
    }
    dpiX.push(x);
    dpiY.push(y === 0 ? null : y);
  }
  const stageMask = full[at.stageMask]!;
  const pollingCode = full[at.polling]!;
  return {
    profile,
    stageMask,
    stageEnabled: Array.from({ length: ROCCAT_KONE_XP_DPI_STAGE_COUNT }, (_, stage) => ((stageMask >> stage) & 1) === 1),
    activeStage,
    dpiX,
    dpiY,
    pollingCode,
    pollingRateHz: ROCCAT_KONE_XP_POLLING_RATES[pollingCode] ?? null,
    angleSnapping: (full[at.angleSnapping]! & 1) === 1,
  };
}

/** The DPI-stage fields of a settings block that `roccatKoneXpPatchSettings` may change. */
export interface RoccatKoneXpStagePatch {
  /** Stage enable mask, bit i = stage i; 1..0x1f. */
  stageMask: number;
  /** 0-based active stage; must be enabled in the mask. */
  activeStage: number;
  /** Five X values in DPI. Enabled stages need 50..19000 in steps of 50; a disabled stage may also be 0 (unset). */
  dpiX: readonly number[];
}

/** Throws a RangeError unless `dpi` is 50..19000 in steps of 50. */
export function roccatKoneXpValidateDpi(dpi: number): void {
  if (!Number.isInteger(dpi) || dpi < ROCCAT_KONE_XP_DPI_MIN || dpi > ROCCAT_KONE_XP_DPI_MAX || dpi % ROCCAT_KONE_XP_DPI_STEP !== 0) {
    throw new RangeError(`Kone XP: ${dpi} DPI is not ${ROCCAT_KONE_XP_DPI_MIN}..${ROCCAT_KONE_XP_DPI_MAX} in steps of ${ROCCAT_KONE_XP_DPI_STEP}`);
  }
}

/** Throws a RangeError for a patch the mouse must not receive; checks everything before any byte is built. */
export function roccatKoneXpValidateStagePatch(patch: RoccatKoneXpStagePatch): void {
  const { stageMask, activeStage, dpiX } = patch;
  const full = (1 << ROCCAT_KONE_XP_DPI_STAGE_COUNT) - 1;
  if (!Number.isInteger(stageMask) || stageMask < 1 || stageMask > full) {
    throw new RangeError(`Kone XP: stage mask 0x${hex(stageMask)} must enable 1 to ${ROCCAT_KONE_XP_DPI_STAGE_COUNT} stages`);
  }
  if (!Number.isInteger(activeStage) || activeStage < 0 || activeStage >= ROCCAT_KONE_XP_DPI_STAGE_COUNT) {
    throw new RangeError(`Kone XP: active stage ${activeStage} out of range 0..${ROCCAT_KONE_XP_DPI_STAGE_COUNT - 1}`);
  }
  if (((stageMask >> activeStage) & 1) !== 1) throw new RangeError(`Kone XP: active stage ${activeStage + 1} is not enabled`);
  if (dpiX.length !== ROCCAT_KONE_XP_DPI_STAGE_COUNT) {
    throw new RangeError(`Kone XP: expected ${ROCCAT_KONE_XP_DPI_STAGE_COUNT} stage values, got ${dpiX.length}`);
  }
  dpiX.forEach((dpi, stage) => {
    if (((stageMask >> stage) & 1) === 0 && dpi === 0) return;
    roccatKoneXpValidateDpi(dpi);
  });
}

/** True when `patch` asks for exactly the mask, active stage and X values `settings` already hold. */
export function roccatKoneXpStagePatchIsNoop(settings: RoccatKoneXpSettings, patch: RoccatKoneXpStagePatch): boolean {
  return settings.stageMask === patch.stageMask
    && settings.activeStage === patch.activeStage
    && settings.dpiX.every((dpi, stage) => dpi === patch.dpiX[stage]);
}

/**
 * Builds the full 174-byte 0x06 block (id at byte 0) to write back: a copy of
 * `current` (a validated read of the same profile) with byte 0x05 (mask),
 * byte 0x06 (active stage) and the X words at 0x07 replaced. A stage whose X
 * changes gets the same value in its Y word at 0x11, as konexp does; the Y
 * words of unchanged stages are kept, since whether the firmware applies Y on
 * its own is not established (Swarm writes X only and leaves Y behind).
 * Every other byte is kept and the checksum at 0xac is recomputed.
 */
export function roccatKoneXpPatchSettings(current: Uint8Array, patch: RoccatKoneXpStagePatch): Uint8Array<ArrayBuffer> {
  roccatKoneXpValidateStagePatch(patch);
  const next = readRecord(ROCCAT_KONE_XP_REPORT.settings, current, "settings");
  const at = ROCCAT_KONE_XP_SETTINGS_OFFSET;
  next[at.stageMask] = patch.stageMask;
  next[at.activeStage] = patch.activeStage;
  patch.dpiX.forEach((dpi, stage) => {
    const word = dpi / ROCCAT_KONE_XP_DPI_STEP;
    const stored = next[at.dpiX + stage * 2]! | (next[at.dpiX + stage * 2 + 1]! << 8);
    if (stored === word) return;
    for (const base of [at.dpiX, at.dpiY]) {
      next[base + stage * 2] = word & 0xff;
      next[base + stage * 2 + 1] = word >> 8;
    }
  });
  return withChecksum(next);
}

/** Polling code for a rate; throws a RangeError for a rate the mouse cannot run. */
export function roccatKoneXpPollingCode(hz: number): number {
  const code = (ROCCAT_KONE_XP_POLLING_RATES as readonly number[]).indexOf(hz);
  if (code < 0) throw new RangeError(`Kone XP: ${hz} Hz is not one of ${ROCCAT_KONE_XP_POLLING_RATES.join(", ")} Hz`);
  return code;
}

/**
 * Builds the full 174-byte 0x06 block to write back with the polling code at
 * 0x1d set for `hz`: every other byte of `current` (a validated read) is kept
 * and the checksum at 0xac is recomputed.
 */
export function roccatKoneXpPatchPolling(current: Uint8Array, hz: number): Uint8Array<ArrayBuffer> {
  const code = roccatKoneXpPollingCode(hz);
  const next = readRecord(ROCCAT_KONE_XP_REPORT.settings, current, "settings");
  next[ROCCAT_KONE_XP_SETTINGS_OFFSET.polling] = code;
  return withChecksum(next);
}

/** Every DPI value the stage table can hold: 50..19000 in steps of 50. */
export function roccatKoneXpDpiOptions(): number[] {
  const options: number[] = [];
  for (let dpi = ROCCAT_KONE_XP_DPI_MIN; dpi <= ROCCAT_KONE_XP_DPI_MAX; dpi += ROCCAT_KONE_XP_DPI_STEP) options.push(dpi);
  return options;
}

/** Offsets in the 125-byte button-map block (report id at 0). */
export const ROCCAT_KONE_XP_BUTTONS_OFFSET = {
  length: 0x01,
  profile: 0x02,
  entries: 0x03,
  checksum: 0x7b,
} as const;

/** Physical buttons on the normal layer; the Easy-Shift layer repeats this order at indexes 15–29. */
export const ROCCAT_KONE_XP_BUTTON_COUNT = 15;
/** Total 0x07 entries: 15 normal + 15 Easy-Shift. */
export const ROCCAT_KONE_XP_BUTTON_SLOT_COUNT = 30;
/** Button behind the wheel, normal layer. */
export const ROCCAT_KONE_XP_BEHIND_WHEEL_INDEX = 14;
/** The same physical button on the Easy-Shift layer. */
export const ROCCAT_KONE_XP_BEHIND_WHEEL_SHIFT_INDEX = 29;

/** UI names for the 15 physical buttons, index 0 = left click through 14 = behind the wheel. */
export const ROCCAT_KONE_XP_BUTTON_NAMES = [
  "Left",
  "Right",
  "Wheel Click",
  "Tilt Left",
  "Tilt Right",
  "Wheel Up",
  "Wheel Down",
  "Front Side",
  "Rear Side",
  "Thumb 1",
  "Thumb 2",
  "Thumb 3",
  "Thumb 4",
  "Easy-Shift",
  "Behind Wheel",
] as const;

export type RoccatKoneXpButtonName = (typeof ROCCAT_KONE_XP_BUTTON_NAMES)[number];

/** One 4-byte 0x07 entry: `[b0, b1, b2, typ]`. */
export type RoccatKoneXpButtonEntry = readonly [number, number, number, number];

/**
 * Actions this codec can name and encode. Labels are the strings OpenMouse's
 * shared ButtonMappingCard shows; they match the generic remap vocabulary
 * (`Left click`, `Disabled`, `Forward` / `Backward`, …). typ+b2 follow
 * konexp `docs/PROTOCOL.md` and `konexp/functions.py`.
 */
export const ROCCAT_KONE_XP_BUTTON_ACTIONS: ReadonlyArray<{
  label: string;
  typ: number;
  b2: number;
}> = [
  { label: "Left click", typ: 0x01, b2: 0x01 },
  { label: "Right click", typ: 0x01, b2: 0x02 },
  { label: "Middle click", typ: 0x01, b2: 0x03 },
  { label: "Double click", typ: 0x01, b2: 0x04 },
  { label: "Forward", typ: 0x01, b2: 0x05 },
  { label: "Backward", typ: 0x01, b2: 0x06 },
  { label: "Tilt left", typ: 0x01, b2: 0x07 },
  { label: "Tilt right", typ: 0x01, b2: 0x08 },
  { label: "Scroll up", typ: 0x01, b2: 0x09 },
  { label: "Scroll down", typ: 0x01, b2: 0x0a },
  { label: "DPI Cycle", typ: 0x02, b2: 0x01 },
  { label: "DPI Up", typ: 0x02, b2: 0x02 },
  { label: "DPI Down", typ: 0x02, b2: 0x03 },
  { label: "Profile Cycle", typ: 0x08, b2: 0x01 },
  { label: "Next profile", typ: 0x08, b2: 0x02 },
  { label: "Previous profile", typ: 0x08, b2: 0x03 },
  { label: "Easy-Shift", typ: 0x0a, b2: 0x01 },
  { label: "Disabled", typ: 0x00, b2: 0x00 },
];

const CUSTOM_ENTRY = /^Custom \(([0-9a-fA-F]{2}) ([0-9a-fA-F]{2}) ([0-9a-fA-F]{2}) ([0-9a-fA-F]{2})\)$/;

export const ROCCAT_KONE_XP_DISABLED_ENTRY: RoccatKoneXpButtonEntry = [0, 0, 0, 0];
export const ROCCAT_KONE_XP_PROFILE_CYCLE_ENTRY: RoccatKoneXpButtonEntry = [0, 0, 0x01, 0x08];

function entryOffset(index: number): number {
  return ROCCAT_KONE_XP_BUTTONS_OFFSET.entries + index * 4;
}

function readEntry(report: Uint8Array, index: number): RoccatKoneXpButtonEntry {
  const at = entryOffset(index);
  return [report[at]!, report[at + 1]!, report[at + 2]!, report[at + 3]!];
}

function sameEntry(a: RoccatKoneXpButtonEntry, b: RoccatKoneXpButtonEntry): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function writeEntry(report: Uint8Array, index: number, entry: RoccatKoneXpButtonEntry): void {
  const at = entryOffset(index);
  report[at] = entry[0];
  report[at + 1] = entry[1];
  report[at + 2] = entry[2];
  report[at + 3] = entry[3];
}

/**
 * Human-readable action for one entry. Known typ+b2 pairs with b0=b1=0 use
 * the catalog label; anything else is `Custom (b0 b1 b2 typ)` so it can be
 * shown and later written back unchanged.
 */
export function roccatKoneXpDescribeButton(entry: RoccatKoneXpButtonEntry): string {
  const [b0, b1, b2, typ] = entry;
  if (b0 === 0 && b1 === 0) {
    const known = ROCCAT_KONE_XP_BUTTON_ACTIONS.find((action) => action.typ === typ && action.b2 === b2);
    if (known) return known.label;
  }
  return `Custom (${hex(b0)} ${hex(b1)} ${hex(b2)} ${hex(typ)})`;
}

export function roccatKoneXpIsProfileCycle(entry: RoccatKoneXpButtonEntry): boolean {
  return sameEntry(entry, ROCCAT_KONE_XP_PROFILE_CYCLE_ENTRY);
}

/** Encodes a catalog label or a `Custom (..)` string; throws on anything else. */
export function roccatKoneXpEncodeButtonAction(action: string): RoccatKoneXpButtonEntry {
  const known = ROCCAT_KONE_XP_BUTTON_ACTIONS.find((entry) => entry.label === action);
  if (known) return [0, 0, known.b2, known.typ];
  const custom = CUSTOM_ENTRY.exec(action);
  if (custom) {
    return [parseInt(custom[1]!, 16), parseInt(custom[2]!, 16), parseInt(custom[3]!, 16), parseInt(custom[4]!, 16)];
  }
  throw new RangeError(`Kone XP: unknown button action "${action}"`);
}

/** Labels the shared remapper offers, in display order. */
export function roccatKoneXpButtonOptions(): string[] {
  return ROCCAT_KONE_XP_BUTTON_ACTIONS.map((action) => action.label);
}

export function roccatKoneXpButtonIndex(name: string): number {
  const index = (ROCCAT_KONE_XP_BUTTON_NAMES as readonly string[]).indexOf(name);
  if (index < 0) throw new RangeError(`Kone XP: no "${name}" button`);
  return index;
}

/**
 * Resolves a remap request without touching the device: the button and the
 * action must be known, and Left must stay "Left click" so a remap can never
 * take away the primary click (the mouse has no other way back to the UI).
 */
export function roccatKoneXpValidateButtonMapping(button: string, action: string): RoccatKoneXpButtonPatch {
  const index = roccatKoneXpButtonIndex(button);
  const entry = roccatKoneXpEncodeButtonAction(action);
  if (index === 0 && action !== "Left click") {
    throw new RangeError(`Kone XP: the Left button stays "Left click" (asked for "${action}")`);
  }
  return { index, entry };
}

export interface RoccatKoneXpButtons {
  /** 0-based profile the block belongs to (byte 2). */
  profile: number;
  /** All 30 entries, indexes 0–14 normal, 15–29 Easy-Shift. */
  entries: readonly RoccatKoneXpButtonEntry[];
}

/**
 * Decodes a 0x07 button-map block. Throws when the length byte, the profile
 * or the checksum do not match. `expectedProfile` is the profile that was
 * selected.
 */
export function roccatKoneXpDecodeButtons(report: Uint8Array, expectedProfile?: number): RoccatKoneXpButtons {
  const full = readRecord(ROCCAT_KONE_XP_REPORT.buttons, report, "buttons", expectedProfile);
  const profile = full[ROCCAT_KONE_XP_BUTTONS_OFFSET.profile]!;
  const entries: RoccatKoneXpButtonEntry[] = [];
  for (let index = 0; index < ROCCAT_KONE_XP_BUTTON_SLOT_COUNT; index += 1) entries.push(readEntry(full, index));
  return { profile, entries };
}

/** Normal-layer name → action map for `MouseStatus.buttonMappings`. */
export function roccatKoneXpButtonMappings(buttons: RoccatKoneXpButtons): Record<string, string> {
  const mappings: Record<string, string> = {};
  ROCCAT_KONE_XP_BUTTON_NAMES.forEach((name, index) => {
    mappings[name] = roccatKoneXpDescribeButton(buttons.entries[index]!);
  });
  return mappings;
}

export interface RoccatKoneXpButtonPatch {
  index: number;
  entry: RoccatKoneXpButtonEntry;
}

/**
 * Copy of a validated 0x07 block with the given slots replaced and the
 * checksum recomputed. Every other byte, including unknown entries, is kept.
 */
export function roccatKoneXpPatchButtons(current: Uint8Array, patches: readonly RoccatKoneXpButtonPatch[]): Uint8Array<ArrayBuffer> {
  const next = readRecord(ROCCAT_KONE_XP_REPORT.buttons, current, "buttons");
  for (const patch of patches) {
    if (!Number.isInteger(patch.index) || patch.index < 0 || patch.index >= ROCCAT_KONE_XP_BUTTON_SLOT_COUNT) {
      throw new RangeError(`Kone XP: button index ${patch.index} out of range 0..${ROCCAT_KONE_XP_BUTTON_SLOT_COUNT - 1}`);
    }
    if (patch.entry.length !== 4 || patch.entry.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
      throw new RangeError("Kone XP: a button entry is four bytes 0..255");
    }
    writeEntry(next, patch.index, patch.entry);
  }
  return withChecksum(next);
}

/**
 * Slots to write for `setButtonMapping`. Only the normal-layer entry is
 * changed, except when setting the behind-wheel button to Disabled: if the
 * Easy-Shift half (index 29) is still Profile Cycle, that slot is cleared too
 * so holding Easy-Shift does not keep cycling profiles.
 */
export function roccatKoneXpPlanButtonMapping(
  buttons: RoccatKoneXpButtons,
  button: string,
  action: string,
): RoccatKoneXpButtonPatch[] {
  const { index, entry } = roccatKoneXpValidateButtonMapping(button, action);
  const patches: RoccatKoneXpButtonPatch[] = [{ index, entry }];
  if (
    index === ROCCAT_KONE_XP_BEHIND_WHEEL_INDEX
    && sameEntry(entry, ROCCAT_KONE_XP_DISABLED_ENTRY)
    && roccatKoneXpIsProfileCycle(buttons.entries[ROCCAT_KONE_XP_BEHIND_WHEEL_SHIFT_INDEX]!)
  ) {
    patches.push({ index: ROCCAT_KONE_XP_BEHIND_WHEEL_SHIFT_INDEX, entry: ROCCAT_KONE_XP_DISABLED_ENTRY });
  }
  return patches;
}

function hex(value: number): string {
  return value.toString(16).padStart(2, "0");
}
