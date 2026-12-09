import assert from "node:assert/strict";
import test from "node:test";

import {
  LOGITECH_ADDITIONAL_KEY_FLAG,
  LOGITECH_MAPPING_FLAG,
  buildControlReportingWrite,
  decodeControlInfo,
  decodeControlReporting,
  decodeDivertedButtonsEvent,
  decodeDivertedRawXyEvent,
  logitechControlName,
  remappableControlTargets,
} from "./controls.js";
import {
  LOGITECH_POINTER_SPEED_DEFAULT,
  LOGITECH_POINTER_SPEED_MAX,
  LOGITECH_POINTER_SPEED_MIN,
  buildAngleSnappingWrite,
  buildForceButtonWrite,
  buildHostFriendlyNameWrites,
  buildLegacyHiresScrollingWrite,
  buildMultiplatformWrite,
  buildPointerSpeedWrite,
  decodeAngleSnapping,
  decodeForceButtonCount,
  decodeForceButtonInfo,
  decodeForceButtonValue,
  decodeLegacyHiresScrolling,
  decodeMultiplatformDescriptor,
  decodeMultiplatformInfo,
  decodePointerSpeed,
} from "./options.js";

test("0x1B04 normalizes wire mappedTo 0x0000 to the control's own id and preserves additionalFlags", () => {
  const info = decodeControlInfo([0x00, 0xc3, 0x00, 0x9c, 0x31, 0x00, 0x02, 0x03, 0x05])!;
  assert.equal(info.additionalFlags, LOGITECH_ADDITIONAL_KEY_FLAG.rawXy | LOGITECH_ADDITIONAL_KEY_FLAG.analyticsKeyEvents);

  // Many MX/Bolt mice return 0x0000 for an unremapped button (Solaar / familiar).
  const reporting = decodeControlReporting([0x00, 0xc3, 0x00, 0x00, 0x00, 0x00])!;
  assert.equal(reporting.controlId, 0x00c3);
  assert.equal(reporting.mappedTo, 0x00c3);
  assert.equal(reporting.diverted, false);
});

test("0x1B04 always allows restoring a control to itself when its groupMask is non-zero", () => {
  const special = decodeControlInfo([0x00, 0xc3, 0x00, 0x9c, 0x31, 0x00, 0x03, 0x03, 0x05])!;
  const middle = decodeControlInfo([0x00, 0x52, 0x00, 0x3a, 0x31, 0x00, 0x02, 0x03, 0x05])!;
  const targets = remappableControlTargets(special, [middle, special]);
  assert.deepEqual(targets, [0x0052, 0x00c3]);
});

test("0x1B04 builds diversion/rawXY reporting writes and refuses persistent diversion by default", () => {
  // Set diverted + rawXY: (0x01|0x02) | (0x10|0x20) = 0x33
  assert.deepEqual(
    buildControlReportingWrite(0x00c3, {
      setFlags: LOGITECH_MAPPING_FLAG.diverted | LOGITECH_MAPPING_FLAG.rawXy,
    }),
    [0x00, 0xc3, 0x33, 0x00, 0x00],
  );
  // Clear diverted + rawXY: valid bits only (0x02 | 0x20 = 0x22)
  assert.deepEqual(
    buildControlReportingWrite(0x00c3, {
      clearFlags: LOGITECH_MAPPING_FLAG.diverted | LOGITECH_MAPPING_FLAG.rawXy,
    }),
    [0x00, 0xc3, 0x22, 0x00, 0x00],
  );
  assert.throws(() =>
    buildControlReportingWrite(0x00c3, { setFlags: LOGITECH_MAPPING_FLAG.persistentlyDiverted }),
  );
});

test("0x1B04 decodes diverted button and signed raw-XY gesture notifications", () => {
  assert.deepEqual(decodeDivertedButtonsEvent([0x00, 0xc3, 0x00, 0x53, 0x00, 0x00, 0x00, 0x00]), [0x00c3, 0x0053]);
  assert.deepEqual(decodeDivertedButtonsEvent([0x00, 0x00, 0x00, 0x00]), []);
  assert.deepEqual(decodeDivertedRawXyEvent([0xff, 0xfe, 0x00, 0x03]), { dx: -2, dy: 3 });
  assert.equal(decodeDivertedRawXyEvent([0x00, 0x01]), null);
  assert.equal(logitechControlName(0x00ed), "DPI change");
  assert.equal(logitechControlName(0x1005), "G5");
});

test("0x19C0 Force Sensing Button decodes MX Master 4 capture and encodes writes", () => {
  assert.equal(decodeForceButtonCount([0x01]), 1);
  // Captured MX Master 4 values from familiar: flags=1, default=4630, max=6158, min=3704
  const info = decodeForceButtonInfo(0, [0x00, 0x01, 0x12, 0x16, 0x18, 0x0e, 0x0e, 0x78]);
  assert.deepEqual(info, {
    index: 0,
    changeable: true,
    defaultForce: 4630,
    maxForce: 6158,
    minForce: 3704,
  });
  assert.equal(decodeForceButtonValue([0x12, 0x16]), 4630);
  assert.deepEqual(buildForceButtonWrite(0, 4630), [0x00, 0x12, 0x16]);
  assert.throws(() => buildForceButtonWrite(0, -1));
});

test("0x2205 Pointer Speed, 0x2120 Hi-Res Scrolling, 0x2230 Angle Snapping, 0x4531 MultiPlatform, and 0x1815 host names", () => {
  assert.equal(decodePointerSpeed([0x01, 0x00]), LOGITECH_POINTER_SPEED_DEFAULT);
  assert.deepEqual(buildPointerSpeedWrite(LOGITECH_POINTER_SPEED_MIN), [0x00, 0x2e]);
  assert.deepEqual(buildPointerSpeedWrite(LOGITECH_POINTER_SPEED_MAX), [0x01, 0xff]);
  assert.throws(() => buildPointerSpeedWrite(0x0010));

  assert.equal(decodeLegacyHiresScrolling([0x01]), true);
  assert.equal(decodeLegacyHiresScrolling([0x00]), false);
  assert.deepEqual(buildLegacyHiresScrollingWrite(true), [0x01]);

  assert.equal(decodeAngleSnapping([0x01]), true);
  assert.deepEqual(buildAngleSnappingWrite(false), [0x00]);

  const mpInfo = decodeMultiplatformInfo([0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x01]);
  assert.deepEqual(mpInfo, { settable: true, descriptorCount: 2, currentPlatform: 1 });
  const desc = decodeMultiplatformDescriptor([0x01, 0x00, 0x24, 0x00, 0x00, 0x00, 0x00, 0x00]);
  assert.deepEqual(desc, {
    platformIndex: 1,
    osFlags: 0x2400,
    osNames: ["macOS", "Linux"],
    fromVersion: 0,
    toVersion: 0,
  });
  assert.deepEqual(buildMultiplatformWrite(1), [0xff, 0x01]);

  const chunks = buildHostFriendlyNameWrites(1, "My Linux Workstation");
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0]![0], 1);
  assert.equal(chunks[0]![1], 0);
  assert.equal(chunks[1]![1], 14);
});
