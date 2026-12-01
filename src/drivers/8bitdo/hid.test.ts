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
  // Every frame sent is a read (op byte 01) of a known command.
  for (const report of sent) {
    assert.equal(report.length, 64);
    assert.equal(report[3], 0x01);
  }
  assert.deepEqual(sent.map((r) => r[0] === 0x06 ? `06 ${r[1]} ${r[2]}` : `01 06 ${r[2]}`), [
    "06 3 10", "01 06 18", "01 06 40", "01 06 13", "01 06 38", "01 06 37",
  ]);
});

test("readStatus stops after the link query when the mouse is asleep", async () => {
  const { device, sent } = fakeDevice({ replies: { "06 03 0a 01": "26 03 0a 11" } });
  const status = await new EightBitDoHidClient(device).readStatus();
  assert.equal(sent.length, 1);
  assert.equal(status.dpi, 0);
  assert.equal(status.ui?.valuesVerified, false);
  assert.match(status.ui?.statusNote ?? "", /asleep/);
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
  assert.match(status.ui?.statusNote ?? "", /asleep/);
});
