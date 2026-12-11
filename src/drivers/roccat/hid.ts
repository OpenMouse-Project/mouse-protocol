import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.ts";
import {
  ROCCAT_CONFIG_USAGE,
  ROCCAT_DEBOUNCE_MAX_MS,
  ROCCAT_DPI_MAX,
  ROCCAT_DPI_MIN,
  ROCCAT_DPI_STAGE_COUNT,
  ROCCAT_DPI_STEP,
  ROCCAT_EFFECT,
  ROCCAT_ERROR,
  ROCCAT_HZ_TO_POLLING_CODE,
  ROCCAT_KONE_PRO_AIR_WIRELESS_PID,
  ROCCAT_LIGHTING_LENGTH,
  ROCCAT_LOD,
  ROCCAT_PRODUCT_IDS,
  ROCCAT_PRODUCT_NAMES,
  ROCCAT_PROFILE_COUNT,
  ROCCAT_REPORT_ID,
  ROCCAT_SPEED_MAX,
  ROCCAT_SPEED_MIN,
  ROCCAT_VENDOR_ID,
  roccatConfigUsagePage,
  roccatDecodeBattery,
  roccatDecodeInfo,
  roccatDecodeLighting,
  roccatDecodeLightingBlock,
  roccatDecodeProfileTable,
  roccatDecodeStatus,
  roccatEncodeActivateProfile,
  roccatEncodeInfoQuery,
  roccatEncodeLightingQuery,
  roccatEncodeLightingWrite,
  roccatEncodeProfileEntryWrite,
  roccatEncodeProfileTableQuery,
  roccatEncodeSelectProfile,
  roccatEncodeSensorWrite,
  roccatEncodeStatus,
  roccatEncodeSync,
  roccatIsAsleepInfo,
  roccatIsReplyTo,
  roccatLightingMatchesStored,
  roccatPatchLighting,
  roccatPatchSensor,
  roccatProfileInUse,
  roccatSensorWriteBytes,
  roccatValidateDpi,
  type RoccatBattery,
  type RoccatInfo,
  type RoccatLighting,
  type RoccatLightingPatch,
  type RoccatSensor,
  type RoccatSensorPatch,
  type RoccatStatus,
} from "../../roccat/index.ts";

/** How often, and how long, an exchange looks for its answer. */
const REPLY_POLL_MS = 5;
const REPLY_POLLS = 100;
/**
 * How often a request that got no answer is sent again. The mouse sometimes
 * drops a request that arrives right after a profile selection or a block
 * write; every request here reads or sets an absolute value, so repeating it
 * does no harm.
 */
const REQUEST_RETRIES = 2;
/** Pause after every write before the next request (the vendor software leaves 60-90 ms). */
const WRITE_SETTLE_MS = 40;

/** OpenMouse lighting modes for the effects this driver offers; heartbeat and AIMO have no matching mode. */
const MODE_FOR_EFFECT: ReadonlyMap<number, MouseLightingMode> = new Map<number, MouseLightingMode>([
  [ROCCAT_EFFECT.off, "Off"],
  [ROCCAT_EFFECT.static, "Static"],
  [ROCCAT_EFFECT.breathing, "Breathing single"],
  [ROCCAT_EFFECT.wave, "Wave"],
  [ROCCAT_EFFECT.blinking, "Single Flash"],
  [ROCCAT_EFFECT.battery, "Battery"],
]);
const EFFECT_FOR_MODE: ReadonlyMap<MouseLightingMode, number> = new Map(
  [...MODE_FOR_EFFECT].map(([effect, mode]) => [mode, effect]),
);
const LIGHTING_MODES: readonly MouseLightingMode[] = [...MODE_FOR_EFFECT.values()];
/** Wave cycles through all colours and the battery indication picks its own. */
const COLOR_MODES: readonly MouseLightingMode[] = ["Static", "Breathing single", "Single Flash"];
const SPEED_MODES: readonly MouseLightingMode[] = ["Breathing single", "Wave", "Single Flash"];
/** The battery indication sets its own brightness. */
const BRIGHTNESS_MODES: readonly MouseLightingMode[] = ["Static", "Breathing single", "Wave", "Single Flash"];
const LIGHTING_SPEEDS: readonly number[] = Array.from(
  { length: ROCCAT_SPEED_MAX - ROCCAT_SPEED_MIN + 1 },
  (_, index) => ROCCAT_SPEED_MIN + index,
);
const LIGHTING_BRIGHTNESS: readonly number[] = Array.from({ length: 10 }, (_, index) => (index + 1) * 10);
/** The two lit zones, each with its own colour. */
const ZONES = ["Left", "Right"] as const;

