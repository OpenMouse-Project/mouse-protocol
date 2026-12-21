import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  REDRAGON_CONFIG_USAGE,
  REDRAGON_CONFIG_USAGE_PAGE,
  REDRAGON_M908_BUTTON_NAMES,
  REDRAGON_M908_PRODUCT_ID,
  REDRAGON_REPORT_ID,
  REDRAGON_VENDOR_ID,
  redragonM908EncodeButtonAction,
  redragonM908EncodeDpi,
} from "@openmouse/protocol/redragon";
import type { MouseLighting } from "@openmouse/protocol/drivers/mouse-types";
import { RedragonHidClient } from "./hid.ts";

const hex = (text: string): number[] => text.match(/../g)!.map((byte) => parseInt(byte, 16));

/** The settings memory read from an M908 on 2026-12-14. */
function dumpedMemory(): Uint8Array {
  const memory = new Uint8Array(0x500);
  const text = readFileSync(new URL("../../../captures/redragon-m908/memory-dump.hex", import.meta.url), "utf8");
  for (const line of text.split("\n")) {
    const match = /^([0-9a-f]{4}): ((?:[0-9a-f]{2} ?){8})$/.exec(line.trim());
    if (match) memory.set(hex(match[2]!.replaceAll(" ", "")), parseInt(match[1]!, 16));
  }
  return memory;
}

/** Settings-memory model of the M908 config channel (M901 answer header, 0x60 + addressHigh). */
class FakeM908 {
  vendorId = REDRAGON_VENDOR_ID;
  productId = REDRAGON_M908_PRODUCT_ID;
  productName = "USB Gaming Mouse";
  opened = false;
  collections: HIDCollectionInfo[] = [{
    usagePage: REDRAGON_CONFIG_USAGE_PAGE,
    usage: REDRAGON_CONFIG_USAGE,
    children: [],
    featureReports: [{ reportId: REDRAGON_REPORT_ID, items: [] }],
    inputReports: [],
    outputReports: [],
  }];
  memory = dumpedMemory();
  readonly sent: number[][] = [];
  private inSession = false;
  private pending: number[] | null = null;

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  async sendFeatureReport(reportId: number, data: BufferSource): Promise<void> {
    assert.equal(reportId, REDRAGON_REPORT_ID);
    const bytes = [...new Uint8Array(data as ArrayBuffer)];
    this.sent.push(bytes);
    const [command, lo = 0, hi = 0, length = 0] = bytes;
    const address = lo | (hi << 8);
    if (command === 0xf5) this.inSession = bytes[1] === 0x00;
    else if (command === 0xf3) {
      if (!this.inSession && address !== 0x2c) throw new Error("write outside the F5 bracket");
      this.memory.set(bytes.slice(7, 7 + length), address);
    } else if (command === 0xf2) {
      this.pending = [REDRAGON_REPORT_ID, 0x08, lo, 0x60 + hi, length, 0x00, 0xfa, 0xfa, ...this.memory.slice(address, address + length)];
    } else if (command !== 0xf1) throw new Error(`unexpected command ${command}`);
  }

  async receiveFeatureReport(reportId: number): Promise<DataView> {
    assert.equal(reportId, REDRAGON_REPORT_ID);
    const answer = new Uint8Array(this.pending ?? []);
    this.pending = null;
    return new DataView(answer.buffer);
  }
}

const client = (fake = new FakeM908()) => new RedragonHidClient(fake as unknown as HIDDevice);

test("isSupported accepts the M908 PID with the config collection only", () => {
  assert.equal(RedragonHidClient.isSupported(new FakeM908() as unknown as HIDDevice), true);
  const noConfig = new FakeM908();
  noConfig.collections = [];
  assert.equal(RedragonHidClient.isSupported(noConfig as unknown as HIDDevice), false);
});

test("readStatus decodes the dumped profile: stages, polling and side keys", async () => {
  const status = await client().readStatus();
  assert.equal(status.name, "Redragon M908 Impact");
  assert.deepEqual(status.dpiStages, [3100, 3500, 4500, 5000, 6200]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 4500);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.activeProfile, 1);

  const buttons = status.buttonMappings!;
  assert.deepEqual(Object.keys(buttons), [...REDRAGON_M908_BUTTON_NAMES]);
  assert.equal(buttons["Left"], "Left click");
  assert.equal(buttons["Fire"], "Rapid fire");
  assert.equal(buttons["DPI up"], "DPI up");
  assert.equal(buttons["Side 1"], "Back");
  assert.equal(buttons["Side 2"], "Key 2");
  assert.equal(buttons["Side 8"], "Volume down");
  assert.equal(buttons["Side 9"], "Volume up");
  assert.equal(buttons["Side 11"], "Play/pause");
  assert.equal(buttons["Side 12"], "Next track");
  assert.equal(buttons["Wheel up"], "Scroll up");
  assert.equal(buttons["Wheel down"], "Scroll down");
});

