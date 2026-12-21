/**
 * Cooler Master MM712 (hybrid wireless) HID protocol codec.
 *
 * The MM712 shares nothing with the MM711 framing in `./index.ts`: it uses its
 * own vendor collection, its own commands, and a paged 76-byte settings block.
 *
 * Evidence: the USB captures and probe results documented at
 * https://github.com/syntactic-spice/coolermaster-usb-protocol (docs/PROTOCOL.md),
 * taken over both the 2.4 GHz dongle and the cable. Lighting commands also
 * match the notes in OpenRGB's CMMM712Controller. Bytes whose meaning is
 * unknown are never invented here: every encoder edits a block read from the
 * mouse and carries the rest over.
 *
 * The cable-only MM712 sold in some regions (0x2516:0x01DF) is a different
 * device on the MM711-style protocol and is not covered.
 */
import { COOLERMASTER_VENDOR_ID, type CoolerMasterRgbColor } from "./index.js";

export const MM712_VENDOR_ID = COOLERMASTER_VENDOR_ID;
export const MM712_WIRED_PRODUCT_ID = 0x0169;
export const MM712_DONGLE_PRODUCT_ID = 0x01b7;
export const MM712_PRODUCT_IDS: readonly number[] = [MM712_WIRED_PRODUCT_ID, MM712_DONGLE_PRODUCT_ID];

export const MM712_USAGE_PAGE = 0xff0a;
export const MM712_USAGE = 0x0001;
export const MM712_REPORT_ID = 0x00;

/** Report sizes differ per link, and with them how much of a block fits a page. */
export const MM712_DONGLE_REPORT_SIZE = 32;
export const MM712_WIRED_REPORT_SIZE = 64;

export const MM712_CMD_PROFILE = 0x44;
export const MM712_CMD_STATUS = 0x46;
export const MM712_CMD_BUTTONS = 0x48;
export const MM712_CMD_PERFORMANCE = 0x4a;
export const MM712_CMD_LIGHTING = 0x4c;
export const MM712_CMD_COMMIT = 0x54;
export const MM712_CMD_DEBOUNCE = 0x5c;

export const MM712_PERFORMANCE_SIZE = 76;
export const MM712_BUTTONS_SIZE = 33;

export const MM712_PROFILE_COUNT = 5;
export const MM712_DPI_STAGE_COUNT = 7;
export const MM712_DPI_MIN = 100;
/** The firmware's own ceiling, and the top of the vendor software's range. */
export const MM712_DPI_MAX = 38000;
export const MM712_DPI_STEP = 50;
export const MM712_POLLING_RATES: readonly number[] = [125, 250, 500, 1000];
export const MM712_DEBOUNCE_OPTIONS: readonly number[] = [1, 2, 3, 4, 5, 6];
export const MM712_SLEEP_OPTIONS: readonly number[] = [60, 120, 180, 300, 600, 900];
/** What the vendor software stores for "never". */
export const MM712_SLEEP_NEVER_RAW = 0x5c10;

const SINGLE = 0x81;
const SUB_READ = 0x01;
const SUB_WRITE = 0x02;

// Offsets into the performance block.
const PERF_FLAGS = 0;
const PERF_ACTIVE_STAGE = 1;
const PERF_POLLING = 7;
const PERF_SLEEP = 12;
const PERF_STAGE_MASK = 15;
const PERF_DPI_TABLE = 16;
const FLAG_ANGLE_SNAPPING = 0x01;
const FLAG_HIGH_LIFT_OFF = 0x02;
const ALL_STAGES = (1 << MM712_DPI_STAGE_COUNT) - 1;

/** Number of block bytes one page carries at offset 3 of a report. */
export function mm712PageSize(reportSize: number): number {
  if (reportSize === MM712_DONGLE_REPORT_SIZE) return 19;
  if (reportSize === MM712_WIRED_REPORT_SIZE) return 61;
  throw new RangeError(`Unsupported MM712 report size: ${reportSize}`);
}

/** A one-report request: `CMD 81 SUB args…`, zero padded. */
export function mm712Request(reportSize: number, command: number, sub: number, args: readonly number[] = []): Uint8Array {
  const report = new Uint8Array(reportSize);
  report.set([command, SINGLE, sub, ...args]);
  return report;
}

