import assert from "node:assert/strict";
import test from "node:test";

import {
  decodeInstantConfig,
  decodeInstantDpiStageColors,
  decodeInstantDpiStages,
  decodeInstantLighting,
  decodeInstantPollingRate,
  decodeInstantReadByte,
  decodeInstantStatus,
  encodeInstantDpiStageColor,
  encodeInstantDpiStages,
  encodeInstantLighting,
  encodeInstantPollingRate,
  INSTANT_CONFIG,
  INSTANT_DPI_GEARS,
  INSTANT_REPORT_ID,
  INSTANT_SETTINGS_ADDR,
  instantBlockReadByteFrame,
  instantBlockReadFrames,
  instantBlockWriteFrames,
  instantDpiCode,
  instantDpiFrames,
  instantDpiFromCode,
  instantDpiGearIndex,
  instantFrame,
  instantModeFrames,
} from "./protocol.ts";

function hex(frame: Uint8Array): string {
  return Buffer.from(frame).toString("hex");
}

test("instantFrame pads to an 8-byte report 7 frame", () => {
  assert.equal(hex(instantFrame(0x18, [0x03, 0])), "0718030000000000");
  assert.equal(instantFrame(0x18).length, 8);
  assert.equal(instantFrame(0x18)[0], INSTANT_REPORT_ID);
  assert.throws(() => instantFrame(0x18, [1, 2, 3, 4, 5, 6, 7]), RangeError);
});

test("block write matches the vendor's captured Apply frames", () => {
  const frames = instantBlockWriteFrames(0x0000, [0x5a, 0x03]);
  assert.deepEqual(frames.map(hex), [
    "0718030000005a01",
    "0718030100000301",
    "0718090000000001",
    "0718000000000000",
  ]);
  const high = instantBlockWriteFrames(0x003a, [0x0b]);
  assert.equal(hex(high[0]!), "071803003a000b00");
  assert.equal(hex(high[1]!), "071809003a000000");
});

test("block read uses little-endian addresses and a final commit", () => {
  const frames = instantBlockReadFrames(0x003a, 2);
  assert.equal(frames.length, 3);
  assert.equal(hex(frames[0]!), "071803003a000001");
  assert.equal(hex(frames[1]!), "071803013a000001");
  assert.equal(hex(frames[2]!), "071800003a000000");
  assert.equal(hex(instantBlockReadByteFrame(0x003a, 1, 2)), "071805013a000001");
  assert.throws(() => instantBlockReadByteFrame(0x003a, 1, 1), RangeError);
  assert.throws(() => instantBlockReadByteFrame(0x10000, 0, 1), RangeError);
  assert.throws(() => instantBlockReadFrames(0x003a, Number.NaN), RangeError);
  assert.equal(decodeInstantReadByte(new Uint8Array([0x07, 0x0b])), 0x0b);
  assert.equal(decodeInstantReadByte(new Uint8Array([0x07])), null);
});

test("DPI frames match the vendor's 0x12 encoding", () => {
  assert.deepEqual(instantDpiFrames(800).map(hex), [
    "0712640000000000",
    "0711000000000000",
  ]);
  assert.deepEqual(instantDpiFrames(1600, 1).map(hex), [
    "0712006400000000",
    "0711000000000000",
  ]);
  assert.throws(() => instantDpiFrames(300, 1), RangeError);
  assert.throws(() => instantDpiFrames(123), RangeError);
});

test("mode frames enter and leave block mode", () => {
  assert.equal(hex(instantModeFrames(true)[0]!), "0718100000000000");
  assert.equal(hex(instantModeFrames(false)[0]!), "0718000000000000");
});

test("config decode keeps the lighting byte raw", () => {
  // Ghidra: 0x3A packs light_direction/light_symmetry, not the polling rate.
  const config = decodeInstantConfig(new Uint8Array([...new Uint8Array(0x3a), 0x0b]));
  assert.equal(config.lightingDirectionByte, 0x0b);
  assert.equal(config.bytes[0x3a], 0x0b);
  assert.equal(decodeInstantConfig(new Uint8Array(0x3a)).lightingDirectionByte, null);
});

test("DPI table is the vendor's 23-value table", () => {
  assert.equal(INSTANT_DPI_GEARS.length, 23);
  assert.equal(instantDpiGearIndex(200), 1);
  assert.equal(instantDpiGearIndex(12800), 23);
  assert.equal(instantDpiGearIndex(300), null);
});

