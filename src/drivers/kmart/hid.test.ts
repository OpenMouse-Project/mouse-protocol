import assert from "node:assert/strict";
import test from "node:test";
import { KmartHidClient } from "./hid.ts";
import { deviceBrand } from "../registry.ts";
import {
  KMART_COMMAND, KMART_IN9_DEFAULT_DPI_COLORS, KMART_IN9_DEFAULT_STAGES, KMART_PAW3370_DPI_VALUES,
  KMART_REPORT_ID, KMART_SENSOR_PAW3370, KMART_SENSOR_PMW3325,
  kmartButtonMappingData, kmartDebounceData, kmartDecodeStatus, kmartDpiColorsData, kmartDpiStagesData,
  kmartIn9LightingData, kmartLiftOffData, kmartLightingData, kmartM802ButtonActionCode, kmartMacroButtonAction,
  kmartMacroChunks, kmartMotionWakeData, kmartPaw3370DpiCode, kmartRequest, kmartSleepData,
} from "@openmouse/protocol/kmart";

function device(options: {
  asleep?: boolean; ignoreWrites?: boolean; sensor?: number; productId?: number; stageByte?: number;
  staleReplies?: number; interval?: number; onSend?: () => Promise<void>;
  modelTag?: [number, number, number, number, number]; chargeState?: number; battery?: number;
  reads?: Record<number, number[]>;
} = {}) {
  let interval = options.interval ?? 8;
  let stageByte = options.stageByte ?? 0x36;
  let stale = options.staleReplies ?? 0;
  let pending: Uint8Array | null = null;
  const writes: Uint8Array[] = [];
  const tag = options.modelTag ?? [0x4d, 0x33, 0x36, 0x31, 0x32];
  const hid = {
    vendorId: 0x248a,
    productId: options.productId ?? 0x5b2f,
    productName: "Wireless-Receiver",
    opened: false,
    collections: [{
      usagePage: 0xff00, usage: 1, children: [],
      featureReports: [{ reportId: KMART_REPORT_ID, items: [{ reportSize: 8, reportCount: 32 }] }],
    }],
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendFeatureReport(reportId: number, data: BufferSource) {
      assert.equal(reportId, KMART_REPORT_ID);
      pending = new Uint8Array(data as Uint8Array);
      writes.push(pending);
      await options.onSend?.();
      if (pending[4] === 1 && !options.ignoreWrites) {
        if (pending[1] === KMART_COMMAND.pollingInterval && options.interval !== 0xff) interval = pending[6]!;
        if (pending[1] === KMART_COMMAND.dpiStages) stageByte = pending[6]!;
      }
    },
    async receiveFeatureReport(reportId: number) {
      assert.equal(reportId, KMART_REPORT_ID);
      assert.ok(pending);
      const read = options.reads?.[pending[1]!];
      if (read) return new DataView(Uint8Array.from([0x0c, ...pending.slice(0, 4), 0x01, ...read]).buffer);
      // WebHID on some platforms prefixes the report ID; exercise that path.
      const reply = new Uint8Array(33);
      reply.set([0x0c, 0x01, 0x20, options.asleep ? 2 : 0, stale-- > 0 ? (pending[3]! + 1) & 0xff : pending[3]!, 0x01, 0x10, 0x00,
        ...tag, 0x01, 0x11, options.sensor ?? 0x25, stageByte, interval,
        options.battery ?? 0x58, options.chargeState ?? 0x00, 0xff, options.asleep ? 0 : 1]);
      return new DataView(reply.buffer);
    },
  } as unknown as HIDDevice;
  return { hid, writes };
}

function m800ProDevice(options: Parameters<typeof device>[0] = {}) {
  return device({
    modelTag: [0x4d, 0x38, 0x30, 0x32, 0x25], // "M802" + 0x25 captured on Delux M800 Pro
    sensor: KMART_SENSOR_PAW3370,
    stageByte: 0x25,
    interval: 0xff,
    battery: 0x64,
    chargeState: 0x01,
    ...options,
  });
}

function inphicIn9Device(options: Parameters<typeof device>[0] = {}) {
  return device({
    modelTag: [0x4d, 0x39, 0x30, 0x39, 0x34], // "M9094" captured on INPHIC IN9
    sensor: KMART_SENSOR_PMW3325,
    stageByte: 0x36,
    interval: 0xff,
    battery: 0x49,
    chargeState: 0x00,
    ...options,
  });
}

test("Kmart recognizes only the vendor feature collection", () => {
  const { hid } = device();
  assert.equal(KmartHidClient.isSupported(hid), true);
  assert.equal(KmartHidClient.isSupported({ ...hid, productId: 0x5b30 } as HIDDevice), false);
  assert.equal(KmartHidClient.isSupported({ ...hid, collections: [{ usagePage: 1, usage: 2, children: [], featureReports: [] }] } as unknown as HIDDevice), false);
});

test("Kmart status reports battery and polling, and no DPI until a stage was written", async () => {
  const client = new KmartHidClient(device().hid);
  const status = await client.readStatus();
  assert.equal(status.brand, "Kmart");
  assert.equal(status.batteryPercent, 88);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.pollingRateHz, 125);
  assert.equal(status.dpi, 0, "the mouse cannot report its DPI, so none is invented");
  assert.equal(status.ui?.settingsReady, true);
  assert.match(status.ui?.statusNote ?? "", /first DPI change writes all six stages/);
  assert.equal(status.connectionType, "Wireless");
  await client.setDpi(1200);
  const after = await client.readStatus();
  assert.equal(after.dpi, 1200);
  assert.match(after.ui?.statusNote ?? "", /last sent.*cannot report it back/);
});

test("Kmart presents a DPI the mouse ignored only as sent, never as confirmed", async () => {
  const client = new KmartHidClient(device({ ignoreWrites: true }).hid);
  await client.setDpi(1200);
  const status = await client.readStatus();
  assert.equal(status.dpi, 1200);
  assert.match(status.ui?.statusNote ?? "", /last sent.*cannot report it back/);
});

test("Kmart forgets the remembered DPI when a later write cannot be confirmed", async () => {
  const fake = device();
  const client = new KmartHidClient(fake.hid);
  await client.setDpi(1200);
  const receive = fake.hid.receiveFeatureReport.bind(fake.hid);
  let failNext = false;
  (fake.hid as unknown as { receiveFeatureReport: typeof receive }).receiveFeatureReport = async (id) => {
    if (failNext) { failNext = false; throw new Error("unplugged"); }
    return receive(id);
  };
  const send = fake.hid.sendFeatureReport.bind(fake.hid);
  (fake.hid as unknown as { sendFeatureReport: typeof send }).sendFeatureReport = async (id, data) => {
    await send(id, data);
    if (new Uint8Array(data as ArrayBuffer)[1] === KMART_COMMAND.dpiStages) failNext = true;
  };
  await assert.rejects(() => client.setDpi(1600));
  const status = await client.readStatus();
  assert.equal(status.dpi, 0, "neither the old nor the new table is shown as current");
  assert.match(status.ui?.statusNote ?? "", /no DPI is shown until you set one/);
});

test("Kmart polling writes verify against read-back", async () => {
  const { hid, writes } = device();
  const client = new KmartHidClient(hid);
  assert.equal(await client.setPollingRate(1000), 1000);
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.pollingInterval && report[6] === 1));
  await assert.rejects(() => new KmartHidClient(device({ ignoreWrites: true }).hid).setPollingRate(500), /did not persist/);
  await assert.rejects(() => client.setPollingRate(2000), RangeError);
});

test("Kmart DPI writes the full stage table and keeps untouched stages", async () => {
  const { hid, writes } = device();
  const client = new KmartHidClient(hid);
  assert.equal(await client.setDpi(1200), 1200);
  const dpiWrite = writes.find((report) => report[1] === KMART_COMMAND.dpiStages)!;
  assert.deepEqual([...dpiWrite.slice(4, 20)], [1, 18, 0x36, 0x3f, 3, 0, 7, 0, 11, 0, 0x17, 0, 0x1f, 0, 0x34, 0]);
  assert.equal((await client.readStatus()).dpi, 1200);
  await assert.rejects(() => client.setDpi(1250), RangeError);
});

test("Kmart refuses writes while the mouse sleeps or on an unverified sensor", async () => {
  const asleep = device({ asleep: true });
  await assert.rejects(() => new KmartHidClient(asleep.hid).setPollingRate(1000), /asleep/);
  assert.equal(asleep.writes.some((report) => report[4] === 1), false);
  await assert.rejects(() => new KmartHidClient(device({ sensor: 0x04 }).hid).setDpi(800), /no verified DPI table/);
});

test("Kmart DPI writes keep the device's enabled-stage count", async () => {
  const { hid, writes } = device({ stageByte: 0x34 });
  await new KmartHidClient(hid).setDpi(1200);
  const dpiWrite = writes.find((report) => report[1] === KMART_COMMAND.dpiStages)!;
  assert.deepEqual([...dpiWrite.slice(6, 8)], [0x34, 0x0f]);
});

