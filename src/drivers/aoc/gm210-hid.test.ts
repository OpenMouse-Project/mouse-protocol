import assert from "node:assert/strict";
import test from "node:test";

import {
  AOC_GM210_DONGLE_COMMAND_OFFSET,
  AOC_GM210_FLASH_SECTOR_SIZE,
  AOC_GM210_MODEL_ID,
  AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH,
  AOC_GM210_RECEIVER_PID,
  AOC_GM210_REPORT_ID,
  AOC_GM210_USAGE,
  AOC_GM210_USAGE_PAGE,
  AOC_GM210_WIRED_OUTPUT_PAYLOAD_LENGTH,
  AOC_GM210_WIRED_PID,
  AOC_VENDOR_ID,
  aocGm210FlashSectorChecksum,
} from "../../aoc/index.js";
import type {} from "../webhid.js";
import { createSupportedClient, deviceBrand } from "../registry.js";
import { SUPPORTED_HID_FILTERS } from "../vendors.js";
import { AocGm210HidClient } from "./gm210-hid.js";

const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.replace(/\s+/g, "").match(/.{2}/g)!.map((b) => Number.parseInt(b, 16)));

function makeCollection(outBytes: number): HIDCollectionInfo {
  return {
    usagePage: AOC_GM210_USAGE_PAGE,
    usage: AOC_GM210_USAGE,
    children: [],
    featureReports: [],
    inputReports: [
      { reportId: AOC_GM210_REPORT_ID, items: [{ reportSize: 8, reportCount: 31 }] },
    ],
    outputReports: [
      { reportId: AOC_GM210_REPORT_ID, items: [{ reportSize: 8, reportCount: outBytes }] },
    ],
  };
}

class FakeAocGm210Device implements HIDDevice {
  vendorId = AOC_VENDOR_ID;
  productId: number;
  productName = "USB Game Mouse";
  collections: HIDCollectionInfo[];
  opened = false;
  listeners = new Set<(event: HIDInputReportEvent) => void>();
  sent: Uint8Array[] = [];

  modelReply = fromHex(
    "21 00 00 00 00 00 00 00 00 00 00 00 00 00 71 00 04 07 02 00 04 42 59 4b 43 2d 56 31 30 00 00",
  );
  stateReply = fromHex(
    "20 00 00 f0 f2 f2 f2 43 00 23 07 12 44 01 00 00 00 00 00 00 00 00 02 00 18 87 00 4e 6d 21 7c",
  );
  dpiReply = fromHex(
    "22 12 10 18 20 30 40 50 64 80 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  dongleLinkReply = fromHex(
    "20 03 13 43 07 1b 00 55 89 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
  );
  flash = new Uint8Array(0x1100).fill(0xff);
  fifo = new Uint8Array(AOC_GM210_FLASH_SECTOR_SIZE).fill(0xff);
  ignoreWrites = false;
  dropNextReplies = 0;

  constructor(viaDongle = false) {
    this.productId = viaDongle ? AOC_GM210_RECEIVER_PID : AOC_GM210_WIRED_PID;
    this.collections = [
      makeCollection(
        viaDongle ? AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH : AOC_GM210_WIRED_OUTPUT_PAYLOAD_LENGTH,
      ),
    ];
    // Populate captured hardware profile key tables and 0x1000 config block.
    const keyHeads = [
      "81 41 82 41 84 41 88 41 90 41 ff ff ff ff 02 48 01 42 ff 42 ff ff ff ff ff ff ff ff ff ff 00 30",
      "81 41 82 41 84 41 88 41 90 41 ff ff ff ff 02 48 01 42 ff 42 ff ff ff ff ff ff ff ff ff ff 01 31",
      "81 41 82 41 84 41 88 41 90 41 ff ff ff ff 02 48 01 42 ff 42 ff ff ff ff ff ff ff ff ff ff 02 32",
      "81 41 82 41 84 41 88 41 90 41 ff ff ff ff 02 48 01 42 ff 42 ff ff ff ff ff ff ff ff ff ff 03 33",
    ];
    keyHeads.forEach((hex, profile) => {
      this.flash.set(fromHex(hex), profile * 0x400);
    });
    const cfgHead = fromHex(
      "ff ff ff ff 01 ff ff ff f3 00 11 00 ff 00 00 ff"
      + "e2 08 22 00 ff 00 00 ff e2 08 22 00 ff ff 00 ff"
      + "e2 08 22 00 00 ff 00 ff e2 08 22 00 00 00 ff ff"
      + "e2 08 22 00 00 ff ff ff e2 08 22 00 ff 00 ff ff"
      + "e2 08 22 00 ff ff 00 ff e2 08 22 00 ff 3f 7f ff"
      + "f2 00 f0 00 ff ff ff ff f2 00 22 00 ff ff ff ff"
      + "f3 00 00 00 ff ff ff ff f4 00 00 00 ff ff ff ff",
    );
    this.flash.set(cfgHead, 0x1000);
    this.flash[0x10fe] = 0xd3;
    this.flash[0x10ff] = 0x01;
  }

