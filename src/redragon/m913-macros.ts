/** M913 Areson macro-region codec. */

export type RedragonM913MacroKind = "modifier" | "key" | "mouse";

export interface RedragonM913MacroEvent {
  kind: RedragonM913MacroKind;
  code: number;
  press: boolean;
  delayMs: number;
}

export interface RedragonM913Macro {
  name: string;
  repeat: number | "hold" | "toggle";
  events: readonly RedragonM913MacroEvent[];
}

export const REDRAGON_M913_MACRO_BASE = 0x0300;
export const REDRAGON_M913_MACRO_STRIDE = 0x0180;
export const REDRAGON_M913_MACRO_SIZE = 0x0180;
export const REDRAGON_M913_MACRO_MAX_EVENTS = 70;
export const REDRAGON_M913_MACRO_MIN_DELAY_MS = 3;

function repeatCode(repeat: RedragonM913Macro["repeat"]): number {
  if (repeat === "hold") return 0xfe;
  if (repeat === "toggle") return 0xff;
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 0xfd) {
    throw new RangeError("M913 macro repeat must be 1-253, hold, or toggle.");
  }
  return repeat;
}

function checksum(bytes: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 1) sum = (sum + (bytes[i] ?? 0)) & 0xff;
  return (0x55 - sum) & 0xff;
}

/** Encode the complete 384-byte region written by the OEM configurator. */
export function redragonM913EncodeMacro(
  macro: RedragonM913Macro,
  options?: { minDelayMs?: number },
): Uint8Array {
  const minDelayMs = options?.minDelayMs ?? REDRAGON_M913_MACRO_MIN_DELAY_MS;
  if (!Number.isInteger(minDelayMs) || minDelayMs < 0 || minDelayMs > 0xffff) {
    throw new RangeError("M913 macro minimum delay must be between 0 and 65535 ms.");
  }
  const name = macro.name.trim();
  if (name.length > 15) throw new RangeError("M913 macro names may contain at most 15 characters.");
  if (macro.events.length > REDRAGON_M913_MACRO_MAX_EVENTS) {
    throw new RangeError(`M913 macros may contain at most ${REDRAGON_M913_MACRO_MAX_EVENTS} events.`);
  }
  repeatCode(macro.repeat);
  const out = new Uint8Array(REDRAGON_M913_MACRO_SIZE);
  out[0] = name.length * 2;
  // Iterate UTF-16 code units, not code points, so surrogate pairs survive.
  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);
    out[1 + index * 2] = code & 0xff;
    out[2 + index * 2] = (code >> 8) & 0xff;
  }
  out[0x1f] = macro.events.length;
  macro.events.forEach((event, index) => {
    const kind = event.kind === "modifier" ? 0 : event.kind === "key" ? 1 : event.kind === "mouse" ? 4 : -1;
    if (kind < 0 || !Number.isInteger(event.code) || event.code < 0 || event.code > 0xff) {
      throw new RangeError("Invalid M913 macro event.");
    }
    if (!Number.isInteger(event.delayMs) || event.delayMs < 0 || event.delayMs > 0xffff) {
      throw new RangeError("M913 macro delays must be between 0 and 65535 ms.");
    }
    const at = 0x20 + index * 5;
    const delay = Math.max(minDelayMs, event.delayMs);
    out[at] = (event.press ? 0x80 : 0x40) | kind;
    out[at + 1] = event.code;
    out[at + 3] = delay >> 8;
    out[at + 4] = delay & 0xff;
  });
  const end = 0x20 + macro.events.length * 5;
  out[end] = checksum(out.subarray(0x1f, end));
  return out;
}

export function redragonM913MacroRepeatCode(repeat: RedragonM913Macro["repeat"]): number {
  return repeatCode(repeat);
}

/**
 * Number of region bytes the OEM tool writes: up to the checksum, rounded to a
 * whole 10-byte chunk. Everything after it is left untouched.
 */
export function redragonM913MacroWrittenLength(eventCount: number): number {
  if (!Number.isInteger(eventCount) || eventCount < 0 || eventCount > REDRAGON_M913_MACRO_MAX_EVENTS) {
    throw new RangeError(`M913 macro event count must be 0-${REDRAGON_M913_MACRO_MAX_EVENTS}.`);
  }
  const end = 0x20 + eventCount * 5 + 1;
  return Math.min(REDRAGON_M913_MACRO_SIZE, Math.ceil(end / 10) * 10);
}

/** Decode one 384-byte macro region. Returns null when it holds no events. */
export function redragonM913DecodeMacro(region: ArrayLike<number>): RedragonM913Macro | null {
  if (region.length < 0x20) return null;
  const nameBytes = Math.min((region[0] ?? 0) & 0xff, 0x1e);
  let name = "";
  for (let i = 0; i + 1 < nameBytes; i += 2) {
    name += String.fromCharCode(((region[1 + i] ?? 0) & 0xff) | (((region[2 + i] ?? 0) & 0xff) << 8));
  }
  const count = (region[0x1f] ?? 0) & 0xff;
  if (count === 0 || count > REDRAGON_M913_MACRO_MAX_EVENTS) return null;
  const events: RedragonM913MacroEvent[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = 0x20 + index * 5;
    if (at + 5 > region.length) return null;
    const flags = (region[at] ?? 0) & 0xff;
    const kindBits = flags & 0x0f;
    const kind: RedragonM913MacroKind | null =
      kindBits === 0 ? "modifier" : kindBits === 1 ? "key" : kindBits === 4 ? "mouse" : null;
    if (kind === null) return null;
    events.push({
      kind,
      code: (region[at + 1] ?? 0) & 0xff,
      press: (flags & 0x80) !== 0,
      delayMs: (((region[at + 3] ?? 0) & 0xff) << 8) | ((region[at + 4] ?? 0) & 0xff),
    });
  }
  // Validate the checksum over count+events before returning a macro.
  const end = 0x20 + count * 5;
  const storedChecksum = region[end] ?? null;
  if (storedChecksum === null || (storedChecksum & 0xff) !== checksum(Uint8Array.from({ length: 1 + count * 5 }, (_, i) => region[0x1f + i] ?? 0))) {
    return null;
  }
  return { name, repeat: 1, events };
}

/** 4-byte button record that binds a button to its own macro region. */
export function redragonM913EncodeMacroAction(slot: number, repeat: RedragonM913Macro["repeat"]): Uint8Array {
  if (!Number.isInteger(slot) || slot < 0 || slot > 15) {
    throw new RangeError("M913 macro slot must be 0-15.");
  }
  const code = repeatCode(repeat);
  return new Uint8Array([0x06, slot, code, checksum([0x06, slot, code])]);
}

/** Decode a 4-byte macro binding, or null when the record is not a macro action. */
export function redragonM913DecodeMacroAction(bytes: ArrayLike<number>): { slot: number; repeat: number } | null {
  if (bytes.length < 3 || (bytes[0] ?? 0) !== 0x06) return null;
  return { slot: (bytes[1] ?? 0) & 0xff, repeat: (bytes[2] ?? 0) & 0xff };
}

/** Read the repeat value back into the editor's representation. */
export function redragonM913MacroRepeatFromCode(code: number): RedragonM913Macro["repeat"] {
  if (code === 0xfe) return "hold";
  if (code === 0xff) return "toggle";
  return code >= 1 && code <= 0xfd ? code : 1;
}
