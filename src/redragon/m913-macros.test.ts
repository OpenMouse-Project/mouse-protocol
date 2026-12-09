import assert from "node:assert/strict";
import test from "node:test";

import {
  REDRAGON_M913_MACRO_MAX_EVENTS,
  REDRAGON_M913_MACRO_MIN_DELAY_MS,
  REDRAGON_M913_MACRO_SIZE,
  redragonM913DecodeMacro,
  redragonM913DecodeMacroAction,
  redragonM913EncodeMacro,
  redragonM913EncodeMacroAction,
  redragonM913MacroRepeatCode,
  redragonM913MacroRepeatFromCode,
  redragonM913MacroWrittenLength,
} from "@openmouse/protocol/redragon";

test("round-trips an M913 macro region with names, kinds and delays", () => {
  const macro = {
    name: "Reload",
    repeat: 3,
    events: [
      { kind: "key" as const, code: 0x15, press: true, delayMs: 100 },
      { kind: "key" as const, code: 0x15, press: false, delayMs: 20 },
      { kind: "modifier" as const, code: 0x02, press: true, delayMs: 5 },
      { kind: "mouse" as const, code: 0x01, press: true, delayMs: 3 },
    ],
  };
  const region = redragonM913EncodeMacro(macro);
  assert.equal(region.length, REDRAGON_M913_MACRO_SIZE);

  // Name: byte length at 0x00, then UTF-16LE pairs.
  assert.equal(region[0], "Reload".length * 2);
  assert.deepEqual([...region.subarray(1, 13)], [
    0x52, 0x00, 0x65, 0x00, 0x6c, 0x00, 0x6f, 0x00, 0x61, 0x00, 0x64, 0x00,
  ]);
  assert.equal(region[0x1f], 4);

  // Events: flags (press 0x80 / release 0x40 | kind), code, reserved, 16-bit delay.
  assert.deepEqual([...region.subarray(0x20, 0x34)], [
    0x81, 0x15, 0x00, 0x00, 0x64,
    0x41, 0x15, 0x00, 0x00, 0x14,
    0x80, 0x02, 0x00, 0x00, 0x05,
    0x84, 0x01, 0x00, 0x00, 0x03,
  ]);

  // The checksum covers the event count plus the events, never the name.
  const end = 0x20 + macro.events.length * 5;
  const sum = Array.from(region.subarray(0x1f, end)).reduce((total, byte) => total + byte, 0);
  assert.equal(region[end], (0x55 - sum) & 0xff);

  assert.deepEqual(redragonM913DecodeMacro(region), {
    name: "Reload",
    repeat: 1,
    events: macro.events,
  });

  // Non-ASCII names use UTF-16LE, including surrogate pairs.
  const unicode = redragonM913EncodeMacro({
    name: "A😀",
    repeat: 1,
    events: [{ kind: "key", code: 0x04, press: true, delayMs: 3 }],
  });
  assert.equal(unicode[0], 6);
  assert.equal(redragonM913DecodeMacro(unicode)?.name, "A😀");
});

test("uses the minimum delay and rejects out-of-range macro fields", () => {
  const region = redragonM913EncodeMacro({
    name: "A",
    repeat: 1,
    events: [{ kind: "key", code: 0x04, press: true, delayMs: 0 }],
  });
  assert.equal(region[0x23], 0x00);
  assert.equal(region[0x24], REDRAGON_M913_MACRO_MIN_DELAY_MS);

  const zeroDelay = redragonM913EncodeMacro({
    name: "A",
    repeat: 1,
    events: [{ kind: "key", code: 0x04, press: true, delayMs: 0 }],
  }, { minDelayMs: 0 });
  assert.equal(zeroDelay[0x24], 0);
  assert.throws(() => redragonM913EncodeMacro({ name: "A", repeat: 1, events: [] }, { minDelayMs: -1 }), RangeError);
  assert.throws(() => redragonM913EncodeMacro({ name: "A", repeat: 1, events: [] }, { minDelayMs: 0x10000 }), RangeError);

  assert.throws(
    () => redragonM913EncodeMacro({ name: "x".repeat(16), repeat: 1, events: [] }),
    /at most 15 characters/,
  );
  assert.throws(
    () => redragonM913EncodeMacro({
      name: "A",
      repeat: 1,
      events: Array.from({ length: REDRAGON_M913_MACRO_MAX_EVENTS + 1 }, () => ({
        kind: "key" as const,
        code: 0x04,
        press: true,
        delayMs: 3,
      })),
    }),
    /at most 70 events/,
  );
  assert.throws(
    () => redragonM913EncodeMacro({ name: "A", repeat: 254, events: [] }),
    /repeat must be 1-253/,
  );
  assert.throws(
    () => redragonM913EncodeMacro({
      name: "A",
      repeat: 1,
      events: [{ kind: "wheel" as unknown as "key", code: 0x01, press: true, delayMs: 3 }],
    }),
    /Invalid M913 macro event/,
  );
});

