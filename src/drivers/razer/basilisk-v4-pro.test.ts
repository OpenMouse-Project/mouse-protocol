import assert from "node:assert/strict";
import test from "node:test";

Object.assign(globalThis, { window: globalThis });

import {
  RAZER_ANGLE_TUNING_MAX,
  RAZER_ANGLE_TUNING_MIN,
  RAZER_BUTTON_LAYOUTS,
  RAZER_DYNAMIC_SENSITIVITY_POINTS,
  RAZER_DYNAMIC_SENSITIVITY_TEMPLATES,
  RAZER_LED,
  RAZER_PACKET_LENGTH,
  RAZER_STATUS,
  RAZER_TRANSACTION_ID_1F,
  decodeAngleTuning,
  decodeDynamicSensitivityCurveChunk,
  decodeDynamicSensitivityMode,
  decodeDynamicSensitivityState,
  decodeExtendedEffect,
  decodeRazerActiveProfile,
  decodeRazerScrollLevel,
  decodeRazerScrollMode,
  razerChecksum,
  razerReadScrollAccelerationLevelCommand,
  razerReadScrollModeV2Command,
  razerReadScrollSmartReelLevelCommand,
  razerSampleDynamicSensitivityCurve,
  razerSetAngleTuningCommand,
  razerSetDynamicSensitivityCurveChunkCommand,
  razerSetExtendedCustomEffectCommand,
  razerSetExtendedCustomFrameCommand,
  razerSetScrollAccelerationLevelCommand,
  razerSetScrollModeV2Command,
  razerSetScrollSmartReelLevelCommand,
  validateRazerDynamicSensitivityPoints,
} from "@openmouse/protocol/razer";
import { RAZER_PRODUCTS } from "@openmouse/protocol/razer-devices";
import { RazerHidClient, collapseRazerWiredPeers, resolveRazerWiredPeers } from "./hid.ts";
import { VENDOR_ID } from "../vendors.ts";

function mockBasiliskV4Device(
  productId: number,
  handler: (request: Uint8Array) => { status?: number; args?: readonly number[] },
  collections: HIDCollectionInfo[] = [
    {
      usagePage: 0x0c,
      usage: 0x01,
      featureReports: [{ reportId: 0, items: [] }],
      inputReports: [],
      outputReports: [],
    } as unknown as HIDCollectionInfo,
  ],
): { device: HIDDevice; sent: Uint8Array[] } {
  const sent: Uint8Array[] = [];
  let lastReply = new Uint8Array(RAZER_PACKET_LENGTH);
  const device = {
    vendorId: VENDOR_ID.razer,
    productId,
    productName: "Razer Basilisk V4 Pro",
    opened: false,
    collections,
    async open() {
      (this as { opened: boolean }).opened = true;
    },
    async close() {
      (this as { opened: boolean }).opened = false;
    },
    async sendFeatureReport(_reportId: number, data: BufferSource) {
      const bytes = data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      const copy = new Uint8Array(bytes);
      sent.push(copy);
      const result = handler(copy);
      const reply = new Uint8Array(RAZER_PACKET_LENGTH);
      reply[0] = result.status ?? RAZER_STATUS.ok;
      reply[1] = copy[1];
      reply[5] = copy[5];
      reply[6] = copy[6];
      reply[7] = copy[7];
      if (result.args) reply.set(result.args, 8);
      reply[88] = razerChecksum(reply);
      lastReply = reply;
    },
    async receiveFeatureReport() {
      return new DataView(lastReply.buffer.slice(0));
    },
  } as unknown as HIDDevice;
  return { device, sent };
}

test("Basilisk V4 Pro codec handles scroll mode v2, active profile, and extended effect decode", () => {
  assert.deepEqual(razerReadScrollModeV2Command(), {
    commandClass: 0x02,
    commandId: 0xb0,
    dataSize: 0x02,
  });
  assert.deepEqual(razerSetScrollModeV2Command("Precision tactile"), {
    commandClass: 0x02,
    commandId: 0x30,
    dataSize: 0x02,
    args: [0x00, 0x02],
  });
  assert.equal(decodeRazerScrollMode([0x00, 0x00]), "Tactile");
  assert.equal(decodeRazerScrollMode([0x00, 0x01]), "Free-spin");
  assert.equal(decodeRazerScrollMode([0x00, 0x02]), "Precision tactile");
  assert.equal(decodeRazerActiveProfile([0x02]), 2);
  assert.equal(decodeRazerActiveProfile([0x00]), null);
  assert.deepEqual(
    decodeExtendedEffect([0x00, RAZER_LED.underglow, 0x01, 0x00, 0x00, 0x01, 0xff, 0x00, 0x80]),
    { effect: "static", color: "#ff0080" },
  );
  assert.deepEqual(
    decodeExtendedEffect([0x00, RAZER_LED.scrollWheel, 0x03, 0x01, 0x28, 0x01, 0x00, 0xff, 0x00]),
    { effect: "spectrum", color: null },
  );
  assert.equal(RAZER_BUTTON_LAYOUTS.basiliskV4Pro.length, 14);
});

