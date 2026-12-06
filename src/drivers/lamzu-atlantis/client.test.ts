import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  LAMZU_ATLANTIS_CLEAR_SETTINGS as CLEAR_SETTINGS,
  LAMZU_ATLANTIS_CID,
  LAMZU_ATLANTIS_COMMAND as COMMAND,
  LAMZU_ATLANTIS_FLASH as FLASH,
  LAMZU_ATLANTIS_USAGE,
  LAMZU_ATLANTIS_USAGE_PAGE,
  LAMZU_ATLANTIS_VENDOR_ID,
  LAMZU_ATLANTIS_WRITE_ACTIVE_PROFILE as WRITE_ACTIVE_PROFILE,
  lamzuAtlantisEncodeDpiStage,
  lamzuAtlantisEncodeDpiStage3955,
  lamzuAtlantisSealField,
} from "@openmouse/protocol/lamzu";
import { pulsarVgnEncodeDpi } from "@openmouse/protocol/pulsar";
import { TEEVOLUTION_KEY_CLASS as KEY, teevolutionEncodeKeyFunction } from "@openmouse/protocol/teevolution";
import { SCYROX_HANDSHAKE_KEY, SCYROX_V8S_20K_ADDRESS, scyroxDecodeHandshake } from "@openmouse/protocol/scyrox";
import { LamzuAtlantisHidClient } from "./hid.ts";
import { NoirM1NexHidClient } from "../noir/m1-nex-hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";

const REPORT_ID = 8;
const PACKET = 16;

/**
 * A mouse that keeps real flash state and answers report 8 the way the
 * hardware does, so a setter's write and its read-back go through the same
 * bytes the device would see. Replies are delivered asynchronously, which is
 * what makes the interleaving and lifecycle tests meaningful.
 */
class FakeAtlantis extends EventTarget {
  readonly vendorId = LAMZU_ATLANTIS_VENDOR_ID;
  readonly productId: number;
  productName = "LAMZU Atlantis Pro";
  readonly collections = [{
    usagePage: LAMZU_ATLANTIS_USAGE_PAGE,
    usage: LAMZU_ATLANTIS_USAGE,
    children: [],
    inputReports: [{ reportId: REPORT_ID }],
    outputReports: [{ reportId: REPORT_ID }],
    featureReports: [],
  }] as unknown as HIDCollectionInfo[];

  opened = false;
  flash: Uint8Array;
  profile = 0;
  /** ClearSetting requests received. */
  resets = 0;
  sent: Uint8Array[] = [];
  opens = 0;
  /** Set to drop replies, so a caller's timeout path can be exercised. */
  mute = false;
  /** A Scyrox MID to answer the 0x01 handshake with; null refuses it. */
  handshakeMid: number | null = null;
  /** The handshake's connection type: 2 wired 1K, 3 wired 8K, 5 wireless 8K. */
  handshakeType = 0x02;
  /** The handshake's CID: Scyrox 0x3e, Lamzu 0x0b. */
  handshakeCid = 0x3e;
  /** Leaves the handshake unanswered, as a mouse asleep behind its dongle does. */
  handshakeSilent = false;
  /** Flash addresses whose writes are acknowledged but never stored. */
  stuckAddresses = new Set<number>();
  /** Adds a leading byte to the input DataView, as a real event can. */
  offsetReplies = false;
  /** Replies queued while held, released by releaseReplies(). */
  private held: Array<() => void> = [];
  holdReplies = false;
  /** Resolves once the device has received a report. */
  reportSeen: Promise<void>;
  private announceReport!: () => void;

  releaseReplies(): void {
    this.holdReplies = false;
    const queued = this.held;
    this.held = [];
    for (const deliver of queued) deliver();
  }

  constructor(productId = 0xf50f, flashSize = 256) {
    super();
    this.reportSeen = new Promise<void>((resolve) => { this.announceReport = resolve; });
    this.productId = productId;
    this.flash = new Uint8Array(flashSize);
    this.writeField(FLASH.reportRate, [0x02]);
    this.writeField(FLASH.dpiStageCount, [2]);
    this.writeField(FLASH.currentDpi, [0]);
    this.writeField(FLASH.liftOffDistance, [1]);
    this.writeField(FLASH.debounceTime, [4]);
    this.writeField(FLASH.sleepTime, [6]);
    this.writeField(FLASH.motionSync, [1]);
    this.writeField(FLASH.angleSnapping, [0]);
    this.writeField(FLASH.rippleControl, [0]);
    this.writeField(FLASH.performanceState, [1]);
    this.writeField(FLASH.highPerformance, [0]);
    this.flash.set(pulsarVgnEncodeDpi(400), FLASH.dpiValues);
    this.flash.set(pulsarVgnEncodeDpi(1600), FLASH.dpiValues + 4);
    this.writeField(FLASH.dpiStageColors, [0xff, 0x00, 0x00]);
    this.writeField(FLASH.dpiStageColors + 4, [0x00, 0xff, 0x00]);
  }

  writeField(address: number, values: readonly number[]): void {
    this.flash.set(lamzuAtlantisSealField([...values]), address);
  }

