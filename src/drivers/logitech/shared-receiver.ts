import {
  BOLT_PAIRING_SLOTS as PAIRING_SLOTS,
  HIDPP_USAGE_PAGE,
  hidpp10ErrorMessage,
  hidppErrorMessage,
  SECONDARY_SOFTWARE_ID,
  secondarySoftwareIdClaimed,
  withSoftwareId,
} from "../../logitech/index.ts";

const SHORT = 0x10;
const LONG = 0x11;
const DEVICE_CONNECTION = 0x41;
const RECEIVER_INDEX = 0xff;
const GET_LONG_REGISTER = 0x83;
const RECEIVER_INFO = 0xb5;
const PAIRING_INFO = 0x20;
const DISCOVERY_TIMEOUT = 350;
const STALE_REPLY_WINDOW_MS = 6000;
const REPORT_LENGTH: Readonly<Record<number, number>> = { [SHORT]: 6, [LONG]: 19 };

const DEVICE_INFORMATION = 0x0003;
const DEVICE_NAME = 0x0005;
const DPI_FEATURES = [0x2202, 0x2201];

export interface LogitechReceiverSlot {
  index: number;
  modelIds: readonly number[];
  name: string | null;
  hasDpi: boolean;
}

export interface LogitechReceiverPairing {
  wpid: number;
  kind: "keyboard" | "mouse" | null;
}

export interface LogitechReceiverLink {
  index: number;
  wpid: number;
  online: boolean;
}

export class LogitechReceiverTimeoutError extends Error {}

export interface LogitechReceiverTrace {
  slot: number;
  feature: number;
  outcome: "reply" | "rejected" | "timeout" | "ignored" | "notification";
}

export function logitechReceiverReportIds(device: HIDDevice): ReadonlySet<number> {
  const reportIds = new Set<number>();
  const declared = new Set<number>();
  function visit(collections: readonly HIDCollectionInfo[]): void {
    for (const collection of collections) {
      if (collection.usagePage === HIDPP_USAGE_PAGE) {
        if (collection.usage === 1) reportIds.add(SHORT);
        if (collection.usage === 2) reportIds.add(LONG);
        for (const report of collection.outputReports ?? []) declared.add(report.reportId);
      }
      visit(collection.children ?? []);
    }
  }
  visit(device.collections);
  return declared.size ? new Set([...declared].filter(id => id in REPORT_LENGTH)) : reportIds;
}

type ReportListener = (event: HIDInputReportEvent) => void;

interface PendingRequest {
  slot: number;
  feature: number;
  address: number;
  pairingSubregister?: number;
  finish: (error: Error | null, data?: Uint8Array) => void;
}

/** One HID++ request at a time across all clients using a receiver. */
export class LogitechSharedReceiver {
  private readonly reportDevices = new Map<number, HIDDevice>();
  private readonly listening = new Set<HIDDevice>();
  private readonly endpoints = new Map<number, LogitechReceiverEndpoint>();
  private readonly lifetime = new AbortController();
  private opening: Promise<void> | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private pending: PendingRequest | null = null;
  private softwareId = 0;
  private readonly staleReplies = new Map<number, number>();
  private pairingRetryAfter = 0;

  constructor(
    readonly device: HIDDevice,
    interfaces: readonly HIDDevice[],
    private readonly onLink: (link: LogitechReceiverLink) => void,
    private readonly trace?: (event: LogitechReceiverTrace) => void,
  ) {
    for (const member of [device, ...interfaces]) {
      for (const id of logitechReceiverReportIds(member)) {
        if (!this.reportDevices.has(id)) this.reportDevices.set(id, member);
      }
    }
  }

  supportsReport(reportId: number): boolean {
    return this.reportDevices.has(reportId);
  }

  ownsInterface(device: HIDDevice): boolean {
    return [...this.reportDevices.values()].includes(device);
  }

