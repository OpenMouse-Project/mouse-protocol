import type { MouseStatus } from "../mouse-types.ts";
import {
  buildX11PowerReport,
  decodeX11PowerReport,
  X11_BUTTON_REPORT_ID,
  X11_DEBOUNCE_OPTIONS,
  X11_POLLING_REPORT_ID,
  X11_POWER_REPORT_ID,
  X11_QUERY_REPORT_ID,
  X11_SLEEP_OPTIONS,
  X11_VERSION_REPORT_ID,
  type X11ButtonAction,
  type X11PowerSettings,
  x11QueryReady,
} from "../../compx/x11-config.ts";
import {
  buildPaw3395ButtonReport,
  buildPaw3395DpiReport,
  buildPaw3395PollingReport,
  buildPaw3395QueryRequest,
  decodePaw3395ButtonReport,
  decodePaw3395DpiReport,
  decodePaw3395PollingReport,
  decodePaw3395ProfileReport,
  decodePaw3395VersionReport,
  nearestPaw3395Dpi,
  paw3395ActionLabel,
  PAW3395_BUTTON_ACTIONS,
  PAW3395_BUTTON_SLOTS,
  PAW3395_DEFAULT_BUTTON_LABELS,
  PAW3395_DPI_DEFAULT_ACTIVE,
  PAW3395_DPI_DEFAULT_COLORS,
  PAW3395_DPI_DEFAULT_STAGES,
  PAW3395_DPI_MAX,
  PAW3395_DPI_MIN,
  PAW3395_DPI_REPORT_ID,
  PAW3395_DPI_STAGE_COUNT,
  PAW3395_DPI_STEP,
  PAW3395_DPI_VALUES,
  PAW3395_FACTORY_BUTTONS,
  PAW3395_LOD_LEVELS,
  PAW3395_POLLING_RATES_WIRED,
  PAW3395_PROFILE_REPORT_ID,
  type Paw3395Lod,
  VORTEXSERIES_IGNIX_F3_PRO_MODEL_ID,
  VORTEXSERIES_OEM_VENDOR_ID,
  VORTEXSERIES_PRODUCT_NAMES,
  VORTEXSERIES_UNBRANDED_PRODUCT_IDS,
} from "../../vortexseries/index.ts";

const CONFIG_USAGE_PAGE = 0x0b;
const BATTERY_REPORT_ID = 0x03;
const BATTERY_PACKET_BYTES = 5;

// Timings benchmarked on wired 1d57:211b hardware: 0xa0 readiness flips in
// ~28-30 ms, GET <cmd> succeeds immediately after readiness, and writes settle
// within 60 ms.
const DEFAULT_QUERY_WAIT_MS = 35;
const DEFAULT_POLL_WAIT_MS = 20;
const DEFAULT_FETCH_WAIT_MS = 0;
const DEFAULT_STALL_RETRY_DELAY_MS = 45;
const DEFAULT_WRITE_SETTLE_MS = 80;
const DEFAULT_EDIT_CACHE_TTL_MS = 2000;
const DEFAULT_MAX_STALL_RETRIES = 6;
const READY_POLL_ATTEMPTS = 12;
const QUERY_VALIDATE_ATTEMPTS = 2;

function declaresFeatureReport(collection: HIDCollectionInfo, reportId: number): boolean {
  if (collection.featureReports.some((report) => report.reportId === reportId)) return true;
  return collection.children.some((child) => declaresFeatureReport(child, reportId));
}

function exposesConfigChannel(device: HIDDevice): boolean {
  return device.collections.some((collection) =>
    declaresFeatureReport(collection, PAW3395_DPI_REPORT_ID)
    && declaresFeatureReport(collection, X11_POLLING_REPORT_ID));
}

function declaresAnyReport(collection: HIDCollectionInfo): boolean {
  return collection.inputReports.length > 0
    || collection.outputReports.length > 0
    || collection.featureReports.length > 0
    || collection.children.some(declaresAnyReport);
}

/**
 * True when the 0x0b config collection is listed with no declared reports:
 * descriptors rebuilt from Windows preparsed data (OpenMouse Bridge on
 * Windows), which omit Constant-only HID items.
 */
function rebuiltConfigChannel(device: HIDDevice): boolean {
  return device.collections.some(
    (collection) => collection.usagePage === CONFIG_USAGE_PAGE && !declaresAnyReport(collection),
  );
}

interface VortexDpiState {
  stages: number[];
  stageColors: string[];
  activeStage: number;
  lod: Paw3395Lod;
  rippleControl: boolean;
  angleSnap: boolean;
  motionSync: boolean;
  enabledMask: number;
  base?: Uint8Array;
}

