/**
 * Kmart "Wireless Gaming Mouse" (Kmart item 43499755) feature-report protocol.
 *
 * Evidence: static analysis of the vendor's Windows configurator
 * (`43499755_Wireless_Gaming_Mouse.exe` from intraindustry.com, `GamingMS.exe`),
 * confirmed on hardware through the 2.4 GHz receiver (PID 0x5b2f): the status
 * query, polling-rate write with read-back, and DPI-stage write.
 *
 * Every request is one 32-byte feature report with ID 0x0c on the vendor
 * collection (usage page 0xff00, usage 0x01). The configurator sends a request,
 * waits 10 ms and reads report 0x0c back. Byte offsets below exclude the
 * report ID, matching WebHID's `sendFeatureReport` payloads.
 */
export const KMART_VENDOR_ID = 0x248a;
export const KMART_WIRED_PRODUCT_ID = 0x5b2e;
export const KMART_RECEIVER_PRODUCT_ID = 0x5b2f;
export const KMART_PRODUCT_IDS = [KMART_WIRED_PRODUCT_ID, KMART_RECEIVER_PRODUCT_ID] as const;
export const KMART_USAGE_PAGE = 0xff00;
export const KMART_USAGE = 0x01;
export const KMART_REPORT_ID = 0x0c;
export const KMART_REPORT_SIZE = 32;
const KMART_MAX_DATA = KMART_REPORT_SIZE - 6;

export const KMART_COMMAND = {
  /** Read-only status: sensor, active DPI stage, polling interval, battery, link. */
  status: 0x20,
  /** Six DPI stages, the enabled-stage mask and the active stage (18 bytes). */
  dpiStages: 0x05,
  /** One button assignment: key index 0–5, then three action bytes (4 bytes). Not driven yet. */
  buttons: 0x04,
  /** Eight RGB colours, probably the DPI-stage indicator (24 bytes). Not driven yet. */
  dpiColors: 0x06,
  /** USB report interval in milliseconds (1 byte). */
  pollingInterval: 0x07,
  /** Lighting effect block (25 bytes). Not driven yet. */
  lighting: 0x08,
  /** Lift-off distance in millimetres: 1 (Low) or 2 (High) (1 byte, Delux M800 Pro M802). */
  liftOff: 0x09,
  /** Button debounce time in milliseconds: even 0–30 ms (1 byte, Delux M800 Pro M802). */
  debounce: 0x0a,
  /** Auto-sleep timer and light-off-while-moving flag: [minutes (3–10), flag (0|1)] (2 bytes, Delux M800 Pro M802). */
  power: 0x0b,
  /** Motion wakeup enable flag: 0 or 1 (1 byte, Delux M800 Pro M802). */
  motionWakeup: 0x0c,
  /** Multi-chunk macro definition (slot 1–15, up to 125 events, Delux M800 Pro M802). */
  macro: 0x0e,
} as const;

/** 4-character model identifier returned in status bytes 7–10 by the Delux M800 Pro. */
export const KMART_MODEL_DELUX_M800_PRO = "M802";
/** 5-character model signature returned in status bytes 7–11 by the INPHIC IN9. */
export const KMART_MODEL_INPHIC_IN9 = "M9094";
/** 4-character model identifier returned in status bytes 7–10 by the original Ninjutso Sora (V1). */
export const KMART_MODEL_NINJUTSO_SORA = "M108";

/** Sensor codes the configurator recognises in status byte 14. */
export const KMART_SENSOR_PMW3325 = 0x25;
export const KMART_SENSOR_PAW3370 = 0x70;
export const KMART_SENSOR_PAW3395 = 0x95;

/**
 * PMW3325 DPI ladder from the configurator, in DPI. The wire code for a stage
 * is its index in this list plus one.
 */
export const KMART_PMW3325_DPI_VALUES: readonly number[] = [
  ...Array.from({ length: 49 }, (_, index) => (4 + index * 2) * 50),
  110 * 50, 120 * 50, 128 * 50, 140 * 50, 150 * 50, 160 * 50, 170 * 50, 180 * 50, 190 * 50, 200 * 50,
];

/**
 * PAW3370 / M802 DPI ladder (50–10,000 DPI in steps of 50, then 10,100–19,000
 * DPI in steps of 100). The wire code is the 0-based index in this list
 * (matching `DPI / 50 - 1` up to 10,000 DPI).
 */
