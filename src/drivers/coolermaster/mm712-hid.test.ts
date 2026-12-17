import assert from "node:assert/strict";
import test from "node:test";

import {
  MM712_DONGLE_PRODUCT_ID,
  MM712_VENDOR_ID,
  MM712_WIRED_PRODUCT_ID,
  mm712DecodeButtons,
  mm712DecodePerformance,
  mm712DecodeStatus,
  mm712UpdatePerformance,
  mm712WriteBlockRequests,
} from "@openmouse/protocol/coolermaster/mm712";
import { SUPPORTED_HID_FILTERS } from "../vendors.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { CoolerMasterMm712HidClient } from "./mm712-hid.ts";

const hex = (text: string): Uint8Array => Uint8Array.from(text.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));

/** Default settings block: stages 2 and 4 of 7 enabled, stage 4 active. */
const PERFORMANCE = hex(
  "0403ff01000001040006070f2c01000a90019001" + "20032003b004b00440064006800c800c401f401f384a384a"
  + "ffff000000ffff00ff00ff0000ffffff8000ff" + "00".repeat(13),
);
const BUTTONS = hex("01a500a600a700a900aa00fd15ad01adff0000" + "0000fe00fd2afd200000ad01adff");

interface Profile { performance: Uint8Array; buttons: Uint8Array; effects: number[][]; mode: number }

const factoryProfile = (): Profile => ({
  performance: new Uint8Array(PERFORMANCE),
  buttons: new Uint8Array(BUTTONS),
  effects: [[0x06, 0xff, 2, 0xff, 0x00, 0xff], [0x07, 0xff, 0, 0xff, 0x80, 0x00], [0xff, 0xff, 0, 0xff, 0xff, 0xff]],
  mode: 1,
});

/** An MM712 with the documented live/stored split: only a commit survives `reload`. */
class FakeMm712 {
  vendorId = MM712_VENDOR_ID;
  productName = "Cooler Master Mice Dongle";
  opened = false;
  /** A silent interface: the dongle's second vendor collection. */
  silent = false;
  /** Lose the write of this performance page. */
  dropPage: number | null = null;
  /** Runs before each request is handled, e.g. to press the profile button. */
  onRequest: ((request: string) => void) | null = null;
  /** Requests whose effect or whose answer gets lost. */
  ignore: RegExp | null = null;
  mute: RegExp | null = null;
  readonly sent: string[] = [];
  readonly collections = [{ usagePage: 0xff0a, usage: 0x01, children: [], inputReports: [], outputReports: [], featureReports: [] }];
  readonly size: number;
  active = 0;
  stored = Array.from({ length: 5 }, factoryProfile);
  live = structuredClone(this.stored[0]!);
  debounce = 3;
  private readonly listeners = new Set<(event: HIDInputReportEvent) => void>();

  constructor(readonly productId: number) {
    this.size = productId === MM712_DONGLE_PRODUCT_ID ? 32 : 64;
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }
  addEventListener(_type: string, listener: (event: HIDInputReportEvent) => void): void { this.listeners.add(listener); }
  removeEventListener(_type: string, listener: (event: HIDInputReportEvent) => void): void { this.listeners.delete(listener); }

  reload(): void { this.live = structuredClone(this.stored[this.active]!); }

