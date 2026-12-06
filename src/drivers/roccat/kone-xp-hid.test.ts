import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { RoccatHidClient } from "./hid.ts";
import { RoccatKoneXpHidClient } from "./kone-xp-hid.ts";
import {
  ROCCAT_CONFIG_USAGE,
  ROCCAT_CONFIG_USAGE_PAGE,
  ROCCAT_KONE_PRO_AIR_WIRELESS_PID,
  ROCCAT_KONE_XP_PID,
  ROCCAT_KONE_XP_USAGE,
  ROCCAT_KONE_XP_USAGE_PAGE,
  ROCCAT_VENDOR_ID,
} from "../../roccat/index.ts";

const capture = JSON.parse(readFileSync(
  new URL("../../../captures/roccat-kone-xp/kone-xp-fw109-2026-12-05.json", import.meta.url), "utf8",
)) as { featureReports: { "05": string; "09": string; "06": Record<string, string>; "07": Record<string, string> } };

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));

function collection(usagePage: number, usage: number, featureIds: number[] = [], children: HIDCollectionInfo[] = []): HIDCollectionInfo {
  return {
    usagePage,
    usage,
    type: 1,
    children,
    featureReports: featureIds.map((reportId) => ({ reportId, items: [] })),
    inputReports: [],
    outputReports: [],
  } as unknown as HIDCollectionInfo;
}

/** The four interfaces as one merged device (OpenMouse Desktop) */
function mergedCollections(): HIDCollectionInfo[] {
  return [
    collection(0x01, 0x02),
    collection(ROCCAT_CONFIG_USAGE_PAGE, ROCCAT_CONFIG_USAGE),
    collection(0x01, 0x06),
    collection(0x0c, 0x01),
    collection(ROCCAT_KONE_XP_USAGE_PAGE, ROCCAT_KONE_XP_USAGE, [0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13]),
  ];
}

interface FakeOptions {
  /** Return feature reads without the report-id byte (OpenMouse Desktop). */
  stripId?: boolean;
  /**
   * Return every feature read the way Chrome on Linux does: 1043 bytes with
   * the report first, byte 1 of length-carrying reports set to 0x13 (low byte
   * of 1043), and stale bytes after it.
   */
  oversized?: boolean;
  /** Ack statuses GET 04 answers in turn after a select; ok once exhausted. */
  acks?: number[];
  /** Answer every ack poll with this status. */
  ackAlways?: number;
  /** Flip one DPI byte of the settings block (breaks the checksum). */
  corrupt?: boolean;
  activeProfile?: number;
  /** Rewrite profile 1's stage mask and active stage (checksum fixed) before the test. */
  p1Stages?: { mask: number; active: number };
  /** Called with the block a SET 06 stores (id at 0), to simulate a mouse that keeps something else. */
  mangleWrite?: (stored: Uint8Array, writeIndex: number) => void;
  /** Called with the block a SET 07 stores (id at 0). */
  mangleButtonsWrite?: (stored: Uint8Array, writeIndex: number) => void;
}

function fixChecksum(block: Uint8Array): void {
  let sum = 0;
  for (let index = 0; index < block.length - 2; index += 1) sum += block[index]!;
  block[block.length - 2] = sum & 0xff;
  block[block.length - 1] = (sum >> 8) & 0xff;
}

