import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  CORSAIR_BRAGI_COMMAND,
  CORSAIR_BRAGI_MICE,
  CORSAIR_BRAGI_PROPERTY,
  CORSAIR_BRAGI_SCIMITAR_ZONES,
  CORSAIR_BRAGI_STATUS,
  CORSAIR_VENDOR_ID,
  corsairBragiDecode as decode,
  corsairBragiEncode as encode,
  corsairBragiIsReplyTo,
  corsairBragiPacketOfSize,
} from "./index.ts";

const SIZE = 128;
const PRODUCT_ID = 0x1be3;

/** `<seconds> <dir> <hex>` lines from the iCUE capture, zero-padded back to 128 bytes. */
function capture(): Array<{ dir: string; bytes: Uint8Array }> {
  const text = readFileSync(new URL("../../captures/corsair-scimitar-rgb-elite/properties.hex", import.meta.url), "utf8");
  return text.split("\n").filter((line) => line && !line.startsWith("#")).map((line) => {
    const [, dir, ...hex] = line.trim().split(/\s+/);
    const bytes = new Uint8Array(SIZE);
    bytes.set(hex.map((byte) => Number.parseInt(byte, 16)));
    return { dir: dir!, bytes };
  });
}

/** Request/reply pairs; the capture alternates > and <. */
function pairs(): Array<{ request: Uint8Array; reply: Uint8Array }> {
  const frames = capture();
  const out: Array<{ request: Uint8Array; reply: Uint8Array }> = [];
  for (let index = 0; index < frames.length; index += 2) {
    assert.equal(frames[index]!.dir, ">");
    assert.equal(frames[index + 1]!.dir, "<");
    out.push({ request: frames[index]!.bytes, reply: frames[index + 1]!.bytes });
  }
  return out;
}

const value = (bytes: Uint8Array) => bytes[4]! | (bytes[5]! << 8);

test("the SCIMITAR RGB ELITE is in the Bragi table with its 128-byte report size and usage", () => {
  assert.deepEqual(CORSAIR_BRAGI_MICE.get(PRODUCT_ID), {
    name: "SCIMITAR RGB ELITE",
    dpiMin: 100,
    dpiMax: 18_000,
    packetSize: 128,
    commandUsage: 0x01,
    extraProperties: ["brightness", "angleSnapping", "dpiStage", "liftOffDistance"],
    verifiedWrites: ["dpi", "brightness", "angleSnapping", "liftOffDistance", "dpiStage", "lighting"],
    onboardProfileFs: true,
    lightingZones: CORSAIR_BRAGI_SCIMITAR_ZONES,
  });
});

test("every captured GET request is the encoder's output at 128 bytes", () => {
  const gets = pairs().filter(({ request }) => request[1] === CORSAIR_BRAGI_COMMAND.get);
  assert.ok(gets.length > 100);
  for (const { request } of gets) assert.deepEqual(encode.get(0, request[2]!, SIZE), request);
});

test("every captured GET reply is slot 0, GET echoed, status ok", () => {
  for (const { request, reply } of pairs().filter(({ request }) => request[1] === CORSAIR_BRAGI_COMMAND.get)) {
    assert.ok(corsairBragiIsReplyTo(request, reply));
    const { slot, command, status } = decode.reply(reply);
    assert.deepEqual([slot, command, status], [0, CORSAIR_BRAGI_COMMAND.get, CORSAIR_BRAGI_STATUS.ok]);
  }
});

test("every captured SET request is re-encoded byte for byte and acked ok", () => {
  const sets = pairs().filter(({ request }) => request[1] === CORSAIR_BRAGI_COMMAND.set);
  assert.ok(sets.length > 50);
  const seen = new Set<number>();
  for (const { request, reply } of sets) {
    const property = request[2]!;
    const v = value(request);
    seen.add(property);
    switch (property) {
      case CORSAIR_BRAGI_PROPERTY.dpiX: assert.deepEqual(encode.setDpi(0, "x", v, SIZE), request); break;
      case CORSAIR_BRAGI_PROPERTY.dpiY: assert.deepEqual(encode.setDpi(0, "y", v, SIZE), request); break;
      case CORSAIR_BRAGI_PROPERTY.pollingRate: assert.deepEqual(encode.setPollingRate(0, decode.pollingRateHz(v)!, SIZE), request); break;
      case CORSAIR_BRAGI_PROPERTY.brightness: assert.deepEqual(encode.setBrightness(0, decode.brightnessPercent(v)!, SIZE), request); break;
      case CORSAIR_BRAGI_PROPERTY.angleSnapping: assert.deepEqual(encode.setAngleSnapping(0, v === 1, SIZE), request); break;
      // iCUE flips the mode at connect; the driver never does, so there is no encoder.
      case CORSAIR_BRAGI_PROPERTY.mode: assert.deepEqual(corsairBragiPacketOfSize(SIZE, 0, CORSAIR_BRAGI_COMMAND.set, property, v & 0xff, v >> 8), request); break;
      default: assert.fail(`unexpected SET property 0x${property.toString(16)}`);
    }
    assert.deepEqual(decode.reply(reply), { slot: 0, command: CORSAIR_BRAGI_COMMAND.set, status: CORSAIR_BRAGI_STATUS.ok, value: 0 });
  }
  // The capture exercised every settable property the codec encodes.
  assert.deepEqual([...seen].sort((a, b) => a - b), [0x01, 0x02, 0x03, 0x07, 0x21, 0x22]);
});

