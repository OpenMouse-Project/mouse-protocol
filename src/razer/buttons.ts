/**
 * Complete Razer 90-byte HID protocol codecs for:
 *
 * - Class `0x02` (`0x8c`/`0x0c`) button remapping across all 16 documented
 *   action categories (mouse clicks, double-click, mouse turbo, keyboard
 *   chords with all 8 L/R modifiers, keyboard turbo, consumer/media keys,
 *   system power, DPI up/down/wrap/stage/clutch, profile switching,
 *   Hypershift, scroll-wheel mode toggle, and onboard macro triggers).
 * - Class `0x02` (`0x14`/`0x94`, `0x16`/`0x96`, `0x17`/`0x97`) HyperScroll
 *   wheel control (tactile / free-spin / precision modes, scroll acceleration,
 *   and Smart-Reel automatic switching).
 * - Class `0x05` onboard profile enumeration and lifecycle (`0x8a`, `0x80`,
 *   `0x81`, `0x02`).
 * - Class `0x06` onboard macro storage and event-stream encoding/decoding
 *   (`0x80`, `0x8b`, `0x03`, `0x88`/`0x08`, `0x89`/`0x09`).
 *
 * Provenance:
 * - Button action categories, button IDs, profiles, and macro stream format:
 *   `geezmolycos/razerqdhid` (`docs/cmd_button-en.md`, `docs/cmd_profile-en.md`,
 *   `docs/cmd_macro-en.md`) and `danscMax/Sidearm` (MIT, Naga catalog).
 * - Scroll wheel mode / acceleration / Smart-Reel commands:
 *   `openrazer/openrazer` (`driver/razerchromacommon.c`).
 *
 * Pure codecs only — zero WebHID or transport dependencies.
 */

import {
  RAZER_BUTTON_TRANSACTION_ID,
  RAZER_HYPERSHIFT_LAYER,
  RAZER_STANDARD_LAYER,
  RAZER_STORAGE,
  RazerProtocolError,
  razerKeyLabel,
  type RazerCommand,
} from "./codec.js";

// ---------------------------------------------------------------------------
// Physical button IDs & per-family layouts
// ---------------------------------------------------------------------------

export const RAZER_PHYSICAL_BUTTON_ID = {
  leftClick: 0x01,
  rightClick: 0x02,
  middleClick: 0x03,
  back: 0x04,
  forward: 0x05,
  wheelUp: 0x09,
  wheelDown: 0x0a,
  topButton1: 0x0b,
  topButton2: 0x0c,
  profileButton: 0x0e,
  sniperClutch: 0x0f,
  tiltLeft: 0x34,
  tiltRight: 0x35,
  multiFunctionTrigger: 0x39,
  side1: 0x40,
  side2: 0x41,
  side3: 0x42,
  side4: 0x43,
  side5: 0x44,
  side6: 0x45,
  side7: 0x46,
  side8: 0x47,
  side9: 0x48,
  side10: 0x49,
  side11: 0x4a,
  side12: 0x4b,
  dpiLower: 0x60,
  dpiUpper: 0x6a,
  sideButton3: 0x80,
} as const;

export type RazerPhysicalButtonKey = keyof typeof RAZER_PHYSICAL_BUTTON_ID;

export const RAZER_PHYSICAL_BUTTON_LABELS: Readonly<Record<number, string>> = {
  0x01: "Left Click",
  0x02: "Right Click",
  0x03: "Middle Click",
  0x04: "Back (Mouse 4)",
  0x05: "Forward (Mouse 5)",
  0x09: "Scroll Up",
  0x0a: "Scroll Down",
  0x0b: "Top Button 1",
  0x0c: "Top Button 2",
  0x0e: "Profile Button",
  0x0f: "Sniper / Clutch Button",
  0x34: "Wheel Tilt Left",
  0x35: "Wheel Tilt Right",
  0x39: "Multi-Function Trigger (Thumb Clutch)",
  0x40: "Side Button 1",
  0x41: "Side Button 2",
  0x42: "Side Button 3",
  0x43: "Side Button 4",
  0x44: "Side Button 5",
  0x45: "Side Button 6",
  0x46: "Side Button 7",
  0x47: "Side Button 8",
  0x48: "Side Button 9",
  0x49: "Side Button 10",
  0x4a: "Side Button 11",
  0x4b: "Side Button 12",
  0x60: "DPI Button",
  0x6a: "Scroll Mode / Upper DPI Button",
  0x80: "Side Button 3 (AI Prompt)",
};

export interface RazerLayoutControl {
  id: number;
  key: RazerPhysicalButtonKey;
  label: string;
}

function layoutEntry(key: RazerPhysicalButtonKey): RazerLayoutControl {
  const id = RAZER_PHYSICAL_BUTTON_ID[key];
  return { id, key, label: RAZER_PHYSICAL_BUTTON_LABELS[id] ?? key };
}

export type RazerButtonLayoutId =
  | "standard5"
  | "standard6"
  | "basiliskV3"
  | "basiliskV4Pro"
  | "basilisk"
  | "naga12";

/**
 * Physical control layouts per Razer mouse family.
 *
 * Derived from `geezmolycos/razerqdhid` (Basilisk V3) and `danscMax/Sidearm`
 * (Naga V2 HyperSpeed), plus hardware captures on Viper V3 Pro and Viper Mini.
 */
