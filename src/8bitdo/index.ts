/**
 * 8BitDo Retro R8 Mouse through its 2.4 GHz receiver (`2dc8:5206`).
 *
 * Sources, kept apart from guesses (see docs/8bitdo-retro-r8.md):
 *
 * - The vendor tool, 8BitDo Ultimate Software V2 (Windows V1.38), read
 *   statically: which commands it sends to this receiver, which reply bytes it
 *   checks, and where it reads each value from. No vendor code is copied here.
 * - Read-only replies captured from a Retro R8 NES Edition on Linux
 *   (receiver firmware with Realtek SDK string "RTK20250227D"), including the
 *   DPI button stepping the active stage while the replies were watched.
 *
 * Wire format, on the receiver's vendor collection (usage page 0xFF00, usage
 * 0x01), 64-byte unnumbered output and input reports:
 *
 * - mouse settings: `01 06 <cmd> 01 [args]` reads. The receiver acknowledges
 *   at once with `21 06 <cmd> 01 … 14` while it forwards the request over the
 *   air; the mouse's own reply `01 06 <cmd> 11 <payload>` follows a few ms
 *   later. Only the acknowledgement arrives when the mouse is asleep or
 *   switched off. The mouse answers ids it does not use with an empty `11`
 *   reply, so a reply is only trusted when it carries the expected payload;
 * - receiver: `06 <class> <id> 01` reads; the reply is `26 <class> <id> 11
 *   <payload>`.
 *
 * Writes use op `04` (`01 06 <cmd> 04 <payload>`), the vendor tool's layouts
 * for lift-off, the active DPI stage, the DPI table and the polling rate; the
 * reply sets bit `0x04` in byte 3. Only those reads and writes are encoded. The
 * R8 drops off the receiver on some mouse command ids the vendor tool never
 * sends (0x1E and 0x20), and the receiver's `06 04 …` / `06 07 …` frames are
 * its flash-erase and reset commands, so nothing else should be sent.
 */

export const EIGHTBITDO_VENDOR_ID = 0x2dc8;
/** Retro R8 2.4 GHz receiver. */
export const EIGHTBITDO_R8_RECEIVER_PRODUCT_ID = 0x5206;
/**
 * The same mouse over Bluetooth LE. It reports its battery through the
 * standard GATT Battery Service, which the operating system reads; the vendor
 * channel over Bluetooth is not mapped yet, so no driver claims this id.
 */
export const EIGHTBITDO_R8_BLUETOOTH_PRODUCT_ID = 0x5205;

export const EIGHTBITDO_PRODUCT_NAMES: ReadonlyMap<number, string> = new Map([
  [EIGHTBITDO_R8_RECEIVER_PRODUCT_ID, "8BitDo Retro R8 Mouse"],
]);
export const EIGHTBITDO_PRODUCT_IDS: readonly number[] = [...EIGHTBITDO_PRODUCT_NAMES.keys()];

export const EIGHTBITDO_USAGE_PAGE = 0xff00;
export const EIGHTBITDO_USAGE = 0x01;
/** Output and input reports are unnumbered. */
export const EIGHTBITDO_REPORT_ID = 0;
export const EIGHTBITDO_REPORT_SIZE = 64;

const MOUSE_PREFIX = [0x01, 0x06] as const;
const RECEIVER_PREFIX = 0x06;
const RECEIVER_REPLY_PREFIX = 0x26;
const OP_READ = 0x01;
const OP_WRITE = 0x04;
/** Byte 0 of the receiver's "forwarded to the mouse" acknowledgement. */
const FORWARDED = 0x21;

/** Mouse setting commands, read with `01 06 <cmd> 01`. */
export const EIGHTBITDO_CMD = {
  pollingRate: 0x0d,
  activeDpi: 0x12,
  wheelDirection: 0x23,
  wheelSpeed: 0x24,
  edition: 0x25,
  liftOff: 0x26,
  leftHanded: 0x27,
  /** Takes one argument: 0 for the X axis, 1 for Y. */
  dpiTable: 0x28,
} as const;

/** Receiver queries, read with `06 <class> <id> 01`. */
export const EIGHTBITDO_RECEIVER_QUERY = {
  /** Payload byte 0 is 1 while the mouse is linked to the receiver. */
  link: [0x03, 0x0a],
  /** The receiver's own firmware version; see `eightBitDoParseFirmwareVersion`. */
  version: [0x02, 0x03],
} as const;

