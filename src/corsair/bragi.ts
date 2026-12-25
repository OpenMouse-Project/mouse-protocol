/**
 * Corsair's "Bragi" protocol (ckb-next's name; OpenRGB calls it Corsair
 * Peripheral V2), spoken by the IRONCLAW RGB WIRELESS, the SCIMITAR RGB ELITE
 * and Corsair's other post-2019 peripherals, over the cable and through
 * SLIPSTREAM receivers.
 *
 * The request layout and the SET ack are confirmed against iCUE in
 * `captures/corsair-ironclaw-rgb-wireless/`. GET replies, the handshake and
 * the polling, brightness and angle-snapping properties were captured from a
 * wired SCIMITAR RGB ELITE in `captures/corsair-scimitar-rgb-elite/`. Property
 * ids not seen in a capture come from ckb-next (`bragi_proto.h`,
 * `bragi_common.c`), OpenRGB (`CorsairPeripheralV2Controller.cpp`) and
 * OpenLinkHub (`ironclawW.go`), which agree with each other.
 *
 * Transport: output reports without a report id on the vendor interface
 * (usage page 0xFF42, interface 1, interrupt endpoints 0x04/0x84). Every
 * request is answered by an input report of the same size on the same
 * interface. The size is 64 bytes on the IRONCLAW and 128 bytes on the
 * SCIMITAR RGB ELITE (its report descriptor declares 128; see the mouse table).
 *
 *   request  [0x08 | slot] [command] [property] [0x00] [value, u16 LE]
 *   reply    [slot]        [command] [status]   [value, LE]
 *
 * Slot 0 is the device on the cable: the mouse when wired, the receiver when
 * wireless. A receiver relays slot n (1–7) to the device paired in that slot.
 * Nothing here transports bytes; the WebHID client lives in
 * `src/drivers/corsair/bragi-hid.ts`.
 */
export const CORSAIR_BRAGI_USAGE_PAGE = 0xff42;
/** The default report size; a mouse whose descriptor says otherwise sets `packetSize` in its table entry. */
export const CORSAIR_BRAGI_PACKET_SIZE = 64;
/** Byte 0 of every request, OR'd with the slot. */
export const CORSAIR_BRAGI_MAGIC = 0x08;
export const CORSAIR_BRAGI_MAX_SLOT = 7;

export const CORSAIR_BRAGI_COMMAND = {
  set: 0x01,
  get: 0x02,
  closeHandle: 0x05,
  writeData: 0x06,
  continueWrite: 0x07,
  readData: 0x08,
  probeHandle: 0x09,
  openHandle: 0x0d,
} as const;

/** Handle slot 0 used for direct RGB frames on resource 0x0001. */
export const CORSAIR_BRAGI_LIGHTING_HANDLE = 0x00;
/** Handle slot used for short onboard resource reads/writes (closed immediately after). */
export const CORSAIR_BRAGI_GENERIC_HANDLE = 0x01;

/** Onboard filesystem resource ids observed on the wired SCIMITAR RGB ELITE. */
export const CORSAIR_BRAGI_RESOURCE = {
  /** Direct software RGB framebuffer (15 bytes planar RRRRR GGGGG BBBBB on SCIMITAR RGB ELITE). */
  directLighting: 0x0001,
  /** Lists the onboard profile resource ids (e.g. 0x0007, 0x0008, 0x0009). */
  profileList: 0x000f,
} as const;

/** Magic u16 LE header of a profile's settings/DPI table resource (e.g. 0x6d9a). */
export const CORSAIR_BRAGI_SETTINGS_MAGIC = 0xd43d;
/** Setting id inside a `0xd43d` profile settings table that pins the side keypad to the profile indicator colour. */
export const CORSAIR_BRAGI_PROFILE_INDICATOR_COLOR_SETTING = 0x0049;
/** Magic u16 LE header of a profile's hardware lighting layer list (e.g. 0x6d99). */
export const CORSAIR_BRAGI_LIGHTING_LIST_MAGIC = 0x6c69;
/** Magic u16 LE header of a hardware Static lighting layer (e.g. 0x6d72). */
export const CORSAIR_BRAGI_LIGHTING_STATIC_MAGIC = 0x207e;
/** Magic u16 LE header of a hardware Spectrum / Rainbow lighting layer (e.g. 0x6d76). */
export const CORSAIR_BRAGI_LIGHTING_SPECTRUM_MAGIC = 0xa402;
/** Supported speed stops for hardware Spectrum cycling (1 = Slow, 2 = Medium, 3 = Fast). */
export const CORSAIR_BRAGI_LIGHTING_SPEEDS = [1, 2, 3] as const;

export interface CorsairBragiLightingZoneDef {
  readonly id: number;
  readonly name: string;
}

/** Physical RGB zones on the wired SCIMITAR RGB ELITE (0x1be3). */
export const CORSAIR_BRAGI_SCIMITAR_ZONES: readonly CorsairBragiLightingZoneDef[] = [
  { id: 0, name: "Logo" },
  { id: 1, name: "Scroll wheel" },
  { id: 2, name: "Front" },
  { id: 3, name: "Side" },
] as const;

