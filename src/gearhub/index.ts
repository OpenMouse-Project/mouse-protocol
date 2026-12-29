/**
 * GearHub-V5 codec — the transport-independent half of support for the
 * MicLink/mlzn ODM platform on VID 0x3151 (qmk.top's "GearHub-V5" web tool).
 *
 * This layer knows packet shapes, command ids, the Bit7 checksum, the report-
 * rate table, and the device catalog. It knows nothing about WebHID or the
 * 2.4 GHz relay — that lives in `src/drivers/gearhub/hid.ts`.
 *
 * VID 0x3151 belongs to the ODM, not to any one brand: several unrelated
 * makers ship on it. A GearHub-V5 mouse is identified by the GET_USB_VERSION
 * *device id* (the same key GearHub's own bundle looks its model table up by),
 * never by product id — the receiver's VID:PID is shared. The product id only
 * settles transport (2.4 GHz receiver, direct cable, or Bluetooth).
 *
 * Everything here was read out of GearHub-V5's own JS bundle and confirmed
 * byte for byte on hardware: a Lingbao M5 Pro (PAW3395, device id 2285) and an
 * Attack Shark R2 (PAW3950, device id 1893), both on the 2.4 GHz receiver
 * (0x3151:0x402D), Windows 11.
 */

export const GEARHUB_VENDOR_ID = 0x3151;
export const GEARHUB_REPORT_ID = 0x00;
export const GEARHUB_REPORT_SIZE = 64;
export const GEARHUB_CMD_SIZE = 9;

/** AJ179 PRO Bluetooth vendor collection and report framing. */
export const GEARHUB_BLUETOOTH_USAGE_PAGE = 0xff55;
export const GEARHUB_BLUETOOTH_USAGE = 0x0202;
export const GEARHUB_BLUETOOTH_REPORT_ID = 6;
export const GEARHUB_BLUETOOTH_REPORT_SIZE = 65;
export const GEARHUB_BLUETOOTH_ENVELOPE = 0x55;
export const GEARHUB_BLUETOOTH_BATTERY = 0x77;
export const GEARHUB_BLUETOOTH_SLEEPING = 0x88;

/** Wrap an already-checksummed USB block; WebHID supplies report id separately. */
export function gearHubBluetoothPacket(encoded: Uint8Array): Uint8Array<ArrayBuffer> {
  if (encoded.length > GEARHUB_REPORT_SIZE) {
    throw new Error(`GearHub Bluetooth command exceeds ${GEARHUB_REPORT_SIZE} bytes.`);
  }
  const packet = new Uint8Array(GEARHUB_BLUETOOTH_REPORT_SIZE);
  packet[0] = GEARHUB_BLUETOOTH_ENVELOPE;
  packet.set(encoded, 1);
  return packet;
}

/** DPI stages the report layout has room for. */
export const GEARHUB_MAX_DPI_STAGES = 8;

/**
 * Mouse-class command ids. GearHub groups settings into two 64-byte "option
 * param" blocks that are read whole and written back whole:
 *
 *   OPTIONPARAM1 (GET 0xD4 / SET 0x54) — the DPI stage table.
 *   OPTIONPARAM0 (GET 0xD3 / SET 0x53) — report rate (byte 9), debounce
 *     (byte 10), lift-off / "silent height" (byte 52), sleep, sensitivity.
 *
 * There is no standalone GET/SET report-rate command — an earlier version of
 * this driver used one (0x83 / 0x03) and the firmware silently ignored it.
 */
export const CMD = {
  GET_FIRMWARE: 0x80,
  GET_USB_VERSION: 0x8f,
  GET_OPTIONPARAM0: 0xd3,
  SET_OPTIONPARAM0: 0x53,
  GET_DPI: 0xd4, // GET_OPTIONPARAM1
  SET_DPI: 0x54, // SET_OPTIONPARAM1
  GET_KEYMATRIX: 0xd0, // [0xD0, profile] -> 14 slots x 4-byte action, in one reply
  SET_KEYMATRIX: 0x50, // [0x50, profile, slot, 0,0,0,0,0, d0,d1,d2,d3] -> one button
} as const;

/**
 * Receiver-level relay commands. Raw — the Bit7 checksum is NOT applied to
 * these. The relay sequencing itself is the driver's job.
 */
export const DONGLE_CMD = {
  SELECT_TARGET: 0xf6,
  GET_STATUS: 0xf7,
  NOTICE_READ: 0xfc,
} as const;

export const TARGET_MOUSE = 0x05;