export function mm712ReadPageRequest(reportSize: number, command: number, page: number): Uint8Array {
  return mm712Request(reportSize, command, SUB_READ, [page]);
}

/** Split a whole block into its write reports. */
export function mm712WriteBlockRequests(reportSize: number, command: number, block: Uint8Array): Uint8Array[] {
  const size = mm712PageSize(reportSize);
  const pages = Math.ceil(block.length / size);
  return Array.from({ length: pages }, (_, page) => {
    const report = new Uint8Array(reportSize);
    report.set([command, page === 0 ? 0x80 | pages : page, SUB_WRITE]);
    report.set(block.subarray(page * size, (page + 1) * size), 3);
    return report;
  });
}

/**
 * Whether `reply` answers `request`. The mouse answers with the command plus
 * one, and also sends 0x47 status reports on its own in the middle of an
 * exchange, so a reply is matched on its page and sub-command as well.
 */
export function mm712IsReply(request: Uint8Array, reply: Uint8Array): boolean {
  if (reply.length < 4 || reply[0] !== request[0]! + 1) return false;
  if (request[0] === MM712_CMD_STATUS) return reply[1] === SINGLE;
  if (reply[2] !== request[2]) return false;
  const paged = request[0] === MM712_CMD_BUTTONS || request[0] === MM712_CMD_PERFORMANCE;
  if (paged && request[2] === SUB_READ) {
    const page = request[3]!;
    return page === 0 ? (reply[1]! & 0x80) !== 0 : reply[1] === page;
  }
  return reply[1] === request[1];
}

export interface Mm712PageReply {
  /** Only page 0 states how many pages there are. */
  pageCount: number | null;
  data: Uint8Array;
}

export function mm712DecodePage(reply: Uint8Array): Mm712PageReply {
  const header = reply[1]!;
  return {
    pageCount: (header & 0x80) !== 0 ? header & 0x7f : null,
    data: reply.slice(3, 3 + mm712PageSize(reply.length)),
  };
}

export interface Mm712Status {
  batteryPercent: number;
  charging: boolean;
  wireless: boolean;
  /** Zero-based. */
  profile: number;
  activeDpiStage: number;
  lightingMode: number;
}

export function mm712DecodeStatus(reply: Uint8Array): Mm712Status {
  if (reply.length < 18 || reply[0] !== MM712_CMD_STATUS + 1 || reply[1] !== SINGLE) {
    throw new Error("Invalid MM712 status report.");
  }
  if (reply[10]! > 100 || reply[13]! >= MM712_PROFILE_COUNT) {
    throw new Error("The MM712 status report has an unexpected layout.");
  }
  return {
    batteryPercent: reply[10]!,
    charging: reply[11] === 1,
    wireless: reply[12] === 1,
    profile: reply[13]!,
    activeDpiStage: reply[14]!,
    lightingMode: reply[16]!,
  };
}

export interface Mm712DpiStage {
  x: number;
  y: number;
}

export interface Mm712Performance {
  angleSnapping: boolean;
  liftOffDistance: "Low" | "High";
  pollingRateHz: number;
  /** Seconds, or null for never. */
  sleepTimeout: number | null;
  /** Physical slot, 0-6. */
  activeStage: number;
  /** Physical slots the DPI button can reach, in order. */
  enabledStages: number[];
  /** All seven stored slots, enabled or not. */
  stages: Mm712DpiStage[];
}

function checkBlock(block: Uint8Array): void {
  if (block.length !== MM712_PERFORMANCE_SIZE) {
    throw new RangeError(`An MM712 settings block is ${MM712_PERFORMANCE_SIZE} bytes, got ${block.length}.`);
  }
}

