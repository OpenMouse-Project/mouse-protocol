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
  aocGm210FlashReadRange,
  aocGm210IsValidConfigBlock,
  aocGm210LodCodeToLevel,
  aocGm210LodLevelToCode,
  aocGm210MatchesReply,
  aocGm210PollingCodeToHz,
  aocGm210PollingHzToCode,
  type AocGm210DongleLinkStatus,
  type AocGm210DpiTable,
  type AocGm210EncodeOptions,
  type AocGm210LiftOff,
  type AocGm210ModelInfo,
} from "../../aoc/index.js";
import type { MouseStatus } from "../mouse-types.js";

const NAME = "GM210";
const REPLY_TIMEOUT_MS = 400;
const MAX_ATTEMPTS = 3;
const SINGLE_READ_TIMEOUT_MS = REPLY_TIMEOUT_MS * MAX_ATTEMPTS;
const LEFT_CLICK_CODE = 0x4181;
const CABLE_ONLY_MESSAGE = "Connect the mouse with its USB cable to change buttons and stage colors.";
const UNMARKED_READS_MESSAGE =
  "Buttons and stage colors cannot be changed on this mouse: its replies do not show which setting they belong to.";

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
  private flashEcho: boolean | null = null;
  private flashAddressEchoed = false;
  private flashReadOpen = false;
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
      this.flashEcho = null;
      this.flashAddressEchoed = false;
      this.flashReadOpen = false;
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
      const stagesRead = dpiTable.stages.length > 0;
      const stages = stagesRead ? [...dpiTable.stages] : [...AOC_GM210_DEFAULT_DPI_STAGES];
      const activeStage = Math.min(state.activeDpiStages[state.activeProfile] ?? 0, stages.length - 1);
      const pollingCode = this.viaDongle
        ? state.wirelessPollingCodes[state.activeProfile]!
        : state.usbPollingCodes[state.activeProfile]!;
      const pollingRateHz = aocGm210PollingCodeToHz(pollingCode);

      const buttons = await this.readProfileButtonMappings(state.activeProfile);
      const flashWritable = !this.viaDongle && this.flashEcho === true && buttons !== null;
      const configBlock = flashWritable ? await this.getConfigBlockUnqueued() : null;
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

      const notes: string[] = [];
      if (this.viaDongle) {
        notes.push(CABLE_ONLY_MESSAGE);
      } else if (!buttons) {
        notes.push("The button settings could not be read. Reconnect the mouse to try again.");
      } else if (!flashWritable) {
        notes.push(UNMARKED_READS_MESSAGE);
      } else if (!buttons.valid) {
        notes.push("The button settings stored in this mouse are damaged. Reset the buttons to repair them.");
      }
      if (configBlock && !allDpiColors) {
        notes.push("The stage colors stored in this mouse are damaged and cannot be changed here.");
      }
      if (!stagesRead) {
        notes.push("The DPI stages could not be read, so the default stages are shown. Change the number of stages to store new ones.");
      }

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
        ...(buttons
          ? {
              buttonMappings: buttons.buttonMappings,
              buttonOptions: [...BUTTON_OPTIONS],
              fixedButtons: flashWritable ? buttons.fixedButtons : Object.keys(buttons.buttonMappings),
            }
          : {}),
        ...(flashWritable ? { defaultButtonMappings: { ...DEFAULT_BUTTON_MAPPINGS } } : {}),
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
          valuesVerified: stagesRead,
          ...(notes.length > 0 ? { statusNote: notes.join(" ") } : {}),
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
    if (this.viaDongle) return Promise.reject(new Error(CABLE_ONLY_MESSAGE));
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      this.cachedConfigBlock = null;
      const block = await this.readFlashSectorForWrite(AOC_GM210_CONFIG_BLOCK_ADDR);
      if (!aocGm210IsValidConfigBlock(block)) {
        throw new Error("The stage colors stored in this mouse are damaged, so they cannot be changed.");
      }
      const nextBlock = aocGm210EncodeConfigBlockWithDpiColor(block, stage, normalized);
      const confirmed = await this.writeFlashSectorAndReload(
        AOC_GM210_CONFIG_BLOCK_ADDR,
        block,
        nextBlock,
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
      const stageCount = this.requireDpiStages(currentDpi);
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
    if (this.viaDongle) return Promise.reject(new Error(CABLE_ONLY_MESSAGE));
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const sectorAddr = state.activeProfile * AOC_GM210_PROFILE_FLASH_STRIDE;
      const sector = await this.readFlashSectorForWrite(sectorAddr);
      const decoded = aocGm210DecodeProfileButtons(sector, state.activeProfile);
      if (!decoded.valid) {
        throw new Error("The button settings stored in this mouse are damaged. Reset the buttons first, then try again.");
      }
      const nextCodes = decoded.codes.slice();
      nextCodes[slotInfo.slot] = actionCode;
      if (!AOC_GM210_BUTTON_SLOTS.some(({ slot }) => nextCodes[slot] === LEFT_CLICK_CODE)) {
        throw new Error("Give another button Left Click first, then change this one. Otherwise the mouse cannot click.");
      }

      const updatedTable = aocGm210EncodeProfileButtons(nextCodes, state.activeProfile);
      const nextSector = sector.slice();
      nextSector.set(updatedTable, 0);
      await this.writeFlashSectorAndReload(sectorAddr, sector, nextSector);
    });
  }

  public resetButtonMappings(): Promise<void> {
    if (this.viaDongle) return Promise.reject(new Error(CABLE_ONLY_MESSAGE));
    return this.enqueue(async () => {
      await this.ensureVerifiedModel();
      const state = aocGm210DecodeState(await this.exchange(aocGm210EncodeReadState(this.encodeOptions)));
      const sectorAddr = state.activeProfile * AOC_GM210_PROFILE_FLASH_STRIDE;
      const sector = await this.readFlashSectorForWrite(sectorAddr);
      const updatedTable = aocGm210EncodeProfileButtons(aocGm210DefaultKeyCodes(), state.activeProfile);
      const nextSector = sector.slice();
      nextSector.set(updatedTable, 0);
      await this.writeFlashSectorAndReload(sectorAddr, sector, nextSector);
    });
  }

  private requireDpiStages(table: AocGm210DpiTable): number {
    if (table.stages.length === 0) {
      throw new Error("The DPI stages stored in this mouse could not be read. Change the number of stages first, then try again.");
    }
    return table.stages.length;
  }

  private async writeDpiStageUnqueued(stage: number, dpi: number): Promise<number> {
    const code = aocGm210DpiToCode(dpi);
    const current = aocGm210DecodeDpi(await this.exchange(aocGm210EncodeReadDpi(this.encodeOptions)));
    const stageCount = this.requireDpiStages(current);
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
  ): Promise<{ valid: boolean; buttonMappings: Record<string, string>; fixedButtons: string[] } | null> {
    let raw: Uint8Array;
    try {
      raw = await this.readFlashRange(
        profileIndex * AOC_GM210_PROFILE_FLASH_STRIDE,
        AOC_GM210_KEY_TABLE_LENGTH,
      );
    } catch (error) {
      if (this.flashAddressEchoed) throw error;
      return null;
    }
    const decoded = aocGm210DecodeProfileButtons(raw, profileIndex);
    const buttonMappings: Record<string, string> = {};
    const fixedButtons: string[] = [];
    for (const slotInfo of AOC_GM210_BUTTON_SLOTS) {
      const code = decoded.codes[slotInfo.slot]!;
      const label = aocGm210ButtonActionLabel(code);
      if (!decoded.valid) {
        buttonMappings[slotInfo.name] = "Unknown";
        fixedButtons.push(slotInfo.name);
      } else if (label !== null) {
        buttonMappings[slotInfo.name] = label;
      } else {
        buttonMappings[slotInfo.name] = (code & 0x8000) !== 0
          ? `Macro (0x${code.toString(16).padStart(4, "0")})`
          : `Custom (0x${code.toString(16).padStart(4, "0")})`;
        fixedButtons.push(slotInfo.name);
      }
    }
    return { valid: decoded.valid, buttonMappings, fixedButtons };
  }

  private async getConfigBlockUnqueued(): Promise<Uint8Array | null> {
    if (this.cachedConfigBlock) return this.cachedConfigBlock;
    try {
      const block = await this.readFlashRange(AOC_GM210_CONFIG_BLOCK_ADDR, AOC_GM210_FLASH_SECTOR_SIZE);
      if (aocGm210IsValidConfigBlock(block)) {
        this.cachedConfigBlock = block;
      }
      return block;
    } catch {
      return null;
    }
  }

  private async readFlashRange(address: number, length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    for (let offset = 0; offset < length; offset += AOC_GM210_FLASH_READ_CHUNK) {
      const chunkLen = Math.min(AOC_GM210_FLASH_READ_CHUNK, length - offset);
      out.set(await this.readFlashChunk(address + offset, chunkLen), offset);
    }
    return out;
  }

  private async readFlashChunk(address: number, length: number): Promise<Uint8Array> {
    const request = aocGm210EncodeFlashRead(address, length, this.encodeOptions);
    const echoes = (payload: Uint8Array): boolean => {
      const range = aocGm210FlashReadRange(payload);
      return range?.address === address && range.length === length;
    };
    if (this.flashEcho !== true && !this.flashReadOpen) {
      const reply = await this.exchangeOnce(
        request,
        SINGLE_READ_TIMEOUT_MS,
        (payload) => this.flashEcho === false || echoes(payload) || aocGm210FlashReadRange(payload) === null,
      );
      if (reply) {
        this.flashEcho ??= echoes(reply);
        this.flashAddressEchoed ||= address !== 0 && echoes(reply);
        return aocGm210DecodeFlashRead(reply, length);
      }
      this.flashReadOpen = true;
    }
    if (this.flashEcho === false) throw this.noAnswerError();
    const reply = await this.exchange(request, echoes);
    this.flashEcho = true;
    this.flashAddressEchoed ||= address !== 0;
    return aocGm210DecodeFlashRead(reply, length, address);
  }

  private async readFlashSectorForWrite(sectorAddress: number): Promise<Uint8Array> {
    const sector = await this.readFlashRange(sectorAddress, AOC_GM210_FLASH_SECTOR_SIZE);
    if (this.flashEcho !== true) throw new Error(UNMARKED_READS_MESSAGE);
    return sector;
  }

  private async writeFlashSectorAndReload(
    sectorAddress: number,
    currentSector: Uint8Array,
    nextSector: Uint8Array,
  ): Promise<Uint8Array> {
    if (bytesEqual(currentSector, nextSector)) return currentSector;
    this.cachedConfigBlock = null;
    for (const sector of [nextSector, nextSector, currentSector, currentSector]) {
      if (!(await this.tryWriteFlashSector(sectorAddress, sector))) continue;
      if (sector === nextSector) return nextSector;
      throw new Error("The mouse did not save the change, so its old settings were put back. Try again.");
    }
    throw new Error("The change failed, and it is not certain that the old settings are back. Reconnect the USB cable and check the mouse.");
  }

  private async tryWriteFlashSector(sectorAddress: number, sector: Uint8Array): Promise<boolean> {
    try {
      await this.writeFlashSector(sectorAddress, sector);
      return bytesEqual(await this.readFlashRange(sectorAddress, AOC_GM210_FLASH_SECTOR_SIZE), sector);
    } catch {
      return false;
    }
  }

  private async writeFlashSector(sectorAddress: number, sector: Uint8Array): Promise<void> {
    await this.exchange(aocGm210EncodeFlashErase(sectorAddress, this.encodeOptions));
    const fifoChunk = this.viaDongle
      ? AOC_GM210_FLASH_RECEIVER_FIFO_CHUNK
      : AOC_GM210_FLASH_WIRED_FIFO_CHUNK;
    for (let offset = 0; offset < AOC_GM210_FLASH_SECTOR_SIZE; offset += fifoChunk) {
      const chunk = sector.subarray(
        offset,
        Math.min(AOC_GM210_FLASH_SECTOR_SIZE, offset + fifoChunk),
      );
      await this.exchange(aocGm210EncodeFlashFifo(offset, chunk, this.encodeOptions));
    }
    await this.exchange(aocGm210EncodeFlashCommit(sectorAddress, sector, this.encodeOptions));
    await this.exchange(aocGm210EncodeReloadFlash(this.encodeOptions));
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
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const payload = await this.exchangeOnce(request, REPLY_TIMEOUT_MS, matches);
      if (payload) return payload;
    }
    throw this.noAnswerError();
  }

  private async exchangeOnce(
    request: Uint8Array<ArrayBuffer>,
    timeoutMs: number,
    matches?: (payload: Uint8Array) => boolean,
  ): Promise<Uint8Array | null> {
    const expectedOpcode = request[0]!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reply = new Promise<Uint8Array | null>((resolve) => {
      this.waiter = { expectedOpcode, matches, resolve };
      timer = setTimeout(() => {
        if (this.waiter?.expectedOpcode === expectedOpcode) this.waiter = null;
        resolve(null);
      }, timeoutMs);
    });
    try {
      await this.device.sendReport(AOC_GM210_REPORT_ID, request);
      return await reply;
    } finally {
      clearTimeout(timer);
      if (this.waiter?.expectedOpcode === expectedOpcode) this.waiter = null;
    }
  }

  private noAnswerError(): Error {
    return new Error(
      this.viaDongle
        ? "The AOC GM210 did not answer. Move the mouse to wake it and try again."
        : "The AOC GM210 did not answer. Check the USB connection and try again.",
    );
  }
}
