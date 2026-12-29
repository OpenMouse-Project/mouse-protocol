import {
  A4TECH_R90_PLUS_WRITE_CHUNK_WORDS,
  a4techBlockChecksums,
} from "./index.ts";

/** Validity marker written to `w[0]` (`0x2000`) as the final commit step. */
export const A4TECH_OSCAR_MAGIC = 0xa4a4;

/** Default upper bound of the R90 Plus Oscar flash region (`0x2700 - 0x2000`). */
export const A4TECH_R90_PLUS_DEFAULT_MAX_WORDS = 0x0700;

/** Verified Oscar 16-bit bytecode opcodes (`BloodyWorkShop8.exe`, `Oc_assembler::AssembleLine`). */
export const A4TECH_OSCAR_OP = {
  LEFT_UP: 0x2401,
  LEFT_DOWN: 0x2501,
  RIGHT_UP: 0x2402,
  RIGHT_DOWN: 0x2502,
  MID_UP: 0x2404,
  MID_DOWN: 0x2504,
  BACK_UP: 0x2408,
  BACK_DOWN: 0x2508,
  FWD_UP: 0x2410,
  FWD_DOWN: 0x2510,
  WHEEL_UP: 0x262b,
  WHEEL_DOWN: 0x262c,
  DPI_DOWN: 0x2624,
  DPI_MINUS: 0x2625,
  DPI_LOOP: 0x2626,
  DPI_PLUS: 0x2627,
  SNIPER_IN: 0x2628,
  SNIPER_OUT: 0x2629,
  PROFILE_UP: 0x2622,
  PROFILE_DOWN: 0x2623,
  PROFILE_CYCLE: 0x262a,
  SHOOT_BASE: 0x2610,
  TOGGLE_JUMP: 0x2621,
  STOP: 0x262d,
  NULL: 0x262e,
  MACRO_END: 0x262f,
  keyUp: (hid: number): number => 0x2000 | (hid & 0xff),
  keyDown: (hid: number): number => 0x2100 | (hid & 0xff),
  modUp: (mask: number): number => 0x2200 | (mask & 0xff),
  modDown: (mask: number): number => 0x2300 | (mask & 0xff),
  consumerUp: (usage: number): number => 0x3000 | (usage & 0x03ff),
  consumerDown: (usage: number): number => 0x3400 | (usage & 0x03ff),
  systemUp: (usage: number): number => 0x3800 | (usage & 0xff),
  systemDown: (usage: number): number => 0x3900 | (usage & 0xff),
  rgoto13: (rel: number): number => rel & 0x1fff,
  macroPtr: (wordOffsetFromStart: number): number => 0xc000 | (wordOffsetFromStart & 0x3fff),
} as const;

export interface A4TechOscarSlot {
  press: number[];
  release: number[];
}

export interface A4TechOscarProfile {
  /** 24 button slots (`0..23`), each holding press/release opcode sequences. */
  buttons: A4TechOscarSlot[];
  wheelDown: number[];
  wheelUp: number[];
  backlight: [number, number];
  /** Optional 324-word keyboard table slots preserved across decode/encode. */
  kbTable?: number[][];
}

export interface A4TechOscarImage {
  profileCount: number;
  activeProfile: number;
  options: number;
  debounceMs: number;
  shootTable22: number[];
  shootMacros?: (number[] | null)[];
  profiles: A4TechOscarProfile[];
  /** Optional raw SLED section trailing `rootKb + profileCount` (internal pointers relocated on resize). */
  sledTail?: number[];
  /** Offset of `w[13]` relative to the start of `sledTail`, when `w[13] !== 0`. */
  sledPointerOffset?: number;
  /** Original word offset where `sledTail` started (`rootKb + profileCount`) for relocating internal SLED pointers. */
  sledOrigin?: number;
}

export type A4TechOscarMacroKind = "modifier" | "key" | "mouse";

export interface A4TechOscarMacroEvent {
  kind: A4TechOscarMacroKind;
  code: number;
  press: boolean;
  delayMs: number;
}

export interface A4TechOscarMacro {
  name: string;
  repeat: number | "hold" | "toggle";
  events: readonly A4TechOscarMacroEvent[];
}

export interface A4TechR90PlusButtonDef {
  readonly label: string;
  readonly index: number;
  readonly defaultAction: string;
}

