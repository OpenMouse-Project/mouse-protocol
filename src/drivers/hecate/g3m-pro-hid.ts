import {
  decodeHecateG3mProBattery,
  decodeHecateG3mProReply,
  decodeHecateG3mProSettings,
  editHecateG3mProProfile,
  encodeHecateG3mProRead,
  encodeHecateG3mProWrite,
  HECATE_G3M_PRO_DEBOUNCE_OPTIONS,
  HECATE_G3M_PRO_HEADER_CHUNK,
  HECATE_G3M_PRO_HEADER_LENGTH,
  HECATE_G3M_PRO_LIFT_OPTIONS,
  HECATE_G3M_PRO_MAX_DPI,
  HECATE_G3M_PRO_POLLING_RATES,
  HECATE_G3M_PRO_PROFILE_LENGTH,
  HECATE_G3M_PRO_PROFILE_STRIDE,
  HECATE_G3M_PRO_READ_COMMAND as READ,
  HECATE_G3M_PRO_RECEIVER_ID,
  HECATE_G3M_PRO_REPORT_ID,
  HECATE_G3M_PRO_REPORT_LENGTH,
  HECATE_G3M_PRO_USAGE,
  HECATE_G3M_PRO_USAGE_PAGE,
  HECATE_G3M_PRO_WIRED_ID,
  HECATE_G3M_PRO_WRITE_COMMAND as WRITE,
  HECATE_VENDOR_ID,
  readHecateG3mProChunkLength,
  type HecateG3mProEdit,
  type HecateG3mProLift,
} from "@openmouse/protocol/hecate";
import type { MouseStatus } from "../mouse-types.js";

const NAME = "HECATE G3M Pro";
const REPLY_TIMEOUT_MS = 1200;

function isConfigReport(report: HIDReportInfo): boolean {
  return report.reportId === HECATE_G3M_PRO_REPORT_ID
    && report.items.reduce((bits, item) => bits + item.reportSize * item.reportCount, 0)
      === HECATE_G3M_PRO_REPORT_LENGTH * 8;
}

export class HecateG3mProHidClient {
  private queue = Promise.resolve();
  private listening = false;
  private pendingReply: ((report: DataView) => void) | null = null;
  private dpiOptions: number[] = [];

