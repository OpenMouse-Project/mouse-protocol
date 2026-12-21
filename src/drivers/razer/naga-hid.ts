import type { MouseStatus } from "../mouse-types.ts";
import { RazerHidClient } from "./hid.ts";
import {
  NAGA_V2_HYPERSPEED_BUTTON_CONTROLS,
  NAGA_V2_HYPERSPEED_BUTTON_MAPPINGS,
  RAZER_BUTTON_CONTROL_LABEL,
  RAZER_HYPERSHIFT_LAYER,
  RAZER_LOCKED_BUTTON_CONTROL,
  RAZER_STANDARD_LAYER,
  RazerProtocolError,
  razerButtonActionMatches,
  razerButtonRecordIsFor,
  razerDecodeNagaButtonAction,
  razerKeyLabel,
  razerReadButtonMappingCommand,
  razerSetNagaButtonCommand,
  razerSetNagaKeyboardCommand,
  type RazerButtonControl,
  type RazerButtonMapping,
  type RazerCommand,
  type RazerKeyAction,
  type RazerToggleControl,
} from "@openmouse/protocol/razer";

/** Naga V2 HyperSpeed on its stock HyperSpeed receiver. */
export const NAGA_V2_HYPERSPEED_PRODUCT_ID = 0x00b4;

/** Re-sends of a read whose reply named a different control. */
const RECORD_READ_ATTEMPTS = 3;

/**
 * Controls left unread by the first pass (a timeout, a busy mouse) that each
 * later status read retries. A few per refresh keeps a refresh short while
 * still filling the card in within a few seconds.
 */
const RETRIES_PER_REFRESH = 3;

/**
 * Hypershift controls read per status refresh. Each read costs about 110 ms on
 * the receiver, so reading both layers at connect took 5.4 s on hardware.
 * Standard is read whole at connect (about 3 s) so the card opens complete, and
 * Hypershift fills in over the next two refreshes.
 */
const HYPERSHIFT_READS_PER_REFRESH = 10;

interface LayerState {
  mappings: Record<string, string>;
  /** Controls whose read failed in transport, as opposed to a record nothing here names. */
  unread: Set<RazerButtonControl>;
}

/**
 * The Naga V2 HyperSpeed: everything the shared Razer client does, plus the
 * twenty-one controls on both layers.
 *
 * Kept off the shared client on purpose. The registry's `buttonMapping` flag
 * would hand this mouse the Viper's four controls and its toggle payloads,
 * whose ids this mouse uses for other buttons, and adding a keyboard write to
 * the shared client would offer keys to every model that carries the flag.
 *
 * Three things differ from the Viper V3 Pro, all settled on firmware 1.1:
 *
 * - The layer argument of a read is honoured: the Hypershift layer comes back
 *   with its own keys, so both layers are read rather than only remembered.
 * - The layer byte a reply echoes is not: it reports whichever layer was
 *   written last. Replies are matched on profile and control only, and a write
 *   is confirmed by its action bytes.
 * - The write is honoured on both `0x10` and `0x1f` (F13 and F16 each played
 *   from a side button), so the shared write command, pinned to `0x10`, is used
 *   unchanged.
 */
export class RazerNagaHidClient extends RazerHidClient {
  // Read once per connection, then kept in step with this client's own writes.
  // Nothing else on the host changes them while the panel is open, and two
  // layers of twenty-one controls is too many exchanges for every refresh.
  private readonly layers = new Map<number, LayerState>();
  // One read pass per layer at a time: a second status read waits for the
  // first instead of doubling the exchanges, and a write waits for it so the
  // pass cannot store a value read before the write landed.
  private readonly reads = new Map<number, Promise<void>>();
  // Bumped by close(), so a pass still running for the old connection does
  // not repopulate the cache afterwards.
  private generation = 0;

  static override isSupported(device: HIDDevice): boolean {
    return device.productId === NAGA_V2_HYPERSPEED_PRODUCT_ID && RazerHidClient.isSupported(device);
  }

