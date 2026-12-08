import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeHecateG3mProReply,
  decodeHecateG3mProSettings,
  editHecateG3mProProfile,
  encodeHecateG3mProRead,
  HECATE_G3M_PRO_READ_COMMAND,
} from "@openmouse/protocol/hecate";
import type {} from "../webhid.js";
import { createSupportedClient } from "../registry.js";
import { SUPPORTED_HID_FILTERS } from "../vendors.js";
import { HecateG3mProHidClient } from "./g3m-pro-hid.js";

// Output prefix (including report 4), followed by returned data. The receiver
// echoes the prefix in its input report. Trailing zero padding is omitted.
const transcript = [
  ["04aa00aa00000000", "ff"],
  ["0401000100000000", ""],
  ["041b000318000000", "aa550000202a180001953332070232000004000000000000"],
  ["042500030a180000", "00000000000000000000"],
  ["0406000501000000", "00"],
  ["041d000518000000", "00000402000100ff000000030100010007004006ff000001"],
  ["0435000518180000", "000b00800cfe6523010013008813fce51401001700641900"],
  ["044d000518300000", "c40001001b00900100ce7f01001f00900109008701003100"],
  ["045900050c480000", "900121014300000200000001"],
  ["0420001a06000000", "4d01000000000000"],
  ["0402000200000000", ""],
];
const profileHex = transcript.slice(5, 9).map(([, data]) => data).join("");

const configCollection: HIDCollectionInfo = {
  usagePage: 0xff1c,
  usage: 0x92,
  children: [],
  featureReports: [],
  inputReports: [
    { reportId: 4, items: [{ reportSize: 8, reportCount: 63 }] },
  ],
  outputReports: [
    { reportId: 4, items: [{ reportSize: 8, reportCount: 63 }] },
  ],
};

class CapturedReceiver implements HIDDevice {
  vendorId = 0x320f;
  productId = 0x706e;
  productName = "G3M PRO";
  collections = [configCollection];
  opened = false;
  listeners = new Set<(event: HIDInputReportEvent) => void>();
  sent: string[] = [];
  ignoreFirstHeader = false;
  profile = Buffer.from(profileHex, "hex");
  ignoreWrites = false;

  get stage() { return this.profile[12]; }
  set stage(index: number) { this.profile[12] = index; }

  async open() {
    this.opened = true;
  }
  async close() {
    this.opened = false;
  }

  addEventListener(
      _type: "inputreport",
      listener: (event: HIDInputReportEvent) => void,
  ) {
    this.listeners.add(listener);
  }

  removeEventListener(
      _type: "inputreport",
      listener: (event: HIDInputReportEvent) => void,
  ) {
    this.listeners.delete(listener);
  }

  async sendFeatureReport(): Promise<void> {
    assert.fail("Expected an output report");
  }
  async receiveFeatureReport(): Promise<DataView> {
    assert.fail("Expected an input report");
  }

  private emit(reportId: number, data: Uint8Array) {
    const event = Object.assign(new Event("inputreport"), {
      device: this,
      reportId,
      data: new DataView(data.buffer, data.byteOffset, data.byteLength),
    });
    for (const listener of this.listeners) listener(event);
  }

  async sendReport(reportId: number, data: BufferSource) {
    assert.ok(this.opened);
    assert.equal(reportId, 4);
    assert.equal(data.byteLength, 63);
    const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
    const request = Buffer.concat([Buffer.of(reportId), bytes]);
    const prefix = request.subarray(0, 8).toString("hex");
    this.sent.push(prefix);
    const command = request[3];
    const length = request[4];
    const offset = request.readUInt16LE(5);

    if (command === 6 || command === 0x28 || command === 0x29) {
      assert.equal(request.readUInt16LE(1), request.subarray(3).reduce((sum, byte) => sum + byte, 0));
      if (command === 6 && !this.ignoreWrites) request.copy(this.profile, offset, 8, 8 + length);
      if (command === 0x28 && !this.ignoreWrites) this.profile[12] = request[8];
      if (command === 0x29 && !this.ignoreWrites) this.profile[11] = request[8];
      this.emit(4, request.subarray(1));
      return;
    }

    assert.ok(bytes.subarray(7).every((byte) => byte === 0));
    const entry = transcript.find(([expected]) => expected === prefix);
    assert.ok(entry, `Unexpected output report ${prefix}`);

    const reply = new Uint8Array(64);
    reply.set(Buffer.from(entry.join(""), "hex"));
    if (command === 5 && length !== 1) reply.set(this.profile.subarray(offset, offset + length), 8);
    if (command === 0x1a && this.productId === 0x706e) reply[9] = 0;
    if (this.ignoreFirstHeader && prefix === "041b000318000000") {
      this.emit(3, reply.subarray(1));
      this.emit(4, reply.subarray(1, 25));
      const stale = transcript[3];
      reply.set(Buffer.from(stale.join(""), "hex"));
      this.emit(4, reply.subarray(1));
      return;
    }
    this.emit(4, reply.subarray(1));
  }
}

