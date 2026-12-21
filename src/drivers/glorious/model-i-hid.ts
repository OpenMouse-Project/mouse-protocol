import type { MouseLighting, MouseLightingMode, MouseStatus, MouseUiHints } from "../mouse-types.js";
import {
  GLORIOUS_MODEL_I_BULK_LENGTH,
  GLORIOUS_MODEL_I_BULK_REPORT_ID,
  GLORIOUS_MODEL_I_COMMAND_LENGTH,
  GLORIOUS_MODEL_I_COMMAND_REPORT_ID,
  GLORIOUS_MODEL_I_DEBOUNCE_MS,
  GLORIOUS_MODEL_I_DPI_MAX,
  GLORIOUS_MODEL_I_DPI_MIN,
  GLORIOUS_MODEL_I_DPI_STEP,
  GLORIOUS_MODEL_I_DPI_STORED_MIN,
  GLORIOUS_MODEL_I_EFFECT_BREATHING_SINGLE,
  GLORIOUS_MODEL_I_EFFECT_GLORIOUS,
  GLORIOUS_MODEL_I_EFFECT_OFF,
  GLORIOUS_MODEL_I_EFFECT_SINGLE_COLOR,
  GLORIOUS_MODEL_I_EFFECT_WAVE,
  GLORIOUS_MODEL_I_LIGHTING_LENGTH,
  GLORIOUS_MODEL_I_LIGHTING_REGION,
  GLORIOUS_MODEL_I_MAX_DPI_STAGES,
  GLORIOUS_MODEL_I_OFFSET_DEBOUNCE_ECHO,
  GLORIOUS_MODEL_I_OFFSET_LIGHTING,
  GLORIOUS_MODEL_I_OFFSET_LIGHTING_COLOR_COUNT,
  GLORIOUS_MODEL_I_PERFORMANCE_REGION,
  GLORIOUS_MODEL_I_POLLING_RATES,
  GLORIOUS_MODEL_I_PRODUCT_ID,
  GLORIOUS_MODEL_I_PROFILE_COUNT,
  GLORIOUS_MODEL_I_STATUS_OK,
  GLORIOUS_MODEL_I_USAGE,
  GLORIOUS_MODEL_I_USAGE_PAGE,
  GLORIOUS_MODEL_I_VENDOR_ID,
  GLORIOUS_MODEL_I_LOD_MM,
  decodeGloriousModelIActiveProfile,
  decodeGloriousModelIProfile,
  encodeGloriousModelIActivateProfile,
  encodeGloriousModelIActiveProfileRequest,
  encodeGloriousModelILighting,
  encodeGloriousModelIPerformance,
  encodeGloriousModelIProfileRead,
  gloriousModelIBodyDifferences,
  gloriousModelICheckReply,
  gloriousModelIIsBlankProfile,
  gloriousModelIIsBusy,
  gloriousModelILightingStorage,
  gloriousModelIPerformanceOf,
  gloriousModelIPollingWire,
  gloriousModelIWithPerformance,
  GloriousModelIProtocolError,
  type GloriousModelILighting,
  type GloriousModelIPerformance,
  type GloriousModelIProfile,
  type GloriousModelIRgb,
} from "../../glorious-model-i/index.ts";

/** The firmware needs a moment between SET_REPORT and the GET_REPORT that reads its answer. */
const ANSWER_DELAY_MS = 80;
/** A busy answer (status 3 / 4) is read again after this, a few times; the request is never resent. */
const BUSY_RETRY_MS = 50;
const BUSY_ATTEMPTS = 4;
/** A read whose answer does not fit the request is asked again after these pauses; reads change nothing. */
const STALE_READ_RETRY_MS = [100, 250, 500];
/** A read-back that differs from the expected profile is taken again after these pauses before failing. */
const VERIFY_RETRY_MS = [300, 1000];
/**
 * How many times one write may be sent. On a physical Model I about one write
 * in thirty is acknowledged but leaves the mouse answering every profile read
 * with the region that write covers (performance or lighting) as zeros;
 * waiting and reading again does not end it, sending the same write again does. A write answered with a
 * status other than 1 (0x07 was seen) that left the profile unchanged is also
 * sent again. Every write sets absolute values, so a repeat cannot compound.
 */
