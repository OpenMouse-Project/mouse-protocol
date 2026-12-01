import type { MouseStatus } from "../mouse-types.ts";
import {
  EIGHTBITDO_CMD,
  EIGHTBITDO_PRODUCT_IDS,
  EIGHTBITDO_PRODUCT_NAMES,
  EIGHTBITDO_RECEIVER_QUERY,
  EIGHTBITDO_REPORT_ID,
  EIGHTBITDO_USAGE,
  EIGHTBITDO_USAGE_PAGE,
  EIGHTBITDO_VENDOR_ID,
  eightBitDoDecodeReply,
  eightBitDoEnabledStages,
  eightBitDoEncodeMouseRead,
  eightBitDoEncodeReceiverRead,
  eightBitDoParseActiveDpi,
  eightBitDoParseDpiTable,
  eightBitDoParseEdition,
  eightBitDoParseLiftOff,
  eightBitDoParseLink,
  eightBitDoParsePolling,
} from "../../8bitdo/index.ts";

/**
 * The receiver answers within a few ms; the mouse's answer travels over the air
 * and reached Bridge's node-hid helper 50–210 ms after the acknowledgement.
 */
const REPLY_TIMEOUT_MS = 1000;

/**
 * 8BitDo Retro R8 through its 2.4 GHz receiver (see `@openmouse/protocol/8bitdo`).
 * Read-only on purpose: link, active DPI, the DPI stage table, polling rate,
 * lift-off and edition are verified on hardware; writes are not.
 */
export class EightBitDoHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();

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
    return [];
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

    const base: MouseStatus = {
      brand: "8BitDo",
      name,
      ui: {
        family: "8bitdo",
        settingsReady: false,
        valuesVerified: false,
        pollingReadOnly: true,
        hideUnsupportedPollingRates: true,
        hideProcessingCard: true,
        hideSignalCard: true,
        hideSleepCard: true,
        defaultDisplayName: name,
        statusNote: linked
          ? "Read-only: DPI stages, polling rate and lift-off. The receiver does not report the battery; over Bluetooth the system shows it."
          : "The receiver is connected but the mouse is asleep or switched off. Move it to wake it.",
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      liftOffDistance: null,
      connectionType: "Wireless",
      connectionDetail: "2.4 GHz receiver",
      firmware: [],
    };
    if (!linked) return base;

    const active = await this.readMouse(EIGHTBITDO_CMD.activeDpi);
    const table = await this.readMouse(EIGHTBITDO_CMD.dpiTable, [0]);
    const polling = await this.readMouse(EIGHTBITDO_CMD.pollingRate);
    const liftOff = await this.readMouse(EIGHTBITDO_CMD.liftOff);
    const edition = await this.readMouse(EIGHTBITDO_CMD.edition);

    const activeDpi = active ? eightBitDoParseActiveDpi(active) : null;
    const dpiTable = table ? eightBitDoParseDpiTable(table) : null;
    const pollingRate = polling ? eightBitDoParsePolling(polling) : null;
    const liftOffLevel = liftOff ? eightBitDoParseLiftOff(liftOff) : null;
    const editionName = edition ? eightBitDoParseEdition(edition) : null;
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
      ui: { ...base.ui, valuesVerified: activeDpi !== null && pollingRate !== null },
      dpi: activeDpi?.dpi ?? 0,
      ...(stages.length > 0 ? { dpiStages: stages } : {}),
      ...(activeDpiStage >= 0 ? { activeDpiStage } : {}),
      pollingRateHz: pollingRate?.rateHz ?? 0,
      ...(pollingRate ? { supportedPollingRates: pollingRate.rates } : {}),
      liftOffDistance: liftOffLevel === 1 ? "Low" : liftOffLevel === 2 ? "High" : null,
      supportedLiftOffDistances: ["Low", "High"],
    };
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
