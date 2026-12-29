import assert from "node:assert/strict";
import test from "node:test";
import {
  FINALMOUSE_COMMAND as CMD,
  FINALMOUSE_REPORT as REPORT,
  decodeFinalmouseReport,
  encodeFinalmouseClickMode,
  finalmouseUltraclickActive,
  finalmouseUltraclickSupported,
} from "@openmouse/protocol/finalmouse";
import { FinalmouseHidClient } from "./hid.ts";

const ascii = (value: string) => [...new TextEncoder().encode(value)];
const input = (command: number, bytes: number[]) => Uint8Array.of(bytes.length + 2, command, bytes.length, ...bytes);
const ordinary = [1, 1, 2, 0, 0, 1];
const ultraLeft = [1, 1, 2, 0, 0, 3];

// Synthetic SLX replies. A write never echoes into the mock device's read state.
function mouse(productId = 0x0300) {
  let listener: ((event: HIDInputReportEvent) => void) | undefined;
  const sent: number[][] = [];
  const sim = {
    click: ordinary as number[] | null,
    profile: null as number[] | null,
    enabled: null as number[] | null,
    travel: [15, 0, 20, 0, 220, 0, 230, 0],
    mouse: "1.2.8",
    usb: "1.2.0",
    writeError: false,
    queryError: false,
    switchOnRead: false,
    onClickQuery: undefined as (() => void) | undefined,
    afterProfileEnable: undefined as (() => void) | undefined,
  };
  function emit(cmd: number, bytes: number[], id: number = REPORT.slxInput) {
    const frame = input(cmd, bytes);
    listener?.({ reportId: id, data: new DataView(frame.buffer) } as HIDInputReportEvent);
  }
  const device = {
    vendorId: 0x361d, productId, opened: true,
    addEventListener(_type: string, fn: typeof listener) { listener = fn; },
    removeEventListener() { listener = undefined; },
    async close() {},
    async sendReport(id: number, data: ArrayBuffer) {
      assert.equal(id, REPORT.slx);
      const report = new Uint8Array(data);
      const cmd = report[1]! & 0x7f;
      const payload = [...report.slice(3, 3 + report[2]!)];
      sent.push([cmd, ...payload]);
      if (cmd === CMD.profile && !payload.length && sim.profile) emit(cmd, sim.profile);
      else if (cmd === CMD.profileEnable && sim.enabled) {
        emit(cmd, sim.enabled);
        sim.afterProfileEnable?.();
      } else if (cmd === CMD.wakeAll) {
        emit(16, [32, 3]);
        emit(17, [64, 31]);
        emit(12, [...ascii(sim.mouse), 0]);
        emit(11, ascii("9.9.9"));
      } else if (cmd === CMD.dongleInfo) emit(cmd, ascii(sim.usb));
      else if (cmd === CMD.tmrActuation && !payload.length) emit(cmd, sim.travel);
      else if (cmd === CMD.clickMode && !payload.length) {
        sim.onClickQuery?.();
        if (sim.queryError) throw new Error("Read interrupted");
        if (sim.switchOnRead) emit(CMD.profile, [2, 5]);
        emit(38, [75, 10, 15]);
        if (sim.click) emit(cmd, sim.click);
      } else if (cmd === CMD.clickMode && sim.writeError) throw new Error("Write interrupted");
    },
  } as unknown as HIDDevice;
  return { client: new FinalmouseHidClient(device), sent, sim, emit };
}

