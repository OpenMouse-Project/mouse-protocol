/**
 * Razer control protocol: 90-byte feature reports exchanged on report ID 0.
 *
 * Razer does not declare this report in its HID descriptor, so the collection
 * carries no feature report of its own; the exchange still succeeds because
 * WebHID does not validate report IDs against the descriptor. The control
 * interface is the one whose only collection is Generic Desktop Mouse.
 */

export const RAZER_REPORT_ID = 0;
export const RAZER_PACKET_LENGTH = 90;

/**
 * Razer's three transaction ids.
 *
 * Named by value on purpose. They carry no meaning beyond "which firmware
 * generation answers to this", they do not order neatly by device age, and
 * every name that tried to describe them has been wrong: `_LEGACY` for `0x3f`
 * read as "the oldest one" when `0xff` is older, and `_DEFAULT` for `0xff`
 * read as "use this when unsure" when there is no safe default at all. A
 * mismatch is silent — the mouse simply never replies — so every product must
 * state its own id and none may be inferred from a family name.
 *
 * The same three values are what OpenRazer's driver selects between, and what
 * the reference notes type as `"ff" | "3f" | "1f"`.
 */
export const RAZER_TRANSACTION_ID_FF = 0xff;
export const RAZER_TRANSACTION_ID_3F = 0x3f;
export const RAZER_TRANSACTION_ID_1F = 0x1f;

/**
 * Default for `encodeRazerRequest`. Verified against Viper V3 Pro firmware 1.12
 * on both transports; the per-product table overrides it for everything else.
 */
export const RAZER_TRANSACTION_ID = RAZER_TRANSACTION_ID_1F;

/**
 * The button-mapping write (class `0x02`) is the one command on this mouse
 * that rejects `RAZER_TRANSACTION_ID` silently: status `0x02` (ok), the
 * read-back even changes, but the physical button keeps its old function.
 * Confirmed on hardware by writing a plain mouse-button action, pressing the
 * button, and finding it unchanged with `0x1f` and correct with any other id
 * (`0x02` and `0x10` both round-tripped and worked physically). Every other
 * write on this mouse uses `0x1f` without issue, so this is specific to class
 * `0x02` rather than a general transport quirk.
 */
export const RAZER_BUTTON_TRANSACTION_ID = 0x10;

const ARGS_OFFSET = 8;
const CHECKSUM_INDEX = 88;
const CHECKSUM_FIRST = 2;
const CHECKSUM_LAST = 88;
const STAGE_OFFSET = 3;
const STAGE_LENGTH = 7;
const BATTERY_SCALE = 255;

export const RAZER_STATUS = {
  busy: 0x01,
  ok: 0x02,
  failure: 0x03,
  timeout: 0x04,
  unsupported: 0x05,
} as const;

export interface RazerCommand {
  commandClass: number;
  commandId: number;
  dataSize: number;
  args?: readonly number[];
  /** Overrides the per-product transaction id for this command alone. See `RAZER_BUTTON_TRANSACTION_ID`. */
  transactionId?: number;
  /**
   * Treat `RAZER_STATUS.busy` (`0x01`) with a matching class/id and valid
   * checksum as success, matching OpenRazer's `razer_send_payload`. Used by
   * extended custom-frame writes (`0x0f/0x03`), which report `0x01` even after
   * applying the RGB row.
   */
  acceptBusy?: boolean;
}

/**
 * Razer selects a value store per command. Firmware 1.12 reports the same DPI
 * from either store, and writes were confirmed against this one, so reads and
 * writes both use it rather than risking a stale read from the other. The V2
 * generation (DeathAdder V2 and its siblings) reads and writes through
 * NOSTORE (`0x00`) instead, which OpenRazer's driver selects per device.
 */
export const RAZER_STORAGE = 0x01;

/**
 * Led ids in openrazer's extended-matrix family (`razercommon.h`). `all` is
 * `ZERO_LED`: one write drives every zone the mouse has.
 */
export const RAZER_LED = {
  all: 0x00,
  scrollWheel: 0x01,
  logo: 0x04,
  underglow: 0x0a,
} as const;

/** The underglow's led id on the single-zone Cobra and Viper Mini. */
const RAZER_LED_LOGO = RAZER_LED.logo;

/** Read-only commands confirmed against Viper V3 Pro firmware 1.12. */
export const RAZER_READ = {
  firmware: { commandClass: 0x00, commandId: 0x81, dataSize: 0x02 },
  serial: { commandClass: 0x00, commandId: 0x82, dataSize: 0x16 },
  battery: { commandClass: 0x07, commandId: 0x80, dataSize: 0x02 },
  charging: { commandClass: 0x07, commandId: 0x84, dataSize: 0x02 },
  sleepTimeout: { commandClass: 0x07, commandId: 0x83, dataSize: 0x02 },
  lowPowerThreshold: { commandClass: 0x07, commandId: 0x81, dataSize: 0x02 },
  dpi: { commandClass: 0x04, commandId: 0x85, dataSize: 0x07, args: [RAZER_STORAGE] },
  dpiStages: { commandClass: 0x04, commandId: 0x86, dataSize: 0x26, args: [0x00] },
  pollingRate: { commandClass: 0x00, commandId: 0x85, dataSize: 0x01 },
  pollingRateExtended: { commandClass: 0x00, commandId: 0xc0, dataSize: 0x02, args: [0x00] },
  liftOff: { commandClass: 0x0b, commandId: 0x85, dataSize: 0x05 },
  /**
   * One control's button mapping. `args` is `[0x01, controlIndex, layer]`.
   * `controlIndex` reliably selects the right control — confirmed by reading
   * several controls back to back and always getting that control's own data.
   * `layer` is not honored the same way: requesting Hypershift (`0x01`) for a
   * control whose Standard mapping was just read back returned the Standard
   * value again. Only Standard-layer reads are trusted on the Viper models.
   * The Naga V2 HyperSpeed is the exception: it answers the requested layer,
   * though the layer byte its reply echoes is whichever layer was last written.
   */
  buttonMapping: { commandClass: 0x02, commandId: 0x8c, dataSize: 0x0a },
} as const satisfies Record<string, RazerCommand>;

/**
 * Write commands confirmed against Viper V3 Pro firmware 1.12.
 *
 * Razer pairs each read with a write that clears the high bit of the command
 * id. The DPI stage table write (`0x04`/`0x06`) mirrors the read's fixed
 * 38-byte payload (`0x26`) byte for byte, exactly as OpenRazer's kernel
 * driver sends it — a wrong length there is the one realistic way to corrupt
 * stored settings, so the length is pinned to the read-back rather than
 * computed from the stage count.
 */
export const RAZER_WRITE = {
  dpi: { commandClass: 0x04, commandId: 0x05, dataSize: 0x07 },
  dpiStages: { commandClass: 0x04, commandId: 0x06, dataSize: 0x26 },
  pollingRate: { commandClass: 0x00, commandId: 0x05, dataSize: 0x01 },
  pollingRateExtended: { commandClass: 0x00, commandId: 0x40, dataSize: 0x02 },
  liftOff: { commandClass: 0x0b, commandId: 0x05, dataSize: 0x0a },
  sensorSetting: { commandClass: 0x0b, commandId: 0x0b, dataSize: 0x04 },
  sleepTimeout: { commandClass: 0x07, commandId: 0x03, dataSize: 0x02 },
  lowPowerThreshold: { commandClass: 0x07, commandId: 0x01, dataSize: 0x02 },
  /**
   * Silently rejects `RAZER_TRANSACTION_ID` — see `RAZER_BUTTON_TRANSACTION_ID`.
   * `razerSetButtonMappingCommand`, `razerSetKeyboardMappingCommand`,
   * `razerSetToggleControlCommand` and `razerSetNagaButtonCommand` are the only
   * places that should build this. The Naga V2 HyperSpeed honours it on `0x1f`
   * too, but takes this id as well, so the pin stays.
   *
   * **Stored in device memory, not volatile.** Confirmed on a Viper V3 Pro
   * (`0x00c1`): Mouse Button 4 was disabled, the host application closed, the
   * mouse powered off at its switch for 10 seconds and powered back on. The
   * button was still dead on reconnect and the read reported Disabled, with
   * Synapse never running. So a caller does not need to re-apply mappings
   * after a power cycle, and a user's change survives independently of any
   * host software.
   *
   * The leading argument byte is always `0x01` here. On this device `0x01` is
   * also `RAZER_STORAGE`, the persistent store DPI writes through, which makes
   * a storage selector the obvious reading — but that byte has never been
   * varied on this command, so it is recorded as an unknown rather than
   * assigned that meaning.
   */
  buttonMapping: {
    commandClass: 0x02,
    commandId: 0x0c,
    dataSize: 0x0a,
    transactionId: RAZER_BUTTON_TRANSACTION_ID,
  },
} as const satisfies Record<string, Omit<RazerCommand, "args">>;

export function razerSetDpiCommand(x: number, y: number, storageByte: number = RAZER_STORAGE): RazerCommand {
  return {
    ...RAZER_WRITE.dpi,
    args: [storageByte, (x >> 8) & 0xff, x & 0xff, (y >> 8) & 0xff, y & 0xff, 0x00, 0x00],
  };
}

/**
 * The DPI read, parameterized by the store byte. The V3 family reads the
 * storage byte (`0x01`), but the V2 generation reads the no-store byte (`0x00`)
 * — OpenRazer's driver calls `get_dpi_xy(NOSTORE)` for them — so the shared
 * `RAZER_READ.dpi` cannot be used verbatim.
 */
export function razerReadDpiCommand(storageByte: number = RAZER_STORAGE): RazerCommand {
  return { ...RAZER_READ.dpi, args: [storageByte] };
}

/** The stored stage-table read, parameterized like `razerReadDpiCommand`. */
export function razerReadDpiStagesCommand(storageByte: number = RAZER_STORAGE): RazerCommand {
  return { ...RAZER_READ.dpiStages, args: [storageByte] };
}

/** The fixed number of stage slots a Razer stage table carries. */
export const RAZER_MAX_DPI_STAGES = 5;

/**
 * Rewrites the whole stored DPI stage table (`0x04`/`0x06`), mirroring the
 * matching read's fixed `0x26` payload: `[storage, active, count, stage
 * records...]` where each record is `[index, xHi, xLo, yHi, yLo, 0, 0]`, with
 * unused slots left zero and the count byte telling the firmware to ignore
 * them. `active` is one-based, matching how the mouse numbers its stages in
 * both the DPI-stages read and `razerSetDpiCommand`.
 */
export function razerSetDpiStagesCommand(
  active: number,
  stages: readonly RazerDpi[],
  storageByte: number = RAZER_STORAGE,
): RazerCommand {
  if (stages.length < 1 || stages.length > RAZER_MAX_DPI_STAGES) {
    throw new RazerProtocolError(`A Razer mouse holds between 1 and ${RAZER_MAX_DPI_STAGES} DPI stages.`);
  }
  if (!Number.isInteger(active) || active < 1 || active > stages.length) {
    throw new RazerProtocolError(`Active DPI stage must be between 1 and ${stages.length}.`);
  }
  for (const stage of stages) {
    for (const axis of [stage.x, stage.y]) {
      if (!Number.isInteger(axis) || axis < 0 || axis > 0xffff) {
        throw new RazerProtocolError("DPI stage values must be whole numbers between 0 and 65535.");
      }
    }
  }
  const args = new Array(RAZER_READ.dpiStages.dataSize).fill(0);
  args[0] = storageByte;
  args[1] = active;
  args[2] = stages.length;
  stages.forEach((stage, index) => {
    const offset = STAGE_OFFSET + index * STAGE_LENGTH;
    args[offset] = index;
    args[offset + 1] = (stage.x >> 8) & 0xff;
    args[offset + 2] = stage.x & 0xff;
    args[offset + 3] = (stage.y >> 8) & 0xff;
    args[offset + 4] = stage.y & 0xff;
  });
  return { ...RAZER_WRITE.dpiStages, args };
}

