import type { MouseLighting, MouseLightingMode, MouseStatus } from "../mouse-types.js";
import {
  ACTIONS, BUTTONS, DEFAULT_ACTIONS, DPI_MAX, DPI_MIN, DPI_STEP, HASTE2_PRODUCTS, HASTE2_RECEIVER_PID,
  HASTE2_VENDOR_ID, MAX_STAGES, POLLING_CODES, READ, REPORT_BYTES, WRITE, ackStatus, battery, buttonAction,
  deviceInfo, dpiPacket, formatColor, isReply, packet, parseButtonPage, parseColor, parseDpi, readStage,
  stageIndices, u16, validateDpi, writeStage, type Assignment, type Command, type DpiTable, type Slot,
} from "../../hyperx/haste2-wireless.js";

const MODEL = "HyperX Pulsefire Haste 2 Wireless";
const REPORT_INTERVAL_MS = 10;
const RESPONSE_TIMEOUT_MS = 1000;
const MODE_CODES: Partial<Record<MouseLightingMode, number>> = { Off: 0, Static: 1, "Breathing single": 2, Cycling: 4 };
const MODES = Object.keys(MODE_CODES) as MouseLightingMode[];
const SPEEDS = Array.from({ length: 255 }, (_, index) => index + 1);
const SAME = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a.length === b.length && Array.from(a).every((byte, index) => byte === b[index]);

function declares(reports: readonly HIDReportInfo[], id: number): boolean {
  return reports.some((report) => report.reportId === id &&
    report.items.reduce((bits, item) => bits + item.reportSize * item.reportCount, 0) === (REPORT_BYTES - 1) * 8);
}

function controlCollection(collection: HIDCollectionInfo): boolean {
  return collection.usagePage === 0xff00 && collection.usage === 1 &&
    declares(collection.outputReports, READ.info[0]) &&
    declares(collection.inputReports, READ.info[0] + 1) &&
    declares(collection.outputReports, READ.dpi[0]) &&
    declares(collection.inputReports, READ.dpi[0] + 1) &&
    declares(collection.inputReports, 0xff);
}

class ReportTimeout extends Error {}

interface PendingReport {
  accept: (bytes: Uint8Array) => void;
  fail: (error: Error) => void;
}

export class HyperXHaste2WirelessHidClient {
  private tail: Promise<unknown> = Promise.resolve();
  private pending: PendingReport | null = null;
  private listening = false;
  private closing: Promise<void> | null = null;
  private generation = 0;
  private verified = false;
  private linked: boolean | undefined;
  private nextSendAt = 0;
  private blockedUntil = 0;

  constructor(readonly device: HIDDevice) {}

  static isSupported(device: HIDDevice): boolean {
    return device.vendorId === HASTE2_VENDOR_ID && HASTE2_PRODUCTS.some((pid) => pid === device.productId) &&
      device.collections.filter(controlCollection).length === 1;
  }

  get supportedPollingRates(): number[] { return [...POLLING_CODES.keys()]; }

  getDpiOptions(): number[] {
    return Array.from({ length: (DPI_MAX - DPI_MIN) / DPI_STEP + 1 }, (_, index) => DPI_MIN + index * DPI_STEP);
  }

  private get receiver(): boolean { return this.device.productId === HASTE2_RECEIVER_PID; }

