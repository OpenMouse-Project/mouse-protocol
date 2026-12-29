import type { MouseStatus } from "../mouse-types.js";
import {
  buildFinalmouseReport,
  decodeFinalmouseReport,
  decodeFinalmouseTmrFrame,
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
  FINALMOUSE_CLICK_MODE,
  FINALMOUSE_COMMAND,
  FINALMOUSE_FALCON_USB_PRODUCT_ID,
  FINALMOUSE_INDICATOR_MODE,
  FINALMOUSE_PROFILE,
  FINALMOUSE_REPORT,
  FINALMOUSE_SLX_DONGLE_PRODUCT_IDS,
  FINALMOUSE_SLX_MOUSE_PRODUCT_IDS,
  FINALMOUSE_ULTRACLICK_FLAG,
  FINALMOUSE_VENDOR_ID as PROTOCOL_VENDOR_ID,
  finalmouseActuationMmToSteps,
  finalmousePawLodMmToRaw,
  finalmousePawLodRawToMm,
  finalmouseSignalStrength,
  finalmouseUltraclickActive,
  finalmouseUltraclickSupported,
  type FinalmouseProfileData,
  type FinalmouseProfileLed,
  type FinalmouseTelemetry,
  type FinalmouseTmrLiveSample,
} from "@openmouse/protocol/finalmouse";

export const FINALMOUSE_VENDOR_ID = PROTOCOL_VENDOR_ID;
export const FINALMOUSE_ULX_DONGLE_PRODUCT_ID = 0x0100;
export const FINALMOUSE_DISPLAY_NAME = "Finalmouse UltralightX";
export const FINALMOUSE_SLX_DISPLAY_NAME = "Finalmouse Starlight X";