/** Seconds, big-endian, in the same encoding the matching read returns. */
export function razerSetSleepTimeoutCommand(seconds: number): RazerCommand {
  return { ...RAZER_WRITE.sleepTimeout, args: [(seconds >> 8) & 0xff, seconds & 0xff] };
}

/**
 * The payload mirrors the matching read byte for byte: the level on the 0–255
 * scale first, then a trailing zero. Confirmed on hardware by writing 85% and
 * finding `d9 00` still held after a reload.
 */
export function razerSetLowPowerThresholdCommand(percent: number): RazerCommand {
  return { ...RAZER_WRITE.lowPowerThreshold, args: [encodeBatteryLevel(percent), 0x00] };
}

function pollingDivisor(ceiling: number, pollingRateHz: number): number {
  const divisor = ceiling / pollingRateHz;
  if (!Number.isInteger(divisor) || divisor < 1 || divisor > 0xff) {
    throw new RazerProtocolError(`${pollingRateHz} Hz is not a rate this mouse can encode.`);
  }
  return divisor;
}

export function razerSetLegacyPollingCommand(pollingRateHz: number): RazerCommand {
  return { ...RAZER_WRITE.pollingRate, args: [pollingDivisor(1000, pollingRateHz)] };
}

/** The receiver takes the same leading argument its read echoes back. */
export function razerSetExtendedPollingCommand(pollingRateHz: number): RazerCommand {
  return { ...RAZER_WRITE.pollingRateExtended, args: [0x00, pollingDivisor(8000, pollingRateHz)] };
}

export type RazerExtendedEffect =
  | "off"
  | "static"
  | "spectrum"
  | "wave"
  | "reactive"
  | "breathing-random"
  | "breathing-single"
  | "breathing-dual";

/** Effect ids from openrazer's `razer_chroma_extended_matrix_effect_*` family. */
export const RAZER_EFFECT = {
  off: 0x00,
  static: 0x01,
  spectrum: 0x03,
  wave: 0x04,
  reactive: 0x05,
  "breathing-random": 0x02,
  "breathing-single": 0x02,
  "breathing-dual": 0x02,
} as const satisfies Record<RazerExtendedEffect, number>;

export type RazerReactiveSpeed = 1 | 2 | 3 | 4;

/** Synapse's reactive speed scale: 1 is fast, 4 is slow. */
export const RAZER_EFFECT_SPEED = { 1: 1, 2: 2, 3: 3, 4: 4 } as const satisfies Record<RazerReactiveSpeed, number>;

export function parseRazerColor(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) throw new RazerProtocolError(`${hex} is not a "#rrggbb" colour.`);
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/**
 * Extended effect command for the extended-matrix family (`0x0f` / `0x02`),
 * matching openrazer's `razer_chroma_extended_matrix_effect_*` functions,
 * which it dispatches through with `VARSTORE` and a led id. Single-zone mice
 * (Viper Mini, Cobra) take the default logo led; multi-zone ones (Basilisk V3)
 * name the zone through `options.led`.
 *
 * All effects share the `[VARSTORE, led, effect]` header. Breathing variants
 * differ only in the colour count byte and payload length, reactive adds a
 * speed level between the header and its single colour, and wave carries a
 * direction and openrazer's fixed speed byte.
 */
export function razerSetExtendedEffectCommand(
  effect: RazerExtendedEffect,
  options: {
    color?: string;
    color2?: string;
    speed?: RazerReactiveSpeed;
    led?: number;
    storage?: number;
  } = {},
): RazerCommand {
  const args: number[] = [options.storage ?? RAZER_STORAGE, options.led ?? RAZER_LED_LOGO, RAZER_EFFECT[effect]];
  switch (effect) {
    case "off":
    case "spectrum":
    case "breathing-random":
      args.push(0x00, 0x00, 0x00);
      break;
    case "wave":
      // openrazer: arguments[3] = direction, [4] = 0x28 "speed, lower is
      // faster", declared size 6.
      args.push(WAVE_DIRECTION, WAVE_SPEED, 0x00);
      break;
    case "static":
      if (!options.color) throw new RazerProtocolError(`${effect} needs a colour.`);
      args.push(0x00, 0x00, 0x01, ...parseRazerColor(options.color));
      break;
    case "reactive":
      if (!options.color) throw new RazerProtocolError(`${effect} needs a colour.`);
      if (!options.speed) throw new RazerProtocolError("Reactive needs a speed.");
      args.push(0x00, RAZER_EFFECT_SPEED[options.speed], 0x01, ...parseRazerColor(options.color));
      break;
    case "breathing-single":
      if (!options.color) throw new RazerProtocolError("Breathing single needs a colour.");
      args.push(0x01, 0x00, 0x01, ...parseRazerColor(options.color));
      break;
    case "breathing-dual":
      if (!options.color || !options.color2) throw new RazerProtocolError("Breathing dual needs two colours.");
      args.push(0x02, 0x00, 0x02, ...parseRazerColor(options.color), ...parseRazerColor(options.color2));
      break;
  }
  return {
    commandClass: 0x0f,
    commandId: 0x02,
    dataSize: args.length,
    args,
  };
}

/**
 * The older Chroma lighting family (class `0x03`), from openrazer's
 * `razer_chroma_standard_*` functions, which it sends to the Diamondback
 * Chroma on transaction id `0xff`. Not yet confirmed on hardware by this
 * project.
 *
 * The effect write names no led and carries no storage byte: one effect
 * drives every LED on the mouse. Only the brightness pair addresses a led, the
 * backlight, through the storage byte.
 */
export type RazerStandardEffect = RazerExtendedEffect | "wave";

/** Effect ids from openrazer's `MATRIX_EFFECT_*` (razercommon.h). */
export const RAZER_STANDARD_EFFECT = {
  off: 0x00,
  wave: 0x01,
  reactive: 0x02,
  breathing: 0x03,
  spectrum: 0x04,
  static: 0x06,
} as const;

/** Breathing's first argument: how many colours follow, or random. */
const BREATHING_SINGLE = 0x01;
const BREATHING_DUAL = 0x02;
const BREATHING_RANDOM = 0x03;

// ponytail: one fixed wave direction (openrazer takes 1 or 2); add a direction
// option when the lighting card grows a control for it.
const WAVE_DIRECTION = 0x01;
/** The extended wave's speed byte; openrazer always sends this value. */
const WAVE_SPEED = 0x28;

/** The backlight's led id in openrazer's standard family (`BACKLIGHT_LED`). */
const RAZER_LED_BACKLIGHT = 0x05;

/** Brightness travels on a 0-255 scale; the panel works in whole percent. */
const BRIGHTNESS_SCALE = 255;

/**
 * Effect write (`0x03`/`0x0a`) matching openrazer's
 * `razer_chroma_standard_matrix_effect_*` byte for byte, declared data sizes
 * included: the effect id, then that effect's own fields. Breathing always
 * declares eight bytes, whatever its colour count, and reactive puts its speed
 * before the colour.
 */
export function razerSetStandardEffectCommand(
  effect: RazerStandardEffect,
  options: {
    color?: string;
    color2?: string;
    speed?: RazerReactiveSpeed;
  } = {},
): RazerCommand {
  const command = (dataSize: number, args: number[]): RazerCommand => ({
    commandClass: 0x03,
    commandId: 0x0a,
    dataSize,
    args,
  });
  const color = (value: string | undefined, message: string) => {
    if (!value) throw new RazerProtocolError(message);
    return parseRazerColor(value);
  };
  switch (effect) {
    case "off":
      return command(0x01, [RAZER_STANDARD_EFFECT.off]);
    case "spectrum":
      return command(0x01, [RAZER_STANDARD_EFFECT.spectrum]);
    case "wave":
      return command(0x02, [RAZER_STANDARD_EFFECT.wave, WAVE_DIRECTION]);
    case "static":
      return command(0x04, [RAZER_STANDARD_EFFECT.static, ...color(options.color, "static needs a colour.")]);
    case "reactive":
      if (!options.speed) throw new RazerProtocolError("Reactive needs a speed.");
      return command(0x05, [
        RAZER_STANDARD_EFFECT.reactive,
        RAZER_EFFECT_SPEED[options.speed],
        ...color(options.color, "reactive needs a colour."),
      ]);
    case "breathing-random":
      return command(0x08, [RAZER_STANDARD_EFFECT.breathing, BREATHING_RANDOM]);
    case "breathing-single":
      return command(0x08, [
        RAZER_STANDARD_EFFECT.breathing,
        BREATHING_SINGLE,
        ...color(options.color, "Breathing single needs a colour."),
      ]);
    case "breathing-dual":
      return command(0x08, [
        RAZER_STANDARD_EFFECT.breathing,
        BREATHING_DUAL,
        ...color(options.color, "Breathing dual needs two colours."),
        ...color(options.color2, "Breathing dual needs two colours."),
      ]);
  }
}

/** Activate the volatile frame after writing single-row RGB cells. */
export function razerSetStandardCustomEffectCommand(): RazerCommand {
  // OpenRazer's standard custom effect selects the volatile frame (NOSTORE).
  return { commandClass: 0x03, commandId: 0x0a, dataSize: 0x02, args: [0x05, 0x00] };
}

/**
 * Diamondback Chroma / Mamba TE single-row frame (`0x03`/`0x0c`), matching
 * OpenRazer's razer_chroma_misc_one_row_set_custom_frame. Columns are inclusive
 * and zero-based. The fixed 0x32 header is a firmware convention, not the
 * argument capacity: the 80-byte argument area holds 26 RGB cells after the
 * two column bytes. OpenRGB sends all 21 Diamondback cells in one report.
 */
export function razerSetOneRowCustomFrameCommand(startColumn: number, colors: readonly string[]): RazerCommand {
  if (!Number.isInteger(startColumn) || startColumn < 0 || startColumn > 255) {
    throw new RazerProtocolError("The start column must be a whole byte from 0 to 255.");
  }
  if (colors.length < 1 || colors.length > 26 || startColumn + colors.length - 1 > 255) {
    throw new RazerProtocolError("A single-row frame needs 1 to 26 colours within columns 0 to 255.");
  }
  return {
    commandClass: 0x03,
    commandId: 0x0c,
    dataSize: 0x32,
    args: [startColumn, startColumn + colors.length - 1, ...colors.flatMap((color) => parseRazerColor(color))],
  };
}

/** Backlight brightness read (`0x03`/`0x83`); the level answers in the third byte. */
export const RAZER_BACKLIGHT_BRIGHTNESS_READ: RazerCommand = {
  commandClass: 0x03,
  commandId: 0x83,
  dataSize: 0x03,
  args: [RAZER_STORAGE, RAZER_LED_BACKLIGHT],
};

