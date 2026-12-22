import {
  bitmouseAddressDataRequest,
  bitmouseDecodeCidMid,
  bitmouseDecodeConfig,
  bitmouseDecodeDpiBlock,
  bitmouseDecodeReply,
  bitmouseDecodeSensorMode,
  bitmouseDecodeLiftOffLevel,
  bitmouseLiftOffMillimetres,
  bitmouseDecodeVersion,
  bitmouseDpiBlockAddresses,
  bitmouseDpiIsOnGrid,
  bitmouseDpiOptions,
  bitmouseEnabledStages,
  bitmouseEncodePollingRate,
  bitmouseEncodeSensorMode,
  bitmouseEncodeRequest,
  bitmouseSetDpiRequest,
  bitmouseSetFarDistanceRequest,
  bitmouseSetFlagRequest,
  bitmouseSetLiftOffRequest,
  bitmouseSetSensorModeRequest,
  bitmouseSetSleepRequest,
  BITMOUSE_ADDRESS,
  BITMOUSE_ADDRESS_DATA_OFFSET,
  BITMOUSE_COMMAND,
  BITMOUSE_DPI_BLOCK_CHUNK,
  BITMOUSE_DPI_RANGES,
  BITMOUSE_LENGTHS,
  BITMOUSE_DEFAULT_LIFT_OFF,
  BITMOUSE_POLLING_RATES,
  BITMOUSE_PRODUCTS,
  BITMOUSE_REPORT_ID,
  BITMOUSE_TARGET,
  BITMOUSE_USAGE,
  BITMOUSE_USAGE_PAGE,
  bitmouseProductForCidMid,
  type BitmouseConfig,
  type BitmouseDpiBlock,
  type BitmouseProduct,
  type BitmouseReply,
  type BitmouseRequest,
} from "@openmouse/protocol/bitmouse";
import type { MouseStatus } from "../mouse-types.ts";
import { atkDeviceForHid } from "./device-catalog.generated.ts";
import { VENDOR_ID } from "../vendors.ts";

/**
 * Driver for ATK's BITMOUSE configuration channel — the protocol the current
 * ATK HUB speaks to the ZERO family. See bitmouse/index.ts for the framing.
 *
 * The older ATK mice in atk/hid.ts use a different channel entirely (16-byte
 * EEPROM commands on usage page 0xff02), so the two drivers never contend for
 * the same collection.
 *
 * Only the products verified on hardware are claimed here. The vendor software
 * drives many more models over this same protocol; adding one is a product-table
 * entry plus a hardware check.
 */

const REPLY_TIMEOUT_MS = 700;
const WRITE_SETTLE_MS = 120;

/**
 * Debounce is written as a raw byte with no documented ceiling; 15 ms matches
 * the rest of the ATK range. Only 4 and 8 ms have been exercised on hardware.
 */
const DEBOUNCE_MAX_MS = 15;
const SLEEP_SECONDS: readonly number[] = [30, 60, 120, 300, 600, 1800];
const SLEEP_MIN_SECONDS = 30;
const SLEEP_MAX_SECONDS = 0xffff;

type LiftOffDistance = NonNullable<MouseStatus["liftOffDistance"]>;

/**
 * MouseStatus carries Low, Medium and High, so a model's lift-off stops take
 * those names in order: two stops are Low and High, three add Medium. A slider
 * (the ATK ZERO's 1 to 11 register, 0.7 mm to 1.7 mm in tenths) reports a level
 * the vendor app left between stops by the stop it is nearest.
 */
function liftOffName(stopIndex: number, stopCount: number): LiftOffDistance {
  if (stopIndex === 0) return "Low";
  return stopIndex === stopCount - 1 ? "High" : "Medium";
}

export class AtkBitmouseHidClient {
  readonly canDisableSleep = false;
  readonly device: HIDDevice;