  async open(): Promise<void> {
    this.opens += 1;
    this.opened = true;
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  async sendReport(reportId: number, data: BufferSource): Promise<void> {
    assert.equal(reportId, REPORT_ID, "the report id travels separately from the body");
    const body = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data as ArrayBuffer);
    assert.equal(body.length, PACKET, "the body excludes the report id");
    this.sent.push(Uint8Array.from(body));
    this.announceReport();
    if (this.mute) return;
    if (this.handshakeSilent && body[0] === 0x01) return;

    const reply = new Uint8Array(PACKET);
    reply.set(body.subarray(0, 5));
    const command = body[0]!;
    const address = (body[2]! << 8) | body[3]!;
    const length = body[4]!;
    if (command === COMMAND.readFlashData) {
      reply.set(this.flash.subarray(address, address + length), 5);
    } else if (command === COMMAND.writeFlashData) {
      if (!this.stuckAddresses.has(address)) this.flash.set(body.subarray(5, 5 + length), address);
    } else if (command === COMMAND.getCurrentConfig) {
      reply[4] = 1;
      reply[5] = this.profile;
    } else if (command === WRITE_ACTIVE_PROFILE) {
      if (body[5]! > 3) reply[1] = 1;
      else this.profile = body[5]!;
    } else if (command === COMMAND.batteryLevel) {
      reply[4] = 2;
      reply.set([95, 1, 0x10, 0x82], 5);
    } else if (command === COMMAND.readVersionId) {
      reply[4] = 2;
      reply.set([1, 0x24], 5);
    } else if (command === CLEAR_SETTINGS) {
      this.resets += 1;
    } else if (command === 0x01 && this.handshakeMid !== null) {
      // The wired V8's reply: four echoed key bytes, CID 0x3e, MID, type 2.
      reply[4] = 8;
      reply.set([0x84, 0xbf, 0x7a, 0xf2, this.handshakeCid, this.handshakeMid, this.handshakeType], 5);
    } else {
      reply[1] = 1;
    }
    let sum = REPORT_ID;
    for (let i = 0; i < PACKET - 1; i += 1) sum += reply[i]!;
    reply[PACKET - 1] = (0x55 - (sum & 0xff)) & 0xff;

    const deliver = () => {
      const buffer = this.offsetReplies
        ? new Uint8Array([0xaa, ...reply]).buffer.slice(0)
        : reply.buffer.slice(0);
      const view = this.offsetReplies
        ? new DataView(buffer, 1, PACKET)
        : new DataView(buffer, 0, PACKET);
      this.dispatchEvent(Object.assign(new Event("inputreport"), { reportId: REPORT_ID, data: view }));
    };
    if (this.holdReplies) this.held.push(deliver);
    else queueMicrotask(deliver);
  }
}

const clientFor = (device: FakeAtlantis) =>
  new LamzuAtlantisHidClient(device as unknown as HIDDevice);

test("M1-NEX uses its own identity, verified seven-stage limits, and no unsupported profile/LOD controls", async () => {
  const device = new FakeAtlantis(0xf500);
  const client = new NoirM1NexHidClient(device as unknown as HIDDevice);
  const status = await client.readStatus();

  assert.equal(client.displayName(), "M1-NEX");
  assert.equal(client.deviceBrand(), "Noir Gear");
  assert.equal(client.maxDpi(), 12000);
  assert.equal(client.getDpiOptions()[0], 400);
  assert.equal(client.getDpiOptions().at(-1), 12000);
  assert.equal(status.name, "M1-NEX");
  assert.equal(status.brand, "Noir Gear");
  assert.equal(status.ui?.dpiStageEditor?.maxStages, 7);
  assert.equal(status.activeProfile, null);
  assert.equal(status.profileCount, undefined);
  assert.equal(status.liftOffDistance, null);
  assert.equal(status.sleepTimeout, undefined);
  assert.equal(status.motionSync, undefined);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.rippleControl, false);
  assert.equal(status.performanceMode, undefined);
  await client.close();
});

test("a full status read comes back from real flash bytes", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.equal(status.brand, "Lamzu");
  assert.equal(status.name, "Lamzu Atlantis");
  assert.deepEqual(status.dpiStages, [400, 1600]);
  assert.deepEqual(status.dpiStageColors, ["#ff0000", "#00ff00"]);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.debounceMs, 4);
  assert.equal(status.sleepTimeout, 60);
  assert.equal(status.batteryPercent, 95);
  assert.equal(status.batteryVoltageMv, 4226);
  assert.equal(status.activeProfile, 1);
  assert.deepEqual(status.firmware, ["Mouse v1.24"]);
  await client.close();
});

/**
 * A fake loaded with the flash image a real Maya returned on its cable
 * (captures/lamzu-maya/wired-read.json): every 0x08 reply's payload, laid
 * back at the address it was read from.
 */
function fakeMaya(file = "wired-read.json"): FakeAtlantis {
  const capture = JSON.parse(readFileSync(
    new URL(`../../../captures/lamzu-maya/${file}`, import.meta.url), "utf8",
  )) as { device: { productId: string; product: string }; exchanges: Array<{ label: string; reply: string }> };
  const device = new FakeAtlantis(Number(capture.device.productId));
  device.productName = capture.device.product;
  for (const { label, reply } of capture.exchanges) {
    const at = /^flash read @(\d+)$/.exec(label);
    if (!at) continue;
    const bytes = reply.split(" ").map((byte) => parseInt(byte, 16));
    device.flash.set(bytes.slice(5, 15), Number(at[1]));
  }
  return device;
}

test("a Maya on its cable is named by its product string and reads its captured flash", async () => {
  const device = fakeMaya();
  const client = clientFor(device);
  const status = await client.readStatus();
  // Each value below is what Lamzu's configurator showed for the same mouse.
  assert.equal(status.name, "Lamzu Maya");
  assert.deepEqual(status.dpiStages, [1600]);
  assert.deepEqual(status.dpiStageColors, ["#00ff00"]);
  assert.equal(status.activeDpiStage, 0);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.debounceMs, 4);
  assert.equal(status.motionSync, true);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.rippleControl, false);
  assert.equal(status.sleepTimeout, 60);
  // The flash holds 0x20, the 4K receiver's 4,000 Hz; the cable runs 1,000.
  assert.equal(device.flash[FLASH.reportRate], 0x20);
  assert.equal(status.pollingRateHz, 1000);
  assert.ok(status.supportedPollingRates?.includes(status.pollingRateHz));
  await client.close();
});

