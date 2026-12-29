import type { MouseStatus } from "../mouse-types.ts";
import {
  A4TECH_COMMAND,
  A4TECH_LEGACY_PAYLOAD_LENGTH,
  A4TECH_LEGACY_REPORT_LENGTH,
  A4TECH_LEGACY_USAGE_PAGE,
  A4TECH_OSCAR_MAGIC,
  A4TECH_PAYLOAD_LENGTH,
  A4TECH_PRODUCT_IDS,
  A4TECH_R36_ULTRA_FAMILY,
  A4TECH_R90_PLUS_CONFIG_PAGE,
  A4TECH_R90_PLUS_DEFAULT_REF_ADC,
  A4TECH_R90_PLUS_FAMILY,
  A4TECH_R90_PLUS_MAX_CPI,
  A4TECH_R90_PLUS_MAX_DEBOUNCE_MS,
  A4TECH_R90_PLUS_MIN_DEBOUNCE_MS,
  A4TECH_R90_PLUS_PAGE_WORDS,
  A4TECH_R90_PLUS_PROFILE_PAGE,
  A4TECH_R90_PLUS_PROFILE_WORDS,
  A4TECH_R90_PLUS_READ_CHUNK_WORDS,
  A4TECH_REPORT_ID,
  A4TECH_REPORT_LENGTH,
  A4TECH_UNLOCK_PAYLOAD,
  A4TECH_USAGE_PAGES,
  A4TECH_VENDOR_ID,
  a4techLinkedPreset,
  a4techMemoryReadReply,
  a4techMemoryReadRequest,
  a4techParseInfo,
  a4techParseLegacyInfo,
  a4techParseStatus,
  a4techR36UltraPollingCode,
  a4techR36UltraPollingRate,
  a4techR90PlusCpiCode,
  a4techR90PlusCpiFromCode,
  a4techR90PlusFlashWriteFrames,
  a4techR90PlusKeyResponseRequest,
  a4techR90PlusParseBatteryReport,
  a4techR90PlusParseConfigPage,
  a4techR90PlusParseProfilePage,
  a4techR90PlusPatchConfigPage,
  A4TECH_R90_PLUS_BUTTON_OPTIONS,
  A4TECH_R90_PLUS_BUTTONS,
  A4TECH_R90_PLUS_DEFAULT_MAX_WORDS,
  a4techOscarActionFromLabel,
  a4techOscarDecodeImage,
  a4techOscarDecodeMacro,
  a4techOscarEncodeImage,
  a4techOscarEncodeMacro,
  a4techOscarImageWordLength,
  a4techParseOscarBounds,
  a4techR90PlusButtonMappings,
  a4techR90PlusDefaultButtonMappings,
  a4techR90PlusPatchProfilePage,
  a4techR90PlusPollingCode,
  a4techR90PlusPollingRate,
  a4techR90PlusSensitivityRequest,
  a4techRequestLevel,
  a4techSensitivityRequest,
  a4techStatusRequest,
  type A4TechOscarImage,
  type A4TechOscarMacro,
  type A4TechOscarSlot,
  type A4TechR90PlusBattery,
  type A4TechR90PlusConfig,
  type A4TechR90PlusProfile,
  type A4TechStatus,
} from "@openmouse/protocol/a4tech";

const PRODUCT_IDS = new Set<number>(A4TECH_PRODUCT_IDS);
const USAGE_PAGES = new Set<number>(A4TECH_USAGE_PAGES);

/** Polls between a status request and the input report it produces (`0xFF32`). */
const STATUS_WAIT_MS = 150;
/** How long a status request waits before retrying (`0xFF32`). */
const STATUS_ATTEMPTS = 4;
const LEGACY_FLASH_READ_ATTEMPTS = 3;
const LEGACY_FLASH_RESTORE_ATTEMPTS = 5;
const LEGACY_FLASH_RETRY_MS = 50;
interface InterruptedPage {
  owner: unknown;
  page: number;
  words: readonly number[];
}
const interruptedLegacyPages = new Set<InterruptedPage>();

function receiverOf(device: HIDDevice): unknown {
  return (device as { infoKey?: unknown }).infoKey ?? device;
}

function dropInterruptedPage(owner: unknown, page: number): void {
  for (const saved of interruptedLegacyPages) {
    if (saved.owner === owner && saved.page === page) interruptedLegacyPages.delete(saved);
  }
}

async function withRetries<T>(attempts: number, action: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (err) {
      if (attempt >= attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, LEGACY_FLASH_RETRY_MS));
    }
  }
}

function hasUsagePage(collections: readonly HIDCollectionInfo[], usagePage: number): boolean {
  return (
    collections.some(
      (collection) =>
        collection.usagePage === usagePage &&
        collection.featureReports.some((report) => report.reportId === A4TECH_REPORT_ID),
    ) || collections.some((collection) => hasUsagePage(collection.children, usagePage))
  );
}

function hasConfigCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return (
    collections.some(
      (collection) =>
        USAGE_PAGES.has(collection.usagePage) &&
        collection.featureReports.some((report) => report.reportId === A4TECH_REPORT_ID),
    ) || collections.some((collection) => hasConfigCollection(collection.children))
  );
}

/** Write a full 64-byte feature frame, starting with the report id (`0xFF32`). */
function frame(...fields: number[]): Uint8Array {
  const bytes = new Uint8Array(A4TECH_REPORT_LENGTH);
  bytes.set(fields.slice(0, A4TECH_REPORT_LENGTH));
  return bytes;
}

/** Write a full 72-byte feature frame, starting with the report id (`0xFF30`). */
function legacyFrame(...fields: number[]): Uint8Array {
  const bytes = new Uint8Array(A4TECH_LEGACY_REPORT_LENGTH);
  bytes.set(fields.slice(0, A4TECH_LEGACY_REPORT_LENGTH));
  return bytes;
}