function fakeDevice(options: FakeOptions = {}) {
  const sent: { reportId: number; data: number[] }[] = [];
  const received: number[] = [];
  const settings = Object.fromEntries(Object.entries(capture.featureReports["06"]).map(([key, hex]) => [key, bytes(hex)]));
  const buttons = Object.fromEntries(Object.entries(capture.featureReports["07"]).map(([key, hex]) => [key, bytes(hex)]));
  const active = bytes(capture.featureReports["05"]);
  if (options.activeProfile !== undefined) active[2] = options.activeProfile;
  if (options.p1Stages) {
    settings.p1![0x05] = options.p1Stages.mask;
    settings.p1![0x06] = options.p1Stages.active;
    fixChecksum(settings.p1!);
  }
  let writes = 0;
  let buttonWrites = 0;
  const acks = [...(options.acks ?? [])];
  let selected = { profile: -1, request: -1 };
  const device = {
    vendorId: ROCCAT_VENDOR_ID,
    productId: ROCCAT_KONE_XP_PID,
    productName: "ROCCAT Kone XP",
    opened: false,
    collections: mergedCollections(),
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendReport() { throw new Error("the Kone XP client must not send output reports"); },
    async sendFeatureReport(reportId: number, data: BufferSource) {
      assert.ok(this.opened, "sent before open");
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data as ArrayBuffer);
      sent.push({ reportId, data: [...view] });
      if (reportId === 0x04) selected = { profile: view[0]!, request: view[1]! };
      else if (reportId === 0x06) {
        assert.equal(view.length, 173, "SET 06 payload must be the descriptor size without the id");
        const stored = Uint8Array.of(0x06, ...view);
        options.mangleWrite?.(stored, writes);
        writes += 1;
        settings[`p${view[1]}`] = stored;
      } else if (reportId === 0x07) {
        assert.equal(view.length, 124, "SET 07 payload must be the descriptor size without the id");
        const stored = Uint8Array.of(0x07, ...view);
        options.mangleButtonsWrite?.(stored, buttonWrites);
        buttonWrites += 1;
        buttons[`p${view[1]}`] = stored;
      } else throw new Error(`the Kone XP client must not SET 0x${reportId.toString(16)}`);
    },
    async receiveFeatureReport(reportId: number) {
      assert.ok(this.opened, "read before open");
      received.push(reportId);
      let full: Uint8Array;
      if (reportId === 0x04) {
        const status = options.ackAlways ?? acks.shift() ?? 0x01;
        full = Uint8Array.of(0x04, status, 0x00, 0x00);
      } else if (reportId === 0x05) {
        full = active.slice();
      } else if (reportId === 0x09) {
        full = bytes(capture.featureReports["09"]);
      } else if (reportId === 0x06) {
        assert.equal(selected.request, 0x80, "0x06 read without a settings select");
        full = settings[`p${selected.profile}`]!.slice();
        if (options.corrupt) full[0x07] = full[0x07]! ^ 0x01;
      } else if (reportId === 0x07) {
        assert.equal(selected.request, 0x90, "0x07 read without a buttons select");
        full = buttons[`p${selected.profile}`]!.slice();
      } else {
        throw new Error(`unexpected GET 0x${reportId.toString(16)}`);
      }
      let out: Uint8Array = options.stripId ? full.slice(1) : full;
      if (options.oversized) {
        out = new Uint8Array(1043).fill(0xa5);
        out.set(full);
        if (reportId !== 0x04) out[1] = 0x13;
      }
      return new DataView(out.buffer, out.byteOffset, out.byteLength);
    },
    addEventListener() {},
    removeEventListener() {},
  };
  return { device: device as unknown as HIDDevice & { opened: boolean }, sent, received, settings, buttons };
}

test("isSupported claims the XP's 0xFF01 collection, merged or alone, and nothing else", () => {
  const { device } = fakeDevice();
  assert.equal(RoccatKoneXpHidClient.isSupported(device), true);
  const single = { ...device, collections: [collection(0x01, 0x00, [], [mergedCollections()[4]!])] } as unknown as HIDDevice;
  assert.equal(RoccatKoneXpHidClient.isSupported(single), true, "nested collection");
  const vendorOnly = { ...device, collections: [collection(ROCCAT_CONFIG_USAGE_PAGE, ROCCAT_CONFIG_USAGE)] } as unknown as HIDDevice;
  assert.equal(RoccatKoneXpHidClient.isSupported(vendorOnly), false, "the 0xFF00 interface alone");
  const noSettings = { ...device, collections: [collection(ROCCAT_KONE_XP_USAGE_PAGE, ROCCAT_KONE_XP_USAGE, [0x04, 0x05])] } as unknown as HIDDevice;
  assert.equal(RoccatKoneXpHidClient.isSupported(noSettings), false, "no report 6");
  const air = { ...device, productId: ROCCAT_KONE_PRO_AIR_WIRELESS_PID } as unknown as HIDDevice;
  assert.equal(RoccatKoneXpHidClient.isSupported(air), false, "Kone Pro Air pid");
  assert.equal(RoccatHidClient.isSupported(device), false, "the Air client must not claim the XP");
});