export const KMART_PAW3370_DPI_VALUES: readonly number[] = [
  ...Array.from({ length: 200 }, (_, index) => (index + 1) * 50),
  ...Array.from({ length: 90 }, (_, index) => 10_100 + index * 100),
];

/** PAW3395 DPI ladder (50–26,000 DPI in steps of 50). The wire code is `DPI / 50 - 1`. */
export const KMART_PAW3395_DPI_VALUES: readonly number[] = Array.from({ length: 520 }, (_, index) => (index + 1) * 50);

export const KMART_DPI_STAGE_COUNT = 6;
/** The original Ninjutso Sora (M108) stores four DPI stages; these are its vendor defaults. */
export const KMART_SORA_DEFAULT_STAGES: readonly number[] = [400, 800, 1600, 3200];
/** Vendor default stage colours; the mouse stores eight, and the last two are white. */
export const KMART_SORA_DEFAULT_DPI_COLORS: readonly string[] = [
  "#ff0000", "#ff00ff", "#0000ff", "#00ff00", "#ffff00", "#00ffff",
];
export const KMART_SORA_DEBOUNCE_OPTIONS: readonly number[] = Array.from({ length: 9 }, (_, index) => index * 2);
export const KMART_M802_DEBOUNCE_OPTIONS: readonly number[] = Array.from({ length: 16 }, (_, index) => index * 2);
export const KMART_M802_SLEEP_MINUTES_MIN = 3;
export const KMART_M802_SLEEP_MINUTES_MAX = 10;
export const KMART_M802_SLEEP_OPTIONS: readonly number[] = Array.from(
  { length: KMART_M802_SLEEP_MINUTES_MAX - KMART_M802_SLEEP_MINUTES_MIN + 1 },
  (_, index) => (KMART_M802_SLEEP_MINUTES_MIN + index) * 60,
);
export const KMART_M802_LIFT_OFF_LEVELS = ["Low", "High"] as const;
export type KmartLiftOffLevel = (typeof KMART_M802_LIFT_OFF_LEVELS)[number];

export const KMART_M802_LIGHTING_MODES = [
  "Off",
  "Static",
  "Breathing single",
  "Cycling",
  "Neon",
  "Wave",
] as const;
export type KmartLightingMode = (typeof KMART_M802_LIGHTING_MODES)[number];
export const KMART_M802_LIGHTING_BRIGHTNESS_LEVELS = [25, 50, 75, 100] as const;
export const KMART_M802_LIGHTING_SPEEDS = [1, 2, 3] as const;
export const KMART_M802_DEFAULT_DPI_COLORS: readonly string[] = [
  "#ff0000",
  "#0000ff",
  "#00ff00",
  "#ffff00",
  "#ff00ff",
  "#00ffff",
];

/** Default DPI stages observed in the INPHIC IN9 (M9094) configurator. */
export const KMART_IN9_DEFAULT_STAGES: readonly number[] = [800, 1600, 2400, 3200, 6400, 10000];
/** Default DPI stage indicator colours observed on the INPHIC IN9 (M9094). */
export const KMART_IN9_DEFAULT_DPI_COLORS: readonly string[] = [
  "#ff0000",
  "#0000ff",
  "#00ff00",
  "#ffff00",
  "#00ffff",
  "#ff00ff",
];
/** Default 7-colour breathing palette captured on the INPHIC IN9 (M9094). */
export const KMART_IN9_BREATHING_PALETTE: readonly string[] = [
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#00ffff",
  "#ffff00",
  "#ff00ff",
  "#ffffff",
];
/** Hardware-captured main lighting modes on the INPHIC IN9 (M9094). */
export const KMART_IN9_LIGHTING_MODES = ["Off", "Static", "Breathing Loop", "Neon"] as const;
export type KmartIn9LightingMode = (typeof KMART_IN9_LIGHTING_MODES)[number];
/** Verified sleep timeout in minutes observed in command 0x0b on the INPHIC IN9 (M9094). */
export const KMART_IN9_DEFAULT_SLEEP_MINUTES = 6;
/** Profile-documented and hardware-verified button actions for the INPHIC IN9 (M9094). */
export const KMART_IN9_BUTTON_ACTIONS: ReadonlyArray<{ label: string; code: readonly [number, number, number] }> = [
  { label: "Left click", code: [0x10, 0x01, 0x00] },
  { label: "Right click", code: [0x10, 0x02, 0x00] },
  { label: "Middle click", code: [0x10, 0x04, 0x00] },
  { label: "Back", code: [0x10, 0x08, 0x00] },
  { label: "Forward", code: [0x10, 0x10, 0x00] },
  { label: "DPI cycle", code: [0x40, 0x01, 0x00] },
];

