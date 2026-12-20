import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const { AtkBitmouseHidClient } = await import("./bitmouse-hid.ts");
const {
  BITMOUSE_COMMAND,
  BITMOUSE_COMMAND_CODE,
  BITMOUSE_FRAME_LENGTH,
  BITMOUSE_PAYLOAD_OFFSET,
  BITMOUSE_REPORT_ID,
} = await import("@openmouse/protocol/bitmouse");

/**
 * BITMOUSE driver tests per product, against a small simulator of the mouse. Its
 * memory and config block start as the VXE R1 NK read in
 * captures/vxe-r1-nk/wired.json, so the R1 NK expectations are values that
 * hardware reported. The ATK ZERO runs on the same simulator (the memory layout
 * is the same) to pin the behavior of the models that write.
 */

interface Exchange { name: string; request: string; reply: string | null }
const capture = JSON.parse(
  readFileSync(new URL("../../../captures/vxe-r1-nk/wired.json", import.meta.url), "utf8"),
) as { trace: Exchange[] };

const bytes = (hex: string) => Uint8Array.from(hex.split(" ").map((part) => parseInt(part, 16)));

/** Reply frames in the capture carry the report id first, then 0x72, status, length, sn, command, length, payload. */
const REPLY_PAYLOAD = 7;

function capturedMemory(): Uint8Array {
  const memory = new Uint8Array(0x1000);
  for (const entry of capture.trace) {
    if (!entry.name.includes("read memory") || !entry.reply) continue;
    const request = bytes(entry.request);
    const reply = bytes(entry.reply);
    const address = request[8]! | (request[9]! << 8);
    const length = request[10]!;
    memory.set(reply.subarray(REPLY_PAYLOAD + 3, REPLY_PAYLOAD + 3 + length), address);
  }
  return memory;
}

function capturedConfig(): Uint8Array {
  const entry = capture.trace.find((item) => item.name.startsWith("0x09 get config block"))!;
  return bytes(entry.reply!).slice(REPLY_PAYLOAD, REPLY_PAYLOAD + 18);
}

interface SimOptions {
  productId?: number;
  /** cid,mid the simulated mouse answers with. */
  cidMid?: [number, number];
}

function simulate(options: SimOptions = {}) {
  const productId = options.productId ?? 0x124c;
  const identity = { cid: (options.cidMid ?? [2, 8])[0], mid: (options.cidMid ?? [2, 8])[1] };
  const memory = capturedMemory();
  const config = capturedConfig();
  const sent: Uint8Array[] = [];
  const listeners: Array<(event: HIDInputReportEvent) => void> = [];

  const emit = (commandId: number, target: number, payload: readonly number[]) => {
    const frame = new Uint8Array(BITMOUSE_FRAME_LENGTH);
    frame[0] = BITMOUSE_COMMAND_CODE;
    frame[2] = 0x3b;
    frame[3] = target;
    frame[4] = commandId;
    frame[5] = payload.length;
    frame.set(payload, 6);
    const event = { reportId: BITMOUSE_REPORT_ID, data: new DataView(frame.buffer) } as HIDInputReportEvent;
    for (const listener of [...listeners]) listener(event);
  };

  const handle = (frame: Uint8Array) => {
    const commandId = frame[5]!;
    const target = frame[4]!;
    const args = frame.subarray(BITMOUSE_PAYLOAD_OFFSET);
    switch (commandId) {
      case BITMOUSE_COMMAND.mouseCidMid: emit(commandId, target, [0, identity.cid, identity.mid, 0, 0, 0]); break;
      case BITMOUSE_COMMAND.getDeviceVersion: emit(commandId, target, [1, 0, 12, 0x43]); break;
      case BITMOUSE_COMMAND.getDongleVersion: emit(commandId, target, [1, 0, 20, 0x41]); break;
      case BITMOUSE_COMMAND.getDongleConnectStatus: emit(commandId, target, [target === 0 ? 1 : 0]); break;
      case BITMOUSE_COMMAND.getBatteryLevel: emit(commandId, target, [83, 0xcc, 0x0f]); break;
      case BITMOUSE_COMMAND.getBatteryChargingStatus: emit(commandId, target, [0, 0xcc, 0x0f]); break;
      case BITMOUSE_COMMAND.getCurrentMouseConfig: emit(commandId, target, [...config]); break;
      case BITMOUSE_COMMAND.getAddressData: {
        const address = args[0]! | (args[1]! << 8);
        const length = args[2]!;
        emit(commandId, target, [args[0]!, args[1]!, length, ...memory.subarray(address, address + length)]);
        break;
      }
      case BITMOUSE_COMMAND.setReportRate: config[2] = args[0]!; break;
      case BITMOUSE_COMMAND.setSilentHeight:
        config[3] = args[0]!; config[5] = args[1]!;
        memory[0x45] = args[0]!; memory[0x46] = args[1]!;
        break;
      case BITMOUSE_COMMAND.setLinearCorrection: config[7] = args[0]!; break;
      case BITMOUSE_COMMAND.setRippleControl: config[8] = args[0]!; break;
      case BITMOUSE_COMMAND.setMotionSync: config[6] = args[0]!; break;
      case BITMOUSE_COMMAND.setSensorSleepTime: config[9] = args[0]!; config[10] = args[1]!; break;
      case BITMOUSE_COMMAND.setStabilizationTime: config[11] = args[0]!; break;
      case BITMOUSE_COMMAND.setSensorModel: memory[74] = args[0]!; break;
      case BITMOUSE_COMMAND.setFarDistance: memory[75] = args[0]!; break;
      case BITMOUSE_COMMAND.setProfile: config[0] = args[0]!; break;
      case BITMOUSE_COMMAND.setDpi: {
        const index = args[0]!;
        const at = 3 + index * 8;
        const record = args.subarray(1, 9);
        if (record.every((byte, position) => position >= 8 || byte === 0)) memory.fill(0, at, at + 8);
        else memory.set(args.subarray(1, 8), at);
        if (args[9] === 1) memory[1] = index;
        break;
      }
      default: break;
    }
  };

  const device = {
    vendorId: 0x373b,
    productId,
    productName: productId === 0x1216 ? "NK mouse NANO dongle" : "VXE R1 NK",
    opened: true,
    collections: [{ usagePage: 0xff05, usage: 0x0001, children: [], featureReports: [], inputReports: [], outputReports: [{ reportId: 8 }] }],
    open: async () => {},
    close: async () => {},
    addEventListener: (_type: string, listener: (event: HIDInputReportEvent) => void) => listeners.push(listener),
    removeEventListener: (_type: string, listener: (event: HIDInputReportEvent) => void) => {
      const at = listeners.indexOf(listener);
      if (at >= 0) listeners.splice(at, 1);
    },
    sendReport: async (_reportId: number, data: Uint8Array) => {
      const frame = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      sent.push(frame);
      handle(frame);
    },
  } as unknown as HIDDevice;

  return { client: new AtkBitmouseHidClient(device), sent, memory, config, identity };
}

