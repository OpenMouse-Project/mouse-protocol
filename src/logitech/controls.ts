/**
 * Feature 0x1B04 (REPROG CONTROLS V4) and legacy 0x1B00-0x1B03 — which buttons
 * a Logitech device has, what each one currently does, which of them may be
 * pointed at another, and how diverted button / raw-XY gesture notifications
 * are encoded on the wire.
 *
 * Cross-checked against hardware captures (MX Master 4 WPID B042 over Logi
 * Bolt) and public open-source HID++ implementations:
 * - Solaar (`pwr-Solaar/Solaar`, `special_keys.py` & `hidpp20.py`)
 * - logiops (`PixlOne/logiops`, `ReprogControls.cpp`)
 * - familiar (`Gingerbreadfork/familiar`, `reprog.rs`)
 *
 * The device decides what is legal here, not this code. Every control carries
 * a group and a mask of the groups it accepts, and the primary buttons report
 * a mask of zero — so firmware, not a rule invented here, is what refuses to
 * let left click be moved.
 */

export const LOGITECH_REPROG_CONTROLS = {
  /** getCount: [count]. */
  count: 0x00,
  /** getControlIdInfo(index): [cid(2), tid(2), flags, pos, group, gmask, additionalFlags]. */
  info: 0x10,
  /** getControlIdReporting(cid): [cid(2), flagsLow, remap(2), flagsHigh]. */
  reporting: 0x20,
  /** setControlIdReporting(cid, flagsLow, remap(2), [flagsHigh]). */
  setReporting: 0x30,
} as const;

/** Feature IDs for the HID++ 2.0 Reprog Controls family, newest first. */
export const LOGITECH_REPROG_CONTROLS_FEATURES = [
  0x1b04, // REPROG_CONTROLS_V4 (full remap + diversion + rawXY)
  0x1b03, // REPROG_CONTROLS_V3
  0x1b02, // REPROG_CONTROLS_V2_2
  0x1b01, // REPROG_CONTROLS_V2
  0x1b00, // REPROG_CONTROLS (V1)
] as const;

/** Notification function nibbles emitted by 0x1B04 while controls are diverted. */
export const LOGITECH_REPROG_EVENT = {
  /** Diverted buttons currently held (up to 4 big-endian CIDs, 0-terminated). */
  divertedButtons: 0x00,
  /** Raw XY pointer deltas while a raw-XY-diverted control is held. */
  divertedRawXy: 0x01,
} as const;

