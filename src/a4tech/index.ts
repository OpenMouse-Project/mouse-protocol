/**
 * A4Tech Bloody feature-report protocol.
 *
 * Supported wire generations:
 * - Newer `0xFF32` 64-byte feature-report protocol (report id 7):
 *   Hardware evidence: A4Tech Bloody R36 Ultra, USB `09da:fa38` (2.4 GHz
 *   receiver), vendor collection `ff32:0438`, firmware 0x15. See
 *   `docs/a4tech-r36-ultra.md` for the measured frames.
 * - Bloody 7 `0xFF30` 72-byte feature-report protocol (report id 7):
 *   Hardware evidence: A4Tech Bloody R90 Plus, USB `09da:56dc` (2.4 GHz
 *   receiver), vendor collection `ff30:0040`, firmware 0xd1. Configuration
 *   lives in flash page `0x1f` (read via `0x25` unlock + `0x02` memory reads,
 *   written live via `0x0d` and persisted via `0x2f` block writes with dual
 *   16-bit checksums). See `docs/a4tech-r90-plus.md` for the measured frames.
 *
 * Only encoders and parsers live here; transport belongs to the WebHID driver
 * under `src/drivers/a4tech/`.
 */

/** A4Tech USB vendor id (`09da`). */
export const A4TECH_VENDOR_ID = 0x09da;

/** Vendor collection that carries the newer 64-byte configuration protocol (R36 Ultra). */
export const A4TECH_USAGE_PAGE = 0xff32;

/** Vendor collection that carries the 72-byte Bloody 7 configuration protocol (R90 Plus). */
export const A4TECH_LEGACY_USAGE_PAGE = 0xff30;

/** All verified A4Tech configuration usage pages. */
export const A4TECH_USAGE_PAGES = [A4TECH_USAGE_PAGE, A4TECH_LEGACY_USAGE_PAGE] as const;

/** Report id of the configuration feature report. */
export const A4TECH_REPORT_ID = 0x07;

/** Feature report length including the report id (`0xFF32` generation). */
export const A4TECH_REPORT_LENGTH = 64;

/** Payload length the driver passes to `sendFeatureReport` (id excluded, `0xFF32`). */
export const A4TECH_PAYLOAD_LENGTH = A4TECH_REPORT_LENGTH - 1;

/** Feature report length including the report id (`0xFF30` Bloody 7 generation). */
export const A4TECH_LEGACY_REPORT_LENGTH = 72;

/** Payload length the driver passes to `sendFeatureReport` (id excluded, `0xFF30`). */
export const A4TECH_LEGACY_PAYLOAD_LENGTH = A4TECH_LEGACY_REPORT_LENGTH - 1;

/** USB product id of the Bloody R90 Plus 2.4 GHz receiver. */
export const A4TECH_R90_PLUS_PRODUCT_ID = 0x56dc;

/**
 * Wire product ids whose receiver exposes a verified A4Tech config collection.
 * The configuration family inside the `0x1f` reply is the real model check;
 * a product id alone is never treated as proof of support.
 */
export const A4TECH_PRODUCT_IDS = [0xfa38, A4TECH_R90_PLUS_PRODUCT_ID] as const;

/** Configuration family the `0xFF32` protocol was verified against (R36 Ultra). */
export const A4TECH_R36_ULTRA_FAMILY = 0x0438;

/** Configuration family the `0xFF30` protocol was verified against (R90 Plus). */
export const A4TECH_R90_PLUS_FAMILY = 0x0040;

export const A4TECH_COMMAND = {
  info: 0x1f,
  oscarInfo: 0x05,
  memoryRead: 0x02,
  unlock: 0x25,
  keyResponse: 0x0c,
  sensitivity: 0x0d,
  status: 0x06,
  statusReporting: 0x09,
  brightness: 0x11,
  applyConfig: 0x13,
  flashLock: 0x20,
  configBlock: 0x2f,
} as const;

/**
 * Secret the firmware needs before it answers `0x02` memory reads. Without it
 * the reply to a read is zero bytes; with it the reply carries the data.
 * Verified on both R36 Ultra and Bloody R90 Plus (`09da:56dc`).
 */
export const A4TECH_UNLOCK_PAYLOAD = [0x00, 0x00, 0x52, 0x49, 0x18, 0x22, 0x01] as const;

/** Words of a memory read that fit in one `0xFF32` reply. */
export const A4TECH_READ_WORDS = 28;

/**
 * Polling-rate codes carried in byte 13 of the `0x0d` report and echoed at
 * byte 13 of the status report (or stored in word 30 of flash page `0x1f`).
 */
export const A4TECH_POLLING_CODES: ReadonlyMap<number, number> = new Map([
  [2000, 0x11],
  [1000, 0x01],
  [500, 0x02],
  [250, 0x04],
  [125, 0x08],
]);