test("a cable rate change on a Maya replaces the receiver's byte", async () => {
  const device = fakeMaya();
  const client = clientFor(device);
  await client.readStatus();
  assert.equal(await client.setPollingRate(500), 500);
  assert.equal(device.flash[FLASH.reportRate], 0x02);
  await client.close();
});

test("the same flash read through the Maya's 4K receiver decodes 0x20 as 4,000 Hz", async () => {
  const device = fakeMaya("receiver-4k-read.json");
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.equal(device.productId, 0xf510);
  assert.equal(device.flash[FLASH.reportRate], 0x20);
  assert.equal(status.pollingRateHz, 4000);
  assert.deepEqual(status.dpiStages, [1600]);
  await client.close();
});

test("behind its receiver, a Maya is named by the captured handshake's MID", async () => {
  const capture = JSON.parse(readFileSync(
    new URL("../../../captures/lamzu-maya/receiver-4k-handshake.json", import.meta.url), "utf8",
  )) as { exchanges: Array<{ request: string; reply: string }> };
  const [{ request, reply }] = capture.exchanges;
  const bytes = (text: string) => Uint8Array.from(text.split(" ").map((byte) => parseInt(byte, 16)));
  const identity = scyroxDecodeHandshake(bytes(reply).subarray(5, 15));
  assert.deepEqual(identity, { cid: LAMZU_ATLANTIS_CID, mid: 4, type: 1 });

  const device = fakeMaya("receiver-4k-read.json");
  device.handshakeCid = identity!.cid;
  device.handshakeMid = identity!.mid;
  device.handshakeType = identity!.type;
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.equal(status.name, "Lamzu Maya");
  assert.deepEqual(device.sent.find((sent) => sent[0] === 0x01), bytes(request), "the request the mouse answered");
  await client.close();
});

test("behind its receiver, a Thorn is named by MID 3", async () => {
  // Seen on hardware: OpenMouse named a Thorn on 3554:f510 "Lamzu Thorn"
  // (docs/lamzu-thorn-testing.md). No raw handshake capture was taken.
  const device = new FakeAtlantis(0xf510);
  device.handshakeCid = LAMZU_ATLANTIS_CID;
  device.handshakeMid = 3;
  const client = clientFor(device);
  assert.equal((await client.readStatus()).name, "Lamzu Thorn");
  await client.close();
});

test("a receiver keeps the family name when the handshake is refused, foreign or unknown", async () => {
  for (const [cid, mid] of [[null, null], [0x3e, 4], [LAMZU_ATLANTIS_CID, 0x7f]] as const) {
    const device = new FakeAtlantis(0xf510);
    if (cid !== null) device.handshakeCid = cid;
    device.handshakeMid = mid;
    const client = clientFor(device);
    assert.equal((await client.readStatus()).name, "Lamzu Atlantis", `cid ${cid} mid ${mid}`);
    await client.close();
  }
});

class QuickRetryClient extends LamzuAtlantisHidClient {
  protected override midRetryMs = 0;
}

test("a receiver whose mouse slept through the handshake is named by a later live read", async () => {
  const device = new FakeAtlantis(0xf510);
  device.handshakeSilent = true;
  const client = new QuickRetryClient(device as unknown as HIDDevice);
  assert.equal((await client.readStatus()).name, "Lamzu Atlantis");
  device.handshakeSilent = false;
  device.handshakeCid = LAMZU_ATLANTIS_CID;
  device.handshakeMid = 4;
  assert.equal((await client.readStatus(true)).name, "Lamzu Maya");
  await client.close();
});

test("a reopened receiver asks again, so a newly paired mouse is named", async () => {
  const device = new FakeAtlantis(0xf510);
  device.handshakeCid = LAMZU_ATLANTIS_CID;
  device.handshakeMid = 4;
  const client = clientFor(device);
  assert.equal((await client.readStatus()).name, "Lamzu Maya");
  await client.close();
  device.handshakeMid = 2;
  assert.equal((await client.readStatus()).name, "Lamzu Atlantis Mini");
  await client.close();
});

test("a cable is never sent the handshake", async () => {
  const device = fakeMaya();
  const client = clientFor(device);
  await client.readStatus();
  assert.equal(device.sent.some((sent) => sent[0] === 0x01), false);
  await client.close();
});

test("only the Maya's own cable string renames the shared-id family", async () => {
  for (const [productName, name] of [
    ["LAMZU MAYA", "Lamzu Maya"],
    ["LAMZU Atlantis Pro", "Lamzu Atlantis"],
    ["LAMZU MAYA X", "Lamzu Atlantis"],
    ["", "Lamzu Atlantis"],
  ] as const) {
    const device = new FakeAtlantis();
    device.productName = productName;
    assert.equal(clientFor(device).displayName(), name, productName);
  }
  const receiver = new FakeAtlantis(0xf510);
  receiver.productName = "LAMZU MAYA";
  assert.equal(clientFor(receiver).displayName(), "Lamzu Atlantis", "a receiver's string never names its mouse");
});

test("a reply whose DataView has a non-zero offset is still decoded", async () => {
  const device = new FakeAtlantis();
  device.offsetReplies = true;
  const client = clientFor(device);
  assert.equal((await client.readStatus()).pollingRateHz, 500);
  await client.close();
});

