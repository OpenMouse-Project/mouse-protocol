/*
 * The settings-block layout (field index and offset follow the DPI stage
 * count) and the per-zone lighting reply are ported from libratbag's ASUS
 * driver (src/asus.c, src/driver-asus.c):
 *
 * Copyright (C) 2021 Kyoken, kyoken@kyoken.ninja
 *
 * Permission is hereby granted, free of charge, to any person obtaining a
 * copy of this software and associated documentation files (the "Software"),
 * to deal in the Software without restriction, including without limitation
 * the rights to use, copy, modify, merge, publish, distribute, sublicense,
 * and/or sell copies of the Software, and to permit persons to whom the
 * Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice (including the next
 * paragraph) shall be included in all copies or substantial portions of the
 * Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL
 * THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
 * DEALINGS IN THE SOFTWARE.
 */

import type { AsusMouseModel } from "./devices.js";

export * from "./devices.js";
export * from "./omni.js";

export const ASUS_VENDOR_ID = 0x0b05;

export const ASUS_USAGE_PAGE = 0xff01;
export const ASUS_USAGE = 0x0001;

export const ASUS_REPORT_ID = 0;
export const ASUS_REPORT_SIZE = 64;

/** Wire value is the index. 2000 Hz and up need the polling booster. */
export const ASUS_POLLING_RATES = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

export const ASUS_DEBOUNCE_MS = [12, 16, 20, 24, 28, 32] as const;

export type AsusLiftOffDistance = "Low" | "High";

export interface AsusSettings {
  dpiStages: number[];
  pollingRateHz: number;
  debounceMs: number | null;
  angleSnapping: boolean;
  /** Degrees, -20..20; null when the model has no angle tuning field. */
  angleTuning?: number | null;
}

export interface AsusProfile {
  onboardProfile: number;
  activeDpiStage: number;
  /** `major.minor.patch`, e.g. `1.00.15`; absent when the reply has no version field. */
  firmware?: string;
}

export interface AsusRawLightingZone {
  mode: number;
  /** Wire scale, 0 to the model's `brightnessMax`. */
  brightness: number;
  red: number;
  green: number;
  blue: number;
}

export interface AsusBattery {
  percent: number;
  charging: boolean;
}

/** Wire idle-time codes from Gear Link's power page, in minutes. */
export const ASUS_SLEEP_MINUTES = [1, 2, 3, 5, 10] as const;

/** `0xff` is Gear Link's "never". */
const ASUS_SLEEP_NEVER = 0xff;

/** Battery-warning lighting levels the power page offers; 0 turns it off. */
export const ASUS_LOW_BATTERY_WARNINGS = [0, 10, 20, 30, 40, 50] as const;

export interface AsusPowerInfo {
  percent: number;
  charging: boolean;
  /** Pack voltage in millivolts. */
  voltageMv: number;
  /** Idle minutes before sleep; null when the mouse never sleeps. */
  sleepMinutes: number | null;
  lowBatteryWarning: number;
  /** 0 for dry cells, 1 for rechargeable. Written back unchanged. */
  batteryType: number;
  /** Keep the LEDs on once charging completes. */
  fullChargeEffect: boolean;
}

export interface AsusPowerConfig {
  sleepMinutes: number | null;
  lowBatteryWarning: number;
  batteryType: number;
  fullChargeEffect: boolean;
}

export type AsusRgb = readonly [number, number, number];

/** Physical buttons Gear Link's remap page offers. `left` is locked in the UI but is written by a reset. */
export type AsusButtonName = "left" | "right" | "wheel" | "back" | "forward" | "wheelUp" | "wheelDown" | "dpiSwitch";

/** Mouse functions a button can be reassigned to. */
export type AsusMouseAction =
  | "left"
  | "right"
  | "wheel"
  | "back"
  | "forward"
  | "dpiSwitch"
  | "sniper"
  | "wheelUp"
  | "wheelDown"
  | "doubleClick";

/** Media keys Gear Link lists under "Multimedia". */
export type AsusMultimediaAction =
  | "volumeUp"
  | "volumeDown"
  | "mute"
  | "playPause"
  | "previous"
  | "next"
  | "stop";

