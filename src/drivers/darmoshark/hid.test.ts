import assert from "node:assert/strict";
import test from "node:test";

import {
  DARMOSHARK_USAGE,
  DARMOSHARK_USAGE_PAGE,
  DARMOSHARK_VENDOR_ID,
  darmosharkFinishPacket,
} from "@openmouse/protocol/darmoshark";
import { DarmosharkHidClient } from "./hid.ts";

function hex(value: string): Uint8Array {
  const clean = value.replace(/\s+/g, "");
  return Uint8Array.from({ length: clean.length / 2 }, (_, index) =>
    Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16),
  );
}

// Live read-only captures from Darmoshark 8KPL Receiver (1915:0801) paired to
// Darmoshark M5 V2 (1915:0808).
const CAPTURED_HIBERNATE =
  "010087030006151908080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000d2";
const CAPTURED_AWAKE_STATUS =
  "0100990101061519080800480001ee02ee0205000603ff0205050206000000000000000000000000000000000000000000000000000000000000000000000077";
const CAPTURED_RECEIVER_VERSION =
  "0000a600007d0000190161026bd9e900107d00002601a92082ff0f0001f07d00001519080800000000000000000000000000000000000000000000000000001b";
const CAPTURED_MOUSE_VERSION =
  "4000a600f07d00000601c4d811ff650000000000000000000000000001f07d00001519080800000000000000000000000000000000000000000000000000008a";
const CAPTURED_SENSOR =
  "4400b6010000010102010001000103100e100eee02ee020000000000000000000000000000000000000000ff00ff00ff00ffffff000000000000000000000086";
const CAPTURED_SYSTEM =
  "440099033c003c0006040101010100010000f0010000000000000000000000000000000000000000000000000000000000000000000000000000000000000049";
const DEFAULT_BUTTONS = new Map<number, [number, number, number, number]>([
  [0, [0x01, 0x00, 0xf0, 0x00]],
  [1, [0x01, 0x00, 0xf1, 0x00]],
  [2, [0x01, 0x00, 0xf2, 0x00]],
  [3, [0x01, 0x00, 0xf4, 0x00]],
  [4, [0x01, 0x00, 0xf3, 0x00]],
  [10, [0x01, 0x00, 0xf8, 0x01]],
  [11, [0x01, 0x00, 0xf8, 0xff]],
]);

interface SimulatedM5V2Options {
  productId?: number;
  pairedProductId?: number;
  sleeping?: boolean;
}