/** Control ids — the physical (or virtual) buttons a device exposes. */
export const LOGITECH_CONTROL_NAMES: Readonly<Record<number, string>> = {
  0x0001: "Volume up (legacy)",
  0x0002: "Volume down (legacy)",
  0x0003: "Mute (legacy)",
  0x0004: "Play / pause (legacy)",
  0x0005: "Next track (legacy)",
  0x0006: "Previous track (legacy)",
  0x0007: "Stop",
  0x0008: "Application switcher",
  0x000a: "Calculator",
  0x000b: "Calendar",
  0x000c: "Close",
  0x000d: "Eject",
  0x000e: "Mail",
  0x0014: "Undo",
  0x0016: "Redo",
  0x0018: "Print",
  0x001a: "Save",
  0x0024: "Maximize",
  0x0026: "Minimize",
  0x003e: "Search",
  0x0040: "Sleep",
  0x0043: "Zoom",
  0x0044: "Zoom in",
  0x0047: "Zoom out",
  0x004a: "Zoom reset",
  0x004c: "Print Screen",
  0x004f: "Context menu",
  0x0050: "Left click",
  0x0051: "Right click",
  0x0052: "Middle click",
  0x0053: "Back",
  0x0054: "Back (alt)",
  0x0055: "Back (Alt+Left)",
  0x0056: "Forward",
  0x0057: "Forward (as HID)",
  0x0058: "Forward (Alt+Right)",
  0x0059: "Button 6",
  0x005a: "Button 7",
  0x005b: "Button 8",
  0x005c: "Button 9",
  0x005d: "Button 10",
  0x005e: "Button 11",
  0x005f: "Button 12",
  0x0060: "Button 13",
  0x0061: "Button 14",
  0x0062: "Button 15",
  0x0063: "Button 16",
  0x0064: "Button 17",
  0x0065: "Button 18",
  0x0066: "Button 19",
  0x0067: "Button 20",
  0x0068: "Button 21",
  0x0069: "Button 22",
  0x006a: "Button 23",
  0x006b: "Button 24",
  0x006c: "Button 25",
  0x006d: "Button 26",
  0x006e: "Show desktop",
  0x006f: "Screen lock",
  0x008c: "Mission Control",
  0x008d: "Dashboard",
  0x008e: "Snap left",
  0x008f: "Snap right",
  0x0090: "Minimize window",
  0x0091: "Maximize window",
  0x0097: "Horizontal scroll",
  0x00a6: "OS Settings",
  0x00aa: "Zoom in (gesture)",
  0x00ab: "Zoom out (gesture)",
  0x00ac: "Back / horizontal scroll",
  0x00ae: "Show desktop (HID++)",
  0x00b7: "Fn + Left click",
  0x00b8: "Second left click",
  0x00ba: "Multiplatform app switch",
  0x00bb: "Multiplatform home",
  0x00bc: "Multiplatform menu",
  0x00bd: "Multiplatform back",
  0x00bf: "Screen capture",
  0x00c2: "Multiplatform lock",
  0x00c3: "Gesture button",
  0x00c4: "SmartShift button",
  0x00c5: "Microphone",
  0x00c7: "Brightness down",
  0x00c8: "Brightness up",
  0x00ca: "View open apps",
  0x00cb: "View all apps",
  0x00cc: "Switch app",
  0x00ce: "Multiplatform back (alt)",
  0x00cf: "Multiplatform forward",
  0x00d0: "Multiplatform gesture button",
  0x00d1: "Easy-Switch 1",
  0x00d2: "Easy-Switch 2",
  0x00d3: "Easy-Switch 3",
  0x00d4: "Multiplatform search",
  0x00d5: "Mission Control / Home",
  0x00d6: "Launchpad / Menu",
  0x00d7: "Virtual gesture button",
  0x00d8: "Cursor button (long press)",
  0x00d9: "Forward (short press)",
  0x00da: "Forward (long press)",
  0x00db: "Back (short press)",
  0x00dc: "Back (long press)",
  0x00dd: "Language switch",
  0x00e0: "Mission Control / Task View",
  0x00e1: "Dashboard / Action Center",
  0x00e2: "Backlight down",
  0x00e3: "Backlight up",
  0x00e4: "Previous track",
  0x00e5: "Play / pause",
  0x00e6: "Next track",
  0x00e7: "Mute",
  0x00e8: "Volume down",
  0x00e9: "Volume up",
  0x00ea: "Context menu / Right click",
  0x00eb: "Right arrow",
  0x00ec: "Left arrow",
  0x00ed: "DPI change",
  0x00ee: "Open new tab",
  0x00fd: "DPI switch",
  0x00fe: "Home / Show desktop",
  0x00ff: "App switch / Dashboard",
  0x0100: "App switch (alt)",
  0x0102: "Left and right click",
  0x0103: "Dictation",
  0x0108: "Emoji",
  0x0109: "App switch / Launchpad",
  0x010a: "Screen capture (alt)",
  0x011c: "Mute microphone",
  0x011d: "Do Not Disturb",
  0x011f: "Refresh",
  0x0120: "Close tab",
  0x0121: "Language switch (alt)",
  /** The MX Master 4's Actions Ring, the panel paired with 0x19B0 haptics. */
  0x01a0: "Actions Ring",
  0x01a9: "Cut",
  0x01aa: "Copy",
  0x01ab: "Paste",
  0x01ac: "Video on / off",
  0x01b4: "AI Prompt Builder",
};

