import assert from "node:assert/strict";
import test from "node:test";

import {
  REDRAGON_M719_PRO_BRIGHTNESS_LUT,
  REDRAGON_M719_PRO_BUTTONS,
  REDRAGON_M719_PRO_COMMAND,
  REDRAGON_M719_PRO_COMMAND_REPORT_ID,
  REDRAGON_M719_PRO_COMMAND_USAGE,
  REDRAGON_M719_PRO_COMMAND_USAGE_PAGE,
  REDRAGON_M719_PRO_DPI_OPTIONS,
  REDRAGON_M719_PRO_EEPROM,
  REDRAGON_M719_PRO_NEON_SPEED_LUT,
  REDRAGON_M719_PRO_NOTIFY_REPORT_ID,
  REDRAGON_M719_PRO_NOTIFY_USAGE,
  REDRAGON_M719_PRO_NOTIFY_USAGE_PAGE,
  REDRAGON_M719_PRO_PAW3325_DPI_TABLE,
  REDRAGON_M719_PRO_RECEIVER_PRODUCT_ID,
  REDRAGON_M719_PRO_RESPONSE_REPORT_ID,
  REDRAGON_M719_PRO_RGB_EFFECT,
  REDRAGON_M719_PRO_SPEED_LUT,
  REDRAGON_M719_PRO_VENDOR_ID,
  REDRAGON_M719_PRO_WIRED_PRODUCT_ID,
  REDRAGON_M913_BUTTONS,
  REDRAGON_M913_DPI_OPTIONS,
  REDRAGON_M913_MACRO_BASE,
  REDRAGON_M913_MACRO_STRIDE,
  REDRAGON_M913_WIRED_PRODUCT_ID,
  REDRAGON_M913_WIRELESS_PRODUCT_ID,
  redragonM719ProComputeHandshakeResponse,
  redragonM719ProDataChecksum,
  redragonM719ProDecodeBattery,
  redragonM719ProDecodeButtonAction,
  redragonM719ProDecodeConnectStatus,
  redragonM719ProDecodeDpiLedEffect,
  redragonM719ProDecodeDpiStage,
  redragonM719ProDecodeDpiStageColors,
  redragonM719ProDecodeDpiStages,
  redragonM719ProDecodeHardwareNotification,
  redragonM719ProDecodePollingRate,
  redragonM719ProDecodeReadEeprom,
  redragonM719ProDecodeRgbLighting,
  REDRAGON_M719_PRO_BUTTON_ACTIONS,
  redragonM719ProEncodeButtonAction,
  redragonM719ProEncodeDpiLedEffect,
  redragonM719ProEncodeDpiStage,
  redragonM719ProEncodeDpiStageColors,
  redragonM719ProEncodeDpiStages,
  redragonM719ProEncodeHandshake,
  redragonM719ProEncodePollingRate,
  redragonM719ProEncodeRgbLighting,
  redragonM719ProNearestDpi,
  redragonM719ProPackScalar,
  redragonM719ProPacketChecksum,
  redragonM719ProUnpackScalar,
  redragonM719ProVerifyDataChecksum,
  redragonM719ProVerifyHandshakeReply,
  redragonM719ProVerifyPacketChecksum,
  redragonM913EncodeMacroAction,

  REDRAGON_M991_BUTTONS,
  REDRAGON_M991_DPI_OPTIONS,
  REDRAGON_M991_WIRED_PRODUCT_ID,
  REDRAGON_M991_WIRELESS_PRODUCT_ID,
  redragonM991DecodeDpiStage,
  redragonM991EncodeDpiStage,
  redragonM991NearestDpi,
} from "@openmouse/protocol/redragon";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { REDRAGON_M719_PRO_HID_FILTERS } from "../vendors.ts";
import { RedragonM719ProHidClient } from "./m719-pro-hid.ts";

test("computes packet and EEPROM data checksums (0x55 - sum)", () => {
  const payload = new Uint8Array(16);
  payload[0] = 0x04;
  payload[4] = 0x02;
  const csum = redragonM719ProPacketChecksum(payload, REDRAGON_M719_PRO_COMMAND_REPORT_ID);
  assert.equal(csum, (0x55 - (0x08 + 0x04 + 0x02)) & 0xff);
  payload[15] = csum;
  assert.equal(redragonM719ProVerifyPacketChecksum(payload, REDRAGON_M719_PRO_COMMAND_REPORT_ID), true);
  payload[15] ^= 0xff;
  assert.equal(redragonM719ProVerifyPacketChecksum(payload, REDRAGON_M719_PRO_COMMAND_REPORT_ID), false);

  const scalar = redragonM719ProPackScalar(0x02);
  assert.deepEqual([...scalar], [0x02, 0x53]);
  assert.equal(redragonM719ProUnpackScalar(scalar), 0x02);
  assert.equal(redragonM719ProUnpackScalar([0x02, 0x52]), null);

  assert.equal(redragonM719ProDataChecksum([0x01]), 0x54);
  assert.equal(redragonM719ProVerifyDataChecksum([0x01, 0x54]), true);
  assert.equal(redragonM719ProVerifyDataChecksum([0x01, 0x53]), false);
});

test("computes and verifies handshake challenge/response", () => {
  const challenge: [number, number, number, number] = [0x10, 0x20, 0x30, 0x40];
  const expected = redragonM719ProComputeHandshakeResponse(challenge);
  assert.equal(expected.length, 4);
  assert.deepEqual([...expected], [0x35, 0x70, 0xd0, 0x10]);

  const req = redragonM719ProEncodeHandshake(challenge);
  assert.equal(req[0], REDRAGON_M719_PRO_COMMAND.handshake);
  assert.equal(req[4], 4);
  assert.deepEqual([...req.subarray(5, 9)], challenge);
  assert.equal(req[15], redragonM719ProPacketChecksum(req));

  const goodResp = new Uint8Array(17);
  goodResp[0] = REDRAGON_M719_PRO_RESPONSE_REPORT_ID;
  goodResp[1] = REDRAGON_M719_PRO_COMMAND.handshake;
  goodResp[2] = 0x00;
  goodResp.set(expected, 6);
  assert.equal(redragonM719ProVerifyHandshakeReply(challenge, goodResp), true);

  const badResp = Uint8Array.from(goodResp);
  badResp[6] ^= 0xff;
  assert.equal(redragonM719ProVerifyHandshakeReply(challenge, badResp), false);
});

