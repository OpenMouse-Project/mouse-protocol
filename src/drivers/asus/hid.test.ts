import assert from "node:assert/strict";
import test from "node:test";

import {
  ASUS_MICE,
  ASUS_BUTTONS,
  ASUS_OMNI_PRODUCT_ID,
  ASUS_OMNI_REPORT_ID,
  ASUS_OMNI_REPORT_SIZE,
  ASUS_OMNI_USAGE_PAGE,
  ASUS_REPORT_SIZE,
  ASUS_USAGE,
  ASUS_USAGE_PAGE,
  ASUS_VENDOR_ID,
  asusDecodeDpiXY,
  asusDecodeFirmware,
  asusDecodeLighting,
  asusDecodePowerInfo,
  asusDecodeProfile,
  asusDecodeSettings,
  asusFactoryResetRequest,
  asusRestorePresetSurfaceRequest,
  asusOmniDecodeFirmware,
  asusOmniDecodePairedDevices,
  asusOmniFirmwareRequest,
  asusOmniPairedDevicesRequest,
  asusOmniPairingModeRequest,
  asusOmniRebootRequest,
  asusOmniUnpairRequest,
  asusReadLightingRequest,
  asusReadProfileRequest,
  asusReadSettingsRequest,
  asusSaveRequest,
  asusSetActiveDpiStageRequest,
  asusSetAngleSnappingRequest,
  asusSetAngleTuningRequest,
  asusSetButtonMappingRequest,
  asusSetDebounceRequest,
  asusSetDpiRequest,
  asusSetLiftOffRequest,
  asusSetLightingRequest,
  asusSetPollingRateRequest,
  asusSetPowerConfigRequest,
  asusSetProfileRequest,
  asusStartSurfaceCalibrationRequest,
  type AsusMouseModel,
} from "../../asus/index.ts";
import { AsusHidClient } from "./hid.ts";

const GLADIUS_II = ASUS_MICE.get(0x1845)!;
const TUF_M3 = ASUS_MICE.get(0x1910)!;
const STRIX_IMPACT_III = ASUS_MICE.get(0x1a88)!;
const HARPE_ACE = ASUS_MICE.get(0x1a92)!;
const HARPE_ACE_MINI = ASUS_MICE.get(0x1b63)!;

function packet(hex: string): Uint8Array {
  const data = new Uint8Array(ASUS_REPORT_SIZE);
  data.set(hex.trim().split(/\s+/).map((value) => Number.parseInt(value, 16)));
  return data;
}

function expectPrefix(actual: Uint8Array, expected: number[]): void {
  assert.equal(actual.length, ASUS_REPORT_SIZE);
  assert.deepEqual([...actual.slice(0, expected.length)], expected);
  // Everything after the command stays zero-filled.
  assert.ok(actual.slice(expected.length).every((value) => value === 0));
}

/* ---------------------------------------------------------
 * VERIFIED GLADIUS II HARDWARE CAPTURES
 * --------------------------------------------------------- */

test("decodes verified Gladius II settings capture", () => {
  const result = asusDecodeSettings(GLADIUS_II, packet("12 04 00 00  0E 00  0B 00  03 00  07 00  00 00"));

  assert.deepEqual(result, { dpiStages: [1500, 1200], pollingRateHz: 1000, debounceMs: 32, angleSnapping: false });
});

test("decodes verified Gladius II profile capture", () => {
  const result = asusDecodeProfile(GLADIUS_II, packet("12 00 00 00  30 31 39 35  03 06  00  01  0E 00"));

  assert.deepEqual(result, { onboardProfile: 1, activeDpiStage: 0 });
});

test("decodes the Harpe Ace Mini mouse firmware from the profile capture", () => {
  // 12 12 02 also returns the serial; 12 00 carries the version at bytes 14..16.
  const result = asusDecodeProfile(
    HARPE_ACE_MINI,
    packet("12 00 00 00  08 00  07 00  05 07  00 03  FF FF  15 00 01"),
  );

  assert.equal(result.onboardProfile, 1);
  assert.equal(result.activeDpiStage, 2);
  assert.equal(result.firmware, "1.00.15");
});

test("ignores profile replies without a BCD firmware field", () => {
  assert.equal(asusDecodeFirmware(packet("12 00 00 00  30 31 39 35  03 06  00  01  0E 00")), null);
  assert.equal(asusDecodeFirmware(packet("12 00 00 00  08 00  07 00  05 07  00 03  FF FF  00 00 00")), null);
  assert.equal(asusDecodeFirmware(packet("12 00 00 00  08 00  07 00  05 07  00 03  FF FF  FF 00 01")), null);
});

test("builds the Gladius II requests confirmed on hardware", () => {
  const cases: Array<[Uint8Array, number[]]> = [
    [asusReadSettingsRequest(), [0x12, 0x04, 0x00]],
    [asusReadProfileRequest(), [0x12, 0x00]],
    [asusSetDpiRequest(GLADIUS_II, 0, 1600), [0x51, 0x31, 0x00, 0x00, 0x0f, 0x00]],
    [asusSetDpiRequest(GLADIUS_II, 1, 12000), [0x51, 0x31, 0x01, 0x00, 0x77, 0x00]],
    [asusSetActiveDpiStageRequest(GLADIUS_II, 1), [0x51, 0x31, 0x09, 0x00, 0x02]],
    [asusSetPollingRateRequest(GLADIUS_II, 125), [0x51, 0x31, 0x02, 0x00, 0x00]],
    [asusSetPollingRateRequest(GLADIUS_II, 500), [0x51, 0x31, 0x02, 0x00, 0x02]],
    [asusSetPollingRateRequest(GLADIUS_II, 1000), [0x51, 0x31, 0x02, 0x00, 0x03]],
    [asusSetProfileRequest(GLADIUS_II, 1), [0x50, 0x02, 0x00]],
    [asusSetProfileRequest(GLADIUS_II, 3), [0x50, 0x02, 0x02]],
    [asusSetAngleSnappingRequest(GLADIUS_II, true), [0x51, 0x31, 0x04, 0x00, 0x01]],
    [asusSetAngleSnappingRequest(GLADIUS_II, false), [0x51, 0x31, 0x04, 0x00, 0x00]],
    [asusSetDebounceRequest(GLADIUS_II, 12), [0x51, 0x31, 0x03, 0x00, 0x02]],
    [asusSetDebounceRequest(GLADIUS_II, 32), [0x51, 0x31, 0x03, 0x00, 0x07]],
    [asusSetLiftOffRequest("Low"), [0x51, 0x35, 0xff, 0x00, 0xff, 0x00]],
    [asusSetLiftOffRequest("High"), [0x51, 0x35, 0xff, 0x00, 0xff, 0x01]],
    [asusStartSurfaceCalibrationRequest(), [0x51, 0x35, 0x01, 0x00, 0xff]],
    [asusSetLightingRequest(GLADIUS_II, 0, 0x00, 4, 0xff, 0x00, 0x00), [0x51, 0x28, 0x00, 0x00, 0x00, 0x04, 0xff]],
    [
      asusSetLightingRequest(GLADIUS_II, 2, 0x01, 3, 0x12, 0x34, 0x56, 0x64),
      [0x51, 0x28, 0x02, 0x00, 0x01, 0x03, 0x12, 0x34, 0x56, 0x00, 0x00, 0x64],
    ],
    [asusSaveRequest(), [0x50, 0x03]],
    [asusFactoryResetRequest(), [0x50, 0x04]],
    [asusRestorePresetSurfaceRequest(), [0x51, 0x36, 0x00, 0x00, 0x01]],
  ];

  for (const [actual, expected] of cases) {
    expectPrefix(actual, expected);
  }
});

