import { LamzuAtlantisHidClient } from "../lamzu-atlantis/hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import type { LamzuAtlantisDpiLayout, LamzuAtlantisProduct } from "@openmouse/protocol/lamzu";
import {
  SCYROX_HANDSHAKE_KEY,
  scyroxDecodeHandshake,
  scyroxEncodeHandshake,
} from "@openmouse/protocol/scyrox";

const COMPX_VENDOR_ID = 0x3554;
const EWEADN_COMPX_WIRED_PID = 0xf515;
const EWEADN_COMPX_RECEIVER_PID = 0xf517;
const EWEADN_NAME = /\bEWEADN\b/i;
const IDENTITY_COMMAND = 0x01;
/**
 * EWEADN's CID on CompX's shared stack, read from the command 0x01 handshake
 * on the "EWEADN 8K" dongle (0x3554:0xf517, manufacturer "Compx"): the reply
 * carried CID 0x29, MID 0x08 and type 0x05 (wireless at 8K).
 */
const EWEADN_CID = 0x29;
const IDENTIFY_RETRY_MS = 3_000;

interface EweadnCompxModelSpec {
  readonly model: string;
  readonly mid: number;
  readonly wiredName?: RegExp;
  readonly maxDpi: number;
  readonly dpiStep: number;
  readonly dpiLayout?: LamzuAtlantisDpiLayout;
  readonly maxDpiStages?: number;
}

/**
 * Known EWEADN models on CompX's report-8 stack (VID 0x3554).
 *
 * The Z7 shares the Scyrox V8S product ids, but a capture behind the
 * "EWEADN 8K" dongle showed its flash is laid out like the V8's, not the
 * V8S's: six sealed DPI records sit in the legacy region at flash 12 (400
 * through 30,000 in 50-DPI steps) while the 3955 records at 6912 are blank.
 * Reading them through the V8S's 3955 layout is what made the first live
 * connection fail on "corrupt DPI stage from address 6912".
 */
const COMPX_MODELS: readonly EweadnCompxModelSpec[] = [
  {
    model: "Z7",
    mid: 0x08,
    wiredName: /\bZ7\b/i,
    dpiLayout: "legacy",
    // The six stored stages topped out at 30,000 and the 3955 region was
    // blank, so the ceiling follows the 3950-family V8 rather than the
    // V8S's unverified 50,000.
    maxDpi: 30000,
    dpiStep: 50,
    // All six stored records sealed cleanly, so the client shows six stages.
    maxDpiStages: 6,
  },
];

function matchWiredModel(productName: string | undefined): EweadnCompxModelSpec | undefined {
  const name = productName ?? "";
  return COMPX_MODELS.find((spec) => spec.wiredName !== undefined && spec.wiredName.test(name));
}

function matchMidModel(mid: number): EweadnCompxModelSpec | undefined {
  return COMPX_MODELS.find((spec) => spec.mid === mid);
}

/**
 * EWEADN's CompX models (Z7 so far) share CompX product ids and settings
 * behavior with the Scyrox V8S. Keep the product identity EWEADN while reusing
 * the existing V8S control implementation. The receiver's descriptor is
 * generic ("EWEADN 8K" says nothing about the paired mouse), so identify the
 * mouse through CompX's 0x01 handshake instead; a wired enumeration that
 * already carries the model token ("EWEADN Z7 …") settles without one.
 *
 * Captured 2026-12-26 on the Z7 behind its dongle: the handshake identity, the
 * legacy flash layout and the sealed-write path are hardware-verified, every
 * field the sweep touched accepted its write and read back the stored byte
 * (see docs/eweadn-z7.md).
 */
export class EweadnCompxHidClient extends ScyroxHidClient {
  private eweadnIdentitySettled = false;
  private nextEweadnIdentifyAt = 0;
  private identifiedSpec: EweadnCompxModelSpec | null = null;
  private identifyAttempted = false;

  /** The receiver can be paired with another mouse before the next open, so confirm it again. */
  override async close(): Promise<void> {
    await super.close();
    this.eweadnIdentitySettled = false;
    this.nextEweadnIdentifyAt = 0;
    this.identifiedSpec = null;
    this.identifyAttempted = false;
  }

