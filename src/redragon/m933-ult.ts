import type { LamzuAtlantisProduct } from "../lamzu/atlantis.js";

/**
 * Redragon M933-ULT (CompX report-8 protocol on shared vendor ID 0x3554).
 *
 * Confirmed against the vendor Config.ini and live hardware reads/writes over
 * the 8K wireless receiver (`3554:fb35`):
 * - CID: 23 (0x17), MID: 47 (0x2f)
 * - Wireless 8K receiver: `3554:fb35` (verified)
 * - Wired cable: `3554:fb36` (verified)
 * - Sensor: OM76 (10–10,000 step 10, 10,100–30,000 step 100, 30,200–45,000 step 200)
 */
export const REDRAGON_COMPX_VENDOR_ID = 0x3554;
export const REDRAGON_M933_ULT_WIRELESS_PID = 0xfb35;
export const REDRAGON_M933_ULT_WIRED_PID = 0xfb36;
export const REDRAGON_COMPX_CID = 0x17;
export const REDRAGON_M933_ULT_MID = 0x2f;

const RATES_WIRED = [125, 250, 500, 1000] as const;
const RATES_8K = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

export const REDRAGON_COMPX_PRODUCTS: ReadonlyMap<number, LamzuAtlantisProduct> = new Map([
  [REDRAGON_M933_ULT_WIRELESS_PID, {
    model: "M933-ULT",
    brand: "Redragon",
    wireless: true,
    pollingRates: RATES_8K,
    rateFamily: "pulsar",
    dpiLayout: "om76",
    verified: true,
    minDpi: 10,
    maxDpi: 45000,
    dpiStep: 10,
    maxDpiStages: 5,
    supportsLiftOffDistance: true,
    liftOffStopCodes: { Low: 1, Medium: 2 },
    supportsAngleTuning: false,
    supportsFactoryReset: false,
  }],
  [REDRAGON_M933_ULT_WIRED_PID, {
    model: "M933-ULT",
    brand: "Redragon",
    wireless: false,
    pollingRates: RATES_WIRED,
    rateFamily: "pulsar",
    dpiLayout: "om76",
    verified: true,
    minDpi: 10,
    maxDpi: 45000,
    dpiStep: 10,
    maxDpiStages: 5,
    supportsLiftOffDistance: true,
    liftOffStopCodes: { Low: 1, Medium: 2 },
    supportsAngleTuning: false,
    supportsFactoryReset: false,
  }],
]);

export const REDRAGON_COMPX_PRODUCT_IDS: ReadonlySet<number> = new Set(REDRAGON_COMPX_PRODUCTS.keys());

export function redragonCompxProduct(vendorId: number, productId: number): LamzuAtlantisProduct | undefined {
  if (vendorId !== REDRAGON_COMPX_VENDOR_ID) return undefined;
  return REDRAGON_COMPX_PRODUCTS.get(productId);
}