test("readStatus opens lazily and reads the active profile's settings and buttons", async () => {
  const { device, sent, received } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  const status = await client.readStatus();
  assert.equal(device.opened, true);
  assert.deepEqual(sent, [{ reportId: 0x04, data: [0x01, 0x80, 0x00] }, { reportId: 0x04, data: [0x01, 0x90, 0x00] }]);
  assert.deepEqual(received, [0x09, 0x05, 0x04, 0x06, 0x04, 0x07]);
  assert.equal(status.brand, "ROCCAT");
  assert.equal(status.name, "ROCCAT Kone XP");
  assert.deepEqual(status.firmware, ["1.09"]);
  assert.equal(status.activeProfile, 2);
  assert.equal(status.dpi, 1800);
  assert.deepEqual(status.dpiStages, [1800]);
  assert.equal(status.activeDpiStage, 0);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.supportsSeparateDpiAxes, false);
  assert.equal(status.dpiStagesY, undefined);
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.valuesVerified, true);
  assert.equal(status.ui?.pollingReadOnly, undefined);
  assert.equal(status.ui?.hideSingleDpi, true);
  assert.deepEqual(status.ui?.dpiStageEditor, { maxStages: 5, countEditable: true, minDpi: 50, maxDpi: 19000, stepDpi: 50 });
  assert.deepEqual(status.supportedLiftOffDistances, []);
  assert.equal(status.connectionDetail, "Wired USB · onboard profile 2 of 5");
  assert.equal(status.buttonMappings?.["Behind Wheel"], "Profile Cycle");
  assert.equal(status.buttonMappings?.["Front Side"], "DPI Cycle");
  assert.equal(status.buttonMappings?.["Rear Side"], "Disabled");
  assert.ok(status.buttonOptions?.includes("Disabled"));
  assert.ok(status.buttonOptions?.includes("Profile Cycle"));
  assert.ok(status.buttonOptions?.includes("DPI Cycle"));
  assert.ok(status.buttonOptions?.includes("Left click"));
  assert.ok((status.buttonOptions?.length ?? 0) > 0);
});

test("a host that strips the report id yields the same status", async () => {
  const withId = await new RoccatKoneXpHidClient(fakeDevice().device).readStatus();
  const stripped = fakeDevice({ stripId: true });
  const status = await new RoccatKoneXpHidClient(stripped.device).readStatus();
  assert.deepEqual(status, withId);
  assert.deepEqual(stripped.sent, [{ reportId: 0x04, data: [0x01, 0x80, 0x00] }, { reportId: 0x04, data: [0x01, 0x90, 0x00] }]);
});

test("Chrome's oversized feature reads yield the same status", async () => {
  const withId = await new RoccatKoneXpHidClient(fakeDevice().device).readStatus();
  const chrome = fakeDevice({ oversized: true });
  const status = await new RoccatKoneXpHidClient(chrome.device).readStatus();
  assert.deepEqual(status, withId);
  assert.deepEqual(chrome.sent, [{ reportId: 0x04, data: [0x01, 0x80, 0x00] }, { reportId: 0x04, data: [0x01, 0x90, 0x00] }]);
  assert.deepEqual(status.firmware, ["1.09"]);
  assert.equal(status.dpi, 1800);
});

test("an oversized busy ack is polled again", async () => {
  const { device, received } = fakeDevice({ oversized: true, acks: [0x03, 0x01] });
  const status = await new RoccatKoneXpHidClient(device).readStatus();
  assert.equal(received.filter((id) => id === 0x04).length, 3);
  assert.ok(received.includes(0x06) && received.includes(0x07));
  assert.equal(status.ui?.valuesVerified, true);
});

test("the active stage indexes the enabled stages only", async () => {
  const status = await new RoccatKoneXpHidClient(fakeDevice({ activeProfile: 2 }).device).readStatus();
  assert.equal(status.activeProfile, 3);
  assert.deepEqual(status.dpiStages, [400, 800, 1200, 1600, 3200]);
  assert.equal(status.activeDpiStage, 1);
  assert.equal(status.dpi, 800);
});