/**
 * Rate codes the R36 Ultra echoes in byte 13 of its status report, measured on
 * hardware: 0x01 is 1000 Hz and 0x11 is 2000 Hz.
 */
export const A4TECH_R36_ULTRA_RATE_BY_CODE: ReadonlyMap<number, number> = new Map([
  [0x01, 1000],
  [0x11, 2000],
]);

/** Rate the R36 Ultra runs at for a status-report rate code, or null when unknown. */
export function a4techR36UltraPollingRate(code: number): number | null {
  return A4TECH_R36_ULTRA_RATE_BY_CODE.get(code) ?? null;
}

/** Rate code the R36 Ultra accepts for a rate, or null when it has none. */
export function a4techR36UltraPollingCode(rate: number): number | null {
  for (const [code, known] of A4TECH_R36_ULTRA_RATE_BY_CODE) if (known === rate) return code;
  return null;
}

/**
 * Rate codes verified on the Bloody R90 Plus (`09da:56dc`) in both `0x0d`
 * live writes and flash page `0x1f` word 30: 0x02 = 500 Hz, 0x04 = 250 Hz,
 * 0x08 = 125 Hz (polling period in milliseconds).
 */
export const A4TECH_R90_PLUS_RATE_BY_CODE: ReadonlyMap<number, number> = new Map([
  [0x02, 500],
  [0x04, 250],
  [0x08, 125],
]);

/** Rate the Bloody R90 Plus runs at for a rate code, or null when unknown. */
export function a4techR90PlusPollingRate(code: number): number | null {
  return A4TECH_R90_PLUS_RATE_BY_CODE.get(code) ?? null;
}

/** Rate code the Bloody R90 Plus accepts for a rate, or null when unsupported. */
export function a4techR90PlusPollingCode(rate: number): number | null {
  for (const [code, known] of A4TECH_R90_PLUS_RATE_BY_CODE) if (known === rate) return code;
  return null;
}

/**
 * Linked-axis CPI encoding, from the vendor WorkShop encoder
 * (`code = floor((CPI + 22) / 44) - 1`, both scales 64). `scale` is the byte
 * the linked encoding writes for both axes.
 */
export const A4TECH_LINKED_SCALE = 0x40;

/** Highest CPI the linked encoding stays exact for. */
export const A4TECH_LINKED_MAX_CPI = 12000;

/** Lowest cpi a preset may carry. */
export const A4TECH_MIN_CPI = 100;

/** Highest CPI supported by the Bloody R90 Plus sensor (BC3332-S / PMW3325). */
export const A4TECH_R90_PLUS_MAX_CPI = 5000;

/**
 * `code` byte for a linked-axis CPI value. The inverse of `a4techCpiFromCode`
 * for the codes the slider produces.
 */
export function a4techCpiCode(cpi: number): number {
  if (!Number.isInteger(cpi) || cpi < A4TECH_MIN_CPI || cpi > A4TECH_LINKED_MAX_CPI) {
    throw new RangeError(`A4Tech CPI must be an integer in 100..${A4TECH_LINKED_MAX_CPI}.`);
  }
  const code = Math.floor((cpi + 22) / 44) - 1;
  if (code > 0xff) {
    // The last linked bucket ends below 12000; the vendor slider folds those
    // top steps into the 0x91 scaled-axis preset instead. Refuse rather than
    // wrap the byte into a different CPI.
    throw new RangeError(`A4Tech linked CPI encoding has no byte code for ${cpi}.`);
  }
  return code;
}

/**
 * CPI value a linked-axis `code` byte stands for.
 */
export function a4techCpiFromCode(code: number): number {
  if (!Number.isInteger(code) || code < 0 || code > 0xff) throw new RangeError("Invalid A4Tech CPI code.");
  return (code + 1) * 44;
}

/**
 * The CPI a user sees for a stored `code`: the value WorkShop's slider showed
 * before it encoded, i.e. the middle band of the code's 44-CPI bucket.
 */
export function a4techNominalCpi(code: number): number {
  return a4techCpiFromCode(code) - 22;
}

/**
 * CPI register code for the Bloody R90 Plus (BC3332-S / PMW3325, ~43 CPI/step).
 * Verified against real Bloody 7 flash captures:
 * 1600 -> 0x24, 2000 -> 0x2e, 4500 -> 0x68, 5000 -> 0x73.
 */
export function a4techR90PlusCpiCode(cpi: number): number {
  if (!Number.isInteger(cpi) || cpi < A4TECH_MIN_CPI || cpi > A4TECH_R90_PLUS_MAX_CPI) {
    throw new RangeError(`Bloody R90 Plus CPI must be an integer in ${A4TECH_MIN_CPI}..${A4TECH_R90_PLUS_MAX_CPI}.`);
  }
  return Math.max(1, Math.round(cpi / 43) - 1);
}

