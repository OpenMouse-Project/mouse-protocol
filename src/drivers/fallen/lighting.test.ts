import assert from "node:assert/strict";
import test from "node:test";

import {
  FALLEN_RGB_EFFECT,
  fallenDataChecksum,
  fallenDecodeRgb,
  fallenEncodeRgb,
} from "@openmouse/protocol/fallen";

// Records read back from a Pantera Pro's EEPROM (0x00a0) right after Fallen's
// Windows software set each effect, with green picked and default sliders.
const CAPTURED = {
  steady: [0x02, 0x00, 0xff, 0x00, 0xff, 0x96, 0xbf],
  breathing: [0x01, 0x00, 0xff, 0x00, 0x96, 0x96, 0x29],
  streaming: [0x00, 0x00, 0xff, 0x00, 0x03, 0xfc, 0x57],
  neon: [0x03, 0x00, 0xff, 0x00, 0x96, 0x96, 0x27],
  singleColorFlow: [0x05, 0x00, 0xff, 0x00, 0x96, 0x96, 0x25],
  colorfulBreathing: [0x07, 0x00, 0xff, 0x00, 0x96, 0x96, 0x23],
  off: [0x04, 0x00, 0xff, 0x00, 0x96, 0x96, 0x26],
} as const;
const GREEN = { r: 0, g: 0xff, b: 0 };

test("encodes every effect exactly as Fallen's software wrote it", () => {
  const level6 = { speed: 6, brightness: 6, color: GREEN };
  assert.deepEqual([...fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.steady, ...level6 })], CAPTURED.steady);
  assert.deepEqual([...fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.breathing, ...level6 })], CAPTURED.breathing);
  assert.deepEqual([...fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.neon, ...level6 })], CAPTURED.neon);
  assert.deepEqual([...fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.singleColorFlow, ...level6 })], CAPTURED.singleColorFlow);
  assert.deepEqual([...fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.colorfulBreathing, ...level6 })], CAPTURED.colorfulBreathing);
  assert.deepEqual([...fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.off, ...level6 })], CAPTURED.off);
  // Streaming's defaults are speed 8 and brightness 10 on its own scales.
  assert.deepEqual(
    [...fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.streaming, speed: 8, brightness: 10, color: GREEN })],
    CAPTURED.streaming,
  );
});

test("decodes captured records back to effect, colour and slider levels", () => {
  for (const bytes of Object.values(CAPTURED)) {
    const record = fallenDecodeRgb(bytes);
    assert.equal(record.checksumValid, true);
    assert.deepEqual(record.color, GREEN);
    assert.deepEqual([...fallenEncodeRgb(record)], [...bytes]);
  }
  const streaming = fallenDecodeRgb(CAPTURED.streaming);
  assert.equal(streaming.effect, FALLEN_RGB_EFFECT.streaming);
  assert.equal(streaming.speed, 8);
  assert.equal(streaming.brightness, 10);
});

test("maps the 1-10 sliders to the bytes the software wrote", () => {
  // Breathing, brightness 1..10 at speed 1, then speed 1..10 at brightness 10.
  const brightness = [45, 50, 75, 100, 125, 150, 175, 200, 225, 255];
  const speed = [255, 230, 210, 190, 170, 150, 130, 110, 70, 40];
  for (let level = 1; level <= 10; level += 1) {
    const bytes = fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.breathing, color: GREEN, speed: level, brightness: level });
    assert.equal(bytes[4], speed[level - 1]);
    assert.equal(bytes[5], brightness[level - 1]);
  }
  // Streaming, speed 1..10 then brightness 1..10.
  for (let level = 1; level <= 10; level += 1) {
    const bytes = fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.streaming, color: GREEN, speed: level, brightness: level });
    assert.equal(bytes[4], 11 - level);
    assert.equal(bytes[5], 52 + level * 20);
  }
});

test("keeps the record summing to 0x55 and rejects bad input", () => {
  const bytes = fallenEncodeRgb({ effect: FALLEN_RGB_EFFECT.steady, color: { r: 0x12, g: 0x34, b: 0x56 }, speed: 3, brightness: 3 });
  assert.equal(bytes.reduce((sum, value) => sum + value, 0) & 0xff, 0x55);
  assert.equal(fallenDataChecksum(bytes.slice(0, 6)), bytes[6]);
  assert.throws(() => fallenEncodeRgb({ effect: 0x06 as never, color: GREEN, speed: 1, brightness: 1 }));
  assert.throws(() => fallenDecodeRgb([0x02, 0x00]));
  assert.equal(fallenDecodeRgb([0x02, 0, 0xff, 0, 0xff, 0x96, 0x00]).checksumValid, false);
});