export const RAZER_BUTTON_LAYOUTS: Readonly<Record<RazerButtonLayoutId, readonly RazerLayoutControl[]>> = {
  /** 5-button ultralight mice (Viper V2/V3 Pro, DeathAdder V3/V4 Pro). */
  standard5: [
    layoutEntry("leftClick"),
    layoutEntry("rightClick"),
    layoutEntry("middleClick"),
    layoutEntry("back"),
    layoutEntry("forward"),
    layoutEntry("wheelUp"),
    layoutEntry("wheelDown"),
    layoutEntry("dpiLower"),
  ],
  /** 6-button mice with top DPI button (Viper Mini, Cobra, Orochi V2, DeathAdder V2). */
  standard6: [
    layoutEntry("leftClick"),
    layoutEntry("rightClick"),
    layoutEntry("middleClick"),
    layoutEntry("back"),
    layoutEntry("forward"),
    layoutEntry("wheelUp"),
    layoutEntry("wheelDown"),
    layoutEntry("dpiLower"),
  ],
  /** Basilisk V3 / V3 Pro / V3 35K (11 controls including tilt, clutch, upper/lower scroll buttons, profile). */
  basiliskV3: [
    layoutEntry("leftClick"),
    layoutEntry("rightClick"),
    layoutEntry("middleClick"),
    layoutEntry("back"),
    layoutEntry("forward"),
    layoutEntry("wheelUp"),
    layoutEntry("wheelDown"),
    layoutEntry("tiltLeft"),
    layoutEntry("tiltRight"),
    layoutEntry("sniperClutch"),
    layoutEntry("dpiLower"),
    layoutEntry("dpiUpper"),
    layoutEntry("profileButton"),
  ],
  /**
   * Basilisk V4 Pro (14 controls enumerated directly from firmware `0x02/0x84`):
   * - `0x04`, `0x05`, `0x80`, `0x39`: the 4 left-side thumb controls (Back,
   *   Forward, 3rd side / AI Prompt button, and Multi-Function Trigger / clutch).
   * - `0x0e`: the M1 Edge button next to Left Click (defaults to Cycle Profile).
   * - `0x6a`, `0x60`: top Scroll Mode and DPI stage buttons behind the wheel.
   */
  basiliskV4Pro: [
    layoutEntry("leftClick"),
    layoutEntry("rightClick"),
    layoutEntry("middleClick"),
    layoutEntry("wheelUp"),
    layoutEntry("wheelDown"),
    layoutEntry("tiltLeft"),
    layoutEntry("tiltRight"),
    layoutEntry("back"),
    layoutEntry("forward"),
    layoutEntry("sideButton3"),
    layoutEntry("multiFunctionTrigger"),
    { id: RAZER_PHYSICAL_BUTTON_ID.profileButton, key: "profileButton", label: "M1 Edge Button" },
    layoutEntry("dpiLower"),
    { id: RAZER_PHYSICAL_BUTTON_ID.dpiUpper, key: "dpiUpper", label: "Scroll Mode Button" },
  ],
  /** Basilisk / Basilisk V2 / Ultimate / X HyperSpeed. */
  basilisk: [
    layoutEntry("leftClick"),
    layoutEntry("rightClick"),
    layoutEntry("middleClick"),
    layoutEntry("back"),
    layoutEntry("forward"),
    layoutEntry("wheelUp"),
    layoutEntry("wheelDown"),
    layoutEntry("tiltLeft"),
    layoutEntry("tiltRight"),
    layoutEntry("sniperClutch"),
    layoutEntry("dpiLower"),
    layoutEntry("dpiUpper"),
  ],
  /** Naga 12-button MMO grid (Naga V2 Pro / V2 HyperSpeed / Pro / X / Trinity). */
  naga12: [
    layoutEntry("leftClick"),
    layoutEntry("middleClick"),
    layoutEntry("rightClick"),
    layoutEntry("wheelUp"),
    layoutEntry("wheelDown"),
    layoutEntry("tiltLeft"),
    layoutEntry("tiltRight"),
    layoutEntry("topButton1"),
    layoutEntry("topButton2"),
    layoutEntry("side1"),
    layoutEntry("side2"),
    layoutEntry("side3"),
    layoutEntry("side4"),
    layoutEntry("side5"),
    layoutEntry("side6"),
    layoutEntry("side7"),
    layoutEntry("side8"),
    layoutEntry("side9"),
    layoutEntry("side10"),
    layoutEntry("side11"),
    layoutEntry("side12"),
  ],
};

// ---------------------------------------------------------------------------
// Class 0x02 (0x8c / 0x0c) — All 16 Razer Button Action Categories
// ---------------------------------------------------------------------------

export const RAZER_ACTION_TYPE = {
  disabled: 0x00,
  mouse: 0x01,
  keyboard: 0x02,
  macroFixed: 0x03,
  macroHold: 0x04,
  macroToggle: 0x05,
  dpi: 0x06,
  profile: 0x07,
  systemPower: 0x09,
  consumer: 0x0a,
  mouseDoubleClick: 0x0b,
  hypershift: 0x0c,
  keyboardTurbo: 0x0d,
  mouseTurbo: 0x0e,
  macroSequence: 0x0f,
  scrollModeSwitch: 0x12,
} as const;

/** Mouse button value byte inside action types 0x01, 0x0b, and 0x0e. */
export const RAZER_MOUSE_ACTION_BUTTON = {
  leftClick: 0x01,
  rightClick: 0x02,
  middleClick: 0x03,
  back: 0x04,
  forward: 0x05,
  scrollUp: 0x09,
  scrollDown: 0x0a,
  tiltLeft: 0x68,
  tiltRight: 0x69,
} as const;

export const RAZER_MOUSE_ACTION_LABELS: Readonly<Record<number, string>> = {
  0x01: "Left Click",
  0x02: "Right Click",
  0x03: "Middle Click",
  0x04: "Mouse Button 4",
  0x05: "Mouse Button 5",
  0x09: "Scroll Up",
  0x0a: "Scroll Down",
  0x68: "Tilt Left",
  0x69: "Tilt Right",
};

/** Full 8-bit HID modifier bitmask (left & right Ctrl/Shift/Alt/GUI). */
export const RAZER_EXTENDED_KEY_MODIFIERS = {
  leftCtrl: 0x01,
  leftShift: 0x02,
  leftAlt: 0x04,
  leftMeta: 0x08,
  rightCtrl: 0x10,
  rightShift: 0x20,
  rightAlt: 0x40,
  rightMeta: 0x80,
} as const;

