/**
 * Optional UI policy from a driver (used by control.ts).
 * Drivers added in a PR should set only the flags they need so the shell
 * stays free of brand-specific branching.
 */
import type { AtkDeviceFeatures } from "./atk/device-catalog.generated.js";
import type { KmartMacroPlayback } from "../kmart/index.js";
import type { LeobogGm3Macro } from "../leobog/index.js";
import type { Rival650ButtonMappings } from "../steelseries/rival650.js";
import type { AsusButtonName, AsusMouseAction, AsusMultimediaAction } from "../asus/index.js";
import type { LogitechForceButton } from "../logitech/options.js";
import type { RazerLayoutControl, RazerScrollMode } from "../razer/buttons.js";

export type { AsusButtonAction, AsusButtonName, AsusMouseAction, AsusMultimediaAction } from "../asus/index.js";
export type { LogitechForceButton } from "../logitech/options.js";
export type { RazerLayoutControl, RazerScrollMode } from "../razer/buttons.js";

export interface MouseUiHints {
  /** This connection is carried by a receiver with its own configurable controls. */
  receiverControls?: boolean;
  /** Only the receiver answered: its mouse is off, asleep or on another link, so show the receiver, not the mouse. */
  receiverOnly?: boolean;
  /** Stable driver id, e.g. "egg-we". */
  family?: string;
  /** Shared-PID model selector key when multiple OEM retail models share USB IDs. */
  sharedModelFamily?: string;
  /** A shared Attack Shark connection can query the X3 settings channel. */
  x3ConfigurationAvailable?: boolean;
  /**
   * The battery is not in any HID report, only in the mouse's Bluetooth LE
   * Battery Service; a host with Bluetooth access can read it there.
   */
  bluetoothBattery?: boolean;
  /**
   * While this (Bluetooth) connection exists the mouse is in use over it, so
   * the same mouse's receiver has no mouse behind it: show one device, not two.
   */
  supersedesReceiver?: boolean;
  /** When false, core settings grid stays hidden. Default true. */
  settingsReady?: boolean;
  /** The confirmed X11 firmware returned an editable button table. */
  x11MacroBindings?: boolean;
  /** The device exposes per-button Areson JM03 onboard macros (0x0300 + slot * 0x0180). */
  aresonMacros?: boolean;
  /** This X11 can load its configuration on request. */
  x11ConfigurationAvailable?: boolean;
  /** This connection has seen a live X11 receiver message and can load once on connect. */
  x11AutoReadReady?: boolean;
  /**
   * DPI and polling in this status were read from the mouse rather than filled
   * in, so they are worth reporting even while `settingsReady` hides the grid.
   */
  valuesVerified?: boolean;
  /** Hide the Low LOD option. */
  hideLodLow?: boolean;
  /** Firmware exposes Gear Link's manual surface calibration; the UI moves LOD into that card. */
  surfaceCalibration?: boolean;
  /** Disable LOD controls while gamingSurfaceMode is "Off". */
  lodRequiresSurface?: boolean;
  /** Hide poll rates not listed in supportedPollingRates. */
  hideUnsupportedPollingRates?: boolean;
  /** Show the polling rate the mouse reports, but refuse to stage a change. */
  pollingReadOnly?: boolean;
  /** Hide the polling rate card completely (e.g. for mice with physical hardware switches). */
  hidePollingCard?: boolean;
  /** Hide Motion Sync / angle snap / ripple card. */
  hideProcessingCard?: boolean;
  /** Hide Motion Sync while leaving other processing controls available. */
  hideMotionSync?: boolean;
  /** Hide angle snapping while leaving other processing controls available. */
  hideAngleSnapping?: boolean;
  /** Hide ripple control while leaving other processing controls available. */
  hideRippleControl?: boolean;
  /** Hide the receiver signal-strength card when no command reports link quality. */
  hideSignalCard?: boolean;
  /** Hide auto-sleep when this protocol generation does not expose it. */
  hideSleepCard?: boolean;
  /** Allowed angle tuning range in degrees; defaults to -30..30 in the UI. */
  angleTuningRange?: { min: number; max: number };
  /** Render angle tuning on the performance tab instead of the advanced card. */
  angleTuningOnPerformance?: boolean;
  /** Hide the advanced angle tuning row when it moved to performance. */
  hideAdvancedAngleTuning?: boolean;
  /**
   * Whether angle tuning can be written on this connection. Overrides the
   * UI's default of checking whether the client exposes `setAngleTuning`, so a
   * shared client can keep the row read-only for models without a verified
   * rotation write.
   */
  angleTuningWritable?: boolean;
  /**
   * Render the advanced settings section for a driver outside the brands that
   * open it by default. The section is the only place the signal, debounce,
   * sleep and processing cards live, so a driver that fills one of them stays
   * invisible without this. Set it only when a card in there will show.
   */
  showAdvancedSection?: boolean;
  /** Keep RGB controls in the Lighting tab without duplicating them under Advanced. */
  hideAdvancedLighting?: boolean;
  /** Show each lighting zone as its own card (e.g. mouse and receiver) instead of one card with a zone picker. */
  separateLightingZones?: boolean;
  /** Always show battery column (even wired with null %). */
  forceShowBattery?: boolean;
  /** Group the device's battery, DPI-indicator, and sleep controls on Overview. */
  powerOverview?: boolean;
  /**
   * Gear Link-style power page controls: the battery warning levels and the
   * sleep idle times (minutes) this firmware accepts. The presence of this
   * object is what makes the power card render.
   */
  powerSettings?: {
    sleepMinutes: readonly number[];
    lowBatteryWarnings: readonly number[];
  };
  /**
   * Extra sentence appended to the connected status line, for drivers whose
   * connection is deliberately limited (e.g. why settings are unavailable).
   */
  statusNote?: string;
  /** Override the polling-rate footnote. */
  pollingNote?: string;
  /** Explain coupled sleep settings when applying the timeout also changes another timer. */
  sleepNote?: string;
  /** Sidebar name before first status read. */
  defaultDisplayName?: string;
  /**
   * Simple multi-stage DPI editor in the Sensitivity card (single-axis stages).
   * Distinct from Logitech onboard slots and Endgame CPI tiles. When set with
   * `dpiStages` on the status, the shared stage list is shown.
   */
  dpiStageEditor?: {
    /** Highest number of stages the mouse can enable. */
    maxStages: number;
    /** When false, stage count is fixed and the count picker is hidden. */
    countEditable?: boolean;
    minDpi: number;
    maxDpi: number;
    stepDpi: number;
    /** Exact selectable values in ascending order. Takes precedence over the range and step. */
    dpiValues?: readonly number[];
    /** Range and step overrides keyed by zero-based stage index. */
    stageLimits?: Readonly<Partial<Record<number, { minDpi: number; maxDpi: number; stepDpi: number }>>>;
  };
  /** Simple DPI indicator modes normalized as 0 off, 1 steady, 2 breathing. */
  dpiLighting?: {
    modes: readonly (0 | 1 | 2)[];
    brightness: readonly number[];
    /**
     * Modes in which brightness can be changed. Omitted when every lit mode
     * accepts it; a mouse whose breathing effect has no brightness lists [1].
     */
    brightnessModes?: readonly (1 | 2)[];
    speed: readonly number[];
    /** Optional DPI-indicator-only sleep values in seconds. */
    sleepTimeouts?: readonly number[];
  };
  /**
   * Hide the Single DPI view (and the custom-value box) for a mouse whose DPI
   * only exists as a stage table, so the Sensitivity card offers the stage
   * editor alone instead of a Stages/Single pill.
   */
  hideSingleDpi?: boolean;
}

