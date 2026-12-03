import { LamzuAtlantisHidClient } from "../lamzu-atlantis/hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import type { LamzuAtlantisProduct } from "@openmouse/protocol/lamzu";
import {
  SCYROX_HANDSHAKE_KEY,
  scyroxDecodeHandshake,
  scyroxEncodeHandshake,
} from "@openmouse/protocol/scyrox";

const COMPX_VENDOR_ID = 0x3554;
const ATTACK_SHARK_RS3_ULTRA_WIRED = 0xf515;
const ATTACK_SHARK_RS3_ULTRA_RECEIVER = 0xf517;
const RS3_ULTRA_NAME = /\bRS3\s*ULTRA\b/i;
const ATTACK_SHARK_RECEIVER_NAME = /\bATTACK\s+SHARK\s+MOUSE\b/i;
const IDENTITY_COMMAND = 0x01;
const ATTACK_SHARK_CID = 0x7c;
const RS3_ULTRA_MID = 0x0e;
const IDENTIFY_RETRY_MS = 30_000;

/**
 * The RS3 Ultra shares CompX product ids and settings behavior with the
 * Scyrox V8S. Keep the product identity Attack Shark while reusing the
 * existing V8S control implementation. The receiver's descriptor is generic,
 * so identify the paired mouse through CompX's 0x01 handshake instead.
 */
export class AttackSharkCompxHidClient extends ScyroxHidClient {
  private attackSharkIdentitySettled = false;
  private nextAttackSharkIdentifyAt = 0;
  private rs3UltraIdentified = false;

  /** The receiver can be paired with another mouse before the next open, so confirm it again. */
  override async close(): Promise<void> {
    await super.close();
    this.attackSharkIdentitySettled = false;
    this.nextAttackSharkIdentifyAt = 0;
    this.rs3UltraIdentified = false;
  }

  protected override async identify(): Promise<void> {
    if (this.attackSharkIdentitySettled || Date.now() < this.nextAttackSharkIdentifyAt) return;
    if (this.device.productId !== ATTACK_SHARK_RS3_ULTRA_RECEIVER) {
      this.attackSharkIdentitySettled = true;
      return;
    }

    try {
      const reply = await this.request(
        IDENTITY_COMMAND,
        0,
        scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY),
      );
      // The vendor app's 2.4 GHz capture returned CID/MID/type 0x7c/0x0e/0x05
      // for this RS3 Ultra. Unknown identities stay under the generic name.
      const identity = scyroxDecodeHandshake(reply);
      this.attackSharkIdentitySettled = true;
      this.rs3UltraIdentified = identity?.cid === ATTACK_SHARK_CID
        && identity.mid === RS3_ULTRA_MID;
    } catch {
      // The mouse can be asleep or out of range. Keep its generic name and
      // try the handshake again on a later full status read.
      this.nextAttackSharkIdentifyAt = Date.now() + IDENTIFY_RETRY_MS;
    }
  }

  protected override product(): LamzuAtlantisProduct | undefined {
    const product = super.product();
    if (!product) return undefined;

    const modelConfirmed = RS3_ULTRA_NAME.test(this.device.productName ?? "")
      || this.rs3UltraIdentified;
    return {
      ...product,
      brand: "Attack Shark",
      model: modelConfirmed ? "RS3 Ultra" : "Mouse",
      // Keep the wired RS3 Ultra's advertised 52K ceiling. The shared 3955
      // record halves values from 42,002 up, so only even values round-trip;
      // use a 2-DPI editor step across the range to avoid failed writes.
      // Apply the RS3 Ultra's confirmed limits on both wired and receiver links.
      ...(modelConfirmed ? { maxDpi: 52000, dpiStep: 2 } : {}),
    };
  }

  override displayName(): string {
    return RS3_ULTRA_NAME.test(this.device.productName ?? "") || this.rs3UltraIdentified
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

