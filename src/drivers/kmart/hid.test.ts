import assert from "node:assert/strict";
import test from "node:test";
import { KmartHidClient } from "./hid.ts";
import { deviceBrand } from "../registry.ts";
import {
  KMART_COMMAND, KMART_PAW3370_DPI_VALUES, KMART_REPORT_ID, KMART_SENSOR_PAW3370,
  kmartButtonMappingData, kmartDebounceData, kmartDecodeStatus, kmartDpiColorsData, kmartDpiStagesData,
  kmartLiftOffData, kmartLightingData, kmartMacroButtonAction, kmartMacroChunks, kmartPaw3370DpiCode,
  kmartSleepData,
} from "@openmouse/protocol/kmart";

function device(options: {
  asleep?: boolean; ignoreWrites?: boolean; sensor?: number; productId?: number; stageByte?: number;
  staleReplies?: number; interval?: number; onSend?: () => Promise<void>;
  modelTag?: [number, number, number, number, number]; chargeState?: number; battery?: number;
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