/**
 * A lighting zone a driver can write effects to. The mouse may not be able to
 * report its current effect back (Razer's effect commands are writes without a
 * matching read), in which case `writeOnly` marks that `mode` and friends come
 * from the driver's own last-write cache rather than the hardware.
 */
export interface MouseLighting {
  /** Label for the lit zone, e.g. "Logo". */
  zone: string;
  /** Effects the driver can write, in display order. */
  modes: readonly MouseLightingMode[];
  /** Effect currently selected; null before any value is known. */
  mode: MouseLightingMode | null;
  /** Base colour "#rrggbb". */
  color: string | null;
  /** Second colour for two-colour effects "#rrggbb". */
  color2: string | null;
  /** Effects that use the single colour picker. */
  colorModes: readonly MouseLightingMode[];
  /** Effects that use the second colour picker. */
  dualColorModes: readonly MouseLightingMode[];
  /** Effects that use the reactive speed picker. */
  reactiveModes: readonly MouseLightingMode[];
  /** Reactive speed levels the driver understands. */
  speeds: readonly number[];
  /** Reactive speed currently selected. */
  speed: number | null;
  /** Optional brightness percentage for zones that expose it. */
  brightness?: number | null;
  /** Brightness percentages the device accepts. */
  brightnessLevels?: readonly number[];
  /** Effects that use the brightness picker. Omission shows it for every effect. */
  brightnessModes?: readonly MouseLightingMode[];
  /** True when the mouse cannot report the effect back (Razer effect writes). */
  writeOnly?: boolean;
  /** Driver-specific per-LED zone id when this is a directly painted RGB cell. */
  hardwareZoneId?: number;
  /** Lets the UI group individually painted cells into one physical surface. */
  group?: string;
  /** True when Aura Sync / Windows Dynamic Lighting owns the LEDs; undefined when unsupported.
   *  This is the app's selected owner, not a firmware read-back. */
  sync?: boolean;
  /** True when the mouse turns off main RGB lighting while moving; undefined when unsupported. */
  lightsOffWhileMoving?: boolean;
}

export type MouseLightingMode =
  | "Off"
  | "Battery"
  | "Static"
  | "Cycling"
  | "Wave"
  | "Spectrum"
  | "Reactive"
  | "Breathing random"
  | "Breathing single"
  | "Breathing dual"
  | "Neon"
  | "Cycling Flash"
  | "YOYO Ball"
  | "Single Flash"
  | "Breathing Loop"
  | "Static DPI"
  | "Breathing DPI"
  | "Single color flow"
  | "Marquee"
  | "Ring"
  | "Buffer"
  | "Chase";