export const CORSAIR_BRAGI_PROPERTY = {
  /** 1–7 = 8 ms … 0.125 ms, see `CORSAIR_BRAGI_POLLING_RATES`. */
  pollingRate: 0x01,
  /** Lighting brightness in tenths of a percent, 0–1000 (SCIMITAR RGB ELITE: iCUE's 0/33/66/100 % steps send 0/330/660/1000). */
  brightness: 0x02,
  /** 1 = hardware (onboard settings), 2 = software (iCUE drives the mouse). */
  mode: 0x03,
  /** Lift-off distance: 2 = Low, 3 = Medium, 4 = High (verified on SCIMITAR RGB ELITE fw 1.2.21). */
  liftOffDistance: 0x06,
  /** Angle snapping, 0 = off, 1 = on (SCIMITAR RGB ELITE). */
  angleSnapping: 0x07,
  /** Tenths of a percent, 0–1000. */
  batteryLevel: 0x0f,
  batteryStatus: 0x10,
  vendorId: 0x11,
  productId: 0x12,
  firmware: 0x13,
  /** Enabled onboard DPI stage bitmask (bits 0–4 = stages 1–5; bit 31 = sniper). */
  dpiMask: 0x1f,
  /** Live DPI per axis, plain u16 (no scaling). */
  dpiX: 0x21,
  dpiY: 0x22,
  /**
   * Active onboard DPI stage, 0-based (SCIMITAR RGB ELITE: 0–4, follows the
   * mouse's own DPI button and survives a replug).
   */
  dpiStage: 0x4f,
  /** Receivers only: bit n is set while the device paired in slot n is connected. */
  slots: 0x36,
} as const;

/** Reply byte 2. Names from OpenRGB's `GetErrorString`; ckb-next agrees on 5. */
export const CORSAIR_BRAGI_STATUS = {
  ok: 0x00,
  invalidValue: 0x01,
  failed: 0x03,
  unsupported: 0x05,
} as const;

export const CORSAIR_BRAGI_MODE = {
  hardware: 0x01,
  software: 0x02,
} as const;

/** Polling property value → Hz. ckb-next stores `value - 1` into its 8 ms … 0.125 ms enum. */
export const CORSAIR_BRAGI_POLLING_RATES: ReadonlyMap<number, number> = new Map([
  [1, 125], [2, 250], [3, 500], [4, 1000], [5, 2000], [6, 4000], [7, 8000],
]);

/** iCUE's lighting brightness presets (percent), verified on the SCIMITAR RGB ELITE. */
export const CORSAIR_BRAGI_BRIGHTNESS_LEVELS = [0, 33, 66, 100] as const;

/** Lift-off height values verified on SCIMITAR RGB ELITE fw 1.2.21 (0, 1, 5, 6 return status 1). */
export const CORSAIR_BRAGI_LIFT_OFF_LEVELS = {
  Low: 2,
  Medium: 3,
  High: 4,
} as const;

export type CorsairBragiLiftOffName = keyof typeof CORSAIR_BRAGI_LIFT_OFF_LEVELS;

export type CorsairBragiExtraProperty = "brightness" | "angleSnapping" | "dpiStage" | "liftOffDistance";
export type CorsairBragiWritableProperty = "dpi" | "dpiStageValue" | "brightness" | "angleSnapping" | "liftOffDistance" | "dpiStage" | "lighting";

export interface CorsairBragiProfileHeader {
  activeFlag: number;
  bindingsId: number;
  settingsId: number;
  lightingListId: number;
  name: string;
}

export interface CorsairBragiLightingListEntry {
  flags: number;
  resourceId: number;
}

export type CorsairBragiLightingLayer =
  | { kind: "static"; color: string; opacity: number; zones: number[] }
  | { kind: "spectrum"; speed: number; direction: number; zones: number[] };

/**
 * Where a mouse keeps its DPI stages inside the `0xd43d` profile settings table.
 * Stage `n` has X at `stageXBase + n * stageStride` and, when `stageYBase` is not
 * null, Y at `stageYBase + n * stageStride`. Stage colours are `0x2f + n` and the
 * sniper colour `0x34` on every layout seen so far.
 */
export interface CorsairBragiProfileLayout {
  stageXBase: number;
  stageYBase: number | null;
  stageStride: number;
  sniperX: number;
  sniperY: number | null;
}

/** SCIMITAR RGB ELITE: X/Y pairs from `0x23`, sniper at `0x2d`/`0x2e`. */
export const CORSAIR_BRAGI_DEFAULT_PROFILE_LAYOUT: CorsairBragiProfileLayout = {
  stageXBase: 0x23,
  stageYBase: 0x24,
  stageStride: 2,
  sniperX: 0x2d,
  sniperY: 0x2e,
};

/** SCIMITAR ELITE WIRELESS SE: one value per stage at `0x18`..`0x1c`, sniper at `0x1d`, no separate Y. */
export const CORSAIR_BRAGI_SCIMITAR_SE_PROFILE_LAYOUT: CorsairBragiProfileLayout = {
  stageXBase: 0x18,
  stageYBase: null,
  stageStride: 1,
  sniperX: 0x1d,
  sniperY: null,
};

export interface CorsairBragiDpiStage {
  slot: number;
  x: number;
  y: number;
  color: string;
}

export interface CorsairBragiProfileSettings {
  dpiMask: number;
  stages: CorsairBragiDpiStage[];
  sniper: CorsairBragiDpiStage | null;
  /** Profile indicator / side keypad colour (`0x0049`) in `#rrggbb`, or null when absent. */
  profileIndicatorColor: string | null;
}

