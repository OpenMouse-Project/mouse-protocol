import assert from "node:assert/strict";
import test from "node:test";

import {
  REDRAGON_M690_PRO_BLOCK_REPORT_ID,
  REDRAGON_M690_PRO_BUTTONS_LENGTH,
  REDRAGON_M690_PRO_BUTTONS_TRAILER,
  REDRAGON_M690_PRO_COMMAND_REPORT_ID,
  REDRAGON_M690_PRO_CONFIG_LENGTH,
  REDRAGON_M690_PRO_DPI_LABELS,
  REDRAGON_M690_PRO_EFFECT_STEADY,
  REDRAGON_M690_PRO_EFFECT_STREAMING,
  REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID,
  REDRAGON_M690_PRO_USAGE,
  REDRAGON_M690_PRO_USAGE_PAGE,
  REDRAGON_M690_PRO_VENDOR_ID,
  REDRAGON_M690_PRO_WIRED_PRODUCT_ID,
  REDRAGON_M910_KS_BUTTONS,
  REDRAGON_M910_KS_EFFECT_FLICKER,
  REDRAGON_M910_KS_EFFECT_NEON,
  REDRAGON_M910_KS_EFFECT_OFF,
  REDRAGON_M910_KS_EFFECT_STEADY,
  REDRAGON_M910_KS_EFFECT_STREAMING,
  REDRAGON_M910_KS_EFFECT_TAIL,
  REDRAGON_M910_KS_EFFECT_TWINKLE,
  REDRAGON_M910_KS_EFFECT_WAVE,
  redragonM690ProDecodeButtonAction,
  redragonM690ProDecodeButtons,
  redragonM690ProDecodeConfig,
  redragonM690ProDecodeIdentity,
  redragonM690ProDecodeLink,
  redragonM690ProDecodeStatus,
  redragonM690ProEncodeBlockWrite,
  redragonM690ProEncodeButtonAction,
  redragonM690ProIsEmptyButtonBlock,
  redragonM690ProNearestDpi,
  redragonM690ProWithButtonAction,
  redragonM690ProWithLighting,
  redragonM690ProWithPollingRate,
  redragonM690ProWithStageColor,
  redragonM690ProWithStageDpi,
  redragonM910KsDecodeLighting,
  redragonM910KsWithLighting,
} from "@openmouse/protocol/redragon";
import { sinowealthDecodeKilonovaConfig } from "@openmouse/protocol/sinowealth";
import type { MouseLighting } from "../mouse-types.ts";
import { RedragonM690ProHidClient } from "./m690-pro-hid.ts";

const bytes = (text: string): Uint8Array => Uint8Array.from(text.replace(/\s+/g, "").match(/../g)!.map((byte) => parseInt(byte, 16)));

test("sinowealthDecodeKilonovaConfig decodes the Kilonova bank correctly", () => {
  const block = bytes(`
    08210000000000006411043600030007000f001f003f009f0000000000000000
    00000000000000000000000000ff000000ff000000ffffff0000ffffff00ff00
    00000000000543004000ff004207ff000000ff000000ff00ffffffff00fa00fa
    ffffff034240ff000000ff000000ffffff0000ffffffffff0000000000000000
    000000004200ff00ff0000424202ff000000000000ff0000a500`);
  const result = sinowealthDecodeKilonovaConfig(block);
  assert.deepEqual(result, {
    stageCount: 6,
    activeStage: 2,
    dpiStages: [400, 800, 1600, 3200, 6400, 16000],
    pollingHz: 1000,
  });
});

/**
 * A cable settings block (firmware 2.95) as the vendor app read it at startup
 * (`05 11` -> report 8, 154 bytes): 125 Hz, stage 3 of 5 active,
 * 500/1000/2000/3000/8000 DPI, every stage indicator 00 00 40, Steady
 * lighting at brightness 0.
 */
const CABLE_CONFIG = bytes(`
  081100000000000064130135000200040008000c001800000000000000000000
  00000000000000000000000000000040000040000040000040000040ff460000
  ffffffffff02000100ff0000000700000000ff000000ffffff0000ffffff8000
  ff00ff02020000000000ff000000ffffff0000ffffff8000ff00ffff0000ff00
  00ff00000200ff00fa036a424202ff000000000102ff0000a500`);

/** The same mouse's button block (`05 12`): factory assignments. */
const CABLE_BUTTONS = bytes(`
  0812000000000000110100001102000011040000110800001110000041010000
  4102000031013203500400005001000050010000500100005001000050010000
  500100005001000050010000500100005001000050010000`);

/** The first 154 bytes of the app's polling 125 -> 500 Hz write; the rest of the 520 is zero. */
const POLLING_500_WRITE = bytes(`
  081100920000000064130335000200040008000c001800000000000000000000
  00000000000000000000000000000040000040000040000040000040ff460000
  ffffffffff02000100ff0000000700000000ff000000ffffff0000ffffff8000
  ff00ff02020000000000ff000000ffffff0000ffffff8000ff00ffff0000ff00
  00ff00000200ff00fa036a424202ff000000000102ff0000a500`);

function padded(prefix: Uint8Array): Uint8Array {
  const frame = new Uint8Array(520);
  frame.set(prefix);
  return frame;
}

test("decodes the captured cable settings block", () => {
  const config = redragonM690ProDecodeConfig(CABLE_CONFIG);
  assert.equal(config.pollingHz, 125);
  assert.equal(config.stageCount, 5);
  assert.equal(config.activeStage, 2);
  assert.deepEqual(config.stages, [500, 1000, 2000, 3000, 8000]);
  assert.deepEqual(config.stageColors[0], { r: 0, g: 0, b: 0x40 });
  assert.equal(config.lighting.effect, REDRAGON_M690_PRO_EFFECT_STEADY);
  assert.deepEqual(config.lighting.steady, { brightness: 0, slot: 0 });
  assert.deepEqual(config.lighting.steadyColors[1], { r: 0, g: 0xff, b: 0 });
});