/** Physical buttons on Bloody R90 Plus (`keyMask = 0x071F`). */
export const A4TECH_R90_PLUS_BUTTONS: readonly A4TechR90PlusButtonDef[] = [
  { label: "Left", index: 0, defaultAction: "Left Click" },
  { label: "Right", index: 1, defaultAction: "Right Click" },
  { label: "Middle", index: 2, defaultAction: "Middle Click" },
  { label: "Back", index: 3, defaultAction: "Backward" },
  { label: "Forward", index: 4, defaultAction: "Forward" },
  { label: "Button 1", index: 8, defaultAction: "DPI +" },
  { label: "Button N", index: 9, defaultAction: "DPI -" },
  { label: "Button 3", index: 10, defaultAction: "Cycle Profiles" },
] as const;

const DOUBLE_CLICK_SEQ: readonly number[] = [
  A4TECH_OSCAR_OP.LEFT_DOWN,
  0x2840,
  A4TECH_OSCAR_OP.LEFT_UP,
  0x2840,
  A4TECH_OSCAR_OP.LEFT_DOWN,
  0x2840,
  A4TECH_OSCAR_OP.LEFT_UP,
  A4TECH_OSCAR_OP.MACRO_END,
];

const TRIPLE_CLICK_SEQ: readonly number[] = [
  A4TECH_OSCAR_OP.LEFT_DOWN,
  0x2840,
  A4TECH_OSCAR_OP.LEFT_UP,
  0x2840,
  A4TECH_OSCAR_OP.LEFT_DOWN,
  0x2840,
  A4TECH_OSCAR_OP.LEFT_UP,
  0x2840,
  A4TECH_OSCAR_OP.LEFT_DOWN,
  0x2840,
  A4TECH_OSCAR_OP.LEFT_UP,
  A4TECH_OSCAR_OP.MACRO_END,
];

const KEY_HID_BY_LABEL: ReadonlyArray<readonly [string, number]> = [
  ...Array.from({ length: 26 }, (_, i) => [String.fromCharCode(65 + i), 0x04 + i] as const),
  ["1", 0x1e], ["2", 0x1f], ["3", 0x20], ["4", 0x21], ["5", 0x22],
  ["6", 0x23], ["7", 0x24], ["8", 0x25], ["9", 0x26], ["0", 0x27],
  ["Enter", 0x28], ["Escape", 0x29], ["Backspace", 0x2a], ["Tab", 0x2b], ["Space", 0x2c],
  ...Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 0x3a + i] as const),
];

const MOD_MASK_BY_LABEL: ReadonlyArray<readonly [string, number]> = [
  ["Left Ctrl", 0x01],
  ["Left Shift", 0x02],
  ["Left Alt", 0x04],
  ["Left Win", 0x08],
  ["Right Ctrl", 0x10],
  ["Right Shift", 0x20],
  ["Right Alt", 0x40],
  ["Right Win", 0x80],
];

const CONSUMER_USAGE_BY_LABEL: ReadonlyArray<readonly [string, number]> = [
  ["Volume Up", 0x00e9],
  ["Volume Down", 0x00ea],
  ["Mute", 0x00e2],
  ["Play/Pause", 0x00cd],
  ["Next Track", 0x00b5],
  ["Previous Track", 0x00b6],
  ["Stop Media", 0x00b7],
];

const STATIC_ACTIONS: ReadonlyArray<readonly [string, A4TechOscarSlot]> = [
  ["Left Click", { press: [A4TECH_OSCAR_OP.LEFT_DOWN], release: [A4TECH_OSCAR_OP.LEFT_UP] }],
  ["Right Click", { press: [A4TECH_OSCAR_OP.RIGHT_DOWN], release: [A4TECH_OSCAR_OP.RIGHT_UP] }],
  ["Middle Click", { press: [A4TECH_OSCAR_OP.MID_DOWN], release: [A4TECH_OSCAR_OP.MID_UP] }],
  ["Backward", { press: [A4TECH_OSCAR_OP.BACK_DOWN], release: [A4TECH_OSCAR_OP.BACK_UP] }],
  ["Forward", { press: [A4TECH_OSCAR_OP.FWD_DOWN], release: [A4TECH_OSCAR_OP.FWD_UP] }],
  ["Scroll Up", { press: [A4TECH_OSCAR_OP.WHEEL_UP], release: [] }],
  ["Scroll Down", { press: [A4TECH_OSCAR_OP.WHEEL_DOWN], release: [] }],
  ["Double Click", { press: [...DOUBLE_CLICK_SEQ], release: [] }],
  ["Triple Click", { press: [...TRIPLE_CLICK_SEQ], release: [] }],
  ["DPI Loop", { press: [A4TECH_OSCAR_OP.DPI_LOOP], release: [] }],
  ["DPI +", { press: [A4TECH_OSCAR_OP.DPI_PLUS], release: [] }],
  ["DPI -", { press: [A4TECH_OSCAR_OP.DPI_MINUS], release: [] }],
  ["Sniper DPI", { press: [A4TECH_OSCAR_OP.SNIPER_IN], release: [A4TECH_OSCAR_OP.SNIPER_OUT] }],
  ["Cycle Profiles", { press: [A4TECH_OSCAR_OP.PROFILE_CYCLE], release: [] }],
  ["Disabled", { press: [], release: [] }],
];