export type EightBitDoMouseCommand = (typeof EIGHTBITDO_CMD)[keyof typeof EIGHTBITDO_CMD];
export type EightBitDoReceiverQuery = (typeof EIGHTBITDO_RECEIVER_QUERY)[keyof typeof EIGHTBITDO_RECEIVER_QUERY];

const READABLE_COMMANDS: ReadonlySet<number> = new Set(Object.values(EIGHTBITDO_CMD));

/** 64-byte report that reads one mouse setting. */
export function eightBitDoEncodeMouseRead(command: EightBitDoMouseCommand, args: readonly number[] = []): Uint8Array<ArrayBuffer> {
  if (!READABLE_COMMANDS.has(command)) throw new RangeError(`0x${command.toString(16)} is not a known 8BitDo read.`);
  if (args.length > EIGHTBITDO_REPORT_SIZE - 4) throw new RangeError("8BitDo reads carry at most 60 argument bytes.");
  const report = new Uint8Array(EIGHTBITDO_REPORT_SIZE);
  report.set([...MOUSE_PREFIX, command, OP_READ]);
  args.forEach((value, i) => { report[4 + i] = value & 0xff; });
  return report;
}

/**
 * 64-byte report that reads the mouse's firmware version: `01 04 04 01`, a
 * different class from the settings reads. The reply is `01 04 04 11 …`.
 */
export function eightBitDoEncodeMouseVersionRead(): Uint8Array<ArrayBuffer> {
  const report = new Uint8Array(EIGHTBITDO_REPORT_SIZE);
  report.set([0x01, 0x04, 0x04, OP_READ]);
  return report;
}

/** 64-byte report that queries the receiver itself. */
export function eightBitDoEncodeReceiverRead(query: EightBitDoReceiverQuery): Uint8Array<ArrayBuffer> {
  // Other receiver classes erase flash or reset the receiver: only the known reads are encoded.
  const known = Object.values(EIGHTBITDO_RECEIVER_QUERY).some(([c, k]) => c === query[0] && k === query[1]);
  if (query.length !== 2 || !known) throw new RangeError(`${query.join(",")} is not a known 8BitDo receiver read.`);
  const report = new Uint8Array(EIGHTBITDO_REPORT_SIZE);
  report.set([RECEIVER_PREFIX, query[0], query[1], OP_READ]);
  return report;
}

/**
 * Payload of the reply to `request`, or null when `reply` answers something
 * else, is the receiver's forwarding acknowledgement, or is too short.
 */
export function eightBitDoDecodeReply(reply: Uint8Array, request: Uint8Array): Uint8Array | null {
  if (reply.length < 4 || request.length < 4) return null;
  if (reply[0] === FORWARDED) return null;
  const expected = request[0] === RECEIVER_PREFIX ? RECEIVER_REPLY_PREFIX : request[0];
  if (reply[0] !== expected || reply[1] !== request[1] || reply[2] !== request[2]) return null;
  // The vendor tool accepts a reply whose byte 3 carries the request's op bit:
  // `11` answers a read (op `01`), `14` a write (op `04`).
  if (((reply[3] ?? 0) & request[3]!) === 0) return null;
  return reply.subarray(4);
}

/**
 * True for the receiver's immediate acknowledgement of a mouse request. It is
 * not the answer: keep waiting for the mouse's own reply.
 */
export function eightBitDoIsForwarded(reply: Uint8Array, request: Uint8Array): boolean {
  return reply[0] === FORWARDED && reply[1] === request[1] && reply[2] === request[2];
}

export function eightBitDoParseLink(payload: Uint8Array): boolean {
  return payload[0] === 1;
}

const u16 = (bytes: Uint8Array, offset: number): number => (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);

export interface EightBitDoActiveDpi {
  stageCount: number;
  /** 0-based. */
  activeStage: number;
  dpi: number;
}