/** Native task each control performs when it is neither remapped nor diverted. */
export const LOGITECH_TASK_NAMES: Readonly<Record<number, string>> = {
  0x0001: "Volume up",
  0x0002: "Volume down",
  0x0003: "Mute",
  0x0004: "Play / pause",
  0x0005: "Next track",
  0x0006: "Previous track",
  0x0007: "Stop",
  0x0008: "Application switcher",
  0x000a: "Calculator",
  0x000b: "Calendar",
  0x000c: "Close application",
  0x000e: "Email",
  0x0013: "Undo",
  0x0014: "Redo",
  0x0015: "Print",
  0x0016: "Save",
  0x0029: "Search",
  0x002b: "Browser refresh",
  0x002f: "Sleep",
  0x0032: "Zoom",
  0x0034: "Zoom in",
  0x0036: "Zoom out",
  0x0037: "Zoom reset",
  0x0038: "Left click",
  0x0039: "Right click",
  0x003a: "Middle click",
  0x003b: "Browser back",
  0x003c: "Back",
  0x003d: "Browser forward",
  0x003e: "Forward",
  0x003f: "Scroll left",
  0x0040: "Scroll right",
  0x0041: "Quick switch",
  0x0042: "Battery status",
  0x0043: "Show desktop",
  0x0044: "Lock screen",
  0x0048: "Generic mouse button",
  0x0049: "Keystroke assignment",
  0x004e: "Copy",
  0x0051: "Cut",
  0x0052: "Do nothing",
  0x0053: "Page down",
  0x0054: "Page up",
  0x0055: "Paste",
  0x005f: "Generic button",
  0x0062: "Do nothing",
  0x0063: "Snap left",
  0x0064: "Snap right",
  0x0094: "Minimize window",
  0x0095: "Maximize window",
  0x0096: "Multiplatform app switch",
  0x0097: "Multiplatform home",
  0x0098: "Multiplatform menu",
  0x0099: "Multiplatform back",
  0x009a: "Switch language",
  0x009b: "Screen capture",
  0x009c: "Gesture button",
  0x009d: "SmartShift",
  0x009e: "App Expose",
  0x009f: "Smart Zoom",
  0x00a1: "Microphone on / off",
  0x00a3: "Brightness down",
  0x00a4: "Brightness up",
  0x00a6: "View open apps",
  0x00a7: "View all open apps",
  0x00a8: "App switch",
  0x00a9: "Gesture button navigation",
  0x00ab: "Multiplatform back",
  0x00ac: "Multiplatform forward",
  0x00ad: "Multiplatform gesture button",
  0x00ae: "Easy-Switch 1",
  0x00af: "Easy-Switch 2",
  0x00b0: "Easy-Switch 3",
  0x00b1: "Multiplatform search",
  0x00b2: "Mission Control / Home",
  0x00b3: "Launchpad / Menu",
  0x00b4: "Virtual gesture button",
  0x00bf: "Mission Control / Task View",
  0x00c0: "Dashboard / Action Center",
  0x00c1: "Backlight down",
  0x00c2: "Backlight up",
  0x00c3: "Context menu",
  0x00c4: "DPI change",
  0x00c5: "New tab",
  0x00d2: "DPI switch",
  0x00d3: "Show desktop",
  0x00d4: "App switch / Dashboard",
  0x00d7: "Left and right click",
  0x00d8: "Voice dictation",
  0x00dd: "Open emoji panel",
  0x00de: "App switch / Launchpad",
  0x00df: "Snipping tool",
  0x00f1: "Mute microphone",
  0x00f2: "Do Not Disturb",
  0x00f4: "Refresh",
  0x00f5: "Close tab",
  0x00f6: "Language switch",
  0x0109: "App switch / Launchpad",
};

/**
 * Bits of the flags byte (byte 4) from getControlIdInfo. Confirmed against an
 * MX Master 4: left click reports 0x01 (a plain mouse button, not
 * reprogrammable), the gesture button 0x31, and the virtual gesture button
 * 0xA0 — virtual and divertable, but not a physical key.
 */
