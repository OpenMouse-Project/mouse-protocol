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
import {
  NINJUTSO_SORA_4K_CID,
  NINJUTSO_SORA_4K_MID,
  NINJUTSO_SORA_4K_PRODUCTS,
  NINJUTSO_SORA_4K_PRODUCT_IDS,
  NINJUTSO_SORA_4K_VENDOR_ID,
  NINJUTSO_SORA_4K_WIRED_PID,
  NINJUTSO_SORA_4K_WIRELESS_PID,
  ninjutsoSora4kProduct,
} from "@openmouse/protocol/ninjutso";
import { scyroxDecodeHandshake } from "@openmouse/protocol/scyrox";
import { NinjutsoSora4kHidClient } from "./sora-4k-hid.ts";
import { NinjutsoHidClient } from "./hid.ts";
import { PulsarHidClient } from "../pulsar/pulsar-hid.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";

const REPORT_ID = 8;
const PACKET = 16;

const hex = (text: string) => Uint8Array.from(text.trim().split(/\s+/), (byte) => Number.parseInt(byte, 16));

/** Hardware-captured replies from a Ninjutso Sora 4K (firmware v1.20), report id first. */
const SORA_4K_WIRELESS_REPLIES = new Map<number, Uint8Array>([
  [0x01, hex("08 01 00 00 00 08 ad ee fa 53 11 01 01 00 00 00 49")],
  [0x04, hex("08 04 00 00 00 02 19 00 0e 24 00 00 00 00 00 00 fc")],
  [0x0e, hex("08 0e 00 00 00 01 00 00 00 00 00 00 00 00 00 00 3e")],
  [0x12, hex("08 12 00 00 00 02 01 20 00 00 00 00 00 00 00 00 18")],
]);

const SORA_4K_WIRED_REPLIES = new Map<number, Uint8Array>([
  [0x01, hex("08 01 00 00 00 08 ad ee fa 53 11 01 02 00 00 00 48")],
  [0x04, hex("08 04 00 00 00 02 23 01 0e 9d 00 00 00 00 00 00 78")],
  [0x0e, hex("08 0e 00 00 00 01 00 00 00 00 00 00 00 00 00 00 3e")],
  [0x12, hex("08 12 00 00 00 02 01 20 00 00 00 00 00 00 00 00 18")],
]);

/** Full 230-byte flash dump captured identically over both wired (0xf51a) and 4K dongle (0xf51b). */
const SORA_4K_FLASH_CHUNKS: readonly [number, string][] = [
  [0x00, "20 35 04 51 03 52 00 55 00 55"],
  [0x0a, "01 54 07 07 00 47 0f 0f 00 37"],
  [0x14, "1f 1f 00 17 3f 3f 00 d7 3f 3f"],
  [0x1e, "00 d7 3f 3f 00 d7 3f 3f 00 d7"],
  [0x28, "3f 3f 00 d7 ff 00 00 56 ff 00"],
  [0x32, "ff 57 00 00 ff 56 00 ff 00 56"],
  [0x3c, "00 ff 00 56 00 ff 00 56 00 ff"],
  [0x46, "00 56 00 ff 00 56 02 53 80 d5"],
  [0x50, "03 52 00 55 ff 00 ff 57 00 55"],
  [0x5a, "80 d5 03 52 00 55 01 01 00 53"],
  [0x64, "01 02 00 52 01 04 00 50 01 08"],
  [0x6e, "00 4c 01 10 00 44 02 01 00 52"],
  [0x78, "02 02 00 51 02 03 00 50 07 00"],
  [0x82, "00 4e 08 04 00 49 04 0a 03 44"],
  [0x8c, "00 00 00 55 00 00 00 55 00 00"],
  [0x96, "00 55 00 00 00 55 00 00 00 55"],
  [0xa0, "01 ff 00 ff 07 09 46 00 55 04"],
  [0xaa, "51 01 54 06 4f 00 55 00 55 00"],
  [0xb4, "55 01 54 03 52 00 55 0a 4b ff"],
  [0xbe, "ff ff ff ff ff ff ff ff ff ff"],
  [0xc8, "ff ff ff ff ff ff ff ff ff ff"],
  [0xd2, "ff ff ff ff ff ff ff ff ff ff"],
  [0xdc, "ff ff ff ff ff ff ff ff ff ff"],
];

