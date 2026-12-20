/**
 * Darmoshark Nordic (`dms_v2`) mouse protocol codec, decoded from the
 * Darmoshark Launcher WebHID app (`darmoshark.cc`) and verified against live
 * HID captures on a Darmoshark M5 V2 (`0x1915:0x0808`) paired to its 8KPL
 * Receiver (`0x1915:0x0801`).
 *
 * Transport:
 * - Vendor HID collection `0xFF0A`, usage `0x0001` (USB interface 3 on the
 *   8KPL Receiver).
 * - Unnumbered 64-byte input and output reports (`reportId = 0`).
 * - Bit 6 (`0x40`) on byte 0 routes a command through a wireless receiver to
 *   the paired mouse; replies from the mouse echo `byte[0] | 0x40`.
 * - Byte 2 is `0x80 | payloadLength` on requests; byte 3 is the subcommand.
 * - Byte 63 is the checksum `(0xA1 - sum(bytes[0..62])) & 0xFF`.
 */

export const DARMOSHARK_VENDOR_ID = 0x1915;
export const DARMOSHARK_USAGE_PAGE = 0xff0a;
export const DARMOSHARK_USAGE = 0x01;
export const DARMOSHARK_REPORT_ID = 0;
export const DARMOSHARK_PACKET_SIZE = 64;
export const DARMOSHARK_ROUTE_BIT = 0x40;
export const DARMOSHARK_CHECKSUM_SEED = 0xa1;

export const DARMOSHARK_POLLING_RATES = [125, 500, 1000, 2000, 4000, 8000] as const;
export type DarmosharkPollingRate = (typeof DARMOSHARK_POLLING_RATES)[number];

export const DARMOSHARK_DPI_MIN = 50;
export const DARMOSHARK_DPI_STEP = 50;
export const DARMOSHARK_DEFAULT_MAX_DPI = 30_000;
export const DARMOSHARK_DPI_STAGE_COUNT = 5;
export const DARMOSHARK_DEFAULT_DPI_STAGES: readonly [number, number, number, number, number] = [
  400, 800, 1600, 3200, 4800,
];

export const DARMOSHARK_PROFILE_COUNT = 5;
export const DARMOSHARK_ANGLE_MIN = -30;
export const DARMOSHARK_ANGLE_MAX = 30;
export const DARMOSHARK_DEBOUNCE_MAX_MS = 20;
export const DARMOSHARK_SLEEP_MINUTES = [1, 3, 5, 10, 15, 20, 25, 30, 35, 40, 60, 120, 240] as const;
export const DARMOSHARK_SLEEP_MAX_MINUTES = 240;

/**
 * Three-way Esports / Overclocked Gaming Mode choices from Darmoshark Launcher,
 * encoded across sensor bytes 7 (`fullSpeedMode`) and 8 (`maxSpeedMode`):
 * - `"Off"`: `[0, 0]`
 * - `"Esports Mode"`: `[1, 0]`
 * - `"Overclocked Gaming Mode"`: `[0, 1]` (any non-zero `bytes[8]` decodes here)
 */
export const DARMOSHARK_POWER_MODES = [
  "Off",
  "Esports Mode",
  "Overclocked Gaming Mode",
] as const;
export type DarmosharkPowerMode = (typeof DARMOSHARK_POWER_MODES)[number];

export const DARMOSHARK_LOD_BY_LEVEL = {
  Low: 0,
  Medium: 1,
  High: 2,
} as const;
export type DarmosharkLiftOffLevel = keyof typeof DARMOSHARK_LOD_BY_LEVEL;

export interface DarmosharkMouseDefinition {
  productId: number;
  name: string;
  maxDpi: number;
  verified: boolean;
}

export interface DarmosharkReceiverDefinition {
  productId: number;
  name: string;
  verified: boolean;
}

/**
 * Darmoshark `dms_v2` (nRF54L) mouse product IDs on vendor ID `0x1915`, with
 * DPI ceilings from Darmoshark Launcher's per-device `v3.json` configs.
 */
