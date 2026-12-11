import assert from "node:assert/strict";
import test from "node:test";
import { EightBitDoHidClient } from "./hid.ts";
import {
  EIGHTBITDO_R8_BLUETOOTH_PRODUCT_ID,
  EIGHTBITDO_R8_RECEIVER_PRODUCT_ID,
  EIGHTBITDO_REPORT_SIZE,
  EIGHTBITDO_USAGE,
  EIGHTBITDO_USAGE_PAGE,
  EIGHTBITDO_VENDOR_ID,
} from "../../8bitdo/index.ts";

const frame = (hex: string) => {
  const out = new Uint8Array(EIGHTBITDO_REPORT_SIZE);
  out.set(hex.trim().split(/\s+/).map((b) => Number.parseInt(b, 16)));
  return out;
};

// Replies read from a Retro R8 N Edition, keyed by the first four request bytes.
const LINKED: Record<string, string> = {
  "06 03 0a 01": "26 03 0a 11 01",
  "01 06 12 01": "01 06 12 11 06 01 b0 04 20 03 b0 04 40 06 60 09 80 0c 00 19",
  "01 06 28 01": "01 06 28 11 00 3f 20 03 b0 04 40 06 60 09 80 0c 00 19",
  "01 06 0d 01": "01 06 0d 11 05 01 00 00 fa 00 f4 01 e8 03 d0 07 a0 0f",
  "01 06 26 01": "01 06 26 11 01",
  "01 06 25 01": "01 06 25 11 00 00 00 01",
  "06 02 03 01": "26 02 03 11 50 00 10 03 02 50 01 00 0a 25 02 27 17 20 0e 01",
  "01 04 04 01": "01 04 04 11 50 00 10 03 01 50 01 00 0b 25 12 30 10 50 03",
};
/** The receiver acknowledges every mouse request at once, before the mouse answers. */
const FORWARDED = (request: Uint8Array) =>
  `21 06 ${request[2]!.toString(16).padStart(2, "0")} 01 ${"00 ".repeat(36)}14`;

type Listener = (event: HIDInputReportEvent) => void;

