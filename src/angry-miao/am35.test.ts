import assert from "node:assert/strict";
import { it } from "node:test";
import {
  AM30R2_KEY_OFFSET,
  AM35_CMD,
  AM35_NV_DPI_COLOR,
  am35ColorFromHue,
  am35DecodeBattery,
  am35DecodeButtonAction,
  am35DecodeDpi,
  am35DecodeFpsMode,
  am35DecodeNvData,
  am35DecodeReceiverLight,
  am35DecodeSleep,
  am35DecodeStoredColor,
  am35DecodeVersion,
  am35EncodeButtonAction,
  am35EncodeDpiStage,
  am35EncodeNvRead,
  am35EncodeReceiverLight,
  am35EncodeReportRate,
  am35EncodeSleep,
  am35Frame,
  am35HueFromColor,
  am35IsReceiver,
  am35ParseFrames,
  am35Product,
  am35ReportChunk,
  am35Reports,
  ANGRY_MIAO_BUTTON_ACTION_LABELS,
  AM35_BUTTON_ACTIONS,
} from "./index.ts";

const hex = (bytes: ArrayLike<number>) => Buffer.from(Array.from(bytes)).toString("hex");

it("frames a RACE command as the vendor app does", () => {
  // The vendor's own example: set the report rate to 1000 Hz.
  assert.equal(hex(am35Frame(AM35_CMD.SET_REPORT_RATE, am35EncodeReportRate(1000))), "055a04001030e803");
  // The firmware version read carries one zero byte; a report is [frame length, device id, frame], padded to 61.
  const [report] = am35Reports(0, am35Frame(AM35_CMD.GET_VERSION, [0]));
  assert.equal(report.length, 61);
  assert.equal(hex(report.subarray(0, 9)), "0700055a0300071c00");
  assert.ok(report.subarray(9).every((b) => b === 0));
});

it("refuses every command it does not implement", () => {
  // Factory reset, firmware start, clear bonding, reboot and stored-colour writes.
  for (const command of [0x30ce, 0x1c08, 0x306b, 0x1101, 0x0a0d, 0x30c0]) {
    assert.throws(() => am35Frame(command), /not one this driver sends/, `0x${command.toString(16)}`);
  }
});

it("splits a long frame into 59-byte chunks and finds frames in a reply", () => {
  const frame = am35Frame(AM35_CMD.GET_DPI, new Array(60).fill(1));
  const reports = am35Reports(0x80, frame);
  assert.deepEqual(reports.map((r) => [r[0], r[1]]), [[59, 0x80], [7, 0x80]]);
  const two = [...am35Frame(AM35_CMD.GET_LOD), ...am35Frame(AM35_CMD.GET_REPORT_RATE)];
  assert.deepEqual(am35ParseFrames(two).map((f) => f.command), [AM35_CMD.GET_LOD, AM35_CMD.GET_REPORT_RATE]);
  // A browser that keeps the report id in front of a 62-byte read.
  const withId = [0x14, 3, 0, 9, 8, 7, ...new Array(56).fill(0)];
  assert.deepEqual(am35ReportChunk(0x14, withId), [9, 8, 7]);
  assert.deepEqual(am35ReportChunk(0x14, withId.slice(1)), [9, 8, 7]);
});

it("routes the .97 and .100R2 ids as the vendor app does", () => {
  const either = am35Product(0x0e8d, 0x0880)!;
  assert.equal(either.family, "am35");
  assert.equal(am35IsReceiver(either, "AM Infinity .97"), false);
  assert.equal(am35IsReceiver(either, "AM INFINITY 2.4G Dongle"), true);
  assert.equal(am35IsReceiver(am35Product(0x0e8d, 0x0703)!, "anything"), true);
  assert.equal(am35Product(0x0e8d, 0x0881)?.family, "am30r2");
  assert.equal(am35IsReceiver(am35Product(0x0e8d, 0x0704)!, undefined), true);
  assert.equal(am35Product(0x35a1, 0x0035)?.family, "am35");
  assert.equal(am35Product(0x0e8d, 0x0882), undefined);
});

it("encodes sleep as three parts per link plus the vendor's fixed tail", () => {
  assert.deepEqual(
    am35EncodeSleep(30, 600),
    [10, 0, 10, 0, 10, 0, 0, 0, 200, 0, 200, 0, 200, 0, 0, 0, 60, 0, 30, 0, 60, 0, 30, 0],
  );
  // Never is 65535, split 21845 three ways.
  assert.deepEqual(am35EncodeSleep(0, 15).slice(0, 6), [0x55, 0x55, 0x55, 0x55, 0x55, 0x55]);
  assert.deepEqual(am35DecodeSleep([0, ...am35EncodeSleep(0, 600)]), { seconds24g: 0, secondsBt: 600 });
  assert.deepEqual(am35DecodeSleep(am35EncodeSleep(61, 3600)), { seconds24g: 61, secondsBt: 3600 });
  assert.deepEqual(am35DecodeSleep(am35EncodeSleep(768, 600)), { seconds24g: 768, secondsBt: 600 });
});

