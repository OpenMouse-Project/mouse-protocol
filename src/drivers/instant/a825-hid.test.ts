import assert from "node:assert/strict";
import test from "node:test";

import {
  INSTANT_REPORT_ID,
  INSTANT_USAGE,
  INSTANT_USAGE_PAGE,
  INSTANT_VENDOR_ID,
} from "@openmouse/protocol/instant";
import { InstantA825HidClient } from "./a825-hid.ts";

function report(reportId: number): HIDReportInfo {
  return { reportId, items: [] } as unknown as HIDReportInfo;
}

function controlCollection(): HIDCollectionInfo {
  return {
    usagePage: INSTANT_USAGE_PAGE,
    usage: INSTANT_USAGE,
    type: 1,
    children: [],
    featureReports: [report(INSTANT_REPORT_ID)],
    inputReports: [],
    outputReports: [],
  } as unknown as HIDCollectionInfo;
}

const STATUS = Uint8Array.of(
  0x07, 0x00, 0x54, 0x09, 0x27, 0x00, 0x03, 0xcb, 0x11, 0x02, 0x00, 0x26,
  0x06, 0x00, 0x00, 0x10, 0x24, 0x5a, 0xa5, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
);

function fakeDevice(options: {
  rate?: number;
  productId?: number;
  numberedReply?: boolean;
  memOverrides?: Record<number, number>;
} = {}) {
  const mem = new Uint8Array(0x100).fill(0xff);
  mem.set([
    0x5a, 0x03, 0xa5, 0x40, 0x14, 0xfa, 0x30, 0x00,
    0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x20, 0x00,
    0x00, 0x00, 0x00, 0x30, 0x08, 0x68, 0xaf, 0x28,
    0x1a, 0x05, 0x06, 0x00, 0xa3, 0xff, 0x00, 0x00,
    0x05, 0x0f, 0xd0, 0xe0, 0x5f, 0x0f, 0x00, 0xf2,
    0x4f, 0xfd, 0x10, 0xdf, 0x00, 0xff, 0xff, 0xff,
    0x10, 0x10, 0xff, 0x3f, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x0b, 0x00, 0x00, 0x00, 0x00, 0x00,
  ], 0);
  mem[0x3a] = options.rate ?? 0x0b;
  if (options.memOverrides) {
    for (const [addr, val] of Object.entries(options.memOverrides)) {
      mem[Number(addr)] = val;
    }
  }
  let readAddr: number | null = null;
  const sent: Uint8Array[] = [];
  let pendingWrite: { address: number; data: number[] } | null = null;
  let writeFinished = false;

  const device = {
    vendorId: INSTANT_VENDOR_ID,
    productId: options.productId ?? 0x1440,
    productName: "USB GAMING MOUSE",
    opened: false,
    collections: [controlCollection()],
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendFeatureReport(_reportId: number, data: BufferSource) {
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data as ArrayBuffer);
      const frame = Uint8Array.of(INSTANT_REPORT_ID, ...view);
      sent.push(frame);
      const address = frame[4]! | (frame[5]! << 8);
      if (frame[1] === 0x18 && frame[2] === 0x03) {
        if (frame[3] === 0) {
          pendingWrite = { address, data: [frame[6]!] };
        } else if (pendingWrite?.address === address) {
          pendingWrite.data[frame[3]!] = frame[6]!;
        }
      }
      if (frame[1] === 0x18 && frame[2] === 0x05) {
        readAddr = address + frame[3]!;
      }
      if (frame[1] === 0x18 && frame[2] === 0x09) {
        writeFinished = true;
      }
      if (frame[1] === 0x18 && frame[2] === 0x00 && writeFinished) {
        if (pendingWrite) {
          for (let i = 0; i < pendingWrite.data.length; i += 1) {
            mem[pendingWrite.address + i] = pendingWrite.data[i]!;
          }
        }
        pendingWrite = null;
        writeFinished = false;
      }
    },
    async receiveFeatureReport(_reportId: number) {
      if (readAddr !== null) {
        const value = mem[readAddr] ?? 0;
        readAddr = null;
        const body = options.numberedReply === false
          ? Uint8Array.of(value, 0, 0, 0, 0, 0, 0)
          : Uint8Array.of(INSTANT_REPORT_ID, value, 0, 0, 0, 0, 0, 0);
        return new DataView(body.buffer);
      }
      return new DataView(STATUS.slice().buffer);
    },
  } as unknown as HIDDevice;

  return { device, sent, mem, get rate() { return mem[0x3a]!; } };
}

