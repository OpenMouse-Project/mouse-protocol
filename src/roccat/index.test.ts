import assert from "node:assert/strict";
import test from "node:test";
import {
  ROCCAT_DPI_MAX,
  ROCCAT_EFFECT,
  ROCCAT_KONE_PRO_AIR_WIRED_PID,
  ROCCAT_KONE_PRO_AIR_WIRELESS_PID,
  ROCCAT_LOD,
  ROCCAT_PACKET_LENGTH,
  roccatConfigUsagePage,
  roccatDecodeBattery,
  roccatDecodeInfo,
  roccatDecodeLighting,
  roccatDecodeLightingBlock,
  roccatDecodeProfileTable,
  roccatDecodeSensor,
  roccatDecodeStatus,
  roccatEncodeActivateProfile,
  roccatEncodeInfoQuery,
  roccatEncodeLightingQuery,
  roccatEncodeLightingWrite,
  roccatEncodeProfileEntryWrite,
  roccatEncodeProfileTableQuery,
  roccatEncodeSelectProfile,
  roccatEncodeSensorWrite,
  roccatEncodeStatus,
  roccatEncodeSync,
  roccatIsAsleepInfo,
  roccatIsReplyTo,
  roccatIsStatusReply,
  roccatLightingMatchesStored,
  roccatPatchLighting,
  roccatPatchSensor,
  roccatProfileInUse,
} from "./index.ts";

const hex = (bytes: Uint8Array, count = bytes.length) =>
  [...bytes.subarray(0, count)].map((b) => b.toString(16).padStart(2, "0")).join(" ");
const bytes = (text: string) => Uint8Array.from(text.trim().split(/\s+/), (b) => Number.parseInt(b, 16));
const report = (text: string) => {
  const frame = new Uint8Array(ROCCAT_PACKET_LENGTH);
  frame.set(bytes(text));
  return frame;
};

/**
 * Block 0 of profile 1: 1000 Hz, no angle snapping, stage 2 in use, stages
 * 400/800/1200/1600/3200, lift-off high (0x07), no AUTO flags, byte 16 0x86
 * (bit 7 set, as reads have shown it), LED time-out 15 min, effect after it
 * off, debounce 10 ms.
 */
const SENSOR = "01 00 00 01 08 00 10 00 18 00 20 00 40 00 07 00 86 0f 00 0a";

/** The info answer for that block: mouse firmware 4.32, dongle 4.19. */
function infoReply(sensor = SENSOR, dongle = "04 13"): Uint8Array {
  const block = bytes(sensor);
  const frame = report("90 00 26 00 00 04 20 00 92 2c");
  frame.set(block.subarray(0, 19), 10);
  frame.set(bytes(dongle), 30);
  frame.set(bytes("00 00 01 04 00 00 01 02 00"), 32);
  frame[41] = block[19]!;
  return frame;
}

test("requests are the frames the vendor software sends", () => {
  assert.equal(hex(roccatEncodeSync(), 4), "90 00 00 00");
  assert.equal(hex(roccatEncodeInfoQuery(), 8), "90 00 04 00 18 25 51 32");
  assert.equal(hex(roccatEncodeLightingQuery(), 3), "90 01 00");
  assert.equal(hex(roccatEncodeProfileTableQuery(), 3), "90 11 00");
  assert.equal(hex(roccatEncodeStatus(), 3), "90 0a 00");
  assert.equal(hex(roccatEncodeSelectProfile(2), 5), "10 13 01 00 02");
  assert.equal(hex(roccatEncodeActivateProfile(3), 5), "10 03 01 00 03");
  assert.equal(hex(roccatEncodeProfileEntryWrite(2, bytes("01 64 f4 00 00")), 10), "10 11 06 00 02 01 64 f4 00 00");
  for (const frame of [roccatEncodeSync(), roccatEncodeInfoQuery(), roccatEncodeSelectProfile(1)]) {
    assert.equal(frame.length, ROCCAT_PACKET_LENGTH);
  }
  assert.throws(() => roccatEncodeSelectProfile(6), RangeError);
  assert.throws(() => roccatEncodeProfileEntryWrite(1, bytes("01 64")), RangeError);
});

test("block writes carry the block number and clear bit 7 of block 0 byte 16", () => {
  const sensor = roccatEncodeSensorWrite(bytes(SENSOR));
  assert.equal(hex(sensor, 24), `10 50 14 00 ${SENSOR.replace("86", "06")}`);
  const lighting = roccatEncodeLightingWrite(bytes("01 64 64 64 08 51 ff 00 51 ff 00"));
  assert.equal(hex(lighting, 15), "10 50 0b 01 01 64 64 64 08 51 ff 00 51 ff 00");
  assert.throws(() => roccatEncodeSensorWrite(bytes("01 00")), RangeError);
});

