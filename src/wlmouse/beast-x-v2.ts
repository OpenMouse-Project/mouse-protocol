/**
 * WLMouse Beast X V2 (36a7:a856 wireless 8K dongle, 36a7:a857 wired 8K)
 * protocol codecs, constants, and types.
 *
 * Verified against WLMouse Web Hub (gm.wlmouse.gg, AppVer 1.0.47, env-models.json
 * entry "BEAST X V2" / UIFolder "WL_X_V2").
 */

export const WLMOUSE_BEAST_X_V2_WIRELESS_PID = 0xa856;
export const WLMOUSE_BEAST_X_V2_WIRED_PID = 0xa857;
export const WLMOUSE_BEAST_X_V2_PIDS: ReadonlySet<number> = new Set([
  WLMOUSE_BEAST_X_V2_WIRELESS_PID,
  WLMOUSE_BEAST_X_V2_WIRED_PID,
]);

export const WLMOUSE_BEAST_X_V2_DPI_MIN = 50;
export const WLMOUSE_BEAST_X_V2_DPI_MAX = 50_000;
export const WLMOUSE_BEAST_X_V2_DPI_STEP = 1;
export const WLMOUSE_BEAST_X_V2_PROFILE_COUNT = 3;
export const WLMOUSE_BEAST_X_V2_MACRO_SLOTS = 4;

export const WLMOUSE_BEAST_X_V2_SCREEN = {
  width: 320,
  height: 170,
  cropShape: "rect",
  /** 13 MiB total flash budget on Beast X V2 dongle (`Il = 13 * 1024` KiB). */
  maxBytes: 13 * 1024 * 1024,
  /** 1 main slot + up to 5 random slots. */
  maxSlots: 6,
  randomSlots: 5,
  /** 512-byte HID feature-report channel chunk size (fallback 64-byte channel uses 32). */
  uploadChunk512: 496,
  uploadChunk64: 32,
  readChunk512: 496,
  readChunk64: 51,
} as const;

export const WLMOUSE_LOD_MODE = {
  standard: 3,
  precise: 11,
} as const;

export type WLMouseLodMode = "standard" | "precise";

/** Supported LOD heights in millimetres (0.7 to 2.0 in 0.1 mm steps). */
export const WLMOUSE_LOD_HEIGHTS_MM: readonly number[] = [
  0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0,
];

export const WLMOUSE_STANDARD_LOD_HEIGHTS_MM: readonly number[] = [0.7, 1.0, 2.0];

/**
 * Encodes a lift-off height in millimetres (0.7..2.0 in 0.1 mm steps) to the
 * wire byte used by `page 1, command 0x08`:
 * - `< 1.0 mm`: `(mm * 10) | 0x80` (0x87..0x89)
 * - `1.0 mm` / `2.0 mm`: `1` / `2`
 * - `1.1..1.9 mm`: `(1 << 4) | tenths` (0x11..0x19)
 */
export function wlmouseEncodeLodMm(millimetres: number): number {
  const tenths = Math.round(millimetres * 10);
  if (tenths < 7 || tenths > 20 || Math.abs(millimetres * 10 - tenths) > 1e-6) {
    throw new Error(`Lift-off height must be between 0.7 mm and 2.0 mm in 0.1 mm steps (got ${millimetres}).`);
  }
  if (tenths < 10) return tenths | 0x80;
  if (tenths === 10) return 1;
  if (tenths === 20) return 2;
  return (Math.floor(tenths / 10) << 4) | (tenths % 10);
}

/** Decodes a wire LOD byte back to millimetres (0.7..2.0), or null if unset. */
export function wlmouseDecodeLodMm(code: number): number | null {
  if (!code) return null;
  if (code >= 0x80) return (code - 0x80) / 10;
  if (code === 1 || code === 2) return code;
  const whole = code >> 4;
  const frac = code & 0x0f;
  const mm = (whole * 10 + frac) / 10;
  return mm >= 0.7 && mm <= 2.0 ? mm : null;
}

export function wlmouseDecodeLodMode(modeByte: number | undefined): WLMouseLodMode {
  return modeByte === WLMOUSE_LOD_MODE.precise ? "precise" : "standard";
}

// ---------------------------------------------------------------------------
// BHop Wheel (scroll filter, page 0, cmd 0x24 write / 0xa4 read)
// ---------------------------------------------------------------------------

export const WLMOUSE_BHOP_DIRECTION = {
  off: 0,
  both: 1,
  up: 2,
  down: 3,
} as const;

export type WLMouseBhopDirection = "both" | "up" | "down";

export interface WLMouseBhopSettings {
  enabled: boolean;
  direction: WLMouseBhopDirection;
  /** Filter window in milliseconds (0..750). */
  windowMs: number;
}

