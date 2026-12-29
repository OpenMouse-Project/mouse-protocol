/**
 * AOC GM210 Tri-Mode (Beijing OnMicro OM6239 / BYKC-V10 firmware) pure protocol codec.
 *
 * Transport-independent encoders, decoders, checksums, and device metadata.
 * Wired USB (`32C2:0024`) was verified on real hardware (model ID `0x00710004`,
 * firmware `7.02`, signature `BYKC-V10`). The 2.4 GHz dongle (`32C2:0027`)
 * shares the same framing with a `+0x40` mouse-command offset and a 15-byte
 * output payload, derived from sibling BYKC-V10 drivers and not yet exercised
 * on GM210 dongle hardware.
 */

export const AOC_VENDOR_ID = 0x32c2;
export const AOC_GM210_WIRED_PID = 0x0024;
export const AOC_GM210_RECEIVER_PID = 0x0027;
export const AOC_GM210_PRODUCT_IDS = [
  AOC_GM210_WIRED_PID,
  AOC_GM210_RECEIVER_PID,
] as const;

export const AOC_GM210_USAGE_PAGE = 0xff0f;
export const AOC_GM210_USAGE = 0x0001;
export const AOC_GM210_REPORT_ID = 0x0e;
/** Report byte length excluding the leading report ID byte. */
export const AOC_GM210_INPUT_PAYLOAD_LENGTH = 31;
export const AOC_GM210_WIRED_OUTPUT_PAYLOAD_LENGTH = 31;
export const AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH = 15;

export const AOC_GM210_DONGLE_COMMAND_OFFSET = 0x40;
export const AOC_GM210_MODEL_ID = 0x00710004;
export const AOC_GM210_SIGNATURE = "BYKC-V10";

export const AOC_GM210_PROFILE_COUNT = 4;
export const AOC_GM210_MAX_DPI_STAGES = 8;
export const AOC_GM210_DPI_STEP = 50;
export const AOC_GM210_MIN_DPI = 200;
export const AOC_GM210_MAX_DPI = 6400;
export const AOC_GM210_DEFAULT_DPI_STAGES: readonly number[] = [
  800, 1200, 1600, 2400, 3200, 4000, 5000, 6400,
];

export const AOC_GM210_POLLING_RATES = [125, 250, 500, 1000] as const;
export type AocGm210PollingRate = (typeof AOC_GM210_POLLING_RATES)[number];

export const AOC_GM210_LOD_OPTIONS = ["Low", "Medium", "High"] as const;
export type AocGm210LiftOff = (typeof AOC_GM210_LOD_OPTIONS)[number];

export const AOC_GM210_SLEEP_SECONDS = [10, 30, 60, 120, 180, 300, 600] as const;
export const AOC_GM210_DEEP_SLEEP_MINUTES = [5, 10, 15, 20, 30, 40, 60] as const;

export const AOC_GM210_FLASH_SECTOR_SIZE = 256;
export const AOC_GM210_FLASH_READ_CHUNK = 27;
export const AOC_GM210_FLASH_WIRED_FIFO_CHUNK = 28;
export const AOC_GM210_FLASH_RECEIVER_FIFO_CHUNK = 11;
export const AOC_GM210_PROFILE_FLASH_STRIDE = 0x0400;
export const AOC_GM210_CONFIG_BLOCK_ADDR = 0x1000;
export const AOC_GM210_DPI_COLOR_BASE = 0x10;
export const AOC_GM210_DPI_COLOR_STRIDE = 8;
export const AOC_GM210_KEY_TABLE_LENGTH = 0x20;
export const AOC_GM210_KEY_SLOT_COUNT = 15;
export const AOC_GM210_FLASH_LIMIT = 0x1100;

export const AOC_GM210_COMMAND = {
  flashCommit: 0x10,
  flashFifo: 0x11,
  flashRead: 0x12,
  flashErase: 0x13,
  state: 0x20,
  model: 0x21,
  dpi: 0x22,
} as const;

export interface AocGm210ProductInfo {
  readonly model: string;
  readonly transport: "wired" | "receiver";
  readonly verified: boolean;
}

export const AOC_GM210_PRODUCTS: ReadonlyMap<number, AocGm210ProductInfo> = new Map([
  [AOC_GM210_WIRED_PID, { model: "GM210", transport: "wired", verified: true }],
  [AOC_GM210_RECEIVER_PID, { model: "GM210", transport: "receiver", verified: false }],
]);

