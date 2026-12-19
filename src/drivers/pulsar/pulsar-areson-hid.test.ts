import assert from "node:assert/strict";
import test from "node:test";

import { pulsarVgnEncodeDpi } from "@openmouse/protocol/pulsar";
import { PulsarAresonHidClient } from "./pulsar-areson-hid.ts";
import { PulsarHidClient } from "./pulsar-hid.ts";

if (typeof (globalThis as { window?: unknown }).window === "undefined") {
  Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });
}

// The X2 Mini's collections as reported in the ticket and the ardor-mouse
// descriptor: commands on feature report 8, answers on input report 9.
// The Fallen Pantera Pro's 25a7:fa7c receiver answering a 0x01 challenge,
// captured on hardware (CID 0x2A at byte 9, MID 0x02 at byte 10).
const FALLEN_IDENTIFICATION = [0x01, 0x00, 0x00, 0x00, 0x08, 0x84, 0x70, 0xde, 0x12, 0x2a, 0x02, 0x00, 0x00, 0x00, 0x00, 0x33];
// The Lamzu Atlantis OG's 25a7:fa7c receiver answering a 0x01 challenge,
// captured on hardware (CID 0x27 at byte 9, MID 0x01 at byte 10).
const LAMZU_ATLANTIS_RECEIVER_IDENTIFICATION = [0x01, 0x00, 0x00, 0x00, 0x08, 0xd2, 0x8a, 0xa6, 0x7a, 0x27, 0x01, 0x00, 0x00, 0x00, 0x00, 0x9f];
// The Lamzu Atlantis OG over its cable (25a7:fa7b) answering a 0x01 challenge,
// captured on hardware (CID 0x27 at byte 9, MID 0x01 at byte 10).
const LAMZU_ATLANTIS_CABLE_IDENTIFICATION = [0x01, 0x00, 0x00, 0x00, 0x08, 0x40, 0xf8, 0xf9, 0x51, 0x27, 0x01, 0x00, 0x00, 0x00, 0x00, 0x99];

// `identification`: the 0x01 answer, or null for firmware that stays silent.
function aresonDevice(productId = 0xfa7c, identification: number[] | null = [0x01, ...new Array<number>(15).fill(0)]) {
  const flash = new Uint8Array(0x0c00);
  flash.fill(0xff, 0x0300);
  const checked = (address: number, value: number) => flash.set([value, (0x55 - value) & 0xff], address);
  checked(0, 1); // 1 kHz
  checked(4, 0); // stage 1 active
  checked(10, 1); // 1 mm
  flash.set(pulsarVgnEncodeDpi(800), 12);
  // Default 6-button table: Left, Right, Middle, Backward, Forward, DPI Loop.
  flash.set([
    0x01, 0x01, 0x00, 0x53,
    0x01, 0x02, 0x00, 0x52,
    0x01, 0x04, 0x00, 0x50,
    0x01, 0x08, 0x00, 0x4c,
    0x01, 0x10, 0x00, 0x44,
    0x02, 0x01, 0x00, 0x52,
  ], 0x60);
  // The Pantera Pro's factory lighting: Streaming, #ff00ff, speed 3, brightness 252.
  flash.set([0x00, 0xff, 0x00, 0xff, 0x03, 0xfc, 0x58], 0xa0);
  let listener: ((event: HIDInputReportEvent) => void) | null = null;
  const commands: number[] = [];
  const answer = (request: Uint8Array): Uint8Array => {
    const [command, , high, low, length] = request;
    const address = (high! << 8) | low!;
    const reply = new Uint8Array(16);
    reply.set([command!, 0, high!, low!, length!]);
    if (command === 0x03) reply[5] = 1;
    if (command === 0x04) reply.set([64, 0], 5);
    if (command === 0x08) reply.set(flash.slice(address, address + length!), 5);
    if (command === 0x07) flash.set(request.slice(5, 5 + length!), address);
    return reply;
  };
  const device = {
    vendorId: 0x25a7,
    productId,
    productName: "X2 Mini Wireless",
    opened: false,
    collections: [
      { usagePage: 0xff01, usage: 0, children: [], featureReports: [], inputReports: [{ reportId: 9, items: [{ reportSize: 8, reportCount: 16 }] }], outputReports: [] },
      { usagePage: 0xff02, usage: 2, children: [], featureReports: [{ reportId: 8, items: [{ reportSize: 8, reportCount: 16 }] }], inputReports: [], outputReports: [] },
    ],
    async open() { device.opened = true; },
    async close() { device.opened = false; },
    addEventListener(_type: string, handler: (event: HIDInputReportEvent) => void) { listener = handler; },
    removeEventListener() { listener = null; },
    async sendFeatureReport(reportId: number, data: Uint8Array) {
      assert.equal(reportId, 8);
      commands.push(data[0]!);
      if (data[0] === 0x01 && identification === null) return;
      const reply = data[0] === 0x01 ? new Uint8Array(identification!) : answer(new Uint8Array(data));
      setTimeout(() => listener?.({ reportId: 9, data: new DataView(reply.buffer) } as HIDInputReportEvent), 0);
    },
  };
  return { device: device as unknown as HIDDevice, flash, commands };
}

