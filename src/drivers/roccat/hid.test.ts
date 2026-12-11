import assert from "node:assert/strict";
import test from "node:test";
import { RoccatHidClient } from "./hid.ts";
import {
  ROCCAT_CONFIG_USAGE,
  ROCCAT_CONFIG_USAGE_PAGE,
  ROCCAT_KONE_PRO_AIR_WIRED_PID,
  ROCCAT_KONE_PRO_AIR_WIRELESS_PID,
  ROCCAT_KONE_XP_PID,
  ROCCAT_VENDOR_ID,
  ROCCAT_WIRED_CONFIG_USAGE_PAGE,
} from "../../roccat/index.ts";
import type { MouseLighting } from "../mouse-types.ts";

const bytes = (text: string) => Uint8Array.from(text.trim().split(/\s+/), (b) => Number.parseInt(b, 16));
const hex = (data: Uint8Array) => [...data].map((b) => b.toString(16).padStart(2, "0")).join(" ");

/** Block 0 of a profile: 1000 Hz, stage 2 in use, 400/800/1200/1600/3200, lift-off high, LED 15 min, debounce 10 ms. */
const sensor = (profile: number) => bytes(`0${profile} 00 00 01 08 00 10 00 18 00 20 00 40 00 07 00 86 0f 00 0a`);
const STATIC_GREEN = "01 64 64 64 08 51 ff 00 51 ff 00";

interface FakeOptions {
  productId?: number;
  usagePage?: number;
  usage?: number;
  /** Profiles in use, 1-based. */
  profiles?: number;
  active?: number;
  asleep?: boolean;
  /** `90 0a` answer body after `90 0a 04 00`. */
  battery?: string;
  /** Requests whose first send gets no answer, by their first two bytes ("90 00"). */
  dropFirst?: string[];
  /** Changes what the mouse stores from a block-0 write (default: as written). */
  storeSensor?: (written: Uint8Array, count: number) => Uint8Array;
  /** Refuse block-0 writes with this error code. */
  refuseSensorWrite?: number;
  /** Refuse block-0 writes to a profile with the code returned (undefined: accept). */
  refuseSensor?: (profile: number) => number | undefined;
  /** Frames the mouse carries out but whose answers get lost. */
  silent?: (frame: Uint8Array) => boolean;
  /** Called with every frame the driver sends, before the mouse answers it. */
  onSend?: (frame: Uint8Array) => void;
}