export interface AocGm210ButtonSlot {
  readonly slot: number;
  readonly name: string;
  readonly defaultCode: number;
}

export const AOC_GM210_BUTTON_SLOTS: readonly AocGm210ButtonSlot[] = [
  { slot: 0, name: "Left", defaultCode: 0x4181 },
  { slot: 1, name: "Right", defaultCode: 0x4182 },
  { slot: 2, name: "Middle", defaultCode: 0x4184 },
  { slot: 3, name: "Back", defaultCode: 0x4188 },
  { slot: 4, name: "Forward", defaultCode: 0x4190 },
  { slot: 7, name: "DPI", defaultCode: 0x4802 },
  { slot: 8, name: "Scroll Up", defaultCode: 0x4201 },
  { slot: 9, name: "Scroll Down", defaultCode: 0x42ff },
];

export const AOC_GM210_BUTTON_ACTIONS: ReadonlyArray<readonly [label: string, code: number]> = [
  ["Left Click", 0x4181],
  ["Right Click", 0x4182],
  ["Middle Click", 0x4184],
  ["Back", 0x4188],
  ["Forward", 0x4190],
  ["Scroll Up", 0x4201],
  ["Scroll Down", 0x42ff],
  ["DPI Cycle", 0x4802],
  ["DPI Up", 0x4801],
  ["DPI Down", 0x4800],
  ["Play / Pause", 0x50cd],
  ["Stop", 0x50b7],
  ["Previous Track", 0x50b6],
  ["Next Track", 0x50b5],
  ["Mute", 0x50e2],
  ["Volume Up", 0x50e9],
  ["Volume Down", 0x50ea],
  ["Disabled", 0xffff],
];

const ACTION_BY_LABEL = new Map<string, number>(AOC_GM210_BUTTON_ACTIONS);
const LABEL_BY_ACTION = new Map<number, string>(
  AOC_GM210_BUTTON_ACTIONS.map(([label, code]) => [code, label]),
);

export function aocGm210ButtonActionCode(label: string): number | null {
  return ACTION_BY_LABEL.get(label) ?? null;
}

export function aocGm210ButtonActionLabel(code: number): string | null {
  return LABEL_BY_ACTION.get(code) ?? null;
}

export interface AocGm210ModelInfo {
  readonly modelId: number;
  readonly firmwareMajor: number;
  readonly firmwareMinor: number;
  readonly firmwareVersion: string;
  readonly signature: string;
}

export interface AocGm210AdvancedState {
  readonly wirelessSleepIndex: number;
  readonly wirelessDeepSleepIndex: number;
  readonly bluetoothSleepIndex: number;
  readonly bluetoothDeepSleepIndex: number;
  /** Raw 2-bit LOD code: 0 = 1 mm, 1 = 2 mm, 2 = 3 mm, 3 = 4 mm. */
  readonly lodCode: number;
  readonly ultraLowDelay: boolean;
  readonly ultraLowPower: boolean;
  readonly rippleControl: boolean;
  readonly wakeOnMovement: boolean;
}

export interface AocGm210State {
  /** Zero-based active onboard profile index (0..3). */
  readonly activeProfile: number;
  /** Zero-based active DPI stage per profile (length 4). */
  readonly activeDpiStages: readonly [number, number, number, number];
  /** Wired USB polling rate code per profile (0..3 -> 125/250/500/1000 Hz). */
  readonly usbPollingCodes: readonly [number, number, number, number];
  /** 2.4 GHz wireless polling rate code per profile (0..3 -> 125/250/500/1000 Hz). */
  readonly wirelessPollingCodes: readonly [number, number, number, number];
  readonly advanced: AocGm210AdvancedState;
}

export interface AocGm210DongleLinkStatus {
  readonly batteryPercent: number;
  readonly charging: boolean;
  readonly online: boolean;
}

export interface AocGm210DpiTable {
  readonly headerByte: number;
  /** Raw 8-byte DPI code table (unused trailing entries are `0xff`). */
  readonly codes: readonly number[];
  /** Active DPI values (before first `0xff` or invalid code). */
  readonly stages: readonly number[];
}

export interface AocGm210EncodeOptions {
  /** True when addressing the mouse through the 2.4 GHz receiver (`32C2:0027`). */
  readonly viaDongle?: boolean;
  /** Output payload length excluding the report ID (`31` wired, `15` receiver). */
  readonly payloadLength?: number;
}

