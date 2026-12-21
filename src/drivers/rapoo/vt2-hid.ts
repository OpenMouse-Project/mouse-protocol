import {
  RAPOO_ADDRESS,
  RAPOO_CONFIG_USAGE_PAGE,
  RAPOO_CONNECTION_RECEIVER,
  RAPOO_CONNECTION_WIRED,
  RAPOO_POLLING_RATES,
  RAPOO_VENDOR_ID,
  RAPOO_VT2_ACTIVE_PROFILE,
  RAPOO_VT2_DPI,
  RAPOO_VT2_FEATURE_REPORT_ID,
  RAPOO_VT2_INPUT_REPORT_ID,
  RAPOO_VT2_NAME,
  RAPOO_VT2_OUTPUT_REPORT_ID,
  RAPOO_VT2_PRODUCT_IDS,
  RAPOO_VT2_PROFILE_COUNT,
  RAPOO_VT2_PROFILE_STRIDE,
  RAPOO_VT2_RECEIVER_PRODUCT_ID,
  RAPOO_VT2_USAGE,
  decodeRapooVt2Dpi,
  encodeRapooRead,
  encodeRapooVt2Dpi,
  encodeRapooWrite,
  rapooPollingRateHz,
  rapooVt2FeatureData,
} from "@openmouse/protocol/rapoo";
import type { MouseStatus } from "../mouse-types.ts";

const pollingCodes = new Map(Object.entries(RAPOO_POLLING_RATES).map(([code, hz]) => [hz, Number(code)]));
const dpiOptions = Array.from({ length: RAPOO_VT2_DPI.max / RAPOO_VT2_DPI.step },
  (_, index) => RAPOO_VT2_DPI.min + index * RAPOO_VT2_DPI.step);
const debounceOptions = [...Array.from({ length: 17 }, (_, ms) => ms), 18, 20, 22, 24, 26, 28, 30, 32];
const sleepOptions = Array.from({ length: 119 }, (_, index) => (index + 2) * 60);
const REPORT_HEADER_LENGTH = 7;

interface RegisterChange {
  address: number;
  previous: readonly number[];
  next: readonly number[];
}