test("status decode keeps the vendor block markers", () => {
  const report = new Uint8Array([
    0x07, 0x00, 0x54, 0x09, 0x27, 0x00, 0x03, 0xcb, 0x11, 0x02, 0x00, 0x26,
    0x06, 0x00, 0x00, 0x10, 0x24, 0x5a, 0xa5, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  assert.deepEqual(decodeInstantStatus(report), {
    firmware: 0x0954,
    state: 0x00,
    sensorCpi: 0x0626,
    magicOk: true,
  });
  assert.equal(decodeInstantStatus(new Uint8Array(8)), null);
  const broken = report.slice();
  broken[16] = 0x00;
  assert.equal(decodeInstantStatus(broken)?.magicOk, false);
});

test("config address map is the vendor's Apply layout", () => {
  assert.deepEqual(INSTANT_CONFIG, {
    header: 0x0000,
    keymap: 0x0007,
    stageEnable: 0x001c,
    stageColorsA: 0x0020,
    stageColorsB: 0x0028,
    sensor: 0x0030,
    lightingDirection: 0x003a,
    lighting: 0x003e,
    trailer: 0x0f80,
  });
});

test("DPI codes skip 11 and round-trip with 6-stage packing", () => {
  assert.equal(instantDpiCode(200), 1);
  assert.equal(instantDpiCode(2000), 10);
  assert.equal(instantDpiCode(2400), 12);
  assert.equal(instantDpiCode(12800), 24);
  assert.equal(instantDpiFromCode(11), null);

  // Captured EvoFox Phantom Air (0x0013..0x001e):
  // 0x13=0x30, 0x15..0x17=68 af 28, 0x18=0x1a, 0x19=0x05, 0x1e=0x00
  const slice = Uint8Array.from([
    0x30, 0x08, 0x68, 0xaf, 0x28, 0x1a, 0x05, 0x06, 0x00, 0xa3, 0xff, 0x00,
  ]);
  const decoded = decodeInstantDpiStages(slice, 0x0013);
  assert.deepEqual(decoded, {
    stages: [1200, 1600, 2000, 4800, 7200, 12800],
    enabledCount: 3,
    activeStage: 2,
    rawActiveByte: 0x1a,
  });

  const encoded = encodeInstantDpiStages([400, 800, 1600, 3200, 6400, 12800]);
  assert.equal(encoded.highBits, 0x30);
  assert.deepEqual(encoded.lowBytes, [0x24, 0x8d, 0x18]);
  assert.throws(() => encodeInstantDpiStages([400]), RangeError);
  assert.throws(() => encodeInstantDpiStages([300, 800, 1600, 3200, 6400, 12800]), RangeError);
});

test("polling rate codes round-trip at 0x001e", () => {
  assert.equal(encodeInstantPollingRate(125), 0x07);
  assert.equal(encodeInstantPollingRate(250), 0x03);
  assert.equal(encodeInstantPollingRate(500), 0x01);
  assert.equal(encodeInstantPollingRate(1000), 0x00);
  assert.throws(() => encodeInstantPollingRate(2000), RangeError);

  assert.equal(decodeInstantPollingRate(0x07), 125);
  assert.equal(decodeInstantPollingRate(0x03), 250);
  assert.equal(decodeInstantPollingRate(0x01), 500);
  assert.equal(decodeInstantPollingRate(0x00), 1000);
  assert.equal(decodeInstantPollingRate(0x02), null);
});

test("DPI stage colors preserve upper nibbles and round-trip", () => {
  const bytes = Uint8Array.from([
    0x05, 0x0f, 0xd0, 0xe0, 0x5f, 0x0f, 0x00, 0xf2, 0x4f,
    0xfd, 0x10, 0xdf, 0x00, 0xff, 0xff, 0xff, 0x10, 0x10,
  ]);
  const colors = decodeInstantDpiStageColors(bytes, 0x0020);
  assert.deepEqual(colors, [
    "#00aaff",
    "#00ff00",
    "#ddff00",
    "#ff2200",
    "#00ff00",
    "#ff00ff",
  ]);
  const encoded = encodeInstantDpiStageColor([0xf0, 0x10, 0x20], "#ff0000");
  assert.deepEqual(encoded, [0xff, 0x10, 0x2f]);
  assert.throws(() => encodeInstantDpiStageColor([0, 0, 0], "not-a-color"), RangeError);
});

test("lighting codec decodes Off/unknown/speeds and preserves 0x003f low nibble", () => {
  const bytes = new Uint8Array(0x40);
  bytes[0x1c] = 0xa3; // Static DPI, speed 4
  bytes[0x33] = 0x3f;
  bytes[0x3f] = 0x2a; // brightStep 2 (index 4 = 75%), low nibble 0x0a
  assert.deepEqual(decodeInstantLighting(bytes, 0), {
    mode: "Static DPI",
    speed: 4,
    brightness: 75,
    rawModeByte: 0xa3,
    rawEnableByte: 0x3f,
    rawBrightnessByte: 0x2a,
  });

  bytes[0x33] = 0xbf; // Off via bit 7
  assert.equal(decodeInstantLighting(bytes, 0)?.mode, "Off");

  bytes[0x33] = 0x3f;
  bytes[0x1c] = 0x40; // Unknown high nibble
  assert.equal(decodeInstantLighting(bytes, 0)?.mode, null);

  const enc = encodeInstantLighting({
    mode: "Neon",
    speed: 99,
    brightness: 70,
    prevEnableByte: 0xbf,
    prevBrightnessByte: 0x2a,
  });
  assert.equal(enc.modeByte, 0xe5);
  assert.equal(enc.enableByte, 0x3f);
  assert.equal(enc.brightnessByte, 0x2a);
});
