import assert from "node:assert/strict";
import test from "node:test";

import {
  AOC_GM210_COMMAND,
  AOC_GM210_DONGLE_COMMAND_OFFSET,
  AOC_GM210_MODEL_ID,
  AOC_GM210_SIGNATURE,
  aocGm210CodeToDpi,
  aocGm210DecodeConfigBlockColors,
  aocGm210DecodeDongleLink,
  aocGm210DecodeDpi,
  aocGm210DecodeFlashRead,
  aocGm210DecodeModel,
  aocGm210DecodeProfileButtons,
  aocGm210DecodeState,
  aocGm210DefaultKeyCodes,
  aocGm210DpiToCode,
  aocGm210EncodeCommand,
  aocGm210EncodeConfigBlockWithDpiColor,
  aocGm210EncodeFlashCommit,
  aocGm210EncodeFlashErase,
  aocGm210EncodeFlashFifo,
  aocGm210EncodeFlashRead,
  aocGm210EncodeProfileButtons,
  aocGm210EncodeReadDongleLink,
  aocGm210EncodeReadDpi,
  aocGm210EncodeReadModel,
  aocGm210EncodeReadState,
  aocGm210EncodeReloadFlash,
  aocGm210EncodeSetActiveStages,
  aocGm210EncodeSetAdvanced,
  aocGm210EncodeSetDpi,
  aocGm210EncodeSetPollingRates,
  aocGm210EncodeSetProfile,
  aocGm210FlashReadRange,
  aocGm210FlashSectorChecksum,
  aocGm210PollingCodeToHz,
  aocGm210PollingHzToCode,
} from "./index.ts";

const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.replace(/\s+/g, "").match(/.{2}/g)!.map((b) => Number.parseInt(b, 16)));
const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

// Real hardware captures from AOC GM210 (32C2:0024 wired, firmware 7.02, BYKC-V10)
const CAPTURED_MODEL = fromHex(
  "0e 21 00 00 00 00 00 00 00 00 00 00 00 00 00 71 00 04 07 02 00 04 42 59 4b 43 2d 56 31 30 00 00",
);
const CAPTURED_STATE = fromHex(
  "0e 20 00 00 f0 f2 f2 f2 43 00 23 07 12 44 01 00 00 00 00 00 00 00 00 02 00 18 87 00 4e 6d 21 7c",
);
const CAPTURED_DPI = fromHex(
  "0e 22 12 10 18 20 30 40 50 64 80 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
);
const CAPTURED_P0_KEYS = fromHex(
  "81 41 82 41 84 41 88 41 90 41 ff ff ff ff 02 48 01 42 ff 42 ff ff ff ff ff ff ff ff ff ff 00 30",
);

test("decodes captured AOC GM210 model and firmware reply (both with and without report ID)", () => {
  for (const raw of [CAPTURED_MODEL, CAPTURED_MODEL.subarray(1)]) {
    const info = aocGm210DecodeModel(raw);
    assert.equal(info.modelId, AOC_GM210_MODEL_ID);
    assert.equal(info.firmwareMajor, 7);
    assert.equal(info.firmwareMinor, 2);
    assert.equal(info.firmwareVersion, "7.02");
    assert.equal(info.signature, AOC_GM210_SIGNATURE);
  }
});

test("decodes captured AOC GM210 state reply", () => {
  const state = aocGm210DecodeState(CAPTURED_STATE);
  assert.equal(state.activeProfile, 0);
  assert.deepEqual(state.activeDpiStages, [0, 2, 2, 2]);
  assert.deepEqual(state.usbPollingCodes, [3, 3, 3, 3]);
  assert.deepEqual(state.wirelessPollingCodes, [3, 3, 3, 3]);
  assert.equal(state.advanced.wirelessSleepIndex, 2);
  assert.equal(state.advanced.wirelessDeepSleepIndex, 1);
  assert.equal(state.advanced.bluetoothSleepIndex, 4);
  assert.equal(state.advanced.bluetoothDeepSleepIndex, 4);
  assert.equal(state.advanced.lodCode, 1);
  assert.equal(state.advanced.rippleControl, false);
  assert.equal(state.advanced.ultraLowDelay, false);
  assert.equal(state.advanced.ultraLowPower, false);
  assert.equal(state.advanced.wakeOnMovement, false);
});

