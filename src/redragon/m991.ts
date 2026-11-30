/*
 * Redragon M991 (ENLIGHTMENT) on CompX / Areson's vendor ID 0x25a7:
 * - 0x25a7:0xfa07 — 2.4 GHz wireless receiver ("Compx 2.4G Wireless Receiver")
 * - 0x25a7:0xfa08 — wired USB cable
 *
 * Source: Redragon's `Redragon_M991_Setup_v3.1_20210916.exe`. Its `OemDrv.exe`
 * is the same CompX OEM tool as the M719RGB-PRO's (v3.1), and its `Cfg.ini`
 * differs only in model data: `Sensor=0x3370`, `PID=0xFA08`, `PID2=0xFA07`,
 * stages 1000/2000/4000/8000/19000, and a ninth button (`K9_1`, slot 9).
 * Framing, checksums, commands and the EEPROM layout are the M719RGB-PRO's
 * (`./m719-pro.js`); only the DPI code and the button list change. A read-only
 * hidraw dump of a receiver unit matches that layout (docs/redragon-m991-testing.md).
 *
 * PAW3370 stage code, from the table OemDrv.exe builds for sensor 0x3370
 * (`0x439dbf`) and its inverse (`0x43a032`):
 * - 50..10,000 DPI in 50-DPI steps: code = dpi / 50 - 1, hiByte 0
 * - 10,100..19,000 DPI in 100-DPI steps: code = dpi / 100 - 1, hiByte 1
 * The stage record stays `[xCode, yCode, hiByte, checksum]`. The minimum here
 * is the manual's 100 DPI.
 */

import { REDRAGON_M719_PRO_CHECKSUM_TARGET } from "./m719-pro.js";

export interface RedragonM991Product {
  name: string;
  productId: number;
  connection: "Wired" | "Wireless";
  sensor: "PAW3370";
  maxDpi: number;
  maxPollingRate: number;
  dpiSteps: number;
  buttons: number;
  /** True only after the exact PID and path were exercised on hardware. */
  verified: boolean;
}

export const REDRAGON_M991_VENDOR_ID = 0x25a7;
export const REDRAGON_M991_WIRELESS_PRODUCT_ID = 0xfa07;
export const REDRAGON_M991_WIRED_PRODUCT_ID = 0xfa08;

export const REDRAGON_M991_DPI_MIN = 100;
export const REDRAGON_M991_DPI_MAX = 19000;
export const REDRAGON_M991_DPI_STEP = 50;
/** Highest DPI coded in 50-DPI steps; above it the record sets hiByte. */
const LOW_RANGE_MAX = 10000;

const product = (productId: number, connection: "Wired" | "Wireless"): RedragonM991Product => ({
  name: "M991",
  productId,
  connection,
  sensor: "PAW3370",
  maxDpi: REDRAGON_M991_DPI_MAX,
  maxPollingRate: 1000,
  dpiSteps: 5,
  buttons: 9,
  verified: false,
});

export const REDRAGON_M991_PRODUCTS: ReadonlyMap<number, RedragonM991Product> = new Map([
  [REDRAGON_M991_WIRELESS_PRODUCT_ID, product(REDRAGON_M991_WIRELESS_PRODUCT_ID, "Wireless")],
  [REDRAGON_M991_WIRED_PRODUCT_ID, product(REDRAGON_M991_WIRED_PRODUCT_ID, "Wired")],
]);

export const REDRAGON_M991_PRODUCT_IDS: readonly number[] = [...REDRAGON_M991_PRODUCTS.keys()];

/** Every DPI the PAW3370 stage code can hold from 100 up: 100..10,000 by 50, then 10,100..19,000 by 100. */
export const REDRAGON_M991_DPI_OPTIONS: readonly number[] = [
  ...Array.from({ length: 199 }, (_, i) => REDRAGON_M991_DPI_MIN + i * 50),
  ...Array.from({ length: 90 }, (_, i) => LOW_RANGE_MAX + 100 + i * 100),
];

/** Snap a DPI to the nearest value the PAW3370 stage code can hold. */
export function redragonM991NearestDpi(dpi: number): number {
  const clamped = Math.max(REDRAGON_M991_DPI_MIN, Math.min(REDRAGON_M991_DPI_MAX, Math.round(dpi)));
  return clamped <= LOW_RANGE_MAX ? Math.round(clamped / 50) * 50 : Math.round(clamped / 100) * 100;
}

/** Encode a DPI into the 4-byte stage record `[xCode, yCode, hiByte, checksum]`. */
export function redragonM991EncodeDpiStage(dpi: number): Uint8Array {
  if (!Number.isFinite(dpi) || dpi < REDRAGON_M991_DPI_MIN || dpi > REDRAGON_M991_DPI_MAX) {
    throw new RangeError(
      `Redragon M991 DPI must be between ${REDRAGON_M991_DPI_MIN} and ${REDRAGON_M991_DPI_MAX}, got ${dpi}.`,
    );
  }
  const snapped = redragonM991NearestDpi(dpi);
  const hiByte = snapped > LOW_RANGE_MAX ? 0x01 : 0x00;
  const code = snapped / (hiByte ? 100 : 50) - 1;
  const chk = (REDRAGON_M719_PRO_CHECKSUM_TARGET - ((code + code + hiByte) & 0xff)) & 0xff;
  return new Uint8Array([code, code, hiByte, chk]);
}

/** Decode a 4-byte PAW3370 stage record; X is the stage value, as on the M719RGB-PRO. */
export function redragonM991DecodeDpiStage(bytes: ArrayLike<number>): number {
  const code = bytes[0] ?? 0x13;
  return (code + 1) * ((bytes[2] ?? 0) !== 0 ? 100 : 50);
}

/**
 * Physical buttons and their 4-byte slots in the matrix at `0x0060`, from the
 * `Cfg.ini` `K<n>_1` last field (slot + 1) and the manual's button list.
 * Slot 6 (`0x0078`) is the bottom user-mode button, left unmapped as on the
 * M719RGB-PRO.
 */
export const REDRAGON_M991_BUTTONS = [
  { label: "Left (1)", slot: 0, offset: 0x0060 },
  { label: "Right (2)", slot: 1, offset: 0x0064 },
  { label: "Wheel click (3)", slot: 2, offset: 0x0068 },
  { label: "Forward (4)", slot: 4, offset: 0x0070 },
  { label: "Back (5)", slot: 3, offset: 0x006c },
  { label: "Fire (6)", slot: 8, offset: 0x0080 },
  { label: "DPI up (7)", slot: 10, offset: 0x0088 },
  { label: "DPI down (8)", slot: 11, offset: 0x008c },
  { label: "Polling rate (9)", slot: 9, offset: 0x0084 },
] as const;
