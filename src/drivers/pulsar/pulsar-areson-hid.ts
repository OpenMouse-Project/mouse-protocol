import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.ts";
import { PULSAR_FLASH as FLASH, pulsarVgnDpiOptions } from "@openmouse/protocol/pulsar";
import {
  FALLEN_RGB_ADDRESS,
  FALLEN_RGB_EFFECT,
  FALLEN_RGB_RECORD_LENGTH,
  fallenDecodeRgb,
  fallenEncodeRgb,
  type FallenRgbEffect,
} from "@openmouse/protocol/fallen";
import {
  REDRAGON_M913_MACRO_BASE,
  REDRAGON_M913_MACRO_MAX_EVENTS,
  REDRAGON_M913_MACRO_STRIDE,
  redragonM913DecodeMacro,
  redragonM913DecodeMacroAction,
  redragonM913EncodeMacro,
  redragonM913EncodeMacroAction,
  redragonM913MacroRepeatFromCode,
  redragonM913MacroWrittenLength,
  type RedragonM913Macro,
} from "@openmouse/protocol/redragon";
import {
  TEEVOLUTION_BUTTONS,
  TEEVOLUTION_FLASH,
  TEEVOLUTION_KEY_RECORD_LENGTH,
  TEEVOLUTION_KEY_TABLE_LENGTH,
  teevolutionDecodeKeyFunction,
  teevolutionFindButton,
  teevolutionKeyFunctionAddress,
  teevolutionKeyTableHasLeftClick,
} from "@openmouse/protocol/teevolution";
import { AttackSharkHidClient } from "../attackshark/hid.ts";
import { PulsarHidClient, type PulsarDeviceInfo } from "./pulsar-hid.ts";

// The first-generation X2 Wireless and X2 Mini Wireless enumerate under
// Areson's vendor id with a Compx JM03 controller. They speak the same
// report-8 commands, checksum and flash map as PulsarHidClient, but the
// descriptor declares report 8 as a 16-byte feature report (there is no
// output report) and the mouse answers on input report 9. Sources, both
// tested on hardware: packerlschupfer/pulsar-mouse-linux PR #10
// (drivers/x2_areson_*.py, X2 Wireless on these PIDs) and
// VitaminDB/ardor-mouse (src/transport/hidraw.rs embeds the live descriptor,
// which matches the X2 Mini's collections exactly). DPI is the flat 50-step
// encoding (pulsarVgnEncodeDpi). Not yet tested on an X2 Mini.
export const PULSAR_ARESON_VENDOR_ID = 0x25a7;
const WIRED_PRODUCT_ID = 0xfa7b;
const RECEIVER_PRODUCT_ID = 0xfa7c;
const COMMAND_REPORT_ID = 0x08;
const RESPONSE_REPORT_ID = 0x09;
// PAW3370 sensor, 20,000 DPI on Pulsar's spec sheet.
const DPI_MAX = 20_000;
const DPI_STEP = 50;
const DPI_STAGE_COUNT_ADDRESS = 2;
const DPI_STAGE_COLORS_ADDRESS = 44;
const DPI_STAGE_STRIDE = 4;

interface AresonModel {
  brand: MouseStatus["brand"];
  name: string;
  dpiMin: number;
  dpiMax: number;
  /** Number of onboard DPI stages exposed by the vendor software (DM in Cfg.ini). */
  maxDpiStages?: number;
  /** False when the firmware ignores 0xAD/0xB7 sleep writes (fixed idle sleep). */
  supportsSleepTimeout?: boolean;
  /** False when 0xB5 is not a user-configurable boolean performance switch. */
  supportsPerformanceMode?: boolean;
  /** Per-button JM03 onboard macros at 0x0300 + slot * 0x0180 (class 0x06 binding). */
  supportsMacros?: boolean;
  /** The main RGB zone speaks the Fallen lighting codec at 0x00a0. */
  fallenLighting?: boolean;
  /** True when 0xB3 stores the 2-byte checksummed "turn off light when moving" boolean. */
  supportsLightsOffWhileMoving?: boolean;
}

