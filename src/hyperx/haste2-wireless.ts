// NGENUITY Universal for the Pulsefire Haste 2 Wireless. Protocol evidence:
// https://github.com/PMarinov1994/ngenuity-linux-cli/tree/bc35dc4edfebc2ddf877d0acb4d967b68345f272

export const HASTE2_VENDOR_ID = 0x03f0;
export const HASTE2_RECEIVER_PID = 0x0f98;
export const HASTE2_USB_PID = 0x0d97;
export const HASTE2_PRODUCTS = [HASTE2_RECEIVER_PID, HASTE2_USB_PID] as const;
export const REPORT_BYTES = 64;
export const DPI_MIN = 200;
export const DPI_MAX = 26000;
export const DPI_STEP = 50;
export const MAX_STAGES = 5;
const STAGE_BYTES = 5;
const STAGE_SLOTS = 11;

export const READ = {
  info: [0x10, 0x01],
  link: [0x52, 0x01],
  battery: [0x50, 0x02],
  dpi: [0x32, 0x02],
  sensor: [0x36, 0x02],
  brightness: [0x40, 0x02],
  lighting: [0x42, 0x03],
  buttonPages: [0x20, 0x03],
  buttons: [0x20, 0x04],
} as const;

export const WRITE = {
  dpi: [0x32, 0x01],
  sensor: [0x36, 0x01],
  brightness: [0x40, 0x01],
  lighting: [0x42, 0x02],
  frames: [0x44, 0x03],
  frame: [0x44, 0x04],
  resetButtonTable: [0x20, 0x05],
  buttonHeader: [0x20, 0x01],
  buttonPage: [0x20, 0x02],
} as const;

export type Command = readonly [reportId: number, subcommand: number];
export type Slot = 0 | 1;
export type Rgb = [number, number, number];

export const POLLING_CODES = new Map([[125, 0x40], [250, 0x20], [500, 0x10], [1000, 0x08]]);

export function packet([id, sub]: Command, payload: ArrayLike<number> = []): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(REPORT_BYTES);
  bytes.set([id, sub]);
  bytes.set(payload, 2);
  return bytes;
}

export function ackStatus(bytes: Uint8Array, [id, sub]: Command): number | undefined {
  if (bytes.length === REPORT_BYTES && bytes[0] === 0xff && bytes[1] === 1 && bytes[14] === id && bytes[15] === sub) {
    return bytes[16];
  }
}

export function isReply(bytes: Uint8Array, [id, sub]: Command): boolean {
  return bytes.length === REPORT_BYTES && bytes[0] === id + 1 && bytes[1] === sub;
}

export function u16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

export function deviceInfo(bytes: Uint8Array, pid: number): void {
  const mouse = bytes[31] === 2 || u16(bytes, 33) === 2;
  if (!isReply(bytes, READ.info) || !mouse || u16(bytes, 35) !== HASTE2_VENDOR_ID ||
    ![41, 45].some((offset) => u16(bytes, offset) === pid)) {
    throw new Error("Haste 2 Wireless returned unexpected device information.");
  }
}

export function battery(bytes: Uint8Array) {
  const voltage = u16(bytes, 6);
  const temperature = u16(bytes, 4);
  return {
    percent: bytes[2] <= 100 && voltage > 0 ? bytes[2] : null,
    state: (["Discharging", "Charging", "Full"] as const)[bytes[3]] ?? "Unknown",
    voltageMv: voltage || null,
    temperatureC: voltage ? (temperature << 16) >> 16 : null,
  } as const;
}

export function parseColor(color: string): Rgb {
  if (!/^#[a-f\d]{6}$/i.test(color)) throw new Error("Expected an RGB color.");
  return [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16)) as Rgb;
}

export function formatColor(rgb: Rgb): string {
  return "#" + rgb.map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function validateDpi(dpi: number): void {
  if (!Number.isInteger(dpi) || dpi < DPI_MIN || dpi > DPI_MAX || dpi % DPI_STEP !== 0) {
    throw new Error("Haste 2 Wireless supports 200–26,000 DPI in steps of 50.");
  }
}

export interface DpiTable {
  rate: number;
  active: number;
  mask: number;
  slots: Uint8Array;
}

export function stageIndices(table: DpiTable): number[] {
  return Array.from({ length: 8 }, (_, index) => index).filter((index) => table.mask & (1 << index));
}

export function readStage(table: DpiTable, index: number) {
  const offset = index * STAGE_BYTES;
  return {
    dpi: (u16(table.slots, offset) + 1) * DPI_STEP,
    rgb: [table.slots[offset + 2], table.slots[offset + 3], table.slots[offset + 4]] as Rgb,
  };
}

export function writeStage(table: DpiTable, index: number, dpi: number, rgb: Rgb): void {
  validateDpi(dpi);
  const code = dpi / DPI_STEP - 1;
  table.slots.set([code & 0xff, code >> 8, ...rgb], index * STAGE_BYTES);
}

export function parseDpi(bytes: Uint8Array): DpiTable {
  const rate = [...POLLING_CODES].find(([, code]) => code === bytes[2])?.[0];
  const table = { rate: rate ?? 0, mask: bytes[3], active: bytes[4], slots: bytes.slice(5, 5 + STAGE_SLOTS * STAGE_BYTES) };
  const indices = stageIndices(table);
  if (!rate || !indices.includes(table.active) || indices.length > MAX_STAGES) {
    throw new Error("Haste 2 Wireless returned an invalid DPI table.");
  }
  return table;
}

export function dpiPacket(table: DpiTable, slot: Slot): Uint8Array<ArrayBuffer> {
  const rate = POLLING_CODES.get(table.rate);
  if (rate === undefined) throw new Error("Haste 2 Wireless supports 125, 250, 500 and 1000 Hz.");
  return packet(WRITE.dpi, [slot, 0, rate, table.mask, table.active, ...table.slots]);
}

export const BUTTONS = ["Left click", "Right click", "Middle click", "Back", "Forward", "DPI button"] as const;
export const ACTIONS = {
  "Left click": [1, 1, 1],
  "Right click": [1, 2, 1],
  "Middle click": [1, 4, 1],
  Back: [1, 8, 1],
  Forward: [1, 16, 1],
  "DPI cycle": [4, 3, 0],
  "Play / pause": [3, 205, 0],
} as const;
export const DEFAULT_ACTIONS = [...BUTTONS.slice(0, -1), "DPI cycle"] as (keyof typeof ACTIONS)[];
export type Assignment = [kind: number, button: number, first: number, second: number];

export function parseButtonPage(bytes: Uint8Array): Assignment[] {
  const entries: Assignment[] = [];
  for (let offset = 4; offset + 4 <= bytes.length && bytes[offset] !== 0; offset += 4) {
    entries.push([bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]]);
  }
  return entries;
}

export function buttonAction(entry: Assignment): string | undefined {
  return Object.entries(ACTIONS).find(([, [kind, first, second]]) =>
    entry[0] === kind && entry[2] === first && entry[3] === second)?.[0];
}