test("A825 identifies the Sades Kaze control collection", () => {
  const { device } = fakeDevice();
  assert.equal(InstantA825HidClient.isSupported(device), true);
  assert.equal(
    InstantA825HidClient.isSupported({ ...device, productId: 0x1234 } as HIDDevice),
    false,
  );
  assert.equal(InstantA825HidClient.isSupported({ ...device, vendorId: 0x1234 } as HIDDevice), false);
});

test("readStatus decodes firmware, DPI stages, and polling rate", async () => {
  const { device } = fakeDevice({ rate: 0x0b });
  const client = new InstantA825HidClient(device);
  const status = await client.readStatus();
  assert.equal(status.brand, "Sades");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.supportedPollingRates?.join(","), "125,250,500,1000");
  assert.equal(status.activeProfile, 1);
  assert.equal(status.profileCount, 4);
  assert.equal(status.dpi, 2000);
  assert.deepEqual(status.dpiStages, [1200, 1600, 2000]);
  assert.deepEqual(status.dpiStageColors, ["#00aaff", "#00ff00", "#ddff00"]);
  assert.equal(status.lighting?.mode, "Static DPI");
  assert.equal(status.lighting?.brightness, 100);
  assert.equal(status.activeDpiStage, 2);
  assert.deepEqual(status.firmware, ["Build 0x0954"]);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.family, "sades-a825");
  assert.equal(status.ui?.valuesVerified, true);
  assert.equal(status.ui?.pollingReadOnly, false);
  assert.deepEqual(client.getDpiOptions().slice(0, 3), [200, 400, 600]);
  assert.deepEqual(client.getPollingRateOptions(), [125, 250, 500, 1000]);
});

test("setPollingRate, setDpiStageValue, setDpi, setActiveDpiStage, and setDpiStageCount write and verify", async () => {
  const fake = fakeDevice();
  const client = new InstantA825HidClient(fake.device);

  assert.equal(await client.setPollingRate(250), 250);
  assert.equal(fake.mem[0x1e], 0x03);
  await assert.rejects(() => client.setPollingRate(2000), RangeError);

  assert.equal(await client.setDpiStageValue(0, 800), 800);
  assert.equal(await client.setActiveDpiStage(2), 2);
  assert.equal(await client.setDpi(3200), 3200);
  assert.equal(await client.setDpiStageCount(2), 2);
  assert.equal(fake.mem[0x19], 0x03);
  // Active stage 2 >= count 2 clamps to count - 1 (1).
  assert.equal(fake.mem[0x18] & 0x07, 1);

  const updated = await client.readStatus();
  assert.equal(updated.pollingRateHz, 250);
  assert.deepEqual(updated.dpiStages, [800, 1600]);
  assert.equal(updated.activeDpiStage, 1);
  assert.equal(updated.dpi, 1600);

  await client.setDpiStageColor(0, "#ff0000");
  await client.setProfile(3);
  await client.setLighting({
    ...(updated.lighting!),
    mode: "Neon",
    speed: 4,
    brightness: 75,
  });
  const after = await client.readStatus();
  assert.equal(after.dpiStageColors?.[0], "#ff0000");
  assert.equal(after.activeProfile, 3);
  assert.equal(after.lighting?.mode, "Neon");
  assert.equal(after.lighting?.speed, 4);
  assert.equal(after.lighting?.brightness, 75);

  await client.setLighting({
    ...(after.lighting!),
    mode: "Off",
  });
  assert.equal((await client.readStatus()).lighting?.mode, "Off");

  await assert.rejects(() => client.setProfile(0), RangeError);
  await assert.rejects(() => client.setProfile(5), RangeError);
  await assert.rejects(() => client.setDpi(300), RangeError);
  await assert.rejects(() => client.setDpiStageColor(0, "bad"), RangeError);
  await assert.rejects(() => client.setLighting({ ...(after.lighting!), mode: null }), RangeError);
});

