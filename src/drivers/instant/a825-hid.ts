import type { MouseLighting, MouseStatus } from "../mouse-types.ts";
import {
  decodeInstantConfig,
  decodeInstantDpiStageColors,
  decodeInstantDpiStages,
  decodeInstantLighting,
  decodeInstantPollingRate,
  decodeInstantStatus,
  encodeInstantDpiStageColor,
  encodeInstantLighting,
  encodeInstantPollingRate,
  instantDpiCode,
  INSTANT_BRIGHTNESS_LEVELS,
  INSTANT_LIGHTING_MODES,
  INSTANT_SPEEDS,
  instantBlockReadByteFrame,
  instantBlockReadFrames,
  instantBlockWriteFrames,
  instantFrame,
  instantModeFrames,
  INSTANT_BLOCK,
  INSTANT_COMMAND,
  INSTANT_CONFIG_LENGTH,
  INSTANT_DPI_GEARS,
  INSTANT_FRAME_LENGTH,
  INSTANT_MAX_DPI_STAGES,
  INSTANT_POLLING_RATES,
  INSTANT_PRODUCT_IDS,
  INSTANT_REPORT_ID,
  INSTANT_SETTINGS_ADDR,
  INSTANT_STATUS_LENGTH,
  INSTANT_USAGE,
  INSTANT_USAGE_PAGE,
  INSTANT_VENDOR_ID,
  instantDpiFrames,
  type InstantConfigImage,
  type InstantLightingModeName,
} from "@openmouse/protocol/instant";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasConfigCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some(
    (collection) =>
      (collection.usagePage === INSTANT_USAGE_PAGE &&
        collection.usage === INSTANT_USAGE &&
        collection.featureReports.some(
          (report) => report.reportId === INSTANT_REPORT_ID,
        )) ||
      hasConfigCollection(collection.children),
  );
}

function statusBytes(view: DataView, reportId: number): Uint8Array {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  // The A825 reports are fixed-size: a numbered reply is 8 bytes for a command
  // and 32 for the status block. A reply of 7 or 31 bytes has no report ID, so
  // do not guess from the first byte (a stored value may itself be 0x07).
  const numbered =
    bytes.length === INSTANT_FRAME_LENGTH || bytes.length === INSTANT_STATUS_LENGTH;
  if (numbered) {
    if (bytes[0] !== reportId) {
      throw new Error(`Unexpected A825 report ID: ${bytes[0]}`);
    }
    return bytes.slice(1);
  }
  return bytes.slice();
}

/**
 * Instant A825 control client (Sades Kaze, EvoFox Phantom Air, Kreo Harpy).
 *
 * Reads the 32-byte status block and configuration image, and supports
 * DPI stages, DPI stage colors, polling rate, lighting, and onboard profiles.
 */
