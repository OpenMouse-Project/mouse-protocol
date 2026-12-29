import assert from "node:assert/strict";
import test from "node:test";

import { corsairBragiDecode, corsairBragiEncode } from "../../corsair/bragi.js";
import { CORSAIR_BRAGI_HID_FILTERS } from "../vendors.ts";
import { CorsairBragiHidClient } from "./bragi-hid.ts";

const WIRED = 0x1b4c;
const RECEIVER = 0x1bdc;
const NIGHTSWORD = 0x1b5c;

const hex = (bytes: Uint8Array) => [...bytes.subarray(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join(" ");

function collection(usagePage: number, output: boolean): HIDCollectionInfo {
  const report = [{ reportId: 0, items: [] }];
  return { usagePage, usage: 1, children: [], inputReports: report, outputReports: output ? report : [], featureReports: [] } as unknown as HIDCollectionInfo;
}

/**
 * The mouse's properties as ckb-next / OpenRGB / OpenLinkHub read them: an
 * IRONCLAW RGB WIRELESS at 1391 DPI (the capture's first slider value), 1000
 * Hz, hardware mode, 88.0 % and discharging, firmware 3.11.42.
 */
const MOUSE: Record<number, number> = {
  0x01: 4,
  0x02: 1000,
  0x4f: 1,
  0x03: 1,
  0x0f: 880,
  0x10: 2,
  0x12: WIRED,
  0x13: 0x002a0b03,
  0x21: 1391,
  0x22: 1391,
};

interface FakeOptions {
  productId?: number;
  /** Receiver property 0x36. */
  slots?: number;
  /** Properties the mouse never answers. */
  silent?: number[];
  collections?: HIDCollectionInfo[];
  /** The mouse's property values; defaults to the IRONCLAW's. */
  properties?: Record<number, number>;
  /** Input report size in bytes; defaults to the IRONCLAW's 64. */
  reportSize?: number;
  deliveredSize?: number;
  /** Non-zero status returned for a SET on the given property. */
  setStatus?: Record<number, number>;
  /** Properties where SET acks ok without updating the stored value (simulates a read-back mismatch). */
  ignoreWrites?: number[];
  /** Answers the first SET of this property and value with status 5 and leaves the state alone. */
  failNextSet?: { property: number; value: number };
  /** Number of resource closes (0x05) answered with status 5 before closes work again; the handle stays open. */
  failCloseCount?: number;
  /** Optional onboard filesystem resources answered over handles (0x0d/0x09/0x08/0x05). */
  resources?: Record<number, Uint8Array>;
  /** Apply SET mode=2 to state, then drop its ack so reloadHardwareMode times out. */
  dropSoftwareModeAck?: boolean;
  /** Refuse every SET but the mode itself with status 3 while in hardware mode, as the wired IRONCLAW does. */
  hardwareModeRefusesSets?: boolean;
  /** Answers a resource's first write packet with status 5; `attempt` counts that resource's writes from 1. */
  refuseWrite?: (resourceId: number, attempt: number) => boolean;
  /** Optional noise input reports injected right before every real reply (simulates multiplexed mouse/keyboard interfaces). */
  noiseReports?: Array<{ reportId: number; data: Uint8Array }>;
  /** Leave the live DPI alone on the return to hardware mode. */
  keepsLiveDpi?: boolean;
}

/**
 * Answers each GET/SET/handle request with an input report the way the device does:
 * byte 0 is the slot, byte 1 echoes the command, byte 2 is the status (5 = unsupported
 * for anything unknown), bytes 3+ the value or resource payload.
 */
function fakeDevice(options: FakeOptions = {}) {
  const productId = options.productId ?? WIRED;
  const sent: Uint8Array[] = [];
  const state: Record<number, number> = { ...(options.properties ?? MOUSE) };
  const resources: Record<number, Uint8Array> = {};
  for (const [k, v] of Object.entries(options.resources ?? {})) resources[Number(k)] = new Uint8Array(v);
  const openHandles = new Map<number, { resId: number; data: Uint8Array; offset: number; writeBuf?: Uint8Array; writeTotal?: number; writeOff?: number }>();
  const listeners = new Set<(event: HIDInputReportEvent) => void>();
  const writeAttempts: Record<number, number> = {};
  const device = {
    vendorId: 0x1b1c,
    productId,
    productName: "CORSAIR",
    opened: false,
    collections: options.collections ?? [collection(0xff42, true)],
    open: async () => { device.opened = true; },
    close: async () => { device.opened = false; },
    addEventListener: (_type: string, listener: (event: HIDInputReportEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: HIDInputReportEvent) => void) => listeners.delete(listener),
    sendReport: async (_reportId: number, data: ArrayBuffer) => {
      const request = new Uint8Array(data.slice(0));
      sent.push(request);
      const slot = request[0]! & 0x07;
      const command = request[1]!;
      const property = request[2]!;
      const reportSize = options.reportSize ?? 64;
      const reply = new Uint8Array(reportSize);
      if (command === 0x0d && options.hardwareModeRefusesSets && state[0x03] === 1) {
        reply.set([slot, command, 0x03]);
      } else if (command === 0x0d) {
        const resId = request[3]! | (request[4]! << 8);
        const res = resources[resId];
        if (res) {
          openHandles.set(request[2]!, { resId, data: res, offset: 0 });
          reply.set([slot, command, 0x00]);
        } else {
          reply.set([slot, command, 0x05]);
        }
      } else if (command === 0x09) {
        const entry = openHandles.get(request[2]!);
        if (entry) {
          const len = entry.data.length;
          reply.set([slot, command, 0x00, 0x00, 0x00, len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, (len >>> 24) & 0xff]);
        } else {
          reply.set([slot, command, 0x05]);
        }
      } else if (command === 0x06) {
        const entry = openHandles.get(request[2]!);
        const attempt = entry ? (writeAttempts[entry.resId] = (writeAttempts[entry.resId] ?? 0) + 1) : 0;
        if (entry && !options.refuseWrite?.(entry.resId, attempt)) {
          const total = (request[3]! | (request[4]! << 8) | (request[5]! << 16) | (request[6]! << 24)) >>> 0;
          const buf = new Uint8Array(total);
          const chunk = request.subarray(7, Math.min(reportSize, 7 + total));
          buf.set(chunk, 0);
          entry.writeBuf = buf;
          entry.writeTotal = total;
          entry.writeOff = chunk.length;
          if (entry.writeOff >= total) resources[entry.resId] = buf;
          reply.set([slot, command, 0x00]);
        } else {
          reply.set([slot, command, 0x05]);
        }
      } else if (command === 0x07) {
        const entry = openHandles.get(request[2]!);
        if (entry && entry.writeBuf && entry.writeOff !== undefined && entry.writeTotal !== undefined) {
          const remaining = entry.writeTotal - entry.writeOff;
          const chunk = request.subarray(3, 3 + Math.min(reportSize - 3, remaining));
          entry.writeBuf.set(chunk, entry.writeOff);
          entry.writeOff += chunk.length;
          if (entry.writeOff >= entry.writeTotal) resources[entry.resId] = entry.writeBuf;
          reply.set([slot, command, 0x00]);
        } else {
          reply.set([slot, command, 0x05]);
        }
      } else if (command === 0x08) {
        const entry = openHandles.get(request[2]!);
        if (entry) {
          const chunk = entry.data.subarray(entry.offset, entry.offset + (reportSize - 3));
          entry.offset += chunk.length;
          reply.set([slot, command, 0x00]);
          reply.set(chunk, 3);
        } else {
          reply.set([slot, command, 0x05]);
        }
      } else if (command === 0x05) {
        if ((options.failCloseCount ?? 0) > 0) {
          options.failCloseCount = (options.failCloseCount ?? 0) - 1;
          reply.set([slot, command, 0x05]);
        } else {
          openHandles.delete(request[3]!);
          reply.set([slot, command, 0x00]);
        }
      } else if (command === 0x01) {
        if (options.silent?.includes(property)) return;
        const val = request[4]! | (request[5]! << 8);
        const failOnce = options.failNextSet?.property === property && options.failNextSet.value === val;
        if (failOnce) options.failNextSet = undefined;
        const refused = options.hardwareModeRefusesSets && property !== 0x03 && state[0x03] === 1;
        const status = failOnce ? 0x05 : refused ? 0x03 : options.setStatus?.[property] ?? 0x00;
        if (status === 0x00 && !options.ignoreWrites?.includes(property)) {
          state[property] = val;
        }
        // The IRONCLAW reloads its active stage's DPI when it returns to hardware mode.
        const table = resources[0x6d6b];
        if (status === 0x00 && property === 0x03 && val === 1 && table && !options.keepsLiveDpi) {
          const active = corsairBragiDecode.profileSettings(table)?.stages.find((entry) => entry.slot === state[0x4f]);
          if (active) Object.assign(state, { 0x21: active.x, 0x22: active.y });
        }
        if (options.dropSoftwareModeAck && property === 0x03 && val === 2) return;
        reply.set([slot, command, status]);
      } else {
        if (options.silent?.includes(property)) return;
        const value = slot === 0 && productId === RECEIVER
          ? (property === 0x36 ? options.slots : undefined)
          : state[property];
        reply.set(value === undefined
          ? [slot, command, 0x05]
          : [slot, command, 0x00, value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff]);
      }
      setTimeout(() => {
        for (const noise of options.noiseReports ?? []) {
          listeners.forEach((listener) => listener({ reportId: noise.reportId, data: new DataView(noise.data.buffer, noise.data.byteOffset, noise.data.byteLength) } as HIDInputReportEvent));
        }
        listeners.forEach((listener) => listener({ reportId: 0, data: new DataView(reply.buffer, 0, Math.min(reply.length, options.deliveredSize ?? reply.length)) } as HIDInputReportEvent));
      }, 1);
    },
  };
  return { device: device as unknown as HIDDevice, sent, state, resources };
}

test("claims the 0xFF42 command interface of the IRONCLAW and its receivers only", () => {
  assert.equal(CorsairBragiHidClient.isSupported(fakeDevice().device), true);
  assert.equal(CorsairBragiHidClient.isSupported(fakeDevice({ productId: RECEIVER }).device), true);
  // Interface 2 is 0xFF42 too, but input-only.
  assert.equal(CorsairBragiHidClient.isSupported(fakeDevice({ collections: [collection(0xff42, false)] }).device), false);
  assert.equal(CorsairBragiHidClient.isSupported(fakeDevice({ productId: NIGHTSWORD }).device), false);
  assert.equal(CorsairBragiHidClient.isSupported(fakeDevice({ collections: [collection(0xffc2, true)] }).device), false);
});

test("reads the wired mouse on slot 0 and writes only the mode toggle", async () => {
  const { device, sent } = fakeDevice();
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.deepEqual(sent.filter((request) => request[1] === 0x01).map(hex), ["08 01 03 00", "08 01 03 00"], "only the mode toggle");
  assert.equal(status.name, "IRONCLAW RGB WIRELESS");
  assert.equal(status.dpi, 1391);
  assert.equal(status.dpiY, 1391);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.batteryPercent, 88);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.deviceMode, "Onboard");
  assert.equal(status.connectionType, "Wired");
  assert.deepEqual(status.firmware, ["Firmware 3.11.42", "Mode: hardware (onboard settings)", "Product id 0x1b4c", "Lighting brightness 100 %", "Active DPI stage 2"]);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.lighting?.brightness, 100);
  assert.equal(status.ui?.valuesVerified, true);
  assert.deepEqual(new CorsairBragiHidClient(device).getDpiOptions(), []);
});

