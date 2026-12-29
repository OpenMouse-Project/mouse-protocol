import {
  WE_CMD_READ_EEPROM,
  WE_CMD_WRITE_EEPROM,
  WE_REPORT_ID,
  weBuildCmdPayload,
  wePackScalarPair,
  weReportChecksum,
  weUnpackScalarPair,
} from "@openmouse/protocol/endgame-gear-we";
import type { MouseStatus } from "../mouse-types.ts";
import { VENDOR_ID } from "../vendors.ts";
import {
  ATK_COMPX_COMMAND,
  ATK_BUTTON_CLASS,
  ATK_R1_BUTTONS,
  ATK_R1_MACRO_MAX_ACTIONS,
  ATK_R1_MACRO_BASE,
  ATK_R1_MACRO_SLOT_COUNT,
  ATK_R1_MACRO_SLOT_LENGTH,
  ATK_R1_MACRO_START_TYPES,
  ATK_R1_PROFILE_COUNT,
  ATK_SENSOR_PERFORMANCE_REGISTER,
  ATK_ANTI_MISTOUCH_MAX_MS,
  ATK_A9_ANTI_MISTOUCH_MAX_MS,
  ATK_ANTI_MISTOUCH_OFFSET,
  ATK_VXE_R1_ANGLE_SELECTOR,
  ATK_VXE_R1_DEBOUNCE_SELECTOR,
  ATK_VXE_R1_LOD_SELECTOR,
  ATK_VXE_R1_POLLING_RATES,
  ATK_VXE_R1_SETTINGS_REGISTER,
  ATK_SENSORS,
  ATK_LIFT_OFF_MIN_CODE,
  ATK_LIFT_OFF_MAX_CODE,
  ATK_GET_DONGLE_LIGHT_COMMAND,
  atkButtonAction,
  atkBuildReceiverPairRequest,
  atkBuildSetCurrentProfile,
  atkBuildDongleLight,
  atkDecodeAntiMistouch,
  atkDecodeDpiQuickToggle,
  ATK_DPI_QUICK_TOGGLE_OFFSET,
  atkDecodeDongleLightMode,
  atkDecodeLiftOff,
  atkDecodeSensorMode,
  atkDecodeButtonAssignment,
  atkDecodeCurrentProfile,
  atkDecodePairingStatus,
  atkDecodeReceiverStatus,
  atkDecodeVxeR1PollingCode,
  atkDpiOptionsForSensor,
  atkDpiStageLength,
  atkPackDpiStage,
  atkPackDpiStageForSensor,
  atkPackAtkR1MacroTable,
  atkPackButtonAssignment,
  atkUnpackAtkR1MacroActions,
  atkPackSensorMode,
  atkPackAntiMistouch,
  atkPackDpiQuickToggle,
  atkPackVxeR1LiveSetting,
  atkPackVxeR1PollingSetting,
  atkUnpackDpiStage,
  atkUnpackDpiStageForSensor,
  type AtkR1MacroStepInput,
  type AtkButtonAssignment,
  type AtkButtonAction,
} from "@openmouse/protocol/atk";
import { type AtkProduct, ATK_COMPX_PRODUCT_IDS, ATK_COMPX_PRODUCTS, ATK_VENDOR_PAGE_PRODUCT_IDS, ATK_PRODUCTS, atkCatalogDevice, atkCatalogSensorForCidMid, atkCatalogSensorToSensor, atkProductFor } from "./products.ts";
import type { AtkDeviceDescriptor, AtkDeviceFeatures } from "./device-catalog.generated.ts";
import type { AtkSensor } from "@openmouse/protocol/atk";

// ATK mice (A9 family and siblings) use the same OEM framing as the Endgame
// Gear WE series — 16-byte EEPROM commands on report 0x08 — but carry them on
// output/input reports rather than feature reports.
const BATTERY_COMMAND = 0x04;
const VERSION_COMMAND = 0x12;
const CIDMID_COMMAND = 0x10;
const SET_LONG_RANGE_COMMAND = 0x16;
const GET_LONG_RANGE_COMMAND = 0x17;
const FRAME_LENGTH = 16;
const DATA_OFFSET = 5;
const MAX_DATA_LENGTH = 10;
const REPLY_TIMEOUT_MS = 500;
const WRITE_SETTLE_MS = 10;
const READBACK_ATTEMPTS = 6;
const READBACK_RETRY_DELAY_MS = 150;
const R1_LIVE_WRITE_SETTLE_MS = 250;
const R1_PROFILE_SWITCH_SETTLE_MS = 100;
const MAX_IDENTIFY_ATTEMPTS = 3;

// The VXE R1 SE/SE+ ships its "Wireless mouse -1k dongle" under 0x373b:0x1085
// (Beken MCU). It shares the A9 EEPROM map for DPI/advanced/lod, but the poll
// rate lives in the live-settings row; see the codec for the full story.
const VXE_R1_RECEIVER_PID = 0x1085;
const VXE_R1_PRO_MAX_RECEIVER_PID = 0xf58a;
const VXE_R1_PRO_MAX_MOUSE_PID = 0xf58c;
const VXE_R1_COMPX_RECEIVER_PID = 0xf58e;
const VXE_R1_COMPX_MOUSE_PID = 0xf58f;
// ATK HUB's generic "NK Mouse Dongle" / "NK mouse NANO dongle" NearLink
// receivers (0x10c9 and 0x133f, used by A9 NearLink and VXE R1 SE+ HyperCore).
const NEARLINK_RECEIVER_PIDS: ReadonlySet<number> = new Set([0x10c9, 0x133f]);
// "Wireless mouse 8k dongle-L" for the F1 V3 Ultimate+ (0x1278), sharing the
// 16-byte WE frames on 0xff02:0x02 with the R1 telemetry transport.
const ATK_F1_V3_8K_RECEIVER_PID = 0x1278;
// Known ATK receivers under VID 0x373b: VXE R1 1K dongle (0x1085),
// MAD 8K Dongle (0x1040, paired with MAD R / MAD R Major+), F1 V3 8K dongle
// (0x1278), and NearLink dongles.
const ATK_RECEIVER_PIDS: ReadonlySet<number> = new Set([
  VXE_R1_RECEIVER_PID,
  0x1040,
  ATK_F1_V3_8K_RECEIVER_PID,
  ...NEARLINK_RECEIVER_PIDS,
]);
const R1_SETTINGS_LENGTH = 4;

// Byte addresses in the mouse's configuration EEPROM.
const REGISTER = {
  // 0x0000: polling rate, DPI stage count, active DPI stage (value/checksum pairs).
  system: 0x0000,
  liftOffDistance: 0x000a,
  // Four bytes per DPI stage.
  dpiBase: 0x000c,
  paw3955DpiBase: 0x1b00,
  dpiColorBase: 0x002c,
  dpiLighting: 0x004c,
  // 0x00a9: debounce, motion sync, sleep timer, linear correction, ripple control.
  advanced: 0x00a9,
  // 0x00bd: angle tuning degrees, then the angle-snapping enable flag.
  angle: 0x00bd,
  sensorPerformance: 0x00b5,
} as const;

const SYSTEM_LENGTH = 6;
const R1_SYSTEM_ROW_LENGTH = 10;
const ADVANCED_LENGTH = 10;
const ANGLE_LENGTH = 4;
const DPI_STAGE_LENGTH = 4;
const MAX_DPI_STAGES = 6;
const R1_MAX_DPI_STAGES = 8;

const DPI_MIN = 50;
const DPI_MAX = 42000;
const DEBOUNCE_MAX_MS = 15;
// The R1 accepts 1-20 ms in its live-settings debounce entry (per OpenVXE).
const R1_DEBOUNCE_MAX_MS = 20;
const SLEEP_STEP_SECONDS = 10;
const SLEEP_SECONDS: readonly number[] = [30, 60, 120, 300, 600, 1800];
const R1_SLEEP_SECONDS: readonly number[] = [30, 60, 120, 180, 300, 1200, 1500, 1800];
const R1_DEBOUNCE_MILLISECONDS: readonly number[] = [0, 1, 2, 4, 8, 15, 20];
const R1_SENSOR_PERFORMANCE_LENGTH = 6;
const R1_DPI_LIGHTING_LENGTH = 8;
const R1_DPI_COLOR_GROUP_LENGTH = 8;
const R1_DPI_BRIGHTNESS = [0x10, 0x80, 0xff] as const;
const R1_DPI_SPEED = [1, 3, 5] as const;

const POLLING_RATES: ReadonlyArray<readonly [number, number]> = [
  [0x08, 125],
  [0x04, 250],
  [0x02, 500],
  [0x01, 1000],
  [0x10, 2000],
  [0x20, 4000],
  [0x40, 8000],
];

type LiftOffDistance = NonNullable<MouseStatus["liftOffDistance"]>;

/** Register codes are tenths of a millimetre offset by 6 (1 = 0.7 mm). */
const LIFT_OFF_CODES: ReadonlyArray<readonly [number, LiftOffDistance]> = [
  [1, "Low"],
  [4, "Medium"],
  [11, "High"],
];

/** R1 lift-off levels are 1 mm and 2 mm in the live-settings entry. */
const R1_LIFT_OFF_CODES: ReadonlyArray<readonly [number, LiftOffDistance]> = [
  [1, "Low"],
  [2, "High"],
];

/** X1 Pro Max and F1 Pro Max / PAW3950: 3 = 0.7 mm, 1 = 1 mm, 2 = 2 mm (ATK HUB). */
const PAW3950_LIFT_OFF_CODES: ReadonlyArray<readonly [number, LiftOffDistance]> = [
  [3, "Low"], [1, "Medium"], [2, "High"],
];

export class AtkHidClient {
  // Sleep is stored in 10-second units with no "never" value.
  readonly canDisableSleep = false;
  // Written out rather than a parameter property so node --test can strip types.
  readonly device: HIDDevice;

  private queue: Promise<unknown> = Promise.resolve();
  /** Serializes whole read/patch/write transactions on shared EEPROM rows. */
  private rowQueue: Promise<unknown> = Promise.resolve();
  private lastStatus: MouseStatus | null = null;
  private product: AtkProduct | null = null;
  private identified = false;
  private identifyAttempts = 0;
  /** Runtime CID/MID from command 0x10, e.g. "1,8". Null until identified. */
  private cidMid: string | null = null;
  /** Vendor catalog entry for this USB id, resolved lazily. */
  private catalog: AtkDeviceDescriptor | null = null;
  /** Whether the catalog lookup has run at least once. */
  private catalogResolved = false;
  /** CID/MID key the catalog entry was resolved for (null = USB id only). */
  private catalogResolvedFor: string | null = null;
  /** Last F1 Ultimate dongle-light mode written; that path has no readback. */
  private dongleLightCache: number | null = null;
  /** Incremented per stage-count call; only the newest call may publish its snapshot. */
  private dpiStageCountGeneration = 0;
  /** Incremented when an setter publishes or invalidates cached status fields. */
  private statusRevision = 0;
  private fieldRevisions = new Map<keyof MouseStatus, number>();

  constructor(device: HIDDevice) {
    this.device = device;
  }

  /**
   * Claims ATK/VXE config interfaces. The 0x55-framed transport was captured
   * on the 0xFF02:0x02 collection; the vendor HUB prefers 0xFF04:0x02 (and
   * 0xFF05:0x01 on NearLink) on the same composite device and never lists
   * 0xFF02, so the two are believed to coexist. Widening this to the vendor's
   * pages needs a collection dump to confirm the framing carries over.
   */
  static isSupported(device: HIDDevice): boolean {
    const search = (collection: HIDCollectionInfo): boolean =>
      (collection.usagePage === 0xff02 && collection.usage === 0x0002)
      || (device.vendorId === VENDOR_ID.atk && ATK_VENDOR_PAGE_PRODUCT_IDS.includes(device.productId)
        && ((collection.usagePage === 0xff04 && collection.usage === 0x0002)
          || (collection.usagePage === 0xff05 && collection.usage === 0x0001)))
      || collection.children.some(search);
    if (!device.collections.some(search)) return false;
    if (device.vendorId === VENDOR_ID.atk) return true;
    return device.vendorId === VENDOR_ID.vgn && ATK_COMPX_PRODUCT_IDS.includes(device.productId);
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    this.lastStatus = null;
    this.product = null;
    this.dongleLightCache = null;
    this.identified = false;
    this.identifyAttempts = 0;
    this.cidMid = null;
    this.catalog = null;
    this.catalogResolved = false;
    this.catalogResolvedFor = null;
    if (this.device.opened) await this.device.close();
  }

  /** ATK broadcasts are undocumented; the panel falls back to polling. */
  async startNotifications(): Promise<boolean> {
    return false;
  }

  displayName(): string {
    if (this.product) return `${this.product.brand} ${this.product.model}`;
    // Catalog-only mice show their real model name instead of the USB string.
    const catalog = this.catalogEntry();
    if (catalog) return catalog.model;
    const name = this.device.productName?.trim();
    if (!name) return "ATK";
    return /^atk/i.test(name) ? name : `ATK ${name}`;
  }

  deviceBrand(): AtkProduct["brand"] {
    return this.product?.brand
      ?? this.catalogEntry()?.brand
      ?? (/^vxe\b/i.test(this.device.productName || "") ? "VXE" : "ATK");
  }

  /**
   * A wired A9 still reports a battery level, so the receiver is identified by
   * its own product string instead: "ATK Nearlink Mouse Dongle" against the
   * mouse's own "ATK A9 PLUS 2.0 NK".
   */
  isWireless(): boolean {
    return (this.device.vendorId === VENDOR_ID.atk && ATK_RECEIVER_PIDS.has(this.device.productId))
      || (this.device.vendorId === VENDOR_ID.vgn
        && (this.device.productId === VXE_R1_PRO_MAX_RECEIVER_PID
          || this.device.productId === VXE_R1_COMPX_RECEIVER_PID))
      || /receiver|dongle/i.test(this.device.productName || "");
  }

  /** NearLink dongles: catalog-flagged models, HUB's generic NK receiver, or a product string naming the radio. */
  private receiverDetail(): string {
    const nearlink = this.features().isNearlink === true
      || (this.device.vendorId === VENDOR_ID.atk && NEARLINK_RECEIVER_PIDS.has(this.device.productId))
      || /\b(?:nearlink|nk)\b/i.test(this.device.productName || "");
    return nearlink ? "NearLink receiver" : "2.4 GHz receiver";
  }

  /** VXE R1-family devices using the shared EEPROM command framing. */
  isR1(): boolean {
    return this.product?.family === "r1"
      || this.usesSharedR1Transport();
  }

  maxDpi(): number {
    const sensor = this.sensorKey();
    return sensor ? ATK_SENSORS[sensor].maxDpi : DPI_MAX;
  }

  private isX1ProMax(): boolean {
    return this.product === ATK_PRODUCTS["2,39"];
  }

  /** F1 Pro Max (CID 2, MID 37): PAW3950 with the X1 Pro Max's row layout. */
  private isF1ProMax(): boolean {
    return this.product === ATK_PRODUCTS["2,37"];
  }

  /**
   * 0x373b mice whose stage, colour, lighting, button, profile, sensor-mode and
   * rotation rows were all exercised on hardware.
   */
  private hasVerifiedFullSettings(): boolean {
    return this.isA9Ultimate() || this.isF1ProMax();
  }

  /** Lift-off stored as three discrete PAW3950 codes instead of the continuous scale. */
  private usesPaw3950LiftOffCodes(): boolean {
    return this.isX1ProMax() || this.isF1ProMax();
  }

  /** A9 Plus Nearlink (CID 2, MID 83): PAW3395 under the same ATK HUB controller as the R1. */
  private isA9PlusNearlink(): boolean {
    return this.product === ATK_PRODUCTS["2,83"];
  }

  /** Lift-off stored as 1 = 1 mm and 2 = 2 mm rather than the continuous 0.7 mm scale. */
  private usesR1LiftOffCodes(): boolean {
    return this.isR1() || this.isA9PlusNearlink();
  }

  /**
   * Straight-line correction is the pair at offset 6 of the 0x00a9 advanced
   * row on these 0xff02 mice. Older A9-family entries store its switch in the
   * 0x00bd angle row, which newer firmware uses for rotation instead.
   */
  private usesAdvancedStraightLine(): boolean {
    return this.isR1() || this.sharesR1Settings() || this.isF1Ultimate() || this.isA9Ultimate() || this.isF1V3UltimatePlus();
  }

  /** ATK A9 Ultimate (CID 1, MID 3): PAW3950Ultra with the newer 0xff02 row layout. */
  private isA9Ultimate(): boolean {
    return this.product === ATK_PRODUCTS["1,3"];
  }

  /** ATK F1 V3 Ultimate+ (CID 1, MID 62): PAW3955Master on the 0x1278 8K dongle. */
  private isF1V3UltimatePlus(): boolean {
    return this.product === ATK_PRODUCTS["1,62"];
  }

  /**
   * The A9 Ultimate answers the receiver online command 0x03 through its
   * shared 8K dongle. Command 0x06 pairing status is only queried on the R1
   * receiver transport, where it has been captured.
   */
  private usesA9UltimateReceiverTelemetry(): boolean {
    return this.isA9Ultimate() && this.isWireless();
  }

  /** Dongle LED control: F1 Ultimate, A9 Ultimate and F1 V3 Ultimate+ receivers. */
  private supportsDongleLight(): boolean {
    return this.isF1Ultimate()
      || this.usesA9UltimateReceiverTelemetry()
      || (this.isF1V3UltimatePlus() && this.isWireless());
  }

  /** A9 Ultimate and F1 V3 Ultimate+ read dongle lighting over their receiver; other models keep their old status. */
  private async readAtkDongleLight(): Promise<number | null | undefined> {
    // The F1 Pro Max's 373b:101b receiver answers command 0x15 with an error
    // status: its RGB light uses commands 0x18/0x19, which are not implemented.
    if (this.isF1ProMax()) return undefined;
    if (!this.isA9Ultimate() && !this.isF1V3UltimatePlus()) return this.dongleLightCache;
    if (!this.isWireless()) return undefined;
    return await this.readDongleLight().catch(() => null);
  }

  /** ATK HUB's wired-R1 debounce and sleep lists, and straight-line correction at advanced offset 6. */
  private sharesR1Settings(): boolean {
    return this.isX1ProMax() || this.isF1ProMax() || this.isA9PlusNearlink();
  }