test("claims the Areson-USB X2 that the report-8 Pulsar client rejects", () => {
  const { device } = aresonDevice();
  assert.equal(PulsarAresonHidClient.isSupported(device), true);
  assert.equal(PulsarHidClient.isSupported(device), false);
  assert.equal(PulsarAresonHidClient.isSupported({ ...device, collections: [] } as HIDDevice), false);
});

test("reads status and writes DPI over feature report 8 with answers on input 9", async () => {
  const { device, flash, commands } = aresonDevice();
  const client = new PulsarAresonHidClient(device);

  const status = await client.readStatus();
  assert.equal(status.name, "Pulsar X2 Mini Wireless");
  assert.equal(status.dpi, 800);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.batteryPercent, 64);
  assert.equal(status.liftOffDistance, "Medium");
  assert.equal(commands[0], 0x01);
  assert.equal(status.brand, "Pulsar");

  assert.equal(await client.setDpi(1600), 1600);
  assert.deepEqual([...flash.slice(12, 16)], [...pulsarVgnEncodeDpi(1600)]);
  assert.equal(client.getDpiOptions().at(-1), 20_000);
  await assert.rejects(client.setDpi(26_000));
});

test("stays a Pulsar when the firmware does not answer identification", async () => {
  const { device } = aresonDevice(0xfa7c, null);
  const client = new PulsarAresonHidClient(device);

  const status = await client.readStatus();
  assert.equal(status.brand, "Pulsar");
  assert.equal(status.name, "Pulsar X2 Mini Wireless");
  assert.equal(status.dpi, 800);
  assert.equal(client.getDpiOptions().at(-1), 20_000);
});

test("identifies the Fallen Pantera Pro by its receiver's CID/MID", async () => {
  const { device, flash } = aresonDevice(0xfa7c, FALLEN_IDENTIFICATION);
  Object.defineProperty(device, "productName", { value: "2.4G Wireless Receiver" });
  const client = new PulsarAresonHidClient(device);

  const status = await client.readStatus();
  assert.equal(status.brand, "Fallen");
  assert.equal(status.name, "Fallen Pantera Pro");
  assert.equal(status.ui?.family, "pulsar");
  assert.match(status.connectionDetail ?? "", /2\.4 GHz receiver · Areson report 8 · CID 0x2A · MID 0x02/);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);

  const options = client.getDpiOptions();
  assert.equal(options[0], 100);
  assert.equal(options.at(-1), 26_000);
  assert.equal(await client.setDpi(26_000), 26_000);
  assert.deepEqual([...flash.slice(12, 16)], [...pulsarVgnEncodeDpi(26_000)]);
});

test("retries identification once when the first answer is lost", async () => {
  // OpenMouse Bridge starts forwarding input reports only after its async
  // "listen" request lands, so the reply to the first command can be dropped.
  const { device, commands } = aresonDevice(0xfa7c, FALLEN_IDENTIFICATION);
  const send = device.sendFeatureReport.bind(device);
  let dropped = false;
  Object.defineProperty(device, "sendFeatureReport", {
    value: async (reportId: number, data: Uint8Array) => {
      if (data[0] === 0x01 && !dropped) {
        dropped = true;
        commands.push(0x01);
        return;
      }
      await send(reportId, data);
    },
  });
  const client = new PulsarAresonHidClient(device);

  const status = await client.readStatus();
  assert.equal(status.name, "Fallen Pantera Pro");
  assert.deepEqual(commands.slice(0, 2), [0x01, 0x01]);
});