  async sendReport(reportId: number, data: BufferSource): Promise<void> {
    assert.equal(reportId, 0);
    const request = new Uint8Array(data as ArrayBuffer);
    assert.equal(request.length, this.size);
    const text = Buffer.from(request).toString("hex").replace(/(00)+$/, "");
    this.sent.push(text);
    this.onRequest?.(text);
    if (this.silent) return;
    if (this.ignore?.test(text)) return this.emit(Uint8Array.from(request, (byte, index) => (index === 0 ? byte + 1 : byte)));
    const [command, page, sub, a, b, c] = request as unknown as number[];
    const reply = new Uint8Array(request);
    reply[0] = command! + 1;
    const block = command === 0x4a ? this.live.performance : this.live.buttons;
    const chunk = this.size - (this.size === 32 ? 13 : 3);

    if (command === 0x46) return this.emitStatus();
    if ((command === 0x4a || command === 0x48) && sub === 1) {
      const pages = Math.ceil(block.length / chunk);
      reply.fill(0);
      reply.set([command + 1, a === 0 ? 0x80 | pages : a!, 1]);
      reply.set(block.subarray(a! * chunk, (a! + 1) * chunk), 3);
    } else if (command === 0x4a && sub === 2) {
      const index = page! & 0x80 ? 0 : page!;
      if (index !== this.dropPage) block.set(request.subarray(3, 3 + Math.min(chunk, block.length - index * chunk)), index * chunk);
    } else if (command === 0x48 && sub === 4) {
      block.set([b!, c!], 1 + a! * 2);
    } else if (command === 0x44) {
      if (sub === 1) { this.active = a!; this.reload(); }
      reply[3] = this.active;
    } else if (command === 0x5c) {
      if (sub === 2) this.debounce = a!;
      reply[3] = this.debounce;
    } else if (command === 0x4c) {
      if (sub === 3) reply.set(this.live.effects[a!] ?? [6, 0xb2, 2, 0, 0, 0], 3);
      if (sub === 4) this.live.effects[a!] = [...request.subarray(4, 10)];
      if (sub === 7) reply[3] = this.live.mode;
      if (sub === 8) this.live.mode = a!;
    } else if (command === 0x54) {
      this.stored[this.active] = structuredClone(this.live);
    }
    // The real mouse interleaves its own status reports with replies.
    this.emitStatus();
    if (!this.mute?.test(text)) this.emit(reply);
  }

  pressProfileButton(profile: number): void {
    this.active = profile;
    this.reload();
  }

  private emitStatus(): void {
    const wireless = this.size === 32;
    const status = new Uint8Array(this.size);
    status.set([0x47, 0x81, 0x50, 0x03, 0, 0, 0xf2, 0x9b, 0x1e, 0, 42, wireless ? 0 : 1, wireless ? 1 : 0,
      this.active, this.live.performance[1]!, 0xff, this.live.mode, 7]);
    this.emit(status);
  }

  private emit(report: Uint8Array): void {
    for (const listener of this.listeners) listener({ reportId: 0, data: new DataView(report.buffer) } as HIDInputReportEvent);
  }
}

const clientFor = (fake: FakeMm712): CoolerMasterMm712HidClient => new CoolerMasterMm712HidClient(fake as unknown as HIDDevice);
const COMMIT = "548101";

test("MM712 decodes reports captured from a real mouse", () => {
  const dongle = mm712DecodeStatus(hex("478150030000f29b1e001900010003ff01070000000000000000000000000000"));
  assert.deepEqual(dongle, { batteryPercent: 25, charging: false, wireless: true, profile: 0, activeDpiStage: 3, lightingMode: 1 });
  const cable = mm712DecodeStatus(hex("478150030000f29b1e002a01000003ff0107" + "00".repeat(46)));
  assert.equal(cable.charging, true);
  assert.equal(cable.wireless, false);

  const performance = mm712DecodePerformance(PERFORMANCE);
  assert.deepEqual(performance.stages.map(({ x }) => x), [400, 800, 1200, 1600, 3200, 8000, 19000]);
  assert.deepEqual(performance.enabledStages, [1, 3]);
  assert.equal(performance.pollingRateHz, 1000);
  assert.equal(performance.sleepTimeout, 300);
  assert.equal(mm712DecodeButtons(BUTTONS).comboButton, "Middle");
});

test("MM712 writes the same polling-rate packets as the vendor software", () => {
  const block = mm712UpdatePerformance(PERFORMANCE, { pollingRateHz: 500 });
  const pages = mm712WriteBlockRequests(64, 0x4a, block).map((page) => Buffer.from(page).toString("hex"));
  assert.deepEqual(pages, [
    "4a82020403ff01000001030006070f2c01000a9001900120032003b004b00440064006800c800c401f401f384a384affff000000ffff00ff00ff0000ffffff80",
    "4a010200ff" + "00".repeat(59),
  ]);
  assert.equal(mm712WriteBlockRequests(32, 0x4a, block).length, 4);
});

