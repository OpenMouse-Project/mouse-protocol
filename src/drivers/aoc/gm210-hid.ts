import {
  AOC_GM210_BUTTON_ACTIONS,
  AOC_GM210_BUTTON_SLOTS,
  AOC_GM210_CONFIG_BLOCK_ADDR,
  AOC_GM210_DEEP_SLEEP_MINUTES,
  AOC_GM210_DEFAULT_DPI_STAGES,
  AOC_GM210_DPI_STEP,
  AOC_GM210_FLASH_READ_CHUNK,
  AOC_GM210_FLASH_RECEIVER_FIFO_CHUNK,
  AOC_GM210_FLASH_SECTOR_SIZE,
  AOC_GM210_FLASH_WIRED_FIFO_CHUNK,
  AOC_GM210_KEY_TABLE_LENGTH,
  AOC_GM210_LOD_OPTIONS,
  AOC_GM210_MAX_DPI,
  AOC_GM210_MAX_DPI_STAGES,
  AOC_GM210_MIN_DPI,
  AOC_GM210_MODEL_ID,
  AOC_GM210_POLLING_RATES,
  AOC_GM210_PROFILE_COUNT,
  AOC_GM210_PROFILE_FLASH_STRIDE,
  AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH,
  AOC_GM210_RECEIVER_PID,
  AOC_GM210_REPORT_ID,
  AOC_GM210_SIGNATURE,
  AOC_GM210_SLEEP_SECONDS,
  AOC_GM210_USAGE,
  AOC_GM210_USAGE_PAGE,
  AOC_GM210_WIRED_OUTPUT_PAYLOAD_LENGTH,
  AOC_GM210_WIRED_PID,
  AOC_VENDOR_ID,
  aocGm210ButtonActionCode,
  aocGm210ButtonActionLabel,
  aocGm210DecodeConfigBlockColors,
  aocGm210DecodeDongleLink,
  aocGm210DecodeDpi,
  aocGm210DecodeFlashRead,
  aocGm210DecodeModel,
  aocGm210DecodeProfileButtons,
  aocGm210DecodeState,
  aocGm210DefaultKeyCodes,
  aocGm210DpiToCode,
  aocGm210EncodeConfigBlockWithDpiColor,
  aocGm210EncodeFlashCommit,
  aocGm210EncodeFlashErase,
  aocGm210EncodeFlashFifo,
  aocGm210EncodeFlashRead,
  aocGm210EncodeProfileButtons,
  aocGm210EncodeReadDongleLink,
  aocGm210EncodeReadDpi,
  aocGm210EncodeReadModel,
  aocGm210EncodeReadState,
  aocGm210EncodeReloadFlash,
  aocGm210EncodeSetActiveStages,
  aocGm210EncodeSetAdvanced,
  aocGm210EncodeSetDpi,
  aocGm210EncodeSetPollingRates,
  aocGm210EncodeSetProfile,
  aocGm210IsValidConfigBlock,
  aocGm210LodCodeToLevel,
  aocGm210LodLevelToCode,
  aocGm210MatchesReply,
  aocGm210PollingCodeToHz,
  aocGm210PollingHzToCode,
  type AocGm210DongleLinkStatus,
  type AocGm210EncodeOptions,
  type AocGm210LiftOff,
  type AocGm210ModelInfo,
} from "../../aoc/index.js";
import type { MouseStatus } from "../mouse-types.js";

const NAME = "GM210";
const REPLY_TIMEOUT_MS = 400;
const MAX_ATTEMPTS = 3;

const DPI_OPTIONS: readonly number[] = Array.from(
  { length: (AOC_GM210_MAX_DPI - AOC_GM210_MIN_DPI) / AOC_GM210_DPI_STEP + 1 },
  (_, index) => AOC_GM210_MIN_DPI + index * AOC_GM210_DPI_STEP,
);

const BUTTON_OPTIONS: readonly string[] = AOC_GM210_BUTTON_ACTIONS.map(([label]) => label);
const DEFAULT_BUTTON_MAPPINGS: Readonly<Record<string, string>> = Object.fromEntries(
  AOC_GM210_BUTTON_SLOTS.map((slot) => [slot.name, aocGm210ButtonActionLabel(slot.defaultCode)!]),
);