/**
 * Nominal 100-CPI slider value for a Bloody R90 Plus sensor `code`.
 * Round-trips every 100-CPI step in 100..5000 exactly.
 */
export function a4techR90PlusCpiFromCode(code: number): number {
  if (!Number.isInteger(code) || code < 0 || code > 0xff) {
    throw new RangeError("Invalid Bloody R90 Plus CPI code.");
  }
  return Math.round(((code + 1) * 43) / 100) * 100;
}

/**
 * One DPI preset: the four payload bytes a `0x0d` report carries after the
 * level count and the selected index.
 */
export interface A4TechCpiPreset {
  /** X scale byte, 0x40 for a linked-axis preset. */
  scaleX: number;
  /** Y scale byte. */
  scaleY: number;
  /** Sensor CPI code. */
  code: number;
}

/** Linked-axis preset for one CPI value. */
export function a4techLinkedPreset(cpi: number): A4TechCpiPreset {
  return { scaleX: A4TECH_LINKED_SCALE, scaleY: A4TECH_LINKED_SCALE, code: a4techCpiCode(cpi) };
}

/** The X and Y CPI a preset decodes to. */
export function a4techPresetCpi(preset: A4TechCpiPreset): { x: number; y: number } {
  if (preset.scaleX !== A4TECH_LINKED_SCALE || preset.scaleY !== A4TECH_LINKED_SCALE) {
    throw new RangeError("Scaled A4Tech presets need the sensor table; only linked presets decode here.");
  }
  const cpi = a4techNominalCpi(preset.code);
  return { x: cpi, y: cpi };
}

/** Build the `0x0d` request body that makes `preset` active at `level`. */
export function a4techSensitivityRequest(
  levelCount: number,
  level: number,
  preset: A4TechCpiPreset,
  pollingCode: number,
): Uint8Array {
  if (!Number.isInteger(levelCount) || levelCount < 1 || levelCount > 5) {
    throw new RangeError("A4Tech level count must be 1..5.");
  }
  if (!Number.isInteger(level) || level < 0 || level >= levelCount) {
    throw new RangeError("A4Tech level index is outside the level table.");
  }
  if (!Number.isInteger(preset.code) || preset.code < 0 || preset.code > 0xff) {
    throw new RangeError("Invalid A4Tech CPI code.");
  }
  if (preset.scaleX < 0 || preset.scaleX > 0xff || preset.scaleY < 0 || preset.scaleY > 0xff) {
    throw new RangeError("Invalid A4Tech axis scale.");
  }
  if (!Number.isInteger(pollingCode) || pollingCode < 0 || pollingCode > 0xff) {
    throw new RangeError("Invalid A4Tech polling code.");
  }
  const body = new Uint8Array(13);
  body.set([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, levelCount, level, preset.scaleX, preset.scaleY, preset.code, pollingCode]);
  return body;
}

/**
 * Build the `0x0d` live sensitivity body for the Bloody R90 Plus (`0xFF30`).
 * Wire layout: `07 0d 00 00 00 00 00 00 <mode> <activeSlot> <codeX> <codeY> 00 <pollingCode>`.
 */
export function a4techR90PlusSensitivityRequest(
  mode: number,
  activeSlot: number,
  codeX: number,
  codeY: number,
  pollingCode: number,
): Uint8Array {
  if (!Number.isInteger(mode) || mode < 0 || mode > 0xff) {
    throw new RangeError("Invalid Bloody R90 Plus sensitivity mode.");
  }
  if (!Number.isInteger(activeSlot) || activeSlot < 0 || activeSlot > 4) {
    throw new RangeError("Bloody R90 Plus active DPI slot must be 0..4.");
  }
  if (!Number.isInteger(codeX) || codeX < 0 || codeX > 0xff || !Number.isInteger(codeY) || codeY < 0 || codeY > 0xff) {
    throw new RangeError("Invalid Bloody R90 Plus CPI code.");
  }
  if (!Number.isInteger(pollingCode) || pollingCode < 0 || pollingCode > 0xff) {
    throw new RangeError("Invalid Bloody R90 Plus polling code.");
  }
  return Uint8Array.of(0x00, 0x00, 0x00, 0x00, 0x00, 0x00, mode, activeSlot, codeX, codeY, 0x00, pollingCode);
}

/** Reply to `0x1f`: configuration family and firmware version. */
export interface A4TechInfo {
  family: number;
  firmware: number;
  flags: number;
}

/**
 * Parse a `0x1f` reply (`0xFF32` generation, e.g. R36 Ultra).
 */
export function a4techParseInfo(reply: Uint8Array): A4TechInfo {
  if (reply.length < 16 || reply[0] !== A4TECH_REPORT_ID || reply[1] !== A4TECH_COMMAND.info) {
    throw new Error("Unexpected A4Tech identification reply.");
  }
  return {
    family: reply[10]! | (reply[11]! << 8),
    firmware: reply[12]!,
    flags: reply[9]!,
  };
}

