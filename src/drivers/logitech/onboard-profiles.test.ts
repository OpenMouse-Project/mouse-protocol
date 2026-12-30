import assert from "node:assert/strict";
import test from "node:test";

import {
  describeOffset,
  applyCrc,
  decodeOnboardButtonBinding,
  decodeOnboardProfile,
  parseDirectory,
  parseProfilesInfo,
  profileCrc,
  reproduceProfile,
  setDirectoryEnabled,
  storedCrc,
  capabilitiesForFormat,
  clampBunnyHopMs,
  clampDpi,
  decodeLiftOffLevel,
  describeProfileFormat,
  dpiStageCapabilitiesForOptions,
  isProfileWritable,
  isLodWritableForProduct,
  encodeDpiStages,
  encodeButtonAssignment,
  encodeMacroButtonAssignment,
  macroJumpTargets,
  macroSectorOf,
  encodeMacroSector,
  encodeProfileName,
  decodeAnalogButtons,
  encodeAnalogButtons,
  encodeReportRate,
  factoryDirectoryForFormat,
  factoryProfileForFormat,
  isBlankDirectory,
  supportsFactoryReset,
  supportsOnboardMacros,
  supportsProfileWriteProbe,
  reportRateCapabilitiesFor,
  reportRatesFor,
  reportRatesForDevice,
  validateBunnyHoppingMs,
  validateProfileName,
  validateReportRate,
  PROFILE_NAME_MAX_CHARS,
  validateDpiStagePlan,
  layoutForFormat,
} from "./onboard-profiles.ts";

function bytes(hex: string): Uint8Array {
  return new Uint8Array(hex.trim().split(/\s+/).map((byte) => parseInt(byte, 16)));
}

/** getOnboardProfilesInfo reply from a Pro X Superlight 2 (3-byte header + payload). */
const INFO_REPLY = bytes("01 0d 00  01 07 01 05 01 05 10 00 ff 0a 04 00 00");

/** Directory sector 0x0000: five profiles, only sector 3 enabled. */
const DIRECTORY = bytes(`
  00 01 00 ff 00 02 00 ff 00 03 01 ff 00 04 00 ff
  00 05 00 ff ff ff ff ff ff ff ff ff ff ff ff ff
`);

/**
 * Profile sector 3, the configured profile: named "myp", a single 1600 DPI
 * stage, G-Shift bindings populated. 255 bytes, CRC 0x20c7.
 */
const SECTOR_3 = bytes(`
  03 03 00 00 40 06 40 06 02 00 00 00 00 00 00 00
  00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
  00 ff 00 ff ff 00 ff ff ff ff ff ff 3c 00 2c 01
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  6d 00 79 00 70 00 00 00 00 00 00 00 00 00 00 00
  00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
  00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
  03 00 00 00 00 00 1f 40 00 00 00 03 00 00 00 00
  00 1f 40 00 00 00 03 00 00 00 00 00 1f 40 32 00
  00 03 00 00 00 00 00 1f 40 32 00 00 03 20 c7
`);

/**
 * Profile sector 1 from a real PRO X 2 and PRO X 3 Superstrike (format 8; the
 * two are byte-identical in every captured position), reconstructed
 * from a user diagnostic's raw 0x0E/0x55 memory reads. Five DPI stages -
 * 800/1200/1600/2400/3200, all X=Y linked, lift-off byte 2 ("Medium") on
 * every stage. First hardware confirmation of format 8's DPI table layout
 * and lift-off range; see the capabilitiesForFormat(8) comment. Seven bytes
 * (0x1d-0x1f, 0xdc-0xdf) are missing from the diagnostic log, which drops
 * trailing zero bytes from a reply; they are zeros, and the sector's stored
 * CRC only matches with them filled that way (see the CRC test below).
 */
const SECTOR_1_SUPERSTRIKE = bytes(`
  03 03 00 00 20 03 20 03 02 b0 04 b0 04 02 40 06
  40 06 02 60 09 60 09 02 80 0c 80 0c 02 00 00 00
  00 ff 00 ff ff ff 14 08 0c 14 08 0c 3c 00 2c 01
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  03 00 00 00 00 00 1f 40 00 00 00 03 00 00 00 00
  00 1f 40 00 00 00 03 00 00 00 00 00 1f 40 32 00
  00 03 00 00 00 00 00 1f 40 32 00 00 03 2a 38
`);

/** An untouched factory profile: no name, five default DPI stages. CRC 0x84db. */
const SECTOR_2 = bytes(`
  03 03 00 00 20 03 20 03 02 b0 04 b0 04 02 40 06
  40 06 02 60 09 60 09 02 80 0c 80 0c 02 00 00 00
  00 ff 00 ff ff ff ff ff ff ff ff ff 3c 00 2c 01
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  03 00 00 00 00 00 1f 40 00 00 00 03 00 00 00 00
  00 1f 40 00 00 00 03 00 00 00 00 00 1f 40 32 00
  00 03 00 00 00 00 00 1f 40 32 00 00 03 84 db
`);

/** G402 format-1 sector captured by OpenMouse; remaining bytes are erased. */
const G402_SECTOR = (() => {
  const sector = new Uint8Array(1024).fill(0xff);
  sector.set(bytes(`
    01 02 00 a4 01 48 03 3c 06 78 0c 00 00 ff ff ff
    ff 00 ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
    80 01 00 10 90 07 ff ff 90 04 ff ff 90 03 ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    01 01 01 ff ff ff 00 00 00 02 00 00 00 00 00 df
    00 08 e1 d2 00 08 15 d3 00 08 01 00 00 02 00 00
    00 00 14 df 00 08 25 d3 00 08 2d d3 00 08 03 00
    00 02 00 00 00 00 28 df 00 08 51 d3 00 08 59 d3
    00 08 05 00 00 03 00 00 00 00 3c df 00 08 67 d3
    00 08 93 d3 00 08 7d d3 00 08 c1 00 00 02 00 ff
  `), 0);
  sector.set([0x4e, 0xba], sector.length - 2);
  return sector;
})();

/** Three format-2 profiles captured read-only from a G502 (PID 0xc332). */
const G502_SECTORS = [
  bytes(`
    01 00 00 a4 06 00 00 00 00 00 00 00 00 ff ff ff
    ff 00 08 00 ff ff ff ff ff ff ff ff ff ff ff ff
    80 01 00 01 80 01 00 02 80 01 00 04 90 00 00 00
    90 00 00 00 90 00 00 00 80 02 00 09 80 02 00 0b
    90 00 00 00 90 02 00 00 80 02 00 20 ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    80 01 00 01 80 01 00 02 80 01 00 04 90 00 00 00
    90 00 00 00 90 00 00 00 80 02 00 09 80 02 00 0b
    90 00 00 00 90 02 00 00 80 02 00 20 ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    50 00 52 00 4f 00 46 00 49 00 4c 00 45 00 5f 00
    4e 00 41 00 4d 00 45 00 5f 00 44 00 45 00 46 00
    41 00 55 00 4c 00 54 00 00 00 00 00 00 00 00 00
    03 00 00 00 00 00 1f 40 64 00 00 03 00 00 00 00
    00 1f 40 64 00 00 ff ff ff ff ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff 40 f7
  `),
  bytes(`
    01 00 00 46 05 00 00 00 00 00 00 00 00 ff ff ff
    ff 00 22 00 ff ff ff ff ff ff ff ff ff ff ff ff
    80 01 00 01 80 01 00 02 80 01 00 04 90 00 00 00
    90 00 00 00 90 00 00 00 80 02 00 09 80 02 00 0b
    90 00 00 00 90 02 00 00 80 02 00 20 ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    80 01 00 01 80 01 00 02 80 01 00 04 90 00 00 00
    90 00 00 00 90 00 00 00 80 02 00 09 80 02 00 0b
    90 00 00 00 90 02 00 00 80 02 00 20 ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    50 00 52 00 4f 00 46 00 49 00 4c 00 45 00 5f 00
    4e 00 41 00 4d 00 45 00 5f 00 44 00 45 00 46 00
    41 00 55 00 4c 00 54 00 00 00 00 00 00 00 00 00
    03 00 00 00 00 00 1f 40 64 00 00 03 00 00 00 00
    00 1f 40 64 00 00 ff ff ff ff ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff 00 ff 11 38
  `),
  bytes(`
    02 00 00 60 09 00 00 00 00 00 00 00 00 ff ff ff
    ff 00 03 00 ff ff ff ff ff ff ff ff ff ff ff ff
    80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
    80 01 00 10 90 0b ff ff 80 02 01 06 80 02 01 19
    90 00 00 00 90 02 ff ff 90 01 ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    80 01 00 01 80 01 00 02 80 02 01 17 80 02 01 3d
    80 02 03 17 ff ff ff ff 80 02 01 1b 80 02 01 1d
    80 02 01 27 80 02 01 2b 80 02 03 2b ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
    50 00 72 00 6f 00 66 00 69 00 6c 00 65 00 20 00
    33 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
    00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
    01 ff ff ff 00 00 00 00 00 00 00 01 ff ff ff 00
    00 00 00 00 00 00 ff ff ff ff ff ff ff ff ff ff
    ff ff ff ff ff ff ff ff ff ff ff ff ff ff 3f c6
  `),
];

const G502_INFO_REPLY = bytes("ff 0e 05 01 02 01 03 03 0b 10 01 00 0a 01 00 00 00 00 00");
const G502_HERO_INFO_REPLY = bytes("ff 0c 05 01 02 01 05 05 0b 10 01 00 0a 01 00 00 00 00 00");
const G502_DIRECTORY = (() => {
  const sector = new Uint8Array(256).fill(0xff);
  sector.set(bytes("00 01 01 00 00 02 00 00 00 03 00 00 ff ff 00 00"));
  sector.set([0x03, 0xbc], sector.length - 2);
  return sector;
})();

/** G502 LIGHTSPEED format-3 sectors captured read-only (PID 0xc08d). */
const G502_LIGHTSPEED_PROFILE_1 = bytes(`
  01 00 00 58 02 e8 03 dc 05 00 00 00 00 ff ff ff
  ff 00 ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 80 02 00 29 90 04 00 00 90 03 00 00
  90 0c 00 00 90 02 00 00 90 01 00 00 ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 80 02 00 29 90 04 00 00 90 03 00 00
  90 0c 00 00 90 02 00 00 90 01 00 00 ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  50 00 52 00 4f 00 46 00 49 00 4c 00 45 00 5f 00
  4e 00 41 00 4d 00 45 00 5f 00 44 00 45 00 46 00
  41 00 55 00 4c 00 54 00 00 00 00 00 00 00 00 00
  01 fd 76 00 00 00 00 00 00 00 00 01 fd 76 00 00
  00 00 00 00 00 00 ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff 00 42 3b
`);

/** Profiles 2-5 were byte-identical in the same format-3 capture. */
const G502_LIGHTSPEED_FACTORY_PROFILE = bytes(`
  01 01 00 90 01 20 03 40 06 80 0c 00 19 ff ff ff
  ff 00 ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 90 07 00 00 90 04 00 00 90 03 00 00
  90 0c 00 00 90 02 00 00 90 01 00 00 ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  03 00 00 00 00 00 1f 40 00 00 00 03 00 00 00 00
  00 1f 40 00 00 00 ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff 3e 23
`);

const G502_LIGHTSPEED_INFO_REPLY = bytes(
  "ff 09 05 01 03 01 05 01 0b 10 00 ff 0a 04 00 00 00 00 00",
);
const G502_LIGHTSPEED_DIRECTORY = (() => {
  const sector = new Uint8Array(255).fill(0xff);
  sector.set(bytes("00 01 01 ff 00 02 00 ff 00 03 00 ff 00 04 00 ff 00 05 00 ff"));
  sector.set([0x40, 0x37], sector.length - 2);
  return sector;
})();

/** G102 LIGHTSYNC format-4 sector captured read-only (PID 0xc092). */
const G102_LIGHTSYNC_PROFILE = bytes(`
  01 01 01 32 00 d0 07 40 06 00 00 00 00 ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 10 90 05 ff 00 ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  50 00 52 00 4f 00 46 00 49 00 4c 00 45 00 5f 00
  4e 00 41 00 4d 00 45 00 5f 00 44 00 45 00 46 00
  41 00 55 00 4c 00 54 00 00 00 00 00 00 00 00 00
  00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
  00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
  00 00 00 00 00 00 00 00 00 00 00 00 ff 68 27
`);

