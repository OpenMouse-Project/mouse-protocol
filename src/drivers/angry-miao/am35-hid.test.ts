import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AM35_CMD, am35EncodeSleep, am35ParseFrame } from "@openmouse/protocol/angry-miao";
import { DEVICE_DRIVERS } from "../registry.ts";
import { AngryMiaoAm30R2HidClient, AngryMiaoAm35HidClient } from "./am35-hid.ts";

const claimants = (device: HIDDevice) => DEVICE_DRIVERS.filter((driver) => driver.supports(device)).map((driver) => driver.brand);

/** The write path as it runs once an owner has confirmed the mouse. */
class Writable97 extends AngryMiaoAm35HidClient {
  protected override readonly writable = true;
}
class WritableR2 extends AngryMiaoAm30R2HidClient {
  protected override readonly writable = true;
}

const READS = new Set<number>([
  AM35_CMD.GET_REPORT_RATE, AM35_CMD.GET_SW_DEBOUNCE, AM35_CMD.GET_LOD, AM35_CMD.GET_MOTION_SYNC, AM35_CMD.GET_ANGLE_SNAPPING,
  AM35_CMD.GET_RIPPLE_CONTROL, AM35_CMD.GET_SLEEP_TIME, AM35_CMD.GET_FPS_MODE, AM35_CMD.GET_DPI, AM35_CMD.GET_BATTERY,
  AM35_CMD.GET_KEY_REMAP, AM35_CMD.READ_NV_DATA, AM35_CMD.GET_DONGLE_LIGHT, AM35_CMD.GET_VERSION, AM35_CMD.GET_DONGLE_MODE,
  AM35_CMD.GET_DONGLE_DEVICE_LIST, AM35_CMD.GET_DONGLE_PAIRED_LIST,
]);
/** Writes the vendor app sends without waiting for a reply. */
const NO_REPLY = new Set<number>([AM35_CMD.SET_LIGHT_SETTINGS, AM35_CMD.SET_DONGLE_LIGHT]);

const le = (v: number) => [v & 0xff, v >> 8];

interface Sent { command: number; deviceId: number; payload: number[] }

/**
 * A mouse that keeps what it is told and answers RACE as the vendor app reads it: on feature report 0x14
 * (or, with `documented`, output 0x06 and input 0x07), splitting long replies over several reports.
 */
