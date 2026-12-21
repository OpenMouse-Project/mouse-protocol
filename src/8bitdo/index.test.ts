import assert from "node:assert/strict";
import test from "node:test";
import {
  EIGHTBITDO_CMD,
  EIGHTBITDO_RECEIVER_QUERY,
  EIGHTBITDO_REPORT_SIZE,
  eightBitDoDecodeReply,
  eightBitDoEncodeActiveDpiWrite,
  eightBitDoEncodeDpiTableWrite,
  eightBitDoEncodeLiftOffWrite,
  eightBitDoEncodePollingWrite,
  eightBitDoEnabledStages,
  eightBitDoEncodeMouseRead,
  eightBitDoEncodeMouseVersionRead,
  eightBitDoEncodeReceiverRead,
  eightBitDoIsForwarded,
  eightBitDoParseActiveDpi,
  eightBitDoParseDpiTable,
  eightBitDoParseEdition,
  eightBitDoParseFirmwareVersion,
  eightBitDoParseLiftOff,
  eightBitDoParseLink,
  eightBitDoParsePolling,
  type EightBitDoMouseCommand,
} from "./index.ts";

const bytes = (hex: string) => {
  const out = new Uint8Array(EIGHTBITDO_REPORT_SIZE);
  out.set(hex.trim().split(/\s+/).map((b) => Number.parseInt(b, 16)));
  return out;
};
const hex = (data: Uint8Array, length = data.length) =>
  [...data.subarray(0, length)].map((b) => b.toString(16).padStart(2, "0")).join(" ");

// Replies read from a Retro R8 N Edition through its receiver (trailing zeros trimmed).
const REPLY = {
  linked: "26 03 0a 11 01",
  unlinked: "26 03 0a 11",
  activeDpi: "01 06 12 11 06 01 b0 04 20 03 b0 04 40 06 60 09 80 0c 00 19",
  activeDpiStep: "01 06 12 11 06 03 60 09 20 03 b0 04 40 06 60 09 80 0c 00 19",
  dpiTableX: "01 06 28 11 00 3f 20 03 b0 04 40 06 60 09 80 0c 00 19",
  polling: "01 06 0d 11 05 01 00 00 fa 00 f4 01 e8 03 d0 07 a0 0f",
  liftOff: "01 06 26 11 01",
  edition: "01 06 25 11 00 00 00 01",
  mouseVersion: "01 04 04 11 50 00 10 03 01 50 01 00 0b 25 12 30 10 50 03",
  receiverVersion: "26 02 03 11 50 00 10 03 02 50 01 00 0a 25 02 27 17 20 0e 01",
  // The receiver's immediate acknowledgement; the mouse's reply follows it.
  forwarded: "21 06 12 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 14",
};

const reply = (request: Uint8Array, text: string) => eightBitDoDecodeReply(bytes(text), request);

test("encodes 64-byte read frames for the mouse and the receiver", () => {
  const dpi = eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.activeDpi);
  assert.equal(dpi.length, 64);
  assert.equal(hex(dpi, 5), "01 06 12 01 00");
  assert.equal(hex(eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.dpiTable, [1]), 5), "01 06 28 01 01");
  assert.equal(hex(eightBitDoEncodeReceiverRead(EIGHTBITDO_RECEIVER_QUERY.link), 4), "06 03 0a 01");
});

test("refuses to encode anything but the known reads", () => {
  // 0x1E drops the R8 off its receiver; 0x33 is the vendor tool's profile wipe.
  for (const command of [0x1e, 0x20, 0x33]) {
    assert.throws(() => eightBitDoEncodeMouseRead(command as EightBitDoMouseCommand), RangeError);
  }
});

test("decodes replies only for the request they answer", () => {
  const link = eightBitDoEncodeReceiverRead(EIGHTBITDO_RECEIVER_QUERY.link);
  const dpi = eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.activeDpi);
  assert.equal(eightBitDoParseLink(reply(link, REPLY.linked)!), true);
  assert.equal(eightBitDoParseLink(reply(link, REPLY.unlinked)!), false);
  assert.equal(reply(dpi, REPLY.linked), null);
  assert.equal(reply(link, REPLY.activeDpi), null);
  assert.equal(reply(dpi, REPLY.forwarded), null);
  assert.equal(eightBitDoIsForwarded(bytes(REPLY.forwarded), dpi), true);
  assert.equal(eightBitDoDecodeReply(new Uint8Array([1, 6]), dpi), null);
});

test("parses the active DPI and follows the DPI button", () => {
  const dpi = eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.activeDpi);
  assert.deepEqual(eightBitDoParseActiveDpi(reply(dpi, REPLY.activeDpi)!), { stageCount: 6, activeStage: 1, dpi: 1200 });
  assert.deepEqual(eightBitDoParseActiveDpi(reply(dpi, REPLY.activeDpiStep)!), { stageCount: 6, activeStage: 3, dpi: 2400 });
  assert.equal(eightBitDoParseActiveDpi(new Uint8Array([6, 6, 0x20, 0x03])), null);
});