test("RazerHidClient.isSupported matches Basilisk V4 Pro only on MI_03 (0x0c:0x01 with feature report 0)", () => {
  const mk = (collections: HIDCollectionInfo[]) => ({
    vendorId: VENDOR_ID.razer,
    productId: 0x00e3,
    collections,
  }) as unknown as HIDDevice;

  assert.equal(
    RazerHidClient.isSupported(mk([
      { usagePage: 0x0c, usage: 0x01, featureReports: [{ reportId: 0 }] } as unknown as HIDCollectionInfo,
    ])),
    true,
  );
  // Media-key Consumer Control collection (MI_01&COL03) has no feature reports.
  assert.equal(
    RazerHidClient.isSupported(mk([
      { usagePage: 0x0c, usage: 0x01, featureReports: [] } as unknown as HIDCollectionInfo,
    ])),
    false,
  );
  // Ordinary boot-mouse collection (MI_00) must not be claimed.
  assert.equal(
    RazerHidClient.isSupported(mk([
      { usagePage: 0x01, usage: 0x02, featureReports: [] } as unknown as HIDCollectionInfo,
    ])),
    false,
  );
  assert.equal(RAZER_PRODUCTS.get(0x00e2)?.maxDpi, 50_000);
  assert.equal(RAZER_PRODUCTS.get(0x00e3)?.maxDpi, 50_000);
});

