import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.ts";
import { pulsarVgnDpiOptions } from "@openmouse/protocol/pulsar";
import {
  FALLEN_RGB_ADDRESS,
  FALLEN_RGB_EFFECT,
  FALLEN_RGB_RECORD_LENGTH,
  fallenDecodeRgb,
  fallenEncodeRgb,
  type FallenRgbEffect,
} from "@openmouse/protocol/fallen";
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

interface AresonModel {
  brand: MouseStatus["brand"];
  name: string;
  dpiMin: number;
  dpiMax: number;
  /** The main RGB zone speaks the Fallen lighting codec at 0x00a0. */
  fallenLighting?: boolean;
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
    const transport = this.device.productId === WIRED_PRODUCT_ID ? "USB · Areson report 8" : "2.4 GHz receiver · Areson report 8";
    const lighting = model?.fallenLighting
      ? fallenLighting(await this.withDeviceControl(() => this.readFlash(FALLEN_RGB_ADDRESS, FALLEN_RGB_RECORD_LENGTH)))
      : null;
    return {
      ...status,
      ...(model ? { brand: model.brand } : {}),
      ...(lighting ? { lighting } : {}),
      name: model?.name ?? (/pulsar/i.test(productName) ? productName : `Pulsar ${productName}`),
      connectionDetail: model ? `${transport} · ${status.connectionDetail}` : transport,
      // Codes 1 and 2 are 1 mm and 2 mm; the 0.7 mm code 3 does not exist here.
      supportedLiftOffDistances: ["Medium", "High"],
    };
  }

  override getDpiOptions(): number[] {
    const model = this.model();
    const [min, max] = model ? [model.dpiMin, model.dpiMax] : [0, DPI_MAX];
    return pulsarVgnDpiOptions().filter((dpi) => dpi >= min && dpi <= max);
  }

  /** Fallen models only: writes the main RGB zone and returns what the mouse kept. */
  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    if (!this.model()?.fallenLighting) throw new Error("This mouse does not support changing the lighting yet.");
    const effect = FALLEN_LIGHTING_MODES.find(([mode]) => mode === lighting.mode)?.[1];
    if (effect === undefined) throw new Error(`Unsupported Fallen lighting mode: ${String(lighting.mode)}.`);
    return await this.withDeviceControl(async () => {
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
      return fallenLighting(confirmed)!;
    });
  }

  private model(): AresonModel | undefined {
    const info = this.deviceInfo;
    return info ? ARESON_MODELS.get((info.cid << 8) | info.mid) : undefined;
  }

  protected override isVgnReceiver(): boolean {
    return true;
  }

  protected override async sendPacket(packet: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.device.sendFeatureReport(COMMAND_REPORT_ID, packet);
  }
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
