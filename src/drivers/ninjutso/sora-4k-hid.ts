import { LamzuAtlantisHidClient } from "../lamzu-atlantis/hid.ts";
import {
  NINJUTSO_SORA_4K_CID,
  NINJUTSO_SORA_4K_MID,
  ninjutsoSora4kProduct,
} from "@openmouse/protocol/ninjutso";
import {
  SCYROX_HANDSHAKE_KEY,
  scyroxDecodeHandshake,
  scyroxEncodeHandshake,
} from "@openmouse/protocol/scyrox";

const HANDSHAKE_COMMAND = 0x01;

/**
 * Original Ninjutso Sora 4K (CompX report-8 flash stack on shared VID 0x3554):
 * - 0xf51a: wired USB-C (CID 0x11 / MID 0x01 / type 0x02)
 * - 0xf51b: 2.4 GHz 4K receiver (CID 0x11 / MID 0x01 / type 0x01)
 *
 * Uses the shared Atlantis report-8 flash transport with the PAW3395 legacy
 * four-byte DPI encoding and CompX `"pulsar"` polling-rate table. Verifies
 * CID/MID once per open session before reading or writing flash.
 */
export class NinjutsoSora4kHidClient extends LamzuAtlantisHidClient {
  private identityVerified = false;

  constructor(device: HIDDevice) {
    super(device, ninjutsoSora4kProduct(device.vendorId, device.productId) ?? null);
  }

  override async close(): Promise<void> {
    this.identityVerified = false;
    try {
      await super.close();
    } finally {
      this.identityVerified = false;
    }
  }

  private async ensureIdentity(): Promise<void> {
    if (this.identityVerified) return;
    const identity = scyroxDecodeHandshake(await this.request(
      HANDSHAKE_COMMAND,
      0,
      scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY),
    ));
    if (!identity || (identity.cid === 0 && identity.mid === 0)) {
      throw new Error("The receiver did not say which mouse is paired. The mouse may be asleep or out of range.");
    }
    if (identity.cid !== NINJUTSO_SORA_4K_CID || identity.mid !== NINJUTSO_SORA_4K_MID) {
      throw new Error(`The paired mouse (CID ${identity.cid}, MID ${identity.mid}) is not a Ninjutso Sora 4K.`);
    }
    this.identityVerified = true;
  }

  protected override async transaction<T>(operation: () => Promise<T>): Promise<T> {
    return await super.transaction(async () => {
      await this.ensureIdentity();
      return await operation();
    });
  }

  override displayName(): string {
    return "Ninjutso Sora 4K";
  }

  static override isSupported(device: HIDDevice): boolean {
    return ninjutsoSora4kProduct(device.vendorId, device.productId) !== undefined
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }
}