const commandsSent = (sent: Uint8Array[]) => sent.map((frame) => frame[5]);

test("the R1 NK reads as the unit in the wired capture", async () => {
  const { client, sent } = simulate();

  const status = await client.readStatus();

  assert.equal(status.brand, "VXE");
  assert.equal(status.name, "VXE R1 NK");
  assert.equal(status.ui?.settingsReady, false, "the app hides the settings grid of a read-only model");
  assert.equal(status.ui?.valuesVerified, true, "but still shows the values the mouse reported");
  assert.equal(status.connectionType, "Wired");
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3150]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 500);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.motionSync, true);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.rippleControl, false);
  assert.equal(status.debounceMs, 4);
  assert.equal(status.sleepTimeout, 300);
  assert.equal(status.sensorMode, "Eco");
  assert.equal(status.liftOffDistance, "High");
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "High"]);
  assert.equal(status.liftOffScale, null);
  assert.equal(status.profileCount, 4);
  assert.equal(status.activeProfile, 1);
  assert.equal(status.batteryPercent, 83);
  assert.deepEqual(status.firmware, ["Mouse 1.0.12"]);
  assert.deepEqual(
    { min: status.ui?.dpiStageEditor?.minDpi, max: status.ui?.dpiStageEditor?.maxDpi, step: status.ui?.dpiStageEditor?.stepDpi },
    { min: 200, max: 18000, step: 50 },
  );
  // No long-range setting on this model, so its address is never read.
  const addressReads = sent.filter((frame) => frame[5] === BITMOUSE_COMMAND.getAddressData);
  assert.ok(!addressReads.some((frame) => (frame[7]! | (frame[8]! << 8)) === 75));
  assert.equal(status.longRangeMode, null);
});

test("behind the shared receiver the mouse is addressed on target 1 and the dongle is reported", async () => {
  const { client, sent } = simulate({ productId: 0x1216 });

  const status = await client.readStatus();

  assert.equal(status.name, "VXE R1 NK");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "NearLink receiver");
  assert.deepEqual(status.firmware, ["Mouse 1.0.12", "Dongle 1.0.20"]);
  const receiverCommands = [BITMOUSE_COMMAND.getDongleVersion, BITMOUSE_COMMAND.getDongleConnectStatus];
  const mouseFrames = sent.filter((frame) => !receiverCommands.includes(frame[5]!));
  assert.ok(mouseFrames.every((frame) => frame[4] === 1), "mouse commands go to target 1");
  for (const command of receiverCommands) {
    assert.equal(sent.find((frame) => frame[5] === command)![4], 0, "receiver commands go to target 0");
  }
  assert.equal(commandsSent(sent)[0], BITMOUSE_COMMAND.mouseCidMid, "the model is confirmed first");
});