/** A Kone Pro Air that speaks the protocol: table, five profiles, selection, writes, status frames. */
function fakeMouse(options: FakeOptions = {}) {
  const productId = options.productId ?? ROCCAT_KONE_PRO_AIR_WIRELESS_PID;
  const usagePage = options.usagePage
    ?? (productId === ROCCAT_KONE_PRO_AIR_WIRED_PID ? ROCCAT_WIRED_CONFIG_USAGE_PAGE : ROCCAT_CONFIG_USAGE_PAGE);
  const profiles = options.profiles ?? 3;
  const state = {
    table: Array.from({ length: 5 }, (_, i): Uint8Array => (i < profiles ? bytes("01 64 00 00 00") : new Uint8Array(5))),
    sensors: Array.from({ length: 5 }, (_, i): Uint8Array => sensor(i + 1)),
    lighting: Array.from({ length: 5 }, (): Uint8Array => bytes(STATIC_GREEN)),
    active: options.active ?? 1,
    selected: options.active ?? 1,
    target: options.active ?? 1,
    asleep: options.asleep ?? false,
    sensorWrites: 0,
  };
  const dropped = new Set<string>();
  const sent: Uint8Array[] = [];
  let listener: ((event: HIDInputReportEvent) => void) | null = null;
  let muted = false;
  const emit = (text: string | Uint8Array) => {
    if (muted) return;
    const frame = new Uint8Array(64);
    frame.set(typeof text === "string" ? bytes(text) : text);
    listener?.({ data: new DataView(frame.buffer) } as unknown as HIDInputReportEvent);
  };
  const status = (data: Uint8Array, code?: number) =>
    emit(`${hex(data.subarray(0, 2))} 03 00 ec ${code === undefined ? "ac" : `fa ${code.toString(16).padStart(2, "0")}`}`);
  const answer = (data: Uint8Array) => {
    const head = hex(data.subarray(0, 2));
    if (options.dropFirst?.includes(head) && !dropped.has(head)) {
      dropped.add(head);
      return;
    }
    if (head === "90 00" && data[2] === 0) return status(data, 0x03);
    if (state.asleep) {
      if (head === "90 00") return emit("90 00 39 00");
      return status(data, 0x0d);
    }
    switch (head) {
      case "90 00": {
        const frame = bytes("90 00 26 00 00 04 20 00 92 2c");
        const reply = new Uint8Array(64);
        reply.set(frame);
        reply.set(state.sensors[state.selected - 1]!.subarray(0, 19), 10);
        if (productId === ROCCAT_KONE_PRO_AIR_WIRELESS_PID) reply.set(bytes("04 13"), 30);
        reply[41] = state.sensors[state.selected - 1]![19]!;
        return emit(reply);
      }
      case "90 01":
        return emit(`90 01 0b 00 ${hex(state.lighting[state.selected - 1]!)}`);
      case "90 11":
        return emit(`90 11 19 00 ${state.table.map(hex).join(" ")}`);
      case "90 0a":
        return emit(`90 0a 04 00 ${options.battery ?? "00 32 00 00 e4 0a 36 00"}`);
      case "10 13":
        state.selected = data[4]!;
        return status(data);
      case "10 03":
        state.active = data[4]!;
        state.selected = data[4]!;
        return status(data);
      case "10 11":
        state.table[data[4]! - 1] = data.slice(5, 10);
        return status(data);
      case "10 50": {
        if (data[3] === 0x00) {
          const refusal = options.refuseSensorWrite ?? options.refuseSensor?.(data[4]!);
          if (refusal !== undefined) return status(data, refusal);
          const written = data.slice(4, 24);
          state.target = written[0]!;
          state.sensorWrites += 1;
          state.sensors[state.target - 1] = options.storeSensor?.(written, state.sensorWrites) ?? written;
        } else if (data[3] === 0x01) {
          const written = data.slice(4, 15);
          // The battery indication shows the level in its own colours (60 %: orange, 60 %, speed 7).
          state.lighting[state.target - 1] = written[0] === 0x0a ? bytes("0a 64 64 3c 07 f9 b9 50 f9 b9 50") : written;
        }
        return status(data);
      }
      default:
        return undefined;
    }
  };
  const device = {
    vendorId: ROCCAT_VENDOR_ID,
    productId,
    productName: "ROCCAT Kone Pro Air",
    opened: false,
    collections: [{ usagePage, usage: options.usage ?? ROCCAT_CONFIG_USAGE, featureReports: [], inputReports: [], outputReports: [], children: [] }],
    open: async () => { (device as { opened: boolean }).opened = true; },
    close: async () => { (device as { opened: boolean }).opened = false; },
    addEventListener: (_type: string, fn: (event: HIDInputReportEvent) => void) => { listener = fn; },
    removeEventListener: () => { listener = null; },
    sendReport: async (_id: number, data: Uint8Array) => {
      sent.push(new Uint8Array(data));
      options.onSend?.(data);
      muted = options.silent?.(data) ?? false;
      answer(new Uint8Array(data));
      muted = false;
    },
  } as unknown as HIDDevice;
  /** The requests sent after the opening sync, as their first bytes. */
  const requests = (count = 5) => sent.slice(1).map((frame) => hex(frame.subarray(0, count)));
  const writes = () => requests(4).filter((head) => head.startsWith("10 "));
  return { device, sent, state, requests, writes, emit };
}

test("isSupported needs the ROCCAT VID, a Kone Pro Air PID and its vendor collection", () => {
  assert.equal(RoccatHidClient.isSupported(fakeMouse().device), true);
  assert.equal(RoccatHidClient.isSupported(fakeMouse({ productId: ROCCAT_KONE_PRO_AIR_WIRED_PID }).device), true);
  assert.equal(RoccatHidClient.isSupported(fakeMouse({ usagePage: 0x01 }).device), false);
  assert.equal(RoccatHidClient.isSupported(fakeMouse({ usage: 0x02 }).device), false);
  assert.equal(RoccatHidClient.isSupported(fakeMouse({ productId: ROCCAT_KONE_XP_PID }).device), false);
  assert.equal(RoccatHidClient.isSupported(fakeMouse({ usagePage: ROCCAT_WIRED_CONFIG_USAGE_PAGE }).device), false,
    "the dongle's channel is on 0xFF00 only");
  assert.equal(RoccatHidClient.isSupported(
    fakeMouse({ productId: ROCCAT_KONE_PRO_AIR_WIRED_PID, usagePage: ROCCAT_CONFIG_USAGE_PAGE }).device,
  ), false, "the cable's channel is on 0xFF13 only");
});

