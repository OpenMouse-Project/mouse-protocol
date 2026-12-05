import type { MouseStatus } from "../mouse-types.ts";
import { WLMOUSE_MAX_POLLING_HZ, WLMOUSE_PRODUCTS } from "../vendors.ts";
import {
  COMPX_HEADER_LENGTH as HEADER_LENGTH,
  COMPX_PACKET_LENGTH as PACKET_LENGTH,
  COMPX_REPORT_ID as REPORT_ID,
  COMPX_STATUS as STATUS,
  compaxDecodeDpiStages,
  compaxDecodeFirmware,
  compaxDecodeLiftOff,
  compaxDecodePollingRate,
  compaxDecodeSleep,
  compaxEncodeRequest,
  WLMOUSE_BEAST_X_V2_DPI_MAX,
  WLMOUSE_BEAST_X_V2_DPI_MIN,
  WLMOUSE_BEAST_X_V2_DPI_STEP,
  WLMOUSE_BEAST_X_V2_MACRO_SLOTS,
  WLMOUSE_BEAST_X_V2_PIDS,
  WLMOUSE_BEAST_X_V2_PROFILE_COUNT,
  WLMOUSE_BEAST_X_V2_SCREEN,
  WLMOUSE_BUTTON_ID,
  WLMOUSE_BUTTON_NAMES,
  WLMOUSE_BUTTON_OPTIONS,
  WLMOUSE_DEFAULT_BUTTON_MAPPINGS,
  WLMOUSE_DEFAULT_DPI_COLORS,
  WLMOUSE_DONGLE_DEFAULT_SCREEN,
  WLMOUSE_LOD_HEIGHTS_MM,
  WLMOUSE_LOD_MODE,
  WLMOUSE_POLLING_RATES as POLLING_RATES,
  WLMOUSE_VENDOR_ID,
  wlmouseBindingToLabel,
  wlmouseDecodeBhop,
  wlmouseDecodeButtonBinding,
  wlmouseDecodeDongleDefaultScreen,
  wlmouseDecodeDpiColors,
  wlmouseDecodeDynamicDpi,
  wlmouseDecodeImageFormat,
  wlmouseDecodeLodMm,
  wlmouseDecodeLodMode,
  wlmouseDecodeMacroEvents,
  wlmouseDecodeSensorPosition,
  wlmouseEncodeBhop,
  wlmouseEncodeButtonBinding,
  wlmouseEncodeDongleImagePackets,
  wlmouseEncodeDpiColors,
  wlmouseEncodeDynamicDpi,
  wlmouseEncodeLodMm,
  wlmouseEncodeMacroEvents,
  wlmouseEncodeSensorPosition,
  wlmouseLabelToBinding,
  type CompaxDpiStage,
  type WLMouseBhopSettings,
  type WLMouseButtonBinding,
  type WLMouseButtonName,
  type WLMouseDongleDefaultScreen,
  type WLMouseDongleImage,
  type WLMouseDongleScreenStatus,
  type WLMouseDynamicDpi,
  type WLMouseLodMode,
  type WLMouseMacro,
  type WLMouseMacroEvent,
  type WLMouseSensorPosition,
  type WLMouseStatusExtension,
} from "@openmouse/protocol/wlmouse";

export { WLMOUSE_VENDOR_ID };

// Beast X 4K (0xa887) exposes the same HID descriptor shape as the other Beast X
// variants (including a feature report at COMPX_REPORT_ID), so isSupported() below
// would otherwise match it — but its firmware never answers the compx page/command
// protocol: every request times out on all interface splits. Confirmed via community
// report (Windows + Fedora, product 36a7:a887). It speaks a report-4 protocol instead,
// handled by WLMouseBeastX4kHidClient (beast-x-4k-hid.ts).
const DESKTOP_SOFTWARE_ONLY_PRODUCTS = new Set([0xa887]);

const RESPONSE_ATTEMPTS = 12;
const RESPONSE_DELAY_MS = 30;
const WAKE_DELAY_MS = 300;
const QUICK_ATTEMPTS = 3;
const FRAME_OFFSETS = [0, 1] as const;
const SLEEP_DISABLED = 0xffff;
const SLEEP_DISABLED_MIN = 0xff00;

const DPI_STEP = 50;
const DPI_MAX = 30000;
const LCD_REPORT_LENGTH = 512;

const TARGET = {
  dongle: 0x00,
  // The receiver answers for the mouse it is paired with on its own target,
  // separate from the pass-through that reaches the mouse itself.
  pairing: 0x01,
  mouse: 0x02,
} as const;

const PAGE = {
  device: 0x00,
  profile: 0x01,
  lighting: 0x02,
  buttons: 0x03,
  macros: 0x04,
  lcd: 0x05,
} as const;

type LiftOffDistance = NonNullable<MouseStatus["liftOffDistance"]>;

const LIFT_OFF_DISTANCES: ReadonlyArray<readonly [number, LiftOffDistance]> = [
  [0x87, "Low"],
  [0x01, "Medium"],
  [0x02, "High"],
];

interface WLMouseRequest {
  target: number;
  page: number;
  command: number;
  length: number;
  args: readonly number[];
  attempts?: number;
}

const READ = {
  firmware: { target: TARGET.mouse, page: PAGE.device, command: 0x81, length: 0x10, args: [] },
  dongleFirmware: { target: TARGET.dongle, page: PAGE.device, command: 0x81, length: 0x10, args: [], attempts: 2 },
  serial: { target: TARGET.mouse, page: PAGE.device, command: 0x82, length: 0x02, args: [] },
  battery: { target: TARGET.mouse, page: PAGE.device, command: 0x83, length: 0x02, args: [] },
  activeProfile: { target: TARGET.mouse, page: PAGE.device, command: 0x85, length: 0x01, args: [] },
  profileList: { target: TARGET.mouse, page: PAGE.device, command: 0x86, length: 0x01, args: [], attempts: 2 },
  profileName: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.device, command: 0x8e, length: 58, args: [profile], attempts: 2 }),
  macroIds: { target: TARGET.mouse, page: PAGE.macros, command: 0x85, length: 8, args: [0, WLMOUSE_BEAST_X_V2_MACRO_SLOTS], attempts: 2 },
  macroName: (slot: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.macros, command: 0x86, length: 58, args: [slot, 56], attempts: 2 }),
  macroDataSize: (slot: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.macros, command: 0x81, length: 6, args: [(slot >> 8) & 0xff, slot & 0xff], attempts: 2 }),
  // Product id of the mouse currently paired to the receiver, big-endian in the
  // last two payload bytes. The shared 1K dongle enumerates under one product
  // id whatever it is paired with, so this is the only way to know the model.
  pairedProduct: { target: TARGET.pairing, page: PAGE.device, command: 0x8b, length: 0x06, args: [0x02], attempts: 2 },
} as const;

const PROFILE_READ = {
  sleepTimeout: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.device, command: 0x87, length: 0x03, args: [profile] }),
  debounce: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.device, command: 0x88, length: 0x02, args: [profile] }),
  bhopWheel: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.device, command: 0xa4, length: 0x05, args: [profile], attempts: 2 }),
  dpiStages: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x81, length: 0x0a, args: [profile, DPI_STAGE_MAX] }),
  activeStage: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x82, length: 0x02, args: [profile] }),
  pollingRate: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x80, length: 0x02, args: [profile] }),
  liftOffDistance: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x88, length: 0x03, args: [profile] }),
  separateAxes: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x8d, length: 0x02, args: [profile] }),
  angleSnapping: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x84, length: 0x02, args: [profile] }),
  motionSync: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x89, length: 0x02, args: [profile] }),
  rippleControl: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x8a, length: 0x02, args: [profile] }),
  hyperMode: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x8b, length: 0x02, args: [profile] }),
  turboMode: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x93, length: 0x02, args: [profile] }),
  angleTuning: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x94, length: 0x02, args: [profile] }),
  sensorPosition: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x95, length: 0x03, args: [profile], attempts: 2 }),
  dynamicDpi: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.profile, command: 0x9a, length: 0x09, args: [profile], attempts: 2 }),
  dpiStageColors: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.lighting, command: 0x81, length: 19, args: [profile], attempts: 2 }),
  buttonCombination: (profile: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.buttons, command: 0x81, length: 0x02, args: [profile] }),
  buttonBinding: (profile: number, buttonId: number): WLMouseRequest =>
    ({ target: TARGET.mouse, page: PAGE.buttons, command: 0x80, length: 15, args: [profile, buttonId, 0, 0xff, 10], attempts: 2 }),
} as const;

const WRITE = {
  factoryReset: 0x00,
  activeProfile: 0x05,
  sleepTimeout: 0x07,
  debounce: 0x08,
  resetProfile: 0x0d,
  profileName: 0x0e,
  bhopWheel: 0x24,
  pollingRate: 0x00,
  dpiStages: 0x01,
  activeStage: 0x02,
  angleSnapping: 0x04,
  liftOffDistance: 0x08,
  motionSync: 0x09,
  rippleControl: 0x0a,
  hyperMode: 0x0b,
  separateAxes: 0x0d,
  turboMode: 0x13,
  angleTuning: 0x14,
  sensorPosition: 0x15,
  dynamicDpi: 0x1a,
  dpiStageColors: 0x01,
  buttonBinding: 0x00,
  buttonCombination: 0x01,
  macroAllocate: 0x01,
  macroDelete: 0x02,
  macroData: 0x03,
  macroName: 0x06,
} as const;