export const KMART_M802_BUTTON_NAMES = [
  "Left",
  "Right",
  "Middle",
  "Back",
  "Forward",
  "DPI",
] as const;
export type KmartM802ButtonName = (typeof KMART_M802_BUTTON_NAMES)[number];

export const KMART_M802_DEFAULT_BUTTONS: Readonly<Record<KmartM802ButtonName, string>> = {
  Left: "Left click",
  Right: "Right click",
  Middle: "Middle click",
  Back: "Back",
  Forward: "Forward",
  DPI: "DPI cycle",
};

/** `[type, b1, b2]` wire action codes for command 0x04 on Delux M800 Pro (M802). */
export const KMART_M802_BUTTON_ACTIONS: ReadonlyArray<{ label: string; code: readonly [number, number, number] }> = [
  { label: "Left click", code: [0x10, 0x01, 0x00] },
  { label: "Right click", code: [0x10, 0x02, 0x00] },
  { label: "Middle click", code: [0x10, 0x04, 0x00] },
  { label: "Back", code: [0x10, 0x08, 0x00] },
  { label: "Forward", code: [0x10, 0x10, 0x00] },
  { label: "Triple click", code: [0x30, 0x32, 0x03] },
  { label: "DPI cycle", code: [0x40, 0x01, 0x00] },
  { label: "DPI +", code: [0x40, 0x02, 0x00] },
  { label: "DPI -", code: [0x40, 0x03, 0x00] },
  { label: "Lighting switch", code: [0x60, 0x04, 0x00] },
  { label: "Play / Pause", code: [0x80, 0xcd, 0x00] },
  { label: "Stop", code: [0x80, 0xb7, 0x00] },
  { label: "Next track", code: [0x80, 0xb5, 0x00] },
  { label: "Previous track", code: [0x80, 0xb6, 0x00] },
  { label: "Mute", code: [0x80, 0xe2, 0x00] },
  { label: "Volume +", code: [0x80, 0xe9, 0x00] },
  { label: "Volume -", code: [0x80, 0xea, 0x00] },
  { label: "Media player", code: [0x80, 0x83, 0x01] },
  { label: "Mail", code: [0x80, 0x8a, 0x01] },
  { label: "Calculator", code: [0x80, 0x92, 0x01] },
  { label: "My Computer", code: [0x80, 0x94, 0x01] },
  { label: "Copy (Ctrl+C)", code: [0x70, 0x01, 0x06] },
  { label: "Paste (Ctrl+V)", code: [0x70, 0x01, 0x19] },
  { label: "Cut (Ctrl+X)", code: [0x70, 0x01, 0x1b] },
  { label: "Undo (Ctrl+Z)", code: [0x70, 0x01, 0x1d] },
  { label: "Select all (Ctrl+A)", code: [0x70, 0x01, 0x04] },
  { label: "Save (Ctrl+S)", code: [0x70, 0x01, 0x16] },
  { label: "Close window (Alt+F4)", code: [0x70, 0x04, 0x3d] },
  { label: "Desktop (Win+D)", code: [0x70, 0x08, 0x07] },
  { label: "Explorer (Win+E)", code: [0x70, 0x08, 0x08] },
  { label: "Disabled", code: [0x00, 0x00, 0x00] },
];

export const KMART_M802_MACRO_MAX_SLOTS = 15;
export const KMART_M802_MACRO_MAX_EVENTS = 125;

/**
 * Button actions of the original Ninjutso Sora: the M802 codes without the
 * lighting switch (its LED only signals charging, power-on and DPI stages),
 * plus one action per macro slot. The macro codes here play it once; the
 * driver replaces them with the slot's playback setting.
 */
export const KMART_SORA_BUTTON_ACTIONS: typeof KMART_M802_BUTTON_ACTIONS = [
  ...KMART_M802_BUTTON_ACTIONS.filter((entry) => entry.label !== "Lighting switch"),
  ...Array.from({ length: KMART_M802_MACRO_MAX_SLOTS }, (_, index) => ({
    label: `Macro ${index + 1}`,
    code: [0x90, 0x20 | (index + 1), 1] as const,
  })),
];