test("Kmart wired PID reads status but stays read-only until verified", async () => {
  const wired = device({ productId: 0x5b2e, asleep: true });
  const client = new KmartHidClient(wired.hid);
  assert.equal(KmartHidClient.isSupported(wired.hid), true);
  const status = await client.readStatus();
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.ui?.settingsReady, false);
  await assert.rejects(() => client.setPollingRate(1000), /not verified yet/);
  await assert.rejects(() => client.setDpi(1200), /not verified yet/);
  assert.equal(wired.writes.some((report) => report[4] === 0x01), false, "nothing was written");
});

test("Kmart readStatus reports an asleep receiver without throwing", async () => {
  const status = await new KmartHidClient(device({ asleep: true }).hid).readStatus();
  assert.equal(status.connectionDetail, "2.4 GHz receiver (mouse asleep)");
  assert.equal(status.ui?.settingsReady, false);
});

test("Kmart, Delux M800 Pro and INPHIC IN9 report no battery while the receiver says the mouse is asleep", async () => {
  for (const fake of [device({ asleep: true, battery: 0x64, chargeState: 0x02 }), m800ProDevice({ asleep: true }), inphicIn9Device({ asleep: true })]) {
    const status = await new KmartHidClient(fake.hid).readStatus();
    assert.equal(status.batteryPercent, null);
    assert.equal(status.batteryState, "Unknown");
  }
  const awake = await new KmartHidClient(device({ battery: 0x58 }).hid).readStatus();
  assert.equal(awake.batteryPercent, 0x58);
  assert.equal(awake.batteryState, "Discharging");
});

test("Kmart readStatus does not present an unknown polling interval as 125 Hz", async () => {
  await assert.rejects(() => new KmartHidClient(device({ interval: 3 }).hid).readStatus(), /polling interval/);
});

test("Kmart status retries stale sequence replies and gives up eventually", async () => {
  const { hid, writes } = device({ staleReplies: 1 });
  assert.equal((await new KmartHidClient(hid).readStatus()).batteryPercent, 88);
  assert.equal(writes.length, 2);
  await assert.rejects(() => new KmartHidClient(device({ staleReplies: 10 }).hid).readStatus(), /did not match/);
});

test("Kmart close waits for an in-flight operation", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { hid } = device({ onSend: () => gate });
  const client = new KmartHidClient(hid);
  const read = client.readStatus();
  const closed = client.close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(hid.opened, true);
  release();
  await read;
  await closed;
  assert.equal(hid.opened, false);
});

test("Delux M800 Pro (M802) status decodes live hardware capture and exposes Delux identity", async () => {
  // Real 33-byte capture from Delux M800 Pro over 2.4 GHz receiver (248a:5b2f).
  const captured = new Uint8Array([
    0x0c, 0x01, 0x20, 0x00, 0x01, 0x01, 0x10, 0x00, 0x4d, 0x38, 0x30, 0x32, 0x25, 0x01, 0x00, 0x70,
    0x25, 0xff, 0x64, 0x01, 0xff, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  const decoded = kmartDecodeStatus(captured);
  assert.equal(decoded.modelTag, "M802");
  assert.equal(decoded.firmwareTag, "M802");
  assert.equal(decoded.sensor, KMART_SENSOR_PAW3370);
  assert.equal(decoded.activeStage, 1);
  assert.equal(decoded.enabledStageCount, 5);
  assert.equal(decoded.pollingRateHz, null);
  assert.equal(decoded.batteryPercent, 100);
  assert.equal(decoded.chargeState, 1);
  assert.equal(decoded.linked, true);

  const client = new KmartHidClient(m800ProDevice().hid);
  const status = await client.readStatus();
  assert.equal(status.brand, "Delux");
  assert.equal(status.name, "Delux M800 Pro");
  assert.equal(deviceBrand(client), "Delux");
  assert.deepEqual(status.firmware, ["M802"]);
  assert.equal(status.batteryPercent, 100);
  assert.equal(status.batteryState, "Charging");
  assert.equal(status.dpi, 800);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.liftOffDistance, "High");
  assert.equal(status.debounceMs, 12);
  assert.equal(status.sleepTimeout, 360);
  assert.equal(status.activeDpiStage, 1);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400]);
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "High"]);
  assert.equal(status.ui?.family, "delux-m800-pro");
  assert.equal(status.ui?.valuesVerified, false);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(typeof client.setLiftOffDistance, "function");
  assert.equal(typeof client.setDebounceTime, "function");
  assert.equal(typeof client.setSleepTimeout, "function");
  assert.equal(typeof client.setDpiStageValue, "function");
  assert.equal(typeof client.setDpiStageColor, "function");
  assert.equal(typeof client.setLighting, "function");
  assert.equal(status.lighting?.zone, "Mouse");
  assert.equal(status.lighting?.writeOnly, true);
  assert.equal(status.dpiStageColors?.length, 5);
  assert.deepEqual(client.getDpiOptions(), KMART_PAW3370_DPI_VALUES);
  assert.deepEqual(status.ui?.dpiStageEditor?.dpiValues, KMART_PAW3370_DPI_VALUES);

  // Kmart M3612 must never gain M802-only methods.
  const kmartClient = new KmartHidClient(device().hid);
  await kmartClient.readStatus();
  assert.equal(deviceBrand(kmartClient), "Kmart");
  assert.equal(kmartClient.setLiftOffDistance, undefined);
  assert.equal(kmartClient.setDebounceTime, undefined);
  assert.equal(kmartClient.setSleepTimeout, undefined);
  assert.equal(kmartClient.setLighting, undefined);
  assert.equal(kmartClient.setDpiStageColor, undefined);
});

test("Delux M800 Pro PAW3370 DPI codec encodes 50-10000 step 50 and 10100-19000 step 100", () => {
  assert.equal(kmartPaw3370DpiCode(50), 0);
  assert.equal(kmartPaw3370DpiCode(400), 7);
  assert.equal(kmartPaw3370DpiCode(800), 15);
  assert.equal(kmartPaw3370DpiCode(10_000), 199);
  assert.equal(kmartPaw3370DpiCode(10_100), 200);
  assert.equal(kmartPaw3370DpiCode(19_000), 289);
  assert.throws(() => kmartPaw3370DpiCode(25), RangeError);
  assert.throws(() => kmartPaw3370DpiCode(10_050), RangeError);
  assert.throws(() => kmartPaw3370DpiCode(19_100), RangeError);

  const data = kmartDpiStagesData([400, 800, 1600, 3200, 6400], 1, 5, KMART_SENSOR_PAW3370);
  assert.deepEqual(data.slice(0, 12), [0x25, 0x1f, 7, 0, 15, 0, 31, 0, 63, 0, 127, 0]);
  assert.deepEqual(kmartLiftOffData("Low"), [1]);
  assert.deepEqual(kmartLiftOffData("High"), [2]);
  assert.deepEqual(kmartDebounceData(12), [12]);
  assert.throws(() => kmartDebounceData(5), RangeError);
  assert.throws(() => kmartDebounceData(32), RangeError);
  assert.deepEqual(kmartSleepData(300), [5, 0]);
  assert.throws(() => kmartSleepData(120), RangeError);
  assert.throws(() => kmartSleepData(660), RangeError);

  assert.deepEqual(kmartDpiColorsData(["#ff0000", "#00ff00"]).slice(0, 9), [255, 0, 0, 0, 255, 0, 255, 255, 255]);
  assert.deepEqual(kmartLightingData({ mode: "Off", brightness: 100, speed: 2 }), [0, 0x42]);
  assert.deepEqual(kmartLightingData({ mode: "Static", color: "#112233", brightness: 75, speed: 1 }), [3, 0x31, 0x11, 0x22, 0x33]);
  assert.deepEqual(kmartLightingData({ mode: "Breathing single", color: "#00ff80", brightness: 50, speed: 3 }), [2, 0x23, 1, 0x00, 0xff, 0x80]);
  assert.deepEqual(kmartLightingData({ mode: "Cycling", brightness: 100, speed: 2 }), [1, 0x42, 0]);
  assert.deepEqual(kmartLightingData({ mode: "Wave", brightness: 25, speed: 1 }), [9, 0x11]);
});