/**
 * A4Tech Bloody configuration client, report 7 on the `ff32` (64-byte) or
 * `ff30` (72-byte Bloody 7) vendor collection.
 *
 * Verified units:
 * - Bloody R36 Ultra (`09da:fa38`, `ff32:0438`, firmware 0x15): live `07 01`
 *   input status report + `0x0d` sensitivity/polling writes (1000/2000 Hz).
 * - Bloody R90 Plus (`09da:56dc`, `ff30:0040`, firmware 0xd1): flash page
 *   `0x1f` read via `0x25` unlock + `0x02` memory reads, live `0x0d` updates
 *   and persistent `0x2f` flash writes (100..5000 DPI, 125/250/500 Hz).
 */
export class A4techHidClient {
  readonly device: HIDDevice;
  declare resetButtonMappings?: () => Promise<void>;
  private readonly isLegacy72: boolean;
  private queue: Promise<unknown> = Promise.resolve();
  private latestStatus: Uint8Array | null = null;
  /** Last status the mouse answered with (`0xFF32`), used to re-enter the settings channel. */
  private lastKnownStatus: A4TechStatus | null = null;
  /** Latest passive battery reading (`07 09` / `07 19`) received from a legacy 72-byte receiver. */
  private legacyBattery: A4TechR90PlusBattery | null = null;
  private legacyBatteryRefAdc = A4TECH_R90_PLUS_DEFAULT_REF_ADC;
  private legacyNotificationsEnabled = false;
  private onLegacyBatteryChange: (() => void) | null = null;
  /** Session cache for Oscar macro metadata (name/repeat/events), since Oscar flash stores bytecode only. */
  private readonly legacyMacroMeta = new Map<string, { macro: A4TechOscarMacro; slot: A4TechOscarSlot }>();

  constructor(device: HIDDevice) {
    this.device = device;
    this.isLegacy72 = hasUsagePage(device.collections, A4TECH_LEGACY_USAGE_PAGE);
    if (this.isLegacy72) this.resetButtonMappings = () => this.resetLegacyButtonMappings();
    device.addEventListener("inputreport", this.onInputReport);
  }

  static isSupported(device: HIDDevice): boolean {
    return (
      device.vendorId === A4TECH_VENDOR_ID &&
      PRODUCT_IDS.has(device.productId) &&
      hasConfigCollection(device.collections)
    );
  }

  get pollIntervalMs(): number {
    return this.isLegacy72 ? 30_000 : 0;
  }

  getDpiOptions(): number[] {
    if (this.isLegacy72) {
      return Array.from({ length: 50 }, (_, index) => 100 + index * 100);
    }
    return Array.from({ length: 60 }, (_, index) => 100 + index * 100);
  }

  getSupportedPollingRates(): number[] {
    return this.isLegacy72 ? [125, 250, 500] : [1000, 2000];
  }

  getDebounceOptions(): number[] {
    if (!this.isLegacy72) return [];
    return Array.from(
      { length: A4TECH_R90_PLUS_MAX_DEBOUNCE_MS - A4TECH_R90_PLUS_MIN_DEBOUNCE_MS + 1 },
      (_, index) => A4TECH_R90_PLUS_MIN_DEBOUNCE_MS + index,
    );
  }

  getDebounceMaxMs(): number {
    return this.isLegacy72 ? A4TECH_R90_PLUS_MAX_DEBOUNCE_MS : 0;
  }

  async open(): Promise<void> {
    if (!A4techHidClient.isSupported(this.device)) {
      throw new Error("A4Tech configuration collection is unavailable.");
    }
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    await this.serialize(async () => {
      this.legacyNotificationsEnabled = false;
      this.legacyBattery = null;
      this.onLegacyBatteryChange = null;
      this.legacyMacroMeta.clear();
      if (this.device.opened) await this.device.close();
    });
  }

  async startNotifications(onChange?: () => void): Promise<boolean> {
    if (!this.isLegacy72) return false;
    await this.run(async () => {
      this.onLegacyBatteryChange = onChange ?? null;
      await this.ensureLegacyNotifications();
    });
    return true;
  }

  private reportedCpi(status: A4TechStatus): number {
    return (status.code + 1) * 44 - 22;
  }

  getRawStatusReport(): Uint8Array | null {
    return this.latestStatus?.slice() ?? null;
  }

  async readStatus(): Promise<MouseStatus> {
    if (this.isLegacy72) return this.readLegacyStatus();
    return this.run(async () => {
      const info = await this.verifiedInfo();
      const status = await this.requestStatusWithRecovery(this.lastKnownStatus);
      if (!status) throw new Error("The A4Tech mouse did not answer the status request.");
      this.lastKnownStatus = status;
      const rate = a4techR36UltraPollingRate(status.pollingCode);
      if (rate === null) throw new Error(`Unknown A4Tech polling code 0x${status.pollingCode.toString(16)}.`);
      const cpi = this.reportedCpi(status);
      return {
        brand: "A4Tech",
        name: this.device.productName || "A4Tech Bloody mouse",
        batteryPercent: null,
        batteryState: "Unknown",
        dpi: cpi,
        pollingRateHz: rate,
        supportedPollingRates: this.getSupportedPollingRates(),
        activeProfile: status.level,
        connectionType: "Wireless",
        connectionDetail: "2.4 GHz receiver",
        firmware: [info.firmware.toString(16).toUpperCase()],
        liftOffDistance: null,
        ui: {
          family: "a4tech",
          hideLodLow: false,
          hideSignalCard: true,
          hideSleepCard: true,
          forceShowBattery: false,
          hideSingleDpi: false,
          statusNote: "Battery and lighting have no confirmed command on this firmware.",
          pollingNote: "1000 Hz or 2000 Hz, set by the receiver.",
          defaultDisplayName: "A4Tech Bloody mouse",
        },
      };
    });
  }

