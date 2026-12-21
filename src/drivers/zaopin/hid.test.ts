import assert from "node:assert/strict";
import test from "node:test";

import {
  LAMZU_ATLANTIS_COMMAND as COMMAND,
  LAMZU_ATLANTIS_FLASH as FLASH,
  LAMZU_ATLANTIS_USAGE,
  LAMZU_ATLANTIS_USAGE_PAGE,
  lamzuAtlantisDecodeReply,
  lamzuAtlantisEncodeRequest,
  lamzuAtlantisSealField,
} from "@openmouse/protocol/lamzu";
import { pulsarVgnEncodeDpi } from "@openmouse/protocol/pulsar";
import {
  ZAOPIN_CID,
  ZAOPIN_PRODUCT_IDS,
  ZAOPIN_VENDOR_ID,
  zaopinDecodeHandshake,
  zaopinModelForMid,
  zaopinProduct,
} from "@openmouse/protocol/zaopin";
import { ZaopinHidClient } from "./hid.ts";
import { PulsarHidClient } from "../pulsar/pulsar-hid.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";

const REPORT_ID = 8;
const PACKET = 16;

/** The Z1 PRO MAX's handshake reply on hardware (hrtz), report id first. */
const Z1_PRO_MAX_REPLY = Uint8Array.of(
  0x08, 0x01, 0x00, 0x00, 0x00, 0x08, 0x49, 0x05, 0x0c, 0xea, 0x07, 0x04, 0x05, 0x00, 0x00, 0x00, 0xf0,
);

/** The user's Z1 PRO on receiver 0xf524: raw replies, report id first. */
const hex = (text: string) => Uint8Array.from(text.split(" "), (byte) => parseInt(byte, 16));
const Z1_PRO_REPLIES = new Map([
  [0x01, hex("08 01 00 00 00 08 a3 ee fa 53 07 01 00 00 00 00 5e")],
  [0x12, hex("08 12 00 00 00 02 01 09 00 00 00 00 00 00 00 00 2f")],
  [0x04, hex("08 04 00 00 00 02 28 00 0f 06 00 00 00 00 00 00 0a")],
  [0x0e, hex("08 0e 00 00 00 01 00 00 00 00 00 00 00 00 00 00 3e")],
]);
/** Flash bytes read from the same mouse, by address. */
const Z1_PRO_FLASH: [number, string][] = [
  [0x00, "02 53 03 52 01 54 00 55 00 55"],
  [0x0a, "01 54"],
  [0x0c, "0f 0f 00 37 1f 1f 00 17 3f 3f 00 d7"],
  [0xa9, "04 51"], [0xab, "01 54"], [0xaf, "01 54"], [0xb1, "01 54"], [0xb9, "01 54"], [0xbb, "0a 4b"],
];

const collections = [{
  usagePage: LAMZU_ATLANTIS_USAGE_PAGE,
  usage: LAMZU_ATLANTIS_USAGE,
  children: [],
  inputReports: [{ reportId: REPORT_ID }],
  outputReports: [{ reportId: REPORT_ID }],
  featureReports: [],
}] as unknown as HIDCollectionInfo[];

/** Real flash state on report 8, and a handshake answered with CID/MID/type. */
class FakeZaopin extends EventTarget {
  readonly vendorId = ZAOPIN_VENDOR_ID;
  readonly productName = "2.4G Wireless Receiver";
  readonly collections = collections;
  flash = new Uint8Array(256);
  sent: Uint8Array[] = [];
  /** [cid, mid, type] for the handshake; null leaves it unanswered. */
  handshake: [number, number, number] | null = [ZAOPIN_CID, 4, 5];
  /** Captured raw replies by command, sent verbatim instead of the built ones. */
  canned = new Map<number, Uint8Array>();

  constructor(readonly productId = 0xf524) {
    super();
    for (const [address, value] of [
      [FLASH.reportRate, 0x01], [FLASH.dpiStageCount, 1], [FLASH.currentDpi, 0], [FLASH.liftOffDistance, 1],
      [FLASH.debounceTime, 4], [FLASH.motionSync, 1], [FLASH.angleSnapping, 0], [FLASH.rippleControl, 0],
    ] as const) this.flash.set(lamzuAtlantisSealField([value]), address);
    this.flash.set(pulsarVgnEncodeDpi(800), FLASH.dpiValues);
    for (let stage = 0; stage < 8; stage += 1) {
      this.flash.set(lamzuAtlantisSealField([0xff, 0x00, 0x00]), FLASH.dpiStageColors + stage * 4);
    }
  }

  async open(): Promise<void> {}
  async close(): Promise<void> {}

