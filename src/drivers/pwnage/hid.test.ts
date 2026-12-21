import assert from "node:assert/strict";
import test from "node:test";
import {
  PWNAGE_PACKET_LENGTH,
  PWNAGE_STATUS_OK,
  PWNAGE_VENDOR_ID,
  PwnageCommand,
  pwnageGetBatteryRequest,
  pwnageGetDpiStagesRequest,
  pwnageGetLodRequest,
  pwnageGetPollingRequest,
  pwnageSetDebounceRequest,
  pwnageSetLodRequest,
  pwnageSetPollingRequest,
} from "../../pwnage/index.ts";
import { PwnageHidClient } from "./hid.ts";

function fakeDevice(productId: number, responder?: (req: Uint8Array) => Uint8Array): HIDDevice {
  let lastRequest = new Uint8Array(PWNAGE_PACKET_LENGTH);
  return {
    vendorId: PWNAGE_VENDOR_ID,
    productId,
    productName: "Pwnage StormBreaker Max CF",
    opened: false,
    collections: [
      {
        usagePage: 0xff00,
        usage: 0x01,
        featureReports: [
          {
            reportId: 0,
            items: [{ reportSize: 8, reportCount: PWNAGE_PACKET_LENGTH }],
          },
        ],
      },
    ],
    async open() {
      (this as { opened: boolean }).opened = true;
    },
    async close() {
      (this as { opened: boolean }).opened = false;
    },
    async sendFeatureReport(_reportId: number, data: BufferSource) {
      lastRequest = new Uint8Array(
        ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data.slice(0),
      );
    },
    async receiveFeatureReport() {
      const reply = responder ? responder(lastRequest) : new Uint8Array(PWNAGE_PACKET_LENGTH);
      return new DataView(reply.buffer, reply.byteOffset, reply.byteLength);
    },
  } as unknown as HIDDevice;
}

test("PwnageHidClient recognizes StormBreaker Max CF wired and wireless PIDs", () => {
  assert.equal(PwnageHidClient.isSupported(fakeDevice(0x2003)), true);
  assert.equal(PwnageHidClient.isSupported(fakeDevice(0x2004)), true);
  assert.equal(PwnageHidClient.isSupported(fakeDevice(0x9999)), false);
});

test("Pwnage frame builders match stormbreaker_1 WASM wire layout", () => {
  assert.deepEqual([...pwnageGetBatteryRequest().slice(0, 6)], [0x00, 0x00, 0x02, 0x02, 0x00, 0x83]);
  assert.deepEqual([...pwnageGetPollingRequest().slice(0, 7)], [0x00, 0x00, 0x02, 0x02, 0x01, 0x80, 0x01]);
  assert.deepEqual([...pwnageSetPollingRequest(8000).slice(0, 8)], [0x00, 0x00, 0x02, 0x02, 0x01, 0x00, 0x01, 0x80]);
  assert.deepEqual([...pwnageGetDpiStagesRequest().slice(0, 7)], [0x00, 0x00, 0x02, 0x02, 0x01, 0x81, 0x01]);
  assert.deepEqual([...pwnageGetLodRequest().slice(0, 7)], [0x00, 0x00, 0x02, 0x02, 0x01, 0x88, 0x01]);
  assert.deepEqual([...pwnageSetLodRequest("Medium").slice(0, 8)], [0x00, 0x00, 0x02, 0x02, 0x01, 0x08, 0x01, 0x01]);
  assert.deepEqual([...pwnageSetDebounceRequest(4).slice(0, 8)], [0x00, 0x00, 0x02, 0x03, 0x00, 0x08, 0x01, 0x04]);
});

test("PwnageHidClient reads status from StormBreaker Max CF wireless receiver", async () => {
  const device = fakeDevice(0x2004, (req) => {
    const reply = new Uint8Array(PWNAGE_PACKET_LENGTH);
    reply[0] = PWNAGE_STATUS_OK;
    reply[4] = req[4]!;
    reply[5] = req[5]!;
    reply[6] = req[6]!;
    if (req[4] === 0x00 && req[5] === PwnageCommand.getFirmware) {
      reply.set([0, 0, 0, 16], 6);
    } else if (req[4] === 0x00 && req[5] === PwnageCommand.getBattery) {
      reply[6] = 0;
      reply[7] = 85;
    } else if (req[4] === 0x01 && req[5] === PwnageCommand.getPolling) {
      reply[7] = 0x40; // 4000 Hz
    } else if (req[4] === 0x01 && req[5] === PwnageCommand.getDpiStages) {
      reply[7] = 2; // 2 stages: 800, 1600
      reply.set([0x03, 0x20, 0x03, 0x20, 0x06, 0x40, 0x06, 0x40], 8);
    } else if (req[4] === 0x01 && req[5] === PwnageCommand.getActiveDpi) {
      reply[7] = 2; // stage 2 (1600)
    } else if (req[4] === 0x01 && req[5] === PwnageCommand.getLod) {
      reply[7] = 1; // Medium
    } else if (req[4] === 0x00 && req[5] === PwnageCommand.getSleep) {
      reply[7] = 0x01;
      reply[8] = 0x2c; // 300s
    } else if (req[4] === 0x00 && req[5] === PwnageCommand.getDebounce) {
      reply[7] = 4;
    } else if (req[4] === 0x01 && req[5] === PwnageCommand.getMotionSync) {
      reply[7] = 1;
    } else if (req[4] === 0x01 && req[5] === PwnageCommand.getAngleSnap) {
      reply[7] = 0;
    } else if (req[4] === 0x01 && req[5] === PwnageCommand.getRippleControl) {
      reply[7] = 1;
    }
    return reply;
  });

  const client = new PwnageHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.brand, "Pwnage");
  assert.equal(status.name, "Pwnage StormBreaker Max CF");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.batteryPercent, 85);
  assert.equal(status.dpi, 1600);
  assert.equal(status.pollingRateHz, 4000);
  assert.equal(status.liftOffDistance, "Medium");
  assert.equal(status.sleepTimeout, 300);
  assert.equal(status.debounceMs, 4);
  assert.equal(status.motionSync, true);
  assert.equal(status.angleSnapping, false);
  assert.equal(status.rippleControl, true);
  assert.deepEqual(status.firmware, ["Mouse 0.0.0.16"]);
});