function defaultPayloadLength(options?: AocGm210EncodeOptions): number {
  if (options?.payloadLength !== undefined) {
    if (!Number.isInteger(options.payloadLength) || options.payloadLength < 15) {
      throw new RangeError(`Invalid AOC GM210 payload length ${options.payloadLength}.`);
    }
    return options.payloadLength;
  }
  return options?.viaDongle
    ? AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH
    : AOC_GM210_WIRED_OUTPUT_PAYLOAD_LENGTH;
}

/**
 * Encodes a command payload (excluding the report ID `0x0E`, which WebHID passes separately).
 * When `viaDongle` is true and `targetMouse` is true, adds `0x40` to the opcode byte.
 */
export function aocGm210EncodeCommand(
  opcode: number,
  body: readonly number[] = [],
  options?: AocGm210EncodeOptions & { readonly targetMouse?: boolean },
): Uint8Array<ArrayBuffer> {
  const length = defaultPayloadLength(options);
  if (1 + body.length > length) {
    throw new RangeError(`AOC GM210 command body (${body.length} bytes) exceeds payload length ${length}.`);
  }
  const payload = new Uint8Array(length);
  const wireOpcode = options?.viaDongle && (options.targetMouse ?? true)
    ? opcode + AOC_GM210_DONGLE_COMMAND_OFFSET
    : opcode;
  payload[0] = wireOpcode & 0xff;
  for (let i = 0; i < body.length; i += 1) {
    payload[1 + i] = body[i]! & 0xff;
  }
  return payload;
}

/**
 * Normalizes an incoming report buffer to payload-only bytes (stripping a leading
 * report ID `0x0E` if present, as Windows native HID captures include it whereas
 * WebHID `event.data` delivers payload bytes only).
 */
function normalizePayload(report: Uint8Array): Uint8Array {
  if (report.length === AOC_GM210_INPUT_PAYLOAD_LENGTH + 1 && report[0] === AOC_GM210_REPORT_ID) {
    return report.subarray(1);
  }
  return report;
}

export function aocGm210MatchesReply(
  reply: Uint8Array,
  expectedWireOpcode: number,
): Uint8Array | null {
  const body = normalizePayload(reply);
  if (body.length < AOC_GM210_INPUT_PAYLOAD_LENGTH) return null;
  if (body[0] !== (expectedWireOpcode & 0xff)) return null;
  return body;
}

export function aocGm210EncodeReadModel(options?: AocGm210EncodeOptions): Uint8Array<ArrayBuffer> {
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.model, [], options);
}

export function aocGm210DecodeModel(reply: Uint8Array): AocGm210ModelInfo {
  const body = normalizePayload(reply);
  if (body.length < 29) {
    throw new RangeError("Truncated AOC GM210 model reply.");
  }
  const op = body[0]!;
  if (op !== AOC_GM210_COMMAND.model && op !== AOC_GM210_COMMAND.model + AOC_GM210_DONGLE_COMMAND_OFFSET) {
    throw new RangeError(`Unexpected AOC GM210 model reply opcode 0x${op.toString(16)}.`);
  }
  // Full-report offsets 0x0e..0x11 -> payload offsets 0x0d..0x10
  const modelId =
    (((body[0x0d]! << 24) | (body[0x0e]! << 16) | (body[0x0f]! << 8) | body[0x10]!) >>> 0);
  const firmwareMajor = body[0x11]!;
  const firmwareMinor = body[0x12]!;
  const firmwareVersion = `${firmwareMajor.toString(16)}.${firmwareMinor.toString(16).padStart(2, "0")}`;

  // ASCII signature starts at payload offset 0x15 (full report offset 0x16), NUL-terminated.
  let end = 0x15;
  while (end < body.length && body[end]! >= 0x20 && body[end]! <= 0x7e) {
    end += 1;
  }
  const signature = String.fromCharCode(...body.subarray(0x15, end));
  return { modelId, firmwareMajor, firmwareMinor, firmwareVersion, signature };
}

export function aocGm210EncodeReadState(options?: AocGm210EncodeOptions): Uint8Array<ArrayBuffer> {
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.state, [0x00, 0x00], options);
}

export function aocGm210EncodeReadDongleLink(
  payloadLength = AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH,
): Uint8Array<ArrayBuffer> {
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.state, [0x00, 0x00], {
    viaDongle: true,
    targetMouse: false,
    payloadLength,
  });
}

