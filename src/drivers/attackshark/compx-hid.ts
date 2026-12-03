import { LamzuAtlantisHidClient } from "../lamzu-atlantis/hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import type { LamzuAtlantisProduct } from "@openmouse/protocol/lamzu";

const COMPX_VENDOR_ID = 0x3554;
const ATTACK_SHARK_RS3_ULTRA_WIRED = 0xf515;
const ATTACK_SHARK_RS3_ULTRA_RECEIVER = 0xf517;
const RS3_ULTRA_NAME = /\bRS3\s*ULTRA\b/i;
const ATTACK_SHARK_RECEIVER_NAME = /\bATTACK\s+SHARK\s+MOUSE\b/i;

/**
 * The RS3 Ultra shares CompX product ids and settings behavior with the
 * Scyrox V8S. Keep the product identity Attack Shark while reusing the
 * existing, hardware exercised V8S control implementation. The receiver's
 * descriptor remains generic, so it is shown as "Attack Shark Mouse".
 */
export class AttackSharkCompxHidClient extends ScyroxHidClient {
  protected override product(): LamzuAtlantisProduct | undefined {
    const product = super.product();
    if (!product) return undefined;

    const modelConfirmed = RS3_ULTRA_NAME.test(this.device.productName ?? "");
    return {
      ...product,
      brand: "Attack Shark",
      model: modelConfirmed ? "RS3 Ultra" : "Mouse",
      // Keep the wired RS3 Ultra's advertised 52K ceiling. The shared 3955
      // record halves values from 42,002 up, so only even values round-trip;
      // use a 2-DPI editor step across the range to avoid failed writes.
      // The receiver retains the existing Scyrox V8S limits.
      ...(modelConfirmed ? { maxDpi: 52000, dpiStep: 2 } : {}),
    };
  }

  override displayName(): string {
    return RS3_ULTRA_NAME.test(this.device.productName ?? "")
      ? "Attack Shark RS3 Ultra"
      : "Attack Shark Mouse";
  }

  static override isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== COMPX_VENDOR_ID) return false;
    const isWiredRs3 = device.productId === ATTACK_SHARK_RS3_ULTRA_WIRED
      && RS3_ULTRA_NAME.test(device.productName ?? "");
    const isGenericAttackSharkReceiver = device.productId === ATTACK_SHARK_RS3_ULTRA_RECEIVER
      && ATTACK_SHARK_RECEIVER_NAME.test(device.productName ?? "");
    return (isWiredRs3 || isGenericAttackSharkReceiver)
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }
}