test("SLX six-byte click reports preserve the manual Intent bit independently for each side", () => {
  for (const right of [0, 1, 2, 3]) {
    for (const left of [0, 1, 2, 3]) {
      const bytes = encodeFinalmouseClickMode(1, 1, 2, 0, right, left);
      assert.deepEqual([...bytes], [1, 1, 2, 0, right, left]);
      const state = decodeFinalmouseReport(REPORT.slxInput, input(31, [...bytes]))!;
      assert.equal(state.clickIntentL, left);
      assert.equal(state.clickIntentR, right);
      assert.equal(finalmouseUltraclickActive(1, state.clickIntentL), left >= 2);
      assert.equal(finalmouseUltraclickActive(1, state.clickIntentR), right >= 2);
    }
  }
  assert.equal(finalmouseUltraclickActive(0, 3), false);
  assert.equal(finalmouseUltraclickActive(1, undefined), false);
  for (const invalid of [-1, 4, 255, 0.5, NaN]) {
    assert.equal(finalmouseUltraclickActive(1, invalid), false);
    assert.throws(() => encodeFinalmouseClickMode(1, 1, 2, 0, invalid, 0), /flags/);
  }
  for (const malformed of [[1], [1, 1, 0], [1, 1, 0, 0, 2], [2, 1], [1, 1, 0, 3], [1, 1, 0, 0, 2, 4]]) {
    assert.equal(decodeFinalmouseReport(REPORT.slxInput, input(31, malformed)), null);
  }
  assert.equal(decodeFinalmouseReport(REPORT.slxInput, input(31, ultraLeft).slice(0, -2)), null);
  for (const frame of [input(31, ultraLeft), input(10, ascii("1.2.0")), input(12, ascii("1.2.8")),
    input(53, [15, 0, 20, 0, 220, 0, 230, 0])]) {
    const padded = new Uint8Array(63);
    padded.set(frame);
    assert.deepEqual(decodeFinalmouseReport(REPORT.slxInput, padded), decodeFinalmouseReport(REPORT.slxInput, frame));
    padded[0] += 1;
    assert.equal(decodeFinalmouseReport(REPORT.slxInput, padded), null);
    padded[0] = 99;
    assert.equal(decodeFinalmouseReport(REPORT.slxInput, padded), null);
  }
});

test("Ultraclick gates on mouse 1.2.8 and wireless receiver USB 1.2.0, independently of RF", async () => {
  for (const [version, yes] of [["1.2.7", false], ["1.2.8", true], ["1.2.10", true], ["1.3.0", true],
    ["0.0.0", null], ["", null], ["invalid", null], ["1.2", null]] as const) {
    assert.equal(finalmouseUltraclickSupported({ mouseFirmware: version }, false), yes);
  }
  const { sim, client } = mouse();
  sim.usb = "1.1.9";
  assert.equal((await client.readStatus()).finalmouseUltraclickSupported, false);
  sim.usb = "";
  assert.equal((await client.readStatus()).finalmouseUltraclickSupported, null);
  const direct = mouse(0x0310);
  assert.equal((await direct.client.readStatus()).finalmouseUltraclickSupported, true);
  assert.equal(direct.sent.some(([cmd]) => cmd === 10), false);
});

test("SLX verifies enabling, editing and leaving Ultraclick with a fresh click-mode query only", async () => {
  const { sim, client, sent } = mouse();
  const status = await client.readStatus();
  assert.equal(status.finalmouseUltraclickSupported, true);
  assert.equal(status.finalmouseClickIntentL, 1);
  sent.length = 0;
  sim.click = ultraLeft;
  await client.setClickMode(1, 1, 0, 2, 3, 0);
  assert.deepEqual(sent, [[31, ...ultraLeft], [31]]);
  await client.setTmrActuation(0.20, 0.18, 210, 220);
  assert.deepEqual(sent.at(-1), [53, 18, 0, 0, 0, 220, 0, 210, 0]);
  sim.click = [1, 1, 2, 1, 2, 3];
  await client.setClickMode(1, 1, 1, 2, 3, 2);
  await client.setTmrActuation(0.20, 0.15, 210, 220);
  assert.deepEqual(sent.at(-1), [53, 0, 0, 0, 0, 220, 0, 210, 0]);
  sim.click = ordinary;
  await client.setClickMode(1, 1, 0, 2, 1, 0);
  assert.deepEqual(sent.slice(-2), [[31, ...ordinary], [31]]);
  assert.equal((await client.readStatus()).finalmouseClickIntentL, 1);
});

