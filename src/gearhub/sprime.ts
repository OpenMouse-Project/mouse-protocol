/**
 * Lingbao M1 Pro (`LB-M1Pro`, `CDevSprime` / `Protocol=0x25`) codec.
 *
 * Transport-independent packet builders and decoders derived from the vendor
 * configuration (`MS.ini`) and `CBMouse.exe` (`CDevSprime`) protocol handlers:
 * - USB VID `0x088D`: wired PID `0x052E`, 2.4 GHz wireless receiver PID `0x052F`
 * - Feature report `0x0F`, 33 bytes total (1-byte report ID + 32-byte body)
 * - Max 26 bytes payload per packet (`nPayload = 0x1A`)
 */

export const LINGBAO_M1_PRO_VENDOR_ID = 0x088d;
export const LINGBAO_M1_PRO_WIRED_PID = 0x052e;
export const LINGBAO_M1_PRO_WIRELESS_PID = 0x052f;
export const LINGBAO_M1_PRO_PRODUCT_IDS = [
  LINGBAO_M1_PRO_WIRED_PID,
  LINGBAO_M1_PRO_WIRELESS_PID,
] as const;

export const LINGBAO_M1_PRO_REPORT_ID = 0x0f;
export const LINGBAO_M1_PRO_REPORT_SIZE = 33;
export const LINGBAO_M1_PRO_BODY_SIZE = 32;
export const LINGBAO_M1_PRO_HEADER_SIZE = 7;
export const LINGBAO_M1_PRO_MAX_PAYLOAD = 26;

export const LINGBAO_M1_PRO_IDENTIFY = "M536";
export const LINGBAO_M1_PRO_SENSOR_PAW3325 = 0x3325;
export const LINGBAO_M1_PRO_MAX_DPI_STAGES = 8;
export const LINGBAO_M1_PRO_MACRO_SLOTS = 10;
export const LINGBAO_M1_PRO_MACRO_MAX_ACTIONS = 129;
export const LINGBAO_M1_PRO_MACRO_MAX_DELAY_MS = 0x0fff;

export const LINGBAO_M1_PRO_CMD = {
  SET_MATRIX: 0x01,
  SET_KEY: 0x04,
  SET_DPI: 0x05,
  SET_DPI_COLOR: 0x06,
  SET_POLLING_RATE: 0x07,
  SET_LED: 0x08,
  SET_LOD: 0x09,
  SET_DEBOUNCE: 0x0a,
  SET_SLEEP: 0x0b,
  SET_WAKE_UP: 0x0c,
  SET_MACRO: 0x0e,
  RESET: 0x0f,
  SET_RIPPLE: 0x10,
  SET_ANGLE_SNAP: 0x11,
  SET_MOTION_SYNC: 0x12,
  SET_EFFICIENCY_MODE: 0x13,
  GET_DEVICE_INFO: 0x30,
} as const;

export type LingbaoCommandId = (typeof LINGBAO_M1_PRO_CMD)[keyof typeof LINGBAO_M1_PRO_CMD];

export const LINGBAO_M1_PRO_REPLY_STATUS = {
  OK: 0x00,
  BUSY: 0x01,
  OFFLINE: 0x02,
} as const;

/** PAW3325 DPI values supported by `LB-M1Pro` (`MS.ini` `[Sensor1] DPISET`). */
export const LINGBAO_M1_PRO_DPI_VALUES: readonly number[] = [
  ...Array.from({ length: 49 }, (_, i) => 200 + i * 100), // 200..5000 step 100
  5500, 6000, 6400, 7000, 7500, 8000, 8500, 9000, 9500, 10000,
];

export const LINGBAO_M1_PRO_DEFAULT_DPI_STAGES: readonly number[] = [600, 1200, 2400, 4800];
export const LINGBAO_M1_PRO_DEFAULT_ACTIVE_STAGE = 1;
export const LINGBAO_M1_PRO_DEFAULT_DPI_COLORS: readonly string[] = [
  "#ff0000",
  "#ffff00",
  "#00ff00",
  "#0000ff",
];

