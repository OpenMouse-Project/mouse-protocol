import type { MouseStatus } from "../mouse-types.ts";
import {
  DARMOSHARK_ANGLE_MAX,
  DARMOSHARK_ANGLE_MIN,
  DARMOSHARK_BUTTON_ACTIONS,
  DARMOSHARK_BUTTONS,
  DARMOSHARK_COMMAND,
  DARMOSHARK_DEBOUNCE_MAX_MS,
  DARMOSHARK_DEFAULT_DPI_STAGES,
  DARMOSHARK_DEFAULT_MAX_DPI,
  DARMOSHARK_DPI_MIN,
  DARMOSHARK_DPI_STAGE_COUNT,
  DARMOSHARK_DPI_STEP,
  DARMOSHARK_LOD_BY_LEVEL,
  DARMOSHARK_MOUSE_BY_PID,
  DARMOSHARK_POLLING_RATES,
  DARMOSHARK_POWER_MODES,
  DARMOSHARK_PRODUCT_IDS,
  DARMOSHARK_PROFILE_COUNT,
  DARMOSHARK_RECEIVER_BY_PID,
  DARMOSHARK_REPORT_ID,
  DARMOSHARK_ROUTE_BIT,
  DARMOSHARK_SLEEP_MAX_MINUTES,
  DARMOSHARK_SLEEP_MINUTES,
  DARMOSHARK_USAGE,
  DARMOSHARK_USAGE_PAGE,
  DARMOSHARK_VENDOR_ID,
  type DarmosharkCommandHeader,
  type DarmosharkLiftOffLevel,
  type DarmosharkPollingRate,
  type DarmosharkPowerMode,
  type DarmosharkSensorSettings,
  type DarmosharkStatusReply,
  type DarmosharkSystemSettings,
  darmosharkBuildCommand,
  darmosharkButtonLabel,
  darmosharkDecodeButtonReply,
  darmosharkDecodeSensor,
  darmosharkDecodeStatus,
  darmosharkDecodeSystem,
  darmosharkDecodeVersion,
  darmosharkEncodeButtonRead,
  darmosharkEncodeButtonWrite,
  darmosharkEncodeProfileSwitch,
  darmosharkEncodeSave,
  darmosharkEncodeSensor,
  darmosharkEncodeSystem,
} from "@openmouse/protocol/darmoshark";

const QUERY_TIMEOUT_MS = 1000;
const RECEIVER_RESENDS = 3;

type LiftOff = NonNullable<MouseStatus["liftOffDistance"]>;
type SensorToggle = "angleSnapping" | "rippleControl" | "motionSync";

export class DarmosharkHidClient {
  readonly device: HIDDevice;
  private readonly receiver: boolean;
  private readonly receiverName: string;
  private listening = false;
  private name: string | null = null;
  private maxDpi: number;
  private maxPollingRateCount: number = DARMOSHARK_POLLING_RATES.length;
  private pairedMousePid: number | null = null;
  private mouseFirmware: string | null = null;
  private receiverFirmware: string | null = null;
  private waiter: {
    routed: boolean;
    match: (bytes: Uint8Array) => boolean;
    resolve: (bytes: Uint8Array) => void;
    reject: (reason: Error) => void;
  } | null = null;

  private readonly onInputReport = (event: HIDInputReportEvent): void => {
    if (!this.waiter) return;
    const bytes = new Uint8Array(
      event.data.buffer.slice(
        event.data.byteOffset,
        event.data.byteOffset + event.data.byteLength,
      ),
    );
    if (this.waiter.match(bytes)) {
      const active = this.waiter;
      this.waiter = null;
      active.resolve(bytes);
      return;
    }
    // When the paired mouse is asleep, the 8KPL Receiver immediately answers
    // routed commands with `01 00 87 03 00 ...` instead of forwarding them.
    if (
      this.receiver
      && this.waiter.routed
      && bytes[0] === 0x01
      && bytes[2] === 0x87
      && bytes[3] === 0x03
      && bytes[4] === 0x00
    ) {
      const active = this.waiter;
      this.waiter = null;
      active.reject(new Error(`The ${this.label} is asleep behind its receiver. Wake the mouse and try again.`));
    }
  };

