import assert from "node:assert/strict";
import test from "node:test";

import {
  DARMOSHARK_BUTTON_ACTIONS,
  DARMOSHARK_COMMAND,
  DARMOSHARK_POLLING_RATES,
  DARMOSHARK_VENDOR_ID,
  darmosharkBuildCommand,
  darmosharkButtonLabel,
  darmosharkDecodeButtonReply,
  darmosharkDecodePollingRateByte,
  darmosharkDecodeSensor,
  darmosharkDecodeStatus,
  darmosharkDecodeSystem,
  darmosharkDecodeVersion,
  darmosharkEncodeButtonRead,
  darmosharkEncodeButtonWrite,
  darmosharkEncodePollingRateByte,
  darmosharkEncodeProfileSwitch,
  darmosharkEncodeSave,
  darmosharkEncodeSensor,
  darmosharkEncodeSystem,
  darmosharkVerifyChecksum,
} from "./index.ts";

function hex(value: string): Uint8Array {
  const clean = value.replace(/\s+/g, "");
  return Uint8Array.from({ length: clean.length / 2 }, (_, index) =>
    Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16),
  );
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Raw 64-byte reports captured on Windows from Darmoshark 8KPL Receiver (1915:0801)
// paired to Darmoshark M5 V2 (1915:0808) over collection 0xFF0A:0x0001.
const CAPTURED_RECEIVER_HIBERNATE_HEX =
  "010087030006151908080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000d2";
const CAPTURED_RECEIVER_STATUS_AWAKE_HEX =
  "0100990101061519080800480001ee02ee0205000603ff0205050206000000000000000000000000000000000000000000000000000000000000000000000077";
const CAPTURED_MOUSE_POWER_HEX =
  "4100990101061519080800480001ee02ee0205000603ff0205050206000000000000000000000000000000000000000000000000000000000000000000000037";
const CAPTURED_RECEIVER_VERSION_HEX =
  "0000a600007d0000190161026bd9e900107d00002601a92082ff0f0001f07d00001519080800000000000000000000000000000000000000000000000000001b";
const CAPTURED_MOUSE_VERSION_HEX =
  "4000a600f07d00000601c4d811ff650000000000000000000000000001f07d00001519080800000000000000000000000000000000000000000000000000008a";
const CAPTURED_MOUSE_SENSOR_HEX =
  "4400b6010000010102010001000103100e100eee02ee020000000000000000000000000000000000000000ff00ff00ff00ffffff000000000000000000000086";
const CAPTURED_MOUSE_SYSTEM_HEX =
  "440099033c003c0006040101010100010000f0010000000000000000000000000000000000000000000000000000000000000000000000000000000000000049";
const CAPTURED_BUTTON_REPLIES_HEX: ReadonlyArray<readonly [number, string, string]> = [
  [0, "Left Click", "43008603000100f000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000e4"],
  [1, "Right Click", "43008603010100f100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000e2"],
  [2, "Middle Click", "43008603020100f200000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000e0"],
  [3, "Forward", "43008603030100f400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000dd"],
  [4, "Back", "43008603040100f300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000dd"],
  [10, "Scroll Up", "430086030a0100f801000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000d1"],
  [11, "Scroll Down", "430086030b0100f8ff000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000d2"],
];

test("builds read requests matching captured TX bytes and verifies 0xA1 checksums", () => {
  assert.equal(
    toHex(darmosharkBuildCommand(DARMOSHARK_COMMAND.version, [], false)),
    "00008100" + "00".repeat(59) + "20",
  );
  assert.equal(
    toHex(darmosharkBuildCommand(DARMOSHARK_COMMAND.status, [], false)),
    "01008101" + "00".repeat(59) + "1e",
  );
  assert.equal(
    toHex(darmosharkBuildCommand(DARMOSHARK_COMMAND.version, [], true)),
    "40008100" + "00".repeat(59) + "e0",
  );
  assert.equal(
    toHex(darmosharkBuildCommand(DARMOSHARK_COMMAND.status, [], true)),
    "41008101" + "00".repeat(59) + "de",
  );
  assert.equal(
    toHex(darmosharkBuildCommand(DARMOSHARK_COMMAND.readSensor, [], true)),
    "44008101" + "00".repeat(59) + "db",
  );
  assert.equal(
    toHex(darmosharkBuildCommand(DARMOSHARK_COMMAND.readSystem, [], true)),
    "44008303" + "00".repeat(59) + "d7",
  );
  assert.equal(
    toHex(darmosharkEncodeButtonRead(0, true)),
    "4300820300" + "00".repeat(58) + "d9",
  );

  for (const rawHex of [
    CAPTURED_RECEIVER_HIBERNATE_HEX,
    CAPTURED_RECEIVER_STATUS_AWAKE_HEX,
    CAPTURED_MOUSE_POWER_HEX,
    CAPTURED_RECEIVER_VERSION_HEX,
    CAPTURED_MOUSE_VERSION_HEX,
    CAPTURED_MOUSE_SENSOR_HEX,
    CAPTURED_MOUSE_SYSTEM_HEX,
  ]) {
    assert.equal(darmosharkVerifyChecksum(hex(rawHex)), true);
  }
});

