import assert from "node:assert/strict";
import test from "node:test";

import { DEVICE_DRIVERS, createSupportedClient } from "../registry.ts";
import { RAPOO_HID_FILTERS } from "../vendors.ts";
import { RapooMt760HidClient } from "./mt760-hid.ts";

const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));

/** 0x630 to 0x64f as captured on the receiver, stage 1 active. */
const MEMORY = "0201ffff01020003140018001b0010003000400050000200" + "0000020310001400";
const BASE = 0x630;
const ACTIVE_STAGE = 0x648;

/**
 * Answers the way the mouse was measured to: real lengths down to one byte, no
 * report id, and one answer per command. Reading takes it, whether it was ready
 * or still busy, and reading again fails.
 */
class FakeMt760 {
  vendorId = 0x24ae;
  productId: number;
  productName = "Rapoo Gaming Device";
  opened = false;
  collections = [{
    usagePage: 0xff00, usage: 0x0e, type: 1, children: [], inputReports: [], outputReports: [], featureReports: [],
  }] as unknown as HIDCollectionInfo[];

  memory = fromHex(MEMORY);
  battery = 59;
  sent: Uint8Array[] = [];
  reads = 0;
  asleep = false;
  /** Be too slow for this many commands: the read gets a busy instead. */
  slow = 0;
  /** Give this answer to the next command, as when an older one comes late. */
  late: Uint8Array | null = null;
  /** Accept writes without storing them. */
  ignoreWrites = false;
  /** Runs after each command the mouse picked up. */
  onCommand: ((frame: Uint8Array) => void) | null = null;
  receiveInputReport?: (reportId: number) => Promise<DataView>;

  private pending: Uint8Array | null = null;
  private listeners = new Set<(event: unknown) => void>();

  constructor(options: { wired?: boolean; bridge?: boolean } = {}) {
    this.productId = options.wired ? 0x4500 : 0x1870;
    if (options.bridge === false) return;
    this.receiveInputReport = async (reportId) => {
      assert.equal(reportId, 0xba);
      this.reads += 1;
      const answer = this.pending;
      if (!answer) throw new Error("could not receive input report 186");
      this.pending = null;
      return new DataView(Uint8Array.from(answer).buffer);
    };
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  async sendReport(reportId: number, data: BufferSource): Promise<void> {
    assert.equal(reportId, 0xba);
    const frame = new Uint8Array(data as ArrayBuffer).slice();
    assert.equal(frame.length, 31);
    assert.equal(frame[0], this.productId === 0x4500 ? 0xff : 0xa5);
    this.sent.push(frame);
    this.pending = Uint8Array.of(0x02);
    if (this.asleep) return;
    const answer = this.answer(frame);
    if (this.slow > 0) this.slow -= 1;
    else this.pending = this.late ?? answer;
    this.late = null;
    this.onCommand?.(frame);
  }

  private answer(frame: Uint8Array): Uint8Array {
    if (frame[1] === 0xaa) return Uint8Array.of(1, 1, this.battery);
    const offset = (frame[3] | (frame[4] << 8)) - BASE;
    if (frame[1] === 0xa5) {
      if (!this.ignoreWrites) this.memory.set(frame.subarray(7, 7 + frame[2]), offset);
      return Uint8Array.of(1);
    }
    return Uint8Array.of(1, 0, 0, 0, ...this.memory.subarray(offset, offset + frame[2]));
  }

  get writes(): Uint8Array[] { return this.sent.filter((frame) => frame[1] === 0xa5); }

  addEventListener(_type: string, listener: (event: unknown) => void): void { this.listeners.add(listener); }
  removeEventListener(_type: string, listener: (event: unknown) => void): void { this.listeners.delete(listener); }

  notify(hex: string): void {
    const data = new DataView(fromHex(hex).buffer);
    for (const listener of this.listeners) listener({ device: this, reportId: 0xbb, data });
  }

  asHidDevice(): HIDDevice { return this as unknown as HIDDevice; }
}

function connect(options: { wired?: boolean; bridge?: boolean } = {}) {
  const mouse = new FakeMt760(options);
  return { mouse, client: new RapooMt760HidClient(mouse.asHidDevice()) };
}

test("both connections are found, offered by the picker and claimed by this driver alone", () => {
  for (const wired of [false, true]) {
    const mouse = new FakeMt760({ wired });
    const device = mouse.asHidDevice();
    assert.ok(createSupportedClient(device) instanceof RapooMt760HidClient);
    assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(device)).length, 1);
    assert.deepEqual(RAPOO_HID_FILTERS.filter((filter) => filter.productId === mouse.productId), [
      { vendorId: 0x24ae, productId: mouse.productId, usagePage: 0xff00, usage: 0x0e },
    ]);
  }
  const other = new FakeMt760();
  other.collections = [{ ...other.collections[0], usage: 0x02 }];
  assert.equal(RapooMt760HidClient.isSupported(other.asHidDevice()), false);
});

