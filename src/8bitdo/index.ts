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
 * Only reads are encoded. The R8 drops off the receiver on some mouse command
 * ids that the vendor tool never sends (0x1E and 0x20), and the receiver's
 * `06 04 …` / `06 07 …` frames are its flash-erase and reset commands, so
 * nothing outside the reads below should be sent.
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
/** Bit set in byte 3 of a reply the device accepted. */
const REPLY_OK = 0x10;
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

/** 64-byte report that queries the receiver itself. */
export function eightBitDoEncodeReceiverRead(query: EightBitDoReceiverQuery): Uint8Array<ArrayBuffer> {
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
  if (((reply[3] ?? 0) & REPLY_OK) === 0) return null;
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
  /** 0-based index into `rates`. */
  activeIndex: number;
  rateHz: number;
}

/** `<rate count> <active index> 00 00 <six rates u16 LE>`; unused slots are 0. */
export function eightBitDoParsePolling(payload: Uint8Array): EightBitDoPolling | null {
  if (payload.length < 6) return null;
  const count = payload[0]!;
  const activeIndex = payload[1]!;
  const rates = Array.from({ length: 6 }, (_, i) => u16(payload, 4 + i * 2)).slice(0, count).filter((hz) => hz > 0);
  const rateHz = rates[activeIndex];
  if (rateHz === undefined) return null;
  return { rates, activeIndex, rateHz };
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

/** The edition sits in payload byte 3. */
export function eightBitDoParseEdition(payload: Uint8Array): string | null {
  return EIGHTBITDO_R8_EDITIONS.get(payload[3] ?? -1) ?? null;
}