test("parses the DPI stage table and its enabled mask", () => {
  const table = eightBitDoParseDpiTable(reply(eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.dpiTable, [0]), REPLY.dpiTableX)!)!;
  assert.deepEqual(table, { axis: 0, enabledMask: 0x3f, stages: [800, 1200, 1600, 2400, 3200, 6400] });
  assert.deepEqual(eightBitDoEnabledStages({ ...table, enabledMask: 0b000101 }), [800, 1600]);
});

test("parses polling as an index into the mouse's own rate list", () => {
  const polling = eightBitDoParsePolling(reply(eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.pollingRate), REPLY.polling)!);
  assert.deepEqual(polling, {
    rates: [250, 500, 1000, 2000, 4000],
    slots: [250, 500, 1000, 2000, 4000, 0],
    count: 5,
    activeIndex: 1,
    rateHz: 500,
  });
  assert.equal(eightBitDoParsePolling(new Uint8Array([5, 7, 0, 0, 0xfa, 0])), null);
});

test("parses lift-off and edition", () => {
  assert.equal(eightBitDoParseLiftOff(reply(eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.liftOff), REPLY.liftOff)!), 1);
  assert.equal(eightBitDoParseLiftOff(new Uint8Array([3])), null);
  assert.equal(eightBitDoParseEdition(reply(eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.edition), REPLY.edition)!), "N Edition");
  assert.equal(eightBitDoParseEdition(new Uint8Array([0, 0, 0, 0x42])), null);
});

test("parses firmware versions the way 8BitDo's catalog writes them", () => {
  // The catalog lists the newest mouse firmware as 11.03 and receiver firmware as 10.14.
  const mouse = eightBitDoEncodeMouseVersionRead();
  const receiver = eightBitDoEncodeReceiverRead(EIGHTBITDO_RECEIVER_QUERY.version);
  assert.equal(hex(mouse, 4), "01 04 04 01");
  assert.equal(hex(receiver, 4), "06 02 03 01");
  assert.equal(eightBitDoParseFirmwareVersion(reply(mouse, REPLY.mouseVersion)!), "11.03");
  assert.equal(eightBitDoParseFirmwareVersion(reply(receiver, REPLY.receiverVersion)!), "10.14");
  assert.equal(eightBitDoParseFirmwareVersion(new Uint8Array(15)), null);
  assert.equal(eightBitDoParseFirmwareVersion(new Uint8Array(8)), null);
});

test("encodes the vendor tool's write frames", () => {
  assert.equal(hex(eightBitDoEncodeLiftOffWrite(2), 5), "01 06 26 04 02");
  // Stage 2 (slot 1) at 1200 DPI.
  assert.equal(hex(eightBitDoEncodeActiveDpiWrite(1, 1200), 8), "01 06 12 04 06 01 b0 04");
  assert.equal(
    hex(eightBitDoEncodeDpiTableWrite({ axis: 1, enabledMask: 0x3f, stages: [800, 1200, 1600, 2400, 3200, 6400] }), 18),
    "01 06 28 04 01 3f 20 03 b0 04 40 06 60 09 80 0c 00 19",
  );
  // 1000 Hz: the rate list is written back two bytes later than it is read.
  const polling = eightBitDoParsePolling(bytes("05 01 00 00 fa 00 f4 01 e8 03 d0 07 a0 0f"))!;
  assert.equal(
    hex(eightBitDoEncodePollingWrite(polling, 2), 22),
    "01 06 0d 04 05 02 00 00 00 00 fa 00 f4 01 e8 03 d0 07 a0 0f 00 00",
  );
});

test("rejects writes the mouse cannot take", () => {
  assert.throws(() => eightBitDoEncodeLiftOffWrite(3 as 1), RangeError);
  assert.throws(() => eightBitDoEncodeActiveDpiWrite(6, 800), RangeError);
  assert.throws(() => eightBitDoEncodeActiveDpiWrite(0, 825), RangeError);
  assert.throws(() => eightBitDoEncodeActiveDpiWrite(0, 26050), RangeError);
  assert.throws(() => eightBitDoEncodeDpiTableWrite({ axis: 0, enabledMask: 0x3f, stages: [800, 0, 1600, 2400, 3200, 6400] }), RangeError);
  // A disabled stage may hold 0.
  assert.doesNotThrow(() => eightBitDoEncodeDpiTableWrite({ axis: 0, enabledMask: 0x3d, stages: [800, 0, 1600, 2400, 3200, 6400] }));
  const polling = eightBitDoParsePolling(bytes("05 01 00 00 fa 00 f4 01 e8 03 d0 07 a0 0f"))!;
  assert.throws(() => eightBitDoEncodePollingWrite(polling, 5), RangeError);
});

test("accepts a write reply only with the write bit", () => {
  const write = eightBitDoEncodeLiftOffWrite(1);
  assert.notEqual(eightBitDoDecodeReply(bytes("01 06 26 14"), write), null);
  // The read reply to the same command does not confirm a write.
  assert.equal(eightBitDoDecodeReply(bytes("01 06 26 11 01"), write), null);
});

test("refuses receiver queries outside the known reads", () => {
  assert.throws(() => eightBitDoEncodeReceiverRead([0x04, 0x00] as never), RangeError);
  assert.throws(() => eightBitDoEncodeReceiverRead([0x07, 0x00] as never), RangeError);
  assert.equal(eightBitDoEncodeReceiverRead(EIGHTBITDO_RECEIVER_QUERY.version)[1], 0x02);
});