export const LINGBAO_M1_PRO_POLLING_RATES = [125, 250, 500, 1000] as const;
export const LINGBAO_M1_PRO_DEBOUNCE_OPTIONS = [4, 6, 8, 10, 12, 14, 16, 18, 20] as const;
export const LINGBAO_M1_PRO_LOD_LEVELS = [1, 2] as const;

export type LingbaoKeyTuple = readonly [number, number, number, number];
export type LingbaoMatrixCode = readonly [number, number, number];

export const LINGBAO_M1_PRO_BUTTON_NAMES = [
  "Left Click",
  "Right Click",
  "Middle Click",
  "Back",
  "Forward",
  "DPI",
] as const;

/** Hardware key index in `CDevSprime::SetKey` (`MS.ini` K1..K6 4th byte minus 1). */
export const LINGBAO_M1_PRO_BUTTON_KEY_INDEX: Record<LingbaoButtonName, number> = {
  "Left Click": 0, // K1=01,11,00,01
  "Right Click": 1, // K2=01,13,00,02
  "Middle Click": 2, // K3=01,12,00,03
  "Back": 3, // K5=01,15,00,04
  "Forward": 4, // K4=01,14,00,05
  "DPI": 5, // K6=08,AA,00,06
};

export type LingbaoButtonName = (typeof LINGBAO_M1_PRO_BUTTON_NAMES)[number];

export interface LingbaoButtonAction {
  label: string;
  code: LingbaoMatrixCode;
}

export const LINGBAO_M1_PRO_BUTTON_ACTIONS: readonly LingbaoButtonAction[] = [
  { label: "Left Click", code: [0x20, 0x01, 0x00] },
  { label: "Right Click", code: [0x20, 0x02, 0x00] },
  { label: "Middle Click", code: [0x20, 0x04, 0x00] },
  { label: "Back", code: [0x20, 0x08, 0x00] },
  { label: "Forward", code: [0x20, 0x10, 0x00] },
  { label: "Scroll Up", code: [0x30, 0x01, 0x00] },
  { label: "Scroll Down", code: [0x30, 0xff, 0x00] },
  { label: "Triple Click", code: [0x40, 0x32, 0x03] },
  { label: "DPI Loop", code: [0x50, 0x01, 0x00] },
  { label: "DPI +", code: [0x50, 0x02, 0x00] },
  { label: "DPI -", code: [0x50, 0x03, 0x00] },
  { label: "Disabled", code: [0x70, 0x00, 0x00] },
];

export const LINGBAO_M1_PRO_DEFAULT_BUTTONS: Record<LingbaoButtonName, string> = {
  "Left Click": "Left Click",
  "Right Click": "Right Click",
  "Middle Click": "Middle Click",
  "Forward": "Forward",
  "Back": "Back",
  "DPI": "DPI Loop",
};

/** Default 6-button Matrix codes matching `MS.ini` `[KEY]` via `KeyToMatrix`, indexed by hardware keyIndex (0..5). */
export const LINGBAO_M1_PRO_DEFAULT_MATRIX: readonly LingbaoMatrixCode[] = [
  [0x20, 0x01, 0x00], // keyIndex 0 (K1): Left Click
  [0x20, 0x02, 0x00], // keyIndex 1 (K2): Right Click
  [0x20, 0x04, 0x00], // keyIndex 2 (K3): Middle Click
  [0x20, 0x08, 0x00], // keyIndex 3 (K5): Back
  [0x20, 0x10, 0x00], // keyIndex 4 (K4): Forward
  [0x50, 0x01, 0x00], // keyIndex 5 (K6): DPI Loop
];

/** Default 6-button mapping from `MS.ini` `[KEY]`. */
export const LINGBAO_M1_PRO_DEFAULT_KEYS: readonly LingbaoKeyTuple[] = [
  [0x01, 0x11, 0x00, 0x01], // K1: Left
  [0x01, 0x13, 0x00, 0x02], // K2: Right
  [0x01, 0x12, 0x00, 0x03], // K3: Middle
  [0x01, 0x14, 0x00, 0x05], // K4: Forward
  [0x01, 0x15, 0x00, 0x04], // K5: Back
  [0x08, 0xaa, 0x00, 0x06], // K6: DPI Loop
];