  protected override async identify(): Promise<void> {
    if (this.eweadnIdentitySettled || Date.now() < this.nextEweadnIdentifyAt) return;
    const before = this.effectiveSpec();
    // A wired enumeration that already carries the model token needs no handshake.
    const named = matchWiredModel(this.device.productName);
    if (named) {
      this.identifiedSpec = named;
      this.eweadnIdentitySettled = true;
      return;
    }
    this.identifyAttempted = true;
    try {
      // A wireless mouse behind the dongle can stay silent past the shared
      // 3-attempt window while it wakes: the live capture needed several
      // tries to land the first answered report, and a timed-out handshake
      // here would leave the read on the generic V8S layout (the "corrupt DPI
      // stage from address 6912" failure). Give the handshake the long window.
      const reply = await this.request(IDENTITY_COMMAND, 0, scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY), {
        attempts: 6,
      });
      const identity = scyroxDecodeHandshake(reply);
      if (!identity || (identity.cid === 0 && identity.mid === 0)) {
        this.nextEweadnIdentifyAt = Date.now() + IDENTIFY_RETRY_MS;
      } else {
        this.eweadnIdentitySettled = true;
        if (identity.cid === EWEADN_CID) this.identifiedSpec = matchMidModel(identity.mid) ?? null;
      }
    } catch {
      this.nextEweadnIdentifyAt = Date.now() + IDENTIFY_RETRY_MS;
    }
    if (this.effectiveSpec() !== before) this.invalidateStatus();
  }

  private resolvedSpec(): EweadnCompxModelSpec | null {
    return matchWiredModel(this.device.productName) ?? this.identifiedSpec;
  }

  /**
   * The spec that shapes the flash read. When the handshake never settled — a
   * mouse that slept through the whole retry window — guessing the single
   * known model on this stack is safer than the generic V8S catalog: the
   * catalog reads blank 3955 records and kills the entire status read on
   * "corrupt DPI stage from address 6912" even though the mouse is awake and
   * answering every other command. A settled unknown id keeps the generic
   * catalog, because the paired mouse may genuinely not be a Z7.
   */
  private effectiveSpec(): EweadnCompxModelSpec | null {
    const guessed = !this.eweadnIdentitySettled && this.identifyAttempted ? COMPX_MODELS[0] : null;
    return this.resolvedSpec() ?? guessed;
  }

  /** Layout-dependent writes need the handshake choice first, so they do not use the wrong flash region. */
  private async requireIdentified(): Promise<void> {
    if (this.resolvedSpec()) return;
    await this.transaction(async () => {
      this.nextEweadnIdentifyAt = 0;
      await this.identify();
    });
    if (this.resolvedSpec()) return;
    throw new Error(this.eweadnIdentitySettled
      ? "OpenMouse does not recognise this mouse, so nothing was changed."
      : "The mouse did not identify itself, so nothing was changed. Move the mouse and try again.");
  }

  override async setDpi(dpi: number): Promise<number> {
    await this.requireIdentified();
    return await super.setDpi(dpi);
  }

  override async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    await this.requireIdentified();
    return await super.setDpiStageValue(stage, dpi);
  }

  override async setDpiStageCount(count: number): Promise<number> {
    await this.requireIdentified();
    return await super.setDpiStageCount(count);
  }

  override async setDpiStageColor(stage: number, color: string): Promise<string> {
    await this.requireIdentified();
    return await super.setDpiStageColor(stage, color);
  }

  protected override turboModeAddress(): number | null {
    return null;
  }

  protected override product(): LamzuAtlantisProduct | undefined {
    const catalog = super.product();
    if (!catalog) return catalog;
    const spec = this.effectiveSpec();
    return {
      ...catalog,
      brand: "EWEADN",
      model: spec?.model ?? "Mouse",
      liftOffMillimetres: undefined,
      supportsFactoryReset: false,
      ...(spec
        ? {
            maxDpi: spec.maxDpi,
            dpiStep: spec.dpiStep,
            ...(spec.dpiLayout ? { dpiLayout: spec.dpiLayout } : {}),
            ...(spec.maxDpiStages ? { maxDpiStages: spec.maxDpiStages } : {}),
          }
        : {}),
    };
  }

  override displayName(): string {
    return `EWEADN ${this.resolvedSpec()?.model ?? "Mouse"}`;
  }

  static override isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== COMPX_VENDOR_ID) return false;
    const isCompX = device.productId === EWEADN_COMPX_WIRED_PID
      || device.productId === EWEADN_COMPX_RECEIVER_PID;
    return isCompX
      && EWEADN_NAME.test(device.productName ?? "")
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }
}