import assert from "node:assert/strict";
import test from "node:test";
import { VaxeeHidClient } from "./hid.ts";
import { VAXEE_COMMAND, VAXEE_REPORT_ID } from "@openmouse/protocol/vaxee";

function device(productId = 0x2002, options: { ignoreWrites?: boolean; standardMode?: boolean; mousePid?: number; batterySteps?: number; dpiStages?: number[]; activeStage?: number; staleDpiStageOnce?: number; debounceMs?: number; motionSync?: boolean; performanceMode?: boolean; trackingTrajectory?: "Smooth" | "Stable" } = {}) {
  let rateCode = 2;
  let lod = 1;
  const targetPid = options.mousePid ?? 0x1011;
  const batterySteps = options.batterySteps ?? 13;
  const dpiStages = [...(options.dpiStages ?? [800, 800, 800, 800])];
  const twoByteTracking = new Set([0x2002, 0x1014, 0x1015]).has(productId);
  let activeStage = options.activeStage ?? 0;
  let debounceIndex = options.debounceMs === undefined ? 1 : [2, 3, 4, 8, 0].indexOf(options.debounceMs) + 1;
  let motionSync = options.motionSync ?? false;
  let performanceMode = options.performanceMode ?? !options.standardMode;
  let trajectory = options.trackingTrajectory === "Stable" ? 1 : 0;
  let pending: Uint8Array | null = null;
  let staleDpiStage = options.staleDpiStageOnce ?? null;
  const writes: Uint8Array[] = [];
  const combinedTracking = (): number => (performanceMode ? 1 : 2) + (motionSync ? 2 : 0);
  const hid = {
    vendorId: 0x3057,
    productId,
    productName: "VAXEE receiver",
    opened: false,
    collections: [{
      usagePage: 0xff05, usage: 1, children: [],
      featureReports: [{ reportId: VAXEE_REPORT_ID, items: [{ reportSize: 8, reportCount: 63 }] }],
    }],
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendFeatureReport(reportId: number, buffer: BufferSource) {
      assert.equal(reportId, VAXEE_REPORT_ID);
      pending = new Uint8Array(buffer as ArrayBuffer);
      writes.push(pending);
      if (pending[2] === 2 && !options.ignoreWrites) {
        if (pending[1] === VAXEE_COMMAND.dpiStage) activeStage = pending[4]! - 1;
        if (pending[1] === VAXEE_COMMAND.dpiValue) {
          const stage = pending[4]! - 1;
          dpiStages[stage] = pending[5]! | (pending[6]! << 8);
        }
        if (pending[1] === VAXEE_COMMAND.polling) rateCode = pending[4]!;
        if (pending[1] === VAXEE_COMMAND.lod) lod = pending[4]!;
        if (pending[1] === VAXEE_COMMAND.debounce) debounceIndex = pending[4]!;
        if (pending[1] === VAXEE_COMMAND.trajectory) trajectory = pending[4]!;
        if (pending[1] === VAXEE_COMMAND.tracking) {
          if (twoByteTracking) {
            performanceMode = pending[4] === 1;
            motionSync = pending[5] === 1;
          } else {
            const combined = pending[4]!;
            performanceMode = combined === 1 || combined === 3;
            motionSync = combined === 3 || combined === 4;
          }
        }
      }
    },
    async receiveFeatureReport(reportId: number) {
      assert.equal(reportId, VAXEE_REPORT_ID);
      assert.ok(pending);
      const command = pending[1]!;
      const reply = new Uint8Array(64);
      const requestedStage = pending[4]!;
      const stageDpi = dpiStages[requestedStage - 1] ?? 800;
      const data = command === VAXEE_COMMAND.mousePid ? [targetPid & 0xff, targetPid >> 8]
        : command === VAXEE_COMMAND.dpiStage ? [activeStage + 1]
        : command === VAXEE_COMMAND.dpiEnabled ? [1, 1, 1, 1]
        : command === VAXEE_COMMAND.dpiValue ? [requestedStage, stageDpi & 255, stageDpi >> 8]
        : command === VAXEE_COMMAND.polling ? [rateCode]
        : command === VAXEE_COMMAND.tracking
          ? (twoByteTracking ? [performanceMode ? 1 : 0, motionSync ? 1 : 0] : [combinedTracking()])
        : command === VAXEE_COMMAND.lod ? [lod]
        : command === VAXEE_COMMAND.debounce ? [debounceIndex]
        : command === VAXEE_COMMAND.trajectory ? [trajectory]
        : command === VAXEE_COMMAND.battery ? [batterySteps]
        : command === VAXEE_COMMAND.charging ? [0]
        : command === VAXEE_COMMAND.firmware ? [1, 2] : [1];
      if (command === VAXEE_COMMAND.dpiValue && requestedStage === staleDpiStage) {
        staleDpiStage = null;
        data[0] = requestedStage - 1;
      }
      // Windows WebHID keeps the report ID at byte 0. Read replies carry type
      // 0x01 followed by the payload length; write acks carry 0x03 0x01 0x01.
      if (pending[2] === 1) reply.set([0x0e, 0xa5, command, 1, data.length, ...data]);
      else reply.set([0x0e, 0xa5, command, 3, 1, 1]);
      return new DataView(reply.buffer);
    },
  } as unknown as HIDDevice;
  return { hid, writes };
}

