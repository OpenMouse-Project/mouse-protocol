import assert from "node:assert/strict";
import test from "node:test";

import {
  ATK_BUTTON_CLASS,
  ATK_R1_MACRO_START_TYPES,
  atkDpiOptionsForSensor,
  atkDpiStageLength,
  atkPackDpiStage,
  atkPackDpiStageForSensor,
  atkUnpackDpiStageForSensor,
} from "@openmouse/protocol/atk";
import { wePackScalarPair } from "@openmouse/protocol/endgame-gear-we";
import { AtkHidClient } from "./hid.ts";
import { atkCatalogDevice, atkCatalogSensorForCidMid } from "./products.ts";
import { PulsarHidClient } from "../pulsar/pulsar-hid.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { SUPPORTED_HID_FILTERS } from "../vendors.ts";

type Sent = { reportId: number; data: Uint8Array };

/**
 * Minimal controllable stand-in for an ATK/VXE config interface: it records outgoing frames
 * and answers each incoming read with the next queued reply, dispatching the
 * input report on an idle callback so the driver's exchange promise resolves.
 */
class FakeAtkDevice {
  vendorId = 0x373b;
  productId = 0x1085;
  productName = "Wireless mouse -1k dongle";
  opened = false;
  collections = [{
    usagePage: 0xff02,
    usage: 0x0002,
    children: [],
    featureReports: [],
    inputReports: [],
    outputReports: [],
  }];

  readonly sent: Sent[] = [];
  readonly writeFailures = new Set<number>();
  readonly readFailures = new Set<number>();
  replies: number[][] = [];
  identifyFailures = 0;
  ignoredCommands = new Set<number>();
  private writeCount = 0;
  private readCount = 0;
  private listeners = new Set<(event: HIDInputReportEvent) => void>();

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  async forget(): Promise<void> {}

  addEventListener(
    type: string,
    listener: (event: HIDInputReportEvent) => void,
    _options?: boolean | AddEventListenerOptions,
  ): void {
    if (type === "inputreport") this.listeners.add(listener);
  }

  removeEventListener(
    type: string,
    listener: (event: HIDInputReportEvent) => void,
    _options?: boolean | EventListenerOptions,
  ): void {
    if (type === "inputreport") this.listeners.delete(listener);
  }

  async sendReport(reportId: number, data: ArrayBuffer): Promise<void> {
    const frame = new Uint8Array(data);
    this.sent.push({ reportId, data: frame });
    if (frame[0] === 0x08) {
      const readIndex = this.readCount++;
      if (this.readFailures.has(readIndex)) throw new Error(`read ${readIndex + 1} failed`);
    }
    // EEPROM writes (0x07) are fire-and-forget; read and informational
    // commands (0x04 battery, 0x08 EEPROM, 0x10 identity, 0x12 version) get a reply.
    if (frame[0] === 0x07) {
      const writeIndex = this.writeCount++;
      if (this.writeFailures.has(writeIndex)) throw new Error(`write ${writeIndex + 1} failed`);
      return;
    }
    if (frame[0] === 0x10 && this.identifyFailures > 0) {
      this.identifyFailures -= 1;
      throw new Error("mouse asleep");
    }
    if (this.ignoredCommands.has(frame[0]!)) return;
    const reply = this.replies.shift();
    if (!reply) return;
    const payload = new Uint8Array(reply);
    queueMicrotask(() => {
      for (const listener of this.listeners) {
        listener({ reportId, data: new DataView(payload.buffer) } as HIDInputReportEvent);
      }
    });
  }

  async sendFeatureReport(_reportId: number, _data: ArrayBuffer): Promise<void> {
    throw new Error("not used by the ATK driver");
  }

  async receiveFeatureReport(_reportId: number): Promise<DataView> {
    throw new Error("not used by the ATK driver");
  }
}

function device(productId = 0x1085, productName = "Wireless mouse -1k dongle"): HIDDevice {
  const fake = new FakeAtkDevice();
  fake.productId = productId;
  fake.productName = productName;
  return fake as unknown as HIDDevice;
}

/** 16-byte EEPROM read reply for address 0x0070 carrying the given data row. */
function readReply(row: number[]): number[] {
  const frame = [0x08, 0x00, 0x00, 0x70, 0x04, ...row, 0, 0, 0, 0, 0, 0, 0];
  sealReply(frame);
  return frame;
}

/** 16-byte read reply echoing `data` at the given EEPROM address. */
function reply(cmd: number, address: number, data: number[]): number[] {
  const frame = [cmd, 0x00, (address >> 8) & 0xff, address & 0xff, data.length, ...data];
  while (frame.length < 16) frame.push(0x00);
  sealReply(frame);
  return frame;
}

function sealReply(frame: number[]): void {
  frame[15] = (0x55 - 0x08 - frame.slice(0, 15).reduce((total, byte) => total + byte, 0)) & 0xff;
}

function wrote(fake: HIDDevice): Uint8Array {
  const write = (fake as unknown as FakeAtkDevice).sent.find(({ reportId, data }) =>
    reportId === 8 && data[0] === 0x07);
  assert.ok(write, "expected a write frame");
  return write!.data;
}

function assertR1LiveSettingsWrite(fake: HIDDevice, selector: number, value: number): void {
  const write = wrote(fake);
  assert.equal(write[2], 0x00);
  assert.equal(write[3], 0x70, "live-settings register");
  assert.equal(write[4], 0x04);
  assert.equal(write[5], selector);
  assert.equal(write[6], value);
  assert.equal(write[7], 0x00);
  assert.equal(write[8], 0x55 - value, "0x55 - value");
  assert.equal(sumFrame(8, write), 0x55, "frame checksum");
}

function sumFrame(reportId: number, payload: Uint8Array): number {
  let sum = reportId;
  for (const byte of payload) sum += byte & 0xff;
  return sum & 0xff;
}

function button(keyClass: number, value1: number, value2 = 0): number[] {
  return [keyClass, value1, value2, (0x55 - keyClass - value1 - value2) & 0xff];
}

test("support is limited to 0x373b with the vendor config collection", () => {
  assert.equal(AtkHidClient.isSupported(device(0x1085)), true);
  assert.equal(AtkHidClient.isSupported(device(0x11d5, "ATK dongle")), true);
  assert.equal(AtkHidClient.isSupported({ ...device(), vendorId: 0x1234 }), false);
});

test("R1 SE+ transports are claimed without overlapping the Pulsar fallback", () => {
  const wired = device(0xf58f, "VXE R1SE+");
  Object.assign(wired, { vendorId: 0x3554 });
  const collection = wired.collections[0]!;
  collection.inputReports = [{ reportId: 0x08, items: [] }];
  collection.outputReports = [{ reportId: 0x08, items: [] }];
  const receiver = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(receiver, { vendorId: 0x3554 });

  assert.equal(AtkHidClient.isSupported(wired), true);
  assert.equal(AtkHidClient.isSupported(receiver), true);
  assert.equal(PulsarHidClient.isSupported(wired), false);
  assert.equal(PulsarHidClient.isSupported(receiver), false);
  assert.ok(createSupportedClient(wired) instanceof AtkHidClient);
  assert.ok(createSupportedClient(receiver) instanceof AtkHidClient);
  assert.equal(SUPPORTED_HID_FILTERS.some((filter) =>
    filter.vendorId === 0x3554 && filter.productId === 0xf58f
      && filter.usagePage === 0xff02 && filter.usage === 2), true);
  assert.equal(SUPPORTED_HID_FILTERS.some((filter) =>
    filter.vendorId === 0x3554 && filter.productId === 0xf58e
      && filter.usagePage === 0xff02 && filter.usage === 2), true);
});

test("R1 receiver advertises only its stock polling rates", () => {
  const wlmouseStyle = new AtkHidClient(device(0x1085));
  const compxReceiverDevice = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(compxReceiverDevice, { vendorId: 0x3554 });
  const compxReceiver = new AtkHidClient(compxReceiverDevice);
  const notR1 = new AtkHidClient(device(0x11d5, "ATK dongle"));

  assert.deepEqual(wlmouseStyle.getSupportedPollingRates(), [250, 500, 1000]);
  assert.deepEqual(compxReceiver.getSupportedPollingRates(), [250, 500, 1000]);
  assert.deepEqual(notR1.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);
});

// R1 SE+ / SE / Pro Max share CID/MID with NearLink-flagged A9 entries; on the
// R1 receiver they must keep the R1 list, not the generic NearLink ladder.
for (const mid of [32, 29, 27]) {
test(`R1 receiver keeps its stock polling rates for identity 2,${mid}`, async () => {
  const fake = device(0x1085);
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x02, mid]),
    reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]),
    reply(0x06, 0, [0, 0]),
  ];
  const client = new AtkHidClient(fake);
  await client.readR1ReceiverInfo();

  assert.equal(client.isR1(), true);
  assert.deepEqual(client.getSupportedPollingRates(), [250, 500, 1000]);
  await assert.rejects(client.setPollingRate(125), /does not support/);
});
}

test("the COMPX receiver is wireless even without a product string", () => {
  const receiver = device(0xf58e, "");
  Object.assign(receiver, { vendorId: 0x3554 });
  assert.equal(new AtkHidClient(receiver).isWireless(), true);
});

test("wired R1 SE+ advertises its HUB polling, debounce, and sleep options", () => {
  const wired = device(0xf58f, "VXE R1SE+");
  Object.assign(wired, { vendorId: 0x3554 });
  const client = new AtkHidClient(wired);

  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000]);
  assert.deepEqual(client.getDebounceOptions(), [0, 1, 2, 4, 8, 15, 20]);
  assert.deepEqual(client.getSleepOptions(), [30, 60, 120, 180, 300, 1200, 1500, 1800]);
});

test("wired R1 reads the active profile and six lossless button records", async () => {
  const fake = device(0xf58f, "VXE R1SE+");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x02, 0x20]),
    reply(0x0e, 0, [0x02]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]),
    reply(0x08, 0x0068, [...button(1, 4), ...button(1, 8)]),
    reply(0x08, 0x0070, [...button(1, 16), ...button(9, 1)]),
  ];

  const stored = await new AtkHidClient(fake).readR1StoredConfiguration();
  assert.equal(stored.activeProfile, 3);
  assert.deepEqual(stored.buttons.map(({ id, action, checksumValid }) => ({ id, action, checksumValid })), [
    { id: "left", action: "Left click", checksumValid: true },
    { id: "right", action: "Right click", checksumValid: true },
    { id: "middle", action: "Middle click", checksumValid: true },
    { id: "back", action: "Back", checksumValid: true },
    { id: "forward", action: "Forward", checksumValid: true },
    { id: "bottom", action: "Profile control (0x01, 0x00)", checksumValid: true },
  ]);
  assert.deepEqual((fake as unknown as FakeAtkDevice).sent.map(({ data }) => data[0]), [0x10, 0x0e, 0x08, 0x08, 0x08]);
});

test("wired R1 switches configuration banks with readback", async () => {
  const fake = device(0xf58f, "VXE R1SE+");
  Object.assign(fake, { vendorId: 0x3554 });
  const transport = fake as unknown as FakeAtkDevice;
  transport.ignoredCommands.add(0x0f);
  transport.replies = [reply(0x10, 0, [2, 32]), reply(0x0e, 0, [2])];

  assert.equal(await new AtkHidClient(fake).setR1ActiveProfile(3), 3);
  const selection = transport.sent.find(({ data }) => data[0] === 0x0f)?.data;
  assert.ok(selection);
  assert.deepEqual([...selection!.subarray(0, 7)], [0x0f, 0, 0, 0, 1, 2, 0]);
  assert.equal(sumFrame(8, selection!), 0x55);
});

test("R1 SE receiver switches banks after its silent profile command", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const transport = fake as unknown as FakeAtkDevice;
  // The receiver does not echo SetCurrentConfig; the applied bank is proven by getCurrentConfig.
  transport.ignoredCommands.add(0x0f);
  transport.replies = [reply(0x10, 0x0000, [0x02, 0x29]), reply(0x0e, 0x0000, [1])];

  assert.equal(await new AtkHidClient(fake).setR1ActiveProfile(2), 2);
  const selection = transport.sent.find(({ data }) => data[0] === 0x0f)?.data;
  assert.ok(selection);
  assert.deepEqual([...selection!.subarray(0, 7)], [0x0f, 0, 0, 0, 1, 1, 0]);
  assert.equal(sumFrame(8, selection!), 0x55);
});

test("an ATK NearLink mouse sharing the R1 SE CID/MID does not become an R1", async () => {
  // 0x373b:0x1305 (ATK A9 3.0 NK) reports the same "2,29" pair as the VXE R1
  // SE, so the CID/MID table must not hand it the R1 codecs.
  const near = device(0x1305, "ATK A9 3.0 NK");
  (near as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [0x02, 0x29])];
  const client = new AtkHidClient(near);

  await assert.rejects(
    client.setR1ActiveProfile(1),
    /not available on this connection/,
  );
  // The transport gate would reject this device even without the CID/MID
  // filter, so pin the identity itself: catalog model, and not R1.
  assert.equal(client.displayName(), "ATK A9 3.0 NK");
  assert.equal(client.isR1(), false);
  assert.deepEqual(client.getDpiOptions(), atkDpiOptionsForSensor("CORE26K"));
});

test("R1 receiver telemetry reads online identity and pairing countdown without entering pairing", async () => {
  const fake = device();
  const online = reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]);
  // The Nordic 0xf58e receiver declares only the status byte while retaining
  // its fixed-position RF identifier in the following frame bytes.
  online[4] = 1;
  sealReply(online);
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x02, 0x20]),
    online,
    reply(0x06, 0, [2, 29]),
  ];

  assert.deepEqual(await new AtkHidClient(fake).readR1ReceiverInfo(), {
    online: true,
    status: 1,
    rfId: "CCBBAA",
    pairingStatus: 2,
    pairingSecondsRemaining: 29,
  });
  assert.deepEqual((fake as unknown as FakeAtkDevice).sent.map(({ data }) => data[0]), [0x10, 0x03, 0x06]);
  assert.equal((fake as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x05), false);
});

test("R1 receiver pairing sends the verified R1 SE+ identity", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const transport = fake as unknown as FakeAtkDevice;
  transport.replies = [reply(0x10, 0, [0x02, 0x20]), reply(0x05, 0, [])];

  await new AtkHidClient(fake).startR1ReceiverPairing(0x02, 0x20);

  const request = transport.sent.find(({ data }) => data[0] === 0x05)?.data;
  assert.ok(request);
  assert.deepEqual([...request!.subarray(0, 8)], [0x05, 0, 0, 0, 2, 0x02, 0x20, 0]);
  assert.equal(sumFrame(8, request!), 0x55);
});

test("R1 inspection rejects unsuccessful and corrupt command replies", async () => {
  const failedProfile = device(0xf58f, "VXE R1SE+");
  Object.assign(failedProfile, { vendorId: 0x3554 });
  const failed = reply(0x0e, 0, [0]);
  failed[1] = 1;
  sealReply(failed);
  (failedProfile as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [2, 32]), failed];
  await assert.rejects(new AtkHidClient(failedProfile).readR1StoredConfiguration(), /did not answer/);

  const corruptReceiver = device();
  const corrupt = reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]);
  corrupt[15] ^= 0xff;
  (corruptReceiver as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [2, 32]), corrupt];
  await assert.rejects(new AtkHidClient(corruptReceiver).readR1ReceiverInfo(), /did not answer/);

  const corruptButtons = device(0xf58f, "VXE R1SE+");
  Object.assign(corruptButtons, { vendorId: 0x3554 });
  const corruptButtonGroup = reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]);
  corruptButtonGroup[15] ^= 0xff;
  (corruptButtons as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 32]),
    reply(0x0e, 0, [0]),
    corruptButtonGroup,
  ];
  await assert.rejects(new AtkHidClient(corruptButtons).readR1StoredConfiguration(), /did not answer/);

  const otherR1 = device(0xf58f, "VXE R1");
  Object.assign(otherR1, { vendorId: 0x3554 });
  (otherR1 as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [2, 12])];
  await assert.rejects(new AtkHidClient(otherR1).setR1ActiveProfile(2), /not available on this connection/);
  assert.equal((otherR1 as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x0f), false);

  const corruptColor = device(0xf58f, "VXE R1SE+");
  Object.assign(corruptColor, { vendorId: 0x3554 });
  const invalidGroup = reply(0x08, 0x002c, [1, 2, 3, 4, 5, 6, 7, 8]);
  invalidGroup[15] ^= 0xff;
  (corruptColor as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 32]),
    reply(0x08, 0, [1, 0x54, 2, 0x53, 0, 0x55]),
    invalidGroup,
  ];
  await assert.rejects(new AtkHidClient(corruptColor).setDpiStageColor(0, "#112233"), /did not answer/);
  assert.equal((corruptColor as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x07), false);
});

test("R1 setPollingRate writes the 0x0070 live-settings row", async () => {
  const fake = device(0x1085);
  (fake as unknown as FakeAtkDevice).replies = [readReply([0x0b, 0x02, 0x00, 0x53])];
  const client = new AtkHidClient(fake);

  assert.equal(await client.setPollingRate(500), 500);

  const writes = (fake as unknown as FakeAtkDevice).sent.filter(({ reportId, data }) =>
    reportId === 8 && data[0] === 0x07);
  assert.equal(writes.length, 1);
  const write = writes[0]!.data;
  assert.equal(write[2], 0x00);
  assert.equal(write[3], 0x70);
  assert.equal(write[4], 0x04);
  assert.equal(write[5], 0x0b, "polling selector");
  assert.equal(write[6], 0x02, "500 Hz code");
  assert.equal(write[7], 0x00);
  assert.equal(write[8], 0x53, "0x55 - 0x02");
  assert.equal(sumFrame(8, write), 0x55, "frame checksum");
});

test("R1 polling write is still emitted when the settings row does not echo", async () => {
  const fake = device(0x1085);
  (fake as unknown as FakeAtkDevice).replies = [readReply([0x00, 0x00, 0x00, 0x00])];
  const client = new AtkHidClient(fake);

  const confirmed = await client.setPollingRate(500);
  assert.equal(confirmed, 1000, "falls back to the receiver ceiling on an unknown row");

  const write = (fake as unknown as FakeAtkDevice).sent.find(({ reportId, data }) =>
    reportId === 8 && data[0] === 0x07);
  assert.ok(write, "write should still be sent");
  assert.equal(write!.data[6], 0x02, "500 Hz code");
});

test("R1 setPollingRate rejects rates the dongle cannot do", async () => {
  const client = new AtkHidClient(device(0x1085));
  await assert.rejects(client.setPollingRate(2000), /does not support 2000 Hz/);
});

test("R1 setLiftOffDistance writes the 0x0070 LOD live-settings row", async () => {
  const low = new AtkHidClient(device(0x1085));
  assert.equal(await low.setLiftOffDistance("Low"), "Low");
  assertR1LiveSettingsWrite(low.device, 0x03, 1);

  const high = new AtkHidClient(device(0x1085));
  assert.equal(await high.setLiftOffDistance("High"), "High");
  assertR1LiveSettingsWrite(high.device, 0x03, 2);

  const medium = new AtkHidClient(device(0x1085));
  await assert.rejects(medium.setLiftOffDistance("Medium"), /does not support a medium lift-off distance/);
});

test("R1 setDebounceTime writes the 0x0070 debounce live-settings row", async () => {
  const client = new AtkHidClient(device(0x1085));
  assert.equal(await client.setDebounceTime(4), 4);
  assertR1LiveSettingsWrite(client.device, 0x02, 4);

  const oversized = new AtkHidClient(device(0x1085));
  await assert.rejects(oversized.setDebounceTime(21), /between 1 and 20/);
  const zero = new AtkHidClient(device(0x1085));
  await assert.rejects(zero.setDebounceTime(0), /between 1 and 20/);
});

test("R1 setAngleSnapping writes the 0x0070 angle live-settings row", async () => {
  const on = new AtkHidClient(device(0x1085));
  assert.equal(await on.setAngleSnapping(true), true);
  assertR1LiveSettingsWrite(on.device, 0x01, 0x10);

  const off = new AtkHidClient(device(0x1085));
  assert.equal(await off.setAngleSnapping(false), false);
  assertR1LiveSettingsWrite(off.device, 0x01, 0x00);
});

test("wired R1 writes 125 Hz through the system EEPROM and confirms it", async () => {
  const fake = device(0xf58f, "VXE R1SE+");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x0000, [0x08, 0x4d, 0x02, 0x53, 0x00, 0x55]),
  ];

  assert.equal(await new AtkHidClient(fake).setPollingRate(125), 125);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 7)), [0x00, 0x00, 0x02, 0x08, 0x4d]);
});

test("wired R1 persists zero debounce through the advanced EEPROM", async () => {
  const fake = device(0xf58f, "VXE R1SE+");
  Object.assign(fake, { vendorId: 0x3554 });
  const advanced = [0x04, 0x51, 0x00, 0x55, 0x06, 0x4f, 0x00, 0x55, 0x00, 0x55];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x00a9, advanced),
    reply(0x08, 0x00a9, [0x00, 0x55, ...advanced.slice(2)]),
  ];

  assert.equal(await new AtkHidClient(fake).setDebounceTime(0), 0);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 15)), [0x00, 0xa9, 0x0a, 0x00, 0x55, ...advanced.slice(2)]);
});