const LIFT_OFF_FOR_CODE: ReadonlyMap<number, "Low" | "High"> = new Map([
  [ROCCAT_LOD.low, "Low"],
  [ROCCAT_LOD.high, "High"],
]);

/** The mouse answered `ec fa`: it did not carry the request out. */
class RoccatRefusedError extends Error {}

/** The mouse does not answer: the dongle replies for it while it sleeps or is switched off. */
class RoccatAsleepError extends RoccatRefusedError {
  constructor() {
    super("ROCCAT: the mouse does not answer (asleep, switched off or out of range); move it and try again");
  }
}

function hex(byte: number): string {
  return `0x${byte.toString(16).padStart(2, "0")}`;
}

/** Positions of the stages that are switched on, in stage order. */
function enabledSlots(stages: readonly (number | null)[]): number[] {
  return stages.flatMap((dpi, slot) => (dpi === null ? [] : [slot]));
}

function enabledSlotAt(sensor: RoccatSensor, position: number): number {
  const slot = enabledSlots(sensor.stages)[position];
  if (slot === undefined) throw new RangeError(`ROCCAT: there is no enabled DPI stage ${position + 1}`);
  return slot;
}

function sameBytes(one: Uint8Array, other: Uint8Array): boolean {
  return one.length === other.length && one.every((byte, index) => byte === other[index]);
}

/** What a write leaves on the mouse. */
interface Written {
  sensor: RoccatSensor;
  lighting: RoccatLighting | null;
}

/** New blocks for a write; a block left out is not changed. */
interface Patched {
  sensor?: Uint8Array;
  lighting?: Uint8Array;
}

/**
 * ROCCAT Kone Pro Air over its vendor channel (see `@openmouse/protocol/roccat`):
 * 64-byte unnumbered output reports, answered on the same interface's input
 * stream. Settings live in five onboard profiles; this driver reads and
 * writes the profile the mouse uses.
 *
 * Every write reads the blocks it changes first, patches only the fields it
 * knows (unknown bytes stay as read), writes the profile's table entry and
 * block 0 (block writes go to the profile in byte 0 of the last block 0), then
 * the changed blocks, and reads them back. A block that reads back different
 * is written back as it was. The protocol is documented in
 * `docs/roccat-kone-pro-air-testing.md`.
 */
