import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.js";
import type { HuaweiButton, HuaweiButtonAssignment, HuaweiDeviceInfo, HuaweiLighting, HuaweiMouseFunction, HuaweiStoreGroups } from "@openmouse/protocol/huawei";
import {
  HUAWEI_BUTTONS,
  HUAWEI_BUTTON_ACTIONS,
  HUAWEI_BRIGHTNESS_MAX,
  HUAWEI_DEFAULT_FUNCTIONS,
  HUAWEI_FACTORY_STATE,
  HUAWEI_DEVICES,
  HUAWEI_DPI_MAX,
  HUAWEI_DPI_MIN,
  HUAWEI_DPI_STAGE_COUNT,
  HUAWEI_DPI_STEP,
  HUAWEI_EFFECTS,
  HUAWEI_LIGHTING_ENABLED_BITS,
  HUAWEI_MOUSE_FUNCTIONS,
  HUAWEI_OUTLINE_BITS,
  HUAWEI_POLLING_RATES,
  HUAWEI_BLUETOOTH_NAME,
  HUAWEI_BLUETOOTH_PRODUCT_ID,
  HUAWEI_PRODUCT_IDS,
  HUAWEI_REPORT_DATA_SIZE,
  HUAWEI_SPEED_MAX,
  HUAWEI_VENDOR_ID,
  huaweiAssignmentLabel,
  huaweiBatteryRequest,
  huaweiButtonParametersRequest,
  huaweiButtonsRequest,
  huaweiCheckWrite,
  huaweiDecodeBattery,
  huaweiDecodeButtons,
  huaweiDecodeDeviceInfo,
  huaweiDecodeLighting,
  huaweiDeviceInfoRequest,
  huaweiFactoryResetRequest,
  huaweiHexToRgb,
  huaweiIsReplyTo,
  huaweiLightingRequest,
  huaweiOutlineEnabled,
  huaweiResetButtonRequest,
  huaweiRgbToHex,
  huaweiSelectDpiStageRequest,
  huaweiStoreRequest,
  huaweiWriteButtonRequest,
  huaweiWriteDpiRequest,
  huaweiWriteLightingRequest,
  huaweiWritePollingRequest,
} from "@openmouse/protocol/huawei";

const RESPONSE_TIMEOUT_MS = 1_500;

const MOUSE_ZONE = "Mouse";
const OUTLINE_ZONE = "Outline";

const LIGHTING_MODES: readonly MouseLightingMode[] = ["Off", "Static", "Breathing dual", "Spectrum", "Wave", "Single color flow", "Cycling", "Reactive"];
const COLOR_MODES: readonly MouseLightingMode[] = ["Static", "Breathing dual", "Wave", "Single color flow", "Reactive"];
// Colour 1 lights the wheel, colour 2 the front strip.
const DUAL_COLOR_MODES = COLOR_MODES;
const SPEED_MODES: readonly MouseLightingMode[] = ["Breathing dual", "Spectrum", "Wave", "Single color flow", "Cycling", "Reactive"];
// Shown as 1 to 5 like the vendor app; the mouse stores 0 to 4.
const SPEEDS = Array.from({ length: HUAWEI_SPEED_MAX + 1 }, (_, index) => index + 1);
const BRIGHTNESS_LEVELS = Array.from({ length: 10 }, (_, index) => (index + 1) * 10);
const DEFAULT_BRIGHTNESS = HUAWEI_BRIGHTNESS_MAX;
const DEFAULT_SPEED = 3;

function modeFromWire(lighting: HuaweiLighting): MouseLightingMode | null {
  switch (lighting.effect) {
    case HUAWEI_EFFECTS.OFF: return "Off";
    case HUAWEI_EFFECTS.STATIC: return "Static";
    case HUAWEI_EFFECTS.BREATHING: return "Breathing dual";
    case HUAWEI_EFFECTS.COLORFUL: return "Spectrum";
    case HUAWEI_EFFECTS.WAVE: return lighting.singleColor ? "Single color flow" : "Wave";
    case HUAWEI_EFFECTS.COLORFUL_LOOP: return "Cycling";
    case HUAWEI_EFFECTS.TRIGGER: return "Reactive";
    default: return null;
  }
}