test("setters land in flash and read back through the device", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await client.readStatus();

  assert.equal(await client.setDebounceTime(9), 9);
  assert.equal(device.flash[FLASH.debounceTime], 9);
  assert.equal(await client.setSleepTimeout(30), 30);
  assert.equal(device.flash[FLASH.sleepTime], 3, "the byte counts ten-second units");
  assert.equal(await client.setPollingRate(1000), 1000);
  assert.equal(device.flash[FLASH.reportRate], 0x01, "the cable uses the wired encoding of 1000 Hz");
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.equal(await client.setAngleSnapping(true), true);
  assert.equal(device.flash[FLASH.angleSnapping], 1);
  assert.equal(await client.setDpiStageValue(1, 3200), 3200);
  assert.deepEqual((await client.readStatus()).dpiStages, [400, 3200]);
  await client.close();
});

test("the F510 receiver reads its captured 250 Hz field and offers the lower rates", async () => {
  const device = new FakeAtlantis(0xf510);
  // The F510 receiver (release 1.28) returned 04 51 at address 0 on hardware.
  device.writeField(FLASH.reportRate, [0x04]);
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.equal(status.pollingRateHz, 250);
  assert.ok(status.supportedPollingRates?.includes(status.pollingRateHz));
  await client.close();
});

test("the F510 receiver uses CompX rate bytes and refuses the 8K byte", async () => {
  const device = new FakeAtlantis(0xf510);
  const client = clientFor(device);
  await client.readStatus();
  for (const [rate, raw] of [[125, 0x08], [250, 0x04], [500, 0x02], [1000, 0x01], [2000, 0x10], [4000, 0x20]] as const) {
    assert.equal(await client.setPollingRate(rate), rate);
    assert.equal(device.flash[FLASH.reportRate], raw);
    assert.equal((await client.readStatus()).pollingRateHz, rate);
  }
  const sent = device.sent.length;
  await assert.rejects(client.setPollingRate(8000), /does not support 8000 Hz/);
  assert.equal(device.sent.length, sent);
  await client.close();
});

test("a 3955 sensor's stages are read and written at 6912, not the legacy fields", async () => {
  const device = new FakeAtlantis(0xf515, FLASH.sensor3955DpiValues + 6);
  device.writeField(FLASH.dpiStageCount, [1]);
  // The legacy field holds the 400 DPI factory default the V8S showed on
  // hardware; the 3955 record holds the vendor encoder's 1,600, the value the
  // configurator displayed for that mouse.
  device.flash.set(pulsarVgnEncodeDpi(400), FLASH.dpiValues);
  device.flash.set(lamzuAtlantisEncodeDpiStage3955(1600), FLASH.sensor3955DpiValues);

  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1600]);
  assert.equal(status.dpi, 1600);

  assert.equal(await client.setDpiStageValue(0, 50000), 50000);
  assert.deepEqual(
    [...device.flash.subarray(FLASH.sensor3955DpiValues, FLASH.sensor3955DpiValues + 6)],
    lamzuAtlantisEncodeDpiStage3955(50000),
  );
  assert.deepEqual(
    [...device.flash.subarray(FLASH.dpiValues, FLASH.dpiValues + 4)],
    [...pulsarVgnEncodeDpi(400)],
    "the legacy factory default is left alone",
  );
  await client.close();
});

test("a Scyrox on the V8's product ids is named by the handshake's MID", async () => {
  for (const [productId, mid, name] of [
    [0xf5f6, 0x01, "Scyrox V8"],
    [0xf5f6, 0x02, "Scyrox V6"],
    [0xf5f7, 0x0c, "Scyrox V6"],
    [0xf5f7, 0x0a, "Scyrox V8"],
  ] as const) {
    const device = new FakeAtlantis(productId);
    device.handshakeMid = mid;
    const client = new ScyroxHidClient(device as unknown as HIDDevice);
    assert.equal((await client.readStatus()).name, name);
    const handshake = device.sent.find((packet) => packet[0] === 0x01)!;
    assert.deepEqual(
      [...handshake.subarray(5, 13)],
      [...SCYROX_HANDSHAKE_KEY, 0, 0, 0, 0],
      "the fixed key bytes, then four zeros",
    );
    await client.close();
  }
});

/** A Scyrox client that retries an unanswered handshake without waiting. */
class EagerScyroxClient extends ScyroxHidClient {
  constructor(device: HIDDevice, retryMs = 0) {
    super(device);
    this.identifyRetryMs = retryMs;
  }
}

const handshakes = (device: FakeAtlantis) => device.sent.filter((packet) => packet[0] === 0x01).length;

test("a V6 asleep on the first read is still named once it wakes", async () => {
  const device = new FakeAtlantis(0xf5f7);
  device.handshakeMid = 0x02;
  device.handshakeSilent = true;
  const client = new EagerScyroxClient(device as unknown as HIDDevice);
  let status = await client.readStatus();
  assert.equal(status.name, "Scyrox V8", "the catalog name while the mouse is silent");
  assert.equal(status.supportedLiftOffDistances, undefined, "no 3950 extras before the mouse is named");

  device.handshakeSilent = false;
  status = await client.readStatus();
  assert.equal(status.name, "Scyrox V6", "asked again after waking");
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium", "High"], "the 3950 extras once named");
  const asked = handshakes(device);
  await client.readStatus();
  assert.equal(handshakes(device), asked, "a reply settles it for the connection");
  await client.close();
});

test("an unanswered handshake waits before asking again", async () => {
  const device = new FakeAtlantis(0xf5f7);
  device.handshakeSilent = true;
  const client = new EagerScyroxClient(device as unknown as HIDDevice, 60_000);
  await client.readStatus();
  const asked = handshakes(device);
  assert.ok(asked > 0);
  await client.readStatus();
  assert.equal(handshakes(device), asked, "no second timeout inside the retry interval");
  await client.close();
});

