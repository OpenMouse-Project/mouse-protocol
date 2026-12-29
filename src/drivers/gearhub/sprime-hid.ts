import type { MouseStatus } from "../mouse-types.ts";
import type { LeobogGm3Macro, LeobogGm3MacroStep } from "@openmouse/protocol/leobog";
import {
  LINGBAO_M1_PRO_BUTTON_ACTIONS,
  LINGBAO_M1_PRO_BUTTON_KEY_INDEX,
  LINGBAO_M1_PRO_BUTTON_NAMES,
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
  lingbaoBuildSetDpiColorsRequest,
  lingbaoBuildSetDpiRequest,
  lingbaoBuildSetKeyRequest,
  lingbaoBuildSetMacroFrames,
  lingbaoBuildSetMatrixFrames,
  lingbaoBuildSetPollingRateRequest,
  lingbaoButtonLabel,
  lingbaoDecodeDeviceInfo,
  lingbaoFindButtonAction,
  lingbaoIsSupportedDpi,
  lingbaoMacroBindingCode,
  lingbaoMacroBindingSlot,
  lingbaoParseResponse,
  type LingbaoButtonName,
  type LingbaoDeviceInfo,
  type LingbaoMatrixCode,
} from "@openmouse/protocol/gearhub/sprime";

const FEATURE_WRITE_GAP_MS = 25;
const BUSY_RETRY_DELAY_MS = 100;
const BUSY_MAX_ATTEMPTS = 3;
const CONFIRM_MAX_ATTEMPTS = 5;

interface LingbaoPersistedState {
  stages?: number[];
  stageColors?: string[];
  buttonTable?: LingbaoMatrixCode[];
  macros?: Array<LeobogGm3Macro | null>;
}

// Cached state is stored per serial number when the host exposes one, and per
// model otherwise, so a new client or a page reload restores it. The cable and
// the receiver share one entry, and so do two identical mice without a serial.
const STORAGE_KEY_PREFIX = "openmouse:lingbao-m1pro";
const persistedStates = new WeakMap<HIDDevice, LingbaoPersistedState>();

function storageKey(device: HIDDevice): string {
  const candidate = device as { serialNumber?: unknown; key?: unknown };
  let identity: string | null = null;
  if (typeof candidate.serialNumber === "string" && candidate.serialNumber.trim()) {
    identity = candidate.serialNumber.trim();
  } else if (typeof candidate.key === "string") {
    const parts = candidate.key.split(":");
    if (parts.length >= 3 && parts[2]!.trim()) identity = parts[2]!.trim();
  }
  const vendor = `${STORAGE_KEY_PREFIX}:${device.vendorId.toString(16)}`;
  return identity ? `${vendor}:sn:${identity}` : `${vendor}:${LINGBAO_M1_PRO_WIRED_PID.toString(16)}`;
}

function readDurableState(key: string): LingbaoPersistedState | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    return raw ? clonePersistedState(JSON.parse(raw) as LingbaoPersistedState) : null;
  } catch {
    return null;
  }
}