test("a busy ack is polled again until the mouse answers ok", async () => {
  const { device, sent, received } = fakeDevice({ acks: [0x03, 0x03, 0x01] });
  const status = await new RoccatKoneXpHidClient(device).readStatus();
  assert.equal(received.filter((id) => id === 0x04).length, 4);
  assert.equal(sent.length, 2);
  assert.equal(status.dpi, 1800);
  assert.equal(status.ui?.valuesVerified, true);
});

test("an error ack leaves identity only, with no DPI or polling claimed", async () => {
  const { device, received } = fakeDevice({ acks: [0x02] });
  const status = await new RoccatKoneXpHidClient(device).readStatus();
  assert.ok(!received.includes(0x06), "no settings read after an error ack");
  assert.ok(!received.includes(0x07), "no buttons read after a failed settings select");
  assert.equal(status.name, "ROCCAT Kone XP");
  assert.deepEqual(status.firmware, ["1.09"]);
  assert.equal(status.dpi, 0);
  assert.equal(status.pollingRateHz, 0);
  assert.equal(status.dpiStages, undefined);
  assert.equal(status.ui?.valuesVerified, false);
  assert.equal(status.ui?.settingsReady, false, "no cards without a validated read");
  assert.match(status.ui?.statusNote ?? "", /rejected the select/);
});

test("an ack that never turns ok is bounded and is not treated as success", async () => {
  const { device, received } = fakeDevice({ ackAlways: 0x00 });
  const status = await new RoccatKoneXpHidClient(device).readStatus();
  assert.equal(received.filter((id) => id === 0x04).length, 20);
  assert.ok(!received.includes(0x06));
  assert.equal(status.ui?.valuesVerified, false);
  assert.match(status.ui?.statusNote ?? "", /no acknowledgement/);
});

test("a settings block with a bad checksum is not reported as a reading", async () => {
  const status = await new RoccatKoneXpHidClient(fakeDevice({ corrupt: true }).device).readStatus();
  assert.equal(status.dpi, 0);
  assert.equal(status.dpiStages, undefined);
  assert.equal(status.ui?.valuesVerified, false);
  assert.equal(status.ui?.settingsReady, false);
  assert.match(status.ui?.statusNote ?? "", /checksum/);
});

test("close resets the device and the next read opens it again", async () => {
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  await client.readStatus();
  await client.close();
  assert.equal(device.opened, false);
  const status = await client.readStatus();
  assert.equal(device.opened, true);
  assert.equal(status.dpi, 1800);
  assert.equal(sent.length, 4);
});

test("work queued before close is rejected and does not reopen the device", async () => {
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  const read = client.readStatus();
  const write = client.setPollingRate(500);
  await client.close();
  const [, writeResult] = await Promise.allSettled([read, write]);
  assert.equal(writeResult.status, "rejected");
  assert.match(String((writeResult as PromiseRejectedResult).reason), /closed before the request finished/);
  assert.equal(device.opened, false);
  assert.equal(sent.length, 0);
});

test("close during an open still in flight leaves the device closed", async () => {
  const { device } = fakeDevice();
  let finishOpen = (): void => undefined;
  device.open = function () {
    return new Promise<void>((resolve) => {
      finishOpen = () => { this.opened = true; resolve(); };
    });
  };
  const client = new RoccatKoneXpHidClient(device);
  const read = client.readStatus();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  const closing = client.close();
  finishOpen();
  await closing;
  await Promise.allSettled([read]);
  assert.equal(device.opened, false);
  assert.equal(client.cachedSettings(), null);
});

test("concurrent reads are serialized and only ever send selects", async () => {
  const { device, sent, received } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  await Promise.all([client.readStatus(), client.readStatus()]);
  assert.deepEqual(received, [0x09, 0x05, 0x04, 0x06, 0x04, 0x07, 0x09, 0x05, 0x04, 0x06, 0x04, 0x07]);
  assert.ok(sent.every((frame) => frame.reportId === 0x04));
});

test("the client exposes the DPI-stage, polling and button setters and nothing else a host would treat as a setter", () => {
  const names = Object.getOwnPropertyNames(RoccatKoneXpHidClient.prototype);
  assert.deepEqual(
    names.filter((name) => /^(set|reset|factoryReset|readLayer)/.test(name)).sort(),
    ["setActiveDpiStage", "setButtonMapping", "setDpiStageCount", "setDpiStageValue", "setPollingRate"],
  );
});