// Fallen's effects under OpenMouse's shared mode names, in the order its
// software lists them (Streaming is a multi-colour wave).
const FALLEN_LIGHTING_MODES: readonly (readonly [MouseLightingMode, FallenRgbEffect])[] = [
  ["Static", FALLEN_RGB_EFFECT.steady],
  ["Breathing single", FALLEN_RGB_EFFECT.breathing],
  ["Wave", FALLEN_RGB_EFFECT.streaming],
  ["Neon", FALLEN_RGB_EFFECT.neon],
  ["Single color flow", FALLEN_RGB_EFFECT.singleColorFlow],
  ["Breathing random", FALLEN_RGB_EFFECT.colorfulBreathing],
  ["Off", FALLEN_RGB_EFFECT.off],
];
// Cfg.ini's LedOpt rows: only these three take a colour, Steady and OFF have no speed.
const FALLEN_COLOR_MODES: readonly MouseLightingMode[] = ["Static", "Breathing single", "Single color flow"];
const FALLEN_SPEED_MODES: readonly MouseLightingMode[] = ["Breathing single", "Wave", "Neon", "Single color flow", "Breathing random"];
const FALLEN_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

// Other OEMs ship this controller on the same generic PIDs, and their
// receivers answer the 0x01 identification with their own CID/MID. Keys are
// (cid << 8) | mid. Every Pulsar model in model-names.ts uses CID 0x57.
const ARESON_MODELS: ReadonlyMap<number, AresonModel> = new Map([
  // Fallen Pantera Pro (PAW3395, 100–26,000 DPI on Fallen's spec sheet).
  // Its 25a7:fa7c receiver answered CID 0x2A, MID 0x02 on hardware.
  [0x2a02, { brand: "Fallen", name: "Fallen Pantera Pro", dpiMin: 100, dpiMax: 26_000, fallenLighting: true }],
  // Lamzu Atlantis OG (first-gen CompX JM03, PAW3395, 50–26,000 DPI, 1K max).
  // Both 25a7:fa7b (cable) and 25a7:fa7c (receiver) answered CID 0x27, MID 0x01
  // on hardware; Lamzu's JM03 Cfg.ini lists [DEV_1] with the same CID/MID,
  // DM=5 DPI stages, and ShowMainEffect=0 / ShowDpiLED=0 (no RGB zone).
  // Hardware probing showed fixed ~10s RF sleep regardless of 0xAD (1/2/3) or
  // 0xB7 (1/6), and 0xB5 holds 0x02 at factory (neither is exposed in Lamzu's
  // v1.0 software).
  [0x2701, {
    brand: "Lamzu",
    name: "Lamzu Atlantis OG",
    dpiMin: 50,
    dpiMax: 26_000,
    maxDpiStages: 5,
    supportsSleepTimeout: false,
    supportsPerformanceMode: false,
    supportsMacros: true,
  }],
  // ARDOR GAMING Ulta (CompX JM03, PAW3395, 50–26,000 DPI, 1K max).
  // Official Windows software (Cfg.ini) lists VID 0x25A7, PID 0xFA7B (cable) /
  // 0xFA7C (receiver), [DEV_1] CID 0x08, MID 0x07, DM=6 DPI stages,
  // ShowLOD=1, ShowAutoSleep=1, ShowMotionSync=1, MacroDir=1, and the same
  // 7-effect LedOpt1..7 lighting table as Fallen Pantera Pro.
  [0x0807, {
    brand: "ARDOR GAMING",
    name: "ARDOR GAMING Ulta",
    dpiMin: 50,
    dpiMax: 26_000,
    maxDpiStages: 6,
    supportsMacros: true,
    fallenLighting: true,
    supportsLightsOffWhileMoving: true,
  }],
]);

export class PulsarAresonHidClient extends PulsarHidClient {
  protected override readonly responseReportId = RESPONSE_REPORT_ID;

  static override isSupported(device: HIDDevice): boolean {
    return device.vendorId === PULSAR_ARESON_VENDOR_ID
      && [WIRED_PRODUCT_ID, RECEIVER_PRODUCT_ID].includes(device.productId)
      && device.collections.some((collection) => collection.featureReports.some((report) => report.reportId === COMMAND_REPORT_ID))
      && device.collections.some((collection) => collection.inputReports.some((report) => report.reportId === RESPONSE_REPORT_ID))
      // Areson's generic PIDs are shared across OEMs; a GearHub control channel means Attack Shark's.
      && !AttackSharkHidClient.isSupported(device);
  }