const LCD_CMD = {
  writeImage: 0x00,
  readImageVerify: 0x80,
  locateImage: 0x04,
  finishUpdate: 0x05,
  setLcdState: 0x06,
  getLcdState: 0x86,
  getImageCount: 0x07,
  readImageChunk: 0x88,
  deleteImages: 0x09,
  setDefaultScreen: 0x0a,
  getDefaultScreen: 0x8a,
  setDoubleTap: 0x0c,
  getDoubleTap: 0x8c,
} as const;

const DPI_STAGE_MAX = 6;
const ANGLE_TUNING_LIMIT = 30;
const DEBOUNCE_MAX_MS = 15;
const SLEEP_SECONDS: readonly number[] = [30, 60, 120, 300, 600, 1800];
const NOTIFY_REPORT_ID = 4;
const NOTIFY_DEBOUNCE_MS = 200;
const NOTIFY_KINDS = new Set([0x03, 0x06, 0x08]);

export type WLMouseDpiStage = CompaxDpiStage;

export class WLMouseHidClient {
  readonly canDisableSleep = true;

  private queue: Promise<unknown> = Promise.resolve();
  private readonly staticReads = new Map<string, Promise<Uint8Array | null>>();
  private lastStatus: MouseStatus | null = null;
  private notifier: HIDDevice | null = null;
  private notifyListener: ((event: HIDInputReportEvent) => void) | null = null;
  private lcdDevice: HIDDevice | null = null;
  private lcd512Probed = false;
  private activeProfile = 1;
  private pairedProductId: number | null = null;

