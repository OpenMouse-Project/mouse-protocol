import type { LamzuAtlantisProduct } from "../lamzu/atlantis.js";
import { SCYROX_3950_LIFT_OFF_STOP_CODES } from "../scyrox/index.js";

/**
 * Zaopin's CompX generation — vendor id 0x3554 and the report-8 flash
 * protocol this package already implements for the Lamzu Atlantis
 * generation and Scyrox. Like Scyrox, this module adds only the product
 * catalog and the device identity; transport, flash layout and field sealing
 * are inherited. Rate bytes follow CompX's own table (`rateFamily: "pulsar"`),
 * and the DPI stages sit in the legacy fields at flash 12, 50 DPI per step.
 *
 * Evidence: hrtz by AzaeK (AGPL-3.0), hardware-tested on a Z1 PRO MAX (MID 4)
 * and a Z2 (MID 11) — https://github.com/azaek/hrtz/blob/main/docs/PROTOCOL.md
 * and its src-tauri/src/mice/compx/models.rs, which carry the handshake
 * layout, the MID and device-type tables and the per-sensor limits used here.
 *
 * Verified on hardware: a Z1 PRO (MID 1, firmware v1.09) on receiver 0xf524
 * and on its cable (0xf526) — full read, and polling, DPI stage, debounce,
 * motion sync, angle snapping, ripple and lift-off writes read back
 * (docs/zaopin-testing.md). 0xf527 (8K receiver) and the PAW3950 models are
 * untested and stay `verified: false`. Left out on purpose: sleep (Zaopin keeps it at flash 0xBB
 * in seconds, not the Atlantis 0xAD in 10 s units), flash 0xB9 (an LP/HP/
 * Corded sensor-mode enum, not the boolean hyper mode), flash 0xB5/0xB7 (a
 * peak-performance timeout on Zaopin, semantics unverified), and the Z11
 * (MID 9, PAW3311 DPI table).
 */
export const ZAOPIN_VENDOR_ID = 0x3554;

/** Every Zaopin answers the handshake with CID 7; the model is the MID. */
export const ZAOPIN_CID = 7;

/** Opaque key bytes for the handshake; fixed (as on Scyrox) so traces reproduce. */
export const ZAOPIN_HANDSHAKE_KEY: readonly number[] = [0x4f, 0x4d, 0x53, 0x01];

/** Command 0x01's payload: four opaque key bytes, then four zero bytes. */
export function zaopinEncodeHandshake(key: readonly number[] = [0, 0, 0, 0]): number[] {
  return [...key.slice(0, 4).map((value) => value & 0xff), 0, 0, 0, 0];
}

export interface ZaopinIdentity {
  cid: number;
  mid: number;
  /** Connection type, see zaopinMaxPollingHz. */
  type: number;
}

/**
 * CID, MID and type from the handshake reply's payload offsets 4-6. A
 * receiver with no mouse awake answers CID 0 and MID 0, which this still
 * returns; the caller decides that is not an identity yet.
 */
export function zaopinDecodeHandshake(payload: Uint8Array): ZaopinIdentity | null {
  if (payload.length < 7) return null;
  return { cid: payload[4]!, mid: payload[5]!, type: payload[6]! };
}

export interface ZaopinModel {
  model: string;
  sensor: "PAW3395" | "PAW3950";
  maxDpi: number;
}

const PAW3395 = { sensor: "PAW3395", maxDpi: 26000 } as const;
const PAW3950 = { sensor: "PAW3950", maxDpi: 30000 } as const;

/** MIDs from the vendor app's list (hrtz models.rs); MID 9 (Z11) is out of scope. */
const MODELS: ReadonlyMap<number, ZaopinModel> = new Map([
  // The vendor app spells it "ZI PRO".
  [1, { model: "Z1 PRO", ...PAW3395 }],
  [2, { model: "Z2", ...PAW3395 }],
  [11, { model: "Z2", ...PAW3395 }],
  [3, { model: "Z2 mini", ...PAW3395 }],
  [4, { model: "Z1 PRO MAX", ...PAW3950 }],
  [5, { model: "Z2 MAX", ...PAW3950 }],
  [6, { model: "Z2 mini MAX", ...PAW3950 }],
]);

export function zaopinModelForMid(mid: number): ZaopinModel | undefined {
  return MODELS.get(mid);
}

/** The PAW3950's heights: code 3 = 0.7 mm, 1 = 1 mm, 2 = 2 mm, as on Scyrox. */
export const ZAOPIN_3950_LIFT_OFF_STOP_CODES = SCYROX_3950_LIFT_OFF_STOP_CODES;

const MAX_POLLING_HZ: readonly number[] = [1000, 4000, 1000, 8000, 2000, 8000];

/**
 * The polling ceiling the handshake's type names: 0 wireless 1K, 1 wireless
 * 4K, 2 wired 1K, 3 wired 8K, 4 wireless 2K, 5 wireless 8K.
 */
export function zaopinMaxPollingHz(type: number): number | undefined {
  return MAX_POLLING_HZ[type];
}

/** Every rate the CompX table encodes, up to 8,000 Hz. */
export const ZAOPIN_POLLING_RATES: readonly number[] = [125, 250, 500, 1000, 2000, 4000, 8000];

/** Product ids only Zaopin uses; 0xF50F/0xF50D are shared with Lamzu's Atlantis. */
export const ZAOPIN_PRODUCT_IDS: readonly number[] = [0xf524, 0xf526, 0xf527];

export type ZaopinProduct = LamzuAtlantisProduct;

/**
 * What every Zaopin on these ids shares before the handshake names it. Lift-off
 * stays off until the sensor is known: codes 1 and 2 are Lamzu's two stops on
 * the PAW3395, but the PAW3950 adds code 3 (0.7 mm) as its lowest.
 */
const SHARED = {
  brand: "Zaopin",
  model: "mouse",
  pollingRates: [125, 250, 500, 1000],
  rateFamily: "pulsar",
  dpiLayout: "legacy",
  verified: false,
  minDpi: 50,
  maxDpi: 26000,
  dpiStep: 50,
  maxDpiStages: 8,
  maxDebounceMs: 20,
  supportsLiftOffDistance: false,
  supportsSleepTimeout: false,
  supportsHyperMode: false,
  supportsPerformanceMode: false,
} as const satisfies Omit<ZaopinProduct, "wireless">;

export const ZAOPIN_PRODUCTS: ReadonlyMap<number, ZaopinProduct> = new Map([
  // Both verified with a Z1 PRO, see docs/zaopin-testing.md.
  [0xf526, { ...SHARED, wireless: false, verified: true }],
  [0xf524, { ...SHARED, wireless: true, verified: true }],
  // The 8K dongle (CH32V305), per hrtz.
  [0xf527, { ...SHARED, wireless: true }],
]);

export function zaopinProduct(vendorId: number, productId: number): ZaopinProduct | undefined {
  if (vendorId !== ZAOPIN_VENDOR_ID) return undefined;
  return ZAOPIN_PRODUCTS.get(productId);
}