export const DARMOSHARK_MICE: readonly DarmosharkMouseDefinition[] = [
  { productId: 0x0802, name: "Darmoshark M5 Air V2", maxDpi: 30_000, verified: false },
  { productId: 0x0803, name: "Darmoshark M9", maxDpi: 30_000, verified: false },
  { productId: 0x0806, name: "Darmoshark M2 SE", maxDpi: 30_000, verified: false },
  { productId: 0x0807, name: "Darmoshark M3 Ultra", maxDpi: 30_000, verified: false },
  { productId: 0x0808, name: "Darmoshark M5 V2", maxDpi: 30_000, verified: true },
  { productId: 0x0809, name: "Darmoshark M3 Micro V2", maxDpi: 30_000, verified: false },
  { productId: 0x080a, name: "Darmoshark M6", maxDpi: 30_000, verified: false },
  { productId: 0x0811, name: "Darmoshark M4", maxDpi: 30_000, verified: false },
  { productId: 0x0812, name: "Darmoshark M6 Ultra", maxDpi: 40_000, verified: false },
  { productId: 0x0814, name: "Darmoshark AIR28", maxDpi: 40_000, verified: false },
  { productId: 0x0815, name: "Darmoshark M5 V2S", maxDpi: 40_000, verified: false },
  { productId: 0x0816, name: "Darmoshark M9 Pro", maxDpi: 40_000, verified: false },
  { productId: 0x0817, name: "Darmoshark M5 Air V2S", maxDpi: 40_000, verified: false },
  { productId: 0x0818, name: "Darmoshark M3 Micro V2S", maxDpi: 40_000, verified: false },
  { productId: 0x0819, name: "Darmoshark M2 Ultra", maxDpi: 40_000, verified: false },
] as const;

/** Darmoshark 8K wireless receivers on vendor ID `0x1915`, usage page `0xFF0A`. */
export const DARMOSHARK_RECEIVERS: readonly DarmosharkReceiverDefinition[] = [
  { productId: 0x0801, name: "Darmoshark 8KPL Receiver", verified: true },
  { productId: 0x0805, name: "Darmoshark 8K NRF Receiver", verified: false },
] as const;

export const DARMOSHARK_MOUSE_BY_PID: ReadonlyMap<number, DarmosharkMouseDefinition> = new Map(
  DARMOSHARK_MICE.map((mouse) => [mouse.productId, mouse]),
);

export const DARMOSHARK_RECEIVER_BY_PID: ReadonlyMap<number, DarmosharkReceiverDefinition> = new Map(
  DARMOSHARK_RECEIVERS.map((receiver) => [receiver.productId, receiver]),
);

export const DARMOSHARK_PRODUCT_IDS: readonly number[] = [
  ...DARMOSHARK_RECEIVERS.map((receiver) => receiver.productId),
  ...DARMOSHARK_MICE.map((mouse) => mouse.productId),
];

/** Bytes `[0, 2, 3]` for each `dms_v2` command before routing and checksum. */
export const DARMOSHARK_COMMAND = {
  version: [0x00, 0x81, 0x00],
  status: [0x01, 0x81, 0x01],
  switchProfile: [0x02, 0x82, 0x02],
  readButton: [0x03, 0x82, 0x03],
  writeButton: [0x03, 0x85, 0x04],
  readSensor: [0x04, 0x81, 0x01],
  writeSensor: [0x04, 0xbc, 0x02],
  readSystem: [0x04, 0x83, 0x03],
  writeSystem: [0x04, 0x90, 0x04],
  save: [0x0a, 0x81, 0x01],
} as const;

export type DarmosharkCommandHeader = (typeof DARMOSHARK_COMMAND)[keyof typeof DARMOSHARK_COMMAND];

/** Physical button indices from Darmoshark M5 V2's `v3.json` key layout. */
export const DARMOSHARK_BUTTONS = [
  { name: "Left", index: 0 },
  { name: "Right", index: 1 },
  { name: "Middle", index: 2 },
  { name: "Forward", index: 3 },
  { name: "Back", index: 4 },
  { name: "Scroll Up", index: 10 },
  { name: "Scroll Down", index: 11 },
] as const;

export type DarmosharkButtonName = (typeof DARMOSHARK_BUTTONS)[number]["name"];

/** Four-byte button action codes measured on Darmoshark M5 V2 hardware and Launcher. */
export const DARMOSHARK_BUTTON_ACTIONS: ReadonlyArray<
  readonly [string, readonly [number, number, number, number]]