/** Backlight brightness write (`0x03`/`0x03`), in the same layout the read answers. */
export function razerSetBacklightBrightnessCommand(percent: number): RazerCommand {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RazerProtocolError("Brightness must be a whole percentage from 0 to 100.");
  }
  return {
    commandClass: 0x03,
    commandId: 0x03,
    dataSize: 0x03,
    args: [RAZER_STORAGE, RAZER_LED_BACKLIGHT, Math.round((percent * BRIGHTNESS_SCALE) / 100)],
  };
}

/**
 * Whole percent; every whole percent survives the 0-255 round trip unchanged.
 * Both brightness families answer the level in the third byte.
 */
export function decodeBacklightBrightness(args: Uint8Array): number {
  return Math.round((args[2] * 100) / BRIGHTNESS_SCALE);
}

/**
 * Extended-matrix brightness read (`0x0f`/`0x84`) for one led, from openrazer's
 * `razer_chroma_extended_matrix_get_brightness`; the level answers in the
 * third byte like the backlight pair above.
 */
export function razerReadExtendedBrightnessCommand(led: number, storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x0f, commandId: 0x84, dataSize: 0x03, args: [storage, led] };
}

/** Extended-matrix brightness write (`0x0f`/`0x04`), same layout as the read. */
export function razerSetExtendedBrightnessCommand(
  led: number,
  percent: number,
  storage: number = RAZER_STORAGE,
): RazerCommand {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RazerProtocolError("Brightness must be a whole percentage from 0 to 100.");
  }
  return {
    commandClass: 0x0f,
    commandId: 0x04,
    dataSize: 0x03,
    args: [storage, led, Math.round((percent * BRIGHTNESS_SCALE) / 100)],
  };
}

/**
 * Extended-matrix effect read (`0x0f`/`0x82`), supported on newer Razer
 * firmware (confirmed on Basilisk V4 Pro `0x00e3`). Reply args:
 * `[storage, led, effectId, param0, param1, colorCount, r, g, b, ...]`.
 */
export function razerReadExtendedEffectCommand(led: number, storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x0f, commandId: 0x82, dataSize: 0x0c, args: [storage, led] };
}