export interface KmartM802MacroEvent {
  /** Event kind: 1 mouse button mask, 2 modifier mask, 3 HID keyboard usage. */
  kind: 1 | 2 | 3;
  /** True for release, false for press. */
  release: boolean;
  /** Delay in milliseconds after this event (0–4095 ms). */
  delayMs: number;
  /** Wire key/button/modifier code (0–255). */
  code: number;
}

const M802_LIGHTING_MODE_CODE: Readonly<Record<KmartLightingMode, number>> = {
  Off: 0,
  Cycling: 1,
  "Breathing single": 2,
  Static: 3,
  Neon: 4,
  Wave: 9,
};

const IN9_LIGHTING_MODE_CODE: Readonly<Record<KmartIn9LightingMode, number>> = {
  Off: 0,
  "Breathing Loop": 2,
  Static: 3,
  Neon: 4,
};

const POLLING_INTERVALS: Readonly<Record<number, number>> = { 125: 8, 250: 4, 500: 2, 1000: 1 };
export const KMART_POLLING_RATES = [125, 250, 500, 1000] as const;

export interface KmartStatus {
  /** False while the mouse sleeps or its radio link is idle (byte 2 is 0x02). */
  linked: boolean;
  /** Four-character ASCII model identifier from status bytes 7–10 (e.g. "M361", "M802"). */
  modelTag: string;
  firmwareTag: string;
  sensor: number;
  /** Zero-based active DPI stage. */
  activeStage: number;
  /** 0 when the mouse did not report it (Sora, after a stage change with its own DPI button). */
  enabledStageCount: number;
  pollingRateHz: number | null;
  batteryPercent: number;
  /** 0 on battery, 1 charging, 2 full (the configurator then shows 100%). */
  chargeState: number;
}

/** Builds one request payload (report ID excluded). */
export function kmartRequest(
  command: number,
  sequence: number,
  data: readonly number[] = [],
  write = false,
  chunk = 0x01,
): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(command) || command < 1 || command > 255) throw new RangeError("Invalid Kmart command.");
  if (data.length > KMART_MAX_DATA) throw new RangeError("Kmart payload too long.");
  const bytes = new Uint8Array(KMART_REPORT_SIZE);
  bytes[0] = 0x01;
  bytes[1] = command;
  bytes[3] = sequence & 0xff;
  if (write) {
    bytes[4] = chunk & 0xff;
    bytes[5] = data.length;
    data.forEach((value, index) => {
      if (!Number.isInteger(value) || value < 0 || value > 255) throw new RangeError("Invalid Kmart payload byte.");
      bytes[6 + index] = value;
    });
  }
  return bytes;
}

/** Normalises a feature-report read to the 32-byte payload, dropping a leading report ID if present. */
export function kmartPayload(source: DataView | Uint8Array): Uint8Array {
  const bytes = source instanceof Uint8Array
    ? source
    : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  return bytes[0] === KMART_REPORT_ID && bytes[1] === 0x01 ? bytes.subarray(1) : bytes;
}

export function kmartPollingInterval(rateHz: number): number {
  const interval = POLLING_INTERVALS[rateHz];
  if (!interval) throw new RangeError(`Unsupported Kmart polling rate ${rateHz}.`);
  return interval;
}

export function kmartPollingRate(intervalMs: number): number | null {
  const entry = Object.entries(POLLING_INTERVALS).find(([, interval]) => interval === intervalMs);
  return entry ? Number(entry[0]) : null;
}

