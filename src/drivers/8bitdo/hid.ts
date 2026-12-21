import type { MouseStatus } from "../mouse-types.ts";
import {
  EIGHTBITDO_CMD,
  EIGHTBITDO_DPI_STAGE_COUNT,
  EIGHTBITDO_R8_DPI,
  EIGHTBITDO_PRODUCT_IDS,
  EIGHTBITDO_PRODUCT_NAMES,
  EIGHTBITDO_RECEIVER_QUERY,
  EIGHTBITDO_REPORT_ID,
  EIGHTBITDO_USAGE,
  EIGHTBITDO_USAGE_PAGE,
  EIGHTBITDO_VENDOR_ID,
  eightBitDoDecodeReply,
  eightBitDoEncodeActiveDpiWrite,
  eightBitDoEncodeDpiTableWrite,
  eightBitDoEncodeLiftOffWrite,
  eightBitDoEncodePollingWrite,
  eightBitDoIsValidDpi,
  eightBitDoEnabledStages,
  eightBitDoEncodeMouseRead,
  eightBitDoEncodeMouseVersionRead,
  eightBitDoEncodeReceiverRead,
  eightBitDoParseActiveDpi,
  eightBitDoParseDpiTable,
  eightBitDoParseEdition,
  eightBitDoParseFirmwareVersion,
  eightBitDoParseLiftOff,
  eightBitDoParseLink,
  eightBitDoParsePolling,
  type EightBitDoDpiTable,
} from "../../8bitdo/index.ts";

type LiftOff = NonNullable<MouseStatus["liftOffDistance"]>;

/**
 * The receiver answers within a few ms; the mouse's answer travels over the air
 * and reached Bridge's node-hid helper 50–210 ms after the acknowledgement.
 */
const REPLY_TIMEOUT_MS = 1000;
/**
 * Right after a stage change the mouse can miss the next read (seen once on a
 * Retro R8 while restoring the active stage), so settings reads retry.
 */
const READ_ATTEMPTS = 3;
const READ_RETRY_DELAY_MS = 100;

/**
 * 8BitDo Retro R8 through its 2.4 GHz receiver (see `@openmouse/protocol/8bitdo`).
 * Reads link, active DPI, the DPI stage table, polling rate, lift-off, edition
 * and firmware versions. Writes the polling rate, the active stage, stage
 * values and lift-off with the vendor tool's frames, and reads every write
 * back before reporting it.
 */