function capturedFlash(): Uint8Array {
  const flash = new Uint8Array(256).fill(0xff);
  for (const [address, bytes] of SORA_4K_FLASH_CHUNKS) {
    flash.set(hex(bytes), address);
  }
  return flash;
}

const SORA_4K_COLLECTIONS = [{
  usagePage: LAMZU_ATLANTIS_USAGE_PAGE,
  usage: LAMZU_ATLANTIS_USAGE,
  children: [],
  inputReports: [{ reportId: REPORT_ID }],
  outputReports: [{ reportId: REPORT_ID }],
  featureReports: [],
}] as unknown as HIDCollectionInfo[];

class FakeSora4k extends EventTarget {
  readonly vendorId = NINJUTSO_SORA_4K_VENDOR_ID;
  readonly productName = "Ninjutso Sora 4K";
  readonly collections = SORA_4K_COLLECTIONS;
  opened = false;
  flash = capturedFlash();
  sent: Uint8Array[] = [];
  canned: Map<number, Uint8Array>;
  handshake: [number, number, number] | null = null;
  silentHandshake = false;
  dropReadAt: number | null = null;

  constructor(readonly productId: number = NINJUTSO_SORA_4K_WIRELESS_PID) {
    super();
    this.canned = new Map(
      productId === NINJUTSO_SORA_4K_WIRED_PID ? SORA_4K_WIRED_REPLIES : SORA_4K_WIRELESS_REPLIES,
    );
  }

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  async sendReport(_reportId: number, data: BufferSource): Promise<void> {
    const body = Uint8Array.from(new Uint8Array(ArrayBuffer.isView(data) ? data.buffer : data));
    this.sent.push(body);
    const command = body[0]!;
    if (command === 0x01 && this.silentHandshake) return;
    if (command === 0x01 && this.handshake !== null) {
      const reply = new Uint8Array(PACKET);
      reply.set([0x01, 0x00, 0x00, 0x00, 0x08, 0xad, 0xee, 0xfa, 0x53, ...this.handshake]);
      this.emitReply(reply);
      return;
    }
    if (command === 0x0f || command === 0x09) {
      if (command === 0x0f) {
        const profile = this.canned.get(0x0e)!.slice();
        profile[6] = body[5]!;
        this.canned.set(0x0e, profile);
      }
      this.emitReply(body.slice());
      return;
    }
    const canned = this.canned.get(command);
    if (canned) {
      this.emitReply(canned.slice(1));
      return;
    }
    const reply = new Uint8Array(PACKET);
    reply.set(body.subarray(0, 5));
    const address = (body[2]! << 8) | body[3]!;
    const length = body[4]!;
    if (command === COMMAND.readFlashData) {
      if (address === this.dropReadAt && length === 2) return;
      reply.set(this.flash.subarray(address, address + length), 5);
    } else if (command === COMMAND.writeFlashData) {
      this.flash.set(body.subarray(5, 5 + length), address);
    } else {
      reply[1] = 1;
    }
    this.emitReply(reply);
  }

  private emitReply(reply: Uint8Array): void {
    let sum = REPORT_ID;
    for (let i = 0; i < PACKET - 1; i += 1) sum += reply[i]!;
    reply[PACKET - 1] = (0x55 - (sum & 0xff)) & 0xff;
    queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("inputreport"), {
      reportId: REPORT_ID,
      data: new DataView(reply.buffer),
    })));
  }
}

test("captured Sora 4K handshake packets carry valid checksums and decode CID/MID/type", () => {
  const wireless = lamzuAtlantisDecodeReply(SORA_4K_WIRELESS_REPLIES.get(0x01)!.subarray(1));
  const wired = lamzuAtlantisDecodeReply(SORA_4K_WIRED_REPLIES.get(0x01)!.subarray(1));
  assert.ok(wireless);
  assert.ok(wired);
  assert.deepEqual(scyroxDecodeHandshake(wireless.payload), {
    cid: NINJUTSO_SORA_4K_CID,
    mid: NINJUTSO_SORA_4K_MID,
    type: 1,
  });
  assert.deepEqual(scyroxDecodeHandshake(wired.payload), {
    cid: NINJUTSO_SORA_4K_CID,
    mid: NINJUTSO_SORA_4K_MID,
    type: 2,
  });

  const request = lamzuAtlantisEncodeRequest({ command: 0x01, payload: [0x4f, 0x4d, 0x53, 0x01, 0, 0, 0, 0] });
  assert.equal(request[PACKET - 1], 0x54);
});

