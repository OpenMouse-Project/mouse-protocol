import assert from "node:assert/strict";
import test from "node:test";

import { WLMouseHidClient } from "./hid.ts";
import { VENDOR_ID } from "../vendors.ts";
import {
  WLMOUSE_BEAST_X_V2_WIRED_PID,
  WLMOUSE_BEAST_X_V2_WIRELESS_PID,
  WLMOUSE_BUTTON_ID,
} from "@openmouse/protocol/wlmouse";

const globals = globalThis as {
  window?: { setTimeout: typeof setTimeout; clearTimeout?: typeof clearTimeout };
};
globals.window ??= { setTimeout, clearTimeout };

function stubHidDevices(devices: HIDDevice[]): void {
  Object.defineProperty(globalThis, "navigator", {
    value: { hid: { getDevices: async () => devices } },
    configurable: true,
  });
}

interface FakeBeastXV2State {
  activeProfile: number;
  profileNames: string[];
  stages: Array<{ x: number; y: number }>;
  activeStage: number;
  separateAxes: boolean;
  dpiColors: number[];
  pollingRate: number;
  lodCode: number;
  lodMode: number;
  debounce: number;
  sleepSeconds: number;
  angleSnap: number;
  motionSync: number;
  rippleControl: number;
  hyperMode: number;
  turboMode: number;
  angleTuning: number;
  buttonCombination: number;
  bhopDir: number;
  bhopWindow: number;
  sensorX: number;
  sensorY: number;
  dynamicDpiEnabled: number;
  dynamicDpiPoints: Array<{ speed: number; ratioX100: number }>;
  buttons: Map<number, { actionType: number; data: number[] }>;
  macros: Map<number, { name: string; data: Uint8Array }>;
  lcdEnabled: number;
  lcdDefaultScreen: number;
  lcdDoubleTap: number;
  lcdImages: Array<{ width: number; height: number; format: number; data: Uint8Array }>;
  uploadedImageChunks: Uint8Array[];
}