test("the cable's vendor collection is on another usage page", () => {
  assert.equal(roccatConfigUsagePage(ROCCAT_KONE_PRO_AIR_WIRELESS_PID), 0xff00);
  assert.equal(roccatConfigUsagePage(ROCCAT_KONE_PRO_AIR_WIRED_PID), 0xff13);
});

test("the info answer carries firmware and block 0 with the debounce byte at 41", () => {
  const info = roccatDecodeInfo(infoReply());
  assert.ok(info);
  assert.equal(info.mouseFirmware, "4.32");
  assert.equal(info.dongleFirmware, "4.19");
  assert.equal(hex(info.sensor.raw), SENSOR);
  assert.equal(info.sensor.profile, 1);
  assert.equal(info.sensor.pollingRateHz, 1000);
  assert.equal(info.sensor.angleSnapping, false);
  assert.equal(info.sensor.activeStage, 1);
  assert.deepEqual(info.sensor.stages, [400, 800, 1200, 1600, 3200]);
  assert.equal(info.sensor.liftOff, ROCCAT_LOD.high);
  assert.equal(info.sensor.debounceMs, 10);
  assert.equal(roccatDecodeInfo(infoReply(SENSOR, "00 00"))!.dongleFirmware, null, "no dongle over the cable");
});

test("an asleep mouse, an error or another frame is no info", () => {
  const asleep = report("90 00 39 00");
  assert.equal(roccatIsAsleepInfo(asleep), true);
  assert.equal(roccatDecodeInfo(asleep), null);
  assert.equal(roccatDecodeInfo(report("90 00 03 00 ec fa 03")), null);
  assert.equal(roccatDecodeInfo(report("90 01 0b 00")), null);
  assert.equal(roccatIsAsleepInfo(infoReply()), false);
});

test("status frames say accepted or refused with a code", () => {
  assert.deepEqual(roccatDecodeStatus(report("10 50 03 00 ec ac")), { accepted: true });
  assert.deepEqual(roccatDecodeStatus(report("10 50 03 00 ec fa 04")), { accepted: false, code: 0x04 });
  assert.deepEqual(roccatDecodeStatus(report("90 0a 03 00 ec fa 0d")), { accepted: false, code: 0x0d });
  assert.equal(roccatDecodeStatus(infoReply()), null);
  assert.equal(roccatIsReplyTo(roccatEncodeSensorWrite(bytes(SENSOR)), report("10 50 03 00 ec ac")), true);
  assert.equal(roccatIsReplyTo(roccatEncodeSensorWrite(bytes(SENSOR)), report("10 10 03 00 ec ac")), false);
});

test("DPI stages are little-endian u16 in steps of 50, 0 = switched off", () => {
  const sensor = roccatDecodeSensor(bytes(SENSOR));
  const patched = roccatPatchSensor(sensor, { stages: [ROCCAT_DPI_MAX, 800, null, 1600, 3200] });
  // 19000 / 50 = 380 = 0x017c.
  assert.equal(hex(patched.subarray(4, 14)), "7c 01 10 00 00 00 20 00 40 00");
  assert.deepEqual(roccatDecodeSensor(patched).stages, [19000, 800, null, 1600, 3200]);
});

test("a sensor patch keeps every byte it does not change", () => {
  const sensor = roccatDecodeSensor(bytes(SENSOR));
  const patched = roccatPatchSensor(sensor, { pollingRateHz: 125, angleSnapping: true, debounceMs: 4 });
  assert.equal(hex(patched), "01 03 01 01 08 00 10 00 18 00 20 00 40 00 07 00 86 0f 00 04");
  assert.equal(hex(roccatPatchSensor(sensor, { liftOff: ROCCAT_LOD.low }).subarray(14, 15)), "06");
  assert.equal(hex(roccatPatchSensor(sensor, {})), SENSOR);
});

test("switching a stage off clears its AUTO flag; the stage in use stays on", () => {
  const withAuto = roccatDecodeSensor(bytes(SENSOR.replace("07 00 86", "07 1f 86")));
  const patched = roccatPatchSensor(withAuto, { stages: [400, 800, 1200, 1600, null] });
  assert.equal(patched[15], 0x0f);
  assert.throws(() => roccatPatchSensor(withAuto, { stages: [400, null, 1200, 1600, 3200] }), /in use/);
  assert.equal(roccatPatchSensor(withAuto, { activeStage: 4 })[3], 4);
});