function reportByteLength(report: HIDReportInfo): number {
  const bits = report.items.reduce((sum, item) => sum + item.reportSize * item.reportCount, 0);
  return Math.ceil(bits / 8);
}

function findConfigCollection(collections: readonly HIDCollectionInfo[]): HIDCollectionInfo | null {
  for (const collection of collections) {
    if (
      collection.usagePage === AOC_GM210_USAGE_PAGE
      && collection.usage === AOC_GM210_USAGE
      && collection.inputReports.some((report) => report.reportId === AOC_GM210_REPORT_ID)
      && collection.outputReports.some(
        (report) =>
          report.reportId === AOC_GM210_REPORT_ID
          && reportByteLength(report) >= AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH,
      )
    ) {
      return collection;
    }
    const nested = findConfigCollection(collection.children);
    if (nested) return nested;
  }
  return null;
}

function outputPayloadLengthFor(device: HIDDevice): number {
  const collection = findConfigCollection(device.collections);
  const report = collection?.outputReports.find((r) => r.reportId === AOC_GM210_REPORT_ID);
  if (report) {
    const length = reportByteLength(report);
    if (length >= AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH) return length;
  }
  return device.productId === AOC_GM210_RECEIVER_PID
    ? AOC_GM210_RECEIVER_OUTPUT_PAYLOAD_LENGTH
    : AOC_GM210_WIRED_OUTPUT_PAYLOAD_LENGTH;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * WebHID driver for the AOC GM210 Tri-Mode mouse (Beijing OnMicro OM6239 /
 * BYKC-V10 firmware, model ID `0x00710004`).
 *
 * Uses report ID `0x0E` on vendor collection `0xFF0F:0x0001`. Wired USB
 * (`32C2:0024`) has been hardware-verified end-to-end with read-back checks;
 * 2.4 GHz receiver (`32C2:0027`) support follows the BYKC-V10 `+0x40` dongle
 * command offset and `0x20` link-status battery frame. Because `32C2:0024` and
 * `32C2:0027` are shared OnMicro OEM product IDs, every session verifies model
 * ID `0x00710004` and signature `BYKC-V10` before reporting status or writing.
 *
 * The GM210 only has a scroll-wheel DPI indicator LED (no main RGB zone), so
 * main lighting controls are intentionally omitted even though the shared
 * `BYKC-V10` firmware echoes `0x20` lighting register bytes.
 */
export class AocGm210HidClient {
  private queue = Promise.resolve();
  private listening = false;
  private waiter: {
    expectedOpcode: number;
    matches?: (payload: Uint8Array) => boolean;
    resolve: (payload: Uint8Array) => void;
  } | null = null;
  private verifiedModel: AocGm210ModelInfo | null = null;
  private cachedConfigBlock: Uint8Array | null = null;
  private onChange: (() => void) | null = null;

  public constructor(public readonly device: HIDDevice) {}

  public static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== AOC_VENDOR_ID) return false;
    if (device.productId !== AOC_GM210_WIRED_PID && device.productId !== AOC_GM210_RECEIVER_PID) {
      return false;
    }
    return findConfigCollection(device.collections) !== null;
  }

  private get viaDongle(): boolean {
    return this.device.productId === AOC_GM210_RECEIVER_PID;
  }

  private get encodeOptions(): AocGm210EncodeOptions {
    return {
      viaDongle: this.viaDongle,
      payloadLength: outputPayloadLengthFor(this.device),
    };
  }

  public getDpiOptions(): number[] {
    return [...DPI_OPTIONS];
  }

  public getPollingRateOptions(): number[] {
    return [...AOC_GM210_POLLING_RATES];
  }

  public getSleepOptions(): number[] {
    return [...AOC_GM210_SLEEP_SECONDS];
  }

  public open(): Promise<void> {
    return this.enqueue(() => this.openDevice());
  }

  public close(): Promise<void> {
    return this.enqueue(async () => {
      this.onChange = null;
      this.waiter = null;
      this.verifiedModel = null;
      this.cachedConfigBlock = null;
      if (this.listening) {
        this.device.removeEventListener("inputreport", this.onInputReport);
        this.listening = false;
      }
      if (this.device.opened) await this.device.close();
    });
  }

  public async startNotifications(onChange?: () => void): Promise<boolean> {
    await this.open();
    this.onChange = onChange ?? null;
    return true;
  }

  public readStatus(): Promise<MouseStatus> {
    return this.enqueue(async () => {
      await this.openDevice();

      let link: AocGm210DongleLinkStatus | null = null;
      if (this.viaDongle) {
        link = await this.readDongleLinkUnqueued();
      }

      const model = await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const dpiTable = aocGm210DecodeDpi(await this.exchange(aocGm210EncodeReadDpi(this.encodeOptions)));
      const stages = dpiTable.stages.length > 0 ? [...dpiTable.stages] : [...AOC_GM210_DEFAULT_DPI_STAGES];
      const activeStage = Math.min(state.activeDpiStages[state.activeProfile] ?? 0, stages.length - 1);
      const pollingCode = this.viaDongle
        ? state.wirelessPollingCodes[state.activeProfile]!
        : state.usbPollingCodes[state.activeProfile]!;
      const pollingRateHz = aocGm210PollingCodeToHz(pollingCode);

      const { buttonMappings, fixedButtons } = await this.readProfileButtonMappings(state.activeProfile);
      const configBlock = await this.getConfigBlockUnqueued();
      const allDpiColors = configBlock ? aocGm210DecodeConfigBlockColors(configBlock) : null;
      const dpiStageColors = allDpiColors ? allDpiColors.slice(0, stages.length) : undefined;

      const battery = link;
      const batteryPercent = this.viaDongle && battery && (battery.online || battery.batteryPercent > 0)
        ? battery.batteryPercent
        : null;
      const batteryState: MouseStatus["batteryState"] = batteryPercent === null
        ? "Unknown"
        : battery?.charging
          ? (batteryPercent === 100 ? "Full" : "Charging")
          : "Discharging";

      const sleepTimeout = AOC_GM210_SLEEP_SECONDS[state.advanced.wirelessSleepIndex] ?? null;
      const deepSleepMinutes = AOC_GM210_DEEP_SLEEP_MINUTES[state.advanced.wirelessDeepSleepIndex];

      return {
        brand: "AOC",
        name: NAME,
        modelId: `0x${model.modelId.toString(16).padStart(8, "0")}`,
        batteryPercent,
        batteryState,
        dpi: stages[activeStage]!,
        dpiStages: stages,
        activeDpiStage: activeStage,
        ...(dpiStageColors ? { dpiStageColors } : {}),
        pollingRateHz,
        supportedPollingRates: [...AOC_GM210_POLLING_RATES],
        activeProfile: state.activeProfile + 1,
        profileCount: AOC_GM210_PROFILE_COUNT,
        buttonMappings,
        buttonOptions: [...BUTTON_OPTIONS],
        defaultButtonMappings: { ...DEFAULT_BUTTON_MAPPINGS },
        fixedButtons,
        connectionType: this.viaDongle ? "Wireless" : "Wired",
        connectionDetail: this.viaDongle ? "2.4 GHz receiver" : "USB-C",
        liftOffDistance: aocGm210LodCodeToLevel(state.advanced.lodCode),
        supportedLiftOffDistances: [...AOC_GM210_LOD_OPTIONS],
        rippleControl: state.advanced.rippleControl,
        sleepTimeout,
        ...(deepSleepMinutes !== undefined ? { deepSleepMinutes } : {}),
        firmware: [model.firmwareVersion],
        ui: {
          family: "aoc-gm210",
          defaultDisplayName: `AOC ${NAME}`,
          showAdvancedSection: true,
          hideMotionSync: true,
          hideAngleSnapping: true,
          hideSignalCard: true,
          hideUnsupportedPollingRates: true,
          hideSingleDpi: true,
          dpiStageEditor: {
            maxStages: AOC_GM210_MAX_DPI_STAGES,
            countEditable: true,
            minDpi: AOC_GM210_MIN_DPI,
            maxDpi: AOC_GM210_MAX_DPI,
            stepDpi: AOC_GM210_DPI_STEP,
          },
        },
      };
    });
  }

  public setProfile(profile: number): Promise<number> {
    if (!Number.isInteger(profile) || profile < 1 || profile > AOC_GM210_PROFILE_COUNT) {
      return Promise.reject(new RangeError(`AOC GM210 profile must be 1..${AOC_GM210_PROFILE_COUNT}.`));
    }
    const targetIndex = profile - 1;
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      await this.exchange(aocGm210EncodeSetProfile(targetIndex, this.encodeOptions));
      const confirmed = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      if (confirmed.activeProfile !== targetIndex) {
        throw new Error("AOC GM210 active profile did not match on read-back.");
      }
      return confirmed.activeProfile + 1;
    });
  }

  public setDpi(dpi: number): Promise<number> {
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const stage = state.activeDpiStages[state.activeProfile] ?? 0;
      return this.writeDpiStageUnqueued(stage, dpi);
    });
  }

  public setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      return this.writeDpiStageUnqueued(stage, dpi);
    });
  }

  public setDpiStageColor(stage: number, color: string): Promise<string> {
    const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
    if (!match) {
      return Promise.reject(new RangeError(`Invalid AOC GM210 DPI stage color "${color}".`));
    }
    const normalized = `#${match[1]!.toLowerCase()}`;
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const block = await this.getConfigBlockUnqueued(true);
      if (!block || !aocGm210IsValidConfigBlock(block)) {
        throw new Error("AOC GM210 configuration block is unavailable or invalid.");
      }
      const nextBlock = aocGm210EncodeConfigBlockWithDpiColor(block, stage, normalized);
      const confirmed = await this.writeFlashSectorAndReload(
        AOC_GM210_CONFIG_BLOCK_ADDR,
        block,
        nextBlock,
        AOC_GM210_FLASH_SECTOR_SIZE,
        "configuration block",
      );
      this.cachedConfigBlock = confirmed;
      const decoded = aocGm210DecodeConfigBlockColors(confirmed);
      if (decoded?.[stage] !== normalized) {
        throw new Error("AOC GM210 DPI stage color did not match on read-back.");
      }
      return normalized;
    });
  }

  public setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > AOC_GM210_MAX_DPI_STAGES) {
      return Promise.reject(
        new RangeError(`AOC GM210 DPI stage count must be 1..${AOC_GM210_MAX_DPI_STAGES}.`),
      );
    }
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const current = aocGm210DecodeDpi(await this.exchange(aocGm210EncodeReadDpi(this.encodeOptions)));
      const nextCodes = current.codes.slice();
      const existingCount = current.stages.length;
      for (let i = existingCount; i < count; i += 1) {
        nextCodes[i] = aocGm210DpiToCode(AOC_GM210_DEFAULT_DPI_STAGES[i] ?? 3200);
      }
      for (let i = count; i < AOC_GM210_MAX_DPI_STAGES; i += 1) {
        nextCodes[i] = 0xff;
      }
      await this.exchange(aocGm210EncodeSetDpi(nextCodes, this.encodeOptions));

      const clampedLevels = state.activeDpiStages.map((stage) => Math.min(stage, count - 1)) as [
        number,
        number,
        number,
        number,
      ];
      await this.exchange(aocGm210EncodeSetActiveStages(clampedLevels, this.encodeOptions));

      const confirmed = aocGm210DecodeDpi(await this.exchange(aocGm210EncodeReadDpi(this.encodeOptions)));
      if (confirmed.stages.length !== count) {
        throw new Error("AOC GM210 DPI stage count did not match on read-back.");
      }
      const confirmedState = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      if (confirmedState.activeDpiStages.some((level, index) => level !== clampedLevels[index])) {
        throw new Error("AOC GM210 active DPI stage did not match on read-back.");
      }
      return confirmed.stages.length;
    });
  }

  public setActiveDpiStage(stage: number): Promise<number> {
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const currentDpi = aocGm210DecodeDpi(await this.exchange(aocGm210EncodeReadDpi(this.encodeOptions)));
      const stageCount = Math.max(1, currentDpi.stages.length);
      if (!Number.isInteger(stage) || stage < 0 || stage >= stageCount) {
        throw new RangeError(`AOC GM210 DPI stage must be 0..${stageCount - 1}.`);
      }
      const nextLevels = [...state.activeDpiStages] as [number, number, number, number];
      nextLevels[state.activeProfile] = stage;
      await this.exchange(aocGm210EncodeSetActiveStages(nextLevels, this.encodeOptions));

      const confirmed = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      if (confirmed.activeDpiStages[state.activeProfile] !== stage) {
        throw new Error("AOC GM210 active DPI stage did not match on read-back.");
      }
      return stage;
    });
  }

  public setPollingRate(rate: number): Promise<number> {
    const code = aocGm210PollingHzToCode(rate);
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const nextUsb = [...state.usbPollingCodes] as [number, number, number, number];
      const nextWireless = [...state.wirelessPollingCodes] as [number, number, number, number];
      if (this.viaDongle) {
        nextWireless[state.activeProfile] = code;
      } else {
        nextUsb[state.activeProfile] = code;
      }
      await this.exchange(aocGm210EncodeSetPollingRates(nextUsb, nextWireless, this.encodeOptions));

      const confirmed = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const observed = this.viaDongle
        ? confirmed.wirelessPollingCodes[state.activeProfile]
        : confirmed.usbPollingCodes[state.activeProfile];
      if (observed !== code) {
        throw new Error("AOC GM210 polling rate did not match on read-back.");
      }
      return rate;
    });
  }

  public setLiftOffDistance(level: AocGm210LiftOff): Promise<AocGm210LiftOff> {
    const code = aocGm210LodLevelToCode(level);
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const next = { ...state.advanced, lodCode: code };
      await this.exchange(aocGm210EncodeSetAdvanced(next, this.encodeOptions));

      const confirmed = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      if (confirmed.advanced.lodCode !== code) {
        throw new Error("AOC GM210 lift-off distance did not match on read-back.");
      }
      return aocGm210LodCodeToLevel(confirmed.advanced.lodCode);
    });
  }

  public setRippleControl(enabled: boolean): Promise<boolean> {
    if (typeof enabled !== "boolean") {
      return Promise.reject(new TypeError("Ripple control must be a boolean."));
    }
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const next = { ...state.advanced, rippleControl: enabled };
      await this.exchange(aocGm210EncodeSetAdvanced(next, this.encodeOptions));

      const confirmed = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      if (confirmed.advanced.rippleControl !== enabled) {
        throw new Error("AOC GM210 ripple control did not match on read-back.");
      }
      return confirmed.advanced.rippleControl;
    });
  }

  public setSleepTimeout(seconds: number): Promise<number> {
    const index = (AOC_GM210_SLEEP_SECONDS as readonly number[]).indexOf(seconds);
    if (index < 0) {
      return Promise.reject(new RangeError(`Unsupported AOC GM210 sleep timeout ${seconds} s.`));
    }
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const next = { ...state.advanced, wirelessSleepIndex: index };
      await this.exchange(aocGm210EncodeSetAdvanced(next, this.encodeOptions));

      const confirmed = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      if (confirmed.advanced.wirelessSleepIndex !== index) {
        throw new Error("AOC GM210 sleep timeout did not match on read-back.");
      }
      return AOC_GM210_SLEEP_SECONDS[confirmed.advanced.wirelessSleepIndex]!;
    });
  }

  public setButtonMapping(button: string, action: string): Promise<void> {
    const slotInfo = AOC_GM210_BUTTON_SLOTS.find((entry) => entry.name === button);
    const actionCode = aocGm210ButtonActionCode(action);
    if (!slotInfo || actionCode === null) {
      return Promise.reject(new RangeError("Unknown AOC GM210 button or action."));
    }
    if (slotInfo.slot === 0 && actionCode !== 0x4181) {
      return Promise.reject(new Error("The left button must stay assigned to Left Click."));
    }
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const sectorAddr = state.activeProfile * AOC_GM210_PROFILE_FLASH_STRIDE;
      const sector = await this.readFlashRange(sectorAddr, AOC_GM210_FLASH_SECTOR_SIZE);
      const decoded = aocGm210DecodeProfileButtons(sector, state.activeProfile);
      const nextCodes = decoded.codes.slice();
      nextCodes[slotInfo.slot] = actionCode;
      nextCodes[0] = 0x4181;

      const updatedTable = aocGm210EncodeProfileButtons(nextCodes, state.activeProfile);
      const nextSector = sector.slice();
      nextSector.set(updatedTable, 0);
      await this.writeFlashSectorAndReload(
        sectorAddr,
        sector,
        nextSector,
        AOC_GM210_KEY_TABLE_LENGTH,
        "button table",
      );
    });
  }

  public resetButtonMappings(): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const sectorAddr = state.activeProfile * AOC_GM210_PROFILE_FLASH_STRIDE;
      const sector = await this.readFlashRange(sectorAddr, AOC_GM210_FLASH_SECTOR_SIZE);
      const updatedTable = aocGm210EncodeProfileButtons(aocGm210DefaultKeyCodes(), state.activeProfile);
      const nextSector = sector.slice();
      nextSector.set(updatedTable, 0);
      await this.writeFlashSectorAndReload(
        sectorAddr,
        sector,
        nextSector,
        AOC_GM210_KEY_TABLE_LENGTH,
        "button table",
      );
    });
  }

  private async writeDpiStageUnqueued(stage: number, dpi: number): Promise<number> {
    const code = aocGm210DpiToCode(dpi);
    const current = aocGm210DecodeDpi(await this.exchange(aocGm210EncodeReadDpi(this.encodeOptions)));
    const stageCount = Math.max(1, current.stages.length);
    if (!Number.isInteger(stage) || stage < 0 || stage >= stageCount) {
      throw new RangeError(`AOC GM210 DPI stage must be 0..${stageCount - 1}.`);
    }
    const nextCodes = current.codes.slice();
    nextCodes[stage] = code;
    await this.exchange(aocGm210EncodeSetDpi(nextCodes, this.encodeOptions));

    const confirmed = aocGm210DecodeDpi(await this.exchange(aocGm210EncodeReadDpi(this.encodeOptions)));
    if (confirmed.codes[stage] !== code) {
      throw new Error("AOC GM210 DPI value did not match on read-back.");
    }
    return dpi;
  }

  private async ensureVerifiedModel(): Promise<AocGm210ModelInfo> {
    await this.openDevice();
    if (this.verifiedModel) return this.verifiedModel;
    const reply = await this.exchange(aocGm210EncodeReadModel(this.encodeOptions));
    const model = aocGm210DecodeModel(reply);
    if (model.signature !== AOC_GM210_SIGNATURE || model.modelId !== AOC_GM210_MODEL_ID) {
      throw new Error(
        `Unsupported OnMicro mouse (signature "${model.signature}", model 0x${model.modelId.toString(16).padStart(8, "0")}). Expected AOC GM210 (0x${AOC_GM210_MODEL_ID.toString(16).padStart(8, "0")}).`,
      );
    }
    this.verifiedModel = model;
    return model;
  }

  private async readDongleLinkUnqueued(): Promise<AocGm210DongleLinkStatus | null> {
    try {
      const reply = await this.exchange(
        aocGm210EncodeReadDongleLink(outputPayloadLengthFor(this.device)),
      );
      return aocGm210DecodeDongleLink(reply);
    } catch {
      return null;
    }
  }

  private async readProfileButtonMappings(
    profileIndex: number,
  ): Promise<{ buttonMappings: Record<string, string>; fixedButtons: string[] }> {
    const raw = await this.readFlashRange(
      profileIndex * AOC_GM210_PROFILE_FLASH_STRIDE,
      AOC_GM210_KEY_TABLE_LENGTH,
    );
    const decoded = aocGm210DecodeProfileButtons(raw, profileIndex);
    const buttonMappings: Record<string, string> = {};
    const fixedButtons: string[] = ["Left"];
    for (const slotInfo of AOC_GM210_BUTTON_SLOTS) {
      const code = decoded.codes[slotInfo.slot]!;
      const label = aocGm210ButtonActionLabel(code);
      if (label !== null) {
        buttonMappings[slotInfo.name] = label;
      } else {
        buttonMappings[slotInfo.name] = (code & 0x8000) !== 0
          ? `Macro (0x${code.toString(16).padStart(4, "0")})`
          : `Custom (0x${code.toString(16).padStart(4, "0")})`;
        if (!fixedButtons.includes(slotInfo.name)) fixedButtons.push(slotInfo.name);
      }
    }
    return { buttonMappings, fixedButtons };
  }

  private async getConfigBlockUnqueued(forceRefresh = false): Promise<Uint8Array | null> {
    if (!forceRefresh && this.cachedConfigBlock) {
      return this.cachedConfigBlock;
    }
    try {
      const block = await this.readFlashRange(AOC_GM210_CONFIG_BLOCK_ADDR, AOC_GM210_FLASH_SECTOR_SIZE);
      if (aocGm210IsValidConfigBlock(block)) {
        this.cachedConfigBlock = block;
      }
      return block;
    } catch {
      return forceRefresh ? null : this.cachedConfigBlock;
    }
  }

  private async readFlashRange(address: number, length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    for (let offset = 0; offset < length; offset += AOC_GM210_FLASH_READ_CHUNK) {
      const chunkLen = Math.min(AOC_GM210_FLASH_READ_CHUNK, length - offset);
      const chunkAddress = address + offset;
      const reply = await this.exchange(
        aocGm210EncodeFlashRead(chunkAddress, chunkLen, this.encodeOptions),
        (payload) => {
          try {
            aocGm210DecodeFlashRead(payload, chunkLen, chunkAddress);
            return true;
          } catch {
            return false;
          }
        },
      );
      out.set(aocGm210DecodeFlashRead(reply, chunkLen, chunkAddress), offset);
    }
    return out;
  }

  private async writeFlashSectorAndReload(
    sectorAddress: number,
    currentSector: Uint8Array,
    nextSector: Uint8Array,
    verifyLength: number,
    label: string,
  ): Promise<Uint8Array> {
    if (bytesEqual(currentSector, nextSector)) return currentSector;
    this.cachedConfigBlock = null;
    await this.exchange(aocGm210EncodeFlashErase(sectorAddress, this.encodeOptions));
    const fifoChunk = this.viaDongle
      ? AOC_GM210_FLASH_RECEIVER_FIFO_CHUNK
      : AOC_GM210_FLASH_WIRED_FIFO_CHUNK;
    for (let offset = 0; offset < AOC_GM210_FLASH_SECTOR_SIZE; offset += fifoChunk) {
      const chunk = nextSector.subarray(
        offset,
        Math.min(AOC_GM210_FLASH_SECTOR_SIZE, offset + fifoChunk),
      );
      await this.exchange(aocGm210EncodeFlashFifo(offset, chunk, this.encodeOptions));
    }
    await this.exchange(aocGm210EncodeFlashCommit(sectorAddress, nextSector, this.encodeOptions));
    await this.exchange(aocGm210EncodeReloadFlash(this.encodeOptions));

    const confirmed = await this.readFlashRange(sectorAddress, verifyLength);
    if (!bytesEqual(confirmed, nextSector.subarray(0, verifyLength))) {
      throw new Error(`AOC GM210 ${label} did not match on read-back.`);
    }
    return confirmed;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async openDevice(): Promise<void> {
    if (!AocGm210HidClient.isSupported(this.device)) {
      throw new Error("The AOC GM210 configuration interface is unavailable.");
    }
    if (!this.device.opened) await this.device.open();
    if (!this.listening) {
      this.device.addEventListener("inputreport", this.onInputReport);
      this.listening = true;
    }
  }

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    if (event.reportId !== AOC_GM210_REPORT_ID) return;
    const body = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    if (this.waiter) {
      const matched = aocGm210MatchesReply(body, this.waiter.expectedOpcode);
      if (matched && (!this.waiter.matches || this.waiter.matches(matched))) {
        const { resolve } = this.waiter;
        this.waiter = null;
        resolve(matched);
        return;
      }
    }
    if (this.viaDongle) {
      const link = aocGm210DecodeDongleLink(body);
      if (link) this.onChange?.();
    }
  };

  private async exchange(
    request: Uint8Array<ArrayBuffer>,
    matches?: (payload: Uint8Array) => boolean,
  ): Promise<Uint8Array> {
    const expectedOpcode = request[0]!;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const reply = new Promise<Uint8Array | null>((resolve) => {
        this.waiter = { expectedOpcode, matches, resolve };
        timer = setTimeout(() => {
          if (this.waiter?.expectedOpcode === expectedOpcode) this.waiter = null;
          resolve(null);
        }, REPLY_TIMEOUT_MS);
      });
      try {
        await this.device.sendReport(AOC_GM210_REPORT_ID, request);
        const payload = await reply;
        if (payload) return payload;
      } finally {
        clearTimeout(timer);
        if (this.waiter?.expectedOpcode === expectedOpcode) this.waiter = null;
      }
    }
    throw new Error(
      this.viaDongle
        ? "The AOC GM210 did not answer. Move the mouse to wake it and try again."
        : "The AOC GM210 did not answer. Check the USB connection and try again.",
    );
  }
}