test("decodes captured AOC GM210 DPI reply and validates DPI grid boundaries", () => {
  const dpi = aocGm210DecodeDpi(CAPTURED_DPI);
  assert.equal(dpi.headerByte, 0x12);
  assert.deepEqual(dpi.codes, [0x10, 0x18, 0x20, 0x30, 0x40, 0x50, 0x64, 0x80]);
  assert.deepEqual(dpi.stages, [800, 1200, 1600, 2400, 3200, 4000, 5000, 6400]);

  assert.equal(aocGm210DpiToCode(200), 4);
  assert.equal(aocGm210DpiToCode(6400), 128);
  assert.equal(aocGm210CodeToDpi(3), null);
  assert.equal(aocGm210CodeToDpi(129), null);
  assert.throws(() => aocGm210DpiToCode(150), RangeError);
  assert.throws(() => aocGm210DpiToCode(6450), RangeError);
  assert.throws(() => aocGm210DpiToCode(825), RangeError);

  const partial = fromHex("0e 22 12 10 20 30 40 ff ff ff ff" + "00".repeat(21));
  assert.deepEqual(aocGm210DecodeDpi(partial).stages, [800, 1600, 2400, 3200]);
});

test("rejects a DPI table with a gap, a short table and a table without a stage", () => {
  assert.throws(() => aocGm210EncodeSetDpi([0x10, 0xff, 0x20, 0xff, 0xff, 0xff, 0xff, 0xff]), /contiguous/);
  assert.throws(() => aocGm210EncodeSetDpi([0x10, 0x20]), RangeError);
  assert.throws(() => aocGm210EncodeSetDpi(new Array(8).fill(0xff)), /at least one/);
  assert.throws(
    () => aocGm210EncodeSetActiveStages([1, 2] as unknown as [number, number, number, number]),
    /exactly 4/,
  );
});

test("matches a flash read reply to the range it names", () => {
  const reply = new Uint8Array(31);
  reply.set([AOC_GM210_COMMAND.flashRead, 0x1b, 0x0c, 0x05, 0x81, 0x41]);
  assert.deepEqual(aocGm210FlashReadRange(reply), { address: 0x0c1b, length: 5 });
  assert.deepEqual(Array.from(aocGm210DecodeFlashRead(reply, 5, 0x0c1b)), [0x81, 0x41, 0, 0, 0]);
  assert.throws(() => aocGm210DecodeFlashRead(reply, 5, 0x0c00), /does not match/);
  assert.throws(() => aocGm210DecodeFlashRead(reply, 4, 0x0c1b), /does not match/);

  for (const bytes of [[0, 0, 0], [0x81, 0x41, 0x82], [0xff, 0xff, 0xff], [0xf0, 0x10, 0x1b]]) {
    reply.set(bytes, 1);
    assert.equal(aocGm210FlashReadRange(reply), null);
  }
});

test("encodes wired and dongle commands with exact framing and +0x40 dongle offset", () => {
  assert.equal(aocGm210EncodeReadModel().length, 31);
  assert.equal(aocGm210EncodeReadModel()[0], AOC_GM210_COMMAND.model);
  assert.equal(aocGm210EncodeReadModel({ viaDongle: true }).length, 15);
  assert.equal(
    aocGm210EncodeReadModel({ viaDongle: true })[0],
    AOC_GM210_COMMAND.model + AOC_GM210_DONGLE_COMMAND_OFFSET,
  );

  // Dongle link status query keeps opcode 0x20 (no +0x40 offset).
  const linkReq = aocGm210EncodeReadDongleLink();
  assert.equal(linkReq.length, 15);
  assert.equal(linkReq[0], 0x20);
  assert.equal(linkReq[1], 0x00);

  const linkReply = fromHex("0e 20 03 13 43 07 1b 00 e4 89" + "00".repeat(22));
  assert.deepEqual(aocGm210DecodeDongleLink(linkReply), {
    batteryPercent: 100,
    charging: true,
    online: true,
  });

  assert.equal(toHex(aocGm210EncodeReadState().subarray(0, 3)), "200000");
  assert.equal(toHex(aocGm210EncodeSetProfile(2).subarray(0, 3)), "202200");
  assert.equal(toHex(aocGm210EncodeSetActiveStages([1, 2, 2, 2]).subarray(0, 7)), "20000f01020202");
  assert.equal(
    toHex(aocGm210EncodeSetPollingRates([2, 3, 3, 3], [2, 3, 3, 3]).subarray(0, 7)),
    "2000f0a0f0f0f0",
  );
  assert.equal(
    toHex(aocGm210EncodeSetAdvanced({
      wirelessSleepIndex: 3,
      wirelessDeepSleepIndex: 1,
      bluetoothSleepIndex: 4,
      bluetoothDeepSleepIndex: 4,
      lodCode: 2,
      ultraLowDelay: false,
      ultraLowPower: false,
      rippleControl: true,
      wakeOnMovement: false,
    }).subarray(0, 14)),
    "2040000000000000000000134442",
  );
  assert.equal(
    toHex(aocGm210EncodeSetDpi([0x10, 0x20, 0x30, 0x40, 0xff, 0xff, 0xff, 0xff]).subarray(0, 10)),
    "228010203040ffffffff",
  );
  assert.equal(toHex(aocGm210EncodeReadDpi().subarray(0, 2)), "2200");
  assert.equal(toHex(aocGm210EncodeReloadFlash().subarray(0, 3)), "208000");

  assert.equal(aocGm210PollingCodeToHz(3), 1000);
  assert.equal(aocGm210PollingHzToCode(500), 2);
  assert.throws(() => aocGm210PollingHzToCode(2000), RangeError);
});

