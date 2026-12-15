import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.js";
import {
  HYPERX_UNIVERSAL_ANGLE_TUNE_MAX,
  HYPERX_UNIVERSAL_ANGLE_TUNE_MIN,
  HYPERX_UNIVERSAL_BATTERY_ALERT_MAX,
  HYPERX_UNIVERSAL_BATTERY_ALERT_MIN,
  HYPERX_UNIVERSAL_BRIGHTNESS_LEVELS,
  HYPERX_UNIVERSAL_BUTTON_NAMES,
  HYPERX_UNIVERSAL_BUTTON_OPTIONS,
  HYPERX_UNIVERSAL_CMD,
  HYPERX_UNIVERSAL_DEFAULT_BUTTON_MAPPINGS,
  HYPERX_UNIVERSAL_LIGHTING_SPEEDS,
  HYPERX_UNIVERSAL_LIVE_SLOT,
  HYPERX_UNIVERSAL_ONBOARD_SLOT,
  HYPERX_UNIVERSAL_PRODUCTS,
  HYPERX_UNIVERSAL_VENDOR_ID,
  hyperxUniversalBrightnessRawToPercent,
  hyperxUniversalDecodeBattery,
  hyperxUniversalDecodeBrightness,
  hyperxUniversalDecodeButtonMappings,
  hyperxUniversalDecodeConnection,
  hyperxUniversalDecodeDeviceInfo,
  hyperxUniversalDecodeDpiTable,
  hyperxUniversalDecodeKeyPage,
  hyperxUniversalDecodeKeyPageCount,
  hyperxUniversalDecodeLighting,
  hyperxUniversalDecodeSensor,
  hyperxUniversalDurationToSpeed,
  hyperxUniversalEncodeBatteryAlert,
  hyperxUniversalEncodeBrightness,
  hyperxUniversalEncodeCommand,
  hyperxUniversalEncodeDpiTable,
  hyperxUniversalEncodeKeyAssignments,
  hyperxUniversalEncodeKeyPageQuery,
  hyperxUniversalEncodeKeyPagesQuery,
  hyperxUniversalEncodeKeyReset,
  hyperxUniversalEncodeLighting,
  hyperxUniversalEncodeProfileQuery,
  hyperxUniversalEncodeSensor,
  hyperxUniversalFormatHexColor,
  hyperxUniversalIsReply,
  hyperxUniversalLabelToKeyEntry,
  hyperxUniversalMatchAck,
  hyperxUniversalParseHexColor,
  hyperxUniversalPercentToBrightnessRaw,
  hyperxUniversalSpeedToDuration,
  type HyperXUniversalButtonName,
  type HyperXUniversalCommand,
  type HyperXUniversalDpiStage,
  type HyperXUniversalDpiTable,
  type HyperXUniversalKeyEntry,
  type HyperXUniversalLightingMode,
  type HyperXUniversalLightingPreset,
  type HyperXUniversalLod,
  type HyperXUniversalPacket,
  type HyperXUniversalProduct,
  type HyperXUniversalSensorSettings,
} from "@openmouse/protocol/hyperx/universal";

const RESPONSE_TIMEOUT_MS = 600;
const RESPONSE_POLL_MS = 5;
const MIN_SEND_INTERVAL_MS = 15;
const WRITE_SETTLE_MS = 30;
const WRITE_CONFIRM_ATTEMPTS = 4;

const DEFAULT_STAGE_COLORS: readonly string[] = [
  "#ff0000",
  "#0000ff",
  "#ffff00",
  "#00ff00",
  "#ff00ff",
];

function hex(value: number): string {
  return `0x${value.toString(16).padStart(2, "0")}`;
}

function hasUniversalCollection(
  collections: readonly HIDCollectionInfo[],
  usagePage: number,
  usage: number,
): boolean {
  return collections.some(
    (collection) =>
      (collection.usagePage === usagePage
        && collection.usage === usage
        && collection.outputReports?.some((r) => r.reportId === HYPERX_UNIVERSAL_CMD.DEVICE_INFO.reportId) === true
        && collection.inputReports?.some((r) => r.reportId === HYPERX_UNIVERSAL_CMD.DEVICE_INFO.replyId) === true)
      || hasUniversalCollection(collection.children ?? [], usagePage, usage),
  );
}

interface InboxReport {
  readonly reportId: number;
  readonly data: Uint8Array;
}

/**
 * HyperX NGENUITY 3.x ("universal") protocol WebHID client.
 *
 * Verified on physical HyperX Pulsefire Haste 2 S hardware (03F0:0BB8,
 * Usage Page 0xFF90, Usage 0xFF00, 63-byte numbered HID reports).
 *
 * All writes target onboard profile slot 1 (`0x0001` LE), which updates both
 * live state (slot 0) and onboard flash (slot 1) on the Haste 2 S so settings
 * apply immediately and persist across power cycles.
 */
export class HyperXUniversalHidClient {
  readonly device: HIDDevice;
  private readonly product: HyperXUniversalProduct;
  private queue: Promise<void> = Promise.resolve();
  private onReport: ((event: HIDInputReportEvent) => void) | null = null;
  private inbox: InboxReport[] = [];
  private lastSendAt = 0;