  async setDpi(dpi: number): Promise<number> {
    if (this.isLegacy72) return this.setLegacyDpi(dpi);
    if (!Number.isInteger(dpi) || dpi < 100 || dpi > 6000) {
      throw new RangeError("A4Tech DPI must be an integer in 100..6000.");
    }
    return this.run(async () => {
      const preset = a4techLinkedPreset(dpi);
      await this.verifiedInfo();
      const status = await this.requestStatusWithRecovery(this.lastKnownStatus);
      if (!status) throw new Error("The A4Tech mouse did not answer the status request.");
      this.lastKnownStatus = status;
      const hz = a4techR36UltraPollingRate(status.pollingCode);
      const rate = hz === null ? null : a4techR36UltraPollingCode(hz);
      if (rate === null) throw new Error("The A4Tech mouse reports no known polling rate.");
      await this.write(
        frame(
          A4TECH_REPORT_ID,
          A4TECH_COMMAND.sensitivity,
          ...a4techSensitivityRequest(status.levelCount, a4techRequestLevel(status), preset, rate),
        ),
      );
      const confirmed = await this.requestStatus();
      if (!confirmed) throw new Error("The A4Tech mouse did not confirm the DPI change.");
      if (confirmed.code !== preset.code) {
        throw new Error("A4Tech DPI write did not persist.");
      }
      this.lastKnownStatus = confirmed;
      return this.reportedCpi(confirmed);
    });
  }

  async setPollingRate(rate: number): Promise<number> {
    if (this.isLegacy72) return this.setLegacyPollingRate(rate);
    const code = a4techR36UltraPollingCode(rate);
    if (code === null) throw new RangeError("This A4Tech connection supports 1000 Hz and 2000 Hz.");
    return this.run(async () => {
      await this.verifiedInfo();
      const status = await this.requestStatusWithRecovery(this.lastKnownStatus);
      if (!status) throw new Error("The A4Tech mouse did not answer the status request.");
      this.lastKnownStatus = status;
      const preset = { scaleX: status.scaleX, scaleY: status.scaleY, code: status.code };
      await this.write(
        frame(
          A4TECH_REPORT_ID,
          A4TECH_COMMAND.sensitivity,
          ...a4techSensitivityRequest(status.levelCount, a4techRequestLevel(status), preset, code),
        ),
      );
      const confirmed = await this.requestStatus();
      if (!confirmed) throw new Error("The A4Tech mouse did not confirm the polling change.");
      const measured = a4techR36UltraPollingRate(confirmed.pollingCode);
      if (measured !== rate) throw new Error("A4Tech polling-rate write did not persist.");
      this.lastKnownStatus = confirmed;
      return measured;
    });
  }

  async setDebounceTime(ms: number): Promise<number> {
    if (!this.isLegacy72) {
      throw new Error("Debounce time is not verified on this A4Tech model.");
    }
    if (
      !Number.isInteger(ms) ||
      ms < A4TECH_R90_PLUS_MIN_DEBOUNCE_MS ||
      ms > A4TECH_R90_PLUS_MAX_DEBOUNCE_MS
    ) {
      throw new RangeError(
        `Bloody R90 Plus debounce must be an integer in ${A4TECH_R90_PLUS_MIN_DEBOUNCE_MS}..${A4TECH_R90_PLUS_MAX_DEBOUNCE_MS} ms.`,
      );
    }
    return this.run(async () => {
      await this.verifiedLegacyInfo();
      const { words } = await this.readLegacyProfilePage();
      const patched = a4techR90PlusPatchProfilePage(words, ms);
      const confirmed = a4techR90PlusParseProfilePage(await this.writeLegacyProfilePage(ms, patched, words));
      if (confirmed.debounceMs !== ms) {
        throw new Error("Bloody R90 Plus debounce write did not persist.");
      }
      return confirmed.debounceMs;
    });
  }

  async setButtonMapping(button: string, action: string): Promise<string> {
    if (!this.isLegacy72) {
      throw new Error("Button remapping is not verified on this A4Tech model.");
    }
    const def = A4TECH_R90_PLUS_BUTTONS.find((entry) => entry.label === button);
    if (!def) {
      throw new RangeError(`Unknown Bloody R90 Plus button "${button}".`);
    }
    const slot = a4techOscarActionFromLabel(action);
    if (!slot) {
      throw new RangeError(`Unknown Bloody R90 Plus button action "${action}".`);
    }
    return this.run(async () => {
      await this.verifiedLegacyInfo();
      const maxWords = await this.readLegacyOscarMaxWords();
      const { words, image } = await this.readLegacyProfilePage();
      if (!image) {
        throw new Error("Bloody R90 Plus Oscar profile image is missing or invalid.");
      }
      const profile = image.profiles[image.activeProfile] ?? image.profiles[0]!;
      const before = a4techR90PlusButtonMappings(image);
      const leftCount = Object.entries(before).filter(([lbl, act]) => (lbl === button ? action : act) === "Left Click").length;
      if (leftCount === 0) {
        throw new RangeError("At least one button must remain assigned to Left Click.");
      }
      profile.buttons[def.index] = slot;
      const encoded = a4techOscarEncodeImage(image, maxWords);
      const confirmed = a4techOscarDecodeImage(await this.writeLegacyProfileWords(encoded, words));
      const mapped = a4techR90PlusButtonMappings(confirmed)[button];
      if (mapped !== action) {
        throw new Error(`Bloody R90 Plus button remap did not persist (expected ${action}, got ${mapped ?? "none"}).`);
      }
      this.legacyMacroMeta.delete(`${image.activeProfile}:${button}`);
      return mapped;
    });
  }

