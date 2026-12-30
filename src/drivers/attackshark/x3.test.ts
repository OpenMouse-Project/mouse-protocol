import assert from "node:assert/strict";
import test from "node:test";

import { AttackSharkHidClient, resetAttackSharkX11DpiState, resetAttackSharkX11RuntimeState } from "./hid.ts";
import { buildX11DpiReport, X11_DPI_DEFAULT_ACTIVE, X11_DPI_DEFAULT_STAGES } from "../../compx/x11-dpi.ts";
import { buildX3Burst, defaultX3Settings } from "../../compx/x3-config.ts";

type Sent = { reportId: number; data: number[] };
type Listener = (event: { reportId: number; data: DataView }) => void;

function fakeDevice(productId: number, collections: unknown[] = [], failAt = -1, options: { asleep?: boolean } = {}) {
  const sent: Sent[] = [];
  const defaults = buildX3Burst(defaultX3Settings());
  const reports = new Map<number, Uint8Array>(defaults.slice(1).map((r) => [r[0], r]));
  let staged = 0;
  let listener: Listener | undefined;
  let attempts = 0;
  const unit = {
    vendorId: 0x1d57,
    productId,
    productName: "2.4G Wireless Device",
    collections,
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      attempts++;
      const bytes = [...new Uint8Array(data as ArrayBuffer)];
      sent.push({ reportId, data: bytes });
      if (reportId === 0xa0) staged = bytes[0];
      return attempts - 1 === failAt ? Promise.reject(new Error("write failed")) : Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      if (options.asleep) return Promise.reject(new Error("no read-back"));
      if (reportId === 0xa0) {
        return Promise.resolve(new DataView(Uint8Array.of(0xa0, reports.has(staged) ? 0x01 : 0x00, 0, 0, 0, 0, 0, 0).buffer));
      }
      const rep = reports.get(reportId);
      if (reportId === staged && rep) return Promise.resolve(new DataView(rep.buffer.slice(0)));
      return Promise.reject(new Error("no read-back"));
    },
    addEventListener(_type: string, l: Listener) { listener = l; },
    removeEventListener() { listener = undefined; },
  } as unknown as HIDDevice;
  const push = (bytes: number[]) => listener?.({ reportId: 0, data: new DataView(new Uint8Array(bytes).buffer) });
  return { unit, sent, push };
}

const rebuilt = (usagePage: number) => ({
  usagePage,
  usage: 0,
  type: 1,
  children: [],
  inputReports: [],
  outputReports: [],
  featureReports: [],
});

const BRIDGE_COLLECTIONS = [rebuilt(0x0c), rebuilt(0x0a), rebuilt(0x0b)];

const fresh = () => {
  resetAttackSharkX11DpiState();
  resetAttackSharkX11RuntimeState();
};

async function namedX3(productId = 0xfa60, failAt = -1, collections: unknown[] = []) {
  const device = fakeDevice(productId, collections, failAt);
  const client = new AttackSharkHidClient(device.unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  await client.open();
  device.push([0x03, 0x4d, 0x50, 0x00, 0x06]);
  return { ...device, client };
}

const IDS = [0x0c, 0x04, 0x05, 0x06, 0x08];
const PAYLOAD_LENGTHS = [9, 55, 14, 8, 58];

test("X3 burst is complete and in wire order after a single setting change", async () => {
  fresh();
  const { client, sent } = await namedX3();
  assert.equal(await client.setPollingRate(500), 500);
  const writes = sent.filter((s) => s.reportId !== 0xa0);
  assert.deepEqual(writes.map((s) => s.reportId), IDS);
  assert.deepEqual(writes.map((s) => s.data.length), PAYLOAD_LENGTHS);
  assert.deepEqual(writes[0].data, [0x0a, 0x01, 0xfe, 0x01, 0xfe, 0, 0, 0, 0]);
  assert.deepEqual(writes[3].data, [0x09, 0x01, 0x02, 0xfd, 0, 0, 0, 0]);
  const expected = buildX3Burst({ ...defaultX3Settings(), pollingHz: 500 });
  writes.forEach((s, i) => assert.deepEqual(s.data, [...expected[i].subarray(1)]));
});

test("X3 settings persist between changes and every change resends the full state", async () => {
  fresh();
  const { client, sent } = await namedX3();
  await client.setDpiStageValue(1, 1000);
  await client.setActiveDpiStage(2);
  sent.length = 0;
  await client.setPollingRate(250);
  assert.deepEqual(sent.map((s) => s.reportId), IDS);
  const sensor = sent[1].data;
  assert.equal(sensor[8], 19);
  assert.equal(sensor[24 - 1], 3);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [800, 1000, 2400, 3200, 5000, 26000]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 2400);
  assert.equal(status.pollingRateHz, 250);
});

test("X3 setters cover lift-off, ripple, snapping, motion sync, sleep, deep sleep, debounce, stages", async () => {
  fresh();
  const { client, sent } = await namedX3();
  await client.setLiftOffDistance("Low");
  await client.setRippleControl(true);
  await client.setAngleSnapping(true);
  await client.setMotionSync(true);
  await client.setSleepTimeout(90);
  await client.setDeepSleepTimeout(45);
  await client.setDebounceTime(10);
  await client.setDpiStageCount(4);
  await client.setDpiStageColor(0, "#102030");
  const status = await client.readStatus();
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.rippleControl, true);
  assert.equal(status.angleSnapping, true);
  assert.equal(status.motionSync, true);
  assert.equal(status.sleepTimeout, 90);
  assert.equal(status.debounceMs, 10);
  assert.equal(client.getDeepSleepTimeout(), 45);
  assert.equal(status.dpiStages?.length, 4);
  assert.equal(status.dpiStageColors?.[0], "#102030");
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.dpiStageEditor?.countEditable, true);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  const last = sent.slice(-5);
  assert.deepEqual(last.map((s) => s.reportId), IDS);
  assert.equal(last[1].data[5 - 1], 0x0f);
  assert.equal(last[2].data[4 - 1], 0x23);
  assert.equal(last[2].data[5 - 1], 0xd8);
  assert.equal(last[2].data[9 - 1], 3);
  assert.equal(last[2].data[10 - 1], 5);
});

test("X3 rejects invalid values before anything is sent", async () => {
  fresh();
  const { client, sent } = await namedX3();
  await assert.rejects(() => client.setDpiStageValue(0, 125));
  await assert.rejects(() => client.setDpiStageValue(9, 800), /no DPI stage/);
  await assert.rejects(() => client.setPollingRate(2000));
  await assert.rejects(() => client.setDebounceTime(5));
  await assert.rejects(() => client.setSleepTimeout(45));
  await assert.rejects(() => client.setDeepSleepTimeout(0));
  await assert.rejects(() => client.setDpiStageCount(9));
  await assert.rejects(() => client.setDpiStageColor(0, "red"));
  await assert.rejects(() => client.setLiftOffDistance("Medium"));
  assert.deepEqual(sent, []);
});

test("X3 waits 500 ms after every report on the receiver and 15 ms on wired", async () => {
  for (const [productId, gap] of [[0xfa60, 500], [0xfa61, 15]] as const) {
    fresh();
    const device = fakeDevice(productId);
    const client = new AttackSharkHidClient(device.unit, { batteryWaitMs: 0 });
    await client.open();
    device.push([0x03, 0x4d, 0x50, 0x00, 0x06]);
    const waits: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      waits.push(ms ?? 0);
      return realSetTimeout(fn, 0, ...rest);
    }) as typeof setTimeout;
    try {
      await client.setPollingRate(125);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    assert.deepEqual(waits.slice(-5), [gap, gap, gap, gap, gap]);
    assert.equal(device.sent.filter((s) => s.reportId !== 0xa0).length, 5);
  }
});

test("X3 state is kept per product id", async () => {
  fresh();
  const receiver = await namedX3(0xfa60);
  const wired = await namedX3(0xfa61);
  await receiver.client.setPollingRate(125);
  assert.equal((await wired.client.readStatus()).pollingRateHz, 1000);
  assert.equal((await receiver.client.readStatus()).pollingRateHz, 125);
  assert.equal((await wired.client.readStatus()).connectionType, "Wired");
});

