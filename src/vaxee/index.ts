/** VAXEE Control Center v3.6 feature-report protocol (report ID 0x0e). */
export const VAXEE_VENDOR_ID = 0x3057;
export const VAXEE_USAGE_PAGE = 0xff05;
export const VAXEE_USAGE = 0x01;
export const VAXEE_REPORT_ID = 0x0e;
export const VAXEE_REPORT_SIZE = 63;

/** Four DPI stages, each 100–26,000 in 50-DPI steps. */
export const VAXEE_DPI_STAGE_COUNT = 4;
export const VAXEE_DPI_MIN = 100;
export const VAXEE_DPI_MAX = 26000;
export const VAXEE_DPI_STEP = 50;

/** USB product IDs advertised by the official VAXEE Control Center. */
export const VAXEE_PRODUCT_IDS = [
  0x1001, 0x1002, 0x1003, 0x1004, 0x1005, 0x1006, 0x1007, 0x1008,
  0x1009, 0x1010, 0x1011, 0x1012, 0x1013, 0x0005, 0x2001, 0x1014,
  0x2002, 0x1015,
] as const;

export const VAXEE_MOUSE_NAMES: Readonly<Record<number, string>> = {
  0x1003: "XE Wireless", 0x1004: "NP-01S Wireless", 0x1005: "AX Wireless",
  0x1006: "NP-01 Wireless", 0x1007: "XE-S Wireless", 0x1008: "XE-S-L Wireless",
  0x1009: "VAXEE x Ninjutso Sora", 0x1010: "E1 Wireless",
  0x1011: "NP-01S V2 Wireless", 0x1012: "XE V2 Wireless",
  0x1013: "NP-01S Ergo Wireless", 0x1014: "NP-01S V3 Wireless",
  0x1015: "NP-01 Ergo Wireless",
};

export const VAXEE_RECEIVER_IDS = new Set<number>([0x0005, 0x1001, 0x1002, 0x2001, 0x2002]);

export const VAXEE_COMMAND = {
  firmware: 0x01, dpiStage: 0x02, dpiEnabled: 0x03, dpiValue: 0x04,
  debounce: 0x05, polling: 0x07, tracking: 0x08, lod: 0x09,
  mousePid: 0x0a, battery: 0x0b, charging: 0x10,
  trajectory: 0x13, profile: 0x14,
} as const;

export function vaxeeRequest(command: number, length: number, values: readonly number[] = [], write = false): Uint8Array {
  if (!Number.isInteger(command) || command < 1 || command > 255) throw new RangeError("Invalid VAXEE command.");
  if (!Number.isInteger(length) || length < 0 || length > VAXEE_REPORT_SIZE - 4 || values.length > length) {
    throw new RangeError("Invalid VAXEE payload length.");
  }
  const bytes = new Uint8Array(VAXEE_REPORT_SIZE);
  bytes.set([0xa5, command, write ? 2 : 1, length]);
  values.forEach((value, index) => {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new RangeError("Invalid VAXEE payload byte.");
    bytes[4 + index] = value;
  });
  return bytes;
}

function vaxeeBytes(source: DataView | Uint8Array): Uint8Array {
  return source instanceof Uint8Array
    ? source
    : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
}

/**
 * WebHID on Windows returns the report ID as the first byte of a feature
 * report. Other platforms may omit it, so both layouts are accepted.
 */
function vaxeeReplyOffset(bytes: Uint8Array): number {
  return bytes[0] === VAXEE_REPORT_ID ? 1 : 0;
}

/**
 * Validates a VAXEE feature-report reply.
 *
 * Read replies carry `A5 <command> 01 <length> <data...>`.
 * Write acknowledgements carry `A5 <command> 03 01 01 ...`; the written
 * value is verified with a separate read-back.
 */
export function vaxeeReply(source: DataView | Uint8Array, command: number, minimumDataLength: number): Uint8Array {
  const bytes = vaxeeBytes(source);
  const offset = vaxeeReplyOffset(bytes);
  if (bytes[offset] !== 0xa5 || bytes[offset + 1] !== command) {
    throw new Error(`Invalid VAXEE reply for command 0x${command.toString(16)}.`);
  }
  const type = bytes[offset + 2];
  if (type === 0x01) {
    const length = bytes[offset + 3] ?? 0;
    if (length < minimumDataLength || bytes.length < offset + 4 + length) {
      throw new Error("Truncated VAXEE reply payload.");
    }
  } else if (type === 0x03) {
    if (bytes.length < offset + 5) throw new Error("Truncated VAXEE reply payload.");
  } else {
    throw new Error(`Invalid VAXEE reply for command 0x${command.toString(16)}.`);
  }
  return bytes;
}

/** Returns the payload of a read reply, excluding the report ID and envelope. */
export function vaxeeReplyData(source: DataView | Uint8Array, command: number, minimumDataLength: number): Uint8Array {
  const bytes = vaxeeReply(source, command, minimumDataLength);
  const offset = vaxeeReplyOffset(bytes);
  if (bytes[offset + 2] !== 0x01) {
    throw new Error(`VAXEE command 0x${command.toString(16)} did not return a read reply.`);
  }
  const length = bytes[offset + 3]!;
  return bytes.subarray(offset + 4, offset + 4 + length);
}

export function vaxeeDpi(reply: Uint8Array): number {
  const data = vaxeeReplyData(reply, VAXEE_COMMAND.dpiValue, 3);
  return data[1]! | (data[2]! << 8);
}

export function vaxeePollingRate(code: number): number {
  const rates = [0, 500, 1000, 2000, 4000, 8000];
  const rate = rates[code];
  if (!rate) throw new RangeError(`Unsupported VAXEE polling code ${code}.`);
  return rate;
}

export function vaxeePollingCode(rate: number): number {
  const codes: Readonly<Record<number, number>> = { 500: 1, 1000: 2, 2000: 3, 4000: 4, 8000: 5 };
  const code = codes[rate];
  if (!code) throw new RangeError(`Unsupported VAXEE polling rate ${rate}.`);
  return code;
}