test("decodes connect status, battery, EEPROM read replies, and hardware notifications", () => {
  const connResp = new Uint8Array(17);
  connResp[0] = REDRAGON_M719_PRO_RESPONSE_REPORT_ID;
  connResp[1] = REDRAGON_M719_PRO_COMMAND.getConnectStatus;
  connResp[5] = 0x01; // length 1
  connResp[6] = 0x01; // online
  assert.equal(redragonM719ProDecodeConnectStatus(connResp), true);

  connResp[6] = 0x00; // offline
  assert.equal(redragonM719ProDecodeConnectStatus(connResp), false);

  const batResp = new Uint8Array(17);
  batResp[0] = REDRAGON_M719_PRO_RESPONSE_REPORT_ID;
  batResp[1] = REDRAGON_M719_PRO_COMMAND.getBattery;
  // The level is always 0..10 in 10% steps, whatever the length byte says.
  for (const paramLen of [0x00, 0x01, 0x02]) {
    batResp[5] = paramLen;
    batResp[6] = 7;
    batResp[7] = 0;
    assert.deepEqual(redragonM719ProDecodeBattery(batResp), {
      percent: 70,
      charging: false,
      rawLevel: 7,
    });
  }
  batResp[6] = 10;
  batResp[7] = 1;
  assert.deepEqual(redragonM719ProDecodeBattery(batResp), {
    percent: 100,
    charging: true,
    rawLevel: 10,
  });

  // The vendor tools drop levels above 10; so does the decoder.
  batResp[6] = 85;
  assert.equal(redragonM719ProDecodeBattery(batResp), null);

  // EEPROM read reply validates declared length at payload[4]
  const readReply = new Uint8Array(16);
  readReply[0] = REDRAGON_M719_PRO_COMMAND.readEeprom;
  readReply[1] = 0x00;
  readReply[2] = 0x00;
  readReply[3] = 0x0c;
  readReply[4] = 0x02; // declared length 2 < expected 4
  assert.equal(redragonM719ProDecodeReadEeprom(readReply, 0x000c, 4), null);
  readReply[4] = 0x04;
  readReply.set([0x12, 0x12, 0x00, 0x2f], 5);
  assert.deepEqual([...(redragonM719ProDecodeReadEeprom(readReply, 0x000c, 4) ?? [])], [0x12, 0x12, 0x00, 0x2f]);

  // Hardware notification on Report 0x09 (Cmd 0x0a)
  const notify09 = new Uint8Array(16);
  notify09[0] = REDRAGON_M719_PRO_COMMAND.hardwareNotify;
  notify09[5] = 0x03; // both DPI stage and profile changed
  notify09[6] = 0x02; // stage index 2
  notify09[7] = 0x01; // profile index 1 -> profile 2
  assert.deepEqual(
    redragonM719ProDecodeHardwareNotification(notify09, REDRAGON_M719_PRO_RESPONSE_REPORT_ID),
    { activeDpiStage: 2, activeProfile: 2 },
  );

  // Hardware notification on Report 0x0a
  const notify0a = new Uint8Array(16);
  notify0a[4] = 0x01;
  notify0a[5] = 0x04;
  assert.deepEqual(
    redragonM719ProDecodeHardwareNotification(notify0a, REDRAGON_M719_PRO_NOTIFY_REPORT_ID),
    { activeDpiStage: 4 },
  );
});

test("encodes and decodes PAW3325 DPI values across low (200..5000) and high (5200..10000) ranges", () => {
  assert.equal(REDRAGON_M719_PRO_PAW3325_DPI_TABLE.length, 49);
  assert.equal(REDRAGON_M719_PRO_DPI_OPTIONS[0], 200);
  assert.equal(REDRAGON_M719_PRO_DPI_OPTIONS[48], 5000);
  assert.equal(REDRAGON_M719_PRO_DPI_OPTIONS[49], 5200);
  assert.equal(REDRAGON_M719_PRO_DPI_OPTIONS[REDRAGON_M719_PRO_DPI_OPTIONS.length - 1], 10000);

  for (const dpi of REDRAGON_M719_PRO_DPI_OPTIONS) {
    const entry = redragonM719ProEncodeDpiStage(dpi);
    assert.equal(entry.length, 4);
    assert.equal(entry[2], dpi > 5000 ? 0x01 : 0x00);
    assert.equal(redragonM719ProVerifyDataChecksum(entry), true);
    assert.equal(redragonM719ProDecodeDpiStage(entry), dpi);
  }

  assert.equal(redragonM719ProNearestDpi(740), 700);
  assert.equal(redragonM719ProNearestDpi(5150), 5200);

  const stages = [800, 1600, 2400, 5200, 10000];
  const block = redragonM719ProEncodeDpiStages(stages);
  assert.equal(block.length, 20);
  assert.deepEqual(redragonM719ProDecodeDpiStages(block), stages);
});

test("encodes and decodes polling rate, DPI stage colors, DPI indicator LED, and main RGB lighting", () => {
  for (const hz of [125, 250, 500, 1000] as const) {
    const encoded = redragonM719ProEncodePollingRate(hz);
    assert.equal(encoded.length, 2);
    assert.equal(redragonM719ProVerifyDataChecksum(encoded), true);
    assert.equal(redragonM719ProDecodePollingRate(encoded), hz);
  }

  const colors = [
    { r: 255, g: 0, b: 0 },
    { r: 0, g: 255, b: 0 },
    { r: 0, g: 0, b: 255 },
    { r: 255, g: 255, b: 0 },
    { r: 255, g: 0, b: 255 },
  ];
  const colorBlock = redragonM719ProEncodeDpiStageColors(colors);
  assert.equal(colorBlock.length, 20);
  assert.deepEqual(redragonM719ProDecodeDpiStageColors(colorBlock), colors);

  for (const mode of [0, 1, 2] as const) {
    const indBlock = redragonM719ProEncodeDpiLedEffect(mode, 2);
    assert.equal(indBlock.length, mode === 0 ? 2 : 6);
    assert.equal(redragonM719ProDecodeDpiLedEffect(indBlock), mode);
  }

  // Main RGB: Neon uses NEON_SPEED_LUT, Steady/Breathing uses SPEED_LUT.
  const neonBlock = redragonM719ProEncodeRgbLighting({
    effect: REDRAGON_M719_PRO_RGB_EFFECT.neon,
    color: { r: 0x12, g: 0x34, b: 0x56 },
    speed: 4,
    brightness: 3,
  });
  assert.equal(neonBlock.length, 7);
  assert.equal(neonBlock[0], REDRAGON_M719_PRO_RGB_EFFECT.neon);
  assert.equal(neonBlock[4], REDRAGON_M719_PRO_NEON_SPEED_LUT[3]);
  assert.equal(neonBlock[5], REDRAGON_M719_PRO_BRIGHTNESS_LUT[2]);
  assert.equal(redragonM719ProVerifyDataChecksum(neonBlock), true);
  assert.deepEqual(redragonM719ProDecodeRgbLighting(neonBlock), {
    effect: REDRAGON_M719_PRO_RGB_EFFECT.neon,
    color: { r: 0x12, g: 0x34, b: 0x56 },
    speed: 4,
    brightness: 3,
  });

  const breathingBlock = redragonM719ProEncodeRgbLighting({
    effect: REDRAGON_M719_PRO_RGB_EFFECT.breathing,
    color: { r: 255, g: 0, b: 128 },
    speed: 5,
    brightness: 10,
  });
  assert.equal(breathingBlock[0], REDRAGON_M719_PRO_RGB_EFFECT.breathing);
  assert.equal(breathingBlock[4], REDRAGON_M719_PRO_SPEED_LUT[4]);
  assert.equal(breathingBlock[5], REDRAGON_M719_PRO_BRIGHTNESS_LUT[9]);
  assert.deepEqual(redragonM719ProDecodeRgbLighting(breathingBlock), {
    effect: REDRAGON_M719_PRO_RGB_EFFECT.breathing,
    color: { r: 255, g: 0, b: 128 },
    speed: 5,
    brightness: 10,
  });
});