/**
 * OPTIONPARAM0 report-rate field (byte 9) encoding, from GearHub's
 * `___utils_reportRateToNum` / `___utils_numToReportRate`. NOT a plain 0..6
 * index — a bitmask-style code. Verified on hardware: an R2 at 1000 Hz read
 * back code 1, and writing code 129 set it to 8000 Hz.
 */
export const REPORT_RATE_ENCODE: Record<number, number> = {
  8000: 129,
  4000: 130,
  2000: 132,
  1000: 1,
  500: 2,
  250: 4,
  125: 8,
};

export const REPORT_RATE_DECODE: Record<number, number> = Object.fromEntries(
  Object.entries(REPORT_RATE_ENCODE).map(([hz, code]) => [code, Number(hz)]),
);

/** Every rate the codec can express, ascending. */
export const GEARHUB_RATES = Object.keys(REPORT_RATE_ENCODE)
  .map(Number)
  .sort((a, b) => a - b);

/**
 * OPTIONPARAM0 byte offsets (GET reply layout == SET payload layout), from
 * GearHub's `___getMouseOption0` / `___cmdSetMouseOption0`.
 */
export const OPT0_REPORT_RATE = 9;
export const OPT0_DEBOUNCE = 10;
/** 16-bit LE flags word. Bit 2 is ripple correction ("wave repair"). */
export const OPT0_FLAGS = 12;
export const OPT0_FLAG_RIPPLE = 1 << 2;
/** LE16 idle-before-standby, in seconds. GearHub exposes a per-link timer. */
export const OPT0_SLEEP_BT = 40;
export const OPT0_SLEEP_24G = 44;
/** Straight-line / angle-snapping correction ("line repair"): 0 or 1. */
export const OPT0_STRAIGHT_CORRECTION = 53;
/** Lift-off / "silent height": an index into the sensor's lift-off list. */
export const OPT0_SILENT_HEIGHT = 52;

/** GearHub's Debounce slider runs 1-10 (ms). */
export const GEARHUB_DEBOUNCE_MAX_MS = 10;

/**
 * Standby-time stops offered to the UI, in seconds; 0 = never sleep. GearHub
 * itself takes a free-form seconds value — this is the discrete set the
 * OpenMouse sleep card renders, chosen to cover the useful range.
 */
export const GEARHUB_SLEEP_OPTIONS = [0, 15, 30, 60, 120, 300];

/** DPI table (OPTIONPARAM1) byte offsets, confirmed on hardware:
 *   [2] active stage index, [3] stage count,
 *   [8 + i*2] X as LE uint16, [24 + i*2] Y as LE uint16,
 *   [40 + i*3] that stage's indicator colour as r, g, b. */
export const DPI_X_OFFSET = 8;
export const DPI_Y_OFFSET = 24;
export const DPI_RGB_OFFSET = 40;

export type LiftOffLevel = "Low" | "Medium" | "High";

/**
 * Lift-off stops per sensor, ordered by the OPTIONPARAM0 byte-52 index
 * (ascending height). Derived from GearHub's `getLiftOffDistance()`:
 * PAW3950/3955 offer 0.7 / 1 / 2 mm; PAW3395 offers 1 / 2 mm.
 */
export const GEARHUB_LIFT_OFF_LEVELS: Record<string, readonly LiftOffLevel[]> = {
  "PixArt PAW3950": ["Low", "Medium", "High"],
  "PixArt PAW3955": ["Low", "Medium", "High"],
  "PixArt PAW3395": ["Low", "High"],
  // Unidentified GearHub-V5 device: offer the common three stops. The
  // firmware clamps the index if its sensor only has two.
  "PixArt (GearHub-V5)": ["Low", "Medium", "High"],
};

// ── Button remapping (keymatrix) ───────────────────────────────────────────

/**
 * The GET_KEYMATRIX reply is 14 slots of 4 bytes. These are the slots that map
 * to a physical R2 button, in the order OpenMouse shows them. Verified on
 * hardware: slots 0-4 hold Left/Right/Middle/Back/Forward by default, slot 5
 * holds DPI Loop (the bottom DPI button).
 */
export interface GearHubButton {
  /** Name shown in the remapper. */
  name: string;
  /** Slot index into the keymatrix (also the SET_KEYMATRIX button arg). */
  slot: number;
}

export const GEARHUB_BUTTONS: readonly GearHubButton[] = [
  { name: "Left", slot: 0 },
  { name: "Right", slot: 1 },
  { name: "Middle", slot: 2 },
  { name: "Back", slot: 3 },
  { name: "Forward", slot: 4 },
  { name: "DPI", slot: 5 },
];

