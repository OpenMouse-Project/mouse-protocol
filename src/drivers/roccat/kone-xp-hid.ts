import type { MouseStatus } from "../mouse-types.ts";
import {
  ROCCAT_KONE_XP_ACK,
  ROCCAT_KONE_XP_ACK_DELAY_MS,
  ROCCAT_KONE_XP_DPI_MAX,
  ROCCAT_KONE_XP_DPI_MIN,
  ROCCAT_KONE_XP_DPI_STAGE_COUNT,
  ROCCAT_KONE_XP_DPI_STEP,
  ROCCAT_KONE_XP_NAME,
  ROCCAT_KONE_XP_PID,
  ROCCAT_KONE_XP_POLLING_RATES,
  ROCCAT_KONE_XP_REPORT,
  ROCCAT_KONE_XP_SELECT,
  ROCCAT_KONE_XP_USAGE,
  ROCCAT_KONE_XP_USAGE_PAGE,
  ROCCAT_VENDOR_ID,
  roccatKoneXpButtonMappings,
  roccatKoneXpButtonOptions,
  roccatKoneXpDecodeAck,
  roccatKoneXpDecodeActiveProfile,
  roccatKoneXpDecodeButtons,
  roccatKoneXpDecodeFirmware,
  roccatKoneXpDecodeSettings,
  roccatKoneXpEncodeSelect,
  roccatKoneXpNormaliseFeature,
  roccatKoneXpDpiOptions,
  roccatKoneXpPatchButtons,
  roccatKoneXpPatchPolling,
  roccatKoneXpPatchSettings,
  roccatKoneXpPlanButtonMapping,
  roccatKoneXpPollingCode,
  roccatKoneXpStagePatchIsNoop,
  roccatKoneXpValidateButtonMapping,
  roccatKoneXpValidateDpi,
  type RoccatKoneXpButtons,
  type RoccatKoneXpSettings,
  type RoccatKoneXpStagePatch,
} from "../../roccat/index.ts";

/** Ack polls after a select before giving up: 20 x 150 ms, about 3 s. */
const ACK_POLLS = 20;

/** Feature reports the configuration collection must declare. */
const REQUIRED_FEATURE_IDS = [
  ROCCAT_KONE_XP_REPORT.select,
  ROCCAT_KONE_XP_REPORT.activeProfile,
  ROCCAT_KONE_XP_REPORT.settings,
  ROCCAT_KONE_XP_REPORT.buttons,
];

function hasConfigCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some(
    (collection) =>
      (collection.usagePage === ROCCAT_KONE_XP_USAGE_PAGE
        && collection.usage === ROCCAT_KONE_XP_USAGE
        && REQUIRED_FEATURE_IDS.every((id) => (collection.featureReports ?? []).some((report) => report.reportId === id)))
      || hasConfigCollection(collection.children ?? []),
  );
}

/** A validated 0x06 read: the raw block (id at byte 0) and its decode. */
interface KoneXpBlock {
  raw: Uint8Array;
  settings: RoccatKoneXpSettings;
}

/** A validated 0x07 read: the raw block (id at byte 0) and its decode. */
interface KoneXpButtonsBlock {
  raw: Uint8Array;
  buttons: RoccatKoneXpButtons;
}

/** Enabled stage slots in slot order; position p of `dpiStages` is slot `enabledSlots[p]`. */
function enabledSlots(settings: Pick<RoccatKoneXpSettings, "stageEnabled">): number[] {
  return settings.stageEnabled.flatMap((on, slot) => (on ? [slot] : []));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Offsets where two equal-length records differ, as `0x1d, 0xac`. */
function differingOffsets(a: Uint8Array, b: Uint8Array): string {
  const offsets: string[] = [];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) offsets.push(`0x${index.toString(16)}`);
  }
  return offsets.join(", ");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Slot of the enabled stage at `position` in `dpiStages`; throws when there is none. */
function enabledSlotAt(settings: Pick<RoccatKoneXpSettings, "stageEnabled">, position: number): number {
  const slots = enabledSlots(settings);
  if (!Number.isInteger(position) || position < 0 || position >= slots.length) {
    throw new RangeError(`Kone XP: DPI stage ${position + 1} is not enabled (${slots.length} enabled)`);
  }
  return slots[position]!;
}

