import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import {
  DONGLE_CMD,
  GEARHUB_BLUETOOTH_REPORT_ID,
  GEARHUB_BLUETOOTH_REPORT_SIZE,
  GEARHUB_BLUETOOTH_USAGE,
  GEARHUB_BLUETOOTH_USAGE_PAGE,
  GEARHUB_REPORT_SIZE,
  GEARHUB_VENDOR_ID,
  TARGET_MOUSE,
} from "@openmouse/protocol/gearhub";
import {
  RY6601_CMD,
  RY6601_PARAM,
  encodeRy6601Command,
} from "@openmouse/protocol/gearhub/ry6601";
import { createSupportedClient } from "../registry.ts";
import { GEARHUB_RY6601_HID_FILTERS } from "../vendors.ts";
import { FantechHidClient } from "../fantech/hid.ts";
import { GearHubHidClient } from "./hid.ts";
import { GearHubRy6601HidClient } from "./ry6601-hid.ts";

const CAPTURE = JSON.parse(
  readFileSync(new URL("../../../captures/xinmeng-m3.json", import.meta.url), "utf8"),
) as {
  wired: { productId: number; productName: string; replies: Record<string, string> };
  receiver: { productId: number; productName: string; replies: Record<string, string> };
  bluetooth: {
    productId: number;
    productName: string;
    usagePage: number;
    usage: number;
    reportId: number;
    reportSize: number;
    replies: Record<string, string>;
  };
};

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function vendorCollection(usagePage = 0xffff, usage = 0x02): HIDCollectionInfo {
  return {
    usagePage,
    usage,
    type: 0,
    children: [],
    inputReports: [],
    outputReports: [],
    featureReports: [],
  } as unknown as HIDCollectionInfo;
}

function validBit7(frame: Uint8Array): boolean {
  let sum = 0;
  for (let i = 0; i < 7; i++) sum = (sum + frame[i]) & 0xff;
  return frame[7] === ((255 - sum) & 0xff);
}

interface MockState {
  usbVersion: Uint8Array;
  allParams: Uint8Array;
  dpi: Uint8Array;
  keyMatrix: Uint8Array;
  mouseOnline: boolean;
  mouseBattery: number;
  ignoreWriteCmds?: Set<number>;
  failRelayAttempts?: number;
  overrideReplies?: Partial<Record<number, Uint8Array>>;
}

function createFakeRy6601Device(options: {
  transport: "direct" | "dongle";
  vendorId?: number;
  productId?: number;
  productName?: string;
  collections?: HIDCollectionInfo[];
  state?: Partial<MockState>;
}) {
  const base = options.transport === "direct" ? CAPTURE.wired : CAPTURE.receiver;
  const state: MockState = {
    usbVersion: fromHex(base.replies.usbVersion),
    allParams: fromHex(base.replies.allParams),
    dpi: fromHex(base.replies.dpi),
    keyMatrix: fromHex(base.replies.keyMatrix),
    mouseOnline: true,
    mouseBattery: 100,
    ...options.state,
  };

  const sent: Uint8Array[] = [];
  let opened = false;
  let lastReply = new Uint8Array(GEARHUB_REPORT_SIZE);
  let targetSelected = false;
  let pendingReply: Uint8Array | null = null;
  let relayFailuresRemaining = state.failRelayAttempts ?? 0;

  const handleMouseFrame = (frame: Uint8Array): Uint8Array => {
    // Missing Bit7 checksum echoes the exact request verbatim (hardware behavior).
    if (!validBit7(frame)) return new Uint8Array(frame);

    const cmd = frame[0];
    if (state.overrideReplies?.[cmd]) return new Uint8Array(state.overrideReplies[cmd]!);

    if (cmd === RY6601_CMD.GET_USB_VERSION) return new Uint8Array(state.usbVersion);
    if (cmd === RY6601_CMD.GET_ALL_PARAMS) return new Uint8Array(state.allParams);
    if (cmd === RY6601_CMD.GET_DPI) return new Uint8Array(state.dpi);
    if (cmd === RY6601_CMD.GET_ALL_KEYS) return new Uint8Array(state.keyMatrix);

    if (state.ignoreWriteCmds?.has(cmd)) return new Uint8Array(frame);

    if (cmd === RY6601_CMD.SET_REPORT_RATE) {
      state.allParams[RY6601_PARAM.REPORT_RATE] = frame[1];
      state.allParams[RY6601_PARAM.PROFILE_RATES + state.allParams[RY6601_PARAM.PROFILE]] = frame[1];
      return new Uint8Array(frame);
    }
    if (cmd === RY6601_CMD.SET_DEBOUNCE) {
      if (frame[1] > 0) state.allParams[RY6601_PARAM.DEBOUNCE] = frame[1];
      return new Uint8Array(frame);
    }
    if (cmd === RY6601_CMD.SET_SLEEP_24G) {
      state.allParams[RY6601_PARAM.SLEEP_24G] = frame[1];
      state.allParams[RY6601_PARAM.SLEEP_24G + 1] = frame[2];
      return new Uint8Array(frame);
    }
    if (cmd === RY6601_CMD.SET_SLEEP_BT) {
      state.allParams[RY6601_PARAM.SLEEP_BT] = frame[1];
      state.allParams[RY6601_PARAM.SLEEP_BT + 1] = frame[2];
      return new Uint8Array(frame);
    }
    if (cmd === RY6601_CMD.SET_LINE_REPAIR) {
      state.allParams[RY6601_PARAM.LINE_REPAIR] = frame[1];
      return new Uint8Array(frame);
    }
    if (cmd === RY6601_CMD.SET_WAVE_REPAIR) {
      state.allParams[RY6601_PARAM.WAVE_REPAIR] = frame[1];
      return new Uint8Array(frame);
    }
    if (cmd === RY6601_CMD.SET_DPI) {
      const next = new Uint8Array(frame);
      next[0] = RY6601_CMD.GET_DPI;
      state.dpi = next;
      return new Uint8Array(frame);
    }
    if (cmd === RY6601_CMD.SET_KEY) {
      const offset = frame[1] * 4;
      state.keyMatrix.set(frame.slice(8, 12), offset);
      return new Uint8Array(frame);
    }
    // Unsupported commands echo the request verbatim.
    return new Uint8Array(frame);
  };

  const device = {
    vendorId: options.vendorId ?? GEARHUB_VENDOR_ID,
    productId: options.productId ?? base.productId,
    productName: options.productName ?? base.productName,
    get opened() {
      return opened;
    },
    collections: options.collections ?? [vendorCollection()],
    open: async () => {
      opened = true;
    },
    close: async () => {
      opened = false;
    },
    sendFeatureReport: async (_id: number, data: ArrayBufferView | ArrayBuffer) => {
      const frame =
        data instanceof Uint8Array
          ? new Uint8Array(data)
          : ArrayBuffer.isView(data)
            ? new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
            : new Uint8Array(data.slice(0));
      sent.push(frame);

      if (options.transport === "direct") {
        lastReply = handleMouseFrame(frame);
        return;
      }

      const cmd = frame[0];
      if (cmd === DONGLE_CMD.SELECT_TARGET) {
        targetSelected = frame[1] === TARGET_MOUSE;
        pendingReply = null;
        return;
      }
      if (cmd === DONGLE_CMD.GET_STATUS) {
        const status = new Uint8Array(GEARHUB_REPORT_SIZE);
        status[0] = pendingReply !== null ? 1 : 0;
        status[2] = state.mouseBattery;
        status[3] = 1;
        status[4] = state.mouseOnline ? 0 : 1;
        status[5] = state.mouseOnline ? 1 : 0;
        status[6] = 2;
        lastReply = status;
        return;
      }
      if (cmd === DONGLE_CMD.NOTICE_READ) {
        lastReply = pendingReply ?? new Uint8Array(GEARHUB_REPORT_SIZE);
        pendingReply = null;
        return;
      }
      if (!targetSelected || !state.mouseOnline) {
        pendingReply = null;
        return;
      }
      if (relayFailuresRemaining > 0) {
        relayFailuresRemaining -= 1;
        pendingReply = null;
        return;
      }
      pendingReply = handleMouseFrame(frame);
    },
    receiveFeatureReport: async () =>
      new DataView(lastReply.buffer.slice(lastReply.byteOffset, lastReply.byteOffset + lastReply.byteLength)),
  } as unknown as HIDDevice;

  return { device, sent, state };
}