  // Neither open Pulsar driver sends the 0x01 identification challenge, so a
  // Pulsar may not answer it; the product id already says what Pulsar needs.
  // It is still asked, because the CID/MID is the only thing that tells
  // other OEMs' mice on these PIDs apart. No answer keeps CID/MID at 0.
  // It is the first command after open(), and OpenMouse Bridge starts
  // forwarding input reports asynchronously when the first listener is
  // added, so a first answer can be lost; one retry covers that.
  override async readDeviceInfo(): Promise<PulsarDeviceInfo> {
    await this.open();
    const wired = this.device.productId === WIRED_PRODUCT_ID;
    const identity = await super.readDeviceInfo()
      .catch(() => super.readDeviceInfo())
      .catch(() => ({ cid: 0, mid: 0 }));
    this.deviceInfo = { cid: identity.cid, mid: identity.mid, type: wired ? 2 : 0, dongleType: 0xff, connection: wired ? "Wired" : "Wireless", maximumPollingRateHz: 1000 };
    return this.deviceInfo;
  }

  override async readStatus(): Promise<MouseStatus> {
    const status = await super.readStatus();
    const model = this.model();
    const productName = this.device.productName || "X2 Wireless";
    const wired = this.device.productId === WIRED_PRODUCT_ID;
    const transport = wired ? "USB · Areson report 8" : "2.4 GHz receiver · Areson report 8";
    const baseLighting = model?.fallenLighting
      ? fallenLighting(await this.withDeviceControl(() => this.readFlash(FALLEN_RGB_ADDRESS, FALLEN_RGB_RECORD_LENGTH)))
      : null;
    const lighting = baseLighting && model?.supportsLightsOffWhileMoving
      ? { ...baseLighting, lightsOffWhileMoving: await this.readLightsOffWhileMoving() }
      : baseLighting;
    const onboardStages = model?.maxDpiStages && this.lastFlash
      ? this.readOnboardDpiStages(this.lastFlash, model.maxDpiStages)
      : null;
    const hideSleep = model?.supportsSleepTimeout === false;
    const hidePerformance = model?.supportsPerformanceMode === false;
    const supportsMacros = model?.supportsMacros === true;
    const buttonMappings = supportsMacros && this.lastFlash && status.buttonMappings
      ? this.labelMacroButtons(status.buttonMappings, this.lastFlash)
      : status.buttonMappings;
    const ui: MouseStatus["ui"] = {
      ...status.ui,
      ...(hideSleep ? { hideSleepCard: true } : {}),
      ...(supportsMacros ? { aresonMacros: true } : {}),
      ...(onboardStages ? {
        dpiStageEditor: {
          maxStages: model!.maxDpiStages!,
          countEditable: true,
          minDpi: model!.dpiMin,
          maxDpi: model!.dpiMax,
          stepDpi: DPI_STEP,
        },
      } : {}),
    };
    return {
      ...status,
      ...(model ? { brand: model.brand } : {}),
      ...(lighting ? { lighting } : {}),
      ...(hideSleep ? { sleepTimeout: undefined } : {}),
      ...(hidePerformance ? { performanceMode: undefined } : {}),
      ...(buttonMappings ? { buttonMappings } : {}),
      ...(onboardStages ? {
        dpi: onboardStages.dpiStages[onboardStages.activeDpiStage] ?? status.dpi,
        dpiStages: onboardStages.dpiStages,
        activeDpiStage: onboardStages.activeDpiStage,
        ...(onboardStages.dpiStageColors ? { dpiStageColors: onboardStages.dpiStageColors } : {}),
      } : {}),
      ui,
      name: model?.name ?? (/pulsar/i.test(productName) ? productName : `Pulsar ${productName}`),
      connectionType: wired ? "Wired" : "Wireless",
      connectionDetail: model ? `${transport} · ${status.connectionDetail}` : transport,
      // Codes 1 and 2 are 1 mm and 2 mm; the 0.7 mm code 3 does not exist here.
      supportedLiftOffDistances: ["Medium", "High"],
    };
  }

  override async setSleepTimeout(timeout: number): Promise<number> {
    if ((await this.resolvedModel())?.supportsSleepTimeout === false) {
      throw new Error("This mouse does not expose a configurable sleep timeout.");
    }
    return await super.setSleepTimeout(timeout);
  }

  override async setPerformanceMode(enabled: boolean): Promise<boolean> {
    if ((await this.resolvedModel())?.supportsPerformanceMode === false) {
      throw new Error("This mouse does not expose a configurable performance mode.");
    }
    return await super.setPerformanceMode(enabled);
  }