export const RAZER_SYSTEM_POWER_ACTION = {
  powerDown: 0x01,
  sleep: 0x02,
  wakeUp: 0x04,
} as const;

export const RAZER_DPI_SUB_OP = {
  up: 0x01,
  down: 0x02,
  stageOrClutch: 0x03,
  cycleUp: 0x06,
  cycleDown: 0x07,
} as const;

export const RAZER_PROFILE_SUB_OP = {
  next: 0x01,
  previous: 0x02,
  specific: 0x03,
  cycleNext: 0x04,
  cyclePrevious: 0x05,
} as const;

export const RAZER_CONSUMER_LABELS: Readonly<Record<number, string>> = {
  0x00b5: "Next Track",
  0x00b6: "Previous Track",
  0x00b7: "Stop",
  0x00cd: "Play/Pause",
  0x00e2: "Mute",
  0x00e9: "Volume Up",
  0x00ea: "Volume Down",
  0x018a: "Email",
  0x0192: "Calculator",
  0x0194: "File Browser",
  0x0196: "Web Browser",
  0x0221: "Search",
  0x0223: "Browser Home",
  0x0224: "Browser Back",
  0x0225: "Browser Forward",
  0x0227: "Browser Refresh",
};

export type RazerButtonAction =
  | { kind: "disabled" }
  | { kind: "mouse"; button: number }
  | { kind: "mouseDoubleClick"; button: number }
  | { kind: "mouseTurbo"; button: number; intervalMs: number }
  | { kind: "keyboard"; mods: number; usage: number }
  | { kind: "keyboardTurbo"; mods: number; usage: number; intervalMs: number }
  | { kind: "systemPower"; action: number }
  | { kind: "consumer"; usage: number }
  | { kind: "dpiStep"; op: "up" | "down" | "cycleUp" | "cycleDown" }
  | { kind: "dpiStage"; stage: number }
  | { kind: "dpiClutch"; x: number; y: number }
  | { kind: "profileStep"; op: "next" | "previous" | "cycleNext" | "cyclePrevious" }
  | { kind: "profileSelect"; profile: number }
  | { kind: "hypershift" }
  | { kind: "scrollModeSwitch" }
  | { kind: "macroFixed"; macroId: number; repeats: number }
  | { kind: "macroHold"; macroId: number }
  | { kind: "macroToggle"; macroId: number }
  | { kind: "macroSequence"; macroId: number }
  | { kind: "unknown"; raw: readonly number[] };

const BUTTON_RECORD_ACTION_LEN = 7;

/**
 * Encodes any `RazerButtonAction` into its 7-byte wire payload
 * `[type, length, data0..data4]`, padded with zeros.
 */