test("encodes and decodes direct, multimedia, and keyboard shortcut button actions", () => {
  // Direct action: Three click (Fire) -> [0x04, 0x32, 0x03, 0x1c]
  const fire = redragonM719ProEncodeButtonAction("Three click");
  assert.deepEqual([...fire.slotBytes], [0x04, 0x32, 0x03, 0x1c]);
  assert.equal(fire.comboPayload, undefined);
  assert.equal(redragonM719ProDecodeButtonAction(fire.slotBytes), "Three click");

  // Multimedia action: Play/Pause -> 0x00cd
  const playPause = redragonM719ProEncodeButtonAction("Play/Pause");
  assert.deepEqual([...playPause.slotBytes], [0x05, 0x00, 0x00, 0x50]);
  assert.ok(playPause.comboPayload);
  assert.deepEqual([...playPause.comboPayload.subarray(0, 7)], [
    0x02,
    0x82, 0xcd, 0x00,
    0x42, 0xcd, 0x00,
  ]);
  assert.equal(
    redragonM719ProDecodeButtonAction(playPause.slotBytes, playPause.comboPayload),
    "Play/Pause",
  );

  // Keyboard shortcut action: Copy (Ctrl+C) -> modifier 0x01 + key 0x06
  const copy = redragonM719ProEncodeButtonAction("Copy (Ctrl+C)");
  assert.deepEqual([...copy.slotBytes], [0x05, 0x00, 0x00, 0x50]);
  assert.ok(copy.comboPayload);
  assert.deepEqual([...copy.comboPayload.subarray(0, 13)], [
    0x04,
    0x80, 0x01, 0x00,
    0x81, 0x06, 0x00,
    0x40, 0x01, 0x00,
    0x41, 0x06, 0x00,
  ]);
  assert.equal(
    redragonM719ProDecodeButtonAction(copy.slotBytes, copy.comboPayload),
    "Copy (Ctrl+C)",
  );

  // Single key and multi-modifier key combinations (including 4-modifier combo capped at 32 bytes)
  const keyA = redragonM719ProEncodeButtonAction("Key A");
  assert.equal(
    redragonM719ProDecodeButtonAction(keyA.slotBytes, keyA.comboPayload),
    "Key A",
  );
  const ctrlShiftR = redragonM719ProEncodeButtonAction("Keys Ctrl+Shift+R");
  assert.equal(
    redragonM719ProDecodeButtonAction(ctrlShiftR.slotBytes, ctrlShiftR.comboPayload),
    "Keys Ctrl+Shift+R",
  );
  const fourModCombo = redragonM719ProEncodeButtonAction("Keys Ctrl+Shift+Alt+Win+A");
  assert.ok(fourModCombo.comboPayload);
  assert.equal(fourModCombo.comboPayload.length, REDRAGON_M719_PRO_EEPROM.comboSlotStride);
  assert.equal(redragonM719ProVerifyDataChecksum(fourModCombo.comboPayload), true);
  assert.equal(
    redragonM719ProDecodeButtonAction(fourModCombo.slotBytes, fourModCombo.comboPayload),
    "Keys Ctrl+Shift+Alt+Win+A",
  );
});

/**
 * Fake Redragon M719RGB-PRO device with a 1 KB EEPROM backing store that
 * answers Feature Report 0x08 commands with Input Report 0x09 responses.
 */
class FakeM719Pro {
  vendorId = REDRAGON_M719_PRO_VENDOR_ID;
  productId: number;
  productName = "Redragon M719RGB-PRO";
  opened = false;
  collections: HIDCollectionInfo[];
  online = true;
  batteryPercent = 90;
  batteryCharging = false;
  readonly eeprom: Uint8Array;
  private readonly listeners = new Set<(event: HIDInputReportEvent) => void>();
  notifyPeer: FakeM719Pro | null = null;
  /** EEPROM addresses whose reads come back with a mismatched address (rejected). */
  failReadAddresses = new Set<number>();
  /** Addresses whose writes are silently dropped. */
  dropWriteAddresses = new Set<number>();

