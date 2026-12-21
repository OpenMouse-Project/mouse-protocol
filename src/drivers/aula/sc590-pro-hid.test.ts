import assert from "node:assert/strict";
import test from "node:test";
import { createSupportedClient } from "../registry.js";
import { AulaSc590ProHidClient } from "./sc590-pro-hid.js";

const CAPTURED_DPI = [0x3f, 3, 9, 0, 18, 0, 38, 0, 69, 0, 76, 0, 119, 0, 47, 0, 143, 0, 0, 4];

function mockDevice(productId: number) {
  const receiver = productId === 0x4001;
  const state = {
    chip: 8,
    dpi: Uint8Array.from(CAPTURED_DPI),
    polling: 1,
    staleReply: false,
    dropNextDpiReply: false,
    ignoreWrite: false,
    afterDpiWrite: undefined as ((block: Uint8Array) => void) | undefined,
    commands: [] as number[],
  };
  let request: Uint8Array;
  const device = {
    vendorId: 0xb6a4,
    productId,
    opened: true,
    collections: [{
      usagePage: 0xff01,
      usage: 1,
      children: [],
      inputReports: [],
      outputReports: [],
      featureReports: [{ reportId: 6, items: [{ reportSize: 8, reportCount: 40 }] }],
    }],
    async sendFeatureReport(id: number, data: Uint8Array) {
      assert.equal(id, 6);
      assert.equal(data.length, 40);
      const command = data[2]!;
      const length = data[7]!;
      assert.deepEqual([...data.subarray(0, 8)], [0, 0, command, state.commands.length + 1, 0, 0, 0, length]);
      state.commands.push(command);
      request = data.slice();
      if (!state.ignoreWrite && command === 0x03) state.polling = data[8]!;
      if (command === 0x06) {
        if (!state.ignoreWrite) state.dpi = data.slice(8, 8 + length);
        state.afterDpiWrite?.(state.dpi);
      }
    },
    async receiveFeatureReport(id: number) {
      assert.equal(id, 6);
      const bytes = new Map([
        [0x81, receiver ? [1, 0x50, state.chip] : [0, 0xd6, state.chip]],
        [0x83, [state.polling]],
        [0x86, [...state.dpi]],
      ]).get(request[2]!);
      assert.ok(bytes);
      assert.equal(request[7], bytes.length);
      const reply = new Uint8Array(receiver ? 41 : 40);
      const offset = receiver ? 1 : 0;
      if (receiver) reply[0] = 6;
      if (state.dropNextDpiReply && request[2] === 0x86) {
        state.dropNextDpiReply = false;
        return new DataView(reply.buffer);
      }
      reply.set(request.subarray(0, 8), offset);
      reply.set(bytes, offset + 8);
      if (state.staleReply) reply[offset + 3] = request[3]! - 1;
      return new DataView(reply.buffer);
    },
  } as unknown as HIDDevice;
  return { device, state };
}

test("SC590 Pro reads and updates receiver settings and rejects stale replies", async () => {
  const { device, state } = mockDevice(0x4001);
  assert.equal(createSupportedClient({ ...device, productId: 0x4002 }), null);
  const client = createSupportedClient(device);
  assert.ok(client instanceof AulaSc590ProHidClient);
  state.dropNextDpiReply = true;
  const status = await client.readStatus();
  assert.equal(status.batteryPercent, 80);
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "2.4 GHz receiver");
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.dpi, 3200);
  assert.deepEqual(state.commands, [0x81, 0x83, 0x86, 0x86]);
  await client.setPollingRate(500);
  await client.setActiveDpiStage(1);
  await client.setDpiStageValue(1, 1700);
  const updated = await client.readStatus();
  assert.equal(updated.pollingRateHz, 500);
  assert.equal(updated.activeDpiStage, 1);
  assert.equal(updated.dpi, 1700);
  state.staleReply = true;
  await assert.rejects(client.readStatus(), /Unexpected AULA/);
  state.commands.length = 0;
  const disconnected = new AulaSc590ProHidClient(device);
  await assert.rejects(disconnected.setPollingRate(1000), /Unexpected AULA/);
  await assert.rejects(disconnected.setDpi(3300), /Unexpected AULA/);
  assert.deepEqual(state.commands, [0x83, 0x83, 0x83, 0x81, 0x81, 0x81]);
});