  private onReport = (event: HIDInputReportEvent): void => {
    if (event.data.byteLength !== REPORT_BYTES - 1) return;
    const bytes = new Uint8Array(REPORT_BYTES);
    bytes[0] = event.reportId;
    bytes.set(new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength), 1);
    if (this.receiver && bytes[0] === 0xfb && bytes[1] === 0x0a && bytes[2] <= 1) {
      this.linked = bytes[2] === 1;
    }
    this.pending?.accept(bytes);
  };

  async open(): Promise<void> {
    if (!HyperXHaste2WirelessHidClient.isSupported(this.device)) {
      throw new Error("Haste 2 Wireless control collection was not found.");
    }
    if (!this.device.opened) await this.device.open();
    if (!this.listening) {
      this.device.addEventListener("inputreport", this.onReport);
      this.listening = true;
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.generation++;
    this.pending?.fail(new Error("Haste 2 Wireless disconnected."));
    this.closing = this.tail.then(async () => {
      if (this.listening) this.device.removeEventListener("inputreport", this.onReport);
      this.listening = false;
      this.verified = false;
      this.linked = undefined;
      this.blockedUntil = 0;
      if (this.device.opened) await this.device.close();
    }).finally(() => { this.closing = null; });
    this.tail = this.closing.catch(() => {});
    return this.closing;
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const generation = this.generation;
    const result = this.tail.then(async () => {
      if (generation !== this.generation) throw new Error("Haste 2 Wireless disconnected.");
      await this.open();
      if (generation !== this.generation) throw new Error("Haste 2 Wireless disconnected.");
      return operation();
    });
    this.tail = result.catch(() => {});
    return result;
  }

  private async exchange(bytes: Uint8Array<ArrayBuffer>, response: "reply" | "ack"): Promise<Uint8Array> {
    const command: Command = [bytes[0], bytes[1]];
    const label = command.map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
    const generation = this.generation;
    const wait = Math.max(this.nextSendAt, this.blockedUntil) - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (this.closing || generation !== this.generation || !this.device.opened) {
      throw new Error("Haste 2 Wireless disconnected.");
    }
    if (this.receiver && this.linked === false && !SAME(command, READ.link) && !SAME(command, READ.info)) {
      throw new Error("Move the Haste 2 Wireless to wake it, then retry.");
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        this.pending = { fail: reject, accept: () => {} };
        timer = setTimeout(() => reject(new ReportTimeout(`Haste 2 Wireless timed out on ${label}. Move the mouse and retry.`)), RESPONSE_TIMEOUT_MS);
      });
      const pending = this.pending!;
      const reply = new Promise<Uint8Array>((resolve) => {
        pending.accept = (input) => {
          if (this.receiver && input[0] === 0xfb && input[1] === 0x0a && this.linked === false &&
            !SAME(command, READ.info) && !SAME(command, READ.link)) {
            pending.fail(new Error("The Haste 2 Wireless lost its receiver link."));
            return;
          }
          const status = ackStatus(input, command);
          if (status !== undefined && status !== 0) {
            pending.fail(new Error(`Haste 2 Wireless rejected ${label} (status ${status}).`));
          } else if (response === "ack" ? status === 0 : isReply(input, command)) {
            resolve(input);
          }
        };
      });
      this.nextSendAt = performance.now() + REPORT_INTERVAL_MS;
      const sent = Promise.resolve().then(() => {
        if (generation !== this.generation) throw new Error("Haste 2 Wireless disconnected.");
        return this.device.sendReport(bytes[0], bytes.subarray(1));
      });
      const [input] = await Promise.race([Promise.all([reply, sent]), deadline]);
      return input;
    } catch (error) {
      // The protocol has no sequence number. Give a delayed response time
      // to drain before another request can use the same command.
      this.blockedUntil = performance.now() + RESPONSE_TIMEOUT_MS;
      throw error;
    } finally {
      clearTimeout(timer);
      this.pending = null;
    }
  }

  private query(command: Command, payload: number[] = []): Promise<Uint8Array> {
    return this.exchange(packet(command, payload), "reply");
  }

  private async ready(): Promise<void> {
    if (!this.verified) {
      deviceInfo(await this.query(READ.info), this.device.productId);
      this.verified = true;
    }
    if (this.receiver) {
      const link = (await this.query(READ.link))[2];
      if (link > 1) throw new Error("Haste 2 Wireless returned an invalid receiver state.");
      this.linked = link === 1;
      if (!this.linked) throw new Error("Move the Haste 2 Wireless to wake it, then retry.");
    }
  }

  private async readDpi(slot: Slot): Promise<DpiTable> {
    const reply = await this.query(READ.dpi, [slot]);
    try {
      return parseDpi(reply);
    } catch (error) {
      if (!this.receiver) throw error;
      // On RF the receiver can send an incomplete table as the mouse wakes.
      // Confirm the link and fetch the table again before exposing any values.
      await this.ready();
      return parseDpi(await this.query(READ.dpi, [slot]));
    }
  }

  private async writeDpi(table: DpiTable, slot: Slot): Promise<void> {
    const request = dpiPacket(table, slot);
    await this.exchange(request, "ack");
    const observed = await this.readDpi(slot);
    if (table.rate !== observed.rate || table.mask !== observed.mask || table.active !== observed.active ||
      !stageIndices(table).every((index) => {
        const wanted = readStage(table, index);
        const actual = readStage(observed, index);
        return wanted.dpi === actual.dpi && SAME(wanted.rgb, actual.rgb);
      })) {
      throw new Error("Haste 2 Wireless did not retain the requested DPI table.");
    }
  }

  private changeDpi<T>(edit: (table: DpiTable) => T): Promise<T> {
    return this.run(async () => {
      await this.ready();
      const table = await this.readDpi(0);
      const result = edit(table);
      await this.writeDpi(table, 0);
      return result;
    });
  }

  setDpi(dpi: number, dpiY = dpi): Promise<number> {
    if (dpi !== dpiY) return Promise.reject(new Error("Haste 2 Wireless uses a single DPI value for both axes."));
    return this.changeDpi((table) => {
      writeStage(table, table.active, dpi, readStage(table, table.active).rgb);
      return dpi;
    });
  }

  setPollingRate(rate: number): Promise<number> {
    return this.changeDpi((table) => { table.rate = rate; return rate; });
  }

  private stageIndex(table: DpiTable, stage: number): number {
    const index = stageIndices(table)[stage];
    if (index === undefined) throw new Error("That DPI stage is disabled.");
    return index;
  }

  setActiveDpiStage(stage: number): Promise<number> {
    return this.changeDpi((table) => { table.active = this.stageIndex(table, stage); return stage; });
  }

  setDpiStageValue(stage: number, dpi: number): Promise<number> {
    return this.changeDpi((table) => {
      const index = this.stageIndex(table, stage);
      writeStage(table, index, dpi, readStage(table, index).rgb);
      return dpi;
    });
  }

  setDpiStageColor(stage: number, color: string): Promise<string> {
    return this.changeDpi((table) => {
      const index = this.stageIndex(table, stage);
      const rgb = parseColor(color);
      const offset = index * 5 + 2;
      table.slots.set(rgb, offset);
      return formatColor(rgb);
    });
  }

  setDpiStageCount(count: number): Promise<number> {
    return this.changeDpi((table) => {
      if (!Number.isInteger(count) || count < 1 || count > MAX_STAGES) throw new Error("Expected one to five DPI stages.");
      const indices = stageIndices(table);
      if (count < indices.length) {
        for (const index of indices.slice(count)) table.mask &= ~(1 << index);
        if (!(table.mask & (1 << table.active))) table.active = indices[count - 1];
      } else if (count > indices.length) {
        const active = readStage(table, table.active);
        validateDpi(active.dpi);
        while (stageIndices(table).length < count) {
          const index = Array.from({ length: 8 }, (_, position) => position).find((position) => !(table.mask & (1 << position)))!;
          writeStage(table, index, active.dpi, active.rgb);
          table.mask |= 1 << index;
        }
      }
      return count;
    });
  }

  private async sensor(slot: Slot): Promise<Uint8Array> {
    return (await this.query(READ.sensor, [slot])).slice(2, 7);
  }

  private async writeSensor(settings: Uint8Array, slot: Slot): Promise<void> {
    await this.exchange(packet(WRITE.sensor, [slot, 0, ...settings]), "ack");
    if (!SAME(await this.sensor(slot), settings)) throw new Error("Haste 2 Wireless did not retain the requested sensor settings.");
  }

  setLiftOffDistance(value: NonNullable<MouseStatus["liftOffDistance"]>): Promise<void> {
    return this.run(async () => {
      if (value !== "Low" && value !== "High") throw new Error("Expected Low or High lift-off distance.");
      await this.ready();
      const settings = await this.sensor(0);
      settings[3] = value === "High" ? 2 : 0;
      await this.writeSensor(settings, 0);
    });
  }

  private async readLighting(slot: Slot): Promise<{ bytes: Uint8Array; brightness: number }> {
    const bytes = await this.query(READ.lighting, [slot]);
    const brightness = (await this.query(READ.brightness, [slot]))[2];
    return { bytes, brightness };
  }

  private lightingStatus({ bytes, brightness }: Awaited<ReturnType<HyperXHaste2WirelessHidClient["readLighting"]>>): MouseLighting {
    const duration = u16(bytes, 3);
    const mode = MODES.find((name) => MODE_CODES[name] === bytes[2]) ?? null;
    return {
      zone: "Scroll wheel",
      modes: MODES,
      mode,
      color: bytes[6] === 1 ? formatColor([bytes[7], bytes[8], bytes[9]]) : null,
      color2: null,
      colorModes: ["Static", "Breathing single"],
      dualColorModes: [],
      reactiveModes: ["Breathing single", "Cycling"],
      speeds: SPEEDS,
      speed: duration >= 1 && duration <= 255 ? 256 - duration : null,
      brightness: Math.round(brightness * 100 / 255),
      brightnessLevels: [0, 25, 50, 75, 100],
    };
  }

  private async writeBrightness(raw: number, slot: Slot): Promise<void> {
    await this.exchange(packet(WRITE.brightness, [slot, 0, raw]), "ack");
    if ((await this.query(READ.brightness, [slot]))[2] !== raw) {
      throw new Error("Haste 2 Wireless did not retain the requested brightness.");
    }
  }

  setLighting(wanted: Pick<MouseLighting, "mode" | "color" | "brightness" | "speed">): Promise<MouseLighting> {
    return this.run(async () => {
      await this.ready();
      const current = await this.readLighting(0);
      const old = this.lightingStatus(current);
      const mode = wanted.mode;
      const code = mode === null ? undefined : MODE_CODES[mode];
      const level = wanted.brightness;
      if (level != null && (!Number.isInteger(level) || level < 0 || level > 100)) throw new Error("Expected a brightness from 0 to 100.");
      if (mode !== null && code === undefined) throw new Error("Unsupported Haste 2 Wireless lighting mode.");
      if (code !== undefined && (mode !== old.mode || (mode !== null &&
        ((old.colorModes.includes(mode) && wanted.color !== old.color) ||
          (old.reactiveModes.includes(mode) && wanted.speed !== old.speed))))) {
        const animated = mode === "Breathing single" || mode === "Cycling";
        const speed = wanted.speed ?? old.speed ?? 206;
        if (animated && !SPEEDS.includes(speed)) throw new Error("Invalid Haste 2 Wireless lighting speed.");
        const newSettings = current.bytes.slice(2, 30);
        const color = mode === "Static" || mode === "Breathing single" ? parseColor(wanted.color ?? old.color ?? "#ffffff") : null;
        newSettings.set([code, animated ? 256 - speed : 0, 0, 0, color ? 1 : mode === "Cycling" ? 0xfe : 0], 0);
        if (color) newSettings.set(color, 5);
        await this.exchange(packet(WRITE.lighting, [0, 0, ...newSettings]), "reply");
        const observed = await this.query(READ.lighting, [0]);
        if (observed[2] !== code || (animated && observed[3] !== 256 - speed) ||
          (color && (observed[6] !== 1 || !SAME(observed.subarray(7, 10), color)))) {
          throw new Error("Haste 2 Wireless did not retain the requested lighting effect.");
        }
      }
      if (level != null && level !== old.brightness) await this.writeBrightness(Math.floor(level * 255 / 100), 0);
      return this.lightingStatus(await this.readLighting(0));
    });
  }

  async setLightingBrightness(percent: number): Promise<number> {
    const result = await this.setLighting({ mode: null, color: null, speed: null, brightness: percent });
    return result.brightness!;
  }

  private async assignments(slot: Slot): Promise<Assignment[]> {
    const total = await this.query(READ.buttonPages, [slot, 1]);
    const pages = total[2];
    if (pages > 1) throw new Error("Haste 2 Wireless returned an unexpected button page count.");
    if (!pages) return [];
    const entries = parseButtonPage(await this.query(READ.buttons, [slot, 0]));
    const seen = new Set(entries.map((entry) => entry[1]));
    if (total[3] !== entries.length || seen.size !== entries.length ||
      entries.some((entry) => !BUTTONS.some((_, index) => entry[1] === 1 << index))) {
      throw new Error("Haste 2 Wireless returned an invalid button table.");
    }
    return entries;
  }

  setButtonMapping(button: string, action: string): Promise<void> {
    return this.run(async () => {
      const index = BUTTONS.findIndex((name) => name === button);
      const mapping = Object.hasOwn(ACTIONS, action) ? ACTIONS[action as keyof typeof ACTIONS] : undefined;
      if (index < 2 || !mapping) throw new Error("That Haste 2 Wireless button or action is unavailable.");
      await this.ready();
      const previous = await this.assignments(0);
      const id = 1 << index;
      const entry = previous.find((item) => item[1] === id);
      if (entry && !buttonAction(entry)) throw new Error("That button has an assignment this driver cannot edit.");
      const next = previous.filter((item) => item[1] !== id);
      if (action !== DEFAULT_ACTIONS[index]) next.push([mapping[0], id, mapping[1], mapping[2]]);
      if ((!entry && action === DEFAULT_ACTIONS[index]) || (entry && buttonAction(entry) === action)) return;
      if (previous.some((item) => !buttonAction(item))) throw new Error("The button table contains assignments this driver cannot safely rewrite.");
      await this.exchange(packet(WRITE.resetButtonTable, [0, 0, 0]), "ack");
      if (next.length > 0) {
        await this.exchange(packet(WRITE.buttonHeader, [0, 0, 1, 1, next.length]), "ack");
        await this.exchange(packet(WRITE.buttonPage, [0, 0, ...next.flat()]), "reply");
      }
      const observed = await this.assignments(0);
      if (observed.length !== next.length || !next.every((item) => observed.some((actual) => SAME(item, actual)))) {
        throw new Error("Haste 2 Wireless did not retain the requested button assignments.");
      }
    });
  }

  /** Slot 1 contains the single onboard profile. These fields have confirmed getters. */
  readOnboardSettings() {
    return this.run(async () => {
      await this.ready();
      const table = await this.readDpi(1);
      return {
        dpiStages: stageIndices(table).map((index) => readStage(table, index)),
        activeDpiStage: stageIndices(table).indexOf(table.active),
        pollingRateHz: table.rate,
        sensor: Array.from(await this.sensor(1)),
        brightness: (await this.query(READ.brightness, [1]))[2],
      };
    });
  }

  saveOnboardSettings(): Promise<void> {
    return this.run(async () => {
      await this.ready();
      const liveDpi = await this.readDpi(0);
      const savedDpi = await this.readDpi(1);
      const liveSensor = await this.sensor(0);
      const savedSensor = await this.sensor(1);
      const liveBrightness = (await this.query(READ.brightness, [0]))[2];
      const savedBrightness = (await this.query(READ.brightness, [1]))[2];
      if (liveSensor[3] !== 0 && liveSensor[3] !== 2) throw new Error("Haste 2 Wireless reported an unknown lift-off distance.");
      if (!SAME(dpiPacket(liveDpi, 1), dpiPacket(savedDpi, 1))) await this.writeDpi(liveDpi, 1);
      if (liveSensor[3] !== savedSensor[3]) {
        savedSensor[3] = liveSensor[3];
        await this.writeSensor(savedSensor, 1);
      }
      if (liveBrightness !== savedBrightness) await this.writeBrightness(liveBrightness, 1);
    });
  }

  async readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      await this.ready();
      const table = await this.readDpi(0);
      const indices = stageIndices(table);
      const stages = indices.map((index) => readStage(table, index));
      const dpi = readStage(table, table.active).dpi;
      const lod = (await this.sensor(0))[3];
      const power = await this.query(READ.battery).then(battery).catch((error: unknown) => {
        if (this.receiver || !(error instanceof ReportTimeout)) throw error;
        return null;
      });
      const lighting = this.lightingStatus(await this.readLighting(0));
      const entries = await this.assignments(0);
      const actions = BUTTONS.map((button, index) => {
        const entry = entries.find((item) => item[1] === 1 << index);
        return [button, entry ? buttonAction(entry) ?? "Unknown" : DEFAULT_ACTIONS[index]] as const;
      });
      return {
        brand: "HyperX", name: MODEL,
        ui: {
          family: "hyperx", defaultDisplayName: MODEL, hideUnsupportedPollingRates: true, hideProcessingCard: true,
          hideSleepCard: true, hideSignalCard: true, hideSingleDpi: true,
          dpiStageEditor: { maxStages: MAX_STAGES, countEditable: true, minDpi: DPI_MIN, maxDpi: DPI_MAX, stepDpi: DPI_STEP },
        },
        connectionType: this.receiver ? "Wireless" : "Wired",
        connectionDetail: this.receiver ? "2.4 GHz receiver" : "USB",
        batteryPercent: power?.percent ?? null,
        batteryState: power?.state ?? "Unknown",
        batteryVoltageMv: power?.voltageMv ?? null,
        batteryTemperatureC: power?.temperatureC ?? null,
        dpi, dpiY: dpi, dpiStages: stages.map((stage) => stage.dpi), activeDpiStage: indices.indexOf(table.active),
        dpiStageColors: stages.map((stage) => formatColor(stage.rgb)),
        pollingRateHz: table.rate, supportedPollingRates: this.supportedPollingRates,
        liftOffDistance: lod === 0 ? "Low" : lod === 2 ? "High" : null, supportedLiftOffDistances: ["Low", "High"],
        firmware: [], activeProfile: null, lighting,
        buttonMappings: Object.fromEntries(actions),
        buttonOptions: [...Object.keys(ACTIONS)],
        fixedButtons: actions.some(([, action]) => action === "Unknown") ? [...BUTTONS] : [...BUTTONS.slice(0, 2)],
      };
    });
  }
}