export const WLMOUSE_BHOP_WINDOW_MIN_MS = 0;
export const WLMOUSE_BHOP_WINDOW_MAX_MS = 750;

export function wlmouseEncodeBhop(settings: WLMouseBhopSettings): [number, number, number, number] {
  if (!Number.isInteger(settings.windowMs)
    || settings.windowMs < WLMOUSE_BHOP_WINDOW_MIN_MS
    || settings.windowMs > WLMOUSE_BHOP_WINDOW_MAX_MS) {
    throw new Error(`BHop window must be an integer between ${WLMOUSE_BHOP_WINDOW_MIN_MS} and ${WLMOUSE_BHOP_WINDOW_MAX_MS} ms.`);
  }
  const dirCode = settings.enabled ? WLMOUSE_BHOP_DIRECTION[settings.direction] : WLMOUSE_BHOP_DIRECTION.off;
  return [dirCode, 0x00, (settings.windowMs >> 8) & 0xff, settings.windowMs & 0xff];
}

export function wlmouseDecodeBhop(payload: Uint8Array | null): WLMouseBhopSettings | null {
  if (!payload || payload.length < 5) return null;
  const dirCode = payload[1]!;
  const windowMs = (payload[3]! << 8) | payload[4]!;
  const direction: WLMouseBhopDirection = dirCode === 2 ? "up" : dirCode === 3 ? "down" : "both";
  return {
    enabled: dirCode !== 0,
    direction,
    windowMs,
  };
}

// ---------------------------------------------------------------------------
// Sensor Position / COG (page 1, cmd 0x15 write / 0x95 read)
// ---------------------------------------------------------------------------

export const WLMOUSE_SENSOR_POS_MIN = -5;
export const WLMOUSE_SENSOR_POS_MAX = 5;

export interface WLMouseSensorPosition {
  x: number;
  y: number;
}

/**
 * Encodes sensor position (x, y in -5..5) to the two-byte payload `[y, x]`
 * (note wire order is Y first, X second, matching `setSensorCOG` in WLMouse Hub).
 */
export function wlmouseEncodeSensorPosition(x: number, y: number): [number, number] {
  if (!Number.isInteger(x) || x < WLMOUSE_SENSOR_POS_MIN || x > WLMOUSE_SENSOR_POS_MAX) {
    throw new Error(`Sensor X position must be an integer between ${WLMOUSE_SENSOR_POS_MIN} and ${WLMOUSE_SENSOR_POS_MAX}.`);
  }
  if (!Number.isInteger(y) || y < WLMOUSE_SENSOR_POS_MIN || y > WLMOUSE_SENSOR_POS_MAX) {
    throw new Error(`Sensor Y position must be an integer between ${WLMOUSE_SENSOR_POS_MIN} and ${WLMOUSE_SENSOR_POS_MAX}.`);
  }
  return [y & 0xff, x & 0xff];
}

export function wlmouseDecodeSensorPosition(payload: Uint8Array | null): WLMouseSensorPosition | null {
  if (!payload || payload.length < 3) return null;
  const signed = (byte: number): number => (byte > 0x7f ? byte - 0x100 : byte);
  return {
    x: signed(payload[2]!),
    y: signed(payload[1]!),
  };
}

// ---------------------------------------------------------------------------
// Dynamic DPI / Adaptive DPI Curve (page 1, cmd 0x1a write / 0x9a read)
// ---------------------------------------------------------------------------

export const WLMOUSE_DYNAMIC_DPI_SPEED_MIN = 0;
export const WLMOUSE_DYNAMIC_DPI_SPEED_MAX = 250;
export const WLMOUSE_DYNAMIC_DPI_RATIO_MIN = 0.1;
export const WLMOUSE_DYNAMIC_DPI_RATIO_MAX = 8.0;

export interface WLMouseDynamicDpiPoint {
  /** Movement speed (0..250). */
  speed: number;
  /** DPI multiplier (0.10..8.00, 2 decimal places). */
  ratio: number;
}

export interface WLMouseDynamicDpi {
  enabled: boolean;
  points: WLMouseDynamicDpiPoint[];
}

