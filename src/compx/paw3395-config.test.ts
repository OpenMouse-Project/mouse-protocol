import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPaw3395ButtonReport,
  buildPaw3395DpiReport,
  buildPaw3395PollingReport,
  buildPaw3395QueryRequest,
  decodePaw3395ButtonReport,
  decodePaw3395DpiReport,
  decodePaw3395DpiStage,
  decodePaw3395PollingReport,
  decodePaw3395ProfileReport,
  decodePaw3395VersionReport,
  encodePaw3395DpiStage,
  nearestPaw3395Dpi,
  PAW3395_DPI_DEFAULT_COLORS,
  PAW3395_DPI_DEFAULT_STAGES,
  PAW3395_DPI_MAX,
  PAW3395_DPI_MIN,
  PAW3395_DPI_VALUES,
  PAW3395_FACTORY_BUTTONS,
} from "./paw3395-config.ts";

function hex(bytes: string): Uint8Array {
  return new Uint8Array(bytes.trim().split(/\s+/).map((byte) => Number.parseInt(byte, 16)));
}

// Live captures from VortexSeries IGNIX F3 Pro wired (1d57:211b).
const LIVE_DPI_04 = hex(
  "04 38 01 00 00 3f 20 00 1f 2f 3f 6f 9f 8f 00 00 "
  + "00 00 00 00 00 01 00 00 01 ff 00 00 00 ff 00 00 "
  + "00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff "
  + "ff 02 0f c0 00 00 00 00",
);
const LIVE_DPI_04_MODIFIED = hex(
  "04 38 01 11 11 3f 30 00 1f 31 3f 6f 2b 8f 00 00 "
  + "00 00 00 00 01 01 00 00 02 ff 00 00 12 34 56 00 "
  + "00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff "
  + "ff 02 0f 1f 00 00 00 00",
);
const LIVE_POLL_06_1000 = hex("06 09 01 44 bb 00 00 00 00");
const LIVE_POLL_06_500 = hex("06 09 01 43 bc 00 00 00 00");
const LIVE_BTN_08 = hex(
  "08 3b 01 02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 01 00 00 "
  + "05 00 00 06 00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 00 "
  + "01 00 00 01 00 00 01 00 00 09 00 00 0a 00 00 00 32",
);
const LIVE_VER_0B = hex("0b 08 bc 7b dd 87 51 00");
const LIVE_PROFILE_0A = hex(
  "0a 80 01 44 bb 00 00 3f 20 00 1f 2f 3f 6f 9f 8f "
  + "00 00 00 00 00 00 00 01 00 00 01 ff 00 00 00 ff "
  + "00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 "
  + "ff ff ff 02 00 c0 0f 00 03 a8 00 ff 00 01 04 af "
  + "01 02 00 00 03 00 00 04 00 00 01 00 00 01 00 00 "
  + "01 00 00 05 00 00 06 00 00 01 00 00 01 00 00 01 "
  + "00 00 01 00 00 01 00 00 01 00 00 01 00 00 01 00 "
  + "00 09 00 00 0a 00 00 32 00 00 00 00 00 00 00 00",
);

test("PAW3395 linear DPI encoding round-trips every supported step from 50 to 40,000", () => {
  assert.equal(PAW3395_DPI_VALUES[0], PAW3395_DPI_MIN);
  assert.equal(PAW3395_DPI_VALUES.at(-1), PAW3395_DPI_MAX);
  for (const dpi of PAW3395_DPI_VALUES) {
    const encoded = encodePaw3395DpiStage(dpi);
    assert.equal(encoded.value, dpi);
    assert.equal(encoded.doubled, dpi > 26000);
    assert.equal(decodePaw3395DpiStage(encoded.raw, encoded.doubled), dpi);
  }
  assert.equal(nearestPaw3395Dpi(10), 50);
  assert.equal(nearestPaw3395Dpi(74.5), 50);
  assert.equal(nearestPaw3395Dpi(75), 100);
  assert.equal(nearestPaw3395Dpi(1620), 1600);
  assert.equal(nearestPaw3395Dpi(26049.5), 26000);
  assert.equal(nearestPaw3395Dpi(26050), 26100);
  assert.equal(nearestPaw3395Dpi(26060), 26100);
  assert.equal(nearestPaw3395Dpi(50000), 40000);
  assert.throws(() => nearestPaw3395Dpi(Number.NaN), RangeError);
});

