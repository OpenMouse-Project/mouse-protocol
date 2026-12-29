import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  A4TECH_R90_PLUS_CONFIG_PAGE,
  A4TECH_R90_PLUS_DEFAULT_REF_ADC,
  A4TECH_R90_PLUS_FAMILY,
  A4TECH_R90_PLUS_PAGE_WORDS,
  A4TECH_R90_PLUS_PROFILE_PAGE,
  A4TECH_R90_PLUS_PROFILE_WORDS,
  a4techBlockChecksums,
  a4techParseLegacyInfo,
  a4techR90PlusCpiCode,
  a4techR90PlusCpiFromCode,
  a4techR90PlusFlashWriteFrames,
  a4techR90PlusKeyResponseRequest,
  a4techR90PlusLookupCharge,
  a4techR90PlusLookupDischarge,
  A4TECH_OSCAR_MAGIC,
  A4TECH_OSCAR_OP,
  A4TECH_R90_PLUS_BUTTONS,
  a4techOscarActionFromLabel,
  a4techOscarDecodeImage,
  a4techOscarDecodeMacro,
  a4techOscarEncodeDelayWords,
  a4techOscarEncodeImage,
  a4techOscarEncodeMacro,
  a4techOscarImageWordLength,
  a4techOscarLabelFromSlot,
  a4techParseOscarBounds,
  a4techR90PlusButtonMappings,
  a4techR90PlusDefaultButtonMappings,
  a4techR90PlusParseBatteryReport,
  a4techR90PlusParseConfigPage,
  a4techR90PlusParseProfilePage,
  a4techR90PlusPatchConfigPage,
  a4techR90PlusPatchProfilePage,
  a4techR90PlusPollingCode,
  a4techR90PlusPollingRate,
  a4techR90PlusSensitivityRequest,
} from "./index.ts";

const factoryPages: Record<"0x1f" | "0x20", string[]> = JSON.parse(
  readFileSync(new URL("../../captures/a4tech-bloody-r90-plus/factory-reset.json", import.meta.url), "utf8"),
).pages;

function factoryWords(page: "0x1f" | "0x20"): number[] {
  return factoryPages[page].join(" ").split(" ").map((word) => parseInt(word, 16));
}

function factoryImage() {
  const words = factoryWords("0x20");
  return a4techOscarDecodeImage(words.slice(0, a4techOscarImageWordLength(words)!));
}

function shootSequences(words: readonly number[]): (number[] | string)[] {
  return words.slice(words[11]!, words[11]! + 22).map((word) => {
    if ((word & 0xc000) !== 0xc000) return [word];
    const start = word & 0x3fff;
    const end = words.indexOf(A4TECH_OSCAR_OP.MACRO_END, start);
    return start < words[11]! && end >= 0 && end < words[11]! ? words.slice(start, end + 1) : "lost";
  });
}

/** Reply to `0x1f` captured from a real Bloody R90 Plus (`09da:56dc`, 2.4 GHz receiver). */
const R90_PLUS_INFO_REPLY = Uint8Array.from([
  0x07, 0x1f, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x22, 0x40, 0x00, 0xd1, 0x00, 0x00, 0x00, 0x0f,
]);

/**
 * First 32 words of flash page `0x1f` captured from a real Bloody R90 Plus via
 * `0x25` unlock + `0x02` memory read (slots: 5000, 4500, 1600, 2000, 5000; 500 Hz).
 */
function capturedPage1fWords(): number[] {
  const words = new Array<number>(A4TECH_R90_PLUS_PAGE_WORDS).fill(0);
  words[0] = 0xa4a4;
  words[1] = 0xffff;
  words[2] = 0x041a;
  words[3] = 0x4ad1;
  words[4] = 0x0000;
  words[5] = 0x0000;
  words[6] = 0x0073;
  words[7] = 0x0073;
  words[9] = 0x0068;
  words[10] = 0x0068;
  words[12] = 0x0024;
  words[13] = 0x0024;
  words[15] = 0x002e;
  words[16] = 0x002e;
  words[18] = 0x0073;
  words[19] = 0x0073;
  words[30] = 0x0002;
  words[31] = 0x0043;
  words[36] = 0x0007;
  const tail = [1, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18];
  tail.forEach((val, idx) => {
    words[38 + idx] = val;
  });
  return words;
}