  constructor(device: HIDDevice) {
    this.device = device;
    const product = HYPERX_UNIVERSAL_PRODUCTS.get(device.productId);
    if (!product) {
      throw new Error(`Unsupported HyperX universal product ID ${hex(device.productId)}.`);
    }
    this.product = product;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== HYPERX_UNIVERSAL_VENDOR_ID) return false;
    const product = HYPERX_UNIVERSAL_PRODUCTS.get(device.productId);
    if (!product) return false;
    return hasUniversalCollection(device.collections, product.usagePage, product.usage);
  }

  get supportedPollingRates(): number[] {
    return [...this.product.pollingRates];
  }

  getDpiOptions(): number[] {
    const options: number[] = [];
    for (let dpi = this.product.dpiMin; dpi <= this.product.dpiMax; dpi += this.product.dpiStep) {
      options.push(dpi);
    }
    return options;
  }

  open(): Promise<void> {
    return this.enqueue(() => this.openDevice());
  }

  close(): Promise<void> {
    return this.enqueue(async () => {
      if (this.onReport) {
        this.device.removeEventListener("inputreport", this.onReport);
        this.onReport = null;
      }
      this.inbox = [];
      if (this.device.opened) await this.device.close();
    });
  }

  // ---------------------------------------------------------------------------
  // Serialized report I/O
  // ---------------------------------------------------------------------------

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async openDevice(): Promise<void> {
    if (!this.device.opened) await this.device.open();
    if (!this.onReport) {
      this.inbox = [];
      this.onReport = (event: HIDInputReportEvent) => {
        const view = new Uint8Array(
          event.data.buffer,
          event.data.byteOffset,
          event.data.byteLength,
        );
        this.inbox.push({ reportId: event.reportId, data: view.slice() });
      };
      this.device.addEventListener("inputreport", this.onReport);
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async sendRaw(packet: HyperXUniversalPacket): Promise<void> {
    await this.openDevice();
    const wait = this.lastSendAt + MIN_SEND_INTERVAL_MS - performance.now();
    if (wait > 0) await this.delay(wait);
    await this.device.sendReport(packet.reportId, packet.data as BufferSource);
    this.lastSendAt = performance.now();
  }

  private async query(
    command: HyperXUniversalCommand,
    packet: HyperXUniversalPacket = hyperxUniversalEncodeCommand(command),
  ): Promise<InboxReport> {
    this.inbox = [];
    await this.sendRaw(packet);
    const deadline = performance.now() + RESPONSE_TIMEOUT_MS;
    while (performance.now() < deadline) {
      const index = this.inbox.findIndex((report) =>
        hyperxUniversalIsReply(report.reportId, report.data, command),
      );
      if (index !== -1) return this.inbox.splice(index, 1)[0];
      await this.delay(RESPONSE_POLL_MS);
    }
    throw new Error(
      `HyperX command ${hex(command.reportId)} ${hex(command.sub)} was not answered.`,
    );
  }

  private async write(
    command: HyperXUniversalCommand,
    packet: HyperXUniversalPacket,
    options: { awaitReply?: boolean; requireAck?: boolean } = {},
  ): Promise<void> {
    const awaitReply = options.awaitReply ?? false;
    const requireAck = options.requireAck ?? !this.product.writeAckOptional;
    this.inbox = [];
    await this.sendRaw(packet);
    const deadline = performance.now() + (requireAck ? RESPONSE_TIMEOUT_MS : 120);
    let acked = false;
    while (performance.now() < deadline) {
      for (let i = 0; i < this.inbox.length; i += 1) {
        const report = this.inbox[i];
        const ack = hyperxUniversalMatchAck(report.reportId, report.data, command);
        if (ack.matched) {
          this.inbox.splice(i, 1);
          i -= 1;
          if (ack.status !== 0) {
            throw new Error(
              `HyperX mouse rejected command ${hex(command.reportId)} ${hex(command.sub)} (status ${hex(ack.status)}).`,
            );
          }
          acked = true;
          if (!awaitReply) return;
        } else if (awaitReply && hyperxUniversalIsReply(report.reportId, report.data, command)) {
          this.inbox.splice(i, 1);
          return;
        }
      }
      await this.delay(RESPONSE_POLL_MS);
    }
    if (requireAck && !acked) {
      throw new Error(
        `HyperX command ${hex(command.reportId)} ${hex(command.sub)} was not acknowledged.`,
      );
    }
    if (awaitReply && requireAck) {
      throw new Error(
        `HyperX command ${hex(command.reportId)} ${hex(command.sub)} was not confirmed by the mouse.`,
      );
    }
  }

  private validateDpi(dpi: number): void {
    if (
      !Number.isInteger(dpi)
      || dpi < this.product.dpiMin
      || dpi > this.product.dpiMax
      || dpi % this.product.dpiStep !== 0
    ) {
      throw new Error(
        `${this.product.name} DPI must be ${this.product.dpiMin}–${this.product.dpiMax} in ${this.product.dpiStep} DPI steps.`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Low-level reads (called inside queued methods)
  // ---------------------------------------------------------------------------

  private async readDpiTable(): Promise<HyperXUniversalDpiTable> {
    const report = await this.query(
      HYPERX_UNIVERSAL_CMD.DPI_TABLE_READ,
      hyperxUniversalEncodeProfileQuery(HYPERX_UNIVERSAL_CMD.DPI_TABLE_READ, HYPERX_UNIVERSAL_LIVE_SLOT),
    );
    const table = hyperxUniversalDecodeDpiTable(report.reportId, report.data, this.product.maxDpiStages);
    if (!table) throw new Error("Failed to decode HyperX DPI table.");
    return table;
  }

  private async readSensor(): Promise<HyperXUniversalSensorSettings> {
    const report = await this.query(
      HYPERX_UNIVERSAL_CMD.SENSOR_READ,
      hyperxUniversalEncodeProfileQuery(HYPERX_UNIVERSAL_CMD.SENSOR_READ, HYPERX_UNIVERSAL_LIVE_SLOT),
    );
    const settings = hyperxUniversalDecodeSensor(report.reportId, report.data);
    if (!settings) throw new Error("Failed to decode HyperX sensor settings.");
    return settings;
  }

  private async readBrightness(): Promise<number> {
    const report = await this.query(
      HYPERX_UNIVERSAL_CMD.BRIGHTNESS_READ,
      hyperxUniversalEncodeProfileQuery(HYPERX_UNIVERSAL_CMD.BRIGHTNESS_READ, HYPERX_UNIVERSAL_LIVE_SLOT),
    );
    const brightness = hyperxUniversalDecodeBrightness(report.reportId, report.data);
    if (brightness === null) throw new Error("Failed to decode HyperX LED brightness.");
    return brightness;
  }

  private async readLightingPreset(): Promise<HyperXUniversalLightingPreset> {
    const report = await this.query(
      HYPERX_UNIVERSAL_CMD.LIGHTING_READ,
      hyperxUniversalEncodeProfileQuery(HYPERX_UNIVERSAL_CMD.LIGHTING_READ, HYPERX_UNIVERSAL_LIVE_SLOT),
    );
    const preset = hyperxUniversalDecodeLighting(report.reportId, report.data);
    if (!preset) throw new Error("Failed to decode HyperX lighting preset.");
    return preset;
  }

  private async readKeyEntries(): Promise<HyperXUniversalKeyEntry[]> {
    const pagesReport = await this.query(
      HYPERX_UNIVERSAL_CMD.KEY_PAGES_READ,
      hyperxUniversalEncodeKeyPagesQuery(HYPERX_UNIVERSAL_LIVE_SLOT),
    );
    const pageCount = hyperxUniversalDecodeKeyPageCount(pagesReport.reportId, pagesReport.data);
    if (pageCount === null) throw new Error("Failed to decode HyperX button page count.");
    const entries: HyperXUniversalKeyEntry[] = [];
    for (let page = 0; page < pageCount; page += 1) {
      const pageReport = await this.query(
        HYPERX_UNIVERSAL_CMD.KEY_PAGE_READ,
        hyperxUniversalEncodeKeyPageQuery(page, HYPERX_UNIVERSAL_LIVE_SLOT),
      );
      const decoded = hyperxUniversalDecodeKeyPage(pageReport.reportId, pageReport.data);
      if (!decoded) {
        throw new Error(`Failed to decode HyperX button mapping page ${page}.`);
      }
      entries.push(...decoded);
    }
    return entries;
  }

  private async confirm<T>(read: () => Promise<T>, matches: (value: T) => boolean): Promise<T> {
    await this.delay(WRITE_SETTLE_MS);
    let value = await read();
    for (let attempt = 1; attempt < WRITE_CONFIRM_ATTEMPTS && !matches(value); attempt += 1) {
      await this.delay(WRITE_SETTLE_MS);
      value = await read();
    }
    return value;
  }

  private buildLightingStatus(preset: HyperXUniversalLightingPreset, brightness: number): MouseLighting {
    // Snap raw brightness % to the nearest discrete UI button when within 2%, otherwise report exact.
    const snapped = HYPERX_UNIVERSAL_BRIGHTNESS_LEVELS.find((lvl) => Math.abs(lvl - brightness) <= 2);
    const modes = [...this.product.lightingModes];
    const mode = modes.includes(preset.mode) ? preset.mode : "Cycling";
    const usesColor =
      mode === "Static" || mode === "Breathing single" || mode === "Reactive";
    const colorModes = modes.filter((m) => m === "Static" || m === "Breathing single" || m === "Reactive");
    const reactiveModes = modes.filter((m) => m === "Breathing single" || m === "Wave" || m === "Cycling" || m === "Reactive");
    const brightnessModes = modes.filter((m) => m !== "Off");
    return {
      zone: "Scroll wheel",
      modes,
      mode,
      color: usesColor ? preset.color : "#ff0000",
      color2: null,
      colorModes,
      dualColorModes: [],
      reactiveModes,
      speeds: [...HYPERX_UNIVERSAL_LIGHTING_SPEEDS],
      speed: preset.speed,
      brightness: snapped ?? brightness,
      brightnessLevels: [...HYPERX_UNIVERSAL_BRIGHTNESS_LEVELS],
      brightnessModes,
    };
  }

  // ---------------------------------------------------------------------------
  // High-level status read
  // ---------------------------------------------------------------------------

  readStatus(): Promise<MouseStatus> {
    return this.enqueue(async () => {
      await this.openDevice();

      const infoReport = await this.query(HYPERX_UNIVERSAL_CMD.DEVICE_INFO);
      const info = hyperxUniversalDecodeDeviceInfo(infoReport.reportId, infoReport.data);
      if (!info || info.vendorId !== HYPERX_UNIVERSAL_VENDOR_ID) {
        throw new Error("HyperX control interface returned invalid device information.");
      }

      const isWired = this.product.connectionType === "Wired";
      const firmware: string[] = [];
      if (info.secondaryFirmware) firmware.push(`Mouse v${info.secondaryFirmware}`);
      if (!isWired && info.firmware) firmware.push(`Receiver v${info.firmware}`);
      const connReport = isWired
        ? null
        : await this.query(HYPERX_UNIVERSAL_CMD.CONNECTION).catch(() => null);
      const awake = isWired
        ? true
        : connReport
          ? hyperxUniversalDecodeConnection(connReport.reportId, connReport.data) !== false
          : true;

      if (!awake) {
        return {
          brand: "HyperX",
          name: this.product.name,
          ui: {
            family: "hyperx-universal",
            defaultDisplayName: this.product.name,
            receiverOnly: true,
            settingsReady: false,
            statusNote: "Move the mouse to wake it before changing settings.",
            hideUnsupportedPollingRates: true,
            hideRippleControl: true,
            hideAdvancedLighting: true,
          },
          batteryPercent: null,
          batteryState: "Unknown",
          dpi: 800,
          dpiY: 800,
          pollingRateHz: 1000,
          supportedPollingRates: this.supportedPollingRates,
          activeProfile: null,
          connectionType: "Wireless",
          connectionDetail: "2.4 GHz receiver",
          liftOffDistance: null,
          supportedLiftOffDistances: ["Low", "High"],
          firmware,
        };
      }

      const batteryReport = await this.query(HYPERX_UNIVERSAL_CMD.BATTERY).catch(() => null);
      const battery = batteryReport
        ? hyperxUniversalDecodeBattery(batteryReport.reportId, batteryReport.data)
        : null;

      const dpiTable = await this.readDpiTable();
      const sensor = await this.readSensor().catch(() => null);
      const brightness = this.product.hasLighting ? await this.readBrightness().catch(() => null) : null;
      const lightingPreset = this.product.hasLighting
        ? await this.readLightingPreset().catch(() => null)
        : null;
      const keyEntries = await this.readKeyEntries().catch(() => null);
      const buttons = keyEntries ? hyperxUniversalDecodeButtonMappings(keyEntries) : null;

      const activeStage = dpiTable.stages[dpiTable.activeStage] ?? dpiTable.stages[0];

      return {
        brand: "HyperX",
        name: this.product.name,
        ui: {
          family: "hyperx-universal",
          defaultDisplayName: this.product.name,
          settingsReady: true,
          valuesVerified: true,
          showAdvancedSection: true,
          hideUnsupportedPollingRates: true,
          hideMotionSync: !this.product.hasMotionSync,
          hideRippleControl: true,
          hideAdvancedLighting: true,
          angleTuningRange: {
            min: HYPERX_UNIVERSAL_ANGLE_TUNE_MIN,
            max: HYPERX_UNIVERSAL_ANGLE_TUNE_MAX,
          },
          dpiStageEditor: {
            maxStages: this.product.maxDpiStages,
            countEditable: true,
            minDpi: this.product.dpiMin,
            maxDpi: this.product.dpiMax,
            stepDpi: this.product.dpiStep,
          },
        },
        batteryPercent: battery?.percent ?? null,
        batteryVoltageMv: battery?.voltageMv ?? null,
        batteryState: battery?.state ?? "Unknown",
        lowBatteryWarning: battery?.lowBatteryWarning ?? null,
        dpi: activeStage.dpi,
        dpiY: activeStage.dpi,
        dpiStages: dpiTable.stages.map((s) => s.dpi),
        dpiStoredStages: dpiTable.storedStages.map((s) => s.dpi),
        dpiStageColors: dpiTable.stages.map((s) => s.color),
        activeDpiStage: dpiTable.activeStage,
        pollingRateHz: dpiTable.pollingRateHz,
        supportedPollingRates: this.supportedPollingRates,
        activeProfile: null,
        connectionType: this.product.connectionType,
        connectionDetail: this.product.connectionDetail,
        liftOffDistance: sensor?.liftOffDistance ?? null,
        supportedLiftOffDistances: ["Low", "High"],
        angleSnapping: sensor?.angleSnapping ?? null,
        angleTuning: sensor ? (sensor.angleTuneEnable ? sensor.angleTune : 0) : null,
        motionSync: this.product.hasMotionSync ? (sensor?.motionSync ?? null) : null,
        lighting:
          lightingPreset && brightness !== null
            ? this.buildLightingStatus(lightingPreset, brightness)
            : undefined,
        buttonMappings: buttons?.mappings,
        buttonOptions: buttons ? [...HYPERX_UNIVERSAL_BUTTON_OPTIONS] : undefined,
        defaultButtonMappings: buttons ? { ...HYPERX_UNIVERSAL_DEFAULT_BUTTON_MAPPINGS } : undefined,
        fixedButtons: buttons && buttons.fixedButtons.length > 0 ? buttons.fixedButtons : undefined,
        firmware,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // DPI & Polling rate writes (32 01, onboard slot 1)
  // ---------------------------------------------------------------------------

  private async updateDpiTable(
    mutate: (current: HyperXUniversalDpiTable) => {
      pollingRateHz: number;
      activeStage: number;
      stages: HyperXUniversalDpiStage[];
      storedStages: HyperXUniversalDpiStage[];
      enabledMask?: number;
    },
    matches: (confirmed: HyperXUniversalDpiTable) => boolean,
    mismatchMessage: (confirmed: HyperXUniversalDpiTable) => string,
  ): Promise<HyperXUniversalDpiTable> {
    const current = await this.readDpiTable();
    const next = mutate(current);
    const packet = hyperxUniversalEncodeDpiTable(next, HYPERX_UNIVERSAL_ONBOARD_SLOT);
    if (!packet) throw new Error("Failed to encode HyperX DPI table.");
    await this.write(HYPERX_UNIVERSAL_CMD.DPI_TABLE, packet);
    const confirmed = await this.confirm(() => this.readDpiTable(), matches);
    if (!matches(confirmed)) throw new Error(mismatchMessage(confirmed));
    return confirmed;
  }

  async setDpi(dpi: number): Promise<number> {
    this.validateDpi(dpi);
    return this.enqueue(async () => {
      const confirmed = await this.updateDpiTable(
        (current) => {
          const stages = current.stages.map((stage, i) =>
            i === current.activeStage ? { ...stage, dpi } : stage,
          );
          return {
            pollingRateHz: current.pollingRateHz,
            activeStage: current.activeStage,
            stages,
            storedStages: [...current.storedStages],
            enabledMask: current.enabledMask,
          };
        },
        (table) => table.stages[table.activeStage]?.dpi === dpi,
        (table) =>
          `The mouse kept ${table.stages[table.activeStage]?.dpi ?? "unknown"} DPI instead of ${dpi}.`,
      );
      return confirmed.stages[confirmed.activeStage].dpi;
    });
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    this.validateDpi(dpi);
    return this.enqueue(async () => {
      const confirmed = await this.updateDpiTable(
        (current) => {
          if (!Number.isInteger(stage) || stage < 0 || stage >= current.stages.length) {
            throw new Error(`DPI stage ${stage + 1} is out of range.`);
          }
          const stages = current.stages.map((entry, i) => (i === stage ? { ...entry, dpi } : entry));
          return {
            pollingRateHz: current.pollingRateHz,
            activeStage: current.activeStage,
            stages,
            storedStages: [...current.storedStages],
            enabledMask: current.enabledMask,
          };
        },
        (table) => table.stages[stage]?.dpi === dpi,
        (table) => `The mouse kept stage ${stage + 1} at ${table.stages[stage]?.dpi ?? "unknown"} DPI.`,
      );
      return confirmed.stages[stage].dpi;
    });
  }

  setDpiStageColor(stage: number, color: string): Promise<string> {
    const normalized = color.trim().toLowerCase();
    if (!hyperxUniversalParseHexColor(normalized)) {
      return Promise.reject(new Error(`Invalid hex color "${color}".`));
    }
    return this.enqueue(async () => {
      const confirmed = await this.updateDpiTable(
        (current) => {
          if (!Number.isInteger(stage) || stage < 0 || stage >= current.stages.length) {
            throw new Error(`DPI stage ${stage + 1} is out of range.`);
          }
          const stages = current.stages.map((entry, i) =>
            i === stage ? { ...entry, color: normalized } : entry,
          );
          return {
            pollingRateHz: current.pollingRateHz,
            activeStage: current.activeStage,
            stages,
            storedStages: [...current.storedStages],
            enabledMask: current.enabledMask,
          };
        },
        (table) => table.stages[stage]?.color === normalized,
        (table) =>
          `The mouse kept stage ${stage + 1} color ${table.stages[stage]?.color ?? "unknown"} instead of ${normalized}.`,
      );
      return confirmed.stages[stage].color;
    });
  }

  setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > this.product.maxDpiStages) {
      return Promise.reject(
        new Error(`${this.product.name} supports 1–${this.product.maxDpiStages} DPI stages.`),
      );
    }
    return this.enqueue(async () => {
      const confirmed = await this.updateDpiTable(
        (current) => {
          if (count === current.stages.length) {
            return {
              pollingRateHz: current.pollingRateHz,
              activeStage: current.activeStage,
              stages: [...current.stages],
              storedStages: [...current.storedStages],
              enabledMask: current.enabledMask,
            };
          }
          const stages: HyperXUniversalDpiStage[] = [];
          const fallbackDpi = current.stages.at(-1)?.dpi ?? 800;
          for (let i = 0; i < count; i += 1) {
            if (i < current.stages.length) {
              stages.push(current.stages[i]);
            } else {
              const stored = current.storedStages[i];
              const dpi =
                stored && stored.dpi >= this.product.dpiMin && stored.dpi <= this.product.dpiMax
                  ? stored.dpi
                  : fallbackDpi;
              const color = stored?.color ?? DEFAULT_STAGE_COLORS[i] ?? "#ffffff";
              stages.push({ dpi, color });
            }
          }
          const storedStages = current.storedStages.map((entry, i) =>
            i < stages.length ? stages[i] : entry,
          );
          const activeStage = Math.min(current.activeStage, count - 1);
          return {
            pollingRateHz: current.pollingRateHz,
            activeStage,
            stages,
            storedStages,
          };
        },
        (table) => table.stages.length === count,
        (table) => `The mouse kept ${table.stages.length} DPI stages instead of ${count}.`,
      );
      return confirmed.stages.length;
    });
  }

  setActiveDpiStage(stage: number): Promise<number> {
    return this.enqueue(async () => {
      const confirmed = await this.updateDpiTable(
        (current) => {
          if (!Number.isInteger(stage) || stage < 0 || stage >= current.stages.length) {
            throw new Error(`DPI stage ${stage + 1} is out of range.`);
          }
          return {
            pollingRateHz: current.pollingRateHz,
            activeStage: stage,
            stages: [...current.stages],
            storedStages: [...current.storedStages],
            enabledMask: current.enabledMask,
          };
        },
        (table) => table.activeStage === stage,
        (table) => `The mouse kept active stage ${table.activeStage + 1} instead of ${stage + 1}.`,
      );
      return confirmed.activeStage;
    });
  }

  setPollingRate(rate: number): Promise<number> {
    if (!this.product.pollingRates.includes(rate)) {
      return Promise.reject(
        new Error(`${this.product.name} supports ${this.product.pollingRates.join(", ")} Hz.`),
      );
    }
    return this.enqueue(async () => {
      const confirmed = await this.updateDpiTable(
        (current) => ({
          pollingRateHz: rate,
          activeStage: current.activeStage,
          stages: [...current.stages],
          storedStages: [...current.storedStages],
          enabledMask: current.enabledMask,
        }),
        (table) => table.pollingRateHz === rate,
        (table) => `The mouse kept ${table.pollingRateHz} Hz instead of ${rate} Hz.`,
      );
      return confirmed.pollingRateHz;
    });
  }

  // ---------------------------------------------------------------------------
  // Sensor writes (36 01, onboard slot 1)
  // ---------------------------------------------------------------------------

  private async updateSensor(
    mutate: (current: HyperXUniversalSensorSettings) => HyperXUniversalSensorSettings,
    matches: (confirmed: HyperXUniversalSensorSettings) => boolean,
    mismatchMessage: (confirmed: HyperXUniversalSensorSettings) => string,
  ): Promise<HyperXUniversalSensorSettings> {
    const current = await this.readSensor();
    const next = mutate(current);
    await this.write(
      HYPERX_UNIVERSAL_CMD.SENSOR,
      hyperxUniversalEncodeSensor(next, HYPERX_UNIVERSAL_ONBOARD_SLOT),
    );
    const confirmed = await this.confirm(() => this.readSensor(), matches);
    if (!matches(confirmed)) throw new Error(mismatchMessage(confirmed));
    return confirmed;
  }

  setLiftOffDistance(value: NonNullable<MouseStatus["liftOffDistance"]>): Promise<void> {
    if (value !== "Low" && value !== "High") {
      return Promise.reject(
        new Error(`${this.product.name} supports Low (1 mm) or High (2 mm) lift-off distance.`),
      );
    }
    const target: HyperXUniversalLod = value;
    return this.enqueue(async () => {
      await this.updateSensor(
        (current) => ({ ...current, liftOffDistance: target }),
        (sensor) => sensor.liftOffDistance === target,
        (sensor) => `The mouse kept ${sensor.liftOffDistance} lift-off distance instead of ${target}.`,
      );
    });
  }

  setAngleSnapping(enabled: boolean): Promise<void> {
    return this.enqueue(async () => {
      await this.updateSensor(
        (current) => ({ ...current, angleSnapping: enabled }),
        (sensor) => sensor.angleSnapping === enabled,
        (sensor) =>
          `The mouse kept angle snapping ${sensor.angleSnapping ? "on" : "off"} instead of ${enabled ? "on" : "off"}.`,
      );
    });
  }

  async setMotionSync(enabled: boolean): Promise<void> {
    if (!this.product.hasMotionSync) {
      throw new Error(`${this.product.name} does not support Motion Sync.`);
    }
    return this.enqueue(async () => {
      await this.updateSensor(
        (current) => ({ ...current, motionSync: enabled }),
        (sensor) => sensor.motionSync === enabled,
        (sensor) =>
          `The mouse kept Motion Sync ${sensor.motionSync ? "on" : "off"} instead of ${enabled ? "on" : "off"}.`,
      );
    });
  }

  async setAngleTuning(degrees: number): Promise<number> {
    if (
      !Number.isInteger(degrees)
      || degrees < HYPERX_UNIVERSAL_ANGLE_TUNE_MIN
      || degrees > HYPERX_UNIVERSAL_ANGLE_TUNE_MAX
    ) {
      throw new Error(
        `${this.product.name} angle tuning must be an integer between ${HYPERX_UNIVERSAL_ANGLE_TUNE_MIN}° and ${HYPERX_UNIVERSAL_ANGLE_TUNE_MAX}°.`,
      );
    }
    return this.enqueue(async () => {
      const enabled = degrees !== 0;
      const confirmed = await this.updateSensor(
        (current) => ({ ...current, angleTune: degrees, angleTuneEnable: enabled }),
        (sensor) => (sensor.angleTuneEnable ? sensor.angleTune : 0) === degrees,
        (sensor) =>
          `The mouse kept angle tuning at ${sensor.angleTuneEnable ? sensor.angleTune : 0}° instead of ${degrees}°.`,
      );
      return confirmed.angleTuneEnable ? confirmed.angleTune : 0;
    });
  }

  async setLowBatteryWarning(percent: number): Promise<number> {
    const packet = hyperxUniversalEncodeBatteryAlert(percent, true);
    if (!packet) {
      throw new Error(
        `${this.product.name} low-battery warning must be ${HYPERX_UNIVERSAL_BATTERY_ALERT_MIN}–${HYPERX_UNIVERSAL_BATTERY_ALERT_MAX}%.`,
      );
    }
    return this.enqueue(async () => {
      await this.write(HYPERX_UNIVERSAL_CMD.BATTERY_ALERT, packet);
      const confirmed = await this.confirm(async () => {
        const rep = await this.query(HYPERX_UNIVERSAL_CMD.BATTERY);
        return hyperxUniversalDecodeBattery(rep.reportId, rep.data)?.lowBatteryWarning ?? null;
      }, (val) => val === percent);
      if (confirmed !== percent) {
        throw new Error(
          `The mouse kept low-battery warning at ${confirmed ?? "unknown"}% instead of ${percent}%.`,
        );
      }
      return confirmed;
    });
  }

  // ---------------------------------------------------------------------------
  // Lighting writes (40 01 brightness + 42 02 preset, onboard slot 1)
  // ---------------------------------------------------------------------------

  setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    const mode = lighting.mode as HyperXUniversalLightingMode | null;
    if (!mode || !(this.product.lightingModes as readonly string[]).includes(mode)) {
      return Promise.reject(new Error(`${this.product.name} has no "${lighting.mode}" lighting mode.`));
    }
    if (lighting.color && !hyperxUniversalParseHexColor(lighting.color)) {
      return Promise.reject(new Error(`Invalid lighting color "${lighting.color}".`));
    }
    return this.enqueue(async () => {
      const currentBrightness = await this.readBrightness();
      const targetBrightness =
        mode === "Off"
          ? currentBrightness
          : lighting.brightness != null
            ? Math.max(0, Math.min(100, Math.round(lighting.brightness)))
            : currentBrightness === 0
              ? 100
              : currentBrightness;

      const wroteBrightness = mode !== "Off" && targetBrightness !== currentBrightness;
      const expectedBrightness = hyperxUniversalBrightnessRawToPercent(
        hyperxUniversalPercentToBrightnessRaw(targetBrightness),
      );
      if (wroteBrightness) {
        // Haste 2 Wireless (03F0:0F98) applies 40 01 without emitting an ACK; confirm via read-back below.
        await this.write(
          HYPERX_UNIVERSAL_CMD.BRIGHTNESS,
          hyperxUniversalEncodeBrightness(targetBrightness, HYPERX_UNIVERSAL_ONBOARD_SLOT),
          { requireAck: false },
        );
      }

      // 42 02 does not emit a 43 02 completion reply on Haste 2 S hardware; rely on read-back confirmation below.
      await this.write(
        HYPERX_UNIVERSAL_CMD.LIGHTING_PRESET,
        hyperxUniversalEncodeLighting(
          {
            mode,
            color: lighting.color,
            speed: lighting.speed,
          },
          HYPERX_UNIVERSAL_ONBOARD_SLOT,
        ),
      );

      const usesColor = mode === "Static" || mode === "Breathing single" || mode === "Reactive";
      const usesSpeed =
        mode === "Breathing single" || mode === "Wave" || mode === "Cycling" || mode === "Reactive";
      const expectedRgb =
        (lighting.color ? hyperxUniversalParseHexColor(lighting.color) : null) ?? [0xff, 0x00, 0x00];
      const expectedColor = hyperxUniversalFormatHexColor(
        expectedRgb[0],
        expectedRgb[1],
        expectedRgb[2],
      );
      const expectedSpeed = hyperxUniversalDurationToSpeed(
        hyperxUniversalSpeedToDuration(lighting.speed ?? 4),
      );
      const presetMatches = (preset: HyperXUniversalLightingPreset): boolean => {
        if (preset.mode !== (mode as MouseLightingMode)) return false;
        if (usesColor && preset.color !== expectedColor) return false;
        if (usesSpeed && preset.speed !== expectedSpeed) return false;
        return true;
      };

      const confirmedPreset = await this.confirm(() => this.readLightingPreset(), presetMatches);
      if (confirmedPreset.mode !== mode) {
        throw new Error(`The mouse kept lighting mode "${confirmedPreset.mode}" instead of "${mode}".`);
      }
      if (usesColor && confirmedPreset.color !== expectedColor) {
        throw new Error(
          `The mouse kept lighting color "${confirmedPreset.color}" instead of "${expectedColor}".`,
        );
      }
      if (usesSpeed && confirmedPreset.speed !== expectedSpeed) {
        throw new Error(
          `The mouse kept lighting speed ${confirmedPreset.speed} instead of ${expectedSpeed}.`,
        );
      }

      const confirmedBrightness = wroteBrightness
        ? await this.confirm(
            () => this.readBrightness(),
            (val) => val === expectedBrightness,
          )
        : await this.readBrightness();
      if (wroteBrightness && confirmedBrightness !== expectedBrightness) {
        throw new Error(
          `The mouse kept LED brightness at ${confirmedBrightness}% instead of ${expectedBrightness}%.`,
        );
      }
      return this.buildLightingStatus(confirmedPreset, confirmedBrightness);
    });
  }

  // ---------------------------------------------------------------------------
  // Button remapping (20 05 / 20 01 / 20 02, onboard slot 1)
  // ---------------------------------------------------------------------------

  setButtonMapping(button: string, action: string): Promise<void> {
    if (!(HYPERX_UNIVERSAL_BUTTON_NAMES as readonly string[]).includes(button)) {
      return Promise.reject(new Error(`Unknown HyperX button "${button}".`));
    }
    const buttonName = button as HyperXUniversalButtonName;
    if (!hyperxUniversalLabelToKeyEntry(buttonName, action)) {
      return Promise.reject(new Error(`Unsupported HyperX button action "${action}".`));
    }

    return this.enqueue(async () => {
      const currentEntries = await this.readKeyEntries();
      const decoded = hyperxUniversalDecodeButtonMappings(currentEntries);
      if (decoded.fixedButtons.includes(buttonName)) {
        throw new Error(`Button "${buttonName}" has a custom vendor/macro binding that cannot be edited here.`);
      }

      const nextMappings: Record<string, string> = { ...decoded.mappings, [buttonName]: action };
      const hasEffectiveLeftClick = HYPERX_UNIVERSAL_BUTTON_NAMES.some(
        (name) => !decoded.fixedButtons.includes(name) && nextMappings[name] === "Left click",
      );
      if (!hasEffectiveLeftClick) {
        throw new Error("Keep Left click on at least one button, or the mouse cannot click.");
      }

      // Build minimal non-default entry list while preserving any unknown entries.
      const nextEntries: HyperXUniversalKeyEntry[] = [...decoded.unknownEntries];
      for (const name of HYPERX_UNIVERSAL_BUTTON_NAMES) {
        if (decoded.fixedButtons.includes(name)) continue;
        const desired = nextMappings[name];
        if (desired !== HYPERX_UNIVERSAL_DEFAULT_BUTTON_MAPPINGS[name]) {
          const entry = hyperxUniversalLabelToKeyEntry(name, desired);
          if (entry) nextEntries.push(entry);
        }
      }

      // Reset slot 1 first (also resets MCU live table), then write non-default pages.
      await this.write(
        HYPERX_UNIVERSAL_CMD.KEY_RESET,
        hyperxUniversalEncodeKeyReset(HYPERX_UNIVERSAL_ONBOARD_SLOT, true),
      );
      if (nextEntries.length === 0) {
        await this.write(
          HYPERX_UNIVERSAL_CMD.KEY_RESET,
          hyperxUniversalEncodeKeyReset(HYPERX_UNIVERSAL_LIVE_SLOT, false),
        );
      } else {
        const packets = hyperxUniversalEncodeKeyAssignments(nextEntries, HYPERX_UNIVERSAL_ONBOARD_SLOT);
        await this.write(HYPERX_UNIVERSAL_CMD.KEY_HEADER, packets[0]);
        for (let i = 1; i < packets.length; i += 1) {
          await this.write(HYPERX_UNIVERSAL_CMD.KEY_PAGE, packets[i], { awaitReply: true });
        }
      }

      const editableButtons = HYPERX_UNIVERSAL_BUTTON_NAMES.filter(
        (name) => !decoded.fixedButtons.includes(name),
      );
      const confirmed = await this.confirm(
        async () => hyperxUniversalDecodeButtonMappings(await this.readKeyEntries()).mappings,
        (mappings) => editableButtons.every((name) => mappings[name] === nextMappings[name]),
      );
      const mismatch = editableButtons.find((name) => confirmed[name] !== nextMappings[name]);
      if (mismatch) {
        throw new Error(
          `The mouse kept ${mismatch} mapped to "${confirmed[mismatch]}" instead of "${nextMappings[mismatch]}".`,
        );
      }
    });
  }

  resetButtonMappings(): Promise<void> {
    return this.enqueue(async () => {
      await this.write(
        HYPERX_UNIVERSAL_CMD.KEY_RESET,
        hyperxUniversalEncodeKeyReset(HYPERX_UNIVERSAL_ONBOARD_SLOT, true),
      );
      await this.write(
        HYPERX_UNIVERSAL_CMD.KEY_RESET,
        hyperxUniversalEncodeKeyReset(HYPERX_UNIVERSAL_LIVE_SLOT, false),
      );
      const confirmed = await this.confirm(
        () => this.readKeyEntries(),
        (entries) => entries.length === 0,
      );
      if (confirmed.length > 0) {
        throw new Error("The mouse did not clear its custom button assignments.");
      }
    });
  }
}