/**
 * Parse a `0x1f` reply from the `0xFF30` 72-byte Bloody 7 generation (e.g. R90 Plus).
 * Captured on R90 Plus (`09da:56dc`):
 * `07 1f 00 00 00 00 00 00 00  22 40 00 d1 00 00 00 0f  00`
 * (`flags=0x22`, `family=0x0040`, `firmware=0xd1`).
 */
export function a4techParseLegacyInfo(reply: Uint8Array): A4TechInfo {
  if (reply.length < 16 || reply[0] !== A4TECH_REPORT_ID || reply[1] !== A4TECH_COMMAND.info) {
    throw new Error("Unexpected A4Tech legacy identification reply.");
  }
  return {
    flags: reply[9]!,
    family: reply[10]! | (reply[11]! << 8),
    firmware: reply[12]!,
  };
}

/** Fields of the `0x06` status report that describe the active sensitivity. */
export interface A4TechStatus {
  levelCount: number;
  level: number;
  scaleX: number;
  scaleY: number;
  code: number;
  pollingCode: number;
}

/**
 * Level index to put in a `0x0d` request.
 */
export function a4techRequestLevel(status: A4TechStatus): number {
  const level = status.level - 1;
  if (level < 0 || level >= status.levelCount) {
    throw new RangeError(`A4Tech status level ${status.level} is outside ${status.levelCount} levels.`);
  }
  return level;
}

/**
 * Parse the `07 01` status report.
 */
export function a4techParseStatus(report: Uint8Array): A4TechStatus | null {
  if (report.length < 16 || report[0] !== A4TECH_REPORT_ID || report[1] !== 0x01) return null;
  const levelCount = report[8]!;
  if (levelCount < 1 || levelCount > 5) return null;
  const level = report[9]!;
  return {
    levelCount,
    level,
    scaleX: report[10]!,
    scaleY: report[11]!,
    code: report[12]!,
    pollingCode: report[13]!,
  };
}

/** Enable or disable the status input reports with a `0x09` request. */
export function a4techStatusRequest(enabled: boolean): Uint8Array {
  return Uint8Array.of(0x00, 0x00, 0x00, 0x00, 0x00, 0x00, enabled ? 0x01 : 0x00);
}

/** Body of a `0x02` memory read of `words` 16-bit words from `address`. */
export function a4techMemoryReadRequest(address: number, words: number): Uint8Array {
  if (!Number.isInteger(address) || address < 0 || address > 0xffff || address % 2 !== 0) {
    throw new RangeError("A4Tech memory address must be an even 16-bit word address.");
  }
  if (!Number.isInteger(words) || words < 1 || words > A4TECH_READ_WORDS) {
    throw new RangeError(`An A4Tech memory read carries 1..${A4TECH_READ_WORDS} words.`);
  }
  return Uint8Array.of(0x00, (address >> 8) & 0xff, address & 0xff, words);
}

/**
 * Data bytes of a `0x02` reply, or null while the mouse has not filled it in.
 * Works for both 64-byte (`0xFF32`) and 72-byte (`0xFF30`) replies.
 */
export function a4techMemoryReadReply(reply: Uint8Array): Uint8Array | null {
  if (reply.length < A4TECH_REPORT_LENGTH || reply[0] !== A4TECH_REPORT_ID || reply[1] !== A4TECH_COMMAND.memoryRead) {
    throw new Error("Unexpected A4Tech memory reply.");
  }
  const data = reply.slice(8);
  return data.some((byte) => byte !== 0) ? data : null;
}

/**
 * Recompute the two checksum words of a Bloody configuration block.
 *
 * Word 2 is the sum of the data words and word 3 the index-weighted sum, both
 * modulo 2^16 and both counting from word 4.
 */
export function a4techBlockChecksums(words: readonly number[]): { sum: number; weighted: number } {
  let sum = 0;
  let weighted = 0;
  for (let index = 4; index < words.length; index += 1) {
    const word = words[index]! & 0xffff;
    sum = (sum + word) & 0xffff;
    weighted = (weighted + index * word) & 0xffff;
  }
  return { sum, weighted };
}

/** Flash page storing sensitivity (DPI slots + polling rate) on the Bloody R90 Plus. */
export const A4TECH_R90_PLUS_CONFIG_PAGE = 0x1f;
/** Number of 16-bit words in flash page `0x1f` (256 bytes). */
export const A4TECH_R90_PLUS_PAGE_WORDS = 128;
/** Number of 16-bit words returned per 72-byte `0x02` memory read (64 data bytes). */
export const A4TECH_R90_PLUS_READ_CHUNK_WORDS = 32;
/** Number of 16-bit words written per `0x2f 0x79` flash chunk (32 data bytes). */
export const A4TECH_R90_PLUS_WRITE_CHUNK_WORDS = 16;