export type AsusButtonAction =
  /** The button's own factory function (wire value equals its button id). */
  | { type: "default" }
  | { type: "mouse"; action: AsusMouseAction }
  /** One US-layout HID keyboard usage (A = 0x04), sent as 0x00xx. */
  | { type: "keyboard"; usage: number }
  /** A media key, encoded as 0x00f0-0x00f6. */
  | { type: "multimedia"; action: AsusMultimediaAction }
  /** Sends nothing; Gear Link's "Disabled". */
  | { type: "disabled" };

/** Display order used by the remap card, matching Gear Link's per-button rows. */
export const ASUS_BUTTONS: readonly AsusButtonName[] = [
  "left",
  "right",
  "wheel",
  "back",
  "forward",
  "wheelUp",
  "wheelDown",
  "dpiSwitch",
];

/** Armoury Crate's reset order: right, back, forward, left, wheel up, wheel click, wheel down.
 * The bottom DPI switch is not in that captured sequence; OpenMouse appends it so the
 * global reset also clears the extension mapping, then saves once. */
export const ASUS_BUTTON_RESET_ORDER: readonly AsusButtonName[] = [
  "right",
  "back",
  "forward",
  "left",
  "wheelUp",
  "wheel",
  "wheelDown",
  "dpiSwitch",
];

/** Mouse actions in Gear Link's picker order. */
export const ASUS_MOUSE_ACTIONS: readonly AsusMouseAction[] = [
  "left",
  "right",
  "wheel",
  "back",
  "forward",
  "dpiSwitch",
  "sniper",
  "wheelUp",
  "wheelDown",
  "doubleClick",
];

/** Multimedia actions in Gear Link's picker order. */
export const ASUS_MULTIMEDIA_ACTIONS: readonly AsusMultimediaAction[] = [
  "volumeUp",
  "volumeDown",
  "mute",
  "playPause",
  "previous",
  "next",
  "stop",
];

/** Wire button ids, captured from Gear Link and Armoury Crate. */
const ASUS_BUTTON_CODES: Readonly<Record<AsusButtonName, number>> = {
  left: 0x01f0,
  right: 0x01f1,
  wheel: 0x01f2,
  back: 0x01e4,
  forward: 0x01e5,
  wheelUp: 0x01e8,
  wheelDown: 0x01e9,
  dpiSwitch: 0x01e6,
};

const ASUS_MOUSE_ACTION_CODES: Readonly<Record<AsusMouseAction, number>> = {
  left: 0x01f0,
  right: 0x01f1,
  wheel: 0x01f2,
  back: 0x01e4,
  forward: 0x01e5,
  dpiSwitch: 0x01e6,
  sniper: 0x01e7,
  wheelUp: 0x01e8,
  wheelDown: 0x01e9,
  doubleClick: 0x01e3,
};

/** Captured from Gear Link writing media keys to the Harpe Ace Mini's forward button. */
const ASUS_MULTIMEDIA_ACTION_CODES: Readonly<Record<AsusMultimediaAction, number>> = {
  volumeUp: 0x00f6,
  volumeDown: 0x00f5,
  mute: 0x00f4,
  playPause: 0x00f0,
  previous: 0x00f2,
  next: 0x00f3,
  stop: 0x00f1,
};

/** Gear Link's "Disabled". */
const ASUS_DISABLED_ACTION = 0x01ff;

export function asusButtonCode(button: AsusButtonName): number {
  return ASUS_BUTTON_CODES[button];
}

/**
 * `51 21 00 00 <button LE16> <action LE16>` — one button per frame, followed by
 * `50 03` from the caller. The mouse echoes the frame, which the driver uses as
 * its write acknowledgement; a keyboard action is the bare HID usage in the low
 * byte (`0x00xx`), a multimedia action is its `0x00f0`-`0x00f6` code, and
 * "default" writes the button's own id.
 */
export function asusSetButtonMappingRequest(button: AsusButtonName, action: AsusButtonAction): Uint8Array {
  let code: number;
  switch (action.type) {
    case "default":
      code = ASUS_BUTTON_CODES[button];
      break;
    case "mouse":
      code = ASUS_MOUSE_ACTION_CODES[action.action];
      break;
    case "keyboard":
      if (!Number.isInteger(action.usage) || action.usage < 0x04 || action.usage > 0xff) {
        throw new Error("ASUS keyboard actions need a single HID usage from 0x04 to 0xff.");
      }
      code = action.usage;
      break;
    case "multimedia": {
      const media: number | undefined = ASUS_MULTIMEDIA_ACTION_CODES[action.action];
      if (media === undefined) {
        throw new Error(`Unsupported ASUS multimedia action: ${action.action}`);
      }
      code = media;
      break;
    }
    case "disabled":
      code = ASUS_DISABLED_ACTION;
      break;
  }

  const buttonCode = ASUS_BUTTON_CODES[button];
  return request(
    0x51,
    0x21,
    0x00,
    0x00,
    buttonCode & 0xff,
    buttonCode >> 8,
    code & 0xff,
    code >> 8,
  );
}