test("a receiver reports its link flag and no RF identifier; the cable reports no receiver", async () => {
  const behindReceiver = await simulate({ productId: 0x1216 }).client.readStatus();
  assert.deepEqual(behindReceiver.atkReceiver, {
    online: true,
    status: 1,
    rfId: null,
    pairingStatus: null,
    pairingSecondsRemaining: null,
  });

  const cable = await simulate().client.readStatus();
  assert.equal(cable.atkReceiver, undefined);
});

test("a shared receiver paired with a mouse it does not list is refused", async () => {
  const { client } = simulate({ productId: 0x1216, cidMid: [1, 1] });

  await assert.rejects(() => client.readStatus(), /paired mouse \(model 1,1\) is not one this receiver supports/);
});

test("the shared receiver drives an A9 Plus 3.0 NK (2,34), capped at the receiver's 1000 Hz", async () => {
  const { client, sent } = simulate({ productId: 0x1216, cidMid: [2, 34] });

  const status = await client.readStatus();

  assert.equal(status.name, "ATK A9 Plus 3.0 NK");
  assert.equal(status.ui?.settingsReady, undefined, "the model is writable");
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.longRangeMode, null, "the catalog marks it noFarDistance");
  await client.setPollingRate(1000);
  assert.ok(sent.some((frame) => frame[5] === BITMOUSE_COMMAND.setReportRate && frame[4] === 1));
});

test("a write re-checks the paired mouse, so swapping it for a read-only one sends nothing", async () => {
  const { client, sent, identity } = simulate({ productId: 0x1216, cidMid: [2, 13] });
  await client.readStatus();
  await client.setPollingRate(250);

  identity.mid = 8;
  const before = sent.length;
  await assert.rejects(() => client.setPollingRate(500), /VXE R1 NK is read-only/);
  assert.equal(sent.slice(before).some((frame) => frame[5] === BITMOUSE_COMMAND.setReportRate), false);
});

test("the R1 NK refuses every write and sends none", async () => {
  for (const productId of [0x124c, 0x1216]) {
    const { client, sent, memory, config } = simulate({ productId });
    const memoryBefore = memory.slice();
    const configBefore = config.slice();

    for (const attempt of [
      () => client.setPollingRate(1000),
      () => client.setDpiStageValue(1, 850),
      () => client.setActiveDpiStage(0),
      () => client.setLiftOffDistance("Low"),
      () => client.setSensorMode("High"),
      () => client.setDebounceTime(8),
      () => client.setSleepTimeout(600),
      () => client.setMotionSync(false),
      () => client.setRippleControl(true),
      () => client.setAngleSnapping(true),
    ]) {
      await assert.rejects(attempt, /VXE R1 NK is read-only for now/);
    }

    const writes = new Set<number>([
      BITMOUSE_COMMAND.setReportRate,
      BITMOUSE_COMMAND.setDpi,
      BITMOUSE_COMMAND.setSilentHeight,
      BITMOUSE_COMMAND.setLinearCorrection,
      BITMOUSE_COMMAND.setRippleControl,
      BITMOUSE_COMMAND.setMotionSync,
      BITMOUSE_COMMAND.setSensorSleepTime,
      BITMOUSE_COMMAND.setStabilizationTime,
      BITMOUSE_COMMAND.setSensorModel,
      BITMOUSE_COMMAND.setFarDistance,
    ]);
    assert.ok(!commandsSent(sent).some((command) => writes.has(command!)), "no write frame leaves the driver");
    assert.deepEqual(memory, memoryBefore);
    assert.deepEqual(config, configBefore);
  }
});

test("the ATK ZERO still writes, reads a three-stop slider and has no profile selector", async () => {
  const { client } = simulate({ productId: 0x1154, cidMid: [1, 1] });

  const status = await client.readStatus();

  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium", "High"]);
  assert.deepEqual({ min: status.liftOffScale?.min, max: status.liftOffScale?.max }, { min: 1, max: 11 });
  assert.equal(status.profileCount, undefined);
  assert.equal(status.ui?.settingsReady, undefined, "a model that writes keeps its settings grid");
  assert.equal(status.activeProfile, 0, "zero-based, as before");
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.equal(await client.setLiftOffScale(11), 11);
  assert.equal(await client.setDebounceTime(3), 3);
  assert.equal(await client.setSensorMode("Ultra"), "Ultra");
});