/**
 * The receiver bank of a factory-fresh unit, as the vendor app first read
 * it: the factory settings (the same values the app's Restore writes).
 */
const FACTORY_RECEIVER_CONFIG = bytes(`
  082100000000000064130115000200040008000c001800000000000000000000
  00000000000000000000000000ff00000000ff00ff00ff00ffffff00ff460000
  ffffffffff01420140ff00004207ff000000ff000000ffffff0000ffffff8000
  ff00ff020200ff000000ff000000ffffff0000ffffff8000ff00ffff0000ff00
  00ff00000200ff00fa036a424202ff000000000102ff0000a500`);

test("decodes a factory-fresh receiver bank", () => {
  const config = redragonM690ProDecodeConfig(FACTORY_RECEIVER_CONFIG);
  assert.equal(config.pollingHz, 125);
  assert.equal(config.activeStage, 0);
  assert.deepEqual(config.stages, [500, 1000, 2000, 3000, 8000]);
  assert.deepEqual(config.stageColors, [
    { r: 0xff, g: 0, b: 0 }, { r: 0, g: 0, b: 0xff }, { r: 0, g: 0xff, b: 0 },
    { r: 0xff, g: 0, b: 0xff }, { r: 0xff, g: 0xff, b: 0 },
  ]);
  assert.equal(config.lighting.effect, REDRAGON_M690_PRO_EFFECT_STREAMING);
  assert.deepEqual(config.lighting.streaming, { brightness: 4, speed: 2 });
  assert.deepEqual(config.lighting.steady, { brightness: 4, slot: 0 });
  assert.deepEqual(config.lighting.steadyColors[0], { r: 0xff, g: 0, b: 0 });
  assert.deepEqual(config.lighting.breathing, { brightness: 4, speed: 2 });
});

test("re-encodes the app's polling write byte for byte", () => {
  const frame = redragonM690ProEncodeBlockWrite(redragonM690ProWithPollingRate(CABLE_CONFIG, 500), REDRAGON_M690_PRO_CONFIG_LENGTH);
  assert.deepEqual(frame, padded(POLLING_500_WRITE));
});

test("re-encodes the app's unchanged button write, trailer included", () => {
  const frame = redragonM690ProEncodeBlockWrite(CABLE_BUTTONS, REDRAGON_M690_PRO_BUTTONS_LENGTH, REDRAGON_M690_PRO_BUTTONS_TRAILER);
  const expected = padded(CABLE_BUTTONS);
  expected[3] = 0x50;
  expected[88] = 0xa5;
  assert.deepEqual(frame, expected);
});

/**
 * The vendor app's DPI-indicator write over the cable: the settings block it
 * read, then its write with the five stage colours changed.
 */
const COLOURS_READ = bytes(`
  081100000000000064130425000200040008000c001800000000000000000000
  00000000000000000000000000000040000040000040000040000040ff460000
  ffffffffff02440100ff0000400700000000ff000000ffffff0000ffffff8000
  ff00ff0202000bebd700ff000000ffffff0000ffffff8000ff00ffff0000ff00
  00ff00000200ff00fa036a424202ff000000000102ff0000a500`);
const COLOURS_WRITE = bytes(`
  081100920000000064130425000200040008000c001800000000000000000000
  00000000000000000000000000ff8080ffff0000ff000000ffffffffff460000
  ffffffffff02440100ff0000400700000000ff000000ffffff0000ffffff8000
  ff00ff0202000bebd700ff000000ffffff0000ffffff8000ff00ffff0000ff00
  00ff00000200ff00fa036a424202ff000000000102ff0000a500`);

test("re-encodes the app's DPI indicator colour write byte for byte", () => {
  const colours = [
    { r: 0xff, g: 0x80, b: 0x80 }, { r: 0xff, g: 0xff, b: 0x00 }, { r: 0x00, g: 0xff, b: 0x00 },
    { r: 0x00, g: 0x00, b: 0xff }, { r: 0xff, g: 0xff, b: 0xff },
  ];
  const block = colours.reduce((next, rgb, stage) => redragonM690ProWithStageColor(next, stage, rgb), COLOURS_READ);
  assert.deepEqual(redragonM690ProEncodeBlockWrite(block, REDRAGON_M690_PRO_CONFIG_LENGTH), padded(COLOURS_WRITE));
});

test("stores DPI as the 1-based position in the vendor list", () => {
  // Captured: 250 -> 01, 3000 -> 0c, 8000 -> 18 on every stage.
  for (const [dpi, code] of [[250, 0x01], [3000, 0x0c], [8000, 0x18]] as const) {
    for (let stage = 0; stage < 5; stage++) {
      const next = redragonM690ProWithStageDpi(CABLE_CONFIG, stage, dpi);
      assert.equal(next[0x0d + 2 * stage], code);
      assert.equal(next[0x0e + 2 * stage], 0x00);
    }
  }
  assert.equal(REDRAGON_M690_PRO_DPI_LABELS.length, 24);
  assert.equal(redragonM690ProNearestDpi(760), 800);
  assert.throws(() => redragonM690ProWithStageDpi(CABLE_CONFIG, 0, 750));
  assert.throws(() => redragonM690ProWithStageDpi(CABLE_CONFIG, 5, 800));
});

