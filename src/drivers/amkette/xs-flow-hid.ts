import type { MouseStatus } from "../mouse-types.ts";
import {
  AMKETTE_XS_FLOW_DPI_STAGES,
  AMKETTE_XS_FLOW_RECEIVER_PRODUCT_ID,
  AMKETTE_XS_FLOW_REPORT_ID,
  AMKETTE_XS_FLOW_USAGE,
  AMKETTE_XS_FLOW_USAGE_PAGE,
  AMKETTE_XS_FLOW_VENDOR_ID,
  amketteXsFlowDpiStage,
} from "../../amkette/index.ts";

function hasVendorCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some((collection) =>
    collection.usagePage === AMKETTE_XS_FLOW_USAGE_PAGE
      && collection.usage === AMKETTE_XS_FLOW_USAGE
      && collection.inputReports.some((report) => report.reportId === AMKETTE_XS_FLOW_REPORT_ID)
    || hasVendorCollection(collection.children));
}

/**
 * Amkette XS Flow (first generation) through its 2.4 GHz receiver. Listen-only:
 * the command protocol is unknown, so nothing is ever sent to the device and the
 * client has no setters. It follows the DPI stage the mouse announces when its
 * DPI button is pressed; until then the stage is unknown.
 */
export class AmketteXsFlowHidClient {
  private stage: number | null = null;
  private listening = false;
  private onChange: (() => void) | null = null;

  public constructor(public readonly device: HIDDevice) {}

  public static isSupported(device: HIDDevice): boolean {
    return device.vendorId === AMKETTE_XS_FLOW_VENDOR_ID
      && device.productId === AMKETTE_XS_FLOW_RECEIVER_PRODUCT_ID
      && hasVendorCollection(device.collections);
  }

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    const body = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    const stage = amketteXsFlowDpiStage(event.reportId, body);
    if (stage === null) return;
    this.stage = stage;
    this.onChange?.();
  };

  public async open(): Promise<void> {
    if (!AmketteXsFlowHidClient.isSupported(this.device)) {
      throw new Error("The Amkette XS Flow receiver's vendor collection is unavailable.");
    }
    if (!this.device.opened) await this.device.open();
    if (!this.listening) {
      this.device.addEventListener("inputreport", this.onInputReport);
      this.listening = true;
    }
  }

  public async close(): Promise<void> {
    if (this.listening) {
      this.device.removeEventListener("inputreport", this.onInputReport);
      this.listening = false;
    }
    this.onChange = null;
    if (this.device.opened) await this.device.close();
  }

  /** The mouse reports only DPI-button presses, so this never polls. */
  public async startNotifications(onChange?: () => void): Promise<boolean> {
    await this.open();
    this.onChange = onChange ?? null;
    return true;
  }

  public getDpiOptions(): number[] {
    return [...AMKETTE_XS_FLOW_DPI_STAGES];
  }

  public getPollingRateOptions(): number[] {
    return [];
  }

  public async readStatus(): Promise<MouseStatus> {
    await this.open();
    const stage = this.stage;
    return {
      brand: "Amkette",
      name: "XS Flow",
      ui: {
        family: "amkette-xs-flow",
        settingsReady: true, // connected and listening; read-only is said by the note, not as "unavailable"
        valuesVerified: false,
        hidePollingCard: true,
        hideProcessingCard: true,
        hideSignalCard: true,
        hideSleepCard: true,
        hideSingleDpi: true,
        defaultDisplayName: "XS Flow",
        statusNote: stage === null
          ? "Read-only. The mouse reports its DPI stage only when its DPI button is pressed; settings cannot be changed from here."
          : "Read-only. DPI follows the mouse's DPI button; settings cannot be changed from here.",
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: stage === null ? 0 : AMKETTE_XS_FLOW_DPI_STAGES[stage]!,
      dpiStages: [...AMKETTE_XS_FLOW_DPI_STAGES],
      ...(stage === null ? {} : { activeDpiStage: stage }),
      pollingRateHz: 0,
      activeProfile: null,
      liftOffDistance: null,
      connectionType: "Wireless",
      connectionDetail: "2.4 GHz receiver",
      firmware: [],
    };
  }
}