export function razerEncodeAction(action: RazerButtonAction): [number, number, number, number, number, number, number] {
  const pad = (bytes: readonly number[]): [number, number, number, number, number, number, number] => {
    const out: number[] = [...bytes];
    while (out.length < BUTTON_RECORD_ACTION_LEN) out.push(0x00);
    return out.slice(0, BUTTON_RECORD_ACTION_LEN) as [number, number, number, number, number, number, number];
  };

  switch (action.kind) {
    case "disabled":
      return pad([RAZER_ACTION_TYPE.disabled, 0x00]);
    case "mouse":
      return pad([RAZER_ACTION_TYPE.mouse, 0x01, action.button & 0xff]);
    case "mouseDoubleClick":
      return pad([RAZER_ACTION_TYPE.mouseDoubleClick, 0x01, action.button & 0xff]);
    case "mouseTurbo": {
      if (!Number.isInteger(action.intervalMs) || action.intervalMs < 1 || action.intervalMs > 0xffff) {
        throw new RazerProtocolError(`Mouse turbo interval ${action.intervalMs} ms must be 1..65535.`);
      }
      // Note: Synapse writes length 0x01 on wheel-tilt repeat records, while
      // razerqdhid documents length 0x03 (`[button, intervalHi, intervalLo]`).
      return pad([
        RAZER_ACTION_TYPE.mouseTurbo,
        0x03,
        action.button & 0xff,
        (action.intervalMs >> 8) & 0xff,
        action.intervalMs & 0xff,
      ]);
    }
    case "keyboard":
      if (!Number.isInteger(action.usage) || action.usage < 0x01 || action.usage > 0xff) {
        throw new RazerProtocolError(`Key usage ${action.usage} must be 1..255.`);
      }
      if (!Number.isInteger(action.mods) || action.mods < 0 || action.mods > 0xff) {
        throw new RazerProtocolError(`Modifier mask ${action.mods} must be 0..255.`);
      }
      return pad([RAZER_ACTION_TYPE.keyboard, 0x02, action.mods & 0xff, action.usage & 0xff]);
    case "keyboardTurbo":
      if (!Number.isInteger(action.usage) || action.usage < 0x01 || action.usage > 0xff) {
        throw new RazerProtocolError(`Key usage ${action.usage} must be 1..255.`);
      }
      if (!Number.isInteger(action.intervalMs) || action.intervalMs < 1 || action.intervalMs > 0xffff) {
        throw new RazerProtocolError(`Keyboard turbo interval ${action.intervalMs} ms must be 1..65535.`);
      }
      return pad([
        RAZER_ACTION_TYPE.keyboardTurbo,
        0x04,
        action.mods & 0xff,
        action.usage & 0xff,
        (action.intervalMs >> 8) & 0xff,
        action.intervalMs & 0xff,
      ]);
    case "systemPower":
      return pad([RAZER_ACTION_TYPE.systemPower, 0x01, action.action & 0xff]);
    case "consumer":
      if (!Number.isInteger(action.usage) || action.usage < 0 || action.usage > 0xffff) {
        throw new RazerProtocolError(`Consumer usage ${action.usage} must be 0..65535.`);
      }
      return pad([RAZER_ACTION_TYPE.consumer, 0x02, (action.usage >> 8) & 0xff, action.usage & 0xff]);
    case "dpiStep": {
      const opByte = action.op === "up"
        ? RAZER_DPI_SUB_OP.up
        : action.op === "down"
          ? RAZER_DPI_SUB_OP.down
          : action.op === "cycleUp"
            ? RAZER_DPI_SUB_OP.cycleUp
            : RAZER_DPI_SUB_OP.cycleDown;
      return pad([RAZER_ACTION_TYPE.dpi, 0x01, opByte]);
    }
    case "dpiStage":
      if (!Number.isInteger(action.stage) || action.stage < 1 || action.stage > 5) {
        throw new RazerProtocolError(`DPI stage ${action.stage} must be 1..5.`);
      }
      return pad([RAZER_ACTION_TYPE.dpi, 0x02, RAZER_DPI_SUB_OP.stageOrClutch, action.stage]);
    case "dpiClutch":
      if (!Number.isInteger(action.x) || action.x < 100 || action.x > 0xffff
        || !Number.isInteger(action.y) || action.y < 100 || action.y > 0xffff) {
        throw new RazerProtocolError("DPI clutch coordinates must be integers between 100 and 65535.");
      }
      return pad([
        RAZER_ACTION_TYPE.dpi,
        0x05,
        RAZER_DPI_SUB_OP.stageOrClutch,
        (action.x >> 8) & 0xff,
        action.x & 0xff,
        (action.y >> 8) & 0xff,
        action.y & 0xff,
      ]);
    case "profileStep": {
      const opByte = action.op === "next"
        ? RAZER_PROFILE_SUB_OP.next
        : action.op === "previous"
          ? RAZER_PROFILE_SUB_OP.previous
          : action.op === "cycleNext"
            ? RAZER_PROFILE_SUB_OP.cycleNext
            : RAZER_PROFILE_SUB_OP.cyclePrevious;
      return pad([RAZER_ACTION_TYPE.profile, 0x01, opByte]);
    }
    case "profileSelect":
      if (!Number.isInteger(action.profile) || action.profile < 1 || action.profile > 5) {
        throw new RazerProtocolError(`Profile ${action.profile} must be 1..5.`);
      }
      return pad([RAZER_ACTION_TYPE.profile, 0x02, RAZER_PROFILE_SUB_OP.specific, action.profile]);
    case "hypershift":
      return pad([RAZER_ACTION_TYPE.hypershift, 0x01, 0x01]);
    case "scrollModeSwitch":
      return pad([RAZER_ACTION_TYPE.scrollModeSwitch, 0x01, 0x01]);
    case "macroFixed":
      return pad([
        RAZER_ACTION_TYPE.macroFixed,
        0x03,
        (action.macroId >> 8) & 0xff,
        action.macroId & 0xff,
        action.repeats & 0xff,
      ]);
    case "macroHold":
      return pad([RAZER_ACTION_TYPE.macroHold, 0x02, (action.macroId >> 8) & 0xff, action.macroId & 0xff]);
    case "macroToggle":
      return pad([RAZER_ACTION_TYPE.macroToggle, 0x02, (action.macroId >> 8) & 0xff, action.macroId & 0xff]);
    case "macroSequence":
      return pad([RAZER_ACTION_TYPE.macroSequence, 0x02, (action.macroId >> 8) & 0xff, action.macroId & 0xff]);
    case "unknown":
      throw new RazerProtocolError("Refusing to encode an unrecognised Razer action.");
  }
}

/**
 * Decodes a 10-byte class `0x02`/`0x8c` reply (`[profile, button, layer, ...7 action bytes]`)
 * into a structured `RazerButtonAction`.
 */
export function razerDecodeAction(args: Uint8Array | readonly number[]): RazerButtonAction {
  const action = Array.from(args.slice(3, 3 + BUTTON_RECORD_ACTION_LEN));
  while (action.length < BUTTON_RECORD_ACTION_LEN) action.push(0x00);
  const [type, length, d0, d1, d2, d3, d4] = action as [number, number, number, number, number, number, number];

  switch (type) {
    case RAZER_ACTION_TYPE.disabled:
      return { kind: "disabled" };
    case RAZER_ACTION_TYPE.mouse:
      return { kind: "mouse", button: d0 };
    case RAZER_ACTION_TYPE.mouseDoubleClick:
      return { kind: "mouseDoubleClick", button: d0 };
    case RAZER_ACTION_TYPE.mouseTurbo:
      return { kind: "mouseTurbo", button: d0, intervalMs: (d1 << 8) | d2 };
    case RAZER_ACTION_TYPE.keyboard:
      if (length === 0x01 && d0 === 0x00 && d1 > 0) {
        return { kind: "keyboard", mods: 0, usage: d1 };
      }
      return { kind: "keyboard", mods: d0, usage: d1 };
    case RAZER_ACTION_TYPE.keyboardTurbo:
      return { kind: "keyboardTurbo", mods: d0, usage: d1, intervalMs: (d2 << 8) | d3 };
    case RAZER_ACTION_TYPE.systemPower:
      return { kind: "systemPower", action: d0 };
    case RAZER_ACTION_TYPE.consumer:
      return { kind: "consumer", usage: (d0 << 8) | d1 };
    case RAZER_ACTION_TYPE.dpi:
      if (d0 === RAZER_DPI_SUB_OP.up) return { kind: "dpiStep", op: "up" };
      if (d0 === RAZER_DPI_SUB_OP.down) return { kind: "dpiStep", op: "down" };
      if (d0 === RAZER_DPI_SUB_OP.cycleUp) return { kind: "dpiStep", op: "cycleUp" };
      if (d0 === RAZER_DPI_SUB_OP.cycleDown) return { kind: "dpiStep", op: "cycleDown" };
      if (d0 === RAZER_DPI_SUB_OP.stageOrClutch) {
        if (length >= 5) return { kind: "dpiClutch", x: (d1 << 8) | d2, y: (d3 << 8) | d4 };
        return { kind: "dpiStage", stage: d1 };
      }
      return { kind: "unknown", raw: action };
    case RAZER_ACTION_TYPE.profile:
      if (d0 === RAZER_PROFILE_SUB_OP.next) return { kind: "profileStep", op: "next" };
      if (d0 === RAZER_PROFILE_SUB_OP.previous) return { kind: "profileStep", op: "previous" };
      if (d0 === RAZER_PROFILE_SUB_OP.cycleNext) return { kind: "profileStep", op: "cycleNext" };
      if (d0 === RAZER_PROFILE_SUB_OP.cyclePrevious) return { kind: "profileStep", op: "cyclePrevious" };
      if (d0 === RAZER_PROFILE_SUB_OP.specific) return { kind: "profileSelect", profile: d1 };
      return { kind: "unknown", raw: action };
    case RAZER_ACTION_TYPE.hypershift:
      return { kind: "hypershift" };
    case RAZER_ACTION_TYPE.scrollModeSwitch:
      return { kind: "scrollModeSwitch" };
    case RAZER_ACTION_TYPE.macroFixed:
      return { kind: "macroFixed", macroId: (d0 << 8) | d1, repeats: d2 };
    case RAZER_ACTION_TYPE.macroHold:
      return { kind: "macroHold", macroId: (d0 << 8) | d1 };
    case RAZER_ACTION_TYPE.macroToggle:
      return { kind: "macroToggle", macroId: (d0 << 8) | d1 };
    case RAZER_ACTION_TYPE.macroSequence:
      return { kind: "macroSequence", macroId: (d0 << 8) | d1 };
    default:
      return { kind: "unknown", raw: action };
  }
}

