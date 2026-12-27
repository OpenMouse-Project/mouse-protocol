import { LamzuAtlantisHidClient } from "../lamzu-atlantis/hid.ts";
import type { MouseStatus } from "../mouse-types.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import type { LamzuAtlantisProduct } from "@openmouse/protocol/lamzu";
import {
  SCYROX_HANDSHAKE_KEY,
  scyroxDecodeHandshake,
  scyroxEncodeHandshake,
} from "@openmouse/protocol/scyrox";

const COMPX_VENDOR_ID = 0x3554;
const ATTACK_SHARK_COMPX_WIRED_PID = 0xf515;
const ATTACK_SHARK_COMPX_RECEIVER_PID = 0xf517;
const ATTACK_SHARK_RECEIVER_NAME = /\bATTACK\s+SHARK\s+MOUSE\b/i;
const IDENTITY_COMMAND = 0x01;
const ATTACK_SHARK_CID = 0x7c;
const IDENTIFY_RETRY_MS = 3_000;
const ATTACK_SHARK_20K_ADDRESS = 225;

interface AttackSharkCompxModelSpec {
  readonly model: string;
  readonly mid: number;
  readonly wiredName: RegExp;
  readonly maxDpi: number;
  readonly dpiStep: number;
  /** Null when the model's 20K switch is not known; omit it for the V8S address. */
  readonly turboModeAddress?: number | null;
  readonly supportsLongDistanceCommand?: boolean;
  readonly supportsReceiverLedCommand?: boolean;
  readonly supportsDpiLighting?: boolean;
  readonly independentTurboMode?: boolean;
  readonly supportsSensorPerformanceMode?: boolean;
  readonly supportsSeparateDpiAxes?: boolean;
  /** Catalog fields where the model differs from the Scyrox V8S. */
  readonly product?: Partial<LamzuAtlantisProduct>;
}

/**
 * Known Attack Shark models on CompX's report-8 stack (VID 0x3554).
 *
 * The RS3 Ultra and V2 Air share the 3955 sensor record layout, which halves
 * values from 42,002 up, so only even DPI values round-trip cleanly; a 2-DPI
 * editor step prevents failed writes across the upper range. The V8 has a 3950
 * and keeps its stages in the legacy fields.
 */
const COMPX_MODELS: readonly AttackSharkCompxModelSpec[] = [
  {
    model: "RS3 Ultra",
    mid: 0x0e,
    wiredName: /\bRS3\s*ULTRA\b/i,
    maxDpi: 52000,
    dpiStep: 2,
  },
  {
    model: "V2 Air",
    mid: 0x13,
    wiredName: /\bV2\s*AIR\b/i,
    maxDpi: 60000,
    dpiStep: 2,
    // Hardware-verified on V2 Air firmware v5.22: toggling 20K FPS Scan Rate
    // flips flash 225 (not Scyrox V8S's flash 8), independent of flash 181;
    // Long Distance Mode uses command 0x16 instead of a flash byte.
    turboModeAddress: ATTACK_SHARK_20K_ADDRESS,
    supportsLongDistanceCommand: true,
    supportsReceiverLedCommand: true,
    supportsDpiLighting: true,
    independentTurboMode: true,
    // Hardware-verified on V2 Air firmware v5.22: flash 185 holds LP (0) / HP (1);
    // >= 2,000 Hz or wired runs in automatic Corded mode.
    supportsSensorPerformanceMode: true,
    supportsSeparateDpiAxes: true,
  },
  {
    model: "V8",
    mid: 0x05,
    wiredName: /^\s*V8\s*$/i,
    maxDpi: 42000,
    dpiStep: 50,
    // Hardware-verified on V8 firmware v3.03: the V2 Air's fields apply, with the
    // 20K scan rate at flash 225 and LP/HP at flash 185.
    turboModeAddress: ATTACK_SHARK_20K_ADDRESS,
    independentTurboMode: true,
    supportsSensorPerformanceMode: true,
    product: {
      // Hardware-read: six stages at flash 12, and flash 6912 is erased (0xff).
      dpiLayout: "legacy-doubled",
      maxDpiStages: 6,
      // The V8S's five 3955 heights do not describe a 3950, and neither lift-off
      // nor factory reset has been exercised on a V8.
      liftOffMillimetres: undefined,
      supportsFactoryReset: false,
      // Flash 173 held 6 while 183 held 3, so the two are separate settings.
      mirrorSleepToPerformanceTime: false,
    },
  },
];

function matchWiredModel(productName: string | undefined): AttackSharkCompxModelSpec | undefined {
  const name = productName ?? "";
  return COMPX_MODELS.find((spec) => spec.wiredName.test(name));
}

function matchMidModel(mid: number): AttackSharkCompxModelSpec | undefined {
  return COMPX_MODELS.find((spec) => spec.mid === mid);
}