export function kmartDecodeStatus(source: DataView | Uint8Array): KmartStatus {
  const bytes = kmartPayload(source);
  if (bytes.length < 21 || bytes[1] !== KMART_COMMAND.status) throw new Error("Invalid Kmart status reply.");
  const tag = String.fromCharCode(bytes[7]!, bytes[8]!, bytes[9]!, bytes[10]!);
  // Only the "M" prefix is checked so other firmware revisions still decode.
  if (tag[0] !== "M") throw new Error("Kmart status reply has an unknown signature.");
  const extraByte = bytes[11]!;
  const extraChar = (extraByte >= 0x30 && extraByte <= 0x39)
    || (extraByte >= 0x41 && extraByte <= 0x5a)
    || (extraByte >= 0x61 && extraByte <= 0x7a)
    ? String.fromCharCode(extraByte)
    : "";
  const stageByte = bytes[15]!;
  // After its DPI button was pressed the Sora reports the 1-based stage alone, in the low nibble.
  const stageOnly = tag === KMART_MODEL_NINJUTSO_SORA && stageByte >> 4 === 0;
  return {
    linked: bytes[2] === 0x00 && bytes[20] === 0x01,
    modelTag: tag,
    firmwareTag: tag + extraChar,
    sensor: bytes[14]!,
    activeStage: Math.max(0, (stageOnly ? stageByte : stageByte >> 4) - 1),
    enabledStageCount: stageOnly ? 0 : stageByte & 0x0f,
    pollingRateHz: kmartPollingRate(bytes[16]!),
    batteryPercent: bytes[18] === 2 ? 100 : Math.min(100, bytes[17]!),
    chargeState: bytes[18]!,
  };
}

/**
 * Read requests the Sora answers over the cable only. Its vendor application
 * never sends them; they were found in the V1.29 firmware image and confirmed on
 * hardware. The receiver returns the request without data.
 */
export const KMART_SORA_READ = { dpiColors: 0x26, pollingInterval: 0x27 } as const;

/** Data bytes of a reply to one of those requests, or null when it was not answered. */
export function kmartSoraReadData(payload: Uint8Array, command: number, sequence: number): Uint8Array | null {
  if (payload[1] !== command || payload[3] !== sequence || payload[4] !== 0x01) return null;
  const length = payload[5]!;
  return length > 0 && 6 + Math.min(length, 26) <= payload.length ? payload.slice(6, 6 + length) : null;
}

/** Input report the Sora sends by itself when its DPI button is pressed. */
export const KMART_SORA_NOTIFICATION_REPORT_ID = 0x05;

export interface KmartSoraNotification {
  pollingRateHz: number;
  /** Zero-based active DPI stage. */
  activeStage: number;
  dpi: number;
}

/**
 * Decodes that report (ID excluded): `06, connection, polling interval, stage,
 * X DPI code, Y DPI code`, codes little-endian. It is the only message in which
 * the mouse tells its own polling rate and DPI.
 */
export function kmartDecodeSoraNotification(source: DataView): KmartSoraNotification | null {
  if (source.byteLength < 8 || source.getUint8(0) !== 0x06) return null;
  const pollingRateHz = kmartPollingRate(source.getUint8(2));
  const activeStage = source.getUint8(3) - 1;
  const dpi = KMART_PAW3395_DPI_VALUES[source.getUint16(4, true)];
  if (pollingRateHz === null || dpi === undefined) return null;
  if (activeStage < 0 || activeStage >= KMART_SORA_DEFAULT_STAGES.length) return null;
  return { pollingRateHz, activeStage, dpi };
}

/** Wire code for a DPI on the PMW3325 ladder. */
export function kmartPmw3325DpiCode(dpi: number): number {
  const index = KMART_PMW3325_DPI_VALUES.indexOf(dpi);
  if (index < 0) throw new RangeError(`DPI ${dpi} is not on the Kmart PMW3325 ladder.`);
  return index + 1;
}

/** Wire code for a DPI on the PAW3370 / M802 ladder (0-based index). */
export function kmartPaw3370DpiCode(dpi: number): number {
  const index = KMART_PAW3370_DPI_VALUES.indexOf(dpi);
  if (index < 0) throw new RangeError(`DPI ${dpi} is not on the PAW3370 / M802 ladder.`);
  return index;
}

/** Wire code for a DPI on the PAW3395 ladder (0-based index). */
export function kmartPaw3395DpiCode(dpi: number): number {
  const index = KMART_PAW3395_DPI_VALUES.indexOf(dpi);
  if (index < 0) throw new RangeError(`DPI ${dpi} is not on the PAW3395 ladder.`);
  return index;
}

/** DPI ladder supported by a sensor code, or null when unverified. */
export function kmartDpiValuesForSensor(sensor: number): readonly number[] | null {
  if (sensor === KMART_SENSOR_PMW3325) return KMART_PMW3325_DPI_VALUES;
  if (sensor === KMART_SENSOR_PAW3370) return KMART_PAW3370_DPI_VALUES;
  if (sensor === KMART_SENSOR_PAW3395) return KMART_PAW3395_DPI_VALUES;
  return null;
}