function formatHexColor(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((channel) => (channel & 0xff).toString(16).padStart(2, "0")).join("")}`;
}

export function decodeExtendedEffect(
  args: Uint8Array | readonly number[],
): { effect: RazerExtendedEffect; color: string | null } | null {
  const effectId = args[2];
  const colorCount = args[5] ?? 0;
  const color = colorCount >= 1 && args.length >= 9
    ? formatHexColor(args[6] ?? 0, args[7] ?? 0, args[8] ?? 0)
    : null;
  switch (effectId) {
    case RAZER_EFFECT.off: return { effect: "off", color: null };
    case RAZER_EFFECT.static: return { effect: "static", color };
    case RAZER_EFFECT.spectrum: return { effect: "spectrum", color: null };
    case RAZER_EFFECT.wave: return { effect: "wave", color: null };
    case RAZER_EFFECT.reactive: return { effect: "reactive", color };
    default: return null;
  }
}

/**
 * Extended-matrix custom frame upload (`0x0f`/`0x03`) matching OpenRazer's
 * `razer_chroma_extended_matrix_set_custom_frame` (`packetLength = 0x47`).
 * Confirmed on Basilisk V4 Pro (`1×7` LED matrix, `0x00e2`/`0x00e3`), where
 * the mouse answers with status `0x01` (busy) even when the frame is applied.
 */
export function razerSetExtendedCustomFrameCommand(
  startColumn: number,
  colors: readonly string[],
  row = 0,
): RazerCommand {
  if (!Number.isInteger(row) || row < 0 || row > 0xff) {
    throw new RazerProtocolError(`Extended custom-frame row ${row} must be 0..255.`);
  }
  if (!Number.isInteger(startColumn) || startColumn < 0 || startColumn > 0xff) {
    throw new RazerProtocolError(`Extended custom-frame start column ${startColumn} must be 0..255.`);
  }
  if (colors.length === 0) {
    throw new RazerProtocolError("Extended custom frame needs at least one LED colour.");
  }
  const stopColumn = startColumn + colors.length - 1;
  const maxCols = Math.floor((0x47 - 5) / 3);
  if (stopColumn > 0xff || colors.length > maxCols) {
    throw new RazerProtocolError(`Extended custom frame supports at most ${maxCols} LEDs per row.`);
  }
  const args: number[] = [0x00, 0x00, row, startColumn, stopColumn];
  for (const hex of colors) {
    args.push(...parseRazerColor(hex));
  }
  return {
    commandClass: 0x0f,
    commandId: 0x03,
    dataSize: 0x47,
    args,
    acceptBusy: true,
  };
}

/**
 * Activates the extended-matrix custom frame (`0x0f`/`0x02`, effect `0x08`,
 * `dataSize = 0x0c`), matching OpenRazer's
 * `razer_chroma_extended_matrix_effect_custom_frame`.
 */
export function razerSetExtendedCustomEffectCommand(): RazerCommand {
  return {
    commandClass: 0x0f,
    commandId: 0x02,
    dataSize: 0x0c,
    args: [0x00, 0x00, 0x08],
  };
}

export class RazerProtocolError extends Error {
  readonly status: number | null;
  /**
   * The reply belonged to an earlier exchange, so re-reading may still find the
   * right one. Distinct from a failure status, which the mouse meant for us.
   */
  readonly stale: boolean;

  constructor(message: string, status: number | null = null, stale = false) {
    super(message);
    this.name = "RazerProtocolError";
    this.status = status;
    this.stale = stale;
  }
}

/**
 * Razer pairs each read with a write that clears the high bit of the command
 * id, so the bit is what separates a question from an instruction. Repeating a
 * question costs nothing; repeating an instruction is what the reference means
 * by "do not automatically retry writes".
 */
export function isRazerGetter(command: RazerCommand): boolean {
  return (command.commandId & 0x80) !== 0;
}

export function razerChecksum(packet: Uint8Array): number {
  let checksum = 0;
  for (let index = CHECKSUM_FIRST; index < CHECKSUM_LAST; index += 1) checksum ^= packet[index];
  return checksum;
}

export function encodeRazerRequest(
  command: RazerCommand,
  transactionId: number = RAZER_TRANSACTION_ID,
): Uint8Array<ArrayBuffer> {
  const packet = new Uint8Array(RAZER_PACKET_LENGTH);
  packet[1] = transactionId;
  packet[5] = command.dataSize;
  packet[6] = command.commandClass;
  packet[7] = command.commandId;
  packet.set(command.args ?? [], ARGS_OFFSET);
  packet[CHECKSUM_INDEX] = razerChecksum(packet);
  return packet;
}

function describe(command: RazerCommand, problem: string): string {
  const hex = (value: number) => `0x${value.toString(16).padStart(2, "0")}`;
  return `Class ${hex(command.commandClass)} command ${hex(command.commandId)} ${problem}.`;
}

/** Returns the reply arguments, or throws with the reported status. */
export function decodeRazerResponse(packet: Uint8Array, command: RazerCommand): Uint8Array {
  if (packet.length !== RAZER_PACKET_LENGTH) {
    throw new RazerProtocolError(describe(command, `returned ${packet.length} bytes instead of ${RAZER_PACKET_LENGTH}`));
  }
  if (packet[CHECKSUM_INDEX] !== razerChecksum(packet)) {
    throw new RazerProtocolError(describe(command, "returned a reply with a bad checksum"));
  }
  const status = packet[0];
  if (status === RAZER_STATUS.unsupported) {
    throw new RazerProtocolError(describe(command, "is not supported by this mouse"), status);
  }
  if (status !== RAZER_STATUS.ok && !(command.acceptBusy && status === RAZER_STATUS.busy)) {
    throw new RazerProtocolError(describe(command, `returned status ${`0x${status.toString(16).padStart(2, "0")}`}`), status);
  }
  if (packet[6] !== command.commandClass || packet[7] !== command.commandId) {
    throw new RazerProtocolError(describe(command, "was answered by a different command"), status, true);
  }
  const length = Math.min(packet[5], RAZER_PACKET_LENGTH - ARGS_OFFSET);
  return packet.slice(ARGS_OFFSET, ARGS_OFFSET + length);
}

export function decodeFirmwareVersion(args: Uint8Array): string {
  return `${args[0]}.${args[1]}`;
}

export function decodeSerial(args: Uint8Array): string {
  let text = "";
  for (const byte of args) {
    if (byte === 0) break;
    text += String.fromCharCode(byte);
  }
  return text.trim();
}

export function decodeBatteryPercent(args: Uint8Array): number {
  return Math.round((args[1] * 100) / BATTERY_SCALE);
}

/**
 * The low-power threshold shares the battery level's 0–255 scale rather than
 * being a percentage, so 0x4d is 30% and reading it as a percent is wrong by a
 * factor of two and a half.
 *
 * It also sits in the *first* argument byte, where battery, charging and sleep
 * all pad with a leading zero and answer in the second. The mouse replied
 * `4d 00` where Synapse showed 30%, so the class is not consistent about this
 * and the shared decoder cannot be reused.
 */
export function decodeLowPowerThreshold(args: Uint8Array): number {
  return Math.round((args[0] * 100) / BATTERY_SCALE);
}

export function encodeBatteryLevel(percent: number): number {
  return Math.round((percent * BATTERY_SCALE) / 100);
}

export function decodeCharging(args: Uint8Array): boolean {
  return args[1] === 1;
}

/**
 * Idle sleep is a whole number of seconds, unlike battery and charging in the
 * same class, which pad their one meaningful byte with a leading zero.
 */
export function decodeSleepTimeout(args: Uint8Array): number {
  return (args[0] << 8) | args[1];
}

export interface RazerDpi {
  x: number;
  y: number;
}

export function decodeDpi(args: Uint8Array): RazerDpi {
  return { x: (args[1] << 8) | args[2], y: (args[3] << 8) | args[4] };
}

export interface RazerDpiStages {
  /** One-based index into `stages`, as reported by the mouse. */
  active: number;
  stages: RazerDpi[];
}

export function decodeDpiStages(args: Uint8Array): RazerDpiStages {
  const count = args[2];
  const stages: RazerDpi[] = [];
  for (let index = 0; index < count; index += 1) {
    const offset = STAGE_OFFSET + index * STAGE_LENGTH;
    if (offset + 4 >= args.length) break;
    stages.push({
      x: (args[offset + 1] << 8) | args[offset + 2],
      y: (args[offset + 3] << 8) | args[offset + 4],
    });
  }
  return { active: args[1], stages };
}

/**
 * Lift-off distance. The vendor software presents this as two different
 * controls behind one checkbox, and the mouse stores both independently:
 *
 * - Asymmetric off: a single three-stop slider, "Tracking Distance".
 * - Asymmetric on: two 26-step sliders, lift-off and landing.
 *
 * Switching modes leaves the other mode's stored value untouched, so neither
 * reading destroys the other.
 */
export type RazerTrackingDistance = "Low" | "Medium" | "High";

/** Indexed by the byte the mouse reports, so the order is the encoding. */
export const RAZER_TRACKING_DISTANCES: readonly RazerTrackingDistance[] = ["Low", "Medium", "High"];

/** Synapse's own numbering. Landing must stay strictly below lift-off. */
export const RAZER_LIFT_OFF_MIN = 2;
export const RAZER_LIFT_OFF_MAX = 26;
export const RAZER_LANDING_MIN = 1;
export const RAZER_LANDING_MAX = 25;

/**
 * Second argument of every class 0x0b write the vendor software was observed
 * making. It reads as a feature selector — smart tracking — and the mouse
 * rejects the packet without it.
 */
const RAZER_SENSOR_SELECTOR = 0x04;

/**
 * Third argument of `0x0b`/`0x0b`, choosing which setting the fourth carries.
 * Both were read off the vendor software's own traffic and confirmed on
 * hardware.
 */
const RAZER_SENSOR_SETTING = {
  trackingDistance: 0x01,
  asymmetric: 0x04,
} as const;

export interface RazerLiftOff {
  /** Null when the mouse reports a level outside the three the slider offers. */
  tracking: RazerTrackingDistance | null;
  liftOff: number;
  landing: number;
}

/**
 * Both asymmetric levels are stored one below the number Synapse displays, so
 * lift-off 26 is 0x19 and landing 25 is 0x18. Confirmed at 5/4, 16/11 and 26/25,
 * with the middle reading predicted before it was measured.
 *
 * Byte[0] echoes whatever argument the request carried and byte[1] was zero in
 * every capture, so neither is read here — arguments 0x00 through 0x07 all
 * returned the same levels, which rules out a per-profile store.
 */
export function decodeLiftOff(args: Uint8Array): RazerLiftOff {
  return {
    tracking: RAZER_TRACKING_DISTANCES[args[2]] ?? null,
    liftOff: args[3] + 1,
    landing: args[4] + 1,
  };
}

/**
 * The highest landing a given lift-off permits: lift-off 10 allows 9, and so on
 * down to the floor of 1.
 *
 * Landing is bounded by lift-off rather than locked to it — the vendor software
 * caps its own slider the same way, and 16/11 is a perfectly ordinary pair. The
 * firmware stores an inverted pair without complaint, and one session left the
 * mouse holding lift-off 2 with landing 26, which the vendor software cannot
 * even express. Nothing downstream catches that, so the rule is enforced here.
 */
export function razerMaxLanding(liftOff: number): number {
  return Math.min(RAZER_LANDING_MAX, Math.max(RAZER_LANDING_MIN, liftOff - 1));
}

/**
 * Selects the mouse's symmetric tracking distance, and by doing so switches it
 * out of asymmetric mode.
 *
 * The mouse has no readable mode bit and no mode flag to set. It honours
 * whichever of the two stores was written most recently, so writing a tracking
 * level *is* the way to return to symmetric — confirmed by the asymmetric pair
 * write being rejected immediately afterwards.
 */
export function razerSetTrackingDistanceCommand(distance: RazerTrackingDistance): RazerCommand {
  const level = RAZER_TRACKING_DISTANCES.indexOf(distance);
  if (level < 0) throw new RazerProtocolError(`${distance} is not a tracking distance this mouse offers.`);
  return {
    ...RAZER_WRITE.sensorSetting,
    args: [0x00, RAZER_SENSOR_SELECTOR, RAZER_SENSOR_SETTING.trackingDistance, level],
  };
}

/**
 * Unlocks the asymmetric pair write, which the mouse rejects with status `0x03`
 * in symmetric mode — and rejects while still moving what the read reports, so
 * skipping this produces a driver that appears to work and never touches the
 * sensor.
 *
 * There is no matching disable. Sending value `0x00` was accepted and changed
 * nothing; the vendor software leaves asymmetric mode by writing a tracking
 * level instead, which is what `razerSetTrackingDistanceCommand` does.
 */
export function razerEnableAsymmetricLiftOffCommand(): RazerCommand {
  return {
    ...RAZER_WRITE.sensorSetting,
    args: [0x00, RAZER_SENSOR_SELECTOR, RAZER_SENSOR_SETTING.asymmetric, 0x01],
  };
}

/**
 * Canonical asymmetric lift-off unlock: the same sensor-setting write as
 * `razerEnableAsymmetricLiftOffCommand` with value `0x00`. The 1.14 sweep found
 * both values arm the pair write, but only the `0x01` form is verified on
 * 1.12, so this is the driver's fallback arm, never the shipped form.
 */
export function razerEnableAsymmetricLiftOffCanonicalCommand(): RazerCommand {
  return {
    ...RAZER_WRITE.sensorSetting,
    args: [0x00, RAZER_SENSOR_SELECTOR, RAZER_SENSOR_SETTING.asymmetric, 0x00],
  };
}

/**
 * Calibration-mode-on step, `0x0b`/`0x03` `00 04 01`. Not required on the
 * swept firmware 1.14 units, where the unlock alone arms the pair write, so it
 * is sent only as the last-resort arm in `setLiftOff` for a unit that refuses
 * both unlock values. Carries the same sensor selector as the settings writes;
 * the layout is read off the experiment notes rather than verified on
 * hardware, which is why it comes last.
 */
export function razerEnableSensorCalibrationCommand(): RazerCommand {
  return {
    commandClass: 0x0b,
    commandId: 0x03,
    dataSize: 0x03,
    args: [0x00, RAZER_SENSOR_SELECTOR, 0x01],
  };
}

/**
 * Lift-off write, transcribed from the vendor software's own packet rather than
 * inferred: `dataSize 0x0a`, then `00 04` before the pair. It does NOT mirror
 * the read's layout, which is what three earlier guesses assumed — each was
 * answered `0x03` while still disturbing the stored values.
 *
 * Must be preceded by `razerEnableAsymmetricLiftOffCommand`.
 *
 * Confirmed on hardware: status `0x02`, read-back exact, and the change is
 * felt at the sensor, which a read-back alone cannot establish.
 */
export function razerSetLiftOffCommand(liftOff: number, landing: number): RazerCommand {
  if (!Number.isInteger(liftOff) || liftOff < RAZER_LIFT_OFF_MIN || liftOff > RAZER_LIFT_OFF_MAX) {
    throw new RazerProtocolError(`Lift-off must be a whole number between ${RAZER_LIFT_OFF_MIN} and ${RAZER_LIFT_OFF_MAX}.`);
  }
  if (!Number.isInteger(landing) || landing < RAZER_LANDING_MIN || landing > RAZER_LANDING_MAX) {
    throw new RazerProtocolError(`Landing must be a whole number between ${RAZER_LANDING_MIN} and ${RAZER_LANDING_MAX}.`);
  }
  // The firmware stores an inverted pair without complaint — a write of
  // landing 26 against lift-off 2 round-tripped and left the mouse in a state
  // the vendor software cannot express. Nothing downstream will catch this.
  if (landing >= liftOff) {
    throw new RazerProtocolError(`Landing (${landing}) must be below lift-off (${liftOff}).`);
  }
  return {
    ...RAZER_WRITE.liftOff,
    args: [0x00, RAZER_SENSOR_SELECTOR, liftOff - 1, landing - 1, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  };
}

/**
 * Legacy polling encodes the rate as a divisor of 1000, so it cannot express
 * the HyperPolling rates. Wireless answers this command as unsupported.
 */
export function decodeLegacyPollingRate(args: Uint8Array): number {
  if (!args[0]) throw new RazerProtocolError("The mouse reported an unknown polling rate.");
  return Math.round(1000 / args[0]);
}

/**
 * HyperPolling rates encode as a divisor of 8000. The first reply byte echoes
 * the request argument, so the rate lives in the second. Wired answers this
 * command as unsupported.
 */
export function decodeExtendedPollingRate(args: Uint8Array): number {
  if (!args[1]) throw new RazerProtocolError("The mouse reported an unknown polling rate.");
  return Math.round(8000 / args[1]);
}


/**
 * The four controls the button-mapping write has been confirmed against, on
 * the Viper V3 Pro's Standard layer. Left Click and Right Click use standard
 * USB HID button numbering (1, 2), confirmed physically rather than assumed —
 * writing Mouse Button 4's slot with each index and pressing it produced a
 * real left-click and right-click. Mouse Button 4/5 matched their Synapse
 * names directly. Cross-assignable among each other, plus Disabled.
 *
 * Scroll Up, Scroll Down and the bottom sensitivity button ship too, but as a
 * separate, narrower kind of control — see `RazerToggleControl`. Scroll Click
 * and Hypershift remain unshipped: Scroll Click's index is known but this
 * driver's own write to it has only been physically checked against the wrong
 * action, and Hypershift's read does not honour a requested layer at all.
 *
 * The union is shared by every model's control set, so which names a client
 * accepts is per model: `RAZER_BUTTON_CONTROLS` on the shared client,
 * `VIPER_MINI_BUTTON_CONTROLS` and `NAGA_V2_HYPERSPEED_BUTTON_CONTROLS` on
 * theirs. Each client refuses a name outside its own list.
 */
export type RazerButtonControl =
  | "leftClick"
  | "scrollClick"
  | "rightClick"
  | "mouse4"
  | "mouse5"
  | "dpiButton"
  | RazerNagaButtonControl;

/** The Naga V2 HyperSpeed's controls beyond the shared ones — see `NAGA_V2_HYPERSPEED_BUTTON_CONTROLS`. */
export type RazerNagaButtonControl =
  | "wheelUp"
  | "wheelDown"
  | "tiltLeft"
  | "tiltRight"
  | "topButton1"
  | "topButton2"
  | "side1" | "side2" | "side3" | "side4" | "side5" | "side6"
  | "side7" | "side8" | "side9" | "side10" | "side11" | "side12";

/** Layer argument of the class `0x02` commands: 0 is Standard, 1 is Hypershift. */
export const RAZER_STANDARD_LAYER = 0x00;
export const RAZER_HYPERSHIFT_LAYER = 0x01;

export const RAZER_BUTTON_CONTROLS: readonly RazerButtonControl[] = ["leftClick", "rightClick", "mouse4", "mouse5"];

/**
 * The Viper Mini's whole button set, in the order the panel shows it. `dpiButton`
 * is the button behind the scroll wheel, not an underside button: the V3 Pro's
 * `sensitivityButton` sits underneath, and this model reuses the same index for a
 * top-side control.
 *
 * Two of these are model-specific. `scrollClick` (`0x03`) is the wheel press:
 * the index is known everywhere, but this driver's own write to it on the V3
 * Pro was only ever physically checked against the wrong action, so it is not
 * in the shared list. `dpiButton` (`0x60`) is the V3 Pro's two-state
 * `sensitivityButton`, where this firmware instead keeps a plain keyboard
 * action (`02 02 00 73`, F24) — an ordinary cross-assignable control here.
 */
export const VIPER_MINI_BUTTON_CONTROLS: readonly RazerButtonControl[] = [
  "leftClick",
  "scrollClick",
  "rightClick",
  "mouse4",
  "mouse5",
  "dpiButton",
];

/** The index a control occupies in the class `0x02` commands and the table. */
export function razerButtonControlIndex(control: RazerButtonControl): number {
  // A name from outside the union (a saved profile from another model, say)
  // would otherwise encode as control byte 0x00 and still go out on the wire.
  const index = RAZER_BUTTON_CONTROL_INDEX[control];
  if (index === undefined) throw new RazerProtocolError(`"${String(control)}" is not a button control.`);
  return index;
}

const RAZER_BUTTON_CONTROL_INDEX: Record<RazerButtonControl, number> = {
  leftClick: 0x01,
  scrollClick: 0x03,
  rightClick: 0x02,
  mouse4: 0x04,
  mouse5: 0x05,
  dpiButton: 0x60,
  wheelUp: 0x09,
  wheelDown: 0x0a,
  topButton1: 0x0b,
  topButton2: 0x0c,
  tiltLeft: 0x34,
  tiltRight: 0x35,
  side1: 0x40,
  side2: 0x41,
  side3: 0x42,
  side4: 0x43,
  side5: 0x44,
  side6: 0x45,
  side7: 0x46,
  side8: 0x47,
  side9: 0x48,
  side10: 0x49,
  side11: 0x4a,
  side12: 0x4b,
};

/** Every mapping the panel can offer: each control's own action, plus Disabled. */
export const RAZER_BUTTON_MAPPINGS = ["Left Click", "Right Click", "Mouse Button 4", "Mouse Button 5", "Disabled"] as const;
export type RazerButtonMapping =
  | (typeof RAZER_BUTTON_MAPPINGS)[number]
  | "Middle Click"
  | "Hypershift"
  | RazerNagaButtonMapping;

/**
 * The Viper Mini's option list. Two entries are here and nowhere else:
 *
 * - `Middle Click` (`01 01 03`) — the mouse's own wheel-press action, so the
 *   encoding is read straight off the device even though no other control has
 *   been assigned it yet.
 * - `Hypershift` (`0c 01 01`) — checked on this firmware: the button behind the
 *   scroll wheel
 *   became the layer modifier and the other buttons changed what they send
 *   while it was held.
 */
export const VIPER_MINI_BUTTON_MAPPINGS: readonly RazerButtonMapping[] = [
  "Left Click",
  "Middle Click",
  "Right Click",
  "Mouse Button 4",
  "Mouse Button 5",
  "Hypershift",
  "Disabled",
];

// Each control's own label doubles as the mapping that plays its native
// action, so the type carries that: "leftClick"'s label is also a valid
// RazerButtonMapping, not just display text. `dpiButton` is display-only — its
// factory action is a keyboard key, not one of the mouse mappings.
export const RAZER_BUTTON_CONTROL_LABEL: Record<RazerButtonControl, string> = {
  leftClick: "Left Click",
  scrollClick: "Middle Click",
  rightClick: "Right Click",
  mouse4: "Mouse Button 4",
  mouse5: "Mouse Button 5",
  dpiButton: "DPI Button",
  wheelUp: "Wheel Up",
  wheelDown: "Wheel Down",
  tiltLeft: "Wheel Tilt Left",
  tiltRight: "Wheel Tilt Right",
  topButton1: "Top Button 1",
  topButton2: "Top Button 2",
  side1: "Side Button 1",
  side2: "Side Button 2",
  side3: "Side Button 3",
  side4: "Side Button 4",
  side5: "Side Button 5",
  side6: "Side Button 6",
  side7: "Side Button 7",
  side8: "Side Button 8",
  side9: "Side Button 9",
  side10: "Side Button 10",
  side11: "Side Button 11",
  side12: "Side Button 12",
};

/**
 * Control index -> the mapping that replays it. `dpiButton` is absent because
 * its factory action is a keyboard key, and a key is not one of the mappings.
 */
const RAZER_CONTROL_MAPPING_LABEL: Partial<Record<RazerButtonControl, RazerButtonMapping>> = {
  leftClick: "Left Click",
  scrollClick: "Middle Click",
  rightClick: "Right Click",
  mouse4: "Mouse Button 4",
  mouse5: "Mouse Button 5",
};

const RAZER_MAPPING_CONTROL: Partial<Record<RazerButtonMapping, RazerButtonControl>> = Object.fromEntries(
  Object.entries(RAZER_CONTROL_MAPPING_LABEL).map(([control, label]) => [label, control]),
);

/**
 * Encodes a mapping into the write's trailing `[type, len, value]`.
 * `type=0x01, len=0x01, value=<control index>` makes the target control
 * perform *that* index's action — confirmed cross-control on hardware, not
 * just identity: Mouse Button 4 written with Right Click's index physically
 * right-clicked. `type=0x00` is Disabled.
 */
function razerEncodeButtonMapping(mapping: RazerButtonMapping): readonly [number, number, number] {
  if (mapping === "Disabled") return [0x00, 0x00, 0x00];
  // The layer modifier: `0c 01 01`, read off the Viper Mini's own firmware.
  if (mapping === "Hypershift") return [0x0c, 0x01, 0x01];
  const control = RAZER_MAPPING_CONTROL[mapping];
  if (!control) throw new RazerProtocolError(`"${mapping}" is not a button mapping this driver can send.`);
  return [0x01, 0x01, RAZER_BUTTON_CONTROL_INDEX[control]];
}

/**
 * Decodes a button-mapping reply back to a label. Returns null for an
 * encoding this driver does not recognise — a keyboard shortcut, a control
 * outside the four shipped here, or anything else unmapped — so a caller can
 * preserve it rather than misrepresent it as one of the known five.
 */
export function razerDecodeButtonMapping(args: Uint8Array): RazerButtonMapping | null {
  const type = args[3];
  const len = args[4];
  const value = args[5];
  if (type === 0x00) return "Disabled";
  if (type === 0x0c && len === 0x01 && value === 0x01) return "Hypershift";
  if (type !== 0x01) return null;
  const entry = (Object.entries(RAZER_CONTROL_MAPPING_LABEL) as Array<[RazerButtonControl, RazerButtonMapping]>)
    .find(([control]) => RAZER_BUTTON_CONTROL_INDEX[control] === value);
  return entry ? entry[1] : null;
}

/**
 * Class `0x02`/`0x8e` answers with one profile's whole keymap in a single reply:
 * the three request arguments, six header bytes, one 8-byte record per control,
 * and a trailer. Records are `[control, type, control, a, b, 0, 0, 0]` — the
 * third byte repeats the control, which is what tells a reader this is the
 * layout it thinks it is.
 *
 * Captured on a Viper Mini with every slot set to a distinct, known action, then
 * re-read after a single slot changed; only that record's `a` byte moved. Types:
 * `0x00` disabled, `0x01` mouse button (value in `a`), `0x02` keyboard key (mod
 * in `a`, usage in `b`), `0x0c` Hypershift (value in `a`, length implied).
 *
 * Null when the reply does not match that shape, so a caller can fall back to
 * reading each control on its own rather than misreading a table.
 */
export function razerReadKeymapTableCommand(
  profile: number = RAZER_STORAGE,
  layer: number = RAZER_STANDARD_LAYER,
): RazerCommand {
  return { commandClass: 0x02, commandId: 0x8e, dataSize: 0x50, args: [profile, 0x00, layer] };
}

const KEYMAP_CONTROL_IDS: ReadonlySet<number> = new Set([0x01, 0x02, 0x03, 0x04, 0x05, 0x60, 0x09, 0x0a]);

/**
 * How far into the reply the records start, for the arguments this driver sends
 * (`[profile, 0x00, layer]`). The preamble carries the echoed arguments plus
 * padding the firmware sizes from those arguments, so it is not the same offset
 * a different request gets — hence a parameter rather than a constant.
 */
export const RAZER_KEYMAP_TABLE_START = 11;

export function razerDecodeKeymapTable(
  args: Uint8Array,
  profile: number = RAZER_STORAGE,
  layer: number = RAZER_STANDARD_LAYER,
  tableStart: number = RAZER_KEYMAP_TABLE_START,
): Map<number, string> | null {
  const RECORD_LENGTH = 8;
  if (args.length < tableStart + RECORD_LENGTH) return null;
  const table = new Map<number, string>();
  let seen = 0;
  for (let at = tableStart; at + RECORD_LENGTH <= args.length - 1; at += RECORD_LENGTH) {
    const control = args[at]!;
    const type = args[at + 1]!;
    if (control === 0x00 && type === 0x00) break; // padding
    if (!KEYMAP_CONTROL_IDS.has(control)) return null;
    if (type !== 0x00 && type !== 0x01 && type !== 0x02 && type !== 0x06 && type !== 0x0c) return null;
    const action = new Uint8Array(8);
    action[0] = profile;
    action[1] = control;
    action[2] = layer;
    action[3] = type;
    action[4] = type === 0x02 ? 0x02 : 0x01;
    action[5] = args[at + 3]!;
    action[6] = args[at + 4]!;
    const mapping = razerDecodeButtonMapping(action);
    const key = mapping ? null : razerDecodeKeyboardMapping(action);
    const label = mapping ?? (key ? razerKeyLabel(key) : razerDecodeDpiAction(action));
    if (label && !table.has(control)) table.set(control, label);
    seen += 1;
  }
  return seen >= 2 && table.size > 0 ? table : null;
}

/**
 * Only the Standard layer is trusted for reads on the Viper — see
 * `RAZER_READ.buttonMapping`. The Naga V2 HyperSpeed honours the layer.
 */
export function razerReadButtonMappingCommand(control: RazerButtonControl, layer: number = RAZER_STANDARD_LAYER): RazerCommand {
  return { ...RAZER_READ.buttonMapping, args: [0x01, razerButtonControlIndex(control), layer] };
}

/**
 * Left Click cannot be reassigned or disabled on the Standard layer — Synapse
 * enforces the same restriction, presumably because it is the only reliable
 * way to interact with Windows (and with Synapse itself) at all. Exported so
 * the UI can disable the control outright instead of letting a user hit the
 * error.
 */
export const RAZER_LOCKED_BUTTON_CONTROL: RazerButtonControl = "leftClick";

export function razerSetButtonMappingCommand(
  control: RazerButtonControl,
  mapping: RazerButtonMapping,
  layer: number = RAZER_STANDARD_LAYER,
): RazerCommand {
  if (control === RAZER_LOCKED_BUTTON_CONTROL && mapping !== RAZER_BUTTON_CONTROL_LABEL[RAZER_LOCKED_BUTTON_CONTROL]) {
    throw new RazerProtocolError(
      `${RAZER_BUTTON_CONTROL_LABEL[RAZER_LOCKED_BUTTON_CONTROL]} is fixed on the Standard layer and cannot be reassigned or disabled.`,
    );
  }
  const [type, len, value] = razerEncodeButtonMapping(mapping);
  return {
    ...RAZER_WRITE.buttonMapping,
    args: [0x01, razerButtonControlIndex(control), layer, type, len, value, 0x00, 0x00, 0x00, 0x00],
  };
}

/**
 * A keyboard key a button sends instead of a mouse action.
 *
 * Verified on a Viper Mini (firmware v1.3) rather than inferred: its DPI button
 * ships as `02 02 00 73` (F24), and writing the same shape to the side buttons
 * on the Hypershift layer produced real F13/F14 key events, confirmed with
 * `wev` and surviving a replug. The write layout mirrors the mouse actions —
 * `[profile, control, layer, 0x02, 0x02, mods, usage]` — with the length byte
 * counting the two bytes after it.
 *
 * `mods` is the same modifier bitfield the rest of the driver's keyboard
 * payloads use; `usage` is a HID keyboard usage (0x04 = a, 0x68 = F13).
 */
export interface RazerKeyAction {
  mods: number;
  usage: number;
}

export const RAZER_KEY_MODIFIERS: Readonly<Record<string, number>> = {
  ctrl: 0x01,
  shift: 0x02,
  alt: 0x04,
  meta: 0x08,
};

const RAZER_KEY_NAMES: Readonly<Record<number, string>> = (() => {
  const names: Record<number, string> = {};
  for (let i = 0; i < 26; i += 1) names[0x04 + i] = String.fromCharCode(65 + i);
  for (let i = 0; i < 10; i += 1) names[0x1e + i] = String((i + 1) % 10);
  for (let i = 0; i < 12; i += 1) names[0x3a + i] = `F${i + 1}`;
  for (let i = 0; i < 12; i += 1) names[0x68 + i] = `F${i + 13}`;
  return Object.assign(names, {
    // Modifier keys as keys, for a button that sends Ctrl / Shift / Alt on its
    // own: the HID usage form, 02 02 00 e0, which `wev` confirmed sends a real
    // Control_L press and release.
    0xe0: "Ctrl",
    0xe1: "Shift",
    0xe2: "Alt",
    0xe3: "Meta",
    0xe4: "Right Ctrl",
    0xe5: "Right Shift",
    0xe6: "Right Alt",
    0xe7: "Right Meta",
    0x28: "Enter",
    0x29: "Esc",
    0x2a: "Backspace",
    0x2b: "Tab",
    0x2c: "Space",
    0x2d: "Minus",
    0x2e: "Equals",
    0x2f: "[",
    0x30: "]",
    0x31: "\\",
    0x33: ";",
    0x34: "'",
    0x35: "`",
    0x36: ",",
    0x37: ".",
    0x38: "/",
    0x39: "Caps Lock",
    0x46: "Print Screen",
    0x47: "Scroll Lock",
    0x48: "Pause",
    0x49: "Insert",
    0x4a: "Home",
    0x4b: "Page Up",
    0x4c: "Delete",
    0x4d: "End",
    0x4e: "Page Down",
    0x4f: "Right",
    0x50: "Left",
    0x51: "Down",
    0x52: "Up",
    0x53: "Num Lock",
    0x54: "Numpad /",
    0x55: "Numpad *",
    0x56: "Numpad -",
    0x57: "Numpad +",
    0x58: "Numpad Enter",
    0x62: "Numpad 0",
    0x63: "Numpad .",
  });
})();

