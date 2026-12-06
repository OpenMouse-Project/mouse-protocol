import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ROCCAT_KONE_XP_ACK,
  ROCCAT_KONE_XP_REPORT,
  ROCCAT_KONE_XP_SELECT,
  roccatKoneXpButtonMappings,
  roccatKoneXpButtonOptions,
  roccatKoneXpChecksum,
  roccatKoneXpChecksumOk,
  roccatKoneXpDecodeAck,
  roccatKoneXpDecodeActiveProfile,
  roccatKoneXpDecodeButtons,
  roccatKoneXpDecodeFirmware,
  roccatKoneXpDecodeSettings,
  roccatKoneXpDescribeButton,
  roccatKoneXpEncodeButtonAction,
  roccatKoneXpEncodeSelect,
  roccatKoneXpNormaliseFeature,
  roccatKoneXpPatchButtons,
  roccatKoneXpPatchPolling,
  roccatKoneXpPatchSettings,
  roccatKoneXpPollingCode,
  roccatKoneXpPlanButtonMapping,
  roccatKoneXpValidateStagePatch,
} from "./index.ts";

interface KoneXpCapture {
  featureReports: {
    "05": string;
    "09": string;
    "06": Record<string, string>;
    "07": Record<string, string>;
  };
  ackSequence: { step: string; reply: string }[];
}

const capture = JSON.parse(readFileSync(
  new URL("../../captures/roccat-kone-xp/kone-xp-fw109-2026-12-05.json", import.meta.url), "utf8",
)) as KoneXpCapture;

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
const settingsOf = (profile: number): Uint8Array => bytes(capture.featureReports["06"][`p${profile}`]!);

/**
 * Factory settings block of profile 0, from konexp `konexp/defaults.py`
 * (`SETTINGS_P0_HEX`, cakebomb999, GPL-3.0-or-later, v0.2.0,
 * https://github.com/cakebomb999/konexp), checked by its author on
 * a factory-reset firmware 1.09 unit. Profiles 1-4 differ only in byte 2 and
 * the profile colour at 0x9f-0xa1 (`PROFILE_COLORS`).
 */
const FACTORY_P0_HEX = "06ae000606" + "1f" + "01"
  + "08001000180020004000" + "08001000180020004000"
  + "000003" + "0a06ff" + "0f0000"
  + "14ff0048ff64".repeat(20)
  + "0164ffc50bdc" + "00000000000000000000" + "093d";
const FACTORY_COLORS = ["c50bdc", "ffffff", "f40000", "51ff00", "f6ff39"];
/** Stored checksum bytes konexp's `with_checksum` produces for each factory profile. */
const FACTORY_CHECKSUMS = ["093d", "5b3e", "533c", "b03c", "8f3d"];

function factorySettings(profile: number): Uint8Array {
  const block = bytes(FACTORY_P0_HEX);
  block[2] = profile;
  block.set(bytes(FACTORY_COLORS[profile]!), 0x9f);
  const sum = roccatKoneXpChecksum(block);
  block[block.length - 2] = sum & 0xff;
  block[block.length - 1] = sum >> 8;
  return block;
}

test("the select is the three-byte payload konexp and Swarm send", () => {
  assert.deepEqual([...roccatKoneXpEncodeSelect(1, ROCCAT_KONE_XP_SELECT.settings)], [0x01, 0x80, 0x00]);
  assert.deepEqual([...roccatKoneXpEncodeSelect(4, ROCCAT_KONE_XP_SELECT.buttons)], [0x04, 0x90, 0x00]);
  assert.throws(() => roccatKoneXpEncodeSelect(5, ROCCAT_KONE_XP_SELECT.settings));
  assert.throws(() => roccatKoneXpEncodeSelect(-1, ROCCAT_KONE_XP_SELECT.settings));
  assert.throws(() => roccatKoneXpEncodeSelect(0, 0x00));
});