/**
 * Data bytes for command 0x05: (active+1)<<4 | enabled count, enabled-stage
 * mask, then six little-endian stage codes and four zero bytes.
 */
export function kmartDpiStagesData(
  stagesDpi: readonly number[],
  activeStage: number,
  enabledCount = stagesDpi.length,
  sensor = KMART_SENSOR_PMW3325,
): number[] {
  if (stagesDpi.length < 1 || stagesDpi.length > KMART_DPI_STAGE_COUNT) throw new RangeError("Kmart supports 1–6 DPI stages.");
  if (!Number.isInteger(enabledCount) || enabledCount < 1 || enabledCount > stagesDpi.length) {
    throw new RangeError("Enabled DPI stage count is out of range.");
  }
  if (!Number.isInteger(activeStage) || activeStage < 0 || activeStage >= enabledCount) {
    throw new RangeError("Active DPI stage is out of range.");
  }
  const encodeDpi = sensor === KMART_SENSOR_PAW3370
    ? kmartPaw3370DpiCode
    : sensor === KMART_SENSOR_PMW3325
      ? kmartPmw3325DpiCode
      : sensor === KMART_SENSOR_PAW3395
        ? kmartPaw3395DpiCode
        : null;
  if (!encodeDpi) throw new RangeError(`Unsupported sensor code 0x${sensor.toString(16)}.`);
  const data = new Array<number>(18).fill(0);
  data[0] = ((activeStage + 1) << 4) | enabledCount;
  data[1] = (1 << enabledCount) - 1;
  stagesDpi.forEach((dpi, index) => {
    const code = encodeDpi(dpi);
    data[2 + index * 2] = code & 0xff;
    data[3 + index * 2] = code >> 8;
  });
  return data;
}

/** Data bytes for command 0x09 (LOD): 1 = 1 mm (Low), 2 = 2 mm (High). */
export function kmartLiftOffData(level: KmartLiftOffLevel): number[] {
  if (level === "Low") return [1];
  if (level === "High") return [2];
  throw new RangeError(`Unsupported M802 lift-off distance ${String(level)}.`);
}

/** Data bytes for command 0x0a (debounce): even integer 0–30 ms. */
export function kmartDebounceData(ms: number): number[] {
  if (!Number.isInteger(ms) || ms < 0 || ms > 30 || ms % 2 !== 0) {
    throw new RangeError(`Unsupported M802 debounce time ${ms} ms (expected even 0–30 ms).`);
  }
  return [ms];
}

/** Data bytes for command 0x0b (power/sleep): [minutes (3–10), lightOffWhileMoving (0|1)]. */
export function kmartSleepData(seconds: number, lightOffWhileMoving = false): number[] {
  const minutes = seconds / 60;
  if (
    !Number.isInteger(minutes)
    || minutes < KMART_M802_SLEEP_MINUTES_MIN
    || minutes > KMART_M802_SLEEP_MINUTES_MAX
  ) {
    throw new RangeError(
      `Unsupported M802 sleep timeout ${seconds} s (expected ${KMART_M802_SLEEP_MINUTES_MIN}–${KMART_M802_SLEEP_MINUTES_MAX} whole minutes).`,
    );
  }
  return [minutes, lightOffWhileMoving ? 1 : 0];
}

/** Parses a `#rrggbb` colour string into `[r, g, b]` bytes. */
export function kmartParseHexColor(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) throw new RangeError(`Invalid RGB hex colour "${hex}".`);
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Data bytes for command 0x06 (DPI stage indicator colours): 8 × [R, G, B] (24 bytes). */
export function kmartDpiColorsData(colorsHex: readonly string[]): number[] {
  if (colorsHex.length < 1 || colorsHex.length > 8) {
    throw new RangeError("M802 DPI colours accept 1–8 entries.");
  }
  const data = new Array<number>(24).fill(0xff);
  colorsHex.forEach((hex, index) => {
    const [r, g, b] = kmartParseHexColor(hex);
    data[index * 3] = r;
    data[index * 3 + 1] = g;
    data[index * 3 + 2] = b;
  });
  return data;
}

/**
 * Data bytes for command 0x08 (RGB lighting on Delux M800 Pro M802):
 * `[modeCode, (brightnessLevel << 4) | speedLevel, ...modePayload]`.
 */
