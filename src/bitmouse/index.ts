/**
 * Pure codecs for the "BITMOUSE" OEM protocol used by newer ATK and VXE mice
 * (ATK ZERO, ATK A9 NK, VXE R1 S/R2 SE, …), unit-tested without WebHID.
 *
 * This is a different family from the 16-byte EEPROM protocol in atk/index.ts:
 * frames are 63 bytes on report 0x08, carried on a vendor collection at usage
 * page 0xff05 / usage 0x0001 rather than 0xff02 / 0x0002.
 *
 * Frame layout, request:
 *
 *   [0] checksum   sum of bytes 1..62, low byte
 *   [1] 0x72       constant command code
 *   [2] paramLen   request length field (see the command table)
 *   [3] cmdSn      sequence; replies observed to carry a constant 0x3a
 *   [4] target     0 = the device addressed directly, 1 = mouse behind a receiver
 *   [5] commandId
 *   [6] cmdLen     expected reply payload length
 *   [7..] payload
 *
 * Replies arrive without the checksum byte, so every field sits one byte
 * earlier: [0] 0x72, [1] status (0xff = error), [2] cmdSn, [3] target,
 * [4] commandId, [5] payload length, [6..] payload.
 *
 * The device does not clear the tail of a reply, so bytes past the reported
 * length are leftovers from the previous exchange and must be discarded —
 * bitmouseDecodeReply trims to the reported length for this reason.
 *
 * Sources: the vendor's own WebHID configurator (ATK HUB v3.2.21, hub.atk.pro)
 * for the framing, command ids and field offsets; the values were then read
 * back from an ATK ZERO on both transports. Fields still unexplained are
 * marked below rather than given a guessed meaning.
 */

export const BITMOUSE_REPORT_ID = 0x08;
export const BITMOUSE_FRAME_LENGTH = 63;
export const BITMOUSE_COMMAND_CODE = 0x72;
export const BITMOUSE_PAYLOAD_OFFSET = 7;
/** Replies drop the checksum byte, so their payload starts one byte earlier. */
export const BITMOUSE_REPLY_PAYLOAD_OFFSET = 6;
export const BITMOUSE_ERROR_STATUS = 0xff;

/** Discovery: the config channel is the only 0xff05 collection on these mice. */
export const BITMOUSE_USAGE_PAGE = 0xff05;
export const BITMOUSE_USAGE = 0x0001;

/** Byte 4. A receiver relays to its mouse on target 1 and answers on target 0. */
export const BITMOUSE_TARGET = {
  device: 0x00,
  mouseBehindReceiver: 0x01,
} as const;

export const BITMOUSE_COMMAND = {
  setReportRate: 1,
  setDpi: 2,
  setSilentHeight: 3,
  setFarDistance: 27,
  setSensorModel: 31,
  getBatteryLevel: 7,
  getCurrentMouseConfig: 9,
  setLinearCorrection: 11,
  setRippleControl: 12,
  setMotionSync: 13,
  getBatteryChargingStatus: 15,
  setSensorSleepTime: 21,
  setStabilizationTime: 22,
  getAddressData: 23,
  getDeviceType: 26,
  getDeviceVersion: 28,
  mouseCidMid: 74,
  getDongleConnectStatus: 129,
  getDongleVersion: 136,
  getMouseCidMidDongle: 137,
} as const;

/**
 * Request lengths the vendor software sends for each command, as
 * [paramLen, cmdLen]. The firmware rejects a mismatched pair, so these are
 * copied rather than derived.
 */
export const BITMOUSE_LENGTHS = {
  setReportRate: [3, 1],
  setDpi: [12, 10],
  setSilentHeight: [4, 2],
  setFarDistance: [3, 1],
  setSensorModel: [3, 1],
  getBatteryLevel: [2, 1],
  getCurrentMouseConfig: [19, 17],
  setLinearCorrection: [3, 1],
  setRippleControl: [3, 1],
  setMotionSync: [3, 1],
  getBatteryChargingStatus: [2, 1],
  setSensorSleepTime: [5, 2],
  setStabilizationTime: [3, 1],
  getAddressData: [10, 13],
  getDeviceType: [2, 1],
  getDeviceVersion: [5, 3],
  mouseCidMid: [8, 6],
  getDongleConnectStatus: [3, 1],
  getDongleVersion: [5, 3],
  getMouseCidMidDongle: [8, 6],
} as const satisfies Record<keyof typeof BITMOUSE_COMMAND, readonly [number, number]>;

export const BITMOUSE_POLLING_RATES: ReadonlyArray<readonly [code: number, hertz: number]> = [
  [0, 1000],
  [1, 500],
  [2, 250],
  [3, 125],
  [4, 8000],
  [5, 4000],
  [6, 2000],
];

/** Reported by getDeviceType; names are the vendor's own. */
export const BITMOUSE_DEVICE_TYPES: ReadonlyArray<readonly [code: number, name: string]> = [
  [0, "dongle1K"],
  [1, "dongle4K"],
  [2, "wired1K"],
  [3, "wired8K"],
  [4, "dongle2K"],
  [5, "dongle8K"],
  [6, "wired2K"],
  [7, "wired4K"],
];

export interface BitmouseRequest {
  commandId: number;
  paramLen: number;
  cmdLen: number;
  target?: number;
  payload?: readonly number[];
}

export interface BitmouseReply {
  commandId: number;
  target: number;
  status: number;
  /** Constant 0x3a in every reply captured so far; meaning unknown. */
  cmdSn: number;
  isError: boolean;
  payload: Uint8Array;
}

export function bitmouseChecksum(frame: Uint8Array | readonly number[]): number {
  let sum = 0;
  for (let index = 1; index < frame.length; index += 1) sum += frame[index]! & 0xff;
  return sum & 0xff;
}

