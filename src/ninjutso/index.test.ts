import assert from "node:assert/strict";
import test from "node:test";

import {
  NINJUTSO_DEVICES,
  ninjutsoBuildRequest,
  ninjutsoDecodeDpi,
  ninjutsoDecodePollingRate,
  ninjutsoEncodeDpi,
  ninjutsoEncodePollingRate,
  ninjutsoLegacyDecodeDpi,
  ninjutsoLegacyEncodeDpi,
  ninjutsoLegacyReply,
  ninjutsoResponseValue,
} from "./index.ts";

test("the official NinjaForce VID/PID list has explicit unverified catalog entries", () => {
  assert.equal(NINJUTSO_DEVICES.size, 14);
  assert.ok([...NINJUTSO_DEVICES.values()].every((device) => device.verified === false));
  assert.equal(NINJUTSO_DEVICES.get(`${0x093a}:${0xe010}`)?.name, "Ninjutso Sora V3");
});

test("builds the report-6 command envelope used by NinjaForce", () => {
  assert.deepEqual([...ninjutsoBuildRequest(3, 2, [1, 0x1f, 0])], [3, 0, 0, 1, 0, 3, 2, 1, 0x1f, 0, 0, 0, 0, 0, 0]);
});

test("matches replies by command and extracts the value bytes", () => {
  const reply = new Uint8Array(15);
  reply[1] = 18;
  reply[8] = 73;
  assert.deepEqual([...ninjutsoResponseValue(reply, 18)!], [73, 0, 0, 0, 0, 0, 0]);
  assert.equal(ninjutsoResponseValue(reply, 17), null);
});

test("reads replies whose report id was stripped by the host", () => {
  const stripped = Uint8Array.from([0xa7, 0, 0, 0, 0, 2, 0, 0x10, 0xe0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...ninjutsoResponseValue(stripped, 0xa7)!].slice(0, 2), [0x10, 0xe0]);
  assert.equal(ninjutsoResponseValue(stripped, 0x12), null);
});

test("does not mistake a busy reply for a stripped polling-rate reply", () => {
  const busy = new Uint8Array(16);
  busy[0] = 6;
  assert.equal(ninjutsoResponseValue(busy, 6), null);
  const stripped = Uint8Array.from([6, 0, 0, 0, 0, 1, 0, 4, 6, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...ninjutsoResponseValue(stripped, 6)!].slice(0, 1), [4]);
});

test("converts current and legacy DPI encodings", () => {
  assert.deepEqual(ninjutsoEncodeDpi(1600, false), [31, 0, 0]);
  assert.equal(ninjutsoDecodeDpi(31, 0, 0, false), 1600);
  assert.deepEqual(ninjutsoEncodeDpi(45_000, true), [0xc8, 0xaf, 0]);
  assert.equal(ninjutsoDecodeDpi(0xc8, 0xaf, 0, true), 45_000);
  assert.deepEqual(ninjutsoLegacyEncodeDpi(1600), [31, 0]);
  assert.equal(ninjutsoLegacyDecodeDpi(31, 0), 1600);
});

test("converts NinjaForce's 1K through 8K polling codes", () => {
  assert.equal(ninjutsoEncodePollingRate(8000), 4);
  assert.equal(ninjutsoDecodePollingRate(3), 4000);
  assert.throws(() => ninjutsoEncodePollingRate(500), /1000, 2000, 4000, or 8000/);
});

test("restores the report id on legacy replies a native host stripped", () => {
  const withId = Uint8Array.from([5, 13, 0, 0, 1, 0, 0, 22, 0, 1]);
  assert.deepEqual([...ninjutsoLegacyReply(withId, 5, 13)], [...withId]);
  assert.deepEqual([...ninjutsoLegacyReply(withId.slice(1), 5, 13)], [...withId]);
  const settings = Uint8Array.from([4, 38, 0, 0, 1, 0, 1]);
  assert.deepEqual([...ninjutsoLegacyReply(new DataView(settings.buffer, 1), 4, 38)], [...settings]);
});
