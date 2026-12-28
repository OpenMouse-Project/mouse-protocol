import assert from "node:assert/strict";
import test from "node:test";

import { AttackSharkHidClient, resetAttackSharkX11DpiState, resetAttackSharkX11RuntimeState } from "./hid.ts";
import { buildX11DpiReport, X11_DPI_DEFAULT_ACTIVE, X11_DPI_DEFAULT_STAGES } from "../../compx/x11-dpi.ts";
import { decodeX3Buttons, readX3DpiTable, sharkModelFromSettings } from "../../compx/x3-config.ts";

type Blocks = Record<number, string>;
type Listener = (event: { reportId: number; data: DataView }) => void;

const bytes = (text: string) => Uint8Array.from(text.trim().split(/\s+/).map((byte) => parseInt(byte, 16)));
const repeat = (text: string, count: number) => Array<string>(count).fill(text).join(" ");

const COLORS = "ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff ff";
const R1: Blocks = {
  0x04: `04 3a 01 00 00 3f 20 20 12 25 38 4b 75 d3 ${repeat("00", 10)} 03 ${COLORS} 02 0f b9 00 00 00 00`,
  0x05: "05 11 01 00 03 a8 00 ff 00 0a 02 01 b6 00 00",
  0x06: "06 0b 01 01 fe 00 00 00 00",
  0x08: `08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 ${repeat("01 00 00", 8)} 09 00 00 0a 00 00 00 87`,
};
const X3: Blocks = {
  0x04: `04 3a 01 00 00 3f 00 00 0f 1f 2f 3f 63 07 00 00 00 00 00 00 00 02 00 00 02 ${COLORS} 03 0e 7f 00 00 00 00`,
  0x05: "05 11 01 00 03 18 00 00 ff 02 02 01 1e 00 00",
  0x06: "06 0b 01 02 fd 00 00 00 00",
  0x08: `08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 3c 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 ${repeat("00 00 00", 7)} 0a 00 00 09 00 00 00 bb`,
  0x0b: "0b 0a 01 10 00 83 01 01",
};
const X6: Blocks = {
  0x04: `04 3a 01 00 00 3f 00 01 25 17 1f 3f 6f 07 00 00 00 00 00 00 00 02 00 00 02 ${COLORS} 01 0e 88 00 00 00 00`,
  0x06: "06 0b 01 01 fe 00 00 00 00",
  0x08: `08 3d 01 02 00 00 03 00 00 04 00 00 0d 00 00 0e 00 00 0f 00 00 06 00 00 05 00 00 3c 00 00 ${repeat("01 00 00", 7)} 0a 00 00 09 00 00 00 94`,
};
const OVERWRITTEN_TABLE = buildX11DpiReport({
  stages: [...X11_DPI_DEFAULT_STAGES], activeStage: X11_DPI_DEFAULT_ACTIVE, angleSnap: false, rippleControl: true, wired: false,
});
const NEUTRAL = "Attack Shark mouse (2.4 GHz receiver)";

const collection = (usagePage: number, input: number[], feature: Array<[number, number]> = []) => ({
  usagePage, usage: 1, type: 1, children: [], outputReports: [],
  inputReports: input.map((reportId) => ({ reportId, items: [] })),
  featureReports: feature.map(([reportId, size]) => ({ reportId, items: [{ reportSize: 8, reportCount: size }] })),
});
const LINUX = [
  collection(0x0c, [2]),
  collection(0x0a, [3]),
  collection(0x0b, [], [[0x04, 55], [0x05, 14], [0x06, 8], [0x08, 58], [0xa0, 7]]),
];
const WINDOWS = [collection(0x0c, []), collection(0x0a, []), collection(0x0b, [])];

function mouse(blocks: Blocks, options: { productId?: number; productName?: string; collections?: unknown[] } = {}) {
  const reports = new Map(Object.entries(blocks).map(([id, text]) => [Number(id), bytes(text)]));
  const sent: Array<{ reportId: number; data: number[] }> = [];
  const listeners = new Set<Listener>();
  const state = { asleep: false };
  let staged = 0;
  const device = {
    vendorId: 0x1d57,
    productId: options.productId ?? 0xfa60,
    productName: options.productName ?? "2.4G Wireless Device",
    collections: options.collections ?? [],
    opened: false,
    open() { (this as { opened: boolean }).opened = true; return Promise.resolve(); },
    close() { (this as { opened: boolean }).opened = false; return Promise.resolve(); },
    sendFeatureReport(reportId: number, data: BufferSource) {
      const payload = [...new Uint8Array(data as ArrayBuffer)];
      sent.push({ reportId, data: payload });
      if (reportId === 0xa0) staged = payload[0];
      else if (reports.has(reportId)) reports.set(reportId, Uint8Array.of(reportId, ...payload));
      return Promise.resolve();
    },
    receiveFeatureReport(reportId: number) {
      const reply = reportId === 0xa0
        ? Uint8Array.of(0xa0, !state.asleep && reports.has(staged) ? 1 : 0, 0, 0, 0, 0, 0, 0)
        : reports.get(reportId) ?? new Uint8Array(8);
      return Promise.resolve(new DataView(reply.slice().buffer));
    },
    addEventListener(_type: string, listener: Listener) { listeners.add(listener); },
    removeEventListener(_type: string, listener: Listener) { listeners.delete(listener); },
  } as unknown as HIDDevice;
  const push = (...message: number[]) => {
    for (const listener of listeners) listener({ reportId: 0x03, data: new DataView(Uint8Array.from(message).buffer) });
  };
  return { device, sent, reports, push, state, writes: () => sent.filter(({ reportId }) => reportId !== 0xa0) };
}