test("Basilisk V4 Pro readStatus and setters use active profile, scroll v2, Underglow, and stage-backed DPI", async () => {
  const activeProfile = 2;
  let stages = [
    { x: 400, y: 400 },
    { x: 800, y: 800 },
    { x: 1600, y: 1600 },
    { x: 3200, y: 3200 },
    { x: 6400, y: 6400 },
  ];
  let activeStage = 3;
  let scrollMode = 0;
  let scrollAccel = 0;
  let smartReel = 0;
  let scrollAccelLevel = 2;
  let smartReelLevel = 2;
  let pollCode = 0x08; // 1000 Hz
  let angleEnabled = 0;
  let angleDegrees = 0;
  let dynSensEnabled = 0;
  let dynSensMode = 0;
  const customCurve = new Float32Array(RAZER_DYNAMIC_SENSITIVITY_POINTS);
  const customFrames: Uint8Array[] = [];
  let customEffectActivated = 0;
  const brightness = new Map<number, number>([
    [RAZER_LED.scrollWheel, 0x55],
    [RAZER_LED.logo, 0x55],
    [RAZER_LED.underglow, 0x55],
  ]);

  const { device, sent } = mockBasiliskV4Device(0x00e3, (req) => {
    const cls = req[6];
    const id = req[7];
    const args = req.slice(8, 8 + req[5]);
    if (cls === 0x00 && id === 0x81) return { args: [0x01, 0x01] };
    if (cls === 0x00 && id === 0x82) return { args: Array.from(Buffer.from("IO2634H39003789")) };
    if (cls === 0x05 && id === 0x84) return { args: [activeProfile] };
    if (cls === 0x07 && id === 0x80) return { args: [0x00, 0x9c] };
    if (cls === 0x07 && id === 0x84) return { args: [0x00, 0x00] };
    if (cls === 0x07 && id === 0x83) return { args: [0x01, 0x2c] };
    if (cls === 0x07 && id === 0x81) return { args: [0x4d, 0x00] };
    if (cls === 0x04 && id === 0x85) {
      const cur = stages[activeStage - 1];
      return { args: [args[0], cur.x >> 8, cur.x & 0xff, cur.y >> 8, cur.y & 0xff, 0, 0] };
    }
    if (cls === 0x04 && id === 0x86) {
      const out = new Array(38).fill(0);
      out[0] = args[0];
      out[1] = activeStage;
      out[2] = stages.length;
      stages.forEach((s, i) => {
        const o = 3 + i * 7;
        out[o] = i + 1;
        out[o + 1] = s.x >> 8;
        out[o + 2] = s.x & 0xff;
        out[o + 3] = s.y >> 8;
        out[o + 4] = s.y & 0xff;
      });
      return { args: out };
    }
    if (cls === 0x04 && id === 0x06) {
      assert.equal(args[0], activeProfile, "DPI stage write must target active onboard profile");
      activeStage = args[1];
      const count = args[2];
      stages = Array.from({ length: count }, (_, i) => {
        const o = 3 + i * 7;
        return { x: (args[o + 1] << 8) | args[o + 2], y: (args[o + 3] << 8) | args[o + 4] };
      });
      return { args: Array.from(args) };
    }
    if (cls === 0x00 && id === 0xc0) return { args: [0x00, pollCode] };
    if (cls === 0x00 && id === 0x40) {
      pollCode = args[1];
      return { args: Array.from(args) };
    }
    if (cls === 0x0b && id === 0x85) return { args: [0x00, 0x00, 0x01, 0x0c, 0x0b] };
    if (cls === 0x0b && id === 0x05) return { status: RAZER_STATUS.failure };
    if (cls === 0x0b && id === 0x94) {
      assert.equal(args[0], activeProfile);
      return { args: [activeProfile, angleEnabled, angleDegrees & 0xff] };
    }
    if (cls === 0x0b && id === 0x14) {
      assert.equal(args[0], activeProfile);
      angleEnabled = args[1];
      angleDegrees = args[2];
      return { args: Array.from(args) };
    }
    if (cls === 0x0b && id === 0x90) {
      assert.equal(args[0], activeProfile);
      return { args: [activeProfile, dynSensEnabled] };
    }
    if (cls === 0x0b && id === 0x10) {
      assert.equal(args[0], activeProfile);
      dynSensEnabled = args[1];
      return { args: [activeProfile, dynSensEnabled] };
    }
    if (cls === 0x0b && id === 0x91) {
      assert.equal(args[0], activeProfile);
      return { args: [activeProfile, dynSensMode] };
    }
    if (cls === 0x0b && id === 0x11) {
      assert.equal(args[0], activeProfile);
      dynSensMode = args[1];
      return { args: [activeProfile, dynSensMode] };
    }
    if (cls === 0x0b && id === 0x13) {
      assert.equal(args[0], activeProfile);
      if (dynSensMode !== 3) return { status: RAZER_STATUS.failure };
      const offset = args[3];
      const values = decodeDynamicSensitivityCurveChunk(args);
      values.forEach((v, i) => { customCurve[offset + i] = v; });
      return { args: Array.from(args) };
    }
    if (cls === 0x0b && id === 0x93) {
      assert.equal(args[0], activeProfile);
      if (dynSensMode !== 3) return { status: RAZER_STATUS.failure };
      const offset = args[3];
      const count = args[4];
      const out = [activeProfile, 3, RAZER_DYNAMIC_SENSITIVITY_POINTS, offset, count];
      const buf = new Uint8Array(4);
      const view = new DataView(buf.buffer);
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(0, customCurve[offset + i] ?? 0, true);
        out.push(buf[0], buf[1], buf[2], buf[3]);
      }
      return { args: out };
    }
    if (cls === 0x02 && id === 0xb0) return { args: [0x00, scrollMode] };
    if (cls === 0x02 && id === 0x30) {
      scrollMode = args[1];
      return { args: [0x00, scrollMode] };
    }
    if (cls === 0x02 && id === 0x96) {
      assert.equal(args[0], activeProfile);
      return { args: [activeProfile, scrollAccel] };
    }
    if (cls === 0x02 && id === 0x16) {
      assert.equal(args[0], activeProfile);
      scrollAccel = args[1];
      return { args: [activeProfile, scrollAccel] };
    }
    if (cls === 0x02 && id === 0x97) {
      assert.equal(args[0], activeProfile);
      return { args: [activeProfile, smartReel] };
    }
    if (cls === 0x02 && id === 0x17) {
      assert.equal(args[0], activeProfile);
      smartReel = args[1];
      return { args: [activeProfile, smartReel] };
    }
    if (cls === 0x02 && id === 0xa2) {
      assert.equal(args[0], activeProfile);
      return { args: [activeProfile, scrollAccelLevel] };
    }
    if (cls === 0x02 && id === 0x22) {
      assert.equal(args[0], activeProfile);
      scrollAccelLevel = args[1];
      return { args: [activeProfile, scrollAccelLevel] };
    }
    if (cls === 0x02 && id === 0xa3) {
      assert.equal(args[0], activeProfile);
      return { args: [activeProfile, smartReelLevel] };
    }
    if (cls === 0x02 && id === 0x23) {
      assert.equal(args[0], activeProfile);
      smartReelLevel = args[1];
      return { args: [activeProfile, smartReelLevel] };
    }
    if (cls === 0x0f && id === 0x84) {
      const led = args[1];
      if (!brightness.has(led)) return { status: RAZER_STATUS.failure };
      return { args: [args[0], led, brightness.get(led)!] };
    }
    if (cls === 0x0f && id === 0x04) {
      assert.equal(args[0], activeProfile);
      brightness.set(args[1], args[2]);
      return { args: Array.from(args) };
    }
    if (cls === 0x0f && id === 0x82) {
      return { args: [args[0], args[1], 0x03, 0x01, 0x28, 0x01, 0x00, 0xff, 0x00, 0, 0, 0] };
    }
    if (cls === 0x0f && id === 0x02) {
      if (args[2] === 0x08) {
        customEffectActivated += 1;
        return { args: Array.from(args) };
      }
      assert.equal(args[0], activeProfile);
      return { args: Array.from(args) };
    }
    if (cls === 0x0f && id === 0x03) {
      assert.equal(req[5], 0x47);
      customFrames.push(new Uint8Array(args));
      // Mirror real Basilisk V4 Pro hardware: 0x0f/0x03 replies with status 0x01 (busy).
      return { status: RAZER_STATUS.busy, args: Array.from(args) };
    }
    return { status: RAZER_STATUS.unsupported };
  });

  const client = new RazerHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.name, "Razer Basilisk V4 Pro");
  assert.equal(status.activeProfile, activeProfile);
  assert.equal(status.dpi, 1600);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.supportedPollingRates, [125, 500, 1000, 2000, 4000, 8000]);
  assert.equal(status.razerScrollMode, "Tactile");
  assert.equal(status.razerScrollAcceleration, false);
  assert.equal(status.razerScrollSmartReel, false);
  assert.equal(status.razerScrollAccelerationLevel, 3);
  assert.equal(status.razerScrollSmartReelLevel, 3);
  assert.equal(status.razerButtonLayout?.length, 14);
  assert.equal(status.angleTuning, 0);
  assert.deepEqual(status.ui?.angleTuningRange, { min: RAZER_ANGLE_TUNING_MIN, max: RAZER_ANGLE_TUNING_MAX });
  assert.equal(status.ui?.angleTuningOnPerformance, true);
  assert.equal(status.dynamicSensitivityEnabled, false);
  assert.equal(status.dynamicSensitivityMode, "classic");
  assert.deepEqual(
    status.lightingZones?.map((z) => z.zone),
    ["Mouse", "Scroll wheel", "Logo", "Underglow", "LED 0", "LED 1", "LED 2", "LED 3", "LED 4", "LED 5", "LED 6"],
  );
  assert.equal(status.lightingZones?.[3].mode, "Spectrum");
  assert.equal(status.lightingZones?.[3].brightness, 33);

  // Set DPI via stages (must update active stage on activeProfile)
  assert.equal(await client.setDpi(2400, 2000), 2400);
  assert.deepEqual(stages[2], { x: 2400, y: 2000 });

  // Set scroll mode v2 to Precision tactile
  assert.equal(await client.setScrollMode("Precision tactile"), "Precision tactile");
  assert.equal(scrollMode, 2);

  // Set scroll accel & Smart-Reel (and Gen-2 1..5 levels)
  assert.equal(await client.setScrollAcceleration(true), true);
  assert.equal(await client.setScrollSmartReel(true), true);
  assert.equal(await client.setScrollAccelerationLevel(5), 5);
  assert.equal(scrollAccelLevel, 4);
  assert.equal(await client.setScrollSmartReelLevel(1), 1);
  assert.equal(smartReelLevel, 0);

  // Set polling rate 4000 Hz (must emit selector 0x00 + commit 0x01 on 0x1f)
  sent.length = 0;
  assert.equal(await client.setPollingRate(4000), 4000);
  const pollWrites = sent.filter((p) => p[6] === 0x00 && p[7] === 0x40);
  assert.equal(pollWrites.length, 2);
  assert.equal(pollWrites[0][1], RAZER_TRANSACTION_ID_1F);
  assert.equal(pollWrites[0][8], 0x00);
  assert.equal(pollWrites[1][1], RAZER_TRANSACTION_ID_1F);
  assert.equal(pollWrites[1][8], 0x01);

  // Set Underglow lighting static + 75% brightness
  const updatedZone = await client.setLighting({
    ...status.lightingZones![3],
    mode: "Static",
    color: "#00aaff",
    brightness: 75,
  });
  assert.equal(updatedZone.mode, "Static");
  assert.equal(updatedZone.brightness, 75);

  // Set individual LED 2 via extended custom frame (accepting busy status 0x01)
  const updatedLed = await client.setLighting({
    ...status.lightingZones![4 + 2],
    mode: "Static",
    color: "#ff2244",
  });
  assert.equal(updatedLed.mode, "Static");
  assert.equal(updatedLed.color, "#ff2244");
  assert.equal(customFrames.length, 1);
  assert.equal(customFrames[0][2], 0); // row 0
  assert.equal(customFrames[0][3], 0); // start col 0
  assert.equal(customFrames[0][4], 6); // stop col 6
  assert.deepEqual(Array.from(customFrames[0].slice(5 + 2 * 3, 5 + 3 * 3)), [0xff, 0x22, 0x44]);
  assert.equal(customEffectActivated, 1);

  // Set Angle Tuning (-15° and back to 0°)
  assert.equal(await client.setAngleTuning(-15), -15);
  assert.equal(angleEnabled, 1);
  assert.equal(angleDegrees, 241); // -15 as signed int8
  assert.equal(await client.setAngleTuning(0), 0);
  assert.equal(angleEnabled, 0);

  // Dynamic Sensitivity: enable, switch modes, upload custom curve (32 chunks) & read back
  assert.equal(await client.setDynamicSensitivityEnabled(true), true);
  assert.equal(await client.setDynamicSensitivityMode("jump"), "jump");
  const initialCurves = await client.getDynamicSensitivityCurves();
  assert.equal(initialCurves.classic.length, 5);
  assert.equal(initialCurves.custom.length, 5);
  const customPoints = [
    { speed: 0, gain: 1.0 },
    { speed: 15, gain: 1.15 },
    { speed: 35, gain: 1.3 },
    { speed: 65, gain: 1.45 },
    { speed: 100, gain: 1.5 },
  ];
  const savedPoints = await client.setCustomCurve(customPoints);
  assert.deepEqual(savedPoints, customPoints);
  assert.equal(dynSensMode, 3);
  assert.ok(Math.abs(customCurve[99] - 1.5) < 0.02);
  assert.equal(customCurve[249], customCurve[99]);
});

