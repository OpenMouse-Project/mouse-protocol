import assert from "node:assert/strict";
import test from "node:test";

import {
  HUAWEI_EFFECTS,
  HuaweiProtocolError,
  huaweiAssignmentLabel,
  huaweiBatteryRequest,
  huaweiCheckWrite,
  huaweiDecodeBattery,
  huaweiDecodeButtons,
  huaweiDecodeDeviceInfo,
  huaweiDecodeLighting,
  huaweiDeviceInfoRequest,
  huaweiFactoryResetRequest,
  huaweiHexToRgb,
  huaweiIsReplyTo,
  huaweiOutlineEnabled,
  huaweiResetButtonRequest,
  huaweiResetPartRequest,
  huaweiRgbToHex,
  huaweiSelectDpiStageRequest,
  huaweiStoreRequest,
  huaweiWriteButtonRequest,
  huaweiWriteDpiRequest,
  huaweiWriteLightingRequest,
  huaweiWritePollingRequest,
} from "./index.ts";

// Expected packets follow the vendor app unless marked as captured from a mouse.

function hex(bytes: Uint8Array, count = bytes.length): string {
  return [...bytes.subarray(0, count)].map((value) => value.toString(16).padStart(2, "0")).join(" ");
}

function reply(head: string, length = 65): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(head.trim().split(/\s+/).map((value) => Number.parseInt(value, 16)));
  return bytes;
}

test("requests are 65-byte frames headed by report id, direction, command and length", () => {
  const request = huaweiDeviceInfoRequest(0);
  assert.equal(request.length, 65);
  assert.equal(hex(request, 9), "00 c0 00 04 00 27 34 42 51");
  assert.equal(hex(huaweiDeviceInfoRequest(4), 9), "04 c0 00 04 00 27 34 42 51");
  assert.equal(hex(huaweiBatteryRequest(4), 5), "04 c0 0a 00 00");
});

test("DPI writes carry the stage, the table flag and the stages in units of 100", () => {
  assert.equal(
    hex(huaweiWriteDpiRequest(0, 2, [400, 800, 1600, 3200, 7600]), 12),
    "00 40 06 07 00 02 01 04 08 10 20 4c",
  );
  assert.equal(hex(huaweiSelectDpiStageRequest(4, 3), 12), "04 40 06 07 00 03 00 00 00 00 00 00");
  assert.throws(() => huaweiWriteDpiRequest(0, 0, [400, 800, 1600, 3200, 16100]), RangeError);
  assert.throws(() => huaweiWriteDpiRequest(0, 0, [450, 800, 1600, 3200, 6400]), RangeError);
  assert.throws(() => huaweiWriteDpiRequest(0, 5, [400, 800, 1600, 3200, 6400]), RangeError);
  assert.throws(() => huaweiWriteDpiRequest(0, 0, [400, 800]), RangeError);
});

test("polling writes send the rate index", () => {
  assert.equal(hex(huaweiWritePollingRequest(0, 125), 6), "00 40 04 01 00 03");
  assert.equal(hex(huaweiWritePollingRequest(0, 1000), 6), "00 40 04 01 00 00");
  assert.throws(() => huaweiWritePollingRequest(0, 2000), RangeError);
});

test("device info decodes polling, the DPI table and the firmware field of each connection type", () => {
  const info = reply(
    "00 c0 00 20 00 01 00 01 05 00 00 00 03 00 02 04 08 10 20 4c 00 01 02 03 04 02 00 00 07",
  );
  const cable = huaweiDecodeDeviceInfo(info, 0);
  assert.deepEqual(cable, {
    productId: 0,
    firmware: ["1.0.1.5"],
    pollingRateHz: 125,
    activeDpiStage: 2,
    dpiStages: [400, 800, 1600, 3200, 7600],
  });
  assert.deepEqual(huaweiDecodeDeviceInfo(info, 1).firmware, ["1.2.3.4", "2.0.0.7"]);
  assert.equal(huaweiDecodeDeviceInfo(reply("00 c0 00 20 00 01 00 00 00 00 00 00 07"), 0).pollingRateHz, null);
});