export interface CorsairBragiMouse {
  /** Profile header resource to read directly, for a mouse that refuses the 0x000f profile list. */
  profileHeaderId?: number;
  /** Hardware mode refuses SETs, so each write runs between `mode 2` and `mode 1`. */
  writesNeedSoftwareMode?: boolean;
  /** `verifiedWrites` were checked over the cable only; through a receiver the mouse is read-only. */
  writesCableOnly?: boolean;
  name: string;
  dpiMin: number;
  dpiMax: number;
  /**
   * Output/input report size in bytes, from the vendor interface's HID report
   * descriptor. Optional so existing entries stay valid: omitted means
   * `CORSAIR_BRAGI_PACKET_SIZE` (64).
   */
  packetSize?: number;
  /**
   * HID usage of the command collection (the input-only 0xFF42 collection on the
   * same device has a different usage). Left out when the descriptor was not
   * captured, which leaves the picker filter on the usage page alone.
   */
  commandUsage?: number;
  /**
   * Properties beyond the base set that this mouse has been seen to answer a GET
   * for on hardware. Mice without the entry are never asked, so a mouse that
   * refuses them costs no timeouts and the IRONCLAW's request sequence is unchanged.
   */
  extraProperties?: readonly CorsairBragiExtraProperty[];
  /**
   * Settings whose SET + read-back path has been verified on real hardware in
   * hardware mode. Mice without this entry stay read-only so unverified models
   * are never written to.
   */
  verifiedWrites?: readonly CorsairBragiWritableProperty[];
  /**
   * True when the mouse exposes Bragi onboard profile resources
   * (`0x000f` → profile header → `0xd43d` settings / `0x6c69` lighting).
   */
  onboardProfileFs?: boolean;
  /** Where the onboard profile settings keep the DPI stages. Defaults to the SCIMITAR RGB ELITE layout. */
  profileLayout?: CorsairBragiProfileLayout;
  /**
   * How onboard resources must be opened. The SCIMITAR ELITE WIRELESS SE refuses every
   * resource open in hardware mode (status 3), so reads run between `mode 2` and `mode 1`
   * on handle 0, like iCUE does. Absent: handle 1, hardware mode.
   */
  resourceAccess?: { handle: number; softwareMode: boolean };
  /** Physical lighting zones exposed by the mouse's hardware lighting layers. */
  lightingZones?: readonly CorsairBragiLightingZoneDef[];
}

/**
 * Mice by the product id they report over the cable, which is also what a
 * receiver returns for property 0x12 on their slot (ckb-next names receiver
 * children this way). The IRONCLAW's DPI range is from iCUE's slider: the
 * captured values only fit 100–18,000. The SCIMITAR RGB ELITE's range was
 * probed on the mouse: SET 100 and 18,000 are acked ok, 99 and 18,001 get
 * status 1 (invalid value) and leave the old value in place.
 */
export const CORSAIR_BRAGI_MICE: ReadonlyMap<number, CorsairBragiMouse> = new Map([
  /**
   * Checked on the cable, iCUE not running: brightness and the active DPI stage are refused
   * (status 3) in hardware mode, accepted in software mode, and still read back after the
   * return to hardware mode. Live DPI and angle snapping revert on that return, so they stay
   * read-only. The profile list (0x000f) refuses to open (status 3); iCUE reads the profile
   * header at 0x0007 directly, on handle 0 in software mode, and saves a DPI stage by writing
   * the settings table and then the header with its revision raised, on handle 1. That save
   * was replayed without iCUE and survived a replug. No write has been tried through a receiver.
   */
  [0x1b4c, {
    name: "IRONCLAW RGB WIRELESS",
    dpiMin: 100,
    dpiMax: 18_000,
    extraProperties: ["brightness", "dpiStage"],
    verifiedWrites: ["brightness", "dpiStage", "dpiStageValue"],
    onboardProfileFs: true,
    profileHeaderId: 0x0007,
    resourceAccess: { handle: 0, softwareMode: true },
    writesNeedSoftwareMode: true,
    writesCableOnly: true,
  }],
  [0x1be3, {
    name: "SCIMITAR RGB ELITE",
    dpiMin: 100,
    dpiMax: 18_000,
    packetSize: 128,
    commandUsage: 0x01,
    extraProperties: ["brightness", "angleSnapping", "dpiStage", "liftOffDistance"],
    verifiedWrites: ["dpi", "brightness", "angleSnapping", "liftOffDistance", "dpiStage", "lighting"],
    onboardProfileFs: true,
    lightingZones: CORSAIR_BRAGI_SCIMITAR_ZONES,
  }],
  /**
   * Read-only. On the cable and through the receiver it answers the same GETs with the
   * same values: product id, firmware, mode, polling rate, battery, lighting brightness,
   * lift-off, angle snapping and the active DPI stage (see
   * `captures/corsair-scimitar-elite-wireless-se/`). It does not answer 0x1f, 0x21 or 0x22,
   * so live DPI is not read; the stage values are probably in the onboard profile. The
   * meanings of brightness, lift-off, angle snapping and the stage index are taken from the
   * SCIMITAR RGB ELITE and were not compared with iCUE. No SET has been sent. The report
   * size (64) and command usage (0x01) are from the vendor interface's descriptor. The DPI
   * range is the spec sheet's and is unused while the entry has no `verifiedWrites`.
   */
  [0x2b22, {
    name: "SCIMITAR ELITE WIRELESS SE",
    dpiMin: 100,
    dpiMax: 33_000,
    commandUsage: 0x01,
    extraProperties: ["brightness", "angleSnapping", "dpiStage", "liftOffDistance"],
    onboardProfileFs: true,
    profileLayout: CORSAIR_BRAGI_SCIMITAR_SE_PROFILE_LAYOUT,
    resourceAccess: { handle: 0, softwareMode: true },
  }],
]);