/** Profile 1 as captured: X 1800/1500/1200/1600/3200, mask 0x01, active stage 0. */
const P1 = (): Uint8Array => bytes(capture.featureReports["06"].p1!);
const sets06 = (sent: { reportId: number; data: number[] }[]) => sent.filter((frame) => frame.reportId === 0x06);

test("a stage value write sends the patched block: X and Y words, checksum, every other byte kept", async () => {
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  assert.equal(await client.setDpiStageValue(0, 1850), 1850);
  const original = P1();
  const expected = original.slice();
  expected.set([0x25, 0x00], 0x07);
  // Y follows X only for the stage that changed; the stale Y of stage 2 (800) is kept.
  expected.set([0x25, 0x00], 0x11);
  fixChecksum(expected);
  const writes = sets06(sent);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0]!.data, [...expected.subarray(1)]);
  const changed = [...expected].flatMap((value, index) => (value !== original[index] ? [index] : []));
  assert.ok(changed.every((index) => [0x07, 0x08, 0x11, 0x12, 0xac, 0xad].includes(index)), `changed ${changed}`);
  assert.deepEqual(sent.map((frame) => frame.reportId), [0x04, 0x06, 0x04], "fresh select+read, write, select+read back");
  assert.equal(client.cachedSettings()?.dpiX[0], 1850);
  assert.equal((await client.readStatus()).dpi, 1850);
});

test("the write path is the same over Chrome's oversized reads and Desktop's stripped ids", async () => {
  for (const options of [{ oversized: true }, { stripId: true }]) {
    const { device, sent } = fakeDevice(options);
    assert.equal(await new RoccatKoneXpHidClient(device).setDpiStageValue(0, 400), 400);
    assert.equal(sets06(sent).length, 1);
    assert.equal(sets06(sent)[0]!.data.length, 173);
  }
});

test("invalid arguments are rejected before anything is written", async () => {
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  await assert.rejects(client.setDpiStageValue(0, 1825), RangeError);
  await assert.rejects(client.setDpiStageValue(0, 19050), RangeError);
  await assert.rejects(client.setDpiStageValue(0, 0), RangeError);
  assert.equal(sent.length, 0, "value checks need no device round-trip");
  await assert.rejects(client.setDpiStageValue(1, 1500), /not enabled/);
  await assert.rejects(client.setActiveDpiStage(1), /not enabled/);
  await assert.rejects(client.setDpiStageCount(0), RangeError);
  await assert.rejects(client.setDpiStageCount(6), RangeError);
  assert.equal(sets06(sent).length, 0);
});

test("an unchanged value sends no write", async () => {
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  assert.equal(await client.setDpiStageValue(0, 1800), 1800);
  assert.equal(await client.setActiveDpiStage(0), 0);
  assert.equal(await client.setDpiStageCount(1), 1);
  assert.equal(sets06(sent).length, 0);
});

test("a busy ack after the write is polled again; an error ack fails and leaves the cache alone", async () => {
  const busy = fakeDevice({ acks: [0x01, 0x03, 0x03, 0x01] });
  assert.equal(await new RoccatKoneXpHidClient(busy.device).setDpiStageValue(0, 1900), 1900);
  assert.equal(sets06(busy.sent).length, 1);

  // readStatus selects twice (0x06, 0x07), the write selects once, then the SET 06 ack fails.
  const failing = fakeDevice({ acks: [0x01, 0x01, 0x01, 0x02] });
  const client = new RoccatKoneXpHidClient(failing.device);
  await client.readStatus();
  await assert.rejects(client.setDpiStageValue(0, 1900), /rejected the settings write/);
  assert.equal(client.cachedSettings()?.dpiX[0], 1800);
});

