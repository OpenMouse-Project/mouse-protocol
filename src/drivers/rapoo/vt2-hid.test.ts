import assert from "node:assert/strict";
import { test } from "node:test";
import { createSupportedClient } from "../registry.ts";
import { RAPOO_HID_FILTERS } from "../vendors.ts";
import { RapooVt2HidClient } from "./vt2-hid.ts";

const profile = 2;
const offset = 0x400 * profile;

function mockDevice(productId: number, usage = 2) {
  const memory = new Uint8Array(0x2200);
  const collection = { usagePage: 0xff00, usage, children: [], inputReports: [], outputReports: [], featureReports: [] };
  const sent: number[][] = [];
  let listener: ((event: HIDInputReportEvent) => void) | undefined;
  let pending: number[] | undefined;
  let busy = false;
  let dropWriteAt: number | undefined;
  let short = false;
  let prefixed = false;
  const device = {
    vendorId: 0x24ae,
    productId,
    productName: "Gaming Receiver",
    collections: [collection],
    opened: false,
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendReport(reportId: number, source: ArrayBuffer) {
      assert.equal(reportId, 6);
      assert.equal(pending, undefined, "a second command must wait for the first reply");
      pending = [...new Uint8Array(source)];
      sent.push(pending);
      busy = true;
    },
    async receiveFeatureReport(reportId: number) {
      assert.equal(reportId, 8);
      if (busy) {
        busy = false;
        return new DataView(Uint8Array.from(prefixed ? [8, 2] : [2]).buffer);
      }
      if (short) {
        pending = undefined;
        return new DataView(Uint8Array.from(prefixed ? [8, 1, 0, 0, 0] : [1, 0, 0]).buffer);
      }
      const [, cmd, length, a, b, c, d, ...data] = pending!;
      pending = undefined;
      const address = (a | b << 8 | c << 16 | d << 24) >>> 0;
      const answer = new Uint8Array(32);
      answer[1] = 1;
      if (cmd === 0xa4) answer.set(memory.subarray(address, address + length), 5);
      if (cmd === 0xa5 && address !== dropWriteAt) memory.set(data, address);
      answer[0] = 8;
      return prefixed ? new DataView(answer.buffer) : new DataView(answer.buffer, 1, 31);
    },
    addEventListener(_: string, callback: (event: HIDInputReportEvent) => void) { listener = callback; },
    removeEventListener(_: string, callback: (event: HIDInputReportEvent) => void) {
      assert.equal(listener, callback);
      listener = undefined;
    },
  };
  memory[0x10c] = profile;
  memory.set([0x84, 0x55, 1, 0x66, 3, 1], 0x880 + offset);
  memory.set([0x90, 1, 0x20, 3, 0x40, 6], 0x888 + offset);
  memory.set([0x90, 1, 0x84, 3, 0xa4, 6], 0x8c8 + offset);
  memory[0x896 + offset] = 2;
  memory[0x898 + offset] = 1;
  memory.set([4, 8, 5, 0xa2, 0xf8], 0x8c0 + offset);
  return {
    device: device as unknown as HIDDevice,
    memory,
    sent,
    dropWrite(address: number) { dropWriteAt = address; },
    shortReplies(enabled: boolean) { short = enabled; },
    prefixReplies(enabled: boolean) { prefixed = enabled; },
    notify(percent: number) {
      const data = new DataView(Uint8Array.of(0, 0, 0, 0, 0, 0, 0, percent).buffer);
      listener?.({ reportId: 7, data } as HIDInputReportEvent);
    },
  };
}

test("the registry and picker select only the original VT2 configuration collection", () => {
  for (const productId of [0x4622, 0x1422]) {
    assert.ok(createSupportedClient(mockDevice(productId).device) instanceof RapooVt2HidClient);
    assert.equal(createSupportedClient(mockDevice(productId, 0x0e).device), null);
    assert.deepEqual(RAPOO_HID_FILTERS.find((filter) => filter.productId === productId),
      { vendorId: 0x24ae, productId, usagePage: 0xff00, usage: 2 });
  }
  for (const otherPid of [0x4623, 0x1423, 0x4668, 0x1468]) {
    assert.equal(createSupportedClient(mockDevice(otherPid).device), null);
  }
});