const G102_LIGHTSYNC_INFO_REPLY = bytes(
  "ff 0f 05 01 04 01 01 01 06 10 00 ff 0a 01 00 00 00 00 00",
);
const G102_LIGHTSYNC_DIRECTORY = (() => {
  const sector = new Uint8Array(255).fill(0xff);
  sector.set(bytes("00 01 01 00 ff ff 00 00"));
  sector.set([0x58, 0x7c], sector.length - 2);
  return sector;
})();

const G502_X_PLUS_PROFILE_1 = bytes(`
  01 01 00 20 03 b0 04 40 06 60 09 80 0c ff ff ff
  ff 00 ff ff ff ff ff ff ff ff ff ff 3c 00 ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  00 06 00 00 80 01 00 10 90 01 00 00 90 02 00 00
  90 0c 00 00 90 03 00 00 90 04 00 00 90 10 00 00
  90 11 00 00 ff ff ff ff ff ff ff ff ff ff ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  00 06 00 16 80 01 00 10 90 01 00 00 90 02 00 00
  90 0c 00 00 90 03 00 00 90 04 00 00 90 10 00 00
  90 11 00 00 ff ff ff ff ff ff ff ff ff ff ff ff
  50 00 52 00 4f 00 46 00 49 00 4c 00 45 00 5f 00
  4e 00 41 00 4d 00 45 00 5f 00 44 00 45 00 46 00
  41 00 55 00 4c 00 54 00 00 00 00 00 00 00 00 00
  04 00 00 00 00 00 00 88 01 64 13 00 00 00 00 00
  00 00 00 00 00 00 10 00 00 00 00 00 00 20 64 00
  00 00 00 00 00 00 00 00 00 00 00 00 03 bb 1d
`);

const G502_X_PLUS_PROFILE_2 = bytes(`
  02 02 00 20 03 b0 04 40 06 60 09 80 0c ff ff ff
  ff 00 ff ff ff ff ff ff ff ff ff ff 3c 00 2c 01
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  90 0b 00 00 80 01 00 10 90 01 00 00 90 02 00 00
  90 0a 00 00 90 03 00 00 90 04 00 00 90 10 00 00
  90 11 00 00 ff ff ff ff ff ff ff ff ff ff ff ff
  80 01 00 01 80 01 00 02 80 02 01 17 80 01 00 08
  ff ff ff ff 80 01 00 10 80 02 03 2b 80 02 01 2b
  80 02 01 27 80 02 01 1d 80 02 01 1b 80 03 00 ea
  80 03 00 e9 ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  0f 00 00 00 00 00 00 00 64 00 00 0f 00 00 00 00
  00 00 00 64 00 00 10 00 00 00 00 00 00 00 64 00
  00 10 00 00 00 00 00 00 00 64 00 00 03 0b 6e
`);

const G502_X_PLUS_PROFILE_3_TO_5 = bytes(`
  01 02 00 20 03 b0 04 40 06 60 09 80 0c ff ff ff
  ff 00 ff ff ff ff ff ff ff ff ff ff 3c 00 2c 01
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  90 07 00 00 80 01 00 10 90 01 00 00 90 02 00 00
  90 0a 00 00 90 03 00 00 90 04 00 00 ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  0f 00 00 00 00 00 00 00 64 00 00 0f 00 00 00 00
  00 00 00 64 00 00 10 00 00 00 00 00 00 00 64 00
  00 10 00 00 00 00 00 00 00 64 00 00 03 94 fb
`);

const G502_X_PLUS_SECTORS = [
  G502_X_PLUS_PROFILE_1,
  G502_X_PLUS_PROFILE_2,
  G502_X_PLUS_PROFILE_3_TO_5,
  G502_X_PLUS_PROFILE_3_TO_5,
  G502_X_PLUS_PROFILE_3_TO_5,
];

const G502_X_PLUS_INFO_REPLY = bytes(
  "01 0b 0a 01 05 01 05 02 0b 10 00 ff 0a 04 00 00 00 00 00",
);
const G502_X_PLUS_DIRECTORY = (() => {
  const sector = new Uint8Array(255).fill(0xff);
  sector.set(bytes("00 01 01 ff 00 02 00 ff 00 03 00 ff 00 04 00 ff 00 05 00 ff"));
  sector.set([0x40, 0x37], sector.length - 2);
  return sector;
})();

test("parses getOnboardProfilesInfo", () => {
  assert.deepEqual(parseProfilesInfo(INFO_REPLY), {
    memoryModelId: 1,
    profileFormatId: 7,
    macroFormatId: 1,
    profileCount: 5,
    buttonCount: 5,
    sectorCount: 16,
    sectorSize: 255,
  });
});

test("encodes an onboard keyboard macro and links it to a button", () => {
  const macro = encodeMacroSector(36, [
    { key: 0x0e, modifiers: 0x03, delayMs: 0 },
    { key: 0x2c, modifiers: 0, delayMs: 250 },
  ]);
  assert.deepEqual([...macro.slice(0, 24)], [
    0x43, 0x01, 0, 0x43, 0x02, 0, 0x43, 0, 0x0e, 0x44, 0, 0x0e,
    0x44, 0x02, 0, 0x44, 0x01, 0, 0x40, 0, 250, 0x43, 0, 0x2c,
  ]);
  const linked = encodeMacroButtonAssignment(G502_SECTORS[0], 2, "primary", 5, 9);
  assert.deepEqual([...linked.slice(0x20 + 20, 0x20 + 24)], [0, 9, 0, 0]);
  assert.deepEqual(decodeOnboardButtonBinding([...linked.slice(0x20 + 20, 0x20 + 24)]), { kind: "macro", sector: 9, offset: 0, label: "Macro (sector 9)" });
  assert.deepEqual(decodeOnboardButtonBinding([0, 6, 0, 0x22]), { kind: "macro", sector: 6, offset: 0x22, label: "Macro (sector 6)" });
  assert.equal(decodeOnboardButtonBinding([0, 3, 6, 0]).kind, "custom");
  assert.equal(macroSectorOf([0, 9, 0, 0]), 9);
  assert.equal(macroSectorOf([0, 5, 9, 0]), undefined);
  assert.equal(macroSectorOf([0, 0, 0, 0]), undefined);
  assert.equal(macroSectorOf([0x80, 1, 0, 0]), undefined);
  assert.equal(profileCrc(linked), storedCrc(linked));
});

test("parses the profile directory and its enabled flags", () => {
  const entries = parseDirectory(DIRECTORY);
  assert.deepEqual(entries, [
    { sector: 1, enabled: false },
    { sector: 2, enabled: false },
    { sector: 3, enabled: true },
    { sector: 4, enabled: false },
    { sector: 5, enabled: false },
  ]);
});

test("CRC-16/CCITT-FALSE matches the checksum stored on hardware", () => {
  assert.equal(SECTOR_3.length, 255);
  assert.equal(storedCrc(SECTOR_3), 0x20c7);
  assert.equal(profileCrc(SECTOR_3), 0x20c7);
  assert.equal(storedCrc(SECTOR_2), 0x84db);
  assert.equal(profileCrc(SECTOR_2), 0x84db);
});

test("decodes a configured profile", () => {
  const profile = decodeOnboardProfile(SECTOR_3, 7, { sector: 3, enabled: true }, true);
  assert.equal(profile.name, "myp");
  assert.equal(profile.crcValid, true);
  assert.equal(profile.enabled, true);
  assert.equal(profile.isCurrent, true);
  assert.deepEqual(profile.dpiStages, [{ x: 1600, y: 1600, lod: 2 }]);
  assert.equal(profile.reportRateWireless, 1000);
  assert.equal(profile.reportRateWired, 1000);
  assert.equal(profile.powerSaveTimeoutSeconds, 60);
  assert.equal(profile.powerOffTimeoutSeconds, 300);
  assert.equal(profile.angleSnapping, false);
});

test("decodes an untouched factory profile", () => {
  const profile = decodeOnboardProfile(SECTOR_2, 7, { sector: 2, enabled: false }, false);
  assert.equal(profile.name, null, "an all-0xff name must not decode as text");
  assert.equal(profile.crcValid, true);
  assert.equal(profile.enabled, false);
  // Little-endian DPI: 20 03 -> 800, not 8195.
  assert.deepEqual(profile.dpiStages, [
    { x: 800, y: 800, lod: 2 },
    { x: 1200, y: 1200, lod: 2 },
    { x: 1600, y: 1600, lod: 2 },
    { x: 2400, y: 2400, lod: 2 },
    { x: 3200, y: 3200, lod: 2 },
  ]);
  assert.equal(profile.defaultDpiIndex, 0);
});

test("toggling a directory entry rewrites only that flag, plus the CRC", () => {
  // A full 255-byte directory sector with a valid checksum.
  const directory = new Uint8Array(255).fill(0xff);
  directory.set(DIRECTORY.slice(0, 20), 0);
  applyCrc(directory);

  const updated = setDirectoryEnabled(directory, 1, true);
  assert.equal(parseDirectory(updated)[0].enabled, true);
  assert.equal(profileCrc(updated), storedCrc(updated), "checksum must be recomputed");

  // Only the flag byte and the two CRC bytes may differ.
  const changed = [...updated].flatMap((byte, index) => (byte === directory[index] ? [] : [index]));
  assert.deepEqual(changed, [2, 253, 254]);
});

test("toggling refuses a sector the directory does not list", () => {
  const directory = applyCrc(new Uint8Array(255).fill(0xff));
  assert.throws(() => setDirectoryEnabled(directory, 9, true), /not listed/);
});

/**
 * A real capture: wireless polling was 8000 Hz (byte 0x00 = 0x06, CRC 0x6e7c)
 * and G HUB changed it to 1000 Hz (0x03, CRC 0x20c7). Rebuilding the "before"
 * state reproduces the checksum G HUB wrote for a sector we never dumped.
 */
test("the CRC reproduces a vendor-written checksum we never read", () => {
  const before = SECTOR_3.slice();
  before[0x00] = 0x06;
  applyCrc(before);
  assert.equal(storedCrc(before), 0x6e7c);
});

test("our encoders reproduce a vendor write byte for byte", () => {
  const before = SECTOR_3.slice();
  before[0x00] = 0x06;
  applyCrc(before);

  // Apply the change with our own encoding rather than copying bytes.
  const reproduced = reproduceProfile(before, SECTOR_3, 7);
  assert.deepEqual([...reproduced], [...SECTOR_3], "write path must match what G HUB produced");
});

/**
 * States of sector 3 observed while G HUB changed one setting at a time. Only
 * the first was ever dumped in full; the rest are reconstructed, so matching
 * their checksums confirms the CRC independently each time.
 */
const OBSERVED_STATES: ReadonlyArray<{ rate: number; bunnyHopping: number; crc: number }> = [
  { rate: 0x03, bunnyHopping: 0x00, crc: 0x20c7 },
  { rate: 0x06, bunnyHopping: 0x00, crc: 0x6e7c },
  { rate: 0x06, bunnyHopping: 0x0a, crc: 0xd92c },
  { rate: 0x06, bunnyHopping: 0x14, crc: 0x10fd },
];

const ENTRY = { sector: 3, enabled: true };

function sectorState(state: { rate: number; bunnyHopping: number }): Uint8Array {
  const bytes = SECTOR_3.slice();
  bytes[0x00] = state.rate;
  bytes[0x25] = state.bunnyHopping;
  return applyCrc(bytes);
}

test("the CRC matches every checksum G HUB wrote", () => {
  for (const state of OBSERVED_STATES) {
    assert.equal(
      storedCrc(sectorState(state)),
      state.crc,
      `rate 0x${state.rate.toString(16)} bunny 0x${state.bunnyHopping.toString(16)}`,
    );
  }
});

test("our encoders reproduce each observed transition byte for byte", () => {
  for (let index = 1; index < OBSERVED_STATES.length; index += 1) {
    const before = sectorState(OBSERVED_STATES[index - 1]);
    const after = sectorState(OBSERVED_STATES[index]);
    assert.deepEqual([...reproduceProfile(before, after, 7)], [...after], `transition ${index}`);
  }
});

