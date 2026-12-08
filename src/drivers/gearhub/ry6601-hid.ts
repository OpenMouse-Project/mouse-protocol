import type { MouseStatus } from "../mouse-types.ts";
import {
  DONGLE_CMD,
  GEARHUB_BLUETOOTH_BATTERY,
  GEARHUB_BLUETOOTH_ENVELOPE,
  GEARHUB_BLUETOOTH_REPORT_ID,
  GEARHUB_BLUETOOTH_REPORT_SIZE,
  GEARHUB_BLUETOOTH_SLEEPING,
  GEARHUB_BLUETOOTH_USAGE,
  GEARHUB_BLUETOOTH_USAGE_PAGE,
  GEARHUB_MAX_DPI_STAGES,
  GEARHUB_REPORT_ID,
  GEARHUB_REPORT_SIZE,
  GEARHUB_RY6601_PRODUCTS,
  GEARHUB_VENDOR_ID,
  TARGET_MOUSE,
  gearHubBluetoothPacket,
  type GearHubRy6601Transport,
} from "@openmouse/protocol/gearhub";
import {
  RY6601_BUTTON_ACTIONS,
  RY6601_CMD,
  RY6601_FALLBACK_PROFILE,
  RY6601_RATES,
  RY6601_SLEEP_OPTIONS,
  decodeRy6601ButtonAction,
  encodeRy6601ButtonAction,
  encodeRy6601Command,
  encodeRy6601SetAngleSnapping,
  encodeRy6601SetDebounce,
  encodeRy6601SetDpi,
  encodeRy6601SetKey,
  encodeRy6601SetReportRate,
  encodeRy6601SetRippleControl,
  encodeRy6601SetSleep24g,
  encodeRy6601SetSleepBt,
  formatRy6601UsbVersion,
  isRy6601Unanswered,
  parseRy6601AllParams,
  parseRy6601Dpi,
  parseRy6601Identity,
  ry6601ProfileFor,
  type Ry6601AllParams,
  type Ry6601DpiStage,
  type Ry6601Profile,
} from "@openmouse/protocol/gearhub/ry6601";
import type { GearHubDongleStatus } from "./hid.ts";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const RELAY_TARGET_NONE = 0x00;
const RELAY_ATTEMPTS = 3;
const BLUETOOTH_TIMEOUT_MS = 3000;
const BLUETOOTH_WRITE_ACK = 0x66;
const BLUETOOTH_WRITE_ACK_WAIT_MS = 600;

/**
 * RongYuan RY6601 / CH585 (`0x50xx`) WebHID driver on VID 0x3151.
 *
 * Handles the individual-command protocol (`0x9F` all params, `0x90`/`0x10`
 * DPI table, `0x81`/`0x00` keymatrix, `0x08` rate, `0x04` debounce,
 * `0x06`/`0x07` sleep timers, `0x12` angle snap, `0x13` ripple) over:
 * - USB cable (`3151:5043`, direct 64-byte feature report on `0xFFFF:0x0002`)
 * - 2.4 GHz receiver (`3151:5045`, standard `0xF6 0x05` / `0xF7` / `0xFC` relay)
 * - Bluetooth (`3151:503C`, `0xFF55:0x0202`, report ID 6, 65-byte input/output
 *   with `0x55` command envelope, `0x66` write ACKs, and `0x77` battery poll)
 *
 * Because these ODM product ids are shared across brands, writes are refused
 * until `readStatus()` resolves a verified `0x8F` device id (e.g. `3854` for
 * the Xinmeng M3). Every write reads back from the mouse to confirm retention.
 */
export class GearHubRy6601HidClient {
  device: HIDDevice;
  currentProfile = 0;