interface VortexRuntimeState {
  pollingRateHz: number;
  pollingRawByte: number;
  pollingKnown: boolean;
  batteryPercent: number | null;
  batteryState: MouseStatus["batteryState"];
  firmwareVersion: string | null;
  power: ReturnType<typeof decodeX11PowerReport>;
  buttons: X11ButtonAction[] | null;
  dpiRefreshedAt: number;
  pollingRefreshedAt: number;
  powerRefreshedAt: number;
  buttonsRefreshedAt: number;
}

// Monotonic write counter shared across wired (VortexSeriesHidClient) and
// wireless (AttackSharkHidClient PAW3395) transports so an edit on one
// transport invalidates cached blocks held by an open client on the other.
let paw3395ConfigEpoch = 0;

/** Current cross-transport PAW3395 configuration write generation. */
export function getPaw3395ConfigEpoch(): number {
  return paw3395ConfigEpoch;
}

/** Record a PAW3395 configuration write attempt and return the new generation. */
export function bumpPaw3395ConfigEpoch(): number {
  paw3395ConfigEpoch += 1;
  return paw3395ConfigEpoch;
}

function createDpiState(): VortexDpiState {
  return {
    stages: [...PAW3395_DPI_DEFAULT_STAGES],
    stageColors: [...PAW3395_DPI_DEFAULT_COLORS],
    activeStage: PAW3395_DPI_DEFAULT_ACTIVE,
    lod: "Low",
    rippleControl: false,
    angleSnap: false,
    motionSync: false,
    enabledMask: 0x3f,
  };
}

function createRuntimeState(): VortexRuntimeState {
  return {
    pollingRateHz: 1000,
    pollingRawByte: 0x44,
    pollingKnown: false,
    batteryPercent: null,
    batteryState: "Unknown",
    firmwareVersion: null,
    power: null,
    buttons: null,
    dpiRefreshedAt: 0,
    pollingRefreshedAt: 0,
    powerRefreshedAt: 0,
    buttonsRefreshedAt: 0,
  };
}

function enabledStageIndices(state: VortexDpiState): number[] {
  const enabled: number[] = [];
  for (let i = 0; i < PAW3395_DPI_STAGE_COUNT; i++) {
    if ((state.enabledMask >> i) & 0x01) enabled.push(i);
  }
  return enabled.length > 0 ? enabled : Array.from({ length: PAW3395_DPI_STAGE_COUNT }, (_, i) => i);
}

export interface VortexSeriesHidOptions {
  queryWaitMs?: number;
  pollWaitMs?: number;
  fetchWaitMs?: number;
  stallRetryDelayMs?: number;
  writeSettleMs?: number;
  editCacheTtlMs?: number;
  maxStallRetries?: number;
}

export class VortexSeriesHidClient {
  readonly device: HIDDevice;
  private readonly queryWaitMs: number;
  private readonly pollWaitMs: number;
  private readonly fetchWaitMs: number;
  private readonly stallRetryDelayMs: number;
  private readonly writeSettleMs: number;
  private readonly editCacheTtlMs: number;
  private readonly maxStallRetries: number;
  private queue: Promise<unknown> = Promise.resolve();
  private exclusiveQueue: Promise<unknown> = Promise.resolve();
  private dpiState: VortexDpiState = createDpiState();
  private runtime: VortexRuntimeState = createRuntimeState();
  private configEpoch: number = getPaw3395ConfigEpoch();
  private sessionId = 0;
  private lastStatus: MouseStatus | null = null;
  private listening = false;
  private onChangeCallback: (() => void) | null = null;