test("rejects values outside a model's range", () => {
  assert.throws(() => asusSetDpiRequest(GLADIUS_II, 0, 1650), /100-DPI steps/);
  assert.throws(() => asusSetDpiRequest(GLADIUS_II, 2, 1600), /stage must be 0-1/);
  assert.throws(() => asusSetPollingRateRequest(GLADIUS_II, 1500), /1500 Hz/);
  assert.throws(() => asusSetProfileRequest(GLADIUS_II, 4), /profile must be 1-3/);
  assert.throws(() => asusSetDebounceRequest(GLADIUS_II, 10), /debounce must be one of/);
  assert.throws(() => asusSetLightingRequest(GLADIUS_II, 3, 0, 4, 255, 0, 0), /RGB zone must be 0-2/);
  assert.throws(() => asusSetLightingRequest(GLADIUS_II, 0, 0, 5, 255, 0, 0), /brightness must be 0-4/);
});

test("builds the captured Harpe Ace Mini button frames", () => {
  const cases: Array<[Uint8Array, number[]]> = [
    [asusSetButtonMappingRequest("right", { type: "mouse", action: "doubleClick" }), [0x51, 0x21, 0x00, 0x00, 0xf1, 0x01, 0xe3, 0x01]],
    [asusSetButtonMappingRequest("back", { type: "disabled" }), [0x51, 0x21, 0x00, 0x00, 0xe4, 0x01, 0xff, 0x01]],
    [asusSetButtonMappingRequest("forward", { type: "keyboard", usage: 0x04 }), [0x51, 0x21, 0x00, 0x00, 0xe5, 0x01, 0x04, 0x00]],
    [asusSetButtonMappingRequest("forward", { type: "mouse", action: "dpiSwitch" }), [0x51, 0x21, 0x00, 0x00, 0xe5, 0x01, 0xe6, 0x01]],
    [asusSetButtonMappingRequest("forward", { type: "mouse", action: "sniper" }), [0x51, 0x21, 0x00, 0x00, 0xe5, 0x01, 0xe7, 0x01]],
    [asusSetButtonMappingRequest("dpiSwitch", { type: "mouse", action: "dpiSwitch" }), [0x51, 0x21, 0x00, 0x00, 0xe6, 0x01, 0xe6, 0x01]],
    [asusSetButtonMappingRequest("dpiSwitch", { type: "disabled" }), [0x51, 0x21, 0x00, 0x00, 0xe6, 0x01, 0xff, 0x01]],
    // Media keys from the Gear Link capture: 0x00f0-0x00f6 in the low byte.
    [asusSetButtonMappingRequest("forward", { type: "multimedia", action: "volumeUp" }), [0x51, 0x21, 0x00, 0x00, 0xe5, 0x01, 0xf6, 0x00]],
    [asusSetButtonMappingRequest("forward", { type: "multimedia", action: "volumeDown" }), [0x51, 0x21, 0x00, 0x00, 0xe5, 0x01, 0xf5, 0x00]],
    [asusSetButtonMappingRequest("back", { type: "multimedia", action: "mute" }), [0x51, 0x21, 0x00, 0x00, 0xe4, 0x01, 0xf4, 0x00]],
    [asusSetButtonMappingRequest("back", { type: "multimedia", action: "playPause" }), [0x51, 0x21, 0x00, 0x00, 0xe4, 0x01, 0xf0, 0x00]],
    [asusSetButtonMappingRequest("wheelUp", { type: "multimedia", action: "previous" }), [0x51, 0x21, 0x00, 0x00, 0xe8, 0x01, 0xf2, 0x00]],
    [asusSetButtonMappingRequest("wheelDown", { type: "multimedia", action: "next" }), [0x51, 0x21, 0x00, 0x00, 0xe9, 0x01, 0xf3, 0x00]],
    [asusSetButtonMappingRequest("forward", { type: "multimedia", action: "stop" }), [0x51, 0x21, 0x00, 0x00, 0xe5, 0x01, 0xf1, 0x00]],
    [asusSetButtonMappingRequest("right", { type: "default" }), [0x51, 0x21, 0x00, 0x00, 0xf1, 0x01, 0xf1, 0x01]],
    [asusSetButtonMappingRequest("wheelDown", { type: "default" }), [0x51, 0x21, 0x00, 0x00, 0xe9, 0x01, 0xe9, 0x01]],
  ];

  for (const [actual, expected] of cases) {
    expectPrefix(actual, expected);
  }

  assert.throws(
    () => asusSetButtonMappingRequest("right", { type: "keyboard", usage: 0x01f0 }),
    /HID usage/,
  );
});

/* ---------------------------------------------------------
 * MODEL TABLE
 * --------------------------------------------------------- */

test("every table entry encodes its own DPI range", () => {
  for (const [productId, model] of ASUS_MICE) {
    const label = `0x${productId.toString(16)}`;
    assert.equal(model.minDpi % model.dpiStep, 0, label);
    assert.equal(model.maxDpi % model.dpiStep, 0, label);
    assert.ok(model.maxDpi / model.dpiStep - 1 <= 0xffff, label);
    assert.ok(model.zones.length > 0 && model.profiles >= 1, label);
  }
});

test("four-stage models shift rate, debounce and snapping to fields 4-6", () => {
  expectPrefix(asusSetDpiRequest(TUF_M3, 3, 7000), [0x51, 0x31, 0x03, 0x00, 0x45, 0x00]);
  expectPrefix(asusSetPollingRateRequest(TUF_M3, 1000), [0x51, 0x31, 0x04, 0x00, 0x03]);
  expectPrefix(asusSetDebounceRequest(TUF_M3, 12), [0x51, 0x31, 0x05, 0x00, 0x02]);
  expectPrefix(asusSetAngleSnappingRequest(TUF_M3, true), [0x51, 0x31, 0x06, 0x00, 0x01]);
});

test("decodes a four-stage block with a polling-booster nibble", () => {
  const result = asusDecodeSettings(
    STRIX_IMPACT_III,
    packet("12 04 00 00  0F 00  1F 00  3B 00  77 00  13 00  00 00  01 00"),
  );

  assert.deepEqual(result, {
    dpiStages: [800, 1600, 3000, 6000],
    pollingRateHz: 1000,
    debounceMs: null,
    angleSnapping: true,
  });
});

test("reads X from the X/Y DPI block", () => {
  const result = asusDecodeDpiXY(HARPE_ACE, packet("12 04 02 00  07 00 09 00  0F 00 0F 00  CF 02 00 00  00 00 00 00"));

  assert.deepEqual(result, [400, 800, 36000, 50]);
});

test("decodes one-reply and per-zone lighting", () => {
  const allZones = packet("12 03 00 00  00 04 FF 00 80  00 04 00 FF FF  05 02 12 34 56");
  assert.deepEqual(asusDecodeLighting(GLADIUS_II, allZones, 2), {
    mode: 0x05, brightness: 2, red: 0x12, green: 0x34, blue: 0x56,
  });

  const perZone = packet("12 03 01 00  04 64 00 FF 00");
  assert.deepEqual(asusDecodeLighting(STRIX_IMPACT_III, perZone, 1), {
    mode: 0x04, brightness: 100, red: 0x00, green: 0xff, blue: 0x00,
  });
});