test("the captured ack reads as ok in both report-id conventions", () => {
  for (const { reply } of capture.ackSequence.filter((entry) => entry.step.includes("GET 04"))) {
    assert.equal(roccatKoneXpDecodeAck(bytes(reply)), ROCCAT_KONE_XP_ACK.ok);
    assert.equal(roccatKoneXpDecodeAck(bytes(reply).subarray(1)), ROCCAT_KONE_XP_ACK.ok);
  }
  assert.equal(roccatKoneXpDecodeAck(Uint8Array.of(0x04, 0x03, 0x00, 0x00)), ROCCAT_KONE_XP_ACK.busy);
});

test("feature reads are normalised by length, a short or foreign read throws", () => {
  const full = settingsOf(1);
  assert.deepEqual(roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.settings, full), full);
  assert.deepEqual(roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.settings, full.subarray(1)), full);
  assert.throws(() => roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.settings, full.subarray(2)), /expected at least 173/);
  assert.throws(() => roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.settings, new Uint8Array(200)));
  const wrongId = full.slice();
  wrongId[0] = 0x07;
  assert.throws(() => roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.settings, wrongId), /came back as 0x07/);
  assert.throws(() => roccatKoneXpNormaliseFeature(0x09 + 1, new Uint8Array(4)), /not read/);
});

test("an oversized read repairs byte 1 only from the length or the requested size", () => {
  const chrome = new Uint8Array(1043).fill(0xa5);
  chrome.set([0x05, 0x13, 0x01, 0x02]);
  assert.deepEqual([...roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.activeProfile, chrome)], [0x05, 0x04, 0x01, 0x02]);
  chrome[1] = 0x04;
  assert.deepEqual([...roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.activeProfile, chrome)], [0x05, 0x04, 0x01, 0x02]);
  chrome[1] = 0xff;
  assert.throws(() => roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.activeProfile, chrome), /length byte 0xff/);
});

test("the active profile and the firmware decode from the capture", () => {
  assert.equal(roccatKoneXpDecodeActiveProfile(bytes(capture.featureReports["05"])), 1);
  assert.equal(roccatKoneXpDecodeActiveProfile(bytes(capture.featureReports["05"]).subarray(1)), 1);
  assert.equal(roccatKoneXpDecodeActiveProfile(Uint8Array.of(0x05, 0x04, 0x07, 0x05)), null);
  assert.equal(roccatKoneXpDecodeFirmware(bytes(capture.featureReports["09"])), "1.09");
  assert.equal(roccatKoneXpDecodeFirmware(bytes(capture.featureReports["09"]).subarray(1)), "1.09");
});

test("every captured 0x06 and 0x07 block carries a valid checksum", () => {
  for (let profile = 0; profile < 5; profile += 1) {
    assert.ok(roccatKoneXpChecksumOk(settingsOf(profile)), `0x06 p${profile}`);
    assert.ok(roccatKoneXpChecksumOk(bytes(capture.featureReports["07"][`p${profile}`]!)), `0x07 p${profile}`);
  }
});

test("the konexp factory vectors reproduce their published checksums", () => {
  for (let profile = 0; profile < 5; profile += 1) {
    const block = factorySettings(profile);
    assert.equal(Buffer.from(block.subarray(-2)).toString("hex"), FACTORY_CHECKSUMS[profile]);
    const settings = roccatKoneXpDecodeSettings(block, profile);
    assert.deepEqual(settings.dpiX, [400, 800, 1200, 1600, 3200]);
    assert.deepEqual(settings.dpiY, [400, 800, 1200, 1600, 3200]);
    assert.equal(settings.stageMask, 0x1f);
    assert.equal(settings.activeStage, 1);
    assert.equal(settings.pollingCode, 3);
    assert.equal(settings.pollingRateHz, 1000);
    assert.equal(settings.angleSnapping, false);
  }
});