export class EightBitDoHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private settingsQueue: Promise<unknown> = Promise.resolve();

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== EIGHTBITDO_VENDOR_ID) return false;
    if (!EIGHTBITDO_PRODUCT_IDS.includes(device.productId)) return false;
    const search = (collection: HIDCollectionInfo): boolean =>
      (collection.usagePage === EIGHTBITDO_USAGE_PAGE && collection.usage === EIGHTBITDO_USAGE)
      || collection.children.some(search);
    return device.collections.some(search);
  }

  getDpiOptions(): number[] {
    const options: number[] = [];
    for (let dpi = EIGHTBITDO_R8_DPI.min; dpi <= EIGHTBITDO_R8_DPI.max; dpi += EIGHTBITDO_R8_DPI.step) options.push(dpi);
    return options;
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close();
  }

  async readStatus(): Promise<MouseStatus> {
    await this.open();
    const name = EIGHTBITDO_PRODUCT_NAMES.get(this.device.productId) ?? "8BitDo mouse";
    const link = await this.request(eightBitDoEncodeReceiverRead(EIGHTBITDO_RECEIVER_QUERY.link));
    const linked = link !== null && eightBitDoParseLink(link);
    // The receiver answered but has no mouse: asleep, off, or on Bluetooth.
    const receiverOnly = link !== null && !linked;
    // The receiver answers this itself, so it is read even while the mouse sleeps.
    const receiverVersion = await this.request(eightBitDoEncodeReceiverRead(EIGHTBITDO_RECEIVER_QUERY.version));
    const receiverFirmware = receiverVersion ? eightBitDoParseFirmwareVersion(receiverVersion) : null;

    const base: MouseStatus = {
      brand: "8BitDo",
      name,
      ui: {
        family: "8bitdo",
        settingsReady: linked,
        valuesVerified: false,
        ...(receiverOnly ? { receiverOnly: true } : {}),
        hideUnsupportedPollingRates: true,
        hideProcessingCard: true,
        hideSignalCard: true,
        hideSleepCard: true,
        defaultDisplayName: name,
        dpiStageEditor: {
          maxStages: EIGHTBITDO_DPI_STAGE_COUNT,
          countEditable: false,
          minDpi: EIGHTBITDO_R8_DPI.min,
          maxDpi: EIGHTBITDO_R8_DPI.max,
          stepDpi: EIGHTBITDO_R8_DPI.step,
        },
        // The R8 has no DPI outside its six stages (setDpi edits the active
        // one), so the panel offers the stage editor alone.
        hideSingleDpi: true,
        statusNote: linked
          ? "The receiver does not report the battery; over Bluetooth the system shows it."
          : link === null
            // No reply at all is a receiver problem, which moving the mouse does not fix.
            ? "The receiver did not answer. Unplug it and plug it back in."
            : "The receiver is connected but the mouse is asleep, switched off or on Bluetooth. Move it to wake it.",
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      liftOffDistance: null,
      connectionType: "Wireless",
      connectionDetail: "2.4 GHz receiver",
      firmware: receiverFirmware ? [`Receiver ${receiverFirmware}`] : [],
    };
    if (!linked) return base;

    // The mouse sometimes misses the first read after a write, and the panel
    // reads the status right after each one, so the values it checks retry.
    const active = await this.readMouseRetrying(EIGHTBITDO_CMD.activeDpi);
    const table = await this.readMouseRetrying(EIGHTBITDO_CMD.dpiTable, [0]);
    const polling = await this.readMouseRetrying(EIGHTBITDO_CMD.pollingRate);
    const liftOff = await this.readMouseRetrying(EIGHTBITDO_CMD.liftOff);
    const edition = await this.readMouse(EIGHTBITDO_CMD.edition);
    const mouseVersion = await this.request(eightBitDoEncodeMouseVersionRead());

    const activeDpi = active ? eightBitDoParseActiveDpi(active) : null;
    const dpiTable = table ? eightBitDoParseDpiTable(table) : null;
    const pollingRate = polling ? eightBitDoParsePolling(polling) : null;
    const liftOffLevel = liftOff ? eightBitDoParseLiftOff(liftOff) : null;
    const editionName = edition ? eightBitDoParseEdition(edition) : null;
    const mouseFirmware = mouseVersion ? eightBitDoParseFirmwareVersion(mouseVersion) : null;
    const stages = dpiTable ? eightBitDoEnabledStages(dpiTable) : [];
    // The mouse counts its active stage over all six slots; dpiStages lists
    // only the enabled ones.
    const enabledSlots = dpiTable
      ? dpiTable.stages.map((_, i) => i).filter((i) => dpiTable.stages[i]! > 0 && (dpiTable.enabledMask & (1 << i)) !== 0)
      : [];
    const activeDpiStage = activeDpi ? enabledSlots.indexOf(activeDpi.activeStage) : -1;

    return {
      ...base,
      name: editionName ? `${name} (${editionName})` : name,
      ui: {
        ...base.ui,
        valuesVerified: activeDpi !== null && pollingRate !== null,
        settingsReady: activeDpi !== null && dpiTable !== null && pollingRate !== null,
      },
      dpi: activeDpi?.dpi ?? 0,
      ...(stages.length > 0 ? { dpiStages: stages } : {}),
      ...(activeDpiStage >= 0 ? { activeDpiStage } : {}),
      pollingRateHz: pollingRate?.rateHz ?? 0,
      ...(pollingRate ? { supportedPollingRates: pollingRate.rates } : {}),
      liftOffDistance: liftOffLevel === 1 ? "Low" : liftOffLevel === 2 ? "High" : null,
      supportedLiftOffDistances: ["Low", "High"],
      // "Mouse …" first: it is the version that matters for updates.
      firmware: [...(mouseFirmware ? [`Mouse ${mouseFirmware}`] : []), ...base.firmware],
    };
  }

  setPollingRate(pollingRateHz: number): Promise<number> {
    return this.exclusive(async () => {
      const polling = await this.readPolling();
      const index = polling.rates.indexOf(pollingRateHz);
      if (index < 0) throw new Error(`${pollingRateHz} Hz is not supported; the mouse offers ${polling.rates.join(", ")} Hz.`);
      await this.write(eightBitDoEncodePollingWrite(polling, index), "polling rate");
      const confirmed = await this.readPolling();
      if (confirmed.rateHz !== pollingRateHz) throw new Error(`The mouse kept ${confirmed.rateHz} Hz instead of ${pollingRateHz} Hz.`);
      return confirmed.rateHz;
    });
  }

  setLiftOffDistance(liftOffDistance: LiftOff): Promise<LiftOff> {
    return this.exclusive(async () => {
      const level = liftOffDistance === "Low" ? 1 : liftOffDistance === "High" ? 2 : null;
      if (level === null) throw new Error(`${liftOffDistance} lift-off is not available; the R8 offers Low and High.`);
      await this.write(eightBitDoEncodeLiftOffWrite(level), "lift-off");
      const payload = await this.readMouseRetrying(EIGHTBITDO_CMD.liftOff);
      const confirmed = payload ? eightBitDoParseLiftOff(payload) : null;
      if (confirmed !== level) throw new Error("The mouse did not keep the new lift-off distance.");
      return liftOffDistance;
    });
  }

  /** Selects the active stage, 0-based over the enabled stages (as `dpiStages` lists them). */
  setActiveDpiStage(stage: number): Promise<number> {
    return this.exclusive(async () => {
      const table = await this.readTable(0);
      const slot = this.slotOf(table, stage);
      await this.write(eightBitDoEncodeActiveDpiWrite(slot, table.stages[slot]!), "active DPI stage");
      const active = await this.readActive();
      if (active.activeStage !== slot) throw new Error("The mouse did not switch to the new DPI stage.");
      return stage;
    });
  }

  /** Sets one stage's DPI on both axes; the active DPI follows when it is that stage. */
  setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.exclusive(() => this.writeStageValue(stage, dpi));
  }

  /** Changes the DPI of the active stage. */
  setDpi(dpi: number): Promise<number> {
    return this.exclusive(async () => {
      const table = await this.readTable(0);
      const active = await this.readActive();
      const stage = this.enabledSlots(table).indexOf(active.activeStage);
      if (stage < 0) throw new Error("The active DPI stage is not one of the enabled stages.");
      return await this.writeStageValue(stage, dpi);
    });
  }

  /**
   * Runs one read-modify-write-verify setting change at a time. The setters
   * rewrite whole DPI tables, so two interleaved ones could undo each other;
   * `request` alone only keeps single reports apart.
   */
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.settingsQueue.then(operation);
    this.settingsQueue = run.catch(() => undefined);
    return run;
  }

  private async writeStageValue(stage: number, dpi: number): Promise<number> {
    if (!eightBitDoIsValidDpi(dpi)) {
      throw new Error(`DPI must be ${EIGHTBITDO_R8_DPI.min}-${EIGHTBITDO_R8_DPI.max} in steps of ${EIGHTBITDO_R8_DPI.step}.`);
    }
    const tableX = await this.readTable(0);
    const tableY = await this.readTable(1);
    const slot = this.slotOf(tableX, stage);
    for (const table of [tableX, tableY]) {
      const stages = [...table.stages];
      stages[slot] = dpi;
      await this.write(eightBitDoEncodeDpiTableWrite({ ...table, stages }), "DPI stage");
    }
    const active = await this.readActive();
    if (active.activeStage === slot) await this.write(eightBitDoEncodeActiveDpiWrite(slot, dpi), "active DPI");
    const confirmed = await this.readTable(0);
    if (confirmed.stages[slot] !== dpi) throw new Error(`The mouse kept ${confirmed.stages[slot]} DPI instead of ${dpi}.`);
    return dpi;
  }

  private enabledSlots(table: EightBitDoDpiTable): number[] {
    return table.stages.map((_, i) => i).filter((i) => table.stages[i]! > 0 && (table.enabledMask & (1 << i)) !== 0);
  }

  private slotOf(table: EightBitDoDpiTable, stage: number): number {
    const slots = this.enabledSlots(table);
    const slot = Number.isInteger(stage) ? slots[stage] : undefined;
    if (slot === undefined) throw new Error(`DPI stage must be between 1 and ${slots.length}.`);
    return slot;
  }

  /** A settings read that retries when the mouse does not answer. */
  private async readMouseRetrying(
    command: (typeof EIGHTBITDO_CMD)[keyof typeof EIGHTBITDO_CMD],
    args: readonly number[] = [],
  ): Promise<Uint8Array | null> {
    for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
      const payload = await this.readMouse(command, args);
      if (payload) return payload;
      if (attempt < READ_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, READ_RETRY_DELAY_MS));
    }
    return null;
  }

  private async readTable(axis: 0 | 1): Promise<EightBitDoDpiTable> {
    const payload = await this.readMouseRetrying(EIGHTBITDO_CMD.dpiTable, [axis]);
    const table = payload ? eightBitDoParseDpiTable(payload) : null;
    if (!table || table.axis !== axis) throw new Error("The mouse did not report its DPI stages. Move it to wake it and try again.");
    return table;
  }

  private async readActive() {
    const payload = await this.readMouseRetrying(EIGHTBITDO_CMD.activeDpi);
    const active = payload ? eightBitDoParseActiveDpi(payload) : null;
    if (!active) throw new Error("The mouse did not report its active DPI. Move it to wake it and try again.");
    return active;
  }

  private async readPolling() {
    const payload = await this.readMouseRetrying(EIGHTBITDO_CMD.pollingRate);
    const polling = payload ? eightBitDoParsePolling(payload) : null;
    if (!polling) throw new Error("The mouse did not report its polling rate. Move it to wake it and try again.");
    return polling;
  }

  /** Sends one write and requires the mouse's `01 06 <cmd> 14` confirmation. */
  private async write(report: Uint8Array<ArrayBuffer>, what: string): Promise<void> {
    if ((await this.request(report)) === null) throw new Error(`The mouse did not confirm the ${what} change.`);
  }

  private readMouse(command: (typeof EIGHTBITDO_CMD)[keyof typeof EIGHTBITDO_CMD], args: readonly number[] = []): Promise<Uint8Array | null> {
    return this.request(eightBitDoEncodeMouseRead(command, args));
  }

  /**
   * Sends one report and resolves with the payload of the reply that matches
   * it, or null on a send failure or a timeout. The receiver's immediate
   * `21 06 <cmd>` acknowledgement is skipped like any other unrelated report:
   * the mouse's reply follows it a few ms later, or never when it is asleep.
   * Requests run one at a time so replies cannot be confused.
   */
  private request(report: Uint8Array<ArrayBuffer>): Promise<Uint8Array | null> {
    const run = this.queue.then(() => new Promise<Uint8Array | null>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (value: Uint8Array | null) => {
        if (timer !== undefined) clearTimeout(timer);
        this.device.removeEventListener("inputreport", onReport);
        resolve(value);
      };
      const onReport = (event: HIDInputReportEvent) => {
        if (event.reportId !== EIGHTBITDO_REPORT_ID) return;
        const bytes = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
        const payload = eightBitDoDecodeReply(bytes, report);
        if (payload) finish(new Uint8Array(payload));
      };
      this.device.addEventListener("inputreport", onReport);
      timer = setTimeout(() => finish(null), REPLY_TIMEOUT_MS);
      this.device.sendReport(EIGHTBITDO_REPORT_ID, report).catch(() => finish(null));
    }));
    this.queue = run.catch(() => undefined);
    return run;
  }
}