test("Basilisk V4 Pro sensor rotation, dynamic sensitivity spline, and extended custom frame codecs", () => {
  // Angle Tuning bounds & signed int8 round trip
  assert.deepEqual(razerSetAngleTuningCommand(-44, 2).args, [2, 1, 212]);
  assert.equal(decodeAngleTuning([2, 1, 212]), -44);
  assert.deepEqual(razerSetAngleTuningCommand(44, 2).args, [2, 1, 44]);
  assert.equal(decodeAngleTuning([2, 1, 44]), 44);
  assert.deepEqual(razerSetAngleTuningCommand(0, 2).args, [2, 0, 0]);
  assert.equal(decodeAngleTuning([2, 0, 212]), 0);
  assert.throws(() => razerSetAngleTuningCommand(45));
  assert.throws(() => razerSetAngleTuningCommand(-45));

  // Dynamic Sensitivity state/mode/chunk decoders
  assert.equal(decodeDynamicSensitivityState([1, 1]), true);
  assert.equal(decodeDynamicSensitivityState([1, 0]), false);
  assert.equal(decodeDynamicSensitivityMode([1, 2]), "jump");
  const chunkCmd = razerSetDynamicSensitivityCurveChunkCommand(16, [1.0, 1.25, 1.5], 2, "custom");
  assert.equal(chunkCmd.dataSize, 0x25);
  assert.deepEqual(chunkCmd.args?.slice(0, 5), [2, 3, 250, 16, 3]);
  assert.deepEqual(decodeDynamicSensitivityCurveChunk(chunkCmd.args!), [1.0, 1.25, 1.5]);

  // Spline monotonicity & shape
  assert.throws(() => validateRazerDynamicSensitivityPoints([{ speed: 0, gain: 1.0 }]));
  assert.throws(() => validateRazerDynamicSensitivityPoints([{ speed: 1, gain: 1.0 }, { speed: 10, gain: 1.2 }]));
  assert.throws(() => validateRazerDynamicSensitivityPoints([{ speed: 0, gain: 1.0 }, { speed: 10, gain: 2.0 }]));
  const classicCurve = razerSampleDynamicSensitivityCurve(RAZER_DYNAMIC_SENSITIVITY_TEMPLATES.classic);
  assert.equal(classicCurve.length, 250);
  assert.ok(Math.abs(classicCurve[0] - 1.0) < 0.02);
  assert.ok(Math.abs(classicCurve[99] - 1.5) < 0.01);
  assert.equal(classicCurve[249], classicCurve[99]);
  for (let i = 1; i < classicCurve.length; i += 1) {
    assert.ok(classicCurve[i] >= classicCurve[i - 1] - 1e-6);
  }
  const flatCurve = razerSampleDynamicSensitivityCurve([
    { speed: 0, gain: 1.0 },
    { speed: 50, gain: 1.0 },
    { speed: 100, gain: 1.0 },
  ]);
  assert.ok(flatCurve.every((v) => Math.abs(v - 1.0) < 1e-6));

  // Extended custom frame
  const frameCmd = razerSetExtendedCustomFrameCommand(0, ["#ff0000", "#00ff00", "#0000ff"]);
  assert.equal(frameCmd.commandClass, 0x0f);
  assert.equal(frameCmd.commandId, 0x03);
  assert.equal(frameCmd.dataSize, 0x47);
  assert.equal(frameCmd.acceptBusy, true);
  assert.deepEqual(frameCmd.args, [0, 0, 0, 0, 2, 0xff, 0, 0, 0, 0xff, 0, 0, 0, 0xff]);
  assert.deepEqual(razerSetExtendedCustomEffectCommand(), {
    commandClass: 0x0f,
    commandId: 0x02,
    dataSize: 0x0c,
    args: [0x00, 0x00, 0x08],
  });

  // HyperScroll Gen-2 scroll acceleration & Smart-Reel levels (1..5 -> wire 0..4)
  assert.deepEqual(razerReadScrollAccelerationLevelCommand(2), {
    commandClass: 0x02,
    commandId: 0xa2,
    dataSize: 0x02,
    args: [2],
  });
  assert.deepEqual(razerSetScrollAccelerationLevelCommand(5, 2), {
    commandClass: 0x02,
    commandId: 0x22,
    dataSize: 0x02,
    args: [2, 4],
  });
  assert.deepEqual(razerReadScrollSmartReelLevelCommand(2), {
    commandClass: 0x02,
    commandId: 0xa3,
    dataSize: 0x02,
    args: [2],
  });
  assert.deepEqual(razerSetScrollSmartReelLevelCommand(1, 2), {
    commandClass: 0x02,
    commandId: 0x23,
    dataSize: 0x02,
    args: [2, 0],
  });
  assert.equal(decodeRazerScrollLevel([2, 0]), 1);
  assert.equal(decodeRazerScrollLevel([2, 4]), 5);
  assert.equal(decodeRazerScrollLevel([2, 5]), null);
  assert.throws(() => razerSetScrollSmartReelLevelCommand(0));
  assert.throws(() => razerSetScrollSmartReelLevelCommand(6));
});