/** Formats any 8-bit modifier + HID usage key chord, supporting right-side modifiers too. */
function formatExtendedKeyChord(mods: number, usage: number): string {
  const rightParts: string[] = [];
  if (mods & RAZER_EXTENDED_KEY_MODIFIERS.rightCtrl) rightParts.push("RCtrl");
  if (mods & RAZER_EXTENDED_KEY_MODIFIERS.rightShift) rightParts.push("RShift");
  if (mods & RAZER_EXTENDED_KEY_MODIFIERS.rightAlt) rightParts.push("RAlt");
  if (mods & RAZER_EXTENDED_KEY_MODIFIERS.rightMeta) rightParts.push("RMeta");
  const base = razerKeyLabel({ mods: mods & 0x0f, usage });
  return rightParts.length > 0 ? `${rightParts.join("+")}+${base}` : base;
}

/** Formats any decoded `RazerButtonAction` into a human-readable label. */
export function razerFormatAction(action: RazerButtonAction): string {
  switch (action.kind) {
    case "disabled":
      return "Disabled";
    case "mouse":
      return RAZER_MOUSE_ACTION_LABELS[action.button]
        ?? `Mouse 0x${action.button.toString(16).padStart(2, "0")}`;
    case "mouseDoubleClick": {
      const name = RAZER_MOUSE_ACTION_LABELS[action.button] ?? `0x${action.button.toString(16)}`;
      return `Double ${name}`;
    }
    case "mouseTurbo": {
      if (action.button === RAZER_MOUSE_ACTION_BUTTON.tiltLeft && action.intervalMs === 20) return "Tilt Left";
      if (action.button === RAZER_MOUSE_ACTION_BUTTON.tiltRight && action.intervalMs === 20) return "Tilt Right";
      const name = RAZER_MOUSE_ACTION_LABELS[action.button] ?? `0x${action.button.toString(16)}`;
      return `${name} Turbo (${action.intervalMs} ms)`;
    }
    case "keyboard":
      return formatExtendedKeyChord(action.mods, action.usage);
    case "keyboardTurbo":
      return `${formatExtendedKeyChord(action.mods, action.usage)} Turbo (${action.intervalMs} ms)`;
    case "systemPower":
      if (action.action === RAZER_SYSTEM_POWER_ACTION.powerDown) return "Power Down";
      if (action.action === RAZER_SYSTEM_POWER_ACTION.sleep) return "Sleep";
      if (action.action === RAZER_SYSTEM_POWER_ACTION.wakeUp) return "Wake Up";
      return `System Power 0x${action.action.toString(16).padStart(2, "0")}`;
    case "consumer":
      return RAZER_CONSUMER_LABELS[action.usage]
        ?? `Media 0x${action.usage.toString(16).padStart(4, "0").toUpperCase()}`;
    case "dpiStep":
      switch (action.op) {
        case "up": return "DPI Up";
        case "down": return "DPI Down";
        case "cycleUp": return "DPI Up Wrap";
        case "cycleDown": return "DPI Down Wrap";
      }
      break;
    case "dpiStage":
      return `DPI Stage ${action.stage}`;
    case "dpiClutch":
      return action.x === action.y ? `DPI Clutch (${action.x})` : `DPI Clutch (${action.x}×${action.y})`;
    case "profileStep":
      switch (action.op) {
        case "next": return "Next Profile";
        case "previous": return "Previous Profile";
        case "cycleNext": return "Cycle Profile Up";
        case "cyclePrevious": return "Cycle Profile Down";
      }
      break;
    case "profileSelect":
      return `Profile ${action.profile}`;
    case "hypershift":
      return "Hypershift";
    case "scrollModeSwitch":
      return "Scroll Mode Switch";
    case "macroFixed":
      return `Macro #${action.macroId} (×${action.repeats})`;
    case "macroHold":
      return `Macro #${action.macroId} (hold)`;
    case "macroToggle":
      return `Macro #${action.macroId} (toggle)`;
    case "macroSequence":
      return `Macro #${action.macroId} (sequence)`;
    case "unknown": {
      const hex = action.raw.map((b) => b.toString(16).padStart(2, "0")).join(" ");
      return `Unrecognised action (${hex})`;
    }
  }
}