test("Sora 4K catalog and registry routing stay disjoint from Pulsar and NinjaForce Ninjutso", () => {
  assert.equal(NINJUTSO_SORA_4K_CID, 0x11);
  assert.equal(NINJUTSO_SORA_4K_MID, 0x01);
  assert.deepEqual([...NINJUTSO_SORA_4K_PRODUCT_IDS], [NINJUTSO_SORA_4K_WIRED_PID, NINJUTSO_SORA_4K_WIRELESS_PID]);
  assert.equal(ninjutsoSora4kProduct(0x1915, NINJUTSO_SORA_4K_WIRED_PID), undefined);
  assert.equal(ninjutsoSora4kProduct(NINJUTSO_SORA_4K_VENDOR_ID, 0xf50f), undefined);

  for (const productId of NINJUTSO_SORA_4K_PRODUCTS.keys()) {
    const dev = new FakeSora4k(productId) as unknown as HIDDevice;
    assert.equal(NinjutsoSora4kHidClient.isSupported(dev), true);
    assert.equal(PulsarHidClient.isSupported(dev), false);
    assert.equal(NinjutsoHidClient.isSupported(dev), false);

    const client = createSupportedClient(dev);
    assert.ok(client instanceof NinjutsoSora4kHidClient);
    assert.equal(deviceBrand(client), "Ninjutso");

    const wrongPage = {
      vendorId: NINJUTSO_SORA_4K_VENDOR_ID,
      productId,
      collections: [{ usagePage: 0xff00, usage: 1, children: [], inputReports: [], outputReports: [], featureReports: [] }],
    } as unknown as HIDDevice;
    assert.equal(NinjutsoSora4kHidClient.isSupported(wrongPage), false);
  }
});

test("wireless 4K dongle capture decodes full Sora 4K status accurately", async () => {
  const device = new FakeSora4k(NINJUTSO_SORA_4K_WIRELESS_PID);
  const client = new NinjutsoSora4kHidClient(device as unknown as HIDDevice);

  const status = await client.readStatus();
  assert.equal(status.brand, "Ninjutso");
  assert.equal(status.name, "Ninjutso Sora 4K");
  assert.equal(status.ui?.family, "lamzu-atlantis");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "2.4 GHz receiver");
  assert.deepEqual(status.firmware, ["Mouse v1.20"]);
  assert.equal(status.batteryPercent, 25);
  assert.equal(status.batteryVoltageMv, 3620);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.activeProfile, 1);
  assert.equal(status.profileCount, 2);
  assert.equal(status.pollingRateHz, 4000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000, 2000, 4000]);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200]);
  assert.equal(status.activeDpiStage, 3);
  assert.equal(status.dpi, 3200);
  assert.deepEqual(status.dpiStageColors, ["#ff0000", "#ff00ff", "#0000ff", "#00ff00"]);
  assert.equal(status.liftOffDistance, "Low");
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium"]);
  assert.equal(status.debounceMs, 4);
  assert.equal(status.motionSync, true);
  assert.equal(status.sleepTimeout, 60);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.rippleControl, false);
  assert.equal(status.performanceMode, true);
  assert.equal(status.hyperMode, false);
  assert.equal(status.angleTuning, 0);
  assert.deepEqual(status.buttonMappings, {
    Left: "Left Click",
    Right: "Right Click",
    Middle: "Middle Click",
    Back: "Backward",
    Forward: "Forward",
    DPI: "DPI Loop",
  });

  // Handshake runs once per open session.
  const handshakesBefore = device.sent.filter((pkt) => pkt[0] === 0x01).length;
  assert.equal(handshakesBefore, 1);
  await client.readStatus(true);
  assert.equal(device.sent.filter((pkt) => pkt[0] === 0x01).length, 1);

  await client.close();
});