test("legacy 0x1f reply decodes the Bloody R90 Plus family and firmware", () => {
  assert.deepEqual(a4techParseLegacyInfo(R90_PLUS_INFO_REPLY), {
    flags: 0x22,
    family: A4TECH_R90_PLUS_FAMILY,
    firmware: 0xd1,
  });
});

test("Bloody R90 Plus CPI encoder matches measured flash codes and round-trips 100..5000", () => {
  assert.equal(a4techR90PlusCpiCode(1600), 0x24);
  assert.equal(a4techR90PlusCpiCode(2000), 0x2e);
  assert.equal(a4techR90PlusCpiCode(4500), 0x68);
  assert.equal(a4techR90PlusCpiCode(5000), 0x73);

  for (let dpi = 100; dpi <= 5000; dpi += 100) {
    assert.equal(a4techR90PlusCpiFromCode(a4techR90PlusCpiCode(dpi)), dpi);
  }
  assert.throws(() => a4techR90PlusCpiCode(50), RangeError);
  assert.throws(() => a4techR90PlusCpiCode(5100), RangeError);
});

test("Bloody R90 Plus polling rate codes map both ways for 125/250/500 Hz", () => {
  assert.equal(a4techR90PlusPollingRate(0x02), 500);
  assert.equal(a4techR90PlusPollingRate(0x04), 250);
  assert.equal(a4techR90PlusPollingRate(0x08), 125);
  assert.equal(a4techR90PlusPollingRate(0x01), null);
  assert.equal(a4techR90PlusPollingCode(500), 0x02);
  assert.equal(a4techR90PlusPollingCode(250), 0x04);
  assert.equal(a4techR90PlusPollingCode(125), 0x08);
  assert.equal(a4techR90PlusPollingCode(1000), null);
});

test("captured flash page 0x1f parses slots, polling rate, and verifies checksums", () => {
  const words = capturedPage1fWords();
  assert.deepEqual(a4techBlockChecksums(words), { sum: 0x041a, weighted: 0x4ad1 });

  const parsed = a4techR90PlusParseConfigPage(words);
  assert.equal(parsed.mode, 0);
  assert.equal(parsed.activeSlot, 0);
  assert.equal(parsed.pollingCode, 0x02);
  assert.deepEqual(
    parsed.slots.map((s) => a4techR90PlusCpiFromCode(s.x)),
    [5000, 4500, 1600, 2000, 5000],
  );
});

test("patching flash page 0x1f reproduces the exact captured 250 Hz and 125 Hz checksums", () => {
  const base = capturedPage1fWords();
  const at250 = a4techR90PlusPatchConfigPage(base, { pollingCode: 0x04 });
  assert.equal(at250[2], 0x041c);
  assert.equal(at250[3], 0x4b0d);

  const at125 = a4techR90PlusPatchConfigPage(base, { pollingCode: 0x08 });
  assert.equal(at125[2], 0x0420);
  assert.equal(at125[3], 0x4b85);

  const frames = a4techR90PlusFlashWriteFrames(A4TECH_R90_PLUS_CONFIG_PAGE, at250);
  assert.equal(frames.length, 8);
  assert.equal(frames[0]!.length, 72);
  assert.deepEqual([...frames[0]!.slice(0, 16)], [
    0x07, 0x2f, 0x79, 0x1f, 0x00, 0x80, 0x00, 0x00,
    0xff, 0xff, 0xff, 0xff, 0x1c, 0x04, 0x0d, 0x4b,
  ]);
});

test("live 0x0d sensitivity request matches the captured R90 Plus frame", () => {
  const body = a4techR90PlusSensitivityRequest(0x00, 0x00, 0x73, 0x73, 0x04);
  assert.deepEqual([...body], [0, 0, 0, 0, 0, 0, 0x00, 0x00, 0x73, 0x73, 0x00, 0x04]);
});

