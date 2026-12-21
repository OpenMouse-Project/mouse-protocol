import assert from "node:assert/strict";
import test from "node:test";

import {
  WLMOUSE_BEAST_X_V2_SCREEN,
  WLMOUSE_BUTTON_ACTION_TYPE,
  WLMOUSE_BUTTON_ID,
  WLMOUSE_CONSUMER_KEY,
  WLMOUSE_LOD_HEIGHTS_MM,
  WLMOUSE_LOD_MODE,
  wlmouseBindingToLabel,
  wlmouseDecodeBhop,
  wlmouseDecodeButtonBinding,
  wlmouseDecodeDongleDefaultScreen,
  wlmouseDecodeDpiColors,
  wlmouseDecodeDynamicDpi,
  wlmouseDecodeLodMm,
  wlmouseDecodeLodMode,
  wlmouseDecodeMacroEvents,
  wlmouseDecodeSensorPosition,
  wlmouseDetectImageFormat,
  wlmouseEncodeBhop,
  wlmouseEncodeButtonBinding,
  wlmouseEncodeDongleImagePackets,
  wlmouseEncodeDpiColors,
  wlmouseEncodeDynamicDpi,
  wlmouseEncodeLodMm,
  wlmouseEncodeMacroEvents,
  wlmouseEncodeSensorPosition,
  wlmouseLabelToBinding,
  type WLMouseMacroEvent,
} from "./beast-x-v2.ts";

test("LOD mm encoding round-trips every 0.1 mm step from 0.7 to 2.0", () => {
  assert.equal(wlmouseEncodeLodMm(0.7), 0x87);
  assert.equal(wlmouseEncodeLodMm(0.8), 0x88);
  assert.equal(wlmouseEncodeLodMm(0.9), 0x89);
  assert.equal(wlmouseEncodeLodMm(1.0), 0x01);
  assert.equal(wlmouseEncodeLodMm(1.1), 0x11);
  assert.equal(wlmouseEncodeLodMm(1.5), 0x15);
  assert.equal(wlmouseEncodeLodMm(1.9), 0x19);
  assert.equal(wlmouseEncodeLodMm(2.0), 0x02);

  for (const mm of WLMOUSE_LOD_HEIGHTS_MM) {
    assert.equal(wlmouseDecodeLodMm(wlmouseEncodeLodMm(mm)), mm);
  }
  assert.equal(wlmouseDecodeLodMode(WLMOUSE_LOD_MODE.precise), "precise");
  assert.equal(wlmouseDecodeLodMode(WLMOUSE_LOD_MODE.standard), "standard");
  assert.throws(() => wlmouseEncodeLodMm(0.6));
  assert.throws(() => wlmouseEncodeLodMm(2.1));
});

test("BHop wheel settings encode and decode cleanly", () => {
  const encoded = wlmouseEncodeBhop({ enabled: true, direction: "up", windowMs: 200 });
  assert.deepEqual(encoded, [2, 0, 0x00, 0xc8]);
  assert.deepEqual(wlmouseDecodeBhop(new Uint8Array([1, ...encoded])), {
    enabled: true,
    direction: "up",
    windowMs: 200,
  });

  const off = wlmouseEncodeBhop({ enabled: false, direction: "down", windowMs: 500 });
  assert.deepEqual(off, [0, 0, 0x01, 0xf4]);
  assert.deepEqual(wlmouseDecodeBhop(new Uint8Array([1, ...off])), {
    enabled: false,
    direction: "both",
    windowMs: 500,
  });
  assert.throws(() => wlmouseEncodeBhop({ enabled: true, direction: "both", windowMs: 751 }));
});

test("Sensor position encodes Y then X as signed bytes (-5..5)", () => {
  const encoded = wlmouseEncodeSensorPosition(-3, 4);
  assert.deepEqual(encoded, [4, 0xfd]);
  assert.deepEqual(wlmouseDecodeSensorPosition(new Uint8Array([1, ...encoded])), { x: -3, y: 4 });
  assert.throws(() => wlmouseEncodeSensorPosition(6, 0));
  assert.throws(() => wlmouseEncodeSensorPosition(0, -6));
});

test("Dynamic DPI curve encodes and decodes speed/ratio points", () => {
  const curve = {
    enabled: true,
    points: [
      { speed: 0, ratio: 1.0 },
      { speed: 20, ratio: 2.62 },
      { speed: 40, ratio: 4.8 },
    ],
  };
  const encoded = wlmouseEncodeDynamicDpi(curve);
  // Payload returned by getAdaptiveDPICurve has [profile, enabled, 0, 0, 0, count, ...points]
  const reply = new Uint8Array([1, encoded[0]!, 0, 0, 0, encoded[2]!, ...encoded.slice(3)]);
  assert.deepEqual(wlmouseDecodeDynamicDpi(reply), curve);
  assert.throws(() => wlmouseEncodeDynamicDpi({ enabled: true, points: [{ speed: 251, ratio: 1 }] }));
  assert.throws(() => wlmouseEncodeDynamicDpi({ enabled: true, points: [{ speed: 10, ratio: 9 }] }));
});