/** Builds a class `0x02`/`0x8c` single-button read command for any physical button ID, profile, and layer. */
export function razerBuildButtonReadCommand(
  buttonId: number,
  options: { profile?: number; layer?: number } = {},
): RazerCommand {
  const profile = options.profile ?? RAZER_STORAGE;
  const layer = options.layer ?? RAZER_STANDARD_LAYER;
  if (layer !== RAZER_STANDARD_LAYER && layer !== RAZER_HYPERSHIFT_LAYER) {
    throw new RazerProtocolError(`Invalid Razer layer ${layer}; expected 0 (Standard) or 1 (Hypershift).`);
  }
  return {
    commandClass: 0x02,
    commandId: 0x8c,
    dataSize: 0x0a,
    args: [profile & 0xff, buttonId & 0xff, layer & 0xff],
  };
}

/**
 * Builds a class `0x02`/`0x0c` single-button write command for any physical
 * button ID, profile, layer, and structured `RazerButtonAction`.
 *
 * Refuses reassigning Left Click (`0x01`) on the Standard layer unless the
 * action restores Left Click, matching Synapse's safety guard.
 */
export function razerBuildButtonWriteCommand(
  buttonId: number,
  action: RazerButtonAction,
  options: { profile?: number; layer?: number; transactionId?: number } = {},
): RazerCommand {
  const profile = options.profile ?? RAZER_STORAGE;
  const layer = options.layer ?? RAZER_STANDARD_LAYER;
  if (layer !== RAZER_STANDARD_LAYER && layer !== RAZER_HYPERSHIFT_LAYER) {
    throw new RazerProtocolError(`Invalid Razer layer ${layer}; expected 0 (Standard) or 1 (Hypershift).`);
  }
  const isLeftDefault = action.kind === "mouse" && action.button === RAZER_MOUSE_ACTION_BUTTON.leftClick;
  if (buttonId === RAZER_PHYSICAL_BUTTON_ID.leftClick && layer === RAZER_STANDARD_LAYER && !isLeftDefault) {
    throw new RazerProtocolError("Left Click is fixed on the Standard layer and cannot be reassigned or disabled.");
  }
  const encoded = razerEncodeAction(action);
  return {
    commandClass: 0x02,
    commandId: 0x0c,
    dataSize: 0x0a,
    transactionId: options.transactionId ?? RAZER_BUTTON_TRANSACTION_ID,
    args: [profile & 0xff, buttonId & 0xff, layer & 0xff, ...encoded],
  };
}

// ---------------------------------------------------------------------------
// Class 0x02 — HyperScroll Wheel Control (OpenRazer `razerchromacommon.c`)
// ---------------------------------------------------------------------------

export const RAZER_SCROLL_MODE = {
  tactile: 0x00,
  freespin: 0x01,
  precisionTactile: 0x02,
} as const;

export type RazerScrollMode = "Tactile" | "Free-spin" | "Precision tactile";

export function razerReadScrollModeCommand(): RazerCommand {
  return { commandClass: 0x02, commandId: 0x94, dataSize: 0x02, args: [RAZER_STORAGE] };
}

export function razerSetScrollModeCommand(mode: RazerScrollMode): RazerCommand {
  const value = mode === "Tactile"
    ? RAZER_SCROLL_MODE.tactile
    : mode === "Free-spin"
      ? RAZER_SCROLL_MODE.freespin
      : RAZER_SCROLL_MODE.precisionTactile;
  return { commandClass: 0x02, commandId: 0x14, dataSize: 0x02, args: [RAZER_STORAGE, value] };
}

/**
 * Gen-2 HyperScroll wheel mode read (`0x02`/`0xb0`, Basilisk V4 Pro).
 * Supports Tactile (0 = 24 notches), Free-spin (1), and Precision tactile (2 = 48 notches).
 */
export function razerReadScrollModeV2Command(): RazerCommand {
  return { commandClass: 0x02, commandId: 0xb0, dataSize: 0x02 };
}

/** Gen-2 HyperScroll wheel mode write (`0x02`/`0x30`, Basilisk V4 Pro). */
export function razerSetScrollModeV2Command(mode: RazerScrollMode): RazerCommand {
  const value = mode === "Tactile"
    ? RAZER_SCROLL_MODE.tactile
    : mode === "Free-spin"
      ? RAZER_SCROLL_MODE.freespin
      : RAZER_SCROLL_MODE.precisionTactile;
  return { commandClass: 0x02, commandId: 0x30, dataSize: 0x02, args: [0x00, value] };
}

export function decodeRazerScrollMode(args: Uint8Array | readonly number[]): RazerScrollMode | null {
  switch (args[1]) {
    case RAZER_SCROLL_MODE.tactile: return "Tactile";
    case RAZER_SCROLL_MODE.freespin: return "Free-spin";
    case RAZER_SCROLL_MODE.precisionTactile: return "Precision tactile";
    default: return null;
  }
}

export function razerReadScrollAccelerationCommand(storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x02, commandId: 0x96, dataSize: 0x02, args: [storage] };
}

export function razerSetScrollAccelerationCommand(enabled: boolean, storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x02, commandId: 0x16, dataSize: 0x02, args: [storage, enabled ? 0x01 : 0x00] };
}

export function decodeRazerScrollAcceleration(args: Uint8Array | readonly number[]): boolean | null {
  if (args[1] === undefined) return null;
  return args[1] !== 0;
}

export function razerReadScrollSmartReelCommand(storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x02, commandId: 0x97, dataSize: 0x02, args: [storage] };
}

export function razerSetScrollSmartReelCommand(enabled: boolean, storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x02, commandId: 0x17, dataSize: 0x02, args: [storage, enabled ? 0x01 : 0x00] };
}

export function decodeRazerScrollSmartReel(args: Uint8Array | readonly number[]): boolean | null {
  if (args[1] === undefined) return null;
  return args[1] !== 0;
}

