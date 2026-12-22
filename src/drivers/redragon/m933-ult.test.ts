import assert from "node:assert/strict";
import test from "node:test";

import {
  LAMZU_ATLANTIS_COMMAND as COMMAND,
  LAMZU_ATLANTIS_FLASH as FLASH,
  lamzuAtlantisDecodeDpiStageOm76,
  lamzuAtlantisEncodeDpiStageOm76,
  lamzuAtlantisOm76DpiOptions,
  lamzuAtlantisSealField,
} from "@openmouse/protocol/lamzu";
import {
  REDRAGON_COMPX_CID,
  REDRAGON_COMPX_PRODUCTS,
  REDRAGON_COMPX_VENDOR_ID,
  REDRAGON_M933_ULT_MID,
  REDRAGON_M933_ULT_WIRED_PID,
  REDRAGON_M933_ULT_WIRELESS_PID,
  redragonCompxProduct,
} from "@openmouse/protocol/redragon";
import { DEVICE_DRIVERS, createSupportedClient, deviceBrand } from "../registry.ts";
import { RedragonCompxHidClient } from "./m933-ult-hid.ts";

function makeDevice(productId: number): HIDDevice {
  return {
    vendorId: REDRAGON_COMPX_VENDOR_ID,
    productId,
    productName: productId === REDRAGON_M933_ULT_WIRELESS_PID
      ? "2.4G Wireless 8K Receiver"
      : "Redragon M933-ULT",
    collections: [{
      usagePage: 0xff02,
      usage: 0x0002,
      inputReports: [{ reportId: 0x08 }],
      outputReports: [{ reportId: 0x08 }],
      featureReports: [],
      children: [],
    }],
  } as unknown as HIDDevice;
}

test("OM76 DPI codec matches captured M933-ULT flash records across all bands", () => {
  // Captured verbatim from Redragon M933-ULT (3554:fb35) flash 12..31
  const captured: Array<[number[], number]> = [
    [[0x27, 0x27, 0x00, 0x07], 400],
    [[0x4f, 0x4f, 0x00, 0xb7], 800],
    [[0x9f, 0x9f, 0x00, 0x17], 1600],
    [[0xef, 0xef, 0x00, 0x77], 2400],
    [[0x3f, 0x3f, 0x44, 0x93], 3200],
  ];
  for (const [bytes, expected] of captured) {
    assert.deepEqual(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from(bytes)), { x: expected, y: expected });
    assert.deepEqual(lamzuAtlantisEncodeDpiStageOm76(expected), bytes);
  }

  // Verified on hardware write-then-read-back across band boundaries
  const verified: Array<[number, number[]]> = [
    [10, [0x00, 0x00, 0x00, 0x55]],
    [10000, [0xe7, 0xe7, 0xcc, 0xbb]],
    [10100, [0x65, 0x65, 0x22, 0x69]],
    [15000, [0x96, 0x96, 0x22, 0x07]],
    [26000, [0x04, 0x04, 0x66, 0xe7]],
    [30000, [0x2c, 0x2c, 0x66, 0x97]],
    [30200, [0x97, 0x97, 0x33, 0xf4]],
    [32000, [0xa0, 0xa0, 0x33, 0xe2]],
    [45000, [0xe1, 0xe1, 0x33, 0x60]],
  ];
  for (const [dpi, expected] of verified) {
    assert.deepEqual(lamzuAtlantisEncodeDpiStageOm76(dpi), expected);
    assert.deepEqual(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from(expected)), { x: dpi, y: dpi });
  }
});

test("OM76 DPI codec rejects invalid step values, truncated buffers, and bad checksums", () => {
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x27, 0x27, 0x00])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x27, 0x27, 0x00, 0x00])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x27, 0x27, 0x11, 0x16])), null);
  // Out-of-band raw values with valid checksums must decode to null
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0xff, 0xff, 0xcc, 0x8b])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x00, 0x00, 0x22, 0x33])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x64, 0x64, 0x22, 0x6b])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x96, 0x96, 0x33, 0xf6])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0xe2, 0xe2, 0x33, 0x5e])), null);

  for (const bad of [0, 5, 15, 10050, 30100, 45200]) {
    assert.throws(() => lamzuAtlantisEncodeDpiStageOm76(bad));
  }
});

test("OM76 DPI options cover all three step bands cleanly", () => {
  const options = lamzuAtlantisOm76DpiOptions(10, 45000);
  assert.equal(options[0], 10);
  assert.equal(options.includes(10000), true);
  assert.equal(options.includes(10050), false);
  assert.equal(options.includes(10100), true);
  assert.equal(options.includes(30000), true);
  assert.equal(options.includes(30100), false);
  assert.equal(options.includes(30200), true);
  assert.equal(options[options.length - 1], 45000);
  assert.deepEqual(lamzuAtlantisOm76DpiOptions(10250, 10500), [10300, 10400, 10500]);
});