  constructor(device: HIDDevice) {
    this.device = device;
    const receiverDef = DARMOSHARK_RECEIVER_BY_PID.get(device.productId);
    this.receiver = receiverDef !== undefined;
    this.receiverName = receiverDef?.name ?? "Darmoshark 8K Receiver";
    const mouseDef = DARMOSHARK_MOUSE_BY_PID.get(device.productId);
    this.maxDpi = mouseDef?.maxDpi ?? DARMOSHARK_DEFAULT_MAX_DPI;
    if (mouseDef) {
      this.name = mouseDef.name;
    }
  }

  static isSupported(device: HIDDevice): boolean {
    return (
      device.vendorId === DARMOSHARK_VENDOR_ID
      && DARMOSHARK_PRODUCT_IDS.includes(device.productId)
      && device.collections.some(
        (collection) =>
          collection.usagePage === DARMOSHARK_USAGE_PAGE
          && collection.usage === DARMOSHARK_USAGE,
      )
    );
  }

  async open(): Promise<void> {
    if (!this.device.opened) {
      await this.device.open();
    }
    if (!this.listening) {
      this.device.addEventListener("inputreport", this.onInputReport);
      this.listening = true;
    }
  }

  async close(): Promise<void> {
    if (this.listening) {
      this.device.removeEventListener("inputreport", this.onInputReport);
      this.listening = false;
    }
    this.waiter?.reject(new Error(`The ${this.label} was closed.`));
    this.waiter = null;
    if (this.device.opened) {
      await this.device.close();
    }
  }

  getDpiOptions(): number[] {
    return Array.from(
      { length: (this.maxDpi - DARMOSHARK_DPI_MIN) / DARMOSHARK_DPI_STEP + 1 },
      (_, index) => DARMOSHARK_DPI_MIN + index * DARMOSHARK_DPI_STEP,
    );
  }

  getDebounceOptions(): number[] {
    return Array.from({ length: DARMOSHARK_DEBOUNCE_MAX_MS + 1 }, (_, ms) => ms);
  }

  getSleepOptions(): number[] {
    return DARMOSHARK_SLEEP_MINUTES.map((minutes) => minutes * 60);
  }

  async readStatus(): Promise<MouseStatus> {
    await this.open();
    let status: DarmosharkStatusReply;
    try {
      status = await this.readHandshake();
    } catch {
      return this.unreachableStatus(this.label);
    }

    if (this.receiver) {
      await this.readReceiverVersion().catch(() => null);
      if (!status.online) {
        return this.unreachableStatus(this.label);
      }
    }

    let sensor: DarmosharkSensorSettings;
    let system: DarmosharkSystemSettings;
    try {
      await this.readMouseVersion().catch(() => null);
      sensor = await this.readSensor();
      system = await this.readSystem();
    } catch {
      return this.unreachableStatus(this.label);
    }

    const buttons = await this.readButtons().catch(() => null);
    const liftOffDistance = (
      Object.keys(DARMOSHARK_LOD_BY_LEVEL) as DarmosharkLiftOffLevel[]
    ).find((level) => DARMOSHARK_LOD_BY_LEVEL[level] === sensor.lodCode) ?? null;

    const firmware: string[] = [];
    if (this.mouseFirmware) firmware.push(this.mouseFirmware);
    if (this.receiver && this.receiverFirmware) {
      firmware.push(`Receiver ${this.receiverFirmware}`);
    }

    const name = this.label;
    return {
      brand: "Darmoshark",
      name,
      ui: {
        family: "darmoshark",
        defaultDisplayName: name,
        hideUnsupportedPollingRates: true,
        forceShowBattery: true,
        angleTuningRange: { min: DARMOSHARK_ANGLE_MIN, max: DARMOSHARK_ANGLE_MAX },
        dpiStageEditor: {
          maxStages: DARMOSHARK_DPI_STAGE_COUNT,
          countEditable: true,
          minDpi: DARMOSHARK_DPI_MIN,
          maxDpi: this.maxDpi,
          stepDpi: DARMOSHARK_DPI_STEP,
        },
      },
      batteryPercent: status.batteryPercent <= 100 ? status.batteryPercent : null,
      batteryState:
        status.chargeState === 2
          ? "Full"
          : status.chargeState === 1
            ? "Charging"
            : "Discharging",
      dpi: sensor.stages[sensor.activeStage]?.[0] ?? 800,
      dpiStages: sensor.stages.slice(0, sensor.stageCount).map(([x]) => x),
      activeDpiStage: sensor.activeStage,
      pollingRateHz: system.pollingRateHz,
      supportedPollingRates: DARMOSHARK_POLLING_RATES.slice(0, this.maxPollingRateCount),
      activeProfile: status.profileIndex + 1,
      profileCount: DARMOSHARK_PROFILE_COUNT,
      connectionType: this.receiver ? "Wireless" : "Wired",
      connectionDetail: this.receiver ? `2.4 GHz (${this.receiverName})` : "Wired USB",
      liftOffDistance,
      supportedLiftOffDistances: Object.keys(DARMOSHARK_LOD_BY_LEVEL) as LiftOff[],
      motionSync: sensor.motionSync,
      angleSnapping: sensor.angleSnapping,
      rippleControl: sensor.rippleControl,
      powerMode: sensor.powerMode,
      powerModes: [...DARMOSHARK_POWER_MODES],
      angleTuning: sensor.angleTuning,
      debounceMs: system.debounceMs,
      sleepTimeout: system.sleepSeconds > 0 ? system.sleepSeconds : null,
      ...(buttons
        ? {
            buttonMappings: Object.fromEntries(
              DARMOSHARK_BUTTONS.map(({ name: buttonName, index }) => [
                buttonName,
                darmosharkButtonLabel(buttons.get(index) ?? [0, 0, 0, 0]),
              ]),
            ),
            buttonOptions: DARMOSHARK_BUTTON_ACTIONS.map(([label]) => label),
          }
        : {}),
      firmware,
    };
  }