test("through the receiver, reads the mouse in slot 1 like iCUE addresses it", async () => {
  const { device, sent } = fakeDevice({ productId: RECEIVER, slots: 0b10 });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal(hex(sent[0]!), "08 02 36 00");
  assert.ok(sent.slice(1).every((request) => request[0] === 0x09 && request[1] === 0x02));
  assert.equal(status.name, "IRONCLAW RGB WIRELESS");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "SLIPSTREAM WIRELESS USB Receiver");
  assert.equal(status.dpi, 1391);
  assert.ok(status.firmware.includes("Product id 0x1b4c in receiver slot 1"));
});

test("a receiver that refuses the slot read falls back to slot 1", async () => {
  const { device, sent } = fakeDevice({ productId: RECEIVER });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal(hex(sent[1]!), "09 02 12 00");
  assert.equal(status.dpi, 1391);
});

test("a receiver with nothing connected reports itself and reads no further", async () => {
  const { device, sent } = fakeDevice({ productId: RECEIVER, slots: 0 });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.deepEqual(sent.map(hex), ["08 02 36 00"]);
  assert.equal(status.name, "SLIPSTREAM WIRELESS USB Receiver");
  assert.equal(status.ui?.settingsReady, false);
  assert.match(status.ui?.statusNote ?? "", /no mouse is connected/);
});

test("a mouse that does not answer the DPI read still identifies", async () => {
  const { device, sent } = fakeDevice({ silent: [0x21] });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal(sent.some((request) => request[2] === 0x22), false);
  assert.equal(status.name, "IRONCLAW RGB WIRELESS");
  assert.equal(status.dpi, 0);
  assert.equal(status.ui?.valuesVerified, false);
  assert.match(status.ui?.statusNote ?? "", /did not answer the DPI read/);
});

const SCIMITAR = 0x1be3;

/** What the real SCIMITAR RGB ELITE answered over hidraw with iCUE closed: hardware mode, 1000 Hz, 800 DPI, stage 0, Low LOD. */
const SCIMITAR_PROPERTIES: Record<number, number> = {
  0x01: 4,
  0x02: 1000,
  0x03: 1,
  0x06: 2,
  0x07: 0,
  0x12: SCIMITAR,
  0x13: 0x00150201,
  0x21: 800,
  0x22: 800,
  0x4f: 0,
};

const hexBytes = (s: string) => new Uint8Array(s.trim().split(/\s+/).map((b) => Number.parseInt(b, 16)));

/** Real onboard profile resources captured from SCIMITAR RGB ELITE fw 1.2.21. */
const SCIMITAR_RESOURCES: Record<number, Uint8Array> = {
  0x0001: new Uint8Array(15),
  0x000f: hexBytes("13 00 03 00 07 00 08 00 09 00"),
  0x0007: hexBytes(
    "1e f1 7e 01 00 00 70 6d 9a 6d 61 6d 99 6d 71 6d 00 00 00 00 00 00 00 00 00 00 00 00 00 00 16 00 "
    + "53 63 69 6d 69 74 61 72 20 52 47 42 20 45 4c 49 54 45 20 48 57 31 00 00 00 00 00 00 00 00 00",
  ),
  0x6d9a: hexBytes(
    "3d d4 16 00 07 00 00 00 00 00 08 00 00 00 00 00 "
    + "49 00 00 00 ff 00 23 00 20 03 00 00 24 00 20 03 "
    + "00 00 2f 00 00 00 ff 00 25 00 4c 04 00 00 26 00 "
    + "4c 04 00 00 30 00 1c 1c 1c 00 27 00 b8 0b 00 00 "
    + "28 00 b8 0b 00 00 31 00 00 ff 00 00 29 00 70 17 "
    + "00 00 2a 00 70 17 00 00 32 00 80 00 80 00 2b 00 "
    + "28 23 00 00 2c 00 28 23 00 00 33 00 ff bf 00 00 "
    + "2d 00 90 01 00 00 2e 00 90 01 00 00 34 00 00 ff "
    + "ff 00 1f 00 1f 00 00 80",
  ),
  0x6d99: hexBytes("69 6c 01 00 08 00 72 6d"),
  0x6d72: hexBytes("7e 20 01 00 00 00 01 3d ff ff ff 04 02 00 01 03"),
};

const scimitar = (options: FakeOptions = {}) => fakeDevice({ productId: SCIMITAR, properties: SCIMITAR_PROPERTIES, reportSize: 128, ...options });

test("claims the SCIMITAR RGB ELITE's command interface", () => {
  assert.equal(CorsairBragiHidClient.isSupported(scimitar().device), true);
  assert.equal(CorsairBragiHidClient.isSupported(scimitar({ collections: [collection(0xff42, false)] }).device), false);
});

test("reads the wired SCIMITAR RGB ELITE with 128-byte GETs and exposes verified controls", async () => {
  const { device, sent } = scimitar();
  const client = new CorsairBragiHidClient(device);
  const status = await client.readStatus();
  assert.ok(sent.every((request) => request.length === 128), "every request is a 128-byte report");
  assert.equal(sent.some((request) => request[1] === 0x01), false, "no SETs are sent during readStatus");
  assert.deepEqual(sent.slice(0, 12).map(hex), [
    "08 02 12 00", "08 02 13 00", "08 02 03 00", "08 02 01 00", "08 02 0f 00", "08 02 10 00", "08 02 21 00", "08 02 22 00",
    "08 02 02 00", "08 02 07 00", "08 02 4f 00", "08 02 06 00",
  ]);
  assert.equal(status.name, "SCIMITAR RGB ELITE");
  assert.equal(status.dpi, 800);
  assert.equal(status.dpiY, 800);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.liftOffDistance, "Low");
  assert.deepEqual(status.supportedLiftOffDistances, ["Low", "Medium", "High"]);
  assert.equal(status.batteryPercent, null);
  assert.equal(status.deviceMode, "Onboard");
  assert.equal(status.connectionType, "Wired");
  assert.deepEqual(status.firmware, [
    "Firmware 1.2.21",
    "Mode: hardware (onboard settings)",
    "Product id 0x1be3",
    "Lighting brightness 100 %",
    "Active DPI stage 1",
  ]);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.valuesVerified, true);
  assert.equal(status.ui?.pollingReadOnly, true);
  assert.equal(status.ui?.showAdvancedSection, true);
  assert.equal(status.ui?.hideAdvancedLighting, true);
  assert.equal("setPollingRate" in client, false, "polling-rate writes re-enumerate USB and stay read-only");
  assert.deepEqual(status.lighting, {
    zone: "Mouse",
    modes: ["Off", "Static"],
    mode: "Static",
    color: null,
    color2: null,
    colorModes: [],
    dualColorModes: [],
    reactiveModes: [],
    speeds: [],
    speed: null,
    brightness: 100,
    brightnessLevels: [0, 33, 66, 100],
  });
  const dpiOptions = client.getDpiOptions();
  assert.equal(dpiOptions[0], 100);
  assert.equal(dpiOptions.at(-1), 18_000);
  assert.equal(dpiOptions[1]! - dpiOptions[0]!, 50);
});

test("SCIMITAR reads onboard DPI stages and switches active stage + live DPI", async () => {
  const { device, state } = scimitar({
    properties: { ...SCIMITAR_PROPERTIES, 0x21: 1100, 0x22: 1100, 0x4f: 1 },
    resources: SCIMITAR_RESOURCES,
  });
  const client = new CorsairBragiHidClient(device);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [800, 1100, 3000, 6000, 9000]);
  assert.deepEqual(status.dpiStagesY, [800, 1100, 3000, 6000, 9000]);
  assert.deepEqual(status.dpiStageColors, ["#ff0000", "#1c1c1c", "#00ff00", "#800080", "#00bfff"]);
  assert.equal(status.activeDpiStage, 1);
  assert.deepEqual(status.ui?.dpiStageEditor, {
    maxStages: 5,
    countEditable: false,
    minDpi: 100,
    maxDpi: 18_000,
    stepDpi: 50,
  });
  assert.ok(status.firmware.includes("Onboard profile: Scimitar RGB ELITE HW1"));
  assert.ok(status.firmware.includes("Sniper 400 #ffff00"));

  assert.equal(await client.setActiveDpiStage(3), 3);
  assert.equal(state[0x4f], 3);
  assert.equal(state[0x21], 6000);
  assert.equal(state[0x22], 6000);
  await assert.rejects(client.setActiveDpiStage(5), /does not have a DPI stage 6/);
});