/** HyperScroll Gen-2 sensitivity/acceleration level bounds (1..5 -> wire 0..4). */
export const RAZER_SCROLL_LEVEL_MIN = 1;
export const RAZER_SCROLL_LEVEL_MAX = 5;

function encodeRazerScrollLevel(level: number, label: string): number {
  if (!Number.isInteger(level) || level < RAZER_SCROLL_LEVEL_MIN || level > RAZER_SCROLL_LEVEL_MAX) {
    throw new RazerProtocolError(`${label} must be a whole level from ${RAZER_SCROLL_LEVEL_MIN} to ${RAZER_SCROLL_LEVEL_MAX}.`);
  }
  return level - 1;
}

export function decodeRazerScrollLevel(args: Uint8Array | readonly number[]): number | null {
  const raw = args[1];
  if (raw === undefined || raw < 0 || raw > RAZER_SCROLL_LEVEL_MAX - RAZER_SCROLL_LEVEL_MIN) return null;
  return raw + 1;
}

/** Reads HyperScroll Gen-2 scroll acceleration level (`0x02/0xa2`, 1..5 -> wire 0..4). */
export function razerReadScrollAccelerationLevelCommand(storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x02, commandId: 0xa2, dataSize: 0x02, args: [storage] };
}

/** Sets HyperScroll Gen-2 scroll acceleration level (`0x02/0x22`, 1..5 -> wire 0..4). */
export function razerSetScrollAccelerationLevelCommand(level: number, storage: number = RAZER_STORAGE): RazerCommand {
  return {
    commandClass: 0x02,
    commandId: 0x22,
    dataSize: 0x02,
    args: [storage, encodeRazerScrollLevel(level, "Scroll acceleration level")],
  };
}

/**
 * Reads HyperScroll Gen-2 Smart-Reel sensitivity/threshold level (`0x02/0xa3`,
 * 1..5 -> wire 0..4, where 1 requires a harder flick and 5 triggers easiest).
 */
export function razerReadScrollSmartReelLevelCommand(storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x02, commandId: 0xa3, dataSize: 0x02, args: [storage] };
}

/** Sets HyperScroll Gen-2 Smart-Reel sensitivity/threshold level (`0x02/0x23`, 1..5 -> wire 0..4). */
export function razerSetScrollSmartReelLevelCommand(level: number, storage: number = RAZER_STORAGE): RazerCommand {
  return {
    commandClass: 0x02,
    commandId: 0x23,
    dataSize: 0x02,
    args: [storage, encodeRazerScrollLevel(level, "Smart-Reel sensitivity")],
  };
}

// ---------------------------------------------------------------------------
// Class 0x05 — Onboard Profile Management (`razerqdhid/docs/cmd_profile-en.md`)
// ---------------------------------------------------------------------------

export const RAZER_PROFILE_READ = {
  /** Total onboard profile slots (typically 5: white/red/green/blue/cyan). */
  totalCount: { commandClass: 0x05, commandId: 0x8a, dataSize: 0x01 } as RazerCommand,
  /** Number of currently enabled profiles. */
  availableCount: { commandClass: 0x05, commandId: 0x80, dataSize: 0x01 } as RazerCommand,
  /** List of enabled profile numbers: `[totalCount, ...enabledIds]`. */
  list: { commandClass: 0x05, commandId: 0x81, dataSize: 0x06 } as RazerCommand,
  /** Active onboard profile id (`1..5`), used as variable storage on Basilisk V4 Pro. */
  activeProfile: { commandClass: 0x05, commandId: 0x84, dataSize: 0x01 } as RazerCommand,
} as const;

export function decodeRazerActiveProfile(args: Uint8Array | readonly number[]): number | null {
  const profile = args[0];
  if (profile === undefined || profile < 1 || profile > 5) return null;
  return profile;
}

export function decodeRazerProfileList(
  args: Uint8Array | readonly number[],
  availableCount?: number,
): { totalSlots: number; enabledProfiles: number[] } | null {
  const totalSlots = args[0];
  if (!totalSlots || totalSlots > 16) return null;
  const maxEntries = availableCount !== undefined ? Math.min(availableCount, totalSlots) : totalSlots;
  const enabledProfiles: number[] = [];
  for (let i = 0; i < maxEntries; i += 1) {
    const id = args[1 + i];
    if (id === undefined || id === 0) break;
    enabledProfiles.push(id);
  }
  return { totalSlots, enabledProfiles };
}

// ---------------------------------------------------------------------------
// Class 0x06 — Onboard Macro Stream Codec (`razerqdhid/docs/cmd_macro-en.md`)
// ---------------------------------------------------------------------------

export const RAZER_MACRO_OP = {
  keyDown: 0x01,
  keyUp: 0x03,
  systemPower: 0x04,
  consumer: 0x05,
  mouseButtons: 0x08,
  mouseWheel: 0x0a,
  delayShort: 0x11,
  delayLong: 0x12,
} as const;

export type RazerMacroOperation =
  | { kind: "keyDown"; usage: number }
  | { kind: "keyUp"; usage: number }
  | { kind: "mouseButtons"; mask: number }
  | { kind: "mouseWheel"; delta: number }
  | { kind: "consumer"; usage: number }
  | { kind: "systemPower"; value: number }
  | { kind: "delay"; ms: number };

