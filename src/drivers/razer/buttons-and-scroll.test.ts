import assert from "node:assert/strict";
import test from "node:test";

import {
  RAZER_EXTENDED_KEY_MODIFIERS,
  RAZER_HYPERSHIFT_LAYER,
  RAZER_PACKET_LENGTH,
  RAZER_PHYSICAL_BUTTON_ID,
  RAZER_STATUS,
  razerChecksum,
} from "@openmouse/protocol/razer";
import { RAZER_PRODUCTS } from "@openmouse/protocol/razer-devices";
import { RazerHidClient } from "./hid.ts";

(globalThis as unknown as { window: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } }).window = {
  setTimeout: (fn: () => void) => setTimeout(fn, 0),
  clearTimeout,
};

function buildReply(request: Uint8Array, args: number[], status: number = RAZER_STATUS.ok): Uint8Array {
  const reply = new Uint8Array(RAZER_PACKET_LENGTH);
  reply[0] = status;
  reply[1] = request[1]!;
  reply[5] = request[5]!;
  reply[6] = request[6]!;
  reply[7] = request[7]!;
  for (let i = 0; i < args.length; i += 1) reply[8 + i] = args[i]!;
  reply[88] = razerChecksum(reply);
  return reply;
}

class FakeBasiliskV3 {
  readonly vendorId = 0x1532;
  readonly productId = 0x0099; // Basilisk V3
  readonly productName = "Razer Basilisk V3";
  readonly collections = [{ usagePage: 0x01, usage: 0x02, children: [] }];
  opened = false;
  private lastReply = new Uint8Array(RAZER_PACKET_LENGTH);

  readonly buttonStore = new Map<string, number[]>();
  scrollMode = 0x00;
  scrollAccel = 0x00;
  smartReel = 0x00;

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  async sendFeatureReport(_reportId: number, data: Uint8Array): Promise<void> {
    const cmdClass = data[6]!;
    const cmdId = data[7]!;
    if (cmdClass === 0x02 && cmdId === 0x8c) {
      const key = `${data[8]}:${data[9]}:${data[10]}`;
      const action = this.buttonStore.get(key) ?? [0x01, 0x01, data[9]!, 0, 0, 0, 0];
      this.lastReply = buildReply(data, [data[8]!, data[9]!, data[10]!, ...action]);
      return;
    }
    if (cmdClass === 0x02 && cmdId === 0x0c) {
      const key = `${data[8]}:${data[9]}:${data[10]}`;
      this.buttonStore.set(key, Array.from(data.slice(11, 18)));
      this.lastReply = buildReply(data, Array.from(data.slice(8, 18)));
      return;
    }
    if (cmdClass === 0x02 && cmdId === 0x94) {
      this.lastReply = buildReply(data, [0x01, this.scrollMode]);
      return;
    }
    if (cmdClass === 0x02 && cmdId === 0x14) {
      this.scrollMode = data[9]!;
      this.lastReply = buildReply(data, [0x01, this.scrollMode]);
      return;
    }
    if (cmdClass === 0x02 && cmdId === 0x96) {
      this.lastReply = buildReply(data, [0x01, this.scrollAccel]);
      return;
    }
    if (cmdClass === 0x02 && cmdId === 0x16) {
      this.scrollAccel = data[9]!;
      this.lastReply = buildReply(data, [0x01, this.scrollAccel]);
      return;
    }
    if (cmdClass === 0x02 && cmdId === 0x97) {
      this.lastReply = buildReply(data, [0x01, this.smartReel]);
      return;
    }
    if (cmdClass === 0x02 && cmdId === 0x17) {
      this.smartReel = data[9]!;
      this.lastReply = buildReply(data, [0x01, this.smartReel]);
      return;
    }
    if (cmdClass === 0x05 && cmdId === 0x80) {
      this.lastReply = buildReply(data, [0x02]);
      return;
    }
    if (cmdClass === 0x05 && cmdId === 0x81) {
      this.lastReply = buildReply(data, [0x05, 0x01, 0x02, 0x00, 0x00, 0x00]);
      return;
    }
    if (cmdClass === 0x00 && cmdId === 0x81) {
      this.lastReply = buildReply(data, [0x01, 0x02]); // firmware 1.2
      return;
    }
    if (cmdClass === 0x04 && cmdId === 0x85) {
      this.lastReply = buildReply(data, [0x01, 0x03, 0x20, 0x03, 0x20]); // 800 DPI
      return;
    }
    if (cmdClass === 0x00 && cmdId === 0x85) {
      this.lastReply = buildReply(data, [0x01]); // 1000 Hz
      return;
    }
    this.lastReply = buildReply(data, [], RAZER_STATUS.unsupported);
  }

  async receiveFeatureReport(): Promise<DataView> {
    return new DataView(this.lastReply.buffer.slice(0));
  }
}

test("RazerHidClient reads and writes structured class 0x02 button actions across layers and profiles", async () => {
  const device = new FakeBasiliskV3();
  const client = new RazerHidClient(device as unknown as HIDDevice);

  const layout = client.getButtonLayout();
  assert.ok(layout && layout.length === 13);

  const written = await client.setButtonAction(
    RAZER_PHYSICAL_BUTTON_ID.sniperClutch,
    { kind: "dpiClutch", x: 400, y: 400 },
    { profile: 1, layer: 0 },
  );
  assert.equal(written.label, "DPI Clutch (400)");

  const hsWritten = await client.setButtonAction(
    RAZER_PHYSICAL_BUTTON_ID.tiltLeft,
    { kind: "keyboard", mods: RAZER_EXTENDED_KEY_MODIFIERS.leftCtrl, usage: 0x06 },
    { profile: 1, layer: RAZER_HYPERSHIFT_LAYER },
  );
  assert.equal(hsWritten.label, "Ctrl+C");

  const readBack = await client.readButtonAction(RAZER_PHYSICAL_BUTTON_ID.tiltLeft, {
    profile: 1,
    layer: RAZER_HYPERSHIFT_LAYER,
  });
  assert.equal(readBack.label, "Ctrl+C");

  const profiles = await client.readOnboardProfiles();
  assert.deepEqual(profiles, { totalSlots: 5, enabledProfiles: [1, 2] });
});

test("RazerHidClient reads and writes Basilisk V3 HyperScroll wheel controls with read-back", async () => {
  const device = new FakeBasiliskV3();
  const client = new RazerHidClient(device as unknown as HIDDevice);

  assert.deepEqual(await client.readScrollWheelConfig(), {
    mode: "Tactile",
    acceleration: false,
    smartReel: false,
  });

  assert.equal(await client.setScrollMode("Free-spin"), "Free-spin");
  assert.equal(await client.setScrollAcceleration(true), true);
  assert.equal(await client.setScrollSmartReel(true), true);

  assert.deepEqual(await client.readScrollWheelConfig(), {
    mode: "Free-spin",
    acceleration: true,
    smartReel: true,
  });

  const status = await client.readStatus();
  assert.equal(status.razerButtonLayout?.length, 13);
  assert.equal(status.razerScrollMode, "Free-spin");
  assert.equal(status.razerScrollAcceleration, true);
  assert.equal(status.razerScrollSmartReel, true);
});

test("newly added OpenRazer mouse PIDs are registered honestly as unverified", () => {
  for (const pid of [0x005f, 0x00da, 0x00db, 0x00e0]) {
    const product = RAZER_PRODUCTS.get(pid);
    assert.ok(product, `missing 0x${pid.toString(16)}`);
    assert.equal(product.verified, false);
  }
});