  constructor(
    productId: number = REDRAGON_M719_PRO_RECEIVER_PRODUCT_ID,
    mode: "combined" | "command-only" | "notify-only" = "combined",
    eepromSize = 0x0400,
  ) {
    this.productId = productId;
    this.eeprom = new Uint8Array(eepromSize);
    const cmdCol = {
      usagePage: REDRAGON_M719_PRO_COMMAND_USAGE_PAGE,
      usage: REDRAGON_M719_PRO_COMMAND_USAGE,
      featureReports: [{ reportId: REDRAGON_M719_PRO_COMMAND_REPORT_ID }],
      inputReports: [],
      outputReports: [],
      children: [],
    };
    const notifyCol = {
      usagePage: REDRAGON_M719_PRO_NOTIFY_USAGE_PAGE,
      usage: REDRAGON_M719_PRO_NOTIFY_USAGE,
      featureReports: [],
      inputReports: [
        { reportId: REDRAGON_M719_PRO_RESPONSE_REPORT_ID },
        { reportId: REDRAGON_M719_PRO_NOTIFY_REPORT_ID },
      ],
      outputReports: [],
      children: [],
    };
    this.collections = (
      mode === "combined" ? [cmdCol, notifyCol]
      : mode === "command-only" ? [cmdCol]
      : [notifyCol]
    ) as unknown as HIDCollectionInfo[];

    // Seed factory EEPROM state
    this.eeprom.set(redragonM719ProEncodePollingRate(1000), REDRAGON_M719_PRO_EEPROM.pollingRate);
    this.eeprom.set(redragonM719ProPackScalar(5), REDRAGON_M719_PRO_EEPROM.dpiStageCount);
    this.eeprom.set(redragonM719ProPackScalar(1), REDRAGON_M719_PRO_EEPROM.activeDpiStage);
    this.eeprom.set(
      redragonM719ProEncodeDpiStages([400, 800, 1600, 2400, 3200]),
      REDRAGON_M719_PRO_EEPROM.dpiStages,
    );
    this.eeprom.set(
      redragonM719ProEncodeDpiStageColors([
        { r: 255, g: 0, b: 0 },
        { r: 0, g: 255, b: 0 },
        { r: 0, g: 0, b: 255 },
        { r: 255, g: 255, b: 0 },
        { r: 0, g: 255, b: 255 },
      ]),
      REDRAGON_M719_PRO_EEPROM.dpiColors,
    );
    this.eeprom.set(
      redragonM719ProEncodeDpiLedEffect(1, 1),
      REDRAGON_M719_PRO_EEPROM.dpiLedEffect,
    );
    this.eeprom.set(
      redragonM719ProEncodeRgbLighting({
        effect: REDRAGON_M719_PRO_RGB_EFFECT.steady,
        color: { r: 255, g: 0, b: 0 },
        speed: 5,
        brightness: 10,
      }),
      REDRAGON_M719_PRO_EEPROM.rgbLighting,
    );

    const defaultButtons = [
      [0, "Left click"],
      [1, "Right click"],
      [2, "Middle click"],
      [4, "Forward"],
      [3, "Back"],
      [8, "Three click"],
      [10, "DPI up"],
      [11, "DPI down"],
    ] as const;
    for (const [slot, label] of defaultButtons) {
      const encoded = redragonM719ProEncodeButtonAction(label);
      this.eeprom.set(encoded.slotBytes, REDRAGON_M719_PRO_EEPROM.buttonMatrix + slot * 4);
    }
  }

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  addEventListener(type: string, listener: (event: HIDInputReportEvent) => void): void {
    if (type === "inputreport") this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: (event: HIDInputReportEvent) => void): void {
    if (type === "inputreport") this.listeners.delete(listener);
  }

  emitInputReport(reportId: number, payload16: Uint8Array): void {
    const target = this.notifyPeer ?? this;
    const event = {
      device: target as unknown as HIDDevice,
      reportId,
      data: new DataView(payload16.buffer, payload16.byteOffset, payload16.byteLength),
    } as unknown as HIDInputReportEvent;
    for (const listener of target.listeners) listener(event);
  }

  async sendFeatureReport(reportId: number, data: BufferSource): Promise<void> {
    assert.equal(reportId, REDRAGON_M719_PRO_COMMAND_REPORT_ID);
    const body =
      data instanceof Uint8Array
        ? data
        : new Uint8Array(data as ArrayBuffer);
    assert.equal(body.length, 16);
    assert.equal(
      body[15],
      redragonM719ProPacketChecksum(body, REDRAGON_M719_PRO_COMMAND_REPORT_ID),
      "valid command packet checksum",
    );

    const cmd = body[0]!;
    const addr = ((body[2]! << 8) | body[3]!) & 0xffff;
    const len = body[4]!;
    const resp = new Uint8Array(16);
    resp[0] = cmd;
    resp[1] = 0x00;
    resp[2] = body[2]!;
    resp[3] = body[3]!;
    resp[4] = len;

    if (cmd === REDRAGON_M719_PRO_COMMAND.handshake) {
      const challenge: [number, number, number, number] = [
        body[5]!,
        body[6]!,
        body[7]!,
        body[8]!,
      ];
      const expected = redragonM719ProComputeHandshakeResponse(challenge);
      resp.set(expected, 5);
    } else if (cmd === REDRAGON_M719_PRO_COMMAND.tellDriverStatus) {
      // ACK
    } else if (cmd === REDRAGON_M719_PRO_COMMAND.getConnectStatus) {
      resp[4] = 0x01;
      resp[5] = this.online ? 0x01 : 0x00;
    } else if (cmd === REDRAGON_M719_PRO_COMMAND.getBattery) {
      resp[4] = 0x02;
      resp[5] = Math.round(this.batteryPercent / 10);
      resp[6] = this.batteryCharging ? 0x01 : 0x00;
    } else if (cmd === REDRAGON_M719_PRO_COMMAND.readEeprom) {
      resp.set(this.eeprom.subarray(addr, addr + len), 5);
      if (this.failReadAddresses.has(addr)) resp[3] = (resp[3]! ^ 0xff) & 0xff;
    } else if (cmd === REDRAGON_M719_PRO_COMMAND.writeEeprom) {
      if (!this.dropWriteAddresses.has(addr)) this.eeprom.set(body.subarray(5, 5 + len), addr);
    }

    resp[15] = redragonM719ProPacketChecksum(resp, REDRAGON_M719_PRO_RESPONSE_REPORT_ID);

    queueMicrotask(() => {
      this.emitInputReport(REDRAGON_M719_PRO_RESPONSE_REPORT_ID, resp);
    });
  }
}

test("registry selects RedragonM719ProHidClient for 0x25a7:0xfa7e and 0x25a7:0xfab0", () => {
  const wireless = new FakeM719Pro(REDRAGON_M719_PRO_RECEIVER_PRODUCT_ID);
  const wired = new FakeM719Pro(REDRAGON_M719_PRO_WIRED_PRODUCT_ID);

  assert.equal(RedragonM719ProHidClient.isSupported(wireless as unknown as HIDDevice), true);
  assert.equal(RedragonM719ProHidClient.isSupported(wired as unknown as HIDDevice), true);

  const client = createSupportedClient(wireless as unknown as HIDDevice);
  assert.ok(client instanceof RedragonM719ProHidClient);
  assert.equal(deviceBrand(client), "Redragon");
});