test("a failed X3 burst stops, reports the error and keeps the saved state", async () => {
  fresh();
  // Fail on 0x06 after 5 initial 0xa0 reads (0x04, 0x05, 0x06, 0x08, 0x0b) + 0x0c, 0x04, 0x05.
  const { client, sent } = await namedX3(0xfa60, 8);
  await assert.rejects(() => client.setPollingRate(500), /write failed/);
  assert.deepEqual(sent.filter((s) => s.reportId !== 0xa0).map((s) => s.reportId), [0x0c, 0x04, 0x05, 0x06]);
  assert.equal((await client.readStatus()).pollingRateHz, 1000);
});

test("X3 battery packet 03 10 40 01 09 is parsed once the X3 is named, not read as an R1", async () => {
  fresh();
  const { client, push } = await namedX3();
  assert.equal((await client.readStatus()).batteryPercent, null);
  push([0x03, 0x10, 0x40, 0x01, 0x09]);
  let status = await client.readStatus();
  assert.equal(status.name, "Attack Shark X3");
  assert.equal(status.batteryPercent, 90);
  assert.equal(status.batteryVoltageMv, null);
  assert.equal(status.batteryState, "Discharging");
  push([0x03, 0x10, 0x40, 0x03, 0x06]);
  status = await client.readStatus();
  assert.equal(status.batteryPercent, 60);
  assert.equal(status.batteryState, "Charging");
  assert.equal(status.name, "Attack Shark X3");
  assert.equal(await client.setPollingRate(500), 500);
});

test("an X3 battery cached by an earlier connection expires after ten minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  fresh();
  const first = await namedX3();
  first.push([0x03, 0x10, 0x40, 0x01, 0x09]);
  assert.equal((await first.client.readStatus()).batteryPercent, 90);
  t.mock.timers.tick(9 * 60_000);
  assert.equal((await (await namedX3()).client.readStatus()).batteryPercent, 90);
  t.mock.timers.tick(2 * 60_000);
  const expired = await (await namedX3()).client.readStatus();
  assert.equal(expired.batteryPercent, null);
  assert.equal(expired.batteryState, "Unknown");
});

test("X3 works through a Bridge rebuilt config collection", async () => {
  fresh();
  const { client, sent } = await namedX3(0xfa60, -1, BRIDGE_COLLECTIONS);
  await client.setMotionSync(true);
  assert.deepEqual(sent.filter((s) => s.reportId !== 0xa0).map((s) => s.reportId), IDS);
});

test("the X3 path stays off until the receiver names model 0x4d", async () => {
  fresh();
  const device = fakeDevice(0xfa60, BRIDGE_COLLECTIONS);
  const client = new AttackSharkHidClient(device.unit, { batteryWaitMs: 0, x3BurstGapMs: 0 });
  await client.open();
  await assert.rejects(() => client.setMotionSync(true), /only available on the Attack Shark X3/);
  await assert.rejects(() => client.setDpiStageCount(3), /only available/);
  assert.deepEqual(device.sent, []);
  assert.equal((await client.readStatus()).ui?.settingsReady, false);
});

test("a mouse reporting an unknown model id never writes through the X3 path", async () => {
  for (const id of [0x21, 0x4e, 0x01, 0x07]) {
    fresh();
    const device = fakeDevice(0xfa60);
    const client = new AttackSharkHidClient(device.unit, { batteryWaitMs: 0, x3BurstGapMs: 0 });
    await client.open();
    device.push([0x03, id, 0x50, 0x00, 0x06]);
    await assert.rejects(() => client.setMotionSync(true));
    await assert.rejects(() => client.setDebounceTime(10));
    await assert.rejects(() => client.setSleepTimeout(60));
    await assert.rejects(() => client.setLiftOffDistance("Low"));
    assert.ok(device.sent.every((s) => s.reportId !== 0x0c && s.reportId !== 0x05 && s.reportId !== 0x08));
  }
  fresh();
  const device = fakeDevice(0xfa60);
  const client = new AttackSharkHidClient(device.unit, { batteryWaitMs: 0, x3BurstGapMs: 0 });
  await client.open();
  await assert.rejects(() => client.setMotionSync(true));
  assert.deepEqual(device.sent, []);
});

async function named(id: number) {
  const device = fakeDevice(0xfa60);
  if (id === 0x55) {
    const send = device.unit.sendFeatureReport.bind(device.unit);
    device.unit.sendFeatureReport = async (reportId, data) => {
      await send(reportId, data);
      if (reportId === 0x04 || reportId === 0x06) device.push([0x03, id, 0x50, 0x00, reportId]);
    };
  }
  const client = new AttackSharkHidClient(device.unit, { batteryWaitMs: 0, x3BurstGapMs: 0 });
  await client.open();
  device.push([0x03, id, 0x50, 0x00, 0x06]);
  return { ...device, client };
}

test("other models keep their exact single-report writes", async () => {
  for (const id of [0x10, 0x55, 0x85]) {
    fresh();
    const { client, sent } = await named(id);
    assert.equal(await client.setPollingRate(500), 500);
    assert.deepEqual(sent, [{ reportId: 0x06, data: [0x09, 0x01, 0x02, 0xfd, 0, 0, 0, 0] }]);
  }
  fresh();
  const x11 = await named(0x55);
  await x11.client.setDpi(1600);
  const expected = buildX11DpiReport({
    stages: [...X11_DPI_DEFAULT_STAGES].map((v, i) => (i === X11_DPI_DEFAULT_ACTIVE - 1 ? 1600 : v)),
    activeStage: X11_DPI_DEFAULT_ACTIVE,
    angleSnap: false,
    rippleControl: true,
    wired: false,
  });
  // The edit first asks for the live DPI table (0xa0); this fake never answers, so the cached table is written.
  assert.deepEqual(x11.sent.map((s) => s.reportId), [0xa0, 0x04]);
  assert.deepEqual(x11.sent[1].data, [...expected.subarray(1)]);
  assert.equal(x11.client.getDpiOptions().at(-1), 22000);
});

test("M600 Pro keeps its 51-byte DPI write through the Bridge shape", async () => {
  fresh();
  const device = fakeDevice(0xfa60, BRIDGE_COLLECTIONS);
  const client = new AttackSharkHidClient(device.unit, { batteryWaitMs: 0, receiverWriteGapMs: 0, x3BurstGapMs: 0 });
  await client.open();
  device.push([0x03, 0x20, 0x40, 0x01, 0x4c]);
  assert.equal(await client.setDpi(400), 400);
  assert.equal(device.sent.length, 1);
  assert.equal(device.sent[0].reportId, 0x04);
  assert.equal(device.sent[0].data.length, 51);
});

test("a battery packet with the id shared by the R1, X3 and X6 names no model", async () => {
  fresh();
  const { client } = await named(0x10);
  const status = await client.readStatus();
  assert.equal(status.name, "Attack Shark mouse (2.4 GHz receiver)");
  assert.equal(status.ui?.family, "attackshark");
  assert.equal(client.getSupportedPollingRates().length, 4);
});

test("X3 button remap sends the full burst with keys, media, DPI and macro slots in place", async () => {
  fresh();
  const { client, sent } = await namedX3();
  await client.setButtonMapping("Forward", "Ctrl+X");
  const writes = sent.filter((s) => s.reportId !== 0xa0);
  assert.deepEqual(writes.map((s) => s.reportId), IDS);
  assert.deepEqual(writes[4].data.slice(21 - 1, 24 - 1), [0x11, 0x01, 0x1b]);
  assert.deepEqual(writes[4].data.slice(-2), [0x00, 0xe9]);
  await client.setButtonMapping("Back", "DPI Cycle");
  await client.setButtonMapping("Middle", "Play/Pause");
  await client.setButtonMapping("Right", "Macro");
  const status = await client.readStatus();
  assert.deepEqual(status.buttonMappings, {
    Left: "Left Click", Right: "Macro", Middle: "Play/Pause", Forward: "Ctrl+X", Back: "DPI Cycle", DPI: "DPI Cycle",
  });
  await client.setButtonMapping("DPI", "Mute");
  assert.equal((await client.readStatus()).buttonMappings?.DPI, "Mute");
  assert.ok(status.buttonOptions?.includes("Macro"));
  const last = sent.slice(-5)[4].data;
  assert.deepEqual(last.slice(5, 8), [0x12, 0x00, 0x02]);
  assert.deepEqual(last.slice(12 - 1, 15 - 1), [0x1a, 0, 0]);
});

