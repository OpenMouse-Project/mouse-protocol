import assert from "node:assert/strict";
import test from "node:test";
import { LAMZU_ATLANTIS_COMMAND as COMMAND } from "@openmouse/protocol/lamzu";
import { HATOR_QUASAR_3_ULTRA_RECEIVER_ID, HATOR_VENDOR_ID } from "@openmouse/protocol/hator";
import { DEVICE_DRIVERS, createSupportedClient, deviceBrand } from "../registry.ts";
import { SUPPORTED_HID_FILTERS } from "../vendors.ts";
import { HatorHidClient } from "./hid.ts";

/** Flash 0 to 188, read from a Quasar 3 Ultra 8K behind 0x379a:0x0cec. */
const FLASH = Buffer.from(
  "4015064f0451005500550352070700470f0f00371313002f171700271f1f00173f3f00d73f3f00d73f3f00d7"
  + "ffff00570000ff56ff00ff5700ff0056ff00005600ffff57ff00ff57ff00ff57025310450154" + "0055"
  + "ff00ff57005580d503520055" + "0101005301020052010400500500005005000050020100520202005102030050"
  + "0700004e08040049040a0344" + "000000550000005500000055000000550000005501ff00000900" + "4c00"
  + "550055015401540055005500550055" + "5afb00550a4b", "hex");

class FakeQuasar extends EventTarget {
  readonly vendorId = HATOR_VENDOR_ID;
  readonly productId = HATOR_QUASAR_3_ULTRA_RECEIVER_ID;
  readonly productName = "Quasar 3UL";
  readonly collections = [{
    usagePage: 0xff02, usage: 2, children: [], featureReports: [],
    inputReports: [{ reportId: 8 }], outputReports: [{ reportId: 8 }],
  }];
  opened = false;
  flash = new Uint8Array(512).fill(0xff);

  constructor() { super(); this.flash.set(FLASH); }
  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }
  async sendReport(_id: number, data: BufferSource): Promise<void> {
    const body = new Uint8Array(data as ArrayBuffer);
    const address = (body[2]! << 8) | body[3]!;
    const reply = new Uint8Array(16);
    reply.set(body.subarray(0, 5));
    if (body[0] === COMMAND.readFlashData) reply.set(this.flash.subarray(address, address + body[4]!), 5);
    else if (body[0] === COMMAND.writeFlashData) this.flash.set(body.subarray(5, 5 + body[4]!), address);
    // Captured handshake, battery and firmware replies.
    else if (body[0] === 0x01) reply.set([0xc4, 0xf6, 0xfa, 0x53, 0x28, 0x09, 0x05], 5);
    else if (body[0] === COMMAND.batteryLevel) reply.set([0x5f, 0x00, 0x0f, 0xec], 5);
    else if (body[0] === COMMAND.readVersionId) reply.set([0x02, 0x17], 5);
    reply[15] = (0x55 - reply.reduce((sum, byte) => sum + byte, 8)) & 0xff;
    queueMicrotask(() => this.dispatchEvent(
      Object.assign(new Event("inputreport"), { reportId: 8, data: new DataView(reply.buffer) })));
  }
}

const asDevice = (fake: FakeQuasar) => fake as unknown as HIDDevice;

test("the Quasar 3 Ultra receiver has a picker filter and exactly one driver", () => {
  const device = asDevice(new FakeQuasar());
  assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(device)).length, 1);
  const client = createSupportedClient(device);
  assert.ok(client instanceof HatorHidClient);
  assert.equal(deviceBrand(client), "Hator");
  assert.ok(SUPPORTED_HID_FILTERS.some((filter) =>
    filter.vendorId === 0x379a && filter.productId === 0x0cec && filter.usagePage === 0xff02));
});