  async open(): Promise<void> {
    this.opened = true;
  }
  async close(): Promise<void> {
    this.opened = false;
  }
  addEventListener(_type: "inputreport", listener: (event: HIDInputReportEvent) => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "inputreport", listener: (event: HIDInputReportEvent) => void): void {
    this.listeners.delete(listener);
  }
  async sendFeatureReport(): Promise<void> {
    assert.fail("Expected output report, not feature report");
  }
  async receiveFeatureReport(): Promise<DataView> {
    assert.fail("Expected input report, not feature report");
  }

  emit(reportId: number, payload: Uint8Array): void {
    const event = Object.assign(new Event("inputreport"), {
      device: this,
      reportId,
      data: new DataView(payload.buffer, payload.byteOffset, payload.byteLength),
    });
    for (const listener of this.listeners) listener(event);
  }

  async sendReport(reportId: number, data: BufferSource): Promise<void> {
    assert.ok(this.opened);
    assert.equal(reportId, AOC_GM210_REPORT_ID);
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
    const expectedLen = this.productId === AOC_GM210_RECEIVER_PID
      ? AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH
      : AOC_GM210_WIRED_OUTPUT_PAYLOAD_LENGTH;
    assert.equal(bytes.length, expectedLen);
    this.sent.push(Uint8Array.from(bytes));

    if (this.dropNextReplies > 0) {
      this.dropNextReplies -= 1;
      return;
    }

    const wireOp = bytes[0]!;
    if (this.productId === AOC_GM210_RECEIVER_PID && wireOp === 0x20) {
      this.emit(AOC_GM210_REPORT_ID, this.dongleLinkReply.slice());
      return;
    }

    const offset = this.productId === AOC_GM210_RECEIVER_PID ? AOC_GM210_DONGLE_COMMAND_OFFSET : 0;
    const cmd = wireOp - offset;

    if (cmd === 0x21) {
      const reply = this.modelReply.slice();
      reply[0] = wireOp;
      this.emit(AOC_GM210_REPORT_ID, reply);
      return;
    }

    if (cmd === 0x20) {
      if (!this.ignoreWrites) {
        const b1 = bytes[1]!;
        const b2 = bytes[2]!;
        if ((b1 & 0xfc) === 0x20 && b2 === 0x00) {
          this.stateReply[1] = b1 & 0x03;
        } else if (b1 === 0x00 && b2 === 0x0f) {
          for (let i = 0; i < 4; i += 1) {
            this.stateReply[3 + i] = (this.stateReply[3 + i]! & 0xf0) | (bytes[3 + i]! & 0x07);
          }
        } else if (b1 === 0x00 && b2 === 0xf0) {
          for (let i = 0; i < 4; i += 1) {
            this.stateReply[3 + i] = (this.stateReply[3 + i]! & 0x0f) | (bytes[3 + i]! & 0xf0);
          }
        } else if (b1 === 0x40 && b2 === 0x00) {
          this.stateReply[11] = bytes[11]!;
          this.stateReply[12] = bytes[12]!;
          this.stateReply[13] = bytes[13]!;
        } else if (b1 === 0x00 && b2 === 0x00 && (bytes[7]! & 0xc0) === 0xc0) {
          this.stateReply[7] = (bytes[7]! & 0x3f) | 0x40;
          this.stateReply[9] = bytes[9]! & 0x77;
          this.stateReply[10] = bytes[10]! & 0x07;
        }
      }
      const reply = this.stateReply.slice();
      reply[0] = wireOp;
      this.emit(AOC_GM210_REPORT_ID, reply);
      return;
    }

    if (cmd === 0x22) {
      if (bytes[1] === 0x80 && !this.ignoreWrites) {
        this.dpiReply.set(bytes.subarray(2, 10), 2);
      }
      const reply = this.dpiReply.slice();
      reply[0] = wireOp;
      this.emit(AOC_GM210_REPORT_ID, reply);
      return;
    }

    if (cmd === 0x12) {
      const addr = bytes[1]! | (bytes[2]! << 8);
      const len = bytes[3]!;
      const reply = new Uint8Array(31);
      reply[0] = wireOp;
      reply[1] = bytes[1]!;
      reply[2] = bytes[2]!;
      reply[3] = len;
      reply.set(this.flash.subarray(addr, addr + len), 4);
      this.emit(AOC_GM210_REPORT_ID, reply);
      return;
    }

    if (cmd === 0x13) {
      const page = bytes[1]!;
      assert.equal(bytes[2], (~page) & 0xff);
      assert.equal(bytes[3], 0x55);
      assert.equal(bytes[4], 0xaa);
      this.fifo.fill(0xff);
      const reply = new Uint8Array(31);
      reply[0] = wireOp;
      this.emit(AOC_GM210_REPORT_ID, reply);
      return;
    }

    if (cmd === 0x11) {
      const off = bytes[1]!;
      const len = bytes[2]!;
      this.fifo.set(bytes.subarray(3, 3 + len), off);
      const reply = new Uint8Array(31);
      reply[0] = wireOp;
      this.emit(AOC_GM210_REPORT_ID, reply);
      return;
    }

    if (cmd === 0x10) {
      const addr = bytes[1]! | (bytes[2]! << 8);
      assert.equal(bytes[4], 0xa5);
      const sum = bytes[5]! | (bytes[6]! << 8);
      assert.equal(sum, aocGm210FlashSectorChecksum(this.fifo));
      if (!this.ignoreWrites) {
        this.flash.set(this.fifo, addr);
      }
      const reply = new Uint8Array(31);
      reply[0] = wireOp;
      reply[1] = bytes[1]!;
      reply[2] = bytes[2]!;
      reply[4] = 0x01;
      this.emit(AOC_GM210_REPORT_ID, reply);
      return;
    }

    assert.fail(`Unexpected AOC GM210 command 0x${cmd.toString(16)}`);
  }
}

