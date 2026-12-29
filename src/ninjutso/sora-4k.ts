import type { LamzuAtlantisProduct } from "../lamzu/atlantis.js";

/**
 * Original Ninjutso Sora 4K (CompX report-8 flash protocol on shared VID 0x3554).
 *
 * Unlike the original 2022 1K Sora (`0x248a`, XCTECH feature-report protocol in
 * `../kmart/index.ts`) and the Sora V2/V3/TEN (`0x1915` / `0x093a`, NinjaForce
 * protocol in `./index.ts`), the original Sora 4K runs Nordic nRF52840 + CompX
 * report-8 firmware on usage page 0xff02, usage 0x02.
 *
 * Confirmed on hardware (firmware v1.20, Windows Win32 HID):
 * - Wired USB-C: `0x3554:0xf51a` (manufacturer `"compx"`, product `"Ninjutso Sora 4K"`,
 *   bcdDevice `0x0120`, handshake CID `0x11` / MID `0x01` / type `0x02`)
 * - 4K wireless dongle: `0x3554:0xf51b` (manufacturer `"Compx"`, product `"Ninjutso Sora 4K"`,
 *   bcdDevice `0x0121`, handshake CID `0x11` / MID `0x01` / type `0x01`)
 * - Sensor: PAW3395 (50–26,000 DPI in 50 DPI steps, legacy 4-byte sealed flash records)
 * - Polling rates: CompX `"pulsar"` encoding (`0x08`=125, `0x04`=250, `0x02`=500,
 *   `0x01`=1000, `0x10`=2000, `0x20`=4000 Hz)
 * - Flash layout matches `LAMZU_ATLANTIS_FLASH` byte-for-byte with valid `0x55`
 *   field seals; addresses 189+ are erased (`0xff`), so angle tuning is absent.
 *
 * See `docs/ninjutso-sora-4k-testing.md` for full read captures.
 */
export const NINJUTSO_SORA_4K_VENDOR_ID = 0x3554;
export const NINJUTSO_SORA_4K_WIRED_PID = 0xf51a;
export const NINJUTSO_SORA_4K_WIRELESS_PID = 0xf51b;
export const NINJUTSO_SORA_4K_CID = 0x11;
export const NINJUTSO_SORA_4K_MID = 0x01;

const SORA_4K_RATES_WIRED = [125, 250, 500, 1000] as const;
const SORA_4K_RATES_WIRELESS = [125, 250, 500, 1000, 2000, 4000] as const;

const SORA_4K_SHARED = {
  model: "Sora 4K",
  brand: "Ninjutso",
  rateFamily: "pulsar",
  dpiLayout: "legacy",
  verified: true,
  minDpi: 50,
  maxDpi: 26000,
  dpiStep: 50,
  maxDpiStages: 8,
  // Command 0x0e answered 0 (Profile 1), but onboard profile count and
  // command 0x0f profile switching have not been verified on hardware.
  profileCount: 0,
  supportsLiftOffDistance: true,
  liftOffStopCodes: { Low: 1, Medium: 2 },
  supportsSleepTimeout: true,
  supportsMotionSync: true,
  supportsAngleSnapping: true,
  supportsRippleControl: true,
  supportsPerformanceMode: true,
  // Flash 185 holds 0x00 (sealed) on hardware, but its semantics as a CompX
  // sensor-mode enum vs boolean hyper mode are unverified on Sora 4K.
  supportsHyperMode: false,
  supportsAngleTuning: false,
  supportsFactoryReset: false,
} as const satisfies Omit<LamzuAtlantisProduct, "wireless" | "pollingRates">;

export const NINJUTSO_SORA_4K_PRODUCTS: ReadonlyMap<number, LamzuAtlantisProduct> = new Map([
  [NINJUTSO_SORA_4K_WIRED_PID, {
    ...SORA_4K_SHARED,
    wireless: false,
    pollingRates: SORA_4K_RATES_WIRED,
  }],
  [NINJUTSO_SORA_4K_WIRELESS_PID, {
    ...SORA_4K_SHARED,
    wireless: true,
    pollingRates: SORA_4K_RATES_WIRELESS,
  }],
]);

export const NINJUTSO_SORA_4K_PRODUCT_IDS: ReadonlySet<number> = new Set(NINJUTSO_SORA_4K_PRODUCTS.keys());

export function ninjutsoSora4kProduct(vendorId: number, productId: number): LamzuAtlantisProduct | undefined {
  if (vendorId !== NINJUTSO_SORA_4K_VENDOR_ID) return undefined;
  return NINJUTSO_SORA_4K_PRODUCTS.get(productId);
}