test("Delux M800 Pro writes DPI stages, polling rate, LOD, debounce, and sleep", async () => {
  const { hid, writes } = m800ProDevice();
  const client = new KmartHidClient(hid);
  await client.readStatus();

  assert.equal(await client.setPollingRate(500), 500);
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.pollingInterval && report[6] === 2));
  assert.equal((await client.readStatus()).pollingRateHz, 500);

  assert.equal(await client.setDpiStageValue!(1, 1250), 1250);
  const dpiWrite = writes.find((report) => report[1] === KMART_COMMAND.dpiStages)!;
  assert.deepEqual([...dpiWrite.slice(4, 16)], [1, 18, 0x25, 0x1f, 7, 0, 24, 0, 31, 0, 63, 0]);
  assert.equal((await client.readStatus()).dpi, 1250);

  await assert.rejects(client.setDpiStageValue!(1, 10_050), RangeError);
  assert.equal(writes.filter((report) => report[1] === KMART_COMMAND.dpiStages).length, 1);
  assert.equal(await client.setDpiStageValue!(1, 10_100), 10_100);
  assert.equal((await client.readStatus()).dpi, 10_100);

  assert.equal(await client.setActiveDpiStage!(2), 2);
  assert.equal((await client.readStatus()).activeDpiStage, 2);

  assert.equal(await client.setDpiStageCount!(4), 4);
  assert.equal((await client.readStatus()).dpiStages?.length, 4);

  assert.equal(await client.setLiftOffDistance!("Low"), "Low");
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.liftOff && report[5] === 1 && report[6] === 1));

  assert.equal(await client.setDebounceTime!(8), 8);
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.debounce && report[5] === 1 && report[6] === 8));

  assert.equal(await client.setSleepTimeout!(360), 360);
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.power && report[5] === 2 && report[6] === 6 && report[7] === 0));

  assert.equal(await client.setDpiStageColor!(1, "#00FF80"), "#00ff80");
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.dpiColors && report[5] === 24 && report[9] === 0x00 && report[10] === 0xff && report[11] === 0x80));

  const lit = await client.setLighting!({ mode: "Static", color: "#123456", brightness: 75, speed: 2 });
  assert.equal(lit.mode, "Static");
  assert.equal(lit.color, "#123456");
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.lighting && report[5] === 5 && report[6] === 3 && report[7] === 0x32 && report[8] === 0x12 && report[9] === 0x34 && report[10] === 0x56));

  const after = await client.readStatus();
  assert.equal(after.liftOffDistance, "Low");
  assert.equal(after.debounceMs, 8);
  assert.equal(after.sleepTimeout, 360);
  assert.equal(after.dpiStageColors?.[1], "#00ff80");
  assert.equal(after.lighting?.mode, "Static");
  assert.equal(after.lighting?.color, "#123456");
  assert.equal(after.lighting?.brightness, 75);
});

test("Delux M800 Pro keeps its last valid color when a lighting mode ignores color", async () => {
  const { hid, writes } = m800ProDevice();
  const client = new KmartHidClient(hid);
  await client.readStatus();

  await client.setLighting!({ mode: "Static", color: " 12AB56 " });
  const cycling = await client.setLighting!({ mode: "Cycling", color: "invalid" });
  assert.equal(cycling.mode, "Cycling");
  assert.equal(cycling.color, "#12ab56");

  const breathing = await client.setLighting!({ mode: "Breathing single" });
  assert.equal(breathing.color, "#12ab56");
  const lightingWrite = writes.filter((report) => report[1] === KMART_COMMAND.lighting).at(-1)!;
  assert.deepEqual([...lightingWrite.slice(9, 12)], [0x12, 0xab, 0x56]);
});

test("Delux M800 Pro button remapping enforces left-click guard, resets defaults, and encodes macros", async () => {
  const { hid, writes } = m800ProDevice();
  const client = new KmartHidClient(hid);
  const initial = await client.readStatus();
  assert.equal(initial.buttonMappings?.Left, "Left click");
  assert.equal(initial.buttonMappings?.DPI, "DPI cycle");
  assert.ok((initial.buttonOptions?.length ?? 0) >= 20);

  // Refuses removing Left click from all buttons.
  await assert.rejects(() => client.setButtonMapping!("Left", "Disabled"), /Keep Left click/);

  // First non-left-click remap anchors Left click on hardware first (index 0 -> 0x10 0x01 0x00),
  // then remaps Forward (index 4 -> Play / Pause 0x80 0xcd 0x00).
  const beforeFirstRemap = writes.length;
  assert.equal(await client.setButtonMapping!("Forward", "Play / Pause"), "Play / Pause");
  const firstRemapButtons = writes.slice(beforeFirstRemap).filter((report) => report[1] === KMART_COMMAND.buttons);
  assert.equal(firstRemapButtons.length, 2);
  assert.deepEqual([...firstRemapButtons[0]!.slice(5, 10)], [4, 0, 0x10, 0x01, 0x00]);
  assert.deepEqual([...firstRemapButtons[1]!.slice(5, 10)], [4, 4, 0x80, 0xcd, 0x00]);
  assert.equal((await client.readStatus()).buttonMappings?.Forward, "Play / Pause");

  // Once Left click is hardware-confirmed on Left, subsequent remaps only write the target button.
  const beforeSecondRemap = writes.length;
  assert.equal(await client.setButtonMapping!("Back", "Mute"), "Mute");
  const secondRemapButtons = writes.slice(beforeSecondRemap).filter((report) => report[1] === KMART_COMMAND.buttons);
  assert.equal(secondRemapButtons.length, 1);
  assert.deepEqual([...secondRemapButtons[0]!.slice(5, 10)], [4, 3, 0x80, 0xe2, 0x00]);

  // Reset restores all 6 factory buttons.
  const beforeReset = writes.length;
  await client.resetButtonMappings!();
  const resetWrites = writes.slice(beforeReset).filter((report) => report[1] === KMART_COMMAND.buttons);
  assert.equal(resetWrites.length, 6);
  assert.equal((await client.readStatus()).buttonMappings?.Forward, "Forward");

  // Codec: button & macro chunks (10 events = 30 bytes -> 2 chunks: 0x02 and 0x12).
  assert.deepEqual(kmartButtonMappingData(0, [0x10, 0x01, 0x00]), [0, 0x10, 0x01, 0x00]);
  assert.deepEqual(kmartMacroButtonAction(3, 2), [0x90, 0x23, 2]);
  const events = Array.from({ length: 10 }, (_, i) => ({
    kind: 3 as const,
    release: i % 2 === 1,
    delayMs: 25,
    code: 0x04,
  }));
  const chunks = kmartMacroChunks(2, events);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0]!.chunk, 0x02);
  assert.equal(chunks[0]!.data.length, 26);
  assert.equal(chunks[0]!.data[0], 2);
  assert.equal(chunks[1]!.chunk, 0x12);
  assert.equal(chunks[1]!.data.length, 6);
  await client.setM802Macro!(2, events);
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.macro && report[4] === 0x02 && report[5] === 26));
  assert.ok(writes.some((report) => report[1] === KMART_COMMAND.macro && report[4] === 0x12 && report[5] === 6));
});

test("Delux M800 Pro refuses writes when asleep or over unverified wired PID", async () => {
  const wired = m800ProDevice({ productId: 0x5b2e });
  const wiredClient = new KmartHidClient(wired.hid);
  const wiredStatus = await wiredClient.readStatus();
  assert.equal(wiredStatus.brand, "Delux");
  assert.equal(wiredStatus.connectionType, "Wired");
  assert.equal(wiredStatus.ui?.settingsReady, false);
  await assert.rejects(() => wiredClient.setPollingRate(1000), /not verified yet/);
  await assert.rejects(() => wiredClient.setLiftOffDistance!("Low"), /not verified yet/);

  const asleep = m800ProDevice({ asleep: true });
  const asleepClient = new KmartHidClient(asleep.hid);
  await asleepClient.readStatus();
  await assert.rejects(() => asleepClient.setDebounceTime!(8), /asleep/);
  await assert.rejects(() => asleepClient.setSleepTimeout!(300), /asleep/);
});

test("Delux M800 Pro suppresses stale DPI and stages after a DPI write fails confirmation", async () => {
  const fake = m800ProDevice();
  const client = new KmartHidClient(fake.hid);
  await client.readStatus();
  await client.setDpi(1200);
  assert.equal((await client.readStatus()).dpi, 1200);

  const receive = fake.hid.receiveFeatureReport.bind(fake.hid);
  let failNext = false;
  (fake.hid as unknown as { receiveFeatureReport: typeof receive }).receiveFeatureReport = async (id) => {
    if (failNext) { failNext = false; throw new Error("unplugged"); }
    return receive(id);
  };
  const send = fake.hid.sendFeatureReport.bind(fake.hid);
  (fake.hid as unknown as { sendFeatureReport: typeof send }).sendFeatureReport = async (id, data) => {
    await send(id, data);
    if (new Uint8Array(data as ArrayBuffer)[1] === KMART_COMMAND.dpiStages) failNext = true;
  };

  await assert.rejects(() => client.setDpi(1600), /unplugged/);
  const uncertain = await client.readStatus();
  assert.equal(uncertain.dpi, 0, "stale DPI must not be reported after failed confirmation");
  assert.equal(uncertain.dpiStages, undefined, "stale stage table must not be reported after failed confirmation");
  assert.match(uncertain.ui?.statusNote ?? "", /could not be confirmed/);

  // A subsequent confirmed write restores known stages.
  (fake.hid as unknown as { sendFeatureReport: typeof send }).sendFeatureReport = send;
  await client.setDpi(1600);
  const recovered = await client.readStatus();
  assert.equal(recovered.dpi, 1600);
  assert.equal(recovered.dpiStages?.[1], 1600);
});