/** What one status read got from the mouse; null fields were not read. */
interface KoneXpReading {
  firmware: string | null;
  profile: number | null;
  settings: RoccatKoneXpSettings | null;
  buttons: RoccatKoneXpButtons | null;
  error: string | null;
}

/**
 * ROCCAT Kone XP over its 0xFF01:0x0001 feature-report channel (see
 * `@openmouse/protocol/roccat`, `kone-xp.ts`).
 *
 * A status read is GET 0x09 (firmware) and GET 0x05 (active profile), then
 * for that profile `SET 04 <profile> 80 00` plus the ack poll on GET 0x04 and
 * GET 0x06 (settings), and the same with `90` for GET 0x07 (button map).
 * Every record's header and checksum are checked.
 *
 * Every setter acts on the active profile through one transaction
 * (`writeRecord`, after konexp's write path): a fresh select and read, a
 * patched copy that keeps every byte it does not own, the SET with the whole
 * record (the payload is the bytes after the id), the ack poll, and a fresh
 * read that must match byte for byte before the cache moves. On a mismatch
 * the record read before the write is put back.
 *
 * - 0x06: DPI stages (`setDpiStageValue`, `setDpiStageCount`,
 *   `setActiveDpiStage`; Y follows X on the stages whose X changes) and the polling rate
 *   (`setPollingRate`, code table measured on hardware).
 * - 0x07: one normal-layer button (`setButtonMapping`). Unknown entries show
 *   as `Custom (..)` and are kept; Left always stays "Left click"; setting
 *   Behind Wheel to Disabled also clears its Easy-Shift half while that is
 *   still Profile Cycle.
 *
 * No other report is ever written: no 0x05 (profile switch), 0x08, nor 0x09
 * (factory reset), 0x0a, 0x10, 0x12 or 0x13.
 *
 * Stage positions follow OpenMouse's stage editor: `dpiStages` lists the
 * enabled slots in slot order, so position p is the p-th enabled slot. The
 * count control enables or disables slots at the end of that list.
 */
