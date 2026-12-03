import assert from "node:assert/strict";
import test from "node:test";

import { PulsarHidClient } from "./pulsar-hid.ts";
import { PULSAR_COMMAND } from "@openmouse/protocol/pulsar";
import { TEEVOLUTION_KEY_CLASS as KEY, teevolutionEncodeKeyFunction } from "@openmouse/protocol/teevolution";

if (typeof (globalThis as { window?: unknown }).window === "undefined") {
  Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });
}

function device(vendorId: number, productId: number, reportId = 0x08): HIDDevice {
  return {
    vendorId,
    productId,
    productName: "Pulsar Mouse",
    collections: [{
      usagePage: 0xff00,
      usage: 1,
      children: [],
      featureReports: [],
      inputReports: [{ reportId, items: [{ reportCount: 16, reportSize: 8 }] }],
      outputReports: [{ reportId, items: [{ reportCount: 16, reportSize: 8 }] }],
    }],
  } as unknown as HIDDevice;
}

test("supports Pulsar receivers on the native vendor id", () => {
  assert.equal(PulsarHidClient.isSupported(device(0x3710, 0x0001)), true);
});

test("supports the Pulsar 4K Wireless Receiver on the shared VGN vendor id", () => {
  assert.equal(PulsarHidClient.isSupported(device(0x3554, 0x0002)), true);
});

test("does not claim product ids owned by the Teevolution and VGN drivers", () => {
  assert.equal(PulsarHidClient.isSupported(device(0x3554, 0xf520)), false);
  assert.equal(PulsarHidClient.isSupported(device(0x3554, 0xfb56)), false);
  assert.equal(PulsarHidClient.isSupported(device(0x3554, 0xf58f)), false);
});

test("rejects devices without the report-8 control collection", () => {
  const wrong = device(0x3554, 0x0002, 0x09);
  assert.equal(PulsarHidClient.isSupported(wrong), false);
});

/** Answers report 8 from a flash image, enough for a write and its read-back. */
function flashDevice({
  vendorId = 0x3710, productId = 0x0001, productName = "Pulsar 8K Dongle", cid = 0, mid = 0,
} = {}): HIDDevice & { flash: Uint8Array } {
  const flash = new Uint8Array(256);
  let listener: ((event: HIDInputReportEvent) => void) | null = null;
  const fake = {
    ...device(vendorId, productId),
    productName,
    flash,
    opened: true,
    addEventListener: (_: string, fn: (event: HIDInputReportEvent) => void) => { listener = fn; },
    removeEventListener: () => { listener = null; },
    async sendReport(_: number, data: BufferSource) {
      const packet = new Uint8Array(data as Uint8Array);
      const reply = new Uint8Array(16);
      reply.set(packet.subarray(0, 5));
      reply[1] = 0;
      if (packet[0] === PULSAR_COMMAND.encryptionData) {
        reply[9] = cid;
        reply[10] = mid;
      }
      const address = (packet[2]! << 8) | packet[3]!;
      if (packet[0] === PULSAR_COMMAND.deviceOnline) reply[5] = 1;
      if (packet[0] === PULSAR_COMMAND.readFlashData) reply.set(flash.subarray(address, address + packet[4]!), 5);
      if (packet[0] === PULSAR_COMMAND.writeFlashData) flash.set(packet.subarray(5, 5 + packet[4]!), address);
      queueMicrotask(() => listener?.({ reportId: 8, data: new DataView(reply.buffer) } as HIDInputReportEvent));
    },
  };
  return fake as unknown as HIDDevice & { flash: Uint8Array };
}

test("resolves model names and preserves product-name and generic fallbacks", async () => {
  for (const { options, expected } of [
    { options: { productId: 0x5406, cid: 0x57, mid: 0x14 }, expected: "Pulsar X3 CrazyLight Mini" },
    { options: { productId: 0x5406, cid: 0x57, mid: 0x11 }, expected: "Pulsar Xlite CrazyLight Mini" },
    { options: { productId: 0x5406, cid: 0x57, mid: 0x12 }, expected: "Pulsar Xlite CrazyLight Mini" },
    { options: { productId: 0x5406, cid: 0x57, mid: 0x22 }, expected: "Pulsar Xlite CrazyLight Medium" },
    { options: { productId: 0x5406, cid: 0x57, mid: 0x47 }, expected: "Pulsar Xlite CrazyLight Medium" },
    { options: { productId: 0x5406, cid: 0x57, mid: 0x48 }, expected: "Pulsar X3 CrazyLight Medium" },
    { options: { productId: 0x5406, cid: 0x57, mid: 0x15 }, expected: "Pulsar X3 LHD CrazyLight Mini" },
    { options: { productId: 0x5406 }, expected: "Pulsar CrazyLight 8K Dongle" },
    { options: { productId: 0x5406, cid: 0x58, mid: 0x14 }, expected: "Pulsar CrazyLight 8K Dongle" },
    { options: { productId: 0x5406, cid: 0x57, mid: 0xff }, expected: "Pulsar CrazyLight 8K Dongle" },
    { options: { productId: 0x5403, cid: 0x57, mid: 0x04 }, expected: "Pulsar X2 CrazyLight Mini" },
    { options: { productId: 0x3414, cid: 0x57, mid: 0x14 }, expected: "Pulsar X3 CrazyLight Mini" },
    { options: { productId: 0x5403 }, expected: "Pulsar 8K Dongle" },
    { options: { vendorId: 0x3554, productId: 0x5406 }, expected: "Pulsar 8K Dongle" },
    { options: { vendorId: 0x3554, cid: 0x57, mid: 0x04 }, expected: "Pulsar 8K Dongle" },
    { options: { cid: 0x57, mid: 0xff }, expected: "Pulsar 8K Dongle" },
    { options: { cid: 0x58, mid: 0x04 }, expected: "Pulsar 8K Dongle" },
    { options: { productName: "Pulsar X2 Wireless" }, expected: "Pulsar X2 Wireless" },
    { options: { productName: "" }, expected: "Pulsar Mouse" },
  ]) {
    const status = await new PulsarHidClient(flashDevice(options)).readStatus();
    assert.equal(status.name, expected, JSON.stringify(options));
  }
});