  private readonly transportEntry: GearHubRy6601Transport | undefined;
  private resolvedProfile: Ry6601Profile | null = null;
  private visibleDpiSlots: number[] | null = null;
  private targetSelected = false;
  private queue: Promise<unknown> = Promise.resolve();

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  constructor(device: HIDDevice) {
    this.device = device;
    this.transportEntry = GEARHUB_RY6601_PRODUCTS.get(device.productId);
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== GEARHUB_VENDOR_ID) return false;
    const entry = GEARHUB_RY6601_PRODUCTS.get(device.productId);
    if (!entry) return false;
    const bluetooth = entry.transport === "bluetooth";
    const hasControl = (collections: readonly HIDCollectionInfo[]): boolean =>
      collections.some(
        (collection) =>
          (collection.usagePage === (bluetooth ? GEARHUB_BLUETOOTH_USAGE_PAGE : 0xffff) &&
            collection.usage === (bluetooth ? GEARHUB_BLUETOOTH_USAGE : 0x02)) ||
          hasControl(collection.children ?? []),
      );
    return hasControl(device.collections);
  }

  get transport(): "dongle" | "direct" | "bluetooth" {
    return this.transportEntry?.transport ?? "direct";
  }

  private get activeProfile(): Ry6601Profile {
    return this.resolvedProfile ?? RY6601_FALLBACK_PROFILE;
  }

  get supportedPollingRates(): number[] {
    const profile = this.activeProfile;
    const ceiling = Math.min(profile.maxPollingHz, this.transportEntry?.maxPollingHz ?? 1000);
    return RY6601_RATES.filter((hz) => hz <= ceiling);
  }

  getDpiOptions(): number[] {
    const { minDpi, maxDpi, dpiStep } = this.activeProfile;
    return Array.from(
      { length: Math.floor((maxDpi - minDpi) / dpiStep) + 1 },
      (_, index) => minDpi + index * dpiStep,
    );
  }

  getDebounceMaxMs(): number {
    return this.activeProfile.debounceMaxMs;
  }

  getDebounceOptions(): number[] {
    const { debounceMinMs, debounceMaxMs } = this.activeProfile;
    return Array.from(
      { length: debounceMaxMs - debounceMinMs + 1 },
      (_, index) => debounceMinMs + index,
    );
  }

  getSleepOptions(): number[] {
    return [...RY6601_SLEEP_OPTIONS];
  }

  getButtonOptions(): string[] {
    return RY6601_BUTTON_ACTIONS.map(([label]) => label);
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    await this.enqueue(async () => {
      if (this.device.opened) await this.device.close();
    });
  }

  // ---------------------------------------------------------------------------
  // Raw feature-report I/O & 2.4 GHz receiver relay
  // ---------------------------------------------------------------------------

  private async rawSend(bytes: readonly number[] | Uint8Array): Promise<void> {
    const buf = new Uint8Array(GEARHUB_REPORT_SIZE);
    buf.set(
      bytes instanceof Uint8Array
        ? bytes.subarray(0, GEARHUB_REPORT_SIZE)
        : bytes.slice(0, GEARHUB_REPORT_SIZE),
    );
    await this.device.sendFeatureReport(GEARHUB_REPORT_ID, buf);
  }

  private async rawRead(): Promise<Uint8Array> {
    const view = await this.device.receiveFeatureReport(GEARHUB_REPORT_ID);
    return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  }

  private async pollStatusLocked(): Promise<GearHubDongleStatus> {
    await this.rawSend([DONGLE_CMD.GET_STATUS]);
    await delay(15);
    const r = await this.rawRead();
    return {
      canRead: r[0] === 1,
      keyboardBattery: r[1],
      mouseBattery: r[2],
      keyboardOnline: r[3] === 0,
      mouseOnline: r[4] === 0,
      canSend: r[5] === 1,
    };
  }

  async readDongleStatus(): Promise<GearHubDongleStatus> {
    return this.enqueue(async () => {
      await this.open();
      return this.pollStatusLocked();
    });
  }

  private async selectMouseLocked(): Promise<void> {
    if (this.targetSelected) return;
    await this.rawSend([DONGLE_CMD.SELECT_TARGET, TARGET_MOUSE]);
    await delay(50);
    this.targetSelected = true;
  }

  private async releaseRelayLocked(): Promise<void> {
    try {
      await this.rawSend([DONGLE_CMD.SELECT_TARGET, RELAY_TARGET_NONE]);
      await delay(20);
    } catch {
      // Best-effort release; surface the original relay error.
    }
    this.targetSelected = false;
  }

  private async waitReadyLocked(direction: "send" | "read"): Promise<boolean> {
    for (let attempt = 0; attempt < 8; attempt++) {
      await delay(100);
      const status = await this.pollStatusLocked();
      if (direction === "send" ? status.canSend : status.canRead) return true;
    }
    return false;
  }

  private verifyReply(
    resp: Uint8Array,
    req: Uint8Array,
    cmd: number,
    echoes: boolean,
  ): Uint8Array {
    if (resp.length < GEARHUB_REPORT_SIZE) {
      throw new Error(
        `RY6601 command 0x${cmd.toString(16)} returned ${resp.length} bytes, expected ${GEARHUB_REPORT_SIZE}.`,
      );
    }
    if (isRy6601Unanswered(resp, req)) {
      throw new Error(`RY6601 command 0x${cmd.toString(16)} was not answered.`);
    }
    if (echoes && resp[0] !== cmd) {
      throw new Error(
        `RY6601 command 0x${cmd.toString(16)} answered with id 0x${resp[0].toString(16)}.`,
      );
    }
    if (!echoes && resp[0] >= 0x80) {
      throw new Error(`RY6601 command 0x${cmd.toString(16)} returned a stale command reply.`);
    }
    return resp;
  }

  // ---------------------------------------------------------------------------
  // Bluetooth report-6 input/output I/O
  // ---------------------------------------------------------------------------

  private requestBluetoothLocked<T>(
    request: Uint8Array<ArrayBuffer>,
    decode: (packet: Uint8Array) => T | null,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.device.removeEventListener("inputreport", onReport);
      };
      const onReport = (event: HIDInputReportEvent) => {
        if (event.reportId !== GEARHUB_BLUETOOTH_REPORT_ID) return;
        const packet = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
        if (packet.length !== GEARHUB_BLUETOOTH_REPORT_SIZE) return;
        try {
          const result = decode(packet);
          if (result === null) return;
          cleanup();
          resolve(result);
        } catch (error) {
          cleanup();
          reject(error);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("RY6601 Bluetooth did not answer. Move the mouse and retry."));
      }, BLUETOOTH_TIMEOUT_MS);
      this.device.addEventListener("inputreport", onReport);
      this.device.sendReport(GEARHUB_BLUETOOTH_REPORT_ID, request).catch((error) => {
        cleanup();
        reject(error);
      });
    });
  }

  private exchangeBluetoothLocked(
    req: Uint8Array,
    cmd: number,
    echoes: boolean,
  ): Promise<Uint8Array> {
    return this.requestBluetoothLocked(gearHubBluetoothPacket(req), (packet) => {
      if (packet[0] !== GEARHUB_BLUETOOTH_ENVELOPE) return null;
      const reply = packet.slice(1);
      if (echoes && reply[0] !== cmd) return null;
      return this.verifyReply(reply, req, cmd, echoes);
    });
  }

  private async writeBluetoothLocked(frame: Uint8Array): Promise<void> {
    const packet = gearHubBluetoothPacket(frame);
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.device.removeEventListener("inputreport", onReport);
      };
      const onReport = (event: HIDInputReportEvent) => {
        if (event.reportId !== GEARHUB_BLUETOOTH_REPORT_ID) return;
        const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
        if (data.length !== GEARHUB_BLUETOOTH_REPORT_SIZE) return;
        if (data[0] !== BLUETOOTH_WRITE_ACK) return;
        cleanup();
        resolve();
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, BLUETOOTH_WRITE_ACK_WAIT_MS);
      this.device.addEventListener("inputreport", onReport);
      this.device.sendReport(GEARHUB_BLUETOOTH_REPORT_ID, packet).catch((error) => {
        cleanup();
        reject(error);
      });
    });
    await delay(30);
  }

  private async getBluetoothBatteryLocked(): Promise<number> {
    if (this.transport !== "bluetooth") {
      throw new Error("RY6601 Bluetooth battery requires a Bluetooth connection.");
    }
    await this.open();
    const request = new Uint8Array(GEARHUB_BLUETOOTH_REPORT_SIZE);
    request[0] = GEARHUB_BLUETOOTH_BATTERY;
    return this.requestBluetoothLocked(request, (packet) => {
      if (packet[0] !== GEARHUB_BLUETOOTH_BATTERY && packet[0] !== GEARHUB_BLUETOOTH_SLEEPING) {
        return null;
      }
      if (packet[0] === GEARHUB_BLUETOOTH_SLEEPING) {
        throw new Error("RY6601 Bluetooth is sleeping.");
      }
      if (packet.every((value, i) => value === request[i])) {
        throw new Error("RY6601 Bluetooth battery request was echoed without data.");
      }
      if (packet[1] > 100) {
        throw new Error("RY6601 Bluetooth returned an invalid battery percentage.");
      }
      return packet[1];
    });
  }

  async getBluetoothBattery(): Promise<number> {
    return this.enqueue(() => this.getBluetoothBatteryLocked());
  }

  private async exchangeLocked(bytes: readonly number[], echoes = true): Promise<Uint8Array> {
    await this.open();
    const req = encodeRy6601Command(bytes);
    const cmd = bytes[0];

    if (this.transport === "bluetooth") {
      return this.exchangeBluetoothLocked(req, cmd, echoes);
    }

    if (this.transport === "direct") {
      await this.rawSend(req);
      await delay(25);
      return this.verifyReply(await this.rawRead(), req, cmd, echoes);
    }

    let lastError: unknown;
    for (let attempt = 0; attempt < RELAY_ATTEMPTS; attempt++) {
      if (attempt > 0) await delay(100);
      try {
        await this.selectMouseLocked();
        if (!(await this.waitReadyLocked("send"))) {
          throw new Error("The 2.4 GHz receiver never became ready to send.");
        }
        await this.rawSend(req);
        if (!(await this.waitReadyLocked("read"))) {
          throw new Error("The 2.4 GHz receiver never became ready to read.");
        }
        await this.rawSend([DONGLE_CMD.NOTICE_READ]);
        await delay(15);
        return this.verifyReply(await this.rawRead(), req, cmd, echoes);
      } catch (error) {
        lastError = error;
        await this.releaseRelayLocked();
      }
    }
    throw lastError;
  }

  private async writeFrameLocked(frame: Uint8Array): Promise<void> {
    await this.open();
    if (this.transport === "bluetooth") {
      await this.writeBluetoothLocked(frame);
      return;
    }
    if (this.transport === "direct") {
      await this.rawSend(frame);
      await delay(60);
      return;
    }

    let lastError: unknown;
    for (let attempt = 0; attempt < RELAY_ATTEMPTS; attempt++) {
      if (attempt > 0) await delay(100);
      let sent = false;
      try {
        await this.selectMouseLocked();
        if (!(await this.waitReadyLocked("send"))) {
          throw new Error("The 2.4 GHz receiver never became ready to send.");
        }
        await this.rawSend(frame);
        sent = true;
        await delay(80);
        return;
      } catch (error) {
        lastError = error;
        await this.releaseRelayLocked();
        if (sent) throw error;
      }
    }
    throw lastError;
  }

  private requireVerifiedProfile(): Ry6601Profile {
    if (!this.resolvedProfile || !this.resolvedProfile.verified) {
      throw new Error(
        "RY6601 writes require a verified device id from readStatus(); refusing to write to an unverified device.",
      );
    }
    return this.resolvedProfile;
  }

  // ---------------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------------

  private async getIdentityLocked(): Promise<{ deviceId: number; usbVersion: number }> {
    const resp = await this.exchangeLocked([RY6601_CMD.GET_USB_VERSION], true);
    return parseRy6601Identity(resp);
  }

  async getIdentity(): Promise<{ deviceId: number; usbVersion: number }> {
    return this.enqueue(() => this.getIdentityLocked());
  }

  private async getAllParamsLocked(): Promise<Ry6601AllParams> {
    const resp = await this.exchangeLocked([RY6601_CMD.GET_ALL_PARAMS], true);
    return parseRy6601AllParams(resp);
  }

  async getAllParams(): Promise<Ry6601AllParams> {
    return this.enqueue(() => this.getAllParamsLocked());
  }

  private async getDpiLocked(profile = this.currentProfile): Promise<{
    profile: number;
    activeIndex: number;
    count: number;
    stages: Ry6601DpiStage[];
  }> {
    const resp = await this.exchangeLocked([RY6601_CMD.GET_DPI, profile], true);
    return parseRy6601Dpi(resp);
  }

  async getDpi(profile = this.currentProfile): Promise<{
    profile: number;
    activeIndex: number;
    count: number;
    stages: Ry6601DpiStage[];
  }> {
    return this.enqueue(() => this.getDpiLocked(profile));
  }

  private async getKeyMatrixLocked(profile = this.currentProfile): Promise<Uint8Array> {
    try {
      return await this.exchangeLocked([RY6601_CMD.GET_ALL_KEYS, profile, 1], false);
    } catch {
      return this.exchangeLocked([RY6601_CMD.GET_ALL_KEYS, profile, 1], false);
    }
  }

  async getKeyMatrix(profile = this.currentProfile): Promise<Uint8Array> {
    return this.enqueue(() => this.getKeyMatrixLocked(profile));
  }

  private buttonMappingsFrom(reply: Uint8Array, profile: Ry6601Profile): Record<string, string> {
    const out: Record<string, string> = {};
    for (const { name, slot } of profile.buttons) {
      const offset = slot * 4;
      out[name] = decodeRy6601ButtonAction([
        reply[offset],
        reply[offset + 1],
        reply[offset + 2],
        reply[offset + 3],
      ]);
    }
    return out;
  }

  private computeVisibleDpiSlots(
    stages: readonly Ry6601DpiStage[],
    profile: Ry6601Profile,
  ): number[] {
    if (profile.dpiStageCountIsCapacity) {
      const enabledIndices = stages
        .map((stage, index) => (stage.x !== 0 || stage.y !== 0 ? index : -1))
        .filter((index) => index >= 0);
      if (enabledIndices.length > 0) return enabledIndices;
    }
    return Array.from({ length: stages.length }, (_, index) => index);
  }

  private visibleSlotsFor(
    stages: readonly Ry6601DpiStage[],
    profile: Ry6601Profile,
  ): number[] {
    if (this.visibleDpiSlots !== null) return this.visibleDpiSlots;
    const slots = this.computeVisibleDpiSlots(stages, profile);
    this.visibleDpiSlots = profile.dpiStageCountIsCapacity ? slots : null;
    return slots;
  }

  private requireVisibleWireSlot(
    uiIndex: number,
    stages: readonly Ry6601DpiStage[],
    profile: Ry6601Profile,
  ): number {
    const slots = this.visibleSlotsFor(stages, profile);
    if (!Number.isInteger(uiIndex) || uiIndex < 0 || uiIndex >= slots.length) {
      throw new Error(
        `RY6601 DPI stage index ${uiIndex} is out of range for ${slots.length} visible stage(s).`,
      );
    }
    const wireSlot = slots[uiIndex];
    if (wireSlot < 0 || wireSlot >= stages.length) {
      throw new Error(`RY6601 mapped DPI wire slot ${wireSlot} is out of range.`);
    }
    return wireSlot;
  }

  async readStatus(): Promise<MouseStatus> {
    return this.enqueue(async () => {
      await this.open();

      let battery: number | null = null;
      let connectionType: "Wired" | "Wireless" = "Wired";
      let connectionDetail = "USB";

      if (this.transport === "bluetooth") {
        connectionType = "Wireless";
        connectionDetail = "Bluetooth";
        try {
          battery = await this.getBluetoothBatteryLocked();
        } catch {
          battery = null;
        }
      } else if (this.transport === "dongle") {
        connectionType = "Wireless";
        connectionDetail = "2.4 GHz";
        const status = await this.pollStatusLocked();
        if (!status.mouseOnline) {
          this.resolvedProfile = null;
          throw new Error(
            "The 2.4 GHz receiver is present but no mouse is linked to it — the mouse is asleep, powered off, or switched to wired/Bluetooth mode. Move the mouse and try again.",
          );
        }
        battery = status.mouseBattery > 0 && status.mouseBattery <= 100 ? status.mouseBattery : null;
      }

      let identity: { deviceId: number; usbVersion: number } | null = null;
      try {
        identity = await this.getIdentityLocked();
      } catch {
        identity = null;
      }
      this.resolvedProfile = ry6601ProfileFor(identity?.deviceId);
      const profile = this.activeProfile;
      const displayName = `${profile.brand} ${profile.model}`;

      const allParams = await this.getAllParamsLocked();
      this.currentProfile = allParams.currentProfile;
      const dpi = await this.getDpiLocked(this.currentProfile);

      let keyMatrix: Uint8Array | null = null;
      try {
        keyMatrix = await this.getKeyMatrixLocked(this.currentProfile);
      } catch {
        keyMatrix = null;
      }

      let activeSlotVerified = dpi.activeIndex < dpi.stages.length;
      let visibleStages = dpi.stages;
      let visibleActiveIndex = activeSlotVerified ? dpi.activeIndex : 0;
      if (profile.dpiStageCountIsCapacity) {
        const enabledIndices = dpi.stages
          .map((stage, index) => (stage.x !== 0 || stage.y !== 0 ? index : -1))
          .filter((index) => index >= 0);
        if (enabledIndices.length > 0) {
          this.visibleDpiSlots = enabledIndices;
          visibleStages = enabledIndices.map((index) => dpi.stages[index]);
          const mappedActive = activeSlotVerified ? enabledIndices.indexOf(dpi.activeIndex) : -1;
          if (mappedActive >= 0) {
            visibleActiveIndex = mappedActive;
          } else {
            visibleActiveIndex = 0;
            activeSlotVerified = false;
          }
        } else {
          this.visibleDpiSlots = null;
        }
      } else {
        this.visibleDpiSlots = null;
      }

      const active = visibleStages[visibleActiveIndex] ?? visibleStages[0];
      const firmware = [
        ...(identity && identity.usbVersion > 0 ? [formatRy6601UsbVersion(identity.usbVersion)] : []),
        profile.sensor,
      ];
      const statusNote =
        this.resolvedProfile === null
          ? identity
            ? `Unrecognized RY6601 device id ${identity.deviceId}; settings are read-only until verified.`
            : "Could not read RY6601 device id; settings are read-only."
          : undefined;
      const buttonMappings = keyMatrix ? this.buttonMappingsFrom(keyMatrix, profile) : undefined;

      const pollingNote =
        this.transport === "bluetooth"
          ? "Updates the mouse's stored profile rate; Bluetooth operates at a lower physical report rate."
          : undefined;

      return {
        brand: profile.brand,
        name: displayName,
        ui: {
          family: "gearhub",
          settingsReady: this.resolvedProfile !== null,
          valuesVerified: allParams.pollingRateHz !== null && activeSlotVerified,
          hideMotionSync: !profile.supportsMotionSync,
          defaultDisplayName: displayName,
          sleepNote: "Applies the same standby timeout to both 2.4 GHz and Bluetooth.",
          ...(pollingNote ? { pollingNote } : {}),
          ...(statusNote ? { statusNote } : {}),
          dpiStageEditor: {
            maxStages: GEARHUB_MAX_DPI_STAGES,
            countEditable: this.resolvedProfile !== null,
            minDpi: profile.minDpi,
            maxDpi: profile.maxDpi,
            stepDpi: profile.dpiStep,
          },
        },
        batteryPercent: battery,
        batteryState: "Unknown",
        dpi: active.x,
        dpiY: active.y,
        supportsSeparateDpiAxes: true,
        dpiStages: visibleStages.map((stage) => stage.x),
        dpiStageColors: visibleStages.map(
          (stage) => `#${(stage.rgb & 0xffffff).toString(16).padStart(6, "0")}`,
        ),
        activeDpiStage: visibleActiveIndex,
        pollingRateHz: allParams.pollingRateHz ?? 1000,
        supportedPollingRates: this.supportedPollingRates,
        activeProfile: this.currentProfile,
        connectionType,
        connectionDetail,
        liftOffDistance: null,
        supportedLiftOffDistances: [],
        debounceMs: allParams.debounceMs,
        angleSnapping: allParams.angleSnapping,
        rippleControl: allParams.rippleControl,
        sleepTimeout:
          this.transport === "bluetooth" ? allParams.sleepBtSeconds : allParams.sleep24gSeconds,
        ...(buttonMappings ? { buttonMappings, buttonOptions: this.getButtonOptions() } : {}),
        firmware,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Writes (verified profile required + read-back confirmation)
  // ---------------------------------------------------------------------------

  async setReportRate(hz: number): Promise<number> {
    return this.enqueue(async () => {
      this.requireVerifiedProfile();
      const frame = encodeRy6601SetReportRate(hz, this.supportedPollingRates);
      await this.writeFrameLocked(frame);
      const readback = await this.getAllParamsLocked();
      if (readback.pollingRateHz !== hz) {
        throw new Error(
          `RY6601 polling rate write ${hz} Hz was not kept (read back ${readback.pollingRateHz ?? "unknown"}).`,
        );
      }
      return hz;
    });
  }

  async setPollingRate(rate: number): Promise<number> {
    return this.setReportRate(rate);
  }

  async setDebounceTime(ms: number): Promise<number> {
    return this.enqueue(async () => {
      const profile = this.requireVerifiedProfile();
      const frame = encodeRy6601SetDebounce(ms, profile.debounceMinMs, profile.debounceMaxMs);
      await this.writeFrameLocked(frame);
      const readback = await this.getAllParamsLocked();
      if (readback.debounceMs !== ms) {
        throw new Error(
          `RY6601 debounce write ${ms} ms was not kept (read back ${readback.debounceMs} ms).`,
        );
      }
      return ms;
    });
  }

  async setSleepTimeout(seconds: number): Promise<number> {
    return this.enqueue(async () => {
      this.requireVerifiedProfile();
      const frame24g = encodeRy6601SetSleep24g(seconds);
      const frameBt = encodeRy6601SetSleepBt(seconds);
      try {
        await this.writeFrameLocked(frame24g);
        await this.writeFrameLocked(frameBt);
      } catch (writeError) {
        const reason = writeError instanceof Error ? writeError.message : String(writeError);
        let readback: Ry6601AllParams;
        try {
          readback = await this.getAllParamsLocked();
        } catch {
          throw new Error(
            `RY6601 sleep timeout write (${seconds} s) failed (${reason}); current 2.4 GHz and Bluetooth timer state is unknown.`,
          );
        }
        if (readback.sleep24gSeconds !== readback.sleepBtSeconds) {
          throw new Error(
            `RY6601 sleep timeout write (${seconds} s) partially applied (${reason}; read back 2.4G=${readback.sleep24gSeconds} s, BT=${readback.sleepBtSeconds} s).`,
          );
        }
        throw writeError;
      }
      const readback = await this.getAllParamsLocked();
      if (readback.sleep24gSeconds !== seconds || readback.sleepBtSeconds !== seconds) {
        throw new Error(
          `RY6601 sleep timeout write ${seconds} s was not kept (read back 2.4G=${readback.sleep24gSeconds} s, BT=${readback.sleepBtSeconds} s).`,
        );
      }
      return seconds;
    });
  }

  async setAngleSnapping(enabled: boolean): Promise<boolean> {
    return this.enqueue(async () => {
      this.requireVerifiedProfile();
      await this.writeFrameLocked(encodeRy6601SetAngleSnapping(enabled));
      const readback = await this.getAllParamsLocked();
      if (readback.angleSnapping !== enabled) {
        throw new Error(`RY6601 angle snapping write (${enabled}) was not kept.`);
      }
      return enabled;
    });
  }

  async setRippleControl(enabled: boolean): Promise<boolean> {
    return this.enqueue(async () => {
      this.requireVerifiedProfile();
      await this.writeFrameLocked(encodeRy6601SetRippleControl(enabled));
      const readback = await this.getAllParamsLocked();
      if (readback.rippleControl !== enabled) {
        throw new Error(`RY6601 ripple control write (${enabled}) was not kept.`);
      }
      return enabled;
    });
  }

  private validateDpiPair(x: number, y: number, profile: Ry6601Profile): void {
    const { minDpi, maxDpi, dpiStep } = profile;
    if (
      ![x, y].every(
        (value) =>
          Number.isInteger(value) &&
          value >= minDpi &&
          value <= maxDpi &&
          (value - minDpi) % dpiStep === 0,
      )
    ) {
      throw new Error(`RY6601 DPI must be ${minDpi}..${maxDpi} in ${dpiStep} DPI steps.`);
    }
  }

  private async writeDpiSlotLocked(
    x: number,
    y: number,
    stages: readonly Ry6601DpiStage[],
    activeIndex: number,
    target: number,
  ): Promise<number> {
    if (activeIndex >= stages.length) {
      throw new Error(
        `RY6601 GET_DPI reported invalid active stage ${activeIndex} for ${stages.length} slots.`,
      );
    }
    if (!Number.isInteger(target) || target < 0 || target >= stages.length) {
      throw new Error(`RY6601 DPI wire slot ${target} is out of range for ${stages.length} slots.`);
    }
    const updated = stages.map((stage, i) => (i === target ? { ...stage, x, y } : stage));
    await this.writeFrameLocked(encodeRy6601SetDpi(this.currentProfile, activeIndex, updated));
    const readback = await this.getDpiLocked(this.currentProfile);
    const confirmed = readback.stages[target];
    if (!confirmed || confirmed.x !== x || confirmed.y !== y) {
      throw new Error(
        `RY6601 DPI write (${x}x${y}) for slot ${target} was not kept (read back ${confirmed?.x}x${confirmed?.y}).`,
      );
    }
    return x;
  }

  private async setVisibleDpiStageLocked(x: number, y: number, uiIndex: number): Promise<number> {
    const profile = this.requireVerifiedProfile();
    this.validateDpiPair(x, y, profile);
    const { stages, activeIndex } = await this.getDpiLocked(this.currentProfile);
    const target = this.requireVisibleWireSlot(uiIndex, stages, profile);
    return this.writeDpiSlotLocked(x, y, stages, activeIndex, target);
  }

  async setDpiForStage(x: number, y: number, index: number): Promise<number> {
    return this.enqueue(() => this.setVisibleDpiStageLocked(x, y, index));
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.enqueue(() => this.setVisibleDpiStageLocked(dpi, dpi, stage));
  }

  async setDpi(dpi: number, dpiY = dpi): Promise<number> {
    return this.enqueue(async () => {
      const profile = this.requireVerifiedProfile();
      this.validateDpiPair(dpi, dpiY, profile);
      const { stages, activeIndex } = await this.getDpiLocked(this.currentProfile);
      return this.writeDpiSlotLocked(dpi, dpiY, stages, activeIndex, activeIndex);
    });
  }

  async setDpiStageColor(index: number, color: string): Promise<string> {
    return this.enqueue(async () => {
      const profile = this.requireVerifiedProfile();
      const match = /^#?([0-9a-f]{6})$/i.exec(color);
      if (!match) throw new Error(`Invalid DPI stage colour "${color}".`);
      const rgb = Number.parseInt(match[1], 16) & 0xffffff;
      const { stages, activeIndex } = await this.getDpiLocked(this.currentProfile);
      if (activeIndex >= stages.length) {
        throw new Error(
          `RY6601 GET_DPI reported invalid active stage ${activeIndex} for ${stages.length} slots.`,
        );
      }
      const target = this.requireVisibleWireSlot(index, stages, profile);
      const updated = stages.map((stage, i) => (i === target ? { ...stage, rgb } : stage));
      await this.writeFrameLocked(encodeRy6601SetDpi(this.currentProfile, activeIndex, updated));
      const readback = await this.getDpiLocked(this.currentProfile);
      if (readback.stages[target]?.rgb !== rgb) {
        throw new Error(`RY6601 DPI colour write for slot ${target} was not kept.`);
      }
      return `#${rgb.toString(16).padStart(6, "0")}`;
    });
  }

  async setActiveDpiStage(index: number): Promise<number> {
    return this.enqueue(async () => {
      const profile = this.requireVerifiedProfile();
      if (!Number.isInteger(index)) {
        throw new Error(`RY6601 active DPI stage index must be an integer (got ${index}).`);
      }
      const { stages } = await this.getDpiLocked(this.currentProfile);
      const slots = this.visibleSlotsFor(stages, profile);
      const clampedUi = Math.max(0, Math.min(index, slots.length - 1));
      const target = slots[clampedUi];
      await this.writeFrameLocked(encodeRy6601SetDpi(this.currentProfile, target, stages));
      const readback = await this.getDpiLocked(this.currentProfile);
      if (readback.activeIndex !== target) {
        throw new Error(
          `RY6601 active DPI stage write (${target}) was not kept (read back ${readback.activeIndex}).`,
        );
      }
      return clampedUi;
    });
  }

  async setDpiStageCount(count: number): Promise<number> {
    return this.enqueue(async () => {
      this.requireVerifiedProfile();
      if (!Number.isInteger(count) || count < 1 || count > GEARHUB_MAX_DPI_STAGES) {
        throw new Error(
          `RY6601 DPI stage count must be an integer between 1 and ${GEARHUB_MAX_DPI_STAGES}.`,
        );
      }
      const { stages, activeIndex } = await this.getDpiLocked(this.currentProfile);
      if (activeIndex >= stages.length) {
        throw new Error(
          `RY6601 GET_DPI reported invalid active stage ${activeIndex} for ${stages.length} slots.`,
        );
      }
      const enabledIndices = stages
        .map((stage, index) => (stage.x !== 0 || stage.y !== 0 ? index : -1))
        .filter((index) => index >= 0);
      const enabled = enabledIndices.map((index) => stages[index]);
      const seed = enabled.at(-1) ?? { x: 800, y: 800, rgb: 0 };
      const activeUi = Math.max(0, enabledIndices.indexOf(activeIndex));
      const nextActive = Math.min(activeUi, count - 1);
      const updated: Ry6601DpiStage[] = stages.map((stage, index) => {
        if (index < count) {
          const src = index < enabled.length ? enabled[index] : seed;
          return { x: src.x, y: src.y, rgb: stage.rgb };
        }
        return { x: 0, y: 0, rgb: stage.rgb };
      });
      this.visibleDpiSlots = null;
      await this.writeFrameLocked(encodeRy6601SetDpi(this.currentProfile, nextActive, updated));
      const readback = await this.getDpiLocked(this.currentProfile);
      const readbackEnabled = readback.stages.filter((stage) => stage.x !== 0 || stage.y !== 0).length;
      if (readbackEnabled !== count || readback.activeIndex !== nextActive) {
        throw new Error(
          `RY6601 DPI stage count write (${count}) was not kept (read back ${readbackEnabled} stages, active ${readback.activeIndex}).`,
        );
      }
      this.visibleDpiSlots = Array.from({ length: count }, (_, index) => index);
      return count;
    });
  }

  async setButtonMapping(button: string, action: string): Promise<void> {
    return this.enqueue(async () => {
      const profile = this.requireVerifiedProfile();
      const target = profile.buttons.find((b) => b.name === button);
      if (!target) throw new Error(`Unknown button "${button}".`);
      const value = encodeRy6601ButtonAction(action);
      if (!value) throw new Error(`Unsupported button action "${action}".`);
      await this.writeFrameLocked(encodeRy6601SetKey(target.slot, value));
      const readback = await this.getKeyMatrixLocked(this.currentProfile);
      const offset = target.slot * 4;
      const confirmed = value.every((byte, i) => readback[offset + i] === byte);
      if (!confirmed) {
        throw new Error(`RY6601 button mapping write for "${button}" (slot ${target.slot}) was not kept.`);
      }
    });
  }
}