/**
 * How a key reads in the panel, e.g. `Ctrl+Shift+F13`. Used as the mapping
 * label so a button carrying a key is not mistaken for one the driver cannot
 * name, which is what a `null` decode would look like.
 */
export function razerKeyLabel(key: RazerKeyAction): string {
  const parts: string[] = [];
  if (key.mods & RAZER_KEY_MODIFIERS.ctrl!) parts.push("Ctrl");
  if (key.mods & RAZER_KEY_MODIFIERS.shift!) parts.push("Shift");
  if (key.mods & RAZER_KEY_MODIFIERS.alt!) parts.push("Alt");
  if (key.mods & RAZER_KEY_MODIFIERS.meta!) parts.push("Meta");
  const name = RAZER_KEY_NAMES[key.usage] ?? `0x${key.usage.toString(16).padStart(2, "0")}`;
  parts.push(key.usage >= 0x59 && key.usage <= 0x61 ? `Numpad ${key.usage - 0x59 + 1}` : name);
  return parts.join("+");
}

export function razerSetKeyboardMappingCommand(
  control: RazerButtonControl,
  key: RazerKeyAction,
  layer: number = RAZER_STANDARD_LAYER,
): RazerCommand {
  if (control === RAZER_LOCKED_BUTTON_CONTROL) {
    throw new RazerProtocolError(
      `${RAZER_BUTTON_CONTROL_LABEL[RAZER_LOCKED_BUTTON_CONTROL]} is fixed on the Standard layer and cannot be reassigned or disabled.`,
    );
  }
  // One byte each on the wire: a larger usage would be truncated into a
  // different key, and modifiers beyond the four left-hand bits have never been
  // written by this driver.
  if (!Number.isInteger(key.usage) || key.usage < 0x01 || key.usage > 0xff) {
    throw new RazerProtocolError(`Key usage ${key.usage} is not a single HID keyboard usage.`);
  }
  if (!Number.isInteger(key.mods) || key.mods < 0 || key.mods > 0x0f) {
    throw new RazerProtocolError(`Modifier mask ${key.mods} is outside Ctrl, Shift, Alt and Meta.`);
  }
  return {
    ...RAZER_WRITE.buttonMapping,
    args: [0x01, razerButtonControlIndex(control), layer, 0x02, 0x02, key.mods, key.usage, 0x00, 0x00, 0x00],
  };
}