/** `<stage count> <active stage> <dpi u16 LE>` followed by the stage table. */
export function eightBitDoParseActiveDpi(payload: Uint8Array): EightBitDoActiveDpi | null {
  if (payload.length < 4) return null;
  const stageCount = payload[0]!;
  const activeStage = payload[1]!;
  const dpi = u16(payload, 2);
  if (stageCount === 0 || activeStage >= stageCount || dpi === 0) return null;
  return { stageCount, activeStage, dpi };
}

export interface EightBitDoDpiTable {
  axis: 0 | 1;
  /** Bit n set when stage n is enabled. */
  enabledMask: number;
  /** All six stored stages, enabled or not. */
  stages: number[];
}

/** `<axis> <enabled mask> <six dpi u16 LE>`. */
export function eightBitDoParseDpiTable(payload: Uint8Array): EightBitDoDpiTable | null {
  if (payload.length < 14) return null;
  const axis = payload[0];
  if (axis !== 0 && axis !== 1) return null;
  const stages = Array.from({ length: 6 }, (_, i) => u16(payload, 2 + i * 2));
  return { axis, enabledMask: payload[1]!, stages };
}

/** Enabled stages in order. */
export function eightBitDoEnabledStages(table: EightBitDoDpiTable): number[] {
  return table.stages.filter((dpi, i) => dpi > 0 && (table.enabledMask & (1 << i)) !== 0);
}

export interface EightBitDoPolling {
  /** Rates the mouse offers, in Hz. */
  rates: number[];
  /** All six stored rate slots, unused ones 0; written back unchanged. */
  slots: number[];
  /** Byte 0 as the mouse reported it (the rate count); written back unchanged. */
  count: number;
  /** 0-based index into `rates`. */
  activeIndex: number;
  rateHz: number;
}

/** `<rate count> <active index> 00 00 <six rates u16 LE>`; unused slots are 0. */
export function eightBitDoParsePolling(payload: Uint8Array): EightBitDoPolling | null {
  if (payload.length < 6) return null;
  const count = payload[0]!;
  const activeIndex = payload[1]!;
  const slots = Array.from({ length: 6 }, (_, i) => u16(payload, 4 + i * 2));
  const rates = slots.slice(0, count).filter((hz) => hz > 0);
  const rateHz = rates[activeIndex];
  if (rateHz === undefined) return null;
  return { rates, slots, count, activeIndex, rateHz };
}

/** Lift-off setting: the vendor tool offers 1 (lower) and 2 (higher). */
export function eightBitDoParseLiftOff(payload: Uint8Array): 1 | 2 | null {
  const value = payload[0];
  return value === 1 || value === 2 ? value : null;
}

/** Shell editions, by the value the vendor tool picks the product picture with. */
export const EIGHTBITDO_R8_EDITIONS: ReadonlyMap<number, string> = new Map([
  [0, "Xbox Edition"],
  [1, "N Edition"],
  [3, "C64 Edition"],
  [7, "Forest Edition"],
  [8, "GoW Edition"],
]);

/**
 * Firmware version from a mouse (`01 04 04`) or receiver (`06 02 03`) version
 * reply: major in payload byte 8, minor in byte 14, shown as "11.03" the way
 * the vendor tool and 8BitDo's firmware catalog write it. Null when both are 0
 * or the payload is too short.
 */
export function eightBitDoParseFirmwareVersion(payload: Uint8Array): string | null {
  if (payload.length < 15) return null;
  const major = payload[8]!;
  const minor = payload[14]!;
  if (major === 0 && minor === 0) return null;
  return `${major}.${String(minor).padStart(2, "0")}`;
}

/** The edition sits in payload byte 3. */
export function eightBitDoParseEdition(payload: Uint8Array): string | null {
  return EIGHTBITDO_R8_EDITIONS.get(payload[3] ?? -1) ?? null;
}

// ── Writes ───────────────────────────────────────────────────────────────────

/** DPI the vendor tool accepts for the Retro R8: 50 to 26,000 in steps of 50. */
export const EIGHTBITDO_R8_DPI = { min: 50, max: 26000, step: 50 } as const;
export const EIGHTBITDO_DPI_STAGE_COUNT = 6;

const WRITABLE_COMMANDS: ReadonlySet<number> = new Set([
  EIGHTBITDO_CMD.liftOff,
  EIGHTBITDO_CMD.activeDpi,
  EIGHTBITDO_CMD.dpiTable,
  EIGHTBITDO_CMD.pollingRate,
]);