it("decodes the DPI table with its eight slots and colours", () => {
  const xs = [400, 800, 1600, 3200, 6400, 12800, 800, 800];
  const payload = [0, 6, 2, ...xs.flatMap((x) => [x & 0xff, x >> 8]), ...xs.flatMap((x) => [x & 0xff, x >> 8]),
    ...xs.flatMap(() => [0xff, 0x00, 0x00])];
  const table = am35DecodeDpi(payload);
  assert.equal(table.count, 6);
  assert.equal(table.activeIndex, 2);
  assert.equal(table.stages.length, 8);
  assert.deepEqual(table.stages[3], { x: 3200, y: 3200, color: "#ff0000" });
  assert.deepEqual(am35EncodeDpiStage(2, 1600, 800), [2, 0x40, 0x06, 0x20, 0x03]);
});

it("treats a DPI reply too short for its X and Y fields as no stages", () => {
  assert.equal(am35DecodeDpi([0, 1, 0]).count, 0);
  assert.equal(am35DecodeDpi([0, 1, 0, 0x20, 0x03]).count, 0);
  const one = am35DecodeDpi([0, 1, 0, 0x20, 0x03, 0x40, 0x06]);
  assert.equal(one.count, 1);
  assert.deepEqual(one.stages, [{ x: 800, y: 1600, color: null }]);
});

it("decodes battery, Blast Mode and version replies", () => {
  assert.deepEqual(am35DecodeBattery([0, 1, 86, 0, 0, 0, 0]), { percent: 86, charging: true });
  assert.deepEqual(am35DecodeBattery([1, 0, 86]), { percent: null, charging: false });
  assert.equal(am35DecodeFpsMode([0, 1]), true);
  assert.equal(am35DecodeFpsMode([1]), true);
  assert.equal(am35DecodeVersion([0, ...Buffer.from("AM35 v1.0.12")]), "v1.0.12");
  assert.equal(am35DecodeVersion([0]), null);
});

it("reads stored data only from the address it asked for", () => {
  assert.deepEqual(am35EncodeNvRead(AM35_NV_DPI_COLOR + 1), [0x22, 0x62, 0xe8, 0x03]);
  const record = [0, 0x22, 0x62, 7, 0, 1, 2, 3, 4, 0x12, 0x34, 0x56];
  assert.equal(am35DecodeStoredColor(am35DecodeNvData(record, AM35_NV_DPI_COLOR + 1)!), "#123456");
  assert.equal(am35DecodeNvData(record, AM35_NV_DPI_COLOR), null);
});

it("maps every OpenMouse button action both ways", () => {
  assert.deepEqual(AM35_BUTTON_ACTIONS.map(([label]) => label), ANGRY_MIAO_BUTTON_ACTION_LABELS);
  for (const label of ANGRY_MIAO_BUTTON_ACTION_LABELS) {
    const command = am35EncodeButtonAction(4, label)!;
    assert.deepEqual(am35DecodeButtonAction([0, ...command]), { keyId: 4, action: label });
  }
  assert.deepEqual(am35EncodeButtonAction(2, "Volume Up"), [2, 6, 0xe9, 0, 0, 0]);
  assert.equal(am35DecodeButtonAction([0, 3, 8, ...new Array(18).fill(0)])?.action, "Custom", "a macro");
  assert.equal(AM30R2_KEY_OFFSET + 1, 0xf0);
  assert.equal(AM30R2_KEY_OFFSET + 7, 0xf6);
});

it("round-trips the receiver light on the vendor's hue wheel", () => {
  assert.equal(am35HueFromColor("#ff0000"), 0);
  assert.equal(am35HueFromColor("#00ff00"), 510);
  assert.equal(am35HueFromColor("#0000ff"), 1020);
  assert.equal(am35ColorFromHue(765), "#00ffff");
  const light = { enabled: true, effect: 2, hues: [510, 0, 1020] as [number, number, number], saturations: [96, 100, 50] as [number, number, number], speed: 10, brightness: 240 };
  const bytes = am35EncodeReceiverLight(light);
  assert.deepEqual(bytes, [1, 2, 0x01, 0xfe, 96, 0, 0, 100, 0x03, 0xfc, 50, 90, 240]);
  assert.deepEqual(am35DecodeReceiverLight(bytes), light);
});
