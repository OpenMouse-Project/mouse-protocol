import type { MouseStatus } from "../mouse-types.ts";
import {
  VAXEE_COMMAND, VAXEE_DPI_MAX, VAXEE_DPI_MIN, VAXEE_DPI_STAGE_COUNT, VAXEE_DPI_STEP,
  VAXEE_MOUSE_NAMES, VAXEE_PRODUCT_IDS, VAXEE_RECEIVER_IDS,
  VAXEE_REPORT_ID, VAXEE_USAGE, VAXEE_USAGE_PAGE, VAXEE_VENDOR_ID,
  vaxeePollingCode, vaxeePollingRate, vaxeeReplyData, vaxeeRequest,
} from "@openmouse/protocol/vaxee";

const PRODUCT_IDS = new Set<number>(VAXEE_PRODUCT_IDS);
const PAUSE_MS = 100; // Vendor panel waits 100 ms between send and receive.
const READ_ATTEMPTS = 3; // The receiver can answer the previous request when another app is polling.
const RETRY_MS = 150;
const DEBOUNCE_MS = [2, 3, 4, 8, 0] as const;
const TWO_BYTE_TRACKING_IDS = new Set<number>([0x2002, 0x1014, 0x1015]);

function assertDpi(dpi: number): void {
  if (!Number.isInteger(dpi) || dpi < VAXEE_DPI_MIN || dpi > VAXEE_DPI_MAX || dpi % VAXEE_DPI_STEP !== 0) {
    throw new RangeError(`VAXEE DPI must be ${VAXEE_DPI_MIN}–${VAXEE_DPI_MAX.toLocaleString("en-US")} in steps of ${VAXEE_DPI_STEP}.`);
  }
}

function assertStage(stage: number): void {
  if (!Number.isInteger(stage) || stage < 0 || stage >= VAXEE_DPI_STAGE_COUNT) {
    throw new RangeError(`VAXEE DPI stage must be between 0 and ${VAXEE_DPI_STAGE_COUNT - 1}.`);
  }
}

function hasControlCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some((collection) =>
    (collection.usagePage === VAXEE_USAGE_PAGE && collection.usage === VAXEE_USAGE
      && collection.featureReports.some((report) => report.reportId === VAXEE_REPORT_ID))
    || hasControlCollection(collection.children));
}