function createFakeBeastXV2(productId: number = WLMOUSE_BEAST_X_V2_WIRELESS_PID) {
  const state: FakeBeastXV2State = {
    activeProfile: 1,
    profileNames: ["Profile1", "FPS", "Desktop"],
    stages: [
      { x: 400, y: 400 },
      { x: 800, y: 800 },
      { x: 1600, y: 1600 },
      { x: 3200, y: 3200 },
      { x: 6400, y: 6400 },
      { x: 50000, y: 50000 },
    ],
    activeStage: 2,
    separateAxes: false,
    dpiColors: [
      0xff, 0x00, 0x00,
      0x00, 0x00, 0xff,
      0x00, 0xff, 0x00,
      0xff, 0xff, 0x00,
      0x00, 0xff, 0xff,
      0xff, 0x00, 0xff,
    ],
    pollingRate: 0x01, // 1000 Hz
    lodCode: 0x01, // 1.0 mm
    lodMode: 3, // standard
    debounce: 0,
    sleepSeconds: 60,
    angleSnap: 0,
    motionSync: 0,
    rippleControl: 0,
    hyperMode: 0,
    turboMode: 0,
    angleTuning: 0,
    buttonCombination: 1,
    bhopDir: 0,
    bhopWindow: 200,
    sensorX: 0,
    sensorY: 0,
    dynamicDpiEnabled: 0,
    dynamicDpiPoints: [
      { speed: 0, ratioX100: 100 },
      { speed: 20, ratioX100: 262 },
      { speed: 40, ratioX100: 480 },
    ],
    buttons: new Map([
      [WLMOUSE_BUTTON_ID.Left, { actionType: 1, data: [1] }],
      [WLMOUSE_BUTTON_ID.Right, { actionType: 1, data: [2] }],
      [WLMOUSE_BUTTON_ID.Middle, { actionType: 1, data: [3] }],
      [WLMOUSE_BUTTON_ID.Back, { actionType: 1, data: [4] }],
      [WLMOUSE_BUTTON_ID.Forward, { actionType: 1, data: [5] }],
    ]),
    macros: new Map(),
    lcdEnabled: 1,
    lcdDefaultScreen: 1,
    lcdDoubleTap: 0,
    lcdImages: [],
    uploadedImageChunks: [],
  };

  let pendingUpload: { width: number; height: number; format: number; size: number; buf: Uint8Array } | null = null;
  let lastCmd64: Uint8Array = new Uint8Array(64);
  let lastCmd512: Uint8Array = new Uint8Array(512);
  const sent64: Uint8Array[] = [];
  const sent512: Uint8Array[] = [];

  function handleLcdPacket(req: Uint8Array, reportLen: number): Uint8Array {
    const cmd = req[5]!;
    const reply = new Uint8Array(reportLen);
    reply[0] = 0xa1;
    reply[4] = 0x05;
    reply[5] = cmd;
    let payload: number[] = [];

    if (cmd === 0x06) {
      state.lcdEnabled = req[6]!;
      payload = [state.lcdEnabled];
    } else if (cmd === 0x86) {
      payload = [state.lcdEnabled];
    } else if (cmd === 0x0a) {
      state.lcdDefaultScreen = req[6]!;
      payload = [state.lcdDefaultScreen];
    } else if (cmd === 0x8a) {
      payload = [state.lcdDefaultScreen];
    } else if (cmd === 0x0c) {
      state.lcdDoubleTap = req[6]!;
      payload = [state.lcdDoubleTap, req[7]!, req[8]!];
    } else if (cmd === 0x8c) {
      payload = [state.lcdDoubleTap, 0x01, 0x02];
    } else if (cmd === 0x04) {
      state.lcdImages = [];
      payload = [req[6]!];
    } else if (cmd === 0x00) {
      state.uploadedImageChunks.push(new Uint8Array(req));
      const offset = ((req[6]! << 24) >>> 0) + (req[7]! << 16) + (req[8]! << 8) + req[9]!;
      if (offset === 0) {
        const size = ((req[10]! << 24) >>> 0) + (req[11]! << 16) + (req[12]! << 8) + req[13]!;
        const width = (req[14]! << 8) | req[15]!;
        const height = (req[16]! << 8) | req[17]!;
        const format = req[18]!;
        pendingUpload = { width, height, format, size, buf: new Uint8Array(size) };
      } else if (pendingUpload) {
        const dataOffset = offset - 9;
        const maxCopy = Math.min(reportLen - 10, pendingUpload.size - dataOffset);
        if (maxCopy > 0) pendingUpload.buf.set(req.subarray(10, 10 + maxCopy), dataOffset);
      }
      payload = [0x00];
    } else if (cmd === 0x80) {
      if (pendingUpload) {
        state.lcdImages.push({
          width: pendingUpload.width,
          height: pendingUpload.height,
          format: pendingUpload.format,
          data: pendingUpload.buf,
        });
        pendingUpload = null;
      }
      payload = [0, 0, 0, 0, 9];
    } else if (cmd === 0x05) {
      payload = [0x01];
    } else if (cmd === 0x07) {
      payload = [0x02, state.lcdImages.length];
    } else if (cmd === 0x88) {
      const sub = req[6]!;
      const slot = req[7]! - 1;
      const img = state.lcdImages[slot]!;
      if (sub === 0) {
        payload = [
          0,
          slot + 1,
          (img.data.length >>> 24) & 0xff,
          (img.data.length >> 16) & 0xff,
          (img.data.length >> 8) & 0xff,
          img.data.length & 0xff,
          (img.width >> 8) & 0xff,
          img.width & 0xff,
          (img.height >> 8) & 0xff,
          img.height & 0xff,
          img.format,
        ];
      } else {
        const off = ((req[8]! << 24) >>> 0) + (req[9]! << 16) + (req[10]! << 8) + req[11]!;
        const chunkLen = reportLen === 512 ? 496 : 51;
        const slice = img.data.subarray(off, Math.min(off + chunkLen, img.data.length));
        reply[3] = reportLen === 512 ? 0xff : slice.length + 6;
        reply.set([1, slot + 1, req[8]!, req[9]!, req[10]!, req[11]!], 6);
        reply.set(slice, 12);
        return reply;
      }
    } else if (cmd === 0x09) {
      state.lcdImages = [];
      payload = [0x02];
    }

    reply[3] = payload.length;
    reply.set(payload, 6);
    return reply;
  }

  const device64 = {
    vendorId: VENDOR_ID.wlmouse,
    productId,
    productName: "WLmouse Beast X V2",
    opened: true,
    collections: [{
      featureReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 64 }] }],
      inputReports: [],
      outputReports: [],
      children: [],
    }],
    open: async () => {},
    close: async () => {},
    sendFeatureReport: async (_id: number, data: Uint8Array) => {
      lastCmd64 = new Uint8Array(data);
      sent64.push(lastCmd64);
    },
    receiveFeatureReport: async () => {
      const req = lastCmd64;
      const target = req[2]!;
      const page = req[4]!;
      const cmd = req[5]!;
      if (page === 0x05) {
        return new DataView(handleLcdPacket(req, 64).buffer);
      }

      const reply = new Uint8Array(64);
      reply[0] = 0xa1;
      reply[4] = page;
      reply[5] = cmd;
      let payload: number[] = [0x01, 0x00];

      if (page === 0x00) {
        if (cmd === 0x81) payload = [0x00, 0x00, 0x00, 0x0f];
        else if (cmd === 0x82) payload = [0x56, 0x32];
        else if (cmd === 0x83) payload = [0x00, 54];
        else if (cmd === 0x85) payload = [state.activeProfile];
        else if (cmd === 0x05) { state.activeProfile = req[6]!; payload = [state.activeProfile]; }
        else if (cmd === 0x86) payload = [state.profileNames.length];
        else if (cmd === 0x8e) {
          const name = new TextEncoder().encode(state.profileNames[req[6]! - 1] ?? `Profile${req[6]}`);
          payload = [req[6]!, name.length, ...name];
        } else if (cmd === 0x0e) {
          const slot = req[6]! - 1;
          const len = req[7]!;
          state.profileNames[slot] = new TextDecoder().decode(req.subarray(8, 8 + len));
          payload = [req[6]!];
        } else if (cmd === 0x0d) {
          payload = [req[6]!];
        } else if (cmd === 0x00) {
          payload = [req[6]!, req[7]!];
        } else if (cmd === 0x87) {
          payload = [req[6]!, (state.sleepSeconds >> 8) & 0xff, state.sleepSeconds & 0xff];
        } else if (cmd === 0x07) {
          state.sleepSeconds = (req[7]! << 8) | req[8]!;
          payload = [req[6]!, req[7]!, req[8]!];
        } else if (cmd === 0x88) {
          payload = [req[6]!, state.debounce];
        } else if (cmd === 0x08) {
          state.debounce = req[7]!;
          payload = [req[6]!, state.debounce];
        } else if (cmd === 0xa4) {
          payload = [req[6]!, state.bhopDir, 0x00, (state.bhopWindow >> 8) & 0xff, state.bhopWindow & 0xff];
        } else if (cmd === 0x24) {
          state.bhopDir = req[7]!;
          state.bhopWindow = (req[9]! << 8) | req[10]!;
          payload = [req[6]!, state.bhopDir, 0x00, req[9]!, req[10]!];
        } else if (target === 0x01 && cmd === 0x8b) {
          payload = [0, 0, 0, 0, (productId >> 8) & 0xff, productId & 0xff];
        }
      } else if (page === 0x01) {
        if (cmd === 0x80) payload = [req[6]!, state.pollingRate];
        else if (cmd === 0x00) { state.pollingRate = req[7]!; payload = [req[6]!, state.pollingRate]; }
        else if (cmd === 0x81) {
          payload = [
            req[6]!,
            state.stages.length,
            ...state.stages.flatMap((s) => [(s.x >> 8) & 0xff, s.x & 0xff, (s.y >> 8) & 0xff, s.y & 0xff]),
          ];
        } else if (cmd === 0x01) {
          const count = req[7]!;
          state.stages = Array.from({ length: count }, (_, idx) => ({
            x: (req[8 + idx * 4]! << 8) | req[9 + idx * 4]!,
            y: (req[10 + idx * 4]! << 8) | req[11 + idx * 4]!,
          }));
          payload = [req[6]!, count];
        } else if (cmd === 0x82) payload = [req[6]!, state.activeStage];
        else if (cmd === 0x02) { state.activeStage = req[7]!; payload = [req[6]!, state.activeStage]; }
        else if (cmd === 0x84) payload = [req[6]!, state.angleSnap];
        else if (cmd === 0x04) { state.angleSnap = req[7]!; payload = [req[6]!, state.angleSnap]; }
        else if (cmd === 0x88) payload = [req[6]!, state.lodCode, state.lodMode];
        else if (cmd === 0x08) {
          state.lodCode = req[7]!;
          state.lodMode = req[8]!;
          payload = [req[6]!, state.lodCode, state.lodMode];
        } else if (cmd === 0x89) payload = [req[6]!, state.motionSync];
        else if (cmd === 0x09) { state.motionSync = req[7]!; payload = [req[6]!, state.motionSync]; }
        else if (cmd === 0x8a) payload = [req[6]!, state.rippleControl];
        else if (cmd === 0x0a) { state.rippleControl = req[7]!; payload = [req[6]!, state.rippleControl]; }
        else if (cmd === 0x8b) payload = [req[6]!, state.hyperMode];
        else if (cmd === 0x0b) { state.hyperMode = req[7]!; payload = [req[6]!, state.hyperMode]; }
        else if (cmd === 0x8d) payload = [req[6]!, state.separateAxes ? 1 : 0];
        else if (cmd === 0x0d) { state.separateAxes = req[7]! === 1; payload = [req[6]!, req[7]!]; }
        else if (cmd === 0x93) payload = [req[6]!, state.turboMode];
        else if (cmd === 0x13) { state.turboMode = req[7]!; payload = [req[6]!, state.turboMode]; }
        else if (cmd === 0x94) payload = [req[6]!, state.angleTuning];
        else if (cmd === 0x14) { state.angleTuning = req[7]!; payload = [req[6]!, state.angleTuning]; }
        else if (cmd === 0x95) payload = [req[6]!, state.sensorY & 0xff, state.sensorX & 0xff];
        else if (cmd === 0x15) {
          state.sensorY = req[7]! > 0x7f ? req[7]! - 0x100 : req[7]!;
          state.sensorX = req[8]! > 0x7f ? req[8]! - 0x100 : req[8]!;
          payload = [req[6]!, req[7]!, req[8]!];
        } else if (cmd === 0x9a) {
          payload = [
            req[6]!,
            state.dynamicDpiEnabled,
            0, 0, 0,
            state.dynamicDpiPoints.length,
            ...state.dynamicDpiPoints.flatMap((p) => [
              (p.speed >> 8) & 0xff, p.speed & 0xff,
              (p.ratioX100 >> 8) & 0xff, p.ratioX100 & 0xff,
            ]),
          ];
        } else if (cmd === 0x1a) {
          if (req[6] !== 0) {
            state.dynamicDpiEnabled = req[7]!;
            const count = req[9]!;
            state.dynamicDpiPoints = Array.from({ length: count }, (_, idx) => ({
              speed: (req[10 + idx * 4]! << 8) | req[11 + idx * 4]!,
              ratioX100: (req[12 + idx * 4]! << 8) | req[13 + idx * 4]!,
            }));
          }
          payload = [req[6]!, req[7]!];
        }
      } else if (page === 0x02) {
        if (cmd === 0x81) payload = [req[6]!, ...state.dpiColors];
        else if (cmd === 0x01) {
          state.dpiColors = [...req.subarray(7, 25)];
          payload = [req[6]!, ...state.dpiColors];
        }
      } else if (page === 0x03) {
        if (cmd === 0x81) payload = [req[6]!, state.buttonCombination];
        else if (cmd === 0x01) { state.buttonCombination = req[7]!; payload = [req[6]!, state.buttonCombination]; }
        else if (cmd === 0x80) {
          const btnId = req[7]!;
          const b = state.buttons.get(btnId) ?? { actionType: 0, data: [] };
          payload = [req[6]!, btnId, 0, b.actionType, b.data.length, ...b.data];
        } else if (cmd === 0x00) {
          const btnId = req[7]!;
          const actionType = req[9]!;
          const len = req[10]!;
          state.buttons.set(btnId, { actionType, data: [...req.subarray(11, 11 + len)] });
          payload = [req[6]!, btnId, 0, actionType, len];
        }
      } else if (page === 0x04) {
        if (cmd === 0x01) {
          const slot = (req[6]! << 8) | req[7]!;
          const size = ((req[8]! << 24) >>> 0) + (req[9]! << 16) + (req[10]! << 8) + req[11]!;
          const existing = state.macros.get(slot);
          state.macros.set(slot, { name: existing?.name ?? `Macro${slot}`, data: new Uint8Array(size) });
          payload = [req[6]!, req[7]!];
        } else if (cmd === 0x03) {
          const slot = (req[6]! << 8) | req[7]!;
          const off = ((req[8]! << 24) >>> 0) + (req[9]! << 16) + (req[10]! << 8) + req[11]!;
          const len = req[12]!;
          const entry = state.macros.get(slot)!;
          entry.data.set(req.subarray(13, 13 + len), off);
          payload = [req[6]!, req[7]!];
        } else if (cmd === 0x06) {
          const slot = req[6]!;
          const len = req[7]!;
          const name = new TextDecoder().decode(req.subarray(8, 8 + len));
          const existing = state.macros.get(slot);
          if (existing) existing.name = name;
          payload = [slot];
        } else if (cmd === 0x02) {
          const slot = (req[6]! << 8) | req[7]!;
          state.macros.delete(slot);
          payload = [req[6]!, req[7]!];
        } else if (cmd === 0x85) {
          const ids = [1, 2, 3, 4].map((slot) => (state.macros.has(slot) ? slot : 0));
          payload = [0, 4, 0, 0, ...ids.flatMap((id) => [(id >> 8) & 0xff, id & 0xff])];
        } else if (cmd === 0x86) {
          const slot = req[6]!;
          const name = new TextEncoder().encode(state.macros.get(slot)?.name ?? "");
          payload = [slot, name.length, ...name];
        } else if (cmd === 0x81) {
          const slot = (req[6]! << 8) | req[7]!;
          const len = state.macros.get(slot)?.data.length ?? 0;
          payload = [req[6]!, req[7]!, (len >>> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff];
        } else if (cmd === 0x83) {
          const slot = (req[6]! << 8) | req[7]!;
          const off = ((req[8]! << 24) >>> 0) + (req[9]! << 16) + (req[10]! << 8) + req[11]!;
          const len = req[12]!;
          const slice = (state.macros.get(slot)?.data ?? new Uint8Array(0)).subarray(off, off + len);
          payload = [req[6]!, req[7]!, req[8]!, req[9]!, req[10]!, req[11]!, slice.length, ...slice];
        }
      }

      reply[3] = payload.length;
      reply.set(payload, 6);
      return new DataView(reply.buffer);
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HIDDevice;

  const device512 = {
    vendorId: VENDOR_ID.wlmouse,
    productId,
    productName: "WLmouse Beast X V2",
    opened: false,
    collections: [{
      featureReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 512 }] }],
      inputReports: [],
      outputReports: [],
      children: [],
    }],
    open: async function () { (this as { opened: boolean }).opened = true; },
    close: async function () { (this as { opened: boolean }).opened = false; },
    sendFeatureReport: async (_id: number, data: Uint8Array) => {
      lastCmd512 = new Uint8Array(data);
      sent512.push(lastCmd512);
    },
    receiveFeatureReport: async () => new DataView(handleLcdPacket(lastCmd512, 512).buffer),
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HIDDevice;

  return { device64, device512, state, sent64, sent512 };
}

