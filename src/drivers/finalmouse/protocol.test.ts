import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { FalconUsbHidClient, FinalmouseHidClient } from "./hid.ts";
import {
  buildFinalmouseReport,
  decodeFinalmouseReport,
  decodeFinalmouseTmrFrame,
  encodeFinalmouseClickMode,
  encodeFinalmouseDongleLedData,
  encodeFinalmouseIndicatorColor,
  encodeFinalmouseProfileData,
  encodeFinalmouseProfileEnable,
  encodeFinalmouseProfileName,
  encodeFinalmouseTmrActuation,
  encodeFinalmouseTmrMsp,
  finalmouseActuationMmToSteps,
  finalmouseBatteryPercent,
  finalmouseActuationStepsToMm,
  finalmousePawLodMmToRaw,
  finalmousePawLodRawIsCustom,
  finalmousePawLodRawToMm,
  finalmouseSignalStrength,
  FINALMOUSE_COMMAND,
  FINALMOUSE_REPORT,
} from "@openmouse/protocol/finalmouse";

function input(command: number, payload: number[]): Uint8Array {
  return new Uint8Array([2 + payload.length, command, payload.length, ...payload]);
}

test("Finalmouse writes use xpanel report framing without duplicating the WebHID report ID", () => {
  const report = buildFinalmouseReport(17, new Uint8Array([0x40, 0x1f]));
  assert.equal(report.length, 63);
  assert.deepEqual([...report.slice(0, 6)], [4, 0x91, 2, 0x40, 0x1f, 0]);
});

test("Finalmouse status reports decode settings, signed RSSI, and terminated firmware strings", () => {
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.mainInput, input(3, [0x40, 0x06])), { dpi: 1600 });
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.mainInput, input(4, [0x40, 0x1f])), { pollingRateHz: 8000 });
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.mainInput, input(13, [0xc9])), { rssiDbm: -55 });
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.mainInput, input(18, [1])), { motionSync: true });
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.mainInput, input(21, [2])), { liftOffDistanceMm: 2 });
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.mainInput, input(24, [15])), { tournamentScrollTimeoutMs: 1500 });
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.mainInput, input(12, [49, 46, 50, 46, 51, 0])), { mouseFirmware: "1.2.3" });
});

test("Finalmouse battery conversion preserves xpanel calibration points", () => {
  assert.equal(finalmouseBatteryPercent(3000), 0);
  assert.equal(finalmouseBatteryPercent(3880), 50);
  assert.equal(finalmouseBatteryPercent(4276), 88);
  assert.equal(finalmouseBatteryPercent(4380), 100);
});

test("Finalmouse selects only the ULX vendor control collection", () => {
  const control = {
    vendorId: 0x361d,
    productId: 0x0100,
    collections: [{ usagePage: 0xff00, usage: 1 }],
  } as HIDDevice;
  const ordinaryMouse = {
    ...control,
    collections: [{ usagePage: 1, usage: 2 }],
  } as HIDDevice;
  assert.equal(FinalmouseHidClient.isSupported(control), true);
  assert.equal(FinalmouseHidClient.isSupported(ordinaryMouse), false);
  assert.equal(new FinalmouseHidClient(control).displayName(), "Finalmouse UltralightX");
});

test("Finalmouse settings use the main control report and little-endian values", async () => {
  const writes: Array<{ reportId: number; bytes: number[] }> = [];
  let opened = false;
  const device = {
    vendorId: 0x361d,
    productId: 0x0100,
    productName: "Finalmouse ULX",
    collections: [{ usagePage: 0xff00, usage: 1 }],
    get opened() { return opened; },
    async open() { opened = true; },
    async close() { opened = false; },
    addEventListener() {},
    removeEventListener() {},
    async sendReport(reportId: number, data: BufferSource) {
      const bytes = data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      writes.push({ reportId, bytes: [...bytes.slice(0, 5)] });
    },
  } as unknown as HIDDevice;
  const client = new FinalmouseHidClient(device);

  await client.setDpi(1600);
  await client.setPollingRate(8000);
  await client.setMotionSync(true);

  assert.deepEqual(writes, [
    { reportId: FINALMOUSE_REPORT.main, bytes: [4, 0x90, 2, 0x40, 0x06] },
    { reportId: FINALMOUSE_REPORT.main, bytes: [4, 0x91, 2, 0x40, 0x1f] },
    { reportId: FINALMOUSE_REPORT.main, bytes: [3, 0x92, 1, 1, 0] },
  ]);
});

function slxDevice() {
  let opened = false;
  const writes: Array<{ reportId: number; bytes: number[] }> = [];
  const device = {
    vendorId: 0x361d,
    productId: 0x0300,
    productName: "Finalmouse SLX",
    collections: [{ usagePage: 0xff00, usage: 1 }],
    get opened() { return opened; },
    async open() { opened = true; },
    async close() { opened = false; },
    addEventListener() {},
    removeEventListener() {},
    async sendReport(reportId: number, data: BufferSource) {
      const bytes = data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      writes.push({ reportId, bytes: [...bytes.slice(0, 12)] });
    },
  } as unknown as HIDDevice;
  return { device, writes, client: new FinalmouseHidClient(device) };
}

