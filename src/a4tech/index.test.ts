import assert from "node:assert/strict";
import test from "node:test";

import {
  A4TECH_POLLING_CODES,
  A4TECH_REPORT_ID,
  A4TECH_REPORT_LENGTH,
  a4techBlockChecksums,
  a4techCpiCode,
  a4techCpiFromCode,
  a4techLinkedPreset,
  a4techMemoryReadReply,
  a4techMemoryReadRequest,
  a4techNominalCpi,
  a4techParseInfo,
  a4techParseStatus,
  a4techPresetCpi,
  a4techSensitivityRequest,
  a4techStatusRequest,
} from "./index.ts";

/** Reply captured from a real R36 Ultra (`09da:fa38`, firmware 0x15). */
const INFO_REPLY = Uint8Array.from([
  0x07, 0x1f, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x22, 0x38, 0x04, 0x15, 0x00, 0x01, 0x00,
  0x0f, 0x00, 0x00, 0x00,
]);

/** Status report returned after selecting preset 4 (3200 CPI, 2000 Hz). */
const STATUS_REPLY = Uint8Array.from([
  0x07, 0x01, 0x07, 0x01, 0x02, 0x00, 0x40, 0x00,
  0x04, 0x04, 0x40, 0x40, 0x48, 0x11, 0x00, 0x00,
]);

test("identification reply decodes the family and firmware of the R36 Ultra", () => {
  assert.deepEqual(a4techParseInfo(INFO_REPLY), { family: 0x0438, firmware: 0x15, flags: 0x22 });
});

test("identification parser rejects a frame with the wrong report or opcode", () => {
  assert.throws(() => a4techParseInfo(Uint8Array.from([0x07, 0x29, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])));
  assert.throws(() => a4techParseInfo(Uint8Array.from([0x06, 0x1f, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])));
});

test("status report decodes the active preset, code and polling rate", () => {
  assert.deepEqual(a4techParseStatus(STATUS_REPLY), {
    levelCount: 4,
    level: 4,
    scaleX: 0x40,
    scaleY: 0x40,
    code: 0x48,
    pollingCode: 0x11,
  });
});

test("status parser ignores frames that are not a status report", () => {
  assert.equal(a4techParseStatus(Uint8Array.from([0x07, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), null);
  // A level count outside the five presets the protocol allows.
  const broken = STATUS_REPLY.slice();
  broken[8] = 9;
  assert.equal(a4techParseStatus(broken), null);
});

test("linked CPI code matches the WorkShop encoder and decodes to its bucket", () => {
  // WorkShop: code = floor((CPI + 22) / 44) - 1 on both scales of 64 (0x40).
  assert.equal(a4techCpiCode(800), 0x11);
  assert.equal(a4techCpiCode(1000), 0x16);
  assert.equal(a4techCpiCode(1200), 0x1a);
  assert.equal(a4techCpiCode(3200), 0x48);
  assert.equal(a4techCpiCode(11200), 0xfe);
  // The code byte wraps once the slider passes the last whole bucket, so the
  // linked encoder tops out where the bucket no longer fits in a byte.
  assert.throws(() => a4techCpiCode(12000), RangeError);
  // A code decodes to the top of its 44-CPI bucket; the nominal value the
  // vendor slider showed sits 22 CPI below that.
  assert.equal(a4techCpiFromCode(0x16), 1012);
  assert.equal(a4techNominalCpi(0x16), 990);
  assert.equal(a4techCpiFromCode(0x48), 3212);
  assert.equal(a4techCpiFromCode(0x91), 6424);
});

test("every slider step decodes back to the value the encoder rounded from", () => {
  for (let cpi = 100; cpi <= 11200; cpi += 100) {
    const code = a4techCpiCode(cpi);
    // The bucket holds 44 CPI, so a step lands within one step of itself.
    assert.ok(Math.abs(a4techCpiFromCode(code) - cpi) <= 44, `${cpi} -> 0x${code.toString(16)}`);
  }
});

test("linked CPI encoding refuses values outside the slider", () => {
  assert.throws(() => a4techCpiCode(50));
  assert.throws(() => a4techCpiCode(12001));
  assert.throws(() => a4techCpiCode(1000.5));
});

test("a linked preset round-trips through the frame and the parser", () => {
  const exact = a4techLinkedPreset(3200);
  const frame = a4techSensitivityRequest(4, 2, exact, 0x01);
  // 0d <6 zero bytes> <count as reported> <level> <x> <y> <code> <rate> <pad>
  assert.deepEqual([...frame], [0, 0, 0, 0, 0, 0, 4, 2, 0x40, 0x40, 0x48, 0x01, 0]);
  assert.deepEqual(a4techPresetCpi(exact), { x: 3190, y: 3190 });
  // 1200 sits on the 44-CPI grid; the nominal value is the middle of its bucket.
  assert.deepEqual(a4techPresetCpi(a4techLinkedPreset(1200)), { x: 1166, y: 1166 });
});

test("the sensitivity request refuses an index outside its level table", () => {
  const preset = a4techLinkedPreset(800);
  assert.throws(() => a4techSensitivityRequest(4, 4, preset, 0x01));
  assert.throws(() => a4techSensitivityRequest(0, 0, preset, 0x01));
  assert.throws(() => a4techSensitivityRequest(4, 0, preset, 0x1ff));
});

test("scaled presets are rejected until the sensor table is modelled", () => {
  assert.throws(() => a4techPresetCpi({ scaleX: 0x20, scaleY: 0x40, code: 0x2e }));
});

test("polling-rate codes cover the rates the driver offers", () => {
  assert.equal(A4TECH_POLLING_CODES.get(1000), 0x01);
  assert.equal(A4TECH_POLLING_CODES.get(2000), 0x11);
});

test("status reporting request toggles the last byte", () => {
  assert.deepEqual([...a4techStatusRequest(true)], [0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual([...a4techStatusRequest(false)], [0, 0, 0, 0, 0, 0, 0]);
});

test("memory read request encodes the word address", () => {
  assert.deepEqual([...a4techMemoryReadRequest(0x1a00, 28)], [0x00, 0x1a, 0x00, 28]);
  assert.throws(() => a4techMemoryReadRequest(0x1a01, 28));
  assert.throws(() => a4techMemoryReadRequest(0x1a00, 29));
});

test("memory reply exposes its data and reports an empty answer as null", () => {
  const reply = new Uint8Array(A4TECH_REPORT_LENGTH);
  reply.set([A4TECH_REPORT_ID, 0x02, 0x1a, 0x00, 28]);
  assert.equal(a4techMemoryReadReply(reply), null);
  reply.set([0xa4, 0xa4, 0xff, 0xff], 8);
  const data = a4techMemoryReadReply(reply);
  assert.ok(data);
  assert.deepEqual([...data.slice(0, 4)], [0xa4, 0xa4, 0xff, 0xff]);
});

test("block checksums follow the Bloody header formula", () => {
  const words = [0xa4a4, 0xffff, 0, 0, 0x0004, 0x0000, 0x000b, 0x000b];
  const { sum, weighted } = a4techBlockChecksums(words);
  assert.equal(sum, (4 + 0x000b + 0x000b) & 0xffff);
  assert.equal(weighted, (4 * 4 + 6 * 0x000b + 7 * 0x000b) & 0xffff);
});