/**
 * Receivers that relay to paired slots. 0x1bdc carried the ticket-0159
 * capture; 0x1b66 is the IRONCLAW's stock receiver in ckb-next (`usb.h`).
 * 0x2b00 is the receiver that ships with the SCIMITAR ELITE WIRELESS SE. WebHID
 * lists two 0xFF42 collections on it, usage 0x01 (commands) and 0x02 (input only), like the
 * mouse's. On hardware the driver read the paired mouse in slot 1 through it (product id,
 * firmware, mode, battery). Whether its 0x36 slot mask answers has not been seen.
 */
export const CORSAIR_BRAGI_RECEIVERS: ReadonlyMap<number, string> = new Map([
  [0x1b66, "IRONCLAW RGB WIRELESS receiver"],
  [0x1bdc, "SLIPSTREAM WIRELESS USB Receiver"],
  [0x2b00, "SLIPSTREAM WIRELESS USB Receiver"],
]);

export const CORSAIR_BRAGI_PRODUCT_IDS: readonly number[] = [...CORSAIR_BRAGI_MICE.keys(), ...CORSAIR_BRAGI_RECEIVERS.keys()];

export interface CorsairBragiReply {
  slot: number;
  command: number;
  status: number;
  /** Bytes 3–6 little-endian; a property uses as many of them as it needs. */
  value: number;
}

/** A zero-padded request of `size` bytes (a mouse's `packetSize`). */
export function corsairBragiPacketOfSize(size: number, slot: number, command: number, property: number, ...value: number[]): Uint8Array {
  if (!Number.isInteger(slot) || slot < 0 || slot > CORSAIR_BRAGI_MAX_SLOT) {
    throw new Error(`Corsair Bragi slot must be 0–${CORSAIR_BRAGI_MAX_SLOT}.`);
  }
  if (!Number.isInteger(size) || size < 4 + value.length) throw new Error("Corsair Bragi packet size is too small for the request.");
  const packet = new Uint8Array(size);
  packet.set([CORSAIR_BRAGI_MAGIC | slot, command, property, 0x00, ...value]);
  return packet;
}

/** A zero-padded 64-byte request. */
export function corsairBragiPacket(slot: number, command: number, property: number, ...value: number[]): Uint8Array {
  return corsairBragiPacketOfSize(CORSAIR_BRAGI_PACKET_SIZE, slot, command, property, ...value);
}

/** The Bragi polling property value for a rate in Hz, or null when the table has none. */
function pollingValue(hz: number): number | null {
  for (const [value, rate] of CORSAIR_BRAGI_POLLING_RATES) if (rate === hz) return value;
  return null;
}

/**
 * Request encoders. `size` is the mouse's `packetSize` (default 64); pass 128 for the
 * SCIMITAR RGB ELITE. Only properties listed in a mouse's `verifiedWrites` are sent
 * by the driver; all SET layouts are tested against captures.
 */