export interface AtkStoredButton {
  id: "left" | "right" | "middle" | "back" | "forward" | "bottom";
  name: string;
  address: number;
  keyClass: number;
  value1: number;
  value2: number;
  checksumValid: boolean;
  action: string;
  raw: string;
}

export interface AtkReceiverInfo {
  online: boolean;
  status: number;
  /** The receiver's radio identifier; null when the receiver reports none (the BITMOUSE receivers). */
  rfId: string | null;
  pairingStatus: number | null;
  pairingSecondsRemaining: number | null;
}

export interface AsusOmniDevice {
  productId: number;
  kind: "mouse" | "keyboard" | "unknown";
  name: string;
}

export interface AsusOmniInfo {
  firmware: string;
  devices: AsusOmniDevice[];
}

export interface MagneticButtonStatus {
  /** Null when the mouse has a single switch type or did not report it. */
  switchType: "magnetic" | "optical" | null;
  /** Trigger point, inside `triggerPointRange`. Null when the mouse returned no valid value. */
  triggerPoint: number | null;
  /** Release travel. Null when the release follows the trigger point or is unsupported. */
  releasePoint?: number | null;
  /** Rapid trigger value, inside `rapidTriggerRange`. Null when unknown. */
  rapidTrigger: number | null;
  rapidTriggerEnabled: boolean | null;
}

export interface MagneticButtonsStatus {
  /** Left button first, right button second. */
  buttons: MagneticButtonStatus[];
  triggerPointRange: { min: number; max: number };
  releasePointRange?: { min: number; max: number };
  /** Null when rapid trigger cannot be changed on this connection. */
  rapidTriggerRange: { min: number; max: number } | null;
  rapidTriggerUnit: "level" | "ms";
  /** Whether rapid trigger has its own on/off switch, or is off at its lowest value. */
  rapidTriggerSwitch: boolean;
  canChooseSwitchType: boolean;
  /** Null when the mouse cannot be calibrated on this connection. */
  calibration: "calibrated" | "needed" | "unknown" | null;
  /** The mouse streams live press depth (0 to 100) while buttons are pressed. */
  liveDepth: boolean;
}

export interface MagneticCalibrationProgress {
  left: number;
  right: number;
  message: string;
  /** 1-based step out of `steps`. */
  step: number;
  steps: number;
}

export interface KeychronDynamicDpi {
  profile: number;
  enabled: boolean;
  mode: number;
  points: Array<{ speed: number; gain: number }>;
}

export interface KeychronReceiverStatus {
  name: string;
  firmware: string;
  buttonMappings: Record<string, string>;
  buttonOptions: string[];
  lighting: MouseLighting;
}