test("writes only the checksum-bounded region, rounded to a 10-byte chunk", () => {
  assert.equal(redragonM913MacroWrittenLength(0), 40);
  assert.equal(redragonM913MacroWrittenLength(1), 40);
  assert.equal(redragonM913MacroWrittenLength(2), 50);
  assert.equal(redragonM913MacroWrittenLength(REDRAGON_M913_MACRO_MAX_EVENTS), REDRAGON_M913_MACRO_SIZE);
  assert.throws(() => redragonM913MacroWrittenLength(71), /event count must be 0-70/);
});

test("encodes repeat modes and the per-button macro binding", () => {
  assert.equal(redragonM913MacroRepeatCode(1), 1);
  assert.equal(redragonM913MacroRepeatCode(253), 253);
  assert.equal(redragonM913MacroRepeatCode("hold"), 0xfe);
  assert.equal(redragonM913MacroRepeatCode("toggle"), 0xff);
  assert.throws(() => redragonM913MacroRepeatCode(0), /repeat must be 1-253/);

  assert.equal(redragonM913MacroRepeatFromCode(0xfe), "hold");
  assert.equal(redragonM913MacroRepeatFromCode(0xff), "toggle");
  assert.equal(redragonM913MacroRepeatFromCode(0), 1);
  assert.equal(redragonM913MacroRepeatFromCode(5), 5);

  // Capture `06 02 01 4c` from the OEM configurator: slot 2, run once.
  assert.deepEqual([...redragonM913EncodeMacroAction(2, 1)], [0x06, 0x02, 0x01, 0x4c]);
  assert.deepEqual(redragonM913DecodeMacroAction([0x06, 0x02, 0x01, 0x4c]), { slot: 2, repeat: 1 });
  assert.deepEqual(redragonM913DecodeMacroAction(redragonM913EncodeMacroAction(15, "hold")), {
    slot: 15,
    repeat: 0xfe,
  });
  assert.equal(redragonM913DecodeMacroAction([0x01, 0x02, 0x00, 0x52]), null);
  assert.throws(() => redragonM913EncodeMacroAction(16, 1), /slot must be 0-15/);
});

test("decodes empty, erased and corrupt M913 regions as absent", () => {
  assert.equal(redragonM913DecodeMacro(new Uint8Array(REDRAGON_M913_MACRO_SIZE)), null);
  assert.equal(redragonM913DecodeMacro(new Uint8Array(REDRAGON_M913_MACRO_SIZE).fill(0xff)), null);

  const corrupt = redragonM913EncodeMacro({
    name: "A",
    repeat: 1,
    events: [{ kind: "key", code: 0x04, press: true, delayMs: 3 }],
  });
  corrupt[0x20] = 0x02; // unknown kind bits
  assert.equal(redragonM913DecodeMacro(corrupt), null);

  const truncated = redragonM913EncodeMacro({
    name: "A",
    repeat: 1,
    events: [{ kind: "key", code: 0x04, press: true, delayMs: 3 }],
  });
  assert.equal(redragonM913DecodeMacro(truncated.subarray(0, 0x24)), null);
});

test("checksum bytes are normalized to unsigned bytes for Int8Array input", () => {
  let region: Uint8Array | null = null;
  let checksumByte = -1;
  for (let code = 0; code < 0x100; code += 1) {
    const candidate = redragonM913EncodeMacro({
      name: "A",
      repeat: 1,
      events: [{ kind: "key", code, press: true, delayMs: 3 }],
    });
    const end = 0x20 + 1 * 5;
    checksumByte = candidate[end] ?? -1;
    if (checksumByte === 0xfb) { region = candidate; break; }
  }
  assert.ok(region, "find a valid macro whose checksum byte is 0xfb");
  const signed = new Int8Array(region);
  assert.equal(signed[0x25], -5);
  assert.ok(redragonM913DecodeMacro(signed));
});