test("collapseRazerWiredPeers and resolveRazerWiredPeers only collapse matching or idle receivers", async () => {
  const wiredSame = { vendorId: VENDOR_ID.razer, productId: 0x00e2, serialNumber: "SER-A" } as unknown as HIDDevice;
  const wirelessSame = { vendorId: VENDOR_ID.razer, productId: 0x00e3, serialNumber: "SER-A" } as unknown as HIDDevice;
  const wirelessOther = { vendorId: VENDOR_ID.razer, productId: 0x00e3, serialNumber: "SER-B" } as unknown as HIDDevice;
  const wirelessNoSerial = { vendorId: VENDOR_ID.razer, productId: 0x00e3 } as unknown as HIDDevice;
  const otherModelWireless = { vendorId: VENDOR_ID.razer, productId: 0x00c1, serialNumber: "SER-A" } as unknown as HIDDevice;

  // Matching serial collapses; distinct serial (separate mouse) is preserved; missing identity is preserved.
  assert.deepEqual(collapseRazerWiredPeers([wirelessSame, wiredSame]), [wiredSame]);
  assert.deepEqual(collapseRazerWiredPeers([wirelessOther, wiredSame]), [wirelessOther, wiredSame]);
  assert.deepEqual(collapseRazerWiredPeers([wirelessNoSerial, wiredSame]), [wirelessNoSerial, wiredSame]);
  assert.deepEqual(collapseRazerWiredPeers([wirelessSame, wiredSame, otherModelWireless]), [wiredSame, otherModelWireless]);

  // Idle receiver (probed serial === null) collapses; active separate mouse (SER-B) stays.
  const idleMap = new Map<HIDDevice, string | null>([
    [wiredSame, "SER-A"],
    [wirelessNoSerial, null],
  ]);
  assert.deepEqual(collapseRazerWiredPeers([wirelessNoSerial, wiredSame], idleMap), [wiredSame]);

  // Async resolveRazerWiredPeers probes 0x00/0x82 on WebHID devices without serial metadata.
  const { device: webWired } = mockBasiliskV4Device(0x00e2, (req) =>
    req[6] === 0x00 && req[7] === 0x82
      ? { args: Array.from(Buffer.from("SER-LIVE-1")) }
      : { status: RAZER_STATUS.unsupported },
  );
  const { device: webIdleDongle } = mockBasiliskV4Device(0x00e3, () => ({ status: RAZER_STATUS.timeout }));
  const { device: webSecondDongle } = mockBasiliskV4Device(0x00e3, (req) =>
    req[6] === 0x00 && req[7] === 0x82
      ? { args: Array.from(Buffer.from("SER-LIVE-2")) }
      : { status: RAZER_STATUS.unsupported },
  );
  assert.deepEqual(await resolveRazerWiredPeers([webIdleDongle, webWired]), [webWired]);
  assert.deepEqual(await resolveRazerWiredPeers([webSecondDongle, webWired]), [webSecondDongle, webWired]);
});