test("decodes the captured G402 format-1 profile without v6 mojibake", () => {
  const profile = decodeOnboardProfile(G402_SECTOR, 1, { sector: 1, enabled: true }, false);
  assert.equal(G402_SECTOR.length, 1024);
  assert.equal(profile.crcValid, true);
  assert.equal(profile.name, null);
  assert.equal(profile.defaultDpiIndex, 2);
  assert.deepEqual(profile.dpiStages, [420, 840, 1596, 3192].map((dpi) => ({ x: dpi, y: dpi, lod: 0 })));
  assert.equal(profile.reportRateWireless, 1000);
  assert.equal(profile.reportRateWired, 1000);
  assert.equal(profile.angleSnapping, false);
  assert.equal(profile.powerSaveTimeoutSeconds, null);
  assert.equal(profile.powerOffTimeoutSeconds, null);

  const limits = capabilitiesForFormat(1).dpiStages;
  assert.deepEqual(limits, { maxStages: 5, minDpi: 252, maxDpi: 4032, stepDpi: 84 });
  assert.ok(limits);
  const grid = Array.from(
    { length: Math.floor((limits.maxDpi - limits.minDpi) / limits.stepDpi) + 1 },
    (_, step) => limits.minDpi + step * limits.stepDpi,
  );
  assert.equal(grid.includes(2436), true, "the format grid includes the value shown as 2400 by vendor UI");
});

test("decodes all captured G502 format-2 profiles", () => {
  const expected = [
    { name: "PROFILE_NAME_DEFAULT", dpi: 1700, rate: 1000 },
    { name: "PROFILE_NAME_DEFAULT", dpi: 1350, rate: 1000 },
    { name: "Profile 3", dpi: 2400, rate: 500 },
  ];

  G502_SECTORS.forEach((sector, index) => {
    const profile = decodeOnboardProfile(
      sector,
      2,
      { sector: index + 1, enabled: index === 0 },
      false,
    );
    assert.equal(sector.length, 256);
    assert.equal(profile.crcValid, true);
    assert.equal(profile.name, expected[index].name);
    assert.equal(profile.defaultDpiIndex, 0);
    assert.deepEqual(profile.dpiStages, [{ x: expected[index].dpi, y: expected[index].dpi, lod: 0 }]);
    assert.equal(profile.reportRateWireless, expected[index].rate);
    assert.equal(profile.reportRateWired, expected[index].rate);
    assert.equal(profile.angleSnapping, false);
  });
});

test("parses the captured G502 format-2 geometry and directory", () => {
  assert.deepEqual(
    { verified: describeProfileFormat(2).verified, writable: describeProfileFormat(2).writable },
    { verified: true, writable: true },
  );
  assert.deepEqual(parseProfilesInfo(G502_INFO_REPLY), {
    memoryModelId: 1,
    profileFormatId: 2,
    macroFormatId: 1,
    profileCount: 3,
    buttonCount: 11,
    sectorCount: 16,
    sectorSize: 256,
  });
  assert.deepEqual(parseProfilesInfo(G502_HERO_INFO_REPLY), {
    memoryModelId: 1,
    profileFormatId: 2,
    macroFormatId: 1,
    profileCount: 5,
    buttonCount: 11,
    sectorCount: 16,
    sectorSize: 256,
  });
  assert.equal(profileCrc(G502_DIRECTORY), storedCrc(G502_DIRECTORY));
  assert.deepEqual(parseDirectory(G502_DIRECTORY), [
    { sector: 1, enabled: true },
    { sector: 2, enabled: false },
    { sector: 3, enabled: false },
  ]);
});

test("format-2 probe encoders use limits collected live from the wired G502", () => {
  const heroLimits = capabilitiesForFormat(2).dpiStages;
  assert.deepEqual(heroLimits, { maxStages: 5, minDpi: 100, maxDpi: 25600, stepDpi: 50 });
  assert.deepEqual(
    dpiStageCapabilitiesForOptions(heroLimits, [100, 150, 200, 11950, 12000]),
    { maxStages: 5, minDpi: 100, maxDpi: 12000, stepDpi: 50 },
    "the older G502 is narrowed to its live 12K sensor grid",
  );
  const original = decodeOnboardProfile(G502_SECTORS[0], 2, { sector: 1, enabled: true }, false);
  const stages = original.dpiStages.map((stage) => ({ ...stage }));
  stages[original.defaultDpiIndex!] = { x: 1000, y: 1000, lod: 0 };
  const dpi = encodeDpiStages(
    G502_SECTORS[0],
    2,
    { stages, defaultIndex: original.defaultDpiIndex! },
    { maxStages: 5, minDpi: 100, maxDpi: 12000, stepDpi: 1 },
  );
  assert.equal(decodeOnboardProfile(dpi, 2, { sector: 1, enabled: true }, false).dpiStages[0].x, 1000);

  const rate = encodeReportRate(
    G502_SECTORS[0],
    2,
    "wired",
    500,
    { wirelessMaxHz: 1000, wiredMaxHz: 1000 },
  );
  assert.equal(decodeOnboardProfile(rate, 2, { sector: 1, enabled: true }, false).reportRateWired, 500);

  const named = encodeProfileName(G502_SECTORS[0], 2, "OM_VERIFY", PROFILE_NAME_MAX_CHARS);
  assert.equal(decodeOnboardProfile(named, 2, { sector: 1, enabled: true }, false).name, "OM_VERIFY");
  for (const sector of [dpi, rate, named]) assert.equal(profileCrc(sector), storedCrc(sector));
});

test("decodes all captured G502 LIGHTSPEED format-3 profiles", () => {
  const configured = decodeOnboardProfile(
    G502_LIGHTSPEED_PROFILE_1,
    3,
    { sector: 1, enabled: true },
    true,
  );
  assert.equal(G502_LIGHTSPEED_PROFILE_1.length, 255);
  assert.equal(configured.crcValid, true);
  assert.equal(configured.name, "PROFILE_NAME_DEFAULT");
  assert.equal(configured.defaultDpiIndex, 0);
  assert.deepEqual(
    configured.dpiStages,
    [600, 1000, 1500].map((dpi) => ({ x: dpi, y: dpi, lod: 0 })),
  );
  assert.equal(configured.reportRateWireless, 1000);
  assert.equal(configured.reportRateWired, 1000);
  assert.equal(configured.isCurrent, true);

  for (let sector = 2; sector <= 5; sector += 1) {
    const profile = decodeOnboardProfile(
      G502_LIGHTSPEED_FACTORY_PROFILE,
      3,
      { sector, enabled: false },
      false,
    );
    assert.equal(G502_LIGHTSPEED_FACTORY_PROFILE.length, 255);
    assert.equal(profile.crcValid, true);
    assert.equal(profile.name, null);
    assert.equal(profile.defaultDpiIndex, 1);
    assert.deepEqual(
      profile.dpiStages,
      [400, 800, 1600, 3200, 6400].map((dpi) => ({ x: dpi, y: dpi, lod: 0 })),
    );
    assert.equal(profile.reportRateWireless, 1000);
    assert.equal(profile.reportRateWired, 1000);
    assert.equal(profile.isCurrent, false);
  }
});

test("parses the captured G502 LIGHTSPEED format-3 geometry and directory", () => {
  assert.deepEqual(
    { verified: describeProfileFormat(3).verified, writable: describeProfileFormat(3).writable },
    { verified: true, writable: true },
  );
  assert.deepEqual(parseProfilesInfo(G502_LIGHTSPEED_INFO_REPLY), {
    memoryModelId: 1,
    profileFormatId: 3,
    macroFormatId: 1,
    profileCount: 5,
    buttonCount: 11,
    sectorCount: 16,
    sectorSize: 255,
  });
  assert.equal(profileCrc(G502_LIGHTSPEED_DIRECTORY), storedCrc(G502_LIGHTSPEED_DIRECTORY));
  assert.deepEqual(parseDirectory(G502_LIGHTSPEED_DIRECTORY), [
    { sector: 1, enabled: true },
    { sector: 2, enabled: false },
    { sector: 3, enabled: false },
    { sector: 4, enabled: false },
    { sector: 5, enabled: false },
  ]);
});

test("format-3 encoders use the G703-captured scalar grid and shared rate", () => {
  const capabilities = capabilitiesForFormat(3);
  assert.deepEqual(capabilities.dpiStages, { maxStages: 5, minDpi: 50, maxDpi: 12000, stepDpi: 50 });
  assert.deepEqual(reportRatesFor(capabilities.reportRates, "wired"), [125, 250, 500, 1000]);
  assert.equal(describeProfileFormat(3).writable, true);
});

test("format-3 probe encoders accept limits collected live from the mouse", () => {
  const original = decodeOnboardProfile(G502_LIGHTSPEED_PROFILE_1, 3, { sector: 1, enabled: true }, true);
  const stages = original.dpiStages.map((stage) => ({ ...stage }));
  stages[original.defaultDpiIndex!] = { x: 800, y: 800, lod: 0 };
  const dpi = encodeDpiStages(
    G502_LIGHTSPEED_PROFILE_1,
    3,
    { stages, defaultIndex: original.defaultDpiIndex! },
    { maxStages: 5, minDpi: 100, maxDpi: 25600, stepDpi: 1 },
  );
  assert.equal(decodeOnboardProfile(dpi, 3, { sector: 1, enabled: true }, true).dpiStages[0].x, 800);

  const rate = encodeReportRate(
    G502_LIGHTSPEED_PROFILE_1,
    3,
    "wired",
    500,
    { wirelessMaxHz: 1000, wiredMaxHz: 1000 },
  );
  assert.equal(decodeOnboardProfile(rate, 3, { sector: 1, enabled: true }, true).reportRateWired, 500);

  const named = encodeProfileName(G502_LIGHTSPEED_PROFILE_1, 3, "OM_VERIFY", PROFILE_NAME_MAX_CHARS);
  assert.equal(decodeOnboardProfile(named, 3, { sector: 1, enabled: true }, true).name, "OM_VERIFY");
  for (const sector of [dpi, rate, named]) assert.equal(profileCrc(sector), storedCrc(sector));
});

test("decodes the captured G102 LIGHTSYNC format-4 profile", () => {
  const profile = decodeOnboardProfile(
    G102_LIGHTSYNC_PROFILE,
    4,
    { sector: 1, enabled: true },
    false,
  );
  assert.equal(G102_LIGHTSYNC_PROFILE.length, 255);
  assert.equal(profile.crcValid, true);
  assert.equal(profile.name, "PROFILE_NAME_DEFAULT");
  assert.equal(profile.defaultDpiIndex, 1);
  assert.deepEqual(
    profile.dpiStages,
    [50, 2000, 1600].map((dpi) => ({ x: dpi, y: dpi, lod: 0 })),
  );
  assert.equal(profile.reportRateWireless, 1000);
  assert.equal(profile.reportRateWired, 1000);
  assert.equal(profile.angleSnapping, null);
  assert.equal(profile.isCurrent, false, "the capture was taken while the mouse was in host mode");
});

test("parses the captured G102 LIGHTSYNC format-4 geometry and directory", () => {
  assert.deepEqual(
    { verified: describeProfileFormat(4).verified, writable: describeProfileFormat(4).writable },
    { verified: true, writable: true },
  );
  assert.deepEqual(parseProfilesInfo(G102_LIGHTSYNC_INFO_REPLY), {
    memoryModelId: 1,
    profileFormatId: 4,
    macroFormatId: 1,
    profileCount: 1,
    buttonCount: 6,
    sectorCount: 16,
    sectorSize: 255,
  });
  assert.equal(profileCrc(G102_LIGHTSYNC_DIRECTORY), storedCrc(G102_LIGHTSYNC_DIRECTORY));
  assert.deepEqual(parseDirectory(G102_LIGHTSYNC_DIRECTORY), [
    { sector: 1, enabled: true },
  ]);
});