test("wired R1 persists LOD and straight-line correction through EEPROM", async () => {
  const lod = device(0xf58f, "VXE R1SE+");
  Object.assign(lod, { vendorId: 0x3554 });
  (lod as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x000a, [0x02, 0x53]),
  ];
  assert.equal(await new AtkHidClient(lod).setLiftOffDistance("High"), "High");
  assert.deepEqual(Array.from(wrote(lod).subarray(2, 7)), [0x00, 0x0a, 0x02, 0x02, 0x53]);

  const line = device(0xf58f, "VXE R1SE+");
  Object.assign(line, { vendorId: 0x3554 });
  const advanced = [0x00, 0x55, 0x00, 0x55, 0x06, 0x4f, 0x00, 0x55, 0x00, 0x55];
  (line as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x00a9, advanced),
    reply(0x08, 0x00a9, [...advanced.slice(0, 6), 0x01, 0x54, ...advanced.slice(8)]),
  ];
  assert.equal(await new AtkHidClient(line).setAngleSnapping(true), true);
  assert.deepEqual(Array.from(wrote(line).subarray(5, 15)), [...advanced.slice(0, 6), 0x01, 0x54, ...advanced.slice(8)]);

  const motion = device(0xf58f, "VXE R1SE+");
  Object.assign(motion, { vendorId: 0x3554 });
  (motion as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x00a9, advanced),
    reply(0x08, 0x00a9, [...advanced.slice(0, 2), 0x01, 0x54, ...advanced.slice(4)]),
  ];
  assert.equal(await new AtkHidClient(motion).setMotionSync(true), true);
  assert.deepEqual(Array.from(wrote(motion).subarray(5, 15)), [...advanced.slice(0, 2), 0x01, 0x54, ...advanced.slice(4)]);
});

test("wired R1 edits the active stage and an arbitrary stage value", async () => {
  const activeDevice = device(0xf58f, "VXE R1SE+");
  Object.assign(activeDevice, { vendorId: 0x3554 });
  (activeDevice as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x08, 0x4d, 0x00, 0x55]),
    reply(0x08, 0x0004, [0x07, 0x4e]),
    reply(0x08, 0x0028, [0x25, 0x25, 0x00, 0x0b]),
  ];
  assert.equal(await new AtkHidClient(activeDevice).setActiveDpiStage(7), 7);
  assert.deepEqual(Array.from(wrote(activeDevice).subarray(2, 7)), [0x00, 0x04, 0x02, 0x07, 0x4e]);

  const valueDevice = device(0xf58f, "VXE R1SE+");
  Object.assign(valueDevice, { vendorId: 0x3554 });
  (valueDevice as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x08, 0x4d, 0x00, 0x55]),
    reply(0x08, 0x0028, [0x25, 0x25, 0x00, 0x0b]),
  ];
  assert.equal(await new AtkHidClient(valueDevice).setDpiStageValue(7, 1600), 1600);
  assert.deepEqual(Array.from(wrote(valueDevice).subarray(2, 9)), [0x00, 0x28, 0x04, 0x25, 0x25, 0x00, 0x0b]);
});

test("wired R1 writes performance, long-range, stage color, and DPI lighting", async () => {
  const performance = device(0xf58f, "VXE R1SE+");
  Object.assign(performance, { vendorId: 0x3554 });
  (performance as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x00b5, [0x01, 0x54, 0x0c, 0x49, 0x01, 0x54]),
    reply(0x08, 0x00b5, [0x01, 0x54, 0x0c, 0x49, 0x00, 0x55]),
  ];
  assert.equal(await new AtkHidClient(performance).setPerformanceMode(false), false);

  const longRange = device(0xf58f, "VXE R1SE+");
  Object.assign(longRange, { vendorId: 0x3554 });
  (longRange as unknown as FakeAtkDevice).ignoredCommands.add(0x16);
  (longRange as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x17, 0x0000, [0x01]),
  ];
  assert.equal(await new AtkHidClient(longRange).setLongRangeMode(true), true);
  assert.equal((longRange as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x16 && data[5] === 1), true);

  const color = device(0xf58f, "VXE R1SE+");
  Object.assign(color, { vendorId: 0x3554 });
  (color as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x02, 0x53, 0x00, 0x55]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x02, 0x53, 0x00, 0x55]),
    reply(0x08, 0x002c, [0x04, 0x00, 0xff, 0x52, 0xff, 0x00, 0x00, 0x56]),
    reply(0x08, 0x002c, [0x01, 0x02, 0x03, 0x4f, 0xff, 0x00, 0x00, 0x56]),
  ];
  assert.equal(await new AtkHidClient(color).setDpiStageColor(0, "#010203"), "#010203");

  const lighting = device(0xf58f, "VXE R1SE+");
  Object.assign(lighting, { vendorId: 0x3554 });
  const expectedLighting = [0x02, 0x53, 0xff, 0x56, 0x03, 0x52, 0x01, 0x54];
  (lighting as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x004c, [0x01, 0x54, 0x80, 0xd5, 0x05, 0x50, 0x00, 0x55]),
    reply(0x08, 0x004c, expectedLighting),
  ];
  await new AtkHidClient(lighting).setDpiLighting(2, 2, 1);
  assert.deepEqual(Array.from(wrote(lighting).subarray(5, 13)), expectedLighting);
});

test("wired R1 accepts its exact sleep options before identity is cached", async () => {
  const fake = device(0xf58f, "VXE R1SE+");
  Object.assign(fake, { vendorId: 0x3554 });
  const advanced = [0x00, 0x55, 0x00, 0x55, 0x06, 0x4f, 0x00, 0x55, 0x00, 0x55];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x00a9, advanced),
    reply(0x08, 0x00a9, [...advanced.slice(0, 4), 0x12, 0x43, ...advanced.slice(6)]),
  ];
  assert.equal(await new AtkHidClient(fake).setSleepTimeout(180), 180);
  assert.deepEqual(Array.from(wrote(fake).subarray(9, 11)), [0x12, 0x43]);
});

test("NON-R1 debounce ceiling still applies on the A9 family", () => {
  assert.equal(new AtkHidClient(device(0x1085)).getDebounceMaxMs(), 20);
  assert.equal(new AtkHidClient(device(0x11d5, "ATK dongle")).getDebounceMaxMs(), 15);
});

test("wired R1 SE+ status uses identity, PAW3395SE, and all configured DPI stages", async () => {
  const fake = device(0xf58f, "VXE R1SE+");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x04, 0x0000, [0x5f, 0x01]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x02, 0x53, 0x00, 0x55]),
    reply(0x08, 0x000c, [0x12, 0x12, 0x00, 0x31]),
    reply(0x08, 0x0010, [0x25, 0x25, 0x00, 0x0b]),
    reply(0x12, 0x0000, [0x03, 0x15]),
    reply(0x08, 0x000a, [0x01, 0x54]),
    reply(0x08, 0x00a9, [0x00, 0x55, 0x00, 0x55, 0x06, 0x4f, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00b5, [0x01, 0x54, 0x0c, 0x49, 0x01, 0x54]),
    reply(0x08, 0x004c, [0x01, 0x54, 0x80, 0xd5, 0x05, 0x50, 0x00, 0x55]),
    reply(0x08, 0x002c, [0x04, 0x00, 0xff, 0x52, 0xff, 0x00, 0x00, 0x56]),
    reply(0x17, 0x0000, [0x00]),
    reply(0x0e, 0x0000, [0x00]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]),
    reply(0x08, 0x0068, [...button(1, 4), ...button(1, 8)]),
    reply(0x08, 0x0070, [...button(1, 16), ...button(2, 1)]),
  ];
  const client = new AtkHidClient(fake);

  const status = await client.readStatus();
  assert.equal(status.brand, "VXE");
  assert.equal(status.name, "VXE R1 SE+");
  assert.equal(deviceBrand(client), "VXE");
  assert.equal(status.dpi, 800);
  assert.deepEqual(status.dpiStages, [800, 1600]);
  assert.equal(status.activeDpiStage, 0);
  assert.equal(status.activeProfile, 1);
  assert.equal(status.atkProfileCount, 4);
  assert.equal(status.atkButtonMappings?.length, 6);
  assert.equal(status.ui?.dpiStageEditor?.maxStages, 8);
  assert.equal(status.batteryPercent, 95);
  assert.equal(status.batteryState, "Charging");
  assert.equal(status.batteryVoltageMv, null);
  assert.deepEqual(status.firmware, ["Mouse 3.15"]);
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "High"]);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.debounceMs, 0);
  assert.equal(status.motionSync, false);
  assert.equal(status.sleepTimeout, 60);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.angleTuning, 0);
  assert.equal(status.performanceMode, true);
  assert.equal(status.longRangeMode, false);
  assert.deepEqual(status.dpiStageColors, ["#0400ff", "#ff0000"]);
  assert.equal(status.dpiLedMode, 0);
  assert.equal(status.dpiLedBrightness, 1);
  assert.equal(status.dpiLedSpeed, 2);
});

test("R1 SE receiver exposes read-only button assignments through the shared EEPROM rows", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x0e, 0x0000, [0x00]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]),
    reply(0x08, 0x0068, [...button(1, 4), ...button(1, 8)]),
    reply(0x08, 0x0070, [...button(1, 16), ...button(2, 1)]),
  ];

  const config = await new AtkHidClient(fake).readR1StoredConfiguration();
  assert.equal(config.activeProfile, 1);
  assert.deepEqual(
    config.buttons.map(({ id, action, checksumValid }) => ({ id, action, checksumValid })),
    [
      { id: "left", action: "Left click", checksumValid: true },
      { id: "right", action: "Right click", checksumValid: true },
      { id: "middle", action: "Middle click", checksumValid: true },
      { id: "back", action: "Back", checksumValid: true },
      { id: "forward", action: "Forward", checksumValid: true },
      { id: "bottom", action: "DPI cycle", checksumValid: true },
    ],
  );
});

test("R1 SE receiver writes one button record and preserves its paired neighbour", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(2, 1)]),
  ];

  const assignment = await new AtkHidClient(fake).setR1ButtonAssignment(1, "dpi-cycle");
  assert.equal(assignment.label, "DPI cycle");
  const write = wrote(fake);
  assert.deepEqual(
    [write[2], write[3], write[4]],
    [0x00, 0x60, 0x08],
  );
  assert.deepEqual(
    Array.from(write.subarray(5, 13)),
    [...button(1, 1), ...button(2, 1)],
  );
});

test("R1 button writes never take Left click off the last button holding it", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]),
    reply(0x08, 0x0068, [...button(1, 3), ...button(1, 4)]),
    reply(0x08, 0x0070, [...button(1, 5), ...button(2, 1)]),
  ];
  await assert.rejects(
    new AtkHidClient(fake).setR1ButtonAssignment(0, "dpi-cycle"),
    /Keep Left click on at least one button/,
  );
  assert.equal(
    (fake as unknown as FakeAtkDevice).sent.some(({ reportId, data }) => reportId === 8 && data[0] === 0x07),
    false,
    "nothing was written",
  );
});

test("R1 Left button can change when another button keeps Left click", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]),
    reply(0x08, 0x0068, [...button(1, 3), ...button(1, 4)]),
    reply(0x08, 0x0070, [...button(1, 1), ...button(2, 1)]),
    reply(0x08, 0x0060, [...button(2, 1), ...button(1, 2)]),
  ];
  const assignment = await new AtkHidClient(fake).setR1ButtonAssignment(0, "dpi-cycle");
  assert.equal(assignment.label, "DPI cycle");
});

test("R1 SE receiver binds an existing macro slot without rewriting it", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 1)]),
    reply(0x08, 0x0060, [
      ...button(6, 7, ATK_R1_MACRO_START_TYPES.repeatUntilAnyKeyPress),
      ...button(1, 1),
    ]),
  ];

  const assignment = await new AtkHidClient(fake).setR1ButtonMacroBinding(
    0,
    7,
    ATK_R1_MACRO_START_TYPES.repeatUntilAnyKeyPress,
  );
  assert.equal(assignment.keyClass, ATK_BUTTON_CLASS.macro);
  assert.equal(assignment.value1, 7);
  assert.equal(assignment.value2, ATK_R1_MACRO_START_TYPES.repeatUntilAnyKeyPress);

  const writes = (fake as unknown as FakeAtkDevice).sent
    .filter(({ data }) => data[0] === 0x07);
  assert.equal(writes.some(({ data }) => data[2] === 0x06), false);
  const bind = writes.find(({ data }) => data[2] === 0x00 && data[3] === 0x60);
  assert.ok(bind);
  assert.deepEqual(
    Array.from(bind!.data.subarray(5, 13)),
    [
      ...button(6, 7, ATK_R1_MACRO_START_TYPES.repeatUntilAnyKeyPress),
      ...button(1, 1),
    ],
  );
});

test("R1 SE receiver writes the macro slot and binds the macro button record", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    // The upload captures the slot first so a failed write can be undone.
    reply(0x08, 0x0600, new Array<number>(10).fill(0)),
    reply(0x08, 0x060a, new Array<number>(10).fill(0)),
    reply(0x08, 0x0614, new Array<number>(10).fill(0)),
    reply(0x08, 0x061e, new Array<number>(8).fill(0)),
    // The uploaded payload is read back before the button is bound.
    reply(0x08, 0x061f, [1, 0x81, 4, 0, 0, 20, 0xbb]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 1)]),
    reply(0x08, 0x0060, [...button(6, 2, ATK_R1_MACRO_START_TYPES.stopImmediately), ...button(1, 1)]),
  ];

  await new AtkHidClient(fake).setR1ButtonMacro(
    0,
    [{ kind: "key-down", keyCode: 0x04, holdTime: 20 }],
    {
      startType: ATK_R1_MACRO_START_TYPES.stopImmediately,
      runCount: 1,
      macroId: 2,
    },
  );

  const writes = (fake as unknown as FakeAtkDevice).sent
    .filter(({ data }) => data[0] === 0x07);
  const macroWrites = writes.filter(({ data }) => data[2] === 0x06);
  assert.equal(macroWrites.length, 4);
  const table = macroWrites.flatMap(({ data }) => Array.from(data.subarray(5, 5 + data[4]!)));
  assert.deepEqual(table.slice(0, 10), [8, 2, 2, 2, 2, 2, 2, 2, 2, 255]);
  assert.deepEqual(table.slice(31, 38), [1, 0x81, 4, 0, 0, 20, 0xbb]);

  const bind = writes.find(({ data }) => data[2] === 0x00 && data[3] === 0x60);
  assert.ok(bind);
  assert.deepEqual(
    Array.from(bind!.data.subarray(5, 13)),
    [...button(6, 2, ATK_R1_MACRO_START_TYPES.stopImmediately), ...button(1, 1)],
  );
});

test("R1 macro rollback reports when restoring the previous slot fails", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x0600, new Array<number>(10).fill(0)),
    reply(0x08, 0x060a, new Array<number>(10).fill(0)),
    reply(0x08, 0x0614, new Array<number>(10).fill(0)),
    reply(0x08, 0x061e, new Array<number>(3).fill(0)),
    // The payload differs, so the upload enters its rollback path.
    reply(0x08, 0x061f, [1, 0x54]),
  ];
  // Four chunk writes upload the empty macro; the next write is the rollback.
  raw.writeFailures.add(4);

  await assert.rejects(
    new AtkHidClient(fake).clearR1ButtonMacro(2),
    /may hold mixed steps because restoring its previous contents failed/,
  );
});

test("R1 binding failure restores the macro slot it uploaded", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  const before = new Array<number>(38).fill(0);
  const buttonBefore = [...button(1, 1), ...button(1, 1)];
  const buttonAfter = [...button(6, 2, ATK_R1_MACRO_START_TYPES.stopImmediately), ...button(1, 1)];
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x0600, before.slice(0, 10)),
    reply(0x08, 0x060a, before.slice(10, 20)),
    reply(0x08, 0x0614, before.slice(20, 30)),
    reply(0x08, 0x061e, before.slice(30)),
    reply(0x08, 0x061f, [1, 0x81, 4, 0, 0, 20, 0xbb]),
    reply(0x08, 0x0060, buttonBefore),
    reply(0x08, 0x0060, buttonAfter),
    reply(0x08, 0x0060, buttonBefore),
    reply(0x08, 0x0600, before.slice(0, 10)),
    reply(0x08, 0x060a, before.slice(10, 20)),
    reply(0x08, 0x0614, before.slice(20, 30)),
    reply(0x08, 0x061e, before.slice(30)),
  ];
  // The fifth write is the button row; only the macro upload before it lands.
  raw.writeFailures.add(4);

  await assert.rejects(
    new AtkHidClient(fake).setR1ButtonMacro(
      0,
      [{ kind: "key-down", keyCode: 0x04, holdTime: 20 }],
      {
        startType: ATK_R1_MACRO_START_TYPES.stopImmediately,
        runCount: 1,
        macroId: 2,
      },
    ),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : "";
      assert.match(message, /write 5 failed/);
      assert.match(message, /Macro slot 3 was restored/);
      return true;
    },
  );

  const macroWrites = raw.sent.filter(({ data }) => data[0] === 0x07 && data[2] === 0x06);
  assert.deepEqual(
    macroWrites.slice(-4).flatMap(({ data }) => Array.from(data.subarray(5, 5 + data[4]!))),
    before,
  );
  const buttonWrites = raw.sent.filter(({ data }) => data[0] === 0x07 && data[3] === 0x60);
  assert.deepEqual(Array.from(buttonWrites.at(-1)!.data.subarray(5, 13)), buttonBefore);
});

test("R1 macro rollback verifies the restored slot", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    reply(0x08, 0x0600, new Array<number>(10).fill(0)),
    reply(0x08, 0x060a, new Array<number>(10).fill(0)),
    reply(0x08, 0x0614, new Array<number>(10).fill(0)),
    reply(0x08, 0x061e, new Array<number>(3).fill(0)),
    // The upload readback differs, so rollback runs.
    reply(0x08, 0x061f, [1, 0x54]),
    reply(0x08, 0x0600, new Array<number>(10).fill(0)),
    reply(0x08, 0x060a, new Array<number>(10).fill(0)),
    reply(0x08, 0x0614, new Array<number>(10).fill(0)),
    // The restored tail does not match, so the rollback is unconfirmed.
    reply(0x08, 0x061e, [0, 0, 1]),
  ];

  await assert.rejects(
    new AtkHidClient(fake).clearR1ButtonMacro(2),
    /may hold mixed steps because restoring its previous contents failed/,
  );
});

test("R1 button write failures clear the cached status", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  const before = [...button(1, 1), ...button(1, 1)];
  const after = [...button(6, 1, ATK_R1_MACRO_START_TYPES.stopImmediately), ...button(1, 1)];
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, before),
    reply(0x08, 0x0060, after),
    reply(0x08, 0x0060, before),
  ];
  raw.writeFailures.add(0);

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    atkButtonMappings: [{ id: "left", action: "Left Click" }],
  };

  await assert.rejects(
    client.setR1ButtonMacroBinding(0, 1, ATK_R1_MACRO_START_TYPES.stopImmediately),
    /write 1 failed/,
  );
  const rowWrites = raw.sent.filter(({ data }) => data[0] === 0x07 && data[3] === 0x60);
  assert.equal(rowWrites.length, 2);
  assert.deepEqual(Array.from(rowWrites.at(-1)!.data.subarray(5, 13)), before);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("R1 confirmation failures restore the captured button row", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  const before = [...button(1, 1), ...button(1, 1)];
  const after = [...button(6, 1, ATK_R1_MACRO_START_TYPES.stopImmediately), ...button(1, 1)];
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, before),
    reply(0x08, 0x0060, after),
    reply(0x08, 0x0060, before),
  ];
  // The confirming read is the second EEPROM read; the restore readback follows.
  raw.readFailures.add(1);

  await assert.rejects(
    new AtkHidClient(fake).setR1ButtonMacroBinding(0, 1, ATK_R1_MACRO_START_TYPES.stopImmediately),
    /read 2 failed/,
  );

  const rowWrites = raw.sent.filter(({ data }) => data[0] === 0x07 && data[3] === 0x60);
  assert.equal(rowWrites.length, 2);
  assert.deepEqual(Array.from(rowWrites.at(-1)!.data.subarray(5, 13)), before);
});