export class InstantA825HidClient {
  readonly device: HIDDevice;
  private config: InstantConfigImage | null = null;
  private status: Uint8Array | null = null;
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;
  private opening: Promise<void> | null = null;
  private closing: Promise<void> | null = null;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    return (
      device.vendorId === INSTANT_VENDOR_ID &&
      INSTANT_PRODUCT_IDS.has(device.productId) &&
      hasConfigCollection(device.collections)
    );
  }

  getDpiOptions(): number[] {
    return [...INSTANT_DPI_GEARS];
  }

  getPollingRateOptions(): number[] {
    return [...INSTANT_POLLING_RATES];
  }

  async open(): Promise<void> {
    if (!InstantA825HidClient.isSupported(this.device)) {
      throw new Error("Unsupported A825 HID interface");
    }
    if (this.closing) await this.closing;
    if (this.opening) return this.opening;
    if (this.device.opened) return;
    const generation = this.generation;
    const task = (async () => {
      await this.device.open();
      if (generation !== this.generation) {
        if (this.device.opened) await this.device.close();
        throw new Error("A825 disconnected while opening");
      }
    })();
    this.opening = task;
    try {
      await task;
    } finally {
      if (this.opening === task) this.opening = null;
    }
  }

  async close(): Promise<void> {
    this.generation += 1;
    this.config = null;
    this.status = null;
    this.queue = Promise.resolve();
    const task = (async () => {
      await this.opening?.catch(() => undefined);
      if (this.device.opened) await this.device.close();
    })();
    this.closing = task;
    try {
      await task;
    } finally {
      if (this.closing === task) this.closing = null;
    }
  }

  /** Raw 32-byte status report, including report ID 7. */
  getRawStatusReport(): Uint8Array | null {
    return this.status?.slice() ?? null;
  }

  /** Cached 0x0000-0x02FF configuration image, or null before it is read. */
  getConfigImage(): InstantConfigImage | null {
    return this.config
      ? {
          ...this.config,
          bytes: this.config.bytes.slice(),
        }
      : null;
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const generation = this.generation;
    const task = this.queue.then(() => {
      if (generation !== this.generation) {
        throw new Error("A825 disconnected before queued transfer");
      }
      return action();
    });
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private async send(frame: Uint8Array): Promise<void> {
    await this.device.sendFeatureReport(
      INSTANT_REPORT_ID,
      frame.slice(1).buffer,
    );
  }

  private async readStatusReport(): Promise<Uint8Array> {
    const view = await this.device.receiveFeatureReport(INSTANT_REPORT_ID);
    return statusBytes(view, INSTANT_REPORT_ID);
  }

  /** Read one byte from the configuration image, using the vendor read path. */
  private async readByte(address: number): Promise<number> {
    const setup = instantBlockReadFrames(address, 1);
    for (const frame of setup) await this.send(frame);
    await this.send(instantBlockReadByteFrame(address, 0, 1));
    const closeWindow = instantFrame(INSTANT_COMMAND.block, [
      INSTANT_BLOCK.commit,
      0,
      address & 0xff,
      (address >>> 8) & 0xff,
      0,
      0,
    ]);
    let report: Uint8Array;
    try {
      report = await this.readStatusReport();
    } catch (error) {
      // The read window is open even when the reply is lost. Try to close it,
      // but keep the original failure.
      await this.send(closeWindow).catch(() => undefined);
      throw error;
    }
    // The vendor closes the read window after every byte.
    await this.send(closeWindow);
    const full = new Uint8Array(report.length + 1);
    full[0] = INSTANT_REPORT_ID;
    full.set(report, 1);
    const value = full.length > 1 ? full[1] : null;
    if (value == null) throw new Error("A825 config read returned no data");
    return value;
  }

  /** Read `length` consecutive bytes starting at `address`. */
  private async readRange(
    address: number,
    length: number,
    checkAlive?: (phase: string) => void,
  ): Promise<Uint8Array> {
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      checkAlive?.("during config read");
      bytes[i] = await this.readByte(address + i);
    }
    return bytes;
  }

  private async writeBlock(
    address: number,
    data: readonly number[],
    checkAlive: (phase: string) => void,
  ): Promise<void> {
    const frames = instantBlockWriteFrames(address, data);
    // All frames except final commit, then 12 ms before commit (per vendor app).
    for (let i = 0; i < frames.length - 1; i += 1) {
      checkAlive("during block write");
      await this.send(frames[i]!);
    }
    await sleep(12);
    checkAlive("before block commit");
    await this.send(frames[frames.length - 1]!);
  }

  private async runWithDevice<T>(
    action: (checkAlive: (phase: string) => void) => Promise<T>,
  ): Promise<T> {
    return this.serialize(async () => {
      const generation = this.generation;
      const checkAlive = (phase: string) => {
        if (generation !== this.generation) {
          throw new Error(`A825 disconnected ${phase}`);
        }
      };
      await this.open();
      checkAlive("while opening");
      return action(checkAlive);
    });
  }

  private async commitSaveMode(checkAlive: (phase: string) => void): Promise<void> {
    for (const frame of instantModeFrames(true)) await this.send(frame);
    await sleep(5);
    checkAlive("during save mode");
    for (const frame of instantModeFrames(false)) await this.send(frame);
    await sleep(50);
    checkAlive("after save mode");
  }

  /**
   * Read the stored configuration image. A full read is 0x1000 one-byte
   * transfers; read a small range when only a few bytes matter.
   */
  async readConfigImage(length = INSTANT_CONFIG_LENGTH): Promise<InstantConfigImage> {
    if (!Number.isInteger(length) || length < 1 || length > INSTANT_CONFIG_LENGTH) {
      throw new RangeError(`Invalid A825 config length: ${length}`);
    }
    return this.serialize(async () => {
      const generation = this.generation;
      await this.open();
      if (generation !== this.generation) {
        throw new Error("A825 disconnected while opening");
      }
      const bytes = await this.readRange(0, length, () => {
        if (generation !== this.generation) {
          throw new Error("A825 disconnected during the configuration read");
        }
      });
      if (generation !== this.generation) {
        throw new Error("A825 disconnected during the configuration read");
      }
      const image = decodeInstantConfig(bytes);
      if (length === INSTANT_CONFIG_LENGTH) this.config = image;
      return {
        bytes: image.bytes.slice(),
        lightingDirectionByte: image.lightingDirectionByte,
      };
    });
  }

  async readStatus(): Promise<MouseStatus> {
    return this.serialize(async () => {
      const generation = this.generation;
      await this.open();
      if (generation !== this.generation) {
        throw new Error("A825 disconnected while opening");
      }
      const report = await this.readStatusReport();
      if (generation !== this.generation) {
        throw new Error("A825 disconnected during the status read");
      }
      this.status = new Uint8Array(report.length + 1);
      this.status[0] = INSTANT_REPORT_ID;
      this.status.set(report, 1);
      const decoded = decodeInstantStatus(this.status);

      const settings = await this.readRange(
        INSTANT_SETTINGS_ADDR.rangeStart,
        INSTANT_SETTINGS_ADDR.rangeLength,
        () => {
          if (generation !== this.generation) {
            throw new Error("A825 disconnected during the settings read");
          }
        },
      );
      if (generation !== this.generation) {
        throw new Error("A825 disconnected during the settings read");
      }
      const dpiInfo = decodeInstantDpiStages(
        settings,
        INSTANT_SETTINGS_ADDR.rangeStart,
      );
      const pollingCode =
        settings[
          INSTANT_SETTINGS_ADDR.pollingRate - INSTANT_SETTINGS_ADDR.rangeStart
        ]!;
      const pollingRateHz = decodeInstantPollingRate(pollingCode) ?? 0;
      const dpiStages = dpiInfo
        ? dpiInfo.stages.slice(0, dpiInfo.enabledCount)
        : undefined;
      const allColors = decodeInstantDpiStageColors(
        settings,
        INSTANT_SETTINGS_ADDR.rangeStart,
      );
      const dpiStageColors =
        allColors && dpiStages ? allColors.slice(0, dpiStages.length) : undefined;
      const activeDpiStage = dpiInfo?.activeStage;
      const dpi =
        dpiStages && activeDpiStage !== undefined
          ? (dpiStages[activeDpiStage] ?? 0)
          : 0;

      const lightInfo = decodeInstantLighting(
        settings,
        INSTANT_SETTINGS_ADDR.rangeStart,
      );
      const lighting: MouseLighting | undefined = lightInfo
        ? {
            zone: "Logo",
            modes: Object.keys(INSTANT_LIGHTING_MODES) as InstantLightingModeName[],
            mode: lightInfo.mode,
            color: null,
            color2: null,
            colorModes: [],
            dualColorModes: [],
            reactiveModes: ["Breathing single", "Breathing Loop", "Neon", "Wave"],
            speeds: [...INSTANT_SPEEDS],
            speed: lightInfo.speed,
            brightness: lightInfo.brightness,
            brightnessLevels: [...INSTANT_BRIGHTNESS_LEVELS],
            brightnessModes: ["Breathing single", "Breathing Loop", "Static DPI", "Neon", "Wave"],
          }
        : undefined;

      const activeProfile =
        ((settings[INSTANT_SETTINGS_ADDR.profile - INSTANT_SETTINGS_ADDR.rangeStart]! >> 5) & 0x03) + 1;

      return {
        brand: "Sades",
        name: this.device.productName || "Sades Kaze",
        ui: {
          family: "sades-a825",
          settingsReady: true,
          valuesVerified: true,
          pollingReadOnly: false,
          hideProcessingCard: true,
          hideSignalCard: true,
          hideSleepCard: true,
          defaultDisplayName: "Sades Kaze",
          dpiStageEditor: {
            maxStages: INSTANT_MAX_DPI_STAGES,
            countEditable: true,
            minDpi: INSTANT_DPI_GEARS[0]!,
            maxDpi: INSTANT_DPI_GEARS[INSTANT_DPI_GEARS.length - 1]!,
            stepDpi: 200,
            dpiValues: INSTANT_DPI_GEARS,
          },
        },
        batteryPercent: null,
        batteryState: "Unknown",
        dpi,
        dpiStages,
        dpiStageColors,
        activeDpiStage,
        pollingRateHz,
        supportedPollingRates: [...INSTANT_POLLING_RATES],
        lighting,
        activeProfile,
        profileCount: 4,
        connectionType: "Wired",
        connectionDetail: "USB",
        liftOffDistance: null,
        firmware:
          decoded?.magicOk
            ? [`Build 0x${decoded.firmware.toString(16).padStart(4, "0")}`]
            : [],
      };
    });
  }

  async setPollingRate(hz: number): Promise<number> {
    const code = encodeInstantPollingRate(hz);
    return this.runWithDevice(async (checkAlive) => {
      this.config = null;
      await this.writeBlock(INSTANT_SETTINGS_ADDR.pollingRate, [code], checkAlive);
      await this.commitSaveMode(checkAlive);
      const readBack = await this.readByte(INSTANT_SETTINGS_ADDR.pollingRate);
      checkAlive("during polling rate verification");
      if (readBack !== code) {
        throw new Error(`A825 polling rate write failed: expected 0x${code.toString(16)}, got 0x${readBack.toString(16)}`);
      }
      return hz;
    });
  }

  private async writeStageDpi(
    resolveStage: (activeStage: number) => number,
    dpi: number,
  ): Promise<number> {
    if (instantDpiCode(dpi) == null) {
      throw new RangeError(`Unsupported A825 DPI: ${dpi}`);
    }
    return this.runWithDevice(async (checkAlive) => {
      this.config = null;
      const dpiRangeLen =
        INSTANT_SETTINGS_ADDR.dpiStageEnable - INSTANT_SETTINGS_ADDR.dpiHighBits + 1;
      const settings = await this.readRange(
        INSTANT_SETTINGS_ADDR.dpiHighBits,
        dpiRangeLen,
        checkAlive,
      );
      checkAlive("during DPI read");
      const current = decodeInstantDpiStages(
        settings,
        INSTANT_SETTINGS_ADDR.dpiHighBits,
      );
      if (!current) {
        throw new Error("Failed to decode current A825 DPI stages");
      }
      const targetStage = resolveStage(current.activeStage);
      const code = instantDpiCode(dpi);
      if (code == null) {
        throw new RangeError(`Unsupported A825 DPI: ${dpi}`);
      }
      // Update only the target slot's bit in 0x0013 and nibble in 0x0015..0x0017,
      // preserving upper bits (0xC0) and any unknown codes in other slots.
      const prevHigh = settings[0]!;
      const nextHigh = ((code >>> 4) & 1)
        ? prevHigh | (1 << targetStage)
        : prevHigh & ~(1 << targetStage);
      const lowOffset =
        INSTANT_SETTINGS_ADDR.dpiStagesLow - INSTANT_SETTINGS_ADDR.dpiHighBits;
      const nextLow: [number, number, number] = [
        settings[lowOffset]!,
        settings[lowOffset + 1]!,
        settings[lowOffset + 2]!,
      ];
      const byteIdx = targetStage >> 1;
      const nibble = code & 0x0f;
      nextLow[byteIdx] = targetStage % 2 === 0
        ? (nextLow[byteIdx]! & 0x0f) | (nibble << 4)
        : (nextLow[byteIdx]! & 0xf0) | nibble;

      await this.writeBlock(INSTANT_SETTINGS_ADDR.dpiHighBits, [nextHigh], checkAlive);
      await this.writeBlock(INSTANT_SETTINGS_ADDR.dpiStagesLow, nextLow, checkAlive);
      await this.commitSaveMode(checkAlive);
      const verified = decodeInstantDpiStages(
        await this.readRange(INSTANT_SETTINGS_ADDR.dpiHighBits, dpiRangeLen, checkAlive),
        INSTANT_SETTINGS_ADDR.dpiHighBits,
      );
      checkAlive("during DPI verification");
      if (!verified || verified.stages[targetStage] !== dpi) {
        throw new Error(`A825 DPI stage ${targetStage} write failed to verify`);
      }
      return dpi;
    });
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    if (!Number.isInteger(stage) || stage < 0 || stage >= INSTANT_MAX_DPI_STAGES) {
      throw new RangeError(`Invalid A825 DPI stage: ${stage}`);
    }
    return this.writeStageDpi(() => stage, dpi);
  }

  async setDpi(dpi: number): Promise<number> {
    return this.writeStageDpi((activeStage) => activeStage, dpi);
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    if (!Number.isInteger(stage) || stage < 0 || stage >= INSTANT_MAX_DPI_STAGES) {
      throw new RangeError(`Invalid A825 DPI stage: ${stage}`);
    }
    return this.runWithDevice(async (checkAlive) => {
      this.config = null;
      const dpiRangeLen =
        INSTANT_SETTINGS_ADDR.dpiStageEnable - INSTANT_SETTINGS_ADDR.dpiHighBits + 1;
      const settings = await this.readRange(
        INSTANT_SETTINGS_ADDR.dpiHighBits,
        dpiRangeLen,
        checkAlive,
      );
      const decoded = decodeInstantDpiStages(settings, INSTANT_SETTINGS_ADDR.dpiHighBits);
      if (!decoded) {
        throw new Error("Failed to decode current A825 DPI stages");
      }
      if (stage >= decoded.enabledCount) {
        throw new RangeError(
          `A825 DPI stage ${stage} is disabled (enabled count: ${decoded.enabledCount})`,
        );
      }
      const prev = settings[INSTANT_SETTINGS_ADDR.activeDpiStage - INSTANT_SETTINGS_ADDR.dpiHighBits]!;
      checkAlive("during active DPI stage read");
      const next = (prev & ~0x07) | stage;
      await this.writeBlock(INSTANT_SETTINGS_ADDR.activeDpiStage, [next], checkAlive);
      await this.commitSaveMode(checkAlive);
      const readBack = await this.readByte(INSTANT_SETTINGS_ADDR.activeDpiStage);
      checkAlive("during active DPI stage verification");
      if ((readBack & 0x07) !== stage) {
        throw new Error(`A825 active DPI stage write failed: got ${readBack & 0x07}`);
      }
      return stage;
    });
  }

  async setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > INSTANT_MAX_DPI_STAGES) {
      throw new RangeError(`Invalid A825 DPI stage count: ${count}`);
    }
    return this.runWithDevice(async (checkAlive) => {
      this.config = null;
      const mask = (1 << count) - 1;
      const prevActive = await this.readByte(INSTANT_SETTINGS_ADDR.activeDpiStage);
      const prevMask = await this.readByte(INSTANT_SETTINGS_ADDR.dpiStageEnable);
      checkAlive("during DPI stage count read");
      const activeStage = prevActive & 0x07;
      const clampedStage = activeStage >= count ? count - 1 : activeStage;
      if (clampedStage !== activeStage) {
        await this.writeBlock(
          INSTANT_SETTINGS_ADDR.activeDpiStage,
          [(prevActive & ~0x07) | clampedStage],
          checkAlive,
        );
      }
      await this.writeBlock(
        INSTANT_SETTINGS_ADDR.dpiStageEnable,
        [(prevMask & ~0x3f) | mask],
        checkAlive,
      );
      await this.commitSaveMode(checkAlive);
      const readMask = await this.readByte(INSTANT_SETTINGS_ADDR.dpiStageEnable);
      const readActive = await this.readByte(INSTANT_SETTINGS_ADDR.activeDpiStage);
      checkAlive("during DPI stage count verification");
      if ((readMask & 0x3f) !== mask) {
        throw new Error(`A825 DPI stage count write failed: got 0x${readMask.toString(16)}`);
      }
      if ((readActive & 0x07) !== clampedStage) {
        throw new Error(`A825 active stage clamp failed: got ${readActive & 0x07}`);
      }
      return count;
    });
  }

  async setDpiStageColor(stage: number, color: string): Promise<string> {
    if (!Number.isInteger(stage) || stage < 0 || stage >= INSTANT_MAX_DPI_STAGES) {
      throw new RangeError(`Invalid A825 DPI stage: ${stage}`);
    }
    encodeInstantDpiStageColor([0, 0, 0], color);
    return this.runWithDevice(async (checkAlive) => {
      this.config = null;
      const addr = INSTANT_SETTINGS_ADDR.stageColors + stage * 3;
      const prev = await this.readRange(addr, 3, checkAlive);
      checkAlive("during DPI stage color read");
      const next = encodeInstantDpiStageColor([prev[0]!, prev[1]!, prev[2]!], color);
      await this.writeBlock(addr, next, checkAlive);
      await this.commitSaveMode(checkAlive);
      const readBack = await this.readRange(addr, 3, checkAlive);
      checkAlive("during DPI stage color verification");
      if (readBack[0] !== next[0] || readBack[1] !== next[1] || readBack[2] !== next[2]) {
        throw new Error(`A825 DPI stage ${stage} color write failed to verify`);
      }
      return color;
    });
  }

  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    const mode = lighting.mode as InstantLightingModeName | null;
    if (!mode || !Object.hasOwn(INSTANT_LIGHTING_MODES, mode)) {
      throw new RangeError(`Unsupported A825 lighting mode: ${lighting.mode}`);
    }
    return this.runWithDevice(async (checkAlive) => {
      this.config = null;
      const prevEnable = await this.readByte(INSTANT_SETTINGS_ADDR.lightingEnable);
      const prevBright = await this.readByte(INSTANT_SETTINGS_ADDR.lightingBrightness);
      checkAlive("during lighting read");
      const encoded = encodeInstantLighting({
        mode,
        speed: lighting.speed ?? 3,
        brightness: lighting.brightness ?? 100,
        prevEnableByte: prevEnable,
        prevBrightnessByte: prevBright,
      });
      await this.writeBlock(INSTANT_SETTINGS_ADDR.lightingMode, [encoded.modeByte], checkAlive);
      await this.writeBlock(INSTANT_SETTINGS_ADDR.lightingEnable, [encoded.enableByte], checkAlive);
      await this.writeBlock(INSTANT_SETTINGS_ADDR.lightingBrightness, [encoded.brightnessByte], checkAlive);
      checkAlive("before live lighting frame");
      await this.send(encoded.liveFrame);
      await this.commitSaveMode(checkAlive);
      const readMode = await this.readByte(INSTANT_SETTINGS_ADDR.lightingMode);
      const readEnable = await this.readByte(INSTANT_SETTINGS_ADDR.lightingEnable);
      const readBright = await this.readByte(INSTANT_SETTINGS_ADDR.lightingBrightness);
      checkAlive("during lighting verification");
      if (
        readMode !== encoded.modeByte ||
        readEnable !== encoded.enableByte ||
        readBright !== encoded.brightnessByte
      ) {
        throw new Error("A825 lighting write failed to verify");
      }
      return lighting;
    });
  }

  async setProfile(profile: number): Promise<number> {
    if (!Number.isInteger(profile) || profile < 1 || profile > 4) {
      throw new RangeError(`Invalid A825 profile: ${profile}`);
    }
    const zeroBased = profile - 1;
    return this.runWithDevice(async (checkAlive) => {
      this.config = null;
      const prev = await this.readByte(INSTANT_SETTINGS_ADDR.profile);
      checkAlive("during profile read");
      const next = (prev & ~0x60) | ((zeroBased & 0x03) << 5);
      await this.writeBlock(INSTANT_SETTINGS_ADDR.profile, [next], checkAlive);
      await this.commitSaveMode(checkAlive);
      const readBack = await this.readByte(INSTANT_SETTINGS_ADDR.profile);
      checkAlive("during profile verification");
      if (((readBack >> 5) & 0x03) !== zeroBased) {
        throw new Error(`A825 profile write failed: got ${((readBack >> 5) & 0x03) + 1}`);
      }
      return profile;
    });
  }

  /**
   * Send the vendor's live DPI command. Kept for protocol tooling; the panel
   * does not expose it because this firmware gives no read-back for the value.
   */
  async setLiveDpi(dpi: number, mode = 0): Promise<number> {
    return this.runWithDevice(async (checkAlive) => {
      this.config = null;
      for (const frame of instantDpiFrames(dpi, mode)) {
        await this.send(frame);
        checkAlive("during live DPI write");
      }
      return dpi;
    });
  }
}