export function aocGm210DecodeDongleLink(reply: Uint8Array): AocGm210DongleLinkStatus | null {
  const body = normalizePayload(reply);
  if (body.length < 10 || body[0] !== AOC_GM210_COMMAND.state) return null;
  // Full-report offsets 8 and 9 -> payload offsets 7 and 8
  const rawBattery = body[7]!;
  const rawLink = body[8]!;
  const batteryPercent = rawBattery & 0x7f;
  const charging = (rawBattery & 0x80) !== 0;
  const online = (rawLink & 0x80) !== 0;
  if (batteryPercent > 100) return null;
  return { batteryPercent, charging, online };
}

export function aocGm210DecodeState(reply: Uint8Array): AocGm210State {
  const body = normalizePayload(reply);
  if (body.length < 14) {
    throw new RangeError("Truncated AOC GM210 state reply.");
  }
  const op = body[0]!;
  if (op !== AOC_GM210_COMMAND.state && op !== AOC_GM210_COMMAND.state + AOC_GM210_DONGLE_COMMAND_OFFSET) {
    throw new RangeError(`Unexpected AOC GM210 state reply opcode 0x${op.toString(16)}.`);
  }
  // Full-report offsets -> payload offsets (offset - 1):
  // [1]: active profile (bits 0..1)
  // [3..6]: per-profile byte = (usbRate << 6) | (wlRate << 4) | dpiStage
  // [7..10]: BYKC-V10 lighting register (unused on GM210; hardware has no main RGB LED)
  // [11]: wlSleep (bits 0..2) | wlDeep (bits 4..6)
  // [12]: bleSleep (bits 0..2) | bleDeep (bits 4..6)
  // [13]: lod (bits 0..1) | uld (0x10) | ulp (0x20) | ripple (0x40) | wake (0x80)
  const p = [body[3]!, body[4]!, body[5]!, body[6]!] as const;
  const advByte = body[13]!;

  return {
    activeProfile: body[1]! & 0x03,
    activeDpiStages: [p[0] & 0x07, p[1] & 0x07, p[2] & 0x07, p[3] & 0x07],
    wirelessPollingCodes: [
      (p[0] >> 4) & 0x03,
      (p[1] >> 4) & 0x03,
      (p[2] >> 4) & 0x03,
      (p[3] >> 4) & 0x03,
    ],
    usbPollingCodes: [
      (p[0] >> 6) & 0x03,
      (p[1] >> 6) & 0x03,
      (p[2] >> 6) & 0x03,
      (p[3] >> 6) & 0x03,
    ],
    advanced: {
      wirelessSleepIndex: body[11]! & 0x07,
      wirelessDeepSleepIndex: (body[11]! >> 4) & 0x07,
      bluetoothSleepIndex: body[12]! & 0x07,
      bluetoothDeepSleepIndex: (body[12]! >> 4) & 0x07,
      lodCode: advByte & 0x03,
      ultraLowDelay: (advByte & 0x10) !== 0,
      ultraLowPower: (advByte & 0x20) !== 0,
      rippleControl: (advByte & 0x40) !== 0,
      wakeOnMovement: (advByte & 0x80) !== 0,
    },
  };
}

export function aocGm210PollingCodeToHz(code: number): AocGm210PollingRate {
  const hz = AOC_GM210_POLLING_RATES[code];
  if (hz === undefined) {
    throw new RangeError(`Invalid AOC GM210 polling rate code ${code}.`);
  }
  return hz;
}

export function aocGm210PollingHzToCode(hz: number): number {
  const index = (AOC_GM210_POLLING_RATES as readonly number[]).indexOf(hz);
  if (index < 0) {
    throw new RangeError(`Unsupported AOC GM210 polling rate ${hz} Hz.`);
  }
  return index;
}

export function aocGm210LodCodeToLevel(code: number): AocGm210LiftOff {
  if (code === 0) return "Low";
  if (code === 1) return "Medium";
  return "High";
}

export function aocGm210LodLevelToCode(level: AocGm210LiftOff): number {
  const code = AOC_GM210_LOD_OPTIONS.indexOf(level);
  if (code < 0) {
    throw new RangeError(`Unsupported AOC GM210 lift-off distance "${level}".`);
  }
  return code;
}

export function aocGm210EncodeSetProfile(
  profileIndex: number,
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(profileIndex) || profileIndex < 0 || profileIndex >= AOC_GM210_PROFILE_COUNT) {
    throw new RangeError(`AOC GM210 profile index must be 0..3, got ${profileIndex}.`);
  }
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.state, [0x20 | profileIndex, 0x00], options);
}