  async setDpi(dpi: number): Promise<number> {
    await this.ensureIdentified();
    this.requireDpi(dpi);
    const sensor = await this.readSensor();
    return this.writeStageValue(sensor, sensor.activeStage, dpi);
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    await this.ensureIdentified();
    this.requireDpi(dpi);
    const sensor = await this.readSensor();
    this.requireStage(stage, sensor.stageCount);
    return this.writeStageValue(sensor, stage, dpi);
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    await this.ensureIdentified();
    const sensor = await this.readSensor();
    this.requireStage(stage, sensor.stageCount);
    const confirmed = (await this.writeSensor({ ...sensor, activeStage: stage })).activeStage;
    if (confirmed !== stage) {
      throw new Error(`The ${this.label} kept DPI stage ${confirmed + 1}.`);
    }
    return confirmed;
  }

  async setDpiStageCount(count: number): Promise<number> {
    await this.ensureIdentified();
    if (!Number.isInteger(count) || count < 1 || count > DARMOSHARK_DPI_STAGE_COUNT) {
      throw new Error(`The ${this.label} holds between 1 and ${DARMOSHARK_DPI_STAGE_COUNT} DPI stages.`);
    }
    const sensor = await this.readSensor();
    const activeStage = Math.min(sensor.activeStage, count - 1);
    // Disabled stages on factory M5 V2 hardware store 0 DPI; seed newly enabled slots.
    const stages = sensor.stages.map((pair, index): [number, number] => {
      if (index < count && pair[0] < DARMOSHARK_DPI_MIN) {
        const fallback = DARMOSHARK_DEFAULT_DPI_STAGES[index] ?? 1600;
        return [fallback, fallback];
      }
      return pair;
    });
    const confirmed = (await this.writeSensor({ ...sensor, stages, stageCount: count, activeStage })).stageCount;
    if (confirmed !== count) {
      throw new Error(`The ${this.label} kept ${confirmed} DPI stages instead of ${count}.`);
    }
    return confirmed;
  }

  async setPollingRate(rateHz: number): Promise<number> {
    await this.ensureIdentified();
    const allowed = DARMOSHARK_POLLING_RATES.slice(0, this.maxPollingRateCount);
    if (!allowed.includes(rateHz as DarmosharkPollingRate)) {
      throw new Error(`The ${this.label} does not support ${rateHz} Hz.`);
    }
    const system = await this.readSystem();
    const confirmed = (
      await this.writeSystem({ ...system, pollingRateHz: rateHz as DarmosharkPollingRate })
    ).pollingRateHz;
    if (confirmed !== rateHz) {
      throw new Error(`The ${this.label} kept ${confirmed} Hz instead of ${rateHz} Hz.`);
    }
    return confirmed;
  }