  override getDpiOptions(): number[] {
    const model = this.model();
    const [min, max] = model ? [model.dpiMin, model.dpiMax] : [0, DPI_MAX];
    return pulsarVgnDpiOptions().filter((dpi) => dpi >= min && dpi <= max);
  }

  async setDpiStageValue(stage: number, dpi: number): Promise<number> {
    const maxStages = await this.requireMaxDpiStages();
    if (!Number.isInteger(stage) || stage < 0 || stage >= maxStages) {
      throw new Error(`This mouse has no DPI stage ${stage + 1}.`);
    }
    if (!this.getDpiOptions().includes(dpi)) {
      throw new Error(`${dpi} DPI is not supported by this sensor.`);
    }
    const address = FLASH.dpiValues + stage * DPI_STAGE_STRIDE;
    return await this.withDeviceControl(async () => {
      await this.writeFlash(address, this.encodeDpi(dpi));
      const confirmed = this.decodeDpi(await this.readFlash(address, DPI_STAGE_STRIDE));
      if (confirmed !== dpi) throw new Error(`The mouse kept ${confirmed ?? "an unknown DPI"} instead of ${dpi} DPI.`);
      return confirmed;
    });
  }

  async setActiveDpiStage(stage: number): Promise<number> {
    const maxStages = await this.requireMaxDpiStages();
    return await this.withDeviceControl(async () => {
      const countField = await this.readFlash(DPI_STAGE_COUNT_ADDRESS, 2);
      const count = (((countField[0] ?? 0) + (countField[1] ?? 0)) & 0xff) === 0x55
        ? Math.min(Math.max(countField[0] ?? 1, 1), maxStages)
        : maxStages;
      if (!Number.isInteger(stage) || stage < 0 || stage >= count) {
        throw new Error(`This mouse has no DPI stage ${stage + 1}.`);
      }
      await this.writeFlash(FLASH.currentDpi, new Uint8Array([stage, (0x55 - stage) & 0xff]));
      const confirmed = (await this.readFlash(FLASH.currentDpi, 2))[0];
      if (confirmed !== stage) {
        throw new Error(`The mouse stayed on DPI stage ${(confirmed ?? 0) + 1} instead of ${stage + 1}.`);
      }
      return confirmed;
    });
  }

  async setDpiStageCount(count: number): Promise<number> {
    const maxStages = await this.requireMaxDpiStages();
    if (!Number.isInteger(count) || count < 1 || count > maxStages) {
      throw new Error(`This mouse supports between 1 and ${maxStages} DPI stages.`);
    }
    return await this.withDeviceControl(async () => {
      await this.writeFlash(DPI_STAGE_COUNT_ADDRESS, new Uint8Array([count, (0x55 - count) & 0xff]));
      const confirmed = (await this.readFlash(DPI_STAGE_COUNT_ADDRESS, 2))[0];
      if (confirmed !== count) throw new Error(`The mouse kept ${confirmed} DPI stages instead of ${count}.`);
      const active = (await this.readFlash(FLASH.currentDpi, 2))[0] ?? 0;
      if (active >= confirmed) {
        const clamped = confirmed - 1;
        await this.writeFlash(FLASH.currentDpi, new Uint8Array([clamped, (0x55 - clamped) & 0xff]));
      }
      return confirmed;
    });
  }

