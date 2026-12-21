import assert from "node:assert/strict";
import test from "node:test";

import {
  decodePaw3395ButtonReport,
  decodePaw3395DpiReport,
  decodePaw3395PollingReport,
  PAW3395_DPI_REPORT_ID,
  VORTEXSERIES_IGNIX_F3_PRO_MODEL_ID,
  VORTEXSERIES_IGNIX_F3_PRO_WIRED_PID,
  VORTEXSERIES_OEM_VENDOR_ID,
} from "../../vortexseries/index.ts";
import { decodeX11PowerReport } from "../../compx/x11-config.ts";
import { AttackSharkHidClient } from "../attackshark/hid.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { VortexSeriesHidClient } from "./hid.ts";

function hex(bytes: string): Uint8Array {
  return new Uint8Array(bytes.trim().split(/\s+/).map((byte) => Number.parseInt(byte, 16)));
}

// Live baseline captures from VortexSeries IGNIX F3 Pro (wired 1d57:211b).
const BASE_04 = hex(
  "04 38 01 00 00 3f 20 00 1f 2f 3f 6f 9f 8f 00 00 "
  + "00 00 00 00 00 01 00 00 01 ff 00 00 00 ff 00 00 "
  + "00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff "
  + "ff 02 0f c0 00 00 00 00",
);
const BASE_05 = hex("05 0f 01 00 03 a8 00 ff 00 01 04 01 af 00 00");
const BASE_06 = hex("06 09 01 44 bb 00 00 00 00");
const BASE_08 = hex(
  "08 3b 01 02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 01 00 00 "
  + "05 00 00 06 00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 00 "
  + "01 00 00 01 00 00 01 00 00 09 00 00 0a 00 00 00 32",
);
const BASE_0B = hex("0b 08 bc 7b dd 87 51 00");
const BASE_0A = hex(
  "0a 80 01 44 bb 00 00 3f 20 00 1f 2f 3f 6f 9f 8f "
  + "00 00 00 00 00 00 00 01 00 00 01 ff 00 00 00 ff "
  + "00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 "
  + "ff ff ff 02 00 c0 0f 00 03 a8 00 ff 00 01 04 af "
  + "01 02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 "
  + "01 00 00 05 00 00 06 00 00 01 00 00 01 00 00 01 "
  + "00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 "
  + "00 09 00 00 0a 00 00 32 00 00 00 00 00 00 00 00",
);

const FAST_OPTIONS = {
  queryWaitMs: 0,
  pollWaitMs: 0,
  fetchWaitMs: 0,
  stallRetryDelayMs: 0,
  writeSettleMs: 0,
  editCacheTtlMs: 0,
};

type SentReport = { reportId: number; data: Uint8Array };
type FakeDevice = HIDDevice & {
  sentFeatureReports: SentReport[];
  emitInputReport(reportId: number, data: Uint8Array): void;
  setStallCount(n: number): void;
  store: Map<number, Uint8Array>;
};