  async setLiftOffDistance(lod: LiftOff): Promise<LiftOff> {
    await this.ensureIdentified();
    const lodCode = DARMOSHARK_LOD_BY_LEVEL[lod as DarmosharkLiftOffLevel];
    if (lodCode === undefined) {
      throw new Error(`The ${this.label} has no ${lod} lift-off distance.`);
    }
    const sensor = await this.readSensor();
    const confirmed = (await this.writeSensor({ ...sensor, lodCode })).lodCode;
    if (confirmed !== lodCode) {
      throw new Error(`The ${this.label} kept lift-off code ${confirmed}.`);
    }
    return lod;
  }

  async setMotionSync(enabled: boolean): Promise<boolean> {
    return this.writeSensorToggle("motionSync", enabled);
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    return this.writeSensorToggle("angleSnapping", enabled);
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    return this.writeSensorToggle("rippleControl", enabled);
  }

  async setPowerMode(mode: string): Promise<DarmosharkPowerMode> {
    await this.ensureIdentified();
    if (!(DARMOSHARK_POWER_MODES as readonly string[]).includes(mode)) {
      throw new Error(`The ${this.label} has no "${mode}" mode.`);
    }
    const target = mode as DarmosharkPowerMode;
    const sensor = await this.readSensor();
    const confirmed = (await this.writeSensor({ ...sensor, powerMode: target })).powerMode;
    if (confirmed !== target) {
      if (target === "Off") {
        throw new Error(
          `The ${this.label} kept ${confirmed} (Esports Mode stays active when polling rate exceeds 2000 Hz).`,
        );
      }
      throw new Error(`The ${this.label} kept ${confirmed} instead of ${target}.`);
    }
    return confirmed;
  }

  async setAngleTuning(degrees: number): Promise<number> {
    await this.ensureIdentified();
    if (!Number.isInteger(degrees) || degrees < DARMOSHARK_ANGLE_MIN || degrees > DARMOSHARK_ANGLE_MAX) {
      throw new Error(
        `The ${this.label} angle must be a whole number between ${DARMOSHARK_ANGLE_MIN} and ${DARMOSHARK_ANGLE_MAX} degrees.`,
      );
    }
    const sensor = await this.readSensor();
    const confirmed = (await this.writeSensor({ ...sensor, angleTuning: degrees })).angleTuning;
    if (confirmed !== degrees) {
      throw new Error(`The ${this.label} kept a ${confirmed}° sensor angle instead of ${degrees}°.`);
    }
    return confirmed;
  }

  async setDebounceTime(debounceMs: number): Promise<number> {
    await this.ensureIdentified();
    if (!Number.isInteger(debounceMs) || debounceMs < 0 || debounceMs > DARMOSHARK_DEBOUNCE_MAX_MS) {
      throw new Error(`The ${this.label} debounce must be between 0 and ${DARMOSHARK_DEBOUNCE_MAX_MS} ms.`);
    }
    const system = await this.readSystem();
    const confirmed = (await this.writeSystem({ ...system, debounceMs })).debounceMs;
    if (confirmed !== debounceMs) {
      throw new Error(`The ${this.label} kept ${confirmed} ms debounce instead of ${debounceMs} ms.`);
    }
    return confirmed;
  }