const connect = (device: HIDDevice) =>
  new AttackSharkHidClient(device, { batteryWaitMs: 0, receiverWriteGapMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });

async function paired(blocks: Blocks, model: number | null = 0x10, collections?: unknown[]) {
  resetAttackSharkX11DpiState();
  resetAttackSharkX11RuntimeState();
  const fake = mouse(blocks, { collections });
  const client = connect(fake.device);
  await client.open();
  if (model !== null) fake.push(model, 0x40, 0x01, 0x06);
  return { ...fake, client };
}

test("the stored settings tell an R1, X3 and X6 apart, and anything unclear stays unnamed", () => {
  const model = (buttons: Uint8Array, dpi: Uint8Array) => {
    const slots = decodeX3Buttons(buttons);
    const table = readX3DpiTable(dpi);
    assert.ok(slots && table);
    return sharkModelFromSettings(slots, table);
  };
  for (const [name, blocks] of [["R1", R1], ["X3", X3], ["X6", X6]] as const) {
    assert.equal(model(bytes(blocks[0x08]), bytes(blocks[0x04])), name);
  }
  assert.equal(model(bytes(X6[0x08]), bytes(R1[0x04])), null);
  assert.equal(model(bytes(R1[0x08]), bytes(X3[0x04])), null);
  assert.equal(model(bytes(X3[0x08]), OVERWRITTEN_TABLE), null);
  assert.equal(model(bytes(X6[0x08]), OVERWRITTEN_TABLE), null);
});

test("no DPI setting is written to a receiver whose mouse was not checked", async () => {
  for (const collections of [[], LINUX]) {
    for (const model of [null, 0x10, 0x85, 0x4e, 0x01, 0x07, 0x21]) {
      const { client, sent } = await paired(X6, model, collections);
      const status = await client.readStatus();
      assert.equal(status.dpiStages, undefined);
      assert.deepEqual(client.getDpiOptions(), []);
      for (const edit of [
        () => client.setDpi(1600), () => client.setDpiStageValue(0, 800), () => client.setActiveDpiStage(1),
        () => client.setAngleSnapping(true), () => client.setRippleControl(true),
      ]) await assert.rejects(edit);
      assert.deepEqual(sent, [], `model ${model} received a report`);
    }
  }
});

test("a mouse with the shared id is named only after its settings were asked for once", async () => {
  for (const [name, blocks] of [["R1", R1], ["X3", X3], ["X6", X6]] as const) {
    for (const collections of [[], LINUX, WINDOWS]) {
      const { client, sent } = await paired(blocks, 0x10, collections);
      const before = await client.readStatus();
      assert.equal(before.name, NEUTRAL);
      assert.equal(before.batteryPercent, collections === WINDOWS ? before.batteryPercent : 60);
      assert.equal(before.ui?.x11ConfigurationAvailable, true);
      assert.equal(before.ui?.x11AutoReadReady, true);
      await client.readStatus();
      assert.deepEqual(sent, []);

      const after = await client.readX11Configuration();
      assert.equal(after.name, `Attack Shark ${name}`);
      assert.notEqual(after.ui?.x11ConfigurationAvailable, true);
      assert.deepEqual(sent.slice(0, 2).map(({ reportId, data }) => [reportId, data[0]]), [[0xa0, 0x08], [0xa0, 0x04]]);
      assert.ok(sent.every(({ reportId }) => reportId === 0xa0));
      sent.length = 0;
      assert.equal((await client.readStatus()).name, `Attack Shark ${name}`);
      assert.ok(sent.every(({ data }) => data[0] === 0x0b));
    }
  }
});