test("format-4 encoders prepare reversible scalar DPI, shared-rate and name probes", () => {
  const capabilities = capabilitiesForFormat(4);
  assert.deepEqual(capabilities.dpiStages, { maxStages: 5, minDpi: 50, maxDpi: 8000, stepDpi: 50 });
  assert.deepEqual(reportRatesFor(capabilities.reportRates, "wired"), [125, 250, 500, 1000]);

  const original = decodeOnboardProfile(G102_LIGHTSYNC_PROFILE, 4, { sector: 1, enabled: true }, false);
  const stages = original.dpiStages.map((stage) => ({ ...stage }));
  stages[original.defaultDpiIndex!] = { x: 1000, y: 1000, lod: 0 };
  const dpi = encodeDpiStages(G102_LIGHTSYNC_PROFILE, 4, {
    stages,
    defaultIndex: original.defaultDpiIndex!,
  });
  assert.equal(decodeOnboardProfile(dpi, 4, { sector: 1, enabled: true }, false).dpiStages[1].x, 1000);
  assert.equal(profileCrc(dpi), storedCrc(dpi));

  const rate = encodeReportRate(G102_LIGHTSYNC_PROFILE, 4, "wired", 500);
  assert.equal(rate[0], 2, "legacy profiles store the USB interval in milliseconds");
  assert.equal(decodeOnboardProfile(rate, 4, { sector: 1, enabled: true }, false).reportRateWired, 500);

  const named = encodeProfileName(G102_LIGHTSYNC_PROFILE, 4, "OM_VERIFY");
  assert.equal(decodeOnboardProfile(named, 4, { sector: 1, enabled: true }, false).name, "OM_VERIFY");
  assert.equal(profileCrc(named), storedCrc(named));
});

test("the captured G502 X PLUS format-5 directory and profile sectors match their stored CRCs", () => {
  assert.equal(G502_X_PLUS_DIRECTORY.length, 255);
  assert.equal(storedCrc(G502_X_PLUS_DIRECTORY), 0x4037);
  assert.equal(profileCrc(G502_X_PLUS_DIRECTORY), 0x4037);
  const expected = [0xbb1d, 0x0b6e, 0x94fb, 0x94fb, 0x94fb];
  G502_X_PLUS_SECTORS.forEach((sector, index) => {
    assert.equal(sector.length, 255, `sector ${index + 1}`);
    assert.equal(storedCrc(sector), expected[index], `sector ${index + 1}`);
    assert.equal(profileCrc(sector), expected[index], `sector ${index + 1}`);
  });
});

test("parses the captured G502 X PLUS format-5 geometry and directory", () => {
  assert.deepEqual(
    { verified: describeProfileFormat(5).verified, writable: describeProfileFormat(5).writable },
    { verified: true, writable: true },
  );
  assert.equal(describeProfileFormat(5).base, "v1");
  assert.equal(supportsProfileWriteProbe(5), true);
  assert.equal(supportsOnboardMacros(5), false);
  for (const format of [2, 3, 4, 6, 7, 8]) assert.equal(supportsOnboardMacros(format), true, `format ${format}`);
  assert.deepEqual(parseProfilesInfo(G502_X_PLUS_INFO_REPLY), {
    memoryModelId: 1,
    profileFormatId: 5,
    macroFormatId: 1,
    profileCount: 5,
    buttonCount: 11,
    sectorCount: 16,
    sectorSize: 255,
  });
  assert.deepEqual(parseDirectory(G502_X_PLUS_DIRECTORY), [
    { sector: 1, enabled: true },
    { sector: 2, enabled: false },
    { sector: 3, enabled: false },
    { sector: 4, enabled: false },
    { sector: 5, enabled: false },
  ]);
});

test("decodes the captured G502 X PLUS format-5 profiles", () => {
  const factoryStages = [800, 1200, 1600, 2400, 3200].map((dpi) => ({ x: dpi, y: dpi, lod: 0 }));
  const active = decodeOnboardProfile(G502_X_PLUS_PROFILE_1, 5, { sector: 1, enabled: true }, true);
  assert.equal(active.crcValid, true);
  assert.equal(active.enabled, true);
  assert.equal(active.isCurrent, true);
  assert.equal(active.name, "PROFILE_NAME_DEFAULT");
  assert.deepEqual(active.dpiStages, factoryStages);
  assert.equal(active.defaultDpiIndex, 1);
  assert.equal(active.reportRateWireless, 1000);
  assert.equal(active.reportRateWired, 1000);
  assert.equal(active.angleSnapping, false);
  assert.equal(active.powerSaveTimeoutSeconds, 60);
  assert.equal(active.powerOffTimeoutSeconds, null);
  assert.equal(active.bunnyHoppingMs, null);
  assert.deepEqual(active.buttonAssignments[4].binding, { kind: "macro", sector: 6, offset: 0, label: "Macro (sector 6)" });

  const disabled = decodeOnboardProfile(G502_X_PLUS_PROFILE_2, 5, { sector: 2, enabled: false }, false);
  assert.equal(disabled.crcValid, true);
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.isCurrent, false);
  assert.equal(disabled.name, null);
  assert.deepEqual(disabled.dpiStages, factoryStages);
  assert.equal(disabled.defaultDpiIndex, 2);
  assert.equal(disabled.reportRateWireless, 500);
  assert.equal(disabled.reportRateWired, 500);
  assert.equal(disabled.angleSnapping, false);
  assert.equal(disabled.powerSaveTimeoutSeconds, 60);
  assert.equal(disabled.powerOffTimeoutSeconds, 300);
  assert.equal(disabled.bunnyHoppingMs, null);

  for (let sector = 3; sector <= 5; sector += 1) {
    const spare = decodeOnboardProfile(G502_X_PLUS_SECTORS[sector - 1], 5, { sector, enabled: false }, false);
    assert.equal(spare.crcValid, true);
    assert.equal(spare.name, null);
    assert.deepEqual(spare.dpiStages, factoryStages);
    assert.equal(spare.defaultDpiIndex, 2);
    assert.equal(spare.reportRateWired, 1000);
    assert.equal(spare.powerOffTimeoutSeconds, 300);
  }
});

test("format-5 limits match the G502 X PLUS 0x2201 DPI list and 0x8060 rates", () => {
  const capabilities = capabilitiesForFormat(5);
  assert.deepEqual(capabilities.supportedLods, []);
  assert.deepEqual(capabilities.dpiStages, { maxStages: 5, minDpi: 100, maxDpi: 25600, stepDpi: 50 });
  const advertised = Array.from({ length: 511 }, (_, step) => 100 + step * 50);
  assert.deepEqual(dpiStageCapabilitiesForOptions(capabilities.dpiStages, advertised), capabilities.dpiStages);
  assert.deepEqual(reportRatesFor(capabilities.reportRates, "wired"), [125, 250, 500, 1000]);
  assert.deepEqual(reportRatesFor(capabilities.reportRates, "wireless"), [125, 250, 500, 1000]);
  assert.equal(capabilities.maxNameLength, PROFILE_NAME_MAX_CHARS);
  assert.equal(capabilities.bunnyHop, false);
});

test("format-5 encoders change only the requested fields and keep lighting, write counter and timeouts", () => {
  const original = G502_X_PLUS_PROFILE_1;
  const stages = [800, 1200, 1600, 2000, 3200].map((dpi) => ({ x: dpi, y: dpi, lod: 0 }));
  let updated = encodeDpiStages(original, 5, { stages, defaultIndex: 2 });
  updated = encodeReportRate(updated, 5, "wireless", 500);
  updated = encodeProfileName(updated, 5, "OM_VERIFY");
  updated = encodeButtonAssignment(updated, 5, "primary", 5, "Back");

  const decoded = decodeOnboardProfile(updated, 5, { sector: 1, enabled: true }, true);
  assert.deepEqual(decoded.dpiStages, stages);
  assert.equal(decoded.defaultDpiIndex, 2);
  assert.equal(decoded.reportRateWireless, 500);
  assert.equal(decoded.reportRateWired, 500);
  assert.equal(decoded.name, "OM_VERIFY");
  assert.equal(decoded.buttonAssignments[5].action, "Back");
  assert.equal(decoded.crcValid, true);
  assert.equal(profileCrc(updated), storedCrc(updated));

  for (const [from, to] of [[0xd0, 0xfd], [0x12, 0x14], [0x1c, 0x20], [0x60, 0xa0]]) {
    assert.deepEqual([...updated.slice(from, to)], [...original.slice(from, to)], `bytes 0x${from.toString(16)}-0x${(to - 1).toString(16)}`);
  }
  const intended = (offset: number) => offset <= 0x0c
    || (offset >= 0x34 && offset < 0x38)
    || (offset >= 0xa0 && offset < 0xd0)
    || offset >= 0xfd;
  const changed = [...updated].flatMap((byte, index) => (byte === original[index] ? [] : [index]));
  assert.deepEqual(changed.filter((offset) => !intended(offset)), []);
  assert.deepEqual(changed.filter((offset) => offset <= 0x0c), [0x00, 0x01, 0x09, 0x0a]);
});

test("factory reset image is exact, CRC-valid and limited to captured geometry", () => {
  assert.equal(supportsFactoryReset(7), true);
  for (const format of [1, 2, 3, 4, 5, 6, null, undefined]) {
    assert.equal(supportsFactoryReset(format), false, `format ${format ?? "missing"}`);
  }
  const factory = factoryProfileForFormat(7, 255);
  assert.ok(factory);
  assert.deepEqual([...factory], [...SECTOR_2]);
  assert.equal(profileCrc(factory), storedCrc(factory));
  assert.equal(factoryProfileForFormat(7, 256), null);
  assert.equal(factoryProfileForFormat(6, 255), null);
});

test("factory reset reproduces erased name, bunny-hop and G-Shift regions", () => {
  // Captured from G HUB/Onboard Memory Manager resetting every profile. The
  // configured sector becomes byte-identical to an untouched factory sector.
  const reproduced = reproduceProfile(SECTOR_3, SECTOR_2, 7);
  assert.deepEqual([...reproduced], [...SECTOR_2]);
});

test("bunny-hop timeout decodes as milliseconds", () => {
  // Captured from G HUB: 100 ms stored as 0x0a, 200 ms as 0x14.
  const at100 = decodeOnboardProfile(sectorState({ rate: 0x06, bunnyHopping: 0x0a }), 7, ENTRY, true);
  const at200 = decodeOnboardProfile(sectorState({ rate: 0x06, bunnyHopping: 0x14 }), 7, ENTRY, true);
  assert.equal(at100.bunnyHoppingMs, 100);
  assert.equal(at200.bunnyHoppingMs, 200);

  // G HUB's range is 100-1000 ms, so the byte tops out at 0x64.
  const atMax = decodeOnboardProfile(sectorState({ rate: 0x06, bunnyHopping: 0x64 }), 7, ENTRY, true);
  assert.equal(atMax.bunnyHoppingMs, 1000);

  // Turning the feature off in G HUB stores 0x00, distinct from unwritten.
  const off = decodeOnboardProfile(sectorState({ rate: 0x06, bunnyHopping: 0x00 }), 7, ENTRY, true);
  assert.equal(off.bunnyHoppingMs, 0);

  // Unwritten flash must not decode as a 2550 ms timeout.
  const unwritten = decodeOnboardProfile(sectorState({ rate: 0x06, bunnyHopping: 0xff }), 7, ENTRY, true);
  assert.equal(unwritten.bunnyHoppingMs, null);
});

test("turning bunny hopping off round-trips back to the earlier checksum", () => {
  const on = sectorState({ rate: 0x06, bunnyHopping: 0x14 });
  const off = sectorState({ rate: 0x06, bunnyHopping: 0x00 });
  assert.equal(storedCrc(on), 0x10fd);
  assert.equal(storedCrc(off), 0x6e7c, "off must return the sector to its earlier state");
  assert.deepEqual([...reproduceProfile(on, off, 7)], [...off]);
});

test("bunny-hop times off the 10 ms step are rejected", () => {
  assert.equal(validateBunnyHoppingMs(100), null);
  assert.equal(validateBunnyHoppingMs(1000), null);
  assert.equal(validateBunnyHoppingMs(0), null, "0 is off");

  assert.match(validateBunnyHoppingMs(105) ?? "", /multiple of 10/);
  assert.match(validateBunnyHoppingMs(100.5) ?? "", /whole number/);
  assert.match(validateBunnyHoppingMs(Number.NaN) ?? "", /whole number/);
  // In range but the byte cannot hold it, and out of range entirely.
  assert.match(validateBunnyHoppingMs(50) ?? "", /between 100 and 1000/);
  assert.match(validateBunnyHoppingMs(1010) ?? "", /between 100 and 1000/);
});

test("rewriting the DPI stages byte-for-byte leaves the sector unchanged", () => {
  // The captured sector is the ground truth: decoding it and encoding the same
  // values back must reproduce it exactly, checksum included.
  const decoded = decodeOnboardProfile(SECTOR_3, 7, ENTRY, true);
  assert.equal(decoded.defaultDpiIndex !== null, true);
  const rewritten = encodeDpiStages(SECTOR_3, 7, {
    stages: decoded.dpiStages,
    defaultIndex: decoded.defaultDpiIndex ?? 0,
  });
  assert.deepEqual([...rewritten], [...SECTOR_3]);
});

