import type { MouseLighting, MouseStatus } from "../mouse-types.ts";
import {
  KMART_COMMAND, KMART_DPI_STAGE_COUNT, KMART_IN9_BUTTON_ACTIONS, KMART_IN9_DEFAULT_DPI_COLORS,
  KMART_IN9_DEFAULT_SLEEP_MINUTES, KMART_IN9_DEFAULT_STAGES, KMART_IN9_LIGHTING_MODES, KMART_M802_BUTTON_ACTIONS,
  KMART_M802_BUTTON_NAMES, KMART_M802_DEBOUNCE_OPTIONS, KMART_M802_DEFAULT_BUTTONS, KMART_M802_DEFAULT_DPI_COLORS,
  KMART_M802_LIFT_OFF_LEVELS, KMART_M802_LIGHTING_BRIGHTNESS_LEVELS, KMART_M802_LIGHTING_MODES,
  KMART_M802_LIGHTING_SPEEDS, KMART_M802_SLEEP_OPTIONS, KMART_MODEL_DELUX_M800_PRO, KMART_MODEL_INPHIC_IN9,
  KMART_PMW3325_DPI_VALUES, KMART_POLLING_RATES, KMART_PRODUCT_IDS, KMART_RECEIVER_PRODUCT_ID, KMART_REPORT_ID,
  KMART_SENSOR_PMW3325, KMART_USAGE, KMART_USAGE_PAGE, KMART_VENDOR_ID, KMART_WIRED_PRODUCT_ID,
  kmartButtonMappingData, kmartDebounceData, kmartDecodeStatus, kmartDpiColorsData, kmartDpiStagesData,
  kmartDpiValuesForSensor, kmartIn9ButtonActionCode, kmartIn9LightingData, kmartLiftOffData, kmartLightingData,
  kmartM802ButtonActionCode, kmartMacroChunks, kmartMotionWakeData, kmartParseHexColor, kmartPayload,
  kmartPollingInterval, kmartRequest, kmartSleepData,
  type KmartIn9LightingMode, type KmartLiftOffLevel, type KmartLightingMode, type KmartM802ButtonName,
  type KmartM802MacroEvent, type KmartStatus,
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
const IN9_LIGHTING_COLOR_MODES: readonly KmartIn9LightingMode[] = ["Static"];

function hasControlCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some((collection) =>
    (collection.usagePage === KMART_USAGE_PAGE && collection.usage === KMART_USAGE
      && collection.featureReports.some((report) => report.reportId === KMART_REPORT_ID))
    || hasControlCollection(collection.children));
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
 *
 * All three models share the USB IDs, receiver product string, and 32-byte
 * report-0x0c framing, so the client reads the status reply's model signature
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
  private detectedBrand: "Kmart" | "Delux" | "INPHIC" = "Kmart";
  private isM802 = false;
  private isIn9 = false;
  private sensor = KMART_SENSOR_PMW3325;
  private lastPollingRateHz: number | null = null;
  private lastLiftOffDistance: KmartLiftOffLevel | null = null;
  private lastDebounceMs: number | null = null;
  private lastSleepTimeout: number | null = null;
  private dpiColors: string[] = [...KMART_M802_DEFAULT_DPI_COLORS];
  private buttonMappings: Record<KmartM802ButtonName, string> = { ...KMART_M802_DEFAULT_BUTTONS };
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

  deviceBrand(): "Kmart" | "Delux" | "INPHIC" { return this.detectedBrand; }

  get pollIntervalMs(): number { return 30_000; }

  getDpiOptions(): number[] {
    return [...(kmartDpiValuesForSensor(this.sensor) ?? KMART_PMW3325_DPI_VALUES)];
  }

  getSupportedPollingRates(): number[] { return [...KMART_POLLING_RATES]; }

  async open(): Promise<void> {
    if (!KmartHidClient.isSupported(this.device)) throw new Error("Kmart configuration collection is unavailable.");
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    await this.run(async () => { if (this.device.opened) await this.device.close(); });
  }
  async startNotifications(_onChange?: () => void): Promise<boolean> { return false; }

  async readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      const status = await this.queryStatus();
      this.applyModelIdentity(status);
      const receiver = this.device.productId === KMART_RECEIVER_PRODUCT_ID;
      const asleep = receiver && !status.linked;

      if (this.isM802) {
        return this.buildM802Status(status, receiver, asleep);
      }
      if (this.isIn9) {
        return this.buildIn9Status(status, receiver, asleep);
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
      this.requireVerifiedPath();
      const status = await this.requireLinked();
      this.applyModelIdentity(status);
      const dpiValues = kmartDpiValuesForSensor(status.sensor);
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
      this.requireVerifiedPath();
      const before = await this.requireLinked();
      this.applyModelIdentity(before);
      await this.write(KMART_COMMAND.pollingInterval, [interval]);
      const confirmed = await this.queryStatus();
      if (this.isM802 || this.isIn9) {
        if (!confirmed.linked) {
          throw new Error(`${this.isIn9 ? "INPHIC IN9" : "Delux M800 Pro"} disconnected while setting polling rate.`);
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

  private applyModelIdentity(status: KmartStatus): void {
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
    }
  }

  private attachM802Controls(): void {
    this.getDebounceOptions = () => KMART_M802_DEBOUNCE_OPTIONS;
    this.getSleepOptions = () => [...KMART_M802_SLEEP_OPTIONS];
    this.getButtonOptions = () => KMART_M802_BUTTON_ACTIONS.map((entry) => entry.label);
    this.getButtonMappings = () => ({ ...this.buttonMappings });
    this.getDefaultButtonMappings = () => ({ ...KMART_M802_DEFAULT_BUTTONS });
    this.setDpiStageValue = (stage: number, dpi: number) => this.run(async () => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= KMART_DPI_STAGE_COUNT) {
        throw new RangeError(`Invalid DPI stage ${stage + 1}.`);
      }
      this.requireVerifiedPath();
      const status = await this.requireLinked();
      const dpiValues = kmartDpiValuesForSensor(status.sensor);
      if (!dpiValues) throw new Error(`Delux sensor 0x${status.sensor.toString(16)} has no verified DPI table.`);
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
        throw new RangeError(`Delux M800 Pro supports 1–${KMART_DPI_STAGE_COUNT} DPI stages.`);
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
      await this.write(KMART_COMMAND.liftOff, data);
      this.lastLiftOffDistance = level;
      return level;
    });
    this.setDebounceTime = (ms: number) => this.run(async () => {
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
    this.setButtonMapping = (button: string, action: string) => this.run(async () => {
      const buttonIndex = KMART_M802_BUTTON_NAMES.indexOf(button as KmartM802ButtonName);
      if (buttonIndex < 0) throw new Error(`Unknown Delux M800 Pro button "${button}".`);
      const targetButton = button as KmartM802ButtonName;
      const code = kmartM802ButtonActionCode(action);
      if (!code) throw new Error(`Unsupported Delux M800 Pro button action "${action}".`);
      const next = { ...this.buttonMappings, [targetButton]: action };
      if (!Object.values(next).includes("Left click")) {
        throw new Error("Keep Left click on at least one button, or the mouse cannot click.");
      }
      this.requireVerifiedPath();
      await this.requireLinked();
      // The mouse cannot report its stored button map; before writing a non-left-click
      // action on a fresh session, anchor a verified Left click on hardware first so
      // disabling a previously swapped button can never leave the mouse unable to click.
      const hasOtherVerifiedLeftClick = [...this.verifiedLeftClickButtons].some((name) => name !== targetButton);
      if (action !== "Left click" && !hasOtherVerifiedLeftClick) {
        const anchor = KMART_M802_BUTTON_NAMES.find((name) => name !== targetButton && next[name] === "Left click")!;
        const anchorIndex = KMART_M802_BUTTON_NAMES.indexOf(anchor);
        const leftClickCode = kmartM802ButtonActionCode("Left click")!;
        await this.write(KMART_COMMAND.buttons, kmartButtonMappingData(anchorIndex, leftClickCode));
        this.buttonMappings[anchor] = "Left click";
        this.verifiedLeftClickButtons.add(anchor);
      }
      // If the write fails mid-flight it may still have landed, so drop any
      // prior Left-click guarantee on this button until a write succeeds.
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
        if (label === "Left click") this.verifiedLeftClickButtons.add(name);
      }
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
    return status.enabledStageCount >= 1 && status.enabledStageCount <= KMART_DPI_STAGE_COUNT
      ? status.enabledStageCount
      : (this.isM802 ? 5 : KMART_DPI_STAGE_COUNT);
  }

  private async writeDpiTable(stages: number[], activeStage: number, enabled: number, sensor: number): Promise<void> {
    if (!kmartDpiValuesForSensor(sensor)) {
      throw new Error(`${this.detectedBrand} sensor 0x${sensor.toString(16)} has no verified DPI table.`);
    }
    // Until the layout reads back, the mouse may hold either table, so
    // neither is shown as current if this write fails part-way.
    this.stagesWritten = false;
    this.stagesUncertain = true;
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

  /** Writes were verified through the receiver only; the cable stays read-only until tested. */
  private requireVerifiedPath(): void {
    if (this.device.productId === KMART_WIRED_PRODUCT_ID) {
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
        return kmartDecodeStatus(payload);
      }
    }
    throw new Error("Kmart status reply did not match the request.");
  }

  private async write(command: number, data: number[], chunk = 0x01): Promise<void> {
    await this.open();
    await this.device.sendFeatureReport(KMART_REPORT_ID, kmartRequest(command, this.nextSequence(), data, true, chunk));
    await sleep(WRITE_PAUSE_MS);
  }

  private nextSequence(): number {
    this.sequence = (this.sequence + 1) & 0xff;
    return this.sequence;
  }

  private async run<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}