test("Finalmouse detects Starlight X dongles and routes them to report 0x01", async () => {
  const supported = {
    vendorId: 0x361d,
    productId: 0x0301,
    collections: [{ usagePage: 0xff00, usage: 9 }],
  } as HIDDevice;
  assert.equal(FinalmouseHidClient.isSupported(supported), true);
  assert.equal(
    FinalmouseHidClient.isSupported({ vendorId: 0x361d, productId: 0x1234, collections: [] } as unknown as HIDDevice),
    false,
  );
  const { client, writes } = slxDevice();
  assert.equal(client.isSlx, true);
  assert.equal(client.displayName(), "Finalmouse Starlight X");
  await client.setDpi(800);
  assert.deepEqual(writes, [{ reportId: FINALMOUSE_REPORT.slx, bytes: [4, 0x90, 2, 0x20, 0x03, 0, 0, 0, 0, 0, 0, 0] }]);
});

test("Finalmouse SLX-only setters reject Ultralight X hardware", async () => {
  const device = {
    vendorId: 0x361d,
    productId: 0x0100,
    collections: [{ usagePage: 0xff00, usage: 1 }],
    opened: true,
    async open() {},
    async close() {},
    addEventListener() {},
    removeEventListener() {},
    async sendReport() {},
  } as unknown as HIDDevice;
  const client = new FinalmouseHidClient(device);
  await assert.rejects(client.setClickMode(1, 1), /Starlight X/);
  await assert.rejects(client.setTmrActuation(0.2, 0.2), /Starlight X/);
  await assert.rejects(client.setLiftOffScale(10), /Starlight X/);
  await assert.rejects(client.setActiveProfile(0), /Starlight X/);
});

test("Finalmouse Starlight X reports decode DPI and polling rate as commands 16 and 17", () => {
  // Captured from a Starlight X dongle (361d:0300, firmware 1.1.1) after a wake/all burst.
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(16, [0x40, 0x06])), { dpi: 1600 });
  assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(17, [0xe8, 0x03])), { pollingRateHz: 1000 });
});

test("Finalmouse Starlight X reports decode click mode, TMR, profiles and PAW LOD", () => {
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(31, [1, 0, 2, 0])),
    { clickModeR: 1, clickModeL: 0, clickReleaseR: 2, clickReleaseL: 0 },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(53, [0x14, 0, 0x0a, 0, 0xdc, 0, 0xe6, 0])),
    { tmrThrR: 20, tmrThrL: 10, tmrHystR: 220, tmrHystL: 230 },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(55, [0x64, 0, 0x6e, 0])),
    { tmrMspR: 100, tmrMspL: 110 },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(57, [1, 5])),
    { profileActive: 1, profileCount: 5 },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(63, [2, 5, 0b10111])),
    { profileActive: 2, profileCount: 5, profileEnabledMask: 0b10111 },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(25, [10])),
    { pawLodMm: 1, pawLodCustom: true },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(25, [3])),
    { pawLodMm: 2, pawLodCustom: false },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(36, [1])),
    { linkState: 1 },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(38, [76, 0x44, 0x0f])),
    { batterySoc: 76, batteryVoltageMv: 0x0f44 },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(54, [255, 128, 0])),
    { indicatorColor: { r: 255, g: 128, b: 0 } },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(62, [2, 67, 111, 109, 112, 0])),
    { profileNames: { 2: "Comp" } },
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, input(61, [1, 2, 200, 10, 20, 30])),
    { profileLeds: { 1: { id: 1, mode: 2, brightness: 200, r: 10, g: 20, b: 30 } } },
  );
});

test("Finalmouse PAW LOD helpers follow xpanel's preset and custom tables", () => {
  assert.equal(finalmousePawLodRawToMm(2), 1);
  assert.equal(finalmousePawLodRawToMm(3), 2);
  assert.equal(finalmousePawLodRawToMm(10), 1);
  assert.equal(finalmousePawLodRawToMm(7), 0.7);
  assert.equal(finalmousePawLodRawToMm(4), null);
  assert.equal(finalmousePawLodMmToRaw(1), 2);
  assert.equal(finalmousePawLodMmToRaw(2), 3);
  assert.equal(finalmousePawLodMmToRaw(1.2), 12);
  assert.equal(finalmousePawLodMmToRaw(1.25), null);
  assert.equal(finalmousePawLodRawIsCustom(10), true);
  assert.equal(finalmousePawLodRawIsCustom(2), false);
});

test("Finalmouse TMR helpers convert actuation steps and clamp the range", () => {
  assert.equal(finalmouseActuationMmToSteps(0.2), 20);
  assert.equal(finalmouseActuationMmToSteps(0.001), 1);
  assert.equal(finalmouseActuationMmToSteps(9), 40);
  assert.equal(finalmouseActuationStepsToMm(25), 0.25);
  assert.deepEqual([...encodeFinalmouseTmrActuation(20, 10, 220, 230)], [20, 0, 10, 0, 220, 0, 230, 0]);
  assert.deepEqual([...encodeFinalmouseTmrMsp(100, 110)], [100, 0, 110, 0]);
  assert.deepEqual([...encodeFinalmouseClickMode(1, 0, 2, 0)], [1, 0, 2, 0]);
  assert.deepEqual([...encodeFinalmouseClickMode(0, 0)], [0, 0]);
  assert.deepEqual([...encodeFinalmouseIndicatorColor(1, 2, 3)], [1, 2, 3]);
  assert.deepEqual([...encodeFinalmouseProfileEnable(2, true)], [2, 1]);
  assert.deepEqual([...encodeFinalmouseProfileName(0, "Hi")], [0, 72, 105]);
  assert.deepEqual(
    [...encodeFinalmouseProfileData({
      dpi: 800, lod: 10, motionSync: 1, jscrollMode: 3, jscrollTimeout100ms: 5,
      thrUmR: 20, thrUmL: 10, modeR: 1, modeL: 0, enabled: 1,
    })],
    [0x20, 0x03, 10, 1, 3, 5, 20, 0, 10, 0, 1, 0, 1],
  );
  assert.deepEqual(
    [...encodeFinalmouseDongleLedData({ id: 1, mode: 2, brightness: 200, r: 10, g: 20, b: 30 })],
    [1, 2, 200, 10, 20, 30],
  );
  assert.throws(() => encodeFinalmouseClickMode(2, 0), /click mode/);
  assert.throws(() => encodeFinalmouseTmrActuation(0, 10), /actuation/);
  assert.throws(() => encodeFinalmouseTmrActuation(10, 10, 100, 220), /sensitivity/);
});