function effectFromMode(mode: MouseLightingMode): { effect: number; singleColor: boolean } {
  switch (mode) {
    case "Off": return { effect: HUAWEI_EFFECTS.OFF, singleColor: false };
    case "Static": return { effect: HUAWEI_EFFECTS.STATIC, singleColor: false };
    case "Breathing dual": return { effect: HUAWEI_EFFECTS.BREATHING, singleColor: false };
    case "Spectrum": return { effect: HUAWEI_EFFECTS.COLORFUL, singleColor: false };
    case "Wave": return { effect: HUAWEI_EFFECTS.WAVE, singleColor: false };
    case "Single color flow": return { effect: HUAWEI_EFFECTS.WAVE, singleColor: true };
    case "Cycling": return { effect: HUAWEI_EFFECTS.COLORFUL_LOOP, singleColor: false };
    case "Reactive": return { effect: HUAWEI_EFFECTS.TRIGGER, singleColor: false };
    default: throw new Error(`The HUAWEI Wireless Mouse GT has no ${mode} effect.`);
  }
}

// Keeps flag bits the vendor app would drop (a factory mouse reads 0x77).
function lightingFlags(current: number, outline: boolean): number {
  return (current & ~HUAWEI_OUTLINE_BITS) | HUAWEI_LIGHTING_ENABLED_BITS | (outline ? HUAWEI_OUTLINE_BITS : 0);
}

function copyDataView(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
}

function findCollection(collections: readonly HIDCollectionInfo[], usagePage: number, usage: number): HIDCollectionInfo | null {
  for (const collection of collections) {
    if (collection.usagePage === usagePage && collection.usage === usage) return collection;
    const child = findCollection(collection.children ?? [], usagePage, usage);
    if (child) return child;
  }
  return null;
}

// 64 bytes on the cable, 20 over Bluetooth.
function outputDataSize(collection: HIDCollectionInfo | null, reportId: number): number {
  const report = collection?.outputReports?.find((candidate) => candidate.reportId === reportId) ?? collection?.outputReports?.[0];
  const bits = (report?.items ?? []).reduce((sum, item) => sum + (item.reportSize ?? 0) * (item.reportCount ?? 0), 0);
  const bytes = Math.ceil(bits / 8);
  return bytes > 0 ? bytes : HUAWEI_REPORT_DATA_SIZE;
}

export class HuaweiHidClient {
  readonly device: HIDDevice;

  private queue: Promise<unknown> = Promise.resolve();
  // Whole read-modify-write operations, so concurrent changes cannot overwrite each other.
  private operations: Promise<unknown> = Promise.resolve();
  // Lets an effect switched on from Off reuse the previous colours.
  private lastLighting: HuaweiLighting | null = null;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  // Linux shows the Bluetooth mouse with IDs 0:0.
  private static productIdOf(device: HIDDevice): number | null {
    if (device.vendorId === HUAWEI_VENDOR_ID && HUAWEI_PRODUCT_IDS.has(device.productId)) return device.productId;
    if (device.vendorId === 0 && device.productId === 0 && device.productName?.trim() === HUAWEI_BLUETOOTH_NAME) {
      return HUAWEI_BLUETOOTH_PRODUCT_ID;
    }
    return null;
  }

  static isSupported(device: HIDDevice): boolean {
    const productId = HuaweiHidClient.productIdOf(device);
    if (productId === null) return false;
    const definition = HUAWEI_DEVICES.get(productId)!;
    const collection = findCollection(device.collections ?? [], definition.usagePage, definition.usage);
    return collection !== null && (collection.outputReports?.length ?? 0) > 0;
  }

  private get productId(): number {
    return HuaweiHidClient.productIdOf(this.device) ?? this.device.productId;
  }

  private get definition() {
    return HUAWEI_DEVICES.get(this.productId)!;
  }

  private get reportId(): number {
    return this.definition.reportId;
  }

  private get label(): string {
    return `HUAWEI ${this.definition.name}`;
  }

  private get bluetooth(): boolean {
    return this.definition.link === "bluetooth";
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close();
  }