for (const [productId, link, connectionType] of [[0x4622, 0xff, "Wired"], [0x1422, 0xa5, "Wireless"]] as const) {
  test(`reads live settings on the ${connectionType} configuration path`, async () => {
    const mock = mockDevice(productId);
    const client = new RapooVt2HidClient(mock.device);
    const status = await client.readStatus();
    assert.deepEqual(mock.sent[0], [link, 0xa4, 1, 0x0c, 1, 0, 0]);
    assert.deepEqual(mock.sent[1], [link, 0xa4, 6, 0x80, 0x10, 0, 0]);
    assert.equal(status.name, "Rapoo VT2");
    assert.equal(status.connectionType, connectionType);
    assert.equal(status.ui?.settingsReady, true);
    assert.equal(status.dpi, 800);
    assert.deepEqual(status.dpiStages, [400, 800, 1600]);
    assert.deepEqual(status.dpiStagesY, [400, 900, 1700]);
    assert.equal(status.activeDpiStage, 1);
    assert.equal(status.pollingRateHz, 2000);
    assert.equal(status.debounceMs, 4);
    assert.equal(status.sleepTimeout, 300);
    assert.equal(status.angleTuning, -8);
    mock.notify(73);
    assert.equal((await client.readStatus()).batteryPercent, 73);
    await client.close();
    mock.notify(75);
    assert.equal((await client.readStatus()).batteryPercent, null);
  });

  test(`reads and verifies writes with report IDs on the ${connectionType} path`, async () => {
    const mock = mockDevice(productId);
    mock.prefixReplies(true);
    const client = new RapooVt2HidClient(mock.device);
    const before = await client.readStatus();
    assert.equal(before.ui?.settingsReady, true);
    assert.deepEqual(before.dpiStages, [400, 800, 1600]);

    await client.setDpi(1200, 1250);
    await client.setPollingRate(1000);
    await client.setDebounceTime(6);
    await client.setSleepTimeout(600);
    await client.setMotionSync(false);
    await client.setAngleTuning(-5);
    await client.close();

    const after = await new RapooVt2HidClient(mock.device).readStatus();
    assert.equal(after.dpi, 1200);
    assert.deepEqual(after.dpiStagesY, [400, 1250, 1700]);
    assert.equal(after.pollingRateHz, 1000);
    const rateAddress = 0x880 + offset;
    assert.deepEqual(
      mock.sent.filter((frame) => frame[1] === 0xa5 && (frame[3]! | frame[4]! << 8) === rateAddress).map((frame) => frame.slice(7)),
      [[0x01]],
    );
    assert.equal(after.debounceMs, 6);
    assert.equal(after.sleepTimeout, 600);
    assert.equal(after.motionSync, false);
    assert.equal(after.angleTuning, -5);
  });
}

test("serializes verified writes and preserves neighboring state", async () => {
  const mock = mockDevice(0x1422);
  const client = new RapooVt2HidClient(mock.device);
  await Promise.all([
    client.setDpiStageAxes(1, 1200, 1250),
    client.setPollingRate(4000),
    client.setAngleSnapping(false),
    client.setRippleControl(true),
    client.setDebounceTime(6),
    client.setSleepTimeout(600),
  ]);
  const status = await client.readStatus();
  assert.equal(status.dpi, 1200);
  assert.deepEqual(status.dpiStagesY, [400, 1250, 1700]);
  assert.equal(status.pollingRateHz, 4000);
  assert.equal(mock.memory[0x881 + offset], 0x55);
  assert.equal(mock.memory[0x8c1 + offset], 8);
  assert.equal(mock.memory[0x8c3 + offset], 0xa1);
  assert.equal(status.sleepTimeout, 600);

  await client.setDpiStageCount(4);
  assert.deepEqual((await client.readStatus()).dpiStagesY, [400, 1250, 1700, 1700]);
  await client.setActiveDpiStage(3);
  await client.setDpiStageCount(1);
  assert.equal((await client.readStatus()).activeDpiStage, 0);
  assert.deepEqual((await client.readStatus()).dpiStages, [400]);
});

test("rejects unverified writes, restores the other DPI axis, and can keep reading", async () => {
  const mock = mockDevice(0x4622);
  const client = new RapooVt2HidClient(mock.device);
  mock.dropWrite(0x8ca + offset);
  await assert.rejects(client.setDpiStageAxes(1, 1200, 1250), /did not verify/);
  await assert.rejects(client.setDpiStageAxes(1, 1201, 1250), /Unsupported Rapoo VT2 DPI/);
  assert.equal((await client.readStatus()).dpi, 800);
});

test("a truncated reply leaves controls pending until the device answers", async () => {
  const mock = mockDevice(0x1422);
  const client = new RapooVt2HidClient(mock.device);
  mock.prefixReplies(true);
  mock.shortReplies(true);
  const status = await client.readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.dpiStages, undefined);
  mock.shortReplies(false);
  assert.equal((await client.readStatus()).ui?.settingsReady, true);
});