function bytes(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

function matches(actual: Uint8Array, expected: readonly number[]): boolean {
  return actual.length === expected.length && expected.every((value, index) => actual[index] === value);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class RapooVt2HidClient {
  readonly device: HIDDevice;
  private readonly wireless: boolean;
  private readonly link: number;
  private queue: Promise<unknown> = Promise.resolve();
  private batteryPercent: number | null = null;
  private listening = false;

  constructor(device: HIDDevice) {
    this.device = device;
    this.wireless = device.productId === RAPOO_VT2_RECEIVER_PRODUCT_ID;
    this.link = this.wireless ? RAPOO_CONNECTION_RECEIVER : RAPOO_CONNECTION_WIRED;
  }

  static isSupported(device: HIDDevice): boolean {
    const hasConfig = (collection: HIDCollectionInfo): boolean =>
      (collection.usagePage === RAPOO_CONFIG_USAGE_PAGE && collection.usage === RAPOO_VT2_USAGE)
      || collection.children.some(hasConfig);
    return device.vendorId === RAPOO_VENDOR_ID && RAPOO_VT2_PRODUCT_IDS.has(device.productId)
      && device.collections.some(hasConfig);
  }

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    if (event.reportId !== RAPOO_VT2_INPUT_REPORT_ID || event.data.byteLength < 8) return;
    const percent = event.data.getUint8(7);
    if (percent <= 100) this.batteryPercent = percent;
  };

  private async open(): Promise<void> {
    if (!RapooVt2HidClient.isSupported(this.device)) throw new Error("The Rapoo VT2 configuration collection is unavailable.");
    if (!this.device.opened) await this.device.open();
    if (!this.listening) {
      this.device.addEventListener("inputreport", this.onInputReport);
      this.listening = true;
    }
  }

  async close(): Promise<void> {
    return this.run(async () => {
      if (this.listening) this.device.removeEventListener("inputreport", this.onInputReport);
      this.listening = false;
      this.batteryPercent = null;
      if (this.device.opened) await this.device.close();
    });
  }

  getDpiOptions(): number[] { return [...dpiOptions]; }
  getPollingRateOptions(): number[] { return [...pollingCodes.keys()].sort((a, b) => a - b); }
  getDebounceOptions(): number[] { return [...debounceOptions]; }
  getSleepOptions(): number[] { return [...sleepOptions]; }

  readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      await this.open();

      const settings = await this.readSettings().catch(() => null);
      return {
        brand: "Rapoo",
        name: RAPOO_VT2_NAME,
        ui: {
          family: "rapoo-vt2",
          defaultDisplayName: RAPOO_VT2_NAME,
          settingsReady: settings !== null,
          valuesVerified: settings !== null,
          hideUnsupportedPollingRates: true,
          hideSignalCard: true,
          showAdvancedSection: true,
          forceShowBattery: true,
          dpiStageEditor: {
            maxStages: RAPOO_VT2_DPI.stages,
            minDpi: RAPOO_VT2_DPI.min,
            maxDpi: RAPOO_VT2_DPI.max,
            stepDpi: RAPOO_VT2_DPI.step,
          },
          ...(settings ? {} : { statusNote: "Wake the Rapoo VT2 to read its settings." }),
        },
        dpi: 0,
        pollingRateHz: 0,
        activeProfile: null,
        batteryPercent: this.batteryPercent,
        batteryState: "Unknown",
        liftOffDistance: null,
        connectionType: this.wireless ? "Wireless" : "Wired",
        connectionDetail: this.wireless ? "2.4 GHz receiver" : "USB",
        firmware: [],
        ...settings,
      };
    });
  }

  setDpi(dpi: number, dpiY = dpi): Promise<number> {
    return this.updateProfile(async (base) => {
      const stage = (await this.read(base + RAPOO_ADDRESS.activeStage, 1))[0];
      await this.writeStage(base, stage, dpi, dpiY);
      return dpi;
    });
  }

  setDpiStageAxes(stage: number, x: number, y: number): Promise<void> {
    return this.updateProfile((base) => this.writeStage(base, stage, x, y));
  }

  setActiveDpiStage(stage: number): Promise<number> {
    return this.updateProfile(async (base) => {
      await this.checkStage(base, stage);
      await this.write(base + RAPOO_ADDRESS.activeStage, [stage]);
      return stage;
    });
  }

  setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > RAPOO_VT2_DPI.stages) {
      return Promise.reject(new RangeError(`Unsupported Rapoo VT2 DPI stage count: ${count}`));
    }
    return this.updateProfile(async (base) => {
      const activeAddress = base + RAPOO_ADDRESS.activeStage;
      const countAddress = base + RAPOO_ADDRESS.dpiX + 14;
      const active = (await this.read(activeAddress, 1))[0];
      const [highest] = await this.read(countAddress, 1);
      if (active > highest || highest >= RAPOO_VT2_DPI.stages) throw new Error("Invalid Rapoo VT2 DPI stage indices.");

      const changes: RegisterChange[] = [];
      if (active >= count) changes.push({ address: activeAddress, previous: [active], next: [count - 1] });
      if (count - 1 > highest) {
        // Existing disabled slots keep their programmed values. Seed an
        // uninitialized slot from the last valid slot before enabling it.
        for (const axis of [RAPOO_ADDRESS.dpiX, RAPOO_ADDRESS.dpiY]) {
          const address = base + axis;
          const values = await this.read(address, count * 2);
          const view = new DataView(values.buffer, values.byteOffset, values.byteLength);
          for (let stage = highest + 1; stage < count; stage += 1) {
            const offset = stage * 2;
            const dpi = view.getUint16(offset, true);
            if (dpi >= RAPOO_VT2_DPI.min && dpi <= RAPOO_VT2_DPI.max) continue;
            changes.push({
              address: address + offset,
              previous: [...values.subarray(offset, offset + 2)],
              next: [...values.subarray(highest * 2, highest * 2 + 2)],
            });
          }
        }
      }
      if (count - 1 !== highest) changes.push({ address: countAddress, previous: [highest], next: [count - 1] });
      await this.writeChanges(changes);
      return count;
    });
  }

  setPollingRate(hz: number): Promise<number> {
    const code = pollingCodes.get(hz);
    if (code === undefined) return Promise.reject(new RangeError(`Unsupported Rapoo VT2 polling rate: ${hz}`));
    return this.updateProfile(async (base) => {
      await this.write(base + RAPOO_ADDRESS.performance, [code]);
      return hz;
    });
  }

  setMotionSync(enabled: boolean): Promise<boolean> {
    return this.updateProfile(async (base) => {
      await this.write(base + RAPOO_ADDRESS.sensor + 1, [enabled ? 1 : 0]);
      return enabled;
    });
  }

  setAngleSnapping(enabled: boolean): Promise<boolean> { return this.setCorrection(1, enabled); }
  setRippleControl(enabled: boolean): Promise<boolean> { return this.setCorrection(2, enabled); }

  setAngleTuning(degrees: number): Promise<number> {
    if (!Number.isInteger(degrees) || Math.abs(degrees) > 30) {
      return Promise.reject(new RangeError(`Unsupported Rapoo VT2 sensor angle: ${degrees}`));
    }
    return this.updateProfile(async (base) => {
      await this.write(base + RAPOO_ADDRESS.angle, [degrees & 0xff]);
      return degrees;
    });
  }

  setSleepTimeout(seconds: number): Promise<number> {
    if (!sleepOptions.includes(seconds)) {
      return Promise.reject(new RangeError(`Unsupported Rapoo VT2 sleep timeout: ${seconds}`));
    }
    return this.updateProfile(async (base) => {
      await this.write(base + RAPOO_ADDRESS.timing + 2, [seconds / 60]);
      return seconds;
    });
  }

  setDebounceTime(ms: number): Promise<number> {
    if (!debounceOptions.includes(ms)) return Promise.reject(new RangeError(`Unsupported Rapoo VT2 debounce: ${ms}`));
    return this.updateProfile(async (base) => {
      // The shared slider controls press debounce. Release has its own byte.
      await this.write(base + RAPOO_ADDRESS.timing, [ms]);
      return ms;
    });
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private updateProfile<T>(update: (base: number) => Promise<T>): Promise<T> {
    return this.run(async () => {
      await this.open();
      return update(await this.profileOffset());
    });
  }

  private async profileOffset(): Promise<number> {
    const [profile] = await this.read(RAPOO_VT2_ACTIVE_PROFILE, 1);
    if (profile >= RAPOO_VT2_PROFILE_COUNT) throw new Error(`Invalid Rapoo VT2 profile: ${profile}`);
    return profile * RAPOO_VT2_PROFILE_STRIDE;
  }

  private async readSettings(): Promise<Partial<MouseStatus>> {
    const base = await this.profileOffset();
    const performance = await this.read(base + RAPOO_ADDRESS.performance, 6);
    const x = await this.read(base + RAPOO_ADDRESS.dpiX, 17);
    const y = await this.read(base + RAPOO_ADDRESS.dpiY, 14);
    const dpi = decodeRapooVt2Dpi(x, y);
    const pollingRateHz = rapooPollingRateHz(performance[0]);
    if (!dpi || pollingRateHz === null) throw new Error("Invalid Rapoo VT2 settings reply.");
    const timing = await this.read(base + RAPOO_ADDRESS.timing, 5).catch(() => null);
    if (await this.profileOffset() !== base) throw new Error("The Rapoo VT2 profile changed during the read.");

    return {
      dpi: dpi.x[dpi.active],
      dpiStages: dpi.x,
      dpiStagesY: dpi.y,
      supportsSeparateDpiAxes: true,
      activeDpiStage: dpi.active,
      pollingRateHz,
      supportedPollingRates: this.getPollingRateOptions(),
      motionSync: performance[5] !== 0,
      ...(timing ? {
        debounceMs: timing[0],
        sleepTimeout: timing[2] * 60,
        angleSnapping: (timing[3] & 1) === 0,
        rippleControl: (timing[3] & 2) === 0,
        angleTuning: new DataView(timing.buffer, timing.byteOffset, timing.byteLength).getInt8(4),
      } : {}),
    };
  }

  private async checkStage(base: number, stage: number): Promise<void> {
    const [highestStage] = await this.read(base + RAPOO_ADDRESS.dpiX + 14, 1);
    if (!Number.isInteger(stage) || stage < 0 || stage > highestStage || stage >= RAPOO_VT2_DPI.stages) {
      throw new RangeError(`Unsupported Rapoo VT2 DPI stage: ${stage}`);
    }
  }

  private async writeStage(base: number, stage: number, dpiX: number, dpiY: number): Promise<void> {
    const x = encodeRapooVt2Dpi(dpiX);
    const y = encodeRapooVt2Dpi(dpiY);
    await this.checkStage(base, stage);
    const xAddress = base + RAPOO_ADDRESS.dpiX + stage * 2;
    const yAddress = base + RAPOO_ADDRESS.dpiY + stage * 2;
    const oldX = await this.read(xAddress, 2);
    const oldY = await this.read(yAddress, 2);
    const changes: RegisterChange[] = [];
    if (!matches(oldX, x)) changes.push({ address: xAddress, previous: [...oldX], next: x });
    if (!matches(oldY, y)) changes.push({ address: yAddress, previous: [...oldY], next: y });
    await this.writeChanges(changes);
  }

  private async writeChanges(changes: readonly RegisterChange[]): Promise<void> {
    const attempted: RegisterChange[] = [];
    try {
      for (const change of changes) {
        attempted.push(change);
        await this.write(change.address, change.next);
      }
    } catch (error) {
      const errors = [error];
      for (const change of attempted.reverse()) {
        try {
          const current = await this.read(change.address, change.previous.length);
          if (!matches(current, change.previous)) await this.write(change.address, change.previous);
        } catch (rollbackError) {
          errors.push(rollbackError);
        }
      }
      if (errors.length > 1) {
        throw new AggregateError(errors, "The Rapoo VT2 write failed and could not be fully restored.");
      }
      throw error;
    }
  }

  private setCorrection(mask: number, enabled: boolean): Promise<boolean> {
    return this.updateProfile(async (base) => {
      const address = base + RAPOO_ADDRESS.timing + 3;
      const [flags] = await this.read(address, 1);
      await this.write(address, [enabled ? flags & ~mask : flags | mask]);
      return enabled;
    });
  }

  private read(address: number, length: number): Promise<Uint8Array> {
    return this.exchange(encodeRapooRead(address, length, this.link).slice(0, REPORT_HEADER_LENGTH), length);
  }

  private async write(address: number, data: readonly number[]): Promise<void> {
    const frame = encodeRapooWrite(address, data, this.link).slice(0, REPORT_HEADER_LENGTH + data.length);
    await this.exchange(frame, 0);
    if (!matches(await this.read(address, data.length), data)) {
      throw new Error(`Rapoo VT2 write did not verify at 0x${address.toString(16)}.`);
    }
  }

  private async exchange(frame: Uint8Array, length: number): Promise<Uint8Array> {
    await this.device.sendReport(RAPOO_VT2_OUTPUT_REPORT_ID, frame.buffer as ArrayBuffer);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await wait(attempt > 0 ? 100 : this.wireless ? 10 : 1);
      const report = await this.device.receiveFeatureReport(RAPOO_VT2_FEATURE_REPORT_ID).catch(() => null);
      const data = report ? rapooVt2FeatureData(bytes(report), length) : null;
      if (data) return data;
    }
    throw new Error("The Rapoo VT2 did not return a valid feature report.");
  }
}
