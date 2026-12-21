import assert from "node:assert/strict";
import test from "node:test";

import {
  RAZER_LANDING_MAX,
  RAZER_LANDING_MIN,
  RAZER_LIFT_OFF_MAX,
  RAZER_LIFT_OFF_MIN,
  RAZER_PACKET_LENGTH,
  RAZER_READ,
  RAZER_STATUS,
  RAZER_TRANSACTION_ID,
  RAZER_TRANSACTION_ID_3F,
  RAZER_WRITE,
  RazerProtocolError,
  decodeBatteryPercent,
  decodeCharging,
  decodeDpi,
  decodeDpiStages,
  decodeExtendedPollingRate,
  decodeFirmwareVersion,
  decodeLegacyPollingRate,
  decodeLiftOff,
  decodeLowPowerThreshold,
  decodeRazerResponse,
  decodeSerial,
  decodeSleepTimeout,
  encodeRazerRequest,
  razerChecksum,
  razerReadDpiCommand,
  razerReadDpiStagesCommand,
  razerSetDpiCommand,
  razerSetDpiStagesCommand,
  razerSetExtendedPollingCommand,
  razerSetLegacyPollingCommand,
  razerMaxLanding,
  razerSetLiftOffCommand,
  razerSetTrackingDistanceCommand,
  razerEnableAsymmetricLiftOffCommand,
  razerEnableAsymmetricLiftOffCanonicalCommand,
  razerEnableSensorCalibrationCommand,
  razerSetLowPowerThresholdCommand,
  razerSetSleepTimeoutCommand,
  RAZER_BUTTON_CONTROLS,
  RAZER_BUTTON_CONTROL_LABEL,
  RAZER_BUTTON_MAPPINGS,
  RAZER_BUTTON_TRANSACTION_ID,
  RAZER_LOCKED_BUTTON_CONTROL,
  RAZER_TOGGLE_CONTROLS,
  RAZER_TOGGLE_CONTROL_INFO,
  razerDecodeButtonMapping,
  razerDecodeKeymapTable,
  razerDecodeKeyboardMapping,
  razerKeyLabel,
  razerDecodeToggleControl,
  razerReadButtonMappingCommand,
  razerReadToggleControlCommand,
  razerSetButtonMappingCommand,
  razerSetKeyboardMappingCommand,
  razerSetToggleControlCommand,
  RAZER_BACKLIGHT_BRIGHTNESS_READ,
  RAZER_LED,
  decodeBacklightBrightness,
  razerReadExtendedBrightnessCommand,
  razerSetExtendedBrightnessCommand,
  razerSetExtendedEffectCommand,
  razerSetBacklightBrightnessCommand,
  razerSetStandardEffectCommand,
  type RazerStandardEffect,
} from "@openmouse/protocol/razer";

/**
 * Fixtures are Viper V3 Pro (firmware 1.12) captures. Only the firmware reply
 * was logged with its trailing checksum intact, so it is the one fixture that
 * pins the checksum to hardware; the rest re-derive it.
 */
function reply(bytes: string, checksum?: number): Uint8Array {
  const packet = new Uint8Array(RAZER_PACKET_LENGTH);
  packet.set(bytes.trim().split(/\s+/).map((byte) => Number.parseInt(byte, 16)));
  packet[88] = checksum ?? razerChecksum(packet);
  return packet;
}

test("the checksum matches a reply captured from the mouse", () => {
  const captured = reply("02 1f 00 00 00 02 00 81 01 0c", 0x8e);

  assert.equal(razerChecksum(captured), 0x8e);
});

test("requests carry the transaction id, command and checksum", () => {
  const packet = encodeRazerRequest(RAZER_READ.firmware);

  assert.equal(packet.length, RAZER_PACKET_LENGTH);
  assert.equal(packet[1], RAZER_TRANSACTION_ID);
  assert.equal(packet[5], 0x02);
  assert.equal(packet[6], 0x00);
  assert.equal(packet[7], 0x81);
  assert.equal(packet[88], 0x83);
  assert.equal(packet[88], razerChecksum(packet));
});

test("a request can carry the older transaction id the Essential family uses", () => {
  const packet = encodeRazerRequest(RAZER_READ.firmware, RAZER_TRANSACTION_ID_3F);

  assert.equal(packet[1], 0x3f);
  assert.equal(packet[5], 0x02);
  assert.equal(packet[7], 0x81);
  assert.equal(packet[88], razerChecksum(packet));
});

test("the transaction id sits outside the checksummed range", () => {
  // OpenRazer checksums bytes 2..87, so the same command checksums identically
  // on either transaction id. A mismatch here would mean the range is wrong.
  const modern = encodeRazerRequest(RAZER_READ.dpi, RAZER_TRANSACTION_ID);
  const legacy = encodeRazerRequest(RAZER_READ.dpi, RAZER_TRANSACTION_ID_3F);

  assert.notEqual(modern[1], legacy[1]);
  assert.equal(modern[88], legacy[88]);
});

test("legacy polling divisors match the documented Essential rate codes", () => {
  // 0x01 = 1000 Hz, 0x02 = 500 Hz, 0x08 = 125 Hz.
  for (const [hz, code] of [[1000, 0x01], [500, 0x02], [125, 0x08]] as const) {
    assert.equal(encodeRazerRequest(razerSetLegacyPollingCommand(hz))[8], code);
  }
});

test("request arguments are placed after the header", () => {
  const packet = encodeRazerRequest(RAZER_READ.dpiStages);

  assert.equal(packet[5], 0x26);
  assert.equal(packet[8], 0x00);
});

test("replies decode to their arguments", () => {
  const args = decodeRazerResponse(reply("02 1f 00 00 00 02 00 81 01 0c"), RAZER_READ.firmware);

  assert.equal(args.length, 2);
  assert.equal(decodeFirmwareVersion(args), "1.12");
});

test("an unsupported command is rejected with its status", () => {
  // Wireless answers the legacy polling command this way.
  const unsupported = reply("05 1f 00 00 00 01 00 85");

  assert.throws(
    () => decodeRazerResponse(unsupported, RAZER_READ.pollingRate),
    (error: RazerProtocolError) => error.status === RAZER_STATUS.unsupported,
  );
});

test("a reply from a different command is rejected", () => {
  const mismatched = reply("02 1f 00 00 00 02 07 80 00 fa");

  assert.throws(() => decodeRazerResponse(mismatched, RAZER_READ.firmware), RazerProtocolError);
});

test("a corrupted reply is rejected", () => {
  const corrupted = reply("02 1f 00 00 00 02 00 81 01 0c", 0x00);

  assert.throws(() => decodeRazerResponse(corrupted, RAZER_READ.firmware), RazerProtocolError);
});

test("battery scales the reported level to a percentage", () => {
  const wired = decodeRazerResponse(reply("02 1f 00 00 00 02 07 80 00 fa"), RAZER_READ.battery);
  const wireless = decodeRazerResponse(reply("02 1f 00 00 00 02 07 80 00 fd"), RAZER_READ.battery);

  assert.equal(decodeBatteryPercent(wired), 98);
  assert.equal(decodeBatteryPercent(wireless), 99);
});