for (const [label, productId] of [["dongle", MM712_DONGLE_PRODUCT_ID], ["cable", MM712_WIRED_PRODUCT_ID]] as const) {
  test(`MM712 reads its status over the ${label}`, async () => {
    const status = await clientFor(new FakeMm712(productId)).readStatus();
    assert.equal(status.name, "Cooler Master MM712");
    assert.equal(status.batteryPercent, 42);
    assert.equal(status.batteryState, label === "dongle" ? "Discharging" : "Charging");
    assert.equal(status.connectionType, label === "dongle" ? "Wireless" : "Wired");
    assert.deepEqual(status.dpiStages, [800, 1600]);
    assert.deepEqual(status.dpiStoredStages, [800, 1600, 400, 1200, 3200, 8000, 19000]);
    assert.equal(status.activeDpiStage, 1);
    assert.equal(status.dpi, 1600);
    assert.equal(status.debounceMs, 3);
    assert.equal(status.activeProfile, 1);
    assert.equal(status.lighting?.mode, "Breathing single");
    assert.equal(status.lighting?.color, "#ff8000");
    assert.equal(status.buttonMappings?.Bottom, "DPI Loop");
    assert.deepEqual(status.fixedButtons, ["Left", "Middle"]);
  });

  test(`MM712 settings written over the ${label} survive a reload`, async () => {
    const fake = new FakeMm712(productId);
    const client = clientFor(fake);
    assert.equal(await client.setPollingRate(250), 250);
    assert.equal(await client.setLiftOffDistance("High"), "High");
    assert.equal(await client.setAngleSnapping(true), true);
    assert.equal(await client.setSleepTimeout(600), 600);
    assert.equal(await client.setDebounceTime(5), 5);
    assert.deepEqual(await client.setDpiStageAxes(0, 900, 950), { x: 900, y: 950 });
    assert.equal(await client.setActiveDpiStage(0), 0);
    assert.equal(await client.setButtonMapping("Back", "Volume Up"), "Volume Up");
    fake.reload();

    const status = await client.readStatus();
    assert.equal(status.pollingRateHz, 250);
    assert.equal(status.liftOffDistance, "High");
    assert.equal(status.angleSnapping, true);
    assert.equal(status.sleepTimeout, 600);
    assert.equal(status.debounceMs, 5);
    assert.deepEqual([status.dpi, status.dpiY], [900, 950]);
    assert.equal(status.buttonMappings?.Back, "Volume Up");
    // Every byte nobody asked to change is still what it was.
    const touched = new Set([0, 1, 7, 12, 13, 20, 21, 22, 23]);
    fake.live.performance.forEach((byte, offset) => {
      if (!touched.has(offset)) assert.equal(byte, PERFORMANCE[offset], `offset ${offset}`);
    });
  });
}

test("MM712 stage count grows at the end of the list, even past a gap", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const client = clientFor(fake);
  assert.equal(await client.setDpiStageCount(3), 3);
  let status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [800, 1600, 400]);
  assert.equal(status.dpi, 1600, "the active DPI does not change");
  assert.equal(await client.setDpiStageValue(2, 3000), 3000);
  assert.deepEqual((await client.readStatus()).dpiStages, [800, 1600, 3000]);

  await client.setDpiStageCount(1);
  status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [800]);
  assert.equal(status.dpi, 800, "a removed active stage falls back to the last one left");
});

test("MM712 undoes a write that does not read back and never stores it", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const client = clientFor(fake);
  await client.open();
  fake.dropPage = 1;
  // Stage 2 sits on page 1, which the radio loses.
  await assert.rejects(client.setDpiStageValue(0, 1000), /did not keep/);
  assert.ok(!fake.sent.includes(COMMIT));
  assert.deepEqual(fake.live.performance, PERFORMANCE);
});

test("MM712 refuses a settings block it does not understand", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  fake.live.performance[7] = 9;
  await assert.rejects(clientFor(fake).setPollingRate(500), /unexpected layout/);
  assert.ok(fake.sent.every((report) => !/^4a..02/.test(report) && report !== COMMIT));
});

