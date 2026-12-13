/*
 * HUAWEI Wireless Mouse GT, reverse-engineered from the vendor app (1.5.83).
 * See docs/huawei-wireless-mouse-gt.md.
 *
 * Frame (byte 0 is the report ID): [id] [0xC0 read | 0x40 write] [command] [length LE] [payload]
 * A read error replies `03 00 EC FA <code>`; a write is acknowledged with `EC AC`.
 */

export const HUAWEI_VENDOR_ID = 0x12d1;

export const HUAWEI_PACKET_SIZE = 65;
export const HUAWEI_REPORT_DATA_SIZE = HUAWEI_PACKET_SIZE - 1;

export const HUAWEI_READ = 0xc0;
export const HUAWEI_WRITE = 0x40;

// Reads and writes share command numbers with different meanings.
export const HUAWEI_COMMANDS = {
  DEVICE_INFO: 0x00,
  LIGHTING: 0x01,
  BUTTONS: 0x02,
  BUTTON_PARAMETERS: 0x04,
  POLLING_RATE: 0x04,
  DPI: 0x06,
  BATTERY: 0x0a,
  LIGHTING_WRITE: 0x10,
  BUTTON_WRITE: 0x1a,
  STORE: 0x60,
  FACTORY_RESET: 0x62,
  RESET_PART: 0x63,
} as const;

export const HUAWEI_DEVICE_INFO_KEY = [0x27, 0x34, 0x42, 0x51] as const;
export const HUAWEI_RESET_KEY = [0x36, 0x31, 0x18, 0x38, 0x27, 0x98, 0x10, 0x94] as const;
export const HUAWEI_RESET_PARTS = { LIGHTING: 0, BUTTONS: 1, DPI: 2, POLLING_RATE: 3 } as const;

export const HUAWEI_ERRORS: Readonly<Record<number, string>> = {
  0: "Command Content error",
  1: "Key Content error",
  2: "Index Content error",
  3: "Length Content error",
  4: "Data Content error",
};

export type HuaweiLink = "cable" | "bluetooth";

export interface HuaweiDeviceDefinition {
  name: string;
  link: HuaweiLink;
  /** The vendor app's connection type; it decides where the firmware version sits. */
  connectionType: 0 | 1 | 2;
  reportId: number;
  usagePage: number;
  usage: number;
  verified: boolean;
}

export const HUAWEI_DEVICES: ReadonlyMap<number, HuaweiDeviceDefinition> = new Map([
  [0x10a8, { name: "Wireless Mouse GT", link: "cable", connectionType: 0, reportId: 0, usagePage: 0xff00, usage: 0x0001, verified: true }],
  [0x10b0, { name: "Wireless Mouse GT", link: "cable", connectionType: 1, reportId: 0, usagePage: 0xff00, usage: 0x0001, verified: false }],
  [0x10b1, { name: "Wireless Mouse GT", link: "bluetooth", connectionType: 2, reportId: 4, usagePage: 0xff05, usage: 0x0001, verified: true }],
]);

export const HUAWEI_PRODUCT_IDS: ReadonlySet<number> = new Set(HUAWEI_DEVICES.keys());

export const HUAWEI_BLUETOOTH_PRODUCT_ID = 0x10b1;
// Linux shows the Bluetooth mouse with IDs 0:0, so it is matched by name there.
export const HUAWEI_BLUETOOTH_NAME = "HUAWEI Wireless Mouse GT";

export class HuaweiProtocolError extends Error {
  readonly code: number;

  constructor(command: number, code: number) {
    super(`HUAWEI mouse rejected command 0x${command.toString(16).padStart(2, "0")}: ${HUAWEI_ERRORS[code] ?? `error ${code}`}`);
    this.name = "HuaweiProtocolError";
    this.code = code;
  }
}

