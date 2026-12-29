import assert from "node:assert/strict";
import test from "node:test";

import {
  LINGBAO_M1_PRO_CMD,
  LINGBAO_M1_PRO_DEFAULT_DPI_COLORS,
  LINGBAO_M1_PRO_DEFAULT_DPI_STAGES,
  LINGBAO_M1_PRO_REPORT_ID,
  LINGBAO_M1_PRO_REPORT_SIZE,
  lingbaoBuildFrame,
  lingbaoBuildGetDeviceInfoRequest,
  lingbaoBuildResetRequest,
  lingbaoBuildSetAngleSnapRequest,
  lingbaoBuildSetDebounceRequest,
  lingbaoBuildSetDpiColorsRequest,
  lingbaoBuildSetDpiRequest,
  lingbaoBuildSetLodRequest,
  lingbaoBuildSetMacroFrames,
  lingbaoBuildSetMotionSyncRequest,
  lingbaoBuildSetPollingRateRequest,
  lingbaoBuildSetRippleRequest,
  lingbaoBuildSetSleepRequest,
  lingbaoDecodeDeviceInfo,
  lingbaoEncodeMacroSteps,
  lingbaoMacroBindingCode,
  lingbaoMacroBindingSlot,
  lingbaoParseResponse,
} from "./sprime.ts";

test("lingbaoBuildFrame formats CDevSprime 33-byte header", () => {
  const frame = lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_POLLING_RATE,
    wired: true,
    seq: 7,
    packageIndex: 0,
    totalPackages: 1,
    payload: new Uint8Array([0x02]),
  });

  assert.equal(frame.length, LINGBAO_M1_PRO_REPORT_SIZE);
  assert.equal(frame[0], LINGBAO_M1_PRO_REPORT_ID);
  assert.equal(frame[1], 1);
  assert.equal(frame[2], LINGBAO_M1_PRO_CMD.SET_POLLING_RATE);
  assert.equal(frame[3], 0);
  assert.equal(frame[4], 7);
  assert.equal(frame[5], 0x01); // pkgIdx=0 (high nibble), totalPkg=1 (low nibble)
  assert.equal(frame[6], 1);
  assert.equal(frame[7], 0x02);

  const singleDefault = lingbaoBuildFrame({
    cmd: LINGBAO_M1_PRO_CMD.SET_POLLING_RATE,
    wired: true,
    payload: new Uint8Array([0x02]),
  });
  assert.equal(singleDefault[5], 0x01);
});

test("lingbaoBuildGetDeviceInfoRequest sets cmd=0x30, pkgIdx=0, totalPkg=1", () => {
  const frame = lingbaoBuildGetDeviceInfoRequest(false, 3);
  assert.equal(frame[0], 0x0f);
  assert.equal(frame[1], 0x00);
  assert.equal(frame[2], 0x30);
  assert.equal(frame[4], 0x03);
  assert.equal(frame[5], 0x01);
  assert.equal(frame[6], 0x00);
});

test("lingbaoDecodeDeviceInfo handles 33-byte and 32-byte replies", () => {
  const reply = new Uint8Array(33);
  reply[0] = 0x0f;
  reply[3] = 0x00; // OK
  // payload starts at offset 7
  reply.set([0x4d, 0x35, 0x33, 0x36], 7); // M536
  reply[7 + 4] = 0x01;
  reply[7 + 5] = 0x06; // firmware 0x0106
  reply[7 + 8] = 0x25; // sensorCode
  reply[7 + 9] = 0x20; // stage 2 -> 0-based index 1
  reply[7 + 10] = 0x01; // 1000 Hz
  reply[7 + 11] = 85; // 85% battery
  reply[7 + 12] = 1; // charging
  reply[7 + 14] = 1; // online

  const full = lingbaoDecodeDeviceInfo(reply);
  assert.deepEqual(full, {
    firmwareVersion: 0x0106,
    sensorCode: 0x25,
    activeDpiStage: 1,
    pollingRateHz: 1000,
    batteryPercent: 85,
    charging: true,
    online: true,
  });

  const stripped = lingbaoDecodeDeviceInfo(reply.subarray(1));
  assert.deepEqual(stripped, full);

  const busy = reply.slice();
  busy[3] = 0x01;
  assert.equal(lingbaoParseResponse(busy)?.status, 1);
  assert.equal(lingbaoDecodeDeviceInfo(busy), null);
});

test("lingbaoDecodeDeviceInfo refuses replies that do not identify as M536", () => {
  assert.equal(lingbaoDecodeDeviceInfo(new Uint8Array(33)), null);

  const other = new Uint8Array(33);
  other[0] = 0x0f;
  other.set([0x4d, 0x39, 0x39, 0x39, 0x01, 0x06, 0, 0, 0x25, 0x20, 0x01, 85, 0, 0, 1], 7);
  assert.equal(lingbaoDecodeDeviceInfo(other), null);
});