export function aocGm210EncodeSetActiveStages(
  stages: readonly [number, number, number, number],
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  if (stages.length !== AOC_GM210_PROFILE_COUNT) {
    throw new RangeError(`AOC GM210 active DPI stages must have exactly ${AOC_GM210_PROFILE_COUNT} entries.`);
  }
  for (const stage of stages) {
    if (!Number.isInteger(stage) || stage < 0 || stage >= AOC_GM210_MAX_DPI_STAGES) {
      throw new RangeError(`AOC GM210 active DPI stage must be 0..7, got ${stage}.`);
    }
  }
  return aocGm210EncodeCommand(
    AOC_GM210_COMMAND.state,
    [0x00, 0x0f, stages[0], stages[1], stages[2], stages[3]],
    options,
  );
}

export function aocGm210EncodeSetPollingRates(
  usbCodes: readonly [number, number, number, number],
  wirelessCodes: readonly [number, number, number, number],
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  const packed: number[] = [];
  for (let i = 0; i < AOC_GM210_PROFILE_COUNT; i += 1) {
    const usb = usbCodes[i]!;
    const wl = wirelessCodes[i]!;
    if (!Number.isInteger(usb) || usb < 0 || usb > 3 || !Number.isInteger(wl) || wl < 0 || wl > 3) {
      throw new RangeError("AOC GM210 polling rate codes must be 0..3.");
    }
    packed.push(((usb & 3) << 6) | ((wl & 3) << 4));
  }
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.state, [0x00, 0xf0, ...packed], options);
}

export function aocGm210EncodeSetAdvanced(
  advanced: AocGm210AdvancedState,
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  for (const [label, value, max] of [
    ["wirelessSleepIndex", advanced.wirelessSleepIndex, AOC_GM210_SLEEP_SECONDS.length - 1],
    ["wirelessDeepSleepIndex", advanced.wirelessDeepSleepIndex, AOC_GM210_DEEP_SLEEP_MINUTES.length - 1],
    ["bluetoothSleepIndex", advanced.bluetoothSleepIndex, AOC_GM210_SLEEP_SECONDS.length - 1],
    ["bluetoothDeepSleepIndex", advanced.bluetoothDeepSleepIndex, AOC_GM210_DEEP_SLEEP_MINUTES.length - 1],
    ["lodCode", advanced.lodCode, 3],
  ] as const) {
    if (!Number.isInteger(value) || value < 0 || value > max) {
      throw new RangeError(`Invalid AOC GM210 ${label}: ${value}.`);
    }
  }
  const body = new Array<number>(13).fill(0);
  body[0] = 0x40;
  body[1] = 0x00;
  body[10] = (advanced.wirelessSleepIndex & 7) | ((advanced.wirelessDeepSleepIndex & 7) << 4);
  body[11] = (advanced.bluetoothSleepIndex & 7) | ((advanced.bluetoothDeepSleepIndex & 7) << 4);
  body[12] =
    (advanced.lodCode & 3)
    | (advanced.ultraLowDelay ? 0x10 : 0)
    | (advanced.ultraLowPower ? 0x20 : 0)
    | (advanced.rippleControl ? 0x40 : 0)
    | (advanced.wakeOnMovement ? 0x80 : 0);
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.state, body, options);
}

function parseHexRgb(hex: string): readonly [number, number, number] {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!match) {
    throw new RangeError(`Invalid AOC GM210 RGB color "${hex}".`);
  }
  return [
    Number.parseInt(match[1]!, 16),
    Number.parseInt(match[2]!, 16),
    Number.parseInt(match[3]!, 16),
  ];
}

function formatHexRgb(r: number, g: number, b: number): string {
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

export function aocGm210EncodeReloadFlash(options?: AocGm210EncodeOptions): Uint8Array<ArrayBuffer> {
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.state, [0x80, 0x00], options);
}

export function aocGm210CodeToDpi(code: number): number | null {
  if (!Number.isInteger(code) || code < 4 || code > 128) return null;
  return code * AOC_GM210_DPI_STEP;
}

