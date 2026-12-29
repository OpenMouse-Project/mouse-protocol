import assert from "node:assert/strict";
import test from "node:test";

import {
  RAPOO_CONNECTION_RECEIVER,
  RAPOO_CONNECTION_WIRED,
  RAPOO_MT760_ADDRESS,
  RAPOO_MT760_READ_LENGTH,
  decodeRapooMt760Battery,
  decodeRapooMt760Notification,
  decodeRapooMt760Settings,
  encodeRapooBatteryQuery,
  encodeRapooRead,
  encodeRapooWrite,
  rapooMt760ActiveStageWrite,
  rapooMt760Block,
  rapooMt760DpiWrite,
  rapooMt760Holds,
  rapooMt760PollingWrite,
  rapooMt760StageCountWrite,
  type RapooMt760Blocks,
} from "./index.ts";

// Raw traffic of one MT760, from captures/rapoo-mt760/. Requests there include
// the report id, which the encoders leave to the transport.
const POLLING_ANSWER = "010000000201ffff01020003140018001b0010003000400050000200";
const POLLING_500_ANSWER = "010000000202ffff01020003140018001b0010003000400050000200";
const DPI_ANSWER = "01000000140018001b00100030004000500002000000020310001400";
const DPI_STAGE_2_ANSWER = "01000000140018001b00100030004000500002000100020310001400";
const POLLING_AFTER_DPI_WRITE = "010000000201ffff01020003150018001b0010003000400050000200";
const DPI_AFTER_DPI_WRITE = "01000000150018001b00100030004000500002000200020310001400";
const DPI_STAGE_3_ANSWER = "01000000140018001b00100030004000500002000200020310001400";
const WIRED_DPI_ANSWER = "01015800140018001b00100030004000500002000100020310001400";

const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

function blocks(polling = POLLING_ANSWER, dpi = DPI_ANSWER): RapooMt760Blocks {
  return { polling: rapooMt760Block(fromHex(polling))!, dpi: rapooMt760Block(fromHex(dpi))! };
}

test("the requests match the captured ones", () => {
  const request = (frame: Uint8Array): string => `ba${toHex(frame)}`;
  const read = (address: number, connection: number): string =>
    request(encodeRapooRead(address, RAPOO_MT760_READ_LENGTH, connection));
  assert.equal(read(RAPOO_MT760_ADDRESS.polling, RAPOO_CONNECTION_RECEIVER), `baa5a41830060000${"00".repeat(24)}`);
  assert.equal(read(RAPOO_MT760_ADDRESS.dpi, RAPOO_CONNECTION_RECEIVER), `baa5a41838060000${"00".repeat(24)}`);
  assert.equal(read(RAPOO_MT760_ADDRESS.dpi, RAPOO_CONNECTION_WIRED), `baffa41838060000${"00".repeat(24)}`);
  assert.equal(request(encodeRapooBatteryQuery(RAPOO_CONNECTION_WIRED)), `baffaa00${"00".repeat(28)}`);
});

test("the captured blocks decode", () => {
  assert.deepEqual(decodeRapooMt760Settings(blocks()), {
    storedStages: [1000, 1200, 1350, 800, 2400, 3200, 4000],
    stageCount: 3,
    activeStage: 0,
    receiverHz: 1000,
    wiredHz: 500,
  });
  assert.equal(decodeRapooMt760Settings(blocks(POLLING_ANSWER, DPI_STAGE_2_ANSWER))?.activeStage, 1);
  assert.equal(decodeRapooMt760Settings(blocks(POLLING_500_ANSWER))?.receiverHz, 500);
  // The cable's answer still holds a battery answer in bytes 1 and 2.
  assert.equal(decodeRapooMt760Settings(blocks(POLLING_ANSWER, WIRED_DPI_ANSWER))?.activeStage, 1);
});