test("matches the app's lighting writes", () => {
  // Steady (brightness 0) -> Colorful Streaming brightness 4 speed 2: [0x45] 02->01, [0x46] 00->42.
  const streaming = redragonM690ProWithLighting(CABLE_CONFIG, { effect: REDRAGON_M690_PRO_EFFECT_STREAMING, brightness: 4, speed: 2 });
  const changed = [...streaming].flatMap((byte, index) => (byte === CABLE_CONFIG[index] ? [] : [index]));
  assert.deepEqual(changed, [0x45, 0x46]);
  assert.equal(streaming[0x45], 0x01);
  assert.equal(streaming[0x46], 0x42);
  // Steady colour recolours the selected slot, as the app did for slot 4 (4c 22 8a).
  const recoloured = redragonM690ProWithLighting(
    Uint8Array.from(CABLE_CONFIG).fill(0x04, 0x48, 0x49),
    { effect: REDRAGON_M690_PRO_EFFECT_STEADY, brightness: 2, color: { r: 0x4c, g: 0x22, b: 0x8a } },
  );
  assert.equal(recoloured[0x48], 0x24);
  assert.deepEqual([...recoloured.subarray(0x72, 0x75)], [0x4c, 0x22, 0x8a]);
  assert.throws(() => redragonM690ProWithLighting(CABLE_CONFIG, { effect: REDRAGON_M690_PRO_EFFECT_STEADY, brightness: 5 }));
});

test("decodes and encodes button slots", () => {
  assert.deepEqual(redragonM690ProDecodeButtons(CABLE_BUTTONS), {
    "Left (1)": "Left click",
    "Right (2)": "Right click",
    "Wheel click (3)": "Middle click",
    "Forward (4)": "Forward",
    "Back (5)": "Back",
    "DPI up (6)": "DPI up",
    "DPI down (7)": "DPI down",
    "Fire (8)": "Three click",
  });
  // Captured: Refresh on button 8, Disable on the wheel click, a macro on button 4.
  assert.deepEqual(redragonM690ProEncodeButtonAction("Web refresh"), [0x22, 0x00, 0x00, 0x20]);
  assert.deepEqual(redragonM690ProEncodeButtonAction("Disabled"), [0x50, 0x01, 0x00, 0x00]);
  assert.equal(redragonM690ProDecodeButtonAction([0x70, 0x01, 0x01, 0x01]), "Macro 1");
  // Keyboard keys, as captured and pressed: 21 modifiers usage 00.
  assert.equal(redragonM690ProDecodeButtonAction([0x21, 0x03, 0x15, 0x00]), "Keys Ctrl+Shift+R");
  assert.equal(redragonM690ProDecodeButtonAction([0x21, 0x04, 0x04, 0x00]), "Keys Alt+A");
  assert.equal(redragonM690ProDecodeButtonAction([0x21, 0x08, 0x1a, 0x00]), "Keys Win+W");
  assert.equal(redragonM690ProDecodeButtonAction([0x21, 0x00, 0x04, 0x00]), "Key A");
  for (const [key, usage] of [["\\", 0x31], ["Delete", 0x4c], ["Up arrow", 0x52], ["F12", 0x45], ["Numpad 5", 0x5d], ["Backspace", 0x2a]] as const) {
    assert.deepEqual(redragonM690ProEncodeButtonAction(`Key ${key}`), [0x21, 0x00, usage, 0x00]);
  }
  assert.deepEqual(redragonM690ProEncodeButtonAction("Copy (Ctrl+C)"), [0x21, 0x01, 0x06, 0x00]);
  assert.equal(redragonM690ProDecodeButtonAction([0x21, 0x10, 0x04, 0x00]), "Custom (21 10 04 00)");
  // App button 4 lives in slot 5 (offset 0x18).
  const next = redragonM690ProWithButtonAction(CABLE_BUTTONS, "Forward (4)", "Web refresh");
  assert.deepEqual([...next.subarray(0x18, 0x1c)], [0x22, 0x00, 0x00, 0x20]);
  assert.deepEqual([...next.subarray(0x14, 0x18)], [0x11, 0x08, 0x00, 0x00]);
});

test("decodes identity, link, and battery replies", () => {
  assert.equal(redragonM690ProDecodeIdentity(bytes("0501323934350000")), "2945");
  assert.equal(redragonM690ProDecodeLink(bytes("0580010100000000")), true);
  assert.equal(redragonM690ProDecodeLink(bytes("0580000100000000")), false);
  assert.deepEqual(redragonM690ProDecodeStatus(bytes("0590116300000000")), { wireless: true, batteryPercent: 99, charge: null, raw: 0x63 });
  // Over the cable: charging, then charged (the app shows 100 %).
  assert.deepEqual(redragonM690ProDecodeStatus(bytes("0590100100000000")), { wireless: false, batteryPercent: null, charge: "Charging", raw: 0x01 });
  assert.deepEqual(redragonM690ProDecodeStatus(bytes("0590100200000000")), { wireless: false, batteryPercent: 100, charge: "Full", raw: 0x02 });
  assert.throws(() => redragonM690ProDecodeLink(bytes("0590116300000000")));
});

/**
 * The M690 PRO's vendor channel as captured: a command on report 5 selects
 * what report 8 answers, report-8 writes replace a bank's block, and the
 * receiver answers reads even while the mouse is off. Answers keep the
 * report id first, as Chrome on Windows returns them.
 */
class FakeM690Pro {
  vendorId = REDRAGON_M690_PRO_VENDOR_ID;
  productName = "M690-PRO";
  opened = false;
  // Interface 1 as WebHID lists it: separate top-level collections.
  collections = [
    { usagePage: 0x0c, usage: 0x01, featureReports: [], children: [] },
    { usagePage: REDRAGON_M690_PRO_USAGE_PAGE, usage: REDRAGON_M690_PRO_USAGE, featureReports: [{ reportId: 8 }], children: [] },
    { usagePage: REDRAGON_M690_PRO_USAGE_PAGE, usage: REDRAGON_M690_PRO_USAGE, featureReports: [], children: [] },
    { usagePage: REDRAGON_M690_PRO_USAGE_PAGE, usage: REDRAGON_M690_PRO_USAGE, featureReports: [{ reportId: 5 }], children: [] },
    { usagePage: 0xff01, usage: 0x01, featureReports: [{ reportId: 6 }], children: [] },
  ] as unknown as HIDCollectionInfo[];
  linked = true;
  deviceId = "2945";
  banks = new Map<number, Uint8Array>();
  readonly blockWrites: Uint8Array[] = [];
  /** Fail this many reads with Chrome's error, as a transport that could not complete them. */
  failReceives = 0;
  /** The status command's battery byte. */
  private battery: number;
  /**
   * Chrome reads every feature report with the device's largest length (520),
   * which the firmware STALLs on report 5, so report-5 answers never arrive.
   */
  chromeReads = false;
  readonly shortReads: number[] = [];
  private lastCommand = 0;