/* ---------------------------------------------------------
 * VERIFIED HARPE ACE OVER A ROG OMNI RECEIVER (FIRMWARE 7.00.04)
 * --------------------------------------------------------- */

test("addresses the Harpe Ace scroll wheel as wire zone 1", () => {
  // Zone 0 is Logo, which this mouse lacks; it stores the write but lights nothing.
  expectPrefix(asusReadLightingRequest(HARPE_ACE, 0), [0x12, 0x03, 0x01]);
  expectPrefix(
    asusSetLightingRequest(HARPE_ACE, 0, 0x00, 100, 0xff, 0x00, 0x00),
    [0x51, 0x28, 0x01, 0x00, 0x00, 0x64, 0xff, 0x00, 0x00],
  );

  assert.deepEqual(asusDecodeLighting(HARPE_ACE, packet("12 03 00 00  02 32 00 00 00"), 0), {
    mode: 0x02, brightness: 50, red: 0x00, green: 0x00, blue: 0x00,
  });
});

test("decodes the booster polling value only when the booster is on", () => {
  const block = packet("12 04 00 00  FF FF FF FF FF FF FF FF  06 00  02 00  00 00");

  assert.equal(asusDecodeSettings(HARPE_ACE, block, true).pollingRateHz, 8000);
  assert.equal(asusDecodeSettings(HARPE_ACE, block, true).debounceMs, 12);
  assert.equal(asusDecodeSettings(HARPE_ACE, packet("12 04 00 00  0 0 0 0 0 0 0 0  63 00"), true).pollingRateHz, 8000);
  assert.equal(asusDecodeSettings(HARPE_ACE, packet("12 04 00 00  0 0 0 0 0 0 0 0  63 00")).pollingRateHz, 1000);
});

test("decodes the Mini angle tuning from the settings block", () => {
  const mini = ASUS_MICE.get(0x1b63)!;
  const negative = packet("12 04 00 00 ff ff ff ff ff ff ff ff 03 00 02 00 00 00 ec ff");
  const positive = packet("12 04 00 00 ff ff ff ff ff ff ff ff 03 00 02 00 00 00 14 00");

  assert.equal(asusDecodeSettings(mini, negative).angleTuning, -20);
  assert.equal(asusDecodeSettings(mini, positive).angleTuning, 20);
});

test("the Mini reports no debounce time even when byte 14 looks like one", () => {
  const mini = ASUS_MICE.get(0x1b63)!;
  // 0x02 at byte 14 would decode as 12 ms on a model that declares the setting.
  const block = packet("12 04 00 00 ff ff ff ff ff ff ff ff 03 00 02 00 00 00 00 00");

  assert.equal(mini.debounce, false);
  assert.equal(asusDecodeSettings(mini, block).debounceMs, null);
});

test("builds the captured angle tuning requests", () => {
  assert.deepEqual([...asusSetAngleTuningRequest(-20).subarray(0, 6)], [0x51, 0x31, 0x0b, 0x00, 0xec, 0xff]);
  assert.deepEqual([...asusSetAngleTuningRequest(20).subarray(0, 6)], [0x51, 0x31, 0x0b, 0x00, 0x14, 0x00]);
  assert.throws(() => asusSetAngleTuningRequest(21), /-20 to 20/);
});

test("decodes the receiver pair list and firmware", () => {
  const omni = (hex: string): Uint8Array => packet(hex).subarray(0, ASUS_OMNI_REPORT_SIZE);

  assert.deepEqual(asusOmniDecodePairedDevices(omni("A0 00 02 00  85 1A 02 04  94 1A 03 05")), [
    { productId: 0x1a85, reportId: 2, notifyReportId: 4 },
    { productId: 0x1a94, reportId: 3, notifyReportId: 5 },
  ]);
  assert.deepEqual(asusOmniDecodePairedDevices(omni("A0 00 00 00")), []);
  assert.equal(asusOmniDecodeFirmware(omni("A1 01 00 00  04 00 07 00")), "7.00.04");
  assert.throws(() => asusOmniDecodePairedDevices(omni("A1 00")), /malformed/);
});

test("builds receiver commands as 63-byte reports with data from byte 4", () => {
  const cases: Array<[Uint8Array, number[]]> = [
    [asusOmniPairedDevicesRequest(), [0xa0, 0x00, 0x00, 0x00]],
    [asusOmniFirmwareRequest(), [0xa1, 0x01, 0x00, 0x00]],
    [asusOmniPairingModeRequest(true), [0xa2, 0x00, 0x00, 0x00, 0x01]],
    [asusOmniPairingModeRequest(false), [0xa2, 0x00, 0x00, 0x00, 0x00]],
    [asusOmniUnpairRequest(0x1a94), [0xa2, 0x01, 0x00, 0x00, 0x05, 0x0b, 0x94, 0x1a]],
    [asusOmniRebootRequest(), [0xb0, 0x00, 0x00, 0x00, 0x72, 0x65, 0x73, 0x65, 0x74]],
  ];

  for (const [actual, expected] of cases) {
    assert.equal(actual.length, ASUS_OMNI_REPORT_SIZE);
    assert.deepEqual([...actual.slice(0, expected.length)], expected);
    assert.ok(actual.slice(expected.length).every((value) => value === 0));
  }

  assert.throws(() => asusOmniUnpairRequest(0), /Invalid ROG Omni device id/);
});

/* ---------------------------------------------------------
 * CLIENT AGAINST A SIMULATED MOUSE
 * --------------------------------------------------------- */

const WIRE_ZONES = ["Logo", "Scroll wheel", "Underglow"];

/** Firmware stand-in: keeps the settings block in the model's own layout. */
class FakeAsusMouse {
  readonly vendorId = ASUS_VENDOR_ID;
  opened = false;
  collections = [{
    usagePage: ASUS_USAGE_PAGE,
    usage: ASUS_USAGE,
    children: [],
    featureReports: [],
    inputReports: [{ reportId: 0, items: [] }],
    outputReports: [{ reportId: 0, items: [] }],
  }];

  readonly model: AsusMouseModel;
  readonly sent: Uint8Array[] = [];
  asleep = false;
  /** Answer the next N requests with FF AA, then behave normally. */
  sleepReplies = 0;
  /** Wire DPI values; `(value + 1) * step`. */
  readonly dpi: number[];
  readonly colors: number[][];
  /** Rate index, debounce, angle snapping. */
  readonly fields = [3, 7, 0];
  /** Signed degrees in the settings block. */
  angle = 0;
  profile = 0;
  stage = 1;
  readonly zones: number[][];
  liftOff = 0;
  /** Answer the next N calibration starts with the firmware's failed sample byte. */
  calibrationFailures = 0;
  /** Delay the next N calibration-start replies, in timer-shim milliseconds. */
  readonly calibrationReplyDelays: number[] = [];
  /** Leave the next N calibration starts unanswered so the driver times out. */
  calibrationSilences = 0;
  /** Stop answering once a successful calibration sample has been sent. */
  sleepAfterCalibration = false;
  battery = 80;
  /** Power-page block in the `12 07` reply. */
  sleepCode = 2;
  warningPercent = 10;
  batteryVoltageMv = 4100;
  batteryType = 0;
  fullChargeEffect = true;
  booster = false;
  /** Last action written per wire button id. */
  readonly buttonBindings = new Map<number, number>();
  /** Leave the next N `51 21` writes unanswered so the driver times out. */
  buttonSilences = 0;
  /** Echo a different button id than the one written, as a mismatched acknowledgement. */
  buttonEchoMismatch = false;

