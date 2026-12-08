import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  decodeGloriousModelIActiveProfile,
  decodeGloriousModelIProfile,
  encodeGloriousModelIActivateProfile,
  encodeGloriousModelIActiveProfileRequest,
  encodeGloriousModelILighting,
  encodeGloriousModelIPerformance,
  encodeGloriousModelIProfileRead,
  gloriousModelIBodyDifferences,
  gloriousModelILightingStorage,
  gloriousModelIPerformanceOf,
  gloriousModelIWithPerformance,
} from "../../glorious-model-i/index.ts";
import { GloriousClassicHidClient } from "./classic-hid.ts";
import { GloriousModelIHidClient } from "./model-i-hid.ts";
import { DEVICE_DRIVERS, createSupportedClient } from "../registry.ts";
import { SUPPORTED_HID_FILTERS } from "../vendors.ts";

// ---------------------------------------------------------------------------
// A fake wired Model I. It stores three profiles the way the captures in
// captures/glorious-model-i-wired/ show the firmware storing them, and answers
// like WebHID does (report id dropped).
// ---------------------------------------------------------------------------

function capturedReport(label: string): Uint8Array {
  const line = readFileSync(new URL("../../../captures/glorious-model-i-wired/profile-reports.hex", import.meta.url), "utf8")
    .split("\n")
    .find((entry) => entry.split(" ")[0] === label);
  if (!line) throw new Error(`no capture labelled ${label}`);
  const bytes = line.split(" ").slice(2).map((byte) => Number.parseInt(byte, 16));
  const frame = new Uint8Array(label === "active-profile" ? 64 : 1041);
  frame.set(bytes);
  return frame;
}

/** What the firmware stores for a combined `A0 0D 1F` write, as the captures show. */
function storeCombinedWrite(stored: Uint8Array, frame: Uint8Array): Uint8Array {
  const next = stored.slice();
  next.set(frame.subarray(16, 46), 17);
  for (let index = 0; index < 6; index++) next.set(frame.subarray(50 + index * 5, 53 + index * 5), 48 + index * 3);
  next[69] = next[18]!;
  return next;
}

function modelICollections(): HIDCollectionInfo[] {
  const report = (reportId: number, reportSize: number, reportCount: number) => ({ reportId, items: [{ reportSize, reportCount }] });
  const collection = (usagePage: number, usage: number, extra: Record<string, unknown>) => ({
    usagePage, usage, type: 1, children: [], inputReports: [], outputReports: [], featureReports: [], ...extra,
  });
  // As the Model I's interface 1 descriptor declares them.
  return [
    collection(0x0001, 0x06, { inputReports: [report(0x02, 8, 8)] }),
    collection(0xff01, 0x02, { featureReports: [report(0xa1, 8, 63), report(0xa0, 128, 65)] }),
    collection(0x000c, 0x01, { inputReports: [report(0x06, 16, 1)] }),
    collection(0xff02, 0x01, { inputReports: [report(0x03, 8, 4)] }),
    collection(0xff02, 0x02, { inputReports: [report(0x08, 8, 63)] }),
  ] as unknown as HIDCollectionInfo[];
}

interface FakeModelIOptions {
  /** Acknowledge writes without storing them. */
  ignoreWrites?: boolean;
  /** After each write, also flip this stored byte. */
  strayByte?: number;
  /** Answer busy (status 3) this many times before each real answer. */
  busyAnswers?: number;
  /** After each of the first this-many writes (stored correctly), answer every profile read blank until the next write. */
  blankAfterWrites?: number;
  /** Answer this many writes with status 0x07 and store nothing. */
  refuseWrites?: number;
  /** Ignore this many read requests after each write, leaving the previous answer in place. */
  staleReadsAfterWrite?: number;
  /** Keep the marker byte at [0] of answers, as some hosts do. */
  keepReportId?: boolean;
  productId?: number;
  collections?: HIDCollectionInfo[];
}

