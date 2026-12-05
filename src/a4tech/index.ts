/**
 * A4Tech Bloody feature-report protocol.
 *
 * Every setting travels as a 64-byte HID feature report with report id 7 on
 * the vendor collection (usage page 0xFF32). The reply to a feature request
 * comes back through the same report id, so a client sends a request with
 * `SET_REPORT` and reads the answer with `GET_REPORT`.
 *
 * Only encoders and parsers live here; transport belongs to the WebHID driver
 * under `src/drivers/a4tech/`.
 *
 * Hardware evidence: A4Tech Bloody R36 Ultra, USB `09da:fa38` (2.4 GHz
 * receiver), vendor collection `ff32:0438`, firmware 0x15. The DPI and
 * polling-rate encodings were written and read back on that unit; see
 * `docs/a4tech-r36-ultra.md` in this repository for the measured frames.
 */

/** A4Tech USB vendor id (`09da`). */
export const A4TECH_VENDOR_ID = 0x09da;

/** Vendor collection that carries the configuration protocol. */
export const A4TECH_USAGE_PAGE = 0xff32;

/** Report id of the configuration feature report. */
export const A4TECH_REPORT_ID = 0x07;

/** Feature report length including the report id. */
export const A4TECH_REPORT_LENGTH = 64;

/** Payload length the driver passes to `sendFeatureReport` (id excluded). */
export const A4TECH_PAYLOAD_LENGTH = A4TECH_REPORT_LENGTH - 1;

/**
 * Wire product ids whose receiver exposes the `ff32` collection. The
 * configuration family byte inside the 0x1f reply is the real model check;
 * a product id alone is never treated as proof of support.
 */
export const A4TECH_PRODUCT_IDS = [0xfa38] as const;

/** Configuration family the protocol was verified against. */
export const A4TECH_R36_ULTRA_FAMILY = 0x0438;

export const A4TECH_COMMAND = {
  info: 0x1f,
  memoryRead: 0x02,
  unlock: 0x25,
  sensitivity: 0x0d,
  status: 0x06,
  statusReporting: 0x09,
  brightness: 0x11,
  configBlock: 0x2f,
} as const;

/**
 * Secret the firmware needs before it answers `0x02` memory reads. Without it
 * the reply to a read is 16 zero bytes; with it the reply carries the data.
 * The four bytes spell "RIB" in the firmware image.
 */
export const A4TECH_UNLOCK_PAYLOAD = [0x00, 0x00, 0x52, 0x49, 0x18, 0x22, 0x01] as const;

/** Bytes of a memory read that fit in one reply. */
export const A4TECH_READ_WORDS = 28;

/**
 * Polling-rate codes carried in byte 13 of the `0x0d` report and echoed at
 * byte 13 of the status report.
 *
 * Measured on the R36 Ultra: 0x01 is 1000 Hz and 0x11 is 2000 Hz, both written
 * and read back. Older Bloody models use the 125/250/500/1000 codes below
 * (`gazab`), so they are listed for the shared driver but stay disabled on the
 * R36 Ultra until that unit is measured.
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
 * hardware: 0x01 is 1000 Hz and 0x11 is 2000 Hz. The report reuses byte 12 and
 * 13 for the CPI code and this rate code; older Bloody models carry the rate
 * at a different offset, so this list is the R36 Ultra's only.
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
 * Linked-axis CPI encoding, from the vendor WorkShop encoder
 * (`code = floor((CPI + 22) / 44) - 1`, both scales 64). `scale` is the byte
 * the linked encoding writes for both axes.
 */
export const A4TECH_LINKED_SCALE = 0x40;

/** Highest CPI the linked encoding stays exact for. */
export const A4TECH_LINKED_MAX_CPI = 12000;

/** Lowest cpi a preset may carry. */
export const A4TECH_MIN_CPI = 100;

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
 *
 * The vendor encoder rounds down, so a code decodes to the top of its
 * 44-CPI bucket: 0x16 is the 1000 CPI setting and decodes to 1012. Callers
 * that show a value from the mouse should snap it back to the grid with
 * `a4techCpiFromCode(code) - 22`, which is the 1000 the slider displayed.
 * Sixteen scales 0x40 means "sensor base"; the code alone selects the bucket.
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
  // 07 0d 00 00 00 00 00 00 <count> <level> <scaleX> <scaleY> <code> <polling>
  // <count> is the status report's byte 8, sent back unchanged: every verified
  // write carried the `04` the mouse reported, so rewriting it would change
  // the preset table on each DPI or rate edit.
  // On the wire byte 13 is the polling code and byte 14 is the X scale high
  // byte (zero for every linked preset), which is why the request carries 13
  // bytes and the reply-side parser reads the same offsets.
  const body = new Uint8Array(13);
  body.set([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, levelCount, level, preset.scaleX, preset.scaleY, preset.code, pollingCode]);
  return body;
}

/** Reply to `0x1f`: configuration family and firmware version. */
export interface A4TechInfo {
  family: number;
  firmware: number;
  flags: number;
}

/**
 * Parse a `0x1f` reply. Offsets follow the reply frame, including the report
 * id at byte 0 and the echoed opcode at byte 1.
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
 *
 * The status report shows the active level 1-based (levels 1..5 for a table of
 * four), while the `0x0d` request wants the zero-based index: on the R36 Ultra
 * a request carrying 4 selected the fifth level. This converts one to the
 * other and refuses an index outside the table.
 */
export function a4techRequestLevel(status: A4TechStatus): number {
  const level = status.level - 1;
  if (level < 0 || level >= status.levelCount) {
    throw new RangeError(`A4Tech status level ${status.level} is outside ${status.levelCount} levels.`);
  }
  return level;
}

/**
 * Parse the `07 01` status report. Byte 2 carries flags that are not part of
 * any setting; everything from byte 8 on describes the active sensitivity.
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
  // Six zero bytes, then the flag at frame byte 8, as the driver sends it.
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
  // `07 02 00 <hi> <lo> <words>`: a reserved zero follows the opcode.
  return Uint8Array.of(0x00, (address >> 8) & 0xff, address & 0xff, words);
}

/**
 * Data bytes of a `0x02` reply, or null while the mouse has not filled it in.
 * The reply echoes the request at bytes 2..4 and the data starts at byte 8.
 */
export function a4techMemoryReadReply(reply: Uint8Array): Uint8Array | null {
  if (reply.length < A4TECH_REPORT_LENGTH || reply[0] !== A4TECH_REPORT_ID || reply[1] !== A4TECH_COMMAND.memoryRead) {
    throw new Error("Unexpected A4Tech memory reply.");
  }
  const data = reply.slice(8, A4TECH_REPORT_LENGTH);
  return data.some((byte) => byte !== 0) ? data : null;
}

/**
 * Recompute the two checksum words of a Bloody configuration block.
 *
 * Word 2 is the sum of the data words and word 3 the index-weighted sum, both
 * modulo 2^16 and both counting from word 4. Confirmed against the sensitivity
 * blocks of an A7 and an A70 dump in the public reverse-engineering notes.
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
