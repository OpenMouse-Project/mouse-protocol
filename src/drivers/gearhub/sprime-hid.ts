import type { MouseStatus } from "../mouse-types.ts";
import type { LeobogGm3Macro, LeobogGm3MacroStep } from "@openmouse/protocol/leobog";
import {
  LINGBAO_M1_PRO_BUTTON_ACTIONS,
  LINGBAO_M1_PRO_BUTTON_KEY_INDEX,
  LINGBAO_M1_PRO_BUTTON_NAMES,
  LINGBAO_M1_PRO_DEBOUNCE_OPTIONS,
  LINGBAO_M1_PRO_DEFAULT_ACTIVE_STAGE,
  LINGBAO_M1_PRO_DEFAULT_BUTTONS,
  LINGBAO_M1_PRO_DEFAULT_DPI_COLORS,
  LINGBAO_M1_PRO_DEFAULT_DPI_STAGES,
  LINGBAO_M1_PRO_DEFAULT_MATRIX,
  LINGBAO_M1_PRO_DPI_VALUES,
  LINGBAO_M1_PRO_MACRO_SLOTS,
  LINGBAO_M1_PRO_MACRO_MAX_DELAY_MS,
  LINGBAO_M1_PRO_MAX_DPI_STAGES,
  LINGBAO_M1_PRO_POLLING_RATES,
  LINGBAO_M1_PRO_PRODUCT_IDS,
  LINGBAO_M1_PRO_REPLY_STATUS,
  LINGBAO_M1_PRO_REPORT_ID,
  LINGBAO_M1_PRO_VENDOR_ID,
  LINGBAO_M1_PRO_WIRED_PID,
  lingbaoBuildGetDeviceInfoRequest,
  lingbaoBuildResetRequest,
  lingbaoBuildSetAngleSnapRequest,
  lingbaoBuildSetDebounceRequest,
  lingbaoBuildSetDpiColorsRequest,
  lingbaoBuildSetDpiRequest,
  lingbaoBuildSetKeyRequest,
  lingbaoBuildSetLodRequest,
  lingbaoBuildSetMacroFrames,
  lingbaoBuildSetMatrixFrames,
  lingbaoBuildSetMotionSyncRequest,
  lingbaoBuildSetPollingRateRequest,
  lingbaoBuildSetRippleRequest,
  lingbaoBuildSetSleepRequest,
  lingbaoButtonLabel,
  lingbaoDecodeDeviceInfo,
  lingbaoFindButtonAction,
  lingbaoMacroBindingCode,
  lingbaoMacroBindingSlot,
  lingbaoParseResponse,
  type LingbaoButtonName,
  type LingbaoMatrixCode,
} from "@openmouse/protocol/gearhub/sprime";

const FEATURE_WRITE_GAP_MS = 25;
const BUSY_RETRY_DELAY_MS = 100;
const BUSY_MAX_ATTEMPTS = 3;

interface LingbaoPersistedState {
  stages?: number[];
  stageColors?: string[];
  activeStage?: number;
  pollingRateHz?: number;
  debounceMs?: number;
  lodMm?: 1 | 2;
  motionSync?: boolean;
  angleSnapping?: boolean;
  rippleControl?: boolean;
  sleepMinutes?: number;
  buttonTable?: LingbaoMatrixCode[];
  macros?: Array<LeobogGm3Macro | null>;
}

// Cached state is scoped to one physical device object so two mice of the same
// model never restore each other's DPI table, button matrix, or macros. When the
// host exposes a stable per-device identifier, mirror it to localStorage so a
// page reload can restore the same device's state.
const STORAGE_KEY_PREFIX = "openmouse:lingbao-m1pro";
const persistedStates = new WeakMap<HIDDevice, LingbaoPersistedState>();