function frame(reportId: number, direction: number, command: number, payload: readonly number[] = []): Uint8Array {
  if (payload.length > HUAWEI_PACKET_SIZE - 5) throw new RangeError("HUAWEI payload is too long.");
  const packet = new Uint8Array(HUAWEI_PACKET_SIZE);
  packet.set([reportId, direction, command, payload.length & 0xff, payload.length >> 8, ...payload]);
  return packet;
}

function byte(value: number, name: string, max = 0xff): number {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${name} must be an integer from 0 to ${max}, got ${value}.`);
  }
  return value;
}

export function huaweiReadRequest(reportId: number, command: number, payload: readonly number[] = []): Uint8Array {
  return frame(reportId, HUAWEI_READ, command, payload);
}

export function huaweiWriteRequest(reportId: number, command: number, payload: readonly number[]): Uint8Array {
  return frame(reportId, HUAWEI_WRITE, command, payload);
}

export function huaweiIsReplyTo(request: Uint8Array, reply: Uint8Array): boolean {
  return reply.length >= 8 && reply[0] === request[0] && reply[1] === request[1] && reply[2] === request[2];
}

export function huaweiCheckRead(reply: Uint8Array): Uint8Array {
  if (reply[1] !== HUAWEI_READ) throw new Error("Not a HUAWEI read reply.");
  if (reply[3] === 0x03 && reply[4] === 0x00 && reply[5] === 0xec && reply[6] === 0xfa) {
    throw new HuaweiProtocolError(reply[2], reply[7]);
  }
  return reply;
}

export function huaweiCheckWrite(reply: Uint8Array): void {
  if (reply[1] !== HUAWEI_WRITE) throw new Error("Not a HUAWEI write reply.");
  if (reply[5] !== 0xec || reply[6] !== 0xac) throw new HuaweiProtocolError(reply[2], reply[7]);
}

/* Device info, DPI and polling rate */

export const HUAWEI_DPI_STEP = 100;
export const HUAWEI_DPI_MIN = 100;
export const HUAWEI_DPI_MAX = 16_000;
export const HUAWEI_DPI_STAGE_COUNT = 5;

// Wire index order, measured on hardware: 0 is the fastest.
export const HUAWEI_POLLING_RATES = [1000, 500, 250, 125] as const;

export function huaweiDeviceInfoRequest(reportId: number): Uint8Array {
  return huaweiReadRequest(reportId, HUAWEI_COMMANDS.DEVICE_INFO, HUAWEI_DEVICE_INFO_KEY);
}

export interface HuaweiDeviceInfo {
  productId: number;
  firmware: string[];
  /** Stored rate; it only applies on the cable. */
  pollingRateHz: number | null;
  activeDpiStage: number;
  dpiStages: number[];
}

// The vendor app reads a first digit of 0x80 or more as 8.
function version(reply: Uint8Array, offset: number): string {
  return [...reply.subarray(offset, offset + 4)].map((digit, index) => (index === 0 && digit >= 0x80 ? 8 : digit)).join(".");
}

export function huaweiDecodeDeviceInfo(reply: Uint8Array, connectionType: 0 | 1 | 2): HuaweiDeviceInfo {
  huaweiCheckRead(reply);
  if (reply[2] !== HUAWEI_COMMANDS.DEVICE_INFO || reply.length < (connectionType === 1 ? 29 : 20)) {
    throw new Error("Truncated HUAWEI device info reply.");
  }
  return {
    productId: reply[9] | (reply[10] << 8),
    firmware: connectionType === 1 ? [version(reply, 21), version(reply, 25)] : [version(reply, 5)],
    pollingRateHz: HUAWEI_POLLING_RATES[reply[12]] ?? null,
    activeDpiStage: reply[14],
    dpiStages: [...reply.subarray(15, 15 + HUAWEI_DPI_STAGE_COUNT)].map((raw) => raw * HUAWEI_DPI_STEP),
  };
}

function dpiByte(dpi: number): number {
  if (!Number.isInteger(dpi) || dpi < HUAWEI_DPI_MIN || dpi > HUAWEI_DPI_MAX || dpi % HUAWEI_DPI_STEP !== 0) {
    throw new RangeError(`HUAWEI DPI must be a multiple of ${HUAWEI_DPI_STEP} from ${HUAWEI_DPI_MIN} to ${HUAWEI_DPI_MAX}, got ${dpi}.`);
  }
  return dpi / HUAWEI_DPI_STEP;
}

export function huaweiWriteDpiRequest(reportId: number, activeStage: number, stages: readonly number[]): Uint8Array {
  if (stages.length !== HUAWEI_DPI_STAGE_COUNT) throw new RangeError(`HUAWEI mice take exactly ${HUAWEI_DPI_STAGE_COUNT} DPI stages.`);
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.DPI, [byte(activeStage, "DPI stage", HUAWEI_DPI_STAGE_COUNT - 1), 1, ...stages.map(dpiByte)]);
}

/** Switches the active stage without touching the stage table. */
export function huaweiSelectDpiStageRequest(reportId: number, activeStage: number): Uint8Array {
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.DPI, [byte(activeStage, "DPI stage", HUAWEI_DPI_STAGE_COUNT - 1), 0, 0, 0, 0, 0, 0]);
}

export function huaweiWritePollingRequest(reportId: number, rateHz: number): Uint8Array {
  const index = HUAWEI_POLLING_RATES.indexOf(rateHz as (typeof HUAWEI_POLLING_RATES)[number]);
  if (index < 0) throw new RangeError(`HUAWEI mice do not support ${rateHz} Hz.`);
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.POLLING_RATE, [index]);
}

/* Battery */

export function huaweiBatteryRequest(reportId: number): Uint8Array {
  return huaweiReadRequest(reportId, HUAWEI_COMMANDS.BATTERY);
}

export function huaweiDecodeBattery(reply: Uint8Array): number | null {
  huaweiCheckRead(reply);
  if (reply[2] !== HUAWEI_COMMANDS.BATTERY) throw new Error("Not a HUAWEI battery reply.");
  // Byte 11 lies past the declared length, but it is what the vendor app reads.
  const percent = reply[11];
  return percent <= 100 ? percent : null;
}

/* Lighting */

export const HUAWEI_EFFECTS = {
  STATIC: 0,
  BREATHING: 1,
  COLORFUL: 2,
  WAVE: 3,
  COLORFUL_LOOP: 4,
  TRIGGER: 5,
  OFF: 6,
} as const;

export const HUAWEI_SPEED_MAX = 4;
export const HUAWEI_BRIGHTNESS_MAX = 100;

export const HUAWEI_LIGHTING_ENABLED_BITS = 0x11;
export const HUAWEI_OUTLINE_BITS = 0x22;

export type HuaweiRgb = [number, number, number];

export interface HuaweiLighting {
  effect: number;
  brightness: number;
  speed: number;
  color1: HuaweiRgb;
  color2: HuaweiRgb;
  color3: HuaweiRgb;
  flags: number;
  /** Turns `WAVE` into a single-colour flow. */
  singleColor: boolean;
}

export function huaweiLightingRequest(reportId: number): Uint8Array {
  return huaweiReadRequest(reportId, HUAWEI_COMMANDS.LIGHTING);
}

export function huaweiDecodeLighting(reply: Uint8Array): HuaweiLighting {
  huaweiCheckRead(reply);
  if (reply[2] !== HUAWEI_COMMANDS.LIGHTING || reply.length < 20) throw new Error("Truncated HUAWEI lighting reply.");
  const rgb = (offset: number): HuaweiRgb => [reply[offset], reply[offset + 1], reply[offset + 2]];
  return {
    effect: reply[5],
    brightness: reply[6],
    speed: reply[7],
    color1: rgb(9),
    color2: rgb(12),
    color3: rgb(15),
    flags: reply[18],
    singleColor: reply[19] === 1,
  };
}

export function huaweiOutlineEnabled(flags: number, connectionType: 0 | 1 | 2): boolean {
  return (flags & (connectionType === 0 ? 0x20 : 0x02)) !== 0;
}

export function huaweiWriteLightingRequest(reportId: number, lighting: HuaweiLighting): Uint8Array {
  const rgb = (color: HuaweiRgb, name: string): number[] => color.map((channel) => byte(channel, name));
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.LIGHTING_WRITE, [
    byte(lighting.effect, "Lighting effect", HUAWEI_EFFECTS.OFF),
    byte(lighting.brightness, "Brightness", HUAWEI_BRIGHTNESS_MAX),
    byte(lighting.speed, "Lighting speed", HUAWEI_SPEED_MAX),
    0,
    ...rgb(lighting.color1, "Colour 1"),
    ...rgb(lighting.color2, "Colour 2"),
    ...rgb(lighting.color3, "Colour 3"),
    byte(lighting.flags, "Lighting flags"),
    lighting.singleColor ? 1 : 0,
  ]);
}

export function huaweiRgbToHex(color: HuaweiRgb): string {
  return `#${color.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function huaweiHexToRgb(hex: string): HuaweiRgb {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) throw new RangeError(`Not a #rrggbb colour: ${hex}`);
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/* Buttons */

export const HUAWEI_BUTTONS = ["Left", "Right", "Middle", "Back", "Forward", "DPI up", "DPI down"] as const;
export type HuaweiButton = (typeof HUAWEI_BUTTONS)[number];

// Action bytes 1 to 13 select an onboard macro slot.
export const HUAWEI_BUTTON_ACTIONS = {
  MOUSE: 0x40,
  DPI_UP: 0x42,
  DPI_DOWN: 0x43,
  DEFAULT: 0xff,
} as const;

export const HUAWEI_MACRO_SLOT_MAX = 13;

export const HUAWEI_MOUSE_FUNCTIONS = {
  "Left click": 1,
  "Right click": 2,
  "Middle click": 3,
  Back: 4,
  Forward: 5,
  "DPI up": 6,
  "DPI down": 7,
} as const;
export type HuaweiMouseFunction = keyof typeof HUAWEI_MOUSE_FUNCTIONS;

export const HUAWEI_DEFAULT_FUNCTIONS: Readonly<Record<HuaweiButton, HuaweiMouseFunction>> = {
  Left: "Left click",
  Right: "Right click",
  Middle: "Middle click",
  Back: "Back",
  Forward: "Forward",
  "DPI up": "DPI up",
  "DPI down": "DPI down",
};

export interface HuaweiButtonAssignment {
  action: number;
  key: number;
  /** Null when a short Bluetooth report cut the reply off before this button. */
  parameters: [number, number, number] | null;
}

export function huaweiButtonsRequest(reportId: number): Uint8Array {
  return huaweiReadRequest(reportId, HUAWEI_COMMANDS.BUTTONS);
}

export function huaweiButtonParametersRequest(reportId: number): Uint8Array {
  return huaweiReadRequest(reportId, HUAWEI_COMMANDS.BUTTON_PARAMETERS);
}

export function huaweiDecodeButtons(buttons: Uint8Array, parameters: Uint8Array | null): HuaweiButtonAssignment[] {
  huaweiCheckRead(buttons);
  if (buttons[2] !== HUAWEI_COMMANDS.BUTTONS || buttons.length < 19) throw new Error("Truncated HUAWEI button reply.");
  if (parameters) {
    huaweiCheckRead(parameters);
    if (parameters[2] !== HUAWEI_COMMANDS.BUTTON_PARAMETERS) throw new Error("Not a HUAWEI button parameter reply.");
  }
  return HUAWEI_BUTTONS.map((_, index) => {
    const at = 5 + index * 3;
    return {
      action: buttons[5 + index],
      key: buttons[12 + index],
      parameters: parameters && parameters.length >= at + 3 ? [parameters[at], parameters[at + 1], parameters[at + 2]] : null,
    };
  });
}

export function huaweiAssignmentFunction(button: HuaweiButton, assignment: HuaweiButtonAssignment): HuaweiMouseFunction | null {
  switch (assignment.action) {
    case HUAWEI_BUTTON_ACTIONS.DEFAULT:
      return HUAWEI_DEFAULT_FUNCTIONS[button];
    case HUAWEI_BUTTON_ACTIONS.DPI_UP:
      return "DPI up";
    case HUAWEI_BUTTON_ACTIONS.DPI_DOWN:
      return "DPI down";
    case HUAWEI_BUTTON_ACTIONS.MOUSE: {
      const code = assignment.parameters?.[1];
      return (Object.entries(HUAWEI_MOUSE_FUNCTIONS) as [HuaweiMouseFunction, number][]).find(([, value]) => value === code)?.[0] ?? null;
    }
    default:
      return null;
  }
}

export function huaweiAssignmentLabel(button: HuaweiButton, assignment: HuaweiButtonAssignment): string {
  const fn = huaweiAssignmentFunction(button, assignment);
  if (fn) return fn;
  if (assignment.action >= 1 && assignment.action <= HUAWEI_MACRO_SLOT_MAX) return `Macro ${assignment.action}`;
  return `Unknown (0x${assignment.action.toString(16).padStart(2, "0")})`;
}

function buttonNumber(button: HuaweiButton): number {
  const index = HUAWEI_BUTTONS.indexOf(button);
  if (index < 0) throw new RangeError(`Unknown HUAWEI button: ${button}`);
  return index + 1;
}

export function huaweiResetButtonRequest(reportId: number, button: HuaweiButton): Uint8Array {
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.BUTTON_WRITE, [buttonNumber(button), HUAWEI_BUTTON_ACTIONS.DEFAULT, 0, 0, 0, 0, 0]);
}

