import assert from "node:assert/strict";
import test from "node:test";

import { HuaweiHidClient } from "./hid.ts";

function collection(usagePage: number, usage: number, reportId: number, size = 64): HIDCollectionInfo {
  const report = { reportId, items: [{ reportSize: 8, reportCount: size }] };
  return {
    usagePage,
    usage,
    type: 1,
    children: [],
    inputReports: [report],
    outputReports: [report],
    featureReports: [],
  } as unknown as HIDCollectionInfo;
}

// Simulated mouse that answers like the real one.
class FakeMouse {
  vendorId = 0x12d1;
  productName = "HUAWEI Wireless Mouse GT";
  opened = false;
  collections: HIDCollectionInfo[];
  productId: number;
  readonly reportId: number;
  readonly size: number;

  sent: Uint8Array[] = [];
  silent = new Set<number>();
  ignoreButtonWrites = false;
  ignoreReset = false;
  stages = [4, 8, 16, 32, 76];
  activeStage = 2;
  rateIndex = 0;
  battery = 64;
  lighting = [0x00, 100, 2, 0, 0x00, 0x5a, 0xff, 0x00, 0x5a, 0xff, 0, 0, 0, 0x77, 0];
  actions = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  parameters = new Array<number>(21).fill(0);
  stores: number[][] = [];

  private listeners = new Set<(event: HIDInputReportEvent) => void>();

