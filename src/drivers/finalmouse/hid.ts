import type { MouseStatus } from "../mouse-types.js";
import {
  buildFinalmouseReport,
  decodeFinalmouseReport,
  encodeFinalmouseClickMode,
  encodeFinalmouseDongleLedData,
  encodeFinalmouseIndicatorColor,
  encodeFinalmousePairingClear,
  encodeFinalmousePairingSet,
  encodeFinalmouseProfileData,
  encodeFinalmouseProfileEnable,
  encodeFinalmouseProfileName,
  encodeFinalmouseTmrActuation,
  encodeFinalmouseTmrMsp,
  FINALMOUSE_COMMAND,
  FINALMOUSE_FALCON_USB_PRODUCT_ID,
  FINALMOUSE_INDICATOR_MODE,
  FINALMOUSE_PROFILE,
  FINALMOUSE_REPORT,
  FINALMOUSE_SLX_DONGLE_PRODUCT_IDS,
  FINALMOUSE_SLX_MOUSE_PRODUCT_IDS,
  FINALMOUSE_VENDOR_ID as PROTOCOL_VENDOR_ID,
  finalmouseActuationMmToSteps,
  finalmousePawLodMmToRaw,
  finalmousePawLodRawToMm,
  finalmouseSignalStrength,
  type FinalmouseProfileData,
  type FinalmouseProfileLed,
  type FinalmouseTelemetry,
} from "@openmouse/protocol/finalmouse";

export const FINALMOUSE_VENDOR_ID = PROTOCOL_VENDOR_ID;
export const FINALMOUSE_ULX_DONGLE_PRODUCT_ID = 0x0100;
export const FINALMOUSE_DISPLAY_NAME = "Finalmouse UltralightX";
export const FINALMOUSE_SLX_DISPLAY_NAME = "Finalmouse Starlight X";

const POLLING_RATES = [500, 1000, 2000, 4000, 8000] as const;
const DPI_MIN = 50;
const DPI_MAX = 26000;

// The wired Falcon has only reports 2/3. Settings travel through the separate ULX receiver.
export class FalconUsbHidClient {
  readonly device: HIDDevice;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === FINALMOUSE_VENDOR_ID
      && device.productId === FINALMOUSE_FALCON_USB_PRODUCT_ID
      && device.collections.some((c) => c.usagePage === 0xff00 && c.usage === 1);
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close();
  }

  getDpiOptions(): number[] {
    return [];
  }

  async readStatus(): Promise<MouseStatus> {
    await this.open();
    return {
      brand: "Zeromouse",
      name: "Zeromouse Blade II",
      ui: {
        settingsReady: false,
        statusNote: "Connect the UltralightX dongle to read or change settings.",
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      liftOffDistance: null,
      activeProfile: null,
      connectionType: "Wired",
      connectionDetail: this.device.productName,
      firmware: [],
    };
  }
}