> = [
  ["Left Click", [0x01, 0x00, 0xf0, 0x00]],
  ["Right Click", [0x01, 0x00, 0xf1, 0x00]],
  ["Middle Click", [0x01, 0x00, 0xf2, 0x00]],
  ["Back", [0x01, 0x00, 0xf3, 0x00]],
  ["Forward", [0x01, 0x00, 0xf4, 0x00]],
  ["Scroll Up", [0x01, 0x00, 0xf8, 0x01]],
  ["Scroll Down", [0x01, 0x00, 0xf8, 0xff]],
  ["DPI Loop", [0x07, 0x00, 0x03, 0x00]],
  ["DPI +", [0x07, 0x00, 0x01, 0x00]],
  ["DPI -", [0x07, 0x00, 0x02, 0x00]],
  ["Disabled", [0x00, 0x00, 0x00, 0x00]],
];

const MACRO_ACTION_PREFIX = 0x09;

export interface DarmosharkStatusReply {
  /** True when the mouse is awake/linked (`bytes[4] !== 0`); false on receiver hibernate (`01 00 87 03`). */
  online: boolean;
  /** Number of supported polling rates reported by the device (`1..6`). */
  maxPollingRateCount: number;
  pairedVendorId: number;
  pairedProductId: number;
  /** Normalized battery charge state: `0` discharging, `1` charging, `2` full. */
  chargeState: number;
  batteryPercent: number;
  /** Zero-based onboard profile index (`0..4`). */
  profileIndex: number;
}

export interface DarmosharkVersionReply {
  firmware: string;
  mcu2Firmware: string | null;
  pairedVendorId: number | null;
  pairedProductId: number | null;
}

export interface DarmosharkSensorSettings {
  angleSnapping: boolean;
  rippleControl: boolean;
  motionSync: boolean;
  /** Three-way Esports / Overclocked Gaming Mode decoded from sensor bytes 7 and 8. */
  powerMode: DarmosharkPowerMode;
  /** Pass-through sensor bytes `[9, 10]`: `liftDownEnable`, `glassMode`. */
  reserved: [number, number];
  /** Lift-off distance code: `0` = Low, `1` = Medium, `2` = High. */
  lodCode: number;
  /** Signed sensor angle tuning in degrees (`-30..+30`). */
  angleTuning: number;
  /** Zero-based active DPI stage (`0..4`). */
  activeStage: number;
  /** Number of enabled DPI stages (`1..5`), decoded from the bitmask at byte 14. */
  stageCount: number;
  /** Five `[xDpi, yDpi]` pairs at bytes `15..34`. */
  stages: Array<[number, number]>;
  /** Five 3-byte RGB stage colors at bytes `43..57`, preserved across writes. */
  colors: number[];
}

export interface DarmosharkSystemSettings {
  sleepSeconds: number;
  bleSleepSeconds: number;
  pollingRateHz: DarmosharkPollingRate;
  debounceMs: number;
  /**
   * Pass-through system bytes `10..19` (`quickResponse`, wake flags,
   * `wheelReverse`, button modes, `rfPowerMode`, `bleNum`), preserved verbatim.
   */
  reserved: number[];
}

/** Computes `(0xA1 - sum(bytes[0..62])) & 0xFF` and optionally sets the receiver route bit (`0x40`). */
export function darmosharkFinishPacket(packet: Uint8Array, routeToMouse = false): Uint8Array {
  if (packet.length !== DARMOSHARK_PACKET_SIZE) {
    throw new RangeError(`Darmoshark packet must be ${DARMOSHARK_PACKET_SIZE} bytes.`);
  }
  const result = new Uint8Array(DARMOSHARK_PACKET_SIZE);
  result.set(packet);
  if (routeToMouse) {
    result[0] = (result[0] ?? 0) | DARMOSHARK_ROUTE_BIT;
  }
  let sum = 0;
  for (let index = 0; index < DARMOSHARK_PACKET_SIZE - 1; index += 1) {
    sum += result[index] ?? 0;
  }
  result[DARMOSHARK_PACKET_SIZE - 1] = (DARMOSHARK_CHECKSUM_SEED - (sum & 0xff)) & 0xff;
  return result;
}

