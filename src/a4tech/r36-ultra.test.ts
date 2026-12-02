import assert from "node:assert/strict";
import test from "node:test";

import {
  a4techParseStatus,
  a4techR36UltraPollingCode,
  a4techR36UltraPollingRate,
} from "./index.ts";

/**
 * Status reports captured from a real R36 Ultra (`09da:fa38`, firmware 0x15)
 * by writing `07 0d` with the same preset and a different rate code, then
 * reading the mouse's answer back with `HidD_GetInputReport`.
 */
const STATUS_LEVEL_1_1000HZ = Uint8Array.from([
  0x07, 0x01, 0x07, 0x01, 0x02, 0x00, 0x40, 0x00,
  0x04, 0x04, 0x40, 0x40, 0x48, 0x01, 0x00, 0x00,
]);

const STATUS_LEVEL_4_2000HZ = Uint8Array.from([
  0x07, 0x01, 0x07, 0x01, 0x02, 0x00, 0x40, 0x00,
  0x04, 0x04, 0x40, 0x40, 0x48, 0x11, 0x00, 0x00,
]);

test("status reports from the R36 Ultra decode both measured presets", () => {
  assert.deepEqual(a4techParseStatus(STATUS_LEVEL_1_1000HZ), {
    levelCount: 4,
    level: 4,
    scaleX: 0x40,
    scaleY: 0x40,
    code: 0x48,
    pollingCode: 0x01,
  });
  assert.deepEqual(a4techParseStatus(STATUS_LEVEL_4_2000HZ), {
    levelCount: 4,
    level: 4,
    scaleX: 0x40,
    scaleY: 0x40,
    code: 0x48,
    pollingCode: 0x11,
  });
});

test("the R36 Ultra rate codes map both ways", () => {
  assert.equal(a4techR36UltraPollingRate(0x01), 1000);
  assert.equal(a4techR36UltraPollingRate(0x11), 2000);
  assert.equal(a4techR36UltraPollingRate(0x04), null);
  assert.equal(a4techR36UltraPollingCode(1000), 0x01);
  assert.equal(a4techR36UltraPollingCode(2000), 0x11);
  assert.equal(a4techR36UltraPollingCode(500), null);
});

test("a frame that is not a status report parses to null", () => {
  const notStatus = STATUS_LEVEL_4_2000HZ.slice();
  notStatus[1] = 0x00;
  assert.equal(a4techParseStatus(notStatus), null);
});