test("a refused handshake is asked again on a later read", async () => {
  const device = new FakeAtlantis(0xf5f6);
  const client = new EagerScyroxClient(device as unknown as HIDDevice);
  assert.equal((await client.readStatus()).name, "Scyrox V8");
  device.handshakeMid = 0x01;
  const status = await client.readStatus();
  assert.equal(status.name, "Scyrox V8");
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium", "High"], "V8 controls once named");
  await client.close();
});

test("the 3950 extras wait for the handshake to name a V8 or a V6", async () => {
  const unnamed = new FakeAtlantis(0xf5f7);
  const client = new ScyroxHidClient(unnamed as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.equal(status.supportedLiftOffDistances, undefined);
  assert.equal(client.getDebounceMaxMs(), 15);
  await assert.rejects(() => client.setLiftOffDistance("Low"));
  await assert.rejects(() => client.setAngleTuning(5), /angle tuning/);
  await assert.rejects(() => client.setDebounceTime(30), /between 0 and 15/);
  await assert.rejects(() => client.factoryReset());
  await client.close();

  for (const mid of [0x01, 0x02]) {
    const device = new FakeAtlantis(0xf5f7);
    device.handshakeMid = mid;
    const named = new ScyroxHidClient(device as unknown as HIDDevice);
    assert.deepEqual((await named.readStatus()).supportedLiftOffDistances, ["Low", "Medium", "High"]);
    assert.equal(named.getDebounceMaxMs(), 30);
    assert.equal(await named.setDebounceTime(30), 30);
    assert.equal(await named.setLiftOffDistance("High"), "High");
    await named.close();
  }
});

test("a wired Scyrox reporting the wired 8K type offers the 8K rates", async () => {
  for (const [type, rates] of [
    [0x02, [125, 250, 500, 1000]],
    [0x03, [125, 250, 500, 1000, 2000, 4000, 8000]],
  ] as const) {
    const device = new FakeAtlantis(0xf5f6);
    device.handshakeMid = 0x01;
    device.handshakeType = type;
    const client = new ScyroxHidClient(device as unknown as HIDDevice);
    await client.readStatus();
    assert.deepEqual(client.getSupportedPollingRates(), rates);
    await client.close();
  }
});

test("a Scyrox V8 maps the 3950's lift-off codes onto the three stops", async () => {
  for (const productId of [0xf5f6, 0xf5f7]) {
    const device = new FakeAtlantis(productId);
    device.handshakeMid = 0x01;
    device.writeField(FLASH.liftOffDistance, [3]); // 0.7 mm, as the V8 read
    const client = new ScyroxHidClient(device as unknown as HIDDevice);
    const status = await client.readStatus();
    assert.equal(status.liftOffDistance, "Low");
    assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium", "High"]);
    assert.equal(status.liftOffScale, undefined);

    for (const [stop, code] of [["High", 2], ["Medium", 1], ["Low", 3]] as const) {
      assert.equal(await client.setLiftOffDistance(stop), stop);
      assert.equal(device.flash[FLASH.liftOffDistance], code, `${stop} writes code ${code}`);
    }
    await client.close();
  }
});

test("a code outside the 3950 table reads as no stop and can be corrected", async () => {
  const device = new FakeAtlantis(0xf5f7);
  device.handshakeMid = 0x01;
  device.writeField(FLASH.liftOffDistance, [5]);
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  const status = await client.readStatus();
  // No stop is claimed for a code the table does not know, but the stops stay
  // on offer so choosing one writes a known code over it.
  assert.equal(status.liftOffDistance, null);
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium", "High"]);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.equal(device.flash[FLASH.liftOffDistance], 1);
  assert.equal((await client.readStatus()).liftOffDistance, "Medium");
  await client.close();
});

test("a refused handshake keeps the catalog's name", async () => {
  const device = new FakeAtlantis(0xf5f6);
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  assert.equal((await client.readStatus()).name, "Scyrox V8");
  await client.close();
});

test("a Scyrox V8 reads and writes its stages in the legacy fields, up to 30,000", async () => {
  const device = new FakeAtlantis(0xf5f7);
  // The constructor's two legacy stages, 400 and 1,600, as the V8 keeps them.
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [400, 1600]);
  assert.equal(status.pollingRateHz, 500, "0x02 is 500 Hz in CompX's own table");

  assert.equal(await client.setDpiStageValue(1, 30000), 30000);
  assert.deepEqual(
    [...device.flash.subarray(FLASH.dpiValues + 4, FLASH.dpiValues + 8)],
    lamzuAtlantisEncodeDpiStage(30000),
  );
  await assert.rejects(() => client.setDpiStageValue(1, 30050), /between 50 and 30000/);
  await client.close();
});