test("a read-back that differs from the written block is an error, restores the old block and keeps the cache", async () => {
  const { device, sent, settings } = fakeDevice({
    mangleWrite: (stored, index) => {
      if (index !== 0) return;
      stored[0x07] = 0x26;
      fixChecksum(stored);
    },
  });
  const client = new RoccatKoneXpHidClient(device);
  await client.readStatus();
  await assert.rejects(client.setDpiStageValue(0, 1850), /does not match.*written back and read back unchanged/);
  const writes = sets06(sent);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1]!.data, [...P1().subarray(1)], "the second SET 06 is the block read before the write");
  assert.deepEqual([...settings.p1!], [...P1()]);
  assert.equal(client.cachedSettings()?.dpiX[0], 1800);
});

test("the stage count grows at the end of the list, keeping stored values, and shrinks back", async () => {
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  assert.equal(await client.setDpiStageCount(3), 3);
  let status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1800, 1500, 1200]);
  assert.equal(status.activeDpiStage, 0);
  assert.equal(sets06(sent)[0]!.data[0x05 - 1], 0x07);

  assert.equal(await client.setActiveDpiStage(2), 2);
  status = await client.readStatus();
  assert.equal(status.dpi, 1200);
  assert.equal(status.activeDpiStage, 2);

  assert.equal(await client.setDpiStageCount(2), 2);
  status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1800, 1500]);
  assert.equal(status.activeDpiStage, 1, "a cut active stage moves to the last kept one");
});

test("a mask with no free slot after the last enabled one cannot grow", async () => {
  const { device, sent } = fakeDevice({ p1Stages: { mask: 0x10, active: 4 } });
  const client = new RoccatKoneXpHidClient(device);
  assert.deepEqual((await client.readStatus()).dpiStages, [3200]);
  await assert.rejects(client.setDpiStageCount(2), /free slots/);
  assert.equal(sets06(sent).length, 0);
});

test("a validated read makes the stage count and the polling rate editable", async () => {
  const status = await new RoccatKoneXpHidClient(fakeDevice().device).readStatus();
  assert.equal(status.ui?.dpiStageEditor?.countEditable, true);
  assert.equal(status.ui?.pollingReadOnly, undefined);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  const failed = await new RoccatKoneXpHidClient(fakeDevice({ corrupt: true }).device).readStatus();
  assert.equal(failed.ui?.dpiStageEditor?.countEditable, false);
});

test("the DPI options cover the stage grid, so OpenMouse does not drop stage edits", () => {
  const options = new RoccatKoneXpHidClient(fakeDevice().device).getDpiOptions();
  assert.equal(options.length, 380);
  assert.equal(options[0], 50);
  assert.equal(options.at(-1), 19000);
  for (const dpi of [400, 800, 1200, 1800]) assert.ok(options.includes(dpi));
});

test("the 5 Dec browser edit (3 stages: 1800/1200/800) ends in the intended block", async () => {
  const { device, settings } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  // OpenMouse's stage editor sends the count first, then each changed position.
  await client.setDpiStageCount(3);
  await client.setDpiStageValue(1, 1200);
  await client.setDpiStageValue(2, 800);
  const block = settings.p1!;
  const word = (offset: number) => (block[offset]! | (block[offset + 1]! << 8)) * 50;
  assert.equal(block[0x05], 0x07);
  assert.equal(block[0x06], 0x00);
  assert.deepEqual([0, 1, 2, 3, 4].map((stage) => word(0x07 + stage * 2)), [1800, 1200, 800, 1600, 3200]);
  // Y follows X on the two edited stages; stage 1 keeps its stored Y.
  assert.deepEqual([0, 1, 2, 3, 4].map((stage) => word(0x11 + stage * 2)), [400, 1200, 800, 1600, 3200]);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1800, 1200, 800]);
});

const P1_BUTTONS = (): Uint8Array => bytes(capture.featureReports["07"].p1!);
const P0_BUTTONS = (): Uint8Array => bytes(capture.featureReports["07"].p0!);
const sets07 = (sent: { reportId: number; data: number[] }[]) => sent.filter((frame) => frame.reportId === 0x07);

/** Offline patches computed from the 5 Dec capture (see captures/roccat-kone-xp/button-map-notes.md). */
const P0_DISABLE_WHEEL_HEX = "077d0000000101000002010000030100000701000008010000090100000a010000010200010207000005010000060100150006000a00060000010a000000000000010100000201000004030000020300000303000007030000080300220006002300060020000600210006001e0006001f000600000000000000001602";
const P1_DISABLE_WHEEL_HEX = "077d0100000101000002010000030100000701000008010000090100000a010000010200000000000005010000060100150006000a00060000010a000000000000010100000201000004030000020300000303000007030000080300220006002300060020000600210006001e0006001f000600000000000000000d02";

