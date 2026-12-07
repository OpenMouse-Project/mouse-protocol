import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AM30_CMD,
  AM30_GET_USB_VERSION,
  AM30_OPT0_DEBOUNCE as OPT0_DEBOUNCE,
  AM30_OPT0_DEBOUNCE_24G as OPT0_DEBOUNCE_24G,
  AM30_OPT0_DEBOUNCE_BT as OPT0_DEBOUNCE_BT,
  AM30_OPT0_FLAGS as OPT0_FLAGS,
  AM30_OPT0_REPORT_RATE as OPT0_REPORT_RATE,
  AM30_OPT0_SLEEP_24G as OPT0_SLEEP_24G,
} from "@openmouse/protocol/angry-miao";
import { DEVICE_DRIVERS } from "../registry.ts";
import { AngryMiaoAm30HidClient } from "./am30-hid.ts";

/** Every registered driver that would take this device. */
const claimants = (device: HIDDevice) => DEVICE_DRIVERS.filter((driver) => driver.supports(device)).map((driver) => driver.brand);

/** The block names the captures were recorded under (`usbVersion` is the `8F` device id read). */
const CMD = {
  ...AM30_CMD,
  GET_USB_VERSION: AM30_CMD.GET_DEVICE_ID,
  GET_OPTIONPARAM0: AM30_CMD.GET_OPTIONS,
  SET_OPTIONPARAM0: AM30_CMD.SET_OPTIONS,
} as const;