test("wired capture clamps 4K stored flash polling rate to 1000 Hz and reports charging", async () => {
  const device = new FakeSora4k(NINJUTSO_SORA_4K_WIRED_PID);
  const client = new NinjutsoSora4kHidClient(device as unknown as HIDDevice);

  const status = await client.readStatus();
  assert.equal(status.brand, "Ninjutso");
  assert.equal(status.name, "Ninjutso Sora 4K");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.connectionDetail, "Wired USB");
  assert.equal(status.batteryPercent, 35);
  assert.equal(status.batteryVoltageMv, 3741);
  assert.equal(status.batteryState, "Charging");
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200]);

  await assert.rejects(() => client.setPollingRate(4000), /does not support 4000 Hz/);
  await assert.rejects(() => client.setPollingRate(2000), /does not support 2000 Hz/);
  assert.equal(await client.setPollingRate(500), 500);
  assert.deepEqual(device.flash.subarray(FLASH.reportRate, FLASH.reportRate + 2), Uint8Array.from(lamzuAtlantisSealField([0x02])));

  await client.close();
});

test("wireless writes encode CompX fields, verify read-back, and reject unsupported options", async () => {
  const device = new FakeSora4k(NINJUTSO_SORA_4K_WIRELESS_PID);
  const client = new NinjutsoSora4kHidClient(device as unknown as HIDDevice);
  await client.readStatus();

  // Polling rate: 1000 -> 2000 -> 4000 Hz using CompX pulsar table.
  assert.equal(await client.setPollingRate(1000), 1000);
  assert.equal(device.flash[FLASH.reportRate], 0x01);
  assert.equal(await client.setPollingRate(2000), 2000);
  assert.equal(device.flash[FLASH.reportRate], 0x10);
  assert.equal(await client.setPollingRate(4000), 4000);
  assert.equal(device.flash[FLASH.reportRate], 0x20);
  await assert.rejects(() => client.setPollingRate(8000), /does not support 8000 Hz/);

  // DPI stage edit (including PAW3395 boundaries) and active stage switch.
  assert.equal(await client.setDpiStageValue(1, 50), 50);
  assert.equal(await client.setDpiStageValue(1, 26000), 26000);
  assert.equal(await client.setDpiStageValue(1, 1200), 1200);
  await assert.rejects(() => client.setDpiStageValue(1, 26050));
  await assert.rejects(() => client.setDpiStageValue(1, 25));
  assert.equal(await client.setActiveDpiStage(1), 1);
  assert.equal(device.flash[FLASH.currentDpi], 1);

  // Debounce, LOD, Motion Sync, Angle Snapping, Ripple, Sleep, Performance mode.
  assert.equal(await client.setDebounceTime(8), 8);
  assert.equal(device.flash[FLASH.debounceTime], 8);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.equal(device.flash[FLASH.liftOffDistance], 2);
  await assert.rejects(() => client.setLiftOffDistance("High"), /does not support/);
  assert.equal(await client.setMotionSync(false), false);
  assert.equal(device.flash[FLASH.motionSync], 0);
  assert.equal(await client.setAngleSnapping(true), true);
  assert.equal(device.flash[FLASH.angleSnapping], 1);
  assert.equal(await client.setRippleControl(true), true);
  assert.equal(device.flash[FLASH.rippleControl], 1);
  assert.equal(await client.setSleepTimeout(300), 300);
  assert.equal(device.flash[FLASH.sleepTime], 30);
  assert.equal(await client.setPerformanceMode(false), false);
  assert.equal(device.flash[FLASH.performanceState], 0);

  await client.close();
});