function fakeIgnixDevice(
  collections: Array<{ usagePage: number; usage: number; feature?: number[] }> = [],
  options: { readBack?: boolean; stripReportIdOnRead?: boolean } = {},
): FakeDevice {
  const readBack = options.readBack ?? true;
  const stripId = options.stripReportIdOnRead ?? true;
  const listeners = new Set<(event: HIDInputReportEvent) => void>();
  const sentFeatureReports: SentReport[] = [];
  const store = new Map<number, Uint8Array>([
    [0x04, BASE_04.slice()],
    [0x05, BASE_05.slice()],
    [0x06, BASE_06.slice()],
    [0x08, BASE_08.slice()],
    [0x0b, BASE_0B.slice()],
  ]);
  let stagedReportId = 0;
  let remainingStalls = 0;

  return {
    vendorId: VORTEXSERIES_OEM_VENDOR_ID,
    productId: VORTEXSERIES_IGNIX_F3_PRO_WIRED_PID,
    productName: "USB Gaming Mouse",
    opened: false,
    collections: collections.map(({ feature = [], ...collection }) => ({
      ...collection,
      type: 0,
      children: [],
      inputReports: [],
      outputReports: [],
      featureReports: feature.map((reportId) => ({ reportId, items: [] })),
    })),
    async open() {
      (this as FakeDevice).opened = true;
    },
    async close() {
      (this as FakeDevice).opened = false;
    },
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === "inputreport" && typeof listener === "function") {
        listeners.add(listener as (event: HIDInputReportEvent) => void);
      }
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === "inputreport" && typeof listener === "function") {
        listeners.delete(listener as (event: HIDInputReportEvent) => void);
      }
    },
    async sendFeatureReport(reportId: number, data: BufferSource) {
      if (remainingStalls > 0) {
        remainingStalls -= 1;
        throw new DOMException("USB STALL (ERROR_GEN_FAILURE)", "NotAllowedError");
      }
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
        : new Uint8Array(data.slice(0));
      sentFeatureReports.push({ reportId, data: bytes });
      if (reportId === 0xa0) {
        stagedReportId = bytes[0];
      } else {
        const full = new Uint8Array(Math.max(bytes.length + 1, store.get(reportId)?.length ?? bytes.length + 1));
        full[0] = reportId;
        full.set(bytes, 1);
        store.set(reportId, full);
      }
    },
    async receiveFeatureReport(reportId: number) {
      if (!readBack) {
        throw new DOMException("Feature report is not readable", "NotAllowedError");
      }
      if (reportId === 0xa0) {
        const buf = stripId
          ? new Uint8Array([0x01, 0, 0, 0, 0, 0, 0])
          : new Uint8Array([0xa0, 0x01, 0, 0, 0, 0, 0, 0]);
        return new DataView(buf.buffer);
      }
      const stored = store.get(stagedReportId || reportId);
      if (!stored) {
        throw new DOMException(`Report 0x${reportId.toString(16)} unavailable`, "NotAllowedError");
      }
      const out = stripId ? stored.slice(1) : stored.slice();
      return new DataView(out.buffer);
    },
    emitInputReport(reportId: number, data: Uint8Array) {
      const view = new DataView(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      for (const listener of listeners) {
        listener({ reportId, data: view } as HIDInputReportEvent);
      }
    },
    setStallCount(n: number) {
      remainingStalls = n;
    },
    sentFeatureReports,
    store,
  } as unknown as FakeDevice;
}

const LINUX_CONFIG_COLLECTIONS = [
  { usagePage: 0x01, usage: 0x80 },
  { usagePage: 0x0c, usage: 0x01 },
  { usagePage: 0x0a, usage: 0x00 },
  { usagePage: 0x0b, usage: 0x00, feature: [0x04, 0x05, 0x06, 0x08, 0x0b, 0xa0] },
];

const WINDOWS_BRIDGE_COLLECTIONS = [
  { usagePage: 0x01, usage: 0x06 },
  { usagePage: 0x01, usage: 0x02 },
  { usagePage: 0x01, usage: 0x80 },
  { usagePage: 0x0c, usage: 0x01 },
  { usagePage: 0x0a, usage: 0x00 },
  { usagePage: 0x0b, usage: 0x00 },
  { usagePage: 0x01, usage: 0x06 },
];

test("IGNIX F3 Pro wired is claimed exclusively by VortexSeriesHidClient", () => {
  for (const collections of [[], LINUX_CONFIG_COLLECTIONS, WINDOWS_BRIDGE_COLLECTIONS]) {
    const dev = fakeIgnixDevice(collections);
    assert.equal(VortexSeriesHidClient.isSupported(dev), true);
    assert.equal(AttackSharkHidClient.isSupported(dev), false);
    const client = createSupportedClient(dev);
    assert.ok(client instanceof VortexSeriesHidClient);
    assert.equal(deviceBrand(client), "VortexSeries");
  }
  // Chrome on Windows without Bridge only exposes Consumer (0x0c) — must stay unclaimed.
  assert.equal(
    VortexSeriesHidClient.isSupported(fakeIgnixDevice([{ usagePage: 0x0c, usage: 0x01 }])),
    false,
  );
  // Boot mouse interface stays unclaimed.
  assert.equal(
    VortexSeriesHidClient.isSupported(fakeIgnixDevice([{ usagePage: 0x01, usage: 0x02 }])),
    false,
  );
});

