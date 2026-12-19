import assert from "node:assert/strict";
import test from "node:test";

import {
  AQIRYS_POLARIS_BUTTONS,
  AQIRYS_POLARIS_HANDSHAKE_KEY,
  AQIRYS_POLARIS_VENDOR_ID,
  AQIRYS_POLARIS_WIRED_PRODUCT_ID,
  AQIRYS_POLARIS_WIRELESS_ALT_PRODUCT_ID,
  AQIRYS_POLARIS_WIRELESS_PRODUCT_ID,
  REDRAGON_M719_PRO_COMMAND,
  REDRAGON_M719_PRO_COMMAND_REPORT_ID,
  REDRAGON_M719_PRO_COMMAND_USAGE,
  REDRAGON_M719_PRO_COMMAND_USAGE_PAGE,
  REDRAGON_M719_PRO_NOTIFY_USAGE,
  REDRAGON_M719_PRO_NOTIFY_USAGE_PAGE,
  REDRAGON_M719_PRO_RESPONSE_REPORT_ID,
  REDRAGON_M719_PRO_RGB_EFFECT,
  aqirysPolarisDecodeDpiStage,
  aqirysPolarisEncodeDpiStage,
  redragonM719ProComputeHandshakeResponse,
  redragonM719ProDecodeRgbLighting,
  redragonM719ProEncodeRgbLighting,
  redragonM719ProPacketChecksum,
  redragonM719ProVerifyDataChecksum,
  redragonM719ProVerifyHandshakeReply,
} from "@openmouse/protocol/redragon";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { REDRAGON_M719_PRO_HID_FILTERS } from "../vendors.ts";
import { RedragonM719ProHidClient } from "./m719-pro-hid.ts";

// Everything below is bytes taken from the USBPcap captures of the vendor
// software (OpenMouse-Project/openmouse discussion #1501), wired, 25a7:fa0c.
const bytes = (hex: string): Uint8Array => Uint8Array.from(hex.trim().split(/\s+/).map((byte) => Number.parseInt(byte, 16)));

// Packets as they appear on the wire, report id first, checksum last.
const CAPTURED_HOST_PACKETS = [
  "08 01 00 00 00 04 0f 48 24 36 00 00 00 00 00 00 97", // handshake
  "08 02 00 00 00 01 01 00 00 00 00 00 00 00 00 00 49", // driver online
  "08 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 4a", // connect status
  "08 08 00 00 00 0a 00 00 00 00 00 00 00 00 00 00 3b", // read 10 bytes at 0x0000
  "08 07 00 00 00 02 02 53 00 00 00 00 00 00 00 00 ef", // polling 1000 -> 500 Hz
  "08 07 00 00 70 04 01 04 00 50 00 00 00 00 00 00 7d", // Forward -> Middle click
].map(bytes);
const HANDSHAKE_CHALLENGE: [number, number, number, number] = [0x0f, 0x48, 0x24, 0x36];
const HANDSHAKE_REPLY = bytes("09 01 00 00 00 04 5e b4 a2 e7 00 00 00 00 00 00 ac");

// EEPROM 0x0000-0x00a6 read by the software at start-up.
const LAUNCH_EEPROM = bytes(`
  01 54 01 54 00 55 00 55 00 55 01 54 09 09 00 43
  12 12 00 31 0a 0a 00 41 12 12 00 31 17 17 00 27
  20 20 00 15 00 00 00 55 bd bd 00 db ff 00 00 56
  00 00 ff 56 00 ff 00 56 ff 00 ff 57 00 ff ff 57
  ff 80 00 d6 ff ff ff 58 7d 7d ff 5c 02 53 80 d5
  03 52 00 55 ff 00 ff 57 03 52 80 d5 03 52 00 55
  01 01 00 53 01 02 00 52 01 04 00 50 01 08 00 4c
  01 10 00 44 00 00 00 55 04 28 03 26 02 01 00 52
  07 00 00 4e 03 02 00 50 05 00 00 50 02 01 00 52
  00 00 00 55 00 00 00 55 00 00 00 55 00 00 00 55
  04 e4 00 7f 96 ff 59
`);

test("captured Polaris packets carry the CompX checksum", () => {
  for (const packet of CAPTURED_HOST_PACKETS) {
    assert.equal(packet.length, 17);
    assert.equal(
      redragonM719ProPacketChecksum(packet.subarray(1, 16), REDRAGON_M719_PRO_COMMAND_REPORT_ID),
      packet[16],
    );
  }
  assert.equal(redragonM719ProPacketChecksum(HANDSHAKE_REPLY.subarray(1, 16), REDRAGON_M719_PRO_RESPONSE_REPORT_ID), HANDSHAKE_REPLY[16]);
});

