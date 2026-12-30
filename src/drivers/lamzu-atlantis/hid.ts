import type { MouseStatus } from "../mouse-types.ts";
import {
  LAMZU_ATLANTIS_CLEAR_SETTINGS as CLEAR_SETTINGS,
  LAMZU_ATLANTIS_COMMAND as COMMAND,
  LAMZU_ATLANTIS_FLASH as FLASH,
  LAMZU_ATLANTIS_MAX_DPI as DPI_MAX,
  LAMZU_ATLANTIS_MAX_DPI_STAGES as MAX_STAGES,
  LAMZU_ATLANTIS_MAX_PAYLOAD as MAX_PAYLOAD,
  LAMZU_ATLANTIS_MAX_TIMER_SECONDS as MAX_TIMER_SECONDS,
  LAMZU_ATLANTIS_MIN_DPI as DPI_MIN,
  LAMZU_ATLANTIS_PROFILE_COUNT as PROFILE_COUNT,
  LAMZU_ATLANTIS_REPORT_ID as REPORT_ID,
  LAMZU_ATLANTIS_SENSOR3955_STAGE_STRIDE as SENSOR3955_STAGE_STRIDE,
  LAMZU_ATLANTIS_SLEEP_OPTIONS as SLEEP_OPTIONS,
  LAMZU_ATLANTIS_STAGE_STRIDE as STAGE_STRIDE,
  LAMZU_ATLANTIS_DPI_STEP as DPI_STEP,
  LAMZU_ATLANTIS_TIMER_STEP_SECONDS as TIMER_STEP_SECONDS,
  LAMZU_ATLANTIS_USAGE as CONFIG_USAGE,
  LAMZU_ATLANTIS_USAGE_PAGE as CONFIG_USAGE_PAGE,
  LAMZU_ATLANTIS_WRITE_ACTIVE_PROFILE as WRITE_ACTIVE_PROFILE,
  lamzuAtlantisDecodeAngleTuning,
  lamzuAtlantisDecodeBattery,
  lamzuAtlantisDecodeDpiStage,
  lamzuAtlantisDecodeDpiStage3955,
  lamzuAtlantisDecodeDpiStageDoubled,
  lamzuAtlantisDecodeDpiStageOm76,
  lamzuAtlantisDecodeFirmware,
  lamzuAtlantisDecodeLiftOffDistance,
  lamzuAtlantisDecodePollingRate,
  lamzuAtlantisDecodeReply,
  lamzuAtlantisEncodeAngleTuning,
  lamzuAtlantisEncodeDpiStage,
  lamzuAtlantisEncodeDpiStage3955,
  lamzuAtlantisEncodeDpiStageDoubled,
  lamzuAtlantisEncodeDpiStageOm76,
  lamzuAtlantisEncodeLiftOffDistance,
  lamzuAtlantisEncodePollingRate,
  lamzuAtlantisEncodeRequest,
  lamzuAtlantisFieldIsIntact,
  lamzuAtlantisDoubledDpiOptions,
  lamzuAtlantisLiftOffScale,
  lamzuAtlantisModelFromProductName,
  lamzuAtlantisNearestLiftOffStop,
  lamzuAtlantisOm76DpiOptions,
  lamzuAtlantisProduct,
  lamzuAtlantisSealField,
  LAMZU_ATLANTIS_CID,
  LAMZU_ATLANTIS_MODELS_BY_MID,
  type LamzuAtlantisDpiLayout,
  type LamzuAtlantisDpiStage,
  type LamzuAtlantisProduct,
  type LamzuAtlantisRateFamily,
} from "@openmouse/protocol/lamzu";
import {
  TEEVOLUTION_SHARED_BUTTON_OPTIONS,
  teevolutionDecodeButtonMappings,
  teevolutionDecodeDpiLightBrightness,
  teevolutionDecodeDpiLightMode,
  teevolutionEncodeDpiLightBrightness,
  teevolutionReadKeyTable,
  teevolutionRemapButton,
} from "@openmouse/protocol/teevolution";
import { SCYROX_HANDSHAKE_KEY, scyroxDecodeHandshake, scyroxEncodeHandshake } from "@openmouse/protocol/scyrox";

const RESPONSE_TIMEOUT_MS = 600;
const RESPONSE_ATTEMPTS = 3;
/** How long Scyrox's configurator waits for the ClearSetting echo. */
const RESTORE_TIMEOUT_MS = 6000;
const DEBOUNCE_MAX_MS = 15;
/** CompX's identity handshake; the reply carries the paired mouse's CID and MID. */
const HANDSHAKE_COMMAND = 0x01;
/** No new handshake before this, after one went unanswered (as Scyrox's client). */
const IDENTIFY_RETRY_MS = 30_000;
const ANGLE_TUNING_MAX_DEGREES = 30;
const FLASH_DPI_LED_MODE = 0x4c;
const FLASH_DPI_LED_BRIGHTNESS = 0x4e;
const FLASH_DPI_LED_SPEED = 0x50;
const FLASH_DPI_LED_ENABLED = 0x52;
const RECEIVER_LED_CONFIRM_ATTEMPTS = 3;
const RECEIVER_LED_SETTLE_MS = 50;

type LiftOffDistance = NonNullable<MouseStatus["liftOffDistance"]>;

/** One side of a linked pair of one-byte flags (turbo and performance mode). */
interface LinkedFlag {
  address: number;
  field: "turboMode" | "performanceMode";
  label: string;
}

/**
 * Lamzu's Atlantis generation (0x3554), which speaks CompX's report-8
 * interrupt protocol rather than the feature-report page/command protocol the
 * 0x373e and 0x37b0 Lamzu models use. Settings are byte fields in a flash
 * image, so every setter here writes one field and reads it back.
 *
 * The framing and the 50-step DPI encoding are shared with the Pulsar 4K
 * receiver and the VGN and Teevolution units on the same vendor id, and are
 * imported rather than reimplemented. What is Lamzu-specific is the identity,
 * the lift-off encoding, the polling-rate table and the DPI-stage fields —
 * see `../../lamzu/atlantis.ts`.
 */
export class LamzuAtlantisHidClient {
  readonly canDisableSleep = false;

  readonly device: HIDDevice;

  private queue: Promise<unknown> = Promise.resolve();
  private lifecycleQueue: Promise<unknown> = Promise.resolve();
  private pending: ((body: Uint8Array) => void) | null = null;
  private abortPending: (() => void) | null = null;
  private listener: ((event: HIDInputReportEvent) => void) | null = null;
  private opening: Promise<void> | null = null;
  /** Set by close(), so work already queued gives up instead of reopening. */
  private closed = false;
  private lastStatus: MouseStatus | null = null;
  private firmware: string | null = null;
  /**
   * Y values per stage. MouseStatus carries dpiY only for the active stage, so
   * without this a stage switch would report the new stage's X beside the old
   * stage's Y.
   */
  private stagesY: number[] = [];
  private readonly productOverride: LamzuAtlantisProduct | null;
  /** The model the receiver's paired mouse named in the handshake, once it has. */
  private handshakeModel: string | undefined;
  private midSettled = false;
  private nextMidQueryAt = 0;
  private longRangeState: boolean | undefined;
  private nextReceiverLedReadAt = 0;
  /** Exposed so a test can retry without waiting. */
  protected midRetryMs = IDENTIFY_RETRY_MS;

  constructor(device: HIDDevice, productOverride: LamzuAtlantisProduct | null = null) {
    this.device = device;
    this.productOverride = productOverride;
  }

  static hasConfigCollection(device: HIDDevice): boolean {
    const search = (collection: HIDCollectionInfo): boolean =>
      (collection.usagePage === CONFIG_USAGE_PAGE
        && collection.usage === CONFIG_USAGE
        && collection.outputReports.some((report) => report.reportId === REPORT_ID))
      || collection.children.some(search);
    return device.collections.some(search);
  }

  static isSupported(device: HIDDevice): boolean {
    return lamzuAtlantisProduct(device.vendorId, device.productId) !== undefined
      && LamzuAtlantisHidClient.hasConfigCollection(device);
  }

  protected product(): LamzuAtlantisProduct | undefined {
    return this.productOverride ?? lamzuAtlantisProduct(this.device.vendorId, this.device.productId);
  }

  /**
   * The rate bytes are per-family: the same byte means different rates on
   * different CompX generations (0x10 is 1,000 Hz on a Lamzu receiver and
   * 2,000 Hz on a Scyrox), so decoding needs the product's declaration.
   */
  protected rateFamily(): LamzuAtlantisRateFamily {
    return this.product()?.rateFamily ?? "wired";
  }