  getSleepOptions(): readonly number[] {
    return (this.isR1() && !this.usesR1LiveSettings()) || this.sharesR1Settings() ? R1_SLEEP_SECONDS : SLEEP_SECONDS;
  }

  getDebounceMaxMs(): number {
    return this.isR1() || this.sharesR1Settings() || this.isF1Ultimate() || this.isA9Ultimate()
      || this.isF1V3UltimatePlus()
      ? R1_DEBOUNCE_MAX_MS
      : DEBOUNCE_MAX_MS;
  }

  getDebounceOptions(): readonly number[] {
    if ((this.isR1() && !this.usesR1LiveSettings()) || this.sharesR1Settings()) {
      return R1_DEBOUNCE_MILLISECONDS;
    }
    // Devices flagged noZeroKeyDebounce start at 1 ms; the rest offer 0.
    const startAtOne = this.usesR1LiveSettings() || this.features().noZeroKeyDebounce === true;
    return Array.from(
      { length: this.getDebounceMaxMs() + (startAtOne ? 0 : 1) },
      (_, index) => index + (startAtOne ? 1 : 0),
    );
  }

  getSupportedPollingRates(): number[] {
    const ceiling = this.product?.maxPollingHz ?? Infinity;
    return this.transportPollingRates().filter((hertz) => hertz <= ceiling);
  }

  private transportPollingRates(): number[] {
    if (this.usesAtk1kReceiver() || this.usesNearlinkLink()) {
      return POLLING_RATES.map(([, hertz]) => hertz).filter((hertz) => hertz <= 1000);
    }
    return this.usesR1LiveSettings()
      ? [...ATK_VXE_R1_POLLING_RATES]
      : this.isR1()
        ? POLLING_RATES.map(([, hertz]) => hertz).filter((hertz) => hertz <= 1000)
      : POLLING_RATES.map(([, hertz]) => hertz);
  }

  /**
   * The encoding steps by 10 DPI, then 50 above 10,000 and 100 above 30,000.
   * Models top out below 42,000; writes are confirmed by reading back.
   */
  getDpiOptions(): number[] {
    const sensor = this.sensorKey();
    if (sensor) return atkDpiOptionsForSensor(sensor);
    const options: number[] = [];
    for (let dpi = DPI_MIN; dpi <= 10000; dpi += 10) options.push(dpi);
    for (let dpi = 10050; dpi <= 30000; dpi += 50) options.push(dpi);
    for (let dpi = 30100; dpi <= DPI_MAX; dpi += 100) options.push(dpi);
    return options;
  }

  async readStatus(live = false): Promise<MouseStatus> {
    await this.open();
    await this.identify();
    const readRevision = this.statusRevision;
    const startFieldRevisions = new Map(this.fieldRevisions);
    const fieldUnchanged = (field: keyof MouseStatus): boolean =>
      (this.fieldRevisions.get(field) ?? 0) === (startFieldRevisions.get(field) ?? 0);
    const battery = await this.readBattery();
    const system = await this.read(REGISTER.system, SYSTEM_LENGTH);
    const stageCount = this.stageCount(system);
    const activeDpiStage = this.stageIndex(system);
    const dpiStages: Array<{ x: number; y: number }> = [];
    for (let index = 0; index < stageCount; index += 1) dpiStages.push(await this.readDpiStage(index));
    const stage = dpiStages[activeDpiStage]!;
    if (live && this.lastStatus) {
      return this.lastStatus = {
        ...this.lastStatus,
        batteryPercent: battery?.percent ?? null,
        batteryState: batteryState(battery),
        batteryVoltageMv: battery?.millivolts ?? null,
        pollingRateHz: await this.readPollingRate(system),
        dpi: stage.x,
        dpiY: stage.y,
        dpiStages: dpiStages.map(({ x }) => x),
        activeDpiStage,
      };
    }
    const firmware = await this.readFirmware();
    const liftOffDistance = await this.read(REGISTER.liftOffDistance, 2);
    const advanced = await this.read(REGISTER.advanced, ADVANCED_LENGTH);
    const f1Extras = this.isF1Ultimate() || this.hasVerifiedFullSettings() || this.isF1V3UltimatePlus()
      ? await this.readF1Extras().catch(() => null)
      : null;
    const angle = await this.read(REGISTER.angle, ANGLE_LENGTH).catch(() => null);
    const r1Extras = this.usesR1ProMaxUiTransport()
      ? await this.readR1Extras(stageCount)
      : null;
    const a9Extras = this.hasVerifiedFullSettings()
      ? await this.readA9Extras(stageCount)
      : null;
    const f1V3StageColors = this.isF1V3UltimatePlus()
      ? await this.readR1DpiColors(stageCount).catch(() => undefined)
      : undefined;
    const stored = this.usesR1ProMaxUiTransport() || this.usesR1CompxReceiver() || this.hasVerifiedFullSettings()
      ? await this.readR1StoredConfiguration().catch(() => null)
      : null;
    const a9PerformanceMode = this.isA9PlusNearlink()
      ? await this.readPerformanceMode()
      : undefined;
    const receiver = this.usesR1LiveSettings()
      || this.usesA9UltimateReceiverTelemetry()
      || (this.isF1V3UltimatePlus() && this.isWireless())
      ? await this.readR1ReceiverInfo().catch(() => null)
      : null;
    const dongleLight = await this.readAtkDongleLight();
    const f1V3LongRangeMode = this.isF1V3UltimatePlus()
      ? await this.readLongRangeMode().catch(() => undefined)
      : undefined;
    const angleTuning = angle ? weUnpackScalarPair(angle[0], angle[1]) : null;
    const angleSnapping = angle ? weUnpackScalarPair(angle[2], angle[3]) : null;
    const sensor = this.sensorKey();
    const sensorProfile = sensor ? ATK_SENSORS[sensor] : null;
    const readOnly = this.refusesR1EepromWrites() && !this.usesVerifiedR1ProMaxReceiverTransport();
    const extras = r1Extras ?? a9Extras;
    const lightingReadable = r1Extras !== null || (a9Extras?.dpiLedMode !== undefined);
    const pollingRateHz = await this.readPollingRate(system);
    // A setter that completed while the cache was empty could not
    // patch its confirmed value anywhere; re-read the F1 extras so its value
    // is published instead of null.
    const publishedF1Extras = readRevision !== this.statusRevision && !this.lastStatus
      && (this.isF1Ultimate() || this.hasVerifiedFullSettings() || this.isF1V3UltimatePlus())
      ? await this.readF1Extras().catch(() => f1Extras)
      : f1Extras;
    const statusUnchanged = readRevision === this.statusRevision;
    const status: MouseStatus = {
      brand: this.deviceBrand(),
      name: this.displayName(),
      ui: {
        family: "atk",
        ...(readOnly ? { settingsReady: false, valuesVerified: true, pollingReadOnly: true } : {}),
        hideUnsupportedPollingRates: true,
        forceShowBattery: battery !== null && this.features().noShowPower !== true,
        // A catalog-only model (no hand-verified identity) is read/written with
        // the generic protocol, so be explicit that it is unverified.
        statusNote: readOnly
          ? `This R1 (CID/MID ${this.cidMid ?? "unknown"}) has not been verified over this connection yet, so its settings are shown read-only.`
          : this.product === null && this.catalogEntry() !== null
          ? "Model identified from the ATK catalog; settings use the generic protocol and are not yet verified on this exact model."
          : undefined,
        // Vendor catalog: models flagged noSensorAngle have no angle control.
        hideAngleSnapping: this.features().noSensorAngle === true ? true : undefined,
        // Only the transports whose stage writes are accepted get an editor:
        // the others reject `setDpiStageValue` outright, so offering a stage
        // list there would promise an edit the connection refuses.
        dpiStageEditor: this.usesR1ProMaxUiTransport() || this.usesR1CompxReceiver() || this.hasVerifiedFullSettings() || this.isF1V3UltimatePlus() ? {
          maxStages: R1_MAX_DPI_STAGES,
          // The gate above is the same set of transports `setDpiStageCount`
          // accepts, so a listed editor is always editable.
          countEditable: true,
          minDpi: sensorProfile?.minDpi ?? DPI_MIN,
          maxDpi: sensorProfile?.maxDpi ?? DPI_MAX,
          stepDpi: 50,
          // The PAW3950Ultra ladder changes step above 10,000 DPI and the
          // PAW3950 one above 30,000, so a consumer generating choices from
          // min/max/step would offer values the setter rejects. Supply the
          // exact selectable values.
          ...((this.hasVerifiedFullSettings() || this.isF1V3UltimatePlus()) ? { dpiValues: this.getDpiOptions() } : {}),
        } : undefined,
        // The catalog's noDpiRGB flag marks models without a body RGB zone;
        // the A9 Ultimate still reports a readable/writable 0x004c DPI-light
        // row (confirmed against ATK Control). Other models keep the flag.
        dpiLighting: lightingReadable && (this.isA9Ultimate() || this.features().noDpiRGB !== true) ? {
          modes: [0, 1, 2],
          brightness: [0, 1, 2],
          // ATK HUB offers no brightness while breathing on these, and
          // setDpiLighting leaves the stored pair alone in that mode.
          brightnessModes: this.isR1ProMax() || this.keepsDpiEffectWhenOff() ? [1] : undefined,
          speed: [0, 1, 2],
        } : undefined,
        // ATK HUB's 0x00bd rotation row is only writable on the verified A9
        // Ultimate and F1 Pro Max, and on the F1 V3 Ultimate+ whose firmware
        // accepts the same write (measured on hardware); other 0xff02 models
        // stay read-only even though the client carries the shared setter.
        angleTuningWritable: this.hasVerifiedFullSettings() || this.isF1V3UltimatePlus(),
      },
      batteryPercent: battery?.percent ?? null,
      batteryState: batteryState(battery),
      batteryVoltageMv: battery?.millivolts ?? null,
      dpi: fieldUnchanged("dpi") ? stage.x : (this.lastStatus?.dpi ?? stage.x),
      dpiY: fieldUnchanged("dpiY") ? stage.y : (this.lastStatus?.dpiY ?? stage.y),
      dpiStages: fieldUnchanged("dpiStages") ? dpiStages.map(({ x }) => x) : (this.lastStatus?.dpiStages ?? dpiStages.map(({ x }) => x)),
      dpiStageColors: extras?.dpiStageColors ?? (
        fieldUnchanged("dpiStageColors")
          ? f1V3StageColors
          : this.lastStatus?.dpiStageColors ?? f1V3StageColors
      ),
      activeDpiStage: fieldUnchanged("activeDpiStage") ? activeDpiStage : (this.lastStatus?.activeDpiStage ?? activeDpiStage),
      supportsSeparateDpiAxes: this.isR1ProMax() && this.features().noXyDpi !== true,
      pollingRateHz,
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: stored?.activeProfile ?? null,
      atkProfileCount: stored ? ATK_R1_PROFILE_COUNT : undefined,
      atkButtonMappings: stored?.buttons,
      atkReceiver: receiver ?? undefined,
      connectionType: this.isWireless() ? "Wireless" : "Wired",
      connectionDetail: this.isWireless() ? this.receiverDetail() : "Wired USB",
      atkCatalogFeatures: this.catalogEntry()?.features,
      debounceMs: fieldUnchanged("debounceMs") ? advanced[0] : (this.lastStatus?.debounceMs ?? advanced[0]),
      motionSync: fieldUnchanged("motionSync") ? advanced[2] === 1 : (this.lastStatus?.motionSync ?? advanced[2] === 1),
      sleepTimeout: fieldUnchanged("sleepTimeout") ? (advanced[4] * SLEEP_STEP_SECONDS || null) : (this.lastStatus?.sleepTimeout ?? (advanced[4] * SLEEP_STEP_SECONDS || null)),
      rippleControl: fieldUnchanged("rippleControl") ? advanced[8] === 1 : (this.lastStatus?.rippleControl ?? advanced[8] === 1),
      // ATK HUB offers no performance-mode switch for the R1 Pro.
      performanceMode: this.isR1Pro()
        ? undefined
        : fieldUnchanged("performanceMode")
          ? (r1Extras?.performanceMode ?? a9PerformanceMode)
          : this.lastStatus?.performanceMode ?? (r1Extras?.performanceMode ?? a9PerformanceMode),
      longRangeMode: fieldUnchanged("longRangeMode")
        ? (r1Extras?.longRangeMode ?? a9Extras?.longRangeMode ?? f1V3LongRangeMode)
        : this.lastStatus?.longRangeMode ?? (r1Extras?.longRangeMode ?? a9Extras?.longRangeMode ?? f1V3LongRangeMode),
      atkSensorMode: fieldUnchanged("atkSensorMode") ? publishedF1Extras?.sensorMode ?? null : this.lastStatus?.atkSensorMode ?? publishedF1Extras?.sensorMode ?? null,
      atkAntiMistouchMs: fieldUnchanged("atkAntiMistouchMs") ? publishedF1Extras?.antiMistouchMs ?? null : this.lastStatus?.atkAntiMistouchMs ?? publishedF1Extras?.antiMistouchMs ?? null,
      atkDongleLight: fieldUnchanged("atkDongleLight") ? dongleLight : (this.lastStatus?.atkDongleLight ?? dongleLight),
      dpiQuickToggle: fieldUnchanged("dpiQuickToggle") ? publishedF1Extras?.dpiQuickToggle ?? null : this.lastStatus?.dpiQuickToggle ?? publishedF1Extras?.dpiQuickToggle ?? null,
      dpiLedMode: fieldUnchanged("dpiLedMode") ? extras?.dpiLedMode : (this.lastStatus?.dpiLedMode ?? extras?.dpiLedMode),
      dpiLedBrightness: fieldUnchanged("dpiLedBrightness") ? extras?.dpiLedBrightness : (this.lastStatus?.dpiLedBrightness ?? extras?.dpiLedBrightness),
      dpiLedSpeed: fieldUnchanged("dpiLedSpeed") ? extras?.dpiLedSpeed : (this.lastStatus?.dpiLedSpeed ?? extras?.dpiLedSpeed),
      angleSnapping: fieldUnchanged("angleSnapping")
        ? (this.usesAdvancedStraightLine()
          ? advanced[6] === 1
          : angleSnapping === null ? null : angleSnapping === 1)
        : (this.lastStatus?.angleSnapping ?? (this.usesAdvancedStraightLine()
          ? advanced[6] === 1
          : angleSnapping === null ? null : angleSnapping === 1)),
      // The F1 Pro Max keeps its last angle while rotation is switched off.
      angleTuning: fieldUnchanged("angleTuning")
        ? (angleTuning === null
          ? null
          : this.isF1ProMax() && angleSnapping === 0 ? 0 : this.decodeAngle(angleTuning))
        : (this.lastStatus?.angleTuning ?? (angleTuning === null
          ? null
          : this.isF1ProMax() && angleSnapping === 0 ? 0 : this.decodeAngle(angleTuning))),
      liftOffDistance: fieldUnchanged("liftOffDistance") ? this.decodeLiftOffDistance(liftOffDistance[0]) : (this.lastStatus?.liftOffDistance ?? this.decodeLiftOffDistance(liftOffDistance[0])),
      supportedLiftOffDistances: this.usesR1LiftOffCodes() ? ["Low", "High"] : undefined,
      liftOffScale: fieldUnchanged("liftOffScale") ? (this.supportsLiftOffScale() ? this.liftOffScale(liftOffDistance[0]) : undefined) : (this.lastStatus?.liftOffScale ?? (this.supportsLiftOffScale() ? this.liftOffScale(liftOffDistance[0]) : undefined)),
      firmware,
    };
    // Cache only when no setter changed cached status during this read,
    // or an existing snapshot supplied the fallback values. Otherwise
    // leave the cache empty so the next live poll performs a full read.
    return statusUnchanged || this.lastStatus !== null ? (this.lastStatus = status) : status;
  }

  /** Read the active profile and its six button records without changing either. */
  async readR1StoredConfiguration(): Promise<{
    activeProfile: number;
    buttons: NonNullable<MouseStatus["atkButtonMappings"]>;
  }> {
    await this.identify();
    if (!this.usesR1ProMaxUiTransport() && !this.usesR1CompxReceiver() && !this.hasVerifiedFullSettings()) {
      throw new Error("Stored R1 configuration inspection is not available on this connection.");
    }
    const activeProfile = await this.readR1CurrentProfile();

    const buttons: NonNullable<MouseStatus["atkButtonMappings"]> = [];
    for (let group = 0; group < ATK_R1_BUTTONS.length; group += 2) {
      const first = ATK_R1_BUTTONS[group]!;
      const data = await this.read(first.address, 8);
      for (let offset = 0; offset < 2; offset += 1) {
        const button = ATK_R1_BUTTONS[group + offset];
        if (!button) continue;
        const assignment = atkDecodeButtonAssignment(data.subarray(offset * 4, offset * 4 + 4));
        if (!assignment) throw new Error(`The ${button.label.toLowerCase()} assignment is truncated.`);
        buttons.push({
          id: button.id,
          name: button.label,
          address: button.address,
          keyClass: assignment.keyClass,
          value1: assignment.value1,
          value2: assignment.value2,
          checksumValid: assignment.checksumValid,
          action: assignment.label,
          raw: assignment.raw,
        });
      }
    }
    return { activeProfile: activeProfile + 1, buttons };
  }

  /**
   * Replace one four-byte R1 button record while preserving its paired
   * neighbour. The verified 0xf58e receiver and wired SE+ transport share the
   * same EEPROM layout used by ATK HUB.
   */
  async setR1ButtonAssignment(index: number, actionId: string): Promise<AtkButtonAssignment> {
    await this.identify();
    if (!this.usesR1CompxReceiver() && !this.usesVerifiedR1WiredTransport() && !this.hasVerifiedFullSettings()) {
      throw new Error("R1 button assignment writes are not available on this connection.");
    }
    const button = ATK_R1_BUTTONS[index];
    if (!button) throw new Error("The selected button is invalid.");
    const action = atkButtonAction(actionId);
    if (!action) throw new Error("The selected button action is not supported yet.");
    const record = atkPackButtonAssignment(action as AtkButtonAction);
    const assignment = await this.writeR1ButtonRecord(index, record);
    await this.commitA9Settings();
    return assignment;
  }

