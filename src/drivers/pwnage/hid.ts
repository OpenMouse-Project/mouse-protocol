import type { MouseStatus } from "../mouse-types.ts";
import {
  PWNAGE_DEBOUNCE_MAX_MS,
  PWNAGE_DPI_MAX,
  PWNAGE_DPI_MIN,
  PWNAGE_DPI_STEP,
  PWNAGE_LOD_LEVELS,
  PWNAGE_MAX_STAGES,
  PWNAGE_PACKET_LENGTH,
  PWNAGE_POLLING_RATES,
  PWNAGE_PRODUCTS,
  PWNAGE_REPORT_ID,
  PWNAGE_SLEEP_MAX_S,
  PWNAGE_SLEEP_MIN_S,
  PWNAGE_SLEEP_OPTIONS,
  PWNAGE_STATUS_ASLEEP,
  PWNAGE_STATUS_OK,
  PWNAGE_VENDOR_ID,
  PwnageCommand,
  pwnageDecodeBattery,
  pwnageDecodeDpiStages,
  pwnageDecodeLod,
  pwnageDecodePollingRate,
  pwnageDecodeSleep,
  pwnageGetActiveDpiRequest,
  pwnageGetBatteryRequest,
  pwnageGetDebounceRequest,
  pwnageGetDpiStagesRequest,
  pwnageGetFirmwareRequest,
  pwnageGetFlagRequest,
  pwnageGetLodRequest,
  pwnageGetPollingRequest,
  pwnageGetSleepRequest,
  pwnageNormalizeReply,
  pwnageSetActiveDpiRequest,
  pwnageSetDebounceRequest,
  pwnageSetDpiStagesRequest,
  pwnageSetFlagRequest,
  pwnageSetLodRequest,
  pwnageSetPollingRequest,
  pwnageSetSleepRequest,
  type PwnageLodLevel,
  type PwnageProduct,
} from "../../pwnage/index.ts";

const POLL_DELAY_MS = 20;
const POLLS_PER_SEND = 25;
const SENDS = 5;