  constructor(productId: number) {
    this.productId = productId;
    const bluetooth = productId === 0x10b1;
    this.reportId = bluetooth ? 4 : 0;
    this.size = bluetooth ? 20 : 64;
    this.collections = [
      collection(0x0001, 0x0002, bluetooth ? 1 : 0, 7),
      collection(bluetooth ? 0xff05 : 0xff00, 0x0001, this.reportId, this.size),
    ];
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  addEventListener(_type: string, listener: (event: HIDInputReportEvent) => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: string, listener: (event: HIDInputReportEvent) => void): void {
    this.listeners.delete(listener);
  }

  async sendReport(reportId: number, data: BufferSource): Promise<void> {
    const bytes = new Uint8Array(data as ArrayBuffer);
    assert.equal(reportId, this.reportId);
    assert.equal(bytes.length, this.size);
    this.sent.push(bytes);
    const answer = this.answer(bytes);
    if (!answer || this.silent.has(bytes[1])) return;
    queueMicrotask(() => {
      for (const listener of [...this.listeners]) {
        listener({ reportId: this.reportId, data: new DataView(answer.buffer) } as unknown as HIDInputReportEvent);
      }
    });
  }

  private reply(direction: number, command: number, payload: number[]): Uint8Array {
    // Bluetooth cuts long replies to 20 bytes.
    const data = new Uint8Array(Math.max(64, payload.length + 4));
    data.set([direction, command, payload.length, 0, ...payload]);
    return data.slice(0, this.size);
  }

  private ack(command: number): Uint8Array {
    return this.reply(0x40, command, [0xec, 0xac]);
  }

  private answer(data: Uint8Array): Uint8Array | null {
    const [direction, command] = data;
    const payload = [...data.subarray(4, 4 + data[2])];
    if (direction === 0xc0) {
      switch (command) {
        case 0x00: {
          assert.deepEqual(payload, [0x27, 0x34, 0x42, 0x51]);
          const body = new Array<number>(24).fill(0);
          body.splice(0, 4, 1, 0, 2, 3);
          body[7] = this.rateIndex;
          body[9] = this.activeStage;
          body.splice(10, 5, ...this.stages);
          body.splice(16, 8, 1, 1, 0, 0, 2, 0, 0, 1);
          return this.reply(0xc0, 0, body);
        }
        case 0x01: return this.reply(0xc0, 1, this.lighting);
        case 0x02: return this.reply(0xc0, 2, [...this.actions, 0, 0, 0, 0, 0, 0, 0]);
        case 0x04: return this.reply(0xc0, 4, this.parameters);
        case 0x0a: return this.reply(0xc0, 0x0a, [0, 0, 0, 0, 0, 0, this.battery, 0]);
        default: return this.reply(0xc0, command, [0xec, 0xfa, 0]).fill(3, 2, 3);
      }
    }
    switch (command) {
      case 0x06:
        this.activeStage = payload[0];
        if (payload[1] === 1) this.stages = payload.slice(2, 7);
        return this.ack(command);
      case 0x04:
        this.rateIndex = payload[0];
        return this.ack(command);
      case 0x10:
        this.lighting = payload.slice(0, 15);
        return this.ack(command);
      case 0x1a: {
        if (this.ignoreButtonWrites) return this.ack(command);
        const index = payload[0] - 1;
        this.actions[index] = payload[1];
        this.parameters.splice(index * 3, 3, payload[4], payload[5], payload[6]);
        return this.ack(command);
      }
      case 0x60:
        this.stores.push(payload);
        return this.ack(command);
      case 0x62:
        if (this.ignoreReset) return this.ack(command);
        this.actions.fill(0xff);
        this.stages = [4, 8, 16, 32, 76];
        this.activeStage = 2;
        this.rateIndex = 0;
        this.lighting = [0x04, 100, 2, 0, 0x00, 0x5a, 0xff, 0x00, 0x5a, 0xff, 0x00, 0x5a, 0xff, 0x77, 0];
        return this.ack(command);
      default:
        return null;
    }
  }
}

function client(mouse: FakeMouse): HuaweiHidClient {
  return new HuaweiHidClient(mouse as unknown as HIDDevice);
}

test("claims only the vendor collection of the three HUAWEI interfaces", () => {
  for (const productId of [0x10a8, 0x10b0, 0x10b1]) {
    assert.ok(HuaweiHidClient.isSupported(new FakeMouse(productId) as unknown as HIDDevice));
  }
  const other = new FakeMouse(0x10b0);
  other.collections = [collection(0x0001, 0x0002, 0)];
  assert.ok(!HuaweiHidClient.isSupported(other as unknown as HIDDevice));
  const modem = new FakeMouse(0x10b0);
  (modem as { productId: number }).productId = 0x1506;
  assert.ok(!HuaweiHidClient.isSupported(modem as unknown as HIDDevice));
  const wrongPage = new FakeMouse(0x10b1);
  wrongPage.collections = [collection(0xff00, 1, 4)];
  assert.ok(!HuaweiHidClient.isSupported(wrongPage as unknown as HIDDevice));
});

test("reads the cable status", async () => {
  const mouse = new FakeMouse(0x10b0);
  const status = await client(mouse).readStatus();
  assert.equal(status.brand, "HUAWEI");
  assert.equal(status.name, "Wireless Mouse GT");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.ui?.settingsReady, true);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 7600]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.batteryPercent, 64);
  assert.deepEqual(status.firmware, ["1.1.0.0", "2.0.0.1"]);
  assert.equal(status.lighting?.mode, "Static");
  assert.equal(status.lighting?.color, "#005aff");
  assert.equal(status.lighting?.brightness, 100);
  assert.equal(status.lighting?.speed, 3);
  assert.equal(status.lightingZones?.[1].mode, "Static");
  assert.deepEqual(status.buttonMappings, {
    Left: "Left click",
    Right: "Right click",
    Middle: "Middle click",
    Back: "Back",
    Forward: "Forward",
    "DPI up": "DPI up",
    "DPI down": "DPI down",
  });
  assert.equal(status.fixedButtons, undefined);
});