/**
 * DPI actions, type `0x06`: the wheel-side button's factory job on most of these
 * mice is to step or cycle the sensitivity, not to send a key. Sub-operation
 * ids are the ones the class `0x04` commands use (`01` up, `02` down, `06`
 * cycle up with wraparound, `07` cycle down).
 */
const RAZER_DPI_ACTION_LABELS: Readonly<Record<number, string>> = {
  0x01: "DPI Up",
  0x02: "DPI Down",
  // `06` is the wraparound step — the Viper Mini's factory job for its bottom
  // button — and `07` its downward twin.
  0x06: "DPI Up Wrap",
  0x07: "DPI Down Wrap",
};

export function razerDecodeDpiAction(args: Uint8Array): string | null {
  if (args[3] !== 0x06) return null;
  return RAZER_DPI_ACTION_LABELS[args[5] ?? -1] ?? null;
}

/**
 * The keyboard action in a button-mapping reply, or null when the reply is not
 * a keyboard action. `razerDecodeButtonMapping` deliberately returns null for
 * this type; callers that can carry keys read them through this instead.
 */
export function razerDecodeKeyboardMapping(args: Uint8Array): RazerKeyAction | null {
  if (args[3] !== 0x02) return null;
  // The reply echoes the three request args, so the action starts at index 3:
  // type, length, modifier, usage.
  return { mods: args[5] ?? 0, usage: args[6] ?? 0 };
}

/**
 * The Naga V2 HyperSpeed's (`0x00b4`) whole button set, in the order the panel
 * shows it. Ids come from issue #263's notes (after Sidearm's MIT-licensed
 * Naga catalog), and every one was read on both layers on firmware 1.1 over
 * the stock receiver. Writes were pressed, not just read back: side buttons 1,
 * 7–10 and 12, top button 1, wheel tilt left and wheel down each produced the
 * written action, and every change survived a power cycle.
 *
 * No `mouse4`/`mouse5` here: this mouse has no dedicated back/forward
 * controls, it maps those actions onto side buttons instead.
 */
export const NAGA_V2_HYPERSPEED_BUTTON_CONTROLS: readonly RazerButtonControl[] = [
  "leftClick",
  "scrollClick",
  "rightClick",
  "wheelUp",
  "wheelDown",
  "tiltLeft",
  "tiltRight",
  "topButton1",
  "topButton2",
  "side1",
  "side2",
  "side3",
  "side4",
  "side5",
  "side6",
  "side7",
  "side8",
  "side9",
  "side10",
  "side11",
  "side12",
];

export type RazerNagaButtonMapping =
  | "Scroll Up"
  | "Scroll Down"
  | "Tilt Left"
  | "Tilt Right"
  | "Volume Up"
  | "Volume Down"
  | "Mute"
  | "Play/Pause"
  | "Next Track"
  | "Previous Track"
  | "DPI Up"
  | "DPI Down"
  | "DPI Up Wrap";

/**
 * Every action the Naga panel offers, with the bytes it writes from the action
 * type on. Each one is either a write that was pressed on hardware or a record
 * the mouse itself held from Synapse and played in use:
 *
 * - `01 01 <index>` mouse buttons. Middle Click and Scroll Down were each
 *   written to a side button, which then middle-clicked and scrolled down;
 *   Back/Forward and Scroll Up are the factory records of side buttons and the
 *   wheel.
 * - `0e 01 <68|69> 00 14` wheel tilt. Captured verbatim from the tilt controls
 *   and written back verbatim; Tilt Left written to a side button scrolled
 *   sideways, repeating while held. Nothing else about this type is known, so
 *   it is matched and written as an opaque record.
 * - `0a 02 00 <usage>` HID consumer usages. Mute was written to a side button
 *   and muted the host; the rest are the records Synapse left on the top and
 *   side buttons.
 * - `06 01 <op>` DPI steps, the same operation ids `razerDecodeDpiAction`
 *   reads. DPI Up was written to a side button and moved the active stage up
 *   one; DPI Down and DPI Up Wrap are Synapse's records.
 * - `0c 01 01` Hypershift. Written to a side button: holding it switched another
 *   button to its Hypershift-layer key, and releasing it switched back.
 * - `00 00` Disabled. Written to a side button, which then sent nothing.
 */
const NAGA_ACTIONS: ReadonlyArray<readonly [RazerButtonMapping, readonly number[]]> = [
  ["Left Click", [0x01, 0x01, 0x01]],
  ["Right Click", [0x01, 0x01, 0x02]],
  ["Middle Click", [0x01, 0x01, 0x03]],
  ["Mouse Button 4", [0x01, 0x01, 0x04]],
  ["Mouse Button 5", [0x01, 0x01, 0x05]],
  ["Scroll Up", [0x01, 0x01, 0x09]],
  ["Scroll Down", [0x01, 0x01, 0x0a]],
  ["Tilt Left", [0x0e, 0x01, 0x68, 0x00, 0x14]],
  ["Tilt Right", [0x0e, 0x01, 0x69, 0x00, 0x14]],
  ["Volume Up", [0x0a, 0x02, 0x00, 0xe9]],
  ["Volume Down", [0x0a, 0x02, 0x00, 0xea]],
  ["Mute", [0x0a, 0x02, 0x00, 0xe2]],
  ["Play/Pause", [0x0a, 0x02, 0x00, 0xcd]],
  ["Next Track", [0x0a, 0x02, 0x00, 0xb5]],
  ["Previous Track", [0x0a, 0x02, 0x00, 0xb6]],
  ["DPI Up", [0x06, 0x01, 0x01]],
  ["DPI Down", [0x06, 0x01, 0x02]],
  ["DPI Up Wrap", [0x06, 0x01, 0x06]],
  ["Hypershift", [0x0c, 0x01, 0x01]],
  ["Disabled", [0x00, 0x00]],
];

const NAGA_ACTION_BYTES: ReadonlyMap<RazerButtonMapping, readonly number[]> = new Map(NAGA_ACTIONS);

/** The Naga's option list, in display order. Keyboard keys are offered separately. */
export const NAGA_V2_HYPERSPEED_BUTTON_MAPPINGS: readonly RazerButtonMapping[] = NAGA_ACTIONS.map(([label]) => label);

/** Size of a button record's action, from the type byte to the end of the 10-byte record. */
const BUTTON_ACTION_LENGTH = 7;
const BUTTON_RECORD_LENGTH = 3 + BUTTON_ACTION_LENGTH;

/**
 * Whether a class `0x02`/`0x8c` reply is a whole record for `control`. The
 * layer byte is deliberately not checked: the Naga echoes whichever layer was
 * written last, not the one that was asked for.
 */
export function razerButtonRecordIsFor(record: Uint8Array, control: RazerButtonControl): boolean {
  return record.length >= BUTTON_RECORD_LENGTH && record[0] === 0x01 && record[1] === razerButtonControlIndex(control);
}

/** Whether a record read back holds exactly the action a write command sent. */
export function razerButtonActionMatches(command: RazerCommand, record: Uint8Array): boolean {
  const sent = command.args ?? [];
  for (let index = 3; index < BUTTON_RECORD_LENGTH; index += 1) {
    if (record[index] !== (sent[index] ?? 0)) return false;
  }
  return true;
}