test("the captured Quasar 3 Ultra flash decodes to its settings", async () => {
  const status = await new HatorHidClient(asDevice(new FakeQuasar())).readStatus();
  assert.equal(status.name, "Hator Quasar 3 Ultra 8K");
  assert.deepEqual(status.dpiStages, [400, 800, 1000, 1200, 1600, 3200]);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 8000);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.batteryPercent, 95);
  assert.equal(status.motionSync, true);
  assert.equal(status.debounceMs, 0);
  assert.equal(status.dpiLedMode, 0);
});

test("writes use the CompX bytes and stay inside the vendor's limits", async () => {
  const fake = new FakeQuasar();
  const client = new HatorHidClient(asDevice(fake));
  await client.readStatus();
  await client.setPollingRate(2000);
  assert.deepEqual([...fake.flash.subarray(0, 2)], [0x10, 0x45]);
  await client.setLiftOffDistance("High");
  assert.deepEqual([...fake.flash.subarray(10, 12)], [0x02, 0x53]);
  await client.setDpiStageValue(5, 30000);
  assert.deepEqual([...fake.flash.subarray(32, 36)], [0x57, 0x57, 0x88, 0x1f]);
  await assert.rejects(client.setDpiStageValue(5, 30050));
  await assert.rejects(client.setDebounceTime(21));
});

test("the backlight reads, writes and turns off the way Hator's configurator does", async () => {
  const fake = new FakeQuasar();
  const client = new HatorHidClient(asDevice(fake));
  const captured = (await client.readStatus()).lighting!;
  // Captured with the light off: rainbow, red, speed 10, brightness 1.
  assert.deepEqual(
    [captured.mode, captured.color, captured.speed, captured.brightness, captured.lightsOffWhileMoving],
    ["Off", "#ff0000", 10, 10, false]);

  await client.setLighting({ ...captured, mode: "Static", color: "#12AB34", speed: 4, brightness: 70 });
  assert.deepEqual([...fake.flash.subarray(160, 169)], [0x03, 0x12, 0xab, 0x34, 0x03, 0x06, 0x58, 0x01, 0x54]);
  assert.equal(await client.setLightsOffWhileMoving(true), true);
  assert.deepEqual([...fake.flash.subarray(179, 181)], [0x01, 0x54]);
  const live = (await client.readStatus(true)).lighting!;
  assert.equal(live.mode, "Static");
  assert.equal(live.lightsOffWhileMoving, true);

  const record = [...fake.flash.subarray(160, 167)];
  assert.equal((await client.setLighting({ ...live, mode: "Off" })).mode, "Off");
  assert.deepEqual([...fake.flash.subarray(160, 169)], [...record, 0x00, 0x55]);

  const before = [...fake.flash];
  await assert.rejects(client.setLighting({ ...live, mode: "Marquee" }));
  await assert.rejects(client.setLighting({ ...live, speed: 11 }));
  await assert.rejects(client.setLighting({ ...live, brightness: 0 }));
  await assert.rejects(client.setLighting({ ...live, color: "red" }));
  assert.deepEqual([...fake.flash], before);
});

test("a failed backlight read-back does not leave the old value cached", async () => {
  const fake = new FakeQuasar();
  const client = new HatorHidClient(asDevice(fake));
  const captured = (await client.readStatus()).lighting!;
  const lit = { ...captured, mode: "Neon" as const };
  for (const write of [() => client.setLighting(lit), () => client.setLightsOffWhileMoving(true)]) {
    const send = fake.sendReport.bind(fake);
    // The write lands, but the read-back comes back with a broken seal.
    fake.sendReport = async (id, data) => {
      const reading = new Uint8Array(data as ArrayBuffer)[0] === COMMAND.readFlashData;
      if (reading) fake.flash[168]! ^= 0xff;
      await send(id, data);
      if (reading) fake.flash[168]! ^= 0xff;
    };
    await assert.rejects(write());
    fake.sendReport = send;
  }
  const live = (await client.readStatus(true)).lighting!;
  assert.equal(live.mode, "Neon");
  assert.equal(live.lightsOffWhileMoving, true);
});