test("a report id or padding around an answer changes nothing", () => {
  assert.deepEqual(rapooMt760Block(fromHex(`ba${DPI_ANSWER}`)), blocks().dpi);
  assert.deepEqual(rapooMt760Block(fromHex(`${DPI_ANSWER}000000`)), blocks().dpi);
  assert.equal(decodeRapooMt760Battery(fromHex("ba01013b")), 59);
  assert.equal(decodeRapooMt760Battery(fromHex(`01013b${"00".repeat(28)}`)), 59);
});

test("one-byte and cut answers are not blocks", () => {
  assert.equal(rapooMt760Block(fromHex("01")), null);
  assert.equal(rapooMt760Block(fromHex("02")), null);
  assert.equal(rapooMt760Block(fromHex(DPI_ANSWER).subarray(0, 27)), null);
});

test("only a battery answer gives a percentage", () => {
  assert.equal(decodeRapooMt760Battery(fromHex("01013b")), 59);
  assert.equal(decodeRapooMt760Battery(fromHex("02")), null);
  assert.equal(decodeRapooMt760Battery(fromHex("0101")), null);
  assert.equal(decodeRapooMt760Battery(fromHex("010165")), null);
  assert.equal(decodeRapooMt760Battery(fromHex("010038")), null);
  assert.equal(decodeRapooMt760Battery(fromHex(WIRED_DPI_ANSWER)), null);
});

test("blocks that disagree or hold impossible values are rejected", () => {
  const { polling, dpi } = blocks();
  // Two answers to the same address, or the two swapped.
  assert.equal(decodeRapooMt760Settings({ polling: dpi, dpi }), null);
  assert.equal(decodeRapooMt760Settings({ polling, dpi: polling }), null);
  assert.equal(decodeRapooMt760Settings({ polling: dpi, dpi: polling }), null);
  // One read before a DPI change and one after it.
  assert.equal(decodeRapooMt760Settings(blocks(POLLING_ANSWER, DPI_AFTER_DPI_WRITE)), null);
  assert.equal(decodeRapooMt760Settings({ polling, dpi: dpi.subarray(0, 23) }), null);

  const change = (offset: number, value: number): RapooMt760Blocks => {
    const next = blocks();
    next.dpi[offset] = value;
    if (offset < 16) next.polling[offset + 8] = value;
    return next;
  };
  assert.equal(decodeRapooMt760Settings(change(14, 7)), null, "eight stages");
  assert.equal(decodeRapooMt760Settings(change(16, 7)), null, "an eighth active stage");
  assert.equal(decodeRapooMt760Settings(change(16, 3))?.activeStage, 3, "a stage switched off can be the active one");
  assert.equal(decodeRapooMt760Settings(change(0, 0)), null, "0 DPI in an enabled stage");
  assert.equal(decodeRapooMt760Settings(change(0, 81)), null, "4050 DPI in an enabled stage");

  const unknownRate = blocks();
  unknownRate.polling[1] = 0x84;
  assert.equal(decodeRapooMt760Settings(unknownRate)?.receiverHz, null);
});

test("the DPI write is the one that was captured and leaves the active stage out", () => {
  const before = blocks(POLLING_ANSWER, DPI_AFTER_DPI_WRITE.replace("1500", "1400"));
  const { address, data, expected } = rapooMt760DpiWrite(before, 0, 1050);
  assert.equal(
    `ba${toHex(encodeRapooWrite(address, data))}`,
    "baa5a51038060000150018001b00100030004000500002000000000000000000",
  );
  assert.deepEqual(expected, blocks(POLLING_AFTER_DPI_WRITE, DPI_AFTER_DPI_WRITE));
  assert.equal(before.dpi[0], 0x14, "the blocks passed in are not changed");
});

test("the polling write is the one that was captured and keeps the other bytes", () => {
  const { address, data, expected } = rapooMt760PollingWrite(blocks(POLLING_500_ANSWER), 1000);
  assert.equal(
    `ba${toHex(encodeRapooWrite(address, data))}`,
    `baa5a504300600000201ffff${"00".repeat(20)}`,
  );
  assert.deepEqual(expected, blocks());
  assert.deepEqual(
    [125, 250, 500, 1000].map((hz) => rapooMt760PollingWrite(blocks(), hz).data),
    [[2, 8, 255, 255], [2, 4, 255, 255], [2, 2, 255, 255], [2, 1, 255, 255]],
  );
});