  readonly device: HIDDevice;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== WLMOUSE_VENDOR_ID || DESKTOP_SOFTWARE_ONLY_PRODUCTS.has(device.productId)) {
      return false;
    }
    const hasConfig = device.collections.some((collection) => this.hasConfigReport(collection));
    if (!hasConfig) return false;
    // The Beast X V2 / HUAN dongles expose a separate 512-byte feature-report-0
    // HID interface strictly for LCD screen traffic. Keep the 64-byte channel as
    // the primary command client; the 512-byte sibling is opened on demand.
    if (this.hasFeatureReportSize(device, LCD_REPORT_LENGTH) && !this.hasFeatureReportSize(device, PACKET_LENGTH)) {
      return false;
    }
    return true;
  }

  private static hasConfigReport(collection: HIDCollectionInfo): boolean {
    return collection.featureReports.some((report) => report.reportId === REPORT_ID)
      || collection.children.some((child) => this.hasConfigReport(child));
  }

  private static featureReportByteSize(report: HIDReportInfo): number {
    if (!report.items?.length) return 0;
    let bits = 0;
    for (const item of report.items) {
      bits += (item.reportSize || 0) * (item.reportCount || 0);
    }
    return Math.ceil(bits / 8);
  }

  private static hasFeatureReportSize(device: HIDDevice, byteLength: number): boolean {
    const checkCollection = (collection: HIDCollectionInfo): boolean => {
      for (const report of collection.featureReports ?? []) {
        if (report.reportId !== REPORT_ID) continue;
        if (this.featureReportByteSize(report) === byteLength) return true;
        if (report.items?.some((item) => item.reportCount === byteLength)) return true;
      }
      return (collection.children ?? []).some((child) => checkCollection(child));
    };
    return (device.collections ?? []).some((collection) => checkCollection(collection));
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    this.staticReads.clear();
    this.lastStatus = null;
    if (this.notifier && this.notifyListener) {
      this.notifier.removeEventListener("inputreport", this.notifyListener);
      if (this.notifier.opened) await this.notifier.close();
    }
    this.notifier = null;
    this.notifyListener = null;
    if (this.lcdDevice) {
      if (this.lcdDevice !== this.device && this.lcdDevice.opened) await this.lcdDevice.close();
      this.lcdDevice = null;
    }
    this.lcd512Probed = false;
    if (this.device.opened) await this.device.close();
  }

  async startNotifications(onChange: () => void): Promise<boolean> {
    if (this.notifier) return true;
    const devices = await navigator.hid?.getDevices() ?? [];
    const sibling = devices.find((candidate) =>
      candidate !== this.device
      && candidate.vendorId === this.device.vendorId
      && candidate.productId === this.device.productId
      && candidate.collections.some((collection) =>
        collection.inputReports.some((report) => report.reportId === NOTIFY_REPORT_ID)));
    if (!sibling) return false;
    if (!sibling.opened) await sibling.open();

    let timer: number | null = null;
    this.notifyListener = (event: HIDInputReportEvent) => {
      if (event.reportId !== NOTIFY_REPORT_ID || !NOTIFY_KINDS.has(event.data.getUint8(0))) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        onChange();
      }, NOTIFY_DEBOUNCE_MS);
    };
    sibling.addEventListener("inputreport", this.notifyListener);
    this.notifier = sibling;
    return true;
  }

  private once(key: string, read: () => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
    const pending = this.staticReads.get(key);
    if (pending) return pending;
    const started = read();
    this.staticReads.set(key, started);
    started.catch(() => this.staticReads.delete(key));
    return started;
  }

  isBeastXV2(): boolean {
    return WLMOUSE_BEAST_X_V2_PIDS.has(this.pairedProductId ?? this.device.productId);
  }

  private dpiLimits(): { min: number; max: number; step: number } {
    if (this.isBeastXV2()) {
      return { min: WLMOUSE_BEAST_X_V2_DPI_MIN, max: WLMOUSE_BEAST_X_V2_DPI_MAX, step: WLMOUSE_BEAST_X_V2_DPI_STEP };
    }
    return { min: DPI_STEP, max: DPI_MAX, step: DPI_STEP };
  }

  displayName(): string {
    const known = WLMOUSE_PRODUCTS.get(this.pairedProductId ?? this.device.productId);
    if (!known) return this.device.productName || "WLmouse";
    // The shared-receiver entries already carry the brand in their name.
    return known.name.startsWith("WLmouse") ? known.name : `WLmouse ${known.name}`;
  }

  getSleepOptions(): readonly number[] {
    return SLEEP_SECONDS;
  }

  getDebounceMaxMs(): number {
    return DEBOUNCE_MAX_MS;
  }

  maxPollingRateHz(): number | null {
    const known = WLMOUSE_MAX_POLLING_HZ.get(this.device.productId);
    if (known !== undefined) return known;
    const marker = /(\d+)\s*K\b/i.exec(this.device.productName || "");
    return marker ? Number(marker[1]) * 1000 : null;
  }

  getSupportedPollingRates(): number[] {
    const rates = [...new Set(POLLING_RATES.map(([, hertz]) => hertz))].sort((left, right) => left - right);
    const max = this.maxPollingRateHz();
    return max === null ? rates : rates.filter((rate) => rate <= max);
  }

  getDpiOptions(): number[] {
    const { min, max, step } = this.dpiLimits();
    const options: number[] = [];
    for (let dpi = min; dpi <= max; dpi += step) options.push(dpi);
    return options;
  }

  isWireless(): boolean {
    const known = WLMOUSE_PRODUCTS.get(this.device.productId);
    if (known) return known.wireless;
    return /receiver|dongle/i.test(this.device.productName || "");
  }

  async readStatus(live = false): Promise<MouseStatus> {
    await this.open();
    if (live && this.lastStatus) return await this.readLiveStatus(this.lastStatus);
    const wireless = this.isWireless();
    const firmware = await this.once("firmware", () => this.request(READ.firmware));
    if (!firmware) throw new Error("The mouse did not report a firmware version.");
    const dongleFirmware = await this.once("dongleFirmware", () =>
      wireless ? this.request(READ.dongleFirmware).catch(() => null) : Promise.resolve(null));
    const serial = await this.once("serial", () => this.request(READ.serial).catch(() => null));
    const battery = await this.request(READ.battery);
    // Profile-page commands must address the profile the mouse is actually
    // running, not a fixed slot: writing to profile 1 is silently ignored when
    // a different onboard profile is active.
    const activeProfileReply = await this.request(READ.activeProfile).catch(() => null);
    const profile = activeProfileReply ? Math.max(1, activeProfileReply[0]) : 1;
    this.activeProfile = profile;
    const sleepTimeout = await this.request(PROFILE_READ.sleepTimeout(profile)).catch(() => null);
    const debounce = await this.request(PROFILE_READ.debounce(profile)).catch(() => null);
    const stages = this.decodeDpiStages(await this.request(PROFILE_READ.dpiStages(profile)));
    const activeStage = this.stageIndex((await this.request(PROFILE_READ.activeStage(profile)))[1], stages.length);
    const pollingRate = await this.request(PROFILE_READ.pollingRate(profile));
    const liftOffDistance = await this.request(PROFILE_READ.liftOffDistance(profile));
    const separateAxes = await this.request(PROFILE_READ.separateAxes(profile)).catch(() => null);
    const angleSnapping = await this.request(PROFILE_READ.angleSnapping(profile)).catch(() => null);
    const motionSync = await this.request(PROFILE_READ.motionSync(profile)).catch(() => null);
    const rippleControl = await this.request(PROFILE_READ.rippleControl(profile)).catch(() => null);
    // Not every model has these, and one that does not answers `unsupported`
    // rather than failing the read, so null here means "no such control".
    const hyperMode = await this.request(PROFILE_READ.hyperMode(profile)).catch(() => null);
    const turboMode = await this.request(PROFILE_READ.turboMode(profile)).catch(() => null);
    const angleTuning = await this.request(PROFILE_READ.angleTuning(profile)).catch(() => null);
    const buttonCombination = await this.request(PROFILE_READ.buttonCombination(profile)).catch(() => null);
    if (wireless) await this.readPairedProduct();

    const beastXV2 = this.isBeastXV2();
    const limits = this.dpiLimits();
    const lodMm = wlmouseDecodeLodMm(liftOffDistance[1]);
    const lodMode = beastXV2 ? wlmouseDecodeLodMode(liftOffDistance[2]) : null;
    const lodIndex = lodMm === null ? -1 : WLMOUSE_LOD_HEIGHTS_MM.findIndex((height) => Math.abs(height - lodMm) < 0.05);

    let dpiStageColors: string[] | undefined;
    let profileCount: number | undefined;
    let profileNames: string[] | undefined;
    let buttonMappings: Record<string, string> | undefined;
    let wlmouseExt: WLMouseStatusExtension | undefined;

    if (beastXV2) {
      const colorReply = await this.request(PROFILE_READ.dpiStageColors(profile)).catch(() => null);
      const decodedColors = wlmouseDecodeDpiColors(colorReply, DPI_STAGE_MAX);
      if (decodedColors) dpiStageColors = decodedColors.slice(0, stages.length);

      const profileListReply = await this.request(READ.profileList).catch(() => null);
      const count = profileListReply && profileListReply[0] >= 1 && profileListReply[0] <= 8
        ? profileListReply[0]
        : WLMOUSE_BEAST_X_V2_PROFILE_COUNT;
      profileCount = count;
      profileNames = await this.readProfileNames(count);

      const bhopReply = await this.request(PROFILE_READ.bhopWheel(profile)).catch(() => null);
      const sensorPosReply = await this.request(PROFILE_READ.sensorPosition(profile)).catch(() => null);
      const dynamicDpiReply = await this.request(PROFILE_READ.dynamicDpi(profile)).catch(() => null);
      const dongleScreen = wireless ? await this.readDongleScreen().catch(() => null) : null;
      buttonMappings = await this.readButtonMappings(profile).catch(() => undefined);

      wlmouseExt = {
        lodMode,
        lodMm,
        bhopWheel: wlmouseDecodeBhop(bhopReply),
        sensorPosition: wlmouseDecodeSensorPosition(sensorPosReply),
        dynamicDpi: wlmouseDecodeDynamicDpi(dynamicDpiReply),
        dongleScreen,
        macroSlots: WLMOUSE_BEAST_X_V2_MACRO_SLOTS,
      };
    }

    const stage = stages[activeStage];
    if (!stage) throw new Error("The mouse did not report any DPI stages.");
    return this.lastStatus = {
      brand: "WLMouse",
      name: this.displayName(),
      ui: {
        family: "wlmouse",
        hideUnsupportedPollingRates: true,
        forceShowBattery: true,
        ...(beastXV2 && wireless ? { receiverControls: true } : {}),
        dpiStageEditor: {
          maxStages: DPI_STAGE_MAX,
          countEditable: true,
          minDpi: limits.min,
          maxDpi: limits.max,
          stepDpi: limits.step,
        },
      },
      batteryPercent: battery[1] <= 100 ? battery[1] : null,
      batteryState: battery[0] === 1 ? "Charging" : "Discharging",
      dpi: stage.x,
      dpiY: stage.y,
      dpiStages: stages.map((entry) => entry.x),
      ...(beastXV2 ? { dpiStagesY: stages.map((entry) => entry.y) } : {}),
      ...(dpiStageColors ? { dpiStageColors } : {}),
      activeDpiStage: activeStage,
      supportsSeparateDpiAxes: separateAxes ? separateAxes[1] === 1 : false,
      pollingRateHz: this.decodePollingRate(pollingRate[1]),
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: activeProfileReply ? activeProfileReply[0] : null,
      ...(profileCount !== undefined ? { profileCount } : {}),
      ...(profileNames ? { profileNames } : {}),
      ...(buttonMappings ? {
        buttonMappings,
        buttonOptions: [...WLMOUSE_BUTTON_OPTIONS],
        defaultButtonMappings: { ...WLMOUSE_DEFAULT_BUTTON_MAPPINGS },
      } : {}),
      angleSnapping: angleSnapping ? angleSnapping[1] === 1 : null,
      motionSync: motionSync ? motionSync[1] === 1 : null,
      rippleControl: rippleControl ? rippleControl[1] === 1 : null,
      hyperMode: hyperMode ? hyperMode[1] === 1 : null,
      turboMode: turboMode ? turboMode[1] === 1 : null,
      buttonCombination: buttonCombination ? buttonCombination[1] === 1 : null,
      angleTuning: angleTuning ? this.decodeAngleTuning(angleTuning[1]) : null,
      connectionType: wireless ? "Wireless" : "Wired",
      connectionDetail: wireless ? "2.4 GHz receiver" : "Wired USB",
      unitId: this.decodeText(serial),
      debounceMs: debounce ? debounce[1] : null,
      sleepTimeout: this.decodeSleepTimeout(sleepTimeout),
      liftOffDistance: this.decodeLiftOffDistance(liftOffDistance[1]),
      ...(beastXV2 && lodIndex >= 0 ? {
        liftOffScale: {
          value: lodIndex,
          min: 0,
          max: WLMOUSE_LOD_HEIGHTS_MM.length - 1,
          millimetres: WLMOUSE_LOD_HEIGHTS_MM[lodIndex]!,
          minMillimetres: WLMOUSE_LOD_HEIGHTS_MM[0]!,
          maxMillimetres: WLMOUSE_LOD_HEIGHTS_MM[WLMOUSE_LOD_HEIGHTS_MM.length - 1]!,
          millimetresByCode: [...WLMOUSE_LOD_HEIGHTS_MM],
        },
      } : {}),
      ...(wlmouseExt ? { wlmouse: wlmouseExt } : {}),
      firmware: dongleFirmware
        ? [this.decodeFirmware("Mouse", firmware), this.decodeFirmware("Dongle", dongleFirmware)]
        : [this.decodeFirmware("Mouse", firmware)],
    };
  }

  private async readLiveStatus(previous: MouseStatus): Promise<MouseStatus> {
    const battery = await this.request(READ.battery);
    const pollingRate = await this.request(PROFILE_READ.pollingRate(this.activeProfile));
    return this.lastStatus = {
      ...previous,
      batteryPercent: battery[1] <= 100 ? battery[1] : null,
      batteryState: battery[0] === 1 ? "Charging" : "Discharging",
      pollingRateHz: this.decodePollingRate(pollingRate[1]),
    };
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    const encoded = POLLING_RATES.find(([, hertz]) => hertz === pollingRateHz);
    if (!encoded || !this.getSupportedPollingRates().includes(pollingRateHz)) {
      throw new Error(`This mouse does not support ${pollingRateHz} Hz.`);
    }
    const profile = await this.currentProfile();
    await this.write(PAGE.profile, WRITE.pollingRate, profile, [encoded[0]]);
    const confirmed = this.decodePollingRate((await this.request(PROFILE_READ.pollingRate(profile)))[1]);
    if (confirmed !== pollingRateHz) {
      throw new Error(`The mouse kept ${confirmed} Hz instead of ${pollingRateHz} Hz.`);
    }
    this.patch({ pollingRateHz: confirmed });
    return confirmed;
  }

  async setLiftOffDistance(value: LiftOffDistance): Promise<LiftOffDistance> {
    const encoded = LIFT_OFF_DISTANCES.find(([, name]) => name === value);
    if (!encoded) throw new Error(`This mouse does not support a ${value.toLowerCase()} lift-off distance.`);
    const profile = await this.currentProfile();
    const payload = this.isBeastXV2() ? [encoded[0], WLMOUSE_LOD_MODE.standard] : [encoded[0]];
    await this.write(PAGE.profile, WRITE.liftOffDistance, profile, payload);
    const reply = await this.request(PROFILE_READ.liftOffDistance(profile));
    const confirmed = this.decodeLiftOffDistance(reply[1]);
    if (confirmed !== value) {
      throw new Error(`The mouse kept a ${String(confirmed).toLowerCase()} lift-off distance instead of ${value.toLowerCase()}.`);
    }
    this.patch({ liftOffDistance: confirmed });
    return confirmed;
  }

  /** Sets exact lift-off height (0.7..2.0 mm in 0.1 mm steps) and Standard vs Precise mode (Beast X V2). */
  async setLiftOffHeight(millimetres: number, mode: WLMouseLodMode = "precise"): Promise<{ millimetres: number; mode: WLMouseLodMode }> {
    const code = wlmouseEncodeLodMm(millimetres);
    const modeByte = mode === "precise" ? WLMOUSE_LOD_MODE.precise : WLMOUSE_LOD_MODE.standard;
    const profile = await this.currentProfile();
    await this.write(PAGE.profile, WRITE.liftOffDistance, profile, [code, modeByte]);
    const reply = await this.request(PROFILE_READ.liftOffDistance(profile));
    const confirmedMm = wlmouseDecodeLodMm(reply[1]);
    const confirmedMode = wlmouseDecodeLodMode(reply[2]);
    if (confirmedMm === null || Math.abs(confirmedMm - millimetres) > 0.05) {
      throw new Error(`The mouse kept a ${confirmedMm ?? "unknown"} mm lift-off height instead of ${millimetres} mm.`);
    }
    const index = WLMOUSE_LOD_HEIGHTS_MM.findIndex((height) => Math.abs(height - confirmedMm) < 0.05);
    this.patch({
      liftOffDistance: this.decodeLiftOffDistance(reply[1]),
      ...(index >= 0 ? {
        liftOffScale: {
          value: index,
          min: 0,
          max: WLMOUSE_LOD_HEIGHTS_MM.length - 1,
          millimetres: WLMOUSE_LOD_HEIGHTS_MM[index]!,
          minMillimetres: WLMOUSE_LOD_HEIGHTS_MM[0]!,
          maxMillimetres: WLMOUSE_LOD_HEIGHTS_MM[WLMOUSE_LOD_HEIGHTS_MM.length - 1]!,
          millimetresByCode: [...WLMOUSE_LOD_HEIGHTS_MM],
        },
      } : {}),
    });
    this.patchWLMouse({ lodMm: confirmedMm, lodMode: confirmedMode });
    return { millimetres: confirmedMm, mode: confirmedMode };
  }

  /** Shared `liftOffScale` setter: index 0..13 maps to 0.7..2.0 mm in Precise mode. */
  async setLiftOffScale(index: number): Promise<number> {
    const height = WLMOUSE_LOD_HEIGHTS_MM[index];
    if (height === undefined) {
      throw new Error(`Lift-off index must be between 0 and ${WLMOUSE_LOD_HEIGHTS_MM.length - 1}.`);
    }
    await this.setLiftOffHeight(height, "precise");
    return index;
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    return await this.setFlag(WRITE.angleSnapping, PROFILE_READ.angleSnapping, enabled, "angleSnapping", "angle snapping");
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    return await this.setFlag(WRITE.motionSync, PROFILE_READ.motionSync, enabled, "motionSync", "Motion Sync");
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    return await this.setFlag(WRITE.rippleControl, PROFILE_READ.rippleControl, enabled, "rippleControl", "ripple control");
  }

  async setHyperMode(enabled: boolean): Promise<boolean> {
    return await this.setFlag(WRITE.hyperMode, PROFILE_READ.hyperMode, enabled, "hyperMode", "high-speed mode");
  }

  /**
   * Turbo mode pins the sensor at 20K FPS. The mouse only runs it with
   * high-speed mode on, so a turbo write can read back off until that is set.
   */
  async setTurboMode(enabled: boolean): Promise<boolean> {
    return await this.setFlag(WRITE.turboMode, PROFILE_READ.turboMode, enabled, "turboMode", "turbo mode");
  }

  async setButtonCombination(enabled: boolean): Promise<boolean> {
    return await this.setFlag(
      WRITE.buttonCombination,
      PROFILE_READ.buttonCombination,
      enabled,
      "buttonCombination",
      "button combinations",
      PAGE.buttons,
    );
  }

  /** Enables or disables independent X/Y DPI axes. Turning it off mirrors X onto Y for all stages. */
  async setSeparateDpiAxes(enabled: boolean): Promise<boolean> {
    const profile = await this.currentProfile();
    await this.write(PAGE.profile, WRITE.separateAxes, profile, [enabled ? 1 : 0]);
    const confirmed = (await this.request(PROFILE_READ.separateAxes(profile)))[1] === 1;
    if (confirmed !== enabled) {
      throw new Error(`The mouse left separate X/Y DPI axes ${confirmed ? "on" : "off"}.`);
    }
    if (!confirmed) {
      const stages = await this.readStages(profile);
      await this.writeStages(profile, stages.map((stage) => ({ x: stage.x, y: stage.x })));
    }
    this.patch({ supportsSeparateDpiAxes: confirmed });
    return confirmed;
  }

  async setAngleTuning(degrees: number): Promise<number> {
    if (!Number.isInteger(degrees) || Math.abs(degrees) > ANGLE_TUNING_LIMIT) {
      throw new Error(`The sensor angle must be a whole number of degrees between -${ANGLE_TUNING_LIMIT} and ${ANGLE_TUNING_LIMIT}.`);
    }
    const profile = await this.currentProfile();
    // A negative angle goes on the wire as two's complement in one byte.
    await this.write(PAGE.profile, WRITE.angleTuning, profile, [degrees & 0xff]);
    const confirmed = this.decodeAngleTuning((await this.request(PROFILE_READ.angleTuning(profile)))[1]);
    if (confirmed !== degrees) {
      throw new Error(`The mouse kept a ${confirmed}° sensor angle instead of ${degrees}°.`);
    }
    this.patch({ angleTuning: confirmed });
    return confirmed;
  }

  /** Sets the simulated sensor position offset (-5..5 on X and Y, Beast X V2). */
  async setSensorPosition(x: number, y: number): Promise<WLMouseSensorPosition> {
    const encoded = wlmouseEncodeSensorPosition(x, y);
    const profile = await this.currentProfile();
    await this.write(PAGE.profile, WRITE.sensorPosition, profile, encoded);
    const confirmed = wlmouseDecodeSensorPosition(await this.request(PROFILE_READ.sensorPosition(profile)));
    if (!confirmed || confirmed.x !== x || confirmed.y !== y) {
      throw new Error(`The mouse kept sensor position (${confirmed?.x ?? "?"}, ${confirmed?.y ?? "?"}) instead of (${x}, ${y}).`);
    }
    this.patchWLMouse({ sensorPosition: confirmed });
    return confirmed;
  }

  /** Configures the BHop scroll-wheel filter (direction + window in ms, Beast X V2). */
  async setBhopWheel(settings: WLMouseBhopSettings): Promise<WLMouseBhopSettings> {
    const encoded = wlmouseEncodeBhop(settings);
    const profile = await this.currentProfile();
    await this.write(PAGE.device, WRITE.bhopWheel, profile, encoded);
    const confirmed = wlmouseDecodeBhop(await this.request(PROFILE_READ.bhopWheel(profile)));
    if (!confirmed || confirmed.enabled !== settings.enabled || confirmed.windowMs !== settings.windowMs
      || (settings.enabled && confirmed.direction !== settings.direction)) {
      throw new Error("The mouse did not accept the BHop wheel settings.");
    }
    this.patchWLMouse({ bhopWheel: confirmed });
    return confirmed;
  }

  /** Configures the Dynamic DPI / adaptive speed curve (Beast X V2). */
  async setDynamicDpi(settings: WLMouseDynamicDpi): Promise<WLMouseDynamicDpi> {
    const encoded = wlmouseEncodeDynamicDpi(settings);
    const profile = await this.currentProfile();
    await this.write(PAGE.profile, WRITE.dynamicDpi, profile, encoded);
    const confirmed = wlmouseDecodeDynamicDpi(await this.request(PROFILE_READ.dynamicDpi(profile)));
    if (!confirmed || confirmed.enabled !== settings.enabled || confirmed.points.length !== settings.points.length) {
      throw new Error("The mouse did not accept the Dynamic DPI curve.");
    }
    this.patchWLMouse({ dynamicDpi: confirmed });
    return confirmed;
  }

  /** Toggles live speed-curve preview telemetry for Dynamic DPI (Beast X V2). */
  async setDynamicDpiPreview(enabled: boolean): Promise<boolean> {
    await this.request({
      target: TARGET.mouse,
      page: PAGE.profile,
      command: WRITE.dynamicDpi,
      length: 9,
      args: [0, enabled ? 1 : 0, 100],
    });
    return enabled;
  }

  /** Switches active onboard profile (1-based). */
  async setProfile(profile: number): Promise<number> {
    if (!Number.isInteger(profile) || profile < 1 || profile > 8) {
      throw new Error("Profile index must be an integer between 1 and 8.");
    }
    await this.request({
      target: TARGET.mouse,
      page: PAGE.device,
      command: WRITE.activeProfile,
      length: 1,
      args: [profile],
    });
    const confirmed = Math.max(1, (await this.request(READ.activeProfile))[0]);
    if (confirmed !== profile) {
      throw new Error(`The mouse stayed on profile ${confirmed} instead of ${profile}.`);
    }
    this.activeProfile = confirmed;
    this.lastStatus = null;
    return confirmed;
  }

  async setProfileName(profile: number, name: string): Promise<string> {
    if (!Number.isInteger(profile) || profile < 1 || profile > 8) {
      throw new Error("Profile index must be an integer between 1 and 8.");
    }
    const trimmed = name.trim() || `Profile${profile}`;
    const bytes = new TextEncoder().encode(trimmed);
    if (bytes.length > 56) {
      throw new Error("Profile name must be at most 56 UTF-8 bytes.");
    }
    await this.request({
      target: TARGET.mouse,
      page: PAGE.device,
      command: WRITE.profileName,
      length: bytes.length + 2,
      args: [profile, bytes.length, ...bytes],
    });
    if (this.lastStatus?.profileNames && profile <= this.lastStatus.profileNames.length) {
      const next = [...this.lastStatus.profileNames];
      next[profile - 1] = trimmed;
      this.patch({ profileNames: next });
    }
    return trimmed;
  }

  /** Resets the active (or specified) onboard profile to factory defaults. */
  async resetProfile(profile?: number): Promise<void> {
    const slot = profile ?? await this.currentProfile();
    await this.request({
      target: TARGET.mouse,
      page: PAGE.device,
      command: WRITE.resetProfile,
      length: 1,
      args: [slot],
    });
    this.lastStatus = null;
  }

  /**
   * Restores the mouse (and wireless receiver when connected wirelessly) to
   * factory defaults. The firmware reboots immediately without answering, so
   * packets are sent write-only (matching WLMouse Hub's `defaultDevice`).
   */
  async factoryReset(): Promise<void> {
    await this.open();
    await this.sendResetPacket(TARGET.mouse, [0xc0, 0x01]);
    if (this.isWireless()) {
      await this.sendResetPacket(TARGET.pairing, [0xc0, 0x02]);
      await this.sendResetPacket(TARGET.pairing, [0xc0], 0);
    }
    this.lastStatus = null;
  }

  private async sendResetPacket(target: number, args: readonly number[], length = args.length): Promise<void> {
    const packet = compaxEncodeRequest({
      target,
      page: PAGE.device,
      command: WRITE.factoryReset,
      length,
      args,
    });
    await this.device.sendFeatureReport(REPORT_ID, packet);
  }

  /** Sets the RGB color (#rrggbb) for one DPI stage (0-based). */
  async setDpiStageColor(stage: number, hexColor: string): Promise<string> {
    if (!Number.isInteger(stage) || stage < 0 || stage >= DPI_STAGE_MAX) {
      throw new Error(`DPI stage must be between 1 and ${DPI_STAGE_MAX}.`);
    }
    const profile = await this.currentProfile();
    const existing = wlmouseDecodeDpiColors(
      await this.request(PROFILE_READ.dpiStageColors(profile)).catch(() => null),
      DPI_STAGE_MAX,
    ) ?? [...WLMOUSE_DEFAULT_DPI_COLORS];
    existing[stage] = hexColor.toLowerCase();
    const confirmed = await this.setDpiStageColors(existing);
    return confirmed[stage]!;
  }

  /** Writes all 6 DPI stage colors (#rrggbb) and verifies readback. */
  async setDpiStageColors(hexColors: readonly string[]): Promise<string[]> {
    const padded = Array.from({ length: DPI_STAGE_MAX }, (_, index) =>
      hexColors[index] ?? WLMOUSE_DEFAULT_DPI_COLORS[index]!);
    const bytes = wlmouseEncodeDpiColors(padded, DPI_STAGE_MAX);
    const profile = await this.currentProfile();
    await this.write(PAGE.lighting, WRITE.dpiStageColors, profile, bytes);
    const confirmed = wlmouseDecodeDpiColors(
      await this.request(PROFILE_READ.dpiStageColors(profile)),
      DPI_STAGE_MAX,
    );
    if (!confirmed) throw new Error("The mouse did not confirm DPI stage colors.");
    const stageCount = this.lastStatus?.dpiStages?.length ?? DPI_STAGE_MAX;
    this.patch({ dpiStageColors: confirmed.slice(0, stageCount) });
    return confirmed;
  }

  /** Reads all 5 mouse button mappings for the active (or specified) profile. */
  async readButtonMappings(profile?: number): Promise<Record<string, string>> {
    const slot = profile ?? await this.currentProfile();
    const mappings: Record<string, string> = {};
    for (const name of WLMOUSE_BUTTON_NAMES) {
      const reply = await this.request(PROFILE_READ.buttonBinding(slot, WLMOUSE_BUTTON_ID[name]));
      const label = wlmouseBindingToLabel(wlmouseDecodeButtonBinding(reply));
      if (label) mappings[name] = label;
    }
    return mappings;
  }

  /** Assigns a standard action label to a physical mouse button. */
  async setButtonMapping(button: string, action: string): Promise<string> {
    if (!(button in WLMOUSE_BUTTON_ID) || !WLMOUSE_BUTTON_NAMES.includes(button as WLMouseButtonName)) {
      throw new Error(`Unknown WLMouse button "${button}".`);
    }
    const binding = wlmouseLabelToBinding(action);
    if (!binding) throw new Error(`Unsupported WLMouse button action "${action}".`);
    await this.setButtonBinding(button as WLMouseButtonName, binding);
    return action;
  }

  /** Assigns any low-level button binding (mouse, keyboard shortcut, DPI lock, macro, etc.). */
  async setButtonBinding(button: WLMouseButtonName, binding: WLMouseButtonBinding): Promise<WLMouseButtonBinding> {
    const profile = await this.currentProfile();
    const buttonId = WLMOUSE_BUTTON_ID[button];
    const encoded = wlmouseEncodeButtonBinding(binding);
    await this.write(PAGE.buttons, WRITE.buttonBinding, profile, [
      buttonId,
      0x00,
      encoded.actionType,
      encoded.data.length,
      ...encoded.data,
    ]);
    const confirmed = wlmouseDecodeButtonBinding(
      await this.request(PROFILE_READ.buttonBinding(profile, buttonId)),
    );
    if (!confirmed || confirmed.type !== binding.type) {
      throw new Error(`The mouse did not accept the binding for ${button}.`);
    }
    const label = wlmouseBindingToLabel(confirmed);
    if (this.lastStatus?.buttonMappings && label) {
      this.patch({ buttonMappings: { ...this.lastStatus.buttonMappings, [button]: label } });
    }
    return confirmed;
  }

  async resetButtonMappings(): Promise<Record<string, string>> {
    for (const name of WLMOUSE_BUTTON_NAMES) {
      await this.setButtonMapping(name, WLMOUSE_DEFAULT_BUTTON_MAPPINGS[name]);
    }
    return { ...WLMOUSE_DEFAULT_BUTTON_MAPPINGS };
  }

  // -------------------------------------------------------------------------
  // Onboard Macros (4 slots)
  // -------------------------------------------------------------------------

  async readMacros(): Promise<Array<WLMouseMacro | null>> {
    const slots: Array<WLMouseMacro | null> = Array.from({ length: WLMOUSE_BEAST_X_V2_MACRO_SLOTS }, () => null);
    const idReply = await this.request(READ.macroIds).catch(() => null);
    const activeIds = new Set<number>();
    if (idReply && idReply.length >= 4) {
      for (let index = 0; index < WLMOUSE_BEAST_X_V2_MACRO_SLOTS; index += 1) {
        const offset = 4 + index * 2;
        if (offset + 1 >= idReply.length) break;
        const id = (idReply[offset]! << 8) | idReply[offset + 1]!;
        if (id >= 1 && id <= WLMOUSE_BEAST_X_V2_MACRO_SLOTS) activeIds.add(id);
      }
    }
    for (let slot = 1; slot <= WLMOUSE_BEAST_X_V2_MACRO_SLOTS; slot += 1) {
      const sizeReply = await this.request(READ.macroDataSize(slot)).catch(() => null);
      if (!sizeReply || sizeReply.length < 6) continue;
      const byteLength = ((sizeReply[2]! << 24) >>> 0) + (sizeReply[3]! << 16) + (sizeReply[4]! << 8) + sizeReply[5]!;
      if (byteLength === 0) continue;
      const raw = new Uint8Array(byteLength);
      const chunkSize = 50;
      for (let offset = 0; offset < byteLength; offset += chunkSize) {
        const count = Math.min(chunkSize, byteLength - offset);
        const chunkReply = await this.request({
          target: TARGET.mouse,
          page: PAGE.macros,
          command: 0x83,
          length: 7 + count,
          args: [
            (slot >> 8) & 0xff,
            slot & 0xff,
            (offset >>> 24) & 0xff,
            (offset >> 16) & 0xff,
            (offset >> 8) & 0xff,
            offset & 0xff,
            count,
          ],
        });
        raw.set(chunkReply.subarray(7, 7 + count), offset);
      }
      let name = `Macro${slot}`;
      if (activeIds.has(slot)) {
        const nameReply = await this.request(READ.macroName(slot)).catch(() => null);
        const decoded = this.decodeLengthPrefixedName(nameReply);
        if (decoded) name = decoded;
      }
      slots[slot - 1] = { slot, name, events: wlmouseDecodeMacroEvents(raw) };
    }
    return slots;
  }

  async saveMacro(slot: number, name: string, events: readonly WLMouseMacroEvent[]): Promise<WLMouseMacro> {
    if (!Number.isInteger(slot) || slot < 1 || slot > WLMOUSE_BEAST_X_V2_MACRO_SLOTS) {
      throw new Error(`Macro slot must be between 1 and ${WLMOUSE_BEAST_X_V2_MACRO_SLOTS}.`);
    }
    if (events.length === 0) throw new Error("A macro must contain at least one event.");
    const trimmedName = name.trim() || `Macro${slot}`;
    if (new TextEncoder().encode(trimmedName).length > 56) {
      throw new Error("Macro name must be at most 56 UTF-8 bytes.");
    }
    const encoded = wlmouseEncodeMacroEvents(events);
    await this.request({
      target: TARGET.mouse,
      page: PAGE.macros,
      command: WRITE.macroAllocate,
      length: 6,
      args: [
        (slot >> 8) & 0xff,
        slot & 0xff,
        (encoded.length >>> 24) & 0xff,
        (encoded.length >> 16) & 0xff,
        (encoded.length >> 8) & 0xff,
        encoded.length & 0xff,
      ],
    });
    const chunkSize = 51;
    for (let offset = 0; offset < encoded.length; offset += chunkSize) {
      const chunk = encoded.subarray(offset, Math.min(offset + chunkSize, encoded.length));
      await this.request({
        target: TARGET.mouse,
        page: PAGE.macros,
        command: WRITE.macroData,
        length: 7 + chunk.length,
        args: [
          (slot >> 8) & 0xff,
          slot & 0xff,
          (offset >>> 24) & 0xff,
          (offset >> 16) & 0xff,
          (offset >> 8) & 0xff,
          offset & 0xff,
          chunk.length,
          ...chunk,
        ],
      });
    }
    const finalName = await this.setMacroName(slot, name);
    return { slot, name: finalName, events: [...events] };
  }

  async setMacroName(slot: number, name: string): Promise<string> {
    if (!Number.isInteger(slot) || slot < 1 || slot > WLMOUSE_BEAST_X_V2_MACRO_SLOTS) {
      throw new Error(`Macro slot must be between 1 and ${WLMOUSE_BEAST_X_V2_MACRO_SLOTS}.`);
    }
    const trimmed = name.trim() || `Macro${slot}`;
    const bytes = new TextEncoder().encode(trimmed);
    if (bytes.length > 56) {
      throw new Error("Macro name must be at most 56 UTF-8 bytes.");
    }
    await this.request({
      target: TARGET.mouse,
      page: PAGE.macros,
      command: WRITE.macroName,
      length: bytes.length + 2,
      args: [slot, bytes.length, ...bytes],
    });
    return trimmed;
  }

  async deleteMacro(slot: number): Promise<void> {
    if (!Number.isInteger(slot) || slot < 1 || slot > WLMOUSE_BEAST_X_V2_MACRO_SLOTS) {
      throw new Error(`Macro slot must be between 1 and ${WLMOUSE_BEAST_X_V2_MACRO_SLOTS}.`);
    }
    await this.request({
      target: TARGET.mouse,
      page: PAGE.macros,
      command: WRITE.macroDelete,
      length: 2,
      args: [(slot >> 8) & 0xff, slot & 0xff],
    });
  }

  // -------------------------------------------------------------------------
  // Beast X V2 Dongle Screen (LCD) — target 0, page 5 (512B HID preferred)
  // -------------------------------------------------------------------------

  async readDongleScreen(): Promise<WLMouseDongleScreenStatus> {
    const has512 = await this.ensureLcd512Device();
    const stateReply = await this.lcdRequest(LCD_CMD.getLcdState, 1, []).catch(() => null);
    const screenReply = await this.lcdRequest(LCD_CMD.getDefaultScreen, 1, []).catch(() => null);
    const doubleTapReply = await this.lcdRequest(LCD_CMD.getDoubleTap, 3, [0x00, 0x01]).catch(() => null);
    if (!stateReply && !screenReply && !doubleTapReply) {
      throw new Error("The dongle did not answer any LCD screen status commands.");
    }
    const status: WLMouseDongleScreenStatus = {
      enabled: stateReply ? (stateReply[0] ?? 0) !== 0 : true,
      defaultScreen: wlmouseDecodeDongleDefaultScreen(screenReply?.[0] ?? 1),
      doubleTapEnabled: doubleTapReply ? (doubleTapReply[0] ?? 0) === 1 : false,
      width: WLMOUSE_BEAST_X_V2_SCREEN.width,
      height: WLMOUSE_BEAST_X_V2_SCREEN.height,
      hasHighSpeedChannel: has512,
    };
    this.patchWLMouse({ dongleScreen: status });
    return status;
  }

  async setDongleScreenEnabled(enabled: boolean): Promise<boolean> {
    await this.lcdRequest(LCD_CMD.setLcdState, 1, [enabled ? 1 : 0]);
    const confirmed = ((await this.lcdRequest(LCD_CMD.getLcdState, 1, []))[0] ?? 0) !== 0;
    if (confirmed !== enabled) {
      throw new Error(`The dongle left its screen ${confirmed ? "on" : "off"}.`);
    }
    if (this.lastStatus?.wlmouse?.dongleScreen) {
      this.patchWLMouse({ dongleScreen: { ...this.lastStatus.wlmouse.dongleScreen, enabled: confirmed } });
    }
    return confirmed;
  }

  async setDongleDefaultScreen(screen: WLMouseDongleDefaultScreen): Promise<WLMouseDongleDefaultScreen> {
    const code = WLMOUSE_DONGLE_DEFAULT_SCREEN[screen];
    await this.lcdRequest(LCD_CMD.setDefaultScreen, 1, [code]);
    const confirmed = wlmouseDecodeDongleDefaultScreen((await this.lcdRequest(LCD_CMD.getDefaultScreen, 1, []))[0] ?? 1);
    if (confirmed !== screen) {
      throw new Error(`The dongle kept its default screen on "${confirmed}" instead of "${screen}".`);
    }
    if (this.lastStatus?.wlmouse?.dongleScreen) {
      this.patchWLMouse({ dongleScreen: { ...this.lastStatus.wlmouse.dongleScreen, defaultScreen: confirmed } });
    }
    return confirmed;
  }

  async setDongleDoubleTap(enabled: boolean): Promise<boolean> {
    await this.lcdRequest(LCD_CMD.setDoubleTap, 3, [enabled ? 1 : 0, 0x01, 0x02]);
    const confirmed = ((await this.lcdRequest(LCD_CMD.getDoubleTap, 3, [0x00, 0x01]))[0] ?? 0) === 1;
    if (confirmed !== enabled) {
      throw new Error(`The dongle left touchscreen double-tap ${confirmed ? "on" : "off"}.`);
    }
    if (this.lastStatus?.wlmouse?.dongleScreen) {
      this.patchWLMouse({ dongleScreen: { ...this.lastStatus.wlmouse.dongleScreen, doubleTapEnabled: confirmed } });
    }
    return confirmed;
  }

  /**
   * Uploads one Main image/GIF plus up to 5 Random images/GIFs to the Beast X V2
   * dongle screen (max 13 MiB total). Uses the 512-byte HID interface when available.
   */
  async uploadDongleImages(
    images: readonly WLMouseDongleImage[],
    onProgress?: (progress: number) => void,
  ): Promise<void> {
    if (images.length === 0 || images.length > WLMOUSE_BEAST_X_V2_SCREEN.maxSlots) {
      throw new Error(`Dongle screen accepts between 1 and ${WLMOUSE_BEAST_X_V2_SCREEN.maxSlots} images.`);
    }
    const totalBytes = images.reduce((sum, image) => sum + image.data.length, 0);
    if (totalBytes > WLMOUSE_BEAST_X_V2_SCREEN.maxBytes) {
      throw new Error(`Total image size (${totalBytes} bytes) exceeds the dongle's ${WLMOUSE_BEAST_X_V2_SCREEN.maxBytes} byte limit.`);
    }
    const use512 = await this.ensureLcd512Device();
    await this.lcdRequest(LCD_CMD.locateImage, 1, [0x02]);

    const allPackets = images.map((image) => wlmouseEncodeDongleImagePackets(image, use512));
    const totalPackets = allPackets.reduce((sum, list) => sum + list.length, 0);
    let sentPackets = 0;

    for (const packets of allPackets) {
      for (const packet of packets) {
        await this.lcdRawExchange(packet, use512);
        sentPackets += 1;
        onProgress?.(sentPackets / totalPackets);
      }
      await this.lcdRequest(LCD_CMD.readImageVerify, 5, [0x00, 0x00, 0x00, 0x00, 0x09]);
    }
    await this.lcdRequest(LCD_CMD.finishUpdate, 1, []);
  }

  /** Reads all user-uploaded images/GIFs stored in the Beast X V2 dongle flash. */
  async readDongleImages(onProgress?: (progress: number) => void): Promise<WLMouseDongleImage[]> {
    const use512 = await this.ensureLcd512Device();
    const countReply = await this.lcdRequest(LCD_CMD.getImageCount, 1, [0x02]);
    const rawCount = countReply[1] ?? 0;
    if (rawCount === 0 || rawCount === 0xff) return [];
    const count = Math.min(rawCount, 8);
    const chunkSize = use512 ? WLMOUSE_BEAST_X_V2_SCREEN.readChunk512 : WLMOUSE_BEAST_X_V2_SCREEN.readChunk64;
    const images: WLMouseDongleImage[] = [];

    for (let slot = 1; slot <= count; slot += 1) {
      const headerReply = await this.lcdRequest(LCD_CMD.readImageChunk, use512 ? 0xff : 11, [0x00, slot]);
      const size = ((headerReply[2]! << 24) >>> 0)
        + (headerReply[3]! << 16)
        + (headerReply[4]! << 8)
        + headerReply[5]!;
      const width = (headerReply[6]! << 8) | headerReply[7]!;
      const height = (headerReply[8]! << 8) | headerReply[9]!;
      const format = wlmouseDecodeImageFormat(headerReply[10]!);
      const data = new Uint8Array(size);
      const chunks = Math.ceil(size / chunkSize);

      for (let chunkIndex = 0; chunkIndex < chunks; chunkIndex += 1) {
        const offset = chunkIndex * chunkSize;
        const length = Math.min(chunkSize, size - offset);
        const reply = await this.lcdRequest(LCD_CMD.readImageChunk, use512 ? 0xff : length + 6, [
          0x01,
          slot,
          (offset >>> 24) & 0xff,
          (offset >> 16) & 0xff,
          (offset >> 8) & 0xff,
          offset & 0xff,
        ]);
        data.set(reply.subarray(6, 6 + length), offset);
        onProgress?.(((slot - 1) + (chunkIndex + 1) / Math.max(chunks, 1)) / count);
      }
      images.push({ width, height, format, data });
    }
    return images;
  }

  /** Deletes all user-uploaded images from the dongle screen and restores default visuals. */
  async deleteDongleImages(): Promise<void> {
    await this.lcdRequest(LCD_CMD.deleteImages, 1, [0x02]);
  }

  private async setFlag(
    command: number,
    read: (profile: number) => WLMouseRequest,
    enabled: boolean,
    field: "angleSnapping" | "motionSync" | "rippleControl" | "hyperMode" | "turboMode" | "buttonCombination",
    label: string,
    page: number = PAGE.profile,
  ): Promise<boolean> {
    const profile = await this.currentProfile();
    await this.write(page, command, profile, [enabled ? 1 : 0]);
    const confirmed = (await this.request(read(profile)))[1] === 1;
    if (confirmed !== enabled) {
      throw new Error(`The mouse left ${label} ${confirmed ? "on" : "off"}.`);
    }
    this.patch({ [field]: confirmed });
    return confirmed;
  }

  async setDebounceTime(milliseconds: number): Promise<number> {
    if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > DEBOUNCE_MAX_MS) {
      throw new Error(`Debounce must be a whole number of milliseconds between 0 and ${DEBOUNCE_MAX_MS}.`);
    }
    const profile = await this.currentProfile();
    await this.write(PAGE.device, WRITE.debounce, profile, [milliseconds]);
    const confirmed = (await this.request(PROFILE_READ.debounce(profile)))[1];
    if (confirmed !== milliseconds) {
      throw new Error(`The mouse kept ${confirmed} ms of debounce instead of ${milliseconds} ms.`);
    }
    this.patch({ debounceMs: confirmed });
    return confirmed;
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > SLEEP_DISABLED) {
      throw new Error(`The sleep timeout must be a whole number of seconds between 0 and ${SLEEP_DISABLED}.`);
    }
    const profile = await this.currentProfile();
    await this.write(PAGE.device, WRITE.sleepTimeout, profile, [seconds >> 8 & 0xff, seconds & 0xff]);
    const reply = await this.request(PROFILE_READ.sleepTimeout(profile));
    const confirmed = (reply[1] << 8) | reply[2];
    if (confirmed !== seconds) {
      throw new Error(`The mouse kept a ${confirmed} second sleep timeout instead of ${seconds} seconds.`);
    }
    this.patch({ sleepTimeout: this.decodeSleepTimeout(reply) });
    return confirmed;
  }

  async setDpi(dpi: number, dpiY: number = dpi): Promise<number> {
    this.assertDpi(dpi);
    this.assertDpi(dpiY);
    const profile = await this.currentProfile();
    const stages = await this.readStages(profile);
    const active = this.stageIndex((await this.request(PROFILE_READ.activeStage(profile)))[1], stages.length);
    if (!stages[active]) throw new Error("The mouse did not report any DPI stages.");
    stages[active] = { x: dpi, y: dpiY };
    const confirmed = (await this.writeStages(profile, stages))[active];
    if (!confirmed || confirmed.x !== dpi || confirmed.y !== dpiY) {
      throw new Error(`The mouse kept ${confirmed ? confirmed.x.toLocaleString("en-US") : "an unknown"} DPI instead of ${dpi.toLocaleString("en-US")}.`);
    }
    return confirmed.x;
  }

  async setDpiStageValue(stage: number, dpi: number, dpiY?: number): Promise<number> {
    this.assertDpi(dpi);
    if (dpiY !== undefined) this.assertDpi(dpiY);
    const profile = await this.currentProfile();
    const stages = await this.readStages(profile);
    const entry = stages[stage];
    if (!entry) throw new Error(`This mouse does not have a DPI stage ${stage + 1}.`);
    // A Y that already differs is the mouse's separate-axis setting, and the
    // shared stage editor only shows one value per stage: changing X must not
    // silently flatten it unless the caller explicitly passes dpiY.
    stages[stage] = { x: dpi, y: dpiY ?? (entry.y === entry.x ? dpi : entry.y) };
    const confirmed = (await this.writeStages(profile, stages))[stage];
    if (!confirmed || confirmed.x !== dpi || (dpiY !== undefined && confirmed.y !== dpiY)) {
      throw new Error(`The mouse kept ${confirmed ? confirmed.x.toLocaleString("en-US") : "an unknown"} DPI on stage ${stage + 1} instead of ${dpi.toLocaleString("en-US")}.`);
    }
    return confirmed.x;
  }

  async setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > DPI_STAGE_MAX) {
      throw new Error(`This mouse holds between 1 and ${DPI_STAGE_MAX} DPI stages.`);
    }
    const profile = await this.currentProfile();
    const stages = await this.readStages(profile);
    const last = stages[stages.length - 1];
    if (!last) throw new Error("The mouse did not report any DPI stages.");
    const next = stages.slice(0, count);
    while (next.length < count) next.push({ ...last });
    const confirmed = await this.writeStages(profile, next);
    if (confirmed.length !== count) {
      throw new Error(`The mouse kept ${confirmed.length} DPI stages instead of ${count}.`);
    }
    return count;
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    const profile = await this.currentProfile();
    const stages = await this.readStages(profile);
    if (!stages[stage]) throw new Error(`This mouse does not have a DPI stage ${stage + 1}.`);
    await this.write(PAGE.profile, WRITE.activeStage, profile, [stage + 1]);
    const reply = await this.request(PROFILE_READ.activeStage(profile));
    const confirmed = this.stageIndex(reply[1], stages.length);
    if (confirmed !== stage) {
      throw new Error(`The mouse stayed on DPI stage ${confirmed + 1} instead of ${stage + 1}.`);
    }
    this.patchStages(stages, confirmed);
    return confirmed;
  }

  private assertDpi(value: number): void {
    const { min, max, step } = this.dpiLimits();
    if (!Number.isInteger(value) || value < min || value > max || value % step !== 0) {
      throw new Error(`${value.toLocaleString("en-US")} is not a supported DPI value.`);
    }
  }

  private async readProfileNames(count: number): Promise<string[]> {
    const names: string[] = [];
    for (let slot = 1; slot <= count; slot += 1) {
      const reply = await this.request(READ.profileName(slot)).catch(() => null);
      names.push(this.decodeLengthPrefixedName(reply) || `Profile${slot}`);
    }
    return names;
  }

  private decodeLengthPrefixedName(payload: Uint8Array | null): string | null {
    if (!payload || payload.length < 2) return null;
    const length = Math.min(payload[1]!, payload.length - 2);
    if (length === 0) return null;
    const raw = payload.subarray(2, 2 + length);
    let end = raw.length;
    while (end > 0 && raw[end - 1] === 0) end -= 1;
    if (end === 0) return null;
    const slice = raw.subarray(0, end);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(slice).trim();
      return text && !text.includes("\0") ? text : null;
    } catch {
      try {
        const text = new TextDecoder("gbk").decode(slice).trim();
        return text && !text.includes("\0") ? text : null;
      } catch {
        return null;
      }
    }
  }

  private async readStages(profile: number): Promise<WLMouseDpiStage[]> {
    return this.decodeDpiStages(await this.request(PROFILE_READ.dpiStages(profile)));
  }

  /** Writes the whole table back, since the mouse takes count and stages as one packet. */
  private async writeStages(profile: number, stages: readonly WLMouseDpiStage[]): Promise<WLMouseDpiStage[]> {
    await this.write(PAGE.profile, WRITE.dpiStages, profile, [
      stages.length,
      ...stages.flatMap((stage) => [stage.x >> 8 & 0xff, stage.x & 0xff, stage.y >> 8 & 0xff, stage.y & 0xff]),
    ]);
    const confirmed = await this.readStages(profile);
    this.patchStages(confirmed);
    return confirmed;
  }

  private patchStages(stages: readonly WLMouseDpiStage[], activeStage?: number): void {
    const active = Math.min(activeStage ?? this.lastStatus?.activeDpiStage ?? 0, stages.length - 1);
    const entry = stages[active];
    this.patch({
      dpiStages: stages.map((stage) => stage.x),
      ...(this.isBeastXV2() ? { dpiStagesY: stages.map((stage) => stage.y) } : {}),
      activeDpiStage: Math.max(active, 0),
      ...(entry ? { dpi: entry.x, dpiY: entry.y } : {}),
    });
  }

  private async currentProfile(): Promise<number> {
    const reply = await this.request(READ.activeProfile);
    this.activeProfile = Math.max(1, reply[0]);
    return this.activeProfile;
  }

  private async write(page: number, command: number, profile: number, values: readonly number[]): Promise<void> {
    const args = [profile, ...values];
    await this.request({ target: TARGET.mouse, page, command, length: args.length, args });
  }

  private patch(changes: Partial<MouseStatus>): void {
    if (this.lastStatus) this.lastStatus = { ...this.lastStatus, ...changes };
  }

  private patchWLMouse(changes: Partial<WLMouseStatusExtension>): void {
    if (this.lastStatus?.wlmouse) {
      this.lastStatus = { ...this.lastStatus, wlmouse: { ...this.lastStatus.wlmouse, ...changes } };
    }
  }

  private stageIndex(reported: number, count: number): number {
    return Math.min(Math.max(reported, 1), Math.max(count, 1)) - 1;
  }

  private async ensureLcd512Device(): Promise<boolean> {
    if (this.lcdDevice) {
      if (!this.lcdDevice.opened) await this.lcdDevice.open();
      return true;
    }
    if (this.lcd512Probed) return false;
    this.lcd512Probed = true;
    // Native HID hosts (e.g. OpenMouse Desktop) merge all interfaces of a
    // composite USB device into one HIDDevice whose collections declare both
    // the 64-byte config report and the 512-byte LCD report.
    if (WLMouseHidClient.hasFeatureReportSize(this.device, LCD_REPORT_LENGTH)) {
      this.lcdDevice = this.device;
      return true;
    }
    const devices = await navigator.hid?.getDevices() ?? [];
    const siblings = devices.filter((candidate) =>
      candidate !== this.device
      && candidate.vendorId === this.device.vendorId
      && candidate.productId === this.device.productId
      && WLMouseHidClient.hasFeatureReportSize(candidate, LCD_REPORT_LENGTH));
    // Require an unambiguous single 512-byte LCD sibling; if two matching
    // receivers are authorized, fall back to this client's 64-byte channel.
    if (siblings.length !== 1) return false;
    const sibling = siblings[0]!;
    if (!sibling.opened) await sibling.open();
    this.lcdDevice = sibling;
    return true;
  }

  private async lcdRequest(command: number, length: number, args: readonly number[]): Promise<Uint8Array> {
    const use512 = await this.ensureLcd512Device();
    const reportLength = use512 ? LCD_REPORT_LENGTH : PACKET_LENGTH;
    const packet = new Uint8Array(reportLength);
    packet[0] = STATUS.request;
    packet[2] = TARGET.dongle;
    packet[3] = length;
    packet[4] = PAGE.lcd;
    packet[5] = command;
    packet.set(args.slice(0, reportLength - HEADER_LENGTH), HEADER_LENGTH);
    return await this.lcdRawExchange(packet, use512);
  }

  private async lcdRawExchange(packet: Uint8Array<ArrayBuffer>, use512: boolean): Promise<Uint8Array> {
    const run = this.queue.then(
      () => this.exchangeOnDevice(use512 && this.lcdDevice ? this.lcdDevice : this.device, packet, PAGE.lcd, packet[5]!),
      () => this.exchangeOnDevice(use512 && this.lcdDevice ? this.lcdDevice : this.device, packet, PAGE.lcd, packet[5]!),
    );
    this.queue = run.catch(() => undefined);
    return await run;
  }

  private async request(spec: WLMouseRequest): Promise<Uint8Array> {
    const run = this.queue.then(() => this.exchange(spec), () => this.exchange(spec));
    this.queue = run.catch(() => undefined);
    return await run;
  }

  private async exchange(spec: WLMouseRequest): Promise<Uint8Array> {
    await this.open();
    const packet = compaxEncodeRequest(spec);
    return await this.exchangeOnDevice(this.device, packet, spec.page, spec.command, spec.attempts);
  }

  private async exchangeOnDevice(
    targetDevice: HIDDevice,
    packet: Uint8Array<ArrayBuffer>,
    page: number,
    command: number,
    attemptsOverride?: number,
  ): Promise<Uint8Array> {
    if (!targetDevice.opened) await targetDevice.open();
    const attempts = attemptsOverride ?? RESPONSE_ATTEMPTS;
    const reportLimit = packet.length;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      await targetDevice.sendFeatureReport(REPORT_ID, packet);
      await this.delay(RESPONSE_DELAY_MS);
      const reply = this.copyDataView(await targetDevice.receiveFeatureReport(REPORT_ID));
      for (const offset of FRAME_OFFSETS) {
        if (reply[4 + offset] !== page || reply[5 + offset] !== command) continue;
        if (reply[offset] === STATUS.unsupported) {
          throw new Error(this.describe(page, command, "is not supported by this mouse"));
        }
        // WLMouse firmware (including Beast X V2 dongle LCD replies) uses both
        // 0xa1 (STATUS.ok) and 0x02 as successful response status bytes.
        if (reply[offset] !== STATUS.ok && reply[offset] !== 0x02) continue;
        const start = HEADER_LENGTH + offset;
        const reportedLength = reply[3 + offset];
        const sliceLength = reportLimit > PACKET_LENGTH && reportedLength === 0xff
          ? Math.max(0, reply.length - start)
          : Math.min(reportedLength, reply.length - start);
        return reply.slice(start, start + sliceLength);
      }
      await this.delay(attempt < QUICK_ATTEMPTS ? RESPONSE_DELAY_MS : WAKE_DELAY_MS);
    }
    throw new Error(this.describe(page, command, "got no answer, the mouse may be asleep or out of range"));
  }

  private describe(page: number, command: number, problem: string): string {
    const hex = (value: number) => `0x${value.toString(16).padStart(2, "0")}`;
    return `Page ${hex(page)} command ${hex(command)} ${problem}.`;
  }

  private decodeDpiStages(payload: Uint8Array): WLMouseDpiStage[] {
    return compaxDecodeDpiStages(payload);
  }

  private decodePollingRate(value: number): number {
    return compaxDecodePollingRate(POLLING_RATES, value);
  }

  private decodeLiftOffDistance(value: number): LiftOffDistance | null {
    const millimetres = wlmouseDecodeLodMm(value);
    if (millimetres !== null) {
      return millimetres < 1 ? "Low" : millimetres < 2 ? "Medium" : "High";
    }
    return compaxDecodeLiftOff(value);
  }

  /** Sensor angle in degrees, sent as a signed byte. */
  private decodeAngleTuning(value: number): number {
    return value > 0x7f ? value - 0x100 : value;
  }

  /**
   * Names the mouse behind a receiver. The 1K dongle enumerates under a single
   * product id whichever model it is paired with, so without this every mouse
   * on it reports as "WLmouse 1K receiver".
   */
  private async readPairedProduct(): Promise<void> {
    const reply = await this.once("pairedProduct", () => this.request(READ.pairedProduct).catch(() => null));
    if (!reply || reply.length < 6) return;
    const productId = (reply[4]! << 8) | reply[5]!;
    if (WLMOUSE_PRODUCTS.has(productId)) this.pairedProductId = productId;
  }

  private decodeSleepTimeout(payload: Uint8Array | null): number | null {
    return compaxDecodeSleep(payload, SLEEP_DISABLED_MIN);
  }

  private decodeFirmware(label: string, payload: Uint8Array | null): string {
    return compaxDecodeFirmware(label, payload);
  }

  private decodeText(payload: Uint8Array | null): string | null {
    if (!payload) return null;
    const text = [...payload]
      .filter((byte) => byte >= 0x20 && byte <= 0x7e)
      .map((byte) => String.fromCharCode(byte))
      .join("")
      .trim();
    return text || null;
  }

  private copyDataView(view: DataView): Uint8Array {
    return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
  }
}