test("Finalmouse RSSI maps to xpanel's 1-4 signal scale", () => {
  assert.equal(finalmouseSignalStrength(-30), 4);
  assert.equal(finalmouseSignalStrength(-45), 3);
  assert.equal(finalmouseSignalStrength(-60), 2);
  assert.equal(finalmouseSignalStrength(-80), 1);
  assert.equal(finalmouseSignalStrength(undefined), null);
  assert.equal(finalmouseSignalStrength(-30, 0), null);
});

test("Finalmouse SLX setters frame TMR, profiles and PAW LOD on report 0x01", async () => {
  const { client, sent } = replyingDevice(0x0300, slxReplies);
  await client.readStatus();
  sent.length = 0;
  await client.setClickMode(0, 1, 0, 2);
  await client.setTmrActuation(0.1, 0.2, 220, 230);
  await client.setActiveProfile(2);
  await client.setLiftOffScale(12);
  assert.deepEqual(sent.map(([reportId]) => reportId), [1, 1, 1, 1]);
  assert.deepEqual(sent[0]!.slice(1, 8), [6, 0x9f, 4, 1, 0, 2, 0]);
  assert.deepEqual(sent[1]!.slice(1, 12), [10, 0xb5, 8, 20, 0, 10, 0, 230, 0, 220, 0]);
  assert.deepEqual(sent[2]!.slice(1, 5), [3, 0xb9, 1, 2]);
  assert.deepEqual(sent[3]!.slice(1, 5), [3, 0x99, 1, 12]);
});

test("Finalmouse Starlight X exposes a fixed PerfectPolling rate, not a picker", async () => {
  // SLX answers the poll-rate read (so readStatus still needs it) but has no
  // adjustable rate, so it advertises none and refuses a write; the app then
  // hides the selector via `pollingReadOnly` / `hideMotionSync`.
  const { client } = replyingDevice(0x0300, command =>
    command === FINALMOUSE_COMMAND.wakeAll ? [[3, [0x40, 0x06]], [4, [0x40, 0x1f]]] : []);
  const status = await client.readStatus();
  assert.deepEqual(status.supportedPollingRates, []);
  assert.equal(status.ui?.pollingReadOnly, true);
  assert.equal(status.ui?.hideMotionSync, true);
  await assert.rejects(client.setPollingRate(8000), /polling rate/);
});

test("Finalmouse SLX supports Intent Trigger (cmd 31), TMR release (cmd 53), TMR-DS LED mode (4), pairing (cmd 40-42), and direct USB mouse (0x0310)", async () => {
  const {
    decodeFinalmouseReport,
    decodeFinalmouseTmrLiveReport,
    encodeFinalmouseClickMode,
    encodeFinalmousePairingClear,
    encodeFinalmousePairingSet,
    encodeFinalmouseTmrActuation,
    FINALMOUSE_INDICATOR_MODE,
  } = await import("@openmouse/protocol/finalmouse");

  // 6-byte click mode with Intent Trigger (0=on, 1=off)
  assert.deepEqual([...encodeFinalmouseClickMode(1, 1, 0, 1, 0, 1)], [1, 1, 0, 1, 0, 1]);
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, new Uint8Array(input(31, [1, 1, 0, 1, 0, 1]).buffer)),
    { clickModeR: 1, clickModeL: 1, clickReleaseR: 0, clickReleaseL: 1, clickIntentR: 0, clickIntentL: 1 },
  );

  // 12-byte TMR actuation with separate release points
  assert.deepEqual(
    [...encodeFinalmouseTmrActuation(10, 15, 220, 200, 180, 190)],
    [10, 0, 15, 0, 220, 0, 200, 0, 180, 0, 190, 0],
  );
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, new Uint8Array(input(53, [10, 0, 15, 0, 220, 0, 200, 0, 180, 0, 190, 0]).buffer)),
    { tmrThrR: 10, tmrThrL: 15, tmrHystR: 220, tmrHystL: 200, tmrRelR: 180, tmrRelL: 190 },
  );

  // Pairing encode/decode
  assert.deepEqual([...encodeFinalmousePairingSet(0x12345678)], [0x70, 0x61, 0x69, 0x72, 0x78, 0x56, 0x34, 0x12]);
  assert.deepEqual([...encodeFinalmousePairingClear()], [0x67, 0x6f, 0x6e, 0x65]);
  assert.deepEqual(
    decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, new Uint8Array(input(40, [0, 0x78, 0x56, 0x34, 0x12, 0x01, 0x02, 0x03, 0x04]).buffer)),
    { pairingState: { paired: true, pairingKey: 0x12345678, systemAddress: 0x04030201 } },
  );

  // Live TMR report decode
  assert.deepEqual(
    decodeFinalmouseTmrLiveReport(new Uint8Array([100, 0, 200, 0, 1, 1, 1, 0, 50, 0, 60, 0])),
    { rUm: 100, lUm: 200, rValid: true, lValid: true, rState: true, lState: false, rRelDynUm: 50, lRelDynUm: 60 },
  );

  // SLX allows TMR-DS LED mode (4) and direct USB mouse PID 0x0310
  const { client, writes } = slxDevice();
  await client.setDongleLedMode(FINALMOUSE_INDICATOR_MODE.tmrDs);
  await client.setClickMode(1, 1, 0, 0, 0, 1);
  await client.setPairing(0xdeadbeef);
  assert.deepEqual(writes[0]!.bytes.slice(0, 4), [3, 0x94, 1, 4]);
  assert.deepEqual(writes[1]!.bytes.slice(0, 9), [8, 0x9f, 6, 1, 1, 0, 0, 1, 0]);
  assert.deepEqual(writes[2]!.bytes.slice(0, 11), [10, 0xa9, 8, 0x70, 0x61, 0x69, 0x72, 0xef, 0xbe, 0xad, 0xde]);
});