test("decodes and rebuilds the live IGNIX F3 Pro 0x04 DPI report byte-for-byte", () => {
  const decoded = decodePaw3395DpiReport(LIVE_DPI_04);
  assert.ok(decoded);
  assert.deepEqual(decoded.stages, PAW3395_DPI_DEFAULT_STAGES);
  assert.equal(decoded.activeStage, 1);
  assert.equal(decoded.lod, "Low");
  assert.equal(decoded.rippleControl, false);
  assert.equal(decoded.angleSnap, false);
  assert.equal(decoded.motionSync, false);
  assert.equal(decoded.enabledMask, 0x3f);
  assert.deepEqual(decoded.stageColors, PAW3395_DPI_DEFAULT_COLORS);

  // Stripped report-ID form (as WebHID receiveFeatureReport returns) decodes identically.
  const stripped = decodePaw3395DpiReport(LIVE_DPI_04.subarray(1));
  assert.deepEqual(stripped?.stages, decoded.stages);

  // Rebuilding with factory values reproduces the exact 56-byte and 52-byte live frames.
  const rebuilt = buildPaw3395DpiReport({
    stages: decoded.stages,
    activeStage: decoded.activeStage,
    lod: decoded.lod,
    rippleControl: decoded.rippleControl,
    angleSnap: decoded.angleSnap,
    motionSync: decoded.motionSync,
    enabledMask: decoded.enabledMask,
    stageColors: decoded.stageColors,
    base: decoded.base,
  });
  assert.deepEqual(rebuilt, LIVE_DPI_04);

  // Reproducing the hardware-verified round-trip edit (LOD=High, ripple/angleSnap/motionSync on,
  // stage 2 = 2500, stage 5 = 30000 with double flag, active stage 2, stage 2 color = #123456).
  const edited = buildPaw3395DpiReport({
    stages: [1600, 2500, 3200, 5600, 30000, 40000],
    activeStage: 2,
    lod: "High",
    rippleControl: true,
    angleSnap: true,
    motionSync: true,
    enabledMask: 0x3f,
    stageColors: ["#ff0000", "#123456", "#0000ff", "#ffff00", "#00ffff", "#ff00ff"],
    wired: true,
    base: decoded.base,
  });
  assert.equal(edited.length, 52);
  assert.deepEqual(edited, LIVE_DPI_04_MODIFIED.subarray(0, 52));

  // Rejects bad checksum.
  const corrupt = LIVE_DPI_04.slice();
  corrupt[51] ^= 0xff;
  assert.equal(decodePaw3395DpiReport(corrupt), null);
});

test("dual-nibble 0x06 polling report decodes and preserves the other nibble", () => {
  assert.deepEqual(decodePaw3395PollingReport(LIVE_POLL_06_1000), {
    wiredHz: 1000,
    wirelessHz: 1000,
    rawByte: 0x44,
  });
  assert.deepEqual(decodePaw3395PollingReport(LIVE_POLL_06_500.subarray(1)), {
    wiredHz: 500,
    wirelessHz: 1000,
    rawByte: 0x43,
  });
  assert.deepEqual(
    buildPaw3395PollingReport({ wiredHz: 500, baseRawByte: 0x44 }),
    LIVE_POLL_06_500,
  );
  assert.deepEqual(
    buildPaw3395PollingReport({ wiredHz: 1000, baseRawByte: 0x73 }),
    hex("06 09 01 74 8b 00 00 00 00"),
  );
  assert.throws(() => buildPaw3395PollingReport({ wiredHz: 2000 }), /Unsupported wired polling rate/);
  assert.equal(decodePaw3395PollingReport(hex("06 09 01 44 00 00 00 00 00")), null);
});

test("identity-ordered 0x08 button report matches live IGNIX F3 Pro capture", () => {
  const decoded = decodePaw3395ButtonReport(LIVE_BTN_08);
  assert.ok(decoded);
  assert.deepEqual(decoded, PAW3395_FACTORY_BUTTONS);
  assert.deepEqual(buildPaw3395ButtonReport(decoded), LIVE_BTN_08);

  // Rejects bad checksum.
  const corrupt = LIVE_BTN_08.slice();
  corrupt[58] ^= 0x01;
  assert.equal(decodePaw3395ButtonReport(corrupt), null);
});

test("0x0b version report extracts model id and 16-bit version hex", () => {
  const ver = decodePaw3395VersionReport(LIVE_VER_0B);
  assert.ok(ver);
  assert.equal(ver.modelId, 0xbc);
  assert.equal(ver.versionHex, "bc7b");
  assert.deepEqual(ver.raw, hex("bc 7b dd 87 51 00"));
});

test("0x0a full profile report decodes polling, DPI, power, and buttons in one block", () => {
  assert.deepEqual(buildPaw3395QueryRequest(0x0a), new Uint8Array([0x0a, 0x80, 0x00, 0x01, 0, 0, 0]));
  for (const input of [LIVE_PROFILE_0A, LIVE_PROFILE_0A.subarray(1)]) {
    const profile = decodePaw3395ProfileReport(input);
    assert.ok(profile);
    assert.deepEqual(profile.polling, { wiredHz: 1000, wirelessHz: 1000, rawByte: 0x44 });
    assert.deepEqual(profile.dpi.stages, PAW3395_DPI_DEFAULT_STAGES);
    assert.deepEqual(profile.dpi.base, LIVE_DPI_04);
    assert.equal(profile.power.sleepSeconds, 30);
    assert.equal(profile.power.deepSleepMinutes, 10);
    assert.equal(profile.power.debounceMs, 8);
    assert.deepEqual(profile.buttons, PAW3395_FACTORY_BUTTONS);
  }
  const corrupt = LIVE_PROFILE_0A.slice();
  corrupt[53] ^= 0xff;
  assert.equal(decodePaw3395ProfileReport(corrupt), null);
});
