import type { MouseStatus } from "../mouse-types.ts";
import {
  AMKETTE_XS_FLOW_BLUETOOTH_PRODUCT_ID,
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

type Link = "receiver" | "bluetooth";

/**
 * Which way the mouse is paired right now, shared by the receiver's client and
 * the Bluetooth one: it is one mouse, and its pairing button moves it between
 * them. Neither side says when the mouse leaves (the receiver stays plugged in
 * and sends nothing), so the last side heard from wins: the Bluetooth device
 * existing at all, or any report from the receiver (moving, a DPI press, the
 * link report sent when the mouse switches back).
 */
let activeLink: Link | null = null;
/** The `onChange` of every client with notifications on: a link change touches all of them. */
const watchers = new Set<() => void>();

function setLink(link: Link | null): void {
  if (activeLink === link) return;
  activeLink = link;
  for (const watcher of watchers) watcher();
}

/**
 * Tells the driver which HID devices exist now (call it after each scan). The
 * Bluetooth device going away is the only sign the mouse left Bluetooth, so
 * the receiver is no longer idle; which link is live is unknown until it reports.
 */
export function amketteXsFlowDevicesPresent(devices: readonly { vendorId: number; productId: number }[]): void {
  const bluetooth = devices.some(
    (d) => d.vendorId === AMKETTE_XS_FLOW_VENDOR_ID && d.productId === AMKETTE_XS_FLOW_BLUETOOTH_PRODUCT_ID,
  );
  if (activeLink === "bluetooth" && !bluetooth) setLink(null);
}

/**
 * Amkette XS Flow (first generation), through its 2.4 GHz receiver or over
 * Bluetooth. Listen-only: the command protocol is unknown, so nothing is ever
 * sent to the device and the client has no setters. Through the receiver it
 * follows the DPI stage the mouse announces when its DPI button is pressed;
 * until then, and always over Bluetooth, the stage is unknown.
 */
export class AmketteXsFlowHidClient {
  private stage: number | null = null;
  private listening = false;
  private onChange: (() => void) | null = null;

  public constructor(public readonly device: HIDDevice) {}

  public static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== AMKETTE_XS_FLOW_VENDOR_ID) return false;
    if (device.productId === AMKETTE_XS_FLOW_BLUETOOTH_PRODUCT_ID) return true;
    return device.productId === AMKETTE_XS_FLOW_RECEIVER_PRODUCT_ID && hasVendorCollection(device.collections);
  }

  private get link(): Link {
    return this.device.productId === AMKETTE_XS_FLOW_BLUETOOTH_PRODUCT_ID ? "bluetooth" : "receiver";
  }

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    const body = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    const stage = amketteXsFlowDpiStage(event.reportId, body);
    const linkChanged = activeLink !== this.link;
    // DPI presses made on the other pairing were not heard, so the stage is unknown again.
    if (linkChanged) this.stage = null;
    const stageChanged = stage !== null && stage !== this.stage;
    if (stageChanged) this.stage = stage;
    if (linkChanged) setLink(this.link); // tells every watcher, this one included
    else if (stageChanged) this.onChange?.();
  };

  public async open(): Promise<void> {
    if (!AmketteXsFlowHidClient.isSupported(this.device)) {
      throw new Error("The Amkette XS Flow receiver's vendor collection is unavailable.");
    }
    if (!this.device.opened) await this.device.open();
    // A Bluetooth HID device only exists while the mouse is paired that way.
    if (this.link === "bluetooth") setLink("bluetooth");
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
    this.watch(null);
    // DPI presses while closed were not heard: a reopened client waits for a new one.
    this.stage = null;
    if (this.device.opened) await this.device.close();
  }

  /** Calls `onChange` on a DPI press or a pairing change; never polls. */
  public async startNotifications(onChange?: () => void): Promise<boolean> {
    await this.open();
    this.watch(onChange ?? null);
    return true;
  }

  private watch(onChange: (() => void) | null): void {
    if (this.onChange) watchers.delete(this.onChange);
    this.onChange = onChange;
    if (onChange) watchers.add(onChange);
  }

  public getDpiOptions(): number[] {
    return [...AMKETTE_XS_FLOW_DPI_STAGES];
  }

  public getPollingRateOptions(): number[] {
    return [];
  }

  public async readStatus(): Promise<MouseStatus> {
    await this.open();
    const bluetooth = this.link === "bluetooth";
    const idle = !bluetooth && activeLink === "bluetooth";
    // A stage heard before the mouse last left this link may be out of date.
    const stage = activeLink === this.link ? this.stage : null;
    const statusNote = idle
      ? "The mouse is paired over Bluetooth right now; this receiver is idle until you switch the mouse back to it."
      : bluetooth
        ? "Read-only. Over Bluetooth the mouse does not report its DPI stage; settings cannot be changed from here."
        : stage === null
          ? "Read-only. The mouse reports its DPI stage only when its DPI button is pressed; settings cannot be changed from here."
          : "Read-only. DPI follows the mouse's DPI button; settings cannot be changed from here.";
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
        statusNote,
        ...(bluetooth ? { bluetoothBattery: true, supersedesReceiver: true } : {}),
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
      connectionDetail: bluetooth ? "Bluetooth" : idle ? "2.4 GHz receiver (idle)" : "2.4 GHz receiver",
      firmware: [],
    };
  }
}
