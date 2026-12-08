export const HECATE_VENDOR_ID = 0x320f;
export const HECATE_G3M_PRO_RECEIVER_ID = 0x706e;
export const HECATE_G3M_PRO_WIRED_ID = 0x706b;
export const HECATE_G3M_PRO_USAGE_PAGE = 0xff1c;
export const HECATE_G3M_PRO_USAGE = 0x92;
export const HECATE_G3M_PRO_REPORT_ID = 4;
export const HECATE_G3M_PRO_REPORT_LENGTH = 63;

export const HECATE_G3M_PRO_READ_COMMAND = {
  online: 0xaa,
  begin: 0x01,
  end: 0x02,
  header: 0x03,
  profile: 0x05,
  battery: 0x1a,
} as const;

export const HECATE_G3M_PRO_WRITE_COMMAND = {
  profile: 0x06,
  activeStage: 0x28,
  pollingRate: 0x29,
} as const;

type HecateReadCommand =
    (typeof HECATE_G3M_PRO_READ_COMMAND)[keyof typeof HECATE_G3M_PRO_READ_COMMAND];
type HecateWriteCommand =
    (typeof HECATE_G3M_PRO_WRITE_COMMAND)[keyof typeof HECATE_G3M_PRO_WRITE_COMMAND];

const DATA_OFFSET = 7;
const MAX_CHUNK_LENGTH = HECATE_G3M_PRO_REPORT_LENGTH - DATA_OFFSET;
export const HECATE_G3M_PRO_POLLING_RATES: readonly number[] = [125, 250, 500, 1000];
const REPORTED_POLLING_RATES = [...HECATE_G3M_PRO_POLLING_RATES, 2000];
export const HECATE_G3M_PRO_DEBOUNCE_OPTIONS: readonly number[] = [4, 6, 8, 10, 12];
export const HECATE_G3M_PRO_LIFT_OPTIONS = ["Low", "Medium", "High"] as const;
export type HecateG3mProLift = (typeof HECATE_G3M_PRO_LIFT_OPTIONS)[number];

export const HECATE_G3M_PRO_HEADER_LENGTH = 34;
export const HECATE_G3M_PRO_HEADER_CHUNK = 24;
export const HECATE_G3M_PRO_PROFILE_LENGTH = 84;
export const HECATE_G3M_PRO_PROFILE_STRIDE = 86;
export const HECATE_G3M_PRO_MAX_DPI = 26_000;
const RATE_OFFSET = 11;
const ACTIVE_STAGE_OFFSET = 12;
const ANGLE_SNAPPING_OFFSET = 78;
const DEBOUNCE_OFFSET = 79;
const LIFT_OFFSET = 80;
const RIPPLE_OFFSET = 82;
const stageOffset = (slot: number) => 14 + slot * 9;

function encodeReport(
    command: number,
    length: number,
    offset: number,
    payload?: Uint8Array,
) {
  if (
      !Number.isInteger(length) ||
      length < 0 ||
      length > MAX_CHUNK_LENGTH ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 0xffff
  ) {
    throw new RangeError("Invalid G3M Pro report range.");
  }
  const report = new Uint8Array(HECATE_G3M_PRO_REPORT_LENGTH);
  const view = new DataView(report.buffer);
  report[2] = command;
  report[3] = length;
  view.setUint16(4, offset, true);
  if (payload) report.set(payload, DATA_OFFSET);
  view.setUint16(
      0,
      report.reduce((sum, byte) => sum + byte, 0),
      true,
  );
  return report;
}

/** The report ID is passed to the HID transport separately. */
export function encodeHecateG3mProRead(
    command: HecateReadCommand,
    length = 0,
    offset = 0,
) {
  return encodeReport(command, length, offset);
}

export function encodeHecateG3mProWrite(
    command: HecateWriteCommand,
    payload: Uint8Array,
    offset = 0,
) {
  if (
      payload.length === 0 ||
      (command !== HECATE_G3M_PRO_WRITE_COMMAND.profile &&
          (payload.length !== 1 || offset !== 0))
  ) {
    throw new RangeError("Invalid G3M Pro write payload.");
  }
  return encodeReport(command, payload.length, offset, payload);
}