  constructor(readonly device: HIDDevice) {}

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === HECATE_VENDOR_ID
      && (device.productId === HECATE_G3M_PRO_RECEIVER_ID || device.productId === HECATE_G3M_PRO_WIRED_ID)
      && device.collections.some((collection) =>
        collection.usagePage === HECATE_G3M_PRO_USAGE_PAGE
          && collection.usage === HECATE_G3M_PRO_USAGE
          && collection.inputReports.some(isConfigReport)
          && collection.outputReports.some(isConfigReport));
  }

  private get wired(): boolean {
    return this.device.productId === HECATE_G3M_PRO_WIRED_ID;
  }

  open(): Promise<void> {
    return this.enqueue(() => this.openDevice());
  }

  close(): Promise<void> {
    return this.enqueue(async () => {
      if (this.listening) {
        this.device.removeEventListener("inputreport", this.onInputReport);
        this.listening = false;
      }
      if (this.device.opened) await this.device.close();
    });
  }

  getDpiOptions(): number[] {
    return this.dpiOptions.slice();
  }

  getDebounceOptions(): number[] {
    return [...HECATE_G3M_PRO_DEBOUNCE_OPTIONS];
  }

  readStatus(): Promise<MouseStatus> {
    return this.enqueue(() => this.withSession(async () => {
      const current = await this.readProfile();
      const settings = decodeHecateG3mProSettings(current.header, current.profile);
      const batteryReply = await this.exchange(encodeHecateG3mProRead(READ.battery, 6)).catch(() => null);
      const battery = batteryReply && decodeHecateG3mProBattery(batteryReply, this.wired);
      const maxDpi = settings.dpiBase
        + Math.floor((HECATE_G3M_PRO_MAX_DPI - settings.dpiBase) / settings.dpiStep) * settings.dpiStep;
      this.dpiOptions = Array.from({ length: 1 + (maxDpi - settings.dpiBase) / settings.dpiStep },
        (_, index) => settings.dpiBase + index * settings.dpiStep);

      return {
        brand: "HECATE",
        name: NAME,
        dpi: settings.dpi,
        activeDpiStage: settings.activeDpiStage,
        dpiStages: settings.dpiStages,
        dpiStageColors: settings.dpiStageColors,
        pollingRateHz: settings.pollingRateHz,
        supportedPollingRates: [...HECATE_G3M_PRO_POLLING_RATES],
        batteryPercent: battery?.percent ?? null,
        batteryState: battery?.state ?? "Unknown",
        activeProfile: null,
        connectionType: this.wired ? "Wired" : "Wireless",
        connectionDetail: this.wired ? "USB-C" : "2.4 GHz receiver",
        debounceMs: settings.debounceMs,
        angleSnapping: settings.angleSnapping,
        rippleControl: settings.rippleControl,
        liftOffDistance: settings.liftOffDistance,
        supportedLiftOffDistances: [...HECATE_G3M_PRO_LIFT_OPTIONS],
        firmware: [],
        ui: {
          family: "hecate-g3m-pro",
          defaultDisplayName: NAME,
          showAdvancedSection: true,
          hideUnsupportedPollingRates: true,
          // Single mode on fixed-count mice fills every stage. Keep the
          // individual stages available without offering that bulk action.
          hideSingleDpi: true,
          dpiStageEditor: {
            maxStages: settings.dpiStages.length,
            minDpi: settings.dpiBase,
            maxDpi,
            stepDpi: settings.dpiStep,
          },
        },
      };
    }));
  }

  async setDpi(dpi: number): Promise<number> {
    return (await this.editProfile({ kind: "dpi", dpi })).dpi;
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return (await this.editProfile({ kind: "dpi", stage, dpi })).dpiStages[stage];
  }

  async setDpiStageColor(stage: number, color: string): Promise<string> {
    return (await this.editProfile({ kind: "color", stage, color })).dpiStageColors[stage];
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    return (await this.editProfile({ kind: "stage", stage })).activeDpiStage;
  }

  async setPollingRate(rate: number): Promise<number> {
    return (await this.editProfile({ kind: "rate", rate })).pollingRateHz;
  }

  async setDebounceTime(milliseconds: number): Promise<void> {
    await this.editProfile({ kind: "debounce", milliseconds });
  }

  async setLiftOffDistance(level: HecateG3mProLift): Promise<void> {
    await this.editProfile({ kind: "lift", level });
  }

  async setAngleSnapping(enabled: boolean): Promise<void> {
    await this.editProfile({ kind: "angle", enabled });
  }

  async setRippleControl(enabled: boolean): Promise<void> {
    await this.editProfile({ kind: "ripple", enabled });
  }

  private editProfile(edit: HecateG3mProEdit) {
    return this.enqueue(async () => {
      const update = await this.withSession(async () => {
        const { header, profile, index, chunkLength } = await this.readProfile();
        const current = decodeHecateG3mProSettings(header, profile);
        const { profile: updated, runtime } = editHecateG3mProProfile(profile, current, edit);
        if (updated.every((byte, position) => byte === profile[position])) return { unchanged: true as const, current };

        if (runtime) {
          await this.exchange(encodeHecateG3mProWrite(runtime.command, Uint8Array.of(runtime.value)));
        }
        for (let start = 0; start < updated.length; start += chunkLength) {
          const chunk = updated.subarray(start, start + chunkLength);
          await this.exchange(encodeHecateG3mProWrite(WRITE.profile, chunk, index * HECATE_G3M_PRO_PROFILE_STRIDE + start));
        }
        return { unchanged: false as const, index, profile: updated };
      });

      if (update.unchanged) return update.current;
      const confirmed = await this.withSession(() => this.readProfile());
      if (confirmed.index !== update.index
        || !confirmed.profile.every((byte, position) => byte === update.profile[position])) {
        throw new Error("The G3M Pro settings did not match the requested change on read-back.");
      }
      return decodeHecateG3mProSettings(confirmed.header, confirmed.profile);
    });
  }

  private async withSession<T>(operation: () => Promise<T>): Promise<T> {
    await this.openDevice();
    if (!this.wired) {
      const online = await this.exchange(encodeHecateG3mProRead(READ.online));
      if (online[0] !== 0xff) throw new Error("Wake the G3M Pro and try again.");
    }
    await this.exchange(encodeHecateG3mProRead(READ.begin));
    let completed = false;
    try {
      const result = await operation();
      completed = true;
      return result;
    } finally {
      // The reference driver leaves 10 ms before ending the session.
      await new Promise((resolve) => setTimeout(resolve, 10));
      await this.exchange(encodeHecateG3mProRead(READ.end)).catch((error: unknown) => {
        if (completed) throw error;
      });
    }
  }

  private async readProfile() {
    const header = await this.readChunks(READ.header, HECATE_G3M_PRO_HEADER_LENGTH, 0, HECATE_G3M_PRO_HEADER_CHUNK);
    const chunkLength = readHecateG3mProChunkLength(header);
    const [index] = await this.readChunks(READ.profile, 1, 0, chunkLength);
    const profile = await this.readChunks(
      READ.profile, HECATE_G3M_PRO_PROFILE_LENGTH, index * HECATE_G3M_PRO_PROFILE_STRIDE, chunkLength,
    );
    return { header, index, profile, chunkLength };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async openDevice(): Promise<void> {
    if (!HecateG3mProHidClient.isSupported(this.device)) {
      throw new Error("The G3M Pro configuration interface is unavailable.");
    }
    if (!this.device.opened) await this.device.open();
    if (!this.listening) {
      this.device.addEventListener("inputreport", this.onInputReport);
      this.listening = true;
    }
  }

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    if (event.reportId === HECATE_G3M_PRO_REPORT_ID) this.pendingReply?.(event.data);
  };

  private async exchange(request: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reply = new Promise<Uint8Array>((resolve, reject) => {
      this.pendingReply = (report) => {
        try {
          const data = decodeHecateG3mProReply(report, request);
          if (data) resolve(data);
        } catch (error) {
          reject(error);
        }
      };
    });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The G3M Pro did not answer. Check the connection and wake the mouse.")), REPLY_TIMEOUT_MS);
    });
    try {
      const [, data] = await Promise.race([
        Promise.all([this.device.sendReport(HECATE_G3M_PRO_REPORT_ID, request), reply]),
        timeout,
      ]);
      return data;
    } finally {
      clearTimeout(timer);
      this.pendingReply = null;
    }
  }

  private async readChunks(
    command: typeof READ.header | typeof READ.profile, length: number, offset: number, chunkLength: number,
  ): Promise<Uint8Array> {
    const result = new Uint8Array(length);
    for (let start = 0; start < length; start += chunkLength) {
      const size = Math.min(chunkLength, length - start);
      const chunk = await this.exchange(encodeHecateG3mProRead(command, size, offset + start));
      result.set(chunk.subarray(0, size), start);
    }
    return result;
  }
}