function fakeModelI(options: FakeModelIOptions = {}) {
  const base = capturedReport("dpi-before");
  const profiles = new Map<number, Uint8Array>([1, 2, 3].map((number) => {
    const report = base.slice();
    report[16] = number;
    return [number, report];
  }));
  const state = { active: 1, profiles };
  const sent: Uint8Array[] = [];
  let answer: Uint8Array | null = null;
  let busyLeft = 0;
  let ignoreReads = 0;
  let refuseLeft = options.refuseWrites ?? 0;
  let blankLeft = options.blankAfterWrites ?? 0;
  let blank: [number, number] | null = null;

  const ack = (length: number, fill?: (frame: Uint8Array) => void) => {
    const frame = new Uint8Array(length);
    frame[0] = 0xa0;
    frame[1] = 0x01;
    fill?.(frame);
    return frame;
  };

  const store = (profile: number, next: Uint8Array) => {
    if (options.ignoreWrites) return;
    if (options.strayByte !== undefined) next[options.strayByte] = next[options.strayByte]! ^ 0xff;
    profiles.set(profile, next);
  };

  const handle = (frame: Uint8Array): Uint8Array => {
    const [id, group, operation] = [frame[0], frame[1], frame[2]];
    const profile = frame[5]!;
    if (id === 0xa1 && group === 0x0b && operation === 0x03) return ack(64, (reply) => { reply[16] = state.active; });
    if (id === 0xa1 && group === 0x0b && operation === 0x07) return profiles.get(profile)!.slice();
    if (id === 0xa1 && group === 0x0b && operation === 0x04) {
      if (!options.ignoreWrites) state.active = profile;
      return ack(64);
    }
    // The one-setting commands: a real Model I acknowledges them and stores nothing.
    if (id === 0xa1 && group === 0x0d && operation >= 1 && operation <= 4) return ack(64);
    if (id === 0xa1 && group === 0x0c) {
      const next = profiles.get(profile)!.slice();
      next[147] = frame[16]!;
      next.set(frame.subarray(17, 56), 148);
      next[187] = frame[56]!;
      next[188] = 0;
      next.set(frame.subarray(58, 60), 189);
      next[191] = 0; // the hardware keeps no colour count, whatever is sent
      store(profile, next);
      return ack(64);
    }
    if (id === 0xa0 && group === 0x0d && operation === 0x1f) {
      store(profile, storeCombinedWrite(profiles.get(profile)!, frame));
      return ack(1041);
    }
    return ack(64, (reply) => { reply[1] = 0x02; });
  };

  const device = {
    vendorId: 0x22d4,
    productId: options.productId ?? 0x1503,
    productName: "Model I",
    opened: false,
    collections: options.collections ?? modelICollections(),
    async open() { device.opened = true; },
    async close() { device.opened = false; },
    async sendFeatureReport(reportId: number, data: BufferSource) {
      const body = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
      const frame = new Uint8Array(body.length + 1);
      frame[0] = reportId;
      frame.set(body, 1);
      sent.push(frame);
      const isRead = frame[0] === 0xa1 && frame[1] === 0x0b && (frame[2] === 0x03 || frame[2] === 0x07);
      if (isRead && ignoreReads > 0) {
        ignoreReads--;
        return;
      }
      if (!isRead && refuseLeft > 0) {
        refuseLeft--;
        answer = ack(frame[0] === 0xa0 ? 1041 : 64, (reply) => { reply[1] = 0x07; });
        return;
      }
      if (isRead && blank && frame[2] === 0x07) {
        // What the hardware answered: the profile, with the region the last write covered zeroed.
        const report = handle(frame);
        report.fill(0, ...blank);
        answer = report;
        return;
      }
      answer = handle(frame);
      if (!isRead) {
        ignoreReads = options.staleReadsAfterWrite ?? 0;
        blank = blankLeft > 0 ? (frame[1] === 0x0c ? [147, 192] : [17, 81]) : null;
        if (blank) blankLeft--;
      }
      busyLeft = options.busyAnswers ?? 0;
    },
    async receiveFeatureReport(reportId: number) {
      if (!answer) throw new Error("nothing requested");
      let reply = answer;
      if (busyLeft > 0) {
        busyLeft--;
        reply = answer.slice();
        reply[1] = 0x03;
      }
      const length = reportId === 0xa0 ? 1041 : 64;
      const frame = new Uint8Array(length);
      frame.set(reply.subarray(0, length));
      const bytes = options.keepReportId ? frame : frame.slice(1);
      return new DataView(bytes.buffer);
    },
  };
  return { device: device as unknown as HIDDevice, sent, state };
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(" ");
const head = (frame: Uint8Array, length = 8) => hex(frame.subarray(0, length));

// ---------------------------------------------------------------------------
// Codec
// ---------------------------------------------------------------------------

test("decodes the captured profile 1", () => {
  const profile = decodeGloriousModelIProfile(capturedReport("dpi-before"), 1);
  assert.equal(profile.profile, 1);
  assert.equal(profile.pollingHz, 1000);
  assert.equal(profile.debounceMs, 0);
  assert.equal(profile.angleSnapping, false);
  assert.equal(profile.lodMm, 1);
  assert.deepEqual(profile.stages.map((stage) => [stage.x, stage.y]), [[400, 400], [800, 800], [1600, 1600], [3200, 3200]]);
  assert.deepEqual(profile.stages.map((stage) => stage.color), [
    { r: 0xff, g: 0xff, b: 0 }, { r: 0, g: 0, b: 0xff }, { r: 0xff, g: 0, b: 0 }, { r: 0, g: 0xff, b: 0 },
  ]);
  assert.equal(profile.activeStage, 1);
  assert.equal(profile.slots.length, 6);
  assert.deepEqual(profile.lighting && {
    effect: profile.lighting.effect, color: profile.lighting.colors[0], brightness: profile.lighting.brightness,
    speed: profile.lighting.speed, sleep: profile.lighting.sleepMinutes, count: profile.lighting.colorCount,
  }, { effect: 1, color: { r: 0xff, g: 0, b: 0 }, brightness: 100, speed: 60, sleep: 255, count: 0 });
  assert.equal(decodeGloriousModelIActiveProfile(capturedReport("active-profile")), 1);
});

test("rejects stored profiles outside the captured layout", () => {
  const altered = (offset: number, value: number) => {
    const report = capturedReport("dpi-before");
    report[offset] = value;
    return report;
  };
  assert.throws(() => decodeGloriousModelIProfile(capturedReport("dpi-before"), 2), /profile number/);
  assert.throws(() => decodeGloriousModelIProfile(altered(17, 3)), /performance/);
  assert.throws(() => decodeGloriousModelIProfile(altered(18, 5)), /performance/);
  assert.throws(() => decodeGloriousModelIProfile(altered(21, 0)), /DPI stage table/);
  assert.throws(() => decodeGloriousModelIProfile(altered(22, 5)), /DPI stage table/);
  assert.throws(() => decodeGloriousModelIProfile(altered(1, 2)), /did not acknowledge/);
  assert.throws(() => decodeGloriousModelIProfile(capturedReport("dpi-before").subarray(0, 64)), /expected 1041/);
  // Disabled slots may hold anything; enabled ones may not.
  assert.doesNotThrow(() => decodeGloriousModelIProfile(altered(21, 4)));
  assert.throws(() => decodeGloriousModelIProfile(altered(21, 6)), /DPI values/);
  // Unknown lighting leaves the rest readable.
  assert.equal(decodeGloriousModelIProfile(altered(147, 0x33)).lighting, null);
  assert.equal(decodeGloriousModelIProfile(altered(188, 1)).lighting, null);
  assert.equal(decodeGloriousModelIProfile(altered(22, 0)).activeStage, null);
});

test("profile commands match the vendor encoders", () => {
  assert.equal(head(encodeGloriousModelIActiveProfileRequest()), "a1 0b 03 00 00 00 00 00");
  assert.equal(head(encodeGloriousModelIProfileRead(2)), "a1 0b 07 00 00 02 00 00");
  assert.equal(head(encodeGloriousModelIActivateProfile(3)), "a1 0b 04 00 00 03 00 00");
  assert.equal(encodeGloriousModelIProfileRead(1).length, 64);
  assert.throws(() => encodeGloriousModelIProfileRead(4), RangeError);
  assert.throws(() => encodeGloriousModelIActivateProfile(0), RangeError);
});

test("the captured combined write is stored as the captures show", () => {
  const before = capturedReport("dpi-before");
  const stored = storeCombinedWrite(before, capturedReport("dpi-command"));
  assert.deepEqual(gloriousModelIBodyDifferences(stored, capturedReport("dpi-after")), []);
  const withDebounce = before.slice();
  withDebounce[18] = 4;
  const storedDebounce = storeCombinedWrite(withDebounce, capturedReport("dpi-command").map((byte, index) => (index === 17 ? 4 : byte)));
  assert.deepEqual(gloriousModelIBodyDifferences(storedDebounce, capturedReport("dpi-after-debounce-4")), []);
});

test("performance writes carry the rest over and rebuild the colour records", () => {
  const before = capturedReport("dpi-before");
  const current = gloriousModelIPerformanceOf(decodeGloriousModelIProfile(before))!;
  const table = {
    ...current,
    stages: [...current.stages, { x: 6400, y: 6400, color: { r: 1, g: 2, b: 3 } }],
    activeStage: 4,
  };
  table.stages[0] = { ...table.stages[0]!, x: 450, y: 500 };
  const frame = encodeGloriousModelIPerformance(before, table);
  assert.equal(frame.length, 1041);
  assert.equal(head(frame), "a0 0d 1f 00 00 01 00 00");
  // Polling, debounce, angle, LOD, then count and one-based active stage.
  assert.equal(hex(frame.subarray(16, 22)), "01 00 00 00 05 05");
  assert.equal(hex(frame.subarray(22, 26)), "c2 01 f4 01");
  assert.equal(hex(frame.subarray(38, 42)), "00 19 00 19");
  // Colour records: rgb then 01 <stage>, for all six slots.
  assert.equal(hex(frame.subarray(50, 55)), "ff ff 00 01 01");
  assert.equal(hex(frame.subarray(70, 75)), "01 02 03 01 05");
  assert.equal(hex(frame.subarray(75, 80)), "34 00 3c 01 06");
  // The firmware stores exactly the expected profile.
  const expected = gloriousModelIWithPerformance(before, table);
  assert.deepEqual(gloriousModelIBodyDifferences(storeCombinedWrite(before, frame), expected).filter((index) => index !== 69), []);
  // The captured stage values, re-encoded unchanged, change nothing but byte 69's echo.
  const same = encodeGloriousModelIPerformance(before, current);
  assert.deepEqual(gloriousModelIBodyDifferences(storeCombinedWrite(before, same), before), []);
  // Polling, debounce and LOD travel in the same write.
  const scalars = encodeGloriousModelIPerformance(before, { ...current, pollingHz: 500, debounceMs: 4, lodMm: 2 });
  assert.equal(hex(scalars.subarray(16, 22)), "02 04 00 01 04 02");
  const stored = storeCombinedWrite(before, scalars);
  assert.deepEqual(gloriousModelIBodyDifferences(before, stored), [17, 18, 20, 69]);
  assert.deepEqual(gloriousModelIBodyDifferences(stored, gloriousModelIWithPerformance(before, { ...current, pollingHz: 500, debounceMs: 4, lodMm: 2 })), [69]);
  assert.throws(() => encodeGloriousModelIPerformance(before, { ...current, stages: [] }), RangeError);
  assert.throws(() => encodeGloriousModelIPerformance(before, { ...current, activeStage: 4 }), RangeError);
  assert.throws(() => encodeGloriousModelIPerformance(before, { ...current, stages: [{ x: 20000, y: 400, color: { r: 0, g: 0, b: 0 } }], activeStage: 0 }), RangeError);
  assert.throws(() => encodeGloriousModelIPerformance(before, { ...current, pollingHz: 2000 }), RangeError);
  assert.throws(() => encodeGloriousModelIPerformance(before, { ...current, debounceMs: 3 }), RangeError);
  assert.throws(() => encodeGloriousModelIPerformance(before, { ...current, lodMm: 3 }), RangeError);
  assert.equal(gloriousModelIPerformanceOf({ ...decodeGloriousModelIProfile(before), activeStage: null }), null);
});

test("the captured lighting write round-trips", () => {
  const before = capturedReport("lighting-before");
  const after = capturedReport("lighting-after");
  const lighting = decodeGloriousModelIProfile(after).lighting!;
  const frame = encodeGloriousModelILighting(1, lighting);
  assert.equal(head(frame, 20), "a1 0c 00 00 00 01 00 00 00 00 00 00 00 00 00 00 01 ff 00 00");
  assert.equal(hex(frame.subarray(56, 61)), "64 00 3c ff 00");
  const stored = before.slice();
  stored.set(gloriousModelILightingStorage(lighting), 147);
  assert.deepEqual(gloriousModelIBodyDifferences(stored, after), []);
  // The vendor clamps the colour count of Glorious and Rave.
  assert.equal(encodeGloriousModelILighting(1, { ...lighting, effect: 16, colorCount: 0 })[60], 1);
  assert.equal(encodeGloriousModelILighting(1, { ...lighting, effect: 19, colorCount: 9 })[60], 2);
  assert.throws(() => encodeGloriousModelILighting(1, { ...lighting, effect: 3 }), RangeError);
  assert.throws(() => encodeGloriousModelILighting(1, { ...lighting, brightness: 101 }), RangeError);
});

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

test("claims only the Model I's configuration collection, and the classic driver no longer does", () => {
  const { device } = fakeModelI();
  assert.equal(GloriousModelIHidClient.isSupported(device), true);
  assert.equal(GloriousClassicHidClient.isSupported(device), false);
  assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(device)).length, 1);
  assert.ok(createSupportedClient(device) instanceof GloriousModelIHidClient);
  assert.equal(GloriousModelIHidClient.isSupported(fakeModelI({ productId: 0x1504 }).device), false);
  const keyboardOnly = modelICollections().filter((collection) => collection.usagePage !== 0xff01);
  assert.equal(GloriousModelIHidClient.isSupported(fakeModelI({ collections: keyboardOnly }).device), false);
  assert.deepEqual(SUPPORTED_HID_FILTERS.filter((filter) => filter.vendorId === 0x22d4), [
    { vendorId: 0x22d4, productId: 0x1503, usagePage: 0xff01, usage: 0x02 },
  ]);
});