test("isSupported accepts Beast X V2 64-byte channel and rejects 512-byte-only LCD channel", () => {
  const { device64, device512 } = createFakeBeastXV2(WLMOUSE_BEAST_X_V2_WIRELESS_PID);
  assert.equal(WLMouseHidClient.isSupported(device64), true);
  assert.equal(WLMouseHidClient.isSupported(device512), false);

  const wired = createFakeBeastXV2(WLMOUSE_BEAST_X_V2_WIRED_PID);
  assert.equal(WLMouseHidClient.isSupported(wired.device64), true);
});

test("Beast X V2 readStatus reads all mouse and dongle screen settings", async () => {
  const { device64, device512 } = createFakeBeastXV2(WLMOUSE_BEAST_X_V2_WIRELESS_PID);
  stubHidDevices([device64, device512]);

  const client = new WLMouseHidClient(device64);
  const status = await client.readStatus();

  assert.equal(status.name, "WLmouse Beast X V2");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.batteryPercent, 54);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000, 2000, 4000, 8000]);
  assert.equal(status.ui?.dpiStageEditor?.maxDpi, 50_000);
  assert.equal(status.ui?.dpiStageEditor?.stepDpi, 1);
  assert.equal(status.ui?.receiverControls, true);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 50000]);
  assert.equal(status.dpi, 800);
  assert.equal(status.dpiStageColors?.length, 6);
  assert.equal(status.dpiStageColors?.[1], "#0000ff");
  assert.equal(status.profileCount, 3);
  assert.deepEqual(status.profileNames, ["Profile1", "FPS", "Desktop"]);
  assert.equal(status.liftOffScale?.millimetres, 1.0);
  assert.equal(status.wlmouse?.lodMode, "standard");
  assert.deepEqual(status.wlmouse?.bhopWheel, { enabled: false, direction: "both", windowMs: 200 });
  assert.deepEqual(status.wlmouse?.sensorPosition, { x: 0, y: 0 });
  assert.equal(status.wlmouse?.dynamicDpi?.enabled, false);
  assert.equal(status.wlmouse?.dynamicDpi?.points.length, 3);
  assert.deepEqual(status.wlmouse?.dongleScreen, {
    enabled: true,
    defaultScreen: "mouse-stats",
    doubleTapEnabled: false,
    width: 320,
    height: 170,
    hasHighSpeedChannel: true,
  });
  assert.equal(status.buttonMappings?.Left, "Left Click");
  assert.equal(status.buttonMappings?.Forward, "Forward");
  await client.close();
});