test("X3 button remap rejects bad input and the no-left-click state before sending", async () => {
  fresh();
  const { client, sent } = await namedX3();
  await assert.rejects(client.setButtonMapping("Nope", "Mute"), /Unknown X3 button/);
  await assert.rejects(client.setButtonMapping("Left", "Ctrl+Ctrl+X"), /not an X3 button action/);
  await assert.rejects(client.setButtonMapping("Left", "Off"), /Left click/);
  assert.equal(sent.filter((s) => s.reportId !== 0xa0).length, 0);
  await client.setButtonMapping("Right", "Left Click");
  await client.setButtonMapping("Left", "Off");
  assert.equal(sent.filter((s) => s.reportId !== 0xa0).length, 10);
  await client.resetButtonMappings();
  assert.equal((await client.readStatus()).buttonMappings?.Left, "Left Click");
});

test("X3 macro upload sends three chunks, no commit lead, and keeps button state", async () => {
  fresh();
  const { client, sent } = await namedX3();
  const events = Array.from({ length: 7 }, () => [{ usage: 6, down: true }, { usage: 6, down: false }]).flat();
  await client.uploadMacro({ events });
  assert.deepEqual(sent.map((s) => s.reportId), [0x09, 0x09, 0x09]);
  assert.deepEqual(sent.map((s) => s.data.length), [63, 63, 11]);
  assert.deepEqual(sent.map((s) => s.data.slice(0, 3)), [[0x40, 0x08, 0], [0x40, 0x08, 1], [0x0c, 0x08, 2]]);
  assert.deepEqual(sent[2].data.slice(-2), [0x03, 0xf3]);
  await assert.rejects(client.uploadMacro({ events: Array(51).fill({ usage: 4, down: true }) }), /at most 50/);
  await assert.rejects(client.uploadMacro({ slot: 0, events }), /slot/);
  assert.equal(sent.length, 3);
});

test("X3 button and macro methods are refused when the X3 is not named", async () => {
  fresh();
  const device = fakeDevice(0xfa60);
  const client = new AttackSharkHidClient(device.unit, { batteryWaitMs: 0, x3BurstGapMs: 0 });
  await client.open();
  await assert.rejects(client.setButtonMapping("Left", "Mute"), /only available on the Attack Shark X3/);
  await assert.rejects(client.uploadMacro({ events: [] }), /only available on the Attack Shark X3/);
  assert.equal(device.sent.length, 0);
});

test("X3 shared-model override activates X3 on wired 0xfa61 and 0x10 wireless packets, reads back via 0xa0, and supports deep sleep and X11 macros/shortcuts", async () => {
  fresh();
  const hex = (s: string) => Uint8Array.from(s.split(" ").map((b) => parseInt(b, 16)));
  const reports = new Map<number, Uint8Array>([
    [0x04, hex("04 38 01 00 00 3f 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 02 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 03 0e 7f 00 00 00 00")],
    [0x05, hex("05 0f 01 00 03 18 00 00 ff 02 02 01 1e 00 00")],
    [0x06, hex("06 09 01 02 fd 00 00 00 00")],
    [0x08, hex("08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a 00 00 09 00 00 00 bb")],
    [0x0b, hex("0b 08 01 10 00 83 01 05")],
  ]);
  const sent: Sent[] = [];
  let stagedId = 0;
  let listener: Listener | undefined;
  const dev = {
    vendorId: 0x1d57,
    productId: 0xfa61,
    productName: "USB Gaming Mouse",
    collections: [],
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      const bytes = [...new Uint8Array(data as ArrayBuffer)];
      sent.push({ reportId, data: bytes });
      if (reportId === 0xa0) stagedId = bytes[0];
      return Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      if (reportId === 0xa0) return Promise.resolve(new DataView(Uint8Array.of(0xa0, 0x01, 0, 0, 0, 0, 0, 0).buffer));
      const rep = reports.get(reportId);
      if (reportId === stagedId && rep) return Promise.resolve(new DataView(rep.buffer.slice(0)));
      return Promise.reject(new Error("unstaged"));
    },
    addEventListener(_type: string, l: Listener) { listener = l; },
    removeEventListener() { listener = undefined; },
  } as unknown as HIDDevice;

  const client = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  assert.equal(client.getSharedModelFamily(), "attackshark-1d57");
  client.setSharedModel("Attack Shark X3");
  const status = await client.readStatus();
  assert.equal(status.name, "Attack Shark X3");
  assert.equal(status.ui?.valuesVerified, true);
  assert.equal(status.ui?.x11MacroBindings, true);
  assert.equal(status.ui?.sharedModelFamily, "attackshark-1d57");
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.dpi, 1600);
  assert.equal(status.sleepTimeout, 60);
  assert.equal(status.deepSleepMinutes, 1);
  assert.equal(status.debounceMs, 4);
  assert.deepEqual(status.firmware, ["Firmware 1.05"]);

  await client.setX11KeyboardShortcut("Forward", 0x01, 0x2d);
  assert.equal(sent.at(-5)!.reportId, 0x0c);
  assert.equal(sent.at(-4)!.data[49 - 1], 0x03);
  assert.deepEqual(sent.at(-1)!.data.slice(21 - 1, 24 - 1), [0x11, 0x01, 0x2d]);
  assert.equal((await client.readStatus()).buttonMappings?.Forward, "Ctrl+-");

  await client.assignX11Macro("Back", [{ usage: 0x04, down: true, delayMs: 20 }, { usage: 0x04, down: false, delayMs: 1500 }], 0, 3, "FWD");
  const macroWrites = sent.filter((s) => s.reportId === 0x09);
  assert.equal(macroWrites.length, 3);
  assert.deepEqual(macroWrites[0].data.slice(0, 4), [64, 8, 0, 0]);
  assert.equal(macroWrites[2].data.length, 63);
  assert.deepEqual(sent.at(-1)!.data.slice(24 - 1, 27 - 1), [0x12, 0x00, 0x08]);

  // Wireless 0xfa60 with model override parses 03 10 40 01 06 as 60%, retries 0xa0, and decodes +2 length bytes
  const wReports = new Map<number, Uint8Array>([
    [0x04, hex("04 3a 01 00 00 3f 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 02 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 03 0e 7f 00 00 00 00")],
    [0x05, hex("05 11 01 00 03 18 00 00 ff 02 02 01 1e 00 00")],
    [0x06, hex("06 0b 01 02 fd 00 00 00 00")],
    [0x08, hex("08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a 00 00 09 00 00 00 bb")],
    [0x0b, hex("0b 0a 01 10 00 83 01 01")],
  ]);
  let wStaged = 0;
  let wQueryCount = 0;
  const wdev2 = {
    vendorId: 0x1d57,
    productId: 0xfa60,
    productName: "2.4G Wireless Device",
    collections: [],
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      const bytes = [...new Uint8Array(data as ArrayBuffer)];
      if (reportId === 0xa0) wStaged = bytes[0];
      return Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      if (reportId === 0xa0) {
        wQueryCount += 1;
        return Promise.resolve(new DataView(Uint8Array.of(0xa0, wQueryCount === 1 ? 0x00 : 0x01, 0, 0, 0, 0, 0, 0).buffer));
      }
      const rep = wReports.get(reportId);
      if (reportId === wStaged && rep) return Promise.resolve(new DataView(rep.buffer.slice(0)));
      return Promise.reject(new Error("unstaged"));
    },
    addEventListener(_type: string, l: Listener) { listener = l; },
    removeEventListener() { listener = undefined; },
  } as unknown as HIDDevice;

  fresh();
  const wclient = new AttackSharkHidClient(wdev2, { batteryWaitMs: 0, x3BurstGapMs: 0 });
  await wclient.open();
  wclient.setSharedModel("Attack Shark X3");
  listener?.({ reportId: 0, data: new DataView(Uint8Array.of(0x03, 0x10, 0x40, 0x01, 0x06).buffer) });
  const wstatus = await wclient.readStatus();
  assert.equal(wstatus.name, "Attack Shark X3");
  assert.equal(wstatus.ui?.valuesVerified, true);
  assert.equal(wstatus.pollingRateHz, 500);
  assert.deepEqual(wstatus.firmware, ["Firmware 1.01"]);
  assert.equal(wstatus.batteryPercent, 60);
  assert.equal(wstatus.batteryState, "Discharging");
  listener?.({ reportId: 0, data: new DataView(Uint8Array.of(0x03, 0x10, 0x10, 0x01, 0x00).buffer) });
  assert.equal((await wclient.readStatus()).activeDpiStage, 0);
});

