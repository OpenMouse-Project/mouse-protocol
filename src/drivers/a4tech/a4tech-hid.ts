import type { MouseStatus } from "../mouse-types.ts";
import {
  A4TECH_COMMAND,
  A4TECH_PAYLOAD_LENGTH,
  A4TECH_PRODUCT_IDS,
  A4TECH_REPORT_ID,
  A4TECH_REPORT_LENGTH,
  A4TECH_R36_ULTRA_FAMILY,
  A4TECH_USAGE_PAGE,
  A4TECH_VENDOR_ID,
  a4techLinkedPreset,
  a4techParseInfo,
  a4techParseStatus,
  a4techR36UltraPollingCode,
  a4techR36UltraPollingRate,
  a4techRequestLevel,
  a4techSensitivityRequest,
  type A4TechStatus,
} from "@openmouse/protocol/a4tech";

const PRODUCT_IDS = new Set<number>(A4TECH_PRODUCT_IDS);

/** Polls between a status request and the input report it produces. */
const STATUS_WAIT_MS = 150;
/** How long a status request waits before retrying. */
const STATUS_ATTEMPTS = 4;

function hasConfigCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some(
    (collection) =>
      collection.usagePage === A4TECH_USAGE_PAGE &&
      collection.featureReports.some((report) => report.reportId === A4TECH_REPORT_ID),
  ) || collections.some((collection) => hasConfigCollection(collection.children));
}

/** Write a full 64-byte feature frame, starting with the report id. */
function frame(...fields: number[]): Uint8Array {
  const bytes = new Uint8Array(A4TECH_REPORT_LENGTH);
  bytes.set(fields.slice(0, A4TECH_REPORT_LENGTH));
  return bytes;
}

/**
 * A4Tech Bloody configuration client, report 7 on the `ff32` vendor
 * collection.
 *
 * Everything the mouse reports travels as a feature report; the one exception
 * is the `07 01` status report, which arrives as an input report after a
 * `0x06` request and is what the active sensitivity and rate are read from.
 *
 * Verified on an R36 Ultra (`09da:fa38`, family 0x0438, firmware 0x15): the
 * device identifies itself, the active preset and rate are read back, and DPI
 * and polling-rate writes take effect and are confirmed by the status report.
 * Battery and lighting have no confirmed command on this firmware, so the
 * status carries neither.
 */