test("VAXEE recognizes only the vendor feature collection", () => {
  const { hid } = device();
  assert.equal(VaxeeHidClient.isSupported(hid), true);
  assert.equal(VaxeeHidClient.isSupported({ ...hid, vendorId: 0x3058 } as HIDDevice), false);
  assert.equal(VaxeeHidClient.isSupported({ ...hid, collections: [] } as unknown as HIDDevice), false);
});

test("VAXEE refuses high polling in standard mode and reports ignored writes", async () => {
  const standard = device(0x2002, { standardMode: true });
  await assert.rejects(() => new VaxeeHidClient(standard.hid).setPollingRate(4000), /standard mode/);
  assert.equal(standard.writes.some((report) => report[1] === VAXEE_COMMAND.polling && report[2] === 2), false);

  const ignored = device(0x2002, { ignoreWrites: true });
  await assert.rejects(() => new VaxeeHidClient(ignored.hid).setDpi(1600), /did not persist/);
});

test("VAXEE status decodes battery steps and writes verify against read-back", async () => {
  const { hid, writes } = device();
  const client = new VaxeeHidClient(hid);
  const status = await client.readStatus();
  assert.equal(status.name, "VAXEE NP-01S V2 Wireless");
  assert.equal(status.batteryPercent, 65);
  assert.equal(status.dpi, 800);
  assert.equal(status.debounceMs, 2);
  assert.equal(status.motionSync, false);
  assert.equal(status.performanceMode, true);
  assert.equal(status.trackingTrajectory, "Smooth");
  assert.deepEqual(client.getDebounceOptions(), [0, 2, 3, 4, 8]);
  assert.equal(await client.setDpi(1600), 1600);
  assert.equal(await client.setPollingRate(4000), 4000);
  assert.equal(await client.setLiftOffDistance("High"), "High");
  assert.ok(writes.some((report) => report[1] === VAXEE_COMMAND.dpiValue && report[2] === 2));
  await assert.rejects(() => client.setDpi(1651), RangeError);
  await assert.rejects(() => client.setPollingRate(125), RangeError);
});

test("VAXEE retries a reply that answers another command", async () => {
  const { hid } = device();
  const receive = hid.receiveFeatureReport.bind(hid);
  let first = true;
  hid.receiveFeatureReport = async (reportId: number) => {
    if (first) {
      first = false;
      const reply = new Uint8Array(64);
      reply.set([0x0e, 0xa5, VAXEE_COMMAND.polling, 1, 1, 2]);
      return new DataView(reply.buffer);
    }
    return receive(reportId);
  };
  const status = await new VaxeeHidClient(hid).readStatus();
  assert.equal(first, false);
  assert.equal(status.name, "VAXEE NP-01S V2 Wireless");
  assert.equal(status.dpi, 800);
});

test("VAXEE retries a DPI reply that answers the previous stage", async () => {
  const { hid } = device(0x2001, {
    mousePid: 0x1010,
    dpiStages: [400, 800, 1600, 3200], activeStage: 2,
    staleDpiStageOnce: 2,
  });
  const status = await new VaxeeHidClient(hid).readStatus();
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200]);
  assert.equal(status.dpi, 1600);
  assert.equal(status.activeDpiStage, 2);
});

test("VAXEE retries a stale DPI read-back after a stage write", async () => {
  const { hid } = device(0x2001, {
    mousePid: 0x1010,
    dpiStages: [400, 800, 1600, 3200], activeStage: 2,
    staleDpiStageOnce: 3,
  });
  const client = new VaxeeHidClient(hid);
  assert.equal(await client.setDpiStageValue(2, 2000), 2000);
});

test("VAXEE reselects the active stage after a DPI write", async () => {
  const { hid, writes } = device(0x2001, {
    mousePid: 0x1010,
    dpiStages: [400, 800, 1600, 3200], activeStage: 2,
  });
  const client = new VaxeeHidClient(hid);
  writes.length = 0;
  await client.setDpiStageValue(1, 900);
  assert.equal(writes.some((report) => report[1] === VAXEE_COMMAND.dpiStage && report[2] === 2), false);
  writes.length = 0;
  await client.setDpiStageValue(2, 2000);
  assert.ok(writes.some((report) => report[1] === VAXEE_COMMAND.dpiStage && report[2] === 2 && report[4] === 3));
  assert.equal((await client.readStatus()).dpi, 2000);
});