type Reply = [command: number, payload: number[], reportId?: number];

function replyingDevice(productId: number, answer: (command: number, id: number, high: number) => Reply[], gapMs = 0) {
  const sent: number[][] = [];
  const timing = { gapMs };
  const inputReportId = productId === 0x0100 ? FINALMOUSE_REPORT.mainInput : FINALMOUSE_REPORT.slxInput;
  let listener: ((event: HIDInputReportEvent) => void) | null = null;
  let queue = Promise.resolve();
  const device = {
    vendorId: 0x361d,
    productId,
    collections: [{ usagePage: 0xff00, usage: 1 }],
    opened: true,
    async open() {},
    async close() {},
    addEventListener(_type: string, handler: (event: HIDInputReportEvent) => void) { listener = handler; },
    removeEventListener() {},
    async sendReport(reportId: number, data: ArrayBuffer) {
      const bytes = new Uint8Array(data);
      sent.push([reportId, ...bytes]);
      for (const [command, payload, reportId = inputReportId] of answer(bytes[1]! & 0x7f, bytes[3]!, bytes[4]!)) {
        const deliver = (): void => listener?.({ reportId, data: input(command, payload) } as unknown as HIDInputReportEvent);
        if (timing.gapMs === 0) deliver();
        else queue = queue.then(() => new Promise<void>((resolve) => setTimeout(resolve, timing.gapMs))).then(deliver);
      }
    },
  } as unknown as HIDDevice;
  return { sent, timing, client: new FinalmouseHidClient(device), newClient: () => new FinalmouseHidClient(device) };
}

function slxReplies(command: number, id: number): Reply[] {
  const replies: Record<number, Reply[]> = {
    [FINALMOUSE_COMMAND.profile]: [[57, [0, 5]]],
    [FINALMOUSE_COMMAND.clickMode]: [[31, [1, 0]]],
    [FINALMOUSE_COMMAND.tmrActuation]: [[53, [20, 0, 10, 0, 220, 0, 230, 0]]],
    [FINALMOUSE_COMMAND.tmrMsp]: [[55, [100, 0, 110, 0]]],
    [FINALMOUSE_COMMAND.profileEnable]: [[63, [0, 5, 0b11111]]],
    [FINALMOUSE_COMMAND.pawLod]: [[25, [3]]],
    [FINALMOUSE_COMMAND.wakeAll]: [[16, [0x40, 0x06]], [17, [0xe8, 0x03]], [38, [76, 0x44, 0x0f]]],
    [FINALMOUSE_COMMAND.dongleInfo]: [[10, [49, 0]]],
    [FINALMOUSE_COMMAND.indicatorColor]: [[54, [1, 2, 3]]],
    [FINALMOUSE_COMMAND.profileName]: [[62, [id, 80, 49 + id, 0]]],
    [FINALMOUSE_COMMAND.dongleLedData]: [[61, [id, 2, 200, id, id, id]]],
  };
  return replies[command] ?? [];
}

function frame(reportId: number, command: number, ...payload: number[]): number[] {
  return [reportId, ...buildFinalmouseReport(command, new Uint8Array(payload))];
}

test("Finalmouse Starlight X waits for DPI and polling rate when replies trickle in", async () => {
  const { client } = replyingDevice(0x0300, slxReplies, 15);
  const status = await client.readStatus();
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.batteryPercent, 76);
  assert.deepEqual(status.finalmouseIndicatorColor, { r: 1, g: 2, b: 3 });
  assert.deepEqual(status.finalmouseProfileNames, { 0: "P1", 1: "P2", 2: "P3", 3: "P4", 4: "P5" });
  assert.deepEqual(status.finalmouseProfileLeds?.[4], { id: 4, mode: 2, brightness: 200, r: 4, g: 4, b: 4 });
  assert.equal((client as unknown as { reportWaiters: Set<unknown> }).reportWaiters.size, 0);
});