test("the captured profiles decode X and Y separately, with Y 0 as unset", () => {
  const p0 = roccatKoneXpDecodeSettings(settingsOf(0), 0);
  assert.deepEqual(p0.dpiX, [400, 1900, 1200, 1600, 3200]);
  assert.deepEqual(p0.dpiY, [400, 800, 1200, 1600, 3200]);
  assert.deepEqual(p0.stageEnabled, [true, true, false, false, false]);
  assert.equal(p0.activeStage, 0);
  assert.equal(p0.pollingRateHz, 1000);
  assert.equal(p0.angleSnapping, true);

  const p1 = roccatKoneXpDecodeSettings(settingsOf(1).subarray(1), 1);
  assert.deepEqual(p1.dpiX, [1800, 1500, 1200, 1600, 3200]);
  assert.deepEqual(p1.dpiY, [400, 800, 1200, 1600, 3200]);
  assert.equal(p1.stageMask, 0b00001);
  assert.equal(p1.activeStage, 0);
  assert.equal(p1.pollingCode, 3);

  const p2 = roccatKoneXpDecodeSettings(settingsOf(2), 2);
  assert.deepEqual(p2.dpiX, [400, 800, 1200, 1600, 3200]);
  assert.deepEqual(p2.dpiY, [null, null, null, null, null]);
  assert.equal(p2.activeStage, 1);

  const p3 = roccatKoneXpDecodeSettings(settingsOf(3), 3);
  assert.deepEqual(p3.dpiX, [0, 0, 0, 0, 0]);
  assert.equal(p3.stageMask, 0);
  assert.equal(p3.pollingRateHz, 125);
});

test("a stale, foreign or corrupted settings block is rejected", () => {
  assert.throws(() => roccatKoneXpDecodeSettings(settingsOf(1), 0), /selected profile 0 but read settings for profile 1/);
  const corrupt = settingsOf(1).slice();
  corrupt[0x07] = corrupt[0x07]! ^ 0x01;
  assert.throws(() => roccatKoneXpDecodeSettings(corrupt), /checksum/);
  const badLength = settingsOf(1).slice();
  badLength[1] = 0xad;
  assert.throws(() => roccatKoneXpDecodeSettings(badLength), /length byte/);
  const unknownPolling = factorySettings(0);
  unknownPolling[0x1d] = 0x07;
  const sum = roccatKoneXpChecksum(unknownPolling);
  unknownPolling[0xac] = sum & 0xff;
  unknownPolling[0xad] = sum >> 8;
  assert.equal(roccatKoneXpDecodeSettings(unknownPolling).pollingRateHz, null);
});

interface ChromeReads { reads: { reportId: number; length: number; hex: string }[] }

const chrome = JSON.parse(readFileSync(
  new URL("../../captures/roccat-kone-xp/chrome-oversized-reads-2026-12-05.json", import.meta.url), "utf8",
)) as ChromeReads;

/** A Chrome read as WebHID returned it: the logged prefix, padded to the reported 1043 bytes. */
function chromeRead(reportId: number): Uint8Array {
  const entry = chrome.reads.find((read) => read.reportId === reportId)!;
  const buffer = new Uint8Array(entry.length);
  buffer.set(bytes(entry.hex));
  return buffer;
}

test("Chrome's oversized feature reads decode like exact ones", () => {
  const firmware = chromeRead(ROCCAT_KONE_XP_REPORT.firmware);
  assert.equal(firmware.length, 1043);
  assert.equal(firmware[1], 0x13, "byte 1 is the low byte of the requested length");
  assert.deepEqual([...roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.firmware, firmware)], [...bytes(capture.featureReports["09"])]);
  assert.equal(roccatKoneXpDecodeFirmware(firmware), "1.09");

  const active = chromeRead(ROCCAT_KONE_XP_REPORT.activeProfile);
  assert.deepEqual([...roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.activeProfile, active)], [...bytes(capture.featureReports["05"])]);
  assert.equal(roccatKoneXpDecodeActiveProfile(active), 1);
});

