import { LamzuAtlantisHidClient } from "../lamzu-atlantis/hid.ts";
import {
  REDRAGON_COMPX_CID,
  REDRAGON_M933_ULT_MID,
  redragonCompxProduct,
} from "@openmouse/protocol/redragon";
import {
  SCYROX_HANDSHAKE_KEY,
  scyroxDecodeHandshake,
  scyroxEncodeHandshake,
} from "@openmouse/protocol/scyrox";

const HANDSHAKE_COMMAND = 0x01;

/**
 * Redragon M933-ULT (CompX report-8 stack on shared VID 0x3554):
 * - 0xfb35: 2.4 GHz 8K receiver (hardware-verified, CID 0x17 / MID 0x2f)
 * - 0xfb36: wired cable (hardware-verified; skips 0x01 handshake)
 *
 * Uses the shared Atlantis report-8 flash transport with the OM76 banded
 * four-byte DPI encoding.
 */
export class RedragonCompxHidClient extends LamzuAtlantisHidClient {
  private identitySettled = false;

  constructor(device: HIDDevice) {
    super(device, redragonCompxProduct(device.vendorId, device.productId) ?? null);
  }

  protected override async identify(): Promise<void> {
    if (this.identitySettled) return;
    if (!this.isWireless()) {
      this.identitySettled = true;
      return;
    }
    const identity = scyroxDecodeHandshake(await this.request(
      HANDSHAKE_COMMAND,
      0,
      scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY),
    ));
    if (!identity || (identity.cid === 0 && identity.mid === 0)) {
      throw new Error("The receiver did not say which mouse is paired. The mouse may be asleep or out of range.");
    }
    if (identity.cid !== REDRAGON_COMPX_CID || identity.mid !== REDRAGON_M933_ULT_MID) {
      throw new Error(`The paired mouse (CID ${identity.cid}, MID ${identity.mid}) is not a Redragon M933-ULT.`);
    }
    this.identitySettled = true;
  }

  protected override async transaction<T>(operation: () => Promise<T>): Promise<T> {
    return await super.transaction(async () => {
      await this.identify();
      return await operation();
    });
  }

  override async close(): Promise<void> {
    await super.close();
    this.identitySettled = false;
  }

  override displayName(): string {
    return "Redragon M933-ULT";
  }

  static override isSupported(device: HIDDevice): boolean {
    return redragonCompxProduct(device.vendorId, device.productId) !== undefined
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }
}