function createSimulatedDevice(options: SimulatedM5V2Options = {}) {
  const productId = options.productId ?? 0x0801;
  let pairedPid = options.pairedProductId ?? 0x0808;
  let sleeping = options.sleeping ?? false;
  let mouseVersionMinorPatch = 0x06;

  const statusState = hex(CAPTURED_AWAKE_STATUS);
  statusState[8] = pairedPid & 0xff;
  statusState[9] = (pairedPid >> 8) & 0xff;

  const sensorState = hex(CAPTURED_SENSOR);
  const systemState = hex(CAPTURED_SYSTEM);
  const buttons = new Map<number, [number, number, number, number]>(
    [...DEFAULT_BUTTONS.entries()].map(([k, v]) => [k, [...v]]),
  );

  const listeners = new Set<(event: HIDInputReportEvent) => void>();
  const sent: Array<{ reportId: number; data: Uint8Array }> = [];

  const emit = (payload: Uint8Array): void => {
    const copy = new Uint8Array(payload);
    const view = new DataView(copy.buffer);
    queueMicrotask(() => {
      for (const listener of listeners) {
        listener({ reportId: 0, data: view } as unknown as HIDInputReportEvent);
      }
    });
  };

  const device = {
    vendorId: DARMOSHARK_VENDOR_ID,
    productId,
    productName: productId === 0x0801 ? "8KPL Receiver" : "Darmoshark M5 V2",
    opened: false,
    collections: [{ usagePage: DARMOSHARK_USAGE_PAGE, usage: DARMOSHARK_USAGE }],
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    addEventListener(type: string, listener: (event: HIDInputReportEvent) => void) {
      if (type === "inputreport") listeners.add(listener);
    },
    removeEventListener(type: string, listener: (event: HIDInputReportEvent) => void) {
      if (type === "inputreport") listeners.delete(listener);
    },
    async sendReport(reportId: number, data: BufferSource) {
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      const tx = new Uint8Array(view);
      sent.push({ reportId, data: tx });

      const routed = (tx[0]! & 0x40) !== 0;
      const family = tx[0]! & 0x3f;
      const sub = tx[3]!;

      if (sleeping && (routed || (family === 0x01 && sub === 0x01))) {
        const hib = hex(CAPTURED_HIBERNATE);
        hib[8] = pairedPid & 0xff;
        hib[9] = (pairedPid >> 8) & 0xff;
        emit(darmosharkFinishPacket(hib, false));
        return;
      }

      if (family === 0x00 && sub === 0x00) {
        const isReceiver = productId === 0x0801 || productId === 0x0805;
        const useMouseVer = !isReceiver || routed;
        const ver = hex(useMouseVer ? CAPTURED_MOUSE_VERSION : CAPTURED_RECEIVER_VERSION);
        if (useMouseVer) ver[8] = mouseVersionMinorPatch;
        ver[0] = routed ? 0x40 : 0x00;
        emit(darmosharkFinishPacket(ver, routed));
        return;
      }
      if (family === 0x01 && sub === 0x01) {
        emit(darmosharkFinishPacket(statusState, routed));
        return;
      }
      if (family === 0x02 && sub === 0x02) {
        statusState[12] = tx[4]!;
        const ack = new Uint8Array(64);
        ack[0] = 0x02;
        ack[2] = 0x82;
        ack[3] = 0x02;
        ack[4] = tx[4]!;
        emit(darmosharkFinishPacket(ack, routed));
        return;
      }
      if (family === 0x03 && sub === 0x03) {
        const idx = tx[4]!;
        const code = buttons.get(idx) ?? [0, 0, 0, 0];
        const reply = new Uint8Array(64);
        reply[0] = 0x03;
        reply[2] = 0x86;
        reply[3] = 0x03;
        reply[4] = idx;
        reply.set(code, 5);
        emit(darmosharkFinishPacket(reply, routed));
        return;
      }
      if (family === 0x03 && sub === 0x04) {
        const idx = tx[4]!;
        buttons.set(idx, [tx[5]!, tx[6]!, tx[7]!, tx[8]!]);
        const ack = new Uint8Array(64);
        ack[0] = 0x03;
        ack[2] = 0x85;
        ack[3] = 0x04;
        ack[4] = idx;
        emit(darmosharkFinishPacket(ack, routed));
        return;
      }
      if (family === 0x04 && sub === 0x01) {
        const reply = sensorState.slice();
        reply[0] = 0x04;
        emit(darmosharkFinishPacket(reply, routed));
        return;
      }
      if (family === 0x04 && sub === 0x02) {
        sensorState.set(tx.slice(4, 58), 4);
        const ack = new Uint8Array(64);
        ack[0] = 0x04;
        ack[2] = 0x81;
        ack[3] = 0x02;
        emit(darmosharkFinishPacket(ack, routed));
        return;
      }
      if (family === 0x04 && sub === 0x03) {
        const reply = systemState.slice();
        reply[0] = 0x04;
        emit(darmosharkFinishPacket(reply, routed));
        return;
      }
      if (family === 0x04 && sub === 0x04) {
        systemState.set(tx.slice(4, 20), 4);
        const ack = new Uint8Array(64);
        ack[0] = 0x04;
        ack[2] = 0x81;
        ack[3] = 0x04;
        emit(darmosharkFinishPacket(ack, routed));
        return;
      }
      if (family === 0x0a && sub === 0x01) {
        const ack = new Uint8Array(64);
        ack[0] = 0x0a;
        ack[2] = 0x81;
        ack[3] = 0x01;
        emit(darmosharkFinishPacket(ack, routed));
      }
    },
  };

  return {
    device: device as unknown as HIDDevice,
    sent,
    setSleeping(value: boolean) {
      sleeping = value;
    },
    setPairedMouse(nextPid: number, nextMinorPatch: number) {
      pairedPid = nextPid;
      mouseVersionMinorPatch = nextMinorPatch;
      statusState[8] = nextPid & 0xff;
      statusState[9] = (nextPid >> 8) & 0xff;
    },
  };
}