/**
 * Assignable actions, label → 4-byte matrix value, from GearHub's `ia` table.
 * Mouse functions only (no keyboard keys, combos or macros — OpenMouse's
 * generic remapper is a single-choice dropdown). Left…Forward and DPI Loop
 * were confirmed on hardware; DPI ± come straight from the bundle.
 */
export const GEARHUB_BUTTON_ACTIONS: ReadonlyArray<
  readonly [string, readonly [number, number, number, number]]
> = [
  ["Left Click", [1, 0, 0xf0, 0]],
  ["Right Click", [1, 0, 0xf1, 0]],
  ["Middle Click", [1, 0, 0xf2, 0]],
  ["Back", [1, 0, 0xf3, 0]],
  ["Forward", [1, 0, 0xf4, 0]],
  ["DPI Loop", [20, 0, 0, 0]],
  ["DPI +", [20, 0, 1, 0]],
  ["DPI -", [0, 2, 0, 20]],
  ["Disabled", [0, 0, 0, 0]],
];

/** Decode a 4-byte slot to an action label; "Custom" for anything else
 *  (a keyboard key / macro set in GearHub — left untouched). */
export function decodeButtonAction(bytes: readonly number[]): string {
  for (const [label, value] of GEARHUB_BUTTON_ACTIONS) {
    if (value.every((b, i) => b === bytes[i])) return label;
  }
  return "Custom";
}

/** Encode an action label to its 4-byte slot value, or null if unknown. */
export function encodeButtonAction(
  label: string,
): readonly [number, number, number, number] | null {
  return GEARHUB_BUTTON_ACTIONS.find(([l]) => l === label)?.[1] ?? null;
}

/** Pad to 9 bytes and stamp the Bit7 checksum into byte 7. */
export function encodeCommand(bytes: readonly number[]): Uint8Array {
  const out = new Uint8Array(Math.max(GEARHUB_CMD_SIZE, bytes.length));
  out.set(bytes);
  let sum = 0;
  for (let i = 0; i < 7; i++) sum = (sum + out[i]) & 0xff;
  out[7] = (255 - sum) & 0xff;
  return out;
}

// ── Transport catalog ──────────────────────────────────────────────────────

/** What a product id settles on its own: how the mouse is reached. */
export interface GearHubTransport {
  transport: "dongle" | "direct" | "bluetooth";
  /** Polling ceiling this link imposes regardless of the sensor. */
  wiredPollingCeilingHz?: number;
}

/**
 * Product ids on VID 0x3151 for this family, and the only thing the id itself
 * settles: transport. The M5 Pro presents the 2.4 GHz receiver (0x402D) and,
 * by cable, the mouse directly (0x4026).
 *
 * AJ179 PRO Bluetooth is PID 0x402C, usage page 0xFF55, usage 0x0202.
 * Its report-6 output/input transport wraps the same blocks in byte 0x55.
 * Other Bluetooth product ids are not claimed without hardware evidence.
 */
export const GEARHUB_PRODUCTS: ReadonlyMap<number, GearHubTransport> = new Map([
  [0x402d, { transport: "dongle" }],
  [0x5007, { transport: "dongle" }],
  [0x4026, { transport: "direct", wiredPollingCeilingHz: 1000 }],
  [0x402c, { transport: "bluetooth" }],
]);

export interface GearHubRy6601Transport {
  transport: "dongle" | "direct" | "bluetooth";
  maxPollingHz: number;
}

/**
 * Verified RY6601 transport product ids on VID 0x3151:
 * - 0x5043: USB cable (1000 Hz, 0xFFFF:0x0002 feature report)
 * - 0x5045: 2.4 GHz receiver (1000 Hz, 0xFFFF:0x0002 feature report relay)
 * - 0x503C: Bluetooth (0xFF55:0x0202, report ID 6, 65-byte input/output)
 */
export const GEARHUB_RY6601_PRODUCTS: ReadonlyMap<number, GearHubRy6601Transport> = new Map([
  [0x5043, { transport: "direct", maxPollingHz: 1000 }],
  [0x5045, { transport: "dongle", maxPollingHz: 1000 }],
  [0x503c, { transport: "bluetooth", maxPollingHz: 1000 }],
]);

// ── Device catalog (by GET_USB_VERSION device id) ──────────────────────────

/**
 * Per-model identity, keyed by the GET_USB_VERSION device id. The receiver's
 * VID:PID is shared across GearHub-V5 mice, so it cannot carry any of this —
 * only the device id can. `brand` names the maker that ships this id.
 */