test("MM712 rejects out-of-range values before writing", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const client = clientFor(fake);
  await assert.rejects(client.setDpi(50), RangeError);
  await assert.rejects(client.setDpi(38050), RangeError);
  await assert.rejects(client.setPollingRate(2000), RangeError);
  await assert.rejects(client.setDebounceTime(0), RangeError);
  await assert.rejects(client.setSleepTimeout(7), RangeError);
  await assert.rejects(client.setDpiStageValue(2, 800), RangeError);
  await assert.rejects(client.setProfile(6), RangeError);
  await assert.rejects(client.setButtonMapping("Left", "Disabled"), /cannot be remapped/);
  await assert.rejects(client.setButtonMapping("Middle", "Disabled"), /cannot be remapped/);
  await assert.rejects(client.setButtonMapping("Back", "Shut down"), RangeError);
  assert.ok(!fake.sent.includes(COMMIT));
});

test("MM712 leaves a macro button to the vendor software", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  fake.live.buttons.set([0xff, 0x03], 7);
  const status = await clientFor(fake).readStatus();
  assert.equal(status.buttonMappings?.Back, "Macro");
  assert.ok(status.fixedButtons?.includes("Back"));
});

test("MM712 switches profile and reads that profile's settings", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  fake.stored[2]!.performance[7] = 3;
  const client = clientFor(fake);
  assert.equal(await client.setProfile(3), 3);
  const status = await client.readStatus();
  assert.equal(status.activeProfile, 3);
  assert.equal(status.pollingRateHz, 500);
});

test("MM712 lighting keeps values the app did not send and stores the result", async () => {
  const fake = new FakeMm712(MM712_WIRED_PRODUCT_ID);
  const client = clientFor(fake);
  const { lighting } = await client.readStatus();
  const result = await client.setLighting({ ...lighting!, mode: "Static", color: "#00ff00", speed: null, brightness: 50 });
  assert.equal(result.mode, "Static");
  assert.equal(result.color, "#00ff00");
  assert.equal(result.brightness, 50);
  assert.ok(fake.sent.includes("4c810400ff800200ff00ff"));
  assert.deepEqual(fake.stored[0]!.effects[0], [0xff, 0x80, 2, 0, 0xff, 0]);

  fake.sent.length = 0;
  assert.equal((await client.setLighting({ ...result, mode: "Off" })).mode, "Off");
  assert.ok(!fake.sent.some((report) => report.startsWith("4c8104")));
  fake.reload();
  assert.equal((await client.readStatus()).lighting?.mode, "Off");
});

test("MM712 finds the dongle's answering interface behind a silent twin", async (context) => {
  const silent = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  silent.silent = true;
  const answering = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hid: { getDevices: async () => [silent, answering] } } });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
  });

  const client = clientFor(silent);
  assert.equal((await client.readStatus()).batteryPercent, 42);
  assert.deepEqual(new Set(silent.sent), new Set(["4681"]), "only the read-only status query reaches it");
  assert.equal(silent.opened, false);

  answering.silent = true;
  await assert.rejects(clientFor(silent).readStatus(), /did not answer/);
});

test("MM712 moves a stored DPI value the app would not offer", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  // Seen in a capture of the vendor software: stage 2 stored as X 800, Y 0.
  fake.live.performance.set([0, 0], 22);
  const client = clientFor(fake);
  assert.equal(await client.setDpiStageCount(3), 3);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [800, 1600, 400]);
  assert.deepEqual(status.dpiStagesY, [0, 1600, 400]);
  await assert.rejects(client.setDpiStageAxes(0, 800, 0), RangeError);
});

test("MM712 keeps the lighting preset and exact brightness unless they change", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  fake.live.effects[1] = [0x07, 0x7e, 0, 0xff, 0x80, 0x00];
  const client = clientFor(fake);
  const lighting = (await client.readStatus()).lighting!;
  await client.setLighting({ ...lighting, speed: 3 });
  assert.deepEqual(fake.stored[0]!.effects[1], [0x07, 0x7e, 2, 0xff, 0x80, 0x00]);
  await client.setLighting({ ...lighting, color: "#0000ff" });
  assert.deepEqual(fake.stored[0]!.effects[1], [0xff, 0x7e, 0, 0, 0, 0xff]);
});