export function bitmouseEncodeRequest(request: BitmouseRequest): Uint8Array<ArrayBuffer> {
  const frame = new Uint8Array(BITMOUSE_FRAME_LENGTH);
  frame[1] = BITMOUSE_COMMAND_CODE;
  frame[2] = request.paramLen & 0xff;
  frame[3] = 0;
  frame[4] = (request.target ?? BITMOUSE_TARGET.device) & 0xff;
  frame[5] = request.commandId & 0xff;
  frame[6] = request.cmdLen & 0xff;
  const payload = request.payload ?? [];
  const room = BITMOUSE_FRAME_LENGTH - BITMOUSE_PAYLOAD_OFFSET;
  if (payload.length > room) throw new Error(`A BITMOUSE payload holds at most ${room} bytes.`);
  frame.set(payload.map((byte) => byte & 0xff), BITMOUSE_PAYLOAD_OFFSET);
  frame[0] = bitmouseChecksum(frame);
  return frame;
}

/** Returns null for anything that is not a well-formed reply frame. */
export function bitmouseDecodeReply(frame: Uint8Array): BitmouseReply | null {
  if (frame.length < BITMOUSE_REPLY_PAYLOAD_OFFSET) return null;
  if (frame[0] !== BITMOUSE_COMMAND_CODE) return null;
  const reported = frame[5] ?? 0;
  const available = frame.length - BITMOUSE_REPLY_PAYLOAD_OFFSET;
  return {
    commandId: frame[4]!,
    target: frame[3]!,
    status: frame[1]!,
    cmdSn: frame[2]!,
    isError: frame[1] === BITMOUSE_ERROR_STATUS,
    // Trimmed: the tail of a reply still holds the previous exchange's bytes.
    payload: frame.slice(
      BITMOUSE_REPLY_PAYLOAD_OFFSET,
      BITMOUSE_REPLY_PAYLOAD_OFFSET + Math.min(reported, available),
    ),
  };
}

export function bitmouseDecodePollingRate(code: number): number | null {
  return BITMOUSE_POLLING_RATES.find(([encoded]) => encoded === code)?.[1] ?? null;
}

export function bitmouseEncodePollingRate(hertz: number): number | null {
  return BITMOUSE_POLLING_RATES.find(([, rate]) => rate === hertz)?.[0] ?? null;
}

export function bitmouseDecodeDeviceType(code: number): string | null {
  return BITMOUSE_DEVICE_TYPES.find(([encoded]) => encoded === code)?.[1] ?? null;
}

/**
 * Settings the config block does not carry. The vendor reads each with
 * getAddressData at a fixed address, one byte at a time.
 */
export const BITMOUSE_ADDRESS = {
  sensorModel: 74,
  farDistance: 75,
  sensorAngle: 2692,
} as const;

/**
 * Sensor sampling modes. The vendor exposes three of the firmware's six codes,
 * labelled Base / Athletics / Athletics Max; they are mapped onto the shared
 * eco-to-ultra names here.
 */
export const BITMOUSE_SENSOR_MODES: ReadonlyArray<readonly [code: number, name: "Eco" | "High" | "Ultra"]> = [
  [0, "Eco"],
  [4, "High"],
  [5, "Ultra"],
];

export function bitmouseDecodeSensorMode(code: number): "Eco" | "High" | "Ultra" | null {
  return BITMOUSE_SENSOR_MODES.find(([encoded]) => encoded === code)?.[1] ?? null;
}

export function bitmouseEncodeSensorMode(name: string): number | null {
  return BITMOUSE_SENSOR_MODES.find(([, label]) => label === name)?.[0] ?? null;
}

/**
 * Lift-off. The config block's own silentHeight byte reads zero and is not the
 * height: the vendor reads the level as offsetCalibration + 1 and writes it as
 * { height: 0, offsetCalibration: level - 1 }.
 *
 * The level uses the same register scale as the A9 family (see atk/index.ts):
 * tenths of a millimetre offset by six, so code 1 is 0.7 mm and code 11 is
 * 1.7 mm — the continuous range the vendor software presents as a slider.
 */
export const BITMOUSE_LIFT_OFF_MIN_CODE = 1;
export const BITMOUSE_LIFT_OFF_MAX_CODE = 11;

export function bitmouseDecodeLiftOffLevel(offsetCalibration: number): number {
  return offsetCalibration + 1;
}

export function bitmouseLiftOffMillimetres(code: number): number | null {
  return code ? (code + 6) / 10 : null;
}

export function bitmouseLiftOffCode(millimetres: number): number {
  return Math.round(millimetres * 10) - 6;
}

export function bitmouseSetLiftOffRequest(code: number): BitmouseRequest {
  const [paramLen, cmdLen] = BITMOUSE_LENGTHS.setSilentHeight;
  if (!Number.isInteger(code)
    || code < BITMOUSE_LIFT_OFF_MIN_CODE
    || code > BITMOUSE_LIFT_OFF_MAX_CODE) {
    throw new Error(
      `A lift-off code runs ${BITMOUSE_LIFT_OFF_MIN_CODE} to ${BITMOUSE_LIFT_OFF_MAX_CODE}.`,
    );
  }
  return {
    commandId: BITMOUSE_COMMAND.setSilentHeight,
    paramLen,
    cmdLen,
    payload: [0, code - 1],
  };
}

export function bitmouseSetFarDistanceRequest(enabled: boolean): BitmouseRequest {
  const [paramLen, cmdLen] = BITMOUSE_LENGTHS.setFarDistance;
  return { commandId: BITMOUSE_COMMAND.setFarDistance, paramLen, cmdLen, payload: [enabled ? 1 : 0] };
}

export function bitmouseSetSensorModeRequest(code: number): BitmouseRequest {
  const [paramLen, cmdLen] = BITMOUSE_LENGTHS.setSensorModel;
  return { commandId: BITMOUSE_COMMAND.setSensorModel, paramLen, cmdLen, payload: [code & 0xff] };
}

export interface BitmouseConfig {
  profile: number;
  configVersion: number;
  pollingRateHz: number | null;
  silentHeight: number;
  offsetCalibration: number;
  motionSync: boolean;
  linearCorrection: boolean;
  rippleControl: boolean;
  sleepSeconds: number;
  debounceMs: number;
}

/**
 * getCurrentMouseConfig payload. The vendor's own accessors overlap at offsets
 * 3-4 (a 16-bit DPI value and an 8-bit lift-off byte claim the same ground) and
 * an ATK ZERO reports zero there on both transports, so neither field is
 * decoded as DPI here — DPI comes from the address block below instead.
 */