/**
 * Attack Shark CompX models (RS3 Ultra, V2 Air, V8) share CompX product ids and
 * settings behavior with the Scyrox V8S. Keep the product identity Attack
 * Shark while reusing the existing V8S control implementation. The receiver's
 * descriptor is generic, so identify the paired mouse through CompX's 0x01
 * handshake instead.
 */
export class AttackSharkCompxHidClient extends ScyroxHidClient {
  private attackSharkIdentitySettled = false;
  private nextAttackSharkIdentifyAt = 0;
  private identifiedSpec: AttackSharkCompxModelSpec | null = null;

  /** The receiver can be paired with another mouse before the next open, so confirm it again. */
  override async close(): Promise<void> {
    await super.close();
    this.attackSharkIdentitySettled = false;
    this.nextAttackSharkIdentifyAt = 0;
    this.identifiedSpec = null;
  }

  protected override async identify(): Promise<void> {
    if (this.attackSharkIdentitySettled || Date.now() < this.nextAttackSharkIdentifyAt) return;
    if (this.device.productId !== ATTACK_SHARK_COMPX_RECEIVER_PID) {
      this.attackSharkIdentitySettled = true;
      return;
    }

    try {
      const reply = await this.request(
        IDENTITY_COMMAND,
        0,
        scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY),
      );
      // Capture-verified CID/MID/type pairs:
      // - RS3 Ultra: 0x7c / 0x0e / 0x05 (2.4 GHz)
      // - V2 Air:    0x7c / 0x13 / 0x05 (2.4 GHz), 0x03 (wired 8K)
      // - V8:        0x7c / 0x05 / 0x05 (2.4 GHz), 0x03 (wired 8K)
      // Unknown identities stay under the generic name.
      const identity = scyroxDecodeHandshake(reply);
      // A receiver without an awake mouse can answer CID 0 / MID 0, so ask again later.
      if (!identity || (identity.cid === 0 && identity.mid === 0)) {
        this.nextAttackSharkIdentifyAt = Date.now() + IDENTIFY_RETRY_MS;
        return;
      }
      this.attackSharkIdentitySettled = true;
      const previousModel = this.resolvedSpec();
      this.identifiedSpec = identity.cid === ATTACK_SHARK_CID
        ? (matchMidModel(identity.mid) ?? null)
        : null;
      if (this.resolvedSpec() !== previousModel) this.invalidateStatus();
    } catch {
      // The mouse can be asleep or out of range. Keep its generic name and
      // try the handshake again on a later full status read.
      this.nextAttackSharkIdentifyAt = Date.now() + IDENTIFY_RETRY_MS;
    }
  }

  private resolvedSpec(): AttackSharkCompxModelSpec | undefined {
    return matchWiredModel(this.device.productName) ?? this.identifiedSpec ?? undefined;
  }

  protected override product(): LamzuAtlantisProduct | undefined {
    const product = super.product();
    if (!product) return undefined;

    const spec = this.resolvedSpec();
    return {
      ...product,
      brand: "Attack Shark",
      model: spec ? spec.model : "Mouse",
      ...(spec ? { maxDpi: spec.maxDpi, dpiStep: spec.dpiStep, ...spec.product } : {}),
    };
  }

  override displayName(): string {
    const spec = this.resolvedSpec();
    return spec ? `Attack Shark ${spec.model}` : "Attack Shark Mouse";
  }

  private async ensureReceiverIdentified(): Promise<void> {
    if (!this.resolvedSpec() && this.device.productId === ATTACK_SHARK_COMPX_RECEIVER_PID) {
      await this.transaction(async () => {
        await this.identify();
      });
    }
  }

  /** Without a known model the V8S profile applies, and its writes read back as stored on a V8 too, so do not guess. */
  private async requireReceiverIdentified(): Promise<void> {
    await this.ensureReceiverIdentified();
    if (this.device.productId !== ATTACK_SHARK_COMPX_RECEIVER_PID || this.resolvedSpec()) return;
    throw new Error(this.attackSharkIdentitySettled
      ? "OpenMouse does not recognise this mouse, so nothing was changed."
      : "The mouse did not identify itself, so nothing was changed. Move the mouse and try again.");
  }

  protected override turboModeAddress(): number | null {
    const spec = this.resolvedSpec();
    if (!spec && this.device.productId === ATTACK_SHARK_COMPX_RECEIVER_PID) {
      return null;
    }
    return spec?.turboModeAddress === undefined ? super.turboModeAddress() : spec.turboModeAddress;
  }

  protected override supportsLongDistanceCommand(): boolean {
    return this.resolvedSpec()?.supportsLongDistanceCommand === true;
  }

  protected override supportsReceiverLedCommand(): boolean {
    return this.resolvedSpec()?.supportsReceiverLedCommand === true;
  }

  protected override supportsDpiLighting(): boolean {
    return this.resolvedSpec()?.supportsDpiLighting === true;
  }

  protected override linksTurboToPerformanceMode(): boolean {
    return this.resolvedSpec()?.independentTurboMode ? false : super.linksTurboToPerformanceMode();
  }

  protected override requiresPerformanceModeForTurbo(): boolean {
    return this.resolvedSpec()?.independentTurboMode ? false : super.requiresPerformanceModeForTurbo();
  }

  protected override supportsSensorPerformanceMode(): boolean {
    return this.resolvedSpec()?.supportsSensorPerformanceMode === true;
  }

  protected override supportsSeparateDpiAxes(): boolean {
    return this.resolvedSpec()?.supportsSeparateDpiAxes === true;
  }

  /** A mouse that woke up during a failed read can identify itself on the next one, so skip the retry delay. */
  override async readStatus(live = false): Promise<MouseStatus> {
    try {
      return await super.readStatus(live);
    } catch (error) {
      this.nextAttackSharkIdentifyAt = 0;
      throw error;
    }
  }

  override async setSensorMode(mode: "Eco" | "High" | "Ultra"): Promise<"Eco" | "High" | "Ultra"> {
    await this.ensureReceiverIdentified();
    return await super.setSensorMode(mode);
  }

  override async setTurboMode(enabled: boolean): Promise<boolean> {
    await this.ensureReceiverIdentified();
    return await super.setTurboMode(enabled);
  }

  override async setLongRangeMode(enabled: boolean): Promise<boolean> {
    await this.ensureReceiverIdentified();
    return await super.setLongRangeMode(enabled);
  }

  override async setReceiverLedModes(modes: readonly [number, number, number]): Promise<[number, number, number]> {
    const snapshot: [number, number, number] = [modes[0], modes[1], modes[2]];
    await this.ensureReceiverIdentified();
    return await super.setReceiverLedModes(snapshot);
  }

  override async setDpiLighting(
    mode: number,
    brightness: number,
    speed: number,
  ): Promise<{ mode: number; brightness: number; speed: number }> {
    await this.ensureReceiverIdentified();
    return await super.setDpiLighting(mode, brightness, speed);
  }

  override async setDpiStageColor(stage: number, color: string): Promise<string> {
    await this.ensureReceiverIdentified();
    return await super.setDpiStageColor(stage, color);
  }

  /** The paired mouse decides which flash region a stage is written to. */
  override async setDpi(dpi: number): Promise<number> {
    await this.requireReceiverIdentified();
    return await super.setDpi(dpi);
  }

  override async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    await this.requireReceiverIdentified();
    return await super.setDpiStageValue(stage, dpi);
  }

  override async setDpiStageCount(count: number): Promise<number> {
    await this.requireReceiverIdentified();
    return await super.setDpiStageCount(count);
  }

  override async setSleepTimeout(seconds: number): Promise<number> {
    await this.requireReceiverIdentified();
    return await super.setSleepTimeout(seconds);
  }

  override async setLiftOffScale(code: number): Promise<number> {
    await this.requireReceiverIdentified();
    return await super.setLiftOffScale(code);
  }

  override async factoryReset(): Promise<void> {
    await this.requireReceiverIdentified();
    await super.factoryReset();
  }

  /**
   * Undefined without separate axes: OpenMouse routes every stage edit here when it is callable.
   * Desktop looks for it on a client it has not opened, so a receiver offers it until the mouse is identified.
   */
  get setDpiStageAxes(): ((stage: number, x: number, y: number) => Promise<{ x: number; y: number }>) | undefined {
    const unidentified = this.device.productId === ATTACK_SHARK_COMPX_RECEIVER_PID
      && !this.resolvedSpec()
      && !this.attackSharkIdentitySettled;
    if (!this.supportsSeparateDpiAxes() && !unidentified) return undefined;
    return async (stage, x, y) => {
      await this.requireReceiverIdentified();
      // The caller can keep this function while the receiver is paired with another mouse.
      if (!this.supportsSeparateDpiAxes()) throw new Error("This mouse does not support separate X/Y DPI axes.");
      return await this.writeStageAxes(stage, x, y);
    };
  }

  static override isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== COMPX_VENDOR_ID) return false;
    const isWiredModel = device.productId === ATTACK_SHARK_COMPX_WIRED_PID
      && matchWiredModel(device.productName) !== undefined;
    const isGenericAttackSharkReceiver = device.productId === ATTACK_SHARK_COMPX_RECEIVER_PID
      && ATTACK_SHARK_RECEIVER_NAME.test(device.productName ?? "");
    return (isWiredModel || isGenericAttackSharkReceiver)
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }
}