test("readStatus reads the profile in use: stages, sensor, lighting, profiles, battery", async () => {
  const mouse = fakeMouse();
  mouse.state.sensors[0] = bytes("01 01 01 01 08 00 10 00 00 00 20 00 40 00 06 00 86 0f 00 04");
  mouse.state.lighting[0] = bytes("02 64 64 50 03 ff 00 00 00 50 ff");
  const status = await new RoccatHidClient(mouse.device).readStatus();
  assert.equal(hex(mouse.sent[0]!.subarray(0, 4)), "90 00 00 00", "syncs first with the bare info request");
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200], "stage 3 is switched off");
  assert.equal(status.activeDpiStage, 1);
  assert.equal(status.dpi, 800);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.angleSnapping, true);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.debounceMs, 4);
  assert.equal(status.activeProfile, 1);
  assert.equal(status.profileCount, 3);
  assert.equal(status.batteryPercent, 54);
  assert.equal(status.batteryState, "Discharging");
  assert.deepEqual(status.firmware, ["Mouse 4.32", "Dongle 4.19"]);
  assert.equal(status.connectionDetail, "2.4 GHz (Stellar Wireless) · onboard profile 1 of 3");
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(status.ui?.valuesVerified, true);
  assert.deepEqual(status.ui?.dpiStageEditor, { maxStages: 5, countEditable: true, minDpi: 50, maxDpi: 19000, stepDpi: 50 });
  assert.equal(status.lightingZones?.length, 2);
  const [left, right] = status.lightingZones!;
  assert.equal(left!.zone, "Left");
  assert.equal(left!.mode, "Breathing single");
  assert.equal(left!.color, "#ff0000");
  assert.equal(right!.color, "#0050ff");
  assert.equal(left!.speed, 3);
  assert.equal(left!.brightness, 80);
  assert.equal(mouse.writes().length, 0, "reading sends no writes");
});

test("an asleep mouse is reported, not failed", async () => {
  const status = await new RoccatHidClient(fakeMouse({ asleep: true }).device).readStatus();
  assert.equal(status.ui?.settingsReady, false);
  assert.match(status.ui?.statusNote ?? "", /does not answer/);
  assert.equal(status.batteryPercent, null);
});

test("over the cable there is no dongle firmware and the battery charges", async () => {
  const mouse = fakeMouse({ productId: ROCCAT_KONE_PRO_AIR_WIRED_PID, battery: "01 5a 01 00 fb 0b 5a 00" });
  const status = await new RoccatHidClient(mouse.device).readStatus();
  assert.deepEqual(status.firmware, ["Mouse 4.32"]);
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.batteryState, "Charging");
});

test("a stage DPI write sends the table entry, then block 0, and reads it back", async () => {
  const mouse = fakeMouse();
  const client = new RoccatHidClient(mouse.device);
  assert.equal(await client.setDpiStageValue(4, 19000), 19000);
  assert.deepEqual(mouse.writes(), ["10 11 06 00", "10 50 14 00"]);
  assert.equal(hex(mouse.state.sensors[0]!), "01 00 00 01 08 00 10 00 18 00 20 00 7c 01 07 00 06 0f 00 0a",
    "only stage 5 changed; bit 7 of byte 16 is cleared as the vendor software writes it");
  assert.equal(hex(mouse.state.table[0]!), "01 64 00 00 00", "the table entry is written back as read");
  assert.equal(mouse.requests(2).at(-1), "90 00", "the block is read back last");
});

test("a value the mouse already has is not written", async () => {
  const mouse = fakeMouse();
  await new RoccatHidClient(mouse.device).setPollingRate(1000);
  assert.deepEqual(mouse.writes(), []);
});