test("decodes both sleeping and awake receiver status captures for Darmoshark M5 V2", () => {
  const sleeping = darmosharkDecodeStatus(hex(CAPTURED_RECEIVER_HIBERNATE_HEX));
  assert.deepEqual(sleeping, {
    online: false,
    maxPollingRateCount: 6,
    pairedVendorId: DARMOSHARK_VENDOR_ID,
    pairedProductId: 0x0808,
    chargeState: 0,
    batteryPercent: 0,
    profileIndex: 0,
  });

  const awake = darmosharkDecodeStatus(hex(CAPTURED_RECEIVER_STATUS_AWAKE_HEX));
  assert.deepEqual(awake, {
    online: true,
    maxPollingRateCount: 6,
    pairedVendorId: DARMOSHARK_VENDOR_ID,
    pairedProductId: 0x0808,
    chargeState: 0,
    batteryPercent: 72,
    profileIndex: 0,
  });

  const routed = darmosharkDecodeStatus(hex(CAPTURED_MOUSE_POWER_HEX));
  assert.equal(routed.online, true);
  assert.equal(routed.batteryPercent, 72);
  assert.equal(routed.profileIndex, 0);
});

test("decodes receiver and mouse BCD firmware versions from captured replies", () => {
  const receiverVer = darmosharkDecodeVersion(hex(CAPTURED_RECEIVER_VERSION_HEX));
  assert.equal(receiverVer.firmware, "v1.1.9");
  assert.equal(receiverVer.mcu2Firmware, "v1.2.6");
  assert.equal(receiverVer.pairedVendorId, 0x1915);
  assert.equal(receiverVer.pairedProductId, 0x0808);

  const mouseVer = darmosharkDecodeVersion(hex(CAPTURED_MOUSE_VERSION_HEX));
  assert.equal(mouseVer.firmware, "v1.0.6");
  assert.equal(mouseVer.mcu2Firmware, null);
  assert.equal(mouseVer.pairedVendorId, 0x1915);
  assert.equal(mouseVer.pairedProductId, 0x0808);
});

test("decodes captured M5 V2 sensor block and round-trips all three Esports power modes", () => {
  const sensor = darmosharkDecodeSensor(hex(CAPTURED_MOUSE_SENSOR_HEX));
  assert.equal(sensor.angleSnapping, false);
  assert.equal(sensor.rippleControl, false);
  assert.equal(sensor.motionSync, true);
  assert.equal(sensor.powerMode, "Overclocked Gaming Mode");
  assert.deepEqual(sensor.reserved, [1, 0]);
  assert.equal(sensor.lodCode, 1);
  assert.equal(sensor.angleTuning, 0);
  assert.equal(sensor.activeStage, 1);
  assert.equal(sensor.stageCount, 2);
  assert.deepEqual(sensor.stages, [
    [3600, 3600],
    [750, 750],
    [0, 0],
    [0, 0],
    [0, 0],
  ]);
  assert.deepEqual(sensor.colors.slice(0, 9), [255, 0, 255, 0, 255, 0, 255, 255, 255]);

  for (const [mode, expectedFull, expectedMax] of [
    ["Off", 0, 0],
    ["Esports Mode", 1, 0],
    ["Overclocked Gaming Mode", 0, 1],
  ] as const) {
    const encoded = darmosharkEncodeSensor({ ...sensor, powerMode: mode, angleTuning: -15 }, true);
    assert.equal(encoded[0], 0x44);
    assert.equal(encoded[2], 0xbc);
    assert.equal(encoded[3], 0x02);
    assert.equal(encoded[7], expectedFull);
    assert.equal(encoded[8], expectedMax);
    assert.equal(darmosharkVerifyChecksum(encoded), true);

    const simulatedReply = encoded.slice();
    simulatedReply[2] = 0xb6;
    simulatedReply[3] = 0x01;
    const decoded = darmosharkDecodeSensor(simulatedReply);
    assert.equal(decoded.powerMode, mode);
    assert.equal(decoded.angleTuning, -15);
    assert.deepEqual(decoded.reserved, [1, 0]);
    assert.deepEqual(decoded.stages.slice(0, 2), [[3600, 3600], [750, 750]]);
  }
});