for (const status of [0xfe, 0xff]) {
  const statusHex = `0x${status.toString(16)}`;
  for (const [field, length, offset] of [
    ["length", 12, 24],
    ["offset", 24, 48],
  ] as const) {
    test(`ignores a G3M Pro command error ${statusHex} with a stale ${field}`, () => {
      const request = encodeHecateG3mProRead(HECATE_G3M_PRO_READ_COMMAND.profile, 24, 24);
      const reply = encodeHecateG3mProRead(HECATE_G3M_PRO_READ_COMMAND.profile, length, offset);
      reply[6] = status;
      assert.equal(decodeHecateG3mProReply(new DataView(reply.buffer), request), null);
    });
  }

  test(`throws for a matching G3M Pro command error ${statusHex}`, () => {
    const request = encodeHecateG3mProRead(HECATE_G3M_PRO_READ_COMMAND.profile, 24, 24);
    const reply = request.slice();
    reply[6] = status;
    assert.throws(
        () => decodeHecateG3mProReply(new DataView(reply.buffer), request),
        /G3M Pro reported a command error/,
    );
  });
}

test("throws for the standalone G3M Pro rejection opcode", () => {
  const request = encodeHecateG3mProRead(HECATE_G3M_PRO_READ_COMMAND.profile, 24, 24);
  const reply = new Uint8Array(request.length);
  reply[2] = 0xff;
  assert.throws(
      () => decodeHecateG3mProReply(new DataView(reply.buffer), request),
      /G3M Pro rejected the request/,
  );
});

for (const [type, allocate] of [
  ["Buffer", Buffer.alloc],
  ["Uint8Array", (length: number) => new Uint8Array(length)],
] as const) {
  for (const { setting, edit, offset, bytes } of [
    { setting: "DPI", edit: { kind: "dpi", dpi: 13_200 }, offset: 25, bytes: [7, 1] },
    { setting: "polling rate", edit: { kind: "rate", rate: 500 }, offset: 11, bytes: [2] },
  ] as const) {
    test(`edits ${setting} in a copy of a nonzero-offset ${type} profile`, () => {
      const header = Buffer.from(transcript.slice(2, 4).map(([, data]) => data).join(""), "hex");
      const original = Uint8Array.from(Buffer.from(profileHex, "hex"));
      const storage = allocate(original.length + 8).fill(0xa5);
      const profile = storage.subarray(4, 4 + original.length);
      profile.set(original);
      const originalStorage = Uint8Array.from(storage);
      const current = decodeHecateG3mProSettings(header, profile);

      const { profile: updated } = editHecateG3mProProfile(profile, current, edit);

      assert.deepEqual(Uint8Array.from(profile), original);
      assert.deepEqual(Uint8Array.from(storage), originalStorage);
      assert.notEqual(updated.buffer, profile.buffer);
      assert.equal(updated.byteOffset, 0);
      const expected = original.slice();
      expected.set(bytes, offset);
      assert.deepEqual(updated, expected);
    });
  }
}

test("registers only the G3M Pro receiver's input/output configuration collection", () => {
  const receiver = new CapturedReceiver();
  assert.ok(createSupportedClient(receiver) instanceof HecateG3mProHidClient);
  assert.ok(
      SUPPORTED_HID_FILTERS.some(
          (filter) =>
              filter.vendorId === 0x320f &&
              filter.productId === 0x706e &&
              filter.usagePage === 0xff1c &&
              filter.usage === 0x92,
      ),
  );
  receiver.collections = [{ ...configCollection, outputReports: [] }];
  assert.equal(createSupportedClient(receiver), null);
  receiver.collections = [
    { ...configCollection, usage: 0x06, usagePage: 0x01 },
  ];
  assert.equal(createSupportedClient(receiver), null);
  receiver.collections = [configCollection];
  receiver.productId = 0x706b;
  assert.ok(createSupportedClient(receiver) instanceof HecateG3mProHidClient);
  assert.ok(SUPPORTED_HID_FILTERS.some((filter) => filter.vendorId === 0x320f && filter.productId === 0x706b
    && filter.usagePage === 0xff1c && filter.usage === 0x92));
  receiver.collections = [{ ...configCollection, outputReports: [{ reportId: 4, items: [{ reportSize: 8, reportCount: 62 }] }] }];
  assert.equal(createSupportedClient(receiver), null);
  receiver.collections = [configCollection];
  receiver.productId = 0x7065;
  assert.equal(createSupportedClient(receiver), null);
});