test("Bloody R90 Plus 0x0c live Key Response payload matches captured frames", () => {
  assert.deepEqual(
    [...a4techR90PlusKeyResponseRequest(5)],
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80, 0x05, 0x00],
  );
  assert.deepEqual(
    [...a4techR90PlusKeyResponseRequest(1)],
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80, 0x01, 0x00],
  );
  assert.throws(() => a4techR90PlusKeyResponseRequest(0), RangeError);
  assert.throws(() => a4techR90PlusKeyResponseRequest(19), RangeError);
});

test("Bloody R90 Plus profile page 0x20 parses, verifies checksums, patches debounce, and spans 37 flash chunks", () => {
  const words = new Array<number>(A4TECH_R90_PLUS_PROFILE_WORDS).fill(0);
  words[0] = 0xa4a4;
  words[1] = 0xffff;
  words[5] = 0x0040;
  words[6] = 1;
  words[589] = 0x0239;
  const initialChecksums = a4techBlockChecksums(words);
  words[2] = initialChecksums.sum;
  words[3] = initialChecksums.weighted;

  assert.deepEqual(a4techR90PlusParseProfilePage(words), { debounceMs: 1 });

  const patched = a4techR90PlusPatchProfilePage(words, 5);
  assert.equal(patched[0], 0xffff);
  assert.equal(patched[1], 0xffff);
  assert.equal(patched[6], 5);
  // Changing word 6 from 1 to 5 adds +4 to sum and +6*4 = +24 to weighted sum.
  assert.equal(patched[2], (initialChecksums.sum + 4) & 0xffff);
  assert.equal(patched[3], (initialChecksums.weighted + 24) & 0xffff);

  const frames = a4techR90PlusFlashWriteFrames(A4TECH_R90_PLUS_PROFILE_PAGE, patched);
  assert.equal(frames.length, 37);
  assert.deepEqual([...frames[0]!.slice(0, 8)], [0x07, 0x2f, 0x79, 0x20, 0x00, 0x80, 0x00, 0x00]);
  assert.deepEqual([...frames[16]!.slice(0, 8)], [0x07, 0x2f, 0x79, 0x21, 0x00, 0x80, 0x00, 0x00]);
  assert.deepEqual([...frames[36]!.slice(0, 8)], [0x07, 0x2f, 0x79, 0x22, 0x40, 0x80, 0x00, 0x00]);

  const corrupt = words.slice();
  corrupt[2] = (corrupt[2]! + 1) & 0xffff;
  assert.throws(() => a4techR90PlusParseProfilePage(corrupt), /checksum mismatch/);
});

test("Bloody R90 Plus 0x09 battery reports decode captured discharging, charging, and full frames", () => {
  // Captured discharging frame: 07 09 ff fb ff 7f 01 (factory=0x3ff, stable=1022, running=1023)
  const discharging = a4techR90PlusParseBatteryReport(
    Uint8Array.from([0x07, 0x09, 0xff, 0xfb, 0xff, 0x7f, 0x01]),
  );
  assert.ok(discharging);
  assert.equal(discharging.state, "Discharging");
  assert.equal(discharging.percent, 100);
  assert.equal(discharging.usbPlugged, false);
  assert.equal(discharging.chargeDone, true);
  assert.equal(discharging.factoryAdc, 0x3ff);
  assert.equal(discharging.refAdc, A4TECH_R90_PLUS_DEFAULT_REF_ADC);
  assert.equal(discharging.stableAdc, 1022);
  assert.equal(discharging.runningAdc, 1023);
  assert.equal(discharging.voltageMv, null);

  // Captured charging frame: 07 09 ff fb ff bf 01 (usbPlugged=1, chargeDone=0 -> capped at 99%)
  const charging = a4techR90PlusParseBatteryReport(
    Uint8Array.from([0x07, 0x09, 0xff, 0xfb, 0xff, 0xbf, 0x01]),
  );
  assert.ok(charging);
  assert.equal(charging.state, "Charging");
  assert.equal(charging.percent, 99);
  assert.equal(charging.usbPlugged, true);
  assert.equal(charging.chargeDone, false);

  // Full charge frame: usbPlugged=1, chargeDone=1 (0xc0)
  const full = a4techR90PlusParseBatteryReport(
    Uint8Array.from([0x07, 0x09, 0xff, 0xfb, 0xff, 0xff, 0x01]),
  );
  assert.ok(full);
  assert.equal(full.state, "Full");
  assert.equal(full.percent, 100);
});