test("reads the active profile", async () => {
  const { device, sent } = fakeModelI();
  const status = await new GloriousModelIHidClient(device).readStatus();
  assert.equal(head(sent[0]!), "a1 0b 03 00 00 00 00 00");
  assert.equal(head(sent[1]!), "a1 0b 07 00 00 01 00 00");
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.statusNote, undefined, "no device notice when nothing needs saying");
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200]);
  assert.deepEqual(status.dpiStageColors, ["#ffff00", "#0000ff", "#ff0000", "#00ff00"]);
  assert.equal(status.activeDpiStage, 1);
  assert.equal(status.dpi, 800);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.debounceMs, 0);
  assert.equal(status.angleSnapping, undefined);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.activeProfile, 1);
  assert.equal(status.profileCount, 3);
  assert.equal(status.lighting?.mode, "Static");
  assert.equal(status.lighting?.color, "#ff0000");
  assert.equal(status.lighting?.brightness, 100);
});

test("answers that keep the report id, or say busy first, are read the same", async () => {
  for (const options of [{ keepReportId: true }, { busyAnswers: 2 }]) {
    const { device, sent } = fakeModelI(options);
    const status = await new GloriousModelIHidClient(device).readStatus();
    assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200]);
    assert.equal(sent.length, 2, "a busy answer is read again, not requested again");
  }
});