test("identifies the Fallen Pantera Pro over its cable", async () => {
  // The mouse itself (25a7:fa7b) answering a 0x01 challenge on hardware.
  const cable = [0x01, 0x00, 0x00, 0x00, 0x08, 0xb9, 0x2e, 0xd3, 0xab, 0x2a, 0x02, 0x00, 0x00, 0x00, 0x00, 0xb2];
  const { device } = aresonDevice(0xfa7b, cable);
  Object.defineProperty(device, "productName", { value: "2.4G Dual Mode Mouse" });
  const client = new PulsarAresonHidClient(device);

  const status = await client.readStatus();
  assert.equal(status.brand, "Fallen");
  assert.equal(status.name, "Fallen Pantera Pro");
  assert.match(status.connectionDetail ?? "", /^USB · Areson report 8 · CID 0x2A · MID 0x02/);
  assert.equal(client.getDpiOptions().at(-1), 26_000);
});

test("exposes the Fallen Pantera Pro's RGB zone and writes it", async () => {
  const { device, flash } = aresonDevice(0xfa7c, FALLEN_IDENTIFICATION);
  const client = new PulsarAresonHidClient(device);

  const lighting = (await client.readStatus()).lighting!;
  assert.equal(lighting.zone, "Mouse");
  assert.deepEqual(lighting.modes, ["Static", "Breathing single", "Wave", "Neon", "Single color flow", "Breathing random", "Off"]);
  assert.equal(lighting.mode, "Wave");
  assert.equal(lighting.color, "#ff00ff");
  assert.equal(lighting.speed, 8);
  assert.equal(lighting.brightness, 100);

  // Same bytes Fallen's software wrote for Steady green at brightness 6.
  const steady = await client.setLighting({ ...lighting, mode: "Static", color: "#00ff00", brightness: 60 });
  assert.deepEqual([...flash.slice(0xa0, 0xa7)], [0x02, 0x00, 0xff, 0x00, 0xff, 0x96, 0xbf]);
  assert.equal(steady.mode, "Static");
  assert.equal(steady.lightsOffWhileMoving, undefined);

  // Switching mode keeps the slider levels, not the raw bytes.
  const breathing = await client.setLighting({ ...steady, mode: "Breathing single", speed: 6 });
  assert.deepEqual([...flash.slice(0xa0, 0xa7)], [0x01, 0x00, 0xff, 0x00, 0x96, 0x96, 0x29]);
  assert.equal(breathing.speed, 6);
  assert.equal(breathing.brightness, 60);

  await assert.rejects(client.setLighting({ ...breathing, mode: "Spectrum" }));
});

test("only rewrites a corrupt Fallen lighting record from a complete request", async () => {
  const { device, flash } = aresonDevice(0xfa7c, FALLEN_IDENTIFICATION);
  const client = new PulsarAresonHidClient(device);
  await client.readStatus();
  flash[0xa6] ^= 0xff; // break the stored record's checksum
  const corrupt = [...flash.slice(0xa0, 0xa7)];
  const base = { zone: "Mouse", modes: [], color2: null, colorModes: [], dualColorModes: [], reactiveModes: [], speeds: [] };

  await assert.rejects(client.setLighting({ ...base, mode: "Breathing single", color: "#00ff00", speed: 6, brightness: null }), /corrupt/);
  assert.deepEqual([...flash.slice(0xa0, 0xa7)], corrupt);

  const repaired = await client.setLighting({ ...base, mode: "Breathing single", color: "#00ff00", speed: 6, brightness: 60 });
  assert.deepEqual([...flash.slice(0xa0, 0xa7)], [0x01, 0x00, 0xff, 0x00, 0x96, 0x96, 0x29]);
  assert.equal(repaired.mode, "Breathing single");
});

test("leaves lighting alone on a Pulsar X2", async () => {
  const { device } = aresonDevice();
  const client = new PulsarAresonHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.lighting, undefined);
  await assert.rejects(client.setLighting({ zone: "Mouse", modes: [], mode: "Static", color: "#ffffff", color2: null, colorModes: [], dualColorModes: [], reactiveModes: [], speeds: [], speed: null }));
});