  constructor(public productId: number, options: { config?: Uint8Array; battery?: number } = {}) {
    const wireless = productId === REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID;
    const config = options.config ? Uint8Array.from(options.config) : Uint8Array.from(CABLE_CONFIG);
    const buttons = Uint8Array.from(CABLE_BUTTONS);
    config[1] = wireless ? 0x21 : 0x11;
    buttons[1] = wireless ? 0x22 : 0x12;
    this.banks.set(config[1]!, config);
    this.banks.set(buttons[1]!, buttons);
    this.battery = options.battery ?? (wireless ? 0x64 : 0x01);
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  async sendFeatureReport(reportId: number, data: BufferSource): Promise<void> {
    const body = new Uint8Array(data as ArrayBuffer);
    if (reportId === REDRAGON_M690_PRO_COMMAND_REPORT_ID) {
      assert.equal(body.length, 7);
      this.lastCommand = body[0]!;
      return;
    }
    assert.equal(reportId, REDRAGON_M690_PRO_BLOCK_REPORT_ID);
    assert.equal(body.length, 519);
    const frame = Uint8Array.from([REDRAGON_M690_PRO_BLOCK_REPORT_ID, ...body]);
    this.blockWrites.push(frame);
    const command = frame[1]!;
    const length = this.banks.get(command)!.length;
    assert.equal(frame[3], length - 8, "write length byte");
    const stored = frame.slice(0, length);
    stored[3] = 0x00;
    this.banks.set(command, stored);
  }

  async receiveFeatureReport(reportId: number): Promise<DataView> {
    if (this.failReceives > 0) {
      this.failReceives--;
      throw new Error("Failed to receive the feature report.");
    }
    if (reportId === REDRAGON_M690_PRO_BLOCK_REPORT_ID) {
      const block = this.banks.get(this.lastCommand)!;
      const out = new Uint8Array(520);
      out.set(block);
      return new DataView(out.buffer);
    }
    this.shortReads.push(this.lastCommand);
    if (this.chromeReads) throw new Error("Failed to receive the feature report.");
    const reply = new Uint8Array(8);
    reply.set([REDRAGON_M690_PRO_COMMAND_REPORT_ID, this.lastCommand]);
    if (this.lastCommand === 0x01) {
      reply.set(Array.from(this.deviceId, (ch) => ch.charCodeAt(0)), 2);
    }
    if (this.lastCommand === 0x80) reply.set([this.linked ? 0x01 : 0x00, 0x01], 2);
    if (this.lastCommand === 0x90) {
      reply.set(this.productId === REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID ? [0x11, this.battery] : [0x10, 0x01], 2);
    }
    return new DataView(reply.buffer);
  }
}

const client = (fake: FakeM690Pro) => new RedragonM690ProHidClient(fake as unknown as HIDDevice);

test("claims the M690 PRO interface but not other 0x258a devices", () => {
  assert.equal(RedragonM690ProHidClient.isSupported(new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID) as unknown as HIDDevice), true);
  assert.equal(RedragonM690ProHidClient.isSupported(new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID) as unknown as HIDDevice), true);
  const glorious = new FakeM690Pro(0x2011);
  assert.equal(RedragonM690ProHidClient.isSupported(glorious as unknown as HIDDevice), false);
  const keyboardOnly = new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID);
  keyboardOnly.collections = keyboardOnly.collections.slice(0, 1);
  assert.equal(RedragonM690ProHidClient.isSupported(keyboardOnly as unknown as HIDDevice), false);
});

test("reads the cable status from the mouse", async () => {
  const status = await client(new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID)).readStatus();
  assert.equal(status.name, "Redragon M690 PRO");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.pollingRateHz, 125);
  assert.deepEqual(status.dpiStages, [500, 1000, 2000, 3000, 8000]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 2000);
  assert.equal(status.dpiStageColors?.[0], "#000040");
  assert.equal(status.batteryPercent, null);
  assert.equal(status.batteryState, "Charging");
  assert.equal(status.ui?.statusNote, undefined); // readable here, as through Bridge
  assert.equal(status.lighting?.mode, "Off");
  // Effects without a speed report the factory speed, so switching to Wave or
  // Breathing in the panel starts with one selected.
  assert.equal(status.lighting?.speed, 3);
  assert.equal(status.buttonMappings?.["Fire (8)"], "Three click");
  assert.deepEqual(status.fixedButtons, []);
});

test("reads battery and link state through the receiver", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID);
  assert.equal((await client(fake).readStatus()).batteryPercent, 100);
  fake.linked = false;
  const asleep = await client(fake).readStatus();
  assert.equal(asleep.batteryPercent, null);
  assert.match(asleep.ui?.statusNote ?? "", /off or asleep/);
});

test("writes polling exactly as the app does, then reads it back", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID);
  assert.equal(await client(fake).setPollingRate(500), 500);
  assert.equal(fake.blockWrites.length, 2);
  assert.deepEqual(fake.blockWrites[0], padded(POLLING_500_WRITE));
  assert.equal(fake.blockWrites[1]![1], 0x12);
  assert.equal(fake.blockWrites[1]![88], 0xa5);
  assert.equal(redragonM690ProDecodeConfig(fake.banks.get(0x11)!).pollingHz, 500);
});