function fakeDevice(options: {
  replies?: Record<string, string>;
  silent?: boolean;
  usagePage?: number;
  productId?: number;
} = {}) {
  const sent: Uint8Array[] = [];
  const listeners = new Set<Listener>();
  const emit = (data: Uint8Array) => {
    const event = { reportId: 0, data: new DataView(data.buffer) } as unknown as HIDInputReportEvent;
    for (const listener of [...listeners]) listener(event);
  };
  const device = {
    vendorId: EIGHTBITDO_VENDOR_ID,
    productId: options.productId ?? EIGHTBITDO_R8_RECEIVER_PRODUCT_ID,
    productName: "8BitDo Retro R8 Mouse Adapter",
    opened: false,
    collections: [
      { usagePage: 0x01, usage: 0x02, featureReports: [], inputReports: [], outputReports: [], children: [] },
      { usagePage: options.usagePage ?? EIGHTBITDO_USAGE_PAGE, usage: EIGHTBITDO_USAGE, featureReports: [], inputReports: [], outputReports: [], children: [] },
    ],
    open: async () => { (device as { opened: boolean }).opened = true; },
    close: async () => {},
    addEventListener: (_type: string, listener: Listener) => { listeners.add(listener); },
    removeEventListener: (_type: string, listener: Listener) => { listeners.delete(listener); },
    sendReport: async (_reportId: number, data: Uint8Array) => {
      const request = new Uint8Array(data);
      sent.push(request);
      if (options.silent) return;
      const key = [...request.subarray(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join(" ");
      const answer = (options.replies ?? LINKED)[key];
      // As on hardware: the receiver's acknowledgement first, then (if the
      // mouse answers) its reply a few ms later; plus an unrelated report the
      // client must skip.
      queueMicrotask(() => {
        emit(frame("01 06 7f 11 aa"));
        if (request[0] === 0x01) emit(frame(FORWARDED(request)));
        // A later microtask, not a timer: the suite collapses timers, the
        // driver's timeout included.
        if (answer) queueMicrotask(() => emit(frame(answer)));
      });
    },
  } as unknown as HIDDevice;
  return { device, sent };
}

test("isSupported needs 8BitDo's VID, the R8 receiver PID and the 0xFF00 collection", () => {
  assert.equal(EightBitDoHidClient.isSupported(fakeDevice().device), true);
  assert.equal(EightBitDoHidClient.isSupported(fakeDevice({ usagePage: 0xff0b }).device), false);
  assert.equal(EightBitDoHidClient.isSupported(fakeDevice({ productId: EIGHTBITDO_R8_BLUETOOTH_PRODUCT_ID }).device), false);
});

test("readStatus reports DPI, stages, polling, lift-off and edition from read-only replies", async () => {
  const { device, sent } = fakeDevice();
  const status = await new EightBitDoHidClient(device).readStatus();
  assert.equal(status.brand, "8BitDo");
  assert.equal(status.name, "8BitDo Retro R8 Mouse (N Edition)");
  assert.equal(status.dpi, 1200);
  assert.deepEqual(status.dpiStages, [800, 1200, 1600, 2400, 3200, 6400]);
  assert.equal(status.activeDpiStage, 1);
  assert.equal(status.pollingRateHz, 500);
  assert.deepEqual(status.supportedPollingRates, [250, 500, 1000, 2000, 4000]);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.batteryPercent, null);
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.ui?.valuesVerified, true);
  assert.deepEqual(status.firmware, ["Mouse 11.03", "Receiver 10.14"]);
  // Every frame sent is a read (op byte 01) of a known command.
  for (const report of sent) {
    assert.equal(report.length, 64);
    assert.equal(report[3], 0x01);
  }
  const head = (r: Uint8Array) => [...r.subarray(0, 3)].map((b) => b.toString(16).padStart(2, "0")).join(" ");
  assert.deepEqual(sent.map(head), [
    "06 03 0a", "06 02 03", "01 06 12", "01 06 28", "01 06 0d", "01 06 26", "01 06 25", "01 04 04",
  ]);
});

test("readStatus stops after the receiver queries when the mouse is asleep", async () => {
  const { device, sent } = fakeDevice({ replies: {
    "06 03 0a 01": "26 03 0a 11",
    "06 02 03 01": LINKED["06 02 03 01"]!,
  } });
  const status = await new EightBitDoHidClient(device).readStatus();
  // Link and receiver version only: nothing goes over the air.
  assert.equal(sent.length, 2);
  assert.deepEqual(status.firmware, ["Receiver 10.14"]);
  assert.equal(status.dpi, 0);
  assert.equal(status.ui?.valuesVerified, false);
  assert.match(status.ui?.statusNote ?? "", /asleep/);
  // The app shows its own "receiver cannot detect the mouse" note for this.
  assert.equal(status.ui?.receiverOnly, true);
});

test("a mouse that stops answering leaves the values empty instead of throwing", async () => {
  const { device } = fakeDevice({ replies: { "06 03 0a 01": "26 03 0a 11 01" } });
  const status = await new EightBitDoHidClient(device).readStatus();
  assert.equal(status.dpi, 0);
  assert.equal(status.dpiStages, undefined);
  assert.equal(status.pollingRateHz, 0);
  assert.equal(status.ui?.valuesVerified, false);
});

test("a receiver that never replies times out", async () => {
  const { device } = fakeDevice({ silent: true });
  const status = await new EightBitDoHidClient(device).readStatus();
  assert.equal(status.dpi, 0);
  // Not the asleep note: moving the mouse does not fix a silent receiver.
  assert.match(status.ui?.statusNote ?? "", /receiver did not answer/);
  assert.equal(status.ui?.receiverOnly, undefined);
});

