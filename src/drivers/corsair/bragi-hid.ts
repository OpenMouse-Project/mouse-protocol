import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.ts";
import {
  CORSAIR_BRAGI_BRIGHTNESS_LEVELS,
  CORSAIR_BRAGI_GENERIC_HANDLE,
  CORSAIR_BRAGI_LIGHTING_HANDLE,
  CORSAIR_BRAGI_LIGHTING_SPEEDS,
  CORSAIR_BRAGI_MICE,
  CORSAIR_BRAGI_MODE,
  CORSAIR_BRAGI_PACKET_SIZE,
  CORSAIR_BRAGI_PROFILE_INDICATOR_COLOR_SETTING,
  CORSAIR_BRAGI_PROPERTY,
  CORSAIR_BRAGI_DEFAULT_PROFILE_LAYOUT,
  CORSAIR_BRAGI_RECEIVERS,
  CORSAIR_BRAGI_RESOURCE,
  CORSAIR_BRAGI_USAGE_PAGE,
  CORSAIR_VENDOR_ID,
  type CorsairBragiDpiStage,
  type CorsairBragiProfileLayout,
  type CorsairBragiLiftOffName,
  type CorsairBragiLightingLayer,
  type CorsairBragiLightingZoneDef,
  type CorsairBragiMouse,
  type CorsairBragiWritableProperty,
  corsairBragiDecode,
  corsairBragiEncode,
  corsairBragiIsReplyTo,
  corsairBragiStatusText,
} from "@openmouse/protocol/corsair";

/** ckb-next waits 2 s and OpenLinkHub 1 s; iCUE's acks came back within 10 ms through the receiver. */
const REPLY_TIMEOUT_MS = 1000;
const REPLY_POLL_MS = 5;
type OnboardLightingState = "complete" | "unreadable" | "unsupported";

interface OnboardProfile {
  profileName: string | null;
  settingsResourceId: number | null;
  profileIndicatorColor: string | null;
  stages: CorsairBragiDpiStage[];
  sniper: CorsairBragiDpiStage | null;
  lightingLayers: StoredLightingLayer[];
  /** Whether the lighting list and every listed layer read and decoded cleanly. */
  lightingState: OnboardLightingState;
}

const ONBOARD_CACHE_MS = 60_000;
/** How long a failed profile read is remembered, so an unreadable profile does not toggle software mode on every poll. */
const ONBOARD_RETRY_MS = 5_000;
/** Profile reads tried per connection on a mouse whose writes, and reads, switch its mode. */
const ONBOARD_MODE_SWITCH_ATTEMPTS = 2;
/** Close attempts per resource read: one try and one retry. */
const RESOURCE_CLOSE_ATTEMPTS = 2;
const HARDWARE_RELOAD_DELAY_MS = 30;
const SUPPORTED_POLLING_RATES = [125, 250, 500, 1000];
const SUPPORTED_LIFT_OFF_DISTANCES: readonly CorsairBragiLiftOffName[] = ["Low", "Medium", "High"];
const LIGHTING_MODES: readonly MouseLightingMode[] = ["Off", "Static", "Spectrum"];
const SIDE_KEYPAD_MODES: readonly MouseLightingMode[] = ["Off", "Static"];
const SIDE_KEYPAD_LED_ID = 3;
const DPI_OPTION_STEP = 50;
const MAX_ONBOARD_RESOURCE_BYTES = 4096;

interface StoredLightingLayer {
  resourceId: number;
  layer: CorsairBragiLightingLayer;
  /** Remembered zone ID when a multi-layer profile dedicates this layer to one zone (survives Off/On). */
  dedicatedZoneId?: number;
}

/** Remembered dedicated-zone ownership across fresh client instances for the same HID device. */
const dedicatedZoneMemory = new WeakMap<HIDDevice, Map<string, number>>();

/**
 * Corsair Bragi mice (IRONCLAW RGB WIRELESS, SCIMITAR RGB ELITE) over the cable
 * or a SLIPSTREAM receiver.
 *
 * Writes are gated per mouse by `verifiedWrites` in `CORSAIR_BRAGI_MICE`:
 * - On the wired SCIMITAR RGB ELITE (0x1be3), checked on hardware with iCUE
 *   closed and the mouse in hardware mode, live DPI X/Y (volatile across
 *   replug), angle snapping (stored), and lighting brightness (stored) are
 *   writable and verified by read-back. Polling-rate writes re-enumerate the
 *   mouse on USB, so polling stays read-only until reconnect handling lands.
 * - On the wired IRONCLAW RGB WIRELESS (0x1b4c), hardware mode refuses SETs.
 *   Brightness and the active DPI stage are written between `mode 2` and
 *   `mode 1` and survive the return. Live DPI reverts on that return and stays
 *   read-only, as does everything through a receiver. Its onboard DPI stage
 *   values are editable by rewriting the profile's settings table.
 *
 * Status reads leave the SCIMITAR RGB ELITE's operating mode alone; the wired
 * IRONCLAW toggles `2 → 1` once to read its profile. Hardware lighting updates on
 * the SCIMITAR RGB ELITE briefly toggle software → hardware mode (`2 → 1`)
 * inside a protected `try/finally` so firmware reloads the edited onboard
 * lighting layer and always returns to hardware mode.
 *
 * A request is one output report (the mouse's `packetSize`, 64 or 128 bytes);
 * its answer is the next input report on the same interface with the same
 * slot and command. Replies do not echo the property, so all traffic goes
 * through one queue. Windows hands every open handle a copy of each input
 * report, so a GET iCUE sends at the same moment can answer ours: close iCUE
 * for trustworthy values.
 */