export function aocGm210DpiToCode(dpi: number): number {
  if (
    !Number.isInteger(dpi)
    || dpi < AOC_GM210_MIN_DPI
    || dpi > AOC_GM210_MAX_DPI
    || dpi % AOC_GM210_DPI_STEP !== 0
  ) {
    throw new RangeError(
      `AOC GM210 DPI must be a multiple of ${AOC_GM210_DPI_STEP} between ${AOC_GM210_MIN_DPI} and ${AOC_GM210_MAX_DPI}, got ${dpi}.`,
    );
  }
  return dpi / AOC_GM210_DPI_STEP;
}

export function aocGm210EncodeReadDpi(options?: AocGm210EncodeOptions): Uint8Array<ArrayBuffer> {
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.dpi, [0x00], options);
}

export function aocGm210DecodeDpi(reply: Uint8Array): AocGm210DpiTable {
  const body = normalizePayload(reply);
  if (body.length < 10) {
    throw new RangeError("Truncated AOC GM210 DPI reply.");
  }
  const op = body[0]!;
  if (op !== AOC_GM210_COMMAND.dpi && op !== AOC_GM210_COMMAND.dpi + AOC_GM210_DONGLE_COMMAND_OFFSET) {
    throw new RangeError(`Unexpected AOC GM210 DPI reply opcode 0x${op.toString(16)}.`);
  }
  const headerByte = body[1]!;
  const codes = Array.from(body.subarray(2, 10));
  const stages: number[] = [];
  for (const code of codes) {
    if (code === 0xff || code === 0x00) break;
    const dpi = aocGm210CodeToDpi(code);
    if (dpi === null) break;
    stages.push(dpi);
  }
  return { headerByte, codes, stages };
}

export function aocGm210EncodeSetDpi(
  codes: readonly number[],
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  if (codes.length !== AOC_GM210_MAX_DPI_STAGES) {
    throw new RangeError(`AOC GM210 DPI table must have exactly ${AOC_GM210_MAX_DPI_STAGES} entries.`);
  }
  let disabled = false;
  for (const code of codes) {
    if (code === 0xff) {
      disabled = true;
      continue;
    }
    if (disabled) {
      throw new RangeError("AOC GM210 DPI codes must be contiguous before disabled 0xff entries.");
    }
    if (aocGm210CodeToDpi(code) === null) {
      throw new RangeError(`Invalid AOC GM210 DPI code 0x${code.toString(16)}.`);
    }
  }
  if (codes[0] === 0xff) {
    throw new RangeError("AOC GM210 must keep at least one active DPI stage.");
  }
  return aocGm210EncodeCommand(AOC_GM210_COMMAND.dpi, [0x80, ...codes], options);
}

export function aocGm210EncodeFlashRead(
  address: number,
  length: number,
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  if (
    !Number.isInteger(address)
    || !Number.isInteger(length)
    || address < 0
    || length < 1
    || length > AOC_GM210_FLASH_READ_CHUNK
    || address + length > AOC_GM210_FLASH_LIMIT
  ) {
    throw new RangeError(`Invalid AOC GM210 flash read range 0x${address.toString(16)}+${length}.`);
  }
  return aocGm210EncodeCommand(
    AOC_GM210_COMMAND.flashRead,
    [address & 0xff, (address >> 8) & 0xff, length],
    options,
  );
}

export function aocGm210FlashReadRange(
  reply: Uint8Array,
): { readonly address: number; readonly length: number } | null {
  const body = normalizePayload(reply);
  const address = body[1]! | (body[2]! << 8);
  const length = body[3]!;
  if (length < 1 || length > AOC_GM210_FLASH_READ_CHUNK || address + length > AOC_GM210_FLASH_LIMIT) {
    return null;
  }
  return { address, length };
}

export function aocGm210DecodeFlashRead(
  reply: Uint8Array,
  expectedLength: number,
  expectedAddress?: number,
): Uint8Array {
  const body = normalizePayload(reply);
  if (body.length < 4 + expectedLength) {
    throw new RangeError("Truncated AOC GM210 flash read reply.");
  }
  const op = body[0]!;
  if (op !== AOC_GM210_COMMAND.flashRead && op !== AOC_GM210_COMMAND.flashRead + AOC_GM210_DONGLE_COMMAND_OFFSET) {
    throw new RangeError(`Unexpected AOC GM210 flash read reply opcode 0x${op.toString(16)}.`);
  }
  if (expectedAddress !== undefined) {
    const echoedAddress = body[1]! | (body[2]! << 8);
    if (echoedAddress !== expectedAddress || body[3] !== expectedLength) {
      throw new RangeError(
        `AOC GM210 flash read reply does not match requested range 0x${expectedAddress.toString(16)}+${expectedLength}.`,
      );
    }
  }
  return Uint8Array.from(body.subarray(4, 4 + expectedLength));
}