test("Redragon M933-ULT routes uniquely to RedragonCompxHidClient", () => {
  assert.equal(REDRAGON_COMPX_CID, 23);
  assert.equal(REDRAGON_M933_ULT_MID, 47);
  assert.equal(REDRAGON_COMPX_PRODUCTS.get(REDRAGON_M933_ULT_WIRELESS_PID)?.verified, true);
  assert.equal(REDRAGON_COMPX_PRODUCTS.get(REDRAGON_M933_ULT_WIRED_PID)?.verified, true);
  assert.equal(redragonCompxProduct(0x04d9, REDRAGON_M933_ULT_WIRELESS_PID), undefined);

  for (const pid of [REDRAGON_M933_ULT_WIRELESS_PID, REDRAGON_M933_ULT_WIRED_PID]) {
    const device = makeDevice(pid);
    const matches = DEVICE_DRIVERS.filter((driver) => driver.supports(device));
    assert.equal(matches.length, 1);
    const client = createSupportedClient(device);
    assert.ok(client instanceof RedragonCompxHidClient);
    assert.equal(deviceBrand(client), "Redragon");
    assert.equal(client.displayName(), "Redragon M933-ULT");
  }
});

class FakeM933 extends EventTarget {
  readonly vendorId = REDRAGON_COMPX_VENDOR_ID;
  readonly productName = "2.4G Wireless 8K Receiver";
  readonly collections: HIDCollectionInfo[];
  opened = false;
  flash = new Uint8Array(256);
  cid = REDRAGON_COMPX_CID;
  mid = REDRAGON_M933_ULT_MID;
  handshakeSilent = false;
  commands: number[] = [];

  constructor(readonly productId = REDRAGON_M933_ULT_WIRELESS_PID) {
    super();
    this.collections = [...makeDevice(productId).collections];
    const fields: Array<[number, number]> = [
      [FLASH.reportRate, 1], [FLASH.dpiStageCount, 5], [FLASH.currentDpi, 2], [FLASH.liftOffDistance, 1],
      [FLASH.debounceTime, 8], [FLASH.sleepTime, 18], [FLASH.motionSync, 1], [FLASH.angleSnapping, 0],
      [FLASH.rippleControl, 0], [FLASH.performanceState, 0], [FLASH.highPerformance, 1],
    ];
    for (const [address, value] of fields) this.flash.set(lamzuAtlantisSealField([value]), address);
    [400, 800, 1600, 2400, 3200].forEach((dpi, stage) => {
      this.flash.set(lamzuAtlantisEncodeDpiStageOm76(dpi), FLASH.dpiValues + stage * 4);
      this.flash.set(lamzuAtlantisSealField([255, 0, stage]), FLASH.dpiStageColors + stage * 4);
    });
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  async sendReport(_reportId: number, data: BufferSource): Promise<void> {
    const body = new Uint8Array(data as ArrayBuffer);
    const command = body[0]!;
    const address = (body[2]! << 8) | body[3]!;
    this.commands.push(command);
    if (command === 0x01 && this.handshakeSilent) return;
    const reply = new Uint8Array(16);
    reply.set(body.subarray(0, 5));
    if (command === COMMAND.readFlashData) reply.set(this.flash.subarray(address, address + body[4]!), 5);
    else if (command === COMMAND.writeFlashData) this.flash.set(body.subarray(5, 5 + body[4]!), address);
    else if (command === 0x01) reply.set([0x17, 0x2f, 0, 0, this.cid, this.mid, 0x05], 5);
    else if (command === COMMAND.batteryLevel) reply.set([60, 0, 0x0f, 0x61], 5);
    else if (command === COMMAND.readVersionId) reply.set([2, 0x11], 5);
    reply[15] = (0x55 - reply.reduce((sum, byte) => sum + byte, 8)) & 0xff;
    queueMicrotask(() => this.dispatchEvent(
      Object.assign(new Event("inputreport"), { reportId: 8, data: new DataView(reply.buffer) }),
    ));
  }
}

const clientFor = (fake: FakeM933) => new RedragonCompxHidClient(fake as unknown as HIDDevice);

test("M933-ULT status decodes the OM76 stages on the receiver and on the cable", async () => {
  const receiver = new FakeM933();
  const status = await clientFor(receiver).readStatus();
  assert.equal(status.name, "Redragon M933-ULT");
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 2400, 3200]);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.supportedPollingRates?.includes(8000), true);
  assert.equal(receiver.commands.includes(0x01), true);

  const cable = new FakeM933(REDRAGON_M933_ULT_WIRED_PID);
  const wired = await clientFor(cable).readStatus();
  assert.deepEqual(wired.dpiStages, [400, 800, 1600, 2400, 3200]);
  assert.deepEqual(wired.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(cable.commands.includes(0x01), false);
});

