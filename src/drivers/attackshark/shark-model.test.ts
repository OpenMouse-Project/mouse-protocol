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

const connect = (device: HIDDevice, batteryWaitMs = 0) =>
  new AttackSharkHidClient(device, { batteryWaitMs, receiverWriteGapMs: 0, x3BurstGapMs: 0, x11QueryWaitMs: 0 });

function checked(table: Uint8Array): Uint8Array {
  const sum = table.subarray(3, 50).reduce((total, value) => total + value, 0);
  table[50] = sum >> 8;
  table[51] = sum & 0xff;
  return table;
}

const x11Table = (sixthStage: number) => buildX11DpiReport({
  stages: [800, 1600, 2400, 3200, 5000, sixthStage], activeStage: 2, angleSnap: false, rippleControl: true, wired: false,
});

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
  const buttons = (fifth: number, ninth: number) => {
    const slots = decodeX3Buttons(bytes(X3[0x08]))!.map((slot) => [...slot] as [number, number, number]);
    slots[4][0] = fifth;
    slots[8][0] = ninth;
    return slots;
  };
  assert.equal(sharkModelFromSettings(buttons(0x0d, 0x3c), bytes(X6[0x04])), null);
  assert.equal(sharkModelFromSettings(buttons(0x0d, 0x01), bytes(R1[0x04])), null);
  assert.equal(sharkModelFromSettings(buttons(0x3c, 0x01), bytes(X3[0x04])), null);
  for (const [value, name] of [[0x00, null], [0x01, "X3"], [0x03, "X3"], [0x04, null], [0xff, null]] as const) {
    const table = bytes(X3[0x04]);
    table[49] = value;
    assert.equal(sharkModelFromSettings(buttons(0x3c, 0x3c), checked(table)), name);
    assert.equal(sharkModelFromSettings(buttons(0x0e, 0x3c), table), name && "X6");
  }
  const flagged = bytes(X3[0x04]);
  flagged[6] = 0x20;
  assert.equal(sharkModelFromSettings(buttons(0x3c, 0x3c), checked(flagged)), null);
});