export function aocGm210EncodeFlashErase(
  sectorAddress: number,
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  if (
    !Number.isInteger(sectorAddress)
    || sectorAddress < 0
    || sectorAddress >= AOC_GM210_FLASH_LIMIT
    || sectorAddress % AOC_GM210_FLASH_SECTOR_SIZE !== 0
  ) {
    throw new RangeError(`Invalid AOC GM210 flash erase sector 0x${sectorAddress.toString(16)}.`);
  }
  const page = (sectorAddress >> 8) & 0xff;
  return aocGm210EncodeCommand(
    AOC_GM210_COMMAND.flashErase,
    [page, (~page) & 0xff, 0x55, 0xaa],
    options,
  );
}

export function aocGm210EncodeFlashFifo(
  offset: number,
  chunk: Uint8Array,
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  const maxChunk = options?.viaDongle
    ? AOC_GM210_FLASH_RECEIVER_FIFO_CHUNK
    : AOC_GM210_FLASH_WIRED_FIFO_CHUNK;
  if (
    !Number.isInteger(offset)
    || offset < 0
    || chunk.length < 1
    || chunk.length > maxChunk
    || offset + chunk.length > AOC_GM210_FLASH_SECTOR_SIZE
  ) {
    throw new RangeError(`Invalid AOC GM210 flash FIFO range ${offset}+${chunk.length}.`);
  }
  return aocGm210EncodeCommand(
    AOC_GM210_COMMAND.flashFifo,
    [offset, chunk.length, ...chunk],
    options,
  );
}

/** 16-bit little-endian word sum seeded with `0xFA21`, used by flash commit (`0x10`). */
export function aocGm210FlashSectorChecksum(sector: Uint8Array): number {
  if (sector.length !== AOC_GM210_FLASH_SECTOR_SIZE) {
    throw new RangeError(`AOC GM210 flash sector must be ${AOC_GM210_FLASH_SECTOR_SIZE} bytes.`);
  }
  let sum = 0xfa21;
  for (let i = 0; i < sector.length; i += 2) {
    sum += sector[i]! | (sector[i + 1]! << 8);
  }
  return sum & 0xffff;
}

export function aocGm210EncodeFlashCommit(
  sectorAddress: number,
  sector: Uint8Array,
  options?: AocGm210EncodeOptions,
): Uint8Array<ArrayBuffer> {
  if (
    !Number.isInteger(sectorAddress)
    || sectorAddress < 0
    || sectorAddress >= AOC_GM210_FLASH_LIMIT
    || sectorAddress % AOC_GM210_FLASH_SECTOR_SIZE !== 0
  ) {
    throw new RangeError(`Invalid AOC GM210 flash commit sector 0x${sectorAddress.toString(16)}.`);
  }
  const sum = aocGm210FlashSectorChecksum(sector);
  return aocGm210EncodeCommand(
    AOC_GM210_COMMAND.flashCommit,
    [
      sectorAddress & 0xff,
      (sectorAddress >> 8) & 0xff,
      sector.length & 0xff, // 256 -> 0x00 on wire
      0xa5,
      sum & 0xff,
      (sum >> 8) & 0xff,
    ],
    options,
  );
}

/** XOR checksum seeded with `0x5A`, used by profile button tables and the `0x1000` config block. */
export function aocGm210XorChecksum(bytes: Uint8Array): number {
  let xor = 0x5a;
  for (const byte of bytes) xor ^= byte;
  return xor & 0xff;
}

export function aocGm210DefaultKeyCodes(): number[] {
  const codes = new Array<number>(AOC_GM210_KEY_SLOT_COUNT).fill(0xffff);
  for (const button of AOC_GM210_BUTTON_SLOTS) {
    codes[button.slot] = button.defaultCode;
  }
  return codes;
}

export function aocGm210DecodeProfileButtons(
  table: Uint8Array,
  profileIndex: number,
): { readonly valid: boolean; readonly codes: number[] } {
  if (table.length < AOC_GM210_KEY_TABLE_LENGTH) {
    throw new RangeError("Truncated AOC GM210 profile button table.");
  }
  const valid =
    table[0x1e] === profileIndex
    && aocGm210XorChecksum(table.subarray(0, 0x1f)) === table[0x1f];
  if (!valid) {
    return { valid: false, codes: aocGm210DefaultKeyCodes() };
  }
  const codes: number[] = [];
  for (let i = 0; i < AOC_GM210_KEY_SLOT_COUNT; i += 1) {
    codes.push(table[2 * i]! | (table[2 * i + 1]! << 8));
  }
  return { valid: true, codes };
}

