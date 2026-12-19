import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { HyperXUniversalHidClient } from "./universal-hid.js";
import { HyperXHidClient } from "./hid.ts";
import {
  HYPERX_HASTE_2_S_PID,
  HYPERX_HASTE_2_S_WIRED_PID,
  HYPERX_HASTE_2_WIRELESS_PID,
  HYPERX_HASTE_2_WIRELESS_WIRED_PID,
  HYPERX_HASTE_2_WIRELESS_USAGE,
  HYPERX_HASTE_2_WIRELESS_USAGE_PAGE,
  HYPERX_UNIVERSAL_CMD,
  HYPERX_UNIVERSAL_ONBOARD_SLOT,
  HYPERX_UNIVERSAL_PAYLOAD_SIZE,
  HYPERX_UNIVERSAL_USAGE,
  HYPERX_UNIVERSAL_USAGE_PAGE,
  HYPERX_UNIVERSAL_VENDOR_ID,
  hyperxUniversalDecodeBattery,
  hyperxUniversalDecodeBrightness,
  hyperxUniversalDecodeButtonMappings,
  hyperxUniversalDecodeConnection,
  hyperxUniversalDecodeDeviceInfo,
  hyperxUniversalDecodeDpiTable,
  hyperxUniversalDecodeKeyPage,
  hyperxUniversalDecodeKeyPageCount,
  hyperxUniversalDecodeLighting,
  hyperxUniversalDecodeSensor,
  hyperxUniversalEncodeBrightness,
  hyperxUniversalEncodeDpiTable,
  hyperxUniversalEncodeKeyAssignments,
  hyperxUniversalEncodeLighting,
  hyperxUniversalEncodeSensor,
  hyperxUniversalMatchAck,
} from "@openmouse/protocol/hyperx/universal";

function report63(bytes: number[]): Uint8Array {
  const buf = new Uint8Array(HYPERX_UNIVERSAL_PAYLOAD_SIZE);
  for (let i = 0; i < bytes.length && i < buf.length; i += 1) {
    buf[i] = bytes[i];
  }
  return buf;
}

function ackPayload(echoedReportId: number, echoedSub: number, status = 0): Uint8Array {
  return report63([
    0x01,
    0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c,
    echoedReportId,
    echoedSub,
    status,
  ]);
}

interface SentFrame {
  reportId: number;
  data: Uint8Array;
}

/**
 * Stateful fake HIDDevice modeling a real HyperX Pulsefire Haste 2 S (03F0:0BB8).
 * Enforces the verified Haste 2 S quirk that slot 0 writes to 32 01 / 36 01 do
 * not modify state while slot 1 writes update both slot 0 and slot 1.
 */