test("registers AOC GM210 wired and receiver filters and routes cleanly", () => {
  for (const viaDongle of [false, true]) {
    const dev = new FakeAocGm210Device(viaDongle);
    const client = createSupportedClient(dev);
    assert.ok(client instanceof AocGm210HidClient);
    assert.equal(deviceBrand(client), "AOC");
    assert.ok(
      SUPPORTED_HID_FILTERS.some(
        (f) =>
          f.vendorId === AOC_VENDOR_ID
          && f.productId === dev.productId
          && f.usagePage === AOC_GM210_USAGE_PAGE
          && f.usage === AOC_GM210_USAGE,
      ),
    );
  }

  // Unrelated collection on the same VID:PID is rejected.
  const wrongColl = new FakeAocGm210Device(false);
  wrongColl.collections = [{
    usagePage: 0x0001,
    usage: 0x0002,
    children: [],
    featureReports: [],
    inputReports: [],
    outputReports: [],
  }];
  assert.equal(createSupportedClient(wrongColl), null);
});

test("reads captured wired AOC GM210 status including DPI, advanced, and buttons", async () => {
  const dev = new FakeAocGm210Device(false);
  const client = new AocGm210HidClient(dev);
  const status = await client.readStatus();

  assert.equal(status.brand, "AOC");
  assert.equal(status.name, "GM210");
  assert.equal(status.modelId, `0x${AOC_GM210_MODEL_ID.toString(16).padStart(8, "0")}`);
  assert.deepEqual(status.firmware, ["7.02"]);
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.connectionDetail, "USB-C");
  assert.equal(status.batteryPercent, null);
  assert.equal(status.batteryState, "Unknown");
  assert.equal(status.activeProfile, 1);
  assert.equal(status.profileCount, 4);
  assert.equal(status.dpi, 800);
  assert.equal(status.activeDpiStage, 0);
  assert.deepEqual(status.dpiStages, [800, 1200, 1600, 2400, 3200, 4000, 5000, 6400]);
  assert.deepEqual(status.dpiStageColors, [
    "#ff0000", "#ffff00", "#00ff00", "#0000ff",
    "#00ffff", "#ff00ff", "#ffff00", "#ff3f7f",
  ]);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.liftOffDistance, "Medium");
  assert.equal(status.rippleControl, false);
  assert.equal(status.sleepTimeout, 60);
  assert.equal(status.deepSleepMinutes, 10);
  assert.equal(status.lighting, undefined);
  assert.equal(status.lightingZones, undefined);
  assert.equal(status.buttonMappings?.["Left"], "Left Click");
  assert.equal(status.buttonMappings?.["DPI"], "DPI Cycle");
  assert.deepEqual(status.fixedButtons, ["Left"]);
  assert.deepEqual(client.getSleepOptions(), [10, 30, 60, 120, 180, 300, 600]);

  // Second readStatus() reuses the cached 0x1000 config block instead of re-reading 10 flash chunks.
  const sentBefore = dev.sent.length;
  await client.readStatus();
  const configReads = dev.sent
    .slice(sentBefore)
    .filter((pkt) => pkt[0] === 0x12 && pkt[2] === 0x10);
  assert.equal(configReads.length, 0);

  await client.close();
  assert.equal(dev.opened, false);
});

