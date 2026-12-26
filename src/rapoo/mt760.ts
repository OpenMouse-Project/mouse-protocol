/**
 * Rapoo MT760: the VT9 Pro's 0xBA channel with a different register map.
 *
 * Frames are built with `encodeRapooRead`, `encodeRapooWrite` and
 * `encodeRapooBatteryQuery`. The addresses, the DPI unit and the answer
 * lengths below are this mouse's own; docs/rapoo-mt760.md has the evidence.
 */

/** The 2.4 GHz receiver. */
export const RAPOO_MT760_RECEIVER_PRODUCT_ID = 0x1870;
/** The same mouse on its cable. */
export const RAPOO_MT760_WIRED_PRODUCT_ID = 0x4500;
export const RAPOO_MT760_PRODUCT_IDS: ReadonlySet<number> = new Set([
  RAPOO_MT760_RECEIVER_PRODUCT_ID,
  RAPOO_MT760_WIRED_PRODUCT_ID,
]);

/** The mouse calls itself "Rapoo Gaming Device", like every Rapoo here. */
export const RAPOO_MT760_NAME = "Rapoo MT760";

export const RAPOO_MT760_ADDRESS = {
  /** [0] cable polling code, [1] receiver polling code, [2..3] unknown. */
  polling: 0x630,
  /** Seven u16 DPI values, [14] stage count minus one, [16] active stage. */
  dpi: 0x638,
  /** The active stage, then three unknown bytes. */
  activeStage: 0x648,
} as const;

/**
 * Both blocks are read 24 bytes at a time. The first one then ends with the
 * 16 bytes the second one starts with, which is what ties the two together:
 * an answer does not say which address it belongs to.
 */
export const RAPOO_MT760_READ_LENGTH = 24;
const OVERLAP = RAPOO_MT760_ADDRESS.dpi - RAPOO_MT760_ADDRESS.polling;

const POLLING_WRITE_LENGTH = 4;
/** Ends at 0x647, so a DPI write never reaches the active stage at 0x648. */
const DPI_WRITE_LENGTH = 16;
const ACTIVE_STAGE_WRITE_LENGTH = 4;
const COUNT_OFFSET = 14;
const ACTIVE_STAGE_OFFSET = 16;

export const RAPOO_MT760_DPI = { min: 50, max: 4000, step: 50, stages: 7 } as const;

/** Polling rate in Hz to the code the mouse stores. */
const POLLING_CODES: ReadonlyMap<number, number> = new Map([
  [125, 0x08],
  [250, 0x04],
  [500, 0x02],
  [1000, 0x01],
]);
export const RAPOO_MT760_POLLING_RATES: readonly number[] = [...POLLING_CODES.keys()];

function pollingRateHz(code: number): number | null {
  for (const [hz, candidate] of POLLING_CODES) if (candidate === code) return hz;
  return null;
}

const STATUS_OK = 0x01;
const REPORT_ID = 0xba;

/** The answer without the report id, which some transports keep in front. */
function answerData(report: Uint8Array): Uint8Array {
  return report[0] === REPORT_ID ? report.subarray(1) : report;
}

/** The 24 bytes of an answered block read, or null for any other answer. */
export function rapooMt760Block(report: Uint8Array): Uint8Array | null {
  const data = answerData(report);
  if (data[0] !== STATUS_OK || data.length < 4 + RAPOO_MT760_READ_LENGTH) return null;
  return data.slice(4, 4 + RAPOO_MT760_READ_LENGTH);
}

/**
 * The percentage of a battery answer: `01 01 3b` is 59%.
 *
 * A block answer can still carry the last battery answer in bytes 1 and 2
 * (`01 01 58 00 14 00 …` on the cable), so nothing may follow the percentage.
 * Byte 1 is not reported as a charge state: it read 1 on the receiver and on
 * the cable alike.
 */
export function decodeRapooMt760Battery(report: Uint8Array): number | null {
  const data = answerData(report);
  if (data.length < 3 || data[0] !== STATUS_OK) return null;
  if ((data[1] !== 1 && data[1] !== 2) || data[2] > 100) return null;
  return data.subarray(3).every((byte) => byte === 0) ? data[2] : null;
}

