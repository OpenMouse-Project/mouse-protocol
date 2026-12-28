import assert from "node:assert/strict";
import test from "node:test";

import { AttackSharkCompxHidClient } from "./compx-hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import { DEVICE_DRIVERS, createSupportedClient } from "../registry.ts";
import {
  LAMZU_ATLANTIS_COMMAND as COMMAND,
  LAMZU_ATLANTIS_FLASH as FLASH,
  lamzuAtlantisDecodeDpiStageDoubled,
  lamzuAtlantisDoubledDpiOptions,
  lamzuAtlantisEncodeDpiStageDoubled,
} from "@openmouse/protocol/lamzu";

const bytes = (hex: string) => Uint8Array.from(hex.trim().split(/\s+/), (byte) => Number.parseInt(byte, 16));

/** Read from an Attack Shark V8 on its cable (3554:f515); unread flash stays erased. */
const V8_FLASH: ReadonlyArray<[number, string]> = [
  [0, `01 54 06 4f 00 55 00 55 00 55 02 53 1f 1f 00 17 2f 2f 00 f7
       3f 3f 00 d7 6f 6f 00 77 9f 9f 00 17 a3 a3 55 ba a3 a3 55 ba
       a3 a3 55 ba ff 00 00 56 00 ff 00 56 00 00 ff 56 ff ff 00 57`],
  [160, `01 ff 00 ff 08 08 46 00 55 02 53 01 54 06 4f 00 55 00 55 00
         55 00 55 03 52 00 55 0a 4b 00 55 01 54 00 55 00 00 80 3f 96
         00 00 80 3f 96 00 00 80 3f 96 00 00 80 3f 96 00 55 01 54 00
         00 00 55 00 55 00 55 ff ff ff`],
];

class FakeV8 extends EventTarget {
  readonly vendorId = 0x3554;
  readonly collections = [{
    usagePage: 0xff02,
    usage: 0x0002,
    type: 1,
    children: [],
    inputReports: [{ reportId: 8 }],
    outputReports: [{ reportId: 8 }],
    featureReports: [],
  }] as unknown as HIDCollectionInfo[];
  opened = false;
  readonly flash = new Uint8Array(FLASH.sensor3955DpiValues + 64).fill(0xff);
  readonly writes: number[] = [];
  answersHandshake = true;
  cid = 0x7c;
  mid = 0x05;