test("polling, debounce and LOD go to the active profile in the combined write", async () => {
  const { device, sent, state } = fakeModelI();
  state.active = 2;
  const client = new GloriousModelIHidClient(device);
  assert.equal(await client.setPollingRate(500), 500);
  assert.equal(await client.setDebounceTime(8), 8);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  const writes = sent.filter((frame) => frame[1] !== 0x0b);
  assert.deepEqual(writes.map((frame) => head(frame, 6)), Array(3).fill("a0 0d 1f 00 00 02"));
  assert.equal(hex(writes[2]!.subarray(16, 20)), "02 08 00 01");
  const status = await client.readStatus();
  assert.equal(status.activeProfile, 2);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.debounceMs, 8);
  assert.equal(status.liftOffDistance, "Medium");
  assert.equal(status.angleSnapping, undefined, "CORE offers no angle snapping on the Model I");
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200], "the stage table is untouched");
  assert.equal(decodeGloriousModelIProfile(state.profiles.get(1)!).pollingHz, 1000, "profile 1 untouched");
  await assert.rejects(client.setPollingRate(8000), /125, 250, 500 or 1000/);
  await assert.rejects(client.setLiftOffDistance("High"), /1 mm/);
});

test("DPI edits rewrite the stage table and keep everything else", async () => {
  const { device, sent, state } = fakeModelI();
  const client = new GloriousModelIHidClient(device);
  const original = state.profiles.get(1)!.slice();
  await client.setDpiStageValue(2, 1750);
  const combined = sent.filter((frame) => frame[0] === 0xa0);
  assert.equal(combined.length, 1);
  assert.equal(combined[0]!.length, 1041);
  let status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [400, 800, 1750, 3200]);
  const changed = gloriousModelIBodyDifferences(original, state.profiles.get(1)!);
  // 1600 -> 1750 changes the low byte of each axis.
  assert.deepEqual(changed, [31, 33]);

  await client.setActiveDpiStage(3);
  await client.setDpi(5000);
  await client.setDpiStageColor(0, "#123456");
  status = await client.readStatus();
  assert.equal(status.activeDpiStage, 3);
  assert.equal(status.dpi, 5000);
  assert.equal(status.dpiStageColors?.[0], "#123456");

  await client.setDpiStageCount(6);
  status = await client.readStatus();
  // Slot 5 and 6 held no valid DPI: they start at double the stage before.
  assert.deepEqual(status.dpiStages, [400, 800, 1750, 5000, 10000, 19000]);
  assert.equal(status.dpiStageColors?.[5], "#34003c", "a returning slot keeps its stored colour");
  await client.setDpiStageCount(2);
  status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [400, 800]);
  assert.equal(status.activeDpiStage, 1);

  await assert.rejects(client.setDpi(125), /steps of 50/);
  await assert.rejects(client.setDpiStageValue(5, 800), /between 1 and 2/);
});