const WIRED = { vendorId: 0x3151, productId: 0x402a };
const RECEIVER = { vendorId: 0x3151, productId: 0x5007 };
const capture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../../captures/angry-miao-infinity/${name}`, import.meta.url), "utf8"));

/**
 * The cable answers each checksummed command directly. The receiver answers
 * F7 and its own light commands itself, and hands back a mouse reply only
 * after the relayed command and FC.
 */
function fakeDevice(options: {
  ids: { vendorId: number; productId: number };
  productName?: string;
  replies?: Record<number, number[]>;
  receiverReplies?: Record<number, number[]>;
  status?: number[];
  /** False for a mouse that ignores options writes, so `D3` keeps answering the old block. */
  keepsOptions?: boolean;
}) {
  const usbVersion = new Array(64).fill(0);
  usbVersion.splice(0, 3, CMD.GET_USB_VERSION, 2222 & 0xff, 2222 >> 8);
  // `85`: the first profile is active.
  const profile = [0x85, 0, 0, 0, 0, 0, 0, 0x7a];
  const replies: Record<number, number[]> = { [CMD.GET_USB_VERSION]: usbVersion, [0x85]: profile, ...options.replies };
  const wired = options.ids.productId === WIRED.productId;
  const sent: Uint8Array[] = [];
  const report = (bytes: number[] | null) => {
    const out = new Uint8Array(64);
    if (bytes) out.set(bytes.slice(0, 64));
    return out;
  };
  // Ready to read, mouse battery 0x64, mouse online, ready to send.
  const status = report(options.status ?? [1, 0, 0x64, 1, 0, 1]);
  let pending: number[] | null = null;
  let last = status;
  const device = {
    ...options.ids,
    productName: options.productName ?? (wired ? "Angry Miao Infinity" : "AM INFINITY 8K MOUSE"),
    opened: true,
    collections: [{ usagePage: 0xffff, usage: 0x02, children: [] }],
    open: async () => {},
    close: async () => {},
    sendFeatureReport: async (_id: number, data: Uint8Array) => {
      sent.push(new Uint8Array(data));
      const head = data[0];
      if (head === 0xf7) last = status;
      else if (head === 0xf6 || head === 0xfe) { /* relay prelude */ }
      else if (head === 0xfc) last = report(pending);
      else if (options.receiverReplies?.[head]) last = report(options.receiverReplies[head]);
      else if (head === CMD.SET_OPTIONPARAM0 && options.keepsOptions !== false && replies[CMD.GET_OPTIONPARAM0]) {
        // The mouse keeps the block, so the read-back sees it. A copy, so a test's baseline array stays as read.
        const held = replies[CMD.GET_OPTIONPARAM0];
        replies[CMD.GET_OPTIONPARAM0] = Array.from({ length: 64 }, (_, i) => (i < 8 ? held[i] ?? 0 : data[i]));
        pending = null;
      } else {
        pending = replies[head] ?? null;
        if (wired) last = report(pending);
      }
    },
    receiveFeatureReport: async () => new DataView(last.buffer.slice(0)),
  };
  return { device: device as unknown as HIDDevice, sent };
}

/** The mouse on Bluetooth (3151:402C), answering report 6 from the Bluetooth capture; other commands read zeros. */
function fakeBluetooth() {
  const { replies } = capture("bluetooth-reads.json") as { replies: Record<string, { request: string; reply: string }> };
  const byCommand = new Map(Object.values(replies).map(({ request, reply }) => [request.slice(0, 4), reply]));
  const listeners = new Set<(event: unknown) => void>();
  const sent: Uint8Array[] = [];
  const device = {
    vendorId: 0x3151,
    productId: 0x402c,
    productName: "AM INFINITY BT MOUSE",
    opened: true,
    collections: [{ usagePage: 0xff55, usage: 0x0202, children: [] }],
    open: async () => {},
    close: async () => {},
    addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: unknown) => void) => listeners.delete(listener),
    sendReport: async (_id: number, data: Uint8Array) => {
      sent.push(new Uint8Array(data));
      const key = Buffer.from(data.subarray(0, 2)).toString("hex");
      if (data[1] === CMD.SET_OPTIONPARAM0) {
        // The mouse keeps the block, so the `D3` read-back sees it.
        const readKey = `55${CMD.GET_OPTIONPARAM0.toString(16)}`;
        const held = Buffer.alloc(65);
        held.set(Buffer.from(byCommand.get(readKey)!, "hex").subarray(0, 9));
        held.set(data.subarray(9, 65), 9);
        byCommand.set(readKey, held.toString("hex"));
        return;
      }
      const hex = byCommand.get(key) ?? (data[0] === 0x55 ? key : null);
      if (hex === null) return;
      const out = new Uint8Array(65);
      out.set(Buffer.from(hex, "hex"));
      queueMicrotask(() => listeners.forEach((listener) => listener({ reportId: 6, data: new DataView(out.buffer) })));
    },
    sendFeatureReport: async () => { throw new Error("Bluetooth has no feature reports."); },
  };
  return { device: device as unknown as HIDDevice, sent };
}

/** Makes the fake keep what it is sent, as the mouse does: `54` replaces the `D4` table, `53` the `D3` block and `05` the `85` profile. */
function holdWrites(device: HIDDevice, held: { dpi?: number[]; option0?: number[]; profile?: number[] }) {
  const fake = device as unknown as { sendFeatureReport: (id: number, data: Uint8Array) => Promise<void> };
  const send = fake.sendFeatureReport;
  fake.sendFeatureReport = async (id, data) => {
    if (data[0] === CMD.SET_DPI && held.dpi) held.dpi.splice(2, 62, ...data.subarray(2, 64));
    if (data[0] === CMD.SET_OPTIONPARAM0 && held.option0) held.option0.splice(8, 56, ...data.subarray(8, 64));
    if (data[0] === 0x05 && held.profile) held.profile[1] = data[1];
    return send(id, data);
  };
}

describe("AngryMiaoAm30HidClient", () => {
  it("reads and writes over Bluetooth in report 6, as captured", async () => {
    const { device, sent } = fakeBluetooth();
    assert.equal(AngryMiaoAm30HidClient.isSupported(device), true);
    assert.deepEqual(claimants(device), ["Angry Miao"], "the AJ179 PRO driver shares 0x402C");
    const client = new AngryMiaoAm30HidClient(device);
    const status = await client.readStatus();
    assert.equal(status.name, "Angry Miao Infinity .100");
    assert.deepEqual([status.connectionType, status.connectionDetail], ["Wireless", "Bluetooth"]);
    assert.equal(status.batteryPercent, 78, "D6 reads zeros here, so the 77 battery request answers");
    assert.deepEqual(status.dpiStages, [400, 800, 1200, 1600, 3200, 6400, 10000, 30000]);
    assert.equal(status.pollingRateHz, 8000);
    assert.equal(status.sleepTimeout, 600, "the Bluetooth timer, bytes 40-41");
    assert.equal(status.debounceMs, 10);
    assert.deepEqual(status.firmware, ["Mouse SoC 0x0318", "PixArt PAW3950"]);
    assert.equal(sent.some((report) => report[1] === AM30_GET_USB_VERSION), false, "AD is a cable read");

    await client.setSleepTimeout(300);
    const write = sent.findLast((report) => report[1] === CMD.SET_OPTIONPARAM0)!;
    assert.deepEqual([write[0], write[1]], [0x55, CMD.SET_OPTIONPARAM0]);
    assert.equal(sent.at(-1)![1], CMD.GET_OPTIONPARAM0, "the write is read back");
    assert.deepEqual([...write.subarray(1 + 40, 1 + 46)], [0x2c, 0x01, 0x2c, 0x01, 0x3c, 0x00], "only the Bluetooth timer changes");
  });

  it("claims its cable and receiver by product id and name; the registry keeps the shared driver and Fantech off them", () => {
    for (const ids of [WIRED, RECEIVER]) {
      const { device } = fakeDevice({ ids });
      assert.equal(AngryMiaoAm30HidClient.isSupported(device), true);
      assert.deepEqual(claimants(device), ["Angry Miao"]);
    }
    assert.equal(AngryMiaoAm30HidClient.isSupported(fakeDevice({ ids: { vendorId: 0x3151, productId: 0x402d } }).device), false);
    // linux-hardware.org lists an AJAZZ receiver on 3151:5007.
    for (const productName of ["AJAZZ 2.4G 8K", ""]) {
      assert.equal(AngryMiaoAm30HidClient.isSupported(fakeDevice({ ids: RECEIVER, productName }).device), false, productName);
    }
    assert.equal(new AngryMiaoAm30HidClient(fakeDevice({ ids: WIRED }).device).transport, "direct");
    assert.equal(new AngryMiaoAm30HidClient(fakeDevice({ ids: RECEIVER }).device).transport, "dongle");
  });

  it("identifies the Infinity by cable from captured replies", async () => {
    const reads = capture("cable-reads.json");
    // The two identity captures are truncated to 16 bytes; pad them to a full report.
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_USB_VERSION]: bytes("usbVersion"),
      [CMD.GET_FIRMWARE]: bytes("firmware"),
      [CMD.GET_DPI]: bytes("dpi"),
      [CMD.GET_OPTIONPARAM0]: bytes("option0"),
      [CMD.GET_KEYMATRIX]: bytes("keyMatrix"),
      // Battery read on the cable: full at 100 %.
      [0xd6]: [0xd6, 0x02, 0x01, 0x64, 0, 0, 0, 0x29],
      // Blast Mode read on the cable: off.
      [0xe2]: [0xe2, 0, 0, 0, 0, 0, 0, 0x1d],
      // USB firmware read on the cable: 0x0101.
      [0xad]: [0xad, 0x01, 0x01, 0, 0, 0, 0, 0x52],
    } });
    const client = new AngryMiaoAm30HidClient(device);
    assert.equal(await client.getDeviceId(), 2222);

    const status = await client.readStatus();
    assert.equal(status.brand, "Angry Miao");
    assert.equal(status.ui?.family, "angry-miao");
    assert.equal(status.name, "Angry Miao Infinity .100");
    assert.equal(status.batteryPercent, 100);
    assert.equal(status.batteryState, "Full");
    assert.deepEqual(status.dpiStages, [400, 800, 1200, 1600, 3200, 6400, 10000, 30000]);
    assert.equal(status.activeDpiStage, 3);
    assert.equal(status.pollingRateHz, 1000);
    // Raw USB debounce 3 at 1000 Hz is gear 4, which the vendor slider labels 10 ms.
    assert.equal(status.debounceMs, 10);
    assert.equal(status.sleepTimeout, 30);
    assert.equal(status.rippleControl, false);
    assert.equal(status.angleSnapping, false);
    assert.equal(status.motionSync, false);
    assert.equal(status.turboMode, false, "Blast Mode");
    assert.deepEqual([status.lighting?.mode, status.lighting?.color], ["Off", "#ffffff"]);
    assert.equal(status.lightingZones, undefined, "no receiver light on the cable");
    assert.equal(status.ui?.hideAdvancedLighting, true, "the light shows once, in the Lighting tab");
    assert.equal(status.liftOffDistance, "Medium", "PAW3950 index 1 is the middle stop");
    assert.equal(status.connectionDetail, "USB");
    assert.deepEqual(status.firmware, ["Mouse SoC 0x0318", "Mouse USB 0x0101", "PixArt PAW3950"], "raw codes, not the shared driver's v3.24");
    assert.equal(status.supportedPollingRates.at(-1), 8000);
    assert.deepEqual(client.getDebounceOptions(), [0, 5, 10, 15, 20, 25, 30]);
    assert.equal(client.getDebounceMaxMs(), 30);
    assert.deepEqual(client.getSleepOptions(), [0, 15, 30, 60, 600, 1800, 3600]);
    assert.equal(client.getDpiOptions().at(-1), 30000);
    assert.equal(sent.some((report) => [0xf6, 0xf7, 0xfc].includes(report[0])), false, "cable skips the receiver relay");
    // Slot 3 holds Forward and slot 4 holds Back; slot 5 reads DPI Loop, but the mouse has no DPI button.
    assert.deepEqual(status.buttonMappings, {
      Left: "Left Click", Right: "Right Click", Middle: "Middle Click", Back: "Back", Forward: "Forward",
      "Scroll Up": "Scroll Up", "Scroll Down": "Scroll Down",
    });
    assert.deepEqual(status.defaultButtonMappings, status.buttonMappings, "the first cable read is the factory map");
    assert.deepEqual(status.fixedButtons, ["Left"]);
    assert.deepEqual(status.ui?.dpiStageEditor, { maxStages: 8, countEditable: true, minDpi: 50, maxDpi: 30000, stepDpi: 50 });

    await client.setButtonMapping("Back", "Middle Click");
    assert.equal(sent.filter((report) => report[0] === CMD.SET_KEYMATRIX).at(-1)![2], 4, "Back is slot 4");
    await client.setButtonMapping("Left", "Right Click");
    const left = sent.filter((report) => report[0] === CMD.SET_KEYMATRIX).at(-1)!;
    assert.deepEqual([left[2], ...left.slice(8, 12)], [0, 1, 0, 0xf0, 0], "Left is always written as Left Click");
    await assert.rejects(client.setButtonMapping("DPI", "DPI Loop"), /Unknown button/);

    assert.equal(await client.setTurboMode(true), true);
    // Captured from the vendor app: Blast Mode on is 62 01 ... 9C.
    assert.deepEqual([...sent.filter((report) => report[0] === 0x62).at(-1)!.subarray(0, 8)], [0x62, 1, 0, 0, 0, 0, 0, 0x9c]);
    assert.equal((await client.readStatus()).turboMode, true, "the written value wins over E2, which reads 0 on SoC 1.1.1");
  });

  it("derives writes from the captured cable settings", async () => {
    const reads = capture("cable-reads.json");
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const option0 = bytes("option0");
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: bytes("dpi"),
      [CMD.GET_OPTIONPARAM0]: option0,
      [CMD.GET_KEYMATRIX]: bytes("keyMatrix"),
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    const lastWrite = () => sent.filter((report) => report[0] === CMD.SET_OPTIONPARAM0).at(-1)!;
    // The mouse keeps each write, so a change is measured against the block it held just before.
    let held = option0;
    const step = async (run: () => Promise<unknown>) => {
      held = [...await client.getOptionParam0()];
      await run();
      return lastWrite();
    };
    const changed = (write: Uint8Array) => [...write.keys()].filter((i) => i >= 8 && write[i] !== held[i]);

    // Captured: 1000 -> 8000 Hz kept the 10 ms stop as USB 15, 2.4G 15, Bluetooth 3.
    let write = await step(() => client.setPollingRate(8000));
    assert.equal(write[7], 0xac);
    assert.deepEqual(
      [write[OPT0_REPORT_RATE], write[OPT0_DEBOUNCE], write[OPT0_DEBOUNCE_24G], write[OPT0_DEBOUNCE_BT]],
      [0x81, 15, 15, 3],
    );
    assert.deepEqual(changed(write), [OPT0_REPORT_RATE, OPT0_DEBOUNCE, OPT0_DEBOUNCE_24G, OPT0_DEBOUNCE_BT]);
    assert.deepEqual([write[17], write[18]], [0, 0], "bytes 17/18 stay as read");

    // 5 ms is gear 5: raw 2 at 1000 Hz on every link.
    await client.setPollingRate(1000);
    write = await step(() => client.setDebounceTime(5));
    assert.deepEqual([write[OPT0_DEBOUNCE], write[OPT0_DEBOUNCE_24G], write[OPT0_DEBOUNCE_BT]], [2, 2, 2]);
    assert.deepEqual(changed(write), [OPT0_DEBOUNCE, OPT0_DEBOUNCE_24G, OPT0_DEBOUNCE_BT]);
    assert.equal(await client.setDebounceTime(7), 5, "snaps to the nearest slider stop");

    await client.setSleepTimeout(0);
    assert.deepEqual([...lastWrite().subarray(40, 48)], [0x58, 0x02, 0, 0, 0xff, 0xff, 0, 0], "never is 0xFFFF on the cable's (2.4 GHz) timer only");

    await client.setRippleControl(true);
    assert.equal(lastWrite()[OPT0_FLAGS], 1);

    write = await step(() => client.setMotionSync(true));
    assert.deepEqual(changed(write), [63]);
    assert.equal(lastWrite()[63], 1);

    // The vendor's lighting panel writes one colour into both RGB slots.
    write = await step(() => client.setLighting({ mode: "Static", color: "#d0021b" }));
    assert.deepEqual([...write.subarray(54, 61)], [0xd0, 0x02, 0x1b, 0xd0, 0x02, 0x1b, 1]);
    assert.deepEqual(changed(write), [54, 55, 56, 57, 58, 59, 60]);
    write = await step(() => client.setLighting({ mode: "Off", color: "#d0021b" }));
    assert.deepEqual(changed(write), [60], "off clears the switch and keeps the colours");
    await assert.rejects(client.setLighting({ zone: "Receiver", mode: "Static", color: "#ffffff" }), /receiver/);

    // Captured from the vendor app: 1600 -> 3200 DPI (stage 3 -> 4) and back.
    const lastDpiWrite = () => sent.filter((report) => report[0] === CMD.SET_DPI).at(-1)!;
    await client.setActiveDpiStage(4);
    assert.deepEqual([...lastDpiWrite().subarray(0, 8)], [0x54, 0x00, 0x04, 0x08, 0x00, 0x00, 0x00, 0x9f]);
    assert.deepEqual([...lastDpiWrite().subarray(8)], bytes("dpi").slice(8), "stage table and colours are kept");
  });

  it("sends the same writes as the vendor app, byte for byte", async () => {
    const vendor = capture("cable-vendor-writes.json");
    const bytes = (hex: string) => [...Buffer.from(hex, "hex")];
    const write = (change: string) => bytes(vendor.writes.find((w: { change: string }) => w.change === change).hex);
    // The fake keeps each options write, as the mouse does, so the next change starts from it.
    const option0 = bytes(vendor.reads.option0);
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: bytes(vendor.reads.dpi),
      [CMD.GET_OPTIONPARAM0]: option0,
      [CMD.GET_KEYMATRIX]: bytes(vendor.reads.keyMatrix),
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    const steps: Array<[string, () => Promise<unknown>]> = [
      ["polling rate 1000 -> 8000 Hz", () => client.setPollingRate(8000)],
      ["polling rate 8000 -> 1000 Hz", () => client.setPollingRate(1000)],
      ["debounce 10 -> 5 ms", () => client.setDebounceTime(5)],
      ["debounce 5 -> 10 ms", () => client.setDebounceTime(10)],
      ["2.4 GHz standby 30 s -> never", () => client.setSleepTimeout(0)],
      ["2.4 GHz standby never -> 30 s", () => client.setSleepTimeout(30)],
      ["ripple control off -> on", () => client.setRippleControl(true)],
      ["ripple control on -> off", () => client.setRippleControl(false)],
      ["DPI stage 8 colour #ffffff -> #d0021b", () => client.setDpiStageColor(7, "#d0021b")],
      ["DPI stage 8 colour #d0021b -> #ffffff", () => client.setDpiStageColor(7, "#ffffff")],
      ["button Back -> Middle click", () => client.setButtonMapping("Back", "Middle Click")],
      ["button Middle click -> Back", () => client.setButtonMapping("Back", "Back")],
    ];
    for (const [change, run] of steps) {
      await run();
      const last = [...sent.findLast((report) => [CMD.SET_OPTIONPARAM0, CMD.SET_DPI, CMD.SET_KEYMATRIX].includes(report[0]))!];
      assert.deepEqual(last, write(change), change);
    }
  });

  it("remaps the wheel and offers the vendor app's scroll, DPI and media actions", async () => {
    const reads = capture("cable-reads.json");
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const keyMatrix = bytes("keyMatrix");
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: bytes("dpi"),
      [CMD.GET_OPTIONPARAM0]: bytes("option0"),
      [CMD.GET_KEYMATRIX]: keyMatrix,
    } });
    const client = new AngryMiaoAm30HidClient(device);
    const status = await client.readStatus();
    assert.deepEqual(status.buttonOptions, [
      "Left Click", "Right Click", "Middle Click", "Back", "Forward", "Scroll Up", "Scroll Down",
      "DPI Loop", "DPI +", "DPI -", "Volume Up", "Volume Down", "Mute", "Play/Pause", "Disabled",
    ]);
    const lastRemap = () => {
      const write = sent.filter((report) => report[0] === CMD.SET_KEYMATRIX).at(-1)!;
      return [write[1], write[2], ...write.subarray(8, 12)];
    };
    // Header and actions from the vendor app: wheel up is slot 14 (`50 00 0E`), wheel down slot 15.
    await client.setButtonMapping("Scroll Up", "Scroll Down");
    assert.deepEqual(lastRemap(), [0, 14, 0x01, 0, 0xf5, 0xff]);
    await client.setButtonMapping("Scroll Down", "Disabled");
    assert.deepEqual(lastRemap(), [0, 15, 0, 0, 0, 0]);
    await client.setButtonMapping("Back", "Volume Up");
    assert.deepEqual(lastRemap(), [0, 4, 0x03, 0, 0xe9, 0]);
    await client.setButtonMapping("Forward", "DPI -");
    assert.deepEqual(lastRemap(), [0, 3, 0x14, 0, 0x02, 0]);
    await assert.rejects(client.setButtonMapping("Back", "Polling +"), /Unsupported button action/);

    // Restore writes only the buttons that moved from their factory action.
    keyMatrix.splice(16, 4, 0x03, 0, 0xe9, 0);
    keyMatrix.splice(60, 4, 0, 0, 0, 0);
    assert.equal((await client.readStatus()).buttonMappings?.Back, "Volume Up");
    const before = sent.length;
    await client.resetButtonMappings();
    const restores = sent.slice(before).filter((report) => report[0] === CMD.SET_KEYMATRIX);
    assert.deepEqual(
      restores.map((write) => [write[2], ...write.subarray(8, 12)]),
      [[4, 0x01, 0, 0xf3, 0], [15, 0x01, 0, 0xf5, 0xff]],
    );
  });

  it("sets the active stage's DPI from one read of the table", async () => {
    const reads = capture("cable-reads.json");
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: bytes("dpi"),
      [CMD.GET_OPTIONPARAM0]: bytes("option0"),
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    const before = sent.length;
    assert.equal(await client.setDpi(1700), 1700);
    const after = sent.slice(before);
    assert.equal(after.filter((report) => report[0] === CMD.GET_DPI).length, 1);
    const write = after.find((report) => report[0] === CMD.SET_DPI)!;
    assert.equal(write[2], 3, "the captured table's active stage");
    assert.deepEqual([...write.subarray(8 + 3 * 2, 8 + 4 * 2)], [0xa4, 0x06], "1700 DPI on stage 4's X axis");
  });

  it("lists the stage count from the status read's own DPI reply", async () => {
    const reads = capture("cable-reads.json");
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const dpi = bytes("dpi");
    const { device } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: dpi,
      [CMD.GET_OPTIONPARAM0]: bytes("option0"),
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    // The status read gets eight stages, then another D4 sees two before the status read finishes.
    const fake = device as unknown as { sendFeatureReport: (id: number, data: Uint8Array) => Promise<void> };
    const send = fake.sendFeatureReport;
    fake.sendFeatureReport = async (id, data) => {
      await send(id, data);
      if (data[0] === CMD.GET_DPI) {
        fake.sendFeatureReport = send;
        dpi.splice(2, 2, 1, 2);
        void client.getDpi();
      }
    };
    const status = await client.readStatus();
    assert.equal(status.dpiStages.length, 8);
    assert.equal(status.activeDpiStage, 3);
  });

  it("writes the DPI stage count and keeps every stage's value", async () => {
    const reads = capture("cable-reads.json");
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const dpi = bytes("dpi");
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: dpi,
      [CMD.GET_OPTIONPARAM0]: bytes("option0"),
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    const lastDpiWrite = () => sent.filter((report) => report[0] === CMD.SET_DPI).at(-1)!;

    // Captured header for 8 -> 7 stages: `54 00 03 07`, whole table sent.
    assert.equal(await client.setDpiStageCount(7), 7);
    assert.deepEqual([...lastDpiWrite().subarray(0, 4)], [0x54, 0, 3, 7]);
    assert.deepEqual([...lastDpiWrite().subarray(8)], dpi.slice(8), "all eight stages and colours are kept");
    // Captured: at 3 stages the active stage clamps from 3 to 2.
    await client.setDpiStageCount(3);
    assert.deepEqual([...lastDpiWrite().subarray(0, 4)], [0x54, 0, 2, 3]);
    await assert.rejects(client.setDpiStageCount(0), /1 to 8/);
    await assert.rejects(client.setDpiStageCount(9), /1 to 8/);

    // The mouse holds 2 stages: only those show, the hidden six still ride along in writes.
    dpi.splice(2, 2, 1, 2);
    const status = await client.readStatus();
    assert.deepEqual(status.dpiStages, [400, 800]);
    assert.deepEqual(status.dpiStageColors, ["#ff0000", "#ff3200"]);
    assert.equal(status.activeDpiStage, 1);
    await client.setDpiStageColor(1, "#ffffff");
    assert.deepEqual([...lastDpiWrite().subarray(0, 4)], [0x54, 0, 1, 2]);
    assert.deepEqual([...lastDpiWrite().subarray(8, 40)], dpi.slice(8, 40), "hidden stage values survive an edit");
    await client.setDpiStageValue(0, 450);
    assert.deepEqual([...lastDpiWrite().subarray(0, 4)], [0x54, 0, 1, 2]);
    assert.deepEqual([...lastDpiWrite().subarray(8, 10)], [0xc2, 0x01]);
    await assert.rejects(client.setDpiStageValue(0, 425), /50 DPI steps/);
    await client.setActiveDpiStage(5);
    assert.equal(lastDpiWrite()[2], 1, "the active stage stays within the count");

    // A slot the mouse returns empty is filled the way the vendor app fills it.
    dpi.fill(0, 8 + 7 * 2, 8 + 8 * 2);
    dpi.fill(0, 24 + 7 * 2, 24 + 8 * 2);
    await client.setDpiStageCount(8);
    const write = lastDpiWrite();
    assert.deepEqual([write[8 + 14], write[8 + 15], write[24 + 14], write[24 + 15]], [0x20, 0x03, 0x20, 0x03]);
    assert.deepEqual([...write.subarray(40 + 21, 40 + 24)], [0xff, 0, 0]);
  });

  it("reads and switches the onboard profile the way the vendor app does", async () => {
    const reads = capture("cable-reads.json");
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const profileReply = [0x85, 1, 0, 0, 0, 0, 0, 0x79];
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: bytes("dpi"),
      [CMD.GET_OPTIONPARAM0]: bytes("option0"),
      [CMD.GET_KEYMATRIX]: bytes("keyMatrix"),
      [0x85]: profileReply,
    } });
    const client = new AngryMiaoAm30HidClient(device);
    const status = await client.readStatus();
    assert.equal(status.profileCount, 2);
    assert.equal(status.activeProfile, 2, "85 byte 1 = 1 is the second profile");
    assert.equal(sent.find((report) => report[0] === CMD.GET_KEYMATRIX)![1], 1, "the key map is read for the active profile");
    assert.equal(sent.find((report) => report[0] === CMD.GET_DPI)![1], 0, "D4 carries no profile byte");
    await client.setButtonMapping("Back", "Forward");
    assert.equal(sent.filter((report) => report[0] === CMD.SET_KEYMATRIX).at(-1)![1], 1);

    // Captured: to profile 0 is `05 00 02 ... F8`, then the app sends `62 00`.
    profileReply[1] = 0;
    assert.equal(await client.setProfile(1), 1);
    const switchAt = sent.findLastIndex((report) => report[0] === 0x05);
    assert.deepEqual([...sent[switchAt].subarray(0, 8)], [0x05, 0, 2, 0, 0, 0, 0, 0xf8]);
    assert.equal(sent[switchAt + 1][0], 0x85, "confirmed with 85");
    assert.deepEqual([...sent.at(-1)!.subarray(0, 2)], [0x62, 0], "Blast Mode off, as the vendor app does");
    assert.equal((await client.readStatus()).turboMode, false);

    await assert.rejects(client.setProfile(2), /stayed on profile 1/);
    await assert.rejects(client.setProfile(3), /profiles 1 to 2/);
  });

  it("confirms a profile switch after an unanswered 85, and treats an unconfirmed switch as unknown", async () => {
    const reads = capture("cable-reads.json");
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const profileReply = [0x85, 0, 0, 0, 0, 0, 0, 0x7a];
    const { device } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: bytes("dpi"),
      [CMD.GET_OPTIONPARAM0]: bytes("option0"),
      [CMD.GET_KEYMATRIX]: bytes("keyMatrix"),
      [0x85]: profileReply,
    } });
    const fake = device as unknown as { sendFeatureReport: (id: number, data: Uint8Array) => Promise<void> };
    const send = fake.sendFeatureReport;
    let dropNextProfileRead = false;
    fake.sendFeatureReport = async (id, data) => {
      if (data[0] === 0x05) {
        profileReply[1] = data[1];
        dropNextProfileRead = true;
      }
      if (data[0] === 0x85 && dropNextProfileRead) {
        dropNextProfileRead = false;
        // A report of zeros reads back as zeros, which the driver treats as unanswered.
        return send(id, new Uint8Array(64));
      }
      return send(id, data);
    };
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    assert.equal(await client.setProfile(2), 2);
    assert.equal((await client.readStatus()).activeProfile, 2);

    // When no 85 read answers, the mouse may or may not have switched.
    profileReply.fill(0);
    await assert.rejects(client.setProfile(1), /did not confirm the switch to profile 1/);
    await assert.rejects(client.setButtonMapping("Back", "Forward"), /active profile is unknown/);
  });

  it("hides the profile selector and keeps button mappings read-only when 85 is not answered", async () => {
    const reads = capture("cable-reads.json");
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: [...Buffer.from(reads.replies.dpi, "hex")],
      [CMD.GET_OPTIONPARAM0]: [...Buffer.from(reads.replies.option0, "hex")],
      [CMD.GET_KEYMATRIX]: [...Buffer.from(reads.replies.keyMatrix, "hex")],
      // An empty reply reads as 64 zeros, which the driver treats as unanswered.
      [0x85]: [],
    } });
    const client = new AngryMiaoAm30HidClient(device);
    const status = await client.readStatus();
    assert.equal(status.activeProfile, null);
    assert.equal(status.profileCount, undefined);
    assert.equal(status.buttonMappings, undefined, "the first profile's map may not be the active one");
    assert.equal(sent.some((report) => report[0] === CMD.GET_KEYMATRIX), false);
    await assert.rejects(client.setButtonMapping("Back", "Forward"), /active profile is unknown/);
    await assert.rejects(client.resetButtonMappings(), /active profile is unknown/);
    assert.equal(sent.some((report) => report[0] === CMD.SET_KEYMATRIX), false);
  });

  it("reports the spare battery charging in the receiver dock", async () => {
    const dongle = capture("dongle-reads.json");
    const bytes = (hex: string) => [...Buffer.from(hex, "hex")];
    const replies = {
      [CMD.GET_OPTIONPARAM0]: bytes(dongle.relayed.option0),
      [CMD.GET_DPI]: bytes(dongle.relayed.dpi),
      [0xd6]: bytes(dongle.relayed.battery),
    };
    // Idle F7 on macOS: byte 2 follows the mouse, byte 10 is the spare (vendor decoder `BO`).
    const idle = [0x01, 0, 0x59, 1, 0, 1, 2, 0, 0, 1];
    const spare = async (byte10: number) => {
      const { device } = fakeDevice({ ids: RECEIVER, replies, status: [...idle, byte10] });
      return (await new AngryMiaoAm30HidClient(device).readStatus()).spareBattery;
    };
    assert.deepEqual(await spare(0x5a), { percent: 90, state: "Charging" });
    assert.deepEqual(await spare(0x64), { percent: 100, state: "Full" });
    assert.equal(await spare(0), undefined, "no spare in the dock");
    assert.equal(await spare(0xff), undefined);

    const onHardware = async (status: number[]) => {
      const { device } = fakeDevice({ ids: RECEIVER, replies, status });
      return (await new AngryMiaoAm30HidClient(device).readStatus()).spareBattery;
    };
    assert.deepEqual(await onHardware(bytes(dongle.status.replyReady)), { percent: 99, state: "Charging" });
    const removed = capture("receiver-spare-removed.json");
    assert.equal(await onHardware(bytes(removed.status.replyReady)), undefined, "spare taken out of the dock");

    const { device } = fakeDevice({ ids: WIRED, replies });
    assert.equal((await new AngryMiaoAm30HidClient(device).readStatus()).spareBattery, undefined, "the cable has no receiver");
  });

  it("reads never-sleep and an off-table debounce byte", async () => {
    const reads = capture("cable-reads.json");
    const option0 = [...Buffer.from(reads.replies.option0, "hex")];
    option0[OPT0_SLEEP_24G] = 0xff;
    option0[OPT0_SLEEP_24G + 1] = 0xff;
    option0[OPT0_REPORT_RATE] = 0x81;
    option0[OPT0_DEBOUNCE] = 16;
    const { device } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: [...Buffer.from(reads.replies.dpi, "hex")],
      [CMD.GET_OPTIONPARAM0]: option0,
    } });
    const status = await new AngryMiaoAm30HidClient(device).readStatus();
    assert.equal(status.sleepTimeout, 0);
    assert.equal(status.pollingRateHz, 8000);
    assert.equal(status.debounceMs, 10, "raw 16 at 8000 Hz is nearest to 15, the 10 ms stop");
  });

  it("relays through the receiver the way the vendor app does", async () => {
    const dongle = capture("dongle-reads.json");
    const bytes = (hex: string) => [...Buffer.from(hex, "hex")];
    const { device, sent } = fakeDevice({
      ids: RECEIVER,
      // Receiver light from the tab capture: neon, slowest, full brightness, white, on.
      receiverReplies: {
        0x88: [0x88, 0x03, 0x04, 0x04, 0x08, 0xff, 0xff, 0xff],
        0x87: [0x87, 0x01, 0, 0, 0, 0, 0, 0x78],
      },
      replies: {
        [CMD.GET_OPTIONPARAM0]: bytes(dongle.relayed.option0),
        [CMD.GET_DPI]: bytes(dongle.relayed.dpi),
        [CMD.GET_KEYMATRIX]: bytes(dongle.relayed.keyMatrix),
        [0xd6]: bytes(dongle.relayed.battery),
        [0xe2]: bytes(dongle.relayed.fpsMode),
      },
    });
    const client = new AngryMiaoAm30HidClient(device);
    const status = await client.readStatus();
    assert.equal(status.name, "Angry Miao Infinity .100");
    assert.equal(status.connectionDetail, "2.4 GHz");
    assert.deepEqual(status.dpiStages, [400, 800, 1200, 1600, 3200, 6400, 10000, 30000]);
    assert.equal(status.debounceMs, 10);
    assert.equal(status.batteryPercent, 100, "mouse battery comes from D6, not the receiver status byte");
    assert.equal(status.batteryState, "Discharging");
    const [mouse, receiver] = status.lightingZones ?? [];
    assert.equal(mouse?.zone, "Mouse");
    assert.equal(status.ui?.separateLightingZones, true, "mouse and receiver lights get their own cards");
    assert.deepEqual(
      [receiver?.zone, receiver?.mode, receiver?.speed, receiver?.brightness, receiver?.color],
      ["Receiver", "Neon", 1, 100, "#ffffff"],
    );
    const lightReadAt = sent.findIndex((report) => report[0] === 0x88);
    assert.notEqual(sent[lightReadAt - 1][0], 0xfe, "receiver commands skip the relay");

    // Captured order: F6 05, F7 until ready, FE 40, the command, F7 until a reply is ready, FC.
    const heads = sent.map((report) => report[0]);
    const dpiAt = heads.indexOf(CMD.GET_DPI);
    assert.deepEqual(heads.slice(0, dpiAt).filter((head) => head !== 0xf7).slice(-2), [0xf6, 0xfe]);
    assert.deepEqual([...sent[heads.lastIndexOf(0xfe, dpiAt)].subarray(0, 2)], [0xfe, 0x40]);
    assert.equal(heads.slice(dpiAt + 1).find((head) => head !== 0xf7), 0xfc);

    const beforeWrite = sent.length;
    await client.setMotionSync(true);
    const writeHeads = sent.slice(beforeWrite).map((report) => report[0]).filter((head) => head !== 0xf7);
    const writeAt = writeHeads.indexOf(CMD.SET_OPTIONPARAM0);
    assert.deepEqual(writeHeads.slice(writeAt - 2, writeAt + 1), [0xf6, 0xfe, CMD.SET_OPTIONPARAM0], "writes get the same prelude");

    const beforeLight = sent.length;
    await client.setLighting({ zone: "Receiver", mode: "Breathing single", color: "#d0021b", speed: 3, brightness: 50 });
    const lightWrites = sent.slice(beforeLight).filter((report) => report[0] === 0x08 || report[0] === 0x07);
    assert.deepEqual([...lightWrites[0].subarray(0, 9)], [0x08, 2, 2, 2, 7, 0xd0, 0x02, 0x1b, 0xfd]);
    assert.deepEqual([...lightWrites[1].subarray(0, 8)], [0x07, 1, 0, 0, 0, 0, 0, 0xf7]);
    await client.setLighting({ zone: "Receiver", mode: "Off", color: null });
    assert.deepEqual([...sent.at(-3)!.subarray(0, 2)], [0x07, 0], "off only flips the switch");
  });

  it("only writes to a device id it has verified", async () => {
    const reads = capture("cable-reads.json");
    // 1893 is the Attack Shark R2, another mouse on this chip.
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_USB_VERSION]: [CMD.GET_USB_VERSION, 1893 & 0xff, 1893 >> 8],
      [CMD.GET_DPI]: [...Buffer.from(reads.replies.dpi, "hex")],
      [CMD.GET_OPTIONPARAM0]: [...Buffer.from(reads.replies.option0, "hex")],
    } });
    const client = new AngryMiaoAm30HidClient(device);
    const status = await client.readStatus();
    assert.equal(status.ui?.settingsReady, false);
    assert.equal(status.ui?.receiverOnly, undefined, "the mouse answered; only its id is unknown");
    assert.match(status.ui?.statusNote ?? "", /1893/);
    await assert.rejects(client.setMotionSync(true), /not a verified Angry Miao model/);
    await assert.rejects(client.setDpiStageCount(4), /not a verified Angry Miao model/);
    assert.equal(sent.some((report) => report[0] === CMD.SET_OPTIONPARAM0 || report[0] === CMD.SET_DPI), false);
  });

  it("runs each setting change and status read as one step, so none undoes or misdirects another", async () => {
    const reads = capture("cable-reads.json");
    const bytes = (key: string) => [...Buffer.from(reads.replies[key], "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const dpi = bytes("dpi");
    const option0 = bytes("option0");
    const keyMatrix = bytes("keyMatrix");
    const profile = [0x85, 0, 0, 0, 0, 0, 0, 0x7a];
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: dpi,
      [CMD.GET_OPTIONPARAM0]: option0,
      [CMD.GET_KEYMATRIX]: keyMatrix,
      [0x85]: profile,
    } });
    holdWrites(device, { dpi, option0, profile });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();

    // Two DPI table edits started together both stay on the mouse.
    await Promise.all([client.setDpiStageColor(0, "#00ff00"), client.setDpiStageValue(1, 900)]);
    const table = await client.getDpi();
    assert.equal(table.stages[0].rgb, 0x00ff00);
    assert.equal(table.stages[1].x, 900);

    // A remap started right after a profile switch goes to the new profile.
    await Promise.all([client.setProfile(2), client.setButtonMapping("Back", "Forward")]);
    assert.equal(sent.filter((report) => report[0] === CMD.SET_KEYMATRIX).at(-1)![1], 1);

    // A restore started right after a profile switch reads and writes the new profile.
    keyMatrix.splice(16, 4, 0x03, 0, 0xe9, 0);
    const before = sent.length;
    await Promise.all([client.setProfile(1), client.resetButtonMappings()]);
    const restore = sent.slice(before).filter((report) => report[0] === CMD.GET_KEYMATRIX || report[0] === CMD.SET_KEYMATRIX);
    assert.deepEqual(restore.map((report) => [report[0], report[1]]), [[CMD.GET_KEYMATRIX, 0], [CMD.SET_KEYMATRIX, 0]]);
  });

  it("sends no setting change once 8F reports a device id it has not verified", async () => {
    const reads = capture("cable-reads.json");
    const usbVersion = new Array(64).fill(0);
    usbVersion.splice(0, 3, CMD.GET_USB_VERSION, 2222 & 0xff, 2222 >> 8);
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_USB_VERSION]: usbVersion,
      [CMD.GET_DPI]: [...Buffer.from(reads.replies.dpi, "hex")],
      [CMD.GET_OPTIONPARAM0]: [...Buffer.from(reads.replies.option0, "hex")],
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    // The next status read finds another model, and a change starts before that read finishes.
    usbVersion.splice(1, 2, 1893 & 0xff, 1893 >> 8);
    const [status, change] = await Promise.allSettled([client.readStatus(), client.setMotionSync(true)]);
    assert.equal(status.status === "fulfilled" && status.value.ui?.settingsReady, false);
    assert.equal(change.status, "rejected");
    assert.equal(sent.some((report) => report[0] === CMD.SET_OPTIONPARAM0), false);
  });

  it("reads every options change back and fails when the mouse does not keep it", async () => {
    const reads = capture("cable-reads.json");
    const { device, sent } = fakeDevice({ ids: WIRED, keepsOptions: false, replies: {
      [CMD.GET_DPI]: [...Buffer.from(reads.replies.dpi, "hex")],
      [CMD.GET_OPTIONPARAM0]: [...Buffer.from(reads.replies.option0, "hex")],
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    await assert.rejects(client.setMotionSync(true), /did not keep the change: options byte 63/);
    const heads = sent.map((report) => report[0]);
    assert.equal(heads.at(-1), CMD.GET_OPTIONPARAM0, "D3 read after the write");
    assert.equal(heads.at(-2), CMD.SET_OPTIONPARAM0);
  });

  it("keeps both of two settings changes sent back to back", async () => {
    const reads = capture("cable-reads.json");
    const option0 = [...Buffer.from(reads.replies.option0, "hex"), ...new Array(64).fill(0)].slice(0, 64);
    const { device } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: [...Buffer.from(reads.replies.dpi, "hex")],
      [CMD.GET_OPTIONPARAM0]: option0,
    } });
    // The mouse keeps each options block it is sent, so the next read returns it.
    const fake = device as unknown as { sendFeatureReport: (id: number, data: Uint8Array) => Promise<void> };
    const send = fake.sendFeatureReport;
    fake.sendFeatureReport = async (id, data) => {
      if (data[0] === CMD.SET_OPTIONPARAM0) option0.splice(8, 56, ...data.subarray(8));
      return send(id, data);
    };
    const client = new AngryMiaoAm30HidClient(device);
    assert.equal((await client.readStatus()).liftOffDistance, "Medium");
    // Neither call waits for the other, as when two controls change at once.
    await Promise.all([client.setLiftOffDistance("Low"), client.setMotionSync(true)]);
    const status = await client.readStatus();
    assert.equal(status.liftOffDistance, "Low");
    assert.equal(status.motionSync, true);
  });

  it("accepts a settings change while a status read is running", async () => {
    const reads = capture("cable-reads.json");
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: [...Buffer.from(reads.replies.dpi, "hex")],
      [CMD.GET_OPTIONPARAM0]: [...Buffer.from(reads.replies.option0, "hex")],
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    // A background poll starts, then the user changes a setting before it finishes.
    const poll = client.readStatus();
    assert.equal(await client.setMotionSync(true), true);
    assert.equal((await poll).ui?.settingsReady, true);
    assert.equal(sent.filter((report) => report[0] === CMD.SET_OPTIONPARAM0).length, 1);
  });

  it("sends the command it was given, even if the caller changes its array afterwards", async () => {
    const reads = capture("cable-reads.json");
    const { device, sent } = fakeDevice({ ids: WIRED, replies: {
      [CMD.GET_DPI]: [...Buffer.from(reads.replies.dpi, "hex")],
    } });
    const client = new AngryMiaoAm30HidClient(device);
    const busy = client.command([CMD.GET_DPI]);
    const request = [0x85];
    const queued = client.command(request);
    request[0] = CMD.GET_USB_VERSION;
    await Promise.all([busy, queued]);
    assert.deepEqual(sent.map((report) => report[0]), [CMD.GET_DPI, 0x85]);
  });

  it("retries an unanswered relayed command three times, then releases the receiver", async () => {
    const { device, sent } = fakeDevice({ ids: RECEIVER });
    await assert.rejects(new AngryMiaoAm30HidClient(device).command([0xd6]), /not answered/);
    assert.equal(sent.filter((report) => report[0] === 0xd6).length, 3);
    assert.deepEqual([...sent.at(-1)!.subarray(0, 2)], [0xf6, 0x00], "F6 00 after the last try");
  });

  it("releases the receiver when a relayed write fails to send, and does not retry it", async () => {
    const dongle = capture("dongle-reads.json");
    const bytes = (hex: string) => [...Buffer.from(hex, "hex")];
    const { device, sent } = fakeDevice({ ids: RECEIVER, replies: {
      [CMD.GET_OPTIONPARAM0]: bytes(dongle.relayed.option0),
      [CMD.GET_DPI]: bytes(dongle.relayed.dpi),
    } });
    const client = new AngryMiaoAm30HidClient(device);
    await client.readStatus();
    const fake = device as unknown as { sendFeatureReport: (id: number, data: Uint8Array) => Promise<void> };
    const send = fake.sendFeatureReport;
    let attempts = 0;
    fake.sendFeatureReport = async (id, data) => {
      if (data[0] === CMD.SET_OPTIONPARAM0) {
        attempts++;
        throw new Error("USB transfer failed");
      }
      return send(id, data);
    };
    await assert.rejects(client.setMotionSync(true), /USB transfer failed/);
    assert.equal(attempts, 1);
    assert.deepEqual([...sent.at(-1)!.subarray(0, 2)], [0xf6, 0x00]);
  });

  it("retries only the receiver versions that did not answer", async () => {
    const dongle = capture("dongle-reads.json");
    const bytes = (hex: string) => [...Buffer.from(hex, "hex")];
    // The RF read first answers zeros, which the driver treats as unanswered.
    const receiverReplies: Record<number, number[]> = {
      0xf0: [0xf0, 0x08, 0x00],
      0xfb: [],
      0xae: [0xae, 0x09, 0x01],
    };
    const { device, sent } = fakeDevice({ ids: RECEIVER, receiverReplies, replies: {
      [CMD.GET_OPTIONPARAM0]: bytes(dongle.relayed.option0),
      [CMD.GET_DPI]: bytes(dongle.relayed.dpi),
    } });
    const client = new AngryMiaoAm30HidClient(device);
    const receiverLabels = (firmware: string[]) => firmware.filter((label) => label.startsWith("Receiver"));
    assert.deepEqual(receiverLabels((await client.readStatus()).firmware), ["Receiver USB 0x0008", "Receiver LED 0x0109"]);

    receiverReplies[0xfb] = [0xdf, 0, 0, 0xf0];
    const before = sent.length;
    assert.deepEqual(
      receiverLabels((await client.readStatus()).firmware),
      ["Receiver USB 0x0008", "Receiver RF 0xf0", "Receiver LED 0x0109"],
    );
    const heads = sent.slice(before).map((report) => report[0]);
    assert.deepEqual([heads.includes(0xf0), heads.includes(0xfb), heads.includes(0xae)], [false, true, false]);
  });

  it("reports the receiver and the mouse apart on 2.4 GHz", async () => {
    const dongle = capture("dongle-reads.json");
    const bytes = (hex: string) => [...Buffer.from(hex, "hex")];
    // Receiver versions from the dongle capture: USB 1.0.7, RF 1.0.8, LED 1.0.5 in the vendor app.
    const receiverReplies = {
      0xf0: [0xf0, 0x08, 0x00],
      0xfb: [0xdf, 0, 0, 0xf0],
      0xae: [0xae, 0x09, 0x01],
    };
    const replies = {
      [CMD.GET_OPTIONPARAM0]: bytes(dongle.relayed.option0),
      [CMD.GET_DPI]: bytes(dongle.relayed.dpi),
      [CMD.GET_FIRMWARE]: [CMD.GET_FIRMWARE, 0x18, 0x03],
    };
    const { device, sent } = fakeDevice({ ids: RECEIVER, receiverReplies, replies });
    const client = new AngryMiaoAm30HidClient(device);
    const status = await client.readStatus();
    assert.deepEqual(status.firmware, [
      "Mouse SoC 0x0318", "Receiver USB 0x0008", "Receiver RF 0xf0", "Receiver LED 0x0109", "PixArt PAW3950",
    ]);
    assert.equal(sent.some((report) => report[0] === AM30_GET_USB_VERSION), false, "AD is a cable read");
    const before = sent.length;
    await client.readStatus();
    assert.equal(sent.slice(before).some((report) => report[0] === 0xf0), false, "receiver versions are read once");

    // F7 byte 4 = 1: the mouse is asleep, off, or on another link; byte 10 is a spare at 90 %.
    const offline = fakeDevice({ ids: RECEIVER, receiverReplies, replies, status: [0, 0, 0, 1, 1, 1, 2, 0, 0, 1, 0x5a] });
    const alone = await new AngryMiaoAm30HidClient(offline.device).readStatus();
    assert.equal(alone.ui?.settingsReady, false);
    assert.equal(alone.ui?.receiverOnly, true);
    assert.equal(alone.name, "Angry Miao Receiver");
    assert.equal(alone.ui?.defaultDisplayName, "Angry Miao Receiver");
    assert.equal(alone.connectionType, "Wireless");
    assert.deepEqual(alone.firmware, ["Receiver USB 0x0008", "Receiver RF 0xf0", "Receiver LED 0x0109"]);
    assert.deepEqual(alone.spareBattery, { percent: 90, state: "Charging" });
    assert.equal(offline.sent.some((report) => report[0] === 0xf6), false, "nothing is relayed to an absent mouse");
  });
});