export function mm712DecodePerformance(block: Uint8Array): Mm712Performance {
  checkBlock(block);
  const pollingRateHz = MM712_POLLING_RATES[block[PERF_POLLING]! - 1];
  const activeStage = block[PERF_ACTIVE_STAGE]!;
  // Refuse a block this codec does not understand rather than edit it blindly.
  if (pollingRateHz === undefined || activeStage >= MM712_DPI_STAGE_COUNT) {
    throw new Error("The MM712 settings block has an unexpected layout.");
  }
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const sleep = view.getUint16(PERF_SLEEP, true);
  const mask = block[PERF_STAGE_MASK]!;
  const slots = Array.from({ length: MM712_DPI_STAGE_COUNT }, (_, slot) => slot);
  return {
    angleSnapping: (block[PERF_FLAGS]! & FLAG_ANGLE_SNAPPING) !== 0,
    liftOffDistance: (block[PERF_FLAGS]! & FLAG_HIGH_LIFT_OFF) !== 0 ? "High" : "Low",
    pollingRateHz,
    sleepTimeout: sleep === MM712_SLEEP_NEVER_RAW ? null : sleep,
    activeStage,
    // The stage in use always counts, so there is never an empty list.
    enabledStages: slots.filter((slot) => (mask & (1 << slot)) !== 0 || slot === activeStage),
    stages: slots.map((slot) => ({
      x: view.getUint16(PERF_DPI_TABLE + slot * 4, true),
      y: view.getUint16(PERF_DPI_TABLE + slot * 4 + 2, true),
    })),
  };
}

export interface Mm712PerformanceUpdate {
  angleSnapping?: boolean;
  liftOffDistance?: "Low" | "High";
  pollingRateHz?: number;
  sleepTimeout?: number | null;
  activeStage?: number;
  enabledStages?: readonly number[];
  stages?: readonly Mm712DpiStage[];
}

function checkDpi(dpi: number): void {
  if (!Number.isInteger(dpi) || dpi < MM712_DPI_MIN || dpi > MM712_DPI_MAX) {
    throw new RangeError(`MM712 DPI must be between ${MM712_DPI_MIN} and ${MM712_DPI_MAX}.`);
  }
}

function stageSlot(slot: number): number {
  if (!Number.isInteger(slot) || slot < 0 || slot >= MM712_DPI_STAGE_COUNT) {
    throw new RangeError(`MM712 DPI stage must be 0-${MM712_DPI_STAGE_COUNT - 1}.`);
  }
  return slot;
}

/** The stage table with one slot set to new, range-checked values. */
export function mm712ReplaceStage(stages: readonly Mm712DpiStage[], slot: number, x: number, y: number): Mm712DpiStage[] {
  stageSlot(slot);
  checkDpi(x);
  checkDpi(y);
  return stages.map((stage, index) => (index === slot ? { x, y } : stage));
}

/**
 * A copy of `block` with only the given settings changed. Stages are written as
 * given: a stored value the UI would not offer, such as the Y of 0 the vendor
 * software has been seen to write, must survive being moved to another slot.
 * New values are checked by `mm712ReplaceStage`.
 */
export function mm712UpdatePerformance(block: Uint8Array, update: Mm712PerformanceUpdate): Uint8Array {
  mm712DecodePerformance(block);
  const next = new Uint8Array(block);
  const view = new DataView(next.buffer);
  if (update.angleSnapping !== undefined) {
    next[PERF_FLAGS] = update.angleSnapping ? next[PERF_FLAGS]! | FLAG_ANGLE_SNAPPING : next[PERF_FLAGS]! & ~FLAG_ANGLE_SNAPPING;
  }
  if (update.liftOffDistance !== undefined) {
    next[PERF_FLAGS] = update.liftOffDistance === "High" ? next[PERF_FLAGS]! | FLAG_HIGH_LIFT_OFF : next[PERF_FLAGS]! & ~FLAG_HIGH_LIFT_OFF;
  }
  if (update.pollingRateHz !== undefined) {
    const code = MM712_POLLING_RATES.indexOf(update.pollingRateHz);
    if (code < 0) throw new RangeError(`Unsupported MM712 polling rate: ${update.pollingRateHz} Hz`);
    next[PERF_POLLING] = code + 1;
  }
  if (update.sleepTimeout !== undefined) {
    if (update.sleepTimeout !== null && !MM712_SLEEP_OPTIONS.includes(update.sleepTimeout)) {
      throw new RangeError(`Unsupported MM712 sleep timeout: ${update.sleepTimeout} s`);
    }
    view.setUint16(PERF_SLEEP, update.sleepTimeout ?? MM712_SLEEP_NEVER_RAW, true);
  }
  if (update.activeStage !== undefined) next[PERF_ACTIVE_STAGE] = stageSlot(update.activeStage);
  if (update.enabledStages !== undefined) {
    const mask = update.enabledStages.reduce((bits, slot) => bits | (1 << stageSlot(slot)), 0);
    if (mask === 0) throw new RangeError("The MM712 needs at least one enabled DPI stage.");
    next[PERF_STAGE_MASK] = (next[PERF_STAGE_MASK]! & ~ALL_STAGES) | mask;
  }
  update.stages?.slice(0, MM712_DPI_STAGE_COUNT).forEach((stage, slot) => {
    view.setUint16(PERF_DPI_TABLE + slot * 4, stage.x, true);
    view.setUint16(PERF_DPI_TABLE + slot * 4 + 2, stage.y, true);
  });
  return next;
}