for (const pid of NINJUTSO_SORA_4K_PRODUCT_IDS) {
  test(`Sora 4K ${pid.toString(16)} refreshes live status after a lost verification reply`, async () => {
    const device = new FakeSora4k(pid);
    const client = new NinjutsoSora4kHidClient(device as unknown as HIDDevice);
    await client.readStatus();
    await client.setAngleTuning(0);

    device.dropReadAt = FLASH.angleTune;
    await assert.rejects(() => client.setAngleTuning(5), /no answer/);
    device.dropReadAt = null;
    assert.equal((await client.readStatus(true)).angleTuning, 5);

    device.dropReadAt = FLASH.highPerformance;
    await assert.rejects(() => client.setHyperMode(true), /no answer/);
    device.dropReadAt = null;
    assert.equal((await client.readStatus(true)).hyperMode, true);
    await client.close();
  });

  test(`Sora 4K ${pid.toString(16)} switches profiles, toggles hyper mode, tunes angles and resets once`, async () => {
    const device = new FakeSora4k(pid);
    const client = new NinjutsoSora4kHidClient(device as unknown as HIDDevice);
    const status = await client.readStatus();
    assert.deepEqual(status.ui?.angleTuningRange, { min: -5, max: 5 });
    assert.equal(await client.setProfile(2), 2);
    assert.equal((await client.readStatus()).activeProfile, 2);
    assert.equal(await client.setProfile(1), 1);
    await assert.rejects(() => client.setProfile(3), /profiles 1 to 2/);
    assert.deepEqual(device.sent.filter(p => p[0] === 0x0f).map(p => p[5]), [1, 0]);

    await assert.rejects(() => client.setAngleTuning(6), /between -5 and 5/);
    assert.deepEqual(device.flash, capturedFlash());
    for (const angle of [-5, 5, 0]) {
      assert.equal(await client.setAngleTuning(angle), angle);
      assert.equal((await client.readStatus()).angleTuning, angle);
    }
    assert.deepEqual([...device.flash.slice(FLASH.angleTuneState, FLASH.angleTuneState + 2)], lamzuAtlantisSealField([1]));
    for (const enabled of [true, false]) {
      assert.equal(await client.setHyperMode(enabled), enabled);
      assert.equal((await client.readStatus()).hyperMode, enabled);
    }
    await client.factoryReset();
    assert.equal(device.sent.filter(p => p[0] === 0x09).length, 1);
    await client.close();
  });
}

test("Sora 4K can retry an angle write interrupted after the initial sealed zero", async () => {
  const device = new FakeSora4k();
  device.flash.set(lamzuAtlantisSealField([0]), FLASH.angleTune);
  const client = new NinjutsoSora4kHidClient(device as unknown as HIDDevice);
  assert.equal((await client.readStatus()).angleTuning, 0);
  assert.equal(device.sent.some(p => p[0] === COMMAND.writeFlashData), false);
  assert.equal(await client.setAngleTuning(-5), -5);
  assert.equal((await client.readStatus()).angleTuning, -5);
  await client.close();
});

test("Sora 4K refuses to initialize an unsealed angle with an erased enable field", async () => {
  const device = new FakeSora4k();
  device.flash[FLASH.angleTune] = 0;
  const client = new NinjutsoSora4kHidClient(device as unknown as HIDDevice);
  assert.equal((await client.readStatus()).angleTuning, undefined);
  await assert.rejects(() => client.setAngleTuning(1), /corrupt/);
  assert.equal(device.sent.some(p => p[0] === COMMAND.writeFlashData), false);
  await client.close();
});

test("handshake rejects silent, asleep, or mismatched CID/MID, blocks writes, and re-verifies after close", async () => {
  const device = new FakeSora4k(NINJUTSO_SORA_4K_WIRELESS_PID);
  const client = new NinjutsoSora4kHidClient(device as unknown as HIDDevice);

  // Silent mouse (no reply to 0x01): times out without caching identity, then recovers.
  device.silentHandshake = true;
  await assert.rejects(() => client.readStatus(), /no answer/);
  assert.equal(device.sent.filter((pkt) => pkt[0] === COMMAND.writeFlashData).length, 0);

  // Asleep/unpaired receiver returning CID 0 / MID 0.
  device.silentHandshake = false;
  device.handshake = [0, 0, 0];
  await assert.rejects(() => client.readStatus(), /asleep or out of range/);

  // Mismatched CID/MID must refuse flash writes before any 0x07 packet is sent.
  device.handshake = [0x3e, 0x05, 0x01];
  await assert.rejects(() => client.readStatus(), /not a Ninjutso Sora 4K/);
  await assert.rejects(() => client.setPollingRate(1000), /not a Ninjutso Sora 4K/);
  await assert.rejects(() => client.setDpiStageValue(0, 800), /not a Ninjutso Sora 4K/);
  assert.equal(device.sent.filter((pkt) => pkt[0] === COMMAND.writeFlashData).length, 0);

  // Recovers once the Sora 4K responds.
  device.handshake = [NINJUTSO_SORA_4K_CID, NINJUTSO_SORA_4K_MID, 1];
  const status = await client.readStatus();
  assert.equal(status.name, "Ninjutso Sora 4K");

  await client.close();
  device.handshake = [0x3e, 0x05, 0x01];
  await assert.rejects(() => client.readStatus(), /not a Ninjutso Sora 4K/);
});
