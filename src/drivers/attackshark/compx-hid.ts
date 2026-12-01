import { LamzuAtlantisHidClient } from "../lamzu-atlantis/hid.ts";
import type { LamzuAtlantisProduct } from "@openmouse/protocol/lamzu";
import type { MouseStatus } from "../mouse-types.ts";

const COMPX_VENDOR_ID = 0x3554;
const ATTACK_SHARK_RS3_ULTRA_WIRED = 0xf515;
const ATTACK_SHARK_RS3_ULTRA_RECEIVER = 0xf517;
const RS3_ULTRA_NAME = /\bRS3\s*ULTRA\b/i;
const ATTACK_SHARK_RECEIVER_NAME = /\bATTACK\s+SHARK\s+MOUSE\b/i;
const RS3_ULTRA_LIFT_OFF_MM = [0.7, 0.9, 1.2, 1.4, 1.6] as const;

/**
 * The Attack Shark RS3 Ultra reports the same CompX USB product ids as
 * Scyrox V8S, but its HID product string and advertised sensor range identify
 * a different product. Reuse the shared CompX flash transport and codecs while
 * keeping the device profile separate from Scyrox-only controls.
 *
 * The receiver descriptor is generic and its PID is shared with other mice;
 * it is deliberately shown as "Attack Shark Mouse" until a model can be
 * confirmed from the device itself.
 */
export class AttackSharkCompxHidClient extends LamzuAtlantisHidClient {
  constructor(device: HIDDevice) {
    super(device, AttackSharkCompxHidClient.product(device));
  }

  private static product(device: HIDDevice): LamzuAtlantisProduct | null {
    const modelConfirmed = RS3_ULTRA_NAME.test(device.productName ?? "");
    const wireless = device.productId === ATTACK_SHARK_RS3_ULTRA_RECEIVER;
    return {
      brand: "Attack Shark",
      model: modelConfirmed ? "RS3 Ultra" : "Mouse",
      wireless,
      pollingRates: [125, 250, 500, 1000, 2000, 4000, 8000],
      rateFamily: "pulsar",
      dpiLayout: "sensor3955",
      verified: true,
      minDpi: 50,
      // The receiver reports only a generic Attack Shark name. Do not apply
      // RS3-specific limits unless the HID descriptor confirms the model.
      maxDpi: modelConfirmed ? 52000 : 50000,
      dpiStep: modelConfirmed ? 1 : 50,
      maxDpiStages: 5,
      profileCount: 0,
      ...(modelConfirmed ? { liftOffMillimetres: RS3_ULTRA_LIFT_OFF_MM } : {}),
      // Keep model-specific/Scyrox-only controls out until verified on this
      // Attack Shark profile. DPI and polling are confirmed by the owner.
      supportsLiftOffDistance: false,
      supportsSleepTimeout: false,
      supportsMotionSync: false,
      supportsAngleSnapping: false,
      supportsRippleControl: false,
      supportsPerformanceMode: false,
      supportsHyperMode: false,
      supportsAngleTuning: false,
      supportsFactoryReset: false,
    };
  }

  override displayName(): string {
    return RS3_ULTRA_NAME.test(this.device.productName ?? "")
      ? "Attack Shark RS3 Ultra"
      : "Attack Shark Mouse";
  }

  override async readStatus(live = false): Promise<MouseStatus> {
    const status = await super.readStatus(live);
    return {
      ...status,
      activeProfile: null,
      profileCount: undefined,
      debounceMs: null,
      dpiStageColors: undefined,
      buttonMappings: undefined,
      buttonOptions: undefined,
    };
  }

  override async setButtonMapping(_button: string, _action: string): Promise<void> {
    throw new Error("Button remapping is not yet verified for the Attack Shark CompX profile.");
  }

  override async setDpiStageColor(_stage: number, _color: string): Promise<string> {
    throw new Error("DPI stage colors are not yet verified for the Attack Shark CompX profile.");
  }

  override async setDebounceTime(_milliseconds: number): Promise<number> {
    throw new Error("Debounce control is not yet verified for the Attack Shark CompX profile.");
  }

  override async setProfile(_profile: number): Promise<number> {
    throw new Error("Onboard profiles are not yet verified for the Attack Shark CompX profile.");
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== COMPX_VENDOR_ID) return false;
    const isWiredRs3 = device.productId === ATTACK_SHARK_RS3_ULTRA_WIRED
      && RS3_ULTRA_NAME.test(device.productName ?? "");
    const isGenericAttackSharkReceiver = device.productId === ATTACK_SHARK_RS3_ULTRA_RECEIVER
      && ATTACK_SHARK_RECEIVER_NAME.test(device.productName ?? "");
    return (isWiredRs3 || isGenericAttackSharkReceiver)
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }
}