test("MM712 does not store lighting whose parameters did not arrive", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const client = clientFor(fake);
  const lighting = (await client.readStatus()).lighting!;
  fake.ignore = /^4c8104/;
  await assert.rejects(client.setLighting({ ...lighting, color: "#00ff00" }), /did not keep the lighting/);
  assert.ok(!fake.sent.includes(COMMIT));
});

test("MM712 drops work queued before close and can be used again", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const client = clientFor(fake);
  const queued = client.setPollingRate(500);
  await client.close();
  await assert.rejects(queued, /closed/);
  assert.equal(fake.opened, false);
  assert.deepEqual(fake.sent, []);

  // Closed while the browser is still opening the device.
  let finishOpening = (): void => undefined;
  const open = fake.open.bind(fake);
  fake.open = () => new Promise<void>((resolve) => {
    finishOpening = () => { void open().then(resolve); };
  });
  const opening = client.open();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await client.close();
  finishOpening();
  await assert.rejects(opening, /closed/);
  assert.equal(fake.opened, false);

  fake.open = open;
  assert.equal(await client.setPollingRate(500), 500);
});

test("MM712 never mixes two profiles in one status", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  fake.stored[1]!.performance[7] = 3;
  fake.onRequest = (request) => {
    if (request !== "4a8101") return;
    fake.onRequest = null;
    fake.pressProfileButton(1);
  };
  const status = await clientFor(fake).readStatus();
  assert.equal(status.activeProfile, 2);
  assert.equal(status.pollingRateHz, 500);
});

for (const page of ["4a8402", "4a0202", "4a8101"]) {
  test(`MM712 saves nothing when the profile button is pressed before ${page}`, async () => {
    const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
    fake.stored[1]!.performance.set([0x02, 0x01, 0xff, 0x01], 0);
    const stored = structuredClone(fake.stored);
    const client = clientFor(fake);
    await client.open();
    fake.onRequest = (request) => {
      if (!request.startsWith(page)) return;
      fake.onRequest = null;
      fake.pressProfileButton(1);
    };
    await assert.rejects(client.setPollingRate(125), /switched profile|did not keep/);
    assert.ok(!fake.sent.includes(COMMIT));
    assert.deepEqual(fake.stored, stored);
    assert.equal(fake.active, 1, "the user's profile choice stays");
    assert.deepEqual(fake.live, stored[1], "and runs as stored");
  });
}

for (const [label, change, readBack] of [
  ["button", (client: CoolerMasterMm712HidClient) => client.setButtonMapping("Back", "Mute"), /^4881010?/],
  ["debounce", (client: CoolerMasterMm712HidClient) => client.setDebounceTime(6), /^5c8101/],
  ["polling", (client: CoolerMasterMm712HidClient) => client.setPollingRate(125), /^4a8101/],
] as const) {
  test(`MM712 takes back an unconfirmed ${label} change before storing anything else`, async () => {
    const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
    const client = clientFor(fake);
    await client.open();
    const before = structuredClone(fake.live);
    // The write lands, then every read-back is lost, the undo's included.
    let written = false;
    fake.onRequest = (request) => {
      if (!written && /^(488104|5c8102|4a0302)/.test(request)) {
        written = true;
        fake.mute = readBack;
      }
    };
    await assert.rejects(change(client), /did not answer/);
    await assert.rejects(client.setAngleSnapping(true), /did not answer/, "still uncertain, so refused");
    assert.ok(!fake.sent.includes(COMMIT));

    fake.mute = null;
    assert.equal(await client.setAngleSnapping(true), true);
    assert.equal(fake.debounce, 3);
    assert.deepEqual(fake.stored[0]!.buttons, before.buttons);
    assert.equal(fake.stored[0]!.performance[7], before.performance[7]);
    assert.equal(fake.stored[0]!.performance[0]! & 1, 1);
  });
}

test("MM712 restores the stored value when the save itself is not confirmed", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const client = clientFor(fake);
  await client.open();
  fake.mute = /^548101/;
  await assert.rejects(client.setPollingRate(500), /did not answer/);
  assert.equal(fake.live.performance[7], 4);
  fake.mute = null;
  assert.equal((await client.readStatus()).pollingRateHz, 1000);
  assert.equal(fake.stored[0]!.performance[7], 4);
});