test("missing, uncalibrated or incompatible reports cannot authorize flagged SLX writes", async () => {
  const { sim, client, sent } = mouse();
  const enable = () => client.setClickMode(1, 1, 0, 2, 3, 0);
  await assert.rejects(enable, /Ultraclick requires/);
  for (const patch of [{ mouse: "1.2.7" }, { mouse: "1.2.8", usb: "1.1.9" },
    { usb: "1.2.0", click: ordinary.slice(0, 4) }, { click: ordinary, travel: [0, 0, 20, 0, 220, 0, 220, 0] }]) {
    Object.assign(sim, patch);
    await client.readStatus();
    await assert.rejects(enable, /Ultraclick requires|click settings are incomplete/);
  }
  assert.equal(sent.some(([cmd, value]) => cmd === 31 && value != null), false);
});

test("short replies and missing reports cannot reuse flags from a previous poll", async () => {
  const { sim, client } = mouse();
  sim.click = ultraLeft;
  assert.equal((await client.readStatus()).finalmouseClickIntentL, 3);
  sim.click = [1, 1, 0, 0];
  assert.equal((await client.readStatus()).finalmouseClickIntentL, null);
  sim.click = [1, 1];
  assert.equal((await client.readStatus()).finalmouseClickReleaseR, null);
  sim.click = null;
  assert.equal((await client.readStatus()).finalmouseClickModeR, null);
  await assert.rejects(client.setTmrActuation(0.21, 0.16, 210, 220), /click settings are incomplete/);
});

test("a new poll must provide every prerequisite on the SLX report, even after a good read", async () => {
  for (const missing of [10, 12, 31, 53]) {
    const { sim, client, emit, sent } = mouse();
    assert.equal((await client.readStatus()).finalmouseUltraclickSupported, true);
    if (missing === 10) sim.usb = "";
    if (missing === 12) sim.mouse = "";
    if (missing === 31) sim.click = null;
    if (missing === 53) sim.travel = [];
    await client.readStatus();
    const bytes = missing === 53 ? [15, 0, 20, 0, 220, 0, 230, 0] : missing === 31 ? ordinary : ascii("1.2.8");
    emit(missing, bytes, REPORT.mainInput);
    sent.length = 0;
    await assert.rejects(client.setClickMode(1, 1, 0, 2, 3, 0));
    if (missing === 31 || missing === 53) await assert.rejects(client.setTmrActuation(0.20, 0.22));
    assert.deepEqual(sent, []);
  }
});

test("switching profiles invalidates SLX button readings until the next poll", async () => {
  const { client, sent } = mouse();
  await client.readStatus();
  await client.setActiveProfile(1);
  sent.length = 0;
  await assert.rejects(client.setClickMode(1, 1, 0, 2, 3, 0));
  await assert.rejects(client.setTmrActuation(0.10, 0.15));
  assert.deepEqual(sent, []);
});

test("after a profile has been reported, only a fresh valid 57 or 63 report authorizes writes", async () => {
  const { client, sim, sent } = mouse();
  sim.profile = [1, 5];
  assert.equal((await client.readStatus()).finalmouseProfileActive, 1);
  for (const invalid of [null, [5, 5], [0, 0], [2, 6], [1]]) {
    sim.profile = invalid;
    const status = await client.readStatus();
    assert.equal(status.finalmouseProfileActive, null);
    assert.equal(status.finalmouseUltraclickSupported, null);
    sent.length = 0;
    await assert.rejects(client.setClickMode(1, 1, 0, 2, 3, 0));
    await assert.rejects(client.setTmrActuation(0.20, 0.15));
    assert.deepEqual(sent, []);
  }
  sim.enabled = [3, 5, 31];
  const fresh = await client.readStatus();
  assert.equal(fresh.finalmouseProfileActive, 3);
  assert.equal(fresh.finalmouseUltraclickSupported, true);
});

