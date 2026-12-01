import assert from "node:assert/strict";
import test from "node:test";
import {
  EIGHTBITDO_CMD,
  EIGHTBITDO_RECEIVER_QUERY,
  EIGHTBITDO_REPORT_SIZE,
  eightBitDoDecodeReply,
  eightBitDoEnabledStages,
  eightBitDoEncodeMouseRead,
  eightBitDoEncodeReceiverRead,
  eightBitDoIsForwarded,
  eightBitDoParseActiveDpi,
  eightBitDoParseDpiTable,
  eightBitDoParseEdition,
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
  assert.deepEqual(polling, { rates: [250, 500, 1000, 2000, 4000], activeIndex: 1, rateHz: 500 });
  assert.equal(eightBitDoParsePolling(new Uint8Array([5, 7, 0, 0, 0xfa, 0])), null);
});

test("parses lift-off and edition", () => {
  assert.equal(eightBitDoParseLiftOff(reply(eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.liftOff), REPLY.liftOff)!), 1);
  assert.equal(eightBitDoParseLiftOff(new Uint8Array([3])), null);
  assert.equal(eightBitDoParseEdition(reply(eightBitDoEncodeMouseRead(EIGHTBITDO_CMD.edition), REPLY.edition)!), "N Edition");
  assert.equal(eightBitDoParseEdition(new Uint8Array([0, 0, 0, 0x42])), null);
});