test("Finalmouse readStatus names the model when DPI and polling rate never arrive", async () => {
  const cases: Array<[number, (command: number, id: number) => Reply[], string]> = [
    [0x0300, (command, id) => (command === FINALMOUSE_COMMAND.wakeAll ? [] : slxReplies(command, id)), "Finalmouse Starlight X"],
    [0x0100, (command) => (command === FINALMOUSE_COMMAND.liftOffDistance ? [[21, [1]]] : []), "Finalmouse UltralightX"],
  ];
  await Promise.all(cases.map(async ([productId, answer, model]) => {
    const { client } = replyingDevice(productId, answer);
    const started = performance.now();
    await assert.rejects(client.readStatus(), {
      message: `The ${model} did not return its current settings. Make sure the mouse is on and close xpanel or other Finalmouse software.`,
    });
    assert.ok(performance.now() - started >= 1000);
    assert.equal((client as unknown as { reportWaiters: Set<unknown> }).reportWaiters.size, 0);
  }));
});

test("Finalmouse readStatus on a reused client waits for a fresh reply", async () => {
  let fresh = false;
  const { client, timing } = replyingDevice(0x0300, (command, id) => {
    if (!fresh) return slxReplies(command, id);
    return command === FINALMOUSE_COMMAND.profile ? [[57, [0, 4]]] : [];
  });
  assert.equal((await client.readStatus()).finalmouseProfileCount, 5);
  await client.setDpi(800);
  await client.setProfileName(0, "Changed");
  await client.setTournamentScrollMode(3);
  await client.setIndicatorColor(4, 5, 6);
  fresh = true;
  timing.gapMs = 150;
  const status = await client.readStatus();
  assert.equal(status.finalmouseProfileCount, 4);
  assert.equal(status.dpi, 1600);
  assert.deepEqual(status.finalmouseReadback, { dpi: false, pollingRateHz: false });
  assert.equal(status.finalmouseProfileNames, null);
  assert.equal(status.finalmouseTournamentScrollMode, null);
  assert.equal(status.finalmouseIndicatorColor, null);
  assert.equal(status.finalmouseClickModeL, null);
});

test("ULX optional settings and rate never echo a write into a partial burst", async () => {
  let full = true;
  const { client } = replyingDevice(0x0100, cmd => cmd !== 96 ? [] : full
    ? [[3, [32, 3]], [4, [232, 3]], [18, [1]], [23, [1]]] : [[3, [64, 6]]]);
  const first = await client.readStatus();
  const readback = {
    dpi: true, pollingRateHz: true, liftOffDistance: false, motionSync: true,
    dongleLedMode: false, tournamentScrollMode: true, tournamentScrollTimeoutMs: false,
  };
  assert.deepEqual(first.finalmouseReadback, readback);
  assert.equal(first.motionSync, true);
  await client.setMotionSync(false);
  await client.setPollingRate(4000);
  full = false;
  const second = await client.readStatus();
  assert.equal(second.dpi, 1600);
  assert.equal(second.pollingRateHz, 1000);
  assert.equal(second.motionSync, true);
  assert.equal(second.finalmouseTournamentScrollMode, 1);
  assert.deepEqual(second.finalmouseReadback, {
    ...readback, pollingRateHz: false, motionSync: false, tournamentScrollMode: false,
  });
});

test("a sleeping Ultralight X keeps its last settings while only the receiver answers", async () => {
  let awake = true;
  const { client, newClient } = replyingDevice(0x0100, (cmd) => {
    if (cmd === FINALMOUSE_COMMAND.dongleInfo) return [[10, [49, 0], FINALMOUSE_REPORT.dongleInput]];
    if (!awake) return [];
    if (cmd === FINALMOUSE_COMMAND.liftOffDistance) return [[21, [1]]];
    return cmd === FINALMOUSE_COMMAND.wakeAll
      ? [[3, [64, 6]], [4, [64, 31]], [12, [1, 2]], [18, [1]], [20, [1]], [23, [2]], [24, [15]]] : [];
  });
  const settings = (status: Awaited<ReturnType<typeof client.readStatus>>) => [
    status.dpi, status.pollingRateHz, status.liftOffDistance, status.motionSync, status.finalmouseDongleLedMode,
    status.finalmouseTournamentScrollMode, status.finalmouseTournamentScrollTimeoutMs,
  ];
  const reported = await client.readStatus();
  assert.deepEqual(settings(reported), [1600, 8000, "Medium", true, 1, 2, 1500]);
  assert.ok(Object.values(reported.finalmouseReadback!).every((fresh) => fresh));
  assert.ok(reported.firmware.some((line) => line.startsWith("Mouse ")));
  awake = false;
  const asleep = await client.readStatus();
  assert.deepEqual(asleep.firmware, reported.firmware);
  assert.deepEqual(settings(asleep), [1600, 8000, "Medium", true, 1, 2, 1500]);
  assert.deepEqual(Object.values(asleep.finalmouseReadback!), Array(7).fill(false));
  await assert.rejects(newClient().readStatus(), /did not return its current settings/);
});

test("a silent second poll never presents the previous mouse as connected", async () => {
  let ready = true;
  const { client } = replyingDevice(0x0300, (cmd, id) => ready ? slxReplies(cmd, id) : []);
  await client.readStatus();
  ready = false;
  await assert.rejects(client.readStatus(), /did not return/);
});