test("device info decodes the replies a real GT sent over the cable and over Bluetooth", () => {
  // Captured from a mouse (firmware 0.0.2.8).
  const cable = reply("00 c0 00 18 00 00 00 02 08 a8 10 00 00 00 01 04 08 10 20 4c 00 00 00 00 00 00 00 00 00 00 00 00", 65);
  assert.deepEqual(huaweiDecodeDeviceInfo(cable, 0), {
    productId: 0x10a8, firmware: ["0.0.2.8"], pollingRateHz: 1000, activeDpiStage: 1, dpiStages: [400, 800, 1600, 3200, 7600],
  });
  // The Bluetooth report ends after 20 data bytes.
  const bluetooth = reply("04 c0 00 18 00 00 00 02 08 b1 10 00 00 00 01 04 08 10 20 4c 00", 21);
  assert.equal(huaweiDecodeDeviceInfo(bluetooth, 2).productId, 0x10b1);
  assert.deepEqual(huaweiDecodeDeviceInfo(bluetooth, 2).dpiStages, [400, 800, 1600, 3200, 7600]);
  assert.throws(() => huaweiDecodeDeviceInfo(bluetooth, 1), /Truncated/);
});

test("button parameters cut short by a Bluetooth report leave the unreached buttons without parameters", () => {
  const actions = reply("04 c0 02 2a 00 ff ff ff 40 ff ff 40 00 00 00 00 00 00 00 ff ff", 21);
  const parameters = reply("04 c0 04 15 00 ff ff ff ff ff ff ff ff ff 00 03 00 ff ff ff ff", 21);
  const assignments = huaweiDecodeButtons(actions, parameters);
  assert.deepEqual(assignments[3].parameters, [0, 3, 0]);
  assert.equal(huaweiAssignmentLabel("Back", assignments[3]), "Middle click");
  assert.equal(assignments[5].parameters, null);
  assert.equal(assignments[6].parameters, null);
  assert.equal(huaweiAssignmentLabel("DPI down", assignments[6]), "Unknown (0x40)");
});

test("an error reply raises the vendor error", () => {
  const error = reply("00 c0 00 03 00 ec fa 02");
  assert.throws(() => huaweiDecodeDeviceInfo(error, 0), (thrown: unknown) =>
    thrown instanceof HuaweiProtocolError && thrown.code === 2 && /Index Content error/.test(thrown.message));
});

test("write acknowledgements are EC AC; anything else carries the error in byte 7", () => {
  assert.doesNotThrow(() => huaweiCheckWrite(reply("00 40 06 03 00 ec ac")));
  assert.throws(() => huaweiCheckWrite(reply("00 40 06 03 00 ec fa 04")), (thrown: unknown) =>
    thrown instanceof HuaweiProtocolError && thrown.code === 4);
});

test("replies match on report id, direction and command", () => {
  const request = huaweiWritePollingRequest(4, 500);
  assert.ok(huaweiIsReplyTo(request, reply("04 40 04 03 00 ec ac")));
  assert.ok(!huaweiIsReplyTo(request, reply("00 40 04 03 00 ec ac")));
  assert.ok(!huaweiIsReplyTo(request, reply("04 c0 04 03 00 ec ac")));
  assert.ok(!huaweiIsReplyTo(request, reply("04 40 06 03 00 ec ac")));
});

test("battery is payload byte 6", () => {
  assert.equal(huaweiDecodeBattery(reply("04 c0 0a 08 00 00 00 00 00 00 00 57")), 87);
  assert.equal(huaweiDecodeBattery(reply("04 c0 0a 08 00 00 00 00 00 00 00 ff")), null);
});