function createFakeHaste2S(
  options: {
    awake?: boolean;
    omitWriteAcks?: boolean;
    omitKeyPageReply?: boolean;
    truncateKeyPage?: boolean;
    ignoreBrightnessWrite?: boolean;
    ignoreLightingWrite?: boolean;
    receiverFirmwareBcd?: [number, number];
    mouseFirmwareBcd?: [number, number];
  } = {},
) {
  let awake = options.awake ?? true;
  const omitWriteAcks = options.omitWriteAcks ?? false;
  const omitKeyPageReply = options.omitKeyPageReply ?? false;
  const truncateKeyPage = options.truncateKeyPage ?? false;
  const ignoreBrightnessWrite = options.ignoreBrightnessWrite ?? false;
  let ignoreLightingWrite = options.ignoreLightingWrite ?? false;
  const receiverFirmwareBcd = options.receiverFirmwareBcd ?? [0x01, 0x41];
  const mouseFirmwareBcd = options.mouseFirmwareBcd ?? [0x01, 0x11];
  let dpiTable = report63([
    0x02, // sub
    0x08, // 1000 Hz
    0x0f, // 4 stages enabled
    0x01, // active stage 1 (800 DPI)
    0x07, 0x00, 0xff, 0x00, 0x00, // 400 DPI #ff0000
    0x0f, 0x00, 0x00, 0x00, 0xff, // 800 DPI #0000ff
    0x1f, 0x00, 0xff, 0xff, 0x00, // 1600 DPI #ffff00
    0x3f, 0x00, 0x00, 0xff, 0x00, // 3200 DPI #00ff00
    0x00, 0x00, 0xff, 0x00, 0xff, // disabled stage 5
  ]);
  let sensor = report63([0x02, 0x00, 0x00, 0x00, 0x00, 0x00]); // snap=0, tune=0, tuneEn=0, lod=Low, ms=0
  let brightness = report63([0x02, 0xff]); // 100%
  let lighting = report63([0x03, 0x04, 0x14, 0x00, 0x00, 0xfe]); // ColorCycle, duration 20, spectrum
  let lowBatteryWarning = 0x0a;
  let keyEntries: Uint8Array[] = [];

  const listeners: Array<(event: HIDInputReportEvent) => void> = [];
  const sent: SentFrame[] = [];

  function emit(reportId: number, payload: Uint8Array): void {
    const copy = payload.slice();
    const event = {
      device,
      reportId,
      data: new DataView(copy.buffer),
    } as unknown as HIDInputReportEvent;
    for (const listener of [...listeners]) listener(event);
  }

  const device = {
    vendorId: HYPERX_UNIVERSAL_VENDOR_ID,
    productId: HYPERX_HASTE_2_S_PID,
    productName: "HyperX Pulsefire Haste 2 S",
    opened: false,
    collections: [
      {
        usagePage: HYPERX_UNIVERSAL_USAGE_PAGE,
        usage: HYPERX_UNIVERSAL_USAGE,
        children: [],
        inputReports: [{ reportId: 0x11, items: [{ reportSize: 8, reportCount: 63 }] }],
        outputReports: [{ reportId: 0x10, items: [{ reportSize: 8, reportCount: 63 }] }],
        featureReports: [],
      },
    ],
    async open() {
      device.opened = true;
    },
    async close() {
      device.opened = false;
    },
    addEventListener(type: string, listener: (event: HIDInputReportEvent) => void) {
      if (type === "inputreport") listeners.push(listener);
    },
    removeEventListener(type: string, listener: (event: HIDInputReportEvent) => void) {
      if (type === "inputreport") {
        const idx = listeners.indexOf(listener);
        if (idx !== -1) listeners.splice(idx, 1);
      }
    },
    async sendReport(reportId: number, data: BufferSource) {
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
        : new Uint8Array(data).slice();
      sent.push({ reportId, data: bytes });
      const sub = bytes[0];

      queueMicrotask(() => {
        // 10 01 DeviceInfo (always answered by dongle even when mouse sleeps)
        if (reportId === 0x10 && sub === 0x01) {
          emit(0xff, ackPayload(0x10, 0x01, 0));
          const info = report63([0x01]);
          info[30] = 0x01;
          info[34] = 0xf0;
          info[35] = 0x03; // VID 0x03F0
          info[36] = 0xb8;
          info[37] = 0x0d; // 0x0DB8
          info[38] = 0xb8;
          info[39] = 0x0c; // 0x0CB8
          info[40] = 0xb8;
          info[41] = 0x0b; // 0x0BB8
          info[42] = receiverFirmwareBcd[0];
          info[43] = receiverFirmwareBcd[1];
          info[44] = 0xb8;
          info[45] = 0x0a; // 0x0AB8
          info[46] = mouseFirmwareBcd[0];
          info[47] = mouseFirmwareBcd[1];
          emit(0x11, info);
          return;
        }
        // 52 01 Connection
        if (reportId === 0x52 && sub === 0x01) {
          emit(0xff, ackPayload(0x52, 0x01, 0));
          emit(0x53, report63([0x01, awake ? 0x01 : 0x00]));
          return;
        }
        if (!awake) {
          emit(0xff, ackPayload(reportId, sub, 0));
          return;
        }
        // 50 01 Low-battery alert write
        if (reportId === 0x50 && sub === 0x01) {
          emit(0xff, ackPayload(0x50, 0x01, 0));
          lowBatteryWarning = bytes[1];
          return;
        }
        // 50 02 Battery
        if (reportId === 0x50 && sub === 0x02) {
          emit(0xff, ackPayload(0x51, 0x02, 0));
          emit(0x51, report63([0x02, 0x2f, 0x00, 0x1c, 0x00, 0xe8, 0x0e, 0x01, 0x01, lowBatteryWarning]));
          return;
        }
        // 32 02 DPI read
        if (reportId === 0x32 && sub === 0x02) {
          emit(0xff, ackPayload(0x33, 0x02, 0));
          emit(0x33, dpiTable);
          return;
        }
        // 32 01 DPI write (only slot 1 takes effect on Haste 2 S!)
        if (reportId === 0x32 && sub === 0x01) {
          const slot = bytes[1] | (bytes[2] << 8);
          if (!omitWriteAcks) emit(0xff, ackPayload(0x32, 0x01, 0));
          if (slot === HYPERX_UNIVERSAL_ONBOARD_SLOT) {
            const next = report63([0x02]);
            next.set(bytes.subarray(3, 3 + 28), 1);
            dpiTable = next;
          }
          return;
        }
        // 36 02 Sensor read
        if (reportId === 0x36 && sub === 0x02) {
          emit(0xff, ackPayload(0x37, 0x02, 0));
          emit(0x37, sensor);
          return;
        }
        // 36 01 Sensor write (only slot 1 takes effect on Haste 2 S!)
        if (reportId === 0x36 && sub === 0x01) {
          const slot = bytes[1] | (bytes[2] << 8);
          emit(0xff, ackPayload(0x36, 0x01, 0));
          if (slot === HYPERX_UNIVERSAL_ONBOARD_SLOT) {
            sensor = report63([0x02, bytes[3], bytes[4], bytes[5], bytes[6], bytes[7]]);
          }
          return;
        }
        // 40 02 Brightness read
        if (reportId === 0x40 && sub === 0x02) {
          emit(0xff, ackPayload(0x41, 0x02, 0));
          emit(0x41, brightness);
          return;
        }
        // 40 01 Brightness write
        if (reportId === 0x40 && sub === 0x01) {
          if (!omitWriteAcks) emit(0xff, ackPayload(0x40, 0x01, 0));
          if (!ignoreBrightnessWrite) brightness = report63([0x02, bytes[3]]);
          return;
        }
        // 42 03 Lighting read
        if (reportId === 0x42 && sub === 0x03) {
          emit(0xff, ackPayload(0x43, 0x03, 0));
          emit(0x43, lighting);
          return;
        }
        // 42 02 Lighting preset write
        if (reportId === 0x42 && sub === 0x02) {
          if (!omitWriteAcks) emit(0xff, ackPayload(0x42, 0x02, 0));
          if (!ignoreLightingWrite) {
            const next = report63([0x03]);
            next.set(bytes.subarray(3, 3 + 28), 1);
            lighting = next;
          }
          return;
        }
        // 20 03 Key pages read
        if (reportId === 0x20 && sub === 0x03) {
          emit(0xff, ackPayload(0x21, 0x03, 0));
          const pages = keyEntries.length === 0 ? 0 : Math.ceil(keyEntries.length / 15);
          emit(0x21, report63([0x03, pages, keyEntries.length]));
          return;
        }
        // 20 04 Key page read
        if (reportId === 0x20 && sub === 0x04) {
          emit(0xff, ackPayload(0x21, 0x04, 0));
          if (truncateKeyPage) {
            emit(0x21, new Uint8Array([0x04]));
            return;
          }
          const page = bytes[2];
          const slice = keyEntries.slice(page * 15, (page + 1) * 15);
          const payload = report63([0x04, page, 0x00]);
          slice.forEach((entry, i) => payload.set(entry, 3 + i * 4));
          emit(0x21, payload);
          return;
        }
        // 20 05 Key reset
        if (reportId === 0x20 && sub === 0x05) {
          if (!omitWriteAcks) emit(0xff, ackPayload(0x20, 0x05, 0));
          keyEntries = [];
          return;
        }
        // 20 01 Key header
        if (reportId === 0x20 && sub === 0x01) {
          if (!omitWriteAcks) emit(0xff, ackPayload(0x20, 0x01, 0));
          return;
        }
        // 20 02 Key page write
        if (reportId === 0x20 && sub === 0x02) {
          if (!omitWriteAcks) emit(0xff, ackPayload(0x21, 0x02, 0));
          for (let i = 0; i < 15; i += 1) {
            const off = 3 + i * 4;
            if (bytes[off] === 0) break;
            keyEntries.push(bytes.subarray(off, off + 4).slice());
          }
          if (!omitKeyPageReply) emit(0x21, report63([0x02]));
          return;
        }
      });
    },
  } as unknown as HIDDevice;

  return {
    device,
    sent,
    setAwake: (next: boolean) => {
      awake = next;
    },
    injectRawKeyEntry: (entry: Uint8Array) => {
      keyEntries.push(entry);
    },
    setSensorRaw: (bytes: number[]) => {
      sensor = report63([0x02, ...bytes]);
    },
    setDpiTableRaw: (bytes: number[]) => {
      dpiTable = report63([0x02, ...bytes]);
    },
    getDpiTableRaw: () => dpiTable.slice(),
    setIgnoreLightingWrite: (next: boolean) => {
      ignoreLightingWrite = next;
    },
  };
}

