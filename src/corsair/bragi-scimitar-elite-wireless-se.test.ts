import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  CORSAIR_BRAGI_COMMAND,
  CORSAIR_BRAGI_MICE,
  CORSAIR_BRAGI_PACKET_SIZE,
  CORSAIR_BRAGI_PRODUCT_IDS,
  CORSAIR_BRAGI_PROPERTY,
  CORSAIR_BRAGI_RECEIVERS,
  CORSAIR_BRAGI_STATUS,
  CORSAIR_VENDOR_ID,
  corsairBragiDecode as decode,
  corsairBragiEncode as encode,
  corsairBragiIsReplyTo,
} from "./index.ts";

const PRODUCT_ID = 0x2b22;
const RECEIVER_ID = 0x2b00;

/** `<dir> <hex>` lines from the owner's probe, zero-padded back to 64 bytes (the descriptor's report size). */
function probe(): Array<{ dir: string; bytes: Uint8Array }> {
  const text = readFileSync(new URL("../../captures/corsair-scimitar-elite-wireless-se/properties.hex", import.meta.url), "utf8");
  return text.split("\n").filter((line) => line && !line.startsWith("#")).map((line) => {
    const [dir, ...hex] = line.trim().split(/\s+/);
    const bytes = new Uint8Array(CORSAIR_BRAGI_PACKET_SIZE);
    bytes.set(hex.map((byte) => Number.parseInt(byte, 16)));
    return { dir: dir!, bytes };
  });
}

test("the three probed GETs are re-encoded byte for byte on slot 0 with 64-byte reports", () => {
  const frames = probe();
  assert.equal(frames.length, 6);
  const requests = frames.filter((frame) => frame.dir === ">");
  assert.deepEqual(requests.map(({ bytes }) => bytes[2]), [CORSAIR_BRAGI_PROPERTY.vendorId, CORSAIR_BRAGI_PROPERTY.batteryLevel, CORSAIR_BRAGI_PROPERTY.batteryStatus]);
  for (const { bytes } of requests) {
    assert.deepEqual(encode.get(0, bytes[2]!, CORSAIR_BRAGI_PACKET_SIZE), bytes);
    assert.equal(bytes[0], 0x08);
    assert.equal(bytes[1], CORSAIR_BRAGI_COMMAND.get);
  }
});

test("each probed reply answers the request before it with status ok", () => {
  const frames = probe();
  for (let index = 0; index < frames.length; index += 2) {
    const request = frames[index]!;
    const reply = frames[index + 1]!;
    assert.equal(request.dir, ">");
    assert.equal(reply.dir, "<");
    assert.ok(corsairBragiIsReplyTo(request.bytes, reply.bytes));
    assert.equal(decode.reply(reply.bytes).status, CORSAIR_BRAGI_STATUS.ok);
  }
});

test("the vendor id reply decodes to Corsair's, which confirms the framing", () => {
  const reply = probe()[1]!.bytes;
  assert.equal(decode.reply(reply).value & 0xffff, CORSAIR_VENDOR_ID);
});

test("the battery replies decode to 78 % and a charging state of 1", () => {
  const frames = probe();
  const level = decode.reply(frames[3]!.bytes).value;
  const state = decode.reply(frames[5]!.bytes).value;
  assert.equal(level, 780);
  assert.equal(decode.batteryPercent(level), 78);
  assert.equal(state, 1);
  assert.equal(decode.batteryState(state), "Charging");
});

test("the catalog lists the mouse and its receiver with the descriptor's report size and usage", () => {
  const mouse = CORSAIR_BRAGI_MICE.get(PRODUCT_ID);
  assert.equal(mouse?.name, "SCIMITAR ELITE WIRELESS SE");
  // 64 bytes is the default, so the entry leaves packetSize out.
  assert.equal(mouse?.packetSize, undefined);
  assert.equal(mouse?.commandUsage, 0x01);
  assert.ok(CORSAIR_BRAGI_RECEIVERS.has(RECEIVER_ID));
  assert.ok(CORSAIR_BRAGI_PRODUCT_IDS.includes(PRODUCT_ID));
  assert.ok(CORSAIR_BRAGI_PRODUCT_IDS.includes(RECEIVER_ID));
});

test("the mouse entry is read-only: no verified writes and no extra properties", () => {
  const mouse = CORSAIR_BRAGI_MICE.get(PRODUCT_ID);
  assert.equal(mouse?.verifiedWrites, undefined);
  assert.equal(mouse?.extraProperties, undefined);
  assert.equal(mouse?.onboardProfileFs, undefined);
});