test("values the mouse cannot hold are refused", () => {
  for (const dpi of [0, 49, 75, 4050, Number.NaN]) {
    assert.throws(() => rapooMt760DpiWrite(blocks(), 0, dpi), RangeError);
  }
  for (const stage of [-1, 0.5, 3]) {
    assert.throws(() => rapooMt760DpiWrite(blocks(), stage, 800), RangeError);
  }
  assert.throws(() => rapooMt760PollingWrite(blocks(), 2000), RangeError);
});

test("the stage count write is the one that was captured", () => {
  const write = rapooMt760StageCountWrite(blocks(POLLING_ANSWER, DPI_STAGE_3_ANSWER), 4);
  assert.equal(toHex(encodeRapooWrite(write.address, write.data)), "a5a51038060000140018001b001000300040005000030000000000".padEnd(62, "0"));
  assert.equal(toHex(write.expected.dpi), "140018001b00100030004000500003000200020310001400");
  // Stage 3 is in use, so two stages would leave the mouse on one that is off.
  assert.throws(() => rapooMt760StageCountWrite(blocks(POLLING_ANSWER, DPI_STAGE_3_ANSWER), 2));
  for (const count of [0, 8, 1.5]) assert.throws(() => rapooMt760StageCountWrite(blocks(), count), RangeError);
});

test("the active stage write is the one that was captured and keeps the bytes after it", () => {
  const write = rapooMt760ActiveStageWrite(blocks(POLLING_ANSWER, DPI_STAGE_3_ANSWER), 0);
  assert.equal(toHex(encodeRapooWrite(write.address, write.data)), "a5a504480600000000020300".padEnd(62, "0"));
  assert.equal(toHex(write.expected.dpi), "140018001b00100030004000500002000000020310001400");
  for (const stage of [-1, 3, 0.5]) assert.throws(() => rapooMt760ActiveStageWrite(blocks(), stage), RangeError);
});

test("a DPI button press only matters to a write that moves the active stage", () => {
  const same = { address: 0, data: [], expected: blocks() };
  assert.equal(rapooMt760Holds(blocks(POLLING_ANSWER, DPI_STAGE_2_ANSWER), same), true);
  assert.equal(rapooMt760Holds(blocks(POLLING_ANSWER, DPI_STAGE_2_ANSWER), { ...same, movesActiveStage: true }), false);
  assert.equal(rapooMt760Holds(blocks(POLLING_500_ANSWER), same), false);
  assert.equal(rapooMt760Holds(blocks(POLLING_AFTER_DPI_WRITE, DPI_AFTER_DPI_WRITE), same), false);
});

test("the mouse's own reports carry DPI and battery", () => {
  assert.deepEqual(decodeRapooMt760Notification(fromHex("b00146050126")), { dpi: 1350, batteryPercent: 38 });
  assert.deepEqual(decodeRapooMt760Notification(fromHex("b001e8030126")), { dpi: 1000, batteryPercent: 38 });
  assert.deepEqual(decodeRapooMt760Notification(fromHex("b001b0040158")), { dpi: 1200, batteryPercent: 88 });
  assert.equal(decodeRapooMt760Notification(fromHex("b001b00401ff"))?.batteryPercent, null);
  // The VT9 Pro's header, a short report, and values that are no DPI.
  assert.equal(decodeRapooMt760Notification(fromHex("b05120030162")), null);
  assert.equal(decodeRapooMt760Notification(fromHex("b001460501")), null);
  assert.equal(decodeRapooMt760Notification(fromHex("b00100000126")), null);
  assert.equal(decodeRapooMt760Notification(fromHex("b00147050126")), null);
});