function fakeMouse(options: {
  ids?: { vendorId: number; productId: number };
  productName?: string;
  documented?: boolean;
  paired?: boolean;
  /** Commands the mouse acknowledges but does not apply. */
  ignores?: number[];
  /** Commands the mouse never answers. */
  silent?: number[];
  /** RGB per DPI slot; red by default. */
  rgb?: number[][];
  prefix?: number;
} = {}) {
  const ids = options.ids ?? { vendorId: 0x0e8d, productId: 0x0880 };
  const state = {
    rate: 1000,
    debounce: [6, 6, 6],
    lod: 1,
    flags: { [AM35_CMD.GET_MOTION_SYNC]: 1, [AM35_CMD.GET_ANGLE_SNAPPING]: 0, [AM35_CMD.GET_RIPPLE_CONTROL]: 0 } as Record<number, number>,
    sleep: am35EncodeSleep(30, 600),
    fps: 1,
    dpi: { count: 6, active: 2, xs: [400, 800, 1600, 3200, 6400, 12800, 800, 800], ys: [400, 800, 1600, 3200, 6400, 12800, 800, 800] },
    keys: new Map<number, number[]>(),
    light: [1, 0, 6],
    receiverLight: [0, 1, 0x01, 0xfe, 96, 0, 0, 100, 0, 0, 100, 90, 240],
  };
  const keyBase = ids.productId === 0x0881 || ids.productId === 0x0704 ? 0xef : 0;
  for (let k = 1; k <= 7; k++) state.keys.set(k + keyBase, [k === 6 ? 12 : k === 7 ? 13 : k]);
  const sent: Sent[] = [];
  const pending: number[][] = [];
  const listeners = new Set<(event: unknown) => void>();
  let partial: number[] = [];

  const reply = (command: number, payload: number[]) => {
    const frame = [options.prefix ?? 0x05, 0x5b, ...le(payload.length + 2), ...le(command), ...payload];
    for (let i = 0; i < frame.length; i += 59) {
      const chunk = frame.slice(i, i + 59);
      pending.push([chunk.length, 0, ...chunk, ...new Array(59 - chunk.length).fill(0)]);
    }
  };

  const handle = (command: number, deviceId: number, payload: number[]) => {
    sent.push({ command, deviceId, payload });
    if (options.silent?.includes(command)) return;
    if (options.ignores?.includes(command)) return reply(command, [0]);
    switch (command) {
      case AM35_CMD.GET_REPORT_RATE: return reply(command, [0, ...le(state.rate)]);
      case AM35_CMD.SET_REPORT_RATE: state.rate = payload[0] | (payload[1] << 8); return reply(command, [0]);
      case AM35_CMD.GET_SW_DEBOUNCE: return reply(command, [0, ...state.debounce]);
      case AM35_CMD.SET_SW_DEBOUNCE: state.debounce = payload.slice(0, 3); return reply(command, [0]);
      case AM35_CMD.GET_LOD: return reply(command, [0, state.lod]);
      case AM35_CMD.SET_LOD: state.lod = payload[0]; return reply(command, [0]);
      case AM35_CMD.GET_MOTION_SYNC: case AM35_CMD.GET_ANGLE_SNAPPING: case AM35_CMD.GET_RIPPLE_CONTROL:
        return reply(command, [0, state.flags[command]]);
      case AM35_CMD.SET_MOTION_SYNC: case AM35_CMD.SET_ANGLE_SNAPPING: case AM35_CMD.SET_RIPPLE_CONTROL:
        state.flags[command + 1] = payload[0];
        return reply(command, [0]);
      case AM35_CMD.GET_SLEEP_TIME: return reply(command, [0, ...state.sleep]);
      case AM35_CMD.SET_SLEEP_TIME: state.sleep = payload; return reply(command, [0]);
      case AM35_CMD.GET_FPS_MODE: return reply(command, [0, state.fps]);
      case AM35_CMD.SET_FPS_MODE: state.fps = payload[0]; return reply(command, [0]);
      case AM35_CMD.GET_DPI: {
        const { count, active, xs, ys } = state.dpi;
        return reply(command, [0, count, active, ...xs.flatMap(le), ...ys.flatMap(le), ...xs.flatMap((_, i) => options.rgb?.[i] ?? [0xff, 0, 0])]);
      }
      case AM35_CMD.SET_DPI: {
        state.dpi.xs[payload[0]] = payload[1] | (payload[2] << 8);
        state.dpi.ys[payload[0]] = payload[3] | (payload[4] << 8);
        return reply(command, [0]);
      }
      case AM35_CMD.SET_DPI_LOOP_RANGE: state.dpi.count = payload[0]; return reply(command, [0]);
      case AM35_CMD.SET_CURRENT_DPI_STAGE: state.dpi.active = payload[0]; return reply(command, [0]);
      case AM35_CMD.GET_BATTERY: return reply(command, [0, 0, 86, 0, 1, 0, 0]);
      case AM35_CMD.GET_KEY_REMAP: return reply(command, [0, payload[0], ...(state.keys.get(payload[0]) ?? [0])]);
      case AM35_CMD.SET_KEY_REMAP: state.keys.set(payload[0], payload.slice(1)); return reply(command, [0]);
      case AM35_CMD.READ_NV_DATA: {
        const address = payload[0] | (payload[1] << 8);
        if (address === 0x600a) return reply(command, [0, ...le(address), 3, 0, ...state.light]);
        if (address === 0x6200) return reply(command, [0, ...le(address), 7, 0, 0, 0, 0, 0, 0x00, 0xff, 0x00]);
        return reply(command, [1]);
      }
      case AM35_CMD.SET_LIGHT_SETTINGS: state.light = payload; return options.documented ? reply(command, [0]) : undefined;
      case AM35_CMD.GET_DONGLE_LIGHT: return reply(command, state.receiverLight);
      case AM35_CMD.SET_DONGLE_LIGHT: state.receiverLight = payload; return;
      case AM35_CMD.GET_VERSION:
        reply(command, [0]);
        return reply(command, [0, ...Buffer.from("v1.0.12")]);
      case AM35_CMD.GET_DONGLE_MODE: return reply(command, [0, 18, 0, 1]);
      case AM35_CMD.SET_DONGLE_LINK_TYPE: return reply(command, [0, 6]);
      case AM35_CMD.GET_DONGLE_DEVICE_LIST: case AM35_CMD.GET_DONGLE_PAIRED_LIST:
        return reply(command, options.paired === false ? [0] : [0, 1, 2, 3, 4, 5, 6, 7, 0x80, 0, 1]);
      default: return reply(command, [1]);
    }
  };

  const receive = (data: Uint8Array) => {
    partial.push(...data.subarray(2, 2 + data[0]));
    const frame = am35ParseFrame(partial);
    if (!frame) return;
    partial = [];
    handle(frame.command, data[1], frame.payload);
  };

  const report = (id: number) => ({ reportId: id, items: [{ reportSize: 8, reportCount: 61 }] });
  const device = {
    ...ids,
    productName: options.productName ?? "AM Infinity .97",
    opened: true,
    collections: [{
      usagePage: 0xff00,
      usage: 1,
      featureReports: options.documented ? [] : [report(0x14)],
      outputReports: options.documented ? [report(0x06)] : [],
      inputReports: options.documented ? [report(0x07)] : [],
      children: [],
    }],
    open: async () => {},
    close: async () => {},
    addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: unknown) => void) => listeners.delete(listener),
    sendFeatureReport: options.documented ? undefined : async (id: number, data: Uint8Array) => {
      assert.equal(id, 0x14);
      assert.equal(data.length, 61);
      receive(data);
    },
    receiveFeatureReport: async () => new DataView(Uint8Array.from(pending.shift() ?? new Array(61).fill(0)).buffer),
    sendReport: async (id: number, data: Uint8Array) => {
      assert.equal(id, 0x06);
      receive(data);
      queueMicrotask(() => {
        while (pending.length) {
          const data = new DataView(Uint8Array.from(pending.shift()!).buffer);
          listeners.forEach((listener) => listener({ reportId: 0x07, data }));
        }
      });
    },
  };
  return { device: device as unknown as HIDDevice, sent, state };
}