/** The two raw blocks, kept whole so a write can preserve unknown bytes. */
export interface RapooMt760Blocks {
  polling: Uint8Array;
  dpi: Uint8Array;
}

export interface RapooMt760Settings {
  /** All seven stored DPI values, switched on or not. */
  storedStages: number[];
  /** How many of them the DPI button cycles through. */
  stageCount: number;
  /**
   * Zero based. It can be past `stageCount` if the DPI button was pressed while
   * the count was being lowered; moving it to an enabled stage repairs that.
   */
  activeStage: number;
  /** Null for a code this mouse is not known to use. */
  receiverHz: number | null;
  wiredHz: number | null;
}

/** Null when the blocks disagree or hold values the mouse cannot be using. */
export function decodeRapooMt760Settings({ polling, dpi }: RapooMt760Blocks): RapooMt760Settings | null {
  if (polling.length !== RAPOO_MT760_READ_LENGTH || dpi.length !== RAPOO_MT760_READ_LENGTH) return null;
  if (!polling.subarray(OVERLAP).every((byte, index) => byte === dpi[index])) return null;

  const stageCount = dpi[COUNT_OFFSET] + 1;
  const activeStage = dpi[ACTIVE_STAGE_OFFSET];
  if (stageCount > RAPOO_MT760_DPI.stages || activeStage >= RAPOO_MT760_DPI.stages) return null;

  const storedStages = Array.from({ length: RAPOO_MT760_DPI.stages }, (_, stage) =>
    (dpi[stage * 2] | (dpi[stage * 2 + 1] << 8)) * RAPOO_MT760_DPI.step);
  if (storedStages.slice(0, stageCount).some((value) =>
    value < RAPOO_MT760_DPI.min || value > RAPOO_MT760_DPI.max)) return null;

  return {
    storedStages,
    stageCount,
    activeStage,
    wiredHz: pollingRateHz(polling[0]),
    receiverHz: pollingRateHz(polling[1]),
  };
}

/** One write: what to send, and what both blocks must read back as. */
export interface RapooMt760Write {
  address: number;
  data: number[];
  expected: RapooMt760Blocks;
  /** Set when the write moves the active stage, which is otherwise not compared. */
  movesActiveStage?: true;
}

/** The write of the 16 bytes at 0x638, from the block as it should become. */
function dpiBlockWrite(blocks: RapooMt760Blocks, next: Uint8Array): RapooMt760Write {
  const polling = blocks.polling.slice();
  polling.set(next.subarray(0, DPI_WRITE_LENGTH), OVERLAP);
  return {
    address: RAPOO_MT760_ADDRESS.dpi,
    data: [...next.subarray(0, DPI_WRITE_LENGTH)],
    expected: { polling, dpi: next },
  };
}

/** Change one of the enabled DPI stages, leaving every other byte as read. */
export function rapooMt760DpiWrite(blocks: RapooMt760Blocks, stage: number, dpi: number): RapooMt760Write {
  const { min, max, step } = RAPOO_MT760_DPI;
  if (!Number.isInteger(dpi) || dpi < min || dpi > max || dpi % step !== 0) {
    throw new RangeError(`Unsupported Rapoo MT760 DPI: ${dpi}`);
  }
  const settings = decodeRapooMt760Settings(blocks);
  if (!settings) throw new Error("The Rapoo MT760 settings are not valid.");
  if (!Number.isInteger(stage) || stage < 0 || stage >= settings.stageCount) {
    throw new RangeError(`Unsupported Rapoo MT760 DPI stage: ${stage}`);
  }

  const next = blocks.dpi.slice();
  const units = dpi / step;
  next[stage * 2] = units & 0xff;
  next[stage * 2 + 1] = units >> 8;
  return dpiBlockWrite(blocks, next);
}

/**
 * Change how many stages the DPI button cycles through. The active stage must
 * be one of them: move it first when it is not.
 */
