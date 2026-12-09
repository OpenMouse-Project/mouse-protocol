import assert from "node:assert/strict";
import test from "node:test";

import {
  RAZER_BUTTON_LAYOUTS,
  RAZER_EXTENDED_KEY_MODIFIERS,
  RAZER_MOUSE_ACTION_BUTTON,
  RAZER_PHYSICAL_BUTTON_ID,
  RAZER_SYSTEM_POWER_ACTION,
  decodeRazerProfileList,
  decodeRazerScrollAcceleration,
  decodeRazerScrollMode,
  decodeRazerScrollSmartReel,
  razerBuildButtonReadCommand,
  razerBuildButtonWriteCommand,
  razerDecodeAction,
  razerDecodeMacroOperations,
  razerEncodeAction,
  razerEncodeMacroOperations,
  razerFormatAction,
  razerReadScrollAccelerationCommand,
  razerReadScrollModeCommand,
  razerReadScrollSmartReelCommand,
  razerSetScrollAccelerationCommand,
  razerSetScrollModeCommand,
  razerSetScrollSmartReelCommand,
  type RazerButtonAction,
  type RazerMacroOperation,
} from "./buttons.js";
import { RAZER_HYPERSHIFT_LAYER, RAZER_STANDARD_LAYER } from "./codec.js";

test("matches documented razerqdhid wire examples byte-for-byte", () => {
  // Bind wheel tilt left (0x34) in profile 1 (standard) to Ctrl+C (0x02 0x02 0x01 0x06)
  const copyCmd = razerBuildButtonWriteCommand(
    RAZER_PHYSICAL_BUTTON_ID.tiltLeft,
    { kind: "keyboard", mods: RAZER_EXTENDED_KEY_MODIFIERS.leftCtrl, usage: 0x06 },
    { profile: 1, layer: RAZER_STANDARD_LAYER },
  );
  assert.deepEqual(copyCmd.args, [0x01, 0x34, 0x00, 0x02, 0x02, 0x01, 0x06, 0x00, 0x00, 0x00]);

  // Bind left button (0x01) in Hypershift layer (1) to Right Click (0x01 0x01 0x02)
  const hsLeft = razerBuildButtonWriteCommand(
    RAZER_PHYSICAL_BUTTON_ID.leftClick,
    { kind: "mouse", button: RAZER_MOUSE_ACTION_BUTTON.rightClick },
    { profile: 1, layer: RAZER_HYPERSHIFT_LAYER },
  );
  assert.deepEqual(hsLeft.args, [0x01, 0x01, 0x01, 0x01, 0x01, 0x02, 0x00, 0x00, 0x00, 0x00]);

  // Direct profile (0), tilt left turbo scroll up at 100 ms interval
  const turbo = razerBuildButtonWriteCommand(
    RAZER_PHYSICAL_BUTTON_ID.tiltLeft,
    { kind: "mouseTurbo", button: RAZER_MOUSE_ACTION_BUTTON.scrollUp, intervalMs: 100 },
    { profile: 0, layer: RAZER_STANDARD_LAYER },
  );
  assert.deepEqual(turbo.args, [0x00, 0x34, 0x00, 0x0e, 0x03, 0x09, 0x00, 0x64, 0x00, 0x00]);
});

test("round-trips every Razer button action category through encode, decode and format", () => {
  const actions: Array<{ action: RazerButtonAction; label: string }> = [
    { action: { kind: "disabled" }, label: "Disabled" },
    { action: { kind: "mouse", button: RAZER_MOUSE_ACTION_BUTTON.middleClick }, label: "Middle Click" },
    { action: { kind: "mouseDoubleClick", button: RAZER_MOUSE_ACTION_BUTTON.leftClick }, label: "Double Left Click" },
    { action: { kind: "mouseTurbo", button: RAZER_MOUSE_ACTION_BUTTON.leftClick, intervalMs: 50 }, label: "Left Click Turbo (50 ms)" },
    { action: { kind: "keyboard", mods: RAZER_EXTENDED_KEY_MODIFIERS.leftCtrl | RAZER_EXTENDED_KEY_MODIFIERS.rightShift, usage: 0x19 }, label: "RShift+Ctrl+V" },
    { action: { kind: "keyboardTurbo", mods: 0, usage: 0x2c, intervalMs: 120 }, label: "Space Turbo (120 ms)" },
    { action: { kind: "systemPower", action: RAZER_SYSTEM_POWER_ACTION.sleep }, label: "Sleep" },
    { action: { kind: "consumer", usage: 0x00e9 }, label: "Volume Up" },
    { action: { kind: "dpiStep", op: "cycleUp" }, label: "DPI Up Wrap" },
    { action: { kind: "dpiStage", stage: 3 }, label: "DPI Stage 3" },
    { action: { kind: "dpiClutch", x: 400, y: 400 }, label: "DPI Clutch (400)" },
    { action: { kind: "profileStep", op: "cycleNext" }, label: "Cycle Profile Up" },
    { action: { kind: "profileSelect", profile: 2 }, label: "Profile 2" },
    { action: { kind: "hypershift" }, label: "Hypershift" },
    { action: { kind: "scrollModeSwitch" }, label: "Scroll Mode Switch" },
    { action: { kind: "macroFixed", macroId: 7, repeats: 3 }, label: "Macro #7 (×3)" },
    { action: { kind: "macroHold", macroId: 12 }, label: "Macro #12 (hold)" },
    { action: { kind: "macroToggle", macroId: 13 }, label: "Macro #13 (toggle)" },
    { action: { kind: "macroSequence", macroId: 14 }, label: "Macro #14 (sequence)" },
  ];

  for (const { action, label } of actions) {
    const encoded = razerEncodeAction(action);
    const decoded = razerDecodeAction([0x01, 0x04, 0x00, ...encoded]);
    assert.deepEqual(decoded, action);
    assert.equal(razerFormatAction(decoded), label);
  }
});

