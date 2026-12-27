import assert from "node:assert/strict";
import test from "node:test";

import {
  LINGBAO_M1_PRO_CMD,
  LINGBAO_M1_PRO_REPORT_ID,
  LINGBAO_M1_PRO_VENDOR_ID,
  LINGBAO_M1_PRO_WIRED_PID,
  LINGBAO_M1_PRO_WIRELESS_PID,
} from "@openmouse/protocol/gearhub/sprime";
import { LingbaoM1ProHidClient } from "./sprime-hid.ts";

interface MockSentReport {
  reportId: number;
  data: Uint8Array;
}

function createMockDevice(
  productId: number,
  replyQueue: Uint8Array[],
): { device: HIDDevice; sent: MockSentReport[] } {
  const sent: MockSentReport[] = [];
  const device = {
    vendorId: LINGBAO_M1_PRO_VENDOR_ID,
    productId,
    opened: false,
    collections: [{
      usagePage: 0xff00,
      usage: 0x01,
      featureReports: [{ reportId: LINGBAO_M1_PRO_REPORT_ID }],
    }],
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendFeatureReport(reportId: number, data: BufferSource) {
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      sent.push({ reportId, data: view.slice() });
    },
    async receiveFeatureReport() {
      const next = replyQueue.shift() ?? new Uint8Array(33);
      return new DataView(next.buffer, next.byteOffset, next.byteLength);
    },
  } as unknown as HIDDevice;

  return { device, sent };
}

function makeInfoReply(options: {
  battery?: number;
  charging?: boolean;
  online?: boolean;
  stage?: number;
  status?: number;
} = {}): Uint8Array {
  const reply = new Uint8Array(33);
  reply[0] = LINGBAO_M1_PRO_REPORT_ID;
  reply[3] = options.status ?? 0x00;
  reply[7 + 0] = 0x02;
  reply[7 + 1] = 0x01;
  reply[7 + 4] = 0x25;
  reply[7 + 5] = ((options.stage ?? 2) & 0x0f) << 4;
  reply[7 + 7] = options.battery ?? 90;
  reply[7 + 8] = options.charging ? 1 : 0;
  reply[7 + 10] = options.online === false ? 0 : 1;
  return reply;
}

test("LingbaoM1ProHidClient.isSupported matches VID 0x088D wired/wireless with report 0x0F", () => {
  const { device: wired } = createMockDevice(LINGBAO_M1_PRO_WIRED_PID, []);
  const { device: wireless } = createMockDevice(LINGBAO_M1_PRO_WIRELESS_PID, []);
  assert.equal(LingbaoM1ProHidClient.isSupported(wired), true);
  assert.equal(LingbaoM1ProHidClient.isSupported(wireless), true);

  const wrongPid = { ...wired, productId: 0x9999 } as unknown as HIDDevice;
  assert.equal(LingbaoM1ProHidClient.isSupported(wrongPid), false);
});

test("LingbaoM1ProHidClient.readStatus decodes wireless battery, stage, and retries busy", async () => {
  const busy = makeInfoReply({ status: 1 });
  const ok = makeInfoReply({ battery: 75, charging: false, online: true, stage: 3 });
  const { device, sent } = createMockDevice(LINGBAO_M1_PRO_WIRELESS_PID, [busy, ok]);

  const client = new LingbaoM1ProHidClient(device);
  const status = await client.readStatus();

  assert.equal(status.brand, "Lingbao");
  assert.equal(status.name, "Lingbao M1 Pro");
  assert.equal(status.batteryPercent, 75);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 2400);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.reportId, LINGBAO_M1_PRO_REPORT_ID);
  assert.equal(sent[0]!.data[0], 0); // wireless
  assert.equal(sent[0]!.data[1], LINGBAO_M1_PRO_CMD.GET_DEVICE_INFO);
});