test("SCIMITAR reads and writes hardware RGB zones, independent Side keypad colour, Spectrum speed, and per-zone Off", async () => {
  const { device, state, resources } = scimitar({ resources: SCIMITAR_RESOURCES });
  const client = new CorsairBragiHidClient(device);
  const initial = await client.readStatus();
  assert.equal(initial.lightingZones?.length, 5);
  assert.deepEqual(initial.lightingZones?.map((z) => z.zone), ["All zones", "Logo", "Scroll wheel", "Front", "Side"]);
  assert.equal(initial.lighting?.mode, "Static");
  assert.equal(initial.lighting?.color, "#ffffff");
  assert.equal(initial.lightingZones![4]!.mode, "Static");
  assert.equal(initial.lightingZones![4]!.color, "#ff0000");

  // Shared-layer per-zone entries (Logo, Scroll wheel, Front) only expose Off / active-effect toggles
  // so editing one zone never silently overwrites sibling zones' colour or effect.
  assert.deepEqual(initial.lightingZones![1]!.modes, ["Off", "Static"]);
  assert.deepEqual(initial.lightingZones![1]!.colorModes, []);
  assert.deepEqual(initial.lightingZones![1]!.speeds, []);
  assert.equal(initial.lightingZones![1]!.speed, null);
  assert.deepEqual(initial.lightingZones![4]!.modes, ["Off", "Static"]);
  assert.deepEqual(initial.lightingZones![4]!.colorModes, ["Static"]);

  // Set All zones to Static Blue (#0000ff → BGR ff 00 00): updates 0x6d72, strips 0x0049 from 0x6d9a so
  // firmware never forces LED 3 back to red, paints LED 3 Blue in direct framebuffer 0x0001, and returns to HW mode.
  await client.setLighting({ ...initial.lightingZones![0]!, mode: "Static", color: "#0000ff" });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 04 00 01 02 03"));
  assert.equal(resources[0x6d9a]!.length, 130, "0x0049 must stay removed so firmware does not force LED 3 red");
  assert.equal(resources[0x0001]![3], 0x00);
  assert.equal(resources[0x0001]![8], 0x00);
  assert.equal(resources[0x0001]![13], 0xff);
  assert.equal(state[0x03], 1);
  assert.equal((await client.readStatus()).lightingZones![4]!.color, "#0000ff");

  // Attempting a colour/effect edit on a single zone in a shared layer leaves sibling zones untouched.
  const afterBlue = await client.readStatus();
  await client.setLighting({ ...afterBlue.lightingZones![1]!, mode: "Static", color: "#ff0000" });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 04 00 01 02 03"));

  // Set Side keypad (zone 4) independently to Magenta (#ff00ff) without disturbing Blue on 0x6d72!
  await client.setLighting({ ...afterBlue.lightingZones![4]!, mode: "Static", color: "#ff00ff" });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 04 00 01 02 03"));
  assert.equal(resources[0x6d9a]!.length, 130);
  assert.equal(resources[0x0001]![3], 0xff);
  assert.equal(resources[0x0001]![8], 0x00);
  assert.equal(resources[0x0001]![13], 0xff);
  const afterMagentaSide = await client.readStatus();
  assert.equal(afterMagentaSide.lightingZones![1]!.color, "#0000ff");
  assert.equal(afterMagentaSide.lightingZones![4]!.color, "#ff00ff");

  // Turn Side keypad Off: paints LED 3 black in 0x0001
  await client.setLighting({ ...afterMagentaSide.lightingZones![4]!, mode: "Off" });
  assert.equal(resources[0x6d9a]!.length, 130);
  assert.equal(resources[0x0001]![3], 0x00);
  assert.equal(resources[0x0001]![13], 0x00);
  assert.equal((await client.readStatus()).lightingZones![4]!.mode, "Off");

  // Switch All zones to Spectrum at speed 3 (Fast)
  await client.setLighting({ ...initial.lightingZones![0]!, mode: "Spectrum", speed: 3 });
  assert.deepEqual(resources[0x6d72], hexBytes("02 a4 03 04 00 00 00 04 00 01 02 03"));

  // Turn off just Logo (hardwareZoneId 1 → LED 0), leaving Scroll (1), Front (2), Side (3) in layer
  const afterSpectrum = await client.readStatus();
  await client.setLighting({ ...afterSpectrum.lightingZones![1]!, mode: "Off" });
  assert.deepEqual(resources[0x6d72], hexBytes("02 a4 03 04 00 00 00 03 01 02 03"));
  const afterLogoOff = await client.readStatus();
  assert.equal(afterLogoOff.lightingZones![1]!.mode, "Off");
  assert.deepEqual(afterLogoOff.lightingZones![1]!.modes, ["Off", "Spectrum"]);
  assert.equal(afterLogoOff.lightingZones![2]!.mode, "Spectrum");
  assert.equal(afterLogoOff.lightingZones![0]!.speed, 3);
  assert.equal(afterLogoOff.lightingZones![2]!.speed, null);
});

test("SCIMITAR preserves zone membership and Side colour when raising brightness from 0 %", async () => {
  const { device, state, resources } = scimitar({ resources: SCIMITAR_RESOURCES });
  const client = new CorsairBragiHidClient(device);
  const initial = await client.readStatus();
  await client.setLighting({ ...initial.lightingZones![4]!, mode: "Static", color: "#ff00ff" });
  await client.setLighting({ ...initial.lightingZones![0]!, mode: "Off" });
  assert.equal(state[0x02], 0);

  // At 0 % brightness, per-zone entries report mode: "Off" even though they are still enabled.
  const atZero = await client.readStatus();
  assert.equal(atZero.lightingZones![1]!.mode, "Off");
  assert.equal(atZero.lightingZones![4]!.mode, "Off");

  // Raising brightness from the Logo tab must not remove Logo from 0x6d72.
  const layerBefore = new Uint8Array(resources[0x6d72]!);
  await client.setLighting({ ...atZero.lightingZones![1]!, brightness: 66 });
  assert.equal(state[0x02], 660);
  assert.deepEqual(resources[0x6d72], layerBefore);
  const afterLogoBrightness = await client.readStatus();
  assert.equal(afterLogoBrightness.lightingZones![1]!.mode, "Static");
  assert.equal(afterLogoBrightness.lightingZones![4]!.color, "#ff00ff");

  // Raising brightness from the Side tab at 0 % must preserve the Side colour.
  await client.setLighting({ ...afterLogoBrightness.lightingZones![0]!, mode: "Off" });
  const atZeroAgain = await client.readStatus();
  await client.setLighting({ ...atZeroAgain.lightingZones![4]!, brightness: 100 });
  assert.equal(state[0x02], 1000);
  const afterSideBrightness = await client.readStatus();
  assert.equal(afterSideBrightness.lightingZones![4]!.mode, "Static");
  assert.equal(afterSideBrightness.lightingZones![4]!.color, "#ff00ff");
});

test("SCIMITAR restores hardware mode if software-mode SET ack is lost and propagates 0x0001 open failure", async () => {
  // 1. Software-mode SET reaches the mouse (state[0x03]=2) but its ack times out: finally restores hardware mode (1).
  const dropped = scimitar({ resources: SCIMITAR_RESOURCES, dropSoftwareModeAck: true });
  const droppedClient = new CorsairBragiHidClient(dropped.device);
  const droppedInit = await droppedClient.readStatus();
  await assert.rejects(
    droppedClient.setLighting({ ...droppedInit.lightingZones![0]!, mode: "Static", color: "#00ff00" }),
    /did not acknowledge/,
  );
  assert.equal(dropped.state[0x03], 1, "finally block must restore hardware mode after lost software-mode ack");

  // 2. Direct framebuffer 0x0001 open failure propagates, restores 0x0049 backup, and does not cache the unapplied Side colour.
  const noDirectResources = { ...SCIMITAR_RESOURCES };
  delete noDirectResources[0x0001];
  const noDirect = scimitar({ resources: noDirectResources });
  const noDirectClient = new CorsairBragiHidClient(noDirect.device);
  const noDirectInit = await noDirectClient.readStatus();
  assert.equal(noDirectInit.lightingZones![4]!.color, "#ff0000");
  await assert.rejects(
    noDirectClient.setLighting({ ...noDirectInit.lightingZones![4]!, mode: "Static", color: "#00ff00" }),
    /not supported/,
  );
  assert.equal(noDirect.state[0x03], 1);
  assert.equal(noDirect.resources[0x6d9a]!.length, 136, "0x0049 backup restored when Side paint fails");
  assert.equal((await noDirectClient.readStatus()).lightingZones![4]!.color, "#ff0000");

  // 3. Brightness-only change on All zones does not strip 0x0049 or alter Side.
  const brightOnly = scimitar({ resources: SCIMITAR_RESOURCES });
  const brightClient = new CorsairBragiHidClient(brightOnly.device);
  const brightInit = await brightClient.readStatus();
  await brightClient.setLighting({ ...brightInit.lightingZones![0]!, brightness: 33 });
  assert.equal(brightOnly.state[0x02], 330);
  assert.equal(brightOnly.resources[0x6d9a]!.length, 136, "brightness-only edit leaves 0x6d9a untouched");
  assert.equal((await brightClient.readStatus()).lightingZones![4]!.color, "#ff0000");

  // 4. Unreadable active profile header refuses falling back to an inactive profile.
  const brokenHeaderResources = { ...SCIMITAR_RESOURCES };
  delete brokenHeaderResources[0x0007];
  const brokenHeader = scimitar({ resources: brokenHeaderResources });
  const brokenStatus = await new CorsairBragiHidClient(brokenHeader.device).readStatus();
  assert.equal(brokenStatus.lightingZones, undefined);

  // 5. Fresh client checks live mode (0x03) before sending a write and blocks when in software mode.
  const swFresh = scimitar({ properties: { ...SCIMITAR_PROPERTIES, 0x03: 2 } });
  await assert.rejects(new CorsairBragiHidClient(swFresh.device).setDpi(1600), /software mode/);

  // 6. If writeResource fails on a lighting layer write, 0x0049 backup is restored.
  const writeFailResources = { ...SCIMITAR_RESOURCES };
  const writeFail = scimitar({ resources: writeFailResources });
  const writeFailClient = new CorsairBragiHidClient(writeFail.device);
  const wfInit = await writeFailClient.readStatus();
  // Remove 0x6d72 right before setLighting so openHandle(0x6d72) fails after 0x0049 was stripped.
  delete writeFail.resources[0x6d72];
  await assert.rejects(
    writeFailClient.setLighting({ ...wfInit.lightingZones![0]!, mode: "Static", color: "#00ff00" }),
    /not supported/,
  );
  assert.equal(writeFail.resources[0x6d9a]!.length, 136, "0x0049 backup restored when layer writeResource throws");
});