export interface MouseStatus {
  /** Controls for the configurable receiver carrying this mouse's wireless link. */
  keychronReceiver?: KeychronReceiverStatus;
  /** Optional Launcher 8K features, populated only after successful device reads. */
  keychronMouse?: {
    pairing: { mask: number; holdTime: number } | null;
    dynamicDpi: KeychronDynamicDpi | null;
    factoryReset: boolean;
  };
  brand: "Darmoshark" | "RAWM" | "Motospeed" | "Logitech" | "Pulsar" | "Endgame Gear" | "WLMouse" | "G-Wolves" | "Lamzu" | "CRDRAKO" | "Attack Shark" | "LunaFury" | "Vancer" | "Unius" | "Pwnage" | "Orbital" | "Razer" | "Teevolution" | "ATK" | "VXE" | "VGN" | "VAXEE" | "Finalmouse" | "Zeromouse" | "Keychron" | "moddoMOUSE" | "Ninjutso" | "Zaunkoenig" | "Fantech" | "Wooting" | "WALLHACK" | "SteelSeries" | "Glorious" | "MCHOSE" | "K-snake" | "Noir Gear" | "Lingbao" | "GearHub" | "AJAZZ" | "XINMENG" | "Angry Miao" | "Corsair" | "Microsoft" | "Dareu" | "Redragon" | "UtechSmart" | "Incott" | "HyperX" | "ASUS" | "Ryunix" | "Amkette" | "Delux" | "GravaStar" | "IPI" | "Rapoo" | "Fater" | "Cooler Master" | "Scyrox" | "EWEADN" | "Hitscan" | "ROCCAT" | "Thermaltake" | "Redgear" | "AULA" | "Sades" | "Xiaomi" | "HUAWEI" | "LEOBOG" | "Kmart" | "Cosmic Byte" | "Fallen" | "Zaopin" | "8BitDo" | "A4Tech" | "INPHIC" | "HECATE" | "Bloody" | "AQIRYS" | "Royal Kludge" | "VortexSeries" | "ARDOR GAMING" | "Hator" | "AOC";
  name: string;
  /** Optional LunaFury controls, populated only after successful device reads. */
  lunafury?: import("../lamzu/lunafury.js").LunaFurySettings;
  /** Optional WLMouse Beast X V2 / newer-generation controls (LOD mode, BHop, sensor position, dynamic DPI, dongle screen). */
  wlmouse?: import("../wlmouse/beast-x-v2.js").WLMouseStatusExtension;
  /** Driver-supplied UI policy (optional; keeps control.ts brand-agnostic). */
  ui?: MouseUiHints;
  batteryPercent: number | null;
  batteryVoltageMv?: number | null;
  batteryState: "Charging" | "Charging slowly" | "Almost full" | "Full" | "Discharging" | "Unknown";
  /** A second battery outside the mouse, such as a spare charging in the receiver dock. Unset when there is none. */
  spareBattery?: { percent: number; state: "Charging" | "Full" };
  dpi: number;
  dpiY?: number;
  supportsSeparateDpiAxes?: boolean;
  /**
   * Logitech bunny hop on a mouse running from software (Host mode), in ms, 0 for
   * off. The mouse has no known read for it, so the driver never sets this: the
   * control panel fills it in from the last value it wrote.
   */
  hostBunnyHopMs?: number;
  /**
   * What a game profile makes the side buttons of a Logitech mouse running from
   * software do, by the button's bit in the mouse's report (8 the back side
   * button, 16 the front one): a HID keyboard usage and a modifier mask, or a
   * media key by its HID consumer usage. A button with no entry keeps its normal
   * Back or Forward click. The mouse holds none of this; Bridge presses the keys
   * while the game runs.
   */
  hostButtons?: Record<number, { key: number; modifiers: number } | { consumer: number }>;
  /** Hall-effect primary-button tuning exposed by Logitech's 0x1B0C HID++ feature. */
  analogButtonTuning?: {
    maxActuation: number;
    maxRapidTrigger: number;
    maxHaptics: number;
    buttons: Array<{
      actuation: number;
      rapidTrigger: number;
      haptics: number;
      /** Rapid trigger on/off (bit 0 of its byte). Absent when a driver cannot tell. */
      rapidTriggerEnabled?: boolean;
    }>;
  };
  /**
   * Magnetic (Hall-effect) primary-button settings: where the click registers,
   * rapid trigger, and whether each button uses its magnetic or optical switch.
   * Absent on mice without magnetic buttons.
   */
  magneticButtons?: MagneticButtonsStatus;
  pollingRateHz: number;
  supportedPollingRates?: number[];
  /**
   * The report rate for one connection, for a game profile that sets wired and
   * wireless apart. The mouse only has the rate of the connection it is on, so
   * the driver never sets these: the control panel fills in the current link's.
   */
  pollingRateWirelessHz?: number;
  pollingRateWiredHz?: number;
  activeProfile: number | null;
  /** Number of firmware-managed ATK configuration banks, when readable. */
  atkProfileCount?: number;
  /** Lossless, read-only ATK button assignments from the active configuration bank. */
  atkButtonMappings?: AtkStoredButton[];
  /** Receiver and pairing telemetry. Pairing controls are intentionally separate. */
  atkReceiver?: AtkReceiverInfo;
  /** ROG Omni receiver firmware and paired devices. */
  asusOmni?: AsusOmniInfo;
  /**
   * Gear Link's button remap page, present only on firmware that accepts
   * `51 21` writes. The mapping itself is write-only: this lists the buttons
   * and actions the app may write, and the app keeps whatever it last wrote.
   */
  asusButtons?: {
    buttons: readonly AsusButtonName[];
    /** Buttons shown but never editable (left click). A reset still writes them. */
    fixedButtons: readonly AsusButtonName[];
    mouseActions: readonly AsusMouseAction[];
    multimediaActions: readonly AsusMultimediaAction[];
  } | null;
  /**
   * Firmware accepts Gear Link's "reset every profile" command (`50 04` plus
   * `51 36`). Separate from `asusButtons`: a model can take button remaps
   * without exposing the profile write, and the profile panel reads this flag.
   */
  asusFactoryReset?: boolean;
  /**
   * F1 Ultimate sensor sampling-rate mode: 0 Basic, 1 Shard, 2 Shard MAX.
   * Null until read; drivers without the 0x00b5 row leave it undefined.
   */
  atkSensorMode?: number | null;
  /**
   * Scroll-wheel anti-mistouch window in milliseconds (0 = off). Null until
   * read; undefined on drivers without the system-row field.
   */
  atkAntiMistouchMs?: number | null;
  /**
   * Dongle LED effect (0 off, 1 polling, 2 battery, 3 low battery). A9
   * Ultimate wireless connections read the receiver with command 0x15 and
   * report null on failure; wired A9 reports undefined. F1 Ultimate mirrors
   * its last write, matching the pre-existing write-only behavior.
   */
  atkDongleLight?: number | null;
  /**
   * Vendor catalog capability flags for ATK/VXE mice (e.g. noBottomButton,
   * noAthleticsMax, supportDpiToggle). Undefined when the model is unlisted.
   */
  atkCatalogFeatures?: AtkDeviceFeatures;
  /**
   * How many onboard profiles the device exposes, when it has a simple
   * numbered set the user can switch between (distinct from Logitech's
   * onboard-profile editor). Set together with a 1-based `activeProfile` and a
   * `setProfile(index)` method, and the shared profile selector appears.
   */
  profileCount?: number;
  /**
   * Current button assignments, keyed by physical button name. Set together
   * with `buttonOptions` and a `setButtonMapping(button, action)` method, and
   * the shared button remapper appears. Distinct from the Razer and Endgame
   * fields above, which predate this and carry brand-specific shapes.
   */
  buttonMappings?: Record<string, string>;
  /** The Rival 650's live assignments, including fields the UI cannot name. */
  rival650ButtonMappings?: Rival650ButtonMappings;
  /**
   * Named power/performance modes a device offers as a single choice, with
   * `powerMode` holding the current one and a `setPowerMode(name)` method.
   * Distinct from the boolean `performanceMode` above, which is a switch.
   */
  powerModes?: string[];
  powerMode?: string;
  /** Names for each onboard profile, when the device stores them. */
  profileNames?: string[];
  /** Every action `setButtonMapping` will accept, in display order. */
  buttonOptions?: string[];
  /**
   * Factory assignments for the same button names, when the device has a reset
   * we have measured. Set together with a `resetButtonMappings()` method, and
   * the shared button remapper offers "restore defaults".
   */
  defaultButtonMappings?: Record<string, string>;
  /** Button names the device reported in an unknown or macro encoding. */
  fixedButtons?: string[];
  deviceMode?: "Onboard" | "Host" | "Unknown";
  unitId?: string | null;
  modelId?: string | null;
  transportIds?: Record<string, string>;
  connectionType?: "Wired" | "Wireless";
  connectionDetail?: string;
  /** Zaunkoenig exposes the USB link mode as part of its packed configuration. */
  usbSpeed?: "Full" | "High";
  /** Physical button which sends the primary/left-click action. */
  primaryButton?: "Left" | "Right";
  dongleLedEnabled?: boolean | null;
  /**
   * Per-LED status indication modes on a 3-LED wireless receiver (e.g. Attack
   * Shark V2 Air): 0 = Off, 1 = Connection Quality, 2 = Battery, 3 = Report Rate.
   */
  receiverLedModes?: [number, number, number] | null;
  finalmouseDongleLedMode?: number | null;
  finalmouseTournamentScrollMode?: number | null;
  finalmouseTournamentScrollTimeoutMs?: number | null;
  /**
   * Presence means editable Finalmouse fields are from this poll only, except
   * the ones named here. A partial reply may keep their last readings. These
   * flags distinguish those from fresh values. Starlight X has the first two.
   */
  finalmouseReadback?: {
    dpi: boolean;
    pollingRateHz: boolean;
    liftOffDistance?: boolean;
    motionSync?: boolean;
    dongleLedMode?: boolean;
    tournamentScrollMode?: boolean;
    tournamentScrollTimeoutMs?: boolean;
  };
  /** True on Starlight X dongles or wired mice; false/undefined on Ultralight X. */
  finalmouseIsSlx?: boolean | null;
  /** True when Starlight X is connected directly over USB (wired). */
  finalmouseIsSlxMouse?: boolean | null;
  /** SLX firmware capability. Null if versions are missing, absent on earlier drivers. */
  finalmouseUltraclickSupported?: boolean | null;
  /** Starlight X click mode per switch: 0 mechanical, 1 TMR analog. */
  finalmouseClickModeL?: number | null;
  finalmouseClickModeR?: number | null;
  /** Starlight X release point per switch: 0 normal, 1 early, 2 late. */
  finalmouseClickReleaseL?: number | null;
  finalmouseClickReleaseR?: number | null;
  /** SLX click flags per switch. Bit 0 stores Intent Trigger off, bit 1 selects Ultraclick in analog mode. */
  finalmouseClickIntentL?: number | null;
  finalmouseClickIntentR?: number | null;
  /** Starlight X TMR actuation steps in 0.01 mm units (1-40). */
  finalmouseTmrThrL?: number | null;
  finalmouseTmrThrR?: number | null;
  /** Starlight X rapid-trigger sensitivity in µm (150-250). */
  finalmouseTmrHystL?: number | null;
  finalmouseTmrHystR?: number | null;
  /** Starlight X separate rapid-trigger release point in µm (12-byte reply). */
  finalmouseTmrRelL?: number | null;
  finalmouseTmrRelR?: number | null;
  /** Starlight X calibrated most-sensitive-point reference in µm. */
  finalmouseTmrMspL?: number | null;
  finalmouseTmrMspR?: number | null;
  /** Starlight X PAW lift-off in millimetres (0.7-2.0). */
  finalmousePawLodMm?: number | null;
  /** True when the PAW value came from the custom slider rather than a preset. */
  finalmousePawLodCustom?: boolean | null;
  /** Starlight X profile roster size, when readable. */
  finalmouseProfileCount?: number | null;
  /** Starlight X active profile as a 0-based index. */
  finalmouseProfileActive?: number | null;
  /** Starlight X profile enable bitmask. */
  finalmouseProfileEnabledMask?: number | null;
  /** Starlight X profile names by 0-based index. */
  finalmouseProfileNames?: Record<number, string> | null;
  /** Starlight X indicator custom RGB colour (command 54). */
  finalmouseIndicatorColor?: { r: number; g: number; b: number } | null;
  /** Starlight X LED brightness byte 0-255 (command 26). */
  finalmouseLedBrightness?: number | null;
  /** Starlight X per-profile dongle LED entries by 0-based index (command 61). */
  finalmouseProfileLeds?: Record<number, import("../finalmouse/index.js").FinalmouseProfileLed> | null;
  /** Starlight X dongle pairing status (command 40). */
  finalmousePairing?: import("../finalmouse/index.js").FinalmousePairingState | null;
  /**
   * Incott's 2.4 GHz receiver LED: 0 connect & polling rate, 1 battery
   * status, 2 battery warning. A property of the dongle, so it is omitted
   * entirely over the cable rather than reported as a value the user cannot
   * act on. Does not fit `dongleLedEnabled`, which is a boolean.
   */
  incottReceiverLedMode?: number | null;
  /**
   * Incott's "Fire Key" rapid-fire settings: how many clicks a press sends
   * (1-3) and the gap between them in milliseconds (0-255). Global to the
   * device — the command carries no button index, so these apply to whichever
   * button is bound to the rapid-fire action.
   */
  incottFireKeyTimes?: number | null;
  incottFireKeyIntervalMs?: number | null;
  /**
   * GM3 and original Ninjutso Sora onboard macros. The device answers no read
   * for them, so this is the driver's own copy of what it uploaded; null entries are empty slots.
   */
  leobogMacros?: Array<LeobogGm3Macro | null> | null;
  /** How each onboard macro slot plays when its button is pressed (original Ninjutso Sora); null entries are unknown. */
  macroPlayback?: Array<KmartMacroPlayback | null> | null;
  /**
   * Everything the driver knows about a mouse that cannot report its settings,
   * for a backup. Pass it back to the client's `restoreSettings`.
   */
  savedSettings?: string;
  signalStrength?: number | null;
  motionSync?: boolean | null;
  /** On-device DPI stages, where supported (Teevolution, Ninjutso, …). */
  dpiStages?: number[];
  /** Full stored table when fewer stages are enabled; inactive values survive count changes. */
  dpiStoredStages?: number[];
  dpiStoredStagesY?: number[];
  /** Per-stage Y DPI on devices that support independently stored axes. */
  dpiStagesY?: number[];
  /** RGB colour for each DPI stage, as lowercase #rrggbb. */
  dpiStageColors?: string[];
  /** Active DPI stage index into `dpiStages` (0-based). */
  activeDpiStage?: number;
  ninjutsoSystemMode?: "High Speed" | "Competitive" | "Ultra" | null;
  ninjutsoSystemModes?: Array<"High Speed" | "Competitive" | "Ultra">;
  ninjutsoHyperClick?: boolean | null;
  ninjutsoOpticalEngine?: "Standard" | "Burst" | null;
  ninjutsoSlamClick?: "Low" | "Medium" | "High" | null;
  debounceMs?: number | null;
  sleepTimeout?: number | null;
  /** Deep sleep duration in minutes, on devices with a separate timer. */
  deepSleepMinutes?: number;
  angleSnapping?: boolean | null;
  rippleControl?: boolean | null;
  slamclickFilter?: boolean | null;
  motionJitterFilter?: boolean | null;
  leftSpdtMode?: "Off" | "GX Safe" | "GX Speed" | null;
  rightSpdtMode?: "Off" | "GX Safe" | "GX Speed" | null;
  eggCpiLevels?: number;
  eggCpiStages?: Array<{ x: number; y: number }>;
  eggPollingDivider?: number;
  eggMulticlickFilters?: number[];
  eggButtonMappings?: string[];
  eggGlassMode?: boolean;
  eggSupportsGlassMode?: boolean;
  /**
   * Every shipped Razer control's current state, keyed by control name — the
   * four cross-assignable `RazerButtonControl`s and the three two-state
   * `RazerToggleControl`s share one dict, since each family's renderer
   * iterates its own fixed control list and the two lists share no control
   * names. Undefined on a model that has not been confirmed to support the
   * class `0x02` write at all. A control whose reply the driver cannot decode
   * (a keyboard shortcut, Hypershift data, an index nothing here knows) is
   * omitted rather than guessed at. The Naga V2 HyperSpeed's client keys this
   * by its own controls (`razerButtonControls`), reports keys by
   * `razerKeyLabel`, and shows a record it cannot name as
   * "Unrecognised action (…)" rather than omitting the control.
   */
  razerButtonMappings?: Record<string, string>;
  /**
   * The mappings this model's firmware has been checked with, in display order.
   * Falls back to `RAZER_BUTTON_MAPPINGS` when absent; the Viper Mini adds
   * Hypershift because that write was verified on it.
   */
  razerButtonOptions?: string[];
  /**
   * The Hypershift layer, keyed like `razerButtonMappings`. On the Viper Mini it
   * is deliberately not a read: that firmware answers a class `0x02` read with
   * whichever layer was written last, ignoring the layer argument, so only a
   * value written this session is known. The Naga V2 HyperSpeed honours the
   * layer, so its client reports a real read.
   */
  razerHypershiftMappings?: Record<string, string>;
  /** True when the driver accepts writes to the Hypershift layer. */
  razerHypershiftWritable?: boolean;
  /**
   * The controls this model's Buttons card lists, in order, as
   * `RazerButtonControl` names. Absent on models whose card uses the shared
   * Viper order.
   */
  razerButtonControls?: string[];
  /**
   * Physical button layout catalog for class `0x02` (`0x8c`/`0x0c`) structured
   * button remapping on this Razer model family (left, right, middle, side
   * buttons, wheel tilt, clutch, DPI, Naga 12-button grid). Populated from the
   * product registry without extra HID traffic; read/write mappings on demand
   * with `readLayoutButtonActions()` / `setButtonAction()`.
   */
  razerButtonLayout?: RazerLayoutControl[];
  /**
   * Razer HyperScroll wheel controls (class `0x02`: `0x14`/`0x94`, `0x16`/`0x96`,
   * `0x17`/`0x97`) on models that advertise `scrollWheelControl` (Basilisk V3
   * family). Undefined on models without HyperScroll control.
   */
  razerScrollMode?: RazerScrollMode | null;
  razerScrollAcceleration?: boolean | null;
  razerScrollSmartReel?: boolean | null;
  /** HyperScroll Gen-2 scroll acceleration strength (1–5; wire 0–4 via `0x02/0xa2` & `0x02/0x22`). */
  razerScrollAccelerationLevel?: number | null;
  /** HyperScroll Gen-2 Smart-Reel threshold/sensitivity (1–5; wire 0–4 via `0x02/0xa3` & `0x02/0x23`). */
  razerScrollSmartReelLevel?: number | null;
  /** Onboard profile slots reported by Razer class `0x05` when queried. */
  razerOnboardProfiles?: { totalSlots: number; enabledProfiles: number[] } | null;
  /** Keychron Nape Pro user layer currently running on the device (1–8).
   * Matches firmware get/set. Undefined when the layer commands were not answered.
   */
  napeLayer?: number;
  /** How many Nape onboard layers VIA reported. Undefined when unread. */
  napeLayerCount?: number;
  performanceMode?: boolean | null;
  /** VAXEE 0x13 trajectory mode: Smooth is the default, Stable is the alternative. */
  trackingTrajectory?: "Smooth" | "Stable" | null;
  /**
   * Long-range / far-distance radio mode: trades battery for link range on
   * receivers that offer it (ATK calls it Ultra Long Range).
   */
  longRangeMode?: boolean | null;
  /**
   * DPI quick toggle (ATK HUB's name), stored as a 0/128 value/checksum pair
   * in system-row bytes 8-9. Currently published by the ATK F1 V3 Ultimate+.
   */
  dpiQuickToggle?: boolean | null;
  hyperMode?: boolean | null;
  /** Hitscan web-protocol SPDT speed mode, per primary button. */
  hitscanSpdt?: { left: boolean; right: boolean } | null;
  /** Hitscan's four-way click timing, milliseconds, when its firmware reports it. */
  hitscanClickTimings?: {
    beforePress: number;
    beforeRelease: number;
    afterPress: number;
    afterRelease: number;
  } | null;
  /** Hitscan scroll-wheel high-performance ("Tournament scroll") state. */
  hitscanTournamentScroll?: boolean | null;
  /** Hitscan competitive/tracking mode, when read. */
  hitscanCompetitiveMode?: boolean | null;
  /** Sensor pinned to its highest frame rate (WLmouse "Turbo Mode"). */
  turboMode?: boolean | null;
  /** Whether button chords can change mouse settings without the driver. */
  buttonCombination?: boolean | null;
  sensorMode?: "Eco" | "High" | "Ultra" | null;
  sensorModeStored?: 0 | 1 | null;
  sensorModeEditable?: boolean | null;
  /**
   * WALLHACK M-001 sensor scanning mode (function area 116): HIGH is the
   * default frame rate, ACCEL pins the sensor to high performance at higher
   * battery cost. Undefined when the mouse did not answer.
   */
  sensorScanningMode?: "HIGH" | "ACCEL" | null;
  /** WALLHACK M-001 DPI acceleration on/off. Needs mouse firmware 57+. */
  dynamicSensitivityEnabled?: boolean | null;
  /** WALLHACK M-001 active DPI-acceleration curve. Needs mouse firmware 57+. */
  dynamicSensitivityMode?: "classic" | "natural" | "jump" | "custom" | null;
  /** WALLHACK M-001 motion-speed reporting (used to preview curves). */
  dynamicSensitivitySpeedReporting?: boolean | null;
  /**
   * WALLHACK M-001 DPI-acceleration curve tables by mode. Each curve holds
   * exactly 5 points: speed in sensor counts/ms, gain multiplier. Read on
   * demand (not with the status poll); null until loaded.
   */
  dynamicSensitivityCurves?: Record<
    "classic" | "natural" | "jump" | "custom",
    Array<{ speed: number; gain: number }>
  > | null;
  performanceDuration?: number | null;
  angleTuning?: number | null;
  wheelAcceleration?: boolean | null;
  lowBatteryWarning?: number | null;
  /** Keep the LEDs lit once the battery finishes charging. */
  fullChargeEffect?: boolean | null;
  remoteLedMode1?: number | null;
  remoteLedMode2?: number | null;
  dpiLedMode?: number | null;
  dpiLedBrightness?: number | null;
  dpiLedSpeed?: number | null;
  /** DPI-indicator-only sleep timeout in seconds, distinct from mouse sleep. */
  dpiLedSleepTimeout?: number | null;
  liftOffDistance: "Low" | "Medium" | "High" | null;
  /**
   * A single lift-off height the device tunes continuously, for mice whose
   * firmware exposes a range rather than the three Low/Medium/High stops. The
   * value and bounds are raw device codes; the millimetre figures are what the
   * control labels. Drivers that only offer the stops leave this undefined, and
   * a driver that sets it should still fill `liftOffDistance` with the nearest
   * stop so anything reading the coarse field keeps working.
   */
  liftOffScale?: {
    value: number;
    min: number;
    max: number;
    millimetres: number;
    minMillimetres: number;
    maxMillimetres: number;
    /**
     * The height of every code from `min` to `max`, index 0 being `min`, for
     * scales whose steps are uneven. Left undefined, the heights between the
     * two ends are interpolated linearly.
     */
    millimetresByCode?: number[];
  } | null;
  /** Explicit LOD choices when a mouse does not support all three common levels. */
  supportedLiftOffDistances?: Array<NonNullable<MouseStatus["liftOffDistance"]>>;
  /**
   * Separate cut-off and re-engage heights, where a mouse offers them instead
   * of the single three-stop `liftOffDistance`. Only drivers that have verified
   * it on hardware populate this; everywhere else it stays undefined and the
   * control does not appear.
   *
   * `enabled` is which of the two the mouse is actually using, and may be null
   * when a driver cannot establish it.
   */
  asymmetricLiftOff?: {
    enabled: boolean | null;
    liftOff: number;
    landing: number;
    liftOffRange: { min: number; max: number };
    landingRange: { min: number; max: number };
  } | null;
  /** Logitech onboard profile format (HID++ 0x8100), which selects the layout. */
  onboardProfileFormat?: {
    id: number;
    name: string; 
    base: string;
    supported: boolean;
    /** False when the layout comes from vendor code but was never confirmed on hardware. */
    verified: boolean;
    /** False until profile-content writes were applied and restored on hardware. */
    writable: boolean;
  } | null;
  /** Logitech 0x19B0 haptic strength, 0-100. Null when the device has no haptics. */
  /**
   * Logitech 0x2111 byte 0 — the wheel's ratchet mode, the same thing the
   * button behind the wheel toggles. Not SmartShift on/off.
   */
  wheelMode?: "Freespin" | "Ratchet" | null;
  /**
   * Logitech 0x2111 byte 1. 255 disables SmartShift; any lower value enables
   * it and sets how gentle a flick releases the ratchet.
   */
  smartShiftThreshold?: number | null;
  /** Logitech 0x2121 — high-resolution (smooth) scrolling. */
  hiResScroll?: boolean | null;
  invertScroll?: boolean | null;
  supportsInvertScroll?: boolean;
  /** Live read of whether the wheel is currently ratcheted. */
  wheelRatchetEngaged?: boolean | null;
  /** Logitech 0x2150 — the horizontal thumb wheel. */
  thumbWheelInverted?: boolean | null;
  supportsThumbWheelInvert?: boolean;
  /** Logitech 0x0007 — the editable name, distinct from the fixed device name. */
  friendlyName?: string | null;
  friendlyNameMaxLength?: number | null;
  /** Logitech 0x1815 — Easy-Switch slot count, or null without the feature. */
  hostCount?: number | null;
  /** Zero-based active slot; the button under the mouse counts from one. */
  currentHost?: number | null;
  /** One entry per slot, true when a computer is paired to it. */
  hostSlotsPaired?: boolean[] | null;
  hapticIntensity?: number | null;
  /** Logitech 0x19B0 byte 0 bit 0 — haptic feedback on or off. */
  hapticEnabled?: boolean | null;
  /** Logitech 0x19B0 byte 0 bit 1 — the device's own haptic battery saver. */
  hapticBatterySaving?: boolean | null;
  /**
   * True when the Logitech device exposes HID++ `0x1C00` PERSISTENT REMAPPABLE
   * ACTION (onboard NVM button/key/media remapping). Mappings are read on
   * demand via `readPersistentButtons()` rather than on every status poll.
   */
  logitechPersistentButtonsSupported?: boolean;
  /**
   * Logitech `0x19C0` Force Sensing Buttons (e.g. MX Master 4 thumb panel
   * press threshold). Undefined on devices without `0x19C0`.
   */
  logitechForceButtons?: LogitechForceButton[] | null;
  /**
   * Logitech `0x2205` Pointer Speed (`0x002E`–`0x01FF`, `256 = 1.0x`) on
   * Options mice that expose speed scaling instead of `0x2201` Adjustable DPI.
   */
  logitechPointerSpeed?: number | null;
  gamingSurfaceMode?: "On" | "Off" | "Auto" | null;
  lightforceSwitchMode?: "Hybrid" | "Optical" | null;
  /** Razer lighting zones. */
  lighting?: MouseLighting;
  /** Independently addressable lighting zones. `lighting` remains the first zone for compatibility. */
  lightingZones?: MouseLighting[];
  /** Device-side scroll direction, when the firmware stores it. */
  scrollDirection?: "Forward" | "Reverse" | null;
  firmware: string[];
}