test("Delux M800 Pro keeps button cache and left-click guard consistent after partial reset failure", async () => {
  const fake = m800ProDevice();
  const client = new KmartHidClient(fake.hid);
  await client.readStatus();

  // Move Left click onto Right, then disable Left.
  await client.setButtonMapping!("Right", "Left click");
  await client.setButtonMapping!("Left", "Disabled");
  assert.equal((await client.readStatus()).buttonMappings?.Left, "Disabled");
  assert.equal((await client.readStatus()).buttonMappings?.Right, "Left click");

  // Simulate reset restoring Left (0) and Right (1), then failing on Middle (2).
  const send = fake.hid.sendFeatureReport.bind(fake.hid);
  (fake.hid as unknown as { sendFeatureReport: typeof send }).sendFeatureReport = async (id, data) => {
    const bytes = new Uint8Array(data as ArrayBuffer);
    if (bytes[1] === KMART_COMMAND.buttons && bytes[6] === 2) {
      throw new Error("radio drop");
    }
    return send(id, data);
  };
  await assert.rejects(() => client.resetButtonMappings!(), /radio drop/);

  // Cache already reflects restored Left and Right; disabling Left must now be refused.
  (fake.hid as unknown as { sendFeatureReport: typeof send }).sendFeatureReport = send;
  const partial = await client.readStatus();
  assert.equal(partial.buttonMappings?.Left, "Left click");
  assert.equal(partial.buttonMappings?.Right, "Right click");
  await assert.rejects(() => client.setButtonMapping!("Left", "Disabled"), /Keep Left click/);
});

test("INPHIC IN9 (M9094) decodes captured offline and online status replies", () => {
  const frame10 = Uint8Array.from([
    0x0c, 0x01, 0x20, 0x00, 0x1b, 0x01, 0x10, 0x00, 0x4d, 0x39, 0x30, 0x39, 0x34, 0x01, 0x00, 0x25,
    0x36, 0xff, 0x49, 0x00, 0xff, 0x00, 0x00, 0x00, 0xaa, 0xca, 0x62, 0x38, 0xff, 0xc7, 0x67, 0x09, 0x6d,
  ]);
  const offline = kmartDecodeStatus(frame10);
  assert.equal(offline.modelTag, "M909");
  assert.equal(offline.firmwareTag, "M9094");
  assert.equal(offline.sensor, KMART_SENSOR_PMW3325);
  assert.equal(offline.activeStage, 2);
  assert.equal(offline.enabledStageCount, 6);
  assert.equal(offline.pollingRateHz, null);
  assert.equal(offline.batteryPercent, 73);
  assert.equal(offline.chargeState, 0);
  assert.equal(offline.linked, false);

  const frame42 = Uint8Array.from(frame10);
  frame42[4] = 0x2a;
  frame42[21] = 0x01;
  const online = kmartDecodeStatus(frame42);
  assert.equal(online.linked, true);
  assert.equal(online.firmwareTag, "M9094");
});

test("INPHIC IN9 codec reproduces captured wire frames byte-for-byte", () => {
  const hex = (bytes: Uint8Array) => [0x0c, ...bytes].map((b) => b.toString(16).padStart(2, "0")).join(" ");

  // Frame 7: Status query
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.status, 0x1b)),
    "0c 01 20 00 1b 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  // Frames 11, 13, 15, 17: Polling rates 1000 / 250 / 125 / 500 Hz
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.pollingInterval, 0x1c, [0x01], true)),
    "0c 01 07 00 1c 01 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.pollingInterval, 0x1d, [0x04], true)),
    "0c 01 07 00 1d 01 01 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.pollingInterval, 0x1e, [0x08], true)),
    "0c 01 07 00 1e 01 01 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.pollingInterval, 0x1f, [0x02], true)),
    "0c 01 07 00 1f 01 01 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  // Frames 19, 21: Motion wake off / on
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.motionWakeup, 0x20, kmartMotionWakeData(false), true)),
    "0c 01 0c 00 20 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.motionWakeup, 0x21, kmartMotionWakeData(true), true)),
    "0c 01 0c 00 21 01 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  // Frames 23, 25: 6-minute sleep with lights-off-while-moving on / off
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.power, 0x22, kmartSleepData(360, true), true)),
    "0c 01 0b 00 22 01 02 06 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.power, 0x23, kmartSleepData(360, false), true)),
    "0c 01 0b 00 23 01 02 06 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  // Frames 27, 29: Disable / enable DPI stage 6
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.dpiStages, 0x24, kmartDpiStagesData(KMART_IN9_DEFAULT_STAGES, 2, 5, KMART_SENSOR_PMW3325), true)),
    "0c 01 05 00 24 01 12 35 1f 07 00 0f 00 17 00 1f 00 34 00 3b 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.dpiStages, 0x25, kmartDpiStagesData(KMART_IN9_DEFAULT_STAGES, 2, 6, KMART_SENSOR_PMW3325), true)),
    "0c 01 05 00 25 01 12 36 3f 07 00 0f 00 17 00 1f 00 34 00 3b 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  // Frames 31, 33, 35, 37: Static, Neon, Off, Breathing
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.lighting, 0x26, kmartIn9LightingData({ mode: "Static", color: "#ff00ff", brightness: 100, speed: 2 }), true)),
    "0c 01 08 00 26 01 05 03 42 ff 00 ff 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.lighting, 0x27, kmartIn9LightingData({ mode: "Neon", brightness: 50, speed: 2 }), true)),
    "0c 01 08 00 27 01 02 04 22 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.lighting, 0x28, kmartIn9LightingData({ mode: "Off", brightness: 50, speed: 2 }), true)),
    "0c 01 08 00 28 01 02 00 22 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.lighting, 0x29, kmartIn9LightingData({ mode: "Breathing Loop", brightness: 50, speed: 2 }), true)),
    "0c 01 08 00 29 01 18 02 22 07 ff 00 00 00 ff 00 00 00 ff 00 ff ff ff ff 00 ff 00 ff ff ff ff 00 00",
  );
  // Frames 51, 53: Rear side button (wire index 3) -> Forward / Back
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.buttons, 0x2d, kmartButtonMappingData(3, kmartM802ButtonActionCode("Forward")!), true)),
    "0c 01 04 00 2d 01 04 03 10 10 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.buttons, 0x2e, kmartButtonMappingData(3, kmartM802ButtonActionCode("Back")!), true)),
    "0c 01 04 00 2e 01 04 03 10 08 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  // Frames 55, 57: DPI stage 1 indicator green / red
  const greenFirst = ["#00ff00", ...KMART_IN9_DEFAULT_DPI_COLORS.slice(1)];
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.dpiColors, 0x2f, kmartDpiColorsData(greenFirst), true)),
    "0c 01 06 00 2f 01 18 00 ff 00 00 00 ff 00 ff 00 ff ff 00 00 ff ff ff 00 ff ff ff ff ff ff ff 00 00",
  );
  assert.equal(
    hex(kmartRequest(KMART_COMMAND.dpiColors, 0x30, kmartDpiColorsData(KMART_IN9_DEFAULT_DPI_COLORS), true)),
    "0c 01 06 00 30 01 18 ff 00 00 00 00 ff 00 ff 00 ff ff 00 00 ff ff ff 00 ff ff ff ff ff ff ff 00 00",
  );
});

test("INPHIC IN9 (M9094) driver exposes verified controls and gates binary-only features", async () => {
  const { hid, writes } = inphicIn9Device();
  const client = new KmartHidClient(hid);
  const status = await client.readStatus();
  assert.equal(status.brand, "INPHIC");
  assert.equal(status.name, "INPHIC IN9");
  assert.equal(deviceBrand(client), "INPHIC");
  assert.equal(status.batteryPercent, 73);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.activeDpiStage, 2);
  assert.deepEqual(status.dpiStages, [...KMART_IN9_DEFAULT_STAGES]);
  assert.deepEqual(status.dpiStageColors, [...KMART_IN9_DEFAULT_DPI_COLORS]);
  assert.equal(status.ui?.family, "inphic-in9");
  assert.equal(status.ui?.valuesVerified, false);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.lighting?.mode, null, "lighting mode stays unknown until written");

  // Binary-only features remain gated out until hardware-verified.
  assert.equal(client.setLiftOffDistance, undefined);
  assert.equal(client.setDebounceTime, undefined);
  assert.equal(client.setSleepTimeout, undefined);
  assert.equal(client.setM802Macro, undefined);

  // Verified controls work on the 2.4 GHz receiver.
  assert.equal(await client.setPollingRate(1000), 1000);
  assert.equal((await client.readStatus()).pollingRateHz, 1000);
  assert.equal(await client.setDpiStageCount!(5), 5);
  assert.equal(await client.setDpiStageColor!(0, "#00ff00"), "#00ff00");
  assert.equal(await client.setButtonMapping!("Back", "Forward"), "Forward");
  assert.equal(await client.setMotionWake!(false), false);
  assert.equal(await client.setLightsOffWhileMoving!(true), true);
  const lit = await client.setLighting!({ mode: "Static", color: "#ff00ff", brightness: 100, speed: 2 });
  assert.equal(lit.mode, "Static");
  assert.equal(lit.color, "#ff00ff");

  assert.ok(writes.some((r) => r[1] === KMART_COMMAND.pollingInterval && r[6] === 0x01));
  assert.ok(writes.some((r) => r[1] === KMART_COMMAND.dpiStages && r[6] === 0x35 && r[7] === 0x1f));
  assert.ok(writes.some((r) => r[1] === KMART_COMMAND.buttons && r[6] === 0x03 && r[7] === 0x10 && r[8] === 0x10));
  assert.ok(writes.some((r) => r[1] === KMART_COMMAND.motionWakeup && r[6] === 0x00));
  assert.ok(writes.some((r) => r[1] === KMART_COMMAND.power && r[6] === 0x06 && r[7] === 0x01));
});