test("writes the receiver's own bank", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID);
  assert.equal(await client(fake).setDpiStageValue(0, 790), 800);
  assert.deepEqual(fake.blockWrites.map((frame) => frame[1]), [0x21, 0x22]);
  assert.equal(fake.banks.get(0x21)![0x0d], 0x03);
});

test("refuses writes while the receiver's mouse is off", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID);
  fake.linked = false;
  await assert.rejects(client(fake).setPollingRate(250), /off or asleep/);
  assert.equal(fake.blockWrites.length, 0);
});

test("refuses a 0x258a receiver whose settings block is not the M690 PRO's", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID);
  fake.banks.get(0x21)![0x09] = 0x10;
  const status = await client(fake).readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.match(status.ui?.statusNote ?? "", /not the Redragon M690 PRO's/);
  assert.equal(status.dpiStages, undefined);
  await assert.rejects(client(fake).setPollingRate(250), /not the Redragon M690 PRO's/);
  assert.equal(fake.blockWrites.length, 0);
});

/**
 * The Cosmic Byte Kilonova 3335IC's receiver bank (docs/kilonova-3335ic.md):
 * the same bank framing as the M690 PRO's (154 bytes, `a5 00` footer), its
 * own model byte 0x11, and a stage table that does not name the M690 PRO's
 * DPI list — so OpenMouse recognizes the device and reads only identity,
 * link and battery from it.
 */
const KILONOVA_RECEIVER_CONFIG = bytes(`
  08210000000000006411043600030007000f001f003f009f0000000000000000
  00000000000000000000000000ff000000ff000000ffffff0000ffffff00ff00
  00000000000543004000ff004207ff000000ff000000ff00ffffffff00fa00fa
  ffffff034240ff000000ff000000ffffff0000ffffffffff0000000000000000
  000000004200ff00ff0000424202ff000000000000ff0000a500`);

test("recognizes the Cosmic Byte Kilonova 3335IC and reads its DPI from the bank", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: KILONOVA_RECEIVER_CONFIG, battery: 0x46 });
  const status = await client(fake).readStatus();
  assert.equal(status.brand, "Cosmic Byte");
  assert.equal(status.name, "Cosmic Byte Kilonova 3335IC");
  assert.equal(status.ui?.family, "sinowealth-kilonova-3335ic");
  assert.equal(status.ui?.settingsReady, true);
  assert.match(status.ui?.statusNote ?? "", /reads and can change this Cosmic Byte Kilonova 3335IC's DPI and polling rate/);
  assert.equal(status.ui?.valuesVerified, true);
  assert.equal(status.batteryPercent, 70);
  assert.equal(status.batteryState, "Unknown");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "2.4 GHz receiver");
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 16000]);
  assert.equal(status.dpi, 1600);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.buttonMappings, undefined);
  assert.equal(status.lighting, undefined);
  assert.equal(fake.blockWrites.length, 0);
});

test("refuses Kilonova 3335IC changes outside DPI and polling", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: KILONOVA_RECEIVER_CONFIG, battery: 0x46 });
  const mouse = client(fake);
  await assert.rejects(mouse.setButtonMapping("Left (1)", "Disabled"), /can change only/);
  assert.equal(fake.blockWrites.length, 0);
});

test("Kilonova DPI writes use its own 100-step range, even as the first call on a new client", async () => {
  for (const [requested, written] of [[400, 400], [1700, 1700], [1749, 1700], [16000, 16000], [99999, 16000]] as const) {
    const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: KILONOVA_RECEIVER_CONFIG, battery: 0x46 });
    assert.equal(await client(fake).setDpiStageValue(1, requested), written);
    assert.equal(fake.blockWrites.length, 1);
    assert.equal((await client(fake).readStatus()).dpiStages?.[1], written);
  }
});

test("Kilonova active stage and polling writes pick the Kilonova codec on a new client", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: KILONOVA_RECEIVER_CONFIG, battery: 0x46 });
  assert.equal(await client(fake).setActiveDpiStage(5), 5);
  assert.equal(await client(fake).setPollingRate(500), 500);
  const status = await client(fake).readStatus();
  assert.equal(status.activeDpiStage, 5);
  assert.equal(status.dpi, 16000);
  assert.equal(status.pollingRateHz, 500);
});

test("the Kilonova 3335IC keeps the M690 PRO battery caveat in a browser transport", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: KILONOVA_RECEIVER_CONFIG, battery: 0x46 });
  fake.chromeReads = true;
  const status = await client(fake).readStatus();
  assert.equal(status.batteryPercent, null);
  assert.match(status.ui?.statusNote ?? "", /need OpenMouse Bridge/);
});

test("a Kilonova 3335IC whose mouse is asleep reports no battery", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: KILONOVA_RECEIVER_CONFIG, battery: 0x46 });
  fake.linked = false;
  const status = await client(fake).readStatus();
  assert.equal(status.batteryPercent, null);
  assert.equal(status.connectionDetail, "2.4 GHz receiver, mouse off or asleep");
  assert.match(status.ui?.statusNote ?? "", /off or asleep/);
});

test("works where report-5 answers cannot be read, and stops asking", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID);
  fake.chromeReads = true;
  const mouse = client(fake);
  const status = await mouse.readStatus();
  assert.deepEqual(status.dpiStages, [500, 1000, 2000, 3000, 8000]);
  assert.equal(status.batteryPercent, null);
  assert.equal(status.ui?.statusNote, "Charging status needs OpenMouse Bridge.");
  await mouse.readStatus();
  assert.equal(await mouse.setPollingRate(500), 500);
  assert.deepEqual(fake.shortReads, [0x01], "one failed report-5 read, then none");
});

