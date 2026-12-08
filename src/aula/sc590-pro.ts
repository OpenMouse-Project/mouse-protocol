export const SC590_PRO_VENDOR_ID = 0xb6a4;
export const SC590_PRO_WIRED_ID = 0x4000;
export const SC590_PRO_RECEIVER_ID = 0x4001;
export const SC590_PRO_USAGE_PAGE = 0xff01;
export const SC590_PRO_USAGE = 1;
export const SC590_PRO_REPORT_ID = 6;
export const SC590_PRO_PAYLOAD_BYTES = 40;
export const SC590_PRO_STATUS_BYTES = 3;
export const SC590_PRO_DPI_BLOCK_BYTES = 20;
export const SC590_PRO_COMMAND = {
  readStatus: 0x81,
  readPolling: 0x83,
  readDpi: 0x86,
  writePolling: 0x03,
  writeDpi: 0x06,
} as const;
export const SC590_PRO_POLLING_RATES = [125, 250, 500, 1000] as const;
export const SC590_PRO_POLLING_CODES: readonly number[] = [8, 4, 2, 1];
// Status byte 2 selects the vendor utility's sensor table (DeviceFeature.ini).
export const SC590_PRO_CHIP_3311 = 8;

const HEADER_BYTES = 8;
const DPI_CODES_3311 = [
  0, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 22, 23,
  24, 25, 26, 27, 29, 30, 31, 32, 33, 35, 37, 38, 39, 40, 41, 42, 44, 45, 46, 47,
  48, 50, 51, 52, 53, 54, 56, 57, 58, 59, 60, 62, 63, 64, 65, 66, 68, 69, 70, 71,
  72, 74, 75, 76, 77, 78, 80, 81, 82, 83, 84, 86, 87, 88, 89, 90, 92, 93, 94, 95,
  96, 98, 99, 100, 101, 102, 104, 105, 106, 107, 108, 110, 111, 112, 113, 114, 116, 117, 118, 119,
  120, 122, 123, 124, 125, 126, 128, 129, 130, 131, 132, 134, 135, 136, 137, 138, 140, 141, 142, 143,
];
export const SC590_PRO_DPI_LIMITS = { minDpi: 100, maxDpi: DPI_CODES_3311.length * 100, stepDpi: 100 } as const;
export const SC590_PRO_HIGH_DPI_STAGE = 5;
export const SC590_PRO_HIGH_DPI_LIMITS = { minDpi: 200, maxDpi: 20000, stepDpi: 200 } as const;
export const SC590_PRO_DPI_OPTIONS: readonly number[] = Array.from(
  { length: SC590_PRO_HIGH_DPI_LIMITS.maxDpi / SC590_PRO_DPI_LIMITS.stepDpi },
  (_, index) => (index + 1) * SC590_PRO_DPI_LIMITS.stepDpi,
).filter((dpi) => dpi <= SC590_PRO_DPI_LIMITS.maxDpi || dpi % SC590_PRO_HIGH_DPI_LIMITS.stepDpi === 0);

export function encodeSc590ProReport(opcode: number, sequence: number, length: number, data?: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(length) || length < 0 || length > SC590_PRO_PAYLOAD_BYTES - HEADER_BYTES
    || (data && data.length !== length)) {
    throw new Error("Invalid AULA SC590 Pro feature report length.");
  }
  const payload = new Uint8Array(SC590_PRO_PAYLOAD_BYTES);
  payload.set([0, 0, opcode, sequence, 0, 0, 0, length]);
  if (data) payload.set(data, HEADER_BYTES);
  return payload;
}

export function decodeSc590ProReply(reply: DataView, request: Uint8Array): Uint8Array<ArrayBuffer> {
  const offset = reply.byteLength === SC590_PRO_PAYLOAD_BYTES + 1 && reply.getUint8(0) === SC590_PRO_REPORT_ID ? 1 : 0;
  const header = request.subarray(0, HEADER_BYTES);
  const length = header[7]!;
  if (request.byteLength !== SC590_PRO_PAYLOAD_BYTES || length > SC590_PRO_PAYLOAD_BYTES - HEADER_BYTES
    || reply.byteLength - offset !== SC590_PRO_PAYLOAD_BYTES
    || !header.every((byte, index) => byte === reply.getUint8(offset + index))) {
    throw new Error("Unexpected AULA SC590 Pro feature reply.");
  }
  return new Uint8Array(reply.buffer, reply.byteOffset + offset + HEADER_BYTES, length).slice();
}

export function decodeSc590ProStatus(status: Uint8Array) {
  if (status.length !== SC590_PRO_STATUS_BYTES) throw new Error("Unexpected AULA SC590 Pro status length.");
  const battery = status[1]! & 0x7f;
  return { batteryPercent: battery <= 100 ? battery : null, chip: status[2]! };
}

function dpiLimits(stage: number) {
  // shortcut: only slot 6 has confirmed doubled screen readings; verify other firmware before generalizing.
  return stage === SC590_PRO_HIGH_DPI_STAGE ? SC590_PRO_HIGH_DPI_LIMITS : SC590_PRO_DPI_LIMITS;
}

export function decodeSc590ProDpi(block: Uint8Array) {
  if (block.length !== SC590_PRO_DPI_BLOCK_BYTES) throw new Error("Unexpected AULA SC590 Pro DPI block length.");
  const count = Math.log2(block[0]! + 1);
  const active = block[1]! - 1;
  if (!Number.isInteger(count) || count < 1 || active < 0 || active >= count) {
    throw new Error("Unsupported AULA SC590 Pro DPI stage layout.");
  }
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const stages = Array.from({ length: count }, (_, stage) => {
    const code = view.getUint16(2 + stage * 2, true);
    const { minDpi, maxDpi, stepDpi } = dpiLimits(stage);
    const dpi = (DPI_CODES_3311.indexOf(code) + 1) * stepDpi;
    if (dpi < minDpi || dpi > maxDpi) throw new Error("Unknown AULA SC590 Pro DPI value.");
    return dpi;
  });
  return { active, stages };
}

/** Update the requested stage in a caller-owned block and return its byte range [start, end). */
export function setSc590ProStageDpi(block: Uint8Array, stageIndex: number | "active", dpi: number): readonly [number, number] {
  const { active, stages } = decodeSc590ProDpi(block);
  const stage = stageIndex === "active" ? active : stageIndex;
  const { minDpi, maxDpi, stepDpi } = dpiLimits(stage);
  const code = DPI_CODES_3311[dpi / stepDpi - 1];
  if (!Number.isInteger(stage) || stage < 0 || stage >= stages.length
    || dpi < minDpi || dpi > maxDpi || code === undefined) {
    throw new Error("Invalid AULA SC590 Pro DPI stage or value.");
  }
  const offset = 2 + stage * 2;
  new DataView(block.buffer, block.byteOffset, block.byteLength).setUint16(offset, code, true);
  return [offset, offset + 2];
}

/** Update the active stage index in a caller-owned block and return its byte range [start, end). */
export function setSc590ProActiveDpiStage(block: Uint8Array, stage: number): readonly [number, number] {
  const { stages } = decodeSc590ProDpi(block);
  if (!Number.isInteger(stage) || stage < 0 || stage >= stages.length) {
    throw new Error("Invalid AULA SC590 Pro DPI stage.");
  }
  block[1] = stage + 1;
  return [1, 2];
}