export const LOGITECH_KEY_FLAG = {
  mouseButton: 0x01,
  fkey: 0x02,
  hotkey: 0x04,
  fnToggle: 0x08,
  reprogrammable: 0x10,
  divertable: 0x20,
  persistentlyDivertable: 0x40,
  virtual: 0x80,
} as const;

/**
 * Bits of byte 8 (additionalFlags) from getControlIdInfo.
 * Confirmed against Solaar (`hidpp20.py`), logiops (`ReprogControls.h`),
 * familiar (`reprog.rs`), and the MX Master 4 capture (0x04 analytics on L/R,
 * 0x05 rawXY + analytics on middle/side/gesture/Actions Ring, 0x03 rawXY +
 * forceRawXY on the virtual gesture control).
 */
export const LOGITECH_ADDITIONAL_KEY_FLAG = {
  rawXy: 0x01,
  forceRawXy: 0x02,
  analyticsKeyEvents: 0x04,
  rawWheel: 0x08,
} as const;

/**
 * Bits of the mapping flags from getControlIdReporting, which is one 16-bit
 * field split across two non-adjacent payload bytes — low at [2], high at [5],
 * with the remap target wedged between them.
 */
export const LOGITECH_MAPPING_FLAG = {
  diverted: 0x0001,
  persistentlyDiverted: 0x0004,
  rawXy: 0x0010,
  forceRawXy: 0x0040,
  analyticsKeyEvents: 0x0100,
  rawWheel: 0x0400,
} as const;

export interface LogitechControlInfo {
  controlId: number;
  taskId: number;
  /** The getControlIdInfo capability flags (byte 4) — LOGITECH_KEY_FLAG bits. */
  flags: number;
  /** Optional extended capability flags (byte 8) — LOGITECH_ADDITIONAL_KEY_FLAG bits. */
  additionalFlags?: number;
  /** Physical position (meaningful on keyboards; 0 on mice). */
  position?: number;
  /** Group this control belongs to when it is used as a remap target. */
  group: number;
  /** Bitmask of the groups this control may be remapped into. */
  groupMask: number;
}

export interface LogitechControlReporting {
  controlId: number;
  /**
   * The 16-bit mapping field, reassembled from its two payload bytes.
   * Named apart from LogitechControlInfo.flags on purpose: the two are
   * different fields, and a control merges both, so a shared name would have
   * one silently overwrite the other.
   */
  mappingFlags: number;
  /**
   * Control id this button currently acts as. When firmware returns 0x0000
   * ("default / unremapped", as on MX Master 2S/3/3S and many Bolt/Unifying
   * mice), this is normalized to `controlId`.
   */
  mappedTo: number;
  /** Another application is consuming this button's events. */
  diverted: boolean;
}

export interface LogitechReprogrammableControl extends LogitechControlInfo, LogitechControlReporting {
  name: string;
  taskName: string;
  reprogrammable: boolean;
  /** A software-side control, not a physical button anyone can press. */
  virtual: boolean;
  /** Control ids this button may legally be remapped to. */
  remappableTo: number[];
}

export const logitechControlName = (controlId: number): string => {
  const known = LOGITECH_CONTROL_NAMES[controlId];
  if (known) return known;
  // G1..G32 (0x1001..0x1020), M1..M8 (0x1101..0x1108), MR (0x1200) per Solaar
  if (controlId >= 0x1001 && controlId <= 0x1020) return `G${controlId - 0x1000}`;
  if (controlId >= 0x1101 && controlId <= 0x1108) return `M${controlId - 0x1100}`;
  if (controlId === 0x1200) return "MR";
  return `Control 0x${controlId.toString(16).padStart(4, "0").toUpperCase()}`;
};

export const logitechTaskName = (taskId: number): string =>
  LOGITECH_TASK_NAMES[taskId] ?? `Task 0x${taskId.toString(16).padStart(4, "0").toUpperCase()}`;