  /**
   * Bind one physical button to an existing R1 macro slot. The macro slot
   * itself is left untouched, so the button editor can assign a macro the user
   * already built without uploading a second copy of it.
   */
  async setR1ButtonMacroBinding(
    index: number,
    macroId: number,
    startType: number,
  ): Promise<AtkButtonAssignment> {
    await this.identify();
    if (!this.usesR1CompxReceiver() && !this.usesVerifiedR1WiredTransport()) {
      throw new Error("R1 macro writes are not available on this connection.");
    }
    const button = ATK_R1_BUTTONS[index];
    if (!button) throw new Error("The selected button is invalid.");
    if (!Number.isInteger(macroId) || macroId < 0 || macroId >= ATK_R1_MACRO_SLOT_COUNT) {
      throw new Error(`An R1 macro slot must be between 0 and ${ATK_R1_MACRO_SLOT_COUNT - 1}.`);
    }
    if (!Number.isInteger(startType) || startType < 0 || startType > 0xff) {
      throw new Error("The R1 macro start mode must be a byte.");
    }

    const record = atkPackButtonAssignment({
      id: "macro",
      label: "Macro",
      keyClass: ATK_BUTTON_CLASS.macro,
      value1: macroId,
      value2: startType,
    });
    return await this.writeR1ButtonRecord(index, record);
  }

  /**
   * Write one R1 macro into a 384-byte vendor slot and bind it to the selected
   * physical button. The slot format and button-record encoding match ATK HUB
   * 3.2.29's COMPX implementation.
   */
  async setR1ButtonMacro(
    index: number,
    steps: readonly AtkR1MacroStepInput[],
    options: { startType: number; runCount: number; macroId: number },
  ): Promise<void> {
    await this.identify();
    if (!this.usesR1CompxReceiver() && !this.usesVerifiedR1WiredTransport()) {
      throw new Error("R1 macro writes are not available on this connection.");
    }
    const button = ATK_R1_BUTTONS[index];
    if (!button) throw new Error("The selected button is invalid.");
    // The slot is required: defaulting it to 0 would make a second button's
    // upload overwrite the first button's macro.
    const macroId = options.macroId;
    if (!Number.isInteger(macroId) || macroId < 0 || macroId >= ATK_R1_MACRO_SLOT_COUNT) {
      throw new Error(`An R1 macro slot must be between 0 and ${ATK_R1_MACRO_SLOT_COUNT - 1}.`);
    }
    if (!Number.isInteger(options.startType) || options.startType < 0 || options.startType > 0xff) {
      throw new Error("The R1 macro start mode must be a byte.");
    }
    // The button record carries the macro slot and the start mode but no repeat
    // count, so a loop count the device would ignore is refused instead of
    // silently saving a macro that runs once.
    if (options.startType === ATK_R1_MACRO_START_TYPES.loopCount && options.runCount !== 1) {
      throw new Error(
        "This connection cannot set how many times an R1 macro repeats; only a single pass is supported.",
      );
    }

    const record = atkPackButtonAssignment({
      id: "macro",
      label: "Macro",
      keyClass: ATK_BUTTON_CLASS.macro,
      value1: macroId,
      value2: options.startType,
    });
    const table = atkPackAtkR1MacroTable(steps);
    await this.run(async () => {
      const before = await this.writeR1MacroTableUnqueued(macroId, table);
      try {
        await this.writeR1ButtonRecordUnqueued(index, record);
      } catch (error) {
        await this.restoreR1MacroTableUnqueued(macroId, before);
        throw new Error(
          `${error instanceof Error ? error.message : "The R1 button assignment failed."} Macro slot ${macroId + 1} was restored to its previous steps. If the button row still points to this slot, upload the macro again before using this button.`,
        );
      }
    });
    this.lastStatus = null;
  }

  /**
   * Empties one macro slot without touching any button binding.
   *
   * The write has the same shape as an upload: the vendor's own reset leaves a
   * zero action count behind, so the event bytes that were there stay in place
   * but become unreachable. Reading the slot back reports it as empty.
   */
  async clearR1ButtonMacro(macroId: number): Promise<void> {
    await this.identify();
    if (!this.usesR1CompxReceiver() && !this.usesVerifiedR1WiredTransport()) {
      throw new Error("R1 macro writes are not available on this connection.");
    }
    if (!Number.isInteger(macroId) || macroId < 0 || macroId >= ATK_R1_MACRO_SLOT_COUNT) {
      throw new Error(`An R1 macro slot must be between 0 and ${ATK_R1_MACRO_SLOT_COUNT - 1}.`);
    }
    await this.writeR1MacroTable(macroId, atkPackAtkR1MacroTable([]));
    this.lastStatus = null;
  }

  /** Read one stored R1 macro slot and decode its editable keyboard/wheel steps. */
  async readR1ButtonMacro(macroId: number): Promise<AtkR1MacroStepInput[]> {
    await this.identify();
    if (!this.usesR1CompxReceiver() && !this.usesVerifiedR1WiredTransport()) {
      throw new Error("R1 macro reads are not available on this connection.");
    }
    if (!Number.isInteger(macroId) || macroId < 0 || macroId >= ATK_R1_MACRO_SLOT_COUNT) {
      throw new Error(`An R1 macro slot must be between 0 and ${ATK_R1_MACRO_SLOT_COUNT - 1}.`);
    }

    const base = ATK_R1_MACRO_BASE + macroId * ATK_R1_MACRO_SLOT_LENGTH;
    // The count, the records and the checksum have to come from one snapshot:
    // an upload into the same slot between them would mix two macros, which
    // usually fails the checksum but could pass with the wrong steps.
    return await this.run(async () => {
      const actionCount = (await this.readUnqueued(base + 31, 1))[0]!;
      if (actionCount === 0) return [];
      // Anything above the slot's capacity is a misread, not an empty slot: a
      // truncated table would decode as a plausible but wrong macro.
      if (actionCount > ATK_R1_MACRO_MAX_ACTIONS) {
        throw new Error(
          `The stored R1 macro reports ${actionCount} actions, more than the ${ATK_R1_MACRO_MAX_ACTIONS} this slot holds.`,
        );
      }

      const records: number[] = [];
      const recordBytes = actionCount * 5;
      for (let offset = 0; offset < recordBytes; offset += 10) {
        const chunk = await this.readUnqueued(
          base + 32 + offset,
          Math.min(10, recordBytes - offset),
        );
        records.push(...chunk);
      }
      // The slot's trailing byte makes the count, the records and itself sum to
      // 0x55. Without this check a flipped action byte still decodes, and the
      // editor would hand the wrong steps straight back on the next save.
      const checksum = (await this.readUnqueued(base + 32 + recordBytes, 1))[0]!;
      const total = [actionCount, ...records, checksum].reduce((sum, byte) => sum + byte, 0) & 0xff;
      if (total !== 0x55) {
        throw new Error(
          `Macro slot ${macroId + 1} failed its checksum, so its steps cannot be trusted.`,
        );
      }
      return atkUnpackAtkR1MacroActions(actionCount, records);
    });
  }

  /**
   * Writes one packed macro table into its slot and reads it back before the
   * caller binds anything to it.
   *
   * A slot a button already plays must not be left half written, so everything
   * this upload overwrites is captured first and put back when the readback
   * disagrees. Upload, readback and rollback share one queued task, so nothing
   * can write the slot between a chunk and the chunk that confirms it.
   */
  private async writeR1MacroTable(macroId: number, table: readonly number[]): Promise<void> {
    await this.run(() => this.writeR1MacroTableUnqueued(macroId, table));
  }

  /**
   * Uploads and verifies one macro table without taking the queue. Returns the
   * slot contents captured before the upload so a later binding failure can
   * restore them.
   */
  private async writeR1MacroTableUnqueued(
    macroId: number,
    table: readonly number[],
  ): Promise<number[]> {
    const base = ATK_R1_MACRO_BASE + macroId * ATK_R1_MACRO_SLOT_LENGTH;
    const before = await this.readR1MacroBytesUnqueued(base, table.length);
    try {
      await this.writeR1MacroBytesUnqueued(base, table);
      await this.verifyR1MacroPayloadUnqueued(macroId, base, table);
      return before;
    } catch (error) {
      await this.restoreR1MacroTableUnqueued(macroId, before);
      throw error;
    }
  }

  /** Restores a captured macro slot and verifies the whole table came back. */
  private async restoreR1MacroTableUnqueued(
    macroId: number,
    before: readonly number[],
  ): Promise<void> {
    const base = ATK_R1_MACRO_BASE + macroId * ATK_R1_MACRO_SLOT_LENGTH;
    try {
      await this.writeR1MacroBytesUnqueued(base, before);
      const readback = await this.readR1MacroBytesUnqueued(base, before.length);
      if (!before.every((byte, index) => readback[index] === byte)) throw new Error("restore mismatch");
    } catch {
      throw new Error(
        `Macro slot ${macroId + 1} may hold mixed steps because restoring its previous contents failed. Upload the macro again before using this button.`,
      );
    }
  }

  /** Reads the complete stored table, including the vendor header. */
  private async readR1MacroBytesUnqueued(base: number, length: number): Promise<number[]> {
    const bytes: number[] = [];
    for (let offset = 0; offset < length; offset += 10) {
      const chunk = await this.readUnqueued(base + offset, Math.min(10, length - offset));
      bytes.push(...chunk);
    }
    return bytes;
  }

  /** Writes a complete table in the vendor's ten-byte chunks. */
  private async writeR1MacroBytesUnqueued(base: number, bytes: readonly number[]): Promise<void> {
    for (let offset = 0; offset < bytes.length; offset += 10) {
      await this.writeUnqueued(base + offset, bytes.slice(offset, offset + 10));
    }
  }

  /**
   * The vendor may normalize the constant 31-byte header, so only the payload
   * that carries the actual actions is compared after an upload.
   */
  private async verifyR1MacroPayloadUnqueued(
    macroId: number,
    base: number,
    table: readonly number[],
  ): Promise<void> {
    const payloadBytes = Math.max(0, table.length - 31);
    for (let offset = 0; offset < payloadBytes; offset += 10) {
      const expected = table.slice(31 + offset, 31 + Math.min(offset + 10, payloadBytes));
      const readback = await this.readUnqueued(base + 31 + offset, expected.length);
      if (!expected.every((byte, index) => readback[index] === byte)) {
        throw new Error(
          `Macro slot ${macroId + 1} did not keep the uploaded steps; the previous contents were sent back but not read back to confirm.`,
        );
      }
    }
  }

  /**
   * Writes one four-byte button record into its EEPROM group and requires the
   * receiver to echo it back, restoring the previous group if it does not.
   */
  private async writeR1ButtonRecord(
    index: number,
    record: readonly number[],
  ): Promise<AtkButtonAssignment> {
    return await this.run(() => this.writeR1ButtonRecordUnqueued(index, record));
  }

  /** Read-modify-write-verify without taking the queue; call only inside `run()`. */
  private async writeR1ButtonRecordUnqueued(
    index: number,
    record: readonly number[],
  ): Promise<AtkButtonAssignment> {
    const button = ATK_R1_BUTTONS[index];
    if (!button) throw new Error("The selected button is invalid.");
    const groupAddress = button.address - ((button.address - ATK_R1_BUTTONS[0]!.address) % 8);
    const recordOffset = button.address - groupAddress;
    // One eight-byte row carries more than one assignment, so the complete
    // read-modify-write-verify sequence holds the queue. Without it a second
    // edit can read the row before this write and put its stale copy back.
    const before = Array.from(await this.readUnqueued(groupAddress, 8));
    await this.assertR1KeepsLeftClickUnqueued(index, record, groupAddress, before);
    const after = [...before];
    after.splice(recordOffset, record.length, ...record);

    try {
      await this.writeUnqueued(groupAddress, after);
    } catch (error) {
      // The send failed, but the device may already hold the new row.
      await this.restoreR1ButtonRowIfUnchangedUnqueued(button, groupAddress, after, before);
      throw error;
    }
    await delay(R1_LIVE_WRITE_SETTLE_MS);
    let confirmed: number[];
    try {
      confirmed = Array.from(await this.readUnqueued(groupAddress, 8));
    } catch (error) {
      // The write may have reached the device. Put the captured row back and
      // require a readback before reporting the original transport failure.
      await this.restoreR1ButtonRowIfUnchangedUnqueued(button, groupAddress, after, before);
      throw error;
    }
    // The whole row is compared, not just the record this call replaced: a
    // changed neighbour means the row was not rebuilt from the copy read
    // above, and the group has to go back.
    if (!after.every((byte, offset) => confirmed[offset] === byte)) {
      const restored = await this.restoreR1ButtonRowIfUnchangedUnqueued(
        button,
        groupAddress,
        after,
        before,
        confirmed,
      );
      // The cached status no longer describes the device, so drop it rather
      // than let the next read serve the old mapping from memory.
      this.lastStatus = null;
      throw new Error(restored
        ? `The ${button.label.toLowerCase()} assignment did not survive readback; the previous value was restored.`
        : `The ${button.label.toLowerCase()} assignment did not survive readback; the current row was left untouched.`);
    }

    const assignment = atkDecodeButtonAssignment(confirmed.slice(recordOffset, recordOffset + 4));
    if (!assignment) throw new Error("The mouse returned a truncated button assignment.");
    const cached = this.lastStatus?.atkButtonMappings;
    // Without cached mappings there is nothing to patch; force a full reload.
    if (!cached) this.lastStatus = null;
    const buttons = (cached ?? []).map((mapping) =>
      mapping.id === button.id ? {
        ...mapping,
        keyClass: assignment.keyClass,
        value1: assignment.value1,
        value2: assignment.value2,
        checksumValid: assignment.checksumValid,
        action: assignment.label,
        raw: assignment.raw,
      } : mapping);
    this.patch({ atkButtonMappings: buttons });
    return assignment;
  }

  /**
   * Restores one button row only if the device still holds the row this write
   * attempted, so a concurrent writer's newer row is not overwritten.
   */
  /**
   * Refuses a write that would take Left click off the last button holding
   * it, so the mouse can always click to undo a remap. A mouse that already
   * has no Left click (set elsewhere) is not blocked from other changes.
   */
  private async assertR1KeepsLeftClickUnqueued(
    index: number,
    record: readonly number[],
    groupAddress: number,
    group: readonly number[],
  ): Promise<void> {
    const isLeftClick = (bytes: readonly number[]): boolean => bytes[0] === 0x01 && bytes[1] === 0x01 && bytes[2] === 0x00;
    const target = ATK_R1_BUTTONS[index]!;
    const current = group.slice(target.address - groupAddress, target.address - groupAddress + 4);
    // Only a write that takes Left click off this button can leave none.
    if (!isLeftClick(current) || isLeftClick(record)) return;
    const rows = new Map<number, readonly number[]>([[groupAddress, group]]);
    for (const button of ATK_R1_BUTTONS) {
      if (button === target) continue;
      const rowAddress = button.address - ((button.address - ATK_R1_BUTTONS[0]!.address) % 8);
      let row = rows.get(rowAddress);
      if (row === undefined) {
        row = Array.from(await this.readUnqueued(rowAddress, 8));
        rows.set(rowAddress, row);
      }
      if (isLeftClick(row.slice(button.address - rowAddress, button.address - rowAddress + 4))) return;
    }
    throw new Error("Keep Left click on at least one button, or the mouse cannot click.");
  }

  private async restoreR1ButtonRowIfUnchangedUnqueued(
    button: { label: string },
    groupAddress: number,
    expected: readonly number[],
    before: readonly number[],
    currentRow?: readonly number[],
  ): Promise<boolean> {
    this.lastStatus = null;
    let current: number[];
    if (currentRow) {
      current = [...currentRow];
    } else {
      try {
        current = Array.from(await this.readUnqueued(groupAddress, 8));
      } catch {
        throw new Error(
          `The ${button.label.toLowerCase()} assignment state is unknown because the row could not be read after a failed write. Re-read or re-upload the assignment before using this button.`,
        );
      }
    }
    if (current.every((byte, offset) => byte === expected[offset])) {
      await this.restoreR1ButtonRowUnqueued(button, groupAddress, before);
      return true;
    }
    return false;
  }

  /** Restores one button row and requires a readback before declaring success. */
  private async restoreR1ButtonRowUnqueued(
    button: { label: string },
    groupAddress: number,
    before: readonly number[],
  ): Promise<void> {
    try {
      await this.writeUnqueued(groupAddress, before);
      const readback = Array.from(await this.readUnqueued(groupAddress, 8));
      if (!before.every((byte, index) => readback[index] === byte)) throw new Error("restore mismatch");
    } catch {
      this.lastStatus = null;
      throw new Error(
        `The ${button.label.toLowerCase()} assignment could not be confirmed, and restoring its previous value failed.`,
      );
    }
    this.lastStatus = null;
  }

  /**
   * Ask an A9 Ultimate or F1 Pro Max to switch firmware-managed banks. Unlike the R1
   * receivers this command answers with its own status frame (0x0f, status 0)
   * rather than an echo or silence; the caller confirms the active bank with
   * command 0x0e.
   */
  private async sendA9SetProfile(profile: number): Promise<void> {
    const frame = atkBuildSetCurrentProfile(profile - 1);
    await this.exchangeUnqueued(
      frame,
      (reply) => reply[0] === ATK_COMPX_COMMAND.setCurrentConfig
        && reply[1] === 0
        && this.hasValidChecksum(reply),
    );
  }