test("Bloody R90 Plus battery LUT, calibrated factory ADC, 0x19 extended format, and filters work", () => {
  // Mid-discharge: runningAdc=880 at refAdc=976 -> ~3.7869 V -> ~48%
  const rawMid = (0x3ff | (880 << 10) | (880 << 20) | (0x40 << 24)) >>> 0;
  const mid = a4techR90PlusParseBatteryReport(
    Uint8Array.from([0x07, 0x09, rawMid & 0xff, (rawMid >>> 8) & 0xff, (rawMid >>> 16) & 0xff, (rawMid >>> 24) & 0xff, 0x01]),
  );
  assert.ok(mid);
  assert.equal(mid.state, "Discharging");
  assert.equal(mid.percent, a4techR90PlusLookupDischarge((880 / 976) * 4.2));
  assert.equal(mid.voltageMv, Math.round((880 / 976) * 4200));

  // Extended 0x19 format with calibrated factoryAdc=950, charging at runningAdc=900
  const ext = a4techR90PlusParseBatteryReport(
    Uint8Array.from([
      0x07, 0x19,
      950 & 0xff, ((950 >> 8) & 0x03) | (1 << 4),
      900 & 0xff, (900 >> 8) & 0x03,
      900 & 0xff, ((900 >> 8) & 0x03) | 0x80,
    ]),
  );
  assert.ok(ext);
  assert.equal(ext.refAdc, 950);
  assert.equal(ext.state, "Charging");
  assert.equal(ext.percent, a4techR90PlusLookupCharge((900 / 950) * 4.2));

  // Keyboard slot (dev=2) is ignored
  assert.equal(
    a4techR90PlusParseBatteryReport(Uint8Array.from([0x07, 0x09, 0xff, 0xfb, 0xff, 0x7f, 0x02])),
    null,
  );
  // Invalid USB charging voltage (< 3.3V) is ignored
  assert.equal(
    a4techR90PlusParseBatteryReport(Uint8Array.from([0x07, 0x09, 0xff, 0x03, 0x00, 0x80, 0x01])),
    null,
  );
  // Non-battery report types (e.g. 0x04 RF stats, 0x0b TWC wake) return null
  assert.equal(
    a4techR90PlusParseBatteryReport(Uint8Array.from([0x07, 0x0b, 0x14, 0x5a, 0xc0, 0x8e, 0x00])),
    null,
  );
});

test("Bloody R90 Plus parses 0x05 Oscar flash bounds from captured reply", () => {
  const reply = Uint8Array.from([
    0x07, 0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x01, 0x00, 0xe8, 0x03, 0x00, 0x1f, 0x00, 0x20,
    0x00, 0x27, 0x02, 0x14, 0xf0, 0x27, 0x38, 0x14,
  ]);
  assert.deepEqual(a4techParseOscarBounds(reply), { startAddr: 0x2000, endAddr: 0x2700 });
});

test("Bloody R90 Plus Oscar delay encoding splits seconds and milliseconds", () => {
  assert.deepEqual(a4techOscarEncodeDelayWords(0), []);
  assert.deepEqual(a4techOscarEncodeDelayWords(64), [0x2840]);
  assert.deepEqual(a4techOscarEncodeDelayWords(1000), [0x2701]);
  assert.deepEqual(a4techOscarEncodeDelayWords(1250), [0x2701, 0x28fa]);
  assert.deepEqual(a4techOscarEncodeDelayWords(256_005), [0x27ff, 0x2701, 0x2805]);
});

