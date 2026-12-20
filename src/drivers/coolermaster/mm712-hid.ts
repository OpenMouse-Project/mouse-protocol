import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.ts";
import { coolermasterParseHexColor, coolermasterToHexColor } from "@openmouse/protocol/coolermaster";
import {
  MM712_BUTTON_ACTIONS,
  MM712_BUTTONS_SIZE,
  MM712_CMD_BUTTONS,
  MM712_CMD_COMMIT,
  MM712_CMD_DEBOUNCE,
  MM712_CMD_LIGHTING,
  MM712_CMD_PERFORMANCE,
  MM712_CMD_PROFILE,
  MM712_CMD_STATUS,
  MM712_DEBOUNCE_OPTIONS,
  MM712_DONGLE_PRODUCT_ID,
  MM712_DONGLE_REPORT_SIZE,
  MM712_DPI_MAX,
  MM712_DPI_MIN,
  MM712_DPI_STAGE_COUNT,
  MM712_DPI_STEP,
  MM712_LIGHTING_BREATHING,
  MM712_LIGHTING_CUSTOM_COLOR,
  MM712_LIGHTING_CYCLE,
  MM712_LIGHTING_OFF,
  MM712_LIGHTING_STATIC,
  MM712_PERFORMANCE_SIZE,
  MM712_POLLING_RATES,
  MM712_PRODUCT_IDS,
  MM712_PROFILE_COUNT,
  MM712_REPORT_ID,
  MM712_SLEEP_OPTIONS,
  MM712_USAGE,
  MM712_USAGE_PAGE,
  MM712_VENDOR_ID,
  MM712_WIRED_REPORT_SIZE,
  mm712DecodeButtons,
  mm712DecodeLightingEffect,
  mm712DecodePage,
  mm712DecodePerformance,
  mm712DecodeStatus,
  mm712IsReply,
  mm712LightingEffectRequest,
  mm712ReadPageRequest,
  mm712ReplaceStage,
  mm712Request,
  mm712SetButtonRequest,
  mm712StageCountUpdate,
  mm712StageOrder,
  mm712UpdatePerformance,
  mm712WriteBlockRequests,
  MM712_BUTTONS,
  type Mm712ButtonMap,
  type Mm712LightingEffect,
  type Mm712Performance,
  type Mm712PerformanceUpdate,
} from "@openmouse/protocol/coolermaster/mm712";

const RESPONSE_TIMEOUT_MS = 1000;
const STATUS_ATTEMPTS = 3;
const NAME = "Cooler Master MM712";
/** What the app passes to `setSleepTimeout` to turn auto sleep off. */
const SLEEP_OFF = 0xffff;

const LIGHTING_MODES: ReadonlyMap<MouseLightingMode, number> = new Map([
  ["Static", MM712_LIGHTING_STATIC],
  ["Breathing single", MM712_LIGHTING_BREATHING],
  ["Cycling", MM712_LIGHTING_CYCLE],
  ["Off", MM712_LIGHTING_OFF],
]);

/** A write that was not confirmed, and how to take it back. */
interface Unfinished {
  profile: number;
  /** The profile the user switched to meanwhile, to go back to afterwards. */
  returnTo: number | null;
  /** The connection it belongs to; see `recover`. */
  generation: number;
  /** Whether a commit was sent, so the mouse may already have stored it. */
  committed: boolean;
  /** Write the old value back and check it; throws when it cannot tell. */
  undo: () => Promise<void>;
}

