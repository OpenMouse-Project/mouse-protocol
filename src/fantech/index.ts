export interface FantechProduct {
  model: string;
  wireless: boolean;
  pollingRates: readonly number[];
  maxDpi?: number;
}

const RATES_4K = [125, 250, 500, 1000, 2000, 4000] as const;
const RATES_8K = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

export const FANTECH_VENDOR_ID = 0x3151;
/** CompX ODM vendor id shared by Fantech's Helios II Pro (XD3V3 4K). */
export const FANTECH_COMPX_VENDOR_ID = 0x3554;

export const FANTECH_PRODUCTS: ReadonlyMap<number, FantechProduct> = new Map([
  [0x503d, {
    model: "WG14P Yari Pro Wireless 8K Gaming Mouse",
    wireless: true,
    pollingRates: RATES_8K,
    maxDpi: 42000,
  }],
]);

export const FANTECH_COMPX_PRODUCTS: ReadonlyMap<number, FantechProduct> = new Map([
  [0xf521, {
    model: "Helios II Pro",
    wireless: true,
    pollingRates: RATES_4K,
    maxDpi: 26000,
  }],
]);

export const FANTECH_COMPX_PRODUCT_IDS: ReadonlySet<number> = new Set(FANTECH_COMPX_PRODUCTS.keys());