test("VAXEE refuses Standard tracking mode over USB", async () => {
  const { hid } = device(0x1010, {
    mousePid: 0x1010,
    dpiStages: [400, 800, 1600, 3200], activeStage: 2,
  });
  const client = new VaxeeHidClient(hid);
  const status = await client.readStatus();
  assert.equal(status.connectionType, "Wired");
  assert.deepEqual(status.supportedPollingRates, [500, 1000]);
  await assert.rejects(() => client.setPerformanceMode(false), /USB/);
  assert.equal(await client.setMotionSync(true), true);
  assert.equal(await client.setMotionSync(false), false);
});

test("VAXEE refuses Standard mode above 1,000 Hz", async () => {
  const { hid } = device(0x2001, {
    mousePid: 0x1010,
    dpiStages: [400, 800, 1600, 3200], activeStage: 2,
  });
  const client = new VaxeeHidClient(hid);
  assert.equal(await client.setPollingRate(4000), 4000);
  await assert.rejects(() => client.setPerformanceMode(false), /current: 4,000 Hz/);
  assert.equal(await client.setPollingRate(1000), 1000);
  assert.equal(await client.setPerformanceMode(false), false);
});

test("VAXEE exposes the four DPI stages and writes them", async () => {
  const { hid } = device(0x2001, {
    mousePid: 0x1010, batterySteps: 7,
    dpiStages: [400, 800, 800, 3200], activeStage: 2,
  });
  const client = new VaxeeHidClient(hid);
  const status = await client.readStatus();
  assert.equal(status.name, "VAXEE E1 Wireless");
  assert.equal(status.batteryPercent, 35);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "2.4 GHz receiver");
  assert.deepEqual(status.supportedPollingRates, [500, 1000, 2000, 4000]);
  assert.deepEqual(status.dpiStages, [400, 800, 800, 3200]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 800);
  assert.deepEqual(status.ui?.dpiStageEditor, {
    maxStages: 4, countEditable: false, minDpi: 100, maxDpi: 26000, stepDpi: 50,
  });

  assert.equal(await client.setDpiStageValue(0, 1600), 1600);
  assert.equal(await client.setActiveDpiStage(0), 0);
  const afterStageWrite = await client.readStatus();
  assert.deepEqual(afterStageWrite.dpiStages, [1600, 800, 800, 3200]);
  assert.equal(afterStageWrite.activeDpiStage, 0);
  assert.equal(afterStageWrite.dpi, 1600);

  assert.equal(await client.setDpi(1200), 1200);
  assert.equal((await client.readStatus()).dpi, 1200);
  await assert.rejects(() => client.setDpiStageValue(4, 800), /between 0 and 3/);
  await assert.rejects(() => client.setActiveDpiStage(-1), /between 0 and 3/);
});

test("VAXEE writes click latency, Motion Sync, tracking mode and trajectory", async () => {
  const { hid } = device(0x2001, {
    mousePid: 0x1010,
    dpiStages: [400, 800, 800, 3200], activeStage: 2,
  });
  const client = new VaxeeHidClient(hid);
  const before = await client.readStatus();
  assert.equal(before.debounceMs, 2);
  assert.equal(before.motionSync, false);
  assert.equal(before.performanceMode, true);
  assert.equal(before.trackingTrajectory, "Smooth");

  assert.equal(await client.setDebounceTime(0), 0);
  assert.equal(await client.setMotionSync(true), true);
  assert.equal(await client.setPerformanceMode(false), false);
  assert.equal(await client.setTrackingTrajectory("Stable"), "Stable");

  const after = await client.readStatus();
  assert.equal(after.debounceMs, 0);
  assert.equal(after.motionSync, true);
  assert.equal(after.performanceMode, false);
  assert.equal(after.trackingTrajectory, "Stable");
  await assert.rejects(() => client.setDebounceTime(5), RangeError);
  await assert.rejects(() => client.setTrackingTrajectory("Fast" as never), RangeError);
  await assert.rejects(() => client.setPollingRate(4000), /standard mode/);
});

test("VAXEE still reads status when a model does not answer the newer settings", async () => {
  const { hid } = device();
  const skipped = new Set<number>([VAXEE_COMMAND.debounce, VAXEE_COMMAND.tracking, VAXEE_COMMAND.trajectory]);
  let last = 0;
  const send = hid.sendFeatureReport.bind(hid);
  const receive = hid.receiveFeatureReport.bind(hid);
  hid.sendFeatureReport = async (reportId: number, data: BufferSource) => {
    last = new Uint8Array(data as ArrayBuffer)[1]!;
    return send(reportId, data);
  };
  hid.receiveFeatureReport = async (reportId: number) => {
    if (skipped.has(last)) throw new Error("no reply");
    return receive(reportId);
  };
  const status = await new VaxeeHidClient(hid).readStatus();
  assert.equal(status.dpi, 800);
  assert.equal(status.debounceMs, null);
  assert.equal(status.motionSync, null);
  assert.equal(status.performanceMode, null);
  assert.equal(status.trackingTrajectory, null);
});