/** The captured sector uses a single slot, so extra slots are built here. */
const FIVE_STAGES = [
  { x: 800, y: 800, lod: 1 },
  { x: 1200, y: 1200, lod: 2 },
  { x: 1600, y: 1600, lod: 2 },
  { x: 2400, y: 2400, lod: 2 },
  { x: 3200, y: 3200, lod: 3 },
];

test("every DPI slot round-trips through encode and decode", () => {
  const filled = encodeDpiStages(SECTOR_3, 7, { stages: FIVE_STAGES, defaultIndex: 2 });
  const decoded = decodeOnboardProfile(filled, 7, ENTRY, true);
  assert.deepEqual(decoded.dpiStages, FIVE_STAGES);
  assert.equal(decoded.defaultDpiIndex, 2);
  assert.equal(storedCrc(filled), profileCrc(filled), "checksum reapplied");
});

test("dropping DPI slots zeroes the stages that fall out of use", () => {
  const filled = encodeDpiStages(SECTOR_3, 7, { stages: FIVE_STAGES, defaultIndex: 0 });
  const twoSlots = encodeDpiStages(filled, 7, { stages: FIVE_STAGES.slice(0, 2), defaultIndex: 0 });

  // A stage is marked unused by zeroing x, y and lod together.
  for (let stage = 2; stage < 5; stage += 1) {
    const base = 0x02 + 2 + stage * 5;
    assert.deepEqual([...twoSlots.slice(base, base + 5)], [0, 0, 0, 0, 0], `stage ${stage + 1}`);
  }

  // Reading it back reports exactly the slots that remain.
  const reread = decodeOnboardProfile(twoSlots, 7, ENTRY, true);
  assert.deepEqual(reread.dpiStages, FIVE_STAGES.slice(0, 2));
  assert.equal(storedCrc(twoSlots), profileCrc(twoSlots), "checksum reapplied");
});

test("shrinking the slot count pulls the g-shift index back into range", () => {
  const filled = encodeDpiStages(SECTOR_3, 7, { stages: FIVE_STAGES, defaultIndex: 0 });
  const withGShift = filled.slice();
  withGShift[0x03] = 4; // points at the last slot

  // Left pointing at slot 5 it would select a stage this write just zeroed.
  const oneSlot = encodeDpiStages(withGShift, 7, { stages: FIVE_STAGES.slice(0, 1), defaultIndex: 0 });
  assert.equal(oneSlot[0x03], 0);

  // A g-shift index still inside the slots in use is left alone.
  const kept = encodeDpiStages(withGShift, 7, { stages: FIVE_STAGES, defaultIndex: 0 });
  assert.equal(kept[0x03], 4);
});

test("bunny hop and DPI slots survive being written into one sector", () => {
  // They share the profile sector, so a flash writes them together. Applying
  // one must not discard the other, and the checksum must cover both.
  const withBunnyHop = SECTOR_3.slice();
  withBunnyHop[0x25] = 20; // 200 ms
  const combined = encodeDpiStages(withBunnyHop, 7, { stages: FIVE_STAGES, defaultIndex: 1 });

  const decoded = decodeOnboardProfile(combined, 7, ENTRY, true);
  assert.equal(decoded.bunnyHoppingMs, 200, "the bunny-hop byte was not clobbered");
  assert.deepEqual(decoded.dpiStages, FIVE_STAGES);
  assert.equal(decoded.defaultDpiIndex, 1);
  assert.equal(storedCrc(combined), profileCrc(combined));
});

test("bunny-hop support is a format trait, not a stored value", () => {
  // A profile that never had bunny hop written reads 0xff there, which decodes
  // to null. That must not be read as "the format has no bunny hop" — doing so
  // hid the control on every profile the setting had not been used on.
  const unwritten = SECTOR_3.slice();
  unwritten[0x25] = 0xff;
  applyCrc(unwritten);
  assert.equal(decodeOnboardProfile(unwritten, 7, ENTRY, true).bunnyHoppingMs, null);
  assert.equal(capabilitiesForFormat(7).bunnyHop, true, "format 7 still supports it");

  assert.equal(capabilitiesForFormat(8).bunnyHop, true);
  // Below 7 the byte does not exist at all.
  assert.equal(capabilitiesForFormat(6).bunnyHop, false);
  assert.equal(capabilitiesForFormat(null).bunnyHop, false);
});

test("report-rate ceilings differ per link and per format", () => {
  const rates = capabilitiesForFormat(7).reportRates;
  assert.deepEqual(rates, { wirelessMaxHz: 8000, wiredMaxHz: 1000 });

  // The cable is the slower link, so it offers fewer options than the radio.
  assert.deepEqual(reportRatesFor(rates, "wireless"), [125, 250, 500, 1000, 2000, 4000, 8000]);
  assert.deepEqual(reportRatesFor(rates, "wired"), [125, 250, 500, 1000]);

  assert.equal(validateReportRate(8000, rates, "wireless"), null);
  assert.match(validateReportRate(8000, rates, "wired") ?? "", /Wired report rate/);
  assert.equal(validateReportRate(1000, rates, "wired"), null);
  assert.deepEqual(
    reportRatesForDevice(rates, "wireless", [125, 500, 1000, 2000], "wireless", false),
    [125, 500, 1000, 2000],
  );
  assert.deepEqual(
    reportRatesForDevice(rates, "wired", [125, 500, 1000, 2000], "wireless", false),
    [125, 250, 500, 1000],
    "the disconnected wired link keeps its captured format ceiling",
  );
  assert.deepEqual(
    reportRatesForDevice({ wirelessMaxHz: 1000, wiredMaxHz: 1000 }, "wired", [125, 500, 1000], "wired", true),
    [125, 500, 1000],
    "a shared legacy interval uses the exact live bitmap",
  );

  // Format 8 reports the same split; this replaces the old Superstrike PID
  // exception with a format capability.
  assert.deepEqual(capabilitiesForFormat(8).reportRates, { wirelessMaxHz: 8000, wiredMaxHz: 1000 });
  // Formats whose ceilings were never captured offer nothing.
  assert.equal(capabilitiesForFormat(6).reportRates, null);
  assert.deepEqual(reportRatesFor(null, "wireless"), []);
  assert.match(validateReportRate(1000, null, "wireless") ?? "", /not known/);
});

test("the two report-rate bytes match what the vendor tool writes", () => {
  // Captured from the vendor tool on a Pro X Superlight 2 (format 7), sector 1,
  // setting wireless to 8000 Hz and wired to 250 Hz:
  //   0x00  03 -> 06   report_rate_wireless
  //   0x01  03 -> 01   report_rate_wired
  const before = SECTOR_3.slice();
  before[0x00] = 0x03;
  before[0x01] = 0x03;
  applyCrc(before);

  const after = encodeReportRate(encodeReportRate(before, 7, "wireless", 8000), 7, "wired", 250);
  assert.equal(after[0x00], 0x06, "wireless index");
  assert.equal(after[0x01], 0x01, "wired index");
  // Every other byte of the profile is left exactly as it was.
  for (let index = 2; index < after.length - 2; index += 1) {
    assert.equal(after[index], before[index], `byte 0x${index.toString(16)}`);
  }
});

test("each link's report rate is written without disturbing the other", () => {
  const wireless = encodeReportRate(SECTOR_3, 7, "wireless", 4000);
  const wired = encodeReportRate(wireless, 7, "wired", 500);

  const decoded = decodeOnboardProfile(wired, 7, ENTRY, true);
  assert.equal(decoded.reportRateWireless, 4000);
  assert.equal(decoded.reportRateWired, 500);
  assert.equal(storedCrc(wired), profileCrc(wired));

  assert.throws(() => encodeReportRate(SECTOR_3, 7, "wired", 8000), /Wired report rate/);
});

test("base v1 report rates are encoded as milliseconds, not a table index", () => {
  // LOGAN stores the USB polling interval in milliseconds, exactly like legacy
  // 0x8060: 1 ms is 1000 Hz, 2 ms is 500 Hz. The index encoding (0 = 125 Hz,
  // 3 = 1000 Hz) would write 3 for 1000 Hz and read back as 333 Hz.
  const sector = new Uint8Array(255).fill(0xff);
  sector[0x00] = 0x02; // 500 Hz
  applyCrc(sector);

  const encoded = encodeReportRate(sector, 2, "wired", 1000);
  assert.equal(encoded[0x00], 0x01, "1 ms must encode 1000 Hz on base v1");
  assert.equal(decodeOnboardProfile(encoded, 2, { sector: 1, enabled: true }, false).reportRateWired, 1000);
  assert.equal(storedCrc(encoded), profileCrc(encoded));

  // And back to 500 Hz touches only the rate byte, plus the checksum.
  const back = encodeReportRate(encoded, 2, "wired", 500);
  assert.equal(back[0x00], 0x02);
  for (let index = 1; index < back.length - 2; index += 1) {
    assert.equal(back[index], encoded[index], `byte 0x${index.toString(16)}`);
  }
});

test("profile names round-trip and are held to the region's size", () => {
  const named = encodeProfileName(SECTOR_3, 7, "FPS");
  assert.equal(decodeOnboardProfile(named, 7, ENTRY, true).name, "FPS");
  assert.equal(storedCrc(named), profileCrc(named));

  // A shorter name must not leave the tail of the previous one behind.
  const shorter = encodeProfileName(encodeProfileName(SECTOR_3, 7, "LONG NAME HERE"), 7, "AB");
  assert.equal(decodeOnboardProfile(shorter, 7, ENTRY, true).name, "AB");

  assert.equal(PROFILE_NAME_MAX_CHARS, 23);
  assert.equal(validateProfileName("x".repeat(23), 23), null);
  assert.match(validateProfileName("x".repeat(24), 23) ?? "", /at most 23/);
  assert.match(validateProfileName("   ", 23) ?? "", /Enter a profile name/);
  // Astral characters take two UTF-16 units and would be split by the limit.
  assert.match(validateProfileName("game 🎮", 23) ?? "", /emoji/);
  assert.match(validateProfileName("x", null) ?? "", /no name field/);

  const full = encodeProfileName(SECTOR_3, 7, "x".repeat(23));
  assert.equal(decodeOnboardProfile(full, 7, ENTRY, true).name, "x".repeat(23));
});

test("DPI slot limits are per format, not global", () => {
  const format7 = capabilitiesForFormat(7).dpiStages;
  assert.deepEqual(format7, { maxStages: 5, minDpi: 100, maxDpi: 32000, stepDpi: 50 });

  // Format 1 uses the grid captured from the G402. Uncaptured formats must not
  // borrow either it or format 7's limits.
  assert.deepEqual(capabilitiesForFormat(1).dpiStages, {
    maxStages: 5,
    minDpi: 252,
    maxDpi: 4032,
    stepDpi: 84,
  });
  // Format 8 (Superstrike) is now captured too - see the real-profile decode
  // test below - and its stages land on format 7's grid, but that is
  // confirmed, not borrowed.
  assert.deepEqual(capabilitiesForFormat(8).dpiStages, { maxStages: 5, minDpi: 100, maxDpi: 48000, stepDpi: 50 });
  assert.equal(capabilitiesForFormat(6).dpiStages, null);
  assert.equal(capabilitiesForFormat(null).dpiStages, null);

  const stage = { x: 800, y: 800, lod: 1 };
  assert.match(validateDpiStagePlan({ stages: [stage], defaultIndex: 0 }, null) ?? "", /not known/);
  // Format 8's limits are now known (see the real-capture test above);
  // format 6 (still uncaptured) is the "not known" case here instead.
  assert.throws(() => encodeDpiStages(SECTOR_3, 6, { stages: [stage], defaultIndex: 0 }), /not known/);

  // A hypothetical older format with tighter limits is held to its own.
  const narrow = { maxStages: 2, minDpi: 200, maxDpi: 4000, stepDpi: 100 };
  assert.match(validateDpiStagePlan({ stages: Array(3).fill(stage), defaultIndex: 0 }, narrow) ?? "", /1 to 2/);
  assert.match(validateDpiStagePlan({ stages: [{ ...stage, x: 8000 }], defaultIndex: 0 }, narrow) ?? "", /between 200 and 4000/);
  assert.match(validateDpiStagePlan({ stages: [{ ...stage, x: 850 }], defaultIndex: 0 }, narrow) ?? "", /multiple of 100/);
  assert.equal(validateDpiStagePlan({ stages: [{ x: 800, y: 800, lod: 1 }], defaultIndex: 0 }, narrow), null);

  assert.equal(clampDpi(60, narrow), 200);
  assert.equal(clampDpi(9000, narrow), 4000);
  assert.equal(clampDpi(849, narrow), 800);
  assert.equal(clampDpi(Number.NaN, narrow), 200);
});