test("charging is reported only while cabled", () => {
  const cabled = decodeRazerResponse(reply("02 1f 00 00 00 02 07 84 00 01"), RAZER_READ.charging);
  const onDongle = decodeRazerResponse(reply("02 1f 00 00 00 02 07 84 00 00"), RAZER_READ.charging);

  assert.equal(decodeCharging(cabled), true);
  assert.equal(decodeCharging(onDongle), false);
});

/*
 * The one-minute reply is a receiver capture logged with its checksum intact,
 * so it pins sleep decoding to hardware the way the firmware fixture does. The
 * longer timeouts re-derive their checksum, and their values are the ones that
 * round-tripped on the mouse: 30, 300 and 900 seconds.
 */
test("sleep decodes as big-endian seconds", () => {
  const captured = decodeRazerResponse(reply("02 1f 00 00 00 02 07 83 00 3c", 0xba), RAZER_READ.sleepTimeout);
  const fiveMinutes = decodeRazerResponse(reply("02 1f 00 00 00 02 07 83 01 2c"), RAZER_READ.sleepTimeout);
  const fifteenMinutes = decodeRazerResponse(reply("02 1f 00 00 00 02 07 83 03 84"), RAZER_READ.sleepTimeout);

  assert.equal(decodeSleepTimeout(captured), 60);
  assert.equal(decodeSleepTimeout(fiveMinutes), 300);
  assert.equal(decodeSleepTimeout(fifteenMinutes), 900);
});

test("a second byte alone cannot express the longer timeouts", () => {
  // Battery and charging pad one meaningful byte in this class, so the pair
  // shape is worth pinning: 900 does not fit in a byte and 0x0384 is not 0x84.
  const fifteenMinutes = decodeRazerResponse(reply("02 1f 00 00 00 02 07 83 03 84"), RAZER_READ.sleepTimeout);

  assert.equal(decodeSleepTimeout(fifteenMinutes), 900);
  assert.notEqual(decodeSleepTimeout(fifteenMinutes), fifteenMinutes[1]);
});