test("the handshake uses key byte 0x07, not Redragon's 0x05", () => {
  assert.deepEqual(
    redragonM719ProComputeHandshakeResponse(HANDSHAKE_CHALLENGE, AQIRYS_POLARIS_HANDSHAKE_KEY),
    [0x5e, 0xb4, 0xa2, 0xe7],
  );
  assert.equal(redragonM719ProVerifyHandshakeReply(HANDSHAKE_CHALLENGE, HANDSHAKE_REPLY, AQIRYS_POLARIS_HANDSHAKE_KEY), true);
  assert.equal(redragonM719ProVerifyHandshakeReply(HANDSHAKE_CHALLENGE, HANDSHAKE_REPLY), false);
});

test("start-up EEPROM records all carry their inline checksum", () => {
  const records: Array<[number, number]> = [
    [0x00, 2], [0x02, 2], [0x04, 2], [0x0a, 2],
    ...Array.from({ length: 8 }, (_, i): [number, number] => [0x0c + i * 4, 4]),
    ...Array.from({ length: 8 }, (_, i): [number, number] => [0x2c + i * 4, 4]),
    ...Array.from({ length: 10 }, (_, i): [number, number] => [0x60 + i * 4, 4]),
    [0xa0, 7],
  ];
  for (const [offset, length] of records) {
    assert.equal(redragonM719ProVerifyDataChecksum(LAUNCH_EEPROM.subarray(offset, offset + length)), true, `0x${offset.toString(16)}`);
  }
});

test("DPI stage codes follow the M913 sensor table with hiByte 0", () => {
  const stages = Array.from({ length: 8 }, (_, i) => aqirysPolarisDecodeDpiStage(LAUNCH_EEPROM.subarray(0x0c + i * 4, 0x10 + i * 4)));
  assert.deepEqual(stages, [800, 1600, 900, 1600, 2000, 2800, 100, 16000]);
  for (const [i, dpi] of stages.entries()) {
    assert.deepEqual([...aqirysPolarisEncodeDpiStage(dpi)], [...LAUNCH_EEPROM.subarray(0x0c + i * 4, 0x10 + i * 4)]);
  }
});

// Read over the 2.4 GHz receiver (25a7:fa0f), three stages enabled: stage
// count 03, active stage 01. Cycling 800 -> 1600 -> 800 -> 400 -> 800 with the
// DPI button changed only the active stage byte at 0x0004 (1, 2, 1, 0, 1).
test("the receiver's stage table decodes to the owner's 400/800/1600 profiles", () => {
  const records = "04 04 00 4d  09 09 00 43  12 12 00 31  26 26 00 09  5f 5f 00 97  77 77 00 67  bd bd 00 db".split(/\s{2}/);
  const dpis = records.map((record) => aqirysPolarisDecodeDpiStage(bytes(record)));
  assert.deepEqual(dpis, [400, 800, 1600, 3200, 8000, 10000, 16000]);
  records.forEach((record, i) => assert.deepEqual([...aqirysPolarisEncodeDpiStage(dpis[i]!)], [...bytes(record)]));
});

// Stage 2 edited from 800 to 1000 DPI in the vendor software; the receiver then
// read back `0b 0b 00 3f` at 0x0010 (the only bytes that changed).
test("the vendor software stores 1000 DPI exactly as the driver encodes it", () => {
  assert.deepEqual([...aqirysPolarisEncodeDpiStage(1000)], [...bytes("0b 0b 00 3f")]);
  assert.equal(aqirysPolarisDecodeDpiStage(bytes("0b 0b 00 3f")), 1000);
});

// Stage 2 edited to 6000 DPI in the vendor software: hiByte stays 0 above 5000
// DPI (the M913 encoder would write 1), so the Polaris encoder keeps it 0.
test("the vendor software stores 6000 DPI with hiByte 0", () => {
  assert.deepEqual([...aqirysPolarisEncodeDpiStage(6000)], [...bytes("47 47 00 c7")]);
  assert.equal(aqirysPolarisDecodeDpiStage(bytes("47 47 00 c7")), 6000);
});