test("a legacy format accepts a slot whose lift-off was copied from another slot (G305 slot 3)", () => {
  const limits = capabilitiesForFormat(3).dpiStages;
  const stages = [800, 1200, 1600].map((dpi) => ({ x: dpi, y: dpi, lod: 2 }));
  assert.equal(validateDpiStagePlan({ stages, defaultIndex: 0 }, limits, true), null);
});

test("unwritable DPI stage plans are rejected before they reach flash", () => {
  const limits = capabilitiesForFormat(7).dpiStages;
  const stage = { x: 800, y: 800, lod: 1 };
  assert.equal(validateDpiStagePlan({ stages: [stage], defaultIndex: 0 }, limits), null);

  assert.match(validateDpiStagePlan({ stages: [], defaultIndex: 0 }, limits) ?? "", /1 to 5/);
  assert.match(validateDpiStagePlan({ stages: Array(6).fill(stage), defaultIndex: 0 }, limits) ?? "", /1 to 5/);
  assert.match(validateDpiStagePlan({ stages: [stage], defaultIndex: 1 }, limits) ?? "", /default slot/);

  assert.match(validateDpiStagePlan({ stages: [{ ...stage, x: 60 }], defaultIndex: 0 }, limits) ?? "", /between 100 and 32000/);
  assert.match(validateDpiStagePlan({ stages: [{ ...stage, y: 825 }], defaultIndex: 0 }, limits) ?? "", /multiple of 50/);
  // 0 means "unused", so it cannot be the level of a slot in use.
  assert.match(validateDpiStagePlan({ stages: [{ ...stage, lod: 0 }], defaultIndex: 0 }, limits) ?? "", /lift-off/);
  assert.match(validateDpiStagePlan({ stages: [{ ...stage, lod: 4 }], defaultIndex: 0 }, limits) ?? "", /lift-off/);

  assert.throws(() => encodeDpiStages(SECTOR_3, 7, { stages: [], defaultIndex: 0 }), /1 to 5/);
});

test("lift-off limits come from the profile format, not the model", () => {
  // Format 7 (Pro X Superlight 2) offers all three levels.
  assert.deepEqual(capabilitiesForFormat(7).supportedLods, ["Low", "Medium", "High"]);

  // Format 8 (Superstrike) - a real captured profile stored lift-off byte 2
  // ("Medium") on every DPI stage, so it offers all three levels too.
  assert.deepEqual(capabilitiesForFormat(8).supportedLods, ["Low", "Medium", "High"]);

  // The G402 capture did not expose a lift-off setting for format 1.
  assert.deepEqual(capabilitiesForFormat(1).supportedLods, []);

  // getInfo is allowed to fail, so an absent format must not throw.
  assert.deepEqual(capabilitiesForFormat(null).supportedLods, ["Medium", "High"]);
  assert.deepEqual(capabilitiesForFormat(undefined).supportedLods, ["Medium", "High"]);
  assert.deepEqual(capabilitiesForFormat(99).supportedLods, ["Medium", "High"]);
});

test("the captured format 8 profile matches its own stored CRC", () => {
  // Full 255-byte sector, checksum included: this is what lets format 8 count
  // as verified. A CRC-16 match over that many bytes is not a coincidence.
  assert.equal(profileCrc(SECTOR_1_SUPERSTRIKE), storedCrc(SECTOR_1_SUPERSTRIKE));
  assert.equal(storedCrc(SECTOR_1_SUPERSTRIKE), 0x2a38);
  assert.equal(describeProfileFormat(8).verified, true);
});

test("editing a format 8 DPI stage changes only that stage's DPI and the CRC", () => {
  const before = decodeOnboardProfile(SECTOR_1_SUPERSTRIKE, 8, { sector: 1, enabled: true }, true);
  const stages = before.dpiStages.map((stage) => ({ ...stage }));
  stages[4] = { x: 3000, y: 3000, lod: stages[4].lod };
  const written = encodeDpiStages(SECTOR_1_SUPERSTRIKE, 8, { stages, defaultIndex: 0 }, undefined, false);

  // A valid checksum, and it round-trips through the decoder.
  assert.equal(profileCrc(written), storedCrc(written));
  const after = decodeOnboardProfile(written, 8, { sector: 1, enabled: true }, true);
  assert.deepEqual(after.dpiStages.map((stage) => stage.x), [800, 1200, 1600, 2400, 3000]);
  // Lift-off stayed exactly as read on every stage (this call passes writeLod false).
  assert.deepEqual(after.dpiStages.map((stage) => stage.lod), [2, 2, 2, 2, 2]);

  // Only stage 5's X and Y (0x18-0x1b) and the trailing CRC bytes differ.
  const changed = [...written.keys()].filter((index) => written[index] !== SECTOR_1_SUPERSTRIKE[index]);
  assert.deepEqual(changed, [0x18, 0x19, 0x1a, 0x1b, written.length - 2, written.length - 1]);
});

test("editing a format 8 stage's lift-off changes only that stage's lift-off byte and the CRC", () => {
  const before = decodeOnboardProfile(SECTOR_1_SUPERSTRIKE, 8, { sector: 1, enabled: true }, true);
  const stages = before.dpiStages.map((stage) => ({ ...stage }));
  stages[0] = { ...stages[0], lod: 3 }; // High
  const written = encodeDpiStages(SECTOR_1_SUPERSTRIKE, 8, { stages, defaultIndex: 0 });

  assert.equal(profileCrc(written), storedCrc(written));
  const after = decodeOnboardProfile(written, 8, { sector: 1, enabled: true }, true);
  assert.deepEqual(after.dpiStages.map((stage) => stage.lod), [3, 2, 2, 2, 2]);
  assert.deepEqual(after.dpiStages.map((stage) => stage.x), [800, 1200, 1600, 2400, 3200]);
  // Stage 1's lift-off byte (0x08) and the trailing CRC bytes are all that moved.
  const changed = [...written.keys()].filter((index) => written[index] !== SECTOR_1_SUPERSTRIKE[index]);
  assert.deepEqual(changed, [0x08, written.length - 2, written.length - 1]);
});

test("format 8's DPI stages decode from a real PRO X 2 and PRO X 3 Superstrike capture", () => {
  const decoded = decodeOnboardProfile(SECTOR_1_SUPERSTRIKE, 8, { sector: 1, enabled: true }, true);
  assert.deepEqual(decoded.dpiStages, [
    { x: 800, y: 800, lod: 2 },
    { x: 1200, y: 1200, lod: 2 },
    { x: 1600, y: 1600, lod: 2 },
    { x: 2400, y: 2400, lod: 2 },
    { x: 3200, y: 3200, lod: 2 },
  ]);
  assert.equal(decoded.defaultDpiIndex, 0);
});

test("format 7 counts lift-off levels from one", () => {
  // Captured from G HUB writing the profile on a Pro X Superlight 2: medium to
  // low wrote 0x02 -> 0x01, and low to high wrote 0x01 -> 0x03.
  const format7 = capabilitiesForFormat(7);
  assert.deepEqual(format7.lodEncoding, { Low: 1, Medium: 2, High: 3 });

  for (const [level, raw] of [["Low", 1], ["Medium", 2], ["High", 3]] as const) {
    assert.equal(decodeLiftOffLevel(raw, format7), level);
  }

  // 0 marks an unused DPI stage on this format, so it is not a level.
  assert.equal(decodeLiftOffLevel(0, format7), null);
  assert.equal(decodeLiftOffLevel(null, format7), null);
  assert.equal(decodeLiftOffLevel(undefined, format7), null);
});

test("every format counts lift-off levels from one", () => {
  // 0x2202's enum belongs to the feature, not to a profile format, so the
  // fallback and format 8 use the same numbering format 7 was confirmed on.
  // Counting from zero made "Low" write 0 — the feature's "not supported"
  // value — and reported every level one step too high.
  for (const format of [null, 8, 1, 99]) {
    const capabilities = capabilitiesForFormat(format);
    assert.deepEqual(capabilities.lodEncoding, { Low: 1, Medium: 2, High: 3 }, `format ${format}`);
    assert.equal(decodeLiftOffLevel(1, capabilities), "Low");
    assert.equal(decodeLiftOffLevel(2, capabilities), "Medium");
    assert.equal(decodeLiftOffLevel(3, capabilities), "High");
    // 0 means the sensor has no lift-off control, so it is not a level.
    assert.equal(decodeLiftOffLevel(0, capabilities), null);
  }
});

test("typed bunny-hop times are snapped into range and onto the step", () => {
  assert.equal(clampBunnyHopMs(200), 200, "an already valid value is untouched");
  assert.equal(clampBunnyHopMs(105), 110, "off-step values round to the nearest step");
  assert.equal(clampBunnyHopMs(104), 100);

  // Out of range in either direction snaps to the nearest limit rather than
  // being rejected, so the field can never hold a value the byte cannot store.
  assert.equal(clampBunnyHopMs(50), 100);
  assert.equal(clampBunnyHopMs(0), 100);
  assert.equal(clampBunnyHopMs(-40), 100);
  assert.equal(clampBunnyHopMs(5000), 1000);

  // An empty field reads back as NaN.
  assert.equal(clampBunnyHopMs(Number.NaN), 100);

  // Whatever comes out must satisfy the validator.
  for (const input of [50, 104, 105, 333, 999, 5000, Number.NaN]) {
    assert.equal(validateBunnyHoppingMs(clampBunnyHopMs(input)), null, `clamped ${input}`);
  }
});

test("bunny hopping is not modelled on formats below 7", () => {
  const before = SECTOR_3.slice();
  const after = SECTOR_3.slice();
  after[0x25] = 0x0a;
  applyCrc(after);

  const reproduced = reproduceProfile(before, after, 6);
  assert.notDeepEqual([...reproduced], [...after], "format 6 has no bunny_hopping component");
});

test("reproducing reports the bytes we cannot yet write", () => {
  const before = SECTOR_3.slice();
  const after = SECTOR_3.slice();
  // Lighting is not modelled by any encoder, so it must show up as a difference.
  after[0xd2] ^= 0xff;
  applyCrc(after);

  const reproduced = reproduceProfile(before, after, 7);
  const changed = [...reproduced].flatMap((byte, index) => (byte === after[index] ? [] : [index]));
  assert.ok(changed.includes(0xd2), "an unmodelled field must not silently pass");
});

test("a corrupted byte invalidates the CRC", () => {
  const tampered = SECTOR_3.slice();
  tampered[0x04] ^= 0xff;
  assert.equal(decodeOnboardProfile(tampered, 7, { sector: 3, enabled: true }, true).crcValid, false);
});

test("G502 normal and G-Shift button assignments round-trip without touching other records", () => {
  const normal = encodeButtonAssignment(G502_SECTORS[0], 2, "primary", 5, "DPI Shift");
  const shifted = encodeButtonAssignment(normal, 2, "g-shift", 5, "Cycle profiles");
  const decoded = decodeOnboardProfile(shifted, 2, { sector: 1, enabled: true }, false);
  assert.equal(decoded.buttonAssignments[5]?.action, "DPI Shift");
  assert.equal(decoded.gShiftAssignments[5]?.action, "Cycle profiles");
  assert.deepEqual([...shifted.slice(0x20, 0x20 + 5 * 4)], [...G502_SECTORS[0].slice(0x20, 0x20 + 5 * 4)]);
  assert.equal(decoded.crcValid, true);
});