test("Bluetooth uses report 4 with 20-byte reports and hides the polling rate", async () => {
  const mouse = new FakeMouse(0x10b1);
  const huawei = client(mouse);
  const status = await huawei.readStatus();
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "Bluetooth");
  assert.equal(status.ui?.hidePollingCard, true);
  assert.equal(status.ui?.statusNote, undefined);
  assert.equal(status.pollingRateHz, 0);
  assert.deepEqual(status.supportedPollingRates, []);
  assert.deepEqual(status.firmware, ["1.0.2.3"]);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 7600]);
  assert.equal(status.lighting?.mode, "Static");
  assert.equal(status.batteryPercent, 64);
  const before = mouse.sent.length;
  await assert.rejects(huawei.setPollingRate(500), /no polling rate setting/);
  assert.equal(mouse.sent.length, before);
});

test("Linux's Bluetooth mouse with ids 0:0 is claimed by name and stores under 0x10B1", async () => {
  const mouse = new FakeMouse(0x10b1);
  mouse.vendorId = 0;
  mouse.productId = 0;
  assert.ok(HuaweiHidClient.isSupported(mouse as unknown as HIDDevice));
  await client(mouse).setActiveDpiStage(0);
  assert.deepEqual(mouse.stores, [[0xb1, 0x10, 1, 0, 0, 0, 0]]);
  mouse.productName = "Other Mouse";
  assert.ok(!HuaweiHidClient.isSupported(mouse as unknown as HIDDevice));
});

test("the cut-short button parameters over Bluetooth leave the last buttons readable unless remapped", async () => {
  const mouse = new FakeMouse(0x10b1);
  const huawei = client(mouse);
  await huawei.setButtonMapping("Back", "Middle click");
  await huawei.setButtonMapping("DPI down", "Back");
  const status = await huawei.readStatus();
  assert.equal(status.buttonMappings?.Back, "Middle click");
  assert.equal(status.buttonMappings?.["DPI up"], "DPI up");
  assert.equal(status.buttonMappings?.["DPI down"], "Unknown (0x40)");
  assert.deepEqual(status.fixedButtons, ["DPI down"]);
});

test("a silent mouse degrades to an identity-only status", async () => {
  const mouse = new FakeMouse(0x10b1);
  mouse.silent.add(0x00);
  const status = await client(mouse).readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.batteryPercent, null);
});

test("DPI writes keep the other stages, store the settings and read back", async () => {
  const mouse = new FakeMouse(0x10b0);
  const huawei = client(mouse);
  assert.deepEqual(await huawei.setDpiStageValue(4, 16000), [400, 800, 1600, 3200, 16000]);
  assert.deepEqual(mouse.stages, [4, 8, 16, 32, 160]);
  assert.deepEqual(mouse.stores, [[0xb0, 0x10, 1, 0, 0, 0, 0]]);
  assert.equal(await huawei.setDpi(1700), 1700);
  assert.deepEqual(mouse.stages, [4, 8, 17, 32, 160]);
  assert.equal(await huawei.setActiveDpiStage(0), 0);
  assert.equal(mouse.activeStage, 0);
  assert.deepEqual(mouse.stages, [4, 8, 17, 32, 160]);
  await assert.rejects(huawei.setDpi(1650), RangeError);
});

test("polling writes on the cable store and read back", async () => {
  const mouse = new FakeMouse(0x10a8);
  assert.equal(await client(mouse).setPollingRate(250), 250);
  assert.equal(mouse.rateIndex, 2);
});