test("an identified X3 shows and edits its own DPI table", async () => {
  const { client, writes } = await paired(X3);
  const status = await client.readX11Configuration();
  assert.deepEqual(status.dpiStages, [800, 1600, 2400, 3200, 5000, 26000]);
  assert.equal(status.batteryPercent, 60);
  assert.equal(status.ui?.valuesVerified, true);
  await client.setDpiStageValue(0, 1000);
  assert.deepEqual(writes().map(({ reportId }) => reportId), [0x0c, 0x04, 0x05, 0x06, 0x08]);
  const table = [0x04, ...writes()[1].data];
  assert.deepEqual(table.slice(8, 14), [0x13, 0x1f, 0x2f, 0x3f, 0x63, 0x07]);
  assert.equal(table[21], 0x02);
  assert.equal(table[49], 0x03);
});

test("an identified R1 keeps every value an edit does not touch", async () => {
  for (const collections of [[], LINUX]) {
    const { client, writes } = await paired(R1, 0x10, collections);
    const status = await client.readX11Configuration();
    assert.deepEqual(status.dpiStages, [800, 1600, 2400, 3200, 5000, 18000]);
    assert.equal(status.activeDpiStage, 2);
    assert.equal(status.ui?.dpiStageEditor?.maxDpi, 18000);
    assert.equal(client.getDpiOptions().at(-1), 18000);

    assert.equal(await client.setDpiStageValue(0, 400), 400);
    assert.equal(writes().length, 1);
    const before = bytes(R1[0x04]);
    const after = Uint8Array.of(0x04, ...writes()[0].data);
    const changed = [...after.subarray(0, 50)].flatMap((value, index) => value === before[index] ? [] : [index]);
    assert.deepEqual(changed, [1, 8]);
    assert.equal(await client.setDpiStageValue(5, 22000), 18000);
  }
});

test("an R1 edit is refused when the table cannot be read or belongs to another model", async () => {
  const { client, state, reports, writes } = await paired(R1);
  await client.readX11Configuration();
  state.asleep = true;
  await assert.rejects(() => client.setDpi(1600), /R1 DPI table/);
  state.asleep = false;
  reports.set(0x04, bytes(X3[0x04]));
  await assert.rejects(() => client.setDpi(1600));
  assert.deepEqual(writes(), []);
});

test("the R1's DPI button moves the shown stage", async () => {
  const { client, push } = await paired(R1);
  await client.readX11Configuration();
  push(0x10, 0x10, 0x01, 0x00);
  const status = await client.readStatus();
  assert.equal(status.activeDpiStage, 0);
  assert.equal(status.dpi, 800);
});

test("an identified X6 is named, keeps its polling control and refuses DPI edits", async () => {
  const { client, writes } = await paired(X6);
  const status = await client.readX11Configuration();
  assert.equal(status.name, "Attack Shark X6");
  assert.equal(status.dpiStages, undefined);
  await assert.rejects(() => client.setDpi(1600), /not yet implemented for the Attack Shark X6/);
  assert.equal(await client.setPollingRate(500), 500);
  assert.deepEqual(writes().map(({ reportId }) => reportId), [0x06]);
});

test("a later connection keeps the name without asking again, and an edit reads the settings first", async () => {
  const { client, device, sent, push, writes } = await paired(X3);
  await client.readX11Configuration();
  await client.close();
  sent.length = 0;

  const later = connect(device);
  await later.open();
  push(0x10, 0x40, 0x01, 0x05);
  const status = await later.readStatus();
  assert.equal(status.name, "Attack Shark X3");
  assert.equal(status.batteryPercent, 50);
  assert.equal(status.dpiStages, undefined);
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.ui?.x11ConfigurationAvailable, true);
  assert.deepEqual(sent, []);

  await later.setDpiStageValue(1, 1500);
  assert.deepEqual(sent.slice(0, 4).map(({ data }) => data[0]), [0x04, 0x05, 0x06, 0x08]);
  assert.deepEqual([0x04, ...writes()[1].data].slice(8, 14), [0x0f, 0x1d, 0x2f, 0x3f, 0x63, 0x07]);
});

test("another mouse behind the same shared id is not written with the old model's format", async () => {
  const { client, device, reports, writes } = await paired(X3);
  await client.readX11Configuration();
  await client.close();
  for (const [id, text] of Object.entries(R1)) reports.set(Number(id), bytes(text));
  const later = connect(device);
  await later.open();
  await assert.rejects(() => later.setDpi(1600));
  assert.deepEqual(writes(), []);
  assert.equal((await later.readStatus()).name, NEUTRAL);
  assert.equal((await later.readX11Configuration()).name, "Attack Shark R1");
});

test("a different model id drops the found name", async () => {
  const { client, push } = await paired(X3);
  await client.readX11Configuration();
  push(0x55, 0x40, 0x01, 0x50);
  assert.equal((await client.readStatus()).name, "Attack Shark X11");
  push(0x10, 0x40, 0x01, 0x06);
  assert.equal((await client.readStatus()).name, NEUTRAL);
});