export class A4techHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private latestStatus: Uint8Array | null = null;
  /** Last status the mouse answered with, used to re-enter the settings channel. */
  private lastKnownStatus: A4TechStatus | null = null;

  constructor(device: HIDDevice) {
    this.device = device;
    device.addEventListener("inputreport", this.onInputReport);
  }

  static isSupported(device: HIDDevice): boolean {
    return (
      device.vendorId === A4TECH_VENDOR_ID &&
      PRODUCT_IDS.has(device.productId) &&
      hasConfigCollection(device.collections)
    );
  }

  /**
   * The status report describes the mouse only right after it was asked: a
   * second read of the cached handle comes back all zeros once the mouse
   * idles. A background poll would therefore replace real settings with blank
   * ones, so this client never polls and the panel re-reads on its own.
   */
  get pollIntervalMs(): number {
    return 0;
  }

  getDpiOptions(): number[] {
    return Array.from({ length: 60 }, (_, index) => 100 + index * 100);
  }

  getSupportedPollingRates(): number[] {
    return [1000, 2000];
  }

  async open(): Promise<void> {
    if (!A4techHidClient.isSupported(this.device)) {
      throw new Error("A4Tech configuration collection is unavailable.");
    }
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    // After any queued operation, so none reopens the device once it is closed.
    await this.serialize(async () => {
      if (this.device.opened) await this.device.close();
    });
  }

  async startNotifications(): Promise<boolean> {
    return false;
  }

  /** CPI the vendor slider shows for a status report: the middle of the code's bucket. */
  private reportedCpi(status: A4TechStatus): number {
    return (status.code + 1) * 44 - 22;
  }

  /** Last `07 01` status report seen, or null before one arrives. */
  getRawStatusReport(): Uint8Array | null {
    return this.latestStatus?.slice() ?? null;
  }

  async readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      const info = await this.verifiedInfo();
      const status = await this.requestStatusWithRecovery(this.lastKnownStatus);
      if (!status) throw new Error("The A4Tech mouse did not answer the status request.");
      this.lastKnownStatus = status;
      const rate = a4techR36UltraPollingRate(status.pollingCode);
      if (rate === null) throw new Error(`Unknown A4Tech polling code 0x${status.pollingCode.toString(16)}.`);
      const cpi = this.reportedCpi(status);
      return {
        brand: "A4Tech",
        name: this.device.productName || "A4Tech Bloody mouse",
        // This firmware answers no battery opcode and stores no battery record
        // (see docs/a4tech-r36-ultra.md), so the panel shows no reading rather
        // than a made-up one.
        batteryPercent: null,
        batteryState: "Unknown",
        dpi: cpi,
        pollingRateHz: rate,
        supportedPollingRates: this.getSupportedPollingRates(),
        activeProfile: status.level,
        connectionType: "Wireless",
        connectionDetail: "2.4 GHz receiver",
        firmware: [info.firmware.toString(16).toUpperCase()],
        liftOffDistance: null,
        ui: {
          family: "a4tech",
          hideLodLow: false,
          hideSignalCard: true,
          hideSleepCard: true,
          forceShowBattery: false,
          hideSingleDpi: false,
          statusNote: "Battery and lighting have no confirmed command on this firmware.",
          pollingNote: "1000 Hz or 2000 Hz, set by the receiver.",
          defaultDisplayName: "A4Tech Bloody mouse",
        },
      };
    });
  }

  /**
   * Select the preset that carries `dpi` on the current level count, then read
   * the mouse back and return the CPI it reports.
   */
  async setDpi(dpi: number): Promise<number> {
    if (!Number.isInteger(dpi) || dpi < 100 || dpi > 6000) {
      throw new RangeError("A4Tech DPI must be an integer in 100..6000.");
    }
    return this.run(async () => {
      const preset = a4techLinkedPreset(dpi);
      await this.verifiedInfo();
      const status = await this.requestStatusWithRecovery(this.lastKnownStatus);
      if (!status) throw new Error("The A4Tech mouse did not answer the status request.");
      this.lastKnownStatus = status;
      // An unknown rate stops the write: guessing one would change it.
      const hz = a4techR36UltraPollingRate(status.pollingCode);
      const rate = hz === null ? null : a4techR36UltraPollingCode(hz);
      if (rate === null) throw new Error("The A4Tech mouse reports no known polling rate.");
      await this.write(
        frame(
          A4TECH_REPORT_ID,
          A4TECH_COMMAND.sensitivity,
          ...a4techSensitivityRequest(status.levelCount, a4techRequestLevel(status), preset, rate),
        ),
      );
      const confirmed = await this.requestStatus();
      if (!confirmed) throw new Error("The A4Tech mouse did not confirm the DPI change.");
      if (confirmed.code !== preset.code) {
        throw new Error("A4Tech DPI write did not persist.");
      }
      this.lastKnownStatus = confirmed;
      return this.reportedCpi(confirmed);
    });
  }

  async setPollingRate(rate: number): Promise<number> {
    const code = a4techR36UltraPollingCode(rate);
    if (code === null) throw new RangeError("This A4Tech connection supports 1000 Hz and 2000 Hz.");
    return this.run(async () => {
      await this.verifiedInfo();
      const status = await this.requestStatusWithRecovery(this.lastKnownStatus);
      if (!status) throw new Error("The A4Tech mouse did not answer the status request.");
      this.lastKnownStatus = status;
      const preset = { scaleX: status.scaleX, scaleY: status.scaleY, code: status.code };
      await this.write(
        frame(
          A4TECH_REPORT_ID,
          A4TECH_COMMAND.sensitivity,
          ...a4techSensitivityRequest(status.levelCount, a4techRequestLevel(status), preset, code),
        ),
      );
      const confirmed = await this.requestStatus();
      if (!confirmed) throw new Error("The A4Tech mouse did not confirm the polling change.");
      const measured = a4techR36UltraPollingRate(confirmed.pollingCode);
      if (measured !== rate) throw new Error("A4Tech polling-rate write did not persist.");
      this.lastKnownStatus = confirmed;
      return measured;
    });
  }

  /**
   * Keep the newest `07 01` status report. WebHID strips the report id from
   * `data`, but a synthetic or platform edge may keep it, so accept both
   * layouts instead of assuming one.
   */
  private onInputReport = (event: HIDInputReportEvent): void => {
    const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    let full: Uint8Array;
    if (event.reportId === A4TECH_REPORT_ID) {
      full = new Uint8Array(1 + data.length);
      full[0] = A4TECH_REPORT_ID;
      full.set(data, 1);
    } else if (data[0] === A4TECH_REPORT_ID) {
      full = data.slice();
    } else {
      return;
    }
    if (a4techParseStatus(full)) this.latestStatus = full;
  };

  /** The identity reply, refusing any family other than the verified R36 Ultra one. */
  private async verifiedInfo() {
    const info = a4techParseInfo(await this.exchange(A4TECH_COMMAND.info));
    if (info.family !== A4TECH_R36_ULTRA_FAMILY) {
      throw new Error(`Unverified A4Tech configuration family 0x${info.family.toString(16)}.`);
    }
    return info;
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const task = this.queue.then(action, action);
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private run<T>(action: () => Promise<T>): Promise<T> {
    return this.serialize(async () => {
      await this.open();
      return action();
    });
  }

  private async write(bytes: Uint8Array): Promise<void> {
    await this.device.sendFeatureReport(A4TECH_REPORT_ID, bytes.slice(1, A4TECH_PAYLOAD_LENGTH + 1));
  }

  /**
   * Send one opcode and return the reply with its report id restored.
   *
   * WebHID hands back the payload without the report id, while the codec
   * parsers take a full frame; this reconciles the two so a parser sees the
   * same bytes the hardware put on the wire.
   */
  private async exchange(opcode: number): Promise<Uint8Array> {
    await this.write(frame(A4TECH_REPORT_ID, opcode));
    const reply = await this.device.receiveFeatureReport(A4TECH_REPORT_ID);
    const payload = new Uint8Array(reply.buffer, reply.byteOffset, reply.byteLength);
    if (payload[0] === A4TECH_REPORT_ID) return payload;
    const full = new Uint8Array(1 + payload.length);
    full[0] = A4TECH_REPORT_ID;
    full.set(payload, 1);
    return full;
  }

  /**
   * Turn status reporting on, ask for one status report and read what the
   * mouse pushed, then turn reporting off again. The answer arrives as an
   * input report, which is why the feature reply after `0x06` stays empty.
   */
  private async requestStatus(): Promise<A4TechStatus | null> {
    this.latestStatus = null;
    await this.write(frame(A4TECH_REPORT_ID, A4TECH_COMMAND.statusReporting, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01));
    try {
      for (let attempt = 0; attempt < STATUS_ATTEMPTS; attempt += 1) {
        await this.write(frame(A4TECH_REPORT_ID, A4TECH_COMMAND.status));
        await new Promise((resolve) => setTimeout(resolve, STATUS_WAIT_MS));
        const parsed = this.latestStatus ? a4techParseStatus(this.latestStatus) : null;
        if (parsed) return parsed;
      }
      return null;
    } finally {
      await this.write(frame(A4TECH_REPORT_ID, A4TECH_COMMAND.statusReporting));
    }
  }

  /**
   * Ask for the status, and if the mouse answers with a stream of raw packets
   * instead of a settings report, put it back into the settings channel.
   *
   * Measured on an R36 Ultra: after the vendor utility or a session on the
   * USB cable the input report carries unrelated bytes (the settings fields
   * look like `84 2f 00 0d 0c ..`), and a single sensitivity write returns it
   * to the documented layout. The write repeats the values the caller already
   * had, so a recovery never changes a setting.
   */
  private async requestStatusWithRecovery(known: A4TechStatus | null): Promise<A4TechStatus | null> {
    const status = await this.requestStatus();
    if (status) return status;
    if (!known) return null;
    await this.write(
      frame(
        A4TECH_REPORT_ID,
        A4TECH_COMMAND.sensitivity,
        ...a4techSensitivityRequest(known.levelCount, a4techRequestLevel(known), known, known.pollingCode),
      ),
    );
    return this.requestStatus();
  }
}

/** Frame helper for tests; production code always starts with the report id. */
export { frame as a4techFrame };