/** Validates the trailing `0xA1` checksum of a 64-byte Darmoshark report. */
export function darmosharkVerifyChecksum(packet: Uint8Array): boolean {
  if (packet.length !== DARMOSHARK_PACKET_SIZE) return false;
  let sum = 0;
  for (let index = 0; index < DARMOSHARK_PACKET_SIZE - 1; index += 1) {
    sum += packet[index] ?? 0;
  }
  const expected = (DARMOSHARK_CHECKSUM_SEED - (sum & 0xff)) & 0xff;
  return packet[DARMOSHARK_PACKET_SIZE - 1] === expected;
}

export function darmosharkBuildCommand(
  header: DarmosharkCommandHeader,
  payload: readonly number[] = [],
  routeToMouse = false,
): Uint8Array {
  const packet = new Uint8Array(DARMOSHARK_PACKET_SIZE);
  packet[0] = header[0];
  packet[2] = header[1];
  packet[3] = header[2];
  packet.set(payload, 4);
  return darmosharkFinishPacket(packet, routeToMouse);
}

/**
 * Decodes either an active status reply (`01/41 .. .. 01`) or a receiver
 * hibernate reply (`01 00 87 03 00 ..`), both of which carry the paired
 * `dms_v2` vendor/product IDs at bytes `6..9` and max polling rate at byte `5`.
 */
export function darmosharkDecodeStatus(bytes: Uint8Array): DarmosharkStatusReply {
  if (bytes.length < DARMOSHARK_PACKET_SIZE) {
    throw new RangeError("Darmoshark status reply must be 64 bytes.");
  }
  const family = (bytes[0] ?? 0) & ~DARMOSHARK_ROUTE_BIT;
  const isHibernate = bytes[0] === 0x01 && bytes[2] === 0x87 && bytes[3] === 0x03;
  const isStatus = family === 0x01 && bytes[3] === 0x01;
  if (!isStatus && !isHibernate) {
    throw new Error("Unexpected Darmoshark status reply header.");
  }

  const pairedVendorId = readU16LE(bytes, 6);
  const pairedProductId = readU16LE(bytes, 8);
  const rawMaxRates = bytes[5] ?? DARMOSHARK_POLLING_RATES.length;
  const maxPollingRateCount = clamp(
    rawMaxRates || DARMOSHARK_POLLING_RATES.length,
    1,
    DARMOSHARK_POLLING_RATES.length,
  );
  const online = !isHibernate && Boolean(bytes[4]);
  // Launcher normalizes raw charge state 3 to 0 (discharging).
  const rawCharge = bytes[10] ?? 0;
  const chargeState = rawCharge === 3 ? 0 : rawCharge;
  const batteryPercent = clamp(bytes[11] ?? 0, 0, 100);
  const profileIndex = clamp(bytes[12] ?? 0, 0, DARMOSHARK_PROFILE_COUNT - 1);

  return {
    online,
    maxPollingRateCount,
    pairedVendorId,
    pairedProductId,
    chargeState,
    batteryPercent,
    profileIndex,
  };
}

/** Decodes a firmware version reply (`00/40 .. .. 00`), formatting `vMajor.Minor.Patch`. */
export function darmosharkDecodeVersion(bytes: Uint8Array): DarmosharkVersionReply {
  if (bytes.length < DARMOSHARK_PACKET_SIZE) {
    throw new RangeError("Darmoshark version reply must be 64 bytes.");
  }
  const family = (bytes[0] ?? 0) & ~DARMOSHARK_ROUTE_BIT;
  if (family !== 0x00 || bytes[3] !== 0x00) {
    throw new Error("Unexpected Darmoshark version reply header.");
  }
  const formatBcd = (major: number, minorPatch: number): string =>
    `v${major}.${(minorPatch >> 4) & 0x0f}.${minorPatch & 0x0f}`;
  const firmware = formatBcd(bytes[9] ?? 0, bytes[8] ?? 0);
  const mcu2 = formatBcd(bytes[21] ?? 0, bytes[20] ?? 0);
  const tailVid = readU16LE(bytes, 33);
  const tailPid = readU16LE(bytes, 35);
  return {
    firmware,
    mcu2Firmware: mcu2 === "v0.0.0" ? null : mcu2,
    pairedVendorId: tailVid !== 0 ? tailVid : null,
    pairedProductId: tailPid !== 0 ? tailPid : null,
  };
}