describe("HyperX universal protocol codecs", () => {
  it("decodes captured Haste 2 S device info, connection, and battery replies", () => {
    const infoRaw = report63([0x01]);
    infoRaw[30] = 0x01;
    infoRaw[34] = 0xf0;
    infoRaw[35] = 0x03;
    infoRaw[36] = 0xb8;
    infoRaw[37] = 0x0d;
    infoRaw[38] = 0xb8;
    infoRaw[39] = 0x0c;
    infoRaw[40] = 0xb8;
    infoRaw[41] = 0x0b;
    infoRaw[42] = 0x01;
    infoRaw[43] = 0x41;
    infoRaw[44] = 0xb8;
    infoRaw[45] = 0x0a;
    infoRaw[46] = 0x01;
    infoRaw[47] = 0x11;
    const info = hyperxUniversalDecodeDeviceInfo(0x11, infoRaw);
    assert.deepEqual(info, {
      vendorId: 0x03f0,
      productIds: [0x0db8, 0x0cb8, 0x0bb8, 0x0ab8],
      category: 1,
      firmware: "4.1.0.1",
      secondaryFirmware: "1.1.0.1",
    });

    assert.equal(hyperxUniversalDecodeConnection(0x53, report63([0x01, 0x01])), true);
    assert.equal(hyperxUniversalDecodeConnection(0x53, report63([0x01, 0x00])), false);
    assert.equal(hyperxUniversalDecodeConnection(0x53, new Uint8Array([0x01])), null);

    // Real Haste 2 S battery packet: 51 02 2f 00 1c 00 e8 0e 01 01 0a
    const battery = hyperxUniversalDecodeBattery(
      0x51,
      report63([0x02, 0x2f, 0x00, 0x1c, 0x00, 0xe8, 0x0e, 0x01, 0x01, 0x0a]),
    );
    assert.deepEqual(battery, {
      percent: 47,
      state: "Discharging",
      temperatureC: 28,
      voltageMv: 3816,
      lowBatteryWarning: 10,
    });
  });

  it("round-trips DPI table encoding and decoding while preserving trailing slots", () => {
    const raw = report63([
      0x02, 0x08, 0x0f, 0x02,
      0x07, 0x00, 0xff, 0x00, 0x00,
      0x0f, 0x00, 0x00, 0x00, 0xff,
      0x1f, 0x00, 0xff, 0xff, 0x00,
      0x3f, 0x00, 0x00, 0xff, 0x00,
      0x7f, 0x00, 0xff, 0x00, 0xff,
    ]);
    const decoded = hyperxUniversalDecodeDpiTable(0x33, raw);
    assert.ok(decoded);
    assert.equal(decoded.pollingRateHz, 1000);
    assert.equal(decoded.activeStage, 2);
    assert.deepEqual(decoded.stages, [
      { dpi: 400, color: "#ff0000" },
      { dpi: 800, color: "#0000ff" },
      { dpi: 1600, color: "#ffff00" },
      { dpi: 3200, color: "#00ff00" },
    ]);
    assert.equal(decoded.storedStages[4].dpi, 6400);
    assert.equal(decoded.storedStages[4].color, "#ff00ff");

    const encoded = hyperxUniversalEncodeDpiTable(decoded, HYPERX_UNIVERSAL_ONBOARD_SLOT);
    assert.ok(encoded);
    assert.equal(encoded.reportId, 0x32);
    assert.equal(encoded.data[0], 0x01);
    assert.equal(encoded.data[1], 0x01); // slot 1 LE
    assert.equal(encoded.data[2], 0x00);
    assert.equal(encoded.data[3], 0x08); // 1000 Hz
    assert.equal(encoded.data[4], 0x0f); // 4 stages
    assert.equal(encoded.data[5], 0x02); // active stage 2
  });

  it("round-trips sensor, brightness, lighting, and button assignment codecs", () => {
    const sensor = hyperxUniversalDecodeSensor(0x37, report63([0x02, 0x01, 0xf6, 0x01, 0x02, 0x01]));
    assert.deepEqual(sensor, {
      angleSnapping: true,
      angleTune: -10,
      angleTuneEnable: true,
      liftOffDistance: "High",
      motionSync: true,
    });
    const encodedSensor = hyperxUniversalEncodeSensor(sensor!);
    assert.equal(encodedSensor.reportId, 0x36);
    assert.deepEqual([...encodedSensor.data.subarray(0, 8)], [0x01, 0x01, 0x00, 0x01, 0xf6, 0x01, 0x02, 0x01]);

    assert.equal(hyperxUniversalDecodeBrightness(0x41, report63([0x02, 0x80])), 50);
    const brightPkt = hyperxUniversalEncodeBrightness(50);
    assert.equal(brightPkt.data[3], 0x7f);

    const light = hyperxUniversalDecodeLighting(0x43, report63([0x03, 0x04, 0x14, 0x00, 0x00, 0xfe]));
    assert.ok(light);
    assert.equal(light.mode, "Cycling");
    assert.equal(light.speed, 4);
    const solidPkt = hyperxUniversalEncodeLighting({ mode: "Static", color: "#112233" });
    assert.deepEqual([...solidPkt.data.subarray(0, 11)], [0x02, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x11, 0x22, 0x33]);

    assert.equal(hyperxUniversalDecodeKeyPageCount(0x21, report63([0x03, 0x01, 0x01])), 1);
    const entries = hyperxUniversalDecodeKeyPage(0x21, report63([0x04, 0x00, 0x00, 0x04, 0x20, 0x00, 0x00]));
    assert.deepEqual(entries, [{ type: 0x04, buttonCode: 0x20, a: 0x00, b: 0x00 }]);
    const decodedButtons = hyperxUniversalDecodeButtonMappings(entries!);
    assert.equal(decodedButtons.mappings.DPI, "Disabled");
    assert.deepEqual(decodedButtons.fixedButtons, []);

    const remapPackets = hyperxUniversalEncodeKeyAssignments(entries!);
    assert.equal(remapPackets.length, 2);
    assert.equal(remapPackets[0].reportId, 0x20);
    assert.equal(remapPackets[1].reportId, 0x20);
    assert.deepEqual([...remapPackets[1].data.subarray(0, 7)], [0x02, 0x00, 0x00, 0x04, 0x20, 0x00, 0x00]);
  });

  it("matches ACKs for both request report ID and reply report ID", () => {
    assert.deepEqual(
      hyperxUniversalMatchAck(0xff, ackPayload(0x32, 0x01, 0), HYPERX_UNIVERSAL_CMD.DPI_TABLE),
      { matched: true, status: 0 },
    );
    assert.deepEqual(
      hyperxUniversalMatchAck(0xff, ackPayload(0x33, 0x01, 1), HYPERX_UNIVERSAL_CMD.DPI_TABLE),
      { matched: true, status: 1 },
    );
    assert.deepEqual(
      hyperxUniversalMatchAck(0xff, ackPayload(0x40, 0x01, 0), HYPERX_UNIVERSAL_CMD.DPI_TABLE),
      { matched: false },
    );
  });
});