test("Beast X V2 settings round-trip: 1-DPI step, XY, colors, Precise LOD, BHop, SensorPos, Dynamic DPI, Profiles, Buttons, Macros", async () => {
  const { device64, device512 } = createFakeBeastXV2(WLMOUSE_BEAST_X_V2_WIRELESS_PID);
  stubHidDevices([device64, device512]);

  const client = new WLMouseHidClient(device64);
  await client.readStatus();

  // 1-DPI precision up to 50,000 + separate axes + stage color
  assert.equal(await client.setSeparateDpiAxes(true), true);
  assert.equal(await client.setDpi(1234, 49999), 1234);
  assert.equal(await client.setDpiStageColor(1, "#12ab34"), "#12ab34");

  // Precise LOD (1.3 mm) + liftOffScale
  const lod = await client.setLiftOffHeight(1.3, "precise");
  assert.deepEqual(lod, { millimetres: 1.3, mode: "precise" });
  assert.equal(await client.setLiftOffScale(0), 0); // 0.7 mm

  // BHop wheel
  const bhop = await client.setBhopWheel({ enabled: true, direction: "down", windowMs: 350 });
  assert.deepEqual(bhop, { enabled: true, direction: "down", windowMs: 350 });

  // Sensor position
  const pos = await client.setSensorPosition(-4, 3);
  assert.deepEqual(pos, { x: -4, y: 3 });

  // Dynamic DPI curve
  const dyn = await client.setDynamicDpi({
    enabled: true,
    points: [
      { speed: 0, ratio: 1.0 },
      { speed: 50, ratio: 2.5 },
    ],
  });
  assert.equal(dyn.enabled, true);
  assert.deepEqual(dyn.points, [{ speed: 0, ratio: 1.0 }, { speed: 50, ratio: 2.5 }]);
  assert.equal(await client.setDynamicDpiPreview(true), true);

  // Profiles
  assert.equal(await client.setProfile(2), 2);
  assert.equal(await client.setProfileName(2, "Valorant"), "Valorant");

  // Buttons (standard label + low-level keyboard shortcut)
  assert.equal(await client.setButtonMapping("Forward", "DPI Cycle"), "DPI Cycle");
  const kb = await client.setButtonBinding("Back", { type: "keyboard", modifiers: 0x01, keyCode: 0x06 });
  assert.deepEqual(kb, { type: "keyboard", modifiers: 0x01, keyCode: 0x06 });

  // Macros (save, read back, delete)
  await client.saveMacro(1, "JumpThrow", [
    { type: "keyDown", keyCode: 0x2c },
    { type: "delay", ms: 25 },
    { type: "keyUp", keyCode: 0x2c },
  ]);
  const macros = await client.readMacros();
  assert.equal(macros[0]?.name, "JumpThrow");
  assert.equal(macros[0]?.events.length, 3);
  await client.deleteMacro(1);
  assert.equal((await client.readMacros())[0], null);

  await client.close();
});