export class RoccatHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  /** Counts `close()` calls; work queued before one is refused. */
  private generation = 0;
  /** Picks the answer while a request waits for one. */
  private waitingFor: ((reply: Uint8Array) => boolean) | null = null;
  /** The first report `waitingFor` picked. */
  private reply: Uint8Array | null = null;
  private onReport: ((event: HIDInputReportEvent) => void) | null = null;
  private synced = false;

  /** Wraps a device the registry has already matched. */
  constructor(device: HIDDevice) {
    this.device = device;
  }

  /** Matches a Kone Pro Air that exposes its vendor collection (0xFF00 on the dongle, 0xFF13 over the cable). */
  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== ROCCAT_VENDOR_ID) return false;
    if (!ROCCAT_PRODUCT_IDS.includes(device.productId)) return false;
    const usagePage = roccatConfigUsagePage(device.productId);
    const search = (collection: HIDCollectionInfo): boolean =>
      (collection.usagePage === usagePage && collection.usage === ROCCAT_CONFIG_USAGE)
      || collection.children.some(search);
    return device.collections.some(search);
  }

  /** Every DPI a stage can store; OpenMouse only offers values from this list. */
  getDpiOptions(): number[] {
    const options: number[] = [];
    for (let dpi = ROCCAT_DPI_MIN; dpi <= ROCCAT_DPI_MAX; dpi += ROCCAT_DPI_STEP) options.push(dpi);
    return options;
  }

  getSupportedPollingRates(): number[] {
    return [...ROCCAT_HZ_TO_POLLING_CODE.keys()];
  }

  getDebounceOptions(): number[] {
    return Array.from({ length: ROCCAT_DEBOUNCE_MAX_MS + 1 }, (_, ms) => ms);
  }

  /** Product label for the UI. */
  displayName(): string {
    return ROCCAT_PRODUCT_NAMES.get(this.device.productId) ?? "ROCCAT mouse";
  }

  /** Brand tag reported in MouseStatus. */
  deviceBrand(): MouseStatus["brand"] {
    return "ROCCAT";
  }

  /** Wireless on the dongle pid, wired otherwise. */
  connectionType(): "Wired" | "Wireless" {
    return this.device.productId === ROCCAT_KONE_PRO_AIR_WIRELESS_PID ? "Wireless" : "Wired";
  }

  /** Opens the device and syncs with the mouse, in turn with other device work. */
  async open(): Promise<void> {
    await this.run(async () => undefined);
  }

  /**
   * Closes the device. Queued and in-flight work is refused at its next step;
   * the device closes once that work has stopped, so a task that selected
   * another profile for reads can still select the active one again.
   */
  async close(): Promise<void> {
    this.generation += 1;
    const closing = this.queue.then(async () => {
      this.synced = false;
      if (this.onReport) {
        this.device.removeEventListener("inputreport", this.onReport);
        this.onReport = null;
      }
      if (this.device.opened) await this.device.close();
    });
    this.queue = closing.catch(() => undefined);
    await closing;
  }

  private async openFor(generation: number): Promise<void> {
    this.assertCurrent(generation);
    if (!this.device.opened) await this.device.open();
    this.assertCurrent(generation);
    if (!this.onReport) {
      // The mouse also sends reports nobody asked for (button functions), so
      // only the answer a waiting request picks is kept.
      this.onReport = (event) => {
        if (!this.waitingFor || this.reply) return;
        const report = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
        if (this.waitingFor(report)) this.reply = report;
      };
      this.device.addEventListener("inputreport", this.onReport);
    }
    if (!this.synced) {
      // The mouse answers the bare info request with error 03. Waiting for that
      // answer keeps it from being taken for the answer to the next request.
      const sync = roccatEncodeSync();
      await this.send(sync, (reply) => roccatIsReplyTo(sync, reply));
      this.synced = true;
    }
  }

  /** Sends one report and waits for the answer `matches` picks; null when none came. */
  private async send(request: Uint8Array<ArrayBuffer>, matches: (reply: Uint8Array) => boolean): Promise<Uint8Array | null> {
    this.reply = null;
    this.waitingFor = matches;
    try {
      await this.device.sendReport(ROCCAT_REPORT_ID, request);
      return await this.awaitReply();
    } finally {
      this.waitingFor = null;
      this.reply = null;
    }
  }

  /** Serializes device work; work queued before a `close()` is refused instead of reopening the device. */
  private run<T>(task: (generation: number) => Promise<T>): Promise<T> {
    const generation = this.generation;
    const guarded = async (): Promise<T> => {
      await this.openFor(generation);
      return task(generation);
    };
    const next = this.queue.then(guarded, guarded);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private assertCurrent(generation: number): void {
    if (generation !== this.generation) throw new Error("ROCCAT: the device was closed before the request finished");
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => { setTimeout(resolve, ms); });
  }

  private async awaitReply(): Promise<Uint8Array | null> {
    for (let poll = 0; poll < REPLY_POLLS; poll += 1) {
      if (this.reply) return this.reply;
      await this.delay(REPLY_POLL_MS);
    }
    return null;
  }

  /**
   * Sends a request and returns its answer; an unanswered request is sent
   * again. The first report `matches` accepts is the answer; later ones are ignored.
   */
  private async exchange(
    request: Uint8Array<ArrayBuffer>,
    generation: number,
    what: string,
    options: { write?: boolean; matches?: (reply: Uint8Array) => boolean } = {},
  ): Promise<Uint8Array> {
    const matches = options.matches ?? ((reply: Uint8Array) => roccatIsReplyTo(request, reply));
    for (let attempt = 0; attempt <= REQUEST_RETRIES; attempt += 1) {
      this.assertCurrent(generation);
      const reply = await this.send(request, matches);
      if (options.write) await this.delay(WRITE_SETTLE_MS);
      if (reply) {
        // Status replies carry no block number: give a late answer to the
        // first send time to arrive (and be dropped) before the next write.
        if (options.write && attempt > 0) await this.delay(REPLY_POLL_MS * REPLY_POLLS);
        // A close() while the answer was on its way refuses the task too.
        this.assertCurrent(generation);
        return reply;
      }
    }
    throw new Error(`ROCCAT: the mouse did not answer the ${what}`);
  }

  private refused(what: string, status: RoccatStatus | null): Error {
    if (status && !status.accepted && status.code === ROCCAT_ERROR.asleep) return new RoccatAsleepError();
    if (status && !status.accepted) return new RoccatRefusedError(`ROCCAT: the mouse refused the ${what} (error ${hex(status.code)})`);
    return new Error(`ROCCAT: unexpected answer to the ${what}`);
  }

  /** A write that must be answered `ec ac`. */
  private async command(request: Uint8Array<ArrayBuffer>, generation: number, what: string): Promise<void> {
    const reply = await this.exchange(request, generation, what, { write: true });
    const status = roccatDecodeStatus(reply);
    if (!status?.accepted) throw this.refused(what, status);
  }

  private async read<T>(
    request: Uint8Array<ArrayBuffer>,
    decode: (reply: Uint8Array) => T | null,
    generation: number,
    what: string,
  ): Promise<T> {
    // A late answer to the sync request has the info read's header; skip it.
    const isInfo = request[1] === roccatEncodeInfoQuery()[1];
    const matches = (reply: Uint8Array): boolean => {
      if (!roccatIsReplyTo(request, reply)) return false;
      const status = roccatDecodeStatus(reply);
      return !(isInfo && status && !status.accepted && status.code === ROCCAT_ERROR.sync);
    };
    const reply = await this.exchange(request, generation, what, { matches });
    const value = decode(reply);
    if (value !== null) return value;
    if (roccatIsAsleepInfo(reply)) throw new RoccatAsleepError();
    throw this.refused(what, roccatDecodeStatus(reply));
  }

  private readTable(generation: number): Promise<Uint8Array<ArrayBuffer>[]> {
    return this.read(roccatEncodeProfileTableQuery(), roccatDecodeProfileTable, generation, "profile table read");
  }

  private readInfo(generation: number): Promise<RoccatInfo> {
    return this.read(roccatEncodeInfoQuery(), roccatDecodeInfo, generation, "settings read");
  }

  private readLighting(generation: number): Promise<RoccatLighting> {
    return this.read(roccatEncodeLightingQuery(), roccatDecodeLighting, generation, "lighting read");
  }

  private readBattery(generation: number): Promise<RoccatBattery> {
    return this.read(roccatEncodeStatus(), roccatDecodeBattery, generation, "battery read");
  }

  /** Block 0 of the selected profile, which must be `profile`. */
  private async readSensor(profile: number, generation: number): Promise<RoccatSensor> {
    const { sensor } = await this.readInfo(generation);
    if (sensor.profile !== profile) {
      throw new Error(`ROCCAT: profile ${profile} was selected, but the mouse answered for profile ${sensor.profile}`);
    }
    return sensor;
  }

  /** The table entry of `profile`, refusing a slot that is not in use. */
  private async profileEntry(profile: number, generation: number): Promise<Uint8Array> {
    const entry = (await this.readTable(generation))[profile - 1];
    if (!entry || !roccatProfileInUse(entry)) throw new RangeError(`ROCCAT: profile ${profile} is not in use`);
    return entry;
  }

  /**
   * Runs `work` with `profile` selected for reads, and selects the profile in
   * use again afterwards, also when `work` failed or the device is closing (as
   * the vendor software does). The info answer only shows the selected
   * profile, so a selection left behind would pass for the active profile.
   */
  private async withProfile<T>(profile: number, generation: number, work: () => Promise<T>): Promise<T> {
    const active = (await this.readInfo(generation)).sensor.profile;
    if (profile === active) return work();
    // close() waits for this task, so the device is still open here.
    const selectActive = () => this.command(roccatEncodeSelectProfile(active), this.generation, "profile selection");
    let result: T;
    try {
      // Inside the try: a selection whose answer was lost may still have taken effect.
      await this.command(roccatEncodeSelectProfile(profile), generation, "profile selection");
      result = await work();
    } catch (error) {
      try {
        await selectActive();
      } catch (selectError) {
        throw new Error(
          `${(error as Error).message}; selecting profile ${active} again failed too (${(selectError as Error).message}), read the device again`,
        );
      }
      throw error;
    }
    await selectActive();
    return result;
  }

  /**
   * Writes the table entry (as read), block 0 and (when given) block 1 of
   * `profile`, each answered `ec ac`. Until a block that changes something
   * was accepted or left unanswered, the mouse is as it was, and a failure is
   * rethrown as it is; after that, the stored settings are unknown.
   */
  private async writeBlocks(
    profile: number,
    entry: Uint8Array,
    sensor: Uint8Array,
    sensorChanged: boolean,
    lighting: Uint8Array | null,
    generation: number,
  ): Promise<void> {
    let altered = false;
    const step = async (request: Uint8Array<ArrayBuffer>, what: string, alters: boolean): Promise<void> => {
      try {
        await this.command(request, generation, what);
      } catch (error) {
        if (!altered && (!alters || error instanceof RoccatRefusedError)) throw error;
        throw new Error(
          `ROCCAT: the settings of profile ${profile} may have been sent but were not confirmed (${(error as Error).message}); `
            + "the settings stored on the mouse are unknown, read the device again",
        );
      }
      altered ||= alters;
    };
    await step(roccatEncodeProfileEntryWrite(profile, entry), "profile table write", false);
    await step(roccatEncodeSensorWrite(sensor), "sensor settings write", sensorChanged);
    if (lighting) await step(roccatEncodeLightingWrite(lighting), "lighting write", true);
  }

  /**
   * Read, patch, write, read back. `build` gets the blocks as read and
   * returns the new ones (or null when nothing changes, so nothing is sent).
   * A block that reads back different is written back as it was.
   */
  private async writeProfile(
    profile: number,
    generation: number,
    withLighting: boolean,
    build: (sensor: RoccatSensor, lighting: RoccatLighting | null) => Patched | null,
  ): Promise<Written> {
    const entry = await this.profileEntry(profile, generation);
    return this.withProfile(profile, generation, async () => {
      const before: Written = {
        sensor: await this.readSensor(profile, generation),
        lighting: withLighting ? await this.readLighting(generation) : null,
      };
      const patched = build(before.sensor, before.lighting);
      const sensor = patched?.sensor ?? before.sensor.raw;
      const lighting = patched?.lighting && before.lighting && !sameBytes(patched.lighting, before.lighting.raw)
        ? patched.lighting
        : null;
      const sensorChanged = !sameBytes(roccatSensorWriteBytes(sensor), roccatSensorWriteBytes(before.sensor.raw));
      if (!sensorChanged && !lighting) return before;

      await this.writeBlocks(profile, entry, sensor, sensorChanged, lighting, generation);

      let after: Written;
      try {
        after = await this.readBack(profile, generation, lighting !== null);
      } catch (error) {
        // The write was accepted, so the new settings are probably stored;
        // writing the old ones back blind could undo a good write.
        throw new Error(
          `ROCCAT: the settings of profile ${profile} were accepted but could not be read back (${(error as Error).message}); `
            + "read the device again to see what is stored",
        );
      }
      const mismatch = this.mismatch(sensor, lighting, after);
      if (!mismatch) return { sensor: after.sensor, lighting: after.lighting ?? before.lighting };

      // Put the blocks back as they were read.
      const previousLighting = lighting ? before.lighting!.raw : null;
      let restored = false;
      try {
        await this.writeBlocks(profile, entry, before.sensor.raw, true, previousLighting, generation);
        const check = await this.readBack(profile, generation, lighting !== null);
        restored = this.mismatch(before.sensor.raw, previousLighting, check) === null;
      } catch {
        restored = false;
      }
      throw new Error(
        `ROCCAT: the ${mismatch} of profile ${profile} read back different from what was written; `
          + (restored
            ? "the previous settings were written back and read back as written"
            : "writing the previous settings back was not confirmed, read the device again"),
      );
    });
  }

  private async readBack(profile: number, generation: number, withLighting: boolean): Promise<Written> {
    return {
      sensor: await this.readSensor(profile, generation),
      lighting: withLighting ? await this.readLighting(generation) : null,
    };
  }

  /** The name of the block that does not read back as written, or null. */
  private mismatch(sensor: Uint8Array, lighting: Uint8Array | null, after: Written): string | null {
    if (!sameBytes(after.sensor.raw, roccatSensorWriteBytes(sensor))) return "sensor settings";
    if (lighting && after.lighting && !roccatLightingMatchesStored(lighting, after.lighting.raw)) return "lighting";
    return null;
  }

  /** Writes block 0 of the profile in use. */
  private writeSensor(build: (sensor: RoccatSensor) => RoccatSensorPatch | null): Promise<RoccatSensor> {
    return this.run(async (generation) => {
      const profile = (await this.readInfo(generation)).sensor.profile;
      const written = await this.writeProfile(profile, generation, false, (sensor) => {
        const patch = build(sensor);
        return patch ? { sensor: roccatPatchSensor(sensor, patch) } : null;
      });
      return written.sensor;
    });
  }

  async setPollingRate(hz: number): Promise<number> {
    if (!ROCCAT_HZ_TO_POLLING_CODE.has(hz)) throw new RangeError(`ROCCAT: ${hz} Hz is not a polling rate of this mouse`);
    const sensor = await this.writeSensor(() => ({ pollingRateHz: hz }));
    return sensor.pollingRateHz ?? hz;
  }

  /** Sets the DPI of the stage in use (DPI presets and the hardware test write through this). */
  async setDpi(dpi: number): Promise<number> {
    roccatValidateDpi(dpi);
    const sensor = await this.writeSensor((current) => {
      const stages = [...current.stages];
      stages[current.activeStage] = dpi;
      return { stages };
    });
    return sensor.stages[sensor.activeStage] ?? dpi;
  }

  /** Sets the DPI of the enabled stage at `position` (0-based, counting only stages that are switched on). */
  async setDpiStageValue(position: number, dpi: number): Promise<number> {
    roccatValidateDpi(dpi);
    const sensor = await this.writeSensor((current) => {
      const slot = enabledSlotAt(current, position);
      const stages = [...current.stages];
      stages[slot] = dpi;
      return { stages };
    });
    return sensor.stages[enabledSlots(sensor.stages)[position] ?? -1] ?? dpi;
  }

  /** Makes the enabled stage at `position` the one in use. */
  async setActiveDpiStage(position: number): Promise<number> {
    if (!Number.isInteger(position) || position < 0) throw new RangeError(`ROCCAT: there is no enabled DPI stage ${position + 1}`);
    const sensor = await this.writeSensor((current) => ({ activeStage: enabledSlotAt(current, position) }));
    return enabledSlots(sensor.stages).indexOf(sensor.activeStage);
  }

  /**
   * Switches stages on or off until `count` are on. New stages are the first
   * ones switched off, with the DPI of the last stage before them; stages are
   * switched off from the end, passing over the stage in use.
   */
  async setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > ROCCAT_DPI_STAGE_COUNT) {
      throw new RangeError(`ROCCAT: ${count} is not 1-${ROCCAT_DPI_STAGE_COUNT} DPI stages`);
    }
    const sensor = await this.writeSensor((current) => {
      const stages = [...current.stages];
      let enabled = enabledSlots(stages);
      for (let slot = 0; slot < ROCCAT_DPI_STAGE_COUNT && enabled.length < count; slot += 1) {
        if (stages[slot] !== null) continue;
        stages[slot] = [...stages.slice(0, slot)].reverse().find((dpi) => dpi !== null) ?? 800;
        enabled = enabledSlots(stages);
      }
      while (enabled.length > count) {
        const slot = [...enabled].reverse().find((candidate) => candidate !== current.activeStage)!;
        stages[slot] = null;
        enabled = enabledSlots(stages);
      }
      return { stages };
    });
    return enabledSlots(sensor.stages).length;
  }

  async setLiftOffDistance(distance: "Low" | "Medium" | "High"): Promise<"Low" | "High"> {
    if (distance === "Medium") throw new RangeError("ROCCAT: the lift-off distance is Low or High");
    const code = distance === "Low" ? ROCCAT_LOD.low : ROCCAT_LOD.high;
    const sensor = await this.writeSensor(() => ({ liftOff: code }));
    return LIFT_OFF_FOR_CODE.get(sensor.liftOff) ?? distance;
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    const sensor = await this.writeSensor(() => ({ angleSnapping: enabled }));
    return sensor.angleSnapping;
  }

  /**
   * Sets the debounce time in every profile in use, as the vendor software
   * does: it shows one value although each profile stores its own.
   */
  async setDebounceTime(milliseconds: number): Promise<number> {
    if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > ROCCAT_DEBOUNCE_MAX_MS) {
      throw new RangeError(`ROCCAT: a debounce time of ${milliseconds} ms is not 0-${ROCCAT_DEBOUNCE_MAX_MS}`);
    }
    return this.run(async (generation) => {
      const table = await this.readTable(generation);
      let stored = milliseconds;
      const done: number[] = [];
      for (let profile = 1; profile <= ROCCAT_PROFILE_COUNT; profile += 1) {
        if (!roccatProfileInUse(table[profile - 1]!)) continue;
        try {
          const written = await this.writeProfile(profile, generation, false, (sensor) => ({
            sensor: roccatPatchSensor(sensor, { debounceMs: milliseconds }),
          }));
          stored = written.sensor.debounceMs;
        } catch (error) {
          if (done.length === 0) throw error;
          // The profiles differ now; setting the time again finishes the rest.
          throw new Error(
            `${(error as Error).message} (profile ${done.join(", ")} already ${done.length === 1 ? "has" : "have"} `
              + `${milliseconds} ms; the profiles after profile ${profile} were not changed)`,
          );
        }
        done.push(profile);
      }
      return stored;
    });
  }

  /**
   * Sets the lighting from one zone of the Lighting card: the effect,
   * brightness and speed are shared by both zones, the colour belongs to the
   * zone. Returns that zone as stored.
   */
  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    const zone = ZONES.indexOf(lighting.zone as (typeof ZONES)[number]);
    if (zone < 0) throw new RangeError(`ROCCAT: there is no lighting zone "${lighting.zone}"`);
    const patch: RoccatLightingPatch = {};
    if (lighting.mode !== null) {
      const effect = EFFECT_FOR_MODE.get(lighting.mode);
      if (effect === undefined) throw new RangeError(`ROCCAT: the mouse has no "${lighting.mode}" effect`);
      patch.effect = effect;
    }
    if (lighting.brightness != null) patch.brightness = lighting.brightness;
    if (lighting.speed != null) patch.speed = lighting.speed;
    if (lighting.color !== null) patch[zone === 0 ? "left" : "right"] = lighting.color;
    // Check every value before anything is sent.
    roccatPatchLighting(roccatDecodeLightingBlock(new Uint8Array(ROCCAT_LIGHTING_LENGTH)), patch);
    const stored = await this.run(async (generation) => {
      const profile = (await this.readInfo(generation)).sensor.profile;
      const written = await this.writeProfile(profile, generation, true, (_sensor, current) => (
        current ? { lighting: roccatPatchLighting(current, patch) } : null
      ));
      return written.lighting!;
    });
    return this.lightingZones(stored)[zone]!;
  }

  /** Makes onboard profile `profile` (1-based) the one the mouse uses. */
  async setProfile(profile: number): Promise<number> {
    if (!Number.isInteger(profile) || profile < 1 || profile > ROCCAT_PROFILE_COUNT) {
      throw new RangeError(`ROCCAT: profile ${profile} is not 1-${ROCCAT_PROFILE_COUNT}`);
    }
    return this.run(async (generation) => {
      await this.profileEntry(profile, generation);
      await this.command(roccatEncodeActivateProfile(profile), generation, "profile switch");
      const active = (await this.readInfo(generation)).sensor.profile;
      if (active !== profile) throw new Error(`ROCCAT: the mouse still uses profile ${active} after switching to profile ${profile}`);
      return active;
    });
  }

  private lightingZones(lighting: RoccatLighting): MouseLighting[] {
    const mode = MODE_FOR_EFFECT.get(lighting.effect) ?? null;
    return ZONES.map((zone) => ({
      zone,
      modes: LIGHTING_MODES,
      mode,
      color: zone === "Left" ? lighting.left : lighting.right,
      color2: null,
      colorModes: COLOR_MODES,
      dualColorModes: [],
      reactiveModes: SPEED_MODES,
      speeds: LIGHTING_SPEEDS,
      speed: lighting.speed,
      brightness: lighting.brightness,
      brightnessLevels: LIGHTING_BRIGHTNESS,
      brightnessModes: BRIGHTNESS_MODES,
    }));
  }

  private batteryState(battery: RoccatBattery | null): MouseStatus["batteryState"] {
    if (!battery || battery.percent === null) return "Unknown";
    if (battery.charging) return "Charging";
    if (battery.cablePower) return "Full";
    return "Discharging";
  }

  /** Reads the profile in use: DPI stages, sensor, lighting, profiles and battery. */
  async readStatus(): Promise<MouseStatus> {
    const connection = this.connectionType();
    const base: MouseStatus = {
      brand: "ROCCAT",
      name: this.displayName(),
      batteryPercent: null,
      batteryState: "Unknown",
      dpi: 0,
      supportsSeparateDpiAxes: false,
      pollingRateHz: 0,
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: null,
      debounceMs: null,
      sleepTimeout: null,
      angleSnapping: null,
      liftOffDistance: null,
      connectionType: connection,
      connectionDetail: connection === "Wireless" ? "2.4 GHz (Stellar Wireless)" : "Wired USB",
      motionSync: null,
      rippleControl: null,
      firmware: [],
      ui: {
        family: "roccat",
        hideSleepCard: true,
        hideSignalCard: true,
        hideSingleDpi: true,
      },
    };
    const read = await this.run(async (generation) => {
      const info = await this.readInfo(generation);
      const table = await this.readTable(generation);
      const lighting = await this.readLighting(generation);
      // The battery is optional, a close() is not.
      const battery = await this.readBattery(generation).catch((error: unknown) => {
        if (generation !== this.generation) throw error;
        return null;
      });
      return { info, table, lighting, battery };
    }).catch((error: unknown) => error as Error);

    if (read instanceof Error) {
      return {
        ...base,
        ui: {
          ...base.ui,
          settingsReady: false,
          valuesVerified: false,
          statusNote: read instanceof RoccatAsleepError
            ? "The mouse does not answer: move it, or switch it on."
            : `The settings could not be read (${read.message}).`,
        },
      };
    }

    const { info, table, lighting, battery } = read;
    const { sensor } = info;
    const slots = enabledSlots(sensor.stages);
    const activeDpiStage = slots.indexOf(sensor.activeStage);
    // Profiles are picked by slot number, so count up to the last slot in use
    // (the vendor software keeps them contiguous; another tool might not).
    const profileCount = table.reduce((last, entry, index) => (roccatProfileInUse(entry) ? index + 1 : last), 0);
    const zones = this.lightingZones(lighting);
    return {
      ...base,
      batteryPercent: battery?.percent ?? null,
      batteryState: this.batteryState(battery),
      dpi: sensor.stages[sensor.activeStage] ?? 0,
      pollingRateHz: sensor.pollingRateHz ?? 0,
      activeProfile: sensor.profile,
      profileCount,
      debounceMs: sensor.debounceMs,
      angleSnapping: sensor.angleSnapping,
      liftOffDistance: LIFT_OFF_FOR_CODE.get(sensor.liftOff) ?? null,
      supportedLiftOffDistances: ["Low", "High"],
      connectionDetail: `${base.connectionDetail} · onboard profile ${sensor.profile} of ${profileCount}`,
      dpiStages: slots.map((slot) => sensor.stages[slot]!),
      activeDpiStage: activeDpiStage >= 0 ? activeDpiStage : undefined,
      lighting: zones[0],
      lightingZones: zones,
      firmware: [
        `Mouse ${info.mouseFirmware}`,
        ...(info.dongleFirmware ? [`Dongle ${info.dongleFirmware}`] : []),
      ],
      ui: {
        ...base.ui,
        settingsReady: true,
        valuesVerified: true,
        separateLightingZones: true,
        pollingNote: "Stored in the active onboard profile.",
        dpiStageEditor: {
          maxStages: ROCCAT_DPI_STAGE_COUNT,
          countEditable: true,
          minDpi: ROCCAT_DPI_MIN,
          maxDpi: ROCCAT_DPI_MAX,
          stepDpi: ROCCAT_DPI_STEP,
        },
      },
    };
  }
}