test("encodes and decodes profile key tables, flash commands, and config block colors", () => {
  const decoded = aocGm210DecodeProfileButtons(CAPTURED_P0_KEYS, 0);
  assert.equal(decoded.valid, true);
  assert.deepEqual(decoded.codes, aocGm210DefaultKeyCodes());
  assert.deepEqual(aocGm210EncodeProfileButtons(decoded.codes, 0), CAPTURED_P0_KEYS);

  // Corrupted checksum falls back to defaults with valid=false.
  const broken = CAPTURED_P0_KEYS.slice();
  broken[0x1f] ^= 0x01;
  assert.equal(aocGm210DecodeProfileButtons(broken, 0).valid, false);

  // Flash read / erase / FIFO / commit checksum.
  assert.equal(toHex(aocGm210EncodeFlashRead(0x0c00, 27).subarray(0, 4)), "12000c1b");
  const readReply = new Uint8Array(31);
  readReply[0] = AOC_GM210_COMMAND.flashRead;
  readReply.set([0x81, 0x41, 0x82, 0x41], 4);
  assert.deepEqual(aocGm210DecodeFlashRead(readReply, 4), Uint8Array.of(0x81, 0x41, 0x82, 0x41));

  assert.equal(toHex(aocGm210EncodeFlashErase(0x0c00).subarray(0, 5)), "130cf355aa");
  assert.equal(
    toHex(aocGm210EncodeFlashFifo(0, Uint8Array.of(0x81, 0x41)).subarray(0, 5)),
    "1100028141",
  );
  const sector = new Uint8Array(256).fill(0xff);
  sector.set(CAPTURED_P0_KEYS, 0);
  const sum = aocGm210FlashSectorChecksum(sector);
  const commit = aocGm210EncodeFlashCommit(0x0000, sector);
  assert.equal(commit[0], 0x10);
  assert.equal(commit[1], 0x00);
  assert.equal(commit[2], 0x00);
  assert.equal(commit[3], 0x00);
  assert.equal(commit[4], 0xa5);
  assert.equal(commit[5], sum & 0xff);
  assert.equal(commit[6], (sum >> 8) & 0xff);

  // Config block 0x1000 DPI stage colors captured from hardware.
  const cfg = new Uint8Array(256).fill(0xff);
  const head = fromHex(
    "ff ff ff ff 01 ff ff ff f3 00 11 00 ff 00 00 ff"
    + "e2 08 22 00 ff 00 00 ff e2 08 22 00 ff ff 00 ff"
    + "e2 08 22 00 00 ff 00 ff e2 08 22 00 00 00 ff ff"
    + "e2 08 22 00 00 ff ff ff e2 08 22 00 ff 00 ff ff"
    + "e2 08 22 00 ff ff 00 ff e2 08 22 00 ff 3f 7f ff"
    + "f2 00 f0 00 ff ff ff ff f2 00 22 00 ff ff ff ff"
    + "f3 00 00 00 ff ff ff ff f4 00 00 00 ff ff ff ff",
  );
  cfg.set(head, 0);
  cfg[0xfe] = 0xd3;
  cfg[0xff] = 0x01;
  assert.deepEqual(aocGm210DecodeConfigBlockColors(cfg), [
    "#ff0000",
    "#ffff00",
    "#00ff00",
    "#0000ff",
    "#00ffff",
    "#ff00ff",
    "#ffff00",
    "#ff3f7f",
  ]);
  // Updating a DPI stage color preserves immutability and recomputes checksum.
  const cfgDpi = aocGm210EncodeConfigBlockWithDpiColor(cfg, 2, "#abcdef");
  assert.equal(aocGm210DecodeConfigBlockColors(cfg)?.[2], "#00ff00");
  assert.equal(aocGm210DecodeConfigBlockColors(cfgDpi)?.[2], "#abcdef");
  assert.throws(() => aocGm210EncodeCommand(0x20, new Array(32).fill(0)), RangeError);
});