  private readonly onReport = (event: HIDInputReportEvent): void => {
    const length = REPORT_LENGTH[event.reportId];
    if (!length || event.data.byteLength < length) return;
    const data = new Uint8Array(event.data.buffer, event.data.byteOffset, length);
    const [slot, feature, address, flags, wpidLow, wpidHigh] = data;
    const pending = this.pending;
    if (pending && pending.slot === slot) {
      if ((feature === 0x8f || feature === 0xff) && address === pending.feature && flags === pending.address) {
        const message = feature === 0x8f ? hidpp10ErrorMessage(data[4]) : hidppErrorMessage(data[4]);
        pending.finish(new Error(message));
        return;
      }
      if (feature === pending.feature && address === pending.address
        && (pending.pairingSubregister === undefined || flags === pending.pairingSubregister)) {
        pending.finish(null, data.slice());
        return;
      }
    }
    if (event.reportId === SHORT && feature === DEVICE_CONNECTION && (address === 0x11 || address === 0x0c)
      && PAIRING_SLOTS.some(candidate => candidate === slot)) {
      this.onLink({ index: slot, wpid: (wpidHigh << 8) | wpidLow, online: (flags & 0x40) === 0 });
      return;
    }
    if ((address & 0x0f) === 0 && feature !== 0x8f && feature !== 0xff) {
      const endpoint = this.endpoints.get(slot);
      if (endpoint) {
        this.trace?.({ slot, feature, outcome: "notification" });
        endpoint.notify(event);
      }
    } else {
      this.trace?.({ slot, feature, outcome: "ignored" });
    }
  };

  open(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.reject(this.lifetime.signal.reason);
    if (!this.opening) {
      this.opening = this.openInterfaces().catch(async error => {
        await this.closeInterfaces();
        this.opening = null;
        throw error;
      });
    }
    return this.opening;
  }

  private async openInterfaces(): Promise<void> {
    for (const device of new Set(this.reportDevices.values())) {
      this.lifetime.signal.throwIfAborted();
      if (!device.opened) await device.open();
      device.addEventListener("inputreport", this.onReport);
      this.listening.add(device);
    }
  }

  private async closeInterfaces(): Promise<void> {
    const devices = [...this.listening];
    this.listening.clear();
    for (const device of devices) device.removeEventListener("inputreport", this.onReport);
    await Promise.all(devices.map(device => device.opened ? device.close().catch(() => undefined) : undefined));
  }

  async close(): Promise<void> {
    this.lifetime.abort(new Error("The Logitech receiver disconnected."));
    await Promise.all([...this.endpoints.values()].map(endpoint => endpoint.close()));
    await this.opening?.catch(() => undefined);
    await this.closeInterfaces();
  }

  attach(endpoint: LogitechReceiverEndpoint): void {
    this.lifetime.signal.throwIfAborted();
    if (this.endpoints.has(endpoint.slot)) throw new Error("The Logitech pairing slot is already open.");
    this.endpoints.set(endpoint.slot, endpoint);
  }

  detach(endpoint: LogitechReceiverEndpoint): void {
    if (this.endpoints.get(endpoint.slot) === endpoint) this.endpoints.delete(endpoint.slot);
  }