describe("GearHubRy6601HidClient", () => {
  it("claims 0x5043 and 0x5045 exclusively from GearHub block and Fantech drivers", () => {
    for (const transport of ["direct", "dongle"] as const) {
      const { device } = createFakeRy6601Device({ transport });
      assert.equal(GearHubRy6601HidClient.isSupported(device), true);
      assert.equal(GearHubHidClient.isSupported(device), false);
      assert.equal(FantechHidClient.isSupported(device), false);
      assert.ok(createSupportedClient(device) instanceof GearHubRy6601HidClient);
    }

    assert.equal(
      GearHubRy6601HidClient.isSupported(createFakeRy6601Device({ transport: "direct", productId: 0x402d }).device),
      false,
    );
    assert.equal(
      GearHubRy6601HidClient.isSupported(createFakeRy6601Device({ transport: "direct", productId: 0x503d }).device),
      false,
    );
    assert.equal(
      GearHubRy6601HidClient.isSupported(
        createFakeRy6601Device({ transport: "direct", collections: [vendorCollection(0xffff, 0x01)] }).device,
      ),
      false,
    );
    assert.equal(
      GearHubRy6601HidClient.isSupported(createFakeRy6601Device({ transport: "direct", vendorId: 0x046d }).device),
      false,
    );
  });

  it("decodes captured wired Xinmeng M3 status accurately", async () => {
    const { device } = createFakeRy6601Device({ transport: "direct" });
    const client = new GearHubRy6601HidClient(device);
    const status = await client.readStatus();

    assert.equal(status.brand, "XINMENG");
    assert.equal(status.name, "XINMENG M3");
    assert.equal(status.connectionType, "Wired");
    assert.equal(status.connectionDetail, "USB");
    assert.equal(status.batteryPercent, null);
    assert.equal(status.batteryState, "Unknown");
    assert.equal(status.dpi, 800);
    assert.equal(status.dpiY, 800);
    assert.deepEqual(status.dpiStages, [800]);
    assert.deepEqual(status.dpiStageColors, ["#ff0000"]);
    assert.equal(status.activeDpiStage, 0);
    assert.equal(status.pollingRateHz, 1000);
    assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
    assert.equal(status.debounceMs, 6);
    assert.equal(status.sleepTimeout, 30);
    assert.equal(status.angleSnapping, false);
    assert.equal(status.rippleControl, false);
    assert.equal(status.liftOffDistance, null);
    assert.deepEqual(status.supportedLiftOffDistances, []);
    assert.equal(status.ui?.family, "gearhub");
    assert.equal(status.ui?.settingsReady, true);
    assert.equal(status.ui?.valuesVerified, true);
    assert.equal(status.ui?.dpiStageEditor?.maxStages, 8);
    assert.equal(status.ui?.dpiStageEditor?.countEditable, true);
    assert.equal(status.ui?.hideMotionSync, true);
    assert.equal(status.ui?.pollingNote, undefined);
    assert.equal(status.ui?.statusNote, undefined);
    assert.deepEqual(status.firmware, ["v1.00", "PixArt PAW3311"]);
    assert.deepEqual(status.buttonMappings, {
      Left: "Left Click",
      Right: "Right Click",
      Middle: "Middle Click",
      Back: "Back",
      Forward: "Forward",
      DPI: "DPI Loop",
    });
    assert.deepEqual(client.getDebounceOptions(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("decodes captured 2.4 GHz Xinmeng M3 status through the relay without 0xFE 0x40", async () => {
    const { device, sent } = createFakeRy6601Device({ transport: "dongle" });
    const client = new GearHubRy6601HidClient(device);
    const status = await client.readStatus();

    assert.equal(status.brand, "XINMENG");
    assert.equal(status.name, "XINMENG M3");
    assert.equal(status.connectionType, "Wireless");
    assert.equal(status.connectionDetail, "2.4 GHz");
    assert.equal(status.batteryPercent, 100);
    assert.equal(status.batteryState, "Unknown");
    assert.equal(status.dpi, 800);
    assert.equal(status.pollingRateHz, 1000);
    assert.ok(sent.some((f) => f[0] === DONGLE_CMD.SELECT_TARGET && f[1] === TARGET_MOUSE));
    assert.ok(sent.some((f) => f[0] === DONGLE_CMD.NOTICE_READ));
    assert.equal(sent.some((f) => f[0] === 0xfe), false, "0xFE 0x40 is not used on 0x5045");
  });

  it("surfaces offline receiver errors and locks out writes until verified again", async () => {
    const { device, state } = createFakeRy6601Device({ transport: "dongle" });
    const client = new GearHubRy6601HidClient(device);
    await client.readStatus();

    state.mouseOnline = false;
    await assert.rejects(() => client.readStatus(), /asleep/);
    await assert.rejects(() => client.setPollingRate(500), /unverified/);
  });

  it("keeps unrecognized RY6601 device ids read-only", async () => {
    const unknownId = encodeRy6601Command([RY6601_CMD.GET_USB_VERSION, 0xc8, 0x0b, 0x00, 0x00, 0x00, 0x01]);
    const { device, sent } = createFakeRy6601Device({
      transport: "direct",
      state: { usbVersion: unknownId },
    });
    const client = new GearHubRy6601HidClient(device);
    const status = await client.readStatus();

    assert.equal(status.brand, "GearHub");
    assert.equal(status.ui?.settingsReady, false);
    assert.equal(status.ui?.valuesVerified, true);
    assert.equal(status.ui?.dpiStageEditor?.countEditable, false);
    assert.equal(status.name, "GearHub RY6601 mouse");
    assert.match(status.ui?.statusNote ?? "", /3016.*read-only/);

    const beforeWrites = sent.length;
    await assert.rejects(() => client.setPollingRate(500), /unverified/);
    await assert.rejects(() => client.setDebounceTime(4), /unverified/);
    await assert.rejects(() => client.setDpi(1600), /unverified/);
    await assert.rejects(() => client.setButtonMapping("Back", "Middle Click"), /unverified/);
    assert.equal(sent.length, beforeWrites, "no write frames sent for unverified device id");
  });

  it("writes every verified setting, preserves disabled DPI slots and slot 6, and confirms readback", async () => {
    // Enable non-contiguous slots 0 and 2 (slot 1 disabled 0x0) to verify wire-slot preservation.
    const customDpi = fromHex(CAPTURE.wired.replies.dpi);
    customDpi[8 + 2 * 2] = 1600 & 0xff;
    customDpi[9 + 2 * 2] = (1600 >> 8) & 0xff;
    customDpi[24 + 2 * 2] = 1600 & 0xff;
    customDpi[25 + 2 * 2] = (1600 >> 8) & 0xff;

    const { device, state } = createFakeRy6601Device({
      transport: "direct",
      state: { dpi: customDpi },
    });
    const client = new GearHubRy6601HidClient(device);
    const initial = await client.readStatus();
    assert.deepEqual(initial.dpiStages, [800, 1600]);

    assert.equal(await client.setPollingRate(500), 500);
    assert.equal(await client.setDebounceTime(4), 4);
    assert.equal(await client.setSleepTimeout(300), 300);
    assert.equal(await client.setAngleSnapping(true), true);
    assert.equal(await client.setRippleControl(true), true);
    assert.equal(await client.setDpiStageValue(1, 3200), 3200);
    assert.equal(await client.setDpiStageColor(1, "#123456"), "#123456");
    assert.equal(await client.setActiveDpiStage(1), 1);
    assert.equal(await client.setDpi(1200, 1600), 1200);
    await client.setButtonMapping("Back", "Middle Click");
    await client.setButtonMapping("Forward", "DPI +");

    // Disabled slot 1 stayed 0x0 with its green color; slot 6 (Pair) stayed intact.
    assert.equal(state.dpi[8 + 1 * 2] | (state.dpi[9 + 1 * 2] << 8), 0);
    assert.deepEqual([...state.dpi.slice(40 + 1 * 3, 40 + 2 * 3)], [0x00, 0xff, 0x00]);
    assert.deepEqual([...state.keyMatrix.slice(6 * 4, 7 * 4)], [0x0a, 0x05, 0x00, 0x00]);

    const after = await client.readStatus();
    assert.equal(after.pollingRateHz, 500);
    assert.equal(after.debounceMs, 4);
    assert.equal(after.sleepTimeout, 300);
    assert.equal(after.angleSnapping, true);
    assert.equal(after.rippleControl, true);
    assert.equal(after.activeDpiStage, 1);
    assert.equal(after.dpi, 1200);
    assert.equal(after.dpiY, 1600);
    assert.deepEqual(after.dpiStageColors, ["#ff0000", "#123456"]);
    assert.equal(after.buttonMappings?.Back, "Middle Click");
    assert.equal(after.buttonMappings?.Forward, "DPI +");

    // 0 ms debounce is rejected without hitting the wire.
    await assert.rejects(() => client.setDebounceTime(0), /between 1 and 10/);
  });

  it("maps UI stage index through visibleDpiSlots in setDpiForStage when leading slots are disabled", async () => {
    const dpiLeadingDisabled = fromHex(CAPTURE.wired.replies.dpi);
    // Disable wire slot 0 (0x0) and enable wire slot 1 (800x800), activeIndex = 1.
    dpiLeadingDisabled[2] = 1;
    dpiLeadingDisabled[8] = 0;
    dpiLeadingDisabled[9] = 0;
    dpiLeadingDisabled[24] = 0;
    dpiLeadingDisabled[25] = 0;
    dpiLeadingDisabled[10] = 800 & 0xff;
    dpiLeadingDisabled[11] = (800 >> 8) & 0xff;
    dpiLeadingDisabled[26] = 800 & 0xff;
    dpiLeadingDisabled[27] = (800 >> 8) & 0xff;

    const { device } = createFakeRy6601Device({
      transport: "direct",
      state: { dpi: dpiLeadingDisabled },
    });
    const client = new GearHubRy6601HidClient(device);
    const status = await client.readStatus();
    assert.deepEqual(status.dpiStages, [800]);
    assert.equal(status.activeDpiStage, 0);

    await client.setDpiForStage(1200, 1600, 0);
    const raw = await client.getDpi();
    assert.equal(raw.stages[0].x, 0);
    assert.equal(raw.stages[0].y, 0);
    assert.equal(raw.stages[1].x, 1200);
    assert.equal(raw.stages[1].y, 1600);
  });

  it("enables and disables DPI stages 1..8 via setDpiStageCount while preserving all 8 slot colors", async () => {
    const { device } = createFakeRy6601Device({ transport: "direct" });
    const client = new GearHubRy6601HidClient(device);
    const initial = await client.readStatus();
    assert.deepEqual(initial.dpiStages, [800]);
    const originalColors = (await client.getDpi()).stages.map((s) => s.rgb);

    // Expand 1 -> 3 stages.
    assert.equal(await client.setDpiStageCount(3), 3);
    const after3 = await client.readStatus();
    assert.deepEqual(after3.dpiStages, [800, 800, 800]);
    assert.deepEqual(after3.dpiStageColors, ["#ff0000", "#00ff00", "#0000ff"]);
    assert.deepEqual((await client.getDpi()).stages.map((s) => s.rgb), originalColors);

    // Edit newly enabled stages and switch active to stage 2, then shrink 3 -> 1.
    await client.setDpiStageValue(1, 1600);
    await client.setDpiStageValue(2, 3200);
    assert.equal(await client.setActiveDpiStage(2), 2);
    assert.equal(await client.setDpiStageCount(1), 1);

    const after1 = await client.readStatus();
    assert.deepEqual(after1.dpiStages, [800]);
    assert.equal(after1.activeDpiStage, 0);
    const finalRaw = await client.getDpi();
    assert.equal(finalRaw.activeIndex, 0);
    assert.deepEqual(finalRaw.stages.slice(1).map((s) => [s.x, s.y]), Array(7).fill([0, 0]));
    assert.deepEqual(finalRaw.stages.map((s) => s.rgb), originalColors);

    // Rejects invalid counts and readback mismatches.
    await assert.rejects(() => client.setDpiStageCount(0), /between 1 and 8/);
    await assert.rejects(() => client.setDpiStageCount(9), /between 1 and 8/);
    await assert.rejects(() => client.setDpiStageCount(1.5), /between 1 and 8/);

    const { device: ignoredDev } = createFakeRy6601Device({
      transport: "direct",
      state: { ignoreWriteCmds: new Set([RY6601_CMD.SET_DPI]) },
    });
    const ignoredClient = new GearHubRy6601HidClient(ignoredDev);
    await ignoredClient.readStatus();
    await assert.rejects(() => ignoredClient.setDpiStageCount(2), /was not kept/);
  });

  it("rejects writes whose readback does not match", async () => {
    const { device } = createFakeRy6601Device({
      transport: "direct",
      state: { ignoreWriteCmds: new Set([RY6601_CMD.SET_REPORT_RATE, RY6601_CMD.SET_DEBOUNCE]) },
    });
    const client = new GearHubRy6601HidClient(device);
    await client.readStatus();

    await assert.rejects(() => client.setPollingRate(500), /was not kept/);
    await assert.rejects(() => client.setDebounceTime(4), /was not kept/);
  });

  it("rejects loopback echoes, all-zero replies, and stale keymatrix command bytes", async () => {
    const loopback9f = encodeRy6601Command([RY6601_CMD.GET_ALL_PARAMS]);
    const { device: devLoop } = createFakeRy6601Device({
      transport: "direct",
      state: { overrideReplies: { [RY6601_CMD.GET_ALL_PARAMS]: loopback9f } },
    });
    await assert.rejects(() => new GearHubRy6601HidClient(devLoop).getAllParams(), /not answered/);

    const { device: devZero } = createFakeRy6601Device({
      transport: "direct",
      state: { overrideReplies: { [RY6601_CMD.GET_DPI]: new Uint8Array(64) } },
    });
    await assert.rejects(() => new GearHubRy6601HidClient(devZero).getDpi(), /not answered/);

    const staleKeys = new Uint8Array(64);
    staleKeys[0] = 0x9f;
    const { device: devStale } = createFakeRy6601Device({
      transport: "direct",
      state: { overrideReplies: { [RY6601_CMD.GET_ALL_KEYS]: staleKeys } },
    });
    await assert.rejects(() => new GearHubRy6601HidClient(devStale).getKeyMatrix(), /stale/);
  });

  it("retries failed 2.4 GHz relays and releases the receiver with 0xF6 0x00", async () => {
    const { device, sent } = createFakeRy6601Device({
      transport: "dongle",
      state: { failRelayAttempts: 2 },
    });
    const client = new GearHubRy6601HidClient(device);
    const id = await client.getIdentity();
    assert.equal(id.deviceId, 3854);
    const releases = sent.filter((f) => f[0] === DONGLE_CMD.SELECT_TARGET && f[1] === 0x00);
    assert.equal(releases.length, 2);
  });

  it("serializes concurrent operations through the command queue", async () => {
    const { device } = createFakeRy6601Device({ transport: "dongle" });
    const client = new GearHubRy6601HidClient(device);
    await client.readStatus();

    const [rate, debounce] = await Promise.all([
      client.setPollingRate(250),
      client.setDebounceTime(3),
    ]);
    assert.equal(rate, 250);
    assert.equal(debounce, 3);
    const status = await client.readStatus();
    assert.equal(status.pollingRateHz, 250);
    assert.equal(status.debounceMs, 3);
  });
});

interface FakeBluetoothOptions {
  emitWriteAck?: boolean;
  echo?: boolean;
  battery?: number;
  batteryMarker?: number;
  silent?: boolean;
  deviceId?: number;
  sleep24gSeconds?: number;
  sleepBtSeconds?: number;
}

function fakeBluetoothRy6601(opts: FakeBluetoothOptions = {}) {
  const emitWriteAck = opts.emitWriteAck ?? true;
  const echo = opts.echo ?? false;
  const battery = opts.battery ?? 100;
  const batteryMarker = opts.batteryMarker ?? 0x77;
  const silent = opts.silent ?? false;

  const usbVersion = fromHex(CAPTURE.bluetooth.replies.usbVersion);
  if (opts.deviceId !== undefined) {
    usbVersion[1] = opts.deviceId & 0xff;
    usbVersion[2] = (opts.deviceId >> 8) & 0xff;
    usbVersion[3] = (opts.deviceId >> 16) & 0xff;
    usbVersion[4] = (opts.deviceId >>> 24) & 0xff;
  }
  const allParams = fromHex(CAPTURE.bluetooth.replies.allParams);
  if (opts.sleep24gSeconds !== undefined) {
    allParams[RY6601_PARAM.SLEEP_24G] = opts.sleep24gSeconds & 0xff;
    allParams[RY6601_PARAM.SLEEP_24G + 1] = (opts.sleep24gSeconds >> 8) & 0xff;
  }
  if (opts.sleepBtSeconds !== undefined) {
    allParams[RY6601_PARAM.SLEEP_BT] = opts.sleepBtSeconds & 0xff;
    allParams[RY6601_PARAM.SLEEP_BT + 1] = (opts.sleepBtSeconds >> 8) & 0xff;
  }
  let dpi = fromHex(CAPTURE.bluetooth.replies.dpi);
  const keyMatrix = fromHex(CAPTURE.bluetooth.replies.keyMatrix);
  const writeAck = fromHex(CAPTURE.bluetooth.replies.writeAck);

  const listeners = new Set<(event: HIDInputReportEvent) => void>();
  const sent: Uint8Array[] = [];

  const emitReport = (reportId: number, payload: Uint8Array, offset = 0) => {
    const buffer = new Uint8Array(offset + payload.length + 4);
    buffer.set(payload, offset);
    for (const listener of listeners) {
      listener({
        reportId,
        data: new DataView(buffer.buffer, offset, payload.length),
      } as HIDInputReportEvent);
    }
  };

  const device = {
    vendorId: GEARHUB_VENDOR_ID,
    productId: CAPTURE.bluetooth.productId,
    productName: CAPTURE.bluetooth.productName,
    opened: true,
    collections: [
      vendorCollection(GEARHUB_BLUETOOTH_USAGE_PAGE, GEARHUB_BLUETOOTH_USAGE),
    ],
    open: async () => {},
    close: async () => {},
    addEventListener: (_: string, fn: (event: HIDInputReportEvent) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (event: HIDInputReportEvent) => void) => listeners.delete(fn),
    sendFeatureReport: async () => {
      throw new Error("Bluetooth RY6601 does not use feature reports");
    },
    receiveFeatureReport: async () => {
      throw new Error("Bluetooth RY6601 does not use feature reports");
    },
    sendReport: async (reportId: number, data: Uint8Array) => {
      assert.equal(reportId, GEARHUB_BLUETOOTH_REPORT_ID);
      assert.equal(data.length, GEARHUB_BLUETOOTH_REPORT_SIZE);
      sent.push(data.slice());
      if (silent) return;

      if (data[0] === 0x77) {
        assert.ok(
          data.slice(1).every((b) => b === 0),
          "battery poll has neither 0x55 envelope nor Bit7 checksum",
        );
        const resp = echo ? data.slice() : new Uint8Array(GEARHUB_BLUETOOTH_REPORT_SIZE);
        if (!echo) resp.set([batteryMarker, battery, 0x00, 0x01]);
        emitReport(GEARHUB_BLUETOOTH_REPORT_ID, resp);
        return;
      }

      assert.equal(data[0], 0x55);
      const block = data.slice(1);
      let sum = 0;
      for (let i = 0; i < 7; i++) sum = (sum + block[i]) & 0xff;
      assert.equal(block[7], (255 - sum) & 0xff, "Bit7 checksum must match");

      const cmd = block[0];
      if (cmd < 0x80) {
        if (cmd === RY6601_CMD.SET_REPORT_RATE) {
          allParams[RY6601_PARAM.REPORT_RATE] = block[1];
          allParams[RY6601_PARAM.PROFILE_RATES] = block[1];
        } else if (cmd === RY6601_CMD.SET_DEBOUNCE) {
          if (block[1] > 0) allParams[RY6601_PARAM.DEBOUNCE] = block[1];
        } else if (cmd === RY6601_CMD.SET_SLEEP_24G) {
          allParams[RY6601_PARAM.SLEEP_24G] = block[1];
          allParams[RY6601_PARAM.SLEEP_24G + 1] = block[2];
        } else if (cmd === RY6601_CMD.SET_SLEEP_BT) {
          allParams[RY6601_PARAM.SLEEP_BT] = block[1];
          allParams[RY6601_PARAM.SLEEP_BT + 1] = block[2];
        } else if (cmd === RY6601_CMD.SET_LINE_REPAIR) {
          allParams[RY6601_PARAM.LINE_REPAIR] = block[1];
        } else if (cmd === RY6601_CMD.SET_WAVE_REPAIR) {
          allParams[RY6601_PARAM.WAVE_REPAIR] = block[1];
        } else if (cmd === RY6601_CMD.SET_DPI) {
          const next = block.slice();
          next[0] = RY6601_CMD.GET_DPI;
          dpi = next;
        } else if (cmd === RY6601_CMD.SET_KEY) {
          const offset = block[1] * 4;
          keyMatrix.set(block.subarray(8, 12), offset);
        }
        if (emitWriteAck) {
          emitReport(GEARHUB_BLUETOOTH_REPORT_ID, writeAck.slice());
        }
        return;
      }

      const reply = new Uint8Array(GEARHUB_BLUETOOTH_REPORT_SIZE);
      reply[0] = 0x55;
      if (echo) {
        reply.set(block, 1);
      } else if (cmd === RY6601_CMD.GET_USB_VERSION) {
        reply.set(usbVersion, 1);
      } else if (cmd === RY6601_CMD.GET_ALL_PARAMS) {
        reply.set(allParams, 1);
      } else if (cmd === RY6601_CMD.GET_DPI) {
        reply.set(dpi, 1);
      } else if (cmd === RY6601_CMD.GET_ALL_KEYS) {
        reply.set(keyMatrix, 1);
      } else {
        reply.set(block, 1);
      }
      emitReport(GEARHUB_BLUETOOTH_REPORT_ID, reply);
    },
  } as unknown as HIDDevice;

  return { device, listeners, sent, emitReport };
}

describe("GearHubRy6601HidClient Bluetooth (3151:503C)", () => {
  it("claims 3151:503C on FF55:0202 exclusively without overlapping GearHub-V5 or Fantech", () => {
    const { device } = fakeBluetoothRy6601();
    assert.ok(
      GEARHUB_RY6601_HID_FILTERS.some(
        (f) =>
          f.vendorId === GEARHUB_VENDOR_ID &&
          f.productId === 0x503c &&
          f.usagePage === GEARHUB_BLUETOOTH_USAGE_PAGE &&
          f.usage === GEARHUB_BLUETOOTH_USAGE,
      ),
    );
    assert.equal(GearHubRy6601HidClient.isSupported(device), true);
    assert.equal(GearHubHidClient.isSupported(device), false);
    assert.equal(FantechHidClient.isSupported(device), false);
    assert.ok(createSupportedClient(device) instanceof GearHubRy6601HidClient);

    // Wrong usagePage for Bluetooth PID, and Bluetooth usagePage on wired PID, must be rejected.
    assert.equal(
      GearHubRy6601HidClient.isSupported({
        ...device,
        collections: [vendorCollection(0xffff, 0x02)],
      } as HIDDevice),
      false,
    );
    assert.equal(
      GearHubRy6601HidClient.isSupported({
        ...device,
        productId: 0x5043,
        collections: [vendorCollection(GEARHUB_BLUETOOTH_USAGE_PAGE, GEARHUB_BLUETOOTH_USAGE)],
      } as HIDDevice),
      false,
    );
  });

  it("reads Bluetooth status and performs all verified writes with 0x66 ACKs and zero leaked listeners", async () => {
    const { device, listeners } = fakeBluetoothRy6601({
      sleep24gSeconds: 30,
      sleepBtSeconds: 60,
    });
    const client = new GearHubRy6601HidClient(device);
    const status = await client.readStatus();

    assert.equal(status.brand, "XINMENG");
    assert.equal(status.name, "XINMENG M3");
    assert.equal(status.connectionType, "Wireless");
    assert.equal(status.connectionDetail, "Bluetooth");
    assert.equal(status.ui?.settingsReady, true);
    assert.equal(status.ui?.valuesVerified, true);
    assert.match(status.ui?.pollingNote ?? "", /stored profile rate/i);
    assert.equal(status.batteryPercent, 100);
    assert.equal(status.batteryState, "Unknown");
    assert.equal(status.sleepTimeout, 60, "Bluetooth status reads sleepBtSeconds, not sleep24gSeconds");
    assert.equal(status.dpi, 800);
    assert.equal(status.dpiY, 800);
    assert.equal(status.buttonMappings?.Forward, "Forward");
    assert.equal(status.buttonMappings?.Back, "Back");
    assert.equal(listeners.size, 0);

    assert.equal(await client.setPollingRate(500), 500);
    assert.equal(await client.setDebounceTime(4), 4);
    await assert.rejects(() => client.setDebounceTime(0), /between 1 and 10/);
    assert.equal(await client.setSleepTimeout(300), 300);
    assert.equal(await client.setAngleSnapping(true), true);
    assert.equal(await client.setRippleControl(true), true);
    assert.equal(await client.setDpi(800, 1200), 800);
    assert.equal(await client.setDpiStageColor(0, "#00aaff"), "#00aaff");
    await client.setButtonMapping("Forward", "Middle Click");
    await client.setButtonMapping("Back", "DPI Loop");

    const after = await client.readStatus();
    assert.equal(after.pollingRateHz, 500);
    assert.equal(after.debounceMs, 4);
    assert.equal(after.sleepTimeout, 300);
    assert.equal(after.angleSnapping, true);
    assert.equal(after.rippleControl, true);
    assert.equal(after.dpi, 800);
    assert.equal(after.dpiY, 1200);
    assert.deepEqual(after.dpiStageColors, ["#00aaff"]);
    assert.equal(after.buttonMappings?.Forward, "Middle Click");
    assert.equal(after.buttonMappings?.Back, "DPI Loop");
    assert.equal(listeners.size, 0);
  });

  it("completes Bluetooth writes cleanly via readback even when 0x66 ACK is omitted", async () => {
    const { device, listeners } = fakeBluetoothRy6601({ emitWriteAck: false });
    const client = new GearHubRy6601HidClient(device);
    await client.readStatus();

    assert.equal(await client.setDpi(1600), 1600);
    assert.equal(listeners.size, 0);
    const after = await client.readStatus();
    assert.equal(after.dpi, 1600);
    assert.equal(listeners.size, 0);
  });

  it("handles Bluetooth battery 0%/100%, rejects invalid/sleeping/echoed polls, and degrades gracefully in readStatus", async () => {
    for (const percent of [0, 100]) {
      const { device, listeners } = fakeBluetoothRy6601({ battery: percent });
      assert.equal(await new GearHubRy6601HidClient(device).getBluetoothBattery(), percent);
      assert.equal(listeners.size, 0);
    }

    for (const opts of [
      { echo: true },
      { battery: 255 },
      { batteryMarker: 0x88 },
    ]) {
      const { device, listeners } = fakeBluetoothRy6601(opts);
      await assert.rejects(
        () => new GearHubRy6601HidClient(device).getBluetoothBattery(),
        /echoed|invalid|sleeping/,
      );
      assert.equal(listeners.size, 0);
    }

    const { device } = fakeBluetoothRy6601({ battery: 255 });
    const status = await new GearHubRy6601HidClient(device).readStatus();
    assert.equal(status.batteryPercent, null);
    assert.equal(status.dpi, 800);
  });

  it("ignores unrelated/malformed BLE reports, respects DataView offsets, and cleans up on loopback/timeout/send failure", async () => {
    const { device, listeners, emitReport } = fakeBluetoothRy6601({ silent: true });
    const client = new GearHubRy6601HidClient(device);

    const pending = client.getIdentity();
    await new Promise((resolve) => setImmediate(resolve));
    emitReport(GEARHUB_BLUETOOTH_REPORT_ID, new Uint8Array(64)); // truncated
    emitReport(GEARHUB_BLUETOOTH_REPORT_ID, new Uint8Array(66)); // oversized
    const reply = new Uint8Array(GEARHUB_BLUETOOTH_REPORT_SIZE);
    reply[0] = 0x55;
    reply.set(fromHex(CAPTURE.bluetooth.replies.usbVersion), 1);
    emitReport(5, reply); // wrong report ID (mouse movement)
    emitReport(GEARHUB_BLUETOOTH_REPORT_ID, fromHex(CAPTURE.bluetooth.replies.writeAck)); // stray 0x66 ACK
    emitReport(GEARHUB_BLUETOOTH_REPORT_ID, fromHex(CAPTURE.bluetooth.replies.battery)); // stray 0x77 battery
    const stale = new Uint8Array(GEARHUB_BLUETOOTH_REPORT_SIZE);
    stale[0] = 0x55;
    stale.set(fromHex(CAPTURE.bluetooth.replies.allParams), 1);
    emitReport(GEARHUB_BLUETOOTH_REPORT_ID, stale); // wrong opcode
    assert.equal(listeners.size, 1);

    emitReport(GEARHUB_BLUETOOTH_REPORT_ID, reply, 5); // non-zero DataView byteOffset
    assert.deepEqual(await pending, { deviceId: 3854, usbVersion: 0x0100 });
    assert.equal(listeners.size, 0);

    // Timeout cleans up listener.
    await assert.rejects(() => client.getIdentity(), /did not answer/);
    assert.equal(listeners.size, 0);

    // Loopback echo is rejected and cleans up listener.
    const { device: echoDev, listeners: echoListeners } = fakeBluetoothRy6601({ echo: true });
    await assert.rejects(() => new GearHubRy6601HidClient(echoDev).getIdentity(), /not answered/);
    assert.equal(echoListeners.size, 0);

    // sendReport rejection cleans up listener.
    const { device: failDev, listeners: failListeners } = fakeBluetoothRy6601();
    failDev.sendReport = async () => {
      throw new Error("BLE send failed");
    };
    await assert.rejects(() => new GearHubRy6601HidClient(failDev).getIdentity(), /BLE send failed/);
    assert.equal(failListeners.size, 0);
  });

  it("refuses writes over Bluetooth for unrecognized device ids", async () => {
    const { device, listeners } = fakeBluetoothRy6601({ deviceId: 3016 });
    const client = new GearHubRy6601HidClient(device);
    const status = await client.readStatus();
    assert.equal(status.brand, "GearHub");
    assert.equal(status.ui?.settingsReady, false);
    assert.equal(status.ui?.valuesVerified, true);
    assert.equal(status.ui?.dpiStageEditor?.countEditable, false);
    assert.match(status.ui?.statusNote ?? "", /3016.*read-only/i);
    await assert.rejects(() => client.setDpi(1600), /verified device id/);
    assert.equal(listeners.size, 0);
  });

  it("invalidates visibleDpiSlots when setDpiStageCount readback fails and rebuilds from the live table", async () => {
    const dpi = fromHex(CAPTURE.wired.replies.dpi);
    // Start with only wire slot 1 enabled (slot 0 disabled = 0x0, slot 1 = 1600x1600).
    dpi[8] = 0;
    dpi[9] = 0;
    dpi[24] = 0;
    dpi[25] = 0;
    dpi[10] = 1600 & 0xff;
    dpi[11] = (1600 >> 8) & 0xff;
    dpi[26] = 1600 & 0xff;
    dpi[27] = (1600 >> 8) & 0xff;
    dpi[2] = 1;

    const { device, state } = createFakeRy6601Device({ transport: "direct", state: { dpi } });
    const client = new GearHubRy6601HidClient(device);
    const status = await client.readStatus();
    assert.deepEqual(status.dpiStages, [1600]);
    assert.equal(status.activeDpiStage, 0);

    // Fail the confirmation GET_DPI right after SET_DPI applies to the mouse.
    const origReceive = device.receiveFeatureReport.bind(device);
    let failNextRead = false;
    const origSend = device.sendFeatureReport.bind(device);
    device.sendFeatureReport = async (reportId: number, data: BufferSource) => {
      const bytes = new Uint8Array(
        ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data,
      );
      await origSend(reportId, data);
      if (bytes[0] === RY6601_CMD.SET_DPI) failNextRead = true;
    };
    device.receiveFeatureReport = async (reportId: number) => {
      if (failNextRead) {
        failNextRead = false;
        throw new Error("Transient readback failure");
      }
      return origReceive(reportId);
    };

    await assert.rejects(() => client.setDpiStageCount(1), /Transient readback failure/);

    // Restore normal reads; next edit on visible index 0 must edit wire slot 0 (not stale slot 1).
    device.sendFeatureReport = origSend;
    device.receiveFeatureReport = origReceive;

    assert.equal(await client.setDpiForStage(1200, 1200, 0), 1200);
    // Slot 0 = 1200, slot 1 stays disabled (0).
    assert.equal(state.dpi[8] | (state.dpi[9] << 8), 1200);
    assert.equal(state.dpi[10] | (state.dpi[11] << 8), 0);
  });

  it("rejects invalid/hidden/fractional visible DPI stage indices and fractional active stages without writing", async () => {
    const { device, sent } = createFakeRy6601Device({ transport: "direct" });
    const client = new GearHubRy6601HidClient(device);
    const status = await client.readStatus();
    assert.equal(status.dpiStages?.length, 1);

    const beforeCount = sent.length;
    for (const badIndex of [1, 99, -1, 0.5, Number.NaN]) {
      await assert.rejects(() => client.setDpiForStage(1200, 1600, badIndex), /out of range/);
      await assert.rejects(() => client.setDpiStageValue(badIndex, 1200), /out of range/);
      await assert.rejects(() => client.setDpiStageColor(badIndex, "#00ff00"), /out of range/);
    }
    for (const badActive of [0.5, Number.NaN]) {
      await assert.rejects(() => client.setActiveDpiStage(badActive), /must be an integer/);
    }
    // No SET_DPI frame was ever transmitted for any invalid index.
    const setDpiSent = sent.slice(beforeCount).filter((frame) => frame[0] === RY6601_CMD.SET_DPI);
    assert.equal(setDpiSent.length, 0);
  });

  it("rejects out-of-range GET_DPI activeIndex in writes/verification while falling back unverified in readStatus", async () => {
    const dpi = fromHex(CAPTURE.wired.replies.dpi);
    dpi[2] = 8; // out-of-range for count=8
    const { device, state } = createFakeRy6601Device({ transport: "direct", state: { dpi } });
    const client = new GearHubRy6601HidClient(device);

    const status = await client.readStatus();
    assert.equal(status.activeDpiStage, 0);
    assert.equal(status.ui?.valuesVerified, false);

    await assert.rejects(() => client.setDpi(1600), /invalid active stage 8/);
    await assert.rejects(() => client.setDpiForStage(1600, 1600, 0), /invalid active stage 8/);
    await assert.rejects(() => client.setDpiStageColor(0, "#00ff00"), /invalid active stage 8/);
    await assert.rejects(() => client.setDpiStageCount(2), /invalid active stage 8/);

    // If SET_DPI is ignored so readback still reports activeIndex 8, setActiveDpiStage(0) must reject.
    state.ignoreWriteCmds = new Set([RY6601_CMD.SET_DPI]);
    await assert.rejects(() => client.setActiveDpiStage(0), /read back 8/);

    // Genuine wire activeIndex 0 still passes verification.
    state.ignoreWriteCmds = undefined;
    assert.equal(await client.setActiveDpiStage(0), 0);

    // Hidden active wire slot (slot 1 is disabled=0x0 while only slot 0 is enabled) must not mark valuesVerified true.
    const hiddenActive = fromHex(CAPTURE.wired.replies.dpi);
    hiddenActive[2] = 1;
    const { device: hiddenDev } = createFakeRy6601Device({ transport: "direct", state: { dpi: hiddenActive } });
    const hiddenStatus = await new GearHubRy6601HidClient(hiddenDev).readStatus();
    assert.equal(hiddenStatus.activeDpiStage, 0);
    assert.equal(hiddenStatus.ui?.valuesVerified, false);

    // Genuine enabled active slot 0 remains verified.
    const { device: okDev } = createFakeRy6601Device({ transport: "direct" });
    const okStatus = await new GearHubRy6601HidClient(okDev).readStatus();
    assert.equal(okStatus.activeDpiStage, 0);
    assert.equal(okStatus.ui?.valuesVerified, true);
  });

  it("marks valuesVerified false when polling rate code is unrecognized and keeps true for code 1", async () => {
    const unknownRate = fromHex(CAPTURE.wired.replies.allParams);
    unknownRate[RY6601_PARAM.REPORT_RATE] = 0;
    const { device } = createFakeRy6601Device({ transport: "direct", state: { allParams: unknownRate } });
    const status = await new GearHubRy6601HidClient(device).readStatus();
    assert.equal(status.pollingRateHz, 1000);
    assert.equal(status.ui?.valuesVerified, false);

    const { device: validDev } = createFakeRy6601Device({ transport: "direct" });
    const validStatus = await new GearHubRy6601HidClient(validDev).readStatus();
    assert.equal(validStatus.pollingRateHz, 1000);
    assert.equal(validStatus.ui?.valuesVerified, true);
  });

  it("serializes close() behind an in-flight readStatus() so the device stays closed", async () => {
    const { device } = createFakeRy6601Device({ transport: "direct" });
    const client = new GearHubRy6601HidClient(device);

    const statusPromise = client.readStatus();
    const closePromise = client.close();
    const [status] = await Promise.all([statusPromise, closePromise]);
    assert.equal(status.dpi, 800);
    assert.equal(device.opened, false);
  });

  it("reports partial and unknown outcomes when setSleepTimeout fails mid-pair", async () => {
    const { device, state } = createFakeRy6601Device({ transport: "direct" });
    const client = new GearHubRy6601HidClient(device);
    await client.readStatus();

    const origSend = device.sendFeatureReport.bind(device);
    device.sendFeatureReport = async (reportId: number, data: BufferSource) => {
      const bytes = new Uint8Array(
        ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data,
      );
      if (bytes[0] === RY6601_CMD.SET_SLEEP_BT) {
        throw new Error("BT timer write failed");
      }
      await origSend(reportId, data);
    };

    await assert.rejects(() => client.setSleepTimeout(300), /partially applied.*2\.4G=300 s, BT=30 s/);
    assert.equal(state.allParams[RY6601_PARAM.SLEEP_24G] | (state.allParams[RY6601_PARAM.SLEEP_24G + 1] << 8), 300);

    // If readback also fails after a timer write error, report unknown state.
    const origReceive = device.receiveFeatureReport.bind(device);
    device.receiveFeatureReport = async () => {
      throw new Error("Readback disconnected");
    };
    await assert.rejects(() => client.setSleepTimeout(600), /timer state is unknown/);
    device.sendFeatureReport = origSend;
    device.receiveFeatureReport = origReceive;
  });
});