export class RoccatKoneXpHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private generation = 0;
  /** A `device.open()` still in flight, so `close()` can wait for it. */
  private opening: Promise<void> | null = null;
  /** A `close()` still in flight, so the next `open()` waits for it instead of losing the device to it. */
  private closing: Promise<void> | null = null;
  /** Last 0x06 block read or written and verified; cleared by `close()` and by a failed read. */
  private cached: KoneXpBlock | null = null;
  /** Last 0x07 block read or written and verified; cleared by `close()` and by a failed read. */
  private cachedButtons: KoneXpButtonsBlock | null = null;

  /** Wraps a device the registry has already matched. */
  constructor(device: HIDDevice) {
    this.device = device;
  }

  /** Matches the Kone XP's configuration collection (0xFF01:0x0001 with reports 4, 5, 6 and 7). */
  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === ROCCAT_VENDOR_ID
      && device.productId === ROCCAT_KONE_XP_PID
      && hasConfigCollection(device.collections);
  }

  /**
   * Every value a stage can hold (50..19000 in steps of 50). OpenMouse snaps
   * stage edits onto this list and silently drops a value that is not in it
   * (`applyDpiStageValue` in openmouse `src/device/controller.ts`), so an
   * empty list made every stage-value edit a no-op.
   */
  getDpiOptions(): number[] {
    return roccatKoneXpDpiOptions();
  }

  /** The four rates the polling code can encode (measured, see the codec). */
  getSupportedPollingRates(): number[] {
    return [...ROCCAT_KONE_XP_POLLING_RATES];
  }

  /** Product label for the UI. */
  displayName(): string {
    return ROCCAT_KONE_XP_NAME;
  }

  /** Brand tag reported in MouseStatus. */
  deviceBrand(): MouseStatus["brand"] {
    return "ROCCAT";
  }

  /** Opens the device if it is still closed. */
  open(): Promise<void> {
    return this.openFor(this.generation);
  }

  /**
   * Opens the device for work of `generation`. It first waits for every close
   * in flight (another may start during the wait), and refuses to open once a
   * close has overtaken that work, so a stale task never reopens the device.
   */
  private async openFor(generation: number): Promise<void> {
    // A failed close leaves the device as it is; opening below decides from device.opened.
    while (this.closing) await this.closing.catch(() => undefined);
    this.assertCurrent(generation);
    if (this.device.opened) return;
    this.opening ??= this.device.open().finally(() => { this.opening = null; });
    await this.opening;
  }

  /**
   * Closes the device. Queued and in-flight work is rejected at its next step
   * (nothing more is sent for it), the caches are dropped, and an `open()`
   * that comes after waits for this close to finish.
   */
  async close(): Promise<void> {
    this.generation += 1;
    this.queue = Promise.resolve();
    this.cached = null;
    this.cachedButtons = null;
    const previous = this.closing;
    const closing: Promise<void> = (async () => {
      if (previous) await previous.catch(() => undefined);
      // An open still in flight would otherwise finish after this and leave the handle open.
      if (this.opening) await this.opening.catch(() => undefined);
      if (this.device.opened) await this.device.close();
    })().finally(() => {
      if (this.closing === closing) this.closing = null;
    });
    this.closing = closing;
    await closing;
  }

  /**
   * Serializes device work so a select and its GET cannot interleave with another read.
   * Work queued before a `close()` is rejected instead of reopening the device.
   */
  private run<T>(task: () => Promise<T>): Promise<T> {
    const generation = this.generation;
    const guarded = (): Promise<T> => {
      this.assertCurrent(generation);
      return task();
    };
    const next = this.queue.then(guarded, guarded);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => { setTimeout(resolve, ms); });
  }

  /** Throws when `close()` ran since the transaction started. */
  private assertCurrent(generation: number): void {
    if (generation !== this.generation) throw new Error("Kone XP: the device was closed before the request finished");
  }

  /** GET of one feature report, normalised to the full report with its id at byte 0. */
  private async receive(reportId: number): Promise<Uint8Array> {
    const view = await this.device.receiveFeatureReport(reportId);
    return roccatKoneXpNormaliseFeature(reportId, new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  }

  /**
   * `SET 04 <profile> <request> 00`, then the ack poll on GET 0x04. Like
   * `sendRecord`, it refuses to send once `close()` ran: after a close, new work
   * may already be using the device, and a stale select would cut into it.
   */
  private async selectRecord(profile: number, request: number, generation: number): Promise<void> {
    this.assertCurrent(generation);
    await this.device.sendFeatureReport(ROCCAT_KONE_XP_REPORT.select, roccatKoneXpEncodeSelect(profile, request));
    await this.waitAck(`the select of profile ${profile + 1}`, generation);
  }

  /** Active profile from GET 0x05. */
  private async readActiveProfile(): Promise<number> {
    const profile = roccatKoneXpDecodeActiveProfile(await this.receive(ROCCAT_KONE_XP_REPORT.activeProfile));
    if (profile === null) throw new Error("Kone XP: the active-profile report carried no profile");
    return profile;
  }

  /** Select plus GET of one profile record (0x06 or 0x07). */
  private async readRecord(profile: number, request: number, reportId: number, generation: number): Promise<Uint8Array> {
    await this.selectRecord(profile, request, generation);
    this.assertCurrent(generation);
    return this.receive(reportId);
  }

  /** Select plus GET 0x06 for one profile, validated. */
  private async readBlock(profile: number, generation: number): Promise<KoneXpBlock> {
    const raw = await this.readRecord(profile, ROCCAT_KONE_XP_SELECT.settings, ROCCAT_KONE_XP_REPORT.settings, generation);
    return { raw, settings: roccatKoneXpDecodeSettings(raw, profile) };
  }

  /** Select plus GET 0x07 for one profile, validated. */
  private async readButtonsBlock(profile: number, generation: number): Promise<KoneXpButtonsBlock> {
    const raw = await this.readRecord(profile, ROCCAT_KONE_XP_SELECT.buttons, ROCCAT_KONE_XP_REPORT.buttons, generation);
    return { raw, buttons: roccatKoneXpDecodeButtons(raw, profile) };
  }

  /** Settings of the profile that was active at the last verified read or write, or null. */
  cachedSettings(): RoccatKoneXpSettings | null {
    return this.cached?.settings ?? null;
  }

  /** Button map of the profile that was active at the last verified read or write, or null. */
  cachedButtonMappings(): Record<string, string> | null {
    return this.cachedButtons ? roccatKoneXpButtonMappings(this.cachedButtons.buttons) : null;
  }

  /** One serialized read of firmware, active profile and that profile's settings. */
  private async read(): Promise<KoneXpReading> {
    const generation = this.generation;
    await this.openFor(generation);
    this.assertCurrent(generation);
    const reading: KoneXpReading = { firmware: null, profile: null, settings: null, buttons: null, error: null };
    try {
      reading.firmware = roccatKoneXpDecodeFirmware(await this.receive(ROCCAT_KONE_XP_REPORT.firmware));
    } catch {
      // Firmware is cosmetic; the settings read below decides the status.
    }
    try {
      this.assertCurrent(generation);
      const profile = await this.readActiveProfile();
      reading.profile = profile;
      const block = await this.readBlock(profile, generation);
      this.assertCurrent(generation);
      this.cached = block;
      reading.settings = block.settings;
    } catch (error) {
      this.assertCurrent(generation);
      // No verified block for the active profile now: drop what an earlier read left.
      this.cached = null;
      this.cachedButtons = null;
      reading.error = errorMessage(error);
    }
    if (reading.settings !== null && reading.profile !== null) {
      try {
        this.assertCurrent(generation);
        const buttons = await this.readButtonsBlock(reading.profile, generation);
        this.assertCurrent(generation);
        this.cachedButtons = buttons;
        reading.buttons = buttons.buttons;
      } catch (error) {
        this.assertCurrent(generation);
        this.cachedButtons = null;
        if (reading.error === null) reading.error = errorMessage(error);
      }
    }
    // A read that close() overtook must not hand an old status to the caller.
    this.assertCurrent(generation);
    return reading;
  }

  /**
   * Status snapshot. Opens the device itself (OpenMouse calls this right
   * after connecting). When the settings block cannot be read, the identity
   * still comes back with no DPI or polling value claimed.
   */
  async readStatus(): Promise<MouseStatus> {
    const reading = await this.run(() => this.read());
    return this.toStatus(reading);
  }

  /**
   * Polls GET 0x04 after a SET until the mouse acknowledges: 01 is success,
   * 02 an error, 03 (busy) and anything else is polled again, bounded.
   */
  private async waitAck(what: string, generation: number): Promise<void> {
    let last = -1;
    for (let attempt = 0; attempt < ACK_POLLS; attempt += 1) {
      await this.delay(ROCCAT_KONE_XP_ACK_DELAY_MS);
      this.assertCurrent(generation);
      last = roccatKoneXpDecodeAck(await this.receive(ROCCAT_KONE_XP_REPORT.select));
      if (last === ROCCAT_KONE_XP_ACK.ok) return;
      if (last === ROCCAT_KONE_XP_ACK.error) throw new Error(`Kone XP: the mouse rejected ${what}`);
    }
    throw new Error(`Kone XP: no acknowledgement for ${what} (last status 0x${last.toString(16).padStart(2, "0")})`);
  }

  /** SET of a full record (id at byte 0; the payload is the bytes after it), then the ack poll. */
  private async sendRecord(block: Uint8Array, what: string, generation: number): Promise<void> {
    this.assertCurrent(generation);
    await this.device.sendFeatureReport(block[0]!, block.slice(1));
    await this.waitAck(`the ${what} write for profile ${block[2]! + 1}`, generation);
  }

  /**
   * The serialized write transaction behind every setter: GET 0x05, a fresh
   * validated `read` of the active profile, `build` (which validates its own
   * arguments and returns the full record to write, or null), SET, ack, read
   * back, and a byte-for-byte compare. An unchanged record sends nothing. On a
   * mismatch the record read before the write is written back and the call
   * fails. `keep` only ever receives a verified record: the fresh read is kept
   * at once, so a `build` that refuses still leaves the cache on the mouse's
   * current block. If GET 0x05 fails, no record SET is sent and both caches are
   * dropped; if the fresh read fails, no record SET is sent and that record's
   * cache is dropped.
   */
  private writeRecord<T extends { raw: Uint8Array }>(
    what: string,
    report: number,
    read: (profile: number, generation: number) => Promise<T>,
    build: (before: T) => Uint8Array | null,
    keep: (verified: T) => void,
  ): Promise<T> {
    return this.run(async () => {
      const generation = this.generation;
      await this.openFor(generation);
      this.assertCurrent(generation);
      let profile: number;
      try {
        profile = await this.readActiveProfile();
      } catch (error) {
        // The active profile is unknown, so neither cache can be tied to it.
        this.assertCurrent(generation);
        this.cached = null;
        this.cachedButtons = null;
        throw error;
      }
      this.assertCurrent(generation);
      this.dropOtherProfiles(profile);
      let before: T;
      try {
        before = await read(profile, generation);
      } catch (error) {
        // No verified record of the active profile now; no SET has been sent.
        this.assertCurrent(generation);
        this.dropCache(report, generation);
        throw error;
      }
      this.assertCurrent(generation);
      keep(before);
      const next = build(before);
      if (next === null || sameBytes(next, before.raw)) return before;
      try {
        await this.sendRecord(next, what, generation);
      } catch (error) {
        // Once the SET may have gone out, no failure of its ack (an error status,
        // busy until the poll gives up, a failed GET 0x04) tells what the mouse
        // stored: whether 0x02 means "nothing stored" is not established. So the
        // record is reported unknown and its cache dropped instead of kept.
        // After a close() the caches are gone already and the close is the error.
        if (generation !== this.generation) throw error;
        throw this.unknownRecord(what, before.raw, generation, error);
      }
      let after: T | null = null;
      let found = "";
      try {
        after = await read(profile, generation);
      } catch (error) {
        found = `no valid read (${errorMessage(error)})`;
      }
      // A close() during the read-back ends the write here: no cache update and no rollback.
      this.assertCurrent(generation);
      if (after !== null) {
        if (sameBytes(after.raw, next)) {
          keep(after);
          return after;
        }
        found = `bytes ${differingOffsets(after.raw, next)} differ`;
      }
      const mismatch = `the ${what} read back after the write did not match what was written (${found})`;
      try {
        await this.sendRecord(before.raw, what, generation);
      } catch (error) {
        if (generation !== this.generation) throw error;
        throw this.unknownRecord(what, before.raw, generation, error, `${mismatch}, and writing the previous block back was not confirmed`);
      }
      let check: T;
      try {
        check = await read(profile, generation);
      } catch (error) {
        if (generation !== this.generation) throw error;
        throw this.unknownRecord(what, before.raw, generation, error, `${mismatch}; the previous block was written back but could not be read again`);
      }
      this.assertCurrent(generation);
      let restored: string;
      if (sameBytes(check.raw, before.raw)) {
        // Verified again just now, so the cache holds this profile's record as it stands.
        keep(check);
        restored = "the previous block was written back and read back unchanged";
      } else {
        // The mouse holds neither block: the cached one no longer describes it.
        this.dropCache(report, generation);
        restored = `the previous block was written back but reads back different (bytes ${differingOffsets(check.raw, before.raw)}); read the device again`;
      }
      throw new Error(`Kone XP: the ${what} read back after the write does not match what was written (${found}); ${restored}`);
    });
  }

  /**
   * The error for a write whose outcome on the mouse is not known. Drops the
   * cache of that record (when no close() overtook the write) so nothing keeps
   * presenting a value the mouse may no longer hold.
   */
  private unknownRecord(what: string, record: Uint8Array, generation: number, cause: unknown, context?: string): Error {
    this.dropCache(record[0]!, generation);
    const lead = context ?? `the ${what} write for profile ${record[2]! + 1} may have been sent but was not confirmed`;
    return new Error(`Kone XP: ${lead} (${errorMessage(cause)}); the ${what} stored on the mouse is unknown, read the device again`);
  }

  /** Drops the cache of one record type (0x06 or 0x07), unless a close() already did. */
  private dropCache(report: number, generation: number): void {
    if (generation !== this.generation) return;
    if (report === ROCCAT_KONE_XP_REPORT.settings) this.cached = null;
    else this.cachedButtons = null;
  }

  /** Drops a cached block of a profile other than `profile`: the mouse switched profiles since it was read. */
  private dropOtherProfiles(profile: number): void {
    if (this.cached !== null && this.cached.raw[2] !== profile) this.cached = null;
    if (this.cachedButtons !== null && this.cachedButtons.raw[2] !== profile) this.cachedButtons = null;
  }

  /** 0x06 writes; returns the verified settings. */
  private async writeSettings(build: (before: KoneXpBlock) => Uint8Array | null): Promise<RoccatKoneXpSettings> {
    const block = await this.writeRecord("settings", ROCCAT_KONE_XP_REPORT.settings, (profile, generation) => this.readBlock(profile, generation), build, (verified) => {
      this.cached = verified;
    });
    return block.settings;
  }

  /** DPI setters: `plan` returns the stage fields to write; an unchanged plan sends nothing. */
  private writeStages(plan: (settings: RoccatKoneXpSettings) => RoccatKoneXpStagePatch): Promise<RoccatKoneXpSettings> {
    return this.writeSettings((before) => {
      const patch = plan(before.settings);
      const next = roccatKoneXpPatchSettings(before.raw, patch);
      return roccatKoneXpStagePatchIsNoop(before.settings, patch) ? null : next;
    });
  }

  /**
   * Sets the active profile's polling rate (125, 250, 500 or 1000 Hz) through
   * the 0x06 write path: only byte 0x1d and the checksum change. The code
   * table was measured on hardware. Returns the rate read back.
   */
  async setPollingRate(hz: number): Promise<number> {
    roccatKoneXpPollingCode(hz);
    const settings = await this.writeSettings((before) => roccatKoneXpPatchPolling(before.raw, hz));
    return settings.pollingRateHz ?? hz;
  }

  /** Sets the DPI of the stage at `position` in `dpiStages` (an enabled slot). Returns the DPI written. */
  async setDpiStageValue(position: number, dpi: number): Promise<number> {
    roccatKoneXpValidateDpi(dpi);
    const settings = await this.writeStages((current) => {
      const dpiX = current.dpiX.slice();
      dpiX[enabledSlotAt(current, position)] = dpi;
      return { stageMask: current.stageMask, activeStage: current.activeStage, dpiX };
    });
    const slot = enabledSlots(settings)[position];
    return slot === undefined ? dpi : settings.dpiX[slot]!;
  }

  /** Makes the stage at `position` in `dpiStages` the active one. Returns the position. */
  async setActiveDpiStage(position: number): Promise<number> {
    await this.writeStages((current) => (
      { stageMask: current.stageMask, activeStage: enabledSlotAt(current, position), dpiX: current.dpiX }
    ));
    return position;
  }

  /**
   * Enables the first `count` stages of the list. Shrinking keeps the first
   * `count` enabled slots and moves the active stage to the last kept one when
   * it was cut. Growing enables the next disabled slots after the last enabled
   * one, keeping their stored DPI (an unset slot takes the last enabled
   * value); a mask whose free slots lie only before an enabled one cannot grow
   * at the end of the list and is refused. Returns the count written.
   */
  async setDpiStageCount(count: number): Promise<number> {
    if (!Number.isInteger(count) || count < 1 || count > ROCCAT_KONE_XP_DPI_STAGE_COUNT) {
      throw new RangeError(`Kone XP: stage count ${count} out of range 1..${ROCCAT_KONE_XP_DPI_STAGE_COUNT}`);
    }
    await this.writeStages((current) => {
      if (current.stageMask & ~((1 << ROCCAT_KONE_XP_DPI_STAGE_COUNT) - 1)) {
        // Bits above the five stages have no known meaning; rebuilding the mask would drop them.
        throw new RangeError(`Kone XP: stage mask 0x${current.stageMask.toString(16)} has bits beyond the ${ROCCAT_KONE_XP_DPI_STAGE_COUNT} stages; not changing it`);
      }
      const slots = enabledSlots(current);
      const dpiX = current.dpiX.slice();
      let keep: number[];
      if (count <= slots.length) {
        keep = slots.slice(0, count);
      } else {
        const last = slots.at(-1) ?? -1;
        const free = Array.from({ length: ROCCAT_KONE_XP_DPI_STAGE_COUNT }, (_, slot) => slot).filter((slot) => slot > last);
        if (free.length < count - slots.length) {
          throw new RangeError(`Kone XP: cannot enable ${count} stages at the end of the list; the free slots come before an enabled one`);
        }
        const added = free.slice(0, count - slots.length);
        const fill = slots.length > 0 ? current.dpiX[slots.at(-1)!]! : current.dpiX[current.activeStage]!;
        for (const slot of added) if (dpiX[slot] === 0) dpiX[slot] = fill;
        keep = [...slots, ...added];
      }
      const stageMask = keep.reduce((mask, slot) => mask | (1 << slot), 0);
      const activeStage = keep.includes(current.activeStage) ? current.activeStage : keep.at(-1)!;
      return { stageMask, activeStage, dpiX };
    });
    return count;
  }

  /**
   * Reassigns one physical button on the active profile's normal layer.
   * Unknown stored entries stay in place unless that button is the one being
   * changed. Setting "Behind Wheel" to Disabled also clears a Profile Cycle
   * mapping on the Easy-Shift half of the same button.
   */
  async setButtonMapping(button: string, action: string): Promise<void> {
    // Validate the names before touching the device, same as the DPI setters.
    roccatKoneXpValidateButtonMapping(button, action);
    await this.writeRecord(
      "button map",
      ROCCAT_KONE_XP_REPORT.buttons,
      (profile, generation) => this.readButtonsBlock(profile, generation),
      (before) => roccatKoneXpPatchButtons(before.raw, roccatKoneXpPlanButtonMapping(before.buttons, button, action)),
      (verified) => { this.cachedButtons = verified; },
    );
  }

  /**
   * Maps a reading onto MouseStatus. A validated settings block turns the
   * Sensitivity and Report-rate cards on (`settingsReady`): the stage editor
   * and the rate slider edit through the setters above, and `hideSingleDpi`
   * removes the free DPI box (there is no `setDpi`).
   * Without a validated block the status stays identity-only and no card is
   * shown. The count control is offered only after a validated read.
   */
  private toStatus(reading: KoneXpReading): MouseStatus {
    const settings = reading.settings;
    const enabled = settings ? enabledSlots(settings) : [];
    const dpi = settings ? settings.dpiX[settings.activeStage]! : 0;
    const pollingRateHz = settings?.pollingRateHz ?? 0;
    const verified = settings !== null && dpi > 0 && pollingRateHz > 0;
    const activeIndex = settings ? enabled.indexOf(settings.activeStage) : -1;
    const profile = reading.profile === null ? null : reading.profile + 1;
    const statusNote = settings
      ? "DPI stages, the active stage, the polling rate and the button map are read from and written to the active onboard profile."
      : `The profile settings could not be read (${reading.error ?? "no reply"}), so DPI and polling rate are not shown.`;
    const buttonMappings = reading.buttons ? roccatKoneXpButtonMappings(reading.buttons) : undefined;
    const buttonOptions = reading.buttons ? roccatKoneXpButtonOptions() : undefined;
    return {
      brand: "ROCCAT",
      name: ROCCAT_KONE_XP_NAME,
      ui: {
        family: "roccat-kone-xp",
        settingsReady: verified,
        valuesVerified: verified,
        hideProcessingCard: true,
        hideSleepCard: true,
        hideSignalCard: true,
        hideSingleDpi: true,
        dpiStageEditor: {
          maxStages: ROCCAT_KONE_XP_DPI_STAGE_COUNT,
          countEditable: verified,
          minDpi: ROCCAT_KONE_XP_DPI_MIN,
          maxDpi: ROCCAT_KONE_XP_DPI_MAX,
          stepDpi: ROCCAT_KONE_XP_DPI_STEP,
        },
        pollingNote: "Stored in the active onboard profile.",
        statusNote,
      },
      batteryPercent: null,
      batteryState: "Unknown",
      dpi,
      supportsSeparateDpiAxes: false,
      pollingRateHz,
      supportedPollingRates: this.getSupportedPollingRates(),
      activeProfile: profile,
      debounceMs: null,
      sleepTimeout: null,
      angleSnapping: null,
      liftOffDistance: null,
      // An empty list keeps the lift-off/sensor card hidden: nothing here reads it.
      supportedLiftOffDistances: [],
      connectionType: "Wired",
      connectionDetail: profile === null ? "Wired USB" : `Wired USB · onboard profile ${profile} of 5`,
      motionSync: null,
      rippleControl: null,
      dpiStages: verified && enabled.length > 0 ? enabled.map((stage) => settings!.dpiX[stage]!) : undefined,
      activeDpiStage: verified && activeIndex >= 0 ? activeIndex : undefined,
      buttonMappings,
      buttonOptions,
      // Left is locked to "Left click" by the codec; the card greys it out.
      fixedButtons: buttonMappings ? ["Left"] : undefined,
      firmware: reading.firmware ? [reading.firmware] : [],
    };
  }
}