const WRITE_ATTEMPTS = 3;
const RESEND_PAUSE_MS = 500;

const NAME = "Glorious Model I";

type LiftOff = NonNullable<MouseStatus["liftOffDistance"]>;
/** The Model I offers 1 mm and 2 mm. */
const LIFT_OFF: ReadonlyArray<readonly [LiftOff, number]> = [
  ["Low", 1],
  ["Medium", 2],
];

const MODE_FOR_EFFECT: ReadonlyArray<readonly [MouseLightingMode, number]> = [
  ["Off", GLORIOUS_MODEL_I_EFFECT_OFF],
  ["Static", GLORIOUS_MODEL_I_EFFECT_SINGLE_COLOR],
  ["Breathing single", GLORIOUS_MODEL_I_EFFECT_BREATHING_SINGLE],
  ["Cycling", GLORIOUS_MODEL_I_EFFECT_GLORIOUS],
  ["Wave", GLORIOUS_MODEL_I_EFFECT_WAVE],
];
const COLOR_MODES: readonly MouseLightingMode[] = ["Static", "Breathing single"];
const SPEED_MODES: readonly MouseLightingMode[] = ["Breathing single", "Cycling", "Wave"];
const LEVELS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;
/** CORE's Model I default for both brightness and speed. */
const DEFAULT_LEVEL = 60;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function toHex({ r, g, b }: GloriousModelIRgb): string {
  return `#${[r, g, b].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function parseColor(color: string): GloriousModelIRgb {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) throw new Error(`Colour "${color}" is not #rrggbb.`);
  return { r: parseInt(match[1]!, 16), g: parseInt(match[2]!, 16), b: parseInt(match[3]!, 16) };
}

function withValue(levels: readonly number[], value: number): number[] {
  return [...new Set([...levels, value])].sort((left, right) => left - right);
}

function hasConfigCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some((collection) =>
    (collection.usagePage === GLORIOUS_MODEL_I_USAGE_PAGE
      && collection.usage === GLORIOUS_MODEL_I_USAGE
      && (collection.featureReports ?? []).some((report) => report.reportId === GLORIOUS_MODEL_I_COMMAND_REPORT_ID)
      && (collection.featureReports ?? []).some((report) => report.reportId === GLORIOUS_MODEL_I_BULK_REPORT_ID))
    || hasConfigCollection(collection.children ?? []));
}

/**
 * Original wired Glorious Model I (`22d4:1503`), over the protocol in
 * `@openmouse/protocol/glorious-model-i`.
 *
 * Every change goes to the onboard profile the mouse is running. A write
 * reads that profile first, sends one vendor command (again, when the mouse
 * shows it did not take; see WRITE_ATTEMPTS), then reads the whole profile
 * again and refuses to report success unless the intended bytes changed and
 * nothing else did.
 */