  private listeners = new Set<(event: HIDInputReportEvent) => void>();

  constructor(readonly productId: number) {
    this.model = ASUS_MICE.get(productId)!;
    this.dpi = Array.from({ length: this.model.dpiStages }, (_, i) => ((i + 1) * 400) / this.model.dpiStep - 1);
    this.colors = this.dpi.map(() => [0x11, 0x22, 0x33]);
    this.zones = this.model.zones.map(() => [0x00, this.model.brightnessMax, 0xff, 0x00, 0x00]);
  }

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  addEventListener(type: string, listener: (event: HIDInputReportEvent) => void): void {
    if (type === "inputreport") this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: (event: HIDInputReportEvent) => void): void {
    if (type === "inputreport") this.listeners.delete(listener);
  }

  async sendReport(_reportId: number, data: BufferSource): Promise<void> {
    const request = new Uint8Array(data as ArrayBuffer);
    this.sent.push(request);
    const isCalibrationStart = request[0] === 0x51 && request[1] === 0x35 && request[2] === 0x01;
    if (isCalibrationStart && this.calibrationSilences > 0) {
      this.calibrationSilences -= 1;
      return;
    }
    const isButtonWrite = request[0] === 0x51 && request[1] === 0x21;
    if (isButtonWrite && this.buttonSilences > 0) {
      this.buttonSilences -= 1;
      return;
    }
    const reply = this.reply(request);
    const dispatch = (): void => {
      for (const listener of this.listeners) {
        listener({ reportId: 0, data: new DataView(reply.buffer) } as HIDInputReportEvent);
      }
    };
    const delay = isCalibrationStart ? this.calibrationReplyDelays.shift() ?? 0 : 0;
    if (delay > 0) setTimeout(dispatch, delay);
    else queueMicrotask(dispatch);
  }

  private zoneId(index: number): number {
    return WIRE_ZONES.indexOf(this.model.zones[index]);
  }

  private zoneIndex(id: number): number {
    return this.model.zones.indexOf(WIRE_ZONES[id]);
  }

  reply(p: Uint8Array): Uint8Array {
    const r = new Uint8Array(ASUS_REPORT_SIZE);
    if (this.asleep || this.sleepReplies > 0) {
      this.sleepReplies = Math.max(0, this.sleepReplies - 1);
      r.set([0xff, 0xaa]);
      return r;
    }

    r.set(p.subarray(0, 3));
    const stages = this.model.dpiStages;
    const command = (p[0] << 8) | p[1];

    if (command === 0x1204 && p[2] === 0x00) {
      // An X/Y model's plain block is left blank so only the X/Y read can supply DPI.
      if (!this.model.dpiXY) this.dpi.forEach((v, i) => r.set([v & 0xff, v >> 8], 4 + i * 2));
      this.fields.forEach((v, n) => { r[4 + stages * 2 + n * 2] = v; });
      if (this.model.angleTuning) r.set([this.angle & 0xff, (this.angle >> 8) & 0xff], 4 + stages * 2 + 6);
    } else if (command === 0x1204 && p[2] === 0x02) {
      this.dpi.forEach((v, i) => r.set([v & 0xff, v >> 8, v & 0xff, v >> 8], 4 + i * 4));
    } else if (command === 0x1204 && p[2] === 0x03) {
      this.colors.forEach((c, i) => r.set(c, 4 + i * 3));
    } else if (command === 0x1200) {
      r.set([this.profile, this.stage], 10);
    } else if (command === 0x1203) {
      if (this.model.lightingAllZones) this.zones.forEach((z, i) => r.set(z, 4 + this.zoneId(i) * 5));
      else r.set(this.zones[this.zoneIndex(p[2])], 4);
    } else if (command === 0x1206) {
      r[7] = this.liftOff;
    } else if (command === 0x1207) {
      r[4] = this.battery;
      r[5] = this.sleepCode;
      r[6] = this.warningPercent;
      r.set([this.batteryVoltageMv & 0xff, this.batteryVoltageMv >> 8], 7);
      r[9] = 0;
      r[10] = this.batteryType;
      r[11] = this.fullChargeEffect ? 1 : 0;
    } else if (command === 0x5137) {
      this.sleepCode = p[4];
      this.warningPercent = p[6];
      this.batteryType = p[7];
      this.fullChargeEffect = p[8] === 1;
    } else if (command === 0x5131) {
      if (p[2] < stages) {
        this.dpi[p[2]] = p[4] | (p[5] << 8);
        if (this.model.dpiColors) this.colors[p[2]] = [p[6], p[7], p[8]];
      } else if (p[2] === 0x0b) {
        this.angle = ((p[4] | (p[5] << 8)) << 16) >> 16;
      } else if (p[2] === 0x09) {
        this.stage = p[4];
      } else {
        this.fields[p[2] - stages] = p[4];
      }
    } else if (command === 0x5128) {
      this.zones[this.zoneIndex(p[2])] = [...p.subarray(4, 9)];
    } else if (command === 0x5121) {
      const button = p[4] | (p[5] << 8);
      this.buttonBindings.set(button, p[6] | (p[7] << 8));
      r.set(p.subarray(0, 8));
      if (this.buttonEchoMismatch) r.set([0xff, 0x01], 4);
    } else if (command === 0x7d20) {
      r[4] = this.booster ? 0x01 : 0x00;
    } else if (command === 0x5002) {
      this.profile = p[2];
    } else if (command === 0x5135) {
      if (p[2] === 0x01) {
        r.set(p.subarray(0, 5));
        if (this.calibrationFailures > 0) {
          this.calibrationFailures -= 1;
          r.set([0x00, 0xfa], 5);
        } else {
          r.set([0x00, 0x01, 0xb0, 0x00, 0x04], 5);
          if (this.sleepAfterCalibration) this.asleep = true;
        }
      } else {
        this.liftOff = p[5];
      }
    }

    return r;
  }
}

function connect(productId: number): { fake: FakeAsusMouse; client: AsusHidClient } {
  const fake = new FakeAsusMouse(productId);
  return { fake, client: new AsusHidClient(fake as unknown as HIDDevice) };
}

function sentWith(fake: FakeAsusMouse, ...prefix: number[]): number[][] {
  return fake.sent
    .filter((p) => prefix.every((byte, i) => p[i] === byte))
    .map((p) => [...p.subarray(0, 9)]);
}

/** Same as `sentWith`, but keeps the full request so long frames can be asserted. */
function sentFrames(fake: FakeAsusMouse, ...prefix: number[]): number[][] {
  return fake.sent
    .filter((p) => prefix.every((byte, i) => p[i] === byte))
    .map((p) => [...p]);
}

function collection(usagePage: number, reportId: number) {
  return {
    usagePage,
    usage: ASUS_USAGE,
    children: [],
    featureReports: [],
    inputReports: [{ reportId, items: [] }],
    outputReports: [{ reportId, items: [] }],
  };
}

/** Receiver stand-in: answers its own commands on report 1 and relays report 3 to a paired Harpe Ace. */
class FakeOmniReceiver {
  readonly vendorId = ASUS_VENDOR_ID;
  readonly productId = ASUS_OMNI_PRODUCT_ID;
  opened = false;
  collections = [collection(ASUS_OMNI_USAGE_PAGE, 1), collection(0xff00, 2), collection(ASUS_USAGE_PAGE, 3)];

