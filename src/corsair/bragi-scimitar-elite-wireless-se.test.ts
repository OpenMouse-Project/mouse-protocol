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
  CORSAIR_BRAGI_SCIMITAR_SE_PROFILE_LAYOUT,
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

test("the mouse entry reads the four extra properties it answered but has no verified writes", () => {
  const mouse = CORSAIR_BRAGI_MICE.get(PRODUCT_ID);
  assert.deepEqual(mouse?.extraProperties, ["brightness", "angleSnapping", "dpiStage", "liftOffDistance"]);
  assert.equal(mouse?.verifiedWrites, undefined);
});

test("the mouse entry reads its onboard profile in software mode on handle 0 with the SE stage layout", () => {
  const mouse = CORSAIR_BRAGI_MICE.get(PRODUCT_ID);
  assert.equal(mouse?.onboardProfileFs, true);
  assert.deepEqual(mouse?.resourceAccess, { handle: 0, softwareMode: true });
  assert.equal(mouse?.profileLayout, CORSAIR_BRAGI_SCIMITAR_SE_PROFILE_LAYOUT);
});

/** Settings resource 0x6d76 read from one unit over the cable (fw 7.8.11), one enabled stage plus sniper. */
const SE_SETTINGS = new Uint8Array(
  (
    "3d d4 11 00 07 00 00 00 00 00 08 00 00 00 00 00 06 00 02 00 00 00 49 00 00 00 ff 00 18 00 d0 07 "
    + "00 00 2f 00 00 00 ff 00 19 00 20 03 00 00 30 00 ff ff ff 00 1a 00 b0 04 00 00 31 00 00 ff 00 00 "
    + "1b 00 40 06 00 00 32 00 80 00 80 00 1c 00 80 0c 00 00 33 00 ff bf 00 00 1d 00 90 01 00 00 34 00 "
    + "00 ff ff 00 1f 00 01 00 00 80"
  ).split(" ").map((byte) => Number.parseInt(byte, 16)),
);

test("decodes the SE settings table by id: stage DPIs at 0x18.., sniper 0x1d, enabled mask 0x1f", () => {
  assert.equal(SE_SETTINGS.length, 106);
  const settings = decode.profileSettings(SE_SETTINGS, CORSAIR_BRAGI_SCIMITAR_SE_PROFILE_LAYOUT);
  assert.equal(settings?.dpiMask, 0x80000001);
  // Only stage 1 is enabled on this unit; the other four stored DPIs are hidden by the mask.
  assert.deepEqual(settings?.stages, [{ slot: 0, x: 2000, y: 2000, color: "#ff0000" }]);
  assert.deepEqual(settings?.sniper, { slot: 5, x: 400, y: 400, color: "#ffff00" });
  assert.equal(settings?.profileIndicatorColor, "#ff0000");
  // Read with the default (RGB ELITE) layout the same table has no stages, which is what motivated the layout.
  assert.deepEqual(decode.profileSettings(SE_SETTINGS)?.stages, []);
});