/** Rate, debounce and angle snapping follow the DPI stages in the settings block. */
const FIELD_RATE = 0;
const FIELD_DEBOUNCE = 1;
const FIELD_SNAPPING = 2;
/** Signed int16 degrees, captured from Gear Link's performance page. */
const FIELD_ANGLE = 3;

/** Wire zone ids by position. A model lists only the zones it has, so its index is not the id. */
const ZONE_IDS: readonly string[] = ["Logo", "Scroll wheel", "Underglow"];

function zoneId(model: AsusMouseModel, zone: number): number {
  return ZONE_IDS.indexOf(model.zones[zone]);
}

function settingField(model: AsusMouseModel, field: number): number {
  return model.dpiStages + field;
}

function settingOffset(model: AsusMouseModel, field: number): number {
  return 4 + model.dpiStages * 2 + field * 2;
}

function requirePrefix(data: Uint8Array, expected: readonly number[], name: string, minLength: number): void {
  if (data.length < minLength) {
    throw new Error(`${name} reply is too short.`);
  }

  expected.forEach((byte, i) => {
    if (data[i] !== byte) {
      throw new Error(`${name} reply has unexpected byte ${i}: 0x${data[i].toString(16).padStart(2, "0")}`);
    }
  });
}

function readUint16LE(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

function readInt16LE(data: Uint8Array, offset: number): number {
  const raw = readUint16LE(data, offset);
  return raw & 0x8000 ? raw - 0x10000 : raw;
}

function decodeDpi(model: AsusMouseModel, value: number): number {
  return (value + 1) * model.dpiStep;
}

function request(...bytes: number[]): Uint8Array {
  const data = new Uint8Array(ASUS_REPORT_SIZE);
  data.set(bytes);
  return data;
}

function requireStage(model: AsusMouseModel, stage: number): void {
  if (!Number.isInteger(stage) || stage < 0 || stage >= model.dpiStages) {
    throw new Error(`${model.name} DPI stage must be 0-${model.dpiStages - 1}.`);
  }
}

/* ---------------------------------
 * READ DECODERS
 * --------------------------------- */

export function asusDecodeSettings(model: AsusMouseModel, data: Uint8Array, booster = false): AsusSettings {
  const rateOffset = settingOffset(model, FIELD_RATE);
  const angleOffset = settingOffset(model, FIELD_ANGLE);
  requirePrefix(
    data,
    [0x12, 0x04, 0x00],
    "ASUS settings",
    model.angleTuning ? angleOffset + 2 : settingOffset(model, FIELD_SNAPPING) + 1,
  );

  // Newer firmware keeps a polling-booster value in the high nibble. G-Helper reads it only when the booster is on.
  const boosterRaw = booster ? data[rateOffset] >> 4 : 0;
  const pollingRaw = boosterRaw || data[rateOffset] & 0x07;
  const pollingRateHz = ASUS_POLLING_RATES[pollingRaw];
  if (pollingRateHz === undefined) {
    throw new Error(`Unknown ASUS polling value 0x${pollingRaw.toString(16).padStart(2, "0")}.`);
  }

  const debounceRaw = data[settingOffset(model, FIELD_DEBOUNCE)];

  return {
    dpiStages: Array.from({ length: model.dpiStages }, (_, i) => decodeDpi(model, readUint16LE(data, 4 + i * 2))),
    pollingRateHz,
    debounceMs: model.debounce && debounceRaw >= 0x02 && debounceRaw <= 0x07 ? debounceRaw * 4 + 4 : null,
    angleSnapping: data[settingOffset(model, FIELD_SNAPPING)] === 0x01,
    ...(model.angleTuning ? { angleTuning: readInt16LE(data, angleOffset) } : {}),
  };
}

/** X values from the `12 04 02` block, four bytes (X, Y) per stage. */
export function asusDecodeDpiXY(model: AsusMouseModel, data: Uint8Array): number[] {
  requirePrefix(data, [0x12, 0x04, 0x02], "ASUS X/Y DPI", 4 + model.dpiStages * 4);

  return Array.from({ length: model.dpiStages }, (_, i) => decodeDpi(model, readUint16LE(data, 4 + i * 4)));
}

export function asusDecodeDpiColors(model: AsusMouseModel, data: Uint8Array): AsusRgb[] {
  requirePrefix(data, [0x12, 0x04, 0x03], "ASUS DPI colours", 4 + model.dpiStages * 3);

  return Array.from({ length: model.dpiStages }, (_, i) => {
    const offset = 4 + i * 3;
    return [data[offset], data[offset + 1], data[offset + 2]] as const;
  });
}

/**
 * Mouse firmware sits at `12 00` reply bytes 14..16 as BCD patch, minor, major:
 * `15 00 01` is 1.00.15, matching what Gear Link prints. Shorter replies or
 * non-BCD padding (0xFF / zeros) mean the model does not expose a version here.
 */
export function asusDecodeFirmware(data: Uint8Array): string | null {
  if (data.length < 17) return null;
  if (data[0] !== 0x12 || data[1] !== 0x00 || data[2] !== 0x00) return null;

  const validBcd = (value: number): boolean => (value >> 4) <= 9 && (value & 0x0f) <= 9;
  if (!validBcd(data[14]) || !validBcd(data[15]) || !validBcd(data[16])) return null;
  if (data[14] === 0 && data[15] === 0 && data[16] === 0) return null;

  // Print the BCD bytes as hex so 0x15 stays "15", not decimal 15 -> "f".
  return `${data[16].toString(16)}.${data[15].toString(16).padStart(2, "0")}.${data[14].toString(16).padStart(2, "0")}`;
}

export function asusDecodeProfile(model: AsusMouseModel, data: Uint8Array): AsusProfile {
  requirePrefix(data, [0x12, 0x00, 0x00], "ASUS profile", 12);

  const stageRaw = data[11];
  if (stageRaw < 1 || stageRaw > model.dpiStages) {
    throw new Error(`Invalid ${model.name} DPI stage ${stageRaw}.`);
  }

  // Only models with a verified layout expose a version here; other ASUS
  // models may use these bytes for something else.
  const firmware = model.firmwareVersion ? asusDecodeFirmware(data) : null;
  return {
    onboardProfile: data[10] + 1,
    activeDpiStage: stageRaw - 1,
    ...(firmware ? { firmware } : {}),
  };
}

export function asusDecodeLiftOffDistance(data: Uint8Array): AsusLiftOffDistance {
  requirePrefix(data, [0x12, 0x06], "ASUS lift-off", 8);

  const raw = data[7];
  if (raw === 0) return "Low";
  if (raw === 1) return "High";
  throw new Error(`Unknown ASUS lift-off value ${raw}.`);
}

export function asusDecodeLighting(model: AsusMouseModel, data: Uint8Array, zone: number): AsusRawLightingZone {
  const offset = model.lightingAllZones ? 4 + zoneId(model, zone) * 5 : 4;
  requirePrefix(data, [0x12, 0x03], "ASUS lighting", offset + 5);

  return {
    mode: data[offset],
    brightness: data[offset + 1],
    red: data[offset + 2],
    green: data[offset + 3],
    blue: data[offset + 4],
  };
}

export function asusDecodeBattery(data: Uint8Array): AsusBattery {
  requirePrefix(data, [0x12, 0x07], "ASUS battery", 10);

  return {
    percent: data[4],
    charging: data[9] > 0,
  };
}

/**
 * `12 07` also carries the power page's settings: idle time in byte 5, the
 * warning level in byte 6, pack voltage in 7-8, and the charge effect in 11.
 */
export function asusDecodePowerInfo(data: Uint8Array): AsusPowerInfo {
  requirePrefix(data, [0x12, 0x07], "ASUS power", 12);

  const sleepCode = data[5];
  const sleepMinutes = sleepCode === ASUS_SLEEP_NEVER
    ? null
    : ASUS_SLEEP_MINUTES[sleepCode];
  if (sleepMinutes === undefined) {
    throw new Error(`Unknown ASUS sleep mode ${sleepCode}.`);
  }

  return {
    percent: data[4],
    charging: data[9] === 1,
    voltageMv: readUint16LE(data, 7),
    sleepMinutes,
    lowBatteryWarning: data[6],
    batteryType: data[10],
    fullChargeEffect: data[11] === 1,
  };
}

/* ---------------------------------
 * READ REQUESTS
 * --------------------------------- */

export function asusReadSettingsRequest(): Uint8Array {
  return request(0x12, 0x04, 0x00);
}

export function asusReadDpiXYRequest(): Uint8Array {
  return request(0x12, 0x04, 0x02);
}

export function asusReadDpiColorsRequest(): Uint8Array {
  return request(0x12, 0x04, 0x03);
}

export function asusReadProfileRequest(): Uint8Array {
  return request(0x12, 0x00);
}

export function asusReadLiftOffRequest(): Uint8Array {
  return request(0x12, 0x06);
}

export function asusReadLightingRequest(model: AsusMouseModel, zone: number): Uint8Array {
  return request(0x12, 0x03, model.lightingAllZones ? 0x00 : zoneId(model, zone));
}

export function asusReadBatteryRequest(): Uint8Array {
  return request(0x12, 0x07);
}

/** Same reply as the battery read; the power page decodes the extra fields. */
export function asusReadPowerInfoRequest(): Uint8Array {
  return asusReadBatteryRequest();
}

/* ---------------------------------
 * WRITES
 * --------------------------------- */

export function asusSetDpiRequest(model: AsusMouseModel, stage: number, dpi: number, color?: AsusRgb): Uint8Array {
  requireStage(model, stage);

  if (!Number.isInteger(dpi) || dpi < model.minDpi || dpi > model.maxDpi || dpi % model.dpiStep !== 0) {
    throw new Error(`${model.name} DPI must be ${model.minDpi}-${model.maxDpi} in ${model.dpiStep}-DPI steps.`);
  }

  const encoded = dpi / model.dpiStep - 1;

  return request(0x51, 0x31, stage, 0x00, encoded & 0xff, (encoded >> 8) & 0xff, ...(color ?? []));
}

export function asusSetActiveDpiStageRequest(model: AsusMouseModel, stage: number): Uint8Array {
  requireStage(model, stage);

  return request(0x51, 0x31, 0x09, 0x00, stage + 1);
}

export function asusSetPollingRateRequest(model: AsusMouseModel, pollingRateHz: number): Uint8Array {
  const rateIndex = ASUS_POLLING_RATES.findIndex((rate) => rate === pollingRateHz);
  if (rateIndex === -1) {
    throw new Error(`Unsupported ${model.name} polling rate: ${pollingRateHz} Hz.`);
  }

  return request(0x51, 0x31, settingField(model, FIELD_RATE), 0x00, rateIndex);
}

export function asusSetProfileRequest(model: AsusMouseModel, profile: number): Uint8Array {
  if (!Number.isInteger(profile) || profile < 1 || profile > model.profiles) {
    throw new Error(`${model.name} profile must be 1-${model.profiles}.`);
  }

  return request(0x50, 0x02, profile - 1);
}

export function asusSetAngleSnappingRequest(model: AsusMouseModel, enabled: boolean): Uint8Array {
  return request(0x51, 0x31, settingField(model, FIELD_SNAPPING), 0x00, enabled ? 0x01 : 0x00);
}

/**
 * Gear Link writes signed int16 degrees (-20..20) and saves with 50 03.
 *
 * The selector is the constant `0x0b`, not `settingField(model, FIELD_ANGLE)`:
 * angle tuning does not shift with the DPI-stage count the way rate, debounce
 * and snapping do. `FIELD_ANGLE` only feeds `settingOffset` for the read.
 */
export function asusSetAngleTuningRequest(degrees: number): Uint8Array {
  if (!Number.isInteger(degrees) || degrees < -20 || degrees > 20) {
    throw new Error("ASUS angle tuning must be an integer from -20 to 20 degrees.");
  }
  const raw = degrees < 0 ? degrees + 0x10000 : degrees;
  return request(0x51, 0x31, 0x0b, 0x00, raw & 0xff, raw >> 8);
}

export function asusSetDebounceRequest(model: AsusMouseModel, milliseconds: number): Uint8Array {
  if (!ASUS_DEBOUNCE_MS.some((value) => value === milliseconds)) {
    throw new Error(`${model.name} debounce must be one of: ${ASUS_DEBOUNCE_MS.join(", ")} ms.`);
  }

  return request(0x51, 0x31, settingField(model, FIELD_DEBOUNCE), 0x00, milliseconds / 4 - 1);
}

/** Also resets the surface calibration; ASUS has no separate lift-off command. */
export function asusSetLiftOffRequest(value: AsusLiftOffDistance): Uint8Array {
  return request(0x51, 0x35, 0xff, 0x00, 0xff, value === "High" ? 1 : 0);
}

/**
 * Starts Gear Link's manual surface calibration. The firmware samples movement
 * and only answers `51 35 01 00 ff` once it has enough, so the caller must use a
 * much longer response window than a normal settings read.
 */
export function asusStartSurfaceCalibrationRequest(): Uint8Array {
  return request(0x51, 0x35, 0x01, 0x00, 0xff);
}

export function asusSetLightingRequest(
  model: AsusMouseModel,
  zone: number,
  mode: number,
  brightness: number,
  red: number,
  green: number,
  blue: number,
  speed = 0,
): Uint8Array {
  if (!Number.isInteger(zone) || zone < 0 || zone >= model.zones.length) {
    throw new Error(`${model.name} RGB zone must be 0-${model.zones.length - 1}.`);
  }

  if (brightness < 0 || brightness > model.brightnessMax) {
    throw new Error(`${model.name} RGB brightness must be 0-${model.brightnessMax}.`);
  }

  // Bytes 9 and 10 are the animation direction and random-colour flag, unused here.
  return request(0x51, 0x28, zoneId(model, zone), 0x00, mode, brightness, red, green, blue, 0x00, 0x00, speed);
}

/**
 * `51 42` hands the LEDs to the onboard effect (0) or back to Aura Sync /
 * Windows Dynamic Lighting (1). Gear Link sends the 0 form before `51 28`;
 * without it the firmware stores the effect but the system keeps the LEDs.
 */
export function asusSetLightingSyncRequest(enabled: boolean): Uint8Array {
  return request(0x51, 0x42, 0x00, 0x00, enabled ? 0x01 : 0x00);
}

/**
 * Gear Link's power page writes the whole configuration each time:
 * `51 37 00 00 <sleep> 00 <warning> <batteryType> <chargeEffect>`.
 */
export function asusSetPowerConfigRequest(config: AsusPowerConfig): Uint8Array {
  const sleepCode = config.sleepMinutes === null
    ? ASUS_SLEEP_NEVER
    : (ASUS_SLEEP_MINUTES as readonly number[]).indexOf(config.sleepMinutes);
  if (sleepCode === -1) {
    throw new Error(
      `ASUS sleep time must be ${ASUS_SLEEP_MINUTES.join(", ")} minutes or null (never).`,
    );
  }

  if (!(ASUS_LOW_BATTERY_WARNINGS as readonly number[]).includes(config.lowBatteryWarning)) {
    throw new Error(`ASUS battery warning must be one of: ${ASUS_LOW_BATTERY_WARNINGS.join(", ")}%.`);
  }

  if (config.batteryType !== 0 && config.batteryType !== 1) {
    throw new Error("ASUS battery type must be 0 (dry cells) or 1 (rechargeable).");
  }

  return request(
    0x51,
    0x37,
    0x00,
    0x00,
    sleepCode,
    0x00,
    config.lowBatteryWarning,
    config.batteryType,
    config.fullChargeEffect ? 0x01 : 0x00,
  );
}

export function asusSaveRequest(): Uint8Array {
  return request(0x50, 0x03);
}

/**
 * Gear Link's "reset all profiles" starts with `50 04`, switches the surface
 * back to its preset with `51 36 00 00 01`, then saves. The firmware keeps no
 * per-profile confirmation for either write, so callers commit with `50 03`.
 */
export function asusFactoryResetRequest(): Uint8Array {
  return request(0x50, 0x04);
}

/** Restores the preset surface after a factory reset; sends no per-profile data. */
export function asusRestorePresetSurfaceRequest(): Uint8Array {
  return request(0x51, 0x36, 0x00, 0x00, 0x01);
}