test("R1 rejected send does not overwrite a concurrently changed button row", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  const before = [...button(1, 1), ...button(1, 1)];
  const concurrent = [...button(1, 3), ...button(1, 1)];
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, before),
    reply(0x08, 0x0060, concurrent),
  ];
  raw.writeFailures.add(0);

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    atkButtonMappings: [{ id: "left", action: "Left Click" }],
  };

  await assert.rejects(
    client.setR1ButtonMacroBinding(0, 1, ATK_R1_MACRO_START_TYPES.stopImmediately),
    /write 1 failed/,
  );
  const rowWrites = raw.sent.filter(({ data }) => data[0] === 0x07 && data[3] === 0x60);
  assert.equal(rowWrites.length, 1);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("R1 readback mismatch leaves a concurrently changed button row untouched", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  const before = [...button(1, 1), ...button(1, 1)];
  const concurrent = [...button(1, 3), ...button(1, 1)];
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, before),
    reply(0x08, 0x0060, concurrent),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    atkButtonMappings: [{ id: "left", action: "Left Click" }],
  };

  await assert.rejects(
    client.setR1ButtonMacroBinding(0, 1, ATK_R1_MACRO_START_TYPES.stopImmediately),
    /did not survive readback; the current row was left untouched/,
  );
  const rowWrites = raw.sent.filter(({ data }) => data[0] === 0x07 && data[3] === 0x60);
  assert.equal(rowWrites.length, 1);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("R1 button row state is unknown when confirmation and inspection reads both fail", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  const before = [...button(1, 1), ...button(1, 1)];
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, before),
  ];
  raw.readFailures.add(1);
  raw.readFailures.add(2);

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    atkButtonMappings: [{ id: "left", action: "Left Click" }],
  };

  await assert.rejects(
    client.setR1ButtonMacroBinding(0, 1, ATK_R1_MACRO_START_TYPES.stopImmediately),
    /assignment state is unknown because the row could not be read after a failed write/,
  );
  const rowWrites = raw.sent.filter(({ data }) => data[0] === 0x07 && data[3] === 0x60);
  assert.equal(rowWrites.length, 1);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("R1 button writes without cached mappings force a full reload", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  const before = [...button(1, 1), ...button(1, 1)];
  const after = [...button(6, 1, ATK_R1_MACRO_START_TYPES.stopImmediately), ...button(1, 1)];
  raw.replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x0060, before),
    reply(0x08, 0x0060, after),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {};
  await client.setR1ButtonMacroBinding(0, 1, ATK_R1_MACRO_START_TYPES.stopImmediately);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("R1 SE receiver clears a macro slot without touching any binding", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x20]),
    // The slot is captured before it is overwritten, so a failed write can be
    // undone: 33 bytes = the 31-byte header, the count and the checksum.
    reply(0x08, 0x0600, new Array<number>(10).fill(0)),
    reply(0x08, 0x060a, new Array<number>(10).fill(0)),
    reply(0x08, 0x0614, new Array<number>(10).fill(0)),
    reply(0x08, 0x061e, new Array<number>(3).fill(0)),
    // The payload the write must leave behind: a zero count and its checksum.
    reply(0x08, 0x061f, [0, 0x55]),
  ];

  await new AtkHidClient(fake).clearR1ButtonMacro(2);

  const writes = (fake as unknown as FakeAtkDevice).sent.filter(({ data }) => data[0] === 0x07);
  const macroWrites = writes.filter(({ data }) => data[2] === 0x06);
  assert.equal(macroWrites.length, 4);
  const table = macroWrites.flatMap(({ data }) => Array.from(data.subarray(5, 5 + data[4]!)));
  assert.equal(table.length, 33);
  assert.deepEqual(table.slice(31), [0, 0x55]);
  // Clearing the slot is not a button edit.
  assert.equal(writes.some(({ data }) => data[3] === 0x60), false);
});

test("R1 SE receiver reads a stored macro slot into editable steps", async () => {
  const fake = device(0xf58e, "VXE Mouse 1K Dongle");
  Object.assign(fake, { vendorId: 0x3554 });
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x02, 0x29]),
    reply(0x08, 0x031f, [2]),
    reply(0x08, 0x0320, [
      0x81, 0x04, 0, 0, 20,
      0x41, 0x04, 0, 0, 30,
    ]),
    // The slot's trailing checksum byte completes the 0x55 total.
    reply(0x08, 0x032a, [0x57]),
  ];

  const steps = await new AtkHidClient(fake).readR1ButtonMacro(0);
  assert.deepEqual(steps, [
    { kind: "key-down", keyCode: 0x04, holdTime: 20 },
    { kind: "key-up", keyCode: 0x04, holdTime: 30 },
  ]);
});

test("R1 receiver readStatus fails before fallback decoding when CID/MID times out", async () => {
  const fake = device(0x1085);
  const client = new AtkHidClient(fake);

  await assert.rejects(client.readStatus(), /did not answer CID\/MID; refusing to use the fallback DPI codec/);
  assert.deepEqual((fake as unknown as FakeAtkDevice).sent.map(({ data }) => data[0]), [0x10]);
});

test("wired R1 setDpi fails before fallback writing when CID/MID times out", async () => {
  const fake = device(0xf58f, "VXE R1SE+");
  Object.assign(fake, { vendorId: 0x3554 });
  const raw = fake as unknown as FakeAtkDevice;
  const client = new AtkHidClient(fake);

  await assert.rejects(client.setDpi(800), /did not answer CID\/MID; refusing to use the fallback DPI codec/);
  assert.deepEqual(raw.sent.map(({ data }) => data[0]), [0x10]);
});

test("R1 stays fail-closed after its CID/MID retry budget is exhausted", async () => {
  const fake = device(0x1085);
  const raw = fake as unknown as FakeAtkDevice;
  raw.identifyFailures = 3;
  const client = new AtkHidClient(fake);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    await assert.rejects(client.setDpi(800), /did not answer CID\/MID; refusing to use the fallback DPI codec/);
  }
  assert.deepEqual(raw.sent.map(({ data }) => data[0]), [0x10, 0x10, 0x10]);
});

test("generic ATK setDpi retains fallback when CID/MID does not answer", async () => {
  const fake = device(0x11d5, "ATK dongle");
  const raw = fake as unknown as FakeAtkDevice;
  raw.ignoredCommands.add(0x10);
  raw.replies = [
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, atkPackDpiStage(800, 800)),
  ];

  assert.equal(await new AtkHidClient(fake).setDpi(800), 800);
  assert.deepEqual(Array.from(wrote(fake).subarray(5, 9)), atkPackDpiStage(800, 800));
});

test("successful unknown CID/MID uses the generic fallback codec", async () => {
  const fake = device(0x11d5, "ATK dongle");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0xfe, 0xed]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, atkPackDpiStage(800, 800)),
  ];

  assert.equal(await new AtkHidClient(fake).setDpi(800), 800);
  assert.deepEqual(Array.from(wrote(fake).subarray(5, 9)), atkPackDpiStage(800, 800));
});

test("one-byte battery reply leaves state and voltage unknown", async () => {
  const fake = device(0x11d5, "ATK dongle");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0xfe, 0xed]),
    reply(0x04, 0x0000, [0x5f]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, atkPackDpiStage(800, 800)),
    reply(0x12, 0x0000, [0x01, 0x23]),
    reply(0x08, 0x000a, [0x04, 0x51]),
    reply(0x08, 0x00a9, [0x08, 0x4d, 0x00, 0x55, 0x1e, 0x37, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
  ];

  const status = await new AtkHidClient(fake).readStatus();
  assert.equal(status.batteryPercent, 95);
  assert.equal(status.batteryState, "Unknown");
  assert.equal(status.batteryVoltageMv, null);
});

test("the F1 Ultimate 2.0 identity names the mouse, not its receiver", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x08]),
    reply(0x04, 0x0000, [0x5f, 0x01]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, atkPackDpiStage(1600, 1600)),
    reply(0x12, 0x0000, [0x03, 0x00]),
    reply(0x08, 0x000a, [0x04, 0x51]),
    reply(0x08, 0x00a9, [0x08, 0x4d, 0x00, 0x55, 0x1e, 0x37, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00b5, [0x00, 0x55, 0x06, 0x4f, 0x01, 0x54]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
  ];

  const client = new AtkHidClient(fake);
  const status = await client.readStatus();
  assert.equal(status.name, "ATK F1 Ultimate 2.0");
  assert.equal(status.brand, "ATK");
  assert.equal(client.displayName(), "ATK F1 Ultimate 2.0");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(client.maxDpi(), 42000);
  assert.equal(status.atkSensorMode, 1);
  assert.equal(status.atkAntiMistouchMs, 0);
  assert.equal(status.atkDongleLight, null);
  assert.deepEqual(status.liftOffScale, {
    value: 4, min: 1, max: 11, millimetres: 1, minMillimetres: 0.7, maxMillimetres: 1.7,
  });
});

/** Replies reported for an ATK A9 Ultimate (373b:11b6, firmware 3.03, CID/MID 1,3). */
function a9UltimateReplies(
  withReceiver = false,
  options: { pollingCode?: number; profileBank?: number } = {},
): number[][] {
  const pollingCode = options.pollingCode ?? 0x40;
  return [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x04, 0x0000, [0x46, 0x01]),
    // Polling code 0x40 = 8000 Hz, four stages, stage 3 (index 2) active.
    reply(0x08, 0x0000, [pollingCode, 0x55 - pollingCode, 0x04, 0x51, 0x02, 0x53]),
    ...[400, 800, 1600, 3200].map((dpi, index) =>
      reply(0x08, 0x000c + index * 4, atkPackDpiStageForSensor("PAW3950Ultra", dpi, dpi)!)),
    reply(0x12, 0x0000, [0x03, 0x03]),
    // Lift-off code 6 reads 1.2 mm on the continuous scale.
    reply(0x08, 0x000a, [0x06, 0x4f]),
    // Debounce 1 ms, Motion Sync on, sleep 300 s, straight-line and ripple off.
    reply(0x08, 0x00a9, [0x01, 0x54, 0x01, 0x54, 0x1e, 0x37, 0x00, 0x55, 0x00, 0x55]),
    // Sensor mode 1 (Shard) with a live first pair; anti-mistouch off in the
    // 10-byte system row.
    reply(0x08, 0x00b5, [0x01, 0x54, 0x06, 0x4f, 0x01, 0x54]),
    reply(0x08, 0x0000, [pollingCode, 0x55 - pollingCode, 0x04, 0x51, 0x02, 0x53, 0x00, 0x55, 0x00, 0x55]),
    // The 0x00bd row is rotation (0 degrees, switch on), not straight-line.
    reply(0x08, 0x00bd, [0x00, 0x55, 0x01, 0x54]),
    // Lighting off with speed 1; two colour groups for four stages.
    reply(0x08, 0x004c, [0x00, 0x55, 0x00, 0x55, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x002c, [0x04, 0x00, 0xff, 0x52, 0xff, 0x00, 0x00, 0x56]),
    reply(0x08, 0x0034, [0x04, 0x00, 0xff, 0x52, 0xff, 0x00, 0x00, 0x56]),
    // The receiver answers the long-range query (off), the wired link skips it.
    ...(withReceiver ? [reply(0x17, 0x0000, [0x00])] : []),
    // Active bank 1 and the six standard button records.
    reply(0x0e, 0x0000, [options.profileBank ?? 0]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]),
    reply(0x08, 0x0068, [...button(1, 4), ...button(1, 8)]),
    reply(0x08, 0x0070, [...button(1, 16), ...button(2, 1)]),
    ...(withReceiver ? [reply(0x03, 0x0000, [0x01, 0xaa, 0xbb, 0xcc])] : []),
    ...(withReceiver ? [reply(0x15, 0x0000, [0x02])] : []),
  ];
}

/** The 0x0e/0x0f replies a successful A9 Ultimate commit_settings bounce consumes. */
function a9CommitReplies(profileBank = 0): number[][] {
  const otherBank = profileBank === 0 ? 1 : 0;
  return [
    reply(0x0e, 0x0000, [profileBank]),
    reply(0x0f, 0x0000, []),
    // The away switch is confirmed with 0x0e before returning.
    reply(0x0e, 0x0000, [otherBank]),
    reply(0x0f, 0x0000, []),
    reply(0x0e, 0x0000, [profileBank]),
  ];
}

test("the A9 Ultimate identity names the mouse on its wired and 8K receiver paths", async () => {
  for (const [pid, usbName, connectionType, connectionDetail] of [
    [0x11b6, "ATK A9 Ultimate", "Wired", "Wired USB"],
    [0x11d9, "Wireless mouse 8k dongle-L", "Wireless", "2.4 GHz receiver"],
  ] as const) {
    const fake = device(pid, usbName);
    (fake as unknown as FakeAtkDevice).replies = a9UltimateReplies(pid === 0x11d9);
    const client = new AtkHidClient(fake);
    const status = await client.readStatus();

    assert.equal(status.name, "ATK A9 Ultimate");
    assert.equal(status.brand, "ATK");
    assert.equal(client.displayName(), "ATK A9 Ultimate");
    assert.equal(status.ui?.statusNote, undefined);
    assert.equal(status.connectionType, connectionType);
    assert.equal(status.connectionDetail, connectionDetail);
    assert.equal(status.dpi, 1600);
    assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200]);
    assert.equal(status.activeDpiStage, 2);
    assert.equal(status.pollingRateHz, 8000);
    assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000, 2000, 4000, 8000]);
    assert.equal(client.maxDpi(), 42000);
    assert.equal(status.liftOffDistance, "Medium");
    assert.deepEqual(status.liftOffScale, {
      value: 6,
      min: 1,
      max: 11,
      millimetres: 1.2,
      minMillimetres: 0.7,
      maxMillimetres: 1.7,
    });
    assert.equal(status.debounceMs, 1);
    assert.equal(status.motionSync, true);
    assert.equal(status.sleepTimeout, 300);
    assert.equal(status.rippleControl, false);
    // Straight-line correction is 0x00a9 offset 6 (off), not the 0x00bd rotation switch (on).
    assert.equal(status.angleSnapping, false);
    assert.equal(status.angleTuning, 0);
    assert.equal(status.activeProfile, 1);
    assert.equal(status.atkProfileCount, 4);
    assert.deepEqual(
      status.atkButtonMappings?.map(({ id, action }) => ({ id, action })),
      [
        { id: "left", action: "Left click" },
        { id: "right", action: "Right click" },
        { id: "middle", action: "Middle click" },
        { id: "back", action: "Back" },
        { id: "forward", action: "Forward" },
        { id: "bottom", action: "DPI cycle" },
      ],
    );
    assert.deepEqual(status.dpiStageColors, ["#0400ff", "#ff0000", "#0400ff", "#ff0000"]);
    assert.equal(status.dpiLedMode, 0);
    assert.equal(status.dpiLedBrightness, 0);
    assert.equal(status.dpiLedSpeed, 0);
    assert.deepEqual(status.ui?.dpiStageEditor, {
      maxStages: 8,
      countEditable: true,
      minDpi: 10,
      maxDpi: 42000,
      stepDpi: 50,
      dpiValues: atkDpiOptionsForSensor("PAW3950Ultra"),
    });
    assert.deepEqual(status.ui?.dpiLighting, {
      modes: [0, 1, 2],
      brightness: [0, 1, 2],
      brightnessModes: undefined,
      speed: [0, 1, 2],
    });
    assert.equal(status.ui?.angleTuningWritable, true);
    assert.equal(status.performanceMode, undefined);
    assert.equal(status.atkSensorMode, 1);
    assert.equal(status.atkAntiMistouchMs, 0);
    assert.deepEqual(status.firmware, ["Mouse 3.03"]);
    if (pid === 0x11d9) {
      assert.equal(status.atkDongleLight, 2);
      assert.equal(status.longRangeMode, false);
      assert.deepEqual(status.atkReceiver, {
        online: true,
        status: 1,
        rfId: "CCBBAA",
        pairingStatus: null,
        pairingSecondsRemaining: null,
      });
    } else {
      assert.equal(status.atkDongleLight, undefined);
      assert.equal(status.longRangeMode, undefined);
      assert.equal(status.atkReceiver, undefined);
    }
  }
});

test("F1 V3 Ultimate+ receiver telemetry reads online status", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  const transport = fake as unknown as FakeAtkDevice;
  transport.replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]),
  ];
  const client = new AtkHidClient(fake);
  assert.deepEqual(await client.readR1ReceiverInfo(), {
    online: true,
    status: 1,
    rfId: "CCBBAA",
    pairingStatus: null,
    pairingSecondsRemaining: null,
  });
  assert.deepEqual(transport.sent.map(({ data }) => data[0]), [0x10, 0x03]);

  const wired = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (wired as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [0x01, 0x3e])];
  await assert.rejects(new AtkHidClient(wired).readR1ReceiverInfo(), /supported wireless receiver/);
});

test("A9 Ultimate wireless receiver telemetry reads online status without R1 pairing", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  const transport = fake as unknown as FakeAtkDevice;
  transport.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x03, 0x0000, [0x01, 0xaa, 0xbb, 0xcc]),
  ];

  assert.deepEqual(await new AtkHidClient(fake).readR1ReceiverInfo(), {
    online: true,
    status: 1,
    rfId: "CCBBAA",
    pairingStatus: null,
    pairingSecondsRemaining: null,
  });
  assert.deepEqual(transport.sent.map(({ data }) => data[0]), [0x10, 0x03]);

  const wired = device(0x11b6, "ATK A9 Ultimate");
  (wired as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0x01, 0x03])];
  await assert.rejects(new AtkHidClient(wired).readR1ReceiverInfo(), /Receiver telemetry/);
});

test("A9 Ultimate straight-line switches the advanced row and leaves the angle row alone", async () => {
  const fake = device(0x11b6, "ATK A9 Ultimate");
  const before = [0x01, 0x54, 0x01, 0x54, 0x1e, 0x37, 0x01, 0x54, 0x00, 0x55];
  const after = [0x01, 0x54, 0x01, 0x54, 0x1e, 0x37, 0x00, 0x55, 0x00, 0x55];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00a9, before),
    reply(0x08, 0x00a9, after),
    ...a9CommitReplies(),
  ];

  assert.equal(await new AtkHidClient(fake).setAngleSnapping(false), false);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 15)), [0, 0xa9, 10, ...after]);
  // The A9 commit bounce sends SetCurrentConfig twice, returning to bank 0.
  const profileCommands = (fake as unknown as FakeAtkDevice).sent
    .filter(({ data }) => data[0] === 0x0f)
    .map(({ data }) => data[5]);
  assert.deepEqual(profileCommands, [1, 0]);
});

test("A9 Ultimate button writes preserve their neighbour, read back and commit", async () => {
  const fake = device(0x11b6, "ATK A9 Ultimate");
  const before = [...button(1, 1), ...button(1, 2)];
  const after = [...button(1, 1), ...button(2, 1)];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x0060, before),
    reply(0x08, 0x0060, after),
    ...a9CommitReplies(),
  ];

  const assignment = await new AtkHidClient(fake).setR1ButtonAssignment(1, "dpi-cycle");
  assert.equal(assignment.label, "DPI cycle");
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x60, 0x08]);
  assert.deepEqual(Array.from(write.subarray(5, 13)), after);
  const profileCommands = (fake as unknown as FakeAtkDevice).sent
    .filter(({ data }) => data[0] === 0x0f)
    .map(({ data }) => data[5]);
  assert.deepEqual(profileCommands, [1, 0]);
});

test("A9 Ultimate button writes refuse to drop the last Left click", async () => {
  const fake = device(0x11b6, "ATK A9 Ultimate");
  const raw = fake as unknown as FakeAtkDevice;
  raw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x0060, [...button(1, 1), ...button(1, 2)]),
    reply(0x08, 0x0068, [...button(1, 4), ...button(1, 8)]),
    reply(0x08, 0x0070, [...button(1, 16), ...button(2, 1)]),
  ];
  await assert.rejects(
    new AtkHidClient(fake).setR1ButtonAssignment(0, "dpi-cycle"),
    /Keep Left click on at least one button/,
  );
  assert.equal(raw.sent.some(({ data }) => data[0] === 0x07), false);
});

test("A9 Ultimate profile switching sends the vendor command and confirms the bank", async () => {
  for (const [pid, usbName] of [
    [0x11b6, "ATK A9 Ultimate"],
    [0x11d9, "Wireless mouse 8k dongle-L"],
  ] as const) {
    const fake = device(pid, usbName);
    const raw = fake as unknown as FakeAtkDevice;
    raw.replies = [
      reply(0x10, 0x0000, [0x01, 0x03]),
      reply(0x0f, 0x0000, []),
      reply(0x0e, 0x0000, [0x02]),
    ];
    assert.equal(await new AtkHidClient(fake).setR1ActiveProfile(3), 3);
    const setProfile = raw.sent.find(({ data }) => data[0] === 0x0f);
    assert.ok(setProfile);
    assert.equal(setProfile!.data[4], 1);
    assert.equal(setProfile!.data[5], 2);
    assert.equal(setProfile!.data[15], (0x55 - ((0x08 + 0x0f + 1 + 2) & 0xff)) & 0xff);
  }

  const mismatched = device(0x11b6, "ATK A9 Ultimate");
  (mismatched as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x0f, 0x0000, []),
    reply(0x0e, 0x0000, [0x00]),
  ];
  await assert.rejects(
    new AtkHidClient(mismatched).setR1ActiveProfile(2),
    /kept profile 1 instead of 2/,
  );
});

test("A9 Ultimate stage count accepts eight stages and preserves the system row", async () => {
  const fake = device(0x11b6, "ATK A9 Ultimate");
  const raw = fake as unknown as FakeAtkDevice;
  const before = [0x40, 0x15, 0x04, 0x51, 0x02, 0x53, 0xaa, 0xbb, 0xcc, 0xdd];
  const after = [0x40, 0x15, 0x08, 0x4d, 0x02, 0x53, 0xaa, 0xbb, 0xcc, 0xdd];
  const dpis = [400, 800, 1600, 3200, 6400, 8000, 16000, 32000];
  raw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, after),
    ...dpis.map((dpi, index) =>
      reply(0x08, 0x000c + index * 4, atkPackDpiStageForSensor("PAW3950Ultra", dpi, dpi)!)),
    ...a9CommitReplies(),
  ];

  assert.equal(await new AtkHidClient(fake).setDpiStageCount(8), 8);
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x00, 10]);
  assert.deepEqual(Array.from(write.subarray(5, 15)), after, "polling and unknown tail stay put");
});

test("A9 Ultimate stage colour writes preserve the neighbouring stage and commit", async () => {
  const fake = device(0x11b6, "ATK A9 Ultimate");
  const raw = fake as unknown as FakeAtkDevice;
  const expected = [0x04, 0x00, 0xff, 0x52, 0x01, 0x02, 0x03, 0x4f];
  raw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x0000, [0x40, 0x15, 0x04, 0x51, 0x02, 0x53]),
    reply(0x08, 0x0000, [0x40, 0x15, 0x04, 0x51, 0x02, 0x53]),
    reply(0x08, 0x002c, [0x04, 0x00, 0xff, 0x52, 0xff, 0x00, 0x00, 0x56]),
    reply(0x08, 0x002c, expected),
    ...a9CommitReplies(),
  ];

  assert.equal(await new AtkHidClient(fake).setDpiStageColor(1, "#010203"), "#010203");
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x2c, 8]);
  assert.deepEqual(Array.from(write.subarray(5, 13)), expected);
});