test("invalid values send nothing at all", async () => {
  const mouse = fakeMouse();
  const client = new RoccatHidClient(mouse.device);
  await assert.rejects(client.setDpi(19050), RangeError);
  await assert.rejects(client.setDpiStageValue(0, 425), RangeError);
  await assert.rejects(client.setPollingRate(2000), RangeError);
  await assert.rejects(client.setDebounceTime(11), RangeError);
  await assert.rejects(client.setLiftOffDistance("Medium"), RangeError);
  await assert.rejects(client.setProfile(6), RangeError);
  await assert.rejects(client.setLighting({ zone: "Left", mode: "Spectrum" } as unknown as MouseLighting), RangeError);
  assert.equal(mouse.sent.length, 0);
});

test("setDpi writes the stage in use", async () => {
  const mouse = fakeMouse();
  mouse.state.sensors[0] = bytes("01 00 00 01 00 00 12 00 00 00 00 00 00 00 08 00 06 00 ff 02");
  const client = new RoccatHidClient(mouse.device);
  assert.equal(await client.setDpi(1000), 1000);
  assert.equal(hex(mouse.state.sensors[0]!), "01 00 00 01 00 00 14 00 00 00 00 00 00 00 08 00 06 00 ff 02",
    "only stage 2 (in use) changed; the calibrated lift-off and the other bytes stay");
  assert.equal((await client.readStatus()).dpi, 1000);
});

test("stage positions count only the stages that are switched on", async () => {
  const mouse = fakeMouse();
  mouse.state.sensors[0] = bytes("01 00 00 03 08 00 10 00 00 00 20 00 40 00 07 00 86 0f 00 0a");
  const client = new RoccatHidClient(mouse.device);
  assert.equal(await client.setActiveDpiStage(1), 1);
  assert.equal(mouse.state.sensors[0]![3], 1, "position 1 is stage 2");
  await client.setDpiStageValue(2, 2000);
  assert.equal(hex(mouse.state.sensors[0]!.subarray(10, 12)), "28 00", "position 2 is stage 4 (stage 3 is off)");
});

test("the stage count switches stages on in order and off from the end, passing over the one in use", async () => {
  const mouse = fakeMouse();
  mouse.state.sensors[0] = bytes("01 00 00 01 08 00 10 00 00 00 00 00 00 00 07 00 86 0f 00 0a");
  const client = new RoccatHidClient(mouse.device);
  assert.equal(await client.setDpiStageCount(4), 4);
  assert.equal(hex(mouse.state.sensors[0]!.subarray(4, 14)), "08 00 10 00 10 00 10 00 00 00", "new stages copy the DPI before them");
  assert.equal(await client.setDpiStageCount(2), 2);
  assert.equal(hex(mouse.state.sensors[0]!.subarray(4, 14)), "08 00 10 00 00 00 00 00 00 00");
  assert.equal(await client.setDpiStageCount(1), 1);
  assert.equal(hex(mouse.state.sensors[0]!.subarray(3, 14)), "01 00 00 10 00 00 00 00 00 00 00",
    "stage 2 is in use, so stage 1 is switched off");
});

test("polling, lift-off and angle snapping go into block 0", async () => {
  const mouse = fakeMouse();
  const client = new RoccatHidClient(mouse.device);
  assert.equal(await client.setPollingRate(125), 125);
  assert.equal(await client.setLiftOffDistance("Low"), "Low");
  assert.equal(await client.setAngleSnapping(true), true);
  assert.equal(hex(mouse.state.sensors[0]!.subarray(0, 3)), "01 03 01");
  assert.equal(mouse.state.sensors[0]![14], 0x06);
});

test("the debounce time is written into every profile in use and the active one is selected again", async () => {
  const mouse = fakeMouse({ profiles: 3, active: 2 });
  assert.equal(await new RoccatHidClient(mouse.device).setDebounceTime(3), 3);
  assert.deepEqual(mouse.state.sensors.map((block) => block[19]), [3, 3, 3, 10, 10]);
  assert.equal(mouse.state.selected, 2);
  assert.equal(mouse.state.active, 2);
  const selections = mouse.requests().filter((head) => head.startsWith("10 13"));
  assert.deepEqual(selections, ["10 13 01 00 01", "10 13 01 00 02", "10 13 01 00 03", "10 13 01 00 02"]);
});