test("the 20K switch reads and writes flash 8, linked to performance mode", async () => {
  const device = new FakeAtlantis(0xf515, FLASH.sensor3955DpiValues + 6);
  device.writeField(FLASH.dpiStageCount, [1]);
  device.flash.set(lamzuAtlantisEncodeDpiStage3955(1600), FLASH.sensor3955DpiValues);
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  assert.equal((await client.readStatus()).turboMode, false, "off while the byte is zero");

  // 20K only runs under Competitive Mode, so turning it on turns that on too.
  device.writeField(FLASH.performanceState, [0]);
  assert.equal(await client.setTurboMode(true), true);
  assert.equal(device.flash[SCYROX_V8S_20K_ADDRESS], 1);
  let status = await client.readStatus(true);
  assert.equal(status.turboMode, true);
  assert.equal(status.performanceMode, true, "performance mode came on with 20K");

  // Turning 20K off leaves performance mode alone.
  assert.equal(await client.setTurboMode(false), false);
  status = await client.readStatus(true);
  assert.equal(status.turboMode, false);
  assert.equal(status.performanceMode, true);

  // Turning performance mode off takes 20K with it.
  assert.equal(await client.setTurboMode(true), true);
  assert.equal(await client.setPerformanceMode(false), false);
  assert.equal(device.flash[SCYROX_V8S_20K_ADDRESS], 0);
  status = await client.readStatus(true);
  assert.equal(status.turboMode, false, "20K went off with performance mode");
  assert.equal(status.performanceMode, false);

  // Both on in either order, as a staged flash might write them.
  assert.equal(await client.setPerformanceMode(true), true);
  assert.equal(await client.setTurboMode(true), true);
  status = await client.readStatus(true);
  assert.equal(status.turboMode, true);
  assert.equal(status.performanceMode, true);
  await client.close();
});

test("a linked 20K write that fails halfway puts the first switch back", async () => {
  const device = new FakeAtlantis(0xf515, FLASH.sensor3955DpiValues + 6);
  device.writeField(FLASH.dpiStageCount, [1]);
  device.flash.set(lamzuAtlantisEncodeDpiStage3955(1600), FLASH.sensor3955DpiValues);
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  await client.readStatus();

  // 20K on: performance mode goes on first, then 20K does not take.
  device.writeField(FLASH.performanceState, [0]);
  device.stuckAddresses.add(SCYROX_V8S_20K_ADDRESS);
  await assert.rejects(() => client.setTurboMode(true), /turbo mode off.*, so competition mode was put back/);
  assert.equal(device.flash[FLASH.performanceState], 0, "performance mode rolled back");
  device.stuckAddresses.clear();

  // Performance off: 20K goes off first, then performance mode does not take.
  device.writeField(FLASH.performanceState, [1]);
  device.writeField(SCYROX_V8S_20K_ADDRESS, [1]);
  device.stuckAddresses.add(FLASH.performanceState);
  await assert.rejects(() => client.setPerformanceMode(false), /competition mode on.*, so turbo mode was put back/);
  assert.equal(device.flash[SCYROX_V8S_20K_ADDRESS], 1, "the 20K setting is not lost");
  await client.close();
});

/** A non-Scyrox Atlantis product with a turbo byte, which does not opt into the link. */
class UnlinkedTurboClient extends LamzuAtlantisHidClient {
  protected override turboModeAddress(): number | null {
    return SCYROX_V8S_20K_ADDRESS;
  }
}

test("other Atlantis products keep turbo and performance mode separate", async () => {
  const device = new FakeAtlantis();
  const client = new UnlinkedTurboClient(device as unknown as HIDDevice);
  await client.readStatus();

  device.writeField(FLASH.performanceState, [0]);
  await assert.rejects(() => client.setTurboMode(true), /requires performance mode/);
  assert.equal(device.flash[FLASH.performanceState], 0, "performance mode was not turned on");
  assert.equal(device.flash[SCYROX_V8S_20K_ADDRESS], 0, "the refused write never reached the device");

  device.writeField(FLASH.performanceState, [1]);
  assert.equal(await client.setTurboMode(true), true);
  assert.equal(await client.setPerformanceMode(false), false);
  assert.equal(device.flash[SCYROX_V8S_20K_ADDRESS], 1, "turbo is left as it was");
  await client.close();
});

test("a mouse without the 20K byte does not expose turbo mode", async () => {
  const client = clientFor(new FakeAtlantis());
  assert.equal((await client.readStatus()).turboMode, undefined);
  await assert.rejects(() => client.setTurboMode(true), /does not expose a turbo/);
  await client.close();
});

/** A V8S on its cable, one stage at 1,600 DPI in the 3955 region. */
function fakeV8s(): FakeAtlantis {
  const device = new FakeAtlantis(0xf515, FLASH.sensor3955DpiValues + 6);
  device.writeField(FLASH.dpiStageCount, [1]);
  device.flash.set(lamzuAtlantisEncodeDpiStage3955(1600), FLASH.sensor3955DpiValues);
  return device;
}

test("a Scyrox sleep write lands in the performance timer too, a Lamzu one does not", async () => {
  const scyrox = fakeV8s();
  const client = new ScyroxHidClient(scyrox as unknown as HIDDevice);
  assert.equal(await client.setSleepTimeout(300), 300);
  assert.deepEqual([...scyrox.flash.subarray(FLASH.sleepTime, FLASH.sleepTime + 2)], lamzuAtlantisSealField([30]));
  assert.deepEqual(
    [...scyrox.flash.subarray(FLASH.performanceTime, FLASH.performanceTime + 2)],
    lamzuAtlantisSealField([30]),
    "the vendor's Scyrox sleep setter writes 173 and 183 alike",
  );
  await client.close();

  const lamzu = new FakeAtlantis();
  const lamzuClient = clientFor(lamzu);
  await lamzuClient.setSleepTimeout(300);
  assert.deepEqual([...lamzu.flash.subarray(FLASH.performanceTime, FLASH.performanceTime + 2)], [0, 0]);
  await lamzuClient.close();
});