test("Bloody R90 Plus Oscar image round-trips button remaps and onboard macros", () => {
  const buttons = Array.from({ length: 24 }, () => ({ press: [] as number[], release: [] as number[] }));
  for (const def of A4TECH_R90_PLUS_BUTTONS) {
    buttons[def.index] = a4techOscarActionFromLabel(def.defaultAction)!;
  }
  buttons[3] = a4techOscarActionFromLabel("Volume Up")!;
  buttons[4] = a4techOscarActionFromLabel("F5")!;
  buttons[9] = a4techOscarActionFromLabel("Double Click")!;
  buttons[8] = a4techOscarEncodeMacro({
    name: "Burst",
    repeat: "hold",
    events: [
      { kind: "modifier", code: 0x01, press: true, delayMs: 10 },
      { kind: "key", code: 0x06, press: true, delayMs: 20 },
      { kind: "key", code: 0x06, press: false, delayMs: 10 },
      { kind: "modifier", code: 0x01, press: false, delayMs: 0 },
    ],
  });
  buttons[10] = a4techOscarEncodeMacro({
    name: "ToggleClick",
    repeat: "toggle",
    events: [
      { kind: "mouse", code: 0x01, press: true, delayMs: 50 },
      { kind: "mouse", code: 0x01, press: false, delayMs: 50 },
    ],
  });

  const encoded = a4techOscarEncodeImage({
    profileCount: 1,
    activeProfile: 0,
    options: 0x0040,
    debounceMs: 3,
    shootTable22: new Array(22).fill(A4TECH_OSCAR_OP.NULL),
    profiles: [{
      buttons,
      wheelDown: [A4TECH_OSCAR_OP.WHEEL_DOWN],
      wheelUp: [A4TECH_OSCAR_OP.WHEEL_UP],
      backlight: [0, 0],
    }],
  });

  assert.equal(encoded[0], 0xffff);
  assert.equal(encoded.length % 16, 0);
  encoded[0] = A4TECH_OSCAR_MAGIC;

  const exactLen = a4techOscarImageWordLength(encoded);
  assert.ok(exactLen !== null && exactLen <= encoded.length);
  const decoded = a4techOscarDecodeImage(encoded.slice(0, exactLen));
  assert.equal(decoded.debounceMs, 3);
  assert.equal(decoded.options, 0x0040);

  const mappings = a4techR90PlusButtonMappings(decoded);
  assert.equal(mappings["Left"], "Left Click");
  assert.equal(mappings["Back"], "Volume Up");
  assert.equal(mappings["Forward"], "F5");
  assert.equal(mappings["Button 1"], "Macro");
  assert.equal(mappings["Button N"], "Double Click");
  assert.equal(mappings["Button 3"], "Macro");

  const holdMacro = a4techOscarDecodeMacro(decoded.profiles[0]!.buttons[8]!, "Button 1");
  assert.ok(holdMacro);
  assert.equal(holdMacro.repeat, "hold");
  assert.equal(holdMacro.events.length, 4);
  assert.deepEqual(holdMacro.events[0], { kind: "modifier", code: 0x01, press: true, delayMs: 10 });
  assert.deepEqual(holdMacro.events[1], { kind: "key", code: 0x06, press: true, delayMs: 20 });

  const toggleMacro = a4techOscarDecodeMacro(decoded.profiles[0]!.buttons[10]!, "Button 3");
  assert.ok(toggleMacro);
  assert.equal(toggleMacro.repeat, "toggle");
  assert.deepEqual(toggleMacro.events, [
    { kind: "mouse", code: 0x01, press: true, delayMs: 50 },
    { kind: "mouse", code: 0x01, press: false, delayMs: 50 },
  ]);
  assert.equal(a4techOscarLabelFromSlot(decoded.profiles[0]!.buttons[9]!), "Double Click");
});