function writeDurableState(key: string, state: LingbaoPersistedState): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(key, JSON.stringify(state));
    return true;
  } catch {
    // Ignore storage quota or private browsing errors.
    return false;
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

function loadPersistedState(device: HIDDevice): LingbaoPersistedState | null {
  return persistedStates.get(device) ?? readDurableState(storageKey(device));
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
    const raw = loadPersistedState(this.device);
    if (!raw) return;
    const saved = clonePersistedState(raw);
    if (
      Array.isArray(saved.stages) &&
      saved.stages.length > 0 &&
      saved.stages.length <= LINGBAO_M1_PRO_MAX_DPI_STAGES &&
      saved.stages.every(lingbaoIsSupportedDpi)
    ) {
      this.stages = [...saved.stages];
    }
    if (
      Array.isArray(saved.stageColors) &&
      saved.stageColors.length > 0 &&
      saved.stageColors.every((color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color))
    ) {
      this.stageColors = [...saved.stageColors];
    }
    if (
      Array.isArray(saved.buttonTable) &&
      saved.buttonTable.length === LINGBAO_M1_PRO_DEFAULT_MATRIX.length &&
      saved.buttonTable.flat().every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 0xff)
    ) {
      this.buttonTable = saved.buttonTable.map((c) => [c[0], c[1], c[2]]);
    }
    if (Array.isArray(saved.macros) && saved.macros.length === LINGBAO_M1_PRO_MACRO_SLOTS) {
      this.macros = saved.macros;
    }
  }

  private persistState(changes: LingbaoPersistedState): void {
    const snapshot = clonePersistedState({ ...loadPersistedState(this.device), ...changes });
    if (writeDurableState(storageKey(this.device), snapshot)) persistedStates.delete(this.device);
    else persistedStates.set(this.device, snapshot);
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

  getSupportedPollingRates(): number[] {
    return [...LINGBAO_M1_PRO_POLLING_RATES];
  }

  getButtonOptions(): string[] {
    return [
      ...LINGBAO_M1_PRO_BUTTON_ACTIONS.map((a) => a.label),
      ...this.macros.flatMap((macro, slot) =>
        macro || this.buttonTable.some((code) => lingbaoMacroBindingSlot(code) === slot)
          ? [`Macro ${slot + 1}`]
          : [],
      ),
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
    await this.readDeviceInfo();
    await this.writeButtons(next, [slot]);
  }

  private async writeButtons(next: LingbaoMatrixCode[], slots: readonly number[]): Promise<void> {
    const previous = loadPersistedState(this.device)?.buttonTable ? this.buttonTable : null;
    try {
      await this.sendButtons(next, slots);
    } catch (error) {
      if (previous) await this.sendButtons(previous, slots).catch(() => undefined);
      throw error;
    }
    this.buttonTable = next;
    this.persistState({ buttonTable: next });
  }

  private async sendButtons(table: LingbaoMatrixCode[], slots: readonly number[]): Promise<void> {
    for (const slot of slots) {
      const req = lingbaoBuildSetKeyRequest(slot, table[slot]!, this.wired, this.nextSeq());
      await this.sendFeature(req, true);
    }
    const matrixFrames = lingbaoBuildSetMatrixFrames(table, this.wired, this.seq);
    this.seq = (this.seq + matrixFrames.length) & 0xff;
    for (const frame of matrixFrames) {
      await this.sendFeature(frame, true);
    }
  }

  async resetButtonMappings(): Promise<void> {
    return this.serialize(() => this.resetButtonMappingsUnqueued());
  }

  private async resetButtonMappingsUnqueued(): Promise<void> {
    const defaults: LingbaoMatrixCode[] = [...LINGBAO_M1_PRO_DEFAULT_MATRIX];
    await this.readDeviceInfo();
    await this.writeButtons(defaults, defaults.map((_, slot) => slot));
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
    const snapshot = steps.map((step) => ({ ...step, event: { ...step.event } }));
    return this.serialize(() => this.setMacroUnqueued(slot, name, snapshot));
  }

  private async setMacroUnqueued(
    slot: number,
    name: string,
    steps: readonly LeobogGm3MacroStep[],
  ): Promise<void> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= LINGBAO_M1_PRO_MACRO_SLOTS) {
      throw new RangeError(`Macro slot out of range: ${slot}`);
    }
    await this.readDeviceInfo();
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
    this.persistState({ macros: this.macros });

    // Re-send button binding if any button already points to this macro slot.
    const bound = this.buttonTable.flatMap((entry, keyIdx) =>
      lingbaoMacroBindingSlot(entry) === slot ? [keyIdx] : [],
    );
    if (bound.length > 0) await this.writeButtons(this.buttonTable, bound);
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
    return this.serialize(async () => {
      if (this.device.opened) {
        await this.device.close();
      }
    });
  }

  private queue: Promise<unknown> = Promise.resolve();

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const run = () => {
      this.restorePersistedState();
      return action();
    };
    const result = this.queue.then(run, run);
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
        throw new Error("Lingbao M1 Pro sent an unreadable answer. Try again.");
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
      throw new Error(`Lingbao M1 Pro did not accept the command (status 0x${parsed.status.toString(16)})`);
    }

    throw new Error("Lingbao M1 Pro remained busy after 3 attempts");
  }

  private async readDeviceInfo(): Promise<LingbaoDeviceInfo> {
    for (let attempt = 0; attempt < BUSY_MAX_ATTEMPTS; attempt++) {
      const req = lingbaoBuildGetDeviceInfoRequest(this.wired, this.nextSeq());
      const raw = await this.sendFeature(req, true);
      const info = raw ? lingbaoDecodeDeviceInfo(raw) : null;
      if (!info) continue;
      if (!this.wired && !info.online) {
        throw new Error("Lingbao M1 Pro wireless mouse is asleep or offline");
      }
      return info;
    }
    throw new Error("This mouse did not identify as a Lingbao M1 Pro, so its settings cannot be used.");
  }

  private async readActiveStage(): Promise<number> {
    const { activeDpiStage } = await this.readDeviceInfo();
    if (activeDpiStage >= this.stages.length) {
      throw new Error(
        `The mouse is on DPI stage ${activeDpiStage + 1}, which is not set here yet. Choose one of the shown stages first.`,
      );
    }
    return activeDpiStage;
  }

  private async confirm(
    matches: (info: LingbaoDeviceInfo) => boolean,
    message: string,
  ): Promise<void> {
    let failure: unknown = new Error(message);
    for (let attempt = 0; attempt < CONFIRM_MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) await sleep(BUSY_RETRY_DELAY_MS);
      try {
        if (matches(await this.readDeviceInfo())) return;
        failure = new Error(message);
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }

  async readStatus(): Promise<MouseStatus> {
    return this.serialize(() => this.readStatusUnqueued());
  }

  private async readStatusUnqueued(): Promise<MouseStatus> {
    const info = await this.readDeviceInfo();

    return {
      brand: "Lingbao",
      name: "Lingbao M1 Pro",
      firmware: [`0x${info.firmwareVersion.toString(16).padStart(4, "0")}`],
      activeProfile: 0,
      batteryPercent: this.wired ? null : info.batteryPercent,
      batteryState: info.charging ? "Charging" : this.wired ? "Unknown" : "Discharging",
      dpi: this.stages[info.activeDpiStage] ?? 0,
      dpiStages: [...this.stages],
      dpiStageColors: [...this.stageColors],
      activeDpiStage: info.activeDpiStage,
      pollingRateHz: info.pollingRateHz ?? 0,
      supportedPollingRates: [...LINGBAO_M1_PRO_POLLING_RATES],
      liftOffDistance: null,
      supportedLiftOffDistances: [],
      buttonMappings: this.getButtonMappings(),
      defaultButtonMappings: this.getDefaultButtonMappings(),
      buttonOptions: this.getButtonOptions(),
      leobogMacros: this.getMacros(),
      ui: {
        family: "lingbao-sprime",
        defaultDisplayName: "Lingbao M1 Pro",
        valuesVerified: false,
        statusNote: "This mouse cannot report its DPI stages, buttons or macros. The page shows the last values set here, or the defaults. The first change replaces the stages or buttons stored on the mouse with the ones shown.",
        hideProcessingCard: true,
        hideSleepCard: true,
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
      const active = await this.readActiveStage();
      const next = [...this.stages];
      next[active] = dpi;
      await this.setDpiStagesUnqueued(next, active);
      return dpi;
    });
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.serialize(async () => {
      if (!Number.isInteger(stage) || stage < 0 || stage >= this.stages.length) {
        throw new RangeError(`DPI stage out of range: ${stage}`);
      }
      const active = await this.readActiveStage();
      const next = [...this.stages];
      next[stage] = dpi;
      await this.setDpiStagesUnqueued(next, active);
      return dpi;
    });
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    return this.serialize(async () => {
      await this.readDeviceInfo();
      const clamped = Math.max(0, Math.min(stage, this.stages.length - 1));
      await this.setDpiStagesUnqueued(this.stages, clamped);
      return clamped;
    });
  }

  async setDpiStageCount(count: number): Promise<number> {
    return this.serialize(async () => {
      const info = await this.readDeviceInfo();
      const clampedCount = Math.max(1, Math.min(count, LINGBAO_M1_PRO_MAX_DPI_STAGES));
      const next = [...this.stages];
      while (next.length < clampedCount) {
        next.push(next[next.length - 1] ?? 1200);
      }
      const sliced = next.slice(0, clampedCount);
      const nextActive = Math.min(info.activeDpiStage, sliced.length - 1);
      await this.setDpiStagesUnqueued(sliced, nextActive);
      return clampedCount;
    });
  }

  async setDpiStages(
    stages: readonly number[],
    activeStage?: number,
    colors?: readonly string[],
  ): Promise<void> {
    const nextStages = [...stages];
    const nextColors = colors ? [...colors] : undefined;
    return this.serialize(async () => {
      const info = await this.readDeviceInfo();
      const active = Math.max(0, Math.min(activeStage ?? info.activeDpiStage, nextStages.length - 1));
      await this.setDpiStagesUnqueued(nextStages, active, nextColors);
    });
  }

  private async setDpiStagesUnqueued(
    stages: readonly number[],
    activeStage: number,
    colors?: readonly string[],
  ): Promise<void> {
    const req = lingbaoBuildSetDpiRequest({
      stages,
      activeStage,
      wired: this.wired,
      seq: this.nextSeq(),
    });
    const colorReq = colors && colors.length > 0
      ? lingbaoBuildSetDpiColorsRequest({ colors, wired: this.wired, seq: this.nextSeq() })
      : null;
    await this.sendFeature(req, true);
    await this.confirm(
      (info) => info.activeDpiStage === activeStage,
      "The mouse did not confirm the DPI change. Try again.",
    );
    this.stages = [...stages];
    this.persistState({ stages: this.stages });

    if (colors && colorReq) {
      await this.sendFeature(colorReq, true);
      this.stageColors = [...colors];
      this.persistState({ stageColors: this.stageColors });
    }
  }

  async setPollingRate(hz: number): Promise<number> {
    return this.serialize(async () => {
      if (!(LINGBAO_M1_PRO_POLLING_RATES as readonly number[]).includes(hz)) {
        throw new RangeError(`Unsupported polling rate: ${hz} Hz`);
      }
      await this.readDeviceInfo();
      const req = lingbaoBuildSetPollingRateRequest(hz, this.wired, this.nextSeq());
      await this.sendFeature(req, true);
      await this.confirm(
        (info) => info.pollingRateHz === hz,
        `The mouse did not confirm ${hz} Hz. Try again.`,
      );
      return hz;
    });
  }
}