test("reads status, updates polling, DPI, stage colors, dual lighting zones, and buttons", async () => {
  const fake = new FakeM719Pro(REDRAGON_M719_PRO_RECEIVER_PRODUCT_ID);
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);

  const status = await client.readStatus();
  assert.equal(status.name, "Redragon M719RGB-PRO");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.batteryPercent, 90);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.dpi, 800);
  assert.equal(status.activeDpiStage, 1);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 2400, 3200]);
  assert.equal(status.lightingZones?.length, 2);

  assert.equal(await client.setPollingRate(500), 500);
  assert.equal(await client.setDpiStageValue(1, 5200), 5200);
  assert.equal(await client.setActiveDpiStage(3), 3);
  assert.equal(await client.setDpiStageCount(3), 3);
  assert.equal(await client.setDpiStageColor(2, "#112233"), "#112233");

  // Update main RGB zone ("Mouse") and verify back-to-back queued calls preserve color/speed/brightness
  const firstRgbPromise = client.setLighting({
    zone: "Mouse",
    mode: "Static",
    color: "#0080ff",
    brightness: 40,
    speed: 7,
  });
  const secondRgbPromise = client.setLighting({
    zone: "Mouse",
    mode: "Breathing single",
  });
  const [, afterRgb] = await Promise.all([firstRgbPromise, secondRgbPromise]);
  assert.equal(afterRgb.mode, "Breathing single");
  assert.equal(afterRgb.color, "#0080ff");
  assert.equal(afterRgb.brightness, 40);
  assert.equal(afterRgb.speed, 7);

  // Update DPI indicator zone ("DPI indicator") and verify it returns the active stage's EEPROM colour
  const afterInd = await client.setLighting({
    zone: "DPI indicator",
    mode: "Breathing single",
  });
  assert.equal(afterInd.mode, "Breathing single");
  assert.equal(afterInd.color, "#112233");

  // Update button mappings (multimedia and 3-modifier key combo) and verify left-click guard
  await assert.rejects(
    () => client.setButtonMapping(REDRAGON_M719_PRO_BUTTONS[0].label, "Right click"),
    /Keep Left click/,
  );

  await client.setButtonMapping(REDRAGON_M719_PRO_BUTTONS[4].label, "Calculator");
  await client.setButtonMapping(REDRAGON_M719_PRO_BUTTONS[3].label, "Task Manager (Ctrl+Shift+Esc)");

  const refreshed = await client.readStatus();
  assert.equal(refreshed.pollingRateHz, 500);
  assert.equal(refreshed.dpiStages?.length, 3);
  assert.equal(refreshed.activeDpiStage, 2);
  assert.equal(refreshed.dpiStages?.[1], 5200);
  assert.equal(refreshed.dpiStageColors?.[2], "#112233");
  assert.equal(refreshed.lighting?.mode, "Breathing single");
  assert.equal(refreshed.lightingZones?.[1]?.mode, "Breathing single");
  assert.equal(refreshed.lightingZones?.[1]?.color, "#112233");
  assert.equal(refreshed.buttonMappings?.[REDRAGON_M719_PRO_BUTTONS[4].label], "Calculator");
  assert.equal(
    refreshed.buttonMappings?.[REDRAGON_M719_PRO_BUTTONS[3].label],
    "Task Manager (Ctrl+Shift+Esc)",
  );
  assert.deepEqual(refreshed.fixedButtons, []);
});

test("supports split sibling command/notify HIDDevices via bindPeers and rejects incomplete or ambiguous pairs", async () => {
  const cmdDevice = new FakeM719Pro(REDRAGON_M719_PRO_WIRED_PRODUCT_ID, "command-only");
  const notifyDevice = new FakeM719Pro(REDRAGON_M719_PRO_WIRED_PRODUCT_ID, "notify-only");
  cmdDevice.notifyPeer = notifyDevice;

  assert.ok(
    RedragonM719ProHidClient.supportScore(cmdDevice as unknown as HIDDevice) >
      RedragonM719ProHidClient.supportScore(notifyDevice as unknown as HIDDevice),
  );

  // Incomplete pair: only command-only device is authorized without its notify sibling
  const incompleteClient = new RedragonM719ProHidClient(cmdDevice as unknown as HIDDevice);
  incompleteClient.bindPeers([cmdDevice as unknown as HIDDevice]);
  await assert.rejects(() => incompleteClient.open(), /response collection .* is missing/);

  // Ambiguous pair: two distinct notify-only devices with the same VID/PID/productName
  const extraNotifyDevice = new FakeM719Pro(REDRAGON_M719_PRO_WIRED_PRODUCT_ID, "notify-only");
  const ambiguousClient = new RedragonM719ProHidClient(cmdDevice as unknown as HIDDevice);
  ambiguousClient.bindPeers([
    cmdDevice as unknown as HIDDevice,
    notifyDevice as unknown as HIDDevice,
    extraNotifyDevice as unknown as HIDDevice,
  ]);
  await assert.rejects(() => ambiguousClient.open(), /cannot unambiguously pair/);

  // Valid pair
  const client = new RedragonM719ProHidClient(cmdDevice as unknown as HIDDevice);
  client.bindPeers([
    cmdDevice as unknown as HIDDevice,
    notifyDevice as unknown as HIDDevice,
  ]);

  const status = await client.readStatus();
  assert.equal(status.name, "Redragon M719RGB-PRO");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.activeDpiStage, 1);

  let notified = 0;
  await client.startNotifications(() => {
    notified += 1;
  });

  const notifyPayload = new Uint8Array(16);
  notifyPayload[4] = 0x01; // DPI stage changed flag
  notifyPayload[5] = 0x03; // Stage index 3
  notifyDevice.emitInputReport(REDRAGON_M719_PRO_NOTIFY_REPORT_ID, notifyPayload);
  assert.equal(notified, 1);

  await client.close();
});

test("rejects corrupt DPI stage count and active stage records instead of guessing", async () => {
  for (const address of [REDRAGON_M719_PRO_EEPROM.dpiStageCount, REDRAGON_M719_PRO_EEPROM.activeDpiStage]) {
    const fake = new FakeM719Pro(REDRAGON_M719_PRO_WIRED_PRODUCT_ID);
    fake.eeprom[address] = 0x03;
    fake.eeprom[address + 1] = 0x00; // invalid checksum byte
    const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
    const status = await client.readStatus();
    assert.equal(status.ui?.settingsReady, false);
    assert.match(String(status.ui?.statusNote ?? ""), /corrupt/);
  }
});

test("reports DPI indicator mode as unknown and unverified when its EEPROM read fails", async () => {
  const fake = new FakeM719Pro(REDRAGON_M719_PRO_WIRED_PRODUCT_ID);
  fake.failReadAddresses.add(REDRAGON_M719_PRO_EEPROM.dpiLedEffect);
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.equal(status.ui?.valuesVerified, false);
  const zone = status.lightingZones?.find((z) => z.zone === "DPI indicator");
  assert.equal(zone?.mode, null);
});