export function wlmouseEncodeDynamicDpi(settings: WLMouseDynamicDpi): number[] {
  if (settings.points.length === 0 || settings.points.length > 12) {
    throw new Error("Dynamic DPI curve must have between 1 and 12 points.");
  }
  const encodedPoints: number[] = [];
  for (const point of settings.points) {
    if (!Number.isInteger(point.speed)
      || point.speed < WLMOUSE_DYNAMIC_DPI_SPEED_MIN
      || point.speed > WLMOUSE_DYNAMIC_DPI_SPEED_MAX) {
      throw new Error(`Dynamic DPI speed must be an integer between ${WLMOUSE_DYNAMIC_DPI_SPEED_MIN} and ${WLMOUSE_DYNAMIC_DPI_SPEED_MAX}.`);
    }
    if (!Number.isFinite(point.ratio)
      || point.ratio < WLMOUSE_DYNAMIC_DPI_RATIO_MIN
      || point.ratio > WLMOUSE_DYNAMIC_DPI_RATIO_MAX) {
      throw new Error(`Dynamic DPI ratio must be between ${WLMOUSE_DYNAMIC_DPI_RATIO_MIN} and ${WLMOUSE_DYNAMIC_DPI_RATIO_MAX}.`);
    }
    const scaled = Math.round(point.ratio * 100);
    encodedPoints.push((point.speed >> 8) & 0xff, point.speed & 0xff, (scaled >> 8) & 0xff, scaled & 0xff);
  }
  return [settings.enabled ? 1 : 0, 0x00, settings.points.length, ...encodedPoints];
}

export function wlmouseDecodeDynamicDpi(payload: Uint8Array | null): WLMouseDynamicDpi | null {
  if (!payload || payload.length < 6) return null;
  const enabled = payload[1] === 1;
  const count = payload[5]!;
  const points: WLMouseDynamicDpiPoint[] = [];
  for (let index = 0; index < count; index += 1) {
    const offset = 6 + index * 4;
    if (offset + 3 >= payload.length) break;
    const speed = (payload[offset]! << 8) | payload[offset + 1]!;
    const ratio = ((payload[offset + 2]! << 8) | payload[offset + 3]!) / 100;
    points.push({ speed, ratio });
  }
  return { enabled, points };
}

// ---------------------------------------------------------------------------
// DPI Stage Colors (page 2, cmd 0x01 write / 0x81 read)
// ---------------------------------------------------------------------------

export const WLMOUSE_DEFAULT_DPI_COLORS: readonly string[] = [
  "#ff0000",
  "#0000ff",
  "#00ff00",
  "#ff00ff",
  "#ffff00",
  "#ffffff",
];

export function wlmouseDecodeDpiColors(payload: Uint8Array | null, maxStages = 6): string[] | null {
  if (!payload || payload.length < 1 + maxStages * 3) return null;
  const colors: string[] = [];
  for (let stage = 0; stage < maxStages; stage += 1) {
    const offset = 1 + stage * 3;
    const r = payload[offset]!.toString(16).padStart(2, "0");
    const g = payload[offset + 1]!.toString(16).padStart(2, "0");
    const b = payload[offset + 2]!.toString(16).padStart(2, "0");
    colors.push(`#${r}${g}${b}`);
  }
  return colors;
}