test("a zone's colour changes only that zone; effect, brightness and speed are shared", async () => {
  const mouse = fakeMouse();
  const client = new RoccatHidClient(mouse.device);
  const status = await client.readStatus();
  const right = status.lightingZones![1]!;
  const stored = await client.setLighting({ ...right, mode: "Breathing single", color: "#0050ff", speed: 3 });
  assert.equal(stored.zone, "Right");
  assert.equal(stored.color, "#0050ff");
  assert.equal(hex(mouse.state.lighting[0]!), "02 64 64 64 03 51 ff 00 00 50 ff");
  assert.deepEqual(mouse.writes().slice(-3), ["10 11 06 00", "10 50 14 00", "10 50 0b 01"],
    "block 0 goes first: block writes go to the profile in its byte 0");
});

test("the battery indication may read back in its own colours", async () => {
  const mouse = fakeMouse();
  const client = new RoccatHidClient(mouse.device);
  const left = (await client.readStatus()).lightingZones![0]!;
  const stored = await client.setLighting({ ...left, mode: "Battery" });
  assert.equal(stored.mode, "Battery");
  assert.equal(stored.color, "#f9b950");
});

test("a block that reads back different is written back as it was", async () => {
  const mouse = fakeMouse({ storeSensor: (written, count) => {
    if (count !== 1) return written;
    const wrong = new Uint8Array(written);
    wrong[1] = 0x02;
    return wrong;
  } });
  await assert.rejects(new RoccatHidClient(mouse.device).setPollingRate(125), /written back and read back as written/);
  assert.equal(mouse.state.sensors[0]![1], 0x00, "1000 Hz again");
});

test("a refused block write changed nothing and says so", async () => {
  const mouse = fakeMouse({ refuseSensorWrite: 0x04 });
  await assert.rejects(new RoccatHidClient(mouse.device).setPollingRate(125), /refused the sensor settings write \(error 0x04\)/);
  assert.equal(mouse.state.sensors[0]![1], 0x00);
});

test("a mouse that falls asleep before the write is reported as asleep", async () => {
  const mouse = fakeMouse({ refuseSensorWrite: 0x0d });
  await assert.rejects(new RoccatHidClient(mouse.device).setPollingRate(125), /does not answer/);
});

test("a profile stored in an odd state still takes the debounce time", async () => {
  const mouse = fakeMouse({ profiles: 2 });
  // Profile 2 points at stage 5, which is switched off.
  mouse.state.sensors[1] = bytes("02 00 00 04 08 00 10 00 18 00 20 00 00 00 07 00 00 0f 00 0a");
  assert.equal(await new RoccatHidClient(mouse.device).setDebounceTime(4), 4);
  assert.deepEqual(mouse.state.sensors.slice(0, 2).map((block) => block[19]), [4, 4]);
  assert.equal(mouse.state.sensors[1]![3], 4, "the stage byte stays as stored");
});

test("the profile count reaches the last slot in use, so every slot in use can be picked", async () => {
  const mouse = fakeMouse({ profiles: 2 });
  mouse.state.table[3] = bytes("01 64 00 00 00");
  const status = await new RoccatHidClient(mouse.device).readStatus();
  assert.equal(status.profileCount, 4);
});

test("a request the mouse drops is sent again", async () => {
  const mouse = fakeMouse({ dropFirst: ["90 11"] });
  const status = await new RoccatHidClient(mouse.device).readStatus();
  assert.equal(status.profileCount, 3);
  assert.equal(mouse.requests(2).filter((head) => head === "90 11").length, 2);
});

test("switching the profile activates it and checks the mouse uses it", async () => {
  const mouse = fakeMouse();
  const client = new RoccatHidClient(mouse.device);
  assert.equal(await client.setProfile(3), 3);
  assert.equal(mouse.state.active, 3);
  await assert.rejects(client.setProfile(4), /not in use/);
  assert.equal(mouse.writes().filter((head) => head === "10 03 01 00").length, 1, "an unused profile is not activated");
});

test("closing the device refuses work queued before it", async () => {
  const mouse = fakeMouse();
  const client = new RoccatHidClient(mouse.device);
  const pending = client.setPollingRate(125);
  await client.close();
  await assert.rejects(pending, /closed/);
  assert.equal(mouse.state.sensors[0]![1], 0x00);
});