test("verifies the extended shortcut payload when reassigning a button", async () => {
  const label = REDRAGON_M719_PRO_BUTTONS[3].label;
  const entry = REDRAGON_M719_PRO_BUTTONS[3];
  const comboAddress = REDRAGON_M719_PRO_EEPROM.comboBase + entry.slot * REDRAGON_M719_PRO_EEPROM.comboSlotStride;

  const dropping = new FakeM719Pro(REDRAGON_M719_PRO_WIRED_PRODUCT_ID);
  dropping.dropWriteAddresses.add(comboAddress);
  const droppingClient = new RedragonM719ProHidClient(dropping as unknown as HIDDevice);
  await assert.rejects(
    () => droppingClient.setButtonMapping(label, "Keys Ctrl+Shift+Alt+R"),
    /did not confirm/,
  );

  const healthy = new FakeM719Pro(REDRAGON_M719_PRO_WIRED_PRODUCT_ID);
  const healthyClient = new RedragonM719ProHidClient(healthy as unknown as HIDDevice);
  await healthyClient.setButtonMapping(label, "Keys Ctrl+Shift+Alt+R");
});

test("reports offline receiver gracefully when wireless mouse is asleep", async () => {
  const fake = new FakeM719Pro(REDRAGON_M719_PRO_RECEIVER_PRODUCT_ID);
  fake.online = false;
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);

  const status = await client.readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.batteryPercent, null);

  await assert.rejects(
    () => client.setPollingRate(500),
    /off or asleep/,
  );
});

test("reads, writes and clears the per-button macro regions on the Impact Elite", async () => {
  const fake = new FakeM719Pro(REDRAGON_M913_WIRELESS_PRODUCT_ID, "combined", 0x2000);
  fake.productName = "Redragon Impact Elite";
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
  const button = REDRAGON_M913_BUTTONS[4]!;
  const index = REDRAGON_M913_BUTTONS.indexOf(button);
  const macro = {
    name: "Reload",
    repeat: 3,
    events: [
      { kind: "key" as const, code: 0x15, press: true, delayMs: 100 },
      { kind: "key" as const, code: 0x15, press: false, delayMs: 20 },
    ],
  };

  assert.deepEqual(await client.getM913Macros(), Array.from({ length: 16 }, () => null));

  await client.setM913Macro(button.label, macro);

  const stored = await client.getM913Macros();
  assert.deepEqual(stored[index], macro);
  assert.equal(stored.filter((entry) => entry !== null).length, 1);

  const base = REDRAGON_M913_MACRO_BASE + button.slot * REDRAGON_M913_MACRO_STRIDE;
  assert.equal(fake.eeprom[base], "Reload".length * 2);
  assert.deepEqual(
    [...fake.eeprom.subarray(button.offset, button.offset + 4)],
    [...redragonM913EncodeMacroAction(button.slot, 3)],
  );

  const status = await client.readStatus();
  assert.equal(status.name, "Redragon Impact Elite");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.buttonMappings?.[button.label], "Macro");
  assert.ok(status.buttonOptions?.includes("Macro"));
  assert.equal(status.buttonOptions?.some((option) => /^Macro \d+$/.test(option)), false);
  assert.deepEqual(status.ui?.dpiStageEditor, {
    maxStages: 5,
    countEditable: true,
    minDpi: 100,
    maxDpi: 16000,
    stepDpi: 100,
  });
  assert.equal(await client.setDpiStageValue(0, 16000), 16000);
  await assert.rejects(() => client.setDpiStageValue(0, 16001), /between 100 and 16000/);

  // Re-selecting Macro in the button card keeps the editor's repeat mode.
  await client.setButtonMapping(button.label, "Macro");
  assert.deepEqual(
    [...fake.eeprom.subarray(button.offset, button.offset + 4)],
    [...redragonM913EncodeMacroAction(button.slot, 3)],
  );

  await client.clearM913Macro(button.label);
  const cleared = await client.getM913Macros();
  assert.equal(cleared[index], null);
  assert.deepEqual([...fake.eeprom.subarray(base, base + 0x20)], Array.from({ length: 0x20 }, () => 0));
});

test("binds an Impact Elite button to its own macro region and detects a dropped write", async () => {
  const button = REDRAGON_M913_BUTTONS[5]!;

  const healthy = new FakeM719Pro(REDRAGON_M913_WIRELESS_PRODUCT_ID, "combined", 0x2000);
  healthy.productName = "Redragon Impact Elite";
  const healthyClient = new RedragonM719ProHidClient(healthy as unknown as HIDDevice);
  await healthyClient.setButtonMapping(button.label, "Macro");
  assert.deepEqual(
    [...healthy.eeprom.subarray(button.offset, button.offset + 4)],
    [...redragonM913EncodeMacroAction(button.slot, 1)],
  );
  const status = await healthyClient.readStatus();
  assert.equal(status.buttonMappings?.[button.label], "Macro");

  const base = REDRAGON_M913_MACRO_BASE + button.slot * REDRAGON_M913_MACRO_STRIDE;
  const dropping = new FakeM719Pro(REDRAGON_M913_WIRELESS_PRODUCT_ID, "combined", 0x2000);
  dropping.productName = "Redragon Impact Elite";
  dropping.dropWriteAddresses.add(base);
  const droppingClient = new RedragonM719ProHidClient(dropping as unknown as HIDDevice);
  await assert.rejects(
    () => droppingClient.setM913Macro(button.label, {
      name: "Reload",
      repeat: 1,
      events: [{ kind: "key", code: 0x15, press: true, delayMs: 100 }],
    }),
    /did not confirm/,
  );
});

test("treats the wired Impact Elite as wired and skips the receiver online check", async () => {
  const fake = new FakeM719Pro(REDRAGON_M913_WIRED_PRODUCT_ID, "combined", 0x2000);
  fake.productName = "Redragon Impact Elite";
  fake.online = false;
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.equal(status.name, "Redragon Impact Elite");
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.ui?.settingsReady, true);
});

