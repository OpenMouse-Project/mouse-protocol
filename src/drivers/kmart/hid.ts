import type { LeobogGm3Macro, LeobogGm3MacroStep } from "@openmouse/protocol/leobog";
import type { MouseLighting, MouseStatus } from "../mouse-types.ts";
import {
  KMART_COMMAND, KMART_DPI_STAGE_COUNT, KMART_IN9_BUTTON_ACTIONS, KMART_IN9_DEFAULT_DPI_COLORS,
  KMART_IN9_DEFAULT_SLEEP_MINUTES, KMART_IN9_DEFAULT_STAGES, KMART_IN9_LIGHTING_MODES, KMART_M802_BUTTON_ACTIONS,
  KMART_M802_BUTTON_NAMES, KMART_M802_DEBOUNCE_OPTIONS, KMART_M802_DEFAULT_BUTTONS, KMART_M802_DEFAULT_DPI_COLORS,
  KMART_M802_LIFT_OFF_LEVELS, KMART_M802_LIGHTING_BRIGHTNESS_LEVELS, KMART_M802_LIGHTING_MODES,
  KMART_M802_LIGHTING_SPEEDS, KMART_M802_MACRO_MAX_SLOTS, KMART_M802_SLEEP_OPTIONS, KMART_MODEL_DELUX_M800_PRO, KMART_MODEL_INPHIC_IN9,
  KMART_MODEL_NINJUTSO_SORA, KMART_PMW3325_DPI_VALUES, KMART_PAW3395_DPI_VALUES, KMART_POLLING_RATES, KMART_PRODUCT_IDS, KMART_RECEIVER_PRODUCT_ID, KMART_REPORT_ID,
  KMART_SENSOR_PAW3395, KMART_SENSOR_PMW3325, KMART_SORA_BUTTON_ACTIONS, KMART_SORA_DEBOUNCE_OPTIONS, KMART_SORA_DEFAULT_DPI_COLORS, KMART_SORA_DEFAULT_STAGES, KMART_SORA_NOTIFICATION_REPORT_ID, KMART_SORA_READ, KMART_USAGE, KMART_USAGE_PAGE, KMART_VENDOR_ID, KMART_WIRED_PRODUCT_ID,
  kmartButtonMappingData, kmartDebounceData, kmartDecodeSoraNotification, kmartDecodeStatus, kmartDpiColorsData, kmartDpiStagesData,
  kmartDpiValuesForSensor, kmartIn9ButtonActionCode, kmartIn9LightingData, kmartLiftOffData, kmartLightingData,
  kmartM802ButtonActionCode, kmartMacroChunks, kmartMacroPlaybackAction, kmartMotionWakeData, kmartParseHexColor, kmartPaw3395DpiCode, kmartPayload,
  kmartPollingInterval, kmartPollingRate, kmartRequest, kmartSleepData, kmartSoraReadData,
  type KmartIn9LightingMode, type KmartLiftOffLevel, type KmartLightingMode, type KmartM802ButtonName,
  type KmartM802MacroEvent, type KmartMacroPlayback, type KmartStatus,
} from "@openmouse/protocol/kmart";

const PRODUCT_IDS = new Set<number>(KMART_PRODUCT_IDS);
/** The configurator waits 10 ms before reading a reply and 60 ms after a write. */
const READ_PAUSE_MS = 10;
const WRITE_PAUSE_MS = 60;
const STATUS_ATTEMPTS = 3;
/** The mouse keeps no readable copy of its DPI ladder, so the driver remembers the last one it wrote. */
const DEFAULT_STAGES = [400, 800, 1600, 2400, 3200, 6400];
/** Factory defaults for Delux M800 Pro (M802), shown with `valuesVerified: false` until written. */
const M802_DEFAULT_STAGES = [400, 800, 1600, 3200, 6400, 12800];
const M802_DEFAULT_POLLING_HZ = 1000;
const M802_DEFAULT_LIFT_OFF: KmartLiftOffLevel = "High";
const M802_DEFAULT_DEBOUNCE_MS = 12;
const M802_DEFAULT_SLEEP_SECONDS = 360;
const M802_LIGHTING_COLOR_MODES: readonly KmartLightingMode[] = ["Static", "Breathing single"];
const IN9_DEFAULT_POLLING_HZ = 500;
/** Vendor defaults for the Ninjutso Sora V1 (M108), shown with `valuesVerified: false` until written. */
const SORA_DEFAULT_LIFT_OFF: KmartLiftOffLevel = "Low";
const SORA_DEFAULT_DEBOUNCE_MS = 12;
const SORA_DEFAULT_SLEEP_SECONDS = 180;
/** Used when a macro is put on a button before its playback was chosen. */
const SORA_DEFAULT_PLAYBACK: KmartMacroPlayback = { mode: "count", count: 1 };
/** Shared by the receiver and the cable, which are two HID devices for one mouse. */
const SORA_STORAGE_KEY = "openmouse-ninjutso-sora-m108-v1";
/** Settles when the current user of that shared record is done, so one connection cannot save over the other's changes. */
let soraRecordLock: Promise<void> = Promise.resolve();
const IN9_LIGHTING_COLOR_MODES: readonly KmartIn9LightingMode[] = ["Static"];

function hasControlCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some((collection) =>
    (collection.usagePage === KMART_USAGE_PAGE && collection.usage === KMART_USAGE
      && collection.featureReports.some((report) => report.reportId === KMART_REPORT_ID))
    || hasControlCollection(collection.children));
}

/** Converts shared macro steps, refusing a macro that would leave a key or button held down. */
function soraMacroEvents(steps: readonly LeobogGm3MacroStep[]): KmartM802MacroEvent[] {
  if (steps.length === 0) throw new RangeError("Add at least one step to the macro.");
  const held = new Set<string>();
  const events = steps.map(({ delayMs, event }): KmartM802MacroEvent => {
    // Also reached by an imported backup, which the types do not check.
    if (!["keyDown", "keyUp", "mouseDown", "mouseUp"].includes(event.type) || !Number.isInteger(event.hidUsage)) {
      throw new RangeError("Unsupported macro step.");
    }
    const mouse = event.type === "mouseDown" || event.type === "mouseUp";
    const release = event.type === "keyUp" || event.type === "mouseUp";
    const input = `${mouse ? "mouse" : "key"}:${event.hidUsage}`;
    if (release) held.delete(input);
    else held.add(input);
    if (mouse) {
      if (!Number.isInteger(event.hidUsage) || event.hidUsage < 1 || event.hidUsage > 5) {
        throw new RangeError(`Unsupported macro mouse button ${event.hidUsage}.`);
      }
      return { kind: 1, release, delayMs, code: 1 << (event.hidUsage - 1) };
    }
    if (event.hidUsage >= 0xe0 && event.hidUsage <= 0xe7) {
      return { kind: 2, release, delayMs, code: 1 << (event.hidUsage - 0xe0) };
    }
    return { kind: 3, release, delayMs, code: event.hidUsage };
  });
  if (held.size > 0) throw new RangeError("Every key or button pressed in the macro must also be released.");
  return events;
}

/** What OpenMouse last wrote to the Sora; null fields were never written. */
interface SoraState {
  stages: number[];
  stagesWritten: boolean;
  /** Active DPI the mouse reported itself, shown until all stages are written. */
  reportedDpi: number | null;
  stageCount: number | null;
  colors: string[];
  /** Colours were written here or read from the mouse; otherwise they are the vendor defaults. */
  colorsKnown?: boolean;
  pollingHz: number | null;
  liftOff: KmartLiftOffLevel | null;
  debounceMs: number | null;
  sleepSeconds: number | null;
  buttons: Record<KmartM802ButtonName, string>;
  writtenButtons?: KmartM802ButtonName[];
  macros: Array<LeobogGm3Macro | null>;
  playback: Array<KmartMacroPlayback | null>;
}