test("the receiver reads everything through Bridge", async () => {
  const { mouse, client } = connect();
  const status = await client.readStatus();

  assert.equal(status.name, "Rapoo MT760");
  assert.equal(status.dpi, 1000);
  assert.deepEqual(status.dpiStages, [1000, 1200, 1350]);
  assert.deepEqual(status.dpiStoredStages, [1000, 1200, 1350, 800, 2400, 3200, 4000]);
  assert.equal(status.activeDpiStage, 0);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.batteryPercent, 59);
  assert.equal(status.batteryState, "Unknown");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.dpiStageEditor?.countEditable, true);
  assert.equal(status.ui?.statusNote, undefined);
  assert.equal(mouse.writes.length, 0);
  assert.equal(mouse.reads, mouse.sent.length, "an answer can only be read once");
});

test("the DPI button moves the active stage on the next refresh", async () => {
  const { mouse, client } = connect();
  await client.readStatus();
  mouse.memory[ACTIVE_STAGE - BASE] = 2;
  const status = await client.readStatus();
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 1350);
});

test("the cable reads its own polling rate and refuses writes", async () => {
  const { mouse, client } = connect({ wired: true });
  const status = await client.readStatus();
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.dpi, 1000);
  assert.equal(status.batteryPercent, 59);
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.ui?.valuesVerified, true);
  assert.match(status.ui?.statusNote ?? "", /cable/);

  await assert.rejects(client.setDpi(800), /cable/);
  await assert.rejects(client.setDpiStageValue(1, 800), /cable/);
  await assert.rejects(client.setPollingRate(500), /cable/);
  assert.equal(mouse.writes.length, 0);
});

test("without Bridge nothing is sent and the mouse's own reports are shown", async () => {
  const { mouse, client } = connect({ bridge: false });
  const before = await client.readStatus();
  assert.equal(before.dpi, 0);
  assert.equal(before.batteryPercent, null);
  assert.equal(before.ui?.settingsReady, false);
  assert.match(before.ui?.statusNote ?? "", /Bridge/);

  mouse.notify("b00146050126");
  const after = await client.readStatus();
  assert.equal(after.dpi, 1350);
  assert.equal(after.batteryPercent, 38);
  assert.equal(after.ui?.valuesVerified, false);

  await assert.rejects(client.setPollingRate(500), /Bridge/);
  assert.deepEqual(mouse.sent, []);
});

test("one stage is written once and every other byte is kept", async () => {
  const { mouse, client } = connect();
  assert.equal(await client.setDpiStageValue(1, 1600), 1600);
  assert.equal(mouse.writes.length, 1);
  const expected = fromHex(MEMORY);
  expected[0x63a - BASE] = 32;
  assert.deepEqual(mouse.memory, expected);
  assert.deepEqual((await client.readStatus()).dpiStages, [1000, 1600, 1350]);
});

test("setDpi changes the stage in use, read just before the write", async () => {
  const { mouse, client } = connect();
  await client.readStatus();
  mouse.memory[ACTIVE_STAGE - BASE] = 2;
  await client.setDpi(4000);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1000, 1200, 4000]);
  assert.equal(status.dpi, 4000);
});

test("the receiver's polling rate is written without touching the cable's", async () => {
  const { mouse, client } = connect();
  for (const [hz, code] of [[125, 8], [250, 4], [500, 2], [1000, 1]]) {
    assert.equal(await client.setPollingRate(hz), hz);
    assert.deepEqual([...mouse.memory.subarray(0, 4)], [2, code, 0xff, 0xff]);
    assert.equal((await client.readStatus()).pollingRateHz, hz);
  }
  assert.equal(mouse.writes.length, 4);
});

test("a value the mouse already holds, or cannot hold, is not sent", async () => {
  const { mouse, client } = connect();
  await client.setPollingRate(1000);
  await client.setDpiStageValue(0, 1000);
  await assert.rejects(client.setDpiStageValue(3, 800), RangeError);
  await assert.rejects(client.setDpi(4050), RangeError);
  await assert.rejects(client.setPollingRate(8000), RangeError);
  assert.equal(mouse.writes.length, 0);
});

test("a write the mouse does not keep fails and is not repeated", async () => {
  const { mouse, client } = connect();
  mouse.ignoreWrites = true;
  await assert.rejects(client.setDpi(800), /did not confirm/);
  assert.equal(mouse.writes.length, 1);
  // The queue goes on after a failure.
  assert.equal((await client.readStatus()).dpi, 1000);
});

