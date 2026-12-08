import assert from "node:assert/strict";
import { test } from "node:test";
import { createSupportedClient } from "../registry.ts";
import { Sinowealth520HidClient } from "../sinowealth-520/hid.ts";
import { RoyalKludgeM30HidClient } from "./m30-hid.ts";

function mockM30(productId: 0x0136 | 0x0138, { keepWrites = true, badHeader = false } = {}) {
  const settingsWrites: Uint8Array[] = [];
  const buttonWrites: Uint8Array[] = [];
  const settings = new Uint8Array(400);
  settings.set([0x64, 0x18, 0x04, 0x26, 0, 2, 0, 7, 0, 15, 0, 23, 0, 47, 0, 71, 0, 119, 0]);
  settings.set(settings.slice(7, 19), 27);
  settings[399] = 0xab;
  let request = new Uint8Array();
  const device = {
    vendorId: 0x258a,
    productId,
    opened: true,
    collections: [{
      usagePage: 0xff02, usage: 2, children: [],
      featureReports: [{ reportId: 9, items: [{ reportSize: 8, reportCount: 519 }] }],
    }],
    async sendFeatureReport(id: number, data: Uint8Array) {
      assert.equal(id, 9);
      assert.equal(data.length, 519);
      request = new Uint8Array(data);
      const length = request[5]! | request[6]! << 8;
      if (request[1] === 4) {
        const next = request.slice(7, 7 + length);
        settingsWrites.push(next);
        if (keepWrites) settings.set(next);
      }
      if (request[1] === 1) buttonWrites.push(request.slice(7, 7 + length));
    },
    async receiveFeatureReport(id: number) {
      assert.equal(id, 9);
      const frame = new Uint8Array(520);
      frame.set([id, ...request.slice(0, 7)]);
      if (badHeader) frame[4] = 0;
      const data = { 0x05: [4, 0, 0, 0, 0, 0x26], 0x44: settings }[request[1]!] ?? [];
      frame.set(data, 8);
      const checksum = frame.subarray(2).reduce((sum, byte) => sum + byte, 0) & 0xff;
      frame[1] = productId === 0x0138 ? checksum : checksum ^ 0x5a;
      return new DataView(frame.buffer);
    },
  } as unknown as HIDDevice;
  return { device, settings, settingsWrites, buttonWrites };
}

for (const productId of [0x0136, 0x0138] as const) {
  test(`the shared SinoWealth client names the M30 on 258a:${productId.toString(16).padStart(4, "0")}`, async () => {
    const { device } = mockM30(productId);
    const client = createSupportedClient(device);
    assert.ok(client instanceof Sinowealth520HidClient);
    const status = await client.readStatus();
    assert.equal(status.name, "Royal Kludge M30");
    assert.equal(status.brand, "Royal Kludge");
    assert.equal(client.deviceBrand(), "Royal Kludge");
    assert.equal(status.ui?.settingsReady, true);
    assert.equal(status.connectionType, productId === 0x0138 ? "Wireless" : "Wired");
    assert.equal(status.activeDpiStage, 1);
    assert.deepEqual(status.dpiStages, [800, 1600, 2400, 4800, 7200, 12000]);
  });
}

test("a DPI edit writes the whole settings block back and checks it was kept", async () => {
  const mock = mockM30(0x0136);
  const before = new Uint8Array(mock.settings);
  const client = new RoyalKludgeM30HidClient(mock.device);
  await client.setDpiStageValue(0, 900);
  assert.equal(mock.settingsWrites.length, 1);
  const written = mock.settingsWrites[0]!;
  assert.equal(written.length, 400);
  assert.equal(written[399], 0xab);
  assert.deepEqual(written.subarray(100), before.subarray(100));
  assert.equal((await client.readStatus()).dpiStages?.[0], 900);

  await client.setActiveDpiStage(3);
  assert.equal((await client.readStatus()).activeDpiStage, 3);
  await assert.rejects(client.setActiveDpiStage(6), /Invalid Royal Kludge M30 DPI stage/);
});

test("a DPI edit the mouse does not keep is reported", async () => {
  const mock = mockM30(0x0138, { keepWrites: false });
  const client = new RoyalKludgeM30HidClient(mock.device);
  await assert.rejects(client.setDpiStageValue(0, 900), /did not keep/);
});

test("a wired reply with the wrong header leaves settings unread and refuses edits", async () => {
  const mock = mockM30(0x0136, { badHeader: true });
  const client = new RoyalKludgeM30HidClient(mock.device);
  assert.equal((await client.readStatus()).ui?.settingsReady, false);
  await assert.rejects(client.setDpiStageValue(0, 900), /Unexpected Royal Kludge M30 wired reply/);
  assert.equal(mock.settingsWrites.length, 0);
});

test("button edits wait for a factory reset and keep Left click assigned", async () => {
  const mock = mockM30(0x0138);
  const client = new RoyalKludgeM30HidClient(mock.device);
  await assert.rejects(client.setButtonMapping("Back", "Middle click"), /Restore factory button mappings first/);
  assert.equal(mock.buttonWrites.length, 0);

  await client.resetButtonMappings();
  await client.setButtonMapping("Back", "Middle click");
  assert.equal(mock.buttonWrites.length, 2);
  const table = mock.buttonWrites[1]!;
  assert.equal(table.length, 80);
  assert.deepEqual([...table.subarray(0, 24)], [
    1, 1, 1, 0, 1, 2, 1, 0, 1, 3, 1, 0, 1, 4, 1, 0, 1, 3, 1, 0, 5, 4, 0, 0,
  ]);
  assert.equal(client.getButtonMappings().Back, "Middle click");

  await assert.rejects(client.setButtonMapping("Left", "Right click"), /Keep Left click/);
  assert.equal(mock.buttonWrites.length, 2);
  await assert.rejects(client.setButtonMapping("Wheel", "Left click"), /no "Wheel" button/);
});