test("matches Darmoshark 0xFF0A collection and rejects Orbital or wrong usage pages", () => {
  const { device } = createSimulatedDevice({ productId: 0x0801 });
  assert.equal(DarmosharkHidClient.isSupported(device), true);

  const wired = createSimulatedDevice({ productId: 0x0808 }).device;
  assert.equal(DarmosharkHidClient.isSupported(wired), true);

  // Orbital Pathfinder V2 on the same vendor ID (0x1915:0x080c) must not match.
  const orbital = {
    vendorId: 0x1915,
    productId: 0x080c,
    collections: [{ usagePage: 0xff0a, usage: 1 }],
  } as unknown as HIDDevice;
  assert.equal(DarmosharkHidClient.isSupported(orbital), false);

  // Mouse boot interface (0x0001:0x0002) on 1915:0801 must not match.
  const bootMouse = {
    vendorId: 0x1915,
    productId: 0x0801,
    collections: [{ usagePage: 0x0001, usage: 0x0002 }],
  } as unknown as HIDDevice;
  assert.equal(DarmosharkHidClient.isSupported(bootMouse), false);
});

test("reads full Darmoshark M5 V2 status through the 8KPL Receiver", async () => {
  const { device } = createSimulatedDevice({ productId: 0x0801, pairedProductId: 0x0808 });
  const client = new DarmosharkHidClient(device);
  const status = await client.readStatus();

  assert.equal(status.brand, "Darmoshark");
  assert.equal(status.name, "Darmoshark M5 V2");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "2.4 GHz (Darmoshark 8KPL Receiver)");
  assert.equal(status.batteryPercent, 72);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.dpi, 750);
  assert.deepEqual(status.dpiStages, [3600, 750]);
  assert.equal(status.activeDpiStage, 1);
  assert.equal(status.pollingRateHz, 8000);
  assert.deepEqual(status.supportedPollingRates, [125, 500, 1000, 2000, 4000, 8000]);
  assert.equal(status.activeProfile, 1);
  assert.equal(status.profileCount, 5);
  assert.equal(status.liftOffDistance, "Medium");
  assert.equal(status.motionSync, true);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.rippleControl, false);
  assert.equal(status.powerMode, "Overclocked Gaming Mode");
  assert.deepEqual(status.powerModes, ["Off", "Esports Mode", "Overclocked Gaming Mode"]);
  assert.equal(status.angleTuning, 0);
  assert.equal(status.debounceMs, 4);
  assert.equal(status.sleepTimeout, 60);
  assert.deepEqual(status.firmware, ["v1.0.6", "Receiver v1.1.9"]);
  assert.deepEqual(status.buttonMappings, {
    Left: "Left Click",
    Right: "Right Click",
    Middle: "Middle Click",
    Forward: "Forward",
    Back: "Back",
    "Scroll Up": "Scroll Up",
    "Scroll Down": "Scroll Down",
  });
  await client.close();
});

test("identifies paired Darmoshark M5 V2 and hides settings when mouse is asleep behind receiver", async () => {
  const sim = createSimulatedDevice({ productId: 0x0801, pairedProductId: 0x0808, sleeping: true });
  const client = new DarmosharkHidClient(sim.device);

  const asleepStatus = await client.readStatus();
  assert.equal(asleepStatus.brand, "Darmoshark");
  assert.equal(asleepStatus.name, "Darmoshark M5 V2");
  assert.equal(asleepStatus.ui?.settingsReady, false);
  assert.deepEqual(asleepStatus.firmware, ["Receiver v1.1.9"]);

  // Waking the mouse allows the next readStatus() on the same client to load live settings.
  sim.setSleeping(false);
  const awakeStatus = await client.readStatus();
  assert.equal(awakeStatus.ui?.settingsReady, undefined);
  assert.equal(awakeStatus.dpi, 750);
  assert.equal(awakeStatus.pollingRateHz, 8000);
  await client.close();
});