  /**
   * The A9 Ultimate keeps writes in the active profile's working copy and
   * only flushes it to onboard storage when the active profile changes.
   * Switching away and back saves the current settings while leaving the
   * selected bank where the user had it, matching ATK Control's
   * commit_settings(). Without this the changes survive a reconnect but revert
   * after a power cycle.
   */
  private async commitA9Settings(): Promise<void> {
    if (!this.isA9Ultimate()) return;
    try {
      // Hold the device queue across the whole away/back cycle so no other
      // setting write or profile selection can land in the temporary bank.
      await this.run(async () => {
        const current = (await this.readR1CurrentProfileUnqueued()) + 1;
        const other = current === 1 ? 2 : 1;
        try {
          await this.sendA9SetProfile(other);
          await delay(180);
          // Confirm the away switch actually happened: an acknowledged no-op
          // would make the return command a no-op too, leaving the settings
          // unflushed while the final profile read still passed.
          const selected = (await this.readR1CurrentProfileUnqueued()) + 1;
          if (selected !== other) {
            throw new Error(`The mouse selected profile ${selected} instead of ${other} while saving.`);
          }
          await this.sendA9SetProfile(current);
          await delay(220);
          const confirmed = (await this.readR1CurrentProfileUnqueued()) + 1;
          if (confirmed !== current) {
            throw new Error(`The mouse returned to profile ${confirmed} instead of ${current}.`);
          }
          return;
        } catch (error) {
          // The active bank is no longer known to match the status cache, and
          // restoration stays armed until readback confirms the original bank.
          this.lastStatus = null;
          const message = error instanceof Error ? error.message : String(error);
          let restoreNote = "";
          try {
            await this.sendA9SetProfile(current);
            await delay(R1_PROFILE_SWITCH_SETTLE_MS);
            const restored = (await this.readR1CurrentProfileUnqueued()) + 1;
            if (restored !== current) {
              restoreNote = ` Restoration to profile ${current} was not confirmed; the mouse reports profile ${restored}.`;
            }
          } catch (restoreError) {
            const detail = restoreError instanceof Error ? restoreError.message : String(restoreError);
            restoreNote = ` Restoration to profile ${current} could not be confirmed: ${detail}`;
          }
          throw new Error(`${message}${restoreNote}`);
        }
      });
    } catch (error) {
      this.lastStatus = null;
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`The setting was applied, but saving it to onboard storage failed: ${message}`);
    }
  }

  /** Select one of the four verified R1/A9 banks and require readback. */
  async setR1ActiveProfile(profile: number): Promise<number> {
    await this.identify();

    const receiver = this.usesVerifiedR1ProMaxReceiverTransport();
    const receiverEcho = this.usesR1CompxReceiver() || receiver;
    if (!this.usesVerifiedR1WiredTransport() && !receiverEcho && !this.hasVerifiedFullSettings()) {
      throw new Error("R1 profile switching is not available on this connection.");
    }

    if (!Number.isInteger(profile) || profile < 1 || profile > ATK_R1_PROFILE_COUNT) {
      throw new Error(`R1 profile must be between 1 and ${ATK_R1_PROFILE_COUNT}.`);
    }

    if (this.hasVerifiedFullSettings()) {
      try {
        // Wait for any row edit in progress, or it would write the old
        // profile's values into the new one.
        const confirmed = await this.inRowTransaction(() => this.run(async () => {
          await this.sendA9SetProfile(profile);
          await delay(R1_PROFILE_SWITCH_SETTLE_MS);
          return (await this.readR1CurrentProfileUnqueued()) + 1;
        }));
        if (confirmed !== profile) {
          throw new Error(`The mouse kept profile ${confirmed} instead of ${profile}.`);
        }
        return confirmed;
      } finally {
        // A switch that failed to confirm may still have happened.
        this.lastStatus = null;
      }
    }

    const frame = atkBuildSetCurrentProfile(profile - 1);

    if (receiverEcho) {
      try {
        await this.exchange(
          frame,
          (reply) => reply.length === frame.length
            && reply.every((byte, index) => byte === frame[index]),
        );
      } catch (error) {
        // The 0xf58e receiver treats profile switching like its EEPROM writes:
        // no command echo. Its applied bank is still verified by the readback.
        if (!this.usesR1CompxReceiver()) throw error;
      }
    } else {
      await this.send(frame);
    }

    await delay(R1_PROFILE_SWITCH_SETTLE_MS);

    const confirmed = (await this.readR1CurrentProfile()) + 1;
    if (confirmed !== profile) {
      throw new Error(`The mouse kept profile ${confirmed} instead of ${profile}.`);
    }

    this.lastStatus = null;
    return confirmed;
  }

  /** Read receiver online/RF identity and pairing countdown; this never starts pairing. */
  async readR1ReceiverInfo(): Promise<NonNullable<MouseStatus["atkReceiver"]>> {
    await this.identify();
    const r1 = this.isR1() && this.usesR1LiveSettings();
    if (!r1 && !this.usesA9UltimateReceiverTelemetry() && !(this.isF1V3UltimatePlus() && this.isWireless())) {
      throw new Error("Receiver telemetry is available only through a supported wireless receiver.");
    }
    const onlineReply = await this.exchange(
      weBuildCmdPayload(ATK_COMPX_COMMAND.getWirelessMouseOnline),
      (frame) => frame[0] === ATK_COMPX_COMMAND.getWirelessMouseOnline
        && frame[1] === 0 && frame[4] >= 1 && this.hasValidChecksum(frame),
    );
    const online = atkDecodeReceiverStatus(onlineReply.subarray(DATA_OFFSET));
    if (!online) throw new Error("The receiver returned a truncated online-status reply.");
    // The A9 Ultimate receiver path has only been read for online status;
    // command 0x06 may not be implemented by the shared 8K dongle.
    const pairingReply = r1 ? await this.exchange(
      weBuildCmdPayload(ATK_COMPX_COMMAND.getWirelessDonglePairResult),
      (frame) => frame[0] === ATK_COMPX_COMMAND.getWirelessDonglePairResult
        && frame[1] === 0 && frame[4] >= 2 && this.hasValidChecksum(frame),
    ).catch(() => null) : null;
    const pairing = pairingReply ? atkDecodePairingStatus(pairingReply.subarray(DATA_OFFSET)) : null;
    return {
      ...online,
      pairingStatus: pairing?.status ?? null,
      pairingSecondsRemaining: pairing?.secondsRemaining ?? null,
    };
  }

  /** Start receiver pairing for one exact CID/MID; callers must poll telemetry for completion. */
  async startR1ReceiverPairing(cid: number, mid: number): Promise<void> {
    await this.identify();
    if (this.device.vendorId !== VENDOR_ID.vgn || this.device.productId !== VXE_R1_COMPX_RECEIVER_PID) {
      throw new Error("R1 receiver pairing is available only through the verified VXE Mouse 1K Dongle.");
    }
    await this.exchange(
      atkBuildReceiverPairRequest(cid, mid),
      (frame) => frame[0] === ATK_COMPX_COMMAND.setWirelessDonglePair
        && frame[1] === 0 && this.hasValidChecksum(frame),
    );
  }

  /**
   * Sets the polling rate on whichever transport the mouse answers on, either
   * through the live-settings row or the EEPROM system row, and returns the
   * rate the mouse confirmed.
   */
  async setPollingRate(pollingRateHz: number): Promise<number> {
    if (this.usesAtk1kReceiver() && !this.getSupportedPollingRates().includes(pollingRateHz)) {
      throw new Error(`This receiver does not support ${pollingRateHz} Hz.`);
    }
    if (!this.usesR1LiveSettings()) await this.identify();
    if (pollingRateHz > (this.product?.maxPollingHz ?? Infinity)) {
      throw new Error(`This mouse does not support ${pollingRateHz} Hz.`);
    }
    if (this.usesNearlinkLink() && pollingRateHz > 1000) {
      throw new Error(`This NearLink connection does not support ${pollingRateHz} Hz.`);
    }
    if (this.usesR1SystemRowPolling()) {
      // The 0xf58e receiver answers the same EEPROM write the F58A transport
      // uses, so write the complete system row with only the polling pair
      // replaced, then confirm from a fresh read.
      // The row can hold a code left by another mouse, so check the rate is one
      // this transport advertises before touching it.
      if (!this.getSupportedPollingRates().includes(pollingRateHz)) {
        throw new Error(`This receiver does not support ${pollingRateHz} Hz.`);
      }
      const encoded = POLLING_RATES.find(([, hertz]) => hertz === pollingRateHz);
      if (!encoded) throw new Error(`This mouse does not support ${pollingRateHz} Hz.`);
      // The row also carries the DPI stage pair, so the whole read-modify-write
      // holds the queue: a stage edit that read the row before this write would
      // otherwise put the previous polling code back.
      const confirmed = await this.run(async () => {
        const system = Array.from(await this.readUnqueued(REGISTER.system, R1_SYSTEM_ROW_LENGTH));
        system.splice(0, 2, ...wePackScalarPair(encoded[0]));
        await this.writeUnqueued(REGISTER.system, system);
        await delay(R1_LIVE_WRITE_SETTLE_MS);
        return this.decodePollingRate((await this.readUnqueued(REGISTER.system, SYSTEM_LENGTH))[0]!);
      });
      if (confirmed !== pollingRateHz) {
        throw new Error(`The mouse kept ${confirmed} Hz instead of ${pollingRateHz} Hz.`);
      }
      this.patch({ pollingRateHz: confirmed });
      return confirmed;
    }
    if (this.usesR1LiveSettings()) return await this.setR1PollingRate(pollingRateHz);
    const encoded = POLLING_RATES.find(([, hertz]) => hertz === pollingRateHz);
    if (!encoded) throw new Error(`This mouse does not support ${pollingRateHz} Hz.`);
    if (this.usesVerifiedR1ProMaxReceiverTransport()) {
      // ATK Hub writes the complete 10-byte system row through the F58A
      // receiver. Preserve stage count, active stage, and the unknown tail.
      // The row also carries the DPI pairs, so the read-modify-write and its
      // confirming read hold the queue together.
      const confirmed = await this.run(async () => {
        const system = Array.from(await this.readUnqueued(REGISTER.system, R1_SYSTEM_ROW_LENGTH));
        system.splice(0, 2, ...wePackScalarPair(encoded[0]));
        await this.writeR1ProMaxReceiverSystemUnqueued(system);
        await delay(R1_LIVE_WRITE_SETTLE_MS);
        return this.decodePollingRate((await this.readUnqueued(REGISTER.system, SYSTEM_LENGTH))[0]);
      });
      if (confirmed !== pollingRateHz) {
        throw new Error(`The mouse kept ${confirmed} Hz instead of ${pollingRateHz} Hz.`);
      }
      this.patch({ pollingRateHz: confirmed });
      return confirmed;
    }

    await this.write(REGISTER.system, wePackScalarPair(encoded[0]));
    if (this.isR1()) await delay(R1_LIVE_WRITE_SETTLE_MS);
    const confirmed = this.decodePollingRate((await this.read(REGISTER.system, SYSTEM_LENGTH))[0]);
    if (confirmed !== pollingRateHz) {
      throw new Error(`The mouse kept ${confirmed} Hz instead of ${pollingRateHz} Hz.`);
    }
    this.patch({ pollingRateHz: confirmed });
    await this.commitA9Settings();
    return confirmed;
  }

  async setDpi(dpi: number, dpiY: number = dpi): Promise<number> {
    await this.identify();
    const sensor = this.sensorKey();
    const options = sensor ? atkDpiOptionsForSensor(sensor) : null;
    for (const value of [dpi, dpiY]) {
      if (!Number.isInteger(value) || (options ? !options.includes(value) : value < DPI_MIN || value > DPI_MAX)) {
        throw new Error(`${value.toLocaleString("en-US")} is not a supported DPI value.`);
      }
    }
    const index = this.stageIndex(await this.read(REGISTER.system, SYSTEM_LENGTH));
    const stage = sensor ? atkPackDpiStageForSensor(sensor, dpi, dpiY) : atkPackDpiStage(dpi, dpiY);
    if (!stage) throw new Error(`${dpi.toLocaleString("en-US")} DPI is not representable by this sensor.`);
    if (this.usesVerifiedR1ProMaxReceiverTransport()) {
      await this.writeR1ProMaxReceiverDpiStage(index, stage);
    } else if (this.usesR1CompxReceiver()) {
      await this.writeR1GroupDpiStage(index, stage);
    } else {
      await this.write(this.dpiAddress(index), stage);
    }

    const confirmed = await this.readDpiStage(index);
    if (confirmed.x !== dpi || confirmed.y !== dpiY) {
      throw new Error(`The mouse kept ${confirmed.x.toLocaleString("en-US")} DPI instead of ${dpi.toLocaleString("en-US")}.`);
    }
    this.patch({ dpi: confirmed.x, dpiY: confirmed.y });
    await this.commitA9Settings();
    return confirmed.x;
  }

  async setDpiStageCount(count: number): Promise<number> {
    await this.identify();
    if (
      !this.usesVerifiedR1WiredTransport()
      && !this.usesVerifiedR1ProMaxReceiverTransport()
      && !this.usesR1CompxReceiver()
      && !this.hasVerifiedFullSettings()
      && !this.isF1V3UltimatePlus()
    ) {
      throw new Error("R1 DPI stage count editing is not available on this connection.");
    }
    if (!Number.isInteger(count) || count < 1 || count > R1_MAX_DPI_STAGES) {
      throw new Error(`DPI stage count must be between 1 and ${R1_MAX_DPI_STAGES}.`);
    }
    const generation = ++this.dpiStageCountGeneration;

    // The vendor writes the complete 10-byte system row when changing the
    // stage count. Preserve the unknown tail and clamp the active stage in the
    // same transaction so the row can never temporarily point past the end.
    const buildRow = (current: Uint8Array | readonly number[]): { row: number[]; active: number } => {
      const row = Array.from(current);
      const previousActive = Math.min(row[4]!, Math.max(row[2]!, 1) - 1);
      const active = Math.min(previousActive, count - 1);
      row.splice(2, 2, ...wePackScalarPair(count));
      row.splice(4, 2, ...wePackScalarPair(active));
      return { row, active };
    };

    let active: number;
    let confirmedSystem: Uint8Array;
    let confirmedCount: number;
    let confirmedActive: number;
    const stages: number[] = [];
    let activeStage: { x: number; y: number } | null = null;
    try {
      if (this.usesVerifiedR1ProMaxReceiverTransport()) {
        const result = await this.run(async () => {
          const built = buildRow(await this.readUnqueued(REGISTER.system, 10));
          await this.writeR1ProMaxReceiverSystemUnqueued(built.row);
          return { active: built.active, confirmed: await this.readUnqueued(REGISTER.system, 10) };
        });
        active = result.active;
        confirmedSystem = result.confirmed;
      } else {
        // The row also carries the polling code and, on the 0xf58e receiver, the
        // DPI pair, so the whole read-modify-write-verify holds the queue. An
        // edit that read the row in between would otherwise put the previous
        // stage count back.
        const result = await this.run(async () => {
          const built = buildRow(await this.readUnqueued(REGISTER.system, 10));
          await this.writeUnqueued(REGISTER.system, built.row);
          return { active: built.active, confirmed: await this.readUnqueued(REGISTER.system, 10) };
        });
        active = result.active;
        confirmedSystem = result.confirmed;
      }

      confirmedCount = this.stageCount(confirmedSystem);
      confirmedActive = this.stageIndex(confirmedSystem);
      if (confirmedCount !== count || confirmedActive !== active) {
        throw new Error(
          `The mouse kept ${confirmedCount} DPI stages with stage ${confirmedActive + 1} active instead of ${count}.`,
        );
      }

      for (let index = 0; index < confirmedCount; index += 1) {
        const stage = await this.readDpiStage(index);
        stages.push(stage.x);
        if (index === confirmedActive) activeStage = stage;
      }
      if (!activeStage) throw new Error("The active DPI stage could not be read back.");
    } catch (error) {
      // The count write may already be on the device; drop the stale cache
      // so the next full read rebuilds stages and colors for the new count.
      this.clearCachedStatus();
      throw error;
    }

    // A count change strands the cached colors at the old length; refresh
    // them for the confirmed count so later color writes do not pad the
    // missing entries with black. Capture, refresh, and patch inside the
    // row transaction the color setter uses, so a concurrent color write
    // cannot be overwritten by this older snapshot. Without a cached array
    // there is nothing to refresh.
    await this.inRowTransaction(async () => {
      const cachedColors = this.lastStatus?.dpiStageColors;
      let dpiStageColors = cachedColors;
      if (cachedColors && cachedColors.length !== confirmedCount) {
        try {
          dpiStageColors = await this.readR1DpiColors(confirmedCount);
        } catch {
          if (cachedColors.length > confirmedCount) {
            dpiStageColors = cachedColors.slice(0, confirmedCount);
          } else {
            // Growing: drop the stale status rather than patch a short color cache.
            this.clearCachedStatus();
            return;
          }
        }
      }

      if (generation !== this.dpiStageCountGeneration) return;
      this.patch({
        dpiStages: stages,
        ...(dpiStageColors ? { dpiStageColors } : {}),
        activeDpiStage: confirmedActive,
        dpi: activeStage.x,
        dpiY: activeStage.y,
      });
    });
    await this.commitA9Settings();
    return confirmedCount;
  }

  async setActiveDpiStage(index: number): Promise<number> {
    await this.identify();

    if (
      this.isR1()
      && !this.usesVerifiedR1WiredTransport()
      && !this.usesVerifiedR1ProMaxReceiverTransport()
      && !this.usesR1CompxReceiver()
    ) {
      throw new Error("R1 DPI stage selection is not available on this connection.");
    }

    const receiver = this.usesVerifiedR1ProMaxReceiverTransport();
    /** Rejects a stage the row does not offer, using that row's own count. */
    const assertStage = (row: Uint8Array): void => {
      const count = this.stageCount(row);
      if (!Number.isInteger(index) || index < 0 || index >= count) {
        throw new Error(`DPI stage must be between 1 and ${count}.`);
      }
    };
    let confirmed: number | null;

    if (receiver) {
      // The whole row goes back, so the read that is checked, the edit and the
      // write hold the queue together — one read, not two.
      confirmed = await this.run(async () => {
        const current = await this.readUnqueued(REGISTER.system, R1_SYSTEM_ROW_LENGTH);
        assertStage(current);
        const row = Array.from(current);
        row.splice(4, 2, ...wePackScalarPair(index));
        await this.writeR1ProMaxReceiverSystemUnqueued(row);
        const confirmedSystem = await this.readUnqueued(REGISTER.system, R1_SYSTEM_ROW_LENGTH);
        return weUnpackScalarPair(confirmedSystem[4]!, confirmedSystem[5]!);
      });
    } else {
      // Hold the queue from the stage-count check through the confirming read,
      // so a count edit cannot admit an index the next write must not use.
      confirmed = await this.run(async () => {
        assertStage(await this.readUnqueued(REGISTER.system, SYSTEM_LENGTH));
        await this.writeUnqueued(REGISTER.system + 4, wePackScalarPair(index));
        const pair = await this.readUnqueued(REGISTER.system + 4, 2);
        return weUnpackScalarPair(pair[0]!, pair[1]!);
      });
    }

    if (confirmed !== index) {
      throw new Error(
        `The mouse kept DPI stage ${(confirmed ?? 0) + 1} instead of ${index + 1}.`,
      );
    }

    const stage = await this.readDpiStage(index);
    this.patch({
      activeDpiStage: confirmed,
      dpi: stage.x,
      dpiY: stage.y,
    });
    await this.commitA9Settings();
    return confirmed;
  }

  async setDpiStageValue(index: number, dpi: number): Promise<number> {
    await this.identify();
    if (
      this.isR1()
      && !this.usesVerifiedR1WiredTransport()
      && !this.usesVerifiedR1ProMaxReceiverTransport()
      && !this.usesR1CompxReceiver()
    ) {
      throw new Error("R1 DPI stage editing is not available on this connection.");
    }
    const system = await this.read(REGISTER.system, SYSTEM_LENGTH);
    const count = this.stageCount(system);
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new Error(`DPI stage must be between 1 and ${count}.`);
    }
    const sensor = this.sensorKey();
    const options = sensor ? atkDpiOptionsForSensor(sensor) : this.getDpiOptions();
    if (!Number.isInteger(dpi) || !options.includes(dpi)) {
      throw new Error(`${dpi.toLocaleString("en-US")} is not a supported DPI value.`);
    }
    const packed = sensor ? atkPackDpiStageForSensor(sensor, dpi, dpi) : atkPackDpiStage(dpi, dpi);
    if (!packed) throw new Error(`${dpi.toLocaleString("en-US")} DPI is not representable by this sensor.`);
    if (this.usesVerifiedR1ProMaxReceiverTransport()) {
      await this.writeR1ProMaxReceiverDpiStage(index, packed);
    } else if (this.usesR1CompxReceiver()) {
      await this.writeR1GroupDpiStage(index, packed);
    } else {
      await this.write(this.dpiAddress(index), packed);
    }

    const confirmed = await this.readDpiStage(index);
    if (confirmed.x !== dpi || confirmed.y !== dpi) {
      throw new Error(`The mouse kept ${confirmed.x.toLocaleString("en-US")} DPI instead of ${dpi.toLocaleString("en-US")}.`);
    }
    const dpiStages = this.lastStatus?.dpiStages?.slice() ?? [];
    while (dpiStages.length < count) dpiStages.push(dpiStages.at(-1) ?? dpi);
    dpiStages[index] = confirmed.x;
    const active = this.lastStatus?.activeDpiStage ?? this.stageIndex(system);
    this.patch({
      dpiStages,
      ...(active === index ? { dpi: confirmed.x, dpiY: confirmed.y } : {}),
    });
    await this.commitA9Settings();
    return confirmed.x;
  }

  async setDpiStageColor(index: number, color: string): Promise<string> {
    await this.identify();
    if (
      !this.usesVerifiedR1WiredTransport()
      && !this.usesVerifiedR1ProMaxReceiverTransport()
      && !this.hasVerifiedFullSettings()
      && !this.isF1V3UltimatePlus()
    ) {
      throw new Error("DPI stage colors are not available on this connection.");
    }
    const rgb = parseHexColor(color);
    const count = this.stageCount(await this.read(REGISTER.system, SYSTEM_LENGTH));
    if (!rgb || !Number.isInteger(index) || index < 0 || index >= count) {
      throw new Error("The DPI stage or colour is invalid.");
    }
    const groupAddress = REGISTER.dpiColorBase + Math.floor(index / 2) * R1_DPI_COLOR_GROUP_LENGTH;
    // Two stages share this row, so hold it from the read to the readback
    // and the cache update: a concurrent count or color edit must not be
    // overwritten by this snapshot. Unknown colors are read from the
    // device, never synthesized.
    let confirmed: string;
    try {
      confirmed = await this.inRowTransaction(async () => {
        // Re-read the count here: it may have changed since the validation
        // read above, and the cache slice/refresh below must use the count
        // that is current inside this transaction.
        const txnCount = this.stageCount(await this.read(REGISTER.system, SYSTEM_LENGTH));
        const group = Array.from(await this.read(groupAddress, R1_DPI_COLOR_GROUP_LENGTH));
        group.splice((index % 2) * 4, 4, ...packRgb(rgb));

        if (this.usesVerifiedR1ProMaxReceiverTransport()) {
          await this.writeR1ProMaxReceiverDpiColorGroup(groupAddress, group);
        } else {
          await this.write(groupAddress, group);
        }

        const confirmedGroup = await this.read(groupAddress, R1_DPI_COLOR_GROUP_LENGTH);
        const edited = unpackRgb(confirmedGroup.subarray((index % 2) * 4, (index % 2 + 1) * 4));
        if (edited !== color.toLowerCase()) throw new Error(`The mouse kept ${edited ?? "an invalid colour"} instead of ${color}.`);

        if (this.lastStatus) {
          if (index >= txnCount) {
            // The count shrank past this stage mid-operation; keep the
            // confirmed write, drop the unverifiable cache.
            this.clearCachedStatus();
            return edited;
          }
          let dpiStageColors = this.lastStatus.dpiStageColors?.slice(0, txnCount);
          if (!dpiStageColors || dpiStageColors.length < txnCount) {
            try {
              dpiStageColors = await this.readR1DpiColors(txnCount);
            } catch {
              // Keep the confirmed write, drop the unverifiable cache.
              this.clearCachedStatus();
              return edited;
            }
          }
          dpiStageColors[index] = edited;
          this.patch({ dpiStageColors });
        }
        return edited;
      });
    } catch (error) {
      // The write may already be on the device; drop the stale cache so
      // the next full read recovers the actual colors.
      this.clearCachedStatus();
      throw error;
    }
    await this.commitA9Settings();
    return confirmed;
  }

  async setPerformanceMode(enabled: boolean): Promise<boolean> {
    await this.identify();
    if (this.isR1Pro() || this.hasVerifiedFullSettings()) {
      throw new Error("Performance mode is not available on this connection.");
    }

    const change = (block: number[]): void => {
      block.splice(4, 2, ...wePackScalarPair(enabled ? 1 : 0));
    };

    const confirmed = this.usesVerifiedR1ProMaxReceiverTransport()
      ? await this.writeR1ProMaxReceiverPerformanceBlock(change)
      : await this.writePerformanceBlock(change);

    const value = weUnpackScalarPair(confirmed[4]!, confirmed[5]!) === 1;
    if (value !== enabled) throw new Error(`The mouse left performance mode ${value ? "on" : "off"}.`);
    this.statusRevision += 1;
    this.patch({ performanceMode: value });
    return value;
  }

  async setLongRangeMode(enabled: boolean): Promise<boolean> {
    await this.identify();

    if (this.features().noFarDistance === true) {
      throw new Error("This mouse does not support long-range mode.");
    }

    const receiver = this.usesVerifiedR1ProMaxReceiverTransport();
    const f1V3 = this.isF1V3UltimatePlus();
    const atkReceiver = (this.hasVerifiedFullSettings() || f1V3) && this.isWireless();
    if (!this.usesVerifiedR1WiredTransport() && !receiver && !atkReceiver && !f1V3) {
      throw new Error("Long-range mode is not available on this connection.");
    }

    const frame = weBuildCmdPayload(
      SET_LONG_RANGE_COMMAND,
      [0, 0, 0, 10, enabled ? 1 : 0],
    );

    if (receiver) {
      await this.exchange(
        frame,
        (reply) => reply.length === frame.length
          && reply.every((byte, index) => byte === frame[index]),
      );
    } else {
      await this.send(frame);
    }

    await delay(WRITE_SETTLE_MS);
    if (atkReceiver) await delay(20);

    let confirmed: boolean;
    try {
      confirmed = await this.readBackUntil(
        () => this.readLongRangeMode(),
        (value) => value === enabled,
      );
    } catch (error) {
      this.clearCachedStatus();
      throw error;
    }
    if (confirmed !== enabled) {
      this.clearCachedStatus();
      throw new Error(
        `The mouse left long-range mode ${confirmed ? "on" : "off"}.`,
      );
    }

    this.statusRevision += 1;
    this.patch({ longRangeMode: confirmed });
    return confirmed;
  }

  /** F1 Ultimate 2.0 (CID 1, MID 8): the verified PAW3950Ultra transport. */
  private isF1Ultimate(): boolean {
    return this.product === ATK_PRODUCTS["1,8"];
  }

  /** ATK HUB does not offer the scroll-wheel anti-mistouch window on the F1 Pro Max. */
  private supportsAntiMistouch(): boolean {
    return this.isF1Ultimate() || this.isA9Ultimate() || this.isF1V3UltimatePlus();
  }

  /**
   * Sensor mode (@0x00b5) and anti-mistouch (system row bytes 6-7), read
   * independently so one unreadable row never hides the other. Shared by F1
   * Ultimate, A9 Ultimate and, for the sensor mode, F1 Pro Max and F1 V3 Ultimate+.
   */
  private async readF1Extras(): Promise<{
    sensorMode: number | null;
    antiMistouchMs: number | null;
    dpiQuickToggle: boolean | null;
  }> {
    const performance = await this.read(ATK_SENSOR_PERFORMANCE_REGISTER, 6).catch(() => null);
    const system = this.supportsAntiMistouch()
      ? await this.read(REGISTER.system, 10).catch(() => null)
      : null;
    return {
      sensorMode: performance ? atkDecodeSensorMode(performance) : null,
      antiMistouchMs: system
        ? atkDecodeAntiMistouch(
          system[ATK_ANTI_MISTOUCH_OFFSET]!,
          system[ATK_ANTI_MISTOUCH_OFFSET + 1]!,
        )
        : null,
      dpiQuickToggle: this.isF1V3UltimatePlus() && system
        ? atkDecodeDpiQuickToggle(
          system[ATK_DPI_QUICK_TOGGLE_OFFSET]!,
          system[ATK_DPI_QUICK_TOGGLE_OFFSET + 1]!,
        )
        : null,
    };
  }

  /** Write one sensor mode and require readback; F1 Ultimate, A9 Ultimate, F1 Pro Max and F1 V3 Ultimate+. */
  async setAtkSensorMode(mode: number): Promise<number> {
    await this.identify();
    const keepsSensorSleep = this.hasVerifiedFullSettings() || this.isF1V3UltimatePlus();
    if (!this.isF1Ultimate() && !keepsSensorSleep) {
      throw new Error("Sensor modes are not available on this connection.");
    }
    const row = atkPackSensorMode(mode);
    if (!row) throw new Error("Sensor mode must be 0, 1, or 2.");
    if (keepsSensorSleep) {
      // Preserve bytes 0-3, the sensor-sleep switch and time (the live row can
      // carry [1,0x54] instead of HUB's [0,0x55]), and only replace the mode
      // pair. Hold the
      // queue across the whole read-modify-write so a profile switch cannot
      // slip between reading the row and writing the new bank.
      let confirmed: number | null;
      try {
        confirmed = await this.run(async () => {
          const current = Array.from(await this.readUnqueued(ATK_SENSOR_PERFORMANCE_REGISTER, 6));
          current.splice(4, 2, ...row.slice(4, 6));
          await this.writeUnqueued(ATK_SENSOR_PERFORMANCE_REGISTER, current);
          await delay(30);
          return atkDecodeSensorMode(
            await this.readUnqueued(ATK_SENSOR_PERFORMANCE_REGISTER, 6),
          );
        });
      } catch (error) {
        this.clearCachedStatus();
        throw error;
      }
      if (confirmed !== mode) {
        this.clearCachedStatus();
        throw new Error(`The mouse kept sensor mode ${confirmed} instead of ${mode}.`);
      }
      this.statusRevision += 1;
      this.patch({ atkSensorMode: confirmed });
      await this.commitA9Settings();
      return confirmed;
    }
    await this.write(ATK_SENSOR_PERFORMANCE_REGISTER, row);
    const confirmed = atkDecodeSensorMode(
      await this.read(ATK_SENSOR_PERFORMANCE_REGISTER, 6),
    );
    if (confirmed !== mode) {
      throw new Error(`The mouse kept sensor mode ${confirmed} instead of ${mode}.`);
    }
    this.statusRevision += 1;
    this.patch({ atkSensorMode: confirmed });
    return confirmed;
  }

  /**
   * Write the anti-mistouch window (0 = off) as one scalar pair inside the
   * complete 10-byte system row; F1 Ultimate, A9 Ultimate and F1 V3 Ultimate+.
   */
  async setAntiMistouchMs(milliseconds: number): Promise<number> {
    await this.identify();
    if (!this.supportsAntiMistouch()) {
      throw new Error("Anti-mistouch is not available on this connection.");
    }
    const maxMs = this.isA9Ultimate() || this.isF1V3UltimatePlus() ? ATK_A9_ANTI_MISTOUCH_MAX_MS : ATK_ANTI_MISTOUCH_MAX_MS;
    const pair = milliseconds > maxMs ? null : atkPackAntiMistouch(milliseconds);
    if (!pair) {
      throw new Error(`Anti-mistouch must be 0 or a multiple of 10 ms up to ${maxMs} ms.`);
    }
    let reread: Uint8Array;
    try {
      reread = await this.run(async () => {
        const system = Array.from(await this.readUnqueued(REGISTER.system, 10));
        system.splice(ATK_ANTI_MISTOUCH_OFFSET, 2, ...pair);
        await this.writeUnqueued(REGISTER.system, system);
        return await this.readUnqueued(REGISTER.system, 10);
      });
    } catch (error) {
      this.clearCachedStatus();
      throw error;
    }
    const confirmed = atkDecodeAntiMistouch(
      reread[ATK_ANTI_MISTOUCH_OFFSET]!,
      reread[ATK_ANTI_MISTOUCH_OFFSET + 1]!,
    );
    if (confirmed !== milliseconds) {
      this.clearCachedStatus();
      throw new Error(`The mouse kept a ${confirmed} ms anti-mistouch window instead of ${milliseconds} ms.`);
    }
    this.statusRevision += 1;
    this.patch({ atkAntiMistouchMs: confirmed });
    if (this.isA9Ultimate()) await this.commitA9Settings();
    return confirmed;
  }

  /**
   * Write the DPI quick toggle as one scalar pair inside the complete
   * 10-byte system row; F1 V3 Ultimate+. HUB stores on as 128, off as 0.
   */
  async setDpiQuickToggle(enabled: boolean): Promise<boolean> {
    await this.identify();
    if (!this.isF1V3UltimatePlus()) {
      throw new Error("DPI quick toggle is not available on this connection.");
    }
    const pair = atkPackDpiQuickToggle(enabled);
    let reread: Uint8Array;
    try {
      reread = await this.run(async () => {
        const system = Array.from(await this.readUnqueued(REGISTER.system, 10));
        system.splice(ATK_DPI_QUICK_TOGGLE_OFFSET, 2, ...pair);
        await this.writeUnqueued(REGISTER.system, system);
        return await this.readUnqueued(REGISTER.system, 10);
      });
    } catch (error) {
      this.clearCachedStatus();
      throw error;
    }
    const confirmed = atkDecodeDpiQuickToggle(
      reread[ATK_DPI_QUICK_TOGGLE_OFFSET]!,
      reread[ATK_DPI_QUICK_TOGGLE_OFFSET + 1]!,
    );
    if (confirmed === null) {
      this.clearCachedStatus();
      throw new Error("The mouse returned an unreadable DPI quick toggle state.");
    }
    if (confirmed !== enabled) {
      this.clearCachedStatus();
      throw new Error(`The mouse left DPI quick toggle ${confirmed ? "on" : "off"}.`);
    }
    this.statusRevision += 1;
    this.patch({ dpiQuickToggle: confirmed });
    return confirmed;
  }

  /** Read the receiver's simple dongle-light mode through command 0x15. */
  private async readDongleLight(): Promise<number | null> {
    const reply = await this.exchange(
      weBuildCmdPayload(ATK_GET_DONGLE_LIGHT_COMMAND),
      (frame) => frame[0] === ATK_GET_DONGLE_LIGHT_COMMAND
        && frame[1] === 0
        && frame[4] >= 1
        && this.hasValidChecksum(frame),
    );
    return atkDecodeDongleLightMode(
      reply.subarray(DATA_OFFSET, DATA_OFFSET + Math.min(reply[4], MAX_DATA_LENGTH)),
    );
  }

  /**
   * Poll a setting after writing it: receivers can take longer than the first
   * settle delay to reflect a new value, so re-read a few times before
   * treating a mismatch as a failure.
   */
  private async readBackUntil<T>(
    read: () => Promise<T>,
    accepted: (value: T) => boolean,
  ): Promise<T> {
    let value: T | undefined;
    let hasValue = false;
    let lastError: unknown;
    for (let attempt = 0; attempt < READBACK_ATTEMPTS; attempt += 1) {
      if (attempt > 0) await delay(READBACK_RETRY_DELAY_MS);
      try {
        const next = await read();
        value = next;
        hasValue = true;
        if (accepted(next)) return next;
      } catch (error) {
        lastError = error;
      }
    }
    if (hasValue) return value as T;
    throw lastError;
  }

  /**
   * Dongle LED effect (0 off, 1 polling, 2 battery, 3 low battery). Supported
   * by F1 Ultimate, the A9 Ultimate and the F1 V3 Ultimate+ through their 8K
   * receivers; wired connections have no receiver LED to drive. F1 Ultimate
   * 2.0 keeps its optimistic last-write mirror, while A9 Ultimate and F1 V3
   * Ultimate+ confirm writes with the receiver's 0x15 getter.
   */
  async setDongleLight(mode: number): Promise<number> {
    await this.identify();
    if (!this.supportsDongleLight()) {
      throw new Error("Dongle lighting is not available on this connection.");
    }
    const frame = atkBuildDongleLight(mode);
    if (!frame) throw new Error("Dongle light mode must be between 0 and 3.");
    await this.send(frame);
    await delay(WRITE_SETTLE_MS);
    if (this.isA9Ultimate() || this.isF1V3UltimatePlus()) {
      let confirmed: number | null;
      try {
        confirmed = await this.readBackUntil(
          () => this.readDongleLight(),
          (value) => value === mode,
        );
      } catch (error) {
        this.lastStatus = null;
        throw error;
      }
      if (confirmed !== mode) {
        this.lastStatus = null;
        throw new Error(`The mouse kept dongle light mode ${confirmed} instead of ${mode}.`);
      }
    }
    if (this.isF1Ultimate()) this.dongleLightCache = mode;
    this.patch({ atkDongleLight: mode });
    return mode;
  }

  async setDpiLighting(mode: number, brightness: number, speed: number): Promise<void> {
    await this.identify();
    if (
      !this.usesVerifiedR1WiredTransport()
      && !this.usesVerifiedR1ProMaxReceiverTransport()
      && !this.hasVerifiedFullSettings()
    ) {
      throw new Error("DPI lighting is not available on this connection.");
    }
    if (![0, 1, 2].includes(mode) || ![0, 1, 2].includes(brightness) || ![0, 1, 2].includes(speed)) {
      throw new Error("The DPI lighting setting is invalid.");
    }

    if (this.isA9Ultimate()) {
      // ATK Control's A9 Ultimate row: Off stores effect 0, brightness 0 and
      // enabled 0; Steady/Breathing store effect 1/2, a brightness code and
      // enabled 1. Speed is always one of 1/3/5. Off is accepted on the
      // effect alone, since firmware may normalise the unused pairs.
      const block = Array.from(await this.read(REGISTER.dpiLighting, R1_DPI_LIGHTING_LENGTH));
      block.splice(0, 2, ...wePackScalarPair(mode === 0 ? 0 : mode === 2 ? 2 : 1));
      block.splice(2, 2, ...wePackScalarPair(mode === 0 ? 0 : R1_DPI_BRIGHTNESS[brightness]!));
      block.splice(4, 2, ...wePackScalarPair(R1_DPI_SPEED[speed]!));
      block.splice(6, 2, ...wePackScalarPair(mode === 0 ? 0 : 1));
      await this.write(REGISTER.dpiLighting, block);
      await delay(20);
      const confirmed = this.decodeR1DpiLighting(
        await this.read(REGISTER.dpiLighting, R1_DPI_LIGHTING_LENGTH),
      );
      if (
        !confirmed
        || confirmed.dpiLedMode !== mode
        || (mode !== 0 && (
          confirmed.dpiLedBrightness !== brightness || confirmed.dpiLedSpeed !== speed
        ))
      ) {
        throw new Error("The mouse did not retain its DPI lighting settings.");
      }
      this.patch(confirmed);
      await this.commitA9Settings();
      return;
    }

    await this.inRowTransaction(() => this.writeR1DpiLighting(mode, brightness, speed));
  }

  private async writeR1DpiLighting(mode: number, brightness: number, speed: number): Promise<void> {
    // R1 Pro Max uses its own DPI-lighting row encoding:
    // Off       = 00 00 | 00 00 | speed | 00 55
    // Always On = 01 54 | brightness | speed | 01 54
    // Breathing = 02 53 | preserve brightness | speed | 01 54
    // The R1 Pro shares that encoding, except that ATK HUB leaves its
    // brightness pair untouched when switching the light off, and the mouse
    // keeps its previous effect pair instead of storing 00 00: there, Off is
    // carried by the trailing enabled flag alone. The F1 Pro Max does the same.
    const block = Array.from(await this.read(REGISTER.dpiLighting, R1_DPI_LIGHTING_LENGTH));
    const keepsEffect = this.keepsDpiEffectWhenOff();
    const proMax = this.isR1ProMax() || keepsEffect;

    const expectedEffect = proMax && mode === 0
      ? [0, 0]
      : wePackScalarPair(mode === 2 ? 2 : 1);

    const expectedBrightness = (proMax && mode === 2) || (keepsEffect && mode === 0)
      ? [block[2]!, block[3]!]
      : mode === 0
        ? [0, 0]
        : wePackScalarPair(R1_DPI_BRIGHTNESS[brightness]!);

    block.splice(0, 2, ...expectedEffect);
    block.splice(2, 2, ...expectedBrightness);
    block.splice(4, 2, ...wePackScalarPair(R1_DPI_SPEED[speed]!));
    block.splice(6, 2, ...wePackScalarPair(mode === 0 ? 0 : 1));
    if (this.usesVerifiedR1ProMaxReceiverTransport()) {
      await this.writeR1ProMaxReceiverDpiLighting(block);
    } else {
      await this.write(REGISTER.dpiLighting, block);
    }

    const raw = await this.read(REGISTER.dpiLighting, R1_DPI_LIGHTING_LENGTH);
    const expectedSpeed = wePackScalarPair(R1_DPI_SPEED[speed]!);
    const expectedEnabled = wePackScalarPair(mode === 0 ? 0 : 1);
    const expected = [...expectedEffect, ...expectedBrightness, ...expectedSpeed, ...expectedEnabled];
    const firstChecked = keepsEffect && mode === 0 ? expectedEffect.length : 0;
    if (!expected.every((byte, index) => index < firstChecked || raw[index] === byte)) {
      throw new Error("The mouse did not retain its DPI lighting settings.");
    }

    const confirmed = this.decodeR1DpiLighting(raw);
    if (!confirmed || confirmed.dpiLedMode !== mode || confirmed.dpiLedSpeed !== speed
      || (mode === 1 && confirmed.dpiLedBrightness !== brightness)) {
      throw new Error("The mouse returned an invalid DPI lighting state.");
    }
    this.patch(confirmed);
  }

  async setLiftOffDistance(value: LiftOffDistance): Promise<LiftOffDistance> {
    if (!this.usesR1LiveSettings()) await this.identify();
    if (this.usesR1LiveSettings()) return await this.setR1LiftOffDistance(value);
    const codes = this.usesPaw3950LiftOffCodes() ? PAW3950_LIFT_OFF_CODES : this.usesR1LiftOffCodes() ? R1_LIFT_OFF_CODES : LIFT_OFF_CODES;
    const encoded = codes.find(([, name]) => name === value);
    if (!encoded) throw new Error(`This mouse does not support a ${value.toLowerCase()} lift-off distance.`);
    if (this.usesVerifiedR1ProMaxReceiverTransport()) {
      await this.writeR1ProMaxReceiverLiftOffDistance(encoded[0]);
    } else {
      await this.write(REGISTER.liftOffDistance, wePackScalarPair(encoded[0]));
    }

    const confirmed = this.decodeLiftOffDistance(
      (await this.read(REGISTER.liftOffDistance, 2))[0],
    );
    if (confirmed !== value) {
      throw new Error(`The mouse kept a ${String(confirmed).toLowerCase()} lift-off distance instead of ${value.toLowerCase()}.`);
    }
    this.patch({ liftOffDistance: confirmed });
    await this.commitA9Settings();
    return confirmed;
  }

  async setLiftOffScale(code: number): Promise<number> {
    await this.identify();
    if (!this.supportsLiftOffScale()) {
      throw new Error("This mouse does not support a continuous lift-off range.");
    }
    if (!Number.isInteger(code) || code < ATK_LIFT_OFF_MIN_CODE || code > ATK_LIFT_OFF_MAX_CODE) {
      throw new Error(`A lift-off code runs ${ATK_LIFT_OFF_MIN_CODE} to ${ATK_LIFT_OFF_MAX_CODE}.`);
    }
    await this.write(REGISTER.liftOffDistance, wePackScalarPair(code));
    const confirmed = (await this.read(REGISTER.liftOffDistance, 2))[0];
    if (confirmed !== code) {
      throw new Error(`The mouse kept lift-off code ${confirmed} instead of ${code}.`);
    }
    this.patch({ liftOffDistance: this.decodeLiftOffDistance(confirmed), liftOffScale: this.liftOffScale(confirmed) });
    await this.commitA9Settings();
    return confirmed;
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    await this.identify();

    if (this.usesVerifiedR1ProMaxReceiverTransport()) {
      const confirmed = await this.writeR1ProMaxReceiverAdvanced(
        2,
        enabled ? 1 : 0,
      ) === 1;

      if (confirmed !== enabled) {
        throw new Error(
          `The mouse left Motion Sync ${confirmed ? "on" : "off"}.`,
        );
      }

      this.patch({ motionSync: confirmed });
      return confirmed;
    }

    return await this.setAdvancedFlag(2, enabled, "motionSync", "Motion Sync");
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    await this.identify();

    if (this.usesVerifiedR1ProMaxReceiverTransport()) {
      const confirmed = await this.writeR1ProMaxReceiverAdvanced(
        8,
        enabled ? 1 : 0,
      ) === 1;

      if (confirmed !== enabled) {
        throw new Error(
          `The mouse left ripple control ${confirmed ? "on" : "off"}.`,
        );
      }

      this.patch({ rippleControl: confirmed });
      return confirmed;
    }

    return await this.setAdvancedFlag(8, enabled, "rippleControl", "ripple control");
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    if (!this.usesR1LiveSettings()) await this.identify();
    if (this.usesR1LiveSettings()) return await this.setR1AngleSnapping(enabled);

    if (this.usesVerifiedR1ProMaxReceiverTransport()) {
      const confirmed = await this.writeR1ProMaxReceiverAdvanced(
        6,
        enabled ? 1 : 0,
      ) === 1;

      if (confirmed !== enabled) {
        throw new Error(
          `The mouse left angle snapping ${confirmed ? "on" : "off"}.`,
        );
      }

      this.patch({ angleSnapping: confirmed });
      return confirmed;
    }

    if (this.usesAdvancedStraightLine()) {
      return await this.setAdvancedFlag(
        6,
        enabled,
        "angleSnapping",
        "straight-line correction",
      );
    }
    const group = await this.read(REGISTER.angle, ANGLE_LENGTH);
    await this.write(REGISTER.angle, [group[0], enabled ? 1 : 0].flatMap((value) => wePackScalarPair(value)));
    const confirmed = (await this.read(REGISTER.angle, ANGLE_LENGTH))[2] === 1;
    if (confirmed !== enabled) throw new Error(`The mouse left angle snapping ${confirmed ? "on" : "off"}.`);
    this.patch({ angleSnapping: confirmed });
    return confirmed;
  }

  /**
   * Write the sensor rotation row (0x00bd, A9 Ultimate, F1 Pro Max and F1 V3 Ultimate+): signed degrees in the
   * first checksummed pair and the rotation switch in the second. OpenMouse's
   * slider has no separate enable control, so a non-zero angle enables
   * rotation and 0 disables it, matching ATK Control's set_angle semantics.
   */
  async setAngleTuning(degrees: number): Promise<number> {
    await this.identify();
    if (!this.hasVerifiedFullSettings() && !this.isF1V3UltimatePlus()) {
      throw new Error("Sensor rotation is not available on this connection.");
    }
    if (!Number.isInteger(degrees) || degrees < -30 || degrees > 30) {
      throw new Error("Sensor angle must be a whole number of degrees between -30 and 30.");
    }
    const enabled = degrees !== 0;
    await this.write(REGISTER.angle, [
      ...wePackScalarPair(degrees & 0xff),
      ...wePackScalarPair(enabled ? 1 : 0),
    ]);
    await delay(20);
    let confirmedDegrees: number;
    try {
      const confirmed = this.decodeA9Angle(await this.read(REGISTER.angle, ANGLE_LENGTH));
      if (!confirmed) throw new Error("The mouse returned an invalid sensor rotation state.");
      if (confirmed.degrees !== degrees || confirmed.enabled !== enabled) {
        throw new Error(
          `The mouse kept a ${confirmed.degrees}° sensor angle (${confirmed.enabled ? "on" : "off"}) instead of ${degrees}°.`,
        );
      }
      confirmedDegrees = confirmed.degrees;
      this.patch({ angleTuning: confirmed.degrees });
    } catch (error) {
      // The write may already be on the device; drop the stale cache so
      // the next full read recovers the actual angle.
      this.clearCachedStatus();
      throw error;
    }
    await this.commitA9Settings();
    return confirmedDegrees;
  }

  private decodeA9Angle(raw: Uint8Array): { degrees: number; enabled: boolean } | null {
    if (raw.length < ANGLE_LENGTH) return null;
    const angle = weUnpackScalarPair(raw[0]!, raw[1]!);
    const enabled = weUnpackScalarPair(raw[2]!, raw[3]!);
    if (angle === null || enabled === null || (enabled !== 0 && enabled !== 1)) return null;
    const degrees = angle > 0x7f ? angle - 0x100 : angle;
    if (degrees < -30 || degrees > 30) return null;
    return { degrees, enabled: enabled === 1 };
  }

  async setDebounceTime(milliseconds: number): Promise<number> {
    if (!this.usesR1LiveSettings()) await this.identify();
    if (this.usesR1LiveSettings()) return await this.setR1DebounceTime(milliseconds);
    const options = this.getDebounceOptions();
    if (!Number.isInteger(milliseconds) || !options.includes(milliseconds)) {
      throw new Error(`This mouse does not support ${milliseconds} ms debounce.`);
    }
    const confirmed = this.usesVerifiedR1ProMaxReceiverTransport()
      ? await this.writeR1ProMaxReceiverAdvanced(0, milliseconds)
      : await this.writeAdvanced(0, milliseconds);

    if (confirmed !== milliseconds) {
      throw new Error(`The mouse kept ${confirmed} ms of debounce instead of ${milliseconds} ms.`);
    }
    this.patch({ debounceMs: confirmed });
    await this.commitA9Settings();
    return confirmed;
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    if (!this.usesR1LiveSettings()) await this.identify();
    const valid = this.isR1() || this.sharesR1Settings()
      ? this.getSleepOptions().includes(seconds)
      : Number.isInteger(seconds) && seconds >= SLEEP_STEP_SECONDS
        && seconds <= 0xff * SLEEP_STEP_SECONDS && seconds % SLEEP_STEP_SECONDS === 0;
    if (!valid) {
      throw new Error(`This mouse does not support a ${seconds} second sleep timeout.`);
    }
    const units = Math.round(seconds / SLEEP_STEP_SECONDS);
    const confirmedUnits = this.usesVerifiedR1ProMaxReceiverTransport()
      ? await this.writeR1ProMaxReceiverAdvanced(4, units)
      : await this.writeAdvanced(4, units);
    const confirmed = confirmedUnits * SLEEP_STEP_SECONDS;

    if (confirmed !== units * SLEEP_STEP_SECONDS) {
      throw new Error(`The mouse kept a ${confirmed} second sleep timeout instead of ${seconds} seconds.`);
    }
    this.patch({ sleepTimeout: confirmed });
    await this.commitA9Settings();
    return confirmed;
  }

  private async setAdvancedFlag(
    offset: number,
    enabled: boolean,
    field: "motionSync" | "rippleControl" | "angleSnapping",
    label: string,
  ): Promise<boolean> {
    const confirmed = await this.writeAdvanced(offset, enabled ? 1 : 0) === 1;
    if (confirmed !== enabled) throw new Error(`The mouse left ${label} ${confirmed ? "on" : "off"}.`);
    this.patch({ [field]: confirmed });
    await this.commitA9Settings();
    return confirmed;
  }

  /** The advanced block is written whole, so read it back, patch one pair, write. */
  private async writeAdvanced(offset: number, value: number): Promise<number> {
    return await this.inRowTransaction(async () => {
      const group = Array.from(await this.read(REGISTER.advanced, ADVANCED_LENGTH));
      group.splice(offset, 2, ...wePackScalarPair(value));
      await this.write(REGISTER.advanced, group);
      return (await this.read(REGISTER.advanced, ADVANCED_LENGTH))[offset];
    });
  }

  /**
   * F58A DPI stage colours are stored as two 4-byte colour records per
   * 8-byte EEPROM group, matching the captured receiver write/echo path.
   */
  private async writeR1ProMaxReceiverDpiColorGroup(
    address: number,
    block: readonly number[],
  ): Promise<void> {
    await this.identify();

    if (!this.usesVerifiedR1ProMaxReceiverTransport()) {
      throw new Error("DPI stage colors are not available on this connection.");
    }

    if (block.length !== R1_DPI_COLOR_GROUP_LENGTH) {
      throw new Error("The DPI stage colour block has an invalid length.");
    }

    const payload = weBuildCmdPayload(
      WE_CMD_WRITE_EEPROM,
      [
        0,
        (address >> 8) & 0xff,
        address & 0xff,
        block.length,
        ...block,
      ],
    );

    await this.exchange(
      payload,
      (frame) => frame[0] === WE_CMD_WRITE_EEPROM
        && frame[1] === 0
        && frame[2] === ((address >> 8) & 0xff)
        && frame[3] === (address & 0xff)
        && frame[4] === block.length
        && this.hasValidChecksum(frame)
        && block.every((byte, index) => frame[DATA_OFFSET + index] === byte),
    );
  }

  /**
   * F58A DPI lighting uses the same complete 8-byte 0x004c row as wired.
   */
  private async writeR1ProMaxReceiverDpiLighting(
    block: readonly number[],
  ): Promise<void> {
    await this.identify();

    if (!this.usesVerifiedR1ProMaxReceiverTransport()) {
      throw new Error("DPI lighting is not available on this connection.");
    }

    const address = REGISTER.dpiLighting;
    const payload = weBuildCmdPayload(
      WE_CMD_WRITE_EEPROM,
      [
        0,
        (address >> 8) & 0xff,
        address & 0xff,
        block.length,
        ...block,
      ],
    );

    await this.exchange(
      payload,
      (frame) => frame[0] === WE_CMD_WRITE_EEPROM
        && frame[1] === 0
        && frame[2] === ((address >> 8) & 0xff)
        && frame[3] === (address & 0xff)
        && frame[4] === block.length
        && this.hasValidChecksum(frame)
        && block.every((byte, index) => frame[DATA_OFFSET + index] === byte),
    );
  }

  private async readR1DpiColors(stageCount: number): Promise<string[]> {
    const dpiStageColors: string[] = [];
    for (let groupIndex = 0; groupIndex < Math.ceil(stageCount / 2); groupIndex += 1) {
      const group = await this.read(
        REGISTER.dpiColorBase + groupIndex * R1_DPI_COLOR_GROUP_LENGTH,
        R1_DPI_COLOR_GROUP_LENGTH,
      );
      for (let slot = 0; slot < 2 && dpiStageColors.length < stageCount; slot += 1) {
        const color = unpackRgb(group.subarray(slot * 4, slot * 4 + 4));
        if (!color) throw new Error("The mouse reported a DPI stage color that failed its checksum.");
        dpiStageColors.push(color);
      }
    }
    return dpiStageColors;
  }

  private async readR1Extras(stageCount: number): Promise<{
    dpiStageColors: string[];
    performanceMode: boolean;
    longRangeMode: boolean;
    dpiLedMode: number;
    dpiLedBrightness: number;
    dpiLedSpeed: number;
  } | null> {
    try {
      const performance = await this.read(REGISTER.sensorPerformance, R1_SENSOR_PERFORMANCE_LENGTH);
      const lighting = this.decodeR1DpiLighting(await this.read(REGISTER.dpiLighting, R1_DPI_LIGHTING_LENGTH));
      const dpiStageColors = await this.readR1DpiColors(stageCount);
      const performanceMode = weUnpackScalarPair(performance[4]!, performance[5]!);
      if ((performanceMode !== 0 && performanceMode !== 1) || !lighting) {
        throw new Error("The mouse reported invalid R1 extended settings.");
      }
      return {
        dpiStageColors,
        performanceMode: performanceMode === 1,
        longRangeMode: await this.readLongRangeMode(),
        ...lighting,
      };
    } catch {
      return null;
    }
  }

  /**
   * A9 Ultimate extras: rotation, DPI lighting, stage colours, button
   * remapping, sensor mode/anti-mistouch and the receiver's long-range switch.
   * Each row is read independently so one absent register does not hide the
   * other.
   */
  private async readA9Extras(stageCount: number): Promise<{
    dpiStageColors?: string[];
    dpiLedMode?: number;
    dpiLedBrightness?: number;
    dpiLedSpeed?: number;
    longRangeMode?: boolean;
  }> {
    const extras: {
      dpiStageColors?: string[];
      dpiLedMode?: number;
      dpiLedBrightness?: number;
      dpiLedSpeed?: number;
      longRangeMode?: boolean;
    } = {};
    try {
      const lighting = this.decodeR1DpiLighting(
        await this.read(REGISTER.dpiLighting, R1_DPI_LIGHTING_LENGTH),
      );
      if (lighting) Object.assign(extras, lighting);
    } catch {
      // Keep the stage colours available when the lighting row is absent.
    }
    try {
      extras.dpiStageColors = await this.readR1DpiColors(stageCount);
    } catch {
      // Lighting stays available when a colour group fails its checksum.
    }
    if (this.isWireless()) {
      try {
        extras.longRangeMode = await this.readLongRangeMode();
      } catch {
        // The long-range query is receiver-only and optional.
      }
    }
    return extras;
  }

  /**
   * ATK HUB's "Basic Mode" (0) or "ATK Shard Competitive Firmware" (1): the
   * pair at bytes 4-5 of the 0x00b5 row; null when unreadable or out of range.
   */
  private async readPerformanceMode(): Promise<boolean | null> {
    const row = await this.read(REGISTER.sensorPerformance, R1_SENSOR_PERFORMANCE_LENGTH).catch(() => null);
    const mode = row ? weUnpackScalarPair(row[4]!, row[5]!) : null;
    return mode === 0 || mode === 1 ? mode === 1 : null;
  }

  /** Models that store Off as enabled=0 and leave the last effect in place. */
  private keepsDpiEffectWhenOff(): boolean {
    return this.isR1Pro() || this.isF1ProMax();
  }

  private decodeR1DpiLighting(block: Uint8Array): {
    dpiLedMode: number;
    dpiLedBrightness: number;
    dpiLedSpeed: number;
  } | null {
    if (block.length < R1_DPI_LIGHTING_LENGTH) return null;

    const effectIsZero = block[0] === 0 && block[1] === 0;
    const brightnessIsZero = block[2] === 0 && block[3] === 0;
    const enabledIsZero = block[6] === 0 && block[7] === 0;
    const effect = effectIsZero ? 0 : weUnpackScalarPair(block[0]!, block[1]!);
    const brightness = brightnessIsZero ? null : weUnpackScalarPair(block[2]!, block[3]!);
    const speed = weUnpackScalarPair(block[4]!, block[5]!);
    const enabled = this.isA9Ultimate() && enabledIsZero
      ? 0
      : weUnpackScalarPair(block[6]!, block[7]!);
    const brightnessIndex = this.isA9Ultimate()
      // ATK Control maps the A9 Ultimate's brightness code by threshold: 0 is
      // the lowest level, then 0x10 / 0x80 / 0xFF. An explicit zero pair is
      // also a valid inactive brightness there.
      ? brightnessIsZero
        ? 0
        : brightness === null
          ? 1
          : brightness <= 0x10 ? 0 : brightness <= 0x80 ? 1 : 2
      : brightness === null
        ? 1 // inactive brightness is not persisted; vendor UI defaults it to Medium
        : R1_DPI_BRIGHTNESS.indexOf(brightness as typeof R1_DPI_BRIGHTNESS[number]);
    const speedIndex = R1_DPI_SPEED.indexOf(speed as typeof R1_DPI_SPEED[number]);

    if (brightnessIndex < 0 || speedIndex < 0 || (enabled !== 0 && enabled !== 1)) return null;

    if (this.keepsDpiEffectWhenOff() && enabled === 0) {
      return { dpiLedMode: 0, dpiLedBrightness: brightnessIndex, dpiLedSpeed: speedIndex };
    }

    // R1 Pro Max may report the trailing flag as 0 after reconnect even when
    // the stored effect is Breathing. Treat the effect field as authoritative.
    // Keep effect=1 + enabled=0 as the legacy Off encoding used by other R1s.
    if (effect === 0) {
      return { dpiLedMode: 0, dpiLedBrightness: brightnessIndex, dpiLedSpeed: speedIndex };
    }
    if (effect === 2) {
      return { dpiLedMode: 2, dpiLedBrightness: brightnessIndex, dpiLedSpeed: speedIndex };
    }
    if (effect === 1) {
      return {
        dpiLedMode: enabled === 0 ? 0 : 1,
        dpiLedBrightness: brightnessIndex,
        dpiLedSpeed: speedIndex,
      };
    }
    return null;
  }

  private async readLongRangeMode(): Promise<boolean> {
    const reply = await this.exchange(
      weBuildCmdPayload(GET_LONG_RANGE_COMMAND),
      (frame) => frame[0] === GET_LONG_RANGE_COMMAND && frame[1] === 0
        && frame[4] >= 1 && frame[DATA_OFFSET] <= 1 && this.hasValidChecksum(frame),
    );
    return reply[DATA_OFFSET] === 1;
  }

  /**
   * F58A Performance Mode uses the same 6-byte 0x00b5 row as wired, but
   * receiver writes are enabled only after their write/echo path was captured.
   */
  private async writeR1ProMaxReceiverPerformanceBlock(
    change: (block: number[]) => void,
  ): Promise<Uint8Array> {
    await this.identify();

    if (!this.usesVerifiedR1ProMaxReceiverTransport()) {
      throw new Error("Performance mode is not available on this connection.");
    }

    const address = REGISTER.sensorPerformance;
    const block = Array.from(
      await this.read(address, R1_SENSOR_PERFORMANCE_LENGTH),
    );
    change(block);

    const payload = weBuildCmdPayload(
      WE_CMD_WRITE_EEPROM,
      [
        0,
        (address >> 8) & 0xff,
        address & 0xff,
        block.length,
        ...block,
      ],
    );

    await this.exchange(
      payload,
      (frame) => frame[0] === WE_CMD_WRITE_EEPROM
        && frame[1] === 0
        && frame[2] === ((address >> 8) & 0xff)
        && frame[3] === (address & 0xff)
        && frame[4] === block.length
        && this.hasValidChecksum(frame)
        && block.every((byte, index) => frame[DATA_OFFSET + index] === byte),
    );

    return await this.read(address, R1_SENSOR_PERFORMANCE_LENGTH);
  }

  /** Wired R1s, and the A9 Plus Nearlink over its cable or NearLink receiver. */
  private async writePerformanceBlock(change: (block: number[]) => void): Promise<Uint8Array> {
    await this.identify();
    if (!this.usesVerifiedR1WiredTransport() && !this.isA9PlusNearlink()) {
      throw new Error("Performance mode is not available on this connection.");
    }
    const block = Array.from(await this.read(REGISTER.sensorPerformance, R1_SENSOR_PERFORMANCE_LENGTH));
    change(block);
    await this.write(REGISTER.sensorPerformance, block);
    return await this.read(REGISTER.sensorPerformance, R1_SENSOR_PERFORMANCE_LENGTH);
  }

  private dpiAddress(index: number): number {
    const sensor = this.sensorKey();
    if (sensor && ATK_SENSORS[sensor].family === "paw3955master") {
      return REGISTER.paw3955DpiBase + index * atkDpiStageLength(sensor);
    }
    return REGISTER.dpiBase + index * DPI_STAGE_LENGTH;
  }

  private async readDpiStage(index: number): Promise<{ x: number; y: number }> {
    const sensor = this.sensorKey();
    const data = await this.read(this.dpiAddress(index), atkDpiStageLength(sensor));
    const stage = sensor
      ? atkUnpackDpiStageForSensor(sensor, data)
      : atkUnpackDpiStage(data);
    if (!stage) {
      // A row can sum correctly and still hold a value this sensor's codec
      // rejects, which points at a misidentified model rather than bad data.
      const checksumValid = data.reduce((total, byte) => total + byte, 0) % 0x100 === 0x55;
      throw new Error(checksumValid
        ? "The mouse reported a DPI stage this sensor cannot produce; the model may be misidentified."
        : "The mouse reported a DPI stage that failed its checksum.");
    }
    return stage;
  }

  private stageIndex(system: Uint8Array): number {
    const stages = this.stageCount(system);
    return Math.min(system[4], stages - 1);
  }

  private stageCount(system: Uint8Array): number {
    const max = this.isR1() || this.hasVerifiedFullSettings() || this.isF1V3UltimatePlus() ? R1_MAX_DPI_STAGES : MAX_DPI_STAGES;
    return Math.min(Math.max(system[2], 1), max);
  }

  private decodePollingRate(value: number): number {
    const match = POLLING_RATES.find(([code]) => code === value);
    if (!match) throw new Error(`The mouse reported an unknown polling-rate value 0x${value.toString(16)}.`);
    return match[1];
  }

  private decodeLiftOffDistance(code: number): LiftOffDistance | null {
    if (this.usesPaw3950LiftOffCodes()) return PAW3950_LIFT_OFF_CODES.find(([value]) => value === code)?.[1] ?? null;
    if (this.usesR1LiftOffCodes()) return R1_LIFT_OFF_CODES.find(([value]) => value === code)?.[1] ?? null;
    const millimetres = atkDecodeLiftOff(code);
    if (millimetres === null) return null;
    if (millimetres < 1) return "Low";
    return millimetres < 1.5 ? "Medium" : "High";
  }

  private supportsLiftOffScale(): boolean {
    const sensor = this.sensorKey();
    return sensor === "PAW3950Ultra" || sensor === "PAW3955Master";
  }

  private liftOffScale(code: number): MouseStatus["liftOffScale"] {
    const millimetres = atkDecodeLiftOff(code);
    if (millimetres === null) return null;
    return {
      value: code,
      min: ATK_LIFT_OFF_MIN_CODE,
      max: ATK_LIFT_OFF_MAX_CODE,
      millimetres,
      minMillimetres: atkDecodeLiftOff(ATK_LIFT_OFF_MIN_CODE)!,
      maxMillimetres: atkDecodeLiftOff(ATK_LIFT_OFF_MAX_CODE)!,
    };
  }

  private decodeAngle(byte: number): number {
    return byte > 0x80 ? byte - 0x100 : byte;
  }

  /**
   * R1 polling comes from the live-settings row at 0x0070, not the A9 system
   * block (whose first pair is a link-mode byte on this family). A stock row
   * may be unpopulated, so fall back to the receiver's ceiling when unknown.
   */
  private async readPollingRate(system?: Uint8Array): Promise<number> {
    if (this.usesR1SystemRowPolling()) {
      // This receiver tops out at 1000 Hz. A code the table does not know — or
      // one left by a mouse that kept its 8K setting — is reported at the
      // ceiling rather than failing the whole status read, the same way the
      // live-settings path below treats an answer it cannot decode.
      const code = (system ?? await this.read(REGISTER.system, SYSTEM_LENGTH))[0]!;
      const match = POLLING_RATES.find(([value]) => value === code);
      return match ? Math.min(match[1], 1000) : 1000;
    }
    if (this.usesR1LiveSettings()) {
      const settings = await this.read(ATK_VXE_R1_SETTINGS_REGISTER, R1_SETTINGS_LENGTH).catch(() => null);
      const decoded = settings ? atkDecodeVxeR1PollingCode(settings[1]) : null;
      return decoded ?? 1000;
    }
    const rate = this.decodePollingRate((system ?? await this.read(REGISTER.system, SYSTEM_LENGTH))[0]!);
    // The mouse can retain its 8K setting when moved to a 1K receiver or NearLink.
    // Report the transport ceiling, not an impossible rate from stored settings.
    return this.usesAtk1kReceiver() || this.usesNearlinkLink() ? Math.min(rate, 1000) : rate;
  }

  private usesAtk1kReceiver(): boolean {
    return this.device.vendorId === VENDOR_ID.atk && this.device.productId === 0x101a;
  }

  /**
   * ATK HUB tops out at 1 kHz over NearLink: HUB's generic NK receiver or a catalog-flagged NearLink interface.
   * R1 transports keep their own polling lists; R1 CID/MIDs also match NearLink A9 entries in the catalog.
   */
  private usesNearlinkLink(): boolean {
    if (this.isR1()) return false;
    return this.features().isNearlink === true
      || (this.device.vendorId === VENDOR_ID.atk && NEARLINK_RECEIVER_PIDS.has(this.device.productId));
  }

  /**
   * The R1 applies the write through its live-settings row (OpenVXE sends it
   * fire-and-forget), so confirmation stays optimistic rather than erroring on
   * a register that may not echo what was applied.
   */
  private async setR1PollingRate(pollingRateHz: number): Promise<number> {
    const data = atkPackVxeR1PollingSetting(pollingRateHz);
    if (!data) throw new Error(`This mouse does not support ${pollingRateHz} Hz.`);
    await this.write(ATK_VXE_R1_SETTINGS_REGISTER, data);
    const confirmed = await this.readPollingRate();
    await delay(R1_LIVE_WRITE_SETTLE_MS);
    this.patch({ pollingRateHz: confirmed });
    return confirmed;
  }

  /** The R1's lift-off levels are 1 mm and 2 mm, applied through the live-settings row. */
  private async setR1LiftOffDistance(value: LiftOffDistance): Promise<LiftOffDistance> {
    const encoded = R1_LIFT_OFF_CODES.find(([, name]) => name === value);
    if (!encoded) throw new Error(`This mouse does not support a ${value.toLowerCase()} lift-off distance.`);
    await this.write(ATK_VXE_R1_SETTINGS_REGISTER, atkPackVxeR1LiveSetting(ATK_VXE_R1_LOD_SELECTOR, encoded[0]));
    await delay(R1_LIVE_WRITE_SETTLE_MS);
    this.patch({ liftOffDistance: value });
    return value;
  }

  private async setR1DebounceTime(milliseconds: number): Promise<number> {
    if (!Number.isInteger(milliseconds) || milliseconds < 1 || milliseconds > R1_DEBOUNCE_MAX_MS) {
      throw new Error(`Debounce must be a whole number of milliseconds between 1 and ${R1_DEBOUNCE_MAX_MS}.`);
    }
    await this.write(
      ATK_VXE_R1_SETTINGS_REGISTER,
      atkPackVxeR1LiveSetting(ATK_VXE_R1_DEBOUNCE_SELECTOR, milliseconds),
    );
    await delay(R1_LIVE_WRITE_SETTLE_MS);
    this.patch({ debounceMs: milliseconds });
    return milliseconds;
  }

  private async setR1AngleSnapping(enabled: boolean): Promise<boolean> {
    await this.write(
      ATK_VXE_R1_SETTINGS_REGISTER,
      atkPackVxeR1LiveSetting(ATK_VXE_R1_ANGLE_SELECTOR, enabled ? 0x10 : 0x00),
    );
    await delay(R1_LIVE_WRITE_SETTLE_MS);
    this.patch({ angleSnapping: enabled });
    return enabled;
  }

  private clearCachedStatus(): void {
    this.lastStatus = null;
    this.statusRevision += 1;
  }

  private patch(changes: Partial<MouseStatus>): void {
    if (this.lastStatus) this.lastStatus = { ...this.lastStatus, ...changes };
    this.statusRevision += 1;
    for (const key of Object.keys(changes)) {
      this.fieldRevisions.set(key as keyof MouseStatus, this.statusRevision);
    }
  }

  private hasValidChecksum(frame: Uint8Array): boolean {
    return frame.length === FRAME_LENGTH
      && frame[15] === weReportChecksum(WE_REPORT_ID, [...frame.subarray(0, 15)]);
  }

  private async readR1CurrentProfile(): Promise<number> {
    return await this.run(() => this.readR1CurrentProfileUnqueued());
  }

  private async readR1CurrentProfileUnqueued(): Promise<number> {
    const reply = await this.exchangeUnqueued(
      weBuildCmdPayload(ATK_COMPX_COMMAND.getCurrentConfig),
      (frame) => frame[0] === ATK_COMPX_COMMAND.getCurrentConfig
        && frame[1] === 0 && frame[4] >= 1 && this.hasValidChecksum(frame),
    );
    const profile = atkDecodeCurrentProfile(reply.subarray(DATA_OFFSET));
    if (profile === null) throw new Error("The mouse reported an invalid active configuration bank.");
    return profile;
  }

  private async identify(): Promise<void> {
    if (this.identified) return;
    if (this.identifyAttempts >= MAX_IDENTIFY_ATTEMPTS) {
      if (this.usesSharedR1Transport()) {
        throw new Error("The VXE R1 did not answer CID/MID; refusing to use the fallback DPI codec.");
      }
      return;
    }
    this.identifyAttempts += 1;
    const reply = await this.exchange(
      weBuildCmdPayload(CIDMID_COMMAND),
      (frame) => frame[0] === CIDMID_COMMAND && frame[4] >= 2,
    ).catch(() => null);
    if (!reply) {
      if (this.usesSharedR1Transport()) {
        throw new Error("The VXE R1 did not answer CID/MID; refusing to use the fallback DPI codec.");
      }
      return;
    }
    this.identified = true;
    this.cidMid = `${reply[DATA_OFFSET]},${reply[DATA_OFFSET + 1]}`;
    this.product = this.productForCidMid(this.cidMid);
  }

  /**
   * Resolves the CID/MID table entry for a connected mouse.
   *
   * The table is keyed on a namespace several models share: "2,29" is both the
   * VXE R1 SE (3554:f58f) and the ATK A9 3.0 NK (373b:1305), and "2,27" and
   * "2,32" collide the same way. An R1 entry therefore only applies on the USB
   * ids the R1 family answers on; a NearLink mouse reporting the same pair
   * keeps its own catalog identity instead of inheriting the R1 codecs.
   */
  private productForCidMid(cidMid: string): AtkProduct | null {
    const product = atkProductFor(this.device.vendorId, cidMid);
    if (product === null) return null;
    // Product strings are not USB identities and cannot disambiguate a shared
    // CID/MID. Restrict the R1 overrides to its known receivers and mice.
    if (product.family === "r1" && !this.usesSharedR1Transport()) return null;
    return product;
  }

  /**
   * Resolve the vendor catalog entry for this device, caching per CID/MID key
   * so a later identification refreshes a USB-id-only lookup. Works without a
   * CID/MID reply, so USB-id-only devices still get their feature set.
   */
  private resolveCatalog(): void {
    if (this.catalogResolved && this.catalogResolvedFor === this.cidMid) return;
    this.catalogResolved = true;
    this.catalogResolvedFor = this.cidMid;
    this.catalog = atkCatalogDevice(this.device.vendorId, this.device.productId, this.cidMid) ?? null;
  }

  /** Vendor catalog entry for this device, or null when it is unlisted. */
  private catalogEntry(): AtkDeviceDescriptor | null {
    this.resolveCatalog();
    return this.catalog;
  }

  /** Vendor capability flags for this device; empty when unlisted. */
  private features(): AtkDeviceFeatures {
    return this.catalogEntry()?.features ?? {};
  }

  /**
   * Sensor driving DPI limits and encoding: the verified hand-built product
   * sensor wins, otherwise the catalog sensor fills in for newly covered mice.
   */
  private sensorKey(): AtkSensor | null {
    if (this.product) return this.product.sensor;
    return atkCatalogSensorToSensor(this.catalogEntry()?.sensor ?? null) ?? atkCatalogSensorForCidMid(this.cidMid, this.device.vendorId);
  }

  private usesSharedR1Transport(): boolean {
    return (this.device.vendorId === VENDOR_ID.atk && this.device.productId === VXE_R1_RECEIVER_PID)
      || (this.device.vendorId === VENDOR_ID.vgn && ATK_COMPX_PRODUCT_IDS.includes(this.device.productId));
  }

  /** Only the SE/SE+ receiver family uses the selector-based 0x0070 live row. */
  private usesR1LiveSettings(): boolean {
    return this.isR1()
      && (this.device.productId === VXE_R1_RECEIVER_PID
        || (this.device.vendorId === VENDOR_ID.vgn && this.device.productId === VXE_R1_COMPX_RECEIVER_PID));
  }

  /**
   * The 0xf58e COMPX receiver keeps the polling rate in the system row's
   * value/checksum pair (byte 0), like the Pro Max transport. Its live-settings
   * row at 0x0070 holds other settings — measured on hardware: the row read
   * `01 10 00 44` (angle snapping on) while the system row held the polling
   * code and moved its active-stage pair when the mouse's DPI-cycle button was
   * pressed — so the SE+ live-row polling path writes the wrong place here.
   */
  private usesR1SystemRowPolling(): boolean {
    return this.device.vendorId === VENDOR_ID.vgn
      && this.device.productId === VXE_R1_COMPX_RECEIVER_PID;
  }

  /** Shorthand for the 0xf58e COMPX receiver this R1 SE docks into. */
  private usesR1CompxReceiver(): boolean {
    return this.device.vendorId === VENDOR_ID.vgn
      && this.device.productId === VXE_R1_COMPX_RECEIVER_PID;
  }

  private isR1ProMax(): boolean {
    return this.product === ATK_PRODUCTS["2,27"];
  }

  /** VXE R1 Pro (Compx CID 2, MID 8), captured behind the F58A 1K dongle. */
  private isR1Pro(): boolean {
    return this.device.vendorId === VENDOR_ID.vgn && this.product === ATK_COMPX_PRODUCTS["2,8"];
  }

  /**
   * The F58A dongle's captured write/echo protocol. The R1 Pro Max and the R1
   * Pro both pair with this dongle and ATK HUB sends them the same rows, so
   * the R1 Pro reuses the Pro Max receiver helpers for the settings that were
   * captured on it; see docs/vxe-r1-pro-testing.md for what was not.
   */
  private usesVerifiedR1ProMaxReceiverTransport(): boolean {
    return this.device.vendorId === VENDOR_ID.vgn
      && this.device.productId === VXE_R1_PRO_MAX_RECEIVER_PID
      && (this.isR1ProMax() || this.isR1Pro());
  }

  /**
   * Wired F58C and receiver F58A expose the same R1 Pro Max settings surface.
   * This predicate is for reads/UI only; write paths remain individually gated.
   */
  private usesR1ProMaxUiTransport(): boolean {
    return this.usesVerifiedR1WiredTransport()
      || this.usesVerifiedR1ProMaxReceiverTransport();
  }

  private usesVerifiedR1WiredTransport(): boolean {
    if (this.device.vendorId !== VENDOR_ID.vgn || this.isWireless()) return false;
    return (this.device.productId === VXE_R1_COMPX_MOUSE_PID && this.product === ATK_PRODUCTS["2,32"])
      || (this.device.productId === VXE_R1_PRO_MAX_MOUSE_PID && this.isR1ProMax());
  }

  private refusesR1EepromWrites(): boolean {
    return this.isR1() && !this.usesR1LiveSettings() && !this.usesVerifiedR1WiredTransport();
  }

  /**
   * Command 0x12 (GetMouseVersion) reports the version as BCD, matching the
   * Endgame Gear siblings: an A9 Nearlink dongle answering 0x01 0x23 is 1.23.
   */
  private async readFirmware(): Promise<string[]> {
    const reply = await this.exchange(
      weBuildCmdPayload(VERSION_COMMAND),
      (frame) => frame[0] === VERSION_COMMAND,
    ).catch(() => null);
    if (!reply) return [];
    const data = reply.subarray(DATA_OFFSET, DATA_OFFSET + Math.min(reply[4], MAX_DATA_LENGTH));
    if (data.length < 2) return [];
    const bcd = (byte: number) => byte.toString(16).padStart(2, "0");
    return [`Mouse ${Number(bcd(data[0]))}.${bcd(data[1])}`];
  }

  private async readBattery(): Promise<{
    percent: number | null;
    charging: boolean | null;
    millivolts: number | null;
  } | null> {
    const reply = await this.exchange(
      weBuildCmdPayload(BATTERY_COMMAND),
      (frame) => frame[0] === BATTERY_COMMAND,
    ).catch(() => null);
    if (!reply) return null;
    const length = Math.min(reply[4], MAX_DATA_LENGTH);
    const millivolts = length >= 4 ? (reply[DATA_OFFSET + 2] << 8) | reply[DATA_OFFSET + 3] : 0;
    return {
      percent: length >= 1 ? Math.min(reply[DATA_OFFSET], 100) : null,
      charging: length >= 2 ? reply[DATA_OFFSET + 1] !== 0 : null,
      millivolts: millivolts > 0 ? millivolts : null,
    };
  }

  /** Reads a run of EEPROM bytes, taking the queue for the whole exchange. */
  private async read(address: number, length: number): Promise<Uint8Array> {
    return await this.run(() => this.readUnqueued(address, length));
  }

  /** `read` without taking the queue; for callers already inside `run()`. */
  private async readUnqueued(address: number, length: number): Promise<Uint8Array> {
    const reply = await this.exchangeUnqueued(
      weBuildCmdPayload(WE_CMD_READ_EEPROM, [0, (address >> 8) & 0xff, address & 0xff, length]),
      // Some firmware answers a read with the write command id.
      (frame) => (frame[0] === WE_CMD_READ_EEPROM || frame[0] === WE_CMD_WRITE_EEPROM)
        && frame[1] === 0 && this.hasValidChecksum(frame)
        && frame[2] === ((address >> 8) & 0xff)
        && frame[3] === (address & 0xff)
        && frame[4] >= length,
    );
    return reply.subarray(DATA_OFFSET, DATA_OFFSET + length);
  }

  /** Writes a run of EEPROM bytes, taking the queue for the whole exchange. */
  private async write(address: number, data: readonly number[]): Promise<void> {
    if (this.refusesR1EepromWrites()) {
      throw new Error(`Persistent R1 EEPROM writes are available only over a verified wired transport (CID/MID ${this.cidMid ?? "unknown"}).`);
    }
    await this.run(() => this.writeUnqueued(address, data));
  }

  /** `write` without taking the queue; for callers already inside `run()`. */
  private async writeUnqueued(address: number, data: readonly number[]): Promise<void> {
    const payload = weBuildCmdPayload(
      WE_CMD_WRITE_EEPROM,
      [0, (address >> 8) & 0xff, address & 0xff, data.length, ...data],
    );
    await this.open();
    // Copy for an ArrayBuffer-backed view, as the WebHID typings require.
    await this.device.sendReport(WE_REPORT_ID, new Uint8Array(payload).buffer);
    await delay(WRITE_SETTLE_MS);
  }

  /**
   * F58A advanced settings are written as the complete 10-byte EEPROM row.
   * Callers remain individually gated until each field is hardware-verified.
   */
  private async writeR1ProMaxReceiverAdvanced(
    offset: number,
    value: number,
  ): Promise<number> {
    await this.identify();

    if (!this.usesVerifiedR1ProMaxReceiverTransport()) {
      throw new Error("R1 Pro Max receiver advanced writes are not available on this connection.");
    }

    const address = REGISTER.advanced;
    return await this.inRowTransaction(async () => {
      const block = Array.from(await this.read(address, ADVANCED_LENGTH));
      block.splice(offset, 2, ...wePackScalarPair(value));

      const payload = weBuildCmdPayload(
        WE_CMD_WRITE_EEPROM,
        [
          0,
          (address >> 8) & 0xff,
          address & 0xff,
          block.length,
          ...block,
        ],
      );

      await this.exchange(
        payload,
        (frame) => frame[0] === WE_CMD_WRITE_EEPROM
          && frame[1] === 0
          && frame[2] === ((address >> 8) & 0xff)
          && frame[3] === (address & 0xff)
          && frame[4] === block.length
          && this.hasValidChecksum(frame)
          && block.every((byte, index) => frame[DATA_OFFSET + index] === byte),
      );

      return (await this.read(address, ADVANCED_LENGTH))[offset]!;
    });
  }

  /**
   * The F58A vendor path writes LOD as one checksum-protected scalar pair at
   * EEPROM 0x000a and echoes the committed pair back on report 0x08.
   */
  private async writeR1ProMaxReceiverLiftOffDistance(code: number): Promise<void> {
    await this.identify();
    if (!this.usesVerifiedR1ProMaxReceiverTransport()) {
      throw new Error("R1 Pro Max receiver lift-off writes are not available on this connection.");
    }

    const data = wePackScalarPair(code);
    const address = REGISTER.liftOffDistance;
    const payload = weBuildCmdPayload(
      WE_CMD_WRITE_EEPROM,
      [
        0,
        (address >> 8) & 0xff,
        address & 0xff,
        data.length,
        ...data,
      ],
    );

    await this.exchange(
      payload,
      (frame) => frame[0] === WE_CMD_WRITE_EEPROM
        && frame[1] === 0
        && frame[2] === ((address >> 8) & 0xff)
        && frame[3] === (address & 0xff)
        && frame[4] === data.length
        && this.hasValidChecksum(frame)
        && data.every((byte, index) => frame[DATA_OFFSET + index] === byte),
    );
  }

  /**
   * ATK Hub writes F58A DPI records as an 8-byte pair of adjacent stages.
   * Preserve the neighbouring stage and require the receiver to echo the
   * complete group before the normal DPI readback confirms the active stage.
   */
  private async writeR1ProMaxReceiverDpiStage(
    index: number,
    stage: readonly number[],
  ): Promise<void> {
    await this.identify();
    if (!this.usesVerifiedR1ProMaxReceiverTransport()) {
      throw new Error("R1 Pro Max receiver DPI writes are not available on this connection.");
    }
    if (stage.length !== DPI_STAGE_LENGTH) {
      throw new Error("R1 Pro Max receiver DPI records must contain four bytes.");
    }

    const groupLength = DPI_STAGE_LENGTH * 2;
    const groupIndex = Math.floor(index / 2);
    const address = REGISTER.dpiBase + groupIndex * groupLength;
    const group = Array.from(await this.read(address, groupLength));

    group.splice(
      (index % 2) * DPI_STAGE_LENGTH,
      DPI_STAGE_LENGTH,
      ...stage,
    );

    const payload = weBuildCmdPayload(
      WE_CMD_WRITE_EEPROM,
      [
        0,
        (address >> 8) & 0xff,
        address & 0xff,
        group.length,
        ...group,
      ],
    );

    await this.exchange(
      payload,
      (frame) => frame[0] === WE_CMD_WRITE_EEPROM
        && frame[1] === 0
        && frame[2] === ((address >> 8) & 0xff)
        && frame[3] === (address & 0xff)
        && frame[4] === group.length
        && this.hasValidChecksum(frame)
        && group.every((byte, offset) => frame[DATA_OFFSET + offset] === byte),
    );
  }

  /**
   * The 0xf58e receiver stores DPI records in the same 8-byte adjacent-stage
   * pairs the F58A does, so a single-stage edit reads both stages and writes
   * the pair back through the plain EEPROM write.
   */
  private async writeR1GroupDpiStage(
    index: number,
    stage: readonly number[],
  ): Promise<void> {
    const groupLength = DPI_STAGE_LENGTH * 2;
    const groupIndex = Math.floor(index / 2);
    const address = REGISTER.dpiBase + groupIndex * groupLength;
    // Two stages share one EEPROM row, so the whole read-modify-write holds the
    // queue: an edit that read the row before this write would otherwise put
    // its stale copy back and drop this change.
    await this.run(async () => {
      const group = Array.from(await this.readUnqueued(address, groupLength));
      group.splice(
        (index % 2) * DPI_STAGE_LENGTH,
        DPI_STAGE_LENGTH,
        ...stage,
      );
      await this.writeUnqueued(address, group);
    });
  }

  /**
   * The verified F58A polling path writes the complete system row and echoes
   * the committed row back on report 0x08. No other receiver EEPROM writes
   * are enabled through this helper.
   *
   * It takes no queue of its own: every caller is already inside `run()` with
   * the row it is replacing in hand, and it deliberately does not call
   * `identify()`, which would send through `exchange` and queue behind the very
   * task this write is running inside. Callers identify first.
   */
  private async writeR1ProMaxReceiverSystemUnqueued(data: readonly number[]): Promise<void> {
    if (!this.usesVerifiedR1ProMaxReceiverTransport()) {
      throw new Error("R1 Pro Max receiver system writes are not available on this connection.");
    }
    if (data.length !== R1_SYSTEM_ROW_LENGTH) {
      throw new Error(
        `R1 Pro Max receiver system writes must preserve the complete ${R1_SYSTEM_ROW_LENGTH}-byte row.`,
      );
    }

    const payload = weBuildCmdPayload(
      WE_CMD_WRITE_EEPROM,
      [0, 0x00, 0x00, data.length, ...data],
    );

    await this.exchangeUnqueued(
      payload,
      (frame) => frame[0] === WE_CMD_WRITE_EEPROM
        && frame[1] === 0
        && frame[2] === 0
        && frame[3] === 0
        && frame[4] === data.length
        && this.hasValidChecksum(frame)
        && data.every((byte, index) => frame[DATA_OFFSET + index] === byte),
    );
  }

  /** Sends a report that expects no answer. */
  private async send(frame: Uint8Array): Promise<void> {
    await this.run(async () => {
      await this.open();
      await this.device.sendReport(WE_REPORT_ID, new Uint8Array(frame).buffer);
    });
  }

  /** Send a frame and resolve with the first input report the matcher accepts. */
  private async exchange(frame: Uint8Array, matches: (frame: Uint8Array) => boolean): Promise<Uint8Array> {
    return await this.run(() => this.exchangeUnqueued(frame, matches));
  }

  /**
   * The receive itself, without taking the queue. Callers that are already
   * inside `run()` use this so a read-modify-write sequence keeps the device to
   * itself from the first read to the confirming read.
   */
  private async exchangeUnqueued(
    frame: Uint8Array,
    matches: (frame: Uint8Array) => boolean,
  ): Promise<Uint8Array> {
    await this.open();
    return await new Promise<Uint8Array>((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        this.device.removeEventListener("inputreport", listener);
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error("The mouse did not answer — it may be asleep or out of range."));
      }, REPLY_TIMEOUT_MS);
      const listener = (event: HIDInputReportEvent) => {
        if (event.reportId !== WE_REPORT_ID) return;
        const reply = copyDataView(event.data);
        if (reply.length < FRAME_LENGTH || !matches(reply)) return;
        finish();
        resolve(reply);
      };
      this.device.addEventListener("inputreport", listener);
      this.device.sendReport(WE_REPORT_ID, new Uint8Array(frame).buffer).catch((error: unknown) => {
        finish();
        reject(error);
      });
    });
  }

  private async run<T>(task: () => Promise<T>): Promise<T> {
    const started = this.queue.then(task, task);
    this.queue = started.catch(() => undefined);
    return await started;
  }

  /**
   * Holds a whole read/patch/write of a shared row, so two setters patching
   * different fields cannot both read the old row and overwrite each other, and
   * a profile switch on the fully verified models cannot land in between.
   * The task's own reads and writes still go through run(); this is a
   * separate chain, so nesting cannot deadlock.
   */
  private async inRowTransaction<T>(task: () => Promise<T>): Promise<T> {
    const started = this.rowQueue.then(task, task);
    this.rowQueue = started.catch(() => undefined);
    return await started;
  }
}

/** Copies a report's data out of the view WebHID hands over. */
function copyDataView(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
}

function batteryState(battery: { charging: boolean | null } | null): MouseStatus["batteryState"] {
  if (!battery || battery.charging === null) return "Unknown";
  return battery.charging ? "Charging" : "Discharging";
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function parseHexColor(color: string): readonly [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function packRgb(rgb: readonly [number, number, number]): number[] {
  const sum = (rgb[0] + rgb[1] + rgb[2]) & 0xff;
  return [...rgb, (0x55 - sum) & 0xff];
}

function unpackRgb(record: Uint8Array): string | null {
  if (record.length < 4 || (record[0]! + record[1]! + record[2]! + record[3]!) % 0x100 !== 0x55) return null;
  return `#${[record[0], record[1], record[2]].map((value) => value!.toString(16).padStart(2, "0")).join("")}`;
}