test("identifies the Lamzu Atlantis OG by its receiver's CID/MID", async () => {
  const { device, flash } = aresonDevice(0xfa7c, LAMZU_ATLANTIS_RECEIVER_IDENTIFICATION);
  Object.defineProperty(device, "productName", { value: "2.4G Wireless Receiver" });
  const client = new PulsarAresonHidClient(device);

  const status = await client.readStatus();
  assert.equal(status.brand, "Lamzu");
  assert.equal(status.name, "Lamzu Atlantis OG");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.ui?.family, "pulsar");
  assert.match(status.connectionDetail ?? "", /2\.4 GHz receiver · Areson report 8 · CID 0x27 · MID 0x01/);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.lighting, undefined);
  assert.equal(status.sleepTimeout, undefined);
  assert.equal(status.performanceMode, undefined);
  assert.equal(status.ui?.hideSleepCard, true);

  const options = client.getDpiOptions();
  assert.equal(options[0], 50);
  assert.equal(options.at(-1), 26_000);
  assert.equal(await client.setDpi(26_000), 26_000);
  assert.deepEqual([...flash.slice(12, 16)], [...pulsarVgnEncodeDpi(26_000)]);
  await assert.rejects(client.setLighting({ zone: "Mouse", modes: [], mode: "Static", color: "#ffffff", color2: null, colorModes: [], dualColorModes: [], reactiveModes: [], speeds: [], speed: null }));
  await assert.rejects(client.setSleepTimeout(6), /sleep timeout/);
  await assert.rejects(client.setPerformanceMode(true), /performance mode/);
});

test("identifies the Lamzu Atlantis OG over its cable", async () => {
  const { device } = aresonDevice(0xfa7b, LAMZU_ATLANTIS_CABLE_IDENTIFICATION);
  Object.defineProperty(device, "productName", { value: "2.4G Dual Mode Mouse" });
  const client = new PulsarAresonHidClient(device);

  const status = await client.readStatus();
  assert.equal(status.brand, "Lamzu");
  assert.equal(status.name, "Lamzu Atlantis OG");
  assert.equal(status.connectionType, "Wired");
  assert.match(status.connectionDetail ?? "", /^USB · Areson report 8 · CID 0x27 · MID 0x01/);
  assert.equal(client.getDpiOptions()[0], 50);
  assert.equal(client.getDpiOptions().at(-1), 26_000);
});

test("reads and edits the Lamzu Atlantis OG's onboard DPI stages, active index, count and colours", async () => {
  const { device, flash } = aresonDevice(0xfa7c, LAMZU_ATLANTIS_RECEIVER_IDENTIFICATION);
  const checked = (address: number, value: number) => flash.set([value, (0x55 - value) & 0xff], address);
  checked(2, 5); // 5 DPI stages
  checked(4, 1); // stage 2 active (1000 DPI)
  const stages = [400, 1000, 1600, 3200, 6400];
  stages.forEach((dpi, index) => flash.set(pulsarVgnEncodeDpi(dpi), 12 + index * 4));
  const colors: Array<[number, number, number]> = [
    [0xff, 0x00, 0x00],
    [0x00, 0xff, 0xff],
    [0x00, 0xff, 0x00],
    [0xff, 0xff, 0xff],
    [0xff, 0xff, 0x00],
  ];
  colors.forEach(([r, g, b], index) => {
    flash.set([r, g, b, (0x55 - r - g - b) & 0xff], 44 + index * 4);
  });

  const client = new PulsarAresonHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.dpi, 1000);
  assert.deepEqual(status.dpiStages, [400, 1000, 1600, 3200, 6400]);
  assert.equal(status.activeDpiStage, 1);
  assert.deepEqual(status.dpiStageColors, ["#ff0000", "#00ffff", "#00ff00", "#ffffff", "#ffff00"]);
  assert.deepEqual(status.ui?.dpiStageEditor, {
    maxStages: 5,
    countEditable: true,
    minDpi: 50,
    maxDpi: 26_000,
    stepDpi: 50,
  });

  // Editing stage 2 writes only slot 1 without touching stage 1.
  assert.equal(await client.setDpiStageValue(1, 300), 300);
  assert.deepEqual([...flash.slice(12, 16)], [...pulsarVgnEncodeDpi(400)]);
  assert.deepEqual([...flash.slice(16, 20)], [...pulsarVgnEncodeDpi(300)]);

  // Switching active stage writes FLASH.currentDpi without overwriting stage values.
  assert.equal(await client.setActiveDpiStage(0), 0);
  assert.equal(flash[4], 0);
  assert.equal(flash[5], 0x55);
  assert.equal((await client.readStatus()).dpi, 400);

  // Updating a stage colour preserves the 0x55 checksum.
  assert.equal(await client.setDpiStageColor(0, "#112233"), "#112233");
  assert.deepEqual([...flash.slice(44, 48)], [0x11, 0x22, 0x33, (0x55 - 0x11 - 0x22 - 0x33) & 0xff]);

  // Shrinking stage count below the active index clamps the active stage.
  assert.equal(await client.setActiveDpiStage(4), 4);
  assert.equal(await client.setDpiStageCount(3), 3);
  assert.equal(flash[2], 3);
  assert.equal(flash[4], 2);
  const after = await client.readStatus();
  assert.deepEqual(after.dpiStages, [400, 300, 1600]);
  assert.equal(after.activeDpiStage, 2);
});