test("sensor values out of range are refused before anything is built", () => {
  const sensor = roccatDecodeSensor(bytes(SENSOR));
  assert.throws(() => roccatPatchSensor(sensor, { pollingRateHz: 2000 }), RangeError);
  assert.throws(() => roccatPatchSensor(sensor, { stages: [425, 800, 1200, 1600, 3200] }), RangeError);
  assert.throws(() => roccatPatchSensor(sensor, { stages: [19050, 800, 1200, 1600, 3200] }), RangeError);
  assert.throws(() => roccatPatchSensor(sensor, { stages: [400, 800] }), RangeError);
  assert.throws(() => roccatPatchSensor(sensor, { activeStage: 5 }), RangeError);
  assert.throws(() => roccatPatchSensor(sensor, { debounceMs: 11 }), RangeError);
  assert.throws(() => roccatPatchSensor(sensor, { liftOff: 0x05 }), RangeError);
});

test("block 1 holds the effect, intensities, brightness, speed and two colours", () => {
  const lighting = roccatDecodeLighting(report("90 01 0b 00 01 64 64 50 08 51 ff 00 f4 00 00"));
  assert.ok(lighting);
  assert.equal(lighting.effect, ROCCAT_EFFECT.static);
  assert.equal(lighting.brightness, 80);
  assert.equal(lighting.speed, 8);
  assert.equal(lighting.left, "#51ff00");
  assert.equal(lighting.right, "#f40000");
  assert.equal(roccatDecodeLighting(report("90 01 03 00 ec fa 0d")), null);
});

test("a lighting patch keeps the intensities and parses colours with or without #", () => {
  const lighting = roccatDecodeLightingBlock(bytes("01 32 64 64 08 51 ff 00 51 ff 00"));
  const patched = roccatPatchLighting(lighting, { effect: ROCCAT_EFFECT.breathing, speed: 3, right: "0050FF", left: "#ff0000" });
  assert.equal(hex(patched), "02 32 64 64 03 ff 00 00 00 50 ff");
  assert.throws(() => roccatPatchLighting(lighting, { left: "red" }), RangeError);
  assert.throws(() => roccatPatchLighting(lighting, { speed: 12 }), RangeError);
  assert.throws(() => roccatPatchLighting(lighting, { brightness: 101 }), RangeError);
  assert.throws(() => roccatPatchLighting(lighting, { effect: 0x07 }), RangeError);
});

test("AIMO and the battery indication read back by their effect only", () => {
  const written = bytes("0a 64 64 64 08 51 ff 00 51 ff 00");
  // At 60 % battery the mouse shows orange at 60 % brightness, speed 7.
  assert.equal(roccatLightingMatchesStored(written, bytes("0a 64 64 3c 07 f9 b9 50 f9 b9 50")), true);
  assert.equal(roccatLightingMatchesStored(written, bytes("01 64 64 3c 07 f9 b9 50 f9 b9 50")), false);
  const aimo = bytes("09 64 64 64 08 bf 0b dc bf 0b dc");
  assert.equal(roccatLightingMatchesStored(aimo, bytes("09 64 64 64 08 12 34 56 65 43 21")), true);
  const solid = bytes("01 64 64 64 08 51 ff 00 51 ff 00");
  assert.equal(roccatLightingMatchesStored(solid, bytes("01 64 64 64 08 51 ff 00 51 ff 01")), false);
  assert.equal(roccatLightingMatchesStored(solid, solid), true);
});

test("the profile table has five entries; byte 0 marks a slot in use", () => {
  const table = roccatDecodeProfileTable(report(
    "90 11 19 00 01 64 00 00 00 01 64 f4 00 00 01 64 00 00 00 00 00 00 00 00 00 00 00 00 00",
  ));
  assert.ok(table);
  assert.equal(table.length, 5);
  assert.deepEqual(table.map(roccatProfileInUse), [true, true, true, false, false]);
  assert.equal(hex(table[1]!), "01 64 f4 00 00");
  assert.equal(roccatDecodeProfileTable(report("90 11 03 00 ec fa 0d")), null);
});

test("the battery answer gives the percent and how the mouse is powered", () => {
  assert.deepEqual(roccatDecodeBattery(report("90 0a 04 00 00 32 00 00 e4 0a 36 00")), { percent: 54, cablePower: false, charging: false });
  assert.deepEqual(roccatDecodeBattery(report("90 0a 04 00 01 5a 01 00 fb 0b 5a 00")), { percent: 90, cablePower: true, charging: true });
  assert.deepEqual(roccatDecodeBattery(report("90 0a 04 00 01 64 00 00 f3 0b 64 00")), { percent: 100, cablePower: true, charging: false });
  assert.equal(roccatDecodeBattery(report("90 0a 04 00 00 32 00 00 e4 0a 9c 00"))!.percent, null, "above 100 is not a percent");
  assert.equal(roccatDecodeBattery(report("90 0a 03 00 ec fa 0d")), null, "an asleep mouse answers with an error");
  assert.equal(roccatIsStatusReply(report("90 0a 03 00 ec fa 0d")), true);
});