export interface GearHubProfile {
  deviceId: number;
  brand: "Lingbao" | "Attack Shark" | "GearHub" | "AJAZZ";
  model: string;
  sensor: string;
  maxPollingHz: number;
  minDpi: number;
  maxDpi: number;
  dpiStep: number;
  /** Physical button slots when they differ from the shared R2 layout. */
  buttons?: readonly GearHubButton[];
  /** GET_DPI includes trailing disabled slots, not just enabled stages. */
  dpiStageCountIsCapacity?: boolean;
  /** Battery percentage is known, but no charging-state field is established. */
  batteryPercentageOnly?: boolean;
}

/**
 * The M5 Pro receiver is an 8K part — GearHub flags 0x402D `reportRate: 8e3`
 * and the mouse answered code 0 (8000 Hz) live. Lingbao's own base-M5-Pro
 * sheet says 1000 Hz, so either it undersells the receiver or the bundle
 * varies; this follows the hardware. Wired mode is capped to 1000 Hz by the
 * `GEARHUB_PRODUCTS` entry, not here.
 */
export const LINGBAO_M5_PRO_PROFILE: GearHubProfile = {
  deviceId: 2285,
  brand: "Lingbao",
  model: "M5 Pro",
  sensor: "PixArt PAW3395",
  maxPollingHz: 8000,
  minDpi: 50,
  maxDpi: 26000,
  dpiStep: 50,
};

/**
 * Attack Shark R2. Same GearHub-V5 platform and VID:PID as the M5 Pro,
 * distinguished only by device id 1893 (Attack Shark's own web driver shows it
 * as `ID1893_v201`). Verified on retail hardware, both over the 2.4 GHz
 * receiver and by cable (PID 0x4026): identity, firmware v2.01, the
 * six-stage DPI table (top stage ~42000), 8000 Hz polling, DPI / lift-off /
 * debounce / correction / sleep read + write, and 6-button remapping.
 *
 * qmk.top's catalog carries three R2 device ids: 1893 and 3009 on the
 * original 0x40xx MCU (PID 0x4026 / 0x402D), and 3016 on the newer 0x50xx
 * RY6601 MCU (PID 0x5043 / 0x5045, handled by `./ry6601.ts` and
 * `GearHubRy6601HidClient`). 1893 and 3009 share this profile; 3016 remains
 * uncatalogued/read-only until verified on hardware.
 */
export const ATTACK_SHARK_R2_PROFILE: GearHubProfile = {
  deviceId: 1893,
  brand: "Attack Shark",
  model: "R2",
  sensor: "PixArt PAW3950",
  maxPollingHz: 8000,
  minDpi: 50,
  maxDpi: 42000,
  dpiStep: 50,
};

/**
 * Attack Shark R3. Same GearHub-V5 platform, VID:PID and block protocol as
 * the R2. qmk.top's catalog carries it under four device ids: 1643 and 3485
 * with the PixArt PAW3395 (26000 DPI), 3309 and 3310 with the PAW3950
 * (42000 DPI). Device id 1643 confirmed from a user diagnostic - firmware
 * v3.00, on 0x3151:0x402D, every relay read (D3/D4/D0/8F/80) answering and
 * a full status; it was falling back to the M5 Pro name only. The other
 * three ids are catalog-derived.
 */
export const ATTACK_SHARK_R3_PROFILE: GearHubProfile = {
  deviceId: 1643,
  brand: "Attack Shark",
  model: "R3",
  sensor: "PixArt PAW3395",
  maxPollingHz: 8000,
  minDpi: 50,
  maxDpi: 26000,
  dpiStep: 50,
};

/** The PixArt PAW3950 R3 revision (device ids 3309 / 3310, catalog-derived). */
export const ATTACK_SHARK_R3_3950_PROFILE: GearHubProfile = {
  ...ATTACK_SHARK_R3_PROFILE,
  deviceId: 3309,
  sensor: "PixArt PAW3950",
  maxDpi: 42000,
};

/**
 * Attack Shark X3 Pro. Same GearHub-V5 platform, VID:PID and block protocol as
 * the R2 / R3. Device id 1660 (0x067C) confirmed from a user diagnostic on
 * 0x3151:0x402D (2.4 GHz receiver) - firmware v3.00, six-stage DPI table,
 * polling up to 8000 Hz, every relay read answering. The PAW3395 sensor and
 * its 26000 DPI ceiling are from the vendor spec, not read from the device.
 */
export const ATTACK_SHARK_X3_PRO_PROFILE: GearHubProfile = {
  deviceId: 1660,
  brand: "Attack Shark",
  model: "X3 Pro",
  sensor: "PixArt PAW3395",
  maxPollingHz: 8000,
  minDpi: 50,
  maxDpi: 26000,
  dpiStep: 50,
};