  private async waitForClaimedAddress(slot: number, feature: number, fn: number, signal: AbortSignal): Promise<void> {
    if (!secondarySoftwareIdClaimed()) return;
    const until = this.staleReplies.get((slot << 16) | (feature << 8) | fn | SECONDARY_SOFTWARE_ID) ?? 0;
    const wait = until - Date.now() + 1;
    if (wait <= 0) return;
    await new Promise<void>((resolve, reject) => {
      const done = (): void => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      };
      const stop = (): void => {
        done();
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        done();
        resolve();
      }, wait);
      signal.addEventListener("abort", stop, { once: true });
    });
    signal.throwIfAborted();
  }

  private requestAddress(slot: number, feature: number, fn: number): { address: number; key: number } {
    const now = Date.now();
    for (const [key, until] of this.staleReplies) {
      if (until <= now) this.staleReplies.delete(key);
    }
    for (let attempt = 0; attempt < 15; attempt += 1) {
      this.softwareId = secondarySoftwareIdClaimed() ? SECONDARY_SOFTWARE_ID : (this.softwareId % 14) + 1;
      const address = fn | this.softwareId;
      if (feature === DEVICE_CONNECTION && (address === 0x11 || address === 0x0c)) continue;
      const key = (slot << 16) | (feature << 8) | address;
      if (!this.staleReplies.has(key)) return { address, key };
    }
    throw new Error("The Logitech pairing slot is waiting for late HID++ replies.");
  }

  request(
    reportId: number,
    body: Uint8Array<ArrayBuffer>,
    timeoutMs: number,
    owner = this.lifetime.signal,
  ): Promise<Uint8Array> {
    return this.enqueue(reportId, body, timeoutMs, owner);
  }

  private enqueue(
    reportId: number,
    body: Uint8Array<ArrayBuffer>,
    timeoutMs: number,
    owner: AbortSignal,
    pairingSubregister?: number,
  ): Promise<Uint8Array> {
    const signal = owner === this.lifetime.signal ? owner : AbortSignal.any([owner, this.lifetime.signal]);
    const run = this.tail.then(async () => {
      signal.throwIfAborted();
      await this.open();
      signal.throwIfAborted();
      const outputId = reportId === SHORT && !this.reportDevices.has(SHORT) ? LONG : reportId;
      const device = this.reportDevices.get(outputId);
      if (!device) throw new Error(`The Logitech receiver does not expose HID++ report 0x${outputId.toString(16)}.`);
      const data = new Uint8Array(REPORT_LENGTH[outputId]);
      data.set(body);
      if (pairingSubregister !== undefined && Date.now() < this.pairingRetryAfter) {
        throw new LogitechReceiverTimeoutError("The Logitech receiver pairing register did not answer.");
      }
      if (pairingSubregister === undefined) await this.waitForClaimedAddress(data[0], data[1], body[2] & 0xf0, signal);
      const transaction = pairingSubregister === undefined ? this.requestAddress(data[0], data[1], body[2] & 0xf0) : null;
      if (transaction) data[2] = transaction.address;
      return new Promise<Uint8Array>((resolve, reject) => {
        const finish: PendingRequest["finish"] = (error, reply) => {
          if (this.pending?.finish !== finish) return;
          this.pending = null;
          clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
          const outcome = error instanceof LogitechReceiverTimeoutError ? "timeout" : error ? "rejected" : "reply";
          this.trace?.({ slot: data[0], feature: data[1], outcome });
          if (error || !reply) reject(error);
          else resolve(reply);
        };
        const expire = (error: Error): void => {
          const expires = Date.now() + STALE_REPLY_WINDOW_MS;
          if (transaction) this.staleReplies.set(transaction.key, expires);
          else this.pairingRetryAfter = expires;
          finish(error);
        };
        const cancel = (): void => expire(signal.reason);
        const timer = setTimeout(() => expire(new LogitechReceiverTimeoutError(
          `Logitech HID++ slot ${data[0]} did not answer feature 0x${data[1].toString(16)}.`,
        )), timeoutMs);
        this.pending = { slot: data[0], feature: data[1], address: data[2], pairingSubregister, finish };
        signal.addEventListener("abort", cancel, { once: true });
        void device.sendReport(outputId, data).catch(error => finish(error instanceof Error ? error : new Error(String(error))));
      });
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** HID++ 1.0 read-only receiver pairing info, as used by Solaar and hid-logitech-dj. */
  async readPairingSlot(index: number, signal = this.lifetime.signal): Promise<LogitechReceiverPairing | null> {
    if (!this.supportsReport(SHORT) || !PAIRING_SLOTS.some(slot => slot === index)) return null;
    const subregister = PAIRING_INFO + index - 1;
    const body = Uint8Array.of(RECEIVER_INDEX, GET_LONG_REGISTER, RECEIVER_INFO, subregister, 0, 0);
    const reply = await this.enqueue(SHORT, body, DISCOVERY_TIMEOUT, signal, subregister).catch(() => null);
    if (!reply || reply.length < 11) return null;
    const wpid = (reply[6] << 8) | reply[7];
    if (!wpid) return null;
    const kind = reply[10] & 0x0f;
    return { wpid, kind: kind === 1 ? "keyboard" : kind === 2 ? "mouse" : null };
  }

  async discover(index: number, signal = this.lifetime.signal): Promise<LogitechReceiverSlot | null> {
    const query = async (feature: number, fn: number, param = 0, param2 = 0, long = false) => {
      // Some receivers accept only short requests but send long feature replies.
      const id = long && this.reportDevices.has(LONG) ? LONG : SHORT;
      const body = new Uint8Array(REPORT_LENGTH[id]);
      body.set([index, feature, withSoftwareId(fn << 4), param, param2]);
      return (await this.request(id, body, DISCOVERY_TIMEOUT, signal)).subarray(3);
    };
    const getFeature = async (id: number) => (await query(0, 0, id >> 8, id & 0xff))[0] ?? 0;
    const information = await getFeature(DEVICE_INFORMATION).catch(() => 0);
    if (!information) return null;
    const identity = await query(information, 0, 0, 0, true).catch(() => null);
    if (!identity || identity.length < 15) return null;
    const modelIds: number[] = [];
    for (let offset = 7; offset < 13; offset += 2) {
      const id = (identity[offset] << 8) | identity[offset + 1];
      if (id) modelIds.push(id);
    }
    let hasDpi = false;
    for (const feature of DPI_FEATURES) {
      if (await getFeature(feature).catch(() => 0)) {
        hasDpi = true;
        break;
      }
    }
    let name: string | null = null;
    const nameFeature = hasDpi ? await getFeature(DEVICE_NAME).catch(() => 0) : 0;
    if (nameFeature) {
      try {
        const count = (await query(nameFeature, 0))[0] ?? 0;
        const fragments: number[] = [];
        for (let offset = 0; offset < Math.min(count, 64);) {
          const fragment = await query(nameFeature, 1, offset, 0, true);
          fragments.push(...fragment.subarray(0, count - offset));
          offset += fragment.length;
        }
        name = new TextDecoder().decode(Uint8Array.from(fragments)).trim() || null;
      } catch {
        // The model ID and DPI capability still identify a supported mouse.
      }
    }
    return { index, modelIds, name, hasDpi };
  }

  static readonly slots: readonly number[] = PAIRING_SLOTS;
}

/** An HIDDevice view for an existing driver, with independent lifetime and notifications. */
export class LogitechReceiverEndpoint implements HIDDevice {
  private readonly listeners = new Set<ReportListener>();
  private session: AbortController | null = null;
  private online = true;

  constructor(
    readonly receiver: LogitechSharedReceiver,
    readonly slot: number,
    readonly productName: string,
  ) {}

  get vendorId(): number { return this.receiver.device.vendorId; }
  get productId(): number { return this.receiver.device.productId; }
  get collections(): readonly HIDCollectionInfo[] { return this.receiver.device.collections; }
  get opened(): boolean { return this.session !== null; }
  get isOnline(): boolean { return this.online; }

  async open(): Promise<void> {
    if (this.session) return;
    if (!this.online) throw new Error("The Logitech peripheral is offline.");
    this.receiver.attach(this);
    this.session = new AbortController();
  }

  async close(): Promise<void> {
    this.session?.abort(new Error("The Logitech peripheral disconnected."));
    this.session = null;
    this.receiver.detach(this);
    this.listeners.clear();
  }

  setOnline(online: boolean): void {
    this.online = online;
    if (!online) {
      // Keep the logical lease and its listeners across radio sleep. Only the
      // transactions started before the radio link went away are cancelled.
      if (this.session) {
        this.session.abort(new Error("The Logitech peripheral is offline."));
        this.session = new AbortController();
      }
    }
  }

  readonly request = (reportId: number, body: Uint8Array<ArrayBuffer>, timeoutMs: number): Promise<Uint8Array> => {
    if (!this.session || !this.online || body[0] !== this.slot) {
      return Promise.reject(new Error("The Logitech peripheral is unavailable on this slot."));
    }
    return this.receiver.request(reportId, body, timeoutMs, this.session.signal);
  };

  async sendReport(): Promise<never> { throw new Error("Use the Logitech receiver request queue."); }
  async sendFeatureReport(): Promise<never> { throw new Error("The receiver uses HID++ output reports."); }
  async receiveFeatureReport(): Promise<never> { throw new Error("The receiver uses HID++ input reports."); }

  addEventListener(_type: "inputreport", listener: ReportListener): void { this.listeners.add(listener); }
  removeEventListener(_type: "inputreport", listener: ReportListener): void { this.listeners.delete(listener); }

  notify(event: HIDInputReportEvent): void {
    if (!this.online) return;
    const report = new Event("inputreport");
    const scoped = Object.assign(report, { device: this, reportId: event.reportId, data: event.data });
    for (const listener of this.listeners) listener(scoped);
  }
}