describe("HyperXUniversalHidClient", () => {
  it("detects Haste 2 S without overlapping legacy HyperXHidClient", () => {
    const { device } = createFakeHaste2S();
    assert.equal(HyperXUniversalHidClient.isSupported(device), true);
    assert.equal(HyperXHidClient.isSupported(device), false);
  });

  it("reads full status from an awake Haste 2 S", async () => {
    const { device } = createFakeHaste2S();
    const client = new HyperXUniversalHidClient(device);
    const status = await client.readStatus();

    assert.equal(status.brand, "HyperX");
    assert.equal(status.name, "HyperX Pulsefire Haste 2 S");
    assert.equal(status.batteryPercent, 47);
    assert.equal(status.batteryVoltageMv, 3816);
    assert.equal(status.batteryState, "Discharging");
    assert.equal(status.dpi, 800);
    assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200]);
    assert.deepEqual(status.dpiStageColors, ["#ff0000", "#0000ff", "#ffff00", "#00ff00"]);
    assert.equal(status.activeDpiStage, 1);
    assert.equal(status.pollingRateHz, 1000);
    assert.equal(status.liftOffDistance, "Low");
    assert.equal(status.angleSnapping, false);
    assert.equal(status.motionSync, false);
    assert.equal(status.lighting?.mode, "Cycling");
    assert.equal(status.lighting?.brightness, 100);
    assert.equal(status.buttonMappings?.DPI, "DPI cycle");
    assert.deepEqual(status.firmware, ["Mouse v1.1.0.1", "Receiver v4.1.0.1"]);
    assert.equal(status.ui?.family, "hyperx-universal");
    assert.equal(status.ui?.settingsReady, true);
    await client.close();
  });

  it("reports receiver-only status when the mouse is asleep", async () => {
    const { device } = createFakeHaste2S({ awake: false });
    const client = new HyperXUniversalHidClient(device);
    const status = await client.readStatus();

    assert.equal(status.ui?.receiverOnly, true);
    assert.equal(status.ui?.settingsReady, false);
    assert.equal(status.batteryPercent, null);
    await client.close();
  });

  it("writes DPI, stages, colors, polling rate, sensor, lighting, and buttons to slot 1 and confirms read-back", async () => {
    const fake = createFakeHaste2S();
    // Pre-populate non-zero angle tune bytes to verify read-modify-write preserves them.
    fake.setSensorRaw([0x00, 0x0f, 0x01, 0x00, 0x00]);
    const client = new HyperXUniversalHidClient(fake.device);

    assert.equal(await client.setDpi(1200), 1200);
    assert.equal(await client.setDpiStageValue(3, 3250), 3250);
    assert.equal(await client.setDpiStageColor(1, "#00AABB"), "#00aabb");
    assert.equal(await client.setDpiStageCount(5), 5);
    assert.equal(await client.setActiveDpiStage(4), 4);
    assert.equal(await client.setPollingRate(500), 500);

    await client.setLiftOffDistance("High");
    await client.setAngleSnapping(true);
    await client.setMotionSync(true);
    assert.equal(await client.setAngleTuning(-10), -10);
    assert.equal(await client.setLowBatteryWarning(15), 15);

    const updatedLight = await client.setLighting({
      zone: "Scroll wheel",
      modes: ["Off", "Static", "Breathing single", "Wave", "Cycling", "Reactive"],
      mode: "Reactive",
      color: "#00ffff",
      color2: null,
      colorModes: ["Static", "Breathing single", "Reactive"],
      dualColorModes: [],
      reactiveModes: ["Breathing single", "Wave", "Cycling", "Reactive"],
      speeds: [1, 2, 3, 4, 5],
      speed: 3,
      brightness: 50,
      brightnessLevels: [0, 25, 50, 75, 100],
      brightnessModes: ["Static", "Breathing single", "Wave", "Cycling", "Reactive"],
    });
    assert.equal(updatedLight.mode, "Reactive");
    assert.equal(updatedLight.color, "#00ffff");
    assert.equal(updatedLight.brightness, 50);

    await client.setButtonMapping("DPI", "Disabled");
    let status = await client.readStatus();
    assert.equal(status.dpiStages?.length, 5);
    assert.equal(status.dpiStages?.[1], 1200);
    assert.equal(status.dpiStages?.[3], 3250);
    assert.equal(status.dpiStageColors?.[1], "#00aabb");
    assert.equal(status.activeDpiStage, 4);
    assert.equal(status.pollingRateHz, 500);
    assert.equal(status.liftOffDistance, "High");
    assert.equal(status.angleSnapping, true);
    assert.equal(status.angleTuning, -10);
    assert.equal(status.motionSync, true);
    assert.equal(status.lowBatteryWarning, 15);
    assert.equal(status.buttonMappings?.DPI, "Disabled");

    // Verify sensor write encoded -10° as 0xf6 with enable=1.
    const lastSensorWrite = [...fake.sent].reverse().find((f) => f.reportId === 0x36 && f.data[0] === 0x01);
    assert.ok(lastSensorWrite);
    assert.equal(lastSensorWrite.data[4], 0xf6);
    assert.equal(lastSensorWrite.data[5], 0x01);

    // Refuse removing the last Left click.
    await assert.rejects(() => client.setButtonMapping("Left", "Disabled"), /Left click/);

    // Reset buttons back to factory defaults.
    await client.resetButtonMappings();
    status = await client.readStatus();
    assert.equal(status.buttonMappings?.DPI, "DPI cycle");

    await client.close();
  });

  it("preserves unknown keyboard/macro button bindings when remapping another button", async () => {
    const fake = createFakeHaste2S();
    // Inject a keyboard binding on Back (type 0x02, button 0x08, key 'A'=0x04)
    fake.injectRawKeyEntry(new Uint8Array([0x02, 0x08, 0x04, 0x00]));
    const client = new HyperXUniversalHidClient(fake.device);

    const status = await client.readStatus();
    assert.deepEqual(status.fixedButtons, ["Back"]);

    await assert.rejects(() => client.setButtonMapping("Back", "Disabled"), /custom vendor\/macro/);
    await client.setButtonMapping("DPI", "Mute");

    const updated = await client.readStatus();
    assert.equal(updated.buttonMappings?.DPI, "Mute");
    assert.deepEqual(updated.fixedButtons, ["Back"]);
    await client.close();
  });

  it("validates DPI, angle tuning, low-battery warning, and polling rate bounds", async () => {
    const { device } = createFakeHaste2S();
    const client = new HyperXUniversalHidClient(device);
    await assert.rejects(() => client.setDpi(25), /50–26000/);
    await assert.rejects(() => client.setDpi(30000), /50–26000/);
    await assert.rejects(() => client.setDpi(825), /50 DPI steps/);
    await assert.rejects(() => client.setPollingRate(4000), /125, 250, 500, 1000 Hz/);
    await assert.rejects(() => client.setAngleTuning(45), /-30° and 30°/);
    await assert.rejects(() => client.setLowBatteryWarning(30), /5–25%/);
    await client.close();
  });

  it("supports Pulsefire Haste 2 Wireless (03F0:0F98) without overlapping legacy HyperXHidClient", async () => {
    const fake = createFakeHaste2S();
    const device = Object.assign(fake.device, {
      productId: HYPERX_HASTE_2_WIRELESS_PID,
      productName: "HyperX Pulsefire Haste 2 Wireless",
      collections: [
        {
          usagePage: HYPERX_HASTE_2_WIRELESS_USAGE_PAGE,
          usage: HYPERX_HASTE_2_WIRELESS_USAGE,
          children: [],
          inputReports: [{ reportId: 0x11, items: [{ reportSize: 8, reportCount: 63 }] }],
          outputReports: [{ reportId: 0x10, items: [{ reportSize: 8, reportCount: 63 }] }],
          featureReports: [],
        },
      ],
    });
    assert.equal(HyperXUniversalHidClient.isSupported(device), true);
    assert.equal(HyperXHidClient.isSupported(device), false);

    const client = new HyperXUniversalHidClient(device);
    const status = await client.readStatus();
    assert.equal(status.name, "HyperX Pulsefire Haste 2 Wireless");
    assert.equal(status.ui?.hideMotionSync, true);
    assert.equal(status.motionSync, null);
    assert.deepEqual(status.lighting?.modes, ["Off", "Static", "Breathing single", "Cycling", "Reactive"]);
    await assert.rejects(() => client.setMotionSync(true), /does not support Motion Sync/);
    await client.close();
  });

  it("supports Pulsefire Haste 2 S wired USB-C (03F0:0AB8) without querying 52 01 or reporting Receiver firmware", async () => {
    const fake = createFakeHaste2S();
    const device = Object.assign(fake.device, { productId: HYPERX_HASTE_2_S_WIRED_PID });
    assert.equal(HyperXUniversalHidClient.isSupported(device), true);
    const client = new HyperXUniversalHidClient(device);
    const status = await client.readStatus();
    assert.equal(status.connectionType, "Wired");
    assert.equal(status.connectionDetail, "USB-C");
    assert.deepEqual(status.firmware, ["Mouse v1.1.0.1"]);
    assert.equal(fake.sent.some((f) => f.reportId === 0x52), false);
    await client.close();
  });

  it("supports Pulsefire Haste 2 Wireless wired USB-C (03F0:0D97) without requiring dongle ACKs", async () => {
    const fake = createFakeHaste2S({
      omitWriteAcks: true,
      receiverFirmwareBcd: [0x00, 0x00],
      mouseFirmwareBcd: [0x14, 0x11],
    });
    const device = Object.assign(fake.device, {
      productId: HYPERX_HASTE_2_WIRELESS_WIRED_PID,
      productName: "HyperX Pulsefire Haste 2 Wireless",
      collections: [
        {
          usagePage: HYPERX_HASTE_2_WIRELESS_USAGE_PAGE,
          usage: HYPERX_HASTE_2_WIRELESS_USAGE,
          children: [],
          inputReports: [{ reportId: 0x11, items: [{ reportSize: 8, reportCount: 63 }] }],
          outputReports: [{ reportId: 0x10, items: [{ reportSize: 8, reportCount: 63 }] }],
          featureReports: [],
        },
      ],
    });
    assert.equal(HyperXUniversalHidClient.isSupported(device), true);
    assert.equal(HyperXHidClient.isSupported(device), false);
    const client = new HyperXUniversalHidClient(device);
    const status = await client.readStatus();
    assert.equal(status.connectionType, "Wired");
    assert.equal(status.connectionDetail, "USB-C");
    assert.deepEqual(status.firmware, ["Mouse v1.1.1.4"]);
    assert.equal(await client.setPollingRate(500), 500);
    await client.close();
  });

  it("preserves sparse physical DPI slots and disabled slot data on read-modify-write", async () => {
    const fake = createFakeHaste2S();
    // enabledMask = 0x05 (slots 0 and 2 enabled, slot 1 disabled), active physical slot = 2
    fake.setDpiTableRaw([
      0x08, // 1000 Hz
      0x05, // slots 0 and 2 enabled
      0x02, // physical slot 2 active (1600 DPI)
      0x07, 0x00, 0xff, 0x00, 0x00, // slot 0: 400 DPI #ff0000 (enabled)
      0x0b, 0x00, 0x11, 0x22, 0x33, // slot 1: 600 DPI #112233 (disabled)
      0x1f, 0x00, 0xff, 0xff, 0x00, // slot 2: 1600 DPI #ffff00 (enabled, active)
      0x3f, 0x00, 0x00, 0xff, 0x00, // slot 3: 3200 DPI #00ff00 (disabled)
      0x7f, 0x00, 0xff, 0x00, 0xff, // slot 4: 6400 DPI #ff00ff (disabled)
    ]);

    const decoded = hyperxUniversalDecodeDpiTable(0x33, fake.getDpiTableRaw());
    assert.ok(decoded);
    assert.equal(decoded.enabledMask, 0x05);
    assert.equal(decoded.activeStage, 1);
    const reencoded = hyperxUniversalEncodeDpiTable(decoded, HYPERX_UNIVERSAL_ONBOARD_SLOT);
    assert.ok(reencoded);
    assert.equal(reencoded.data[4], 0x05);
    assert.equal(reencoded.data[5], 0x02);
    // Disabled slot 1 (600 DPI, #112233) stays at byte offset 6 + 5
    assert.equal(reencoded.data[11], 0x0b);
    assert.equal(reencoded.data[13], 0x11);
    assert.equal(reencoded.data[14], 0x22);
    assert.equal(reencoded.data[15], 0x33);

    const client = new HyperXUniversalHidClient(fake.device);
    assert.equal(await client.setPollingRate(500), 500);
    const afterPoll = fake.getDpiTableRaw();
    assert.equal(afterPoll[2], 0x05);
    assert.equal(afterPoll[3], 0x02);
    assert.equal(afterPoll[9], 0x0b); // slot 1 DPI untouched
    assert.equal(afterPoll[11], 0x11); // slot 1 RGB untouched

    assert.equal(await client.setDpi(2000), 2000);
    const afterDpi = fake.getDpiTableRaw();
    assert.equal(afterDpi[2], 0x05);
    assert.equal(afterDpi[3], 0x02);
    assert.equal(afterDpi[9], 0x0b); // slot 1 still untouched
    assert.equal(afterDpi[14], 0x27); // slot 2 updated to 2000 DPI (code 39 = 0x27)
    await client.close();
  });

  it("rejects removing the only effective Left click when physical Left has a fixed unknown binding", async () => {
    const fake = createFakeHaste2S();
    // Physical Left (0x01) has a vendor keyboard binding; Right (0x02) is mapped to Left click (type 0x01, a=0x01, b=0x01)
    fake.injectRawKeyEntry(new Uint8Array([0x02, 0x01, 0x04, 0x00]));
    fake.injectRawKeyEntry(new Uint8Array([0x01, 0x02, 0x01, 0x01]));
    const client = new HyperXUniversalHidClient(fake.device);

    await assert.rejects(
      () => client.setButtonMapping("Right", "Right click"),
      /Keep Left click/,
    );
    await client.close();
  });

  it("rejects truncated key pages instead of treating the table as defaults", async () => {
    const fake = createFakeHaste2S({ truncateKeyPage: true });
    fake.injectRawKeyEntry(new Uint8Array([0x01, 0x04, 0x08, 0x00]));
    const client = new HyperXUniversalHidClient(fake.device);

    await assert.rejects(
      () => client.setButtonMapping("DPI", "Mute"),
      /Failed to decode HyperX button mapping page 0/,
    );
    await client.close();
  });

  it("throws when an awaitReply write receives only a dongle ACK without a mouse completion reply", async () => {
    const fake = createFakeHaste2S({ omitKeyPageReply: true });
    const client = new HyperXUniversalHidClient(fake.device);

    await assert.rejects(
      () => client.setButtonMapping("DPI", "Mute"),
      /was not confirmed by the mouse/,
    );
    await client.close();
  });

  it("rejects same-mode lighting color/speed mismatches and unapplied brightness writes", async () => {
    // 1. Same-mode color mismatch (Static red -> Static blue ignored by device)
    const fakeColor = createFakeHaste2S();
    const clientColor = new HyperXUniversalHidClient(fakeColor.device);
    await clientColor.setLighting({
      zone: "Scroll wheel",
      modes: ["Off", "Static", "Breathing single", "Wave", "Cycling", "Reactive"],
      mode: "Static",
      color: "#ff0000",
      speed: 4,
      brightness: 100,
    });
    fakeColor.setIgnoreLightingWrite(true);
    await assert.rejects(
      () =>
        clientColor.setLighting({
          zone: "Scroll wheel",
          modes: ["Off", "Static", "Breathing single", "Wave", "Cycling", "Reactive"],
          mode: "Static",
          color: "#0000ff",
          speed: 4,
          brightness: 100,
        }),
      /kept lighting color "#ff0000" instead of "#0000ff"/,
    );
    await clientColor.close();

    // 2. Same-mode speed mismatch (Cycling speed 4 -> Cycling speed 2 ignored by device)
    const fakeIgnored = createFakeHaste2S({ ignoreLightingWrite: true });
    const clientIgnored = new HyperXUniversalHidClient(fakeIgnored.device);
    await assert.rejects(
      () =>
        clientIgnored.setLighting({
          zone: "Scroll wheel",
          modes: ["Off", "Static", "Breathing single", "Wave", "Cycling", "Reactive"],
          mode: "Cycling",
          color: "#ff0000",
          speed: 2,
          brightness: 100,
        }),
      /kept lighting speed 4 instead of 2/,
    );
    await clientIgnored.close();

    // 3. Unapplied brightness write (100% -> 50% ignored by device)
    const fakeBright = createFakeHaste2S({ ignoreBrightnessWrite: true });
    const clientBright = new HyperXUniversalHidClient(fakeBright.device);
    await assert.rejects(
      () =>
        clientBright.setLighting({
          zone: "Scroll wheel",
          modes: ["Off", "Static", "Breathing single", "Wave", "Cycling", "Reactive"],
          mode: "Static",
          color: "#00ff00",
          speed: 4,
          brightness: 50,
        }),
      /kept LED brightness at 100% instead of 50%/,
    );
    // Turning Off does not require a brightness change
    const off = await clientBright.setLighting({
      zone: "Scroll wheel",
      modes: ["Off", "Static", "Breathing single", "Wave", "Cycling", "Reactive"],
      mode: "Off",
      color: "#00ff00",
      speed: 4,
      brightness: 50,
    });
    assert.equal(off.mode, "Off");
    await clientBright.close();
  });
});