  private queue: Promise<unknown> = Promise.resolve();
  private lastStatus: MouseStatus | null = null;
  private dpiBlock: BitmouseDpiBlock | null = null;
  private pairedProduct: BitmouseProduct | null = null;
  private pairedResolved = false;
  private identityConfirmed = false;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== VENDOR_ID.atk) return false;
    if (!BITMOUSE_PRODUCTS.has(device.productId)) return false;
    return device.collections.some((collection) => hasConfigChannel(collection));
  }

  private get product(): BitmouseProduct | null {
    return BITMOUSE_PRODUCTS.get(this.device.productId) ?? null;
  }

  private get activeProduct(): BitmouseProduct | null {
    return this.pairedProduct ?? this.product;
  }

  private get features() {
    const pid = this.activeProduct?.catalogProductId;
    return pid === undefined ? undefined : atkDeviceForHid(this.device.vendorId, pid, this.activeProduct?.cidMid)?.features;
  }

  /** A receiver relays configuration to the mouse on target 1. */
  private get target(): number {
    return this.product?.receiver ? BITMOUSE_TARGET.mouseBehindReceiver : BITMOUSE_TARGET.device;
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    this.lastStatus = null;
    this.dpiBlock = null;
    this.pairedProduct = null;
    this.pairedResolved = false;
    this.identityConfirmed = false;
    if (this.device.opened) await this.device.close();
  }

  /** The protocol has a change-notification report, but it is not decoded yet. */
  async startNotifications(): Promise<boolean> {
    return false;
  }

  deviceBrand(): "ATK" | "VXE" {
    return this.activeProduct?.brand ?? "ATK";
  }

  displayName(): string {
    return this.activeProduct?.name ?? this.device.productName?.trim() ?? "ATK";
  }

  isWireless(): boolean {
    return this.product?.receiver ?? false;
  }

  maxDpi(): number {
    return BITMOUSE_DPI_RANGES[this.activeProduct?.sensor ?? "PAW3950Ultra"].max;
  }

  getSleepOptions(): readonly number[] {
    return SLEEP_SECONDS;
  }

  getDebounceMaxMs(): number {
    return DEBOUNCE_MAX_MS;
  }

  getDebounceOptions(): number[] {
    const min = this.features?.noZeroKeyDebounce ? 1 : 0;
    return Array.from({ length: DEBOUNCE_MAX_MS - min + 1 }, (_, i) => min + i);
  }

  getSupportedPollingRates(): number[] {
    // A receiver caps the rate of whichever mouse is paired behind it.
    const max = Math.min(this.activeProduct?.maxPollingHz ?? Infinity, this.product?.maxPollingHz ?? Infinity);
    return BITMOUSE_POLLING_RATES.map(([, hertz]) => hertz)
      .filter((hertz) => hertz <= max)
      .sort((left, right) => left - right);
  }

  getDpiOptions(): number[] {
    return bitmouseDpiOptions(BITMOUSE_DPI_RANGES[this.activeProduct?.sensor ?? "PAW3950Ultra"]);
  }

  async readStatus(live = false): Promise<MouseStatus> {
    await this.open();
    await this.checkPairedMouse();
    if (this.product?.receiver && !this.product.pairedMice && !this.pairedResolved) {
      this.pairedResolved = true;
      const cidMid = await this.readReceiverCidMid();
      if (cidMid) {
        this.pairedProduct = bitmouseProductForCidMid(cidMid) ?? null;
      }
    }
    const config = await this.readConfig();
    const battery = await this.readByte(BITMOUSE_COMMAND.getBatteryLevel, BITMOUSE_LENGTHS.getBatteryLevel);
    const charging = await this.readByte(
      BITMOUSE_COMMAND.getBatteryChargingStatus,
      BITMOUSE_LENGTHS.getBatteryChargingStatus,
    );

    // The DPI table costs seven exchanges, so a live refresh reuses the last one.
    if (!live || !this.dpiBlock) this.dpiBlock = await this.readDpiBlock();
    const dpi = this.activeStage();

    if (live && this.lastStatus) {
      return this.lastStatus = {
        ...this.lastStatus,
        batteryPercent: battery,
        batteryState: charging === 1 ? "Charging" : "Discharging",
        pollingRateHz: config?.pollingRateHz ?? this.lastStatus.pollingRateHz,
        dpi: dpi ?? this.lastStatus.dpi,
      };
    }

    const sensorMode = bitmouseDecodeSensorMode(
      await this.readAddressByte(BITMOUSE_ADDRESS.sensorModel) ?? -1,
    );
    const longRangeByte = this.features?.noFarDistance ? null : await this.readAddressByte(BITMOUSE_ADDRESS.farDistance);
    const longRange = longRangeByte === null ? null : longRangeByte === 1;

    // The shared NearLink receiver's own link flag (target 0): non-zero while a mouse is linked. The
    // receiver reports no RF identifier and no pairing countdown, and its pair-status
    // byte is not a pairing-in-progress flag, so only the flag is passed on.
    const link = this.product?.pairedMice
      ? await this.readByte(
        BITMOUSE_COMMAND.getDongleConnectStatus,
        BITMOUSE_LENGTHS.getDongleConnectStatus,
        BITMOUSE_TARGET.device,
      )
      : null;

    const usable = this.dpiBlock ? bitmouseEnabledStages(this.dpiBlock) : [];
    const stages = usable.map((stage) => stage.x);
    const activeStage = this.dpiBlock && this.dpiBlock.currentIndex < usable.length
      ? this.dpiBlock.currentIndex
      : undefined;
    return this.lastStatus = {
      brand: this.deviceBrand(),
      atkCatalogFeatures: this.features,
      ...(link === null
        ? {}
        : { atkReceiver: { online: link !== 0, status: link, rfId: null, pairingStatus: null, pairingSecondsRemaining: null } }),
      name: this.displayName(),
      ui: {
        family: "atk-bitmouse",
        // A read-only model shows what the mouse reports and hides the settings grid.
        ...(this.activeProduct?.readOnly ? { settingsReady: false, valuesVerified: true } : {}),
        hideUnsupportedPollingRates: true,
        showAdvancedSection: true,
        forceShowBattery: battery !== null,
        dpiStageEditor: stages.length
          ? {
            maxStages: usable.length,
            countEditable: false,
            minDpi: BITMOUSE_DPI_RANGES[this.activeProduct?.sensor ?? "PAW3950Ultra"].min,
            maxDpi: this.maxDpi(),
            stepDpi: BITMOUSE_DPI_RANGES[this.activeProduct?.sensor ?? "PAW3950Ultra"].segments[0].step,
          }
          : undefined,
      },
      batteryPercent: battery,
      batteryState: charging === 1 ? "Charging" : "Discharging",
      dpi: dpi ?? 0,
      supportsSeparateDpiAxes: false,
      dpiStages: stages.length ? stages : undefined,
      activeDpiStage: activeStage,
      pollingRateHz: config?.pollingRateHz ?? 0,
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: config ? config.profile + (this.activeProduct?.profiles ? 1 : 0) : null,
      ...(this.activeProduct?.profiles ? { profileCount: this.activeProduct.profiles } : {}),
      connectionType: this.isWireless() ? "Wireless" : "Wired",
      connectionDetail: this.isWireless() ? (this.features?.isNearlink ? "NearLink receiver" : "2.4 GHz receiver") : "Wired USB",
      motionSync: config?.motionSync ?? null,
      rippleControl: config?.rippleControl ?? null,
      debounceMs: config?.debounceMs ?? null,
      sleepTimeout: config?.sleepSeconds || null,
      // The vendor names this "straight line correction"; it is angle snapping.
      angleSnapping: config?.linearCorrection ?? null,
      sensorMode,
      sensorModeEditable: sensorMode !== null,
      longRangeMode: longRange,
      liftOffDistance: this.decodeLiftOff(config),
      supportedLiftOffDistances: this.liftOffLevels().map(([, name]) => name),
      liftOffScale: this.liftOffScale(config),
      firmware: await this.readFirmware(),
    };
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    const code = bitmouseEncodePollingRate(pollingRateHz);
    if (code === null || !this.getSupportedPollingRates().includes(pollingRateHz)) {
      throw new Error(`This mouse does not support ${pollingRateHz} Hz.`);
    }
    await this.write(bitmouseSetFlagRequest(
      BITMOUSE_COMMAND.setReportRate,
      BITMOUSE_LENGTHS.setReportRate,
      code,
    ));
    const confirmed = (await this.readConfig())?.pollingRateHz;
    if (confirmed !== pollingRateHz) {
      throw new Error(`The mouse kept ${confirmed ?? "an unknown rate"} instead of ${pollingRateHz} Hz.`);
    }
    this.patch({ pollingRateHz });
    return pollingRateHz;
  }

  /** Writes the stage the mouse is currently on. */
  async setDpi(dpi: number): Promise<number> {
    if (!this.dpiBlock) this.dpiBlock = await this.readDpiBlock();
    return await this.writeStage(this.dpiBlock?.currentIndex ?? 0, dpi);
  }

  /** Writes any stage, which is what the shared DPI stage editor drives. */
  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return await this.writeStage(stage, dpi);
  }

  /**
   * Moves the DPI cycle onto another stage. The vendor applies, rather than
   * merely stores, exactly the stage it enables in a write, so switching the
   * active stage re-sends the target stage's own record with `enable` set; the
   * read-back's `currentIndex` confirms the mouse moved.
   */
  async setActiveDpiStage(index: number): Promise<number> {
    if (!this.dpiBlock) this.dpiBlock = await this.readDpiBlock();
    const stage = this.dpiBlock?.stages[index];
    if (!stage) throw new Error("The mouse did not report its DPI stages.");
    await this.write(bitmouseSetDpiRequest({
      index,
      x: stage.x,
      y: stage.y,
      red: stage.red,
      green: stage.green,
      blue: stage.blue,
      enable: true,
    }));
    this.dpiBlock = await this.readDpiBlock();
    const confirmed = this.dpiBlock?.currentIndex;
    if (confirmed !== index) {
      throw new Error(`The mouse stayed on stage ${(confirmed ?? 0) + 1} instead of ${index + 1}.`);
    }
    const stages = this.dpiBlock ? bitmouseEnabledStages(this.dpiBlock).map((entry) => entry.x) : undefined;
    this.patch({
      dpiStages: stages?.length ? stages : undefined,
      activeDpiStage: confirmed,
      dpi: this.dpiBlock?.stages[index]?.x ?? this.lastStatus?.dpi ?? 0,
    });
    return index;
  }

  private async writeStage(index: number, dpi: number): Promise<number> {
    const range = BITMOUSE_DPI_RANGES[this.activeProduct?.sensor ?? "PAW3950Ultra"];
    // Reject off-grid values before encoding: the segments step from the
    // previous segment's ceiling, so 811, 10005 and 30050 are not stops on
    // the PAW3950 Ultra grid even though they sit inside its range.
    if (!Number.isInteger(dpi) || dpi < range.min || dpi > range.max
      || !bitmouseDpiIsOnGrid(range, dpi)) {
      throw new Error(`${dpi.toLocaleString("en-US")} is not a supported DPI value.`);
    }
    if (!this.dpiBlock) this.dpiBlock = await this.readDpiBlock();
    const stage = this.dpiBlock?.stages[index];
    if (!stage) throw new Error("The mouse did not report its DPI stages.");

    // Colour rides along with every DPI write, so it is carried over from the
    // stage as read. `enable` is not part of the stored record: it tells the
    // mouse to move onto this stage, which is only right for the active one.
    const active = this.dpiBlock?.currentIndex ?? 0;
    await this.write(bitmouseSetDpiRequest({
      index,
      x: dpi,
      y: dpi,
      red: stage.red,
      green: stage.green,
      blue: stage.blue,
      enable: index === active,
    }));
    this.dpiBlock = await this.readDpiBlock();
    const confirmed = this.dpiBlock?.stages[index]?.x;
    if (confirmed !== dpi) {
      throw new Error(`The mouse kept ${confirmed?.toLocaleString("en-US") ?? "an unknown value"} instead of ${dpi.toLocaleString("en-US")} DPI.`);
    }
    const stages = this.dpiBlock ? bitmouseEnabledStages(this.dpiBlock).map((entry) => entry.x) : undefined;
    this.patch({
      dpiStages: stages?.length ? stages : undefined,
      ...(index === active ? { dpi } : {}),
    });
    return dpi;
  }

  /**
   * Lift-off. The level lives in the config block's offsetCalibration byte,
   * not in the byte the vendor's field map calls silentHeight, and a write
   * sends it as { height: 0, offsetCalibration: level - 1 }.
   */
  async setLiftOffDistance(value: LiftOffDistance): Promise<LiftOffDistance> {
    const level = this.liftOffLevels().find(([, name]) => name === value)?.[0];
    if (level === undefined) {
      throw new Error(`This mouse does not support a ${value.toLowerCase()} lift-off distance.`);
    }
    await this.write(bitmouseSetLiftOffRequest(level));
    const confirmed = this.decodeLiftOff(await this.readConfig());
    if (confirmed !== value) {
      throw new Error(`The mouse kept a ${String(confirmed ?? "unknown").toLowerCase()} lift-off distance instead of ${value.toLowerCase()}.`);
    }
    this.patch({ liftOffDistance: confirmed });
    return confirmed;
  }

  /**
   * The full 0.7-1.7 mm range, which is what the vendor software offers as a
   * slider. The three-stop setLiftOffDistance above stays for the shared
   * Low/Medium/High control.
   */
  async setLiftOffScale(code: number): Promise<number> {
    if (this.liftOff.kind !== "slider") {
      throw new Error("This mouse offers whole-millimetre lift-off, not a continuous range.");
    }
    await this.write(bitmouseSetLiftOffRequest(code));
    const config = await this.readConfig();
    const confirmed = config ? bitmouseDecodeLiftOffLevel(config.offsetCalibration) : null;
    if (confirmed !== code) {
      throw new Error(`The mouse kept lift-off code ${confirmed ?? "unknown"} instead of ${code}.`);
    }
    this.patch({
      liftOffDistance: this.decodeLiftOff(config),
      liftOffScale: this.liftOffScale(config),
    });
    return code;
  }

  private get liftOff() {
    return this.activeProduct?.liftOff ?? BITMOUSE_DEFAULT_LIFT_OFF;
  }

  /** [register code, shared name] for each stop the model offers. */
  private liftOffLevels(): ReadonlyArray<readonly [code: number, name: LiftOffDistance]> {
    const { stops } = this.liftOff;
    return stops.map((code, index) => [code, liftOffName(index, stops.length)] as const);
  }

  /** The continuous range, for models whose lift-off is a slider. */
  private liftOffScale(config: BitmouseConfig | null): MouseStatus["liftOffScale"] {
    const liftOff = this.liftOff;
    if (!config || liftOff.kind !== "slider") return null;
    const code = bitmouseDecodeLiftOffLevel(config.offsetCalibration);
    const millimetres = bitmouseLiftOffMillimetres(code);
    if (millimetres === null) return null;
    return {
      value: code,
      min: liftOff.min,
      max: liftOff.max,
      millimetres,
      minMillimetres: bitmouseLiftOffMillimetres(liftOff.min)!,
      maxMillimetres: bitmouseLiftOffMillimetres(liftOff.max)!,
    };
  }

  /** The vendor calls this "straight line correction". */
  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    await this.write(bitmouseSetFlagRequest(
      BITMOUSE_COMMAND.setLinearCorrection,
      BITMOUSE_LENGTHS.setLinearCorrection,
      enabled ? 1 : 0,
    ));
    const confirmed = (await this.readConfig())?.linearCorrection;
    if (confirmed !== enabled) throw new Error(`The mouse left angle snapping ${confirmed ? "on" : "off"}.`);
    this.patch({ angleSnapping: confirmed });
    return confirmed;
  }

  /** ATK's "Ultra Long Range": more radio range for less battery life. */
  async setLongRangeMode(enabled: boolean): Promise<boolean> {
    if (this.features?.noFarDistance) throw new Error("This mouse does not support long-range mode.");
    await this.write(bitmouseSetFarDistanceRequest(enabled));
    const byte = await this.readAddressByte(BITMOUSE_ADDRESS.farDistance);
    const confirmed = byte === null ? null : byte === 1;
    if (confirmed !== enabled) {
      throw new Error(`The mouse left long-range mode ${confirmed ? "on" : "off"}.`);
    }
    this.patch({ longRangeMode: confirmed });
    return confirmed;
  }

  async setSensorMode(mode: "Eco" | "High" | "Ultra"): Promise<"Eco" | "High" | "Ultra"> {
    const code = bitmouseEncodeSensorMode(mode);
    if (code === null || (mode === "Ultra" && this.features?.noAthleticsMax)) {
      throw new Error(`This mouse does not support a ${mode} sensor mode.`);
    }
    await this.write(bitmouseSetSensorModeRequest(code));
    const confirmed = bitmouseDecodeSensorMode(
      await this.readAddressByte(BITMOUSE_ADDRESS.sensorModel) ?? -1,
    );
    if (confirmed !== mode) {
      throw new Error(`The mouse kept the ${confirmed ?? "unknown"} sensor mode instead of ${mode}.`);
    }
    this.patch({ sensorMode: confirmed });
    return confirmed;
  }

  private decodeLiftOff(config: BitmouseConfig | null): LiftOffDistance | null {
    if (!config) return null;
    if (this.liftOff.kind === "millimetres") {
      const level = bitmouseDecodeLiftOffLevel(config.offsetCalibration);
      return this.liftOffLevels().find(([code]) => code === level)?.[1] ?? null;
    }
    const millimetres = bitmouseLiftOffMillimetres(bitmouseDecodeLiftOffLevel(config.offsetCalibration));
    if (millimetres === null) return null;
    if (millimetres < 1) return "Low";
    return millimetres < 1.5 ? "Medium" : "High";
  }

  /** One-byte reads for the settings the config block does not carry. */
  private async readAddressByte(address: number): Promise<number | null> {
    const reply = await this.exchange(bitmouseAddressDataRequest(address, 1)).catch(() => null);
    return reply?.payload[BITMOUSE_ADDRESS_DATA_OFFSET] ?? null;
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    return await this.setFlag(
      BITMOUSE_COMMAND.setMotionSync, BITMOUSE_LENGTHS.setMotionSync,
      enabled, "motionSync", "Motion Sync",
    );
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    return await this.setFlag(
      BITMOUSE_COMMAND.setRippleControl, BITMOUSE_LENGTHS.setRippleControl,
      enabled, "rippleControl", "ripple control",
    );
  }

  async setDebounceTime(milliseconds: number): Promise<number> {
    if (!this.getDebounceOptions().includes(milliseconds)) {
      throw new Error(`Unsupported debounce time: ${milliseconds} ms.`);
    }
    await this.write(bitmouseSetFlagRequest(
      BITMOUSE_COMMAND.setStabilizationTime,
      BITMOUSE_LENGTHS.setStabilizationTime,
      milliseconds,
    ));
    const confirmed = (await this.readConfig())?.debounceMs;
    if (confirmed !== milliseconds) {
      throw new Error(`The mouse kept ${confirmed ?? "an unknown value"} ms of debounce instead of ${milliseconds} ms.`);
    }
    this.patch({ debounceMs: milliseconds });
    return milliseconds;
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    if (!Number.isInteger(seconds) || seconds < SLEEP_MIN_SECONDS || seconds > SLEEP_MAX_SECONDS) {
      throw new Error(`The sleep timeout must be between ${SLEEP_MIN_SECONDS} and ${SLEEP_MAX_SECONDS} seconds.`);
    }
    await this.write(bitmouseSetSleepRequest(seconds));
    const confirmed = (await this.readConfig())?.sleepSeconds;
    if (confirmed !== seconds) {
      throw new Error(`The mouse kept a ${confirmed ?? "unknown"} second sleep timeout instead of ${seconds} seconds.`);
    }
    this.patch({ sleepTimeout: seconds });
    return seconds;
  }

  private async setFlag(
    commandId: number,
    lengths: readonly [number, number],
    enabled: boolean,
    field: "motionSync" | "rippleControl",
    label: string,
  ): Promise<boolean> {
    await this.write(bitmouseSetFlagRequest(commandId, lengths, enabled ? 1 : 0));
    const config = await this.readConfig();
    const confirmed = config ? config[field] : null;
    if (confirmed !== enabled) throw new Error(`The mouse left ${label} ${confirmed ? "on" : "off"}.`);
    this.patch({ [field]: confirmed });
    return confirmed;
  }

  private activeStage(): number | null {
    const block = this.dpiBlock;
    if (!block) return null;
    return block.stages[block.currentIndex]?.x ?? null;
  }

  private async readConfig(): Promise<BitmouseConfig | null> {
    const [paramLen, cmdLen] = BITMOUSE_LENGTHS.getCurrentMouseConfig;
    const reply = await this.exchange({
      commandId: BITMOUSE_COMMAND.getCurrentMouseConfig,
      paramLen,
      cmdLen,
    }).catch(() => null);
    return reply ? bitmouseDecodeConfig(reply.payload) : null;
  }

  private async readByte(
    commandId: number,
    lengths: readonly [number, number],
    target?: number,
  ): Promise<number | null> {
    const reply = await this.exchange({ commandId, paramLen: lengths[0], cmdLen: lengths[1], target })
      .catch(() => null);
    return reply && reply.payload.length ? reply.payload[0]! : null;
  }

  /** Seven ten-byte reads assemble the stage table; a gap makes it unusable. */
  private async readDpiBlock(): Promise<BitmouseDpiBlock | null> {
    const bytes: number[] = [];
    for (const address of bitmouseDpiBlockAddresses()) {
      const reply = await this.exchange(bitmouseAddressDataRequest(address, BITMOUSE_DPI_BLOCK_CHUNK))
        .catch(() => null);
      if (!reply) return null;
      const chunk = reply.payload.subarray(
        BITMOUSE_ADDRESS_DATA_OFFSET,
        BITMOUSE_ADDRESS_DATA_OFFSET + BITMOUSE_DPI_BLOCK_CHUNK,
      );
      if (chunk.length < BITMOUSE_DPI_BLOCK_CHUNK) return null;
      bytes.push(...chunk);
    }
    return bitmouseDecodeDpiBlock(bytes);
  }

  private async readFirmware(): Promise<string[]> {
    const lines: string[] = [];
    const mouse = await this.readVersion(BITMOUSE_COMMAND.getDeviceVersion, this.target);
    if (mouse) lines.push(`Mouse ${mouse}`);
    if (this.product?.receiver) {
      // Dongle commands answer on target 0 even when the mouse is behind it.
      const dongle = await this.readVersion(BITMOUSE_COMMAND.getDongleVersion, BITMOUSE_TARGET.device);
      if (dongle) lines.push(`Dongle ${dongle}`);
    }
    return lines;
  }

  private async readVersion(commandId: number, target: number): Promise<string | null> {
    const [paramLen, cmdLen] = BITMOUSE_LENGTHS.getDeviceVersion;
    const reply = await this.exchange({ commandId, paramLen, cmdLen, target }).catch(() => null);
    return reply ? bitmouseDecodeVersion(reply.payload) : null;
  }

  /**
   * The cid,mid pair the mouse answers with — an ATK ZERO reports 1,1. It is
   * how the vendor software tells models apart behind a shared receiver PID,
   * so it is the check to extend when adding a product.
   */
  async readCidMid(): Promise<string | null> {
    const [paramLen, cmdLen] = BITMOUSE_LENGTHS.mouseCidMid;
    const reply = await this.exchange({
      commandId: BITMOUSE_COMMAND.mouseCidMid,
      paramLen,
      cmdLen,
      payload: [0],
    }).catch(() => null);
    const identity = reply ? bitmouseDecodeCidMid(reply.payload) : null;
    return identity ? `${identity.cid},${identity.mid}` : null;
  }

  /** Queries a receiver on target 0 for the paired mouse's CID/MID. */
  async readReceiverCidMid(): Promise<string | null> {
    const [paramLen, cmdLen] = BITMOUSE_LENGTHS.getMouseCidMidDongle;
    const reply = await this.exchange({
      commandId: BITMOUSE_COMMAND.getMouseCidMidDongle,
      paramLen,
      cmdLen,
      target: BITMOUSE_TARGET.device,
      payload: [0],
    }).catch(() => null);
    const identity = reply ? bitmouseDecodeCidMid(reply.payload) : null;
    return identity ? `${identity.cid},${identity.mid}` : null;
  }

  /** True when the mouse identifies as the product its USB id claims. */
  async confirmsProduct(): Promise<boolean | null> {
    const expected = this.activeProduct?.cidMid;
    if (!expected) return null;
    const actual = await this.readCidMid();
    return actual === null ? null : actual === expected;
  }

  /**
   * A receiver whose USB id several mice share proves nothing about the mouse
   * behind it, so the mouse has to answer with one of the pairs the receiver
   * lists before anything is read or written. That pair also picks the product
   * whose limits apply. Status reads check it once per open device; a write
   * checks again, because the mouse behind the receiver can change while the
   * device stays open and the new one may have different limits or be read-only.
   */
  private async checkPairedMouse(recheck = false): Promise<void> {
    const pairs = this.product?.pairedMice;
    if (!pairs || (this.identityConfirmed && !recheck)) return;
    const cidMid = await this.readCidMid();
    const paired = cidMid && pairs.includes(cidMid) ? bitmouseProductForCidMid(cidMid) : undefined;
    if (!paired) {
      this.identityConfirmed = false;
      this.dpiBlock = null;
      this.lastStatus = null;
      throw new Error(cidMid === null
        ? "The paired mouse did not answer — it may be asleep or out of range."
        : `The paired mouse (model ${cidMid}) is not one this receiver supports (${pairs.join(" or ")}).`);
    }
    this.pairedProduct = paired;
    this.identityConfirmed = true;
  }

  private async write(request: BitmouseRequest): Promise<void> {
    await this.checkPairedMouse(true);
    if (this.activeProduct?.readOnly) {
      throw new Error(`The ${this.activeProduct.name} is read-only for now: its settings are not all verified yet.`);
    }
    await this.run(async () => {
      await this.open();
      const frame = bitmouseEncodeRequest({ ...request, target: request.target ?? this.target });
      await this.device.sendReport(BITMOUSE_REPORT_ID, frame);
      await delay(WRITE_SETTLE_MS);
    });
  }

  /** Send a request and resolve with the reply carrying the same command id. */
  private async exchange(request: BitmouseRequest): Promise<BitmouseReply> {
    const frame = bitmouseEncodeRequest({ ...request, target: request.target ?? this.target });
    return await this.run(async () => {
      await this.open();
      return await new Promise<BitmouseReply>((resolve, reject) => {
        const finish = () => {
          clearTimeout(timer);
          this.device.removeEventListener("inputreport", listener);
        };
        const timer = setTimeout(() => {
          finish();
          reject(new Error("The mouse did not answer — it may be asleep or out of range."));
        }, REPLY_TIMEOUT_MS);
        const listener = (event: HIDInputReportEvent) => {
          if (event.reportId !== BITMOUSE_REPORT_ID) return;
          const decoded = bitmouseDecodeReply(copyDataView(event.data));
          if (!decoded || decoded.commandId !== request.commandId) return;
          finish();
          if (decoded.isError) {
            reject(new Error(`The mouse rejected command ${request.commandId}.`));
            return;
          }
          resolve(decoded);
        };
        this.device.addEventListener("inputreport", listener);
        this.device.sendReport(BITMOUSE_REPORT_ID, frame).catch((error: unknown) => {
          finish();
          reject(error);
        });
      });
    });
  }

  private patch(changes: Partial<MouseStatus>): void {
    if (this.lastStatus) this.lastStatus = { ...this.lastStatus, ...changes };
  }

  private async run<T>(task: () => Promise<T>): Promise<T> {
    const started = this.queue.then(task, task);
    this.queue = started.catch(() => undefined);
    return await started;
  }
}

function hasConfigChannel(collection: HIDCollectionInfo): boolean {
  const here = collection.usagePage === BITMOUSE_USAGE_PAGE
    && collection.usage === BITMOUSE_USAGE
    && collection.outputReports.some((report) => report.reportId === BITMOUSE_REPORT_ID);
  return here || collection.children.some(hasConfigChannel);
}

function copyDataView(view: DataView): Uint8Array {
  return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