test("DPI writes wait for an active stage when the mouse reports none", async () => {
  const { device, state } = fakeModelI();
  state.profiles.get(1)![22] = 0;
  const client = new GloriousModelIHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.activeDpiStage, undefined);
  await assert.rejects(client.setDpi(1000), /select a stage first/);
  await assert.rejects(client.setPollingRate(500), /select a stage first/);
  await client.setActiveDpiStage(0);
  assert.equal(await client.setDpi(1000), 1000);
});

test("lighting keeps the stored slots and timers", async () => {
  const { device, state } = fakeModelI();
  const client = new GloriousModelIHidClient(device);
  const before = state.profiles.get(1)!.slice();
  const applied = await client.setLighting({ ...(await client.readStatus()).lighting!, mode: "Breathing single", color: "#00ff80", speed: 30 });
  assert.deepEqual(applied, (await client.readStatus()).lighting);
  const after = state.profiles.get(1)!;
  assert.equal(after[147], 4);
  assert.equal(hex(after.subarray(148, 151)), "00 ff 80");
  assert.equal(after[187], 100);
  assert.equal(after[189], 30);
  assert.equal(after[190], 255);
  assert.ok(gloriousModelIBodyDifferences(before, after).every((index) => index >= 147 && index < 192));
  await client.setLighting({ ...(await client.readStatus()).lighting!, mode: "Off" });
  assert.equal((await client.readStatus()).lighting?.mode, "Off");
  // The vendor clamps Glorious's colour count to 1-7; the mouse stores 0 anyway.
  await client.setLighting({ ...(await client.readStatus()).lighting!, mode: "Cycling" });
  assert.equal((await client.readStatus()).lighting?.mode, "Cycling");
  assert.equal(state.profiles.get(1)![191], 0);
  await assert.rejects(client.setLighting({ ...(await client.readStatus()).lighting!, mode: "Spectrum" }), /no "Spectrum"/);
});

