import {
  SC380_PRO_DPI_STEP,
  SC380_PRO_POLLING_RATES,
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
const WRITE_BUTTONS = 0x01;
const SETTINGS_ARGUMENT = 0;
const BUTTON_TABLE_LENGTH = 80;
const M30_MAX_DPI = 24000;
// The M30's physical side buttons are opposite to the browser's conventional labels.
// Slot 4 controls the physical Forward button; slot 5 controls physical Back.
const BUTTON_NAMES = ["Left", "Right", "Middle", "Forward", "Back", "DPI"] as const;
type ButtonName = (typeof BUTTON_NAMES)[number];
type ButtonCode = readonly [number, number, number, number];

// The web configurator's factory table, confirmed in the M30 receiver capture.
const DEFAULT_BUTTON_TABLE: readonly ButtonCode[] = [
  [0x01, 0x01, 0x01, 0x00], // left click
  [0x01, 0x02, 0x01, 0x00], // right click
  [0x01, 0x03, 0x01, 0x00], // middle click
  [0x01, 0x04, 0x01, 0x00], // forward action on the physical Forward button
  [0x01, 0x05, 0x01, 0x00], // back action on the physical Back button
  [0x05, 0x04, 0x00, 0x00], // DPI cycle
];

const BUTTON_ACTIONS: readonly { label: string; code: ButtonCode }[] = [
  { label: "Left click", code: DEFAULT_BUTTON_TABLE[0]! },
  { label: "Right click", code: DEFAULT_BUTTON_TABLE[1]! },
  { label: "Middle click", code: DEFAULT_BUTTON_TABLE[2]! },
  { label: "Back", code: DEFAULT_BUTTON_TABLE[4]! },
  { label: "Forward", code: DEFAULT_BUTTON_TABLE[3]! },
  { label: "DPI cycle", code: DEFAULT_BUTTON_TABLE[5]! },
];

const codeKey = (code: ButtonCode): string => code.map((byte) => byte.toString(16).padStart(2, "0")).join("");
const ACTION_BY_CODE = new Map(BUTTON_ACTIONS.map(({ label, code }) => [codeKey(code), label]));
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
  /** The M30 has no button-map read command; this starts as an unverified factory copy. */
  private buttonTable: ButtonCode[] = DEFAULT_BUTTON_TABLE.map((code) => [...code] as ButtonCode);
  private buttonTableKnown = false;
  readonly pollIntervalMs = 0;

  constructor(readonly device: HIDDevice) {}

  getDpiOptions(): number[] {
    return Array.from({ length: M30_MAX_DPI / SC380_PRO_DPI_STEP }, (_, index) =>
      (index + 1) * SC380_PRO_DPI_STEP);
  }

  getSupportedPollingRates(): number[] {
    return [...SC380_PRO_POLLING_RATES];
  }

  getButtonOptions(): string[] {
    return BUTTON_ACTIONS.map(({ label }) => label);
  }

  getButtonMappings(): Record<string, string> {
    return Object.fromEntries(BUTTON_NAMES.map((name, slot) => {
      const code = this.buttonTable[slot]!;
      return [name, ACTION_BY_CODE.get(codeKey(code)) ?? `Custom (${code.map((byte) => byte.toString(16).padStart(2, "0")).join(" ")})`];
    }));
  }

  getDefaultButtonMappings(): Record<string, string> {
    return Object.fromEntries(BUTTON_NAMES.map((name, slot) => {
      const code = DEFAULT_BUTTON_TABLE[slot]!;
      return [name, ACTION_BY_CODE.get(codeKey(code)) ?? `Custom (${code.map((byte) => byte.toString(16).padStart(2, "0")).join(" ")})`];
    }));
  }

  setPollingRate(pollingRateHz: number): Promise<void> {
    const code = SC380_PRO_POLLING_RATES.indexOf(pollingRateHz as (typeof SC380_PRO_POLLING_RATES)[number]) + 1;
    if (code === 0) {
      throw new Error(`Unsupported Royal Kludge M30 polling rate. Choose ${SC380_PRO_POLLING_RATES.join(", ")} Hz.`);
    }
    return this.update((block) => {
      block[2] = (block[2]! & 0xf0) | code;
    }, (actual) => actual.polling === pollingRateHz);
  }

  /**
   * The vendor web app keeps this table in its browser profile and writes all
   * six entries on each edit. The M30 cannot read the table back, so require a
   * deliberate factory reset before the first edit instead of silently
   * replacing mappings made in the vendor app.
   */
  setButtonMapping(button: string, action: string): Promise<void> {
    return this.run(async () => {
      const slot = BUTTON_NAMES.indexOf(button as ButtonName);
      if (slot < 0) throw new Error(`The Royal Kludge M30 has no "${button}" button.`);
      const selected = BUTTON_ACTIONS.find((candidate) => candidate.label === action);
      if (!selected) throw new Error(`"${action}" is not a supported Royal Kludge M30 button action.`);
      if (!this.buttonTableKnown) {
        throw new Error("The M30 cannot report its current button map. Restore factory button mappings first, then make edits.");
      }

      const table = this.buttonTable.map((code, index) => index === slot ? selected.code : code);
      if (!table.some((code) => codeKey(code) === codeKey(DEFAULT_BUTTON_TABLE[0]!))) {
        throw new Error("Keep Left click assigned to at least one button.");
      }
      await this.open();
      await this.writeButtonTable(table);
      this.buttonTable = table;
    });
  }

  /** Restore the known factory map; this is also the safe starting point for edits. */
  resetButtonMappings(): Promise<void> {
    return this.run(async () => {
      const table = DEFAULT_BUTTON_TABLE.map((code) => [...code] as ButtonCode);
      await this.open();
      await this.writeButtonTable(table);
      this.buttonTable = table;
      this.buttonTableKnown = true;
    });
  }

  private async writeButtonTable(table: readonly ButtonCode[]): Promise<void> {
    const payload = new Uint8Array(BUTTON_TABLE_LENGTH);
    for (let slot = 0; slot < BUTTON_NAMES.length; slot += 1) {
      payload.set(table[slot]!, slot * 4);
    }
    // This command is fire-and-forget. The browser does not read a button map
    // back; the capture shows the new action in the next ordinary HID report.
    await this.device.sendFeatureReport(SC380_PRO_REPORT_ID,
      encodeSc380ProReport(WRITE_BUTTONS, SETTINGS_ARGUMENT, payload.length, payload));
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
      let settings: Settings | null = null;
      for (let attempt = 0; attempt < 3 && settings === null; attempt += 1) {
        try {
          settings = decodeSc380ProSettings(await this.readSettings(), M30_MAX_DPI);
        } catch {
          if (attempt < 2) await delay(100);
        }
      }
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
          statusNote: "The M30 cannot report its button assignments. Restore factory mappings before editing so OpenMouse can preserve the other buttons.",
          ...(settings ? {
            dpiStageEditor: {
              maxStages: settings.x.length,
              countEditable: false,
              minDpi: SC380_PRO_DPI_STEP,
              maxDpi: M30_MAX_DPI,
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
        pollingRateHz: settings?.polling ?? 0,
        supportedPollingRates: this.getSupportedPollingRates(),
        batteryPercent: null,
        batteryState: "Unknown",
        activeProfile: null,
        buttonMappings: this.getButtonMappings(),
        buttonOptions: this.getButtonOptions(),
        defaultButtonMappings: this.getDefaultButtonMappings(),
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
    return this.update((block) => setSc380ProStageDpi(block, stage, dpi, dpi, M30_MAX_DPI),
      (actual) => actual.x[stage] === dpi && actual.y[stage] === dpi);
  }

  setDpi(dpi: number): Promise<void> {
    let stage = 0;
    return this.update((block, current) => {
      stage = current.active;
      setSc380ProStageDpi(block, stage, dpi, dpi, M30_MAX_DPI);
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
      edit(block, decodeSc380ProSettings(block, M30_MAX_DPI));
      await this.device.sendFeatureReport(SC380_PRO_REPORT_ID,
        encodeSc380ProReport(WRITE_SETTINGS, SETTINGS_ARGUMENT, block.length, block));
      await delay(250);
      if (!verify(decodeSc380ProSettings(await this.readSettings(), M30_MAX_DPI))) {
        throw new Error("The Royal Kludge M30 did not keep the requested setting.");
      }
    });
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}