test("M933-ULT writes DPI stages in the OM76 encoding", async () => {
  const fake = new FakeM933();
  const client = clientFor(fake);
  await client.readStatus();
  await client.setDpiStageValue(4, 26000);
  assert.deepEqual([...fake.flash.subarray(28, 32)], [0x04, 0x04, 0x66, 0xe7]);
  await assert.rejects(client.setDpiStageValue(4, 30100));
  assert.deepEqual([...fake.flash.subarray(28, 32)], [0x04, 0x04, 0x66, 0xe7]);
});

test("another mouse behind the M933-ULT receiver is refused before anything else is read", async () => {
  const fake = new FakeM933();
  fake.cid = 0x3e;
  fake.mid = 1;
  const client = clientFor(fake);
  await assert.rejects(client.readStatus(), /paired mouse \(CID 62, MID 1\) is not a Redragon M933-ULT/);
  assert.deepEqual(fake.commands, [0x01]);

  fake.cid = REDRAGON_COMPX_CID;
  fake.mid = REDRAGON_M933_ULT_MID;
  assert.equal((await client.readStatus()).dpi, 1600);

  await client.close();
  fake.mid = 1;
  await assert.rejects(client.readStatus(), /is not a Redragon M933-ULT/);
});

test("M933-ULT offers its two known lift-off heights and recovers from code 3", async () => {
  const fake = new FakeM933();
  fake.flash.set(lamzuAtlantisSealField([3]), FLASH.liftOffDistance);
  const client = clientFor(fake);
  const status = await client.readStatus();
  assert.equal(status.liftOffDistance, null);
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium"]);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.equal(fake.flash[FLASH.liftOffDistance], 2);
  await assert.rejects(client.setLiftOffDistance("High"), /does not support a high lift-off distance/);
});

test("a write on a fresh connection checks the paired mouse first", async () => {
  const fake = new FakeM933();
  await clientFor(fake).setDpiStageValue(0, 800);
  assert.deepEqual([...fake.flash.subarray(12, 16)], lamzuAtlantisEncodeDpiStageOm76(800));
  assert.equal(fake.commands.filter((command) => command === 0x01).length, 1);

  fake.mid = 1;
  await assert.rejects(clientFor(fake).setDpiStageValue(0, 1600), /is not a Redragon M933-ULT/);
  await assert.rejects(clientFor(fake).setPollingRate(500), /is not a Redragon M933-ULT/);
  assert.deepEqual([...fake.flash.subarray(12, 16)], lamzuAtlantisEncodeDpiStageOm76(800));
  assert.equal(fake.flash[FLASH.reportRate], 1);
});

test("nothing is read or written until the receiver has named the paired mouse", async () => {
  const fake = new FakeM933();
  const before = fake.flash.slice();
  const client = clientFor(fake);

  fake.handshakeSilent = true;
  await assert.rejects(client.setDpiStageValue(0, 1600), /asleep or out of range/);
  await assert.rejects(client.readStatus(), /asleep or out of range/);

  fake.handshakeSilent = false;
  fake.cid = 0;
  fake.mid = 0;
  await assert.rejects(client.setPollingRate(500), /did not say which mouse is paired/);
  assert.deepEqual(fake.flash, before);
  assert.deepEqual([...new Set(fake.commands)], [0x01]);

  fake.cid = REDRAGON_COMPX_CID;
  fake.mid = REDRAGON_M933_ULT_MID;
  await client.setDpiStageValue(0, 1600);
  assert.equal((await client.readStatus()).dpiStages?.[0], 1600);
});

test("a mouse paired while the connection stays open is refused", async () => {
  const fake = new FakeM933();
  const client = clientFor(fake);
  await client.readStatus();
  assert.equal(fake.commands.filter((command) => command === 0x01).length, 1);

  fake.mid = 1;
  const before = fake.flash.slice();
  await assert.rejects(client.setDpiStageValue(0, 1600), /is not a Redragon M933-ULT/);
  await assert.rejects(client.readStatus(true), /is not a Redragon M933-ULT/);
  assert.deepEqual(fake.flash, before);

  fake.mid = REDRAGON_M933_ULT_MID;
  await client.setDpiStageValue(0, 1600);
  assert.equal((await client.readStatus(true)).dpiStages?.[0], 1600);
});