  override async close(): Promise<void> {
    this.generation += 1;
    this.layers.clear();
    this.reads.clear();
    await super.close();
  }

  override async readStatus(): Promise<MouseStatus> {
    const connecting = !this.layers.has(RAZER_STANDARD_LAYER);
    const status = await super.readStatus();
    const standard = await this.readButtonMappings(RAZER_STANDARD_LAYER);
    // Hypershift waits for the refresh after connect, then arrives in batches.
    if (standard && !connecting) await this.fill(RAZER_HYPERSHIFT_LAYER, HYPERSHIFT_READS_PER_REFRESH);
    const hypershift = this.mappingsFor(RAZER_HYPERSHIFT_LAYER);
    return {
      ...status,
      ui: { ...status.ui, showAdvancedSection: status.ui?.showAdvancedSection === true || standard !== null },
      razerButtonMappings: standard ?? undefined,
      razerHypershiftMappings: hypershift ?? undefined,
      razerHypershiftWritable: standard !== null,
      razerButtonOptions: [...NAGA_V2_HYPERSPEED_BUTTON_MAPPINGS],
      razerButtonControls: [...NAGA_V2_HYPERSPEED_BUTTON_CONTROLS],
    };
  }

  /**
   * One layer's controls, keyed by control name. A record nothing here can
   * name (a macro, say) is shown as "Unrecognised action (…)" with its bytes,
   * so the control stays visible without being relabelled, and the driver
   * never writes it. A control whose read failed is left out and retried on
   * later calls. Null while no control on the layer has answered.
   */
  override async readButtonMappings(layer: number = RAZER_STANDARD_LAYER): Promise<Record<string, string> | null> {
    await this.fill(layer, this.layers.has(layer) ? RETRIES_PER_REFRESH : Infinity);
    return this.mappingsFor(layer);
  }

  private mappingsFor(layer: number): Record<string, string> | null {
    const mappings = this.layers.get(layer)?.mappings;
    return mappings && Object.keys(mappings).length > 0 ? { ...mappings } : null;
  }

  /** Reads up to `budget` of the layer's controls not yet answered, first come first. */
  private async fill(layer: number, budget: number): Promise<void> {
    // A pass registers itself before it yields, so looping until none is in
    // flight leaves exactly one caller to start the next.
    for (let pending = this.reads.get(layer); pending; pending = this.reads.get(layer)) await pending;
    const unread = this.layers.get(layer)?.unread ?? new Set(layerControls(layer));
    if (unread.size > 0) await this.runRead(layer, [...unread].slice(0, budget));
  }

  private runRead(layer: number, controls: readonly RazerButtonControl[]): Promise<void> {
    const generation = this.generation;
    const run = (async () => {
      const results: Array<[RazerButtonControl, string | null]> = [];
      for (const control of controls) {
        const record = await this.readRecord(control, layer).catch(() => null);
        results.push([control, record ? labelForRecord(record) : null]);
      }
      if (generation !== this.generation) return;
      const next = this.layers.get(layer) ?? { mappings: {}, unread: new Set(layerControls(layer)) };
      for (const [control, label] of results) {
        if (label) {
          next.mappings[control] = label;
          next.unread.delete(control);
        } else {
          // To the back of the queue, so controls that keep failing cannot
          // take every retry batch from ones that failed only once.
          next.unread.delete(control);
          next.unread.add(control);
        }
      }
      this.layers.set(layer, next);
    })();
    const tracked = run.finally(() => {
      if (this.reads.get(layer) === tracked) this.reads.delete(layer);
    });
    this.reads.set(layer, tracked);
    return tracked;
  }

  override async setButtonMapping(
    control: RazerButtonControl,
    mapping: RazerButtonMapping,
    layer: number = RAZER_STANDARD_LAYER,
  ): Promise<RazerButtonMapping> {
    await this.writeConfirmed(control, layer, razerSetNagaButtonCommand(control, mapping, layer), mapping);
    return mapping;
  }