test("A9 Ultimate DPI lighting writes ATK Control's lit and off rows and commits", async () => {
  const lit = device(0x11b6, "ATK A9 Ultimate");
  const litRaw = lit as unknown as FakeAtkDevice;
  const expectedLit = [0x02, 0x53, 0xff, 0x56, 0x03, 0x52, 0x01, 0x54];
  litRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x004c, [0x00, 0x55, 0x00, 0x55, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x004c, expectedLit),
    ...a9CommitReplies(),
  ];
  await new AtkHidClient(lit).setDpiLighting(2, 2, 1);
  assert.deepEqual(Array.from(wrote(lit).subarray(5, 13)), expectedLit);
  assert.deepEqual(
    litRaw.sent.filter(({ data }) => data[0] === 0x0f).map(({ data }) => data[5]),
    [1, 0],
  );

  const off = device(0x11d9, "Wireless mouse 8k dongle-L");
  const offRaw = off as unknown as FakeAtkDevice;
  const expectedOff = [0x00, 0x55, 0x00, 0x55, 0x05, 0x50, 0x00, 0x55];
  offRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x004c, [0x01, 0x54, 0x80, 0xd5, 0x01, 0x54, 0x01, 0x54]),
    reply(0x08, 0x004c, expectedOff),
    ...a9CommitReplies(),
  ];
  await new AtkHidClient(off).setDpiLighting(0, 2, 2);
  assert.deepEqual(Array.from(wrote(off).subarray(5, 13)), expectedOff);
});

test("A9 Ultimate rotation writes signed degrees plus the switch and commits", async () => {
  const positive = device(0x11b6, "ATK A9 Ultimate");
  const positiveRaw = positive as unknown as FakeAtkDevice;
  positiveRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00bd, [0x0f, 0x46, 0x01, 0x54]),
    ...a9CommitReplies(),
  ];
  assert.equal(await new AtkHidClient(positive).setAngleTuning(15), 15);
  const positiveWrite = wrote(positive);
  assert.deepEqual([positiveWrite[2], positiveWrite[3], positiveWrite[4]], [0x00, 0xbd, 4]);
  assert.deepEqual(Array.from(positiveWrite.subarray(5, 9)), [0x0f, 0x46, 0x01, 0x54]);
  assert.deepEqual(
    positiveRaw.sent.filter(({ data }) => data[0] === 0x0f).map(({ data }) => data[5]),
    [1, 0],
  );

  const negative = device(0x11d9, "Wireless mouse 8k dongle-L");
  (negative as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00bd, [0xf4, 0x61, 0x01, 0x54]),
    ...a9CommitReplies(),
  ];
  assert.equal(await new AtkHidClient(negative).setAngleTuning(-12), -12);
  assert.deepEqual(Array.from(wrote(negative).subarray(5, 9)), [0xf4, 0x61, 0x01, 0x54]);

  const zero = device(0x11b6, "ATK A9 Ultimate");
  (zero as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
    ...a9CommitReplies(),
  ];
  assert.equal(await new AtkHidClient(zero).setAngleTuning(0), 0);
  assert.deepEqual(Array.from(wrote(zero).subarray(5, 9)), [0x00, 0x55, 0x00, 0x55]);
});

test("A9 Ultimate rotation rejects bad input, other models, and unconfirmed readback", async () => {
  const invalid = new AtkHidClient(device(0x11b6, "ATK A9 Ultimate"));
  (invalid.device as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0x01, 0x03])];
  await assert.rejects(invalid.setAngleTuning(31), /between -30 and 30/);
  await assert.rejects(invalid.setAngleTuning(1.5), /between -30 and 30/);

  const other = device(0x11d9, "Wireless mouse 8k dongle-L");
  const otherRaw = other as unknown as FakeAtkDevice;
  otherRaw.replies = [reply(0x10, 0x0000, [0x01, 0x08])];
  await assert.rejects(new AtkHidClient(other).setAngleTuning(5), /Sensor rotation is not available/);
  assert.equal(otherRaw.sent.some(({ data }) => data[0] === 0x07), false);

  const mismatch = device(0x11b6, "ATK A9 Ultimate");
  const mismatchRaw = mismatch as unknown as FakeAtkDevice;
  mismatchRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x01, 0x54]),
  ];
  await assert.rejects(new AtkHidClient(mismatch).setAngleTuning(15), /kept a 0° sensor angle/);
  assert.equal(mismatchRaw.sent.some(({ data }) => data[0] === 0x0f), false, "a failed readback does not commit");

  const unsaved = device(0x11b6, "ATK A9 Ultimate");
  const unsavedRaw = unsaved as unknown as FakeAtkDevice;
  unsavedRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00bd, [0x05, 0x50, 0x01, 0x54]),
    reply(0x0e, 0x0000, [0x00]),
    reply(0x0f, 0x0000, []),
    reply(0x0e, 0x0000, [0x01]),
    reply(0x0f, 0x0000, []),
    // Final read says bank 1 (profile 2) did not return to bank 0.
    reply(0x0e, 0x0000, [0x01]),
    // Restoration is attempted and verified with a readback.
    reply(0x0f, 0x0000, []),
    reply(0x0e, 0x0000, [0x00]),
  ];
  const unsavedClient = new AtkHidClient(unsaved);
  await assert.rejects(
    unsavedClient.setAngleTuning(5),
    /saving it to onboard storage failed: The mouse returned to profile 2 instead of 1/,
  );
  assert.deepEqual(
    unsavedRaw.sent.filter(({ data }) => data[0] === 0x0f).map(({ data }) => data[5]),
    [1, 0, 0],
    "a failed return still restores profile 1",
  );
  assert.equal((unsavedClient as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("A9 Ultimate save rejects a no-op away switch and restores the original bank", async () => {
  const fake = device(0x11b6, "ATK A9 Ultimate");
  const raw = fake as unknown as FakeAtkDevice;
  raw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00bd, [0x05, 0x50, 0x01, 0x54]),
    reply(0x0e, 0x0000, [0x00]),
    reply(0x0f, 0x0000, []),
    // The away command was acknowledged, but 0x0e still reports bank 0.
    reply(0x0e, 0x0000, [0x00]),
    // Restoration switch and readback.
    reply(0x0f, 0x0000, []),
    reply(0x0e, 0x0000, [0x00]),
  ];
  await assert.rejects(
    new AtkHidClient(fake).setAngleTuning(5),
    /The mouse selected profile 1 instead of 2 while saving/,
  );
  assert.deepEqual(
    raw.sent.filter(({ data }) => data[0] === 0x0f).map(({ data }) => data[5]),
    [1, 0],
  );
});

test("A9 Ultimate keeps the 8000 Hz ladder on wired and receiver regardless of the stored rate", async () => {
  const wired = device(0x11b6, "ATK A9 Ultimate");
  const wiredRaw = wired as unknown as FakeAtkDevice;
  wiredRaw.replies = a9UltimateReplies(false, { pollingCode: 0x20 });
  const wiredClient = new AtkHidClient(wired);
  const wiredStatus = await wiredClient.readStatus();
  assert.equal(wiredStatus.pollingRateHz, 4000);
  // ATK HUB still lists 8 kHz on the cable, so a stored 4 kHz rate must not
  // narrow the wired choices to 4 kHz.
  assert.deepEqual(wiredStatus.supportedPollingRates, [125, 250, 500, 1000, 2000, 4000, 8000]);
  assert.deepEqual(wiredClient.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);

  wiredRaw.replies = [
    reply(0x08, 0x0000, [0x40, 0x15, 0x04, 0x51, 0x02, 0x53]),
    ...a9CommitReplies(),
  ];
  assert.equal(await wiredClient.setPollingRate(8000), 8000);
  const write = wrote(wired);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x00, 2]);
  assert.deepEqual(Array.from(write.subarray(5, 7)), [0x40, 0x15]);

  const receiver = device(0x11d9, "Wireless mouse 8k dongle-L");
  (receiver as unknown as FakeAtkDevice).replies = a9UltimateReplies(true, { pollingCode: 0x20 });
  const receiverStatus = await new AtkHidClient(receiver).readStatus();
  assert.equal(receiverStatus.pollingRateHz, 4000);
  assert.deepEqual(receiverStatus.supportedPollingRates, [125, 250, 500, 1000, 2000, 4000, 8000]);
});

test("X1 Pro Max identity selects PAW3950 decoding on wired and 8K receiver transports", async () => {
  // Synthetic replies using the CID/MID and sensor mapping in ATK HUB 3.2.27.
  // This is protocol regression coverage, not evidence of hardware verification.
  for (const [pid, name, connection] of [
    [0x1017, "ATK X1 PRO MAX", "Wired"],
    [0x101b, "ATK Mouse 8K Dongle", "Wireless"],
  ] as const) {
    const fake = device(pid, name);
    (fake as unknown as FakeAtkDevice).replies = [
      reply(0x10, 0x0000, [2, 39]),
      reply(0x04, 0x0000, [80, 0]),
      reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
      // PAW3950's 50-DPI encoding: 1600 / 50 - 1 = 31 on both axes.
      // The unknown-product Ultra fallback would decode this as 320 DPI.
      reply(0x08, 0x000c, [0x1f, 0x1f, 0x00, 0x17]),
      reply(0x12, 0x0000, [0x01, 0x22]),
      reply(0x08, 0x000a, [0x04, 0x51]),
      reply(0x08, 0x00a9, [0x08, 0x4d, 0x00, 0x55, 0x1e, 0x37, 0x00, 0x55, 0x00, 0x55]),
      reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
    ];
    assert.ok(SUPPORTED_HID_FILTERS.some((filter) =>
      filter.vendorId === fake.vendorId && (filter.productId === undefined || filter.productId === pid)
      && (filter.usagePage === undefined || filter.usagePage === 0xff02)
      && (filter.usage === undefined || filter.usage === 2)));
    assert.ok(createSupportedClient(fake) instanceof AtkHidClient);
    const client = new AtkHidClient(fake);
    const status = await client.readStatus();
    assert.equal(status.name, "ATK X1 Pro Max");
    assert.equal(status.brand, "ATK");
    assert.equal(status.connectionType, connection);
    assert.equal(status.dpi, 1600);
    assert.equal(status.dpiY, 1600);
    assert.equal(client.maxDpi(), 36000);
    assert.equal(client.isR1(), false);
    assert.ok(!client.getDpiOptions().includes(42000));
    await assert.rejects(client.setDpi(42000), /not a supported DPI/);
    assert.equal((fake as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x07), false);
  }
});

test("X1 Pro Max DPI writes use the PAW3950 encoding and confirm readback", async () => {
  const fake = device(0x101b, "ATK Mouse 8K Dongle");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [2, 39]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, [0x1f, 0x1f, 0x00, 0x17]),
  ];
  assert.equal(await new AtkHidClient(fake).setDpi(1600), 1600);
  const frame = wrote(fake);
  assert.deepEqual(Array.from(frame.subarray(2, 9)), [0, 12, 4, 0x1f, 0x1f, 0x00, 0x17]);
  assert.equal(sumFrame(8, frame), 0x55);
});

for (const pid of [0x101a, 0x101b]) {
test(`X1 Pro Max captured settings respect receiver ${pid.toString(16)} capabilities`, async () => {
  const fake = device(pid, pid === 0x101a ? "ATK Mouse 1K Dongle" : "ATK Mouse 8K Dongle");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 39, 44]),
    reply(0x04, 0, [25, 0]),
    reply(0x08, 0, [0x40, 0x15, 2, 0x53, 1, 0x54]),
    reply(0x08, 12, [0x0f, 0x0f, 0, 0x37]),
    reply(0x08, 16, [0x17, 0x17, 0, 0x27]),
    reply(0x12, 0, [2, 0x18]),
    reply(0x08, 10, [2, 0x53]),
    reply(0x08, 0xa9, [0, 0x55, 1, 0x54, 6, 0x4f, 1, 0x54, 1, 0x54]),
    reply(0x08, 0xbd, [0xff, 0xff, 0xff, 0xff]),
  ];
  const client = new AtkHidClient(fake);
  const status = await client.readStatus();
  assert.equal(status.dpi, 1200);
  assert.deepEqual(status.dpiStages, [800, 1200]);
  assert.equal(status.pollingRateHz, pid === 0x101a ? 1000 : 8000);
  assert.deepEqual(status.supportedPollingRates, pid === 0x101a
    ? [125, 250, 500, 1000] : [125, 250, 500, 1000, 2000, 4000, 8000]);
  assert.equal(status.liftOffDistance, "High");
  assert.equal(status.liftOffScale, undefined);
  assert.equal(status.angleSnapping, true);
  assert.equal(status.motionSync, true);
  assert.equal(status.rippleControl, true);
  assert.equal(status.debounceMs, 0);
  assert.equal(status.sleepTimeout, 60);
  assert.deepEqual(status.firmware, ["Mouse 2.18"]);
  assert.deepEqual(client.getSleepOptions(), [30, 60, 120, 180, 300, 1200, 1500, 1800]);
  assert.deepEqual(client.getDebounceOptions(), [0, 1, 2, 4, 8, 15, 20]);
  assert.equal(client.getDebounceMaxMs(), 20);
  await assert.rejects(client.setSleepTimeout(600), /does not support/);
  await assert.rejects(client.setDebounceTime(3), /does not support/);
  await assert.rejects(client.setLiftOffScale(4), /does not support/);
});
}

// ATK HUB offers V3 PRO NK only up to 1 kHz over NearLink; the wired 0x10e8 twin is not capped.
for (const [pid, name, cidMid, nearlink] of [
  [0x1214, "VXE V3 PRO NK", [2, 6], true],
  [0x1306, "VXE V3 PRO NK", [2, 30], true],
  [0x10c9, "NK mouse NANO dongle", [2, 6], true],
  [0x10e8, "VXE V3 PRO NK", [2, 73], false],
] as const) {
test(`V3 PRO NK on ${pid.toString(16)} ${nearlink ? "caps polling at the NearLink 1 kHz" : "keeps the full polling ladder"}`, async () => {
  const fake = device(pid, name);
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [...cidMid, 44]),
    reply(0x04, 0, [25, 0]),
    reply(0x08, 0, [0x40, 0x15, 2, 0x53, 1, 0x54]),
    reply(0x08, 12, [0x0f, 0x0f, 0, 0x37]),
    reply(0x08, 16, [0x17, 0x17, 0, 0x27]),
    reply(0x12, 0, [2, 0x18]),
    reply(0x08, 10, [2, 0x53]),
    reply(0x08, 0xa9, [0, 0x55, 1, 0x54, 6, 0x4f, 1, 0x54, 1, 0x54]),
    reply(0x08, 0xbd, [0xff, 0xff, 0xff, 0xff]),
  ];
  const client = new AtkHidClient(fake);
  const status = await client.readStatus();
  assert.equal(status.pollingRateHz, nearlink ? 1000 : 8000);
  assert.deepEqual(status.supportedPollingRates, nearlink
    ? [125, 250, 500, 1000] : [125, 250, 500, 1000, 2000, 4000, 8000]);
  if (nearlink) {
    const sent = (fake as unknown as FakeAtkDevice).sent.length;
    for (const rate of [2000, 4000, 8000]) await assert.rejects(client.setPollingRate(rate), /does not support/);
    assert.equal((fake as unknown as FakeAtkDevice).sent.length, sent);
  }
});
}

test("ATK 1K receiver rejects high polling rates before any HID command", async () => {
  const fake = device(0x101a, "ATK Mouse 1K Dongle");
  const client = new AtkHidClient(fake);
  for (const rate of [2000, 4000, 8000]) await assert.rejects(client.setPollingRate(rate), /receiver does not support/);
  assert.equal((fake as unknown as FakeAtkDevice).sent.length, 0);
});

test("ATK 1K receiver writes and confirms a supported polling rate", async () => {
  const fake = device(0x101a, "ATK Mouse 1K Dongle");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 39]), reply(0x08, 0, [2, 0x53, 2, 0x53, 1, 0x54]),
  ];
  assert.equal(await new AtkHidClient(fake).setPollingRate(500), 500);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 7)), [0, 0, 2, 2, 0x53]);
});

test("X1 Pro Max lift-off uses discrete 0.7, 1 and 2 mm codes", async () => {
  for (const [level, code] of [["Low", 3], ["Medium", 1], ["High", 2]] as const) {
    const fake = device(0x101b, "ATK Mouse 8K Dongle");
    (fake as unknown as FakeAtkDevice).replies = [
      reply(0x10, 0, [2, 39]), reply(0x08, 10, [code, 0x55 - code]),
    ];
    assert.equal(await new AtkHidClient(fake).setLiftOffDistance(level), level);
    assert.deepEqual(Array.from(wrote(fake).subarray(2, 7)), [0, 10, 2, code, 0x55 - code]);
  }
});

function hexFrame(line: string): number[] {
  return line.split(" ").map((byte) => Number.parseInt(byte, 16));
}

/** Status replies captured from an ATK A9 Plus Nearlink (373b:1115, firmware 1.20) over its cable. */
const A9_PLUS_NEARLINK_STATUS = [
  "10 00 00 00 02 02 53 00 00 00 00 00 00 00 00 e6", // CID/MID 2,83
  "04 00 00 00 02 64 01 10 8e 00 00 00 00 00 00 44", // 100 %, charging
  "08 00 00 00 06 01 54 01 54 00 55 00 00 00 00 40", // 1000 Hz, one stage, stage 0 active
  "08 00 00 0c 04 1f 1f 00 17 00 00 00 00 00 00 e0", // 1600 DPI, as set in ATK HUB
  "12 00 00 00 02 01 20 00 00 00 00 00 00 00 00 18", // firmware 1.20
  "08 00 00 0a 02 01 54 00 00 00 00 00 00 00 00 e4", // lift-off code 1
  "08 00 00 a9 0a 02 53 00 55 0c 49 00 55 00 55 e9", // 2 ms debounce, 120 s sleep
  "08 00 00 bd 04 ff ff ff ff 00 00 00 00 00 00 88", // unprogrammed angle row
  "08 00 00 b5 06 01 54 0c 49 00 55 00 00 00 00 8b", // Basic sensor mode, read on firmware 1.30
].map(hexFrame);

/** The 0x00b5 row as ATK HUB left it in Competitive mode, identical over cable and receiver. */
const A9_PLUS_NEARLINK_COMPETITIVE = hexFrame("08 00 00 b5 06 01 54 0c 49 01 54 00 00 00 00 8b");

test("A9 Plus Nearlink capture decodes as PAW3395 with a 1K polling ceiling", async () => {
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  (fake as unknown as FakeAtkDevice).replies = A9_PLUS_NEARLINK_STATUS.map((frame) => [...frame]);
  assert.ok(SUPPORTED_HID_FILTERS.some((filter) =>
    filter.vendorId === fake.vendorId && (filter.productId === undefined || filter.productId === 0x1115)
    && (filter.usagePage === undefined || filter.usagePage === 0xff02)
    && (filter.usage === undefined || filter.usage === 2)));
  assert.ok(createSupportedClient(fake) instanceof AtkHidClient);
  const client = new AtkHidClient(fake);
  const status = await client.readStatus();
  assert.equal(status.name, "ATK A9 Plus Nearlink");
  assert.equal(status.brand, "ATK");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.connectionDetail, "Wired USB");
  // The unknown-product Ultra fallback decoded this stage as 320 DPI.
  assert.equal(status.dpi, 1600);
  assert.deepEqual(status.dpiStages, [1600]);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.liftOffDistance, "Low");
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "High"]);
  assert.equal(status.liftOffScale, undefined);
  assert.equal(status.batteryPercent, 100);
  assert.equal(status.batteryState, "Charging");
  assert.equal(status.debounceMs, 2);
  assert.equal(status.sleepTimeout, 120);
  assert.equal(status.motionSync, false);
  assert.equal(status.rippleControl, false);
  // Straight-line correction is advanced offset 6, not the unprogrammed angle row.
  assert.equal(status.angleSnapping, false);
  assert.equal(status.performanceMode, false);
  assert.deepEqual(status.firmware, ["Mouse 1.20"]);
  assert.equal(client.isR1(), false);
  assert.equal(client.maxDpi(), 30000);
});

// The receiver renamed itself after its firmware update; the PID did not change.
for (const dongleName of ["Nearlink Mouse Dongle", "NK mouse NANO dongle"]) {
test(`A9 Plus Nearlink through "${dongleName}" reads as the same mouse, wirelessly`, async () => {
  const fake = device(0x10c9, dongleName);
  // Captured through the dongle: identical to the cable except the battery is discharging.
  const replies = A9_PLUS_NEARLINK_STATUS.map((frame) => [...frame]);
  replies[1] = hexFrame("04 00 00 00 02 64 00 10 8e 00 00 00 00 00 00 45");
  (fake as unknown as FakeAtkDevice).replies = replies;
  assert.ok(SUPPORTED_HID_FILTERS.some((filter) =>
    filter.vendorId === fake.vendorId && (filter.productId === undefined || filter.productId === 0x10c9)
    && (filter.usagePage === undefined || filter.usagePage === 0xff02)
    && (filter.usage === undefined || filter.usage === 2)));
  assert.ok(createSupportedClient(fake) instanceof AtkHidClient);
  const status = await new AtkHidClient(fake).readStatus();
  assert.equal(status.name, "ATK A9 Plus Nearlink");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "NearLink receiver");
  assert.equal(status.batteryPercent, 100);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.dpi, 1600);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "High"]);
  assert.equal(status.performanceMode, false);
});
}