test("missing, partial, unrelated and stale replies cannot confirm sent SLX changes", async () => {
  for (const reply of [null, [1, 1], [1, 1, 2, 0], ordinary, "error"] as const) {
    const { sim, client, emit } = mouse();
    sim.click = ultraLeft;
    await client.readStatus();
    sim.click = typeof reply === "string" || !reply ? null : [...reply];
    sim.queryError = reply === "error";
    const result = client.setClickMode(1, 1, 0, 2, 3, 0);
    emit(31, ultraLeft, REPORT.mainInput);
    await assert.rejects(result, { name: reply === ordinary ? "FinalmouseClickMismatch" : "FinalmouseClickUnconfirmed" });
  }
});

test("an SLX transport failure is distinct from an unconfirmed write", async () => {
  const { sim, client } = mouse();
  await client.readStatus();
  sim.writeError = true;
  await assert.rejects(client.setClickMode(1, 1, 0, 2, 3, 0), /Write interrupted/);
  assert.equal((await client.readStatus()).finalmouseClickIntentL, 1);
});

test("a matching click reply on a different profile cannot confirm the original write", async () => {
  const { sim, client } = mouse();
  sim.profile = [1, 5];
  await client.readStatus();
  sim.click = ultraLeft;
  sim.switchOnRead = true;
  await assert.rejects(client.setClickMode(1, 1, 0, 2, 3, 0), { name: "FinalmouseClickMismatch" });
  await assert.rejects(client.setTmrActuation(0.12, 0.18), /settings are incomplete/);
});

test("unsolicited button reports for a new profile cannot authorize writes until a full poll", async () => {
  const { sim, client, emit, sent } = mouse();
  sim.profile = [0, 5];
  await client.readStatus();
  sent.length = 0;
  sim.profile = [2, 5];
  emit(CMD.profile, sim.profile);
  emit(CMD.clickMode, ordinary);
  emit(CMD.tmrActuation, sim.travel);
  await assert.rejects(client.setClickMode(1, 1, 0, 2, 3, 0), /settings are incomplete/);
  await assert.rejects(client.setTmrActuation(0.12, 0.18), /settings are incomplete/);
  assert.deepEqual(sent, []);
  assert.equal((await client.readStatus()).finalmouseProfileActive, 2);
  sim.click = ultraLeft;
  await client.setClickMode(1, 1, 0, 2, 3, 0);
});

test("a late profile reply discards button readings received before it", async () => {
  const { client, sim, sent } = mouse();
  sim.profile = [0, 5];
  sim.click = ultraLeft;
  await client.readStatus();

  // Command 57 goes missing. Only command 63 tells us the active profile changed.
  sim.profile = null;
  sim.enabled = [2, 5, 31];
  sim.afterProfileEnable = () => { sim.click = null; sim.travel = []; };
  const status = await client.readStatus();
  assert.equal(status.finalmouseProfileActive, 2);
  assert.equal(status.finalmouseClickIntentL, null);
  assert.equal(client.getClickReadback(), null);
  sent.length = 0;
  await assert.rejects(client.setTmrActuation(0.21, 0.18, 210, 220), /settings are incomplete/);
  assert.deepEqual(sent, []);

  sim.afterProfileEnable = () => { sim.click = ordinary; sim.travel = [15, 0, 20, 0, 220, 0, 230, 0]; };
  sim.click = ultraLeft;
  await client.readStatus();
  await client.setTmrActuation(0.21, 0.18, 210, 220);
  assert.deepEqual(sent.at(-1), [53, 18, 0, 21, 0, 220, 0, 210, 0]);
});

test("reopening the mouse cannot confirm an old write or clear the new readback", async () => {
  const { client, sim, emit } = mouse();
  sim.click = ultraLeft;
  await client.readStatus();
  sim.click = null;
  const queried = new Promise<void>(resolve => { sim.onClickQuery = resolve; });
  const result = assert.rejects(client.setClickMode(1, 1, 0, 2, 3, 0), { name: "FinalmouseClickUnconfirmed" });
  await queried;
  await client.close();
  await client.open();
  emit(CMD.clickMode, ordinary);
  await result;
  assert.equal(client.getClickReadback()?.finalmouseClickIntentL, 1);
});