/** AJ159 Apex, device id 1755 (0x06DB). Verified on 2.4 GHz 8K receiver
 * (0x3151:0x5007) and USB cable (0x3151:0x4026). PixArt PAW3950 (50..42000 DPI,
 * 0.7/1/2 mm lift-off), 8000 Hz receiver polling, swapped Back/Forward slots.
 * See docs/ajazz-aj159-apex.md for measured capabilities and limitations. */
export const AJAZZ_AJ159_APEX_PROFILE: GearHubProfile = {
  deviceId: 1755,
  brand: "AJAZZ",
  model: "AJ159 Apex",
  sensor: "PixArt PAW3950",
  maxPollingHz: 8000,
  minDpi: 50,
  maxDpi: 42000,
  dpiStep: 50,
  buttons: GEARHUB_BUTTONS.map((button) => ({
    ...button,
    slot: button.name === "Back" ? 4 : button.name === "Forward" ? 3 : button.slot,
  })),
  dpiStageCountIsCapacity: true,
  batteryPercentageOnly: true,
};

/** AJ179 PRO, device id 1851. Verified on receiver, USB cable and Bluetooth.
 * Vendor AJAZZ Driver (R) also maps id 1851 to its PAW3395 AJ179 PRO profile.
 * See docs/ajazz-aj179-pro.md for measured capabilities and limitations. */
export const AJAZZ_AJ179_PRO_PROFILE: GearHubProfile = {
  deviceId: 1851,
  brand: "AJAZZ",
  model: "AJ179 PRO",
  sensor: "PixArt PAW3395",
  maxPollingHz: 8000,
  minDpi: 50,
  maxDpi: 26000,
  dpiStep: 50,
  buttons: GEARHUB_BUTTONS.map((button) => ({
    ...button,
    slot: button.name === "Back" ? 4 : button.name === "Forward" ? 3 : button.slot,
  })),
  dpiStageCountIsCapacity: true,
  batteryPercentageOnly: true,
};

export const GEARHUB_DEVICE_PROFILES: ReadonlyMap<number, GearHubProfile> = new Map<
  number,
  GearHubProfile
>([
  [AJAZZ_AJ159_APEX_PROFILE.deviceId, AJAZZ_AJ159_APEX_PROFILE],
  [AJAZZ_AJ179_PRO_PROFILE.deviceId, AJAZZ_AJ179_PRO_PROFILE],
  [LINGBAO_M5_PRO_PROFILE.deviceId, LINGBAO_M5_PRO_PROFILE],
  [ATTACK_SHARK_R2_PROFILE.deviceId, ATTACK_SHARK_R2_PROFILE],
  // A later R2 firmware batch on the same 0x40xx silicon, PID and PAW3950
  // sensor as 1893. Block protocol assumed identical; not hardware-verified.
  [3009, ATTACK_SHARK_R2_PROFILE],
  [ATTACK_SHARK_R3_PROFILE.deviceId, ATTACK_SHARK_R3_PROFILE],
  [3485, ATTACK_SHARK_R3_PROFILE],
  [ATTACK_SHARK_R3_3950_PROFILE.deviceId, ATTACK_SHARK_R3_3950_PROFILE],
  [3310, ATTACK_SHARK_R3_3950_PROFILE],
  [ATTACK_SHARK_X3_PRO_PROFILE.deviceId, ATTACK_SHARK_X3_PRO_PROFILE],
]);

/**
 * Identity for a GearHub-V5 device this driver reached but could not name:
 * GET_USB_VERSION failed, or it answered a device id not in the catalog.
 * Deliberately generic - naming a concrete model here (it used to borrow the
 * M5 Pro's) is a guess that is wrong for every sibling that is not an M5 Pro.
 * The DPI/polling bounds are the platform ceilings so a real device's range
 * is never clamped; the live DPI stages still come from the device's table.
 */
export const GEARHUB_FALLBACK_PROFILE: GearHubProfile = {
  deviceId: 0,
  brand: "GearHub",
  model: "V5 mouse",
  sensor: "PixArt (GearHub-V5)",
  maxPollingHz: 8000,
  minDpi: 50,
  maxDpi: 42000,
  dpiStep: 50,
};

/** Resolve a device id to its profile, or the fallback. */
export function gearHubProfileFor(deviceId: number | null | undefined): GearHubProfile {
  return (deviceId != null && GEARHUB_DEVICE_PROFILES.get(deviceId)) || GEARHUB_FALLBACK_PROFILE;
}

export * from "./sprime.js";