  readonly mouse = new FakeAsusMouse(0x1a94);
  readonly sent: Array<{ reportId: number; data: Uint8Array }> = [];
  /** Product id, report id, notify report id; captured from hardware. */
  slots: number[][] = [[0x1a85, 2, 4], [0x1a94, 3, 5]];

  private listeners = new Set<(event: HIDInputReportEvent) => void>();

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  addEventListener(type: string, listener: (event: HIDInputReportEvent) => void): void {
    if (type === "inputreport") this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: (event: HIDInputReportEvent) => void): void {
    if (type === "inputreport") this.listeners.delete(listener);
  }

  async sendReport(reportId: number, data: BufferSource): Promise<void> {
    const request = new Uint8Array(data as ArrayBuffer);
    this.sent.push({ reportId, data: request });
    const reply = reportId === ASUS_OMNI_REPORT_ID ? this.receiverReply(request) : this.mouse.reply(request);
    if (!reply) return;

    queueMicrotask(() => {
      for (const listener of this.listeners) {
        listener({ reportId, data: new DataView(reply.buffer, 0, ASUS_OMNI_REPORT_SIZE) } as HIDInputReportEvent);
      }
    });
  }

  private receiverReply(p: Uint8Array): Uint8Array | null {
    const r = new Uint8Array(ASUS_OMNI_REPORT_SIZE);
    if (p[0] === 0xa0) {
      r.set([0xa0, 0x00, this.slots.length, 0x00]);
      this.slots.forEach(([pid, rid, nid], i) => r.set([pid & 0xff, pid >> 8, rid, nid], 4 + i * 4));
      return r;
    }
    if (p[0] === 0xa1 && p[1] === 0x01) {
      r.set([0xa1, 0x01, 0x00, 0x00, 0x04, 0x00, 0x07, 0x00]);
      return r;
    }
    if (p[0] === 0xa2 && p[1] === 0x01) {
      const pid = p[6] | (p[7] << 8);
      this.slots = this.slots.filter(([slotPid]) => slotPid !== pid);
    }
    return null;
  }
}

function connectOmni(): { fake: FakeOmniReceiver; client: AsusHidClient } {
  const fake = new FakeOmniReceiver();
  return { fake, client: new AsusHidClient(fake as unknown as HIDDevice) };
}

test("claims table mice and the Omni receiver's control collection", () => {
  assert.equal(AsusHidClient.isSupported(new FakeAsusMouse(0x1845) as unknown as HIDDevice), true);
  assert.equal(AsusHidClient.isSupported(new FakeOmniReceiver() as unknown as HIDDevice), true);

  // An Omni id without the receiver's 0xFF02 collection is some other interface.
  const otherInterface = Object.assign(new FakeAsusMouse(0x1845), { productId: ASUS_OMNI_PRODUCT_ID });
  assert.equal(AsusHidClient.isSupported(otherInterface as unknown as HIDDevice), false);
});

test("drives the paired Harpe Ace through the Omni receiver on its own report", async () => {
  const { fake, client } = connectOmni();
  fake.mouse.booster = true;
  fake.mouse.fields[0] = 0x06;

  const status = await client.readStatus();

  assert.equal(status.name, "ROG Harpe Ace Aim Lab Edition");
  assert.equal(status.connectionDetail, "ROG Omni receiver");
  assert.deepEqual(status.firmware, ["Receiver 7.00.04"]);
  assert.deepEqual(status.asusOmni, {
    firmware: "7.00.04",
    devices: [
      { productId: 0x1a85, kind: "keyboard", name: "ROG Azoth" },
      { productId: 0x1a94, kind: "mouse", name: "ROG Harpe Ace Aim Lab Edition" },
    ],
  });
  assert.equal(status.pollingRateHz, 8000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000, 2000, 4000, 8000]);

  for (const { reportId, data } of fake.sent) {
    assert.equal(data.length, ASUS_OMNI_REPORT_SIZE);
    assert.equal(reportId, data[0] >= 0xa0 && data[0] <= 0xa2 ? 1 : 3);
  }

  await client.setLighting({ ...status.lightingZones![0], mode: "Static", color: "#ff0000", brightness: 100 });
  assert.deepEqual(fake.mouse.zones, [[0x00, 100, 0xff, 0x00, 0x00]]);
});

test("offers only 125-1000 Hz without the polling booster", async () => {
  const { client } = connectOmni();
  const status = await client.readStatus();

  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  await assert.rejects(client.setPollingRate(8000), /8000 Hz is not supported/);
});

test("reports a receiver with no mouse paired without reading mouse settings", async () => {
  const { fake, client } = connectOmni();
  fake.slots = [[0x1a85, 2, 4]];

  const status = await client.readStatus();

  assert.equal(status.ui?.settingsReady, false);
  assert.deepEqual(status.asusOmni?.devices.map((device) => device.name), ["ROG Azoth"]);
  assert.ok(fake.sent.every(({ reportId }) => reportId === ASUS_OMNI_REPORT_ID));
  assert.throws(() => client.model, /No supported mouse is paired/);
});

test("unpairs by product id and waits until the pair list drops it", async () => {
  const { fake, client } = connectOmni();

  await client.unpairOmniDevice(0x1a85);

  const unpair = fake.sent.find(({ data }) => data[0] === 0xa2 && data[1] === 0x01);
  assert.deepEqual([...unpair!.data.subarray(0, 8)], [0xa2, 0x01, 0x00, 0x00, 0x05, 0x0b, 0x85, 0x1a]);
  assert.deepEqual(fake.slots, [[0x1a94, 3, 5]]);
});

test("reads a Harpe Ace receiver's DPI from the X/Y block, plus battery", async () => {
  const { client } = connect(0x1a94);
  const status = await client.readStatus();

  assert.equal(status.name, "ROG Harpe Ace Aim Lab Edition");
  assert.equal(status.connectionType, "Wireless");
  assert.deepEqual(status.dpiStages, [400, 800, 1200, 1600]);
  assert.equal(status.dpi, 400);
  assert.equal(status.pollingRateHz, 1000);
  assert.equal(status.debounceMs, 32);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.batteryPercent, 80);
  assert.equal(status.batteryState, "Discharging");
  assert.deepEqual(status.lightingZones?.map((zone) => [zone.zone, zone.brightness]), [["Scroll wheel", 100]]);
  assert.equal(status.ui?.dpiStageEditor?.maxStages, 4);
  assert.match(status.ui?.statusNote ?? "", /not been tested/);
});

test("every ASUS model in the table keeps its lighting out of the Advanced tab", async () => {
  const { client: wired } = connect(0x1b63);
  const { client: omni } = connectOmni();
  const wiredStatus = await wired.readStatus();
  const omniStatus = await omni.readStatus();

  // The hint sits on the shared ui object, so it has to reach more than the model this change was written for.
  assert.equal(wiredStatus.name, "ROG Harpe Ace Mini");
  assert.equal(omniStatus.name, "ROG Harpe Ace Aim Lab Edition");
  assert.equal(wiredStatus.ui?.hideAdvancedLighting, true, "the light shows once, in the Lighting tab");
  assert.equal(omniStatus.ui?.hideAdvancedLighting, true, "the same hint reaches a second model in the table");
});