test("reads the captured settings and serializes overlapping status requests", async () => {
  const receiver = new CapturedReceiver();
  const client = new HecateG3mProHidClient(receiver);
  const [first, second] = await Promise.all([
    client.readStatus(),
    client.readStatus(),
  ]);
  assert.equal(first.name, "HECATE G3M Pro");
  assert.equal(first.dpi, 600);
  assert.equal(first.pollingRateHz, 1000);
  assert.deepEqual(first.dpiStages, [400, 600, 1000, 1200, 1400, 1600, 2500]);
  assert.equal(first.batteryPercent, 77);
  assert.equal(first.batteryState, "Discharging");
  assert.deepEqual(client.getDpiOptions().slice(0, 3), [50, 100, 150]);
  assert.equal(client.getDpiOptions().at(-1), 26000);
  assert.deepEqual(second, first);
  const expectedRequests = transcript.map(([prefix]) => prefix);
  assert.deepEqual(receiver.sent, [...expectedRequests, ...expectedRequests]);

  receiver.stage = 0;
  assert.equal((await client.readStatus()).dpi, 400);
  await client.close();
  assert.equal(receiver.opened, false);
  assert.equal(receiver.listeners.size, 0);
});

test("ignores unrelated, truncated and stale replies, ends the session and can retry", async () => {
  const receiver = new CapturedReceiver();
  const client = new HecateG3mProHidClient(receiver);
  receiver.ignoreFirstHeader = true;
  await assert.rejects(client.readStatus(), /G3M Pro did not answer/);
  assert.deepEqual(receiver.sent, [
    "04aa00aa00000000",
    "0401000100000000",
    "041b000318000000",
    "0402000200000000",
  ]);

  receiver.ignoreFirstHeader = false;
  receiver.stage = 7;
  await assert.rejects(client.readStatus(), /Invalid G3M Pro DPI stage/);
  assert.equal(receiver.sent.at(-1), "0402000200000000");
  receiver.stage = 1;
  assert.equal((await client.readStatus()).dpi, 600);
  await client.close();
});

test("writes only the active stage's DPI bytes and skips the online command over USB-C", async () => {
  const mouse = new CapturedReceiver();
  mouse.productId = 0x706b;
  const client = new HecateG3mProHidClient(mouse);
  const original = Buffer.from(mouse.profile);
  assert.equal(await client.setDpi(800), 800);
  const expected = Buffer.from(original);
  expected.writeUInt16LE(15, 25);
  assert.deepEqual(mouse.profile, expected);
  assert.deepEqual(mouse.sent.filter((prefix) => prefix.slice(6, 8) === "06").map((prefix) => prefix.slice(8)),
    ["18000000", "18180000", "18300000", "0c480000"]);
  assert.ok(!mouse.sent.includes("04aa00aa00000000"));
  const status = await client.readStatus();
  assert.equal(status.connectionDetail, "USB-C");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.batteryState, "Charging");
});

test("uses a fresh profile for each queued edit and maps enabled stages to physical slots", async () => {
  const mouse = new CapturedReceiver();
  mouse.stage = 0;
  mouse.profile[23] = 0;
  const client = new HecateG3mProHidClient(mouse);
  await Promise.all([
    client.setDpiStageValue(1, 2000),
    client.setActiveDpiStage(1),
    client.setPollingRate(500),
    client.setDpiStageColor(1, "#123456"),
    client.setDebounceTime(10),
    client.setLiftOffDistance("Medium"),
    client.setAngleSnapping(true),
    client.setRippleControl(true),
  ]);
  assert.equal(mouse.stage, 2);
  assert.equal(mouse.profile[23], 0);
  assert.equal(mouse.profile.readUInt16LE(25), 11);
  const status = await client.readStatus();
  assert.equal(status.dpi, 2000);
  assert.equal(status.activeDpiStage, 1);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.dpiStageColors?.[1], "#123456");
  assert.equal(status.debounceMs, 10);
  assert.equal(status.liftOffDistance, "Medium");
  assert.equal(status.angleSnapping, true);
  assert.equal(status.rippleControl, true);
});

test("rejects off-grid values and never reports an acknowledged write as success without read-back", async () => {
  const mouse = new CapturedReceiver();
  const client = new HecateG3mProHidClient(mouse);
  await assert.rejects(client.setDpi(615), /sensitivity grid/);
  await assert.rejects(client.setPollingRate(2000), /Unsupported G3M Pro polling rate/);
  assert.ok(!mouse.sent.some((prefix) => prefix.slice(6, 8) === "06"));

  mouse.ignoreWrites = true;
  await assert.rejects(client.setDpi(800), /read-back/);
  assert.equal((await client.readStatus()).dpi, 600);
  mouse.ignoreWrites = false;
  assert.equal(await client.setDpi(800), 800);
});