export type LingbaoMacroPlayMode = "repeat" | "hold" | "toggle";

export function lingbaoMacroBindingCode(
  slot: number,
  mode: LingbaoMacroPlayMode = "repeat",
  repeatCount = 1,
): LingbaoMatrixCode {
  if (!Number.isInteger(slot) || slot < 0 || slot >= LINGBAO_M1_PRO_MACRO_SLOTS) {
    throw new RangeError(`Macro slot out of range (0..${LINGBAO_M1_PRO_MACRO_SLOTS - 1}): ${slot}`);
  }
  // CDevSprime::GetFreeMacroBufferID allocates 1-based buffer IDs (1..10).
  const bufferId = slot + 1;
  if (mode === "hold") {
    return [0xa0, 0x40 | bufferId, 0x00];
  }
  if (mode === "toggle") {
    return [0xa0, 0x10 | bufferId, 0x00];
  }
  const count = Math.max(1, Math.min(255, Math.trunc(repeatCount)));
  return [0xa0, 0x20 | bufferId, count];
}

export function lingbaoIsMacroBinding(code: LingbaoMatrixCode): boolean {
  return code[0] === 0xa0 && ((code[1] & 0xf0) === 0x10 || (code[1] & 0xf0) === 0x20 || (code[1] & 0xf0) === 0x40);
}

export function lingbaoMacroBindingSlot(code: LingbaoMatrixCode): number | null {
  if (!lingbaoIsMacroBinding(code)) return null;
  const bufferId = code[1] & 0x0f;
  return bufferId >= 1 && bufferId <= LINGBAO_M1_PRO_MACRO_SLOTS ? bufferId - 1 : null;
}

export function lingbaoFindButtonAction(label: string): LingbaoMatrixCode | null {
  return LINGBAO_M1_PRO_BUTTON_ACTIONS.find((a) => a.label === label)?.code ?? null;
}

export function lingbaoButtonLabel(code: LingbaoMatrixCode): string | null {
  return (
    LINGBAO_M1_PRO_BUTTON_ACTIONS.find(
      (a) => a.code[0] === code[0] && a.code[1] === code[1] && a.code[2] === code[2],
    )?.label ?? null
  );
}

const POLLING_RATE_TO_CODE = new Map<number, number>([
  [1000, 0x01],
  [500, 0x02],
  [250, 0x04],
  [125, 0x08],
  [2000, 0x10],
  [4000, 0x20],
]);

const CODE_TO_POLLING_RATE = new Map<number, number>(
  [...POLLING_RATE_TO_CODE.entries()].map(([hz, code]) => [code, hz]),
);

export interface LingbaoFrameOptions {
  cmd: number;
  wired: boolean;
  seq?: number;
  packageIndex?: number;
  totalPackages?: number;
  payload?: Uint8Array;
}

export interface LingbaoParsedResponse {
  status: number;
  payload: Uint8Array;
}

export interface LingbaoDeviceInfo {
  firmwareVersion: number;
  sensorCode: number;
  activeDpiStage: number;
  pollingRateHz: number | null;
  batteryPercent: number;
  charging: boolean;
  online: boolean;
}

export function lingbaoIsSupportedDpi(dpi: number): boolean {
  return Number.isInteger(dpi) && LINGBAO_M1_PRO_DPI_VALUES.includes(dpi);
}

/**
 * Convert a UI DPI value (`MS.ini` `[Sensor1] DPISET`) into the 1-based
 * hardware table index expected by `CDevSprime::SetDPI` (`0x05`).
 */
export function lingbaoDpiToCode(dpi: number): number {
  const index = LINGBAO_M1_PRO_DPI_VALUES.indexOf(dpi);
  if (index < 0) {
    throw new RangeError(`Unsupported Lingbao M1 Pro DPI value: ${dpi}`);
  }
  return index + 1;
}

/**
 * Build a 33-byte `0x0F` feature report frame matching `CDevSprime::SendPackage`.
 */