  /**
   * Where this product's DPI stage values live. CompX's 3955-sensor firmware
   * moved them to six-byte records at flash 6912 and left the factory
   * defaults behind in the legacy fields, so a 3955 mouse read through the
   * legacy region reports a DPI it is not on. The stage read, write and
   * verify all route through the helpers below.
   */
  protected dpiLayout(): LamzuAtlantisDpiLayout {
    return this.product()?.dpiLayout ?? "legacy";
  }

  private isSensor3955(): boolean {
    return this.dpiLayout() === "sensor3955";
  }

  private isOm76(): boolean {
    return this.dpiLayout() === "om76";
  }

  private isLegacyDoubled(): boolean {
    return this.dpiLayout() === "legacy-doubled";
  }

  private dpiStageAddress(stage: number): number {
    return this.isSensor3955()
      ? FLASH.sensor3955DpiValues + stage * SENSOR3955_STAGE_STRIDE
      : FLASH.dpiValues + stage * STAGE_STRIDE;
  }

  private dpiStageStride(): number {
    return this.isSensor3955() ? SENSOR3955_STAGE_STRIDE : STAGE_STRIDE;
  }

  private decodeDpiStage(field: Uint8Array): LamzuAtlantisDpiStage | null {
    if (this.isSensor3955()) return lamzuAtlantisDecodeDpiStage3955(field);
    if (this.isOm76()) return lamzuAtlantisDecodeDpiStageOm76(field);
    if (this.isLegacyDoubled()) return lamzuAtlantisDecodeDpiStageDoubled(field);
    return lamzuAtlantisDecodeDpiStage(field);
  }

  private encodeDpiStage(dpiX: number, dpiY: number = dpiX): number[] {
    if (this.isSensor3955()) return lamzuAtlantisEncodeDpiStage3955(dpiX, dpiY);
    if (this.isOm76()) return lamzuAtlantisEncodeDpiStageOm76(dpiX, dpiY);
    if (this.isLegacyDoubled()) return lamzuAtlantisEncodeDpiStageDoubled(dpiX);
    return lamzuAtlantisEncodeDpiStage(dpiX);
  }

  /**
   * The flash byte that switches 20,000 FPS sensor scanning, or null when the
   * product has no such switch. Read raw rather than seal-checked: the vendor
   * reads this byte without a checksum too (its map calls it Scyrox20K on
   * Scyrox hardware, where other CompX models keep a different field at the
   * same address), and a never-written byte may carry no seal at all.
   */
  protected turboModeAddress(): number | null {
    return null;
  }

  /**
   * Whether turbo and performance mode move together: turbo on turns
   * performance mode on first, and performance mode off turns turbo off
   * first. Off by default, where turbo on without performance mode is refused
   * and performance mode is written on its own; a subclass opts in only where
   * the vendor's own tool links the two.
   */
  private async resolveSensorPerformanceState(
    pollingRateHz: number,
    wireless: boolean,
  ): Promise<{ sensorMode: "Eco" | "High" | "Ultra"; sensorModeEditable: boolean } | null> {
    if (!this.supportsSensorPerformanceMode()) return null;
    const raw = (await this.readField(FLASH.highPerformance, 1))[0] ?? 0;
    if (!wireless || pollingRateHz >= 2000) {
      return { sensorMode: "Ultra", sensorModeEditable: false };
    }
    return { sensorMode: raw === 0 ? "Eco" : "High", sensorModeEditable: true };
  }

  /** Whether flash 185 holds the CompX LP/HP sensor mode enum. */
  protected supportsSensorPerformanceMode(): boolean {
    return false;
  }

  /** Whether this model supports CompX command 0x16 (Long Distance Mode). */
  protected supportsLongDistanceCommand(): boolean {
    return false;
  }

  /** Whether this model supports CompX commands 0x2c/0x2d (3-LED receiver status). */
  protected supportsReceiverLedCommand(): boolean {
    return false;
  }

  /** Whether this model exposes separate X/Y DPI stage editing. */
  protected supportsSeparateDpiAxes(): boolean {
    return false;
  }

  /** Whether this model exposes CompX DPI LED effect/brightness/speed (0x4c..0x52). */
  protected supportsDpiLighting(): boolean {
    return false;
  }

  /** Whether turbo mode requires performance mode to be enabled first. */
  protected requiresPerformanceModeForTurbo(): boolean {
    return true;
  }

  protected linksTurboToPerformanceMode(): boolean {
    return false;
  }

  protected minimumDpi(): number {
    return this.product()?.minDpi ?? DPI_MIN;
  }

  protected maximumDpi(): number {
    return this.product()?.maxDpi ?? DPI_MAX;
  }

  protected dpiStep(): number {
    return this.product()?.dpiStep ?? DPI_STEP;
  }

  protected maximumDpiStages(): number {
    return this.product()?.maxDpiStages ?? MAX_STAGES;
  }

  protected onboardProfileCount(): number {
    return this.product()?.profileCount ?? PROFILE_COUNT;
  }

  private supports(control: keyof Pick<LamzuAtlantisProduct,
    "supportsLiftOffDistance" | "supportsSleepTimeout" | "supportsMotionSync"
    | "supportsAngleSnapping" | "supportsRippleControl" | "supportsPerformanceMode" | "supportsHyperMode">): boolean {
    return this.product()?.[control] ?? true;
  }

  /**
   * Memoized: two concurrent reads would otherwise both see a closed device,
   * and the second `device.open()` rejects while both callers go on to attach
   * their own listener, of which `close()` removes one.
   */
  async open(): Promise<void> {
    await this.lifecycle(async () => {
      this.closed = false;
      await this.ensureOpen();
    });
  }