/**
 * The change that leaves `count` stages enabled.
 *
 * The mouse enables any of its seven slots, gaps included, while a stage list
 * only grows and shrinks at its end. Shrinking disables the last visible
 * stages. Growing past a gap first moves the visible stages to the front, so
 * the new one lands at the end of the list instead of in the middle of it.
 */
export function mm712StageCountUpdate(performance: Mm712Performance, count: number): Mm712PerformanceUpdate {
  if (!Number.isInteger(count) || count < 1 || count > MM712_DPI_STAGE_COUNT) {
    throw new RangeError(`MM712 DPI stage count must be between 1 and ${MM712_DPI_STAGE_COUNT}.`);
  }
  const visible = performance.enabledStages;
  if (count <= visible.length) {
    const kept = visible.slice(0, count);
    return {
      enabledStages: kept,
      activeStage: kept.includes(performance.activeStage) ? performance.activeStage : kept.at(-1)!,
    };
  }
  const order = mm712StageOrder(performance);
  return {
    stages: order.map((slot) => performance.stages[slot]!),
    enabledStages: Array.from({ length: count }, (_, slot) => slot),
    activeStage: order.indexOf(performance.activeStage),
  };
}

/** Visible slots first, then the disabled ones: the order new stages appear in. */
export function mm712StageOrder(performance: Mm712Performance): number[] {
  const hidden = performance.stages.map((_, slot) => slot).filter((slot) => !performance.enabledStages.includes(slot));
  return [...performance.enabledStages, ...hidden];
}

export const MM712_LIGHTING_STATIC = 0;
export const MM712_LIGHTING_BREATHING = 1;
export const MM712_LIGHTING_CYCLE = 2;
export const MM712_LIGHTING_OFF = 3;

/** The preset byte that goes with a colour of the user's own. */
export const MM712_LIGHTING_CUSTOM_COLOR = 0xff;

export interface Mm712LightingEffect {
  /**
   * Per-effect byte of unknown meaning, probably the mouse's own colour palette
   * index. Kept as read unless the colour changes; the vendor software writes
   * `MM712_LIGHTING_CUSTOM_COLOR` with every colour it sets.
   */
  preset: number;
  /** 0-255. */
  brightness: number;
  /** 0 (slowest) to 4. */
  speed: number;
  color: CoolerMasterRgbColor;
}

/** Decode `4d 81 03 PRESET BRIGHT SPEED R G B`. Not meaningful for mode 3 (off). */
export function mm712DecodeLightingEffect(reply: Uint8Array): Mm712LightingEffect {
  return {
    preset: reply[3]!,
    brightness: reply[4]!,
    speed: Math.min(4, reply[5]!),
    color: { r: reply[6]!, g: reply[7]!, b: reply[8]! },
  };
}

export function mm712LightingEffectRequest(reportSize: number, mode: number, effect: Mm712LightingEffect): Uint8Array {
  if (mode < MM712_LIGHTING_STATIC || mode > MM712_LIGHTING_CYCLE) {
    throw new RangeError(`MM712 lighting mode ${mode} takes no parameters.`);
  }
  const byte = (value: number, max = 255): number => Math.max(0, Math.min(max, Math.round(value)));
  return mm712Request(reportSize, MM712_CMD_LIGHTING, 0x04, [
    mode, byte(effect.preset), byte(effect.brightness), byte(effect.speed, 4),
    byte(effect.color.r), byte(effect.color.g), byte(effect.color.b), 0xff,
  ]);
}

