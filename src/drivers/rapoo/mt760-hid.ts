import {
  RAPOO_CONFIG_REPORT_ID,
  RAPOO_CONFIG_USAGE,
  RAPOO_CONFIG_USAGE_PAGE,
  RAPOO_CONNECTION_RECEIVER,
  RAPOO_CONNECTION_WIRED,
  RAPOO_MT760_ADDRESS,
  RAPOO_MT760_DPI,
  RAPOO_MT760_NAME,
  RAPOO_MT760_POLLING_RATES,
  RAPOO_MT760_PRODUCT_IDS,
  RAPOO_MT760_READ_LENGTH,
  RAPOO_MT760_RECEIVER_PRODUCT_ID,
  RAPOO_NOTIFY_REPORT_ID,
  RAPOO_VENDOR_ID,
  decodeRapooMt760Battery,
  decodeRapooMt760Notification,
  decodeRapooMt760Settings,
  encodeRapooBatteryQuery,
  encodeRapooRead,
  encodeRapooWrite,
  rapooMt760ActiveStageWrite,
  rapooMt760Block,
  rapooMt760DpiWrite,
  rapooMt760Holds,
  rapooMt760PollingWrite,
  rapooMt760StageCountWrite,
  type RapooMt760Blocks,
  type RapooMt760Notification,
  type RapooMt760Settings,
  type RapooMt760Write,
} from "@openmouse/protocol/rapoo";
import type { MouseStatus } from "../mouse-types.ts";

/**
 * Rapoo MT760, on the same 0xBA channel as the VT9 Pro (see ./hid.ts).
 *
 * Answers come back through GET_REPORT(Input), which WebHID does not have, so
 * the settings need OpenMouse Bridge. In a plain browser nothing is sent: the
 * driver only listens for the 0xBB reports the mouse sends by itself.
 *
 * DPI stages and polling rate can be changed through the receiver. Over the cable the
 * driver only reads, because no write was ever tried there.
 */

/** The GET_REPORT(Input) call OpenMouse Bridge adds to `HIDDevice`. */
interface NativeTransport {
  receiveInputReport(reportId: number): Promise<DataView>;
}

/**
 * How long to wait for each try of a read. The mouse gives one answer per
 * command and reading takes it: reading too early returns a busy and loses the
 * answer, so it is read once, late enough. An awake mouse needed 10-20 ms; the
 * retries use the 450 ms that every capture waited.
 */
const READ_WAITS_MS = [100, 450, 450] as const;
const WRITE_WAIT_MS = 450;
/** After a refresh that failed, the next ones try once until one works. */
const RETRY_WAITS_MS = [450] as const;

/** Writes to change the stage count: the DPI button can undo the first one. */
const STAGE_COUNT_WRITES = 4;

/** Why a read gave no settings. */
type ReadFailure = "silent" | "unrecognised";

const FAILURE_NOTES: Readonly<Record<ReadFailure, string>> = {
  silent: "The mouse did not answer. Move it to wake it up. If that does not help, update OpenMouse Bridge.",
  unrecognised: "The mouse answered with settings OpenMouse does not recognise, so they are not shown and cannot be changed.",
};

type PrepareWrite = (blocks: RapooMt760Blocks, settings: RapooMt760Settings) => RapooMt760Write;