test("through the receiver, an unreadable link check does not block writes", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID);
  fake.chromeReads = true;
  const status = await client(fake).readStatus();
  assert.equal(status.batteryPercent, null);
  assert.match(status.ui?.statusNote ?? "", /need OpenMouse Bridge\. Without it, changes made while the mouse is off/);
  assert.equal(await client(fake).setPollingRate(250), 250);
  assert.equal(redragonM690ProDecodeConfig(fake.banks.get(0x21)!).pollingHz, 250);
});

test("sets a stage colour the way OpenMouse's applyDpiStageColor does", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID);
  const mouse = client(fake);
  const before = await mouse.readStatus();
  assert.equal(before.dpiStageColors?.length, before.dpiStages?.length);
  assert.ok(before.dpiStageColors?.every((color) => /^#[0-9a-f]{6}$/.test(color)));
  await mouse.setDpiStageColor(2, "#00ff00");
  const after = await mouse.readStatus();
  assert.deepEqual(after.dpiStageColors, ["#000040", "#000040", "#00ff00", "#000040", "#000040"]);
  assert.deepEqual([...fake.banks.get(0x11)!.subarray(0x33, 0x36)], [0x00, 0xff, 0x00]);
  await assert.rejects(mouse.setDpiStageColor(5, "#00ff00"));
  await assert.rejects(mouse.setDpiStageColor(0, "green"));
});

test("switches lighting modes and keeps the last left click", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID);
  const mouse = client(fake);
  const shown = (await mouse.readStatus()).lighting!;
  assert.equal(shown.brightness, 50); // Off (stored 0) shows the default, so switching starts from it
  await mouse.setLighting({ ...shown, mode: "Wave" } as MouseLighting);
  let lighting = (await mouse.readStatus()).lighting!;
  assert.equal(lighting.mode, "Wave");
  assert.equal(lighting.brightness, 50);
  await mouse.setLighting({ ...lighting, mode: "Breathing random", brightness: null } as unknown as MouseLighting);
  assert.equal((await mouse.readStatus()).lighting?.brightness, 50); // the stored 0 is lifted to the default
  await mouse.setLighting({ ...lighting, mode: "Static", color: "#ff0000", brightness: 50 } as MouseLighting);
  lighting = (await mouse.readStatus()).lighting!;
  assert.equal(lighting.mode, "Static");
  assert.equal(lighting.color, "#ff0000");
  assert.equal(lighting.brightness, 50);
  await mouse.setLighting({ ...lighting, mode: "Off" } as MouseLighting);
  assert.equal((await mouse.readStatus()).lighting?.mode, "Off");
  // Brightness stays offered under Off, so picking Static next shows it at once.
  assert.deepEqual((await mouse.readStatus()).lighting?.brightnessLevels, [25, 50, 75, 100]);
  // Captured through OpenMouse: Wave at speed 4, then Breathing with the
  // panel still showing speed 4 must store Breathing speed 4, not keep its own.
  await mouse.setLighting({ ...lighting, mode: "Wave", speed: 4, brightness: 100 } as MouseLighting);
  await mouse.setLighting({ ...lighting, mode: "Breathing random", speed: 4, brightness: 100 } as MouseLighting);
  lighting = (await mouse.readStatus()).lighting!;
  assert.equal(lighting.mode, "Breathing random");
  assert.equal(lighting.speed, 4);
  assert.equal(fake.banks.get(0x11)![0x4c], 0x43);

  await assert.rejects(mouse.setButtonMapping("Left (1)", "Back"), /Left click/);
  await mouse.setButtonMapping("Right (2)", "Left click");
  await mouse.setButtonMapping("Left (1)", "Right click");
  const buttons = (await mouse.readStatus()).buttonMappings!;
  assert.equal(buttons["Left (1)"], "Right click");
  assert.equal(buttons["Right (2)"], "Left click");
});

test("re-requests a block read that failed", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID);
  fake.failReceives = 2;
  assert.equal((await client(fake).readStatus()).pollingRateHz, 125);
  const stuck = new FakeM690Pro(REDRAGON_M690_PRO_WIRED_PRODUCT_ID);
  stuck.failReceives = Infinity;
  const status = await client(stuck).readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.match(status.ui?.statusNote ?? "", /did not answer command 0x11 on report 8 \(Failed to receive the feature report\.\)/);
  await assert.rejects(client(stuck).setPollingRate(500), /did not answer command 0x11/);
  assert.equal(stuck.blockWrites.length, 0);
});

const M910_KS_RECEIVER_CONFIG = bytes(`
  082100000000000064130325000200050008000c001000000000000000000000
  00000000000000000000000000ff00000000ff00ff00ff00ffffff0000ffffff
  ffffff460001420140ff00004207ff000000ff000000ffff00ffffff00ff8000
  00ffff024240ff000000ff000000ffff00ffffff00ffff000000000000000000
  0000000042ff000000ff00424202ff000000000102ff0000a500`);

const M910_KS_EMPTY_BUTTONS = (() => {
  const block = new Uint8Array(REDRAGON_M690_PRO_BUTTONS_LENGTH);
  block[0] = REDRAGON_M690_PRO_BLOCK_REPORT_ID;
  block[1] = 0x22;
  return block;
})();

const M910_KS_FACTORY_BUTTONS = bytes(`
  0822000000000000110100001102000011040000310132031110000011080000
  4101000041020000500700005004000050010000500100005001000050010000
  500100005001000050010000500100005001000050010000`);