/** Flash page storing Bloody R90 Plus button/profile settings including Key Response (`0x2000..0x224f`). */
export const A4TECH_R90_PLUS_PROFILE_PAGE = 0x20;

/** Total 16-bit words in the Bloody R90 Plus profile block (37 × 16-word chunks = 592 words). */
export const A4TECH_R90_PLUS_PROFILE_WORDS = 592;

/** Minimum and maximum Key Response (debounce) values in milliseconds on Bloody R90 Plus. */
export const A4TECH_R90_PLUS_MIN_DEBOUNCE_MS = 1;
export const A4TECH_R90_PLUS_MAX_DEBOUNCE_MS = 18;

export interface A4TechR90PlusConfig {
  mode: number;
  activeSlot: number;
  slots: Array<{ x: number; y: number }>;
  pollingCode: number;
}

/** Parse the sensitivity fields from flash page `0x1f` (at least 32 16-bit words). */
export function a4techR90PlusParseConfigPage(words: readonly number[]): A4TechR90PlusConfig {
  if (words.length < 32) {
    throw new RangeError("Bloody R90 Plus config page needs at least 32 words.");
  }
  if ((words[0]! & 0xffff) !== 0xa4a4) {
    throw new Error("Unexpected Bloody R90 Plus config page header.");
  }
  const { sum, weighted } = a4techBlockChecksums(words);
  if (sum !== (words[2]! & 0xffff) || weighted !== (words[3]! & 0xffff)) {
    throw new Error("Bloody R90 Plus config page checksum mismatch.");
  }
  const mode = words[4]!;
  const activeSlot = words[5]!;
  if (activeSlot > 4) {
    throw new RangeError(`Bloody R90 Plus active slot ${activeSlot} is outside 0..4.`);
  }
  const slots: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < 5; i += 1) {
    slots.push({ x: words[6 + i * 3]! & 0xff, y: words[7 + i * 3]! & 0xff });
  }
  return {
    mode,
    activeSlot,
    slots,
    pollingCode: words[30]! & 0xff,
  };
}

/**
 * Return a copy of flash page `0x1f` with the requested fields updated and
 * header words `0..3` (`0xffff, 0xffff, sum, weighted`) recomputed for flashing.
 */
export function a4techR90PlusPatchConfigPage(
  words: readonly number[],
  patch: { activeSlot?: number; dpiCode?: number; pollingCode?: number },
): number[] {
  if (words.length !== A4TECH_R90_PLUS_PAGE_WORDS) {
    throw new RangeError(`Bloody R90 Plus config page must have ${A4TECH_R90_PLUS_PAGE_WORDS} words.`);
  }
  const next = words.slice();
  const slot = patch.activeSlot ?? next[5]!;
  if (!Number.isInteger(slot) || slot < 0 || slot > 4) {
    throw new RangeError("Bloody R90 Plus active DPI slot must be 0..4.");
  }
  next[5] = slot;
  if (patch.dpiCode !== undefined) {
    if (!Number.isInteger(patch.dpiCode) || patch.dpiCode < 0 || patch.dpiCode > 0xff) {
      throw new RangeError("Invalid Bloody R90 Plus CPI code.");
    }
    next[6 + slot * 3] = patch.dpiCode;
    next[7 + slot * 3] = patch.dpiCode;
  }
  if (patch.pollingCode !== undefined) {
    if (!Number.isInteger(patch.pollingCode) || patch.pollingCode < 0 || patch.pollingCode > 0xff) {
      throw new RangeError("Invalid Bloody R90 Plus polling code.");
    }
    next[30] = patch.pollingCode;
  }
  next[0] = 0xffff;
  next[1] = 0xffff;
  const { sum, weighted } = a4techBlockChecksums(next);
  next[2] = sum;
  next[3] = weighted;
  return next;
}

/**
 * Encode a flash block into 72-byte `07 2f 79 <addrHi> <addrLo> 80 00 00`
 * feature-report frames (16 words = 32 data bytes per chunk). Supports both
 * 128-word page `0x1f` (`0x1f00..0x1f70`) and 592-word page `0x20` (`0x2000..0x2240`).
 */