  async setKeyboardMapping(
    control: RazerButtonControl,
    key: RazerKeyAction,
    layer: number = RAZER_STANDARD_LAYER,
  ): Promise<string> {
    const label = razerKeyLabel(key);
    await this.writeConfirmed(control, layer, razerSetNagaKeyboardCommand(control, key, layer), label);
    return label;
  }

  /**
   * The shared client's two-state controls are the Viper V3 Pro's, with that
   * model's payloads. On this mouse the same ids are other buttons (`0x09` is
   * wheel up), so the inherited write is refused rather than sent.
   */
  override async setToggleControl(control: RazerToggleControl, _label: string): Promise<string> {
    throw new Error(`The Naga V2 HyperSpeed has no two-state ${String(control)} control; set it as a button instead.`);
  }

  /**
   * Writes, then reads the same control and layer back and compares every
   * action byte. Not a formality: the Viper V3 Pro's equivalent write can be
   * acknowledged and change nothing. A lost or stale acknowledgement is not a
   * failure in itself, since the read-back is the proof either way. Whatever the
   * read-back holds becomes the cached value, so a refused write shows what the
   * mouse kept rather than what was asked for.
   */
  private async writeConfirmed(control: RazerButtonControl, layer: number, command: RazerCommand, label: string): Promise<void> {
    // Every pass, not just the one running now: a reader waiting on the same
    // pass can start the next one first, and that pass must not read this
    // control before the write and store the old value after it.
    for (let pending = this.reads.get(layer); pending; pending = this.reads.get(layer)) await pending;
    try {
      await this.request(command);
    } catch (error) {
      if (!(error instanceof RazerProtocolError && error.stale)) throw error;
    }
    let record: Uint8Array;
    try {
      record = await this.readRecord(control, layer);
    } catch (error) {
      this.layers.get(layer)?.unread.add(control);
      throw error;
    }
    const confirmed = razerButtonActionMatches(command, record);
    this.remember(control, layer, confirmed ? label : labelForRecord(record));
    if (!confirmed) {
      throw new Error(
        `The mouse kept ${labelForRecord(record)} for ${RAZER_BUTTON_CONTROL_LABEL[control]} instead of ${label}.`,
      );
    }
  }

  private remember(control: RazerButtonControl, layer: number, label: string): void {
    const state = this.layers.get(layer);
    if (!state) return;
    state.mappings[control] = label;
    state.unread.delete(control);
  }

  /**
   * One control's 10-byte record. A reply naming another control is a late
   * answer to an earlier read, so the read is sent again rather than trusted.
   * The layer byte is not checked — see the class note.
   */
  private async readRecord(control: RazerButtonControl, layer: number): Promise<Uint8Array> {
    let reply: Uint8Array | null = null;
    for (let attempt = 0; attempt < RECORD_READ_ATTEMPTS; attempt += 1) {
      reply = await this.request(razerReadButtonMappingCommand(control, layer));
      if (razerButtonRecordIsFor(reply, control)) return reply;
    }
    throw new Error(
      `The mouse did not return a button record for ${RAZER_BUTTON_CONTROL_LABEL[control]} (last reply ${hex(reply ?? new Uint8Array())}).`,
    );
  }
}

/** Left Click is fixed, so its Hypershift slot is never read or offered. */
function layerControls(layer: number): RazerButtonControl[] {
  return NAGA_V2_HYPERSPEED_BUTTON_CONTROLS.filter((control) => layer === RAZER_STANDARD_LAYER || control !== RAZER_LOCKED_BUTTON_CONTROL);
}

/** A record's label, or its action bytes when nothing here can name it. */
function labelForRecord(record: Uint8Array): string {
  const label = razerDecodeNagaButtonAction(record);
  if (label) return label;
  let end = record.length;
  while (end > 4 && record[end - 1] === 0) end -= 1;
  return `Unrecognised action (${hex(record.subarray(3, end))})`;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(" ");
}