/** Decodes the `dms_v2` sensor and DPI stage block (`04/44 .. .. 01`). */
export function darmosharkDecodeSensor(bytes: Uint8Array): DarmosharkSensorSettings {
  if (bytes.length < DARMOSHARK_PACKET_SIZE) {
    throw new RangeError("Darmoshark sensor reply must be 64 bytes.");
  }
  const family = (bytes[0] ?? 0) & ~DARMOSHARK_ROUTE_BIT;
  if (family !== 0x04 || bytes[3] !== 0x01) {
    throw new Error("Unexpected Darmoshark sensor reply header.");
  }
  const stageCount = clamp(
    countBits(bytes[14] ?? 0) || DARMOSHARK_DPI_STAGE_COUNT,
    1,
    DARMOSHARK_DPI_STAGE_COUNT,
  );
  const rawAngle = bytes[12] ?? 0;
  const angleTuning = rawAngle <= DARMOSHARK_ANGLE_MAX ? rawAngle : rawAngle - 256;
  const fullSpeed = bytes[7] ?? 0;
  const maxSpeed = bytes[8] ?? 0;
  const powerMode: DarmosharkPowerMode =
    maxSpeed !== 0
      ? "Overclocked Gaming Mode"
      : fullSpeed !== 0
        ? "Esports Mode"
        : "Off";
  return {
    angleSnapping: Boolean(bytes[4]),
    rippleControl: Boolean(bytes[5]),
    motionSync: Boolean(bytes[6]),
    powerMode,
    reserved: [bytes[9] ?? 0, bytes[10] ?? 0],
    lodCode: bytes[11] ?? 0,
    angleTuning,
    activeStage: clamp(bytes[13] ?? 0, 0, stageCount - 1),
    stageCount,
    stages: Array.from({ length: DARMOSHARK_DPI_STAGE_COUNT }, (_, stage): [number, number] => [
      readU16LE(bytes, 15 + stage * 4),
      readU16LE(bytes, 17 + stage * 4),
    ]),
    colors: Array.from(bytes.slice(43, 58)),
  };
}

/** Encodes the `dms_v2` sensor and DPI write packet (`04 .. bc 02`). */
export function darmosharkEncodeSensor(
  sensor: DarmosharkSensorSettings,
  routeToMouse = false,
): Uint8Array {
  if (!Number.isInteger(sensor.stageCount) || sensor.stageCount < 1 || sensor.stageCount > DARMOSHARK_DPI_STAGE_COUNT) {
    throw new RangeError(`DPI stage count must be between 1 and ${DARMOSHARK_DPI_STAGE_COUNT}.`);
  }
  if (!Number.isInteger(sensor.activeStage) || sensor.activeStage < 0 || sensor.activeStage >= sensor.stageCount) {
    throw new RangeError(`Active DPI stage must be between 0 and ${sensor.stageCount - 1}.`);
  }
  if (!Number.isInteger(sensor.angleTuning) || sensor.angleTuning < DARMOSHARK_ANGLE_MIN || sensor.angleTuning > DARMOSHARK_ANGLE_MAX) {
    throw new RangeError(`Angle tuning must be between ${DARMOSHARK_ANGLE_MIN} and ${DARMOSHARK_ANGLE_MAX} degrees.`);
  }
  if (!Number.isInteger(sensor.lodCode) || sensor.lodCode < 0 || sensor.lodCode > 2) {
    throw new RangeError("Lift-off distance code must be 0, 1, or 2.");
  }
  if (sensor.stages.length !== DARMOSHARK_DPI_STAGE_COUNT) {
    throw new RangeError(`Darmoshark requires ${DARMOSHARK_DPI_STAGE_COUNT} DPI stage entries.`);
  }

  if (!(DARMOSHARK_POWER_MODES as readonly string[]).includes(sensor.powerMode)) {
    throw new RangeError(`Unsupported Darmoshark power mode: ${sensor.powerMode}.`);
  }

  const packet = new Uint8Array(DARMOSHARK_PACKET_SIZE);
  packet[0] = DARMOSHARK_COMMAND.writeSensor[0];
  packet[2] = DARMOSHARK_COMMAND.writeSensor[1];
  packet[3] = DARMOSHARK_COMMAND.writeSensor[2];
  packet[4] = Number(sensor.angleSnapping);
  packet[5] = Number(sensor.rippleControl);
  packet[6] = Number(sensor.motionSync);
  packet[7] = sensor.powerMode === "Esports Mode" ? 1 : 0;
  packet[8] = sensor.powerMode === "Overclocked Gaming Mode" ? 1 : 0;
  packet[9] = sensor.reserved[0] & 0xff;
  packet[10] = sensor.reserved[1] & 0xff;
  packet[11] = sensor.lodCode & 0xff;
  packet[12] = sensor.angleTuning & 0xff;
  packet[13] = sensor.activeStage & 0xff;
  packet[14] = (1 << sensor.stageCount) - 1;
  sensor.stages.forEach(([x, y], stage) => {
    writeU16LE(packet, 15 + stage * 4, x);
    writeU16LE(packet, 17 + stage * 4, y);
  });
  packet.set(sensor.colors.slice(0, 15), 43);
  return darmosharkFinishPacket(packet, routeToMouse);
}