interface Waiter {
  request: Uint8Array;
  resolve: (reply: Uint8Array) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * WebHID driver for the Cooler Master MM712 over its 2.4 GHz dongle or cable.
 *
 * Writes take effect at once but are lost at power off or on a profile switch
 * until a commit stores them, so every setter writes, reads back, and only
 * then commits. A write that cannot be confirmed is undone, and no later change
 * is accepted until that worked, because a commit stores everything that is live.
 *
 * Settings belong to whichever profile is active, and a button on the mouse can
 * change that at any moment, so each operation checks it stayed on one profile.
 */
export class CoolerMasterMm712HidClient {
  readonly device: HIDDevice;
  /** The interface that answered; on the dongle it can be a sibling of `device`. */
  private link: HIDDevice | null = null;
  private waiter: Waiter | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private unfinished: Unfinished | null = null;
  /** Counts `close()` calls, so work queued before one never runs after it. */
  private generation = 0;

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    if (event.reportId !== MM712_REPORT_ID) return;
    const { buffer, byteOffset, byteLength } = event.data;
    const reply = new Uint8Array(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer);
    const waiter = this.waiter;
    if (!waiter || !mm712IsReply(waiter.request, reply)) return;
    clearTimeout(waiter.timer);
    this.waiter = null;
    waiter.resolve(reply);
  };

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === MM712_VENDOR_ID
      && MM712_PRODUCT_IDS.includes(device.productId)
      && device.collections.some(({ usagePage, usage }) => usagePage === MM712_USAGE_PAGE && usage === MM712_USAGE);
  }

  get pollIntervalMs(): number {
    return 30_000;
  }

  getDpiOptions(): number[] {
    return Array.from(
      { length: (MM712_DPI_MAX - MM712_DPI_MIN) / MM712_DPI_STEP + 1 },
      (_, index) => MM712_DPI_MIN + index * MM712_DPI_STEP,
    );
  }

  getSupportedPollingRates(): number[] {
    return [...MM712_POLLING_RATES];
  }

  getDebounceOptions(): number[] {
    return [...MM712_DEBOUNCE_OPTIONS];
  }

  getDebounceMaxMs(): number {
    return MM712_DEBOUNCE_OPTIONS.at(-1)!;
  }

  getSleepOptions(): number[] {
    return [...MM712_SLEEP_OPTIONS];
  }

  async open(): Promise<void> {
    await this.serialized(async () => undefined);
  }

  async close(): Promise<void> {
    this.generation += 1;
    this.failWaiter(new Error("The MM712 was closed."));
    const link = this.link;
    this.link = null;
    if (!link) return;
    link.removeEventListener("inputreport", this.onInputReport);
    if (link.opened) await link.close();
  }

  async startNotifications(_onChange?: () => void): Promise<boolean> {
    return false;
  }

  readStatus(): Promise<MouseStatus> {
    return this.serialized(async () => {
      await this.recover();
      const { status, performance, debounceMs, lighting, buttons } = await this.readSnapshot();

      const order = mm712StageOrder(performance);
      const active = performance.stages[performance.activeStage]!;
      return {
        brand: "Cooler Master",
        name: NAME,
        ui: {
          family: "coolermaster-mm712",
          defaultDisplayName: NAME,
          valuesVerified: true,
          settingsReady: true,
          showAdvancedSection: true,
          hideRippleControl: true,
          hideMotionSync: true,
          hideUnsupportedPollingRates: true,
          dpiStageEditor: {
            maxStages: MM712_DPI_STAGE_COUNT,
            countEditable: true,
            minDpi: MM712_DPI_MIN,
            maxDpi: MM712_DPI_MAX,
            stepDpi: MM712_DPI_STEP,
          },
        },
        batteryPercent: status.batteryPercent,
        batteryState: status.charging ? "Charging" : status.wireless ? "Discharging" : "Unknown",
        dpi: active.x,
        dpiY: active.y,
        supportsSeparateDpiAxes: true,
        dpiStages: performance.enabledStages.map((slot) => performance.stages[slot]!.x),
        dpiStagesY: performance.enabledStages.map((slot) => performance.stages[slot]!.y),
        dpiStoredStages: order.map((slot) => performance.stages[slot]!.x),
        dpiStoredStagesY: order.map((slot) => performance.stages[slot]!.y),
        activeDpiStage: performance.enabledStages.indexOf(performance.activeStage),
        pollingRateHz: performance.pollingRateHz,
        supportedPollingRates: [...MM712_POLLING_RATES],
        debounceMs,
        sleepTimeout: performance.sleepTimeout,
        liftOffDistance: performance.liftOffDistance,
        supportedLiftOffDistances: ["Low", "High"],
        angleSnapping: performance.angleSnapping,
        activeProfile: status.profile + 1,
        profileCount: MM712_PROFILE_COUNT,
        connectionType: status.wireless ? "Wireless" : "Wired",
        firmware: [],
        ...(lighting ? { lighting } : {}),
        ...(buttons ? {
          buttonMappings: { ...buttons.mappings },
          buttonOptions: [...MM712_BUTTON_ACTIONS.keys()],
          fixedButtons: fixedButtons(buttons),
        } : {}),
      };
    });
  }

  async setDpi(dpi: number, dpiY = dpi): Promise<number> {
    const result = await this.updatePerformance((current) => ({
      stages: mm712ReplaceStage(current.stages, current.activeStage, dpi, dpiY),
    }));
    return result.stages[result.activeStage]!.x;
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    const result = await this.updatePerformance((current) => ({ activeStage: visibleSlot(current, stage) }));
    return result.enabledStages.indexOf(result.activeStage);
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return (await this.setDpiStageAxes(stage, dpi, dpi)).x;
  }

  async setDpiStageAxes(stage: number, x: number, y: number): Promise<{ x: number; y: number }> {
    const result = await this.updatePerformance((current) => ({
      stages: mm712ReplaceStage(current.stages, visibleSlot(current, stage), x, y),
    }));
    return result.stages[visibleSlot(result, stage)]!;
  }

  async setDpiStageCount(count: number): Promise<number> {
    const result = await this.updatePerformance((current) => mm712StageCountUpdate(current, count));
    return result.enabledStages.length;
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    return (await this.updatePerformance(() => ({ pollingRateHz }))).pollingRateHz;
  }

  async setLiftOffDistance(liftOffDistance: "Low" | "Medium" | "High"): Promise<"Low" | "High"> {
    if (liftOffDistance === "Medium") throw new RangeError("The MM712 lift-off distance is 'Low' or 'High'.");
    return (await this.updatePerformance(() => ({ liftOffDistance }))).liftOffDistance;
  }

  async setAngleSnapping(angleSnapping: boolean): Promise<boolean> {
    return (await this.updatePerformance(() => ({ angleSnapping }))).angleSnapping;
  }

  async setSleepTimeout(seconds: number): Promise<number | null> {
    const sleepTimeout = seconds === SLEEP_OFF ? null : seconds;
    return (await this.updatePerformance(() => ({ sleepTimeout }))).sleepTimeout;
  }

  async setDebounceTime(ms: number): Promise<number> {
    if (!MM712_DEBOUNCE_OPTIONS.includes(ms)) throw new RangeError("The MM712 debounce time is 1-6 ms.");
    return this.transaction(async () => {
      const before = await this.readDebounce();
      const write = async (value: number): Promise<number> => {
        await this.exchange(this.request(MM712_CMD_DEBOUNCE, 0x02, [value]));
        if (await this.readDebounce() !== value) throw new Error("The MM712 did not keep the debounce time.");
        return value;
      };
      return { apply: () => write(ms), undo: async () => { await write(before); } };
    });
  }

  /** Switch the onboard profile, counted from 1. */
  async setProfile(profile: number): Promise<number> {
    if (!Number.isInteger(profile) || profile < 1 || profile > MM712_PROFILE_COUNT) {
      throw new RangeError(`The MM712 profile must be 1-${MM712_PROFILE_COUNT}.`);
    }
    return this.serialized(async () => {
      await this.recover();
      await this.switchProfile(profile - 1);
      return profile;
    });
  }

  async setButtonMapping(button: string, action: string): Promise<string> {
    return this.transaction(async () => {
      const before = await this.readBlock(MM712_CMD_BUTTONS, MM712_BUTTONS_SIZE);
      if (fixedButtons(mm712DecodeButtons(before)).includes(button)) {
        throw new Error(`The MM712 ${button} button cannot be remapped here.`);
      }
      const request = mm712SetButtonRequest(this.reportSize(), button, action);
      const offset = 1 + (MM712_BUTTONS as readonly string[]).indexOf(button) * 2;
      const write = async (type: number, value: number): Promise<void> => {
        await this.exchange(this.request(MM712_CMD_BUTTONS, 0x04, [request[3]!, type, value]));
        const after = await this.readBlock(MM712_CMD_BUTTONS, MM712_BUTTONS_SIZE);
        if (after[offset] !== type || after[offset + 1] !== value) {
          throw new Error("The MM712 did not keep the button assignment.");
        }
      };
      return {
        apply: async () => {
          await write(request[4]!, request[5]!);
          return action;
        },
        undo: () => write(before[offset]!, before[offset + 1]!),
      };
    });
  }

  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    const mode = lighting.mode === null ? undefined : LIGHTING_MODES.get(lighting.mode);
    if (mode === undefined) throw new Error(`Unsupported MM712 lighting mode: ${lighting.mode}`);
    return this.transaction(async () => {
      const modeBefore = await this.readLightingMode();
      const stored = mode === MM712_LIGHTING_OFF ? null : await this.readLightingEffect(mode);
      const write = async (effect: Mm712LightingEffect | null, activeMode: number): Promise<void> => {
        if (effect) {
          const request = mm712LightingEffectRequest(this.reportSize(), mode, effect);
          await this.exchange(request);
          // Compare the bytes that were sent, after rounding and clamping.
          const after = mm712LightingEffectRequest(this.reportSize(), mode, await this.readLightingEffect(mode));
          if (after.some((byte, index) => byte !== request[index])) throw new Error("The MM712 did not keep the lighting settings.");
        }
        await this.exchange(this.request(MM712_CMD_LIGHTING, 0x08, [activeMode]));
        if (await this.readLightingMode() !== activeMode) throw new Error("The MM712 did not change its lighting.");
      };
      return {
        apply: async () => {
          await write(stored && lightingTarget(stored, lighting), mode);
          return this.readLighting();
        },
        undo: () => write(stored, modeBefore),
      };
    });
  }

  /** Everything the status shows, read while one profile stayed active. */
  private async readSnapshot() {
    for (let attempt = 0; attempt < STATUS_ATTEMPTS; attempt += 1) {
      const status = mm712DecodeStatus(await this.read(this.request(MM712_CMD_STATUS, 0x00)));
      const performance = mm712DecodePerformance(await this.readBlock(MM712_CMD_PERFORMANCE, MM712_PERFORMANCE_SIZE));
      const debounceMs = await this.readDebounce();
      const lighting = await this.readLighting().catch(() => undefined);
      const buttons = await this.readButtons().catch(() => null);
      if (await this.readProfile() === status.profile) return { status, performance, debounceMs, lighting, buttons };
    }
    throw new Error("The MM712 kept changing profile while it was being read.");
  }

  private async readProfile(): Promise<number> {
    return (await this.read(this.request(MM712_CMD_PROFILE, 0x02)))[3]!;
  }

  /** Zero-based. The mouse loads the profile as stored, dropping anything uncommitted. */
  private async switchProfile(profile: number): Promise<void> {
    await this.exchange(this.request(MM712_CMD_PROFILE, 0x01, [profile]));
    if (await this.readProfile() !== profile) throw new Error("The MM712 did not switch profile.");
  }

  private async readDebounce(): Promise<number> {
    return (await this.read(this.request(MM712_CMD_DEBOUNCE, 0x01)))[3]!;
  }

  private async readLightingMode(): Promise<number> {
    return (await this.read(this.request(MM712_CMD_LIGHTING, 0x07)))[3]!;
  }

  private async readLightingEffect(mode: number): Promise<Mm712LightingEffect> {
    return mm712DecodeLightingEffect(await this.read(this.request(MM712_CMD_LIGHTING, 0x03, [mode])));
  }

  private async readLighting(): Promise<MouseLighting> {
    const modeId = await this.readLightingMode();
    const mode = [...LIGHTING_MODES].find(([, id]) => id === modeId)?.[0] ?? "Off";
    const effect = mode === "Off" ? null : await this.readLightingEffect(modeId);
    return {
      zone: "Logo",
      modes: [...LIGHTING_MODES.keys()],
      mode,
      color: effect && mode !== "Cycling" ? coolermasterToHexColor(effect.color) : null,
      color2: null,
      colorModes: ["Static", "Breathing single"],
      dualColorModes: [],
      reactiveModes: ["Breathing single", "Cycling"],
      speeds: [1, 2, 3, 4, 5],
      speed: effect && mode !== "Static" ? effect.speed + 1 : null,
      brightness: effect ? brightnessPercent(effect) : null,
      brightnessLevels: [0, 25, 50, 75, 100],
      brightnessModes: ["Static", "Breathing single", "Cycling"],
    };
  }

  private async readButtons(): Promise<Mm712ButtonMap> {
    return mm712DecodeButtons(await this.readBlock(MM712_CMD_BUTTONS, MM712_BUTTONS_SIZE));
  }

  private updatePerformance(change: (current: Mm712Performance) => Mm712PerformanceUpdate): Promise<Mm712Performance> {
    return this.transaction(async () => {
      // Always from a fresh read: the DPI and profile buttons on the mouse
      // change this block behind the app's back.
      const before = await this.readBlock(MM712_CMD_PERFORMANCE, MM712_PERFORMANCE_SIZE);
      const next = mm712UpdatePerformance(before, change(mm712DecodePerformance(before)));
      const write = async (block: Uint8Array): Promise<void> => {
        await this.writeBlock(MM712_CMD_PERFORMANCE, block);
        const after = await this.readBlock(MM712_CMD_PERFORMANCE, MM712_PERFORMANCE_SIZE);
        if (after.some((byte, index) => byte !== block[index])) throw new Error("The MM712 did not keep the new settings.");
      };
      return {
        apply: async () => {
          await write(next);
          return mm712DecodePerformance(next);
        },
        undo: () => write(before),
      };
    });
  }

  /**
   * Run one change: `prepare` reads the current value without writing, `apply`
   * writes the new one and checks it, and only then is it stored.
   */
  private transaction<T>(prepare: () => Promise<{ apply: () => Promise<T>; undo: () => Promise<void> }>): Promise<T> {
    return this.serialized(async () => {
      await this.recover();
      const profile = await this.readProfile();
      const { apply, undo } = await prepare();
      await this.expectProfile(profile);
      const unfinished: Unfinished = { profile, returnTo: null, generation: this.generation, committed: false, undo };
      this.unfinished = unfinished;
      try {
        const result = await apply();
        await this.expectProfile(profile);
        unfinished.committed = true;
        await this.commit();
        // A commit stores whichever profile is active, so it only counts when
        // this one still is.
        await this.expectProfile(profile);
        this.unfinished = null;
        return result;
      } catch (error) {
        // When this fails too, the next operation starts by trying it again.
        await this.recover().catch(() => undefined);
        throw error;
      }
    });
  }

  /** Take back an unconfirmed write. Throws while that has not worked. */
  private async recover(): Promise<void> {
    const unfinished = this.unfinished;
    if (!unfinished) return;
    if (unfinished.generation !== this.generation) {
      // Another client may have changed the mouse since this one was closed,
      // and an old value must not overwrite that. The next read shows what is live.
      this.unfinished = null;
      return;
    }
    const active = await this.readProfile();
    if (active !== unfinished.profile) {
      // The profile button was pressed midway, so part of the write may be live
      // on the new profile. Leaving it drops that, and returning reloads it.
      unfinished.returnTo = active;
      await this.switchProfile(unfinished.profile);
    }
    await unfinished.undo();
    await this.expectProfile(unfinished.profile);
    if (unfinished.committed) {
      await this.commit();
      await this.expectProfile(unfinished.profile);
    }
    if (unfinished.returnTo !== null) await this.switchProfile(unfinished.returnTo);
    this.unfinished = null;
  }

  private async expectProfile(profile: number): Promise<void> {
    if (await this.readProfile() !== profile) {
      throw new Error("The MM712 switched profile during the change, so the change was not kept. Try again.");
    }
  }

  private async readBlock(command: number, size: number): Promise<Uint8Array> {
    const bytes: number[] = [];
    let pages = 1;
    for (let page = 0; page < pages; page += 1) {
      const reply = mm712DecodePage(await this.read(mm712ReadPageRequest(this.reportSize(), command, page)));
      if (reply.pageCount !== null) pages = reply.pageCount;
      bytes.push(...reply.data);
    }
    if (bytes.length < size) throw new Error("The MM712 sent an incomplete settings block.");
    return Uint8Array.from(bytes.slice(0, size));
  }

  private async writeBlock(command: number, block: Uint8Array): Promise<void> {
    for (const report of mm712WriteBlockRequests(this.reportSize(), command, block)) await this.exchange(report);
  }

  private async commit(): Promise<void> {
    await this.exchange(this.request(MM712_CMD_COMMIT, 0x01));
  }

  private request(command: number, sub: number, args: readonly number[] = []): Uint8Array {
    return mm712Request(this.reportSize(), command, sub, args);
  }

  private reportSize(): number {
    return this.device.productId === MM712_DONGLE_PRODUCT_ID ? MM712_DONGLE_REPORT_SIZE : MM712_WIRED_REPORT_SIZE;
  }

  /**
   * The dongle's configuration interface and a second, undocumented one have
   * identical descriptors, and WebHID does not expose interface numbers. Over
   * the cable their usages differ, so only the right one gets this far.
   */
  private async candidates(): Promise<HIDDevice[]> {
    if (this.device.productId !== MM712_DONGLE_PRODUCT_ID) return [this.device];
    const authorized = typeof navigator !== "undefined" && navigator.hid?.getDevices
      ? await navigator.hid.getDevices().catch(() => [])
      : [];
    const siblings = authorized.filter((other) => other !== this.device
      && other.productId === this.device.productId
      && CoolerMasterMm712HidClient.isSupported(other));
    // One dongle has exactly two such interfaces. More means a second dongle,
    // and nothing tells which belongs to which, so never guess between mice.
    return siblings.length > 1 ? [this.device] : [this.device, ...siblings];
  }

  private async connect(generation: number): Promise<void> {
    if (!CoolerMasterMm712HidClient.isSupported(this.device)) {
      throw new Error("The MM712 configuration collection is unavailable.");
    }
    if (this.link?.opened) return;
    for (const candidate of await this.candidates()) {
      const attached = await this.attach(candidate, generation);
      this.expectGeneration(generation);
      if (attached) return;
    }
    throw new Error(
      "The MM712 did not answer. Move the mouse to wake it and close MasterPlus+, then try again. "
      + "If the browser lists the dongle twice, choose the other entry.",
    );
  }

  private expectGeneration(generation: number): void {
    if (generation !== this.generation) throw new Error("The MM712 was closed.");
  }

  /** Keep `candidate` if it answers a status request, the one read-only query sent before that is known. */
  private async attach(candidate: HIDDevice, generation: number): Promise<boolean> {
    try {
      if (!candidate.opened) await candidate.open();
      this.expectGeneration(generation);
      candidate.addEventListener("inputreport", this.onInputReport);
      this.link = candidate;
      mm712DecodeStatus(await this.exchange(this.request(MM712_CMD_STATUS, 0x00)));
      return true;
    } catch {
      this.link = null;
      candidate.removeEventListener("inputreport", this.onInputReport);
      if (candidate.opened) await candidate.close().catch(() => undefined);
      return false;
    }
  }

  /** A request that changes nothing, so a lost radio packet is worth one retry. */
  private async read(request: Uint8Array): Promise<Uint8Array> {
    return this.exchange(request).catch(() => this.exchange(request));
  }

  private exchange(request: Uint8Array): Promise<Uint8Array> {
    const link = this.link;
    if (!link) return Promise.reject(new Error("The MM712 is not connected."));
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(
        () => this.failWaiter(new Error(`The MM712 did not answer command 0x${request[0]!.toString(16)}.`)),
        RESPONSE_TIMEOUT_MS,
      );
      this.waiter = { request, resolve, reject, timer };
      link.sendReport(MM712_REPORT_ID, new Uint8Array(request)).catch((error: unknown) => {
        this.failWaiter(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const generation = this.generation;
    const run = this.queue.then(async () => {
      this.expectGeneration(generation);
      await this.connect(generation);
      return operation();
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private failWaiter(error: Error): void {
    const waiter = this.waiter;
    if (!waiter) return;
    clearTimeout(waiter.timer);
    this.waiter = null;
    waiter.reject(error);
  }
}

/** The slot behind a position in the visible stage list. */
function visibleSlot(performance: Mm712Performance, stage: number): number {
  const slot = performance.enabledStages[stage];
  if (slot === undefined) throw new RangeError(`The MM712 has no DPI stage ${stage + 1}.`);
  return slot;
}

function brightnessPercent(effect: Mm712LightingEffect): number {
  return Math.round((effect.brightness * 100) / 255);
}

/** The stored effect with the values the app sent on top. */
function lightingTarget(stored: Mm712LightingEffect, lighting: MouseLighting): Mm712LightingEffect {
  const color = lighting.color ? coolermasterParseHexColor(lighting.color) : stored.color;
  const recolored = color.r !== stored.color.r || color.g !== stored.color.g || color.b !== stored.color.b;
  return {
    preset: recolored ? MM712_LIGHTING_CUSTOM_COLOR : stored.preset,
    // The app sends back the rounded percentage it was shown.
    brightness: lighting.brightness == null || lighting.brightness === brightnessPercent(stored)
      ? stored.brightness
      : (lighting.brightness * 255) / 100,
    speed: lighting.speed == null ? stored.speed : lighting.speed - 1,
    color,
  };
}

/**
 * Left stays a click so the user can always undo a mapping. The Combo key and
 * entries this driver cannot name (macros) are shown but left to the vendor
 * software, which can restore them.
 */
function fixedButtons(buttons: Mm712ButtonMap): string[] {
  return [...new Set<string>(["Left", ...buttons.unknown, ...(buttons.comboButton ? [buttons.comboButton] : [])])];
}
