/**
 * Feature 0x1C00 (PERSISTENT REMAPPABLE ACTION) — onboard, power-cycle-safe
 * button and key remapping used by Logi Options / Options+ devices (e.g.
 * M720 Triathlon, MX Vertical, Lift, Signature M650, Pop Mouse, Ergo M575,
 * and modern Bolt/Unifying productivity peripherals).
 *
 * Unlike 0x1B04 (which can only point a button at another button's existing
 * CID or divert it to a running host daemon), 0x1C00 writes arbitrary mouse
 * buttons, keyboard chords (HID usage + 8-bit modifiers), horizontal scroll,
 * and HID Consumer/media usages directly into non-volatile device memory.
 *
 * Protocol layout derived from Solaar (`pwr-Solaar/Solaar`,
 * `lib/logitech_receiver/hidpp20.py` `KeysArrayPersistent` /
 * `PersistentRemappableAction` and `special_keys.py`). Host selector `0xFF`
 * targets the currently active host.
 *
 * Status: pure codec derived from public open-source HID++ reference;
 * hardware verification pending per-device testing.
 */

import { logitechControlName } from "./controls.js";

/** Feature 0x1C00 function nibbles. */
export const LOGITECH_PERSISTENT_REMAP = {
  /** getCapabilities(): [capabilities(2 BE)]. */
  capabilities: 0x00,
  /** getCount(): [count]. */
  count: 0x10,
  /** getControlId(index, host=0xFF): [cid(2 BE), ...]. */
  controlId: 0x20,
  /** getRemappedAction(cid(2 BE), host=0xFF): [cid(2), host, actionId, remapped(2 BE), modifiers, status]. */
  getAction: 0x30,
  /** setRemappedAction(cid(2 BE), host=0xFF, actionId, remapped(2 BE), modifiers). */
  setAction: 0x40,
  /** resetRemappedAction(cid(2 BE), host=0xFF) — restores factory default. */
  resetAction: 0x50,
} as const;

/** Host selector meaning "apply to the currently connected host". */
export const LOGITECH_PERSISTENT_CURRENT_HOST = 0xff;

/** Action categories in byte 3 of getRemappedAction / byte 0 of action data. */
export const LOGITECH_PERSISTENT_ACTION_ID = {
  empty: 0x00,
  key: 0x01,
  mouse: 0x02,
  xDisp: 0x03,
  yDisp: 0x04,
  vScroll: 0x05,
  hScroll: 0x06,
  consumer: 0x07,
  internal: 0x08,
  power: 0x09,
} as const;

export type LogitechPersistentActionId =
  (typeof LOGITECH_PERSISTENT_ACTION_ID)[keyof typeof LOGITECH_PERSISTENT_ACTION_ID];

/** Modifier bitmask used by 0x1C00 keyboard actions (standard USB HID boot modifier byte). */
export const LOGITECH_PERSISTENT_KEY_MODIFIER = {
  leftCtrl: 0x01,
  leftShift: 0x02,
  leftAlt: 0x04,
  leftMeta: 0x08,
  rightCtrl: 0x10,
  rightShift: 0x20,
  rightAlt: 0x40,
  rightMeta: 0x80,
} as const;

/** 16-bit mouse button bitmask used by 0x1C00 mouse actions (`actionId = 0x02`). */
export const LOGITECH_PERSISTENT_MOUSE_BUTTON = {
  left: 0x0001,
  right: 0x0002,
  middle: 0x0004,
  back: 0x0008,
  forward: 0x0010,
  button6: 0x0020,
  scrollLeft: 0x0040,
  scrollRight: 0x0080,
  button9: 0x0100,
  button10: 0x0200,
  button11: 0x0400,
  button12: 0x0800,
  button13: 0x1000,
  dpi: 0x2000,
  button15: 0x4000,
  button16: 0x8000,
} as const;