export class PwnageHidClient {
  readonly device: HIDDevice;
  private opQueue: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(() => {
      if (this.closed) throw new Error("Device closed.");
      return fn();
    }, () => {
      if (this.closed) throw new Error("Device closed.");
      return fn();
    });
    this.opQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== PWNAGE_VENDOR_ID) return false;
    if (!PWNAGE_PRODUCTS.has(device.productId)) return false;
    return device.collections.some((collection) =>
      collection.featureReports.some(
        (report) =>
          report.reportId === PWNAGE_REPORT_ID &&
          report.items.reduce((bits, item) => bits + item.reportSize * item.reportCount, 0) ===
            PWNAGE_PACKET_LENGTH * 8,
      ),
    );
  }

  private get product(): PwnageProduct {
    const product = PWNAGE_PRODUCTS.get(this.device.productId);
    if (!product) {
      throw new Error(`Unrecognized Pwnage product id 0x${this.device.productId.toString(16)}.`);
    }
    return product;
  }

  isWirelessPath(): boolean {
    return this.product.wireless;
  }

  get pollIntervalMs(): number {
    return this.isWirelessPath() ? 10_000 : 30_000;
  }

  getDpiOptions(): number[] {
    const values: number[] = [];
    for (let dpi = PWNAGE_DPI_MIN; dpi <= PWNAGE_DPI_MAX; dpi += PWNAGE_DPI_STEP) values.push(dpi);
    return values;
  }

  getSleepOptions(): number[] {
    return [...PWNAGE_SLEEP_OPTIONS];
  }

  async open(): Promise<void> {
    this.closed = false;
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.opQueue;
    if (this.device.opened) await this.device.close();
  }

  async readStatus(): Promise<MouseStatus> {
    return this.serialize(() => this.readStatusLocked());
  }

  private async readStatusLocked(): Promise<MouseStatus> {
    const { model, wireless } = this.product;
    const firmware = await this.optional(() => this.readFirmware());
    const batteryReply = await this.transact(pwnageGetBatteryRequest());
    const { charging, percent } = pwnageDecodeBattery(batteryReply);
    const pollingRateHz = await this.readPollingRate();
    const { stages, active } = await this.readDpiStages();
    const liftOffDistance = await this.optional(() => this.readLiftOffDistance());
    const sleepTimeout = await this.optional(() => this.readSleep());
    const debounceMs = await this.optional(() => this.readDebounce());
    const motionSync = await this.optional(() => this.readFlag(PwnageCommand.getMotionSync));
    const angleSnapping = await this.optional(() => this.readFlag(PwnageCommand.getAngleSnap));
    const rippleControl = await this.optional(() => this.readFlag(PwnageCommand.getRippleControl));

    return {
      brand: "Pwnage",
      name: `Pwnage ${model}`,
      batteryPercent: percent,
      batteryState: charging ? (percent !== null && percent >= 100 ? "Full" : "Charging") : "Discharging",
      dpi: stages[active - 1]?.[0] ?? 800,
      pollingRateHz,
      supportedPollingRates: [...PWNAGE_POLLING_RATES],
      activeProfile: null,
      connectionType: wireless ? "Wireless" : "Wired",
      connectionDetail: wireless ? "2.4 GHz receiver · XVI protocol" : "USB · XVI protocol",
      motionSync,
      debounceMs,
      sleepTimeout,
      angleSnapping,
      rippleControl,
      performanceMode: null,
      liftOffDistance,
      supportedLiftOffDistances: [...PWNAGE_LOD_LEVELS],
      firmware: firmware ? [`Mouse ${firmware}`] : [],
      dpiStages: stages.map(([x]) => x),
      activeDpiStage: active - 1,
      ui: {
        family: "pwnage-xvi",
        showAdvancedSection: true,
        hideUnsupportedPollingRates: true,
        hideRippleControl: false,
        forceShowBattery: false,
        defaultDisplayName: `Pwnage ${model}`,
        dpiStageEditor: {
          maxStages: PWNAGE_MAX_STAGES,
          countEditable: false,
          minDpi: PWNAGE_DPI_MIN,
          maxDpi: PWNAGE_DPI_MAX,
          stepDpi: PWNAGE_DPI_STEP,
        },
      },
    };
  }

  async setDpi(dpi: number): Promise<number> {
    if (!this.getDpiOptions().includes(dpi)) {
      throw new Error(`The ${this.product.model} takes ${PWNAGE_DPI_MIN}-${PWNAGE_DPI_MAX} DPI in steps of ${PWNAGE_DPI_STEP}.`);
    }
    return this.serialize(async () => {
      const { stages, active } = await this.readDpiStages();
      if (stages.length === 0) throw new Error(`The ${this.product.model} reported no DPI stages.`);
      stages[active - 1] = [dpi, dpi];
      await this.transact(pwnageSetDpiStagesRequest(stages));
      const confirmed = (await this.readDpiStages()).stages[active - 1]?.[0];
      if (confirmed !== dpi) {
        throw new Error(`The ${this.product.model} kept ${confirmed ?? "an unknown"} DPI instead of ${dpi} DPI.`);
      }
      return confirmed;
    });
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    if (!Number.isInteger(dpi) || dpi < PWNAGE_DPI_MIN || dpi > PWNAGE_DPI_MAX || dpi % PWNAGE_DPI_STEP !== 0) {
      throw new Error(`The ${this.product.model} takes ${PWNAGE_DPI_MIN}-${PWNAGE_DPI_MAX} DPI in steps of ${PWNAGE_DPI_STEP}.`);
    }
    return this.serialize(async () => {
      const { stages } = await this.readDpiStages();
      if (stage < 0 || stage >= stages.length) {
        throw new Error(`This mouse does not have a DPI stage ${stage + 1}.`);
      }
      const nextStages = stages.map(([x, y], idx): [number, number] =>
        idx === stage ? [dpi, y === x ? dpi : y] : [x, y],
      );
      await this.transact(pwnageSetDpiStagesRequest(nextStages));
      const confirmed = (await this.readDpiStages()).stages[stage]?.[0];
      if (confirmed !== dpi) {
        throw new Error(`The ${this.product.model} kept ${confirmed ?? "an unknown"} DPI on stage ${stage + 1} instead of ${dpi} DPI.`);
      }
      return confirmed;
    });
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    return this.serialize(async () => {
      const { stages } = await this.readDpiStages();
      if (!Number.isInteger(stage) || stage < 0 || stage >= stages.length) {
        throw new Error(`This mouse does not have a DPI stage ${stage + 1}.`);
      }
      await this.transact(pwnageSetActiveDpiRequest(stage));
      const confirmed = ((await this.transact(pwnageGetActiveDpiRequest()))[7] ?? 1) - 1;
      if (confirmed !== stage) {
        throw new Error(`The ${this.product.model} kept DPI stage ${confirmed + 1} active instead of stage ${stage + 1}.`);
      }
      return confirmed;
    });
  }

  async setPollingRate(rate: number): Promise<number> {
    if (!PWNAGE_POLLING_RATES.includes(rate)) {
      throw new Error(`The ${this.product.model} does not support ${rate} Hz.`);
    }
    return this.serialize(async () => {
      await this.transact(pwnageSetPollingRequest(rate));
      const confirmed = await this.readPollingRate();
      if (confirmed !== rate) {
        throw new Error(`The ${this.product.model} kept ${confirmed} Hz instead of ${rate} Hz.`);
      }
      return confirmed;
    });
  }

  async setLiftOffDistance(value: NonNullable<MouseStatus["liftOffDistance"]>): Promise<NonNullable<MouseStatus["liftOffDistance"]>> {
    if (!PWNAGE_LOD_LEVELS.includes(value as PwnageLodLevel)) {
      throw new Error(`The ${this.product.model} offers only Low, Medium, and High lift-off distances.`);
    }
    return this.serialize(async () => {
      await this.transact(pwnageSetLodRequest(value as PwnageLodLevel));
      const confirmed = await this.readLiftOffDistance();
      if (confirmed !== value) {
        throw new Error(`The ${this.product.model} kept ${confirmed ?? "an unknown"} LOD instead of ${value}.`);
      }
      return confirmed;
    });
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    if (!Number.isInteger(seconds) || seconds < PWNAGE_SLEEP_MIN_S || seconds > PWNAGE_SLEEP_MAX_S) {
      throw new Error(`The ${this.product.model} sleeps after ${PWNAGE_SLEEP_MIN_S}-${PWNAGE_SLEEP_MAX_S} seconds.`);
    }
    return this.serialize(async () => {
      await this.transact(pwnageSetSleepRequest(seconds));
      const confirmed = await this.readSleep();
      if (confirmed !== seconds) {
        throw new Error(`The ${this.product.model} kept ${confirmed ?? "no"} sleep timeout instead of ${seconds} s.`);
      }
      return confirmed;
    });
  }

  async setDebounceTime(milliseconds: number): Promise<number> {
    if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > PWNAGE_DEBOUNCE_MAX_MS) {
      throw new Error(`The ${this.product.model} takes 0-${PWNAGE_DEBOUNCE_MAX_MS} ms of debounce.`);
    }
    return this.serialize(async () => {
      await this.transact(pwnageSetDebounceRequest(milliseconds));
      const confirmed = await this.readDebounce();
      if (confirmed !== milliseconds) {
        throw new Error(`The ${this.product.model} kept ${confirmed} ms debounce instead of ${milliseconds} ms.`);
      }
      return confirmed;
    });
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    return this.writeFlag(PwnageCommand.setMotionSync, PwnageCommand.getMotionSync, enabled, "Motion Sync");
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    return this.writeFlag(PwnageCommand.setAngleSnap, PwnageCommand.getAngleSnap, enabled, "angle snapping");
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    return this.writeFlag(PwnageCommand.setRippleControl, PwnageCommand.getRippleControl, enabled, "ripple control");
  }

  private async optional<T>(read: () => Promise<T>): Promise<T | null> {
    if (this.closed) throw new Error("Device closed.");
    try {
      return await read();
    } catch (error) {
      if (this.closed) throw error;
      return null;
    }
  }

  private async readFirmware(): Promise<string | null> {
    const reply = await this.transact(pwnageGetFirmwareRequest());
    if (reply[5] !== PwnageCommand.getFirmware) return null;
    return `${reply[6]}.${reply[7]}.${reply[8]}.${reply[9]}`;
  }

  private async readPollingRate(): Promise<number> {
    return pwnageDecodePollingRate(await this.transact(pwnageGetPollingRequest()));
  }

  private async readLiftOffDistance(): Promise<PwnageLodLevel | null> {
    return pwnageDecodeLod(await this.transact(pwnageGetLodRequest()));
  }

  private async readSleep(): Promise<number | null> {
    return pwnageDecodeSleep(await this.transact(pwnageGetSleepRequest()));
  }

  private async readDebounce(): Promise<number> {
    return (await this.transact(pwnageGetDebounceRequest()))[7] ?? 0;
  }

  private async readDpiStages(): Promise<{ stages: Array<[number, number]>; active: number }> {
    const stages = pwnageDecodeDpiStages(await this.transact(pwnageGetDpiStagesRequest()));
    const active = (await this.transact(pwnageGetActiveDpiRequest()))[7] ?? 1;
    return { stages, active: Math.min(Math.max(active, 1), Math.max(stages.length, 1)) };
  }

  private async readFlag(
    command:
      | typeof PwnageCommand.getAngleSnap
      | typeof PwnageCommand.getMotionSync
      | typeof PwnageCommand.getRippleControl,
  ): Promise<boolean> {
    return (await this.transact(pwnageGetFlagRequest(command)))[7] === 1;
  }

  private async writeFlag(
    setCommand:
      | typeof PwnageCommand.setAngleSnap
      | typeof PwnageCommand.setMotionSync
      | typeof PwnageCommand.setRippleControl,
    getCommand:
      | typeof PwnageCommand.getAngleSnap
      | typeof PwnageCommand.getMotionSync
      | typeof PwnageCommand.getRippleControl,
    enabled: boolean,
    label: string,
  ): Promise<boolean> {
    return this.serialize(async () => {
      await this.transact(pwnageSetFlagRequest(setCommand, enabled));
      const confirmed = await this.readFlag(getCommand);
      if (confirmed !== enabled) {
        throw new Error(`The ${this.product.model} kept ${label} ${confirmed ? "on" : "off"}.`);
      }
      return confirmed;
    });
  }

  private async transact(request: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
    if (this.closed) throw new Error("Device closed.");
    await this.open();
    for (let send = 0; send < SENDS; send += 1) {
      if (this.closed) throw new Error("Device closed.");
      await this.device.sendFeatureReport(PWNAGE_REPORT_ID, request);
      for (let poll = 0; poll < POLLS_PER_SEND; poll += 1) {
        if (this.closed) throw new Error("Device closed.");
        await new Promise((resolve) => globalThis.setTimeout(resolve, POLL_DELAY_MS));
        if (this.closed) throw new Error("Device closed.");
        const view = await this.device.receiveFeatureReport(PWNAGE_REPORT_ID);
        const reply = pwnageNormalizeReply(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
        if (reply[4] !== request[4] || reply[5] !== request[5]) continue;
        if (reply[0] === PWNAGE_STATUS_OK) return reply;
        if (reply[0] === PWNAGE_STATUS_ASLEEP) {
          throw new Error(`The ${this.product.model} is asleep or out of range. Move it, then retry.`);
        }
        if ((reply[0] ?? 0) > PWNAGE_STATUS_OK) break;
      }
    }
    throw new Error(`The ${this.product.model} did not answer command 0x${request[5]!.toString(16)}.`);
  }
}