test("readStatus decodes live DPI, polling, power, buttons, and firmware from 0xA0 read-back", async () => {
  const dev = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  const client = new VortexSeriesHidClient(dev, FAST_OPTIONS);
  const status = await client.readStatus();

  assert.equal(status.brand, "VortexSeries");
  assert.equal(status.name, "VortexSeries IGNIX F3 Pro (Wired)");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.ui?.family, "vortexseries");
  assert.equal(status.ui?.valuesVerified, true);
  assert.equal(status.dpi, 1600);
  assert.deepEqual(status.dpiStages, [1600, 2400, 3200, 5600, 8000, 40000]);
  assert.equal(status.activeDpiStage, 0);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.motionSync, false);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.rippleControl, false);
  assert.equal(status.sleepTimeout, 30);
  assert.equal(status.deepSleepMinutes, 10);
  assert.equal(status.debounceMs, 8);
  assert.deepEqual(status.buttonMappings, {
    Left: "Left Click",
    Right: "Right Click",
    Middle: "Middle Click",
    Back: "Backward",
    Forward: "Forward",
  });
  assert.deepEqual(status.firmware, ["Firmware 0xbc7b"]);
});

test("wired charging notifications update batteryPercent and batteryState on both native and Bridge shapes", async () => {
  const dev = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  const client = new VortexSeriesHidClient(dev, FAST_OPTIONS);
  let notifications = 0;
  await client.open();
  await client.startNotifications(() => { notifications += 1; });

  // Windows Bridge unnumbered shape: report 0, full 5-byte packet with 0x03 id inside.
  dev.emitInputReport(0x00, new Uint8Array([0x03, VORTEXSERIES_IGNIX_F3_PRO_MODEL_ID, 0x40, 0x03, 0x64]));
  let status = await client.readStatus();
  assert.equal(status.batteryPercent, 100);
  assert.equal(status.batteryState, "Charging");
  assert.equal(notifications, 1);

  // Native / Linux shape: report 3, 4-byte payload.
  dev.emitInputReport(0x03, new Uint8Array([VORTEXSERIES_IGNIX_F3_PRO_MODEL_ID, 0x40, 0x01, 0x3d]));
  status = await client.readStatus();
  assert.equal(status.batteryPercent, 61);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(notifications, 2);
});