const ACTION_BY_LABEL = new Map<string, A4TechOscarSlot>();
for (const [label, slot] of STATIC_ACTIONS) {
  ACTION_BY_LABEL.set(label, slot);
}
for (const [label, usage] of CONSUMER_USAGE_BY_LABEL) {
  ACTION_BY_LABEL.set(label, {
    press: [A4TECH_OSCAR_OP.consumerDown(usage)],
    release: [A4TECH_OSCAR_OP.consumerUp(usage)],
  });
}
for (const [label, hid] of KEY_HID_BY_LABEL) {
  ACTION_BY_LABEL.set(label, {
    press: [A4TECH_OSCAR_OP.keyDown(hid)],
    release: [A4TECH_OSCAR_OP.keyUp(hid)],
  });
}
for (const [label, mask] of MOD_MASK_BY_LABEL) {
  ACTION_BY_LABEL.set(label, {
    press: [A4TECH_OSCAR_OP.modDown(mask)],
    release: [A4TECH_OSCAR_OP.modUp(mask)],
  });
}

const KEY_LABEL_BY_HID = new Map<number, string>(KEY_HID_BY_LABEL.map(([l, h]) => [h, l]));
const MOD_LABEL_BY_MASK = new Map<number, string>(MOD_MASK_BY_LABEL.map(([l, m]) => [m, l]));
const CONSUMER_LABEL_BY_USAGE = new Map<number, string>(CONSUMER_USAGE_BY_LABEL.map(([l, u]) => [u, l]));

/** Ordered list of button actions exposed in OpenMouse's button-mapping dropdown. */
export const A4TECH_R90_PLUS_BUTTON_OPTIONS: readonly string[] = [
  ...STATIC_ACTIONS.map(([label]) => label),
  ...CONSUMER_USAGE_BY_LABEL.map(([label]) => label),
  ...KEY_HID_BY_LABEL.map(([label]) => label),
  ...MOD_MASK_BY_LABEL.map(([label]) => label),
];