export const LOGITECH_PERSISTENT_MOUSE_BUTTON_NAMES: Readonly<Record<number, string>> = {
  0x0001: "Left Click",
  0x0002: "Right Click",
  0x0004: "Middle Click",
  0x0008: "Back",
  0x0010: "Forward",
  0x0020: "Button 6",
  0x0040: "Scroll Left",
  0x0080: "Scroll Right",
  0x0100: "Button 9",
  0x0200: "Button 10",
  0x0400: "Button 11",
  0x0800: "Button 12",
  0x1000: "Button 13",
  0x2000: "DPI Button",
  0x4000: "Button 15",
  0x8000: "Button 16",
};

/** Horizontal scroll values for `actionId = 0x06`. */
export const LOGITECH_PERSISTENT_HSCROLL = {
  left: 0x4000,
  right: 0x8000,
} as const;

/** Common HID Consumer Page (0x0C) usage labels used in Logitech Options+ bindings. */
export const LOGITECH_CONSUMER_USAGE_NAMES: Readonly<Record<number, string>> = {
  0x0030: "Power",
  0x0032: "Sleep",
  0x006f: "Brightness Up",
  0x0070: "Brightness Down",
  0x00b0: "Play",
  0x00b1: "Pause",
  0x00b3: "Fast Forward",
  0x00b4: "Rewind",
  0x00b5: "Next Track",
  0x00b6: "Previous Track",
  0x00b7: "Stop",
  0x00b8: "Eject",
  0x00cd: "Play / Pause",
  0x00e2: "Mute",
  0x00e9: "Volume Up",
  0x00ea: "Volume Down",
  0x018a: "Email",
  0x0192: "Calculator",
  0x0194: "File Browser",
  0x0196: "Web Browser",
  0x019e: "Lock Screen",
  0x021a: "Undo",
  0x021b: "Copy",
  0x021c: "Cut",
  0x021d: "Paste",
  0x021f: "Find",
  0x0221: "Search",
  0x0223: "Browser Home",
  0x0224: "Browser Back",
  0x0225: "Browser Forward",
  0x0226: "Browser Stop",
  0x0227: "Browser Refresh",
  0x022a: "Bookmarks",
  0x022d: "Zoom In",
  0x022e: "Zoom Out",
  0x0236: "Pan Left",
  0x0237: "Pan Right",
};

const HID_KEY_NAMES: Readonly<Record<number, string>> = (() => {
  const names: Record<number, string> = {};
  for (let i = 0; i < 26; i += 1) names[0x04 + i] = String.fromCharCode(65 + i);
  for (let i = 0; i < 10; i += 1) names[0x1e + i] = String((i + 1) % 10);
  for (let i = 0; i < 12; i += 1) names[0x3a + i] = `F${i + 1}`;
  for (let i = 0; i < 12; i += 1) names[0x68 + i] = `F${i + 13}`;
  return Object.assign(names, {
    0x00: "None",
    0x28: "Enter",
    0x29: "Esc",
    0x2a: "Backspace",
    0x2b: "Tab",
    0x2c: "Space",
    0x2d: "Minus",
    0x2e: "Equal",
    0x2f: "[",
    0x30: "]",
    0x31: "\\",
    0x33: ";",
    0x34: "'",
    0x35: "`",
    0x36: ",",
    0x37: ".",
    0x38: "/",
    0x39: "Caps Lock",
    0x46: "Print Screen",
    0x47: "Scroll Lock",
    0x48: "Pause",
    0x49: "Insert",
    0x4a: "Home",
    0x4b: "Page Up",
    0x4c: "Delete",
    0x4d: "End",
    0x4e: "Page Down",
    0x4f: "Right",
    0x50: "Left",
    0x51: "Down",
    0x52: "Up",
    0x53: "Num Lock",
    0x54: "Numpad /",
    0x55: "Numpad *",
    0x56: "Numpad -",
    0x57: "Numpad +",
    0x58: "Numpad Enter",
    0x62: "Numpad 0",
    0x63: "Numpad .",
    0x65: "Menu",
  });
})();