test("X3 retries transient sendFeatureReport STALLs across burst writes, macros, and 0xa0 queries", async () => {
  fresh();
  let sendCalls = 0;
  let staged = 0;
  const hex = (s: string) => Uint8Array.from(s.split(" ").map((b) => parseInt(b, 16)));
  const reports = new Map<number, Uint8Array>([
    [0x04, hex("04 3a 01 00 00 3f 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 02 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 03 0e 7f 00 00 00 00")],
    [0x05, hex("05 11 01 00 03 18 00 00 ff 02 02 01 1e 00 00")],
    [0x06, hex("06 0b 01 01 fe 00 00 00 00")],
    [0x08, hex("08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a 00 00 09 00 00 00 bb")],
    [0x0b, hex("0b 0a 01 10 00 83 01 01")],
  ]);
  const dev = {
    vendorId: 0x1d57,
    productId: 0xfa60,
    productName: "2.4G Wireless Device",
    collections: [],
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      sendCalls += 1;
      if (sendCalls % 2 === 1) return Promise.reject(new Error("USB STALL err=31"));
      if (reportId === 0xa0) staged = new Uint8Array(data as ArrayBuffer)[0];
      return Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      if (reportId === 0xa0) return Promise.resolve(new DataView(Uint8Array.of(0xa0, 0x01, 0, 0, 0, 0, 0, 0).buffer));
      const rep = reports.get(reportId);
      if (reportId === staged && rep) return Promise.resolve(new DataView(rep.buffer.slice(0)));
      return Promise.reject(new Error("unstaged"));
    },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as HIDDevice;

  const client = new AttackSharkHidClient(dev, {
    batteryWaitMs: 0,
    x3BurstGapMs: 0,
    x3WriteRetries: 4,
    x11QueryWaitMs: 0,
  });
  client.setSharedModel("Attack Shark X3");
  const status = await client.readStatus();
  assert.equal(status.ui?.valuesVerified, true);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(await client.setPollingRate(500), 500);
  await client.assignX11Macro("Back", [{ usage: 0x04, down: true, delayMs: 20 }, { usage: 0x04, down: false, delayMs: 20 }]);
  assert.equal((await client.readStatus()).buttonMappings?.Back, "Macro");
});

test("X3 updates enabledMask on setDpiStageCount, guards partial/closed loads, pads wired uploadMacro, and keeps 0x4d modelId", async () => {
  fresh();
  const hex = (s: string) => Uint8Array.from(s.split(" ").map((b) => parseInt(b, 16)));
  const full = new Map<number, Uint8Array>([
    [0x04, hex("04 38 01 00 00 3f 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 02 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 03 0e 7f 00 00 00 00")],
    [0x05, hex("05 0f 01 00 03 18 00 00 ff 02 02 01 1e 00 00")],
    [0x06, hex("06 09 01 01 fe 00 00 00 00")],
    [0x08, hex("08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a 00 00 09 00 00 00 bb")],
    [0x0b, hex("0b 08 01 10 00 83 01 05")],
  ]);
  const sent: Sent[] = [];
  let staged = 0;
  let dropPolling = true;
  let listener: Listener | undefined;
  let closeOnPolling = false;
  let resolveClose: (() => void) | undefined;
  const dev = {
    vendorId: 0x1d57,
    productId: 0xfa61,
    productName: "USB Gaming Mouse",
    collections: [],
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { (this as { opened: boolean }).opened = false; return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      const bytes = [...new Uint8Array(data as ArrayBuffer)];
      sent.push({ reportId, data: bytes });
      if (reportId === 0xa0) staged = bytes[0];
      return Promise.resolve();
    },
    async receiveFeatureReport(reportId: number) {
      if (reportId === 0x06 && closeOnPolling) {
        resolveClose?.();
      }
      if (reportId === 0xa0) return new DataView(Uint8Array.of(0xa0, staged === 0x06 && dropPolling ? 0x00 : 0x01, 0, 0, 0, 0, 0, 0).buffer);
      const rep = full.get(reportId);
      if (reportId === staged && rep) return new DataView(rep.buffer.slice(0));
      throw new Error("unstaged");
    },
    addEventListener(_type: string, l: Listener) { listener = l; },
    removeEventListener() { listener = undefined; },
  } as unknown as HIDDevice;

  // 1. Partial load (polling 0x06 missing) stays unverified and refuses writes until complete.
  const c1 = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  c1.setSharedModel("Attack Shark X3");
  const sPartial = await c1.readStatus();
  assert.equal(sPartial.ui?.valuesVerified, false);
  await assert.rejects(() => c1.setMotionSync(true), /did not finish loading/);
  dropPolling = false;
  await c1.setMotionSync(true);
  assert.equal((await c1.readStatus()).ui?.valuesVerified, true);

  // 2. setDpiStageCount updates enabledMask in written 0x04 report.
  await c1.setDpiStageCount(3);
  const last04 = sent.filter((s) => s.reportId === 0x04).at(-1)!;
  assert.equal(last04.data[5 - 1], 0x07);

  // 3. uploadMacro on wired 0xfa61 pads chunk 2 to 64 bytes (63-byte payload).
  const events = Array.from({ length: 7 }, () => [{ usage: 6, down: true }, { usage: 6, down: false }]).flat();
  await c1.uploadMacro({ events });
  const c2Chunks = sent.filter((s) => s.reportId === 0x09);
  assert.deepEqual(c2Chunks.map((s) => s.data.length), [63, 63, 63]);

  // 4. close() mid-load cancels without poisoning shared PID state.
  fresh();
  const c2 = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 1 });
  c2.setSharedModel("Attack Shark X3");
  closeOnPolling = true;
  const closedPromise = new Promise<void>((res) => { resolveClose = () => { void c2.close(); res(); }; });
  await Promise.all([
    c2.readStatus().catch(() => null),
    closedPromise,
  ]);
  closeOnPolling = false;
  dropPolling = true;
  const c3 = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  c3.setSharedModel("Attack Shark X3");
  assert.equal((await c3.readStatus()).ui?.valuesVerified, false);

  // 5. Receiving 0x4d while X3 override is active preserves Auto detection after clearing override.
  fresh();
  const wdev = fakeDevice(0xfa60);
  const wc = new AttackSharkHidClient(wdev.unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  await wc.open();
  wc.setSharedModel("Attack Shark X3");
  wdev.push([0x03, 0x4d, 0x40, 0x01, 0x08]);
  wc.setSharedModel(null);
  assert.equal((await wc.readStatus()).name, "Attack Shark X3");
});