test("Bloody R90 Plus preserves SLED tail and w[13] pointer on real firmware layout", () => {
  const buttons = Array.from({ length: 24 }, () => ({ press: [] as number[], release: [] as number[] }));
  for (const def of A4TECH_R90_PLUS_BUTTONS) {
    buttons[def.index] = a4techOscarActionFromLabel(def.defaultAction)!;
  }
  const sledTail = Array.from({ length: 26 }, (_, i) => 0x0100 + i);
  const encoded = a4techOscarEncodeImage({
    profileCount: 1,
    activeProfile: 0,
    options: 0x0040,
    debounceMs: 1,
    shootTable22: new Array(22).fill(A4TECH_OSCAR_OP.NULL),
    profiles: [{
      buttons,
      wheelDown: [A4TECH_OSCAR_OP.WHEEL_DOWN],
      wheelUp: [A4TECH_OSCAR_OP.WHEEL_UP],
      backlight: [0, 0],
    }],
    sledTail,
    sledPointerOffset: 15,
  });
  encoded[0] = A4TECH_OSCAR_MAGIC;
  const len = a4techOscarImageWordLength(encoded);
  assert.equal(len, (encoded[13]! & 0xffff) + 11);
  const decoded = a4techOscarDecodeImage(encoded.slice(0, len!));
  assert.deepEqual(decoded.sledTail, sledTail);
  assert.equal(decoded.sledPointerOffset, 15);
});

test("the factory button image re-encodes to the same macros, shoot table, and profiles", () => {
  const words = factoryWords("0x20");
  const encoded = a4techOscarEncodeImage(factoryImage());
  assert.deepEqual(encoded.slice(16, words[7]), words.slice(16, words[7]));
  encoded[0] = A4TECH_OSCAR_MAGIC;
  const decoded = a4techOscarDecodeImage(encoded.slice(0, a4techOscarImageWordLength(encoded)!));
  assert.deepEqual(decoded.profiles, factoryImage().profiles);
});

test("the factory shoot mode macros survive remaps, macros, and a shrinking image", () => {
  const factory = shootSequences(factoryWords("0x20"));
  assert.deepEqual(factory.slice(1, 4).map((sequence) => sequence.length), [8, 12, 16]);

  const remapped = factoryImage();
  remapped.profiles[0]!.buttons[4] = a4techOscarActionFromLabel("Mute")!;
  assert.deepEqual(shootSequences(a4techOscarEncodeImage(remapped)), factory);

  const grown = factoryImage();
  grown.profiles[0]!.buttons[8] = a4techOscarEncodeMacro({
    name: "Grow",
    repeat: 5,
    events: [
      { kind: "key", code: 0x06, press: true, delayMs: 20 },
      { kind: "key", code: 0x06, press: false, delayMs: 20 },
    ],
  });
  const grownWords = a4techOscarEncodeImage(grown);
  assert.deepEqual(shootSequences(grownWords), factory);

  grownWords[0] = A4TECH_OSCAR_MAGIC;
  const shrunk = a4techOscarDecodeImage(grownWords.slice(0, a4techOscarImageWordLength(grownWords)!));
  shrunk.profiles[0]!.buttons[8] = a4techOscarActionFromLabel("Disabled")!;
  assert.deepEqual(shootSequences(a4techOscarEncodeImage(shrunk)), factory);
});

test("shoot table pointers without a macro are cleared instead of growing the image", () => {
  const words = factoryWords("0x20");
  const rootShoot = words[11]!;
  words[rootShoot + 2] = 0xc000 | rootShoot;
  words[rootShoot + 3] = 0xc000 | (rootShoot + 4);
  let { sum, weighted } = a4techBlockChecksums(words);
  words[2] = sum;
  words[3] = weighted;
  let image = a4techOscarDecodeImage(words.slice(0, a4techOscarImageWordLength(words)!));
  const lengths: number[] = [];
  for (const action of ["Mute", "Forward", "Mute"]) {
    image.profiles[0]!.buttons[4] = a4techOscarActionFromLabel(action)!;
    const encoded = a4techOscarEncodeImage(image);
    encoded[0] = A4TECH_OSCAR_MAGIC;
    lengths.push(encoded.length);
    assert.deepEqual(encoded.slice(encoded[11]! + 2, encoded[11]! + 4), [A4TECH_OSCAR_OP.NULL, A4TECH_OSCAR_OP.NULL]);
    image = a4techOscarDecodeImage(encoded.slice(0, a4techOscarImageWordLength(encoded)!));
  }
  assert.equal(lengths[2], lengths[0]);
  assert.ok(lengths[0]! <= 672);
});