test("failed active-profile lookup throws instead of redirecting writes to profile 1", async () => {
  let angleWrites = 0;
  const { device } = mockBasiliskV4Device(0x00e3, (req) => {
    if (req[6] === 0x05 && req[7] === 0x84) return { status: RAZER_STATUS.failure };
    if (req[6] === 0x0b && req[7] === 0x14) {
      angleWrites += 1;
      return { args: Array.from(req.slice(8, 11)) };
    }
    return { status: RAZER_STATUS.unsupported };
  });
  const client = new RazerHidClient(device);
  await assert.rejects(() => client.setAngleTuning(10));
  assert.equal(angleWrites, 0);
});

test("DeathAdder V2 implicit button operations stay on persistent slot 1 instead of volatile slot 0", async () => {
  const { device, sent } = mockBasiliskV4Device(
    0x0084,
    (req) => {
      if (req[6] === 0x02 && req[7] === 0x8c) {
        return { args: [req[8], req[9], req[10], 0x01, 0x01, 0x04, 0, 0, 0, 0] };
      }
      if (req[6] === 0x02 && req[7] === 0x0c) {
        return { args: Array.from(req.slice(8, 18)) };
      }
      return { status: RAZER_STATUS.unsupported };
    },
    [{ usagePage: 0x01, usage: 0x02, featureReports: [], inputReports: [], outputReports: [] } as unknown as HIDCollectionInfo],
  );
  const client = new RazerHidClient(device);
  await client.readButtonAction(0x04);
  await client.setButtonAction(0x04, { kind: "mouse", button: 4 });
  const buttonPackets = sent.filter((p) => p[6] === 0x02 && (p[7] === 0x8c || p[7] === 0x0c));
  assert.ok(buttonPackets.length >= 2);
  for (const pkt of buttonPackets) {
    assert.equal(pkt[8], 0x01, "DeathAdder V2 button ops must use persistent profile slot 1");
  }
});