export function a4techR90PlusFlashWriteFrames(startPage: number, words: readonly number[]): Uint8Array[] {
  if (words.length === 0 || words.length % A4TECH_R90_PLUS_WRITE_CHUNK_WORDS !== 0) {
    throw new RangeError(`Bloody R90 Plus flash block length must be a positive multiple of ${A4TECH_R90_PLUS_WRITE_CHUNK_WORDS} words.`);
  }
  const frames: Uint8Array[] = [];
  const baseAddr = (startPage & 0xff) << 8;
  for (let wordOff = 0; wordOff < words.length; wordOff += A4TECH_R90_PLUS_WRITE_CHUNK_WORDS) {
    const addr = baseAddr + wordOff;
    const out = new Uint8Array(A4TECH_LEGACY_REPORT_LENGTH);
    out.set([A4TECH_REPORT_ID, A4TECH_COMMAND.configBlock, 0x79, (addr >> 8) & 0xff, addr & 0xff, 0x80, 0x00, 0x00]);
    for (let i = 0; i < A4TECH_R90_PLUS_WRITE_CHUNK_WORDS; i += 1) {
      const word = words[wordOff + i]! & 0xffff;
      out[8 + i * 2] = word & 0xff;
      out[8 + i * 2 + 1] = (word >> 8) & 0xff;
    }
    frames.push(out);
  }
  return frames;
}

/**
 * Payload for a live `0x0c` Key Response (debounce) update on Bloody R90 Plus.
 * Wire frame: `07 0c 00 00 00 00 00 00 00 80 <debounceMs> 00`.
 */
export function a4techR90PlusKeyResponseRequest(debounceMs: number): Uint8Array {
  if (
    !Number.isInteger(debounceMs) ||
    debounceMs < A4TECH_R90_PLUS_MIN_DEBOUNCE_MS ||
    debounceMs > A4TECH_R90_PLUS_MAX_DEBOUNCE_MS
  ) {
    throw new RangeError(
      `Bloody R90 Plus debounce must be an integer in ${A4TECH_R90_PLUS_MIN_DEBOUNCE_MS}..${A4TECH_R90_PLUS_MAX_DEBOUNCE_MS} ms.`,
    );
  }
  return Uint8Array.of(0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80, debounceMs, 0x00);
}

/** Decoded Bloody R90 Plus profile settings from flash page `0x20` (`0x2000..0x224f`). */
export interface A4TechR90PlusProfile {
  debounceMs: number;
}

/**
 * Parse and checksum-verify the 592-word Bloody R90 Plus profile block (`0x2000..0x224f`).
 * Refuses blocks whose `0xa4a4` marker or dual 16-bit checksums do not match so the
 * driver never overwrites an unknown profile layout.
 */
export function a4techR90PlusParseProfilePage(words: readonly number[]): A4TechR90PlusProfile {
  if (words.length < 16) {
    throw new RangeError("Bloody R90 Plus profile page must have at least 16 words.");
  }
  if (words[0] !== 0xa4a4) {
    throw new Error("Unexpected Bloody R90 Plus profile page header.");
  }
  const { sum, weighted } = a4techBlockChecksums(words);
  if (sum !== (words[2]! & 0xffff) || weighted !== (words[3]! & 0xffff)) {
    throw new Error("Bloody R90 Plus profile page checksum mismatch.");
  }
  const debounceMs = words[6]! & 0xff;
  if (debounceMs < A4TECH_R90_PLUS_MIN_DEBOUNCE_MS || debounceMs > A4TECH_R90_PLUS_MAX_DEBOUNCE_MS) {
    throw new Error(`Unexpected Bloody R90 Plus debounce value ${debounceMs} ms.`);
  }
  return { debounceMs };
}

/**
 * Return a copy of the 592-word profile block (`0x2000..0x224f`) with word 6
 * (`debounceMs`) updated and header words `0..3` (`0xffff, 0xffff, sum, weighted`)
 * recomputed for flashing.
 */
export function a4techR90PlusPatchProfilePage(words: readonly number[], debounceMs: number): number[] {
  if (words.length < 16) {
    throw new RangeError("Bloody R90 Plus profile page must have at least 16 words.");
  }
  if (
    !Number.isInteger(debounceMs) ||
    debounceMs < A4TECH_R90_PLUS_MIN_DEBOUNCE_MS ||
    debounceMs > A4TECH_R90_PLUS_MAX_DEBOUNCE_MS
  ) {
    throw new RangeError(
      `Bloody R90 Plus debounce must be an integer in ${A4TECH_R90_PLUS_MIN_DEBOUNCE_MS}..${A4TECH_R90_PLUS_MAX_DEBOUNCE_MS} ms.`,
    );
  }
  const next = words.slice();
  next[6] = debounceMs;
  next[0] = 0xffff;
  next[1] = 0xffff;
  const { sum, weighted } = a4techBlockChecksums(next);
  next[2] = sum;
  next[3] = weighted;
  return next;
}

/** Passive Interrupt IN Report 7 sub-types carrying battery telemetry on Bloody R90 Plus. */
export const A4TECH_R90_PLUS_BATTERY_REPORT_TYPE = 0x09;
export const A4TECH_R90_PLUS_BATTERY_EXTENDED_REPORT_TYPE = 0x19;