test("G502 keyboard shortcuts and consumer keys use direct four-byte HID bindings", () => {
  const keyboard = encodeButtonAssignment(G502_SECTORS[0], 2, "primary", 5, { kind: "keyboard", modifiers: 0x03, key: 0x0e });
  assert.deepEqual([...keyboard.slice(0x20 + 5 * 4, 0x20 + 6 * 4)], [0x80, 0x02, 0x03, 0x0e]);
  const media = encodeButtonAssignment(keyboard, 2, "g-shift", 5, { kind: "consumer", usage: 0x00cd });
  assert.deepEqual([...media.slice(0x60 + 5 * 4, 0x60 + 6 * 4)], [0x80, 0x03, 0x00, 0xcd]);
  assert.equal(profileCrc(media), storedCrc(media));
});

/** Issue #159: a PRO X Wireless (PID 0xc094, main app MPM25.01_B0018). */
const SUPERLIGHT_C094_INFO_REPLY = bytes("01 0d 00 01 04 01 05 01 05 10 00 ff 0a 04 00 00");
/** Its sector 1, untouched from the factory, CRC `dd 75` intact. */
const SUPERLIGHT_C094_SECTOR_1 = (() => {
  const sector = new Uint8Array(255).fill(0xff);
  sector.set(bytes("01 00 00 20 03 00 00 00 00 00 00 00 00 ff ff ff"), 0x00);
  sector.set(bytes("ff 00 ff ff ff ff ff ff ff ff ff ff ff ff ff ff"), 0x10);
  sector.set(bytes("80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08"), 0x20);
  sector.set(bytes("80 01 00 10 ff ff ff ff ff ff ff ff ff ff ff ff"), 0x30);
  sector.set(bytes("00 00 00 00 00 00 1f 40 00 00 00 00 00 00 00 00"), 0xd0);
  sector.set(bytes("00 1f 40 00 00 00 ff ff ff ff ff ff ff ff ff ff"), 0xe0);
  sector.set(bytes("ff ff ff ff ff ff ff ff ff ff ff ff ff dd 75"), 0xf0);
  return sector;
})();

test("the PRO X Wireless (0xc094) reports format 4, a base-v1 scalar table", () => {
  // Issue #159: this exact PID was assumed to be format 7 like the Superlight
  // 2, but a real dump reports format 4 — v1 storage, no per-stage lift-off.
  assert.deepEqual(parseProfilesInfo(SUPERLIGHT_C094_INFO_REPLY), {
    memoryModelId: 1,
    profileFormatId: 4,
    macroFormatId: 1,
    profileCount: 5,
    buttonCount: 5,
    sectorCount: 16,
    sectorSize: 255,
  });
  const profile = decodeOnboardProfile(
    SUPERLIGHT_C094_SECTOR_1,
    4,
    { sector: 1, enabled: true },
    true,
  );
  assert.equal(profile.crcValid, true);
  assert.equal(profile.reportRateWireless, 1000);
  assert.deepEqual(profile.dpiStages, [{ x: 800, y: 800, lod: 0 }]);
  assert.equal(profile.defaultDpiIndex, 0);
  // There is no lift-off byte in a base-v1 layout, so the format-7 product
  // guard has nothing to refuse on this device.
  assert.equal(isLodWritableForProduct(4, 0xc094), true);
});

test("only the per-stage lift-off byte is refused on the original G Pro X Superlight (PID 0xc094)", () => {
  // Format 7's DPI-stage triplet layout (x/y/lift-off) was only confirmed
  // against a Pro X Superlight 2 dump. A 0xc094 was reported to reject the
  // lift-off byte on hardware (HID++ error 0x05) as if it were that older
  // board; the dump above shows a 0xc094 actually reports format 4, so the
  // guard only stays for the case where one ever reports a v6 format.
  // Everything else format 7 carries stays writable — the guard is scoped to
  // the one unverified field, not the whole profile.
  assert.equal(describeProfileFormat(7).writable, true);
  assert.equal(isProfileWritable(7), true);
  assert.equal(isLodWritableForProduct(7, 0xc094), false);
  // Other format-7 devices (e.g. the Superlight 2) are unaffected.
  assert.equal(isLodWritableForProduct(7, 0xc099), true);
  assert.equal(isLodWritableForProduct(7, null), true);
  assert.equal(isLodWritableForProduct(7, undefined), true);
  // Unwritable formats stay refused regardless of product id.
  assert.equal(isLodWritableForProduct(1, 0xc099), false);
  assert.equal(isLodWritableForProduct(null, 0xc099), false);
  // Format 8 (PRO X 2 / PRO X 3 Superstrike) is writable in the testing phase,
  // including its per-stage lift-off byte.
  assert.equal(isProfileWritable(8), true);
  assert.equal(isLodWritableForProduct(8, 0xc0a9), true);
  assert.equal(isLodWritableForProduct(8, null), true);
});

test("encodeDpiStages preserves the existing lift-off byte when writeLod is false", () => {
  const sector = new Uint8Array(255).fill(0xff);
  const layout = layoutForFormat(7);
  const base = layout.dpi! + 2;
  sector[base + 4] = 0x02; // pre-existing, hardware-set lift-off byte
  const plan = {
    defaultIndex: 0,
    stages: [{ x: 800, y: 800, lod: 1 }],
  };
  const encoded = encodeDpiStages(sector, 7, plan, undefined, false);
  assert.equal(encoded[base], 0x20); // x low byte (800 = 0x0320)
  assert.equal(encoded[base + 4], 0x02); // lift-off byte left untouched
});

test("the PRO X 3 Superstrike's cable carries the full rate range; the PRO X 2's stays at 1 kHz", () => {
  // Same profile format (8), different USB interfaces. A PRO X 3 diagnostic on
  // the cable advertises every rate through 8000 Hz (0x8061 mask 0x7f).
  const x3 = reportRateCapabilitiesFor(8, "C0A9");
  assert.deepEqual(x3, { wirelessMaxHz: 8000, wiredMaxHz: 8000 });
  assert.deepEqual(reportRatesFor(x3, "wired"), [125, 250, 500, 1000, 2000, 4000, 8000]);
  assert.equal(reportRateCapabilitiesFor(8, "c0a9")?.wiredMaxHz, 8000, "the transport id is case-insensitive");

  const x2 = reportRateCapabilitiesFor(8, "C0A8");
  assert.deepEqual(x2, { wirelessMaxHz: 8000, wiredMaxHz: 1000 });
  assert.deepEqual(reportRatesFor(x2, "wired"), [125, 250, 500, 1000]);
  assert.deepEqual(reportRatesFor(x2, "wireless"), [125, 250, 500, 1000, 2000, 4000, 8000]);
});

test("an unknown or unreported USB transport id keeps the format's own ceilings", () => {
  assert.deepEqual(reportRateCapabilitiesFor(8, null), capabilitiesForFormat(8).reportRates);
  assert.deepEqual(reportRateCapabilitiesFor(8, undefined), capabilitiesForFormat(8).reportRates);
  assert.deepEqual(reportRateCapabilitiesFor(8, "FFFF"), capabilitiesForFormat(8).reportRates);
  // A format whose ceilings were never captured stays unknown, whatever the id.
  assert.equal(reportRateCapabilitiesFor(6, "C0A9"), null);
  assert.equal(reportRateCapabilitiesFor(null, "C0A9"), null);
});

test("an 8000 Hz cable rate encodes for the PRO X 3 only, touching just that byte and the CRC", () => {
  const x3 = reportRateCapabilitiesFor(8, "C0A9");
  const written = encodeReportRate(SECTOR_1_SUPERSTRIKE, 8, "wired", 8000, x3);
  const offset = layoutForFormat(8).reportRateWired!;
  assert.equal(written[offset], 6, "8000 Hz is the last entry of the rate table");
  assert.equal(profileCrc(written), storedCrc(written));
  const changed = [...written.keys()].filter((index) => written[index] !== SECTOR_1_SUPERSTRIKE[index]);
  assert.deepEqual(changed, [offset, written.length - 2, written.length - 1]);

  // The PRO X 2's cable, and a caller that names no override, still refuse it.
  assert.throws(() => encodeReportRate(SECTOR_1_SUPERSTRIKE, 8, "wired", 8000, reportRateCapabilitiesFor(8, "C0A8")));
  assert.throws(() => encodeReportRate(SECTOR_1_SUPERSTRIKE, 8, "wired", 8000));
});

test("the stored HITS block reads back as the live values the mouse reports", () => {
  // Bytes 0x26-0x2b of a real PRO X 3 Superstrike profile: 14 08 0c | 14 08 0c,
  // i.e. actuation 5, sensitivity 2 with rapid trigger off, haptics 3, twice.
  const stored = { actuation: 5, rapidTrigger: 2, haptics: 3, rapidTriggerEnabled: false };
  assert.deepEqual(decodeAnalogButtons(SECTOR_1_SUPERSTRIKE, 8), [stored, stored]);
  assert.equal(decodeAnalogButtons(SECTOR_1_SUPERSTRIKE, 7), null, "only format 8 and up carries the block");
});

test("saving HITS into a format 8 profile changes only those bytes and the CRC", () => {
  // What a Both-buttons apply of actuation 8 / haptics 2 would store.
  const values = { actuation: 8, rapidTrigger: 2, haptics: 2, rapidTriggerEnabled: false };
  const written = encodeAnalogButtons(SECTOR_1_SUPERSTRIKE, 8, [{ button: 0, ...values }, { button: 1, ...values }]);
  assert.equal(profileCrc(written), storedCrc(written));
  assert.deepEqual(decodeAnalogButtons(written, 8), [values, values]);
  const changed = [...written.keys()].filter((index) => written[index] !== SECTOR_1_SUPERSTRIKE[index]);
  // 0x26 / 0x29 actuation, 0x28 / 0x2b haptics; the rapid-trigger bytes were already 0x08.
  assert.deepEqual(changed, [0x26, 0x28, 0x29, 0x2b, written.length - 2, written.length - 1]);
});

test("HITS in the profile: one button at a time, the on/off bit, and the checks", () => {
  // Only the right button changes; the left keeps its stored values.
  const rightOnly = encodeAnalogButtons(SECTOR_1_SUPERSTRIKE, 8, [
    { button: 1, actuation: 5, rapidTrigger: 3, haptics: 4, rapidTriggerEnabled: true },
  ]);
  assert.deepEqual(decodeAnalogButtons(rightOnly, 8), [
    { actuation: 5, rapidTrigger: 2, haptics: 3, rapidTriggerEnabled: false },
    { actuation: 5, rapidTrigger: 3, haptics: 4, rapidTriggerEnabled: true },
  ]);
  assert.equal(rightOnly[0x2a], 0x0d, "sensitivity 3 with the switch on, as G HUB writes it");

  // Naming no state keeps the stored on/off bit, in either direction.
  assert.equal(encodeAnalogButtons(rightOnly, 8, [{ button: 1, actuation: 5, rapidTrigger: 4, haptics: 4 }])[0x2a], 0x11);
  assert.equal(encodeAnalogButtons(SECTOR_1_SUPERSTRIKE, 8, [{ button: 0, actuation: 5, rapidTrigger: 4, haptics: 3 }])[0x27], 0x10);

  assert.throws(() => encodeAnalogButtons(SECTOR_1_SUPERSTRIKE, 7, [{ button: 0, actuation: 5, rapidTrigger: 2, haptics: 3 }]), /no analog button/);
  assert.throws(() => encodeAnalogButtons(SECTOR_1_SUPERSTRIKE, 8, [{ button: 2, actuation: 5, rapidTrigger: 2, haptics: 3 }]), /left and right/);
  assert.throws(() => encodeAnalogButtons(SECTOR_1_SUPERSTRIKE, 8, [{ button: 0, actuation: 64, rapidTrigger: 2, haptics: 3 }]), /outside/);
});

test("format 8 factory sector is the captured G HUB reset image", () => {
  assert.equal(supportsFactoryReset(8), true);
  const factory = factoryProfileForFormat(8, 255);
  assert.ok(factory);
  assert.deepEqual([...factory], [...SECTOR_1_SUPERSTRIKE]);
  assert.equal(profileCrc(factory), storedCrc(factory));
  assert.equal(storedCrc(factory), 0x2a38);
  assert.equal(factoryProfileForFormat(8, 256), null);
});