/** Buttons by their entry in the normal layer. The wheel's two entries are left alone. */
export const MM712_BUTTONS = ["Left", "Right", "Middle", "Back", "Forward", "Bottom"] as const;
export type Mm712Button = (typeof MM712_BUTTONS)[number];

/**
 * Actions seen in captures or confirmed by pressing the button. The firmware
 * can also put the PC to sleep or power it off from a button; those codes are
 * left out on purpose.
 */
export const MM712_BUTTON_ACTIONS: ReadonlyMap<string, readonly [type: number, value: number]> = new Map([
  ["Left Click", [0xa5, 0x00]],
  ["Right Click", [0xa6, 0x00]],
  ["Middle Click", [0xa7, 0x00]],
  ["Back", [0xa9, 0x00]],
  ["Forward", [0xaa, 0x00]],
  ["DPI Loop", [0xfd, 0x15]],
  ["DPI Loop reverse", [0xfd, 0x16]],
  ["DPI+", [0xfd, 0x2c]],
  ["DPI-", [0xfd, 0x2d]],
  ["Next Profile", [0xfd, 0x0b]],
  ["Previous Profile", [0xfd, 0x0c]],
  ["Profile 1", [0xfd, 0x03]],
  ["Profile 2", [0xfd, 0x04]],
  ["Profile 3", [0xfd, 0x05]],
  ["Profile 4", [0xfd, 0x06]],
  ["Profile 5", [0xfd, 0x07]],
  ["Sensor On/Off", [0xfd, 0x17]],
  ["Volume Up", [0xe8, 0x00]],
  ["Volume Down", [0xe9, 0x00]],
  ["Mute", [0xea, 0x00]],
  ["Play/Pause", [0xec, 0x00]],
  ["Stop", [0xeb, 0x00]],
  ["Next Track", [0xed, 0x00]],
  ["Previous Track", [0xee, 0x00]],
  ["Web Browser", [0xf5, 0x00]],
  ["Email", [0xf6, 0x00]],
  ["Calculator", [0xf9, 0x00]],
  ["Media Player", [0xf7, 0x00]],
  ["Disabled", [0x00, 0x00]],
] as const);

export interface Mm712ButtonMap {
  mappings: Record<Mm712Button, string>;
  /** Buttons holding something this codec cannot name, such as a macro. */
  unknown: Mm712Button[];
  /** The button that acts as the Combo (shift) key while Combo is on. */
  comboButton: Mm712Button | null;
}

export function mm712DecodeButtons(block: Uint8Array): Mm712ButtonMap {
  if (block.length !== MM712_BUTTONS_SIZE) {
    throw new RangeError(`An MM712 button block is ${MM712_BUTTONS_SIZE} bytes, got ${block.length}.`);
  }
  const mappings = {} as Record<Mm712Button, string>;
  const unknown: Mm712Button[] = [];
  let comboButton: Mm712Button | null = null;
  MM712_BUTTONS.forEach((button, index) => {
    const type = block[1 + index * 2]!;
    const value = block[2 + index * 2]!;
    const known = [...MM712_BUTTON_ACTIONS].find(([, code]) => code[0] === type && code[1] === value);
    if (!known) unknown.push(button);
    mappings[button] = known?.[0] ?? (type === 0xff ? "Macro" : "Unknown");
    if (block[0] === 1 && block[17 + index * 2] === 0xfe) comboButton = button;
  });
  return { mappings, unknown, comboButton };
}

/** Write one button of the normal layer: `48 81 04 INDEX TYPE VALUE`. */
export function mm712SetButtonRequest(reportSize: number, button: string, action: string): Uint8Array {
  const index = (MM712_BUTTONS as readonly string[]).indexOf(button);
  const code = MM712_BUTTON_ACTIONS.get(action);
  if (index < 0) throw new RangeError(`Unknown MM712 button: ${button}`);
  if (!code) throw new RangeError(`Unknown MM712 button action: ${action}`);
  // The left click is how a user would undo a bad mapping.
  if (button === "Left") throw new RangeError("The MM712 left button cannot be remapped.");
  return mm712Request(reportSize, MM712_CMD_BUTTONS, 0x04, [index, ...code]);
}