test("profile switches are confirmed", async () => {
  const { device, state } = fakeModelI();
  const client = new GloriousModelIHidClient(device);
  assert.equal(await client.setProfile(3), 3);
  assert.equal(state.active, 3);
  assert.equal((await client.readStatus()).activeProfile, 3);
  await assert.rejects(new GloriousModelIHidClient(fakeModelI({ ignoreWrites: true }).device).setProfile(2), /still on another profile/);
});

test("a read answered with a previous command's answer is asked again", async () => {
  const { device, sent } = fakeModelI({ staleReadsAfterWrite: 1 });
  const client = new GloriousModelIHidClient(device);
  assert.equal(await client.setLiftOffDistance("Medium"), "Medium");
  assert.equal(await client.setPollingRate(250), 250);
  const status = await client.readStatus();
  assert.equal(status.liftOffDistance, "Medium");
  assert.equal(status.pollingRateHz, 250);
  assert.equal(sent.filter((frame) => frame[0] === 0xa0).length, 2, "writes are never repeated");
});

test("a write followed by empty profile answers is sent again, as on hardware", async () => {
  const once = fakeModelI({ blankAfterWrites: 1 });
  const client = new GloriousModelIHidClient(once.device);
  assert.equal(await client.setPollingRate(500), 500);
  assert.equal(once.sent.filter((frame) => frame[0] === 0xa0).length, 2);
  assert.equal((await client.readStatus()).pollingRateHz, 500);

  const lighting = fakeModelI({ blankAfterWrites: 1 });
  const lightingClient = new GloriousModelIHidClient(lighting.device);
  await lightingClient.setLighting({ ...(await lightingClient.readStatus()).lighting!, mode: "Static", color: "#2040ff" });
  assert.equal(lighting.sent.filter((frame) => frame[1] === 0x0c).length, 2);
  assert.equal((await lightingClient.readStatus()).lighting?.color, "#2040ff");

  const stuck = fakeModelI({ blankAfterWrites: 3 });
  await assert.rejects(new GloriousModelIHidClient(stuck.device).setDebounceTime(4), /stopped reporting its settings/);
  assert.equal(stuck.sent.filter((frame) => frame[0] === 0xa0).length, 3);
  const status = await new GloriousModelIHidClient(stuck.device).readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.match(status.ui?.statusNote ?? "", /empty settings block/);
});