  getDpiOptions(): number[] {
    const values: number[] = [];
    for (let dpi = HUAWEI_DPI_MIN; dpi <= HUAWEI_DPI_MAX; dpi += HUAWEI_DPI_STEP) values.push(dpi);
    return values;
  }

  getSupportedPollingRates(): number[] {
    return this.bluetooth ? [] : [...HUAWEI_POLLING_RATES].sort((a, b) => a - b);
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const started = this.queue.then(task, task);
    this.queue = started.catch(() => undefined);
    return started;
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const started = this.operations.then(task, task);
    this.operations = started.catch(() => undefined);
    return started;
  }

  private exchange(request: Uint8Array): Promise<Uint8Array> {
    return this.run(async () => {
      await this.open();
      const collection = findCollection(this.device.collections ?? [], this.definition.usagePage, this.definition.usage);
      const size = outputDataSize(collection, this.reportId);
      const payload = new Uint8Array(size);
      payload.set(request.subarray(1, 1 + size));
      return new Promise<Uint8Array>((resolve, reject) => {
        const cleanup = (): void => {
          clearTimeout(timer);
          this.device.removeEventListener("inputreport", listener);
        };
        const listener = (event: HIDInputReportEvent): void => {
          if (event.reportId !== this.reportId) return;
          const data = copyDataView(event.data);
          const reply = new Uint8Array(data.length + 1);
          reply[0] = event.reportId;
          reply.set(data, 1);
          if (!huaweiIsReplyTo(request, reply)) return;
          cleanup();
          resolve(reply);
        };
        const timer = setTimeout(() => {
          this.device.removeEventListener("inputreport", listener);
          reject(new Error(`${this.label} did not answer command 0x${request[2].toString(16).padStart(2, "0")}.`));
        }, RESPONSE_TIMEOUT_MS);
        this.device.addEventListener("inputreport", listener);
        this.device.sendReport(this.reportId, payload).catch((error: unknown) => {
          cleanup();
          reject(error);
        });
      });
    });
  }

  private async write(request: Uint8Array): Promise<void> {
    huaweiCheckWrite(await this.exchange(request));
  }

  private async store(groups: HuaweiStoreGroups): Promise<void> {
    await this.write(huaweiStoreRequest(this.reportId, this.productId, groups));
  }

  async readDeviceInfo(): Promise<HuaweiDeviceInfo> {
    return huaweiDecodeDeviceInfo(await this.exchange(huaweiDeviceInfoRequest(this.reportId)), this.definition.connectionType);
  }

  async readBattery(): Promise<number | null> {
    return huaweiDecodeBattery(await this.exchange(huaweiBatteryRequest(this.reportId)));
  }

  private async readRawLighting(): Promise<HuaweiLighting> {
    const lighting = huaweiDecodeLighting(await this.exchange(huaweiLightingRequest(this.reportId)));
    if (lighting.effect !== HUAWEI_EFFECTS.OFF) this.lastLighting = lighting;
    return lighting;
  }

  async readButtonAssignments(): Promise<HuaweiButtonAssignment[]> {
    const buttons = await this.exchange(huaweiButtonsRequest(this.reportId));
    const parameters = await this.exchange(huaweiButtonParametersRequest(this.reportId)).catch(() => null);
    return huaweiDecodeButtons(buttons, parameters);
  }