/**
 * Converts Darmoshark's wire report-rate byte (`0` -> 125 Hz, `2..6` -> 500..8000 Hz)
 * into Hz. Wire code `1` is unused by Launcher and treated as 125 Hz (`index 0`).
 */
export function darmosharkDecodePollingRateByte(rawRate: number): DarmosharkPollingRate {
  const index = rawRate > 1 ? rawRate - 1 : 0;
  const rate = DARMOSHARK_POLLING_RATES[index];
  if (rate === undefined) {
    throw new RangeError(`Unknown Darmoshark polling rate byte: 0x${rawRate.toString(16)}.`);
  }
  return rate;
}

/** Converts a polling rate in Hz (`125..8000`) into Darmoshark's wire byte (`0` or `2..6`). */
export function darmosharkEncodePollingRateByte(rateHz: number): number {
  const index = DARMOSHARK_POLLING_RATES.indexOf(rateHz as DarmosharkPollingRate);
  if (index < 0) {
    throw new RangeError(`Unsupported Darmoshark polling rate: ${rateHz} Hz.`);
  }
  return index > 0 ? index + 1 : 0;
}

/** Decodes the 16-byte `dms_v2` system settings block (`04/44 .. .. 03`). */
export function darmosharkDecodeSystem(bytes: Uint8Array): DarmosharkSystemSettings {
  if (bytes.length < DARMOSHARK_PACKET_SIZE) {
    throw new RangeError("Darmoshark system reply must be 64 bytes.");
  }
  const family = (bytes[0] ?? 0) & ~DARMOSHARK_ROUTE_BIT;
  if (family !== 0x04 || bytes[3] !== 0x03) {
    throw new Error("Unexpected Darmoshark system reply header.");
  }
  return {
    sleepSeconds: readU16LE(bytes, 4),
    bleSleepSeconds: readU16LE(bytes, 6),
    pollingRateHz: darmosharkDecodePollingRateByte(bytes[8] ?? 0),
    debounceMs: bytes[9] ?? 0,
    reserved: Array.from(bytes.slice(10, 20)),
  };
}