const POLLING_RATES = [500, 1000, 2000, 4000, 8000] as const;
const DPI_MIN = 50;
const DPI_MAX = 26000;
const CLOSE_WAIT_MS = 500;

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
  private fresh = new Set<string>();
  private readonly travelListeners = new Set<(sample: FinalmouseTmrLiveSample) => void>();
  private travelTimer?: ReturnType<typeof setInterval>;
  private reportRevision = 0;
  private profileRevision = 0;
  private clickRevision = 0;
  private polledSlx = false;
  private polledProfile?: number;
  private switchedProfile?: number;
  private sawIntent = false;
  private sawProfile = false;
  private dpiWrite?: { requested: number; applied?: number };
  private unansweredDpi: number[] = [];
  private dpiQueue: Promise<unknown> = Promise.resolve();
  private closeCount = 0;
  private listenerAttached = false;
  private readonly reportWaiters = new Set<() => void>();

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    const bytes = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    // Travel is a separate, high-rate stream. It must never satisfy a
    // settings waiter or keep readStatus's settling loop running.
    if (bytes[1] === FINALMOUSE_COMMAND.tmrLiveReport) {
      if (!this.isSlx || !this.travelListeners.size) return;
      const sample = decodeFinalmouseTmrFrame(event.reportId, bytes);
      if (sample) for (const listener of this.travelListeners) listener(sample);
      return;
    }
    const update = decodeFinalmouseReport(event.reportId, bytes);
    if (!update) return;
    if (this.isSlx && event.reportId !== FINALMOUSE_REPORT.slxInput) return;
    if (!this.isSlx && event.reportId === FINALMOUSE_REPORT.slxInput) return;
    for (const key of Object.keys(update)) this.fresh.add(key);
    if (this.isSlx && update.profileActive !== undefined) {
      this.sawProfile = true;
      // Even the first profile reply can arrive after button data from another profile.
      if (update.profileActive !== this.telemetry.profileActive) {
        if (this.telemetry.profileActive !== undefined) this.profileRevision++;
        this.invalidateSlxButtons();
      }
    }
    if (update.clickModeL !== undefined) {
      if (!this.isSlx) return;
      // A legacy reply cannot confirm optional fields from an earlier report.
      this.clearClickState();
      if (update.clickIntentL != null) this.sawIntent = true;
      this.clickRevision += 1;
    }
    // Profile names and per-profile LEDs arrive one index per reply, so they
    // accumulate instead of replacing each other.
    const { profileNames, profileLeds, ...rest } = update;
    Object.assign(this.telemetry, rest);
    if (profileNames) this.telemetry.profileNames = { ...this.telemetry.profileNames, ...profileNames };
    if (profileLeds) this.telemetry.profileLeds = { ...this.telemetry.profileLeds, ...profileLeds };
    if (update.dpi !== undefined) this.matchDpiReply(update.dpi);
    this.reportRevision += 1;
    for (const finish of [...this.reportWaiters]) finish();
  };

  constructor(device: HIDDevice) {
    this.device = device;
  }

  private matchDpiReply(dpi: number): void {
    const write = this.dpiWrite;
    const earlier = this.unansweredDpi.findIndex((requested) => !write
      || (requested !== write.requested && Math.abs(requested - dpi) <= Math.abs(write.requested - dpi)));
    if (earlier >= 0) this.unansweredDpi.splice(0, earlier + 1);
    else if (write) write.applied = dpi;
  }

  private clearClickState(): void {
    const state = this.telemetry;
    delete state.clickModeL;
    delete state.clickModeR;
    delete state.clickReleaseL;
    delete state.clickReleaseR;
    delete state.clickIntentL;
    delete state.clickIntentR;
  }

  private invalidateSlxButtons(): void {
    this.clearClickState();
    delete this.telemetry.tmrThrL;
    delete this.telemetry.tmrThrR;
    delete this.telemetry.tmrHystL;
    delete this.telemetry.tmrHystR;
    delete this.telemetry.tmrRelL;
    delete this.telemetry.tmrRelR;
    delete this.telemetry.tmrMspL;
    delete this.telemetry.tmrMspR;
  }

  private requireClickReadings(): void {
    const state = this.telemetry;
    if ((this.polledSlx && (state.clickModeL == null || state.clickModeR == null))
      || (this.sawIntent && (state.clickIntentL == null || state.clickIntentR == null))
      || (this.sawProfile && (state.profileActive == null || state.profileActive !== this.polledProfile))) {
      throw new Error("SLX click settings are incomplete. Refresh the mouse first.");
    }
  }

  private async prepareButtonWrite(needsReadings: boolean): Promise<void> {
    const profile = this.switchedProfile;
    if (profile !== undefined || (needsReadings && !this.polledSlx)) {
      await this.readStatus();
      if (profile !== undefined && this.telemetry.profileActive !== profile) {
        this.switchedProfile = profile;
        throw new Error("The mouse did not confirm the profile change. Refresh the mouse first.");
      }
    }
    this.requireClickReadings();
  }

  /** Last complete on-device command 31 report, without any proposed values. */
  getClickReadback() {
    const s = this.telemetry;
    if (!this.isSlx || s.clickModeL == null || s.clickModeR == null || s.clickIntentL == null
      || s.clickIntentR == null || s.clickReleaseL == null || s.clickReleaseR == null) return null;
    return {
      finalmouseClickModeL: s.clickModeL, finalmouseClickModeR: s.clickModeR,
      finalmouseClickReleaseL: s.clickReleaseL, finalmouseClickReleaseR: s.clickReleaseR,
      finalmouseClickIntentL: s.clickIntentL, finalmouseClickIntentR: s.clickIntentR,
    };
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
    let limit: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.dpiQueue,
      new Promise<void>((resolve) => { limit = setTimeout(resolve, CLOSE_WAIT_MS); }),
    ]);
    clearTimeout(limit);
    this.closeCount += 1;
    this.dpiQueue = Promise.resolve();
    this.travelListeners.clear();
    const stopping = this.stopTravel();
    if (this.listenerAttached) {
      this.device.removeEventListener("inputreport", this.onInputReport);
      this.listenerAttached = false;
    }
    this.telemetry = {};
    this.polledProfile = undefined;
    this.switchedProfile = undefined;
    this.unansweredDpi = [];
    for (const check of [...this.reportWaiters]) check();
    this.sawIntent = false;
    this.sawProfile = false;
    await stopping;
    if (this.device.opened) await this.device.close();
  }

  /**
   * SLX command 29 takes a little-endian lease in ms. XPanel requests
   * 2 seconds, renews every 1.5 seconds and sends zero on exit. A lost
   * connection therefore cannot leave a permanent stream running.
   * Subscribe only on an open session. A silent mouse has no sample.
   */
  onTmrTravel(listener: (sample: FinalmouseTmrLiveSample) => void): () => void {
    this.requireSlx("Live travel");
    if (!this.device.opened || !this.listenerAttached) throw new Error("Open the SLX before reading travel.");
    this.travelListeners.add(listener);
    if (this.travelTimer === undefined) {
      const renew = () => {
        if (this.device.opened && this.travelListeners.size) void this.requestTravel(2000);
      };
      this.travelTimer = setInterval(renew, 1500);
      renew();
    }
    return () => {
      if (this.travelListeners.delete(listener) && !this.travelListeners.size) void this.stopTravel();
    };
  }

  private async requestTravel(ms: number): Promise<void> {
    // Do not call write(): unmounting must never reopen a closed device.
    const report = buildFinalmouseReport(FINALMOUSE_COMMAND.tmrLiveRequest, Uint8Array.of(ms & 255, ms >> 8));
    try {
      await this.device.sendReport(this.txReport, report.buffer as ArrayBuffer);
    } catch {
      // Optional telemetry. Only a valid response establishes availability.
    }
  }

  private async stopTravel(): Promise<void> {
    if (this.travelTimer === undefined) return;
    clearInterval(this.travelTimer);
    this.travelTimer = undefined;
    if (this.device.opened) await this.requestTravel(0);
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
    const session = this.telemetry;
    await this.open();
    if (session !== this.telemetry) throw new Error("The Finalmouse session changed while opening settings.");
    const revision = this.reportRevision;
    const profileRevision = this.profileRevision;
    const slx = this.isSlx;
    const slxMouse = this.isSlxMouse;
    const tx = this.txReport;
    // Some devices answer only part of a burst. Keep the last *reported*
    // required fields and Ultralight X settings for legacy consumers. Clear
    // Starlight X configuration, including per-slot maps, so omitted replies
    // cannot acknowledge writes.
    this.fresh = new Set();
    const old = this.telemetry;
    this.telemetry = {
      dpi: old.dpi,
      pollingRateHz: old.pollingRateHz,
      mouseSerial: old.mouseSerial,
      batteryPercent: old.batteryPercent,
      batterySoc: old.batterySoc,
      batteryVoltageMv: old.batteryVoltageMv,
      chargingState: old.chargingState,
      pairingState: old.pairingState,
      dongleRfFirmware: old.dongleRfFirmware,
      ...(slx ? {} : {
        mouseFirmware: old.mouseFirmware,
        dongleUsbFirmware: old.dongleUsbFirmware,
        liftOffDistanceMm: old.liftOffDistanceMm,
        motionSync: old.motionSync,
        dongleLedMode: old.dongleLedMode,
        tournamentScrollMode: old.tournamentScrollMode,
        tournamentScrollTimeoutMs: old.tournamentScrollTimeoutMs,
      }),
    };
    const state = this.telemetry;
    const checkPoll = () => {
      if (state !== this.telemetry) throw new Error("The Finalmouse session changed while reading settings.");
      if (this.profileRevision !== profileRevision) {
        throw new Error("The SLX profile changed while reading settings. Refresh the mouse.");
      }
    };
    // A poll owns an already-open session. Never let a late query reopen it
    // after close(), or append readings to a replacement poll.
    const query = (reportId: number, command: number, payload?: Uint8Array) => {
      checkPoll();
      return this.send(reportId, command, payload);
    };
    if (slx) {
      // No data from a preceding mouse, profile or poll can authorize a new write.
      this.polledSlx = true;
    }
    await query(tx, slx ? FINALMOUSE_COMMAND.profile : FINALMOUSE_COMMAND.liftOffDistance);
    if (slx) {
      // xpanel polls these only for Starlight X; ULX never answers them, so
      // they stay gated here to keep the ULX burst byte-identical.
      await query(tx, FINALMOUSE_COMMAND.clickMode);
      await query(tx, FINALMOUSE_COMMAND.tmrActuation);
      await query(tx, FINALMOUSE_COMMAND.tmrMsp);
      await query(tx, FINALMOUSE_COMMAND.profileEnable);
      await query(tx, FINALMOUSE_COMMAND.pawLod);
    }
    // On SLX every command shares output report 0x01 (xpanel `_r`); on ULX
    // the wake/all + dongle-info reports keep their historical IDs.
    await query(tx, FINALMOUSE_COMMAND.wakeAll);
    if (!slxMouse) {
      await query(slx ? tx : FINALMOUSE_REPORT.dongle, FINALMOUSE_COMMAND.dongleInfo);
    }
    if (slx) {
      await query(tx, FINALMOUSE_COMMAND.indicatorColor);
      if (!slxMouse) {
        for (let id = 0; id < FINALMOUSE_PROFILE.maxCount; id += 1) {
          await query(tx, FINALMOUSE_COMMAND.profileName, new Uint8Array([id]));
          await query(tx, FINALMOUSE_COMMAND.dongleLedData, new Uint8Array([id]));
        }
      }
    }
    await this.waitFor(
      () => state !== this.telemetry || (this.fresh.has("dpi") && this.fresh.has("pollingRateHz")),
      1000,
    );
    // Status arrives as a short burst of separate feature reports.
    const settled = Date.now() + 500;
    for (let seen = -1; state === this.telemetry && seen !== this.reportRevision && Date.now() < settled;) {
      seen = this.reportRevision;
      await this.waitFor(() => state !== this.telemetry || this.reportRevision > seen, 75);
    }

    checkPoll();
    if (this.reportRevision === revision || state.dpi === undefined || state.pollingRateHz === undefined) {
      throw new Error(`The ${this.displayName()} did not return its current settings. Make sure the mouse is on and close xpanel or other Finalmouse software.`);
    }
    if (slx) {
      // Command 63 can establish the profile after 31/53/55 arrived.
      // Each report supplies both sides. Retry only the missing reports once.
      const buttonsReady = () => state.clickModeL != null && state.tmrThrL != null && state.tmrMspL != null;
      if (state.profileActive != null && !buttonsReady()) {
        const profile = state.profileActive;
        if (state.clickModeL == null) await query(tx, FINALMOUSE_COMMAND.clickMode);
        if (state.tmrThrL == null) await query(tx, FINALMOUSE_COMMAND.tmrActuation);
        if (state.tmrMspL == null) await query(tx, FINALMOUSE_COMMAND.tmrMsp);
        await this.waitFor(() => state !== this.telemetry || state.profileActive !== profile || buttonsReady(), 500);
        checkPoll();
      }
      this.polledProfile = state.profileActive;
      this.switchedProfile = undefined;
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
      finalmouseReadback: {
        dpi: this.fresh.has("dpi"),
        pollingRateHz: this.fresh.has("pollingRateHz"),
        ...(slx ? {} : {
          liftOffDistance: this.fresh.has("liftOffDistanceMm"),
          motionSync: this.fresh.has("motionSync"),
          dongleLedMode: this.fresh.has("dongleLedMode"),
          tournamentScrollMode: this.fresh.has("tournamentScrollMode"),
          tournamentScrollTimeoutMs: this.fresh.has("tournamentScrollTimeoutMs"),
        }),
      },
      finalmouseIsSlxMouse: slxMouse,
      finalmouseUltraclickSupported: !slx ? undefined : this.sawProfile && state.profileActive == null
        ? null : finalmouseUltraclickSupported(state, !slxMouse),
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
        // Custom 1.0 mm is raw 10, distinct from the 1 mm preset.
        const raw = Math.round(mm * 10);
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
    const closeCount = this.closeCount;
    const write = this.dpiQueue.then(() => {
      if (closeCount !== this.closeCount) throw new Error("The mouse was closed before the DPI change was sent.");
      return this.applyDpi(dpi);
    });
    this.dpiQueue = write.catch(() => undefined);
    return write;
  }

  private async applyDpi(dpi: number): Promise<number> {
    const write: { requested: number; applied?: number } = { requested: dpi };
    this.dpiWrite = write;
    try {
      await this.writeU16(FINALMOUSE_COMMAND.dpi, dpi);
      // A Falcon can acknowledge a different value (1550 requested, 1500 applied).
      if (!this.isSlx) await this.waitFor(() => write.applied === dpi, 75);
    } finally {
      this.dpiWrite = undefined;
    }
    if (write.applied === undefined) this.unansweredDpi.push(dpi);
    else this.unansweredDpi = [];
    return write.applied ?? dpi;
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    const supported: readonly number[] = this.supportedPollingRates;
    if (!supported.includes(pollingRateHz)) throw new Error("This Finalmouse dongle has no adjustable polling rate.");
    await this.writeU16(FINALMOUSE_COMMAND.pollingRate, pollingRateHz);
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
    return enabled;
  }

  async setLiftOffDistance(value: NonNullable<MouseStatus["liftOffDistance"]>): Promise<NonNullable<MouseStatus["liftOffDistance"]>> {
    const millimeters = value === "Medium" ? 1 : value === "High" ? 2 : null;
    if (millimeters === null) throw new Error(`${this.displayName()} lift-off distance must be 1 mm or 2 mm.`);
    await this.write(this.txReport, FINALMOUSE_COMMAND.liftOffDistance, new Uint8Array([millimeters]));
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
    return mode;
  }

  async setTournamentScrollMode(mode: number): Promise<number> {
    if (![0, 1, 2, 3].includes(mode)) throw new Error("Unsupported Finalmouse tournament scroll mode.");
    await this.write(this.txReport, FINALMOUSE_COMMAND.tournamentScrollMode, new Uint8Array([mode]));
    return mode;
  }

  async setTournamentScrollTimeout(milliseconds: number): Promise<number> {
    if (![100, 500, 1000, 1500].includes(milliseconds)) throw new Error("Unsupported Finalmouse tournament scroll timeout.");
    await this.write(this.txReport, FINALMOUSE_COMMAND.tournamentScrollTimeout, new Uint8Array([milliseconds / 100]));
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
    return code;
  }

  /** Starlight X PAW lift-off presets (1 mm / 2 mm) and custom steps. */
  async setPawLodMm(mm: number): Promise<number> {
    this.requireSlx("Custom lift-off");
    const raw = finalmousePawLodMmToRaw(mm);
    if (raw === null) throw new Error("Finalmouse PAW lift-off must be 1, 2, or a 0.7-1.7 mm step.");
    await this.write(this.txReport, FINALMOUSE_COMMAND.pawLod, new Uint8Array([raw]));
    return finalmousePawLodRawToMm(raw) ?? mm;
  }

  /**
   * Starlight X click mode per switch (0 mechanical, 1 TMR analog) with an
   * optional release point (0 normal, 1 early, 2 late) and optional Intent
   * Trigger flags for both switches. Ultraclick preserves the manual low bit.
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
    const flagged = (flags: number | null | undefined): boolean => ((flags ?? 0) & FINALMOUSE_ULTRACLICK_FLAG) !== 0;
    await this.prepareButtonWrite(flagged(intL) || flagged(intR));
    const state = this.telemetry;
    const profile = state.profileActive;
    const ultra = [intL, intR, state.clickIntentL, state.clickIntentR].some((flags) => flagged(flags));
    if (ultra) {
      relL ??= state.clickReleaseL ?? undefined;
      relR ??= state.clickReleaseR ?? undefined;
      intL ??= state.clickIntentL ?? undefined;
      intR ??= state.clickIntentR ?? undefined;
    }
    const payload = encodeFinalmouseClickMode(modeR, modeL, relR, relL, intR, intL);
    const enabling = [
      { side: "left", mode: modeL, flags: intL, oldMode: state.clickModeL, oldFlags: state.clickIntentL, step: state.tmrThrL },
      { side: "right", mode: modeR, flags: intR, oldMode: state.clickModeR, oldFlags: state.clickIntentR, step: state.tmrThrR },
    ].filter(({ mode, flags, oldMode, oldFlags }) => flagged(flags)
      && (!flagged(oldFlags) || (mode === FINALMOUSE_CLICK_MODE.analog && oldMode !== FINALMOUSE_CLICK_MODE.analog)));
    if (enabling.length && (!finalmouseUltraclickSupported(state, this.isSlxDongle)
      || state.clickIntentL == null || state.clickIntentR == null
      || enabling.some(({ step }) => step == null || step > 40))) {
      throw new Error("Ultraclick requires compatible SLX firmware and complete click and actuation readings.");
    }
    const uncalibrated = enabling.find(({ step }) => step === 0);
    if (uncalibrated) throw new Error(`The ${uncalibrated.side} button is not calibrated, so Ultraclick cannot be turned on for it.`);
    await this.write(this.txReport, FINALMOUSE_COMMAND.clickMode, payload);
    if (!ultra) return;

    // Only a fresh command 31 reply can verify the new mode. Neither a resolved
    // sendReport nor cached settings (including an earlier matching reply) suffice.
    const revision = this.clickRevision;
    const matches = (): boolean => state === this.telemetry && this.clickRevision !== revision
      && state.clickModeL === modeL && state.clickModeR === modeR
      && state.clickReleaseL === relL && state.clickReleaseR === relR
      && state.clickIntentL === intL && state.clickIntentR === intR;
    try {
      if (state === this.telemetry) await this.write(this.txReport, FINALMOUSE_COMMAND.clickMode);
      await this.waitFor(() => state !== this.telemetry || matches() || state.profileActive !== profile, 2000);
    } catch {
      // The configuration was sent, but the follow-up query failed.
    }
    if (state !== this.telemetry) {
      throw Object.assign(new Error("The SLX disconnected during the click write."), { name: "FinalmouseClickUnconfirmed" });
    }
    if (state.profileActive !== profile) {
      throw Object.assign(new Error("The SLX profile changed during the click write."), { name: "FinalmouseClickMismatch" });
    }
    if (matches()) return;
    if (this.clickRevision === revision || state.clickIntentL == null || state.clickIntentR == null) {
      this.clearClickState();
      throw Object.assign(new Error("SLX click settings sent without confirmation."), { name: "FinalmouseClickUnconfirmed" });
    }
    throw Object.assign(new Error("The SLX reported different click settings."), { name: "FinalmouseClickMismatch" });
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
    await this.prepareButtonWrite(true);
    const state = this.telemetry;
    const steps = [state.tmrThrL, state.tmrThrR];
    if (steps.some((step) => step == null || step > 40)) {
      throw new Error("SLX actuation readings are incomplete. Refresh the mouse first.");
    }
    if (steps.every((step) => step === 0)) {
      throw new Error("Neither mouse button is calibrated, so the actuation cannot be changed.");
    }
    const thrL = state.tmrThrL === 0 || finalmouseUltraclickActive(state.clickModeL, state.clickIntentL)
      ? null : finalmouseActuationMmToSteps(actuationMmL);
    const thrR = state.tmrThrR === 0 || finalmouseUltraclickActive(state.clickModeR, state.clickIntentR)
      ? null : finalmouseActuationMmToSteps(actuationMmR);
    const hystL = state.tmrThrL === 0 && rtUmL === 0 ? null : rtUmL;
    const hystR = state.tmrThrR === 0 && rtUmR === 0 ? null : rtUmR;
    await this.write(
      this.txReport,
      FINALMOUSE_COMMAND.tmrActuation,
      encodeFinalmouseTmrActuation(thrR, thrL, hystR, hystL, relUmR, relUmL),
    );
  }

  /** Starlight X calibrated most-sensitive-point reference in µm. */
  async setTmrMsp(mspUmL: number, mspUmR: number): Promise<void> {
    this.requireSlx("TMR calibration reference");
    await this.write(this.txReport, FINALMOUSE_COMMAND.tmrMsp, encodeFinalmouseTmrMsp(mspUmR, mspUmL));
  }

  /** Starlight X active profile (0-based index into the profile roster). */
  async setActiveProfile(index: number): Promise<number> {
    this.requireSlx("Profiles");
    const count = this.telemetry.profileCount ?? FINALMOUSE_PROFILE.maxCount;
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new Error(`Finalmouse profile index must be 0-${count - 1}.`);
    }
    await this.write(this.txReport, FINALMOUSE_COMMAND.profile, new Uint8Array([index]));
    this.invalidateSlxButtons();
    delete this.telemetry.profileActive;
    this.switchedProfile = index;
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
  }

  /** Starlight X indicator colour triple. */
  async setIndicatorColor(r: number, g: number, b: number): Promise<void> {
    this.requireSlx("Indicator colour");
    await this.write(this.txReport, FINALMOUSE_COMMAND.indicatorColor, encodeFinalmouseIndicatorColor(r, g, b));
  }

  /** Starlight X LED brightness byte. */
  async setLedBrightness(brightness: number): Promise<number> {
    this.requireSlx("LED brightness");
    if (!Number.isInteger(brightness) || brightness < 0 || brightness > 0xff) {
      throw new Error("Finalmouse LED brightness must be 0-255.");
    }
    await this.write(this.txReport, FINALMOUSE_COMMAND.ledBrightness, new Uint8Array([brightness]));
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
    await this.send(reportId, command, payload);
  }

  private async send(reportId: number, command: number, payload: Uint8Array = new Uint8Array(0)): Promise<void> {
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