test("A9 Plus Nearlink on firmware 1.30 keeps its identity and straight-line source", async () => {
  // Firmware 1.30 renamed the USB product and programmed the 0x00bd row, which ATK HUB
  // reads as Sensor Rotation: [angle, check, switch, check].
  const fake = device(0x1115, "ATK A9 PLUS 2.0 NK");
  const replies = A9_PLUS_NEARLINK_STATUS.map((frame) => [...frame]);
  replies[4] = hexFrame("12 00 00 00 02 01 30 00 00 00 00 00 00 00 00 08");
  replies[7] = hexFrame("08 00 00 bd 04 00 55 00 55 00 00 00 00 00 00 da");
  // Straight-line on (advanced offset 6) while the rotation switch stays off.
  replies[6] = reply(0x08, 0xa9, [0x02, 0x53, 0x00, 0x55, 0x0c, 0x49, 0x01, 0x54, 0x00, 0x55]);
  replies[8] = [...A9_PLUS_NEARLINK_COMPETITIVE];
  (fake as unknown as FakeAtkDevice).replies = replies;
  const status = await new AtkHidClient(fake).readStatus();
  assert.equal(status.name, "ATK A9 Plus Nearlink");
  assert.equal(status.connectionDetail, "Wired USB");
  assert.deepEqual(status.firmware, ["Mouse 1.30"]);
  assert.equal(status.angleSnapping, true);
  assert.equal(status.angleTuning, 0);
  assert.equal(status.performanceMode, true);
});

test("A9 Plus Nearlink hides the sensor mode when its row fails the checksum", async () => {
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  const replies = A9_PLUS_NEARLINK_STATUS.map((frame) => [...frame]);
  replies[8] = reply(0x08, 0xb5, [0x01, 0x54, 0x0c, 0x49, 0x01, 0x55]);
  (fake as unknown as FakeAtkDevice).replies = replies;
  assert.equal((await new AtkHidClient(fake).readStatus()).performanceMode, null);
});

for (const [productId, productName] of [[0x1115, "ATK A9 PLUS 2.0 NK"], [0x10c9, "NK mouse NANO dongle"]] as const) {
test(`A9 Plus Nearlink writes the sensor mode through ${productName}, keeping the sensor-sleep pairs`, async () => {
  const basic = [0x01, 0x54, 0x0c, 0x49, 0x00, 0x55];
  const competitive = [0x01, 0x54, 0x0c, 0x49, 0x01, 0x54];
  for (const [enabled, before, after] of [[true, basic, competitive], [false, competitive, basic]] as const) {
    const fake = device(productId, productName);
    (fake as unknown as FakeAtkDevice).replies = [
      reply(0x10, 0, [2, 83]), reply(0x08, 0xb5, [...before]), reply(0x08, 0xb5, [...after]),
    ];
    assert.equal(await new AtkHidClient(fake).setPerformanceMode(enabled), enabled);
    const frame = wrote(fake);
    assert.deepEqual(Array.from(frame.subarray(2, 11)), [0, 0xb5, 6, ...after]);
    assert.equal(sumFrame(8, frame), 0x55);
  }
});
}

test("A9 Plus Nearlink reports a sensor mode the mouse did not keep", async () => {
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  const basic = [0x01, 0x54, 0x0c, 0x49, 0x00, 0x55];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 83]), reply(0x08, 0xb5, basic), reply(0x08, 0xb5, basic),
  ];
  await assert.rejects(new AtkHidClient(fake).setPerformanceMode(true), /left performance mode off/);
});

test("A9 Plus Nearlink offers ATK HUB's debounce and sleep lists", async () => {
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [2, 83])];
  const client = new AtkHidClient(fake);
  await assert.rejects(client.setDebounceTime(3), /does not support/);
  assert.deepEqual(client.getDebounceOptions(), [0, 1, 2, 4, 8, 15, 20]);
  assert.equal(client.getDebounceMaxMs(), 20);
  assert.deepEqual(client.getSleepOptions(), [30, 60, 120, 180, 300, 1200, 1500, 1800]);
  await assert.rejects(client.setSleepTimeout(600), /does not support/);
  assert.equal((fake as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x07), false);
});

test("A9 Plus Nearlink straight-line correction preserves the other advanced pairs", async () => {
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  const before = [0x02, 0x53, 0x00, 0x55, 0x0c, 0x49, 0x00, 0x55, 0x00, 0x55];
  const after = [0x02, 0x53, 0x00, 0x55, 0x0c, 0x49, 0x01, 0x54, 0x00, 0x55];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 83]), reply(0x08, 0xa9, before), reply(0x08, 0xa9, after),
  ];
  assert.equal(await new AtkHidClient(fake).setAngleSnapping(true), true);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 15)), [0, 0xa9, 10, ...after]);
});

test("A9 Plus Nearlink rejects polling rates above 1000 Hz before writing", async () => {
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [2, 83])];
  const client = new AtkHidClient(fake);
  for (const rate of [2000, 4000, 8000]) await assert.rejects(client.setPollingRate(rate), /mouse does not support/);
  assert.equal((fake as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x07), false);
});

test("A9 Plus Nearlink writes and confirms a supported polling rate", async () => {
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 83]), reply(0x08, 0, [2, 0x53, 1, 0x54, 0, 0x55]),
  ];
  assert.equal(await new AtkHidClient(fake).setPollingRate(500), 500);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 7)), [0, 0, 2, 2, 0x53]);
});

test("A9 Plus Nearlink DPI writes use the PAW3395 50-DPI encoding", async () => {
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 83]),
    reply(0x08, 0, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, [0x0f, 0x0f, 0x00, 0x37]),
  ];
  assert.equal(await new AtkHidClient(fake).setDpi(800), 800);
  const frame = wrote(fake);
  // 800 / 50 - 1 = 15; the Ultra fallback would have written 79 (0x4f).
  assert.deepEqual(Array.from(frame.subarray(2, 9)), [0, 12, 4, 0x0f, 0x0f, 0x00, 0x37]);
  assert.equal(sumFrame(8, frame), 0x55);
});

test("A9 Plus Nearlink lift-off uses the 1 mm and 2 mm codes", async () => {
  for (const [level, code] of [["Low", 1], ["High", 2]] as const) {
    const fake = device(0x1115, "ATK A9 Plus Nearlink");
    (fake as unknown as FakeAtkDevice).replies = [
      reply(0x10, 0, [2, 83]), reply(0x08, 10, [code, 0x55 - code]),
    ];
    assert.equal(await new AtkHidClient(fake).setLiftOffDistance(level), level);
    assert.deepEqual(Array.from(wrote(fake).subarray(2, 7)), [0, 10, 2, code, 0x55 - code]);
  }
  const fake = device(0x1115, "ATK A9 Plus Nearlink");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [2, 83])];
  await assert.rejects(new AtkHidClient(fake).setLiftOffDistance("Medium"), /does not support a medium/);
  assert.equal((fake as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x07), false);
});

test("X1 Pro Max straight-line correction preserves the other advanced pairs", async () => {
  const fake = device(0x101b, "ATK Mouse 8K Dongle");
  const before = [0, 0x55, 1, 0x54, 6, 0x4f, 1, 0x54, 1, 0x54];
  const after = [0, 0x55, 1, 0x54, 6, 0x4f, 0, 0x55, 1, 0x54];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [2, 39]), reply(0x08, 0xa9, before), reply(0x08, 0xa9, after),
  ];
  assert.equal(await new AtkHidClient(fake).setAngleSnapping(false), false);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 15)), [0, 0xa9, 10, ...after]);
});

test("F1 Ultimate setSensorMode writes the 0x00b5 row and reads it back", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x08]),
    reply(0x08, 0x00b5, [0x00, 0x55, 0x06, 0x4f, 0x02, 0x53]),
  ];

  assert.equal(await new AtkHidClient(fake).setAtkSensorMode(2), 2);
  assert.deepEqual(Array.from(wrote(fake).subarray(5, 11)), [0x00, 0x55, 0x06, 0x4f, 0x02, 0x53]);
});

test("F1 Ultimate setSensorMode rejects out-of-range modes", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0x01, 0x08])];
  const client = new AtkHidClient(fake);
  await assert.rejects(client.setAtkSensorMode(2.5), /must be 0, 1, or 2/);
  await assert.rejects(client.setAtkSensorMode(3), /must be 0, 1, or 2/);
});

test("F1 Ultimate setAntiMistouchMs patches the system row pair", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x08]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55, 0x0a, 0x4b, 0x00, 0x55]),
  ];

  assert.equal(await new AtkHidClient(fake).setAntiMistouchMs(100), 100);
  const written = Array.from(wrote(fake).subarray(5, 15));
  assert.deepEqual(written.slice(6, 8), [10, 75]);
});

test("F1 Ultimate setAntiMistouchMs rejects non-step values", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0x01, 0x08])];
  const client = new AtkHidClient(fake);
  await assert.rejects(client.setAntiMistouchMs(15), /multiple of 10/);
});

test("F1 Ultimate setDongleLight sends the 0x14 frame without a readback", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0x01, 0x08])];

  const client = new AtkHidClient(fake);
  assert.equal(await client.setDongleLight(2), 2);
  const sent = (fake as unknown as FakeAtkDevice).sent.at(-1)!;
  assert.deepEqual([...sent.data.subarray(0, 6)], [0x14, 0, 0, 0, 10, 2]);
  await assert.rejects(client.setDongleLight(4), /between 0 and 3/);
});

test("A9 Ultimate writes the dongle light over its receiver and hides it on cable", async () => {
  const receiver = device(0x11d9, "Wireless mouse 8k dongle-L");
  const receiverRaw = receiver as unknown as FakeAtkDevice;
  receiverRaw.ignoredCommands.add(0x14);
  receiverRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x15, 0x0000, [0x03]),
  ];
  const client = new AtkHidClient(receiver);
  assert.equal(await client.setDongleLight(3), 3);
  const sent = receiverRaw.sent.find(({ data }) => data[0] === 0x14)!;
  assert.deepEqual([...sent.data.subarray(0, 6)], [0x14, 0, 0, 0, 10, 3]);
  assert.equal(receiverRaw.sent.some(({ data }) => data[0] === 0x15), true);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
  await assert.rejects(client.setDongleLight(4), /between 0 and 3/);

  const unconfirmed = device(0x11d9, "Wireless mouse 8k dongle-L");
  const unconfirmedRaw = unconfirmed as unknown as FakeAtkDevice;
  unconfirmedRaw.ignoredCommands.add(0x14);
  unconfirmedRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    ...Array.from({ length: 6 }, () => reply(0x15, 0x0000, [0x01])),
  ];
  await assert.rejects(
    new AtkHidClient(unconfirmed).setDongleLight(3),
    /kept dongle light mode 1 instead of 3/,
  );

  const slow = device(0x11d9, "Wireless mouse 8k dongle-L");
  const slowRaw = slow as unknown as FakeAtkDevice;
  slowRaw.ignoredCommands.add(0x14);
  slowRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x15, 0x0000, [0x01]),
    reply(0x15, 0x0000, [0x03]),
  ];
  const slowClient = new AtkHidClient(slow);
  assert.equal(await slowClient.setDongleLight(3), 3);
  assert.equal(slowRaw.sent.filter(({ data }) => data[0] === 0x15).length, 2);

  const wired = device(0x11b6, "ATK A9 Ultimate");
  (wired as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0x01, 0x03])];
  await assert.rejects(
    new AtkHidClient(wired).setDongleLight(2),
    /Dongle lighting is not available on this connection/,
  );
});

test("A9 Ultimate sensor mode writes preserve the row bytes and commit", async () => {
  const fake = device(0x11b6, "ATK A9 Ultimate");
  const expected = [0x01, 0x54, 0x06, 0x4f, 0x02, 0x53];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00b5, [0x01, 0x54, 0x06, 0x4f, 0x00, 0x55]),
    reply(0x08, 0x00b5, expected),
    ...a9CommitReplies(),
  ];
  assert.equal(await new AtkHidClient(fake).setAtkSensorMode(2), 2);
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0xb5, 6]);
  assert.deepEqual(Array.from(write.subarray(5, 11)), expected);
});

test("A9 Ultimate anti-mistouch patches the system row pair and commits", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  const before = [0x40, 0x15, 0x04, 0x51, 0x02, 0x53, 0x00, 0x55, 0x00, 0x55];
  const after = [0x40, 0x15, 0x04, 0x51, 0x02, 0x53, 100, 241, 0x00, 0x55];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, after),
    ...a9CommitReplies(),
  ];
  assert.equal(await new AtkHidClient(fake).setAntiMistouchMs(1000), 1000);
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x00, 10]);
  assert.deepEqual(Array.from(write.subarray(5, 15)), after);

  const tooLong = device(0x11d9, "Wireless mouse 8k dongle-L");
  (tooLong as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0x01, 0x03])];
  await assert.rejects(
    new AtkHidClient(tooLong).setAntiMistouchMs(1010),
    /up to 1000 ms/,
  );
});

test("A9 Ultimate retries a dongle-light readback that times out", async () => {
  const receiver = device(0x11d9, "Wireless mouse 8k dongle-L");
  const raw = receiver as unknown as FakeAtkDevice;
  raw.ignoredCommands.add(0x14);
  raw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x17, 0x0000, [0x03]),
    reply(0x15, 0x0000, [0x03]),
  ];
  assert.equal(await new AtkHidClient(receiver).setDongleLight(3), 3);
  assert.equal(raw.sent.filter(({ data }) => data[0] === 0x15).length, 2);
});

test("A9 Ultimate clears cached status when a post-write confirmation fails", async () => {
  const unconfirmed = device(0x11d9, "Wireless mouse 8k dongle-L");
  const raw = unconfirmed as unknown as FakeAtkDevice;
  raw.ignoredCommands.add(0x14);
  raw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    ...Array.from({ length: 6 }, () => reply(0x15, 0x0000, [0x01])),
  ];
  const dongleClient = new AtkHidClient(unconfirmed);
  (dongleClient as unknown as { lastStatus: unknown }).lastStatus = { atkDongleLight: 1 };
  await assert.rejects(
    dongleClient.setDongleLight(3),
    /kept dongle light mode 1 instead of 3/,
  );
  assert.equal((dongleClient as unknown as { lastStatus: unknown }).lastStatus, null);

  const slow = device(0x11d9, "Wireless mouse 8k dongle-L");
  const slowRaw = slow as unknown as FakeAtkDevice;
  slowRaw.ignoredCommands.add(0x16);
  slowRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    ...Array.from({ length: 6 }, () => reply(0x17, 0x0000, [0x00])),
  ];
  const longRangeClient = new AtkHidClient(slow);
  (longRangeClient as unknown as { lastStatus: unknown }).lastStatus = { longRangeMode: true };
  await assert.rejects(
    longRangeClient.setLongRangeMode(true),
    /left long-range mode off/,
  );
  assert.equal((longRangeClient as unknown as { lastStatus: unknown }).lastStatus, null);

  const sensor = device(0x11b6, "ATK A9 Ultimate");
  (sensor as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00b5, [0x01, 0x54, 0x06, 0x4f, 0x00, 0x55]),
    reply(0x08, 0x00b5, [0x01, 0x54, 0x06, 0x4f, 0x00, 0x55]),
  ];
  const sensorClient = new AtkHidClient(sensor);
  (sensorClient as unknown as { lastStatus: unknown }).lastStatus = { atkSensorMode: 0 };
  await assert.rejects(sensorClient.setAtkSensorMode(2), /kept sensor mode 0 instead of 2/);
  assert.equal((sensorClient as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("F1 V3 Ultimate+ status publishes sensor mode, receiver state and system-row settings", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x04, 0, [0x2d, 0x01]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x1b00, atkPackDpiStageForSensor("PAW3955Master", 800, 800)!),
    reply(0x12, 0, [0x02, 0x02]),
    reply(0x08, 0x000a, wePackScalarPair(1)),
    reply(0x08, 0x00a9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00b5, [0x01, 0x54, 0x03, 0x52, 0x01, 0x54]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x0a, 0x4b, 0x80, 0xd5]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x002c, [0xff, 0x00, 0x00, 0x56, 0x00, 0xff, 0x00, 0x56]),
    reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]),
    reply(0x15, 0, [0x02]),
    reply(0x17, 0, [0x01]),
  ];

  const status = await new AtkHidClient(fake).readStatus();
  assert.equal(status.name, "ATK F1 V3 Ultimate+");
  assert.equal(status.atkSensorMode, 1);
  assert.deepEqual(status.atkReceiver, {
    online: true, status: 1, rfId: "CCBBAA", pairingStatus: null, pairingSecondsRemaining: null,
  });
  assert.equal(status.atkDongleLight, 2);
  assert.equal(status.atkAntiMistouchMs, 100);
  assert.equal(status.longRangeMode, true);
  assert.equal(status.dpiQuickToggle, true);
  assert.deepEqual(status.dpiStageColors, ["#ff0000"]);
  assert.equal(status.ui?.dpiStageEditor?.maxStages, 8);
  assert.equal(status.ui?.dpiStageEditor?.countEditable, true);
  assert.equal(status.ui?.dpiStageEditor?.dpiValues?.at(-1), 40000);
  assert.equal(status.ui?.angleTuningWritable, true);
  assert.equal((fake as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x08 && data[2] === 0x00 && data[3] === 0xb5), true);
});

test("F1 V3 Ultimate+ reads dongle light over the receiver and stays unread on cable", async () => {
  const receiver = device(0x1278, "Wireless mouse 8k dongle-L");
  (receiver as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x15, 0, [0x02]),
  ];
  const client = new AtkHidClient(receiver) as unknown as {
    identify(): Promise<void>;
    readAtkDongleLight(): Promise<number | null | undefined>;
  };
  await client.identify();
  assert.equal(await client.readAtkDongleLight(), 2);
  assert.equal((receiver as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x15), true);

  const unanswered = device(0x1278, "Wireless mouse 8k dongle-L");
  (unanswered as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [0x01, 0x3e])];
  const noReply = new AtkHidClient(unanswered) as unknown as {
    identify(): Promise<void>;
    readAtkDongleLight(): Promise<number | null | undefined>;
  };
  await noReply.identify();
  assert.equal(await noReply.readAtkDongleLight(), null, "a failed read must not fall back to a cached mode");

  const wired = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (wired as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [0x01, 0x3e])];
  const wiredClient = new AtkHidClient(wired) as unknown as {
    identify(): Promise<void>;
    readAtkDongleLight(): Promise<number | null | undefined>;
  };
  await wiredClient.identify();
  assert.equal(await wiredClient.readAtkDongleLight(), undefined);
  assert.equal((wired as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x15), false);
});

test("F1 V3 Ultimate+ writes dongle light over the receiver and rejects cable", async () => {
  const receiver = device(0x1278, "Wireless mouse 8k dongle-L");
  const raw = receiver as unknown as FakeAtkDevice;
  raw.ignoredCommands.add(0x14);
  raw.replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x15, 0, [0x03]),
  ];
  const client = new AtkHidClient(receiver);
  assert.equal(await client.setDongleLight(3), 3);
  const sent = raw.sent.find(({ data }) => data[0] === 0x14)!;
  assert.deepEqual(
    [...sent.data],
    "14 00 00 00 0a 03 00 00 00 00 00 00 00 00 00 2c".split(" ").map((b) => parseInt(b, 16)),
    "matches the captured mode-3 frame in captures/atk-f1-v3-ultimate-plus/receiver.json",
  );
  assert.equal(raw.sent.some(({ data }) => data[0] === 0x15), true, "write is confirmed by the 0x15 getter");
  await assert.rejects(client.setDongleLight(4), /between 0 and 3/);

  const wired = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (wired as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [0x01, 0x3e])];
  await assert.rejects(
    new AtkHidClient(wired).setDongleLight(2),
    /Dongle lighting is not available on this connection/,
  );
});

test("F1 V3 Ultimate+ angle snapping follows the advanced row, not the angle group", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x04, 0, [0x2d, 0x01]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x1b00, atkPackDpiStageForSensor("PAW3955Master", 800, 800)!),
    reply(0x12, 0, [0x02, 0x02]),
    reply(0x08, 0x000a, wePackScalarPair(1)),
    reply(0x08, 0x00a9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x00b5, [0x01, 0x54, 0x03, 0x52, 0x01, 0x54]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
  ];

  const status = await new AtkHidClient(fake).readStatus();
  assert.equal(status.angleSnapping, true);
});

test("F1 V3 Ultimate+ setAngleSnapping writes the advanced straight-line flag", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x00a9, [0x01, 0x54, 0x01, 0x54, 0xb4, 0xa1, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00a9, [0x01, 0x54, 0x01, 0x54, 0xb4, 0xa1, 0x01, 0x54, 0x00, 0x55]),
  ];

  assert.equal(await new AtkHidClient(fake).setAngleSnapping(true), true);
  assert.deepEqual(Array.from(wrote(fake).subarray(5, 15)).slice(6, 8), [1, 84]);
});

test("F1 V3 Ultimate+ anti-mistouch patches the system row pair", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  const before = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x0a, 0x4b, 0x80, 0xd5];
  const after = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x64, 0xf1, 0x80, 0xd5];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, after),
  ];

  const client = new AtkHidClient(fake);
  assert.equal(await client.setAntiMistouchMs(1000), 1000);
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x00, 10]);
  assert.deepEqual(Array.from(write.subarray(5, 15)), after);
  assert.equal((fake as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x0f), false);
  await assert.rejects(client.setAntiMistouchMs(1010), /up to 1000 ms/);
});