test("the handshake reads identify the mouse and its firmware", () => {
  const reads = new Map<number, Uint8Array>();
  for (const { request, reply } of pairs()) {
    if (request[1] === CORSAIR_BRAGI_COMMAND.get && !reads.has(request[2]!)) reads.set(request[2]!, reply);
  }
  assert.equal(decode.reply(reads.get(CORSAIR_BRAGI_PROPERTY.vendorId)!).value, CORSAIR_VENDOR_ID);
  assert.equal(decode.reply(reads.get(CORSAIR_BRAGI_PROPERTY.productId)!).value, PRODUCT_ID);
  // iCUE showed "v. 1.2.21" for this mouse.
  assert.equal(decode.firmware(reads.get(CORSAIR_BRAGI_PROPERTY.firmware)!), "1.2.21");
  assert.equal(decode.pollingRateHz(decode.reply(reads.get(CORSAIR_BRAGI_PROPERTY.pollingRate)!).value), 1000);
});

test("polling rates seen in the capture are the 125, 250, 500 and 1000 Hz values", () => {
  const rates = new Set(pairs()
    .filter(({ request }) => request[1] === CORSAIR_BRAGI_COMMAND.set && request[2] === CORSAIR_BRAGI_PROPERTY.pollingRate)
    .map(({ request }) => decode.pollingRateHz(value(request))));
  assert.deepEqual([...rates].sort((a, b) => a! - b!), [125, 250, 500, 1000]);
});

test("brightness is tenths of a percent: iCUE's 33, 66 and 100 % steps", () => {
  const sent = pairs()
    .filter(({ request }) => request[1] === CORSAIR_BRAGI_COMMAND.set && request[2] === CORSAIR_BRAGI_PROPERTY.brightness)
    .map(({ request }) => value(request));
  assert.ok(sent.length >= 3);
  assert.deepEqual([...new Set(sent)].sort((a, b) => a - b), [330, 660, 1000]);
  assert.deepEqual([330, 660, 1000].map(decode.brightnessPercent), [33, 66, 100]);
  assert.equal(decode.brightnessPercent(1001), null);
  assert.deepEqual([...encode.setBrightness(0, 66, SIZE).subarray(0, 6)], [0x08, 0x01, 0x02, 0x00, 0x94, 0x02]);
});

test("angle snapping is 0 or 1", () => {
  assert.equal(decode.angleSnapping(0), false);
  assert.equal(decode.angleSnapping(1), true);
  assert.equal(decode.angleSnapping(2), null);
  assert.deepEqual([...encode.setAngleSnapping(0, true, SIZE).subarray(0, 5)], [0x08, 0x01, 0x07, 0x00, 0x01]);
});

test("a truncated reply is rejected and an unsupported status is reported, not decoded as a value", () => {
  const request = encode.get(0, CORSAIR_BRAGI_PROPERTY.brightness, SIZE);
  assert.throws(() => decode.reply(new Uint8Array([0x00, 0x02, 0x00, 0xe8, 0x03])), /shorter/);
  const unsupported = new Uint8Array(SIZE);
  unsupported.set([0x00, 0x02, CORSAIR_BRAGI_STATUS.unsupported]);
  assert.ok(corsairBragiIsReplyTo(request, unsupported));
  assert.equal(decode.reply(unsupported).status, CORSAIR_BRAGI_STATUS.unsupported);
});

test("encoders validate their input and size the packet", () => {
  assert.equal(encode.get(0, 0x21).length, 64);
  assert.equal(encode.get(0, 0x21, 128).length, 128);
  assert.throws(() => encode.setPollingRate(0, 3000, SIZE), /polling/);
  assert.throws(() => encode.setBrightness(0, 101, SIZE), /brightness/);
  assert.throws(() => encode.setBrightness(0, -1, SIZE), /brightness/);
  assert.throws(() => corsairBragiPacketOfSize(3, 0, 0x02, 0x21), /size/);
});