const writes = (sent: Sent[]) => sent.filter(({ command }) => !READS.has(command));

describe("AngryMiaoAm35HidClient", () => {
  it("claims the .97 and .100R2 ids only on an interface with the RACE reports", () => {
    const nine7 = fakeMouse().device;
    assert.equal(AngryMiaoAm35HidClient.isSupported(nine7), true);
    assert.equal(AngryMiaoAm30R2HidClient.isSupported(nine7), false);
    assert.deepEqual(claimants(nine7), ["Angry Miao"]);
    const r2 = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0881 } }).device;
    assert.equal(AngryMiaoAm30R2HidClient.isSupported(r2), true);
    assert.equal(AngryMiaoAm35HidClient.isSupported(r2), false);
    assert.deepEqual(claimants(r2), ["Angry Miao"]);
    assert.equal(AngryMiaoAm35HidClient.isSupported(fakeMouse({ documented: true }).device), true);
    const bare = { ...fakeMouse().device, collections: [{ usagePage: 0xff00, usage: 1, featureReports: [{ reportId: 0x05 }], children: [] }] };
    assert.deepEqual(claimants(bare as unknown as HIDDevice), []);
    assert.deepEqual(claimants({ ...fakeMouse().device, vendorId: 0x0e8d, productId: 0x0882 } as unknown as HIDDevice), []);
  });

  it("reads every setting on the cable and writes nothing doing it", async () => {
    const { device, sent } = fakeMouse();
    const status = await new Writable97(device).readStatus();
    assert.equal(status.name, "Angry Miao Infinity .97");
    assert.equal(status.ui?.settingsReady, true);
    assert.equal(status.connectionDetail, "USB");
    assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 12800]);
    assert.equal(status.dpi, 1600);
    assert.equal(status.activeDpiStage, 2);
    assert.equal(status.dpiStageColors?.[0], "#ff0000");
    assert.equal(status.pollingRateHz, 1000);
    assert.equal(status.debounceMs, 20);
    assert.equal(status.liftOffDistance, "Medium");
    assert.equal(status.motionSync, true);
    assert.equal(status.angleSnapping, false);
    assert.equal(status.sleepTimeout, 30);
    assert.equal(status.turboMode, true);
    assert.equal(status.batteryPercent, 86);
    assert.deepEqual(status.firmware, ["Mouse firmware v1.0.12"]);
    assert.equal(status.lighting?.mode, "Static");
    assert.equal(status.lighting?.color, "#00ff00");
    assert.deepEqual(status.buttonMappings, {
      Left: "Left Click", Right: "Right Click", Middle: "Middle Click", Forward: "Forward", Back: "Back",
      "Scroll Up": "Scroll Up", "Scroll Down": "Scroll Down",
    });
    assert.deepEqual(writes(sent), [], "a status read sends only reads");
    assert.ok(sent.every(({ deviceId }) => deviceId === 0));
  });

  it("only reads until an owner confirms the mouse: no editors, and every setter refuses", async () => {
    const { device, sent } = fakeMouse();
    const client = new AngryMiaoAm35HidClient(device);
    const status = await client.readStatus();
    assert.equal(status.ui?.settingsReady, false);
    assert.equal(status.ui?.valuesVerified, true, "Hardware test still reports the readings");
    assert.equal(status.ui?.pollingReadOnly, true);
    assert.equal(status.ui?.dpiStageEditor, undefined);
    assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 12800]);
    assert.equal(status.pollingRateHz, 1000);
    assert.equal(status.liftOffDistance, "Medium");
    assert.equal(status.buttonMappings?.Back, "Back");
    for (const key of ["lighting", "lightingZones", "turboMode", "buttonOptions"] as const) assert.equal(status[key], undefined, key);
    const refused = /only reads the Angry Miao Infinity \.97/;
    await assert.rejects(client.setPollingRate(2000), refused);
    await assert.rejects(client.setDpi(800), refused);
    await assert.rejects(client.setButtonMapping("Back", "Mute"), refused);
    await assert.rejects(client.setLighting({ mode: "Off", color: null }), refused);
    await assert.rejects(client.setTurboMode(false), refused);
    assert.deepEqual(writes(sent), []);
  });

  it("keeps the debounce step when the rate changes, as the vendor app does", async () => {
    const { device, sent, state } = fakeMouse();
    await new Writable97(device).setPollingRate(8000);
    assert.deepEqual(writes(sent).map(({ command, payload }) => [command, payload]), [
      [AM35_CMD.SET_REPORT_RATE, [0x40, 0x1f]],
      // 20 ms is raw 47 at 8000 Hz; Bluetooth keeps the 1000 Hz value.
      [AM35_CMD.SET_SW_DEBOUNCE, [47, 47, 6]],
    ]);
    assert.equal(state.rate, 8000);
  });

  it("reads every write back and reports a change the mouse did not keep", async () => {
    const client = new Writable97(fakeMouse({ ignores: [AM35_CMD.SET_LOD] }).device);
    await assert.rejects(client.setLiftOffDistance("High"), /did not keep the change: lift-off reads "Medium", not "High"/);
    const { device, state } = fakeMouse();
    const ok = new Writable97(device);
    assert.equal(await ok.setDebounceTime(5), 5);
    assert.deepEqual(state.debounce, [2, 2, 2]);
    assert.equal(await ok.setSleepTimeout(0), 0);
    assert.deepEqual(state.sleep, am35EncodeSleep(0, 600), "Bluetooth keeps its own timer");
    assert.equal(await ok.setTurboMode(false), false);
    assert.equal(state.fps, 0);
  });

  it("edits DPI stages with the vendor app's commands", async () => {
    const { device, sent, state } = fakeMouse();
    const client = new Writable97(device);
    await client.setDpiStageValue(2, 1650);
    await client.setDpiStageValue(0, 450);
    await client.setDpiStageCount(2);
    assert.deepEqual(writes(sent).map(({ command, payload }) => [command, payload]), [
      [AM35_CMD.SET_DPI, [2, ...le(1650), ...le(1650)]],
      // Stage 3 is the active one, so it is selected again.
      [AM35_CMD.SET_CURRENT_DPI_STAGE, [2]],
      [AM35_CMD.SET_DPI, [0, ...le(450), ...le(450)]],
      [AM35_CMD.SET_DPI_LOOP_RANGE, [2]],
      [AM35_CMD.SET_CURRENT_DPI_STAGE, [1]],
    ]);
    assert.equal(state.dpi.count, 2);
    await assert.rejects(client.setDpiStageCount(9), /holds 1 to 8 DPI stages/);
    await assert.rejects(client.setDpi(1625), /50 DPI steps/);
  });

  it("maps buttons by the .97's key ids and keeps Left a left click", async () => {
    const { device, sent } = fakeMouse();
    const client = new Writable97(device);
    await client.setButtonMapping("Back", "DPI +");
    await client.setButtonMapping("Left", "Mute");
    assert.deepEqual(writes(sent).map(({ payload }) => payload), [[5, 11, 0, 0, 0], [1, 1]]);
    await client.resetButtonMappings();
    assert.deepEqual(writes(sent).at(-1)?.payload, [5, 5], "only Back differed from its factory action");
  });

  it("numbers the .100R2's buttons 0xF0-0xF6 and names its two custom keys", async () => {
    const { device, sent } = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0881 }, productName: "AM INFINITY .100R2" });
    const client = new WritableR2(device);
    const status = await client.readStatus();
    assert.equal(status.name, "Angry Miao Infinity .100R2");
    assert.equal(status.buttonMappings?.["Custom 1"], "Scroll Up");
    assert.deepEqual(sent.filter(({ command }) => command === AM35_CMD.GET_KEY_REMAP).map(({ payload }) => payload[0]),
      [0xf0, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6]);
    await client.setButtonMapping("Back", "Mute");
    assert.deepEqual(writes(sent).at(-1)?.payload, [0xf4, 6, 0xe2, 0, 0, 0]);
  });

  it("asks the receiver for its paired mouse, then talks to the mouse as device 0x80", async () => {
    const { device, sent } = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0703 }, productName: "AM INFINITY 2.4G Dongle" });
    const status = await new Writable97(device).readStatus();
    assert.equal(status.connectionDetail, "2.4 GHz");
    assert.deepEqual(sent.slice(0, 5).map(({ command, deviceId, payload }) => [command, deviceId, payload]), [
      [AM35_CMD.GET_DONGLE_MODE, 0, [18, 0]],
      [AM35_CMD.SET_DONGLE_LINK_TYPE, 0, [6]],
      [AM35_CMD.GET_DONGLE_DEVICE_LIST, 0, []],
      [AM35_CMD.GET_DONGLE_PAIRED_LIST, 0, []],
      [AM35_CMD.GET_DPI, 0x80, []],
    ]);
    const local = new Set<number>([AM35_CMD.GET_DONGLE_LIGHT, AM35_CMD.GET_VERSION]);
    assert.ok(sent.slice(4).every(({ command, deviceId }) => deviceId === (local.has(command) ? 0 : 0x80)));
    assert.deepEqual(writes(sent).map(({ command }) => command), [AM35_CMD.SET_DONGLE_LINK_TYPE], "the vendor app's link type is the only write");
    assert.equal(status.lightingZones?.at(-1)?.zone, "Receiver");
    assert.equal(status.lightingZones?.at(-1)?.color, "#00ff00");
    assert.deepEqual(status.firmware, ["Receiver firmware v1.0.12"]);
  });

  it("shows the receiver alone when it holds no mouse", async () => {
    const { device } = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0703 }, paired: false });
    const status = await new AngryMiaoAm35HidClient(device).readStatus();
    assert.equal(status.ui?.receiverOnly, true);
    assert.equal(status.ui?.settingsReady, false);
  });

  it("counts the mouse as linked when it answers the DPI read, even without a battery reply", async () => {
    const { device } = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0703 }, silent: [AM35_CMD.GET_BATTERY] });
    const status = await new AngryMiaoAm35HidClient(device).readStatus();
    assert.equal(status.ui?.receiverOnly, undefined);
    assert.equal(status.dpi, 1600);
    assert.equal(status.batteryPercent, null);
  });

  it("talks to the mouse as device 0 through a receiver without report 0x14, as the vendor app does", async () => {
    const { device, sent } = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0703 }, documented: true });
    const status = await new AngryMiaoAm35HidClient(device).readStatus();
    assert.equal(status.ui?.receiverOnly, undefined);
    assert.equal(status.connectionDetail, "2.4 GHz");
    assert.equal(status.dpi, 1600);
    assert.ok(sent.every(({ deviceId }) => deviceId === 0));
    assert.ok(!sent.some(({ command }) => command === AM35_CMD.GET_DONGLE_MODE), "no opening sequence");
  });

  it("keeps a zero-filled continuation report of a long reply", async () => {
    const black = [0, 0, 0];
    const red = [0xff, 0, 0];
    const { device } = fakeMouse({ rgb: [red, red, red, red, red, red, black, black] });
    const status = await new AngryMiaoAm35HidClient(device).readStatus();
    assert.equal(status.dpi, 1600);
    assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 12800]);
  });

  it("sends no mouse command through the receiver until it has found the mouse", async () => {
    const linked = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0703 } });
    await assert.rejects(new Writable97(linked.device).setPollingRate(2000), /not linked through the receiver/);
    assert.deepEqual(linked.sent, [], "nothing reached the receiver as device 0");
    const alone = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0703 }, paired: false });
    const client = new Writable97(alone.device);
    assert.equal((await client.readStatus()).ui?.receiverOnly, true);
    const before = alone.sent.length;
    await assert.rejects(client.setPollingRate(2000), /not linked through the receiver/);
    assert.equal(alone.sent.length, before);
  });

  it("turns the lights on and off without touching their stored patterns", async () => {
    const { device, sent, state } = fakeMouse({ ids: { vendorId: 0x0e8d, productId: 0x0703 } });
    const client = new Writable97(device);
    await client.readStatus();
    const mouse = await client.setLighting({ mode: "Off", color: null });
    assert.equal(mouse.mode, "Off");
    assert.deepEqual(state.light, [0, 0, 6]);
    await assert.rejects(client.setLighting({ mode: "Breathing single", color: null }), /only turn this light on or off/);
    const receiver = await client.setLighting({ zone: "Receiver", mode: "Breathing single", color: "#0000ff" });
    assert.equal(receiver.mode, "Breathing single");
    assert.equal(receiver.color, "#0000ff");
    assert.deepEqual(state.receiverLight.slice(0, 5), [1, 2, 0x03, 0xfc, 96]);
    const lightWrites = sent.filter(({ command }) => command === AM35_CMD.SET_LIGHT_SETTINGS || command === AM35_CMD.SET_DONGLE_LIGHT);
    assert.deepEqual(lightWrites.map(({ command, deviceId }) => [command, deviceId]), [
      [AM35_CMD.SET_LIGHT_SETTINGS, 0x80],
      [AM35_CMD.SET_DONGLE_LIGHT, 0],
    ]);
  });

  it("falls back to output 0x06 and input 0x07 when the interface has no report 0x14", async () => {
    const { device, sent } = fakeMouse({ documented: true });
    const client = new Writable97(device);
    const status = await client.readStatus();
    assert.equal(status.dpi, 1600);
    await client.setMotionSync(false);
    assert.deepEqual(writes(sent).map(({ command, payload }) => [command, payload]), [[AM35_CMD.SET_MOTION_SYNC, [0]]]);
  });

  it("joins a long reply that starts with 0x15 on both transports", async () => {
    for (const documented of [false, true]) {
      const status = await new Writable97(fakeMouse({ documented, prefix: 0x15 }).device).readStatus();
      assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 12800]);
    }
  });

  it("leaves no reply wait behind when a report cannot be sent", async () => {
    const { device } = fakeMouse({ documented: true });
    device.sendReport = async () => {
      throw new Error("unplugged");
    };
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", record);
    try {
      await assert.rejects(new AngryMiaoAm35HidClient(device).getDpi(), /unplugged/);
      await new Promise((resolve) => setTimeout(resolve, 3500));
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off("unhandledRejection", record);
    }
    assert.deepEqual(unhandled, []);
  });
});