test("names other Pulsar families and editions from the handshake on wired and receiver PIDs", async () => {
  for (const productId of [0x3506, 0x5406]) {
    for (const [mid, name] of [
      [0x07, "Pulsar TenZ Signature Edition"],
      [0x17, "Pulsar X2H CrazyLight Mini"],
      [0x19, "Pulsar X2N CrazyLight Mini"],
      [0x1f, "Pulsar X2A Medium Pulsar By You XS-1"],
      [0x24, "Pulsar Lab. X2F"],
      [0x26, "Pulsar JV-X Pro Series"],
      [0x2d, "Pulsar X VSPO! Asumi Sena"],
      [0x44, "Pulsar ZywOo The Chosen Mouse Gen.2"],
      [0x65, "Pulsar Feinmann F01 Noctua Edition"],
      [0x6b, "Pulsar TenZ 2.0 Mini Misty Blue"],
      [0x6d, "Pulsar X2 CrazyLight Medium Forest"],
      [0x93, "Pulsar X2 CrazyLight 2 Medium 2026 PRX Edition"],
    ] satisfies [number, string][]) {
      const fake = flashDevice({ productId, cid: 0x57, mid });
      assert.equal(PulsarHidClient.isSupported(fake), true);
      assert.equal((await new PulsarHidClient(fake).readStatus()).name, name);
    }
  }
});

test("unnamed vendor placeholders and out-of-range MIDs retain the fallback", async () => {
  for (const mid of [0x00, 0x6c, 0x6f, 0x89, 0x95, 0x96, 0xff]) {
    const fake = flashDevice({ productId: 0x5406, cid: 0x57, mid });
    assert.equal((await new PulsarHidClient(fake).readStatus()).name, "Pulsar CrazyLight 8K Dongle");
  }
});

test("names Nordic-family Pulsar mice from the handshake, and only with CID 6", async () => {
  for (const [mid, name] of [
    [0x07, "Pulsar Xlite V3"],
    [0x08, "Pulsar X2A Wireless"],
    [0x09, "Pulsar X2A Mini Wireless"],
    [0x0f, "Pulsar Xlite V3 Large"],
  ] satisfies [number, string][]) {
    const fake = flashDevice({ vendorId: 0x3554, productId: 0xf509, cid: 6, mid });
    assert.equal(PulsarHidClient.isSupported(fake), true);
    assert.equal((await new PulsarHidClient(fake).readStatus()).name, name);
  }
  // A shared receiver with an unknown MID, or another CID, keeps the product name.
  for (const options of [
    { vendorId: 0x3554, productId: 0xf509, cid: 6, mid: 0xff },
    { vendorId: 0x3554, productId: 0xf509, cid: 5, mid: 0x08 },
  ]) {
    const fake = flashDevice({ ...options, productName: "Pulsar 4K Wireless Receiver" });
    assert.equal((await new PulsarHidClient(fake).readStatus()).name, "Pulsar 4K Wireless Receiver");
  }
});

test("reads and writes the Nordic sleep timer at 0xB7, not 0xAD", async () => {
  const fake = flashDevice({ vendorId: 0x3554, productId: 0xf509, cid: 6, mid: 0x08 });
  fake.flash[0xad] = 6;
  fake.flash[0xb7] = 60;
  const client = new PulsarHidClient(fake);
  assert.equal((await client.readStatus()).sleepTimeout, 60);
  await client.open();
  await client.setSleepTimeout(12);
  assert.equal(fake.flash[0xb7], 12);
  assert.equal(fake.flash[0xad], 6);
});

