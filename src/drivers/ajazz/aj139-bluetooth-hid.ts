import type { MouseStatus } from "../mouse-types.ts";
import { AJAZZ_AJ139_V2_MC_BRAND, AJAZZ_AJ139_V2_MC_MODEL, isAjazzAj139V2McDevice } from "../../ksnake/index.ts";
import { AJAZZ_AJ139_BLUETOOTH_PRODUCT_ID, VENDOR_ID } from "../vendors.ts";

/**
 * AJAZZ AJ139 V2 MC over Bluetooth LE. The vendor collection the wired driver
 * talks on does not exist on this link, only plain mouse, keyboard and consumer
 * reports, so this client identifies the mouse and nothing else: it never opens
 * or writes to the HID device. 0x2717:0x32b0 is not an AJAZZ id, hence the name
 * check.
 */
export class AjazzAj139BluetoothHidClient {
  public constructor(public readonly device: HIDDevice) {}

  public static isSupported(device: HIDDevice): boolean {
    return device.vendorId === VENDOR_ID.xiaomi
      && device.productId === AJAZZ_AJ139_BLUETOOTH_PRODUCT_ID
      && isAjazzAj139V2McDevice(device);
  }

  public async open(): Promise<void> {
    if (!AjazzAj139BluetoothHidClient.isSupported(this.device)) {
      throw new Error("This is not an AJAZZ AJ139 V2 MC on Bluetooth.");
    }
  }

  public async close(): Promise<void> {}

  public getDpiOptions(): number[] {
    return [];
  }

  public getPollingRateOptions(): number[] {
    return [];
  }

  public async readStatus(): Promise<MouseStatus> {
    await this.open();
    return {
      brand: AJAZZ_AJ139_V2_MC_BRAND,
      name: AJAZZ_AJ139_V2_MC_MODEL,
      ui: {
        family: "ajazz-aj139-bluetooth",
        settingsReady: true,
        valuesVerified: false,
        hidePollingCard: true,
        hideProcessingCard: true,
        hideSignalCard: true,
        hideSleepCard: true,
        hideSingleDpi: true,
        defaultDisplayName: AJAZZ_AJ139_V2_MC_MODEL,
        statusNote: "Over Bluetooth this mouse does not give access to its settings. Use the USB cable to change them.",
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      liftOffDistance: null,
      connectionType: "Wireless",
      connectionDetail: "Bluetooth",
      firmware: [],
    };
  }
}