test("lighting decodes and re-encodes the same layout", () => {
  const raw = reply("00 c0 01 0f 00 03 64 02 00 ff 00 00 00 ff 00 00 00 00 33 01");
  const lighting = huaweiDecodeLighting(raw);
  assert.deepEqual(lighting, {
    effect: HUAWEI_EFFECTS.WAVE,
    brightness: 100,
    speed: 2,
    color1: [255, 0, 0],
    color2: [0, 255, 0],
    color3: [0, 0, 0],
    flags: 0x33,
    singleColor: true,
  });
  assert.equal(
    hex(huaweiWriteLightingRequest(0, lighting), 20),
    "00 40 10 0f 00 03 64 02 00 ff 00 00 00 ff 00 00 00 00 33 01",
  );
  assert.throws(() => huaweiWriteLightingRequest(0, { ...lighting, effect: 7 }), RangeError);
  assert.throws(() => huaweiWriteLightingRequest(0, { ...lighting, brightness: 101 }), RangeError);
  assert.throws(() => huaweiWriteLightingRequest(0, { ...lighting, speed: 5 }), RangeError);
});

test("the outline flag is bit 5 on connection type 0 and bit 1 otherwise", () => {
  assert.equal(huaweiOutlineEnabled(0x31, 0), true);
  assert.equal(huaweiOutlineEnabled(0x13, 0), false);
  assert.equal(huaweiOutlineEnabled(0x13, 2), true);
  assert.equal(huaweiOutlineEnabled(0x31, 2), false);
});

test("colours convert between hex and rgb", () => {
  assert.deepEqual(huaweiHexToRgb("#005AFF"), [0, 0x5a, 0xff]);
  assert.equal(huaweiRgbToHex([0, 0x5a, 0xff]), "#005aff");
  assert.throws(() => huaweiHexToRgb("blue"), RangeError);
});

test("buttons decode actions, keys and parameters", () => {
  const actions = reply("00 c0 02 0e 00 ff ff 40 ff 03 42 43 00 00 00 00 00 00 00");
  const parameters = reply(`00 c0 04 15 00 00 00 00 00 00 00 00 05 00 ${"00 ".repeat(12)}`);
  const assignments = huaweiDecodeButtons(actions, parameters);
  assert.equal(assignments.length, 7);
  assert.deepEqual(assignments[2], { action: 0x40, key: 0, parameters: [0, 5, 0] });
  assert.deepEqual(
    ["Left", "Right", "Middle", "Back", "Forward", "DPI up", "DPI down"].map((button, index) =>
      huaweiAssignmentLabel(button as "Left", assignments[index])),
    ["Left click", "Right click", "Forward", "Back", "Macro 3", "DPI up", "DPI down"],
  );
});

test("button writes follow the vendor layout and reset to default for a factory function", () => {
  assert.equal(hex(huaweiWriteButtonRequest(0, "Middle", "Back"), 12), "00 40 1a 07 00 03 40 00 00 00 04 00");
  assert.equal(hex(huaweiWriteButtonRequest(0, "Back", "DPI up"), 12), "00 40 1a 07 00 04 42 00 00 00 06 00");
  assert.equal(hex(huaweiWriteButtonRequest(0, "Forward", "DPI down"), 12), "00 40 1a 07 00 05 43 00 00 00 07 00");
  assert.equal(hex(huaweiWriteButtonRequest(4, "Left", "Left click"), 12), hex(huaweiResetButtonRequest(4, "Left"), 12));
  assert.equal(hex(huaweiResetButtonRequest(4, "Left"), 12), "04 40 1a 07 00 01 ff 00 00 00 00 00");
});

test("store names the product id and the changed groups", () => {
  assert.equal(hex(huaweiStoreRequest(0, 0x10b0, { settings: true }), 12), "00 40 60 07 00 b0 10 01 00 00 00 00");
  assert.equal(hex(huaweiStoreRequest(4, 0x10b1, { lighting: true }), 12), "04 40 60 07 00 b1 10 00 01 00 00 00");
  assert.equal(hex(huaweiStoreRequest(4, 0x10b1, { buttons: true }), 12), "04 40 60 07 00 b1 10 00 00 01 00 00");
});

test("resets carry the vendor key", () => {
  assert.equal(hex(huaweiFactoryResetRequest(0), 13), "00 40 62 08 00 36 31 18 38 27 98 10 94");
  assert.equal(hex(huaweiResetPartRequest(4, 2), 14), "04 40 63 09 00 02 36 31 18 38 27 98 10 94");
});