/**
 * A stateful R8 behind its receiver: writes change what later reads return,
 * the way the hardware did. Replies: the receiver's ack, then the mouse's
 * `01 06 <cmd> 11|14` a microtask later.
 */
function statefulDevice(options: { missReadAfterStageChange?: boolean; missFirstReadOf?: number } = {}) {
  const state = {
    active: 1,
    tables: [[800, 1200, 1600, 2400, 3200, 6400], [800, 1200, 1600, 2400, 3200, 6400]],
    rates: [250, 500, 1000, 2000, 4000, 0],
    rateIndex: 1,
    liftOff: 1,
  };
  const le = (v: number) => [v & 0xff, (v >> 8) & 0xff];
  const writes: Uint8Array[] = [];
  let missNextActiveRead = false;
  let missNextReadOf = options.missFirstReadOf ?? null;
  const listeners = new Set<Listener>();
  const emit = (values: number[]) => {
    const data = new Uint8Array(EIGHTBITDO_REPORT_SIZE);
    data.set(values);
    const event = { reportId: 0, data: new DataView(data.buffer) } as unknown as HIDInputReportEvent;
    for (const listener of [...listeners]) listener(event);
  };
  const answer = (r: Uint8Array): number[] | null => {
    if (r[0] === 0x06) return r[1] === 0x03 && r[2] === 0x0a ? [0x26, 0x03, 0x0a, 0x11, 1] : null;
    const [, , cmd, op] = r;
    if (op === 0x01) {
      if (cmd === missNextReadOf) {
        missNextReadOf = null;
        return null;
      }
      if (cmd === 0x12 && missNextActiveRead) {
        missNextActiveRead = false;
        return null;
      }
      if (cmd === 0x12) return [1, 6, 0x12, 0x11, 6, state.active, ...le(state.tables[0]![state.active]!), ...state.tables[0]!.flatMap(le)];
      if (cmd === 0x28) return [1, 6, 0x28, 0x11, r[4]!, 0x3f, ...state.tables[r[4]!]!.flatMap(le)];
      if (cmd === 0x0d) return [1, 6, 0x0d, 0x11, 5, state.rateIndex, 0, 0, ...state.rates.flatMap(le)];
      if (cmd === 0x26) return [1, 6, 0x26, 0x11, state.liftOff];
      return null;
    }
    writes.push(new Uint8Array(r));
    if (cmd === 0x26) state.liftOff = r[4]!;
    if (cmd === 0x12) {
      state.active = r[5]!;
      missNextActiveRead = options.missReadAfterStageChange === true;
    }
    if (cmd === 0x28) state.tables[r[4]!] = Array.from({ length: 6 }, (_, i) => r[6 + i * 2]! | (r[7 + i * 2]! << 8));
    if (cmd === 0x0d) state.rateIndex = r[5]!;
    return [1, 6, cmd!, 0x14];
  };
  const device = {
    vendorId: EIGHTBITDO_VENDOR_ID,
    productId: EIGHTBITDO_R8_RECEIVER_PRODUCT_ID,
    productName: "8BitDo Retro R8 Mouse Adapter",
    opened: true,
    collections: [{ usagePage: EIGHTBITDO_USAGE_PAGE, usage: EIGHTBITDO_USAGE, featureReports: [], inputReports: [], outputReports: [], children: [] }],
    open: async () => {},
    close: async () => {},
    addEventListener: (_type: string, listener: Listener) => { listeners.add(listener); },
    removeEventListener: (_type: string, listener: Listener) => { listeners.delete(listener); },
    sendReport: async (_reportId: number, data: Uint8Array) => {
      const request = new Uint8Array(data);
      const reply = answer(request);
      queueMicrotask(() => {
        if (request[0] === 0x01) emit([0x21, 0x06, request[2]!, 0x01]);
        if (reply) queueMicrotask(() => emit(reply));
      });
    },
  } as unknown as HIDDevice;
  return { device, state, writes };
}