export const RAZER_MACRO_COMMANDS = {
  getCount: (): RazerCommand => ({ commandClass: 0x06, commandId: 0x80, dataSize: 0x02 }),
  getList: (startIndex = 0): RazerCommand => ({
    commandClass: 0x06,
    commandId: 0x8b,
    dataSize: 0x42,
    args: [(startIndex >> 8) & 0xff, startIndex & 0xff],
  }),
  deleteMacro: (macroId: number): RazerCommand => ({
    commandClass: 0x06,
    commandId: 0x03,
    dataSize: 0x02,
    args: [(macroId >> 8) & 0xff, macroId & 0xff],
  }),
  getSize: (macroId: number): RazerCommand => ({
    commandClass: 0x06,
    commandId: 0x88,
    dataSize: 0x06,
    args: [(macroId >> 8) & 0xff, macroId & 0xff],
  }),
  setSize: (macroId: number, sizeBytes: number): RazerCommand => ({
    commandClass: 0x06,
    commandId: 0x08,
    dataSize: 0x06,
    args: [
      (macroId >> 8) & 0xff,
      macroId & 0xff,
      (sizeBytes >>> 24) & 0xff,
      (sizeBytes >>> 16) & 0xff,
      (sizeBytes >>> 8) & 0xff,
      sizeBytes & 0xff,
    ],
  }),
  readChunk: (macroId: number, offset: number, length: number): RazerCommand => ({
    commandClass: 0x06,
    commandId: 0x89,
    dataSize: 7 + Math.min(64, length),
    args: [
      (macroId >> 8) & 0xff,
      macroId & 0xff,
      (offset >>> 24) & 0xff,
      (offset >>> 16) & 0xff,
      (offset >>> 8) & 0xff,
      offset & 0xff,
      Math.min(64, length) & 0xff,
    ],
  }),
  writeChunk: (macroId: number, offset: number, chunk: Uint8Array | readonly number[]): RazerCommand => {
    if (chunk.length > 64) throw new RazerProtocolError("Macro write chunks are at most 64 bytes.");
    return {
      commandClass: 0x06,
      commandId: 0x09,
      dataSize: 7 + chunk.length,
      args: [
        (macroId >> 8) & 0xff,
        macroId & 0xff,
        (offset >>> 24) & 0xff,
        (offset >>> 16) & 0xff,
        (offset >>> 8) & 0xff,
        offset & 0xff,
        chunk.length & 0xff,
        ...chunk,
      ],
    };
  },
} as const;

/** Encodes a sequence of `RazerMacroOperation`s into the Razer flash byte stream. */
export function razerEncodeMacroOperations(operations: readonly RazerMacroOperation[]): Uint8Array {
  const bytes: number[] = [];
  for (const op of operations) {
    switch (op.kind) {
      case "keyDown":
        bytes.push(RAZER_MACRO_OP.keyDown, op.usage & 0xff);
        break;
      case "keyUp":
        bytes.push(RAZER_MACRO_OP.keyUp, op.usage & 0xff);
        break;
      case "mouseButtons":
        bytes.push(RAZER_MACRO_OP.mouseButtons, op.mask & 0xff);
        break;
      case "mouseWheel": {
        if (!Number.isInteger(op.delta) || op.delta < -128 || op.delta > 127) {
          throw new RazerProtocolError(`Mouse wheel delta ${op.delta} must be -128..127.`);
        }
        bytes.push(RAZER_MACRO_OP.mouseWheel, op.delta & 0xff);
        break;
      }
      case "consumer":
        bytes.push(RAZER_MACRO_OP.consumer, (op.usage >> 8) & 0xff, op.usage & 0xff);
        break;
      case "systemPower":
        bytes.push(RAZER_MACRO_OP.systemPower, op.value & 0xff);
        break;
      case "delay":
        if (!Number.isInteger(op.ms) || op.ms < 0 || op.ms > 0xffff) {
          throw new RazerProtocolError(`Macro delay ${op.ms} ms must be 0..65535.`);
        }
        if (op.ms <= 0xff) {
          bytes.push(RAZER_MACRO_OP.delayShort, op.ms & 0xff);
        } else {
          bytes.push(RAZER_MACRO_OP.delayLong, (op.ms >> 8) & 0xff, op.ms & 0xff);
        }
        break;
    }
  }
  return Uint8Array.from(bytes);
}

/** Decodes a Razer flash macro byte stream back into structured `RazerMacroOperation`s. */
export function razerDecodeMacroOperations(bytes: Uint8Array | readonly number[]): RazerMacroOperation[] | null {
  const ops: RazerMacroOperation[] = [];
  let i = 0;
  while (i < bytes.length) {
    const code = bytes[i]!;
    switch (code) {
      case RAZER_MACRO_OP.keyDown:
        if (i + 1 >= bytes.length) return null;
        ops.push({ kind: "keyDown", usage: bytes[i + 1]! });
        i += 2;
        break;
      case RAZER_MACRO_OP.keyUp:
        if (i + 1 >= bytes.length) return null;
        ops.push({ kind: "keyUp", usage: bytes[i + 1]! });
        i += 2;
        break;
      case RAZER_MACRO_OP.systemPower:
        if (i + 1 >= bytes.length) return null;
        ops.push({ kind: "systemPower", value: bytes[i + 1]! });
        i += 2;
        break;
      case RAZER_MACRO_OP.consumer:
      case 0x06:
        if (i + 2 >= bytes.length) return null;
        ops.push({ kind: "consumer", usage: (bytes[i + 1]! << 8) | bytes[i + 2]! });
        i += 3;
        break;
      case RAZER_MACRO_OP.mouseButtons:
        if (i + 1 >= bytes.length) return null;
        ops.push({ kind: "mouseButtons", mask: bytes[i + 1]! });
        i += 2;
        break;
      case RAZER_MACRO_OP.mouseWheel: {
        if (i + 1 >= bytes.length) return null;
        const raw = bytes[i + 1]!;
        ops.push({ kind: "mouseWheel", delta: raw >= 0x80 ? raw - 0x100 : raw });
        i += 2;
        break;
      }
      case RAZER_MACRO_OP.delayShort:
        if (i + 1 >= bytes.length) return null;
        ops.push({ kind: "delay", ms: bytes[i + 1]! });
        i += 2;
        break;
      case RAZER_MACRO_OP.delayLong:
        if (i + 2 >= bytes.length) return null;
        ops.push({ kind: "delay", ms: (bytes[i + 1]! << 8) | bytes[i + 2]! });
        i += 3;
        break;
      default:
        return null;
    }
  }
  return ops;
}