export function bitmouseDecodeConfig(payload: Uint8Array): BitmouseConfig | null {
  if (payload.length < 12) return null;
  return {
    profile: payload[0]!,
    configVersion: payload[1]!,
    pollingRateHz: bitmouseDecodePollingRate(payload[2]!),
    silentHeight: payload[4]!,
    offsetCalibration: payload[5]!,
    motionSync: payload[6] === 1,
    linearCorrection: payload[7] === 1,
    rippleControl: payload[8] === 1,
    sleepSeconds: payload[9]! | (payload[10]! << 8),
    debounceMs: payload[11]!,
  };
}

/** The DPI table is read with getAddressData in 10-byte chunks from address 1. */
export const BITMOUSE_DPI_BLOCK_ADDRESS = 1;
export const BITMOUSE_DPI_BLOCK_CHUNK = 10;
export const BITMOUSE_DPI_BLOCK_CHUNKS = 7;
export const BITMOUSE_DPI_STAGE_COUNT = 8;
export const BITMOUSE_DPI_STAGE_LENGTH = 8;
/** getAddressData echoes the address and length before the bytes it read. */
export const BITMOUSE_ADDRESS_DATA_OFFSET = 3;

export interface BitmouseDpiStage {
  x: number;
  y: number;
  red: number;
  green: number;
  blue: number;
  /**
   * Byte 7 of the stored record. A write puts a literal 0 here, so it reads
   * back as 0 on every stage; it is not the enable bit, which a write carries
   * one byte further along and the table never stores.
   */
  reserved: number;
}

export interface BitmouseDpiBlock {
  currentIndex: number;
  stageCount: number;
  stages: BitmouseDpiStage[];
}

export function bitmouseAddressDataRequest(address: number, length: number): BitmouseRequest {
  const [paramLen, cmdLen] = BITMOUSE_LENGTHS.getAddressData;
  return {
    commandId: BITMOUSE_COMMAND.getAddressData,
    paramLen,
    cmdLen,
    payload: [address & 0xff, (address >> 8) & 0xff, length & 0xff],
  };
}

/** The addresses the vendor sweeps to assemble the DPI table. */
export function bitmouseDpiBlockAddresses(): number[] {
  return Array.from(
    { length: BITMOUSE_DPI_BLOCK_CHUNKS },
    (_unused, index) => BITMOUSE_DPI_BLOCK_ADDRESS + index * BITMOUSE_DPI_BLOCK_CHUNK,
  );
}

export function bitmouseDecodeDpiBlock(bytes: Uint8Array | readonly number[]): BitmouseDpiBlock | null {
  const needed = 2 + BITMOUSE_DPI_STAGE_COUNT * BITMOUSE_DPI_STAGE_LENGTH;
  if (bytes.length < needed) return null;
  const stages: BitmouseDpiStage[] = [];
  for (let index = 0; index < BITMOUSE_DPI_STAGE_COUNT; index += 1) {
    const at = 2 + index * BITMOUSE_DPI_STAGE_LENGTH;
    stages.push({
      x: bytes[at]! | (bytes[at + 1]! << 8),
      y: bytes[at + 2]! | (bytes[at + 3]! << 8),
      blue: bytes[at + 4]!,
      green: bytes[at + 5]!,
      red: bytes[at + 6]!,
      reserved: bytes[at + 7]!,
    });
  }
  return { currentIndex: bytes[0]!, stageCount: bytes[1]!, stages };
}

/**
 * Lift-off as the sensor takes it. Both kinds read the level from the config
 * block as `offsetCalibration + 1`; they differ in what a level means.
 *
 * - `slider`: tenths of a millimetre offset by six (code 1 = 0.7 mm), a
 *   continuous range of which the shared control offers three `stops`.
 * - `millimetres`: the level is the millimetre itself, and the `stops` are the
 *   only heights the model offers.
 */
export type BitmouseLiftOff =
  | { kind: "slider"; min: number; max: number; stops: readonly number[] }
  | { kind: "millimetres"; stops: readonly number[] };

/** The ATK ZERO's lift-off, which every product without its own inherits. */
export const BITMOUSE_DEFAULT_LIFT_OFF: BitmouseLiftOff = { kind: "slider", min: 1, max: 11, stops: [1, 4, 11] };

export interface BitmouseProduct {
  name: string;
  /** Defaults to "ATK" when omitted. */
  brand?: "ATK" | "VXE";
  /** True for a receiver, which relays configuration to the mouse on target 1. */
  receiver: boolean;
  sensor: keyof typeof BITMOUSE_DPI_RANGES;
  /** Wired product whose ATK HUB capability flags also apply over the receiver. */
  catalogProductId?: number;
  maxPollingHz?: number;
  /**
   * Set when the receiver's USB id is shared by several mice. The mouse behind it
   * must answer with one of these cid,mid pairs (each a key of
   * BITMOUSE_MICE_BY_CID_MID) before anything is read; the pair picks the
   * product whose limits apply.
   */
  pairedMice?: readonly string[];
  /** Lift-off model; the ATK ZERO's slider when omitted. */
  liftOff?: BitmouseLiftOff;
  /** Onboard profiles the mouse switches between; none when omitted. */
  profiles?: number;
  /** The driver reads this model and refuses every write until each setting is verified. */
  readOnly?: boolean;
  /** The cid,mid pair the mouse answers with, for confirming the model. */
  cidMid: string;
}

/**
 * VXE R1 NK (PAW3395SE), on its cable (`373b:124c`) and behind the shared NearLink
 * receiver. Traces: captures/vxe-r1-nk; notes: docs/vxe-r1-nk-testing.md.
 */
const VXE_R1_NK = {
  name: "VXE R1 NK",
  brand: "VXE",
  sensor: "PAW3395SE",
  cidMid: "2,8",
  catalogProductId: 0x124c,
  maxPollingHz: 1000,
  liftOff: { kind: "millimetres", stops: [1, 2] },
  profiles: 4,
  readOnly: true,
} as const satisfies Omit<BitmouseProduct, "receiver">;

const A9_PLUS_2_0 = {
  name: "ATK A9 Plus 2.0+",
  sensor: "PAW3950Ultra",
  cidMid: "2,13",
  catalogProductId: 0x1263,
  maxPollingHz: 1000,
} as const;