test("a DPI button press during a write does not fail it", async () => {
  const { mouse, client } = connect();
  mouse.onCommand = (frame) => {
    if (frame[1] === 0xa5) mouse.memory[ACTIVE_STAGE - BASE] = 1;
  };
  assert.equal(await client.setDpiStageValue(0, 1050), 1050);
  assert.equal((await client.readStatus()).activeDpiStage, 1);
});

test("a stage can be made the active one", async () => {
  const { mouse, client } = connect();
  assert.equal(await client.setActiveDpiStage(2), 2);
  assert.deepEqual(mouse.writes.map((frame) => Buffer.from(frame.subarray(1, 11)).toString("hex")), ["a5044806000002000203"]);
  assert.equal((await client.readStatus()).dpi, 1350);
  await assert.rejects(client.setActiveDpiStage(3), RangeError);
  assert.equal(mouse.writes.length, 1);
});

test("stages are switched on, and off without stranding the one in use", async () => {
  const { mouse, client } = connect();
  assert.equal(await client.setDpiStageCount(4), 4);
  assert.deepEqual((await client.readStatus()).dpiStages, [1000, 1200, 1350, 800]);
  assert.equal(mouse.writes.length, 1);

  await client.setActiveDpiStage(3);
  assert.equal(await client.setDpiStageCount(2), 2);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1000, 1200]);
  assert.equal(status.activeDpiStage, 1);
  assert.deepEqual(mouse.writes.slice(-2).map((frame) => frame[3]), [0x48, 0x38], "the active stage moves first");
  await assert.rejects(client.setDpiStageCount(8), RangeError);
});