  constructor(device: HIDDevice, options: VortexSeriesHidOptions = {}) {
    this.device = device;
    this.queryWaitMs = options.queryWaitMs ?? DEFAULT_QUERY_WAIT_MS;
    this.pollWaitMs = options.pollWaitMs ?? DEFAULT_POLL_WAIT_MS;
    this.fetchWaitMs = options.fetchWaitMs ?? DEFAULT_FETCH_WAIT_MS;
    this.stallRetryDelayMs = options.stallRetryDelayMs ?? DEFAULT_STALL_RETRY_DELAY_MS;
    this.writeSettleMs = options.writeSettleMs ?? DEFAULT_WRITE_SETTLE_MS;
    this.editCacheTtlMs = options.editCacheTtlMs ?? DEFAULT_EDIT_CACHE_TTL_MS;
    this.maxStallRetries = options.maxStallRetries ?? DEFAULT_MAX_STALL_RETRIES;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== VORTEXSERIES_OEM_VENDOR_ID) return false;
    if (!VORTEXSERIES_UNBRANDED_PRODUCT_IDS.has(device.productId)) return false;
    return device.collections.length === 0
      || exposesConfigChannel(device)
      || rebuiltConfigChannel(device);
  }

  displayName(): string {
    return VORTEXSERIES_PRODUCT_NAMES.get(this.device.productId) ?? "VortexSeries Mouse";
  }

  deviceBrand(): "VortexSeries" {
    return "VortexSeries";
  }

  isWireless(): boolean {
    return false;
  }

  getSupportedPollingRates(): number[] {
    return [...PAW3395_POLLING_RATES_WIRED];
  }

  getDpiOptions(): number[] {
    return [...PAW3395_DPI_VALUES];
  }

  getSleepOptions(): number[] {
    return [...X11_SLEEP_OPTIONS];
  }

  getDebounceOptions(): number[] {
    return [...X11_DEBOUNCE_OPTIONS];
  }

  getDebounceMaxMs(): number {
    return 50;
  }

  getDeepSleepTimeout(): number {
    return this.runtime.power?.deepSleepMinutes ?? 10;
  }

  getButtonOptions(): string[] {
    return Object.keys(PAW3395_BUTTON_ACTIONS);
  }

  async open(): Promise<void> {
    if (!this.device.opened) {
      await this.device.open();
    }
    this.startListening();
  }

  async close(): Promise<void> {
    this.stopListening();
    this.sessionId += 1;
    this.lastStatus = null;
    this.dpiState = createDpiState();
    this.runtime = createRuntimeState();
    this.configEpoch = getPaw3395ConfigEpoch();
    if (this.device.opened) {
      await this.device.close();
    }
  }

  async startNotifications(onChange?: () => void): Promise<boolean> {
    this.onChangeCallback = onChange ?? null;
    this.startListening();
    return true;
  }

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    const raw = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    // Bridge on Windows emits the Constant-only 0x0a collection as report 0
    // with the leading 0x03 report id still inside `raw`.
    let packet: Uint8Array;
    if (event.reportId === 0 && raw.length === BATTERY_PACKET_BYTES && raw[0] === BATTERY_REPORT_ID) {
      packet = raw;
    } else if (event.reportId === BATTERY_REPORT_ID && raw.length >= 4) {
      packet = new Uint8Array(raw.length + 1);
      packet[0] = BATTERY_REPORT_ID;
      packet.set(raw, 1);
    } else {
      return;
    }
    if (packet[1] !== VORTEXSERIES_IGNIX_F3_PRO_MODEL_ID) return;
    // Physical DPI-stage cycle notification (event 0x10).
    if (packet[2] === 0x10) {
      const stage = packet[3];
      if (stage >= 1 && stage <= PAW3395_DPI_STAGE_COUNT && ((this.dpiState.enabledMask >> (stage - 1)) & 0x01)) {
        this.dpiState.activeStage = stage;
        this.runtime.dpiRefreshedAt = 0;
        if (this.lastStatus) this.buildStatus();
        this.onChangeCallback?.();
      }
      return;
    }
    if (packet[2] !== 0x40) return;
    if (packet[3] !== 0x01 && packet[3] !== 0x03) return;
    const pct = packet[4];
    if (pct > 100) return;
    const batteryState: MouseStatus["batteryState"] = packet[3] === 0x03 ? "Charging" : "Discharging";
    const changed = this.runtime.batteryPercent !== pct || this.runtime.batteryState !== batteryState;
    this.runtime.batteryPercent = pct;
    this.runtime.batteryState = batteryState;
    if (this.lastStatus) {
      this.lastStatus = {
        ...this.lastStatus,
        batteryPercent: pct,
        batteryState,
        ui: this.lastStatus.ui ? { ...this.lastStatus.ui, forceShowBattery: true } : undefined,
      };
    }
    if (changed) this.onChangeCallback?.();
  };

  private startListening(): void {
    if (this.listening) return;
    this.listening = true;
    this.device.addEventListener("inputreport", this.onInputReport);
  }

  private stopListening(): void {
    if (!this.listening) return;
    this.listening = false;
    this.device.removeEventListener("inputreport", this.onInputReport);
  }

  private run<T>(action: () => Promise<T>): Promise<T> {
    const next = this.queue.then(action, action);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private exclusive<T>(action: () => Promise<T>): Promise<T> {
    const next = this.exclusiveQueue.then(action, action);
    this.exclusiveQueue = next.catch(() => undefined);
    return next;
  }

  private delay(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private copyView(view: DataView): Uint8Array {
    return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  }

  private assertSession(session: number): void {
    if (this.sessionId !== session) {
      throw new Error("Device closed.");
    }
  }

  /**
   * Wired 1d57:211b firmware periodically rejects the first SET_FEATURE with a
   * USB STALL (EPIPE / ERROR_GEN_FAILURE) and accepts an identical retry ~200 ms
   * later. Retrying avoids transient stalls without altering the payload.
   */
  private async sendFeatureWithRetry(
    reportId: number,
    payload: Uint8Array<ArrayBuffer>,
    session: number,
  ): Promise<void> {
    let lastError: unknown;
    for (let attempt = 0; attempt < this.maxStallRetries; attempt++) {
      this.assertSession(session);
      try {
        await this.run(() => {
          this.assertSession(session);
          return this.device.sendFeatureReport(reportId, payload);
        });
        return;
      } catch (error) {
        if (this.sessionId !== session) throw error;
        lastError = error;
        if (attempt + 1 < this.maxStallRetries) {
          await this.delay(this.stallRetryDelayMs);
        }
      }
    }
    throw lastError;
  }

  /**
   * Stage and read one config report via the 0xa0 handshake. Validates the
   * response with `decode` and retries once if the firmware returned a stale
   * buffer from a previous request.
   */
  private async queryReport<T>(
    reportId: number,
    flag: number,
    decode: (bytes: Uint8Array) => T | null,
    session: number,
  ): Promise<T | null> {
    const req = buildPaw3395QueryRequest(reportId, flag);
    for (let attempt = 0; attempt < QUERY_VALIDATE_ATTEMPTS; attempt++) {
      this.assertSession(session);
      try {
        await this.sendFeatureWithRetry(X11_QUERY_REPORT_ID, req, session);
        await this.delay(this.queryWaitMs);
        let ready = false;
        for (let poll = 0; poll < READY_POLL_ATTEMPTS; poll++) {
          this.assertSession(session);
          const statusView = await this.run(() => {
            this.assertSession(session);
            return this.device.receiveFeatureReport(X11_QUERY_REPORT_ID);
          });
          if (x11QueryReady(this.copyView(statusView))) {
            ready = true;
            break;
          }
          await this.delay(this.pollWaitMs);
        }
        if (!ready) continue;
        await this.delay(this.fetchWaitMs);
        this.assertSession(session);
        const dataView = await this.run(() => {
          this.assertSession(session);
          return this.device.receiveFeatureReport(reportId);
        });
        const decoded = decode(this.copyView(dataView));
        if (decoded !== null) return decoded;
      } catch (error) {
        if (this.sessionId !== session) throw error;
        return null;
      }
    }
    return null;
  }

  private applyDpiReadBack(
    dpiState: VortexDpiState,
    dpi: NonNullable<ReturnType<typeof decodePaw3395DpiReport>>,
  ): void {
    dpiState.stages = [...dpi.stages];
    dpiState.stageColors = [...dpi.stageColors];
    dpiState.activeStage = dpi.activeStage;
    dpiState.lod = dpi.lod;
    dpiState.rippleControl = dpi.rippleControl;
    dpiState.angleSnap = dpi.angleSnap;
    dpiState.motionSync = dpi.motionSync;
    dpiState.enabledMask = dpi.enabledMask;
    dpiState.base = dpi.base;
  }

  private invalidateBlocks(keep?: "dpi" | "polling" | "power" | "buttons"): void {
    if (keep !== "dpi") {
      this.dpiState.base = undefined;
      this.runtime.dpiRefreshedAt = 0;
    }
    if (keep !== "polling") {
      this.runtime.pollingKnown = false;
      this.runtime.pollingRefreshedAt = 0;
    }
    if (keep !== "power") {
      this.runtime.power = null;
      this.runtime.powerRefreshedAt = 0;
    }
    if (keep !== "buttons") {
      this.runtime.buttons = null;
      this.runtime.buttonsRefreshedAt = 0;
    }
  }

  private syncConfigEpoch(): void {
    const epoch = getPaw3395ConfigEpoch();
    if (this.configEpoch !== epoch) {
      this.invalidateBlocks();
      this.configEpoch = epoch;
    }
  }

  private commitWriteEpoch(keep?: "dpi" | "polling" | "power" | "buttons"): void {
    if (this.configEpoch !== getPaw3395ConfigEpoch()) {
      this.invalidateBlocks(keep);
    }
    this.configEpoch = bumpPaw3395ConfigEpoch();
  }

  private async refreshLiveState(session: number): Promise<void> {
    this.assertSession(session);
    this.syncConfigEpoch();
    const dpiState = this.dpiState;
    const runtime = this.runtime;

    // Fast path: report 0x0a carries polling, DPI/sensor, power, and all 18
    // buttons in one 128-byte block (~30 ms instead of 4 separate queries).
    const profile = await this.queryReport(PAW3395_PROFILE_REPORT_ID, 0x01, decodePaw3395ProfileReport, session);
    this.assertSession(session);
    if (profile) {
      this.applyDpiReadBack(dpiState, profile.dpi);
      runtime.pollingRateHz = profile.polling.wiredHz;
      runtime.pollingRawByte = profile.polling.rawByte;
      runtime.pollingKnown = true;
      runtime.power = profile.power;
      runtime.buttons = profile.buttons;
      const now = Date.now();
      runtime.dpiRefreshedAt = now;
      runtime.pollingRefreshedAt = now;
      runtime.powerRefreshedAt = now;
      runtime.buttonsRefreshedAt = now;
    } else {
      const dpi = await this.queryReport(PAW3395_DPI_REPORT_ID, 0x01, decodePaw3395DpiReport, session);
      this.assertSession(session);
      if (dpi) {
        this.applyDpiReadBack(dpiState, dpi);
        runtime.dpiRefreshedAt = Date.now();
      }

      const polling = await this.queryReport(X11_POLLING_REPORT_ID, 0x01, decodePaw3395PollingReport, session);
      this.assertSession(session);
      if (polling) {
        runtime.pollingRateHz = polling.wiredHz;
        runtime.pollingRawByte = polling.rawByte;
        runtime.pollingKnown = true;
        runtime.pollingRefreshedAt = Date.now();
      }

      const power = await this.queryReport(X11_POWER_REPORT_ID, 0x01, decodeX11PowerReport, session);
      this.assertSession(session);
      if (power) {
        runtime.power = power;
        runtime.powerRefreshedAt = Date.now();
      }

      const buttons = await this.queryReport(X11_BUTTON_REPORT_ID, 0x01, decodePaw3395ButtonReport, session);
      this.assertSession(session);
      if (buttons) {
        runtime.buttons = buttons;
        runtime.buttonsRefreshedAt = Date.now();
      }
    }

    if (runtime.firmwareVersion === null) {
      const version = await this.queryReport(X11_VERSION_REPORT_ID, 0x00, decodePaw3395VersionReport, session);
      this.assertSession(session);
      if (version) {
        runtime.firmwareVersion = `Firmware 0x${version.versionHex}`;
      }
    }
  }

  private buildStatus(): MouseStatus {
    const dpiState = this.dpiState;
    const runtime = this.runtime;
    const enabled = enabledStageIndices(dpiState);
    const activeHwIndex = dpiState.activeStage - 1;
    const activeUiIndex = Math.max(0, enabled.indexOf(activeHwIndex));
    const dpiStages = enabled.map((index) => dpiState.stages[index] ?? PAW3395_DPI_DEFAULT_STAGES[index] ?? 1600);
    const dpiStageColors = enabled.map((index) => dpiState.stageColors[index] ?? PAW3395_DPI_DEFAULT_COLORS[index] ?? "#ff0000");
    const dpi = dpiStages[activeUiIndex] ?? dpiStages[0] ?? 1600;
    const valuesVerified = Boolean(dpiState.base && runtime.pollingKnown);

    let buttonMappings: Record<string, string> | undefined;
    let fixedButtons: string[] | undefined;
    if (runtime.buttons) {
      buttonMappings = {};
      fixedButtons = [];
      for (const [name, slot] of Object.entries(PAW3395_BUTTON_SLOTS)) {
        const label = paw3395ActionLabel(runtime.buttons[slot]);
        buttonMappings[name] = label;
        if (label === "Custom") fixedButtons.push(name);
      }
    }

    const status: MouseStatus = {
      brand: "VortexSeries",
      name: this.displayName(),
      ui: {
        family: "vortexseries",
        settingsReady: true,
        valuesVerified,
        hideUnsupportedPollingRates: true,
        hideProcessingCard: false,
        showAdvancedSection: true,
        forceShowBattery: runtime.batteryPercent !== null,
        dpiStageEditor: {
          maxStages: PAW3395_DPI_STAGE_COUNT,
          countEditable: true,
          minDpi: PAW3395_DPI_MIN,
          maxDpi: PAW3395_DPI_MAX,
          stepDpi: PAW3395_DPI_STEP,
          dpiValues: PAW3395_DPI_VALUES,
        },
      },
      batteryPercent: runtime.batteryPercent,
      batteryState: runtime.batteryState,
      dpi,
      dpiStages,
      dpiStoredStages: [...dpiState.stages],
      dpiStageColors,
      activeDpiStage: activeUiIndex,
      pollingRateHz: runtime.pollingRateHz,
      supportedPollingRates: this.getSupportedPollingRates(),
      liftOffDistance: dpiState.lod,
      supportedLiftOffDistances: [...PAW3395_LOD_LEVELS],
      motionSync: dpiState.motionSync,
      angleSnapping: dpiState.angleSnap,
      rippleControl: dpiState.rippleControl,
      sleepTimeout: runtime.power?.sleepSeconds ?? null,
      deepSleepMinutes: runtime.power?.deepSleepMinutes,
      debounceMs: runtime.power?.debounceMs ?? null,
      buttonMappings,
      buttonOptions: buttonMappings ? this.getButtonOptions() : undefined,
      defaultButtonMappings: buttonMappings ? { ...PAW3395_DEFAULT_BUTTON_LABELS } : undefined,
      fixedButtons: fixedButtons && fixedButtons.length > 0 ? fixedButtons : undefined,
      activeProfile: 1,
      connectionType: "Wired",
      firmware: runtime.firmwareVersion ? [runtime.firmwareVersion] : [],
    };
    this.lastStatus = status;
    return status;
  }

  async readStatus(): Promise<MouseStatus> {
    const session = this.sessionId;
    await this.open();
    this.assertSession(session);
    return this.exclusive(async () => {
      await this.refreshLiveState(session);
      this.assertSession(session);
      return this.buildStatus();
    });
  }

  private isBlockFresh(refreshedAt: number): boolean {
    return refreshedAt > 0
      && this.editCacheTtlMs > 0
      && Date.now() - refreshedAt < this.editCacheTtlMs;
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    const session = this.sessionId;
    await this.open();
    this.assertSession(session);
    if (!PAW3395_POLLING_RATES_WIRED.includes(pollingRateHz)) {
      throw new Error(`This mouse does not support ${pollingRateHz} Hz over USB.`);
    }
    return this.exclusive(async () => {
      this.assertSession(session);
      this.syncConfigEpoch();
      const runtime = this.runtime;
      if (!runtime.pollingKnown || !this.isBlockFresh(runtime.pollingRefreshedAt)) {
        const live = await this.queryReport(X11_POLLING_REPORT_ID, 0x01, decodePaw3395PollingReport, session);
        this.assertSession(session);
        if (!live) {
          throw new Error("The mouse did not return its polling rate.");
        }
        runtime.pollingRateHz = live.wiredHz;
        runtime.pollingRawByte = live.rawByte;
        runtime.pollingKnown = true;
        runtime.pollingRefreshedAt = Date.now();
      }
      const report = buildPaw3395PollingReport({
        wiredHz: pollingRateHz,
        baseRawByte: runtime.pollingRawByte,
      });
      try {
        await this.sendFeatureWithRetry(X11_POLLING_REPORT_ID, report.subarray(1), session);
      } catch (error) {
        if (this.sessionId === session) {
          runtime.pollingKnown = false;
          runtime.pollingRefreshedAt = 0;
          this.commitWriteEpoch();
        }
        throw error;
      }
      await this.delay(this.writeSettleMs);
      this.assertSession(session);
      const confirmed = await this.queryReport(X11_POLLING_REPORT_ID, 0x01, decodePaw3395PollingReport, session);
      this.assertSession(session);
      if (!confirmed) {
        runtime.pollingKnown = false;
        runtime.pollingRefreshedAt = 0;
        this.commitWriteEpoch();
        if (this.lastStatus) this.buildStatus();
        throw new Error("The mouse did not confirm its new polling rate.");
      }
      runtime.pollingRateHz = confirmed.wiredHz;
      runtime.pollingRawByte = confirmed.rawByte;
      runtime.pollingKnown = true;
      runtime.pollingRefreshedAt = Date.now();
      this.commitWriteEpoch("polling");
      if (this.lastStatus) this.buildStatus();
      if (confirmed.wiredHz !== pollingRateHz) {
        throw new Error(`The mouse kept ${confirmed.wiredHz} Hz instead of ${pollingRateHz} Hz.`);
      }
      return confirmed.wiredHz;
    });
  }

  private async ensureDpiStateForEdit(session: number): Promise<VortexDpiState> {
    this.assertSession(session);
    this.syncConfigEpoch();
    const state = this.dpiState;
    const runtime = this.runtime;
    if (state.base && this.isBlockFresh(runtime.dpiRefreshedAt)) {
      return state;
    }
    const live = await this.queryReport(PAW3395_DPI_REPORT_ID, 0x01, decodePaw3395DpiReport, session);
    this.assertSession(session);
    if (!live) {
      throw new Error("The mouse did not return its DPI settings.");
    }
    this.applyDpiReadBack(state, live);
    runtime.dpiRefreshedAt = Date.now();
    return state;
  }

  private async writeDpiState(draft: VortexDpiState, session: number): Promise<Uint8Array> {
    const report = buildPaw3395DpiReport({
      stages: draft.stages,
      stageColors: draft.stageColors,
      activeStage: draft.activeStage,
      lod: draft.lod,
      rippleControl: draft.rippleControl,
      angleSnap: draft.angleSnap,
      motionSync: draft.motionSync,
      enabledMask: draft.enabledMask,
      wired: true,
      base: draft.base,
    });
    try {
      await this.sendFeatureWithRetry(PAW3395_DPI_REPORT_ID, report.subarray(1), session);
    } catch (error) {
      if (this.sessionId === session) {
        this.dpiState.base = undefined;
        this.runtime.dpiRefreshedAt = 0;
        this.commitWriteEpoch();
      }
      throw error;
    }
    await this.delay(this.writeSettleMs);
    this.assertSession(session);
    const nextBase = new Uint8Array(56);
    nextBase.set(report);
    return nextBase;
  }

  private async editDpi<T>(mutate: (draft: VortexDpiState) => T): Promise<T> {
    const session = this.sessionId;
    await this.open();
    this.assertSession(session);
    return this.exclusive(async () => {
      const live = await this.ensureDpiStateForEdit(session);
      const draft: VortexDpiState = {
        ...live,
        stages: [...live.stages],
        stageColors: [...live.stageColors],
        base: live.base?.slice(),
      };
      const result = mutate(draft);
      const nextBase = await this.writeDpiState(draft, session);
      this.dpiState.stages = draft.stages;
      this.dpiState.stageColors = draft.stageColors;
      this.dpiState.activeStage = draft.activeStage;
      this.dpiState.lod = draft.lod;
      this.dpiState.rippleControl = draft.rippleControl;
      this.dpiState.angleSnap = draft.angleSnap;
      this.dpiState.motionSync = draft.motionSync;
      this.dpiState.enabledMask = draft.enabledMask;
      this.dpiState.base = nextBase;
      this.runtime.dpiRefreshedAt = Date.now();
      this.commitWriteEpoch("dpi");
      if (this.lastStatus) this.buildStatus();
      return result;
    });
  }

  private hardwareStageIndex(state: VortexDpiState, uiStage: number): number {
    const enabled = enabledStageIndices(state);
    if (!Number.isInteger(uiStage) || uiStage < 0 || uiStage >= enabled.length) {
      throw new RangeError(`Invalid DPI stage ${uiStage + 1}.`);
    }
    return enabled[uiStage];
  }

  async setDpi(dpi: number): Promise<number> {
    const value = nearestPaw3395Dpi(dpi);
    return this.editDpi((draft) => {
      draft.stages[draft.activeStage - 1] = value;
      return value;
    });
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    const value = nearestPaw3395Dpi(dpi);
    return this.editDpi((draft) => {
      const hw = this.hardwareStageIndex(draft, stage);
      draft.stages[hw] = value;
      return value;
    });
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    return this.editDpi((draft) => {
      const hw = this.hardwareStageIndex(draft, stage);
      draft.activeStage = hw + 1;
      return stage;
    });
  }

  async setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > PAW3395_DPI_STAGE_COUNT) {
      throw new RangeError(`This mouse supports 1 to ${PAW3395_DPI_STAGE_COUNT} DPI stages.`);
    }
    return this.editDpi((draft) => {
      const enabled = enabledStageIndices(draft);
      const disabled = Array.from({ length: PAW3395_DPI_STAGE_COUNT }, (_, i) => i)
        .filter((index) => !enabled.includes(index));
      const next = [...enabled, ...disabled].slice(0, count);
      for (const index of next) {
        if (!draft.stages[index]) {
          draft.stages[index] = PAW3395_DPI_DEFAULT_STAGES[index] ?? 1600;
        }
      }
      const stageBits = (1 << PAW3395_DPI_STAGE_COUNT) - 1;
      draft.enabledMask = next.reduce((mask, index) => mask | (1 << index), draft.enabledMask & ~stageBits);
      if (!next.includes(draft.activeStage - 1)) {
        draft.activeStage = next[next.length - 1] + 1;
      }
      return count;
    });
  }

  async setDpiStageColor(stage: number, color: string): Promise<string> {
    if (!/^#[0-9a-f]{6}$/i.test(color)) {
      throw new TypeError("DPI stage colour must be #rrggbb.");
    }
    const normalized = color.toLowerCase();
    return this.editDpi((draft) => {
      const hw = this.hardwareStageIndex(draft, stage);
      draft.stageColors[hw] = normalized;
      return normalized;
    });
  }

  async setLiftOffDistance(lod: NonNullable<MouseStatus["liftOffDistance"]>): Promise<Paw3395Lod> {
    if (lod !== "Low" && lod !== "High") {
      throw new RangeError("Lift-off distance must be Low (1 mm) or High (2 mm).");
    }
    return this.editDpi((draft) => {
      draft.lod = lod;
      return lod;
    });
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    return this.editDpi((draft) => {
      draft.motionSync = enabled;
      return enabled;
    });
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    return this.editDpi((draft) => {
      draft.angleSnap = enabled;
      return enabled;
    });
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    return this.editDpi((draft) => {
      draft.rippleControl = enabled;
      return enabled;
    });
  }

  private async editPower(changes: Partial<X11PowerSettings>): Promise<void> {
    const session = this.sessionId;
    await this.open();
    this.assertSession(session);
    await this.exclusive(async () => {
      this.assertSession(session);
      this.syncConfigEpoch();
      const runtime = this.runtime;
      let current = (runtime.power && this.isBlockFresh(runtime.powerRefreshedAt))
        ? runtime.power
        : null;
      if (!current) {
        current = await this.queryReport(X11_POWER_REPORT_ID, 0x01, decodeX11PowerReport, session);
        this.assertSession(session);
        if (!current) {
          throw new Error("The mouse did not return its power settings.");
        }
        runtime.power = current;
        runtime.powerRefreshedAt = Date.now();
      }
      const report = buildX11PowerReport(current.base, changes, true);
      try {
        await this.sendFeatureWithRetry(X11_POWER_REPORT_ID, report.subarray(1), session);
      } catch (error) {
        if (this.sessionId === session) {
          runtime.power = null;
          runtime.powerRefreshedAt = 0;
          this.commitWriteEpoch();
        }
        throw error;
      }
      await this.delay(this.writeSettleMs);
      this.assertSession(session);
      runtime.power = decodeX11PowerReport(report);
      runtime.powerRefreshedAt = Date.now();
      this.commitWriteEpoch("power");
      if (this.lastStatus) this.buildStatus();
    });
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    await this.editPower({ sleepSeconds: seconds });
    return seconds;
  }

  async setDeepSleepTimeout(minutes: number): Promise<number> {
    await this.editPower({ deepSleepMinutes: minutes });
    return minutes;
  }

  async setDebounceTime(ms: number): Promise<number> {
    await this.editPower({ debounceMs: ms });
    return ms;
  }

  async setButtonMapping(button: string, action: string): Promise<void> {
    const session = this.sessionId;
    const slot = PAW3395_BUTTON_SLOTS[button];
    const mapping = Object.hasOwn(PAW3395_BUTTON_ACTIONS, action) ? PAW3395_BUTTON_ACTIONS[action] : null;
    if (slot === undefined || !mapping) {
      throw new RangeError(`Unsupported button "${button}" or action "${action}".`);
    }
    await this.open();
    this.assertSession(session);
    await this.exclusive(async () => {
      this.assertSession(session);
      this.syncConfigEpoch();
      const runtime = this.runtime;
      let current = (runtime.buttons && this.isBlockFresh(runtime.buttonsRefreshedAt))
        ? runtime.buttons
        : null;
      if (!current) {
        current = await this.queryReport(X11_BUTTON_REPORT_ID, 0x01, decodePaw3395ButtonReport, session);
        this.assertSession(session);
        if (!current) {
          throw new Error("The mouse did not return its button map.");
        }
        runtime.buttons = current;
        runtime.buttonsRefreshedAt = Date.now();
      }
      const next = current.map((entry): X11ButtonAction => [entry[0], entry[1], entry[2]]);
      next[slot] = mapping;
      if (!Object.values(PAW3395_BUTTON_SLOTS).some((idx) => next[idx][0] === 0x02)) {
        throw new Error("Keep Left Click assigned to at least one mouse button.");
      }
      const report = buildPaw3395ButtonReport(next);
      try {
        await this.sendFeatureWithRetry(X11_BUTTON_REPORT_ID, report.subarray(1), session);
      } catch (error) {
        if (this.sessionId === session) {
          runtime.buttons = null;
          runtime.buttonsRefreshedAt = 0;
          this.commitWriteEpoch();
        }
        throw error;
      }
      await this.delay(this.writeSettleMs);
      this.assertSession(session);
      runtime.buttons = next;
      runtime.buttonsRefreshedAt = Date.now();
      this.commitWriteEpoch("buttons");
      if (this.lastStatus) this.buildStatus();
    });
  }

  async resetButtonMappings(): Promise<void> {
    const session = this.sessionId;
    await this.open();
    this.assertSession(session);
    await this.exclusive(async () => {
      this.assertSession(session);
      this.syncConfigEpoch();
      const runtime = this.runtime;
      const factory = PAW3395_FACTORY_BUTTONS.map((entry): X11ButtonAction => [entry[0], entry[1], entry[2]]);
      const report = buildPaw3395ButtonReport(factory);
      try {
        await this.sendFeatureWithRetry(X11_BUTTON_REPORT_ID, report.subarray(1), session);
      } catch (error) {
        if (this.sessionId === session) {
          runtime.buttons = null;
          runtime.buttonsRefreshedAt = 0;
          this.commitWriteEpoch();
        }
        throw error;
      }
      await this.delay(this.writeSettleMs);
      this.assertSession(session);
      runtime.buttons = factory;
      runtime.buttonsRefreshedAt = Date.now();
      this.commitWriteEpoch("buttons");
      if (this.lastStatus) this.buildStatus();
    });
  }
}