/** Default 10-bit 4.2 V reference ADC for A7127 / SN8F22E83B Bloody R-series dongles (`0x03d0`). */
export const A4TECH_R90_PLUS_DEFAULT_REF_ADC = 976;

const A4TECH_R90_PLUS_MAX_CELL_MV = 4300;

/**
 * Voltage (V) -> percentage (0..100) discharging lookup table from
 * BloodyWorkShop8 `Sys_battery::InitTables` (`VA 0x01613DE4`).
 */
export const A4TECH_R90_PLUS_DISCHARGE_LUT: readonly number[] = [
  0.0000, 3.5372, 3.5803, 3.6147, 3.6384, 3.6490, 3.6544, 3.6579, 3.6605, 3.6627,
  3.6645, 3.6671, 3.6721, 3.6789, 3.6847, 3.6894, 3.6940, 3.6985, 3.7033, 3.7079,
  3.7116, 3.7149, 3.7180, 3.7207, 3.7238, 3.7270, 3.7302, 3.7336, 3.7371, 3.7401,
  3.7430, 3.7460, 3.7485, 3.7511, 3.7531, 3.7549, 3.7571, 3.7591, 3.7610, 3.7633,
  3.7651, 3.7674, 3.7695, 3.7717, 3.7742, 3.7766, 3.7791, 3.7815, 3.7843, 3.7871,
  3.7899, 3.7926, 3.7957, 3.7987, 3.8025, 3.8057, 3.8090, 3.8129, 3.8164, 3.8208,
  3.8251, 3.8295, 3.8344, 3.8396, 3.8453, 3.8512, 3.8575, 3.8640, 3.8709, 3.8774,
  3.8838, 3.8904, 3.8967, 3.9027, 3.9090, 3.9150, 3.9211, 3.9272, 3.9332, 3.9395,
  3.9456, 3.9516, 3.9577, 3.9641, 3.9705, 3.9772, 3.9840, 3.9909, 3.9981, 4.0058,
  4.0132, 4.0209, 4.0285, 4.0366, 4.0443, 4.0521, 4.0595, 4.0671, 4.0753, 4.0834,
  4.0918,
];

/**
 * Voltage (V) -> percentage (0..100) charging lookup table (evaluated at `v - 0.01`)
 * from BloodyWorkShop8 `Sys_battery::InitTables` (`VA 0x01613F78`).
 */
export const A4TECH_R90_PLUS_CHARGE_LUT: readonly number[] = [
  0.0000, 3.7616, 3.8033, 3.8361, 3.8584, 3.8675, 3.8714, 3.8734, 3.8745, 3.8752,
  3.8756, 3.8767, 3.8802, 3.8855, 3.8898, 3.8930, 3.8961, 3.8991, 3.9024, 3.9055,
  3.9077, 3.9096, 3.9111, 3.9124, 3.9139, 3.9157, 3.9175, 3.9194, 3.9213, 3.9228,
  3.9243, 3.9258, 3.9268, 3.9279, 3.9284, 3.9287, 3.9294, 3.9299, 3.9303, 3.9312,
  3.9315, 3.9323, 3.9329, 3.9336, 3.9346, 3.9356, 3.9365, 3.9375, 3.9388, 3.9401,
  3.9414, 3.9426, 3.9442, 3.9458, 3.9480, 3.9498, 3.9516, 3.9540, 3.9560, 3.9590,
  3.9618, 3.9646, 3.9681, 3.9717, 3.9760, 3.9804, 3.9852, 3.9903, 3.9956, 4.0006,
  4.0056, 4.0107, 4.0154, 4.0200, 4.0248, 4.0293, 4.0339, 4.0386, 4.0430, 4.0478,
  4.0525, 4.0569, 4.0616, 4.0665, 4.0714, 4.0766, 4.0820, 4.0874, 4.0931, 4.0992,
  4.1051, 4.1114, 4.1175, 4.1241, 4.1303, 4.1366, 4.1426, 4.1487, 4.1554, 4.1620,
  4.1689,
];

export type A4TechR90PlusBatteryState = "Charging" | "Full" | "Discharging";

/** Decoded Bloody R90 Plus passive battery report (`07 09` or `07 19`). */
export interface A4TechR90PlusBattery {
  percent: number;
  state: A4TechR90PlusBatteryState;
  voltageMv: number | null;
  refAdc: number;
  factoryAdc: number;
  stableAdc: number;
  runningAdc: number;
  usbPlugged: boolean;
  chargeDone: boolean;
}

/** Map a discharging cell voltage (V) to `0..100` using BloodyWorkShop8 `T1_DISCHARGE`. */
export function a4techR90PlusLookupDischarge(volts: number): number {
  if (volts < 0) return 0;
  for (let i = 0; i < 100; i += 1) {
    if (volts >= A4TECH_R90_PLUS_DISCHARGE_LUT[i]! && volts < A4TECH_R90_PLUS_DISCHARGE_LUT[i + 1]!) {
      return i;
    }
  }
  return 100;
}