test("encodes M991 PAW3370 stages as the vendor table does: 50-DPI codes to 10000, 100-DPI codes with hiByte above", () => {
  assert.deepEqual([...redragonM991EncodeDpiStage(100)], [0x01, 0x01, 0x00, 0x53]);
  assert.deepEqual([...redragonM991EncodeDpiStage(1000)], [0x13, 0x13, 0x00, 0x2f]);
  assert.deepEqual([...redragonM991EncodeDpiStage(10000)], [0xc7, 0xc7, 0x00, 0xc7]);
  assert.deepEqual([...redragonM991EncodeDpiStage(10100)], [0x64, 0x64, 0x01, 0x8c]);
  assert.deepEqual([...redragonM991EncodeDpiStage(19000)], [0xbd, 0xbd, 0x01, 0xda]);
  for (const dpi of REDRAGON_M991_DPI_OPTIONS) {
    const record = redragonM991EncodeDpiStage(dpi);
    assert.equal(redragonM719ProVerifyDataChecksum(record), true);
    assert.equal(redragonM991DecodeDpiStage(record), dpi);
  }
  assert.equal(REDRAGON_M991_DPI_OPTIONS.length, 289);
  assert.equal(redragonM991NearestDpi(10040), 10000);
  assert.equal(redragonM991NearestDpi(10060), 10100);
  assert.equal(redragonM991NearestDpi(30), 100);
  assert.throws(() => redragonM991EncodeDpiStage(19100), RangeError);

  // Replies read from an M991 receiver (captures/redragon-m991/memory-dump.hex).
  assert.equal(redragonM991DecodeDpiStage([0x17, 0x17, 0x00, 0x27]), 1200);
  const battery = Uint8Array.from([0x04, 0x00, 0x00, 0x00, 0x02, 0x07, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x3f]);
  assert.equal(redragonM719ProVerifyPacketChecksum(battery, REDRAGON_M719_PRO_RESPONSE_REPORT_ID), true);
  assert.equal(redragonM719ProDecodeBattery(battery)?.percent, 70);
});

test("registry and request filters pick the M991 receiver and cable as a CompX Redragon client", () => {
  for (const productId of [REDRAGON_M991_WIRELESS_PRODUCT_ID, REDRAGON_M991_WIRED_PRODUCT_ID]) {
    const device = new FakeM719Pro(productId) as unknown as HIDDevice;
    const client = createSupportedClient(device);
    assert.ok(client instanceof RedragonM719ProHidClient);
    assert.equal(deviceBrand(client), "Redragon");
    assert.equal(client.displayName(), "Redragon M991");
    assert.equal(client.isWireless(), productId === REDRAGON_M991_WIRELESS_PRODUCT_ID);
    assert.ok(REDRAGON_M719_PRO_HID_FILTERS.some((filter) => filter.productId === productId));
  }
});

test("M991 reads and writes PAW3370 stages and maps its ninth button", async () => {
  const fake = new FakeM719Pro(REDRAGON_M991_WIRELESS_PRODUCT_ID);
  [1000, 2000, 4000, 8000, 19000].forEach((dpi, i) => {
    fake.eeprom.set(redragonM991EncodeDpiStage(dpi), REDRAGON_M719_PRO_EEPROM.dpiStages + i * 4);
  });
  fake.eeprom.set(redragonM719ProEncodeButtonAction("Polling rate switch").slotBytes, REDRAGON_M719_PRO_EEPROM.buttonMatrix + 9 * 4);
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);

  const status = await client.readStatus();
  assert.equal(status.name, "Redragon M991");
  assert.deepEqual(status.dpiStages, [1000, 2000, 4000, 8000, 19000]);
  assert.equal(status.ui?.dpiStageEditor?.maxDpi, 19000);
  assert.equal(status.buttonMappings?.["Polling rate (9)"], "Polling rate switch");
  assert.equal(Object.keys(status.buttonMappings ?? {}).length, REDRAGON_M991_BUTTONS.length);

  assert.equal(await client.setDpiStageValue(4, 16000), 16000);
  assert.deepEqual(
    [...fake.eeprom.subarray(REDRAGON_M719_PRO_EEPROM.dpiStages + 16, REDRAGON_M719_PRO_EEPROM.dpiStages + 20)],
    [...redragonM991EncodeDpiStage(16000)],
  );
  assert.equal(await client.setDpiStageValue(0, 450), 450);
  await assert.rejects(() => client.setDpiStageValue(0, 20000), /Redragon M991 DPI must be between 100 and 19000/);

  await client.setButtonMapping("Polling rate (9)", "DPI cycle");
  const refreshed = await client.readStatus();
  assert.equal(refreshed.dpiStages?.[4], 16000);
  assert.equal(refreshed.buttonMappings?.["Polling rate (9)"], "DPI cycle");

  // Button 7 bound to macro 11, as read from the owner's unit: shown, editable, unbindable.
  const macro11Original = [0x06, 0x0a, 0xff, 0x46];
  const macro11Address = REDRAGON_M719_PRO_EEPROM.buttonMatrix + 10 * 4;
  fake.eeprom.set(macro11Original, macro11Address);
  const withMacro = await client.readStatus();
  assert.equal(withMacro.buttonMappings?.["DPI up (7)"], "Macro 11");
  assert.deepEqual(withMacro.fixedButtons, []);
  assert.ok(withMacro.buttonOptions);
  assert.ok(!withMacro.buttonOptions.some((action) => /^Macro \d+$/.test(action)));
  await client.setButtonMapping("DPI up (7)", "Macro 11");
  assert.deepEqual([...fake.eeprom.subarray(macro11Address, macro11Address + 4)], macro11Original);
  await client.setButtonMapping("DPI up (7)", "DPI up");
  assert.deepEqual(
    [...fake.eeprom.subarray(REDRAGON_M719_PRO_EEPROM.buttonMatrix + 40, REDRAGON_M719_PRO_EEPROM.buttonMatrix + 44)],
    [0x02, 0x02, 0x00, 0x51],
  );
});

test("M913 DPI options contain only values represented in the M913 codec table", () => {
  const fake = new FakeM719Pro(REDRAGON_M913_WIRELESS_PRODUCT_ID, "combined", 0x2000);
  fake.productName = "Redragon Impact Elite";
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
  const options = client.getDpiOptions();
  assert.deepEqual(options, [...REDRAGON_M913_DPI_OPTIONS]);
  assert.ok(options.includes(3000));
  assert.ok(options.includes(16000));
  assert.ok(!options.includes(3100));
  assert.ok(!options.includes(15900));
});

test("M913 button macro actions are model-specific and cannot target another region", async () => {
  const fake = new FakeM719Pro(REDRAGON_M913_WIRELESS_PRODUCT_ID, "combined", 0x2000);
  fake.productName = "Redragon Impact Elite";
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
  const button = REDRAGON_M913_BUTTONS[4]!;

  const status = await client.readStatus();
  assert.ok(status.buttonOptions?.includes("Macro"));
  assert.ok(!status.buttonOptions?.some((action) => /^Macro \d+$/.test(action)));
  await assert.rejects(() => client.setButtonMapping(button.label, "Macro 2"), /own macro region/);
});