function encodeMouseWrite(command: EightBitDoMouseCommand, payload: readonly number[]): Uint8Array<ArrayBuffer> {
  if (!WRITABLE_COMMANDS.has(command)) throw new RangeError(`0x${command.toString(16)} is not a known 8BitDo write.`);
  const report = new Uint8Array(EIGHTBITDO_REPORT_SIZE);
  report.set([...MOUSE_PREFIX, command, OP_WRITE]);
  payload.forEach((value, i) => { report[4 + i] = value & 0xff; });
  return report;
}

const le16 = (value: number) => [value & 0xff, (value >> 8) & 0xff];

export function eightBitDoIsValidDpi(dpi: number): boolean {
  return Number.isInteger(dpi) && dpi >= EIGHTBITDO_R8_DPI.min && dpi <= EIGHTBITDO_R8_DPI.max
    && dpi % EIGHTBITDO_R8_DPI.step === 0;
}

function assertSlot(slot: number): void {
  if (!Number.isInteger(slot) || slot < 0 || slot >= EIGHTBITDO_DPI_STAGE_COUNT) {
    throw new RangeError(`DPI stage slot must be 0-${EIGHTBITDO_DPI_STAGE_COUNT - 1}.`);
  }
}

/** Lift-off level, 1 (lower) or 2 (higher): `01 06 26 04 <level>`. */
export function eightBitDoEncodeLiftOffWrite(level: 1 | 2): Uint8Array<ArrayBuffer> {
  if (level !== 1 && level !== 2) throw new RangeError("8BitDo lift-off level must be 1 or 2.");
  return encodeMouseWrite(EIGHTBITDO_CMD.liftOff, [level]);
}

/**
 * Selects the active stage: `01 06 12 04 06 <slot> <dpi u16 LE>`, where `dpi`
 * is that slot's value in the table. The leading 6 is what the vendor tool
 * always sends (the stage count).
 */
export function eightBitDoEncodeActiveDpiWrite(slot: number, dpi: number): Uint8Array<ArrayBuffer> {
  assertSlot(slot);
  if (!eightBitDoIsValidDpi(dpi)) throw new RangeError(`${dpi} DPI is outside 50-26000 in steps of 50.`);
  return encodeMouseWrite(EIGHTBITDO_CMD.activeDpi, [EIGHTBITDO_DPI_STAGE_COUNT, slot, ...le16(dpi)]);
}

/** One axis of the stage table: `<axis> <enabled mask> <6 x dpi u16 LE>`. */
export function eightBitDoEncodeDpiTableWrite(table: EightBitDoDpiTable): Uint8Array<ArrayBuffer> {
  if (table.stages.length !== EIGHTBITDO_DPI_STAGE_COUNT) throw new RangeError("8BitDo DPI tables have six stages.");
  table.stages.forEach((dpi, i) => {
    // A disabled stage may hold 0; every enabled one needs a real value.
    const enabled = (table.enabledMask & (1 << i)) !== 0;
    if (!(eightBitDoIsValidDpi(dpi) || (!enabled && dpi === 0))) {
      throw new RangeError(`${dpi} DPI is outside 50-26000 in steps of 50.`);
    }
  });
  return encodeMouseWrite(EIGHTBITDO_CMD.dpiTable, [
    table.axis, table.enabledMask & 0x3f, ...table.stages.flatMap(le16),
  ]);
}

/**
 * Polling: `<rate count> <active index> 00 00 00 00 <6 x Hz u16 LE>`. The
 * write carries the rates two bytes later than the read does, as the vendor
 * tool sends them; the rate list itself is written back unchanged.
 */
export function eightBitDoEncodePollingWrite(polling: EightBitDoPolling, activeIndex: number): Uint8Array<ArrayBuffer> {
  if (polling.slots.length !== 6) throw new RangeError("8BitDo polling carries six rate slots.");
  if (!Number.isInteger(activeIndex) || activeIndex < 0 || activeIndex >= polling.rates.length) {
    throw new RangeError("Polling rate index is out of range.");
  }
  return encodeMouseWrite(EIGHTBITDO_CMD.pollingRate, [
    polling.count, activeIndex, 0, 0, 0, 0, ...polling.slots.flatMap(le16),
  ]);
}