function durableStorageKey(device: HIDDevice): string | null {
  const candidate = device as { serialNumber?: unknown; key?: unknown };
  let identity: string | null = null;
  if (typeof candidate.serialNumber === "string" && candidate.serialNumber.trim()) {
    identity = candidate.serialNumber.trim();
  } else if (typeof candidate.key === "string") {
    const parts = candidate.key.split(":");
    if (parts.length >= 3 && parts[2]!.trim()) identity = parts[2]!.trim();
  }
  return identity ? `${STORAGE_KEY_PREFIX}:${device.vendorId.toString(16)}:${identity}` : null;
}

function readDurableState(key: string): LingbaoPersistedState | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as LingbaoPersistedState) : null;
  } catch {
    return null;
  }
}

function writeDurableState(key: string, state: LingbaoPersistedState): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function clonePersistedState(state: LingbaoPersistedState): LingbaoPersistedState {
  return {
    ...state,
    stages: state.stages ? [...state.stages] : undefined,
    stageColors: state.stageColors ? [...state.stageColors] : undefined,
    buttonTable: state.buttonTable?.map((code) => [code[0], code[1], code[2]]),
    macros: state.macros?.map((macro) =>
      macro
        ? {
            name: macro.name,
            steps: macro.steps.map((step) => ({ ...step, event: { ...step.event } })),
          }
        : null,
    ),
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function hasFeatureReport0F(collections: readonly HIDCollectionInfo[]): boolean {
  for (const collection of collections) {
    if (collection.featureReports?.some((r) => r.reportId === LINGBAO_M1_PRO_REPORT_ID)) {
      return true;
    }
    if (hasFeatureReport0F(collection.children ?? [])) {
      return true;
    }
  }
  return false;
}

function toUint8Array(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

/**
 * WebHID driver for the Lingbao M1 Pro (`LB-M1Pro`, VID `0x088D`, PID `0x052E`
 * wired / `0x052F` 2.4 GHz wireless) speaking the `CDevSprime` 33-byte `0x0F`
 * feature report protocol.
 */
export class LingbaoM1ProHidClient {
  readonly device: HIDDevice;
  private seq = 0;

  // Cached state for fields that the firmware only accepts via write-only commands.
  private stages: number[] = [...LINGBAO_M1_PRO_DEFAULT_DPI_STAGES];
  private stageColors: string[] = [...LINGBAO_M1_PRO_DEFAULT_DPI_COLORS];
  private activeStage = LINGBAO_M1_PRO_DEFAULT_ACTIVE_STAGE;
  private pollingRateHz = 500;
  private debounceMs = 8;
  private lodMm: 1 | 2 = 1;
  private motionSync = false;
  private angleSnapping = false;
  private rippleControl = false;
  private sleepMinutes = 5;
  private lightOffWhenMoving = false;
  private buttonTable: LingbaoMatrixCode[] = [...LINGBAO_M1_PRO_DEFAULT_MATRIX];
  private macros: Array<LeobogGm3Macro | null> = Array.from(
    { length: LINGBAO_M1_PRO_MACRO_SLOTS },
    () => null,
  );

  constructor(device: HIDDevice) {
    this.device = device;
    this.restorePersistedState();
  }

  private restorePersistedState(): void {
    const durableKey = durableStorageKey(this.device);
    const raw = persistedStates.get(this.device) ?? (durableKey ? readDurableState(durableKey) : null);
    if (!raw) return;
    const saved = clonePersistedState(raw);
    persistedStates.set(this.device, saved);
    if (Array.isArray(saved.stages) && saved.stages.length > 0) {
      this.stages = [...saved.stages];
    }
    if (Array.isArray(saved.stageColors) && saved.stageColors.length > 0) {
      this.stageColors = [...saved.stageColors];
    }
    if (typeof saved.activeStage === "number") {
      this.activeStage = Math.max(0, Math.min(saved.activeStage, this.stages.length - 1));
    }
    if (typeof saved.pollingRateHz === "number") this.pollingRateHz = saved.pollingRateHz;
    if (typeof saved.debounceMs === "number") this.debounceMs = saved.debounceMs;
    if (saved.lodMm === 1 || saved.lodMm === 2) this.lodMm = saved.lodMm;
    if (typeof saved.motionSync === "boolean") this.motionSync = saved.motionSync;
    if (typeof saved.angleSnapping === "boolean") this.angleSnapping = saved.angleSnapping;
    if (typeof saved.rippleControl === "boolean") this.rippleControl = saved.rippleControl;
    if (typeof saved.sleepMinutes === "number") this.sleepMinutes = saved.sleepMinutes;
    if (
      Array.isArray(saved.buttonTable) &&
      saved.buttonTable.length === LINGBAO_M1_PRO_DEFAULT_MATRIX.length
    ) {
      this.buttonTable = saved.buttonTable.map((c) => [c[0], c[1], c[2]]);
    }
    if (Array.isArray(saved.macros) && saved.macros.length === LINGBAO_M1_PRO_MACRO_SLOTS) {
      this.macros = saved.macros;
    }
  }

  private persistState(): void {
    const snapshot = clonePersistedState({
      stages: this.stages,
      stageColors: this.stageColors,
      activeStage: this.activeStage,
      pollingRateHz: this.pollingRateHz,
      debounceMs: this.debounceMs,
      lodMm: this.lodMm,
      motionSync: this.motionSync,
      angleSnapping: this.angleSnapping,
      rippleControl: this.rippleControl,
      sleepMinutes: this.sleepMinutes,
      buttonTable: this.buttonTable,
      macros: this.macros,
    });
    persistedStates.set(this.device, snapshot);
    const durableKey = durableStorageKey(this.device);
    if (durableKey) writeDurableState(durableKey, snapshot);
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== LINGBAO_M1_PRO_VENDOR_ID) return false;
    if (!(LINGBAO_M1_PRO_PRODUCT_IDS as readonly number[]).includes(device.productId)) {
      return false;
    }
    const collections = device.collections ?? [];
    if (collections.length === 0) return true;
    return hasFeatureReport0F(collections);
  }

  get wired(): boolean {
    return this.device.productId === LINGBAO_M1_PRO_WIRED_PID;
  }

  getDpiOptions(): number[] {
    return [...LINGBAO_M1_PRO_DPI_VALUES];
  }

  getDebounceOptions(): readonly number[] {
    return LINGBAO_M1_PRO_DEBOUNCE_OPTIONS;
  }

  getSupportedPollingRates(): number[] {
    return [...LINGBAO_M1_PRO_POLLING_RATES];
  }

  getSleepOptions(): number[] {
    return [0, 60, 120, 180, 300, 600, 900, 1200];
  }

  getButtonOptions(): string[] {
    return [
      ...LINGBAO_M1_PRO_BUTTON_ACTIONS.map((a) => a.label),
      ...Array.from({ length: LINGBAO_M1_PRO_MACRO_SLOTS }, (_, slot) => `Macro ${slot + 1}`),
    ];
  }

  getButtonMappings(): Record<string, string> {
    return Object.fromEntries(
      LINGBAO_M1_PRO_BUTTON_NAMES.map((name) => {
        const keyIndex = LINGBAO_M1_PRO_BUTTON_KEY_INDEX[name];
        const code = this.buttonTable[keyIndex] ?? ([0x70, 0x00, 0x00] as LingbaoMatrixCode);
        const macroSlot = lingbaoMacroBindingSlot(code);
        const label = macroSlot !== null
          ? `Macro ${macroSlot + 1}`
          : lingbaoButtonLabel(code) ?? `Custom (${code.join(", ")})`;
        return [name, label];
      }),
    );
  }

  getDefaultButtonMappings(): Record<string, string> {
    return { ...LINGBAO_M1_PRO_DEFAULT_BUTTONS };
  }

  private resolveButtonCode(actionLabel: string): LingbaoMatrixCode | null {
    const direct = lingbaoFindButtonAction(actionLabel);
    if (direct) return direct;
    const match = /^Macro (\d+)$/.exec(actionLabel);
    if (match) {
      const slot = Number(match[1]) - 1;
      if (Number.isInteger(slot) && slot >= 0 && slot < LINGBAO_M1_PRO_MACRO_SLOTS) {
        return lingbaoMacroBindingCode(slot, "repeat", 1);
      }
    }
    return null;
  }

  async setButtonMapping(button: string, actionLabel: string): Promise<void> {
    return this.serialize(() => this.setButtonMappingUnqueued(button, actionLabel));
  }

  private async setButtonMappingUnqueued(button: string, actionLabel: string): Promise<void> {
    if (!(button in LINGBAO_M1_PRO_BUTTON_KEY_INDEX)) {
      throw new Error(`Unknown Lingbao M1 Pro button: ${button}`);
    }
    const slot = LINGBAO_M1_PRO_BUTTON_KEY_INDEX[button as LingbaoButtonName];
    const code = this.resolveButtonCode(actionLabel);
    if (!code) {
      throw new Error(`Unsupported Lingbao M1 Pro button action: ${actionLabel}`);
    }
    const next = this.buttonTable.map((entry, idx) => (idx === slot ? code : entry));
    const hasLeft = next.some((c) => c[0] === 0x20 && c[1] === 0x01 && c[2] === 0x00);
    if (!hasLeft) {
      throw new Error("Keep Left Click on at least one button, or the mouse cannot click.");
    }
    const req = lingbaoBuildSetKeyRequest(slot, code, this.wired, this.nextSeq());
    await this.sendFeature(req, true);
    const matrixFrames = lingbaoBuildSetMatrixFrames(next, this.wired, this.seq);
    this.seq = (this.seq + matrixFrames.length) & 0xff;
    for (const frame of matrixFrames) {
      await this.sendFeature(frame, true);
    }
    this.buttonTable = next;
    this.persistState();
  }

  async resetButtonMappings(): Promise<void> {
    return this.serialize(() => this.resetButtonMappingsUnqueued());
  }

  private async resetButtonMappingsUnqueued(): Promise<void> {
    const defaults: LingbaoMatrixCode[] = [...LINGBAO_M1_PRO_DEFAULT_MATRIX];
    const matrixFrames = lingbaoBuildSetMatrixFrames(defaults, this.wired, this.seq);
    this.seq = (this.seq + matrixFrames.length) & 0xff;
    for (const frame of matrixFrames) {
      await this.sendFeature(frame, true);
    }
    for (let slot = 0; slot < defaults.length; slot++) {
      const req = lingbaoBuildSetKeyRequest(slot, defaults[slot]!, this.wired, this.nextSeq());
      await this.sendFeature(req, true);
    }
    this.buttonTable = defaults;
    this.persistState();
  }

  getMacros(): Array<LeobogGm3Macro | null> {
    return this.macros.map((macro) =>
      macro
        ? {
            name: macro.name,
            steps: macro.steps.map((step) => ({ ...step, event: { ...step.event } })),
          }
        : null,
    );
  }

  async setMacro(
    slot: number,
    name: string,
    steps: readonly LeobogGm3MacroStep[],
  ): Promise<void> {
    return this.serialize(() => this.setMacroUnqueued(slot, name, steps));
  }

  private async setMacroUnqueued(
    slot: number,
    name: string,
    steps: readonly LeobogGm3MacroStep[],
  ): Promise<void> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= LINGBAO_M1_PRO_MACRO_SLOTS) {
      throw new RangeError(`Macro slot out of range: ${slot}`);
    }
    const frames = lingbaoBuildSetMacroFrames(slot, steps, this.wired, this.seq);
    this.seq = (this.seq + frames.length) & 0xff;
    for (const frame of frames) {
      await this.sendFeature(frame, true);
    }
    this.macros[slot] = steps.length > 0
      ? {
          name: name.trim() || `Macro ${slot + 1}`,
          steps: steps.map((step) => ({
            ...step,
            delayMs: Math.max(0, Math.min(LINGBAO_M1_PRO_MACRO_MAX_DELAY_MS, Math.round(step.delayMs))),
            event: { ...step.event },
          })),
        }
      : null;

    // Re-send button binding if any button already points to this macro slot.
    let rebound = false;
    for (let keyIdx = 0; keyIdx < this.buttonTable.length; keyIdx++) {
      const entry = this.buttonTable[keyIdx]!;
      if (lingbaoMacroBindingSlot(entry) === slot) {
        await this.sendFeature(
          lingbaoBuildSetKeyRequest(keyIdx, entry, this.wired, this.nextSeq()),
          true,
        );
        rebound = true;
      }
    }
    if (rebound) {
      const matrixFrames = lingbaoBuildSetMatrixFrames(this.buttonTable, this.wired, this.seq);
      this.seq = (this.seq + matrixFrames.length) & 0xff;
      for (const frame of matrixFrames) {
        await this.sendFeature(frame, true);
      }
    }
    this.persistState();
  }

  async open(): Promise<void> {
    if (!this.device.opened) {
      await this.device.open();
    }
  }

  async connect(): Promise<void> {
    await this.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) {
      await this.device.close();
    }
  }

  private queue: Promise<unknown> = Promise.resolve();

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private nextSeq(): number {
    const current = this.seq;
    this.seq = (this.seq + 1) & 0xff;
    return current;
  }

  private async sendFeature(frame: Uint8Array, readBack = true): Promise<Uint8Array | null> {
    await this.connect();
    // WebHID sendFeatureReport expects the body without the reportId byte.
    const body = new Uint8Array(frame.subarray(1));
    await this.device.sendFeatureReport(LINGBAO_M1_PRO_REPORT_ID, body);
    if (!readBack) return null;

    await sleep(FEATURE_WRITE_GAP_MS);
    for (let attempt = 0; attempt < BUSY_MAX_ATTEMPTS; attempt++) {
      const view = await this.device.receiveFeatureReport(LINGBAO_M1_PRO_REPORT_ID);
      const raw = toUint8Array(view);
      const parsed = lingbaoParseResponse(raw);
      if (!parsed) {
        throw new Error("Lingbao M1 Pro returned an invalid feature report");
      }
      if (parsed.status === LINGBAO_M1_PRO_REPLY_STATUS.OK) {
        return raw;
      }
      if (parsed.status === LINGBAO_M1_PRO_REPLY_STATUS.OFFLINE) {
        throw new Error("Lingbao M1 Pro is offline or disconnected from receiver");
      }
      if (parsed.status === LINGBAO_M1_PRO_REPLY_STATUS.BUSY) {
        await sleep(BUSY_RETRY_DELAY_MS);
        continue;
      }
      throw new Error(`Lingbao M1 Pro returned unexpected status 0x${parsed.status.toString(16)}`);
    }

    throw new Error("Lingbao M1 Pro remained busy after 3 attempts");
  }

  async readStatus(): Promise<MouseStatus> {
    const req = lingbaoBuildGetDeviceInfoRequest(this.wired, this.nextSeq());
    const raw = await this.sendFeature(req, true);
    const info = raw ? lingbaoDecodeDeviceInfo(raw) : null;
    if (!info) {
      throw new Error("Failed to decode Lingbao M1 Pro device info");
    }
    if (!this.wired && !info.online) {
      throw new Error("Lingbao M1 Pro wireless mouse is asleep or offline");
    }

    if (info.activeDpiStage >= 0 && info.activeDpiStage < this.stages.length) {
      this.activeStage = info.activeDpiStage;
    }
    if (info.pollingRateHz !== null) {
      this.pollingRateHz = info.pollingRateHz;
    }

    return {
      brand: "Lingbao",
      name: "Lingbao M1 Pro",
      firmware: [`0x${info.firmwareVersion.toString(16).padStart(4, "0")}`],
      activeProfile: 0,
      batteryPercent: this.wired ? null : info.batteryPercent,
      batteryState: info.charging ? "Charging" : this.wired ? "Unknown" : "Discharging",
      dpi: this.stages[this.activeStage] ?? this.stages[0]!,
      dpiStages: [...this.stages],
      dpiStageColors: [...this.stageColors],
      activeDpiStage: this.activeStage,
      pollingRateHz: this.pollingRateHz,
      supportedPollingRates: [...LINGBAO_M1_PRO_POLLING_RATES],
      liftOffDistance: this.lodMm === 1 ? "Low" : "High",
      supportedLiftOffDistances: ["Low", "High"],
      debounceMs: this.debounceMs,
      sleepTimeout: this.sleepMinutes * 60,
      motionSync: this.motionSync,
      angleSnapping: this.angleSnapping,
      rippleControl: this.rippleControl,
      buttonMappings: this.getButtonMappings(),
      defaultButtonMappings: this.getDefaultButtonMappings(),
      buttonOptions: this.getButtonOptions(),
      leobogMacros: this.getMacros(),
      ui: {
        family: "lingbao-sprime",
        defaultDisplayName: "Lingbao M1 Pro",
        showAdvancedSection: true,
        hideSingleDpi: true,
        dpiStageEditor: {
          maxStages: LINGBAO_M1_PRO_MAX_DPI_STAGES,
          minDpi: LINGBAO_M1_PRO_DPI_VALUES[0]!,
          maxDpi: LINGBAO_M1_PRO_DPI_VALUES[LINGBAO_M1_PRO_DPI_VALUES.length - 1]!,
          stepDpi: 100,
          dpiValues: LINGBAO_M1_PRO_DPI_VALUES,
        },
      },
    };
  }

  async setDpi(dpi: number): Promise<number> {
    return this.serialize(async () => {
      const next = [...this.stages];
      next[this.activeStage] = dpi;
      await this.setDpiStagesUnqueued(next, this.activeStage);
      return dpi;
    });
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.serialize(async () => {
      if (stage < 0 || stage >= this.stages.length) {
        throw new RangeError(`DPI stage out of range: ${stage}`);
      }
      const next = [...this.stages];
      next[stage] = dpi;
      await this.setDpiStagesUnqueued(next, this.activeStage);
      return dpi;
    });
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    return this.serialize(async () => {
      const clamped = Math.max(0, Math.min(stage, this.stages.length - 1));
      await this.setDpiStagesUnqueued(this.stages, clamped);
      return clamped;
    });
  }

  async setDpiStageCount(count: number): Promise<number> {
    return this.serialize(async () => {
      const clampedCount = Math.max(1, Math.min(count, LINGBAO_M1_PRO_MAX_DPI_STAGES));
      const next = [...this.stages];
      while (next.length < clampedCount) {
        next.push(next[next.length - 1] ?? 1200);
      }
      const sliced = next.slice(0, clampedCount);
      const nextActive = Math.min(this.activeStage, sliced.length - 1);
      await this.setDpiStagesUnqueued(sliced, nextActive);
      return clampedCount;
    });
  }

  async setDpiStages(
    stages: readonly number[],
    activeStage = this.activeStage,
    colors?: readonly string[],
  ): Promise<void> {
    return this.serialize(() => this.setDpiStagesUnqueued(stages, activeStage, colors));
  }

  private async setDpiStagesUnqueued(
    stages: readonly number[],
    activeStage = this.activeStage,
    colors?: readonly string[],
  ): Promise<void> {
    const clampedActive = Math.max(0, Math.min(activeStage, stages.length - 1));
    const req = lingbaoBuildSetDpiRequest({
      stages,
      activeStage: clampedActive,
      wired: this.wired,
      seq: this.nextSeq(),
    });
    await this.sendFeature(req, true);
    this.stages = [...stages];
    this.activeStage = clampedActive;

    if (colors && colors.length > 0) {
      const colorReq = lingbaoBuildSetDpiColorsRequest({
        colors,
        wired: this.wired,
        seq: this.nextSeq(),
      });
      await this.sendFeature(colorReq, true);
      this.stageColors = [...colors];
    }
    this.persistState();
  }

  async setPollingRate(hz: number): Promise<number> {
    const req = lingbaoBuildSetPollingRateRequest(hz, this.wired, this.nextSeq());
    await this.sendFeature(req, true);
    this.pollingRateHz = hz;
    this.persistState();
    return hz;
  }

  async setDebounceTime(ms: number): Promise<number> {
    const req = lingbaoBuildSetDebounceRequest(ms, this.wired, this.nextSeq());
    await this.sendFeature(req, true);
    this.debounceMs = ms;
    this.persistState();
    return ms;
  }

  async setDebounce(ms: number): Promise<void> {
    await this.setDebounceTime(ms);
  }

  async setLiftOffDistance(lod: "Low" | "Medium" | "High"): Promise<void> {
    await this.setLod(lod === "Low" ? 1 : 2);
  }

  async setLod(lod: "low" | "high" | 1 | 2): Promise<void> {
    const mm: 1 | 2 = lod === "low" || lod === 1 ? 1 : 2;
    const req = lingbaoBuildSetLodRequest(mm, this.wired, this.nextSeq());
    await this.sendFeature(req, true);
    this.lodMm = mm;
    this.persistState();
  }

  async setMotionSync(enabled: boolean): Promise<void> {
    const req = lingbaoBuildSetMotionSyncRequest(enabled, this.wired, this.nextSeq());
    await this.sendFeature(req, true);
    this.motionSync = enabled;
    this.persistState();
  }

  async setAngleSnapping(enabled: boolean): Promise<void> {
    const req = lingbaoBuildSetAngleSnapRequest(enabled, this.wired, this.nextSeq());
    await this.sendFeature(req, true);
    this.angleSnapping = enabled;
    this.persistState();
  }

  async setRippleControl(enabled: boolean): Promise<void> {
    const req = lingbaoBuildSetRippleRequest(enabled, this.wired, this.nextSeq());
    await this.sendFeature(req, true);
    this.rippleControl = enabled;
    this.persistState();
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    const minutes = Math.round(seconds / 60);
    const req = lingbaoBuildSetSleepRequest(
      minutes,
      this.lightOffWhenMoving,
      this.wired,
      this.nextSeq(),
    );
    await this.sendFeature(req, true);
    this.sleepMinutes = minutes;
    this.persistState();
    return minutes * 60;
  }

  async resetToDefaults(): Promise<void> {
    const req = lingbaoBuildResetRequest(this.wired, this.nextSeq());
    await this.sendFeature(req, true);
    this.stages = [...LINGBAO_M1_PRO_DEFAULT_DPI_STAGES];
    this.stageColors = [...LINGBAO_M1_PRO_DEFAULT_DPI_COLORS];
    this.activeStage = LINGBAO_M1_PRO_DEFAULT_ACTIVE_STAGE;
    this.pollingRateHz = 500;
    this.debounceMs = 8;
    this.lodMm = 1;
    this.motionSync = false;
    this.angleSnapping = false;
    this.rippleControl = false;
    this.sleepMinutes = 5;
    this.buttonTable = [...LINGBAO_M1_PRO_DEFAULT_MATRIX];
    this.macros = Array.from({ length: LINGBAO_M1_PRO_MACRO_SLOTS }, () => null);
    this.persistState();
  }
}
