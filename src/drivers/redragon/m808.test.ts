import assert from "node:assert/strict";
import test from "node:test";

import {
  REDRAGON_CONFIG_USAGE,
  REDRAGON_CONFIG_USAGE_PAGE,
  REDRAGON_M808_PRODUCT_ID,
  REDRAGON_REPORT_ID,
  REDRAGON_VENDOR_ID,
  redragonM808EncodeDpi,
} from "@openmouse/protocol/redragon";
import { RedragonHidClient } from "./hid.ts";

/** Settings-memory model, seeded with the values read from the M808. */
class FakeM808 {
  vendorId = REDRAGON_VENDOR_ID;
  productId = REDRAGON_M808_PRODUCT_ID;
  opened = false;
  collections = [{
    usagePage: REDRAGON_CONFIG_USAGE_PAGE, usage: REDRAGON_CONFIG_USAGE, children: [],
    featureReports: [{ reportId: REDRAGON_REPORT_ID, items: [] }], inputReports: [], outputReports: [],
  }];
  memory = new Uint8Array(0x500);
  private pending: number[] = [];

  constructor() {
    this.memory.set([0x02, 0x00], 0x32);
    this.memory.set([0x04], 0x42);
    [0x0b, 0x16, 0x2d, 0x43, 0x8c].forEach((code, stage) => this.memory.set([1, code, 0, 0, 0], 0x44 + 6 * stage));
    this.memory.set([0x80, 0xff, 0, 0, 0x06, 0x02, 0x00, 0x03], 0x448);
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  async sendFeatureReport(_reportId: number, data: BufferSource): Promise<void> {
    const bytes = [...new Uint8Array(data as ArrayBuffer)];
    const [command, lo = 0, hi = 0, length = 0] = bytes;
    const address = lo | (hi << 8);
    if (command === 0xf3) this.memory.set(bytes.slice(7, 7 + length), address);
    if (command === 0xf2) {
      this.pending = [REDRAGON_REPORT_ID, 0x08, lo, 0x60 + hi, length, 0x00, 0xfa, 0xfa, ...this.memory.slice(address, address + length)];
    }
  }

  async receiveFeatureReport(): Promise<DataView> {
    return new DataView(new Uint8Array(this.pending).buffer);
  }
}

const setup = () => {
  const fake = new FakeM808();
  return { fake, client: new RedragonHidClient(fake as unknown as HIDDevice) };
};

test("M808: status reads stages, polling and lighting", async () => {
  const status = await setup().client.readStatus();
  assert.equal(status.name, "Redragon M808 Storm");
  assert.deepEqual(status.dpiStages, [500, 1000, 2000, 3000, 6200]);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.lighting?.mode, "Chase");
  assert.equal(status.lighting?.color, "#ff0000");
});

test("M808: writes a DPI stage and a static colour", async () => {
  const { fake, client } = setup();
  await client.setDpiStageValue(3, 5300);
  assert.deepEqual([...fake.memory.slice(0x56, 0x5b)], [1, redragonM808EncodeDpi(5300).value, 0, redragonM808EncodeDpi(5300).value, 0]);
  await client.setLighting({ ...(await client.readStatus()).lighting!, mode: "Static", color: "#0000ff" });
  assert.deepEqual([...fake.memory.slice(0x448, 0x450)], [0x80, 0, 0, 0xff, 0x01, 0x00, 0x02, 0x02]);
});

test("M808: rejects DPI above the sensor range", () => {
  assert.throws(() => redragonM808EncodeDpi(6300));
});