export function decodeHecateG3mProReply(
    reply: DataView,
    request: Uint8Array,
): Uint8Array | null {
  if (reply.byteLength !== HECATE_G3M_PRO_REPORT_LENGTH) return null;
  if (reply.getUint8(2) === 0xff)
    throw new Error("The G3M Pro rejected the request.");
  if (reply.getUint8(2) !== request[2]) return null;
  if (
      reply.getUint8(3) !== request[3] ||
      reply.getUint16(4, true) !== (request[4] | (request[5] << 8))
  ) {
    return null;
  }
  const status = reply.getUint8(6);
  if (status === 0xfe || status === 0xff) {
    throw new Error("The G3M Pro reported a command error.");
  }
  if (status !== 0) return null;

  const bytes = new Uint8Array(
      reply.buffer,
      reply.byteOffset,
      reply.byteLength,
  );
  const requestChecksum = request[0] | (request[1] << 8);
  const isWrite = Object.values(HECATE_G3M_PRO_WRITE_COMMAND).some(
      (opcode) => opcode === request[2],
  );
  const checksum = reply.getUint16(0, true);
  // Reads echo the request checksum. A write reply can carry the old bytes.
  // An acknowledgement alone does not establish that the write took effect.
  if (
      checksum !== requestChecksum &&
      (!isWrite ||
          checksum !== bytes.subarray(2).reduce((sum, byte) => sum + byte, 0))
  ) {
    return null;
  }
  return bytes.slice(DATA_OFFSET);
}

export function readHecateG3mProChunkLength(header: Uint8Array): number {
  const length = header[6];
  if (
      header.length !== HECATE_G3M_PRO_HEADER_LENGTH ||
      length < 1 ||
      length > MAX_CHUNK_LENGTH
  ) {
    throw new Error("Invalid G3M Pro device header.");
  }
  return length;
}

export function decodeHecateG3mProSettings(
    header: Uint8Array,
    profile: Uint8Array,
) {
  if (
      header.length !== HECATE_G3M_PRO_HEADER_LENGTH ||
      profile.length !== HECATE_G3M_PRO_PROFILE_LENGTH
  ) {
    throw new Error("Incomplete G3M Pro settings.");
  }

  const sensor = new DataView(
      header.buffer,
      header.byteOffset,
      header.byteLength,
  );
  const sensorId = sensor.getUint16(9, true);
  if (sensorId !== 13205)
    throw new Error(`Unsupported G3M Pro sensor ID ${sensorId}.`);

  const dpiBase = sensor.getUint16(14, true);
  const dpiStep = header[11];
  const stageCount = header[12];
  const activeSlot = profile[ACTIVE_STAGE_OFFSET];
  const pollingRateHz = REPORTED_POLLING_RATES[profile[RATE_OFFSET]];
  if (
      dpiBase === 0 ||
      dpiBase > HECATE_G3M_PRO_MAX_DPI ||
      dpiStep === 0 ||
      stageCount < 1 ||
      stageCount > 7 ||
      activeSlot >= stageCount ||
      pollingRateHz === undefined
  ) {
    throw new Error("Invalid G3M Pro DPI stage or polling rate.");
  }

  // OpenMouse indexes the enabled stages in its editor. Translate those
  // indexes to physical slots so gaps in the firmware table stay intact.
  const enabledSlots = Array.from(
      { length: stageCount },
      (_, slot) => slot,
  ).filter((slot) => profile[stageOffset(slot)] !== 0);
  const activeDpiStage = enabledSlots.indexOf(activeSlot);
  if (activeDpiStage < 0)
    throw new Error("The active G3M Pro DPI stage is disabled.");

  const settings = new DataView(
      profile.buffer,
      profile.byteOffset,
      profile.byteLength,
  );
  const dpiStages = enabledSlots.map(
      (slot) =>
          dpiBase + settings.getUint16(stageOffset(slot) + 2, true) * dpiStep,
  );
  const dpiStageColors = enabledSlots.map((slot) => {
    const start = stageOffset(slot) + 6;
    return (
        "#" +
        Array.from(profile.subarray(start, start + 3), (byte) =>
            byte.toString(16).padStart(2, "0"),
        ).join("")
    );
  });
  return {
    dpi: dpiStages[activeDpiStage],
    dpiBase,
    dpiStep,
    activeDpiStage,
    dpiStages,
    dpiStageColors,
    enabledSlots,
    pollingRateHz,
    debounceMs:
        HECATE_G3M_PRO_DEBOUNCE_OPTIONS[profile[DEBOUNCE_OFFSET]] ?? null,
    liftOffDistance:
        HECATE_G3M_PRO_LIFT_OPTIONS[profile[LIFT_OFFSET]] ?? null,
    angleSnapping: profile[ANGLE_SNAPPING_OFFSET] !== 0,
    rippleControl: profile[RIPPLE_OFFSET] !== 0,
  };
}