test("Beast X V2 dongle screen controls and image upload/read/delete use the 512-byte HID channel", async () => {
  const { device64, device512, sent512 } = createFakeBeastXV2(WLMOUSE_BEAST_X_V2_WIRELESS_PID);
  stubHidDevices([device64, device512]);

  const client = new WLMouseHidClient(device64);
  await client.readStatus();

  assert.equal(await client.setDongleScreenEnabled(false), false);
  assert.equal(await client.setDongleDefaultScreen("usb-monitor"), "usb-monitor");
  assert.equal(await client.setDongleDoubleTap(true), true);

  const gifBytes = new Uint8Array(600);
  gifBytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  gifBytes.fill(0x5a, 6);

  const progressValues: number[] = [];
  await client.uploadDongleImages(
    [{ width: 320, height: 170, format: "gif", data: gifBytes }],
    (p) => progressValues.push(p),
  );
  assert.equal(progressValues.at(-1), 1);
  assert.ok(sent512.length > 0, "expected LCD traffic to go over the 512-byte HID interface");

  const stored = await client.readDongleImages();
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.width, 320);
  assert.equal(stored[0]?.height, 170);
  assert.equal(stored[0]?.format, "gif");
  assert.deepEqual(stored[0]?.data, gifBytes);

  await client.deleteDongleImages();
  assert.deepEqual(await client.readDongleImages(), []);

  await client.close();
});