export class GloriousModelIHidClient {
  readonly pollIntervalMs = 0;
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === GLORIOUS_MODEL_I_VENDOR_ID
      && device.productId === GLORIOUS_MODEL_I_PRODUCT_ID
      && hasConfigCollection(device.collections);
  }

  displayName(): string {
    return NAME;
  }

  getSupportedPollingRates(): number[] {
    return GLORIOUS_MODEL_I_POLLING_RATES.map(([hertz]) => hertz).sort((left, right) => left - right);
  }

  getDebounceOptions(): number[] {
    return [...GLORIOUS_MODEL_I_DEBOUNCE_MS];
  }

  getDpiOptions(): number[] {
    const options: number[] = [];
    for (let dpi = GLORIOUS_MODEL_I_DPI_MIN; dpi <= GLORIOUS_MODEL_I_DPI_MAX; dpi += GLORIOUS_MODEL_I_DPI_STEP) options.push(dpi);
    return options;
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close();
  }

  /**
   * Reads the active profile. A device that cannot be opened still fails; a
   * profile that cannot be read or is in an unknown layout gives an
   * identity-only status with controls off, so the next refresh can retry.
   */
  async readStatus(): Promise<MouseStatus> {
    return await this.run(async () => {
      await this.open();
      let state: { profile: GloriousModelIProfile };
      try {
        state = await this.readActive();
      } catch (error) {
        return this.unavailableStatus(error);
      }
      return this.status(state.profile);
    });
  }

  async setProfile(profile: number): Promise<number> {
    const frame = encodeGloriousModelIActivateProfile(profile);
    await this.run(async () => {
      await this.open();
      for (let attempt = 0; ; attempt++) {
        await this.send(frame);
        const status = await this.answerStatus(GLORIOUS_MODEL_I_COMMAND_REPORT_ID, GLORIOUS_MODEL_I_COMMAND_LENGTH);
        if (await this.readActiveProfile() === profile) return;
        if (status !== GLORIOUS_MODEL_I_STATUS_OK && attempt === 0) {
          await sleep(RESEND_PAUSE_MS);
          continue;
        }
        throw new Error(status === GLORIOUS_MODEL_I_STATUS_OK
          ? `The ${NAME} acknowledged the profile change but is still on another profile.`
          : `The ${NAME} refused the profile change (status 0x${status.toString(16)}).`);
      }
    });
    return profile;
  }

  async setPollingRate(pollingRateHz: number): Promise<number> {
    gloriousModelIPollingWire(pollingRateHz);
    await this.writePerformance((table) => ({ ...table, pollingHz: pollingRateHz }));
    return pollingRateHz;
  }

  async setDebounceTime(milliseconds: number): Promise<number> {
    if (!GLORIOUS_MODEL_I_DEBOUNCE_MS.includes(milliseconds)) {
      throw new Error(`${NAME} debounce must be an even number of milliseconds 0-16.`);
    }
    await this.writePerformance((table) => ({ ...table, debounceMs: milliseconds }));
    return milliseconds;
  }

  async setLiftOffDistance(value: LiftOff): Promise<LiftOff> {
    const millimetres = LIFT_OFF.find(([name]) => name === value)?.[1];
    if (millimetres === undefined || !GLORIOUS_MODEL_I_LOD_MM.includes(millimetres)) {
      throw new Error(`The ${NAME} offers 1 mm (Low) and 2 mm (Medium) lift-off.`);
    }
    await this.writePerformance((table) => ({ ...table, lodMm: millimetres }));
    return value;
  }

  /** Changes the active stage's DPI, both axes. */
  async setDpi(dpi: number): Promise<number> {
    this.assertDpi(dpi);
    await this.writePerformance((table) => {
      table.stages[table.activeStage] = { ...table.stages[table.activeStage]!, x: dpi, y: dpi };
      return table;
    });
    return dpi;
  }

  /** Sets one stage's DPI (0-based), both axes. */
  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    this.assertDpi(dpi);
    await this.writePerformance((table) => {
      this.assertStage(stage, table.stages.length);
      table.stages[stage] = { ...table.stages[stage]!, x: dpi, y: dpi };
      return table;
    });
    return dpi;
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    await this.writePerformance((table) => {
      this.assertStage(stage, table.stages.length);
      return { ...table, activeStage: stage };
    }, { activeUnknownOk: true });
    return stage;
  }

  /**
   * Enables 1-6 stages. A stage coming back keeps the DPI and colour its slot
   * still holds when that DPI is valid, and otherwise doubles the previous
   * stage's DPI. The active stage moves down when its slot is disabled.
   */
  async setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > GLORIOUS_MODEL_I_MAX_DPI_STAGES) {
      throw new Error(`The ${NAME} has 1 to ${GLORIOUS_MODEL_I_MAX_DPI_STAGES} DPI stages.`);
    }
    await this.writePerformance((table, profile, report) => {
      const stages = table.stages.slice(0, count);
      const valid = (value: number) => value >= GLORIOUS_MODEL_I_DPI_STORED_MIN && value <= GLORIOUS_MODEL_I_DPI_MAX;
      for (let index = stages.length; index < count; index++) {
        const slot = profile.slots[index]!;
        const previous = stages[index - 1]!.x;
        const fallback = Math.min(previous * 2, GLORIOUS_MODEL_I_DPI_MAX);
        const offset = 48 + index * 3;
        stages.push({
          x: valid(slot.x) ? slot.x : fallback,
          y: valid(slot.y) ? slot.y : fallback,
          color: { r: report[offset]!, g: report[offset + 1]!, b: report[offset + 2]! },
        });
      }
      return { ...table, stages, activeStage: Math.min(table.activeStage, count - 1) };
    });
    return count;
  }

  async setDpiStageColor(stage: number, color: string): Promise<string> {
    const rgb = parseColor(color);
    await this.writePerformance((table) => {
      this.assertStage(stage, table.stages.length);
      table.stages[stage] = { ...table.stages[stage]!, color: rgb };
      return table;
    });
    return toHex(rgb);
  }

  /**
   * Selects an effect. A colour, brightness or speed left unset keeps what the
   * mouse stores; all thirteen colour slots, the LED sleep timer and the
   * colour count are carried over from the stored profile.
   */
  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    const effect = MODE_FOR_EFFECT.find(([mode]) => mode === lighting.mode)?.[1];
    if (effect === undefined) throw new Error(`The ${NAME} has no "${lighting.mode}" lighting effect here.`);
    for (const [name, value] of [["brightness", lighting.brightness], ["speed", lighting.speed]] as const) {
      if (value != null && (!Number.isInteger(value) || value < 0 || value > 100)) {
        throw new Error(`Model I lighting ${name} must be 0-100, got ${value}.`);
      }
    }
    const color = lighting.color == null ? null : parseColor(lighting.color);
    return this.run(async () => {
      await this.open();
      const { number, report, profile } = await this.readActive();
      if (!profile.lighting) throw new Error(`The ${NAME}'s stored lighting is in a layout OpenMouse does not know, so it is left alone.`);
      const next: GloriousModelILighting = {
        ...profile.lighting,
        colors: profile.lighting.colors.map((slot) => ({ ...slot })),
        effect,
      };
      if (color && COLOR_MODES.includes(lighting.mode!)) next.colors[0] = color;
      if (lighting.brightness != null) next.brightness = lighting.brightness;
      else if (next.brightness === 0 && effect !== GLORIOUS_MODEL_I_EFFECT_OFF) next.brightness = DEFAULT_LEVEL;
      if (lighting.speed != null) next.speed = lighting.speed;
      else if (next.speed === 0 && SPEED_MODES.includes(lighting.mode!)) next.speed = DEFAULT_LEVEL;
      const expected = report.slice();
      expected.set(gloriousModelILightingStorage(next), GLORIOUS_MODEL_I_OFFSET_LIGHTING);
      const frame = encodeGloriousModelILighting(number, next);
      // The firmware stored 0 here for every effect tried, whatever count was sent.
      const count = GLORIOUS_MODEL_I_OFFSET_LIGHTING_COLOR_COUNT;
      await this.write(frame, number, report, expected, GLORIOUS_MODEL_I_LIGHTING_REGION, new Map([[count, [report[count]!, 0, frame[60]!]]]));
      // Callers such as OpenMouse Desktop pass the result on, so return what is now stored.
      return this.lighting({ ...profile, lighting: next })!;
    });
  }

  private status(profile: GloriousModelIProfile): MouseStatus {
    const stages = profile.stages.map((stage) => stage.x);
    const active = profile.activeStage;
    const lodName = LIFT_OFF.find(([, mm]) => mm === profile.lodMm)?.[0] ?? null;
    const lighting = this.lighting(profile);
    return {
      brand: "Glorious",
      name: NAME,
      ui: this.uiHints(profile),
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: stages[active ?? 0] ?? 0,
      dpiStages: stages,
      dpiStageColors: profile.stages.map((stage) => toHex(stage.color)),
      ...(active !== null ? { activeDpiStage: active } : {}),
      pollingRateHz: profile.pollingHz,
      supportedPollingRates: this.getSupportedPollingRates(),
      debounceMs: profile.debounceMs,
      liftOffDistance: lodName,
      supportedLiftOffDistances: LIFT_OFF.map(([name]) => name),
      profileCount: GLORIOUS_MODEL_I_PROFILE_COUNT,
      activeProfile: profile.profile,
      ...(lighting ? { lighting } : {}),
      connectionType: "Wired",
      connectionDetail: "USB cable",
      firmware: [],
    };
  }

  private uiHints(profile: GloriousModelIProfile): MouseUiHints {
    // OpenMouse shows a status note as a device notice, so only real caveats go here.
    const notes: string[] = [];
    if (profile.activeStage === null) notes.push("The mouse does not report an active DPI stage yet: pick one before changing DPI.");
    if (profile.stages.some((stage) => stage.x !== stage.y)) notes.push("Some stages have separate X and Y DPI; changing a stage here sets both axes.");
    if (!profile.lighting) notes.push("Its stored lighting is in a layout OpenMouse does not know, so lighting is left alone.");
    return {
      family: "glorious-model-i",
      settingsReady: true,
      valuesVerified: true,
      showAdvancedSection: true,
      hideUnsupportedPollingRates: true,
      // Glorious CORE offers no motion sync, angle snapping or ripple control on the Model I.
      hideProcessingCard: true,
      hideSleepCard: true,
      hideSignalCard: true,
      defaultDisplayName: NAME,
      ...(notes.length > 0 ? { statusNote: notes.join(" ") } : {}),
      dpiStageEditor: {
        maxStages: GLORIOUS_MODEL_I_MAX_DPI_STAGES,
        countEditable: true,
        minDpi: GLORIOUS_MODEL_I_DPI_MIN,
        maxDpi: GLORIOUS_MODEL_I_DPI_MAX,
        stepDpi: GLORIOUS_MODEL_I_DPI_STEP,
      },
    };
  }

  private lighting(profile: GloriousModelIProfile): MouseLighting | undefined {
    const stored = profile.lighting;
    if (!stored) return undefined;
    const mode = MODE_FOR_EFFECT.find(([, effect]) => effect === stored.effect)?.[0] ?? null;
    return {
      zone: "Mouse",
      modes: MODE_FOR_EFFECT.map(([name]) => name),
      mode,
      color: toHex(stored.colors[0]!),
      color2: null,
      colorModes: COLOR_MODES,
      dualColorModes: [],
      reactiveModes: SPEED_MODES,
      speeds: withValue(LEVELS, stored.speed),
      speed: stored.speed,
      brightness: stored.brightness,
      brightnessLevels: withValue(LEVELS, stored.brightness),
      brightnessModes: ["Static", "Breathing single", "Cycling", "Wave"],
    };
  }

  private unavailableStatus(error: unknown): MouseStatus {
    return {
      brand: "Glorious",
      name: NAME,
      ui: {
        family: "glorious-model-i",
        settingsReady: false,
        valuesVerified: false,
        hideProcessingCard: true,
        defaultDisplayName: NAME,
        statusNote: `The ${NAME}'s settings could not be read (${error instanceof Error ? error.message : String(error)}); nothing is written until they can be.`,
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      pollingRateHz: 0,
      activeProfile: null,
      connectionType: "Wired",
      liftOffDistance: null,
      firmware: [],
    };
  }

  private assertDpi(dpi: number): void {
    if (!Number.isInteger(dpi) || dpi < GLORIOUS_MODEL_I_DPI_MIN || dpi > GLORIOUS_MODEL_I_DPI_MAX || dpi % GLORIOUS_MODEL_I_DPI_STEP !== 0) {
      throw new Error(`${NAME} DPI must be ${GLORIOUS_MODEL_I_DPI_MIN}-${GLORIOUS_MODEL_I_DPI_MAX} in steps of ${GLORIOUS_MODEL_I_DPI_STEP}.`);
    }
  }

  private assertStage(stage: number, count: number): void {
    if (!Number.isInteger(stage) || stage < 0 || stage >= count) throw new Error(`DPI stage must be between 1 and ${count}.`);
  }

  /**
   * Reads the stored performance settings, changes them, and sends the
   * vendor's combined performance write (as Glorious CORE does for every one
   * of these settings) with angle snapping and the disabled stage slots
   * carried over from the mouse.
   *
   * The command always carries an active stage. When the mouse reports none,
   * only a change that selects one (`activeUnknownOk`) is sent; anything else
   * would make the mouse switch stage as a side effect.
   */
  private async writePerformance(
    change: (table: GloriousModelIPerformance, profile: GloriousModelIProfile, report: Uint8Array) => GloriousModelIPerformance,
    options: { activeUnknownOk?: boolean } = {},
  ): Promise<void> {
    await this.run(async () => {
      await this.open();
      const { number, report, profile } = await this.readActive();
      const current = gloriousModelIPerformanceOf(profile);
      if (!current && !options.activeUnknownOk) {
        throw new Error(`The ${NAME} does not report its active DPI stage; select a stage first.`);
      }
      const table = change(current ?? gloriousModelIPerformanceOf({ ...profile, activeStage: 0 })!, profile, report);
      const expected = gloriousModelIWithPerformance(report, table);
      const echo = GLORIOUS_MODEL_I_OFFSET_DEBOUNCE_ECHO;
      await this.write(encodeGloriousModelIPerformance(report, table), number, report, expected, GLORIOUS_MODEL_I_PERFORMANCE_REGION, new Map([[echo, [report[echo]!, table.debounceMs]]]));
    });
  }

  /**
   * Sends a write, then reads the profile back and compares it with what the
   * write should have produced, byte for byte after the header. `region` is
   * the stored range the write covers; `tolerated` lists the bytes whose
   * stored value the hardware does not let us predict, with the values each
   * may take. See WRITE_ATTEMPTS for when the write is sent again.
   */
  private async write(
    frame: Uint8Array<ArrayBuffer>,
    number: number,
    before: Uint8Array,
    expected: Uint8Array,
    region: readonly [start: number, end: number],
    tolerated: ReadonlyMap<number, readonly number[]> = new Map(),
  ): Promise<void> {
    const bulk = frame[0] === GLORIOUS_MODEL_I_BULK_REPORT_ID;
    const zero = (report: Uint8Array) => report.subarray(region[0], region[1]).every((byte) => byte === 0);
    const blank = (report: Uint8Array) => gloriousModelIIsBlankProfile(report) || (zero(report) && !zero(expected));
    const mismatches = (after: Uint8Array) => gloriousModelIBodyDifferences(expected, after)
      .filter((index) => !tolerated.get(index)?.includes(after[index]!));
    let status: number = GLORIOUS_MODEL_I_STATUS_OK;
    let after = before;
    let wrong: number[] = [];
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      if (attempt > 0) await sleep(RESEND_PAUSE_MS);
      await this.send(frame);
      status = await this.answerStatus(
        bulk ? GLORIOUS_MODEL_I_BULK_REPORT_ID : GLORIOUS_MODEL_I_COMMAND_REPORT_ID,
        bulk ? GLORIOUS_MODEL_I_BULK_LENGTH : GLORIOUS_MODEL_I_COMMAND_LENGTH,
      );
      after = await this.readProfileAnswer(number);
      if (blank(after)) {
        // A single late answer clears on a second read; the stall does not.
        await sleep(STALE_READ_RETRY_MS[0]!);
        after = await this.readProfileAnswer(number);
        if (blank(after)) continue;
      }
      wrong = mismatches(after);
      for (const pause of VERIFY_RETRY_MS) {
        if (wrong.length === 0) break;
        await sleep(pause);
        after = await this.readProfileAnswer(number);
        if (blank(after)) break;
        wrong = mismatches(after);
      }
      if (blank(after)) continue;
      if (wrong.length === 0) return;
      const unchanged = gloriousModelIBodyDifferences(before, after).length === 0;
      if (status !== GLORIOUS_MODEL_I_STATUS_OK && unchanged) continue;
      break;
    }
    if (blank(after)) {
      throw new Error(`The ${NAME} stopped reporting its settings after the change (sent ${WRITE_ATTEMPTS} times). Reconnect the mouse and check its settings.`);
    }
    const lighting = (index: number) => index >= GLORIOUS_MODEL_I_OFFSET_LIGHTING && index < GLORIOUS_MODEL_I_OFFSET_LIGHTING + GLORIOUS_MODEL_I_LIGHTING_LENGTH;
    const intended = gloriousModelIBodyDifferences(before, expected);
    const stray = wrong.filter((index) => !intended.includes(index));
    const where = wrong.slice(0, 8).map((index) => `${index}${lighting(index) ? " (lighting)" : ""}`).join(", ");
    throw new Error(stray.length > 0
      ? `The ${NAME} changed settings it was not asked to (bytes ${where}); check the mouse before changing anything else.`
      : status !== GLORIOUS_MODEL_I_STATUS_OK
        ? `The ${NAME} refused the change (status 0x${status.toString(16)}) and did not store it.`
        : `The ${NAME} acknowledged the change but did not store it (bytes ${where}).`);
  }

  private async readActive(): Promise<{ number: number; report: Uint8Array; profile: GloriousModelIProfile }> {
    const number = await this.readActiveProfile();
    const report = await this.readProfile(number);
    return { number, report, profile: decodeGloriousModelIProfile(report, number) };
  }

  private async readActiveProfile(): Promise<number> {
    return await this.read(async () => {
      await this.send(encodeGloriousModelIActiveProfileRequest());
      return decodeGloriousModelIActiveProfile(await this.receive(GLORIOUS_MODEL_I_COMMAND_REPORT_ID, GLORIOUS_MODEL_I_COMMAND_LENGTH));
    });
  }

  /** The active profile, in a layout the codec knows. */
  private async readProfile(number: number): Promise<Uint8Array> {
    return await this.read(async () => {
      const report = await this.profileAnswer(number);
      if (gloriousModelIIsBlankProfile(report)) {
        throw new GloriousModelIProtocolError(`The ${NAME} is answering with an empty settings block.`);
      }
      decodeGloriousModelIProfile(report, number);
      return report;
    });
  }

  /** The answer to a profile read, which after a write may be blank; see WRITE_ATTEMPTS. */
  private async readProfileAnswer(number: number): Promise<Uint8Array> {
    return await this.read(() => this.profileAnswer(number));
  }

  private async profileAnswer(number: number): Promise<Uint8Array> {
    await this.send(encodeGloriousModelIProfileRead(number));
    const report = await this.receive(GLORIOUS_MODEL_I_BULK_REPORT_ID, GLORIOUS_MODEL_I_BULK_LENGTH);
    if (report[16] !== number && !gloriousModelIIsBlankProfile(report)) {
      throw new GloriousModelIProtocolError(`The ${NAME} answered a profile ${number} read with profile ${report[16]}.`);
    }
    return report;
  }

  /** Runs a read, asking again when the answer does not fit the request. */
  private async read<T>(attempt: () => Promise<T>): Promise<T> {
    for (const pause of STALE_READ_RETRY_MS) {
      try {
        return await attempt();
      } catch (error) {
        if (!(error instanceof GloriousModelIProtocolError)) throw error;
        await sleep(pause);
      }
    }
    return await attempt();
  }

  /** The status byte of a write's answer; the caller decides what a refusal means. */
  private async answerStatus(reportId: number, length: number): Promise<number> {
    return (await this.receive(reportId, length, false))[1]!;
  }

  private async send(frame: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.device.sendFeatureReport(frame[0]!, frame.slice(1));
    await sleep(ANSWER_DELAY_MS);
  }

  /**
   * Reads an answer and normalises it to "marker first" (WebHID drops byte
   * [0]; some hosts keep it). A busy answer is read again, never re-requested.
   */
  private async receive(reportId: number, length: number, checkStatus = true): Promise<Uint8Array> {
    let last: Uint8Array | null = null;
    for (let attempt = 0; attempt < BUSY_ATTEMPTS; attempt++) {
      if (attempt > 0) await sleep(BUSY_RETRY_MS);
      const view = await this.device.receiveFeatureReport(reportId);
      const raw = new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
      const marked = raw.length >= length && (raw[0] === GLORIOUS_MODEL_I_BULK_REPORT_ID || raw[0] === GLORIOUS_MODEL_I_COMMAND_REPORT_ID);
      const bytes = marked ? raw.subarray(0, length) : new Uint8Array(raw.length + 1);
      if (!marked) {
        bytes[0] = GLORIOUS_MODEL_I_BULK_REPORT_ID;
        bytes.set(raw, 1);
      }
      last = bytes;
      if (!gloriousModelIIsBusy(bytes)) break;
    }
    if (checkStatus) gloriousModelICheckReply(last!, length);
    else if (last!.length < length) throw new GloriousModelIProtocolError(`Model I reply is ${last!.length} bytes, expected ${length}.`);
    return last!.subarray(0, length);
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(() => undefined, () => undefined);
    return next;
  }
}