test("SC590 Pro decodes wired settings and verifies targeted writes", async () => {
  const { device, state } = mockDevice(0x4000);
  const client = createSupportedClient(device);
  assert.ok(client instanceof AulaSc590ProHidClient);
  const status = await client.readStatus();
  assert.equal(status.batteryPercent, 86);
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.dpiStages, [800, 1600, 3200, 5800, 6400, 20000]);
  assert.equal(status.dpi, 3200);
  assert.equal(status.ui?.dpiStageEditor?.stepDpi, 100);
  assert.deepEqual(status.ui?.dpiStageEditor?.stageLimits?.[5], { minDpi: 200, maxDpi: 20000, stepDpi: 200 });
  assert.equal(client.getDpiOptions().at(-1), 20000);
  await client.setPollingRate(500);
  assert.equal(state.polling, 2);
  await client.setDpi(3300);
  const expected = CAPTURED_DPI.slice();
  expected[6] = 39;
  assert.deepEqual([...state.dpi], expected);
  await client.setActiveDpiStage(1);
  expected[1] = 2;
  assert.deepEqual([...state.dpi], expected);
  await client.setDpiStageValue(5, 7600);
  expected[12] = 0x2d;
  assert.deepEqual([...state.dpi], expected);
  assert.equal((await client.readStatus()).dpiStages?.[5], 7600);
  await client.setDpiStageValue(5, 8600);
  expected[12] = 0x33;
  assert.deepEqual([...state.dpi], expected);
  assert.equal((await client.readStatus()).dpiStages?.[5], 8600);
  await assert.rejects(client.setDpiStageValue(5, 8500), /Invalid AULA/);
  await assert.rejects(client.setDpiStageValue(0, 12200), /Invalid AULA/);
  await assert.rejects(client.setDpiStageValue(6, 1200), /Invalid AULA/);
  await assert.rejects(client.setDpiStageValue(5, 20200), /Invalid AULA/);
  assert.deepEqual([...state.dpi], expected);

  state.ignoreWrite = true;
  await assert.rejects(client.setPollingRate(1000), /did not match on read-back/);
  await assert.rejects(client.setDpiStageValue(0, 1200), /did not match on read-back/);
  state.chip = 7;
  assert.equal((await client.readStatus()).ui?.settingsReady, false);
  await assert.rejects(client.setDpi(3300), /Unsupported .* sensor/);
});

test("SC590 Pro verifies only the requested DPI field after writing", async () => {
  const { device, state } = mockDevice(0x4000);
  const client = new AulaSc590ProHidClient(device);
  state.afterDpiWrite = (block) => { block[1] = 4; };
  await client.setDpiStageValue(5, 7600);
  assert.equal(state.dpi[12], 0x2d);
  assert.equal(state.dpi[1], 4);
  state.afterDpiWrite = (block) => { block[1] = 5; };
  await client.setDpi(5900);
  const status = await client.readStatus();
  assert.equal(status.dpiStages?.[3], 5900);
  assert.equal(status.activeDpiStage, 4);

  state.afterDpiWrite = (block) => { block[2] = 10; };
  await client.setActiveDpiStage(0);
  assert.equal(state.dpi[1], 1);
  state.ignoreWrite = true;
  await assert.rejects(client.setActiveDpiStage(1), /did not match on read-back/);
});

test("SC590 Pro follows the physical DPI button with the stage's own scale", async () => {
  const { device, state } = mockDevice(0x4000);
  state.dpi.set([0x3f, 1, 6, 0, 9, 0, 18, 0, 27, 0, 38, 0, 51, 0]);
  const client = new AulaSc590ProHidClient(device);
  const first = await client.readStatus();
  assert.deepEqual(first.dpiStages, [600, 800, 1600, 2400, 3200, 8600]);
  assert.equal(first.dpi, 600);
  state.dpi[1] = 3;
  assert.equal((await client.readStatus()).dpi, 1600);
  state.dpi[1] = 6;
  const sixth = await client.readStatus();
  assert.equal(sixth.activeDpiStage, 5);
  assert.equal(sixth.dpi, 8600);
  await client.setDpi(7600);
  assert.equal(state.dpi[12], 0x2d);
  assert.equal((await client.readStatus()).dpi, 7600);
});

test("SC590 Pro rejects an out-of-range stage 6 read and can restore its maximum", async () => {
  const { device, state } = mockDevice(0x4000);
  state.dpi[1] = 6;
  state.dpi[12] = 120;
  const client = new AulaSc590ProHidClient(device);
  const unsupported = await client.readStatus();
  assert.equal(unsupported.ui?.settingsReady, false);
  assert.equal(unsupported.dpiStages, undefined);
  await assert.rejects(client.setDpi(800), /Unknown AULA SC590 Pro DPI value/);
  assert.ok(!state.commands.includes(0x06));

  state.dpi[12] = 119;
  const baseline = state.dpi.slice();
  const supported = await client.readStatus();
  assert.equal(supported.ui?.settingsReady, true);
  assert.equal(supported.dpi, 20000);
  await client.setDpi(800);
  await client.setDpi(supported.dpi);
  assert.deepEqual(state.dpi, baseline);
});
