import assert from "node:assert/strict";
import { it } from "node:test";
import {
  AM30_BUTTON_ACTIONS,
  AM30_DEBOUNCE_GEARS_MS,
  AM30_RATES,
  AM30_SLEEP_OPTIONS,
  ANGRY_MIAO_BUTTON_ACTION_LABELS,
  ANGRY_MIAO_DEBOUNCE_GEARS_MS,
  ANGRY_MIAO_RATES,
  ANGRY_MIAO_SLEEP_OPTIONS,
  angryMiaoDebounceGear,
  angryMiaoDebounceRaw,
} from "./index.ts";

it("offers the .100's options from the shared catalog", () => {
  assert.equal(AM30_RATES, ANGRY_MIAO_RATES);
  assert.equal(AM30_DEBOUNCE_GEARS_MS, ANGRY_MIAO_DEBOUNCE_GEARS_MS);
  assert.equal(AM30_SLEEP_OPTIONS, ANGRY_MIAO_SLEEP_OPTIONS);
  assert.deepEqual(AM30_BUTTON_ACTIONS.map(([label]) => label), ANGRY_MIAO_BUTTON_ACTION_LABELS);
});

it("keeps the debounce step across rates with the vendor's per-rate tables", () => {
  // 20 ms is gear 2: raw 6 at 1000 Hz, 47 at 8000 Hz; Bluetooth always uses the 1000 Hz list.
  assert.equal(angryMiaoDebounceGear(1000, 6), 2);
  assert.deepEqual(angryMiaoDebounceRaw(8000, 2), { usb: 47, rf: 47, bt: 6 });
  assert.equal(angryMiaoDebounceGear(8000, 46), 2, "an unlisted raw byte maps to the nearest gear");
});