test("reads 2.4 GHz dongle battery and applies +0x40 offset to mouse commands", async () => {
  const dev = new FakeAocGm210Device(true);
  const client = new AocGm210HidClient(dev);
  const status = await client.readStatus();

  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.connectionDetail, "2.4 GHz receiver");
  assert.equal(status.batteryPercent, 85); // 0x55
  assert.equal(status.batteryState, "Discharging");
  // First command is dongle link status (0x20), second is mouse model (0x21 + 0x40 = 0x61).
  assert.equal(dev.sent[0]![0], 0x20);
  assert.equal(dev.sent[1]![0], 0x61);

  // Passive battery push triggers notification callback.
  let notified = 0;
  await client.startNotifications(() => {
    notified += 1;
  });
  const push = dev.dongleLinkReply.slice();
  push[7] = 0x80 | 90; // charging, 90%
  dev.emit(AOC_GM210_REPORT_ID, push);
  assert.equal(notified, 1);

  await client.close();
});

test("rejects another OEM mouse sharing 32C2:0024 with a different model ID", async () => {
  const dev = new FakeAocGm210Device(false);
  // Jedel GWH-115 model ID 0x00710247
  dev.modelReply[0x0f] = 0x02;
  dev.modelReply[0x10] = 0x47;
  const client = new AocGm210HidClient(dev);
  await assert.rejects(client.readStatus(), /0x00710247/);
  await client.close();
});

test("verifies all settings writes and flash button remapping via read-back", async () => {
  const dev = new FakeAocGm210Device(false);
  const client = new AocGm210HidClient(dev);

  assert.equal(await client.setProfile(2), 2);
  assert.equal(await client.setActiveDpiStage(3), 3);
  assert.equal(await client.setDpi(2600), 2600);
  assert.equal(await client.setDpiStageValue(0, 1000), 1000);
  assert.equal(await client.setDpiStageCount(4), 4);
  assert.equal(await client.setPollingRate(500), 500);
  assert.equal(await client.setLiftOffDistance("High"), "High");
  assert.equal(await client.setRippleControl(true), true);
  assert.equal(await client.setSleepTimeout(120), 120);

  // DPI stage indicator colors can be updated in the 0x1000 config block.
  assert.equal(await client.setDpiStageColor(1, "#224466"), "#224466");
  assert.deepEqual(Array.from(dev.flash.subarray(0x101c, 0x101f)), [0x22, 0x44, 0x66]);

  await client.setButtonMapping("Middle", "Mute");
  let status = await client.readStatus();
  assert.equal(status.activeProfile, 2);
  assert.equal(status.dpi, 2600);
  assert.deepEqual(status.dpiStages, [1000, 1200, 1600, 2600]);
  assert.equal(status.dpiStageColors?.[1], "#224466");
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.liftOffDistance, "High");
  assert.equal(status.rippleControl, true);
  assert.equal(status.sleepTimeout, 120);
  assert.equal(status.buttonMappings?.["Middle"], "Mute");

  // Left button is protected.
  await assert.rejects(client.setButtonMapping("Left", "Disabled"), /left button/i);

  // Reset buttons restores Middle Click.
  await client.resetButtonMappings();
  status = await client.readStatus();
  assert.equal(status.buttonMappings?.["Middle"], "Middle Click");

  // Read-back failure is detected when device ignores writes.
  dev.ignoreWrites = true;
  await assert.rejects(client.setPollingRate(250), /read-back/);
  await assert.rejects(client.setDpiStageValue(0, 800), /read-back/);
  await assert.rejects(client.setButtonMapping("Middle", "Mute"), /read-back/);
  await assert.rejects(client.setDpiStageColor(0, "#112233"), /read-back/);

  // Transient dropped reply succeeds on retry.
  dev.ignoreWrites = false;
  dev.dropNextReplies = 1;
  assert.equal(await client.setPollingRate(250), 250);

  await client.close();
});