  async sendReport(_reportId: number, data: BufferSource): Promise<void> {
    const body = Uint8Array.from(new Uint8Array(ArrayBuffer.isView(data) ? data.buffer : data));
    this.sent.push(body);
    const command = body[0]!;
    if (command === 0x01 && !this.handshake) return;
    const canned = this.canned.get(command);
    if (canned) {
      queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("inputreport"), {
        reportId: REPORT_ID,
        data: new DataView(canned.slice(1).buffer),
      })));
      return;
    }
    const reply = new Uint8Array(PACKET);
    reply.set(body.subarray(0, 5));
    const address = (body[2]! << 8) | body[3]!;
    const length = body[4]!;
    if (command === COMMAND.readFlashData) reply.set(this.flash.subarray(address, address + length), 5);
    else if (command === COMMAND.writeFlashData) this.flash.set(body.subarray(5, 5 + length), address);
    else if (command === COMMAND.getCurrentConfig) reply.set([0, 0, 0, 1, 0], 1);
    else if (command === COMMAND.batteryLevel) reply.set([2, 95, 1, 0x10, 0x82], 4);
    else if (command === COMMAND.readVersionId) reply.set([2, 1, 0x24], 4);
    else if (command === 0x01) {
      reply[4] = 8;
      reply.set([0x49, 0x05, 0x0c, 0xea, ...this.handshake!], 5);
    } else reply[1] = 1;
    let sum = REPORT_ID;
    for (let i = 0; i < PACKET - 1; i += 1) sum += reply[i]!;
    reply[PACKET - 1] = (0x55 - (sum & 0xff)) & 0xff;
    queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("inputreport"), {
      reportId: REPORT_ID,
      data: new DataView(reply.buffer),
    })));
  }
}

/** Retries an empty or unanswered handshake on the next read. */
class EagerZaopinClient extends ZaopinHidClient {
  constructor(device: HIDDevice) {
    super(device);
    this.identifyRetryMs = 0;
  }
}

const clientFor = (device: FakeZaopin) => new EagerZaopinClient(device as unknown as HIDDevice);
const handshakes = (device: FakeZaopin) => device.sent.filter((packet) => packet[0] === 0x01).length;

test("a built request carries the CompX checksum, and the captured reply decodes", () => {
  const request = lamzuAtlantisEncodeRequest({ command: 0x01, payload: [0, 0, 0, 0, 0, 0, 0, 0] });
  let sum = REPORT_ID;
  for (const byte of request.subarray(0, PACKET - 1)) sum += byte;
  assert.equal(request[PACKET - 1], (0x55 - (sum & 0xff)) & 0xff);

  const reply = lamzuAtlantisDecodeReply(Z1_PRO_MAX_REPLY.subarray(1));
  assert.ok(reply, "the captured checksum is valid");
  assert.deepEqual(zaopinDecodeHandshake(reply.payload), { cid: 7, mid: 4, type: 5 });
  assert.equal(zaopinDecodeHandshake(Uint8Array.of(0x49, 0x05, 0x0c)), null, "truncated");
  assert.equal(zaopinModelForMid(9), undefined, "the Z11 is out of scope");
});

test("the Z1 PRO MAX is named with its 3950 limits and the 8K rates", async () => {
  const device = new FakeZaopin();
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.equal(status.name, "Zaopin Z1 PRO MAX");
  assert.equal(client.maxDpi(), 30000);
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium", "High"]);
  assert.equal(status.liftOffDistance, "Medium", "code 1 is 1 mm on the 3950");
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000, 2000, 4000, 8000]);
  assert.equal(client.getDebounceMaxMs(), 20);
  await assert.rejects(() => client.setSleepTimeout(60));
  await assert.rejects(() => client.setHyperMode(true));
  await assert.rejects(() => client.setPerformanceMode(true));
  await client.close();
});

test("the user's Z1 PRO on its receiver reads back from captured bytes", async () => {
  const device = new FakeZaopin(0xf524);
  device.canned = Z1_PRO_REPLIES;
  for (const [address, bytes] of Z1_PRO_FLASH) device.flash.set(hex(bytes), address);
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.equal(status.name, "Zaopin Z1 PRO");
  assert.equal(client.maxDpi(), 26000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000], "type 0 is wireless 1K");
  assert.equal(status.pollingRateHz, 500);
  assert.deepEqual(status.dpiStages, [800, 1600, 3200]);
  assert.equal(status.activeDpiStage, 1, "0-based: the second stage");
  assert.equal(status.dpi, 1600);
  assert.equal(status.liftOffDistance, "Low", "code 1 is 1 mm on the PAW3395");
  assert.equal(status.debounceMs, 4);
  assert.equal(status.motionSync, true);
  assert.equal(status.batteryPercent, 40);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.activeProfile, 1, "wire profile 0 is profile 1");
  assert.deepEqual(status.firmware, ["Mouse v1.09"]);
  assert.equal(status.sleepTimeout, undefined, "0xBB is not the Atlantis sleep field");
  assert.equal(status.hyperMode, undefined, "0xB9 is a sensor-mode enum");
  await client.close();
});

