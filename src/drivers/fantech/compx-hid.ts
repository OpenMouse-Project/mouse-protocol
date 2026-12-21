import type { MouseStatus } from "../mouse-types.ts";
import {
  FANTECH_COMPX_PRODUCT_IDS,
  FANTECH_COMPX_PRODUCTS,
  FANTECH_COMPX_VENDOR_ID,
} from "@openmouse/protocol/fantech";
import { PulsarHidClient } from "../pulsar/pulsar-hid.ts";

/**
 * Fantech's CompX-based mice (such as the Helios II Pro / XD3V3 4K on
 * 0x3554:0xf521), which speak the shared CompX report-8 16-byte protocol.
 */
export class FantechCompxHidClient extends PulsarHidClient {
  static override isSupported(device: HIDDevice): boolean {
    return device.vendorId === FANTECH_COMPX_VENDOR_ID
      && FANTECH_COMPX_PRODUCT_IDS.has(device.productId)
      && PulsarHidClient.hasConfigCollection(device);
  }

  override async readStatus(): Promise<MouseStatus> {
    const status = await super.readStatus();
    const product = FANTECH_COMPX_PRODUCTS.get(this.device.productId);
    return {
      ...status,
      brand: "Fantech",
      name: this.device.productName || (product ? `Fantech ${product.model}` : "Fantech Mouse"),
    };
  }
}
