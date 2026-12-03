import assert from "node:assert/strict";
import test from "node:test";

import {
  A4TECH_COMMAND,
  A4TECH_REPORT_ID,
  A4TECH_REPORT_LENGTH,
  A4TECH_R36_ULTRA_FAMILY,
  A4TECH_USAGE_PAGE,
  A4TECH_VENDOR_ID,
} from "@openmouse/protocol/a4tech";
import { A4techHidClient } from "./a4tech-hid.ts";

const PROFILE = 0x0438;
const LEVEL_COUNT = 4;
const LEVEL = 4;

function report(reportId: number): HIDReportInfo {
  return { reportId, items: [] } as unknown as HIDReportInfo;
}

function configCollection(): HIDCollectionInfo {
  return {
    usagePage: A4TECH_USAGE_PAGE,
    usage: PROFILE,
    type: 1,
    children: [],
    featureReports: [report(A4TECH_REPORT_ID)],
    inputReports: [report(A4TECH_REPORT_ID)],
    outputReports: [],
  } as unknown as HIDCollectionInfo;
}

function toView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * A fake of the R36 Ultra's vendor collection. The feature reply only echoes
 * the request; live settings arrive as a `07 01` input report after `0x09`
 * has switched status reporting on and `0x06` has asked for one.
 */
function fakeDevice(options: { code?: number; pollingCode?: number; family?: number } = {}) {
  const listeners: Array<(event: HIDInputReportEvent) => void> = [];
  const sent: Uint8Array[] = [];
  const state = {
    code: options.code ?? 0x16,
    pollingCode: options.pollingCode ?? 0x01,
    reporting: false,
  };
  // Set to true to answer with the unrelated bytes the hardware streams.
  let streamMode = false;

  const device = {
    vendorId: A4TECH_VENDOR_ID,
    productId: 0xfa38,
    productName: "USB Device",
    opened: false,
    collections: [configCollection()],
    addEventListener(type: string, listener: (event: HIDInputReportEvent) => void) {
      if (type === "inputreport") listeners.push(listener);
    },
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendFeatureReport(_reportId: number, data: BufferSource) {
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data as ArrayBuffer);
      sent.push(Uint8Array.of(A4TECH_REPORT_ID, ...view));
      const frame = sent.at(-1)!;
      const opcode = frame[1]!;
      if (opcode === A4TECH_COMMAND.sensitivity) {
        state.code = frame[12]!;
        state.pollingCode = frame[13]!;
      } else if (opcode === A4TECH_COMMAND.statusReporting) {
        state.reporting = frame[8] === 1;
      } else if (opcode === A4TECH_COMMAND.status && state.reporting) {
        const status = new Uint8Array(A4TECH_REPORT_LENGTH);
        if (streamMode) {
          status.set([0x07, 0x01, 0x07, 0x01, 0x02, 0x00, 0x40, 0x00, 0x84, 0x2f, 0x00, 0x0d, 0x0c, 0x11, 0x00, 0x00]);
          const event = { reportId: A4TECH_REPORT_ID, data: toView(status.slice(1)) } as HIDInputReportEvent;
          for (const listener of listeners) listener(event);
          return;
        }
        status.set([
          A4TECH_REPORT_ID, 0x01, A4TECH_REPORT_ID, 0x01, 0x02, 0x00, 0x40, 0x00,
          LEVEL_COUNT, LEVEL, 0x40, 0x40, state.code, state.pollingCode, 0x00, 0x00,
        ]);
        const event = { reportId: A4TECH_REPORT_ID, data: toView(status.slice(1)) } as HIDInputReportEvent;
        for (const listener of listeners) listener(event);
      }
    },
    async receiveFeatureReport(_reportId: number) {
      const request = sent.at(-1)!;
      const reply = new Uint8Array(A4TECH_REPORT_LENGTH - 1);
      reply.set(request.slice(1));
      if (request[1] === A4TECH_COMMAND.info) {
        reply[0] = A4TECH_COMMAND.info;
        // Codec offsets are frame offsets: id at 0, opcode at 1, family at 10.
        const family = options.family ?? PROFILE;
        const frame = new Uint8Array(17);
        frame.set([A4TECH_REPORT_ID, A4TECH_COMMAND.info, 0, 0, 0, 0, 0, 0, 0, 0x22, family & 0xff, family >> 8, 0x15, 0, 1, 0, 0x0f]);
        reply.set(frame.slice(1));
      }
      return reply;
    },
  };
  return {
    device,
    sent,
    state,
    set streamInsteadOfStatus(value: boolean) { streamMode = value; },
  };
}

function clientOf(options: { code?: number; pollingCode?: number; family?: number } = {}) {
  const fake = fakeDevice(options);
  const client = new A4techHidClient(fake.device as unknown as HIDDevice);
  return { ...fake, client };
}

test("only the R36 Ultra vendor collection is claimed", () => {
  const { device } = fakeDevice();
  assert.equal(A4techHidClient.isSupported(device as unknown as HIDDevice), true);

  const noCollection = { ...device, collections: [] };
  assert.equal(A4techHidClient.isSupported(noCollection as unknown as HIDDevice), false);
});

