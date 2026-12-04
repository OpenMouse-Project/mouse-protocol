import type { MouseLighting, MouseStatus } from "../mouse-types.ts";
import {
  ANGRY_MIAO_BUTTON_ACTION_LABELS,
  ANGRY_MIAO_DEBOUNCE_GEARS_MS,
  ANGRY_MIAO_LIFT_OFF_LEVELS,
  ANGRY_MIAO_RATES,
  ANGRY_MIAO_SLEEP_OPTIONS,
  type AngryMiaoLiftOff,
  type AngryMiaoModel,
} from "@openmouse/protocol/angry-miao";

/** A change to the settings every Angry Miao mouse stores. Absent fields stay as the mouse has them. */
export interface AngryMiaoSettingsChange {
  /** When only the rate changes, the mouse keeps its debounce step, as the vendor app does. */
  reportRateHz?: number;
  debounceGear?: number;
  liftOff?: AngryMiaoLiftOff;
  angleSnapping?: boolean;
  rippleControl?: boolean;
  motionSync?: boolean;
  /** Seconds on the current link's timer; 0 = never. */
  sleepSeconds?: number;
}

export type AngryMiaoLightingChange =
  Pick<MouseLighting, "mode" | "color"> & Partial<Pick<MouseLighting, "zone" | "speed" | "brightness">>;

/**
 * What every Angry Miao client does the same way, whatever its wire protocol:
 * the settings OpenMouse offers, their validation, and one change at a time.
 * Each protocol subclass reads and writes the mouse through the hooks below.
 */
export abstract class AngryMiaoClientBase {
  device: HIDDevice;

  /** Reports go out one at a time. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Setting changes and status reads, one whole step at a time (see `exclusive`). */
  private settingsQueue: Promise<unknown> = Promise.resolve();

  constructor(device: HIDDevice) {
    this.device = device;
  }

  /** The connected model; drives the option lists and validation. */
  protected abstract get model(): AngryMiaoModel;

  abstract readStatus(): Promise<MouseStatus>;
  abstract setLighting(lighting: AngryMiaoLightingChange): Promise<MouseLighting>;

  /** Writes the change and reads it back; throws when the mouse does not keep it. Called inside `exclusive`. */
  protected abstract applySettings(change: AngryMiaoSettingsChange): Promise<void>;
  protected abstract writeBlastMode(enabled: boolean): Promise<boolean>;
  /** An out-of-range `index` means the active stage. */
  protected abstract writeDpiStage(x: number, y: number, index: number): Promise<void>;
  /** Returns the stage the mouse ends on. */
  protected abstract writeActiveDpiStage(index: number): Promise<number>;
  protected abstract writeDpiStageCount(count: number): Promise<number>;
  protected abstract writeButtonMapping(button: string, action: string): Promise<void>;
  protected abstract readButtonMappings(): Promise<Record<string, string>>;

  get supportedPollingRates(): number[] {
    return ANGRY_MIAO_RATES.filter((hz) => hz <= this.model.maxPollingHz);
  }

  /** Every writable DPI step; the app validates typed stage values against it. */
  getDpiOptions(): number[] {
    const { minDpi, maxDpi, dpiStep } = this.model;
    return Array.from({ length: Math.floor((maxDpi - minDpi) / dpiStep) + 1 }, (_, i) => minDpi + i * dpiStep);
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close();
  }

  protected enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Runs a whole setting change or status read before the next one starts, as the 8BitDo driver does.
   * Reads, edits and writes inside it still go through `enqueue` one report at a time. Nothing else can
   * change the device id or the profile mid-step, so a step checks them once, at its start.
   */
  protected exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.settingsQueue.then(operation, operation);
    this.settingsQueue = run.catch(() => undefined);
    return run;
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  async setReportRate(hz: number): Promise<number> {
    if (!this.supportedPollingRates.includes(hz)) {
      throw new Error(`Unsupported rate ${hz} Hz. Supported: ${this.supportedPollingRates.join(", ")}`);
    }
    await this.exclusive(() => this.applySettings({ reportRateHz: hz }));
    return hz;
  }

  async setPollingRate(rate: number): Promise<number> {
    return this.setReportRate(rate);
  }

