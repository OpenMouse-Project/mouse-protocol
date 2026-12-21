import assert from "node:assert/strict";
import { it } from "node:test";
import {
  AM30_DEBOUNCE_GEARS_MS,
  AM30_DEBOUNCE_RAW,
  am30DebounceGear,
  am30DebounceRaw,
  am30DecodeBattery,
  am30DecodeReceiverLight,
  am30EncodeCommand,
  am30EncodeReceiverLight,
  AM30_RATE_DECODE,
  ANGRY_MIAO_INFINITY_PROFILE,
  ANGRY_MIAO_PRODUCTS,
  ANGRY_MIAO_PROFILES,
} from "./index.ts";
import { GEARHUB_DEVICE_PROFILES, GEARHUB_PRODUCTS } from "../gearhub/index.ts";

it("stamps the checksum and decodes the rate codes the mouse uses", () => {
  // Captured: D6 00 00 00 00 00 00 29 (battery read).
  assert.deepEqual([...am30EncodeCommand([0xd6])], [0xd6, 0, 0, 0, 0, 0, 0, 0x29, 0]);
  // Captured option blocks: 0x01 at 1000 Hz, 0x81 at 8000 Hz.
  assert.equal(AM30_RATE_DECODE[0x01], 1000);
  assert.equal(AM30_RATE_DECODE[0x81], 8000);
});

it("names the Infinity from its device id and claims its cable and receiver product ids", () => {
  const profile = ANGRY_MIAO_PROFILES.get(2222);
  assert.equal(profile, ANGRY_MIAO_INFINITY_PROFILE);
  assert.equal(profile?.sensor, "PixArt PAW3950");
  assert.equal(profile?.maxDpi, 30000);
  assert.equal(profile?.buttons?.find((button) => button.name === "Back")?.slot, 4);
  assert.equal(profile?.buttons?.find((button) => button.name === "Forward")?.slot, 3);
  assert.equal(profile?.buttons?.some((button) => button.name === "DPI"), false);
  assert.equal(ANGRY_MIAO_PRODUCTS.get(0x402a)?.transport, "direct");
  assert.deepEqual(ANGRY_MIAO_PRODUCTS.get(0x5007), { transport: "dongle", usagePage: 0xffff, usage: 0x02 });
  assert.deepEqual(ANGRY_MIAO_PRODUCTS.get(0x402c), { transport: "bluetooth", usagePage: 0xff55, usage: 0x0202 });
});

it("decodes the battery read with its charge state", () => {
  const reply = (bytes: number[]) => Uint8Array.from([...bytes, ...new Array(60).fill(0)]);
  // Captured: receiver 00 01 64, cable 01 01 63 and 02 01 64.
  assert.deepEqual(am30DecodeBattery(reply([0xd6, 0, 1, 100])), { percent: 100, state: "Discharging" });
  assert.deepEqual(am30DecodeBattery(reply([0xd6, 1, 1, 99])), { percent: 99, state: "Charging" });
  assert.deepEqual(am30DecodeBattery(reply([0xd6, 2, 1, 100])), { percent: 100, state: "Full" });
  assert.deepEqual(am30DecodeBattery(reply([0xd6, 7, 1, 200])), { percent: null, state: "Unknown" });
  assert.equal(am30DecodeBattery(reply([0xd6, 1, 0, 50])).percent, null, "byte 2 = 0 marks the percent invalid");
});

it("decodes and encodes the receiver light the way the vendor app does", () => {
  const reply = (bytes: number[]) => Uint8Array.from([...bytes, ...new Array(64 - bytes.length).fill(0)]);
  // Captured: 88 03 04 04 08 FF FF FF and 87 01 = neon, slowest, full brightness, custom white, on.
  assert.deepEqual(
    am30DecodeReceiverLight(reply([0x88, 3, 4, 4, 8, 0xff, 0xff, 0xff]), reply([0x87, 1])),
    { enabled: true, effect: 3, speed: 1, brightness: 100, color: "#ffffff" },
  );
  assert.equal(am30DecodeReceiverLight(reply([0x88, 1, 0, 2, 3]), reply([0x87, 0])).color, "#00ff00", "option 3 is the green preset");
  // Neon, speed 1, 50 %, #d0021b: the checksum is byte 8.
  assert.deepEqual(
    [...am30EncodeReceiverLight({ effect: 3, speed: 1, brightness: 50, color: "#d0021b" }).subarray(0, 10)],
    [0x08, 3, 4, 2, 7, 0xd0, 0x02, 0x1b, 0xfa, 0],
  );
  assert.equal(am30EncodeReceiverLight({ effect: 1, speed: 5, brightness: 100, color: "#ffffff" })[2], 0, "always on writes speed 0");
  assert.throws(() => am30EncodeReceiverLight({ effect: 9, speed: 1, brightness: 50, color: "#ffffff" }));
  assert.throws(() => am30EncodeReceiverLight({ effect: 2, speed: 1, brightness: 40, color: "#ffffff" }));
});

it("keeps the AM30 out of the shared catalog", () => {
  assert.equal(GEARHUB_DEVICE_PROFILES.has(2222), false);
  assert.equal(GEARHUB_PRODUCTS.has(0x402a), false);
});

it("maps debounce gears per report rate the way the vendor app does", () => {
  for (const list of Object.values(AM30_DEBOUNCE_RAW)) {
    assert.equal(list.length, AM30_DEBOUNCE_GEARS_MS.length);
  }
  // Captured: 10 ms at 1000 Hz is raw 3; the same gear at 8000 Hz is 15, and Bluetooth stays 3.
  assert.equal(am30DebounceGear(1000, 3), 4);
  assert.deepEqual(am30DebounceRaw(8000, 4), { usb: 15, rf: 15, bt: 3 });
  assert.equal(am30DebounceGear(8000, 16), 4, "an off-table byte snaps to the nearest gear");
  assert.equal(am30DebounceGear(undefined, 3), 4, "an unknown rate uses the 1000 Hz list");
});