test("the V8S lift-off byte reads and writes as a five-height scale", async () => {
  const device = fakeV8s();
  device.writeField(FLASH.liftOffDistance, [2]);
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.deepEqual(status.liftOffScale, {
    value: 2,
    min: 1,
    max: 5,
    millimetres: 0.9,
    minMillimetres: 0.7,
    maxMillimetres: 1.6,
    millimetresByCode: [0.7, 0.9, 1.2, 1.4, 1.6],
  });
  assert.equal(status.liftOffDistance, "Low", "0.9 mm is nearest the low stop");

  assert.equal(await client.setLiftOffScale(3), 3);
  assert.deepEqual([...device.flash.subarray(FLASH.liftOffDistance, FLASH.liftOffDistance + 2)], lamzuAtlantisSealField([3]));
  const after = await client.readStatus(true);
  assert.equal(after.liftOffScale?.millimetres, 1.2);
  assert.equal(after.liftOffDistance, "Medium");

  await assert.rejects(() => client.setLiftOffScale(0), /between 1 and 5/);
  await assert.rejects(() => client.setLiftOffScale(6), /between 1 and 5/);
  await assert.rejects(() => client.setLiftOffDistance("Low"), /configurable lift-off/);
  await client.close();
});

test("a Lamzu keeps its two lift-off stops and no scale", async () => {
  const client = clientFor(new FakeAtlantis());
  const status = await client.readStatus();
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.liftOffScale, undefined);
  await assert.rejects(() => client.setLiftOffScale(1), /does not expose a lift-off scale/);
  await client.close();
});

test("angle tuning needs both sealed fields, switches itself on, and stores signed degrees", async () => {
  const device = fakeV8s();
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  assert.equal((await client.readStatus()).angleTuning, undefined, "unsealed fields read as unsupported");
  await client.close();

  device.writeField(FLASH.angleTune, [0]);
  device.writeField(FLASH.angleTuneState, [0]);
  const reopened = new ScyroxHidClient(device as unknown as HIDDevice);
  assert.equal((await reopened.readStatus()).angleTuning, 0);

  assert.equal(await reopened.setAngleTuning(-12), -12);
  assert.deepEqual([...device.flash.subarray(FLASH.angleTune, FLASH.angleTune + 2)], lamzuAtlantisSealField([0xf4]));
  assert.deepEqual(
    [...device.flash.subarray(FLASH.angleTuneState, FLASH.angleTuneState + 2)],
    lamzuAtlantisSealField([1]),
    "the state byte is switched on before the first angle write",
  );
  assert.equal((await reopened.readStatus(true)).angleTuning, -12);

  await assert.rejects(() => reopened.setAngleTuning(31), /between -30 and 30/);
  await assert.rejects(() => reopened.setAngleTuning(1.5), /between -30 and 30/);
  await reopened.close();

  const lamzu = clientFor(new FakeAtlantis());
  assert.equal((await lamzu.readStatus()).angleTuning, undefined);
  await assert.rejects(() => lamzu.setAngleTuning(5), /does not expose angle tuning/);
  await lamzu.close();
});

test("a factory reset sends ClearSetting once and drops the cached settings", async () => {
  const device = fakeV8s();
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  await client.readStatus();
  const before = device.sent.length;
  await client.factoryReset();
  assert.equal(device.resets, 1);
  const request = device.sent.at(-1)!;
  assert.equal(request[0], CLEAR_SETTINGS);
  assert.deepEqual([...request.subarray(1, 5)], [0, 0, 0, 0], "no address and no payload");
  assert.equal(device.sent.length, before + 1);

  // With the cache gone, a live read is a full read again.
  device.writeField(FLASH.debounceTime, [7]);
  assert.equal((await client.readStatus(true)).debounceMs, 7);
  await client.close();

  const lamzu = clientFor(new FakeAtlantis());
  await assert.rejects(() => lamzu.factoryReset(), /does not expose a settings restore/);
  assert.equal(lamzu.device.opened, false, "a refused restore never opens the device");
  await lamzu.close();
});

test("a factory reset is not retried when the echo never comes", async () => {
  const device = fakeV8s();
  const client = new ScyroxHidClient(device as unknown as HIDDevice);
  await client.open();
  device.mute = true;
  await assert.rejects(() => client.factoryReset(), /got no answer/);
  assert.equal(device.sent.filter((report) => report[0] === CLEAR_SETTINGS).length, 1);
  await client.close();
});

test("an out-of-range stage index never reaches the device", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await client.readStatus();
  const before = Uint8Array.from(device.flash);
  const sent = device.sent.length;

  // -8 would scale to the DPI stages at address 12, and 13 to the button
  // actions at 96, with the colour reading back cleanly from either.
  await assert.rejects(() => client.setDpiStageColor(-8, "#010203"), /no DPI stage/);
  await assert.rejects(() => client.setDpiStageColor(13, "#010203"), /no DPI stage/);
  await assert.rejects(() => client.setDpiStageColor(0.5, "#010203"), /no DPI stage/);
  await assert.rejects(() => client.setDpiStageValue(99, 800), /no DPI stage/);
  await assert.rejects(() => client.setProfile(9), /profiles 1 to 4/);

  assert.deepEqual(device.flash, before, "no flash byte moved");
  assert.equal(device.sent.length, sent, "no report was sent");
  await client.close();
});

test("a setter that arrives mid-operation waits its turn", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await client.readStatus();

  // The second setter must start only once the first is genuinely in flight,
  // with its reply withheld. Starting both synchronously proves nothing: they
  // queue before the first has sent anything.
  device.holdReplies = true;
  const first = client.setDebounceTime(4);
  await device.reportSeen;
  const second = client.setDebounceTime(6);
  await Promise.resolve();
  device.releaseReplies();

  assert.equal(await first, 4, "the first setter verifies its own write, not the second's");
  assert.equal(await second, 6);
  assert.equal(device.flash[FLASH.debounceTime], 6);
  await client.close();
});