test("SLX rejects readings split between profiles, preserves custom 1.0 mm and rejects malformed reports", async () => {
  const { client } = replyingDevice(0x0300, (cmd, id) =>
    cmd === FINALMOUSE_COMMAND.profileEnable ? [[63, [1, 5, 31]]] : slxReplies(cmd, id));
  await assert.rejects(client.readStatus(), /profile changed/);
  const custom = replyingDevice(0x0300, (cmd, id) =>
    cmd === FINALMOUSE_COMMAND.pawLod ? [[25, [10]]] : slxReplies(cmd, id));
  assert.equal((await custom.client.readStatus()).liftOffScale?.value, 10);
  for (const cmd of [3, 4, 18, 20, 23, 24, 25, 54, 62]) {
    const truncated = input(cmd, [0, 1, 0, 0]).subarray(0, 6);
    assert.equal(decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, truncated), null);
  }
});

test("SLX re-reads calibration after a late profile reply and never reuses unscoped values", async () => {
  for (const responds of [true, false]) {
    let queries = 0;
    const { client, timing } = replyingDevice(0x0300, (cmd, id): Reply[] => {
      if (cmd === FINALMOUSE_COMMAND.profile) return [];
      if (cmd === FINALMOUSE_COMMAND.tmrMsp && ++queries === 2) {
        // The calibration report arrives after the click and actuation retries.
        timing.gapMs = 15;
        return responds ? [[55, [120, 0, 130, 0]]] : [];
      }
      return slxReplies(cmd, id);
    });
    const status = await client.readStatus();
    assert.equal(status.finalmouseProfileActive, 0);
    assert.equal(queries, 2);
    assert.equal(status.finalmouseTmrMspL, responds ? 130 : null);
    assert.equal(status.finalmouseTmrMspR, responds ? 120 : null);
  }
});

test("a profile change during a late SLX button retry also invalidates the poll", async () => {
  let clicks = 0;
  const { client } = replyingDevice(0x0300, (cmd, id) => {
    if (cmd === FINALMOUSE_COMMAND.profile) return [];
    if (cmd === FINALMOUSE_COMMAND.clickMode && ++clicks === 2) return [[57, [1, 5]], [31, [1, 0]]];
    return slxReplies(cmd, id);
  });
  await assert.rejects(client.readStatus(), /profile changed/);
  assert.equal(clicks, 2);
});

test("closing an SLX during either click query stops the poll before another report", async () => {
  for (const stopAt of [1, 2]) {
    let clicks = 0;
    let sentAtClose = 0;
    let close: Promise<void> | undefined;
    const { client, sent } = replyingDevice(0x0300, (cmd, id): Reply[] => {
      if (cmd === FINALMOUSE_COMMAND.clickMode && ++clicks === stopAt) {
        sentAtClose = sent.length;
        close = client.close();
      }
      if (cmd === FINALMOUSE_COMMAND.clickMode || cmd === FINALMOUSE_COMMAND.tmrActuation) return [];
      return slxReplies(cmd, id);
    });
    await assert.rejects(client.readStatus(), /session changed/);
    await close;
    assert.equal(clicks, stopAt);
    assert.equal(sent.length, sentAtClose);
    await assert.rejects(client.setClickMode(1, 1), /settings are incomplete/);
  }
});

test("SLX travel accepts only framed input and preserves independent validity", async () => {
  const bytes = Uint8Array.of(8, 30, 6, 50, 0, 44, 1, 0, 1);
  const sample = { rUm: 50, lUm: 300, rValid: false, lValid: true };
  assert.deepEqual(decodeFinalmouseTmrFrame(2, bytes), sample);
  assert.equal(decodeFinalmouseTmrFrame(5, bytes), null);
  assert.equal(decodeFinalmouseTmrFrame(2, bytes.subarray(0, 8)), null);
  for (const [index, value] of [[0, 7], [1, 29], [2, 12], [7, 255]]) {
    const invalid = bytes.slice();
    invalid[index] = value;
    assert.equal(decodeFinalmouseTmrFrame(2, invalid), null);
  }
  for (const productId of [0x0300, 0x0310]) {
    const { client, sent } = replyingDevice(productId, (cmd, id) => cmd === 29 && id ? [[30, [...bytes.slice(3)]]] : []);
    await client.open();
    const samples: unknown[] = [];
    const leave = client.onTmrTravel(s => samples.push(s));
    const other = client.onTmrTravel(() => {});
    assert.deepEqual(samples, [sample]);
    leave();
    assert.deepEqual(sent, [frame(1, 29, 208, 7)]);
    other();
    other();
    assert.deepEqual(sent, [frame(1, 29, 208, 7), frame(1, 29, 0, 0)]);
    client.onTmrTravel(() => {});
    await client.close();
    assert.deepEqual(sent.slice(-2), [frame(1, 29, 208, 7), frame(1, 29, 0, 0)]);
  }
  const { client, sent } = replyingDevice(0x0100, () => []);
  await client.open();
  assert.throws(() => client.onTmrTravel(() => {}));
  assert.deepEqual(sent, []);
});

