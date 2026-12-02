import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import {
  HASTE2_RECEIVER_PID, HASTE2_USB_PID, READ, WRITE, deviceInfo, packet, parseDpi, validateDpi,
} from "../../hyperx/haste2-wireless.ts";
import { createSupportedClient } from "../registry.ts";
import { HYPERX_HID_FILTERS } from "../vendors.ts";
import { HyperXHidClient } from "./hid.ts";
import { HyperXHaste2WirelessHidClient } from "./haste2-wireless-hid.ts";

function frame(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(64);
  bytes.set(Buffer.from(hex, "hex"));
  return bytes;
}

// MIT, © 2026 Plamen Marinov. Captures 01, 02, 04, 05, 06 and 07 at the
// commit linked in the codec. The 12-byte device ID is redacted.
const info = frame("1101000000000000000000000000000000000000000000000000000000000002000000f003970e9901970d0911980f0000000100ff820107eb1e000006");
const windowsInfo = frame("1101000000000000000000000000000000000000000000000000000000000001000200f0039901970e980f0841970d1511000101ff820107eb1e000006");
const cableInfo = frame("1101000000000000000000000000000000000000000000000000000000000000000200f0039901970e980f0000970d1511010101ff820107eb1e000006");
const capturedBattery = frame("510236001a00000f0100");
const dpiAt1000 = frame("32010000081f020700ff00000f000000ff1f00ffff003f0000ff007f00ffffff");
const dpiAt250 = frame("32010000201f020700ff00000f000000ff1f00ffff003f0000ff007f00ffffff");
const capturedLodHigh = frame("3601000000000002");
const capturedBrightness = frame("4001000002");
const capturedButtonHeader = frame("20010000010101");
const capturedButtonPage = frame("2002000001100801");

class FixtureDevice extends EventTarget {
  vendorId = 0x03f0;
  productId: number = HASTE2_RECEIVER_PID;
  productName = "HyperX Pulsefire Haste 2 Wireless";
  opened = false;
  awake = true;
  ignoreWrite = false;
  drop: number | null = null;
  reject: number | null = null;
  emptyDpi = false;
  sent: Uint8Array[] = [];
  tables = [dpiAt1000.slice(4), dpiAt1000.slice(4)];
  lod = [new Uint8Array(5), new Uint8Array(5)];
  brightness = [255, 255];
  lighting = frame("00000000003200").slice(4, 32);
  buttons: number[] = [];
  collections = [{
    usagePage: 0xff00, usage: 1, children: [],
    inputReports: [0x11, 0x33, 0xff].map((reportId) => ({ reportId, items: [{ reportCount: 63, reportSize: 8 }] })),
    outputReports: [0x10, 0x32].map((reportId) => ({ reportId, items: [{ reportCount: 63, reportSize: 8 }] })),
    featureReports: [],
  }];
  asHid(): HIDDevice { return this as unknown as HIDDevice; }
  async open() { this.opened = true; }
  async close() { this.opened = false; }

  input(frame: Uint8Array, size = 63) {
    // Include a nonzero backing-buffer offset to cover DataView slicing.
    const data = new Uint8Array(70);
    data.set(frame.subarray(1, size + 1), 2);
    this.dispatchEvent(Object.assign(new Event("inputreport"), { reportId: frame[0], data: new DataView(data.buffer, 2, size) }));
  }