test("the lighting record at 0x00a0 round-trips the captured writes", () => {
  assert.equal(redragonM719ProDecodeRgbLighting(LAUNCH_EEPROM.subarray(0xa0, 0xa7)).effect, REDRAGON_M719_PRO_RGB_EFFECT.off);
  const writes = [
    "00 e4 00 7f 13 ff e0", // neon
    "01 e4 00 7f 96 ff 5c", // breathing
    "02 e4 00 7f 96 ff 5b", // steady
    "02 ff 00 00 96 ff bf", // steady, red
    "00 ff 00 00 19 af 8e", // neon, brightness and speed changed
  ].map(bytes);
  for (const record of writes) {
    assert.equal(redragonM719ProVerifyDataChecksum(record), true);
    const decoded = redragonM719ProDecodeRgbLighting(record);
    assert.deepEqual([...redragonM719ProEncodeRgbLighting(decoded)], [...record]);
  }
});

test("the seven mouse buttons sit where the mouse stores them", () => {
  assert.deepEqual(AQIRYS_POLARIS_BUTTONS.map(({ offset }) => offset), [0x60, 0x64, 0x68, 0x70, 0x6c, 0x88, 0x8c]);
  const forward = AQIRYS_POLARIS_BUTTONS[3];
  assert.deepEqual([...LAUNCH_EEPROM.subarray(forward.offset, forward.offset + 4)], [0x01, 0x10, 0x00, 0x44]);
  assert.equal(redragonM719ProVerifyDataChecksum([0x01, 0x04, 0x00, 0x50]), true);
});

/** Replays the start-up EEPROM and answers the way the captured mouse does. */
class FakePolaris {
  vendorId = AQIRYS_POLARIS_VENDOR_ID;
  productName: string;
  opened = false;
  readonly collections = [
    { usagePage: REDRAGON_M719_PRO_COMMAND_USAGE_PAGE, usage: REDRAGON_M719_PRO_COMMAND_USAGE, featureReports: [{ reportId: 8 }], inputReports: [], outputReports: [], children: [] },
    // Real descriptor reports usage 0 here; the driver matches on the page.
    { usagePage: REDRAGON_M719_PRO_NOTIFY_USAGE_PAGE, usage: 0, featureReports: [], inputReports: [{ reportId: 9 }], outputReports: [], children: [] },
  ] as unknown as HIDCollectionInfo[];
  readonly eeprom = new Uint8Array(0x400);
  readonly commands: number[] = [];
  private readonly listeners = new Set<(event: HIDInputReportEvent) => void>();

  constructor(readonly productId: number) {
    this.productName = productId === AQIRYS_POLARIS_WIRED_PRODUCT_ID ? "AQIRYS POLARIS Gaming Mouse" : "2.4G Wireless Receiver";
    this.eeprom.set(LAUNCH_EEPROM);
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }
  addEventListener(type: string, listener: (event: HIDInputReportEvent) => void): void {
    if (type === "inputreport") this.listeners.add(listener);
  }
  removeEventListener(type: string, listener: (event: HIDInputReportEvent) => void): void {
    if (type === "inputreport") this.listeners.delete(listener);
  }

  async sendFeatureReport(reportId: number, data: BufferSource): Promise<void> {
    assert.equal(reportId, REDRAGON_M719_PRO_COMMAND_REPORT_ID);
    const body = data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer);
    assert.equal(body[15], redragonM719ProPacketChecksum(body, REDRAGON_M719_PRO_COMMAND_REPORT_ID));
    const command = body[0]!;
    this.commands.push(command);
    const address = (body[2]! << 8) | body[3]!;
    const length = body[4]!;
    const reply = new Uint8Array(16);
    reply.set(body.subarray(0, 5));
    reply[1] = 0;
    if (command === REDRAGON_M719_PRO_COMMAND.handshake) {
      reply.set(redragonM719ProComputeHandshakeResponse([body[5]!, body[6]!, body[7]!, body[8]!], AQIRYS_POLARIS_HANDSHAKE_KEY), 5);
    } else if (command === REDRAGON_M719_PRO_COMMAND.getConnectStatus) {
      reply[4] = 1;
      reply[5] = 1;
    } else if (command === REDRAGON_M719_PRO_COMMAND.getBattery) {
      reply[4] = 2;
      reply[5] = 7;
    } else if (command === REDRAGON_M719_PRO_COMMAND.readEeprom) {
      reply.set(this.eeprom.subarray(address, address + length), 5);
    } else if (command === REDRAGON_M719_PRO_COMMAND.writeEeprom) {
      this.eeprom.set(body.subarray(5, 5 + length), address);
      reply.set(body.subarray(5, 5 + length), 5);
    }
    reply[15] = redragonM719ProPacketChecksum(reply, REDRAGON_M719_PRO_RESPONSE_REPORT_ID);
    queueMicrotask(() => {
      const event = {
        device: this as unknown as HIDDevice,
        reportId: REDRAGON_M719_PRO_RESPONSE_REPORT_ID,
        data: new DataView(reply.buffer),
      } as unknown as HIDInputReportEvent;
      for (const listener of this.listeners) listener(event);
    });
  }
}