  private async resetLegacyButtonMappings(): Promise<void> {
    return this.run(async () => {
      await this.verifiedLegacyInfo();
      const maxWords = await this.readLegacyOscarMaxWords();
      const { words, image } = await this.readLegacyProfilePage();
      if (!image) {
        throw new Error("Bloody R90 Plus Oscar profile image is missing or invalid.");
      }
      const profile = image.profiles[image.activeProfile] ?? image.profiles[0]!;
      for (const def of A4TECH_R90_PLUS_BUTTONS) {
        profile.buttons[def.index] = a4techOscarActionFromLabel(def.defaultAction)!;
      }
      const encoded = a4techOscarEncodeImage(image, maxWords);
      const confirmed = a4techOscarDecodeImage(await this.writeLegacyProfileWords(encoded, words));
      const mapped = a4techR90PlusButtonMappings(confirmed);
      for (const def of A4TECH_R90_PLUS_BUTTONS) {
        if (mapped[def.label] !== def.defaultAction) {
          throw new Error(`Bloody R90 Plus button reset did not persist for "${def.label}".`);
        }
      }
      this.legacyMacroMeta.clear();
    });
  }

  async getMacros(): Promise<(A4TechOscarMacro | null)[]> {
    if (!this.isLegacy72) return [];
    return this.run(async () => {
      await this.verifiedLegacyInfo();
      const { image } = await this.readLegacyProfilePage();
      if (!image) return A4TECH_R90_PLUS_BUTTONS.map(() => null);
      const profile = image.profiles[image.activeProfile] ?? image.profiles[0]!;
      return A4TECH_R90_PLUS_BUTTONS.map((def) => {
        const slot = profile.buttons[def.index] ?? { press: [], release: [] };
        const cached = this.legacyMacroMeta.get(`${image.activeProfile}:${def.label}`);
        if (cached && a4techOscarSlotsEqual(cached.slot, slot)) {
          return {
            name: cached.macro.name,
            repeat: cached.macro.repeat,
            events: cached.macro.events.map((event) => ({ ...event })),
          };
        }
        return a4techOscarDecodeMacro(slot, def.label);
      });
    });
  }

  async setMacro(button: string, macro: A4TechOscarMacro): Promise<void> {
    if (!this.isLegacy72) {
      throw new Error("Onboard macros are not verified on this A4Tech model.");
    }
    const def = A4TECH_R90_PLUS_BUTTONS.find((entry) => entry.label === button);
    if (!def) {
      throw new RangeError(`Unknown Bloody R90 Plus button "${button}".`);
    }
    const snapshot: A4TechOscarMacro = {
      name: macro.name,
      repeat: typeof macro.repeat === "number" ? Math.max(1, Math.min(253, Math.trunc(macro.repeat))) : macro.repeat,
      events: macro.events.map((event) => ({ ...event })),
    };
    if (snapshot.events.length === 0) {
      await this.clearMacro(button);
      return;
    }
    const slot = a4techOscarEncodeMacro(snapshot);
    return this.run(async () => {
      await this.verifiedLegacyInfo();
      const maxWords = await this.readLegacyOscarMaxWords();
      const { words, image } = await this.readLegacyProfilePage();
      if (!image) {
        throw new Error("Bloody R90 Plus Oscar profile image is missing or invalid.");
      }
      const before = a4techR90PlusButtonMappings(image);
      const leftCount = Object.entries(before).filter(([lbl, act]) => lbl !== button && act === "Left Click").length;
      if (leftCount === 0) {
        throw new RangeError("At least one button must remain assigned to Left Click.");
      }
      const profile = image.profiles[image.activeProfile] ?? image.profiles[0]!;
      profile.buttons[def.index] = slot;
      const encoded = a4techOscarEncodeImage(image, maxWords);
      const confirmed = a4techOscarDecodeImage(await this.writeLegacyProfileWords(encoded, words));
      const confirmedSlot = (confirmed.profiles[confirmed.activeProfile] ?? confirmed.profiles[0]!).buttons[def.index]!;
      if (!a4techOscarSlotsEqual(confirmedSlot, slot)) {
        throw new Error("Bloody R90 Plus macro write did not persist.");
      }
      this.legacyMacroMeta.set(`${image.activeProfile}:${button}`, {
        macro: snapshot,
        slot,
      });
    });
  }

  async clearMacro(button: string): Promise<void> {
    if (!this.isLegacy72) {
      throw new Error("Onboard macros are not verified on this A4Tech model.");
    }
    const def = A4TECH_R90_PLUS_BUTTONS.find((entry) => entry.label === button);
    if (!def) {
      throw new RangeError(`Unknown Bloody R90 Plus button "${button}".`);
    }
    await this.setButtonMapping(button, def.defaultAction);
  }