test("lift-off distance maps 2/3/4 to Low/Medium/High and rejects out-of-range values", () => {
  assert.equal(decode.liftOffDistance(1), null);
  assert.equal(decode.liftOffDistance(2), "Low");
  assert.equal(decode.liftOffDistance(3), "Medium");
  assert.equal(decode.liftOffDistance(4), "High");
  assert.equal(decode.liftOffDistance(5), null);
  assert.deepEqual([...encode.setLiftOffDistance(0, "Medium", SIZE).subarray(0, 6)], [0x08, 0x01, 0x06, 0x00, 0x03, 0x00]);
  assert.deepEqual([...encode.setDpiStage(0, 2, SIZE).subarray(0, 6)], [0x08, 0x01, 0x4f, 0x00, 0x02, 0x00]);
});

test("decodes captured SCIMITAR RGB ELITE onboard profile list, header, and DPI settings", () => {
  const hexBytes = (s: string) => new Uint8Array(s.trim().split(/\s+/).map((b) => Number.parseInt(b, 16)));
  const profileList = hexBytes("13 00 03 00 07 00 08 00 09 00");
  assert.deepEqual(decode.profileList(profileList), [0x0007, 0x0008, 0x0009]);

  const hw1Header = hexBytes(
    "1e f1 7e 01 00 00 70 6d 9a 6d 61 6d 99 6d 71 6d 00 00 00 00 00 00 00 00 00 00 00 00 00 00 16 00 "
    + "53 63 69 6d 69 74 61 72 20 52 47 42 20 45 4c 49 54 45 20 48 57 31 00 00 00 00 00 00 00 00 00",
  );
  assert.deepEqual(decode.profileHeader(hw1Header), {
    activeFlag: 0x017e,
    bindingsId: 0x6d70,
    settingsId: 0x6d9a,
    lightingListId: 0x6d99,
    name: "Scimitar RGB ELITE HW1",
  });

  const hw1Settings = hexBytes(
    "3d d4 16 00 07 00 00 00 00 00 08 00 00 00 00 00 "
    + "49 00 00 00 ff 00 23 00 20 03 00 00 24 00 20 03 "
    + "00 00 2f 00 00 00 ff 00 25 00 4c 04 00 00 26 00 "
    + "4c 04 00 00 30 00 1c 1c 1c 00 27 00 b8 0b 00 00 "
    + "28 00 b8 0b 00 00 31 00 00 ff 00 00 29 00 70 17 "
    + "00 00 2a 00 70 17 00 00 32 00 80 00 80 00 2b 00 "
    + "28 23 00 00 2c 00 28 23 00 00 33 00 ff bf 00 00 "
    + "2d 00 90 01 00 00 2e 00 90 01 00 00 34 00 00 ff "
    + "ff 00 1f 00 1f 00 00 80",
  );
  assert.deepEqual(decode.profileSettings(hw1Settings), {
    dpiMask: 0x8000001f,
    stages: [
      { slot: 0, x: 800, y: 800, color: "#ff0000" },
      { slot: 1, x: 1100, y: 1100, color: "#1c1c1c" },
      { slot: 2, x: 3000, y: 3000, color: "#00ff00" },
      { slot: 3, x: 6000, y: 6000, color: "#800080" },
      { slot: 4, x: 9000, y: 9000, color: "#00bfff" },
    ],
    sniper: { slot: 5, x: 400, y: 400, color: "#ffff00" },
    profileIndicatorColor: "#ff0000",
  });
});