test("INPHIC IN9 requires exact M9094 signature and keeps wired PID read-only", async () => {
  // Non-matching 5th byte ("M9095") must not be misidentified as INPHIC IN9.
  const other = device({ modelTag: [0x4d, 0x39, 0x30, 0x39, 0x35], interval: 2 });
  const otherClient = new KmartHidClient(other.hid);
  const otherStatus = await otherClient.readStatus();
  assert.equal(otherStatus.brand, "Kmart");
  assert.equal(otherClient.setMotionWake, undefined);

  // Wired PID 248a:5b2e remains read-only.
  const wired = inphicIn9Device({ productId: 0x5b2e });
  const wiredClient = new KmartHidClient(wired.hid);
  const wiredStatus = await wiredClient.readStatus();
  assert.equal(wiredStatus.brand, "INPHIC");
  assert.equal(wiredStatus.connectionType, "Wired");
  assert.equal(wiredStatus.ui?.settingsReady, false);
  await assert.rejects(() => wiredClient.setPollingRate(1000), /not verified yet/);
});

test("KmartHidClient retries when a duplicate sequence returns an unprocessed status echo", async () => {
  const base = inphicIn9Device();
  const seenSeqs: number[] = [];
  const origSend = base.hid.sendFeatureReport.bind(base.hid);
  const origRecv = base.hid.receiveFeatureReport.bind(base.hid);
  let lastEcho: Uint8Array | null = null;
  base.hid.sendFeatureReport = async (reportId: number, data: BufferSource) => {
    const bytes = new Uint8Array(data as ArrayBuffer);
    seenSeqs.push(bytes[3]!);
    if (bytes[1] === KMART_COMMAND.status && bytes[3] === 1) {
      // Simulate the receiver ignoring a duplicate seq=1 and echoing the request.
      lastEcho = new Uint8Array(bytes);
      return;
    }
    lastEcho = null;
    await origSend(reportId, data);
  };
  base.hid.receiveFeatureReport = async (reportId: number) => {
    if (lastEcho) {
      const reply = new Uint8Array(33);
      reply[0] = reportId;
      reply.set(lastEcho, 1);
      return new DataView(reply.buffer);
    }
    return origRecv(reportId);
  };

  const client = new KmartHidClient(base.hid);
  const status = await client.readStatus();
  assert.deepEqual(seenSeqs, [1, 2]);
  assert.equal(status.brand, "INPHIC");
  assert.equal(status.name, "INPHIC IN9");
});

function soraDevice(options: Parameters<typeof device>[0] = {}) {
  return device({
    modelTag: [0x4d, 0x31, 0x30, 0x38, 0x27], // "M108" + 0x27 captured on the original Ninjutso Sora
    sensor: 0x95,
    stageByte: 0x01,
    interval: 0xff,
    battery: 0x37,
    ...options,
  });
}

test("Ninjutso Sora V1 (M108) decodes the captured status reply", () => {
  const status = kmartDecodeStatus(Uint8Array.from([
    0x0c, 0x01, 0x20, 0x00, 0x51, 0x01, 0x10, 0x00, 0x4d, 0x31, 0x30, 0x38, 0x27, 0x01, 0x00, 0x95, 0x01,
    0xff, 0x37, 0x00, 0xff, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]));
  assert.equal(status.modelTag, "M108");
  assert.equal(status.firmwareTag, "M108");
  assert.equal(status.sensor, 0x95);
  assert.equal(status.linked, true);
  assert.equal(status.batteryPercent, 55);
  assert.equal(status.chargeState, 0);
  assert.equal(status.pollingRateHz, null);
  // The high nibble is empty, so this is stage 1 with an unreported stage count.
  assert.equal(status.activeStage, 0);
  assert.equal(status.enabledStageCount, 0);
});

test("Ninjutso Sora V1 reads battery and link, and shows no DPI or polling rate it was not told", async () => {
  const client = new KmartHidClient(soraDevice().hid);
  const status = await client.readStatus();
  assert.equal(deviceBrand(client), "Ninjutso");
  assert.equal(status.name, "Ninjutso Sora");
  assert.equal(status.batteryPercent, 55);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.dpi, 0);
  assert.equal(status.dpiStages, undefined);
  assert.equal(status.pollingRateHz, 0);
  assert.equal(status.ui?.valuesVerified, false);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.buttonMappings?.Left, "Left click");
  assert.equal(status.buttonOptions?.includes("Macro 15"), true);
  assert.equal(status.leobogMacros?.length, 15);
  // Lighting writes showed no effect on hardware: the LED only signals charging, power-on and DPI stages.
  assert.equal(client.setLighting, undefined);
  assert.equal(status.lighting, undefined);
  assert.equal(status.buttonOptions?.includes("Lighting switch"), false);

  const asleep = await new KmartHidClient(soraDevice({ asleep: true }).hid).readStatus();
  assert.equal(asleep.batteryPercent, null);
  assert.equal(asleep.ui?.settingsReady, false);
});

test("Ninjutso Sora V1 hides the fixed 100% it reports while charging over the cable", async () => {
  // Captured on 248a:5b2e: battery 0x64, charge state 1.
  const cable = await new KmartHidClient(
    soraDevice({ productId: 0x5b2e, stageByte: 0x11, battery: 0x64, chargeState: 1 }).hid,
  ).readStatus();
  assert.equal(cable.name, "Ninjutso Sora");
  assert.equal(cable.connectionType, "Wired");
  assert.equal(cable.batteryState, "Charging");
  assert.equal(cable.batteryPercent, null);
  assert.equal(cable.ui?.settingsReady, true);
});

test("Ninjutso Sora V1 writes the frames verified on hardware", async () => {
  const { hid, writes } = soraDevice({ stageByte: 0x11 });
  const client = new KmartHidClient(hid);
  await client.readStatus();
  const last = (command: number) => [...writes.filter((report) => report[1] === command).at(-1)!.slice(4, 24)];
  const frame = (...bytes: number[]) => [...bytes, ...new Array<number>(20 - bytes.length).fill(0)];

  await client.setDpi(1200);
  assert.deepEqual(last(KMART_COMMAND.dpiStages), frame(1, 18, 0x11, 0x01, 0x17, 0, 0x0f, 0, 0x1f, 0, 0x3f, 0));
  await client.setDpiStageCount!(4);
  await client.setDpiStageValue!(3, 26_000);
  await client.setActiveDpiStage!(2);
  assert.deepEqual(last(KMART_COMMAND.dpiStages), frame(1, 18, 0x34, 0x0f, 0x17, 0, 0x0f, 0, 0x1f, 0, 0x07, 0x02));
  await client.setPollingRate(500);
  assert.deepEqual(last(KMART_COMMAND.pollingInterval), frame(1, 1, 2));
  await client.setLiftOffDistance!("High");
  assert.deepEqual(last(KMART_COMMAND.liftOff), frame(1, 2, 2, 0));
  await client.setDebounceTime!(10);
  assert.deepEqual(last(KMART_COMMAND.debounce), frame(1, 1, 10));
  await client.setSleepTimeout!(240);
  assert.deepEqual(last(KMART_COMMAND.power), frame(1, 2, 4, 0));

  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1200, 800, 1600, 26_000]);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.liftOffDistance, "High");
  assert.equal(status.debounceMs, 10);
  assert.equal(status.sleepTimeout, 240);
});

test("Ninjutso Sora V1 rejects out-of-range values and a sleeping mouse", async () => {
  const { hid, writes } = soraDevice();
  const client = new KmartHidClient(hid);
  await client.readStatus();
  await assert.rejects(() => client.setDpi(26_050), RangeError);
  await assert.rejects(() => client.setDpiStageCount!(5), /1–4 DPI stages/);
  await assert.rejects(() => client.setDebounceTime!(18), RangeError);
  await assert.rejects(() => client.setSleepTimeout!(60), RangeError);
  assert.equal(writes.some((report) => report[4] === 1), false);

  const fake = soraDevice({ asleep: true });
  const asleep = new KmartHidClient(fake.hid);
  await asleep.readStatus();
  await assert.rejects(() => asleep.setPollingRate(1000), /asleep/);
  await assert.rejects(() => asleep.setLiftOffDistance!("Low"), /asleep/);
  await assert.rejects(() => asleep.setButtonMapping!("Back", "Mute"), /asleep/);
  assert.equal(fake.writes.some((report) => report[4] === 1), false);
});