test("an oversized settings read is cut to 174 bytes with its length byte restored", () => {
  const exact = settingsOf(1);
  const oversized = new Uint8Array(1043).fill(0x5a);
  oversized.set(exact);
  oversized[1] = 0x13;
  const settings = roccatKoneXpDecodeSettings(oversized, 1);
  assert.deepEqual(settings, roccatKoneXpDecodeSettings(exact, 1));
});

test("an oversized ack keeps its status byte", () => {
  const ack = new Uint8Array(1043);
  ack.set([0x04, 0x03, 0x00, 0x00]);
  assert.equal(roccatKoneXpDecodeAck(ack), ROCCAT_KONE_XP_ACK.busy);
  const foreign = new Uint8Array(1043);
  foreign[0] = 0x06;
  assert.throws(() => roccatKoneXpNormaliseFeature(ROCCAT_KONE_XP_REPORT.select, foreign), /came back as 0x06/);
});

test("a stage patch changes only the mask, the active stage, the X/Y words and the checksum", () => {
  const current = settingsOf(1);
  const before = roccatKoneXpDecodeSettings(current, 1);
  const next = roccatKoneXpPatchSettings(current, {
    stageMask: 0x03,
    activeStage: 1,
    dpiX: [1800, 1550, 1200, 1600, 3200],
  });
  assert.equal(next.length, 174);
  assert.ok(roccatKoneXpChecksumOk(next));
  const changed = [...next].flatMap((value, index) => (value !== current[index] ? [index] : []));
  assert.ok(changed.every((index) => [0x05, 0x06, 0x09, 0x0a, 0x11, 0x12, 0x13, 0x14, 0xac, 0xad].includes(index)), `changed ${changed}`);
  const after = roccatKoneXpDecodeSettings(next, 1);
  assert.deepEqual(after.stageEnabled, [true, true, false, false, false]);
  assert.equal(after.activeStage, 1);
  assert.equal(after.dpiX[1], 1550);
  assert.equal(after.dpiY[1], 1550, "a written X sets the same Y");
  assert.equal(before.dpiY[0], 400, "the capture has a stale factory Y behind X 1800");
  assert.equal(after.dpiY[0], 400, "the Y of an unchanged stage is kept");
  assert.equal(after.pollingCode, before.pollingCode);
});

test("stage patches the mouse must not get are refused", () => {
  const ok = { stageMask: 0x01, activeStage: 0, dpiX: [1800, 0, 0, 0, 0] };
  assert.doesNotThrow(() => roccatKoneXpValidateStagePatch(ok), "a disabled stage may stay unset");
  assert.throws(() => roccatKoneXpValidateStagePatch({ ...ok, stageMask: 0 }), RangeError);
  assert.throws(() => roccatKoneXpValidateStagePatch({ ...ok, stageMask: 0x20 }), RangeError);
  assert.throws(() => roccatKoneXpValidateStagePatch({ ...ok, activeStage: 1 }), /not enabled/);
  assert.throws(() => roccatKoneXpValidateStagePatch({ ...ok, stageMask: 0x03 }), RangeError, "an enabled stage needs a DPI");
  assert.throws(() => roccatKoneXpValidateStagePatch({ ...ok, dpiX: [1825, 0, 0, 0, 0] }), RangeError);
  assert.throws(() => roccatKoneXpValidateStagePatch({ ...ok, dpiX: [19050, 0, 0, 0, 0] }), RangeError);
  assert.throws(() => roccatKoneXpValidateStagePatch({ ...ok, dpiX: [1800, 0, 0, 0] }), RangeError);
});

const buttonsOf = (profile: number): Uint8Array => bytes(capture.featureReports["07"][`p${profile}`]!);

