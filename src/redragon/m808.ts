/*
 * Redragon M808 Storm (`04d9:fc5f`), a Holtek RDCfg OEM mouse in the same
 * family as the M724 and M908.
 *
 * Evidence:
 * - Static analysis of the vendor app's `RDCfg.exe` (sha256 2f03959c...7333):
 *   frame layout, DPI code table (200-6200 in steps of 100) and the effect
 *   bytes, which are the same pairs the M908 reads back.
 * - One wired unit: memory read over hidapi; polling, DPI stages and the
 *   lighting effects exercised over WebHID (docs/redragon-m808-testing.md).
 *
 * The button layout has not been captured, so it is left unset.
 */

import { REDRAGON_M724_DPI_LABELS, redragonM724DecodeDpi, redragonM724EncodeDpi } from "./m724.js";
import { REDRAGON_M908_EFFECTS } from "./m908.js";
import type { RedragonModel } from "./holtek.js";

export const REDRAGON_M808_PRODUCT_ID = 0xfc5f;
export const REDRAGON_M808_MAX_DPI = 6200;
export const REDRAGON_M808_DPI_LABELS: readonly number[] =
  REDRAGON_M724_DPI_LABELS.filter((dpi) => dpi <= REDRAGON_M808_MAX_DPI);

/** M724 codes, limited to the M808's sensor range. */
export function redragonM808EncodeDpi(dpi: number) {
  const labels = REDRAGON_M808_DPI_LABELS;
  if (!Number.isInteger(dpi) || dpi < labels[0]! || dpi > REDRAGON_M808_MAX_DPI) {
    throw new Error(`Redragon M808 DPI ${dpi} is outside ${labels[0]}-${REDRAGON_M808_MAX_DPI}.`);
  }
  return redragonM724EncodeDpi(dpi);
}

/** Same pairs as the M908, but on the M808 Single Flash shows the chosen colour. */
export const REDRAGON_M808_EFFECTS = REDRAGON_M908_EFFECTS.map((effect) =>
  effect.name === "Single Flash" ? { ...effect, color: true } : effect);

export const REDRAGON_M808_MODEL: RedragonModel = {
  model: "M808",
  productId: REDRAGON_M808_PRODUCT_ID,
  // Read back from the unit: `02 08 2c 60 01 00 fa fa 00` at 0x002c.
  replyAddressBase: 0x60,
  dpi: {
    labels: REDRAGON_M808_DPI_LABELS,
    step: 100,
    encode: redragonM808EncodeDpi,
    decode: redragonM724DecodeDpi,
  },
  lighting: "profileEffects",
  profileEffects: {
    effects: REDRAGON_M808_EFFECTS,
    defaultSpeed: 0x04,
    fixedByte7: 0x02,
  },
};