test("a refused write that changed nothing is sent again", async () => {
  const once = fakeModelI({ refuseWrites: 1 });
  const client = new GloriousModelIHidClient(once.device);
  await client.setLighting({ ...(await client.readStatus()).lighting!, mode: "Wave" });
  assert.equal(once.sent.filter((frame) => frame[1] === 0x0c).length, 2);
  assert.equal((await client.readStatus()).lighting?.mode, "Wave");

  const always = fakeModelI({ refuseWrites: 3 });
  await assert.rejects(new GloriousModelIHidClient(always.device).setPollingRate(250), /refused the change \(status 0x7\)/);
  assert.equal(always.sent.filter((frame) => frame[0] === 0xa0).length, 3, "at most three sends");

  const profile = fakeModelI({ refuseWrites: 1 });
  assert.equal(await new GloriousModelIHidClient(profile.device).setProfile(2), 2);
  assert.equal(profile.state.active, 2);
  await assert.rejects(new GloriousModelIHidClient(fakeModelI({ refuseWrites: 2 }).device).setProfile(2), /refused the profile change/);
});

test("a write the mouse did not keep, or that changed something else, fails", async () => {
  const ignored = new GloriousModelIHidClient(fakeModelI({ ignoreWrites: true }).device);
  await assert.rejects(ignored.setPollingRate(250), /did not store it/);
  await assert.rejects(ignored.setDpiStageValue(0, 450), /did not store it/);
  const stray = new GloriousModelIHidClient(fakeModelI({ strayByte: 100 }).device);
  await assert.rejects(stray.setDebounceTime(4), /not asked to \(bytes 100\)/);
  await assert.rejects(stray.setLighting({ ...(await stray.readStatus()).lighting!, mode: "Wave" }), /not asked to/);
});

test("an unknown stored layout disables settings instead of guessing", async () => {
  const { device, state, sent } = fakeModelI();
  state.profiles.get(1)![17] = 0x03;
  const client = new GloriousModelIHidClient(device);
  const status = await client.readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.match(status.ui?.statusNote ?? "", /could not be read/);
  await assert.rejects(client.setDebounceTime(4), /not in a layout/);
  assert.ok(sent.every((frame) => frame[1] === 0x0b), "nothing but reads was sent");
});