test("resolves device identity before Lamzu capability checks when called right after open()", async () => {
  const { device, flash, commands } = aresonDevice(0xfa7c, LAMZU_ATLANTIS_RECEIVER_IDENTIFICATION);
  const client = new PulsarAresonHidClient(device);
  await client.open();

  // Unsupported controls reject without writing flash even before readStatus().
  await assert.rejects(client.setSleepTimeout(6), /sleep timeout/);
  await assert.rejects(client.setPerformanceMode(true), /performance mode/);
  assert.equal(commands.includes(0x07), false);

  // Stage setters work directly after open() on a fresh client too.
  const fresh = aresonDevice(0xfa7c, LAMZU_ATLANTIS_RECEIVER_IDENTIFICATION);
  const freshClient = new PulsarAresonHidClient(fresh.device);
  await freshClient.open();
  assert.equal(await freshClient.setDpiStageValue(1, 26_000), 26_000);
  assert.deepEqual([...fresh.flash.slice(16, 20)], [...pulsarVgnEncodeDpi(26_000)]);

  // Pulsar X2 keeps delegating sleep/performance setters directly after open().
  const pulsar = aresonDevice(0xfa7c);
  const pulsarClient = new PulsarAresonHidClient(pulsar.device);
  await pulsarClient.open();
  assert.equal(await pulsarClient.setSleepTimeout(6), 6);
  assert.equal(await pulsarClient.setPerformanceMode(true), true);
  assert.equal(flash[0xb5], 0);
});