test("format 8 factory directory lists sectors 1 to 5 with only the first enabled, CRC 0x4037", () => {
  const directory = factoryDirectoryForFormat(8, 255);
  assert.ok(directory);
  assert.equal(directory.length, 255);
  assert.equal(profileCrc(directory), storedCrc(directory));
  assert.equal(storedCrc(directory), 0x4037);
  assert.deepEqual([...directory.slice(0, 24)], [0, 1, 1, 255, 0, 2, 0, 255, 0, 3, 0, 255, 0, 4, 0, 255, 0, 5, 0, 255, 255, 255, 255, 255]);
  assert.deepEqual(parseDirectory(directory).map((entry) => [entry.sector, entry.enabled]), [[1, true], [2, false], [3, false], [4, false], [5, false]]);
  assert.equal(factoryDirectoryForFormat(7, 255), null, "only captured for format 8");
  assert.equal(factoryDirectoryForFormat(8, 256), null);
});

test("a directory is blank only when it lists no profiles", () => {
  assert.equal(isBlankDirectory(new Uint8Array(255).fill(0xff)), true);
  assert.equal(isBlankDirectory(new Uint8Array(255)), true);
  assert.equal(isBlankDirectory(factoryDirectoryForFormat(8, 255)!), false);
  assert.equal(isBlankDirectory(new Uint8Array(2)), false, "a short read is not proof of blank");
});

test("a macro sector ends in a checksum the mouse accepts", () => {
  const macro = encodeMacroSector(255, [{ key: 0x04, modifiers: 0x01, delayMs: 0 }]);
  assert.equal(profileCrc(macro), storedCrc(macro));
});

test("a macro that would cover the checksum is refused", () => {
  const chords = [0x04, 0x05, 0x06, 0x07, 0x08].map((key, index) => ({ key, modifiers: 0, delayMs: index === 1 ? 10 : 0 }));
  assert.throws(() => encodeMacroSector(35, chords), /too long/);
  assert.equal(encodeMacroSector(36, chords)[33], 0xff);
});

test("repeat while holding ends with its code and toggle is refused", () => {
  const a = [{ key: 0x04, modifiers: 0, delayMs: 0 }];
  const tap = [0x43, 0, 0x04, 0x44, 0, 0x04];
  assert.deepEqual([...encodeMacroSector(36, a).slice(0, 7)], [...tap, 0xff]);
  assert.deepEqual([...encodeMacroSector(36, a, { kind: "hold" }).slice(0, 8)], [...tap, 0x02, 0xff]);
  assert.throws(() => encodeMacroSector(36, a, { kind: "toggle" } as never), /Toggle/);
});

test("a key keeps its hold time and the pause after its release, which spaces the passes of repeat while holding", () => {
  const a = [{ key: 0x04, modifiers: 0, delayMs: 0, holdMs: 30, gapMs: 100 }];
  const played = [0x43, 0, 0x04, 0x40, 0, 30, 0x44, 0, 0x04, 0x40, 0, 100];
  assert.deepEqual([...encodeMacroSector(36, a).slice(0, 13)], [...played, 0xff]);
  assert.deepEqual([...encodeMacroSector(36, a, { kind: "hold" }).slice(0, 14)], [...played, 0x02, 0xff]);
  assert.throws(() => encodeMacroSector(36, [{ ...a[0]!, holdMs: 0x10000 }]), /invalid key, modifier, or delay/);
  assert.throws(() => encodeMacroSector(36, [{ ...a[0]!, gapMs: -1 }]), /invalid key, modifier, or delay/);
});

test("a sequence waits for the release before its release part", () => {
  const macro = encodeMacroSector(36, [{ key: 0x04, modifiers: 0, delayMs: 0 }], {
    kind: "sequence",
    release: [{ key: 0x05, modifiers: 0, delayMs: 0 }],
  });
  assert.deepEqual([...macro.slice(0, 14)], [0x43, 0, 0x04, 0x44, 0, 0x04, 0x01, 0x43, 0, 0x05, 0x44, 0, 0x05, 0xff]);
  assert.equal(profileCrc(macro), storedCrc(macro));
});

test("a delay before the first key of either part is kept", () => {
  const macro = encodeMacroSector(36, [{ key: 0x04, modifiers: 0, delayMs: 250 }], {
    kind: "sequence",
    release: [{ key: 0x05, modifiers: 0, delayMs: 250 }],
  });
  assert.deepEqual([...macro.slice(0, 20)], [0x40, 0x00, 0xfa, 0x43, 0, 0x04, 0x44, 0, 0x04, 0x01, 0x40, 0x00, 0xfa, 0x43, 0, 0x05, 0x44, 0, 0x05, 0xff]);
});

test("a sequence may have only a release part", () => {
  const macro = encodeMacroSector(36, [], { kind: "sequence", release: [{ key: 0x05, modifiers: 0, delayMs: 0 }] });
  assert.deepEqual([...macro.slice(0, 8)], [0x01, 0x43, 0, 0x05, 0x44, 0, 0x05, 0xff]);
});

const G309_PROFILE = Uint8Array.from([
  0x03, 0x03, 0x03, 0x00, 0x90, 0x01, 0x00, 0x00, 0x00, 0x20, 0x03, 0x00, 0x00, 0x00, 0xb0, 0x04,
  0x00, 0x00, 0x00, 0x40, 0x06, 0x00, 0x00, 0x00, 0x60, 0x09, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0xff, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x3c, 0x00, 0x2c, 0x01,
  0x80, 0x01, 0x00, 0x01, 0x80, 0x01, 0x00, 0x02, 0x80, 0x01, 0x00, 0x04, 0x80, 0x01, 0x00, 0x08,
  0x80, 0x01, 0x00, 0x10, 0x90, 0x05, 0x00, 0x00, 0x90, 0x05, 0x00, 0x00, 0x90, 0x05, 0x00, 0x00,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x32, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x17, 0x4c,
]);

test("a real G309 profile decodes on format 6, so format 6 is verified and writable", () => {
  assert.equal(G309_PROFILE.length, 255);
  assert.equal(profileCrc(G309_PROFILE), storedCrc(G309_PROFILE));
  const profile = decodeOnboardProfile(G309_PROFILE, 6, { sector: 1, enabled: true }, true);
  assert.equal(profile.crcValid, true);
  assert.deepEqual(profile.dpiStages.map((stage) => stage.x), [400, 800, 1200, 1600, 2400]);
  assert.equal(profile.reportRateWireless, 1000);
  assert.equal(profile.powerSaveTimeoutSeconds, 60);
  assert.equal(profile.powerOffTimeoutSeconds, 300);
  assert.deepEqual(
    profile.buttonAssignments.slice(0, 6).map((button) => button.action),
    ["Left click", "Right click", "Middle click", "Back", "Forward", "Cycle DPI"],
  );
  assert.equal(describeProfileFormat(6).verified, true);
  assert.equal(isProfileWritable(6), true);
  assert.equal(capabilitiesForFormat(6).dpiStages, null);
});

/** Profile sector 1 read from a wired G502 X PLUS that reports format 10. */
const G502_X_PLUS_FORMAT_10_PROFILE = bytes(`
  01 01 01 00 00 dc 05 00 00 00 00 00 00 ff ff ff
  ff 01 ff ff 03 03 ff ff ff ff ff ff 3c 00 2c 01
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  80 01 00 20 80 01 00 10 90 01 00 00 90 02 00 00
  80 00 ff ff 80 01 00 80 80 01 00 40 ff ff ff ff
  ff ff ff ff ff ff 20 03 b0 04 40 06 60 09 80 0c
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff
  00 00 00 00 00 00 00 00 00 00 00 01 ff ff ff 02
  00 00 00 00 00 00 10 00 00 00 00 00 00 20 64 00
  00 00 00 00 00 00 00 00 00 00 00 00 02 5d 81
`);

test("decodes a format-10 G502 X PLUS profile on base v1", () => {
  assert.equal(profileCrc(G502_X_PLUS_FORMAT_10_PROFILE), storedCrc(G502_X_PLUS_FORMAT_10_PROFILE));
  const profile = decodeOnboardProfile(G502_X_PLUS_FORMAT_10_PROFILE, 10, { sector: 1, enabled: true }, true);
  // The mouse ran this stage at 1500 x 1200: the Y table at 0x56 holds 800/1200/1600/2400/3200.
  assert.deepEqual(profile.dpiStages, [{ x: 1500, y: 1200, lod: 0 }]);
  // Stored as slot 2 of 5; the only stage in use is index 0.
  assert.equal(profile.defaultDpiIndex, 0);
  assert.equal(profile.reportRateWired, 1000);
  // Three fewer than formats 1-5: the Y table takes their place. The mouse has 11.
  assert.equal(profile.buttonAssignments.length, 13);
  assert.deepEqual(describeProfileFormat(10), { id: 10, name: "FORMAT 10", base: "v1", supported: true, verified: true, writable: true });
  assert.equal(supportsOnboardMacros(10), false);
});

test("a format-10 DPI change keeps every byte outside the DPI table and CRC", () => {
  const next = encodeDpiStages(G502_X_PLUS_FORMAT_10_PROFILE, 10, { stages: [{ x: 1600, y: 1600, lod: 0 }], defaultIndex: 0 });
  const changed = [...next.keys()].filter((index) => next[index] !== G502_X_PLUS_FORMAT_10_PROFILE[index]);
  assert.ok(changed.every((index) => (index >= 1 && index < 13) || index === 0x56 || index === 0x57 || index >= 253), `changed ${changed}`);
  assert.equal(profileCrc(next), storedCrc(next));
  assert.deepEqual(decodeOnboardProfile(next, 10, { sector: 1, enabled: true }, true).dpiStages.map((stage) => [stage.x, stage.y]), [[1600, 1600]]);
  assert.deepEqual([...next.slice(0x56, 0x58)], [0x40, 0x06]);
  const split = encodeDpiStages(G502_X_PLUS_FORMAT_10_PROFILE, 10, { stages: [{ x: 1600, y: 800, lod: 0 }], defaultIndex: 0 });
  assert.deepEqual(decodeOnboardProfile(split, 10, { sector: 1, enabled: true }, true).dpiStages, [{ x: 1600, y: 800, lod: 0 }]);
});

test("a format-10 button write cannot reach the Y DPI table", () => {
  const sector = G502_X_PLUS_FORMAT_10_PROFILE;
  const last = encodeButtonAssignment(sector, 10, "primary", 12, "Disabled");
  assert.deepEqual(last.slice(0x56, 0x60), sector.slice(0x56, 0x60));
  assert.throws(() => encodeButtonAssignment(sector, 10, "primary", 13, "Disabled"), /outside this profile format/);
  assert.equal(describeOffset(10, 0x56), "dpi_y +0");
});

test("reproducing a format-10 profile carries the Y table", () => {
  const after = encodeDpiStages(G502_X_PLUS_FORMAT_10_PROFILE, 10, { stages: [{ x: 1600, y: 800, lod: 0 }], defaultIndex: 0 });
  assert.deepEqual(reproduceProfile(G502_X_PLUS_FORMAT_10_PROFILE, after, 10).slice(0x56, 0x60), after.slice(0x56, 0x60));
});

test("a macro step can press mouse buttons instead of a key", () => {
  const click = { key: 0, buttons: 0x01, modifiers: 0, delayMs: 0 };
  assert.deepEqual([...encodeMacroSector(36, [click]).slice(0, 7)], [0x41, 0, 0x01, 0x42, 0, 0x01, 0xff]);
  const shiftBack = { key: 0, buttons: 0x08, modifiers: 0x02, delayMs: 5, holdMs: 20, gapMs: 30 };
  assert.deepEqual([...encodeMacroSector(36, [shiftBack], { kind: "hold" }).slice(0, 23)], [
    0x40, 0, 5, 0x43, 0x02, 0, 0x41, 0, 0x08, 0x40, 0, 20, 0x42, 0, 0x08, 0x44, 0x02, 0, 0x40, 0, 30, 0x02, 0xff,
  ]);
  assert.deepEqual(macroJumpTargets(encodeMacroSector(36, [shiftBack, click])), []);
});

test("a macro step needs either a key or mouse buttons", () => {
  const step = { key: 0x04, modifiers: 0, delayMs: 0 };
  assert.throws(() => encodeMacroSector(36, [{ ...step, key: 0 }]), /invalid key/);
  assert.throws(() => encodeMacroSector(36, [{ ...step, buttons: 1 }]), /invalid key/);
  assert.throws(() => encodeMacroSector(36, [{ ...step, key: 0, buttons: 0x10000 }]), /invalid key/);
  assert.throws(() => encodeMacroSector(36, [{ ...step, key: 0, buttons: 1.5 }]), /invalid key/);
});
