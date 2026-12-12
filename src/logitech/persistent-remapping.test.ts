import assert from "node:assert/strict";
import test from "node:test";

import {
  LOGITECH_PERSISTENT_ACTION_ID,
  LOGITECH_PERSISTENT_CURRENT_HOST,
  LOGITECH_PERSISTENT_HSCROLL,
  LOGITECH_PERSISTENT_KEY_MODIFIER,
  LOGITECH_PERSISTENT_MOUSE_BUTTON,
  buildPersistentRemapActionRead,
  buildPersistentRemapControlIdRead,
  buildPersistentRemapReset,
  buildPersistentRemapWrite,
  decodePersistentRemapAction,
  decodePersistentRemapCapabilities,
  decodePersistentRemapCount,
  decodePersistentRemapControlId,
  encodePersistentRemapActionBytes,
  formatPersistentRemapAction,
} from "./persistent-remapping.js";

test("decodes 0x1C00 capabilities, count and control id", () => {
  assert.equal(decodePersistentRemapCapabilities([0x00, 0x07]), 0x0007);
  assert.equal(decodePersistentRemapCapabilities([0x00]), null);
  assert.equal(decodePersistentRemapCount([0x06]), 6);
  assert.equal(decodePersistentRemapCount([]), null);
  assert.deepEqual(buildPersistentRemapControlIdRead(2), [0x02, LOGITECH_PERSISTENT_CURRENT_HOST]);
  assert.equal(decodePersistentRemapControlId([0x00, 0xc3]), 0x00c3);
  assert.equal(decodePersistentRemapControlId([0x00]), null);
});

test("encodes and decodes persistent keyboard chords with modifiers", () => {
  const action = {
    kind: "key" as const,
    usage: 0x06, // C
    modifiers: LOGITECH_PERSISTENT_KEY_MODIFIER.leftCtrl | LOGITECH_PERSISTENT_KEY_MODIFIER.leftShift,
  };
  const write = buildPersistentRemapWrite(0x0053, action);
  assert.deepEqual(write, [0x00, 0x53, 0xff, LOGITECH_PERSISTENT_ACTION_ID.key, 0x00, 0x06, 0x03]);

  // Simulate getRemappedAction reply: [cidHi, cidLo, host, actionId, valHi, valLo, mods, status]
  const reply = [0x00, 0x53, 0xff, ...encodePersistentRemapActionBytes(action), 0x01];
  const decoded = decodePersistentRemapAction(reply);
  assert.ok(decoded);
  assert.equal(decoded.controlId, 0x0053);
  assert.equal(decoded.name, "Back");
  assert.equal(decoded.remapped, true);
  assert.deepEqual(decoded.action, action);
  assert.equal(decoded.label, "Ctrl+Shift+C");
});

test("encodes and decodes persistent mouse, horizontal scroll, consumer and empty actions", () => {
  const cases = [
    {
      action: { kind: "mouse" as const, buttonMask: LOGITECH_PERSISTENT_MOUSE_BUTTON.middle },
      expectedBytes: [0x02, 0x00, 0x04, 0x00],
      expectedLabel: "Middle Click",
    },
    {
      action: { kind: "hScroll" as const, direction: "left" as const },
      expectedBytes: [0x06, 0x40, 0x00, 0x00],
      expectedLabel: "Scroll Left",
    },
    {
      action: { kind: "hScroll" as const, direction: "right" as const },
      expectedBytes: [0x06, 0x80, 0x00, 0x00],
      expectedLabel: "Scroll Right",
    },
    {
      action: { kind: "consumer" as const, usage: 0x00e9 },
      expectedBytes: [0x07, 0x00, 0xe9, 0x00],
      expectedLabel: "Volume Up",
    },
    {
      action: { kind: "empty" as const },
      expectedBytes: [0x00, 0x00, 0x00, 0x00],
      expectedLabel: "None",
    },
  ];

  for (const { action, expectedBytes, expectedLabel } of cases) {
    assert.deepEqual(encodePersistentRemapActionBytes(action), expectedBytes);
    assert.equal(formatPersistentRemapAction(action), expectedLabel);
    const decoded = decodePersistentRemapAction([0x00, 0x56, 0xff, ...expectedBytes, 0x01]);
    assert.ok(decoded);
    assert.deepEqual(decoded.action, action);
    assert.equal(decoded.label, expectedLabel);
  }
  assert.equal(LOGITECH_PERSISTENT_HSCROLL.left, 0x4000);
});

test("builds action read and factory reset payloads and rejects invalid values", () => {
  assert.deepEqual(buildPersistentRemapActionRead(0x00c3), [0x00, 0xc3, 0xff]);
  assert.deepEqual(buildPersistentRemapReset(0x00c3), [0x00, 0xc3, 0xff]);
  assert.equal(decodePersistentRemapAction([0x00, 0xc3, 0xff]), null);
  assert.throws(() => encodePersistentRemapActionBytes({ kind: "key", usage: -1, modifiers: 0 }));
  assert.throws(() => encodePersistentRemapActionBytes({ kind: "mouse", buttonMask: 0 }));
});