test("lighting off and back on keeps colours, and the outline toggles alone", async () => {
  const mouse = new FakeMouse(0x10b1);
  const huawei = client(mouse);
  const [main, outline] = await huawei.readLighting();
  await huawei.setLighting({ ...main, mode: "Off" });
  assert.equal(mouse.lighting[0], 6);
  const lit = await huawei.setLighting({ ...main, mode: "Breathing dual", color: "#ff0000", color2: "#00ff00", speed: 5, brightness: 50 });
  assert.equal(lit.mode, "Breathing dual");
  assert.deepEqual(mouse.lighting.slice(0, 10), [1, 50, 4, 0, 0xff, 0, 0, 0, 0xff, 0]);
  assert.equal(mouse.lighting[13], 0x77);
  const dark = await huawei.setLighting({ ...outline, mode: "Off" });
  assert.equal(dark.mode, "Off");
  assert.equal(mouse.lighting[13], 0x55);
  assert.equal(mouse.lighting[0], 1);
  assert.deepEqual(mouse.stores.map((store) => store[3]), [1, 1, 1]);
  const fixed = await huawei.setLighting({ ...main, mode: "Static", color: "#ff0000", color2: "#00ff00" });
  assert.ok(fixed.dualColorModes.includes("Static"));
  assert.deepEqual(mouse.lighting.slice(4, 10), [0xff, 0, 0, 0, 0xff, 0]);
  await huawei.setLighting({ ...main, mode: "Single color flow", color: "#123456" });
  assert.equal(mouse.lighting[0], 3);
  assert.equal(mouse.lighting[14], 1);
});

test("button mappings write the vendor layout and restore factory functions", async () => {
  const mouse = new FakeMouse(0x10b0);
  const huawei = client(mouse);
  await huawei.setButtonMapping("Back", "Middle click");
  assert.equal(mouse.actions[3], 0x40);
  assert.deepEqual(mouse.parameters.slice(9, 12), [0, 3, 0]);
  await huawei.setButtonMapping("Forward", "DPI up");
  assert.equal(mouse.actions[4], 0x42);
  let status = await huawei.readStatus();
  assert.equal(status.buttonMappings?.Back, "Middle click");
  assert.equal(status.buttonMappings?.Forward, "DPI up");
  mouse.actions[5] = 4;
  status = await huawei.readStatus();
  assert.equal(status.buttonMappings?.["DPI up"], "Macro 4");
  assert.deepEqual(status.fixedButtons, ["DPI up"]);
  await huawei.resetButtonMappings();
  assert.deepEqual(mouse.actions, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  assert.deepEqual(mouse.stores.at(-1), [0xb0, 0x10, 0, 0, 1, 0, 0]);
  await assert.rejects(huawei.setButtonMapping("Wheel", "Back"), /Unknown/);
  await assert.rejects(huawei.setButtonMapping("Back", "Macro 4"), /Unknown/);
});

test("concurrent stage edits are applied one after the other", async () => {
  const mouse = new FakeMouse(0x10b0);
  const huawei = client(mouse);
  await Promise.all([huawei.setDpiStageValue(0, 500), huawei.setDpiStageValue(4, 9000)]);
  assert.deepEqual(mouse.stages, [5, 8, 16, 32, 90]);
});

test("a button write the mouse ignores is reported", async () => {
  const mouse = new FakeMouse(0x10a8);
  mouse.ignoreButtonWrites = true;
  await assert.rejects(client(mouse).setButtonMapping("Back", "Middle click"), /kept Back on Back instead of Middle click/);
});

test("a factory reset is read back", async () => {
  const mouse = new FakeMouse(0x10a8);
  mouse.actions[2] = 0x40;
  mouse.parameters.splice(6, 3, 0, 4, 0);
  mouse.stages = [5, 10, 20, 30, 60];
  mouse.rateIndex = 2;
  await client(mouse).resetProfile();
  assert.deepEqual(mouse.actions, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  assert.deepEqual(mouse.stages, [4, 8, 16, 32, 76]);
});

test("a factory reset the mouse ignores is reported", async () => {
  const mouse = new FakeMouse(0x10a8);
  mouse.ignoreReset = true;
  mouse.stages = [5, 10, 20, 30, 60];
  mouse.lighting = [0x04, 100, 2, 0, 0x00, 0x5a, 0xff, 0x00, 0x5a, 0xff, 0x00, 0x5a, 0xff, 0x55, 0];
  await assert.rejects(client(mouse).resetProfile(), /kept its DPI stages, outline/);
});