test("LingbaoM1ProHidClient setters emit expected CDevSprime commands", async () => {
  const ok = makeInfoReply();
  const { device, sent } = createMockDevice(LINGBAO_M1_PRO_WIRED_PID, [
    ok, ok, ok, ok, ok, ok, ok, ok,
  ]);
  const client = new LingbaoM1ProHidClient(device);

  await client.setPollingRate(1000);
  await client.setDebounceTime(10);
  await client.setLiftOffDistance("High");
  await client.setMotionSync(true);
  await client.setAngleSnapping(true);
  await client.setRippleControl(true);
  await client.setSleepTimeout(15 * 60);
  await client.setDpiStages([800, 1600], 1);

  assert.ok(client.getDpiOptions().includes(1200));
  assert.deepEqual([...client.getDebounceOptions()], [4, 6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000]);
  assert.ok(client.getSleepOptions().includes(300));

  assert.equal(sent[0]!.data[1], LINGBAO_M1_PRO_CMD.SET_POLLING_RATE);
  assert.equal(sent[0]!.data[6], 0x01);

  assert.equal(sent[1]!.data[1], LINGBAO_M1_PRO_CMD.SET_DEBOUNCE);
  assert.equal(sent[1]!.data[6], 10);

  assert.equal(sent[2]!.data[1], LINGBAO_M1_PRO_CMD.SET_LOD);
  assert.equal(sent[2]!.data[6], 3);

  assert.equal(sent[3]!.data[1], LINGBAO_M1_PRO_CMD.SET_MOTION_SYNC);
  assert.equal(sent[3]!.data[6], 1);

  assert.equal(sent[4]!.data[1], LINGBAO_M1_PRO_CMD.SET_ANGLE_SNAP);
  assert.equal(sent[5]!.data[1], LINGBAO_M1_PRO_CMD.SET_RIPPLE);
  assert.equal(sent[6]!.data[1], LINGBAO_M1_PRO_CMD.SET_SLEEP);
  assert.equal(sent[6]!.data[6], 15);

  assert.equal(sent[7]!.data[1], LINGBAO_M1_PRO_CMD.SET_DPI);
  assert.equal(sent[7]!.data[6], 0x22);
});

test("LingbaoM1ProHidClient setButtonMapping sends SET_KEY 0x04 and SET_MATRIX 0x01", async () => {
  const ok = makeInfoReply();
  const { device, sent } = createMockDevice(LINGBAO_M1_PRO_WIRED_PID, [
    ok, ok, ok, ok, ok, ok, ok,
  ]);
  const client = new LingbaoM1ProHidClient(device);

  await client.setButtonMapping("DPI", "Middle Click");
  assert.equal(sent[0]!.data[1], LINGBAO_M1_PRO_CMD.SET_KEY);
  assert.deepEqual([...sent[0]!.data.subarray(6, 10)], [5, 0x20, 0x04, 0x00]);
  assert.equal(sent[1]!.data[1], LINGBAO_M1_PRO_CMD.SET_MATRIX);
  assert.equal(sent[1]!.data[5], 18);
  assert.equal(client.getButtonMappings()["DPI"], "Middle Click");

  await client.setMacro(0, "Quick A", [
    { delayMs: 25, event: { type: "keyDown", hidUsage: 0x04 } },
    { delayMs: 10, event: { type: "keyUp", hidUsage: 0x04 } },
  ]);
  assert.equal(sent[2]!.data[1], LINGBAO_M1_PRO_CMD.SET_MACRO);
  assert.equal(sent[2]!.data[5], 7); // slot + 2 actions * 3 bytes
  assert.equal(sent[2]!.data[6], 1); // 1-based buffer ID
  assert.equal(client.getMacros()[0]?.name, "Quick A");

  await client.setButtonMapping("DPI", "Macro 1");
  assert.deepEqual([...sent[3]!.data.subarray(6, 10)], [5, 0xa0, 0x21, 0x01]);
  assert.equal(sent[4]!.data[1], LINGBAO_M1_PRO_CMD.SET_MATRIX);
  assert.equal(client.getButtonMappings()["DPI"], "Macro 1");

  await client.setButtonMapping("Forward", "Back");
  assert.deepEqual([...sent[5]!.data.subarray(6, 10)], [4, 0x20, 0x08, 0x00]);
  assert.equal(sent[6]!.data[1], LINGBAO_M1_PRO_CMD.SET_MATRIX);
  assert.equal(client.getButtonMappings()["Forward"], "Back");
});