test("reads, writes, verifies and clears Lamzu Atlantis OG onboard macros", async () => {
  const { device, flash } = aresonDevice(0xfa7c, LAMZU_ATLANTIS_RECEIVER_IDENTIFICATION);
  // Captured Slot 3 (Back, 0x0780) written by LAMZU Gaming Mouse v1.0:
  // name "1", 8 events (A down 50ms, A up 0ms, Left down 30ms, Left up 0ms,
  // Right down/up 0ms, Middle down/up 0ms), checksum 0xcd.
  const capturedSlot3 = [
    0x02, 0x31, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x08,
    0x81, 0x04, 0x00, 0x00, 0x32,
    0x41, 0x04, 0x00, 0x00, 0x00,
    0x84, 0x01, 0x00, 0x00, 0x1e,
    0x44, 0x01, 0x00, 0x00, 0x00,
    0x84, 0x02, 0x00, 0x00, 0x00,
    0x44, 0x02, 0x00, 0x00, 0x00,
    0x84, 0x04, 0x00, 0x00, 0x00,
    0x44, 0x04, 0x00, 0x00, 0x00,
    0xcd, 0x00, 0x00, 0x00,
  ];
  flash.set(capturedSlot3, 0x0780);
  flash.set([0x06, 0x03, 0x03, 0x49], 0x6c); // Back -> slot 3, repeat 3
  // Leftover bytes in Slot 4 (Forward) while 0x70 is still bound to Forward:
  // getMacros() must ignore unbound leftover slots.
  flash.set(capturedSlot3, 0x0900);

  const client = new PulsarAresonHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.ui?.aresonMacros, true);
  assert.equal(status.buttonMappings?.Back, "Macro");
  assert.equal(status.buttonMappings?.Forward, "Forward");
  assert.equal(status.buttonMappings?.Left, "Left Click");

  const macros = await client.getMacros();
  assert.equal(macros.length, 6);
  assert.equal(macros[0], null);
  assert.equal(macros[4], null);
  assert.deepEqual(macros[3], {
    name: "1",
    repeat: 3,
    events: [
      { kind: "key", code: 0x04, press: true, delayMs: 50 },
      { kind: "key", code: 0x04, press: false, delayMs: 0 },
      { kind: "mouse", code: 0x01, press: true, delayMs: 30 },
      { kind: "mouse", code: 0x01, press: false, delayMs: 0 },
      { kind: "mouse", code: 0x02, press: true, delayMs: 0 },
      { kind: "mouse", code: 0x02, press: false, delayMs: 0 },
      { kind: "mouse", code: 0x04, press: true, delayMs: 0 },
      { kind: "mouse", code: 0x04, press: false, delayMs: 0 },
    ],
  });

  // Hold (0xfe) and toggle (0xff) repeat codes decode from the button record.
  flash.set([0x06, 0x03, 0xfe, 0x4e], 0x6c);
  assert.equal((await client.getMacros())[3]?.repeat, "hold");
  flash.set([0x06, 0x03, 0xff, 0x4d], 0x6c);
  assert.equal((await client.getMacros())[3]?.repeat, "toggle");

  // Writing a macro to Forward writes slot 4 (0x0900) and binds 0x70, preserving 0 ms delays.
  await client.setMacro("Forward", {
    name: "CtrlC",
    repeat: "hold",
    events: [
      { kind: "modifier", code: 0x01, press: true, delayMs: 10 },
      { kind: "key", code: 0x06, press: true, delayMs: 0 },
      { kind: "key", code: 0x06, press: false, delayMs: 0 },
      { kind: "modifier", code: 0x01, press: false, delayMs: 0 },
    ],
  });
  assert.deepEqual([...flash.slice(0x70, 0x74)], [0x06, 0x04, 0xfe, 0x4d]);
  const updated = await client.getMacros();
  assert.equal(updated[4]?.name, "CtrlC");
  assert.equal(updated[4]?.repeat, "hold");
  assert.equal(updated[4]?.events.length, 4);
  assert.equal(updated[4]?.events[1]?.delayMs, 0);

  // Never allow replacing the only Left Click button with a macro.
  await assert.rejects(client.setMacro("Left", {
    name: "Bad",
    repeat: 1,
    events: [{ kind: "key", code: 0x04, press: true, delayMs: 10 }],
  }), /Left Click/);

  // Empty macro and unknown buttons are rejected.
  await assert.rejects(client.setMacro("Forward", { name: "Empty", repeat: 1, events: [] }), /clearMacro/);
  await assert.rejects(client.setMacro("Side9", {
    name: "Bad",
    repeat: 1,
    events: [{ kind: "key", code: 0x04, press: true, delayMs: 10 }],
  }), /Unknown button/);

  // Clearing writes the 40-byte checksummed empty record (count=0, checksum=0x55)
  // so getMacros returns null for that slot.
  await client.clearMacro("Forward");
  assert.equal(flash.slice(0x0900, 0x0920).every((byte) => byte === 0), true);
  assert.equal(flash[0x0920], 0x55);
  assert.equal(flash.slice(0x0921, 0x0928).every((byte) => byte === 0), true);
  assert.equal((await client.getMacros())[4], null);
});

test("restores both binding and macro body when binding verification fails after commit", async () => {
  const { device, flash } = aresonDevice(0xfa7c, LAMZU_ATLANTIS_RECEIVER_IDENTIFICATION);
  const originalBinding = [...flash.slice(0x70, 0x74)]; // Forward: 01 10 00 44
  const originalBody = [...flash.slice(0x0900, 0x0900 + 0x0180)];
  const send = device.sendFeatureReport.bind(device);
  let sawBindingWrite = false;
  let failedReadbackOnce = false;
  Object.defineProperty(device, "sendFeatureReport", {
    value: async (reportId: number, data: Uint8Array) => {
      const address = (data[2]! << 8) | data[3]!;
      if (data[0] === 0x07 && address === 0x70) sawBindingWrite = true;
      if (sawBindingWrite && !failedReadbackOnce && data[0] === 0x08 && address === 0x70) {
        failedReadbackOnce = true;
        throw new Error("Simulated binding readback failure");
      }
      await send(reportId, data);
    },
  });

  const client = new PulsarAresonHidClient(device);
  await assert.rejects(client.setMacro("Forward", {
    name: "Broken",
    repeat: "toggle",
    events: [{ kind: "key", code: 0x04, press: true, delayMs: 0 }],
  }), /Simulated binding readback failure/);

  assert.equal(failedReadbackOnce, true);
  assert.deepEqual([...flash.slice(0x70, 0x74)], originalBinding);
  assert.deepEqual([...flash.slice(0x0900, 0x0900 + 0x0180)], originalBody);
});