/** Index 14 only, checksum recomputed; Easy-Shift slot 29 still Profile Cycle. */
const P0_INDEX14_DISABLED_HEX = "077d0000000101000002010000030100000701000008010000090100000a010000010200010207000005010000060100150006000a00060000010a000000000000010100000201000004030000020300000303000007030000080300220006002300060020000600210006001e0006001f000600000000000001081f02";
const P1_INDEX14_DISABLED_HEX = "077d0100000101000002010000030100000701000008010000090100000a010000010200000000000005010000060100150006000a00060000010a000000000000010100000201000004030000020300000303000007030000080300220006002300060020000600210006001e0006001f000600000000000001081602";
/** Index 14 and slot 29 both Disabled (the setButtonMapping plan when 29 is Profile Cycle). */
const P0_WHEEL_DISABLED_HEX = "077d0000000101000002010000030100000701000008010000090100000a010000010200010207000005010000060100150006000a00060000010a000000000000010100000201000004030000020300000303000007030000080300220006002300060020000600210006001e0006001f000600000000000000001602";
const P1_WHEEL_DISABLED_HEX = "077d0100000101000002010000030100000701000008010000090100000a010000010200000000000005010000060100150006000a00060000010a000000000000010100000201000004030000020300000303000007030000080300220006002300060020000600210006001e0006001f000600000000000000000d02";

test("the captured button maps decode, and unknown entries stay named Custom", () => {
  const p0 = roccatKoneXpDecodeButtons(buttonsOf(0), 0);
  const p1 = roccatKoneXpDecodeButtons(buttonsOf(1), 1);
  const map0 = roccatKoneXpButtonMappings(p0);
  const map1 = roccatKoneXpButtonMappings(p1);
  assert.equal(map0.Left, "Left click");
  assert.equal(map0.Right, "Right click");
  assert.equal(map0["Wheel Click"], "Middle click");
  assert.equal(map0.Backward, undefined);
  assert.equal(map0["Front Side"], "DPI Cycle");
  assert.equal(map0["Behind Wheel"], "Profile Cycle");
  assert.equal(map0["Easy-Shift"], "Easy-Shift");
  assert.equal(map0["Rear Side"], "Custom (00 01 02 07)");
  assert.equal(map0["Thumb 1"], "Forward");
  assert.equal(map0["Thumb 2"], "Backward");
  assert.equal(map1["Front Side"], "DPI Cycle");
  assert.equal(map1["Rear Side"], "Disabled");
  assert.equal(map1["Behind Wheel"], "Profile Cycle");
  assert.equal(p0.entries[29]![3], 0x08);
  assert.equal(roccatKoneXpDescribeButton(p0.entries[29]!), "Profile Cycle");
  assert.equal(p1.entries.length, 30);
  assert.throws(() => roccatKoneXpDecodeButtons(buttonsOf(0), 1), /profile 1 but read buttons for profile 0/);
});

test("patching only index 14 to Disabled reproduces the offline p0/p1 hex", () => {
  const disabled = roccatKoneXpEncodeButtonAction("Disabled");
  assert.deepEqual([...disabled], [0, 0, 0, 0]);
  assert.deepEqual([...roccatKoneXpPatchButtons(buttonsOf(0), [{ index: 14, entry: disabled }])], [...bytes(P0_INDEX14_DISABLED_HEX)]);
  assert.deepEqual([...roccatKoneXpPatchButtons(buttonsOf(1), [{ index: 14, entry: disabled }])], [...bytes(P1_INDEX14_DISABLED_HEX)]);
  assert.ok(roccatKoneXpChecksumOk(bytes(P0_INDEX14_DISABLED_HEX)));
  assert.ok(roccatKoneXpChecksumOk(bytes(P1_INDEX14_DISABLED_HEX)));
});

test("the Behind Wheel → Disabled plan also clears a Profile Cycle Easy-Shift slot, matching the offline hex", () => {
  for (const [profile, hex] of [[0, P0_WHEEL_DISABLED_HEX], [1, P1_WHEEL_DISABLED_HEX]] as const) {
    const current = roccatKoneXpDecodeButtons(buttonsOf(profile), profile);
    const patches = roccatKoneXpPlanButtonMapping(current, "Behind Wheel", "Disabled");
    assert.deepEqual(patches.map((patch) => patch.index), [14, 29]);
    const next = roccatKoneXpPatchButtons(buttonsOf(profile), patches);
    assert.deepEqual([...next], [...bytes(hex)]);
    assert.ok(roccatKoneXpChecksumOk(next));
    assert.equal(roccatKoneXpButtonMappings(roccatKoneXpDecodeButtons(next, profile))["Behind Wheel"], "Disabled");
    assert.equal(roccatKoneXpDescribeButton(roccatKoneXpDecodeButtons(next).entries[29]!), "Disabled");
  }
});