test("DPI stage colors encode and decode 6 hex colors", () => {
  const colors = ["#ff0000", "#0000ff", "#00ff00", "#ffff00", "#00ffff", "#ff00ff"];
  const bytes = wlmouseEncodeDpiColors(colors);
  assert.equal(bytes.length, 18);
  assert.deepEqual(wlmouseDecodeDpiColors(new Uint8Array([1, ...bytes])), colors);
});

test("Button bindings round-trip mouse, keyboard, media, DPI lock, and macros", () => {
  const labelBinding = wlmouseLabelToBinding("Play/Pause");
  assert.deepEqual(labelBinding, { type: "consumer", usage: WLMOUSE_CONSUMER_KEY.playPause });
  assert.equal(wlmouseBindingToLabel(labelBinding), "Play/Pause");

  const encoded = wlmouseEncodeButtonBinding({ type: "dpiLock", dpi: 400, dpiY: 800 });
  assert.equal(encoded.actionType, WLMOUSE_BUTTON_ACTION_TYPE.dpi);
  const decoded = wlmouseDecodeButtonBinding(new Uint8Array([1, WLMOUSE_BUTTON_ID.Back, 0, encoded.actionType, encoded.data.length, ...encoded.data]));
  assert.deepEqual(decoded, { type: "dpiLock", dpi: 400, dpiY: 800 });

  const macroEnc = wlmouseEncodeButtonBinding({ type: "macro", mode: "times", macroId: 2, times: 3 });
  const macroDec = wlmouseDecodeButtonBinding(new Uint8Array([1, WLMOUSE_BUTTON_ID.Forward, 0, macroEnc.actionType, macroEnc.data.length, ...macroEnc.data]));
  assert.deepEqual(macroDec, { type: "macro", mode: "times", macroId: 2, times: 3 });

  const clampedMacro = wlmouseEncodeButtonBinding({ type: "macro", mode: "times", macroId: 1, times: 300 });
  assert.equal(clampedMacro.data[2], 255);
});

test("Macro events encode and decode keys, modifiers, mouse buttons, scroll, and delays", () => {
  const events: WLMouseMacroEvent[] = [
    { type: "keyDown", keyCode: 0x01, modifier: true },
    { type: "keyDown", keyCode: 0x06 },
    { type: "delay", ms: 50 },
    { type: "keyUp", keyCode: 0x06 },
    { type: "keyUp", keyCode: 0x01, modifier: true },
    { type: "mouseDown", button: "Left" },
    { type: "delay", ms: 300 },
    { type: "mouseUp", button: "Left" },
    { type: "scroll", direction: "down" },
  ];
  const encoded = wlmouseEncodeMacroEvents(events);
  assert.deepEqual(wlmouseDecodeMacroEvents(encoded), events);
});

test("Dongle screen image detection and 512-byte vs 64-byte packetization", () => {
  assert.equal(wlmouseDetectImageFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38])), "gif");
  assert.equal(wlmouseDetectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "jpeg");
  assert.equal(wlmouseDetectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), "png");
  assert.equal(wlmouseDecodeDongleDefaultScreen(1), "mouse-stats");
  assert.equal(wlmouseDecodeDongleDefaultScreen(2), "usb-monitor");
  assert.equal(wlmouseDecodeDongleDefaultScreen(3), "media");

  const payload = new Uint8Array(600);
  payload.fill(0xab);
  const packets512 = wlmouseEncodeDongleImagePackets({
    width: WLMOUSE_BEAST_X_V2_SCREEN.width,
    height: WLMOUSE_BEAST_X_V2_SCREEN.height,
    format: "gif",
    data: payload,
  }, true);
  // 1 header packet + ceil(600 / 496) = 2 data packets = 3 packets
  assert.equal(packets512.length, 3);
  assert.equal(packets512[0]!.length, 512);
  assert.equal(packets512[0]![4], 0x05);
  assert.equal(packets512[0]![18], 4); // gif
  // Data packet 1 offset = 9, packet 2 offset = 9 + 496 = 505
  assert.equal(packets512[1]![9], 9);
  assert.equal((packets512[2]![8]! << 8) | packets512[2]![9]!, 505);

  const packets64 = wlmouseEncodeDongleImagePackets({
    width: 320,
    height: 170,
    format: "jpeg",
    data: new Uint8Array(50),
  }, false);
  // 1 header + ceil(50 / 32) = 2 data packets = 3 packets
  assert.equal(packets64.length, 3);
  assert.equal(packets64[0]!.length, 64);
});