/** A button given its own factory function is reset, as the vendor app does. */
export function huaweiWriteButtonRequest(reportId: number, button: HuaweiButton, fn: HuaweiMouseFunction): Uint8Array {
  const code = HUAWEI_MOUSE_FUNCTIONS[fn];
  if (code === undefined) throw new RangeError(`Unknown HUAWEI mouse function: ${fn}`);
  if (HUAWEI_DEFAULT_FUNCTIONS[button] === fn) return huaweiResetButtonRequest(reportId, button);
  const action = fn === "DPI up" ? HUAWEI_BUTTON_ACTIONS.DPI_UP : fn === "DPI down" ? HUAWEI_BUTTON_ACTIONS.DPI_DOWN : HUAWEI_BUTTON_ACTIONS.MOUSE;
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.BUTTON_WRITE, [buttonNumber(button), action, 0, 0, 0, code, 0]);
}

/* Saving and resets */

export interface HuaweiStoreGroups {
  /** DPI and polling rate. */
  settings?: boolean;
  lighting?: boolean;
  buttons?: boolean;
}

/** Saves the changed groups to the mouse's memory. */
export function huaweiStoreRequest(reportId: number, productId: number, groups: HuaweiStoreGroups): Uint8Array {
  byte(productId, "Product ID", 0xffff);
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.STORE, [
    productId & 0xff,
    productId >> 8,
    groups.settings ? 1 : 0,
    groups.lighting ? 1 : 0,
    groups.buttons ? 1 : 0,
    0,
    0,
  ]);
}

/** State after a factory reset, read back on hardware. */
export const HUAWEI_FACTORY_STATE = {
  pollingRateHz: 1000,
  activeDpiStage: 2,
  dpiStages: [400, 800, 1600, 3200, 7600],
  effect: HUAWEI_EFFECTS.COLORFUL_LOOP,
  brightness: 100,
  speed: 2,
  color: [0x00, 0x5a, 0xff],
  outline: true,
} as const;

export function huaweiFactoryResetRequest(reportId: number): Uint8Array {
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.FACTORY_RESET, HUAWEI_RESET_KEY);
}

export function huaweiResetPartRequest(reportId: number, part: number): Uint8Array {
  return huaweiWriteRequest(reportId, HUAWEI_COMMANDS.RESET_PART, [byte(part, "Reset part", 3), ...HUAWEI_RESET_KEY]);
}