/** Decodes the getControlIdInfo payload (function 0x10). */
export function decodeControlInfo(payload: Uint8Array | readonly number[]): LogitechControlInfo | null {
  if (payload.length < 8) return null;
  const at = (index: number): number => payload[index] ?? 0;
  return {
    controlId: (at(0) << 8) | at(1),
    taskId: (at(2) << 8) | at(3),
    flags: at(4),
    position: at(5),
    group: at(6),
    groupMask: at(7),
    additionalFlags: payload.length >= 9 ? at(8) : 0,
  };
}

/**
 * Decodes the getControlIdReporting payload (function 0x20).
 *
 * The mapping flags are one 16-bit field whose halves are not adjacent: the
 * low byte sits at [2] and the high byte at [5], with the remap target at
 * [3..4] between them. Reading the two as a contiguous pair puts the remap
 * target's high byte where the flags belong, which reports a button remapped
 * to anything in 0x01.. as diverted.
 *
 * Per Solaar (`hidpp20.py`) and familiar (`reprog.rs`), a wire remap value of
 * `0x0000` means "not remapped (default)" — normalized here to `controlId` so
 * callers always see the effective target and restoring a button back to its
 * native action confirms cleanly across every firmware generation.
 */
export function decodeControlReporting(
  payload: Uint8Array | readonly number[],
): LogitechControlReporting | null {
  if (payload.length < 6) return null;
  const at = (index: number): number => payload[index] ?? 0;
  const controlId = (at(0) << 8) | at(1);
  const rawMappedTo = (at(3) << 8) | at(4);
  const mappingFlags = at(2) | (at(5) << 8);
  const diverted = LOGITECH_MAPPING_FLAG.diverted | LOGITECH_MAPPING_FLAG.persistentlyDiverted;
  return {
    controlId,
    mappingFlags,
    mappedTo: rawMappedTo === 0 ? controlId : rawMappedTo,
    diverted: (mappingFlags & diverted) !== 0,
  };
}

/**
 * Which controls a given control may be remapped to.
 *
 * The device's group mask names the groups it accepts, and only controls
 * belonging to one of those groups are legal targets. Left and right click
 * report a mask of zero, so they come back with nothing.
 *
 * When a control has a non-zero group mask, its own `controlId` is always a
 * valid target (to restore its native action), even on firmware whose own
 * group bit is absent from its mask.
 */
export function remappableControlTargets(
  control: LogitechControlInfo,
  all: readonly LogitechControlInfo[],
): number[] {
  if (control.groupMask === 0) return [];
  const targets = all
    // Group 0 means the control belongs to no group and is not a target. The
    // mask test alone would also reject it — but only via a negative shift,
    // which is an accident to rely on rather than a rule to read.
    .filter((candidate) => candidate.group > 0
      && candidate.group <= 8
      && (control.groupMask & (1 << (candidate.group - 1))) !== 0)
    .map((candidate) => candidate.controlId);
  if (control.group > 0 && !targets.includes(control.controlId)) {
    targets.push(control.controlId);
  }
  return targets;
}

/**
 * Builds the setControlIdReporting payload for a pure remap.
 *
 * Each mapping flag occupies two bits — the value, and a companion "valid" bit
 * one position higher — and the device ignores any flag whose valid bit is
 * clear. A flags byte of zero therefore changes no flag at all, which is
 * exactly what is wanted here: turning diversion on would route the button to
 * HID++ notifications that nothing consumes, leaving it dead.
 */
export function buildControlRemapWrite(controlId: number, targetControlId: number): number[] {
  return [controlId >> 8, controlId & 0xff, 0x00, targetControlId >> 8, targetControlId & 0xff];
}

/**
 * Builds a general setControlIdReporting payload for changing mapping flags
 * (temporary diversion, rawXY, analytics, rawWheel) and/or remapping.
 *
 * Each flag in `LOGITECH_MAPPING_FLAG` uses two bits: its value bit and its
 * companion "valid" bit one position higher (`flag << 1`). Persistent diversion
 * is rejected unless `allowPersistentDiversion` is explicitly true because a
 * persistently diverted button survives power cycles and goes dead without a
 * daemon consuming its HID++ events.
 */