  async sendReport(id: number, data: Uint8Array) {
    assert.equal(data.length, 63);
    assert.ok(id > 0);
    const [sub, slot] = data;
    const out = packet([id, sub], data.subarray(1));
    this.sent.push(out);
    const ack = frame("ff01");
    ack.set([id, sub, Number(this.reject === id)], 14);
    if (this.drop === id) return;
    this.input(ack);
    if (this.reject === id) return;
    const reply = (payload: ArrayLike<number> = []) => this.input(packet([id + 1, sub], payload));
    switch (`${id}:${sub}`) {
      case "16:1":
        this.input(windowsInfo, 62);
        this.input(packet([0x11, 2]));
        this.input(this.productId === HASTE2_USB_PID ? cableInfo : windowsInfo);
        break;
      case "82:1": reply([Number(this.awake)]); break;
      case "80:2": this.input(capturedBattery); break;
      case "50:2":
        reply(this.emptyDpi ? [] : this.tables[slot]);
        this.emptyDpi = false;
        break;
      case "54:2": reply(this.lod[slot]); break;
      case "64:2": reply([this.brightness[slot]]); break;
      case "66:3": reply(this.lighting); break;
      case "32:3": reply(this.buttons.length ? [1, this.buttons.length / 4] : [0]); break;
      case "32:4": reply([1, 0, ...this.buttons]); break;
      case "50:1": if (!this.ignoreWrite) this.tables[slot] = out.slice(4); break;
      case "54:1": this.lod[slot] = out.slice(4, 9); break;
      case "64:1": this.brightness[slot] = out[4]; break;
      case "66:2": this.lighting = out.slice(4, 32); reply([1]); break;
      case "32:5": this.buttons = []; break;
      case "32:1": break;
      case "32:2": this.buttons = Array.from(out.slice(4, 8)); reply(); break;
      default: assert.fail(`unexpected request ${id}:${sub}`);
    }
  }
}

test("registry and picker claim only numbered Haste 2 control collections", async () => {
  const fixture = new FixtureDevice();
  for (const productId of [HASTE2_RECEIVER_PID, HASTE2_USB_PID]) {
    fixture.productId = productId;
    assert.ok(createSupportedClient(fixture.asHid()) instanceof HyperXHaste2WirelessHidClient);
    assert.equal(HyperXHidClient.isSupported(fixture.asHid()), false);
    assert.ok(HYPERX_HID_FILTERS.some((filter) => filter.vendorId === 0x03f0 && filter.productId === productId));
  }
  fixture.collections.push(fixture.collections[0]);
  assert.equal(HyperXHaste2WirelessHidClient.isSupported(fixture.asHid()), false);
  fixture.collections.pop();
  assert.equal((await new HyperXHaste2WirelessHidClient(fixture.asHid()).readStatus()).connectionType, "Wired");
  assert.ok(fixture.sent.every((report) => report[0] !== READ.link[0]));
  fixture.collections[0].outputReports[0].items[0].reportCount = 64;
  assert.equal(HyperXHaste2WirelessHidClient.isSupported(fixture.asHid()), false);
  fixture.productId = 0x028e;
  assert.ok(createSupportedClient(fixture.asHid()) instanceof HyperXHidClient);
});

test("both real device-information layouts and model DPI limits", () => {
  for (const reply of [info, windowsInfo, cableInfo]) {
    deviceInfo(reply, HASTE2_RECEIVER_PID);
    deviceInfo(reply, HASTE2_USB_PID);
    assert.throws(() => deviceInfo(reply, 0x028e), /unexpected/);
  }
  for (const valid of [200, 250, 26000]) validateDpi(valid);
  for (const invalid of [150, 201, 26050, NaN]) assert.throws(() => validateDpi(invalid));
  assert.throws(() => parseDpi(packet([0x33, 2], [1, 1, 0])), /invalid DPI/);
  assert.throws(() => parseDpi(packet([0x33, 2], [8, 1, 1])), /invalid DPI/);
});