test("short-span Dynamic Sensitivity curves hit exact knot gains without undershoot", () => {
  const shortCurve = razerSampleDynamicSensitivityCurve([
    { speed: 0, gain: 1.0 },
    { speed: 5, gain: 1.5 },
  ]);
  assert.equal(shortCurve.length, 250);
  assert.ok(Math.abs(shortCurve[4] - 1.5) < 1e-6, `speed 5 should be exact 1.5, got ${shortCurve[4]}`);
  assert.equal(shortCurve[249], shortCurve[4]);
  assert.ok(Math.abs(shortCurve[0] - 1.1) < 1e-5, `speed 1 on linear 0..5 -> 1.0..1.5 should be 1.1, got ${shortCurve[0]}`);
});

test("Dynamic Sensitivity curve cache is profile-scoped, invalidated on partial write failure, and rejects failed reads", async () => {
  let activeProfile = 1;
  let failChunkOffset: number | null = null;
  let failAnchorRead = false;
  const modes = new Map<number, number>([[1, 3], [2, 3]]);
  const curves = new Map<number, Float32Array>([
    [1, new Float32Array(RAZER_DYNAMIC_SENSITIVITY_POINTS)],
    [2, new Float32Array(RAZER_DYNAMIC_SENSITIVITY_POINTS).fill(1.25)],
  ]);
  const { device } = mockBasiliskV4Device(0x00e3, (req) => {
    const cls = req[6];
    const id = req[7];
    const args = req.slice(8, 8 + req[5]);
    if (cls === 0x05 && id === 0x84) return { args: [activeProfile] };
    if (cls === 0x0b && id === 0x91) return { args: [args[0], modes.get(args[0]) ?? 0] };
    if (cls === 0x0b && id === 0x11) {
      modes.set(args[0], args[1]);
      return { args: Array.from(args) };
    }
    if (cls === 0x0b && id === 0x13) {
      if (failChunkOffset !== null && args[3] === failChunkOffset) return { status: RAZER_STATUS.failure };
      const table = curves.get(args[0])!;
      decodeDynamicSensitivityCurveChunk(args).forEach((v, i) => { table[args[3] + i] = v; });
      return { args: Array.from(args) };
    }
    if (cls === 0x0b && id === 0x93) {
      if (failAnchorRead && args[3] === 39) return { status: RAZER_STATUS.failure };
      const table = curves.get(args[0])!;
      const count = args[4];
      const out = [args[0], 3, RAZER_DYNAMIC_SENSITIVITY_POINTS, args[3], count];
      const buf = new Uint8Array(4);
      const view = new DataView(buf.buffer);
      for (let i = 0; i < count; i += 1) {
        view.setFloat32(0, table[args[3] + i] ?? 0, true);
        out.push(buf[0], buf[1], buf[2], buf[3]);
      }
      return { args: out };
    }
    return { status: RAZER_STATUS.unsupported };
  });

  const client = new RazerHidClient(device);
  const p1Points = [
    { speed: 0, gain: 1.0 },
    { speed: 20, gain: 1.1 },
    { speed: 40, gain: 1.2 },
    { speed: 70, gain: 1.3 },
    { speed: 100, gain: 1.4 },
  ];
  await client.setCustomCurve(p1Points);

  // Switch to profile 2: must read profile 2's 1.25 curve, not profile 1's cached points.
  activeProfile = 2;
  const p2Curves = await client.getDynamicSensitivityCurves();
  assert.ok(p2Curves.custom.every((pt) => pt.gain === 1.25));

  // Partial write failure on profile 1 must invalidate profile 1's cached points.
  activeProfile = 1;
  failChunkOffset = 16;
  await assert.rejects(() => client.setCustomCurve([
    { speed: 0, gain: 1.0 },
    { speed: 20, gain: 1.05 },
    { speed: 40, gain: 1.1 },
    { speed: 70, gain: 1.15 },
    { speed: 100, gain: 1.2 },
  ]));
  failChunkOffset = null;
  // Next read must hit the device (and fail if an anchor read fails rather than fabricating gains).
  failAnchorRead = true;
  await assert.rejects(() => client.getDynamicSensitivityCurves());
});

