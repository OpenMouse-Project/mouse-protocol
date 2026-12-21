/*
 * AQIRYS Polaris on CompX / Areson's vendor ID 0x25a7:
 * - 0x25a7:0xfa0f — 2.4 GHz wireless receiver ("2.4G Wireless Receiver")
 * - 0x25a7:0xfa0c — wired USB cable ("AQIRYS POLARIS Gaming Mouse")
 *
 * Source: USBPcap captures of the vendor's v3.1 (2022-05-24) software taken
 * over the cable (OpenMouse-Project/openmouse discussion #1501). It is the same
 * CompX OEM tool as the Redragon M719RGB-PRO / M991 / M913, so framing,
 * checksums, commands and the EEPROM map are theirs (`./m719-pro.js`). What
 * differs, and is pinned by `polaris.test.ts` against the captured bytes:
 * - the 0x01 handshake adds 0x07 (not 0x05) to the first response byte;
 * - the DPI stage code is the M913 sensor table (the 16,000 DPI stage reads
 *   back as 0xbd), but the record keeps hiByte 0 up to 16,000 DPI;
 * - the main lighting record at 0x00a0 uses the M719 effect codes (0 neon,
 *   1 breathing, 2 steady, 4 off).
 *
 * The vendor tool's Cfg.ini confirms the rest: `Sensor=0x3335` (PAW3335),
 * `PSD=7,0,0,0` (the handshake key), `PID=0xFA0C`, `PID2=0xFA0B,0xFA0F`,
 * `DM=7` stages, default stages 400/800/1600/3200/8000/10000/16000,
 * `ShowMainEffect=1` and `ShowDpiEffect=0` (one lighting zone), `ShowLOD=1`.
 * This client still handles 5 stages (shared constant of the M719 family).
 *
 * Not captured yet: macros, the meaning of the buttons in slots 5-9, and the
 * lighting effect the vendor tool calls "Streaming" (code probably 3).
 */
import {
  REDRAGON_M719_PRO_CHECKSUM_TARGET,
  REDRAGON_M913_DPI_OPTIONS,
  redragonM913DecodeDpiStage,
  redragonM913EncodeDpiStage,
  redragonM913NearestDpi,
} from "./m719-pro.js";

export const AQIRYS_POLARIS_VENDOR_ID = 0x25a7;
export const AQIRYS_POLARIS_WIRELESS_PRODUCT_ID = 0xfa0f;
export const AQIRYS_POLARIS_WIRED_PRODUCT_ID = 0xfa0c;
/** Second receiver id the vendor tool lists (Cfg.ini `PID2=0xFA0B,0xFA0F`); not seen on hardware. */
export const AQIRYS_POLARIS_WIRELESS_ALT_PRODUCT_ID = 0xfa0b;
export const AQIRYS_POLARIS_PRODUCT_IDS: readonly number[] = [
  AQIRYS_POLARIS_WIRELESS_PRODUCT_ID,
  AQIRYS_POLARIS_WIRELESS_ALT_PRODUCT_ID,
  AQIRYS_POLARIS_WIRED_PRODUCT_ID,
];
/** First byte of the 0x01 handshake key; the Redragon builds of the tool use 0x05. */
export const AQIRYS_POLARIS_HANDSHAKE_KEY = 0x07;
export const AQIRYS_POLARIS_DPI_MIN = 100;
export const AQIRYS_POLARIS_DPI_MAX = 16000;
export const AQIRYS_POLARIS_DPI_OPTIONS: readonly number[] = REDRAGON_M913_DPI_OPTIONS;

export const aqirysPolarisNearestDpi = redragonM913NearestDpi;
export const aqirysPolarisDecodeDpiStage = redragonM913DecodeDpiStage;

/** Encode a DPI into the stage record `[code, code, 0, checksum]`; hiByte is 0 for every code read off the mouse. */
export function aqirysPolarisEncodeDpiStage(dpi: number): Uint8Array {
  const [code = 0] = redragonM913EncodeDpiStage(dpi);
  return new Uint8Array([code, code, 0, (REDRAGON_M719_PRO_CHECKSUM_TARGET - code - code) & 0xff]);
}

/**
 * Buttons whose slot was confirmed by the capture: Forward → Middle click
 * wrote `01 04 00 50` to 0x0070, and the start-up read shows the other
 * mouse-button records in order (`01 01`, `01 02`, `01 04`, `01 08`, `01 10`).
 * Slots 5-9 hold records of types 02-07 whose buttons are not identified.
 */
export const AQIRYS_POLARIS_BUTTONS = [
  { label: "Left (1)", slot: 0, offset: 0x0060 },
  { label: "Right (2)", slot: 1, offset: 0x0064 },
  { label: "Wheel click (3)", slot: 2, offset: 0x0068 },
  { label: "Forward (4)", slot: 4, offset: 0x0070 },
  { label: "Back (5)", slot: 3, offset: 0x006c },
  { label: "DPI up (6)", slot: 10, offset: 0x0088 },
  { label: "DPI down (7)", slot: 11, offset: 0x008c },
] as const;

/** Cfg.ini DM=7. */
export const AQIRYS_POLARIS_MAX_DPI_STAGES = 7;
/** `[v, 0x55-v]`, captured toggling between 1 (1 mm) and 2 (2 mm). */
export const AQIRYS_POLARIS_LOD_ADDRESS = 0x000a;