test("the default button assignments match a factory reset", () => {
  assert.deepEqual(a4techR90PlusDefaultButtonMappings(), a4techR90PlusButtonMappings(factoryImage()));
});

test("a binding that only acts on release is not shown as disabled", () => {
  const { NULL, PROFILE_CYCLE } = A4TECH_OSCAR_OP;
  for (const press of [[], [NULL]]) {
    assert.notEqual(a4techOscarLabelFromSlot({ press, release: [PROFILE_CYCLE] }), "Disabled");
    for (const release of [[], [NULL]]) assert.equal(a4techOscarLabelFromSlot({ press, release }), "Disabled");
  }
});

test("a macro that starts with a wait is not decoded without it", () => {
  const key = [0x2104, 0x2004, A4TECH_OSCAR_OP.MACRO_END];
  assert.ok(a4techOscarDecodeMacro({ press: key, release: [] }, "A"));
  for (const wait of [0x2701, 0x2832]) assert.equal(a4techOscarDecodeMacro({ press: [wait, ...key], release: [] }, "A"), null);
});

test("a4techOscarDecodeMacro rejects slots with non-STOP release sequences", () => {
  const slot = {
    press: [0x2104, 0x2004, A4TECH_OSCAR_OP.MACRO_END],
    release: [0x2005, A4TECH_OSCAR_OP.MACRO_END],
  };
  assert.equal(a4techOscarDecodeMacro(slot, "Button 1"), null);
});

test("a4techOscarDecodeImage preserves macros longer than 1024 words", () => {
  const buttons = Array.from({ length: 24 }, () => ({ press: [] as number[], release: [] as number[] }));
  for (const def of A4TECH_R90_PLUS_BUTTONS) {
    buttons[def.index] = a4techOscarActionFromLabel(def.defaultAction)!;
  }
  const events = Array.from({ length: 550 }, (_, i) => ({
    kind: "key" as const,
    code: 0x04 + (Math.floor(i / 2) % 26),
    press: i % 2 === 0,
    delayMs: 10,
  }));
  const longSlot = a4techOscarEncodeMacro({ name: "Long", repeat: 1, events });
  assert.ok(longSlot.press.length > 1025);
  buttons[8] = longSlot;

  const encoded = a4techOscarEncodeImage({
    profileCount: 1,
    activeProfile: 0,
    options: 0x0040,
    debounceMs: 1,
    shootTable22: new Array(22).fill(A4TECH_OSCAR_OP.NULL),
    profiles: [{
      buttons,
      wheelDown: [A4TECH_OSCAR_OP.WHEEL_DOWN],
      wheelUp: [A4TECH_OSCAR_OP.WHEEL_UP],
      backlight: [0, 0],
    }],
  });
  encoded[0] = A4TECH_OSCAR_MAGIC;
  const len = a4techOscarImageWordLength(encoded)!;
  const decoded = a4techOscarDecodeImage(encoded.slice(0, len));
  const roundTripped = a4techOscarDecodeMacro(decoded.profiles[0]!.buttons[8]!, "Button 1");
  assert.ok(roundTripped);
  assert.equal(roundTripped.events.length, 550);
});

test("a4techR90PlusParseConfigPage rejects invalid header marker and checksum mismatch", () => {
  const badHeader = capturedPage1fWords();
  badHeader[0] = 0xffff;
  assert.throws(() => a4techR90PlusParseConfigPage(badHeader), /config page header/i);

  const badChecksum = capturedPage1fWords();
  badChecksum[31] = (badChecksum[31]! ^ 0x0001) & 0xffff;
  assert.throws(() => a4techR90PlusParseConfigPage(badChecksum), /checksum mismatch/i);
});