export class CorsairBragiHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private inbox: Uint8Array[] = [];
  private onReport: ((event: HIDInputReportEvent) => void) | null = null;
  private lastSlot = 0;
  private lastMouse: CorsairBragiMouse | null = null;
  private lastMode: number | null = null;
  private lastBrightness: number | null = null;
  private lastNonZeroBrightness = 100;
  private lastStages: CorsairBragiDpiStage[] = [];
  private lastSettingsResourceId: number | null = null;
  /** Handle used for onboard resource reads and writes (per mouse; 1 unless the table says otherwise). */
  private resourceHandle = CORSAIR_BRAGI_GENERIC_HANDLE;
  private profileHeaderId: number | undefined;
  /**
   * Writes one onboard DPI stage. Present only on a connection where that write is verified, because
   * the app treats the method's existence as "the stage table is editable".
   */
  setDpiStageValue?: (stage: number, dpi: number) => Promise<number>;
  /**
   * When true, a resource read whose close is not acknowledged returns null instead of its bytes. Set for mice with a
   * `resourceAccess` entry (the SCIMITAR ELITE WIRELESS SE): an unclosed handle 0 makes the next open fail with status 3.
   */
  private strictResourceClose = false;
  private profileLayout: CorsairBragiProfileLayout | undefined;
  /** Onboard profile cache for mice that need software mode to read it (avoids a 2 -> 1 mode toggle on every poll). */
  private onboardCache: { at: number; slot: number; value: OnboardProfile | null; ok: boolean; failures: number } | null = null;
  /**
   * Slots this client sent `SET mode 2` to and has not seen back in hardware mode. A failed `SET mode 1`
   * leaves the mouse in software mode, which is not iCUE's doing: the next status read or write retries it.
   */
  private softwareModeOwed = new Set<number>();
  private lastLightingLayers: StoredLightingLayer[] = [];
  private lastStaticColor = "#ffffff";
  private lastSpectrumSpeed = 2;
  /** Current Side keypad (LED 3) colour (`#rrggbb`), or null when turned off/unknown. */
  private lastSideColor: string | null = null;
  private lastNonZeroSideColor = "#ffffff";
  private lastActiveStageColor = "#ffffff";
  /** True after onboard profile state has been read cleanly on this client instance. */
  private onboardHydrated = false;
  /** Tracks whether onboard lighting layers loaded cleanly, failed to read, or include an unsupported effect. */
  private lightingState: OnboardLightingState = "complete";
  /** True after a verified lighting-layer write until `reloadHardwareMode` succeeds. */
  private pendingLightingReload = false;

  constructor(device: HIDDevice) {
    this.device = device;
    if (CORSAIR_BRAGI_MICE.get(device.productId)?.verifiedWrites?.includes("dpiStageValue")) {
      this.setDpiStageValue = (stage, dpi) => this.run(() => this.writeDpiStage(stage, dpi));
    }
  }

  /**
   * Corsair VID, a known Bragi mouse or receiver, and the 0xFF42 collection
   * that takes output reports. The receiver's interface 2 is also 0xFF42 but
   * input-only (button and connection notifications), so it is not claimed.
   */
  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== CORSAIR_VENDOR_ID) return false;
    if (!CORSAIR_BRAGI_MICE.has(device.productId) && !CORSAIR_BRAGI_RECEIVERS.has(device.productId)) return false;
    return hasCommandCollection(device.collections);
  }

  get pollIntervalMs(): number { return 30_000; }

  getDpiOptions(): number[] {
    const mouse = this.lastMouse ?? CORSAIR_BRAGI_MICE.get(this.device.productId);
    const writes = this.writesFor(mouse);
    if (!mouse || !(writes.includes("dpi") || (writes.includes("dpiStageValue") && this.lastStages.length > 0))) return [];
    const options: number[] = [];
    for (let dpi = mouse.dpiMin; dpi <= mouse.dpiMax; dpi += DPI_OPTION_STEP) options.push(dpi);
    return options;
  }

  getSupportedPollingRates(): number[] { return [...SUPPORTED_POLLING_RATES]; }

  async startNotifications(_onChange?: () => void): Promise<boolean> { return false; }

  /** Report size for this device's mice; receivers and unlisted ids use the 64-byte default. */
  private get packetSize(): number {
    return CORSAIR_BRAGI_MICE.get(this.device.productId)?.packetSize ?? CORSAIR_BRAGI_PACKET_SIZE;
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
    if (!this.onReport) {
      this.onReport = (event) => {
        // Bragi command replies have no report ID (0) and are at least 64 bytes
        // (64 on IRONCLAW/SE, 128 on SCIMITAR RGB ELITE). Ignore numbered or
        // short reports (e.g. 6-byte boot mouse / 10-byte keyboard packets)
        // multiplexed from sibling interfaces by native HID bridges.
        if ((event.reportId ?? 0) !== 0 || event.data.byteLength < CORSAIR_BRAGI_PACKET_SIZE) return;
        this.inbox.push(new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength));
      };
      this.device.addEventListener("inputreport", this.onReport);
    }
  }

  async close(): Promise<void> {
    if (this.onReport) {
      this.device.removeEventListener("inputreport", this.onReport);
      this.onReport = null;
    }
    this.inbox = [];
    this.onboardCache = null;
    if (this.device.opened) await this.device.close();
  }

  async readStatus(): Promise<MouseStatus> {
    return await this.run(async () => {
      await this.open();
      return await this.readStatusDirect();
    });
  }

  /**
   * Writes the live DPI (X and Y) and confirms both axes with GET read-backs.
   * Volatile on the SCIMITAR RGB ELITE: lost when the mouse is unplugged.
   * On the wired IRONCLAW a live write does not last, so this saves the value to
   * the active onboard stage and confirms the live DPI follows it.
   */
  async setDpi(dpi: number, dpiY: number = dpi): Promise<number> {
    return await this.run(async () => {
      await this.open();
      const known = this.lastMouse ?? CORSAIR_BRAGI_MICE.get(this.device.productId);
      if (known && this.lastStages.length > 0 && !this.writesFor(known).includes("dpi") && this.writesFor(known).includes("dpiStageValue")) {
        if (dpiY !== dpi) throw new Error("This Corsair mouse does not support separate X and Y DPI yet.");
        const hwSlot = await this.value(this.lastSlot, CORSAIR_BRAGI_PROPERTY.dpiStage);
        return await this.writeDpiStage(this.lastStages.findIndex((entry) => entry.slot === hwSlot), dpi);
      }
      const { slot, mouse } = this.requireWritable("dpi", "DPI");
      assertDpiInRange(dpi, mouse);
      assertDpiInRange(dpiY, mouse);
      await this.ensureHardwareMode(slot);
      await this.set(corsairBragiEncode.setDpi(slot, "x", dpi, this.packetSize), CORSAIR_BRAGI_PROPERTY.dpiX);
      await this.set(corsairBragiEncode.setDpi(slot, "y", dpiY, this.packetSize), CORSAIR_BRAGI_PROPERTY.dpiY);
      const confirmedX = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.dpiX)).value;
      const confirmedY = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.dpiY)).value;
      if (confirmedX !== dpi || confirmedY !== dpiY) {
        throw new Error(`The mouse kept ${confirmedX.toLocaleString("en-US")}×${confirmedY.toLocaleString("en-US")} DPI instead of ${dpi.toLocaleString("en-US")}×${dpiY.toLocaleString("en-US")}.`);
      }
      return confirmedX;
    });
  }

  /**
   * Stores `dpi` (both axes) in onboard stage `stage`, the way iCUE saves it: the settings table,
   * then the profile header with its revision raised. Both are read back, and a failure puts the
   * previous table and header back. Writes the mouse's permanent memory.
   */
  private async writeDpiStage(stage: number, dpi: number): Promise<number> {
    await this.open();
    const { slot, mouse } = this.requireWritable("dpiStageValue", "DPI stage values");
    assertDpiInRange(dpi, mouse);
    const entry = this.lastStages[stage];
    const headerId = mouse.profileHeaderId;
    const settingsId = this.lastSettingsResourceId;
    if (!entry || headerId === undefined || settingsId === null) {
      throw new Error(`This mouse's DPI stage ${stage + 1} has not been read, so it cannot be changed.`);
    }
    await this.ensureHardwareMode(slot);
    this.resourceHandle = mouse.resourceAccess?.handle ?? CORSAIR_BRAGI_GENERIC_HANDLE;
    // Whatever happens, the next status read must see what the mouse now holds.
    this.onboardCache = null;
    await this.withSoftwareMode(slot, async () => {
      const header = await this.readResource(slot, headerId);
      const table = await this.readResource(slot, settingsId);
      if (!header || !table) throw new Error("Could not read the onboard profile, so nothing was written.");
      const layout = mouse.profileLayout ?? CORSAIR_BRAGI_DEFAULT_PROFILE_LAYOUT;
      const ids = [layout.stageXBase + entry.slot * layout.stageStride];
      if (layout.stageYBase !== null) ids.push(layout.stageYBase + entry.slot * layout.stageStride);
      const nextTable = corsairBragiEncode.profileSettingValues(table, ids, dpi);
      const nextHeader = corsairBragiEncode.nextProfileRevision(header);
      const written: [number, Uint8Array][] = [];
      try {
        await this.storeResource(slot, settingsId, nextTable, () => written.push([settingsId, table]));
        await this.storeResource(slot, headerId, nextHeader, () => written.push([headerId, header]));
      } catch (error) {
        let restored = true;
        for (const [id, previous] of written) await this.storeResource(slot, id, previous).catch(() => { restored = false; });
        if (restored) throw error;
        throw new Error("The DPI save failed and the previous profile could not be put back, so the mouse may hold a half-saved profile. Check its DPI stages.", { cause: error });
      }
    });
    this.assertReturnedToHardwareMode(slot);
    this.lastStages = this.lastStages.map((item, index) => index === stage ? { ...item, x: dpi, y: dpi } : item);
    // Back in hardware mode the mouse reloads the active stage, so its live DPI must now be the saved value.
    if (await this.value(slot, CORSAIR_BRAGI_PROPERTY.dpiStage) === entry.slot) {
      const liveX = await this.value(slot, CORSAIR_BRAGI_PROPERTY.dpiX);
      const liveY = await this.value(slot, CORSAIR_BRAGI_PROPERTY.dpiY);
      if (liveX !== dpi || liveY !== dpi) {
        throw new Error("The DPI was saved to the stage, but the mouse is not using it yet. Switch stages or reconnect the mouse.");
      }
    }
    return dpi;
  }

  /**
   * Overwrites a same-sized resource on the generic handle (open, size check, write, close) and reads it back.
   * iCUE deletes the settings table (command 0x0b) before writing it; overwriting in place was verified on the
   * wired IRONCLAW and never leaves the mouse without a table. `onWrite` runs just before the first write
   * packet, so a caller knows whether the resource may have changed.
   */
  private async storeResource(slot: number, resourceId: number, data: Uint8Array, onWrite?: () => void): Promise<void> {
    const handle = CORSAIR_BRAGI_GENERIC_HANDLE;
    await this.exchange(corsairBragiEncode.openHandle(slot, handle, resourceId, this.packetSize), resourceId, "answer");
    try {
      const probe = await this.exchange(corsairBragiEncode.probeHandle(slot, handle, this.packetSize), resourceId, "answer");
      if (corsairBragiDecode.handleSize(probe) !== data.length) {
        throw new Error("The onboard profile changed size, so it was not written.");
      }
      onWrite?.();
      for (const packet of corsairBragiEncode.writeHandle(slot, handle, data, this.packetSize)) {
        await this.exchange(packet, resourceId, "acknowledge");
      }
    } finally {
      await this.closeResource(slot, handle, resourceId);
    }
    const stored = await this.readResource(slot, resourceId);
    if (!stored || stored.length !== data.length || stored.some((byte, index) => byte !== data[index])) {
      throw new Error("The mouse did not keep the onboard profile change.");
    }
  }

  /** Writes angle snapping (stored on the mouse) and confirms with a GET read-back. */
  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    return await this.run(async () => {
      await this.open();
      const { slot } = this.requireWritable("angleSnapping", "angle snapping");
      await this.ensureHardwareMode(slot);
      await this.set(corsairBragiEncode.setAngleSnapping(slot, enabled, this.packetSize), CORSAIR_BRAGI_PROPERTY.angleSnapping);
      const raw = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.angleSnapping)).value;
      const confirmed = corsairBragiDecode.angleSnapping(raw);
      if (confirmed !== enabled) {
        throw new Error(`The mouse kept angle snapping ${confirmed === null ? `unknown (${raw})` : confirmed ? "on" : "off"}.`);
      }
      return confirmed;
    });
  }

  /** Writes lift-off distance (`Low` / `Medium` / `High`) and confirms with a GET read-back. */
  async setLiftOffDistance(value: CorsairBragiLiftOffName): Promise<CorsairBragiLiftOffName> {
    return await this.run(async () => {
      await this.open();
      const { slot } = this.requireWritable("liftOffDistance", "lift-off distance");
      await this.ensureHardwareMode(slot);
      await this.set(corsairBragiEncode.setLiftOffDistance(slot, value, this.packetSize), CORSAIR_BRAGI_PROPERTY.liftOffDistance);
      const raw = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.liftOffDistance)).value;
      const confirmed = corsairBragiDecode.liftOffDistance(raw);
      if (confirmed !== value) {
        throw new Error(`The mouse kept lift-off distance ${confirmed ?? `unknown (${raw})`} instead of ${value}.`);
      }
      return confirmed;
    });
  }

  /**
   * Switches the active onboard DPI stage (`0x4f`) and applies that stage's
   * stored DPI to the live sensor registers (`0x21`/`0x22`) when known.
   */
  async setActiveDpiStage(stage: number): Promise<number> {
    return await this.run(async () => {
      await this.open();
      const { slot, mouse } = this.requireWritable("dpiStage", "DPI stage");
      if (!Number.isInteger(stage) || stage < 0) {
        throw new Error(`This mouse does not have a DPI stage ${stage + 1}.`);
      }
      await this.ensureHardwareMode(slot);
      if (!this.onboardHydrated && mouse.onboardProfileFs && !mouse.resourceAccess?.softwareMode && mouse.verifiedWrites?.includes("dpi")) {
        await this.hydrateOnboardState(slot, mouse);
      }
      const entry = this.lastStages[stage];
      const hwSlot = entry ? entry.slot : stage;
      const maxStages = this.lastStages.length > 0 ? this.lastStages.length : 5;
      if (stage >= maxStages) {
        throw new Error(`This mouse does not have a DPI stage ${stage + 1}.`);
      }
      await this.sendWrite(slot, mouse, () =>
        this.set(corsairBragiEncode.setDpiStage(slot, hwSlot, this.packetSize), CORSAIR_BRAGI_PROPERTY.dpiStage));
      const confirmedSlot = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.dpiStage)).value;
      if (confirmedSlot !== hwSlot) {
        throw new Error(`The mouse stayed on DPI stage ${confirmedSlot + 1} instead of ${hwSlot + 1}.`);
      }
      if (entry && mouse.verifiedWrites?.includes("dpi")) {
        await this.set(corsairBragiEncode.setDpi(slot, "x", entry.x, this.packetSize), CORSAIR_BRAGI_PROPERTY.dpiX);
        await this.set(corsairBragiEncode.setDpi(slot, "y", entry.y, this.packetSize), CORSAIR_BRAGI_PROPERTY.dpiY);
        const confirmedX = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.dpiX)).value;
        const confirmedY = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.dpiY)).value;
        if (confirmedX !== entry.x || confirmedY !== entry.y) {
          throw new Error(`The mouse kept ${confirmedX.toLocaleString("en-US")}×${confirmedY.toLocaleString("en-US")} DPI instead of ${entry.x.toLocaleString("en-US")}×${entry.y.toLocaleString("en-US")}.`);
        }
      }
      return this.lastStages.length > 0 ? this.lastStages.findIndex((s) => s.slot === confirmedSlot) : confirmedSlot;
    });
  }

  /**
   * Writes lighting brightness (`0x02`) and, when onboard hardware lighting
   * layers are present, updates the active profile's hardware lighting resource
   * (Static BGR colour, Spectrum cycling + speed, and per-zone enablement),
   * verifies read-back, and briefly toggles mode `2 → 1` so hardware mode
   * reloads the updated effect immediately.
   */
  async setLighting(next: MouseLighting): Promise<void> {
    await this.run(async () => {
      await this.open();
      const { slot, mouse } = this.requireWritable("brightness", "lighting brightness");
      await this.ensureHardwareMode(slot);

      // Native hosts (e.g. OpenMouse Desktop) create a fresh client instance
      // per write without calling readStatus() first. Hydrate onboard lighting
      // layers and current brightness lazily so RGB edits still target the
      // hardware lighting resources instead of falling back to brightness-only.
      if (
        !this.onboardHydrated
        && mouse.verifiedWrites?.includes("lighting")
        && mouse.onboardProfileFs
        && mouse.lightingZones?.length
        && !mouse.resourceAccess?.softwareMode
      ) {
        await this.hydrateOnboardState(slot, mouse);
      }

      const zoneDefs = mouse.lightingZones ?? [];
      const matchedZoneDef = next.hardwareZoneId != null
        ? zoneDefs[next.hardwareZoneId - 1]
        : next.zone
          ? zoneDefs.find((zone) => zone.name === next.zone)
          : undefined;
      const isSingleZone = next.hardwareZoneId != null || matchedZoneDef !== undefined;

      const canWriteLayers = Boolean(
        mouse.verifiedWrites?.includes("lighting")
        && zoneDefs.length > 0
        && this.lastLightingLayers.length > 0,
      );

      if (!canWriteLayers) {
        if (isSingleZone) {
          if (this.lightingState === "unsupported") this.assertWritableLightingLayers();
          throw new Error("Onboard lighting layers are unavailable for per-zone Corsair lighting updates.");
        }
        const target = resolveBrightnessTarget(next, this.lastBrightness, this.lastNonZeroBrightness);
        await this.writeBrightness(slot, mouse, target);
        return;
      }

      const singleZoneDef = matchedZoneDef;
      if (isSingleZone && !singleZoneDef) {
        throw new Error(`Unknown Corsair lighting zone ${next.hardwareZoneId}.`);
      }

      const explicitBrightnessChange = next.brightness != null && next.brightness !== this.lastBrightness;
      if (explicitBrightnessChange) {
        await this.writeBrightness(slot, mouse, next.brightness!);
      } else if (!isSingleZone && next.mode === "Off") {
        await this.writeBrightness(slot, mouse, 0);
        return;
      } else if (next.mode && next.mode !== "Off" && this.lastBrightness === 0) {
        await this.writeBrightness(slot, mouse, this.lastNonZeroBrightness);
      }

      if (next.mode == null && next.color == null && next.speed == null && !this.pendingLightingReload) {
        return;
      }

      // Dedicated path for the 12-button Side keypad (LED 3): on SCIMITAR RGB
      // ELITE fw 1.2.21, any `0x0049` entry in `0x6d9a` makes firmware force
      // LED 3 to solid red on reload; with `0x0049` stripped, LED 3 retains
      // whatever RGB colour was painted into the direct framebuffer (0x0001)
      // before returning to hardware mode.
      if (singleZoneDef?.id === SIDE_KEYPAD_LED_ID) {
        // Raising or changing brightness while the UI carries the stale "Off"
        // mode reported at 0 % brightness must preserve `lastSideColor`.
        if (explicitBrightnessChange && next.mode === "Off") return;
        const nextSideColor = next.mode === "Off"
          ? null
          : (next.color ?? this.lastSideColor ?? this.lastNonZeroSideColor).toLowerCase();
        if (explicitBrightnessChange && nextSideColor === this.lastSideColor) return;
        this.assertWritableLightingLayers();
        const { backup } = await this.stripProfileIndicatorOverride(slot, true);
        try {
          await this.reloadHardwareMode(slot, nextSideColor);
        } catch (error) {
          await this.restoreProfileSettingsBackup(slot, backup);
          throw error;
        }
        this.lastSideColor = nextSideColor;
        if (nextSideColor && nextSideColor !== "#000000") this.lastNonZeroSideColor = nextSideColor;
        return;
      }

      if (!isSingleZone && explicitBrightnessChange && !this.pendingLightingReload) {
        const primary = this.lastLightingLayers[0]!.layer;
        const primaryMode = primary.kind === "static" ? "Static" : "Spectrum";
        const sameAsDisplayedAllZones = next.mode == null
          || next.mode === "Off"
          || (next.mode === primaryMode && (
            (primary.kind === "static" && (next.color == null || next.color.toLowerCase() === primary.color))
            || (primary.kind === "spectrum" && (next.speed == null || next.speed === primary.speed))
          ));
        if (sameAsDisplayedAllZones) return;
      }

      const allZoneIds = zoneDefs.map((zone) => zone.id);
      const dedicatedEntry = singleZoneDef
        ? this.lastLightingLayers.find((entry) => entry.dedicatedZoneId === singleZoneDef.id)
        : undefined;
      const isSharedSingleZone = singleZoneDef !== undefined && dedicatedEntry === undefined;
      const targetEntries = singleZoneDef
        ? [
          dedicatedEntry
          ?? this.lastLightingLayers.find((entry) => entry.dedicatedZoneId === undefined && entry.layer.zones.includes(singleZoneDef.id))
          ?? this.lastLightingLayers.find((entry) => entry.dedicatedZoneId === undefined)
          ?? this.lastLightingLayers[0]!,
        ]
        : this.lastLightingLayers;
      if (
        singleZoneDef
        && isSharedSingleZone
        && this.lastLightingLayers.length > 1
        && targetEntries.some((entry) => entry.layer.zones.length === 0)
      ) {
        throw new Error(`OpenMouse cannot tell which zone this ${singleZoneDef.name} lighting layer belongs to. Turn the zone on in the mouse's own software, or reconnect the mouse while the zone is on, then try again.`);
      }

      const updates = targetEntries.map((entry) => {
        const entryAllZones = singleZoneDef === undefined && this.lastLightingLayers.length > 1
          ? (entry.dedicatedZoneId !== undefined
            ? [entry.dedicatedZoneId]
            : entry.layer.zones.length > 0
              ? entry.layer.zones
              : allZoneIds)
          : allZoneIds;
        const nextLayer = buildUpdatedLayer(
          entry.layer,
          next,
          singleZoneDef ? singleZoneDef.id : null,
          isSharedSingleZone,
          entryAllZones,
          this.lastStaticColor,
          this.lastSpectrumSpeed,
          explicitBrightnessChange,
        );
        const previousBytes = corsairBragiEncode.lightingLayer(entry.layer);
        const nextBytes = corsairBragiEncode.lightingLayer(nextLayer);
        return { entry, nextLayer, nextBytes, changed: !bytesEqual(previousBytes, nextBytes) };
      });

      const layerChanged = updates.some((u) => u.changed);

      // Pure global brightness changes (with no layer change and no pending reload)
      // should not touch onboard settings resources or alter the Side keypad.
      if (explicitBrightnessChange && !layerChanged && !this.pendingLightingReload) {
        return;
      }

      // When editing All zones → Static, sync the Side keypad to the same colour
      // so all 4 zones match. When editing Spectrum or Logo/Scroll/Front, keep
      // the Side keypad's current colour painted when known, and leave LED 3
      // untouched (`undefined`) when unknown (e.g. a fresh session after 0x0049
      // was already stripped).
      const primaryNext = updates[0]!.nextLayer;
      const syncSideColor: string | null | undefined = !isSingleZone && primaryNext.kind === "static" && next.mode === "Static"
        ? primaryNext.color
        : (this.lastSideColor ?? undefined);
      const sideChanged = syncSideColor !== undefined && syncSideColor !== this.lastSideColor;

      if (!layerChanged && !sideChanged && !this.pendingLightingReload) return;

      this.assertWritableLightingLayers();

      const { backup } = syncSideColor !== undefined
        ? await this.stripProfileIndicatorOverride(slot, false)
        : { backup: null };

      if (layerChanged) {
        try {
          for (const { entry, nextLayer, nextBytes, changed } of updates) {
            if (!changed) continue;
            await this.writeResource(slot, entry.resourceId, nextBytes);
            const confirmed = await this.readResource(slot, entry.resourceId);
            if (!confirmed || !bytesEqual(confirmed, nextBytes)) {
              throw new Error(`The mouse did not retain the lighting change on resource 0x${hex(entry.resourceId, 4)}.`);
            }
            entry.layer = nextLayer;
            if (nextLayer.kind === "static") this.lastStaticColor = nextLayer.color;
            if (nextLayer.kind === "spectrum") this.lastSpectrumSpeed = nextLayer.speed;
            this.pendingLightingReload = true;
          }
        } catch (error) {
          await this.restoreProfileSettingsBackup(slot, backup);
          throw error;
        }
      }

      try {
        await this.reloadHardwareMode(slot, syncSideColor);
      } catch (error) {
        if (!layerChanged) await this.restoreProfileSettingsBackup(slot, backup);
        throw error;
      }
      this.pendingLightingReload = false;
      if (syncSideColor !== undefined) {
        this.lastSideColor = syncSideColor;
        if (syncSideColor && syncSideColor !== "#000000") this.lastNonZeroSideColor = syncSideColor;
      }
    });
  }

  /**
   * Strips `0x0049` from the active profile's `0xd43d` settings resource so
   * firmware never overrides LED 3 to red. When `required` is true (direct Side
   * edits), throws if the settings resource cannot be read and parsed.
   */
  private async stripProfileIndicatorOverride(slot: number, required: boolean): Promise<{ stripped: boolean; backup: Uint8Array | null }> {
    if (this.lastSettingsResourceId === null) {
      if (required) throw new Error("Onboard profile settings are unavailable to verify the Side keypad indicator.");
      return { stripped: false, backup: null };
    }
    const raw = await this.readResource(slot, this.lastSettingsResourceId);
    if (!raw || !corsairBragiDecode.profileSettings(raw)) {
      if (required) {
        throw new Error(`Could not read onboard profile settings on resource 0x${hex(this.lastSettingsResourceId, 4)}.`);
      }
      return { stripped: false, backup: null };
    }
    const stripped = corsairBragiEncode.removeProfileSetting(raw, CORSAIR_BRAGI_PROFILE_INDICATOR_COLOR_SETTING);
    if (!stripped) return { stripped: false, backup: null };
    await this.writeResource(slot, this.lastSettingsResourceId, stripped);
    const confirmed = await this.readResource(slot, this.lastSettingsResourceId);
    if (!confirmed || !bytesEqual(confirmed, stripped)) {
      throw new Error(`The mouse did not retain the updated profile settings on resource 0x${hex(this.lastSettingsResourceId, 4)}.`);
    }
    return { stripped: true, backup: raw };
  }

  /** Best-effort rollback of `0xd43d` when a later Side/lighting step fails after stripping `0x0049`. */
  private async restoreProfileSettingsBackup(slot: number, backup: Uint8Array | null): Promise<void> {
    if (!backup || this.lastSettingsResourceId === null) return;
    await this.writeResource(slot, this.lastSettingsResourceId, backup).catch(() => undefined);
  }

  private async writeBrightness(slot: number, mouse: CorsairBragiMouse, target: number): Promise<void> {
    if (!Number.isInteger(target) || target < 0 || target > 100) {
      throw new Error(`Corsair lighting brightness must be an integer from 0 to 100 %, got ${target}.`);
    }
    await this.sendWrite(slot, mouse, () =>
      this.set(corsairBragiEncode.setBrightness(slot, target, this.packetSize), CORSAIR_BRAGI_PROPERTY.brightness));
    const raw = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.brightness)).value;
    const confirmed = corsairBragiDecode.brightnessPercent(raw);
    if (confirmed !== target) {
      throw new Error(`The mouse kept lighting brightness ${confirmed === null ? `unknown (${raw})` : `${confirmed} %`} instead of ${target} %.`);
    }
    this.lastBrightness = confirmed;
    if (confirmed > 0) this.lastNonZeroBrightness = confirmed;
  }

  /**
   * Briefly switches `mode` 2 → 1 so firmware reloads edited onboard lighting
   * while remaining in hardware mode. While in mode 2, paints the direct RGB
   * framebuffer (`0x0001`) when `sideColor !== undefined` so LED 3 (the
   * 12-button Side keypad) takes `sideColor` and retains it in hardware mode.
   */
  private async reloadHardwareMode(slot: number, sideColor: string | null | undefined): Promise<void> {
    let primaryError: unknown = null;
    try {
      await this.set(corsairBragiEncode.setMode(slot, CORSAIR_BRAGI_MODE.software, this.packetSize), CORSAIR_BRAGI_PROPERTY.mode);
      if (sideColor !== undefined) {
        await this.paintDirectSideLed(slot, sideColor);
      }
      await delay(HARDWARE_RELOAD_DELAY_MS);
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      try {
        await this.set(corsairBragiEncode.setMode(slot, CORSAIR_BRAGI_MODE.hardware, this.packetSize), CORSAIR_BRAGI_PROPERTY.mode);
      } catch (restoreError) {
        if (primaryError === null) throw restoreError;
      }
    }
    const mode = corsairBragiDecode.reply(await this.get(slot, CORSAIR_BRAGI_PROPERTY.mode)).value;
    this.lastMode = mode;
    if (mode !== CORSAIR_BRAGI_MODE.hardware) {
      throw new Error(`The mouse did not return to hardware mode after updating lighting (mode ${mode}).`);
    }
  }

  /** Paints the 5-LED direct framebuffer (`0x0001`) on handle 0 so LED 3 takes `sideColor` live. */
  private async paintDirectSideLed(slot: number, sideColor: string | null): Promise<void> {
    await this.exchange(
      corsairBragiEncode.openHandle(slot, CORSAIR_BRAGI_LIGHTING_HANDLE, CORSAIR_BRAGI_RESOURCE.directLighting, this.packetSize),
      CORSAIR_BRAGI_RESOURCE.directLighting,
      "answer",
    );
    try {
      const base = this.lastStaticColor;
      const side = sideColor ?? "#000000";
      const dpi = this.lastActiveStageColor;
      const frame = corsairBragiEncode.directRgbFrame([base, base, base, side, dpi]);
      for (const packet of corsairBragiEncode.writeHandle(slot, CORSAIR_BRAGI_LIGHTING_HANDLE, frame, this.packetSize)) {
        await this.exchange(packet, CORSAIR_BRAGI_RESOURCE.directLighting, "acknowledge");
      }
    } finally {
      await this.exchange(
        corsairBragiEncode.closeHandle(slot, CORSAIR_BRAGI_LIGHTING_HANDLE, this.packetSize),
        CORSAIR_BRAGI_RESOURCE.directLighting,
        "acknowledge",
      ).catch(() => undefined);
    }
  }

  private async readStatusDirect(): Promise<MouseStatus> {
    const receiver = CORSAIR_BRAGI_RECEIVERS.get(this.device.productId);
    let slot = 0;
    if (receiver) {
      const connected = await this.value(0, CORSAIR_BRAGI_PROPERTY.slots).then((bits) => bits === null ? null : corsairBragiDecode.slots(bits));
      const picked = pickSlot(connected);
      if (picked === null) {
        this.lastSlot = 0;
        this.lastMouse = null;
        this.lastMode = null;
        return identityOnly(receiver, "The receiver answered, but no mouse is connected to it. Wake the mouse (move it or click), then add it again.");
      }
      slot = picked;
    }

    const productId = await this.value(slot, CORSAIR_BRAGI_PROPERTY.productId);
    const mouse = CORSAIR_BRAGI_MICE.get(productId ?? this.device.productId);
    const name = mouse?.name ?? (productId === null ? receiver ?? "Corsair mouse" : `mouse 0x${hex(productId, 4)}`);
    const firmware = await this.get(slot, CORSAIR_BRAGI_PROPERTY.firmware).then(corsairBragiDecode.firmware, () => null);
    const modeBefore = await this.reconcileOwedMode(slot, await this.value(slot, CORSAIR_BRAGI_PROPERTY.mode));
    const cableOnly = mouse?.writesCableOnly === true && receiver !== undefined;
    const readProfile = async (): Promise<OnboardProfile | null> =>
      mouse?.onboardProfileFs && !cableOnly ? await this.readOnboardProfileFor(slot, mouse, modeBefore) : null;
    // Where reading the profile switches modes, which reloads the live DPI, it is read before the values below.
    const switchesMode = mouse?.resourceAccess?.softwareMode === true;
    const early = switchesMode ? await readProfile() : null;
    // Still owed means the mouse did not come back to hardware mode.
    const mode = this.softwareModeOwed.has(slot) ? CORSAIR_BRAGI_MODE.software : modeBefore;
    const polling = await this.value(slot, CORSAIR_BRAGI_PROPERTY.pollingRate);
    const level = await this.value(slot, CORSAIR_BRAGI_PROPERTY.batteryLevel);
    const charge = await this.value(slot, CORSAIR_BRAGI_PROPERTY.batteryStatus);
    const liveDpiX = await this.value(slot, CORSAIR_BRAGI_PROPERTY.dpiX);
    // A mouse that ignores X will not answer Y either; skip the second timeout.
    const liveDpiY = liveDpiX === null ? null : await this.value(slot, CORSAIR_BRAGI_PROPERTY.dpiY);
    // Only mice whose table entry lists these were seen to answer them.
    const extras = mouse?.extraProperties ?? [];
    const brightness = extras.includes("brightness") ? await this.value(slot, CORSAIR_BRAGI_PROPERTY.brightness) : null;
    const angle = extras.includes("angleSnapping") ? await this.value(slot, CORSAIR_BRAGI_PROPERTY.angleSnapping) : null;
    const stage = extras.includes("dpiStage") ? await this.value(slot, CORSAIR_BRAGI_PROPERTY.dpiStage) : null;
    const liftRaw = extras.includes("liftOffDistance") ? await this.value(slot, CORSAIR_BRAGI_PROPERTY.liftOffDistance) : null;
    const brightnessPercent = brightness === null ? null : corsairBragiDecode.brightnessPercent(brightness);
    const angleSnapping = angle === null ? null : corsairBragiDecode.angleSnapping(angle);
    const liftOffDistance = liftRaw === null ? null : corsairBragiDecode.liftOffDistance(liftRaw);
    const onboard = switchesMode ? early : await readProfile();

    this.lastSlot = slot;
    this.lastMouse = mouse ?? null;
    this.lastMode = mode;
    this.applyOnboardState(onboard, stage, brightnessPercent);
    const activeStageEntry = stage !== null ? this.lastStages.find((entry) => entry.slot === stage) : undefined;
    // Mice that do not answer the live DPI read (SCIMITAR ELITE WIRELESS SE) report the active onboard stage's DPI instead.
    const dpiX = liveDpiX ?? (activeStageEntry ? activeStageEntry.x : null);
    const dpiY = liveDpiY ?? (activeStageEntry ? activeStageEntry.y : null);

    const software = mode === CORSAIR_BRAGI_MODE.software;
    const restoring = software && this.softwareModeOwed.has(slot);
    const verifiedWrites = this.writesFor(mouse);
    const writable = verifiedWrites.length > 0 && dpiX !== null && !software;
    const activeDpiStage = stage !== null && onboard && onboard.stages.length > 0
      ? onboard.stages.findIndex((entry) => entry.slot === stage)
      : -1;
    const lightingZones = writable && brightnessPercent !== null && verifiedWrites.includes("lighting")
      && mouse?.lightingZones?.length && this.lastLightingLayers.length > 0
      ? buildLightingZones(
        mouse.lightingZones,
        this.lastLightingLayers,
        brightnessPercent,
        this.lastStaticColor,
        this.lastSpectrumSpeed,
        this.lastSideColor,
        this.lastNonZeroSideColor,
      )
      : undefined;
    const lighting: MouseLighting | undefined = lightingZones
      ? lightingZones[0]
      : writable && brightnessPercent !== null && verifiedWrites.includes("brightness")
        ? {
          zone: "Mouse",
          modes: ["Off", "Static"],
          mode: brightnessPercent === 0 ? "Off" : "Static",
          color: null,
          color2: null,
          colorModes: [],
          dualColorModes: [],
          reactiveModes: [],
          speeds: [],
          speed: null,
          brightness: brightnessPercent,
          brightnessLevels: [...CORSAIR_BRAGI_BRIGHTNESS_LEVELS],
        }
        : undefined;

    const lines = [
      firmware ? `Firmware ${firmware}` : null,
      mode === null ? null : `Mode: ${software ? (restoring ? "software (this app is returning the mouse to hardware mode)" : "software (iCUE is driving the mouse)") : mode === CORSAIR_BRAGI_MODE.hardware ? "hardware (onboard settings)" : `unknown (${mode})`}`,
      productId === null ? null : `Product id 0x${hex(productId, 4)}${receiver ? ` in receiver slot ${slot}` : ""}`,
      onboard?.profileName ? `Onboard profile: ${onboard.profileName}` : null,
      brightnessPercent === null ? null : `Lighting brightness ${brightnessPercent} %`,
      // iCUE numbers the stages from 1; the property is 0-based.
      stage === null ? null : `Active DPI stage ${stage + 1}`,
      onboard?.sniper ? `Sniper ${onboard.sniper.x} ${onboard.sniper.color}` : null,
    ].filter((line): line is string => line !== null);

    return {
      brand: "Corsair",
      name,
      batteryPercent: level === null ? null : corsairBragiDecode.batteryPercent(level),
      batteryState: charge === null ? "Unknown" : corsairBragiDecode.batteryState(charge),
      dpi: dpiX ?? 0,
      dpiY: dpiY ?? dpiX ?? 0,
      // A mouse that saves DPI to its onboard stage takes one value for both axes.
      supportsSeparateDpiAxes: !verifiedWrites.includes("dpiStageValue") || verifiedWrites.includes("dpi"),
      pollingRateHz: polling === null ? 0 : corsairBragiDecode.pollingRateHz(polling) ?? 0,
      supportedPollingRates: [...SUPPORTED_POLLING_RATES],
      activeProfile: null,
      deviceMode: mode === CORSAIR_BRAGI_MODE.hardware ? "Onboard" : software ? "Host" : "Unknown",
      connectionType: receiver ? "Wireless" : "Wired",
      connectionDetail: receiver ?? "USB",
      liftOffDistance,
      ...(liftOffDistance !== null && verifiedWrites.includes("liftOffDistance")
        ? { supportedLiftOffDistances: [...SUPPORTED_LIFT_OFF_DISTANCES] }
        : {}),
      ...(onboard && onboard.stages.length > 0
        ? {
          dpiStages: onboard.stages.map((entry) => entry.x),
          dpiStagesY: onboard.stages.map((entry) => entry.y),
          dpiStageColors: onboard.stages.map((entry) => entry.color),
          ...(activeDpiStage >= 0 ? { activeDpiStage } : {}),
        }
        : {}),
      ...(angleSnapping === null ? {} : { angleSnapping }),
      ...(lighting ? { lighting } : {}),
      ...(lightingZones ? { lightingZones } : {}),
      firmware: lines,
      ui: writable
        ? {
          family: "corsair-bragi",
          settingsReady: true,
          valuesVerified: true,
          pollingReadOnly: true,
          hideUnsupportedPollingRates: true,
          hideMotionSync: true,
          hideRippleControl: true,
          hideSleepCard: true,
          hideSignalCard: true,
          hideAdvancedLighting: true,
          showAdvancedSection: true,
          ...(onboard && onboard.stages.length > 0
            ? {
              dpiStageEditor: {
                maxStages: onboard.stages.length,
                countEditable: false,
                minDpi: mouse!.dpiMin,
                maxDpi: mouse!.dpiMax,
                stepDpi: DPI_OPTION_STEP,
              },
            }
            : {}),
          pollingNote: "Changing the polling rate makes the mouse re-enumerate; use iCUE for that until reconnect handling lands.",
          defaultDisplayName: `Corsair ${name}`,
          statusNote: mouse!.writesNeedSoftwareMode
            ? "Lighting brightness and onboard DPI stages can be changed here. Polling rate is read-only for now."
            : "Lift-off distance, angle snapping and lighting brightness are stored on the mouse. Live DPI changes are lost when the mouse is unplugged.",
        }
        : {
          family: "corsair-bragi",
          settingsReady: false,
          valuesVerified: dpiX !== null,
          defaultDisplayName: `Corsair ${name}`,
          statusNote: dpiX === null
            ? "Identified the mouse, but it did not answer the DPI read. Close iCUE, reconnect the mouse, and add it again."
            : software
              ? "Read-only while iCUE has the mouse in software mode. Close iCUE to change settings here."
              : mouse?.writesCableOnly && receiver
                ? "Read-only through the receiver. Connect the mouse with its cable to change settings."
              : extras.length > 0
                ? "Read-only for now: DPI, polling rate, brightness and angle snapping are read from the mouse but cannot be changed here yet."
                : "Read-only for now: DPI, polling rate and battery are read from the mouse but cannot be changed here yet.",
        },
    };
  }

  /**
   * Reads the onboard profile the way this mouse needs it: the SCIMITAR ELITE
   * WIRELESS SE answers resource opens only in software mode, so the read runs
   * between `mode 2` and `mode 1` on handle 0 (as iCUE does) and is cached for
   * a minute. A mouse already in software mode (iCUE running) is left alone.
   */
  private readLighting = true;

  private assertWritableLightingLayers(): void {
    if (this.lightingState === "unsupported") {
      throw new Error("This onboard profile uses a lighting effect OpenMouse doesn't support yet. Brightness can still be changed here.");
    }
    if (this.lightingState === "unreadable") {
      throw new Error("The mouse's lighting layers could not be read completely. Reconnect the mouse and try again.");
    }
  }

  private applyOnboardState(
    onboard: OnboardProfile | null,
    stage: number | null,
    brightnessPercent: number | null,
    slot = this.lastSlot,
  ): void {
    const lightingState: OnboardLightingState = onboard
      ? onboard.lightingState
      : this.lastMouse?.onboardProfileFs
        ? "unreadable"
        : "complete";
    this.lightingState = lightingState;
    this.onboardHydrated = onboard !== null && lightingState !== "unreadable";
    this.lastStages = onboard?.stages ?? [];
    this.lastSettingsResourceId = onboard?.settingsResourceId ?? null;
    let remembered = dedicatedZoneMemory.get(this.device);
    if (!remembered) {
      remembered = new Map();
      dedicatedZoneMemory.set(this.device, remembered);
    }
    const keyFor = (resourceId: number) => `${slot}:${resourceId}`;
    const previousDedicated = new Map<string, number>(remembered);
    for (const prev of this.lastLightingLayers) {
      if (prev.dedicatedZoneId !== undefined) previousDedicated.set(keyFor(prev.resourceId), prev.dedicatedZoneId);
    }
    const nextLayers = onboard?.lightingLayers ?? [];
    if (nextLayers.length > 1) {
      for (const entry of nextLayers) {
        const key = keyFor(entry.resourceId);
        if (entry.layer.zones.length === 1) {
          entry.dedicatedZoneId = entry.layer.zones[0]!;
        } else if (entry.layer.zones.length === 0 && previousDedicated.has(key)) {
          entry.dedicatedZoneId = previousDedicated.get(key)!;
        } else if (entry.layer.zones.length > 1) {
          remembered.delete(key);
        }
        if (entry.dedicatedZoneId !== undefined) remembered.set(key, entry.dedicatedZoneId);
      }
    }
    this.lastLightingLayers = nextLayers;
    for (const entry of this.lastLightingLayers) {
      if (entry.layer.kind === "static") this.lastStaticColor = entry.layer.color;
      if (entry.layer.kind === "spectrum") this.lastSpectrumSpeed = entry.layer.speed;
    }
    const activeStageEntry = stage !== null ? this.lastStages.find((entry) => entry.slot === stage) : undefined;
    if (activeStageEntry) this.lastActiveStageColor = activeStageEntry.color;
    // Only seed `lastSideColor` from `0x0049` before the first write in this session;
    // once we strip `0x0049` and paint LED 3 via `0x0001`, keep our painted colour.
    if (this.lastSideColor === null && onboard?.profileIndicatorColor && onboard.profileIndicatorColor !== "#000000") {
      this.lastSideColor = onboard.profileIndicatorColor;
      this.lastNonZeroSideColor = onboard.profileIndicatorColor;
    }
    if (brightnessPercent !== null) {
      this.lastBrightness = brightnessPercent;
      if (brightnessPercent > 0) this.lastNonZeroBrightness = brightnessPercent;
    }
  }

  /** Lazily loads onboard profile, brightness, and active stage for hosts that construct a fresh client per write. */
  private async hydrateOnboardState(slot: number, mouse: CorsairBragiMouse): Promise<void> {
    const extras = mouse.extraProperties ?? [];
    const brightnessRaw = extras.includes("brightness") ? await this.value(slot, CORSAIR_BRAGI_PROPERTY.brightness) : null;
    const stage = extras.includes("dpiStage") ? await this.value(slot, CORSAIR_BRAGI_PROPERTY.dpiStage) : null;
    const brightnessPercent = brightnessRaw === null ? null : corsairBragiDecode.brightnessPercent(brightnessRaw);
    const onboard = await this.readOnboardProfileFor(slot, mouse, CORSAIR_BRAGI_MODE.hardware);
    this.lastMouse = mouse;
    this.applyOnboardState(onboard, stage, brightnessPercent, slot);
  }

  private async readOnboardProfileFor(
    slot: number,
    mouse: CorsairBragiMouse,
    mode: number | null,
  ): Promise<OnboardProfile | null> {
    const access = mouse.resourceAccess;
    this.resourceHandle = access?.handle ?? CORSAIR_BRAGI_GENERIC_HANDLE;
    this.strictResourceClose = access !== undefined;
    this.profileLayout = mouse.profileLayout;
    this.profileHeaderId = mouse.profileHeaderId;
    this.readLighting = (mouse.lightingZones?.length ?? 0) > 0;
    if (!access?.softwareMode) return await this.readOnboardProfile(slot);
    if (mode !== CORSAIR_BRAGI_MODE.hardware) return null;
    const cached = this.onboardCache?.slot === slot ? this.onboardCache : null;
    // The wired IRONCLAW is read once per connection, so a poll does not keep switching its mode.
    // A read that fails is retried once, then left alone until reconnect.
    if (cached && mouse.writesNeedSoftwareMode && (cached.ok || cached.failures >= ONBOARD_MODE_SWITCH_ATTEMPTS)) return cached.value;
    if (cached && Date.now() - cached.at < (cached.ok ? ONBOARD_CACHE_MS : ONBOARD_RETRY_MS)) return cached.value;
    let read: OnboardProfile | null = null;
    try {
      read = await this.withSoftwareMode(slot, () => this.readOnboardProfile(slot));
    } catch {
      // A failed read may be retried after ONBOARD_RETRY_MS; the status itself still comes back.
    }
    // A failed read keeps the last good profile, if there is one, instead of hiding the DPI.
    const value = read ?? cached?.value ?? null;
    const failures = read !== null ? 0 : (cached?.failures ?? 0) + 1;
    this.onboardCache = { at: Date.now(), slot, value, ok: read !== null, failures };
    return value;
  }

  /**
   * Runs `fn` between `mode 2` and `mode 1`. The slot counts as owed from the moment `mode 2` is sent until
   * hardware mode is read back, so a failed `mode 1` is retried by `reconcileOwedMode` on the next status read
   * or write. Only an error from `fn` or from `mode 2` is thrown; a restore that fails is retried, not thrown.
   */
  private async withSoftwareMode<T>(slot: number, fn: () => Promise<T>): Promise<T> {
    this.softwareModeOwed.add(slot);
    try {
      await this.set(corsairBragiEncode.setMode(slot, CORSAIR_BRAGI_MODE.software, this.packetSize), CORSAIR_BRAGI_PROPERTY.mode);
      return await fn();
    } finally {
      await this.restoreHardwareMode(slot);
    }
  }

  /** `SET mode 1`, then a GET to confirm. The slot stays owed unless hardware mode is read back. Never throws. */
  private async restoreHardwareMode(slot: number): Promise<number | null> {
    await this.set(corsairBragiEncode.setMode(slot, CORSAIR_BRAGI_MODE.hardware, this.packetSize), CORSAIR_BRAGI_PROPERTY.mode).catch(() => undefined);
    const mode = await this.value(slot, CORSAIR_BRAGI_PROPERTY.mode);
    if (mode !== null) this.lastMode = mode;
    if (mode === CORSAIR_BRAGI_MODE.hardware) this.softwareModeOwed.delete(slot);
    return mode;
  }

  /**
   * Called with a freshly read mode. When this client still owes the slot a return to hardware mode, retry it
   * before the mode is reported or acted on as iCUE's. A mouse that was in software mode before this client
   * touched it is never owed, so it is left alone.
   */
  private async reconcileOwedMode(slot: number, mode: number | null): Promise<number | null> {
    if (!this.softwareModeOwed.has(slot)) return mode;
    if (mode === CORSAIR_BRAGI_MODE.hardware) {
      this.softwareModeOwed.delete(slot);
      return mode;
    }
    return (await this.restoreHardwareMode(slot)) ?? mode;
  }

  private softwareModeMessage(slot: number): string {
    return this.softwareModeOwed.has(slot)
      ? "This app could not return the mouse to hardware mode yet. Try again in a moment."
      : "iCUE has the mouse in software mode. Close iCUE before changing settings here.";
  }

  /**
   * Reads the active onboard profile's name, DPI stage table, and hardware
   * lighting layers via Bragi filesystem handles (`0x000f` → profile header →
   * `0xd43d` settings + `0x6c69` lighting list). Returns null if unavailable.
   */
  private async readOnboardProfile(slot: number): Promise<OnboardProfile | null> {
    let profileIds: number[];
    if (this.profileHeaderId !== undefined) {
      profileIds = [this.profileHeaderId];
    } else {
      const listData = await this.readResource(slot, CORSAIR_BRAGI_RESOURCE.profileList);
      if (!listData) return null;
      profileIds = corsairBragiDecode.profileList(listData);
    }
    if (profileIds.length === 0) return null;

    let activeHeader = null;
    let unreadableHeader = false;
    for (const profileId of profileIds) {
      // The SCIMITAR ELITE WIRELESS SE lists five profile slots and fills only the first.
      if (profileId === 0) continue;
      const headerData = await this.readResource(slot, profileId);
      if (!headerData) {
        unreadableHeader = true;
        continue;
      }
      const header = corsairBragiDecode.profileHeader(headerData);
      if (!header) {
        unreadableHeader = true;
        continue;
      }
      if (!activeHeader || header.activeFlag !== 0) {
        activeHeader = header;
        if (header.activeFlag !== 0) break;
      }
    }
    if (!activeHeader || activeHeader.settingsId === 0) return null;
    if (unreadableHeader && activeHeader.activeFlag === 0) return null;

    const settingsData = await this.readResource(slot, activeHeader.settingsId);
    const parsed = settingsData ? corsairBragiDecode.profileSettings(settingsData, this.profileLayout) : null;

    const lightingLayers: StoredLightingLayer[] = [];
    let hasLightingReadError = false;
    let hasUnsupportedLighting = false;
    if (activeHeader.lightingListId !== 0 && this.readLighting) {
      const listBytes = await this.readResource(slot, activeHeader.lightingListId);
      if (!listBytes) {
        hasLightingReadError = true;
      } else {
        const entries = corsairBragiDecode.lightingList(listBytes);
        for (const entry of entries) {
          if (entry.resourceId === 0) continue;
          const layerBytes = await this.readResource(slot, entry.resourceId);
          if (!layerBytes) {
            hasLightingReadError = true;
            continue;
          }
          const layer = corsairBragiDecode.lightingLayer(layerBytes);
          if (layer) lightingLayers.push({ resourceId: entry.resourceId, layer });
          else hasUnsupportedLighting = true;
        }
      }
    }

    const lightingState: OnboardLightingState = hasLightingReadError
      ? "unreadable"
      : hasUnsupportedLighting
        ? "unsupported"
        : "complete";

    if (!parsed && lightingLayers.length === 0) return null;
    return {
      profileName: activeHeader.name || null,
      settingsResourceId: activeHeader.settingsId || null,
      profileIndicatorColor: parsed?.profileIndicatorColor ?? null,
      stages: parsed?.stages ?? [],
      sniper: parsed?.sniper ?? null,
      lightingLayers,
      lightingState,
    };
  }

  /** Opens a Bragi resource on the generic handle, writes all bytes, and closes it. */
  private async writeResource(slot: number, resourceId: number, data: Uint8Array): Promise<void> {
    const handle = this.resourceHandle;
    await this.exchange(
      corsairBragiEncode.openHandle(slot, handle, resourceId, this.packetSize),
      resourceId,
      "answer",
    );
    try {
      for (const packet of corsairBragiEncode.writeHandle(slot, handle, data, this.packetSize)) {
        await this.exchange(packet, resourceId, "acknowledge");
      }
    } finally {
      await this.exchange(
        corsairBragiEncode.closeHandle(slot, handle, this.packetSize),
        resourceId,
        "acknowledge",
      ).catch(() => undefined);
    }
  }

  /** Opens a Bragi resource on the generic handle, reads all bytes, and closes it. */
  private async readResource(slot: number, resourceId: number): Promise<Uint8Array | null> {
    const handle = this.resourceHandle;
    const opened = await this.exchange(
      corsairBragiEncode.openHandle(slot, handle, resourceId, this.packetSize),
      resourceId,
      "answer",
    ).then(() => true, () => false);
    if (!opened) return null;

    const data = await this.readOpenHandle(slot, handle, resourceId);
    const closed = await this.closeResource(slot, handle, resourceId);
    // Handle 0 stays open when the close is lost, and the next open then fails with status 3. Do not report this
    // read as a success on a mouse where that happens.
    if (!closed && this.strictResourceClose) return null;
    return data;
  }

  /** Probes and reads an open handle. Null on any failure; the caller closes the handle. */
  private async readOpenHandle(slot: number, handle: number, resourceId: number): Promise<Uint8Array | null> {
    try {
      const probeReply = await this.exchange(
        corsairBragiEncode.probeHandle(slot, handle, this.packetSize),
        resourceId,
        "answer",
      );
      const size = corsairBragiDecode.handleSize(probeReply);
      if (size === 0 || size > MAX_ONBOARD_RESOURCE_BYTES) return null;

      const out = new Uint8Array(size);
      let offset = 0;
      const maxChunk = Math.max(1, this.packetSize - 3);
      while (offset < size) {
        const chunkReply = await this.exchange(
          corsairBragiEncode.readHandle(slot, handle, this.packetSize),
          resourceId,
          "answer",
        );
        if (chunkReply.length - 3 < Math.min(size - offset, maxChunk)) return null;
        const take = Math.min(size - offset, Math.min(maxChunk, Math.max(0, chunkReply.length - 3)));
        if (take === 0) return null;
        out.set(chunkReply.subarray(3, 3 + take), offset);
        offset += take;
      }
      return out;
    } catch {
      return null;
    }
  }

  /** Closes a handle, retrying once. True when a close was acknowledged. */
  private async closeResource(slot: number, handle: number, resourceId: number): Promise<boolean> {
    for (let attempt = 0; attempt < RESOURCE_CLOSE_ATTEMPTS; attempt += 1) {
      const closed = await this.exchange(
        corsairBragiEncode.closeHandle(slot, handle, this.packetSize),
        resourceId,
        "acknowledge",
      ).then(() => true, () => false);
      if (closed) return true;
    }
    return false;
  }

  private requireWritable(capability: CorsairBragiWritableProperty, label: string): { slot: number; mouse: CorsairBragiMouse } {
    const mouse = this.lastMouse ?? CORSAIR_BRAGI_MICE.get(this.device.productId) ?? null;
    if (!mouse || !this.writesFor(mouse).includes(capability)) {
      throw new Error(`This Corsair mouse does not support changing ${label} yet.`);
    }
    // A mode this client still owes a return from is retried by `ensureHardwareMode`, so it does not block here.
    if (this.lastMode === CORSAIR_BRAGI_MODE.software && !this.softwareModeOwed.has(this.lastSlot)) {
      throw new Error(this.softwareModeMessage(this.lastSlot));
    }
    return { slot: this.lastSlot, mouse };
  }

  /** The mouse's `verifiedWrites` on this connection. */
  private writesFor(mouse: CorsairBragiMouse | null | undefined): readonly CorsairBragiWritableProperty[] {
    if (mouse?.writesCableOnly && CORSAIR_BRAGI_RECEIVERS.has(this.device.productId)) return [];
    return mouse?.verifiedWrites ?? [];
  }

  /** Sends SETs the way this mouse accepts them. Callers read back afterwards, in hardware mode. */
  private async sendWrite(slot: number, mouse: CorsairBragiMouse, write: () => Promise<void>): Promise<void> {
    if (!mouse.writesNeedSoftwareMode) return await write();
    await this.withSoftwareMode(slot, write);
    this.assertReturnedToHardwareMode(slot);
  }

  /** Throws while the mouse is still in the software mode this client put it in. The next write retries the return. */
  private assertReturnedToHardwareMode(slot: number): void {
    if (this.softwareModeOwed.has(slot)) throw new Error(this.softwareModeMessage(slot));
  }

  /** Confirms the mouse is currently in hardware mode before sending a write. */
  private async ensureHardwareMode(slot: number): Promise<void> {
    const mode = await this.reconcileOwedMode(slot, await this.value(slot, CORSAIR_BRAGI_PROPERTY.mode));
    if (mode !== null) this.lastMode = mode;
    if (mode === CORSAIR_BRAGI_MODE.software) {
      throw new Error(this.softwareModeMessage(slot));
    }
    if (mode !== CORSAIR_BRAGI_MODE.hardware) {
      throw new Error("Could not confirm the Corsair mouse is in hardware mode before writing.");
    }
  }

  /** A property's value, or null when the mouse refuses it or stays silent. */
  private async value(slot: number, property: number): Promise<number | null> {
    return await this.get(slot, property).then((reply) => corsairBragiDecode.reply(reply).value, () => null);
  }

  /** One GET: send, then wait for the matching reply. Throws on a non-zero status or a timeout. */
  private async get(slot: number, property: number): Promise<Uint8Array> {
    return await this.exchange(corsairBragiEncode.get(slot, property, this.packetSize), property, "answer");
  }

  /** One SET: send, then wait for the matching ack. Throws on a non-zero status or a timeout. */
  private async set(request: Uint8Array, property: number): Promise<void> {
    await this.exchange(request, property, "acknowledge");
  }

  private async exchange(request: Uint8Array, property: number, verb: "answer" | "acknowledge"): Promise<Uint8Array> {
    this.inbox = [];
    await this.device.sendReport(0, request.buffer as ArrayBuffer);
    const deadline = Date.now() + REPLY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const reply = this.inbox.find((candidate) => corsairBragiIsReplyTo(request, candidate));
      if (reply) {
        const { status } = corsairBragiDecode.reply(reply);
        if (status !== 0) throw new Error(`Corsair property 0x${hex(property, 2)}: ${corsairBragiStatusText(status)}.`);
        return reply;
      }
      await delay(REPLY_POLL_MS);
    }
    throw new Error(`The Corsair mouse did not ${verb} property 0x${hex(property, 2)}.`);
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(() => undefined, () => undefined);
    return await result;
  }
}

