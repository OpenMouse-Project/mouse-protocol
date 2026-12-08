import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import {
  GEARHUB_RY6601_PRODUCTS,
  RY6601_BUTTON_ACTIONS,
  RY6601_CMD,
  RY6601_DEBOUNCE_MAX_MS,
  RY6601_DEBOUNCE_MIN_MS,
  XINMENG_M3_PROFILE,
  decodeRy6601ButtonAction,
  encodeRy6601ButtonAction,
  encodeRy6601Command,
  encodeRy6601SetAngleSnapping,
  encodeRy6601SetDebounce,
  encodeRy6601SetDpi,
  encodeRy6601SetKey,
  encodeRy6601SetReportRate,
  encodeRy6601SetRippleControl,
  encodeRy6601SetSleep24g,
  encodeRy6601SetSleepBt,
  formatRy6601UsbVersion,
  isRy6601Unanswered,
  parseRy6601AllParams,
  parseRy6601Dpi,
  parseRy6601Identity,
  ry6601ProfileFor,
} from "./ry6601.ts";

const CAPTURE = JSON.parse(
  readFileSync(new URL("../../captures/xinmeng-m3.json", import.meta.url), "utf8"),
) as {
  wired: { replies: Record<string, string> };
  receiver: { replies: Record<string, string> };
  bluetooth: { replies: Record<string, string> };
};

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