test("F1 V3 Ultimate+ DPI quick toggle patches the system row pair", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const before = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x0a, 0x4b, 0x00, 0x55];
  const after = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x0a, 0x4b, 0x80, 0xd5];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, after),
  ];

  const client = new AtkHidClient(fake);
  assert.equal(await client.setDpiQuickToggle(true), true);
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x00, 10]);
  assert.deepEqual(Array.from(write.subarray(5, 15)), after);
  assert.equal((fake as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x0f), false);

  const other = device(0x11b6, "ATK A9 Ultimate");
  (other as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [0x01, 0x03])];
  await assert.rejects(
    new AtkHidClient(other).setDpiQuickToggle(true),
    /DPI quick toggle is not available on this connection/,
  );
});

test("F1 V3 Ultimate+ status read overlapping setters publishes their confirmed extras", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  const hardware = fake as unknown as FakeAtkDevice;
  const client = new AtkHidClient(fake);
  const systemRow = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x00, 0x55, 0x00, 0x55];
  const sensorRow = [0x01, 0x54, 0x03, 0x52, 0x01, 0x54];
  let extrasReads = 0;
  const send = hardware.sendReport.bind(hardware);
  hardware.sendReport = async (reportId: number, data: ArrayBuffer) => {
    const frame = new Uint8Array(data);
    const cmd = frame[0]!;
    let replyFrame: number[] | undefined;
    if (cmd === 0x10) replyFrame = reply(0x10, 0, [0x01, 0x3e]);
    else if (cmd === 0x04) replyFrame = reply(0x04, 0, [0x37, 0x01]);
    else if (cmd === 0x12) replyFrame = reply(0x12, 0, [2, 2]);
    else if (cmd === 0x03) replyFrame = reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]);
    else if (cmd === 0x15) replyFrame = reply(0x15, 0, [2]);
    else if (cmd === 0x17) replyFrame = reply(0x17, 0, [0]);
    else if (cmd === 0x08) {
      const addr = (frame[2]! << 8) | frame[3]!;
      const len = frame[4]!;
      if (addr === 0x0000) {
        replyFrame = reply(0x08, 0, systemRow.slice(0, len));
        if (len === 10) {
          extrasReads += 1;
          if (extrasReads === 2) {
            // Simulate the extras setters publishing just after this read
            // captured its (now superseded) values.
            const internals = client as unknown as {
              lastStatus: { dpiQuickToggle?: boolean; atkAntiMistouchMs?: number | null; atkSensorMode?: number | null } | null;
              statusRevision: number;
            };
            if (internals.lastStatus) {
              internals.lastStatus = { ...internals.lastStatus, dpiQuickToggle: true, atkAntiMistouchMs: 100, atkSensorMode: 2 };
            }
            internals.statusRevision += 1;
          }
        }
      } else if (addr === 0x000a) replyFrame = reply(0x08, 0x000a, [0x01, 0x54]);
      else if (addr >= 0x1b00) {
        const dpi = [400, 800, 1200][Math.floor((addr - 0x1b00) / 6)] ?? 800;
        replyFrame = reply(0x08, addr, atkPackDpiStageForSensor("PAW3955Master", dpi, dpi)!);
      } else if (addr === 0x00a9) replyFrame = reply(0x08, 0xa9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55].slice(0, len));
      else if (addr === 0x00b5) replyFrame = reply(0x08, 0xb5, sensorRow.slice(0, len));
      else if (addr === 0x00bd) replyFrame = reply(0x08, 0xbd, [0x00, 0x55, 0x00, 0x55].slice(0, len));
      else if (addr === 0x002c) replyFrame = reply(0x08, 0x002c, [0xff, 0x00, 0x00, 0x56, 0x00, 0xff, 0x00, 0x56]);
      else if (addr === 0x0034) replyFrame = reply(0x08, 0x0034, [0x00, 0x00, 0xff, 0x56, 0xff, 0x00, 0xff, 0x57]);
    }
    hardware.replies = replyFrame ? [replyFrame] : [];
    await send(reportId, data);
  };

  const first = await client.readStatus();
  assert.equal(first.dpiQuickToggle, false);
  assert.equal(first.atkAntiMistouchMs, 0);
  assert.equal(first.atkSensorMode, 1);

  const second = await client.readStatus();
  assert.equal(second.dpiQuickToggle, true);
  assert.equal(second.atkAntiMistouchMs, 100);
  assert.equal(second.atkSensorMode, 2);
});

test("F1 V3 Ultimate+ status read with an empty cache re-reads extras superseded during the read", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  const hardware = fake as unknown as FakeAtkDevice;
  const client = new AtkHidClient(fake);
  const systemRow = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x00, 0x55, 0x00, 0x55];
  const sensorRow = [0x01, 0x54, 0x03, 0x52, 0x01, 0x54];
  let extrasReads = 0;
  const send = hardware.sendReport.bind(hardware);
  hardware.sendReport = async (reportId: number, data: ArrayBuffer) => {
    const frame = new Uint8Array(data);
    const cmd = frame[0]!;
    let replyFrame: number[] | undefined;
    if (cmd === 0x10) replyFrame = reply(0x10, 0, [0x01, 0x3e]);
    else if (cmd === 0x04) replyFrame = reply(0x04, 0, [0x37, 0x01]);
    else if (cmd === 0x12) replyFrame = reply(0x12, 0, [2, 2]);
    else if (cmd === 0x03) replyFrame = reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]);
    else if (cmd === 0x15) replyFrame = reply(0x15, 0, [2]);
    else if (cmd === 0x17) replyFrame = reply(0x17, 0, [0]);
    else if (cmd === 0x08) {
      const addr = (frame[2]! << 8) | frame[3]!;
      const len = frame[4]!;
      if (addr === 0x0000) {
        replyFrame = reply(0x08, 0, systemRow.slice(0, len));
        if (len === 10) {
          extrasReads += 1;
          if (extrasReads === 1) {
            // An extras setter completes after this capture: the device now
            // holds its confirmed values, but there is no cache to patch.
            systemRow.splice(6, 2, 0x0a, 0x4b);
            systemRow.splice(8, 2, 0x80, 0xd5);
            sensorRow.splice(4, 2, 0x02, 0x53);
            (client as unknown as { statusRevision: number }).statusRevision += 1;
          } else if (extrasReads === 2) {
            // A second setter completes during the re-read itself.
            systemRow.splice(6, 2, 0x14, 0x41);
            (client as unknown as { statusRevision: number }).statusRevision += 1;
          }
        }
      } else if (addr === 0x000a) replyFrame = reply(0x08, 0x000a, [0x01, 0x54]);
      else if (addr >= 0x1b00) {
        const dpi = [400, 800, 1200][Math.floor((addr - 0x1b00) / 6)] ?? 800;
        replyFrame = reply(0x08, addr, atkPackDpiStageForSensor("PAW3955Master", dpi, dpi)!);
      } else if (addr === 0x00a9) replyFrame = reply(0x08, 0xa9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55].slice(0, len));
      else if (addr === 0x00b5) replyFrame = reply(0x08, 0xb5, sensorRow.slice(0, len));
      else if (addr === 0x00bd) replyFrame = reply(0x08, 0xbd, [0x00, 0x55, 0x00, 0x55].slice(0, len));
      else if (addr === 0x002c) replyFrame = reply(0x08, 0x002c, [0xff, 0x00, 0x00, 0x56, 0x00, 0xff, 0x00, 0x56]);
      else if (addr === 0x0034) replyFrame = reply(0x08, 0x0034, [0x00, 0x00, 0xff, 0x56, 0xff, 0x00, 0xff, 0x57]);
    }
    hardware.replies = replyFrame ? [replyFrame] : [];
    await send(reportId, data);
  };

  const status = await client.readStatus();
  // The re-read values are published…
  assert.equal(status.dpiQuickToggle, true);
  assert.equal(status.atkAntiMistouchMs, 100);
  assert.equal(status.atkSensorMode, 2);
  // …but a setter superseded the re-read too, so nothing is cached and the
  // next live poll performs a full read.
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("F1 V3 Ultimate+ DPI quick toggle rejects an unreadable readback", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const before = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x0a, 0x4b, 0x00, 0x55];
  const unreadable = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x0a, 0x4b, 0x01, 0x54];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, unreadable),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = { dpiQuickToggle: false };
  await assert.rejects(
    client.setDpiQuickToggle(true),
    /unreadable DPI quick toggle state/,
  );
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("F1 V3 Ultimate+ stage count accepts eight stages and preserves the system row", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const before = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0xaa, 0xbb, 0xcc, 0xdd];
  const after = [0x10, 0x45, 0x08, 0x4d, 0x01, 0x54, 0xaa, 0xbb, 0xcc, 0xdd];
  const dpis = [400, 800, 1200, 1600, 2000, 3200, 6400, 8000];
  const stageLength = atkDpiStageLength("PAW3955Master");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, after),
    ...dpis.map((dpi, index) =>
      reply(0x08, 0x1b00 + index * stageLength, atkPackDpiStageForSensor("PAW3955Master", dpi, dpi)!)),
  ];

  assert.equal(await new AtkHidClient(fake).setDpiStageCount(8), 8);
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x00, 10]);
  assert.deepEqual(Array.from(write.subarray(5, 15)), after, "polling and unknown tail stay put");
});

test("F1 V3 Ultimate+ stage color writes preserve the neighboring stage", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const expected = [0x04, 0x00, 0xff, 0x52, 0x01, 0x02, 0x03, 0x4f];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x08, 0x4d, 0x01, 0x54]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x08, 0x4d, 0x01, 0x54]),
    reply(0x08, 0x002c, [0x04, 0x00, 0xff, 0x52, 0xff, 0x00, 0x00, 0x56]),
    reply(0x08, 0x002c, expected),
  ];

  assert.equal(await new AtkHidClient(fake).setDpiStageColor(1, "#010203"), "#010203");
  const write = wrote(fake);
  assert.deepEqual([write[2], write[3], write[4]], [0x00, 0x2c, 8]);
  assert.deepEqual(Array.from(write.subarray(5, 13)), expected);
});

test("F1 V3 Ultimate+ stage count refreshes the cached stage colors", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const before = [0x10, 0x45, 0x01, 0x54, 0x00, 0x55, 0xaa, 0xbb, 0xcc, 0xdd];
  const after = [0x10, 0x45, 0x08, 0x4d, 0x00, 0x55, 0xaa, 0xbb, 0xcc, 0xdd];
  const dpis = [400, 800, 1200, 1600, 2000, 3200, 6400, 8000];
  const stageLength = atkDpiStageLength("PAW3955Master");
  const colors = ["#ff0000", "#00ff00", "#0000ff", "#ff00ff", "#ff00ff", "#ff00ff", "#ff00ff", "#ff00ff"];
  const record = (hex: string): number[] => {
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    return [r, g, b, (0x55 - r! - g! - b!) & 0xff];
  };
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, after),
    ...dpis.map((dpi, index) =>
      reply(0x08, 0x1b00 + index * stageLength, atkPackDpiStageForSensor("PAW3955Master", dpi, dpi)!)),
    ...[0, 1, 2, 3].map((group) =>
      reply(0x08, 0x002c + group * 8, [...record(colors[group * 2]!), ...record(colors[group * 2 + 1]!)])),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400],
    dpiStageColors: ["#123456"],
    activeDpiStage: 0,
    dpi: 400,
    dpiY: 400,
  };
  assert.equal(await client.setDpiStageCount(8), 8);
  const status = (client as unknown as { lastStatus: { dpiStages: number[]; dpiStageColors: string[] } }).lastStatus;
  assert.deepEqual(status.dpiStages, dpis);
  assert.deepEqual(status.dpiStageColors, colors);
});

test("F1 V3 Ultimate+ stage count clears the cached status when stage readback fails", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const before = [0x10, 0x45, 0x01, 0x54, 0x00, 0x55, 0xaa, 0xbb, 0xcc, 0xdd];
  const after = [0x10, 0x45, 0x03, 0x52, 0x00, 0x55, 0xaa, 0xbb, 0xcc, 0xdd];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, after),
    reply(0x08, 0x1b00, atkPackDpiStageForSensor("PAW3955Master", 400, 400)!),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400],
    dpiStageColors: ["#ff0000"],
    activeDpiStage: 0,
    dpi: 400,
    dpiY: 400,
  };
  await assert.rejects(client.setDpiStageCount(3), /did not answer/);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("F1 V3 Ultimate+ stage count clears the cached status when the system readback fails", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const before = [0x10, 0x45, 0x01, 0x54, 0x00, 0x55, 0xaa, 0xbb, 0xcc, 0xdd];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, before),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400],
    dpiStageColors: ["#ff0000"],
    activeDpiStage: 0,
    dpi: 400,
    dpiY: 400,
  };
  await assert.rejects(client.setDpiStageCount(3), /did not answer/);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("F1 V3 Ultimate+ superseded stage count operation does not publish its snapshot", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const raw = fake as unknown as FakeAtkDevice;
  const before = [0x10, 0x45, 0x01, 0x54, 0x00, 0x55, 0xaa, 0xbb, 0xcc, 0xdd];
  const after = [0x10, 0x45, 0x08, 0x4d, 0x00, 0x55, 0xaa, 0xbb, 0xcc, 0xdd];
  const dpis = [400, 800, 1200, 1600, 2000, 3200, 6400, 8000];
  const stageLength = atkDpiStageLength("PAW3955Master");
  const record = (r: number, g: number, b: number): number[] => [r, g, b, (0x55 - r - g - b) & 0xff];
  raw.replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, before),
    reply(0x08, 0x0000, after),
    ...dpis.map((dpi, index) =>
      reply(0x08, 0x1b00 + index * stageLength, atkPackDpiStageForSensor("PAW3955Master", dpi, dpi)!)),
    reply(0x08, 0x002c, [...record(0xff, 0, 0), ...record(0, 0xff, 0)]),
    reply(0x08, 0x0034, [...record(0, 0, 0xff), ...record(0xff, 0, 0xff)]),
    reply(0x08, 0x003c, [...record(0xff, 0, 0xff), ...record(0xff, 0, 0xff)]),
    reply(0x08, 0x0044, [...record(0xff, 0, 0xff), ...record(0xff, 0, 0xff)]),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400],
    dpiStageColors: ["#123456"],
    activeDpiStage: 0,
    dpi: 400,
    dpiY: 400,
  };
  // A newer count operation starts while this one reads back its stages:
  // bump the generation when the last stage read goes out.
  const originalSend = raw.sendReport.bind(raw);
  raw.sendReport = async (reportId: number, data: ArrayBuffer) => {
    const frame = new Uint8Array(data);
    if (frame[0] === 0x08 && frame[2] === 0x1b && frame[3] === 0x2a) {
      (client as unknown as { dpiStageCountGeneration: number }).dpiStageCountGeneration += 1;
    }
    await originalSend(reportId, data);
  };

  assert.equal(await client.setDpiStageCount(8), 8);
  const status = (client as unknown as { lastStatus: { dpiStages: number[]; dpiStageColors: string[] } }).lastStatus;
  assert.deepEqual(status.dpiStages, [400]);
  assert.deepEqual(status.dpiStageColors, ["#123456"]);
});

test("F1 V3 Ultimate+ stage color clears the cached status when verification fails", async () => {
  const system = [0x10, 0x45, 0x08, 0x4d, 0x01, 0x54];
  const group = [0x04, 0x00, 0xff, 0x52, 0xff, 0x00, 0x00, 0x56];

  const unread = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (unread as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, system),
    reply(0x08, 0x0000, system),
    reply(0x08, 0x002c, group),
  ];
  const unreadClient = new AtkHidClient(unread);
  (unreadClient as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400], dpiStageColors: ["#ff0000"], dpi: 400, dpiY: 400,
  };
  await assert.rejects(unreadClient.setDpiStageColor(1, "#010203"), /did not answer/);
  assert.equal((unreadClient as unknown as { lastStatus: unknown }).lastStatus, null);

  const mismatch = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (mismatch as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, system),
    reply(0x08, 0x0000, system),
    reply(0x08, 0x002c, group),
    reply(0x08, 0x002c, group),
  ];
  const mismatchClient = new AtkHidClient(mismatch);
  (mismatchClient as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400], dpiStageColors: ["#ff0000"], dpi: 400, dpiY: 400,
  };
  await assert.rejects(mismatchClient.setDpiStageColor(1, "#010203"), /kept/);
  assert.equal((mismatchClient as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("F1 V3 Ultimate+ stage color refreshes an absent color cache instead of inventing black", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const red = [0xff, 0x00, 0x00, 0x56];
  const green = [0x00, 0xff, 0x00, 0x56];
  const blue = [0x00, 0x00, 0xff, 0x56];
  const magenta = [0xff, 0x00, 0xff, 0x57];
  const edited = [0x01, 0x02, 0x03, 0x4f];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x08, 0x4d, 0x01, 0x54]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x08, 0x4d, 0x01, 0x54]),
    reply(0x08, 0x002c, [...red, ...green]),
    reply(0x08, 0x002c, [...red, ...edited]),
    reply(0x08, 0x002c, [...red, ...edited]),
    reply(0x08, 0x0034, [...blue, ...magenta]),
    reply(0x08, 0x003c, [...magenta, ...magenta]),
    reply(0x08, 0x0044, [...magenta, ...magenta]),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400, 800, 1200, 1600, 2000, 3200, 6400, 8000],
    dpi: 400,
    dpiY: 400,
  };
  assert.equal(await client.setDpiStageColor(1, "#010203"), "#010203");
  const status = (client as unknown as { lastStatus: { dpiStageColors: string[] } }).lastStatus;
  assert.deepEqual(status.dpiStageColors, [
    "#ff0000", "#010203", "#0000ff", "#ff00ff", "#ff00ff", "#ff00ff", "#ff00ff", "#ff00ff",
  ]);
});

test("F1 V3 Ultimate+ stage color drops the cached status when the color refresh fails", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x08, 0x4d, 0x01, 0x54]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x08, 0x4d, 0x01, 0x54]),
    reply(0x08, 0x002c, [0xff, 0x00, 0x00, 0x56, 0x00, 0xff, 0x00, 0x00, 0x56]),
    reply(0x08, 0x002c, [0xff, 0x00, 0x00, 0x56, 0x01, 0x02, 0x03, 0x4f]),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400, 800, 1200, 1600, 2000, 3200, 6400, 8000],
    dpi: 400,
    dpiY: 400,
  };
  assert.equal(await client.setDpiStageColor(1, "#010203"), "#010203");
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("F1 V3 Ultimate+ stage color uses the stage count read inside its transaction", async () => {
  const fake = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const red = [0xff, 0x00, 0x00, 0x56];
  const green = [0x00, 0xff, 0x00, 0x56];
  const blue = [0x00, 0x00, 0xff, 0x56];
  const magenta = [0xff, 0x00, 0xff, 0x57];
  const edited = [0x01, 0x02, 0x03, 0x4f];
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    // Validation read sees one stage; a concurrent count change grows it
    // to eight before the transaction re-reads the count.
    reply(0x08, 0x0000, [0x10, 0x45, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x0000, [0x10, 0x45, 0x08, 0x4d, 0x00, 0x55]),
    reply(0x08, 0x002c, [...red, ...green]),
    reply(0x08, 0x002c, [...edited, ...green]),
    reply(0x08, 0x002c, [...edited, ...green]),
    reply(0x08, 0x0034, [...blue, ...magenta]),
    reply(0x08, 0x003c, [...magenta, ...magenta]),
    reply(0x08, 0x0044, [...magenta, ...magenta]),
  ];

  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = {
    dpiStages: [400],
    dpiStageColors: ["#123456"],
    activeDpiStage: 0,
    dpi: 400,
    dpiY: 400,
  };
  assert.equal(await client.setDpiStageColor(0, "#010203"), "#010203");
  const status = (client as unknown as { lastStatus: { dpiStageColors: string[] } }).lastStatus;
  assert.deepEqual(status.dpiStageColors, [
    "#010203", "#00ff00", "#0000ff", "#ff00ff", "#ff00ff", "#ff00ff", "#ff00ff", "#ff00ff",
  ]);
});

test("F1 V3 Ultimate+ rotation writes signed degrees plus the switch", async () => {
  const positive = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (positive as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x00bd, [0x0a, 0x4b, 0x01, 0x54]),
  ];
  assert.equal(await new AtkHidClient(positive).setAngleTuning(10), 10);
  const positiveWrite = wrote(positive);
  assert.deepEqual([positiveWrite[2], positiveWrite[3], positiveWrite[4]], [0x00, 0xbd, 4]);
  assert.deepEqual(Array.from(positiveWrite.subarray(5, 9)), [0x0a, 0x4b, 0x01, 0x54]);
  assert.equal((positive as unknown as FakeAtkDevice).sent.some(({ data }) => data[0] === 0x0f), false);

  const negative = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (negative as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x00bd, [0xf4, 0x61, 0x01, 0x54]),
  ];
  assert.equal(await new AtkHidClient(negative).setAngleTuning(-12), -12);
  assert.deepEqual(Array.from(wrote(negative).subarray(5, 9)), [0xf4, 0x61, 0x01, 0x54]);

  const zero = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (zero as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
  ];
  assert.equal(await new AtkHidClient(zero).setAngleTuning(0), 0);
  assert.deepEqual(Array.from(wrote(zero).subarray(5, 9)), [0x00, 0x55, 0x00, 0x55]);
});