test("writes retry transient USB STALLs and preserve untouched bytes", async () => {
  const dev = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  const client = new VortexSeriesHidClient(dev, FAST_OPTIONS);
  await client.readStatus();

  // Simulate Beken's 1st-attempt STALL on SET_FEATURE 0x06.
  dev.setStallCount(1);
  assert.equal(await client.setPollingRate(500), 500);
  const pollDecoded = decodePaw3395PollingReport(dev.store.get(0x06)!);
  assert.deepEqual(pollDecoded, { wiredHz: 500, wirelessHz: 1000, rawByte: 0x43 });
  await assert.rejects(() => client.setPollingRate(2000), /does not support 2000 Hz/);

  // DPI > 26,000 + sensor switches + stage color write 51-byte payload (52B report).
  await client.setDpiStageValue(4, 30000);
  await client.setLiftOffDistance("High");
  await client.setMotionSync(true);
  await client.setAngleSnapping(true);
  await client.setRippleControl(true);
  await client.setDpiStageColor(1, "#123456");
  const lastDpiSent = dev.sentFeatureReports.filter((r) => r.reportId === PAW3395_DPI_REPORT_ID).at(-1);
  assert.equal(lastDpiSent?.data.length, 51);
  const dpiDecoded = decodePaw3395DpiReport(dev.store.get(0x04)!);
  assert.ok(dpiDecoded);
  assert.equal(dpiDecoded.stages[4], 30000);
  assert.equal(dpiDecoded.lod, "High");
  assert.equal(dpiDecoded.motionSync, true);
  assert.equal(dpiDecoded.angleSnap, true);
  assert.equal(dpiDecoded.rippleControl, true);
  assert.equal(dpiDecoded.stageColors[1], "#123456");

  // Power / debounce / sleep write 12-byte payload (13B report).
  await client.setSleepTimeout(60);
  await client.setDeepSleepTimeout(15);
  await client.setDebounceTime(10);
  const pwrDecoded = decodeX11PowerReport(dev.store.get(0x05)!);
  assert.ok(pwrDecoded);
  assert.equal(pwrDecoded.sleepSeconds, 60);
  assert.equal(pwrDecoded.deepSleepMinutes, 15);
  assert.equal(pwrDecoded.debounceMs, 10);

  // Button remapping uses identity order (Forward = slot 7) and guards Left Click.
  await client.setButtonMapping("Forward", "Play/Pause");
  const btnDecoded = decodePaw3395ButtonReport(dev.store.get(0x08)!);
  assert.deepEqual(btnDecoded?.[7], [0x18, 0, 0]);
  assert.deepEqual(btnDecoded?.[6], [0x05, 0, 0]);
  await assert.rejects(() => client.setButtonMapping("Left", "Off"), /Keep Left Click/);

  await client.resetButtonMappings();
  const restored = decodePaw3395ButtonReport(dev.store.get(0x08)!);
  assert.deepEqual(restored?.[7], [0x06, 0, 0]);
});

test("readStatus uses single-transfer 0x0a profile read when available", async () => {
  const dev = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  dev.store.set(0x0a, BASE_0A.slice());
  const client = new VortexSeriesHidClient(dev, FAST_OPTIONS);
  const status = await client.readStatus();

  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.sleepTimeout, 30);
  assert.equal(status.debounceMs, 8);
  assert.equal(status.buttonMappings?.Forward, "Forward");
  assert.deepEqual(status.firmware, ["Firmware 0xbc7b"]);

  // Only 0x0a + 0x0b were staged (not 0x04/0x05/0x06/0x08).
  const stagedIds = dev.sentFeatureReports
    .filter((r) => r.reportId === 0xa0)
    .map((r) => r.data[0]);
  assert.deepEqual(stagedIds, [0x0a, 0x0b]);

  // Second readStatus skips 0x0b (cached) and only stages 0x0a (1 transfer total!).
  dev.sentFeatureReports.length = 0;
  await client.readStatus();
  const secondStaged = dev.sentFeatureReports
    .filter((r) => r.reportId === 0xa0)
    .map((r) => r.data[0]);
  assert.deepEqual(secondStaged, [0x0a]);
});

test("two wired IGNIX F3 Pro clients keep cached DPI and runtime state isolated", async () => {
  const devA = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  const devB = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  const clientA = new VortexSeriesHidClient(devA, { ...FAST_OPTIONS, editCacheTtlMs: 5000 });
  const clientB = new VortexSeriesHidClient(devB, { ...FAST_OPTIONS, editCacheTtlMs: 5000 });

  await clientA.readStatus();
  await clientB.readStatus();

  // Deliver a physical DPI-stage notification ONLY to client B (no epoch bump).
  devB.emitInputReport(0x00, new Uint8Array([0x03, VORTEXSERIES_IGNIX_F3_PRO_MODEL_ID, 0x10, 0x03, 0x00]));

  // Within the cache TTL, client A must keep its own activeStage=1 without reloading.
  devA.sentFeatureReports.length = 0;
  await clientA.setMotionSync(true);
  assert.equal(devA.sentFeatureReports.filter((r) => r.reportId === 0xa0).length, 0);
  const decodedA = decodePaw3395DpiReport(devA.store.get(0x04)!);
  assert.equal(decodedA?.activeStage, 1);
  assert.equal(decodedA?.motionSync, true);
});