test("turns the Harpe Ace Mini lighting off with Gear Link's 0xF0 mode", async () => {
  const { fake, client } = connect(0x1b63);
  const status = await client.readStatus();
  const lighting = status.lightingZones?.[0] ?? status.lighting;
  assert.ok(lighting);
  assert.ok(lighting.modes.includes("Off"));

  const result = await client.setLighting({ ...lighting, mode: "Off", color: "#ff00ff", brightness: 100 });

  assert.equal(result.mode, "Off");
  assert.equal(result.brightness, 0);
  assert.equal(result.color, "#000000");
  assert.deepEqual(sentFrames(fake, 0x51, 0x28).map((frame) => frame.slice(0, 12)), [
    [0x51, 0x28, 0x01, 0x00, 0xf0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  ]);
  assert.equal(sentWith(fake, 0x51, 0x42).length, 1);
  assert.equal(sentWith(fake, 0x50, 0x03).length, 1);
});

test("refuses the lighting off mode on models that do not offer it", async () => {
  const { client } = connect(0x1a92);
  const status = await client.readStatus();
  const lighting = status.lightingZones?.[0] ?? status.lighting;
  assert.ok(lighting);
  assert.ok(!lighting.modes.includes("Off"));

  await assert.rejects(
    client.setLighting({ ...lighting, mode: "Off" }),
    /Unsupported .* lighting mode: Off/,
  );
});

test("rejects unknown multimedia actions instead of writing a zero code", async () => {
  const { fake, client } = connect(0x1b63);

  await assert.rejects(
    client.setButtonBinding("forward", { type: "multimedia", action: "rewind" as never }),
    /Unsupported ASUS multimedia action: rewind/,
  );
  assert.equal(sentWith(fake, 0x51, 0x21).length, 0);
});

test("reads every Gladius II zone from one lighting reply", async () => {
  const { fake, client } = connect(0x1845);
  const status = await client.readStatus();

  assert.deepEqual(status.lightingZones?.map((zone) => zone.zone), ["Logo", "Scroll wheel", "Underglow"]);
  assert.equal(sentWith(fake, 0x12, 0x03).length, 1);
  assert.equal(status.ui?.statusNote, "ROG Gladius II hardware controls are enabled.");
});

test("writes a four-stage model's polling and snapping to fields 4 and 6", async () => {
  const { fake, client } = connect(0x1a88);

  assert.equal(await client.setPollingRate(500), 500);
  assert.equal(await client.setAngleSnapping(true), true);

  assert.deepEqual(sentWith(fake, 0x51, 0x31), [
    [0x51, 0x31, 0x04, 0x00, 0x02, 0, 0, 0, 0],
    [0x51, 0x31, 0x06, 0x00, 0x01, 0, 0, 0, 0],
  ]);
  await assert.rejects(client.setDebounceTime(12), /no debounce setting/);
});

test("resends the stage colour with a Harpe Ace DPI write", async () => {
  const { fake, client } = connect(0x1a92);

  assert.equal(await client.setDpiStageValue(2, 36000), 36000);

  assert.deepEqual(sentWith(fake, 0x51, 0x31), [[0x51, 0x31, 0x02, 0x00, 0xcf, 0x02, 0x11, 0x22, 0x33]]);
  assert.deepEqual(fake.colors[2], [0x11, 0x22, 0x33]);
});

test("sends TUF Reactive as 0x03 on a 0-4 brightness scale", async () => {
  const { fake, client } = connect(0x1898);
  const { lighting } = await client.readStatus();

  const result = await client.setLighting({ ...lighting!, mode: "Reactive", color: "#00ff00", brightness: 50 });

  assert.deepEqual(sentWith(fake, 0x51, 0x28), [[0x51, 0x28, 0x00, 0x00, 0x03, 0x02, 0x00, 0xff, 0x00]]);
  assert.equal(result.mode, "Reactive");
  assert.equal(result.brightness, 50);
});

test("takes lighting control back before writing an effect", async () => {
  const { fake, client } = connect(0x1b63);
  const { lighting } = await client.readStatus();

  await client.setLighting({ ...lighting!, mode: "Static", color: "#ff0000", brightness: 100 });

  const sync = fake.sent.findIndex((frame) => frame[0] === 0x51 && frame[1] === 0x42);
  const write = fake.sent.findIndex((frame) => frame[0] === 0x51 && frame[1] === 0x28);
  assert.ok(sync >= 0, "expected a 51 42 control frame");
  assert.ok(sync < write, "control must come before the lighting write");
  assert.deepEqual([...fake.sent[sync].subarray(0, 5)], [0x51, 0x42, 0x00, 0x00, 0x00]);
});

test("Harpe Ace Mini exposes Gear Link's Battery mode", async () => {
  const { fake, client } = connect(0x1b63);
  const { lighting } = await client.readStatus();

  assert.ok(lighting!.modes.includes("Battery"));
  await client.setLighting({ ...lighting!, mode: "Battery", color: null, brightness: 100 });

  assert.deepEqual(sentWith(fake, 0x51, 0x28)[0].slice(0, 6), [0x51, 0x28, 0x01, 0x00, 0x06, 0x64]);
});

test("hands lighting sync to the OS and back", async () => {
  const { fake, client } = connect(0x1b63);
  const { lighting } = await client.readStatus();

  assert.equal(lighting!.sync, false);
  assert.equal(await client.setLightingSync(true), true);
  assert.equal((await client.readStatus()).lighting!.sync, true);
  assert.deepEqual(sentWith(fake, 0x51, 0x42).at(-1)!.slice(0, 5), [0x51, 0x42, 0x00, 0x00, 0x01]);

  assert.equal(await client.setLightingSync(false), false);
  assert.equal((await client.readStatus()).lighting!.sync, false);
});

test("models without a sync control reject setLightingSync", async () => {
  const { client } = connect(0x1a94);

  await assert.rejects(client.setLightingSync(false), /no lighting sync/);
});

test("runs manual surface calibration and saves it", async () => {
  const { fake, client } = connect(0x1b63);
  const reply = await client.calibrateSurface();
  assert.deepEqual(
    [...reply.subarray(0, 10)],
    [0x51, 0x35, 0x01, 0x00, 0xff, 0x00, 0x01, 0xb0, 0x00, 0x04],
  );
  assert.deepEqual([...fake.sent.at(-1)!.subarray(0, 2)], [0x50, 0x03]);
  // Gear Link writes Low lift-off before the sample.
  assert.equal(sentWith(fake, 0x51, 0x35, 0xff, 0x00, 0xff, 0x00).length, 1);
});

test("retries a failed surface sample and never saves it", async () => {
  const { fake, client } = connect(0x1b63);
  fake.calibrationFailures = 1;

  const reply = await client.calibrateSurface();

  assert.deepEqual(
    [...reply.subarray(0, 10)],
    [0x51, 0x35, 0x01, 0x00, 0xff, 0x00, 0x01, 0xb0, 0x00, 0x04],
  );
  assert.equal(sentWith(fake, 0x51, 0x35, 0x01).length, 2);
  // One save for the Low lift-off, one for the successful sample.
  assert.equal(sentWith(fake, 0x50, 0x03).length, 2);
});

test("rejects surface calibration after two failed samples without saving", async () => {
  const { fake, client } = connect(0x1b63);
  fake.calibrationFailures = 2;

  await assert.rejects(client.calibrateSurface(), /did not complete surface calibration/);
  assert.equal(sentWith(fake, 0x51, 0x35, 0x01).length, 2);
  // Only the Low lift-off save, never the failed sample.
  assert.equal(sentWith(fake, 0x50, 0x03).length, 1);
});

test("does not retry a timed-out calibration and drops its late reply on the next run", async () => {
  const { fake, client } = connect(0x1b63);
  fake.calibrationFailures = 1;
  fake.calibrationReplyDelays.push(1);

  await assert.rejects(client.calibrateSurface(), /did not answer the HID request/);
  assert.equal(sentWith(fake, 0x51, 0x35, 0x01).length, 1);

  const reply = await client.calibrateSurface();

  assert.deepEqual(
    [...reply.subarray(0, 7)],
    [0x51, 0x35, 0x01, 0x00, 0xff, 0x00, 0x01],
  );
  assert.equal(sentWith(fake, 0x51, 0x35, 0x01).length, 2);
  assert.equal(sentWith(fake, 0x50, 0x03).length, 3);
});

test("times out a silent calibration and never saves the sample", async () => {
  const { fake, client } = connect(0x1b63);
  fake.calibrationSilences = 1;

  await assert.rejects(client.calibrateSurface(), /did not answer the HID request/);
  assert.equal(sentWith(fake, 0x51, 0x35, 0x01).length, 1);
  assert.equal(sentWith(fake, 0x50, 0x03).length, 1);
});

test("restores the user's lift-off after calibration, even when it fails", async () => {
  for (const failures of [0, 2]) {
    const { fake, client } = connect(0x1b63);
    fake.liftOff = 1;
    fake.calibrationFailures = failures;

    const run = client.calibrateSurface();
    if (failures) await assert.rejects(run, /did not complete surface calibration/);
    else await run;

    assert.equal(sentWith(fake, 0x51, 0x35, 0xff, 0x00, 0xff, 0x00).length, 1);
    assert.equal(sentWith(fake, 0x51, 0x35, 0xff, 0x00, 0xff, 0x01).length, 1);
    assert.equal(fake.liftOff, 1);
  }
});

test("reports a failed save after a good sample as a save failure", async () => {
  const { fake, client } = connect(0x1b63);
  fake.sleepAfterCalibration = true;

  await assert.rejects(client.calibrateSurface(), /sampled the surface but could not save/);
  assert.equal(sentWith(fake, 0x51, 0x35, 0x01).length, 1);
});

test("models without surface calibration reject calibrateSurface", async () => {
  const { client } = connect(0x1a92);

  await assert.rejects(client.calibrateSurface(), /no surface calibration/);
});

test("writes, saves and reads angle tuning", async () => {
  const { fake, client } = connect(0x1b63);

  assert.equal(await client.setAngleTuning(-20), -20);
  assert.deepEqual(sentWith(fake, 0x51, 0x31, 0x0b)[0].slice(0, 6), [0x51, 0x31, 0x0b, 0x00, 0xec, 0xff]);

  const writeIndex = fake.sent.findIndex((p) => p[0] === 0x51 && p[1] === 0x31 && p[2] === 0x0b);
  const saveIndex = fake.sent.findIndex((p) => p[0] === 0x50 && p[1] === 0x03);
  assert.ok(saveIndex > writeIndex, "expected a save after the angle write");
});

test("models without angle tuning reject setAngleTuning", async () => {
  const { client } = connect(0x1a94);

  await assert.rejects(client.setAngleTuning(0), /no angle tuning/);
});

test("older models never send the sync control frame", async () => {
  const { fake, client } = connect(0x1a94);
  const { lighting } = await client.readStatus();

  await client.setLighting({ ...lighting!, mode: "Static", color: "#00ff00", brightness: 50 });

  assert.equal(sentWith(fake, 0x51, 0x42).length, 0);
});

test("the Omni-paired Mini is registered with lighting sync", () => {
  assert.equal(ASUS_MICE.get(0x1b65)!.lightingSync, true);
  assert.equal(ASUS_MICE.get(0x1b63)!.lightingSync, true);
});

test("decodes the power page block from 12 07", () => {
  const reply = packet("12 07 00 00 64 04 1e 04 10 01 01 00");
  assert.deepEqual(asusDecodePowerInfo(reply), {
    percent: 100,
    charging: true,
    voltageMv: 0x1004,
    sleepMinutes: 10,
    lowBatteryWarning: 30,
    batteryType: 1,
    fullChargeEffect: false,
  });

  reply[5] = 0xff;
  assert.equal(asusDecodePowerInfo(reply).sleepMinutes, null);
  reply[5] = 9;
  assert.throws(() => asusDecodePowerInfo(reply), /Unknown ASUS sleep mode/);
});

test("builds the captured power configuration request", () => {
  expectPrefix(
    asusSetPowerConfigRequest({ sleepMinutes: 3, lowBatteryWarning: 20, batteryType: 0, fullChargeEffect: true }),
    [0x51, 0x37, 0x00, 0x00, 0x02, 0x00, 0x14, 0x00, 0x01],
  );
  expectPrefix(
    asusSetPowerConfigRequest({ sleepMinutes: null, lowBatteryWarning: 0, batteryType: 1, fullChargeEffect: false }),
    [0x51, 0x37, 0x00, 0x00, 0xff, 0x00, 0x00, 0x01, 0x00],
  );
  assert.throws(
    () => asusSetPowerConfigRequest({ sleepMinutes: 4, lowBatteryWarning: 10, batteryType: 0, fullChargeEffect: true }),
    /sleep time/,
  );
  assert.throws(
    () => asusSetPowerConfigRequest({ sleepMinutes: 3, lowBatteryWarning: 15, batteryType: 0, fullChargeEffect: true }),
    /battery warning/,
  );
});

test("writes, saves and reads the power configuration back", async () => {
  const { fake, client } = connect(0x1b63);

  const confirmed = await client.setPowerConfig({ sleepMinutes: 5, lowBatteryWarning: 30, fullChargeEffect: false });
  assert.equal(confirmed.sleepMinutes, 5);
  assert.equal(confirmed.lowBatteryWarning, 30);
  assert.equal(confirmed.fullChargeEffect, false);
  assert.equal(confirmed.batteryType, 0);

  assert.deepEqual(sentWith(fake, 0x51, 0x37)[0].slice(0, 9), [0x51, 0x37, 0x00, 0x00, 0x03, 0x00, 0x1e, 0x00, 0x00]);
  const writeIndex = fake.sent.findIndex((p) => p[0] === 0x51 && p[1] === 0x37);
  const saveIndex = fake.sent.findIndex((p) => p[0] === 0x50 && p[1] === 0x03);
  assert.ok(saveIndex > writeIndex, "expected a save after the power write");
});

test("two concurrent power changes keep each other's fields", async () => {
  const { fake, client } = connect(0x1b63);

  const [first, second] = await Promise.all([
    client.setPowerConfig({ sleepMinutes: 5 }),
    client.setPowerConfig({ lowBatteryWarning: 30 }),
  ]);

  assert.equal(first.sleepMinutes, 5);
  // The second change has to start from the block the first one wrote. Read,
  // merge and write as three separate queue entries would let both start from
  // the old block, and the later full-block write would restore the old sleep
  // timeout the first call had just changed.
  assert.equal(second.sleepMinutes, 5);
  assert.equal(second.lowBatteryWarning, 30);
  assert.equal(fake.warningPercent, 30);
});

test("the power page reports its current settings in the status", async () => {
  const { client } = connect(0x1b63);
  const status = await client.readStatus();

  assert.equal(status.batteryPercent, 80);
  assert.equal(status.batteryVoltageMv, 4100);
  assert.equal(status.sleepTimeout, 180);
  assert.equal(status.lowBatteryWarning, 10);
  assert.equal(status.fullChargeEffect, true);
  assert.deepEqual(status.ui?.powerSettings?.sleepMinutes, [1, 2, 3, 5, 10]);
  assert.deepEqual(status.ui?.powerSettings?.lowBatteryWarnings, [0, 10, 20, 30, 40, 50]);
});

test("models without the power page reject setPowerConfig", async () => {
  const { client } = connect(0x1a94);

  await assert.rejects(client.setPowerConfig({ fullChargeEffect: false }), /no power settings/);
});

test("fails fast when the mouse answers FF AA", async () => {
  const { fake, client } = connect(0x1a94);
  fake.asleep = true;

  await assert.rejects(client.readStatus(), /asleep/);
});

test("retries once when the first reply is FF AA", async () => {
  const { fake, client } = connect(0x1a94);
  fake.sleepReplies = 1;

  const status = await client.readStatus();

  assert.equal(status.brand, "ASUS");
});

test("writes a button assignment and saves it", async () => {
  const { fake, client } = connect(0x1b63);

  const action = await client.setButtonBinding("forward", { type: "keyboard", usage: 0x04 });

  assert.deepEqual(action, { type: "keyboard", usage: 0x04 });
  const writes = sentWith(fake, 0x51, 0x21);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].slice(0, 8), [0x51, 0x21, 0x00, 0x00, 0xe5, 0x01, 0x04, 0x00]);
  assert.equal(fake.buttonBindings.get(0x01e5), 0x0004);
  const save = sentWith(fake, 0x50, 0x03);
  assert.equal(save.length, 1);
  assert.deepEqual(save[0].slice(0, 2), [0x50, 0x03]);
});