test("a4techOscarEncodeDelayWords rejects absurdly large delays", () => {
  assert.throws(() => a4techOscarEncodeDelayWords(1e12), RangeError);
  assert.throws(() => a4techOscarEncodeDelayWords(2 ** 61), RangeError);
});

test("a4techOscarDecodeMacro factors exact periodic repeats on cold read", () => {
  const events = [
    { kind: "key" as const, code: 0x04, press: true, delayMs: 15 },
    { kind: "key" as const, code: 0x04, press: false, delayMs: 15 },
  ];
  const slot = a4techOscarEncodeMacro({ name: "Burst", repeat: 3, events });
  const decoded = a4techOscarDecodeMacro(slot, "Button 1");
  assert.ok(decoded);
  assert.equal(decoded.repeat, 3);
  assert.deepEqual(decoded.events, events);
});

test("a4techOscarDecodeImage and EncodeImage preserve kbTable entries and relocate SLED offsets on resize", () => {
  const buttons = Array.from({ length: 24 }, () => ({ press: [] as number[], release: [] as number[] }));
  for (const def of A4TECH_R90_PLUS_BUTTONS) {
    buttons[def.index] = a4techOscarActionFromLabel(def.defaultAction)!;
  }
  const kbTable = Array.from({ length: 324 }, () => [] as number[]);
  kbTable[5] = [0x2104, 0x2004, A4TECH_OSCAR_OP.MACRO_END];

  // Build an initial image with a 26-word SLED tail whose word at index 23 (rootSled + 8) points to tailStart + 3.
  const baseImage = {
    profileCount: 1,
    activeProfile: 0,
    options: 0x0040,
    debounceMs: 1,
    shootTable22: new Array(22).fill(A4TECH_OSCAR_OP.NULL),
    profiles: [{
      buttons,
      wheelDown: [A4TECH_OSCAR_OP.WHEEL_DOWN],
      wheelUp: [A4TECH_OSCAR_OP.WHEEL_UP],
      backlight: [0, 0] as [number, number],
      kbTable,
    }],
  };
  const firstEncoded = a4techOscarEncodeImage(baseImage);
  firstEncoded[0] = A4TECH_OSCAR_MAGIC;
  const origTailStart = (firstEncoded[9]! & 0xffff) + 1;
  const sledTail = new Array<number>(26).fill(0);
  sledTail[23] = origTailStart + 3;

  const withSled = a4techOscarEncodeImage({
    ...baseImage,
    sledTail,
    sledPointerOffset: 15,
    sledOrigin: origTailStart,
  });
  withSled[0] = A4TECH_OSCAR_MAGIC;
  const decoded = a4techOscarDecodeImage(withSled.slice(0, a4techOscarImageWordLength(withSled)!));
  assert.deepEqual(decoded.profiles[0]!.kbTable?.[5], [0x2104, 0x2004, A4TECH_OSCAR_OP.MACRO_END]);

  // Grow the image by adding a macro on Button 1 and verify both kbTable and SLED descriptor pointer relocate.
  decoded.profiles[0]!.buttons[8] = a4techOscarEncodeMacro({
    name: "Grow",
    repeat: 1,
    events: [
      { kind: "key", code: 0x06, press: true, delayMs: 20 },
      { kind: "key", code: 0x06, press: false, delayMs: 0 },
    ],
  });
  const grown = a4techOscarEncodeImage(decoded);
  grown[0] = A4TECH_OSCAR_MAGIC;
  const newTailStart = (grown[9]! & 0xffff) + 1;
  assert.ok(newTailStart > origTailStart);
  assert.equal(grown[newTailStart + 23], newTailStart + 3);
  const grownDecoded = a4techOscarDecodeImage(grown.slice(0, a4techOscarImageWordLength(grown)!));
  assert.deepEqual(grownDecoded.profiles[0]!.kbTable?.[5], [0x2104, 0x2004, A4TECH_OSCAR_OP.MACRO_END]);
});