/** Map a charging cell voltage (V) to `0..100` using BloodyWorkShop8 `T2_CHARGE`. */
export function a4techR90PlusLookupCharge(volts: number): number {
  const adjusted = volts - 0.01;
  if (adjusted < 0) return 0;
  for (let i = 0; i < 100; i += 1) {
    if (adjusted >= A4TECH_R90_PLUS_CHARGE_LUT[i]! && adjusted < A4TECH_R90_PLUS_CHARGE_LUT[i + 1]!) {
      return i;
    }
  }
  return 100;
}

/**
 * Parse a Bloody R90 Plus passive Interrupt IN report 7 battery frame (`07 09`
 * packed 32-bit format or `07 19` extended 6-byte format).
 *
 * Returns `null` for non-battery reports, non-mouse device slots (e.g. keyboard
 * slot `2`), or invalid ADC readings filtered by `Sys_battery::ProcessReport`.
 */
export function a4techR90PlusParseBatteryReport(
  report: Uint8Array,
  defaultRefAdc = A4TECH_R90_PLUS_DEFAULT_REF_ADC,
): A4TechR90PlusBattery | null {
  if (report[0] !== A4TECH_REPORT_ID) return null;

  let deviceSlot: number;
  let factoryAdc: number;
  let stableAdc: number;
  let runningAdc: number;
  let flagsByte: number;

  if (report[1] === A4TECH_R90_PLUS_BATTERY_REPORT_TYPE) {
    if (report.length < 7) return null;
    const raw = (report[2]! | (report[3]! << 8) | (report[4]! << 16) | (report[5]! << 24)) >>> 0;
    deviceSlot = report[6]! & 0x0f;
    factoryAdc = raw & 0x3ff;
    stableAdc = (raw >>> 10) & 0x3ff;
    runningAdc = (raw >>> 20) & 0x3ff;
    flagsByte = report[5]!;
  } else if (report[1] === A4TECH_R90_PLUS_BATTERY_EXTENDED_REPORT_TYPE) {
    if (report.length < 8) return null;
    factoryAdc = (report[2]! | (report[3]! << 8)) & 0x3ff;
    deviceSlot = (report[3]! >>> 4) & 0x0f;
    stableAdc = (report[4]! | (report[5]! << 8)) & 0x3ff;
    runningAdc = (report[6]! | (report[7]! << 8)) & 0x3ff;
    flagsByte = report[7]!;
  } else {
    return null;
  }

  // Slot 1 = mouse, slot 2 = keyboard.
  if (deviceSlot !== 1) return null;

  const usbPlugged = (flagsByte & 0x80) !== 0;
  const chargeDone = (flagsByte & 0x40) !== 0;
  const refAdc = factoryAdc !== 0 && factoryAdc !== 0x3ff ? factoryAdc : defaultRefAdc;
  if (refAdc <= 0) return null;

  const runningV = (runningAdc / refAdc) * 4.2;
  const stableV = (stableAdc / refAdc) * 4.2;

  // Invalid-frame filters from BloodyWorkShop8 Sys_battery::ProcessReport.
  if (usbPlugged && runningV < 3.3) return null;
  if (runningAdc === 0 && (stableAdc === 0 || stableAdc === 0x3ff)) return null;

  let state: A4TechR90PlusBatteryState;
  let percent: number;
  if (usbPlugged && chargeDone) {
    state = "Full";
    percent = 100;
  } else if (usbPlugged) {
    state = "Charging";
    percent = Math.min(99, a4techR90PlusLookupCharge(runningV));
  } else {
    state = "Discharging";
    const sampleV = runningAdc > 0 ? runningV : stableV;
    percent = a4techR90PlusLookupDischarge(sampleV);
  }

  const voltageMv = Math.round((runningAdc > 0 ? runningV : stableV) * 1000);
  return {
    percent,
    state,
    voltageMv: voltageMv <= A4TECH_R90_PLUS_MAX_CELL_MV ? voltageMv : null,
    refAdc,
    factoryAdc,
    stableAdc,
    runningAdc,
    usbPlugged,
    chargeDone,
  };
}

/** Parse Oscar flash word bounds (`startAddr`, `endAddr`) from a `07 05` reply. */
export function a4techParseOscarBounds(reply: Uint8Array): { startAddr: number; endAddr: number } | null {
  if (reply.length < 18 || reply[0] !== A4TECH_REPORT_ID || reply[1] !== A4TECH_COMMAND.oscarInfo) {
    return null;
  }
  const startAddr = reply[14]! | (reply[15]! << 8);
  const endAddr = reply[16]! | (reply[17]! << 8);
  if (startAddr === 0 || endAddr <= startAddr) return null;
  return { startAddr, endAddr };
}

export * from "./oscar.ts";