test("Ninjutso Sora V1 accepts writes over the cable, even before the first status read", async () => {
  const { hid, writes } = soraDevice({ productId: 0x5b2e, stageByte: 0x11, battery: 0x64, chargeState: 1 });
  const client = new KmartHidClient(hid);
  assert.equal(await client.setPollingRate(1000), 1000);
  assert.equal(await client.setDpi(1200), 1200);
  assert.equal(await client.setButtonMapping!("Forward", "Forward"), "Forward");
  assert.equal(writes.filter((report) => report[4] === 1).at(-1)![1], KMART_COMMAND.buttons);
});

test("Ninjutso Sora V1 follows a stage changed with the mouse's own DPI button", async () => {
  // Captured after DPI button presses: the low nibble alone holds the stage, 1-based.
  for (const [stageByte, stage] of [[0x01, 0], [0x02, 1], [0x03, 2], [0x04, 3]] as const) {
    const status = kmartDecodeStatus(Uint8Array.from([
      0x01, 0x20, 0x00, 0x51, 0x01, 0x10, 0x00, 0x4d, 0x31, 0x30, 0x38, 0x27, 0x01, 0x00, 0x95, stageByte, 0xff, 0x37, 0x00, 0xff, 0x01,
    ]));
    assert.deepEqual([status.activeStage, status.enabledStageCount], [stage, 0]);
  }

  const { hid, writes } = soraDevice({ stageByte: 0x13 });
  const client = new KmartHidClient(hid);
  await client.setDpi(1200);
  // The user presses the DPI button: stage 2 of the three known stages.
  const receive = hid.receiveFeatureReport.bind(hid);
  hid.receiveFeatureReport = async (reportId) => {
    const reply = await receive(reportId);
    if (reply.getUint8(16) === 0x13) reply.setUint8(16, 0x02);
    return reply;
  };
  const status = await client.readStatus();
  assert.equal(status.activeDpiStage, 1);
  assert.equal(status.dpi, 800);
  assert.equal(status.dpiStages?.length, 3);
  await client.setDpi(1000);
  assert.equal(writes.filter((report) => report[1] === KMART_COMMAND.dpiStages).at(-1)![6], 0x23);
});

test("Ninjutso Sora V1 writes DPI stage colours, seeding the rest from the vendor defaults", async () => {
  const { hid, writes } = soraDevice({ stageByte: 0x14 });
  const client = new KmartHidClient(hid);
  await client.setDpi(800);
  assert.equal(await client.setDpiStageColor!(1, "#00FFFF"), "#00ffff");
  assert.deepEqual([...writes.at(-1)!.slice(4, 30)], [1, 24,
    0xff, 0, 0, 0, 0xff, 0xff, 0, 0, 0xff, 0, 0xff, 0, 0xff, 0xff, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  assert.deepEqual((await client.readStatus()).dpiStageColors, ["#ff0000", "#00ffff", "#0000ff", "#00ff00"]);
  await assert.rejects(() => client.setDpiStageColor!(4, "#ffffff"), /Invalid DPI stage 5/);
});

test("Ninjutso Sora V1 maps buttons and keeps a left click", async () => {
  const { hid, writes } = soraDevice({ stageByte: 0x11 });
  const client = new KmartHidClient(hid);
  await client.readStatus();
  const buttons = () => writes.filter((report) => report[1] === KMART_COMMAND.buttons).map((report) => [...report.slice(6, 10)]);
  await client.setButtonMapping!("Back", "Mute");
  await client.setButtonMapping!("Forward", "Macro 3");
  // The first remap anchors Left click on the left button.
  assert.deepEqual(buttons(), [[0, 0x10, 1, 0], [3, 0x80, 0xe2, 0], [4, 0x90, 0x23, 1]]);
  assert.equal((await client.readStatus()).buttonMappings?.Forward, "Macro 3");
  await assert.rejects(() => client.setButtonMapping!("Left", "Disabled"), /Keep Left click/);
  await assert.rejects(() => client.setButtonMapping!("Back", "Lighting switch"), /Unsupported Ninjutso Sora button action/);
  await client.resetButtonMappings!();
  assert.deepEqual(buttons().slice(-6), [
    [0, 0x10, 1, 0], [1, 0x10, 2, 0], [2, 0x10, 4, 0], [3, 0x10, 8, 0], [4, 0x10, 0x10, 0], [5, 0x40, 1, 0],
  ]);
});

test("Ninjutso Sora V1 plays a macro a set number of times, while held or until any key", async () => {
  const { hid, writes } = soraDevice({ stageByte: 0x11 });
  const client = new KmartHidClient(hid);
  await client.readStatus();
  const buttons = () => writes.filter((report) => report[1] === KMART_COMMAND.buttons).map((report) => [...report.slice(6, 10)]);
  // Not bound yet: nothing to write, but the next binding uses it.
  await client.setMacroPlayback!(0, { mode: "whileHeld" });
  assert.deepEqual(buttons(), []);
  await client.setButtonMapping!("Back", "Macro 1");
  assert.deepEqual(buttons().at(-1), [3, 0x90, 0x11, 0], "same bytes as the vendor profile");
  await client.setMacroPlayback!(0, { mode: "untilAnyKey" });
  assert.deepEqual(buttons().at(-1), [3, 0x90, 0x41, 0]);
  await client.setMacroPlayback!(0, { mode: "count", count: 30 });
  assert.deepEqual(buttons().at(-1), [3, 0x90, 0x21, 30]);
  assert.deepEqual((await client.readStatus()).macroPlayback?.slice(0, 2), [{ mode: "count", count: 30 }, null]);
  const sent = writes.length;
  await assert.rejects(() => client.setMacroPlayback!(0, { mode: "count", count: 0 }), RangeError);
  await assert.rejects(() => client.setMacroPlayback!(15, { mode: "whileHeld" }), RangeError);
  await assert.rejects(() => client.setMacroPlayback!(0, { mode: "forever" } as never), /Unsupported macro playback mode/);
  assert.equal(writes.length, sent);
  // Binding a slot without a chosen playback plays it once.
  await client.setButtonMapping!("Forward", "Macro 2");
  assert.deepEqual(buttons().at(-1), [4, 0x90, 0x22, 1]);
  assert.deepEqual((await client.readStatus()).macroPlayback?.[1], { mode: "count", count: 1 });
});

test("Ninjutso Sora V1 keeps a left click and forgets a playback that only reached some buttons", async () => {
  let failAt = Infinity;
  const { hid, writes } = soraDevice({ stageByte: 0x11, onSend: async () => {
    const report = writes.at(-1)!;
    if (report[1] === KMART_COMMAND.buttons && report[6] === failAt) throw new Error("Write failed.");
  } });
  const source = new KmartHidClient(hid);
  await source.readStatus();
  await source.setMacroPlayback!(0, { mode: "whileHeld" });
  await source.setButtonMapping!("Back", "Macro 1");
  await source.setButtonMapping!("Forward", "Macro 1");
  failAt = 4;
  await assert.rejects(() => source.setMacroPlayback!(0, { mode: "untilAnyKey" }), /Write failed/);
  assert.equal((await source.readStatus()).macroPlayback?.[0], null);
  failAt = Infinity;
  await source.setMacroPlayback!(0, { mode: "untilAnyKey" });
  const saved = (await source.readStatus()).savedSettings!;
  assert.deepEqual(JSON.parse(saved).playback.slice(0, 2), [{ mode: "untilAnyKey" }, null]);

  // A remembered mapping is not proof of a left click, so a new session writes one first.
  await withLocalStorage(async (store) => {
    store.set("openmouse-ninjutso-sora-m108-v1", saved);
    const next = soraDevice({ stageByte: 0x11 });
    const client = new KmartHidClient(next.hid);
    await client.readStatus();
    await client.setMacroPlayback!(0, { mode: "whileHeld" });
    assert.deepEqual(next.writes.filter((report) => report[1] === KMART_COMMAND.buttons).map((report) => report[6]), [0, 3, 4]);
  });
});

test("Ninjutso Sora V1 uploads macros and refuses one that leaves an input held", async () => {
  const { hid, writes } = soraDevice({ stageByte: 0x11 });
  const client = new KmartHidClient(hid);
  await client.readStatus();
  // Shift + middle click, as played back by the mouse in the hardware test.
  const steps = [
    { delayMs: 40, event: { type: "keyDown", hidUsage: 0xe1 } },
    { delayMs: 40, event: { type: "mouseDown", hidUsage: 3 } },
    { delayMs: 40, event: { type: "mouseUp", hidUsage: 3 } },
    { delayMs: 300, event: { type: "keyUp", hidUsage: 0xe1 } },
  ] as const;
  await client.setMacro!(14, "Shift click", steps);
  assert.deepEqual([...writes.at(-1)!.slice(4, 19)],
    [0x01, 13, 15, 0x20, 40, 2, 0x10, 40, 4, 0x90, 40, 4, 0xa1, 0x2c, 2]);
  const macros = (await client.readStatus()).leobogMacros!;
  assert.deepEqual(macros[14], { name: "Shift click", steps: [...steps] });
  assert.equal(macros[0], null);

  // Ten key steps need two frames, numbered in the chunk byte.
  const key = (type: "keyDown" | "keyUp", hidUsage: number) => ({ delayMs: 30, event: { type, hidUsage } });
  await client.setMacro!(0, "Keys", [4, 5, 6, 7, 8].flatMap((code) => [key("keyDown", code), key("keyUp", code)]));
  assert.deepEqual(writes.slice(-2).map((report) => [report[1], report[4], report[5], report[6]]),
    [[KMART_COMMAND.macro, 0x02, 26, 1], [KMART_COMMAND.macro, 0x12, 6, 1]]);

  const sent = writes.length;
  await assert.rejects(() => client.setMacro!(0, "Held", [key("keyDown", 4)]), /must also be released/);
  await assert.rejects(() => client.setMacro!(0, "Empty", []), /at least one step/);
  const press = { delayMs: 30, event: { type: "keyPress", hidUsage: 4 } } as never;
  await assert.rejects(() => client.setMacro!(0, "Type", [press, key("keyUp", 4)]), /Unsupported macro step/);
  await assert.rejects(() => client.setMacro!(0, "Usage", [key("keyDown", 0xe0 + 0.5), key("keyUp", 0xe0 + 0.5)]), /Unsupported macro step/);
  await assert.rejects(() => client.setMacro!(15, "Slot", steps), /15 macro slots/);
  await assert.rejects(() => client.setMacro!(0, "Slow", [{ ...key("keyDown", 4), delayMs: 4096 }, key("keyUp", 4)]), RangeError);
  assert.equal(writes.length, sent);
});

test("Ninjutso Sora V1 takes DPI and polling rate from the report its DPI button sends", async () => {
  let duringWrite: (() => void) | null = null;
  const { hid, writes } = soraDevice({ stageByte: 0x01, onSend: async () => {
    if (writes.at(-1)![1] === KMART_COMMAND.dpiStages) duringWrite?.();
  } });
  const listeners = new Set<(event: HIDInputReportEvent) => void>();
  const sibling = {
    vendorId: 0x248a, productId: 0x5b2f, opened: false,
    collections: [{ usagePage: 1, usage: 0, children: [], inputReports: [{ reportId: 5 }], featureReports: [] }],
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    addEventListener: (_: string, listener: (event: HIDInputReportEvent) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: HIDInputReportEvent) => void) => listeners.delete(listener),
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const devices: unknown[] = [hid, sibling, sibling];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hid: { getDevices: async () => devices } } });
  try {
    const client = new KmartHidClient(hid);
    assert.equal(await client.startNotifications(), false, "not before the model is known");
    await client.readStatus();
    let changes = 0;
    let changed = () => {};
    assert.equal(await client.startNotifications(() => { changes += 1; changed(); }), true);
    const send = (...bytes: number[]) => listeners.forEach((listener) =>
      listener({ reportId: 5, data: new DataView(Uint8Array.from(bytes).buffer) } as HIDInputReportEvent));
    const next = new Promise<void>((resolve) => { changed = resolve; });
    // Captured through the receiver at 1200 DPI and 500 Hz; the others are malformed.
    send(0x07, 0x01, 0x02, 0x01, 0x17, 0, 0x17, 0);
    send(0x06, 0x01, 0x03, 0x01, 0x17, 0, 0x17, 0);
    send(0x06, 0x01, 0x02, 0x05, 0x17, 0, 0x17, 0);
    send(0x06, 0x01, 0x02, 0x01, 0x17, 0, 0x17, 0, 0, 0, 0);
    await next;
    const status = await client.readStatus();
    assert.equal(changes, 1);
    assert.equal(status.dpi, 1200);
    assert.equal(status.pollingRateHz, 500);
    assert.equal(status.dpiStages, undefined, "the other stages are still unknown");
    assert.equal(writes.some((report) => report[4] === 1), false);

    // Sent before a write that was already on its way, so the write wins.
    const writing = client.setDpi(1600);
    send(0x06, 0x01, 0x02, 0x01, 0x17, 0, 0x17, 0);
    await writing;
    assert.equal((await client.readStatus()).dpi, 1600);
    assert.equal(changes, 1);

    // The same while the write is being sent.
    duringWrite = () => send(0x06, 0x01, 0x02, 0x01, 0x17, 0, 0x17, 0);
    await client.setDpi(3200);
    duringWrite = null;
    assert.equal((await client.readStatus()).dpi, 3200);
    assert.equal(changes, 1);
    await client.setDpi(1600);

    const [listener] = listeners;
    const closing = client.close();
    listener!({ reportId: 5, data: new DataView(Uint8Array.of(0x06, 1, 2, 1, 0x17, 0, 0x17, 0).buffer) } as HIDInputReportEvent);
    await closing;
    assert.equal(listeners.size, 0);
    assert.equal(sibling.opened, false);
    assert.equal((await client.readStatus()).dpi, 1600, "a report queued behind close is dropped");
    assert.equal(changes, 1);

    // Two receivers: the reports could come from the other mouse.
    devices.push({ ...sibling });
    assert.equal(await client.startNotifications(), false);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
});