test("identifies Redragon M910-KS (2876), uses its DPI table, and decodes/writes all 10 lighting modes", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: M910_KS_RECEIVER_CONFIG });
  fake.deviceId = "2876";
  fake.banks.set(0x22, Uint8Array.from(M910_KS_EMPTY_BUTTONS));
  const mouse = client(fake);
  const status = await mouse.readStatus();
  assert.equal(status.name, "Redragon M910-KS");
  assert.equal(mouse.getDpiOptions()[2], 750);
  assert.equal(mouse.getDpiOptions()[12], 3250);
  // Unreadable all-zero button bank (0x22 on receiver firmware 0117) is omitted rather than shown as Custom (00 00 00 00).
  assert.equal(redragonM690ProIsEmptyButtonBlock(M910_KS_EMPTY_BUTTONS), true);
  assert.equal(status.buttonMappings, undefined);
  assert.equal(status.lighting?.mode, "Spectrum");
  assert.equal(status.lighting?.modes.length, 10);
  assert.deepEqual(status.lighting?.modes.filter((mode) => !status.lighting?.brightnessModes?.includes(mode)), ["Chase", "Off"]);
  assert.equal(status.lighting?.color, "#ff0000");

  // Config writes on M910-KS write only 0x21 and never overwrite the 0x22 button bank.
  await mouse.setDpiStageValue(0, 750);
  assert.deepEqual(fake.blockWrites.map((frame) => frame[1]), [0x21]);
  const afterDpi = await mouse.readStatus();
  assert.equal(afterDpi.dpiStages?.[0], 750);
  assert.equal(fake.banks.get(0x21)![0x0d], 3);

  // Static writes direct RGB at 0x49..0x4b without touching Colorful Steady palette at 0x66.
  const paletteBefore = Uint8Array.from(fake.banks.get(0x21)!.subarray(0x66, 0x69));
  await mouse.setLighting({ ...afterDpi.lighting!, mode: "Static", brightness: 50, color: "#0088ff" } as MouseLighting);
  assert.equal(fake.banks.get(0x21)![0x45], REDRAGON_M910_KS_EFFECT_STEADY);
  assert.equal(fake.banks.get(0x21)![0x48], 0x20);
  assert.deepEqual([...fake.banks.get(0x21)!.subarray(0x49, 0x4c)], [0x00, 0x88, 0xff]);
  assert.deepEqual([...fake.banks.get(0x21)!.subarray(0x66, 0x69)], [...paletteBefore]);
  assert.equal((await mouse.readStatus()).lighting?.color, "#0088ff");

  // Neon, Chase (Tail), Cycling (Colorful Steady), Cycling Flash (Flicker), Single Flash (Twinkle), Wave, and Off (0x00).
  await mouse.setLighting({ ...afterDpi.lighting!, mode: "Neon", brightness: 75, speed: 5 } as MouseLighting);
  assert.equal(fake.banks.get(0x21)![0x45], REDRAGON_M910_KS_EFFECT_NEON);
  assert.equal(fake.banks.get(0x21)![0x64], 0x34);

  await mouse.setLighting({ ...afterDpi.lighting!, mode: "Chase", speed: 4 } as MouseLighting);
  assert.equal(fake.banks.get(0x21)![0x45], REDRAGON_M910_KS_EFFECT_TAIL);
  assert.equal(fake.banks.get(0x21)![0x63], 0x03);

  await mouse.setLighting({ ...afterDpi.lighting!, mode: "Cycling Flash", brightness: 75, speed: 2, color: "#112233", color2: "#445566" } as MouseLighting);
  assert.equal(fake.banks.get(0x21)![0x45], REDRAGON_M910_KS_EFFECT_FLICKER);
  assert.equal(fake.banks.get(0x21)![0x84], 0x31);
  assert.deepEqual([...fake.banks.get(0x21)!.subarray(0x85, 0x8b)], [0x11, 0x22, 0x33, 0x44, 0x55, 0x66]);
  const flickerStatus = (await mouse.readStatus()).lighting!;
  assert.equal(flickerStatus.mode, "Cycling Flash");
  assert.equal(flickerStatus.color, "#112233");
  assert.equal(flickerStatus.color2, "#445566");

  await mouse.setLighting({ ...afterDpi.lighting!, mode: "Single Flash", brightness: 50, speed: 5 } as MouseLighting);
  assert.equal(fake.banks.get(0x21)![0x45], REDRAGON_M910_KS_EFFECT_TWINKLE);
  assert.equal(fake.banks.get(0x21)![0x8b], 0x24);

  await mouse.setLighting({ ...afterDpi.lighting!, mode: "Wave", brightness: 100, speed: 2 } as MouseLighting);
  assert.equal(fake.banks.get(0x21)![0x45], REDRAGON_M910_KS_EFFECT_WAVE);
  assert.equal(fake.banks.get(0x21)![0x8c], 0x41);

  await mouse.setLighting({ ...afterDpi.lighting!, mode: "Off" } as MouseLighting);
  assert.equal(fake.banks.get(0x21)![0x45], REDRAGON_M910_KS_EFFECT_OFF);
  assert.equal((await mouse.readStatus()).lighting?.mode, "Off");

  // Button remapping refuses to write when the button bank is empty.
  const writesBefore = fake.blockWrites.length;
  await assert.rejects(mouse.setButtonMapping("Lighting (8)", "Disabled"), /does not return its current button assignments/);
  assert.equal(fake.blockWrites.length, writesBefore);

  // Codec direct check on decoded M910-KS lighting fixture.
  const decoded = redragonM910KsDecodeLighting(M910_KS_RECEIVER_CONFIG);
  assert.equal(decoded.effect, REDRAGON_M910_KS_EFFECT_STREAMING);
  assert.deepEqual(decoded.steady, { brightness: 4, color: { r: 0xff, g: 0, b: 0 } });
  const toggled = redragonM910KsWithLighting(M910_KS_RECEIVER_CONFIG, { effect: REDRAGON_M910_KS_EFFECT_OFF });
  assert.equal(toggled[0x45], REDRAGON_M910_KS_EFFECT_OFF);
});