test("writes invalidate config cache and abort on close()", async () => {
  const fake = fakeDevice();
  const client = new InstantA825HidClient(fake.device);
  const full = await client.readConfigImage(0x1000);
  assert.equal(full.bytes.length, 0x1000);
  assert.notEqual(client.getConfigImage(), null);

  await client.setPollingRate(500);
  assert.equal(client.getConfigImage(), null);

  const pending = client.setPollingRate(1000);
  await client.close();
  await assert.rejects(pending, /disconnected/);

  const reading = client.readConfigImage(0x40);
  await client.close();
  await assert.rejects(reading, /disconnected/);
});

test("readByte closes read window on failure and setters reject verify mismatch", async () => {
  const fake = fakeDevice();
  const origReceive = fake.device.receiveFeatureReport.bind(fake.device);
  let failNextRead = true;
  fake.device.receiveFeatureReport = async (reportId: number) => {
    if (failNextRead) {
      failNextRead = false;
      throw new Error("read failed");
    }
    return origReceive(reportId);
  };
  const client = new InstantA825HidClient(fake.device);
  await assert.rejects(() => client.readConfigImage(1), /read failed/);
  const lastFrame = fake.sent[fake.sent.length - 1]!;
  assert.equal(lastFrame[1], 0x18);
  assert.equal(lastFrame[2], 0x00);

  // Force read-back mismatch on polling rate
  fake.device.sendFeatureReport = async () => undefined;
  await assert.rejects(() => client.setPollingRate(125), /verification|failed/);
});

test("RMW preserves upper bits and non-target unknown DPI codes, and rejects disabled stages", async () => {
  const fake = fakeDevice({
    memOverrides: {
      0x01: 0x83, // bit 7 + lower bits set
      0x13: 0xf0, // upper bits 0xc0 + stage 4/5 bits set
      0x15: 0x60, // stage 1 = raw code 0 (unknown/unused)
      0x18: 0xe2, // upper bits 0xe0
      0x19: 0xc5, // upper bits 0xc0, enabledCount = 3
    },
  });
  const client = new InstantA825HidClient(fake.device);
  await client.setProfile(2);
  assert.equal(fake.mem[0x01], 0xa3);
  await assert.rejects(() => client.setActiveDpiStage(4), RangeError);
  await client.setDpiStageCount(2);
  assert.equal(fake.mem[0x19], 0xc3);
  assert.equal(fake.mem[0x18], 0xe1);
  assert.equal(await client.setDpiStageValue(0, 800), 800);
  assert.equal(fake.mem[0x13] & 0xc0, 0xc0);
  assert.equal(fake.mem[0x15], 0x40); // stage 0 = 4 (800), stage 1 raw 0 preserved
});

test("readConfigImage keeps a partial read and a stored 0x07 byte", async () => {
  const fake = fakeDevice({ memOverrides: { 0x00: 0x07 } });
  const client = new InstantA825HidClient(fake.device);
  const image = await client.readConfigImage(1);
  assert.equal(image.bytes.length, 1);
  assert.equal(image.bytes[0], 0x07);
  assert.equal(image.lightingDirectionByte, null);
});

test("readConfigImage accepts an unnumbered 7-byte reply", async () => {
  const fake = fakeDevice({ memOverrides: { 0x00: 0x07 }, numberedReply: false });
  const client = new InstantA825HidClient(fake.device);
  const image = await client.readConfigImage(1);
  assert.deepEqual(Array.from(image.bytes), [0x07]);
});