test("lingbaoBuildSetDpiRequest encodes stages, bitmask, and LE16 DPIs", () => {
  const frame = lingbaoBuildSetDpiRequest({
    stages: LINGBAO_M1_PRO_DEFAULT_DPI_STAGES,
    activeStage: 1,
    wired: true,
  });
  assert.equal(frame[2], LINGBAO_M1_PRO_CMD.SET_DPI);
  assert.equal(frame[6], 18);
  assert.equal(frame[7], 0x24); // activeStage=1 -> 1-based stage 2, count=4
  assert.equal(frame[8], 0x0f); // (1 << 4) - 1
  assert.equal(frame[9] | (frame[10] << 8), 5); // 600 DPI -> index 5
  assert.equal(frame[11] | (frame[12] << 8), 11); // 1200 DPI -> index 11
  assert.equal(frame[13] | (frame[14] << 8), 23); // 2400 DPI -> index 23
  assert.equal(frame[15] | (frame[16] << 8), 47); // 4800 DPI -> index 47

  assert.throws(
    () => lingbaoBuildSetDpiRequest({ stages: [550], activeStage: 0, wired: true }),
    /Unsupported Lingbao M1 Pro DPI/,
  );
});

test("lingbaoBuildSetDpiColorsRequest encodes RGB triplets", () => {
  const frame = lingbaoBuildSetDpiColorsRequest({
    colors: LINGBAO_M1_PRO_DEFAULT_DPI_COLORS,
    wired: true,
  });
  assert.equal(frame[2], LINGBAO_M1_PRO_CMD.SET_DPI_COLOR);
  assert.equal(frame[6], 24);
  assert.deepEqual([...frame.subarray(7, 19)], [
    255, 0, 0,
    255, 255, 0,
    0, 255, 0,
    0, 0, 255,
  ]);
});

test("lingbao setting encoders map polling rate, debounce, LOD, sleep, and toggles", () => {
  assert.equal(lingbaoBuildSetPollingRateRequest(125, true)[7], 0x08);
  assert.equal(lingbaoBuildSetPollingRateRequest(250, true)[7], 0x04);
  assert.equal(lingbaoBuildSetPollingRateRequest(500, true)[7], 0x02);
  assert.equal(lingbaoBuildSetPollingRateRequest(1000, true)[7], 0x01);
  assert.throws(() => lingbaoBuildSetPollingRateRequest(333, true), /Unsupported polling rate/);

  assert.equal(lingbaoBuildSetDebounceRequest(8, true)[7], 8);
  assert.throws(() => lingbaoBuildSetDebounceRequest(5, true), /Unsupported debounce/);

  const lod1 = lingbaoBuildSetLodRequest(1, true);
  assert.equal(lod1[7], 2);
  assert.equal(lod1[8], 0);
  assert.equal(lingbaoBuildSetLodRequest(2, true)[7], 3);

  const sleep = lingbaoBuildSetSleepRequest(10, true, false);
  assert.equal(sleep[7], 10);
  assert.equal(sleep[8], 1);

  assert.equal(lingbaoBuildSetRippleRequest(true, true)[7], 1);
  assert.equal(lingbaoBuildSetAngleSnapRequest(false, true)[7], 0);
  assert.equal(lingbaoBuildSetMotionSyncRequest(true, true)[7], 1);
  assert.equal(lingbaoBuildResetRequest(true)[7], 0xff);
});

test("lingbao macro encoder and chunker match CDevSprime SetMacro", () => {
  const encoded = lingbaoEncodeMacroSteps([
    { delayMs: 50, event: { type: "keyDown", hidUsage: 0x04 } }, // A down, 50ms -> type=3, down(bit7=0) -> 0x30, 0x32, 0x04
    { delayMs: 20, event: { type: "keyUp", hidUsage: 0x04 } }, // A up, 20ms -> type=3, up(bit7=1) -> 0xB0, 0x14, 0x04
    { delayMs: 10, event: { type: "keyDown", hidUsage: 0xe0 } }, // LCtrl down -> type=2, down(bit7=0) -> 0x20, 0x0A, 0x01
    { delayMs: 15, event: { type: "mouseDown", hidUsage: 1 } }, // Left mouse down -> type=1, down(bit7=0) -> 0x10, 0x0F, 0x01
  ]);
  assert.deepEqual([...encoded], [
    0x30, 0x32, 0x04,
    0xb0, 0x14, 0x04,
    0x20, 0x0a, 0x01,
    0x10, 0x0f, 0x01,
  ]);

  // 10 actions = 30 bytes + 1 slot byte = 31 bytes -> 2 frames (26 + 5)
  const tenSteps = Array.from({ length: 10 }, (_, idx) => ({
    delayMs: 10,
    event: { type: idx % 2 === 0 ? "keyDown" as const : "keyUp" as const, hidUsage: 0x04 },
  }));
  const frames = lingbaoBuildSetMacroFrames(2, tenSteps, true, 4);
  assert.equal(frames.length, 2);
  assert.equal(frames[0]![2], LINGBAO_M1_PRO_CMD.SET_MACRO);
  assert.equal(frames[0]![4], 4);
  assert.equal(frames[0]![5], 0x02); // pkgIdx=0 (high nibble), total=2 (low nibble)
  assert.equal(frames[0]![6], 26);
  assert.equal(frames[0]![7], 3); // slot 2 -> 1-based buffer ID 3

  assert.equal(frames[1]![4], 5);
  assert.equal(frames[1]![5], 0x12); // pkgIdx=1 (high nibble), total=2 (low nibble)
  assert.equal(frames[1]![6], 5);

  const binding = lingbaoMacroBindingCode(3, "repeat", 2);
  assert.deepEqual(binding, [0xa0, 0x24, 2]);
  assert.equal(lingbaoMacroBindingSlot(binding), 3);
});