test("review edge cases: 1.3mm LOD maps to Medium, UTF-8 names round-trip, over-limit names reject, dual receivers fall back to 64B, setProfile invalidates cache", async () => {
  const first = createFakeBeastXV2(WLMOUSE_BEAST_X_V2_WIRELESS_PID);
  const second = createFakeBeastXV2(WLMOUSE_BEAST_X_V2_WIRELESS_PID);
  // Two matching 512-byte LCD interfaces authorized -> ambiguous, must fall back to 64B primary device
  stubHidDevices([first.device64, first.device512, second.device512]);

  const client = new WLMouseHidClient(first.device64);
  const status = await client.readStatus();
  assert.equal(status.wlmouse?.dongleScreen?.hasHighSpeedChannel, false);
  assert.equal(first.sent512.length, 0);
  assert.equal(second.sent512.length, 0);

  // 1-DPI options include non-50-multiple values
  const dpiOptions = client.getDpiOptions();
  assert.ok(dpiOptions.includes(801));
  assert.ok(dpiOptions.includes(50_000));

  // 1.3 mm LOD -> coarse liftOffDistance is "Medium" (not "High")
  await client.setLiftOffHeight(1.3, "precise");
  const afterLod = await client.readStatus();
  assert.equal(afterLod.liftOffDistance, "Medium");
  assert.equal(afterLod.liftOffScale?.millimetres, 1.3);

  // UTF-8 name round-trips and >56 byte names are rejected
  assert.equal(await client.setProfileName(1, "Café"), "Café");
  assert.equal((await client.readStatus()).profileNames?.[0], "Café");
  await assert.rejects(() => client.setProfileName(1, "a".repeat(57)), /at most 56 UTF-8 bytes/);
  await assert.rejects(() => client.setMacroName(1, "a".repeat(57)), /at most 56 UTF-8 bytes/);

  // setProfile invalidates lastStatus so readStatus(true) reloads the new profile
  await client.setProfile(2);
  const liveAfterSwitch = await client.readStatus(true);
  assert.equal(liveAfterSwitch.activeProfile, 2);

  await client.close();
});