test("no DPI setting is written to a receiver whose mouse was not checked", async () => {
  for (const collections of [[], LINUX]) {
    for (const model of [null, 0x10, 0x85, 0x4e, 0x01, 0x07, 0x21]) {
      const { client, sent } = await paired(X6, model, collections);
      const status = await client.readStatus();
      assert.equal(status.dpiStages, undefined);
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
      assert.equal(before.batteryPercent, 60);
      assert.match(before.ui?.statusNote ?? "", /Load the mouse's settings/);
      assert.equal(client.getDpiOptions().at(-1), 26000);
      assert.equal(before.ui?.x11ConfigurationAvailable, true);
      assert.equal(before.ui?.x11AutoReadReady, true);
      await client.readStatus();
      assert.deepEqual(sent, []);

      const after = await client.readX11Configuration();
      assert.equal(after.name, `Attack Shark ${name}`);
      assert.notEqual(after.ui?.x11ConfigurationAvailable, true);
      assert.equal(after.ui?.statusNote, undefined);
      assert.equal(after.ui?.settingsReady, true);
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
  const coloured = bytes(R1[0x04]);
  coloured[26] = 0x55;
  for (const collections of [[], LINUX, WINDOWS]) {
    const { client, reports, writes } = await paired(R1, 0x10, collections);
    reports.set(0x04, checked(coloured));
    const status = await client.readX11Configuration();
    assert.deepEqual(status.dpiStages, [800, 1600, 2400, 3200, 5000, 18000]);
    assert.equal(status.activeDpiStage, 2);
    assert.equal(status.ui?.dpiStageEditor?.maxDpi, 18000);
    assert.equal(client.getDpiOptions().at(-1), 18000);

    assert.equal(await client.setDpiStageValue(0, 400), 400);
    assert.equal(writes().length, 1);
    const before = coloured;
    const after = Uint8Array.of(0x04, ...writes()[0].data);
    const changed = [...after.subarray(0, 50)].flatMap((value, index) => value === before[index] ? [] : [index]);
    assert.deepEqual(changed, [1, 8]);
    assert.equal(await client.setDpiStageValue(5, 22000), 18000);
  }
});

test("an R1 edit is refused when the table cannot be read or belongs to another model", async () => {
  const readable = bytes(X3[0x04]);
  readable.set([0x0f, 0x1f, 0x2f, 0x3f, 0x63, 0x3f], 8);
  readable[21] = 0;
  for (const table of [bytes(X3[0x04]), checked(readable)]) {
    const { client, state, reports, writes } = await paired(R1);
    await client.readX11Configuration();
    state.asleep = true;
    await assert.rejects(() => client.setDpi(1600), /R1 DPI table/);
    state.asleep = false;
    reports.set(0x04, table);
    await assert.rejects(() => client.setDpi(1600));
    assert.deepEqual(writes(), []);
  }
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
  for (const collections of [[], LINUX, WINDOWS]) {
    const { client, writes } = await paired(X6, 0x10, collections);
    const status = await client.readX11Configuration();
    assert.equal(status.name, "Attack Shark X6");
    assert.equal(status.dpiStages, undefined);
    assert.deepEqual(client.getDpiOptions(), []);
    await assert.rejects(() => client.setDpi(1600), /not yet implemented for the Attack Shark X6/);
    assert.equal(await client.setPollingRate(500), 500);
    assert.deepEqual(writes().map(({ reportId }) => reportId), [0x06]);
  }
});

test("a later connection shows the known settings without asking, and an edit reads them again first", async () => {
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
  assert.deepEqual(status.dpiStages, [800, 1600, 2400, 3200, 5000, 26000]);
  assert.equal(status.ui?.dpiStageEditor?.maxDpi, 26000);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.valuesVerified, false);
  assert.equal(status.ui?.statusNote, undefined);
  assert.equal(status.ui?.x11ConfigurationAvailable, true);
  assert.deepEqual(sent, []);

  await later.setDpiStageValue(1, 1500);
  assert.deepEqual(sent.slice(0, 4).map(({ data }) => data[0]), [0x04, 0x05, 0x06, 0x08]);
  assert.deepEqual([0x04, ...writes()[1].data].slice(8, 14), [0x0f, 0x1d, 0x2f, 0x3f, 0x63, 0x07]);
  await later.close();
  const afterEdit = connect(device);
  assert.deepEqual((await afterEdit.readStatus()).dpiStages, [800, 1500, 2400, 3200, 5000, 26000]);
});

test("another mouse behind the same shared id is not written with the old model's format", async () => {
  const { client, device, reports, writes } = await paired(X3);
  await client.readX11Configuration();
  await client.close();
  for (const [id, text] of Object.entries(R1)) reports.set(Number(id), bytes(text));
  const later = connect(device);
  await later.open();
  await assert.rejects(() => later.uploadMacro({ events: [{ usage: 4, down: true }, { usage: 4, down: false }] }));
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

test("choosing X3 repairs a low overwritten table too, so the X3 is recognised again", async () => {
  for (const sixthStage of [6400, 12000]) {
    const { client, device, push, reports, writes } = await paired(X3);
    reports.set(0x04, x11Table(sixthStage));
    client.setSharedModel("Attack Shark X3");
    await client.readStatus();
    await client.setDpiStageValue(0, 1000);
    assert.equal([0x04, ...writes()[1].data][49], 0x01);
    await client.close();
    const later = connect(device);
    await later.open();
    push(0x10, 0x40, 0x01, 0x06);
    assert.equal((await later.readX11Configuration()).name, "Attack Shark X3");
  }
});

test("going back from a chosen model to automatic offers the settings check again", async () => {
  const { client, reports } = await paired(X3);
  reports.set(0x04, OVERWRITTEN_TABLE);
  assert.equal((await client.readX11Configuration()).name, NEUTRAL);
  client.setSharedModel("Attack Shark X3");
  await client.readStatus();
  await client.setDpiStageValue(0, 1000);
  client.setSharedModel(null);
  assert.equal((await client.readStatus()).ui?.x11ConfigurationAvailable, true);
  assert.equal((await client.readX11Configuration()).name, "Attack Shark X3");
});

test("a settings check that outlives its connection is not applied to the next one", async () => {
  const { client, device, push, reports } = await paired(X3);
  const receive = device.receiveFeatureReport.bind(device);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let reached = () => {};
  const waiting = new Promise<void>((resolve) => { reached = resolve; });
  device.receiveFeatureReport = async (reportId: number) => {
    const reply = await receive(reportId);
    if (reportId === 0x04) {
      reached();
      await held;
    }
    return reply;
  };
  const stale = client.readX11Configuration().catch(() => null);
  await waiting;
  await client.close();
  device.receiveFeatureReport = receive;
  for (const [id, text] of Object.entries(R1)) reports.set(Number(id), bytes(text));
  await client.open();
  push(0x10, 0x40, 0x01, 0x06);
  release();
  assert.notEqual((await stale)?.name, "Attack Shark X3");
  const status = await client.readStatus();
  assert.equal(status.name, NEUTRAL);
  assert.equal(status.ui?.x11ConfigurationAvailable, true);
  assert.equal((await client.readX11Configuration()).name, "Attack Shark R1");
});

test("choosing X3 repairs an overwritten X6 as well, so the X6 is recognised again", async () => {
  const { client, device, push, reports, writes } = await paired({ ...X3, ...X6 });
  reports.set(0x04, OVERWRITTEN_TABLE);
  assert.equal((await client.readX11Configuration()).name, NEUTRAL);
  client.setSharedModel("Attack Shark X3");
  await client.readStatus();
  await client.setDpiStageValue(0, 1000);
  assert.deepEqual(writes().map(({ reportId }) => reportId), [0x0c, 0x04, 0x05, 0x06, 0x08]);
  await client.close();
  const later = connect(device);
  await later.open();
  push(0x10, 0x40, 0x01, 0x06);
  assert.equal((await later.readX11Configuration()).name, "Attack Shark X6");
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
  for (const table of [bytes(R1[0x04]), checked(low)]) {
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

test("a saved choice does not apply to a mouse whose id names another model", async () => {
  for (const [model, name] of [[0x55, "X11"], [0x85, "X6"]] as const) {
    const { client, writes } = await paired(X3, model);
    client.setSharedModel("Attack Shark X3");
    assert.equal((await client.readStatus()).name, `Attack Shark ${name}`);
    assert.equal(client.getSharedModelFamily(), null);
    await assert.rejects(() => client.setDebounceTime(10));
    assert.deepEqual(writes(), []);
  }
});

test("an R1 chosen by hand gets its DPI table read once", async () => {
  for (const collections of [[], LINUX, WINDOWS]) {
    const { client, sent } = await paired({ ...R1, 0x08: X3[0x08] }, 0x10, collections);
    client.setSharedModel("Attack Shark R1");
    const before = await client.readStatus();
    assert.equal(before.dpiStages, undefined);
    assert.equal(before.ui?.x11AutoReadReady, true);
    assert.deepEqual(sent, []);
    const after = await client.readX11Configuration();
    assert.deepEqual(after.dpiStages, [800, 1600, 2400, 3200, 5000, 18000]);
    assert.equal(after.ui?.x11ConfigurationAvailable, false);
    assert.deepEqual(sent.map(({ reportId, data }) => [reportId, data[0]]), [[0xa0, 0x04]]);
  }
});

test("a model id heard by an earlier connection does not allow a write", async () => {
  for (const earlier of [0x20, 0x55]) {
    const { client, device, push, writes } = await paired({}, earlier);
    await client.readStatus();
    await client.close();
    const silent = connect(device);
    await assert.rejects(() => silent.setDpi(800), /did not answer/);
    if (earlier === 0x55) await assert.rejects(() => silent.resetButtonMappings(), /did not answer/);
    await silent.close();

    const swapped = connect(device, 400);
    await swapped.open();
    const edit = swapped.setDpi(800);
    setTimeout(() => push(0x10, 0x40, 0x01, 0x06), 0);
    await assert.rejects(() => edit);
    assert.deepEqual(writes(), []);
  }
});

test("a table in the R1, X3 and X6 frame is never edited as an X11 table", async () => {
  const low = bytes(X3[0x04]);
  low[13] = 0x9f;
  low[21] = 0;
  const { client, writes } = await paired({ 0x04: Array.from(checked(low), (value) => value.toString(16)).join(" ") }, 0x55);
  await assert.rejects(() => client.setDpiStageValue(0, 1000), /did not answer/);
  assert.deepEqual(writes(), []);
});

test("changing the mouse on the receiver does not fail the next status read", async (t) => {
  const { client, device, push } = await paired(X3, 0x55);
  await client.readStatus();
  await client.close();
  const x3 = connect(device, 400);
  await x3.open();
  const loading = x3.readStatus(true);
  setTimeout(() => push(0x10, 0x40, 0x01, 0x06), 0);
  assert.equal((await loading).name, "Attack Shark X3");
  await x3.close();

  const now = Date.now;
  t.mock.method(Date, "now", () => now() + 60_000);
  const x11 = connect(device, 400);
  await x11.open();
  const plain = x11.readStatus();
  setTimeout(() => push(0x55, 0x40, 0x01, 0x50), 0);
  assert.equal((await plain).name, "Attack Shark X11");
});

test("a new connection never goes back to an older battery value", async () => {
  const { client, device, push } = await paired(X3);
  await client.readX11Configuration();
  push(0x10, 0x40, 0x01, 0x03);
  assert.equal((await client.readStatus()).batteryPercent, 30);
  await client.close();
  const later = connect(device);
  assert.equal((await later.readX11Configuration()).batteryPercent, 30);
});

test("resetting an X6 that was set to X3 keeps the slot that identifies it", async () => {
  for (const reset of ["resetButtonMappings", "resetProfile"] as const) {
    const { client, device, push } = await paired({ ...X3, ...X6 });
    client.setSharedModel("Attack Shark X3");
    await client.readStatus();
    await client[reset]();
    await client.close();
    const later = connect(device);
    await later.open();
    push(0x10, 0x40, 0x01, 0x06);
    assert.equal((await later.readX11Configuration()).name, "Attack Shark X6");
  }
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