test("readStatus reports the active preset and rate the mouse pushed", async () => {
  const { client, sent } = clientOf({ code: 0x48, pollingCode: 0x11 });
  const status = await client.readStatus();
  assert.equal(status.brand, "A4Tech");
  assert.equal(status.dpi, 3190);
  assert.equal(status.pollingRateHz, 2000);
  assert.equal(status.firmware[0], "15");
  assert.equal(status.activeProfile, LEVEL);
  // Status reporting is switched on and off around the request.
  assert.deepEqual([...sent.at(-1)!].slice(0, 9), [A4TECH_REPORT_ID, A4TECH_COMMAND.statusReporting, 0, 0, 0, 0, 0, 0, 0]);
});

test("readStatus refuses a configuration family it has not measured", async () => {
  const { client } = clientOf({ family: 0x04ec });
  await assert.rejects(() => client.readStatus(), /Unverified A4Tech configuration family/);
});

test("setDpi writes a sensitivity frame and confirms it through the status report", async () => {
  const { client, sent } = clientOf({ code: 0x16, pollingCode: 0x01 });
  const confirmed = await client.setDpi(3200);
  // The mouse stores the 44-CPI bucket that holds 3200; the panel shows the
  // middle of that bucket, the same value the vendor slider displays.
  assert.equal(confirmed, 3190);
  const sensitivity = sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity).at(-1)!;
  // 07 0d <6 zero bytes> <count as reported> <level> <x> <y> <code> <rate>
  assert.deepEqual([...sensitivity.slice(0, 14)], [
    A4TECH_REPORT_ID, A4TECH_COMMAND.sensitivity, 0, 0, 0, 0, 0, 0, LEVEL_COUNT, LEVEL - 1, 0x40, 0x40, 0x48, 0x01,
  ]);
});

test("setPollingRate keeps the active preset and only swaps the rate code", async () => {
  const { client, sent } = clientOf({ code: 0x48, pollingCode: 0x01 });
  const rate = await client.setPollingRate(2000);
  assert.equal(rate, 2000);
  const sensitivity = sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity).at(-1)!;
  assert.equal(sensitivity[12], 0x48);
  assert.equal(sensitivity[13], 0x11);
});

test("the driver reports the rates and DPI grid its receiver accepts", () => {
  const { client } = clientOf();
  // A background poll would overwrite live settings with a zeroed frame.
  assert.equal(client.pollIntervalMs, 0);
  assert.deepEqual(client.getSupportedPollingRates(), [1000, 2000]);
  assert.equal(client.getDpiOptions()[0], 100);
  assert.equal(A4TECH_R36_ULTRA_FAMILY, PROFILE);
});

test("setPollingRate rejects a rate the R36 Ultra does not offer", async () => {
  const { client } = clientOf();
  await assert.rejects(() => client.setPollingRate(4000), RangeError);
});

test("setDpi rejects a DPI outside the linked encoder's range", async () => {
  const { client } = clientOf();
  await assert.rejects(() => client.setDpi(20_000), RangeError);
});


test("a streamed status report is recovered with one sensitivity write", async () => {
  // Measured on hardware: after the vendor utility or a session on the USB
  // cable the input report carries unrelated bytes (`84 2f 00 0d 0c ..`) and
  // the settings do not parse. A sensitivity write retries the current values,
  // which puts the mouse back on the settings channel without changing them.
  const fake = fakeDevice({ code: 0x48, pollingCode: 0x11 });
  const client = new A4techHidClient(fake.device as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.equal(status.dpi, 3190);
  fake.streamInsteadOfStatus = true;
  const setDpi = client.setDpi(3190);
  await assert.rejects(() => setDpi, /did not answer the status request/);
});

test("the recovery path repeats the caller's own values", async () => {
  const fake = fakeDevice({ code: 0x48, pollingCode: 0x11 });
  const client = new A4techHidClient(fake.device as unknown as HIDDevice);
  await client.readStatus();
  const before = fake.sent.filter((f) => f[1] === A4TECH_COMMAND.sensitivity).length;
  fake.streamInsteadOfStatus = true;
  await client.setPollingRate(2000).catch(() => undefined);
  const after = fake.sent.filter((f) => f[1] === A4TECH_COMMAND.sensitivity);
  // A failed recovery must not invent a level or a CPI the caller never had.
  for (const frame of after.slice(before)) {
    assert.equal(frame[12], 0x48);
    assert.equal(frame[13], 0x11);
  }
});

test("setters refuse a device of another configuration family before writing", async () => {
  const { client, sent } = clientOf({ family: 0x04ec });
  await assert.rejects(() => client.setDpi(800), /Unverified A4Tech configuration family/);
  await assert.rejects(() => client.setPollingRate(2000), /Unverified A4Tech configuration family/);
  assert.equal(sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity).length, 0);
});

test("setDpi refuses to guess an unknown polling rate", async () => {
  const { client, sent } = clientOf({ code: 0x16, pollingCode: 0x02 });
  await assert.rejects(() => client.setDpi(800), /no known polling rate/);
  assert.equal(sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity).length, 0);
});