test("a read arriving mid-setter cannot steal the in-flight reply", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await client.readStatus();

  device.holdReplies = true;
  const write = client.setPollingRate(125);
  await device.reportSeen;
  const read = client.readStatus();
  await Promise.resolve();
  device.releaseReplies();

  assert.equal(await write, 125);
  assert.equal((await read).pollingRateHz, 125);
  await client.close();
});

test("both DPI axes stay consistent across a stage write and a stage switch", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  const initial = await client.readStatus();
  assert.equal(initial.dpi, 400);
  assert.equal(initial.dpiY, 400);

  // The encoder writes one value to both axes, so the cached Y has to follow.
  await client.setDpiStageValue(0, 800);
  const written = await client.readStatus(true);
  assert.equal(written.dpi, 800);
  assert.equal(written.dpiY, 800, "Y moved with X");

  await client.setActiveDpiStage(1);
  const switched = await client.readStatus(true);
  assert.equal(switched.dpi, 1600);
  assert.equal(switched.dpiY, 1600, "Y belongs to the newly selected stage");
  await client.close();
});

test("switching profiles drops the settings cached for the old one", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await client.readStatus();
  await client.setActiveDpiStage(1);

  // Profile 2 has different stages and sits on stage 0.
  await client.setProfile(2);
  device.writeField(FLASH.currentDpi, [0]);
  device.flash.set(pulsarVgnEncodeDpi(800), FLASH.dpiValues);

  // setDpi must not reuse the old profile's active stage (1).
  await client.setDpi(2400);
  assert.equal((await client.readStatus()).dpiStages?.[0], 2400);
  await client.close();
});

test("changing the stage count invalidates the cached list in both directions", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await client.readStatus();

  device.flash.set(pulsarVgnEncodeDpi(6400), FLASH.dpiValues + 8);
  device.writeField(FLASH.dpiStageColors + 8, [0x00, 0x00, 0xff]);
  assert.equal(await client.setDpiStageCount(3), 3);
  const grown = await client.readStatus(true);
  assert.deepEqual(grown.dpiStages, [400, 1600, 6400], "the new stage is loaded, not left missing");
  assert.deepEqual(grown.dpiStageColors, ["#ff0000", "#00ff00", "#0000ff"]);

  await client.setActiveDpiStage(2);
  assert.equal(await client.setDpiStageCount(1), 1);
  const shrunk = await client.readStatus(true);
  assert.deepEqual(shrunk.dpiStages, [400]);
  assert.equal(shrunk.activeDpiStage, 0, "the active stage cannot point past the list");
  await client.close();
});

test("closing settles a request already on the wire", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await client.readStatus();

  // Wait until the device has actually received a report, so close() lands on
  // an exchange waiting for a reply rather than on one that has not sent yet.
  device.mute = true;
  const started = Date.now();
  const pending = client.readStatus().then(() => "resolved", (error: Error) => error.message);
  await device.reportSeen;
  await client.close();

  const outcome = await pending;
  assert.match(String(outcome), /closed/, "cancelled, not left to time out");
  assert.ok(Date.now() - started < 600, "close did not wait for the response timeout");
  assert.equal(device.opened, false);
});

test("closing and reopening leaves the client usable", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await client.readStatus();

  // Overlapping these let the reopen memoize a resolved open while the close
  // was still about to remove the listener, wedging every later open.
  const closing = client.close();
  const reopening = client.open();
  await Promise.all([closing, reopening]);

  await client.open();
  assert.equal(device.opened, true, "the device is open again");
  assert.equal((await client.readStatus()).pollingRateHz, 500, "and still answers");
  await client.close();
});

test("open is not attempted twice by concurrent reads", async () => {
  const device = new FakeAtlantis();
  const client = clientFor(device);
  await Promise.all([client.readStatus(), client.readStatus()]);
  assert.equal(device.opens, 1, "a second open() would reject in Chrome");
  await client.close();
});

test("buttons read from the key table and remap one record at a time", async () => {
  const device = new FakeAtlantis();
  const defaults = [[KEY.mouse, 0x0100], [KEY.mouse, 0x0200], [KEY.mouse, 0x0400],
    [KEY.mouse, 0x0800], [KEY.mouse, 0x1000], [KEY.dpi, 0x0100]] as const;
  defaults.forEach(([cls, param], index) => {
    device.flash.set(teevolutionEncodeKeyFunction(cls, param), FLASH.buttonActions + index * 4);
  });
  const client = clientFor(device);
  const status = await client.readStatus();
  assert.deepEqual(status.buttonMappings, {
    Left: "Left Click", Right: "Right Click", Middle: "Middle Click",
    Back: "Backward", Forward: "Forward", DPI: "DPI Loop",
  });
  assert.ok(status.buttonOptions?.includes("DPI+"));

  const before = Uint8Array.from(device.flash);
  await client.setButtonMapping("Forward", "DPI+");
  const address = FLASH.buttonActions + 4 * 4;
  assert.deepEqual([...device.flash.subarray(address, address + 4)], [...teevolutionEncodeKeyFunction(KEY.dpi, 0x0200)]);
  device.flash.forEach((byte, index) => {
    if (index < address || index >= address + 4) assert.equal(byte, before[index], `byte ${index} untouched`);
  });
  assert.equal((await client.readStatus(true)).buttonMappings?.Forward, "DPI+");

  const writes = () => device.sent.filter((body) => body[0] === COMMAND.writeFlashData).length;
  const count = writes();
  await client.setButtonMapping("Forward", "DPI+");
  assert.equal(writes(), count, "an unchanged button is not rewritten");
  await assert.rejects(() => client.setButtonMapping("Left", "Right Click"), /Left Click/);
  await client.close();
});