/** Long enough for a notification that was put off to go out. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 1); });
};

test("a DPI button press is told once the command under way is done", async () => {
  const { mouse, client } = connect();
  let told = 0;
  let refreshed: number | null = null;
  assert.equal(await client.startNotifications(() => {
    told += 1;
    void client.readStatus().then((status) => { refreshed = status.dpi; });
  }), true);
  let once = true;
  mouse.onCommand = () => {
    if (!once) return;
    once = false;
    mouse.memory[ACTIVE_STAGE - BASE] = 2;
    mouse.notify("b00146050126");
  };
  await client.readStatus();
  assert.equal(told, 0);
  await settle();
  assert.equal(told, 1);
  await client.readStatus();
  assert.equal(refreshed, 1350);

  await client.close();
  mouse.notify("b00146050126");
  await settle();
  assert.equal(told, 1);
});

test("a command read too early is sent again", async () => {
  const { mouse, client } = connect();
  mouse.slow = 2;
  assert.equal((await client.readStatus()).dpi, 1000);
  mouse.onCommand = (frame) => {
    if (frame[1] === 0xa5) mouse.slow = 1;
  };
  assert.equal(await client.setDpi(800), 800);
  assert.equal(mouse.writes.length, 1, "only reads are repeated");
});

test("a late answer never passes for another address", async () => {
  const { mouse, client } = connect();
  const block = (offset: number): Uint8Array => Uint8Array.of(1, 0, 0, 0, ...fromHex(MEMORY).subarray(offset, offset + 24));
  // The battery's answer, 0x638's for 0x630, and 0x630's for 0x638.
  mouse.late = Uint8Array.of(1, 1, 59);
  assert.equal((await client.readStatus()).dpi, 1000);
  mouse.late = block(8);
  assert.equal((await client.readStatus()).pollingRateHz, 1000);
  let once = true;
  mouse.onCommand = () => {
    if (once) mouse.late = block(0);
    once = false;
  };
  assert.deepEqual((await client.readStatus()).dpiStages, [1000, 1200, 1350]);
});

test("a sleeping mouse is reported, asked once per refresh, and read again when it wakes", async () => {
  const { mouse, client } = connect();
  mouse.asleep = true;
  const asleep = await client.readStatus();
  assert.equal(asleep.ui?.settingsReady, false);
  assert.equal(asleep.ui?.valuesVerified, false);
  assert.match(asleep.ui?.statusNote ?? "", /wake/);

  const sent = mouse.sent.length;
  await client.readStatus();
  assert.equal(mouse.sent.length, sent + 1);
  await assert.rejects(client.setDpi(800), /wake/);
  assert.equal(mouse.writes.length, 0);

  // Moving the mouse sends nothing the driver sees: the next refresh finds out.
  mouse.asleep = false;
  const awake = await client.readStatus();
  assert.equal(awake.ui?.settingsReady, true);
  assert.equal(awake.ui?.statusNote, undefined);
  assert.equal(awake.dpi, 1000);
});

test("settings the driver cannot make sense of are not called silence", async () => {
  const { mouse, client } = connect();
  mouse.memory[ACTIVE_STAGE - BASE] = 7;
  const status = await client.readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.equal(status.dpiStages, undefined);
  assert.equal(status.batteryPercent, 59);
  assert.match(status.ui?.statusNote ?? "", /not recognise/);
  await assert.rejects(client.setPollingRate(500), /not recognise/);
  assert.equal(mouse.writes.length, 0);

  mouse.memory[ACTIVE_STAGE - BASE] = 0;
  assert.equal((await client.readStatus()).ui?.settingsReady, true);
});

test("a DPI button press between the two stage count writes is undone", async () => {
  const { mouse, client } = connect();
  await client.setActiveDpiStage(2);
  const before = mouse.writes.length;
  let presses = 0;
  mouse.onCommand = (frame) => {
    // Just after the driver has read back that the active stage moved.
    if (frame[1] !== 0xa4 || frame[3] !== 0x38 || mouse.writes.length !== before + 1 || presses > 0) return;
    presses += 1;
    mouse.memory[ACTIVE_STAGE - BASE] = 2;
  };
  assert.equal(await client.setDpiStageCount(2), 2);
  assert.equal(presses, 1);
  assert.deepEqual(mouse.writes.slice(before).map((frame) => frame[3]), [0x48, 0x48, 0x38]);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1000, 1200]);
  assert.equal(status.activeDpiStage, 1);
});

test("a DPI button press just before the count write does not strand the active stage", async () => {
  const { mouse, client } = connect();
  const before = mouse.writes.length;
  mouse.onCommand = (frame) => {
    // The mouse holds the new count, with a stage above it in use.
    if (frame[1] === 0xa5 && frame[3] === 0x38) mouse.memory[ACTIVE_STAGE - BASE] = 2;
  };
  assert.equal(await client.setDpiStageCount(2), 2);
  assert.deepEqual(mouse.writes.slice(before).map((frame) => frame[3]), [0x38, 0x48]);
  const status = await client.readStatus();
  assert.deepEqual(status.dpiStages, [1000, 1200]);
  assert.equal(status.activeDpiStage, 1);
});

test("a stage count the button keeps undoing gives up", async () => {
  const { mouse, client } = connect();
  await client.setActiveDpiStage(2);
  const before = mouse.writes.length;
  mouse.onCommand = (frame) => {
    if (frame[1] === 0xa4 && frame[3] === 0x38 && mouse.memory[ACTIVE_STAGE - BASE] === 1) {
      mouse.memory[ACTIVE_STAGE - BASE] = 2;
    }
  };
  await assert.rejects(client.setDpiStageCount(2), /DPI button/);
  assert.ok(mouse.writes.slice(before).every((frame) => frame[3] === 0x48), "the count was never written");
});

test("closing waits for the commands under way and stays closed", async () => {
  const { mouse, client } = connect();
  const write = client.setDpi(800);
  const read = client.readStatus();
  const closed = client.close();
  assert.equal(await write, 800);
  assert.equal((await read).dpi, 800);
  await closed;
  assert.equal(mouse.opened, false);
  await settle();
  assert.equal(mouse.opened, false);
});

test("closing waits for an open under way", async () => {
  const { mouse, client } = connect();
  let finish = (): void => {};
  mouse.open = async () => {
    await new Promise<void>((resolve) => { finish = resolve; });
    mouse.opened = true;
  };
  const opened = client.open();
  const closed = client.close();
  await settle();
  finish();
  await opened;
  await closed;
  assert.equal(mouse.opened, false);
});

test("overlapping calls do not interleave their commands", async () => {
  const { mouse, client } = connect();
  const [, , status] = await Promise.all([
    client.setDpiStageValue(0, 800),
    client.setPollingRate(500),
    client.readStatus(),
  ]);
  assert.equal(status.dpi, 800);
  assert.equal(status.pollingRateHz, 500);
  assert.deepEqual(mouse.sent.map((frame) => `${frame[1].toString(16)}:${frame[3].toString(16)}`), [
    "a4:30", "a4:38", "a5:38", "a4:30", "a4:38",
    "a4:30", "a4:38", "a5:30", "a4:30", "a4:38",
    "a4:30", "a4:38", "aa:0",
  ]);
});

test("closing forgets the last report and stops listening", async () => {
  const { mouse, client } = connect({ bridge: false });
  await client.readStatus();
  mouse.notify("b00146050126");
  await client.close();
  assert.equal(mouse.opened, false);
  mouse.notify("b00146050126");
  const status = await client.readStatus();
  assert.equal(status.dpi, 0);
  assert.equal(status.batteryPercent, null);
});