test("rejects onboard macros on Pulsar X2 and Fallen Pantera Pro without writing flash", async () => {
  for (const id of [[0x01, ...new Array<number>(15).fill(0)], FALLEN_IDENTIFICATION]) {
    const { device, commands } = aresonDevice(0xfa7c, id);
    const client = new PulsarAresonHidClient(device);
    await client.open();
    await assert.rejects(client.getMacros(), /onboard macros/);
    await assert.rejects(client.setMacro("Back", {
      name: "Test",
      repeat: 1,
      events: [{ kind: "key", code: 0x04, press: true, delayMs: 10 }],
    }), /onboard macros/);
    await assert.rejects(client.clearMacro("Back"), /onboard macros/);
    assert.equal(commands.includes(0x07), false);
  }
});

test("identifies the ARDOR GAMING Ulta by CID/MID with lighting, 6 DPI stages, and macros", async () => {
  // CID 0x08 at byte 9, MID 0x07 at byte 10 (from ARDOR GAMING Ulta Cfg.ini [DEV_1]).
  const ardorId = [0x01, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x08, 0x07, 0x00, 0x00, 0x00, 0x00, 0x34];
  const { device, flash } = aresonDevice(0xfa7c, ardorId);
  flash.set([6, (0x55 - 6) & 0xff], 2); // 6 DPI stages
  [400, 800, 1600, 2400, 3200, 6400].forEach((dpi, i) => flash.set(pulsarVgnEncodeDpi(dpi), 12 + i * 4));
  Object.defineProperty(device, "productName", { value: "2.4G Wireless Receiver" });
  const client = new PulsarAresonHidClient(device);

  const status = await client.readStatus();
  assert.equal(status.brand, "ARDOR GAMING");
  assert.equal(status.name, "ARDOR GAMING Ulta");
  assert.equal(status.connectionType, "Wireless");
  assert.match(status.connectionDetail ?? "", /2\.4 GHz receiver · Areson report 8 · CID 0x08 · MID 0x07/);
  assert.equal(status.ui?.dpiStageEditor?.maxStages, 6);
  assert.equal(status.ui?.dpiStageEditor?.minDpi, 50);
  assert.equal(status.ui?.dpiStageEditor?.maxDpi, 26_000);
  assert.equal(status.ui?.aresonMacros, true);
  assert.equal(status.ui?.hideSleepCard, undefined);
  assert.ok(status.lighting);
  assert.deepEqual(status.lighting.modes, ["Static", "Breathing single", "Wave", "Neon", "Single color flow", "Breathing random", "Off"]);

  const steady = await client.setLighting({ ...status.lighting, mode: "Static", color: "#00ff00", brightness: 60 });
  assert.deepEqual([...flash.slice(0xa0, 0xa7)], [0x02, 0x00, 0xff, 0x00, 0xff, 0x96, 0xbf]);
  assert.equal(steady.mode, "Static");
  assert.equal(steady.lightsOffWhileMoving, false);

  assert.equal(status.lighting.lightsOffWhileMoving, false);
  assert.equal(await client.setLightsOffWhileMoving(true), true);
  assert.deepEqual([...flash.slice(0xb3, 0xb5)], [0x01, 0x54]);
  assert.equal((await client.readStatus()).lighting?.lightsOffWhileMoving, true);
  // Even if the device flash changes without a fresh readStatus, setLighting reads the live flag.
  flash.set([0x00, 0x55], 0xb3);
  const afterExternalChange = await client.setLighting({ ...steady, brightness: 80 });
  assert.equal(afterExternalChange.lightsOffWhileMoving, false);
  flash.set([0x01, 0x54], 0xb3);
  const afterToggle = await client.setLighting({ ...steady, brightness: 80 });
  assert.equal(afterToggle.lightsOffWhileMoving, true);
  assert.equal(await client.setLightsOffWhileMoving(false), false);
  assert.deepEqual([...flash.slice(0xb3, 0xb5)], [0x00, 0x55]);
});