  /** Darmoshark Launcher writes the same timeout (in seconds) to 2.4 GHz and Bluetooth sleep fields. */
  async setSleepTimeout(seconds: number): Promise<number> {
    await this.ensureIdentified();
    const minutes = seconds / 60;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > DARMOSHARK_SLEEP_MAX_MINUTES) {
      throw new Error(`The ${this.label} sleeps after 1 to ${DARMOSHARK_SLEEP_MAX_MINUTES} whole minutes.`);
    }
    const system = await this.readSystem();
    const confirmed = (
      await this.writeSystem({ ...system, sleepSeconds: seconds, bleSleepSeconds: seconds })
    ).sleepSeconds;
    if (confirmed !== seconds) {
      throw new Error(`The ${this.label} kept a ${confirmed} s sleep timeout instead of ${seconds} s.`);
    }
    return confirmed;
  }

  /** Switches the active onboard profile (1-based: 1..5). */
  async setProfile(profile: number): Promise<number> {
    await this.ensureIdentified();
    if (!Number.isInteger(profile) || profile < 1 || profile > DARMOSHARK_PROFILE_COUNT) {
      throw new Error(`The ${this.label} profile must be between 1 and ${DARMOSHARK_PROFILE_COUNT}.`);
    }
    const target = profile - 1;
    const routed = this.receiver;
    await this.send(
      darmosharkEncodeProfileSwitch(target, routed),
      replyMatcher(DARMOSHARK_COMMAND.switchProfile),
      routed,
    );
    await this.save();
    let current = -1;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const power = await this.readRoutedPower();
      current = power.profileIndex;
      if (current === target) return profile;
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    throw new Error(`The ${this.label} stayed on profile ${current + 1}.`);
  }

  async setButtonMapping(button: string, action: string): Promise<void> {
    await this.ensureIdentified();
    const slot = DARMOSHARK_BUTTONS.find((entry) => entry.name === button);
    if (!slot) {
      throw new Error(`The ${this.label} has no "${button}" button.`);
    }
    const code = DARMOSHARK_BUTTON_ACTIONS.find(([label]) => label === action)?.[1];
    if (!code) {
      throw new Error(`Unknown button action "${action}".`);
    }
    const buttons = await this.readButtons();
    const existing = buttons.get(slot.index);
    if (existing && darmosharkButtonLabel(existing) === action) return;
    buttons.set(slot.index, [...code]);
    const hasLeftClick = DARMOSHARK_BUTTONS.some(
      ({ index }) => darmosharkButtonLabel(buttons.get(index) ?? [0, 0, 0, 0]) === "Left Click",
    );
    if (!hasLeftClick) {
      throw new Error("Keep at least one button as Left Click.");
    }
    const routed = this.receiver;
    await this.send(
      darmosharkEncodeButtonWrite(slot.index, code, routed),
      replyMatcher(DARMOSHARK_COMMAND.writeButton),
      routed,
    );
    await this.save();
    const confirmedCode = await this.readSingleButton(slot.index);
    const confirmed = darmosharkButtonLabel(confirmedCode);
    if (confirmed !== action) {
      throw new Error(`The ${this.label} kept ${confirmed} on ${button} instead of ${action}.`);
    }
  }

  private get label(): string {
    return this.name ?? "Darmoshark mouse";
  }

  private unreachableStatus(name: string): MouseStatus {
    const firmware: string[] = [];
    if (this.mouseFirmware) firmware.push(this.mouseFirmware);
    if (this.receiver && this.receiverFirmware) {
      firmware.push(`Receiver ${this.receiverFirmware}`);
    }
    return {
      brand: "Darmoshark",
      name,
      ui: {
        family: "darmoshark",
        defaultDisplayName: name,
        settingsReady: false,
        statusNote: this.receiver
          ? "The mouse did not answer through the receiver. Wake it and reconnect."
          : "The mouse did not answer its settings reads. Reconnect it and try again.",
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      connectionType: this.receiver ? "Wireless" : "Wired",
      connectionDetail: this.receiver ? `2.4 GHz (${this.receiverName})` : "Wired USB",
      liftOffDistance: null,
      firmware,
    };
  }

  private async ensureIdentified(): Promise<void> {
    await this.open();
    if (!this.name) {
      await this.readHandshake();
    }
  }

  private async readHandshake(): Promise<DarmosharkStatusReply> {
    await this.open();
    const reply = await this.send(
      darmosharkBuildCommand(DARMOSHARK_COMMAND.status, [], false),
      (bytes) =>
        (bytes[0] === 0x01 && bytes[3] === 0x01)
        || (bytes[0] === 0x01 && bytes[2] === 0x87 && bytes[3] === 0x03),
      false,
    );
    const status = darmosharkDecodeStatus(reply);
    if (status.pairedVendorId !== DARMOSHARK_VENDOR_ID) {
      throw new Error("This Darmoshark device did not report a dms_v2 mouse identity.");
    }
    const mousePid = this.receiver ? status.pairedProductId : this.device.productId;
    if (this.pairedMousePid !== null && this.pairedMousePid !== mousePid) {
      this.mouseFirmware = null;
    }
    this.pairedMousePid = mousePid;
    const mouseDef = DARMOSHARK_MOUSE_BY_PID.get(mousePid);
    this.name = mouseDef?.name ?? (this.device.productName || "Darmoshark mouse");
    this.maxDpi = mouseDef?.maxDpi ?? DARMOSHARK_DEFAULT_MAX_DPI;
    this.maxPollingRateCount = status.maxPollingRateCount;
    return status;
  }

  private async readRoutedPower(): Promise<DarmosharkStatusReply> {
    const routed = this.receiver;
    const reply = await this.send(
      darmosharkBuildCommand(DARMOSHARK_COMMAND.status, [], routed),
      replyMatcher(DARMOSHARK_COMMAND.status),
      routed,
    );
    return darmosharkDecodeStatus(reply);
  }

  private async readReceiverVersion(): Promise<string> {
    if (this.receiverFirmware) return this.receiverFirmware;
    const reply = await this.send(
      darmosharkBuildCommand(DARMOSHARK_COMMAND.version, [], false),
      (bytes) => bytes[0] === 0x00 && bytes[3] === 0x00,
      false,
    );
    this.receiverFirmware = darmosharkDecodeVersion(reply).firmware;
    return this.receiverFirmware;
  }

  private async readMouseVersion(): Promise<string> {
    if (this.mouseFirmware) return this.mouseFirmware;
    const routed = this.receiver;
    const reply = await this.send(
      darmosharkBuildCommand(DARMOSHARK_COMMAND.version, [], routed),
      replyMatcher(DARMOSHARK_COMMAND.version),
      routed,
    );
    this.mouseFirmware = darmosharkDecodeVersion(reply).firmware;
    return this.mouseFirmware;
  }

  private async readSensor(): Promise<DarmosharkSensorSettings> {
    const routed = this.receiver;
    const reply = await this.send(
      darmosharkBuildCommand(DARMOSHARK_COMMAND.readSensor, [], routed),
      replyMatcher(DARMOSHARK_COMMAND.readSensor),
      routed,
    );
    return darmosharkDecodeSensor(reply);
  }

  private async writeSensor(next: DarmosharkSensorSettings): Promise<DarmosharkSensorSettings> {
    const routed = this.receiver;
    await this.send(
      darmosharkEncodeSensor(next, routed),
      replyMatcher(DARMOSHARK_COMMAND.writeSensor),
      routed,
    );
    await this.save();
    return this.readSensor();
  }

  private async writeStageValue(
    sensor: DarmosharkSensorSettings,
    stage: number,
    dpi: number,
  ): Promise<number> {
    const stages = sensor.stages.map((pair, index): [number, number] =>
      index === stage ? [dpi, dpi] : pair,
    );
    const [x, y] = (await this.writeSensor({ ...sensor, stages })).stages[stage] ?? [];
    if (x !== dpi || y !== dpi) {
      throw new Error(`The ${this.label} kept ${x} DPI on stage ${stage + 1} instead of ${dpi} DPI.`);
    }
    return dpi;
  }

  private async writeSensorToggle(flag: SensorToggle, enabled: boolean): Promise<boolean> {
    await this.ensureIdentified();
    const sensor = await this.readSensor();
    const confirmed = (await this.writeSensor({ ...sensor, [flag]: enabled }))[flag];
    if (confirmed !== enabled) {
      throw new Error(`The ${this.label} kept ${flag} ${confirmed ? "on" : "off"}.`);
    }
    return confirmed;
  }

  private async readSystem(): Promise<DarmosharkSystemSettings> {
    const routed = this.receiver;
    const reply = await this.send(
      darmosharkBuildCommand(DARMOSHARK_COMMAND.readSystem, [], routed),
      replyMatcher(DARMOSHARK_COMMAND.readSystem),
      routed,
    );
    return darmosharkDecodeSystem(reply);
  }

  private async writeSystem(next: DarmosharkSystemSettings): Promise<DarmosharkSystemSettings> {
    const routed = this.receiver;
    await this.send(
      darmosharkEncodeSystem(next, routed),
      replyMatcher(DARMOSHARK_COMMAND.writeSystem),
      routed,
    );
    await this.save();
    return this.readSystem();
  }

  private async readSingleButton(
    buttonIndex: number,
  ): Promise<[number, number, number, number]> {
    const routed = this.receiver;
    const reply = await this.send(
      darmosharkEncodeButtonRead(buttonIndex, routed),
      (bytes) =>
        ((bytes[0] ?? 0) & ~DARMOSHARK_ROUTE_BIT) === DARMOSHARK_COMMAND.readButton[0]
        && bytes[3] === DARMOSHARK_COMMAND.readButton[2]
        && bytes[4] === buttonIndex,
      routed,
    );
    return darmosharkDecodeButtonReply(reply, buttonIndex);
  }

  private async readButtons(): Promise<Map<number, [number, number, number, number]>> {
    const table = new Map<number, [number, number, number, number]>();
    for (const { index } of DARMOSHARK_BUTTONS) {
      table.set(index, await this.readSingleButton(index));
    }
    return table;
  }

  private async save(): Promise<void> {
    const routed = this.receiver;
    await this.send(
      darmosharkEncodeSave(routed),
      (bytes) => ((bytes[0] ?? 0) & ~DARMOSHARK_ROUTE_BIT) === DARMOSHARK_COMMAND.save[0],
      routed,
    );
  }

  private requireDpi(dpi: number): void {
    if (
      !Number.isInteger(dpi)
      || dpi < DARMOSHARK_DPI_MIN
      || dpi > this.maxDpi
      || dpi % DARMOSHARK_DPI_STEP !== 0
    ) {
      throw new Error(
        `The ${this.label} DPI must be a multiple of ${DARMOSHARK_DPI_STEP} between ${DARMOSHARK_DPI_MIN} and ${this.maxDpi}.`,
      );
    }
  }

  private requireStage(stage: number, stageCount: number): void {
    if (!Number.isInteger(stage) || stage < 0 || stage >= stageCount) {
      throw new Error(`DPI stage must be between 1 and ${stageCount}.`);
    }
  }

  private async send(
    packet: Uint8Array,
    match: (bytes: Uint8Array) => boolean,
    routed: boolean,
  ): Promise<Uint8Array> {
    const wire = new Uint8Array(packet);
    for (let resends = routed ? RECEIVER_RESENDS : 0; ; resends -= 1) {
      const reply = await this.exchange(wire, match, routed);
      if (reply) return reply;
      if (resends === 0) {
        throw new Error(
          routed
            ? `The ${this.label} did not answer through the receiver. Wake the mouse and try again.`
            : `The ${this.label} did not answer command 0x${packet[0]?.toString(16)}.`,
        );
      }
    }
  }

  private async exchange(
    packet: Uint8Array<ArrayBuffer>,
    match: (bytes: Uint8Array) => boolean,
    routed: boolean,
  ): Promise<Uint8Array | null> {
    if (this.waiter) {
      throw new Error(`Another ${this.label} request is already in progress.`);
    }
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const waiter = {
        routed,
        match,
        resolve: (bytes: Uint8Array) => {
          clearTimeout(timeout);
          resolve(bytes);
        },
        reject: (reason: Error) => {
          clearTimeout(timeout);
          reject(reason);
        },
      };
      const timeout = setTimeout(() => {
        if (this.waiter === waiter) {
          this.waiter = null;
        }
        resolve(null);
      }, QUERY_TIMEOUT_MS);
      this.waiter = waiter;
      this.device.sendReport(DARMOSHARK_REPORT_ID, packet).catch((error: unknown) => {
        if (this.waiter !== waiter) return;
        this.waiter = null;
        waiter.reject(
          new Error(
            `Chrome could not write the ${this.label} HID report. ${
              error instanceof Error ? error.message : String(error)
            }`,
          ),
        );
      });
    });
  }
}

function replyMatcher(header: DarmosharkCommandHeader): (bytes: Uint8Array) => boolean {
  return (bytes) =>
    ((bytes[0] ?? 0) & ~DARMOSHARK_ROUTE_BIT) === header[0] && bytes[3] === header[2];
}