/**
 * Decodes one Naga button record (`[profile, control, layer, ...action]`) to a
 * label, or null when it is not one of the actions above or a keyboard key —
 * a macro, say. A null is never rewritten by the driver.
 *
 * Matching is exact, trailing zeros included, so a variant of a known type
 * with different bytes stays unknown instead of being relabelled.
 *
 * Keyboard records are accepted in the two forms seen on this mouse:
 * `02 02 <mods> <usage>`, and `02 01 00 <usage>` — Synapse writes Hypershift
 * keys with a declared length of 1, and they play. Modifier bits above the
 * four left-hand ones (the right-hand Ctrl/Shift/Alt/Meta) are not decoded,
 * because `razerKeyLabel` cannot name them and the key would read as unmodified.
 */
export function razerDecodeNagaButtonAction(args: Uint8Array): string | null {
  if (args.length < BUTTON_RECORD_LENGTH) return null;
  const action = args.subarray(3, BUTTON_RECORD_LENGTH);
  if (action[0] === 0x02) {
    const [, length, mods, usage] = action;
    const shortForm = length === 0x01 && mods === 0x00;
    const longForm = length === 0x02 && (mods! & 0xf0) === 0;
    if (!(shortForm || longForm) || usage === 0 || !action.subarray(4).every((byte) => byte === 0)) return null;
    return razerKeyLabel({ mods: mods!, usage: usage! });
  }
  for (const [label, bytes] of NAGA_ACTIONS) {
    if (action.every((byte, index) => byte === (bytes[index] ?? 0))) return label;
  }
  return null;
}

function assertNagaControl(control: RazerButtonControl, layer: number): void {
  if (!NAGA_V2_HYPERSPEED_BUTTON_CONTROLS.includes(control)) {
    throw new RazerProtocolError(`The Naga V2 HyperSpeed has no ${RAZER_BUTTON_CONTROL_LABEL[control] ?? String(control)}.`);
  }
  if (layer !== RAZER_STANDARD_LAYER && layer !== RAZER_HYPERSHIFT_LAYER) {
    throw new RazerProtocolError(`Layer ${layer} is neither Standard nor Hypershift.`);
  }
}

/**
 * Writes one of `NAGA_V2_HYPERSPEED_BUTTON_MAPPINGS` to a Naga control on
 * either layer. Left Click can only be given its own action back, and only on
 * the Standard layer: its Hypershift slot has never been written, so it is not
 * offered at all.
 */
export function razerSetNagaButtonCommand(
  control: RazerButtonControl,
  mapping: RazerButtonMapping,
  layer: number = RAZER_STANDARD_LAYER,
): RazerCommand {
  assertNagaControl(control, layer);
  if (control === RAZER_LOCKED_BUTTON_CONTROL && (mapping !== "Left Click" || layer !== RAZER_STANDARD_LAYER)) {
    throw new RazerProtocolError("Left Click is fixed and cannot be reassigned or disabled.");
  }
  const action = NAGA_ACTION_BYTES.get(mapping);
  if (!action) throw new RazerProtocolError(`"${mapping}" is not a button mapping this driver can send.`);
  const args = [0x01, razerButtonControlIndex(control), layer, ...action];
  while (args.length < BUTTON_RECORD_LENGTH) args.push(0x00);
  return { ...RAZER_WRITE.buttonMapping, args };
}

/** A keyboard key on a Naga control: the shared key write, limited to this mouse's controls. */
export function razerSetNagaKeyboardCommand(
  control: RazerButtonControl,
  key: RazerKeyAction,
  layer: number = RAZER_STANDARD_LAYER,
): RazerCommand {
  assertNagaControl(control, layer);
  return razerSetKeyboardMappingCommand(control, key, layer);
}

/**
 * Scroll Up, Scroll Down and the bottom sensitivity button, each restricted
 * to exactly two states: their own factory action, or Disabled. Unlike
 * `RazerButtonControl`, these are not cross-assignable — assigning one of
 * these an action from `RAZER_BUTTON_MAPPINGS`, or assigning a button one of
 * these controls' actions, has never been attempted on hardware and is not
 * exposed here. Deliberately a separate type from `RazerButtonControl` and
 * kept out of `RAZER_BUTTON_MAPPINGS` for that reason, even though three of
 * these four values would otherwise fit the same plain-action shape.
 *
 * Each control's enabled state is a fixed, opaque payload captured verbatim
 * from the mouse rather than something constructed from a shared formula,
 * because the bottom sensitivity button's default ("Cycle Up Sensitivity
 * Stages") is not a plain-button action at all — `actionType=0x06`, a type
 * this driver otherwise never decodes.
 *
 * Scroll Click (index `0x03`) is deliberately not included: its index is
 * known and Synapse's own disable was physically confirmed, but the one
 * physical test run against this driver's own write to that index checked
 * the wrong result (scroll-down instead of the click), so it has not
 * separately cleared this driver's own bar yet.
 */
export type RazerToggleControl = "scrollUp" | "scrollDown" | "sensitivityButton";

export const RAZER_TOGGLE_CONTROLS: readonly RazerToggleControl[] = ["scrollUp", "scrollDown", "sensitivityButton"];

export interface RazerToggleControlInfo {
  index: number;
  /** Display heading for the control itself, independent of its current state. */
  label: string;
  /** The label for this control's one non-Disabled state. */
  enabledLabel: string;
  /** `[actionType, actionLen, actionValue]` for the enabled state, captured verbatim from the mouse. */
  enabledArgs: readonly [number, number, number];
}

export const RAZER_TOGGLE_CONTROL_INFO: Record<RazerToggleControl, RazerToggleControlInfo> = {
  scrollUp: { index: 0x09, label: "Scroll Up", enabledLabel: "Scroll Up", enabledArgs: [0x01, 0x01, 0x09] },
  scrollDown: { index: 0x0a, label: "Scroll Down", enabledLabel: "Scroll Down", enabledArgs: [0x01, 0x01, 0x0a] },
  sensitivityButton: {
    index: 0x60,
    label: "Sensitivity Button",
    enabledLabel: "Cycle Up Sensitivity Stages",
    enabledArgs: [0x06, 0x01, 0x06],
  },
};

/** Only the Standard layer is trusted for reads — see `RAZER_READ.buttonMapping`. */
export function razerReadToggleControlCommand(control: RazerToggleControl): RazerCommand {
  return { ...RAZER_READ.buttonMapping, args: [0x01, RAZER_TOGGLE_CONTROL_INFO[control].index, 0x00] };
}

/**
 * Decodes a toggle control's reply to its own enabled label or "Disabled".
 * Returns null for anything else — Hypershift data, a Synapse reassignment
 * this driver has never captured, or noise — so a caller can preserve it
 * rather than misrepresent it as one of the two known states.
 */
export function razerDecodeToggleControl(control: RazerToggleControl, args: Uint8Array): string | null {
  const type = args[3];
  const len = args[4];
  const value = args[5];
  if (type === 0x00 && len === 0x00 && value === 0x00) return "Disabled";
  const info = RAZER_TOGGLE_CONTROL_INFO[control];
  const [enabledType, enabledLen, enabledValue] = info.enabledArgs;
  if (type === enabledType && len === enabledLen && value === enabledValue) return info.enabledLabel;
  return null;
}

export function razerSetToggleControlCommand(control: RazerToggleControl, label: string): RazerCommand {
  const info = RAZER_TOGGLE_CONTROL_INFO[control];
  let type: number;
  let len: number;
  let value: number;
  if (label === "Disabled") {
    [type, len, value] = [0x00, 0x00, 0x00];
  } else if (label === info.enabledLabel) {
    [type, len, value] = info.enabledArgs;
  } else {
    throw new RazerProtocolError(`${info.label} only supports "${info.enabledLabel}" or "Disabled".`);
  }
  return {
    ...RAZER_WRITE.buttonMapping,
    args: [0x01, info.index, 0x00, type, len, value, 0x00, 0x00, 0x00, 0x00],
  };
}

// ---------------------------------------------------------------------------
// Sensor Rotation (Angle Tuning) — class 0x0b (`0x94` GET / `0x14` SET)
// ---------------------------------------------------------------------------

/** Hardware-verified rotation bounds on Razer Focus Pro Gen-2 (Basilisk V4 Pro). */
export const RAZER_ANGLE_TUNING_MIN = -44;
export const RAZER_ANGLE_TUNING_MAX = 44;

export function razerReadAngleTuningCommand(storage: number = RAZER_STORAGE): RazerCommand {
  return {
    commandClass: 0x0b,
    commandId: 0x94,
    dataSize: 0x03,
    args: [storage, 0x00, 0x00],
  };
}

/**
 * Sets onboard sensor rotation in whole degrees (`-44°..+44°`). Writing `0`
 * disables rotation (`args[1] = 0x00`); any non-zero angle enables it and
 * stores the signed 8-bit degree offset in `args[2]`.
 */
export function razerSetAngleTuningCommand(degrees: number, storage: number = RAZER_STORAGE): RazerCommand {
  if (!Number.isInteger(degrees) || degrees < RAZER_ANGLE_TUNING_MIN || degrees > RAZER_ANGLE_TUNING_MAX) {
    throw new RazerProtocolError(
      `Sensor rotation must be a whole angle from ${RAZER_ANGLE_TUNING_MIN}° to +${RAZER_ANGLE_TUNING_MAX}°.`,
    );
  }
  const enabled = degrees === 0 ? 0x00 : 0x01;
  const signedByte = degrees & 0xff;
  return {
    commandClass: 0x0b,
    commandId: 0x14,
    dataSize: 0x03,
    args: [storage, enabled, signedByte],
  };
}

export function decodeAngleTuning(args: Uint8Array | readonly number[]): number {
  if ((args[1] ?? 0) === 0) return 0;
  const raw = (args[2] ?? 0) & 0xff;
  return raw > 127 ? raw - 256 : raw;
}

// ---------------------------------------------------------------------------
// Dynamic Sensitivity (Onboard Acceleration) — class 0x0b
//   `0x90`/`0x10` state (off/on)
//   `0x91`/`0x11` mode (0=classic, 1=natural, 2=jump, 3=custom)
//   `0x93`/`0x13` 250-point custom curve (8 little-endian f32 values per packet)
// ---------------------------------------------------------------------------

export type RazerDynamicSensitivityMode = "classic" | "natural" | "jump" | "custom";

export interface RazerDynamicSensitivityPoint {
  speed: number;
  gain: number;
}

export const RAZER_DYNAMIC_SENSITIVITY_POINTS = 250;
export const RAZER_DYNAMIC_SENSITIVITY_CHUNK = 8;
export const RAZER_DYNAMIC_SENSITIVITY_MIN_GAIN = 0.1;
export const RAZER_DYNAMIC_SENSITIVITY_MAX_GAIN = 1.5;
export const RAZER_DYNAMIC_SENSITIVITY_MAX_SPEED = 105;
export const RAZER_DYNAMIC_SENSITIVITY_MAX_CONTROL_POINTS = 8;

const RAZER_DYNAMIC_SENSITIVITY_MODE_TO_BYTE: Record<RazerDynamicSensitivityMode, number> = {
  classic: 0,
  natural: 1,
  jump: 2,
  custom: 3,
};

const RAZER_DYNAMIC_SENSITIVITY_BYTE_TO_MODE: readonly RazerDynamicSensitivityMode[] = [
  "classic",
  "natural",
  "jump",
  "custom",
];

/** Synapse 4 preset curve control points (and default custom template). */
export const RAZER_DYNAMIC_SENSITIVITY_TEMPLATES: Record<
  RazerDynamicSensitivityMode,
  readonly RazerDynamicSensitivityPoint[]