export function rapooMt760StageCountWrite(blocks: RapooMt760Blocks, count: number): RapooMt760Write {
  if (!Number.isInteger(count) || count < 1 || count > RAPOO_MT760_DPI.stages) {
    throw new RangeError(`Unsupported Rapoo MT760 DPI stage count: ${count}`);
  }
  const settings = decodeRapooMt760Settings(blocks);
  if (!settings) throw new Error("The Rapoo MT760 settings are not valid.");
  if (settings.activeStage >= count) throw new RangeError("The active Rapoo MT760 DPI stage must be moved first.");
  const next = blocks.dpi.slice();
  next[COUNT_OFFSET] = count - 1;
  const write = dpiBlockWrite(blocks, next);
  if (!decodeRapooMt760Settings(write.expected)) {
    throw new Error("The Rapoo MT760 cannot use that number of DPI stages now.");
  }
  return write;
}

/** Make one of the enabled stages the active one, leaving the three bytes after it as read. */
export function rapooMt760ActiveStageWrite(blocks: RapooMt760Blocks, stage: number): RapooMt760Write {
  const settings = decodeRapooMt760Settings(blocks);
  if (!settings) throw new Error("The Rapoo MT760 settings are not valid.");
  if (!Number.isInteger(stage) || stage < 0 || stage >= settings.stageCount) {
    throw new RangeError(`Unsupported Rapoo MT760 DPI stage: ${stage}`);
  }
  const dpi = blocks.dpi.slice();
  dpi[ACTIVE_STAGE_OFFSET] = stage;
  return {
    address: RAPOO_MT760_ADDRESS.activeStage,
    data: [...dpi.subarray(ACTIVE_STAGE_OFFSET, ACTIVE_STAGE_OFFSET + ACTIVE_STAGE_WRITE_LENGTH)],
    expected: { polling: blocks.polling.slice(), dpi },
    movesActiveStage: true,
  };
}

/** Change the receiver's polling rate, leaving the cable's as read. */
export function rapooMt760PollingWrite(blocks: RapooMt760Blocks, hz: number): RapooMt760Write {
  const code = POLLING_CODES.get(hz);
  if (code === undefined) throw new RangeError(`Unsupported Rapoo MT760 polling rate: ${hz}`);
  if (!decodeRapooMt760Settings(blocks)) throw new Error("The Rapoo MT760 settings are not valid.");

  const polling = blocks.polling.slice();
  polling[1] = code;
  return {
    address: RAPOO_MT760_ADDRESS.polling,
    data: [...polling.subarray(0, POLLING_WRITE_LENGTH)],
    expected: { polling, dpi: blocks.dpi.slice() },
  };
}

/**
 * Whether the mouse holds what a write asked for. The active stage only counts
 * for a write that moves it: the mouse's own DPI button may change it any time.
 */
export function rapooMt760Holds(blocks: RapooMt760Blocks, { expected, movesActiveStage }: RapooMt760Write): boolean {
  return blocks.polling.length === expected.polling.length
    && blocks.dpi.length === expected.dpi.length
    && blocks.polling.every((byte, index) => byte === expected.polling[index])
    && blocks.dpi.every((byte, index) =>
      (index === ACTIVE_STAGE_OFFSET && !movesActiveStage) || byte === expected.dpi[index]);
}

export interface RapooMt760Notification {
  dpi: number;
  batteryPercent: number | null;
}

/**
 * Input report 0xBB, which the mouse sends by itself, for one after a press of
 * its DPI button: `b0 01 46 05 01 26` is 1350 DPI at 38%. The DPI is the plain value here, not
 * the units of 50 the registers use. Byte 4 was 1 in every capture.
 */
export function decodeRapooMt760Notification(bytes: Uint8Array): RapooMt760Notification | null {
  if (bytes.length < 6 || bytes[0] !== 0xb0 || bytes[1] !== 0x01) return null;
  const dpi = bytes[2] | (bytes[3] << 8);
  const { min, max, step } = RAPOO_MT760_DPI;
  if (dpi < min || dpi > max || dpi % step !== 0) return null;
  return { dpi, batteryPercent: bytes[5] <= 100 ? bytes[5] : null };
}