/** Encodes the 16-byte `dms_v2` system write packet (`04 .. 90 04`). */
export function darmosharkEncodeSystem(
  system: DarmosharkSystemSettings,
  routeToMouse = false,
): Uint8Array {
  if (!Number.isInteger(system.sleepSeconds) || system.sleepSeconds < 0 || system.sleepSeconds > 0xffff) {
    throw new RangeError("Sleep timeout must be between 0 and 65535 seconds.");
  }
  if (!Number.isInteger(system.bleSleepSeconds) || system.bleSleepSeconds < 0 || system.bleSleepSeconds > 0xffff) {
    throw new RangeError("BLE sleep timeout must be between 0 and 65535 seconds.");
  }
  if (!Number.isInteger(system.debounceMs) || system.debounceMs < 0 || system.debounceMs > 30) {
    throw new RangeError("Debounce time must be between 0 and 30 ms.");
  }

  const packet = new Uint8Array(DARMOSHARK_PACKET_SIZE);
  packet[0] = DARMOSHARK_COMMAND.writeSystem[0];
  packet[2] = DARMOSHARK_COMMAND.writeSystem[1];
  packet[3] = DARMOSHARK_COMMAND.writeSystem[2];
  writeU16LE(packet, 4, system.sleepSeconds);
  writeU16LE(packet, 6, system.bleSleepSeconds);
  packet[8] = darmosharkEncodePollingRateByte(system.pollingRateHz);
  packet[9] = system.debounceMs & 0xff;
  packet.set(system.reserved.slice(0, 10), 10);
  return darmosharkFinishPacket(packet, routeToMouse);
}

/** Encodes a per-button read request (`03 .. 82 03 <buttonIndex>`). */
export function darmosharkEncodeButtonRead(buttonIndex: number, routeToMouse = false): Uint8Array {
  return darmosharkBuildCommand(DARMOSHARK_COMMAND.readButton, [buttonIndex & 0xff], routeToMouse);
}

/** Decodes the 4-byte action code from a per-button read reply (`03/43 .. 86 03 <idx> <b0..b3>`). */
export function darmosharkDecodeButtonReply(
  bytes: Uint8Array,
  expectedIndex?: number,
): [number, number, number, number] {
  if (bytes.length < DARMOSHARK_PACKET_SIZE) {
    throw new RangeError("Darmoshark button reply must be 64 bytes.");
  }
  const family = (bytes[0] ?? 0) & ~DARMOSHARK_ROUTE_BIT;
  if (family !== 0x03 || bytes[3] !== 0x03) {
    throw new Error("Unexpected Darmoshark button reply header.");
  }
  if (expectedIndex !== undefined && bytes[4] !== expectedIndex) {
    throw new Error(`Expected button index ${expectedIndex}, got ${bytes[4]}.`);
  }
  return [bytes[5] ?? 0, bytes[6] ?? 0, bytes[7] ?? 0, bytes[8] ?? 0];
}

/** Encodes a per-button write request (`03 .. 85 04 <buttonIndex> <b0..b3>`). */
export function darmosharkEncodeButtonWrite(
  buttonIndex: number,
  code: readonly [number, number, number, number],
  routeToMouse = false,
): Uint8Array {
  return darmosharkBuildCommand(
    DARMOSHARK_COMMAND.writeButton,
    [buttonIndex & 0xff, code[0], code[1], code[2], code[3]],
    routeToMouse,
  );
}

/** Maps a 4-byte Darmoshark button code to a human-readable label. */
export function darmosharkButtonLabel(code: readonly number[]): string {
  if (code[0] === MACRO_ACTION_PREFIX) return "Macro";
  return (
    DARMOSHARK_BUTTON_ACTIONS.find(([, bytes]) =>
      bytes.every((byte, index) => byte === code[index]),
    )?.[0] ?? "Custom"
  );
}

/** Encodes an onboard profile switch (`02 .. 82 02 <zeroBasedProfile>`). */
export function darmosharkEncodeProfileSwitch(profileIndex: number, routeToMouse = false): Uint8Array {
  if (!Number.isInteger(profileIndex) || profileIndex < 0 || profileIndex >= DARMOSHARK_PROFILE_COUNT) {
    throw new RangeError(`Profile index must be between 0 and ${DARMOSHARK_PROFILE_COUNT - 1}.`);
  }
  return darmosharkBuildCommand(DARMOSHARK_COMMAND.switchProfile, [profileIndex], routeToMouse);
}

/** Encodes the flash save command (`0a .. 81 01`) sent after every configuration write. */
export function darmosharkEncodeSave(routeToMouse = false): Uint8Array {
  return darmosharkBuildCommand(DARMOSHARK_COMMAND.save, [], routeToMouse);
}

function countBits(value: number): number {
  let count = 0;
  for (let rest = value & 0xff; rest > 0; rest >>= 1) {
    count += rest & 1;
  }
  return count;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function writeU16LE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >> 8) & 0xff;
}