test("reads only on attach and matches real receiver packets on explicit edits", async () => {
  const device = new FixtureDevice();
  const client = new HyperXHaste2WirelessHidClient(device.asHid());
  const state = await client.readStatus();
  assert.equal(state.batteryPercent, 54);
  assert.equal(state.batteryVoltageMv, 3840);
  assert.equal(state.dpi, 1600);
  assert.deepEqual(state.dpiStages, [400, 800, 1600, 3200, 6400]);
  assert.equal(state.activeDpiStage, 2);
  assert.equal(state.liftOffDistance, "Low");
  assert.equal(state.buttonMappings?.Forward, "Forward");
  assert.ok(device.sent.every((out) => Object.values(READ).some(([id, sub]) => out[0] === id && out[1] === sub)));
  assert.equal(await client.setPollingRate(250), 250);
  assert.ok(device.sent.some((out) => Buffer.from(out).equals(dpiAt250)));
  await client.setLiftOffDistance("High");
  assert.ok(device.sent.some((out) => Buffer.from(out).equals(capturedLodHigh)));
  await client.setLighting({ mode: null, color: null, speed: null, brightness: 1 });
  assert.ok(device.sent.some((out) => Buffer.from(out).equals(capturedBrightness)));
  const lighting = await client.setLighting({ mode: "Breathing single", color: "#00ff00", speed: 206, brightness: 1 });
  assert.equal(lighting.color, "#00ff00");
  assert.equal(lighting.speed, 206);
  assert.ok(device.sent.some((out) => Buffer.from(out).equals(frame("42020000023200000100ff00"))));
  await client.setButtonMapping("Forward", "Back");
  assert.ok(device.sent.some((out) => Buffer.from(out).equals(capturedButtonHeader)));
  assert.ok(device.sent.some((out) => Buffer.from(out).equals(capturedButtonPage)));
  await client.setButtonMapping("Forward", "Forward");
  assert.deepEqual(device.buttons, []);
  await assert.rejects(client.setButtonMapping("Left click", "Back"), /unavailable/);
  device.buttons = [2, 0x20, 4, 0];
  const before = device.sent.length;
  await assert.rejects(client.setButtonMapping("Forward", "Back"), /cannot safely rewrite/);
  assert.ok(device.sent.slice(before).every((out) => out[0] !== 0x20 || out[1] >= 3 && out[1] <= 4));
});

test("serializes read-modify-verify, isolates devices, and saves only explicitly", async () => {
  const first = new FixtureDevice();
  const other = new FixtureDevice();
  const client = new HyperXHaste2WirelessHidClient(first.asHid());
  const independent = new HyperXHaste2WirelessHidClient(other.asHid());
  await Promise.all([client.setDpiStageValue(2, 200), client.setDpiStageColor(2, "#123456"), independent.setPollingRate(500)]);
  assert.equal((await client.readStatus()).dpiStageColors?.[2], "#123456");
  assert.equal((await client.readStatus()).dpi, 200);
  assert.equal((await independent.readStatus()).dpi, 1600);
  assert.equal((await independent.readStatus()).pollingRateHz, 500);
  assert.equal((await client.readOnboardSettings()).dpiStages[2].dpi, 1600);
  await client.saveOnboardSettings();
  assert.equal((await client.readOnboardSettings()).dpiStages[2].dpi, 200);
  await client.setDpiStageCount(1);
  await client.setDpiStageCount(5);
  assert.equal((await client.readStatus()).dpiStages?.length, 5);
  await assert.rejects(client.setPollingRate(2000), /125, 250/);
  first.ignoreWrite = true;
  await assert.rejects(client.setDpi(26000), /did not retain/);
  first.reject = WRITE.dpi[0];
  await assert.rejects(client.setPollingRate(500), /rejected/);
});

test("checks receiver sleep, times out missing replies, and cancels outstanding reads on close", async () => {
  const device = new FixtureDevice();
  const client = new HyperXHaste2WirelessHidClient(device.asHid());
  device.awake = false;
  await assert.rejects(client.setDpi(800), /wake/);
  assert.ok(device.sent.every((out) => out[0] === READ.info[0] || out[0] === READ.link[0]));
  device.awake = true;
  device.emptyDpi = true;
  assert.equal((await client.readStatus()).dpi, 1600);
  device.drop = READ.dpi[0];
  await assert.rejects(client.readStatus(), /timed out/);
  const pending = client.readStatus();
  const rejected = assert.rejects(pending, /disconnected/);
  await setImmediate();
  await client.close();
  await rejected;
  device.drop = null;
  assert.equal((await client.readStatus()).dpi, 1600);
});
