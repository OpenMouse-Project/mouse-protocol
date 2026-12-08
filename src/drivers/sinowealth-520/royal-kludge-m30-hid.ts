import {
  SC380_PRO_DPI_STEP,
  SC380_PRO_MAX_DPI,
  SC380_PRO_RECEIVER_ID,
  SC380_PRO_READ_SETTINGS,
  SC380_PRO_REPORT_ID,
  SC380_PRO_SETTINGS_LENGTH,
  decodeSc380ProReply,
  decodeSc380ProSettings,
  encodeSc380ProReport,
  setSc380ProStageDpi,
} from "../../aula/index.ts";
import type { MouseStatus } from "../mouse-types.ts";

const NAME = "Royal Kludge M30";
const WRITE_SETTINGS = 0x04;
const SETTINGS_ARGUMENT = 0;
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
type Settings = ReturnType<typeof decodeSc380ProSettings>;

/**
 * The M30's wired replies have the expected report-9 header and settings
 * payload, but their response checksum does not match the receiver's additive
 * checksum. Validate the framing here; the settings decoder validates the
 * block before a value can be shown or written.
 */
function decodeM30WiredReply(reply: Uint8Array, command: number, argument: number, length: number): Uint8Array {
  const offsets = reply[0] === SC380_PRO_REPORT_ID ? [1, 0] : [0];
  for (const offset of offsets) {
    const start = offset + 7;
    if (reply.length >= start + length && reply[offset + 1] === command
        && reply[offset + 2] === argument && reply[offset + 3] === 1 && reply[offset + 4] === 0
        && reply[offset + 5] === (length & 0xff) && reply[offset + 6] === (length >> 8)) {
      return reply.slice(start, start + length);
    }
  }
  throw new Error("Unexpected Royal Kludge M30 wired reply.");
}

/**
 * M30 controls observed on both `258a:0136` USB and `258a:0138` receiver.
 * Its 400-byte settings block uses the same report-9 frame and DPI layout as
 * the existing SC380 codec. Keep this client limited to the DPI fields seen
 * read, written, and read back on the M30.
 */
export class RoyalKludgeM30HidClient {
  private queue: Promise<unknown> = Promise.resolve();
  readonly pollIntervalMs = 0;

  constructor(readonly device: HIDDevice) {}

  getDpiOptions(): number[] {
    return Array.from({ length: SC380_PRO_MAX_DPI / SC380_PRO_DPI_STEP }, (_, index) =>
      (index + 1) * SC380_PRO_DPI_STEP);
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    await this.run(async () => {
      if (this.device.opened) await this.device.close();
    });
  }

  async readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      await this.open();
      const settings = await this.readSettings().then(decodeSc380ProSettings).catch(() => null);
      const receiver = this.device.productId === SC380_PRO_RECEIVER_ID;
      return {
        brand: "Royal Kludge",
        name: NAME,
        ui: {
          family: "royal-kludge-m30",
          defaultDisplayName: NAME,
          settingsReady: settings !== null,
          hideUnsupportedPollingRates: true,
          hideProcessingCard: true,
          hideSleepCard: true,
          hideSignalCard: true,
          hideSingleDpi: true,
          ...(settings ? {
            dpiStageEditor: {
              maxStages: settings.x.length,
              countEditable: false,
              minDpi: SC380_PRO_DPI_STEP,
              maxDpi: SC380_PRO_MAX_DPI,
              stepDpi: SC380_PRO_DPI_STEP,
            },
          } : { statusNote: "Wake the M30 and refresh to read its DPI settings." }),
        },
        dpi: settings?.x[settings.active] ?? 0,
        dpiY: settings?.y[settings.active],
        dpiStages: settings?.x,
        dpiStagesY: settings?.y,
        activeDpiStage: settings?.active,
        supportsSeparateDpiAxes: false,
        pollingRateHz: 0,
        batteryPercent: null,
        batteryState: "Unknown",
        activeProfile: null,
        connectionType: receiver ? "Wireless" : "Wired",
        connectionDetail: receiver ? "2.4 GHz receiver" : "USB cable",
        liftOffDistance: null,
        firmware: [],
      };
    });
  }

  setActiveDpiStage(stage: number): Promise<void> {
    return this.update((block, current) => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= current.x.length) {
        throw new Error("Invalid Royal Kludge M30 DPI stage.");
      }
      block[3] = ((stage + 1) << 4) | (block[3]! & 0x0f);
    }, (actual) => actual.active === stage);
  }

  setDpiStageValue(stage: number, dpi: number): Promise<void> {
    return this.update((block) => setSc380ProStageDpi(block, stage, dpi, dpi),
      (actual) => actual.x[stage] === dpi && actual.y[stage] === dpi);
  }

  setDpi(dpi: number): Promise<void> {
    let stage = 0;
    return this.update((block, current) => {
      stage = current.active;
      setSc380ProStageDpi(block, stage, dpi, dpi);
    }, (actual) => actual.x[stage] === dpi && actual.y[stage] === dpi);
  }

  private readSettings(): Promise<Uint8Array> {
    return this.read(SC380_PRO_READ_SETTINGS, SETTINGS_ARGUMENT, SC380_PRO_SETTINGS_LENGTH);
  }

  private async read(command: number, argument: number, length: number): Promise<Uint8Array> {
    await this.device.sendFeatureReport(SC380_PRO_REPORT_ID,
      encodeSc380ProReport(command, argument, length));
    await delay(30);
    const view = await this.device.receiveFeatureReport(SC380_PRO_REPORT_ID);
    const reply = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    return this.device.productId === SC380_PRO_RECEIVER_ID
      ? decodeSc380ProReply(reply, command, argument, length)
      : decodeM30WiredReply(reply, command, argument, length);
  }

  private update(
    edit: (block: Uint8Array, current: Settings) => void,
    verify: (settings: Settings) => boolean,
  ): Promise<void> {
    return this.run(async () => {
      await this.open();
      const block = await this.readSettings();
      edit(block, decodeSc380ProSettings(block));
      await this.device.sendFeatureReport(SC380_PRO_REPORT_ID,
        encodeSc380ProReport(WRITE_SETTINGS, SETTINGS_ARGUMENT, block.length, block));
      await delay(250);
      if (!verify(decodeSc380ProSettings(await this.readSettings()))) {
        throw new Error("The Royal Kludge M30 did not keep the requested DPI setting.");
      }
    });
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}
