import { HATOR_LIGHT_EFFECT, HATOR_LIGHT_FLASH as LIGHT, hatorProduct } from "@openmouse/protocol/hator";
import { lamzuAtlantisFieldIsIntact } from "@openmouse/protocol/lamzu";
import { LamzuAtlantisHidClient } from "../lamzu-atlantis/hid.ts";
import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.ts";

/** Hator's effects under OpenMouse's shared mode names, in the order its software lists them. */
const EFFECTS: readonly (readonly [MouseLightingMode, number])[] = [
  ["Wave", HATOR_LIGHT_EFFECT.wave],
  ["Breathing single", HATOR_LIGHT_EFFECT.breathing],
  ["Static", HATOR_LIGHT_EFFECT.steady],
  ["Neon", HATOR_LIGHT_EFFECT.neon],
  ["Cycling", HATOR_LIGHT_EFFECT.cycling],
];
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** Hator's CompX mice: the shared Atlantis client with Hator's catalog and backlight. */
export class HatorHidClient extends LamzuAtlantisHidClient {
  constructor(device: HIDDevice) {
    super(device, hatorProduct(device.vendorId, device.productId) ?? null);
  }

  override displayName(): string {
    return `Hator ${this.product()?.model ?? "mouse"}`;
  }

  /** The DPI indicator's effect, brightness and speed, sealed at flash 76 to 83. */
  protected override supportsDpiLighting(): boolean {
    return true;
  }

  override async readStatus(live = false): Promise<MouseStatus> {
    const status = await super.readStatus(live);
    // A live sweep carries the cached backlight over, like every other setting.
    if (live && status.lighting) return status;
    const lighting = await this.transaction(() => this.readLighting());
    if (!lighting) return status;
    this.patch({ lighting });
    return { ...status, lighting };
  }

  /** Writes the backlight and returns what the mouse kept. */
  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    const { mode, color, speed, brightness } = lighting;
    const effect = EFFECTS.find(([name]) => name === mode)?.[1];
    if (mode !== "Off" && effect === undefined) throw new Error(`Unsupported Hator lighting mode: ${String(mode)}.`);
    const rgb = /^#([0-9a-f]{6})$/i.exec(color ?? "")?.[1];
    const isLevel = (level: number) => (LEVELS as readonly number[]).includes(level);
    if (effect !== undefined && (!rgb || !isLevel(speed ?? 0) || !isLevel((brightness ?? 0) / 10))) {
      throw new Error("Hator lighting needs a #rrggbb colour, a speed of 1 to 10 and a brightness of 10 to 100%.");
    }
    return await this.transaction(async () => {
      // Drop the cached value first: a failed read-back must not leave it looking current.
      this.patch({ lighting: undefined });
      await this.writeField(LIGHT.state, [effect === undefined ? 0 : 1]);
      if (effect !== undefined) {
        const value = Number.parseInt(rgb!, 16);
        await this.writeField(LIGHT.record, [
          effect, value >> 16, (value >> 8) & 0xff, value & 0xff, speed! - 1, brightness! / 10 - 1,
        ]);
      }
      const stored = await this.readLighting();
      this.patch({ lighting: stored });
      const kept = stored?.mode === mode && (effect === undefined
        || (stored.color === color!.toLowerCase() && stored.speed === speed && stored.brightness === brightness));
      if (!stored || !kept) throw new Error("The mouse did not keep the requested lighting.");
      return stored;
    });
  }

  async setLightsOffWhileMoving(enabled: boolean): Promise<boolean> {
    return await this.transaction(async () => {
      this.patch({ lighting: undefined });
      await this.writeField(LIGHT.offWhileMoving, [enabled ? 1 : 0]);
      const stored = await this.readLighting();
      this.patch({ lighting: stored });
      if (stored?.lightsOffWhileMoving !== enabled) {
        throw new Error("The mouse did not keep the lighting-off-while-moving setting.");
      }
      return enabled;
    });
  }

  /** Unqueued: the caller holds the transaction lock. Undefined when a field is not sealed. */
  private async readLighting(): Promise<MouseLighting | undefined> {
    const bytes = await this.readRaw(LIGHT.record, 9);
    const record = bytes.subarray(0, 7);
    const state = bytes.subarray(7, 9);
    const moving = await this.readRaw(LIGHT.offWhileMoving, 2);
    if (![record, state, moving].every((field) => lamzuAtlantisFieldIsIntact(field))) return undefined;
    const [effect = 0, r = 0, g = 0, b = 0, speed = 0, brightness = 0] = record;
    const level = (value: number) => Math.min(value, 9) + 1;
    return {
      zone: "Mouse",
      modes: ["Off", ...EFFECTS.map(([name]) => name)],
      mode: state[0] !== 1 || effect === 0 ? "Off" : EFFECTS.find(([, code]) => code === effect)?.[0] ?? null,
      color: `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`,
      color2: null,
      colorModes: ["Breathing single", "Static"],
      dualColorModes: [],
      reactiveModes: ["Wave", "Breathing single", "Neon", "Cycling"],
      speeds: LEVELS,
      speed: level(speed),
      brightness: level(brightness) * 10,
      brightnessLevels: LEVELS.map((value) => value * 10),
      brightnessModes: EFFECTS.map(([name]) => name),
      lightsOffWhileMoving: moving[0] === 1,
    };
  }

  static override isSupported(device: HIDDevice): boolean {
    return hatorProduct(device.vendorId, device.productId) !== undefined
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }
}