test("encodes and decodes hardware lighting list, Static BGR, and Spectrum layers", () => {
  const hexBytes = (s: string) => new Uint8Array(s.trim().split(/\s+/).map((b) => Number.parseInt(b, 16)));
  assert.deepEqual(decode.lightingList(hexBytes("69 6c 01 00 08 00 72 6d")), [
    { flags: 0x0008, resourceId: 0x6d72 },
  ]);

  // Captured HW1 Static White (opacity 0x3d = 61)
  const hw1Static = hexBytes("7e 20 01 00 00 00 01 3d ff ff ff 04 02 00 01 03");
  const decodedStatic = decode.lightingLayer(hw1Static);
  assert.deepEqual(decodedStatic, { kind: "static", color: "#ffffff", opacity: 61, zones: [2, 0, 1, 3] });
  assert.deepEqual(encode.lightingLayer(decodedStatic!), hw1Static);

  // Hardware-verified BGR colour order: Blue (#0000ff) encodes as ff 00 00 on wire
  const blueBytes = encode.lightingLayer({ kind: "static", color: "#0000ff", opacity: 100, zones: [0, 1, 2, 3] });
  assert.deepEqual(blueBytes, hexBytes("7e 20 01 00 00 00 01 64 ff 00 00 04 00 01 02 03"));
  assert.deepEqual(decode.lightingLayer(blueBytes), { kind: "static", color: "#0000ff", opacity: 100, zones: [0, 1, 2, 3] });

  // Captured HW2 Spectrum / Rainbow layer
  const hw2Spectrum = hexBytes("02 a4 02 04 00 00 00 03 00 01 02");
  const decodedSpectrum = decode.lightingLayer(hw2Spectrum);
  assert.deepEqual(decodedSpectrum, { kind: "spectrum", speed: 2, direction: 4, zones: [0, 1, 2] });
  assert.deepEqual(encode.lightingLayer(decodedSpectrum!), hw2Spectrum);

  // Multi-packet writeHandle splits > 121 bytes into 0x06 + 0x07
  const big = new Uint8Array(140).fill(0xab);
  const packets = encode.writeHandle(0, 1, big, SIZE);
  assert.equal(packets.length, 2);
  assert.equal(packets[0]![1], CORSAIR_BRAGI_COMMAND.writeData);
  assert.equal(packets[0]![3], 140);
  assert.equal(packets[1]![1], CORSAIR_BRAGI_COMMAND.continueWrite);

  // removeProfileSetting strips 0x0049 (profileIndicatorColor) while keeping every DPI stage intact
  const hw1Settings = hexBytes(
    "3d d4 16 00 07 00 00 00 00 00 08 00 00 00 00 00 "
    + "49 00 00 00 ff 00 23 00 20 03 00 00 24 00 20 03 "
    + "00 00 2f 00 00 00 ff 00 25 00 4c 04 00 00 26 00 "
    + "4c 04 00 00 30 00 1c 1c 1c 00 27 00 b8 0b 00 00 "
    + "28 00 b8 0b 00 00 31 00 00 ff 00 00 29 00 70 17 "
    + "00 00 2a 00 70 17 00 00 32 00 80 00 80 00 2b 00 "
    + "28 23 00 00 2c 00 28 23 00 00 33 00 ff bf 00 00 "
    + "2d 00 90 01 00 00 2e 00 90 01 00 00 34 00 00 ff "
    + "ff 00 1f 00 1f 00 00 80",
  );
  const stripped = encode.removeProfileSetting(hw1Settings, 0x0049);
  assert.ok(stripped);
  assert.equal(stripped.length, hw1Settings.length - 6);
  assert.equal(stripped[2], 21);
  assert.equal(decode.profileSettings(stripped)?.profileIndicatorColor, null);
  assert.deepEqual(decode.profileSettings(stripped)?.stages, decode.profileSettings(hw1Settings)?.stages);
  assert.equal(encode.removeProfileSetting(stripped, 0x0049), null);

  // upsertProfileSetting updates an existing 0x0049 in place and appends it when absent
  const magenta = encode.upsertProfileSetting(hw1Settings, 0x0049, encode.rgb24Value("#ff00ff"));
  assert.ok(magenta);
  assert.equal(magenta.length, hw1Settings.length);
  assert.equal(decode.profileSettings(magenta)?.profileIndicatorColor, "#ff00ff");
  const readded = encode.upsertProfileSetting(stripped, 0x0049, encode.rgb24Value("#00ffff"));
  assert.ok(readded);
  assert.equal(readded.length, hw1Settings.length);
  assert.equal(decode.profileSettings(readded)?.profileIndicatorColor, "#00ffff");

  // directRgbFrame encodes planar RRRRR GGGGG BBBBB for the 5 SCIMITAR LEDs
  const frame = encode.directRgbFrame(["#ff0000", "#00ff00", "#0000ff", "#ff00ff", "#ffffff"]);
  assert.deepEqual([...frame], [
    0xff, 0x00, 0x00, 0xff, 0xff,
    0x00, 0xff, 0x00, 0x00, 0xff,
    0x00, 0x00, 0xff, 0xff, 0xff,
  ]);

  // Validation edge cases: inherited LOD names, out-of-range writeHandle slot, >255 zones, full 0xd43d table
  assert.throws(() => encode.setLiftOffDistance(0, "toString" as unknown as "Low", SIZE), /Low, Medium, or High/);
  assert.throws(() => encode.writeHandle(8, 1, new Uint8Array([1, 2]), SIZE), /slot must be 0–7/);
  assert.throws(
    () => encode.lightingLayer({ kind: "static", color: "#ffffff", opacity: 100, zones: Array.from({ length: 256 }, (_, i) => i) }),
    /at most 255 zones/,
  );
  const fullTable = new Uint8Array(4 + 0xffff * 6);
  fullTable.set([0x3d, 0xd4, 0xff, 0xff], 0);
  assert.equal(encode.upsertProfileSetting(fullTable, 0x0049, 0x00ff0000), null);
});