test("the user's Z1 PRO on its cable identifies from the captured handshake", async () => {
  const device = new FakeZaopin(0xf526);
  device.canned = new Map([[0x01, hex("08 01 00 00 00 08 a3 ee fa 53 07 01 02 00 00 00 5c")]]);
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.equal(status.name, "Zaopin Z1 PRO");
  assert.equal(client.maxDpi(), 26000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000], "type 2 is wired 1K");
  await client.close();
});

test("high stage values use the field's high bits, as written on hardware", async () => {
  const device = new FakeZaopin(0xf524);
  device.canned = new Map([[0x01, Z1_PRO_REPLIES.get(0x01)!]]);
  for (const [address, bytes] of Z1_PRO_FLASH) device.flash.set(hex(bytes), address);
  const client = clientFor(device);
  await client.readStatus();
  for (const [dpi, bytes] of [[12850, "00 00 44 11"], [26000, "07 07 88 bf"], [12800, "ff ff 00 57"]] as const) {
    assert.equal(await client.setDpiStageValue(2, dpi), dpi);
    assert.deepEqual(device.flash.subarray(0x14, 0x18), hex(bytes), `stage 3 at flash 0x14 for ${dpi}`);
  }
  await client.close();
});

test("a Z1 PRO on its cable gets 26,000 DPI, Lamzu's lift-off stops and 1K", async () => {
  const device = new FakeZaopin(0xf526);
  device.handshake = [ZAOPIN_CID, 1, 2];
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.equal(status.name, "Zaopin Z1 PRO");
  assert.equal(client.maxDpi(), 26000);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.supportedLiftOffDistances, undefined);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  await client.close();
});

test("CID 0 / MID 0 is not an identity and is asked again", async () => {
  const device = new FakeZaopin();
  device.handshake = [0, 0, 5];
  const client = clientFor(device);
  let status = await client.readStatus();
  assert.equal(status.name, "Zaopin mouse");
  assert.equal(client.maxDpi(), 26000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.liftOffDistance, null, "no lift-off before the sensor is known");

  device.handshake = [ZAOPIN_CID, 4, 5];
  status = await client.readStatus();
  assert.equal(status.name, "Zaopin Z1 PRO MAX");
  const asked = handshakes(device);
  await client.readStatus();
  assert.equal(handshakes(device), asked, "a Zaopin reply settles it");
  await client.close();
});

test("a silent handshake is asked again", async () => {
  const device = new FakeZaopin();
  device.handshake = null;
  const client = clientFor(device);
  assert.equal((await client.readStatus()).name, "Zaopin mouse");
  device.handshake = [ZAOPIN_CID, 2, 0];
  assert.equal((await client.readStatus()).name, "Zaopin Z2");
  await client.close();
});

test("another maker's CID or an unknown MID stays unidentified", async () => {
  for (const handshake of [[0x3e, 4, 5], [ZAOPIN_CID, 9, 5]] as [number, number, number][]) {
    const device = new FakeZaopin();
    device.handshake = handshake;
    const client = clientFor(device);
    const status = await client.readStatus();
    assert.equal(status.name, "Zaopin mouse");
    assert.equal(client.maxDpi(), 26000);
    assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
    await client.close();
  }
});

test("a polling-rate write is read back in CompX's rate bytes", async () => {
  const client = clientFor(new FakeZaopin());
  await client.readStatus();
  assert.equal(await client.setPollingRate(8000), 8000);
  assert.equal((await client.readStatus()).pollingRateHz, 8000);
  await client.close();
});

test("only Zaopin's own ids are claimed, and Pulsar leaves them alone", () => {
  const device = (productId: number) =>
    ({ vendorId: ZAOPIN_VENDOR_ID, productId, productName: "", collections } as unknown as HIDDevice);
  for (const productId of ZAOPIN_PRODUCT_IDS) {
    assert.ok(ZaopinHidClient.isSupported(device(productId)));
    assert.equal(PulsarHidClient.isSupported(device(productId)), false);
    const client = createSupportedClient(device(productId));
    assert.ok(client instanceof ZaopinHidClient);
    assert.equal(deviceBrand(client), "Zaopin");
  }
  for (const productId of ZAOPIN_PRODUCT_IDS) {
    assert.equal(zaopinProduct(ZAOPIN_VENDOR_ID, productId)!.verified, productId !== 0xf527, "only the tested ids");
  }
  assert.equal(ZaopinHidClient.isSupported(device(0xf50f)), false, "a Lamzu Atlantis id");
  assert.equal(
    ZaopinHidClient.isSupported({ ...device(0xf524), collections: [] } as unknown as HIDDevice),
    false,
    "the config collection must carry report 8",
  );
});