export function lingbaoBuildFrame(options: LingbaoFrameOptions): Uint8Array {
  const payload = options.payload ?? new Uint8Array(0);
  if (payload.length > LINGBAO_M1_PRO_MAX_PAYLOAD) {
    throw new RangeError(
      `Lingbao M1 Pro payload exceeds ${LINGBAO_M1_PRO_MAX_PAYLOAD} bytes (got ${payload.length})`,
    );
  }
  const pkgIdx = (options.packageIndex ?? 0) & 0x0f;
  const totalPkg = (options.totalPackages ?? 1) & 0x0f;

  const frame = new Uint8Array(LINGBAO_M1_PRO_REPORT_SIZE);
  frame[0] = LINGBAO_M1_PRO_REPORT_ID;
  frame[1] = options.wired ? 0x01 : 0x00;
  frame[2] = options.cmd & 0xff;
  frame[3] = 0x00;
  frame[4] = (options.seq ?? 0) & 0xff;
  // CDevSprime::SendPackage (0x45ac10): high nibble = packageIndex, low nibble = totalPackages
  frame[5] = (pkgIdx << 4) | totalPkg;
  frame[6] = payload.length;
  frame.set(payload, LINGBAO_M1_PRO_HEADER_SIZE);
  return frame;
}

/**
 * Normalize a 32-byte (reportId stripped by WebHID) or 33-byte feature report
 * reply into a status byte + 26-byte payload slice.
 */
export function lingbaoParseResponse(raw: Uint8Array): LingbaoParsedResponse | null {
  let frame: Uint8Array;
  if (raw.length === LINGBAO_M1_PRO_REPORT_SIZE && raw[0] === LINGBAO_M1_PRO_REPORT_ID) {
    frame = raw;
  } else if (raw.length >= LINGBAO_M1_PRO_BODY_SIZE) {
    frame = new Uint8Array(LINGBAO_M1_PRO_REPORT_SIZE);
    frame[0] = LINGBAO_M1_PRO_REPORT_ID;
    frame.set(raw.subarray(0, LINGBAO_M1_PRO_BODY_SIZE), 1);
  } else {
    return null;
  }

  return {
    status: frame[3]!,
    payload: frame.slice(LINGBAO_M1_PRO_HEADER_SIZE, LINGBAO_M1_PRO_REPORT_SIZE),
  };
}

export function lingbaoBuildGetDeviceInfoRequest(wired: boolean, seq = 0): Uint8Array {
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.GET_DEVICE_INFO,
    wired,
    seq,
    packageIndex: 0,
    totalPackages: 1,
  });
}

export function lingbaoDecodeDeviceInfo(raw: Uint8Array): LingbaoDeviceInfo | null {
  const parsed = lingbaoParseResponse(raw);
  if (!parsed || parsed.status !== LINGBAO_M1_PRO_REPLY_STATUS.OK) {
    return null;
  }
  const info = parsed.payload;
  const isM536 =
    info[0] === 0x4d && info[1] === 0x35 && info[2] === 0x33 && info[3] === 0x36;

  if (isM536) {
    const firmwareVersion = (info[4]! << 8) | info[5]!;
    const sensorCode = info[8]!;
    const stageRaw = (info[9]! >> 4) & 0x0f;
    const activeDpiStage = stageRaw > 0 ? stageRaw - 1 : 0;
    const pollingRateHz = CODE_TO_POLLING_RATE.get(info[10]!) ?? null;
    const batteryPercent = Math.max(0, Math.min(100, info[11]!));
    const charging = info[12]! !== 0;
    const online = info[14]! !== 0;
    return {
      firmwareVersion,
      sensorCode,
      activeDpiStage,
      pollingRateHz,
      batteryPercent,
      charging,
      online,
    };
  }

  const firmwareVersion = info[0]! | (info[1]! << 8);
  const sensorCode = info[4]!;
  const stageRaw = (info[5]! >> 4) & 0x0f;
  const activeDpiStage = stageRaw > 0 ? stageRaw - 1 : 0;
  const batteryPercent = Math.max(0, Math.min(100, info[7]!));
  const charging = info[8]! !== 0;
  const online = info[10]! !== 0;

  return {
    firmwareVersion,
    sensorCode,
    activeDpiStage,
    pollingRateHz: null,
    batteryPercent,
    charging,
    online,
  };
}