export function logitechHidKeyName(usage: number): string {
  if (usage >= 0x59 && usage <= 0x61) return `Numpad ${usage - 0x59 + 1}`;
  return HID_KEY_NAMES[usage] ?? `Key 0x${usage.toString(16).padStart(2, "0").toUpperCase()}`;
}

export function logitechConsumerUsageName(usage: number): string {
  return LOGITECH_CONSUMER_USAGE_NAMES[usage]
    ?? `Consumer 0x${usage.toString(16).padStart(4, "0").toUpperCase()}`;
}

export function formatLogitechKeyChord(modifiers: number, usage: number): string {
  const parts: string[] = [];
  if (modifiers & LOGITECH_PERSISTENT_KEY_MODIFIER.leftCtrl) parts.push("Ctrl");
  if (modifiers & LOGITECH_PERSISTENT_KEY_MODIFIER.leftShift) parts.push("Shift");
  if (modifiers & LOGITECH_PERSISTENT_KEY_MODIFIER.leftAlt) parts.push("Alt");
  if (modifiers & LOGITECH_PERSISTENT_KEY_MODIFIER.leftMeta) parts.push("Meta");
  if (modifiers & LOGITECH_PERSISTENT_KEY_MODIFIER.rightCtrl) parts.push("RCtrl");
  if (modifiers & LOGITECH_PERSISTENT_KEY_MODIFIER.rightShift) parts.push("RShift");
  if (modifiers & LOGITECH_PERSISTENT_KEY_MODIFIER.rightAlt) parts.push("RAlt");
  if (modifiers & LOGITECH_PERSISTENT_KEY_MODIFIER.rightMeta) parts.push("RMeta");
  parts.push(logitechHidKeyName(usage));
  return parts.join("+");
}

export type LogitechPersistentAction =
  | { kind: "empty" }
  | { kind: "key"; usage: number; modifiers: number }
  | { kind: "mouse"; buttonMask: number }
  | { kind: "hScroll"; direction: "left" | "right" | number }
  | { kind: "vScroll"; amount: number }
  | { kind: "xDisp"; amount: number }
  | { kind: "yDisp"; amount: number }
  | { kind: "consumer"; usage: number }
  | { kind: "internal"; code: number }
  | { kind: "power"; code: number }
  | { kind: "raw"; actionId: number; value: number; modifiers: number };

export interface LogitechPersistentRemapEntry {
  controlId: number;
  name: string;
  actionId: number;
  value: number;
  modifiers: number;
  /** Byte 7 from getRemappedAction: 0 = default, 1 = remapped. */
  status: number;
  remapped: boolean;
  action: LogitechPersistentAction;
  label: string;
}

/** Decodes `getCapabilities` (fn 0x00) — 16-bit big-endian capability bitmask. */
export function decodePersistentRemapCapabilities(
  payload: Uint8Array | readonly number[],
): number | null {
  if (payload.length < 2) return null;
  return ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
}

/** Decodes `getCount` (fn 0x10). */
export function decodePersistentRemapCount(
  payload: Uint8Array | readonly number[],
): number | null {
  return payload[0] ?? null;
}

/** Builds `getControlId(index, host)` payload (fn 0x20). */
export function buildPersistentRemapControlIdRead(
  index: number,
  host: number = LOGITECH_PERSISTENT_CURRENT_HOST,
): number[] {
  return [index & 0xff, host & 0xff];
}

/** Decodes `getControlId` reply (fn 0x20) — 16-bit big-endian control ID. */
export function decodePersistentRemapControlId(
  payload: Uint8Array | readonly number[],
): number | null {
  if (payload.length < 2) return null;
  return ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
}