export function buildControlReportingWrite(
  controlId: number,
  options: {
    setFlags?: number;
    clearFlags?: number;
    targetControlId?: number;
    allowPersistentDiversion?: boolean;
  },
): number[] {
  const setFlags = options.setFlags ?? 0;
  const clearFlags = options.clearFlags ?? 0;
  if (!options.allowPersistentDiversion && (setFlags & LOGITECH_MAPPING_FLAG.persistentlyDiverted) !== 0) {
    throw new Error("Persistent diversion survives reconnects and is disabled by default.");
  }
  const allFlags = [
    LOGITECH_MAPPING_FLAG.diverted,
    LOGITECH_MAPPING_FLAG.persistentlyDiverted,
    LOGITECH_MAPPING_FLAG.rawXy,
    LOGITECH_MAPPING_FLAG.forceRawXy,
    LOGITECH_MAPPING_FLAG.analyticsKeyEvents,
    LOGITECH_MAPPING_FLAG.rawWheel,
  ];
  let encoded = 0;
  for (const flag of allFlags) {
    if ((setFlags & flag) !== 0) {
      encoded |= flag | (flag << 1);
    } else if ((clearFlags & flag) !== 0) {
      encoded |= flag << 1;
    }
  }
  const target = options.targetControlId ?? 0;
  const low = encoded & 0xff;
  const high = (encoded >> 8) & 0xff;
  const payload = [controlId >> 8, controlId & 0xff, low, target >> 8, target & 0xff];
  if (high !== 0) payload.push(high);
  return payload;
}

/**
 * Builds the payload that hands a button back to the hardware.
 *
 * A diverted button emits HID++ notifications instead of acting, which is how
 * a vendor application implements behaviours of its own. Logi Options+ uses
 * the temporary flag, which the device clears when its owner stops — but the
 * persistent flag survives, and a button left that way does nothing at all
 * until something clears it.
 *
 * Only the valid bits are set, with both value bits left clear, so this can
 * only ever turn diversion off. A remap target of zero leaves the existing
 * mapping untouched.
 */
export function buildControlDiversionClearWrite(controlId: number): number[] {
  const clearDiverted = LOGITECH_MAPPING_FLAG.diverted << 1;
  const clearPersistent = LOGITECH_MAPPING_FLAG.persistentlyDiverted << 1;
  return [controlId >> 8, controlId & 0xff, clearDiverted | clearPersistent, 0x00, 0x00];
}

/**
 * Decodes a 0x1B04 event 0 notification carrying up to four currently-held
 * diverted control IDs (big-endian u16 pairs, terminated by 0x0000).
 */
export function decodeDivertedButtonsEvent(payload: Uint8Array | readonly number[]): number[] {
  const pressed: number[] = [];
  const slots = Math.min(4, Math.floor(payload.length / 2));
  for (let i = 0; i < slots; i += 1) {
    const cid = ((payload[i * 2] ?? 0) << 8) | (payload[i * 2 + 1] ?? 0);
    if (cid === 0) break;
    pressed.push(cid);
  }
  return pressed;
}

/**
 * Decodes a 0x1B04 event 1 notification carrying signed 16-bit big-endian
 * raw XY pointer deltas while a raw-XY-diverted control is held.
 *
 * Note: per `familiar`'s MX Master 4 captures, the very first event 1 after a
 * press can carry non-delta initialization noise and callers implementing
 * gesture recognition should discard it.
 */
export function decodeDivertedRawXyEvent(
  payload: Uint8Array | readonly number[],
): { dx: number; dy: number } | null {
  if (payload.length < 4) return null;
  const rawX = ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
  const rawY = ((payload[2] ?? 0) << 8) | (payload[3] ?? 0);
  return {
    dx: rawX >= 0x8000 ? rawX - 0x10000 : rawX,
    dy: rawY >= 0x8000 ? rawY - 0x10000 : rawY,
  };
}

export function buildControlDiversionSetWrite(controlId: number): number[] {
  const diverted = LOGITECH_MAPPING_FLAG.diverted;
  return [controlId >> 8, controlId & 0xff, diverted | (diverted << 1), 0x00, 0x00];
}