test("keeps left click fixed and refuses models without assignments", async () => {
  const mini = connect(0x1b63).client;
  await assert.rejects(
    mini.setButtonBinding("left", { type: "mouse", action: "right" }),
    /keeps left click fixed/,
  );

  const gladius = connect(0x1845).client;
  await assert.rejects(
    gladius.setButtonBinding("right", { type: "disabled" }),
    /no button assignments/,
  );
  await assert.rejects(gladius.resetButtonBindings(), /no button assignments/);
});

test("times out when the mouse never echoes a button write", async () => {
  const { fake, client } = connect(0x1b63);
  fake.buttonSilences = 1;

  await assert.rejects(
    client.setButtonBinding("right", { type: "disabled" }),
    /did not answer the HID request/,
  );
  assert.equal(sentWith(fake, 0x50, 0x03).length, 0);
});

test("rejects an acknowledgement that names a different button", async () => {
  const { fake, client } = connect(0x1b63);
  fake.buttonEchoMismatch = true;

  await assert.rejects(
    client.setButtonBinding("right", { type: "disabled" }),
    /did not answer the HID request/,
  );
  assert.equal(sentWith(fake, 0x50, 0x03).length, 0);
});

test("reset writes the official seven buttons plus the DPI switch, then saves once", async () => {
  const { fake, client } = connect(0x1b63);

  await client.resetButtonBindings();
  const writes = sentWith(fake, 0x51, 0x21);
  assert.deepEqual(
    writes.map((p) => p[4] | (p[5] << 8)),
    [0x01f1, 0x01e4, 0x01e5, 0x01f0, 0x01e8, 0x01f2, 0x01e9, 0x01e6],
  );
  for (const write of writes) {
    assert.equal(write[6] | (write[7] << 8), write[4] | (write[5] << 8));
  }
  const saves = sentWith(fake, 0x50, 0x03);
  assert.equal(saves.length, 1);
  assert.deepEqual(fake.sent.at(-1)?.slice(0, 2), new Uint8Array([0x50, 0x03]));
});

