export const RAPOO_VT2_WIRED_PRODUCT_ID = 0x4622;
export const RAPOO_VT2_RECEIVER_PRODUCT_ID = 0x1422;
export const RAPOO_VT2_PRODUCT_IDS: ReadonlySet<number> = new Set([
  RAPOO_VT2_WIRED_PRODUCT_ID,
  RAPOO_VT2_RECEIVER_PRODUCT_ID,
]);

export const RAPOO_VT2_NAME = "Rapoo VT2";
export const RAPOO_VT2_USAGE = 0x0002;
export const RAPOO_VT2_OUTPUT_REPORT_ID = 0x06;
export const RAPOO_VT2_INPUT_REPORT_ID = 0x07;
export const RAPOO_VT2_FEATURE_REPORT_ID = 0x08;

export const RAPOO_VT2_ACTIVE_PROFILE = 0x010c;
export const RAPOO_VT2_PROFILE_COUNT = 8;
export const RAPOO_VT2_PROFILE_STRIDE = 0x400;
export const RAPOO_VT2_DPI = { min: 50, max: 26000, step: 50, stages: 7 } as const;

export function decodeRapooVt2Dpi(
  xAndStage: Uint8Array,
  y: Uint8Array,
): { x: number[]; y: number[]; active: number } | null {
  // Seven u16 values, followed by the highest enabled slot and (after one
  // intervening byte) the selected slot. Both indices are zero-based.
  if (xAndStage.length < 17 || y.length < 14) return null;
  const count = xAndStage[14] + 1;
  const active = xAndStage[16];
  if (count > RAPOO_VT2_DPI.stages || active >= count) return null;

  const decodeAxis = (bytes: Uint8Array): number[] => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return Array.from({ length: count }, (_, stage) => view.getUint16(stage * 2, true));
  };
  const xStages = decodeAxis(xAndStage);
  const yStages = decodeAxis(y);
  if ([...xStages, ...yStages].some((dpi) => dpi < RAPOO_VT2_DPI.min || dpi > RAPOO_VT2_DPI.max)) return null;
  return { x: xStages, y: yStages, active };
}

export function encodeRapooVt2Dpi(dpi: number): number[] {
  const { min, max, step } = RAPOO_VT2_DPI;
  if (!Number.isInteger(dpi) || dpi < min || dpi > max || dpi % step !== 0) {
    throw new RangeError(`Unsupported Rapoo VT2 DPI: ${dpi}`);
  }
  return [dpi & 0xff, dpi >> 8];
}

export function rapooVt2FeatureData(report: Uint8Array, length: number): Uint8Array | null {
  if (report[0] === RAPOO_VT2_FEATURE_REPORT_ID) report = report.subarray(1);
  const headerLength = 4;
  if (report[0] !== 1 || report.length < headerLength + length) return null;
  return report.subarray(headerLength, headerLength + length);
}