test("the factory profile's side keys read as SINGLE KEY 1-0, keypad + and -", async () => {
  const fake = new FakeM908();
  fake.memory[0x2c] = 1;
  const buttons = (await client(fake).readStatus()).buttonMappings!;
  assert.equal(buttons["Side 1"], "Key 1");
  assert.equal(buttons["Side 10"], "Key 0");
});

test("DPI uses the 0xCFF table and names the M908 in range errors", async () => {
  assert.deepEqual(redragonM908EncodeDpi(500), { dpi: 500, value: 11, range: 0 });
  assert.deepEqual(redragonM908EncodeDpi(800), { dpi: 800, value: 18, range: 0 });
  assert.throws(() => redragonM908EncodeDpi(100), /Redragon M908 DPI 100 is outside/);

  const fake = new FakeM908();
  assert.equal(await client(fake).setDpiStageValue(0, 800), 800);
  assert.deepEqual([...fake.memory.subarray(0x0044, 0x0049)], [1, 18, 0, 18, 0]);
});

test("a button write lands in its slot only, as SINGLE KEY or a media action", async () => {
  assert.deepEqual(redragonM908EncodeButtonAction("Key A"), [0x90, 0x00, 0x04, 0x00]);
  const fake = new FakeM908();
  const before = fake.memory.slice();
  await client(fake).setButtonMapping("Side 3", "Mute");
  assert.deepEqual([...fake.memory.subarray(0x00a2, 0x00a6)], [0x8e, 0x01, 0xe2, 0x00]);
  for (let address = 0; address < before.length; address++) {
    if (address < 0x00a2 || address >= 0x00a6) assert.equal(fake.memory[address], before[address], `0x${address.toString(16)}`);
  }
});

test("lighting reads the active profile's block by mode and kind", async () => {
  const lighting = (await client().readStatus()).lighting!;
  // Dumped block 1: 80 be 02 fc 01 04 04 02 -> Breathing, as seen on the unit.
  assert.equal(lighting.mode, "Breathing single");
  assert.equal(lighting.color, "#be02fc");
  assert.deepEqual(lighting.modes, ["Static", "Breathing single", "Spectrum", "Single Flash", "Wave", "Chase", "Reactive", "Off"]);
  assert.deepEqual(lighting.colorModes, ["Static", "Breathing single"]);
  assert.equal(lighting.brightnessLevels, undefined);

  // Factory profiles: 02/00 is the vendor app's Wave.
  const factory = new FakeM908();
  factory.memory[0x2c] = 1;
  assert.equal((await client(factory).readStatus()).lighting!.mode, "Wave");

  // Mode 03 is not a vendor-app effect.
  const unknown = new FakeM908();
  unknown.memory[0x44c] = 0x03;
  assert.equal((await client(unknown).readStatus()).lighting!.mode, null);
});

test("lighting writes match the vendor app's Apply for each effect", async () => {
  const fake = new FakeM908();
  const block = () => [...fake.memory.subarray(0x448, 0x450)];
  fake.memory[0x44f] = 0x01;

  await client(fake).setLighting({ mode: "Static", color: "#0000ff" } as MouseLighting);
  assert.deepEqual(block(), [0x80, 0x00, 0x00, 0xff, 0x01, 0x00, 0x02, 0x02]); // app: Full lighted, blue

  await client(fake).setLighting({ mode: "Breathing single", color: "#0000ff" } as MouseLighting);
  assert.deepEqual(block(), [0x80, 0x00, 0x00, 0xff, 0x01, 0x04, 0x04, 0x02]); // app: Breathing, blue

  await client(fake).setLighting({ mode: "Single Flash", color: "#00ff00" } as MouseLighting);
  assert.deepEqual(block(), [0x80, 0x00, 0x00, 0xff, 0x01, 0x04, 0x10, 0x02]);

  await client(fake).setLighting({ mode: "Reactive" } as MouseLighting);
  assert.deepEqual(block(), [0x80, 0x00, 0x00, 0xff, 0x07, 0x04, 0x00, 0x02]);

  await client(fake).setLighting({ mode: "Off" } as MouseLighting);
  assert.deepEqual(block(), [0x80, 0x00, 0x00, 0xff, 0x00, 0x00, 0x00, 0x02]); // app: Off

  await client(fake).setLighting({ mode: "Wave" } as MouseLighting);
  assert.deepEqual(block(), [0x80, 0x00, 0x00, 0xff, 0x02, 0x04, 0x00, 0x02]); // factory Wave

  assert.deepEqual([...fake.memory.subarray(0x450, 0x458)], [0x80, 0xff, 0x00, 0x00, 0x02, 0x04, 0x00, 0x02]);
  await assert.rejects(client(fake).setLighting({ mode: "Neon" } as MouseLighting), /no "Neon" lighting effect/);
});