export function lingbaoBuildSetDpiRequest(options: {
  stages: readonly number[];
  activeStage: number;
  wired: boolean;
  seq?: number;
}): Uint8Array {
  const { stages, activeStage, wired, seq = 0 } = options;
  if (stages.length < 1 || stages.length > LINGBAO_M1_PRO_MAX_DPI_STAGES) {
    throw new RangeError(`DPI stage count must be 1..${LINGBAO_M1_PRO_MAX_DPI_STAGES}`);
  }
  if (!Number.isInteger(activeStage) || activeStage < 0 || activeStage >= stages.length) {
    throw new RangeError(`activeStage out of range: ${activeStage}`);
  }

  const payload = new Uint8Array(18);
  // CDevSprime::SetDPI encodes 1-based active stage in the high nibble (inc bl).
  payload[0] = (((activeStage + 1) & 0x0f) << 4) | (stages.length & 0x0f);
  payload[1] = (1 << stages.length) - 1;

  for (let i = 0; i < stages.length; i++) {
    const code = lingbaoDpiToCode(stages[i]!);
    const offset = 2 + i * 2;
    payload[offset] = code & 0xff;
    payload[offset + 1] = (code >> 8) & 0xff;
  }

  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_DPI,
    wired,
    seq,
    payload,
  });
}

function parseHexColor(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    throw new RangeError(`Invalid RGB hex color: ${hex}`);
  }
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

export function lingbaoBuildSetDpiColorsRequest(options: {
  colors: readonly string[];
  wired: boolean;
  seq?: number;
}): Uint8Array {
  const { colors, wired, seq = 0 } = options;
  if (colors.length < 1 || colors.length > LINGBAO_M1_PRO_MAX_DPI_STAGES) {
    throw new RangeError(`DPI color count must be 1..${LINGBAO_M1_PRO_MAX_DPI_STAGES}`);
  }

  const payload = new Uint8Array(24);
  for (let i = 0; i < colors.length; i++) {
    const [r, g, b] = parseHexColor(colors[i]!);
    const offset = i * 3;
    payload[offset] = r;
    payload[offset + 1] = g;
    payload[offset + 2] = b;
  }

  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_DPI_COLOR,
    wired,
    seq,
    payload,
  });
}

export function lingbaoBuildSetPollingRateRequest(
  hz: number,
  wired: boolean,
  seq = 0,
): Uint8Array {
  const code = POLLING_RATE_TO_CODE.get(hz);
  if (code === undefined) {
    throw new RangeError(`Unsupported polling rate: ${hz} Hz`);
  }
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_POLLING_RATE,
    wired,
    seq,
    payload: new Uint8Array([code]),
  });
}

export function lingbaoBuildSetDebounceRequest(
  ms: number,
  wired: boolean,
  seq = 0,
): Uint8Array {
  if (!Number.isInteger(ms) || !(LINGBAO_M1_PRO_DEBOUNCE_OPTIONS as readonly number[]).includes(ms)) {
    throw new RangeError(`Unsupported debounce time: ${ms} ms`);
  }
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_DEBOUNCE,
    wired,
    seq,
    payload: new Uint8Array([ms]),
  });
}

export function lingbaoBuildSetLodRequest(
  lodMm: 1 | 2,
  wired: boolean,
  seq = 0,
): Uint8Array {
  if (lodMm !== 1 && lodMm !== 2) {
    throw new RangeError(`Unsupported LOD height: ${lodMm} mm`);
  }
  // MS.ini: LodUI=1,2 -> LodHW=2,3
  const hwValue = lodMm === 1 ? 2 : 3;
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_LOD,
    wired,
    seq,
    payload: new Uint8Array([hwValue, 0x00]),
  });
}

export function lingbaoBuildSetSleepRequest(
  minutes: number,
  lightOffWhenMoving: boolean,
  wired: boolean,
  seq = 0,
): Uint8Array {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 60) {
    throw new RangeError(`Sleep minutes out of range (0..60): ${minutes}`);
  }
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_SLEEP,
    wired,
    seq,
    payload: new Uint8Array([minutes, lightOffWhenMoving ? 1 : 0]),
  });
}