test("concurrent stage-backed DPI edits serialize without overwriting sibling stages", async () => {
  let stages = [
    { x: 400, y: 400 },
    { x: 800, y: 800 },
    { x: 1600, y: 1600 },
    { x: 3200, y: 3200 },
    { x: 6400, y: 6400 },
  ];
  let activeStage = 3;
  const { device } = mockBasiliskV4Device(0x00e3, (req) => {
    const cls = req[6];
    const id = req[7];
    const args = req.slice(8, 8 + req[5]);
    if (cls === 0x05 && id === 0x84) return { args: [1] };
    if (cls === 0x04 && id === 0x85) {
      const cur = stages[activeStage - 1];
      return { args: [args[0], cur.x >> 8, cur.x & 0xff, cur.y >> 8, cur.y & 0xff, 0, 0] };
    }
    if (cls === 0x04 && id === 0x86) {
      const out = new Array(38).fill(0);
      out[0] = args[0]; out[1] = activeStage; out[2] = stages.length;
      stages.forEach((s, i) => {
        const o = 3 + i * 7;
        out[o] = i + 1;
        out[o + 1] = s.x >> 8; out[o + 2] = s.x & 0xff;
        out[o + 3] = s.y >> 8; out[o + 4] = s.y & 0xff;
      });
      return { args: out };
    }
    if (cls === 0x04 && id === 0x06) {
      activeStage = args[1];
      stages = Array.from({ length: args[2] }, (_, i) => {
        const o = 3 + i * 7;
        return { x: (args[o + 1] << 8) | args[o + 2], y: (args[o + 3] << 8) | args[o + 4] };
      });
      return { args: Array.from(args) };
    }
    return { status: RAZER_STATUS.unsupported };
  });

  const client = new RazerHidClient(device);
  await Promise.all([
    client.setDpiStageValue(0, 500),
    client.setDpiStageValue(1, 950),
    client.setDpi(2100, 2100),
  ]);
  assert.equal(stages[0].x, 500);
  assert.equal(stages[1].x, 950);
  assert.equal(stages[2].x, 2100);
});

test("extended lighting cache resets when switching onboard profiles", async () => {
  let activeProfile = 1;
  const { device } = mockBasiliskV4Device(0x00e3, (req) => {
    const cls = req[6];
    const id = req[7];
    const args = req.slice(8, 8 + req[5]);
    if (cls === 0x00 && id === 0x81) return { args: [0x01, 0x01] };
    if (cls === 0x00 && id === 0x82) return { args: Array.from(Buffer.from("IO2634H39003789")) };
    if (cls === 0x05 && id === 0x84) return { args: [activeProfile] };
    if (cls === 0x07 && id === 0x80) return { args: [0x00, 0x9c] };
    if (cls === 0x07 && id === 0x84) return { args: [0x00, 0x00] };
    if (cls === 0x07 && id === 0x83) return { args: [0x01, 0x2c] };
    if (cls === 0x07 && id === 0x81) return { args: [0x4d, 0x00] };
    if (cls === 0x04 && id === 0x85) return { args: [args[0], 0x06, 0x40, 0x06, 0x40, 0, 0] };
    if (cls === 0x00 && id === 0xc0) return { args: [0x00, 0x08] };
    if (cls === 0x0b && id === 0x85) return { args: [0x00, 0x00, 0x01, 0x0c, 0x0b] };
    if (cls === 0x0b && id === 0x05) return { status: RAZER_STATUS.failure };
    if (cls === 0x0b && id === 0x94) return { args: [activeProfile, 0, 0] };
    if (cls === 0x0b && id === 0x90) return { args: [activeProfile, 0] };
    if (cls === 0x0b && id === 0x91) return { args: [activeProfile, 0] };
    if (cls === 0x02 && id === 0xb0) return { args: [0, 0] };
    if (cls === 0x02 && id === 0x96) return { args: [activeProfile, 0] };
    if (cls === 0x02 && id === 0x97) return { args: [activeProfile, 0] };
    if (cls === 0x02 && id === 0xa2) return { args: [activeProfile, 2] };
    if (cls === 0x02 && id === 0xa3) return { args: [activeProfile, 2] };
    if (cls === 0x0f && id === 0x84) {
      if (args[1] === RAZER_LED.all) return { status: RAZER_STATUS.failure };
      return { args: [args[0], args[1], args[0] === 1 ? 0xff : 0x55] };
    }
    if (cls === 0x0f && id === 0x82) {
      // Profile 1: Static red (#ff0000); Profile 2: Static blue (#0000ff)
      return args[0] === 1
        ? { args: [1, args[1], 0x01, 0, 0, 1, 0xff, 0x00, 0x00, 0, 0, 0] }
        : { args: [2, args[1], 0x01, 0, 0, 1, 0x00, 0x00, 0xff, 0, 0, 0] };
    }
    return { status: RAZER_STATUS.unsupported };
  });

  const client = new RazerHidClient(device);
  const s1 = await client.readStatus();
  assert.equal(s1.lightingZones?.[3].color, "#ff0000");
  assert.equal(s1.lightingZones?.[3].brightness, 100);

  activeProfile = 2;
  const s2 = await client.readStatus();
  assert.equal(s2.lightingZones?.[3].color, "#0000ff");
  assert.equal(s2.lightingZones?.[3].brightness, 33);
});