export function kmartLightingData(options: {
  mode: KmartLightingMode;
  color?: string | null;
  brightness?: number | null;
  speed?: number | null;
}): number[] {
  const code = M802_LIGHTING_MODE_CODE[options.mode];
  if (code === undefined) {
    throw new RangeError(`Unsupported M802 lighting mode "${String(options.mode)}".`);
  }
  const brightnessPct = options.brightness ?? 100;
  const brightnessIndex = (KMART_M802_LIGHTING_BRIGHTNESS_LEVELS as readonly number[]).indexOf(brightnessPct);
  if (brightnessIndex < 0) {
    throw new RangeError(`Unsupported M802 lighting brightness ${brightnessPct}%.`);
  }
  const speed = options.speed ?? 2;
  if (!(KMART_M802_LIGHTING_SPEEDS as readonly number[]).includes(speed)) {
    throw new RangeError(`Unsupported M802 lighting speed ${speed}.`);
  }
  const levelByte = ((brightnessIndex + 1) << 4) | speed;
  if (options.mode === "Cycling") return [code, levelByte, 0];
  if (options.mode === "Static") {
    const [r, g, b] = kmartParseHexColor(options.color ?? "#ff0000");
    return [code, levelByte, r, g, b];
  }
  if (options.mode === "Breathing single") {
    const [r, g, b] = kmartParseHexColor(options.color ?? "#ff0000");
    return [code, levelByte, 1, r, g, b];
  }
  return [code, levelByte];
}

/** Data bytes for command 0x0c (motion wake): `[0]` off or `[1]` on. */
export function kmartMotionWakeData(enabled: boolean): number[] {
  return [enabled ? 1 : 0];
}

/**
 * Data bytes for command 0x08 (RGB lighting on INPHIC IN9 M9094):
 * - Off: `[0x00, levelByte]`
 * - Static: `[0x03, levelByte, r, g, b]`
 * - Breathing: `[0x02, levelByte, paletteCount, ...paletteRgb]`
 * - Neon: `[0x04, levelByte]`
 */
export function kmartIn9LightingData(options: {
  mode: KmartIn9LightingMode;
  color?: string | null;
  palette?: readonly string[] | null;
  brightness?: number | null;
  speed?: number | null;
}): number[] {
  const code = IN9_LIGHTING_MODE_CODE[options.mode];
  if (code === undefined) {
    throw new RangeError(`Unsupported INPHIC IN9 lighting mode "${String(options.mode)}".`);
  }
  const defaultBrightness = options.mode === "Static" ? 100 : 50;
  const brightnessPct = options.brightness ?? defaultBrightness;
  const brightnessIndex = (KMART_M802_LIGHTING_BRIGHTNESS_LEVELS as readonly number[]).indexOf(brightnessPct);
  if (brightnessIndex < 0) {
    throw new RangeError(`Unsupported INPHIC IN9 lighting brightness ${brightnessPct}%.`);
  }
  const speed = options.speed ?? 2;
  if (!(KMART_M802_LIGHTING_SPEEDS as readonly number[]).includes(speed)) {
    throw new RangeError(`Unsupported INPHIC IN9 lighting speed ${speed}.`);
  }
  const levelByte = ((brightnessIndex + 1) << 4) | speed;
  if (options.mode === "Static") {
    const [r, g, b] = kmartParseHexColor(options.color ?? "#ff00ff");
    return [code, levelByte, r, g, b];
  }
  if (options.mode === "Breathing Loop") {
    const palette = options.palette && options.palette.length > 0 ? options.palette : KMART_IN9_BREATHING_PALETTE;
    if (palette.length > 7) {
      throw new RangeError("INPHIC IN9 breathing palette supports 1–7 colours.");
    }
    const rgb: number[] = [];
    for (const hex of palette) rgb.push(...kmartParseHexColor(hex));
    return [code, levelByte, palette.length, ...rgb];
  }
  return [code, levelByte];
}

/** Looks up the 3-byte INPHIC IN9 button action code for a display label. */
export function kmartIn9ButtonActionCode(label: string): readonly [number, number, number] | null {
  return KMART_IN9_BUTTON_ACTIONS.find((entry) => entry.label === label)?.code ?? null;
}