test("maps the Nordic two-stop lift-off without inventing a Low step", async () => {
  const fake = flashDevice({ vendorId: 0x3554, productId: 0xf509, cid: 6, mid: 0x08 });
  const client = new PulsarHidClient(fake);
  for (const [code, level] of [[1, "Medium"], [2, "High"], [3, null]] as const) {
    fake.flash[10] = code;
    const status = await client.readStatus();
    assert.equal(status.liftOffDistance, level);
    assert.deepEqual(status.supportedLiftOffDistances, ["Medium", "High"]);
  }
  await client.open();
  await assert.rejects(() => client.setLiftOffDistance("Low"), /1 mm and 2 mm/);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.equal(fake.flash[10], 1);
});

test("other 0x3554 receivers keep the three-stop lift-off and the 0xAD sleep byte", async () => {
  const fake = flashDevice({ vendorId: 0x3554, productId: 0x0002, cid: 6, mid: 0x08 });
  fake.flash[10] = 3;
  fake.flash[0xad] = 30;
  fake.flash[0xb7] = 60;
  const client = new PulsarHidClient(fake);
  const status = await client.readStatus();
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.supportedLiftOffDistances, undefined);
  assert.equal(status.sleepTimeout, 30);
  await client.open();
  assert.equal(await client.setLiftOffDistance("Low"), "Low");
  await client.setSleepTimeout(12);
  assert.equal(fake.flash[0xad], 12);
});

function seedEightButtons(fake: HIDDevice & { flash: Uint8Array }): void {
  const table: Array<[number, number]> = [
    [KEY.mouse, 0x0100], [KEY.mouse, 0x0200], [KEY.mouse, 0x0400],
    [KEY.mouse, 0x0800], [KEY.mouse, 0x1000], [KEY.disable, 0x0000],
    [KEY.mouse, 0x0800], [KEY.mouse, 0x1000],
  ];
  table.forEach(([cls, param], index) => {
    fake.flash.set(teevolutionEncodeKeyFunction(cls, param), 96 + index * 4);
  });
}

test("KM=14 Nordic models expose the right-flank pair", async () => {
  for (const mid of [0x08, 0x09, 0x12, 0x13]) {
    const fake = flashDevice({ vendorId: 0x3554, productId: 0xf509, cid: 6, mid });
    seedEightButtons(fake);
    assert.deepEqual((await new PulsarHidClient(fake).readStatus()).buttonMappings, {
      Left: "Left Click", Right: "Right Click", Middle: "Middle Click",
      Back: "Backward", Forward: "Forward", DPI: "Disable",
      "Right Back": "Backward", "Right Front": "Forward",
    });
  }
});

test("other Nordic models keep the right-flank slots out of the button map", async () => {
  const fake = flashDevice({ vendorId: 0x3554, productId: 0xf509, cid: 6, mid: 0x07 });
  seedEightButtons(fake);
  const mappings = (await new PulsarHidClient(fake).readStatus()).buttonMappings!;
  assert.deepEqual(Object.keys(mappings), ["Left", "Right", "Middle", "Back", "Forward", "DPI"]);
});

test("remaps the right-flank buttons at 0x78 and 0x7C", async () => {
  const fake = flashDevice({ vendorId: 0x3554, productId: 0xf509, cid: 6, mid: 0x08 });
  seedEightButtons(fake);
  const client = new PulsarHidClient(fake);
  await client.open();
  await assert.rejects(() => client.setButtonMapping("Left", "Backward"), /Left Click/);
  await client.setButtonMapping("Right Back", "Forward");
  assert.deepEqual([...fake.flash.subarray(0x78, 0x7c)], [...teevolutionEncodeKeyFunction(KEY.mouse, 0x1000)]);
  await client.setButtonMapping("Right Front", "Backward");
  assert.deepEqual([...fake.flash.subarray(0x7c, 0x80)], [...teevolutionEncodeKeyFunction(KEY.mouse, 0x0800)]);
  await assert.rejects(() => client.setButtonMapping("Right Side", "Forward"), /no "Right Side"/);
});

test("KM=10 Nordic models do not offer the right-flank buttons", async () => {
  const fake = flashDevice({ vendorId: 0x3554, productId: 0xf509, cid: 6, mid: 0x07 });
  await assert.rejects(
    () => new PulsarHidClient(fake).setButtonMapping("Right Back", "Forward"),
    /no "Right Back"/,
  );
});

test("setButtonMapping writes one key record at 96 + 4 * slot", async () => {
  const fake = flashDevice();
  [[KEY.mouse, 0x0100], [KEY.mouse, 0x0200], [KEY.mouse, 0x0400], [KEY.mouse, 0x0800], [KEY.mouse, 0x1000], [KEY.dpi, 0x0100]]
    .forEach(([cls, param], index) => fake.flash.set(teevolutionEncodeKeyFunction(cls!, param!), 96 + index * 4));
  const client = new PulsarHidClient(fake);
  await client.open();
  await client.setButtonMapping("DPI", "Middle Click");
  assert.deepEqual([...fake.flash.subarray(116, 120)], [...teevolutionEncodeKeyFunction(KEY.mouse, 0x0400)]);
  await assert.rejects(() => client.setButtonMapping("Left", "Backward"), /Left Click/);
});