  /**
   * Opens and closes take turns. Overlapping them lets a reopen inspect the
   * device while a close is still mid-flight: it finds the device open and the
   * listener installed, memoizes a resolved promise, and then the close
   * removes that listener — leaving every later open awaiting a promise that
   * will never reinstall anything.
   */
  private async lifecycle<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.lifecycleQueue.then(operation, operation);
    this.lifecycleQueue = run.catch(() => undefined);
    return await run;
  }

  /**
   * Opens without clearing `closed`, so an exchange that was already queued
   * when close() ran cannot quietly reopen the device behind the caller.
   */
  private async ensureOpen(): Promise<void> {
    this.opening ??= this.openOnce().catch((error: unknown) => {
      this.opening = null;
      throw error;
    });
    await this.opening;
  }

  private async openOnce(): Promise<void> {
    if (!this.device.opened) await this.device.open();
    if (this.listener) return;
    this.listener = (event: HIDInputReportEvent) => {
      if (event.reportId !== REPORT_ID || !this.pending) return;
      const view = event.data;
      const body = new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
      this.pending(body);
    };
    this.device.addEventListener("inputreport", this.listener);
  }

  /**
   * Closing has to cancel, not just tidy up. An exchange waiting on a reply is
   * settled here rather than left to time out and retry, and the generation
   * bump makes anything still queued fail instead of reopening the device
   * behind the caller's back.
   */
  async close(): Promise<void> {
    await this.lifecycle(() => this.closeOnce());
  }

  private async closeOnce(): Promise<void> {
    this.closed = true;
    this.lastStatus = null;
    this.stagesY = [];
    this.longRangeState = undefined;
    // A reopened receiver may be paired to another mouse by then.
    this.midSettled = false;
    this.handshakeModel = undefined;
    this.nextMidQueryAt = 0;
    this.nextReceiverLedReadAt = 0;
    this.pending = null;
    const abort = this.abortPending;
    this.abortPending = null;
    abort?.();
    const opening = this.opening;
    this.opening = null;
    // A close that lands mid-open must wait for that open to finish, or its
    // listener is installed after this has already removed one.
    await opening?.catch(() => undefined);
    if (this.listener) this.device.removeEventListener("inputreport", this.listener);
    this.listener = null;
    if (this.device.opened) await this.device.close();
  }

  /**
   * No push channel is known on this generation: the only report the config
   * collection carries is 8, which is the request/reply channel, and nothing
   * unsolicited was seen arriving on it while settings were changed in Lamzu's
   * own configurator. Returning false leaves the app on its polling path,
   * which is the honest answer until a notification report turns up.
   */
  async startNotifications(): Promise<boolean> {
    return false;
  }

  displayName(): string {
    const known = this.product();
    if (!known) return this.device.productName || "Lamzu";
    // The family shares product ids: a Maya's cable names it, and behind a
    // receiver the paired mouse names itself in the handshake.
    const model = known.wireless ? this.handshakeModel : lamzuAtlantisModelFromProductName(this.device.productName);
    return `${known.brand ?? "Lamzu"} ${model ?? known.model}`;
  }

  /**
   * The rate byte holds whatever the last transport wrote, and a cable runs at
   * most its own top rate. A Maya whose 4K receiver had stored 0x20 (4,000 Hz)
   * read 1,000 Hz in Lamzu's configurator on the cable, where the wired table
   * alone would report 2,000 Hz, a rate the cable cannot run.
   */
  private decodePollingRate(raw: number): number | null {
    const rate = lamzuAtlantisDecodePollingRate(raw, this.rateFamily());
    if (rate === null || this.isWireless()) return rate;
    return Math.min(rate, Math.max(...this.getSupportedPollingRates()));
  }

  deviceBrand(): MouseStatus["brand"] {
    return this.product()?.brand ?? "Lamzu";
  }

  maxDpi(): number {
    return this.maximumDpi();
  }

  getDebounceMaxMs(): number {
    return this.debounceMaxMs();
  }

  getSleepOptions(): readonly number[] {
    return SLEEP_OPTIONS;
  }

  getSupportedPollingRates(): number[] {
    return [...(this.product()?.pollingRates ?? [125, 250, 500, 1000])];
  }

  getDpiOptions(): number[] {
    if (this.isOm76()) return lamzuAtlantisOm76DpiOptions(this.minimumDpi(), this.maximumDpi());
    if (this.isLegacyDoubled()) return lamzuAtlantisDoubledDpiOptions(this.minimumDpi(), this.maximumDpi());
    const options: number[] = [];
    for (let dpi = this.minimumDpi(); dpi <= this.maximumDpi(); dpi += this.dpiStep()) options.push(dpi);
    return options;
  }

  isWireless(): boolean {
    const known = this.product();
    if (known) return known.wireless;
    return /receiver|dongle/i.test(this.device.productName || "");
  }

  async readStatus(live = false): Promise<MouseStatus> {
    await this.open();
    return await this.transaction(async () => {
      if (live && this.lastStatus) {
        // A mouse asleep at connect missed the handshake; live polling is the
        // only read that follows, so it retries once the delay has passed.
        // identify() so subclasses with their own handshake retry here too.
        const named = this.displayName();
        await this.identify();
        // Identification can drop the cache without changing the name.
        if (this.lastStatus && this.displayName() === named) return await this.readLiveStatus(this.lastStatus);
        // Newly identified: a full read publishes the model's own limits.
      }

      await this.identify();
      const battery = lamzuAtlantisDecodeBattery(await this.request(COMMAND.batteryLevel));
      const profileCount = this.onboardProfileCount();
      const activeProfile = profileCount > 0 ? (await this.request(COMMAND.getCurrentConfig))[0] ?? 0 : null;
      if (this.firmware === null) {
        this.firmware = lamzuAtlantisDecodeFirmware("Mouse", await this.request(COMMAND.readVersionId))
          ?? "Mouse firmware unavailable";
      }

      const pollingRaw = (await this.readField(FLASH.reportRate, 1))[0] ?? 0;
      const stageCount = Math.min((await this.readField(FLASH.dpiStageCount, 1))[0] ?? 1, this.maximumDpiStages());
      const stageIndex = Math.min((await this.readField(FLASH.currentDpi, 1))[0] ?? 0, Math.max(stageCount - 1, 0));

      const stages: number[] = [];
      const stagesY: number[] = [];
      const colors: string[] = [];
      for (let stage = 0; stage < stageCount; stage += 1) {
        const address = this.dpiStageAddress(stage);
        const decoded = this.decodeDpiStage(await this.readRaw(address, this.dpiStageStride()));
        // A stage carries its own checksum, so a failed decode means a corrupt
        // read. Reporting a plausible-looking 50 DPI instead would be a lie.
        if (!decoded) throw new Error(`The mouse returned a corrupt DPI stage from address ${address}.`);
        stages.push(decoded.x);
        stagesY.push(decoded.y);
        // Stage colours did not move with the values: the 3955 layout keeps
        // them in the legacy region too.
        const color = await this.readField(FLASH.dpiStageColors + stage * STAGE_STRIDE, 3);
        colors.push(`#${[...color].map((value) => value.toString(16).padStart(2, "0")).join("")}`);
      }

      const liftOffMillimetres = this.product()?.liftOffMillimetres;
      const liftOffStopCodes = this.product()?.liftOffStopCodes;
      const liftOffRaw = this.supports("supportsLiftOffDistance") || liftOffMillimetres || liftOffStopCodes
        ? (await this.readField(FLASH.liftOffDistance, 1))[0] ?? 0
        : null;
      const liftOffScale = liftOffMillimetres && liftOffRaw !== null
        ? lamzuAtlantisLiftOffScale(liftOffRaw, liftOffMillimetres)
        : undefined;
      // A scale product's byte is a height code, not one of Lamzu's two stops,
      // and a stop-code product's byte is whatever its own table says.
      const liftOffDistance = liftOffStopCodes
        ? this.liftOffStopForCode(liftOffRaw)
        : liftOffScale
          ? lamzuAtlantisNearestLiftOffStop(liftOffScale.millimetres)
          : liftOffRaw === null || liftOffMillimetres ? null : lamzuAtlantisDecodeLiftOffDistance(liftOffRaw);
      const debounceMs = (await this.readField(FLASH.debounceTime, 1))[0] ?? 0;
      const sleepRaw = this.supports("supportsSleepTimeout")
        ? (await this.readField(FLASH.sleepTime, 1))[0] ?? 0
        : null;
      const motionSync = this.supports("supportsMotionSync")
        ? (await this.readField(FLASH.motionSync, 1))[0] === 1
        : undefined;
      const angleSnapping = this.supports("supportsAngleSnapping")
        ? (await this.readField(FLASH.angleSnapping, 1))[0] === 1
        : undefined;
      const rippleControl = this.supports("supportsRippleControl")
        ? (await this.readField(FLASH.rippleControl, 1))[0] === 1
        : undefined;
      const performanceMode = this.supports("supportsPerformanceMode")
        ? (await this.readField(FLASH.performanceState, 1))[0] === 1
        : undefined;
      const hyperMode = this.supports("supportsHyperMode")
        ? (await this.readField(FLASH.highPerformance, 1))[0] === 1
        : undefined;
      const pollingRateHz = this.decodePollingRate(pollingRaw) ?? this.getSupportedPollingRates()[0] ?? 1000;
      const wireless = this.isWireless();
      const sensorState = await this.resolveSensorPerformanceState(pollingRateHz, wireless);
      const turboAddress = this.turboModeAddress();
      const turboMode = turboAddress === null
        ? undefined
        : (await this.readRaw(turboAddress, 1))[0] !== 0;
      const longRangeMode = this.supportsLongDistanceCommand()
        ? (this.longRangeState ?? false)
        : undefined;
      const receiverLedModes = wireless && this.supportsReceiverLedCommand()
        ? await this.readReceiverLedModes()
        : undefined;
      const dpiLighting = this.supportsDpiLighting()
        ? await this.readDpiLighting()
        : undefined;
      const angleLimit = this.product()?.angleTuningMaxDegrees;
      const angleTuning = this.product()?.supportsAngleTuning === true
        ? await this.readAngleTuning()
        : undefined;
      const keys =await teevolutionReadKeyTable((address, length) => this.readRaw(address, length));
      const buttonMappings = teevolutionDecodeButtonMappings(keys, 0);

      this.stagesY = stagesY;
      return this.lastStatus = {
        brand: this.deviceBrand(),
        name: this.displayName(),
        ui: {
          family: "lamzu-atlantis",
          ...(angleLimit !== undefined ? { angleTuningRange: { min: -angleLimit, max: angleLimit } } : {}),
          forceShowBattery: true,
          hideUnsupportedPollingRates: true,
          hideSignalCard: true,
          showAdvancedSection: true,
          dpiStageEditor: {
            maxStages: this.maximumDpiStages(),
            countEditable: true,
            minDpi: this.minimumDpi(),
            maxDpi: this.maximumDpi(),
            stepDpi: this.dpiStep(),
            ...(this.isOm76() || this.isLegacyDoubled() ? { dpiValues: this.getDpiOptions() } : {}),
          },
          ...(dpiLighting ? {
            dpiLighting: {
              modes: [0, 1, 2],
              brightness: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
              speed: [1, 2, 3, 4, 5],
            },
          } : {}),
        },
        batteryPercent: battery.percent,
        batteryVoltageMv: battery.millivolts,
        batteryState: battery.charging ? "Charging" : "Discharging",
        dpi: stages[stageIndex] ?? stages[0] ?? this.minimumDpi(),
        dpiY: stagesY[stageIndex] ?? stagesY[0] ?? this.minimumDpi(),
        dpiStages: stages,
        ...(this.supportsSeparateDpiAxes() ? { dpiStagesY: stagesY } : {}),
        dpiStageColors: colors,
        activeDpiStage: stageIndex,
        pollingRateHz,
        supportedPollingRates: this.getSupportedPollingRates(),
        // The profile byte is 0-based on the wire and 1-based in Lamzu's UI.
        activeProfile: activeProfile === null ? null : activeProfile + 1,
        ...(profileCount > 0 ? { profileCount } : {}),
        connectionType: wireless ? "Wireless" : "Wired",
        connectionDetail: wireless ? "2.4 GHz receiver" : "Wired USB",
        debounceMs,
        ...(sleepRaw !== null ? { sleepTimeout: sleepRaw > 0 ? sleepRaw * TIMER_STEP_SECONDS : null } : {}),
        liftOffDistance,
        ...(liftOffScale !== undefined ? { liftOffScale } : {}),
        ...(liftOffStopCodes
          ? { supportedLiftOffDistances: (["Low", "Medium", "High"] as const).filter((stop) => liftOffStopCodes[stop] !== undefined) }
          : {}),
        ...(motionSync !== undefined ? { motionSync } : {}),
        ...(angleSnapping !== undefined ? { angleSnapping } : {}),
        ...(rippleControl !== undefined ? { rippleControl } : {}),
        ...(performanceMode !== undefined ? { performanceMode } : {}),
        ...(hyperMode !== undefined ? { hyperMode } : {}),
        ...(sensorState ?? {}),
        ...(turboMode !== undefined ? { turboMode } : {}),
        ...(longRangeMode !== undefined ? { longRangeMode } : {}),
        ...(receiverLedModes !== undefined ? { receiverLedModes } : {}),
        ...(dpiLighting ?? {}),
        ...(angleTuning !== undefined ? { angleTuning } : {}),
        buttonMappings,
        buttonOptions: TEEVOLUTION_SHARED_BUTTON_OPTIONS,
        firmware: [this.firmware],
      };
    });
  }

  private async readLiveStatus(previous: MouseStatus): Promise<MouseStatus> {
    const battery = lamzuAtlantisDecodeBattery(await this.request(COMMAND.batteryLevel));
    const pollingRaw = (await this.readField(FLASH.reportRate, 1))[0] ?? 0;
    // The DPI button and the vendor's configurator move the active stage
    // without telling this client, so the live sweep re-reads the index. The
    // stage list itself changes only through software, which drops the cache.
    const stages = previous.dpiStages ?? [];
    const stageIndex = Math.min(
      (await this.readField(FLASH.currentDpi, 1))[0] ?? previous.activeDpiStage ?? 0,
      Math.max(stages.length - 1, 0),
    );
    const dpi = stages[stageIndex];
    const pollingRateHz = this.decodePollingRate(pollingRaw) ?? previous.pollingRateHz;
    const wireless = this.isWireless();
    const sensorState = pollingRateHz !== previous.pollingRateHz
      ? await this.resolveSensorPerformanceState(pollingRateHz, wireless)
      : null;
    const receiverLedModes = wireless && this.supportsReceiverLedCommand() && previous.receiverLedModes === undefined
      ? await this.readReceiverLedModes()
      : undefined;
    return this.lastStatus = {
      ...previous,
      name: this.displayName(),
      batteryPercent: battery.percent,
      batteryVoltageMv: battery.millivolts,
      batteryState: battery.charging ? "Charging" : "Discharging",
      pollingRateHz,
      ...(sensorState ?? {}),
      ...(receiverLedModes !== undefined ? { receiverLedModes } : {}),
      ...(dpi === undefined ? {} : {
        activeDpiStage: stageIndex,
        dpi,
        dpiY: this.stagesY[stageIndex] ?? dpi,
      }),
    };
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    return await this.transaction(async () => {
      const supported = this.getSupportedPollingRates();
      const encoded = lamzuAtlantisEncodePollingRate(pollingRateHz, this.rateFamily());
      if (encoded === null || !supported.includes(pollingRateHz)) {
        throw new Error(`This mouse does not support ${pollingRateHz} Hz.`);
      }
      const confirmed = lamzuAtlantisDecodePollingRate(await this.writeByte(FLASH.reportRate, encoded), this.rateFamily());
      if (confirmed !== pollingRateHz) {
        throw new Error(`The mouse kept ${confirmed ?? "an unknown rate"} instead of ${pollingRateHz} Hz.`);
      }
      const sensorState = await this.resolveSensorPerformanceState(confirmed, this.isWireless());
      this.patch({ pollingRateHz: confirmed, ...(sensorState ?? {}) });
      return confirmed;
    });
  }

  private debounceMaxMs(): number {
    return this.product()?.maxDebounceMs ?? DEBOUNCE_MAX_MS;
  }

  private liftOffStopForCode(code: number | null): LiftOffDistance | null {
    const table = this.product()?.liftOffStopCodes;
    if (!table || code === null) return null;
    return (["Low", "Medium", "High"] as const).find((stop) => table[stop] === code) ?? null;
  }

  async setLiftOffDistance(value: LiftOffDistance): Promise<LiftOffDistance> {
    return await this.transaction(async () => {
      const stopCodes = this.product()?.liftOffStopCodes;
      if (stopCodes) {
        const code = stopCodes[value as "Low" | "Medium" | "High"];
        if (code === undefined) {
          throw new Error(`This mouse does not support a ${value.toLowerCase()} lift-off distance.`);
        }
        const confirmed = this.liftOffStopForCode(await this.writeByte(FLASH.liftOffDistance, code));
        if (confirmed !== value) {
          throw new Error(`The mouse kept a ${String(confirmed).toLowerCase()} lift-off distance instead of ${value.toLowerCase()}.`);
        }
        this.patch({ liftOffDistance: confirmed });
        return confirmed;
      }
      if (!this.supports("supportsLiftOffDistance")) {
        throw new Error("This mouse does not expose a configurable lift-off distance.");
      }
      const encoded = lamzuAtlantisEncodeLiftOffDistance(value);
      if (encoded === null) {
        throw new Error(`This mouse does not support a ${value.toLowerCase()} lift-off distance.`);
      }
      const confirmed = lamzuAtlantisDecodeLiftOffDistance(await this.writeByte(FLASH.liftOffDistance, encoded));
      if (confirmed !== value) {
        throw new Error(`The mouse kept a ${String(confirmed).toLowerCase()} lift-off distance instead of ${value.toLowerCase()}.`);
      }
      this.patch({ liftOffDistance: confirmed });
      return confirmed;
    });
  }

  /** The height-code setter for products with a lift-off scale (`liftOffMillimetres`). */
  async setLiftOffScale(code: number): Promise<number> {
    return await this.transaction(async () => {
      const millimetres = this.product()?.liftOffMillimetres;
      if (!millimetres) throw new Error("This mouse does not expose a lift-off scale.");
      if (lamzuAtlantisLiftOffScale(code, millimetres) === null) {
        throw new Error(`Lift-off must be a code between 1 and ${millimetres.length}.`);
      }
      const confirmed = await this.writeByte(FLASH.liftOffDistance, code);
      const scale = lamzuAtlantisLiftOffScale(confirmed, millimetres);
      if (confirmed !== code || !scale) {
        throw new Error(`The mouse kept lift-off code ${confirmed} instead of ${code}.`);
      }
      this.patch({ liftOffScale: scale, liftOffDistance: lamzuAtlantisNearestLiftOffStop(scale.millimetres) });
      return confirmed;
    });
  }

  async setAngleTuning(degrees: number): Promise<number> {
    return await this.transaction(async () => {
      if (this.product()?.supportsAngleTuning !== true) throw new Error("This mouse does not expose angle tuning.");
      const limit = this.product()?.angleTuningMaxDegrees ?? ANGLE_TUNING_MAX_DEGREES;
      if (!Number.isInteger(degrees) || Math.abs(degrees) > limit) {
        throw new Error(`Angle tuning must be a whole number of degrees between -${limit} and ${limit}.`);
      }
      let erased = false;
      if (this.product()?.angleTuningStartsErased) {
        const fields = await this.readAngleFields();
        if (fields === undefined) throw new Error("The mouse returned corrupt angle tuning fields.");
        erased = fields === "erased";
        if (erased) {
          // Initialize a neutral angle before enabling rotation, as tested on the Sora 4K.
          if (await this.writeCachedByte(FLASH.angleTune, 0) !== 0) throw new Error("Could not initialize angle tuning.");
        }
      }
      // The vendor configurator switches the feature on before its first angle
      // write and never switches it off again.
      if ((erased || (await this.readField(FLASH.angleTuneState, 1))[0] !== 1)
        && await this.writeCachedByte(FLASH.angleTuneState, 1) !== 1) {
        throw new Error("The mouse did not switch angle tuning on.");
      }
      const stored = await this.writeCachedByte(FLASH.angleTune, lamzuAtlantisEncodeAngleTuning(degrees));
      const confirmed = lamzuAtlantisDecodeAngleTuning(stored);
      if (confirmed !== degrees) throw new Error(`The mouse kept a ${confirmed} degree angle instead of ${degrees}.`);
      this.patch({ angleTuning: confirmed });
      return confirmed;
    });
  }

  /**
   * Restores the factory settings with CompX's ClearSetting. The mouse echoes
   * the command once its flash is rewritten, which can take seconds, so the
   * request goes out once with a long wait instead of being retried: a retry
   * would only erase it again. The cache is dropped before the request, since
   * it describes the settings being erased.
   */
  async factoryReset(): Promise<void> {
    await this.transaction(async () => {
      if (this.product()?.supportsFactoryReset !== true) {
        throw new Error("This mouse does not expose a settings restore.");
      }
      this.lastStatus = null;
      this.stagesY = [];
      this.longRangeState = undefined;
      await this.exchange(CLEAR_SETTINGS, 0, [], { timeoutMs: RESTORE_TIMEOUT_MS, attempts: 1 });
    });
  }

  async setDebounceTime(milliseconds: number): Promise<number> {
    return await this.transaction(async () => {
      const max = this.debounceMaxMs();
      if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > max) {
        throw new Error(`Debounce must be a whole number of milliseconds between 0 and ${max}.`);
      }
      const confirmed = await this.writeByte(FLASH.debounceTime, milliseconds);
      if (confirmed !== milliseconds) {
        throw new Error(`The mouse kept ${confirmed} ms of debounce instead of ${milliseconds} ms.`);
      }
      this.patch({ debounceMs: confirmed });
      return confirmed;
    });
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    return await this.transaction(async () => {
      if (!this.supports("supportsSleepTimeout")) {
        throw new Error("This mouse does not expose a configurable sleep timeout.");
      }
      if (!Number.isInteger(seconds)
        || seconds < TIMER_STEP_SECONDS
        || seconds > MAX_TIMER_SECONDS
        || seconds % TIMER_STEP_SECONDS !== 0) {
        throw new Error(`The sleep timeout must be a whole number of ${TIMER_STEP_SECONDS}-second steps up to ${MAX_TIMER_SECONDS} seconds.`);
      }
      const units = seconds / TIMER_STEP_SECONDS;
      const confirmed = (await this.writeByte(FLASH.sleepTime, units)) * TIMER_STEP_SECONDS;
      if (confirmed !== seconds) {
        throw new Error(`The mouse kept a ${confirmed} second sleep timeout instead of ${seconds} seconds.`);
      }
      this.patch({ sleepTimeout: confirmed });
      if (this.product()?.mirrorSleepToPerformanceTime === true) {
        const mirrored = await this.writeByte(FLASH.performanceTime, units);
        if (mirrored !== units) {
          throw new Error(`The mouse kept ${mirrored * TIMER_STEP_SECONDS} seconds in its performance timer instead of ${seconds}.`);
        }
      }
      return confirmed;
    });
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    if (!this.supports("supportsMotionSync")) throw new Error("This mouse does not expose Motion Sync.");
    return await this.setFlag(FLASH.motionSync, enabled, "motionSync", "Motion Sync");
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    if (!this.supports("supportsAngleSnapping")) throw new Error("This mouse does not expose angle snapping.");
    return await this.setFlag(FLASH.angleSnapping, enabled, "angleSnapping", "angle snapping");
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    if (!this.supports("supportsRippleControl")) throw new Error("This mouse does not expose ripple control.");
    return await this.setFlag(FLASH.rippleControl, enabled, "rippleControl", "ripple control");
  }

  async setLongRangeMode(enabled: boolean): Promise<boolean> {
    if (!this.supportsLongDistanceCommand()) {
      throw new Error("This mouse does not expose a long-distance mode.");
    }
    return await this.transaction(async () => {
      await this.request(0x16, 0, [enabled ? 1 : 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      this.longRangeState = enabled;
      this.patch({ longRangeMode: enabled });
      return enabled;
    });
  }

  private async readDpiLighting(): Promise<
    { dpiLedMode: number; dpiLedBrightness: number; dpiLedSpeed: number } | undefined
  > {
    const fields = await this.readRaw(FLASH_DPI_LED_MODE, FLASH_DPI_LED_ENABLED - FLASH_DPI_LED_MODE + 2);
    const values: number[] = [];
    for (let offset = 0; offset < fields.length; offset += 2) {
      const field = fields.subarray(offset, offset + 2);
      if (!lamzuAtlantisFieldIsIntact(field)) return undefined;
      values.push(field[0] ?? 0);
    }
    const [mode = 1, brightness = 0, speed = 0, enabled = 0] = values;
    return {
      dpiLedMode: teevolutionDecodeDpiLightMode(mode, enabled),
      dpiLedBrightness: teevolutionDecodeDpiLightBrightness(brightness),
      dpiLedSpeed: Math.min(5, Math.max(1, speed || 3)),
    };
  }

  private async writeVerifiedByte(address: number, target: number, label: string): Promise<void> {
    const stored = await this.writeByte(address, target);
    if (stored !== target) {
      throw new Error(`The mouse kept ${label} at ${stored} instead of ${target}.`);
    }
  }

  async setDpiLighting(
    mode: number,
    brightness: number,
    speed: number,
  ): Promise<{ mode: number; brightness: number; speed: number }> {
    if (!this.supportsDpiLighting()) {
      throw new Error("This mouse does not expose DPI LED lighting.");
    }
    if (!Number.isInteger(mode) || mode < 0 || mode > 2) {
      throw new Error("DPI LED mode must be 0 (Off), 1 (Always On), or 2 (Breathing).");
    }
    if (!Number.isInteger(brightness) || brightness < 1 || brightness > 10) {
      throw new Error("DPI LED brightness must be between 1 and 10.");
    }
    if (!Number.isInteger(speed) || speed < 1 || speed > 5) {
      throw new Error("DPI LED speed must be between 1 and 5.");
    }
    return await this.transaction(async () => {
      try {
        if (mode === 0) {
          await this.writeVerifiedByte(FLASH_DPI_LED_ENABLED, 0, "DPI LED enable");
          const stored = await this.readDpiLighting();
          if (!stored) throw new Error("The mouse returned corrupt DPI LED settings.");
          this.patch(stored);
          return { mode: stored.dpiLedMode, brightness: stored.dpiLedBrightness, speed: stored.dpiLedSpeed };
        }
        await this.writeVerifiedByte(FLASH_DPI_LED_MODE, mode, "DPI LED mode");
        await this.writeVerifiedByte(
          FLASH_DPI_LED_BRIGHTNESS,
          teevolutionEncodeDpiLightBrightness(brightness),
          "DPI LED brightness",
        );
        await this.writeVerifiedByte(FLASH_DPI_LED_SPEED, speed, "DPI LED speed");
        await this.writeVerifiedByte(FLASH_DPI_LED_ENABLED, 1, "DPI LED enable");
        this.patch({ dpiLedMode: mode, dpiLedBrightness: brightness, dpiLedSpeed: speed });
        return { mode, brightness, speed };
      } catch (error) {
        this.lastStatus = null;
        throw error;
      }
    });
  }

  private async readReceiverLedModes(): Promise<[number, number, number] | undefined> {
    if (Date.now() < this.nextReceiverLedReadAt) return undefined;
    const modes = await this.requestReceiverLedModes().catch(() => undefined);
    if (!modes && !this.closed) this.nextReceiverLedReadAt = Date.now() + IDENTIFY_RETRY_MS;
    return modes;
  }

  private async requestReceiverLedModes(): Promise<[number, number, number] | undefined> {
    const [first = 0, second = 0, third = 0] = await this.request(0x2d, 0, []);
    const modes: [number, number, number] = [first, second, third];
    return modes.every((mode) => mode <= 3) ? modes : undefined;
  }

  async setReceiverLedModes(modes: readonly [number, number, number]): Promise<[number, number, number]> {
    if (!this.supportsReceiverLedCommand() || !this.isWireless()) {
      throw new Error("This mouse does not expose wireless receiver LED modes.");
    }
    const snapshot: [number, number, number] = [modes[0], modes[1], modes[2]];
    if (modes.length !== 3 || snapshot.some((mode) => !Number.isInteger(mode) || mode < 0 || mode > 3)) {
      throw new Error("Receiver LED modes must be three integers from 0 to 3.");
    }
    return await this.transaction(async () => {
      try {
        await this.request(0x2c, 0, [snapshot[0], snapshot[1], snapshot[2], 0, 0, 0, 0, 0, 0, 0]);
        let stored = await this.requestReceiverLedModes();
        for (let attempt = 1; attempt < RECEIVER_LED_CONFIRM_ATTEMPTS && stored?.join() !== snapshot.join(); attempt += 1) {
          await new Promise((resolve) => globalThis.setTimeout(resolve, RECEIVER_LED_SETTLE_MS));
          stored = await this.requestReceiverLedModes();
        }
        if (stored?.join() !== snapshot.join()) {
          throw new Error(`The receiver kept LED modes ${stored?.join(", ") ?? "unknown"} instead of ${snapshot.join(", ")}.`);
        }
        this.nextReceiverLedReadAt = 0;
        this.patch({ receiverLedModes: snapshot });
        return snapshot;
      } catch (error) {
        this.lastStatus = null;
        throw error;
      }
    });
  }

  async setPerformanceMode(enabled: boolean): Promise<boolean> {
    if (!this.supports("supportsPerformanceMode")) throw new Error("This mouse does not expose performance mode.");
    const turboAddress = this.turboModeAddress();
    if (enabled || turboAddress === null || !this.linksTurboToPerformanceMode()) {
      return await this.setFlag(FLASH.performanceState, enabled, "performanceMode", "competition mode");
    }
    // Linked: turbo only runs under performance mode, so switching that off
    // takes turbo with it rather than leaving a stored turbo byte the mouse
    // would act on later.
    return await this.transaction(async () => {
      await this.writeLinkedFlags(
        { address: turboAddress, field: "turboMode", label: "turbo mode" },
        { address: FLASH.performanceState, field: "performanceMode", label: "competition mode" },
        false,
      );
      return false;
    });
  }

  async setHyperMode(enabled: boolean): Promise<boolean> {
    if (!this.supports("supportsHyperMode")) throw new Error("This mouse does not expose a high-performance mode.");
    return await this.setFlag(FLASH.highPerformance, enabled, "hyperMode", "high performance");
  }

  async setSensorMode(mode: "Eco" | "High" | "Ultra"): Promise<"Eco" | "High" | "Ultra"> {
    if (!this.supportsSensorPerformanceMode()) {
      throw new Error("This mouse does not expose a sensor performance mode.");
    }
    if (mode === "Ultra") {
      throw new Error("Corded mode is automatic at 2,000 Hz or higher and cannot be selected manually.");
    }
    return await this.transaction(async () => {
      if (!this.isWireless()) {
        throw new Error("Sensor performance mode is locked to Corded over a wired connection.");
      }
      const pollingRaw = (await this.readField(FLASH.reportRate, 1))[0] ?? 0;
      const pollingRateHz = this.decodePollingRate(pollingRaw) ?? this.getSupportedPollingRates()[0] ?? 1000;
      if (pollingRateHz >= 2000) {
        throw new Error("Sensor performance mode is locked to Corded at 2,000 Hz or higher.");
      }
      const target = mode === "Eco" ? 0 : 1;
      const stored = await this.writeByte(FLASH.highPerformance, target);
      const confirmed: "Eco" | "High" = stored === 0 ? "Eco" : "High";
      if (stored !== target) {
        throw new Error(`The mouse left sensor mode on ${confirmed === "Eco" ? "LP" : "HP"}.`);
      }
      this.patch({ sensorMode: confirmed, sensorModeEditable: true });
      return confirmed;
    });
  }

  /**
   * 20,000 FPS sensor scanning, shown as the shared "turbo mode" switch. It
   * only runs under performance mode. Where the two are linked, turning turbo
   * on turns performance mode on first; otherwise it is refused until
   * performance mode is on.
   */
  async setTurboMode(enabled: boolean): Promise<boolean> {
    return await this.transaction(async () => {
      const address = this.turboModeAddress();
      if (address === null) throw new Error("This mouse does not expose a turbo frame-rate mode.");
      if (
        enabled
        && this.requiresPerformanceModeForTurbo()
        && (await this.readField(FLASH.performanceState, 1))[0] !== 1
      ) {
        if (!this.linksTurboToPerformanceMode()) {
          throw new Error("20,000 FPS mode requires performance mode to be turned on first.");
        }
        await this.writeLinkedFlags(
          { address: FLASH.performanceState, field: "performanceMode", label: "competition mode" },
          { address, field: "turboMode", label: "turbo mode" },
          true,
        );
        return true;
      }
      const confirmed = (await this.writeByte(address, enabled ? 1 : 0)) === 1;
      if (confirmed !== enabled) throw new Error(`The mouse left turbo mode ${confirmed ? "on" : "off"}.`);
      this.patch({ turboMode: confirmed });
      return confirmed;
    });
  }

  async setDpi(dpi: number): Promise<number> {
    return await this.transaction(async () => {
      const stage = this.lastStatus?.activeDpiStage
        ?? (await this.readField(FLASH.currentDpi, 1))[0]
        ?? 0;
      return await this.writeStage(stage, dpi);
    });
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return await this.transaction(() => this.writeStage(stage, dpi));
  }

  protected async writeStageAxes(stage: number, dpiX: number, dpiY: number): Promise<{ x: number; y: number }> {
    return await this.transaction(async () => {
      const maxStages = this.maximumDpiStages();
      if (!Number.isInteger(stage) || stage < 0 || stage >= maxStages) {
        throw new Error(`This mouse has no DPI stage ${stage + 1}.`);
      }
      const minDpi = this.minimumDpi();
      const maxDpi = this.maximumDpi();
      const dpiStep = this.dpiStep();
      for (const value of [dpiX, dpiY]) {
        if (!Number.isInteger(value) || value < minDpi || value > maxDpi || (value - minDpi) % dpiStep !== 0) {
          throw new Error(`DPI must be between ${minDpi} and ${maxDpi} in ${dpiStep}-DPI steps.`);
        }
      }
      const address = this.dpiStageAddress(stage);
      const record = this.encodeDpiStage(dpiX, dpiY);
      try {
        await this.write(address, record);
        const stored = this.decodeDpiStage(await this.readRaw(address, this.dpiStageStride()));
        if (!stored || stored.x !== dpiX || stored.y !== dpiY) {
          throw new Error(`The mouse stored ${stored ? `${stored.x}×${stored.y}` : "an invalid stage"} instead of ${dpiX}×${dpiY} DPI.`);
        }
        const stages = this.lastStatus?.dpiStages ? [...this.lastStatus.dpiStages] : undefined;
        if (stages && stage < stages.length) stages[stage] = stored.x;
        if (stage < this.stagesY.length) this.stagesY[stage] = stored.y;
        const stagesY = this.lastStatus?.dpiStagesY ? [...this.lastStatus.dpiStagesY] : undefined;
        if (stagesY && stage < stagesY.length) stagesY[stage] = stored.y;
        this.patch({
          ...(stages ? { dpiStages: stages } : {}),
          ...(stagesY ? { dpiStagesY: stagesY } : {}),
          ...(this.lastStatus?.activeDpiStage === stage ? { dpi: stored.x, dpiY: stored.y } : {}),
        });
        return stored;
      } catch (error) {
        this.lastStatus = null;
        this.stagesY = [];
        throw error;
      }
    });
  }

  private async writeStage(stage: number, dpi: number): Promise<number> {
    const maxStages = this.maximumDpiStages();
    if (!Number.isInteger(stage) || stage < 0 || stage >= maxStages) {
      throw new Error(`This mouse has no DPI stage ${stage + 1}.`);
    }
    const minDpi = this.minimumDpi();
    const maxDpi = this.maximumDpi();
    const dpiStep = this.dpiStep();
    if (!Number.isInteger(dpi) || dpi < minDpi || dpi > maxDpi || (dpi - minDpi) % dpiStep !== 0) {
      throw new Error(`DPI must be between ${minDpi} and ${maxDpi} in ${dpiStep}-DPI steps.`);
    }
    const address = this.dpiStageAddress(stage);
    // Both encoders return the stage's bytes with their checksum already in
    // place, so this writes them as-is rather than re-sealing. Each writes one
    // value to both axes, so a stage the vendor app had set to separate x and
    // y is flattened here; asymmetric writes are not attempted without
    // hardware to confirm the flags layout for them.
    const record = this.encodeDpiStage(dpi);
    try {
      await this.write(address, record);
      const stored = this.decodeDpiStage(await this.readRaw(address, this.dpiStageStride()));
      const confirmed = stored?.x ?? null;
      if (confirmed !== dpi) {
        throw new Error(`The mouse kept ${confirmed?.toLocaleString("en-US") ?? "an unknown DPI"} instead of ${dpi.toLocaleString("en-US")}.`);
      }
      const stages = this.lastStatus?.dpiStages?.slice();
      if (stages && stage < stages.length) stages[stage] = confirmed;
      // The encoder wrote one value to both axes, so Y moved with X.
      if (stage < this.stagesY.length) this.stagesY[stage] = confirmed;
      const stagesY = this.lastStatus?.dpiStagesY?.slice();
      if (stagesY && stage < stagesY.length) stagesY[stage] = confirmed;
      this.patch({
        ...(stages ? { dpiStages: stages } : {}),
        ...(stagesY ? { dpiStagesY: stagesY } : {}),
        ...(this.lastStatus?.activeDpiStage === stage ? { dpi: confirmed, dpiY: confirmed } : {}),
      });
      return confirmed;
    } catch (error) {
      this.lastStatus = null;
      this.stagesY = [];
      throw error;
    }
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    return await this.transaction(async () => {
      const count = (await this.readField(FLASH.dpiStageCount, 1))[0] ?? 1;
      if (!Number.isInteger(stage) || stage < 0 || stage >= count) {
        throw new Error(`This mouse has no DPI stage ${stage + 1}.`);
      }
      const confirmed = await this.writeByte(FLASH.currentDpi, stage);
      if (confirmed !== stage) {
        throw new Error(`The mouse stayed on DPI stage ${confirmed + 1} instead of ${stage + 1}.`);
      }
      // Both axes belong to the newly selected stage; carrying the old Y over
      // would report this stage's X beside the previous stage's Y.
      this.patch({
        activeDpiStage: confirmed,
        ...(this.lastStatus?.dpiStages?.[confirmed] !== undefined
          ? { dpi: this.lastStatus.dpiStages[confirmed] }
          : {}),
        ...(this.stagesY[confirmed] !== undefined ? { dpiY: this.stagesY[confirmed] } : {}),
      });
      return confirmed;
    });
  }

  async setDpiStageCount(count: number): Promise<number> {
    return await this.transaction(async () => {
      const maxStages = this.maximumDpiStages();
      if (!Number.isInteger(count) || count < 1 || count > maxStages) {
        throw new Error(`This mouse supports between 1 and ${maxStages} DPI stages.`);
      }
      // Dropped before the write, not after: if the verification read fails
      // the mouse has still changed, and a cache kept through that failure
      // would describe a stage list that no longer exists.
      this.lastStatus = null;
      this.stagesY = [];
      this.longRangeState = undefined;
      const confirmed = await this.writeByte(FLASH.dpiStageCount, count);
      if (confirmed !== count) {
        throw new Error(`The mouse kept ${confirmed} DPI stages instead of ${count}.`);
      }
      // Dropping stages can strand the active index past the end of the list.
      const active = (await this.readField(FLASH.currentDpi, 1))[0] ?? 0;
      if (active >= confirmed) await this.writeByte(FLASH.currentDpi, confirmed - 1);
      return confirmed;
    });
  }

  async setDpiStageColor(stage: number, color: string): Promise<string> {
    return await this.transaction(async () => {
      // Without this bound the stage index scales straight into a flash address:
      // stage -8 lands on the DPI stages at 12, stage 13 on the button actions
      // at 96, and the colour reads back cleanly from wherever it landed.
      if (!Number.isInteger(stage) || stage < 0 || stage >= this.maximumDpiStages()) {
        throw new Error(`This mouse has no DPI stage ${stage + 1}.`);
      }
      const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
      if (!match) throw new Error(`${color} is not a #rrggbb colour.`);
      const wanted = match[1]!.toLowerCase();
      const address = FLASH.dpiStageColors + stage * STAGE_STRIDE;
      await this.writeField(address, [0, 2, 4].map((offset) => Number.parseInt(wanted.slice(offset, offset + 2), 16)));
      const stored = await this.readField(address, 3);
      const confirmed = `#${[...stored].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
      if (confirmed !== `#${wanted}`) throw new Error(`The mouse kept ${confirmed} instead of #${wanted}.`);
      const colors = this.lastStatus?.dpiStageColors?.slice();
      if (colors && stage < colors.length) colors[stage] = confirmed;
      if (colors) this.patch({ dpiStageColors: colors });
      return confirmed;
    });
  }

  /** Same key-function records as Teevolution, at the same address. */
  async setButtonMapping(button: string, action: string): Promise<void> {
    await this.transaction(async () => {
      // Each record carries its own checksum, so like a DPI stage it is
      // written as-is rather than sealed.
      const confirmed = await teevolutionRemapButton(
        (address, length) => this.readRaw(address, length),
        (address, data) => this.write(address, [...data]),
        button,
        action,
        { actions: TEEVOLUTION_SHARED_BUTTON_OPTIONS },
      );
      const mappings = this.lastStatus?.buttonMappings;
      if (confirmed && mappings) this.patch({ buttonMappings: { ...mappings, [button]: confirmed } });
    });
  }

  async setProfile(profile: number): Promise<number> {
    return await this.transaction(async () => {
      const profileCount = this.onboardProfileCount();
      if (profileCount < 1) throw new Error("This mouse does not expose firmware-managed profiles.");
      if (!Number.isInteger(profile) || profile < 1 || profile > profileCount) {
        throw new Error(`This mouse has profiles 1 to ${profileCount}.`);
      }
      // Every cached field — DPI stages, colours, active stage, the toggles —
      // describes the profile we are leaving, and setDpi trusts the cached
      // active stage. Dropped before the write, so a failed verification read
      // cannot leave the old profile's settings looking current.
      this.lastStatus = null;
      this.stagesY = [];
      this.longRangeState = undefined;
      await this.request(WRITE_ACTIVE_PROFILE, 0, [profile - 1]);
      const confirmed = ((await this.request(COMMAND.getCurrentConfig))[0] ?? 0) + 1;
      if (confirmed !== profile) {
        throw new Error(`The mouse stayed on profile ${confirmed} instead of ${profile}.`);
      }
      return confirmed;
    });
  }

  // Live polls reuse angles and flags. A write may reach flash even when its
  // acknowledgement or verification read fails, so refresh on the next poll.
  private async writeCachedByte(address: number, value: number): Promise<number> {
    let confirmed: number | undefined;
    try {
      confirmed = await this.writeByte(address, value);
      return confirmed;
    } finally {
      if (confirmed !== value) this.lastStatus = null;
    }
  }

  private async setFlag(
    address: number,
    enabled: boolean,
    field: "motionSync" | "angleSnapping" | "rippleControl" | "performanceMode" | "hyperMode" | "longRangeMode",
    label: string,
  ): Promise<boolean> {
    return await this.transaction(async () => {
      const confirmed = (await this.writeCachedByte(address, enabled ? 1 : 0)) === 1;
      if (confirmed !== enabled) throw new Error(`The mouse left ${label} ${confirmed ? "on" : "off"}.`);
      this.patch({ [field]: confirmed });
      return confirmed;
    });
  }

  /**
   * Sets two linked one-byte flags to `value`, `first` then `second`, as one
   * change. Each write is read back. If `second` does not take, `first` is put
   * back to the byte it held before, so a failure never leaves one switch
   * changed without the other. The caller holds the transaction.
   */
  private async writeLinkedFlags(first: LinkedFlag, second: LinkedFlag, value: boolean): Promise<void> {
    const target = value ? 1 : 0;
    const state = value ? "off" : "on";
    const before = (await this.readRaw(first.address, 1))[0] ?? 0;
    if ((await this.writeByte(first.address, target)) !== target) {
      throw new Error(`The mouse left ${first.label} ${state}.`);
    }
    let secondTook = false;
    let failure: unknown = null;
    try {
      secondTook = (await this.writeByte(second.address, target)) === target;
    } catch (error) {
      failure = error;
    }
    if (!secondTook) {
      let restored = true;
      try {
        restored = (await this.writeByte(first.address, before)) === before;
      } catch {
        restored = false;
      }
      const cause = failure instanceof Error ? ` (${failure.message})` : "";
      throw new Error(restored
        ? `The mouse left ${second.label} ${state}${cause}, so ${first.label} was put back.`
        : `The mouse left ${second.label} ${state}${cause}, and ${first.label} could not be put back.`);
    }
    this.patch({ [first.field]: value, [second.field]: value });
  }

  private async readAngleTuning(): Promise<number | undefined> {
    const fields = await this.readAngleFields();
    return fields === "erased" ? 0 : fields;
  }

  // The vendor configurator requires both seals before showing the slider.
  // Only models known to ship with erased angle fields can start at zero.
  private async readAngleFields(): Promise<number | "erased" | undefined> {
    const stateOffset = FLASH.angleTuneState - FLASH.angleTune;
    const fields = await this.readRaw(FLASH.angleTune, stateOffset + 2);
    if (fields.length !== stateOffset + 2) return undefined;
    const angle = fields.subarray(0, 2);
    const state = fields.subarray(stateOffset, stateOffset + 2);
    if (this.product()?.angleTuningStartsErased && state.every((byte) => byte === 0xff)) {
      // A disconnect after writing the sealed zero can leave the enable field erased.
      if (angle.every((byte) => byte === 0xff) || (angle[0] === 0 && lamzuAtlantisFieldIsIntact(angle))) return "erased";
    }
    if (!lamzuAtlantisFieldIsIntact(angle) || !lamzuAtlantisFieldIsIntact(state)) return undefined;
    return lamzuAtlantisDecodeAngleTuning(angle[0] ?? 0);
  }

  protected patch(changes: Partial<MouseStatus>): void {
    if (this.lastStatus) this.lastStatus = { ...this.lastStatus, ...changes };
  }

  /**
   * Writes one field byte and returns what the mouse reports afterwards. The
   * write and its read-back are one transaction: interleaved with another
   * setter for the same field, this would otherwise read the other value back
   * and report a failure the mouse never made.
   */
  private async writeByte(address: number, value: number): Promise<number> {
    await this.writeField(address, [value]);
    return (await this.readField(address, 1))[0] ?? 0;
  }

  protected async writeField(address: number, values: readonly number[]): Promise<void> {
    await this.write(address, lamzuAtlantisSealField([...values]));
  }

  private async write(address: number, bytes: readonly number[]): Promise<void> {
    await this.exchange(COMMAND.writeFlashData, address, bytes);
  }

  /**
   * Reads a flash field together with the checksum byte stored after it, and
   * refuses the value unless the pair checksums out.
   */
  private async readField(address: number, length: number): Promise<Uint8Array> {
    const field = await this.readRaw(address, length + 1);
    if (!lamzuAtlantisFieldIsIntact(field)) {
      throw new Error(`The mouse returned a corrupt value from address ${address}.`);
    }
    return field.subarray(0, length);
  }

  protected async readRaw(address: number, length: number): Promise<Uint8Array> {
    if (length > MAX_PAYLOAD) throw new Error("A CompX flash read spans at most 10 bytes.");
    const payload = await this.exchange(COMMAND.readFlashData, address, new Array(length).fill(0));
    return payload.subarray(0, length);
  }

  /**
   * Serializes a whole public operation, not a single packet.
   *
   * Queueing per exchange is not enough: a setter is a write followed by a
   * read-back, and two concurrent setters for the same field would interleave
   * as write(a), write(b), read(b), read(b) — the first setter then throws
   * about a value the mouse did accept.
   *
   * Every public method holds this exactly once and works through the
   * unqueued helpers below it, so there is no reentrancy to detect. An
   * "am I nested?" flag cannot work here: it says only that *someone* owns
   * the lock, so an unrelated caller arriving mid-operation would read it as
   * nesting, run inline, and overwrite the in-flight exchange's reply
   * callback.
   */
  protected async transaction<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => undefined);
    return await run;
  }

  /** Drops model-dependent cached status so the next poll publishes fresh limits. */
  protected invalidateStatus(): void {
    this.lastStatus = null;
    this.stagesY = [];
    this.longRangeState = undefined;
  }

  /**
   * Runs at the start of every full status read, inside the transaction and
   * before the name is computed, so a subclass can tell models apart that share
   * a product id. The default has nothing to ask.
   */
  protected async identify(): Promise<void> {
    await this.identifyModel();
  }

  /** Unqueued: the caller already holds the transaction lock. */
  private async identifyModel(): Promise<void> {
    // Subclasses with their own catalog (Scyrox, Noir) are not Lamzu models,
    // and a cable already names itself through its product string.
    if (this.productOverride || this.midSettled || Date.now() < this.nextMidQueryAt) return;
    if (!this.product()?.wireless) {
      this.midSettled = true;
      return;
    }
    try {
      const reply = await this.request(HANDSHAKE_COMMAND, 0, scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY));
      // Any reply settles it: asking again would get the same answer.
      this.midSettled = true;
      const identity = scyroxDecodeHandshake(reply);
      if (identity?.cid === LAMZU_ATLANTIS_CID) this.handshakeModel = LAMZU_ATLANTIS_MODELS_BY_MID.get(identity.mid);
    } catch {
      // A mouse asleep behind its receiver does not answer; ask on a later read.
      this.nextMidQueryAt = Date.now() + this.midRetryMs;
    }
  }

  /** Unqueued: the caller already holds the transaction lock. */
  protected async request(
    command: number,
    address = 0,
    payload: readonly number[] = [],
    options?: { timeoutMs?: number; attempts?: number },
  ): Promise<Uint8Array> {
    return await this.exchange(command, address, payload, options);
  }

  private async exchange(
    command: number,
    address: number,
    payload: readonly number[],
    { timeoutMs = RESPONSE_TIMEOUT_MS, attempts = RESPONSE_ATTEMPTS } = {},
  ): Promise<Uint8Array> {
    if (this.closed) throw new Error("The connection to the mouse was closed.");
    await this.ensureOpen();
    const request = lamzuAtlantisEncodeRequest({ command, address, payload });
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (this.closed) throw new Error("The connection to the mouse was closed.");
      const reply = await this.sendAndWait(request, command, address, timeoutMs);
      if (this.closed) throw new Error("The connection to the mouse was closed.");
      if (!reply) continue;
      if (reply.error !== 0) {
        throw new Error(`Command 0x${command.toString(16).padStart(2, "0")} failed with status ${reply.error}.`);
      }
      return reply.payload;
    }
    throw new Error(
      `Command 0x${command.toString(16).padStart(2, "0")} got no answer — the mouse may be asleep or out of range.`,
    );
  }

  /**
   * A reply that does not match is skipped rather than treated as a failure.
   *
   * Matching on the command alone is not enough: every flash access shares
   * command 0x08 (or 0x07), so after a timed-out attempt a late reply would
   * satisfy the *next* request for a different address — a read of the
   * debounce byte could return the motion-sync byte, and a setter's read-back
   * would then verify against the wrong field. Every reply echoes the address
   * it was asked for, so flash replies are matched on it too.
   */
  private async sendAndWait(request: Uint8Array<ArrayBuffer>, command: number, address: number, timeoutMs: number) {
    const addressed = command === COMMAND.readFlashData || command === COMMAND.writeFlashData;
    return await new Promise<ReturnType<typeof lamzuAtlantisDecodeReply>>((resolve) => {
      let settled = false;
      const finish = (value: ReturnType<typeof lamzuAtlantisDecodeReply>) => {
        if (settled) return;
        settled = true;
        this.pending = null;
        this.abortPending = null;
        globalThis.clearTimeout(timer);
        resolve(value);
      };
      const timer = globalThis.setTimeout(() => finish(null), timeoutMs);
      this.abortPending = () => finish(null);
      this.pending = (body) => {
        const reply = lamzuAtlantisDecodeReply(body);
        if (!reply || reply.command !== command) return;
        if (addressed && reply.address !== address) return;
        finish(reply);
      };
      this.device.sendReport(REPORT_ID, request).catch(() => finish(null));
    });
  }
}