export function aocGm210EncodeProfileButtons(
  codes: readonly number[],
  profileIndex: number,
): Uint8Array<ArrayBuffer> {
  if (codes.length !== AOC_GM210_KEY_SLOT_COUNT) {
    throw new RangeError(`AOC GM210 key table must have ${AOC_GM210_KEY_SLOT_COUNT} slots.`);
  }
  if (!Number.isInteger(profileIndex) || profileIndex < 0 || profileIndex >= AOC_GM210_PROFILE_COUNT) {
    throw new RangeError(`Invalid AOC GM210 profile index ${profileIndex}.`);
  }
  const table = new Uint8Array(AOC_GM210_KEY_TABLE_LENGTH);
  for (let i = 0; i < AOC_GM210_KEY_SLOT_COUNT; i += 1) {
    const code = codes[i]!;
    if (!Number.isInteger(code) || code < 0 || code > 0xffff) {
      throw new RangeError(`Invalid AOC GM210 button code 0x${code.toString(16)}.`);
    }
    table[2 * i] = code & 0xff;
    table[2 * i + 1] = (code >> 8) & 0xff;
  }
  table[0x1e] = profileIndex;
  table[0x1f] = aocGm210XorChecksum(table.subarray(0, 0x1f));
  return table;
}

/**
 * Checks whether a 256-byte `0x1000` configuration block has the expected
 * version marker (`0x01` at `0xFF`) and `0x5A`-seeded XOR checksum at `0xFE`.
 */
export function aocGm210IsValidConfigBlock(block: Uint8Array): boolean {
  if (block.length < AOC_GM210_FLASH_SECTOR_SIZE) return false;
  if (block[0xff] !== 0x01) return false;
  return aocGm210XorChecksum(block.subarray(0, 0xfe)) === block[0xfe];
}

/**
 * Decodes the 8 DPI-stage RGB indicator colors from the 256-byte `0x1000`
 * configuration block (entries at `0x10 + i * 8`, RGB bytes at `+4..+6`).
 * Returns `null` if the block fails its `0x5A` XOR checksum or version marker.
 */
export function aocGm210DecodeConfigBlockColors(block: Uint8Array): string[] | null {
  if (!aocGm210IsValidConfigBlock(block)) return null;
  const colors: string[] = [];
  for (let i = 0; i < AOC_GM210_MAX_DPI_STAGES; i += 1) {
    const base = AOC_GM210_DPI_COLOR_BASE + i * AOC_GM210_DPI_COLOR_STRIDE + 4;
    colors.push(formatHexRgb(block[base]!, block[base + 1]!, block[base + 2]!));
  }
  return colors;
}

/**
 * Returns a copy of the 256-byte `0x1000` configuration block with one DPI
 * stage indicator RGB color updated at `0x10 + stage * 8 + 4` and checksum recomputed.
 */
export function aocGm210EncodeConfigBlockWithDpiColor(
  block: Uint8Array,
  stage: number,
  hex: string,
): Uint8Array<ArrayBuffer> {
  if (!aocGm210IsValidConfigBlock(block)) {
    throw new RangeError("Invalid AOC GM210 configuration block.");
  }
  if (!Number.isInteger(stage) || stage < 0 || stage >= AOC_GM210_MAX_DPI_STAGES) {
    throw new RangeError(`AOC GM210 DPI stage must be 0..${AOC_GM210_MAX_DPI_STAGES - 1}, got ${stage}.`);
  }
  const [r, g, b] = parseHexRgb(hex);
  const next = new Uint8Array(AOC_GM210_FLASH_SECTOR_SIZE);
  next.set(block.subarray(0, AOC_GM210_FLASH_SECTOR_SIZE));
  const base = AOC_GM210_DPI_COLOR_BASE + stage * AOC_GM210_DPI_COLOR_STRIDE + 4;
  next[base] = r;
  next[base + 1] = g;
  next[base + 2] = b;
  next[0xfe] = aocGm210XorChecksum(next.subarray(0, 0xfe));
  next[0xff] = 0x01;
  return next;
}