/** Rejects a stored record as a whole unless every value could have been written by this driver. */
function parseSoraState(json: string | null): SoraState | null {
  try {
    const state = JSON.parse(json ?? "null") as SoraState | null;
    if (!state) return null;
    const nullOr = (value: unknown, options: readonly unknown[]) => value === null || options.includes(value);
    const { stages, colors, buttons, macros, playback } = state;
    stages.forEach(kmartPaw3395DpiCode);
    colors.forEach(kmartParseHexColor);
    macros.forEach((macro) => {
      if (macro && typeof macro.name !== "string") throw new TypeError("Invalid macro name.");
      if (macro) kmartMacroChunks(1, soraMacroEvents(macro.steps));
    });
    playback.forEach((entry) => entry && kmartMacroPlaybackAction(1, entry));
    const valid = stages.length === KMART_SORA_DEFAULT_STAGES.length
      && typeof state.stagesWritten === "boolean"
      && nullOr(state.reportedDpi, KMART_PAW3395_DPI_VALUES)
      && nullOr(state.stageCount, [1, 2, 3, 4])
      && colors.length === KMART_SORA_DEFAULT_DPI_COLORS.length
      && nullOr(state.pollingHz, KMART_POLLING_RATES)
      && nullOr(state.liftOff, KMART_M802_LIFT_OFF_LEVELS)
      && nullOr(state.debounceMs, KMART_SORA_DEBOUNCE_OPTIONS)
      && nullOr(state.sleepSeconds, KMART_M802_SLEEP_OPTIONS)
      && KMART_M802_BUTTON_NAMES.every((name) => KMART_SORA_BUTTON_ACTIONS.some((entry) => entry.label === buttons[name]))
      && Object.values(buttons).includes("Left click")
      && (state.writtenButtons ?? []).every((name) => KMART_M802_BUTTON_NAMES.includes(name))
      && macros.length === KMART_M802_MACRO_MAX_SLOTS
      && playback.length === KMART_M802_MACRO_MAX_SLOTS;
    return valid ? state : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function kmartBattery(status: KmartStatus, asleep: boolean): Pick<MouseStatus, "batteryPercent" | "batteryState"> {
  if (asleep) return { batteryPercent: null, batteryState: "Unknown" };
  return {
    batteryPercent: status.batteryPercent,
    batteryState: status.chargeState === 1 ? "Charging" : status.chargeState === 2 ? "Full" : "Discharging",
  };
}

/**
 * Feature-report client for XCTECH 0x248a:0x5b2e/0x5b2f gaming mice:
 * - Kmart 43499755 (model tag "M361*", sensor 0x25 PMW3325)
 * - Delux M800 Pro (model tag "M802", sensor 0x70 PAW3370/M802)
 * - INPHIC IN9 (model signature "M9094", sensor 0x25 PMW3325)
 * - Ninjutso Sora V1 (model tag "M108", sensor 0x95 PAW3395)
 *
 * All four models share the USB IDs and 32-byte report-0x0c framing, so the client reads the status reply's model signature
 * first and attaches model-specific controls only after confirming the device.
 */
export class KmartHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private sequence = 0;
  private stages: number[] = [...DEFAULT_STAGES];
  /** The mouse cannot report its DPI table; only stages this session wrote are known. */
  private stagesWritten = false;
  /** True after a DPI write failed confirmation, so neither old nor new stages can be trusted. */
  private stagesUncertain = false;
  private detectedBrand: "Kmart" | "Delux" | "INPHIC" | "Ninjutso" = "Kmart";
  private isM802 = false;
  private isIn9 = false;
  private isSora = false;
  private sensor = KMART_SENSOR_PMW3325;
  private lastPollingRateHz: number | null = null;
  private lastLiftOffDistance: KmartLiftOffLevel | null = null;
  private lastDebounceMs: number | null = null;
  private lastSleepTimeout: number | null = null;
  private dpiColors: string[] = [...KMART_M802_DEFAULT_DPI_COLORS];
  private buttonMappings: Record<KmartM802ButtonName, string> = { ...KMART_M802_DEFAULT_BUTTONS };
  /** Stage count last reported by the mouse; the Sora stops reporting it after its DPI button was used. */
  private lastStageCount: number | null = null;
  private soraStateDirty = false;
  /** The stored record is older than this client's values, because saving them failed. */
  private soraSaveFailed = false;
  private releaseSoraRecord: (() => void) | null = null;
  private colorsKnown = false;
  private writtenButtons = new Set<KmartM802ButtonName>();
  /** Stages reported since the first one, while the DPI button steps through them in order. */
  private stageWalk = 0;
  private reportedDpi: number | null = null;
  /** Counts writes of the settings that report carries, to spot one sent before the last write. */
  private reportedSettingWrites = 0;
  private notifier: HIDDevice | null = null;
  private onNotification: ((event: HIDInputReportEvent) => void) | null = null;
  /** Macros OpenMouse uploaded; the mouse cannot report the stored ones. */
  private soraMacros: Array<LeobogGm3Macro | null> = new Array<LeobogGm3Macro | null>(KMART_M802_MACRO_MAX_SLOTS).fill(null);
  /** Playback of each slot; null until written, or when a write failed part-way. */
  private soraPlayback: Array<KmartMacroPlayback | null> = new Array<KmartMacroPlayback | null>(KMART_M802_MACRO_MAX_SLOTS).fill(null);
  /** Buttons confirmed to hold "Left click" on hardware during this session. */
  private verifiedLeftClickButtons = new Set<KmartM802ButtonName>();
  private lightingState: { mode: KmartLightingMode; color: string; brightness: number; speed: number } = {
    mode: "Static",
    color: "#ff0000",
    brightness: 100,
    speed: 2,
  };
  private in9LightingState: { mode: KmartIn9LightingMode | null; color: string; brightness: number; speed: number } = {
    mode: null,
    color: "#ff00ff",
    brightness: 50,
    speed: 2,
  };

  /** Model-specific controls attached once M802 or M9094 is confirmed on the wire. */
  getDebounceOptions?: () => readonly number[];
  getSleepOptions?: () => number[];
  getButtonOptions?: () => string[];
  getButtonMappings?: () => Record<string, string>;
  getDefaultButtonMappings?: () => Record<string, string>;
  setDpiStageValue?: (stage: number, dpi: number) => Promise<number>;
  setActiveDpiStage?: (stage: number) => Promise<number>;
  setDpiStageCount?: (count: number) => Promise<number>;
  setDpiStageColor?: (stage: number, color: string) => Promise<string>;
  setLiftOffDistance?: (level: KmartLiftOffLevel) => Promise<KmartLiftOffLevel>;
  setDebounceTime?: (ms: number) => Promise<number>;
  setSleepTimeout?: (seconds: number) => Promise<number>;
  setButtonMapping?: (button: string, action: string) => Promise<string>;
  resetButtonMappings?: () => Promise<void>;
  setM802Macro?: (slot: number, events: readonly KmartM802MacroEvent[]) => Promise<void>;
  getMacros?: () => Array<LeobogGm3Macro | null>;
  setMacro?: (slot: number, name: string, steps: readonly LeobogGm3MacroStep[]) => Promise<void>;
  setMacroPlayback?: (slot: number, playback: KmartMacroPlayback) => Promise<void>;
  /** Writes a backup taken from `savedSettings`; settings the backup does not know stay as they are. */
  restoreSettings?: (saved: string) => Promise<void>;
  setMotionWake?: (enabled: boolean) => Promise<boolean>;
  setLightsOffWhileMoving?: (enabled: boolean) => Promise<boolean>;
  setLighting?: (
    lighting: Pick<MouseLighting, "mode"> & Partial<Pick<MouseLighting, "zone" | "color" | "brightness" | "speed">>,
  ) => Promise<MouseLighting>;

  constructor(device: HIDDevice) { this.device = device; }

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === KMART_VENDOR_ID
      && PRODUCT_IDS.has(device.productId)
      // Native adapters report no collections; WebHID must expose the vendor feature report.
      && (device.collections.length === 0 || hasControlCollection(device.collections));
  }

  deviceBrand(): "Kmart" | "Delux" | "INPHIC" | "Ninjutso" { return this.detectedBrand; }

  get pollIntervalMs(): number { return 30_000; }

  getDpiOptions(): number[] {
    return [...(this.dpiValues(this.sensor) ?? KMART_PMW3325_DPI_VALUES)];
  }

  getSupportedPollingRates(): number[] { return [...KMART_POLLING_RATES]; }

  async open(): Promise<void> {
    if (!KmartHidClient.isSupported(this.device)) throw new Error("Kmart configuration collection is unavailable.");
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    await this.run(async () => {
      await this.stopNotifications();
      if (this.device.opened) await this.device.close();
    });
  }

  /**
   * Listens for the report the Sora sends when its DPI button is pressed. It
   * arrives on another collection, which WebHID may list as a separate device.
   */
  async startNotifications(onChange?: () => void): Promise<boolean> {
    if (!this.isSora) return false;
    return this.run(async () => {
      await this.stopNotifications();
      const authorized = typeof navigator !== "undefined" && navigator.hid
        ? await navigator.hid.getDevices().catch(() => [])
        : [];
      const reporting = [...new Set([this.device, ...authorized])].filter((device) => device.vendorId === this.device.vendorId
        && device.productId === this.device.productId
        && device.collections.some((collection) =>
          collection.inputReports?.some((report) => report.reportId === KMART_SORA_NOTIFICATION_REPORT_ID)));
      // With two receivers plugged in, nothing tells which of the separate devices belongs to this mouse.
      const notifier = reporting[0] === this.device || reporting.length === 1 ? reporting[0]! : null;
      if (!notifier) return false;
      if (!notifier.opened) await notifier.open();
      const onNotification = (event: HIDInputReportEvent) => {
        const report = event.reportId === KMART_SORA_NOTIFICATION_REPORT_ID ? kmartDecodeSoraNotification(event.data) : null;
        if (!report) return;
        const writes = this.reportedSettingWrites;
        void this.run(async () => {
          // Stopped, or sent before a write that finished meanwhile and replaced these values.
          if (this.onNotification !== onNotification || writes !== this.reportedSettingWrites) return false;
          this.lastPollingRateHz = report.pollingRateHz;
          this.stages[report.activeStage] = report.dpi;
          this.reportedDpi = report.dpi;
          this.learnStage(report.activeStage);
          this.soraStateDirty = true;
          return true;
        }).then((applied) => { if (applied) onChange?.(); });
      };
      this.onNotification = onNotification;
      notifier.addEventListener("inputreport", onNotification);
      this.notifier = notifier;
      return true;
    });
  }

  /** Once the DPI button went through every stage in order and back to the first, the whole table is known. */
  private learnStage(stage: number): void {
    if (this.stagesWritten) return;
    if (stage === 0) {
      if (this.stageWalk > 0 && this.stageWalk === (this.lastStageCount ?? this.stageWalk)) {
        this.lastStageCount = this.stageWalk;
        this.stagesWritten = true;
        this.stagesUncertain = false;
      }
      this.stageWalk = 1;
    } else {
      this.stageWalk = this.stageWalk === stage ? stage + 1 : 0;
    }
  }

  private async stopNotifications(): Promise<void> {
    const { notifier } = this;
    if (!notifier) return;
    if (this.onNotification) notifier.removeEventListener("inputreport", this.onNotification);
    this.notifier = null;
    this.onNotification = null;
    if (notifier !== this.device && notifier.opened) await notifier.close().catch(() => undefined);
  }

  async readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      const status = await this.queryStatus();
      await this.applyModelIdentity(status);
      const receiver = this.device.productId === KMART_RECEIVER_PRODUCT_ID;
      const asleep = receiver && !status.linked;

      if (this.isM802) {
        return this.buildM802Status(status, receiver, asleep);
      }
      if (this.isIn9) {
        return this.buildIn9Status(status, receiver, asleep);
      }
      if (this.isSora) {
        if (!receiver) await this.readSoraSettings();
        return this.buildSoraStatus(status, receiver, asleep);
      }

      // MouseStatus has no unknown polling rate on Kmart, so fail rather than invent 125 Hz.
      if (status.pollingRateHz === null) throw new Error("Kmart reported an unrecognised polling interval.");
      const stage = Math.min(status.activeStage, this.stages.length - 1);
      const note = !receiver
        ? "Changes over the USB cable are not verified yet; connect through the 2.4 GHz receiver to change settings."
        : asleep
          ? "The mouse is asleep. Move it to change settings."
          : status.sensor !== KMART_SENSOR_PMW3325
            ? "This sensor has no verified DPI table, so only the polling rate can be changed."
            : this.stagesWritten
              ? "The DPI shown is the value OpenMouse last sent; this mouse cannot report it back to confirm."
              : `This mouse cannot report its DPI stages, so no DPI is shown until you set one. The first DPI change writes all six stages: the active one to your choice and the others to ${DEFAULT_STAGES.join(", ")} DPI.`;
      return {
        brand: "Kmart",
        name: "Kmart Wireless Gaming Mouse",
        ...kmartBattery(status, asleep),
        dpi: this.stagesWritten ? this.stages[stage]! : 0,
        pollingRateHz: status.pollingRateHz,
        supportedPollingRates: this.getSupportedPollingRates(),
        activeProfile: null,
        connectionType: receiver ? "Wireless" : "Wired",
        connectionDetail: receiver ? (status.linked ? "2.4 GHz receiver" : "2.4 GHz receiver (mouse asleep)") : "USB",
        liftOffDistance: null,
        firmware: [status.firmwareTag],
        ui: {
          family: "kmart",
          hideUnsupportedPollingRates: true,
          hideProcessingCard: true,
          hideSignalCard: true,
          hideSleepCard: true,
          defaultDisplayName: "Kmart Wireless Gaming Mouse",
          settingsReady: receiver && !asleep,
          ...(note ? { statusNote: note } : {}),
        },
      };
    });
  }

  /** Sets the active stage's DPI, keeping the other stages the driver last wrote. */
  async setDpi(dpi: number): Promise<number> {
    return this.run(async () => {
      const status = await this.requireLinked();
      await this.applyModelIdentity(status);
      this.requireVerifiedPath();
      const dpiValues = this.dpiValues(status.sensor);
      if (!dpiValues) {
        throw new Error(`${this.detectedBrand} sensor 0x${status.sensor.toString(16)} has no verified DPI table.`);
      }
      if (!dpiValues.includes(dpi)) throw new RangeError(`DPI ${dpi} is not supported by this mouse.`);
      // Keep the device's own enabled-stage count instead of forcing all six on.
      const enabled = this.clampedStageCount(status);
      const stage = Math.min(status.activeStage, enabled - 1);
      const stages = [...this.stages];
      stages[stage] = dpi;
      await this.writeDpiTable(stages, stage, enabled, status.sensor);
      return dpi;
    });
  }

  async setPollingRate(rate: number): Promise<number> {
    const interval = kmartPollingInterval(rate);
    return this.run(async () => {
      const before = await this.requireLinked();
      await this.applyModelIdentity(before);
      this.requireVerifiedPath();
      await this.write(KMART_COMMAND.pollingInterval, [interval]);
      const confirmed = await this.queryStatus();
      if (this.isM802 || this.isIn9 || this.isSora) {
        if (!confirmed.linked) {
          throw new Error(`${this.modelName} disconnected while setting polling rate.`);
        }
        this.lastPollingRateHz = rate;
        return rate;
      }
      if (confirmed.pollingRateHz !== rate) throw new Error("Kmart polling-rate write did not persist.");
      return rate;
    });
  }

  private buildM802Status(status: KmartStatus, receiver: boolean, asleep: boolean): MouseStatus {
    const enabled = this.clampedStageCount(status);
    const stage = Math.min(status.activeStage, enabled - 1);
    const dpiValues = kmartDpiValuesForSensor(status.sensor);
    const defaultStages = M802_DEFAULT_STAGES.slice(0, enabled);
    const note = !receiver
      ? "Changes over the USB cable are not verified yet; connect through the 2.4 GHz receiver to change settings."
      : asleep
        ? "The mouse is asleep. Move it to change settings."
        : !dpiValues
          ? "This sensor has no verified DPI table, so only polling rate, LOD, debounce, and sleep can be changed."
          : this.stagesUncertain
            ? "A previous DPI-stage write could not be confirmed, so the current DPI stages are unknown until you set them again."
            : this.stagesWritten
              ? "The M800 Pro cannot report its stored DPI, polling rate, LOD, debounce, or sleep back; values shown follow what OpenMouse last wrote."
              : `The M800 Pro cannot report its stored settings back. The first DPI edit writes ${enabled} stages seeded from ${defaultStages.join(", ")} DPI.`;
    return {
      brand: "Delux",
      name: "Delux M800 Pro",
      ...kmartBattery(status, asleep),
      dpi: this.stagesUncertain ? 0 : this.stages[stage]!,
      ...(this.stagesUncertain ? {} : { dpiStages: this.stages.slice(0, enabled) }),
      activeDpiStage: stage,
      dpiStageColors: this.dpiColors.slice(0, enabled),
      pollingRateHz: status.pollingRateHz ?? this.lastPollingRateHz ?? M802_DEFAULT_POLLING_HZ,
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: null,
      connectionType: receiver ? "Wireless" : "Wired",
      connectionDetail: receiver ? (status.linked ? "2.4 GHz receiver" : "2.4 GHz receiver (mouse asleep)") : "USB",
      liftOffDistance: this.lastLiftOffDistance ?? M802_DEFAULT_LIFT_OFF,
      supportedLiftOffDistances: [...KMART_M802_LIFT_OFF_LEVELS],
      debounceMs: this.lastDebounceMs ?? M802_DEFAULT_DEBOUNCE_MS,
      sleepTimeout: this.lastSleepTimeout ?? M802_DEFAULT_SLEEP_SECONDS,
      buttonMappings: { ...this.buttonMappings },
      buttonOptions: KMART_M802_BUTTON_ACTIONS.map((entry) => entry.label),
      defaultButtonMappings: { ...KMART_M802_DEFAULT_BUTTONS },
      lighting: this.buildM802Lighting(),
      firmware: [status.firmwareTag],
      ui: {
        family: "delux-m800-pro",
        valuesVerified: false,
        hideUnsupportedPollingRates: true,
        hideProcessingCard: true,
        hideSignalCard: true,
        hideAdvancedLighting: true,
        showAdvancedSection: true,
        defaultDisplayName: "Delux M800 Pro",
        settingsReady: receiver && !asleep,
        pollingNote: "The M800 Pro cannot report its current polling rate; the value shown is the last one written by OpenMouse.",
        ...(dpiValues ? {
          dpiStageEditor: {
            maxStages: KMART_DPI_STAGE_COUNT,
            countEditable: true,
            minDpi: dpiValues[0]!,
            maxDpi: dpiValues[dpiValues.length - 1]!,
            stepDpi: 50,
            dpiValues: [...dpiValues],
          },
        } : {}),
        ...(note ? { statusNote: note } : {}),
      },
    };
  }

  private buildIn9Status(status: KmartStatus, receiver: boolean, asleep: boolean): MouseStatus {
    const enabled = this.clampedStageCount(status);
    const stage = Math.min(status.activeStage, enabled - 1);
    const dpiValues = kmartDpiValuesForSensor(status.sensor);
    const defaultStages = KMART_IN9_DEFAULT_STAGES.slice(0, enabled);
    const note = !receiver
      ? "Changes over the USB cable are not verified yet; connect through the 2.4 GHz receiver to change settings."
      : asleep
        ? "The mouse is asleep. Move it to change settings."
        : !dpiValues
          ? "This sensor has no verified DPI table, so only polling rate, lighting, and buttons can be changed."
          : this.stagesUncertain
            ? "A previous DPI-stage write could not be confirmed, so the current DPI stages are unknown until you set them again."
            : this.stagesWritten
              ? "The INPHIC IN9 cannot report its stored DPI, polling rate, lighting, or button map back; values shown follow what OpenMouse last wrote."
              : `The INPHIC IN9 cannot report its stored settings back. The first DPI edit writes ${enabled} stages seeded from ${defaultStages.join(", ")} DPI.`;
    return {
      brand: "INPHIC",
      name: "INPHIC IN9",
      ...kmartBattery(status, asleep),
      dpi: this.stagesUncertain ? 0 : this.stages[stage]!,
      ...(this.stagesUncertain ? {} : { dpiStages: this.stages.slice(0, enabled) }),
      activeDpiStage: stage,
      dpiStageColors: this.dpiColors.slice(0, enabled),
      pollingRateHz: status.pollingRateHz ?? this.lastPollingRateHz ?? IN9_DEFAULT_POLLING_HZ,
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: null,
      connectionType: receiver ? "Wireless" : "Wired",
      connectionDetail: receiver ? (status.linked ? "2.4 GHz receiver" : "2.4 GHz receiver (mouse asleep)") : "USB",
      liftOffDistance: null,
      buttonMappings: { ...this.buttonMappings },
      buttonOptions: KMART_IN9_BUTTON_ACTIONS.map((entry) => entry.label),
      defaultButtonMappings: { ...KMART_M802_DEFAULT_BUTTONS },
      lighting: this.buildIn9Lighting(),
      firmware: [status.firmwareTag],
      ui: {
        family: "inphic-in9",
        valuesVerified: false,
        hideUnsupportedPollingRates: true,
        hideProcessingCard: true,
        hideSignalCard: true,
        hideSleepCard: true,
        hideAdvancedLighting: true,
        defaultDisplayName: "INPHIC IN9",
        settingsReady: receiver && !asleep,
        pollingNote: "The INPHIC IN9 cannot report its current polling rate; the value shown is the last one written by OpenMouse.",
        ...(dpiValues ? {
          dpiStageEditor: {
            maxStages: KMART_DPI_STAGE_COUNT,
            countEditable: true,
            minDpi: dpiValues[0]!,
            maxDpi: dpiValues[dpiValues.length - 1]!,
            stepDpi: 100,
            dpiValues: [...dpiValues],
          },
        } : {}),
        ...(note ? { statusNote: note } : {}),
      },
    };
  }

  /** Replaces the remembered colours and polling rate with the ones the mouse holds; cable only. */
  private async readSoraSettings(): Promise<void> {
    const interval = await this.readSoraData(KMART_SORA_READ.pollingInterval);
    const rate = interval ? kmartPollingRate(interval[0]!) : null;
    if (rate !== null && rate !== this.lastPollingRateHz) {
      this.lastPollingRateHz = rate;
      this.soraStateDirty = true;
    }
    const rgb = await this.readSoraData(KMART_SORA_READ.dpiColors);
    if (!rgb || rgb.length < this.dpiColors.length * 3) return;
    const colors = this.dpiColors.map((_, index) =>
      `#${[...rgb.slice(index * 3, index * 3 + 3)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`);
    if (this.colorsKnown && colors.join() === this.dpiColors.join()) return;
    this.dpiColors = colors;
    this.colorsKnown = true;
    this.soraStateDirty = true;
  }

  private async readSoraData(command: number): Promise<Uint8Array | null> {
    const sequence = this.nextSequence();
    await this.device.sendFeatureReport(KMART_REPORT_ID, kmartRequest(command, sequence));
    await sleep(READ_PAUSE_MS);
    return kmartSoraReadData(kmartPayload(await this.device.receiveFeatureReport(KMART_REPORT_ID)), command, sequence);
  }

  private buildSoraStatus(status: KmartStatus, receiver: boolean, asleep: boolean): MouseStatus {
    const enabled = this.clampedStageCount(status);
    const stage = Math.min(status.activeStage, enabled - 1);
    const dpiValues = this.dpiValues(status.sensor);
    const note = asleep
      ? "The mouse is asleep or connected by cable. Move it, or select the cable connection, to change settings."
      : this.stagesWritten
        ? "The Sora reports its DPI and polling rate when you press its DPI button, and its colours over the cable. Other values are what OpenMouse last wrote from this browser, or the vendor defaults."
        : `Press the DPI button on the mouse to read its current DPI and polling rate, and through all stages to read every one. Settings the Sora cannot report show the vendor defaults until you set them, and the first DPI change writes all four stages: the active one to your choice and the others from ${this.stages.join(", ")} DPI.`;
    return {
      brand: "Ninjutso",
      name: "Ninjutso Sora",
      ...kmartBattery(status, asleep),
      // While charging the Sora reports a fixed 100% (seen with the receiver still at 52%).
      ...(!asleep && status.chargeState === 1 ? { batteryPercent: null } : {}),
      dpi: this.stagesWritten ? this.stages[stage]! : this.reportedDpi ?? 0,
      ...(this.stagesWritten ? {
        dpiStages: this.stages.slice(0, enabled),
        activeDpiStage: stage,
        dpiStageColors: this.dpiColors.slice(0, enabled),
      } : {}),
      pollingRateHz: this.lastPollingRateHz ?? 0,
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: null,
      connectionType: receiver ? "Wireless" : "Wired",
      connectionDetail: receiver ? (asleep ? "2.4 GHz receiver (mouse asleep)" : "2.4 GHz receiver") : "USB",
      liftOffDistance: this.lastLiftOffDistance ?? SORA_DEFAULT_LIFT_OFF,
      supportedLiftOffDistances: [...KMART_M802_LIFT_OFF_LEVELS],
      debounceMs: this.lastDebounceMs ?? SORA_DEFAULT_DEBOUNCE_MS,
      sleepTimeout: this.lastSleepTimeout ?? SORA_DEFAULT_SLEEP_SECONDS,
      buttonMappings: this.getButtonMappings!(),
      buttonOptions: this.getButtonOptions!(),
      defaultButtonMappings: this.getDefaultButtonMappings!(),
      leobogMacros: this.getMacros!(),
      macroPlayback: structuredClone(this.soraPlayback),
      savedSettings: JSON.stringify(this.soraState()),
      firmware: [status.firmwareTag],
      ui: {
        family: "ninjutso-sora-v1",
        valuesVerified: false,
        hideUnsupportedPollingRates: true,
        hideProcessingCard: true,
        hideSignalCard: true,
        showAdvancedSection: true,
        defaultDisplayName: "Ninjutso Sora",
        settingsReady: !asleep,
        pollingNote: "The Sora reports its polling rate over the cable, or when you press its DPI button. Until then, the value shown is the last one written by OpenMouse.",
        ...(dpiValues ? {
          dpiStageEditor: {
            maxStages: this.maxStages,
            countEditable: true,
            minDpi: dpiValues[0]!,
            maxDpi: dpiValues[dpiValues.length - 1]!,
            stepDpi: 50,
          },
        } : {}),
        statusNote: note,
      },
    };
  }

  private async applyModelIdentity(status: KmartStatus): Promise<void> {
    this.sensor = status.sensor;
    if (status.modelTag === KMART_MODEL_DELUX_M800_PRO && !this.isM802) {
      this.isM802 = true;
      this.detectedBrand = "Delux";
      if (!this.stagesWritten) {
        this.stages = [...M802_DEFAULT_STAGES];
      }
      this.attachM802Controls();
    } else if (status.firmwareTag === KMART_MODEL_INPHIC_IN9 && !this.isIn9) {
      this.isIn9 = true;
      this.detectedBrand = "INPHIC";
      if (!this.stagesWritten) {
        this.stages = [...KMART_IN9_DEFAULT_STAGES];
      }
      this.dpiColors = [...KMART_IN9_DEFAULT_DPI_COLORS];
      this.attachIn9Controls();
    } else if (status.modelTag === KMART_MODEL_NINJUTSO_SORA && !this.isSora) {
      this.isSora = true;
      this.detectedBrand = "Ninjutso";
      if (!this.stagesWritten) this.stages = [...KMART_SORA_DEFAULT_STAGES];
      this.getDebounceOptions = () => KMART_SORA_DEBOUNCE_OPTIONS;
      this.dpiColors = [...KMART_SORA_DEFAULT_DPI_COLORS];
      this.attachStageAndTimingControls();
      this.attachColorAndButtonControls(KMART_SORA_BUTTON_ACTIONS);
      this.attachSoraMacros();
      this.restoreSettings = (saved) => this.restoreSoraSettings(saved);
      await this.openSoraRecord();
    }
  }

  /** The mouse reports no stored settings, so the last writes are kept in the browser, as for the Glorious mice. */
  private loadSoraState(): void {
    if (this.soraSaveFailed) return;
    let state: SoraState | null = null;
    try {
      state = parseSoraState(localStorage.getItem(SORA_STORAGE_KEY));
    } catch {
      // Without browser storage the values written in this session still apply.
    }
    if (!state) return;
    this.stages = state.stages;
    this.stagesWritten = state.stagesWritten;
    this.reportedDpi = state.reportedDpi;
    this.lastStageCount = state.stageCount;
    this.dpiColors = state.colors;
    this.colorsKnown = state.colorsKnown ?? false;
    this.writtenButtons = new Set(state.writtenButtons);
    this.lastPollingRateHz = state.pollingHz;
    this.lastLiftOffDistance = state.liftOff;
    this.lastDebounceMs = state.debounceMs;
    this.lastSleepTimeout = state.sleepSeconds;
    this.buttonMappings = state.buttons;
    this.soraMacros = state.macros;
    this.soraPlayback = state.playback;
  }

  /** Waits for the other connection of the same mouse, then takes over what it wrote; `run` releases the record. */
  private async openSoraRecord(): Promise<void> {
    const previous = soraRecordLock;
    soraRecordLock = new Promise((resolve) => { this.releaseSoraRecord = resolve; });
    await previous;
    this.loadSoraState();
  }

  private soraState(): SoraState {
    return {
      stages: this.stages,
      stagesWritten: this.stagesWritten,
      reportedDpi: this.reportedDpi,
      stageCount: this.lastStageCount,
      colors: this.dpiColors,
      colorsKnown: this.colorsKnown,
      pollingHz: this.lastPollingRateHz,
      liftOff: this.lastLiftOffDistance,
      debounceMs: this.lastDebounceMs,
      sleepSeconds: this.lastSleepTimeout,
      buttons: this.buttonMappings,
      writtenButtons: [...this.writtenButtons],
      macros: this.soraMacros,
      playback: this.soraPlayback,
    };
  }

  private saveSoraState(): void {
    try {
      localStorage.setItem(SORA_STORAGE_KEY, JSON.stringify(this.soraState()));
      this.soraSaveFailed = false;
    } catch {
      // Settings still reach the mouse when browser storage is unavailable.
      this.soraSaveFailed = true;
    }
  }

  private get modelName(): string {
    return this.isSora ? "Ninjutso Sora" : this.isIn9 ? "INPHIC IN9" : "Delux M800 Pro";
  }

  private get maxStages(): number {
    return this.isSora ? KMART_SORA_DEFAULT_STAGES.length : KMART_DPI_STAGE_COUNT;
  }

  /** DPI ladder for a sensor; the PAW3395 one is verified on the Sora only. */
  private dpiValues(sensor: number): readonly number[] | null {
    return sensor === KMART_SENSOR_PAW3395 && !this.isSora ? null : kmartDpiValuesForSensor(sensor);
  }

  private attachM802Controls(): void {
    this.getDebounceOptions = () => KMART_M802_DEBOUNCE_OPTIONS;
    this.attachStageAndTimingControls();
    this.attachColorAndButtonControls(KMART_M802_BUTTON_ACTIONS);
    this.setLighting = (lighting) => this.run(async () => {
      if (lighting.zone && lighting.zone !== "Mouse") {
        throw new Error(`Unknown Delux M800 Pro lighting zone "${lighting.zone}".`);
      }
      if (!lighting.mode || !(KMART_M802_LIGHTING_MODES as readonly string[]).includes(lighting.mode)) {
        throw new RangeError(`Unsupported Delux M800 Pro lighting mode "${String(lighting.mode)}".`);
      }
      const mode = lighting.mode as KmartLightingMode;
      const selectedColor = M802_LIGHTING_COLOR_MODES.includes(mode) ? lighting.color : null;
      const color = selectedColor ?? this.lightingState.color;
      const brightness = lighting.brightness ?? this.lightingState.brightness;
      const speed = lighting.speed ?? this.lightingState.speed;
      const data = kmartLightingData({ mode, color, brightness, speed });
      const trimmedColor = color.trim().toLowerCase();
      const normalizedColor = trimmedColor.startsWith("#") ? trimmedColor : `#${trimmedColor}`;
      this.requireVerifiedPath();
      await this.requireLinked();
      await this.write(KMART_COMMAND.lighting, data);
      this.lightingState = { mode, color: normalizedColor, brightness, speed };
      return this.buildM802Lighting();
    });
    this.setM802Macro = (slot: number, events: readonly KmartM802MacroEvent[]) => this.run(async () => {
      const chunks = kmartMacroChunks(slot, events);
      this.requireVerifiedPath();
      await this.requireLinked();
      for (const { chunk, data } of chunks) {
        await this.write(KMART_COMMAND.macro, data, chunk);
      }
    });
  }

  /** DPI stage colours and button mapping, shared by the M802 and the Sora. */
  private attachColorAndButtonControls(actions: typeof KMART_M802_BUTTON_ACTIONS): void {
    this.getButtonOptions = () => actions.map((entry) => entry.label);
    this.getButtonMappings = () => ({ ...this.buttonMappings });
    this.getDefaultButtonMappings = () => ({ ...KMART_M802_DEFAULT_BUTTONS });
    this.setDpiStageColor = (stage: number, color: string) => this.run(async () => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= this.maxStages) {
        throw new RangeError(`Invalid DPI stage ${stage + 1}.`);
      }
      kmartParseHexColor(color);
      const normalized = color.trim().startsWith("#") ? color.trim().toLowerCase() : `#${color.trim().toLowerCase()}`;
      this.requireVerifiedPath();
      await this.requireLinked();
      const next = [...this.dpiColors];
      next[stage] = normalized;
      await this.write(KMART_COMMAND.dpiColors, kmartDpiColorsData(next));
      this.dpiColors = next;
      this.colorsKnown = true;
      return normalized;
    });
    this.setButtonMapping = (button: string, action: string) => this.run(async () => {
      const targetButton = button as KmartM802ButtonName;
      if (!KMART_M802_BUTTON_NAMES.includes(targetButton)) throw new Error(`Unknown ${this.modelName} button "${button}".`);
      const code = this.soraMacroAction(action) ?? actions.find((entry) => entry.label === action)?.code;
      if (!code) throw new Error(`Unsupported ${this.modelName} button action "${action}".`);
      const next = { ...this.buttonMappings, [targetButton]: action };
      if (!Object.values(next).includes("Left click")) {
        throw new Error("Keep Left click on at least one button, or the mouse cannot click.");
      }
      this.requireVerifiedPath();
      await this.requireLinked();
      await this.writeButton(targetButton, action, code);
      const macroSlot = this.soraMacroSlot(action);
      if (macroSlot !== null) this.soraPlayback[macroSlot] ??= { ...SORA_DEFAULT_PLAYBACK };
      return action;
    });
    this.resetButtonMappings = () => this.run(async () => {
      this.requireVerifiedPath();
      await this.requireLinked();
      for (let index = 0; index < KMART_M802_BUTTON_NAMES.length; index += 1) {
        const name = KMART_M802_BUTTON_NAMES[index]!;
        const label = KMART_M802_DEFAULT_BUTTONS[name];
        const code = kmartM802ButtonActionCode(label)!;
        this.verifiedLeftClickButtons.delete(name);
        try {
          await this.write(KMART_COMMAND.buttons, kmartButtonMappingData(index, code));
        } catch (error) {
          // A failed write may still have landed on hardware; never keep a stale
          // "Left click" entry that could later fool the left-click safeguard.
          if (this.buttonMappings[name] === "Left click" && label !== "Left click") {
            this.buttonMappings[name] = label;
          }
          throw error;
        }
        this.buttonMappings[name] = label;
        this.writtenButtons.add(name);
        if (label === "Left click") this.verifiedLeftClickButtons.add(name);
      }
    });
  }

  private async writeButton(button: KmartM802ButtonName, action: string, code: readonly [number, number, number]): Promise<void> {
    // The mouse cannot report its stored button map; before writing a non-left-click
    // action on a fresh session, anchor a verified Left click on hardware first so
    // disabling a previously swapped button can never leave the mouse unable to click.
    const hasOtherVerifiedLeftClick = [...this.verifiedLeftClickButtons].some((name) => name !== button);
    if (action !== "Left click" && !hasOtherVerifiedLeftClick) {
      const anchor = KMART_M802_BUTTON_NAMES.find((name) => name !== button && this.buttonMappings[name] === "Left click")!;
      const anchorIndex = KMART_M802_BUTTON_NAMES.indexOf(anchor);
      const leftClickCode = kmartM802ButtonActionCode("Left click")!;
      await this.write(KMART_COMMAND.buttons, kmartButtonMappingData(anchorIndex, leftClickCode));
      this.writtenButtons.add(anchor);
      this.verifiedLeftClickButtons.add(anchor);
    }
    // If the write fails mid-flight it may still have landed, so drop any
    // prior Left-click guarantee on this button until a write succeeds.
    this.verifiedLeftClickButtons.delete(button);
    await this.write(KMART_COMMAND.buttons, kmartButtonMappingData(KMART_M802_BUTTON_NAMES.indexOf(button), code));
    if (action === "Left click") this.verifiedLeftClickButtons.add(button);
    this.buttonMappings[button] = action;
    this.writtenButtons.add(button);
  }

  /** Macro slots are addressed from 0 here and from 1 on the wire and in the "Macro N" button actions. */
  private attachSoraMacros(): void {
    this.getMacros = () => structuredClone(this.soraMacros);
    this.setMacro = (slot, name, steps) => this.run(async () => {
      if (!Number.isInteger(slot) || slot < 0 || slot >= KMART_M802_MACRO_MAX_SLOTS) {
        throw new RangeError(`The Sora has ${KMART_M802_MACRO_MAX_SLOTS} macro slots.`);
      }
      const chunks = kmartMacroChunks(slot + 1, soraMacroEvents(steps));
      await this.requireLinked();
      // After a failed upload the old macro stays: this may be the only copy left of it.
      for (const { chunk, data } of chunks) await this.write(KMART_COMMAND.macro, data, chunk);
      this.soraMacros[slot] = structuredClone({ name, steps: [...steps] });
    });
    // The playback mode is part of the button action, so buttons already on this macro are written again.
    this.setMacroPlayback = (slot, playback) => this.run(async () => {
      const code = kmartMacroPlaybackAction(slot + 1, playback);
      const action = `Macro ${slot + 1}`;
      const bound = KMART_M802_BUTTON_NAMES.filter((name) => this.buttonMappings[name] === action);
      if (bound.length > 0) await this.requireLinked();
      this.soraStateDirty = true;
      // Unknown until every button took it, as a failed write may still have landed.
      if (bound.length > 0) this.soraPlayback[slot] = null;
      for (const name of bound) await this.writeButton(name, action, code);
      this.soraPlayback[slot] = { ...playback };
    });
  }

  private async restoreSoraSettings(saved: string): Promise<void> {
    const state = parseSoraState(saved);
    if (!state) throw new Error("These are not saved Ninjutso Sora settings.");
    for (const [slot, macro] of state.macros.entries()) {
      if (macro) await this.setMacro!(slot, macro.name, macro.steps);
    }
    for (const [slot, playback] of state.playback.entries()) {
      if (playback) await this.setMacroPlayback!(slot, playback);
    }
    // Left click goes first, so swapping it to another button never leaves the mouse without one.
    const buttons = KMART_M802_BUTTON_NAMES
      .filter((name) => state.writtenButtons?.includes(name) || state.buttons[name] !== KMART_M802_DEFAULT_BUTTONS[name])
      .sort((a, b) => Number(state.buttons[b] === "Left click") - Number(state.buttons[a] === "Left click"));
    for (const name of buttons) await this.setButtonMapping!(name, state.buttons[name]);
    if (state.stagesWritten) {
      await this.run(async () => {
        const status = await this.requireLinked();
        const enabled = state.stageCount ?? this.maxStages;
        await this.writeDpiTable(state.stages, Math.min(status.activeStage, enabled - 1), enabled, status.sensor);
      });
    }
    if (state.colorsKnown) {
      await this.run(async () => {
        await this.requireLinked();
        await this.write(KMART_COMMAND.dpiColors, kmartDpiColorsData(state.colors));
        this.dpiColors = state.colors;
        this.colorsKnown = true;
      });
    }
    if (state.pollingHz !== null) await this.setPollingRate(state.pollingHz);
    if (state.liftOff !== null) await this.setLiftOffDistance!(state.liftOff);
    if (state.debounceMs !== null) await this.setDebounceTime!(state.debounceMs);
    if (state.sleepSeconds !== null) await this.setSleepTimeout!(state.sleepSeconds);
  }

  /** Slot index of a "Macro N" action on the Sora, or null for any other action. */
  private soraMacroSlot(action: string): number | null {
    const slot = this.isSora ? Number(/^Macro (\d+)$/.exec(action)?.[1] ?? 0) : 0;
    return slot >= 1 && slot <= KMART_M802_MACRO_MAX_SLOTS ? slot - 1 : null;
  }

  private soraMacroAction(action: string): readonly [number, number, number] | null {
    const slot = this.soraMacroSlot(action);
    return slot === null ? null : kmartMacroPlaybackAction(slot + 1, this.soraPlayback[slot] ?? SORA_DEFAULT_PLAYBACK);
  }

  /** DPI stages, lift-off, debounce and sleep, shared by the M802 and the Sora. */
  private attachStageAndTimingControls(): void {
    this.getSleepOptions = () => [...KMART_M802_SLEEP_OPTIONS];
    this.setDpiStageValue = (stage: number, dpi: number) => this.run(async () => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= this.maxStages) {
        throw new RangeError(`Invalid DPI stage ${stage + 1}.`);
      }
      this.requireVerifiedPath();
      const status = await this.requireLinked();
      const dpiValues = this.dpiValues(status.sensor);
      if (!dpiValues) throw new Error(`${this.detectedBrand} sensor 0x${status.sensor.toString(16)} has no verified DPI table.`);
      if (!dpiValues.includes(dpi)) throw new RangeError(`DPI ${dpi} is not supported by this mouse.`);
      const enabled = Math.max(this.clampedStageCount(status), stage + 1);
      const active = Math.min(status.activeStage, enabled - 1);
      const stages = [...this.stages];
      stages[stage] = dpi;
      await this.writeDpiTable(stages, active, enabled, status.sensor);
      return dpi;
    });
    this.setActiveDpiStage = (stage: number) => this.run(async () => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= this.maxStages) {
        throw new RangeError(`Invalid DPI stage ${stage + 1}.`);
      }
      this.requireVerifiedPath();
      const status = await this.requireLinked();
      const enabled = this.clampedStageCount(status);
      if (stage >= enabled) throw new RangeError(`DPI stage ${stage + 1} is not enabled.`);
      await this.writeDpiTable([...this.stages], stage, enabled, status.sensor);
      return stage;
    });
    this.setDpiStageCount = (count: number) => this.run(async () => {
      if (!Number.isInteger(count) || count < 1 || count > this.maxStages) {
        throw new RangeError(`${this.modelName} supports 1–${this.maxStages} DPI stages.`);
      }
      this.requireVerifiedPath();
      const status = await this.requireLinked();
      const active = Math.min(status.activeStage, count - 1);
      await this.writeDpiTable([...this.stages], active, count, status.sensor);
      return count;
    });
    this.setLiftOffDistance = (level: KmartLiftOffLevel) => this.run(async () => {
      const data = kmartLiftOffData(level);
      this.requireVerifiedPath();
      await this.requireLinked();
      // The Sora's vendor application sends a second, zero byte.
      await this.write(KMART_COMMAND.liftOff, this.isSora ? [...data, 0] : data);
      this.lastLiftOffDistance = level;
      return level;
    });
    this.setDebounceTime = (ms: number) => this.run(async () => {
      if (!this.getDebounceOptions!().includes(ms)) throw new RangeError(`Unsupported ${this.modelName} debounce time ${ms} ms.`);
      const data = kmartDebounceData(ms);
      this.requireVerifiedPath();
      await this.requireLinked();
      await this.write(KMART_COMMAND.debounce, data);
      this.lastDebounceMs = ms;
      return ms;
    });
    this.setSleepTimeout = (seconds: number) => this.run(async () => {
      const data = kmartSleepData(seconds);
      this.requireVerifiedPath();
      await this.requireLinked();
      await this.write(KMART_COMMAND.power, data);
      this.lastSleepTimeout = seconds;
      return seconds;
    });
  }

  private attachIn9Controls(): void {
    this.getButtonOptions = () => KMART_IN9_BUTTON_ACTIONS.map((entry) => entry.label);
    this.getButtonMappings = () => ({ ...this.buttonMappings });
    this.getDefaultButtonMappings = () => ({ ...KMART_M802_DEFAULT_BUTTONS });
    this.setDpiStageValue = (stage: number, dpi: number) => this.run(async () => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= KMART_DPI_STAGE_COUNT) {
        throw new RangeError(`Invalid DPI stage ${stage + 1}.`);
      }
      this.requireVerifiedPath();
      const status = await this.requireLinked();
      const dpiValues = kmartDpiValuesForSensor(status.sensor);
      if (!dpiValues) throw new Error(`INPHIC sensor 0x${status.sensor.toString(16)} has no verified DPI table.`);
      if (!dpiValues.includes(dpi)) throw new RangeError(`DPI ${dpi} is not supported by this mouse.`);
      const enabled = Math.max(this.clampedStageCount(status), stage + 1);
      const active = Math.min(status.activeStage, enabled - 1);
      const stages = [...this.stages];
      stages[stage] = dpi;
      await this.writeDpiTable(stages, active, enabled, status.sensor);
      return dpi;
    });
    this.setActiveDpiStage = (stage: number) => this.run(async () => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= KMART_DPI_STAGE_COUNT) {
        throw new RangeError(`Invalid DPI stage ${stage + 1}.`);
      }
      this.requireVerifiedPath();
      const status = await this.requireLinked();
      const enabled = this.clampedStageCount(status);
      if (stage >= enabled) throw new RangeError(`DPI stage ${stage + 1} is not enabled.`);
      await this.writeDpiTable([...this.stages], stage, enabled, status.sensor);
      return stage;
    });
    this.setDpiStageCount = (count: number) => this.run(async () => {
      if (!Number.isInteger(count) || count < 1 || count > KMART_DPI_STAGE_COUNT) {
        throw new RangeError(`INPHIC IN9 supports 1–${KMART_DPI_STAGE_COUNT} DPI stages.`);
      }
      this.requireVerifiedPath();
      const status = await this.requireLinked();
      const active = Math.min(status.activeStage, count - 1);
      await this.writeDpiTable([...this.stages], active, count, status.sensor);
      return count;
    });
    this.setDpiStageColor = (stage: number, color: string) => this.run(async () => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= KMART_DPI_STAGE_COUNT) {
        throw new RangeError(`Invalid DPI stage ${stage + 1}.`);
      }
      kmartParseHexColor(color);
      const normalized = color.trim().startsWith("#") ? color.trim().toLowerCase() : `#${color.trim().toLowerCase()}`;
      this.requireVerifiedPath();
      await this.requireLinked();
      const next = [...this.dpiColors];
      next[stage] = normalized;
      await this.write(KMART_COMMAND.dpiColors, kmartDpiColorsData(next));
      this.dpiColors = next;
      return normalized;
    });
    this.setLighting = (lighting) => this.run(async () => {
      if (lighting.zone && lighting.zone !== "Mouse") {
        throw new Error(`Unknown INPHIC IN9 lighting zone "${lighting.zone}".`);
      }
      if (!lighting.mode || !(KMART_IN9_LIGHTING_MODES as readonly string[]).includes(lighting.mode)) {
        throw new RangeError(`Unsupported INPHIC IN9 lighting mode "${String(lighting.mode)}".`);
      }
      const mode = lighting.mode as KmartIn9LightingMode;
      const selectedColor = IN9_LIGHTING_COLOR_MODES.includes(mode) ? lighting.color : null;
      const color = selectedColor ?? this.in9LightingState.color;
      const brightness = lighting.brightness ?? (mode === "Static" ? 100 : this.in9LightingState.brightness);
      const speed = lighting.speed ?? this.in9LightingState.speed;
      const data = kmartIn9LightingData({ mode, color, brightness, speed });
      const trimmedColor = color.trim().toLowerCase();
      const normalizedColor = trimmedColor.startsWith("#") ? trimmedColor : `#${trimmedColor}`;
      this.requireVerifiedPath();
      await this.requireLinked();
      await this.write(KMART_COMMAND.lighting, data);
      this.in9LightingState = { mode, color: normalizedColor, brightness, speed };
      return this.buildIn9Lighting();
    });
    this.setButtonMapping = (button: string, action: string) => this.run(async () => {
      const buttonIndex = KMART_M802_BUTTON_NAMES.indexOf(button as KmartM802ButtonName);
      if (buttonIndex < 0) throw new Error(`Unknown INPHIC IN9 button "${button}".`);
      const targetButton = button as KmartM802ButtonName;
      const code = kmartIn9ButtonActionCode(action);
      if (!code) throw new Error(`Unsupported INPHIC IN9 button action "${action}".`);
      const next = { ...this.buttonMappings, [targetButton]: action };
      if (!Object.values(next).includes("Left click")) {
        throw new Error("Keep Left click on at least one button, or the mouse cannot click.");
      }
      this.requireVerifiedPath();
      await this.requireLinked();
      const hasOtherVerifiedLeftClick = [...this.verifiedLeftClickButtons].some((name) => name !== targetButton);
      if (action !== "Left click" && !hasOtherVerifiedLeftClick) {
        const anchor = KMART_M802_BUTTON_NAMES.find((name) => name !== targetButton && next[name] === "Left click")!;
        const anchorIndex = KMART_M802_BUTTON_NAMES.indexOf(anchor);
        const leftClickCode = kmartIn9ButtonActionCode("Left click")!;
        await this.write(KMART_COMMAND.buttons, kmartButtonMappingData(anchorIndex, leftClickCode));
        this.buttonMappings[anchor] = "Left click";
        this.verifiedLeftClickButtons.add(anchor);
      }
      this.verifiedLeftClickButtons.delete(targetButton);
      await this.write(KMART_COMMAND.buttons, kmartButtonMappingData(buttonIndex, code));
      if (action === "Left click") this.verifiedLeftClickButtons.add(targetButton);
      this.buttonMappings = next;
      return action;
    });
    this.resetButtonMappings = () => this.run(async () => {
      this.requireVerifiedPath();
      await this.requireLinked();
      for (let index = 0; index < KMART_M802_BUTTON_NAMES.length; index += 1) {
        const name = KMART_M802_BUTTON_NAMES[index]!;
        const label = KMART_M802_DEFAULT_BUTTONS[name];
        const code = kmartIn9ButtonActionCode(label)!;
        this.verifiedLeftClickButtons.delete(name);
        try {
          await this.write(KMART_COMMAND.buttons, kmartButtonMappingData(index, code));
        } catch (error) {
          if (this.buttonMappings[name] === "Left click" && label !== "Left click") {
            this.buttonMappings[name] = label;
          }
          throw error;
        }
        this.buttonMappings[name] = label;
        if (label === "Left click") this.verifiedLeftClickButtons.add(name);
      }
    });
    this.setMotionWake = (enabled: boolean) => this.run(async () => {
      this.requireVerifiedPath();
      await this.requireLinked();
      await this.write(KMART_COMMAND.motionWakeup, kmartMotionWakeData(enabled));
      return enabled;
    });
    this.setLightsOffWhileMoving = (enabled: boolean) => this.run(async () => {
      this.requireVerifiedPath();
      await this.requireLinked();
      await this.write(KMART_COMMAND.power, kmartSleepData(KMART_IN9_DEFAULT_SLEEP_MINUTES * 60, enabled));
      return enabled;
    });
  }

  private buildIn9Lighting(): MouseLighting {
    return {
      zone: "Mouse",
      modes: [...KMART_IN9_LIGHTING_MODES],
      mode: this.in9LightingState.mode,
      color: this.in9LightingState.color,
      color2: null,
      colorModes: [...IN9_LIGHTING_COLOR_MODES],
      dualColorModes: [],
      reactiveModes: ["Breathing Loop", "Neon"],
      speeds: [...KMART_M802_LIGHTING_SPEEDS],
      speed: this.in9LightingState.speed,
      brightness: this.in9LightingState.brightness,
      brightnessLevels: [...KMART_M802_LIGHTING_BRIGHTNESS_LEVELS],
      writeOnly: true,
    };
  }

  private buildM802Lighting(): MouseLighting {
    return {
      zone: "Mouse",
      modes: [...KMART_M802_LIGHTING_MODES],
      mode: this.lightingState.mode,
      color: this.lightingState.color,
      color2: null,
      colorModes: [...M802_LIGHTING_COLOR_MODES],
      dualColorModes: [],
      reactiveModes: ["Breathing single", "Cycling", "Neon", "Wave"],
      speeds: [...KMART_M802_LIGHTING_SPEEDS],
      speed: this.lightingState.speed,
      brightness: this.lightingState.brightness,
      brightnessLevels: [...KMART_M802_LIGHTING_BRIGHTNESS_LEVELS],
      writeOnly: true,
    };
  }

  private clampedStageCount(status: KmartStatus): number {
    return status.enabledStageCount >= 1 && status.enabledStageCount <= this.maxStages
      ? status.enabledStageCount
      : this.isM802 ? 5 : this.isSora ? this.lastStageCount ?? this.maxStages : this.maxStages;
  }

  private async writeDpiTable(stages: number[], activeStage: number, enabled: number, sensor: number): Promise<void> {
    if (!this.dpiValues(sensor)) {
      throw new Error(`${this.detectedBrand} sensor 0x${sensor.toString(16)} has no verified DPI table.`);
    }
    // Until the layout reads back, the mouse may hold either table, so
    // neither is shown as current if this write fails part-way.
    this.stagesWritten = false;
    this.stagesUncertain = true;
    this.reportedDpi = null;
    this.stageWalk = 0;
    await this.write(KMART_COMMAND.dpiStages, kmartDpiStagesData(stages, activeStage, enabled, sensor));
    // DPI values cannot be read back, so this only catches a garbled or
    // rejected stage layout; the DPI shown afterwards is what was sent.
    const confirmed = await this.queryStatus();
    if (confirmed.activeStage !== activeStage || confirmed.enabledStageCount !== enabled) {
      throw new Error(`${this.detectedBrand} DPI-stage write did not persist.`);
    }
    this.stages = stages;
    this.stagesWritten = true;
    this.stagesUncertain = false;
  }

  /** Cable writes were verified on the Sora only; the other models stay read-only over it until tested. */
  private requireVerifiedPath(): void {
    if (!this.isSora && this.device.productId === KMART_WIRED_PRODUCT_ID) {
      throw new Error("Changes over the USB cable are not verified yet; connect through the 2.4 GHz receiver.");
    }
  }

  private async requireLinked(): Promise<KmartStatus> {
    const status = await this.queryStatus();
    // The wired PID's link byte is unverified, so only the receiver is gated on it.
    if (this.device.productId === KMART_RECEIVER_PRODUCT_ID && !status.linked) throw new Error("The mouse is asleep. Move it, then try again.");
    return status;
  }

  private async queryStatus(): Promise<KmartStatus> {
    await this.open();
    for (let attempt = 0; attempt < STATUS_ATTEMPTS; attempt += 1) {
      const sequence = this.nextSequence();
      await this.device.sendFeatureReport(KMART_REPORT_ID, kmartRequest(KMART_COMMAND.status, sequence));
      await sleep(READ_PAUSE_MS);
      const payload = kmartPayload(await this.device.receiveFeatureReport(KMART_REPORT_ID));
      // A reply that does not echo our sequence byte belongs to an earlier request.
      // An all-zero response tail (payload[4] === 0 && payload[5] === 0) is an
      // unprocessed request echo — observed on 248a:5b2f when `sequence` collides
      // with the receiver's last-seen sequence across reconnects — so advance to
      // the next sequence byte and retry.
      if (payload[3] === sequence && (payload[4] !== 0 || payload[5] !== 0)) {
        const status = kmartDecodeStatus(payload);
        if (status.enabledStageCount > 0) this.lastStageCount = status.enabledStageCount;
        return status;
      }
    }
    throw new Error("Kmart status reply did not match the request.");
  }

  private async write(command: number, data: number[], chunk = 0x01): Promise<void> {
    await this.open();
    this.soraStateDirty = this.isSora;
    try {
      await this.device.sendFeatureReport(KMART_REPORT_ID, kmartRequest(command, this.nextSequence(), data, true, chunk));
    } finally {
      // Counted afterwards, so a report that arrived while this was being sent is outdated too.
      if (command === KMART_COMMAND.dpiStages || command === KMART_COMMAND.pollingInterval) this.reportedSettingWrites += 1;
    }
    await sleep(WRITE_PAUSE_MS);
  }

  private nextSequence(): number {
    this.sequence = (this.sequence + 1) & 0xff;
    return this.sequence;
  }

  private async run<T>(action: () => Promise<T>): Promise<T> {
    const step = async () => {
      try {
        // The other connection of the same mouse may have written since.
        if (this.isSora) await this.openSoraRecord();
        return await action();
      } finally {
        // Also after a failed write, which leaves the DPI stages marked unknown.
        if (this.soraStateDirty) this.saveSoraState();
        this.soraStateDirty = false;
        this.releaseSoraRecord?.();
        this.releaseSoraRecord = null;
      }
    };
    const result = this.queue.then(step, step);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}