test("a remap cannot land in the middle of the reset sequence", async () => {
  const { fake, client } = connect(0x1b63);

  // The reset is eight writes and one save on whichever profile is current. If
  // another write queues between two of them it persists on that profile, so the
  // caller ends up half-reset with no error to show for it.
  await Promise.all([
    client.resetButtonBindings(),
    client.setButtonBinding("right", { type: "disabled" }),
  ]);

  const isResetWrite = (frame: Uint8Array) =>
    frame[0] === 0x51 &&
    frame[1] === 0x21 &&
    (frame[6] | (frame[7] << 8)) === (frame[4] | (frame[5] << 8));
  const firstSave = fake.sent.findIndex((frame) => frame[0] === 0x50 && frame[1] === 0x03);
  assert.ok(firstSave > 0, "the reset never saved");
  const writtenBeforeSaving = fake.sent.slice(0, firstSave).filter(isResetWrite).length;
  assert.equal(writtenBeforeSaving, 8, "the reset was split by another write");
});

test("a lift-off change cannot land between the calibration prep and the sample", async () => {
  const { fake, client } = connect(0x1b63);

  // Calibration writes Low lift-off and then samples, because the result belongs
  // to that sensor state. A High write squeezed in between would mean the sample
  // was taken at a height the preparation did not verify.
  await Promise.all([client.calibrateSurface(), client.setLiftOffDistance("High")]);

  const isLiftOffWrite = (frame: Uint8Array) => frame[0] === 0x51 && frame[1] === 0x35 && frame[2] === 0xff;
  const startAt = fake.sent.findIndex((frame) => frame[0] === 0x51 && frame[1] === 0x35 && frame[2] === 0x01);
  assert.ok(startAt > 0, "calibration never started");
  const lastLiftOff = fake.sent.slice(0, startAt).filter(isLiftOffWrite).at(-1);
  assert.ok(lastLiftOff, "no lift-off was written before the sample");
  assert.equal(lastLiftOff[5], 0, "the sample was taken with High lift-off");
});

test("factory reset sends 50 04, restores the preset surface, then saves twice", async () => {
  const { fake, client } = connect(0x1b63);

  await client.factoryReset();

  assert.deepEqual(
    fake.sent.map((frame) => [...frame.slice(0, 5)]),
    [
      [0x50, 0x04, 0, 0, 0],
      [0x51, 0x36, 0x00, 0x00, 0x01],
      [0x50, 0x03, 0, 0, 0],
      [0x50, 0x03, 0, 0, 0],
    ],
  );

  await assert.rejects(connect(0x1845).client.factoryReset(), /no factory reset command/);
});

test("reports the remap vocabulary only on models that accept it", async () => {
  const mini = await connect(0x1b63).client.readStatus();
  assert.deepEqual(mini.asusButtons?.buttons, ASUS_BUTTONS);
  assert.deepEqual(mini.asusButtons?.fixedButtons, ["left"]);
  assert.ok(mini.asusButtons?.mouseActions.includes("sniper"));
  assert.ok(mini.asusButtons?.multimediaActions.includes("volumeUp"));

  const gladius = await connect(0x1845).client.readStatus();
  assert.equal(gladius.asusButtons, null);
});

test("reports the profile reset command only on models that accept it", async () => {
  const mini = await connect(0x1b63).client.readStatus();
  assert.equal(mini.asusFactoryReset, true);
  const omni = await connect(0x1b65).client.readStatus();
  assert.equal(omni.asusFactoryReset, true);

  // The Gladius II shares the client class and the per-profile writes, so the
  // panel must not read "has a client" as "accepts 50 04 + 51 36".
  const gladius = await connect(0x1845).client.readStatus();
  assert.equal(gladius.asusFactoryReset, false);
});