const head4 = (r: Uint8Array) => [...r.subarray(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join(" ");

test("setPollingRate writes the index and reads it back", async () => {
  const { device, state, writes } = statefulDevice();
  assert.equal(await new EightBitDoHidClient(device).setPollingRate(1000), 1000);
  assert.equal(state.rateIndex, 2);
  // The rate list itself is written back unchanged.
  assert.deepEqual(state.rates, [250, 500, 1000, 2000, 4000, 0]);
  assert.deepEqual(writes.map(head4), ["01 06 0d 04"]);
  await assert.rejects(new EightBitDoHidClient(device).setPollingRate(8000), /not supported/);
});

test("setActiveDpiStage selects a stage and sends its DPI", async () => {
  const { device, state, writes } = statefulDevice();
  assert.equal(await new EightBitDoHidClient(device).setActiveDpiStage(3), 3);
  assert.equal(state.active, 3);
  assert.equal(head4(writes[0]!), "01 06 12 04");
  assert.deepEqual([...writes[0]!.subarray(4, 8)], [6, 3, 0x60, 0x09]);
  await assert.rejects(new EightBitDoHidClient(device).setActiveDpiStage(6), /between 1 and 6/);
});

test("setDpiStageValue writes both axes and follows the active stage", async () => {
  const { device, state, writes } = statefulDevice();
  const client = new EightBitDoHidClient(device);
  // Stage 1 (slot 1) is active, so the active DPI is rewritten too.
  assert.equal(await client.setDpiStageValue(1, 1300), 1300);
  assert.deepEqual(state.tables, [[800, 1300, 1600, 2400, 3200, 6400], [800, 1300, 1600, 2400, 3200, 6400]]);
  assert.deepEqual(writes.map(head4), ["01 06 28 04", "01 06 28 04", "01 06 12 04"]);
  await assert.rejects(client.setDpiStageValue(1, 1325), /steps of 50/);
});

test("setDpi changes the active stage's DPI", async () => {
  const { device, state } = statefulDevice();
  assert.equal(await new EightBitDoHidClient(device).setDpi(1100), 1100);
  assert.equal(state.tables[0]![1], 1100);
});

test("setLiftOffDistance maps Low and High to levels 1 and 2", async () => {
  const { device, state } = statefulDevice();
  const client = new EightBitDoHidClient(device);
  assert.equal(await client.setLiftOffDistance("High"), "High");
  assert.equal(state.liftOff, 2);
  await assert.rejects(client.setLiftOffDistance("Medium"), /Low and High/);
});

test("readStatus enables the settings once the mouse answers", async () => {
  const { device } = statefulDevice();
  const status = await new EightBitDoHidClient(device).readStatus();
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.receiverOnly, undefined);
  assert.equal(status.ui?.dpiStageEditor?.maxDpi, 26000);
  assert.equal(status.ui?.hideSingleDpi, true);
});

test("readStatus retries a settings read the mouse misses", async () => {
  const { device } = statefulDevice({ missFirstReadOf: 0x0d });
  const status = await new EightBitDoHidClient(device).readStatus();
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.ui?.settingsReady, true);
});

test("concurrent stage edits each keep their change", async () => {
  const { device, state } = statefulDevice();
  const client = new EightBitDoHidClient(device);
  // Each one rewrites the whole table, so interleaved they would undo each other.
  assert.deepEqual(await Promise.all([client.setDpiStageValue(0, 900), client.setDpiStageValue(5, 6000)]), [900, 6000]);
  assert.deepEqual(state.tables[0], [900, 1200, 1600, 2400, 3200, 6000]);
  assert.deepEqual(state.tables[1], [900, 1200, 1600, 2400, 3200, 6000]);
});

test("a read the mouse misses right after a stage change is retried", async () => {
  const { device, state } = statefulDevice({ missReadAfterStageChange: true });
  assert.equal(await new EightBitDoHidClient(device).setActiveDpiStage(0), 0);
  assert.equal(state.active, 0);
});
