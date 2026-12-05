/**
 * What every Angry Miao mouse has in common, whatever its wire protocol: the
 * vendor app (ammaster.angrymiao.com) offers the same options on the .100
 * (Yichip, `am30.ts`) and the .97 and .100R2 (Airoha RACE, `am35.ts`).
 */

export const ANGRY_MIAO_BRAND = "Angry Miao";

export const ANGRY_MIAO_RATES: readonly number[] = [125, 250, 500, 1000, 2000, 4000, 8000];

export const ANGRY_MIAO_LIFT_OFF_LEVELS = ["Low", "Medium", "High"] as const;
export type AngryMiaoLiftOff = (typeof ANGRY_MIAO_LIFT_OFF_LEVELS)[number];

/** Standby stops in seconds, 0 = never (the vendor presets). */
export const ANGRY_MIAO_SLEEP_OPTIONS: readonly number[] = [0, 15, 30, 60, 600, 1800, 3600];

/** The vendor app's one debounce slider, by gear index (30..0 ms). */
export const ANGRY_MIAO_DEBOUNCE_GEARS_MS: readonly number[] = [30, 25, 20, 15, 10, 5, 0];

const LOW_RATE_DEBOUNCE = [10, 8, 6, 4, 3, 2, 0] as const;

/** USB and 2.4 GHz raw debounce by gear, per report rate. Bluetooth always uses the 1000 Hz list. */
export const ANGRY_MIAO_DEBOUNCE_RAW: Readonly<Record<number, readonly number[]>> = {
  125: LOW_RATE_DEBOUNCE,
  250: LOW_RATE_DEBOUNCE,
  500: LOW_RATE_DEBOUNCE,
  1000: LOW_RATE_DEBOUNCE,
  2000: [20, 16, 12, 8, 4, 2, 0],
  4000: [39, 31, 23, 15, 7, 3, 0],
  8000: [79, 63, 47, 31, 15, 7, 0],
};

function debounceRawList(rateHz: number | undefined): readonly number[] {
  return (rateHz !== undefined && ANGRY_MIAO_DEBOUNCE_RAW[rateHz]) || LOW_RATE_DEBOUNCE;
}

/** Gear index for a raw USB debounce byte: exact match, else the nearest. */
export function angryMiaoDebounceGear(rateHz: number | undefined, raw: number): number {
  const list = debounceRawList(rateHz);
  const exact = list.indexOf(raw);
  if (exact >= 0) return exact;
  const nearest = Math.min(...list.map((value) => Math.abs(value - raw)));
  return list.findIndex((value) => Math.abs(value - raw) === nearest);
}

/** Raw bytes for one gear at a report rate: USB, 2.4 GHz and Bluetooth. */
export function angryMiaoDebounceRaw(
  rateHz: number | undefined,
  gear: number,
): { usb: number; rf: number; bt: number } {
  const list = debounceRawList(rateHz);
  return { usb: list[gear], rf: list[gear], bt: LOW_RATE_DEBOUNCE[gear] };
}

/** Button actions OpenMouse offers, in display order. Each protocol encodes them its own way. */
export const ANGRY_MIAO_BUTTON_ACTION_LABELS: readonly string[] = [
  "Left Click",
  "Right Click",
  "Middle Click",
  "Back",
  "Forward",
  "Scroll Up",
  "Scroll Down",
  "DPI Loop",
  "DPI +",
  "DPI -",
  "Volume Up",
  "Volume Down",
  "Mute",
  "Play/Pause",
  "Disabled",
];

/** One model's fixed facts, whatever its protocol. */
export interface AngryMiaoModel {
  brand: "Angry Miao";
  model: string;
  /** Left out where no source names it. */
  sensor?: string;
  maxPollingHz: number;
  minDpi: number;
  maxDpi: number;
  dpiStep: number;
  /** DPI stages the mouse holds. */
  maxDpiStages: number;
  /** Physical buttons; `slot` is the protocol's own button index. */
  buttons: ReadonlyArray<{ name: string; slot: number }>;
  /** Factory action per button name. */
  defaultButtonMappings: Readonly<Record<string, string>>;
}