const dpiOptions = Array.from(
  { length: (RAPOO_MT760_DPI.max - RAPOO_MT760_DPI.min) / RAPOO_MT760_DPI.step + 1 },
  (_, index) => RAPOO_MT760_DPI.min + index * RAPOO_MT760_DPI.step,
);

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function asBytes(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

export class RapooMt760HidClient {
  readonly device: HIDDevice;
  private readonly wireless: boolean;
  private readonly connection: number;
  /** One command at a time: an answer does not say which command it is for. */
  private queue: Promise<unknown> = Promise.resolve();
  private listening = false;
  private onChange: (() => void) | null = null;
  private notification: RapooMt760Notification | null = null;
  /** From the last answer or notification, whichever came later. */
  private batteryPercent: number | null = null;
  /** Why the last refresh gave no settings; null while they can be read. */
  private failure: ReadFailure | null = null;

  constructor(device: HIDDevice) {
    this.device = device;
    this.wireless = device.productId === RAPOO_MT760_RECEIVER_PRODUCT_ID;
    this.connection = this.wireless ? RAPOO_CONNECTION_RECEIVER : RAPOO_CONNECTION_WIRED;
  }

  static isSupported(device: HIDDevice): boolean {
    const hasConfig = (collection: HIDCollectionInfo): boolean =>
      (collection.usagePage === RAPOO_CONFIG_USAGE_PAGE && collection.usage === RAPOO_CONFIG_USAGE)
      || collection.children.some(hasConfig);
    return device.vendorId === RAPOO_VENDOR_ID
      && RAPOO_MT760_PRODUCT_IDS.has(device.productId)
      && device.collections.some(hasConfig);
  }

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    if (event.reportId !== RAPOO_NOTIFY_REPORT_ID) return;
    const notification = decodeRapooMt760Notification(asBytes(event.data));
    if (!notification) return;
    this.notification = notification;
    this.batteryPercent = notification.batteryPercent ?? this.batteryPercent;
    // The mouse is awake, so the next refresh may try as often as it needs.
    this.failure = null;
    // Told once the current command is done, so that a refresh is not refused
    // for being in the middle of one and always reads the new stage.
    void this.queue.then(() => { setTimeout(() => this.onChange?.(), 0); });
  };

  /** Calls `onChange` when the mouse reports a DPI change by itself. */
  startNotifications(onChange?: () => void): Promise<boolean> {
    return this.run(async () => {
      await this.openDevice();
      this.onChange = onChange ?? null;
      return true;
    });
  }

  /** Queued, or a close during it would leave the device open. */
  open(): Promise<void> {
    return this.run(() => this.openDevice());
  }

  /** Only from `run`. */
  private async openDevice(): Promise<void> {
    if (!RapooMt760HidClient.isSupported(this.device)) {
      throw new Error("The Rapoo MT760 configuration collection is unavailable.");
    }
    if (!this.device.opened) await this.device.open();
    if (!this.listening) {
      this.device.addEventListener("inputreport", this.onInputReport);
      this.listening = true;
    }
  }

  /** Queued, or a command still waiting would open the device again. */
  close(): Promise<void> {
    return this.run(async () => {
      if (this.listening) this.device.removeEventListener("inputreport", this.onInputReport);
      this.listening = false;
      this.onChange = null;
      this.notification = null;
      this.batteryPercent = null;
      this.failure = null;
      if (this.device.opened) await this.device.close();
    });
  }

  getDpiOptions(): number[] { return [...dpiOptions]; }
  getPollingRateOptions(): number[] { return [...RAPOO_MT760_POLLING_RATES]; }

  readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      await this.openDevice();
      const native = this.nativeTransport();
      const settings = native ? await this.readSettings(native) : null;
      return this.status(settings, native !== null);
    });
  }

  /** Change the stage in use. */
  setDpi(dpi: number): Promise<number> {
    return this.write((blocks, { activeStage }) => rapooMt760DpiWrite(blocks, activeStage, dpi)).then(() => dpi);
  }

  setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.write((blocks) => rapooMt760DpiWrite(blocks, stage, dpi)).then(() => dpi);
  }

  setActiveDpiStage(stage: number): Promise<number> {
    return this.write((blocks) => rapooMt760ActiveStageWrite(blocks, stage)).then(() => stage);
  }

  setDpiStageCount(count: number): Promise<number> {
    return this.run(async () => {
      for (let write = 0; write < STAGE_COUNT_WRITES; write += 1) {
        // The stage in use may be one of those switched off. Then it moves
        // first, and again if the DPI button brings it back in between.
        const { stageCount, activeStage } = await this.apply((blocks, before) =>
          Number.isInteger(count) && count >= 1 && before.activeStage >= count
            ? rapooMt760ActiveStageWrite(blocks, count - 1)
            : rapooMt760StageCountWrite(blocks, count));
        // A press just before the count write can leave it on one switched off.
        if (stageCount === count && activeStage < count) return count;
      }
      throw new Error("The Rapoo MT760 stage count could not be set: its DPI button kept moving the active stage.");
    });
  }

  setPollingRate(hz: number): Promise<number> {
    return this.write((blocks) => rapooMt760PollingWrite(blocks, hz)).then(() => hz);
  }

  private status(settings: RapooMt760Settings | null, native: boolean): MouseStatus {
    const pollingRateHz = this.wireless ? settings?.receiverHz : settings?.wiredHz;
    const statusNote = this.statusNote(settings !== null, native);
    return {
      brand: "Rapoo",
      name: RAPOO_MT760_NAME,
      ui: {
        family: "rapoo-mt760",
        defaultDisplayName: RAPOO_MT760_NAME,
        settingsReady: settings !== null && this.wireless,
        valuesVerified: settings !== null,
        pollingReadOnly: !this.wireless,
        hideUnsupportedPollingRates: true,
        hideProcessingCard: true,
        hideSignalCard: true,
        hideSleepCard: true,
        forceShowBattery: true,
        // DPI only exists as the stage table on this mouse.
        hideSingleDpi: true,
        dpiStageEditor: {
          maxStages: RAPOO_MT760_DPI.stages,
          countEditable: this.wireless,
          minDpi: RAPOO_MT760_DPI.min,
          maxDpi: RAPOO_MT760_DPI.max,
          stepDpi: RAPOO_MT760_DPI.step,
        },
        ...(statusNote ? { statusNote } : {}),
      },
      batteryPercent: this.batteryPercent,
      batteryState: "Unknown",
      dpi: settings?.storedStages[settings.activeStage] ?? this.notification?.dpi ?? 0,
      ...(settings ? {
        dpiStages: settings.storedStages.slice(0, settings.stageCount),
        dpiStoredStages: settings.storedStages,
        activeDpiStage: settings.activeStage,
      } : {}),
      pollingRateHz: pollingRateHz ?? 0,
      supportedPollingRates: this.getPollingRateOptions(),
      activeProfile: null,
      liftOffDistance: null,
      connectionType: this.wireless ? "Wireless" : "Wired",
      connectionDetail: this.wireless ? "2.4 GHz receiver" : "USB",
      firmware: [],
    };
  }

  private statusNote(readable: boolean, native: boolean): string | null {
    if (!native) {
      return "Reading this mouse's settings needs OpenMouse Bridge. Without it, only the DPI and battery the mouse reports by itself are shown: press its DPI button to update them.";
    }
    if (!readable) return FAILURE_NOTES[this.failure ?? "silent"];
    return this.wireless ? null : "Read-only over the cable. Use the 2.4 GHz receiver to change settings.";
  }

  private nativeTransport(): NativeTransport | null {
    const candidate = this.device as unknown as Partial<NativeTransport>;
    return typeof candidate.receiveInputReport === "function" ? candidate as NativeTransport : null;
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The settings and battery for a refresh, or null while the mouse is silent. */
  private async readSettings(native: NativeTransport): Promise<RapooMt760Settings | null> {
    const blocks = await this.readBlocks(native, this.failure ? RETRY_WAITS_MS : READ_WAITS_MS);
    this.failure = typeof blocks === "string" ? blocks : null;
    if (blocks !== "silent") this.batteryPercent = await this.readBattery(native) ?? this.batteryPercent;
    return typeof blocks === "string" ? null : decodeRapooMt760Settings(blocks);
  }

  private async readBattery(native: NativeTransport): Promise<number | null> {
    for (const waitMs of READ_WAITS_MS) {
      const report = await this.exchange(native, encodeRapooBatteryQuery(this.connection), waitMs);
      const percent = report && decodeRapooMt760Battery(report);
      if (percent !== null) return percent;
    }
    return null;
  }

  /** Both blocks, read again until they agree with each other and with `accept`. */
  private async readBlocks(
    native: NativeTransport,
    waits: readonly number[] = READ_WAITS_MS,
    accept: (blocks: RapooMt760Blocks) => boolean = () => true,
  ): Promise<RapooMt760Blocks | ReadFailure> {
    let failure: ReadFailure = "silent";
    const read = async (address: number, waitMs: number): Promise<Uint8Array | null> => {
      const frame = encodeRapooRead(address, RAPOO_MT760_READ_LENGTH, this.connection);
      const report = await this.exchange(native, frame, waitMs);
      return report && rapooMt760Block(report);
    };
    for (const waitMs of waits) {
      const polling = await read(RAPOO_MT760_ADDRESS.polling, waitMs);
      const dpi = polling && await read(RAPOO_MT760_ADDRESS.dpi, waitMs);
      if (!polling || !dpi) continue;
      const blocks = { polling, dpi };
      if (decodeRapooMt760Settings(blocks) && accept(blocks)) return blocks;
      failure = "unrecognised";
    }
    return failure;
  }

  private write(prepare: PrepareWrite): Promise<RapooMt760Settings> {
    return this.run(() => this.apply(prepare));
  }

  /**
   * Read the current bytes, send one write and read it back. The write is never
   * repeated: what counts is the read-back, not the mouse's OK. Only from `run`.
   */
  private async apply(prepare: PrepareWrite): Promise<RapooMt760Settings> {
    if (!this.wireless) throw new Error("The Rapoo MT760 is read-only over the cable. Use its 2.4 GHz receiver.");
    const native = this.nativeTransport();
    if (!native) throw new Error("Changing Rapoo MT760 settings needs OpenMouse Bridge.");
    await this.openDevice();

    const before = await this.readBlocks(native);
    if (typeof before === "string") throw new Error(FAILURE_NOTES[before]);
    const settings = decodeRapooMt760Settings(before)!;
    this.failure = null;
    const write = prepare(before, settings);
    if (rapooMt760Holds(before, write)) return settings;

    await this.exchange(native, encodeRapooWrite(write.address, write.data, this.connection), WRITE_WAIT_MS);
    const after = await this.readBlocks(native, READ_WAITS_MS, (blocks) => rapooMt760Holds(blocks, write));
    if (typeof after === "string") {
      throw new Error("The Rapoo MT760 did not confirm the change. Check its settings before trying again.");
    }
    return decodeRapooMt760Settings(after)!;
  }

  /** Send one command and read its one answer. Null when there is none to read. */
  private async exchange(native: NativeTransport, frame: Uint8Array, waitMs: number): Promise<Uint8Array | null> {
    try {
      await this.device.sendReport(RAPOO_CONFIG_REPORT_ID, frame.buffer as ArrayBuffer);
      await wait(waitMs);
      return asBytes(await native.receiveInputReport(RAPOO_CONFIG_REPORT_ID));
    } catch {
      return null;
    }
  }
}