test("closing during a write to another profile still selects the active profile again", async () => {
  let client: RoccatHidClient;
  let closing: Promise<void> | undefined;
  const mouse = fakeMouse({ profiles: 3, active: 2, onSend: (frame) => {
    // Close while profile 1 is selected for its debounce write.
    if (!closing && hex(frame.subarray(0, 5)) === "10 50 14 00 01") closing = client.close();
  } });
  client = new RoccatHidClient(mouse.device);
  await assert.rejects(client.setDebounceTime(3), /closed/);
  await closing;
  assert.equal(mouse.state.selected, 2);
  assert.equal(mouse.device.opened, false);
});

test("a close() during the status read is not reported as a verified status", async () => {
  let client: RoccatHidClient;
  let closing: Promise<void> | undefined;
  const mouse = fakeMouse({ onSend: (frame) => {
    if (!closing && hex(frame.subarray(0, 2)) === "90 0a") closing = client.close();
  } });
  client = new RoccatHidClient(mouse.device);
  const status = await client.readStatus();
  await closing;
  assert.equal(status.ui?.settingsReady, false);
  assert.match(status.ui?.statusNote ?? "", /closed/);
});

test("open() waits its turn, so only one sync is sent", async () => {
  const mouse = fakeMouse();
  const client = new RoccatHidClient(mouse.device);
  const [, status] = await Promise.all([client.open(), client.readStatus()]);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(mouse.sent.filter((frame) => hex(frame.subarray(0, 3)) === "90 00 00").length, 1);
});

test("reports nobody asked for are not kept, idle or while a request waits", async () => {
  // Button-function reports the mouse sends on its own.
  const buttons = () => { for (let index = 0; index < 50; index += 1) mouse.emit("90 07 02 00 41 00"); };
  const isButtonReport = (value: unknown) => value instanceof Uint8Array && value[0] === 0x90 && value[1] === 0x07;
  // Looks through the client's own fields, so a list of reports kept anywhere is found.
  const keepsButtonReport = () => Object.values(client).some((value) =>
    (Array.isArray(value) ? value : [value]).some(isButtonReport));
  const whileWaiting: boolean[] = [];
  const mouse = fakeMouse({ onSend: (frame) => {
    if (hex(frame.subarray(0, 2)) !== "90 0a") return;
    buttons();
    whileWaiting.push(keepsButtonReport());
  } });
  const client = new RoccatHidClient(mouse.device);
  const status = await client.readStatus();
  assert.ok(whileWaiting.length > 0);
  assert.ok(whileWaiting.every((kept) => !kept), "only the answer is kept while a request waits");
  assert.equal(status.batteryPercent, 54);
  buttons();
  assert.equal(keepsButtonReport(), false, "nothing is kept while idle");
  assert.equal((await client.readStatus()).ui?.settingsReady, true);
});

test("a profile selection whose answer is lost is undone", async () => {
  const mouse = fakeMouse({ profiles: 3, active: 2, silent: (frame) => hex(frame.subarray(0, 5)) === "10 13 01 00 01" });
  await assert.rejects(new RoccatHidClient(mouse.device).setDebounceTime(3), /did not answer the profile selection/);
  assert.equal(mouse.state.selected, 2, "the profile in use is selected again");
  assert.deepEqual(mouse.state.sensors.map((block) => block[19]), [10, 10, 10, 10, 10]);
});

test("a write that cannot be read back is reported as unconfirmed, not undone", async () => {
  let mouse: ReturnType<typeof fakeMouse>;
  mouse = fakeMouse({ silent: (frame) => hex(frame.subarray(0, 3)) === "90 00 04" && mouse.state.sensorWrites > 0 });
  await assert.rejects(new RoccatHidClient(mouse.device).setPollingRate(125), /accepted but could not be read back/);
  assert.equal(mouse.state.sensors[0]![1], 0x03, "the new value stays");
});

test("a debounce write that stops partway says which profiles have the new time", async () => {
  const mouse = fakeMouse({ profiles: 3, refuseSensor: (profile) => (profile === 2 ? 0x04 : undefined) });
  await assert.rejects(
    new RoccatHidClient(mouse.device).setDebounceTime(3),
    /profile 1 already has 3 ms; the profiles after profile 2 were not changed/,
  );
  assert.deepEqual(mouse.state.sensors.slice(0, 3).map((block) => block[19]), [3, 10, 10]);
  assert.equal(mouse.state.selected, 1);
});