test("decodes and remaps the Redragon M910-KS 9-button layout when the button bank is readable", async () => {
  assert.deepEqual(redragonM690ProDecodeButtons(M910_KS_FACTORY_BUTTONS, REDRAGON_M910_KS_BUTTONS), {
    "Left (1)": "Left click",
    "Right (2)": "Right click",
    "Wheel click (3)": "Middle click",
    "Forward (4)": "Forward",
    "Back (5)": "Back",
    "DPI up (6)": "DPI up",
    "DPI down (7)": "DPI down",
    "Lighting (8)": "Lighting switch",
    "Fire (9)": "Three click",
  });
  assert.deepEqual(redragonM690ProEncodeButtonAction("Double click"), [0x31, 0x01, 0x32, 0x02]);
  assert.deepEqual(redragonM690ProEncodeButtonAction("Scroll up"), [0x12, 0x01, 0x00, 0x00]);
  assert.deepEqual(redragonM690ProEncodeButtonAction("Scroll down"), [0x12, 0xff, 0x00, 0x00]);
  assert.deepEqual(redragonM690ProEncodeButtonAction("DPI loop"), [0x41, 0x00, 0x00, 0x00]);
  assert.deepEqual(redragonM690ProEncodeButtonAction("Polling rate switch"), [0x50, 0x06, 0x00, 0x00]);
  assert.deepEqual(redragonM690ProEncodeButtonAction("Lighting switch"), [0x50, 0x07, 0x00, 0x00]);

  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: M910_KS_RECEIVER_CONFIG });
  fake.deviceId = "2876";
  fake.banks.set(0x22, Uint8Array.from(M910_KS_FACTORY_BUTTONS));
  const mouse = client(fake);
  const status = await mouse.readStatus();
  assert.equal(status.buttonMappings?.["Lighting (8)"], "Lighting switch");
  assert.equal(status.buttonMappings?.["Fire (9)"], "Three click");
  assert.deepEqual(status.fixedButtons, []);

  // Remapping Lighting (8) writes slot 9 (offset 0x28) and Fire (9) writes slot 4 (offset 0x14).
  await mouse.setButtonMapping("Lighting (8)", "Polling rate switch");
  await mouse.setButtonMapping("Fire (9)", "Double click");
  assert.deepEqual(fake.blockWrites.map((frame) => frame[1]), [0x22, 0x22]);
  assert.deepEqual([...fake.banks.get(0x22)!.subarray(0x28, 0x2c)], [0x50, 0x06, 0x00, 0x00]);
  assert.deepEqual([...fake.banks.get(0x22)!.subarray(0x14, 0x18)], [0x31, 0x01, 0x32, 0x02]);
  await assert.rejects(mouse.setButtonMapping("Left (1)", "Disabled"), /Left click/);
});

for (const [name, prepare] of [
  ["whose identify answer Chrome cannot read", (fake: FakeM690Pro) => { fake.chromeReads = true; }],
  ["that answered identify with zeros", (fake: FakeM690Pro) => { fake.deviceId = "\0\0\0\0"; }],
  ["that lost the identify answer", (fake: FakeM690Pro) => {
    const receive = fake.receiveFeatureReport.bind(fake);
    let lost = false;
    fake.receiveFeatureReport = async (reportId: number) => {
      if (!lost && reportId === REDRAGON_M690_PRO_COMMAND_REPORT_ID) {
        lost = true;
        throw new Error("Failed to receive the feature report.");
      }
      return await receive(reportId);
    };
  }],
] as const) {
  test(`never writes an empty button bank to an M910-KS ${name}`, async () => {
    const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: M910_KS_RECEIVER_CONFIG });
    fake.deviceId = "2876";
    fake.banks.set(0x22, Uint8Array.from(M910_KS_EMPTY_BUTTONS));
    prepare(fake);
    const mouse = client(fake);
    assert.equal(await mouse.setPollingRate(500), 500);
    const status = await mouse.readStatus();
    assert.equal(status.pollingRateHz, 500);
    assert.equal(status.buttonMappings, undefined);
    await assert.rejects(mouse.setButtonMapping("Fire (8)", "Disabled"), /does not return its current button assignments|no button/);
    assert.deepEqual(fake.blockWrites.map((frame) => frame[1]), [0x21]);
  });
}

test("asks an M910-KS that connected asleep for its model again", async () => {
  const fake = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: M910_KS_RECEIVER_CONFIG });
  fake.banks.set(0x22, Uint8Array.from(M910_KS_FACTORY_BUTTONS));
  fake.deviceId = "\0\0\0\0";
  fake.linked = false;
  const mouse = client(fake);
  await mouse.readStatus();
  fake.deviceId = "2876";
  fake.linked = true;
  const status = await mouse.readStatus();
  assert.equal(status.name, "Redragon M910-KS");
  assert.equal(status.lighting?.modes.length, 10);
  await mouse.setButtonMapping("Back (5)", "Disabled");
  assert.deepEqual([...fake.banks.get(0x22)!.subarray(0x1c, 0x20)], [0x50, 0x01, 0x00, 0x00]);
});

test("offers the M910-KS button actions only on the M910-KS", async () => {
  const extra = ["DPI loop", "Double click", "Scroll up", "Scroll down", "Lighting switch", "Polling rate switch"];
  const m690 = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID);
  const m690Mouse = client(m690);
  const m690Options = (await m690Mouse.readStatus()).buttonOptions ?? [];
  assert.equal(m690Options.length, 139);
  assert.deepEqual(extra.filter((action) => m690Options.includes(action)), []);
  await assert.rejects(m690Mouse.setButtonMapping("Fire (8)", "Polling rate switch"), /no button action "Polling rate switch"/);
  assert.equal(m690.blockWrites.length, 0);

  const m910 = new FakeM690Pro(REDRAGON_M690_PRO_RECEIVER_PRODUCT_ID, { config: M910_KS_RECEIVER_CONFIG });
  m910.deviceId = "2876";
  m910.banks.set(0x22, Uint8Array.from(M910_KS_FACTORY_BUTTONS));
  const m910Options = (await client(m910).readStatus()).buttonOptions ?? [];
  assert.equal(m910Options.length, 145);
  assert.deepEqual(extra.filter((action) => !m910Options.includes(action)), []);
});