test("Ninjutso Sora V1 reads its colours and polling rate over the cable only", async () => {
  // Captured on 248a:5b2e.
  const reads = {
    0x27: [0x01, 0x02, ...new Array<number>(25).fill(0)],
    0x26: [0x20, 0x00, 0xff, 0xff, 0x00, 0xff, 0x00, 0x00, 0x00, 0xff, 0x00, 0xff, 0x00, 0xff, 0xff, 0x00, 0x00, 0xff, 0xff,
      0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00],
  };
  const cable = soraDevice({ productId: 0x5b2e, stageByte: 0x44, chargeState: 1, reads });
  const status = await new KmartHidClient(cable.hid).readStatus();
  assert.equal(status.pollingRateHz, 500);
  const saved = JSON.parse(status.savedSettings!) as { colors: string[]; colorsKnown: boolean };
  assert.deepEqual(saved.colors, ["#00ffff", "#00ff00", "#0000ff", "#00ff00", "#ffff00", "#00ffff"]);
  assert.equal(saved.colorsKnown, true);
  assert.equal(cable.writes.every((report) => [0x20, 0x26, 0x27].includes(report[1]!) && report[4] === 0), true);

  const receiver = soraDevice({ reads });
  await new KmartHidClient(receiver.hid).readStatus();
  assert.equal(receiver.writes.some((report) => report[1] !== 0x20), false);
});

test("Ninjutso Sora V1 learns every DPI stage as its DPI button steps through them", async () => {
  const fake = soraDevice({ stageByte: 0x01 });
  let listener: ((event: HIDInputReportEvent) => void) | null = null;
  Object.assign(fake.hid, {
    addEventListener: (_: string, next: typeof listener) => { listener = next; },
    removeEventListener: () => { listener = null; },
  });
  fake.hid.collections[0]!.inputReports = [{ reportId: 5 }] as unknown as HIDReportInfo[];
  const client = new KmartHidClient(fake.hid);
  await client.readStatus();
  let changed = () => {};
  await client.startNotifications(() => changed());
  const press = async (stage: number, code: number) => {
    const next = new Promise<void>((resolve) => { changed = resolve; });
    listener!({ reportId: 5, data: new DataView(Uint8Array.of(0x06, 1, 2, stage, code, 0, code, 0).buffer) } as HIDInputReportEvent);
    await next;
    return client.readStatus();
  };
  // Joining halfway proves nothing about the stages skipped.
  assert.equal((await press(2, 0x07)).dpiStages, undefined);
  assert.equal((await press(1, 0x03)).dpiStages, undefined);
  assert.equal((await press(2, 0x07)).dpiStages, undefined);
  assert.equal((await press(3, 0x17)).dpiStages, undefined);
  assert.deepEqual((await press(1, 0x03)).dpiStages, [200, 400, 1200]);
});

