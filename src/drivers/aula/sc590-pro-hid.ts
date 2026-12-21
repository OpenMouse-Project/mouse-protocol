import {
  SC590_PRO_CHIP_3311,
  SC590_PRO_COMMAND,
  SC590_PRO_DPI_BLOCK_BYTES,
  SC590_PRO_DPI_LIMITS,
  SC590_PRO_DPI_OPTIONS,
  SC590_PRO_HIGH_DPI_LIMITS,
  SC590_PRO_HIGH_DPI_STAGE,
  SC590_PRO_PAYLOAD_BYTES,
  SC590_PRO_POLLING_CODES,
  SC590_PRO_POLLING_RATES,
  SC590_PRO_RECEIVER_ID,
  SC590_PRO_REPORT_ID,
  SC590_PRO_STATUS_BYTES,
  SC590_PRO_USAGE,
  SC590_PRO_USAGE_PAGE,
  SC590_PRO_VENDOR_ID,
  SC590_PRO_WIRED_ID,
  decodeSc590ProDpi,
  decodeSc590ProReply,
  decodeSc590ProStatus,
  encodeSc590ProReport,
  setSc590ProActiveDpiStage,
  setSc590ProStageDpi,
} from "../../aula/index.js";
import type { MouseStatus } from "../mouse-types.js";

export const SC590_PRO_WIRED_FILTER = {
  vendorId: SC590_PRO_VENDOR_ID,
  productId: SC590_PRO_WIRED_ID,
  usagePage: SC590_PRO_USAGE_PAGE,
  usage: SC590_PRO_USAGE,
};

export const SC590_PRO_RECEIVER_FILTER = { ...SC590_PRO_WIRED_FILTER, productId: SC590_PRO_RECEIVER_ID };