export class FinalmouseHidClient {
  readonly device: HIDDevice;
  private telemetry: FinalmouseTelemetry = {};
  private reportRevision = 0;
  private dpiRevision = 0;
  private dpiQueue: Promise<unknown> = Promise.resolve();
  private listenerAttached = false;
  private readonly reportWaiters = new Set<() => void>();

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    const bytes = new Uint8Array(event.data.buffer.slice(event.data.byteOffset, event.data.byteOffset + event.data.byteLength));
    const update = decodeFinalmouseReport(event.reportId, bytes);
    if (!update) return;
    // Profile names and per-profile LEDs arrive one index per reply, so they
    // accumulate instead of replacing each other.
    const { profileNames, profileLeds, ...rest } = update;
    Object.assign(this.telemetry, rest);
    if (profileNames) this.telemetry.profileNames = { ...this.telemetry.profileNames, ...profileNames };
    if (profileLeds) this.telemetry.profileLeds = { ...this.telemetry.profileLeds, ...profileLeds };
    if (update.dpi !== undefined) this.dpiRevision += 1;
    this.reportRevision += 1;
    for (const finish of [...this.reportWaiters]) finish();
  };

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== FINALMOUSE_VENDOR_ID) return false;
    if (
      device.productId === FINALMOUSE_ULX_DONGLE_PRODUCT_ID
      && device.collections.some((collection) => collection.usagePage === 0xff00 && collection.usage === 0x0001)
    ) return true;
    // Starlight X dongles and direct-USB mice share the 0xff00 vendor page;
    // the exact usage is not pinned down, so only the page is required.
    const slxPids: readonly number[] = [
      ...FINALMOUSE_SLX_DONGLE_PRODUCT_IDS,
      ...FINALMOUSE_SLX_MOUSE_PRODUCT_IDS,
    ];
    return slxPids.includes(device.productId)
      && device.collections.some((collection) => collection.usagePage === 0xff00);
  }

  /** True when connected directly to a Starlight X mouse over USB. */
  get isSlxMouse(): boolean {
    return (FINALMOUSE_SLX_MOUSE_PRODUCT_IDS as readonly number[]).includes(this.device.productId);
  }

  /** True when connected to a Starlight X dongle. */
  get isSlxDongle(): boolean {
    return (FINALMOUSE_SLX_DONGLE_PRODUCT_IDS as readonly number[]).includes(this.device.productId);
  }

  /** True once constructed on any Starlight X PID (dongle or wired mouse). */
  get isSlx(): boolean {
    return this.isSlxDongle || this.isSlxMouse;
  }

  /** Output report: 0x04 on ULX, 0x01 on SLX (xpanel `_r`; see finalmouse/index.ts). */
  private get txReport(): number {
    return this.isSlx ? FINALMOUSE_REPORT.slx : FINALMOUSE_REPORT.main;
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
    if (!this.listenerAttached) {
      this.device.addEventListener("inputreport", this.onInputReport);
      this.listenerAttached = true;
    }
  }

  async close(): Promise<void> {
    if (this.listenerAttached) {
      this.device.removeEventListener("inputreport", this.onInputReport);
      this.listenerAttached = false;
    }
    if (this.device.opened) await this.device.close();
  }

  displayName(): string {
    return this.isSlx ? FINALMOUSE_SLX_DISPLAY_NAME : FINALMOUSE_DISPLAY_NAME;
  }

  get pollIntervalMs(): number {
    return 10_000;
  }

  getDpiOptions(): number[] {
    return Array.from({ length: DPI_MAX - DPI_MIN + 1 }, (_, index) => DPI_MIN + index);
  }

  async readStatus(): Promise<MouseStatus> {
    await this.open();
    const revision = this.reportRevision;
    const slx = this.isSlx;
    const slxMouse = this.isSlxMouse;
    const tx = this.txReport;
    await this.write(tx, slx ? FINALMOUSE_COMMAND.profile : FINALMOUSE_COMMAND.liftOffDistance);
    if (slx) {
      // xpanel polls these only for Starlight X; ULX never answers them, so
      // they stay gated here to keep the ULX burst byte-identical.
      await this.write(tx, FINALMOUSE_COMMAND.clickMode);
      await this.write(tx, FINALMOUSE_COMMAND.tmrActuation);
      await this.write(tx, FINALMOUSE_COMMAND.tmrMsp);
      await this.write(tx, FINALMOUSE_COMMAND.profileEnable);
      await this.write(tx, FINALMOUSE_COMMAND.pawLod);
    }
    // On SLX every command shares output report 0x01 (xpanel `_r`); on ULX
    // the wake/all + dongle-info reports keep their historical IDs.
    await this.write(tx, FINALMOUSE_COMMAND.wakeAll);
    if (!slxMouse) {
      await this.write(slx ? tx : FINALMOUSE_REPORT.dongle, FINALMOUSE_COMMAND.dongleInfo);
    }
    if (slx) {
      await this.write(tx, FINALMOUSE_COMMAND.indicatorColor);
      if (!slxMouse) {
        for (let id = 0; id < FINALMOUSE_PROFILE.maxCount; id += 1) {
          await this.write(tx, FINALMOUSE_COMMAND.profileName, new Uint8Array([id]));
          await this.write(tx, FINALMOUSE_COMMAND.dongleLedData, new Uint8Array([id]));
        }
      }
    }
    const state = this.telemetry;
    await this.waitFor(
      () => this.reportRevision > revision && state.dpi !== undefined && state.pollingRateHz !== undefined,
      1000,
    );
    // Status arrives as a short burst of separate feature reports.
    const settled = Date.now() + 500;
    for (let seen = -1; seen !== this.reportRevision && Date.now() < settled;) {
      seen = this.reportRevision;
      await this.waitFor(() => this.reportRevision > seen, 75);
    }

    if (state.dpi === undefined || state.pollingRateHz === undefined) {
      throw new Error(`The ${this.displayName()} did not return its current settings. Make sure the mouse is on and close xpanel or other Finalmouse software.`);
    }
    const firmware = [
      state.mouseFirmware ? `Mouse ${state.mouseFirmware}` : null,
      state.dongleRfFirmware ? `Dongle RF ${state.dongleRfFirmware}` : null,
      state.dongleUsbFirmware ? `Dongle USB ${state.dongleUsbFirmware}` : null,
    ].filter((value): value is string => value !== null);
    const connectionDetail = slxMouse
      ? "Wired USB"
      : [
        "2.4 GHz receiver",
        state.rssiDbm === undefined ? null : `${state.rssiDbm} dBm`,
      ].filter((value): value is string => value !== null).join(" · ");

    return {
      brand: "Finalmouse",
      name: this.displayName(),
      ui: {
        family: slx ? "finalmouse-slx" : "finalmouse-ulx",
        defaultDisplayName: slx ? FINALMOUSE_SLX_DISPLAY_NAME : FINALMOUSE_DISPLAY_NAME,
        hideUnsupportedPollingRates: true,
        forceShowBattery: true,
        // Starlight X runs PerfectPolling: a fixed-rate pipeline with no
        // selectable polling rate and no user-facing Motion Sync, so the app
        // must not offer either as if they were adjustable. Ultralight X
        // exposes both.
        pollingReadOnly: slx ? true : undefined,
        hideMotionSync: slx ? true : undefined,
      },
      batteryPercent: state.batterySoc ?? state.batteryPercent ?? null,
      batteryVoltageMv: state.batteryVoltageMv ?? null,
      batteryState: state.chargingState === 1 ? "Charging" : state.chargingState === undefined ? "Unknown" : "Discharging",
      dpi: state.dpi,
      pollingRateHz: state.pollingRateHz,
      // Starlight X: PerfectPolling is fixed, so it advertises no selectable
      // rates. Ultralight X lists the whole ladder.
      supportedPollingRates: [...this.supportedPollingRates],
      activeProfile: null,
      unitId: state.mouseSerial ?? null,
      connectionType: slxMouse ? "Wired" : "Wireless",
      connectionDetail,
      motionSync: state.motionSync ?? null,
      signalStrength: slxMouse ? null : finalmouseSignalStrength(state.rssiDbm, state.linkState),
      ...this.liftOffStatus(state, slx),
      finalmouseIsSlx: slx,
      finalmouseIsSlxMouse: slxMouse,
      finalmouseDongleLedMode: state.dongleLedMode ?? null,
      finalmouseTournamentScrollMode: state.tournamentScrollMode ?? null,
      finalmouseTournamentScrollTimeoutMs: state.tournamentScrollTimeoutMs ?? null,
      finalmouseClickModeL: state.clickModeL ?? null,
      finalmouseClickModeR: state.clickModeR ?? null,
      finalmouseClickReleaseL: state.clickReleaseL ?? null,
      finalmouseClickReleaseR: state.clickReleaseR ?? null,
      finalmouseClickIntentL: state.clickIntentL ?? null,
      finalmouseClickIntentR: state.clickIntentR ?? null,
      finalmouseTmrThrL: state.tmrThrL ?? null,
      finalmouseTmrThrR: state.tmrThrR ?? null,
      finalmouseTmrHystL: state.tmrHystL ?? null,
      finalmouseTmrHystR: state.tmrHystR ?? null,
      finalmouseTmrRelL: state.tmrRelL ?? null,
      finalmouseTmrRelR: state.tmrRelR ?? null,
      finalmouseTmrMspL: state.tmrMspL ?? null,
      finalmouseTmrMspR: state.tmrMspR ?? null,
      finalmousePawLodMm: state.pawLodMm ?? null,
      finalmousePawLodCustom: state.pawLodCustom ?? null,
      finalmouseProfileCount: state.profileCount ?? null,
      finalmouseProfileActive: state.profileActive ?? null,
      finalmouseProfileEnabledMask: state.profileEnabledMask ?? null,
      finalmouseProfileNames: state.profileNames ? { ...state.profileNames } : null,
      finalmouseIndicatorColor: state.indicatorColor ? { ...state.indicatorColor } : null,
      finalmouseLedBrightness: state.ledBrightness ?? null,
      finalmouseProfileLeds: state.profileLeds ? { ...state.profileLeds } : null,
      finalmousePairing: state.pairingState ? { ...state.pairingState } : null,
      firmware,
    };
  }

  /**
   * Lift-off mapping. ULX reports legacy stops (1/2 mm); SLX reports PAW
   * values where presets stay on the segmented control and custom values
   * use the continuous `liftOffScale` slider (raw codes 7-17 = 0.7-1.7 mm).
   */
  private liftOffStatus(
    state: FinalmouseTelemetry,
    slx: boolean,
  ): Pick<MouseStatus, "liftOffDistance" | "supportedLiftOffDistances" | "liftOffScale"> {
    if (slx && state.pawLodMm !== undefined) {
      const mm = state.pawLodMm;
      if (state.pawLodCustom === true) {
        const raw = finalmousePawLodMmToRaw(mm) ?? Math.round(mm * 10);
        return {
          liftOffDistance: mm < 1 ? "Low" : mm < 1.5 ? "Medium" : "High",
          supportedLiftOffDistances: ["Low", "Medium", "High"],
          liftOffScale: {
            value: raw,
            min: 7,
            max: 17,
            millimetres: mm,
            minMillimetres: 0.7,
            maxMillimetres: 1.7,
          },
        };
      }
      return {
        liftOffDistance: mm <= 1 ? "Medium" : "High",
        supportedLiftOffDistances: ["Medium", "High"],
        liftOffScale: null,
      };
    }
    return {
      liftOffDistance: state.liftOffDistanceMm === 1 ? "Medium" : state.liftOffDistanceMm === 2 ? "High" : null,
      supportedLiftOffDistances: ["Medium", "High"],
      liftOffScale: null,
    };
  }

  async setDpi(dpi: number): Promise<number> {
    if (!Number.isInteger(dpi) || dpi < DPI_MIN || dpi > DPI_MAX) throw new Error(`${this.displayName()} DPI must be between 50 and 26,000.`);
    const write = this.dpiQueue.then(() => this.applyDpi(dpi));
    this.dpiQueue = write.catch(() => undefined);
    return write;
  }

  private async applyDpi(dpi: number): Promise<number> {
    const revision = this.dpiRevision;
    await this.writeU16(FINALMOUSE_COMMAND.dpi, dpi);
    // A Falcon can acknowledge a different value (1550 requested, 1500 applied).
    if (!this.isSlx) await this.waitFor(() => this.dpiRevision !== revision, 75);
    if (this.dpiRevision !== revision && this.telemetry.dpi !== undefined) return this.telemetry.dpi;
    this.telemetry.dpi = dpi;
    return dpi;
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    const supported: readonly number[] = this.supportedPollingRates;
    if (!supported.includes(pollingRateHz)) throw new Error("This Finalmouse dongle has no adjustable polling rate.");
    await this.writeU16(FINALMOUSE_COMMAND.pollingRate, pollingRateHz);
    this.telemetry.pollingRateHz = pollingRateHz;
    return pollingRateHz;
  }

  /**
   * Rates this dongle accepts. The Ultralight X exposes the whole ladder; the
   * Starlight X's PerfectPolling pipeline is fixed, so it offers none. The
   * reported `pollingRateHz` is still surfaced for telemetry, but the app
   * hides the selector (see `pollingReadOnly`).
   */
  private get supportedPollingRates(): readonly number[] {
    return this.isSlx ? [] : POLLING_RATES;
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    await this.write(this.txReport, FINALMOUSE_COMMAND.motionSync, new Uint8Array([enabled ? 1 : 0]));
    this.telemetry.motionSync = enabled;
    return enabled;
  }

  async setLiftOffDistance(value: NonNullable<MouseStatus["liftOffDistance"]>): Promise<NonNullable<MouseStatus["liftOffDistance"]>> {
    const millimeters = value === "Medium" ? 1 : value === "High" ? 2 : null;
    if (millimeters === null) throw new Error(`${this.displayName()} lift-off distance must be 1 mm or 2 mm.`);
    await this.write(this.txReport, FINALMOUSE_COMMAND.liftOffDistance, new Uint8Array([millimeters]));
    this.telemetry.liftOffDistanceMm = millimeters;
    return value;
  }

  async setDongleLedMode(mode: number): Promise<number> {
    const allowed: readonly number[] = this.isSlx
      ? [
        FINALMOUSE_INDICATOR_MODE.off,
        FINALMOUSE_INDICATOR_MODE.battery,
        FINALMOUSE_INDICATOR_MODE.custom,
        FINALMOUSE_INDICATOR_MODE.tmrDs,
      ]
      : [
        FINALMOUSE_INDICATOR_MODE.off,
        FINALMOUSE_INDICATOR_MODE.battery,
        FINALMOUSE_INDICATOR_MODE.custom,
      ];
    if (!allowed.includes(mode)) throw new Error("Unsupported Finalmouse dongle LED mode.");
    await this.write(this.txReport, FINALMOUSE_COMMAND.dongleLed, new Uint8Array([mode]));
    this.telemetry.dongleLedMode = mode;
    return mode;
  }

  async setTournamentScrollMode(mode: number): Promise<number> {
    if (![0, 1, 2, 3].includes(mode)) throw new Error("Unsupported Finalmouse tournament scroll mode.");
    await this.write(this.txReport, FINALMOUSE_COMMAND.tournamentScrollMode, new Uint8Array([mode]));
    this.telemetry.tournamentScrollMode = mode;
    return mode;
  }

  async setTournamentScrollTimeout(milliseconds: number): Promise<number> {
    if (![100, 500, 1000, 1500].includes(milliseconds)) throw new Error("Unsupported Finalmouse tournament scroll timeout.");
    await this.write(this.txReport, FINALMOUSE_COMMAND.tournamentScrollTimeout, new Uint8Array([milliseconds / 100]));
    this.telemetry.tournamentScrollTimeoutMs = milliseconds;
    return milliseconds;
  }

  /**
   * Continuous lift-off for Starlight X (PAW raw codes 7-17 = 0.7-1.7 mm).
   * This is the shared `setLiftOffScale` hook the app's LOD slider and game
   * profiles call. ULX keeps the segmented `setLiftOffDistance` instead.
   */
  async setLiftOffScale(code: number): Promise<number> {
    this.requireSlx("Custom lift-off");
    if (!Number.isInteger(code) || code < 7 || code > 17) {
      throw new Error("Finalmouse custom lift-off code must be 7-17 (0.7-1.7 mm).");
    }
    await this.write(this.txReport, FINALMOUSE_COMMAND.pawLod, new Uint8Array([code]));
    this.telemetry.pawLodMm = code / 10;
    this.telemetry.pawLodCustom = true;
    return code;
  }

  /** Starlight X PAW lift-off presets (1 mm / 2 mm) and custom steps. */
  async setPawLodMm(mm: number): Promise<number> {
    this.requireSlx("Custom lift-off");
    const raw = finalmousePawLodMmToRaw(mm);
    if (raw === null) throw new Error("Finalmouse PAW lift-off must be 1, 2, or a 0.7-1.7 mm step.");
    await this.write(this.txReport, FINALMOUSE_COMMAND.pawLod, new Uint8Array([raw]));
    this.telemetry.pawLodMm = finalmousePawLodRawToMm(raw) ?? mm;
    this.telemetry.pawLodCustom = raw >= 7;
    return this.telemetry.pawLodMm;
  }

  /**
   * Starlight X click mode per switch (0 mechanical, 1 TMR analog) with an
   * optional release point (0 normal, 1 early, 2 late) and optional Intent
   * Trigger (0 on, 1 off) for both switches.
   */
  async setClickMode(
    modeL: number,
    modeR: number,
    relL?: number,
    relR?: number,
    intL?: number,
    intR?: number,
  ): Promise<void> {
    this.requireSlx("Click mode");
    await this.write(
      this.txReport,
      FINALMOUSE_COMMAND.clickMode,
      encodeFinalmouseClickMode(modeR, modeL, relR, relL, intR, intL),
    );
    this.telemetry.clickModeL = modeL;
    this.telemetry.clickModeR = modeR;
    if (relL !== undefined && relR !== undefined) {
      this.telemetry.clickReleaseL = relL;
      this.telemetry.clickReleaseR = relR;
    }
    if (intL !== undefined && intR !== undefined) {
      this.telemetry.clickIntentL = intL;
      this.telemetry.clickIntentR = intR;
    }
  }

  /**
   * Starlight X TMR actuation in millimetres (0.01-0.40) plus optional
   * rapid-trigger sensitivity in µm (150-250) and optional release point in µm.
   */
  async setTmrActuation(
    actuationMmL: number,
    actuationMmR: number,
    rtUmL?: number,
    rtUmR?: number,
    relUmL?: number,
    relUmR?: number,
  ): Promise<void> {
    this.requireSlx("TMR actuation");
    const thrL = finalmouseActuationMmToSteps(actuationMmL);
    const thrR = finalmouseActuationMmToSteps(actuationMmR);
    await this.write(
      this.txReport,
      FINALMOUSE_COMMAND.tmrActuation,
      encodeFinalmouseTmrActuation(thrR, thrL, rtUmR, rtUmL, relUmR, relUmL),
    );
    this.telemetry.tmrThrL = thrL;
    this.telemetry.tmrThrR = thrR;
    if (rtUmL !== undefined && rtUmR !== undefined) {
      this.telemetry.tmrHystL = rtUmL;
      this.telemetry.tmrHystR = rtUmR;
    }
    if (relUmL !== undefined && relUmR !== undefined) {
      this.telemetry.tmrRelL = relUmL;
      this.telemetry.tmrRelR = relUmR;
    }
  }

  /** Starlight X calibrated most-sensitive-point reference in µm. */
  async setTmrMsp(mspUmL: number, mspUmR: number): Promise<void> {
    this.requireSlx("TMR calibration reference");
    await this.write(this.txReport, FINALMOUSE_COMMAND.tmrMsp, encodeFinalmouseTmrMsp(mspUmR, mspUmL));
    this.telemetry.tmrMspL = mspUmL;
    this.telemetry.tmrMspR = mspUmR;
  }

  /** Starlight X active profile (0-based index into the profile roster). */
  async setActiveProfile(index: number): Promise<number> {
    this.requireSlx("Profiles");
    const count = this.telemetry.profileCount ?? FINALMOUSE_PROFILE.maxCount;
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new Error(`Finalmouse profile index must be 0-${count - 1}.`);
    }
    await this.write(this.txReport, FINALMOUSE_COMMAND.profile, new Uint8Array([index]));
    this.telemetry.profileActive = index;
    return index;
  }

  /** Starlight X per-profile content block (xpanel `Yr` order). */
  async setProfileData(index: number, data: FinalmouseProfileData): Promise<void> {
    this.requireSlx("Profiles");
    this.assertProfileIndex(index);
    await this.write(
      this.txReport,
      FINALMOUSE_COMMAND.profileData,
      new Uint8Array([index & 0xff, ...encodeFinalmouseProfileData(data)]),
    );
  }

  /** Starlight X profile rename (31 chars max). */
  async setProfileName(index: number, name: string): Promise<string> {
    this.requireSlx("Profiles");
    await this.write(this.txReport, FINALMOUSE_COMMAND.profileName, encodeFinalmouseProfileName(index, name));
    this.telemetry.profileNames = { ...this.telemetry.profileNames, [index]: name };
    return name;
  }

  /** Starlight X profile enable flag. */
  async setProfileEnabled(index: number, enabled: boolean): Promise<boolean> {
    this.requireSlx("Profiles");
    await this.write(this.txReport, FINALMOUSE_COMMAND.profileEnable, encodeFinalmouseProfileEnable(index, enabled));
    return enabled;
  }

  /** Starlight X per-profile dongle LED entry. */
  async setDongleLedData(led: FinalmouseProfileLed): Promise<void> {
    this.requireSlx("Profiles");
    await this.write(this.txReport, FINALMOUSE_COMMAND.dongleLedData, encodeFinalmouseDongleLedData(led));
    this.telemetry.profileLeds = { ...this.telemetry.profileLeds, [led.id]: led };
  }

  /** Starlight X indicator colour triple. */
  async setIndicatorColor(r: number, g: number, b: number): Promise<void> {
    this.requireSlx("Indicator colour");
    await this.write(this.txReport, FINALMOUSE_COMMAND.indicatorColor, encodeFinalmouseIndicatorColor(r, g, b));
    this.telemetry.indicatorColor = { r, g, b };
  }

  /** Starlight X LED brightness byte. */
  async setLedBrightness(brightness: number): Promise<number> {
    this.requireSlx("LED brightness");
    if (!Number.isInteger(brightness) || brightness < 0 || brightness > 0xff) {
      throw new Error("Finalmouse LED brightness must be 0-255.");
    }
    await this.write(this.txReport, FINALMOUSE_COMMAND.ledBrightness, new Uint8Array([brightness]));
    this.telemetry.ledBrightness = brightness;
    return brightness;
  }

  /** Query Starlight X dongle/mouse pairing status (command 40). */
  async requestPairing(): Promise<void> {
    this.requireSlx("Pairing");
    await this.write(FINALMOUSE_REPORT.slx, FINALMOUSE_COMMAND.pairingGet);
  }

  /** Pair a Starlight X dongle/mouse with a 32-bit key (command 41). */
  async setPairing(pairingKey: number): Promise<void> {
    this.requireSlx("Pairing");
    await this.write(FINALMOUSE_REPORT.slx, FINALMOUSE_COMMAND.pairingSet, encodeFinalmousePairingSet(pairingKey));
  }

  /** Clear Starlight X pairing (command 42). */
  async clearPairing(): Promise<void> {
    this.requireSlx("Pairing");
    await this.write(FINALMOUSE_REPORT.slx, FINALMOUSE_COMMAND.pairingClear, encodeFinalmousePairingClear());
  }

  /** Reboot the connected Finalmouse device (command 1). */
  async reboot(): Promise<void> {
    const reportId = this.isSlx ? FINALMOUSE_REPORT.slx : FINALMOUSE_REPORT.dongle;
    await this.write(reportId, FINALMOUSE_COMMAND.nrfReset);
  }

  private requireSlx(setting: string): void {
    if (!this.isSlx) throw new Error(`${setting} needs a Starlight X dongle.`);
  }

  private assertProfileIndex(index: number): void {
    const count = this.telemetry.profileCount ?? FINALMOUSE_PROFILE.maxCount;
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new Error(`Finalmouse profile index must be 0-${count - 1}.`);
    }
  }

  private async writeU16(command: number, value: number): Promise<void> {
    await this.write(this.txReport, command, new Uint8Array([value & 0xff, value >> 8]));
  }

  private async write(reportId: number, command: number, payload: Uint8Array = new Uint8Array(0)): Promise<void> {
    await this.open();
    const report = buildFinalmouseReport(command, payload);
    await this.device.sendReport(reportId, report.buffer as ArrayBuffer);
  }

  private async waitFor(done: () => boolean, timeoutMs: number): Promise<void> {
    if (done()) return;
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        this.reportWaiters.delete(check);
        resolve();
      };
      const check = (): void => {
        if (done()) finish();
      };
      const timer = setTimeout(finish, timeoutMs);
      this.reportWaiters.add(check);
    });
  }
}