test("M913 rejects an empty macro without replacing an existing button action", async () => {
  const fake = new FakeM719Pro(REDRAGON_M913_WIRELESS_PRODUCT_ID, "combined", 0x2000);
  fake.productName = "Redragon Impact Elite";
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
  const button = REDRAGON_M913_BUTTONS[4]!;
  const address = button.offset;
  const original = Uint8Array.from(fake.eeprom.subarray(address, address + 4));
  await assert.rejects(
    () => client.setM913Macro(button.label, { name: "Empty", repeat: 1, events: [] }),
    /empty/,
  );
  assert.deepEqual(Uint8Array.from(fake.eeprom.subarray(address, address + 4)), original);
});

test("M913 lighting validates mode and uses verified color/speed/brightness units", async () => {
  const fake = new FakeM719Pro(REDRAGON_M913_WIRELESS_PRODUCT_ID, "combined", 0x2000);
  fake.productName = "Redragon Impact Elite";
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);

  const initial = await client.readStatus();
  assert.ok(initial.lighting);
  await assert.rejects(
    () => client.setLighting({ ...initial.lighting!, mode: "Cycling" }),
    /Unsupported Redragon Impact Elite lighting mode/,
  );

  const result = await client.setLighting({
    ...initial.lighting!,
    mode: "Neon",
    color: "#00ff00",
    speed: 8,
    brightness: 50,
  });
  assert.equal(result.mode, "Neon");
  assert.equal(result.color, "#ff00ff");
  assert.deepEqual(result.speeds, [1, 2, 3, 4, 5]);
  assert.equal(result.speed, 5);
  assert.equal(result.brightness, 50);
  assert.equal(Math.round((fake.eeprom[0x54 + 6]! / 2.55)), 50);
  assert.equal(fake.eeprom[0x54] , 0xff);
  assert.equal(fake.eeprom[0x54 + 1], 0x00);
  assert.equal(fake.eeprom[0x54 + 2], 0xff);

  const refreshed = await client.readStatus();
  assert.equal(refreshed.lighting?.mode, "Neon");
  assert.equal(refreshed.lighting?.color, "#ff00ff");
  assert.equal(refreshed.lighting?.speed, 5);
  assert.equal(refreshed.lighting?.brightness, 50);
  assert.ok((refreshed.lighting?.brightness ?? 1000) <= 100);
  assert.ok((refreshed.lighting?.brightness ?? 1000) > 0);
});

test("M913 failed replacement restores and verifies the original macro region", async () => {
  const fake = new FakeM719Pro(REDRAGON_M913_WIRELESS_PRODUCT_ID, "combined", 0x2000);
  fake.productName = "Redragon Impact Elite";
  const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
  const button = REDRAGON_M913_BUTTONS[4]!;
  const macroBase = REDRAGON_M913_MACRO_BASE + button.slot * REDRAGON_M913_MACRO_STRIDE;
  const originalRegion = Uint8Array.from({ length: REDRAGON_M913_MACRO_STRIDE }, (_, i) => (i * 37) & 0xff);
  fake.eeprom.set(originalRegion, macroBase);
  fake.dropWriteAddresses.add(macroBase + 10);

  await assert.rejects(() => client.setM913Macro(button.label, {
    name: "Replacement",
    repeat: 1,
    events: [
      { kind: "key", code: 0x04, press: true, delayMs: 3 },
      { kind: "key", code: 0x04, press: false, delayMs: 3 },
      { kind: "key", code: 0x05, press: true, delayMs: 3 },
      { kind: "key", code: 0x05, press: false, delayMs: 3 },
    ],
  }), /macro contents/);
  assert.deepEqual(
    Uint8Array.from(fake.eeprom.subarray(macroBase, macroBase + REDRAGON_M913_MACRO_STRIDE)),
    originalRegion,
  );
});

test("M913 and M991 share PIDs; productName selects the model", async () => {
  const sharedProductIds = [REDRAGON_M913_WIRELESS_PRODUCT_ID, REDRAGON_M913_WIRED_PRODUCT_ID];

  for (const productId of sharedProductIds) {
    const m913 = new FakeM719Pro(productId, "combined", 0x2000);
    m913.productName = "Redragon Impact Elite M913";
    const m913Client = new RedragonM719ProHidClient(m913 as unknown as HIDDevice);
    assert.equal(m913Client.displayName(), "Redragon Impact Elite");
    assert.ok(m913Client.getDpiOptions().includes(100));
    assert.ok(!m913Client.getDpiOptions().includes(50));
    assert.ok(RedragonM719ProHidClient.isSupported(m913 as unknown as HIDDevice));
    const m913Status = await m913Client.readStatus();
    assert.equal(m913Status.ui?.settingsReady, true);
    assert.equal(Object.keys(m913Status.buttonMappings ?? {}).length, REDRAGON_M913_BUTTONS.length);

    const m991 = new FakeM719Pro(productId);
    m991.productName = "Redragon M991";
    const m991Client = new RedragonM719ProHidClient(m991 as unknown as HIDDevice);
    assert.equal(m991Client.displayName(), "Redragon M991");
    assert.ok(m991Client.getDpiOptions().includes(450));
    assert.ok(RedragonM719ProHidClient.isSupported(m991 as unknown as HIDDevice));
    const m991Status = await m991Client.readStatus();
    assert.equal(m991Status.ui?.settingsReady, true);
    assert.equal(Object.keys(m991Status.buttonMappings ?? {}).length, REDRAGON_M991_BUTTONS.length);
  }
});

test("shared M913/M991 PIDs keep the M991 fallback when productName is absent", () => {
  for (const productId of [REDRAGON_M913_WIRELESS_PRODUCT_ID, REDRAGON_M913_WIRED_PRODUCT_ID]) {
    for (const productName of ["", undefined]) {
      const fake = new FakeM719Pro(productId);
      fake.productName = productName as string;
      const client = new RedragonM719ProHidClient(fake as unknown as HIDDevice);
      assert.equal(client.displayName(), "Redragon M991");
      assert.ok(client.getDpiOptions().includes(450));
      assert.ok(RedragonM719ProHidClient.isSupported(fake as unknown as HIDDevice));
    }
  }
});

test("the shared M719 action list and encoder offer no numbered macro bindings", () => {
  assert.equal(REDRAGON_M719_PRO_BUTTON_ACTIONS.some((action) => /^Macro \d+$/.test(action)), false);
  assert.throws(() => redragonM719ProEncodeButtonAction("Macro 11"), /Unsupported/);
});