const NAME = "AULA SC590 Pro";
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class AulaSc590ProHidClient {
  private queue: Promise<unknown> = Promise.resolve();
  private sequence = 0;

  constructor(readonly device: HIDDevice) {}

  private get wired(): boolean {
    return this.device.productId === SC590_PRO_WIRED_FILTER.productId;
  }

  static isSupported(device: HIDDevice): boolean {
    const { vendorId, usagePage, usage } = SC590_PRO_WIRED_FILTER;
    return device.vendorId === vendorId
      && (device.productId === SC590_PRO_WIRED_FILTER.productId || device.productId === SC590_PRO_RECEIVER_FILTER.productId)
      && device.collections.some((collection) =>
        collection.usagePage === usagePage && collection.usage === usage
        && collection.featureReports.some((report) => report.reportId === SC590_PRO_REPORT_ID
          && report.items.reduce((bits, item) => bits + item.reportSize * item.reportCount, 0) === SC590_PRO_PAYLOAD_BYTES * 8));
  }

  async open(): Promise<void> {
    if (!AulaSc590ProHidClient.isSupported(this.device)) {
      throw new Error("The AULA SC590 Pro status collection is unavailable.");
    }
    if (!this.device.opened) await this.device.open();
  }

  close(): Promise<void> {
    return this.run(async () => {
      if (this.device.opened) await this.device.close();
    });
  }

  getDpiOptions(): number[] {
    return [...SC590_PRO_DPI_OPTIONS];
  }

  readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      await this.open();
      const { batteryPercent, chip } = await this.readDeviceStatus();
      const polling = await this.readPollingCode().catch(() => null);
      const dpi = chip === SC590_PRO_CHIP_3311
        ? await this.read(SC590_PRO_COMMAND.readDpi, SC590_PRO_DPI_BLOCK_BYTES).then(decodeSc590ProDpi).catch(() => null)
        : null;
      const ready = polling !== null && dpi !== null;

      return {
        brand: "AULA",
        name: NAME,
        ui: {
          family: "aula-sc590-pro",
          defaultDisplayName: NAME,
          settingsReady: ready,
          forceShowBattery: true,
          hideUnsupportedPollingRates: true,
          hideProcessingCard: true,
          hideSleepCard: true,
          hideSignalCard: true,
          ...(ready ? {
            dpiStageEditor: {
              maxStages: dpi.stages.length,
              countEditable: false,
              ...SC590_PRO_DPI_LIMITS,
              ...(dpi.stages.length > SC590_PRO_HIGH_DPI_STAGE
                ? { stageLimits: { [SC590_PRO_HIGH_DPI_STAGE]: { ...SC590_PRO_HIGH_DPI_LIMITS } } }
                : {}),
            },
          } : {
            statusNote: "Could not read supported mouse settings.",
          }),
        },
        batteryPercent,
        batteryState: "Unknown",
        dpi: dpi?.stages[dpi.active] ?? 0,
        dpiStages: dpi?.stages,
        activeDpiStage: dpi?.active,
        pollingRateHz: polling === null ? 0 : SC590_PRO_POLLING_RATES[SC590_PRO_POLLING_CODES.indexOf(polling)]!,
        supportedPollingRates: [...SC590_PRO_POLLING_RATES],
        activeProfile: null,
        connectionType: this.wired ? "Wired" : "Wireless",
        connectionDetail: this.wired ? "Wired USB" : "2.4 GHz receiver",
        liftOffDistance: null,
        firmware: [],
      };
    });
  }

  setPollingRate(hz: number): Promise<void> {
    return this.run(async () => {
      const code = SC590_PRO_POLLING_CODES[SC590_PRO_POLLING_RATES.findIndex((rate) => rate === hz)];
      if (code === undefined) throw new Error("Unsupported AULA SC590 Pro polling rate.");
      await this.open();
      if (await this.readPollingCode() === code) return;
      await this.write(SC590_PRO_COMMAND.writePolling, Uint8Array.of(code));
      if (await this.readPollingCode() !== code) {
        throw new Error("AULA SC590 Pro polling rate did not match on read-back.");
      }
    });
  }

  setActiveDpiStage(stage: number): Promise<void> {
    return this.updateDpi((block) => setSc590ProActiveDpiStage(block, stage));
  }

  setDpiStageValue(stage: number, dpi: number): Promise<void> {
    return this.updateDpi((block) => setSc590ProStageDpi(block, stage, dpi));
  }

  setDpi(dpi: number): Promise<void> {
    return this.updateDpi((block) => setSc590ProStageDpi(block, "active", dpi));
  }

  private updateDpi(edit: (block: Uint8Array) => readonly [number, number]): Promise<void> {
    return this.run(async () => {
      await this.open();
      if ((await this.readDeviceStatus()).chip !== SC590_PRO_CHIP_3311) {
        throw new Error("Unsupported AULA SC590 Pro DPI sensor.");
      }
      const before = await this.read(SC590_PRO_COMMAND.readDpi, SC590_PRO_DPI_BLOCK_BYTES);
      const updated = before.slice();
      const [start, end] = edit(updated);
      const target = updated.subarray(start, end);
      const matchesTarget = (block: Uint8Array) =>
        target.every((byte, index) => byte === block[start + index]);
      if (matchesTarget(before)) return;
      await this.write(SC590_PRO_COMMAND.writeDpi, updated);
      const actual = await this.read(SC590_PRO_COMMAND.readDpi, SC590_PRO_DPI_BLOCK_BYTES);
      if (!matchesTarget(actual)) {
        throw new Error("AULA SC590 Pro DPI settings did not match on read-back.");
      }
    });
  }

  private async readDeviceStatus() {
    return decodeSc590ProStatus(await this.read(SC590_PRO_COMMAND.readStatus, SC590_PRO_STATUS_BYTES));
  }

  private async readPollingCode(): Promise<number> {
    const [code] = await this.read(SC590_PRO_COMMAND.readPolling, 1);
    if (code === undefined || !SC590_PRO_POLLING_CODES.includes(code)) {
      throw new Error("Unknown AULA SC590 Pro polling rate.");
    }
    return code;
  }

  private report(opcode: number, length: number, data?: Uint8Array) {
    this.sequence = (this.sequence + 1) & 0xff;
    return encodeSc590ProReport(opcode, this.sequence, length, data);
  }

  private async read(opcode: number, length: number): Promise<Uint8Array> {
    for (let retries = this.wired ? 0 : 2; ; retries--) {
      const payload = this.report(opcode, length);
      await this.device.sendFeatureReport(SC590_PRO_REPORT_ID, payload);
      await delay(180);
      const reply = await this.device.receiveFeatureReport(SC590_PRO_REPORT_ID);
      try {
        return decodeSc590ProReply(reply, payload);
      } catch (error) {
        if (retries === 0) throw error;
      }
    }
  }

  private async write(opcode: number, data: Uint8Array): Promise<void> {
    await this.device.sendFeatureReport(SC590_PRO_REPORT_ID, this.report(opcode, data.length, data));
    await delay(240);
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