/** Feature-report client for the VAXEE Control Center protocol. */
export class VaxeeHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(device: HIDDevice) { this.device = device; }

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === VAXEE_VENDOR_ID
      && PRODUCT_IDS.has(device.productId)
      && hasControlCollection(device.collections);
  }

  get pollIntervalMs(): number { return 30_000; }

  getDpiOptions(): number[] {
    // The Control Center uses one-DPI steps on the 3954 generation, but the
    // current model may be behind a receiver. A 50-DPI grid is common to both.
    return Array.from(
      { length: (VAXEE_DPI_MAX - VAXEE_DPI_MIN) / VAXEE_DPI_STEP + 1 },
      (_, index) => VAXEE_DPI_MIN + index * VAXEE_DPI_STEP,
    );
  }

  getDebounceOptions(): number[] {
    // The vendor page labels these values as click latency.
    return [...DEBOUNCE_MS].sort((a, b) => a - b);
  }

  getSupportedPollingRates(): number[] {
    return [0x1002, 0x2001, 0x2002].includes(this.device.productId)
      ? [500, 1000, 2000, 4000]
      : [500, 1000];
  }

  async open(): Promise<void> {
    if (!VaxeeHidClient.isSupported(this.device)) throw new Error("VAXEE configuration collection is unavailable.");
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> { if (this.device.opened) await this.device.close(); }
  async startNotifications(_onChange?: () => void): Promise<boolean> { return false; }

  async readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      const receiver = VAXEE_RECEIVER_IDS.has(this.device.productId);
      const model = await this.exchange(VAXEE_COMMAND.mousePid, 2, [], 2);
      const mousePid = model[0]! | (model[1]! << 8);
      const activeStage = (await this.exchange(VAXEE_COMMAND.dpiStage, 1, [], 1))[0]!;
      if (activeStage < 1 || activeStage > VAXEE_DPI_STAGE_COUNT) {
        throw new Error(`Invalid VAXEE DPI stage ${activeStage}.`);
      }
      const dpiStages: number[] = [];
      for (let stage = 1; stage <= VAXEE_DPI_STAGE_COUNT; stage += 1) {
        const reply = await this.exchange(VAXEE_COMMAND.dpiValue, 3, [stage], 3, (data) => {
          if (data[0] !== stage) throw new Error(`Invalid VAXEE DPI stage ${data[0]}.`);
        });
        dpiStages.push(reply[1]! | (reply[2]! << 8));
      }
      const activeDpiStage = activeStage - 1;
      const dpi = dpiStages[activeDpiStage]!;
      const pollingRateHz = vaxeePollingRate((await this.exchange(VAXEE_COMMAND.polling, 1, [], 1))[0]!);
      const lodCode = (await this.exchange(VAXEE_COMMAND.lod, 1, [], 1))[0]!;
      if (lodCode !== 1 && lodCode !== 2) throw new Error(`Invalid VAXEE LOD code ${lodCode}.`);
      const batterySteps = (await this.exchange(VAXEE_COMMAND.battery, 1, [], 1))[0]!;
      const charging = (await this.exchange(VAXEE_COMMAND.charging, 1, [], 1))[0]!;
      const optional = <T,>(read: () => Promise<T>): Promise<T | null> => read().catch(() => null);
      const debounceMs = await optional(async () => {
        const index = (await this.exchange(VAXEE_COMMAND.debounce, 1, [], 1))[0]!;
        if (index < 1 || index > DEBOUNCE_MS.length) throw new Error(`Invalid VAXEE debounce index ${index}.`);
        return DEBOUNCE_MS[index - 1]!;
      });
      const tracking = await optional(() => this.readTracking());
      const trackingTrajectory = await optional(async () => {
        const code = (await this.exchange(VAXEE_COMMAND.trajectory, 1, [], 1))[0]!;
        if (code > 1) throw new Error(`Invalid VAXEE trajectory code ${code}.`);
        return code === 0 ? "Smooth" as const : "Stable" as const;
      });
      const firmware = await this.exchange(VAXEE_COMMAND.firmware, 2, [], 2);
      const firmwareString = (firmware[0]! | (firmware[1]! << 8)).toString(16);
      return {
        brand: "VAXEE",
        name: VAXEE_MOUSE_NAMES[mousePid] ? `VAXEE ${VAXEE_MOUSE_NAMES[mousePid]}` : this.device.productName || "VAXEE mouse",
        batteryPercent: batterySteps <= 20 ? batterySteps * 5 : null,
        batteryState: charging ? "Charging" : "Discharging",
        dpi,
        dpiStages,
        activeDpiStage,
        pollingRateHz,
        supportedPollingRates: this.getSupportedPollingRates(),
        debounceMs,
        motionSync: tracking?.motionSync ?? null,
        performanceMode: tracking?.performanceMode ?? null,
        trackingTrajectory,
        activeProfile: null,
        connectionType: receiver ? "Wireless" : "Wired",
        connectionDetail: receiver ? "2.4 GHz receiver" : "USB",
        liftOffDistance: lodCode === 1 ? "Low" : "High",
        supportedLiftOffDistances: ["Low", "High"],
        firmware: [firmwareString],
        ui: {
          family: "vaxee",
          hideUnsupportedPollingRates: true,
          hideAngleSnapping: true,
          hideRippleControl: true,
          hideSignalCard: true,
          hideSleepCard: true,
          defaultDisplayName: "VAXEE mouse",
          dpiStageEditor: {
            maxStages: VAXEE_DPI_STAGE_COUNT,
            countEditable: false,
            minDpi: VAXEE_DPI_MIN,
            maxDpi: VAXEE_DPI_MAX,
            stepDpi: VAXEE_DPI_STEP,
          },
        },
      };
    });
  }

  async setDpi(dpi: number): Promise<number> {
    assertDpi(dpi);
    return this.run(async () => {
      const stage = (await this.exchange(VAXEE_COMMAND.dpiStage, 1, [], 1))[0]!;
      if (stage < 1 || stage > VAXEE_DPI_STAGE_COUNT) throw new Error(`Invalid VAXEE DPI stage ${stage}.`);
      return this.writeDpiStage(stage - 1, dpi);
    });
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    assertStage(stage);
    assertDpi(dpi);
    return this.run(() => this.writeDpiStage(stage, dpi));
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    assertStage(stage);
    return this.run(async () => {
      await this.write(VAXEE_COMMAND.dpiStage, 1, [stage + 1]);
      const confirmed = (await this.exchange(VAXEE_COMMAND.dpiStage, 1, [], 1))[0]!;
      if (confirmed !== stage + 1) throw new Error("VAXEE DPI stage write did not persist.");
      return stage;
    });
  }

  async setPollingRate(rate: number): Promise<number> {
    if (!this.getSupportedPollingRates().includes(rate)) throw new RangeError("Unsupported polling rate for this VAXEE connection.");
    return this.run(async () => {
      if (rate > 1000) {
        const tracking = await this.readTracking();
        if (!tracking.performanceMode) {
          throw new Error("VAXEE standard mode is limited to 1,000 Hz.");
        }
      }
      await this.write(VAXEE_COMMAND.polling, 1, [vaxeePollingCode(rate)]);
      const confirmed = vaxeePollingRate((await this.exchange(VAXEE_COMMAND.polling, 1, [], 1))[0]!);
      if (confirmed !== rate) throw new Error("VAXEE polling-rate write did not persist.");
      return confirmed;
    });
  }

  async setDebounceTime(ms: number): Promise<number> {
    const index = DEBOUNCE_MS.indexOf(ms as (typeof DEBOUNCE_MS)[number]);
    if (index < 0) throw new RangeError("VAXEE click latency must be 0, 2, 3, 4, or 8 ms.");
    return this.run(async () => {
      await this.write(VAXEE_COMMAND.debounce, 1, [index + 1]);
      const confirmed = (await this.exchange(VAXEE_COMMAND.debounce, 1, [], 1))[0]!;
      if (confirmed !== index + 1) throw new Error("VAXEE click latency write did not persist.");
      return ms;
    });
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    return this.run(async () => {
      const current = await this.readTracking();
      await this.writeTracking(current.performanceMode, enabled);
      const confirmed = await this.readTracking();
      if (confirmed.motionSync !== enabled) throw new Error("VAXEE Motion Sync write did not persist.");
      return enabled;
    });
  }

  async setPerformanceMode(enabled: boolean): Promise<boolean> {
    if (!enabled && !VAXEE_RECEIVER_IDS.has(this.device.productId)) {
      throw new RangeError("VAXEE Standard tracking mode is unavailable over USB.");
    }
    return this.run(async () => {
      if (!enabled) {
        const rate = vaxeePollingRate((await this.exchange(VAXEE_COMMAND.polling, 1, [], 1))[0]!);
        if (rate > 1000) {
          throw new RangeError(`VAXEE Standard tracking mode is limited to 1,000 Hz. Lower the polling rate first (current: ${rate.toLocaleString("en-US")} Hz).`);
        }
      }
      const current = await this.readTracking();
      await this.writeTracking(enabled, current.motionSync);
      const confirmed = await this.readTracking();
      if (confirmed.performanceMode !== enabled) throw new Error("VAXEE tracking mode write did not persist.");
      return enabled;
    });
  }

  async setTrackingTrajectory(value: "Smooth" | "Stable"): Promise<"Smooth" | "Stable"> {
    if (value !== "Smooth" && value !== "Stable") {
      throw new RangeError("VAXEE trajectory must be Smooth or Stable.");
    }
    return this.run(async () => {
      const code = value === "Smooth" ? 0 : 1;
      await this.write(VAXEE_COMMAND.trajectory, 1, [code]);
      const confirmed = (await this.exchange(VAXEE_COMMAND.trajectory, 1, [], 1))[0]!;
      if (confirmed !== code) throw new Error("VAXEE trajectory write did not persist.");
      return value;
    });
  }

  async setLiftOffDistance(value: "Low" | "Medium" | "High"): Promise<"Low" | "High"> {
    if (value !== "Low" && value !== "High") throw new RangeError("VAXEE supports Low or High LOD.");
    return this.run(async () => {
      const code = value === "Low" ? 1 : 2;
      await this.write(VAXEE_COMMAND.lod, 1, [code]);
      const confirmed = (await this.exchange(VAXEE_COMMAND.lod, 1, [], 1))[0]!;
      if (confirmed !== code) throw new Error("VAXEE LOD write did not persist.");
      return value;
    });
  }

  private usesTwoByteTracking(): boolean {
    return TWO_BYTE_TRACKING_IDS.has(this.device.productId);
  }

  private async readTracking(): Promise<{ performanceMode: boolean; motionSync: boolean }> {
    if (this.usesTwoByteTracking()) {
      const data = await this.exchange(VAXEE_COMMAND.tracking, 2, [], 2);
      const mode = data[0]!;
      const motion = data[1]!;
      if (mode > 1 || motion > 1) throw new Error(`Invalid VAXEE tracking mode ${mode}/${motion}.`);
      return { performanceMode: mode === 1, motionSync: motion === 1 };
    }
    const combined = (await this.exchange(VAXEE_COMMAND.tracking, 1, [], 1))[0]!;
    if (combined < 1 || combined > 4) throw new Error(`Invalid VAXEE tracking mode ${combined}.`);
    return {
      performanceMode: combined === 1 || combined === 3,
      motionSync: combined === 3 || combined === 4,
    };
  }

  private async writeTracking(performanceMode: boolean, motionSync: boolean): Promise<void> {
    if (this.usesTwoByteTracking()) {
      await this.write(VAXEE_COMMAND.tracking, 2, [performanceMode ? 1 : 0, motionSync ? 1 : 0]);
      return;
    }
    const combined = (performanceMode ? 1 : 2) + (motionSync ? 2 : 0);
    await this.write(VAXEE_COMMAND.tracking, 1, [combined]);
  }

  private async writeDpiStage(stage: number, dpi: number): Promise<number> {
    await this.write(VAXEE_COMMAND.dpiValue, 3, [stage + 1, dpi & 255, dpi >> 8]);
    // The firmware applies a new value to the sensor only when the active
    // stage is selected again. The Control Center does the same.
    const active = (await this.exchange(VAXEE_COMMAND.dpiStage, 1, [], 1))[0]!;
    if (active === stage + 1) {
      await this.write(VAXEE_COMMAND.dpiStage, 1, [stage + 1]);
    }
    const reply = await this.exchange(VAXEE_COMMAND.dpiValue, 3, [stage + 1], 3, (data) => {
      if (data[0] !== stage + 1) throw new Error(`Invalid VAXEE DPI stage ${data[0]}.`);
    });
    const confirmed = reply[1]! | (reply[2]! << 8);
    if (confirmed !== dpi) throw new Error("VAXEE DPI write did not persist.");
    return confirmed;
  }

  private async exchange(
    command: number,
    length: number,
    values: number[],
    responseLength: number,
    validate?: (data: Uint8Array) => void,
  ): Promise<Uint8Array> {
    await this.open();
    let lastError: unknown;
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
      await this.device.sendFeatureReport(VAXEE_REPORT_ID, new Uint8Array(vaxeeRequest(command, length, values)).buffer);
      await new Promise<void>((resolve) => setTimeout(resolve, PAUSE_MS));
      try {
        const data = vaxeeReplyData(await this.device.receiveFeatureReport(VAXEE_REPORT_ID), command, responseLength);
        validate?.(data);
        return data;
      } catch (error) {
        lastError = error;
        if (attempt + 1 < READ_ATTEMPTS) {
          await new Promise<void>((resolve) => setTimeout(resolve, RETRY_MS));
        }
      }
    }
    throw lastError;
  }

  private async write(command: number, length: number, values: number[]): Promise<void> {
    await this.open();
    await this.device.sendFeatureReport(VAXEE_REPORT_ID, new Uint8Array(vaxeeRequest(command, length, values, true)).buffer);
    await new Promise<void>((resolve) => setTimeout(resolve, PAUSE_MS));
    try {
      // Setters verify through the read-back below; some firmware revisions
      // do not answer a write with a feature report.
      await this.device.receiveFeatureReport(VAXEE_REPORT_ID);
    } catch {
      // A missing acknowledgement is not fatal when the read-back succeeds.
    }
  }

  private async run<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}