export const corsairBragiEncode = {
  get: (slot: number, property: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array =>
    corsairBragiPacketOfSize(size, slot, CORSAIR_BRAGI_COMMAND.get, property),
  /**
   * One DPI axis. iCUE sends X then Y on every change and gets a bare ack
   * (`01 01 00`) for each. The mouse itself rejects values outside its range
   * with status 1 (SCIMITAR RGB ELITE: below 100 or above 18,000).
   * The write is live and volatile: the SCIMITAR RGB ELITE forgets it on a replug.
   */
  setDpi: (slot: number, axis: "x" | "y", dpi: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array => {
    if (!Number.isInteger(dpi) || dpi < 1 || dpi > 0xffff) throw new Error("Corsair Bragi DPI must be an integer from 1 to 65535.");
    const property = axis === "x" ? CORSAIR_BRAGI_PROPERTY.dpiX : CORSAIR_BRAGI_PROPERTY.dpiY;
    return corsairBragiPacketOfSize(size, slot, CORSAIR_BRAGI_COMMAND.set, property, dpi & 0xff, dpi >> 8);
  },
  /**
   * Polling rate in Hz. The SCIMITAR RGB ELITE stores it and re-enumerates on USB
   * right after the ack, so the read-back must wait for the device to return.
   */
  setPollingRate: (slot: number, hz: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array => {
    const value = pollingValue(hz);
    if (value === null) throw new Error(`Corsair Bragi has no polling value for ${hz} Hz.`);
    return corsairBragiPacketOfSize(size, slot, CORSAIR_BRAGI_COMMAND.set, CORSAIR_BRAGI_PROPERTY.pollingRate, value, 0x00);
  },
  /** Lighting brightness as a percentage, sent in tenths of a percent. Stored by the SCIMITAR RGB ELITE. */
  setBrightness: (slot: number, percent: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array => {
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error("Corsair Bragi brightness must be 0–100 %.");
    const value = Math.round(percent * 10);
    return corsairBragiPacketOfSize(size, slot, CORSAIR_BRAGI_COMMAND.set, CORSAIR_BRAGI_PROPERTY.brightness, value & 0xff, value >> 8);
  },
  /** Angle snapping on or off. Stored by the SCIMITAR RGB ELITE. */
  setAngleSnapping: (slot: number, enabled: boolean, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array =>
    corsairBragiPacketOfSize(size, slot, CORSAIR_BRAGI_COMMAND.set, CORSAIR_BRAGI_PROPERTY.angleSnapping, enabled ? 1 : 0, 0x00),
  /** Lift-off distance (`Low` = 2, `Medium` = 3, `High` = 4). Verified on SCIMITAR RGB ELITE fw 1.2.21. */
  setLiftOffDistance: (slot: number, level: CorsairBragiLiftOffName, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array => {
    const raw = Object.hasOwn(CORSAIR_BRAGI_LIFT_OFF_LEVELS, level) ? CORSAIR_BRAGI_LIFT_OFF_LEVELS[level] : undefined;
    if (raw !== 2 && raw !== 3 && raw !== 4) throw new Error(`Corsair Bragi lift-off distance must be Low, Medium, or High.`);
    return corsairBragiPacketOfSize(size, slot, CORSAIR_BRAGI_COMMAND.set, CORSAIR_BRAGI_PROPERTY.liftOffDistance, raw, 0x00);
  },
  /** Active onboard DPI stage index (0-based; 0–4 on SCIMITAR RGB ELITE). */
  setDpiStage: (slot: number, stage: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array => {
    if (!Number.isInteger(stage) || stage < 0 || stage > 0xff) throw new Error("Corsair Bragi DPI stage must be 0–255.");
    return corsairBragiPacketOfSize(size, slot, CORSAIR_BRAGI_COMMAND.set, CORSAIR_BRAGI_PROPERTY.dpiStage, stage, 0x00);
  },
  /** Operating mode (`1` = hardware, `2` = software). Used briefly (`2 → 1`) to reload edited onboard lighting. */
  setMode: (slot: number, mode: 1 | 2, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array =>
    corsairBragiPacketOfSize(size, slot, CORSAIR_BRAGI_COMMAND.set, CORSAIR_BRAGI_PROPERTY.mode, mode, 0x00),
  /** Open a Bragi filesystem handle on `resourceId` (u16 LE). */
  openHandle: (slot: number, handle: number, resourceId: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array =>
    corsairBragiHandlePacket(size, slot, CORSAIR_BRAGI_COMMAND.openHandle, handle, resourceId & 0xff, (resourceId >> 8) & 0xff),
  /** Query the byte length of an open handle. */
  probeHandle: (slot: number, handle: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array =>
    corsairBragiHandlePacket(size, slot, CORSAIR_BRAGI_COMMAND.probeHandle, handle),
  /** Read the next payload chunk from an open handle. */
  readHandle: (slot: number, handle: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array =>
    corsairBragiHandlePacket(size, slot, CORSAIR_BRAGI_COMMAND.readData, handle),
  /**
   * Encodes a complete write to an open Bragi handle: one `0x06` packet carrying
   * the u32 LE total length + first chunk, followed by `0x07` continue packets
   * when `data` exceeds `size - 7` bytes.
   */
  writeHandle: (slot: number, handle: number, data: Uint8Array, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array[] => {
    if (!Number.isInteger(slot) || slot < 0 || slot > CORSAIR_BRAGI_MAX_SLOT) {
      throw new Error(`Corsair Bragi slot must be 0–${CORSAIR_BRAGI_MAX_SLOT}.`);
    }
    if (!Number.isInteger(size) || size < 8) throw new Error("Corsair Bragi packet size must be at least 8 bytes.");
    const firstCap = size - 7;
    const contCap = size - 3;
    const packets: Uint8Array[] = [];
    const first = new Uint8Array(size);
    const len = data.length;
    first.set([
      CORSAIR_BRAGI_MAGIC | slot,
      CORSAIR_BRAGI_COMMAND.writeData,
      handle,
      len & 0xff,
      (len >> 8) & 0xff,
      (len >> 16) & 0xff,
      (len >>> 24) & 0xff,
    ]);
    const firstChunk = data.subarray(0, firstCap);
    first.set(firstChunk, 7);
    packets.push(first);
    for (let offset = firstChunk.length; offset < data.length; offset += contCap) {
      const next = new Uint8Array(size);
      next.set([CORSAIR_BRAGI_MAGIC | slot, CORSAIR_BRAGI_COMMAND.continueWrite, handle]);
      next.set(data.subarray(offset, offset + contCap), 3);
      packets.push(next);
    }
    return packets;
  },
  /** A copy of a `0xd43d` settings table with the given setting ids set to `value`. Throws if one is absent. */
  profileSettingValues: (data: Uint8Array, ids: readonly number[], value: number): Uint8Array => {
    const next = new Uint8Array(data);
    const view = new DataView(next.buffer);
    if (data.length < 4 || view.getUint16(0, true) !== CORSAIR_BRAGI_SETTINGS_MAGIC) {
      throw new Error("Not a Corsair Bragi settings table.");
    }
    const count = view.getUint16(2, true);
    for (const id of ids) {
      let found = false;
      for (let i = 0; i < count && 4 + (i + 1) * 6 <= data.length; i += 1) {
        if (view.getUint16(4 + i * 6, true) !== id) continue;
        view.setUint32(4 + i * 6 + 2, value, true);
        found = true;
      }
      if (!found) throw new Error(`Corsair Bragi settings table has no setting 0x${id.toString(16)}.`);
    }
    return next;
  },
  /** A copy of a profile header with its revision (u16 at offset 2) raised by one, skipping 0. */
  nextProfileRevision: (header: Uint8Array): Uint8Array => {
    if (header.length < 4) throw new Error("Corsair Bragi profile header is too short.");
    const next = new Uint8Array(header);
    const view = new DataView(next.buffer);
    view.setUint16(2, (view.getUint16(2, true) % 0xffff) + 1, true);
    return next;
  },
  /** Close an open handle (`[0x08 | slot, 0x05, 0x01, handle]`). */
  closeHandle: (slot: number, handle: number, size = CORSAIR_BRAGI_PACKET_SIZE): Uint8Array =>
    corsairBragiHandlePacket(size, slot, CORSAIR_BRAGI_COMMAND.closeHandle, 0x01, handle),
  /**
   * Encodes an onboard hardware lighting layer resource (`0x207e` Static or
   * `0xa402` Spectrum). Static colours are stored as `B, G, R` on the wire
   * (verified on SCIMITAR RGB ELITE fw 1.2.21).
   */
  lightingLayer: (layer: CorsairBragiLightingLayer): Uint8Array => {
    const zones = layer.zones.filter((id, idx, arr) => Number.isInteger(id) && id >= 0 && id <= 0xff && arr.indexOf(id) === idx);
    if (zones.length > 0xff) throw new Error("Corsair Bragi lighting layer supports at most 255 zones.");
    if (layer.kind === "static") {
      const [r, g, b] = parseRgbHex(layer.color);
      const opacity = Math.max(0, Math.min(100, Math.round(layer.opacity)));
      return new Uint8Array([
        CORSAIR_BRAGI_LIGHTING_STATIC_MAGIC & 0xff,
        CORSAIR_BRAGI_LIGHTING_STATIC_MAGIC >> 8,
        0x01, 0x00, 0x00, 0x00,
        0x01,
        opacity,
        b, g, r,
        zones.length,
        ...zones,
      ]);
    }
    if (!Number.isInteger(layer.speed) || layer.speed < 1 || layer.speed > 3) {
      throw new Error("Corsair Bragi spectrum speed must be 1, 2, or 3.");
    }
    const direction = Math.max(0, Math.min(0xff, Math.round(layer.direction)));
    return new Uint8Array([
      CORSAIR_BRAGI_LIGHTING_SPECTRUM_MAGIC & 0xff,
      CORSAIR_BRAGI_LIGHTING_SPECTRUM_MAGIC >> 8,
      layer.speed,
      direction,
      0x00, 0x00, 0x00,
      zones.length,
      ...zones,
    ]);
  },
  /**
   * Encodes a planar direct RGB frame (`RRRRR GGGGG BBBBB`, one byte per LED
   * per channel) for resource `0x0001`. On the SCIMITAR RGB ELITE (5 LEDs):
   * 0 = Logo, 1 = Scroll wheel, 2 = Front, 3 = Side keypad, 4 = DPI indicator.
   */
  directRgbFrame: (colors: readonly string[]): Uint8Array => {
    const count = colors.length;
    const frame = new Uint8Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const [r, g, b] = parseRgbHex(colors[i]!);
      frame[i] = r;
      frame[count + i] = g;
      frame[count * 2 + i] = b;
    }
    return frame;
  },
  /**
   * Inserts or updates a `(u16 id, u32 value)` entry in a `0xd43d` profile
   * settings table while preserving every other entry verbatim.
   */
  upsertProfileSetting: (data: Uint8Array, settingId: number, value: number): Uint8Array | null => {
    if (data.length < 4) return null;
    const magic = data[0]! | (data[1]! << 8);
    if (magic !== CORSAIR_BRAGI_SETTINGS_MAGIC) return null;
    const count = data[2]! | (data[3]! << 8);
    if (4 + count * 6 > data.length) return null;
    const u32 = value >>> 0;
    const out = new Uint8Array(data);
    for (let i = 0; i < count; i += 1) {
      const off = 4 + i * 6;
      const id = out[off]! | (out[off + 1]! << 8);
      if (id === settingId) {
        out[off + 2] = u32 & 0xff;
        out[off + 3] = (u32 >> 8) & 0xff;
        out[off + 4] = (u32 >> 16) & 0xff;
        out[off + 5] = (u32 >>> 24) & 0xff;
        return out;
      }
    }
    if (count >= 0xffff) return null;
    const appended = new Uint8Array(4 + (count + 1) * 6);
    appended.set(data.subarray(0, 4 + count * 6), 0);
    const nextCount = count + 1;
    appended[2] = nextCount & 0xff;
    appended[3] = (nextCount >> 8) & 0xff;
    const tail = 4 + count * 6;
    appended[tail] = settingId & 0xff;
    appended[tail + 1] = (settingId >> 8) & 0xff;
    appended[tail + 2] = u32 & 0xff;
    appended[tail + 3] = (u32 >> 8) & 0xff;
    appended[tail + 4] = (u32 >> 16) & 0xff;
    appended[tail + 5] = (u32 >>> 24) & 0xff;
    return appended;
  },
  /** Encodes `#rrggbb` as a `0x00RRGGBB` u32 for `0xd43d` profile settings (`0x0049`, `0x2f`–`0x34`). */
  rgb24Value: (color: string): number => {
    const [r, g, b] = parseRgbHex(color);
    return ((r << 16) | (g << 8) | b) >>> 0;
  },
  /**
   * Removes a single `(u16 id, u32 value)` entry from a `0xd43d` profile
   * settings table while preserving every other entry verbatim. Returns `null`
   * when the table is invalid or does not contain `settingId`.
   */
  removeProfileSetting: (data: Uint8Array, settingId: number): Uint8Array | null => {
    if (data.length < 4) return null;
    const magic = data[0]! | (data[1]! << 8);
    if (magic !== CORSAIR_BRAGI_SETTINGS_MAGIC) return null;
    const count = data[2]! | (data[3]! << 8);
    if (4 + count * 6 > data.length) return null;
    const kept: Uint8Array[] = [];
    let removed = false;
    for (let i = 0; i < count; i += 1) {
      const off = 4 + i * 6;
      const id = data[off]! | (data[off + 1]! << 8);
      if (id === settingId) {
        removed = true;
        continue;
      }
      kept.push(data.subarray(off, off + 6));
    }
    if (!removed) return null;
    const out = new Uint8Array(4 + kept.length * 6);
    out[0] = data[0]!;
    out[1] = data[1]!;
    out[2] = kept.length & 0xff;
    out[3] = (kept.length >> 8) & 0xff;
    kept.forEach((entry, index) => out.set(entry, 4 + index * 6));
    return out;
  },
} as const;

function corsairBragiHandlePacket(size: number, slot: number, command: number, ...args: number[]): Uint8Array {
  if (!Number.isInteger(slot) || slot < 0 || slot > CORSAIR_BRAGI_MAX_SLOT) {
    throw new Error(`Corsair Bragi slot must be 0–${CORSAIR_BRAGI_MAX_SLOT}.`);
  }
  if (!Number.isInteger(size) || size < 2 + args.length) throw new Error("Corsair Bragi packet size is too small for the request.");
  const packet = new Uint8Array(size);
  packet.set([CORSAIR_BRAGI_MAGIC | slot, command, ...args]);
  return packet;
}

/**
 * True when `reply` answers `request`: carries at least the 7-byte header,
 * echoes the slot with upper bits clear (`0x00 | slot`), and echoes the command.
 * Requiring >= 7 bytes and clear upper bits prevents short reports from sibling
 * interfaces (e.g. 6-byte boot mouse motion packets on multiplexed native HID
 * bridges) from matching a Bragi request and failing `decode.reply`.
 */
export function corsairBragiIsReplyTo(request: Uint8Array, reply: Uint8Array): boolean {
  return reply.length >= 7 && reply[0] === (request[0]! & 0x07) && reply[1] === request[1];
}

export function corsairBragiStatusText(status: number): string {
  switch (status) {
    case CORSAIR_BRAGI_STATUS.invalidValue: return "invalid value";
    case CORSAIR_BRAGI_STATUS.failed: return "failed";
    case CORSAIR_BRAGI_STATUS.unsupported: return "not supported";
    default: return `error 0x${status.toString(16).padStart(2, "0")}`;
  }
}

export const corsairBragiDecode = {
  reply: (reply: Uint8Array): CorsairBragiReply => {
    if (reply.length < 7) throw new Error("Corsair Bragi reply is shorter than 7 bytes.");
    return {
      slot: reply[0]! & 0x07,
      command: reply[1]!,
      status: reply[2]!,
      value: (reply[3]! | (reply[4]! << 8) | (reply[5]! << 16) | (reply[6]! << 24)) >>> 0,
    };
  },
  /** Bytes 3–4 major and minor, 5–6 build (u16 LE), as OpenLinkHub prints it. */
  firmware: (reply: Uint8Array): string => {
    if (reply.length < 7) throw new Error("Corsair Bragi firmware reply is shorter than 7 bytes.");
    return `${reply[3]}.${reply[4]}.${reply[5]! | (reply[6]! << 8)}`;
  },
  pollingRateHz: (value: number): number | null => CORSAIR_BRAGI_POLLING_RATES.get(value) ?? null,
  /** Tenths of a percent → percent. */
  batteryPercent: (value: number): number | null => (value <= 1000 ? Math.round(value / 10) : null),
  /** Tenths of a percent → percent (SCIMITAR RGB ELITE brightness: 330 → 33). */
  brightnessPercent: (value: number): number | null => (value <= 1000 ? Math.round(value / 10) : null),
  /** 0 off, 1 on; anything else is not a value this mouse has been seen to send. */
  angleSnapping: (value: number): boolean | null => (value === 1 ? true : value === 0 ? false : null),
  /** 2 = Low, 3 = Medium, 4 = High (SCIMITAR RGB ELITE fw 1.2.21). */
  liftOffDistance: (value: number): CorsairBragiLiftOffName | null =>
    value === 2 ? "Low" : value === 3 ? "Medium" : value === 4 ? "High" : null,
  /** Byte length returned by `probeHandle` (u32 LE at offset 5). */
  handleSize: (reply: Uint8Array): number => {
    if (reply.length < 9) throw new Error("Corsair Bragi probeHandle reply is shorter than 9 bytes.");
    return (reply[5]! | (reply[6]! << 8) | (reply[7]! << 16) | (reply[8]! << 24)) >>> 0;
  },
  /** Resource 0x000f: `[u16 type, u16 count, u16 profileId0, ...]`. */
  profileList: (data: Uint8Array): number[] => {
    if (data.length < 4) return [];
    const count = data[2]! | (data[3]! << 8);
    const ids: number[] = [];
    for (let i = 0; i < count && 4 + (i + 1) * 2 <= data.length; i += 1) {
      ids.push(data[4 + i * 2]! | (data[5 + i * 2]! << 8));
    }
    return ids;
  },
  /** Profile header resource (e.g. 0x0007): pointers at offsets 6–12 and ASCII name at offset 32. */
  profileHeader: (data: Uint8Array): CorsairBragiProfileHeader | null => {
    if (data.length < 32) return null;
    const activeFlag = data[2]! | (data[3]! << 8);
    const bindingsId = data[6]! | (data[7]! << 8);
    const settingsId = data[8]! | (data[9]! << 8);
    const lightingListId = data[12]! | (data[13]! << 8);
    const nameLen = data[30]! | (data[31]! << 8);
    const end = Math.min(data.length, 32 + nameLen);
    let name = "";
    for (let i = 32; i < end; i += 1) {
      const code = data[i]!;
      if (code === 0) break;
      name += String.fromCharCode(code);
    }
    return { activeFlag, bindingsId, settingsId, lightingListId, name: name.trim() };
  },
  /** Hardware lighting layer list (magic `0x6c69`, u16 count, then `(u16 flags, u16 resourceId)` entries). */
  lightingList: (data: Uint8Array): CorsairBragiLightingListEntry[] => {
    if (data.length < 4) return [];
    const magic = data[0]! | (data[1]! << 8);
    if (magic !== CORSAIR_BRAGI_LIGHTING_LIST_MAGIC) return [];
    const count = data[2]! | (data[3]! << 8);
    const entries: CorsairBragiLightingListEntry[] = [];
    for (let i = 0; i < count && 4 + (i + 1) * 4 <= data.length; i += 1) {
      const off = 4 + i * 4;
      entries.push({
        flags: data[off]! | (data[off + 1]! << 8),
        resourceId: data[off + 2]! | (data[off + 3]! << 8),
      });
    }
    return entries;
  },
  /** Decodes a hardware lighting layer resource (`0x207e` Static BGR or `0xa402` Spectrum). */
  lightingLayer: (data: Uint8Array): CorsairBragiLightingLayer | null => {
    if (data.length < 8) return null;
    const magic = data[0]! | (data[1]! << 8);
    if (magic === CORSAIR_BRAGI_LIGHTING_STATIC_MAGIC) {
      if (data.length < 12) return null;
      const opacity = data[7]!;
      const b = data[8]!;
      const g = data[9]!;
      const r = data[10]!;
      const zoneCount = data[11]!;
      const zones = [...data.subarray(12, Math.min(data.length, 12 + zoneCount))];
      return { kind: "static", color: rgb24Hex((r << 16) | (g << 8) | b), opacity, zones };
    }
    if (magic === CORSAIR_BRAGI_LIGHTING_SPECTRUM_MAGIC) {
      const speed = data[2]!;
      const direction = data[3]!;
      const zoneCount = data[7]!;
      const zones = [...data.subarray(8, Math.min(data.length, 8 + zoneCount))];
      return { kind: "spectrum", speed, direction, zones };
    }
    return null;
  },
  /** Profile settings resource (magic 0xd43d, count u16, then 6-byte `(u16 propId, u32 val)` entries). */
  profileSettings: (data: Uint8Array, layout: CorsairBragiProfileLayout = CORSAIR_BRAGI_DEFAULT_PROFILE_LAYOUT): CorsairBragiProfileSettings | null => {
    if (data.length < 4) return null;
    const magic = data[0]! | (data[1]! << 8);
    if (magic !== CORSAIR_BRAGI_SETTINGS_MAGIC) return null;
    const count = data[2]! | (data[3]! << 8);
    const props = new Map<number, number>();
    for (let i = 0; i < count && 4 + (i + 1) * 6 <= data.length; i += 1) {
      const off = 4 + i * 6;
      const id = data[off]! | (data[off + 1]! << 8);
      const val = (data[off + 2]! | (data[off + 3]! << 8) | (data[off + 4]! << 16) | (data[off + 5]! << 24)) >>> 0;
      props.set(id, val);
    }
    const dpiMask = props.get(CORSAIR_BRAGI_PROPERTY.dpiMask) ?? 0x1f;
    const stages: CorsairBragiDpiStage[] = [];
    for (let slot = 0; slot < 5; slot += 1) {
      if (!(dpiMask & (1 << slot))) continue;
      const x = props.get(layout.stageXBase + slot * layout.stageStride);
      const y = layout.stageYBase === null ? undefined : props.get(layout.stageYBase + slot * layout.stageStride);
      if (x === undefined || x === 0) continue;
      const colorVal = props.get(0x2f + slot) ?? 0xffffff;
      stages.push({ slot, x, y: y && y > 0 ? y : x, color: rgb24Hex(colorVal) });
    }
    const sniperX = props.get(layout.sniperX);
    const sniperY = layout.sniperY === null ? undefined : props.get(layout.sniperY);
    const sniper = sniperX && sniperX > 0
      ? { slot: 5, x: sniperX, y: sniperY && sniperY > 0 ? sniperY : sniperX, color: rgb24Hex(props.get(0x34) ?? 0xffff00) }
      : null;
    const indicatorVal = props.get(CORSAIR_BRAGI_PROFILE_INDICATOR_COLOR_SETTING);
    const profileIndicatorColor = indicatorVal === undefined ? null : rgb24Hex(indicatorVal);
    return { dpiMask, stages, sniper, profileIndicatorColor };
  },
  /** ckb-next's battery enum: 1 charging, 2 discharging, 3 charged. */
  batteryState: (value: number): "Charging" | "Discharging" | "Full" | "Unknown" =>
    value === 1 ? "Charging" : value === 2 ? "Discharging" : value === 3 ? "Full" : "Unknown",
  /** Connected receiver slots, ascending. Bit 0 is never a paired device. */
  slots: (value: number): number[] => {
    const slots: number[] = [];
    for (let slot = 1; slot <= CORSAIR_BRAGI_MAX_SLOT; slot += 1) {
      if (value & (1 << slot)) slots.push(slot);
    }
    return slots;
  },
} as const;

function rgb24Hex(value: number): string {
  return `#${(value & 0xffffff).toString(16).padStart(6, "0")}`;
}

function parseRgbHex(color: string): readonly [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) throw new Error(`Corsair Bragi colour must be #rrggbb, got "${color}".`);
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}