/** Press the profile button just before the first request matching `when`. */
function switchBefore(fake: FakeMm712, when: RegExp, profile: number): void {
  fake.onRequest = (request) => {
    if (!when.test(request)) return;
    fake.onRequest = null;
    fake.pressProfileButton(profile);
  };
}

test("MM712 does not report a save that landed on another profile", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  fake.stored[1]!.performance[7] = 2;
  const stored = structuredClone(fake.stored);
  const client = clientFor(fake);
  await client.open();
  switchBefore(fake, /^548101/, 1);
  await assert.rejects(client.setPollingRate(500), /switched profile/);
  assert.deepEqual(fake.stored, stored);
  assert.equal(fake.active, 1);
  assert.deepEqual(fake.live, stored[1]);
});

test("MM712 takes back an unconfirmed save after the profile changed", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const stored = structuredClone(fake.stored);
  const client = clientFor(fake);
  await client.open();
  // The save works, its answer is lost, and then the profile button is pressed.
  fake.mute = /^548101/;
  fake.onRequest = (request) => {
    if (request !== "448102" || !fake.sent.includes(COMMIT)) return;
    fake.onRequest = null;
    fake.mute = null;
    fake.pressProfileButton(1);
  };
  await assert.rejects(client.setPollingRate(500), /did not answer/);
  assert.deepEqual(fake.stored, stored, "profile 1 holds its old value again");
  assert.equal(fake.active, 1);
});

test("MM712 still returns to the user's profile when recovery needs a second try", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const client = clientFor(fake);
  await client.open();
  switchBefore(fake, /^4a0202/, 3);
  // Recovery reaches profile 1, but the switch back to profile 4 never lands.
  fake.ignore = /^44810103/;
  await assert.rejects(client.setPollingRate(500));
  assert.equal(fake.active, 0);
  fake.ignore = null;
  assert.equal((await client.readStatus()).activeProfile, 4);
  assert.ok(!fake.sent.includes(COMMIT));
});

test("MM712 never undoes over another client's change after being closed", async () => {
  const fake = new FakeMm712(MM712_DONGLE_PRODUCT_ID);
  const first = clientFor(fake);
  await first.open();
  fake.onRequest = (request) => {
    if (request.startsWith("5c8102")) fake.mute = /^5c81/;
  };
  await assert.rejects(first.setDebounceTime(6), /did not answer/);
  await first.close();
  fake.onRequest = null;
  fake.mute = null;

  const second = clientFor(fake);
  assert.equal(await second.setDebounceTime(5), 5);
  await second.close();
  assert.equal((await first.readStatus()).debounceMs, 5);
});

test("MM712 never borrows an interface that may belong to a second dongle", async (context) => {
  const dongles = Array.from({ length: 4 }, () => new FakeMm712(MM712_DONGLE_PRODUCT_ID));
  dongles[0]!.silent = true;
  dongles[2]!.silent = true;
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hid: { getDevices: async () => dongles } } });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
  });
  await assert.rejects(clientFor(dongles[0]!).readStatus(), /choose the other entry/);
  assert.deepEqual(dongles.slice(1).map(({ sent }) => sent), [[], [], []]);
  assert.equal((await clientFor(dongles[3]!).readStatus()).batteryPercent, 42);
});

test("MM712 is registered, filtered and limited to its configuration collection", () => {
  for (const productId of [MM712_DONGLE_PRODUCT_ID, MM712_WIRED_PRODUCT_ID]) {
    const fake = new FakeMm712(productId) as unknown as HIDDevice;
    const client = createSupportedClient(fake);
    assert.ok(client instanceof CoolerMasterMm712HidClient);
    assert.equal(deviceBrand(client), "Cooler Master");
    assert.ok(SUPPORTED_HID_FILTERS.some((filter) => filter.vendorId === MM712_VENDOR_ID && filter.productId === productId
      && filter.usagePage === 0xff0a && filter.usage === 1));
  }
  // Interface 4 over the cable, and the pointer interface.
  const other = new FakeMm712(MM712_WIRED_PRODUCT_ID);
  other.collections[0]!.usage = 2;
  assert.equal(createSupportedClient(other as unknown as HIDDevice), null);
});