export function lingbaoBuildSetWakeUpRequest(
  enabled: boolean,
  wired: boolean,
  seq = 0,
): Uint8Array {
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_WAKE_UP,
    wired,
    seq,
    payload: new Uint8Array([enabled ? 1 : 0]),
  });
}

export function lingbaoBuildSetRippleRequest(
  enabled: boolean,
  wired: boolean,
  seq = 0,
): Uint8Array {
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_RIPPLE,
    wired,
    seq,
    payload: new Uint8Array([enabled ? 1 : 0]),
  });
}

export function lingbaoBuildSetAngleSnapRequest(
  enabled: boolean,
  wired: boolean,
  seq = 0,
): Uint8Array {
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_ANGLE_SNAP,
    wired,
    seq,
    payload: new Uint8Array([enabled ? 1 : 0]),
  });
}

export function lingbaoBuildSetMotionSyncRequest(
  enabled: boolean,
  wired: boolean,
  seq = 0,
): Uint8Array {
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_MOTION_SYNC,
    wired,
    seq,
    payload: new Uint8Array([enabled ? 1 : 0]),
  });
}

export function lingbaoBuildSetEfficiencyModeRequest(
  enabled: boolean,
  wired: boolean,
  seq = 0,
): Uint8Array {
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_EFFICIENCY_MODE,
    wired,
    seq,
    payload: new Uint8Array([enabled ? 1 : 0]),
  });
}

export function lingbaoBuildSetKeyRequest(
  keyIndex: number,
  code: LingbaoMatrixCode | LingbaoKeyTuple,
  wired: boolean,
  seq = 0,
): Uint8Array {
  if (!Number.isInteger(keyIndex) || keyIndex < 0 || keyIndex > 9) {
    throw new RangeError(`keyIndex out of range (0..9): ${keyIndex}`);
  }
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_KEY,
    wired,
    seq,
    payload: new Uint8Array([keyIndex, code[0], code[1], code[2]]),
  });
}

/**
 * Build chunked `0x01` (`SET_MATRIX`) frames matching `CDevSprime::SetMatrix`
 * (24-byte slices of 3-byte Matrix entries).
 */
export function lingbaoBuildSetMatrixFrames(
  matrix: readonly LingbaoMatrixCode[],
  wired: boolean,
  startSeq = 0,
): Uint8Array[] {
  if (matrix.length === 0) {
    throw new RangeError("Matrix must contain at least one button entry");
  }
  const stream = new Uint8Array(matrix.length * 3);
  for (let i = 0; i < matrix.length; i++) {
    const code = matrix[i]!;
    stream[i * 3] = code[0];
    stream[i * 3 + 1] = code[1];
    stream[i * 3 + 2] = code[2];
  }

  const maxChunk = 24;
  const totalPackages = Math.ceil(stream.length / maxChunk);
  const frames: Uint8Array[] = [];
  for (let pkgIdx = 0; pkgIdx < totalPackages; pkgIdx++) {
    const start = pkgIdx * maxChunk;
    const end = Math.min(stream.length, start + maxChunk);
    frames.push(
      lingbaoBuildFrame({
        cmd: LINGBAO_M1_PRO_CMD.SET_MATRIX,
        wired,
        seq: (startSeq + pkgIdx) & 0xff,
        packageIndex: pkgIdx,
        totalPackages,
        payload: stream.subarray(start, end),
      }),
    );
  }
  return frames;
}

export function lingbaoBuildResetRequest(wired: boolean, seq = 0): Uint8Array {
  return lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.RESET,
    wired,
    seq,
    payload: new Uint8Array([0xff]),
  });
}

export type LingbaoMacroEventType = "keyDown" | "keyUp" | "mouseDown" | "mouseUp";

export interface LingbaoMacroStep {
  delayMs: number;
  event: {
    type: LingbaoMacroEventType;
    hidUsage: number;
  };
}

/**
 * Encode macro actions into the 3-byte `CDevSprime::StMacro_To_HdMacro` wire
 * format (`[flags|delayHi, delayLo, code]`).
 */