describe("RY6601 codec", () => {
  it("registers verified wired, 2.4 GHz, and Bluetooth PIDs and Xinmeng M3 profile", () => {
    assert.deepEqual(GEARHUB_RY6601_PRODUCTS.get(0x5043), { transport: "direct", maxPollingHz: 1000 });
    assert.deepEqual(GEARHUB_RY6601_PRODUCTS.get(0x5045), { transport: "dongle", maxPollingHz: 1000 });
    assert.deepEqual(GEARHUB_RY6601_PRODUCTS.get(0x503c), { transport: "bluetooth", maxPollingHz: 1000 });
    assert.equal(ry6601ProfileFor(3854), XINMENG_M3_PROFILE);
    assert.equal(ry6601ProfileFor(3016), null);
    assert.equal(ry6601ProfileFor(null), null);
    assert.equal(XINMENG_M3_PROFILE.verified, true);
    assert.equal(XINMENG_M3_PROFILE.brand, "XINMENG");
    assert.equal(XINMENG_M3_PROFILE.model, "M3");
    assert.equal(XINMENG_M3_PROFILE.sensor, "PixArt PAW3311");
    assert.equal(XINMENG_M3_PROFILE.buttons.find((b) => b.name === "Back")?.slot, 4);
    assert.equal(XINMENG_M3_PROFILE.buttons.find((b) => b.name === "Forward")?.slot, 3);
  });

  it("stamps Bit7 checksum into 64-byte commands without mutating caller input", () => {
    const input = [RY6601_CMD.GET_ALL_PARAMS];
    const frame = encodeRy6601Command(input);
    assert.equal(frame.length, 64);
    assert.equal(frame[0], 0x9f);
    assert.equal(frame[7], 0x60);
    assert.deepEqual(input, [0x9f]);

    assert.equal(encodeRy6601Command([RY6601_CMD.GET_DPI, 0])[7], 0x6f);
    assert.equal(encodeRy6601Command([RY6601_CMD.GET_DEBOUNCE])[7], 0x7b);
    assert.throws(() => encodeRy6601Command(new Array(65).fill(0)), /exceeds 64/);
  });

  it("detects truncated, all-zero, and exact-loopback replies as unanswered", () => {
    const req = encodeRy6601Command([RY6601_CMD.GET_ALL_PARAMS]);
    assert.equal(isRy6601Unanswered(new Uint8Array(63), req), true);
    assert.equal(isRy6601Unanswered(new Uint8Array(64), req), true);
    assert.equal(isRy6601Unanswered(new Uint8Array(req), req), true);
    assert.equal(isRy6601Unanswered(fromHex(CAPTURE.wired.replies.allParams), req), false);
  });

  it("parses captured wired, receiver, and Bluetooth identity, params, and DPI replies", () => {
    const wiredId = parseRy6601Identity(fromHex(CAPTURE.wired.replies.usbVersion));
    const rxId = parseRy6601Identity(fromHex(CAPTURE.receiver.replies.usbVersion));
    const btRawId = fromHex(CAPTURE.bluetooth.replies.usbVersion);
    assert.equal(btRawId[7], 0x00, "Bluetooth 0x8F identity carries 0x00 in byte 7");
    const btId = parseRy6601Identity(btRawId);
    assert.deepEqual(wiredId, { deviceId: 3854, usbVersion: 0x0100 });
    assert.deepEqual(rxId, { deviceId: 3854, usbVersion: 0x0100 });
    assert.deepEqual(btId, { deviceId: 3854, usbVersion: 0x0100 });
    assert.equal(formatRy6601UsbVersion(wiredId.usbVersion), "v1.00");

    const params = parseRy6601AllParams(fromHex(CAPTURE.wired.replies.allParams));
    const btParams = parseRy6601AllParams(fromHex(CAPTURE.bluetooth.replies.allParams));
    assert.deepEqual(btParams, params);
    assert.equal(params.currentProfile, 0);
    assert.equal(params.debounceMs, 6);
    assert.equal(params.scrollUpTime, 3);
    assert.equal(params.sleep24gSeconds, 30);
    assert.equal(params.sleepBtSeconds, 30);
    assert.equal(params.reportRateCode, 1);
    assert.equal(params.pollingRateHz, 1000);
    assert.equal(params.angleSnapping, false);
    assert.equal(params.rippleControl, false);
    assert.equal(params.motionSync, true);
    assert.deepEqual(params.profileRateCodes, [1, 1, 1, 1, 1, 1, 1, 1]);

    const dpi = parseRy6601Dpi(fromHex(CAPTURE.wired.replies.dpi));
    const btDpi = parseRy6601Dpi(fromHex(CAPTURE.bluetooth.replies.dpi));
    assert.deepEqual(btDpi, dpi);
    assert.equal(dpi.profile, 0);
    assert.equal(dpi.activeIndex, 0);
    assert.equal(dpi.count, 8);
    assert.deepEqual(dpi.stages[0], { x: 800, y: 800, rgb: 0xff0000 });
    assert.deepEqual(dpi.stages[1], { x: 0, y: 0, rgb: 0x00ff00 });
  });

  it("rejects malformed identity, params, and DPI replies", () => {
    assert.throws(() => parseRy6601Identity(new Uint8Array(64)), /Invalid/);
    assert.throws(() => parseRy6601AllParams(new Uint8Array(64)), /Invalid/);
    const emptyDpi = new Uint8Array(64);
    emptyDpi[0] = RY6601_CMD.GET_DPI;
    assert.throws(() => parseRy6601Dpi(emptyDpi), /no DPI stages/);

    // Out-of-range activeIndex must be preserved raw (not coerced to 0).
    const badActive = fromHex(CAPTURE.wired.replies.dpi);
    badActive[2] = 8;
    assert.equal(parseRy6601Dpi(badActive).activeIndex, 8);
  });

  it("encodes validated setting writes and rejects out-of-range inputs", () => {
    const rate = encodeRy6601SetReportRate(500);
    assert.equal(rate[0], RY6601_CMD.SET_REPORT_RATE);
    assert.equal(rate[1], 2);
    assert.equal(rate[7], (255 - (8 + 2)) & 0xff);
    assert.throws(() => encodeRy6601SetReportRate(8000), /Unsupported/);

    const deb = encodeRy6601SetDebounce(4);
    assert.equal(deb[0], RY6601_CMD.SET_DEBOUNCE);
    assert.equal(deb[1], 4);
    assert.equal(deb[7], (255 - (4 + 4)) & 0xff);
    assert.throws(() => encodeRy6601SetDebounce(0), /between/);
    assert.throws(() => encodeRy6601SetDebounce(RY6601_DEBOUNCE_MIN_MS - 1), /between/);
    assert.throws(() => encodeRy6601SetDebounce(RY6601_DEBOUNCE_MAX_MS + 1), /between/);
    assert.throws(() => encodeRy6601SetDebounce(2.5), /between/);
    assert.throws(() => encodeRy6601SetDebounce(256, 1, 300), /between 1 and 255/);
    assert.throws(() => encodeRy6601SetDebounce(-1, -5, 10), /between 0 and 10/);

    const s24 = encodeRy6601SetSleep24g(300);
    assert.equal(s24[0], RY6601_CMD.SET_SLEEP_24G);
    assert.equal(s24[1], 0x2c);
    assert.equal(s24[2], 0x01);
    assert.throws(() => encodeRy6601SetSleep24g(-1), /between/);
    assert.throws(() => encodeRy6601SetSleepBt(0x10000), /between/);

    const snap = encodeRy6601SetAngleSnapping(true);
    assert.equal(snap[0], RY6601_CMD.SET_LINE_REPAIR);
    assert.equal(snap[1], 1);

    const ripple = encodeRy6601SetRippleControl(false);
    assert.equal(ripple[0], RY6601_CMD.SET_WAVE_REPAIR);
    assert.equal(ripple[1], 0);
  });

  it("encodes DPI tables and single-button remaps cleanly", () => {
    const stages = [
      { x: 800, y: 1200, rgb: 0x123456 },
      { x: 1600, y: 1600, rgb: 0x00ff00 },
    ];
    const dpiFrame = encodeRy6601SetDpi(0, 1, stages);
    assert.equal(dpiFrame[0], RY6601_CMD.SET_DPI);
    assert.equal(dpiFrame[1], 0);
    assert.equal(dpiFrame[2], 1);
    assert.equal(dpiFrame[3], 2);
    assert.equal(dpiFrame[7], (255 - (0x10 + 0 + 1 + 2)) & 0xff);
    assert.equal(dpiFrame[8] | (dpiFrame[9] << 8), 800);
    assert.equal(dpiFrame[24] | (dpiFrame[25] << 8), 1200);
    assert.deepEqual([...dpiFrame.slice(40, 43)], [0x12, 0x34, 0x56]);
    assert.throws(() => encodeRy6601SetDpi(8, 0, stages), /profile/);
    assert.throws(() => encodeRy6601SetDpi(0, 2, stages), /active DPI/);

    const keyFrame = encodeRy6601SetKey(3, [1, 0, 0xf2, 0]);
    assert.equal(keyFrame[0], RY6601_CMD.SET_KEY);
    assert.equal(keyFrame[1], 3);
    assert.equal(keyFrame[7], (255 - 3) & 0xff);
    assert.deepEqual([...keyFrame.slice(8, 12)], [1, 0, 0xf2, 0]);
    assert.throws(() => encodeRy6601SetKey(16, [0, 0, 0, 0]), /slot/);

    for (const [label, bytes] of RY6601_BUTTON_ACTIONS) {
      assert.deepEqual(encodeRy6601ButtonAction(label), bytes);
      assert.equal(decodeRy6601ButtonAction(bytes), label);
    }
    assert.equal(encodeRy6601ButtonAction("DPI -"), null);
    assert.equal(decodeRy6601ButtonAction([0x0a, 0x05, 0x00, 0x00]), "Custom");
  });
});
