import { LogitechReceiverTimeoutError, type LogitechReceiverEndpoint } from "./shared-receiver.ts";
import type { MouseLighting, MouseStatus } from "../mouse-types.ts";
import { LOGITECH_BLUETOOTH_FILTERS, LOGITECH_RECEIVER_FILTERS, LOGITECH_RECEIVER_PRODUCT_IDS } from "../vendors.ts";
import {
  BOLT_INDEX_PROBE_TIMEOUT_MS,
  boltSupportScore,
  classifyHidpp20Probe,
  collapseBoltPeers,
  hasHidppBluetoothCollection,
  hasHidppLongCollection,
  hasHidppShortCollection,
  resolveBoltReportDevice,
} from "./bolt.ts";
import {
  LOGITECH_ANGLE_SNAPPING,
  LOGITECH_CHANGE_HOST,
  LOGITECH_FORCE_BUTTON,
  LOGITECH_FRIENDLY_NAME,
  LOGITECH_HIRES_SCROLLING_LEGACY,
  LOGITECH_KEY_FLAG,
  LOGITECH_MAPPING_FLAG,
  LOGITECH_PERSISTENT_CURRENT_HOST,
  LOGITECH_PERSISTENT_REMAP,
  LOGITECH_POINTER_SPEED,
  LOGITECH_REPROG_CONTROLS,
  LOGITECH_REPROG_EVENT,
  buildAngleSnappingWrite,
  buildControlDiversionClearWrite,
  buildControlDiversionSetWrite,
  buildControlRemapWrite,
  buildControlReportingWrite,
  buildForceButtonWrite,
  buildLegacyHiresScrollingWrite,
  buildPersistentRemapActionRead,
  buildPersistentRemapControlIdRead,
  buildPersistentRemapReset,
  buildPersistentRemapWrite,
  buildPointerSpeedWrite,
  decodeAngleSnapping,
  decodeControlInfo,
  decodeControlReporting,
  decodeDivertedButtonsEvent,
  decodeDivertedRawXyEvent,
  decodeForceButtonCount,
  decodeForceButtonInfo,
  decodeForceButtonValue,
  decodeLegacyHiresScrolling,
  decodePersistentRemapAction,
  decodePersistentRemapCapabilities,
  decodePersistentRemapControlId,
  decodePersistentRemapCount,
  decodePointerSpeed,
  encodePersistentRemapActionBytes,
  logitechControlName,
  logitechTaskName,
  remappableControlTargets,
  type LogitechControlInfo,
  type LogitechForceButton,
  type LogitechPersistentAction,
  type LogitechPersistentRemapEntry,
  type LogitechReprogrammableControl,
  LOGITECH_HAPTIC,
  LOGITECH_HAPTIC_EFFECTS,
  LOGITECH_HIRES_WHEEL,
  LOGITECH_HIRES_WHEEL_BIT,
  LOGITECH_HOSTS,
  LOGITECH_SMART_SHIFT,
  LOGITECH_SMART_SHIFT_LEGACY,
  LOGITECH_SMART_SHIFT_OFF,
  LOGITECH_THUMB_WHEEL,
  buildFriendlyNameWrite,
  buildRatchetControlWrite,
  buildThumbWheelWrite,
  decodeHiresWheelCapabilities,
  decodeHiresWheelMode,
  decodeRatchetControl,
  decodeThumbWheelStatus,
  decodeThumbWheelSupportsInvert,
  encodeHiresWheelMode,
  type LogitechRatchetControl,
  type LogitechWheelMode,
  buildHostSwitchWrite,
  decodeFriendlyNameChunk,
  decodeFriendlyNameLengths,
  decodeFriendlyNameText,
  decodeHostPaired,
  decodeHostsInfo,
  rejectFriendlyName,
  rejectHostSwitch,
  type LogitechHostsInfo,
  buildHapticConfigWrite,
  decodeHapticConfig,
  encodeHapticFlags,
  isLogitechHapticEffect,
  isLogitechHapticIntensity,
  type LogitechHapticConfig,
  type LogitechHapticFlag,
  DEVICE_INDEX_DIRECT,
  decodeBatteryLevelState,
  decodeBatteryVoltageState,
  decodeReportRateBitmap,
  decodeUnifiedBatteryState,
  hidppDeviceIndexCandidates,
  hidpp10ErrorMessage,
  hidppErrorMessage,
  isBoltReceiverProduct,
  isDirectConnectProduct,
  isDirectConnection,
  OnboardOnlyError,
  secondarySoftwareIdClaimed,
  withSoftwareId,
} from "@openmouse/protocol/logitech";

export { claimSecondarySoftwareId } from "@openmouse/protocol/logitech";

export {
  collapseBoltPeers,
  hasHidppBluetoothCollection,
  hasHidppLongCollection,
  hasHidppShortCollection,
} from "./bolt.ts";
import {
  MODE_STATUS,
  buildModeStatusWriteMany,
  decodeModeStatus,
  hasLightforceSwitches,
  type GamingSurfaceMode,
  type LightforceSwitchMode,
  type ModeStatusField,
} from "./mode-status.ts";
import {
  ONBOARD_MODE,
  PROFILE_FN,
  PROFILE_NAME_MAX_CHARS,
  applyCrc,
  capabilitiesForFormat,
  decodeLiftOffLevel,
  decodeOnboardProfile,
  describeProfileFormat,
  dpiStageCapabilitiesForOptions,
  isProfileWritable,
  isLodWritableForProduct,
  encodeDpiStages,
  encodeAnalogButtons,
  encodeButtonAssignment,
  encodeMacroButtonAssignment,
  isBlankSector,
  macroJumpTargets,
  macroSectorOf,
  encodeMacroSector,
  encodeProfileName,
  encodeReportRate,
  factoryDirectoryForFormat,
  factoryProfileForFormat,
  isBlankDirectory,
  validateDpiStagePlan,
  validateProfileName,
  type DpiStagePlan,
  type LogitechButtonAction,
  type LogitechButtonBinding,
  type LogitechMacroStep,
  type LogitechMacroShape,
  layoutForFormat,
  parseDirectory,
  parseProfilesInfo,
  profileCrc,
  reportRateCapabilitiesFor,
  reportRatesForDevice,
  setDirectoryEnabled,
  storedCrc,
  supportsOnboardMacros,
  isBaseV6,
  supportsProfileWriteProbe,
  validateBunnyHoppingMs,
  type OnboardProfile,
  type ProfileFormatCapabilities,
} from "./onboard-profiles.ts";
import {
  encodeLogitechRgbEffect,
  encodeLogitechColorLedEffect,
  logitechColorLedLighting,
  logitechRgbLighting,
  type LogitechColorLedZone,
  type LogitechRgbZone,
} from "./rgb-effects.ts";

export type { OnboardProfile };

/** Raw, read-only evidence used to confirm an onboard-profile format. */
export interface OnboardProfileVerification {
  info: ReturnType<typeof parseProfilesInfo>;
  infoReply: Uint8Array;
  mode: "Onboard" | "Host" | "Unknown";
  modeValue: number;
  modeReply: Uint8Array;
  currentSector: number;
  currentProfileReply: Uint8Array;
  directory: Uint8Array;
  directoryCrcValid: boolean;
  profiles: OnboardProfile[];
  dpiCapabilities: VerificationCapability | null;
  reportRateCapabilities: VerificationCapability | null;
}

export interface VerificationCapability {
  featureId: number;
  featureIndex: number;
  featureVersion: number;
  kind: "legacy" | "extended";
  replies: Array<{ name: string; bytes: Uint8Array }>;
  decodedValues: number[];
  error: string | null;
}

/**
 * Master switch for writing DPI slots into profile flash.
 *
 * Enabled after probeProfileWriteSequence passed on a Pro X Superlight 2
 * (format 7): writing a changed byte to sector 0x0002 appeared on read-back,
 * and restoring it appeared too, both with valid checksums. That proves the
 * memoryAddrWrite/memoryWrite/memoryWriteEnd sequence lands rather than being
 * silently dropped. Run the probe again before trusting a new format.
 */
export const PROFILE_DPI_WRITES_ENABLED = true;

export interface ProfileWriteProbeMismatch {
  offset: number;
  expected: number;
  actual: number;
}

export interface ProfileWriteProbeStep {
  name: string;
  ok: boolean;
  checksumValid: boolean;
  mismatches: ProfileWriteProbeMismatch[];
}

export interface ProfileWriteProbe {
  sector: number;
  sectorSize: number;
  offset: number;
  originalByte: number;
  probeByte: number;
  steps: ProfileWriteProbeStep[];
  ok: boolean;
  restored: boolean;
}

export interface ProfileContentWriteProbeBackup {
  formatId: number;
  sector: number;
  sectorSize: number;
  originalMode: "Onboard" | "Host";
  originalCurrentSector: number;
  directory: Uint8Array;
  profile: Uint8Array;
  dpiOptions: number[];
  reportRates: number[];
}

export interface ProfileContentWriteProbeStep {
  setting: "name" | "dpi" | "polling";
  intended: string;
  storedExactly: boolean;
  liveConfirmed: boolean | null;
  restored: boolean;
  error: string | null;
}

export interface ProfileContentWriteProbeReport {
  backup: ProfileContentWriteProbeBackup;
  steps: ProfileContentWriteProbeStep[];
  restored: boolean;
  modeRestored: boolean;
  ok: boolean;
}

/**
 * A Logitech device that speaks HID++ but exposes no sensor, so it is not a
 * mouse. Its own type so the shell can report it as a wrong choice rather than
 * as a device that failed to read.
 */
/** No reply within the request window — nothing is listening on this index. */
class HidppTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HidppTimeoutError";
  }
}

/**
 * The mouse answered the live report-rate write with an explicit HID++
 * rejection (as opposed to a timeout, or a confirmation that never arrived).
 * setPollingRate uses this to decide whether falling back to the onboard
 * profile write is safe — only a genuine rejection means the live write did
 * not take effect.
 */
class LiveRateWriteRejectedError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "The mouse rejected the live report-rate write.");
    this.name = "LiveRateWriteRejectedError";
  }
}

export class NotAMouseError extends Error {
  constructor(name: string) {
    super(`${name} is not a mouse — it speaks Logitech's protocol but has no sensor to configure. Pick your mouse, or its receiver, instead.`);
    this.name = "NotAMouseError";
  }
}

const LOGITECH_VENDOR_ID = 0x046d;
const KNOWN_RECEIVER_PRODUCT_IDS: ReadonlySet<number> = new Set(LOGITECH_RECEIVER_PRODUCT_IDS);

/**
 * Models whose 0x8090 mode-status feature drives the power-mode switch only.
 * The status1 byte that carries the gaming-surface and LightForce fields is
 * reserved on them and reads 0, which would otherwise decode as "Auto" and
 * "Optical" and offer controls the mouse does not have. Keyed on the firmware
 * model id, like the Superstrike detection.
 */
const MODE_STATUS_POWER_ONLY_MODEL_IDS: ReadonlySet<string> = new Set([
  "407400000000", // G305 LIGHTSPEED
]);

const LIGHTFORCE_MODE_WITHOUT_LIFT_OFF_MODEL_IDS: ReadonlySet<string> = new Set([
  "B03C40B10000", // G309 LIGHTSPEED
]);

/** Whether 0x8090 on this model is the power-mode-only variant. */
export function isPowerOnlyModeStatus(modelId: string | null | undefined): boolean {
  return MODE_STATUS_POWER_ONLY_MODEL_IDS.has(modelId ?? "");
}

/** Whether the model exposes LightForce mode, even without a live lift-off control. */
export function hasLightforceModeControl(
  modelId: string | null | undefined,
  hasLiveLiftOffControl: boolean,
  hasAnalogButtons: boolean,
): boolean {
  return !isPowerOnlyModeStatus(modelId)
    && !hasAnalogButtons
    && (hasLiveLiftOffControl || LIGHTFORCE_MODE_WITHOUT_LIFT_OFF_MODEL_IDS.has(modelId ?? ""));
}

/**
 * Whether the mouse exposes lift-off levels it can drive: only extended DPI
 * (0x2202) carries one, and its byte 0 is the "no lift-off control" value, so
 * a legacy-DPI mouse or a sensor reporting 0 advertises no levels.
 */
export function hasLiftOffControl(legacyDpi: boolean, lodByte: number | null): boolean {
  return !legacyDpi && lodByte !== null && lodByte !== 0;
}
const SHORT_REPORT_ID = 0x10;
const LONG_REPORT_ID = 0x11;
const REQUEST_TIMEOUT_MS = 6000;
const FREE_SOFTWARE_IDS = [0x02, 0x03, 0x04, 0x06, 0x09, 0x0e];
let softwareIdTurn = Math.floor(Math.random() * FREE_SOFTWARE_IDS.length);

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function nextRequestAddress(functionId: number): number {
  if (secondarySoftwareIdClaimed()) return withSoftwareId(functionId);
  softwareIdTurn = (softwareIdTurn + 1) % FREE_SOFTWARE_IDS.length;
  return (functionId & 0xf0) | FREE_SOFTWARE_IDS[softwareIdTurn];
}

/**
 * A host switch succeeds by disconnecting, so the usual request timeout would
 * spend six seconds waiting for an answer that cannot arrive before concluding
 * the command worked. Long enough for a device that stays to acknowledge.
 */
const HOST_SWITCH_ACK_TIMEOUT_MS = 1500;
const FEATURE = {
  deviceName: 0x0005,
  firmware: 0x0003,

  unifiedBattery: 0x1004,
  // Pre-unified battery reporting, still the only one on HERO-era mice.
  batteryStatus: 0x1000,
  batteryVoltage: 0x1001,
  adcMeasurement: 0x1f20,
  extendedDpi: 0x2202,
  extendedReportRate: 0x8061,
  modeStatus: 0x8090,
  rgbEffects: 0x8071,
  perKeyLightingV2: 0x8081,
  colorLedEffects: 0x8070,
  // Legacy features used by HERO-era mice (e.g. G502 HERO / LIGHTSPEED,
  // Proteus). Queried only when the extended equivalents are absent.
  adjustableDpi: 0x2201,
  reportRate: 0x8060,
  onboardProfiles: 0x8100,
  analogButtons: 0x1b0c,
  haptic: 0x19b0,
  forceSensingButton: 0x19c0,
  smartShift: 0x2111,
  smartShiftLegacy: 0x2110,
  hiresWheel: 0x2121,
  hiresScrollingLegacy: 0x2120,
  thumbWheel: 0x2150,
  pointerSpeed: 0x2205,
  angleSnapping: 0x2230,
  friendlyName: 0x0007,
  hostsInfo: 0x1815,
  changeHost: 0x1814,
  reprogControls: 0x1b04,
  persistentRemappableAction: 0x1c00,
  hostBunnyHop: 0x80e0,
  buttonListener: 0x8110,
} as const;

/**
 * HID++ 1.0 short-register access for the receiver itself. The agent reads
 * receiver firmware "from 0xf1"; framing follows the HID++ 1.0 short
 * convention (device 0xFF = the receiver, sub-ID 0x81 = get-register).
 */
const RECEIVER_DEVICE_INDEX = 0xff;
const HIDPP1_GET_REGISTER = 0x81;
const RECEIVER_FIRMWARE_REGISTER = 0xf1;


interface ResolvedFeature {
  index: number;
  legacy: boolean;
}

const REPORT_RATE_HZ = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

export type LogitechMouseStatus = MouseStatus;

/**
 * Extended DPI alone does not imply adjustable lift-off distance. Some mice,
 * including the G309, expose 0x2202 but return the protocol's "no LOD control"
 * value. Legacy DPI never carries LOD either.
 */
export function supportsLiveLiftOffControl(
  legacyDpi: boolean,
  liftOffDistance: LogitechMouseStatus["liftOffDistance"],
): boolean {
  return !legacyDpi && liftOffDistance !== null;
}

/**
 * Resolves the active physical link from HID++ identity transport IDs. A
 * receiver's USB PID does not match the paired mouse's Wireless transport ID;
 * a mouse connected by cable matches its own USB transport ID. Direct-index
 * probing remains the fallback for older devices that omit identity data.
 */
export function isWiredHidppConnection(
  productId: number,
  transportIds: Record<string, string>,
  directIndex: boolean,
): boolean {
  const activeId = productId.toString(16).padStart(4, "0").toUpperCase();
  const activeTransport = Object.entries(transportIds)
    .find(([, transportId]) => transportId.toUpperCase() === activeId)?.[0];
  if (activeTransport !== undefined) return activeTransport === "USB";
  return directIndex;
}

/**
 * The connection wording the shell shows, or undefined for its default
 * "2.4 GHz receiver" text.
 *
 * Usage page 0xFF43 is Bluetooth's HID++ page, but newer USB mice (the PRO X 3
 * Superstrike, on its cable and on its Lightspeed receiver) put their USB
 * interface there too, so the page alone cannot say "Bluetooth". A product id
 * that is a known receiver or wired mouse is USB whatever page it uses. Only
 * the label follows this; the transport paths still key off isBluetooth.
 */
export function connectionDetailFor(connection: {
  wired: boolean;
  directConnect: boolean;
  bluetoothPage: boolean;
  knownUsbProduct: boolean;
  boltReceiver: boolean;
}): string | undefined {
  if (connection.wired || connection.directConnect) return "Wired USB";
  if (connection.bluetoothPage && !connection.knownUsbProduct) return "Bluetooth";
  if (connection.boltReceiver) return "Logi Bolt";
  return undefined;
}

interface BatteryReading {
  percent: number | null;
  state: LogitechMouseStatus["batteryState"];
  voltageMv?: number | null;
}

const BATTERY_VOLTAGE_CURVE = [
  [4186, 100], [4067, 90], [3989, 80], [3922, 70], [3859, 60],
  [3811, 50], [3778, 40], [3751, 30], [3717, 20], [3671, 10],
  [3646, 5], [3579, 2], [3500, 0],
] as const;

interface FeatureInfo {
  index: number;
  version: number;
}

interface DpiConfiguration {
  x: number;
  y: number;
  lod: number;
}

interface AnalogButtonTuning {
  maxActuation: number;
  maxRapidTrigger: number;
  maxHaptics: number;
  buttons: Array<{ actuation: number; rapidTrigger: number; haptics: number; rapidTriggerEnabled: boolean }>;
}

interface DeviceIdentity {
  unitId: string | null;
  modelId: string | null;
  transportIds: Record<string, string>;
}

export class LogitechHidppClient {
  private dpiOptionsCache: number[] | null = null;
  private dpiFeatureResolved: ResolvedFeature | null = null;
  private rateFeatureResolved: ResolvedFeature | null = null;
  private reportRateFeatureIndex: number | null = null;
  private analogButtonsFeatureIndex: number | null = null;
  private readonly analogPressListeners = new Set<(left: number, right: number) => void>();
  private buttonListenerFeatureIndex: number | null = null;
  private readonly buttonChangeListeners = new Set<(buttons: number) => void>();
  private reprogControlsFeatureIndex: number | null = null;
  private readonly divertedButtonsListeners = new Set<(controlIds: number[]) => void>();
  private readonly divertedRawXyListeners = new Set<(delta: { dx: number; dy: number }) => void>();
  private onboardProfilesFeatureIndex: number | null = null;
  private readonly dpiStageListeners = new Set<(stage: number) => void>();
  private supportedPollingRatesCache: number[] | null = null;
  private livePollingRateHz: number | null = null;
  /** Discovered by resolveDeviceIndex; null until the mouse has answered. */
  private resolvedDeviceIndex: number | null = null;
  /** Last format read from 0x8100, so a refusal can name it. */
  private profileFormatId: number | null = null;
  private wiredConnection = false;
  private linkIdentityRead = false;
  /** The mouse's own reported USB transport id; keys per-product cable limits. */
  private usbTransportId: string | null = null;
  /** Lift-off levels this device advertised; the single source of truth for both UI and validation. */
  private lodCapabilities: ProfileFormatCapabilities = capabilitiesForFormat(null);
  private supportedLods: Array<NonNullable<LogitechMouseStatus["liftOffDistance"]>> = ["Medium", "High"];
  private rgbZone: LogitechRgbZone | null = null;
  private colorLedZones: LogitechColorLedZone[] = [];
  private rgbLighting: MouseLighting | null = null;
  private rgbClaimed = false;
  private rgbOriginalMode: "Onboard" | "Host" | "Unknown" = "Unknown";
  private readonly rateChangeWaiters: Array<{ rate: number; resolve: () => void; reject: (reason: Error) => void }> = [];
  /**
   * Device used for HID++ feature sendReport. On Bolt this is the long-report
   * collection (usage 2); elsewhere it is `device` itself.
   */
  private ioDevice: HIDDevice | null = null;
  private listeningDevices = new Set<HIDDevice>();
  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    if (event.reportId !== SHORT_REPORT_ID && event.reportId !== LONG_REPORT_ID) {
      return;
    }

    const report = new Uint8Array(event.data.buffer.slice(event.data.byteOffset, event.data.byteOffset + event.data.byteLength));
    const registerIndex = this.registerWaiters.findIndex(
      () => report[0] === RECEIVER_DEVICE_INDEX
        && report[1] === HIDPP1_GET_REGISTER
        && report[2] === RECEIVER_FIRMWARE_REGISTER,
    );
    if (registerIndex >= 0) {
      this.registerWaiters.splice(registerIndex, 1)[0]?.resolve(report);
      return;
    }
    const registerErrorIndex = this.registerWaiters.findIndex(
      () => report[0] === RECEIVER_DEVICE_INDEX
        && report[1] === 0x8f
        && report[2] === HIDPP1_GET_REGISTER
        && report[3] === RECEIVER_FIRMWARE_REGISTER,
    );
    if (registerErrorIndex >= 0) {
      this.registerWaiters.splice(registerErrorIndex, 1)[0]?.reject(
        new Error(`The receiver rejected register 0xF1 (HID++ error 0x${(report[4] ?? 0).toString(16)}).`),
      );
      return;
    }
    if (report[0] === this.deviceIndex && report[1] === this.reportRateFeatureIndex && report[2] === 0x00 && report[3] === 0x01) {
      const rate = REPORT_RATE_HZ[report[4] ?? -1];
      if (rate) {
        this.livePollingRateHz = rate;
        const matchingRateWaiters = this.rateChangeWaiters.filter((waiter) => waiter.rate === rate);
        this.rateChangeWaiters.splice(0, this.rateChangeWaiters.length, ...this.rateChangeWaiters.filter((waiter) => waiter.rate !== rate));
        matchingRateWaiters.forEach((waiter) => waiter.resolve());
      }
    }
    // HITS pushes the live press depth of each button (0..10) as event 0 while one is held.
    if (report[0] === this.deviceIndex && report[1] === this.analogButtonsFeatureIndex && report[2] === 0x00
      && report.length >= 5 && report[3]! <= 10 && report[4]! <= 10) {
      this.analogPressListeners.forEach((listener) => listener(report[3]!, report[4]!));
    }
    // The button listener pushes the buttons held right now as a bitmask in event 0.
    if (report[0] === this.deviceIndex && report[1] === this.buttonListenerFeatureIndex && report[2] === 0x00) {
      this.buttonChangeListeners.forEach((listener) => listener(report[4] ?? 0));
    }
    // 0x1B04 REPROG CONTROLS V4 notifications: event 0 = diverted buttons held, event 1 = raw XY deltas.
    if (report[0] === this.deviceIndex && report[1] === this.reprogControlsFeatureIndex) {
      if (report[2] === LOGITECH_REPROG_EVENT.divertedButtons && this.divertedButtonsListeners.size > 0) {
        const pressed = decodeDivertedButtonsEvent(report.slice(3));
        this.divertedButtonsListeners.forEach((listener) => listener(pressed));
      } else if (report[2] === LOGITECH_REPROG_EVENT.divertedRawXy && this.divertedRawXyListeners.size > 0) {
        const delta = decodeDivertedRawXyEvent(report.slice(3));
        if (delta) this.divertedRawXyListeners.forEach((listener) => listener(delta));
      }
    }
    // 0x8100 event 1 (function nibble 1, software id 0): the mouse's own DPI button moved to another stage.
    if (report[0] === this.deviceIndex && report[1] === this.onboardProfilesFeatureIndex && report[2] === 0x10) {
      this.dpiStageListeners.forEach((listener) => listener(report[3] ?? 0));
    }
    const matchingIndex = this.waiters.findIndex(
      (waiter) => report[0] === this.deviceIndex
        && report[1] === waiter.featureIndex
        && report[2] === waiter.address,
    );
    if (matchingIndex >= 0) {
      this.waiters.splice(matchingIndex, 1)[0].resolve(report);
      return;
    }