function sameSeq(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Return the Oscar press/release slot for a display action label, or null if unknown. */
export function a4techOscarActionFromLabel(label: string): A4TechOscarSlot | null {
  const exact = ACTION_BY_LABEL.get(label);
  if (exact) return { press: [...exact.press], release: [...exact.release] };
  const shootMatch = /^Shoot Mode ([1-8])$/.exec(label);
  if (shootMatch) {
    const idx = Number(shootMatch[1]) - 1;
    return { press: [A4TECH_OSCAR_OP.SHOOT_BASE + idx], release: [] };
  }
  return null;
}

/** Decode a button slot into a human-readable OpenMouse action label. */
export function a4techOscarLabelFromSlot(slot: A4TechOscarSlot): string {
  const p = slot.press;
  const r = slot.release;
  const empty = (actions: readonly number[]) => actions.every((op) => op === A4TECH_OSCAR_OP.NULL);
  if (empty(p) && empty(r)) return "Disabled";
  if (p.length === 1) {
    const op = p[0]!;
    if (op === A4TECH_OSCAR_OP.LEFT_DOWN) return "Left Click";
    if (op === A4TECH_OSCAR_OP.RIGHT_DOWN) return "Right Click";
    if (op === A4TECH_OSCAR_OP.MID_DOWN) return "Middle Click";
    if (op === A4TECH_OSCAR_OP.BACK_DOWN) return "Backward";
    if (op === A4TECH_OSCAR_OP.FWD_DOWN) return "Forward";
    if (op === A4TECH_OSCAR_OP.WHEEL_UP) return "Scroll Up";
    if (op === A4TECH_OSCAR_OP.WHEEL_DOWN) return "Scroll Down";
    if (op === A4TECH_OSCAR_OP.DPI_LOOP) return "DPI Loop";
    if (op === A4TECH_OSCAR_OP.DPI_PLUS) return "DPI +";
    if (op === A4TECH_OSCAR_OP.DPI_MINUS) return "DPI -";
    if (op === A4TECH_OSCAR_OP.DPI_DOWN) return "DPI -";
    if (op === A4TECH_OSCAR_OP.SNIPER_IN) return "Sniper DPI";
    if (op === A4TECH_OSCAR_OP.PROFILE_CYCLE) return "Cycle Profiles";
    if (op >= A4TECH_OSCAR_OP.SHOOT_BASE && op <= A4TECH_OSCAR_OP.SHOOT_BASE + 7) {
      return `Shoot Mode ${op - A4TECH_OSCAR_OP.SHOOT_BASE + 1}`;
    }
    if ((op & 0xff00) === 0x2100) {
      return KEY_LABEL_BY_HID.get(op & 0xff) ?? `Key 0x${(op & 0xff).toString(16).toUpperCase()}`;
    }
    if ((op & 0xff00) === 0x2300) {
      return MOD_LABEL_BY_MASK.get(op & 0xff) ?? `Mod 0x${(op & 0xff).toString(16).toUpperCase()}`;
    }
    if ((op & 0xfc00) === 0x3400) {
      return CONSUMER_LABEL_BY_USAGE.get(op & 0x03ff) ?? `Media 0x${(op & 0x03ff).toString(16).toUpperCase()}`;
    }
    return `Action 0x${op.toString(16).toUpperCase()}`;
  }
  if ((r.length === 0 || (r.length === 1 && r[0] === A4TECH_OSCAR_OP.NULL)) && sameSeq(p, DOUBLE_CLICK_SEQ)) {
    return "Double Click";
  }
  if ((r.length === 0 || (r.length === 1 && r[0] === A4TECH_OSCAR_OP.NULL)) && sameSeq(p, TRIPLE_CLICK_SEQ)) {
    return "Triple Click";
  }
  return "Macro";
}

const A4TECH_OSCAR_MAX_DELAY_MS = 3_600_000;

/** Encode a delay in milliseconds into Oscar `0x27xx` (sec) + `0x28xx` (ms) words. */
export function a4techOscarEncodeDelayWords(ms: number): number[] {
  const out: number[] = [];
  if (!Number.isFinite(ms) || ms <= 0) return out;
  const clamped = Math.round(ms);
  if (clamped > A4TECH_OSCAR_MAX_DELAY_MS) {
    throw new RangeError(`A4Tech Oscar delay ${clamped} ms exceeds maximum (${A4TECH_OSCAR_MAX_DELAY_MS} ms).`);
  }
  let sec = Math.floor(clamped / 1000);
  const remMs = clamped % 1000;
  while (sec > 255) {
    out.push(0x27ff);
    sec -= 255;
  }
  if (sec > 0) out.push(0x2700 | sec);
  if (remMs > 0) out.push(0x2800 | remMs);
  return out;
}

/** Wrap a macro body sequence according to repeat mode (`once`, `N`, `hold`, `toggle`). */
export function a4techOscarWrapMacro(
  body: readonly number[],
  repeat: number | "hold" | "toggle",
): A4TechOscarSlot {
  if (body.length === 0) return { press: [], release: [] };
  if (repeat === "hold") {
    const L = body.length;
    const backJump = L <= 1000
      ? [A4TECH_OSCAR_OP.rgoto13(-L)]
      : [0x3a00 | (((-L) >>> 16) & 0xff), (-L) & 0xffff];
    return {
      press: [...body, ...backJump, A4TECH_OSCAR_OP.MACRO_END],
      release: [A4TECH_OSCAR_OP.STOP],
    };
  }
  if (repeat === "toggle") {
    const L = body.length;
    const backJump = L <= 1000
      ? [A4TECH_OSCAR_OP.rgoto13(-L)]
      : [0x3a00 | (((-L) >>> 16) & 0xff), (-L) & 0xffff];
    return {
      press: [A4TECH_OSCAR_OP.TOGGLE_JUMP, ...body, ...backJump, A4TECH_OSCAR_OP.MACRO_END],
      release: [],
    };
  }
  const count = Math.max(1, Math.min(253, Math.trunc(repeat)));
  const repeated: number[] = [];
  for (let i = 0; i < count; i += 1) {
    for (const w of body) repeated.push(w & 0xffff);
  }
  repeated.push(A4TECH_OSCAR_OP.MACRO_END);
  return { press: repeated, release: [] };
}

/** Encode an OpenMouse macro into an Oscar press/release bytecode slot. */
export function a4techOscarEncodeMacro(macro: A4TechOscarMacro): A4TechOscarSlot {
  const body: number[] = [];
  for (const event of macro.events) {
    if (event.kind === "modifier") {
      body.push(event.press ? A4TECH_OSCAR_OP.modDown(event.code) : A4TECH_OSCAR_OP.modUp(event.code));
    } else if (event.kind === "key") {
      body.push(event.press ? A4TECH_OSCAR_OP.keyDown(event.code) : A4TECH_OSCAR_OP.keyUp(event.code));
    } else if (event.kind === "mouse") {
      const bit = event.code & 0x1f;
      if (bit === 0) throw new RangeError(`Invalid A4Tech macro mouse button mask 0x${event.code.toString(16)}.`);
      body.push((event.press ? 0x2500 : 0x2400) | bit);
    } else {
      throw new RangeError(`Unsupported A4Tech macro event kind: ${String(event.kind)}`);
    }
    if (event.delayMs > 0) {
      body.push(...a4techOscarEncodeDelayWords(event.delayMs));
    }
  }
  return a4techOscarWrapMacro(body, macro.repeat);
}

/** Decode an Oscar press/release slot back into an OpenMouse macro, or null if not a macro. */
export function a4techOscarDecodeMacro(slot: A4TechOscarSlot, name: string): A4TechOscarMacro | null {
  if (a4techOscarLabelFromSlot(slot) !== "Macro") return null;
  const seq = slot.press;
  if (seq.length < 2 || seq[seq.length - 1] !== A4TECH_OSCAR_OP.MACRO_END) return null;

  let start = 0;
  let end = seq.length - 1; // exclude trailing MACRO_END
  let repeat: number | "hold" | "toggle" = 1;

  const isReleaseStop = slot.release.length === 1 && slot.release[0] === A4TECH_OSCAR_OP.STOP;
  if (slot.release.length > 0 && !isReleaseStop) return null;
  if (seq[0] === A4TECH_OSCAR_OP.TOGGLE_JUMP) {
    repeat = "toggle";
    start = 1;
  } else if (isReleaseStop) {
    repeat = "hold";
  }

  // Strip trailing backward relative jump for hold/toggle loops.
  if (repeat === "hold" || repeat === "toggle") {
    if (end > start && (seq[end - 1]! & 0xe000) === 0x0000) {
      end -= 1;
    } else if (end - 1 > start && (seq[end - 2]! & 0xff00) === 0x3a00) {
      end -= 2;
    }
  }

  const events: A4TechOscarMacroEvent[] = [];
  for (let i = start; i < end; i += 1) {
    const w = seq[i]!;
    if ((w & 0xff00) === 0x2700) {
      const sec = w & 0xff;
      if (events.length === 0) return null;
      events[events.length - 1]!.delayMs += sec * 1000;
      continue;
    }
    if (w >= 0x2801 && w <= 0x2be7) {
      const ms = w - 0x2800;
      if (events.length === 0) return null;
      events[events.length - 1]!.delayMs += ms;
      continue;
    }
    if ((w & 0xff00) === 0x2100 || (w & 0xff00) === 0x2000) {
      events.push({ kind: "key", code: w & 0xff, press: (w & 0xff00) === 0x2100, delayMs: 0 });
    } else if ((w & 0xff00) === 0x2300 || (w & 0xff00) === 0x2200) {
      events.push({ kind: "modifier", code: w & 0xff, press: (w & 0xff00) === 0x2300, delayMs: 0 });
    } else if ((w & 0xff00) === 0x2500 || (w & 0xff00) === 0x2400) {
      events.push({ kind: "mouse", code: w & 0xff, press: (w & 0xff00) === 0x2500, delayMs: 0 });
    } else {
      // Non-keyboard/mouse instruction (e.g. relative cursor move / variable op) — not representable in M913 editor.
      return null;
    }
  }
  if (events.length === 0) return null;
  if (repeat === 1 && events.length >= 2) {
    const factored = factorRepeatedEvents(events);
    if (factored) {
      return { name, repeat: factored.repeat, events: factored.events };
    }
  }
  return { name, repeat, events };
}

function factorRepeatedEvents(
  events: readonly A4TechOscarMacroEvent[],
): { repeat: number; events: A4TechOscarMacroEvent[] } | null {
  const total = events.length;
  for (let period = 1; period <= Math.floor(total / 2); period += 1) {
    if (total % period !== 0) continue;
    const count = total / period;
    if (count > 253) continue;
    let matches = true;
    for (let i = period; i < total; i += 1) {
      const a = events[i % period]!;
      const b = events[i]!;
      if (a.kind !== b.kind || a.code !== b.code || a.press !== b.press || a.delayMs !== b.delayMs) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return { repeat: count, events: events.slice(0, period) };
    }
  }
  return null;
}

function decodeSlotWords(words: readonly number[], slotWord: number): number[] {
  const w = slotWord & 0xffff;
  if (w === A4TECH_OSCAR_OP.NULL) return [];
  if ((w & 0xc000) !== 0xc000) return [w];
  const start = w & 0x3fff;
  if (start < 0x10 || start >= words.length) return [];
  const seq: number[] = [];
  for (let i = start; i < words.length; i += 1) {
    const op = words[i]! & 0xffff;
    seq.push(op);
    if (op === A4TECH_OSCAR_OP.MACRO_END) break;
  }
  return seq;
}

/**
 * Compute the total length in words of an Oscar flash image from its 16-word header
 * (`rootKb + profileCount`), returning null if the header is invalid.
 */
export function a4techOscarImageWordLength(headerWords: readonly number[]): number | null {
  if (headerWords.length < 16) return null;
  if ((headerWords[0]! & 0xffff) !== A4TECH_OSCAR_MAGIC) return null;
  const profileCount = ((headerWords[4]! >> 8) & 0xff) + 1;
  const rootKb = headerWords[9]! & 0xffff;
  const rootSled = headerWords[13]! & 0xffff;
  if (profileCount < 1 || profileCount > 7) return null;
  if (rootKb < 16 + 22 + 48 + 2 + 324) return null;
  const baseEnd = rootKb + profileCount;
  if (rootSled >= baseEnd) {
    // R90 Plus stores a 26-word SLED block after `rootKb + profileCount` (`rootSled = baseEnd + 15`, total `rootSled + 11`).
    return rootSled + 11;
  }
  return baseEnd;
}

/** Decode a complete Bloody R90 Plus Oscar flash image (`0x2000..`). */
export function a4techOscarDecodeImage(words: readonly number[]): A4TechOscarImage {
  if (words.length < 16) {
    throw new Error("Bloody R90 Plus Oscar image is too short.");
  }
  if ((words[0]! & 0xffff) !== A4TECH_OSCAR_MAGIC) {
    throw new Error(`Invalid Bloody R90 Plus Oscar magic 0x${(words[0]! & 0xffff).toString(16)}.`);
  }
  const { sum, weighted } = a4techBlockChecksums(words);
  if ((words[2]! & 0xffff) !== sum || (words[3]! & 0xffff) !== weighted) {
    throw new Error("Bloody R90 Plus Oscar image checksum mismatch.");
  }

  const profileCount = ((words[4]! >> 8) & 0xff) + 1;
  const activeProfile = words[4]! & 0xff;
  const options = words[5]! & 0xffff;
  const debounceMs = words[6]! & 0xffff;
  const rootButtons = words[7]! & 0xffff;
  const rootWheel = words[8]! & 0xffff;
  const rootKb = words[9]! & 0xffff;
  const rootBacklight = words[10]! & 0xffff;
  const rootShoot = words[11]! & 0xffff;

  if (profileCount < 1 || profileCount > 7) {
    throw new Error(`Invalid Bloody R90 Plus profile count ${profileCount}.`);
  }

  const shootTable22: number[] = [];
  for (let i = 0; i < 22; i += 1) {
    shootTable22.push((words[rootShoot + i] ?? A4TECH_OSCAR_OP.NULL) & 0xffff);
  }
  const shootMacros = shootTable22.map((word) => {
    if ((word & 0xc000) !== 0xc000) return null;
    const sequence = decodeSlotWords(words, word);
    return sequence.at(-1) === A4TECH_OSCAR_OP.MACRO_END ? sequence : null;
  });

  const profiles: A4TechOscarProfile[] = [];
  for (let p = 0; p < profileCount; p += 1) {
    const btnTableOff = (words[rootButtons + p] ?? 0) & 0xffff;
    const buttons: A4TechOscarSlot[] = [];
    for (let b = 0; b < 24; b += 1) {
      const pressWord = words[btnTableOff + b * 2] ?? A4TECH_OSCAR_OP.NULL;
      const releaseWord = words[btnTableOff + b * 2 + 1] ?? A4TECH_OSCAR_OP.NULL;
      buttons.push({
        press: decodeSlotWords(words, pressWord),
        release: decodeSlotWords(words, releaseWord),
      });
    }
    const wheelTableOff = (words[rootWheel + p] ?? 0) & 0xffff;
    const wheelDown = decodeSlotWords(words, words[wheelTableOff] ?? A4TECH_OSCAR_OP.WHEEL_DOWN);
    const wheelUp = decodeSlotWords(words, words[wheelTableOff + 1] ?? A4TECH_OSCAR_OP.WHEEL_UP);
    const backlight: [number, number] = [
      (words[rootBacklight + p * 2] ?? 0) & 0xffff,
      (words[rootBacklight + p * 2 + 1] ?? 0) & 0xffff,
    ];
    const kbTableOff = (words[rootKb + p] ?? 0) & 0xffff;
    const kbTable: number[][] = [];
    for (let k = 0; k < 324; k += 1) {
      kbTable.push(
        kbTableOff >= 0x10 && kbTableOff + k < words.length
          ? decodeSlotWords(words, words[kbTableOff + k]!)
          : [],
      );
    }
    profiles.push({ buttons, wheelDown, wheelUp, backlight, kbTable });
  }

  const rootSled = words[13]! & 0xffff;
  const baseEnd = rootKb + profileCount;
  const sledTail = words.length > baseEnd ? words.slice(baseEnd).map((w) => w & 0xffff) : undefined;
  const sledPointerOffset = rootSled >= baseEnd ? rootSled - baseEnd : undefined;

  return {
    profileCount,
    activeProfile: Math.min(activeProfile, profileCount - 1),
    options,
    debounceMs,
    shootTable22,
    shootMacros,
    profiles,
    ...(sledTail && sledTail.length > 0 ? { sledTail, sledPointerOffset, sledOrigin: baseEnd } : {}),
  };
}

/**
 * Compile a complete Bloody R90 Plus Oscar flash image (`w[0] = 0x0000`, `w[2..3]`
 * checksums populated, zero-padded to a 16-word write-chunk multiple).
 */
export function a4techOscarEncodeImage(
  image: A4TechOscarImage,
  maxWords = A4TECH_R90_PLUS_DEFAULT_MAX_WORDS,
): number[] {
  const profileCount = Math.max(1, Math.min(7, image.profiles.length));
  const words: number[] = new Array(16).fill(0);
  const poolMap = new Map<string, number>();

  const emitSlot = (seq: readonly number[]): number => {
    if (seq.length === 0) return A4TECH_OSCAR_OP.NULL;
    if (seq.length === 1) return seq[0]! & 0xffff;
    const key = seq.map((w) => w & 0xffff).join(",");
    let off = poolMap.get(key);
    if (off === undefined) {
      off = words.length;
      for (const w of seq) words.push(w & 0xffff);
      poolMap.set(key, off);
    }
    return A4TECH_OSCAR_OP.macroPtr(off);
  };

  // 1. Pre-compile button & wheel slots into bytecode pool starting at w[0x10].
  const compiledBtns = image.profiles.slice(0, profileCount).map((profile) => {
    const table = new Array<number>(48).fill(A4TECH_OSCAR_OP.NULL);
    for (let i = 0; i < 24; i += 1) {
      const slot = profile.buttons[i];
      if (!slot) continue;
      table[i * 2] = emitSlot(slot.press);
      table[i * 2 + 1] = emitSlot(slot.release);
    }
    return table;
  });

  const compiledWheels = image.profiles.slice(0, profileCount).map((profile) => [
    emitSlot(profile.wheelDown),
    emitSlot(profile.wheelUp),
  ]);

  const compiledKbTables = image.profiles.slice(0, profileCount).map((profile) => {
    const table = new Array<number>(324).fill(A4TECH_OSCAR_OP.NULL);
    if (profile.kbTable) {
      for (let k = 0; k < 324 && k < profile.kbTable.length; k += 1) {
        table[k] = emitSlot(profile.kbTable[k]!);
      }
    }
    return table;
  });

  const compiledShootTable = Array.from({ length: 22 }, (_, i) => {
    const macro = image.shootMacros?.[i];
    if (macro) return emitSlot(macro);
    const word = (image.shootTable22[i] ?? A4TECH_OSCAR_OP.NULL) & 0xffff;
    const danglingPointer = word !== 0xffff && (word & 0xc000) === 0xc000;
    return danglingPointer ? A4TECH_OSCAR_OP.NULL : word;
  });

  // 2. Shoot table (22 words).
  const rootShoot = words.length;
  words.push(...compiledShootTable);

  // 3. Backlight table (2 words/profile).
  const rootBacklight = words.length;
  for (let p = 0; p < profileCount; p += 1) {
    const [w0, w1] = image.profiles[p]!.backlight;
    words.push(w0 & 0xffff, w1 & 0xffff);
  }

  // 4. Deduplicated mouse button tables + root pointer array.
  const btnTableMap = new Map<string, number>();
  const btnPtrs: number[] = [];
  for (const tbl of compiledBtns) {
    const key = tbl.join(",");
    let off = btnTableMap.get(key);
    if (off === undefined) {
      off = words.length;
      words.push(...tbl);
      btnTableMap.set(key, off);
    }
    btnPtrs.push(off);
  }
  const rootButtons = words.length;
  words.push(...btnPtrs);

  // 5. Deduplicated mouse wheel tables + root pointer array.
  const wheelTableMap = new Map<string, number>();
  const wheelPtrs: number[] = [];
  for (const tbl of compiledWheels) {
    const key = tbl.join(",");
    let off = wheelTableMap.get(key);
    if (off === undefined) {
      off = words.length;
      words.push(...tbl);
      wheelTableMap.set(key, off);
    }
    wheelPtrs.push(off);
  }
  const rootWheel = words.length;
  words.push(...wheelPtrs);

  // 6. Deduplicated keyboard tables (324 words/profile) + root pointer array.
  const kbTableMap = new Map<string, number>();
  const kbPtrs: number[] = [];
  for (const tbl of compiledKbTables) {
    const key = tbl.join(",");
    let off = kbTableMap.get(key);
    if (off === undefined) {
      off = words.length;
      words.push(...tbl);
      kbTableMap.set(key, off);
    }
    kbPtrs.push(off);
  }
  const rootKb = words.length;
  words.push(...kbPtrs);

  // 6b. Preserve optional SLED tail and relocate `w[13]` plus internal SLED descriptor offsets.
  let rootSled = 0x0000;
  if (image.sledTail && image.sledTail.length > 0) {
    const tailStart = words.length;
    const sledOrigin = image.sledOrigin;
    const sledPtrOff = image.sledPointerOffset;
    const delta = sledOrigin !== undefined ? tailStart - sledOrigin : 0;
    for (let i = 0; i < image.sledTail.length; i += 1) {
      let w = image.sledTail[i]! & 0xffff;
      if (
        delta !== 0 &&
        sledOrigin !== undefined &&
        sledPtrOff !== undefined &&
        i >= sledPtrOff &&
        w >= sledOrigin &&
        w < sledOrigin + sledPtrOff
      ) {
        w = (w + delta) & 0xffff;
      }
      words.push(w);
    }
    if (sledPtrOff !== undefined) {
      rootSled = tailStart + sledPtrOff;
    }
  }

  // 7. Fill header w[0..15] (`w[0]` must stay 0xFFFF during chunked write so the final
  //    no-erase commit of 0xA4A4 can clear bits from 1 -> 0 in NOR/MCU flash).
  words[0] = 0xffff;
  words[1] = 0xffff;
  words[4] = (((profileCount - 1) & 0xff) << 8) | (image.activeProfile & 0xff);
  words[5] = image.options & 0xffff;
  words[6] = image.debounceMs & 0xffff;
  words[7] = rootButtons;
  words[8] = rootWheel;
  words[9] = rootKb;
  words[10] = rootBacklight;
  words[11] = rootShoot;
  words[12] = 0xffff;
  words[13] = rootSled;
  words[14] = 0x0000;
  words[15] = 0x0000;

  // Pad to 16-word flash chunk multiple (trailing zeros do not change checksums).
  const rem = words.length % A4TECH_R90_PLUS_WRITE_CHUNK_WORDS;
  if (rem !== 0) {
    for (let i = 0; i < A4TECH_R90_PLUS_WRITE_CHUNK_WORDS - rem; i += 1) {
      words.push(0x0000);
    }
  }

  if (words.length > maxWords) {
    throw new RangeError(
      `Bloody R90 Plus flash image (${words.length} words) exceeds available space (${maxWords} words).`,
    );
  }

  const { sum, weighted } = a4techBlockChecksums(words);
  words[2] = sum;
  words[3] = weighted;
  return words;
}

/** Build the OpenMouse `buttonMappings` record for the active profile of a decoded image. */
export function a4techR90PlusButtonMappings(image: A4TechOscarImage): Record<string, string> {
  const profile = image.profiles[image.activeProfile] ?? image.profiles[0]!;
  const out: Record<string, string> = {};
  for (const def of A4TECH_R90_PLUS_BUTTONS) {
    const slot = profile.buttons[def.index] ?? { press: [], release: [] };
    out[def.label] = a4techOscarLabelFromSlot(slot);
  }
  return out;
}

/** Default OpenMouse `defaultButtonMappings` table for Bloody R90 Plus. */
export function a4techR90PlusDefaultButtonMappings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const def of A4TECH_R90_PLUS_BUTTONS) {
    out[def.label] = def.defaultAction;
  }
  return out;
}