  async setDpiStageColor(stage: number, color: string): Promise<string> {
    const maxStages = await this.requireMaxDpiStages();
    if (!Number.isInteger(stage) || stage < 0 || stage >= maxStages) {
      throw new Error(`This mouse has no DPI stage ${stage + 1}.`);
    }
    const { r, g, b } = hexToRgb(color);
    const wanted = `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
    const address = DPI_STAGE_COLORS_ADDRESS + stage * DPI_STAGE_STRIDE;
    const record = new Uint8Array([r, g, b, (0x55 - r - g - b) & 0xff]);
    return await this.withDeviceControl(async () => {
      await this.writeFlash(address, record);
      const stored = await this.readFlash(address, DPI_STAGE_STRIDE);
      const confirmed = decodeStageColor(stored);
      if (confirmed !== wanted) throw new Error(`The mouse kept ${confirmed ?? "an unknown colour"} instead of ${wanted}.`);
      return confirmed;
    });
  }

  /** Fallen models only: writes the main RGB zone and returns what the mouse kept. */
  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    const model = this.model();
    if (!model?.fallenLighting) throw new Error("This mouse does not support changing the lighting yet.");
    const effect = FALLEN_LIGHTING_MODES.find(([mode]) => mode === lighting.mode)?.[1];
    if (effect === undefined) throw new Error(`Unsupported Fallen lighting mode: ${String(lighting.mode)}.`);
    const updated = await this.withDeviceControl(async () => {
      const current = fallenDecodeRgb(await this.readFlash(FALLEN_RGB_ADDRESS, FALLEN_RGB_RECORD_LENGTH));
      // Omitted fields fall back to the stored record, so only trust it when
      // its checksum holds. A request naming every field Steady or the chosen
      // effect uses can still rewrite (and so repair) a corrupt record.
      const complete = lighting.color != null && lighting.brightness != null
        && (lighting.speed != null || effect === FALLEN_RGB_EFFECT.steady);
      if (!current.checksumValid && !complete) {
        throw new Error("The stored lighting record is corrupt; set colour, speed and brightness together to rewrite it.");
      }
      const encoded = fallenEncodeRgb({
        effect,
        color: lighting.color ? hexToRgb(lighting.color) : current.color,
        // A mode switch keeps the slider level, not the raw byte: Streaming uses its own scales.
        speed: lighting.speed ?? current.speed,
        brightness: lighting.brightness != null ? lighting.brightness / 10 : current.brightness,
      });
      await this.writeFlash(FALLEN_RGB_ADDRESS, encoded);
      const confirmed = await this.readFlash(FALLEN_RGB_ADDRESS, FALLEN_RGB_RECORD_LENGTH);
      if (!encoded.every((byte, index) => confirmed[index] === byte)) {
        throw new Error("The mouse did not keep the requested lighting.");
      }
      const lightingState = fallenLighting(confirmed)!;
      if (!model.supportsLightsOffWhileMoving) return lightingState;
      const flagBytes = await this.readFlash(FLASH.lightsOffWhileMoving, 2);
      if (this.lastFlash && this.lastFlash.length > FLASH.lightsOffWhileMoving + 1) {
        this.lastFlash.set(flagBytes, FLASH.lightsOffWhileMoving);
      }
      return {
        ...lightingState,
        lightsOffWhileMoving: decodeLightsOffWhileMoving(flagBytes),
      };
    });
    return updated;
  }

  /** Toggle turning off the main RGB zone while moving (0x00B3, 2-byte checksummed bool). */
  async setLightsOffWhileMoving(enabled: boolean): Promise<boolean> {
    if (!(await this.resolvedModel())?.supportsLightsOffWhileMoving) {
      throw new Error("This mouse does not support turning off lighting while moving.");
    }
    const value = enabled ? 1 : 0;
    return await this.withDeviceControl(async () => {
      await this.writeFlash(FLASH.lightsOffWhileMoving, new Uint8Array([value, (0x55 - value) & 0xff]));
      const confirmed = await this.readFlash(FLASH.lightsOffWhileMoving, 2);
      if ((((confirmed[0] ?? 0) + (confirmed[1] ?? 0)) & 0xff) !== 0x55 || (confirmed[0] !== 0) !== enabled) {
        throw new Error("The mouse did not keep the lighting-off-while-moving setting.");
      }
      if (this.lastFlash && this.lastFlash.length > FLASH.lightsOffWhileMoving + 1) {
        this.lastFlash[FLASH.lightsOffWhileMoving] = value;
        this.lastFlash[FLASH.lightsOffWhileMoving + 1] = (0x55 - value) & 0xff;
      }
      return enabled;
    });
  }

  private async readLightsOffWhileMoving(): Promise<boolean> {
    const addr = FLASH.lightsOffWhileMoving;
    const bytes = this.lastFlash && this.lastFlash.length > addr + 1
      ? this.lastFlash.subarray(addr, addr + 2)
      : await this.withDeviceControl(() => this.readFlash(addr, 2));
    return decodeLightsOffWhileMoving(bytes);
  }

  /**
   * Read active per-button JM03 macros (slots 0..5 at `0x0300 + slot * 0x0180`).
   * Only buttons whose `0x0060 + slot * 4` record is a valid class-`0x06` macro
   * binding for their own slot are returned; unbound slots return `null` even if
   * leftover bytes from a previous macro remain in flash.
   */
  async getMacros(): Promise<(RedragonM913Macro | null)[]> {
    await this.requireMacrosSupport();
    return await this.withDeviceControl(async () => {
      const buttonTable = await this.readFlash(TEEVOLUTION_FLASH.keyFunction, TEEVOLUTION_KEY_TABLE_LENGTH);
      const macros: (RedragonM913Macro | null)[] = [];
      for (const { index } of TEEVOLUTION_BUTTONS) {
        const offset = index * TEEVOLUTION_KEY_RECORD_LENGTH;
        const record = buttonTable.slice(offset, offset + TEEVOLUTION_KEY_RECORD_LENGTH);
        const binding = teevolutionDecodeKeyFunction(record).checksumValid
          ? redragonM913DecodeMacroAction(record)
          : null;
        if (!binding || binding.slot !== index) {
          macros.push(null);
          continue;
        }
        const base = REDRAGON_M913_MACRO_BASE + index * REDRAGON_M913_MACRO_STRIDE;
        const header = await this.readFlash(base, 0x20);
        const count = header[0x1f] ?? 0;
        if (count === 0 || count > REDRAGON_M913_MACRO_MAX_EVENTS) {
          macros.push(null);
          continue;
        }
        const tailLength = redragonM913MacroWrittenLength(count) - 0x20;
        const region = new Uint8Array(0x20 + tailLength);
        region.set(header, 0);
        region.set(await this.readFlash(base + 0x20, tailLength), 0x20);
        const macro = redragonM913DecodeMacro(region);
        macros.push(macro ? { ...macro, repeat: redragonM913MacroRepeatFromCode(binding.repeat) } : null);
      }
      return macros;
    });
  }

  /**
   * Write a JM03 macro into a button's own slot (`0x0300 + slot * 0x0180`) and
   * bind that button to it with a class-`0x06` record. Verifies the macro body
   * before installing the binding and restores the previous slot on failure.
   */
  async setMacro(button: string, macro: RedragonM913Macro): Promise<void> {
    await this.requireMacrosSupport();
    const entry = teevolutionFindButton(button);
    if (!entry) throw new Error(`Unknown button: ${button}.`);
    if (macro.events.length === 0) {
      throw new Error(`Cannot write empty ${button} macro; use clearMacro() instead.`);
    }
    // LAMZU's JM03 configurator writes 0 ms directly for un-delayed steps.
    const region = redragonM913EncodeMacro(macro, { minDelayMs: 0 });
    const written = redragonM913MacroWrittenLength(macro.events.length);
    const action = redragonM913EncodeMacroAction(entry.index, macro.repeat);
    const base = REDRAGON_M913_MACRO_BASE + entry.index * REDRAGON_M913_MACRO_STRIDE;
    const bindingAddress = teevolutionKeyFunctionAddress(entry.index);

    await this.withDeviceControl(async () => {
      const buttonTable = await this.readFlash(TEEVOLUTION_FLASH.keyFunction, TEEVOLUTION_KEY_TABLE_LENGTH);
      const nextTable = new Uint8Array(buttonTable);
      nextTable.set(action, entry.index * TEEVOLUTION_KEY_RECORD_LENGTH);
      if (!teevolutionKeyTableHasLeftClick(nextTable, TEEVOLUTION_BUTTONS.length)) {
        throw new Error("Keep Left Click on at least one button before assigning a macro to this one.");
      }

      const previousBinding = Uint8Array.from(
        buttonTable.subarray(
          entry.index * TEEVOLUTION_KEY_RECORD_LENGTH,
          (entry.index + 1) * TEEVOLUTION_KEY_RECORD_LENGTH,
        ),
      );
      const previousRegion = Uint8Array.from(await this.readFlash(base, REDRAGON_M913_MACRO_STRIDE));
      const restorePrevious = async (originalError: unknown, restoreBinding: boolean): Promise<never> => {
        const details: string[] = [];
        if (restoreBinding) {
          try {
            await this.writeFlash(bindingAddress, previousBinding);
            const restoredBinding = await this.readFlash(bindingAddress, previousBinding.length);
            let bindingMismatch = restoredBinding.length !== previousBinding.length;
            for (let i = 0; !bindingMismatch && i < previousBinding.length; i += 1) {
              if (restoredBinding[i] !== previousBinding[i]) bindingMismatch = true;
            }
            if (bindingMismatch) details.push("Original button binding restoration readback did not match.");
          } catch (restoreError) {
            const detail = restoreError instanceof Error ? restoreError.message : String(restoreError);
            details.push(`Original button binding restoration failed: ${detail}`);
          }
        }
        try {
          await this.writeFlash(base, previousRegion);
          const restored = await this.readFlash(base, previousRegion.length);
          let mismatch = restored.length !== previousRegion.length;
          for (let i = 0; !mismatch && i < previousRegion.length; i += 1) {
            if (restored[i] !== previousRegion[i]) mismatch = true;
          }
          if (mismatch) details.push("Original macro restoration readback did not match.");
        } catch (restoreError) {
          const detail = restoreError instanceof Error ? restoreError.message : String(restoreError);
          details.push(`Original macro restoration failed: ${detail}`);
        }
        const originalDetail = originalError instanceof Error ? originalError.message : String(originalError);
        if (details.length > 0) throw new Error(`${originalDetail} ${details.join(" ")}`);
        throw originalError;
      };

      try {
        await this.writeFlash(base, region.subarray(0, written));
        const confirmedRegion = await this.readFlash(base, written);
        for (let i = 0; i < written; i += 1) {
          if (confirmedRegion[i] !== region[i]) {
            throw new Error(`The mouse did not confirm the ${button} macro contents.`);
          }
        }
      } catch (error) {
        await restorePrevious(error, false);
      }

      try {
        await this.writeFlash(bindingAddress, action);
        const confirmedAction = await this.readFlash(bindingAddress, TEEVOLUTION_KEY_RECORD_LENGTH);
        for (let i = 0; i < TEEVOLUTION_KEY_RECORD_LENGTH; i += 1) {
          if (confirmedAction[i] !== action[i]) {
            throw new Error(`The mouse did not confirm the ${button} macro binding.`);
          }
        }
      } catch (error) {
        await restorePrevious(error, true);
      }
    });
  }

  /**
   * Clear a button's macro slot by writing an empty checksummed JM03 macro
   * header (40 bytes: 32 zero bytes, `0x55` checksum at `0x20`, 7 padding bytes).
   * Remap the button via `setButtonMapping` to restore its normal click action.
   */
  async clearMacro(button: string): Promise<void> {
    await this.requireMacrosSupport();
    const entry = teevolutionFindButton(button);
    if (!entry) throw new Error(`Unknown button: ${button}.`);
    const base = REDRAGON_M913_MACRO_BASE + entry.index * REDRAGON_M913_MACRO_STRIDE;
    // On Lamzu's JM03 firmware, an unaligned 0x20-byte zero write is ignored;
    // a 40-byte checksummed empty record (count = 0, checksum = 0x55) commits.
    const empty = redragonM913EncodeMacro({ name: "", repeat: 1, events: [] }, { minDelayMs: 0 });
    const written = redragonM913MacroWrittenLength(0);
    const payload = empty.subarray(0, written);
    await this.withDeviceControl(async () => {
      await this.writeFlash(base, payload);
      const confirmed = await this.readFlash(base, written);
      if (confirmed.length !== payload.length || confirmed.some((byte, index) => byte !== payload[index])) {
        throw new Error(`The mouse did not clear the ${button} macro.`);
      }
    });
  }

  private model(): AresonModel | undefined {
    const info = this.deviceInfo;
    return info ? ARESON_MODELS.get((info.cid << 8) | info.mid) : undefined;
  }

  private async resolvedModel(): Promise<AresonModel | undefined> {
    const info = this.deviceInfo ?? await this.readDeviceInfo();
    return ARESON_MODELS.get((info.cid << 8) | info.mid);
  }

  private async requireMaxDpiStages(): Promise<number> {
    const maxStages = (await this.resolvedModel())?.maxDpiStages;
    if (!maxStages) throw new Error("This mouse does not support editing DPI stages yet.");
    return maxStages;
  }

  private async requireMacrosSupport(): Promise<void> {
    if (!(await this.resolvedModel())?.supportsMacros) {
      throw new Error("This mouse does not support onboard macros yet.");
    }
  }

  private labelMacroButtons(mappings: Record<string, string>, flash: Uint8Array): Record<string, string> {
    const updated = { ...mappings };
    for (const { name, index } of TEEVOLUTION_BUTTONS) {
      const offset = TEEVOLUTION_FLASH.keyFunction + index * TEEVOLUTION_KEY_RECORD_LENGTH;
      if (flash.length < offset + TEEVOLUTION_KEY_RECORD_LENGTH) continue;
      const record = flash.slice(offset, offset + TEEVOLUTION_KEY_RECORD_LENGTH);
      const binding = teevolutionDecodeKeyFunction(record).checksumValid
        ? redragonM913DecodeMacroAction(record)
        : null;
      if (binding !== null && binding.slot === index) {
        updated[name] = "Macro";
      }
    }
    return updated;
  }

  private readOnboardDpiStages(flash: Uint8Array, maxStages: number): {
    dpiStages: number[];
    activeDpiStage: number;
    dpiStageColors?: string[];
  } | null {
    if (flash.length < DPI_STAGE_COLORS_ADDRESS + maxStages * DPI_STAGE_STRIDE) return null;
    const rawCount = flash[DPI_STAGE_COUNT_ADDRESS] ?? 0;
    const countChecksum = flash[DPI_STAGE_COUNT_ADDRESS + 1] ?? 0;
    if (((rawCount + countChecksum) & 0xff) !== 0x55 || rawCount < 1) return null;
    const count = Math.min(rawCount, maxStages);
    const dpiStages: number[] = [];
    const colors: string[] = [];
    let colorsValid = true;
    for (let stage = 0; stage < count; stage += 1) {
      const valueOffset = FLASH.dpiValues + stage * DPI_STAGE_STRIDE;
      const dpi = this.decodeDpi(flash.slice(valueOffset, valueOffset + DPI_STAGE_STRIDE));
      if (dpi === null) return null;
      dpiStages.push(dpi);
      const colorOffset = DPI_STAGE_COLORS_ADDRESS + stage * DPI_STAGE_STRIDE;
      const color = decodeStageColor(flash.slice(colorOffset, colorOffset + DPI_STAGE_STRIDE));
      if (color === null) colorsValid = false;
      else colors.push(color);
    }
    const activeDpiStage = Math.min(flash[FLASH.currentDpi] ?? 0, count - 1);
    return {
      dpiStages,
      activeDpiStage,
      ...(colorsValid ? { dpiStageColors: colors } : {}),
    };
  }

  protected override isVgnReceiver(): boolean {
    return true;
  }

  protected override async sendPacket(packet: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.device.sendFeatureReport(COMMAND_REPORT_ID, packet);
  }
}

function decodeLightsOffWhileMoving(bytes: Uint8Array): boolean {
  const value = bytes[0] ?? 0;
  const checksum = bytes[1] ?? 0;
  return ((value + checksum) & 0xff) === 0x55 ? value !== 0 : false;
}

function decodeStageColor(record: Uint8Array): string | null {
  if (record.length < DPI_STAGE_STRIDE) return null;
  const r = record[0] ?? 0;
  const g = record[1] ?? 0;
  const b = record[2] ?? 0;
  const checksum = record[3] ?? 0;
  if (((r + g + b + checksum) & 0xff) !== 0x55) return null;
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function hexToRgb(color: string): { r: number; g: number; b: number } {
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) throw new Error(`Expected a #rrggbb colour, got ${color}.`);
  const value = Number.parseInt(match[1]!, 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

function fallenLighting(raw: Uint8Array): MouseLighting | null {
  const record = fallenDecodeRgb(raw);
  if (!record.checksumValid) return null;
  const hex = (value: number) => value.toString(16).padStart(2, "0");
  return {
    zone: "Mouse",
    modes: FALLEN_LIGHTING_MODES.map(([mode]) => mode),
    mode: FALLEN_LIGHTING_MODES.find(([, effect]) => effect === record.effect)?.[0] ?? null,
    color: `#${hex(record.color.r)}${hex(record.color.g)}${hex(record.color.b)}`,
    color2: null,
    colorModes: FALLEN_COLOR_MODES,
    dualColorModes: [],
    reactiveModes: FALLEN_SPEED_MODES,
    speeds: FALLEN_LEVELS,
    speed: record.speed,
    brightness: record.brightness * 10,
    brightnessLevels: FALLEN_LEVELS.map((level) => level * 10),
  };
}