test("round-trips DPI stages, polling rate, sensor settings, system timers, profiles, and buttons", async () => {
  const { device } = createSimulatedDevice({ productId: 0x0808, pairedProductId: 0x0808 });
  const client = new DarmosharkHidClient(device);

  assert.equal(await client.setDpi(1600), 1600);
  // Expanding stage count from 2 to 3 seeds stage 3 (which was 0 on factory hardware) with 1600 DPI.
  assert.equal(await client.setDpiStageCount(3), 3);
  assert.equal(await client.setActiveDpiStage(2), 2);
  assert.equal(await client.setDpiStageValue(0, 800), 800);

  assert.equal(await client.setPollingRate(4000), 4000);
  assert.equal(await client.setLiftOffDistance("Low"), "Low");
  assert.equal(await client.setMotionSync(false), false);
  assert.equal(await client.setAngleSnapping(true), true);
  assert.equal(await client.setRippleControl(true), true);
  assert.equal(await client.setPowerMode("Esports Mode"), "Esports Mode");
  assert.equal(await client.setPowerMode("Off"), "Off");
  assert.equal(await client.setPowerMode("Overclocked Gaming Mode"), "Overclocked Gaming Mode");
  assert.equal(await client.setPowerMode("Esports Mode"), "Esports Mode");
  await assert.rejects(() => client.setPowerMode("Turbo"), /no "Turbo" mode/);
  assert.equal(await client.setAngleTuning(-10), -10);
  assert.equal(await client.setDebounceTime(2), 2);
  assert.equal(await client.setSleepTimeout(300), 300);
  assert.equal(await client.setProfile(3), 3);

  await client.setButtonMapping("Back", "DPI Loop");
  await assert.rejects(() => client.setButtonMapping("Left", "Disabled"), /Left Click/);

  const status = await client.readStatus();
  assert.equal(status.connectionType, "Wired");
  assert.deepEqual(status.dpiStages, [800, 1600, 1600]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 4000);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.motionSync, false);
  assert.equal(status.angleSnapping, true);
  assert.equal(status.rippleControl, true);
  assert.equal(status.powerMode, "Esports Mode");
  assert.equal(status.angleTuning, -10);
  assert.equal(status.debounceMs, 2);
  assert.equal(status.sleepTimeout, 300);
  assert.equal(status.activeProfile, 3);
  assert.equal(status.buttonMappings?.Back, "DPI Loop");
  assert.deepEqual(status.firmware, ["v1.0.6"]);
  await client.close();
});

test("clears cached mouse firmware on re-pair and ignores late sendReport errors from expired transfers", async () => {
  const sim = createSimulatedDevice({ productId: 0x0801, pairedProductId: 0x0808 });
  const client = new DarmosharkHidClient(sim.device);

  const first = await client.readStatus();
  assert.equal(first.name, "Darmoshark M5 V2");
  assert.deepEqual(first.firmware, ["v1.0.6", "Receiver v1.1.9"]);

  // Re-pairing the same 8KPL Receiver to an M5 V2S (0x0815) with firmware v1.1.5 refreshes firmware.
  sim.setPairedMouse(0x0815, 0x15);
  const second = await client.readStatus();
  assert.equal(second.name, "Darmoshark M5 V2S");
  assert.deepEqual(second.firmware, ["v1.1.5", "Receiver v1.1.9"]);

  // Simulate a hung first routed sendReport whose rejection arrives after the retry waiter is installed.
  let rejectExpiredSend: ((err: Error) => void) | null = null;
  const realSend = sim.device.sendReport.bind(sim.device);
  let intercepted = false;
  sim.device.sendReport = ((reportId: number, data: BufferSource) => {
    const view = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
    if (!intercepted && (view[0]! & 0x40) !== 0) {
      intercepted = true;
      return new Promise<void>((_, reject) => {
        rejectExpiredSend = reject;
      });
    }
    if (rejectExpiredSend) {
      const staleReject = rejectExpiredSend;
      rejectExpiredSend = null;
      queueMicrotask(() => staleReject(new Error("late USB write timeout")));
    }
    return realSend(reportId, data);
  }) as HIDDevice["sendReport"];

  assert.equal(await client.setMotionSync(true), true);
  await client.close();
});