export function decodeHecateG3mProBattery(data: Uint8Array, wired: boolean) {
  const percent = data[0];
  const code = data[1];
  if (data.length < 2 || percent > 100) return null;
  if (code === 2 || (wired && code === 1)) {
    return {
      percent,
      state: percent === 100 ? ("Full" as const) : ("Charging" as const),
    };
  }
  return {
    percent,
    state:
        code === 0 && !wired
            ? ("Discharging" as const)
            : ("Unknown" as const),
  };
}

export type HecateG3mProEdit =
    | { kind: "dpi"; dpi: number; stage?: number }
    | { kind: "color"; color: string; stage: number }
    | { kind: "stage"; stage: number }
    | { kind: "rate"; rate: number }
    | { kind: "debounce"; milliseconds: number }
    | { kind: "lift"; level: HecateG3mProLift }
    | { kind: "angle" | "ripple"; enabled: boolean };

export function editHecateG3mProProfile(
    profile: Uint8Array,
    current: ReturnType<typeof decodeHecateG3mProSettings>,
    edit: HecateG3mProEdit,
) {
  const updated = Uint8Array.from(profile);
  let runtime: { command: HecateWriteCommand; value: number } | undefined;

  if (edit.kind === "dpi" || edit.kind === "color" || edit.kind === "stage") {
    const slot = current.enabledSlots[edit.stage ?? current.activeDpiStage];
    if (slot === undefined)
      throw new RangeError("Invalid G3M Pro DPI stage.");
    const start = stageOffset(slot);
    if (edit.kind === "dpi") {
      const encoded = (edit.dpi - current.dpiBase) / current.dpiStep;
      if (
          !Number.isInteger(encoded) ||
          encoded < 0 ||
          encoded > 0xffff ||
          edit.dpi > HECATE_G3M_PRO_MAX_DPI
      ) {
        throw new RangeError(
            "DPI is outside the G3M Pro sensitivity grid.",
        );
      }
      new DataView(updated.buffer).setUint16(start + 2, encoded, true);
    } else if (edit.kind === "color") {
      if (!/^#[\da-f]{6}$/i.test(edit.color))
        throw new RangeError("Invalid G3M Pro DPI indicator color.");
      const rgb = Number.parseInt(edit.color.slice(1), 16);
      updated.set(
          [rgb >>> 16, (rgb >>> 8) & 0xff, rgb & 0xff],
          start + 6,
      );
    } else {
      updated[ACTIVE_STAGE_OFFSET] = slot;
      runtime = {
        command: HECATE_G3M_PRO_WRITE_COMMAND.activeStage,
        value: slot,
      };
    }
  } else if (edit.kind === "rate") {
    const code = HECATE_G3M_PRO_POLLING_RATES.indexOf(edit.rate);
    if (code < 0) throw new RangeError("Unsupported G3M Pro polling rate.");
    updated[RATE_OFFSET] = code;
    runtime = {
      command: HECATE_G3M_PRO_WRITE_COMMAND.pollingRate,
      value: code,
    };
  } else if (edit.kind === "debounce") {
    const code = HECATE_G3M_PRO_DEBOUNCE_OPTIONS.indexOf(edit.milliseconds);
    if (code < 0)
      throw new RangeError("Unsupported G3M Pro debounce time.");
    updated[DEBOUNCE_OFFSET] = code;
  } else if (edit.kind === "lift") {
    const code = HECATE_G3M_PRO_LIFT_OPTIONS.indexOf(edit.level);
    if (code < 0)
      throw new RangeError("Unsupported G3M Pro lift-off distance.");
    updated[LIFT_OFFSET] = code;
  } else {
    updated[edit.kind === "angle" ? ANGLE_SNAPPING_OFFSET : RIPPLE_OFFSET] =
        Number(edit.enabled);
  }
  return { profile: updated, runtime };
}
