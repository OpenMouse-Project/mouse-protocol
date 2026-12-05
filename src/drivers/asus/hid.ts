import type { AsusOmniDevice, AsusOmniInfo, MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.js";

import {
  ASUS_BUTTON_RESET_ORDER,
  ASUS_BUTTONS,
  ASUS_DEBOUNCE_MS,
  ASUS_LOW_BATTERY_WARNINGS,
  ASUS_MICE,
  ASUS_MOUSE_ACTIONS,
  ASUS_MULTIMEDIA_ACTIONS,
  ASUS_OMNI_KEYBOARDS,
  ASUS_OMNI_PRODUCT_ID,
  ASUS_OMNI_REPORT_ID,
  ASUS_OMNI_REPORT_SIZE,
  ASUS_OMNI_USAGE_PAGE,
  ASUS_POLLING_RATES,
  ASUS_REPORT_ID,
  ASUS_REPORT_SIZE,
  ASUS_SLEEP_MINUTES,
  ASUS_USAGE,
  ASUS_USAGE_PAGE,
  ASUS_VENDOR_ID,
  asusOmniBoosterRequest,
  asusOmniDecodeFirmware,
  asusOmniDecodePairedDevices,
  asusOmniDeviceKind,
  asusOmniFirmwareRequest,
  asusOmniPairedDevicesRequest,
  asusOmniPairingModeRequest,
  asusOmniRebootRequest,
  asusOmniUnpairRequest,
  asusDecodeBattery,
  asusDecodePowerInfo,
  asusDecodeDpiColors,
  asusDecodeDpiXY,
  asusDecodeLighting,
  asusDecodeLiftOffDistance,
  asusDecodeProfile,
  asusDecodeSettings,
  asusFactoryResetRequest,
  asusReadPowerInfoRequest,
  asusReadDpiColorsRequest,
  asusReadDpiXYRequest,
  asusReadLiftOffRequest,
  asusReadLightingRequest,
  asusReadProfileRequest,
  asusReadSettingsRequest,
  asusSaveRequest,
  asusSetActiveDpiStageRequest,
  asusSetAngleSnappingRequest,
  asusSetAngleTuningRequest,
  asusSetButtonMappingRequest,
  asusSetDebounceRequest,
  asusSetDpiRequest,
  asusSetLiftOffRequest,
  asusStartSurfaceCalibrationRequest,
  asusSetLightingRequest,
  asusSetLightingSyncRequest,
  asusSetPollingRateRequest,
  asusSetPowerConfigRequest,
  asusSetProfileRequest,
  asusRestorePresetSurfaceRequest,
  type AsusButtonAction,
  type AsusButtonName,
  type AsusLightingEffect,
  type AsusLiftOffDistance,
  type AsusMouseModel,
  type AsusOmniSlot,
  type AsusPowerConfig,
  type AsusPowerInfo,
  type AsusProfile,
  type AsusRawLightingZone,
  type AsusRgb,
  type AsusSettings,
} from "../../asus/index.js";

const RESPONSE_TIMEOUT_MS = 1000;

const UNPAIR_TIMEOUT_MS = 10_000;

/** Manual surface calibration only answers after the firmware has sampled enough movement. */
const SURFACE_CALIBRATION_TIMEOUT_MS = 30_000;

/**
 * After a calibration attempt times out, wait this long for a late reply to
 * arrive while nothing else is listening. Without it, a reply to the timed-out
 * attempt can be picked up as the retry's sample and misread as a failure.
 */
const SURFACE_CALIBRATION_DRAIN_MS = 200;

const UNPAIR_POLL_MS = 500;

const OMNI_NAME = "ROG Omni receiver";

const COLOR_MODES: readonly MouseLightingMode[] = ["Static", "Breathing single", "Reactive", "Wave"];

const BRIGHTNESS_LEVELS = [0, 25, 50, 75, 100] as const;

function copyDataView(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
}

function hasConfigCollection(collections: readonly HIDCollectionInfo[], usagePage: number, reportId: number): boolean {
  return collections.some(
    (collection) =>
      (collection.usagePage === usagePage &&
        collection.usage === ASUS_USAGE &&
        collection.inputReports.some((report) => report.reportId === reportId) &&
        collection.outputReports.some((report) => report.reportId === reportId)) ||
      hasConfigCollection(collection.children, usagePage, reportId),
  );
}

function omniDevice(slot: AsusOmniSlot): AsusOmniDevice {
  const name = ASUS_MICE.get(slot.productId)?.name
    ?? ASUS_OMNI_KEYBOARDS.get(slot.productId)
    ?? `ASUS device 0x${slot.productId.toString(16).padStart(4, "0")}`;
  return { productId: slot.productId, kind: asusOmniDeviceKind(slot), name };
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Delay before re-sending a command the firmware answered with `FF AA`. */
const ASUS_WAKE_RETRY_MS = 40;

/** `FF AA`: the mouse is asleep, out of range, or refused the request. */
class AsusSleepError extends Error {}

/** No reply arrived before the command's timeout. */
class AsusTimeoutError extends Error {}

function hexByte(value: number): string {
  return value.toString(16).padStart(2, "0");
}

function parseHexColor(color: string | null): [number, number, number] {
  const normalized = color ?? "#ff0000";
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(normalized);
  if (!match) {
    throw new Error(`Invalid RGB colour: ${normalized}`);
  }

  return [Number.parseInt(match[1], 16), Number.parseInt(match[2], 16), Number.parseInt(match[3], 16)];
}

export class AsusHidClient {
  readonly device: HIDDevice;

  readonly isOmni: boolean;

  /** On an Omni receiver, the paired mouse from the last pair-list read. */
  private pairedModel: AsusMouseModel | null;

  private mouseReportId = ASUS_REPORT_ID;

  private mouseProductId: number | null = null;

  private booster = false;

  /** False keeps the LEDs on the onboard effect; true hands them to Aura Sync.
   *  Firmware has no read-back, so this is session state only. */
  private lightingSync = false;

  private queue: Promise<unknown> = Promise.resolve();

  constructor(device: HIDDevice) {
    this.isOmni = device.productId === ASUS_OMNI_PRODUCT_ID;
    this.pairedModel = ASUS_MICE.get(device.productId) ?? null;
    if (!this.pairedModel && !this.isOmni) {
      throw new Error(`ASUS product 0x${device.productId.toString(16)} is not supported.`);
    }

    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== ASUS_VENDOR_ID) return false;
    if (device.productId === ASUS_OMNI_PRODUCT_ID) {
      return hasConfigCollection(device.collections, ASUS_OMNI_USAGE_PAGE, ASUS_OMNI_REPORT_ID);
    }
    return ASUS_MICE.has(device.productId) && hasConfigCollection(device.collections, ASUS_USAGE_PAGE, ASUS_REPORT_ID);
  }

  get model(): AsusMouseModel {
    if (!this.pairedModel) {
      throw new Error(`No supported mouse is paired to this ${OMNI_NAME}.`);
    }
    return this.pairedModel;
  }

  private get label(): string {
    return this.pairedModel?.name ?? OMNI_NAME;
  }

  async open(): Promise<void> {
    if (!this.device.opened) {
      await this.device.open();
    }
  }

  async close(): Promise<void> {
    if (this.device.opened) {
      await this.device.close();
    }
  }

  getDpiOptions(): number[] {
    const { minDpi, maxDpi, dpiStep } = this.model;
    const values: number[] = [];
    for (let dpi = minDpi; dpi <= maxDpi; dpi += dpiStep) {
      values.push(dpi);
    }
    return values;
  }

  getSupportedPollingRates(): number[] {
    return ASUS_POLLING_RATES.filter((rate) => this.booster || rate <= 1000);
  }

  private async run<T>(task: () => Promise<T>): Promise<T> {
    const started = this.queue.then(task, task);
    this.queue = started.catch(() => undefined);
    return started;
  }

  /** Report 0 is the mouse's own 64-byte channel; every Omni report is 63 bytes. */
  private payload(request: Uint8Array, reportId: number): ArrayBuffer {
    const size = reportId === ASUS_REPORT_ID ? ASUS_REPORT_SIZE : ASUS_OMNI_REPORT_SIZE;
    const payload = new ArrayBuffer(size);
    new Uint8Array(payload).set(request.subarray(0, size));
    return payload;
  }

  /** Sends `request` and resolves with the first reply echoing its first `matchLength` bytes. */
  private async exchange(request: Uint8Array, matchLength = 3, reportId = this.mouseReportId, timeoutMs = RESPONSE_TIMEOUT_MS): Promise<Uint8Array> {
    return this.run(() => this.exchangeUnqueued(request, matchLength, reportId, timeoutMs));
  }

  /**
   * The body of `exchange` without the queue. Only for tasks already running
   * inside `run()`: taking the queue twice would wait on itself.
   */
  private async exchangeUnqueued(request: Uint8Array, matchLength = 3, reportId = this.mouseReportId, timeoutMs = RESPONSE_TIMEOUT_MS): Promise<Uint8Array> {
    await this.open();
    try {
      return await this.exchangeOnce(request, matchLength, reportId, timeoutMs);
    } catch (error) {
      if (!(error instanceof AsusSleepError)) throw error;
      // The first command after an idle spell is often applied by the firmware but
      // answered with FF AA while the mouse wakes up. One retry absorbs that; a
      // second FF AA is a real refusal.
      await wait(ASUS_WAKE_RETRY_MS);
      return this.exchangeOnce(request, matchLength, reportId, timeoutMs);
    }
  }

  private exchangeOnce(request: Uint8Array, matchLength: number, reportId: number, timeoutMs: number): Promise<Uint8Array> {
    const payload = this.payload(request, reportId);

    return new Promise<Uint8Array>((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timer);
        this.device.removeEventListener("inputreport", listener);
      };

      const listener = (event: HIDInputReportEvent): void => {
        if (event.reportId !== reportId) return;

        const data = copyDataView(event.data);
        if (data.length < payload.byteLength) return;

        if (data[0] === 0xff && data[1] === 0xaa) {
          cleanup();
          reject(new AsusSleepError(`${this.label} is asleep or refused the request.`));
          return;
        }

        for (let i = 0; i < matchLength; i++) {
          if (data[i] !== request[i]) return;
        }

        cleanup();
        resolve(data.subarray(0, payload.byteLength));
      };

      const timer = setTimeout(() => {
        this.device.removeEventListener("inputreport", listener);
        reject(new AsusTimeoutError(`${this.label} did not answer the HID request.`));
      }, timeoutMs);

      this.device.addEventListener("inputreport", listener);

      this.device.sendReport(reportId, payload).catch((error: unknown) => {
        cleanup();
        reject(error);
      });
    });
  }

  /** For receiver commands that GearLink sends without waiting for a reply. */
  private async sendToReceiver(request: Uint8Array): Promise<void> {
    if (!this.isOmni) {
      throw new Error(`The ${this.label} is not a ${OMNI_NAME}.`);
    }

    await this.run(async () => {
      await this.open();
      await this.device.sendReport(ASUS_OMNI_REPORT_ID, this.payload(request, ASUS_OMNI_REPORT_ID));
    });
  }

  /** For mouse commands Gear Link sends without waiting for an acknowledgement. */
  /** Sends without waiting for a reply and without the queue; only for callers inside `run()`. */
  private async sendToMouseUnqueued(request: Uint8Array): Promise<void> {
    await this.open();
    await this.device.sendReport(this.mouseReportId, this.payload(request, this.mouseReportId));
  }

  /** Reads the pair list and switches to whichever supported mouse it names. */
  async readOmniReceiver(): Promise<AsusOmniInfo> {
    const firmware = asusOmniDecodeFirmware(await this.exchange(asusOmniFirmwareRequest(), 2, ASUS_OMNI_REPORT_ID));
    const slots = asusOmniDecodePairedDevices(
      await this.exchange(asusOmniPairedDevicesRequest(), 2, ASUS_OMNI_REPORT_ID),
    );

    const mouse = slots.find((slot) => asusOmniDeviceKind(slot) === "mouse" && ASUS_MICE.has(slot.productId));
    if (!mouse) {
      this.pairedModel = null;
      this.mouseProductId = null;
      this.booster = false;
    } else if (mouse.productId !== this.mouseProductId || mouse.reportId !== this.mouseReportId) {
      this.booster = (await this.exchange(asusOmniBoosterRequest(), 3, mouse.reportId))[4] === 0x01;
      this.pairedModel = { ...ASUS_MICE.get(mouse.productId)!, wireless: true };
      this.mouseReportId = mouse.reportId;
      this.mouseProductId = mouse.productId;
    }

    return { firmware, devices: slots.map(omniDevice) };
  }

  async setOmniPairingMode(enabled: boolean): Promise<void> {
    await this.sendToReceiver(asusOmniPairingModeRequest(enabled));
  }

  /** Resolves once the pair list no longer holds `productId`. */
  async unpairOmniDevice(productId: number): Promise<void> {
    await this.sendToReceiver(asusOmniUnpairRequest(productId));

    const deadline = Date.now() + UNPAIR_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await wait(UNPAIR_POLL_MS);
      const { devices } = await this.readOmniReceiver();
      if (!devices.some((device) => device.productId === productId)) return;
    }

    throw new Error(`The ${OMNI_NAME} still lists device 0x${productId.toString(16)}.`);
  }

  /** The receiver drops off USB and comes back, so this client's device handle ends here. */
  async rebootOmniReceiver(): Promise<void> {
    await this.sendToReceiver(asusOmniRebootRequest());
  }

  private async save(): Promise<void> {
    await this.exchange(asusSaveRequest(), 2);
  }

  private async saveUnqueued(): Promise<void> {
    await this.exchangeUnqueued(asusSaveRequest(), 2);
  }

  private async readSettings(): Promise<AsusSettings> {
    const settings = asusDecodeSettings(this.model, await this.exchange(asusReadSettingsRequest()), this.booster);

    if (this.model.dpiXY) {
      settings.dpiStages = asusDecodeDpiXY(this.model, await this.exchange(asusReadDpiXYRequest()));
    }

    return settings;
  }

  async readDpiColors(): Promise<AsusRgb[]> {
    return asusDecodeDpiColors(this.model, await this.exchange(asusReadDpiColorsRequest()));
  }

  private async readProfile(): Promise<AsusProfile> {
    return asusDecodeProfile(this.model, await this.exchange(asusReadProfileRequest()));
  }

  private async readLiftOffDistance(): Promise<AsusLiftOffDistance> {
    return asusDecodeLiftOffDistance(await this.exchange(asusReadLiftOffRequest(), 2));
  }

  private async readBattery(): Promise<{ percent: number; charging: boolean; power: AsusPowerInfo | null }> {
    const reply = await this.exchange(asusReadPowerInfoRequest(), 2);
    return {
      ...asusDecodeBattery(reply),
      power: this.model.powerConfig ? asusDecodePowerInfo(reply) : null,
    };
  }

  /** Only called from inside the `setPowerConfig` task, which already holds the queue. */
  private async readPowerInfoUnqueued(): Promise<AsusPowerInfo> {
    return asusDecodePowerInfo(await this.exchangeUnqueued(asusReadPowerInfoRequest(), 2));
  }

  private async readLighting(): Promise<MouseLighting[]> {
    return this.run(() => this.readLightingUnqueued());
  }

  /** The body of `readLighting` without the queue, for callers already inside `run()`. */
  private async readLightingUnqueued(): Promise<MouseLighting[]> {
    const { model } = this;
    const replies: Uint8Array[] = [];

    for (let zone = 0; zone < model.zones.length; zone++) {
      replies.push(
        model.lightingAllZones && zone > 0
          ? replies[0]
          : await this.exchangeUnqueued(asusReadLightingRequest(model, zone), 2),
      );
    }

    return replies.map((reply, zone) => this.lightingStatus(asusDecodeLighting(model, reply, zone), zone));
  }

  private lightingStatus(raw: AsusRawLightingZone, zone: number): MouseLighting {
    const { lightingModes, brightnessMax, zones } = this.model;
    const modes = Object.keys(lightingModes) as AsusLightingEffect[];

    return {
      zone: zones[zone],
      modes,
      mode: modes.find((mode) => lightingModes[mode] === raw.mode) ?? "Static",
      color: `#${hexByte(raw.red)}${hexByte(raw.green)}${hexByte(raw.blue)}`,
      color2: null,
      colorModes: COLOR_MODES.filter((mode) => mode in lightingModes),
      dualColorModes: [],
      reactiveModes: [],
      speeds: [],
      speed: null,
      brightness: Math.max(0, Math.min(100, Math.round((raw.brightness * 100) / brightnessMax))),
      brightnessLevels: BRIGHTNESS_LEVELS,
      sync: this.model.lightingSync ? this.lightingSync : undefined,
    };
  }

  async setDpi(dpi: number): Promise<number> {
    const profile = await this.readProfile();
    return this.setDpiStageValue(profile.activeDpiStage, dpi);
  }

  async setDpiStageValue(stage: number, dpi: number, color?: AsusRgb): Promise<number> {
    const { name } = this.model;

    if (!this.getDpiOptions().includes(dpi)) {
      throw new Error(`${dpi} DPI is not supported by the ${name}.`);
    }

    const rgb = color ?? (this.model.dpiColors ? (await this.readDpiColors())[stage] : undefined);

    await this.exchange(asusSetDpiRequest(this.model, stage, dpi, rgb));
    await this.save();

    const stored = (await this.readSettings()).dpiStages[stage];
    if (stored !== dpi) {
      throw new Error(`${name} kept ${stored} DPI instead of ${dpi} DPI.`);
    }

    return stored;
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    await this.exchange(asusSetActiveDpiStageRequest(this.model, stage));
    await this.save();

    if ((await this.readProfile()).activeDpiStage !== stage) {
      throw new Error(`${this.model.name} did not switch to DPI stage ${stage + 1}.`);
    }

    return stage;
  }

  async setPollingRate(rate: number): Promise<number> {
    if (!this.getSupportedPollingRates().includes(rate)) {
      throw new Error(`${rate} Hz is not supported by the ${this.model.name} on this connection.`);
    }

    await this.exchange(asusSetPollingRateRequest(this.model, rate));
    await this.save();

    const confirmed = (await this.readSettings()).pollingRateHz;
    if (confirmed !== rate) {
      throw new Error(`${this.model.name} kept ${confirmed} Hz instead of ${rate} Hz.`);
    }

    return rate;
  }

  async setProfile(profile: number): Promise<number> {
    await this.exchange(asusSetProfileRequest(this.model, profile));
    await this.save();

    if ((await this.readProfile()).onboardProfile !== profile) {
      throw new Error(`${this.model.name} did not switch to profile ${profile}.`);
    }

    return profile;
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    await this.exchange(asusSetAngleSnappingRequest(this.model, enabled));
    await this.save();

    if ((await this.readSettings()).angleSnapping !== enabled) {
      throw new Error(`${this.model.name} did not retain the angle-snapping setting.`);
    }

    return enabled;
  }

  async setAngleTuning(degrees: number): Promise<number> {
    if (!this.model.angleTuning) {
      throw new Error(`The ${this.model.name} has no angle tuning setting.`);
    }

    await this.exchange(asusSetAngleTuningRequest(degrees));
    await this.save();

    const confirmed = (await this.readSettings()).angleTuning;
    if (confirmed !== degrees) {
      throw new Error(`${this.model.name} did not retain the angle tuning setting.`);
    }

    return confirmed;
  }

  async setDebounceTime(milliseconds: number): Promise<number> {
    if (!this.model.debounce) {
      throw new Error(`The ${this.model.name} has no debounce setting.`);
    }

    const normalized = ASUS_DEBOUNCE_MS.reduce<number>(
      (best, value) => (Math.abs(value - milliseconds) < Math.abs(best - milliseconds) ? value : best),
      ASUS_DEBOUNCE_MS[0],
    );

    await this.exchange(asusSetDebounceRequest(this.model, normalized));
    await this.save();

    const confirmed = (await this.readSettings()).debounceMs;
    if (confirmed !== normalized) {
      throw new Error(`${this.model.name} kept ${confirmed} ms debounce instead of ${normalized} ms.`);
    }

    return normalized;
  }

  /** Resolves once no reply has arrived on `reportId` for `quietMs`. Only for callers inside `run()`. */
  private async drainInputUnqueued(quietMs: number, reportId: number): Promise<void> {
    await this.open();
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        this.device.removeEventListener("inputreport", listener);
        resolve();
      };
      const arm = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        timer = setTimeout(finish, quietMs);
      };
      const listener = (event: HIDInputReportEvent): void => {
        if (event.reportId === reportId) arm();
      };
      this.device.addEventListener("inputreport", listener);
      arm();
    });
  }

  /**
   * Gear Link's manual surface calibration. The firmware samples the surface
   * while the user moves the mouse and only replies once it has enough data;
   * `save()` then commits the result. At offset 6 (the seventh byte) the reply
   * is `01` on a usable sample and `fa` when the firmware did not collect
   * enough movement. Gear
   * Link retries that once and never saves the failed sample, so this does the
   * same instead of persisting a run the firmware rejected.
   */
  async calibrateSurface(): Promise<Uint8Array> {
    if (!this.model.surfaceCalibration) {
      throw new Error(`The ${this.model.name} has no surface calibration.`);
    }

    // One task from the lift-off write to the commit. A LOD write arriving
    // between the preparation and the sample would change the sensor state the
    // sample is taken in, so the verified Low would no longer describe it.
    return this.run(async () => {
      // Gear Link writes Low lift-off before every manual run, so start from the
      // same sensor state instead of whatever LOD the user had selected.
      if (this.model.liftOff) await this.setLiftOffDistanceUnqueued("Low");

      // A timed-out attempt can still answer later; drain the channel before the
      // retry so that frame is dropped instead of being read as the new sample.
      let timedOut = false;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (timedOut) await this.drainInputUnqueued(SURFACE_CALIBRATION_DRAIN_MS, this.mouseReportId);
        timedOut = false;

        let response: Uint8Array;
        try {
          response = await this.exchangeUnqueued(
            asusStartSurfaceCalibrationRequest(),
            5,
            this.mouseReportId,
            SURFACE_CALIBRATION_TIMEOUT_MS,
          );
        } catch (error) {
          if (error instanceof AsusTimeoutError && attempt === 0) {
            timedOut = true;
            continue;
          }
          throw error;
        }

        if (response[6] === 0x01) {
          try {
            await this.saveUnqueued();
          } catch {
            // The sample is good but the firmware never confirmed the save, so
            // do not report this as a sampling failure.
            throw new Error(`${this.model.name} sampled the surface but could not save the calibration.`);
          }
          return response;
        }
      }

      throw new Error(`${this.model.name} did not complete surface calibration. Keep moving the mouse and try again.`);
    });
  }

  async setLiftOffDistance(value: "Low" | "Medium" | "High"): Promise<AsusLiftOffDistance> {
    const { name } = this.model;

    if (!this.model.liftOff) {
      throw new Error(`The ${name} has no lift-off setting.`);
    }

    if (value !== "Low" && value !== "High") {
      throw new Error(`${name} only supports Low or High lift-off distance.`);
    }

    await this.exchange(asusSetLiftOffRequest(value), 2);
    await this.save();

    const confirmed = await this.readLiftOffDistance();
    if (confirmed !== value) {
      throw new Error(`${name} kept ${confirmed} lift-off instead of ${value}.`);
    }

    return confirmed;
  }

  /** The body of `setLiftOffDistance` without the queue, for callers already inside `run()`. */
  private async setLiftOffDistanceUnqueued(value: "Low" | "High"): Promise<AsusLiftOffDistance> {
    const { name } = this.model;

    await this.exchangeUnqueued(asusSetLiftOffRequest(value), 2);
    await this.saveUnqueued();

    const confirmed = asusDecodeLiftOffDistance(await this.exchangeUnqueued(asusReadLiftOffRequest(), 2));
    if (confirmed !== value) {
      throw new Error(`${name} kept ${confirmed} lift-off instead of ${value}.`);
    }

    return confirmed;
  }

  /**
   * Writes Gear Link's power page. The firmware keeps one configuration block,
   * so any field left out of `change` keeps the value the mouse reports now.
   *
   * One queued task for the whole read-merge-write. Left as three separate
   * waits, two callers would both start from the same block and the later
   * write would restore the fields the earlier one had just changed.
   */
  async setPowerConfig(change: Partial<AsusPowerConfig>): Promise<AsusPowerInfo> {
    if (!this.model.powerConfig) {
      throw new Error(`The ${this.model.name} has no power settings.`);
    }

    return this.run(async () => {
      const current = await this.readPowerInfoUnqueued();
      const config: AsusPowerConfig = {
        sleepMinutes: change.sleepMinutes === undefined ? current.sleepMinutes : change.sleepMinutes,
        lowBatteryWarning: change.lowBatteryWarning ?? current.lowBatteryWarning,
        batteryType: change.batteryType ?? current.batteryType,
        fullChargeEffect: change.fullChargeEffect ?? current.fullChargeEffect,
      };

      await this.exchangeUnqueued(asusSetPowerConfigRequest(config));
      await this.saveUnqueued();

      const confirmed = await this.readPowerInfoUnqueued();
      if (
        confirmed.sleepMinutes !== config.sleepMinutes ||
        confirmed.lowBatteryWarning !== config.lowBatteryWarning ||
        confirmed.fullChargeEffect !== config.fullChargeEffect
      ) {
        throw new Error(`${this.model.name} did not retain the power settings.`);
      }

      return confirmed;
    });
  }

  /** Hands the LEDs to Aura Sync / Windows Dynamic Lighting (true) or back to the onboard effect (false). */
  async setLightingSync(enabled: boolean): Promise<boolean> {
    if (!this.model.lightingSync) {
      throw new Error(`${this.model.name} has no lighting sync control.`);
    }

    // The write, the local flag and the commit are one visible state change:
    // `setLighting` reads the flag to decide whether to send its own sync frame.
    await this.run(async () => {
      await this.exchangeUnqueued(asusSetLightingSyncRequest(enabled));
      this.lightingSync = enabled;
      await this.saveUnqueued();
    });
    return enabled;
  }

  /**
   * Writes one button assignment and saves it with `50 03`, matching Gear Link.
   * The mouse echoes `51 21` and the mapping is write-only, so this confirms the
   * write was accepted but never reads the assignment back.
   */
  async setButtonBinding(button: AsusButtonName, action: AsusButtonAction): Promise<AsusButtonAction> {
    if (!this.model.buttonMapping) {
      throw new Error(`The ${this.model.name} has no button assignments.`);
    }

    if (button === "left") {
      throw new Error(`The ${this.model.name} keeps left click fixed.`);
    }

    await this.exchange(asusSetButtonMappingRequest(button, action), 6);
    await this.save();
    return action;
  }

  /**
   * Restores every button to its own factory action. Armoury Crate writes all
   * seven, including the locked left click, then saves once.
   */
  async resetButtonBindings(): Promise<void> {
    if (!this.model.buttonMapping) {
      throw new Error(`The ${this.model.name} has no button assignments.`);
    }

    // One task for the whole sequence. A profile switch queued between two of
    // these writes would land half the reset on one profile and the rest on
    // another, and the caller would never see it: every write is acknowledged.
    await this.run(async () => {
      for (const button of ASUS_BUTTON_RESET_ORDER) {
        await this.exchangeUnqueued(asusSetButtonMappingRequest(button, { type: "default" }), 6);
      }
      await this.saveUnqueued();
    });
  }

  /**
   * Gear Link's "reset all profiles": `50 04` + `51 36 00 00 01` + two `50 03`.
   * Neither write carries a per-profile acknowledgement in the capture, so
   * both are sent without waiting and the save confirms the commit.
   */
  async factoryReset(): Promise<void> {
    if (!this.model.factoryReset) {
      throw new Error(`The ${this.model.name} has no factory reset command.`);
    }

    await this.run(async () => {
      await this.sendToMouseUnqueued(asusFactoryResetRequest());
      await this.sendToMouseUnqueued(asusRestorePresetSurfaceRequest());
      await this.saveUnqueued();
      // The capture shows a second save ~47 ms later; keep it so the sequence
      // matches Gear Link frame-for-frame.
      await this.saveUnqueued();
      // 50 04 restores the onboard effects, so Aura Sync is no longer in charge.
      // Same task as the reset: otherwise a sync toggle can land in between and
      // leave the device owning the LEDs while this flag says Aura Sync does.
      this.lightingSync = false;
    });
  }

  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    const { model } = this;
    const zone = model.zones.indexOf(lighting.zone);

    if (zone < 0) {
      throw new Error(`Unknown ${model.name} lighting zone: ${lighting.zone}`);
    }

    if (!lighting.mode) {
      throw new Error("Choose an RGB effect first.");
    }

    const rawMode = model.lightingModes[lighting.mode as AsusLightingEffect];
    if (rawMode === undefined) {
      throw new Error(`Unsupported ${model.name} lighting mode: ${lighting.mode}`);
    }

    let [red, green, blue] = parseHexColor(lighting.color);

    let brightness = Math.max(
      0,
      Math.min(model.brightnessMax, Math.round(((lighting.brightness ?? 100) * model.brightnessMax) / 100)),
    );

    // Gear Link's lighting master switch stores mode 0xF0 with no brightness or colour.
    if (lighting.mode === "Off") {
      brightness = 0;
      [red, green, blue] = [0, 0, 0];
    }

    // Gladius II Spectrum takes fixed red bytes plus its own speed code (0x64 is medium).
    let speed = 0;
    if (lighting.mode === "Spectrum") {
      [red, green, blue] = [0xff, 0x00, 0x00];
      speed = 0x64;
    }

    // One task for the whole write, sync decision included. `setLightingSync`
    // flips the flag only after its own write lands, so reading it outside the
    // queue could send a sync-off frame right behind a sync-on one.
    return this.run(async () => {
      // Only firmware with the sync control understands 51 42; older models
      // would see it as an unknown command.
      if (model.lightingSync) {
        // With sync on the effect is still stored, but Aura Sync drives the LEDs.
        await this.exchangeUnqueued(asusSetLightingSyncRequest(this.lightingSync));
      }
      await this.exchangeUnqueued(asusSetLightingRequest(model, zone, rawMode, brightness, red, green, blue, speed));
      await this.saveUnqueued();

      return (await this.readLightingUnqueued())[zone];
    });
  }

  /** An Omni receiver with no supported mouse: only the receiver card has anything to show. */
  private receiverOnlyStatus(omni: AsusOmniInfo): MouseStatus {
    return {
      brand: "ASUS",
      name: OMNI_NAME,
      ui: {
        family: "asus",
        settingsReady: false,
        statusNote: `No supported mouse is paired to this ${OMNI_NAME}. Pair one under Advanced.`,
        defaultDisplayName: OMNI_NAME,
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      connectionType: "Wireless",
      connectionDetail: OMNI_NAME,
      liftOffDistance: null,
      firmware: [`Receiver ${omni.firmware}`],
      asusOmni: omni,
    };
  }

  async readStatus(): Promise<MouseStatus> {
    const omni = this.isOmni ? await this.readOmniReceiver() : undefined;
    if (omni && !this.pairedModel) {
      return this.receiverOnlyStatus(omni);
    }

    const { model } = this;

    const settings = await this.readSettings();
    const profile = await this.readProfile();
    const liftOffDistance = model.liftOff ? await this.readLiftOffDistance() : null;
    const lightingZones = await this.readLighting();
    const battery = model.battery ? await this.readBattery() : null;
    const power = battery?.power ?? null;

    // The battery read answers 0% while the mouse is asleep.
    const batteryPercent = battery && battery.percent > 0 ? battery.percent : null;
    const sleepTimeout = power ? (power.sleepMinutes === null ? 0 : power.sleepMinutes * 60) : null;

    return {
      brand: "ASUS",
      name: model.name,

      ui: {
        family: "asus",
        settingsReady: true,
        valuesVerified: true,
        hideUnsupportedPollingRates: true,
        showAdvancedSection: true,
        hideSignalCard: true,
        hideSleepCard: true,
        hideMotionSync: true,
        hideRippleControl: true,
        surfaceCalibration: model.surfaceCalibration ? true : undefined,
        powerSettings: model.powerConfig
          ? {
            sleepMinutes: ASUS_SLEEP_MINUTES,
            lowBatteryWarnings: ASUS_LOW_BATTERY_WARNINGS,
          }
          : undefined,
        angleTuningRange: model.angleTuning ? { min: -20, max: 20 } : undefined,
        angleTuningOnPerformance: model.angleTuning ? true : undefined,
        hideAdvancedAngleTuning: model.angleTuning ? true : undefined,
        dpiStageEditor: {
          maxStages: model.dpiStages,
          countEditable: false,
          minDpi: model.minDpi,
          maxDpi: model.maxDpi,
          stepDpi: model.dpiStep,
        },
        statusNote: model.verified
          ? `${model.name} hardware controls are enabled.`
          : `${model.name} support has not been tested on real hardware yet. Every change is read back from the mouse.`,
        defaultDisplayName: model.name,
      },

      batteryPercent,
      batteryVoltageMv: power?.voltageMv ?? null,
      batteryState: battery?.charging ? "Charging" : batteryPercent !== null ? "Discharging" : "Unknown",
      sleepTimeout,
      lowBatteryWarning: power?.lowBatteryWarning ?? null,
      fullChargeEffect: power?.fullChargeEffect ?? null,

      dpi: settings.dpiStages[profile.activeDpiStage],
      dpiStages: settings.dpiStages,
      activeDpiStage: profile.activeDpiStage,

      pollingRateHz: settings.pollingRateHz,
      supportedPollingRates: this.getSupportedPollingRates(),

      activeProfile: profile.onboardProfile,
      profileCount: model.profiles,

      connectionType: model.wireless ? "Wireless" : "Wired",
      connectionDetail: omni ? OMNI_NAME : model.wireless ? "2.4 GHz receiver" : "Wired USB",

      debounceMs: model.debounce ? settings.debounceMs : null,
      angleSnapping: settings.angleSnapping,
      angleTuning: model.angleTuning ? settings.angleTuning : null,

      liftOffDistance,
      supportedLiftOffDistances: model.liftOff ? ["Low", "High"] : [],

      lighting: lightingZones[0],
      lightingZones,

      // Gear Link's remap page. The mapping is write-only, so only the button
      // and action vocabulary ships in the status; the app keeps the last write.
      asusButtons: model.buttonMapping
        ? {
          buttons: ASUS_BUTTONS,
          fixedButtons: ["left"],
          mouseActions: ASUS_MOUSE_ACTIONS,
          multimediaActions: ASUS_MULTIMEDIA_ACTIONS,
        }
        : null,
      // Gear Link's profile panel needs `factoryReset` on top of the per-profile
      // writes every ASUS model shares, so the app gates the panel on this.
      asusFactoryReset: model.factoryReset === true,

      // Mouse and receiver are separate entities: the card compares each one
      // against its own manifest entry instead of blaming the receiver.
      firmware: [
        profile.firmware ? `Mouse ${profile.firmware}` : null,
        omni ? `Receiver ${omni.firmware}` : null,
      ].filter((entry): entry is string => entry !== null),
      asusOmni: omni,
    };
  }
}