test("refuses reassigning Left Click on the Standard layer while allowing Hypershift", () => {
  assert.throws(() =>
    razerBuildButtonWriteCommand(
      RAZER_PHYSICAL_BUTTON_ID.leftClick,
      { kind: "disabled" },
      { layer: RAZER_STANDARD_LAYER },
    ),
  );
  assert.doesNotThrow(() =>
    razerBuildButtonWriteCommand(
      RAZER_PHYSICAL_BUTTON_ID.leftClick,
      { kind: "mouse", button: RAZER_MOUSE_ACTION_BUTTON.leftClick },
      { layer: RAZER_STANDARD_LAYER },
    ),
  );
  assert.deepEqual(
    razerBuildButtonReadCommand(RAZER_PHYSICAL_BUTTON_ID.sniperClutch, { profile: 2, layer: 1 }).args,
    [0x02, 0x0f, 0x01],
  );
  assert.equal(RAZER_BUTTON_LAYOUTS.basiliskV3.length, 13);
  assert.equal(RAZER_BUTTON_LAYOUTS.naga12.length, 21);
});

test("encodes and decodes OpenRazer HyperScroll wheel commands and profile lists", () => {
  assert.deepEqual(razerReadScrollModeCommand(), { commandClass: 0x02, commandId: 0x94, dataSize: 0x02, args: [0x01] });
  assert.deepEqual(razerSetScrollModeCommand("Free-spin"), { commandClass: 0x02, commandId: 0x14, dataSize: 0x02, args: [0x01, 0x01] });
  assert.equal(decodeRazerScrollMode([0x01, 0x00]), "Tactile");
  assert.equal(decodeRazerScrollMode([0x01, 0x01]), "Free-spin");
  assert.equal(decodeRazerScrollMode([0x01, 0x02]), "Precision tactile");

  assert.deepEqual(razerReadScrollAccelerationCommand(), { commandClass: 0x02, commandId: 0x96, dataSize: 0x02, args: [0x01] });
  assert.deepEqual(razerSetScrollAccelerationCommand(true), { commandClass: 0x02, commandId: 0x16, dataSize: 0x02, args: [0x01, 0x01] });
  assert.equal(decodeRazerScrollAcceleration([0x01, 0x01]), true);

  assert.deepEqual(razerReadScrollSmartReelCommand(), { commandClass: 0x02, commandId: 0x97, dataSize: 0x02, args: [0x01] });
  assert.deepEqual(razerSetScrollSmartReelCommand(false), { commandClass: 0x02, commandId: 0x17, dataSize: 0x02, args: [0x01, 0x00] });
  assert.equal(decodeRazerScrollSmartReel([0x01, 0x00]), false);

  assert.deepEqual(decodeRazerProfileList([0x05, 0x01, 0x02, 0x04, 0x00, 0x00], 3), {
    totalSlots: 5,
    enabledProfiles: [1, 2, 4],
  });
});

test("encodes and decodes Razer flash macro operation streams", () => {
  const ops: RazerMacroOperation[] = [
    { kind: "keyDown", usage: 0x04 },
    { kind: "delay", ms: 25 },
    { kind: "keyUp", usage: 0x04 },
    { kind: "delay", ms: 500 },
    { kind: "mouseButtons", mask: 0x01 },
    { kind: "mouseButtons", mask: 0x00 },
    { kind: "mouseWheel", delta: -1 },
    { kind: "consumer", usage: 0x00e9 },
  ];
  const bytes = razerEncodeMacroOperations(ops);
  assert.deepEqual([...bytes], [
    0x01, 0x04,
    0x11, 0x19,
    0x03, 0x04,
    0x12, 0x01, 0xf4,
    0x08, 0x01,
    0x08, 0x00,
    0x0a, 0xff,
    0x05, 0x00, 0xe9,
  ]);
  assert.deepEqual(razerDecodeMacroOperations(bytes), ops);
});