test("F1 V3 Ultimate+ rotation clears the cached status when verification fails", async () => {
  const invalid = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (invalid as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x00bd, [0x00, 0x00, 0x00, 0x00]),
  ];
  const invalidClient = new AtkHidClient(invalid);
  (invalidClient as unknown as { lastStatus: unknown }).lastStatus = { angleTuning: 0 };
  await assert.rejects(invalidClient.setAngleTuning(10), /invalid sensor rotation state/);
  assert.equal((invalidClient as unknown as { lastStatus: unknown }).lastStatus, null);

  const mismatch = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  (mismatch as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x01, 0x54]),
  ];
  const mismatchClient = new AtkHidClient(mismatch);
  (mismatchClient as unknown as { lastStatus: unknown }).lastStatus = { angleTuning: 0 };
  await assert.rejects(mismatchClient.setAngleTuning(10), /kept a 0° sensor angle/);
  assert.equal((mismatchClient as unknown as { lastStatus: unknown }).lastStatus, null);
});


test("F1 V3 Ultimate+ status read preserves a newer stage-color cache", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  const hardware = fake as unknown as FakeAtkDevice;
  const client = new AtkHidClient(fake);
  const systemRow = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x00, 0x55, 0x00, 0x55];
  const sensorRow = [0x01, 0x54, 0x03, 0x52, 0x01, 0x54];
  let fullReads = 0;
  let injected = false;
  const send = hardware.sendReport.bind(hardware);
  hardware.sendReport = async (reportId: number, data: ArrayBuffer) => {
    const frame = new Uint8Array(data);
    const cmd = frame[0]!;
    let replyFrame: number[] | undefined;
    if (cmd === 0x10) replyFrame = reply(0x10, 0, [0x01, 0x3e]);
    else if (cmd === 0x04) replyFrame = reply(0x04, 0, [0x37, 0x01]);
    else if (cmd === 0x12) replyFrame = reply(0x12, 0, [2, 2]);
    else if (cmd === 0x03) replyFrame = reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]);
    else if (cmd === 0x15) replyFrame = reply(0x15, 0, [2]);
    else if (cmd === 0x17) replyFrame = reply(0x17, 0, [0]);
    else if (cmd === 0x08) {
      const addr = (frame[2]! << 8) | frame[3]!;
      const len = frame[4]!;
      if (addr === 0x0000) {
        replyFrame = reply(0x08, 0, systemRow.slice(0, len));
        if (len === 10) fullReads += 1;
      } else if (addr === 0x000a) replyFrame = reply(0x08, 0x000a, [0x01, 0x54]);
      else if (addr >= 0x1b00) {
        const dpi = [400, 800, 1200][Math.floor((addr - 0x1b00) / 6)] ?? 800;
        replyFrame = reply(0x08, addr, atkPackDpiStageForSensor("PAW3955Master", dpi, dpi)!);
      } else if (addr === 0x00a9) replyFrame = reply(0x08, 0xa9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55].slice(0, len));
      else if (addr === 0x00b5) replyFrame = reply(0x08, 0xb5, sensorRow.slice(0, len));
      else if (addr === 0x00bd) replyFrame = reply(0x08, 0xbd, [0x00, 0x55, 0x00, 0x55].slice(0, len));
      else if (addr === 0x002c) {
        replyFrame = reply(0x08, 0x002c, [0xff, 0x00, 0x00, 0x56, 0x00, 0xff, 0x00, 0x56]);
        if (fullReads === 2 && !injected) {
          injected = true;
          const internals = client as unknown as {
            lastStatus: { dpiStageColors?: string[] } | null;
            statusRevision: number;
          };
          if (internals.lastStatus) {
            internals.lastStatus = { ...internals.lastStatus, dpiStageColors: ["#112233", "#445566", "#778899"] };
          }
          internals.statusRevision += 1;
        }
      } else if (addr === 0x0034) replyFrame = reply(0x08, 0x0034, [0x00, 0x00, 0xff, 0x56, 0xff, 0x00, 0xff, 0x57]);
    }
    hardware.replies = replyFrame ? [replyFrame] : [];
    await send(reportId, data);
  };

  const first = await client.readStatus();
  assert.deepEqual(first.dpiStageColors, ["#ff0000", "#00ff00", "#0000ff"]);

  const second = await client.readStatus();
  assert.deepEqual(second.dpiStageColors, ["#112233", "#445566", "#778899"]);
});
test("A9 Ultimate dongle-light read rejects a reply with no declared payload byte", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x15, 0x0000, [])];
  const client = new AtkHidClient(fake) as unknown as {
    readDongleLight(): Promise<number | null>;
  };
  await assert.rejects(client.readDongleLight(), /did not answer/);
});

test("A9 Ultimate long-range mode is available over the receiver and hidden on cable", async () => {
  const receiver = device(0x11d9, "Wireless mouse 8k dongle-L");
  const raw = receiver as unknown as FakeAtkDevice;
  raw.ignoredCommands.add(0x16);
  raw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x17, 0x0000, [0x01]),
  ];
  const client = new AtkHidClient(receiver);
  assert.equal(await client.setLongRangeMode(true), true);
  const frame = raw.sent.find(({ data }) => data[0] === 0x16);
  assert.ok(frame);
  assert.equal(frame!.data[5], 1);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);

  const slow = device(0x11d9, "Wireless mouse 8k dongle-L");
  const slowRaw = slow as unknown as FakeAtkDevice;
  slowRaw.ignoredCommands.add(0x16);
  slowRaw.replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x17, 0x0000, [0x00]),
    reply(0x17, 0x0000, [0x01]),
  ];
  const slowClient = new AtkHidClient(slow);
  assert.equal(await slowClient.setLongRangeMode(true), true);
  assert.equal(slowRaw.sent.filter(({ data }) => data[0] === 0x17).length, 2);

  const wired = device(0x11b6, "ATK A9 Ultimate");
  (wired as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0x01, 0x03])];
  await assert.rejects(
    new AtkHidClient(wired).setLongRangeMode(true),
    /Long-range mode is not available on this connection/,
  );
});

test("F1 V3 Ultimate+ long-range mode writes over the receiver and on cable", async () => {
  const receiver = device(0x1278, "Wireless mouse 8k dongle-L");
  const receiverRaw = receiver as unknown as FakeAtkDevice;
  receiverRaw.ignoredCommands.add(0x16);
  receiverRaw.replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x17, 0, [0x01]),
  ];
  const receiverClient = new AtkHidClient(receiver);
  assert.equal(await receiverClient.setLongRangeMode(true), true);
  const receiverFrame = receiverRaw.sent.find(({ data }) => data[0] === 0x16);
  assert.ok(receiverFrame);
  assert.equal(receiverFrame!.data[5], 1);
  assert.equal((receiverClient as unknown as { lastStatus: unknown }).lastStatus, null);

  const wired = device(0x12a7, "ATK F1 V3 ULTIMATE+");
  const wiredRaw = wired as unknown as FakeAtkDevice;
  wiredRaw.ignoredCommands.add(0x16);
  wiredRaw.replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x17, 0, [0x00]),
  ];
  const wiredClient = new AtkHidClient(wired);
  assert.equal(await wiredClient.setLongRangeMode(false), false);
  const wiredFrame = wiredRaw.sent.find(({ data }) => data[0] === 0x16);
  assert.ok(wiredFrame);
  assert.equal(wiredFrame!.data[5], 0);
});

test("F1 V3 Ultimate+ long-range mode clears cached status when verification fails", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  const raw = fake as unknown as FakeAtkDevice;
  raw.ignoredCommands.add(0x16);
  raw.replies = [
    reply(0x10, 0, [0x01, 0x3e]),
    reply(0x17, 0, [0x00]),
  ];
  const client = new AtkHidClient(fake);
  (client as unknown as { lastStatus: unknown }).lastStatus = { longRangeMode: false };
  await assert.rejects(client.setLongRangeMode(true), /left long-range mode off/);
  assert.equal((client as unknown as { lastStatus: unknown }).lastStatus, null);
});

test("F1 V3 Ultimate+ status read preserves a newer long-range mode", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  const hardware = fake as unknown as FakeAtkDevice;
  const client = new AtkHidClient(fake);
  const systemRow = [0x10, 0x45, 0x03, 0x52, 0x01, 0x54, 0x00, 0x55, 0x00, 0x55];
  const sensorRow = [0x01, 0x54, 0x03, 0x52, 0x01, 0x54];
  let fullReads = 0;
  let injected = false;
  const send = hardware.sendReport.bind(hardware);
  hardware.sendReport = async (reportId: number, data: ArrayBuffer) => {
    const frame = new Uint8Array(data);
    const cmd = frame[0]!;
    let replyFrame: number[] | undefined;
    if (cmd === 0x10) replyFrame = reply(0x10, 0, [0x01, 0x3e]);
    else if (cmd === 0x04) replyFrame = reply(0x04, 0, [0x37, 0x01]);
    else if (cmd === 0x12) replyFrame = reply(0x12, 0, [2, 2]);
    else if (cmd === 0x03) replyFrame = reply(0x03, 0, [1, 0xaa, 0xbb, 0xcc]);
    else if (cmd === 0x15) replyFrame = reply(0x15, 0, [2]);
    else if (cmd === 0x17) replyFrame = reply(0x17, 0, [0]);
    else if (cmd === 0x08) {
      const addr = (frame[2]! << 8) | frame[3]!;
      const len = frame[4]!;
      if (addr === 0x0000) {
        replyFrame = reply(0x08, 0, systemRow.slice(0, len));
        if (len === 10) fullReads += 1;
      } else if (addr === 0x000a) replyFrame = reply(0x08, 0x000a, [0x01, 0x54]);
      else if (addr >= 0x1b00) {
        const dpi = [400, 800, 1200][Math.floor((addr - 0x1b00) / 6)] ?? 800;
        replyFrame = reply(0x08, addr, atkPackDpiStageForSensor("PAW3955Master", dpi, dpi)!);
      } else if (addr === 0x00a9) replyFrame = reply(0x08, 0xa9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55].slice(0, len));
      else if (addr === 0x00b5) replyFrame = reply(0x08, 0xb5, sensorRow.slice(0, len));
      else if (addr === 0x00bd) replyFrame = reply(0x08, 0xbd, [0x00, 0x55, 0x00, 0x55].slice(0, len));
      else if (addr === 0x002c) {
        replyFrame = reply(0x08, 0x002c, [0xff, 0x00, 0x00, 0x56, 0x00, 0xff, 0x00, 0x56]);
        if (fullReads === 2 && !injected) {
          injected = true;
          const internals = client as unknown as { lastStatus: { longRangeMode?: boolean } | null; statusRevision: number };
          if (internals.lastStatus) internals.lastStatus = { ...internals.lastStatus, longRangeMode: true };
          internals.statusRevision += 1;
        }
      } else if (addr === 0x0034) replyFrame = reply(0x08, 0x0034, [0x00, 0x00, 0xff, 0x56, 0xff, 0x00, 0xff, 0x57]);
    }
    hardware.replies = replyFrame ? [replyFrame] : [];
    await send(reportId, data);
  };

  const first = await client.readStatus();
  assert.equal(first.longRangeMode, false);

  const second = await client.readStatus();
  assert.equal(second.longRangeMode, true);
});

test("non-F1 ATK mice reject the F1-only setters", async () => {
  const fake = device(0x11d5, "ATK dongle");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0xfe, 0xed])];
  const client = new AtkHidClient(fake);
  await assert.rejects(client.setAtkSensorMode(1), /not available on this connection/);
  await assert.rejects(client.setAntiMistouchMs(100), /not available on this connection/);
  await assert.rejects(client.setDongleLight(2), /not available on this connection/);
});

test("F1 Ultimate angle snapping follows the straight-line flag, not the angle group", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x08]),
    reply(0x04, 0x0000, [0x5f, 0x01]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, atkPackDpiStage(1600, 1600)),
    reply(0x12, 0x0000, [0x03, 0x03]),
    reply(0x08, 0x000a, [0x04, 0x51]),
    reply(0x08, 0x00a9, [0x01, 0x54, 0x01, 0x54, 0xb4, 0xa1, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x00b5, [0x00, 0x55, 0x06, 0x4f, 0x01, 0x54]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
  ];

  const status = await new AtkHidClient(fake).readStatus();
  assert.equal(status.angleSnapping, true);
});

test("F1 Ultimate setAngleSnapping writes the advanced straight-line flag", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x08]),
    reply(0x08, 0x00a9, [0x01, 0x54, 0x01, 0x54, 0xb4, 0xa1, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00a9, [0x01, 0x54, 0x01, 0x54, 0xb4, 0xa1, 0x01, 0x54, 0x00, 0x55]),
  ];

  assert.equal(await new AtkHidClient(fake).setAngleSnapping(true), true);
  assert.deepEqual(Array.from(wrote(fake).subarray(5, 15)).slice(6, 8), [1, 84]);
});

test("F1 Ultimate debounce accepts the HUB-listed 20 ms ceiling", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x08]),
    reply(0x08, 0x00a9, [0x01, 0x54, 0x01, 0x54, 0xb4, 0xa1, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00a9, [0x14, 0x41, 0x01, 0x54, 0xb4, 0xa1, 0x00, 0x55, 0x00, 0x55]),
  ];
  const client = new AtkHidClient(fake);
  assert.equal(await client.setDebounceTime(20), 20);
  assert.equal(client.getDebounceMaxMs(), 20);
});

test("A9 Ultimate debounce accepts the HUB-listed 20 ms ceiling and commits", async () => {
  const fake = device(0x11b6, "ATK A9 Ultimate");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0x03]),
    reply(0x08, 0x00a9, [0x01, 0x54, 0x01, 0x54, 0xb4, 0xa1, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00a9, [0x14, 0x41, 0x01, 0x54, 0xb4, 0xa1, 0x00, 0x55, 0x00, 0x55]),
    ...a9CommitReplies(),
  ];
  const client = new AtkHidClient(fake);
  assert.equal(await client.setDebounceTime(20), 20);
  assert.equal(client.getDebounceMaxMs(), 20);
  assert.deepEqual(Array.from(wrote(fake).subarray(5, 7)), [20, 0x41]);
});

test("an unrecognised identity on the same receiver keeps the dongle name", async () => {
  const fake = device(0x11d9, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [0x01, 0xfe]),
    reply(0x04, 0x0000, [0x5f, 0x01]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, atkPackDpiStage(1600, 1600)),
    reply(0x12, 0x0000, [0x03, 0x00]),
    reply(0x08, 0x000a, [0x04, 0x51]),
    reply(0x08, 0x00a9, [0x08, 0x4d, 0x00, 0x55, 0x1e, 0x37, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
  ];

  const status = await new AtkHidClient(fake).readStatus();
  assert.equal(status.name, "ATK Wireless mouse 8k dongle-L");
  assert.equal(status.liftOffScale, undefined);
});

test("the A9 Mini + identity reads its DPI stage from the PAW3955 Master address, not the nibble layout", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [1, 31]),
    reply(0x04, 0x0000, [0x5f, 0x01]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x1b00, atkPackDpiStageForSensor("PAW3955Master", 3200, 3200)!),
    reply(0x12, 0x0000, [0x05, 0x0a]),
    reply(0x08, 0x000a, [0x04, 0x51]),
    reply(0x08, 0x00a9, [0x08, 0x4d, 0x00, 0x55, 0x1e, 0x37, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
  ];

  const client = new AtkHidClient(fake);
  const status = await client.readStatus();
  assert.equal(status.name, "ATK A9 Mini +");
  assert.equal(status.brand, "ATK");
  assert.equal(status.dpi, 3200);
  assert.equal(status.dpiY, 3200);
  assert.equal(client.maxDpi(), 40000);
  assert.deepEqual(status.liftOffScale, {
    value: 4, min: 1, max: 11, millimetres: 1, minMillimetres: 0.7, maxMillimetres: 1.7,
  });
});

test("setDpi on an identified A9 Mini + writes the six-byte row at 0x1B00, not the old four-byte layout", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [1, 31]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x1b00, atkPackDpiStageForSensor("PAW3955Master", 3200, 3200)!),
  ];

  assert.equal(await new AtkHidClient(fake).setDpi(3200), 3200);
  const write = wrote(fake);
  assert.equal(write[2], 0x1b, "written EEPROM address high byte");
  assert.equal(write[3], 0x00, "written EEPROM address low byte");
  assert.equal(write[4], 6, "declared payload length");
  assert.deepEqual(Array.from(write.subarray(5, 11)), atkPackDpiStageForSensor("PAW3955Master", 3200, 3200));
});

test("setLiftOffScale writes a raw code and confirms it, for a sensor with a continuous range", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [1, 31]),
    reply(0x08, 0x000a, wePackScalarPair(9)),
  ];

  const client = new AtkHidClient(fake);
  assert.equal(await client.setLiftOffScale(9), 9);
  const write = wrote(fake);
  assert.equal(write[2], 0x00, "written EEPROM address high byte");
  assert.equal(write[3], 0x0a, "written EEPROM address low byte");
  assert.deepEqual(Array.from(write.subarray(5, 7)), wePackScalarPair(9));
});

test("setLiftOffScale is refused for a sensor without a continuous range", async () => {
  const fake = device(0x11d5, "ATK dongle");
  (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0x0000, [0xfe, 0xed])];

  await assert.rejects(new AtkHidClient(fake).setLiftOffScale(9), /does not support a continuous lift-off range/);
});

// ── Vendor catalog wiring ──────────────────────────────────────────────────

test("catalog fills the sensor for a mouse outside the hand-built table", () => {
  // VXE X3 (0x373b:0x1248) is catalog-only and uses the step-100 PAW3315.
  const client = new AtkHidClient(device(0x1248, "VXE X3"));
  assert.equal(client.maxDpi(), 16000);
  const options = client.getDpiOptions();
  assert.equal(options[0], 200);
  assert.equal(options[1], 300);
  assert.ok(options.includes(16000), "16 000 DPI must be offered");
});

test("PAW3315 DPI stages round-trip through the step-100 codec", () => {
  const packed = atkPackDpiStageForSensor("PAW3315", 800, 1600);
  assert.ok(packed);
  assert.deepEqual(atkUnpackDpiStageForSensor("PAW3315", packed), { x: 800, y: 1600 });
});

test("PAW3311 offers step-100 options and rejects off-step DPI", () => {
  const options = atkUnpackDpiStageForSensor("PAW3311", atkPackDpiStageForSensor("PAW3311", 15000, 15000)!);
  assert.deepEqual(options, { x: 15000, y: 15000 });
  assert.equal(atkPackDpiStageForSensor("PAW3311", 15050, 15050), null);
});

test("stepped sensors use the vendor min-origin (200 DPI is code 0)", () => {
  const packed = atkPackDpiStageForSensor("PAW3315", 200, 200)!;
  assert.equal(packed[0], 0, "X code for 200 DPI");
  assert.equal(packed[1], 0, "Y code for 200 DPI");
  assert.deepEqual(atkUnpackDpiStageForSensor("PAW3315", packed), { x: 200, y: 200 });
});

test("PAW3320 uses per-axis min-origin steps (39 X / 38 Y)", () => {
  const options = atkDpiOptionsForSensor("PAW3320");
  assert.equal(options[0], 200);
  assert.equal(options[1], 239);
  const packed = atkPackDpiStageForSensor("PAW3320", 590, 580);
  assert.ok(packed);
  assert.deepEqual(atkUnpackDpiStageForSensor("PAW3320", packed!), { x: 590, y: 580 });
});

test("noZeroKeyDebounce removes the 0 ms option", () => {
  // ATK X1 (0x373b:0x10d8) carries the vendor noZeroKeyDebounce flag.
  const flagged = new AtkHidClient(device(0x10d8, "ATK X1"));
  assert.ok(!flagged.getDebounceOptions().includes(0), "0 ms must be absent");
  assert.deepEqual([...flagged.getDebounceOptions()].slice(0, 3), [1, 2, 3]);
});

test("a mouse without the flag keeps the 0 ms debounce option", () => {
  const plain = new AtkHidClient(device(0x1017, "ATK X1 PRO MAX"));
  assert.ok(plain.getDebounceOptions().includes(0), "0 ms must be offered");
});

test("a catalog-only mouse shows its real name and brand", () => {
  const client = new AtkHidClient(device(0x1248, "USB Composite Device"));
  assert.equal(client.displayName(), "VXE X3");
  assert.equal(client.deviceBrand(), "VXE");
});

test("an unlisted mouse falls back to its USB product string", () => {
  const client = new AtkHidClient(device(0x1085, "Wireless mouse -1k dongle"));
  assert.equal(client.displayName(), "ATK Wireless mouse -1k dongle");
  assert.equal(client.deviceBrand(), "ATK");
});

test("a mouse behind the generic 8K dongle-L is decoded with the sensor its CID/MID names, not the generic codec", async () => {
  const fake = device(0x1278, "Wireless mouse 8k dongle-L");
  (fake as unknown as FakeAtkDevice).replies = [
    reply(0x10, 0x0000, [2, 77]),
    reply(0x04, 0x0000, [0x5f, 0x01]),
    reply(0x08, 0x0000, [0x01, 0x54, 0x01, 0x54, 0x00, 0x55]),
    reply(0x08, 0x000c, atkPackDpiStageForSensor("PAW3395SE", 900, 900)!),
    reply(0x12, 0x0000, [0x05, 0x0a]),
    reply(0x08, 0x000a, [0x04, 0x51]),
    reply(0x08, 0x00a9, [0x08, 0x4d, 0x00, 0x55, 0x1e, 0x37, 0x00, 0x55, 0x00, 0x55]),
    reply(0x08, 0x00bd, [0x00, 0x55, 0x00, 0x55]),
  ];

  const status = await new AtkHidClient(fake).readStatus();
  assert.equal(status.dpi, 900);
  assert.equal(status.dpiY, 900);
  assert.deepEqual(status.dpiStages, [900]);
});