test("Ninjutso Sora V1 starts learning again after an unconfirmed DPI write", async () => {
  const fake = soraDevice({ stageByte: 0x01, ignoreWrites: true });
  let listener: ((event: HIDInputReportEvent) => void) | null = null;
  Object.assign(fake.hid, { addEventListener: (_: string, next: typeof listener) => { listener = next; } });
  fake.hid.collections[0]!.inputReports = [{ reportId: 5 }] as unknown as HIDReportInfo[];
  const client = new KmartHidClient(fake.hid);
  await client.readStatus();
  await client.startNotifications();
  const press = async (stage: number, code: number) => {
    listener!({ reportId: 5, data: new DataView(Uint8Array.of(0x06, 1, 2, stage, code, 0, code, 0).buffer) } as HIDInputReportEvent);
    return client.readStatus();
  };
  await press(1, 0x03);
  await press(2, 0x07);
  await assert.rejects(() => client.setDpiStageCount!(3), /did not persist/);
  await press(3, 0x17);
  assert.equal((await press(1, 0x03)).dpiStages, undefined, "stage 2 was seen before the write");
});

test("Ninjutso Sora V1 keeps the old macro when an upload fails", async () => {
  let fail = false;
  const { hid, writes } = soraDevice({ stageByte: 0x11, onSend: async () => {
    if (fail && writes.at(-1)![1] === KMART_COMMAND.macro) throw new Error("Write failed.");
  } });
  const client = new KmartHidClient(hid);
  await client.readStatus();
  const macro = (hidUsage: number) => [
    { delayMs: 20, event: { type: "keyDown", hidUsage } }, { delayMs: 20, event: { type: "keyUp", hidUsage } },
  ] as const;
  await client.setMacro!(0, "Old", macro(4));
  fail = true;
  await assert.rejects(() => client.setMacro!(0, "New", macro(5)), /Write failed/);
  assert.equal((await client.readStatus()).leobogMacros?.[0]?.name, "Old");
});

test("Ninjutso Sora V1 restores a backup and leaves unknown settings alone", async () => {
  const source = new KmartHidClient(soraDevice({ stageByte: 0x44 }).hid);
  await source.readStatus();
  await source.setMacro!(1, "Click", [
    { delayMs: 75, event: { type: "mouseDown", hidUsage: 1 } }, { delayMs: 0, event: { type: "mouseUp", hidUsage: 1 } },
  ]);
  await source.setMacroPlayback!(1, { mode: "whileHeld" });
  await source.setButtonMapping!("Right", "Left click");
  await source.setButtonMapping!("Left", "Right click");
  await source.setButtonMapping!("Forward", "Macro 2");
  await source.setDebounceTime!(4);
  const saved = (await source.readStatus()).savedSettings!;

  const { hid, writes } = soraDevice({ stageByte: 0x44 });
  const target = new KmartHidClient(hid);
  await target.readStatus();
  await target.setMacroPlayback!(4, { mode: "untilAnyKey" });
  await target.restoreSettings!(saved);
  const status = await target.readStatus();
  assert.equal(status.buttonMappings?.Left, "Right click");
  assert.equal(status.buttonMappings?.Right, "Left click");
  assert.equal(status.leobogMacros?.[1]?.name, "Click");
  assert.equal(status.debounceMs, 4);
  assert.deepEqual(status.macroPlayback?.[4], { mode: "untilAnyKey" }, "not in the backup");
  const sent = new Set(writes.filter((report) => report[4] === 1).map((report) => report[1]));
  assert.deepEqual([...sent].sort((a, b) => a! - b!), [KMART_COMMAND.buttons, KMART_COMMAND.debounce, KMART_COMMAND.macro]);
  assert.deepEqual([...writes.filter((report) => report[1] === KMART_COMMAND.buttons).at(-1)!.slice(6, 10)], [4, 0x90, 0x12, 0]);

  const before = writes.length;
  await assert.rejects(() => target.restoreSettings!("{}"), /not saved Ninjutso Sora settings/);
  assert.equal(writes.length, before);
});

async function withLocalStorage(action: (store: Map<string, string>, storage: { full: boolean }) => Promise<void>): Promise<void> {
  const store = new Map<string, string>();
  const storage = { full: false };
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storage.full) throw new Error("QuotaExceededError");
      store.set(key, value);
    },
  } });
  try {
    await action(store, storage);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

test("Ninjutso Sora V1 keeps this session's values when the browser cannot store them", async () => {
  await withLocalStorage(async (store, storage) => {
    const client = new KmartHidClient(soraDevice({ stageByte: 0x14 }).hid);
    await client.readStatus();
    await client.setDebounceTime!(4);
    storage.full = true;
    await client.setDebounceTime!(8);
    assert.equal((await client.readStatus()).debounceMs, 8);
    storage.full = false;
    await client.setSleepTimeout!(300);
    const saved = JSON.parse([...store.values()][0]!);
    assert.deepEqual([saved.debounceMs, saved.sleepSeconds], [8, 300]);
  });
});

test("Ninjutso Sora V1 does not lose a receiver write made while the cable is being read", async () => {
  await withLocalStorage(async () => {
    const receiver = new KmartHidClient(soraDevice({ stageByte: 0x14 }).hid);
    await receiver.readStatus();
    const reads = { 0x27: [1, 0x02], 0x26: [24, ...new Array<number>(24).fill(0x10)] };
    let writing: Promise<unknown> | null = null;
    const wired = soraDevice({ productId: 0x5b2e, stageByte: 0x14, reads, onSend: async () => {
      if (wired.writes.at(-1)![1] !== 0x26) return;
      writing ??= receiver.setDebounceTime!(4);
      // Time enough for the receiver to finish first, if nothing held it back.
      for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    } });
    const cable = new KmartHidClient(wired.hid);
    await cable.readStatus();
    await writing;
    const status = await cable.readStatus();
    assert.equal(status.debounceMs, 4);
    assert.equal(status.pollingRateHz, 500);
  });
});

test("Ninjutso Sora V1 remembers its last writes across reloads and connections", async () => {
  await withLocalStorage(async (store) => {
    const receiver = new KmartHidClient(soraDevice({ stageByte: 0x14 }).hid);
    await receiver.readStatus();
    assert.equal(store.size, 0, "reading stores nothing");
    await receiver.setDpi(1200);
    await receiver.setDpiStageColor!(1, "#00ffff");
    await receiver.setPollingRate(500);
    await receiver.setLiftOffDistance!("High");
    await receiver.setDebounceTime!(4);
    await receiver.setSleepTimeout!(300);
    const step = (type: "keyDown" | "keyUp") => ({ delayMs: 20, event: { type, hidUsage: 4 } });
    await receiver.setMacro!(2, "A", [step("keyDown"), step("keyUp")]);
    await receiver.setMacroPlayback!(2, { mode: "whileHeld" });
    await receiver.setButtonMapping!("Back", "Macro 3");

    // A new client on the cable, after the mouse's own DPI button selected stage 2.
    const wired = soraDevice({ productId: 0x5b2e, stageByte: 0x02 });
    const cable = new KmartHidClient(wired.hid);
    const status = await cable.readStatus();
    assert.deepEqual(status.dpiStages, [1200, 800, 1600, 3200]);
    assert.equal(status.dpi, 800);
    assert.equal(status.dpiStageColors?.[1], "#00ffff");
    assert.equal(status.pollingRateHz, 500);
    assert.equal(status.liftOffDistance, "High");
    assert.equal(status.debounceMs, 4);
    assert.equal(status.sleepTimeout, 300);
    assert.equal(status.buttonMappings?.Back, "Macro 3");
    assert.equal(status.leobogMacros?.[2]?.name, "A");
    assert.deepEqual(status.macroPlayback?.[2], { mode: "whileHeld" });

    // A remembered left click is not proof, so the first remap still writes one to the mouse.
    await cable.setButtonMapping!("Forward", "Mute");
    assert.deepEqual(wired.writes.filter((report) => report[1] === KMART_COMMAND.buttons).map((report) => report[6]), [0, 4]);
    assert.equal((await receiver.readStatus()).buttonMappings?.Forward, "Mute");

    // A write the mouse did not take leaves the DPI unknown, also after a reload.
    const failing = new KmartHidClient(soraDevice({ stageByte: 0x14, ignoreWrites: true }).hid);
    await failing.readStatus();
    await assert.rejects(() => failing.setDpiStageCount!(2), /did not persist/);
    assert.equal((await new KmartHidClient(soraDevice().hid).readStatus()).dpi, 0);

    // A damaged record is ignored as a whole.
    const [key, json] = [...store][0]!;
    for (const broken of ["{", "[]", json.replace('"pollingHz":500', '"pollingHz":501'), json.replace('"Left click"', '"Disabled"')]) {
      store.set(key, broken);
      const fresh = await new KmartHidClient(soraDevice().hid).readStatus();
      assert.equal(fresh.pollingRateHz, 0);
      assert.equal(fresh.buttonMappings?.Back, "Back");
    }
  });
});

test("An unknown XCTECH model with a PAW3395 gets no DPI writes", async () => {
  const fake = soraDevice({ modelTag: [0x4d, 0x31, 0x30, 0x39, 0x27] });
  await assert.rejects(() => new KmartHidClient(fake.hid).setDpi(800), /no verified DPI table/);
  assert.equal(fake.writes.some((report) => report[4] === 1), false);
});
