import type { LamzuAtlantisProduct } from "../lamzu/atlantis.js";
import { SCYROX_3950_LIFT_OFF_STOP_CODES } from "../scyrox/index.js";

/**
 * Hator's CompX generation: the report-8 flash protocol the Lamzu Atlantis,
 * Scyrox and Zaopin mice use, under Hator's own vendor id. Only the catalog is
 * new; transport, flash layout and field sealing are inherited.
 *
 * Read from a Quasar 3 Ultra 8K Wireless behind its receiver (0x379a:0x0cec,
 * "Quasar 3UL"). The limits come from Hator's web configurator, whose Quasar 3
 * ULTRA entry has the same flash map. See docs/hator-quasar-3-ultra.md.
 */
export const HATOR_VENDOR_ID = 0x379a;
export const HATOR_QUASAR_3_ULTRA_RECEIVER_ID = 0x0cec;

export const HATOR_PRODUCTS: ReadonlyMap<number, LamzuAtlantisProduct> = new Map([
  [HATOR_QUASAR_3_ULTRA_RECEIVER_ID, {
    brand: "Hator",
    model: "Quasar 3 Ultra 8K",
    wireless: true,
    pollingRates: [125, 250, 500, 1000, 2000, 4000, 8000],
    rateFamily: "pulsar",
    dpiLayout: "legacy",
    verified: true,
    minDpi: 50,
    maxDpi: 30000,
    dpiStep: 50,
    maxDpiStages: 6,
    // Command 0x0e answers 1, but how many profiles exist is unconfirmed.
    profileCount: 0,
    supportsLiftOffDistance: false,
    liftOffStopCodes: SCYROX_3950_LIFT_OFF_STOP_CODES,
    maxDebounceMs: 20,
    // Flash 185 is a sensor-mode enum here, not the boolean hyper mode.
    supportsHyperMode: false,
  }],
]);

export function hatorProduct(vendorId: number, productId: number): LamzuAtlantisProduct | undefined {
  return vendorId === HATOR_VENDOR_ID ? HATOR_PRODUCTS.get(productId) : undefined;
}

/**
 * Backlight, from Hator's web configurator: a sealed record of
 * `[effect, r, g, b, speed, brightness]` with speed and brightness 0 to 9
 * (shown as 1 to 10), then a sealed on/off byte. "Off" clears only that byte,
 * so the last effect survives.
 */
export const HATOR_LIGHT_FLASH = { record: 160, state: 167, offWhileMoving: 179 } as const;
export const HATOR_LIGHT_EFFECT = { wave: 1, breathing: 2, steady: 3, neon: 4, cycling: 5 } as const;