test("a sleeping mouse stays unnamed and can be asked again", async () => {
  const { client, state } = await paired(X3);
  state.asleep = true;
  await assert.rejects(() => client.readX11Configuration(), /wake it up/);
  const status = await client.readStatus();
  assert.equal(status.name, NEUTRAL);
  assert.equal(status.ui?.x11ConfigurationAvailable, true);
  state.asleep = false;
  assert.equal((await client.readX11Configuration()).name, "Attack Shark X3");
});

test("unclear settings leave the choice to the user", async () => {
  const { client, reports, writes } = await paired(X3);
  reports.set(0x04, OVERWRITTEN_TABLE);
  const status = await client.readX11Configuration();
  assert.equal(status.name, NEUTRAL);
  assert.equal(status.ui?.x11ConfigurationAvailable, false);
  assert.match(status.ui?.statusNote ?? "", /Choose its model/);
  await assert.rejects(() => client.setDpi(1600), /Choose its model/);
  assert.deepEqual(writes(), []);
});

test("choosing X3 repairs an X3 whose DPI table was overwritten in the X11 format", async () => {
  const { client, reports, writes } = await paired(X3);
  reports.set(0x04, OVERWRITTEN_TABLE);
  client.setSharedModel("Attack Shark X3");
  const status = await client.readStatus();
  assert.equal(status.ui?.valuesVerified, false);
  assert.match(status.ui?.statusNote ?? "", /another model's format/);
  assert.deepEqual(writes(), []);
  await client.setDpiStageValue(0, 1000);
  const table = [0x04, ...writes()[1].data];
  assert.deepEqual(table.slice(6, 14), [0, 0, 0x13, 0x1f, 0x2f, 0x3f, 0x63, 0x07]);
  assert.equal(table[49], 0x01);
  assert.equal((await client.readStatus()).ui?.valuesVerified, true);
});

test("choosing X3 on an R1 writes nothing, with or without stages above 12,000 DPI", async () => {
  const low = bytes(R1[0x04]);
  low[6] = 0;
  low[7] = 0;
  const sum = low.subarray(3, 50).reduce((total, value) => total + value, 0);
  low[50] = sum >> 8;
  low[51] = sum & 0xff;
  for (const table of [bytes(R1[0x04]), low]) {
    const { client, reports, writes } = await paired(R1);
    reports.set(0x04, table);
    client.setSharedModel("Attack Shark X3");
    assert.match((await client.readStatus()).ui?.statusNote ?? "", /Choose another model/);
    await assert.rejects(() => client.setDpi(1600), /Choose another model/);
    assert.deepEqual(writes(), []);
  }
});

test("choosing R1 on an X3 writes nothing", async () => {
  const { client, writes } = await paired(X3);
  client.setSharedModel("Attack Shark R1");
  assert.equal((await client.readStatus()).name, "Attack Shark R1");
  await assert.rejects(() => client.setDpi(1600));
  assert.deepEqual(writes(), []);
});

test("a saved X3 choice does not apply to a mouse that reports itself as an X11", async () => {
  const { client, writes } = await paired(X3, 0x55);
  client.setSharedModel("Attack Shark X3");
  assert.equal((await client.readStatus()).name, "Attack Shark X11");
  assert.equal(client.getSharedModelFamily(), null);
  await assert.rejects(() => client.setDebounceTime(10));
  assert.deepEqual(writes(), []);
});

test("the USB name tells the model over the cable, never over the receiver", async () => {
  const names: Array<[number, string, string]> = [
    [0xfa61, "R1mouse", "Attack Shark R1"],
    [0xfa61, "Beken R1mouse", "Attack Shark R1"],
    [0xfa61, "X3 Mouse", "Attack Shark X3"],
    [0xfa61, "Beken X3 Mouse", "Attack Shark X3"],
    [0xfa55, "X11 Mouse", "Attack Shark X11"],
    [0xfa61, "USB Gaming Mouse", "Attack Shark mouse (wired)"],
    [0xfa55, "USB Gaming Mouse", "Attack Shark mouse (wired)"],
    [0xfa61, "X11SE Mouse", "Attack Shark mouse (wired)"],
    [0xfa61, "X3 Max Mouse", "Attack Shark mouse (wired)"],
    [0xfa60, "X3 Mouse", NEUTRAL],
  ];
  for (const [productId, productName, expected] of names) {
    resetAttackSharkX11RuntimeState();
    const { device, push } = mouse({}, { productId, productName });
    const client = connect(device);
    await client.open();
    assert.equal(client.displayName(), expected);
    push(0x10, 0x40, 0x03, 0x0a);
    assert.equal(client.displayName(), expected);
  }
});