  async setLiftOffDistance(level: AngryMiaoLiftOff): Promise<AngryMiaoLiftOff> {
    if (!ANGRY_MIAO_LIFT_OFF_LEVELS.includes(level)) throw new Error(`Lift-off level "${level}" is not available on this model.`);
    await this.exclusive(() => this.applySettings({ liftOff: level }));
    return level;
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    await this.exclusive(() => this.applySettings({ angleSnapping: enabled }));
    return enabled;
  }

  getDebounceMaxMs(): number {
    return Math.max(...ANGRY_MIAO_DEBOUNCE_GEARS_MS);
  }

  getDebounceOptions(): number[] {
    return [...ANGRY_MIAO_DEBOUNCE_GEARS_MS].sort((a, b) => a - b);
  }

  /** One slider sets every link, as in the vendor app. */
  async setDebounceTime(ms: number): Promise<number> {
    const distance = ANGRY_MIAO_DEBOUNCE_GEARS_MS.map((label) => Math.abs(label - ms));
    const gear = distance.indexOf(Math.min(...distance));
    await this.exclusive(() => this.applySettings({ debounceGear: gear }));
    return ANGRY_MIAO_DEBOUNCE_GEARS_MS[gear];
  }

  getSleepOptions(): number[] {
    return [...ANGRY_MIAO_SLEEP_OPTIONS];
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    const s = Math.max(0, Math.min(0xffff, Math.round(seconds)));
    await this.exclusive(() => this.applySettings({ sleepSeconds: s }));
    return s;
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    await this.exclusive(() => this.applySettings({ rippleControl: enabled }));
    return enabled;
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    await this.exclusive(() => this.applySettings({ motionSync: enabled }));
    return enabled;
  }

  /** Angry Miao's "Blast Mode". */
  setTurboMode(enabled: boolean): Promise<boolean> {
    return this.exclusive(() => this.writeBlastMode(enabled));
  }

  // ── DPI ───────────────────────────────────────────────────────────────────

  setDpiForStage(x: number, y: number, index: number): Promise<number> {
    return this.exclusive(() => this.writeStageDpi(x, y, index));
  }

  /** The stage editor's shared entry point; one value sets both axes. */
  setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.exclusive(() => this.writeStageDpi(dpi, dpi, stage));
  }

  async setDpi(dpi: number, dpiY = dpi): Promise<number> {
    await this.exclusive(() => this.writeStageDpi(dpi, dpiY, -1));
    return dpi;
  }

  setActiveDpiStage(index: number): Promise<number> {
    return this.exclusive(() => this.writeActiveDpiStage(index));
  }

  /** The DPI button cycles through the first `count` stages. */
  setDpiStageCount(count: number): Promise<number> {
    return this.exclusive(async () => {
      const { brand, model, maxDpiStages } = this.model;
      if (!Number.isInteger(count) || count < 1 || count > maxDpiStages) {
        throw new Error(`The ${brand} ${model} holds 1 to ${maxDpiStages} DPI stages.`);
      }
      return this.writeDpiStageCount(count);
    });
  }

  private async writeStageDpi(x: number, y: number, index: number): Promise<number> {
    const { minDpi, maxDpi, dpiStep } = this.model;
    if (![x, y].every((v) => Number.isInteger(v) && v >= minDpi && v <= maxDpi && (v - minDpi) % dpiStep === 0)) {
      throw new Error(`DPI must be ${minDpi}..${maxDpi} in ${dpiStep} DPI steps.`);
    }
    await this.writeDpiStage(x, y, index);
    return x;
  }

  // ── Buttons ───────────────────────────────────────────────────────────────

  getButtonOptions(): string[] {
    return [...ANGRY_MIAO_BUTTON_ACTION_LABELS];
  }

  /** The vendor app keeps a primary click on Left. */
  setButtonMapping(button: string, action: string): Promise<void> {
    return this.exclusive(() => this.writeButtonMapping(button, action));
  }

  /** Rewrites each button that differs from its factory action, as the vendor's restore does. */
  resetButtonMappings(): Promise<void> {
    return this.exclusive(async () => {
      const current = await this.readButtonMappings();
      for (const { name } of this.model.buttons) {
        const action = this.model.defaultButtonMappings[name];
        if (action !== undefined && current[name] !== action) await this.writeButtonMapping(name, action);
      }
    });
  }
}