/**
 * ATK A9 Plus 3.0 NK (PAW3950Ultra), on its cable (`373b:1337`) and behind the
 * shared NearLink NANO receiver (`373b:1216`), where it answers cid,mid 2,34.
 */
const A9_PLUS_3_0 = {
  name: "ATK A9 Plus 3.0 NK",
  sensor: "PAW3950Ultra",
  cidMid: "2,34",
  catalogProductId: 0x1337,
} as const;

/**
 * BITMOUSE wired mice and receivers from ATK HUB (v3-hub.atk.store,
 * static/filter-btqgwI7e.js). Note: 0x12f5 is omitted here because it is
 * claimed by AtkHidClient via ATK_VENDOR_PAGE_PRODUCT_IDS (#408).
 */
export const BITMOUSE_PRODUCTS: ReadonlyMap<number, BitmouseProduct> = new Map<number, BitmouseProduct>([
  [0x1154, { name: "ATK ZERO", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,1", catalogProductId: 0x1154 }],
  [0x1155, { name: "ATK ZERO", receiver: true, sensor: "PAW3950Ultra", cidMid: "1,1", catalogProductId: 0x1154 }],
  [0x11db, { name: "ATK A9 Pro Max 2.0 NK", receiver: false, sensor: "PAW3395Ultra", cidMid: "2,1", catalogProductId: 0x11db }],
  [0x11dc, { name: "NK mouse 8K NANO dongle", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1211, { name: "ATK A9 Ultimate 3.0", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,2", catalogProductId: 0x1211 }],
  [0x1213, { name: "VXE V3 NK", brand: "VXE", receiver: false, sensor: "PAW3311", cidMid: "2,5", catalogProductId: 0x1213 }],
  [0x1214, { name: "VXE V3 PRO NK", brand: "VXE", receiver: false, sensor: "PAW3395SE", cidMid: "2,6", catalogProductId: 0x1214 }],
  [0x1215, { name: "VXE V3 Plus", brand: "VXE", receiver: false, sensor: "PAW3395Ultra", cidMid: "2,7", catalogProductId: 0x1215 }],
  [0x1216, { ...A9_PLUS_2_0, receiver: true, pairedMice: [A9_PLUS_2_0.cidMid, VXE_R1_NK.cidMid, A9_PLUS_3_0.cidMid] }],
  [0x1222, { name: "ATK A9 SE NK", receiver: false, sensor: "PAW3311", cidMid: "2,2", catalogProductId: 0x1222 }],
  [0x1223, { name: "ATK A9 2.0 NK", receiver: false, sensor: "PAW3395SE", cidMid: "2,3", catalogProductId: 0x1223 }],
  [0x1224, { name: "ATK A9 Plus NK", receiver: false, sensor: "PAW3395Ultra", cidMid: "2,4", catalogProductId: 0x1224 }],
  [0x123a, { name: "ATK Ghost Ultimate", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,3", catalogProductId: 0x123a }],
  [0x124c, { ...VXE_R1_NK, receiver: false }],
  [0x124d, { name: "VXE R1 S NK", brand: "VXE", receiver: false, sensor: "PAW3311", cidMid: "2,9", catalogProductId: 0x124d }],
  [0x124f, { name: "Wireless mouse 8k dongle-L0", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1251, { name: "ATK A9 Mini +", receiver: false, sensor: "PAW3955Master", cidMid: "1,4", catalogProductId: 0x1251 }],
  [0x1263, { ...A9_PLUS_2_0, receiver: false }],
  [0x1264, { name: "ATK A9 Pro Max 2.0 NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,14", catalogProductId: 0x1264 }],
  [0x1268, { name: "ATK A9 Mini", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,16", catalogProductId: 0x1268 }],
  [0x127b, { name: "VXE V3 PRO Max", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,15", catalogProductId: 0x127b }],
  [0x1287, { name: "ATK A9 Ultimate +", receiver: false, sensor: "PAW3955Master", cidMid: "1,9", catalogProductId: 0x1287 }],
  [0x1288, { name: "ATK A9 Air +", receiver: false, sensor: "PAW3955Master", cidMid: "1,6", catalogProductId: 0x1288 }],
  [0x128f, { name: "ATK A9 ULTRA MAX 2.0 +", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,7", catalogProductId: 0x128f }],
  [0x1290, { name: "Wireless mouse 8k dongle-M1", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1291, { name: "Wireless mouse 8k NANO dongle-M1", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1299, { name: "ATK X1 SE Nearlink", receiver: false, sensor: "PAW3395SE", cidMid: "2,16", catalogProductId: 0x1299 }],
  [0x129a, { name: "VXE R1 PRO MAX 2.0 NK", brand: "VXE", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,17", catalogProductId: 0x129a }],
  [0x129e, { name: "ATK ZERO +", receiver: false, sensor: "PAW3955Master", cidMid: "1,8", catalogProductId: 0x129e }],
  [0x12a3, { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,18", catalogProductId: 0x12a3 }],
  [0x12af, { name: "Wireless mouse 8k NANO dongle-L", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x12b1, { name: "VXE R2 SE NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,19", catalogProductId: 0x12b1 }],
  [0x12cd, { name: "Wireless mouse 8k NANO dongle-M1", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x12ce, { name: "ATK PHANTOM ULTIMATE", receiver: false, sensor: "PAW3955Master", cidMid: "1,10", catalogProductId: 0x12ce }],
  [0x12d0, { name: "ATK A9 NB ULTRA", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,20", catalogProductId: 0x12d0 }],
  [0x12d1, { name: "Wireless mouse -8K TOWER dongle", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x12d2, { name: "VXE V3 NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,21", catalogProductId: 0x12d2 }],
  [0x12d8, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,11", catalogProductId: 0x12d8 }],
  [0x12d9, { name: "ATK X1 ULTIMATE 2.0+", receiver: false, sensor: "PAW3955Master", cidMid: "1,12", catalogProductId: 0x12d9 }],
  [0x12dc, { name: "VXE R1 SE+", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,22", catalogProductId: 0x12dc }],
  [0x12de, { name: "ATK X1 Ultra Max 2.0 + Tri-Mode", receiver: false, sensor: "PAW3955Master", cidMid: "1,13", catalogProductId: 0x12de }],
  [0x12e1, { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,23", catalogProductId: 0x12e1 }],
  [0x12e3, { name: "ATK U2 Plus NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,25", catalogProductId: 0x12e3 }],
  [0x12ea, { name: "Wireless mouse 8k dongle-G", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x12ec, { name: "ATK X1 Air+", receiver: false, sensor: "PAW3955Master", cidMid: "1,14", catalogProductId: 0x12ec }],
  [0x12f1, { name: "ATK A9 Ultimate +", receiver: false, sensor: "PAW3955Master", cidMid: "1,15", catalogProductId: 0x12f1 }],
  [0x1300, { name: "ATK A9 Plus NK", receiver: false, sensor: "PAW3950DM", cidMid: "2,26", catalogProductId: 0x1300 }],
  [0x1301, { name: "ATK A9 Pro Max 2.0 NK", receiver: false, sensor: "PAW3950DM", cidMid: "2,27", catalogProductId: 0x1301 }],
  [0x1302, { name: "Wireless mouse 8k dongle-O", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1304, { name: "ATK F1 V3 ULTIMATE+", receiver: false, sensor: "PAW3955Master", cidMid: "1,17", catalogProductId: 0x1304 }],
  [0x1305, { name: "ATK A9 3.0 NK", receiver: false, sensor: "CORE26K", cidMid: "2,29", catalogProductId: 0x1305 }],
  [0x1306, { name: "VXE V3 PRO NK", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,30", catalogProductId: 0x1306 }],
  [0x1307, { name: "ATK F1 V3 ULTRA MAX", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,19", catalogProductId: 0x1307 }],
  [0x1308, { name: "ATK F1 V3 ULTIMATE+", receiver: false, sensor: "PAW3955Master", cidMid: "1,18", catalogProductId: 0x1308 }],
  [0x130b, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,20", catalogProductId: 0x130b }],
  [0x130e, { name: "ATK X1 SE NK", receiver: false, sensor: "CORE26K", cidMid: "2,33", catalogProductId: 0x130e }],
  [0x130f, { name: "ATK A9 SE 3.0 NK", receiver: false, sensor: "PAW3315", cidMid: "2,32", catalogProductId: 0x130f }],
  [0x1310, { name: "VXE R1 S NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,31", catalogProductId: 0x1310 }],
  [0x1311, { name: "VXE R1 NK", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,28", catalogProductId: 0x1311 }],
  [0x1312, { name: "ATK PHANTOM ULTIMATE", receiver: false, sensor: "PAW3955Master", cidMid: "1,21", catalogProductId: 0x1312 }],
  [0x1314, { name: "ATK A9 Ultimate", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,22", catalogProductId: 0x1314 }],
  [0x1315, { name: "Wireless mouse 8k NANO dongle-M1", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1324, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,23", catalogProductId: 0x1324 }],
  [0x1325, { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,29", catalogProductId: 0x1325 }],
  [0x1326, { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,25", catalogProductId: 0x1326 }],
  [0x1331, { name: "ATK ZERO + GENGAR EDITION", receiver: false, sensor: "PAW3955Master", cidMid: "1,24", catalogProductId: 0x1331 }],
  [0x1332, { name: "Wireless mouse 8k dongle-G", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1337, { ...A9_PLUS_3_0, receiver: false }],
  [0x1338, { name: "ATK A9 Pro Max 3.0 NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,35", catalogProductId: 0x1338 }],
  [0x133c, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "5,3", catalogProductId: 0x133c }],
  [0x133d, { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,36", catalogProductId: 0x133d }],
  [0x133e, { name: "Wireless mouse 8k NANO dongle-A1", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x133f, { name: "NK mouse NANO dongle", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1343, { name: "ATK A9 Air", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,26", catalogProductId: 0x1343 }],
  [0x1344, { name: "ATK F1 V3 ULTIMATE", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,27", catalogProductId: 0x1344 }],
  [0x1345, { name: "ATK F1 V3 ULTIMATE+", receiver: false, sensor: "PAW3955Master", cidMid: "1,28", catalogProductId: 0x1345 }],
  [0x1346, { name: "Wireless mouse 8k dongle-M2", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1347, { name: "Wireless mouse 8k NANO dongle-M1", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1348, { name: "Wireless mouse 8k NANO dongle-M1", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x134b, { name: "Wireless mouse 8k dongle", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x134c, { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,37", catalogProductId: 0x134c }],
  [0x134d, { name: "ATK A9 SE 3.0 NK", receiver: false, sensor: "PAW3315", cidMid: "2,39", catalogProductId: 0x134d }],
  [0x134e, { name: "ATK A9 3.0 NK", receiver: false, sensor: "CORE26K", cidMid: "2,38", catalogProductId: 0x134e }],
  [0x134f, { name: "ATK A9 Plus 3.0 NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,40", catalogProductId: 0x134f }],
  [0x1350, { name: "ATK A9 Pro Max 3.0 NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,41", catalogProductId: 0x1350 }],
  [0x1357, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,30", catalogProductId: 0x1357 }],
  [0x135a, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,31", catalogProductId: 0x135a }],
  [0x135b, { name: "VXE R1 S NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,44", catalogProductId: 0x135b }],
  [0x135c, { name: "VXE R1 NK", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,43", catalogProductId: 0x135c }],
  [0x135d, { name: "VXE V3 NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,45", catalogProductId: 0x135d }],
  [0x135e, { name: "Mouse", receiver: false, sensor: "CORE26K", cidMid: "2,46", catalogProductId: 0x135e }],
  [0x1366, { name: "VXE V3 Silent NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,48", catalogProductId: 0x1366 }],
  [0x1367, { name: "VXE V3 Pro Silent NK", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,49", catalogProductId: 0x1367 }],
  [0x1368, { name: "VXE R1 SE+", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,42", catalogProductId: 0x1368 }],
  [0x1369, { name: "Mouse", receiver: false, sensor: "CORE26K", cidMid: "2,47", catalogProductId: 0x1369 }],
  [0x1371, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,33", catalogProductId: 0x1371 }],
  [0x1372, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,35", catalogProductId: 0x1372 }],
  [0x1374, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,34", catalogProductId: 0x1374 }],
  [0x1375, { name: "Wireless mouse 8k dongle-O", receiver: true, sensor: "PAW3950Ultra", cidMid: "" }],
  [0x1376, { name: "ATK X1 V3 SE NK", receiver: false, sensor: "CORE26K", cidMid: "2,50", catalogProductId: 0x1376 }],
  [0x137e, { name: "ATK PHANTOM ULTIMATE", receiver: false, sensor: "PAW3955Master", cidMid: "1,36", catalogProductId: 0x137e }],
  [0x1385, { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,38", catalogProductId: 0x1385 }],
] as const);

/** BITMOUSE mice indexed by their unique runtime `cid,mid` pair (for receiver identification). */
export const BITMOUSE_MICE_BY_CID_MID: ReadonlyMap<string, BitmouseProduct> = new Map<string, BitmouseProduct>([
  ["1,1", { name: "ATK ZERO", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,1", catalogProductId: 0x1154 }],
  ["1,2", { name: "ATK A9 Ultimate 3.0", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,2", catalogProductId: 0x1211 }],
  ["1,3", { name: "ATK Ghost Ultimate", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,3", catalogProductId: 0x123a }],
  ["1,4", { name: "ATK A9 Mini +", receiver: false, sensor: "PAW3955Master", cidMid: "1,4", catalogProductId: 0x1251 }],
  ["1,6", { name: "ATK A9 Air +", receiver: false, sensor: "PAW3955Master", cidMid: "1,6", catalogProductId: 0x1288 }],
  ["1,7", { name: "ATK A9 ULTRA MAX 2.0 +", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,7", catalogProductId: 0x128f }],
  ["1,8", { name: "ATK ZERO +", receiver: false, sensor: "PAW3955Master", cidMid: "1,8", catalogProductId: 0x129e }],
  ["1,9", { name: "ATK A9 Ultimate +", receiver: false, sensor: "PAW3955Master", cidMid: "1,9", catalogProductId: 0x1287 }],
  ["1,10", { name: "ATK PHANTOM ULTIMATE", receiver: false, sensor: "PAW3955Master", cidMid: "1,10", catalogProductId: 0x12ce }],
  ["1,11", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,11", catalogProductId: 0x12d8 }],
  ["1,12", { name: "ATK X1 ULTIMATE 2.0+", receiver: false, sensor: "PAW3955Master", cidMid: "1,12", catalogProductId: 0x12d9 }],
  ["1,13", { name: "ATK X1 Ultra Max 2.0 + Tri-Mode", receiver: false, sensor: "PAW3955Master", cidMid: "1,13", catalogProductId: 0x12de }],
  ["1,14", { name: "ATK X1 Air+", receiver: false, sensor: "PAW3955Master", cidMid: "1,14", catalogProductId: 0x12ec }],
  ["1,15", { name: "ATK A9 Ultimate +", receiver: false, sensor: "PAW3955Master", cidMid: "1,15", catalogProductId: 0x12f1 }],
  ["1,16", { name: "ATK A9 Mini", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,16", catalogProductId: 0x1268 }],
  ["1,17", { name: "ATK F1 V3 ULTIMATE+", receiver: false, sensor: "PAW3955Master", cidMid: "1,17", catalogProductId: 0x1304 }],
  ["1,18", { name: "ATK F1 V3 ULTIMATE+", receiver: false, sensor: "PAW3955Master", cidMid: "1,18", catalogProductId: 0x1308 }],
  ["1,19", { name: "ATK F1 V3 ULTRA MAX", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,19", catalogProductId: 0x1307 }],
  ["1,20", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,20", catalogProductId: 0x130b }],
  ["1,21", { name: "ATK PHANTOM ULTIMATE", receiver: false, sensor: "PAW3955Master", cidMid: "1,21", catalogProductId: 0x1312 }],
  ["1,22", { name: "ATK A9 Ultimate", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,22", catalogProductId: 0x1314 }],
  ["1,23", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,23", catalogProductId: 0x1324 }],
  ["1,24", { name: "ATK ZERO + GENGAR EDITION", receiver: false, sensor: "PAW3955Master", cidMid: "1,24", catalogProductId: 0x1331 }],
  ["1,25", { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,25", catalogProductId: 0x1326 }],
  ["1,26", { name: "ATK A9 Air", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,26", catalogProductId: 0x1343 }],
  ["1,27", { name: "ATK F1 V3 ULTIMATE", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,27", catalogProductId: 0x1344 }],
  ["1,28", { name: "ATK F1 V3 ULTIMATE+", receiver: false, sensor: "PAW3955Master", cidMid: "1,28", catalogProductId: 0x1345 }],
  ["1,29", { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "1,29", catalogProductId: 0x1325 }],
  ["1,30", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,30", catalogProductId: 0x1357 }],
  ["1,31", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,31", catalogProductId: 0x135a }],
  ["1,33", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,33", catalogProductId: 0x1371 }],
  ["1,34", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,34", catalogProductId: 0x1374 }],
  ["1,35", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,35", catalogProductId: 0x1372 }],
  ["1,36", { name: "ATK PHANTOM ULTIMATE", receiver: false, sensor: "PAW3955Master", cidMid: "1,36", catalogProductId: 0x137e }],
  ["1,38", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "1,38", catalogProductId: 0x1385 }],
  ["2,1", { name: "ATK A9 Pro Max 2.0 NK", receiver: false, sensor: "PAW3395Ultra", cidMid: "2,1", catalogProductId: 0x11db }],
  ["2,2", { name: "ATK A9 SE NK", receiver: false, sensor: "PAW3311", cidMid: "2,2", catalogProductId: 0x1222 }],
  ["2,3", { name: "ATK A9 2.0 NK", receiver: false, sensor: "PAW3395SE", cidMid: "2,3", catalogProductId: 0x1223 }],
  ["2,4", { name: "ATK A9 Plus NK", receiver: false, sensor: "PAW3395Ultra", cidMid: "2,4", catalogProductId: 0x1224 }],
  ["2,5", { name: "VXE V3 NK", brand: "VXE", receiver: false, sensor: "PAW3311", cidMid: "2,5", catalogProductId: 0x1213 }],
  ["2,6", { name: "VXE V3 PRO NK", brand: "VXE", receiver: false, sensor: "PAW3395SE", cidMid: "2,6", catalogProductId: 0x1214 }],
  ["2,7", { name: "VXE V3 Plus", brand: "VXE", receiver: false, sensor: "PAW3395Ultra", cidMid: "2,7", catalogProductId: 0x1215 }],
  ["2,8", { ...VXE_R1_NK, receiver: false }],
  ["2,9", { name: "VXE R1 S NK", brand: "VXE", receiver: false, sensor: "PAW3311", cidMid: "2,9", catalogProductId: 0x124d }],
  ["2,13", { ...A9_PLUS_2_0, receiver: false }],
  ["2,14", { name: "ATK A9 Pro Max 2.0 NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,14", catalogProductId: 0x1264 }],
  ["2,15", { name: "VXE V3 PRO Max", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,15", catalogProductId: 0x127b }],
  ["2,16", { name: "ATK X1 SE Nearlink", receiver: false, sensor: "PAW3395SE", cidMid: "2,16", catalogProductId: 0x1299 }],
  ["2,17", { name: "VXE R1 PRO MAX 2.0 NK", brand: "VXE", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,17", catalogProductId: 0x129a }],
  ["2,18", { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,18", catalogProductId: 0x12a3 }],
  ["2,19", { name: "VXE R2 SE NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,19", catalogProductId: 0x12b1 }],
  ["2,20", { name: "ATK A9 NB ULTRA", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,20", catalogProductId: 0x12d0 }],
  ["2,21", { name: "VXE V3 NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,21", catalogProductId: 0x12d2 }],
  ["2,22", { name: "VXE R1 SE+", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,22", catalogProductId: 0x12dc }],
  ["2,23", { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,23", catalogProductId: 0x12e1 }],
  ["2,25", { name: "ATK U2 Plus NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,25", catalogProductId: 0x12e3 }],
  ["2,26", { name: "ATK A9 Plus NK", receiver: false, sensor: "PAW3950DM", cidMid: "2,26", catalogProductId: 0x1300 }],
  ["2,27", { name: "ATK A9 Pro Max 2.0 NK", receiver: false, sensor: "PAW3950DM", cidMid: "2,27", catalogProductId: 0x1301 }],
  ["2,28", { name: "VXE R1 NK", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,28", catalogProductId: 0x1311 }],
  ["2,29", { name: "ATK A9 3.0 NK", receiver: false, sensor: "CORE26K", cidMid: "2,29", catalogProductId: 0x1305 }],
  ["2,30", { name: "VXE V3 PRO NK", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,30", catalogProductId: 0x1306 }],
  ["2,31", { name: "VXE R1 S NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,31", catalogProductId: 0x1310 }],
  ["2,32", { name: "ATK A9 SE 3.0 NK", receiver: false, sensor: "PAW3315", cidMid: "2,32", catalogProductId: 0x130f }],
  ["2,33", { name: "ATK X1 SE NK", receiver: false, sensor: "CORE26K", cidMid: "2,33", catalogProductId: 0x130e }],
  ["2,34", { ...A9_PLUS_3_0, receiver: false }],
  ["2,35", { name: "ATK A9 Pro Max 3.0 NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,35", catalogProductId: 0x1338 }],
  ["2,36", { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,36", catalogProductId: 0x133d }],
  ["2,37", { name: "Mouse", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,37", catalogProductId: 0x134c }],
  ["2,38", { name: "ATK A9 3.0 NK", receiver: false, sensor: "CORE26K", cidMid: "2,38", catalogProductId: 0x134e }],
  ["2,39", { name: "ATK A9 SE 3.0 NK", receiver: false, sensor: "PAW3315", cidMid: "2,39", catalogProductId: 0x134d }],
  ["2,40", { name: "ATK A9 Plus 3.0 NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,40", catalogProductId: 0x134f }],
  ["2,41", { name: "ATK A9 Pro Max 3.0 NK", receiver: false, sensor: "PAW3950Ultra", cidMid: "2,41", catalogProductId: 0x1350 }],
  ["2,42", { name: "VXE R1 SE+", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,42", catalogProductId: 0x1368 }],
  ["2,43", { name: "VXE R1 NK", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,43", catalogProductId: 0x135c }],
  ["2,44", { name: "VXE R1 S NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,44", catalogProductId: 0x135b }],
  ["2,45", { name: "VXE V3 NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,45", catalogProductId: 0x135d }],
  ["2,46", { name: "Mouse", receiver: false, sensor: "CORE26K", cidMid: "2,46", catalogProductId: 0x135e }],
  ["2,47", { name: "Mouse", receiver: false, sensor: "CORE26K", cidMid: "2,47", catalogProductId: 0x1369 }],
  ["2,48", { name: "VXE V3 Silent NK", brand: "VXE", receiver: false, sensor: "PAW3315", cidMid: "2,48", catalogProductId: 0x1366 }],
  ["2,49", { name: "VXE V3 Pro Silent NK", brand: "VXE", receiver: false, sensor: "CORE26K", cidMid: "2,49", catalogProductId: 0x1367 }],
  ["2,50", { name: "ATK X1 V3 SE NK", receiver: false, sensor: "CORE26K", cidMid: "2,50", catalogProductId: 0x1376 }],
  ["5,3", { name: "Mouse", receiver: false, sensor: "PAW3955Master", cidMid: "5,3", catalogProductId: 0x133c }],
  ["8,1", { name: "ATK ZERO +", receiver: false, sensor: "PAW3955Master", cidMid: "8,1", catalogProductId: 0x129e }],
] as const);

export function bitmouseProductForCidMid(cidMid: string): BitmouseProduct | undefined {
  return BITMOUSE_MICE_BY_CID_MID.get(cidMid);
}

export const BITMOUSE_PRODUCT_IDS: readonly number[] = [...BITMOUSE_PRODUCTS.keys()];

export interface BitmouseDpiRange {
  min: number;
  max: number;
  /** Ascending step segments: `step` applies up to but not including `until`. */
  segments: ReadonlyArray<{ until: number; step: number }>;
}

/** Sensor DPI ranges, as the vendor configurator states them (v3-hub.atk.store). */
export const BITMOUSE_DPI_RANGES = {
  PAW3955Master: {
    min: 10,
    max: 50000,
    segments: [{ until: 10000, step: 10 }, { until: 40000, step: 50 }, { until: 50001, step: 100 }],
  },
  PAW3950Ultra: {
    min: 10,
    max: 42000,
    segments: [{ until: 10000, step: 10 }, { until: 30000, step: 50 }, { until: 42001, step: 100 }],
  },
  PAW3950DM: {
    min: 50,
    max: 36000,
    segments: [{ until: 36001, step: 50 }],
  },
  PAW3950: {
    min: 50,
    max: 36000,
    segments: [{ until: 36001, step: 50 }],
  },
  PAW3395Ultra: { min: 100, max: 30000, segments: [{ until: 30001, step: 50 }] },
  PAW3395: { min: 100, max: 30000, segments: [{ until: 30001, step: 50 }] },
  CORE26K: {
    min: 50,
    max: 26000,
    segments: [{ until: 10000, step: 50 }, { until: 26001, step: 100 }],
  },
  PAW3395SE: { min: 200, max: 18000, segments: [{ until: 18001, step: 50 }] },
  PAW3315: { min: 200, max: 16000, segments: [{ until: 16001, step: 100 }] },
  PAW3311: { min: 200, max: 15000, segments: [{ until: 15001, step: 100 }] },
} as const satisfies Record<string, BitmouseDpiRange>;

export function bitmouseDpiOptions(range: BitmouseDpiRange): number[] {
  const options: number[] = [];
  let dpi = range.min;
  for (const segment of range.segments) {
    const ceiling = Math.min(segment.until, range.max + 1);
    for (; dpi < ceiling; dpi += segment.step) options.push(dpi);
  }
  if (options[options.length - 1] !== range.max) options.push(range.max);
  return options;
}

/**
 * Whether `dpi` sits on the range's step grid, mirroring the values
 * `bitmouseDpiOptions` generates: each segment steps from the previous
 * segment's `until` (from `min` for the first), so boundary values such
 * as 10000 and 30000 on the PAW3950 Ultra range are on-grid.
 */
export function bitmouseDpiIsOnGrid(range: BitmouseDpiRange, dpi: number): boolean {
  let start = range.min;
  for (const segment of range.segments) {
    if (dpi < segment.until) return (dpi - start) % segment.step === 0;
    start = segment.until;
  }
  const last = range.segments[range.segments.length - 1];
  return last ? (dpi - start) % last.step === 0 : true;
}

/**
 * The stages that actually hold a DPI value.
 *
 * Byte 1 of the block reads 8 on an ATK ZERO carrying only two configured
 * stages, so it is the size of the table rather than a count of enabled
 * entries. Unconfigured slots read 0 DPI (keeping stale colour bytes), so the
 * usable list is the leading run of non-zero stages.
 */
export function bitmouseEnabledStages(block: BitmouseDpiBlock): BitmouseDpiStage[] {
  const limit = Math.min(block.stageCount || block.stages.length, block.stages.length);
  const usable: BitmouseDpiStage[] = [];
  for (let index = 0; index < limit; index += 1) {
    const stage = block.stages[index]!;
    if (stage.x === 0) break;
    usable.push(stage);
  }
  return usable;
}

export interface BitmouseDpiWrite {
  index: number;
  x: number;
  y: number;
  red: number;
  green: number;
  blue: number;
  /**
   * Applies the stage as well as storing it. The vendor sets this exactly when
   * the stage being written is the active one; writing a stage with it clear
   * updates the table without moving the sensor onto that stage.
   */
  enable: boolean;
}

export function bitmouseSetDpiRequest(stage: BitmouseDpiWrite): BitmouseRequest {
  const [paramLen, cmdLen] = BITMOUSE_LENGTHS.setDpi;
  return {
    commandId: BITMOUSE_COMMAND.setDpi,
    paramLen,
    cmdLen,
    payload: [
      stage.index,
      stage.x & 0xff, (stage.x >> 8) & 0xff,
      stage.y & 0xff, (stage.y >> 8) & 0xff,
      stage.blue, stage.green, stage.red,
      0,
      stage.enable ? 1 : 0,
    ],
  };
}

/** Sleep is a little-endian second count in the sensor-sleep command. */
export function bitmouseSetSleepRequest(seconds: number): BitmouseRequest {
  const [paramLen, cmdLen] = BITMOUSE_LENGTHS.setSensorSleepTime;
  return {
    commandId: BITMOUSE_COMMAND.setSensorSleepTime,
    paramLen,
    cmdLen,
    payload: [seconds & 0xff, (seconds >> 8) & 0xff],
  };
}

/** Lift-off and its calibration byte share one command. */
export function bitmouseSetSilentHeightRequest(height: number, offsetCalibration: number): BitmouseRequest {
  const [paramLen, cmdLen] = BITMOUSE_LENGTHS.setSilentHeight;
  return {
    commandId: BITMOUSE_COMMAND.setSilentHeight,
    paramLen,
    cmdLen,
    payload: [height & 0xff, offsetCalibration & 0xff],
  };
}

/** A single-byte flag write: motion sync, ripple control, linear correction. */
export function bitmouseSetFlagRequest(
  commandId: number,
  lengths: readonly [number, number],
  value: number,
): BitmouseRequest {
  return { commandId, paramLen: lengths[0], cmdLen: lengths[1], payload: [value & 0xff] };
}

export interface BitmouseCidMid {
  cid: number;
  mid: number;
}

/** Identifies the model: an ATK ZERO answers cid 1, mid 1. */
export function bitmouseDecodeCidMid(payload: Uint8Array): BitmouseCidMid | null {
  if (payload.length < 6) return null;
  return {
    cid: payload[1]!,
    mid: payload[2]! | (payload[3]! << 8) | (payload[4]! << 16) | (payload[5]! << 24),
  };
}

export function bitmouseDecodeVersion(payload: Uint8Array): string | null {
  if (payload.length < 3) return null;
  return `${payload[0]}.${payload[1]}.${payload[2]}`;
}