test("wired setPollingRate rejects if mouse keeps previous rate, and close aborts stalled retries", async () => {
  const dev = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  const client = new VortexSeriesHidClient(dev, FAST_OPTIONS);
  await client.readStatus();

  // Simulate transport accepting SET 0x06 without the mouse changing its stored rate.
  const origSend = dev.sendFeatureReport.bind(dev);
  dev.sendFeatureReport = async (reportId, data) => {
    if (reportId === 0x06) return;
    return origSend(reportId, data);
  };
  await assert.rejects(() => client.setPollingRate(500), /kept 1000 Hz instead of 500 Hz/);

  // Stalled retry aborted when close() resets the session before reopening.
  const retryDev = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  const retryClient = new VortexSeriesHidClient(retryDev, {
    ...FAST_OPTIONS,
    stallRetryDelayMs: 50,
    maxStallRetries: 3,
  });
  await retryClient.readStatus();
  retryDev.setStallCount(1);
  retryDev.sentFeatureReports.length = 0;
  const pending = retryClient.setMotionSync(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await retryClient.close();
  await retryClient.open();
  await assert.rejects(() => pending, /Device closed/);
  assert.equal(retryDev.sentFeatureReports.filter((r) => r.reportId === PAW3395_DPI_REPORT_ID).length, 0);
});

test("valuesVerified requires both DPI and polling read-backs to succeed", async () => {
  const pollingOnly = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  pollingOnly.store.delete(0x04);
  const statusPollingOnly = await new VortexSeriesHidClient(pollingOnly, FAST_OPTIONS).readStatus();
  assert.equal(statusPollingOnly.ui?.valuesVerified, false);

  const dpiOnly = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  dpiOnly.store.delete(0x06);
  const statusDpiOnly = await new VortexSeriesHidClient(dpiOnly, FAST_OPTIONS).readStatus();
  assert.equal(statusDpiOnly.ui?.valuesVerified, false);
});

test("polling write renews only the polling cache, not an expired DPI cache", async () => {
  const realNow = Date.now;
  let now = 10_000;
  Date.now = () => now;
  try {
    const dev = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
    const client = new VortexSeriesHidClient(dev, { ...FAST_OPTIONS, editCacheTtlMs: 2000 });
    await client.readStatus();

    now = 13_000;
    await client.setPollingRate(500);

    // DPI snapshot read at 10,000 is expired at 13,100 even though polling ran at 13,000.
    now = 13_100;
    dev.sentFeatureReports.length = 0;
    await client.setMotionSync(true);
    const stagedIds = dev.sentFeatureReports
      .filter((r) => r.reportId === 0xa0)
      .map((r) => r.data[0]);
    assert.deepEqual(stagedIds, [PAW3395_DPI_REPORT_ID]);
  } finally {
    Date.now = realNow;
  }
});

test("edits fail without writing when required DPI or polling read-back fails", async () => {
  const noDpi = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  noDpi.store.delete(0x04);
  const dpiClient = new VortexSeriesHidClient(noDpi, FAST_OPTIONS);
  await assert.rejects(() => dpiClient.setMotionSync(true), /did not return its DPI settings/);
  assert.equal(noDpi.sentFeatureReports.filter((r) => r.reportId === PAW3395_DPI_REPORT_ID).length, 0);

  const noPoll = fakeIgnixDevice(WINDOWS_BRIDGE_COLLECTIONS);
  noPoll.store.delete(0x06);
  const pollClient = new VortexSeriesHidClient(noPoll, FAST_OPTIONS);
  await assert.rejects(() => pollClient.setPollingRate(500), /did not return its polling rate/);
  assert.equal(noPoll.sentFeatureReports.filter((r) => r.reportId === 0x06).length, 0);
});