/** Builds `getRemappedAction(cid, host)` payload (fn 0x30). */
export function buildPersistentRemapActionRead(
  controlId: number,
  host: number = LOGITECH_PERSISTENT_CURRENT_HOST,
): number[] {
  return [(controlId >> 8) & 0xff, controlId & 0xff, host & 0xff];
}

/** Formats a decoded persistent action into a concise human-readable label. */
export function formatPersistentRemapAction(action: LogitechPersistentAction): string {
  switch (action.kind) {
    case "empty":
      return "None";
    case "key":
      return formatLogitechKeyChord(action.modifiers, action.usage);
    case "mouse":
      return LOGITECH_PERSISTENT_MOUSE_BUTTON_NAMES[action.buttonMask]
        ?? `Mouse Button 0x${action.buttonMask.toString(16).padStart(4, "0").toUpperCase()}`;
    case "hScroll":
      if (action.direction === "left") return "Scroll Left";
      if (action.direction === "right") return "Scroll Right";
      return `Horizontal Scroll 0x${action.direction.toString(16).padStart(4, "0").toUpperCase()}`;
    case "vScroll":
      return `Vertical Scroll ${action.amount}`;
    case "xDisp":
      return `X Displacement ${action.amount}`;
    case "yDisp":
      return `Y Displacement ${action.amount}`;
    case "consumer":
      return logitechConsumerUsageName(action.usage);
    case "internal":
      return `Internal Action 0x${action.code.toString(16).padStart(4, "0").toUpperCase()}`;
    case "power":
      return `Power 0x${action.code.toString(16).padStart(4, "0").toUpperCase()}`;
    case "raw":
      return `Action 0x${action.actionId.toString(16).padStart(2, "0").toUpperCase()}`;
  }
}

/**
 * Decodes `getRemappedAction` reply (fn 0x30):
 * `[cidHi, cidLo, host, actionId, valueHi, valueLo, modifiers, status]`.
 */
export function decodePersistentRemapAction(
  payload: Uint8Array | readonly number[],
  fallbackControlId?: number,
): LogitechPersistentRemapEntry | null {
  if (payload.length < 8) return null;
  const at = (i: number): number => payload[i] ?? 0;
  const rawCid = (at(0) << 8) | at(1);
  const controlId = rawCid !== 0 ? rawCid : (fallbackControlId ?? 0);
  const actionId = at(3);
  const value = (at(4) << 8) | at(5);
  const modifiers = at(6);
  const status = at(7);

  let action: LogitechPersistentAction;
  switch (actionId) {
    case LOGITECH_PERSISTENT_ACTION_ID.empty:
      action = { kind: "empty" };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.key:
      action = { kind: "key", usage: value, modifiers };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.mouse:
      action = { kind: "mouse", buttonMask: value };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.xDisp:
      action = { kind: "xDisp", amount: value };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.yDisp:
      action = { kind: "yDisp", amount: value };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.vScroll:
      action = { kind: "vScroll", amount: value };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.hScroll:
      action = {
        kind: "hScroll",
        direction: value === LOGITECH_PERSISTENT_HSCROLL.left
          ? "left"
          : value === LOGITECH_PERSISTENT_HSCROLL.right
            ? "right"
            : value,
      };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.consumer:
      action = { kind: "consumer", usage: value };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.internal:
      action = { kind: "internal", code: value };
      break;
    case LOGITECH_PERSISTENT_ACTION_ID.power:
      action = { kind: "power", code: value };
      break;
    default:
      action = { kind: "raw", actionId, value, modifiers };
      break;
  }

  return {
    controlId,
    name: logitechControlName(controlId),
    actionId,
    value: action.kind === "empty" ? 0 : value,
    modifiers: action.kind === "empty" ? 0 : modifiers,
    status,
    remapped: status !== 0,
    action,
    label: formatPersistentRemapAction(action),
  };
}