/**
 * Which receiver slot to talk to. `connected` lists the slots the receiver
 * reports as connected, ascending, or is null when that read failed; a failed
 * read falls back to slot 1, the one iCUE used, in case this receiver does not
 * answer 0x36 at all. Null means no mouse to talk to.
 */
function pickSlot(connected: number[] | null): number | null {
  // ponytail: lowest connected slot; read 0x12 per slot if a keyboard ever shares the receiver.
  if (connected === null) return 1;
  return connected[0] ?? null;
}

function identityOnly(name: string, note: string): MouseStatus {
  return {
    brand: "Corsair",
    name,
    batteryPercent: null,
    batteryState: "Unknown",
    dpi: 0,
    pollingRateHz: 0,
    activeProfile: null,
    connectionType: "Wireless",
    connectionDetail: name,
    liftOffDistance: null,
    firmware: [],
    ui: { family: "corsair-bragi", settingsReady: false, valuesVerified: false, defaultDisplayName: `Corsair ${name}`, statusNote: note },
  };
}

function assertDpiInRange(dpi: number, mouse: CorsairBragiMouse): void {
  if (!Number.isInteger(dpi) || dpi < mouse.dpiMin || dpi > mouse.dpiMax) {
    throw new Error(`Corsair DPI must be ${mouse.dpiMin}–${mouse.dpiMax.toLocaleString("en-US")}.`);
  }
}