test("X3 handles sparse enabledMask colors/events, Left Click guard before macro upload, burst-failure invalidation, firmware retry, and session switch", async () => {
  fresh();
  const hex = (s: string) => Uint8Array.from(s.split(" ").map((b) => parseInt(b, 16)));
  // Sparse enabledMask 0x05 (slots 0 and 2), active hw slot 3 (index 1).
  // Slot 0 = #ff0000, Slot 1 (disabled) = #00ff00, Slot 2 = #0000ff.
  const sparse04 = hex(
    "04 38 01 00 00 05 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 03 "
    + "ff 00 00 00 ff 00 00 00 ff 00 ff ff ff 00 00 ff ff ff 00 00 00 00 00 00 03 00 00 00 00 00 00",
  );
  let csum = 0;
  for (let i = 3; i <= 49; i++) csum += sparse04[i];
  sparse04[50] = (csum >> 8) & 0xff;
  sparse04[51] = csum & 0xff;

  const reports = new Map<number, Uint8Array>([
    [0x04, sparse04],
    [0x05, hex("05 0f 01 00 03 18 00 00 ff 02 02 01 1e 00 00")],
    [0x06, hex("06 09 01 02 fd 00 00 00 00")],
    [0x08, hex("08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a 00 00 09 00 00 00 bb")],
    [0x0b, hex("0b 08 01 10 00 83 01 05")],
  ]);
  const sent: Sent[] = [];
  let staged = 0;
  let dropVersion = true;
  let failReportId: number | null = null;
  let switchOnQuery: (() => void) | null = null;
  let listener: Listener | undefined;
  const dev = {
    vendorId: 0x1d57,
    productId: 0xfa61,
    productName: "USB Gaming Mouse",
    collections: [],
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { (this as { opened: boolean }).opened = false; return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      if (reportId === failReportId) return Promise.reject(new Error("burst write failed"));
      const bytes = [...new Uint8Array(data as ArrayBuffer)];
      sent.push({ reportId, data: bytes });
      if (reportId === 0xa0) staged = bytes[0];
      return Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      if (reportId === 0x06 && switchOnQuery) {
        const fn = switchOnQuery;
        switchOnQuery = null;
        fn();
      }
      if (reportId === 0xa0) {
        const ready = staged === 0x0b && dropVersion ? 0x00 : 0x01;
        return Promise.resolve(new DataView(Uint8Array.of(0xa0, ready, 0, 0, 0, 0, 0, 0).buffer));
      }
      const rep = reports.get(reportId);
      if (reportId === staged && rep) return Promise.resolve(new DataView(rep.buffer.slice(0)));
      return Promise.reject(new Error("unstaged"));
    },
    addEventListener(_type: string, l: Listener) { listener = l; },
    removeEventListener() { listener = undefined; },
  } as unknown as HIDDevice;

  const client = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  client.setSharedModel("Attack Shark X3");

  // 1. Firmware missing on initial load leaves settings verified and retries on activity.
  let st = await client.readStatus();
  assert.equal(st.ui?.valuesVerified, true);
  assert.deepEqual(st.firmware, []);
  assert.deepEqual(st.dpiStages, [800, 2400]);
  assert.deepEqual(st.dpiStageColors, ["#ff0000", "#0000ff"]);
  assert.equal(st.activeDpiStage, 1);

  dropVersion = false;
  listener?.({ reportId: 0, data: new DataView(Uint8Array.of(0x03, 0x10, 0x10, 0x01, 0x00).buffer) });
  assert.equal((await client.readStatus()).activeDpiStage, 0);
  listener?.({ reportId: 0, data: new DataView(Uint8Array.of(0x03, 0x00, 0x10, 0x03, 0x00).buffer) });
  st = await client.readStatus();
  assert.equal(st.activeDpiStage, 1);
  assert.equal(st.dpi, 2400);
  assert.deepEqual(st.firmware, ["Firmware 1.05"]);

  // 2. Editing sparse stage 1 updates hardware slot 2 (bytes 31..33 -> payload 30..32), leaving slot 1 untouched.
  await client.setDpiStageColor(1, "#112233");
  const colorWrite04 = sent.filter((s) => s.reportId === 0x04).at(-1)!;
  assert.deepEqual(colorWrite04.data.slice(28 - 1, 31 - 1), [0x00, 0xff, 0x00]);
  assert.deepEqual(colorWrite04.data.slice(31 - 1, 34 - 1), [0x11, 0x22, 0x33]);
  assert.deepEqual((await client.readStatus()).dpiStageColors, ["#ff0000", "#112233"]);

  // 3. setDpiStageCount compacts sparse slot 2's color into slot 1 without duplicating it into slot 2.
  await client.setDpiStageCount(3);
  const countStatus = await client.readStatus();
  assert.deepEqual(countStatus.dpiStageColors?.slice(0, 2), ["#ff0000", "#112233"]);
  assert.notEqual(countStatus.dpiStageColors?.[2], "#112233");

  // 4. assignX11Macro and setX11KeyboardShortcut refuse removing the last Left Click before any 0x09 upload.
  const macrosBefore = sent.filter((s) => s.reportId === 0x09).length;
  await assert.rejects(
    client.assignX11Macro("Left", [{ usage: 0x04, down: true, delayMs: 20 }]),
    /Left click/,
  );
  await assert.rejects(client.setX11KeyboardShortcut("Left", 1, 0x1b), /Left click/);
  assert.equal(sent.filter((s) => s.reportId === 0x09).length, macrosBefore);

  // 5. Partial burst failure invalidates loaded/verified so next readStatus re-reads via 0xa0.
  failReportId = 0x06;
  await assert.rejects(() => client.setMotionSync(true), /burst write failed/);
  failReportId = null;
  const queriesBefore = sent.filter((s) => s.reportId === 0xa0).length;
  st = await client.readStatus();
  assert.ok(sent.filter((s) => s.reportId === 0xa0).length > queriesBefore);
  assert.equal(st.ui?.valuesVerified, true);

  // 6. Changing shared model during readStatus() rejects the stale X3 read.
  fresh();
  const cSwitch = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  cSwitch.setSharedModel("Attack Shark X3");
  switchOnQuery = () => cSwitch.setSharedModel("Attack Shark R1");
  await assert.rejects(() => cSwitch.readStatus(), /selected mouse model changed/);

  // 7. Changing shared model on one receiver does not affect or clear another receiver's X3 cache.
  fresh();
  const secondR1 = fakeDevice(0xfa60);
  const firstX3 = new AttackSharkHidClient(fakeDevice(0xfa60).unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  const secondClient = new AttackSharkHidClient(secondR1.unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  firstX3.setSharedModel("Attack Shark X3");
  assert.equal(firstX3.displayName(), "Attack Shark X3");
  assert.notEqual(secondClient.displayName(), "Attack Shark X3");
  const autoX3 = await namedX3(0xfa60);
  await autoX3.client.setPollingRate(500);
  firstX3.setSharedModel("Attack Shark R1");
  const autoStatus = await autoX3.client.readStatus();
  assert.equal(autoStatus.pollingRateHz, 500);
  assert.equal(autoStatus.ui?.valuesVerified, true);

  fresh();
  let holdOpenResolve: (() => void) | undefined;
  let signalEnteredReceive: (() => void) | undefined;
  const enteredReceive = new Promise<void>((res) => { signalEnteredReceive = res; });
  const holdSent: Sent[] = [];
  const qdev = {
    vendorId: 0x1d57,
    productId: 0xfa61,
    productName: "USB Gaming Mouse",
    collections: [],
    opened: true,
    open() { return Promise.resolve(); },
    close() { return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      holdSent.push({ reportId, data: [...new Uint8Array(data as ArrayBuffer)] });
      return Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      if (reportId === 0xa0) {
        return new Promise<DataView>((res) => {
          holdOpenResolve = () => res(new DataView(Uint8Array.of(0xa0, 0x00, 0, 0, 0, 0, 0, 0).buffer));
          signalEnteredReceive?.();
        });
      }
      return Promise.reject(new Error("unstaged"));
    },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as HIDDevice;
  const qc = new AttackSharkHidClient(qdev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  qc.setSharedModel("Attack Shark X3");
  const pendingRead = qc.readStatus().catch(() => null);
  await enteredReceive;
  const pendingWrite = qc.setPollingRate(500);
  const pendingMacro = qc.uploadMacro({ events: [{ usage: 6, down: true }] });
  qc.setSharedModel("Attack Shark R1");
  holdOpenResolve?.();
  await pendingRead;
  await assert.rejects(pendingWrite, /selected mouse model changed/);
  await assert.rejects(pendingMacro, /selected mouse model changed/);
  assert.equal(holdSent.filter((s) => s.reportId !== 0xa0).length, 0);
});

test("X3 resetProfile restores vendor web-driver defaults via standard burst", async () => {
  fresh();
  const { unit, sent } = fakeDevice(0xfa61);
  const c = new AttackSharkHidClient(unit, { batteryWaitMs: 0, x3BurstGapMs: 0 });
  c.setSharedModel("Attack Shark X3");
  await c.setDpiStageCount(3);
  await c.setPollingRate(250);
  await c.setLiftOffDistance("High");
  await c.setMotionSync(true);
  await c.setDebounceTime(12);
  await c.setSleepTimeout(600);
  await c.setDeepSleepTimeout(15);
  await c.setButtonMapping("Forward", "Off");
  sent.length = 0;

  await c.resetProfile();
  assert.deepEqual(sent.map((s) => s.reportId), [0x0c, 0x04, 0x05, 0x06, 0x08]);
  const st = await c.readStatus();
  assert.deepEqual(st.dpiStages, [800, 1600, 2400, 3200, 5000, 26000]);
  assert.equal(st.activeDpiStage, 0);
  assert.equal(st.pollingRateHz, 500);
  assert.equal(st.liftOffDistance, "Low");
  assert.equal(st.motionSync, false);
  assert.equal(st.angleSnapping, false);
  assert.equal(st.rippleControl, false);
  assert.equal(st.debounceMs, 4);
  assert.equal(st.sleepTimeout, 60);
  assert.equal(c.getDeepSleepTimeout(), 1);
  assert.equal(st.buttonMappings?.Forward, "Forward");
});

test("X3 assignX11Macro loads live settings before uploading macro pages", async () => {
  fresh();
  const hex = (s: string) => Uint8Array.from(s.split(" ").map((b) => parseInt(b, 16)));
  const reports = new Map<number, Uint8Array>([
    [0x04, hex("04 38 01 00 00 3f 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 02 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 03 0e 7f 00 00 00 00")],
    [0x05, hex("05 0f 01 00 03 18 00 00 ff 02 02 01 1e 00 00")],
    [0x06, hex("06 09 01 02 fd 00 00 00 00")],
    [0x08, hex("08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a 00 00 09 00 00 00 bb")],
    [0x0b, hex("0b 08 01 10 00 83 01 05")],
  ]);
  const sent: Sent[] = [];
  let staged = 0;
  const dev = {
    vendorId: 0x1d57,
    productId: 0xfa61,
    productName: "USB Gaming Mouse",
    collections: [],
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { (this as { opened: boolean }).opened = false; return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      const bytes = [...new Uint8Array(data as ArrayBuffer)];
      sent.push({ reportId, data: bytes });
      if (reportId === 0xa0) staged = bytes[0];
      return Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      if (reportId === 0xa0) return Promise.resolve(new DataView(Uint8Array.of(0xa0, 0x01, 0, 0, 0, 0, 0, 0).buffer));
      const rep = reports.get(reportId);
      if (reportId === staged && rep) return Promise.resolve(new DataView(rep.buffer.slice(0)));
      return Promise.reject(new Error("unstaged"));
    },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as HIDDevice;

  const client = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  client.setSharedModel("Attack Shark X3");
  await client.assignX11Macro("Forward", [{ kind: "key", usage: 0x04, down: true, delayMs: 0 }, { kind: "key", usage: 0x04, down: false, delayMs: 20 }], 0, 1, "A");
  const firstQuery = sent.findIndex((s) => s.reportId === 0xa0);
  const firstMacro = sent.findIndex((s) => s.reportId === 0x09);
  assert.ok(firstQuery >= 0 && firstMacro > firstQuery, "must query 0xa0 settings before uploading 0x09");
  const last06 = sent.filter((s) => s.reportId === 0x06).at(-1)!;
  assert.equal(last06.data[2], 0x02, "must preserve read-back 500 Hz polling rate instead of factory default");
});

test("X3 preserves device cache when returning to Auto, loads before burst, and aborts retries on session switch", async () => {
  fresh();
  const hex = (s: string) => Uint8Array.from(s.split(" ").map((b) => parseInt(b, 16)));
  const reports = new Map<number, Uint8Array>([
    [0x04, hex("04 38 01 00 00 3f 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 02 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff 03 0e 7f 00 00 00 00")],
    [0x05, hex("05 0f 01 00 03 18 00 00 ff 02 02 01 1e 00 00")],
    [0x06, hex("06 09 01 02 fd 00 00 00 00")],
    [0x08, hex("08 3b 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0a 00 00 09 00 00 00 bb")],
    [0x0b, hex("0b 08 01 10 00 83 01 05")],
  ]);
  const makeDev = (failFirstWrite?: () => void) => {
    const sent: Sent[] = [];
    let staged = 0;
    let listener: Listener | undefined;
    const unit = {
      vendorId: 0x1d57,
      productId: 0xfa60,
      productName: "2.4G Wireless Device",
      collections: [],
      opened: false,
      open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
      close() { return Promise.resolve(); },
      sendFeatureReport(reportId: number, data: BufferSource) {
        if (reportId !== 0xa0 && failFirstWrite) {
          const fn = failFirstWrite;
          failFirstWrite = undefined;
          fn();
          return Promise.reject(new Error("transient stall"));
        }
        const bytes = [...new Uint8Array(data as ArrayBuffer)];
        sent.push({ reportId, data: bytes });
        if (reportId === 0xa0) staged = bytes[0];
        return Promise.resolve();
      },
      receiveFeatureReport(reportId: number) {
        if (reportId === 0xa0) return Promise.resolve(new DataView(Uint8Array.of(0xa0, 0x01, 0, 0, 0, 0, 0, 0).buffer));
        const rep = reports.get(reportId);
        if (reportId === staged && rep) return Promise.resolve(new DataView(rep.buffer.slice(0)));
        return Promise.reject(new Error("unstaged"));
      },
      addEventListener(_t: string, l: Listener) { listener = l; },
      removeEventListener() { listener = undefined; },
    } as unknown as HIDDevice;
    const push = (bytes: number[]) => listener?.({ reportId: 0, data: new DataView(new Uint8Array(bytes).buffer) });
    return { unit, sent, push };
  };

  // 1. Auto reads 500 Hz -> explicit X3 writes 250 Hz -> Auto keeps 250 Hz (not stale 500 Hz).
  const d1 = makeDev();
  const c1 = new AttackSharkHidClient(d1.unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  await c1.open();
  d1.push([0x03, 0x4d, 0x40, 0x01, 0x08]);
  assert.equal((await c1.readStatus()).pollingRateHz, 500);
  c1.setSharedModel("Attack Shark X3");
  await c1.setPollingRate(250);
  assert.equal((await c1.readStatus()).pollingRateHz, 250);
  c1.setSharedModel(null);
  assert.equal((await c1.readStatus()).pollingRateHz, 250);

  // 2. writeX3Burst loads live settings first when state has never been read or written.
  const d2 = makeDev();
  const c2 = new AttackSharkHidClient(d2.unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  c2.setSharedModel("Attack Shark X3");
  await c2.setLiftOffDistance("High");
  const firstQ = d2.sent.findIndex((s) => s.reportId === 0xa0);
  const first06 = d2.sent.findIndex((s) => s.reportId === 0x06);
  assert.ok(firstQ >= 0 && first06 > firstQ, "writeX3Burst must query 0xa0 before sending burst");
  assert.equal(d2.sent[first06]!.data[2], 0x02, "writeX3Burst must preserve read-back 500 Hz");

  // 3. sendX3FeatureReport checks session before retrying after a failure.
  let c3!: AttackSharkHidClient;
  const d3 = makeDev(() => { c3.setSharedModel("Attack Shark R1"); });
  c3 = new AttackSharkHidClient(d3.unit, { batteryWaitMs: 0, x3BurstGapMs: 1, x11QueryWaitMs: 0 });
  c3.setSharedModel("Attack Shark X3");
  await assert.rejects(() => c3.setPollingRate(500), /selected mouse model changed/);
  assert.equal(d3.sent.filter((s) => s.reportId !== 0xa0).length, 0);

  // 4. setDpi() resolves activeStage after loadX3State() instead of capturing default stage 0.
  const d4 = makeDev();
  const c4 = new AttackSharkHidClient(d4.unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  c4.setSharedModel("Attack Shark X3");
  await c4.setDpi(1200);
  const st4 = await c4.readStatus();
  assert.equal(st4.activeDpiStage, 1);
  assert.equal(st4.dpiStages?.[0], 800);
  assert.equal(st4.dpiStages?.[1], 1200);
});

test("X3 refuses writes when the initial 0x04 settings read fails", async () => {
  fresh();
  const { unit, sent, push } = fakeDevice(0xfa60, [], -1, { asleep: true });
  const client = new AttackSharkHidClient(unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  await client.open();
  push([0x03, 0x4d, 0x50, 0x00, 0x06]);
  assert.equal((await client.readStatus()).ui?.valuesVerified, false);
  await assert.rejects(() => client.setPollingRate(500), /wake the mouse and try again/);
  await assert.rejects(() => client.setDpi(1200), /wake the mouse and try again/);
  await assert.rejects(
    () => client.assignX11Macro("Forward", [{ kind: "key", usage: 0x04, down: true, delayMs: 20 }]),
    /wake the mouse and try again/,
  );
  assert.equal(sent.filter((s) => s.reportId !== 0xa0).length, 0);
  assert.equal((await client.readStatus()).ui?.valuesVerified, false);
});

test("X3 isolates Auto receivers, invalidates settings on reconnect, and keeps stage events during bursts", async () => {
  fresh();
  // 1. Two Auto-identified 0xfa60 receivers do not share loaded X3 settings.
  const a = await namedX3(0xfa60);
  const b = await namedX3(0xfa60);
  await a.client.setPollingRate(250);
  assert.equal((await b.client.readStatus()).pollingRateHz, 1000);
  assert.equal((await a.client.readStatus()).pollingRateHz, 250);

  // 2. Closing a client and opening a replacement client on the same HIDDevice re-reads live settings.
  const base04 = buildX3Burst(defaultX3Settings())[1];
  let live04 = base04.slice();
  const buildWithStage = (hwStage: number): Uint8Array => {
    const r = base04.slice();
    r[24] = hwStage;
    let sum = 0;
    for (let i = 3; i <= 49; i++) sum += r[i];
    r[50] = (sum >> 8) & 0xff;
    r[51] = sum & 0xff;
    return r;
  };
  const defaults = new Map<number, Uint8Array>(buildX3Burst(defaultX3Settings()).slice(1).map((r) => [r[0], r]));
  let staged = 0;
  let listener: Listener | undefined;
  let onWrite06: (() => void) | null = null;
  let onWrite0c: (() => void) | null = null;
  let lastSensor04Payload: number[] = [];
  const dev = {
    vendorId: 0x1d57,
    productId: 0xfa61,
    productName: "USB Gaming Mouse",
    collections: [],
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { (this as { opened: boolean }).opened = false; return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      const bytes = [...new Uint8Array(data as ArrayBuffer)];
      if (reportId === 0xa0) staged = bytes[0];
      if (reportId === 0x0c && onWrite0c) {
        const fn = onWrite0c;
        onWrite0c = null;
        fn();
      }
      if (reportId === 0x04) lastSensor04Payload = bytes;
      if (reportId === 0x06 && onWrite06) {
        const fn = onWrite06;
        onWrite06 = null;
        fn();
      }
      return Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      if (reportId === 0xa0) {
        return Promise.resolve(new DataView(Uint8Array.of(0xa0, defaults.has(staged) ? 0x01 : 0x00, 0, 0, 0, 0, 0, 0).buffer));
      }
      const rep = staged === 0x04 ? live04 : defaults.get(reportId);
      if (reportId === staged && rep) return Promise.resolve(new DataView(rep.buffer.slice(0)));
      return Promise.reject(new Error("unstaged"));
    },
    addEventListener(_t: string, l: Listener) { listener = l; },
    removeEventListener() { listener = undefined; },
  } as unknown as HIDDevice;

  live04 = buildWithStage(2); // 0-based stage 1
  const first = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  first.setSharedModel("Attack Shark X3");
  assert.equal((await first.readStatus()).activeDpiStage, 1);
  await first.close();

  // Physical DPI button moved to stage 3 (0-based 2) while disconnected.
  live04 = buildWithStage(3);
  const second = new AttackSharkHidClient(dev, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  second.setSharedModel("Attack Shark X3");
  assert.equal((await second.readStatus()).activeDpiStage, 2);

  // 3. Unrelated burst preserves a physical DPI-stage notification received mid-burst.
  onWrite06 = () => {
    listener?.({ reportId: 0, data: new DataView(Uint8Array.of(0x03, 0x00, 0x10, 0x04, 0x00).buffer) });
  };
  await second.setMotionSync(true);
  assert.equal((await second.readStatus()).activeDpiStage, 3);

  // 4. Intentional setActiveDpiStage wins over a competing notification mid-burst.
  onWrite06 = () => {
    listener?.({ reportId: 0, data: new DataView(Uint8Array.of(0x03, 0x00, 0x10, 0x01, 0x00).buffer) });
  };
  await second.setActiveDpiStage(4);
  assert.equal((await second.readStatus()).activeDpiStage, 4);

  // 5. Notification arriving after 0x0c (before 0x04) rebuilds the 0x04 report with the new stage.
  onWrite0c = () => {
    listener?.({ reportId: 0, data: new DataView(Uint8Array.of(0x03, 0x00, 0x10, 0x02, 0x00).buffer) });
  };
  await second.setAngleSnapping(true);
  assert.equal(lastSensor04Payload[23], 2);
  assert.equal((await second.readStatus()).activeDpiStage, 1);

  // 6. Explicit X3 -> Auto on an R1 (0x10) receiver -> explicit X3 invalidates cached X3 settings.
  fresh();
  const r1Dev = fakeDevice(0xfa60);
  const r1Client = new AttackSharkHidClient(r1Dev.unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  await r1Client.open();
  r1Dev.push([0x03, 0x10, 0x40, 0x01, 0x08]);
  r1Client.setSharedModel("Attack Shark X3");
  await r1Client.setPollingRate(250);
  assert.equal((await r1Client.readStatus()).pollingRateHz, 250);
  r1Client.setSharedModel(null);
  r1Client.setSharedModel("Attack Shark X3");
  assert.equal((await r1Client.readStatus()).pollingRateHz, 1000);
});

test("X3 puts a button back on its own macro when Macro is picked again", async () => {
  fresh();
  const { unit, sent, push } = fakeDevice(0xfa60);
  const client = new AttackSharkHidClient(unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  await client.open();
  push([0x03, 0x4d, 0x50, 0x00, 0x06]);
  const buttonBytes = (slot: number) => sent.filter((s) => s.reportId === 0x08).at(-1)!.data.slice(2 + 3 * slot, 5 + 3 * slot);

  for (const [button, slot] of [["Right", 1], ["Middle", 2], ["DPI", 3], ["Forward", 6], ["Back", 7]] as const) {
    await client.assignX11Macro(button, [{ usage: 0x04, down: true, delayMs: 20 }, { usage: 0x04, down: false, delayMs: 20 }]);
    assert.deepEqual(buttonBytes(slot), [0x12, 0x00, slot + 1]);
    await client.setButtonMapping(button, "Mute");
    assert.deepEqual(buttonBytes(slot), [0x1a, 0x00, 0x00]);
    await client.setButtonMapping(button, "Macro");
    assert.deepEqual(buttonBytes(slot), [0x12, 0x00, slot + 1]);
  }
});

test("X3 asks again when a settings reply is damaged or not ready", async (t) => {
  for (const reportId of [0x04, 0x05, 0x06, 0x08]) {
    for (const damage of ["status", "data"] as const) {
      for (const badReplies of [1, 2, 3]) {
        fresh();
        t.mock.timers.enable({ apis: ["setTimeout"] });
        try {
          const { unit, sent, push } = fakeDevice(0xfa60);
          const receive = unit.receiveFeatureReport.bind(unit);
          let left = badReplies;
          unit.receiveFeatureReport = async (id: number) => {
            const view = await receive(id);
            if (id !== reportId || left === 0) return view;
            left--;
            const bytes = new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
            if (damage === "status") bytes[2] = 0x02;
            else bytes[3] ^= 0xff;
            return new DataView(bytes.buffer);
          };
          const client = new AttackSharkHidClient(unit, { batteryWaitMs: 0, x3BurstGapMs: 0 });
          await client.open();
          push([0x03, 0x4d, 0x50, 0x00, 0x06]);
          let settled = false;
          const write = client.setPollingRate(500).then(() => "written", (error: Error) => error.message).finally(() => { settled = true; });
          while (!settled) {
            t.mock.timers.tick(520);
            await new Promise((resolve) => setImmediate(resolve));
          }
          const outcome = await write;
          const label = `report ${reportId} ${damage} x${badReplies}`;
          const writes = sent.filter((s) => s.reportId !== 0xa0).length;
          if (badReplies < 3) {
            assert.equal(outcome, "written", label);
            assert.equal(writes, 5, label);
          } else {
            assert.match(outcome, /wake the mouse and try again/, label);
            assert.equal(writes, 0, label);
          }
        } finally {
          t.mock.timers.reset();
        }
      }
    }
  }
});

function wiredWebHid(pollingBytes = 5, productName = "Beken X3 Mouse") {
  const featureReports = [[0x04, 55], [0x05, 14], [0x06, pollingBytes], [0x08, 58], [0x0c, 9], [0xa0, 6]]
    .map(([reportId, reportCount]) => ({ reportId, items: [{ reportCount, reportSize: 8 }] }));
  const { unit, sent } = fakeDevice(0xfa61, [{ ...rebuilt(0x0b), featureReports }]);
  Object.assign(unit, { productName });
  const client = new AttackSharkHidClient(unit, { batteryWaitMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });
  return { client, sent, unit };
}

test("wired WebHID X3 uses the X3 table and descriptor-sized payloads, and refresh reads hardware", async () => {
  fresh();
  const { client, sent } = wiredWebHid();
  const initial = await client.readStatus();
  assert.equal(initial.name, "Attack Shark X3");
  assert.equal(initial.connectionType, "Wired");
  assert.equal(initial.ui?.valuesVerified, true);
  assert.equal(initial.dpiStages?.length, 6);
  assert.equal(client.getDpiOptions().at(-1), 26000);
  await client.setPollingRate(500);
  assert.deepEqual(sent.filter(r => r.reportId !== 0xa0).map(r => r.reportId), IDS);
  assert.deepEqual(sent.find(r => r.reportId === 6)?.data, [9, 1, 2, 0xfd, 0]);
  assert.ok(sent.filter(r => r.reportId === 0xa0).every(r => r.data.length === 6));
  assert.equal((await client.readStatus()).pollingRateHz, 500);
  // This fake never persists writes.
  assert.equal((await client.readX3Configuration()).pollingRateHz, 1000);
});

test("wired WebHID rejects a short polling descriptor before writing any part of a burst", async () => {
  fresh();
  const { client, sent } = wiredWebHid(3);
  await client.readStatus();
  await assert.rejects(client.setPollingRate(500), /Bridge/);
  assert.ok(sent.every(r => r.reportId === 0xa0));
});

test("a shared wired PID alone never triggers X3 settings reads or enables the X11 editor", async () => {
  fresh();
  const { client, sent } = wiredWebHid(8, "USB Gaming Mouse");
  const status = await client.readStatus();
  assert.equal(status.ui?.sharedModelFamily, "attackshark-1d57");
  assert.equal(status.ui?.dpiStageEditor, undefined);
  assert.equal(sent.length, 0);
  client.setSharedModel("Attack Shark X3");
  assert.equal((await client.readStatus()).ui?.valuesVerified, true);
  client.setSharedModel(null);
  assert.equal((await client.readStatus()).ui?.dpiStageEditor, undefined);
});

test("an X3 with only a WebHID consumer collection reports status and never tries settings", async () => {
  fresh();
  const { unit, sent } = fakeDevice(0xfa61, [rebuilt(0x0c)]);
  Object.assign(unit, { productName: "X3 Mouse" });
  const client = new AttackSharkHidClient(unit, { batteryWaitMs: 0, x11QueryWaitMs: 0 });
  const status = await client.readStatus();
  assert.equal(status.name, "Attack Shark X3");
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.ui?.x3ConfigurationAvailable, false);
  await assert.rejects(client.setPollingRate(500), /Bridge/);
  assert.deepEqual(sent, []);
});

test("WebHID prefers the configuration interface over an identically named status entry", () => {
  const { unit } = wiredWebHid();
  const status = fakeDevice(0xfa61, [rebuilt(0x0c)]).unit;
  assert.ok(AttackSharkHidClient.supportScore(unit) > AttackSharkHidClient.supportScore(status));
});

test("wireless WebHID X3 reads all four blocks again and keeps a live battery sample", async () => {
  fresh();
  const { unit } = wiredWebHid(8);
  const { client, sent, push } = await namedX3(0xfa60, -1, unit.collections);
  push([0x03, 0x10, 0x40, 1, 6]);
  const initial = await client.readStatus();
  assert.equal(initial.connectionType, "Wireless");
  assert.equal(initial.ui?.valuesVerified, true);
  await client.setDpiStageValue(0, 600);
  sent.length = 0;
  const actual = await client.readX3Configuration();
  assert.equal(actual.dpiStages?.[0], 800);
  assert.equal(actual.batteryPercent, 60);
  assert.deepEqual(sent.filter(r => r.reportId === 0xa0).map(r => r.data[0]).slice(0, 4), [4, 5, 6, 8]);
});

test("incomplete X3 refresh keeps the previous values unverified until a full read succeeds", async () => {
  fresh();
  const { client, unit, sent } = wiredWebHid();
  await client.readStatus();
  await client.setPollingRate(500);
  const receive = unit.receiveFeatureReport.bind(unit);
  unit.receiveFeatureReport = id => id === 0x08 ? Promise.reject(new Error("missing buttons")) : receive(id);
  sent.length = 0;
  await assert.rejects(client.readX3Configuration(), /did not finish loading/);
  const stale = await client.readStatus();
  assert.equal(stale.pollingRateHz, 500);
  assert.equal(stale.ui?.valuesVerified, false);
  await assert.rejects(client.setPollingRate(250), /did not finish loading/);
  assert.ok(sent.every(r => r.reportId === 0xa0));
  unit.receiveFeatureReport = receive;
  const recovered = await client.readX3Configuration();
  assert.equal(recovered.ui?.valuesVerified, true);
  assert.equal(recovered.pollingRateHz, 1000);
});

test("X3 refresh preserves a hardware stage change between the sensor and button replies", async () => {
  fresh();
  const { client, unit, push, sent } = await namedX3();
  const initial = await client.readStatus();
  const receive = unit.receiveFeatureReport.bind(unit);
  unit.receiveFeatureReport = id => {
    if (id === 0x08) push([0x03, 0x4d, 0x10, 0x03, 0x00]);
    return receive(id);
  };
  const refreshed = await client.readX3Configuration();
  assert.equal(refreshed.activeDpiStage, 2);
  assert.equal(refreshed.dpi, initial.dpiStages![2]);
  sent.length = 0;
  await client.setPollingRate(500);
  assert.equal(sent.find(report => report.reportId === 0x04)?.data[23], 3);
});

test("X3 refresh maps a new hardware slot using the freshly read enabled mask", async () => {
  fresh();
  const { client, unit, push, sent } = await namedX3();
  await client.readStatus();
  const receive = unit.receiveFeatureReport.bind(unit);
  const sensor = buildX3Burst({ ...defaultX3Settings(), enabledMask: 0x81, dpiStages: [800, 3200], activeStage: 0 })[1];
  unit.receiveFeatureReport = id => {
    if (id === 0x04) return Promise.resolve(new DataView(sensor.slice().buffer));
    if (id === 0x05) push([0x03, 0x4d, 0x10, 0x08, 0x00]);
    return receive(id);
  };
  const refreshed = await client.readX3Configuration();
  assert.equal(refreshed.activeDpiStage, 1);
  assert.equal(refreshed.dpi, 3200);
  sent.length = 0;
  await client.setPollingRate(500);
  assert.equal(sent.find(report => report.reportId === 0x04)?.data[23], 8);
});