> = {
  classic: [
    { speed: 0, gain: 1.0 },
    { speed: 20, gain: 1.1 },
    { speed: 40, gain: 1.2 },
    { speed: 70, gain: 1.35 },
    { speed: 100, gain: 1.5 },
  ],
  natural: [
    { speed: 0, gain: 1.0 },
    { speed: 11, gain: 1.45 },
    { speed: 20, gain: 1.5 },
    { speed: 35, gain: 1.5 },
    { speed: 100, gain: 1.5 },
  ],
  jump: [
    { speed: 0, gain: 1.0 },
    { speed: 9, gain: 1.0 },
    { speed: 21, gain: 1.5 },
    { speed: 24, gain: 1.5 },
    { speed: 100, gain: 1.5 },
  ],
  custom: [
    { speed: 0, gain: 1.0 },
    { speed: 20, gain: 1.1 },
    { speed: 40, gain: 1.2 },
    { speed: 70, gain: 1.35 },
    { speed: 100, gain: 1.5 },
  ],
};

export function razerReadDynamicSensitivityStateCommand(storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x0b, commandId: 0x90, dataSize: 0x02, args: [storage] };
}

export function razerSetDynamicSensitivityStateCommand(
  enabled: boolean,
  storage: number = RAZER_STORAGE,
): RazerCommand {
  return { commandClass: 0x0b, commandId: 0x10, dataSize: 0x02, args: [storage, enabled ? 0x01 : 0x00] };
}

export function decodeDynamicSensitivityState(args: Uint8Array | readonly number[]): boolean {
  return (args[1] ?? 0) === 0x01;
}

export function razerReadDynamicSensitivityModeCommand(storage: number = RAZER_STORAGE): RazerCommand {
  return { commandClass: 0x0b, commandId: 0x91, dataSize: 0x02, args: [storage] };
}

export function razerSetDynamicSensitivityModeCommand(
  mode: RazerDynamicSensitivityMode,
  storage: number = RAZER_STORAGE,
): RazerCommand {
  return {
    commandClass: 0x0b,
    commandId: 0x11,
    dataSize: 0x02,
    args: [storage, RAZER_DYNAMIC_SENSITIVITY_MODE_TO_BYTE[mode]],
  };
}

export function decodeDynamicSensitivityMode(args: Uint8Array | readonly number[]): RazerDynamicSensitivityMode | null {
  return RAZER_DYNAMIC_SENSITIVITY_BYTE_TO_MODE[args[1] ?? -1] ?? null;
}

export function razerReadDynamicSensitivityCurveChunkCommand(
  offset: number,
  count: number,
  storage: number = RAZER_STORAGE,
  mode: RazerDynamicSensitivityMode = "custom",
): RazerCommand {
  const clampedCount = Math.max(1, Math.min(RAZER_DYNAMIC_SENSITIVITY_CHUNK, Math.floor(count)));
  return {
    commandClass: 0x0b,
    commandId: 0x93,
    dataSize: 0x25,
    args: [storage, RAZER_DYNAMIC_SENSITIVITY_MODE_TO_BYTE[mode], RAZER_DYNAMIC_SENSITIVITY_POINTS, offset, clampedCount],
  };
}

export function razerSetDynamicSensitivityCurveChunkCommand(
  offset: number,
  values: readonly number[],
  storage: number = RAZER_STORAGE,
  mode: RazerDynamicSensitivityMode = "custom",
): RazerCommand {
  const count = Math.min(values.length, RAZER_DYNAMIC_SENSITIVITY_CHUNK);
  if (count === 0) {
    throw new RazerProtocolError("Dynamic sensitivity curve chunk must contain at least one value.");
  }
  const args: number[] = [
    storage,
    RAZER_DYNAMIC_SENSITIVITY_MODE_TO_BYTE[mode],
    RAZER_DYNAMIC_SENSITIVITY_POINTS,
    offset,
    count,
  ];
  const floatBytes = new Uint8Array(4);
  const view = new DataView(floatBytes.buffer);
  for (let i = 0; i < count; i += 1) {
    view.setFloat32(0, values[i]!, true);
    args.push(floatBytes[0]!, floatBytes[1]!, floatBytes[2]!, floatBytes[3]!);
  }
  return {
    commandClass: 0x0b,
    commandId: 0x13,
    dataSize: 0x25,
    args,
  };
}

export function decodeDynamicSensitivityCurveChunk(args: Uint8Array | readonly number[]): number[] {
  const count = Math.min(args[4] ?? 0, RAZER_DYNAMIC_SENSITIVITY_CHUNK);
  const bytes = new Uint8Array(count * 4);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = args[5 + i] ?? 0;
  }
  const view = new DataView(bytes.buffer);
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(view.getFloat32(i * 4, true));
  }
  return out;
}

export function validateRazerDynamicSensitivityPoints(points: readonly RazerDynamicSensitivityPoint[]): void {
  if (points.length < 2) {
    throw new RazerProtocolError("Dynamic sensitivity curve needs at least 2 control points.");
  }
  if (points.length > RAZER_DYNAMIC_SENSITIVITY_MAX_CONTROL_POINTS) {
    throw new RazerProtocolError(
      `Dynamic sensitivity curve supports at most ${RAZER_DYNAMIC_SENSITIVITY_MAX_CONTROL_POINTS} control points.`,
    );
  }
  if (points[0]!.speed !== 0) {
    throw new RazerProtocolError("The first control point must start at speed 0.");
  }
  for (let i = 1; i < points.length; i += 1) {
    if (points[i]!.speed <= points[i - 1]!.speed) {
      throw new RazerProtocolError("Control point speeds must strictly increase.");
    }
  }
  for (const point of points) {
    if (!Number.isInteger(point.speed) || point.speed < 0 || point.speed > RAZER_DYNAMIC_SENSITIVITY_MAX_SPEED) {
      throw new RazerProtocolError(
        `Control point speed must be a whole number from 0 to ${RAZER_DYNAMIC_SENSITIVITY_MAX_SPEED}.`,
      );
    }
    if (
      !Number.isFinite(point.gain)
      || point.gain < RAZER_DYNAMIC_SENSITIVITY_MIN_GAIN
      || point.gain > RAZER_DYNAMIC_SENSITIVITY_MAX_GAIN
    ) {
      throw new RazerProtocolError(
        `Multiplier must be between ${RAZER_DYNAMIC_SENSITIVITY_MIN_GAIN} and ${RAZER_DYNAMIC_SENSITIVITY_MAX_GAIN}.`,
      );
    }
  }
}

function fritschCarlsonEndSlope(h0: number, h1: number, d0: number, d1: number): number {
  const s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
  if (Math.sign(s) !== Math.sign(d0)) return 0;
  if (Math.sign(d0) !== Math.sign(d1) && Math.abs(s) > 3 * Math.abs(d0)) return 3 * d0;
  return s;
}

/**
 * Samples a monotone cubic spline (Fritsch-Carlson slopes with Synapse's
 * one-sided endpoint rule) through the given control points to produce the
 * 250 `f32` speed multipliers (speeds `1..=250`) expected by Razer firmware.
 */
export function razerSampleDynamicSensitivityCurve(points: readonly RazerDynamicSensitivityPoint[]): number[] {
  validateRazerDynamicSensitivityPoints(points);
  const xs = points.map((p) => p.speed);
  const ys = points.map((p) => p.gain);
  const n = xs.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    d.push((ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]!));
  }
  const t = new Array<number>(n).fill(0);
  if (n === 2) {
    t[0] = d[0]!;
    t[1] = d[0]!;
  } else {
    let hPrev = xs[1]! - xs[0]!;
    let prevZero = Math.abs(d[0]!) < Number.EPSILON;
    for (let i = 1; i < n - 1; i += 1) {
      const hNext = xs[i + 1]! - xs[i]!;
      const zero = Math.abs(d[i]!) < Number.EPSILON;
      if (zero || prevZero || Math.sign(d[i]!) !== Math.sign(d[i - 1]!)) {
        t[i] = 0;
      } else {
        const w1 = 2 * hNext + hPrev;
        const w2 = hNext + 2 * hPrev;
        t[i] = (w1 + w2) / (w1 / d[i - 1]! + w2 / d[i]!);
      }
      hPrev = hNext;
      prevZero = zero;
    }
    t[0] = fritschCarlsonEndSlope(xs[1]! - xs[0]!, xs[2]! - xs[1]!, d[0]!, d[1]!);
    t[n - 1] = fritschCarlsonEndSlope(xs[n - 1]! - xs[n - 2]!, xs[n - 2]! - xs[n - 3]!, d[n - 2]!, d[n - 3]!);
  }
  const c0: number[] = [];
  const c1: number[] = [];
  const c2: number[] = [];
  const c3: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const h = xs[i + 1]! - xs[i]!;
    c0.push(ys[i]!);
    c1.push(t[i]!);
    c2.push((3 * (ys[i + 1]! - ys[i]!) / h - 2 * t[i]! - t[i + 1]!) / h);
    c3.push((2 * (ys[i]! - ys[i + 1]!) / h + t[i]! + t[i + 1]!) / (h * h));
  }
  const interpolate = (x: number): number => {
    let seg = 0;
    while (seg + 1 < c0.length && x >= xs[seg + 1]!) seg += 1;
    const dx = x - xs[seg]!;
    return c0[seg]! + dx * (c1[seg]! + dx * (c2[seg]! + dx * c3[seg]!));
  };

  const lastX = xs[n - 1]!;
  const out = new Array<number>(RAZER_DYNAMIC_SENSITIVITY_POINTS);
  for (let i = 0; i < RAZER_DYNAMIC_SENSITIVITY_POINTS; i += 1) {
    const speed = i + 1;
    const raw = speed >= lastX ? ys[n - 1]! : interpolate(speed);
    const clamped = Math.min(RAZER_DYNAMIC_SENSITIVITY_MAX_GAIN, Math.max(RAZER_DYNAMIC_SENSITIVITY_MIN_GAIN, raw));
    out[i] = Math.fround(clamped);
  }
  return out;
}

/**
 * Extracts 5 representative control points from a stored 250-point firmware
 * curve (speeds 1..250). When every sampled point is zero (an uninitialized
 * factory table), returns the Classic preset template. Throws if a non-zero
 * curve contains missing or invalid anchor samples rather than fabricating values.
 */
export function razerApproximateControlPointsFromCurve(samples: readonly number[]): RazerDynamicSensitivityPoint[] {
  const anchorSpeeds = [0, 20, 40, 70, 100];
  const anchorValues = anchorSpeeds.map((speed) => {
    const index = speed === 0 ? 0 : speed - 1;
    return samples[index];
  });
  const allZero = anchorValues.every((value) => value === 0);
  if (allZero) {
    return RAZER_DYNAMIC_SENSITIVITY_TEMPLATES.custom.map((point) => ({ ...point }));
  }
  return anchorSpeeds.map((speed, idx) => {
    const raw = anchorValues[idx];
    if (raw === undefined || !Number.isFinite(raw) || raw < RAZER_DYNAMIC_SENSITIVITY_MIN_GAIN) {
      throw new RazerProtocolError(`The mouse reported an invalid custom curve sample at speed ${speed}.`);
    }
    const clamped = Math.min(RAZER_DYNAMIC_SENSITIVITY_MAX_GAIN, raw);
    return { speed, gain: Math.round(clamped * 100) / 100 };
  });
}