test("unknown entries round-trip when a different button is patched", () => {
  const current = buttonsOf(0);
  const patched = roccatKoneXpPatchButtons(current, [{ index: 7, entry: roccatKoneXpEncodeButtonAction("Disabled") }]);
  assert.deepEqual([...patched.subarray(3 + 4 * 8, 3 + 4 * 9)], [...current.subarray(3 + 4 * 8, 3 + 4 * 9)]);
  const described = roccatKoneXpDescribeButton([0, 1, 2, 7]);
  assert.equal(described, "Custom (00 01 02 07)");
  assert.deepEqual([...roccatKoneXpEncodeButtonAction(described)], [0, 1, 2, 7]);
  const same = roccatKoneXpPatchButtons(current, [{ index: 8, entry: roccatKoneXpEncodeButtonAction(described) }]);
  assert.deepEqual([...same], [...current], "re-writing a Custom entry changes no byte");
});

test("button options include the remapper vocabulary and reject unknown labels", () => {
  const options = roccatKoneXpButtonOptions();
  for (const label of ["Disabled", "Left click", "Right click", "Middle click", "Backward", "Forward", "DPI Cycle", "Profile Cycle"]) {
    assert.ok(options.includes(label), label);
  }
  assert.equal(options.includes("Custom (00 01 02 07)"), false);
  assert.throws(() => roccatKoneXpEncodeButtonAction("Turbo"), /unknown button action/);
  assert.throws(() => roccatKoneXpPlanButtonMapping(roccatKoneXpDecodeButtons(buttonsOf(1)), "Side", "Disabled"), /no "Side" button/);
});

test("Left can never lose its click", () => {
  const current = roccatKoneXpDecodeButtons(buttonsOf(1));
  for (const action of ["Disabled", "Right click", "DPI Cycle", "Custom (00 00 01 02)"]) {
    assert.throws(() => roccatKoneXpPlanButtonMapping(current, "Left", action), /Left button stays/, action);
  }
  assert.deepEqual(roccatKoneXpPlanButtonMapping(current, "Left", "Left click"), [{ index: 0, entry: [0, 0, 0x01, 0x01] }]);
  assert.doesNotThrow(() => roccatKoneXpPlanButtonMapping(current, "Right", "Disabled"));
});

test("a short or corrupted 0x07 block is rejected", () => {
  const full = buttonsOf(1);
  const broken = full.slice();
  broken[30] ^= 0x01;
  assert.throws(() => roccatKoneXpDecodeButtons(broken), /checksum/);
  assert.throws(() => roccatKoneXpDecodeButtons(full.subarray(0, 50)), /expected at least 124/);
});

test("the polling patch writes the measured code and keeps every other byte", () => {
  const current = bytes(capture.featureReports["06"].p1!);
  assert.deepEqual([125, 250, 500, 1000].map((hz) => roccatKoneXpPollingCode(hz)), [0, 1, 2, 3]);
  assert.throws(() => roccatKoneXpPollingCode(2000), /is not one of/);
  const next = roccatKoneXpPatchPolling(current, 125);
  assert.equal(next[0x1d], 0);
  assert.ok(roccatKoneXpChecksumOk(next));
  const changed = [...next.keys()].filter((index) => next[index] !== current[index]);
  assert.ok(changed.every((index) => index === 0x1d || index >= 0xac), `changed ${changed}`);
  assert.equal(roccatKoneXpDecodeSettings(next, 1).pollingRateHz, 125);
});