test("Finalmouse wired Starlight X keeps its shorter request sequence", async () => {
  const { client, sent } = replyingDevice(0x0310, slxReplies);
  const status = await client.readStatus();
  const slx = (command: number): number[] => frame(FINALMOUSE_REPORT.slx, command);
  assert.deepEqual(sent, [
    slx(FINALMOUSE_COMMAND.profile),
    slx(FINALMOUSE_COMMAND.clickMode),
    slx(FINALMOUSE_COMMAND.tmrActuation),
    slx(FINALMOUSE_COMMAND.tmrMsp),
    slx(FINALMOUSE_COMMAND.profileEnable),
    slx(FINALMOUSE_COMMAND.pawLod),
    slx(FINALMOUSE_COMMAND.wakeAll),
    slx(FINALMOUSE_COMMAND.indicatorColor),
  ]);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 1000);
});

test("Finalmouse Ultralight X readStatus keeps its request sequence", async () => {
  const { client, sent } = replyingDevice(
    0x0100,
    (command) => (command === FINALMOUSE_COMMAND.wakeAll ? [[3, [0x40, 0x06]], [4, [0xe8, 0x03]]] : []),
  );
  const status = await client.readStatus();
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(sent, [
    frame(FINALMOUSE_REPORT.main, FINALMOUSE_COMMAND.liftOffDistance),
    frame(FINALMOUSE_REPORT.main, FINALMOUSE_COMMAND.wakeAll),
    frame(FINALMOUSE_REPORT.dongle, FINALMOUSE_COMMAND.dongleInfo),
  ]);
});

test("Finalmouse Starlight X dongle asks for DPI and polling rate before the profile queries", async () => {
  const { client, sent } = replyingDevice(0x0300, slxReplies);
  const status = await client.readStatus();
  const slx = (command: number, ...payload: number[]): number[] => frame(FINALMOUSE_REPORT.slx, command, ...payload);
  assert.deepEqual(sent, [
    slx(FINALMOUSE_COMMAND.profile),
    slx(FINALMOUSE_COMMAND.clickMode),
    slx(FINALMOUSE_COMMAND.tmrActuation),
    slx(FINALMOUSE_COMMAND.tmrMsp),
    slx(FINALMOUSE_COMMAND.profileEnable),
    slx(FINALMOUSE_COMMAND.pawLod),
    slx(FINALMOUSE_COMMAND.wakeAll),
    slx(FINALMOUSE_COMMAND.dongleInfo),
    slx(FINALMOUSE_COMMAND.indicatorColor),
    ...[0, 1, 2, 3, 4].flatMap((id) => [
      slx(FINALMOUSE_COMMAND.profileName, id),
      slx(FINALMOUSE_COMMAND.dongleLedData, id),
    ]),
  ]);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.finalmouseProfileCount, 5);
  assert.deepEqual(status.finalmouseIndicatorColor, { r: 1, g: 2, b: 3 });
  assert.deepEqual(status.finalmouseProfileNames, { 0: "P1", 1: "P2", 2: "P3", 3: "P4", 4: "P5" });
  assert.deepEqual(status.finalmouseProfileLeds?.[4], { id: 4, mode: 2, brightness: 200, r: 4, g: 4, b: 4 });
});

test("Blade II wired Falcon provides identity only on its vendor interface", async () => {
  let opened = false;
  const device = {
    vendorId: 0x361d, productId: 0x0104, productName: "Falcon module",
    collections: [{ usagePage: 0xff00, usage: 1 }],
    get opened() { return opened; },
    async open() { opened = true; },
    async close() { opened = false; },
  } as unknown as HIDDevice;
  assert.ok(FalconUsbHidClient.isSupported(device));
  assert.ok(!FinalmouseHidClient.isSupported(device));
  assert.ok(!FalconUsbHidClient.isSupported({ ...device, collections: [] }));
  const client = new FalconUsbHidClient(device);
  const status = await client.readStatus();
  assert.ok(opened);
  assert.equal(status.name, "Zeromouse Blade II");
  assert.equal(status.ui?.settingsReady, false);
  assert.deepEqual(client.getDpiOptions(), []);
  assert.ok(!("setDpi" in client));
  await client.close();
  assert.ok(!opened);
});

test("Blade II receiver replays captured WebHID status and DPI / rate round trips", async () => {
  const frames = readFileSync(new URL("./blade-ii.hex", import.meta.url), "utf8")
    .trim().split(/\s+/).map((line) => Buffer.from(line, "hex"));
  let listener: (event: HIDInputReportEvent) => void;
  const device = {
    vendorId: 0x361d, productId: 0x0100, opened: true,
    collections: [{ usagePage: 0xff00, usage: 1 }],
    addEventListener(_: string, handler: typeof listener) { listener = handler; },
    async sendReport(reportId: number, data: ArrayBuffer) {
      assert.deepEqual(Buffer.from([reportId, ...new Uint8Array(data)]), frames.shift());
      while (frames[0]?.[0] === 3 || frames[0]?.[0] === 5) {
        const frame = frames.shift()!;
        const data = new DataView(frame.buffer, frame.byteOffset + 1, frame.length - 1);
        listener({ reportId: frame[0], data } as HIDInputReportEvent);
      }
    },
  } as unknown as HIDDevice;
  const client = new FinalmouseHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 8000);
  assert.equal(status.motionSync, true);
  assert.equal(status.batteryVoltageMv, 3684);
  assert.deepEqual(status.firmware, ["Mouse 8.0.4-6e96f6a", "Dongle RF 8.0.4-924165a", "Dongle USB 8.0.4-a5c5db0"]);
  assert.equal(await client.setDpi(1550), 1500);
  assert.equal(await client.setDpi(1500), 1500);
  assert.equal(await client.setDpi(1600), 1600);
  assert.equal(await client.setPollingRate(4000), 4000);
  assert.equal(await client.setPollingRate(8000), 8000);
  assert.equal(frames.length, 0);
});