/** Encodes a `LogitechPersistentAction` into its 4-byte wire representation `[actionId, valueHi, valueLo, modifiers]`. */
export function encodePersistentRemapActionBytes(action: LogitechPersistentAction): [number, number, number, number] {
  let actionId: number;
  let value = 0;
  let modifiers = 0;

  switch (action.kind) {
    case "empty":
      actionId = LOGITECH_PERSISTENT_ACTION_ID.empty;
      break;
    case "key":
      if (!Number.isInteger(action.usage) || action.usage < 0 || action.usage > 0xffff) {
        throw new Error(`Invalid HID key usage ${action.usage}.`);
      }
      if (!Number.isInteger(action.modifiers) || action.modifiers < 0 || action.modifiers > 0xff) {
        throw new Error(`Invalid modifier mask ${action.modifiers}.`);
      }
      actionId = LOGITECH_PERSISTENT_ACTION_ID.key;
      value = action.usage;
      modifiers = action.modifiers;
      break;
    case "mouse":
      if (!Number.isInteger(action.buttonMask) || action.buttonMask < 1 || action.buttonMask > 0xffff) {
        throw new Error(`Invalid mouse button mask ${action.buttonMask}.`);
      }
      actionId = LOGITECH_PERSISTENT_ACTION_ID.mouse;
      value = action.buttonMask;
      break;
    case "hScroll":
      actionId = LOGITECH_PERSISTENT_ACTION_ID.hScroll;
      value = action.direction === "left"
        ? LOGITECH_PERSISTENT_HSCROLL.left
        : action.direction === "right"
          ? LOGITECH_PERSISTENT_HSCROLL.right
          : action.direction;
      break;
    case "vScroll":
      actionId = LOGITECH_PERSISTENT_ACTION_ID.vScroll;
      value = action.amount & 0xffff;
      break;
    case "xDisp":
      actionId = LOGITECH_PERSISTENT_ACTION_ID.xDisp;
      value = action.amount & 0xffff;
      break;
    case "yDisp":
      actionId = LOGITECH_PERSISTENT_ACTION_ID.yDisp;
      value = action.amount & 0xffff;
      break;
    case "consumer":
      if (!Number.isInteger(action.usage) || action.usage < 0 || action.usage > 0xffff) {
        throw new Error(`Invalid HID consumer usage ${action.usage}.`);
      }
      actionId = LOGITECH_PERSISTENT_ACTION_ID.consumer;
      value = action.usage;
      break;
    case "internal":
      actionId = LOGITECH_PERSISTENT_ACTION_ID.internal;
      value = action.code & 0xffff;
      break;
    case "power":
      actionId = LOGITECH_PERSISTENT_ACTION_ID.power;
      value = action.code & 0xffff;
      break;
    case "raw":
      actionId = action.actionId & 0xff;
      value = action.value & 0xffff;
      modifiers = action.modifiers & 0xff;
      break;
  }

  return [actionId, (value >> 8) & 0xff, value & 0xff, modifiers & 0xff];
}

/**
 * Builds `setRemappedAction` payload (fn 0x40):
 * `[cidHi, cidLo, host, actionId, valueHi, valueLo, modifiers]`.
 */
export function buildPersistentRemapWrite(
  controlId: number,
  action: LogitechPersistentAction,
  host: number = LOGITECH_PERSISTENT_CURRENT_HOST,
): number[] {
  const [actionId, valueHi, valueLo, modifiers] = encodePersistentRemapActionBytes(action);
  return [(controlId >> 8) & 0xff, controlId & 0xff, host & 0xff, actionId, valueHi, valueLo, modifiers];
}

/**
 * Builds `resetRemappedAction` payload (fn 0x50):
 * `[cidHi, cidLo, host]` — restores the control to its factory default action.
 */
export function buildPersistentRemapReset(
  controlId: number,
  host: number = LOGITECH_PERSISTENT_CURRENT_HOST,
): number[] {
  return [(controlId >> 8) & 0xff, controlId & 0xff, host & 0xff];
}