test("decodes captured M5 V2 system block and preserves pass-through RF/wake bytes", () => {
  const system = darmosharkDecodeSystem(hex(CAPTURED_MOUSE_SYSTEM_HEX));
  assert.equal(system.sleepSeconds, 60);
  assert.equal(system.bleSleepSeconds, 60);
  assert.equal(system.pollingRateHz, 8000);
  assert.equal(system.debounceMs, 4);
  assert.deepEqual(system.reserved, [1, 1, 1, 1, 0, 1, 0, 0, 0xf0, 1]);

  for (const rate of DARMOSHARK_POLLING_RATES) {
    assert.equal(darmosharkDecodePollingRateByte(darmosharkEncodePollingRateByte(rate)), rate);
  }
  assert.equal(darmosharkEncodePollingRateByte(125), 0);
  assert.equal(darmosharkEncodePollingRateByte(500), 2);
  assert.equal(darmosharkEncodePollingRateByte(8000), 6);

  const encoded = darmosharkEncodeSystem({ ...system, pollingRateHz: 1000, debounceMs: 2 }, true);
  assert.equal(encoded[0], 0x44);
  assert.equal(encoded[2], 0x90);
  assert.equal(encoded[3], 0x04);
  assert.equal(darmosharkVerifyChecksum(encoded), true);

  const simulatedReply = encoded.slice();
  simulatedReply[2] = 0x99;
  simulatedReply[3] = 0x03;
  const roundTrip = darmosharkDecodeSystem(simulatedReply);
  assert.equal(roundTrip.pollingRateHz, 1000);
  assert.equal(roundTrip.debounceMs, 2);
  assert.deepEqual(roundTrip.reserved, [1, 1, 1, 1, 0, 1, 0, 0, 0xf0, 1]);
});

test("decodes all seven captured M5 V2 button replies and encodes button/profile/save packets", () => {
  for (const [index, expectedLabel, rawHex] of CAPTURED_BUTTON_REPLIES_HEX) {
    const code = darmosharkDecodeButtonReply(hex(rawHex), index);
    assert.equal(darmosharkButtonLabel(code), expectedLabel);
  }
  assert.equal(darmosharkButtonLabel([0x09, 0x00, 0x01, 0x00]), "Macro");
  assert.equal(darmosharkButtonLabel([0x00, 0x04, 0x00, 0x00]), "Custom");

  const forwardCode = DARMOSHARK_BUTTON_ACTIONS.find(([label]) => label === "Forward")![1];
  const writeBtn = darmosharkEncodeButtonWrite(3, forwardCode, true);
  assert.equal(writeBtn[0], 0x43);
  assert.equal(writeBtn[2], 0x85);
  assert.equal(writeBtn[3], 0x04);
  assert.equal(writeBtn[4], 3);
  assert.deepEqual(Array.from(writeBtn.slice(5, 9)), [0x01, 0x00, 0xf4, 0x00]);
  assert.equal(darmosharkVerifyChecksum(writeBtn), true);

  const switchProf = darmosharkEncodeProfileSwitch(2, true);
  assert.equal(switchProf[0], 0x42);
  assert.equal(switchProf[2], 0x82);
  assert.equal(switchProf[3], 0x02);
  assert.equal(switchProf[4], 2);
  assert.equal(darmosharkVerifyChecksum(switchProf), true);

  const save = darmosharkEncodeSave(true);
  assert.equal(save[0], 0x4a);
  assert.equal(save[2], 0x81);
  assert.equal(save[3], 0x01);
  assert.equal(darmosharkVerifyChecksum(save), true);
});

test("rejects invalid polling rates, angle bounds, and profile indices", () => {
  assert.throws(() => darmosharkEncodePollingRateByte(250), RangeError);
  assert.throws(() => darmosharkDecodePollingRateByte(9), RangeError);
  assert.throws(() => darmosharkEncodeProfileSwitch(5), RangeError);
  const sensor = darmosharkDecodeSensor(hex(CAPTURED_MOUSE_SENSOR_HEX));
  assert.throws(() => darmosharkEncodeSensor({ ...sensor, angleTuning: 45 }), RangeError);
});