test("the strict frame check accepts every captured reply, also text one byte short", () => {
  const replies = readFileSync(new URL("./blade-ii.hex", import.meta.url), "utf8")
    .trim().split(/\s+/).map((line) => Buffer.from(line, "hex")).filter(([reportId]) => reportId === 3 || reportId === 5);
  assert.equal(replies.length, 20);
  const short: number[] = [];
  for (const [reportId, ...frame] of replies) {
    const [outer, command, inner] = frame;
    const data = Uint8Array.from(frame);
    const update = decodeFinalmouseReport(reportId!, data);
    assert.ok(update, `command ${command}`);
    assert.deepEqual(decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, data), update);
    if (outer !== inner! + 2) {
      assert.equal(outer, inner! + 1);
      short.push(command!);
      data[0] = outer! - 1;
      if (command === 10) assert.equal(decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, data), null);
    } else if (![5, 13, 36, 37].includes(command!)) {
      data[0] = outer - (command === 12 ? 2 : 1);
      assert.equal(decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, data), null, `truncated command ${command}`);
    }
  }
  assert.deepEqual(short, [10, 11]);

  const text = Uint8Array.from(replies.find((frame) => frame[2] === 11)!.subarray(1));
  const read = (command: number) => {
    text[1] = command;
    return decodeFinalmouseReport(FINALMOUSE_REPORT.slxInput, text);
  };
  assert.deepEqual(read(10), { dongleUsbFirmware: "8.0.4-924165a" });
  assert.deepEqual(read(11), { dongleRfFirmware: "8.0.4-924165a" });
  assert.deepEqual(read(12), { mouseFirmware: "8.0.4-924165a" });
  assert.deepEqual(read(14), { mouseSerial: "8.0.4-924165a" });
  text[3] = 2;
  assert.deepEqual(read(62), { profileNames: { 2: ".0.4-924165a" } });
});

test("a late DPI reply never answers the next write, and rounding is still reported", async () => {
  const falcon = (gapMs: number, lost?: number) => replyingDevice(0x0100, (command, low, high) => {
    const requested = low | (high << 8);
    if (command !== FINALMOUSE_COMMAND.dpi || requested === lost) return [];
    const applied = Math.floor(requested / 100) * 100;
    return [[3, [applied & 255, applied >> 8]]];
  }, gapMs);
  const { client, timing } = falcon(100);
  assert.equal(await client.setDpi(800), 800);
  assert.equal(await client.setDpi(1600), 1600);
  timing.gapMs = 5;
  assert.equal(await client.setDpi(1550), 1500);
  assert.equal(await client.setDpi(1550), 1500);
  assert.equal(await client.setDpi(1600), 1600);
  timing.gapMs = 95;
  assert.equal(await client.setDpi(1550), 1550);
  assert.equal(await client.setDpi(1600), 1600);

  const lossy = falcon(5, 800).client;
  assert.equal(await lossy.setDpi(800), 800);
  assert.equal(await lossy.setDpi(1550), 1500);

  for (const [requested, applied] of [[1600, 1600], [1550, 1500]] as const) {
    const mouse = falcon(100);
    assert.equal(await mouse.client.setDpi(800), 800);
    await mouse.client.close();
    mouse.timing.gapMs = 5;
    assert.equal(await mouse.newClient().setDpi(requested), applied);
  }
});

test("closing waits for queued DPI writes instead of reopening the mouse", async () => {
  const log: string[] = [];
  let opened = false;
  const device = {
    vendorId: 0x361d, productId: 0x0100, collections: [{ usagePage: 0xff00, usage: 1 }],
    get opened() { return opened; },
    async open() { opened = true; log.push("open"); },
    async close() { opened = false; log.push("close"); },
    addEventListener() {},
    removeEventListener() {},
    async sendReport(_reportId: number, data: ArrayBuffer) { log.push(String(new DataView(data).getUint16(3, true))); },
  } as unknown as HIDDevice;
  const client = new FinalmouseHidClient(device);
  const writes = [client.setDpi(800), client.setDpi(1600)];
  await client.close();
  assert.deepEqual(await Promise.all(writes), [800, 1600]);
  assert.deepEqual(log, ["open", "800", "1600", "close"]);
  assert.equal(opened, false);
});

test("a DPI write that never finishes does not keep the mouse open or reopen it", async () => {
  let opened = true;
  let opens = 0;
  let release = (): void => undefined;
  let writes = 0;
  const device = {
    vendorId: 0x361d,
    productId: 0x0100,
    productName: "UltralightX",
    get opened() { return opened; },
    collections: [],
    async open() { opened = true; opens += 1; },
    async close() { opened = false; },
    addEventListener() {},
    removeEventListener() {},
    sendReport() {
      writes += 1;
      return new Promise<void>((resolve) => { release = resolve; });
    },
  } as unknown as HIDDevice;
  const client = new FinalmouseHidClient(device);
  const stuck = client.setDpi(800).catch(() => undefined);
  const waiting = client.setDpi(1600);
  const refused = assert.rejects(waiting, /closed before the DPI change was sent/);
  await client.close();
  assert.equal(opened, false);
  release();
  await stuck;
  await refused;
  assert.equal(writes, 1);
  assert.equal(opens, 0);
  assert.equal(opened, false);
});