/**
 * Resolves a staged `MouseLighting` update to a brightness percentage (0–100).
 * The lighting card sends the full merged object whether the user clicked the
 * Off/Static pill or one of the brightness presets, so an explicit brightness
 * change wins over a stale mode pill (e.g. picking 66 % while Off turns lights on).
 */
function resolveBrightnessTarget(
  next: MouseLighting,
  lastBrightness: number | null,
  lastNonZeroBrightness: number,
): number {
  if (next.brightness != null && next.brightness !== lastBrightness) return next.brightness;
  if (next.mode === "Off") return 0;
  if (next.mode && (next.brightness == null || next.brightness === 0)) return lastNonZeroBrightness;
  if (next.brightness != null) return next.brightness;
  throw new Error("Corsair lighting brightness is missing.");
}

function buildLightingZones(
  zoneDefs: readonly CorsairBragiLightingZoneDef[],
  layers: readonly StoredLightingLayer[],
  brightness: number,
  fallbackColor: string,
  fallbackSpeed: number,
  sideColor: string | null,
  fallbackSideColor: string,
): MouseLighting[] {
  const primary = layers[0]!.layer;
  const anyPrimaryLit = brightness > 0 && layers.some((entry) => entry.layer.zones.some((id) => id !== SIDE_KEYPAD_LED_ID));
  const anyLit = anyPrimaryLit || (brightness > 0 && sideColor !== null);
  const allZone: MouseLighting = {
    zone: "All zones",
    modes: [...LIGHTING_MODES],
    mode: !anyLit ? "Off" : primary.kind === "static" ? "Static" : "Spectrum",
    color: primary.kind === "static" ? primary.color : fallbackColor,
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: ["Spectrum"],
    speeds: [...CORSAIR_BRAGI_LIGHTING_SPEEDS],
    speed: primary.kind === "spectrum" ? primary.speed : fallbackSpeed,
    brightness,
    brightnessLevels: [...CORSAIR_BRAGI_BRIGHTNESS_LEVELS],
  };
  const perZone = zoneDefs.map((zoneDef, index): MouseLighting => {
    if (zoneDef.id === SIDE_KEYPAD_LED_ID) {
      const lit = brightness > 0 && sideColor !== null;
      return {
        zone: zoneDef.name,
        group: "Zone",
        hardwareZoneId: index + 1,
        modes: [...SIDE_KEYPAD_MODES],
        mode: lit ? "Static" : "Off",
        color: sideColor ?? fallbackSideColor,
        color2: null,
        colorModes: ["Static"],
        dualColorModes: [],
        reactiveModes: [],
        speeds: [],
        speed: null,
        brightness,
        brightnessLevels: [...CORSAIR_BRAGI_BRIGHTNESS_LEVELS],
        writeOnly: true,
      };
    }
    const dedicatedEntry = layers.find((entry) => entry.dedicatedZoneId === zoneDef.id);
    if (dedicatedEntry) {
      const dedicated = dedicatedEntry.layer;
      const lit = brightness > 0 && dedicated.zones.includes(zoneDef.id);
      return {
        zone: zoneDef.name,
        group: "Zone",
        hardwareZoneId: index + 1,
        modes: [...LIGHTING_MODES],
        mode: !lit ? "Off" : dedicated.kind === "static" ? "Static" : "Spectrum",
        color: dedicated.kind === "static" ? dedicated.color : fallbackColor,
        color2: null,
        colorModes: ["Static"],
        dualColorModes: [],
        reactiveModes: ["Spectrum"],
        speeds: [...CORSAIR_BRAGI_LIGHTING_SPEEDS],
        speed: dedicated.kind === "spectrum" ? dedicated.speed : fallbackSpeed,
        brightness,
        brightnessLevels: [...CORSAIR_BRAGI_BRIGHTNESS_LEVELS],
      };
    }
    // Shared hardware layer (e.g. single 0x6d72 layer covering Logo, Scroll
    // wheel, and Front): expose only Off / active-effect toggle so editing this
    // zone never silently overwrites the colour or effect of sibling zones.
    const owner = layers.find((entry) => entry.dedicatedZoneId === undefined && entry.layer.zones.includes(zoneDef.id))?.layer ?? null;
    const lit = brightness > 0 && owner !== null;
    const sharedLayer = owner ?? primary;
    const sharedMode: MouseLightingMode = sharedLayer.kind === "static" ? "Static" : "Spectrum";
    return {
      zone: zoneDef.name,
      group: "Zone",
      hardwareZoneId: index + 1,
      modes: ["Off", sharedMode],
      mode: lit ? sharedMode : "Off",
      color: sharedLayer.kind === "static" ? sharedLayer.color : fallbackColor,
      color2: null,
      colorModes: [],
      dualColorModes: [],
      reactiveModes: [],
      speeds: [],
      speed: null,
      brightness,
      brightnessLevels: [...CORSAIR_BRAGI_BRIGHTNESS_LEVELS],
    };
  });
  return [allZone, ...perZone];
}