  constructor(readonly productId = 0xf515, readonly productName = "V8") {
    super();
    for (const [address, dump] of V8_FLASH) this.flash.set(bytes(dump), address);
    // The stage colours and buttons were not part of the dump past flash 59.
    for (let stage = 4; stage < 8; stage += 1) this.flash.set([0, 0, 0, 0x55], FLASH.dpiStageColors + stage * 4);
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  async sendReport(_reportId: number, data: BufferSource): Promise<void> {
    const body = new Uint8Array(data as ArrayBuffer);
    const command = body[0]!;
    const address = (body[2]! << 8) | body[3]!;
    if (command === 0x01 && !this.answersHandshake) return;
    const reply = new Uint8Array(16);
    reply.set(body.subarray(0, 5));
    if (command === COMMAND.readFlashData) reply.set(this.flash.subarray(address, address + body[4]!), 5);
    else if (command === COMMAND.writeFlashData) {
      this.writes.push(address);
      this.flash.set(body.subarray(5, 5 + body[4]!), address);
    } else if (command === 0x01) reply.set([0x18, 0xf2, 0xfa, 0x53, this.cid, this.mid, 0x03], 5);
    else if (command === COMMAND.batteryLevel) reply.set([60, 0, 0x0f, 0x61], 5);
    else if (command === COMMAND.readVersionId) reply.set([3, 3], 5);
    reply[15] = (0x55 - reply.reduce((sum, byte) => sum + byte, 8)) & 0xff;
    queueMicrotask(() => this.dispatchEvent(
      Object.assign(new Event("inputreport"), { reportId: 8, data: new DataView(reply.buffer) }),
    ));
  }
}

const hid = (fake: FakeV8) => fake as unknown as HIDDevice;
const RECEIVER = [0xf517, "ATTACK SHARK Mouse"] as const;

test("the legacy-doubled layout decodes the stages an Attack Shark V8 holds", () => {
  const stages: Array<[string, number]> = [
    ["1f 1f 00 17", 1600], ["2f 2f 00 f7", 2400], ["3f 3f 00 d7", 3200],
    ["6f 6f 00 77", 5600], ["9f 9f 00 17", 8000], ["a3 a3 55 ba", 42000],
  ];
  for (const [field, dpi] of stages) {
    assert.deepEqual(lamzuAtlantisDecodeDpiStageDoubled(bytes(field)), { x: dpi, y: dpi });
    assert.deepEqual(lamzuAtlantisEncodeDpiStageDoubled(dpi), [...bytes(field)]);
  }
  assert.equal(lamzuAtlantisDecodeDpiStageDoubled(bytes("a3 a3 55 bb")), null);
  assert.equal(lamzuAtlantisDecodeDpiStageDoubled(bytes("a3 a3 55")), null);
  // Sealed, but with band bit 1 set, which this layout does not define.
  assert.equal(lamzuAtlantisDecodeDpiStageDoubled(bytes("00 00 22 33")), null);
});

test("every DPI the legacy-doubled layout offers round-trips", () => {
  const options = lamzuAtlantisDoubledDpiOptions(50, 42000);
  assert.deepEqual([options[0], options.at(-1)], [50, 42000]);
  for (const dpi of options) {
    const stored = lamzuAtlantisDecodeDpiStageDoubled(Uint8Array.from(lamzuAtlantisEncodeDpiStageDoubled(dpi)));
    assert.deepEqual(stored, { x: dpi, y: dpi });
  }
  for (const dpi of [0, 75, 30050, 30150]) assert.throws(() => lamzuAtlantisEncodeDpiStageDoubled(dpi), /DPI steps/);

  assert.deepEqual(lamzuAtlantisDoubledDpiOptions(32000, 32100), [32000, 32100]);
  assert.deepEqual(lamzuAtlantisDoubledDpiOptions(75, 125), [100]);
  for (const dpi of lamzuAtlantisDoubledDpiOptions(75, 125)) {
    assert.doesNotThrow(() => lamzuAtlantisEncodeDpiStageDoubled(dpi));
  }
});

test("the registry gives a wired V8 to Attack Shark and leaves the Scyrox V8S alone", () => {
  assert.ok(createSupportedClient(hid(new FakeV8())) instanceof AttackSharkCompxHidClient);
  const scyrox = createSupportedClient(hid(new FakeV8(0xf515, "SCYROX V8S")));
  assert.ok(scyrox instanceof ScyroxHidClient);
  assert.equal(scyrox instanceof AttackSharkCompxHidClient, false);
});

for (const [link, ids] of [["cable", [0xf515, "V8"]], ["receiver", RECEIVER]] as const) {
  test(`a V8 on its ${link} reads its real stages and settings`, async () => {
    const fake = new FakeV8(...ids);
    const status = await new AttackSharkCompxHidClient(hid(fake)).readStatus();
    assert.equal(status.name, "Attack Shark V8");
    assert.deepEqual(status.dpiStages, [1600, 2400, 3200, 5600, 8000, 42000]);
    assert.equal(status.dpi, 1600);
    assert.equal(status.pollingRateHz, 1000);
    assert.equal(status.sleepTimeout, 60);
    assert.equal(status.ui?.dpiStageEditor?.maxDpi, 42000);
    assert.equal(status.liftOffDistance, null);
    assert.equal("liftOffScale" in status, false);
    assert.equal(status.turboMode, false);
    assert.equal(status.angleTuning, 0);
    assert.equal(status.sensorMode, link === "cable" ? "Ultra" : "Eco");
    assert.equal(status.sensorModeEditable, link === "receiver");
    assert.deepEqual(fake.writes, []);
  });
}

test("a V8 DPI write lands in the legacy field and reads back", async () => {
  const fake = new FakeV8();
  const client = new AttackSharkCompxHidClient(hid(fake));
  await client.readStatus();
  assert.equal(await client.setDpiStageValue(1, 30100), 30100);
  assert.deepEqual(fake.writes, [FLASH.dpiValues + 4]);
  await assert.rejects(client.setDpiStageValue(1, 30050), /DPI steps/);
  assert.equal(fake.writes.length, 1);
});

test("a receiver identifies the V8 before the first DPI write picks a flash region", async () => {
  const fake = new FakeV8(...RECEIVER);
  const client = new AttackSharkCompxHidClient(hid(fake));
  await client.open();
  await client.setDpiStageValue(0, 800);
  assert.deepEqual(fake.writes, [FLASH.dpiValues]);
});

test("only models with separate DPI axes expose the axes setter", async () => {
  // OpenMouse sends every stage edit through this setter whenever it is callable.
  for (const ids of [[0xf515, "V8"], RECEIVER] as const) {
    const client = new AttackSharkCompxHidClient(hid(new FakeV8(...ids)));
    await client.readStatus();
    assert.equal(client.setDpiStageAxes, undefined, ids[1]);
  }
  assert.equal(new AttackSharkCompxHidClient(hid(new FakeV8(0xf515, "RS3 ULTRA"))).setDpiStageAxes, undefined);
  assert.equal(typeof new AttackSharkCompxHidClient(hid(new FakeV8(0xf515, "V2 Air"))).setDpiStageAxes, "function");
});

test("the V8's 20K scan rate, sensor mode and angle writes land in their own fields", async () => {
  const fake = new FakeV8(...RECEIVER);
  const client = new AttackSharkCompxHidClient(hid(fake));
  await client.readStatus();
  assert.equal(await client.setTurboMode(true), true);
  assert.equal(await client.setSensorMode("High"), "High");
  assert.equal(await client.setAngleTuning(-10), -10);
  // The angle switch at 191 already reads 1, so only the angle itself is written.
  assert.deepEqual(fake.writes, [225, FLASH.highPerformance, FLASH.angleTune]);
  const status = await client.readStatus();
  assert.deepEqual([status.turboMode, status.sensorMode, status.angleTuning], [true, "High", -10]);
  await assert.rejects(client.setAngleTuning(31), /between -30 and 30/);
});

test("a receiver that does not identify its mouse refuses model-dependent writes", async () => {
  const fake = new FakeV8(...RECEIVER);
  fake.answersHandshake = false;
  const client = new AttackSharkCompxHidClient(hid(fake));
  // Flash 6912 is erased but writable on a V8, so a write there would read back as stored.
  await assert.rejects(client.setDpiStageValue(0, 800), /did not identify itself/);
  await assert.rejects(client.setDpi(800), /did not identify itself/);
  // These follow the V8S until the mouse answers, and a V8 differs in all three.
  await assert.rejects(client.setSleepTimeout(120), /did not identify itself/);
  await assert.rejects(client.setLiftOffScale(2), /did not identify itself/);
  await assert.rejects(client.factoryReset(), /did not identify itself/);
  assert.deepEqual(fake.writes, []);
});

test("a V8 is identified before a write that depends on its model", async () => {
  const fake = new FakeV8(...RECEIVER);
  const client = new AttackSharkCompxHidClient(hid(fake));
  await assert.rejects(client.factoryReset(), /does not expose a settings restore/);
  await assert.rejects(client.setLiftOffScale(2), /does not expose a lift-off scale/);
  assert.equal(await client.setSleepTimeout(120), 120);
  assert.deepEqual(fake.writes, [FLASH.sleepTime]);
});

test("a V8 that misses the first handshake is read on the next attempt", async () => {
  const fake = new FakeV8(...RECEIVER);
  fake.answersHandshake = false;
  const client = new AttackSharkCompxHidClient(hid(fake));
  await assert.rejects(client.readStatus());
  fake.answersHandshake = true;
  assert.equal((await client.readStatus()).name, "Attack Shark V8");
});

test("a receiver that answers an empty identity is asked again once the V8 wakes", async () => {
  const fake = new FakeV8(...RECEIVER);
  fake.cid = 0;
  fake.mid = 0;
  const client = new AttackSharkCompxHidClient(hid(fake));
  await assert.rejects(client.readStatus());
  await assert.rejects(client.setDpi(800), /did not identify itself/);
  assert.deepEqual(fake.writes, []);

  const awake = new AttackSharkCompxHidClient(hid(fake));
  await assert.rejects(awake.readStatus());
  fake.cid = 0x7c;
  fake.mid = 0x05;
  assert.equal((await awake.readStatus()).name, "Attack Shark V8");
});

test("a mouse the receiver names but the driver does not know refuses model-dependent writes", async () => {
  const fake = new FakeV8(...RECEIVER);
  fake.mid = 0x7f;
  const client = new AttackSharkCompxHidClient(hid(fake));
  await assert.rejects(client.setDpiStageValue(0, 800), /does not recognise this mouse/);
  await assert.rejects(client.setDpi(800), /does not recognise this mouse/);
  await assert.rejects(client.setDpiStageCount(5), /does not recognise this mouse/);
  await assert.rejects(client.setSleepTimeout(120), /does not recognise this mouse/);
  await assert.rejects(client.setLiftOffScale(2), /does not recognise this mouse/);
  await assert.rejects(client.factoryReset(), /does not recognise this mouse/);
  assert.deepEqual(fake.writes, []);
  // Settings every model shares stay available.
  await client.setMotionSync(true);
  await client.setPollingRate(2000);
  assert.deepEqual(fake.writes, [FLASH.motionSync, FLASH.reportRate]);
});

test("a receiver offers the axes setter before the first read, so a V2 Air keeps its Y value", async () => {
  // OpenMouse Desktop looks for the setter on a client it has not opened yet.
  const fake = new FakeV8(...RECEIVER);
  fake.mid = 0x13;
  const setter = new AttackSharkCompxHidClient(hid(fake)).setDpiStageAxes;
  assert.equal(typeof setter, "function");
  assert.deepEqual(await setter!(0, 1000, 1600), { x: 1000, y: 1600 });
  assert.deepEqual(fake.writes, [FLASH.sensor3955DpiValues]);
});

test("an axes setter kept from another mouse does not write to a V8", async () => {
  const fake = new FakeV8(...RECEIVER);
  fake.mid = 0x13;
  const client = new AttackSharkCompxHidClient(hid(fake));
  await client.setTurboMode(false);
  const kept = client.setDpiStageAxes!;
  await client.close();
  await client.open();
  fake.mid = 0x05;
  fake.writes.length = 0;
  await assert.rejects(kept(0, 1200, 2400), /does not support separate X\/Y DPI axes/);
  assert.deepEqual(fake.writes, []);
});

test("exactly one driver claims each mouse on the ids Attack Shark and Scyrox share", () => {
  for (const [productId, name, brand] of [
    [0xf515, "V8", "Attack Shark"],
    [0xf515, "V2 Air", "Attack Shark"],
    [0xf515, "RS3 ULTRA", "Attack Shark"],
    [...RECEIVER, "Attack Shark"],
    [0xf515, "SCYROX V8S", "Scyrox"],
    [0xf517, "Scyrox Turbo 8k Dongle", "Scyrox"],
  ] as const) {
    const claims = DEVICE_DRIVERS.filter((driver) => driver.supports(hid(new FakeV8(productId, name))));
    assert.deepEqual(claims.map((driver) => driver.brand), [brand], name);
  }
});

test("a new receiver client sets the color of the V8's sixth stage", async () => {
  const fake = new FakeV8(...RECEIVER);
  const client = new AttackSharkCompxHidClient(hid(fake));
  assert.equal(await client.setDpiStageColor(5, "#00ff00"), "#00ff00");
  assert.deepEqual(fake.writes, [FLASH.dpiStageColors + 5 * 4]);
  await assert.rejects(client.setDpiStageColor(6, "#00ff00"), /no DPI stage 7/);
  assert.equal(fake.writes.length, 1);
});

test("a receiver mouse the driver does not know keeps its five stage colors", async () => {
  const fake = new FakeV8(...RECEIVER);
  fake.mid = 0x6e;
  const client = new AttackSharkCompxHidClient(hid(fake));
  assert.equal(await client.setDpiStageColor(4, "#00ff00"), "#00ff00");
  await assert.rejects(client.setDpiStageColor(5, "#00ff00"), /no DPI stage 6/);
});