export function lingbaoEncodeMacroSteps(steps: readonly LingbaoMacroStep[]): Uint8Array {
  if (steps.length > LINGBAO_M1_PRO_MACRO_MAX_ACTIONS) {
    throw new RangeError(
      `Macro exceeds max ${LINGBAO_M1_PRO_MACRO_MAX_ACTIONS} actions (got ${steps.length})`,
    );
  }
  const out = new Uint8Array(steps.length * 3);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const delay = Math.max(
      0,
      Math.min(LINGBAO_M1_PRO_MACRO_MAX_DELAY_MS, Math.round(step.delayMs)),
    );
    const isDown = step.event.type === "keyDown" || step.event.type === "mouseDown";
    const isMouse = step.event.type === "mouseDown" || step.event.type === "mouseUp";

    let eventType: number;
    let code: number;
    if (isMouse) {
      // HID mouse button 1..5 -> bitmask 0x01, 0x02, 0x04, 0x08, 0x10
      const btn = step.event.hidUsage;
      if (!Number.isInteger(btn) || btn < 1 || btn > 5) {
        throw new RangeError(`Unsupported mouse button usage in macro: ${btn}`);
      }
      eventType = 1;
      code = 1 << (btn - 1);
    } else if (step.event.hidUsage >= 0xe0 && step.event.hidUsage <= 0xe7) {
      // Modifier keys E0..E7 -> modifier bitmask
      eventType = 2;
      code = 1 << (step.event.hidUsage - 0xe0);
    } else {
      const usage = step.event.hidUsage;
      if (!Number.isInteger(usage) || usage < 0 || usage > 0xff) {
        throw new RangeError(`Invalid HID keyboard usage in macro: ${usage}`);
      }
      eventType = 3;
      code = usage;
    }

    const offset = i * 3;
    // CDevSprime::StMacro_To_HdMacro (0x45b1f4) + CMacroDlg (0x42beb9/0x42bf37):
    // bit 7 = 0 for press (keyDown/mouseDown), bit 7 = 1 (0x80) for release (keyUp/mouseUp).
    out[offset] = (isDown ? 0x00 : 0x80) | ((eventType & 0x07) << 4) | ((delay >> 8) & 0x0f);
    out[offset + 1] = delay & 0xff;
    out[offset + 2] = code & 0xff;
  }
  return out;
}

/**
 * Build chunked 33-byte `0x0E` (`SET_MACRO`) feature report frames matching
 * `CDevSprime::SetMacro` + `CDevSprime::AccessData`.
 */
export function lingbaoBuildSetMacroFrames(
  slot: number,
  steps: readonly LingbaoMacroStep[],
  wired: boolean,
  startSeq = 0,
): Uint8Array[] {
  if (!Number.isInteger(slot) || slot < 0 || slot >= LINGBAO_M1_PRO_MACRO_SLOTS) {
    throw new RangeError(`Macro slot out of range (0..${LINGBAO_M1_PRO_MACRO_SLOTS - 1}): ${slot}`);
  }
  const encodedSteps = lingbaoEncodeMacroSteps(steps);
  const stream = new Uint8Array(1 + encodedSteps.length);
  // CDevSprime::SetMacro uses 1-based hardware macro buffer IDs (1..10).
  stream[0] = (slot + 1) & 0xff;
  stream.set(encodedSteps, 1);

  const totalPackages = Math.ceil(stream.length / LINGBAO_M1_PRO_MAX_PAYLOAD);
  if (totalPackages > 0x0f) {
    throw new RangeError("Macro transfer exceeds 15 packets");
  }
  const frames: Uint8Array[] = [];
  for (let pkgIdx = 0; pkgIdx < totalPackages; pkgIdx++) {
    const start = pkgIdx * LINGBAO_M1_PRO_MAX_PAYLOAD;
    const end = Math.min(stream.length, start + LINGBAO_M1_PRO_MAX_PAYLOAD);
    frames.push(
      lingbaoBuildFrame({
        cmd: LINGBAO_M1_PRO_CMD.SET_MACRO,
        wired,
        seq: (startSeq + pkgIdx) & 0xff,
        packageIndex: pkgIdx,
        totalPackages,
        payload: stream.subarray(start, end),
      }),
    );
  }
  return frames;
}