test("a CID/MID shared by models with different sensors stays on the generic codec behind a receiver", () => {
  assert.equal(atkCatalogSensorForCidMid("2,77", 0x373b), "PAW3395SE");
  assert.equal(atkCatalogSensorForCidMid("1,2", 0x373b), "PAW3950Ultra");
  // CID/MID 1,8 is shared under 0x373b by ATK F1 Ultimate 2.0 (PAW3950Ultra)
  // and ATK ZERO + (PAW3955Master), so its sensor stays ambiguous.
  assert.equal(atkCatalogSensorForCidMid("1,8", 0x373b), null);
  assert.equal(atkCatalogSensorForCidMid("2,5", 0x373b), "PAW3311");
  assert.equal(atkCatalogSensorForCidMid("2,5", 0x3554), "PAW3395");
  assert.equal(atkCatalogSensorForCidMid("250,250", 0x373b), null);
  assert.equal(atkCatalogSensorForCidMid(null, 0x373b), null);
  // CID/MID 2,8 is the VXE R1 NK (PAW3395SE) under ATK's vendor id, while
  // under Compx (0x3554) it is the VXE R1 Pro (PAW3395) — each vendor keeps
  // its own sensor instead of borrowing across vendor ids.
  assert.equal(atkCatalogSensorForCidMid("2,8", 0x373b), "PAW3395SE");
  assert.equal(atkCatalogSensorForCidMid("2,8", 0x3554), "PAW3395");
  assert.equal(atkCatalogSensorForCidMid("2,77", 0x3554), null);
  assert.equal(atkCatalogDevice(0x3554, 0xf58a, "2,8")?.model, "VXE R1 PRO");
  assert.equal(atkCatalogDevice(0x3554, 0xf58a, "2,77"), undefined);
  assert.equal(atkCatalogDevice(0x373b, 0x10c9, "2,8")?.model, "VXE R1 NK");
  assert.equal(atkCatalogDevice(0x373b, 0x1278, "2,77")?.model, "ATK X1 SE NK");
  assert.equal(atkCatalogDevice(0x373b, 0x1278, "1,8"), undefined);
});

test("R1 CID/MID overrides require USB identity even with an R1 product string", async () => {
  const near = device(0x1305, "VXE R1 SE");
  (near as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [0x02, 0x29])];
  const client = new AtkHidClient(near);
  await assert.rejects(client.setR1ActiveProfile(1), /not available on this connection/);
  assert.equal(client.isR1(), false);
  assert.deepEqual(client.getDpiOptions(), atkDpiOptionsForSensor("CORE26K"));
});

test("Phantom Ultimate 0x12f5 is claimed on the vendor HUB pages only", () => {
  const phantom = device(0x12f5, "ATK PHANTOM ULTIMATE");
  phantom.collections[0]!.usagePage = 0xff04;
  const nearlink = device(0x12f5, "ATK PHANTOM ULTIMATE");
  Object.assign(nearlink.collections[0]!, { usagePage: 0xff05, usage: 1 });
  const other = device(0x12fa, "ATK F1 V3 ULTIMATE");
  other.collections[0]!.usagePage = 0xff04;

  assert.equal(AtkHidClient.isSupported(phantom), true);
  assert.equal(AtkHidClient.isSupported(nearlink), true);
  assert.equal(AtkHidClient.isSupported(other), false);
  assert.equal(atkCatalogDevice(0x373b, 0x12f5, null)?.model, "ATK PHANTOM ULTIMATE");
  assert.equal(SUPPORTED_HID_FILTERS.some((filter) =>
    filter.vendorId === 0x373b && filter.productId === 0x12f5
      && filter.usagePage === 0xff04 && filter.usage === 2), true);
});

/** Status replies captured from an ATK F1 Pro Max (firmware 3.01) through its 8K receiver (373b:101b). */
const F1_PRO_MAX_STATUS = [
  "10 00 00 00 03 02 25 2e 00 00 00 00 00 00 00 e5", // CID/MID 2,37
  "04 00 00 00 02 4b 00 0f a0 00 00 00 00 00 00 4d", // 75 %, discharging
  "08 00 00 00 06 10 45 01 54 00 55 00 00 00 00 40", // 2000 Hz, one stage, stage 0 active
  "08 00 00 0c 04 17 17 00 27 00 00 00 00 00 00 e0", // 1200 DPI
  "12 00 00 00 02 03 01 00 00 00 00 00 00 00 00 35", // firmware 3.01
  "08 00 00 0a 02 01 54 00 00 00 00 00 00 00 00 e4", // lift-off code 1 = 1 mm
  "08 00 00 a9 0a 00 55 00 55 03 52 00 55 00 55 e9", // 0 ms debounce, 30 s sleep, every switch off
  "08 00 00 b5 06 01 54 03 52 01 54 00 00 00 00 8b", // sensor sleep on, 30 s, Competitive mode
  "08 00 00 bd 04 e2 73 00 55 00 00 00 00 00 00 da", // rotation: -30 degrees stored, switched off
  "08 00 00 4c 08 02 53 10 45 03 52 00 55 00 00 9d", // DPI light: Breathing stored, switched off
  "08 00 00 2c 08 00 ff 00 56 ff ff 00 57 00 00 67", // stage colours
  "17 00 00 00 0a 00 00 00 00 00 00 00 00 00 00 2c", // long range off
  "0e 00 00 00 01 00 00 00 00 00 00 00 00 00 00 3e", // profile 1
  "08 00 00 60 08 01 01 00 53 01 02 00 52 00 00 33", // left, right
  "08 00 00 68 08 01 04 00 50 01 08 00 4c 00 00 2b", // middle, back
  "08 00 00 70 08 01 10 00 44 06 00 ff 50 00 00 23", // forward, bottom = macro 1
].map(hexFrame);

function f1ProMax(...replies: number[][]): { fake: HIDDevice; client: AtkHidClient; sent: () => number[][] } {
  const fake = device(0x101b, "ATK Mouse 8K Dongle");
  (fake as unknown as FakeAtkDevice).replies = [F1_PRO_MAX_STATUS[0]!, ...replies];
  return {
    fake,
    client: new AtkHidClient(fake),
    sent: () => (fake as unknown as FakeAtkDevice).sent.map(({ data }) => Array.from(data)),
  };
}

/** Answers each request from `answer`, falling back to the captured status. */
function liveF1ProMax(answer: (frame: Uint8Array) => number[] | undefined): AtkHidClient {
  const { fake, client } = f1ProMax();
  const hardware = fake as unknown as FakeAtkDevice;
  const send = hardware.sendReport.bind(hardware);
  hardware.sendReport = async (reportId: number, data: ArrayBuffer) => {
    const frame = new Uint8Array(data);
    const next = answer(frame)
      ?? F1_PRO_MAX_STATUS.find((row) => row[0] === frame[0] && (frame[0] !== 0x08 || row[3] === frame[3]));
    hardware.replies = next ? [next] : [];
    await send(reportId, data);
  };
  return client;
}

test("F1 Pro Max capture reads as a verified PAW3950 mouse with its full settings", async () => {
  const { client } = f1ProMax(...F1_PRO_MAX_STATUS.slice(1));
  const status = await client.readStatus();
  assert.equal(status.name, "ATK F1 Pro Max");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.ui?.statusNote, undefined);
  assert.equal(status.dpi, 1200);
  assert.equal(status.pollingRateHz, 2000);
  assert.equal(client.maxDpi(), 36000);
  // The continuous scale would read code 1 as 0.7 mm ("Low").
  assert.equal(status.liftOffDistance, "Medium");
  assert.equal(status.liftOffScale, undefined);
  assert.equal(status.angleSnapping, false);
  // -30 degrees is stored but rotation is off, so the sensor is not rotated.
  assert.equal(status.angleTuning, 0);
  assert.equal(status.ui?.angleTuningWritable, true);
  assert.equal(status.atkSensorMode, 1);
  assert.equal(status.atkAntiMistouchMs, null);
  assert.equal(status.atkDongleLight, undefined);
  assert.equal(status.longRangeMode, false);
  // The stored effect is Breathing, but the light is switched off.
  assert.deepEqual([status.dpiLedMode, status.dpiLedBrightness, status.dpiLedSpeed], [0, 0, 1]);
  assert.deepEqual(status.dpiStageColors, ["#00ff00"]);
  assert.equal(status.activeProfile, 1);
  assert.equal(status.atkProfileCount, 4);
  assert.deepEqual(status.atkButtonMappings?.map(({ id, keyClass }) => [id, keyClass]), [
    ["left", 1], ["right", 1], ["middle", 1], ["back", 1], ["forward", 1], ["bottom", ATK_BUTTON_CLASS.macro],
  ]);
  assert.equal(status.ui?.dpiStageEditor?.maxStages, 8);
  assert.equal(status.ui?.dpiStageEditor?.dpiValues?.at(-1), 36000);
  assert.ok(!status.ui?.dpiStageEditor?.dpiValues?.includes(30050));
});

test("F1 Pro Max straight-line correction never touches the sensor rotation row", async () => {
  // The generic path stored this switch at 0x00bd, which turned on the -30
  // degree rotation this mouse had stored.
  const { fake, client, sent } = f1ProMax(
    hexFrame("08 00 00 a9 0a 00 55 00 55 03 52 00 55 00 55 e9"),
    hexFrame("08 00 00 a9 0a 00 55 00 55 03 52 01 54 00 55 e9"),
  );
  assert.equal(await client.setAngleSnapping(true), true);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 15)), [0, 0xa9, 10, 0, 0x55, 0, 0x55, 3, 0x52, 1, 0x54, 0, 0x55]);
  assert.ok(sent().every((frame) => !(frame[0] === 0x07 && frame[3] === 0xbd)));
});

test("F1 Pro Max lift-off uses discrete 0.7, 1 and 2 mm codes", async () => {
  for (const [level, code] of [["Low", 3], ["Medium", 1], ["High", 2]] as const) {
    const { fake, client } = f1ProMax(reply(0x08, 0x000a, [code, 0x55 - code]));
    assert.equal(await client.setLiftOffDistance(level), level);
    assert.deepEqual(Array.from(wrote(fake).subarray(2, 7)), [0, 10, 2, code, 0x55 - code]);
  }
});

test("F1 Pro Max offers ATK HUB's debounce and sleep lists", async () => {
  const { client } = f1ProMax(...F1_PRO_MAX_STATUS.slice(1));
  await client.readStatus();
  assert.deepEqual(client.getDebounceOptions(), [0, 1, 2, 4, 8, 15, 20]);
  assert.deepEqual(client.getSleepOptions(), [30, 60, 120, 180, 300, 1200, 1500, 1800]);
});

test("F1 Pro Max sensor mode keeps the sensor-sleep pairs and sends no profile bounce", async () => {
  const { fake, client, sent } = f1ProMax(
    hexFrame("08 00 00 b5 06 01 54 03 52 01 54 00 00 00 00 8b"),
    hexFrame("08 00 00 b5 06 01 54 03 52 02 53 00 00 00 00 8b"),
  );
  assert.equal(await client.setAtkSensorMode(2), 2);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 11)), [0, 0xb5, 6, 1, 0x54, 3, 0x52, 2, 0x53]);
  assert.ok(sent().every((frame) => frame[0] !== 0x0f));
});

test("F1 Pro Max switches its DPI light off through the enabled flag", async () => {
  // Captured: after an Off write the mouse still reports Breathing (02 53).
  const { fake, client } = f1ProMax(
    hexFrame("08 00 00 4c 08 02 53 10 45 05 50 01 54 00 00 9d"),
    hexFrame("08 00 00 4c 08 02 53 10 45 03 52 00 55 00 00 9d"),
  );
  await client.setDpiLighting(0, 0, 1);
  assert.deepEqual(Array.from(wrote(fake).subarray(2, 13)), [0, 0x4c, 8, 0, 0, 0x10, 0x45, 3, 0x52, 0, 0x55]);
});

test("F1 Pro Max rotation writes signed degrees plus the switch", async () => {
  for (const [degrees, row] of [[-5, [0xfb, 0x5a, 1, 0x54]], [0, [0, 0x55, 0, 0x55]]] as const) {
    const { fake, client } = f1ProMax(reply(0x08, 0x00bd, [...row]));
    assert.equal(await client.setAngleTuning(degrees), degrees);
    assert.deepEqual(Array.from(wrote(fake).subarray(2, 9)), [0, 0xbd, 4, ...row]);
  }
});

test("F1 Pro Max switches profiles and edits eight stages, colours and buttons", async () => {
  const profile = f1ProMax(reply(0x0f, 0, []), reply(0x0e, 0, [1]));
  assert.equal(await profile.client.setR1ActiveProfile(2), 2);

  const color = f1ProMax(
    hexFrame("08 00 00 00 06 10 45 01 54 00 55 00 00 00 00 40"),
    hexFrame("08 00 00 00 06 10 45 01 54 00 55 00 00 00 00 40"),
    hexFrame("08 00 00 2c 08 00 ff 00 56 ff ff 00 57 00 00 67"),
    reply(0x08, 0x002c, [0x12, 0x34, 0x56, 0xb9, 0xff, 0xff, 0x00, 0x57]),
  );
  assert.equal(await color.client.setDpiStageColor(0, "#123456"), "#123456");
  assert.deepEqual(Array.from(wrote(color.fake).subarray(5, 13)), [0x12, 0x34, 0x56, 0xb9, 0xff, 0xff, 0x00, 0x57]);

  // The last stage is the second half of the fourth colour row.
  const last = f1ProMax(
    reply(0x08, 0x0000, [0x10, 0x45, 8, 0x4d, 0, 0x55]),
    reply(0x08, 0x0000, [0x10, 0x45, 8, 0x4d, 0, 0x55]),
    reply(0x08, 0x0044, [0x00, 0xff, 0x00, 0x56, 0xff, 0xff, 0x00, 0x57]),
    reply(0x08, 0x0044, [0x00, 0xff, 0x00, 0x56, 0x01, 0x02, 0x03, 0x4f]),
  );
  assert.equal(await last.client.setDpiStageColor(7, "#010203"), "#010203");
  assert.deepEqual(Array.from(wrote(last.fake).subarray(2, 13)), [0, 0x44, 8, 0x00, 0xff, 0x00, 0x56, 0x01, 0x02, 0x03, 0x4f]);

  const bottom = hexFrame("08 00 00 70 08 01 10 00 44 06 00 ff 50 00 00 23");
  const button = f1ProMax(bottom, reply(0x08, 0x0070, [1, 0x10, 0, 0x44, 1, 4, 0, 0x50]));
  assert.equal((await button.client.setR1ButtonAssignment(5, "middle-click")).label, "Middle click");
  assert.deepEqual(Array.from(wrote(button.fake).subarray(2, 13)), [0, 0x70, 8, 1, 0x10, 0, 0x44, 1, 4, 0, 0x50]);
});

test("F1 Pro Max keeps concurrent colour edits of two stages in one row", async () => {
  // Stateful colour row: reads return what the last write stored.
  let row = [0x00, 0xff, 0x00, 0x56, 0xff, 0xff, 0x00, 0x57];
  const client = liveF1ProMax((frame) => {
    if (frame[0] === 0x07 && frame[3] === 0x2c) row = [...frame.subarray(5, 13)];
    if (frame[0] !== 0x08) return undefined;
    if (frame[3] === 0x00) return reply(0x08, 0x0000, [0x10, 0x45, 2, 0x53, 0, 0x55]);
    return frame[3] === 0x2c ? reply(0x08, 0x002c, row) : undefined;
  });
  await Promise.all([client.setDpiStageColor(0, "#123456"), client.setDpiStageColor(1, "#010203")]);
  assert.deepEqual(row, [0x12, 0x34, 0x56, 0xb9, 0x01, 0x02, 0x03, 0x4f]);
});

test("F1 Pro Max profile switch waits for a row edit instead of splitting it", async () => {
  const edits: Array<[number, number[], (client: AtkHidClient) => Promise<unknown>]> = [
    [0x2c, [0x12, 0x34, 0x56, 0xb9, 0xff, 0xff, 0x00, 0x57], (client) => client.setDpiStageColor(0, "#123456")],
    [0xa9, [0, 0x55, 1, 0x54, 3, 0x52, 0, 0x55, 0, 0x55], (client) => client.setMotionSync(true)],
    [0x4c, [2, 0x53, 0x10, 0x45, 3, 0x52, 1, 0x54], (client) => client.setDpiLighting(2, 0, 1)],
  ];
  for (const [address, edited, edit] of edits) {
    const banks: Array<Record<number, number[]>> = [
      { 0x2c: [0, 0xff, 0, 0x56, 0xff, 0xff, 0, 0x57], 0xa9: [0, 0x55, 0, 0x55, 3, 0x52, 0, 0x55, 0, 0x55], 0x4c: [2, 0x53, 0x10, 0x45, 3, 0x52, 0, 0x55] },
      { 0x2c: [0xff, 0, 0, 0x56, 0, 0xff, 0, 0x56], 0xa9: [8, 0x4d, 0, 0x55, 6, 0x4f, 1, 0x54, 0, 0x55], 0x4c: [1, 0x54, 0x80, 0xd5, 1, 0x54, 1, 0x54] },
    ];
    const second = structuredClone(banks[1]);
    let active = 0;
    let switching: Promise<number> | undefined;
    const client = liveF1ProMax((frame) => {
      if (frame[0] === 0x0f) active = frame[5]!;
      if (frame[0] === 0x0e) return reply(0x0e, 0, [active]);
      if (frame[0] === 0x0f) return reply(0x0f, 0, []);
      if (frame[3] !== address) return undefined;
      if (frame[0] === 0x07) banks[active]![address] = [...frame.subarray(5, 5 + frame[4]!)];
      if (frame[0] !== 0x08) return undefined;
      // Ask for the other profile while the edit is still reading its row.
      switching ??= client.setR1ActiveProfile(2);
      return reply(0x08, address, banks[active]![address]!);
    });
    await edit(client);
    assert.equal(await switching, 2);
    assert.deepEqual(banks[0]![address], edited);
    assert.deepEqual(banks[1], second);
  }
});

test("F1 Pro Max rereads everything after a profile switch it could not confirm", async () => {
  let reported = 0;
  const client = liveF1ProMax((frame) => {
    if (frame[0] === 0x0f) return reply(0x0f, 0, []);
    return frame[0] === 0x0e ? reply(0x0e, 0, [reported]) : undefined;
  });
  assert.equal((await client.readStatus()).activeProfile, 1);
  await assert.rejects(client.setR1ActiveProfile(2), /kept profile 1 instead of 2/);
  reported = 1;
  assert.equal((await client.readStatus(true)).activeProfile, 2);
});

test("F1 Pro Max refuses the settings its receiver and firmware do not have", async () => {
  await assert.rejects(f1ProMax().client.setDongleLight(1), /not available/);
  await assert.rejects(f1ProMax().client.setAntiMistouchMs(100), /not available/);
});

const F1_V3_ULTIMATE_PLUS_LINKS = [
  ["cable", 0x12a7, "ATK F1 V3 ULTIMATE+"],
  ["receiver", 0x1278, "Wireless mouse 8k dongle-L"],
] as const;

for (const [link, productId, productName] of F1_V3_ULTIMATE_PLUS_LINKS) {
  const connect = (...replies: number[][]) => {
    const fake = device(productId, productName);
    (fake as unknown as FakeAtkDevice).replies = [reply(0x10, 0, [0x01, 0x3e]), ...replies];
    return { fake, client: new AtkHidClient(fake) };
  };

  test(`F1 V3 Ultimate+ sensor modes write ATK HUB's frames on the ${link}`, async () => {
    for (const [mode, frame] of [
      [0, "07 00 00 b5 06 01 54 03 52 00 55 00 00 00 00 8c"],
      [2, "07 00 00 b5 06 01 54 03 52 02 53 00 00 00 00 8c"],
    ] as const) {
      const { fake, client } = connect(
        reply(0x08, 0x00b5, [0x01, 0x54, 0x03, 0x52, 0x01, 0x54]),
        reply(0x08, 0x00b5, [0x01, 0x54, 0x03, 0x52, mode, 0x55 - mode]),
      );
      assert.equal(await client.setAtkSensorMode(mode), mode);
      assert.deepEqual(Array.from(wrote(fake)), hexFrame(frame));
      assert.ok((fake as unknown as FakeAtkDevice).sent.every(({ data }) => data[0] !== 0x0f));
    }
  });

  test(`F1 V3 Ultimate+ straight-line correction writes ATK HUB's frame on the ${link}`, async () => {
    const { fake, client } = connect(
      reply(0x08, 0x00a9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55]),
      reply(0x08, 0x00a9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x01, 0x54, 0x00, 0x55]),
    );
    assert.equal(await client.setAngleSnapping(true), true);
    const writes = (fake as unknown as FakeAtkDevice).sent.filter(({ data }) => data[0] === 0x07);
    assert.deepEqual(writes.map(({ data }) => Array.from(data)), [hexFrame("07 00 00 a9 0a 00 55 00 55 03 52 01 54 00 55 ea")]);
  });

  test(`F1 V3 Ultimate+ accepts ATK HUB's 20 ms debounce on the ${link}`, async () => {
    const { fake, client } = connect(
      reply(0x08, 0x00a9, [0x00, 0x55, 0x00, 0x55, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55]),
      reply(0x08, 0x00a9, [0x14, 0x41, 0x00, 0x55, 0x03, 0x52, 0x00, 0x55, 0x00, 0x55]),
    );
    assert.equal(await client.setDebounceTime(20), 20);
    assert.equal(client.getDebounceMaxMs(), 20);
    assert.deepEqual(Array.from(wrote(fake)), hexFrame("07 00 00 a9 0a 14 41 00 55 03 52 00 55 00 55 ea"));
  });
}