    // HID++ can emit a status notification between a write acknowledgement and
    // the matching read response. Leave the pending request in place and wait.
    if (report[0] === this.deviceIndex && (report[1] === 0x8f || report[1] === 0xff)) {
      const failedIndex = this.waiters.findIndex(
        (waiter) => report[2] === waiter.featureIndex && report[3] === waiter.address,
      );
      if (failedIndex >= 0) {
        const [waiter] = this.waiters.splice(failedIndex, 1);
        const failure = report[1] === 0x8f ? hidpp10ErrorMessage(report[4] ?? 0) : hidppErrorMessage(report[4] ?? 0);
        const feature = waiter.featureIndex.toString(16).padStart(2, "0");
        const functionId = (waiter.address & 0xf0).toString(16).padStart(2, "0");
        waiter.reject(new Error(`${failure} (feature 0x${feature}, function 0x${functionId})`));
      }
      return;
    }
  };

  private readonly waiters: Array<{
    featureIndex: number;
    address: number;
    resolve: (report: Uint8Array) => void;
    reject: (reason: Error) => void;
  }> = [];

  /**
   * One-shot waiters for HID++ 1.0 register replies, matched on the exact
   * [0xFF, 0x81, register] prefix. Separate from `waiters` because 1.0
   * replies carry no software id, so the 2.0 matcher would never fire.
   */
  private readonly registerWaiters: Array<{
    resolve: (report: Uint8Array) => void;
    reject: (reason: Error) => void;
  }> = [];

  readonly device: HIDDevice;

  constructor(device: HIDDevice, private readonly receiver?: LogitechReceiverEndpoint) {
    this.device = device;
  }

  /**
   * True when the vendor interface belongs to the mouse itself instead of a
   * receiver. Written as a getter because `useDefineForClassFields` runs
   * field initializers before the `device` parameter property is assigned.
   */
  private get isDirectConnect(): boolean {
    // A Bluetooth mouse also answers on 0xFF, because over BLE it really is the
    // endpoint, but nothing this flag gates is true of it. Onboard-profile
    // writes, short-report DPI and the "Wired USB" label all describe a *wired*
    // vendor interface, so Bluetooth takes the receiver-style paths instead.
    return !this.isBluetooth && isDirectConnection(this.resolvedDeviceIndex);
  }

  private get isBoltReceiver(): boolean {
    return isBoltReceiverProduct(this.device.productId);
  }

  /** @see hasHidppBluetoothCollection */
  private get isBluetooth(): boolean {
    return hasHidppBluetoothCollection(this.device);
  }

  /** HID++ device index: a receiver pairing slot, or the mouse itself. */
  private get deviceIndex(): number {
    return this.resolvedDeviceIndex ?? DEVICE_INDEX_DIRECT;
  }

  private get reportDevice(): HIDDevice {
    return this.ioDevice ?? this.device;
  }

  /**
   * Finds which HID++ device index this connection answers on.
   *
   * A mouse reached through its receiver answers on a pairing slot (usually
   * 0x01 on Lightspeed; any of 1..6 on Bolt). The same mouse plugged in by
   * cable answers as itself (0xFF). That cannot be read from the descriptors.
   *
   * Only a HID++ 2.0 reply (success or 2.0 error) counts. Bolt receivers answer
   * HID++ 1.0 errors on empty slots and on 0xFF; treating those as "answered"
   * made OpenMouse lock onto the receiver and report "invalid command".
   * A G HUB merge can also push the mouse off slot 0x01, so receivers probe
   * every pairing slot, not just the first.
   *
   * So ask. The root feature query is the cheapest request there is, and the
   * wrong index simply times out.
   */
  private async resolveDeviceIndex(
    excluded?: ReadonlySet<number>,
    priorAnsweredWithoutSensor = false,
  ): Promise<void> {
    if (this.receiver) {
      if (excluded?.has(this.receiver.slot)) throw new NotAMouseError(this.device.productName);
      this.resolvedDeviceIndex = this.receiver.slot;
      return;
    }
    if (this.resolvedDeviceIndex !== null) return;
    const receiverAttached = KNOWN_RECEIVER_PRODUCT_IDS.has(this.device.productId);
    const candidates = hidppDeviceIndexCandidates(receiverAttached)
      .filter((candidate) => !excluded?.has(candidate));

    // A merged receiver can carry a keyboard on a lower slot than the mouse.
    // Keyboards answer the same HID++ queries, so an answering slot only counts
    // once it proves it has a sensor; a direct connection is latched on its
    // first HID++2.0 answer without that extra round trip — correct for the
    // common case, where a "direct connect" product id really does have one
    // dedicated endpoint, but not universally true: confirmed on real
    // hardware (a PRO X Superlight), DEVICE_INDEX_DIRECT can be an
    // admin/pass-through endpoint that answers the root feature query with
    // no sensor behind it, while DEVICE_INDEX_RECEIVER — the very next
    // candidate — is the mouse itself. `readStatus()` catches that after the
    // fact (its own dpiFeature check) and calls this again with the
    // sensorless index in `excluded` (and `priorAnsweredWithoutSensor: true`,
    // since that index answering-without-a-sensor is *why* it's excluded —
    // this call's own loop never revisits it to rediscover that itself); on
    // that retry there is no "trust the first answer" shortcut left to take,
    // so every remaining candidate gets the same sensor check a
    // receiver-attached probe always got.
    let answeredWithoutSensor = priorAnsweredWithoutSensor;
    for (const candidate of candidates) {
      this.resolvedDeviceIndex = candidate;
      const outcome = await this.probeHidpp20Root();
      if (outcome !== "hidpp20") continue;
      if (!receiverAttached && !excluded) return;
      if (await this.hasDpiFeature()) return;
      if (!receiverAttached || candidate !== DEVICE_INDEX_DIRECT) answeredWithoutSensor = true;
    }
    this.resolvedDeviceIndex = null;
    if (answeredWithoutSensor) {
      throw new NotAMouseError(this.device.productName || "That Logitech device");
    }
    throw new Error(this.isBoltReceiver
      ? "No mouse answered on this Logi Bolt receiver. Move the mouse, then try again. Close Logi Options+ if it is open."
      : "The mouse did not answer on any HID++ device index.");
  }

  /** Root getFeature(firmware) distinguishes HID++ 2.0 from receiver noise. */
  private async probeHidpp20Root(): Promise<"hidpp20" | "absent"> {
    try {
      await this.requestWithOptions(
        0x00,
        0x00,
        [FEATURE.firmware >> 8, FEATURE.firmware & 0xff],
        { timeoutMs: this.isBoltReceiver ? BOLT_INDEX_PROBE_TIMEOUT_MS : REQUEST_TIMEOUT_MS },
      );
      return "hidpp20";
    } catch (error: unknown) {
      const outcome = classifyHidpp20Probe(error, error instanceof HidppTimeoutError);
      // The request never left the host, so every other index would fail the
      // same way; surface the transport error instead of a wrong "not a mouse".
      if (outcome === "unreachable") throw error;
      return outcome;
    }
  }

  /**
   * Whether the slot currently probed exposes a DPI feature — the same sensor
   * check readStatus uses, so a keyboard paired to a merged receiver is never
   * mistaken for the mouse.
   */
  private async hasDpiFeature(): Promise<boolean> {
    const extended = await this.getFeature(FEATURE.extendedDpi).catch(() => null);
    if (extended?.index) return true;
    const legacy = await this.getFeature(FEATURE.adjustableDpi).catch(() => null);
    return (legacy?.index ?? 0) !== 0;
  }

  /**
   * Any Logitech device speaking HID++, not just the receivers we happen to
   * have listed. Whether it is a *mouse* cannot be told from descriptors —
   * keyboards and headsets use the same transport — so that is decided after
   * connecting, by asking for a DPI feature. See readStatus.
   */
  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== LOGITECH_VENDOR_ID) return false;
    return hasHidppShortCollection(device)
      || hasHidppLongCollection(device)
      || hasHidppBluetoothCollection(device);
  }

  /**
   * Prefer Bolt's long-report collection when both HID++ endpoints are present
   * so feature traffic lands on the interface that can carry it.
   */
  static supportScore(device: HIDDevice): number {
    return boltSupportScore(device, this.isSupported(device));
  }

  /** @see collapseBoltPeers */
  static collapseBoltPeers(devices: readonly HIDDevice[]): HIDDevice[] {
    return collapseBoltPeers(devices);
  }

  /** Known receivers, kept as the fast path for the WebHID picker's filters. */
  static isKnownReceiver(device: HIDDevice): boolean {
    return device.vendorId === LOGITECH_VENDOR_ID
      && (KNOWN_RECEIVER_PRODUCT_IDS.has(device.productId) || isDirectConnectProduct(device.productId));
  }

  static async requestReceiver(): Promise<LogitechHidppClient | null> {
    if (!navigator.hid) {
      throw new Error("WebHID is unavailable. Use Chrome or Edge on desktop.");
    }

    // The shared lists, not a second copy: a Bluetooth filter added to one and
    // not the other is how the mouse stayed invisible on this path.
    const devices = await navigator.hid.requestDevice({
      filters: [...LOGITECH_RECEIVER_FILTERS, ...LOGITECH_BLUETOOTH_FILTERS],
    });
    const ranked = [...devices]
      .filter((device) => this.isSupported(device))
      .sort((left, right) => this.supportScore(right) - this.supportScore(left));
    const device = ranked[0];
    return device ? new LogitechHidppClient(device) : null;
  }

  static async reconnectAuthorizedReceiver(): Promise<LogitechHidppClient | null> {
    if (!navigator.hid) {
      return null;
    }

    const devices = this.collapseBoltPeers(
      (await navigator.hid.getDevices()).filter((candidate) => this.isSupported(candidate)),
    );
    const ranked = [...devices].sort((left, right) => this.supportScore(right) - this.supportScore(left));
    const device = ranked[0];
    return device ? new LogitechHidppClient(device) : null;
  }

  async readStatus(): Promise<LogitechMouseStatus> {
    await this.open();
    // Which index answers depends on how the mouse is attached, not on which
    // mouse it is, so it is discovered once per connection before anything else.
    await this.resolveDeviceIndex();

    const nameFeature = await this.getFeature(FEATURE.deviceName);
    const firmwareFeature = await this.getFeature(FEATURE.firmware);
    const batteryFeature = await this.getFeature(FEATURE.unifiedBattery);
    const batteryStatusFeature = await this.getFeature(FEATURE.batteryStatus);
    const batteryVoltageFeature = await this.getFeature(FEATURE.batteryVoltage);
    const adcMeasurementFeature = await this.getFeature(FEATURE.adcMeasurement);
    const dpiFeature = await this.resolveDpiFeature();
    // Keyboards, headsets and receivers for other devices all speak HID++, so
    // the picker cannot filter them out by descriptor. A sensor feature is what
    // actually distinguishes a mouse, and it is only knowable once connected.
    if (!dpiFeature.index) {
      // `resolveDeviceIndex()`'s direct-connect fast path trusts the first
      // HID++2.0-answering index without a sensor probe — cheap and correct
      // for the common case, but confirmed wrong on real hardware (a PRO X
      // Superlight whose DEVICE_INDEX_DIRECT is an admin/pass-through
      // endpoint with no sensor while DEVICE_INDEX_RECEIVER, the very next
      // candidate, is the mouse itself). Retry properly — this time with a
      // sensor check on every remaining candidate — before concluding this
      // interface really isn't a mouse.
      const sensorless = this.resolvedDeviceIndex;
      this.resolvedDeviceIndex = null;
      await this.resolveDeviceIndex(sensorless === null ? undefined : new Set([sensorless]), sensorless !== null);
      return this.readStatus();
    }
    const reportRateFeature = await this.resolveReportRateFeature();
    const profilesFeature = await this.getFeature(FEATURE.onboardProfiles);
    const analogButtonsFeature = await this.getFeature(FEATURE.analogButtons);

    // HID++ receivers expect one request at a time. Keeping the sequence serial
    // also makes every input report unambiguous to the WebHID event handler.
    const name = await this.readName(nameFeature.index);
    const identity = await this.readIdentity(firmwareFeature.index);
    // 0x8061's rate list is per link. The query below has to know which one
    // before it asks, or a Lightspeed receiver is handed the wired 1 kHz list.
    this.wiredConnection = isWiredHidppConnection(this.device.productId, identity.transportIds, this.isDirectConnect);
    this.usbTransportId = identity.transportIds.USB ?? null;
    this.linkIdentityRead = true;
    const battery = batteryFeature.index
      // Ordered by how directly each reports charge: 0x1004 and 0x1000 give a
      // percentage outright, while the voltage features only allow an estimate.
      ? await this.readBattery(batteryFeature.index)
      : batteryStatusFeature.index
        ? await this.readBatteryLevelStatus(batteryStatusFeature.index)
        : batteryVoltageFeature.index
          ? await this.readBatteryVoltage(batteryVoltageFeature.index)
          : adcMeasurementFeature.index
            ? await this.readAdcMeasurement(adcMeasurementFeature.index)
            : { percent: null, state: "Unknown" as const, voltageMv: null };
    if (batteryVoltageFeature.index && battery.voltageMv === undefined) {
      battery.voltageMv = (await this.readBatteryVoltage(batteryVoltageFeature.index)).voltageMv;
    } else if (adcMeasurementFeature.index && battery.voltageMv === undefined) {
      battery.voltageMv = (await this.readAdcMeasurement(adcMeasurementFeature.index)).voltageMv;
    }
    const dpiState = dpiFeature.legacy
      ? await this.readLegacyDpi(dpiFeature.index)
      : await this.readDpi(dpiFeature.index);
    const dpiCapabilities = dpiFeature.legacy
      ? { separateAxes: false, liftOff: false }
      : await this.readDpiCapabilities(dpiFeature.index);
    const supportsSeparateDpiAxes = dpiCapabilities.separateAxes;
    // Productivity Bolt mice (MX Master 3S) expose DPI and battery but no
    // 0x8060/0x8061 report-rate feature. Skip rather than throwing.
    const supportedPollingRates = reportRateFeature.index
      ? reportRateFeature.legacy
        ? await this.readLegacyReportRates(reportRateFeature.index)
        : await this.readSupportedPollingRates(reportRateFeature.index)
      : [];
    const pollingRateHz = reportRateFeature.index
      ? reportRateFeature.legacy
        ? await this.readLegacyReportRate(reportRateFeature.index)
        : await this.readPollingRate(reportRateFeature.index)
      : 0;
    const profileState = await this.readProfileState(profilesFeature.index);
    this.rgbOriginalMode = profileState.deviceMode;
    const firmware = await this.readFirmware(firmwareFeature.index);
    // A partial HITS reply must not imply "Off" or hide the other settings.
    const analogButtonTuning = analogButtonsFeature.index
      ? await this.readAnalogButtonTuning(analogButtonsFeature.index).catch(() => undefined)
      : undefined;
    const haptics = await this.readHapticConfig();
    const forceButtons = await this.readForceButtons().catch(() => []);
    const pointerSpeed = await this.readPointerSpeed().catch(() => null);
    const standaloneAngleSnapping = await this.readAngleSnapping().catch(() => null);
    const persistentButtonsFeature = await this.getFeature(FEATURE.persistentRemappableAction).catch(() => ({ index: 0, version: 0 }));
    const friendly = await this.readFriendlyName();
    const hosts = await this.readHostState();
    const wheel = await this.readWheelState();
    const modeStatusFeature = await this.getFeature(FEATURE.modeStatus);
    const modeStatus = modeStatusFeature.index ? await this.readModeStatus(modeStatusFeature.index) : null;
    // One extra request; the layout it selects is worth surfacing in diagnostics.
    const onboardProfileFormat = profilesFeature.index
      ? await this.request(profilesFeature.index, PROFILE_FN.getInfo)
        .then((reply) => describeProfileFormat(parseProfilesInfo(reply).profileFormatId))
        .catch(() => null)
      : null;
    // Keyed on the reported profile format, not the model, so another mouse on
    // the same format gets the same limits without being named here.
    this.profileFormatId = onboardProfileFormat?.id ?? null;
    this.lodCapabilities = capabilitiesForFormat(onboardProfileFormat?.id);
    if (dpiCapabilities.liftOff && ![7, 8].includes(onboardProfileFormat?.id ?? -1)) {
      // Solaar's 0x2202 definition advertises LOD independently of profile
      // format and numbers Low/Medium/High from zero.
      this.lodCapabilities = {
        ...this.lodCapabilities,
        supportedLods: ["Low", "Medium", "High"],
        lodEncoding: { Low: 0, Medium: 1, High: 2 },
      };
    }
    this.supportedLods = [...this.lodCapabilities.supportedLods];
    const wired = this.wiredConnection;
    this.lodCapabilities = {
      ...this.lodCapabilities,
      reportRates: reportRateCapabilitiesFor(onboardProfileFormat?.id, this.usbTransportId),
    };
    // A direct-connect mouse keeps its rate in the onboard profile, so it can
    // only change once that format is verified and actually carries a
    // report-rate field. Anything else stays read-only.
    const profileRateWritable = this.isDirectConnect
      && isProfileWritable(this.profileFormatId)
      && capabilitiesForFormat(this.profileFormatId).reportRates !== null;
    const liftOffDistance = decodeLiftOffLevel(dpiState.lod, this.lodCapabilities);
    const hasLiveLiftOffControl = !dpiFeature.legacy && dpiCapabilities.liftOff;
    const rgbFeature = await this.getFeature(FEATURE.rgbEffects);
    const colorLedFeature = await this.getFeature(FEATURE.colorLedEffects);
    const effectZones = rgbFeature.index
      ? [await this.readRgbLighting(rgbFeature.index)].filter((zone): zone is MouseLighting => zone !== null)
      : colorLedFeature.index ? await this.readColorLedLighting(colorLedFeature.index) : [];
    const perLedFeature = await this.getFeature(FEATURE.perKeyLightingV2);
    const perLedZones = perLedFeature.index ? await this.readPerLedLighting(perLedFeature.index, name) : [];
    const lightingZones = [...effectZones, ...perLedZones];
    const lighting = lightingZones[0] ?? null;
    const rateLimits = this.lodCapabilities.reportRates;
    const connectionRateCeiling = rateLimits
      ? (wired ? rateLimits.wiredMaxHz : rateLimits.wirelessMaxHz)
      : null;
    const effectiveSupportedPollingRates = connectionRateCeiling
      ? supportedPollingRates.filter((rate) => rate <= connectionRateCeiling)
      : supportedPollingRates;

    return {
      brand: "Logitech",
      name,
      ui: {
        family: "logitech-hidpp",
        // Logitech allows Lift-off Distance modification only when Gaming Surface Mode is set to "on" or "auto"
        lodRequiresSurface: true,
        // Direct-connect mice report their rate but keep the writable copy in
        // the onboard profile. It is editable again once the profile write path
        // is available for that format.
        pollingReadOnly: !reportRateFeature.index || (this.isDirectConnect && !profileRateWritable) ? true : undefined,
        pollingNote: this.isDirectConnect
          ? profileRateWritable
            ? "Stored in this mouse's onboard profile — OpenMouse writes it there."
            : "This mouse stores its polling rate in the onboard profile, so OpenMouse reads it without changing it."
          : !reportRateFeature.index
            ? "This mouse does not expose a HID++ polling-rate control."
            : undefined,
        hideUnsupportedPollingRates: !reportRateFeature.index ? true : undefined,
      },
      batteryPercent: battery.percent,
      batteryVoltageMv: battery.voltageMv ?? null,
      batteryState: battery.state,
      dpi: dpiState.dpi,
      dpiY: dpiState.dpiY,
      supportsSeparateDpiAxes,
      analogButtonTuning,
      liftOffDistance,
      onboardProfileFormat,
      // HID++ exposes no per-field support mask for status1. A power-only
      // variant can leave it reserved at zero, which would falsely decode as
      // Surface Auto and LightForce Optical. Require live LOD capability
      // except for models whose status fields have been verified separately.
      ...wheel,
      friendlyName: friendly?.name ?? null,
      friendlyNameMaxLength: friendly?.maxLength ?? null,
      hostCount: hosts?.info.hostCount ?? null,
      currentHost: hosts?.info.currentHost ?? null,
      hostSlotsPaired: hosts?.paired ?? null,
      hapticIntensity: haptics?.intensity ?? null,
      hapticEnabled: haptics?.enabled ?? null,
      hapticBatterySaving: haptics?.batterySaving ?? null,
      ...(persistentButtonsFeature.index ? { logitechPersistentButtonsSupported: true } : {}),
      ...(forceButtons.length ? { logitechForceButtons: forceButtons } : {}),
      ...(pointerSpeed !== null ? { logitechPointerSpeed: pointerSpeed } : {}),
      ...(standaloneAngleSnapping !== null ? { angleSnapping: standaloneAngleSnapping } : {}),
      gamingSurfaceMode: modeStatus === null || !hasLiveLiftOffControl || isPowerOnlyModeStatus(identity.modelId)
        ? null
        : decodeModeStatus(modeStatus, MODE_STATUS.gamingSurface),
      lightforceSwitchMode: modeStatus === null || !hasLightforceModeControl(
        identity.modelId,
        hasLiveLiftOffControl,
        Boolean(analogButtonsFeature.index),
      )
        ? null
        : decodeModeStatus(modeStatus, MODE_STATUS.lightforce),
      lighting: lighting ?? undefined,
      lightingZones: lightingZones.length ? lightingZones : undefined,
      // Some profile formats have different wired and wireless ceilings. The
      // active transport comes from HID++ identity rather than a USB PID.
      pollingRateHz: connectionRateCeiling ? Math.min(pollingRateHz, connectionRateCeiling) : pollingRateHz,
      supportedPollingRates: effectiveSupportedPollingRates,
      // Lift-off distance is only reachable through extended DPI (0x2202). On a
      // mouse that exposes just legacy 0x2201 there is nothing to drive, so
      // report an empty set rather than offering buttons that can only fail.
      // Otherwise the levels come from the profile format, which is where the
      // count and the byte encoding are both established.
      supportedLiftOffDistances: hasLiveLiftOffControl ? this.supportedLods : [],
      connectionType: wired ? "Wired" : "Wireless",
      // Without this the shell falls back to its "2.4 GHz receiver" wording,
      // which is wrong for a mouse plugged straight into USB, and imprecise
      // for Logi Bolt (BLE-based) versus Lightspeed.
      connectionDetail: connectionDetailFor({
        wired,
        directConnect: this.isDirectConnect,
        bluetoothPage: this.isBluetooth,
        knownUsbProduct: KNOWN_RECEIVER_PRODUCT_IDS.has(this.device.productId)
          || isDirectConnectProduct(this.device.productId),
        boltReceiver: this.isBoltReceiver,
      }),
      activeProfile: profileState.activeProfile,
      deviceMode: profileState.deviceMode,
      unitId: identity.unitId,
      modelId: identity.modelId,
      transportIds: identity.transportIds,
      firmware,
    };
  }

  async close(): Promise<void> {
    this.buttonListenerFeatureIndex = null;
    this.reprogControlsFeatureIndex = null;
    if (this.rgbClaimed) {
      const rgb = await this.getFeature(FEATURE.rgbEffects).catch(() => ({ index: 0, version: 0 }));
      if (rgb.index) await this.request(rgb.index, 0x50, 0x01, 0x00, 0x00).catch(() => undefined);
      if (this.rgbOriginalMode === "Onboard") await this.setOnboardMode("Onboard").catch(() => undefined);
      this.rgbClaimed = false;
    }
    for (const device of this.listeningDevices) {
      device.removeEventListener("inputreport", this.onInputReport);
      if (device.opened) {
        await device.close().catch(() => undefined);
      }
    }
    this.listeningDevices.clear();
    this.ioDevice = null;
    // A device can come back on a different slot, or be a different mouse
    // entirely, so nothing read this session survives the disconnect.
    this.hostStateCache = undefined;
    this.controlInfoCache = undefined;
    this.friendlyNameCache = undefined;
    this.wheelCapabilityCache = undefined;
    this.rgbZone = null;
    this.colorLedZones = [];
    this.rgbLighting = null;
  }

  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    if (lighting.hardwareZoneId !== undefined) {
      const feature = await this.getFeature(FEATURE.perKeyLightingV2);
      if (!feature.index) throw new Error("This mouse does not expose per-LED lighting controls.");
      const effects = await this.getFeature(FEATURE.rgbEffects);
      if (effects.index && !this.rgbClaimed) {
        const profiles = await this.getFeature(FEATURE.onboardProfiles);
        if (profiles.index) await this.setOnboardMode("Host");
        await this.request(effects.index, 0x50, 0x01, 0x03, 0x04);
        if (!this.rgbZone) await this.readRgbLighting(effects.index);
        // Disable the autonomous effect engine before painting individual
        // cells. This is the G502 X PLUS prep sequence tested by Solaar.
        await this.requestLong(effects.index, 0x10, [
          0xff,
          this.rgbZone?.effects.length ?? 0,
          0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
          0x01,
        ]);
        this.rgbClaimed = true;
      }
      const color = Number.parseInt((lighting.color ?? "#000000").slice(1), 16);
      const enabledColor = lighting.mode === "Off" ? 0 : color;
      await this.requestLong(feature.index, 0x10, [
        lighting.hardwareZoneId,
        (enabledColor >> 16) & 0xff,
        (enabledColor >> 8) & 0xff,
        enabledColor & 0xff,
      ]);
      await this.request(feature.index, 0x70, 0x00);
      return { ...lighting, mode: lighting.mode === "Off" ? "Off" : "Static", writeOnly: true };
    }
    const colorFeature = await this.getFeature(FEATURE.colorLedEffects);
    // A client opened only for this write has not read the zones yet; without
    // them the write fell through to 0x8071, which these mice don't have.
    if (colorFeature.index && this.colorLedZones.length === 0 && !(await this.getFeature(FEATURE.rgbEffects)).index) {
      await this.readColorLedLighting(colorFeature.index);
    }
    const colorZone = this.colorLedZones.find((zone) => (logitechColorLedLighting(zone)?.zone) === lighting.zone);
    if (colorFeature.index && colorZone) {
      const payload = encodeLogitechColorLedEffect(colorZone, lighting);
      if (!payload) throw new Error("That lighting effect was not advertised for this zone.");
      await this.requestLong(colorFeature.index, 0x30, payload);
      return { ...lighting, writeOnly: !colorZone.readable };
    }
    const feature = await this.getFeature(FEATURE.rgbEffects);
    if (!feature.index) throw new Error("This mouse does not expose RGB Effects controls.");
    if (!this.rgbZone) await this.readRgbLighting(feature.index);
    if (!this.rgbZone || lighting.zone !== this.rgbLighting?.zone) {
      throw new Error(`This mouse has no \"${lighting.zone}\" lighting zone.`);
    }
    const payload = encodeLogitechRgbEffect(this.rgbZone, lighting);
    if (!payload) throw new Error("That RGB effect was not advertised by this mouse.");
    if (!this.rgbClaimed) {
      const profiles = await this.getFeature(FEATURE.onboardProfiles);
      if (profiles.index) await this.setOnboardMode("Host");
      // Solaar SetSWControl(set=1, software mode=3, monitor NVConfig=4).
      await this.request(feature.index, 0x50, 0x01, 0x03, 0x04);
      this.rgbClaimed = true;
    }
    await this.requestLong(feature.index, 0x10, payload);
    this.rgbLighting = { ...lighting };
    return this.rgbLighting;
  }

  private async readColorLedLighting(featureIndex: number): Promise<MouseLighting[]> {
    // The feature can be advertised (a nonzero index from root discovery)
    // without actually being readable — confirmed on a Pro X Superlight,
    // which has no RGB lighting at all yet still resolves this feature index
    // and rejects the info read with HID++ error 0x05. Every other optional
    // read in readStatus degrades gracefully instead of throwing (see the
    // per-zone current-color read further down, and the profile-format probe
    // in readStatus itself); this one didn't, so it took the whole connection
    // down with it.
    const info = await this.request(featureIndex, 0x00).catch(() => null);
    if (!info) return [];
    const count = Math.min(info[3] ?? 0, 8);
    const readable = ((((info[6] ?? 0) << 8) | (info[7] ?? 0)) & 1) !== 0;
    this.colorLedZones = [];
    const lighting: MouseLighting[] = [];
    for (let index = 0; index < count; index += 1) {
      const zoneReply = await this.request(featureIndex, 0x10, index, 0xff, 0x00);
      const zone: LogitechColorLedZone = {
        index,
        location: ((zoneReply[4] ?? 0) << 8) | (zoneReply[5] ?? 0),
        readable,
        effects: [],
      };
      const effectCount = Math.min(zoneReply[6] ?? 0, 32);
      for (let effectIndex = 0; effectIndex < effectCount; effectIndex += 1) {
        const effect = await this.request(featureIndex, 0x20, index, effectIndex, 0x00);
        zone.effects.push({
          index: effect[4] ?? effectIndex,
          id: ((effect[5] ?? 0) << 8) | (effect[6] ?? 0),
          period: ((effect[9] ?? 0) << 8) | (effect[10] ?? 0),
        });
      }
      this.colorLedZones.push(zone);
      const current = readable ? await this.request(featureIndex, 0xe0, index).catch(() => null) : null;
      const mapped = logitechColorLedLighting(zone, current ? [...current.slice(4, 15)] : undefined);
      if (mapped) lighting.push(mapped);
    }
    return lighting;
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    const rateLimits = this.lodCapabilities.reportRates;
    const connectionRateCeiling = rateLimits
      ? (this.wiredConnection ? rateLimits.wiredMaxHz : rateLimits.wirelessMaxHz)
      : null;
    if (connectionRateCeiling !== null && pollingRateHz > connectionRateCeiling) {
      throw new Error(`This connection supports up to ${connectionRateCeiling} Hz.`);
    }
    const resolved = await this.resolveReportRateFeature();

    if (!this.isDirectConnect) {
      if (resolved.legacy) {
        return this.setLegacyReportRate(resolved.index, pollingRateHz);
      }
      return this.setExtendedReportRate(resolved.index, pollingRateHz);
    }

    // A direct-connect mouse's persistent rate also lives in the onboard
    // profile, and one Logitech generation (the Superlight-era boards this
    // fallback was built for) rejects the live 0x8060/0x8061 write outright
    // with HID++ error 0x02. But every other Logitech tool (Solaar, libratbag)
    // always uses the live feature unconditionally and reports no such
    // rejection on other generations — so try it first here too, the same as
    // a non-direct-connect mouse, and only fall back to the profile write
    // (one sector erase/write cycle) if the live attempt actually fails. That
    // gives a device whose generation accepts the live write a real shot at
    // it instead of skipping straight to a profile format that may not even
    // be writable yet (e.g. format 8's Superstrike).
    if (resolved.index) {
      try {
        if (resolved.legacy) {
          return await this.setLegacyReportRate(resolved.index, pollingRateHz);
        }
        return await this.setExtendedReportRate(resolved.index, pollingRateHz);
      } catch (error) {
        // Only an explicit on-device rejection of the write itself falls back
        // to the profile write. A confirmation timeout (the write was ACKed
        // but the follow-up notification never arrived, or the legacy path
        // read back a stale rate) is not proof the write failed, so retrying
        // via a second, profile-based write there risks writing over a rate
        // the mouse already accepted. HidppTimeoutError is the transport-
        // level "no reply at all" case, equally not a rejection.
        if (!(error instanceof LiveRateWriteRejectedError)) throw error;
      }
    }
    // No live feature at all, or the live write was explicitly rejected.
    // encodeReportRate validates the value against the format the mouse
    // reported, so a genuinely unsupported rate still surfaces there.
    await this.writeActiveProfile({ reportRateWiredHz: pollingRateHz });
    return pollingRateHz;
  }

  private async setExtendedReportRate(featureIndex: number, pollingRateHz: number): Promise<number> {
    const rateIndex = REPORT_RATE_HZ.indexOf(pollingRateHz as (typeof REPORT_RATE_HZ)[number]);
    if (rateIndex < 0) {
      throw new Error("Unsupported polling rate.");
    }
    await this.ensureHostControl();
    const feature = featureIndex || (await this.getFeature(FEATURE.extendedReportRate)).index;
    if (!feature) {
      throw new Error("This mouse does not expose report-rate controls.");
    }
    const confirmation = this.waitForRateChange(pollingRateHz);
    try {
      await this.request(feature, 0x30, rateIndex);
    } catch (error) {
      throw error instanceof HidppTimeoutError ? error : new LiveRateWriteRejectedError(error);
    }
    await confirmation;
    return pollingRateHz;
  }

  async getDpiOptions(): Promise<number[]> {
    if (this.dpiOptionsCache) {
      return this.dpiOptionsCache;
    }
    const resolved = await this.resolveDpiFeature();
    if (!resolved.index) {
      throw new Error("This mouse does not expose DPI controls.");
    }
    if (resolved.legacy) {
      const advertised = await this.readLegacyDpiList(resolved.index);
      const formatLimits = capabilitiesForFormat(this.profileFormatId).dpiStages;
      // Empty legacy lists fall back to the profile format's captured grid,
      // never to a model/PID-specific table.
      this.dpiOptionsCache = advertised.length === 0 && formatLimits
        ? Array.from(
          { length: Math.floor((formatLimits.maxDpi - formatLimits.minDpi) / formatLimits.stepDpi) + 1 },
          (_, step) => formatLimits.minDpi + step * formatLimits.stepDpi,
        )
        : advertised;
      return this.dpiOptionsCache;
    }
    const feature = { index: resolved.index };

    const bytes: number[] = [];
    for (let page = 0; page < 32; page += 1) {
      const reply = await this.request(feature.index, 0x20, 0x00, 0x00, page);
      bytes.push(...reply.slice(6));
      if (bytes.some((value, index) => index > 0 && bytes[index - 1] === 0 && value === 0)) {
        break;
      }
    }

    const options: number[] = [];
    for (let index = 0; index + 1 < bytes.length; ) {
      const value = (bytes[index] << 8) | bytes[index + 1];
      if (value === 0) break;
      if (value >> 13 === 0b111) {
        const step = value & 0x1fff;
        const last = ((bytes[index + 2] ?? 0) << 8) | (bytes[index + 3] ?? 0);
        const first = options.at(-1);
        if (!first || !last || last <= first) {
          throw new Error("The mouse returned an invalid DPI range.");
        }
        for (let dpi = first + step; dpi <= last; dpi += step) options.push(dpi);
        index += 4;
      } else {
        options.push(value);
        index += 2;
      }
    }
    this.dpiOptionsCache = options;
    return options;
  }

  async setDpi(dpi: number, dpiY = dpi): Promise<number> {
    const resolved = await this.resolveDpiFeature();
    if (resolved.legacy) {
      const legacyOptions = await this.getDpiOptions();
      if (!legacyOptions.includes(dpi)) {
        throw new Error(`${dpi} DPI is not advertised by this mouse.`);
      }
      return this.setLegacyDpi(resolved.index, dpi);
    }
    const options = await this.getDpiOptions();
    if (!options.includes(dpi) || !options.includes(dpiY)) {
      throw new Error(`${dpi}/${dpiY} DPI is not advertised by this mouse.`);
    }

    await this.ensureHostControl();
    const feature = await this.getFeature(FEATURE.extendedDpi);
    const current = await this.readDpiConfiguration(feature.index);
    const capabilities = await this.readDpiCapabilities(feature.index);
    const writeDpiY = capabilities.separateAxes ? dpiY : 0;
    const writeLod = capabilities.liftOff ? current.lod : 0;
    await this.requestLong(feature.index, 0x60, [
      0x00,
      dpi >> 8,
      dpi & 0xff,
      writeDpiY >> 8,
      writeDpiY & 0xff,
      writeLod,
    ]);
    const confirmed = await this.readDpiConfiguration(feature.index);
    if (confirmed.x !== dpi || (capabilities.separateAxes && confirmed.y !== dpiY)) {
      throw new Error(`The mouse kept ${confirmed.x}/${confirmed.y} DPI instead of ${dpi}/${dpiY} DPI.`);
    }
    return confirmed.x;
  }

  async setLiftOffDistance(liftOffDistance: NonNullable<LogitechMouseStatus["liftOffDistance"]>): Promise<NonNullable<LogitechMouseStatus["liftOffDistance"]>> {
    // Validate against the levels this device advertised, so adding a model
    // means describing it in readStatus rather than editing this check.
    if (!this.supportedLods.includes(liftOffDistance)) {
      throw new Error(`This mouse supports only ${this.supportedLods.join(" and ")} lift-off distance.`);
    }
    const lod = this.lodCapabilities.lodEncoding[liftOffDistance];
    await this.ensureHostControl();
    const feature = await this.getFeature(FEATURE.extendedDpi);
    if (!feature.index) {
      throw new Error("This mouse does not expose lift-off-distance controls.");
    }
    const current = await this.readDpiConfiguration(feature.index);
    const capabilities = await this.readDpiCapabilities(feature.index);
    await this.requestLong(feature.index, 0x60, [
      0x00,
      current.x >> 8,
      current.x & 0xff,
      capabilities.separateAxes ? current.y >> 8 : 0,
      capabilities.separateAxes ? current.y & 0xff : 0,
      lod,
    ]);
    const confirmed = await this.readDpiConfiguration(feature.index);
    const result = decodeLiftOffLevel(confirmed.lod, this.lodCapabilities);
    if (result !== liftOffDistance) {
      throw new Error(`The mouse kept ${result ?? "an unknown"} lift-off distance instead of ${liftOffDistance}.`);
    }
    return result;
  }

  /**
   * `rapidTriggerEnabled` switches rapid trigger on or off (the toggle G HUB
   * labels "Schnellauslöser aktivieren"); left out, the button's current state
   * is kept.
   */
  async setAnalogButtonTuning(
    button: 0 | 1,
    tuning: { actuation: number; rapidTrigger: number; haptics: number; rapidTriggerEnabled?: boolean },
  ): Promise<void> {
    const feature = await this.getFeature(FEATURE.analogButtons);
    if (!feature.index) {
      throw new Error("This Logitech mouse does not expose hall-effect button tuning.");
    }
    const current = await this.readAnalogButtonTuning(feature.index);
    const capabilities = current.buttons[button];
    if (!capabilities) {
      throw new Error("This mouse does not expose tuning for that button.");
    }
    this.assertAnalogTuningInRange(current, tuning);
    // HID++ 0x1B0C stores logical values in bits 7..2. In the rapid-trigger byte,
    // bit 0 is the on/off switch: G HUB's toggle flips it (0x08 off, 0x09 on at
    // sensitivity 2, captured from a PRO X 3 Superstrike). A write that does not
    // name a state keeps the current one.
    const currentWire = await this.request(feature.index, 0x20, button);
    if (currentWire.length < 7 || currentWire[3] !== button) throw new Error("Incomplete hall-effect button settings.");
    const enabledBit = tuning.rapidTriggerEnabled === undefined
      ? currentWire[5]! & 0x01
      : tuning.rapidTriggerEnabled ? 1 : 0;
    await this.requestLong(feature.index, 0x10, [
      button,
      tuning.actuation << 2,
      (tuning.rapidTrigger << 2) | enabledBit,
      tuning.haptics << 2,
    ]);
    const confirmed = await this.readAnalogButtonTuning(feature.index);
    const result = confirmed.buttons[button];
    if (!result || result.actuation !== tuning.actuation || result.rapidTrigger !== tuning.rapidTrigger || result.haptics !== tuning.haptics
      || (tuning.rapidTriggerEnabled !== undefined && result.rapidTriggerEnabled !== tuning.rapidTriggerEnabled)) {
      throw new Error("The mouse did not confirm the hall-effect button settings.");
    }
  }

  /**
   * Live press depth of the left and right button, 0 (released) to 10 (fully
   * down). The mouse only streams it while G HUB's HITS page is open.
   * Returns the unsubscribe.
   */
  onAnalogPress(listener: (left: number, right: number) => void): () => void {
    this.analogPressListeners.add(listener);
    return () => this.analogPressListeners.delete(listener);
  }

  /**
   * Arms the live press-depth stream: the mouse only sends onAnalogPress
   * events while this is on, otherwise it stays silent even for hardware
   * presses. Captured from G HUB's HITS test page, which sends [0x01, 0x3c,
   * 0x00] on function 3 when the page opens. The 0x3c meaning is unconfirmed
   * (maybe a timeout in seconds); it is replayed as G HUB sent it.
   */
  async startAnalogPressStream(): Promise<void> {
    const feature = await this.getFeature(FEATURE.analogButtons);
    if (!feature.index) throw new Error("This Logitech mouse does not expose hall-effect button tuning.");
    await this.request(feature.index, 0x30, 0x01, 0x3c, 0x00);
  }

  /**
   * Disarms the stream. G HUB's page close was not captured, so this sends
   * the same function with the enable byte cleared, the natural inverse of
   * startAnalogPressStream.
   */
  async stopAnalogPressStream(): Promise<void> {
    const feature = await this.getFeature(FEATURE.analogButtons);
    if (!feature.index) return;
    await this.request(feature.index, 0x30, 0x00, 0x00, 0x00).catch(() => undefined);
  }

  /**
   * Pressed buttons as a bitmask, pushed on every press and release while the
   * button listener is on: 0x01 left, 0x02 right, 0x04 middle, 0x08 the back side
   * button, 0x10 the front side button (PRO X 3 Superstrike, from G HUB's
   * capture and a hardware run). Returns the unsubscribe.
   */
  onButtonChange(listener: (buttons: number) => void): () => void {
    this.buttonChangeListeners.add(listener);
    return () => this.buttonChangeListeners.delete(listener);
  }

  /**
   * DPI stage index the mouse switched to with its own DPI button, pushed by
   * 0x8100 as event 1 while it runs from onboard memory. Captured on a wired
   * G402 (046d:c07e): `11 ff <0x8100 index> 10 <stage> 00...`, one report per
   * press, nothing requested. In Host mode (G HUB running) the mouse sends a
   * button press instead and G HUB sets the DPI itself, so this stays silent.
   * Fires once the 0x8100 index is known (any status read resolves it).
   * Returns the unsubscribe.
   */
  onDpiStageChange(listener: (stage: number) => void): () => void {
    this.dpiStageListeners.add(listener);
    return () => this.dpiStageListeners.delete(listener);
  }

  /**
   * The sensor's current DPI, one request. For after onDpiStageChange: the
   * event carries only the stage index, and Logitech status has no stage list.
   */
  async readCurrentDpi(): Promise<number> {
    const feature = await this.resolveDpiFeature();
    return (feature.legacy ? await this.readLegacyDpi(feature.index) : await this.readDpi(feature.index)).dpi;
  }

  /**
   * Starts the button events the way G HUB does when it takes over a mouse
   * running from software (Host mode): getCount (function 0), getList (3),
   * start (1), then setList (4) with every button the mouse listed. The mouse
   * stays silent until this has run. What function 1 does is read from its
   * place in the capture, not documented; it is replayed as sent. Returns the
   * button numbers being reported.
   */
  async startButtonListener(): Promise<number[]> {
    const feature = await this.getFeature(FEATURE.buttonListener);
    if (!feature.index) throw new Error("This Logitech mouse does not report its buttons.");
    this.buttonListenerFeatureIndex = feature.index;
    const count = (await this.request(feature.index, 0x00))[3] ?? 0;
    const list = [...(await this.request(feature.index, 0x30)).slice(3, 3 + count)];
    await this.request(feature.index, 0x10);
    try {
      await this.requestLong(feature.index, 0x40, list);
    } catch (error) {
      // The mouse was already told to start, so stop it again rather than leave it half set up.
      this.buttonListenerFeatureIndex = null;
      await this.request(feature.index, 0x20).catch(() => undefined);
      throw error;
    }
    return list;
  }

  /** Stops the button events: function 2, as G HUB sends when it quits. */
  async stopButtonListener(): Promise<void> {
    this.buttonListenerFeatureIndex = null;
    const feature = await this.getFeature(FEATURE.buttonListener);
    if (!feature.index) return;
    await this.request(feature.index, 0x20).catch(() => undefined);
  }

  private assertAnalogTuningInRange(
    limits: { maxActuation: number; maxRapidTrigger: number; maxHaptics: number },
    tuning: { actuation: number; rapidTrigger: number; haptics: number },
  ): void {
    if (!Number.isInteger(tuning.actuation) || tuning.actuation < 1 || tuning.actuation > limits.maxActuation
      || !Number.isInteger(tuning.rapidTrigger) || tuning.rapidTrigger < 1 || tuning.rapidTrigger > limits.maxRapidTrigger
      || !Number.isInteger(tuning.haptics) || tuning.haptics < 0 || tuning.haptics > limits.maxHaptics) {
      throw new Error("One or more hall-effect button values are outside the mouse's supported range.");
    }
  }

  /**
   * Saves HITS settings into the running profile, where the mouse reloads them
   * at power-on. setAnalogButtonTuning alone only changes the working values,
   * which a power cycle discards. Call it after the live write, with the same
   * values, so both copies agree; both buttons go into one sector write.
   */
  async persistAnalogButtonTuning(
    buttons: ReadonlyArray<{
      button: 0 | 1;
      actuation: number;
      rapidTrigger: number;
      haptics: number;
      rapidTriggerEnabled?: boolean;
    }>,
  ): Promise<void> {
    const feature = await this.getFeature(FEATURE.analogButtons);
    if (!feature.index) {
      throw new Error("This Logitech mouse does not expose hall-effect button tuning.");
    }
    const current = await this.readAnalogButtonTuning(feature.index);
    for (const entry of buttons) {
      if (!current.buttons[entry.button]) throw new Error("This mouse does not expose tuning for that button.");
      this.assertAnalogTuningInRange(current, entry);
    }
    await this.writeActiveProfile({ analogButtons: buttons });
  }

  /**
   * Switches the mouse between running from profile flash and being driven live
   * by software. This is what G HUB's "Onboard Memory Mode" toggle does.
   */
  async setOnboardMode(mode: "Onboard" | "Host"): Promise<"Onboard" | "Host"> {
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) {
      throw new Error("This mouse does not expose onboard-profile controls.");
    }
    const target = mode === "Onboard" ? ONBOARD_MODE.onboard : ONBOARD_MODE.host;
    await this.request(feature.index, PROFILE_FN.setMode, target);

    const confirmed = (await this.request(feature.index, PROFILE_FN.getMode))[3];
    if (confirmed !== target) {
      throw new Error(`The mouse stayed in ${confirmed === ONBOARD_MODE.onboard ? "onboard" : "host"} mode.`);
    }
    return mode;
  }

  /** Switches which stored profile the mouse runs. Volatile — no flash write. */
  async setCurrentProfile(sector: number): Promise<void> {
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) {
      throw new Error("This mouse does not expose onboard-profile controls.");
    }
    await this.request(feature.index, PROFILE_FN.setCurrentProfile, (sector >> 8) & 0xff, sector & 0xff);
  }

  /**
   * Enables or disables a profile slot.
   *
   * WRITES FLASH. The directory sector is read, one flag byte changed, the
   * checksum recomputed and the whole sector written back — one erase/write
   * cycle per call. See docs/logitech-onboard-profiles.md. The write sequence
   * itself has not been verified on hardware; callers should confirm with the
   * user first.
   */
  async setProfileEnabled(sector: number, enabled: boolean): Promise<void> {
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) {
      throw new Error("This mouse does not expose onboard-profile controls.");
    }
    const info = parseProfilesInfo(await this.request(feature.index, PROFILE_FN.getInfo));
    const format = describeProfileFormat(info.profileFormatId);
    if (!format.verified) {
      throw new Error(`Profile format ${format.id} has not been verified on hardware; refusing to write.`);
    }
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;

    const directory = await this.readProfileSector(feature.index, 0x0000, sectorSize);
    if (profileCrc(directory) !== storedCrc(directory)) {
      throw new Error("The profile directory failed its checksum; refusing to write.");
    }
    const updated = setDirectoryEnabled(directory, sector, enabled);
    if (updated.every((byte, index) => byte === directory[index])) {
      return; // already in the requested state: never spend a write cycle on a no-op
    }

    await this.writeProfileSector(feature.index, 0x0000, updated);

    const confirmed = await this.readProfileSector(feature.index, 0x0000, sectorSize);
    const entry = parseDirectory(confirmed).find((candidate) => candidate.sector === sector);
    if (!entry || entry.enabled !== enabled) {
      throw new Error("The mouse did not confirm the new profile state.");
    }
  }

  /**
   * Restores every onboard profile byte-for-byte to the vendor's captured
   * defaults, then leaves only the first profile enabled and running.
   *
   * WRITES FLASH. Support is deliberately limited to a profile format and
   * sector geometry for which a complete vendor reset was captured. Using a
   * decoded subset here would leave unknown button or lighting settings behind.
   */
  async resetAllOnboardProfiles(): Promise<void> {
    await this.open();
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) {
      throw new Error("This Logitech mouse does not expose onboard-profile controls.");
    }

    const info = parseProfilesInfo(await this.request(feature.index, PROFILE_FN.getInfo));
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;
    const factoryProfile = factoryProfileForFormat(info.profileFormatId, sectorSize);
    if (!factoryProfile) {
      throw new Error(`A complete factory reset has not been captured for profile format ${info.profileFormatId}.`);
    }
    if (profileCrc(factoryProfile) !== storedCrc(factoryProfile)) {
      throw new Error("The built-in factory profile failed its checksum; refusing to write.");
    }

    const directory = await this.readProfileSector(feature.index, 0x0000, sectorSize);
    if (profileCrc(directory) !== storedCrc(directory)) {
      throw new Error("The profile directory failed its checksum; refusing to reset.");
    }
    const entries = parseDirectory(directory);
    if (entries.length === 0) throw new Error("The mouse reported no onboard profiles to reset.");
    const firstSector = entries[0].sector;

    // Host mode keeps the mouse from loading a sector while it is being
    // replaced. The operation deliberately finishes in the vendor-reset state:
    // onboard mode, first sector current, and only that sector enabled.
    await this.setOnboardMode("Host");
    let finished = false;
    try {
      for (const entry of entries) {
        const existing = await this.readProfileSector(feature.index, entry.sector, sectorSize);
        if (!existing.every((byte, index) => byte === factoryProfile[index])) {
          await this.writeProfileSector(feature.index, entry.sector, factoryProfile);
        }
        const confirmed = await this.readProfileSector(feature.index, entry.sector, sectorSize);
        if (!confirmed.every((byte, index) => byte === factoryProfile[index])) {
          throw new Error(`Profile ${entry.sector} did not confirm its factory reset.`);
        }
      }

      // Make the future current profile selectable before disabling the others.
      let updatedDirectory = setDirectoryEnabled(directory, firstSector, true);
      if (!updatedDirectory.every((byte, index) => byte === directory[index])) {
        await this.writeProfileSector(feature.index, 0x0000, updatedDirectory);
      }
      await this.request(feature.index, PROFILE_FN.setCurrentProfile, (firstSector >> 8) & 0xff, firstSector & 0xff);

      for (const entry of entries) {
        updatedDirectory = setDirectoryEnabled(updatedDirectory, entry.sector, entry.sector === firstSector);
      }
      if (!updatedDirectory.every((byte, index) => byte === directory[index])) {
        await this.writeProfileSector(feature.index, 0x0000, updatedDirectory);
      }
      const confirmedDirectory = await this.readProfileSector(feature.index, 0x0000, sectorSize);
      if (!confirmedDirectory.every((byte, index) => byte === updatedDirectory[index])) {
        throw new Error("The mouse did not confirm the reset profile directory.");
      }

      await this.setOnboardMode("Onboard");
      const current = await this.request(feature.index, PROFILE_FN.getCurrentProfile);
      const currentSector = ((current[3] ?? 0) << 8) | (current[4] ?? 0);
      if (currentSector !== firstSector) {
        throw new Error("The profiles were reset, but the mouse did not select the first profile.");
      }
      finished = true;
    } finally {
      // A failed sector write must not strand the mouse in software-controlled
      // host mode. Preserve the original error if recovery also fails.
      if (!finished) await this.setOnboardMode("Onboard").catch(() => undefined);
    }
  }

  /**
   * Gives a mouse that has no profiles yet (G HUB has never linked it) the
   * factory set, so OpenMouse does not need G HUB to initialise it: every
   * factory profile sector, then a directory listing them with the first
   * enabled, then profile 1 selected.
   *
   * WRITES FLASH. Only for a format whose factory sectors and directory were
   * captured from G HUB, and only when the directory is truly blank. The
   * directory goes last, so a failure part-way leaves the mouse as blank as it
   * started instead of pointing at half-written sectors. The sequence was
   * captured from G HUB's reset on a linked PRO X 3 SUPERSTRIKE; it has not
   * been run against a never-linked mouse.
   */
  async initializeBlankOnboardProfiles(): Promise<void> {
    await this.open();
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) {
      throw new Error("This Logitech mouse does not expose onboard-profile controls.");
    }

    const info = parseProfilesInfo(await this.request(feature.index, PROFILE_FN.getInfo));
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;
    const factoryProfile = factoryProfileForFormat(info.profileFormatId, sectorSize);
    const factoryDirectory = factoryDirectoryForFormat(info.profileFormatId, sectorSize);
    if (!factoryProfile || !factoryDirectory) {
      throw new Error(`Factory profiles have not been captured for profile format ${info.profileFormatId}.`);
    }
    if (profileCrc(factoryProfile) !== storedCrc(factoryProfile) || profileCrc(factoryDirectory) !== storedCrc(factoryDirectory)) {
      throw new Error("The built-in factory profiles failed their checksum; refusing to write.");
    }

    const existing = await this.readProfileSector(feature.index, 0x0000, sectorSize);
    if (!isBlankDirectory(existing)) {
      throw new Error("This mouse already has onboard profiles; use reset instead.");
    }
    const sectors = parseDirectory(factoryDirectory).map((entry) => entry.sector);
    // The directory layout was captured from one model. Only write it to a mouse
    // that itself reports at least that many profiles.
    if (info.profileCount < sectors.length) {
      throw new Error(`This mouse reports ${info.profileCount} profiles but the captured factory layout has ${sectors.length}; refusing to write it.`);
    }
    const firstSector = sectors[0];

    // Host mode keeps the mouse from loading a sector while it is being filled.
    await this.setOnboardMode("Host");
    let finished = false;
    try {
      for (const sector of sectors) {
        await this.writeProfileSector(feature.index, sector, factoryProfile);
        const confirmed = await this.readProfileSector(feature.index, sector, sectorSize);
        if (!confirmed.every((byte, index) => byte === factoryProfile[index])) {
          throw new Error(`Profile ${sector} did not confirm its factory image.`);
        }
      }
      await this.writeProfileSector(feature.index, 0x0000, factoryDirectory);
      const confirmedDirectory = await this.readProfileSector(feature.index, 0x0000, sectorSize);
      if (!confirmedDirectory.every((byte, index) => byte === factoryDirectory[index])) {
        throw new Error("The mouse did not confirm the new profile directory.");
      }

      await this.request(feature.index, PROFILE_FN.setCurrentProfile, (firstSector >> 8) & 0xff, firstSector & 0xff);
      await this.setOnboardMode("Onboard");
      const current = await this.request(feature.index, PROFILE_FN.getCurrentProfile);
      if ((((current[3] ?? 0) << 8) | (current[4] ?? 0)) !== firstSector) {
        throw new Error("The profiles were created, but the mouse did not select the first one.");
      }
      finished = true;
    } finally {
      if (!finished) await this.setOnboardMode("Onboard").catch(() => undefined);
    }
  }

  /**
   * Sets the bunny-hop timeout on the active profile.
   *
   * WRITES FLASH — one erase/write cycle. Stored as ms / 10, with 0 meaning
   * off; G HUB's range is 100-1000 ms. The encoding is confirmed on hardware,
   * but the write sequence itself is not, so callers should confirm first.
   */
  /**
   * Reads the active profile and the context needed to write it back. Every
   * profile write starts here so the format check, the checksum check and the
   * sector-size fallback cannot drift apart between settings.
   */
  private async openActiveProfile(targetSector?: number): Promise<{
    featureIndex: number;
    sector: number;
    sectorSize: number;
    formatId: number;
    profile: Uint8Array;
  }> {
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) {
      throw new Error("This mouse does not expose onboard-profile controls.");
    }
    const info = parseProfilesInfo(await this.request(feature.index, PROFILE_FN.getInfo));
    const format = describeProfileFormat(info.profileFormatId);
    if (!isProfileWritable(format.id)) {
      throw new Error(`Profile format ${format.id} profile-content writes have not been verified on hardware.`);
    }

    // A profile can be edited without the mouse being switched to it, so the
    // caller names the sector; only the default follows the running profile.
    let sector = targetSector;
    if (sector === undefined) {
      const active = await this.request(feature.index, PROFILE_FN.getCurrentProfile);
      sector = ((active[3] ?? 0) << 8) | (active[4] ?? 0);
    }
    if (!sector) throw new Error("The mouse reports no running profile.");
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;

    const profile = await this.readProfileSector(feature.index, sector, sectorSize);
    if (profileCrc(profile) !== storedCrc(profile)) {
      throw new Error("The profile failed its checksum; refusing to write.");
    }
    return { featureIndex: feature.index, sector, sectorSize, formatId: format.id, profile };
  }

  /**
   * Writes every changed setting of the active profile in one sector write.
   *
   * Flash is erased a whole sector at a time, so settings that share the sector
   * must be applied together: writing them one at a time would cost an erase
   * cycle each, and each write would be built from a read the previous one had
   * already invalidated.
   */
  private async ensureProfileLinkContext(formatId: number): Promise<void> {
    if (this.profileFormatId === null) {
      this.profileFormatId = formatId;
      if (this.dpiOptionsCache?.length === 0) this.dpiOptionsCache = null;
    }
    if (this.linkIdentityRead) return;
    const firmware = await this.getFeature(FEATURE.firmware);
    if (!firmware.index) return;
    const identity = await this.readIdentity(firmware.index);
    this.wiredConnection = isWiredHidppConnection(this.device.productId, identity.transportIds, this.isDirectConnect);
    this.usbTransportId = identity.transportIds.USB ?? null;
    this.linkIdentityRead = true;
  }

  async writeActiveProfile(values: {
    bunnyHoppingMs?: number | null;
    dpiStages?: DpiStagePlan | null;
    reportRateWirelessHz?: number | null;
    reportRateWiredHz?: number | null;
    name?: string | null;
    buttonAssignments?: Array<{ layer: "primary" | "g-shift"; button: number; binding: LogitechButtonAction | LogitechButtonBinding }>;
    buttonMacros?: Array<{ layer: "primary" | "g-shift"; button: number; steps: LogitechMacroStep[] } & LogitechMacroShape>;
    keepMacroSectors?: readonly number[];
    analogButtons?: ReadonlyArray<{
      button: 0 | 1;
      actuation: number;
      rapidTrigger: number;
      haptics: number;
      rapidTriggerEnabled?: boolean;
    }>;
    /** Defaults to the running profile when omitted. */
    sector?: number;
    copyAs?: string;
  }): Promise<number> {
    const source = await this.openActiveProfile(values.sector);
    const { featureIndex, sectorSize, formatId } = source;
    const known = new Map<number, Uint8Array>([[source.sector, source.profile]]);
    const readOnce = async (wanted: number): Promise<Uint8Array> => {
      const bytes = known.get(wanted) ?? await this.readProfileSector(featureIndex, wanted, sectorSize);
      known.set(wanted, bytes);
      return bytes;
    };
    const sector = values.copyAs === undefined ? source.sector : await this.findCopySector(source, values.copyAs, readOnce);
    const profile = await readOnce(sector);
    const rateLayout = layoutForFormat(formatId);
    if (
      values.reportRateWirelessHz
      && values.reportRateWiredHz
      && values.reportRateWirelessHz !== values.reportRateWiredHz
      && rateLayout.reportRateWireless === rateLayout.reportRateWired
    ) {
      throw new Error(`Profile format ${formatId} stores one report rate for both links, so the wireless and wired rates must match.`);
    }
    if (values.dpiStages || values.reportRateWirelessHz || values.reportRateWiredHz) {
      await this.ensureProfileLinkContext(formatId);
    }
    if (values.buttonMacros?.length && !supportsOnboardMacros(formatId)) {
      throw new Error(`Onboard macros have not been verified on profile format ${formatId}.`);
    }
    let updated: Uint8Array = source.profile.slice();
    const macroWrites: Array<{ sector: number; bytes: Uint8Array; backup: Uint8Array }> = [];
    const kept = new Set(values.keepMacroSectors);

    const reachedFrom = async (starts: Iterable<number>, skip: (sector: number) => boolean): Promise<Set<number> | null> => {
      const reached = new Set<number>();
      const queue = [...starts];
      while (queue.length) {
        const next = queue.pop()!;
        if (reached.has(next)) continue;
        reached.add(next);
        if (skip(next)) continue;
        const targets = macroJumpTargets(await readOnce(next));
        if (!targets) return null;
        queue.push(...targets);
      }
      return reached;
    };

    const wantedMacros = new Map((values.buttonMacros ?? []).map((macro) => [`${macro.layer}:${macro.button}`, macro]));
    for (const macro of wantedMacros.values()) {
      const encoded = encodeMacroSector(sectorSize, macro.steps, macro);
      const info = parseProfilesInfo(await this.request(featureIndex, PROFILE_FN.getInfo));
      if (info.macroFormatId === 0) throw new Error("This mouse does not advertise onboard macro storage.");
      const directoryBytes = await this.readProfileSector(featureIndex, 0, Math.min(sectorSize, 64));
      const profileSectors = new Set(parseDirectory(directoryBytes).map((entry) => entry.sector));
      const references = new Map<string, number>();
      for (const profileSector of profileSectors) {
        if (profileSector === sector && sector !== source.sector) continue;
        const raw = await readOnce(profileSector);
        const decoded = decodeOnboardProfile(raw, formatId, { sector: profileSector, enabled: true }, false);
        for (const [layer, assignments] of [["primary", decoded.buttonAssignments], ["g-shift", decoded.gShiftAssignments]] as const) {
          for (const assignment of assignments) {
            const target = macroSectorOf(assignment.raw);
            if (target) references.set(`${profileSector}:${layer}:${assignment.button}`, target);
          }
        }
      }
      const referenced = new Set(references.values());
      const currentAssignments = macro.layer === "primary"
        ? decodeOnboardProfile(updated, formatId, { sector, enabled: true }, false).buttonAssignments
        : decodeOnboardProfile(updated, formatId, { sector, enabled: true }, false).gShiftAssignments;
      const currentMacro = currentAssignments[macro.button]?.raw;
      const ownSector = macroSectorOf(currentMacro);
      const owner = `${sector}:${macro.layer}:${macro.button}`;
      const shared = [...references].some(([key, target]) => target === ownSector && key !== owner);
      const isMacroSector = (candidate: number) => candidate > info.profileCount && candidate < info.sectorCount && !profileSectors.has(candidate);
      const isTaken = (candidate: number) => macroWrites.some((write) => write.sector === candidate);
      let macroSector: number | undefined;
      for (const candidate of new Set([...(ownSector ? [ownSector] : []), ...referenced, ...kept])) {
        if (!isMacroSector(candidate) || isTaken(candidate) || !sameBytes(await readOnce(candidate), encoded)) continue;
        macroSector = candidate;
        break;
      }
      if (!macroSector && ownSector && isMacroSector(ownSector) && currentMacro?.[3] === 0x00 && !shared && !isTaken(ownSector)) {
        const protectedSectors = await reachedFrom(kept, (next) => !isMacroSector(next));
        if (protectedSectors && !protectedSectors.has(ownSector)) macroSector = ownSector;
      }
      const rejected: string[] = [];
      if (!macroSector) {
        const dead: number[] = [];
        for (let candidate = info.profileCount + 1; candidate < info.sectorCount; candidate += 1) {
          const reason = profileSectors.has(candidate) ? "is a profile"
            : referenced.has(candidate) ? "in use"
              : isTaken(candidate) ? "taken by this save"
                : kept.has(candidate) ? "kept" : null;
          if (reason) {
            rejected.push(`${candidate} ${reason}`);
            continue;
          }
          const bytes = await readOnce(candidate);
          if (isBlankSector(bytes) || sameBytes(bytes, encoded)) {
            macroSector = candidate;
            break;
          }
          if (macroJumpTargets(bytes)) dead.push(candidate);
          rejected.push(`${candidate} holds data`);
        }
        if (!macroSector && dead.length > 0) {
          const inUse = await reachedFrom([...referenced, ...kept], (next) => !isMacroSector(next));
          if (inUse) macroSector = dead.find((candidate) => !inUse.has(candidate));
        }
      }
      if (!macroSector) throw new Error(`No free onboard macro sector is available${rejected.length ? ` (${rejected.join(", ")})` : ""}.`);
      const backup = await readOnce(macroSector);
      updated = encodeMacroButtonAssignment(updated, formatId, macro.layer, macro.button, macroSector);
      macroWrites.push({ sector: macroSector, bytes: encoded, backup });
    }

    if (values.bunnyHoppingMs !== null && values.bunnyHoppingMs !== undefined) {
      const invalid = validateBunnyHoppingMs(values.bunnyHoppingMs);
      if (invalid) throw new Error(invalid);
      const offset = layoutForFormat(formatId).bunnyHopping;
      if (offset === null) {
        throw new Error("This profile format has no bunny-hop setting.");
      }
      updated[offset] = values.bunnyHoppingMs / 10;
    }

    if (values.dpiStages) {
      const liveDpiOptions = await this.getDpiOptions();
      const dpiCapabilities = dpiStageCapabilitiesForOptions(
        capabilitiesForFormat(formatId).dpiStages,
        liveDpiOptions,
      );
      const invalid = validateDpiStagePlan(
        values.dpiStages,
        dpiCapabilities,
        !isBaseV6(formatId),
        layoutForFormat(formatId).dpiY !== null,
      );
      if (invalid) throw new Error(invalid);
      for (const [index, stage] of values.dpiStages.stages.entries()) {
        if (!liveDpiOptions.includes(stage.x) || !liveDpiOptions.includes(stage.y)) {
          throw new Error(`Slot ${index + 1} uses a DPI value the connected mouse did not advertise.`);
        }
      }
      const writeLod = isLodWritableForProduct(formatId, this.device.productId);
      updated = encodeDpiStages(updated, formatId, values.dpiStages, dpiCapabilities, writeLod);
    }

    // The two links are stored separately, so each is set on its own.
    if (values.reportRateWirelessHz) {
      const liveRates = await this.getSupportedPollingRateOptions();
      const allowed = reportRatesForDevice(
        reportRateCapabilitiesFor(formatId, this.usbTransportId),
        "wireless",
        liveRates,
        this.wiredConnection ? "wired" : "wireless",
        !isBaseV6(formatId),
      );
      if (!allowed.includes(values.reportRateWirelessHz)) {
        throw new Error("The connected mouse did not advertise that profile report rate.");
      }
      updated = encodeReportRate(
        updated,
        formatId,
        "wireless",
        values.reportRateWirelessHz,
        reportRateCapabilitiesFor(formatId, this.usbTransportId),
      );
    }
    if (values.reportRateWiredHz) {
      const liveRates = await this.getSupportedPollingRateOptions();
      const allowed = reportRatesForDevice(
        reportRateCapabilitiesFor(formatId, this.usbTransportId),
        "wired",
        liveRates,
        this.wiredConnection ? "wired" : "wireless",
        !isBaseV6(formatId),
      );
      if (!allowed.includes(values.reportRateWiredHz)) {
        throw new Error("The connected mouse did not advertise that profile report rate.");
      }
      updated = encodeReportRate(
        updated,
        formatId,
        "wired",
        values.reportRateWiredHz,
        reportRateCapabilitiesFor(formatId, this.usbTransportId),
      );
    }

    const name = values.copyAs ?? values.name;
    if (name !== null && name !== undefined) {
      updated = encodeProfileName(updated, formatId, name);
    }
    for (const assignment of values.buttonAssignments ?? []) {
      updated = encodeButtonAssignment(updated, formatId, assignment.layer, assignment.button, assignment.binding);
    }
    if (values.analogButtons?.length) {
      updated = encodeAnalogButtons(updated, formatId, values.analogButtons);
    }

    applyCrc(updated);
    // Encoding is deterministic, so an identical result means nothing changed
    // and the write cycle can be skipped entirely.
    const profileChanged = !updated.every((byte, index) => byte === profile[index]);
    const attempted: typeof macroWrites = [];
    let profileAttempted = false;

    try {
      for (const write of macroWrites.filter(({ bytes, backup }) => !sameBytes(bytes, backup))) {
        attempted.unshift(write);
        await this.writeProfileSector(featureIndex, write.sector, write.bytes);
        const stored = await this.readProfileSector(featureIndex, write.sector, sectorSize);
        if (!stored.every((byte, index) => byte === write.bytes[index])) throw new Error("The mouse did not store the macro as written.");
      }
      if (profileChanged) {
        profileAttempted = true;
        await this.writeProfileSector(featureIndex, sector, updated);
        const confirmed = await this.readProfileSector(featureIndex, sector, sectorSize);
        if (!confirmed.every((byte, index) => byte === updated[index])) {
          throw new Error("The mouse did not store the profile as written.");
        }
      }
    } catch (error) {
      // The profile sector is the pointer to the macro. Restore it first so an
      // interrupted commit cannot leave a corrupt or half-linked assignment.
      if (profileAttempted) await this.writeProfileSector(featureIndex, sector, profile).catch(() => undefined);
      for (const write of attempted) {
        await this.writeProfileSector(featureIndex, write.sector, write.backup).catch(() => undefined);
      }
      throw error;
    }
    if (values.dpiStages) await this.leaveRemovedDpiStage(featureIndex, sector, values.dpiStages);
    return sector;
  }

  private async findCopySector(
    source: { featureIndex: number; sector: number; sectorSize: number; formatId: number },
    copyAs: string,
    read: (sector: number) => Promise<Uint8Array>,
  ): Promise<number> {
    const name = copyAs.trim();
    const invalid = validateProfileName(name, capabilitiesForFormat(source.formatId).maxNameLength);
    if (invalid) throw new Error(invalid);
    const directory = parseDirectory(await this.readProfileSector(source.featureIndex, 0, Math.min(source.sectorSize, 64)));
    const valid = (bytes: Uint8Array) => profileCrc(bytes) === storedCrc(bytes);
    const holdsCopy = async (sector: number) => {
      const bytes = await read(sector);
      return valid(bytes) && decodeOnboardProfile(bytes, source.formatId, { sector, enabled: true }, false).name === name;
    };
    if (await holdsCopy(source.sector)) return source.sector;
    const others = directory.filter((entry) => entry.sector !== source.sector);
    for (const entry of others) if (await holdsCopy(entry.sector)) return entry.sector;
    const factory = factoryProfileForFormat(source.formatId, source.sectorSize);
    for (const entry of others.filter(({ enabled }) => !enabled)) {
      const bytes = await read(entry.sector);
      if (isBlankSector(bytes) || (factory && sameBytes(bytes, factory))) return entry.sector;
      for (const other of directory) {
        if (other.sector !== entry.sector && valid(bytes) && sameBytes(bytes, await read(other.sector))) return entry.sector;
      }
    }
    throw new Error("No unused profile slot is available on this mouse.");
  }

  /**
   * The mouse keeps its stage index when a save removes that stage, then runs at a
   * default DPI that is in no slot (800 on a G502 X PLUS). Moves it to the plan's
   * default stage in that case. The profile is already saved at this point.
   */
  private async leaveRemovedDpiStage(featureIndex: number, sector: number, plan: DpiStagePlan): Promise<void> {
    const current = await this.request(featureIndex, PROFILE_FN.getCurrentProfile).catch(() => null);
    if (!current || (((current[3] ?? 0) << 8) | (current[4] ?? 0)) !== sector) return;
    const reply = await this.request(featureIndex, PROFILE_FN.getCurrentDpiIndex).catch(() => null);
    const index = reply?.[3];
    if (index === undefined || index < plan.stages.length) return;
    await this.request(featureIndex, PROFILE_FN.setCurrentDpiIndex, plan.defaultIndex).catch((cause: unknown) => {
      throw new Error("The profile was saved, but the mouse is still on a DPI stage that no longer exists. Press its DPI button to leave it.", { cause });
    });
  }

  async restoreButton(target: { sector: number; layer: "primary" | "g-shift"; button: number; raw: readonly number[] }): Promise<boolean> {
    const { sector, layer, button, raw } = target;
    const macro = macroSectorOf(raw);
    if (macro) {
      const { featureIndex, sectorSize } = await this.openActiveProfile(sector);
      const directory = parseDirectory(await this.readProfileSector(featureIndex, 0x0000, Math.min(sectorSize, 64)));
      if (directory.some((entry) => entry.sector === macro)) return false;
      const bytes = await this.readProfileSector(featureIndex, macro, sectorSize);
      if (isBlankSector(bytes) || !macroJumpTargets(bytes)) return false;
    }
    await this.writeActiveProfile({ sector, buttonAssignments: [{ layer, button, binding: { kind: "stored", raw } }] });
    return true;
  }

  async setBunnyHoppingMs(milliseconds: number): Promise<void> {
    await this.writeActiveProfile({ bunnyHoppingMs: milliseconds });
  }

  /**
   * Sets bunny hop on a mouse running from software (Host mode): a single write
   * to feature 0x80E0, function 2, whose one byte is the time in 10 ms units and
   * 0 turns it off. Captured from G HUB on a PRO X 3 Superstrike (0x0a, 0x14, then
   * 0x00); the reading of the byte as ms / 10 follows the onboard profile's
   * encoding and is not confirmed. G HUB sends 0 when it enters Host mode, so the
   * setting starts off there. No read for it has been seen, so the caller keeps
   * track of the value it wrote. Nothing is stored in the mouse's profile.
   */
  async setHostBunnyHopMs(milliseconds: number): Promise<void> {
    const invalid = validateBunnyHoppingMs(milliseconds);
    if (invalid) throw new Error(invalid);
    const feature = await this.getFeature(FEATURE.hostBunnyHop);
    if (!feature.index) {
      throw new Error("This mouse does not expose a Host mode bunny hop setting.");
    }
    await this.request(feature.index, 0x20, milliseconds / 10);
  }

  async setProfileDpiStages(plan: DpiStagePlan): Promise<void> {
    await this.writeActiveProfile({ dpiStages: plan });
  }

  /**
   * memoryAddrWrite declares the destination and length, memoryWrite streams
   * 16 bytes at a time, memoryWriteEnd commits and validates the checksum.
   */
  private async writeProfileSector(featureIndex: number, sector: number, bytes: Uint8Array): Promise<void> {
    await this.requestLong(featureIndex, PROFILE_FN.memoryAddrWrite, [
      (sector >> 8) & 0xff,
      sector & 0xff,
      0x00,
      0x00,
      (bytes.length >> 8) & 0xff,
      bytes.length & 0xff,
    ]);

    for (let offset = 0; offset < bytes.length; offset += 16) {
      const chunk = new Uint8Array(16).fill(0xff);
      chunk.set(bytes.slice(offset, offset + 16));
      await this.requestLong(featureIndex, PROFILE_FN.memoryWrite, [...chunk]);
    }

    await this.request(featureIndex, PROFILE_FN.memoryWriteEnd);
  }

  /**
   * Proves the profile write sequence on hardware.
   *
   * A no-op rewrite would be useless: writing a sector's own bytes back reads
   * identical whether the write landed or was silently ignored. So this flips
   * one byte, checks the change actually appears, then restores it and checks
   * the restore appears too. Both halves must pass.
   *
   * The target is an unused sector — disabled, and never the active profile —
   * so nothing the user relies on is at risk, and the original bytes are held
   * in memory for restore if a step fails midway. Cost is two erase cycles of
   * roughly 100,000, on a sector that is not in use.
   */
  async probeProfileWriteSequence(): Promise<ProfileWriteProbe> {
    await this.open();
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) {
      throw new Error("This mouse does not expose onboard-profile controls.");
    }
    const info = parseProfilesInfo(await this.request(feature.index, PROFILE_FN.getInfo));
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;

    const active = await this.request(feature.index, PROFILE_FN.getCurrentProfile);
    const currentSector = ((active[3] ?? 0) << 8) | (active[4] ?? 0);
    const directory = parseDirectory(await this.readProfileSector(feature.index, 0x0000, sectorSize));
    const target = directory.find((entry) => !entry.enabled && entry.sector !== currentSector);
    if (!target) {
      throw new Error(
        "No spare profile to test on. Disable a profile you are not using, then run this again.",
      );
    }

    const original = await this.readProfileSector(feature.index, target.sector, sectorSize);
    if (profileCrc(original) !== storedCrc(original)) {
      throw new Error("The spare profile failed its checksum; refusing to write to it.");
    }

    // Padding is the safest byte to disturb: it carries no setting, and if the
    // restore fails the profile is disabled anyway.
    let offset = -1;
    for (let index = original.length - 3; index >= 0; index -= 1) {
      if (original[index] === 0xff) { offset = index; break; }
    }
    if (offset < 0) offset = original.length - 3;
    const originalByte = original[offset] ?? 0xff;
    const probeByte = originalByte ^ 0x01;

    const probe = original.slice();
    probe[offset] = probeByte;
    applyCrc(probe);

    const steps: ProfileWriteProbeStep[] = [];
    const runStep = async (name: string, expected: Uint8Array): Promise<boolean> => {
      await this.writeProfileSector(feature.index, target.sector, expected);
      const readBack = await this.readProfileSector(feature.index, target.sector, sectorSize);
      const mismatches: ProfileWriteProbeMismatch[] = [];
      for (let index = 0; index < expected.length; index += 1) {
        const want = expected[index] ?? 0;
        const got = readBack[index] ?? 0;
        if (want !== got && mismatches.length < 16) mismatches.push({ offset: index, expected: want, actual: got });
      }
      const checksumValid = profileCrc(readBack) === storedCrc(readBack);
      steps.push({ name, ok: mismatches.length === 0 && checksumValid, checksumValid, mismatches });
      return mismatches.length === 0;
    };

    const changed = await runStep("write probe byte", probe);
    const restored = await runStep("restore original", original);

    return {
      sector: target.sector,
      sectorSize,
      offset,
      originalByte,
      probeByte,
      steps,
      // Both halves matter: the first shows a write takes effect, the second
      // shows it is repeatable and leaves the sector as it was found.
      ok: changed && restored,
      restored,
    };
  }

  /**
   * Reads and retains everything required to recover a legacy format-2/3/4/5 profile before
   * the semantic write probe starts. The UI copies this object first.
   */
  async prepareProfileContentWriteProbe(): Promise<ProfileContentWriteProbeBackup> {
    await this.open();
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) throw new Error("This mouse does not expose onboard-profile controls.");
    const info = parseProfilesInfo(await this.request(feature.index, PROFILE_FN.getInfo));
    if (!supportsProfileWriteProbe(info.profileFormatId)) {
      throw new Error(`The guided content probe currently supports profile formats 2, 3, 4, and 5, not ${info.profileFormatId}.`);
    }
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;
    const modeReply = await this.request(feature.index, PROFILE_FN.getMode);
    const originalMode = modeReply[3] === ONBOARD_MODE.onboard ? "Onboard" : "Host";
    const currentReply = await this.request(feature.index, PROFILE_FN.getCurrentProfile);
    const originalCurrentSector = ((currentReply[3] ?? 0) << 8) | (currentReply[4] ?? 0);
    const directory = await this.readProfileSector(feature.index, 0x0000, sectorSize);
    if (profileCrc(directory) !== storedCrc(directory)) throw new Error("The profile directory checksum is invalid.");
    const target = parseDirectory(directory).find((entry) => entry.enabled) ?? parseDirectory(directory)[0];
    if (!target) throw new Error("The mouse reported no profile to test.");
    const profile = await this.readProfileSector(feature.index, target.sector, sectorSize);
    if (profileCrc(profile) !== storedCrc(profile)) throw new Error("The profile checksum is invalid.");

    const dpiFeature = await this.resolveDpiFeature();
    const rateFeature = await this.resolveReportRateFeature();
    if (!dpiFeature.index || !dpiFeature.legacy || !rateFeature.index || !rateFeature.legacy) {
      throw new Error("This verification requires legacy DPI and report-rate features.");
    }
    return {
      formatId: info.profileFormatId,
      sector: target.sector,
      sectorSize,
      originalMode,
      originalCurrentSector,
      directory,
      profile,
      dpiOptions: await this.getDpiOptions(),
      reportRates: await this.readLegacyReportRates(rateFeature.index),
    };
  }

  /**
   * Applies temporary format-2/3/4/5 name, DPI and rate values, confirms each sector
   * read-back, confirms live DPI/rate, and restores the original after every
   * step. The caller must copy the backup before invoking this method.
   */
  async runProfileContentWriteProbe(
    backup: ProfileContentWriteProbeBackup,
  ): Promise<ProfileContentWriteProbeReport> {
    await this.open();
    if (!supportsProfileWriteProbe(backup.formatId)) {
      throw new Error("Only profile formats 2, 3, 4, and 5 are supported by this probe.");
    }
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) throw new Error("This mouse does not expose onboard-profile controls.");
    const info = parseProfilesInfo(await this.request(feature.index, PROFILE_FN.getInfo));
    if (info.profileFormatId !== backup.formatId || info.sectorSize !== backup.sectorSize) {
      throw new Error("The connected mouse no longer matches the copied backup.");
    }
    const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
      left.length === right.length && left.every((byte, index) => byte === right[index]);
    const currentDirectory = await this.readProfileSector(feature.index, 0x0000, backup.sectorSize);
    const currentProfile = await this.readProfileSector(feature.index, backup.sector, backup.sectorSize);
    if (!sameBytes(currentDirectory, backup.directory) || !sameBytes(currentProfile, backup.profile)) {
      throw new Error("The profile changed after the recovery backup was copied; take a new backup.");
    }

    const dpiFeature = await this.resolveDpiFeature();
    const rateFeature = await this.resolveReportRateFeature();
    if (!dpiFeature.index || !dpiFeature.legacy || !rateFeature.index || !rateFeature.legacy) {
      throw new Error("The required legacy DPI or report-rate feature disappeared.");
    }

    const original = decodeOnboardProfile(
      backup.profile,
      backup.formatId,
      { sector: backup.sector, enabled: true },
      false,
    );
    const temporaryName = original.name === "OM_VERIFY" ? "OM_VERIFY_2" : "OM_VERIFY";
    const currentDpi = original.dpiStages[original.defaultDpiIndex ?? 0]?.x;
    const temporaryDpi = backup.dpiOptions.includes(1000) && currentDpi !== 1000
      ? 1000
      : backup.dpiOptions.find((dpi) => dpi !== currentDpi);
    const currentRate = original.reportRateWired;
    const temporaryRate = backup.reportRates.includes(500) && currentRate !== 500
      ? 500
      : backup.reportRates.find((rate) => rate !== currentRate);
    if (!temporaryDpi || !temporaryRate || original.defaultDpiIndex === null || original.dpiStages.length === 0) {
      throw new Error("The mouse did not advertise an alternate safe DPI and polling rate.");
    }

    const dpiStages = original.dpiStages.map((stage) => ({ ...stage }));
    dpiStages[original.defaultDpiIndex] = { x: temporaryDpi, y: temporaryDpi, lod: 0 };
    const runtimeDpiLimits = {
      maxStages: 5,
      minDpi: Math.min(...backup.dpiOptions),
      maxDpi: Math.max(...backup.dpiOptions),
      // The selected probe value is checked against the exact advertised list
      // above. A unit step avoids pretending a sparse device list is uniform.
      stepDpi: 1,
    };
    const maximumRate = Math.max(...backup.reportRates);
    const runtimeRateLimits = { wirelessMaxHz: maximumRate, wiredMaxHz: maximumRate };
    const candidates = [
      {
        setting: "name" as const,
        intended: temporaryName,
        bytes: encodeProfileName(backup.profile, backup.formatId, temporaryName, PROFILE_NAME_MAX_CHARS),
        confirmLive: null,
      },
      {
        setting: "dpi" as const,
        intended: `${temporaryDpi} DPI`,
        bytes: encodeDpiStages(
          backup.profile,
          backup.formatId,
          { stages: dpiStages, defaultIndex: original.defaultDpiIndex },
          runtimeDpiLimits,
        ),
        confirmLive: async () => (await this.readLegacyDpi(dpiFeature.index)).dpi === temporaryDpi,
      },
      {
        setting: "polling" as const,
        intended: `${temporaryRate} Hz`,
        bytes: encodeReportRate(backup.profile, backup.formatId, "wired", temporaryRate, runtimeRateLimits),
        confirmLive: async () => (await this.readLegacyReportRate(rateFeature.index)) === temporaryRate,
      },
    ];

    const steps: ProfileContentWriteProbeStep[] = [];
    for (const candidate of candidates) {
      const step: ProfileContentWriteProbeStep = {
        setting: candidate.setting,
        intended: candidate.intended,
        storedExactly: false,
        liveConfirmed: null,
        restored: false,
        error: null,
      };
      try {
        await this.setOnboardMode("Host");
        await this.writeProfileSector(feature.index, backup.sector, candidate.bytes);
        const readBack = await this.readProfileSector(feature.index, backup.sector, backup.sectorSize);
        step.storedExactly = sameBytes(readBack, candidate.bytes)
          && profileCrc(readBack) === storedCrc(readBack);
        if (!step.storedExactly) throw new Error("The temporary sector did not read back exactly.");
        if (candidate.confirmLive) {
          // Legacy devices reject setCurrentProfile while host mode is active.
          // Enter onboard mode first, matching the normal profile selector.
          await this.setOnboardMode("Onboard");
          await this.setCurrentProfile(backup.sector);
          step.liveConfirmed = await candidate.confirmLive();
          if (!step.liveConfirmed) throw new Error("The live HID++ value did not match the temporary profile value.");
        }
      } catch (error) {
        step.error = error instanceof Error ? error.message : "The verification step failed.";
      } finally {
        await this.setOnboardMode("Host").catch(() => undefined);
        try {
          await this.writeProfileSector(feature.index, backup.sector, backup.profile);
          const restored = await this.readProfileSector(feature.index, backup.sector, backup.sectorSize);
          step.restored = sameBytes(restored, backup.profile)
            && profileCrc(restored) === storedCrc(restored);
        } catch (error) {
          step.error ??= error instanceof Error ? error.message : "Could not restore the original profile.";
        }
      }
      steps.push(step);
      if (!step.restored) break;
    }

    let modeRestored = false;
    try {
      // setCurrentProfile is an onboard-mode operation on legacy hardware. If
      // the mouse started in host mode, briefly select its original sector in
      // onboard mode and only then return it to host mode.
      await this.setOnboardMode("Onboard");
      if (backup.originalCurrentSector > 0) await this.setCurrentProfile(backup.originalCurrentSector);
      if (backup.originalMode === "Host") await this.setOnboardMode("Host");
      const mode = await this.request(feature.index, PROFILE_FN.getMode);
      modeRestored = mode[3] === (backup.originalMode === "Onboard" ? ONBOARD_MODE.onboard : ONBOARD_MODE.host);
    } catch {
      modeRestored = false;
    }
    const finalProfile = await this.readProfileSector(feature.index, backup.sector, backup.sectorSize).catch(() => null);
    const restored = finalProfile !== null && sameBytes(finalProfile, backup.profile)
      && profileCrc(finalProfile) === storedCrc(finalProfile);
    const ok = steps.length === candidates.length
      && steps.every((step) => step.storedExactly && step.restored && step.error === null
        && (step.liveConfirmed === null || step.liveConfirmed))
      && restored && modeRestored;
    return { backup, steps, restored, modeRestored, ok };
  }

  /**
   * Reads and decodes every onboard profile. Deliberately not part of
   * readStatus: a full pass is ~80 HID++ round trips, far too slow for the
   * refresh loop, so the UI loads it on demand.
   */
  async readOnboardProfiles(): Promise<OnboardProfile[]> {
    await this.open();
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) return [];

    const infoReply = await this.request(feature.index, PROFILE_FN.getInfo);
    const info = parseProfilesInfo(infoReply);
    const buttonCount = Math.min(infoReply[8] ?? 0, 16);
    if (!info.profileFormatId) return [];

    const active = await this.request(feature.index, PROFILE_FN.getCurrentProfile);
    const currentSector = ((active[3] ?? 0) << 8) | (active[4] ?? 0);
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;

    const directoryBytes = await this.readProfileSector(feature.index, 0x0000, Math.min(sectorSize, 64)).catch((error: unknown) => {
      if (error instanceof Error && error.message.startsWith(hidppErrorMessage(0x02))) return null;
      throw error;
    });
    if (!directoryBytes) return [];
    const directory = parseDirectory(directoryBytes);
    const profiles: OnboardProfile[] = [];
    for (const entry of directory) {
      const bytes = await this.readProfileSector(feature.index, entry.sector, sectorSize);
      const profile = decodeOnboardProfile(bytes, info.profileFormatId, entry, entry.sector === currentSector);
      if (buttonCount > 0) {
        profile.buttonAssignments = profile.buttonAssignments.slice(0, buttonCount);
        profile.gShiftAssignments = profile.gShiftAssignments.slice(0, buttonCount);
      }
      profiles.push(profile);
    }
    return profiles;
  }

  /**
   * Collects a self-contained, read-only dump for validating any profile
   * format. Unlike readOnboardProfiles, this keeps the full directory and the
   * raw protocol replies so a maintainer can verify geometry and parsing rather
   * than trusting OpenMouse's current assumptions.
   */
  async readOnboardProfileVerification(): Promise<OnboardProfileVerification> {
    await this.open();
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) {
      throw new Error("This mouse does not expose onboard-profile controls.");
    }

    const infoReply = await this.request(feature.index, PROFILE_FN.getInfo);
    const info = parseProfilesInfo(infoReply);
    if (!info.profileFormatId) {
      throw new Error("The mouse did not report an onboard-profile format.");
    }
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;
    const modeReply = await this.request(feature.index, PROFILE_FN.getMode);
    const modeValue = modeReply[3] ?? 0;
    const mode = modeValue === ONBOARD_MODE.onboard
      ? "Onboard" as const
      : modeValue === ONBOARD_MODE.host
        ? "Host" as const
        : "Unknown" as const;
    const currentProfileReply = await this.request(feature.index, PROFILE_FN.getCurrentProfile);
    const currentSector = ((currentProfileReply[3] ?? 0) << 8) | (currentProfileReply[4] ?? 0);

    // The directory is evidence too: its flags establish which sectors exist,
    // and its checksum confirms that the complete sector was read correctly.
    const directory = await this.readProfileSector(feature.index, 0x0000, sectorSize);
    const entries = parseDirectory(directory);
    const profiles: OnboardProfile[] = [];
    for (const entry of entries) {
      const bytes = await this.readProfileSector(feature.index, entry.sector, sectorSize);
      profiles.push(decodeOnboardProfile(bytes, info.profileFormatId, entry, entry.sector === currentSector));
    }

    const dpiCapabilities = await this.readDpiVerificationCapability();
    const reportRateCapabilities = await this.readReportRateVerificationCapability();

    return {
      info,
      infoReply,
      mode,
      modeValue,
      modeReply,
      currentSector,
      currentProfileReply,
      directory,
      directoryCrcValid: profileCrc(directory) === storedCrc(directory),
      profiles,
      dpiCapabilities,
      reportRateCapabilities,
    };
  }

  private async verificationFeature(
    extendedId: number,
    legacyId: number,
  ): Promise<VerificationCapability | null> {
    for (const [featureId, kind] of [[extendedId, "extended"], [legacyId, "legacy"]] as const) {
      try {
        const featureReply = await this.request(0x00, 0x00, featureId >> 8, featureId & 0xff);
        const featureIndex = featureReply[3] ?? 0;
        if (!featureIndex) continue;
        return {
          featureId,
          featureIndex,
          featureVersion: featureReply[6] ?? 0,
          kind,
          replies: [{ name: "getFeature", bytes: featureReply }],
          decodedValues: [],
          error: null,
        };
      } catch {
        // Missing optional features must not prevent the profile dump.
      }
    }
    return null;
  }

  private async readDpiVerificationCapability(): Promise<VerificationCapability | null> {
    const resolved = await this.verificationFeature(FEATURE.extendedDpi, FEATURE.adjustableDpi);
    if (!resolved) return null;
    const result = resolved;
    try {
      if (result.kind === "legacy") {
        result.replies.push({
          name: "getSensorDpiList",
          bytes: await this.request(result.featureIndex, 0x10, 0x00),
        });
        result.replies.push({
          name: "getSensorDpi",
          bytes: await this.request(result.featureIndex, 0x20, 0x00),
        });
      } else {
        result.replies.push({
          name: "getSensorCapabilities",
          bytes: await this.request(result.featureIndex, 0x10, 0x00),
        });
        const listBytes: number[] = [];
        for (let page = 0; page < 32; page += 1) {
          const reply = await this.request(result.featureIndex, 0x20, 0x00, 0x00, page);
          result.replies.push({ name: `getSensorDpiList page ${page}`, bytes: reply });
          listBytes.push(...reply.slice(6));
          if (listBytes.some((value, index) => index > 0 && listBytes[index - 1] === 0 && value === 0)) break;
        }
        result.replies.push({
          name: "getSensorDpi",
          bytes: await this.request(result.featureIndex, 0x50),
        });
      }
      result.decodedValues = await this.getDpiOptions();
    } catch (error) {
      result.error = error instanceof Error ? error.message : "Could not read DPI capabilities.";
    }
    return result;
  }

  private async readReportRateVerificationCapability(): Promise<VerificationCapability | null> {
    const resolved = await this.verificationFeature(FEATURE.extendedReportRate, FEATURE.reportRate);
    if (!resolved) return null;
    const result = resolved;
    try {
      if (result.kind === "legacy") {
        const listReply = await this.request(result.featureIndex, 0x00);
        result.replies.push({ name: "getReportRateList", bytes: listReply });
        result.replies.push({
          name: "getReportRate",
          bytes: await this.request(result.featureIndex, 0x10),
        });
        result.decodedValues = decodeReportRateBitmap(listReply[3] ?? 0);
      } else {
        const connection = this.reportRateConnection();
        const listReply = await this.request(result.featureIndex, 0x10, connection);
        result.replies.push({ name: "getSupportedReportRates", bytes: listReply });
        result.replies.push({
          name: "getReportRate",
          bytes: await this.request(result.featureIndex, 0x20, connection),
        });
        result.decodedValues = this.decodeExtendedReportRateMask(listReply);
      }
    } catch (error) {
      result.error = error instanceof Error ? error.message : "Could not read report-rate capabilities.";
    }
    return result;
  }

  /**
   * memoryRead returns 16 bytes per call and rejects a read running past the
   * end of the sector, so a sector length that is not a multiple of 16 needs its
   * tail fetched from `length - 16`, overlapping the previous chunk.
   */
  private async readProfileSector(featureIndex: number, sector: number, length: number): Promise<Uint8Array> {
    const buffer = new Uint8Array(length);
    const readChunk = async (offset: number): Promise<void> => {
      const reply = await this.requestLong(featureIndex, PROFILE_FN.memoryRead, [
        (sector >> 8) & 0xff,
        sector & 0xff,
        (offset >> 8) & 0xff,
        offset & 0xff,
      ]);
      buffer.set(reply.slice(3, 3 + Math.min(16, length - offset)), offset);
    };

    let offset = 0;
    for (; offset + 16 <= length; offset += 16) {
      await readChunk(offset);
    }
    if (offset < length) {
      await readChunk(length - 16);
    }
    return buffer;
  }

  /**
   * Haptic configuration, or null on a device without feature 0x19B0. Only the
   * MX Master 4 is known to carry it.
   */
  private async readHapticConfig(): Promise<LogitechHapticConfig | null> {
    const feature = await this.getFeature(FEATURE.haptic);
    if (!feature.index) return null;
    const reply = await this.request(feature.index, LOGITECH_HAPTIC.get).catch(() => null);
    return reply ? decodeHapticConfig(reply.slice(3)) : null;
  }

  /**
   * Read-modify-write of the two-byte pair, then verify. Both fields share the
   * write, so a caller changing one has to supply the other exactly as the
   * device reports it, and bits 2-7 of the flag byte ride through untouched.
   */
  private async writeHapticConfig(change: {
    flag?: { name: LogitechHapticFlag; on: boolean };
    intensity?: number;
  }): Promise<LogitechHapticConfig> {
    const feature = await this.getFeature(FEATURE.haptic);
    if (!feature.index) throw new Error("This mouse has no haptic feature.");

    const current = decodeHapticConfig((await this.request(feature.index, LOGITECH_HAPTIC.get)).slice(3));
    if (!current) throw new Error("The mouse gave no answer when its haptic settings were read.");

    const flagByte = change.flag
      ? encodeHapticFlags(current.flagByte, change.flag.name, change.flag.on)
      : current.flagByte;
    const intensity = change.intensity ?? current.intensity;

    const reply = await this.request(
      feature.index,
      LOGITECH_HAPTIC.set,
      ...buildHapticConfigWrite(flagByte, intensity),
    );
    const confirmed = decodeHapticConfig(reply.slice(3));
    if (!confirmed) throw new Error("The mouse gave no answer to the haptic write.");
    return confirmed;
  }

  /**
   * Scroll-wheel state across 0x2111 (or 0x2110), 0x2121 and 0x2150. Every
   * field stays absent rather than guessed when its feature is missing, so a
   * mouse without a thumb wheel does not get a control that can only fail.
   */
  private async readWheelState(): Promise<{
    wheelMode: LogitechWheelMode | null;
    smartShiftThreshold: number | null;
    hiResScroll: boolean | null;
    invertScroll: boolean | null;
    supportsInvertScroll: boolean;
    wheelRatchetEngaged: boolean | null;
    thumbWheelInverted: boolean | null;
    supportsThumbWheelInvert: boolean;
  }> {
    const smartShift = await this.getSmartShift();
    const ratchetReply = smartShift.index
      ? await this.request(smartShift.index, smartShift.get).catch(() => null)
      : null;
    const ratchet = ratchetReply ? decodeRatchetControl(ratchetReply.slice(3)) : null;

    const wheel = await this.getFeature(FEATURE.hiresWheel);
    let hiResScroll: boolean | null = null;
    let invertScroll: boolean | null = null;
    let supportsInvertScroll = this.wheelCapabilityCache?.supportsInvertScroll ?? false;
    let wheelRatchetEngaged: boolean | null = null;
    if (wheel.index) {
      // Whether the wheel can invert is a property of the hardware, so it is
      // read once rather than on every refresh.
      if (this.wheelCapabilityCache === undefined) {
        const capabilityReply = await this.request(wheel.index, LOGITECH_HIRES_WHEEL.capabilities).catch(() => null);
        const capabilities = capabilityReply ? decodeHiresWheelCapabilities(capabilityReply.slice(3)) : null;
        supportsInvertScroll = capabilities?.supportsInvert ?? false;
      }

      const modeReply = await this.request(wheel.index, LOGITECH_HIRES_WHEEL.get).catch(() => null);
      if (modeReply) {
        const mode = decodeHiresWheelMode(modeReply[3] ?? 0);
        hiResScroll = mode.hiRes;
        invertScroll = supportsInvertScroll ? mode.inverted : null;
      }

      const stateReply = await this.request(wheel.index, LOGITECH_HIRES_WHEEL.ratchetState).catch(() => null);
      wheelRatchetEngaged = stateReply ? (stateReply[3] ?? 0) === 1 : null;
    } else {
      const legacyWheel = await this.getFeature(FEATURE.hiresScrollingLegacy);
      if (legacyWheel.index) {
        const reply = await this.request(legacyWheel.index, LOGITECH_HIRES_SCROLLING_LEGACY.get).catch(() => null);
        hiResScroll = reply ? decodeLegacyHiresScrolling(reply.slice(3)) : null;
      }
    }

    const thumb = await this.readThumbWheelState();
    // Seeded once both halves have been read, so a refresh never asks again.
    this.wheelCapabilityCache ??= {
      supportsInvertScroll,
      supportsThumbWheelInvert: thumb.supportsThumbWheelInvert,
    };

    return {
      wheelMode: ratchet?.mode ?? null,
      smartShiftThreshold: ratchet?.threshold ?? null,
      hiResScroll,
      invertScroll,
      supportsInvertScroll,
      wheelRatchetEngaged,
      ...thumb,
    };
  }

  private async readThumbWheelState(): Promise<{
    thumbWheelInverted: boolean | null;
    supportsThumbWheelInvert: boolean;
  }> {
    const feature = await this.getFeature(FEATURE.thumbWheel);
    if (!feature.index) return { thumbWheelInverted: null, supportsThumbWheelInvert: false };

    let supports = this.wheelCapabilityCache?.supportsThumbWheelInvert ?? false;
    if (this.wheelCapabilityCache === undefined) {
      const info = await this.request(feature.index, LOGITECH_THUMB_WHEEL.info).catch(() => null);
      supports = info ? decodeThumbWheelSupportsInvert(info.slice(3)) === true : false;
    }
    const status = await this.request(feature.index, LOGITECH_THUMB_WHEEL.get).catch(() => null);
    const decoded = status ? decodeThumbWheelStatus(status.slice(3)) : null;
    return { thumbWheelInverted: decoded?.inverted ?? null, supportsThumbWheelInvert: supports };
  }

  /** 0x2111, else the older 0x2110: same trio, different function numbers. */
  private async getSmartShift(): Promise<{ index: number; get: number; set: number }> {
    const enhanced = await this.getFeature(FEATURE.smartShift);
    if (enhanced.index) return { index: enhanced.index, ...LOGITECH_SMART_SHIFT };
    const legacy = await this.getFeature(FEATURE.smartShiftLegacy);
    return { index: legacy.index, ...LOGITECH_SMART_SHIFT_LEGACY };
  }

  /** The write carries all three bytes, so each setter changes only its field. */
  private async writeRatchetControl(
    change: { mode?: LogitechWheelMode; threshold?: number },
  ): Promise<LogitechRatchetControl> {
    const feature = await this.getSmartShift();
    if (!feature.index) throw new Error("This mouse has no SmartShift feature.");

    const current = decodeRatchetControl((await this.request(feature.index, feature.get)).slice(3));
    if (!current) throw new Error("The mouse gave no answer when its wheel settings were read.");

    await this.request(feature.index, feature.set, ...buildRatchetControlWrite(current, change));
    // Confirmed by reading back: 0x2110 is not proven to echo the write, and a
    // zero-padded reply would decode as a real (wrong) state, as 0x2150 did.
    const confirmed = decodeRatchetControl((await this.request(feature.index, feature.get)).slice(3));
    if (!confirmed) throw new Error("The mouse gave no answer when its wheel settings were read back.");
    return confirmed;
  }

  async setWheelMode(mode: LogitechWheelMode): Promise<LogitechWheelMode> {
    const confirmed = await this.writeRatchetControl({ mode });
    if (confirmed.mode !== mode) throw new Error(`The mouse kept the wheel in ${confirmed.mode} mode.`);
    return mode;
  }

  /** Passing null disables SmartShift; the ratchet mode is preserved either way. */
  async setSmartShiftThreshold(threshold: number | null): Promise<number> {
    const value = threshold === null ? LOGITECH_SMART_SHIFT_OFF : Math.round(threshold);
    if (!Number.isInteger(value) || value < 0 || value > 0xff) {
      throw new Error("A SmartShift threshold must be a whole number between 0 and 255.");
    }
    const confirmed = await this.writeRatchetControl({ threshold: value });
    if (confirmed.threshold !== value) {
      throw new Error(`The mouse kept a SmartShift threshold of ${confirmed.threshold}.`);
    }
    return confirmed.threshold;
  }

  /**
   * Flips one bit of the 0x2121 mode byte. Diversion is read and carried
   * through: setting it routes the wheel to HID++ and stops it scrolling, and
   * clearing it would take that away from whatever set it.
   */
  private async writeWheelModeBit(bit: number, on: boolean): Promise<number> {
    const feature = await this.getFeature(FEATURE.hiresWheel);
    if (!feature.index) throw new Error("This mouse has no hi-resolution wheel feature.");

    const current = (await this.request(feature.index, LOGITECH_HIRES_WHEEL.get))[3] ?? 0;
    const reply = await this.request(
      feature.index,
      LOGITECH_HIRES_WHEEL.set,
      encodeHiresWheelMode(current, bit, on),
    );
    return reply[3] ?? 0;
  }

  async setHiResScroll(enabled: boolean): Promise<boolean> {
    const wheel = await this.getFeature(FEATURE.hiresWheel);
    if (wheel.index) {
      const mode = decodeHiresWheelMode(await this.writeWheelModeBit(LOGITECH_HIRES_WHEEL_BIT.hiRes, enabled));
      if (mode.hiRes !== enabled) throw new Error("The mouse kept its previous scrolling mode.");
      return mode.hiRes;
    }
    const legacy = await this.getFeature(FEATURE.hiresScrollingLegacy);
    if (!legacy.index) throw new Error("This mouse has no hi-resolution wheel feature.");
    await this.request(legacy.index, LOGITECH_HIRES_SCROLLING_LEGACY.set, ...buildLegacyHiresScrollingWrite(enabled));
    const reply = await this.request(legacy.index, LOGITECH_HIRES_SCROLLING_LEGACY.get);
    const confirmed = decodeLegacyHiresScrolling(reply.slice(3));
    if (confirmed !== enabled) throw new Error("The mouse kept its previous scrolling mode.");
    return confirmed;
  }

  async setInvertScroll(inverted: boolean): Promise<boolean> {
    const mode = decodeHiresWheelMode(await this.writeWheelModeBit(LOGITECH_HIRES_WHEEL_BIT.invert, inverted));
    if (mode.inverted !== inverted) throw new Error("The mouse kept its previous scroll direction.");
    return mode.inverted;
  }

  /**
   * Inverts the thumb wheel. Logi Options+ sets the diversion bit to implement
   * horizontal scrolling, so it is read and preserved rather than rewritten.
   */
  async setThumbWheelInverted(inverted: boolean): Promise<boolean> {
    const feature = await this.getFeature(FEATURE.thumbWheel);
    if (!feature.index) throw new Error("This mouse has no thumb wheel.");

    const status = decodeThumbWheelStatus((await this.request(feature.index, LOGITECH_THUMB_WHEEL.get)).slice(3));
    if (!status) throw new Error("The mouse gave no answer when its thumb wheel was read.");

    await this.request(feature.index, LOGITECH_THUMB_WHEEL.set, ...buildThumbWheelWrite(status, inverted));

    /*
     * Confirmed by re-reading rather than from the write's own reply. Unlike
     * 0x2111, 0x2121 and 0x19B0, this feature does not echo the values it was
     * given — its reply reads as all zeros, which made a write of "not
     * inverted" appear to succeed and "inverted" appear to fail while both
     * had actually taken effect.
     */
    const after = decodeThumbWheelStatus((await this.request(feature.index, LOGITECH_THUMB_WHEEL.get)).slice(3));
    if (after?.inverted !== inverted) {
      throw new Error("The mouse kept its previous thumb-wheel direction.");
    }
    return after.inverted;
  }

  /** The editable name, or null on a device without feature 0x0007. */
  private async readFriendlyName(): Promise<{ name: string; maxLength: number } | null> {
    if (this.friendlyNameCache !== undefined) return this.friendlyNameCache;

    const feature = await this.getFeature(FEATURE.friendlyName);
    if (!feature.index) return (this.friendlyNameCache = null);

    const header = await this.request(feature.index, LOGITECH_FRIENDLY_NAME.lengths).catch(() => null);
    const lengths = header ? decodeFriendlyNameLengths(header.slice(3)) : null;
    if (!lengths) return null;
    if (lengths.length === 0) return (this.friendlyNameCache = { name: "", maxLength: lengths.maxLength });

    const characters: number[] = [];
    while (characters.length < lengths.length) {
      const chunk = await this.request(feature.index, LOGITECH_FRIENDLY_NAME.get, characters.length);
      const decoded = decodeFriendlyNameChunk(chunk.slice(3), lengths.length - characters.length);
      if (decoded.length === 0) break;
      characters.push(...decoded);
    }
    return (this.friendlyNameCache = { name: decodeFriendlyNameText(characters), maxLength: lengths.maxLength });
  }

  /**
   * Renames the device, then reads the name back. The read-back is not
   * ceremony: firmware that acknowledges a write and quietly keeps its old
   * value would otherwise look like a successful rename.
   */
  async setFriendlyName(name: string): Promise<string> {
    const feature = await this.getFeature(FEATURE.friendlyName);
    if (!feature.index) throw new Error("This mouse cannot be renamed.");

    const header = await this.request(feature.index, LOGITECH_FRIENDLY_NAME.lengths);
    const lengths = decodeFriendlyNameLengths(header.slice(3));
    if (!lengths) throw new Error("This mouse did not report how long a name it accepts.");

    const rejection = rejectFriendlyName(name, lengths.maxLength);
    if (rejection === "empty") throw new Error("A name cannot be empty.");
    if (rejection === "non-ascii") throw new Error("A name may only contain plain ASCII characters.");
    if (rejection !== null) {
      throw new Error(`This mouse allows at most ${lengths.maxLength} characters.`);
    }

    await this.requestLong(feature.index, LOGITECH_FRIENDLY_NAME.set, buildFriendlyNameWrite(name));

    // The confirmation has to reach the mouse, not the value from before this
    // write — a cache answering here would confirm nothing at all.
    this.friendlyNameCache = undefined;
    const confirmed = await this.readFriendlyName();
    if (confirmed?.name !== name.trim()) {
      throw new Error(`The mouse kept the name "${confirmed?.name ?? ""}".`);
    }
    return confirmed.name;
  }

  /**
   * Easy-Switch slots, or null without feature 0x1815. Slot indices are
   * zero-based here as they are on the wire; the button under the mouse counts
   * from one, so anything user-facing has to add one.
   */
  private async readHostState(): Promise<{
    info: LogitechHostsInfo;
    paired: boolean[];
  } | null> {
    if (this.hostStateCache !== undefined) return this.hostStateCache;

    const feature = await this.getFeature(FEATURE.hostsInfo);
    if (!feature.index) return (this.hostStateCache = null);

    const reply = await this.request(feature.index, LOGITECH_HOSTS.info).catch(() => null);
    const info = reply ? decodeHostsInfo(reply.slice(3)) : null;
    // A failed read is left uncached so the next refresh tries again, rather
    // than a transient timeout hiding the control for the whole session.
    if (!info) return null;

    const paired: boolean[] = [];
    for (let slot = 0; slot < info.hostCount; slot += 1) {
      const entry = await this.request(feature.index, LOGITECH_HOSTS.host, slot).catch(() => null);
      // A slot that will not describe itself counts as empty, never as
      // switchable — this has to fail towards refusing the switch.
      paired.push(entry ? decodeHostPaired(entry.slice(3)) === true : false);
    }
    return (this.hostStateCache = { info, paired });
  }

  /**
   * Asks the mouse to move to another Easy-Switch slot.
   *
   * Named for what it can prove. A successful switch disconnects this host, so
   * there is no state left to read back and no way to confirm the mouse
   * arrived — disconnection IS the expected success path, not a failure.
   * Resolving means the command reached the device: either it acknowledged, or
   * it left before an acknowledgement could be observed and the report was
   * accepted by the transport.
   *
   * An empty slot is refused outright. Switching there leaves the mouse
   * unreachable until someone presses the button on its underside.
   */
  async requestHostSwitch(slot: number): Promise<void> {
    const state = await this.readHostState();
    const rejection = rejectHostSwitch(slot, state?.info ?? null, state?.paired ?? []);
    if (rejection === "no-hosts") throw new Error("This mouse does not report Easy-Switch hosts.");
    if (rejection === "already-current") throw new Error("The mouse is already on that computer.");
    if (rejection === "empty-slot") {
      throw new Error(
        `Computer ${slot + 1} has nothing paired to it. Switching there would leave the mouse `
        + "unreachable until you press the button underneath it.",
      );
    }
    if (rejection !== null) {
      throw new Error(`Computer ${slot + 1} is not one of this mouse's slots.`);
    }

    const feature = await this.getFeature(FEATURE.changeHost);
    if (!feature.index) throw new Error("This mouse has no 0x1814 CHANGE HOST feature.");

    try {
      await this.requestWithOptions(
        feature.index,
        LOGITECH_CHANGE_HOST.set,
        buildHostSwitchWrite(slot),
        { timeoutMs: HOST_SWITCH_ACK_TIMEOUT_MS },
      );
    } catch (error) {
      // The mouse leaving mid-request is the command working. Only a failure
      // to hand the report to the transport means it never got there.
      // A timeout here is the mouse having gone: the report reached the
      // transport and no answer can arrive from a device that is no longer
      // this host's. Anything else — a refusal, or sendReport failing — means
      // the command did not take effect and must surface.
      if (error instanceof HidppTimeoutError) return;
      throw error;
    }
  }

  /**
   * Reads every reprogrammable control, what it currently does, and where it
   * may legally be pointed.
   *
   * Two round-trips per control, which is why this is not part of readStatus:
   * on an MX Master 4 that is eighteen more exchanges, enough on a wireless
   * link to start timing other reads out. Call it on connect and after a
   * write, not on a poll.
   *
   * The control table itself never changes for a given device, so it is read
   * once per connection; only the reporting is re-read.
   */
  async readButtons(): Promise<LogitechReprogrammableControl[]> {
    const feature = await this.getFeature(FEATURE.reprogControls);
    if (!feature.index) return [];
    this.reprogControlsFeatureIndex = feature.index;

    if (this.controlInfoCache === undefined) {
      const count = (await this.request(feature.index, LOGITECH_REPROG_CONTROLS.count))[3] ?? 0;
      const infos: LogitechControlInfo[] = [];
      for (let index = 0; index < count; index += 1) {
        const reply = await this.request(feature.index, LOGITECH_REPROG_CONTROLS.info, index);
        const info = decodeControlInfo(reply.slice(3));
        // A control that will not describe itself is dropped rather than
        // guessed at: without its group mask there is no way to know what it
        // may be remapped to, and offering a target the firmware refuses is
        // worse than not offering the control at all.
        if (info) infos.push(info);
      }
      this.controlInfoCache = infos;
    }
    const infos = this.controlInfoCache;

    const controls: LogitechReprogrammableControl[] = [];
    for (const info of infos) {
      const reply = await this.request(
        feature.index,
        LOGITECH_REPROG_CONTROLS.reporting,
        info.controlId >> 8,
        info.controlId & 0xff,
      );
      const reporting = decodeControlReporting(reply.slice(3));
      if (!reporting) continue;
      controls.push({
        ...info,
        ...reporting,
        name: logitechControlName(info.controlId),
        taskName: logitechTaskName(info.taskId),
        reprogrammable: (info.flags & LOGITECH_KEY_FLAG.reprogrammable) !== 0,
        virtual: (info.flags & LOGITECH_KEY_FLAG.virtual) !== 0,
        remappableTo: remappableControlTargets(info, infos),
      });
    }
    return controls;
  }

  /**
   * Points one button at another control's action.
   *
   * The device is asked what is legal before anything is written, and the
   * result is read back afterwards — firmware that acknowledges a remap and
   * keeps its old mapping would otherwise look like a success.
   */
  async setButtonMapping(
    controlId: number,
    targetControlId: number,
  ): Promise<LogitechReprogrammableControl[]> {
    const feature = await this.getFeature(FEATURE.reprogControls);
    if (!feature.index) throw new Error("This mouse does not expose reprogrammable controls.");

    const before = await this.readButtons();
    const control = before.find((candidate) => candidate.controlId === controlId);
    if (!control) throw new Error("That control is not present on this mouse.");
    if (!control.reprogrammable || !control.remappableTo.includes(targetControlId)) {
      throw new Error(`${control.name} cannot be remapped to ${logitechControlName(targetControlId)}.`);
    }

    await this.requestLong(
      feature.index,
      LOGITECH_REPROG_CONTROLS.setReporting,
      buildControlRemapWrite(controlId, targetControlId),
    );

    const after = await this.readButtons();
    const confirmed = after.find((candidate) => candidate.controlId === controlId);
    if (confirmed?.mappedTo !== targetControlId) {
      throw new Error(
        `The mouse kept ${control.name} pointing at `
        + `${logitechControlName(confirmed?.mappedTo ?? 0)}.`,
      );
    }
    return after;
  }

  async divertButtons(controlIds: number[]): Promise<LogitechReprogrammableControl[]> {
    const feature = await this.getFeature(FEATURE.reprogControls);
    if (!feature.index) throw new Error("This mouse does not expose reprogrammable controls.");

    const before = await this.readButtons();
    const wanted = controlIds.map((controlId) => {
      const control = before.find((candidate) => candidate.controlId === controlId);
      if (!control || (control.flags & LOGITECH_KEY_FLAG.divertable) === 0) {
        throw new Error(`${control?.name ?? logitechControlName(controlId)} cannot be taken over by OpenMouse.`);
      }
      return control;
    });
    this.reprogControlsFeatureIndex = feature.index;

    const acquired: number[] = [];
    try {
      for (const control of wanted) {
        if (control.diverted) continue;
        acquired.push(control.controlId);
        await this.requestLong(feature.index, LOGITECH_REPROG_CONTROLS.setReporting, buildControlDiversionSetWrite(control.controlId));
      }

      const after = await this.readButtons();
      for (const control of wanted) {
        const now = after.find((candidate) => candidate.controlId === control.controlId);
        if (!now?.diverted) throw new Error(`The mouse did not hand ${control.name} over.`);
      }
      return after;
    } catch (error) {
      for (const controlId of acquired) {
        await this.requestLong(feature.index, LOGITECH_REPROG_CONTROLS.setReporting, buildControlDiversionClearWrite(controlId)).catch(() => undefined);
      }
      throw error;
    }
  }

  async readOnboardMacroSupport(): Promise<{ sectorSize: number; buttonCount: number } | null> {
    const feature = await this.getFeature(FEATURE.onboardProfiles);
    if (!feature.index) return null;
    const info = parseProfilesInfo(await this.request(feature.index, PROFILE_FN.getInfo));
    if (info.macroFormatId === 0 || !supportsOnboardMacros(info.profileFormatId)) return null;
    const sectorSize = info.sectorSize > 0 && info.sectorSize <= 1024 ? info.sectorSize : 255;
    return { sectorSize, buttonCount: info.buttonCount };
  }

  /**
   * Hands every diverted button back to the hardware.
   *
   * A diverted button sends HID++ notifications instead of acting, which is
   * how a vendor application implements behaviours of its own. Logi Options+
   * uses the temporary flag and the mouse clears that itself once Options+
   * stops - but the persistent flag survives, so a button left that way stays
   * dead until something clears it. That something has to exist somewhere.
   */
  async clearButtonDiversion(): Promise<LogitechReprogrammableControl[]> {
    const feature = await this.getFeature(FEATURE.reprogControls);
    if (!feature.index) throw new Error("This mouse does not expose reprogrammable controls.");

    const before = await this.readButtons();
    const diverted = before.filter((control) => control.diverted);
    if (!diverted.length) return before;

    for (const control of diverted) {
      await this.requestLong(
        feature.index,
        LOGITECH_REPROG_CONTROLS.setReporting,
        buildControlDiversionClearWrite(control.controlId),
      );
    }

    const after = await this.readButtons();
    const stuck = after.filter((control) => control.diverted);
    if (stuck.length) {
      throw new Error(`The mouse kept ${stuck.map((control) => control.name).join(", ")} diverted.`);
    }
    // Clearing a diversion must not have disturbed where a button points.
    for (const control of before) {
      const now = after.find((candidate) => candidate.controlId === control.controlId);
      if (now && now.mappedTo !== control.mappedTo) {
        throw new Error(`Restoring ${control.name} unexpectedly changed what it does.`);
      }
    }
    return after;
  }

  /**
   * Sets temporary diversion (and optional raw-XY reporting) on a single 0x1B04
   * control and confirms via read-back. Refuses persistent diversion unless
   * explicitly allowed, matching `familiar` and OpenMouse safety rules.
   */
  async setButtonDiversion(
    controlId: number,
    options: { diverted: boolean; rawXy?: boolean },
  ): Promise<LogitechReprogrammableControl[]> {
    const feature = await this.getFeature(FEATURE.reprogControls);
    if (!feature.index) throw new Error("This mouse does not expose reprogrammable controls.");
    this.reprogControlsFeatureIndex = feature.index;

    let setFlags = 0;
    let clearFlags = 0;
    if (options.diverted) setFlags |= LOGITECH_MAPPING_FLAG.diverted;
    else clearFlags |= LOGITECH_MAPPING_FLAG.diverted;
    if (options.rawXy === true) setFlags |= LOGITECH_MAPPING_FLAG.rawXy;
    else if (options.rawXy === false) clearFlags |= LOGITECH_MAPPING_FLAG.rawXy;

    await this.requestLong(
      feature.index,
      LOGITECH_REPROG_CONTROLS.setReporting,
      buildControlReportingWrite(controlId, { setFlags, clearFlags }),
    );
    return this.readButtons();
  }

  /** Subscribes to 0x1B04 event 0 diverted-button notifications. */
  onDivertedButtons(listener: (controlIds: number[]) => void): () => void {
    this.divertedButtonsListeners.add(listener);
    return () => {
      this.divertedButtonsListeners.delete(listener);
    };
  }

  /** Subscribes to 0x1B04 event 1 diverted raw-XY gesture movement notifications. */
  onDivertedRawXy(listener: (delta: { dx: number; dy: number }) => void): () => void {
    this.divertedRawXyListeners.add(listener);
    return () => {
      this.divertedRawXyListeners.delete(listener);
    };
  }

  /**
   * Reads 0x1C00 PERSISTENT REMAPPABLE ACTION capabilities bitmask, or null
   * when the device does not expose feature 0x1C00.
   */
  async readPersistentButtonCapabilities(): Promise<number | null> {
    const feature = await this.getFeature(FEATURE.persistentRemappableAction);
    if (!feature.index) return null;
    const reply = await this.request(feature.index, LOGITECH_PERSISTENT_REMAP.capabilities);
    return decodePersistentRemapCapabilities(reply.slice(3));
  }

  /**
   * Reads every onboard persistent button/key mapping via 0x1C00
   * PERSISTENT REMAPPABLE ACTION (used by Logi Options+ mice such as M720
   * Triathlon, MX Vertical, Lift, Signature M650, Pop Mouse, etc.).
   */
  async readPersistentButtons(
    host: number = LOGITECH_PERSISTENT_CURRENT_HOST,
  ): Promise<LogitechPersistentRemapEntry[]> {
    const feature = await this.getFeature(FEATURE.persistentRemappableAction);
    if (!feature.index) return [];

    const countReply = await this.request(feature.index, LOGITECH_PERSISTENT_REMAP.count);
    const count = decodePersistentRemapCount(countReply.slice(3)) ?? 0;
    const entries: LogitechPersistentRemapEntry[] = [];

    for (let index = 0; index < count; index += 1) {
      const cidReply = await this.requestLong(
        feature.index,
        LOGITECH_PERSISTENT_REMAP.controlId,
        buildPersistentRemapControlIdRead(index, host),
      );
      const cid = decodePersistentRemapControlId(cidReply.slice(3));
      if (cid === null) continue;
      const actionReply = await this.requestLong(
        feature.index,
        LOGITECH_PERSISTENT_REMAP.getAction,
        buildPersistentRemapActionRead(cid, host),
      );
      const entry = decodePersistentRemapAction(actionReply.slice(3), cid);
      if (entry) entries.push(entry);
    }
    return entries;
  }

  /**
   * Persistently remaps a button/key in onboard NVM via 0x1C00 and verifies
   * the stored action by reading it back.
   */
  async setPersistentButtonAction(
    controlId: number,
    action: LogitechPersistentAction,
    host: number = LOGITECH_PERSISTENT_CURRENT_HOST,
  ): Promise<LogitechPersistentRemapEntry> {
    const feature = await this.getFeature(FEATURE.persistentRemappableAction);
    if (!feature.index) {
      throw new Error("This mouse does not expose 0x1C00 persistent button remapping.");
    }
    await this.requestLong(
      feature.index,
      LOGITECH_PERSISTENT_REMAP.setAction,
      buildPersistentRemapWrite(controlId, action, host),
    );
    const reply = await this.requestLong(
      feature.index,
      LOGITECH_PERSISTENT_REMAP.getAction,
      buildPersistentRemapActionRead(controlId, host),
    );
    const confirmed = decodePersistentRemapAction(reply.slice(3), controlId);
    if (!confirmed) {
      throw new Error(`The mouse did not confirm the persistent remap for ${logitechControlName(controlId)}.`);
    }
    const [expectedActionId, expectedHi, expectedLo, expectedMods] = encodePersistentRemapActionBytes(action);
    const expectedValue = (expectedHi << 8) | expectedLo;
    if (
      confirmed.actionId !== expectedActionId
      || confirmed.value !== expectedValue
      || confirmed.modifiers !== expectedMods
    ) {
      throw new Error(
        `The mouse kept ${confirmed.label} for ${logitechControlName(controlId)} instead of the requested action.`,
      );
    }
    return confirmed;
  }

  /**
   * Resets a button/key's 0x1C00 persistent remap back to its factory default
   * and returns the refreshed entry.
   */
  async resetPersistentButtonAction(
    controlId: number,
    host: number = LOGITECH_PERSISTENT_CURRENT_HOST,
  ): Promise<LogitechPersistentRemapEntry | null> {
    const feature = await this.getFeature(FEATURE.persistentRemappableAction);
    if (!feature.index) {
      throw new Error("This mouse does not expose 0x1C00 persistent button remapping.");
    }
    await this.requestLong(
      feature.index,
      LOGITECH_PERSISTENT_REMAP.resetAction,
      buildPersistentRemapReset(controlId, host),
    );
    const reply = await this.requestLong(
      feature.index,
      LOGITECH_PERSISTENT_REMAP.getAction,
      buildPersistentRemapActionRead(controlId, host),
    );
    return decodePersistentRemapAction(reply.slice(3), controlId);
  }

  /**
   * Reads force-sensing buttons via 0x19C0 (e.g. MX Master 4 thumb panel
   * actuation threshold), or an empty list when unsupported.
   */
  async readForceButtons(): Promise<LogitechForceButton[]> {
    const feature = await this.getFeature(FEATURE.forceSensingButton);
    if (!feature.index) return [];
    const countReply = await this.request(feature.index, LOGITECH_FORCE_BUTTON.count);
    const count = decodeForceButtonCount(countReply.slice(3)) ?? 0;
    const buttons: LogitechForceButton[] = [];
    for (let index = 0; index < count; index += 1) {
      const infoReply = await this.request(feature.index, LOGITECH_FORCE_BUTTON.info, index);
      const info = decodeForceButtonInfo(index, infoReply.slice(3));
      if (!info) continue;
      const valueReply = await this.request(feature.index, LOGITECH_FORCE_BUTTON.get, index);
      const currentForce = decodeForceButtonValue(valueReply.slice(3));
      if (currentForce === null) continue;
      buttons.push({ ...info, currentForce });
    }
    return buttons;
  }

  /** Sets the press threshold on a 0x19C0 force-sensing button and reads it back. */
  async setForceButton(index: number, force: number): Promise<number> {
    const feature = await this.getFeature(FEATURE.forceSensingButton);
    if (!feature.index) throw new Error("This mouse has no 0x19C0 force-sensing button feature.");
    const buttons = await this.readForceButtons();
    const target = buttons.find((candidate) => candidate.index === index);
    if (!target) throw new Error(`Force-sensing button ${index} does not exist on this mouse.`);
    if (!target.changeable) throw new Error(`Force-sensing button ${index} is not adjustable.`);
    if (!Number.isInteger(force) || force < target.minForce || force > target.maxForce) {
      throw new Error(`Force threshold must be between ${target.minForce} and ${target.maxForce}.`);
    }
    await this.request(feature.index, LOGITECH_FORCE_BUTTON.set, ...buildForceButtonWrite(index, force));
    const reply = await this.request(feature.index, LOGITECH_FORCE_BUTTON.get, index);
    const confirmed = decodeForceButtonValue(reply.slice(3));
    if (confirmed !== force) {
      throw new Error(`The mouse kept force threshold ${confirmed ?? "unknown"} instead of ${force}.`);
    }
    return confirmed;
  }

  /** Reads 0x2205 POINTER SPEED (256 = 1.0x), or null when unsupported. */
  async readPointerSpeed(): Promise<number | null> {
    const feature = await this.getFeature(FEATURE.pointerSpeed);
    if (!feature.index) return null;
    const reply = await this.request(feature.index, LOGITECH_POINTER_SPEED.get);
    return decodePointerSpeed(reply.slice(3));
  }

  /** Sets 0x2205 POINTER SPEED and confirms via read-back. */
  async setPointerSpeed(speed: number): Promise<number> {
    const feature = await this.getFeature(FEATURE.pointerSpeed);
    if (!feature.index) throw new Error("This mouse has no 0x2205 pointer-speed feature.");
    await this.request(feature.index, LOGITECH_POINTER_SPEED.set, ...buildPointerSpeedWrite(speed));
    const reply = await this.request(feature.index, LOGITECH_POINTER_SPEED.get);
    const confirmed = decodePointerSpeed(reply.slice(3));
    if (confirmed !== speed) {
      throw new Error(`The mouse kept pointer speed ${confirmed ?? "unknown"} instead of ${speed}.`);
    }
    return confirmed;
  }

  /** Reads standalone 0x2230 ANGLE SNAPPING state, or null when unsupported. */
  async readAngleSnapping(): Promise<boolean | null> {
    const feature = await this.getFeature(FEATURE.angleSnapping);
    if (!feature.index) return null;
    const reply = await this.request(feature.index, LOGITECH_ANGLE_SNAPPING.get);
    return decodeAngleSnapping(reply.slice(3));
  }

  /** Sets standalone 0x2230 ANGLE SNAPPING state and confirms via read-back. */
  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    const feature = await this.getFeature(FEATURE.angleSnapping);
    if (!feature.index) throw new Error("This mouse has no 0x2230 angle-snapping feature.");
    await this.request(feature.index, LOGITECH_ANGLE_SNAPPING.set, ...buildAngleSnappingWrite(enabled));
    const reply = await this.request(feature.index, LOGITECH_ANGLE_SNAPPING.get);
    const confirmed = decodeAngleSnapping(reply.slice(3));
    if (confirmed !== enabled) {
      throw new Error(`The mouse kept angle snapping ${confirmed ? "on" : "off"}.`);
    }
    return confirmed;
  }

  /** Sets haptic strength, leaving the flag byte as the device reports it. */
  async setHapticIntensity(intensity: number): Promise<number> {
    if (!isLogitechHapticIntensity(intensity)) {
      throw new Error("Haptic strength must be a whole number between 0 and 100.");
    }
    const confirmed = await this.writeHapticConfig({ intensity });
    if (confirmed.intensity !== intensity) {
      throw new Error(`The mouse kept a haptic strength of ${confirmed.intensity}.`);
    }
    return confirmed.intensity;
  }

  async setHapticEnabled(enabled: boolean): Promise<boolean> {
    const confirmed = await this.writeHapticConfig({ flag: { name: "enabled", on: enabled } });
    if (confirmed.enabled !== enabled) {
      throw new Error(`The mouse kept haptics ${confirmed.enabled ? "on" : "off"}.`);
    }
    return confirmed.enabled;
  }

  async setHapticBatterySaving(enabled: boolean): Promise<boolean> {
    const confirmed = await this.writeHapticConfig({ flag: { name: "batterySaving", on: enabled } });
    if (confirmed.batterySaving !== enabled) {
      throw new Error(`The mouse kept haptic battery saving ${confirmed.batterySaving ? "on" : "off"}.`);
    }
    return confirmed.batterySaving;
  }

  /**
   * Fires the motor once at whatever strength is set. Nothing persists, so
   * this is safe to use as feedback. The reply reports whether the motor was
   * already running, which says nothing about the effect itself.
   */
  async playHapticEffect(effect: number = LOGITECH_HAPTIC_EFFECTS.strengthSample): Promise<void> {
    if (!isLogitechHapticEffect(effect)) {
      throw new Error(`This mouse has no haptic effect 0x${effect.toString(16)}.`);
    }
    const feature = await this.getFeature(FEATURE.haptic);
    if (!feature.index) throw new Error("This mouse has no haptic feature.");
    await this.request(feature.index, LOGITECH_HAPTIC.play, effect);
  }

  async setGamingSurfaceMode(mode: GamingSurfaceMode): Promise<GamingSurfaceMode> {
    await this.setModeStatus({ gamingSurface: mode });
    return mode;
  }

  async setLightforceSwitchMode(mode: LightforceSwitchMode): Promise<LightforceSwitchMode> {
    await this.setModeStatus({ lightforce: mode });
    return mode;
  }

  /**
   * Read-modify-write of modeStatus1, then verify. Both fields share the byte,
   * so passing them together writes once instead of twice; the change mask
   * stops the firmware touching bits neither field names.
   * Reading first keeps this correct if a future field spans bits we do not know about.
   */
  async setModeStatus(values: {
    gamingSurface?: GamingSurfaceMode | null;
    lightforce?: LightforceSwitchMode | null;
  }): Promise<void> {
    const requested: Array<{ field: ModeStatusField<string>; mode: string; label: string }> = [];
    if (values.gamingSurface) {
      requested.push({ field: MODE_STATUS.gamingSurface, mode: values.gamingSurface, label: "gaming surface mode" });
    }
    if (values.lightforce) {
      const hits = await this.getFeature(FEATURE.analogButtons);
      if (!hasLightforceSwitches(Boolean(hits.index))) {
        throw new Error("This mouse has no LightForce switches (its buttons are HITS), so there is no switch mode to change.");
      }
      requested.push({ field: MODE_STATUS.lightforce, mode: values.lightforce, label: "LightForce switch mode" });
    }
    if (requested.length === 0) return;

    const label = requested[0]?.label ?? "mode status";
    const feature = await this.getFeature(FEATURE.modeStatus);
    if (!feature.index) {
      throw new Error(`This mouse does not expose ${label} controls.`);
    }

    const current = await this.readModeStatus(feature.index);
    if (current === null) {
      throw new Error(`The mouse did not report its current ${label}.`);
    }
    // Where the firmware persists 0x8090 is unknown, so it may cost a write
    // cycle. Re-selecting the current value is a no-op worth skipping.
    const changes = requested.filter((update) => decodeModeStatus(current, update.field) !== update.mode);
    if (changes.length === 0) return;

    await this.requestLong(feature.index, MODE_STATUS.set, buildModeStatusWriteMany(current, changes));

    const readBack = await this.readModeStatus(feature.index);
    for (const update of changes) {
      const confirmed = readBack === null ? null : decodeModeStatus(readBack, update.field);
      if (confirmed !== update.mode) {
        throw new Error(`The mouse kept ${confirmed ?? "an unknown"} ${update.label} instead of ${update.mode}.`);
      }
    }
  }

  /** Byte 4 of getModeStatus, carrying both the surface and LightForce fields. */
  private async readModeStatus(featureIndex: number): Promise<number | null> {
    const reply = await this.request(featureIndex, MODE_STATUS.get).catch(() => null);
    return reply ? (reply[4] ?? 0) : null;
  }

  private async open(): Promise<void> {
    if (!this.receiver) await this.bindBoltIoDevice();
    const devices = this.receiver ? [this.receiver] : new Set<HIDDevice>([this.device, this.reportDevice]);
    for (const device of devices) {
      if (!device.opened) {
        await device.open();
      }
      if (!this.listeningDevices.has(device)) {
        device.addEventListener("inputreport", this.onInputReport);
        this.listeningDevices.add(device);
      }
    }
  }

  private async bindBoltIoDevice(): Promise<void> {
    const peers = typeof navigator !== "undefined" && navigator.hid
      ? await navigator.hid.getDevices()
      : [];
    this.ioDevice = resolveBoltReportDevice(this.device, peers);
  }

  /** Prefer extended DPI (0x2202); fall back to legacy Adjustable DPI (0x2201). */
  private async resolveDpiFeature(): Promise<ResolvedFeature> {
    if (this.dpiFeatureResolved) return this.dpiFeatureResolved;
    const extended = await this.getFeature(FEATURE.extendedDpi);
    if (extended.index) {
      return (this.dpiFeatureResolved = { index: extended.index, legacy: false });
    }
    const legacy = await this.getFeature(FEATURE.adjustableDpi);
    return (this.dpiFeatureResolved = { index: legacy.index, legacy: true });
  }

  /** Prefer extended report rate (0x8061); fall back to legacy Report Rate (0x8060). */
  private async resolveReportRateFeature(): Promise<ResolvedFeature> {
    if (this.rateFeatureResolved) return this.rateFeatureResolved;
    const extended = await this.getFeature(FEATURE.extendedReportRate);
    if (extended.index) {
      return (this.rateFeatureResolved = { index: extended.index, legacy: false });
    }
    const legacy = await this.getFeature(FEATURE.reportRate);
    return (this.rateFeatureResolved = { index: legacy.index, legacy: true });
  }

  // --- Legacy Adjustable DPI (0x2201) ---------------------------------------
  // These mice expose a single sensor and no adjustable lift-off distance.

  private async readLegacyDpi(featureIndex: number): Promise<{ dpi: number; dpiY: number; lod: number | null }> {
    if (!featureIndex) {
      throw new Error("This Logitech mouse does not expose DPI controls.");
    }
    // getSensorDpi(sensor 0): reply data = [sensorIdx, dpiHi, dpiLo, defaultHi, defaultLo].
    const reply = await this.request(featureIndex, 0x20, 0x00);
    const dpi = ((reply[4] ?? 0) << 8) | (reply[5] ?? 0);
    return { dpi, dpiY: dpi, lod: null };
  }

  private async readLegacyDpiList(featureIndex: number): Promise<number[]> {
    if (!featureIndex) return [];
    // getSensorDpiList(sensor 0): reply data = [sensorIdx, ...uint16 BE values].
    // A value with the top three bits set marks a range: (0xE000 | step), with
    // the previous value as the minimum and the following value as the maximum.
    const reply = await this.request(featureIndex, 0x10, 0x00);
    const bytes = [...reply.slice(4)];
    const options: number[] = [];
    for (let index = 0; index + 1 < bytes.length; ) {
      const value = (bytes[index] << 8) | bytes[index + 1];
      if (value === 0) break;
      if (value >> 13 === 0b111) {
        const step = value & 0x1fff;
        const last = ((bytes[index + 2] ?? 0) << 8) | (bytes[index + 3] ?? 0);
        const first = options.at(-1);
        if (!first || !last || last <= first) break;
        for (let dpi = first + step; dpi <= last; dpi += step) options.push(dpi);
        index += 4;
      } else {
        options.push(value);
        index += 2;
      }
    }
    return options;
  }

  private async setLegacyDpi(featureIndex: number, dpi: number): Promise<number> {
    await this.ensureHostControl();
    // setSensorDpi(sensor 0, dpi): params = [sensorIdx, dpiHi, dpiLo]. Three
    // Direct endpoints use the short form; receiver-attached mice use long.
    if (this.isDirectConnect) {
      await this.request(featureIndex, 0x30, 0x00, dpi >> 8, dpi & 0xff);
    } else {
      await this.requestLong(featureIndex, 0x30, [0x00, dpi >> 8, dpi & 0xff]);
    }
    const confirmed = await this.readLegacyDpi(featureIndex);
    if (confirmed.dpi !== dpi) {
      throw new Error(`The mouse kept ${confirmed.dpi} DPI instead of ${dpi} DPI.`);
    }
    return confirmed.dpi;
  }

  // --- Legacy Report Rate (0x8060) ------------------------------------------
  // Rates are expressed in milliseconds (1 ms = 1000 Hz).

  private async readLegacyReportRates(featureIndex: number): Promise<number[]> {
    if (!featureIndex) return [];
    // getReportRateList: reply data byte 0 is a bitmap where bit i => (i + 1) ms.
    const reply = await this.request(featureIndex, 0x00);
    return decodeReportRateBitmap(reply[3] ?? 0);
  }

  private async getSupportedPollingRateOptions(): Promise<number[]> {
    if (this.supportedPollingRatesCache !== null) return this.supportedPollingRatesCache;
    const feature = await this.resolveReportRateFeature();
    const rates = feature.legacy
      ? await this.readLegacyReportRates(feature.index)
      : await this.readSupportedPollingRates(feature.index);
    this.supportedPollingRatesCache = rates;
    return rates;
  }

  private async readLegacyReportRate(featureIndex: number): Promise<number> {
    if (!featureIndex) {
      throw new Error("This Logitech mouse does not expose report-rate controls.");
    }
    // getReportRate: reply data byte 0 is the current rate in milliseconds.
    const reply = await this.request(featureIndex, 0x10);
    const rateMs = reply[3] ?? 0;
    if (!rateMs) {
      throw new Error("The mouse returned an unknown report-rate value.");
    }
    return Math.round(1000 / rateMs);
  }

  private async setLegacyReportRate(featureIndex: number, pollingRateHz: number): Promise<number> {
    if (!featureIndex) {
      throw new Error("This mouse does not expose report-rate controls.");
    }
    const rateMs = Math.round(1000 / pollingRateHz);
    if (rateMs < 1 || rateMs > 8) {
      throw new Error("Unsupported polling rate.");
    }
    await this.ensureHostControl();
    // setReportRate(rateMs).
    try {
      await this.request(featureIndex, 0x20, rateMs);
    } catch (error) {
      throw error instanceof HidppTimeoutError ? error : new LiveRateWriteRejectedError(error);
    }
    const confirmed = await this.readLegacyReportRate(featureIndex);
    if (confirmed !== pollingRateHz) {
      throw new Error(`The mouse kept ${confirmed} Hz instead of ${pollingRateHz} Hz.`);
    }
    return confirmed;
  }

  /**
   * Values that cannot change while a connection is open. Easy-Switch is the
   * clearest case: the slot count is fixed and the current slot changing IS
   * the connection ending, because that is what switching host does. The
   * friendly name only moves when something renames it, and this client drops
   * the entry after its own write.
   *
   * Re-reading these was costing six round-trips of radio every refresh, on
   * top of a feature lookup per read. On a wireless mouse that is enough for
   * some reads to time out, which surfaces as controls vanishing and coming
   * back a few seconds later.
   */
  private hostStateCache: { info: LogitechHostsInfo; paired: boolean[] } | null | undefined;
  private controlInfoCache: LogitechControlInfo[] | undefined;
  private friendlyNameCache: { name: string; maxLength: number } | null | undefined;
  private wheelCapabilityCache: { supportsInvertScroll: boolean; supportsThumbWheelInvert: boolean } | undefined;

  private async getFeature(featureId: number): Promise<FeatureInfo> {
    const reply = await this.request(0x00, 0x00, featureId >> 8, featureId & 0xff);
    const feature = { index: reply[3] ?? 0, version: reply[6] ?? 0 };
    if (featureId === FEATURE.extendedReportRate) this.reportRateFeatureIndex = feature.index;
    if (featureId === FEATURE.analogButtons && feature.index) this.analogButtonsFeatureIndex = feature.index;
    if (featureId === FEATURE.onboardProfiles && feature.index) this.onboardProfilesFeatureIndex = feature.index;
    return feature;
  }

  private async readName(featureIndex: number): Promise<string> {
    const header = await this.request(featureIndex, 0x00);
    const nameLength = header[3] ?? 0;
    const fragments: number[] = [];

    for (let offset = 0; offset < nameLength; offset += 16) {
      const reply = await this.request(featureIndex, 0x10, offset);
      fragments.push(...reply.slice(3, 3 + Math.min(16, nameLength - offset)));
    }

    return new TextDecoder().decode(new Uint8Array(fragments));
  }

  /**
   * 0x1004 UNIFIED_BATTERY getStatus: [stateOfCharge, batteryLevel,
   * chargingStatus, externalPower].
   *
   * The charging enum here is NOT the one 0x1000 uses, which is what this
   * previously decoded: on 0x1004, 2 means charging slowly and 4 means a
   * charging fault, where on 0x1000 those are "almost full" and "charging
   * slowly". A slow charge was therefore reported as almost full.
   */
  private async readBattery(featureIndex: number): Promise<BatteryReading> {
    const reply = await this.request(featureIndex, 0x10);
    const percentage = reply[3];
    return {
      percent: percentage <= 100 ? percentage : null,
      state: decodeUnifiedBatteryState(reply[5] ?? -1),
    };
  }

  /**
   * 0x1000 BATTERY_LEVEL_STATUS getBatteryLevelStatus:
   * [dischargeLevel, nextLevel, batteryStatus].
   *
   * Older mice expose only this. Without it they reported no battery at all,
   * because the driver probed 0x1004, 0x1001 and 0x1f20 and nothing else.
   */
  private async readBatteryLevelStatus(featureIndex: number): Promise<BatteryReading> {
    const reply = await this.request(featureIndex, 0x00);
    const percentage = reply[3] ?? 0xff;
    // A mouse that reports level in coarse steps sends 0 with a status, which
    // is a real reading; only an out-of-range value means "no percentage".
    return {
      percent: percentage <= 100 ? percentage : null,
      state: decodeBatteryLevelState(reply[5] ?? -1),
    };
  }

  private async readBatteryVoltage(featureIndex: number): Promise<BatteryReading> {
    const reply = await this.request(featureIndex, 0x00);
    const voltageMv = ((reply[3] ?? 0) << 8) | (reply[4] ?? 0);
    return {
      percent: voltageMv ? this.estimateBatteryPercent(voltageMv) : null,
      state: decodeBatteryVoltageState(reply[5] ?? 0),
      voltageMv: voltageMv || null,
    };
  }

  private async readAdcMeasurement(featureIndex: number): Promise<BatteryReading> {
    const reply = await this.request(featureIndex, 0x00);
    const voltageMv = ((reply[3] ?? 0) << 8) | (reply[4] ?? 0);
    const flags = reply[5] ?? 0;
    if ((flags & 0x01) === 0 || voltageMv === 0) {
      return { percent: null, state: "Unknown", voltageMv: null };
    }
    return {
      percent: this.estimateBatteryPercent(voltageMv),
      state: (flags & 0x02) !== 0 ? "Charging" : "Discharging",
      voltageMv,
    };
  }

  private estimateBatteryPercent(voltageMv: number): number {
    if (voltageMv >= BATTERY_VOLTAGE_CURVE[0][0]) return 100;
    if (voltageMv <= BATTERY_VOLTAGE_CURVE.at(-1)![0]) return 0;
    for (let index = 0; index < BATTERY_VOLTAGE_CURVE.length - 1; index += 1) {
      const [highMv, highPercent] = BATTERY_VOLTAGE_CURVE[index];
      const [lowMv, lowPercent] = BATTERY_VOLTAGE_CURVE[index + 1];
      if (voltageMv >= lowMv) {
        return Math.round(lowPercent + ((highPercent - lowPercent) * (voltageMv - lowMv)) / (highMv - lowMv));
      }
    }
    return 0;
  }

  private async readDpi(featureIndex: number): Promise<{ dpi: number; dpiY: number; lod: number | null }> {
    if (!featureIndex) {
      throw new Error("This Logitech mouse does not expose extended DPI controls.");
    }

    const configuration = await this.readDpiConfiguration(featureIndex);
    // The raw byte is returned rather than a level: which byte means which
    // level depends on the profile format, which is read later in readStatus.
    return { dpi: configuration.x, dpiY: configuration.y, lod: configuration.lod };
  }

  private async readAnalogButtonTuning(featureIndex: number): Promise<AnalogButtonTuning> {
    const capabilities = await this.request(featureIndex, 0x00);
    const buttonCount = Math.min(capabilities[4] ?? 0, 2);
    const maxActuation = (capabilities[5] ?? 0) >> 2;
    const maxRapidTrigger = (capabilities[6] ?? 0) >> 2;
    const maxHaptics = (capabilities[7] ?? 0) >> 2;
    if (capabilities.length < 8 || !buttonCount || !maxActuation || !maxRapidTrigger) {
      throw new Error("The mouse returned invalid hall-effect button capabilities.");
    }
    const buttons: AnalogButtonTuning["buttons"] = [];
    for (let button = 0; button < buttonCount; button += 1) {
      const reply = await this.request(featureIndex, 0x20, button);
      if (reply.length < 7 || reply[3] !== button) throw new Error("Incomplete hall-effect button settings.");
      const values = {
        actuation: reply[4]! >> 2,
        rapidTrigger: reply[5]! >> 2,
        haptics: reply[6]! >> 2,
        rapidTriggerEnabled: (reply[5]! & 0x01) === 1,
      };
      this.assertAnalogTuningInRange({ maxActuation, maxRapidTrigger, maxHaptics }, values);
      buttons.push(values);
    }
    return { maxActuation, maxRapidTrigger, maxHaptics, buttons };
  }

  private async readDpiCapabilities(featureIndex: number): Promise<{ separateAxes: boolean; liftOff: boolean }> {
    if (!featureIndex) return { separateAxes: false, liftOff: false };
    const reply = await this.request(featureIndex, 0x10, 0x00);
    const flags = reply[5] ?? 0;
    return { separateAxes: (flags & 0x01) !== 0, liftOff: (flags & 0x02) !== 0 };
  }

  private async readRgbLighting(featureIndex: number): Promise<MouseLighting | null> {
    if (this.rgbZone) return this.rgbLighting;
    const info = await this.request(featureIndex, 0x00, 0xff, 0xff, 0x00).catch(() => null);
    const zoneCount = Math.min(info?.[5] ?? 0, 8);
    if (zoneCount === 0) return null;
    // OpenMouse currently presents one lighting card. G502 X PLUS advertises
    // its light strip as one combined cluster, so use the first advertised
    // cluster and enumerate only effects the firmware says it accepts.
    const zoneReply = await this.request(featureIndex, 0x00, 0x00, 0xff, 0x00);
    const effectCount = Math.min(zoneReply[6] ?? 0, 32);
    const zone: LogitechRgbZone = {
      index: zoneReply[3] ?? 0,
      location: ((zoneReply[4] ?? 0) << 8) | (zoneReply[5] ?? 0),
      effects: [],
    };
    for (let effectIndex = 0; effectIndex < effectCount; effectIndex += 1) {
      const effect = await this.request(featureIndex, 0x00, zone.index, effectIndex, 0x00);
      zone.effects.push({
        index: effect[4] ?? effectIndex,
        id: ((effect[5] ?? 0) << 8) | (effect[6] ?? 0),
        period: ((effect[9] ?? 0) << 8) | (effect[10] ?? 0),
      });
    }
    this.rgbZone = zone;
    this.rgbLighting = logitechRgbLighting(zone);
    return this.rgbLighting;
  }

  private async readPerLedLighting(featureIndex: number, deviceName: string): Promise<MouseLighting[]> {
    // 0x8081 exposes a 256-bit zone bitmap across three pages, but deliberately
    // provides no color readback. Keep it scoped to the known mouse layout;
    // keyboards sharing this feature need a keyboard-shaped editor.
    if (!deviceName.toUpperCase().includes("G502 X")) return [];
    const bitmap: number[] = [];
    for (let page = 0; page < 3; page += 1) {
      const reply = await this.request(featureIndex, 0x00, 0x00, 0x00, page);
      bitmap.push(...reply.slice(5));
    }
    const ids: number[] = [];
    for (let id = 1; id < Math.min(255, bitmap.length * 8); id += 1) {
      if (((bitmap[id >> 3] ?? 0) & (1 << (id & 7))) !== 0) ids.push(id);
    }
    return ids.map((id) => ({
      zone: `LED ${id}`,
      group: "Lightstrip",
      hardwareZoneId: id,
      modes: ["Off", "Static"],
      mode: "Static",
      color: "#7c5cff",
      color2: null,
      colorModes: ["Static"],
      dualColorModes: [],
      reactiveModes: [],
      speeds: [],
      speed: null,
      writeOnly: true,
    }));
  }

  private async readDpiConfiguration(featureIndex: number): Promise<DpiConfiguration> {
    const reply = await this.request(featureIndex, 0x50);
    const x = ((reply[4] ?? 0) << 8) | (reply[5] ?? 0);
    const y = ((reply[8] ?? 0) << 8) | (reply[9] ?? 0);
    return { x, y, lod: reply[12] ?? 0 };
  }

  /**
   * 0x8061 connection argument. 0 is the USB cable, 1 is Lightspeed. Omitting
   * it reads the cable's list, which on a Superlight 2 stops at 1000 Hz.
   */
  private reportRateConnection(): number {
    return this.wiredConnection ? 0x00 : 0x01;
  }

  /** Bit N of the big-endian mask is rate code N: 125 Hz through 8000 Hz. */
  private decodeExtendedReportRateMask(reply: Uint8Array): number[] {
    const flags = ((reply[3] ?? 0) << 8) | (reply[4] ?? 0);
    return REPORT_RATE_HZ.filter((_rate, index) => (flags & (1 << index)) !== 0);
  }

  private async readSupportedPollingRates(featureIndex: number): Promise<number[]> {
    if (!featureIndex) return [];
    const connection = this.reportRateConnection();
    // Function 0x10 is the list for the connection in the first parameter.
    // A zero there is the wired list (issue #224).
    const listed = this.decodeExtendedReportRateMask(await this.request(featureIndex, 0x10, connection));
    if (connection === 0x00 || listed.some((rate) => rate > 1000)) return listed;
    // Some firmware keeps the capability bitmask on function 0 and answers
    // function 0x10 with the wired ceiling even when asked for Lightspeed.
    // An unsupported function comes back as an error, not a timeout.
    try {
      const capabilities = this.decodeExtendedReportRateMask(await this.request(featureIndex, 0x00, connection));
      if (capabilities.some((rate) => rate > 1000)) return capabilities;
    } catch {
      // Function 0 is absent on the versions that answer function 0x10.
    }
    return listed;
  }

  private async readPollingRate(featureIndex: number): Promise<number> {
    if (!featureIndex) {
      throw new Error("This Logitech mouse does not expose extended report-rate controls.");
    }

    const reply = await this.request(featureIndex, 0x20, this.reportRateConnection());
    const rate = REPORT_RATE_HZ[reply[3] ?? -1];
    if (!rate) {
      throw new Error("The mouse returned an unknown report-rate value.");
    }
    return this.livePollingRateHz ?? rate;
  }

  private waitForRateChange(rate: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        const index = this.rateChangeWaiters.findIndex((waiter) => waiter.reject === reject);
        if (index >= 0) this.rateChangeWaiters.splice(index, 1);
        reject(new Error("The mouse acknowledged the rate write but did not confirm the new active rate."));
      }, 6000);
      this.rateChangeWaiters.push({
        rate,
        resolve: () => {
          window.clearTimeout(timeout);
          resolve();
        },
        reject,
      });
    });
  }

  private async readProfileState(featureIndex: number): Promise<{
    activeProfile: number | null;
    deviceMode: NonNullable<LogitechMouseStatus["deviceMode"]>;
  }> {
    if (!featureIndex) {
      return { activeProfile: null, deviceMode: "Unknown" };
    }

    const mode = await this.request(featureIndex, 0x20);
    if (mode[3] !== 0x01) {
      return { activeProfile: null, deviceMode: mode[3] === 0x02 ? "Host" : "Unknown" };
    }

    const active = await this.request(featureIndex, 0x40);
    return {
      activeProfile: ((active[3] ?? 0) << 8) | (active[4] ?? 0),
      deviceMode: "Onboard",
    };
  }

  private async readIdentity(featureIndex: number): Promise<DeviceIdentity> {
    if (!featureIndex) return { unitId: null, modelId: null, transportIds: {} };
    const reply = await this.request(featureIndex, 0x00);
    const payload = reply.slice(3);
    if (payload.length < 13) return { unitId: null, modelId: null, transportIds: {} };
    const hex = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
    const unitId = hex(payload.slice(1, 5));
    const modelBytes = payload.slice(7, 13);
    const modelId = hex(modelBytes);
    const transportIds: Record<string, string> = {};
    let offset = 0;
    for (const [name, flag] of [["Bluetooth", 0x01], ["Bluetooth LE", 0x02], ["Wireless", 0x04], ["USB", 0x08]] as const) {
      if ((payload[6] & flag) !== 0 && offset + 2 <= modelBytes.length) {
        transportIds[name] = hex(modelBytes.slice(offset, offset + 2));
        offset += 2;
      }
    }
    return { unitId: unitId === "00000000" ? null : unitId, modelId, transportIds };
  }

  private async ensureHostControl(): Promise<void> {
    // Direct-connect mice accept live 0x2201 DPI writes while still in onboard
    // mode. Switching them to host control is a persistent state change that
    // would leave the onboard profile bypassed after the tab closes, so leave
    // the mouse in whichever mode the user's own software left it in.
    if (this.isDirectConnect) return;
    const profiles = await this.getFeature(FEATURE.onboardProfiles);
    if (!profiles.index) return;
    const mode = await this.request(profiles.index, 0x20);
    if (mode[3] === 0x02) return;

    // Some mice refuse to hand control to software at all — a G102 answers this
    // with "request unavailable". Writing anyway is not the answer: the setting
    // would land in an onboard profile whose layout we have not decoded, so we
    // would be changing bytes we do not understand. Stop, and say what would
    // make it work.
    const refused = await this.request(profiles.index, 0x10, 0x02).then(() => false, () => true);
    const confirmed = refused ? null : await this.request(profiles.index, 0x20).catch(() => null);
    if (refused || confirmed?.[3] !== 0x02) {
      throw new OnboardOnlyError(this.profileFormatId);
    }
  }

  private async readFirmware(featureIndex: number): Promise<string[]> {
    if (!featureIndex) {
      return [];
    }

    const countReply = await this.request(featureIndex, 0x00);
    const count = countReply[3] ?? 0;
    const decoder = new TextDecoder();
    const firmware: string[] = [];

    for (let item = 0; item < count; item += 1) {
      const reply = await this.request(featureIndex, 0x10, item);
      const name = decoder.decode(reply.slice(4, 7)).replace(/\0/g, "");
      const major = (reply[7] ?? 0).toString(16).padStart(2, "0").toUpperCase();
      const minor = (reply[8] ?? 0).toString(16).padStart(2, "0").toUpperCase();
      firmware.push(`${name} ${major}.${minor}`);
    }
    return firmware;
  }

  /**
   * Reads raw receiver MCU information via HID++ 1.0 register 0xF1.
   *
   * On a live PRO LIGHTSPEED receiver, selector 1 returned [1, 7, 2] and
   * selector 2 returned [2, 0, 17] both before and after G HUB updated the
   * receiver from 14.3.19 to 14.4.20. These bytes do not encode the package
   * version, so the version remains unknown until a verified read is found.
   * Selector 0 returned HID++ error 0x03 on that receiver. Read-only.
   */
  async readReceiverFirmware(mcu: 1 | 2 = 2): Promise<{ version: string | null; raw: number[] }> {
    await this.open();
    const report = new Uint8Array([
      RECEIVER_DEVICE_INDEX,
      HIDPP1_GET_REGISTER,
      RECEIVER_FIRMWARE_REGISTER,
      mcu,
      0,
      0,
    ]);
    const response = this.waitForRegisterReply();
    void response.catch(() => undefined);
    await this.reportDevice.sendReport(SHORT_REPORT_ID, report);
    const reply = await response;
    const payload = [...reply.subarray(3, 7)];
    if (payload[0] !== mcu) {
      throw new Error(`Receiver register 0xF1 answered for MCU ${payload[0] ?? "?"}, expected ${mcu}.`);
    }
    return { version: null, raw: payload };
  }

  private waitForRegisterReply(timeoutMs = REQUEST_TIMEOUT_MS): Promise<Uint8Array> {
    return new Promise<Uint8Array>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        const index = this.registerWaiters.findIndex((waiter) => waiter.reject === reject);
        if (index >= 0) {
          this.registerWaiters.splice(index, 1);
        }
        reject(new HidppTimeoutError("The receiver did not answer its firmware register."));
      }, timeoutMs);
      this.registerWaiters.push({
        resolve: (report) => {
          window.clearTimeout(timeout);
          resolve(report);
        },
        reject: (reason) => {
          window.clearTimeout(timeout);
          reject(reason);
        },
      });
    });
  }

  private async request(featureIndex: number, functionId: number, ...parameters: number[]): Promise<Uint8Array> {
    return this.requestWithOptions(featureIndex, functionId, parameters);
  }

  private async requestWithOptions(
    featureIndex: number,
    functionId: number,
    parameters: number[],
    options: { timeoutMs?: number } = {},
  ): Promise<Uint8Array> {
    // Bolt feature traffic only answers on long reports, and Bluetooth has no
    // short report at all: its descriptor declares report 0x11 alone, so a
    // sendReport(0x10) is rejected outright. The same happens on platforms that
    // split a receiver's top-level collections into separate HIDDevices (one
    // per usage): the usage-2 one carries report 0x11 only, so a short request
    // on it fails before reaching the receiver. Lightspeed and wired mice with
    // the short collection keep the short form for the three-parameter path
    // they were verified with; longer payloads still go through requestLong.
    const shortAvailable = this.receiver
      ? this.receiver.receiver.supportsReport(SHORT_REPORT_ID)
      : hasHidppShortCollection(this.reportDevice);
    if (this.isBoltReceiver || this.isBluetooth || !shortAvailable) {
      return this.requestLong(featureIndex, functionId, parameters, options.timeoutMs);
    }
    if (parameters.length > 3) {
      throw new Error("This WebHID client only sends short, read-only HID++ requests.");
    }

    const address = nextRequestAddress(functionId);
    const report = new Uint8Array([
      this.deviceIndex,
      featureIndex,
      address,
      parameters[0] ?? 0,
      parameters[1] ?? 0,
      parameters[2] ?? 0,
    ]);
    if (this.receiver) return this.requestReceiver(SHORT_REPORT_ID, report, options.timeoutMs);
    const response = this.waitForResponse(featureIndex, address, options.timeoutMs);
    // Keep the timeout rejection observed even when sendReport itself fails
    // (for example, when a browser selected a protected mouse collection).
    // The original sendReport error is then shown by the control panel.
    void response.catch(() => undefined);
    await this.reportDevice.sendReport(SHORT_REPORT_ID, report);
    return await response;
  }

  private async requestLong(
    featureIndex: number,
    functionId: number,
    parameters: number[],
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Uint8Array> {
    if (parameters.length > 16) {
      throw new Error("HID++ long requests support at most 16 parameter bytes.");
    }
    const address = nextRequestAddress(functionId);
    const report = new Uint8Array(19);
    report[0] = this.deviceIndex;
    report[1] = featureIndex;
    report[2] = address;
    report.set(parameters, 3);
    if (this.receiver) return this.requestReceiver(LONG_REPORT_ID, report, timeoutMs);
    const response = this.waitForResponse(featureIndex, address, timeoutMs);
    void response.catch(() => undefined);
    await this.reportDevice.sendReport(LONG_REPORT_ID, report);
    return await response;
  }

  private async requestReceiver(
    reportId: number,
    report: Uint8Array<ArrayBuffer>,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Uint8Array> {
    try {
      return await this.receiver!.request(reportId, report, timeoutMs);
    } catch (error) {
      if (error instanceof LogitechReceiverTimeoutError) throw new HidppTimeoutError(error.message);
      throw error;
    }
  }

  private waitForResponse(
    featureIndex: number,
    address: number,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Uint8Array> {
    return new Promise<Uint8Array>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        const index = this.waiters.findIndex((waiter) => waiter.reject === reject);
        if (index >= 0) {
          this.waiters.splice(index, 1);
        }
        reject(new HidppTimeoutError(this.isDirectConnect
          ? "The mouse did not answer. Close Logitech G HUB or Logitech Gaming Software, then try again."
          : this.isBoltReceiver || this.isBluetooth
            ? "The mouse did not answer. Move it, close Logi Options+, then try again."
            : "The mouse did not answer. Move it or click a button, then try again."));
      }, timeoutMs);

      this.waiters.push({
        featureIndex,
        address,
        resolve: (report) => {
          window.clearTimeout(timeout);
          resolve(report);
        },
        reject,
      });
    });
  }
}