  private lightingZones(raw: HuaweiLighting): MouseLighting[] {
    const mode = modeFromWire(raw);
    const brightness = raw.effect === HUAWEI_EFFECTS.OFF ? null : raw.brightness;
    const brightnessLevels = brightness !== null && !BRIGHTNESS_LEVELS.includes(brightness)
      ? [...BRIGHTNESS_LEVELS, brightness].sort((a, b) => a - b)
      : BRIGHTNESS_LEVELS;
    const outline = huaweiOutlineEnabled(raw.flags, this.definition.connectionType);
    return [
      {
        zone: MOUSE_ZONE,
        modes: LIGHTING_MODES,
        mode,
        color: huaweiRgbToHex(raw.color1),
        color2: huaweiRgbToHex(raw.color2),
        colorModes: COLOR_MODES,
        dualColorModes: DUAL_COLOR_MODES,
        reactiveModes: SPEED_MODES,
        speeds: SPEEDS,
        speed: raw.effect === HUAWEI_EFFECTS.OFF ? null : Math.min(raw.speed, HUAWEI_SPEED_MAX) + 1,
        brightness,
        brightnessLevels,
        brightnessModes: LIGHTING_MODES.filter((candidate) => candidate !== "Off"),
      },
      {
        zone: OUTLINE_ZONE,
        modes: ["Off", "Static"],
        mode: outline ? "Static" : "Off",
        color: null,
        color2: null,
        colorModes: [],
        dualColorModes: [],
        reactiveModes: [],
        speeds: [],
        speed: null,
      },
    ];
  }

  async readLighting(): Promise<MouseLighting[]> {
    return this.lightingZones(await this.readRawLighting());
  }

  setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    return this.serialized(() => this.writeLighting(lighting));
  }

  private async writeLighting(lighting: MouseLighting): Promise<MouseLighting> {
    if (!lighting.mode) throw new Error("Choose a lighting effect first.");
    const current = await this.readRawLighting();
    const outlineOn = huaweiOutlineEnabled(current.flags, this.definition.connectionType);
    let next: HuaweiLighting;
    if (lighting.zone === OUTLINE_ZONE) {
      const enable = lighting.mode !== "Off";
      next = { ...current, flags: lightingFlags(current.flags, enable) };
    } else if (lighting.zone === MOUSE_ZONE) {
      const { effect, singleColor } = effectFromMode(lighting.mode);
      const base = current.effect === HUAWEI_EFFECTS.OFF && this.lastLighting ? this.lastLighting : current;
      const color1 = huaweiHexToRgb(lighting.color ?? huaweiRgbToHex(base.color1));
      const color2 = huaweiHexToRgb(lighting.color2 ?? huaweiRgbToHex(base.color2));
      const speed = lighting.speed ?? (base.effect === HUAWEI_EFFECTS.OFF ? DEFAULT_SPEED : base.speed + 1);
      const brightness = lighting.brightness ?? (base.effect === HUAWEI_EFFECTS.OFF ? DEFAULT_BRIGHTNESS : base.brightness);
      next = {
        effect,
        singleColor,
        brightness: Math.max(0, Math.min(HUAWEI_BRIGHTNESS_MAX, Math.round(brightness))),
        speed: Math.max(0, Math.min(HUAWEI_SPEED_MAX, Math.round(speed) - 1)),
        color1,
        color2,
        color3: current.color3,
        flags: lightingFlags(current.flags, outlineOn),
      };
    } else {
      throw new Error(`Unknown ${this.label} lighting zone: ${lighting.zone}`);
    }
    await this.write(huaweiWriteLightingRequest(this.reportId, next));
    await this.store({ lighting: true });
    const zones = this.lightingZones(await this.readRawLighting());
    return zones.find((zone) => zone.zone === lighting.zone) ?? zones[0];
  }

  async readStatus(): Promise<MouseStatus> {
    const definition = this.definition;
    const bluetooth = this.bluetooth;
    const info = await this.readDeviceInfo().catch(() => null);

    const base = {
      brand: "HUAWEI" as const,
      name: definition.name,
      batteryState: "Unknown" as const,
      activeProfile: null,
      connectionType: bluetooth ? "Wireless" as const : "Wired" as const,
      connectionDetail: bluetooth ? "Bluetooth" : "USB cable",
      liftOffDistance: null,
    };

    if (!info) {
      return {
        ...base,
        ui: {
          family: "huawei",
          settingsReady: false,
          defaultDisplayName: `HUAWEI ${definition.name}`,
          statusNote: bluetooth
            ? "The mouse did not answer over Bluetooth. Move it to wake it, then reconnect."
            : "The mouse did not answer its settings request.",
        },
        batteryPercent: null,
        dpi: 0,
        pollingRateHz: 0,
        firmware: [],
      };
    }

    const battery = await this.readBattery().catch(() => null);
    const lightingZones = await this.readLighting().catch(() => null);
    const assignments = await this.readButtonAssignments().catch(() => null);
    const activeStage = Math.min(info.activeDpiStage, HUAWEI_DPI_STAGE_COUNT - 1);
    // Over Bluetooth the link sets the rate.
    const pollingRateHz = bluetooth ? 0 : info.pollingRateHz ?? 0;

    const status: MouseStatus = {
      ...base,
      ui: {
        family: "huawei",
        settingsReady: true,
        valuesVerified: true,
        defaultDisplayName: `HUAWEI ${definition.name}`,
        forceShowBattery: true,
        hideUnsupportedPollingRates: true,
        hidePollingCard: bluetooth,
        hideProcessingCard: true,
        hideSignalCard: true,
        hideSleepCard: true,
        hideSingleDpi: true,
        separateLightingZones: true,
        dpiStageEditor: {
          maxStages: HUAWEI_DPI_STAGE_COUNT,
          countEditable: false,
          minDpi: HUAWEI_DPI_MIN,
          maxDpi: HUAWEI_DPI_MAX,
          stepDpi: HUAWEI_DPI_STEP,
        },
        statusNote: definition.verified
          ? undefined
          : "HUAWEI support for this connection is built from the vendor app and has not been tested on hardware yet. Every change is read back.",
      },
      batteryPercent: battery,
      dpi: info.dpiStages[activeStage],
      dpiStages: info.dpiStages,
      activeDpiStage: activeStage,
      pollingRateHz,
      supportedPollingRates: this.getSupportedPollingRates(),
      firmware: info.firmware,
    };
    if (lightingZones) {
      status.lighting = lightingZones[0];
      status.lightingZones = lightingZones;
    }
    if (assignments) {
      status.buttonMappings = Object.fromEntries(
        HUAWEI_BUTTONS.map((button, index) => [button, huaweiAssignmentLabel(button, assignments[index])]),
      );
      status.buttonOptions = Object.keys(HUAWEI_MOUSE_FUNCTIONS);
      status.defaultButtonMappings = { ...HUAWEI_DEFAULT_FUNCTIONS };
      const fixed = HUAWEI_BUTTONS.filter((button, index) => !(huaweiAssignmentLabel(button, assignments[index]) in HUAWEI_MOUSE_FUNCTIONS));
      if (fixed.length > 0) status.fixedButtons = fixed;
    }
    return status;
  }

  setDpi(dpi: number): Promise<number> {
    return this.serialized(async () => {
      const { activeDpiStage } = await this.readDeviceInfo();
      await this.writeDpiStage(Math.min(activeDpiStage, HUAWEI_DPI_STAGE_COUNT - 1), dpi);
      return dpi;
    });
  }

  setDpiStageValue(stage: number, dpi: number): Promise<number[]> {
    return this.serialized(() => this.writeDpiStage(stage, dpi));
  }

  private async writeDpiStage(stage: number, dpi: number): Promise<number[]> {
    if (!Number.isInteger(stage) || stage < 0 || stage >= HUAWEI_DPI_STAGE_COUNT) {
      throw new RangeError(`${this.label} has DPI stages 1 to ${HUAWEI_DPI_STAGE_COUNT}.`);
    }
    const current = await this.readDeviceInfo();
    const stages = [...current.dpiStages];
    stages[stage] = dpi;
    await this.write(huaweiWriteDpiRequest(this.reportId, Math.min(current.activeDpiStage, HUAWEI_DPI_STAGE_COUNT - 1), stages));
    await this.store({ settings: true });
    const confirmed = await this.readDeviceInfo();
    if (confirmed.dpiStages[stage] !== dpi) {
      throw new Error(`${this.label} kept ${confirmed.dpiStages[stage]} DPI on stage ${stage + 1} instead of ${dpi} DPI.`);
    }
    return confirmed.dpiStages;
  }

  setActiveDpiStage(stage: number): Promise<number> {
    return this.serialized(async () => {
      await this.write(huaweiSelectDpiStageRequest(this.reportId, stage));
      await this.store({ settings: true });
      const confirmed = await this.readDeviceInfo();
      if (confirmed.activeDpiStage !== stage) {
        throw new Error(`${this.label} stayed on DPI stage ${confirmed.activeDpiStage + 1} instead of ${stage + 1}.`);
      }
      return stage;
    });
  }

  setPollingRate(rate: number): Promise<number> {
    return this.serialized(async () => {
      if (this.bluetooth) throw new Error(`Over Bluetooth the ${this.label} has no polling rate setting. Connect the cable to change it.`);
      await this.write(huaweiWritePollingRequest(this.reportId, rate));
      await this.store({ settings: true });
      const confirmed = await this.readDeviceInfo();
      if (confirmed.pollingRateHz !== rate) {
        throw new Error(`${this.label} kept ${confirmed.pollingRateHz ?? "an unknown rate"} Hz instead of ${rate} Hz.`);
      }
      return rate;
    });
  }

  /**
   * Reads every button back and throws for one that does not do what is expected.
   * Over Bluetooth the reply ends before the DPI buttons' parameters, so a mouse
   * function there cannot be checked and is skipped.
   */
  private async verifyButtons(expected: Partial<Record<HuaweiButton, HuaweiMouseFunction>>): Promise<void> {
    const assignments = await this.readButtonAssignments();
    HUAWEI_BUTTONS.forEach((button, index) => {
      const want = expected[button];
      const assignment = assignments[index];
      if (!want || (assignment.action === HUAWEI_BUTTON_ACTIONS.MOUSE && !assignment.parameters)) return;
      const got = huaweiAssignmentLabel(button, assignment);
      if (got !== want) throw new Error(`${this.label} kept ${button} on ${got} instead of ${want}.`);
    });
  }

  private async verifyFactoryState(): Promise<void> {
    const factory = HUAWEI_FACTORY_STATE;
    const info = await this.readDeviceInfo();
    const lighting = await this.readRawLighting();
    const color = factory.color.join();
    const kept = [
      info.dpiStages.join() !== factory.dpiStages.join() && "DPI stages",
      info.activeDpiStage !== factory.activeDpiStage && "DPI stage",
      !this.bluetooth && info.pollingRateHz !== factory.pollingRateHz && "polling rate",
      (lighting.effect !== factory.effect || lighting.brightness !== factory.brightness || lighting.speed !== factory.speed ||
        lighting.color1.join() !== color || lighting.color2.join() !== color) && "lighting",
      huaweiOutlineEnabled(lighting.flags, this.definition.connectionType) !== factory.outline && "outline",
    ].filter(Boolean);
    if (kept.length) throw new Error(`${this.label} kept its ${kept.join(", ")} after the factory reset.`);
  }

  setButtonMapping(button: string, action: string): Promise<void> {
    return this.serialized(async () => {
      if (!(HUAWEI_BUTTONS as readonly string[]).includes(button)) throw new Error(`Unknown ${this.label} button: ${button}`);
      if (!(action in HUAWEI_MOUSE_FUNCTIONS)) throw new Error(`Unknown ${this.label} button action: ${action}`);
      await this.write(huaweiWriteButtonRequest(this.reportId, button as HuaweiButton, action as HuaweiMouseFunction));
      await this.store({ buttons: true });
      await this.verifyButtons({ [button]: action as HuaweiMouseFunction });
    });
  }

  resetButtonMappings(): Promise<void> {
    return this.serialized(async () => {
      for (const button of HUAWEI_BUTTONS) {
        await this.write(huaweiResetButtonRequest(this.reportId, button));
      }
      await this.store({ buttons: true });
      await this.verifyButtons(HUAWEI_DEFAULT_FUNCTIONS);
    });
  }

  resetButtonMap(): Promise<void> {
    return this.resetButtonMappings();
  }

  // Only the buttons are checked: the factory DPI and lighting values are not confirmed on hardware.
  resetProfile(): Promise<void> {
    return this.serialized(async () => {
      await this.write(huaweiFactoryResetRequest(this.reportId));
      this.lastLighting = null;
      await this.verifyButtons(HUAWEI_DEFAULT_FUNCTIONS);
      await this.verifyFactoryState();
    });
  }
}