test("setButtonMapping on Behind Wheel writes the offline p1 patch, including the Easy-Shift half", async () => {
  const { device, sent, buttons } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  await client.setButtonMapping("Behind Wheel", "Disabled");
  const writes = sets07(sent);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0]!.data, [...bytes(P1_DISABLE_WHEEL_HEX).subarray(1)]);
  assert.deepEqual([...buttons.p1!], [...bytes(P1_DISABLE_WHEEL_HEX)]);
  assert.deepEqual(sent.map((frame) => frame.reportId), [0x04, 0x07, 0x04], "fresh select+read, write, select+read back");
  const status = await client.readStatus();
  assert.equal(status.buttonMappings?.["Behind Wheel"], "Disabled");
  assert.equal(status.buttonMappings?.["Front Side"], "DPI Cycle");
  assert.deepEqual(status.fixedButtons, ["Left"]);
});

test("disabling Behind Wheel on profile 1 (0-based 0) matches the offline p0 hex", async () => {
  const { device, sent } = fakeDevice({ activeProfile: 0 });
  await new RoccatKoneXpHidClient(device).setButtonMapping("Behind Wheel", "Disabled");
  assert.deepEqual(sets07(sent)[0]!.data, [...bytes(P0_DISABLE_WHEEL_HEX).subarray(1)]);
});

test("a button write keeps unknown entries and only changes the named slot", async () => {
  const { device, sent } = fakeDevice({ activeProfile: 0 });
  await new RoccatKoneXpHidClient(device).setButtonMapping("Front Side", "Disabled");
  const written = Uint8Array.of(0x07, ...sets07(sent)[0]!.data);
  const original = P0_BUTTONS();
  const changed: number[] = [];
  for (let index = 0; index < written.length; index += 1) {
    if (written[index] !== original[index]) changed.push(index);
  }
  // index 7 starts at offset 3+4*7 = 31; DPI Cycle 00 00 01 02 -> 00 00 00 00 changes bytes 33 and 34; last two bytes are the checksum
  assert.ok(changed.includes(33) && changed.includes(34));
  assert.ok(changed.every((index) => (index >= 31 && index < 35) || index >= 123), `changed ${changed}`);
  assert.deepEqual([...written.subarray(3 + 4 * 8, 3 + 4 * 9)], [...original.subarray(3 + 4 * 8, 3 + 4 * 9)], "macro on rear side kept");
  assert.deepEqual([...written.subarray(3 + 4 * 14, 3 + 4 * 15)], [...original.subarray(3 + 4 * 14, 3 + 4 * 15)], "behind-wheel entry kept");
});

test("an unchanged button assignment sends no write", async () => {
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  await client.setButtonMapping("Front Side", "DPI Cycle");
  assert.equal(sets07(sent).length, 0);
  assert.ok(sent.every((frame) => frame.reportId === 0x04));
});

test("unknown button names and actions are rejected before anything is written", async () => {
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  await assert.rejects(client.setButtonMapping("Side", "Disabled"), /no "Side" button/);
  await assert.rejects(client.setButtonMapping("Behind Wheel", "Turbo"), /unknown button action/);
  await assert.rejects(client.setButtonMapping("Left", "Disabled"), /Left button stays/);
  assert.equal(sent.length, 0);
});

test("a button-map read-back that differs is an error, restores the old block and keeps the cache", async () => {
  const { device, sent } = fakeDevice({
    mangleButtonsWrite: (stored, index) => {
      if (index !== 0) return;
      stored[3 + 4 * 14] = 0x01;
      fixChecksum(stored);
    },
  });
  const client = new RoccatKoneXpHidClient(device);
  await assert.rejects(client.setButtonMapping("Behind Wheel", "Disabled"), /does not match.*written back/);
  const writes = sets07(sent);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1]!.data, [...P1_BUTTONS().subarray(1)], "the second SET 07 is the block read before the write");
  assert.equal(client.cachedButtonMappings()?.["Behind Wheel"], undefined);
});

