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
const IDENTIFY_RETRY_MS = 30_000;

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
  private nextIdentifyAt = 0;
  protected identifyRetryMs = IDENTIFY_RETRY_MS;

  constructor(device: HIDDevice) {
    super(device, redragonCompxProduct(device.vendorId, device.productId) ?? null);
  }

  protected override async identify(): Promise<void> {
    if (this.identitySettled || Date.now() < this.nextIdentifyAt) return;
    if (!this.isWireless()) {
      this.identitySettled = true;
      return;
    }
    const reply = await this.request(
      HANDSHAKE_COMMAND,
      0,
      scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY),
    ).catch(() => null);
    const identity = reply && scyroxDecodeHandshake(reply);
    if (!identity || (identity.cid === 0 && identity.mid === 0)) {
      this.nextIdentifyAt = Date.now() + this.identifyRetryMs;
      return;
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
    this.nextIdentifyAt = 0;
  }

  override displayName(): string {
    return "Redragon M933-ULT";
  }

  static override isSupported(device: HIDDevice): boolean {
    return redragonCompxProduct(device.vendorId, device.productId) !== undefined
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }
}