  private async readLegacyStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      const info = await this.verifiedLegacyInfo();
      await this.ensureLegacyNotifications();
      const { config } = await this.readLegacyConfigPage();
      let debounceMs: number | null = null;
      let oscarImage: A4TechOscarImage | null = null;
      try {
        const { profile, image } = await this.readLegacyProfilePage(false);
        debounceMs = profile.debounceMs;
        oscarImage = image;
      } catch {
        debounceMs = null;
        oscarImage = null;
      }
      const rate = a4techR90PlusPollingRate(config.pollingCode);
      if (rate === null) {
        throw new Error(`Unknown Bloody R90 Plus polling code 0x${config.pollingCode.toString(16)}.`);
      }
      const active = config.slots[config.activeSlot]!;
      const cpi = a4techR90PlusCpiFromCode(active.x);
      const rawName = this.device.productName?.trim() ?? "";
      const displayName = rawName && rawName !== "USB Device" ? rawName : "A4Tech Bloody R90 Plus";
      return {
        brand: "A4Tech",
        name: displayName,
        batteryPercent: this.legacyBattery?.percent ?? null,
        batteryVoltageMv: this.legacyBattery?.voltageMv ?? null,
        batteryState: this.legacyBattery?.state ?? "Unknown",
        dpi: cpi,
        pollingRateHz: rate,
        supportedPollingRates: this.getSupportedPollingRates(),
        debounceMs,
        buttonMappings: oscarImage ? a4techR90PlusButtonMappings(oscarImage) : undefined,
        buttonOptions: oscarImage ? [...A4TECH_R90_PLUS_BUTTON_OPTIONS] : undefined,
        defaultButtonMappings: oscarImage ? a4techR90PlusDefaultButtonMappings() : undefined,
        activeProfile: config.activeSlot + 1,
        connectionType: "Wireless",
        connectionDetail: "2.4 GHz receiver",
        firmware: [info.firmware.toString(16).toUpperCase()],
        liftOffDistance: null,
        ui: {
          family: "a4tech",
          showAdvancedSection: debounceMs !== null,
          hideLodLow: false,
          hideProcessingCard: true,
          hideSignalCard: true,
          hideSleepCard: true,
          forceShowBattery: true,
          aresonMacros: oscarImage !== null,
          hideSingleDpi: false,
          statusNote: "DPI, polling rate, key response, button remaps, and onboard macros persist to flash. Battery updates passively from mouse wake and charge events.",
          pollingNote: "125 Hz, 250 Hz, or 500 Hz, set by the receiver.",
          defaultDisplayName: "A4Tech Bloody R90 Plus",
        },
      };
    });
  }

  private async setLegacyDpi(dpi: number): Promise<number> {
    if (!Number.isInteger(dpi) || dpi < 100 || dpi > A4TECH_R90_PLUS_MAX_CPI) {
      throw new RangeError(`Bloody R90 Plus DPI must be an integer in 100..${A4TECH_R90_PLUS_MAX_CPI}.`);
    }
    const dpiCode = a4techR90PlusCpiCode(dpi);
    return this.run(async () => {
      await this.verifiedLegacyInfo();
      const { words, config } = await this.readLegacyConfigPage();
      const hz = a4techR90PlusPollingRate(config.pollingCode);
      if (hz === null) throw new Error("The Bloody R90 Plus reports no known polling rate.");

      const active = config.slots[config.activeSlot]!;
      const patched = a4techR90PlusPatchConfigPage(words, { activeSlot: config.activeSlot, dpiCode });
      const stored = await this.writeLegacyConfig(
        config.mode,
        config.activeSlot,
        dpiCode,
        dpiCode,
        config.pollingCode,
        patched,
        words,
        { x: active.x, y: active.y, pollingCode: config.pollingCode },
      );

      const confirmedSlot = a4techR90PlusParseConfigPage(stored).slots[config.activeSlot]!;
      if (confirmedSlot.x !== dpiCode || confirmedSlot.y !== dpiCode) {
        throw new Error("Bloody R90 Plus DPI write did not persist.");
      }
      return a4techR90PlusCpiFromCode(confirmedSlot.x);
    });
  }

  private async setLegacyPollingRate(rate: number): Promise<number> {
    const pollingCode = a4techR90PlusPollingCode(rate);
    if (pollingCode === null) {
      throw new RangeError("Bloody R90 Plus supports 125 Hz, 250 Hz, and 500 Hz.");
    }
    return this.run(async () => {
      await this.verifiedLegacyInfo();
      const { words, config } = await this.readLegacyConfigPage();
      const active = config.slots[config.activeSlot]!;

      const patched = a4techR90PlusPatchConfigPage(words, { pollingCode });
      const stored = await this.writeLegacyConfig(
        config.mode,
        config.activeSlot,
        active.x,
        active.y,
        pollingCode,
        patched,
        words,
        { x: active.x, y: active.y, pollingCode: config.pollingCode },
      );

      const measured = a4techR90PlusPollingRate(a4techR90PlusParseConfigPage(stored).pollingCode);
      if (measured !== rate) {
        throw new Error("Bloody R90 Plus polling-rate write did not persist.");
      }
      return measured;
    });
  }

  private async readLegacyConfigPage(): Promise<{ words: number[]; config: A4TechR90PlusConfig }> {
    await this.write(legacyFrame(A4TECH_REPORT_ID, A4TECH_COMMAND.unlock, ...A4TECH_UNLOCK_PAYLOAD));
    const words = new Array<number>(A4TECH_R90_PLUS_PAGE_WORDS).fill(0);
    for (let wordOff = 0; wordOff < A4TECH_R90_PLUS_PAGE_WORDS; wordOff += A4TECH_R90_PLUS_READ_CHUNK_WORDS) {
      const addr = (A4TECH_R90_PLUS_CONFIG_PAGE << 8) | wordOff;
      const reply = await this.exchange(
        A4TECH_COMMAND.memoryRead,
        ...a4techMemoryReadRequest(addr, 28),
      );
      if (reply.length < A4TECH_LEGACY_REPORT_LENGTH) {
        throw new Error("The Bloody R90 Plus returned an incomplete config page.");
      }
      const data = a4techMemoryReadReply(reply);
      if (wordOff === 0 && !data) {
        throw new Error("The Bloody R90 Plus returned an empty config page.");
      }
      // Valid all-zero flash chunk; `words` is already zero-initialized.
      if (!data) continue;
      const chunkWords = Math.min(A4TECH_R90_PLUS_READ_CHUNK_WORDS, Math.floor(data.length / 2));
      for (let i = 0; i < chunkWords; i += 1) {
        words[wordOff + i] = data[i * 2]! | (data[i * 2 + 1]! << 8);
      }
    }
    return { words, config: a4techR90PlusParseConfigPage(words) };
  }

  private async writeLegacyFlashPage(page: number, wordsToWrite: readonly number[]): Promise<void> {
    const padded = wordsToWrite.length % 16 === 0
      ? wordsToWrite
      : [...wordsToWrite, ...new Array<number>(16 - (wordsToWrite.length % 16)).fill(0)];
    for (const chunk of a4techR90PlusFlashWriteFrames(page, padded)) {
      await this.write(chunk);
    }
    await this.write(
      legacyFrame(
        A4TECH_REPORT_ID,
        A4TECH_COMMAND.configBlock,
        0x01,
        page,
        0x00,
        0x00,
        0x00,
        0x00,
        0xa4,
        0xa4,
      ),
    );
  }

  private async verifyLegacyFlashPage(page: number, written: readonly number[]): Promise<number[]> {
    const expected = [A4TECH_OSCAR_MAGIC, ...written.slice(1)];
    const stored = await this.readLegacyFlashWords(page, expected.length);
    if (expected.some((word, index) => word !== stored[index])) {
      throw new Error(`Bloody R90 Plus flash page 0x${page.toString(16)} did not store the written data.`);
    }
    return stored;
  }

  private async readLegacyFlashWords(page: number, length: number): Promise<number[]> {
    await this.write(legacyFrame(A4TECH_REPORT_ID, A4TECH_COMMAND.unlock, ...A4TECH_UNLOCK_PAYLOAD));
    const words = new Array<number>(length).fill(0);
    for (let offset = 0; offset < length; offset += A4TECH_R90_PLUS_READ_CHUNK_WORDS) {
      const reply = await this.exchange(
        A4TECH_COMMAND.memoryRead,
        ...a4techMemoryReadRequest((page << 8) + offset, 28),
      );
      if (reply.length < A4TECH_LEGACY_REPORT_LENGTH) {
        throw new Error("The Bloody R90 Plus returned an incomplete flash page.");
      }
      const data = a4techMemoryReadReply(reply);
      if (!data) continue;
      for (let i = 0; i < A4TECH_R90_PLUS_READ_CHUNK_WORDS && offset + i < length; i += 1) {
        words[offset + i] = data[i * 2]! | (data[i * 2 + 1]! << 8);
      }
    }
    return words;
  }

  private async setLegacyFlashLock(locked: boolean): Promise<void> {
    await this.exchange(A4TECH_COMMAND.flashLock, 0x00, 0x00, 0x00, 0x00, 0x00, locked ? 0x00 : 0x01);
  }

  private async writeLegacyFlashWithRollback(
    page: number,
    patchedWords: readonly number[],
    originalWords: readonly number[],
    afterCommit?: () => Promise<void>,
    onRollback?: () => Promise<void>,
  ): Promise<number[]> {
    let touched = false;
    let locked = false;
    const store = async (words: readonly number[]) => {
      touched = true;
      locked = false;
      await this.writeLegacyFlashPage(page, words);
      if (afterCommit) await afterCommit();
      await withRetries(LEGACY_FLASH_READ_ATTEMPTS, () => this.setLegacyFlashLock(true));
      locked = true;
      return withRetries(LEGACY_FLASH_READ_ATTEMPTS, () => this.verifyLegacyFlashPage(page, words));
    };
    try {
      await this.setLegacyFlashLock(false);
      return await store(patchedWords);
    } catch (err) {
      let restored = !touched;
      if (touched) {
        restored = await withRetries(LEGACY_FLASH_RESTORE_ATTEMPTS, async () => {
          await this.setLegacyFlashLock(false).catch(() => undefined);
          await store([0xffff, 0xffff, ...originalWords.slice(2)]);
          return true;
        }).catch(() => false);
      }
      if (restored) await onRollback?.().catch(() => undefined);
      else {
        const owner = receiverOf(this.device);
        dropInterruptedPage(owner, page);
        interruptedLegacyPages.add({ owner, page, words: originalWords });
      }
      if (!locked) await this.setLegacyFlashLock(true).catch(() => undefined);
      throw err;
    }
  }

  private async writeLegacyConfig(
    mode: number,
    activeSlot: number,
    codeX: number,
    codeY: number,
    pollingCode: number,
    patchedWords: readonly number[],
    originalWords: readonly number[],
    originalLive: { x: number; y: number; pollingCode: number },
  ): Promise<number[]> {
    // 1. Live RAM update (`07 0d`)
    await this.write(
      legacyFrame(
        A4TECH_REPORT_ID,
        A4TECH_COMMAND.sensitivity,
        ...a4techR90PlusSensitivityRequest(mode, activeSlot, codeX, codeY, pollingCode),
      ),
    );
    return this.writeLegacyFlashWithRollback(
      A4TECH_R90_PLUS_CONFIG_PAGE,
      patchedWords,
      originalWords,
      async () => {
        await this.write(
          legacyFrame(A4TECH_REPORT_ID, A4TECH_COMMAND.applyConfig, 0x00, 0x00, 0x80, 0x00, 0x00, 0x00, 0xc3),
        );
      },
      async () => {
        await this.write(
          legacyFrame(
            A4TECH_REPORT_ID,
            A4TECH_COMMAND.sensitivity,
            ...a4techR90PlusSensitivityRequest(mode, activeSlot, originalLive.x, originalLive.y, originalLive.pollingCode),
          ),
        );
      },
    );
  }

  private async readLegacyOscarMaxWords(): Promise<number> {
    try {
      const reply = await this.exchange(A4TECH_COMMAND.oscarInfo);
      const bounds = a4techParseOscarBounds(reply);
      if (bounds && bounds.startAddr === (A4TECH_R90_PLUS_PROFILE_PAGE << 8)) {
        return bounds.endAddr - bounds.startAddr;
      }
    } catch {
      // Fall back to verified R90 Plus default bounds (`0x2700 - 0x2000 = 1792` words).
    }
    return A4TECH_R90_PLUS_DEFAULT_MAX_WORDS;
  }

  private async readLegacyProfilePage(
    unlock = true,
  ): Promise<{ words: number[]; profile: A4TechR90PlusProfile; image: A4TechOscarImage | null }> {
    if (unlock) {
      await this.write(legacyFrame(A4TECH_REPORT_ID, A4TECH_COMMAND.unlock, ...A4TECH_UNLOCK_PAYLOAD));
    }
    const baseAddr = A4TECH_R90_PLUS_PROFILE_PAGE << 8;
    const firstReply = await this.exchange(
      A4TECH_COMMAND.memoryRead,
      ...a4techMemoryReadRequest(baseAddr, 28),
    );
    const firstData = a4techMemoryReadReply(firstReply);
    if (!firstData || firstData.length < 32) {
      throw new Error("The Bloody R90 Plus returned an empty profile page.");
    }
    const firstChunkWords = Math.min(A4TECH_R90_PLUS_READ_CHUNK_WORDS, Math.floor(firstData.length / 2));
    const headerChunk = new Array<number>(firstChunkWords).fill(0);
    for (let i = 0; i < firstChunkWords; i += 1) {
      headerChunk[i] = firstData[i * 2]! | (firstData[i * 2 + 1]! << 8);
    }

    const detectedLength = a4techOscarImageWordLength(headerChunk);
    const targetWords = detectedLength !== null
      ? Math.min(A4TECH_R90_PLUS_DEFAULT_MAX_WORDS, detectedLength)
      : A4TECH_R90_PLUS_PROFILE_WORDS;

    const words = new Array<number>(targetWords).fill(0);
    for (let i = 0; i < firstChunkWords && i < targetWords; i += 1) {
      words[i] = headerChunk[i]!;
    }

    for (let wordOff = A4TECH_R90_PLUS_READ_CHUNK_WORDS; wordOff < targetWords; wordOff += A4TECH_R90_PLUS_READ_CHUNK_WORDS) {
      const addr = baseAddr + wordOff;
      const reply = await this.exchange(
        A4TECH_COMMAND.memoryRead,
        ...a4techMemoryReadRequest(addr, 28),
      );
      if (reply.length < A4TECH_LEGACY_REPORT_LENGTH) {
        throw new Error("The Bloody R90 Plus returned an incomplete profile page.");
      }
      const data = a4techMemoryReadReply(reply);
      // Valid all-zero flash chunk; `words` is already zero-initialized.
      if (!data) continue;
      const chunkWords = Math.min(
        A4TECH_R90_PLUS_READ_CHUNK_WORDS,
        targetWords - wordOff,
        Math.floor(data.length / 2),
      );
      for (let i = 0; i < chunkWords; i += 1) {
        words[wordOff + i] = data[i * 2]! | (data[i * 2 + 1]! << 8);
      }
    }

    const profile = a4techR90PlusParseProfilePage(words);
    let image: A4TechOscarImage | null = null;
    try {
      image = a4techOscarDecodeImage(words);
    } catch {
      image = null;
    }
    return { words, profile, image };
  }

  private async writeLegacyProfileWords(
    patchedWords: readonly number[],
    originalWords: readonly number[],
  ): Promise<number[]> {
    return this.writeLegacyFlashWithRollback(A4TECH_R90_PLUS_PROFILE_PAGE, patchedWords, originalWords);
  }

  private async writeLegacyProfilePage(
    debounceMs: number,
    patchedWords: readonly number[],
    originalWords: readonly number[],
  ): Promise<number[]> {
    const stored = await this.writeLegacyProfileWords(patchedWords, originalWords);
    // 5. Live RAM Key Response update (`07 0c ... 00 80 <ms> 00`)
    await withRetries(LEGACY_FLASH_READ_ATTEMPTS, () => this.write(
      legacyFrame(
        A4TECH_REPORT_ID,
        A4TECH_COMMAND.keyResponse,
        ...a4techR90PlusKeyResponseRequest(debounceMs),
      ),
    ));
    return stored;
  }

  private async restoreInterruptedPages(): Promise<void> {
    const owner = receiverOf(this.device);
    for (const page of [A4TECH_R90_PLUS_CONFIG_PAGE, A4TECH_R90_PLUS_PROFILE_PAGE]) {
      const saved = [...interruptedLegacyPages].reverse().filter((record) => record.page === page);
      const own = saved.find((record) => record.owner === owner);
      const unplugged = saved.find((record) => (record.owner as { opened?: boolean }).opened === false);
      if (own) await this.restoreOwnPage(own);
      else if (unplugged && await this.isPageUnfinished(page)) await this.restoreSavedPage(unplugged);
    }
  }

  private async restoreOwnPage(saved: InterruptedPage): Promise<void> {
    const intact = await withRetries<unknown>(
      LEGACY_FLASH_READ_ATTEMPTS,
      () => (saved.page === A4TECH_R90_PLUS_CONFIG_PAGE ? this.readLegacyConfigPage() : this.readLegacyProfilePage()),
    ).then(() => true, () => false);
    if (intact) {
      interruptedLegacyPages.delete(saved);
      return;
    }
    await this.readLegacyPageStart(saved.page);
    await this.restoreSavedPage(saved);
  }

  private async readLegacyPageStart(page: number): Promise<Uint8Array | null> {
    return withRetries(LEGACY_FLASH_READ_ATTEMPTS, async () => {
      await this.write(legacyFrame(A4TECH_REPORT_ID, A4TECH_COMMAND.unlock, ...A4TECH_UNLOCK_PAYLOAD));
      return a4techMemoryReadReply(await this.exchange(A4TECH_COMMAND.memoryRead, ...a4techMemoryReadRequest(page << 8, 28)));
    });
  }

  private async isPageUnfinished(page: number): Promise<boolean> {
    const start = await this.readLegacyPageStart(page);
    return start?.[0] === 0xff && start[1] === 0xff;
  }

  private async restoreSavedPage(saved: InterruptedPage): Promise<void> {
    const { page, words } = saved;
    const restored = [0xffff, 0xffff, ...words.slice(2)];
    if (page === A4TECH_R90_PLUS_CONFIG_PAGE) {
      const { mode, activeSlot, slots, pollingCode } = a4techR90PlusParseConfigPage(words);
      const { x, y } = slots[activeSlot]!;
      await this.writeLegacyConfig(mode, activeSlot, x, y, pollingCode, restored, words, { x, y, pollingCode });
    } else {
      await this.writeLegacyProfilePage(words[6]!, restored, words);
    }
    interruptedLegacyPages.delete(saved);
  }

  private onInputReport = (event: HIDInputReportEvent): void => {
    const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    let full: Uint8Array;
    if (event.reportId === A4TECH_REPORT_ID) {
      full = new Uint8Array(1 + data.length);
      full[0] = A4TECH_REPORT_ID;
      full.set(data, 1);
    } else if (data[0] === A4TECH_REPORT_ID) {
      full = data.slice();
    } else {
      return;
    }
    if (this.isLegacy72) {
      const battery = a4techR90PlusParseBatteryReport(full, this.legacyBatteryRefAdc);
      if (battery) {
        this.legacyBatteryRefAdc = battery.refAdc;
        const prev = this.legacyBattery;
        this.legacyBattery = battery;
        if (!prev || prev.percent !== battery.percent || prev.state !== battery.state) {
          this.onLegacyBatteryChange?.();
        }
      }
      return;
    }
    if (a4techParseStatus(full)) this.latestStatus = full;
  };

  private async ensureLegacyNotifications(): Promise<void> {
    if (this.legacyNotificationsEnabled) return;
    await this.write(
      legacyFrame(A4TECH_REPORT_ID, A4TECH_COMMAND.statusReporting, ...a4techStatusRequest(true)),
    );
    this.legacyNotificationsEnabled = true;
  }

  private async verifiedInfo() {
    const info = a4techParseInfo(await this.exchange(A4TECH_COMMAND.info));
    if (info.family !== A4TECH_R36_ULTRA_FAMILY) {
      throw new Error(`Unverified A4Tech configuration family 0x${info.family.toString(16)}.`);
    }
    return info;
  }

  private async verifiedLegacyInfo() {
    const info = a4techParseLegacyInfo(await this.exchange(A4TECH_COMMAND.info));
    if (info.family !== A4TECH_R90_PLUS_FAMILY) {
      throw new Error(`Unverified A4Tech configuration family 0x${info.family.toString(16)}.`);
    }
    await this.restoreInterruptedPages().catch(() => undefined);
    return info;
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const task = this.queue.then(action, action);
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private run<T>(action: () => Promise<T>): Promise<T> {
    return this.serialize(async () => {
      await this.open();
      return action();
    });
  }

  private async write(bytes: Uint8Array): Promise<void> {
    const payloadLength = this.isLegacy72 ? A4TECH_LEGACY_PAYLOAD_LENGTH : A4TECH_PAYLOAD_LENGTH;
    await this.device.sendFeatureReport(A4TECH_REPORT_ID, bytes.slice(1, payloadLength + 1));
  }

  private async exchange(opcode: number, ...args: number[]): Promise<Uint8Array> {
    const out = this.isLegacy72
      ? legacyFrame(A4TECH_REPORT_ID, opcode, ...args)
      : frame(A4TECH_REPORT_ID, opcode, ...args);
    await this.write(out);
    const reply = await this.device.receiveFeatureReport(A4TECH_REPORT_ID);
    const payload = new Uint8Array(reply.buffer, reply.byteOffset, reply.byteLength);
    if (payload[0] === A4TECH_REPORT_ID) return payload;
    const full = new Uint8Array(1 + payload.length);
    full[0] = A4TECH_REPORT_ID;
    full.set(payload, 1);
    return full;
  }

  private async requestStatus(): Promise<A4TechStatus | null> {
    this.latestStatus = null;
    await this.write(frame(A4TECH_REPORT_ID, A4TECH_COMMAND.statusReporting, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01));
    try {
      for (let attempt = 0; attempt < STATUS_ATTEMPTS; attempt += 1) {
        await this.write(frame(A4TECH_REPORT_ID, A4TECH_COMMAND.status));
        await new Promise((resolve) => setTimeout(resolve, STATUS_WAIT_MS));
        const parsed = this.latestStatus ? a4techParseStatus(this.latestStatus) : null;
        if (parsed) return parsed;
      }
      return null;
    } finally {
      await this.write(frame(A4TECH_REPORT_ID, A4TECH_COMMAND.statusReporting));
    }
  }

  private async requestStatusWithRecovery(known: A4TechStatus | null): Promise<A4TechStatus | null> {
    const status = await this.requestStatus();
    if (status) return status;
    if (!known) return null;
    await this.write(
      frame(
        A4TECH_REPORT_ID,
        A4TECH_COMMAND.sensitivity,
        ...a4techSensitivityRequest(known.levelCount, a4techRequestLevel(known), known, known.pollingCode),
      ),
    );
    return this.requestStatus();
  }
}

/** Frame helper for tests; production code always starts with the report id. */
export { frame as a4techFrame };

function a4techOscarSlotsEqual(a: A4TechOscarSlot, b: A4TechOscarSlot): boolean {
  if (a.press.length !== b.press.length || a.release.length !== b.release.length) return false;
  for (let i = 0; i < a.press.length; i += 1) {
    if ((a.press[i]! & 0xffff) !== (b.press[i]! & 0xffff)) return false;
  }
  for (let i = 0; i < a.release.length; i += 1) {
    if ((a.release[i]! & 0xffff) !== (b.release[i]! & 0xffff)) return false;
  }
  return true;
}