test("a button write is the same over Chrome's oversized reads and Desktop's stripped ids", async () => {
  for (const options of [{ oversized: true }, { stripId: true }]) {
    const { device, sent } = fakeDevice(options);
    await new RoccatKoneXpHidClient(device).setButtonMapping("Behind Wheel", "Disabled");
    assert.deepEqual(sets07(sent)[0]!.data, [...bytes(P1_DISABLE_WHEEL_HEX).subarray(1)]);
  }
});

test("DPI setters still never send 0x07, and the button setter never sends 0x08 or 0x09", async () => {
  const dpi = fakeDevice();
  const client = new RoccatKoneXpHidClient(dpi.device);
  await client.setDpiStageValue(0, 1850);
  assert.ok(!dpi.sent.some((frame) => frame.reportId === 0x07 || frame.reportId === 0x08 || frame.reportId === 0x09));
  const buttons = fakeDevice();
  await new RoccatKoneXpHidClient(buttons.device).setButtonMapping("Behind Wheel", "Disabled");
  assert.ok(!buttons.sent.some((frame) => [0x05, 0x06, 0x08, 0x09, 0x0a, 0x10, 0x12, 0x13].includes(frame.reportId)));
  assert.ok(buttons.sent.every((frame) => frame.reportId === 0x04 || frame.reportId === 0x07));
});

test("setPollingRate changes only byte 0x1d and the checksum, and reads the rate back", async () => {
  const { device, sent, settings } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  assert.equal(await client.setPollingRate(500), 500);
  const writes = sets06(sent);
  assert.equal(writes.length, 1);
  const written = Uint8Array.of(0x06, ...writes[0]!.data);
  const original = P1();
  const changed = [...written.keys()].filter((index) => written[index] !== original[index]);
  assert.equal(written[0x1d], 2);
  assert.ok(changed.includes(0x1d));
  assert.ok(changed.every((index) => index === 0x1d || index >= 0xac), `changed ${changed}`);
  assert.deepEqual([...settings.p1!], [...written]);
  assert.equal((await client.readStatus()).pollingRateHz, 500);
  assert.equal(await client.setPollingRate(125), 125);
  assert.equal(settings.p1![0x1d], 0);
});

test("setPollingRate maps every measured rate to its code and refuses others before any I/O", async () => {
  for (const [hz, code] of [[125, 0], [250, 1], [500, 2], [1000, 3]] as const) {
    const { device, settings } = fakeDevice();
    await new RoccatKoneXpHidClient(device).setPollingRate(hz);
    assert.equal(settings.p1![0x1d], code, `${hz} Hz`);
  }
  const { device, sent } = fakeDevice();
  const client = new RoccatKoneXpHidClient(device);
  for (const hz of [0, 2000, 333, Number.NaN]) {
    await assert.rejects(client.setPollingRate(hz), /is not one of 125, 250, 500, 1000 Hz/);
  }
  assert.equal(sent.length, 0);
});

test("an unchanged polling rate sends no write", async () => {
  const { device, sent } = fakeDevice();
  assert.equal(await new RoccatKoneXpHidClient(device).setPollingRate(1000), 1000);
  assert.equal(sets06(sent).length, 0);
});

test("a polling read-back that differs restores the old block and keeps the cache", async () => {
  const { device, sent, settings } = fakeDevice({
    mangleWrite: (stored, index) => {
      if (index !== 0) return;
      stored[0x1d] = 0x01;
      fixChecksum(stored);
    },
  });
  const client = new RoccatKoneXpHidClient(device);
  await client.readStatus();
  await assert.rejects(client.setPollingRate(500), /bytes 0x1d, 0xac differ.*written back/);
  const writes = sets06(sent);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1]!.data, [...P1().subarray(1)]);
  assert.deepEqual([...settings.p1!], [...P1()]);
  assert.equal(client.cachedSettings()?.pollingRateHz, 1000);
});

test("setPollingRate only ever sends 0x04 and 0x06", async () => {
  const { device, sent } = fakeDevice({ oversized: true });
  await new RoccatKoneXpHidClient(device).setPollingRate(250);
  assert.ok(sent.every((frame) => frame.reportId === 0x04 || frame.reportId === 0x06));
});