/** Looks up the 3-byte M802 button action code for a display label. */
export function kmartM802ButtonActionCode(label: string): readonly [number, number, number] | null {
  return KMART_M802_BUTTON_ACTIONS.find((entry) => entry.label === label)?.code ?? null;
}

/** Data bytes for command 0x04 (button remap): `[buttonIndex, type, b1, b2]`. */
export function kmartButtonMappingData(buttonIndex: number, action: readonly [number, number, number]): number[] {
  if (!Number.isInteger(buttonIndex) || buttonIndex < 0 || buttonIndex >= KMART_M802_BUTTON_NAMES.length) {
    throw new RangeError(`Invalid M802 button index ${buttonIndex}.`);
  }
  return [buttonIndex, action[0], action[1], action[2]];
}

/**
 * 3-byte button action code that triggers macro `slot` (1–15) `repeat` times
 * (1–255). Always uses safe repeat mode `2` (finite repeats).
 */
export function kmartMacroButtonAction(slot: number, repeat = 1): [number, number, number] {
  if (!Number.isInteger(slot) || slot < 1 || slot > KMART_M802_MACRO_MAX_SLOTS) {
    throw new RangeError(`M802 macro slot must be 1–${KMART_M802_MACRO_MAX_SLOTS}.`);
  }
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 255) {
    throw new RangeError("M802 macro repeat count must be 1–255.");
  }
  return [0x90, 0x20 | slot, repeat];
}

/**
 * How a Sora button plays its macro. The vendor editor stores 2 for a set
 * number of plays, 1 while the button is held and 4 until any key is pressed.
 */
export type KmartMacroPlayback = { mode: "count"; count: number } | { mode: "whileHeld" } | { mode: "untilAnyKey" };

/** 3-byte button action that plays macro `slot` (1-15); only the counted mode uses the last byte. */
export function kmartMacroPlaybackAction(slot: number, playback: KmartMacroPlayback): [number, number, number] {
  if (playback.mode === "count") return kmartMacroButtonAction(slot, playback.count);
  const [type] = kmartMacroButtonAction(slot);
  if (playback.mode === "whileHeld") return [type, 0x10 | slot, 0];
  if (playback.mode === "untilAnyKey") return [type, 0x40 | slot, 0];
  throw new RangeError("Unsupported macro playback mode.");
}

/** Encodes one 3-byte M802 macro event for command 0x0e. */
export function kmartMacroEventBytes(event: KmartM802MacroEvent): [number, number, number] {
  if (!Number.isInteger(event.delayMs) || event.delayMs < 0 || event.delayMs > 4095) {
    throw new RangeError(`M802 macro delay ${event.delayMs} ms is out of range (0–4095).`);
  }
  if (!Number.isInteger(event.code) || event.code < 0 || event.code > 255) {
    throw new RangeError(`M802 macro code ${event.code} is out of range (0–255).`);
  }
  const b0 = (event.release ? 0x80 : 0x00) | ((event.kind & 0x07) << 4) | ((event.delayMs >> 8) & 0x0f);
  const b1 = event.delayMs & 0xff;
  return [b0, b1, event.code];
}

/**
 * Splits a macro for `slot` (1–15) into `{ chunk, data }` frames for command
 * `0x0e`, matching the 25-byte event slice layout (`chunk = (index << 4) | total`).
 */
export function kmartMacroChunks(
  slot: number,
  events: readonly KmartM802MacroEvent[],
): Array<{ chunk: number; data: number[] }> {
  if (!Number.isInteger(slot) || slot < 1 || slot > KMART_M802_MACRO_MAX_SLOTS) {
    throw new RangeError(`M802 macro slot must be 1–${KMART_M802_MACRO_MAX_SLOTS}.`);
  }
  if (events.length > KMART_M802_MACRO_MAX_EVENTS) {
    throw new RangeError(`M802 supports at most ${KMART_M802_MACRO_MAX_EVENTS} macro events.`);
  }
  const raw: number[] = [];
  for (const event of events) raw.push(...kmartMacroEventBytes(event));
  const total = Math.max(1, Math.ceil(raw.length / 25));
  const chunks: Array<{ chunk: number; data: number[] }> = [];
  for (let index = 0; index < total; index += 1) {
    chunks.push({
      chunk: (index << 4) | total,
      data: [slot, ...raw.slice(index * 25, (index + 1) * 25)],
    });
  }
  return chunks;
}