test("SCIMITAR handles multi-layer onboard profiles: dedicated zone Off/On, shared layer owner effect, and All zones updates", async () => {
  const multiResources: Record<number, Uint8Array> = {
    ...SCIMITAR_RESOURCES,
    // 2 layers: 0x6d72 dedicated to Logo (0) Static Red, 0x6d76 shared by Scroll (1) + Front (2) Spectrum speed 2
    0x6d99: hexBytes("69 6c 02 00 08 00 72 6d 08 00 76 6d"),
    0x6d72: hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"),
    0x6d76: hexBytes("02 a4 02 04 00 00 00 02 01 02"),
  };
  const { device, resources } = scimitar({ resources: multiResources });
  const client = new CorsairBragiHidClient(device);

  const initial = await client.readStatus();
  // Logo has a dedicated layer -> full controls; Scroll/Front share 0x6d76 Spectrum -> report Spectrum (not Logo's Static!)
  assert.deepEqual(initial.lightingZones![1]!.modes, ["Off", "Static", "Spectrum"]);
  assert.equal(initial.lightingZones![1]!.mode, "Static");
  assert.equal(initial.lightingZones![1]!.color, "#ff0000");
  assert.deepEqual(initial.lightingZones![2]!.modes, ["Off", "Spectrum"]);
  assert.equal(initial.lightingZones![2]!.mode, "Spectrum");
  assert.deepEqual(initial.lightingZones![3]!.modes, ["Off", "Spectrum"]);
  assert.equal(initial.lightingZones![3]!.mode, "Spectrum");

  // Turn dedicated Logo Off -> keeps dedicated association & controls across readStatus, then turning back On restores 0x6d72
  await client.setLighting({ ...initial.lightingZones![1]!, mode: "Off" });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 00"));
  const afterLogoOff = await client.readStatus();
  assert.equal(afterLogoOff.lightingZones![1]!.mode, "Off");
  assert.deepEqual(afterLogoOff.lightingZones![1]!.modes, ["Off", "Static", "Spectrum"]);
  assert.equal(afterLogoOff.lightingZones![1]!.color, "#ff0000");

  await client.setLighting({ ...afterLogoOff.lightingZones![1]!, mode: "Static", color: "#00ff00" });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 ff 00 01 00"));
  assert.deepEqual(resources[0x6d76], hexBytes("02 a4 02 04 00 00 00 02 01 02"), "shared layer untouched by dedicated Logo edit");

  // Brightness-only change on All zones in a mixed profile preserves both Static and Spectrum layers!
  const beforeBright = await client.readStatus();
  await client.setLighting({ ...beforeBright.lightingZones![0]!, brightness: 33 });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 ff 00 01 00"));
  assert.deepEqual(resources[0x6d76], hexBytes("02 a4 02 04 00 00 00 02 01 02"), "brightness-only edit preserves Spectrum layer");

  // All zones edit updates EVERY onboard layer (both 0x6d72 and 0x6d76) consistently
  const beforeAll = await client.readStatus();
  await client.setLighting({ ...beforeAll.lightingZones![0]!, mode: "Static", color: "#0000ff" });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 01 00"));
  assert.deepEqual(resources[0x6d76], hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 02 01 02"));
});

test("SCIMITAR fresh clients remember a disabled dedicated layer's zone and reject unknown ownership", async () => {
  const multiResources: Record<number, Uint8Array> = {
    ...SCIMITAR_RESOURCES,
    0x6d99: hexBytes("69 6c 02 00 08 00 72 6d 08 00 76 6d"),
    0x6d72: hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"),
    0x6d76: hexBytes("02 a4 02 04 00 00 00 02 01 02"),
  };
  const { device, resources } = scimitar({ resources: multiResources });
  const client = new CorsairBragiHidClient(device);
  const initial = await client.readStatus();
  await client.setLighting({ ...initial.lightingZones![1]!, mode: "Off" });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 00"));

  const fresh = new CorsairBragiHidClient(device);
  await fresh.setLighting({ ...initial.lightingZones![1]!, mode: "Static", color: "#00ff00" });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 ff 00 01 00"));
  assert.deepEqual(resources[0x6d76], hexBytes("02 a4 02 04 00 00 00 02 01 02"), "shared layer untouched by fresh dedicated Logo edit");

  const unknown = scimitar({
    resources: {
      ...multiResources,
      0x6d72: hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 00"),
    },
  });
  const unknownClient = new CorsairBragiHidClient(unknown.device);
  await assert.rejects(
    unknownClient.setLighting({ ...initial.lightingZones![1]!, mode: "Static", color: "#00ff00" }),
    /cannot tell which zone this Logo lighting layer belongs to/,
  );
  assert.deepEqual(unknown.resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 00"));
});

test("SCIMITAR retries onboard hydration after a partial lighting read", async () => {
  const resources: Record<number, Uint8Array> = { ...SCIMITAR_RESOURCES };
  const missingLayer = resources[0x6d72]!;
  delete resources[0x6d72];
  const { device, resources: live } = scimitar({ resources });
  const client = new CorsairBragiHidClient(device);
  const initial = await client.readStatus();
  assert.equal(initial.dpi, 800);
  assert.equal(live[0x6d72], undefined);

  live[0x6d72] = missingLayer;
  await client.setLighting({
    zone: "All zones",
    modes: ["Off", "Static", "Spectrum"],
    mode: "Static",
    color: "#0000ff",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: ["Spectrum"],
    speeds: [1, 2, 3],
    speed: null,
  });
  assert.deepEqual(live[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 04 00 01 02 03"));
});

test("SCIMITAR blocks effect writes while lighting layers are incomplete but still applies brightness", async () => {
  const resources: Record<number, Uint8Array> = {
    ...SCIMITAR_RESOURCES,
    0x6d99: hexBytes("69 6c 02 00 08 00 72 6d 08 00 76 6d"),
    0x6d72: hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"),
  };
  delete resources[0x6d76];
  const { device, resources: live, state } = scimitar({ resources });
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();

  await assert.rejects(client.setLighting({
    zone: "All zones",
    modes: ["Off", "Static", "Spectrum"],
    mode: "Static",
    color: "#0000ff",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: ["Spectrum"],
    speeds: [1, 2, 3],
    speed: null,
  }), /lighting layers could not be read completely/);
  assert.deepEqual(live[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"));
  assert.equal(live[0x6d76], undefined);

  await client.setLighting({
    zone: "All zones",
    modes: ["Off", "Static", "Spectrum"],
    mode: null,
    color: null,
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: ["Spectrum"],
    speeds: [1, 2, 3],
    speed: null,
    brightness: 33,
    brightnessLevels: [0, 33, 66, 100],
  });
  assert.equal(state[0x02], 330);
  assert.deepEqual(live[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"));
  assert.equal(live[0x6d76], undefined);

  // Brightness change retaining the displayed Static colour and global Off both succeed without rewriting layers.
  await client.setLighting({
    zone: "All zones",
    modes: ["Off", "Static", "Spectrum"],
    mode: "Static",
    color: "#ff0000",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: ["Spectrum"],
    speeds: [1, 2, 3],
    speed: null,
    brightness: 66,
    brightnessLevels: [0, 33, 66, 100],
  });
  assert.equal(state[0x02], 660);
  assert.deepEqual(live[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"));

  await client.setLighting({
    zone: "All zones",
    modes: ["Off", "Static", "Spectrum"],
    mode: "Off",
    color: "#ff0000",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: ["Spectrum"],
    speeds: [1, 2, 3],
    speed: null,
    brightness: 66,
    brightnessLevels: [0, 33, 66, 100],
  });
  assert.equal(state[0x02], 0);
  assert.deepEqual(live[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"));
});

test("SCIMITAR refuses colour/effect writes with an unsupported-effect message when a layer uses an unknown effect", async () => {
  const unsupportedLayer = hexBytes("34 12 01 00 00 00 00 02 01 02");
  const resources: Record<number, Uint8Array> = {
    ...SCIMITAR_RESOURCES,
    0x6d99: hexBytes("69 6c 02 00 08 00 72 6d 08 00 76 6d"),
    0x6d72: hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"),
    0x6d76: unsupportedLayer,
  };
  const { device, resources: live, state, sent } = scimitar({ resources });
  const client = new CorsairBragiHidClient(device);
  const status = await client.readStatus();
  const opensAfterStatus = sent.filter((pkt) => pkt[1] === 0x0d).length;

  // All-zones colour edit is refused with the unsupported-effect message, not a reconnect prompt.
  await assert.rejects(
    client.setLighting({ ...status.lightingZones![0]!, mode: "Static", color: "#0000ff" }),
    /effect OpenMouse doesn't support/i,
  );
  // Single-zone toggle (Scroll wheel On, Logo Off) and Side colour edit are also refused.
  await assert.rejects(
    client.setLighting({ ...status.lightingZones![2]!, mode: "Static" }),
    /effect OpenMouse doesn't support/i,
  );
  await assert.rejects(
    client.setLighting({ ...status.lightingZones![1]!, mode: "Off" }),
    /effect OpenMouse doesn't support/i,
  );
  await assert.rejects(
    client.setLighting({ ...status.lightingZones![4]!, mode: "Static", color: "#00ff00" }),
    /effect OpenMouse doesn't support/i,
  );
  assert.deepEqual(live[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"));
  assert.deepEqual(live[0x6d76], unsupportedLayer);
  assert.equal(sent.filter((pkt) => pkt[1] === 0x0d).length, opensAfterStatus, "unsupported effect does not re-read the profile");

  // Brightness-only updates and global Off still work without modifying layers.
  await client.setLighting({ ...status.lightingZones![0]!, brightness: 33 });
  assert.equal(state[0x02], 330);
  await client.setLighting({ ...status.lightingZones![0]!, brightness: 33, mode: "Off" });
  assert.equal(state[0x02], 0);
  assert.deepEqual(live[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 00 ff 01 00"));
  assert.deepEqual(live[0x6d76], unsupportedLayer);
});

test("SCIMITAR keeps brightness requests working when the profile read fails", async () => {
  const { device, resources, state } = scimitar({ resources: {} });
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  await client.setLighting({
    zone: "All zones",
    modes: ["Off", "Static"],
    mode: "Static",
    color: "#0000ff",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: [],
    speeds: [],
    speed: null,
    brightness: 33,
    brightnessLevels: [0, 33, 66, 100],
  });
  assert.equal(state[0x02], 330);
  assert.deepEqual(resources[0x6d72], undefined);
});

test("SCIMITAR setLiftOffDistance writes 2/3/4, verifies read-back, and rejects mismatches", async () => {
  const { device, sent, state } = scimitar();
  const client = new CorsairBragiHidClient(device);
  assert.equal(await client.setLiftOffDistance("High"), "High");
  assert.equal(state[0x06], 4);
  assert.deepEqual(sent.map(hex), ["08 02 03 00", "08 01 06 00", "08 02 06 00"]);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.equal(state[0x06], 3);

  const mismatched = scimitar({ ignoreWrites: [0x06] });
  await assert.rejects(new CorsairBragiHidClient(mismatched.device).setLiftOffDistance("High"), /kept lift-off distance Low/);
});

test("SCIMITAR setDpi writes X and Y, verifies read-back, and validates bounds", async () => {
  const { device, sent, state } = scimitar();
  const client = new CorsairBragiHidClient(device);
  assert.equal(await client.setDpi(1600, 1200), 1600);
  assert.equal(state[0x21], 1600);
  assert.equal(state[0x22], 1200);
  assert.deepEqual(sent.map(hex), ["08 02 03 00", "08 01 21 00", "08 01 22 00", "08 02 21 00", "08 02 22 00"]);
  assert.ok(sent.every((request) => request.length === 128));
  const maxStr = (18_000).toLocaleString("en-US");
  await assert.rejects(client.setDpi(99), new RegExp(`100–${maxStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  await assert.rejects(client.setDpi(18_001), new RegExp(`100–${maxStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  await assert.rejects(client.setDpi(800, 18_001), new RegExp(`100–${maxStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.equal(sent.length, 5, "out-of-range DPI fails before sending");
});

test("SCIMITAR setDpi rejects firmware errors and read-back mismatches", async () => {
  const rejected = scimitar({ setStatus: { 0x21: 0x01 } });
  await assert.rejects(new CorsairBragiHidClient(rejected.device).setDpi(1600), /invalid value/);

  const mismatched = scimitar({ ignoreWrites: [0x22] });
  const dpiStr = (1600).toLocaleString("en-US").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await assert.rejects(new CorsairBragiHidClient(mismatched.device).setDpi(1600), new RegExp(`${dpiStr}×800 DPI`));
});

test("SCIMITAR setAngleSnapping writes, verifies read-back, and rejects mismatches", async () => {
  const { device, sent, state } = scimitar();
  const client = new CorsairBragiHidClient(device);
  assert.equal(await client.setAngleSnapping(true), true);
  assert.equal(state[0x07], 1);
  assert.deepEqual(sent.map(hex), ["08 02 03 00", "08 01 07 00", "08 02 07 00"]);
  assert.equal(await client.setAngleSnapping(false), false);
  assert.equal(state[0x07], 0);

  const mismatched = scimitar({ ignoreWrites: [0x07] });
  await assert.rejects(new CorsairBragiHidClient(mismatched.device).setAngleSnapping(true), /kept angle snapping off/);
});

test("SCIMITAR setLighting handles Off, Static restore, and brightness presets with read-back", async () => {
  const { device, state } = scimitar({ properties: { ...SCIMITAR_PROPERTIES, 0x02: 660 } });
  const client = new CorsairBragiHidClient(device);
  const initial = await client.readStatus();
  assert.equal(initial.lighting?.mode, "Static");
  assert.equal(initial.lighting?.brightness, 66);

  // Turning lighting off sets brightness to 0.
  await client.setLighting({ ...initial.lighting!, mode: "Off" });
  assert.equal(state[0x02], 0);
  const offStatus = await client.readStatus();
  assert.equal(offStatus.lighting?.mode, "Off");
  assert.equal(offStatus.lighting?.brightness, 0);

  // Switching back to Static restores the last non-zero brightness (66 %).
  await client.setLighting({ ...offStatus.lighting!, mode: "Static" });
  assert.equal(state[0x02], 660);

  // Picking a brightness preset directly while Off turns lighting on to that level.
  await client.setLighting({ ...offStatus.lighting!, mode: "Off", brightness: 0 });
  assert.equal(state[0x02], 0);
  await client.setLighting({ ...offStatus.lighting!, mode: "Off", brightness: 33 });
  assert.equal(state[0x02], 330);

  const mismatched = scimitar({ ignoreWrites: [0x02] });
  await assert.rejects(
    new CorsairBragiHidClient(mismatched.device).setLighting({ ...initial.lighting!, brightness: 33 }),
    /kept lighting brightness 100 %/,
  );
});

test("SCIMITAR stays read-only when iCUE has it in software mode", async () => {
  const { device, sent } = scimitar({ properties: { ...SCIMITAR_PROPERTIES, 0x03: 2 } });
  const client = new CorsairBragiHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.deviceMode, "Host");
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.lighting, undefined);
  assert.match(status.ui?.statusNote ?? "", /software mode/);
  const count = sent.length;
  await assert.rejects(client.setDpi(1600), /software mode/);
  await assert.rejects(client.setAngleSnapping(true), /software mode/);
  await assert.rejects(client.setLighting({
    zone: "Mouse", modes: ["Off", "Static"], mode: "Off", color: null, color2: null,
    colorModes: [], dualColorModes: [], reactiveModes: [], speeds: [], speed: null, brightness: 0,
  }), /software mode/);
  assert.equal(sent.length, count, "blocked writes send no packets");
});

const BRIGHTNESS_OFF: Parameters<CorsairBragiHidClient["setLighting"]>[0] = {
  zone: "Mouse", modes: ["Off", "Static"], mode: "Off", color: null, color2: null,
  colorModes: [], dualColorModes: [], reactiveModes: [], speeds: [], speed: null, brightness: 0,
};

test("the wired IRONCLAW refuses the writes that did not hold on hardware", async () => {
  const { device, sent } = fakeDevice();
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  const count = sent.length;
  await assert.rejects(client.setDpi(1600), /does not support changing DPI/);
  await assert.rejects(client.setAngleSnapping(true), /does not support changing angle snapping/);
  await assert.rejects(client.setLiftOffDistance("High"), /does not support changing lift-off distance/);
  assert.equal(sent.length, count);
});

test("the wired IRONCLAW writes brightness and DPI stage in software mode and returns to hardware mode", async () => {
  const { device, sent, state } = fakeDevice({ hardwareModeRefusesSets: true });
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();

  let from = sent.length;
  await client.setLighting(BRIGHTNESS_OFF);
  assert.deepEqual(sent.slice(from).map(hex).filter((line) => line.startsWith("08 01")), ["08 01 03 00", "08 01 02 00", "08 01 03 00"]);
  assert.equal(state[0x02], 0);
  assert.equal(state[0x03], 1);

  from = sent.length;
  assert.equal(await client.setActiveDpiStage(2), 2);
  assert.deepEqual(sent.slice(from).map(hex).filter((line) => line.startsWith("08 01")), ["08 01 03 00", "08 01 4f 00", "08 01 03 00"]);
  assert.equal(state[0x4f], 2);
  assert.equal(state[0x03], 1);
});

test("a refused IRONCLAW write still returns the mouse to hardware mode", async () => {
  const { device, state } = fakeDevice({ hardwareModeRefusesSets: true, setStatus: { 0x4f: 1 } });
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  await assert.rejects(client.setActiveDpiStage(2), /invalid value/i);
  assert.equal(state[0x03], 1);
  assert.equal(state[0x4f], 1);
});

test("the IRONCLAW stays read-only through a receiver", async () => {
  const { device, sent } = fakeDevice({ productId: RECEIVER, slots: 0b10 });
  const client = new CorsairBragiHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.lighting, undefined);
  const count = sent.length;
  await assert.rejects(client.setActiveDpiStage(2), /does not support changing DPI stage/);
  await assert.rejects(client.setLighting(BRIGHTNESS_OFF), /does not support changing lighting brightness/);
  assert.equal(sent.length, count);
});

test("the SCIMITAR reports angle snapping on and a later DPI stage", async () => {
  const { device } = scimitar({ properties: { ...SCIMITAR_PROPERTIES, 0x07: 1, 0x4f: 3, 0x02: 660, 0x21: 6500, 0x22: 6500 } });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal(status.angleSnapping, true);
  assert.equal(status.dpi, 6500);
  assert.ok(status.firmware.includes("Active DPI stage 4"));
  assert.ok(status.firmware.includes("Lighting brightness 66 %"));
});

test("a SCIMITAR that does not answer the extra reads still identifies and reports DPI", async () => {
  const { device } = scimitar({ silent: [0x02, 0x07, 0x4f] });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal(status.name, "SCIMITAR RGB ELITE");
  assert.equal(status.dpi, 800);
  assert.equal("angleSnapping" in status, false);
  assert.deepEqual(status.firmware, ["Firmware 1.2.21", "Mode: hardware (onboard settings)", "Product id 0x1be3"]);
});

test("a SCIMITAR that answers outside the values it has been seen to send does not report them", async () => {
  const { device } = scimitar({ properties: { ...SCIMITAR_PROPERTIES, 0x02: 1001, 0x07: 2 } });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal("angleSnapping" in status, false);
  assert.equal(status.firmware.some((line) => line.startsWith("Lighting brightness")), false);
  assert.equal(status.dpi, 800);
});

/** The wired IRONCLAW's profile header and DPI settings table, as captured from iCUE on firmware 5.1.135. */
const bytes = (text: string) => Uint8Array.from(text.trim().split(/\s+/), (part) => Number.parseInt(part, 16));
const IRONCLAW_HEADER = bytes("1e f1 69 00 00 00 67 6d 6b 6d 61 6d 6a 6d 68 6d 00 00 00 00 00 00 00 00 00 00 00 00 00 00 0f 00 44 65 66 61 75 6c 74 20 50 72 6f 66 69 6c 65 00 00 00 00 00 00 00 00 00");
const IRONCLAW_TABLE = bytes("3d d4 10 00 07 00 00 00 00 00 08 00 00 00 00 00 49 00 00 00 ff 00 23 00 20 03 00 00 24 00 20 03 00 00 2f 00 ff ff ff 00 25 00 dc 05 00 00 26 00 dc 05 00 00 30 00 ff ff ff 00 27 00 b8 0b 00 00 28 00 b8 0b 00 00 31 00 ff ff ff 00 2d 00 90 01 00 00 2e 00 90 01 00 00 34 00 00 ff ff 00 1f 00 07 00 00 80");
const profile = () => ({ resources: { 0x0007: IRONCLAW_HEADER, 0x6d6b: IRONCLAW_TABLE }, hardwareModeRefusesSets: true });

test("the wired IRONCLAW reads its stages from header 0x0007 once, not on every poll", async () => {
  const { device, sent, state } = fakeDevice(profile());
  const client = new CorsairBragiHidClient(device);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [800, 1500, 3000]);
  assert.equal(status.activeDpiStage, 1);
  assert.equal(status.ui?.dpiStageEditor?.maxStages, 3);
  assert.ok(client.getDpiOptions().length > 0);
  assert.equal(state[0x03], 1);
  assert.equal(sent.some((request) => request[1] === 0x0d && request[3] === 0x0f && request[4] === 0), false, "no profile list");
  const from = sent.length;
  await client.readStatus();
  assert.ok(sent.slice(from).every((request) => request[1] === 0x02), "second poll only reads properties");
});

test("saving an IRONCLAW stage writes the table and raised header revision like iCUE", async () => {
  const { device, sent, state, resources } = fakeDevice(profile());
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  const from = sent.length;
  assert.equal(await client.setDpiStageValue!(0, 1200), 1200);
  const writes = sent.slice(from).filter((request) => request[1] === 0x06);
  assert.deepEqual(writes.map((request) => [request[2], request[3]]), [[1, 100], [1, 56]]);
  assert.deepEqual(resources[0x6d6b], corsairBragiEncode.profileSettingValues(IRONCLAW_TABLE, [0x23, 0x24], 1200));
  assert.equal(resources[0x0007]![2], 0x6a);
  assert.equal(state[0x03], 1);
  assert.deepEqual((await client.readStatus()).dpiStages, [1200, 1500, 3000]);
});

test("setDpi on the IRONCLAW stores the value in the active stage", async () => {
  const { device, resources } = fakeDevice(profile());
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  await client.setDpi(1600);
  assert.deepEqual(resources[0x6d6b], corsairBragiEncode.profileSettingValues(IRONCLAW_TABLE, [0x25, 0x26], 1600));
});

test("an IRONCLAW stage outside the table or range writes nothing", async () => {
  const { device, sent } = fakeDevice(profile());
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  const count = sent.length;
  await assert.rejects(client.setDpiStageValue!(3, 800), /has not been read/);
  await assert.rejects(client.setDpiStageValue!(0, 50));
  assert.equal(sent.length, count);
  await assert.rejects(client.setActiveDpiStage(3), /does not have a DPI stage 4/);
});

test("an IRONCLAW stage save advertises one DPI axis and confirms the live DPI of the active stage", async () => {
  const { device, state } = fakeDevice(profile());
  const client = new CorsairBragiHidClient(device);
  assert.equal((await client.readStatus()).supportsSeparateDpiAxes, false);
  await client.setDpiStageValue!(1, 1600);
  assert.equal(state[0x21], 1600);

  const stale = new CorsairBragiHidClient(fakeDevice({ ...profile(), keepsLiveDpi: true }).device);
  await stale.readStatus();
  await assert.rejects(stale.setDpiStageValue!(1, 1600), /not using it yet/);
});

test("an IRONCLAW write fails while the mouse is stuck in software mode, and the next one recovers", async () => {
  for (const write of [
    (client: CorsairBragiHidClient) => client.setDpiStageValue!(0, 1200),
    (client: CorsairBragiHidClient) => client.setActiveDpiStage(2),
  ]) {
    const options: FakeOptions = profile();
    const { device, state } = fakeDevice(options);
    const client = new CorsairBragiHidClient(device);
    await client.readStatus();
    options.failNextSet = { property: 0x03, value: 1 };
    await assert.rejects(write(client), /could not return the mouse to hardware mode/);
    assert.equal(state[0x03], 2);
    await write(client);
    assert.equal(state[0x03], 1);
  }
});

test("closing the IRONCLAW client drops the cached profile", async () => {
  const { device, resources } = fakeDevice(profile());
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  resources[0x6d6b] = corsairBragiEncode.profileSettingValues(IRONCLAW_TABLE, [0x23, 0x24], 1234);
  await client.close();
  assert.deepEqual((await client.readStatus()).dpiStages, [1234, 1500, 3000]);
});

test("an IRONCLAW profile that cannot be read stops switching the mouse's mode after one retry", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const { device, sent } = fakeDevice({ resources: { 0x6d6b: IRONCLAW_TABLE } });
  const client = new CorsairBragiHidClient(device);
  for (let poll = 0; poll < 6; poll += 1) {
    await client.readStatus();
    now += 60_000;
  }
  const softwareModeSets = () => sent.filter((request) => request[1] === 0x01 && request[2] === 0x03 && request[4] === 2).length;
  assert.equal(softwareModeSets(), 2);
  await client.close();
  await client.readStatus();
  assert.equal(softwareModeSets(), 3, "a reconnect tries again");
});

test("a failed IRONCLAW stage save puts back only what it wrote", async () => {
  for (const [failing, writes] of [[0x6d6b, [0x6d6b, 0x6d6b]], [0x0007, [0x6d6b, 0x0007, 0x6d6b, 0x0007]]] as const) {
    const attempted: number[] = [];
    const { device, resources } = fakeDevice({
      ...profile(),
      refuseWrite: (id, attempt) => { attempted.push(id); return id === failing && attempt === 1; },
    });
    const client = new CorsairBragiHidClient(device);
    await client.readStatus();
    await assert.rejects(client.setDpiStageValue!(0, 1200), (error: Error) => !/half-saved/.test(error.message));
    assert.deepEqual(attempted, writes);
    assert.deepEqual(resources[0x6d6b], IRONCLAW_TABLE);
    assert.deepEqual(resources[0x0007], IRONCLAW_HEADER);
  }
});

test("an IRONCLAW stage save says when the previous profile could not be put back", async () => {
  const { device, state } = fakeDevice({
    ...profile(),
    refuseWrite: (id, attempt) => id === 0x0007 || attempt > 1,
  });
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  await assert.rejects(client.setDpiStageValue!(0, 1200), /half-saved profile/);
  assert.equal(state[0x03], 1);
});

test("the first IRONCLAW status reports what the profile read left on the mouse", async () => {
  const { device } = fakeDevice(profile());
  assert.equal((await new CorsairBragiHidClient(device).readStatus()).dpi, 1500);

  const options: FakeOptions = { ...profile(), failNextSet: { property: 0x03, value: 1 } };
  const stuck = fakeDevice(options);
  const client = new CorsairBragiHidClient(stuck.device);
  const status = await client.readStatus();
  assert.notEqual(status.deviceMode, "Onboard");
  assert.equal(status.ui?.settingsReady, false);
  assert.equal((await client.readStatus()).deviceMode, "Onboard");
  assert.equal(stuck.state[0x03], 1);
});

test("stage values are not editable through a receiver or on the SCIMITAR", async () => {
  const receiver = fakeDevice({ productId: RECEIVER, slots: 0b10 });
  const client = new CorsairBragiHidClient(receiver.device);
  await client.readStatus();
  assert.equal(client.setDpiStageValue, undefined);
  assert.deepEqual(client.getDpiOptions(), []);
  assert.equal(receiver.sent.some((request) => request[1] === 0x0d || request[1] === 0x01), false);
  assert.equal(new CorsairBragiHidClient(scimitar().device).setDpiStageValue, undefined);
});

test("the picker filter pins the SCIMITAR's command usage and leaves the IRONCLAW's alone", () => {
  const filters = CORSAIR_BRAGI_HID_FILTERS;
  assert.deepEqual(filters.find((filter) => filter.productId === SCIMITAR), { vendorId: 0x1b1c, productId: SCIMITAR, usagePage: 0xff42, usage: 0x01 });
  assert.deepEqual(filters.find((filter) => filter.productId === WIRED), { vendorId: 0x1b1c, productId: WIRED, usagePage: 0xff42 });
});

const SE = 0x2b22;
const SE_RECEIVER = 0x2b00;

/**
 * The only properties the wired SCIMITAR ELITE WIRELESS SE has been asked for on hardware
 * (captures/corsair-scimitar-elite-wireless-se/properties.hex): 78.0 % and status 1 on the cable.
 * Every other property is left out, so the fake answers it with status 5 like an unsupported GET.
 */
const SE_PROPERTIES: Record<number, number> = { 0x0f: 780, 0x10: 1 };

test("claims the SCIMITAR ELITE WIRELESS SE's command interface and its receiver", () => {
  assert.equal(CorsairBragiHidClient.isSupported(fakeDevice({ productId: SE }).device), true);
  assert.equal(CorsairBragiHidClient.isSupported(fakeDevice({ productId: SE_RECEIVER }).device), true);
  // Interface 2 is 0xFF42 too, but input-only.
  assert.equal(CorsairBragiHidClient.isSupported(fakeDevice({ productId: SE, collections: [collection(0xff42, false)] }).device), false);
});

test("reads the wired SCIMITAR ELITE WIRELESS SE's battery with 64-byte GETs and never writes", async () => {
  const { device, sent } = fakeDevice({ productId: SE, properties: SE_PROPERTIES });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.ok(sent.length > 0);
  assert.ok(sent.every((request) => request.length === 64), "every request is a 64-byte report");
  assert.ok(sent.every((request) => request[0] === 0x08 && request[1] === 0x02), "slot 0 GETs only");
  assert.ok(sent.some((request) => request[2] === 0x0f) && sent.some((request) => request[2] === 0x10));
  assert.equal(status.batteryPercent, 78);
  assert.equal(status.batteryState, "Charging");
  assert.equal(status.connectionType, "Wired");
  assert.deepEqual(new CorsairBragiHidClient(device).getDpiOptions(), []);
});

test("the SCIMITAR ELITE WIRELESS SE and its receiver are in the picker filters", () => {
  const filters = CORSAIR_BRAGI_HID_FILTERS;
  assert.deepEqual(filters.find((filter) => filter.productId === SE), { vendorId: 0x1b1c, productId: SE, usagePage: 0xff42, usage: 0x01 });
  // The receiver's usages are not captured, so its filter stays on the usage page.
  assert.deepEqual(filters.find((filter) => filter.productId === SE_RECEIVER), { vendorId: 0x1b1c, productId: SE_RECEIVER, usagePage: 0xff42 });
});

/**
 * What the guarded sweep (captures/corsair-scimitar-elite-wireless-se/sweeps.txt) and OpenMouse's status read saw
 * on one unit, firmware 7.8.11: hardware mode, product id 0x2b22, 1000 Hz, 100 %, brightness 300, lift-off 2, angle
 * snapping 0 and stage 0 on the cable. It never answered GET 0x1f, 0x21 or 0x22, so DPI stays unread. The fake leaves
 * those out and answers 5.
 */
const SE_WIRED: Record<number, number> = { 0x01: 4, 0x02: 300, 0x03: 1, 0x06: 2, 0x07: 0, 0x0f: 1000, 0x10: 3, 0x12: SE, 0x13: 0x000b0807, 0x4f: 0 };

/** Onboard profile resources read from the same unit over the cable: profile list, header and settings table. */
const SE_RESOURCES: Record<number, Uint8Array> = {
  0x000f: hexBytes("13 00 05 00 60 6d 00 00 00 00 00 00 00 00"),
  0x6d60: hexBytes(
    "1e f1 40 d1 18 6b 71 6d 76 6d 62 6d 75 6d 72 6d 00 00 00 00 00 00 00 00 00 00 00 00 00 00 26 00 "
    + "53 43 49 4d 49 54 41 52 20 45 4c 49 54 45 20 57 4c 20 53 45 20 44 65 66 61 75 6c 74 20 50 72 6f "
    + "66 69 6c 65 20 31 00 00 00 00 00 00 00 00 00",
  ),
  0x6d76: hexBytes(
    "3d d4 11 00 07 00 00 00 00 00 08 00 00 00 00 00 06 00 02 00 00 00 49 00 00 00 ff 00 18 00 d0 07 "
    + "00 00 2f 00 00 00 ff 00 19 00 20 03 00 00 30 00 ff ff ff 00 1a 00 b0 04 00 00 31 00 00 ff 00 00 "
    + "1b 00 40 06 00 00 32 00 80 00 80 00 1c 00 80 0c 00 00 33 00 ff bf 00 00 1d 00 90 01 00 00 34 00 "
    + "00 ff ff 00 1f 00 01 00 00 80",
  ),
};

/** Requests that are not GETs: with only mode sets and resource opens, probes, reads and closes there is no profile write. */
const isSeReadOnlyTraffic = (request: Uint8Array): boolean =>
  request[1] === 0x02
  || (request[1] === 0x01 && request[2] === 0x03)
  || [0x0d, 0x09, 0x08, 0x05].includes(request[1]!);

test("reads the wired SCIMITAR ELITE WIRELESS SE the way it answered on hardware, DPI from the onboard profile", async () => {
  const { device, sent, state } = fakeDevice({ productId: SE, properties: SE_WIRED, resources: SE_RESOURCES });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.ok(sent.every(isSeReadOnlyTraffic), "GETs, mode sets and resource reads only");
  assert.ok(sent.every((request) => request[1] !== 0x06 && request[1] !== 0x07), "never writes a resource");
  // The profile is read between mode 2 and mode 1, on handle 0.
  const modeSets = sent.filter((request) => request[1] === 0x01);
  assert.deepEqual(modeSets.map((request) => request[4]), [2, 1]);
  const firstOpen = sent.findIndex((request) => request[1] === 0x0d);
  assert.ok(sent.indexOf(modeSets[0]!) < firstOpen && firstOpen < sent.indexOf(modeSets[1]!));
  assert.ok(sent.filter((request) => request[1] === 0x0d || request[1] === 0x09 || request[1] === 0x08).every((request) => request[2] === 0x00), "handle 0");
  assert.equal(state[0x03], 1, "back in hardware mode");
  assert.equal(status.name, "SCIMITAR ELITE WIRELESS SE");
  assert.equal(status.batteryPercent, 100);
  assert.equal(status.batteryState, "Full");
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.dpi, 2000);
  assert.deepEqual(status.dpiStages, [2000]);
  assert.deepEqual(status.dpiStageColors, ["#ff0000"]);
  assert.equal(status.activeDpiStage, 0);
  assert.equal(status.deviceMode, "Onboard");
  assert.equal(status.connectionType, "Wired");
  assert.ok(status.firmware.includes("Firmware 7.8.11"));
  assert.ok(status.firmware.includes("Mode: hardware (onboard settings)"));
  assert.ok(status.firmware.includes("Product id 0x2b22"));
  assert.ok(status.firmware.includes("Lighting brightness 30 %"));
  assert.ok(status.firmware.includes("Active DPI stage 1"));
  assert.ok(status.firmware.includes("Onboard profile: SCIMITAR ELITE WL SE Default Profile 1"));
  assert.ok(status.firmware.includes("Sniper 400 #ffff00"));
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.angleSnapping, false);
  assert.equal(status.ui?.settingsReady, false);
});

test("the SE's onboard profile is read once a minute at most, not on every status read", async () => {
  const { device, sent } = fakeDevice({ productId: SE, properties: SE_WIRED, resources: SE_RESOURCES });
  const client = new CorsairBragiHidClient(device);
  await client.readStatus();
  const first = sent.filter((request) => request[1] === 0x01).length;
  const status = await client.readStatus();
  assert.equal(sent.filter((request) => request[1] === 0x01).length, first, "no second mode toggle");
  assert.equal(status.dpi, 2000);
});

test("an SE already in software mode (iCUE running) is left alone: no mode sets, no resource opens", async () => {
  const { device, sent } = fakeDevice({ productId: SE, properties: { ...SE_WIRED, 0x03: 2 }, resources: SE_RESOURCES });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.ok(sent.every((request) => request[1] === 0x02), "GETs only");
  assert.equal(status.dpi, 0);
});

test("a failed profile read is not cached for a minute: it is retried after a few seconds, not on every poll", async () => {
  const { device, sent, resources } = fakeDevice({ productId: SE, properties: SE_WIRED, resources: {} });
  const client = new CorsairBragiHidClient(device);
  const modeSets = () => sent.filter((request) => request[1] === 0x01).length;
  assert.equal((await client.readStatus()).dpi, 0, "profile not served yet");
  assert.equal(modeSets(), 2);
  for (const [id, bytes] of Object.entries(SE_RESOURCES)) resources[Number(id)] = new Uint8Array(bytes);
  assert.equal((await client.readStatus()).dpi, 0, "still inside the retry window");
  assert.equal(modeSets(), 2, "no new mode toggle");
  const realNow = Date.now;
  Date.now = () => realNow() + 6_000;
  try {
    assert.equal((await client.readStatus()).dpi, 2000, "retried after the retry window");
  } finally {
    Date.now = realNow;
  }
  assert.equal(modeSets(), 4);
});

test("a lost resource close is retried once, and the profile read still succeeds", async () => {
  const { device, sent } = fakeDevice({ productId: SE, properties: SE_WIRED, resources: SE_RESOURCES, failCloseCount: 1 });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal(status.dpi, 2000);
  // List, header and settings are three reads; the first close is sent twice.
  assert.equal(sent.filter((request) => request[1] === 0x05).length, 4);
});

test("a resource close that is never acknowledged is not reported as a successful read", async () => {
  const { device, sent } = fakeDevice({ productId: SE, properties: SE_WIRED, resources: SE_RESOURCES, failCloseCount: 99 });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal(status.dpi, 0, "the bytes read before the failed close are not used");
  assert.equal(sent.filter((request) => request[1] === 0x05).length, 2, "one try and one retry, then the read stops");
  assert.equal(sent.filter((request) => request[1] === 0x01 && request[2] === 0x03 && request[4] === 1).length, 1, "mode is still restored");
});

test("an SE this client left in software mode is put back on the next status read, not reported as iCUE's", async () => {
  const { device, sent, state } = fakeDevice({ productId: SE, properties: SE_WIRED, resources: SE_RESOURCES, failNextSet: { property: 0x03, value: 1 } });
  const client = new CorsairBragiHidClient(device);
  const hardwareSets = () => sent.filter((request) => request[1] === 0x01 && request[2] === 0x03 && request[4] === 1).length;
  const first = await client.readStatus();
  assert.equal(first.dpi, 2000, "the profile read itself succeeded");
  assert.equal(state[0x03], 2, "the restoring SET failed once, so the mouse is still in software mode");
  assert.equal(hardwareSets(), 1);
  const second = await client.readStatus();
  assert.equal(hardwareSets(), 2, "the next status read retries the restore");
  assert.equal(state[0x03], 1, "back in hardware mode");
  assert.ok(second.firmware.includes("Mode: hardware (onboard settings)"));
  assert.equal(second.dpi, 2000);
});

/**
 * Through the 0x2b00 receiver, observed on hardware with the sweep script: slot 1 answered the same values as the
 * cable except the battery state (2, discharging). The receiver's 0x36 mask (slot 1 set) is assumed; the driver
 * falls back to slot 1 when that read fails, so the observed result does not tell the two apart.
 */
test("through the 0x2b00 receiver the mouse in slot 1 answers like the cable, with no DPI (profile not served)", async () => {
  const { device, sent, state } = fakeDevice({ productId: SE_RECEIVER, properties: { ...SE_WIRED, 0x10: 2, 0x36: 0b10 } });
  const status = await new CorsairBragiHidClient(device).readStatus();
  assert.equal(hex(sent[0]!), "08 02 36 00");
  // Everything after the slot read is addressed to slot 1 and read-only. The profile read toggles software mode and
  // finds no resources on this fake, so the mouse ends in hardware mode with no DPI.
  assert.ok(sent.slice(1).every((request) => request[0] === 0x09 && isSeReadOnlyTraffic(request)));
  assert.equal(state[0x03], 1, "back in hardware mode");
  assert.equal(status.name, "SCIMITAR ELITE WIRELESS SE");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.batteryPercent, 100);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.dpi, 0);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.angleSnapping, false);
  assert.deepEqual(status.firmware, ["Firmware 7.8.11", "Mode: hardware (onboard settings)", "Product id 0x2b22 in receiver slot 1", "Lighting brightness 30 %", "Active DPI stage 1"]);
});

test("SCIMITAR ignores interleaved 6-byte boot mouse and numbered keyboard reports on multiplexed bridges", async () => {
  const bootMouseSetLookalike = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);
  const bootMouseGetLookalike = new Uint8Array([0x00, 0x02, 0x00, 0x00, 0x00, 0x00]);
  const keyboardReport = new Uint8Array(64);
  keyboardReport.set([0x00, 0x01, 0x00]);
  const { device, state, resources } = scimitar({
    resources: SCIMITAR_RESOURCES,
    noiseReports: [
      { reportId: 0, data: bootMouseSetLookalike },
      { reportId: 0, data: bootMouseGetLookalike },
      { reportId: 1, data: keyboardReport },
    ],
  });
  const client = new CorsairBragiHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.dpi, 800);
  assert.equal(status.lightingZones?.length, 5);

  await client.setLighting({ ...status.lightingZones![0]!, mode: "Off" });
  assert.equal(state[0x02], 0);
  await client.setLighting({ ...status.lightingZones![0]!, mode: "Static", color: "#00ff00" });
  assert.equal(state[0x02], 1000);
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 00 ff 00 04 00 01 02 03"));
});

test("SCIMITAR never writes profile data back from replies the host cut to 64 bytes", async () => {
  const side = { zone: "Side", hardwareZoneId: 4, mode: "Static", color: "#00ff00", color2: null, brightness: 100, modes: [] } as const;
  const all = { zone: "All zones", mode: "Static", color: "#0000ff", color2: null, brightness: 100, modes: [] } as const;
  for (const readFirst of [false, true]) {
    for (const lighting of [side, all]) {
      const { device, resources } = scimitar({ resources: SCIMITAR_RESOURCES, deliveredSize: 64 });
      const client = new CorsairBragiHidClient(device);
      if (readFirst) assert.equal((await client.readStatus()).dpi, 800);
      await client.setLighting(lighting).catch(() => undefined);
      for (const [id, bytes] of Object.entries(SCIMITAR_RESOURCES)) assert.deepEqual(resources[Number(id)], bytes);
    }
  }
});

test("SCIMITAR fresh client lazily hydrates onboard lighting and resolves zones by name without readStatus()", async () => {
  const { device, state, resources } = scimitar({ resources: SCIMITAR_RESOURCES });

  // Simulate a host (e.g. OpenMouse Desktop) creating a brand-new client for each write
  // and omitting hardwareZoneId / brightness.
  const allZonesClient = new CorsairBragiHidClient(device);
  await allZonesClient.setLighting({
    zone: "All zones",
    modes: ["Off", "Static", "Spectrum"],
    mode: "Static",
    color: "#0000ff",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: ["Spectrum"],
    speeds: [1, 2, 3],
    speed: null,
  });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 04 00 01 02 03"));
  assert.equal(resources[0x0001]![13], 0xff);
  assert.equal(state[0x03], 1);

  // Another fresh client editing Side by zone name alone (no hardwareZoneId).
  const sideClient = new CorsairBragiHidClient(device);
  await sideClient.setLighting({
    zone: "Side",
    modes: ["Off", "Static"],
    mode: "Static",
    color: "#00ff80",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: [],
    speeds: [],
    speed: null,
  });
  assert.deepEqual(resources[0x6d72], hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 04 00 01 02 03"));
  assert.equal(resources[0x0001]![3], 0x00);
  assert.equal(resources[0x0001]![8], 0xff);
  assert.equal(resources[0x0001]![13], 0x80);

  // Fresh client with an all-zones brightness-only request (mode/color/speed null)
  // whose brightness already matches hardware must not overwrite existing layers/zones.
  const spectrumResources = {
    ...SCIMITAR_RESOURCES,
    0x6d72: hexBytes("02 a4 03 04 00 00 00 02 01 02"),
  };
  const noopBright = scimitar({ resources: spectrumResources });
  await new CorsairBragiHidClient(noopBright.device).setLighting({
    zone: "All zones",
    modes: ["Off", "Static", "Spectrum"],
    mode: null,
    color: null,
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: ["Spectrum"],
    speeds: [1, 2, 3],
    speed: null,
    brightness: 100,
    brightnessLevels: [0, 33, 66, 100],
  });
  assert.deepEqual(noopBright.resources[0x6d72], hexBytes("02 a4 03 04 00 00 00 02 01 02"));

  // Fresh client with a named-zone brightness-only request (mode/color/speed null)
  // updates brightness without re-enabling a disabled Logo or repainting Side.
  await new CorsairBragiHidClient(noopBright.device).setLighting({
    zone: "Logo",
    modes: ["Off", "Spectrum"],
    mode: null,
    color: null,
    color2: null,
    colorModes: [],
    dualColorModes: [],
    reactiveModes: [],
    speeds: [],
    speed: null,
    brightness: 33,
    brightnessLevels: [0, 33, 66, 100],
  });
  assert.equal(noopBright.state[0x02], 330);
  assert.deepEqual(noopBright.resources[0x6d72], hexBytes("02 a4 03 04 00 00 00 02 01 02"));

  // Fresh client switching DPI stage lazily hydrates onboard stages and updates live X/Y DPI.
  const stageClient = new CorsairBragiHidClient(device);
  assert.equal(await stageClient.setActiveDpiStage(2), 2);
  assert.equal(state[0x4f], 2);
  assert.equal(state[0x21], 3000);
  assert.equal(state[0x22], 3000);
});