function buildUpdatedLayer(
  existing: CorsairBragiLightingLayer,
  next: MouseLighting,
  singleZoneId: number | null,
  isSharedSingleZone: boolean,
  allZoneIds: readonly number[],
  fallbackColor: string,
  fallbackSpeed: number,
  brightnessOnlyCandidate: boolean,
): CorsairBragiLightingLayer {
  // Brightness-only updates (including raising brightness from 0 % while the
  // UI carries the stale "Off" mode reported at 0 % brightness) must preserve
  // existing zone membership and effect settings.
  if (brightnessOnlyCandidate && next.mode === "Off") {
    return existing;
  }

  const zones = singleZoneId === null
    ? [...allZoneIds]
    : next.mode === "Off"
      ? existing.zones.filter((id) => id !== singleZoneId)
      : existing.zones.includes(singleZoneId)
        ? [...existing.zones]
        : [...existing.zones, singleZoneId];

  // For a single zone inside a shared layer, only toggle that zone's
  // membership without altering the shared colour, opacity, or effect.
  if (isSharedSingleZone) {
    return existing.kind === "static"
      ? { ...existing, zones }
      : { ...existing, zones };
  }

  if (next.mode === "Off") {
    if (singleZoneId !== null) {
      return existing.kind === "static"
        ? { ...existing, zones }
        : { ...existing, zones };
    }
    return existing;
  }

  // Skip flash writes when the user only changed global brightness.
  if (brightnessOnlyCandidate) {
    const existingMode = existing.kind === "static" ? "Static" : "Spectrum";
    const zoneAlreadyPresent = singleZoneId === null || existing.zones.includes(singleZoneId);
    if (next.mode == null) return existing;
    if (next.mode === existingMode && zoneAlreadyPresent) {
      if (existing.kind === "static" && (next.color == null || next.color.toLowerCase() === existing.color)) return existing;
      if (existing.kind === "spectrum" && (next.speed == null || next.speed === existing.speed)) return existing;
    }
  }

  if (next.mode === "Spectrum") {
    const rawSpeed = next.speed ?? (existing.kind === "spectrum" ? existing.speed : fallbackSpeed);
    const speed = Math.max(1, Math.min(3, Math.round(rawSpeed)));
    const direction = existing.kind === "spectrum" ? existing.direction : 0x04;
    return { kind: "spectrum", speed, direction, zones };
  }

  const color = (next.color ?? (existing.kind === "static" ? existing.color : fallbackColor)).toLowerCase();
  return { kind: "static", color, opacity: 100, zones };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function hasCommandCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some((collection) =>
    (collection.usagePage === CORSAIR_BRAGI_USAGE_PAGE && collection.outputReports.length > 0)
    || hasCommandCollection(collection.children));
}

function hex(value: number, digits: number): string {
  return value.toString(16).padStart(digits, "0");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