test("merged 64B+512B HIDDevice (Desktop host), 0x02 status byte, and partial LCD read resilience", async () => {
  stubHidDevices([]);
  let lastReq = new Uint8Array(64);
  const sentLengths: number[] = [];
  const merged = {
    vendorId: 0x36a7,
    productId: WLMOUSE_BEAST_X_V2_WIRELESS_PID,
    productName: "WLmouse Beast X V2 8K",
    opened: false,
    collections: [
      {
        usagePage: 0xff00,
        usage: 1,
        featureReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 64 }] }],
        inputReports: [],
        outputReports: [],
        children: [],
      },
      {
        usagePage: 0xff01,
        usage: 1,
        featureReports: [{ reportId: 0, items: [{ reportSize: 8, reportCount: 512 }] }],
        inputReports: [],
        outputReports: [],
        children: [],
      },
    ],
    open: async function () { this.opened = true; },
    close: async function () { this.opened = false; },
    sendFeatureReport: async (_reportId: number, data: Uint8Array) => {
      lastReq = new Uint8Array(data);
      sentLengths.push(lastReq.length);
    },
    receiveFeatureReport: async () => {
      const reply = new Uint8Array(lastReq.length);
      const page = lastReq[4]!;
      const cmd = lastReq[5]!;
      reply[4] = page;
      reply[5] = cmd;
      if (page === 0x05 && cmd === 0x8c) {
        // Simulate double-tap unsupported while other LCD getters answer with 0x02 OK
        reply[0] = 0xa2;
      } else {
        reply[0] = 0x02;
        reply[3] = 1;
        reply[6] = cmd === 0x86 ? 1 : 2; // enabled=true, defaultScreen=time
      }
      return new DataView(reply.buffer);
    },
  } as unknown as HIDDevice;

  assert.equal(WLMouseHidClient.isSupported(merged), true);
  const client = new WLMouseHidClient(merged);
  const screen = await client.readDongleScreen();
  assert.equal(screen.hasHighSpeedChannel, true);
  assert.equal(screen.enabled, true);
  assert.equal(screen.defaultScreen, "usb-monitor");
  assert.equal(screen.doubleTapEnabled, false);
  assert.ok(sentLengths.every((len) => len === 512));
  await client.close();
});