export function wlmouseEncodeDpiColors(colors: readonly string[], maxStages = 6): number[] {
  if (colors.length !== maxStages) {
    throw new Error(`Expected ${maxStages} DPI stage colors, got ${colors.length}.`);
  }
  const bytes: number[] = [];
  for (const hex of colors) {
    const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
    if (!match) throw new Error(`Invalid hex color "${hex}". Expected #rrggbb.`);
    bytes.push(Number.parseInt(match[1]!, 16), Number.parseInt(match[2]!, 16), Number.parseInt(match[3]!, 16));
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Button Remapping (page 3, cmd 0x00 write / 0x80 read)
// ---------------------------------------------------------------------------

export const WLMOUSE_BUTTON_ID = {
  Left: 1,
  Right: 2,
  Middle: 3,
  Back: 4,
  Forward: 5,
  ScrollUp: 16,
  ScrollDown: 17,
} as const;

export type WLMouseButtonName = "Left" | "Right" | "Middle" | "Back" | "Forward";

export const WLMOUSE_BUTTON_NAMES: readonly WLMouseButtonName[] = [
  "Left",
  "Right",
  "Middle",
  "Back",
  "Forward",
];

export const WLMOUSE_BUTTON_ACTION_TYPE = {
  off: 0,
  mouseButton: 1,
  doubleClick: 2,
  keyboard: 4,
  consumer: 5,
  dpi: 7,
  profile: 8,
  pollingRate: 13,
  lod: 14,
  macroTimes: 16,
  macroToggle: 17,
  macroHold: 18,
} as const;

export const WLMOUSE_DPI_ACTION = {
  up: 1,
  down: 2,
  lock: 5,
  cycleUp: 6,
  cycleDown: 7,
} as const;

export const WLMOUSE_CONSUMER_KEY = {
  mediaSelect: 0x0183,
  playPause: 0x00cd,
  nextTrack: 0x00b5,
  previousTrack: 0x00b6,
  volumeUp: 0x00e9,
  volumeDown: 0x00ea,
  mute: 0x00e2,
  stop: 0x00b7,
  calculator: 0x0192,
  myComputer: 0x0194,
  wwwHome: 0x0223,
  wwwRefresh: 0x0227,
  email: 0x018a,
  explorer: 0x0196,
} as const;

export type WLMouseButtonBinding =
  | { type: "off" }
  | { type: "mouse"; button: "Left" | "Right" | "Middle" | "Back" | "Forward" | "Scroll Up" | "Scroll Down" }
  | { type: "doubleClick"; button?: number; count?: number; intervalMs?: number }
  | { type: "keyboard"; modifiers: number; keyCode: number }
  | { type: "consumer"; usage: number }
  | { type: "dpi"; action: "up" | "down" | "cycleUp" | "cycleDown" }
  | { type: "dpiLock"; dpi: number; dpiY?: number }
  | { type: "profileCycle" }
  | { type: "pollingRateCycle" }
  | { type: "lodCycle" }
  | { type: "macro"; mode: "times" | "toggle" | "hold"; macroId: number; times?: number };

export const WLMOUSE_DEFAULT_BUTTON_MAPPINGS: Readonly<Record<WLMouseButtonName, string>> = {
  Left: "Left Click",
  Right: "Right Click",
  Middle: "Middle Click",
  Back: "Back",
  Forward: "Forward",
};

const LABEL_TO_BINDING: ReadonlyArray<readonly [string, WLMouseButtonBinding]> = [
  ["Left Click", { type: "mouse", button: "Left" }],
  ["Right Click", { type: "mouse", button: "Right" }],
  ["Middle Click", { type: "mouse", button: "Middle" }],
  ["Back", { type: "mouse", button: "Back" }],
  ["Forward", { type: "mouse", button: "Forward" }],
  ["Scroll Up", { type: "mouse", button: "Scroll Up" }],
  ["Scroll Down", { type: "mouse", button: "Scroll Down" }],
  ["Double Click", { type: "doubleClick" }],
  ["DPI Cycle", { type: "dpi", action: "cycleUp" }],
  ["DPI Up", { type: "dpi", action: "up" }],
  ["DPI Down", { type: "dpi", action: "down" }],
  ["Profile Cycle", { type: "profileCycle" }],
  ["Polling Rate Cycle", { type: "pollingRateCycle" }],
  ["LOD Cycle", { type: "lodCycle" }],
  ["Play/Pause", { type: "consumer", usage: WLMOUSE_CONSUMER_KEY.playPause }],
  ["Next Track", { type: "consumer", usage: WLMOUSE_CONSUMER_KEY.nextTrack }],
  ["Previous Track", { type: "consumer", usage: WLMOUSE_CONSUMER_KEY.previousTrack }],
  ["Stop", { type: "consumer", usage: WLMOUSE_CONSUMER_KEY.stop }],
  ["Volume Up", { type: "consumer", usage: WLMOUSE_CONSUMER_KEY.volumeUp }],
  ["Volume Down", { type: "consumer", usage: WLMOUSE_CONSUMER_KEY.volumeDown }],
  ["Mute", { type: "consumer", usage: WLMOUSE_CONSUMER_KEY.mute }],
  ["Disabled", { type: "off" }],
];

export const WLMOUSE_BUTTON_OPTIONS: readonly string[] = LABEL_TO_BINDING.map(([label]) => label);

const MOUSE_BUTTON_TO_CODE: Readonly<Record<string, number>> = {
  Left: WLMOUSE_BUTTON_ID.Left,
  Right: WLMOUSE_BUTTON_ID.Right,
  Middle: WLMOUSE_BUTTON_ID.Middle,
  Back: WLMOUSE_BUTTON_ID.Back,
  Forward: WLMOUSE_BUTTON_ID.Forward,
  "Scroll Up": WLMOUSE_BUTTON_ID.ScrollUp,
  "Scroll Down": WLMOUSE_BUTTON_ID.ScrollDown,
};

const CODE_TO_MOUSE_BUTTON: Readonly<Record<number, "Left" | "Right" | "Middle" | "Back" | "Forward" | "Scroll Up" | "Scroll Down">> = {
  [WLMOUSE_BUTTON_ID.Left]: "Left",
  [WLMOUSE_BUTTON_ID.Right]: "Right",
  [WLMOUSE_BUTTON_ID.Middle]: "Middle",
  [WLMOUSE_BUTTON_ID.Back]: "Back",
  [WLMOUSE_BUTTON_ID.Forward]: "Forward",
  [WLMOUSE_BUTTON_ID.ScrollUp]: "Scroll Up",
  [WLMOUSE_BUTTON_ID.ScrollDown]: "Scroll Down",
};

export function wlmouseEncodeButtonBinding(binding: WLMouseButtonBinding): { actionType: number; data: number[] } {
  switch (binding.type) {
    case "off":
      return { actionType: WLMOUSE_BUTTON_ACTION_TYPE.off, data: [] };
    case "mouse":
      return { actionType: WLMOUSE_BUTTON_ACTION_TYPE.mouseButton, data: [MOUSE_BUTTON_TO_CODE[binding.button]!] };
    case "doubleClick": {
      const btn = binding.button ?? WLMOUSE_BUTTON_ID.Left;
      const count = binding.count ?? 2;
      const interval = binding.intervalMs ?? 100;
      return {
        actionType: WLMOUSE_BUTTON_ACTION_TYPE.doubleClick,
        data: [1, btn, count, (interval >> 8) & 0xff, interval & 0xff],
      };
    }
    case "keyboard":
      return {
        actionType: WLMOUSE_BUTTON_ACTION_TYPE.keyboard,
        data: [binding.modifiers & 0xff, binding.keyCode & 0xff],
      };
    case "consumer":
      return {
        actionType: WLMOUSE_BUTTON_ACTION_TYPE.consumer,
        data: [(binding.usage >> 8) & 0xff, binding.usage & 0xff],
      };
    case "dpi": {
      const sub = binding.action === "up"
        ? WLMOUSE_DPI_ACTION.up
        : binding.action === "down"
          ? WLMOUSE_DPI_ACTION.down
          : binding.action === "cycleDown"
            ? WLMOUSE_DPI_ACTION.cycleDown
            : WLMOUSE_DPI_ACTION.cycleUp;
      return { actionType: WLMOUSE_BUTTON_ACTION_TYPE.dpi, data: [sub] };
    }
    case "dpiLock": {
      const y = binding.dpiY ?? binding.dpi;
      return {
        actionType: WLMOUSE_BUTTON_ACTION_TYPE.dpi,
        data: [
          WLMOUSE_DPI_ACTION.lock,
          (binding.dpi >> 8) & 0xff,
          binding.dpi & 0xff,
          (y >> 8) & 0xff,
          y & 0xff,
        ],
      };
    }
    case "profileCycle":
      return { actionType: WLMOUSE_BUTTON_ACTION_TYPE.profile, data: [3] };
    case "pollingRateCycle":
      return { actionType: WLMOUSE_BUTTON_ACTION_TYPE.pollingRate, data: [3] };
    case "lodCycle":
      return { actionType: WLMOUSE_BUTTON_ACTION_TYPE.lod, data: [3] };
    case "macro": {
      const idHi = (binding.macroId >> 8) & 0xff;
      const idLo = binding.macroId & 0xff;
      if (binding.mode === "times") {
        return {
          actionType: WLMOUSE_BUTTON_ACTION_TYPE.macroTimes,
          data: [idHi, idLo, Math.min(0xff, Math.max(1, Math.round(binding.times ?? 1)))],
        };
      }
      return {
        actionType: binding.mode === "toggle"
          ? WLMOUSE_BUTTON_ACTION_TYPE.macroToggle
          : WLMOUSE_BUTTON_ACTION_TYPE.macroHold,
        data: [idHi, idLo],
      };
    }
  }
}

export function wlmouseDecodeButtonBinding(payload: Uint8Array | null): WLMouseButtonBinding | null {
  if (!payload || payload.length < 5) return null;
  const actionType = payload[3]!;
  const data = payload.subarray(5);
  switch (actionType) {
    case WLMOUSE_BUTTON_ACTION_TYPE.off:
      return { type: "off" };
    case WLMOUSE_BUTTON_ACTION_TYPE.mouseButton: {
      const button = CODE_TO_MOUSE_BUTTON[data[0]!];
      return button ? { type: "mouse", button } : null;
    }
    case WLMOUSE_BUTTON_ACTION_TYPE.doubleClick:
      return {
        type: "doubleClick",
        button: data[1] ?? WLMOUSE_BUTTON_ID.Left,
        count: data[2] ?? 2,
        intervalMs: ((data[3] ?? 0) << 8) | (data[4] ?? 100),
      };
    case WLMOUSE_BUTTON_ACTION_TYPE.keyboard:
      return { type: "keyboard", modifiers: data[0] ?? 0, keyCode: data[1] ?? 0 };
    case WLMOUSE_BUTTON_ACTION_TYPE.consumer:
      return { type: "consumer", usage: ((data[0] ?? 0) << 8) | (data[1] ?? 0) };
    case WLMOUSE_BUTTON_ACTION_TYPE.dpi: {
      const sub = data[0];
      if (sub === WLMOUSE_DPI_ACTION.up) return { type: "dpi", action: "up" };
      if (sub === WLMOUSE_DPI_ACTION.down) return { type: "dpi", action: "down" };
      if (sub === WLMOUSE_DPI_ACTION.cycleDown) return { type: "dpi", action: "cycleDown" };
      if (sub === WLMOUSE_DPI_ACTION.lock) {
        return {
          type: "dpiLock",
          dpi: ((data[1] ?? 0) << 8) | (data[2] ?? 0),
          dpiY: ((data[3] ?? 0) << 8) | (data[4] ?? 0),
        };
      }
      return { type: "dpi", action: "cycleUp" };
    }
    case WLMOUSE_BUTTON_ACTION_TYPE.profile:
      return { type: "profileCycle" };
    case WLMOUSE_BUTTON_ACTION_TYPE.pollingRate:
      return { type: "pollingRateCycle" };
    case WLMOUSE_BUTTON_ACTION_TYPE.lod:
      return { type: "lodCycle" };
    case WLMOUSE_BUTTON_ACTION_TYPE.macroTimes:
      return {
        type: "macro",
        mode: "times",
        macroId: ((data[0] ?? 0) << 8) | (data[1] ?? 0),
        times: data[2] ?? 1,
      };
    case WLMOUSE_BUTTON_ACTION_TYPE.macroToggle:
      return {
        type: "macro",
        mode: "toggle",
        macroId: ((data[0] ?? 0) << 8) | (data[1] ?? 0),
      };
    case WLMOUSE_BUTTON_ACTION_TYPE.macroHold:
      return {
        type: "macro",
        mode: "hold",
        macroId: ((data[0] ?? 0) << 8) | (data[1] ?? 0),
      };
    default:
      return null;
  }
}

export function wlmouseLabelToBinding(label: string): WLMouseButtonBinding | null {
  return LABEL_TO_BINDING.find(([name]) => name === label)?.[1] ?? null;
}

export function wlmouseBindingToLabel(binding: WLMouseButtonBinding | null): string | null {
  if (!binding) return null;
  if (binding.type === "off") return "Disabled";
  if (binding.type === "mouse") {
    if (binding.button === "Left") return "Left Click";
    if (binding.button === "Right") return "Right Click";
    if (binding.button === "Middle") return "Middle Click";
    return binding.button;
  }
  if (binding.type === "doubleClick") return "Double Click";
  if (binding.type === "dpi") {
    if (binding.action === "up") return "DPI Up";
    if (binding.action === "down") return "DPI Down";
    return "DPI Cycle";
  }
  if (binding.type === "profileCycle") return "Profile Cycle";
  if (binding.type === "pollingRateCycle") return "Polling Rate Cycle";
  if (binding.type === "lodCycle") return "LOD Cycle";
  if (binding.type === "consumer") {
    for (const [label, candidate] of LABEL_TO_BINDING) {
      if (candidate.type === "consumer" && candidate.usage === binding.usage) return label;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Onboard Macros (page 4, 4 slots)
// ---------------------------------------------------------------------------

export type WLMouseMacroMouseButton = "Left" | "Right" | "Middle" | "Back" | "Forward";

export type WLMouseMacroEvent =
  | { type: "keyDown"; keyCode: number; modifier?: boolean }
  | { type: "keyUp"; keyCode: number; modifier?: boolean }
  | { type: "mouseDown"; button: WLMouseMacroMouseButton }
  | { type: "mouseUp"; button: WLMouseMacroMouseButton }
  | { type: "scroll"; direction: "up" | "down" }
  | { type: "delay"; ms: number };

export interface WLMouseMacro {
  slot: number;
  name: string;
  events: WLMouseMacroEvent[];
}

const MACRO_MOUSE_BIT: Readonly<Record<WLMouseMacroMouseButton, number>> = {
  Left: 0x01,
  Right: 0x02,
  Middle: 0x04,
  Back: 0x08,
  Forward: 0x10,
};

const MACRO_BIT_TO_MOUSE: ReadonlyArray<readonly [number, WLMouseMacroMouseButton]> = [
  [0x01, "Left"],
  [0x02, "Right"],
  [0x04, "Middle"],
  [0x08, "Back"],
  [0x10, "Forward"],
];

export function wlmouseEncodeMacroEvents(events: readonly WLMouseMacroEvent[]): Uint8Array {
  const bytes: number[] = [];
  let mouseMask = 0;
  for (const event of events) {
    switch (event.type) {
      case "keyDown":
        bytes.push(event.modifier ? 0x09 : 0x02, event.keyCode & 0xff);
        break;
      case "keyUp":
        bytes.push(event.modifier ? 0x0a : 0x03, event.keyCode & 0xff);
        break;
      case "mouseDown":
        mouseMask |= MACRO_MOUSE_BIT[event.button];
        bytes.push(0x01, mouseMask & 0xff);
        break;
      case "mouseUp":
        mouseMask &= ~MACRO_MOUSE_BIT[event.button];
        bytes.push(0x01, mouseMask & 0xff);
        break;
      case "scroll":
        bytes.push(0x10, event.direction === "down" ? 0xff : 0x01);
        break;
      case "delay": {
        const ms = Math.max(0, Math.round(event.ms));
        if (ms <= 0xff) {
          bytes.push(0x20, ms);
        } else if (ms <= 0xffff) {
          bytes.push(0x21, (ms >> 8) & 0xff, ms & 0xff);
        } else if (ms <= 0xffffff) {
          bytes.push(0x22, (ms >> 16) & 0xff, (ms >> 8) & 0xff, ms & 0xff);
        } else {
          bytes.push(0x23, (ms >>> 24) & 0xff, (ms >> 16) & 0xff, (ms >> 8) & 0xff, ms & 0xff);
        }
        break;
      }
    }
  }
  return new Uint8Array(bytes);
}

export function wlmouseDecodeMacroEvents(data: Uint8Array): WLMouseMacroEvent[] {
  const events: WLMouseMacroEvent[] = [];
  let mouseMask = 0;
  let offset = 0;
  while (offset < data.length) {
    const opcode = data[offset]!;
    if (opcode === 0x02 && offset + 1 < data.length) {
      events.push({ type: "keyDown", keyCode: data[offset + 1]! });
      offset += 2;
    } else if (opcode === 0x03 && offset + 1 < data.length) {
      events.push({ type: "keyUp", keyCode: data[offset + 1]! });
      offset += 2;
    } else if (opcode === 0x09 && offset + 1 < data.length) {
      events.push({ type: "keyDown", keyCode: data[offset + 1]!, modifier: true });
      offset += 2;
    } else if (opcode === 0x0a && offset + 1 < data.length) {
      events.push({ type: "keyUp", keyCode: data[offset + 1]!, modifier: true });
      offset += 2;
    } else if (opcode === 0x10 && offset + 1 < data.length) {
      events.push({ type: "scroll", direction: data[offset + 1] === 0xff ? "down" : "up" });
      offset += 2;
    } else if (opcode === 0x01 && offset + 1 < data.length) {
      const nextMask = data[offset + 1]!;
      const changed = nextMask ^ mouseMask;
      for (const [bit, button] of MACRO_BIT_TO_MOUSE) {
        if ((changed & bit) === 0) continue;
        events.push({ type: (nextMask & bit) !== 0 ? "mouseDown" : "mouseUp", button });
      }
      mouseMask = nextMask;
      offset += 2;
    } else if (opcode === 0x20 && offset + 1 < data.length) {
      events.push({ type: "delay", ms: data[offset + 1]! });
      offset += 2;
    } else if (opcode === 0x21 && offset + 2 < data.length) {
      events.push({ type: "delay", ms: (data[offset + 1]! << 8) | data[offset + 2]! });
      offset += 3;
    } else if (opcode === 0x22 && offset + 3 < data.length) {
      events.push({ type: "delay", ms: (data[offset + 1]! << 16) | (data[offset + 2]! << 8) | data[offset + 3]! });
      offset += 4;
    } else if (opcode === 0x23 && offset + 4 < data.length) {
      events.push({
        type: "delay",
        ms: ((data[offset + 1]! << 24) >>> 0) + (data[offset + 2]! << 16) + (data[offset + 3]! << 8) + data[offset + 4]!,
      });
      offset += 5;
    } else {
      break;
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// Dongle Screen / LCD (target 0, page 5, 512-byte HID channel preferred)
// ---------------------------------------------------------------------------

export const WLMOUSE_DONGLE_DEFAULT_SCREEN = {
  "mouse-stats": 1,
  "usb-monitor": 2,
  media: 3,
} as const;

export type WLMouseDongleDefaultScreen = keyof typeof WLMOUSE_DONGLE_DEFAULT_SCREEN;

export function wlmouseDecodeDongleDefaultScreen(code: number): WLMouseDongleDefaultScreen {
  if (code === 2) return "usb-monitor";
  if (code === 3) return "media";
  return "mouse-stats";
}

export const WLMOUSE_DONGLE_IMAGE_FORMAT = {
  rgb565: 1,
  png: 2,
  jpeg: 3,
  gif: 4,
} as const;

export type WLMouseDongleImageFormat = keyof typeof WLMOUSE_DONGLE_IMAGE_FORMAT;

export interface WLMouseDongleImage {
  width: number;
  height: number;
  format: WLMouseDongleImageFormat;
  data: Uint8Array;
}

export interface WLMouseDongleScreenStatus {
  /** Whether the dongle screen effect is turned on (`page 5, cmd 0x86`). */
  enabled: boolean;
  /** Default screen shown on the dongle (`page 5, cmd 0x8a`). */
  defaultScreen: WLMouseDongleDefaultScreen;
  /** Double-tap touchscreen shortcut to open Web Hub (`page 5, cmd 0x8c`). */
  doubleTapEnabled: boolean;
  width: number;
  height: number;
  /** True when the dedicated 512-byte HID LCD interface is attached. */
  hasHighSpeedChannel: boolean;
}

export function wlmouseDetectImageFormat(data: Uint8Array, mimeType?: string): WLMouseDongleImageFormat {
  if (mimeType === "image/gif" || (data.length >= 3 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46)) {
    return "gif";
  }
  if (mimeType === "image/jpeg" || (data.length >= 2 && data[0] === 0xff && data[1] === 0xd8)) {
    return "jpeg";
  }
  if (mimeType === "image/png" || (data.length >= 4 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47)) {
    return "png";
  }
  return "rgb565";
}

export function wlmouseDecodeImageFormat(code: number): WLMouseDongleImageFormat {
  if (code === WLMOUSE_DONGLE_IMAGE_FORMAT.gif) return "gif";
  if (code === WLMOUSE_DONGLE_IMAGE_FORMAT.jpeg) return "jpeg";
  if (code === WLMOUSE_DONGLE_IMAGE_FORMAT.png) return "png";
  return "rgb565";
}

/**
 * Encodes one dongle LCD image into the header packet + data packets sent to
 * `target = 0, page = 5, command = 0x00`.
 * Matches `getImageDataTo2DArray` in WLMouse Hub.
 */
export function wlmouseEncodeDongleImagePackets(
  image: WLMouseDongleImage,
  use512Channel: boolean,
): Uint8Array<ArrayBuffer>[] {
  const reportLength = use512Channel ? 512 : 64;
  const chunkSize = use512Channel
    ? WLMOUSE_BEAST_X_V2_SCREEN.uploadChunk512
    : WLMOUSE_BEAST_X_V2_SCREEN.uploadChunk64;
  const packets: Uint8Array<ArrayBuffer>[] = [];

  // Packet 0: 9-byte image metadata header at offset 0.
  const header = new Uint8Array(reportLength);
  header[2] = 0x00; // target = dongle
  header[3] = 13;
  header[4] = 0x05; // page = LCD
  header[5] = 0x00; // cmd = write image
  // offset = 0 (bytes 6..9)
  const size = image.data.length;
  header[10] = (size >>> 24) & 0xff;
  header[11] = (size >>> 16) & 0xff;
  header[12] = (size >>> 8) & 0xff;
  header[13] = size & 0xff;
  header[14] = (image.width >> 8) & 0xff;
  header[15] = image.width & 0xff;
  header[16] = (image.height >> 8) & 0xff;
  header[17] = image.height & 0xff;
  header[18] = WLMOUSE_DONGLE_IMAGE_FORMAT[image.format];
  packets.push(header);

  // Subsequent packets: image payload chunks starting at offset 9.
  for (let start = 0; start < size; start += chunkSize) {
    const chunk = image.data.subarray(start, Math.min(start + chunkSize, size));
    const packet = new Uint8Array(reportLength);
    const fileOffset = 9 + start;
    packet[2] = 0x00;
    packet[3] = Math.min(4 + chunk.length, 0xff);
    packet[4] = 0x05;
    packet[5] = 0x00;
    packet[6] = (fileOffset >>> 24) & 0xff;
    packet[7] = (fileOffset >>> 16) & 0xff;
    packet[8] = (fileOffset >>> 8) & 0xff;
    packet[9] = fileOffset & 0xff;
    packet.set(chunk, 10);
    packets.push(packet);
  }
  return packets;
}

// ---------------------------------------------------------------------------
// Extended MouseStatus payload for WLMouse (Beast X V2 & newer models)
// ---------------------------------------------------------------------------

export interface WLMouseStatusExtension {
  /** Standard (0.7 / 1 / 2 mm) vs Precise (0.7..2.0 mm in 0.1 mm steps). */
  lodMode: WLMouseLodMode | null;
  /** Exact lift-off height in millimetres (0.7..2.0). */
  lodMm: number | null;
  /** BHop scroll-wheel filter settings, when supported by the mouse. */
  bhopWheel: WLMouseBhopSettings | null;
  /** Simulated sensor position offset (-5..5 on X and Y). */
  sensorPosition: WLMouseSensorPosition | null;
  /** Dynamic / adaptive DPI speed curve. */
  dynamicDpi: WLMouseDynamicDpi | null;
  /** Dongle touchscreen / LCD settings when connected over the Beast X V2 receiver. */
  dongleScreen: WLMouseDongleScreenStatus | null;
  /** Number of onboard macro slots (4 on Beast X V2). */
  macroSlots: number;
}