test("registry and request filters pick the Polaris cable and receiver", () => {
  for (const productId of [AQIRYS_POLARIS_WIRELESS_PRODUCT_ID, AQIRYS_POLARIS_WIRELESS_ALT_PRODUCT_ID, AQIRYS_POLARIS_WIRED_PRODUCT_ID]) {
    const device = new FakePolaris(productId) as unknown as HIDDevice;
    const client = createSupportedClient(device);
    assert.ok(client instanceof RedragonM719ProHidClient);
    assert.equal(deviceBrand(client), "AQIRYS");
    assert.equal(client.displayName(), "AQIRYS Polaris");
    assert.equal(client.isWireless(), productId !== AQIRYS_POLARIS_WIRED_PRODUCT_ID);
    assert.ok(REDRAGON_M719_PRO_HID_FILTERS.some((filter) => filter.productId === productId));
  }
});

test("reads the Polaris start-up state and completes the handshake", async () => {
  const fake = new FakePolaris(AQIRYS_POLARIS_WIRED_PRODUCT_ID);
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
  const status = await client.readStatus();

  assert.equal(status.brand, "AQIRYS");
  assert.equal(status.name, "AQIRYS Polaris");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.dpiStages?.[0], 800);
  assert.equal(status.ui?.dpiStageEditor?.maxDpi, 16000);
  // Cfg.ini ShowDpiEffect=0: the main zone only, no DPI-indicator zone.
  assert.equal(status.lightingZones?.length, 1);
  // The 0x02 "driver online" notice only follows a handshake that verified.
  assert.ok(fake.commands.includes(REDRAGON_M719_PRO_COMMAND.tellDriverStatus));
});

/** The DPI buttons as the owner's mouse stores them, read over the receiver. */
function polarisWithDpiButtons(): { fake: FakePolaris; client: RedragonM719ProHidClient } {
  const fake = new FakePolaris(AQIRYS_POLARIS_WIRED_PRODUCT_ID);
  fake.eeprom.set(bytes("02 02 00 51 02 03 00 50"), 0x88);
  return { fake, client: new RedragonM719ProHidClient(fake as unknown as HIDDevice) };
}

test("reads lift-off distance and both DPI buttons, and remaps one", async () => {
  const { fake, client } = polarisWithDpiButtons();
  const status = await client.readStatus();
  assert.equal(status.liftOffDistance, "Medium");
  assert.deepEqual(status.supportedLiftOffDistances, ["Medium", "High"]);
  assert.equal(status.buttonMappings?.["DPI up (6)"], "DPI up");
  assert.equal(status.buttonMappings?.["DPI down (7)"], "DPI down");

  await client.setButtonMapping("DPI down (7)", "DPI cycle");
  assert.deepEqual([...fake.eeprom.subarray(0x8c, 0x90)], [...bytes("02 01 00 52")]);
});

test("lift-off distance writes the captured records", async () => {
  const { fake, client } = polarisWithDpiButtons();
  assert.equal(await client.setLiftOffDistance("High"), "High");
  assert.deepEqual([...fake.eeprom.subarray(0x0a, 0x0c)], [0x02, 0x53]);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.deepEqual([...fake.eeprom.subarray(0x0a, 0x0c)], [0x01, 0x54]);
  await assert.rejects(() => client.setLiftOffDistance("Low"), RangeError);
});

test("all seven DPI stages can be enabled, edited and selected", async () => {
  const { fake, client } = polarisWithDpiButtons();
  assert.equal((await client.readStatus()).ui?.dpiStageEditor?.maxStages, 7);
  assert.equal(await client.setDpiStageCount(7), 7);
  assert.equal(await client.setDpiStageValue(6, 6000), 6000);
  assert.deepEqual([...fake.eeprom.subarray(0x24, 0x28)], [...bytes("47 47 00 c7")]);
  assert.equal(await client.setActiveDpiStage(6), 6);
  const status = await client.readStatus();
  assert.equal(status.dpiStages?.length, 7);
  assert.equal(status.dpiStageColors?.length, 7);
  assert.equal(status.dpi, 6000);
  await assert.rejects(() => client.setDpiStageValue(7, 800), RangeError);
});

test("factory reset sends the captured Restore command", async () => {
  const { fake, client } = polarisWithDpiButtons();
  await client.factoryReset();
  assert.equal(fake.commands.at(-1), 0x09);
});