test("a sleep write carries the seconds big-endian", () => {
  const packet = encodeRazerRequest(razerSetSleepTimeoutCommand(300));

  assert.equal(packet[5], 0x02);
  assert.equal(packet[6], 0x07);
  assert.equal(packet[7], 0x03);
  assert.deepEqual([...packet.slice(8, 10)], [0x01, 0x2c]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("a sleep write clears the high bit of the matching read", () => {
  assert.equal(RAZER_WRITE.sleepTimeout.commandClass, RAZER_READ.sleepTimeout.commandClass);
  assert.equal(RAZER_WRITE.sleepTimeout.commandId, RAZER_READ.sleepTimeout.commandId & 0x7f);
});

test("sleep writes round-trip through their decoder", () => {
  // Every minute Synapse offers, plus 30 s: the panel does not offer it, but the
  // mouse took it, so the encoding is not what rules it out.
  for (const seconds of [30, 60, 120, 300, 540, 600, 780, 900]) {
    const request = encodeRazerRequest(razerSetSleepTimeoutCommand(seconds));
    assert.equal(decodeSleepTimeout(request.slice(8)), seconds);
  }
});

test("the low power threshold decodes on the battery scale, not as a percent", () => {
  // A receiver capture with its checksum intact: the mouse held 0x4d, which is
  // 77 out of 255, while Synapse displayed 30%.
  const args = decodeRazerResponse(reply("02 1f 00 00 00 02 07 81 4d 00", 0xc9), RAZER_READ.lowPowerThreshold);

  assert.equal(decodeLowPowerThreshold(args), 30);
  assert.notEqual(decodeLowPowerThreshold(args), args[0]);
});

test("the low power scale rounds the same way in both directions", () => {
  // A second capture, at 85%: the mouse held 0xd9, and encoding 85 lands on the
  // same 217 only because 216.75 rounds up. A truncating conversion would read
  // this back as 84 and fail the write's own check.
  const args = decodeRazerResponse(reply("02 1f 00 00 00 02 07 81 d9 00", 0x5d), RAZER_READ.lowPowerThreshold);
  const request = encodeRazerRequest(razerSetLowPowerThresholdCommand(85));

  assert.equal(decodeLowPowerThreshold(args), 85);
  assert.equal(request[8], 0xd9);
});

test("the low power threshold answers in the byte its class pads", () => {
  // Battery, charging and sleep all pad a leading zero and answer second. This
  // one is reversed, so decoding it like its neighbours reads a constant zero.
  const lowPower = decodeRazerResponse(reply("02 1f 00 00 00 02 07 81 4d 00", 0xc9), RAZER_READ.lowPowerThreshold);
  const battery = decodeRazerResponse(reply("02 1f 00 00 00 02 07 80 00 eb"), RAZER_READ.battery);

  assert.equal(lowPower[1], 0);
  assert.equal(battery[0], 0);
  assert.equal(decodeLowPowerThreshold(lowPower), 30);
  assert.equal(decodeBatteryPercent(battery), 92);
});

test("a low power write mirrors the payload its read returns", () => {
  const packet = encodeRazerRequest(razerSetLowPowerThresholdCommand(30));

  assert.equal(packet[5], 0x02);
  assert.equal(packet[6], 0x07);
  assert.equal(packet[7], 0x01);
  assert.deepEqual([...packet.slice(8, 10)], [0x4d, 0x00]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("a low power write clears the high bit of the matching read", () => {
  assert.equal(RAZER_WRITE.lowPowerThreshold.commandClass, RAZER_READ.lowPowerThreshold.commandClass);
  assert.equal(RAZER_WRITE.lowPowerThreshold.commandId, RAZER_READ.lowPowerThreshold.commandId & 0x7f);
});

test("every writable low power percentage survives the 0-255 round trip", () => {
  // Every whole percent, not just the offered fifths: the panel adds the mouse's
  // own value when it sits off the step, and the client accepts the whole range.
  // Steps are 2.55 apart, so the inverse never rounds more than 0.2 away — a
  // value that did not come back unchanged would fail its own read-back and
  // reject a setting the panel had just offered.
  for (let percent = 5; percent <= 100; percent += 1) {
    const request = encodeRazerRequest(razerSetLowPowerThresholdCommand(percent));
    assert.equal(decodeLowPowerThreshold(request.slice(8)), percent);
  }
});

test("DPI decodes as big-endian pairs", () => {
  const args = decodeRazerResponse(reply("02 1f 00 00 00 07 04 85 00 06 40 06 40 00 00"), RAZER_READ.dpi);

  assert.deepEqual(decodeDpi(args), { x: 1600, y: 1600 });
});

test("DPI stages decode as seven-byte records", () => {
  const args = decodeRazerResponse(
    reply(
      "02 1f 00 00 00 26 04 86 00 03 05 01 01 90 01 90 00 00 02 03 20 03 20 00 00"
      + " 03 06 40 06 40 00 00 04 0c 80 0c 80 00 00 05 19 00 19 00 00 00",
    ),
    RAZER_READ.dpiStages,
  );
  const { active, stages } = decodeDpiStages(args);

  assert.equal(args.length, 38);
  assert.equal(active, 3);
  assert.deepEqual(stages.map((stage) => stage.x), [400, 800, 1600, 3200, 6400]);
  assert.deepEqual(stages.map((stage) => stage.y), [400, 800, 1600, 3200, 6400]);
});

test("the active stage agrees with the separately reported DPI", () => {
  const dpi = decodeDpi(decodeRazerResponse(
    reply("02 1f 00 00 00 07 04 85 00 06 40 06 40 00 00"),
    RAZER_READ.dpi,
  ));
  const { active, stages } = decodeDpiStages(decodeRazerResponse(
    reply(
      "02 1f 00 00 00 26 04 86 00 03 05 01 01 90 01 90 00 00 02 03 20 03 20 00 00"
      + " 03 06 40 06 40 00 00 04 0c 80 0c 80 00 00 05 19 00 19 00 00 00",
    ),
    RAZER_READ.dpiStages,
  ));

  assert.deepEqual(stages[active - 1], dpi);
});

test("legacy polling decodes as a divisor of 1000", () => {
  const args = decodeRazerResponse(reply("02 1f 00 00 00 01 00 85 01"), RAZER_READ.pollingRate);

  assert.equal(decodeLegacyPollingRate(args), 1000);
});

test("a DPI write carries both axes big-endian after the storage byte", () => {
  const packet = encodeRazerRequest(razerSetDpiCommand(1600, 800));

  assert.equal(packet[5], 0x07);
  assert.equal(packet[6], 0x04);
  assert.equal(packet[7], 0x05);
  assert.deepEqual([...packet.slice(8, 15)], [0x01, 0x06, 0x40, 0x03, 0x20, 0x00, 0x00]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("a DPI write clears the high bit of the matching read", () => {
  assert.equal(RAZER_WRITE.dpi.commandClass, RAZER_READ.dpi.commandClass);
  assert.equal(RAZER_WRITE.dpi.commandId, RAZER_READ.dpi.commandId & 0x7f);
});

test("a DPI write reads back through the same storage", () => {
  const written = encodeRazerRequest(razerSetDpiCommand(1600, 1600));
  const read = encodeRazerRequest(RAZER_READ.dpi);

  assert.equal(written[8], read[8]);
});

test("a DPI stage-table write mirrors the read's fixed payload", () => {
  const packet = encodeRazerRequest(razerSetDpiStagesCommand(3, [
    { x: 400, y: 400 },
    { x: 800, y: 800 },
    { x: 1600, y: 1600 },
    { x: 3200, y: 3200 },
    { x: 6400, y: 6400 },
  ]));

  assert.equal(packet[5], RAZER_READ.dpiStages.dataSize, "the write length is pinned to the read-back");
  assert.equal(packet[6], 0x04);
  assert.equal(packet[7], 0x06);
  assert.deepEqual([...packet.slice(8, 11)], [0x01, 0x03, 0x05], "storage, 1-based active, count");
  assert.deepEqual([...packet.slice(11, 18)], [0x00, 0x01, 0x90, 0x01, 0x90, 0x00, 0x00]);
  assert.deepEqual([...packet.slice(18, 25)], [0x01, 0x03, 0x20, 0x03, 0x20, 0x00, 0x00]);
  assert.deepEqual([...packet.slice(25, 32)], [0x02, 0x06, 0x40, 0x06, 0x40, 0x00, 0x00]);
  assert.deepEqual([...packet.slice(32, 39)], [0x03, 0x0c, 0x80, 0x0c, 0x80, 0x00, 0x00]);
  assert.deepEqual([...packet.slice(39, 46)], [0x04, 0x19, 0x00, 0x19, 0x00, 0x00, 0x00]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("the DPI stage-table write clears the high bit of its read", () => {
  assert.equal(RAZER_WRITE.dpiStages.commandClass, RAZER_READ.dpiStages.commandClass);
  assert.equal(RAZER_WRITE.dpiStages.commandId, RAZER_READ.dpiStages.commandId & 0x7f);
  assert.equal(RAZER_WRITE.dpiStages.dataSize, RAZER_READ.dpiStages.dataSize);
});

test("a short stage table writes zero-padded slots the count byte keeps inert", () => {
  // The kernel driver always sends the full 38-byte payload; a two-stage table
  // still declares the read's fixed length, with the unused records left zero.
  const packet = encodeRazerRequest(razerSetDpiStagesCommand(2, [{ x: 400, y: 400 }, { x: 800, y: 800 }]));

  assert.equal(packet[5], 0x26);
  assert.deepEqual([...packet.slice(8, 11)], [0x01, 0x02, 0x02]);
  assert.deepEqual([...packet.slice(11, 18)], [0x00, 0x01, 0x90, 0x01, 0x90, 0x00, 0x00]);
  assert.deepEqual([...packet.slice(18, 25)], [0x01, 0x03, 0x20, 0x03, 0x20, 0x00, 0x00]);
  assert.deepEqual([...packet.slice(25, 46)], new Array(21).fill(0), "unused slots stay zero");
});

test("a DPI stage-table write validates active and stage values", () => {
  assert.throws(() => razerSetDpiStagesCommand(0, [{ x: 400, y: 400 }]), /Active DPI stage/);
  assert.throws(() => razerSetDpiStagesCommand(2, [{ x: 400, y: 400 }]), /Active DPI stage/);
  assert.throws(() => razerSetDpiStagesCommand(3, []), /between 1 and 5/);
  assert.throws(() => razerSetDpiStagesCommand(1, [{ x: 0x10000, y: 400 }]), /between 0 and 65535/);
});

test("the V2 generation writes and reads DPI through the no-store byte", () => {
  // OpenRazer's driver groups the DeathAdder V2 family with the no-store DPI
  // path, so both commands must carry 0x00 rather than the storage byte 0x01.
  const write = encodeRazerRequest(razerSetDpiCommand(1600, 800, 0x00));
  const read = encodeRazerRequest(razerReadDpiCommand(0x00));

  assert.deepEqual([...write.slice(8, 15)], [0x00, 0x06, 0x40, 0x03, 0x20, 0x00, 0x00]);
  assert.equal(read[8], 0x00);
});

test("polling writes encode the divisor each transport expects", () => {
  const legacy = encodeRazerRequest(razerSetLegacyPollingCommand(500));
  const extended = encodeRazerRequest(razerSetExtendedPollingCommand(500));

  assert.deepEqual([legacy[6], legacy[7], legacy[8]], [0x00, 0x05, 2]);
  assert.deepEqual([extended[6], extended[7], extended[8], extended[9]], [0x00, 0x40, 0x00, 16]);
});

test("polling writes round-trip through their matching decoder", () => {
  for (const hz of [125, 500, 1000]) {
    const request = encodeRazerRequest(razerSetLegacyPollingCommand(hz));
    assert.equal(decodeLegacyPollingRate(request.slice(8)), hz);
  }
  for (const hz of [125, 500, 1000, 2000, 4000, 8000]) {
    const request = encodeRazerRequest(razerSetExtendedPollingCommand(hz));
    assert.equal(decodeExtendedPollingRate(request.slice(8)), hz);
  }
});

test("a rate the encoding cannot express is rejected", () => {
  assert.throws(() => razerSetLegacyPollingCommand(2000), RazerProtocolError);
  assert.throws(() => razerSetExtendedPollingCommand(3000), RazerProtocolError);
});

test("extended polling decodes as a divisor of 8000", () => {
  const args = decodeRazerResponse(reply("02 1f 00 00 00 02 00 c0 00 04"), RAZER_READ.pollingRateExtended);

  assert.equal(decodeExtendedPollingRate(args), 2000);
});

test("extended polling ignores the echoed request argument", () => {
  const asZero = decodeRazerResponse(reply("02 1f 00 00 00 02 00 c0 00 04"), RAZER_READ.pollingRateExtended);
  const asOne = decodeRazerResponse(reply("02 1f 00 00 00 02 00 c0 01 04"), RAZER_READ.pollingRateExtended);

  assert.equal(decodeExtendedPollingRate(asZero), decodeExtendedPollingRate(asOne));
});

/*
 * Lift-off fixtures are receiver captures (PID 0x00c1, firmware 1.12) taken
 * while reading each Synapse setting back. Checksums are re-derived; the byte
 * values are what the mouse returned.
 */
test("the asymmetric pair decodes one below the numbers Synapse shows", () => {
  const low = decodeRazerResponse(reply("02 1f 00 00 00 05 0b 85 00 00 00 04 03"), RAZER_READ.liftOff);
  const middle = decodeRazerResponse(reply("02 1f 00 00 00 05 0b 85 00 00 00 0f 0a"), RAZER_READ.liftOff);
  const high = decodeRazerResponse(reply("02 1f 00 00 00 05 0b 85 00 00 00 19 18"), RAZER_READ.liftOff);

  assert.deepEqual(decodeLiftOff(low), { tracking: "Low", liftOff: 5, landing: 4 });
  assert.deepEqual(decodeLiftOff(middle), { tracking: "Low", liftOff: 16, landing: 11 });
  assert.deepEqual(decodeLiftOff(high), { tracking: "Low", liftOff: 26, landing: 25 });
});

test("the symmetric level decodes from its own byte, leaving the pair alone", () => {
  // The same 26/25 pair at each of the three tracking stops. Moving the
  // symmetric slider never touched bytes 3 and 4, which is what makes these two
  // controls separate stored settings rather than two views of one.
  const stops = ["00 00 00 19 18", "00 00 01 19 18", "00 00 02 19 18"];
  const decoded = stops.map((args) => decodeLiftOff(
    decodeRazerResponse(reply(`02 1f 00 00 00 05 0b 85 ${args}`), RAZER_READ.liftOff),
  ));

  assert.deepEqual(decoded.map((value) => value.tracking), ["Low", "Medium", "High"]);
  assert.deepEqual(decoded.map((value) => value.liftOff), [26, 26, 26]);
  assert.deepEqual(decoded.map((value) => value.landing), [25, 25, 25]);
});

test("lift-off ignores the echoed request argument", () => {
  // Byte[0] came back holding whatever the request carried. Arguments 0x00
  // through 0x07 all returned the same levels, so it selects nothing.
  const asZero = decodeRazerResponse(reply("02 1f 00 00 00 05 0b 85 00 00 00 0f 0a"), RAZER_READ.liftOff);
  const asThree = decodeRazerResponse(reply("02 1f 00 00 00 05 0b 85 03 00 00 0f 0a"), RAZER_READ.liftOff);

  assert.deepEqual(decodeLiftOff(asZero), decodeLiftOff(asThree));
});

test("a tracking level the slider does not offer decodes as null", () => {
  // Three stops are all Synapse exposes, so a fourth value is a reading this
  // driver does not understand. Reporting null hides the control instead of
  // showing a level the mouse is not holding.
  const unexpected = decodeRazerResponse(reply("02 1f 00 00 00 05 0b 85 00 00 07 19 18"), RAZER_READ.liftOff);

  assert.equal(decodeLiftOff(unexpected).tracking, null);
});

test("every level the sliders offer stays inside the documented bounds", () => {
  // The encoding is zero-based, so the extremes are what prove the bounds are
  // the sliders' and not an artefact of the offset.
  const lowest = decodeLiftOff(new Uint8Array([0, 0, 0, RAZER_LIFT_OFF_MIN - 1, RAZER_LANDING_MIN - 1]));
  const highest = decodeLiftOff(new Uint8Array([0, 0, 2, RAZER_LIFT_OFF_MAX - 1, RAZER_LANDING_MAX - 1]));

  assert.deepEqual(lowest, { tracking: "Low", liftOff: 2, landing: 1 });
  assert.deepEqual(highest, { tracking: "High", liftOff: 26, landing: 25 });
  assert.ok(lowest.landing < lowest.liftOff);
  assert.ok(highest.landing < highest.liftOff);
});

test("a lift-off write matches the packet the vendor software sends", () => {
  // Transcribed from a capture of Synapse's own traffic: dataSize 0x0a, then
  // `00 04` before the pair. Not inferred from the read — the read's layout is
  // different, and assuming otherwise produced three rejected writes.
  const packet = encodeRazerRequest(razerSetLiftOffCommand(16, 11));

  assert.equal(packet[5], 0x0a);
  assert.equal(packet[6], 0x0b);
  assert.equal(packet[7], 0x05);
  assert.deepEqual([...packet.slice(8, 18)], [0x00, 0x04, 0x0f, 0x0a, 0, 0, 0, 0, 0, 0]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("a lift-off write clears the high bit of the matching read", () => {
  assert.equal(RAZER_WRITE.liftOff.commandClass, RAZER_READ.liftOff.commandClass);
  assert.equal(RAZER_WRITE.liftOff.commandId, RAZER_READ.liftOff.commandId & 0x7f);
});

test("lift-off writes round-trip through the decoder at both extremes", () => {
  // The write payload is offset from the read's, so a round trip is the check
  // that actually catches a mistranscribed layout.
  for (const [liftOff, landing] of [[2, 1], [16, 11], [26, 25]] as const) {
    const request = encodeRazerRequest(razerSetLiftOffCommand(liftOff, landing));
    // Read byte[n] carries write arg[n-1] — the read has a leading echo byte the
    // write does not. Arguments start at packet[8], so the pair is [10] and [11].
    const decoded = decodeLiftOff(new Uint8Array([0, 0, 0, request[10], request[11]]));
    assert.equal(decoded.liftOff, liftOff);
    assert.equal(decoded.landing, landing);
  }
});

test("an inverted pair is refused before it reaches the mouse", () => {
  // The firmware stored lift-off 2 with landing 26 without complaint, which the
  // vendor software cannot even express. The read-back check cannot catch this,
  // because the mouse reports back exactly the invalid pair it was given.
  assert.throws(() => razerSetLiftOffCommand(5, 5), RazerProtocolError);
  assert.throws(() => razerSetLiftOffCommand(2, 26), RazerProtocolError);
  assert.doesNotThrow(() => razerSetLiftOffCommand(5, 4));
});

test("lift-off values outside the vendor sliders are refused", () => {
  assert.throws(() => razerSetLiftOffCommand(1, 0), RazerProtocolError);
  assert.throws(() => razerSetLiftOffCommand(27, 25), RazerProtocolError);
  assert.throws(() => razerSetLiftOffCommand(16, 0), RazerProtocolError);
  assert.throws(() => razerSetLiftOffCommand(16.5, 11), RazerProtocolError);
});

test("landing is always at least one step below lift-off", () => {
  // The rule the controls enforce: lift-off 10 permits landing 9, never 10.
  assert.equal(razerMaxLanding(10), 9);
  // Every lift-off the sliders offer, checked against the command that would
  // carry it — the ceiling has to be a pair the mouse will actually accept.
  for (let liftOff = RAZER_LIFT_OFF_MIN; liftOff <= RAZER_LIFT_OFF_MAX; liftOff += 1) {
    const ceiling = razerMaxLanding(liftOff);
    assert.ok(ceiling < liftOff, `landing ${ceiling} is not below lift-off ${liftOff}`);
    assert.ok(ceiling >= RAZER_LANDING_MIN && ceiling <= RAZER_LANDING_MAX);
    assert.doesNotThrow(() => razerSetLiftOffCommand(liftOff, ceiling));
    assert.throws(() => razerSetLiftOffCommand(liftOff, ceiling + 1), RazerProtocolError);
  }
});

test("the tracking-distance write encodes the level the read reports", () => {
  // `0x0b`/`0x0b` carries `00 04` then a setting id and its value. Setting 01 is
  // the tracking level, and it uses the same 0/1/2 codes as read byte[2] — this
  // was confirmed on hardware by a Low to High transition, not an identity write.
  for (const [distance, level] of [["Low", 0], ["Medium", 1], ["High", 2]] as const) {
    const packet = encodeRazerRequest(razerSetTrackingDistanceCommand(distance));

    assert.deepEqual([packet[5], packet[6], packet[7]], [0x04, 0x0b, 0x0b]);
    assert.deepEqual([...packet.slice(8, 12)], [0x00, 0x04, 0x01, level]);
    assert.equal(decodeLiftOff(new Uint8Array([0, 0, packet[11], 1, 0])).tracking, distance);
    assert.equal(packet[88], razerChecksum(packet));
  }
});

test("the asymmetric unlock is the same command with setting 04", () => {
  // Sent before every pair write. Without it the mouse answers 0x03 and still
  // moves what the read reports, so its absence is invisible to a read-back.
  const packet = encodeRazerRequest(razerEnableAsymmetricLiftOffCommand());

  assert.deepEqual([packet[5], packet[6], packet[7]], [0x04, 0x0b, 0x0b]);
  assert.deepEqual([...packet.slice(8, 12)], [0x00, 0x04, 0x04, 0x01]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("the canonical unlock is the same command with value 00", () => {
  // The fallback arm for a unit that refuses the 0x01 form: verified on 1.14
  // only, so it is never the shipped unlock.
  const packet = encodeRazerRequest(razerEnableAsymmetricLiftOffCanonicalCommand());

  assert.deepEqual([packet[5], packet[6], packet[7]], [0x04, 0x0b, 0x0b]);
  assert.deepEqual([...packet.slice(8, 12)], [0x00, 0x04, 0x04, 0x00]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("the calibration-mode arm carries the sensor selector", () => {
  // `0x0b`/`0x03` `00 04 01`, sent only as the last-resort arm before a pair
  // write; the layout is read off the experiment notes, not verified on
  // hardware, so the bytes are pinned here as the shipped driver sends them.
  const packet = encodeRazerRequest(razerEnableSensorCalibrationCommand());

  assert.deepEqual([packet[5], packet[6], packet[7]], [0x03, 0x0b, 0x03]);
  assert.deepEqual([...packet.slice(8, 11)], [0x00, 0x04, 0x01]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("serial text stops at the terminator", () => {
  const args = decodeRazerResponse(
    reply("02 1f 00 00 00 16 00 82 50 4d 30 30 30 30 48 30 30 30 30 30 30 30 30 00"),
    RAZER_READ.serial,
  );

  assert.equal(decodeSerial(args), "PM0000H00000000");
});

/*
 * Button-mapping fixtures are Viper V3 Pro (firmware 1.12) captures logged in
 * BUTTONS-RUNBOOK.md, read with Synapse fully closed. Checksums are re-derived
 * since only the byte content was recorded, not the checksummed packet.
 */
test("button mapping decodes a control's own default action", () => {
  const args = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 04 00 01 01 04 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );

  assert.equal(razerDecodeButtonMapping(args), "Mouse Button 4");
});

test("button mapping decodes Disabled", () => {
  const args = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 04 00 00 00 00 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );

  assert.equal(razerDecodeButtonMapping(args), "Disabled");
});

test("button mapping decodes a physically-confirmed cross-control remap", () => {
  // Mouse Button 4's slot written with Right Click's index, then Left Click's
  // index — pressing the physical button right-clicked, then left-clicked.
  // Not just a changed read-back; see BUTTONS-RUNBOOK.md.
  const asRightClick = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 04 00 01 01 02 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );
  const asLeftClick = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 04 00 01 01 01 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );

  assert.equal(razerDecodeButtonMapping(asRightClick), "Right Click");
  assert.equal(razerDecodeButtonMapping(asLeftClick), "Left Click");
});

test("button mapping decodes Left Click and Right Click's own defaults", () => {
  const left = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 01 01 01 01 01 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );
  const right = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 02 01 01 01 02 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );

  assert.equal(razerDecodeButtonMapping(left), "Left Click");
  assert.equal(razerDecodeButtonMapping(right), "Right Click");
});

test("an unrecognised button-mapping type decodes to null, not a guess", () => {
  // Type 0x02 has never been captured — this driver has no business claiming
  // to know what it means.
  const args = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 04 00 02 01 05 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );

  assert.equal(razerDecodeButtonMapping(args), null);
});

test("a button-mapping write matches the packet this driver's own write was physically confirmed with", () => {
  // Transcribed from writeAndVerify() output: Mouse Button 4 set to Right
  // Click's index, status 0x02, read-back changed and physically confirmed
  // by pressing the button. See BUTTONS-RUNBOOK.md.
  const packet = encodeRazerRequest(razerSetButtonMappingCommand("mouse4", "Right Click"), RAZER_BUTTON_TRANSACTION_ID);

  assert.equal(packet[5], 0x0a);
  assert.equal(packet[6], 0x02);
  assert.equal(packet[7], 0x0c);
  assert.deepEqual([...packet.slice(8, 18)], [0x01, 0x04, 0x00, 0x01, 0x01, 0x02, 0x00, 0x00, 0x00, 0x00]);
  assert.equal(packet[88], razerChecksum(packet));
});

test("a button-mapping write clears the high bit of the matching read", () => {
  assert.equal(RAZER_WRITE.buttonMapping.commandClass, RAZER_READ.buttonMapping.commandClass);
  assert.equal(RAZER_WRITE.buttonMapping.commandId, RAZER_READ.buttonMapping.commandId & 0x7f);
});

test("the button write carries its own transaction id, not the shared default", () => {
  // Confirmed on hardware: RAZER_TRANSACTION_ID (0x1f) silently no-ops this
  // write — status 0x02 (ok), read-back even changes — while any other id
  // (0x10 and 0x02 both tried) persists it and was physically confirmed at
  // the button. Every other write in this file uses the shared default
  // without issue, so this is the one exception.
  assert.equal(RAZER_WRITE.buttonMapping.transactionId, RAZER_BUTTON_TRANSACTION_ID);
  assert.notEqual(RAZER_BUTTON_TRANSACTION_ID, RAZER_TRANSACTION_ID);
});

test("a button-mapping read selects the control by index", () => {
  const mouse4 = encodeRazerRequest(razerReadButtonMappingCommand("mouse4"));
  const mouse5 = encodeRazerRequest(razerReadButtonMappingCommand("mouse5"));

  assert.deepEqual([...mouse4.slice(8, 11)], [0x01, 0x04, 0x00]);
  assert.deepEqual([...mouse5.slice(8, 11)], [0x01, 0x05, 0x00]);
});

test("Left Click is fixed on the Standard layer, matching Synapse's own restriction", () => {
  assert.throws(() => razerSetButtonMappingCommand("leftClick", "Right Click"), RazerProtocolError);
  assert.throws(() => razerSetButtonMappingCommand("leftClick", "Disabled"), RazerProtocolError);
  assert.doesNotThrow(() => razerSetButtonMappingCommand("leftClick", "Left Click"));
  // No such restriction on the other three — each can take any mapping,
  // including disabling itself.
  assert.doesNotThrow(() => razerSetButtonMappingCommand("rightClick", "Disabled"));
  assert.doesNotThrow(() => razerSetButtonMappingCommand("mouse4", "Left Click"));
});

test("button-mapping writes round-trip through the decoder", () => {
  for (const [control, mapping] of [
    ["leftClick", "Left Click"],
    ["rightClick", "Right Click"],
    ["mouse4", "Mouse Button 4"],
    ["mouse4", "Right Click"],
    ["mouse4", "Left Click"],
    ["mouse5", "Disabled"],
  ] as const) {
    const request = encodeRazerRequest(razerSetButtonMappingCommand(control, mapping));
    assert.equal(razerDecodeButtonMapping(request.slice(8)), mapping);
  }
});

/*
 * Toggle-control fixtures (Scroll Up, Scroll Down, the bottom sensitivity
 * button) are Viper V3 Pro captures logged in BUTTONS-RUNBOOK.md, same
 * conventions as the button-mapping fixtures above. Scroll Click is
 * deliberately not covered here yet — see the comment on RazerToggleControl.
 */
test("toggle control decodes its own default action", () => {
  const scrollUp = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 09 00 01 01 09 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );
  const scrollDown = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 0a 00 01 01 0a 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );
  const sensitivityButton = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 60 00 06 01 06 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );

  assert.equal(razerDecodeToggleControl("scrollUp", scrollUp), "Scroll Up");
  assert.equal(razerDecodeToggleControl("scrollDown", scrollDown), "Scroll Down");
  // The bottom button's default is actionType 0x06 — not the plain-button
  // shape the other three use — captured verbatim rather than decoded from a
  // shared formula, per the comment on RAZER_TOGGLE_CONTROL_INFO.
  assert.equal(razerDecodeToggleControl("sensitivityButton", sensitivityButton), "Cycle Up Sensitivity Stages");
});

test("toggle control decodes Disabled", () => {
  for (const [control, index] of [["scrollUp", "09"], ["scrollDown", "0a"], ["sensitivityButton", "60"]] as const) {
    const args = decodeRazerResponse(
      reply(`02 1f 00 00 00 0a 02 8c 01 ${index} 00 00 00 00 00 00 00 00`),
      RAZER_READ.buttonMapping,
    );
    assert.equal(razerDecodeToggleControl(control, args), "Disabled");
  }
});

test("an unrecognised toggle-control encoding decodes to null, not a guess", () => {
  // Type 0x02 has never been captured for any control in this file.
  const args = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 09 00 02 01 09 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );

  assert.equal(razerDecodeToggleControl("scrollUp", args), null);
});

test("a toggle control does not decode another control's default as its own", () => {
  // Scroll Down's own default (type=1, len=1, value=0x0a) is structurally
  // identical to a plain-button record — decoding it as Scroll Up must not
  // succeed just because the shape matches; the value has to match too.
  const scrollDownDefault = decodeRazerResponse(
    reply("02 1f 00 00 00 0a 02 8c 01 0a 00 01 01 0a 00 00 00 00"),
    RAZER_READ.buttonMapping,
  );

  assert.equal(razerDecodeToggleControl("scrollUp", scrollDownDefault), null);
});

test("a toggle-control write matches the packet physically confirmed with it", () => {
  // Scroll Up: transcribed from writeAndVerify() output restoring it to its
  // own default — before (disabled) -> after (default) was a real, clean
  // transition driven by this exact write, and scrolling up physically
  // worked afterward. See BUTTONS-RUNBOOK.md.
  const scrollUp = encodeRazerRequest(razerSetToggleControlCommand("scrollUp", "Scroll Up"), RAZER_BUTTON_TRANSACTION_ID);
  assert.deepEqual([...scrollUp.slice(8, 18)], [0x01, 0x09, 0x00, 0x01, 0x01, 0x09, 0x00, 0x00, 0x00, 0x00]);
  assert.equal(scrollUp[88], razerChecksum(scrollUp));

  // Sensitivity button: both directions of its disable/restore cycle were
  // clean transitions driven by this driver's own write and both physically
  // confirmed — the most completely verified of the three.
  const disable = encodeRazerRequest(razerSetToggleControlCommand("sensitivityButton", "Disabled"), RAZER_BUTTON_TRANSACTION_ID);
  assert.deepEqual([...disable.slice(8, 18)], [0x01, 0x60, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const restore = encodeRazerRequest(razerSetToggleControlCommand("sensitivityButton", "Cycle Up Sensitivity Stages"), RAZER_BUTTON_TRANSACTION_ID);
  assert.deepEqual([...restore.slice(8, 18)], [0x01, 0x60, 0x00, 0x06, 0x01, 0x06, 0x00, 0x00, 0x00, 0x00]);
});

test("a toggle-control read selects the control by index", () => {
  const scrollUp = encodeRazerRequest(razerReadToggleControlCommand("scrollUp"));
  const scrollDown = encodeRazerRequest(razerReadToggleControlCommand("scrollDown"));
  const sensitivityButton = encodeRazerRequest(razerReadToggleControlCommand("sensitivityButton"));

  assert.deepEqual([...scrollUp.slice(8, 11)], [0x01, 0x09, 0x00]);
  assert.deepEqual([...scrollDown.slice(8, 11)], [0x01, 0x0a, 0x00]);
  assert.deepEqual([...sensitivityButton.slice(8, 11)], [0x01, 0x60, 0x00]);
});

test("an invalid label for a toggle control throws instead of sending garbage", () => {
  assert.throws(() => razerSetToggleControlCommand("scrollUp", "Right Click"), RazerProtocolError);
  assert.throws(() => razerSetToggleControlCommand("scrollUp", "Scroll Down"), RazerProtocolError);
  assert.doesNotThrow(() => razerSetToggleControlCommand("scrollUp", "Scroll Up"));
  assert.doesNotThrow(() => razerSetToggleControlCommand("scrollUp", "Disabled"));
});

test("toggle-control writes round-trip through the decoder", () => {
  for (const control of RAZER_TOGGLE_CONTROLS) {
    const info = RAZER_TOGGLE_CONTROL_INFO[control];
    for (const label of [info.enabledLabel, "Disabled"]) {
      const request = encodeRazerRequest(razerSetToggleControlCommand(control, label));
      assert.equal(razerDecodeToggleControl(control, request.slice(8)), label);
    }
  }
});

test("button controls and toggle controls share no control names or option labels", () => {
  // The two families write into the same status dict, keyed by control name
  // (see hid.ts's readButtonMappings) — a shared key would let one family's
  // renderer read the other's state. A shared option label ("Disabled"
  // aside, which means the same thing everywhere) would risk the same
  // confusion one level up, in the rendered <option> lists.
  const buttonNames: readonly string[] = RAZER_BUTTON_CONTROLS;
  const toggleNames: readonly string[] = RAZER_TOGGLE_CONTROLS;
  assert.equal(buttonNames.some((name) => toggleNames.includes(name)), false);

  const buttonOnlyMappings = RAZER_BUTTON_MAPPINGS.filter((mapping) => mapping !== "Disabled");
  const toggleEnabledLabels = RAZER_TOGGLE_CONTROLS.map((control) => RAZER_TOGGLE_CONTROL_INFO[control].enabledLabel);
  assert.equal(buttonOnlyMappings.some((mapping) => toggleEnabledLabels.includes(mapping)), false);
});

test("standard-matrix effects match openrazer's razer_chroma_standard_matrix_effect_* payloads", () => {
  // No capture of this family exists yet, so these pin the reference
  // (razerchromacommon.c). The declared size is each effect's own rather than
  // its argument count: breathing declares eight bytes whatever it carries.
  const cases: Array<{
    effect: RazerStandardEffect;
    options?: Parameters<typeof razerSetStandardEffectCommand>[1];
    dataSize: number;
    args: number[];
  }> = [
    { effect: "off", dataSize: 0x01, args: [0x00] },
    { effect: "spectrum", dataSize: 0x01, args: [0x04] },
    { effect: "wave", dataSize: 0x02, args: [0x01, 0x01] },
    { effect: "static", options: { color: "#ff8000" }, dataSize: 0x04, args: [0x06, 0xff, 0x80, 0x00] },
    { effect: "reactive", options: { color: "#00ff00", speed: 3 }, dataSize: 0x05, args: [0x02, 0x03, 0x00, 0xff, 0x00] },
    { effect: "breathing-random", dataSize: 0x08, args: [0x03, 0x03] },
    { effect: "breathing-single", options: { color: "#0000ff" }, dataSize: 0x08, args: [0x03, 0x01, 0x00, 0x00, 0xff] },
    {
      effect: "breathing-dual",
      options: { color: "#ff0000", color2: "#00ff00" },
      dataSize: 0x08,
      args: [0x03, 0x02, 0xff, 0x00, 0x00, 0x00, 0xff, 0x00],
    },
  ];
  for (const { effect, options, dataSize, args } of cases) {
    const command = razerSetStandardEffectCommand(effect, options);
    assert.deepEqual([command.commandClass, command.commandId, command.dataSize], [0x03, 0x0a, dataSize], effect);
    assert.deepEqual(command.args, args, effect);
  }
});

test("extended-matrix effects address the led they are given, defaulting to the logo", () => {
  // No capture of the Basilisk V3 exists yet, so these pin openrazer's
  // razer_chroma_extended_matrix_effect_* payloads on the leds its driver
  // uses for that model: ZERO_LED, SCROLL_WHEEL_LED and LOGO_LED.
  const logo = razerSetExtendedEffectCommand("static", { color: "#ff8000" });
  assert.deepEqual(logo.args, [0x01, 0x04, 0x01, 0x00, 0x00, 0x01, 0xff, 0x80, 0x00]);
  const all = razerSetExtendedEffectCommand("spectrum", { led: RAZER_LED.all });
  assert.deepEqual([all.commandClass, all.commandId, all.dataSize], [0x0f, 0x02, 0x06]);
  assert.deepEqual(all.args, [0x01, 0x00, 0x03, 0x00, 0x00, 0x00]);
  // Wave: effect 0x04, direction, openrazer's fixed 0x28 speed, declared size 6.
  const wave = razerSetExtendedEffectCommand("wave", { led: RAZER_LED.scrollWheel });
  assert.equal(wave.dataSize, 0x06);
  assert.deepEqual(wave.args, [0x01, 0x01, 0x04, 0x01, 0x28, 0x00]);
  assert.deepEqual(razerSetExtendedEffectCommand("off", { led: RAZER_LED.logo }).args, [0x01, 0x04, 0x00, 0x00, 0x00, 0x00]);
});

test("extended-matrix brightness addresses one led through the storage byte", () => {
  const read = razerReadExtendedBrightnessCommand(RAZER_LED.scrollWheel);
  assert.deepEqual([read.commandClass, read.commandId, read.dataSize, read.args], [0x0f, 0x84, 0x03, [0x01, 0x01]]);
  const write = razerSetExtendedBrightnessCommand(RAZER_LED.all, 50);
  assert.deepEqual([write.commandClass, write.commandId, write.dataSize, write.args], [0x0f, 0x04, 0x03, [0x01, 0x00, 0x80]]);
  assert.equal(decodeBacklightBrightness(Uint8Array.of(0x01, 0x00, 0x80)), 50);
  assert.throws(() => razerSetExtendedBrightnessCommand(RAZER_LED.all, 101), RazerProtocolError);
});

test("a standard-matrix effect refuses to guess a missing colour or speed", () => {
  assert.throws(() => razerSetStandardEffectCommand("static"), RazerProtocolError);
  assert.throws(() => razerSetStandardEffectCommand("reactive", { color: "#ffffff" }), RazerProtocolError);
  assert.throws(() => razerSetStandardEffectCommand("breathing-dual", { color: "#ffffff" }), RazerProtocolError);
});

test("backlight brightness addresses the backlight led through the storage byte", () => {
  assert.deepEqual(RAZER_BACKLIGHT_BRIGHTNESS_READ.args, [0x01, 0x05]);
  const write = razerSetBacklightBrightnessCommand(50);
  assert.equal(write.commandId, RAZER_BACKLIGHT_BRIGHTNESS_READ.commandId & 0x7f);
  assert.deepEqual(write.args, [0x01, 0x05, 0x80]);
  assert.equal(decodeBacklightBrightness(Uint8Array.of(0x01, 0x05, 0xff)), 100);
  assert.throws(() => razerSetBacklightBrightnessCommand(101), RazerProtocolError);
});

test("every whole brightness percentage survives the 0-255 round trip", () => {
  // setLighting confirms brightness by reading it back, so a percentage that
  // rounded differently on the way back would be reported as refused.
  for (let percent = 0; percent <= 100; percent += 1) {
    const level = razerSetBacklightBrightnessCommand(percent).args?.[2] ?? -1;
    assert.equal(decodeBacklightBrightness(Uint8Array.of(0x01, 0x05, level)), percent);
  }
});

test("a keyboard-mapping write matches the encoding the Viper Mini stored", () => {
  // Confirmed on hardware: F13 (usage 0x68) written to the back button on the
  // Hypershift layer and pressed — a real F13 arrived in `wev`.
  const packet = encodeRazerRequest(razerSetKeyboardMappingCommand("mouse4", { mods: 0x00, usage: 0x68 }));

  assert.equal(packet[5], 0x0a);
  assert.equal(packet[6], 0x02);
  assert.equal(packet[7], 0x0c);
  assert.deepEqual([...packet.slice(8, 18)], [0x01, 0x04, 0x00, 0x02, 0x02, 0x00, 0x68, 0x00, 0x00, 0x00]);
});

test("a keyboard mapping decodes back to the key it was written as", () => {
  // The reply echoes the three request args, so the action starts at index 3.
  const reply = new Uint8Array([0x01, 0x04, 0x00, 0x02, 0x02, 0x01, 0x68, 0x00, 0x00, 0x00]);

  assert.deepEqual(razerDecodeKeyboardMapping(reply), { mods: 0x01, usage: 0x68 });
  // The mouse-action decoder still refuses the type, which is what lets a
  // caller tell the two apart instead of showing one as the other.
  assert.equal(razerDecodeButtonMapping(reply), null);
  assert.equal(razerKeyLabel({ mods: 0x01, usage: 0x68 }), "Ctrl+F13");
});

test("key labels name what they can and hex what they cannot", () => {
  assert.equal(razerKeyLabel({ mods: 0x00, usage: 0x04 }), "A");
  assert.equal(razerKeyLabel({ mods: 0x03, usage: 0x3a }), "Ctrl+Shift+F1");
  assert.equal(razerKeyLabel({ mods: 0x00, usage: 0x73 }), "F24");
  assert.equal(razerKeyLabel({ mods: 0x00, usage: 0x59 }), "Numpad 1");
  assert.equal(razerKeyLabel({ mods: 0x00, usage: 0x7f }), "0x7f");
});

test("a lone modifier is a key: usage e0 sends Control without a chord", () => {
  // Confirmed on a Viper Mini: writing `02 02 00 e0` and pressing the button
  // produced a real Control_L press and release in `wev`.
  const packet = encodeRazerRequest(razerSetKeyboardMappingCommand("mouse4", { mods: 0x00, usage: 0xe0 }));

  assert.deepEqual([...packet.slice(8, 18)], [0x01, 0x04, 0x00, 0x02, 0x02, 0x00, 0xe0, 0x00, 0x00, 0x00]);
  assert.equal(razerKeyLabel({ mods: 0, usage: 0xe0 }), "Ctrl");
  assert.equal(razerKeyLabel({ mods: 0, usage: 0xe1 }), "Shift");
  assert.equal(razerKeyLabel({ mods: 0, usage: 0xe2 }), "Alt");
  assert.deepEqual(razerDecodeKeyboardMapping(Uint8Array.from([1, 4, 0, 2, 2, 0, 0xe0, 0, 0, 0])), { mods: 0, usage: 0xe0 });
});

test("Left Click cannot take a keyboard key either", () => {
  assert.throws(() => razerSetKeyboardMappingCommand("leftClick", { mods: 0x00, usage: 0x68 }), RazerProtocolError);
});

test("the keymap table decodes a captured Viper Mini reply", () => {
  // Captured after every slot was set to a distinct action, then re-read after
  // only `back` changed — one byte moved, which is what fixed the record shape.
  const bytes = Uint8Array.from([
    0x01,0x04,0x00, 0x01,0x01,0x00,0x00,0x00,0x00,
    0x02,0x01,0x02,0x02,0x00,0x00,0x00,0x00,
    0x03,0x01,0x03,0x03,0x00,0x00,0x00,0x00,
    0x04,0x01,0x04,0x04,0x00,0x00,0x00,0x00,
    0x05,0x01,0x05,0x05,0x00,0x00,0x00,0x00,
    0x60,0x0c,0x60,0x01,0x00,0x00,0x00,0x00,
    0x09,0x01,0x09,0x09,0x00,0x00,0x00,0x00,
    0x0a,0x01,0x0a,0x0a,0x00,0x00,0x00,0x00,
    0xa2,
  ]);

  const table = razerDecodeKeymapTable(bytes, 0x01, 0x00, 9);

  assert.ok(table);
  assert.equal(table.get(0x02), "Right Click");
  assert.equal(table.get(0x03), "Middle Click");
  assert.equal(table.get(0x04), "Mouse Button 4");
  assert.equal(table.get(0x05), "Mouse Button 5");
  assert.equal(table.get(0x60), "Hypershift");
});

test("the keymap table carries keyboard keys and refuses records it cannot place", () => {
  const keys = Uint8Array.from([
    0x01,0x04,0x00, 0x01,0x01,0x00,0x00,0x00,0x00,
    0x02,0x02,0x02,0x00,0x68,0x00,0x00,0x00,
    0x03,0x02,0x03,0x00,0x69,0x00,0x00,0x00,
    0xc1,
  ]);
  const table = razerDecodeKeymapTable(keys, 0x01, 0x00, 9);
  assert.equal(table?.get(0x02), "F13");
  assert.equal(table?.get(0x03), "F14");

  // Controls that are not on this mouse mean this is not its keymap table.
  const foreign = Uint8Array.from([
    0x01,0x04,0x00, 0x01,0x01,0x00,0x00,0x00,0x00,
    0x77,0x01,0x77,0x02,0x00,0x00,0x00,0x00,
    0x78,0x01,0x78,0x02,0x00,0x00,0x00,0x00,
    0x79,0x01,0x79,0x02,0x00,0x00,0x00,0x00,
    0xc1,
  ]);
  assert.equal(razerDecodeKeymapTable(foreign, 0x01, 0x00, 9), null);
});

test("the keymap table decodes the reply the panel actually receives", () => {
  // Captured from the panel's own request: the preamble is eleven bytes here
  // versus nine for a probe with different arguments, and the third field of
  // each record is a constant rather than the control.
  const bytes = Uint8Array.from([
    0x01,0x00,0x00, 0x01,0x01,0x01,0x01, 0x00,0x00,0x00,0x00,
    0x02,0x01,0x01,0x02,0x00,0x00,0x00,0x00,
    0x03,0x01,0x01,0x03,0x00,0x00,0x00,0x00,
    0x04,0x01,0x01,0x04,0x00,0x00,0x00,0x00,
    0x05,0x01,0x01,0x05,0x00,0x00,0x00,0x00,
    0x60,0x0c,0x01,0x01,0x00,0x00,0x00,0x00,
    0x09,0x01,0x01,0x09,0x00,0x00,0x00,0x00,
    0x0a,0x01,0x01,0x0a,0x00,0x00,0x00,0x00,
    0x00,0x00,
  ]);

  const table = razerDecodeKeymapTable(bytes, 0x01, 0x00);

  assert.ok(table);
  assert.equal(table.get(0x02), "Right Click");
  assert.equal(table.get(0x04), "Mouse Button 4");
  assert.equal(table.get(0x60), "Hypershift");
});
