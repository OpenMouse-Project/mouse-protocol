import assert from "node:assert/strict";
import test from "node:test";

import {
  DEVICE_INDEX_DIRECT,
  DEVICE_INDEX_RECEIVER,
  decodeBatteryLevelState,
  decodeBatteryVoltageState,
  decodeReportRateBitmap,
  decodeUnifiedBatteryState,
  hidppDeviceIndexCandidates,
  hidpp10ErrorMessage,
  hidppErrorForRequest,
  hidppErrorMessage,
  isDirectConnection,
  isDirectConnectProduct,
  OnboardOnlyError,
  withSoftwareId,
} from "@openmouse/protocol/logitech";
import {
  LogitechHidppClient,
  connectionDetailFor,
  hasLightforceModeControl,
  hasLiftOffControl,
  isPowerOnlyModeStatus,
  isWiredHidppConnection,
  supportsLiveLiftOffControl,
} from "./hidpp.ts";
import { applyCrc, encodeButtonAssignment, encodeMacroButtonAssignment, encodeMacroSector, encodeProfileName, factoryDirectoryForFormat, factoryProfileForFormat, profileCrc, setDirectoryEnabled, storedCrc } from "./onboard-profiles.ts";

const G402 = 0xc07e;
const G403_HERO = 0xc08f;
const G703 = 0xc087;
const G502 = 0xc07d;
const G502_X_PLUS = 0xc095;
const G502_X_LIGHTSPEED = 0xc098;
const G502_X = 0xc099;
const LIGHTSPEED_RECEIVER = 0xc54d;
const SUPERSTRIKE_USB = 0xc0a8;

test("HID++ requests use a nonzero software ID", () => {
  assert.equal(withSoftwareId(0x00), 0x05);
  assert.equal(withSoftwareId(0x10), 0x15);
  assert.equal(withSoftwareId(0x20), 0x25);
});

test("HID++ software ID replaces an existing low nibble", () => {
  assert.equal(withSoftwareId(0x1e), 0x15);
});

test("runtime probing alone classifies direct and receiver connections", () => {
  assert.equal(isDirectConnection(DEVICE_INDEX_DIRECT), true);
  assert.equal(isDirectConnection(DEVICE_INDEX_RECEIVER), false);
  assert.equal(isDirectConnection(null), false);
});

test("the G502 family direct USB interfaces are recognized", () => {
  assert.equal(isDirectConnectProduct(G502), true);
  assert.equal(isDirectConnectProduct(G502_X_PLUS), true);
  assert.equal(isDirectConnectProduct(G502_X_LIGHTSPEED), true);
  assert.equal(isDirectConnectProduct(G502_X), true);
  assert.equal(isDirectConnectProduct(LIGHTSPEED_RECEIVER), false);
});

test("the G703 USB cable interface is recognized as direct-connect", () => {
  assert.equal(isDirectConnectProduct(G703), true);
  assert.equal(isDirectConnectProduct(G403_HERO), true);
  assert.equal(isWiredHidppConnection(G703, { USB: "C087" }, false), true);
});

test("extended DPI does not imply lift-off or mode-status controls", () => {
  assert.equal(supportsLiveLiftOffControl(false, null), false, "0 means no LOD control");
  assert.equal(supportsLiveLiftOffControl(true, "Medium"), false, "legacy DPI has no LOD field");
  assert.equal(supportsLiveLiftOffControl(false, "Low"), true);
});

test("the active transport comes from HID++ identity instead of a product exception", () => {
  const transports = { USB: "C0A8", Wireless: "40BD" };
  assert.equal(isWiredHidppConnection(0xc0a8, transports, false), true);
  assert.equal(isWiredHidppConnection(0x40bd, transports, false), false);
  assert.equal(isWiredHidppConnection(0xc54d, transports, false), false, "receiver PID is not the mouse's USB transport");
  assert.equal(isWiredHidppConnection(0xc07e, {}, true), true, "old direct devices use the probed-index fallback");
});

test("the PRO X 2 Superstrike's own Lightspeed receiver (0x40bd) is a known receiver", () => {
  // Confirmed from a user diagnostic: transportIds {Wireless: "40BD", USB: "C0A8"}.
  // Without this it was misclassified as a direct connection (receiverAttached
  // false), which picks the wrong device-index candidate set in resolveDeviceIndex.
  assert.equal(LogitechHidppClient.isKnownReceiver({ vendorId: 0x046d, productId: 0x40bd } as HIDDevice), true);
  assert.equal(LogitechHidppClient.isKnownReceiver({ vendorId: 0x046d, productId: SUPERSTRIKE_USB } as HIDDevice), true);
});

test("the receiver seen next to a PRO X 3 Superstrike (0xc54f) is a known receiver", () => {
  // Unknown, it was probed as a direct connection: that endpoint answers
  // HID++ with no sensor behind it, so the driver reported "USB Receiver is
  // not a mouse" instead of looking through the pairing slots for the mouse.
  assert.equal(LogitechHidppClient.isKnownReceiver({ vendorId: 0x046d, productId: 0xc54f } as HIDDevice), true);
});

test("receiver probing covers every pairing slot before the direct index", () => {
  // G HUB merging a keyboard onto the receiver can move the mouse off slot
  // 0x01, so discovery probes all six slots before the direct index.
  assert.deepEqual(hidppDeviceIndexCandidates(true), [0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0xff]);
});

test("direct-connect probing tries the device itself before any receiver slot", () => {
  assert.deepEqual(hidppDeviceIndexCandidates(false), [0xff, 0x01]);
});

test("the legacy report-rate bitmap decodes the G402's advertised rates", () => {
  // 0x8b = bits 0, 1, 3 and 7 => 1, 2, 4 and 8 ms.
  assert.deepEqual(decodeReportRateBitmap(0x8b), [125, 250, 500, 1000]);
});

test("report-rate bitmap bits map to (bit + 1) ms, not 1 << (interval - 1)", () => {
  assert.deepEqual(decodeReportRateBitmap(0x01), [1000]);
  assert.deepEqual(decodeReportRateBitmap(0x02), [500]);
  assert.deepEqual(decodeReportRateBitmap(0x08), [250]);
  assert.deepEqual(decodeReportRateBitmap(0x80), [125]);
  assert.deepEqual(decodeReportRateBitmap(0x00), []);
});

test("HID++ error responses are reported with their documented reason", () => {
  // The code returned when 0x8060's setter is asked to change the rate live.
  assert.match(hidppErrorMessage(0x02), /invalid argument/);
  assert.match(hidppErrorMessage(0x09), /unsupported/);
});

test("HID++ 1.0 error 0x0a is request unavailable", () => {
  assert.match(hidpp10ErrorMessage(0x0a), /HID\+\+ 1\.0: request unavailable/);
  assert.match(hidppErrorMessage(0x0a), /HID\+\+ 2\.0 error 0x0a/);
});

test("error frames are decoded by protocol and matched to their request", () => {
  const hidpp10 = new Uint8Array([0xff, 0x8f, 0x0d, withSoftwareId(0x10), 0x0a]);
  const hidpp20 = new Uint8Array([0x01, 0xff, 0x0d, withSoftwareId(0x10), 0x09]);
  assert.match(hidppErrorForRequest(hidpp10, 0x0d, 0x10) ?? "", /HID\+\+ 1\.0: request unavailable/);
  assert.match(hidppErrorForRequest(hidpp20, 0x0d, 0x10) ?? "", /unsupported/);
  assert.equal(hidppErrorForRequest(hidpp10, 0x0e, 0x10), null, "another request's error must be ignored");
});

test("an unrecognised HID++ error still reports its raw code", () => {
  assert.match(hidppErrorMessage(0x7f), /0x7f/);
});

test("the voltage feature reports a finished charge as full and a stopped one as neither", () => {
  const states: [number, string][] = [
    [0x00, "Discharging"],
    [0x20, "Discharging"],
    [0x01, "Discharging"],
    [0x80, "Charging"],
    [0x88, "Charging"],
    [0x10, "Charging slowly"],
    [0x90, "Charging slowly"],
    [0x81, "Full"],
    [0x91, "Full"],
    [0x82, "Unknown"],
    [0x92, "Unknown"],
    [0x83, "Unknown"],
    [0x87, "Unknown"],
  ];
  for (const [flags, state] of states) {
    assert.equal(decodeBatteryVoltageState(flags), state, `flags 0x${flags.toString(16)}`);
  }
});

test("the two battery features use different charging enums", () => {
  // 0x1004 UNIFIED_BATTERY.
  assert.equal(decodeUnifiedBatteryState(0x00), "Discharging");
  assert.equal(decodeUnifiedBatteryState(0x01), "Charging");
  assert.equal(decodeUnifiedBatteryState(0x02), "Charging slowly");
  assert.equal(decodeUnifiedBatteryState(0x03), "Full");
  // A charging fault is not any kind of charging.
  assert.equal(decodeUnifiedBatteryState(0x04), "Unknown");

  // 0x1000 BATTERY_LEVEL_STATUS numbers the same states differently.
  assert.equal(decodeBatteryLevelState(0x00), "Discharging");
  assert.equal(decodeBatteryLevelState(0x01), "Charging");
  assert.equal(decodeBatteryLevelState(0x02), "Almost full");
  assert.equal(decodeBatteryLevelState(0x03), "Full");
  assert.equal(decodeBatteryLevelState(0x04), "Charging slowly");
  // 5 invalid battery, 6 thermal error, 7 other charging error.
  for (const code of [0x05, 0x06, 0x07]) {
    assert.equal(decodeBatteryLevelState(code), "Unknown", `status ${code}`);
  }

  // The point of keeping them apart: 2 and 4 mean opposite things.
  assert.notEqual(decodeUnifiedBatteryState(0x02), decodeBatteryLevelState(0x02));
  assert.notEqual(decodeUnifiedBatteryState(0x04), decodeBatteryLevelState(0x04));
});

test("an onboard-only mouse is told how to get itself supported", () => {
  const known = new OnboardOnlyError(6);
  assert.match(known.message, /profile format 6/);
  assert.match(known.message, /Copy verification data/);
  // Never claim a format number we did not read.
  const unknown = new OnboardOnlyError(null);
  assert.doesNotMatch(unknown.message, /format (\d|null)/);
  assert.match(unknown.message, /Copy verification data/);
});
test("G309 exposes LightForce mode without lift-off control, while G305 is power-only", () => {
  const g309 = "B03C40B10000";
  const g305 = "407400000000";
  assert.equal(isPowerOnlyModeStatus(g309), false);
  assert.equal(hasLightforceModeControl(g309, false, false), true);
  assert.equal(hasLightforceModeControl(g309, false, true), false, "HITS takes precedence");

  assert.equal(isPowerOnlyModeStatus(g305), true);
  assert.equal(hasLightforceModeControl(g305, false, false), false);
  assert.equal(hasLightforceModeControl("unknown", false, false), false);
  assert.equal(hasLightforceModeControl("unknown", true, false), true);

  // Unknown/absent ids must not be silently downgraded.
  assert.equal(isPowerOnlyModeStatus("B03C40B10001"), false);
  assert.equal(isPowerOnlyModeStatus(""), false);
  assert.equal(isPowerOnlyModeStatus(null), false);
  assert.equal(isPowerOnlyModeStatus(undefined), false);
});

test("a sensor without lift-off control advertises no lift-off levels", () => {
  // 0x2201 legacy DPI carries no lod byte at all.
  assert.equal(hasLiftOffControl(true, null), false);
  // 0x2202 byte 0 is the "no lift-off control" value, as on the G309.
  assert.equal(hasLiftOffControl(false, 0), false);
  assert.equal(hasLiftOffControl(false, null), false);
  // The levels 1-4 (Low/Medium/High/Extra high) are driveable.
  assert.equal(hasLiftOffControl(false, 1), true);
  assert.equal(hasLiftOffControl(false, 2), true);
});

// --- Device-index discovery against a scripted HID endpoint -----------------
// resolveDeviceIndex is exercised end to end against a fake device that answers
// each HID++ request, so the merged-receiver probing is pinned down by tests.

(globalThis as unknown as { window: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } }).window = {
  setTimeout,
  clearTimeout,
};

const successReply = (deviceIndex: number, featureIndex: number, functionId: number, data: number[] = []): Uint8Array =>
  new Uint8Array([deviceIndex, featureIndex, withSoftwareId(functionId), ...data]);

const hidpp10ErrorReply = (deviceIndex: number, featureIndex: number, functionId: number, code: number): Uint8Array =>
  new Uint8Array([deviceIndex, 0x8f, featureIndex, withSoftwareId(functionId), code, 0]);

/**
 * Replies the way a real receiver does: an answering slot carries either a
 * mouse (firmware plus a DPI feature) or a keyboard (firmware, no DPI feature),
 * an empty slot answers with HID++ 1.0 "unknown device", and the direct index
 * answers with HID++ 1.0 "invalid command" — all exactly as captured from a
 * G HUB-merged G502 X PLUS receiver.
 */
function hidppResponder(roles: Record<number, "mouse" | "keyboard">) {
  return (request: Uint8Array): Uint8Array | null => {
    const deviceIndex = request[0];
    const featureId = (request[3] << 8) | request[4];
    const role = roles[deviceIndex];
    if (role === undefined) {
      return hidpp10ErrorReply(deviceIndex, request[1], 0x00, deviceIndex === 0xff ? 0x01 : 0x08);
    }
    if (request[1] === 0x00 && featureId === 0x0003) return successReply(deviceIndex, 0x00, 0x00, [0x01]);
    if (featureId === 0x2202 || featureId === 0x2201) {
      return successReply(deviceIndex, 0x00, 0x00, [role === "mouse" ? 0x01 : 0x00]);
    }
    return successReply(deviceIndex, 0x00, 0x00, [0x01]);
  };
}

const fakeCollection = (usagePage: number, usage: number): HIDCollectionInfo =>
  ({ usagePage, usage, children: [] }) as unknown as HIDCollectionInfo;

/** What a receiver or wired vendor interface exposes: HID++ short and long. */
const USB_HIDPP_COLLECTIONS = [fakeCollection(0xff00, 0x0001), fakeCollection(0xff00, 0x0002)];

/** What a Bluetooth-paired mouse exposes instead: one vendor collection, no 0xFF00. */
const BLUETOOTH_HIDPP_COLLECTIONS = [fakeCollection(0xff43, 0x0202)];

class FakeHidDevice {
  readonly productId: number;
  readonly productName: string;
  // The driver reads these to tell a Bluetooth endpoint from a USB one, so a
  // double without them silently answers "not Bluetooth" at best and throws at
  // worst.
  readonly collections: HIDCollectionInfo[];
  opened = false;
  readonly probed: Array<{ reportId: number; data: Uint8Array }> = [];
  private listeners = new Map<string, (event: unknown) => void>();
  onRequest: (request: Uint8Array) => Uint8Array | null = () => null;

  constructor(
    productId: number,
    productName = "USB Receiver",
    collections: HIDCollectionInfo[] = USB_HIDPP_COLLECTIONS,
  ) {
    this.productId = productId;
    this.productName = productName;
    this.collections = collections;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    if (this.listeners.get(type) === listener) this.listeners.delete(type);
  }

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {}

  /** Report ids this collection declares; sendReport rejects any other, like WebHID does. */
  reportIds: number[] | null = null;

  async sendReport(reportId: number, data: Uint8Array): Promise<void> {
    if (this.reportIds && !this.reportIds.includes(reportId)) {
      throw new Error("Failed to write the report.");
    }
    const request = data.slice();
    this.probed.push({ reportId, data: request });
    const reply = this.onRequest(request);
    if (reply) queueMicrotask(() => this.emit(echoSoftwareId(request, reply), reportId));
  }

  emit(report: Uint8Array, reportId = 0x10): void {
    this.listeners.get("inputreport")?.({ reportId, data: new DataView(report.slice().buffer) });
  }
}

function echoSoftwareId(request: Uint8Array, reply: Uint8Array): Uint8Array {
  const echoed = reply.slice();
  const position = reply[1] === 0x8f || reply[1] === 0xff ? 3 : 2;
  echoed[position] = (echoed[position] & 0xf0) | (request[2] & 0x0f);
  return echoed;
}

function harness(
  productId: number,
  roles: Record<number, "mouse" | "keyboard">,
  collections?: HIDCollectionInfo[],
): {
  client: LogitechHidppClient;
  device: FakeHidDevice;
} {
  const device = new FakeHidDevice(productId, "USB Receiver", collections);
  device.onRequest = hidppResponder(roles);
  return { client: new LogitechHidppClient(device as unknown as HIDDevice), device };
}

async function resolveIndex(client: LogitechHidppClient): Promise<number | null> {
  const driver = client as unknown as {
    open(): Promise<void>;
    resolveDeviceIndex(): Promise<void>;
    readonly resolvedDeviceIndex: number | null;
  };
  await driver.open();
  await driver.resolveDeviceIndex();
  return driver.resolvedDeviceIndex;
}

test("extended DPI writes zero for unsupported Y axes", async () => {
  const { client } = harness(LIGHTSPEED_RECEIVER, { 1: "mouse" });
  const driver = client as unknown as {
    resolveDpiFeature(): Promise<{ index: number; legacy: boolean }>;
    getDpiOptions(): Promise<number[]>;
    ensureHostControl(): Promise<void>;
    getFeature(featureId: number): Promise<{ index: number; version: number }>;
    readDpiConfiguration(featureIndex: number): Promise<{ x: number; y: number; lod: number }>;
    readDpiCapabilities(featureIndex: number): Promise<{ separateAxes: boolean; liftOff: boolean }>;
    requestLong(featureIndex: number, functionId: number, parameters: number[]): Promise<Uint8Array>;
  };
  let configurationReads = 0;
  let writeParameters: number[] = [];
  driver.resolveDpiFeature = async () => ({ index: 0x07, legacy: false });
  driver.getDpiOptions = async () => [800, 1600];
  driver.ensureHostControl = async () => {};
  driver.getFeature = async () => ({ index: 0x07, version: 1 });
  driver.readDpiCapabilities = async () => ({ separateAxes: false, liftOff: false });
  driver.readDpiConfiguration = async () => {
    configurationReads += 1;
    return configurationReads === 1
      ? { x: 800, y: 0, lod: 3 }
      : { x: 1600, y: 0, lod: 0 };
  };
  driver.requestLong = async (_featureIndex, functionId, parameters) => {
    assert.equal(functionId, 0x60);
    writeParameters = parameters;
    return new Uint8Array();
  };

  assert.equal(await client.setDpi(1600), 1600);
  assert.deepEqual(writeParameters, [0x00, 0x06, 0x40, 0x00, 0x00, 0x00]);
});

async function wiredFeatureLookup() {
  const { client, device } = harness(G502_X, { [DEVICE_INDEX_DIRECT]: "mouse" });
  await resolveIndex(client);
  const driver = client as unknown as { getFeature(featureId: number): Promise<{ index: number }> };
  return { device, lookup: async (featureId: number) => (await driver.getFeature(featureId)).index };
}

test("a late reply to an earlier feature lookup is not taken as the next answer", async () => {
  const { device, lookup } = await wiredFeatureLookup();
  let earlier: Uint8Array | null = null;
  device.onRequest = (request) => {
    if (earlier) device.emit(earlier);
    const index = request[3] === 0x00 && request[4] === 0x03 ? 0x02 : 0x00;
    earlier = new Uint8Array([request[0], 0x00, request[2], index, 0x00, 0x01]);
    return earlier;
  };

  assert.equal(await lookup(0x0003), 0x02);
  assert.equal(await lookup(0x1b0c), 0x00);
});

test("a late rejection of an earlier feature lookup does not fail the next one", async () => {
  const { device, lookup } = await wiredFeatureLookup();
  let rejection: Uint8Array | null = null;
  device.onRequest = (request) => {
    if (rejection) {
      device.emit(rejection);
      return new Uint8Array([request[0], 0x00, request[2], 0x12, 0x00, 0x01]);
    }
    rejection = new Uint8Array([request[0], 0xff, 0x00, request[2], 0x02, 0x00]);
    return rejection;
  };

  await assert.rejects(lookup(0x0003), /invalid argument/);
  assert.equal(await lookup(0x2201), 0x12);
});

test("wired requests change their software ID and avoid the ones other programs use", async () => {
  const { device, lookup } = await wiredFeatureLookup();
  device.probed.length = 0;
  for (let count = 0; count < 32; count += 1) await lookup(0x2201);

  const ids = device.probed.map(({ data }) => data[2] & 0x0f);
  assert.ok(ids.every((id, position) => id !== ids[position - 1]));
  const usedElsewhere = [0x00, 0x01, 0x05, 0x07, 0x08, 0x0a, 0x0b, 0x0c, 0x0d, 0x0f];
  assert.deepEqual(ids.filter((id) => usedElsewhere.includes(id)), []);
});

test("long wired requests change their software ID too", async () => {
  const { client, device } = harness(G502_X, { [DEVICE_INDEX_DIRECT]: "mouse" });
  await resolveIndex(client);
  const driver = client as unknown as {
    requestLong(featureIndex: number, functionId: number, parameters: number[]): Promise<Uint8Array>;
  };
  device.onRequest = (request) => request;
  device.probed.length = 0;
  for (let count = 0; count < 8; count += 1) await driver.requestLong(0x12, 0x10, [1, 2, 3, 4]);

  assert.deepEqual([...new Set(device.probed.map(({ reportId }) => reportId))], [0x11]);
  const ids = device.probed.map(({ data }) => data[2] & 0x0f);
  assert.ok(ids.every((id, position) => id !== ids[position - 1]));
});

test("HID++ rejections identify the feature and function that failed", async () => {
  const { client, device } = harness(LIGHTSPEED_RECEIVER, { 1: "mouse" });
  await resolveIndex(client);
  device.onRequest = (request) => request[1] === 0x07 && (request[2] & 0xf0) === 0x60
    ? new Uint8Array([request[0], 0xff, request[1], request[2], 0x02, 0, 0])
    : null;
  const driver = client as unknown as {
    requestLong(featureIndex: number, functionId: number, parameters: number[]): Promise<Uint8Array>;
  };

  await assert.rejects(
    driver.requestLong(0x07, 0x60, [0, 6, 64, 0, 0, 0]),
    /invalid argument.*feature 0x07, function 0x60/,
  );
});

/**
 * Simulates `readStatus()`'s own retry: clear the already-resolved (and, by
 * the time a real caller does this, already proven sensorless) index and
 * resolve again excluding it — same as `readStatus()` does when its
 * post-resolution DPI check comes back empty.
 */
async function resolveIndexExcluding(
  client: LogitechHidppClient,
  excluded: ReadonlySet<number>,
): Promise<number | null> {
  const driver = client as unknown as {
    open(): Promise<void>;
    resolveDeviceIndex(excluded?: ReadonlySet<number>, priorAnsweredWithoutSensor?: boolean): Promise<void>;
    resolvedDeviceIndex: number | null;
  };
  await driver.open();
  driver.resolvedDeviceIndex = null;
  // Mirrors readStatus()'s own call: excluding an index only ever happens
  // because that index already answered-without-a-sensor.
  await driver.resolveDeviceIndex(excluded, excluded.size > 0);
  return driver.resolvedDeviceIndex;
}

test("a Unifying receiver's mouse is found past a keyboard paired first", async () => {
  // Unknown receivers only try 0xFF then 0x01, which latched onto the keyboard.
  const { client } = harness(0xc52b, { 0x01: "keyboard", 0x03: "mouse" });
  assert.equal(await resolveIndex(client), 0x03);
});

test("a merged receiver's mouse is found past the empty first slot", async () => {
  // The G502 X PLUS moves off slot 0x01 once G HUB merges the keyboard in.
  const { client, device } = harness(0xc547, { 0x02: "mouse" });
  assert.equal(await resolveIndex(client), 0x02);
  // Only the empty first slot and the mouse's own slot are ever probed.
  assert.deepEqual(
    device.probed
      .filter(({ data }) => data[1] === 0x00 && ((data[3] << 8) | data[4]) === 0x0003)
      .map(({ data }) => data[0]),
    [0x01, 0x02],
  );
});

test("a keyboard on slot 0x01 does not shadow the mouse on a merged receiver", async () => {
  const { client } = harness(0xc547, { 0x01: "keyboard", 0x02: "mouse" });
  assert.equal(await resolveIndex(client), 0x02);
});

test("a mouse still on the first receiver slot resolves there", async () => {
  const { client } = harness(0xc547, { 0x01: "mouse" });
  assert.equal(await resolveIndex(client), 0x01);
});

test("a receiver with nothing paired is reported as no answer", async () => {
  const { client } = harness(0xc547, {});
  await assert.rejects(resolveIndex(client), /did not answer on any HID\+\+ device index/);
});

test("a receiver holding only a keyboard is reported as not a mouse", async () => {
  const { client } = harness(0xc547, { 0x01: "keyboard" });
  const error = await resolveIndex(client).catch((reason) => reason);
  assert.equal((error as Error).name, "NotAMouseError");
  assert.match((error as Error).message, /not a mouse/);
});

test("a sleeping mouse behind a receiver that answers by itself is reported as no answer", async () => {
  const { client } = harness(0xc547, { 0xff: "keyboard" });
  const error = await resolveIndex(client).catch((reason) => reason);
  assert.notEqual((error as Error).name, "NotAMouseError");
  assert.match((error as Error).message, /did not answer on any HID\+\+ device index/);
});

test("a direct-connect mouse is latched on its own index without a sensor probe", async () => {
  const { client, device } = harness(G402, { 0xff: "mouse" });
  assert.equal(await resolveIndex(client), 0xff);
  assert.equal(device.probed.some(({ data }) => data[1] === 0x00 && ((data[3] << 8) | data[4]) === 0x2202), false);
});

test("a direct-connect product falls back to the receiver index when its own index has no sensor", async () => {
  // Confirmed on real hardware (a PRO X Superlight): DEVICE_INDEX_DIRECT can
  // answer HID++2.0 as a genuine admin/pass-through endpoint with no sensor
  // behind it, while DEVICE_INDEX_RECEIVER — the very next candidate — is
  // the mouse. `readStatus()` discovers this after the fact and re-resolves
  // excluding the sensorless index; this simulates that second call.
  const { client } = harness(G402, { 0xff: "keyboard", 0x01: "mouse" });
  assert.equal(await resolveIndex(client), 0xff, "the fast path still trusts the first answer with no probe");
  assert.equal(
    await resolveIndexExcluding(client, new Set([0xff])),
    0x01,
    "excluding the sensorless index finds the mouse on the next candidate",
  );
});

test("a direct-connect product with no sensor anywhere is reported as not a mouse", async () => {
  const { client } = harness(G402, { 0xff: "keyboard" });
  assert.equal(await resolveIndex(client), 0xff, "the fast path still trusts the first answer with no probe");
  const error = await resolveIndexExcluding(client, new Set([0xff])).catch((reason) => reason);
  assert.equal((error as Error).name, "NotAMouseError");
});

test("a long-only receiver collection is addressed on long reports", async () => {
  // Chrome on some platforms hands out one HIDDevice per top-level collection,
  // so a Lightspeed receiver can arrive as its usage-2 (report 0x11) half alone.
  // Ticket 0143: a PRO X Superlight receiver came back "not a mouse" because
  // every short probe was rejected by the host and counted as an answer.
  const { client, device } = harness(0xc539, { 0x01: "mouse" }, [fakeCollection(0xff00, 0x0002)]);
  device.reportIds = [0x11];
  assert.equal(await resolveIndex(client), 0x01);
  assert.ok(device.probed.every(({ reportId }) => reportId === 0x11));
});

test("a rejected sendReport is a transport error, not a sensorless answer", async () => {
  const { client, device } = harness(0xc539, { 0x01: "mouse" });
  device.reportIds = [];
  const error = await resolveIndex(client).catch((reason) => reason);
  assert.notEqual((error as Error).name, "NotAMouseError");
  assert.match((error as Error).message, /Failed to write the report/);
});

test("a Bluetooth mouse is addressed on long reports only", async () => {
  // BLE declares report 0x11 and nothing else, so the short-report path that
  // Lightspeed and wired mice use would be rejected by the device outright.
  const { client, device } = harness(0xb042, { 0xff: "mouse" }, BLUETOOTH_HIDPP_COLLECTIONS);
  assert.equal(await resolveIndex(client), 0xff);
  assert.ok(device.probed.length > 0, "the index probe must have sent something");
  assert.deepEqual(
    [...new Set(device.probed.map(({ reportId }) => reportId))],
    [0x11],
    "every request over Bluetooth must go out as a long report",
  );
});

test("a receiver-attached mouse keeps using short reports", async () => {
  const { client, device } = harness(0xc547, { 0x01: "mouse" });
  assert.equal(await resolveIndex(client), 0x01);
  assert.ok(
    device.probed.some(({ reportId }) => reportId === 0x10),
    "the 0xFF00 short path is unchanged for receivers",
  );
});

/**
 * A mouse whose HITS feature (0x1B0C) holds one [actuation, rapid trigger,
 * haptics] wire triple per button. The byte values are the ones captured from
 * a PRO X 3 Superstrike: 0x14 / 0x08 / 0x0c, i.e. actuation 5, rapid trigger 2
 * (off) and haptics 3, with the rapid-trigger on/off switch in bit 0.
 */
function analogButtonsMouse(): { client: LogitechHidppClient; wire: number[][] } {
  const FEATURE_INDEX = 0x16;
  const wire = [[0x14, 0x08, 0x0c], [0x14, 0x08, 0x0c]];
  const { client, device } = harness(0xc54d, { 1: "mouse" });
  const base = hidppResponder({ 1: "mouse" });
  device.onRequest = (request) => {
    const deviceIndex = request[0];
    const featureId = (request[3] << 8) | request[4];
    if (request[1] === 0x00 && featureId === 0x1b0c) return successReply(deviceIndex, 0x00, 0x00, [FEATURE_INDEX, 0x00, 0x00]);
    if (request[1] !== FEATURE_INDEX) return base(request);
    const fn = request[2] >> 4;
    const button = request[3];
    if (fn === 0) return successReply(deviceIndex, FEATURE_INDEX, 0x00, [0x00, 0x03, 0x28, 0x14, 0x14, 0x01]);
    if (fn === 2) return successReply(deviceIndex, FEATURE_INDEX, 0x20, [button, ...wire[button], 0x00]);
    if (fn === 1) {
      wire[button] = [request[4], request[5], request[6]];
      return successReply(deviceIndex, FEATURE_INDEX, 0x10, [button, request[4], request[5], request[6], 0x00]);
    }
    if (fn === 3) return successReply(deviceIndex, FEATURE_INDEX, 0x30, [request[3], request[4], request[5]]);
    return null;
  };
  return { client, wire };
}

test("HITS tuning reads rapid trigger's on/off state from bit 0, apart from its sensitivity", async () => {
  const { client, wire } = analogButtonsMouse();
  await resolveIndex(client);
  const read = () => (client as unknown as {
    readAnalogButtonTuning(index: number): Promise<{ buttons: Array<Record<string, unknown>> }>;
  }).readAnalogButtonTuning(0x16);

  assert.deepEqual((await read()).buttons[0], { actuation: 5, rapidTrigger: 2, haptics: 3, rapidTriggerEnabled: false });
  wire[0][1] = 0x09; // the same sensitivity with the switch on, as captured
  assert.deepEqual((await read()).buttons[0], { actuation: 5, rapidTrigger: 2, haptics: 3, rapidTriggerEnabled: true });
  wire[0][1] = 0x0d; // sensitivity 3, switch on
  assert.deepEqual((await read()).buttons[0], { actuation: 5, rapidTrigger: 3, haptics: 3, rapidTriggerEnabled: true });
});

test("HITS rejects incomplete or crossed replies instead of fabricating off values", async () => {
  const { client } = analogButtonsMouse();
  const driver = client as unknown as {
    request(index: number, fn: number, button: number): Promise<Uint8Array>;
    readAnalogButtonTuning(index: number): Promise<unknown>;
  };
  let sample: number[] = [];
  driver.request = async (_, fn) => Uint8Array.from(fn === 0
    ? [1, 0x16, 0, 0, 2, 40, 20, 20]
    : [1, 0x16, 0x20, ...sample]);
  for (sample of [[0, 20], [0, 20, 8], [1, 20, 8, 12], [0, 0, 0, 0], [0, 44, 8, 12]]) {
    await assert.rejects(driver.readAnalogButtonTuning(0x16), /hall-effect/);
  }
});

test("HITS accepts every settings and press reply captured from a PRO X3 SUPERSTRIKE", async () => {
  const { client } = analogButtonsMouse();
  await resolveIndex(client);
  const driver = client as unknown as {
    deviceIndex: number;
    getFeature(id: number): Promise<unknown>;
    onInputReport(event: { reportId: number; data: DataView }): void;
    request(index: number, fn: number, button: number): Promise<Uint8Array>;
    readAnalogButtonTuning(index: number): Promise<{ buttons: Array<Record<string, unknown>> }>;
  };
  await driver.getFeature(0x1b0c);
  const long = (hex: string): Uint8Array => {
    const report = new Uint8Array(19);
    report.set(Buffer.from(hex.replaceAll(" ", ""), "hex"));
    return report;
  };
  const request = driver.request;
  for (const [values, actuation, rapidTrigger, haptics, rapidTriggerEnabled] of [
    ["14 08 0C", 5, 2, 3, false], ["14 09 0C", 5, 2, 3, true], ["14 0D 0C", 5, 3, 3, true],
    ["14 08 08", 5, 2, 2, false], ["14 09 10", 5, 2, 4, true], ["20 08 08", 8, 2, 2, false],
  ] as const) {
    driver.request = async (_index, fn, button) => long(fn === 0 ? "FF 14 05 00 03 28 14 14 01" : `FF 14 25 0${button} ${values}`);
    const expected = { actuation, rapidTrigger, haptics, rapidTriggerEnabled };
    assert.deepEqual((await driver.readAnalogButtonTuning(0x14)).buttons, [expected, expected]);
  }
  driver.request = request;

  const seen: number[][] = [];
  const stop = client.onAnalogPress((left, right) => seen.push([left, right]));
  const presses = [[0, 0], [10, 0], [0, 10], [7, 3]];
  for (const [left, right] of presses) {
    const report = new Uint8Array(19);
    report.set([driver.deviceIndex, 0x16, 0x00, left!, right!]);
    driver.onInputReport({ reportId: 0x11, data: new DataView(report.buffer) });
  }
  stop();
  assert.deepEqual(seen, presses);
});

test("HITS tuning turns rapid trigger on and off without touching sensitivity or the other button", async () => {
  const { client, wire } = analogButtonsMouse();
  await resolveIndex(client);

  await client.setAnalogButtonTuning(0, { actuation: 5, rapidTrigger: 2, haptics: 3, rapidTriggerEnabled: true });
  assert.equal(wire[0][1], 0x09);
  assert.equal(wire[1][1], 0x08, "the other button is untouched");

  await client.setAnalogButtonTuning(0, { actuation: 5, rapidTrigger: 2, haptics: 3, rapidTriggerEnabled: false });
  assert.equal(wire[0][1], 0x08);
});

test("a HITS write that does not name the rapid trigger state keeps the current one", async () => {
  const { client, wire } = analogButtonsMouse();
  await resolveIndex(client);
  wire[0][1] = 0x09; // on

  await client.setAnalogButtonTuning(0, { actuation: 5, rapidTrigger: 3, haptics: 3 });
  assert.equal(wire[0][1], 0x0d, "sensitivity changed, switch still on");
  wire[0][1] = 0x0c; // off, sensitivity 3
  await client.setAnalogButtonTuning(0, { actuation: 5, rapidTrigger: 4, haptics: 3 });
  assert.equal(wire[0][1], 0x10, "sensitivity changed, switch still off");
});

test("connection wording follows the product id, not the 0xFF43 usage page alone", () => {
  const base = { wired: false, directConnect: false, bluetoothPage: false, knownUsbProduct: false, boltReceiver: false };

  // PRO X 3 Superstrike on its cable (PID 0xC0A9): a USB mouse whose HID++
  // interface is on the Bluetooth page. It was labelled "Bluetooth".
  assert.equal(connectionDetailFor({ ...base, wired: true, bluetoothPage: true, knownUsbProduct: true }), "Wired USB");
  // The same mouse on its Lightspeed receiver (PID 0xC54F), also on 0xFF43: no
  // special wording, so the shell shows its usual 2.4 GHz text.
  assert.equal(connectionDetailFor({ ...base, bluetoothPage: true, knownUsbProduct: true }), undefined);
  // A real Bluetooth mouse: the page and a product id that is not a USB one.
  assert.equal(connectionDetailFor({ ...base, bluetoothPage: true }), "Bluetooth");
  // Everything that was already right stays right.
  assert.equal(connectionDetailFor({ ...base, directConnect: true }), "Wired USB");
  assert.equal(connectionDetailFor({ ...base, boltReceiver: true }), "Logi Bolt");
  assert.equal(connectionDetailFor(base), undefined);
});

test("persisting HITS validates against the mouse's limits, then hands both buttons to one profile write", async () => {
  const { client } = analogButtonsMouse();
  await resolveIndex(client);
  const writes: unknown[] = [];
  (client as unknown as { writeActiveProfile(values: unknown): Promise<void> }).writeActiveProfile = async (values) => {
    writes.push(values);
  };

  // Outside the limits (actuation 1-10): refused before any profile write.
  await assert.rejects(
    () => client.persistAnalogButtonTuning([{ button: 0, actuation: 11, rapidTrigger: 2, haptics: 3 }]),
    /outside the mouse's supported range/,
  );
  assert.equal(writes.length, 0);

  const both = { actuation: 8, rapidTrigger: 2, haptics: 2, rapidTriggerEnabled: false };
  await client.persistAnalogButtonTuning([{ button: 0, ...both }, { button: 1, ...both }]);
  assert.deepEqual(writes, [{ analogButtons: [{ button: 0, ...both }, { button: 1, ...both }] }]);
});

test("HITS press depth events reach listeners and stop after unsubscribing", async () => {
  const { client } = analogButtonsMouse();
  await resolveIndex(client);
  const internals = client as unknown as {
    getFeature(id: number): Promise<unknown>;
    deviceIndex: number;
    onInputReport(event: { reportId: number; data: DataView }): void;
  };
  await internals.getFeature(0x1b0c);
  const push = (feature: number, fn: number, left: number, right = 0) => {
    const report = new Uint8Array([internals.deviceIndex, feature, fn, left, right, 0, 0]);
    internals.onInputReport({ reportId: 0x11, data: new DataView(report.buffer) });
  };
  const seen: number[][] = [];
  const stop = client.onAnalogPress((left, right) => seen.push([left, right]));
  internals.onInputReport({ reportId: 0x11, data: new DataView(Uint8Array.of(internals.deviceIndex, 0x16, 0, 6).buffer) });
  push(0x16, 0x00, 11);
  push(0x16, 0x00, 0, 255);
  push(0x16, 0x00, 0, 0);
  push(0x16, 0x00, 4);
  push(0x16, 0x00, 0, 10);
  push(0x16, 0x3b, 1); // a different event on the same feature
  push(0x05, 0x00, 7); // another feature
  stop();
  push(0x16, 0x00, 2);
  assert.deepEqual(seen, [[0, 0], [4, 0], [0, 10]]);
});

test("onboard DPI button events report the new stage and ignore replies to our own 0x8100 requests", async () => {
  const { client } = onboardMemoryMouse();
  await resolveIndex(client);
  const internals = client as unknown as {
    getFeature(id: number): Promise<unknown>;
    deviceIndex: number;
    onInputReport(event: { reportId: number; data: DataView }): void;
  };
  const push = (feature: number, fn: number, stage: number) => {
    const report = new Uint8Array([internals.deviceIndex, feature, fn, stage, ...new Array(16).fill(0)]);
    internals.onInputReport({ reportId: 0x11, data: new DataView(report.buffer) });
  };
  const seen: number[] = [];
  const stop = client.onDpiStageChange((stage) => seen.push(stage));
  push(0x21, 0x10, 1); // 0x8100 index not resolved yet: ignored
  await internals.getFeature(0x8100);
  push(0x21, 0x10, 2); // as captured on a G402: 11 ff <index> 10 02
  push(0x21, 0x10, 3);
  push(0x21, 0x11, 0); // a setMode reply carries our software id: not an event
  push(0x21, 0x00, 1); // event 0 is not the DPI stage
  push(0x05, 0x10, 1); // another feature
  stop();
  push(0x21, 0x10, 1);
  assert.deepEqual(seen, [2, 3]);
});

test("HITS press stream start replays G HUB's captured arm sequence, stop clears the enable byte", async () => {
  const { client } = analogButtonsMouse();
  await resolveIndex(client);
  const internals = client as unknown as {
    device: { probed: Array<{ data: Uint8Array }> };
  };
  await client.startAnalogPressStream();
  await client.stopAnalogPressStream();
  const short = internals.device.probed.filter((p) => p.data.length === 6 && p.data[1] === 0x16 && p.data[2] >> 4 === 3);
  assert.deepEqual(Array.from(short[0].data.slice(3, 6)), [0x01, 0x3c, 0x00]);
  assert.deepEqual(Array.from(short[1].data.slice(3, 6)), [0x00, 0x00, 0x00]);
});

/**
 * By default a format 8 mouse whose onboard memory is a map of 255-byte
 * sectors, driven by the same HID++ 0x8100 functions the driver uses: info,
 * mode, current profile, memory read, and the address/data/end write sequence.
 * Starts blank (every sector erased) like a mouse G HUB has never linked.
 */
function onboardMemoryMouse(options: { ignoreWrites?: boolean; profileCount?: number; macroFormatId?: number; preload?: Record<number, Uint8Array>; info?: number[]; unwritten?: Uint8Array; rejectUnwritten?: number | "timeout" } = {}) {
  const FEATURE_INDEX = 0x21;
  const memory = new Map<number, Uint8Array>(Object.entries(options.preload ?? {}).map(([sector, bytes]) => [Number(sector), bytes.slice()]));
  const state = { mode: 0x01, current: 0x0001, dpiIndex: 0, writes: 0, sectors: [] as number[] };
  let pending: { sector: number; length: number; bytes: number[] } | null = null;
  const { client, device } = harness(0xc54d, { 1: "mouse" });
  const base = hidppResponder({ 1: "mouse" });
  const sectorBytes = (sector: number) => memory.get(sector) ?? options.unwritten ?? new Uint8Array(255).fill(0xff);
  device.onRequest = (request) => {
    const deviceIndex = request[0];
    const featureId = (request[3] << 8) | request[4];
    if (request[1] === 0x00 && featureId === 0x8100) return successReply(deviceIndex, 0x00, 0x00, [FEATURE_INDEX, 0x00, 0x00]);
    if (request[1] !== FEATURE_INDEX) return base(request);
    const fn = request[2] >> 4;
    const params = Array.from(request.slice(3));
    if (fn === 0) return successReply(deviceIndex, FEATURE_INDEX, 0x00, options.info ?? [0x01, 0x08, options.macroFormatId ?? 0x00, options.profileCount ?? 0x05, 0x00, 0x06, 0x10, 0x00, 0xff]);
    if (fn === 1) { state.mode = params[0]; return successReply(deviceIndex, FEATURE_INDEX, 0x10); }
    if (fn === 2) return successReply(deviceIndex, FEATURE_INDEX, 0x20, [state.mode]);
    if (fn === 3) { state.current = (params[0] << 8) | params[1]; return successReply(deviceIndex, FEATURE_INDEX, 0x30); }
    if (fn === 4) return successReply(deviceIndex, FEATURE_INDEX, 0x40, [state.current >> 8, state.current & 0xff]);
    if (fn === 11) return successReply(deviceIndex, FEATURE_INDEX, 0xb0, [state.dpiIndex]);
    if (fn === 12) { state.dpiIndex = params[0]; return successReply(deviceIndex, FEATURE_INDEX, 0xc0); }
    if (fn === 5) {
      const sector = (params[0] << 8) | params[1];
      const offset = (params[2] << 8) | params[3];
      if (options.rejectUnwritten !== undefined && !memory.has(sector)) {
        return options.rejectUnwritten === "timeout" ? null : new Uint8Array([deviceIndex, 0xff, FEATURE_INDEX, request[2], options.rejectUnwritten, 0, 0]);
      }
      return successReply(deviceIndex, FEATURE_INDEX, 0x50, Array.from(sectorBytes(sector).slice(offset, offset + 16)));
    }
    if (fn === 6) {
      pending = { sector: (params[0] << 8) | params[1], length: (params[4] << 8) | params[5], bytes: [] };
      return successReply(deviceIndex, FEATURE_INDEX, 0x60);
    }
    if (fn === 7 && pending) { pending.bytes.push(...params.slice(0, 16)); return successReply(deviceIndex, FEATURE_INDEX, 0x70); }
    if (fn === 8 && pending) {
      if (!options.ignoreWrites) memory.set(pending.sector, Uint8Array.from(pending.bytes.slice(0, pending.length)));
      state.writes += 1;
      state.sectors.push(pending.sector);
      pending = null;
      return successReply(deviceIndex, FEATURE_INDEX, 0x80);
    }
    return null;
  };
  return { client, device, memory, state };
}

test("initialising a blank format 8 mouse writes the factory sectors, then the directory, then selects profile 1", async () => {
  const { client, memory, state } = onboardMemoryMouse();
  await resolveIndex(client);
  await client.initializeBlankOnboardProfiles();

  const factory = factoryProfileForFormat(8, 255);
  const directory = factoryDirectoryForFormat(8, 255);
  assert.ok(factory && directory);
  for (const sector of [1, 2, 3, 4, 5]) assert.deepEqual([...memory.get(sector)!], [...factory], `sector ${sector}`);
  assert.deepEqual([...memory.get(0)!], [...directory]);
  assert.equal(state.current, 0x0001);
  assert.equal(state.mode, 0x01, "left in onboard mode");
  assert.equal(state.writes, 6);
});

function mouseWithStoredMacro() {
  const factory = factoryProfileForFormat(8, 255)!;
  const profile = encodeMacroButtonAssignment(factory, 8, "primary", 3, 6);
  const macro = encodeMacroSector(255, [{ key: 0x04, modifiers: 0, delayMs: 0 }]);
  const mouse = onboardMemoryMouse({
    macroFormatId: 1,
    preload: { 0: factoryDirectoryForFormat(8, 255)!, 1: profile, ...Object.fromEntries([2, 3, 4, 5].map((sector) => [sector, factory])), 6: macro },
  });
  return { ...mouse, profile, macro };
}

const NEW_MACRO = { layer: "primary" as const, button: 3, steps: [{ key: 0x05, modifiers: 0, delayMs: 0 }] };

test("a replaced macro is written to the sector its button already uses", async () => {
  const { client, memory, state, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [NEW_MACRO] });
  assert.deepEqual([...memory.get(6)!], [...encodeMacroSector(255, NEW_MACRO.steps)]);
  assert.deepEqual([...memory.get(1)!], [...profile]);
  assert.equal(state.writes, 1);
});

test("a button gets its macro back in the profile it came from after another command replaced it", async () => {
  const { client, memory, state, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  const [stored] = await client.readOnboardProfiles();
  const { raw } = stored!.buttonAssignments[3]!;
  await client.writeActiveProfile({ buttonAssignments: [{ layer: "primary", button: 3, binding: "Back" }] });
  assert.notDeepEqual([...memory.get(1)!], [...profile]);
  state.current = 2;
  const other = [...memory.get(2)!];
  assert.equal(await client.restoreButton({ sector: 1, layer: "primary", button: 3, raw }), true);
  assert.deepEqual([...memory.get(1)!], [...profile]);
  assert.deepEqual([...memory.get(2)!], other);
});

test("a button keeps its command when the macro it had is gone from the mouse", async () => {
  for (const gone of [new Uint8Array(255).fill(0xff), new Uint8Array(255), new Uint8Array(255).fill(0x90)]) {
    const { client, memory, state } = mouseWithStoredMacro();
    await resolveIndex(client);
    memory.set(6, gone);
    assert.equal(await client.restoreButton({ sector: 1, layer: "primary", button: 4, raw: [0, 6, 0, 0] }), false);
    assert.equal(await client.restoreButton({ sector: 1, layer: "primary", button: 4, raw: [0, 2, 0, 0] }), false);
    assert.equal(state.writes, 0);
  }
});

test("a button record of the wrong size is refused", async () => {
  const { client, state } = mouseWithStoredMacro();
  await resolveIndex(client);
  for (const raw of [[], [0x80, 0x01, 0x00], [0x80, 0x01, 0x00, 0x100]]) {
    await assert.rejects(client.restoreButton({ sector: 1, layer: "primary", button: 4, raw }), /button record/);
  }
  assert.equal(state.writes, 0);
});

test("a mouse that reports no running profile is never written to", async () => {
  const { client, state } = mouseWithStoredMacro();
  await resolveIndex(client);
  state.current = 0;
  await assert.rejects(client.writeActiveProfile({ buttonAssignments: [{ layer: "primary", button: 3, binding: "Back" }] }), /no running profile/);
  assert.equal(state.writes, 0);
});

test("a new macro takes the first erased sector", async () => {
  const { client, memory, state, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [{ ...NEW_MACRO, button: 4 }] });
  assert.deepEqual(state.sectors, [7, 1]);
  assert.deepEqual([...memory.get(7)!], [...encodeMacroSector(255, NEW_MACRO.steps)]);
  assert.deepEqual([...memory.get(1)!], [...encodeMacroButtonAssignment(profile, 8, "primary", 4, 7)]);
});

test("a replaced macro whose sector another profile or the G-Shift layer also links goes to a new sector", async () => {
  for (const [sector, layer] of [[2, "primary"], [1, "g-shift"]] as const) {
    const { client, memory, state, macro } = mouseWithStoredMacro();
    memory.set(sector, encodeMacroButtonAssignment(memory.get(sector)!, 8, layer, 3, 6));
    await resolveIndex(client);
    await client.writeActiveProfile({ buttonMacros: [NEW_MACRO] });
    assert.deepEqual(state.sectors, [7, 1], `sector 6 also linked from profile ${sector} ${layer}`);
    assert.deepEqual([...memory.get(6)!], [...macro]);
  }
});

test("a kept macro sector is never overwritten, not by its own button and not when the memory is full", async () => {
  const { client, memory, state, macro, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [NEW_MACRO], keepMacroSectors: [6] });
  assert.deepEqual(state.sectors, [7, 1]);
  assert.deepEqual([...memory.get(6)!], [...macro]);
  assert.deepEqual([...memory.get(1)!], [...encodeMacroButtonAssignment(profile, 8, "primary", 3, 7)]);

  for (let sector = 8; sector < 16; sector += 1) memory.set(sector, new Uint8Array(255).fill(0x90));
  const other = { ...NEW_MACRO, button: 4, steps: [{ key: 0x06, modifiers: 0, delayMs: 0 }] };
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [other], keepMacroSectors: [6] }), /\(6 kept, 7 in use, 8 holds data/);
  assert.deepEqual([...memory.get(6)!], [...macro]);
  assert.equal(state.writes, 2);
});

test("a sector that a kept macro continues into is not reclaimed", async () => {
  const { client, memory, state, macro, profile } = mouseWithStoredMacro();
  const linked = macro.slice();
  linked.set([0x60, 0x00, 0x07, 0x00, 0x00], 200);
  memory.set(1, encodeButtonAssignment(profile, 8, "primary", 3, "Back"));
  memory.set(6, applyCrc(linked));
  for (let sector = 7; sector < 16; sector += 1) memory.set(sector, macro.slice());
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [NEW_MACRO], keepMacroSectors: [6] });
  assert.deepEqual(state.sectors, [8, 1]);
});

test("a button's own sector is not overwritten while a kept macro continues into it", async () => {
  const { client, memory, state, macro, profile } = mouseWithStoredMacro();
  const linked = macro.slice();
  linked.set([0x60, 0x00, 0x07, 0x00, 0x00], 200);
  memory.set(6, applyCrc(linked));
  memory.set(7, encodeMacroSector(255, NEW_MACRO.steps));
  memory.set(1, encodeButtonAssignment(profile, 8, "primary", 3, "Back"));
  await resolveIndex(client);
  const tail = [...memory.get(7)!];
  await client.writeActiveProfile({ buttonMacros: [NEW_MACRO], keepMacroSectors: [6] });
  assert.deepEqual([...memory.get(1)!], [...encodeMacroButtonAssignment(profile, 8, "primary", 3, 7)]);
  await client.writeActiveProfile({ buttonMacros: [{ ...NEW_MACRO, steps: [{ key: 0x06, modifiers: 0, delayMs: 0 }] }], keepMacroSectors: [6] });
  assert.deepEqual(state.sectors, [1, 8, 1]);
  assert.deepEqual([...memory.get(7)!], tail);
});

test("a macro that a kept or used sector already holds is linked there, even with no free sector", async () => {
  const { client, memory, state, macro, profile } = mouseWithStoredMacro();
  for (let sector = 7; sector < 16; sector += 1) memory.set(sector, new Uint8Array(255).fill(0x90));
  await resolveIndex(client);
  const same = { ...NEW_MACRO, steps: [{ key: 0x04, modifiers: 0, delayMs: 0 }] };
  await client.writeActiveProfile({ buttonMacros: [same], keepMacroSectors: [6] });
  assert.equal(state.writes, 0);
  await client.writeActiveProfile({ buttonMacros: [{ ...same, button: 4 }], keepMacroSectors: [6] });
  assert.deepEqual(state.sectors, [1]);
  assert.deepEqual([...memory.get(1)!], [...encodeMacroButtonAssignment(profile, 8, "primary", 4, 6)]);
  assert.deepEqual([...memory.get(6)!], [...macro]);
});

test("a sector another button was just linked to is not overwritten in the same save", async () => {
  const { client, memory, state, macro, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  const same = { ...NEW_MACRO, button: 4, steps: [{ key: 0x04, modifiers: 0, delayMs: 0 }] };
  await client.writeActiveProfile({ buttonMacros: [same, NEW_MACRO] });
  assert.deepEqual(state.sectors, [7, 1]);
  assert.deepEqual([...memory.get(6)!], [...macro]);
  assert.deepEqual([...memory.get(1)!], [...encodeMacroButtonAssignment(encodeMacroButtonAssignment(profile, 8, "primary", 4, 6), 8, "primary", 3, 7)]);
});

test("the last macro counts when one save names the same button twice", async () => {
  const { client, memory, state, macro, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [NEW_MACRO, { ...NEW_MACRO, steps: [{ key: 0x04, modifiers: 0, delayMs: 0 }] }] });
  assert.equal(state.writes, 0);
  assert.deepEqual([[...memory.get(6)!], [...memory.get(1)!]], [[...macro], [...profile]]);
});

test("a macro that is still on the mouse is linked again without writing it a second time", async () => {
  const { client, memory, state, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  const [stored] = await client.readOnboardProfiles();
  const { raw } = stored!.buttonAssignments[3]!;
  const start = () => client.writeActiveProfile({ buttonMacros: [NEW_MACRO], keepMacroSectors: [6] });
  await start();
  await start();
  assert.deepEqual(state.sectors, [7, 1], "a second start with nothing to change writes nothing");
  for (let round = 0; round < 3; round += 1) {
    await client.restoreButton({ sector: 1, layer: "primary", button: 3, raw });
    assert.deepEqual([...memory.get(1)!], [...profile]);
    await start();
  }
  assert.deepEqual(state.sectors, [7, 1, 1, 1, 1, 1, 1, 1]);
});

const COPY = { sector: 1, copyAs: "OpenMouse game", buttonMacros: [NEW_MACRO], keepMacroSectors: [6] };

test("a copy of a profile goes to an unused slot, and making it again writes nothing", async () => {
  const { client, memory, state, macro, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  const untouched = [0, 1, 3, 4, 5, 6].map((sector) => [...memory.get(sector)!]);
  assert.equal(await client.writeActiveProfile(COPY), 2);
  assert.deepEqual(state.sectors, [7, 2]);
  assert.deepEqual([...memory.get(2)!], [...encodeProfileName(encodeMacroButtonAssignment(profile, 8, "primary", 3, 7), 8, "OpenMouse game")]);
  state.current = 2;
  assert.equal(await client.writeActiveProfile(COPY), 2);
  assert.deepEqual(state.sectors, [7, 2]);
  assert.deepEqual([0, 1, 3, 4, 5, 6].map((sector) => [...memory.get(sector)!]), untouched);
  assert.deepEqual([...memory.get(6)!], [...macro]);

  await client.writeActiveProfile({ sector: 1, buttonAssignments: [{ layer: "primary", button: 4, binding: "Back" }] });
  await client.writeActiveProfile(COPY);
  assert.deepEqual(state.sectors, [7, 2, 1, 2], "a change to the own profile reaches the copy");
  assert.deepEqual((await client.readOnboardProfiles()).slice(0, 2).map(({ name, buttonAssignments }) => [name, buttonAssignments[4]!.action]), [[null, "Back"], ["OpenMouse game", "Back"]]);
});

test("a copy never replaces a slot that is switched on or holds a profile of its own", async () => {
  const { client, memory, state, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  const own = [2, 3, 4, 5].map((sector) => encodeProfileName(profile, 8, `Mine ${sector}`));
  own.forEach((bytes, index) => memory.set(index + 2, bytes));
  await assert.rejects(client.writeActiveProfile(COPY), /No unused profile slot/);
  memory.set(4, factoryProfileForFormat(8, 255)!);
  memory.set(0, setDirectoryEnabled(memory.get(0)!, 4, true));
  await assert.rejects(client.writeActiveProfile(COPY), /No unused profile slot/);
  assert.equal(state.writes, 0);
  memory.set(5, own[0]!);
  assert.equal(await client.writeActiveProfile(COPY), 2, "slot 5 still holds what slot 2 held");
  assert.deepEqual([3, 5].map((sector) => [...memory.get(sector)!]), [own[1]!, own[0]!].map((bytes) => [...bytes]));
});

test("a copy finds its slot again when it runs itself or its name has spaces around it", async () => {
  const { client, state } = mouseWithStoredMacro();
  await resolveIndex(client);
  assert.equal(await client.writeActiveProfile({ sector: 1, copyAs: " Game " }), 2);
  assert.equal(await client.writeActiveProfile({ sector: 1, copyAs: " Game " }), 2);
  assert.equal(await client.writeActiveProfile({ sector: 1, copyAs: "Game" }), 2);
  state.current = 2;
  assert.equal(await client.writeActiveProfile({ copyAs: "Game" }), 2);
  assert.deepEqual(state.sectors, [2]);
});

test("a copy goes to its old slot even when that one was left switched on", async () => {
  const { client, memory, state } = mouseWithStoredMacro();
  await resolveIndex(client);
  memory.set(4, encodeProfileName(memory.get(4)!, 8, "OpenMouse game"));
  memory.set(0, setDirectoryEnabled(memory.get(0)!, 4, true));
  assert.equal(await client.writeActiveProfile(COPY), 4);
  assert.deepEqual(state.sectors, [7, 4]);
});

test("a copy the mouse did not store leaves the slot and the own profile as they were", async () => {
  const { client, memory } = mouseWithStoredMacro();
  await resolveIndex(client);
  const before = [...memory].map(([sector, bytes]) => [sector, [...bytes]]);
  const set = memory.set.bind(memory);
  let broken = true;
  memory.set = (sector, bytes) => {
    const spoiled = broken && sector === 2;
    if (spoiled) broken = false;
    return set(sector, spoiled ? bytes.map((byte, index) => (index === 40 ? byte ^ 1 : byte)) : bytes);
  };
  await assert.rejects(client.writeActiveProfile(COPY), /did not store the profile/);
  assert.deepEqual([...memory].filter(([sector]) => sector !== 7).map(([sector, bytes]) => [sector, [...bytes]]), before);
});

test("a save refused for another setting leaves the stored macro alone", async () => {
  const { client, memory, state, macro } = mouseWithStoredMacro();
  for (let sector = 7; sector < 16; sector += 1) memory.set(sector, new Uint8Array(255).fill(0x90));
  await resolveIndex(client);
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [NEW_MACRO], bunnyHoppingMs: -1 }));
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [NEW_MACRO, { ...NEW_MACRO, button: 4 }] }), /^Error: No free onboard macro sector is available \(6 in use, 7 holds data, .*, 15 holds data\)\.$/);
  assert.deepEqual([...memory.get(6)!], [...macro]);
  assert.equal(state.writes, 0);
});

test("with no blank sector left, a macro takes a sector that no button and no macro in use reaches", async () => {
  const { client, memory, state, macro } = mouseWithStoredMacro();
  const linked = macro.slice();
  linked.set([0x60, 0x00, 0x07, 0x00, 0x00], 200);
  memory.set(6, applyCrc(linked));
  for (let sector = 7; sector < 16; sector += 1) memory.set(sector, macro.slice());
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [{ ...NEW_MACRO, button: 4 }] });
  assert.deepEqual(state.sectors, [8, 1]);
  assert.deepEqual([...memory.get(8)!], [...encodeMacroSector(255, NEW_MACRO.steps)]);
  assert.deepEqual([...memory.get(7)!], [...macro]);
});

test("no sector is reclaimed while a macro in use cannot be read", async () => {
  const { client, memory, state, macro } = mouseWithStoredMacro();
  memory.set(6, new Uint8Array(255).fill(0x90));
  for (let sector = 7; sector < 16; sector += 1) memory.set(sector, macro.slice());
  await resolveIndex(client);
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [{ ...NEW_MACRO, button: 4 }] }), /No free onboard macro sector/);
  assert.equal(state.writes, 0);
});

test("a macro is put back when the profile write after it fails", async () => {
  const { client, memory, macro, profile } = mouseWithStoredMacro();
  await resolveIndex(client);
  const internals = client as unknown as { writeProfileSector(index: number, sector: number, bytes: Uint8Array): Promise<void> };
  const write = internals.writeProfileSector.bind(client);
  let failed = false;
  internals.writeProfileSector = async (index, sector, bytes) => {
    if (sector === 1 && !failed) {
      failed = true;
      throw new Error("unplugged");
    }
    await write(index, sector, bytes);
  };
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [NEW_MACRO], name: "Renamed" }), /unplugged/);
  assert.deepEqual([...memory.get(6)!], [...macro]);
  assert.deepEqual([...memory.get(1)!], [...profile]);
});

test("every macro is put back when a later macro write fails", async () => {
  const { client, memory, macro, profile } = mouseWithStoredMacro();
  memory.set(1, encodeMacroButtonAssignment(profile, 8, "primary", 4, 7));
  memory.set(7, macro.slice());
  await resolveIndex(client);
  const internals = client as unknown as { writeProfileSector(index: number, sector: number, bytes: Uint8Array): Promise<void> };
  const write = internals.writeProfileSector.bind(client);
  const sectors: number[] = [];
  internals.writeProfileSector = async (index, sector, bytes) => {
    sectors.push(sector);
    if (sector === 7 && sectors.filter((s) => s === 7).length === 1) throw new Error("unplugged");
    await write(index, sector, bytes);
  };
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [NEW_MACRO, { ...NEW_MACRO, button: 4 }] }), /unplugged/);
  assert.deepEqual([...memory.get(6)!], [...macro]);
  assert.deepEqual([...memory.get(7)!], [...macro]);
  assert.deepEqual(sectors, [6, 7, 7, 6], "the profile sector is never touched");
});

const G502_HERO_INFO = [0x01, 0x02, 0x01, 0x05, 0x05, 0x0b, 0x10, 0x01, 0x00, 0x0a, 0x01];
const G502_HERO_PROFILE = encodeButtonAssignment(new Uint8Array(256).fill(0xff), 2, "primary", 9, { kind: "keyboard", key: 0x2d, modifiers: 0 });
const ZOOM_OUT = { layer: "primary" as const, button: 9, kind: "hold" as const, steps: [{ key: 0x2d, modifiers: 0, delayMs: 0 }], release: [] };

function g502HeroMouse(sectors: Record<number, Uint8Array> = {}, profiles = [1, 2, 3, 4, 5]) {
  const directory = new Uint8Array(256).fill(0xff);
  profiles.forEach((sector, index) => directory.set([0x00, sector, index === 0 ? 0x01 : 0x00, 0x00], index * 4));
  return onboardMemoryMouse({
    info: G502_HERO_INFO,
    unwritten: new Uint8Array(256),
    preload: { 0: applyCrc(directory), ...Object.fromEntries([1, 2, 3, 4, 5].map((sector) => [sector, G502_HERO_PROFILE])), ...sectors },
  });
}

function gHubMacroSector(): Uint8Array {
  const sector = new Uint8Array(256).fill(0xff);
  sector.set([0x43, 0x01, 0xe0, 0x40, 0x00, 0x32, 0x44, 0x01, 0xe0, 0xff]);
  return sector;
}

test("a G502 HERO stores a new macro in its first unwritten sector, which reads back as zeros", async () => {
  const { client, memory, state } = g502HeroMouse();
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [ZOOM_OUT] });
  assert.deepEqual(state.sectors, [6, 1]);
  assert.deepEqual([...memory.get(6)!], [...encodeMacroSector(256, ZOOM_OUT.steps, { kind: "hold" })]);
  assert.deepEqual([...memory.get(1)!.slice(0x20 + 9 * 4, 0x20 + 10 * 4)], [0x00, 0x06, 0x00, 0x00]);
});

test("a G502 HERO keeps a G HUB macro and takes the next unwritten sector", async () => {
  const { client, memory, state } = g502HeroMouse({ 6: gHubMacroSector() });
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [ZOOM_OUT] });
  assert.deepEqual(state.sectors, [7, 1]);
  assert.deepEqual([...memory.get(6)!], [...gHubMacroSector()]);
});

test("a G502 HERO with no blank candidate refuses the macro, says why for each sector and writes nothing", async () => {
  const first = gHubMacroSector();
  first.set([0x60, 0x00, 0x07, 0x00, 0x00], 251);
  const { client, state } = g502HeroMouse({
    2: encodeMacroButtonAssignment(G502_HERO_PROFILE, 2, "primary", 5, 6),
    6: first,
    7: gHubMacroSector(),
    ...Object.fromEntries([8, 9, 10, 11, 12, 13, 14, 15].map((sector) => [sector, new Uint8Array(256).fill(0x90)])),
  });
  await resolveIndex(client);
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [ZOOM_OUT] }), {
    message: "No free onboard macro sector is available (6 in use, 7 holds data, 8 holds data, 9 holds data, 10 holds data, 11 holds data, 12 holds data, 13 holds data, 14 holds data, 15 holds data).",
  });
  assert.equal(state.writes, 0);
});

test("a G502 HERO refusal names the listed profile sectors and the sectors this save already took", async () => {
  const { client, state } = g502HeroMouse({
    7: G502_HERO_PROFILE,
    ...Object.fromEntries([8, 9, 10, 11, 12, 13, 14, 15].map((sector) => [sector, new Uint8Array(256).fill(0x90)])),
  }, [1, 2, 3, 4, 5, 7]);
  await resolveIndex(client);
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [ZOOM_OUT, { ...ZOOM_OUT, button: 8 }] }), {
    message: "No free onboard macro sector is available (6 taken by this save, 7 is a profile, 8 holds data, 9 holds data, 10 holds data, 11 holds data, 12 holds data, 13 holds data, 14 holds data, 15 holds data).",
  });
  assert.equal(state.writes, 0);
});

test("a G502 HERO never takes a sector that reads 0x00 at the start but holds data further in", async () => {
  const late = new Uint8Array(256);
  late.set([0x43, 0x00, 0x05, 0x44, 0x00, 0x05, 0xff], 0x84);
  const last = new Uint8Array(256);
  last[255] = 0x01;
  const { client, state } = g502HeroMouse({ 6: late, 7: last });
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [ZOOM_OUT] });
  assert.deepEqual(state.sectors, [8, 1]);
});

test("a G502 HERO macro never overwrites a sector G HUB shares between buttons or continues into", async () => {
  const shared = gHubMacroSector();
  shared.set([0x60, 0x00, 0x07, 0x00, 0x00], 251);
  const continued = new Uint8Array(256).fill(0xff);
  continued.set([0x44, 0x01, 0xe0, 0xff]);
  continued.set([0x43, 0x00, 0x05, 0x44, 0x00, 0x05, 0xff], 0x84);
  const profile = G502_HERO_PROFILE.slice();
  profile.set([0x00, 0x06, 0x00, 0x00], 0x20 + 5 * 4);
  profile.set([0x00, 0x06, 0x00, 0x22], 0x20 + 6 * 4);
  profile.set([0x00, 0x07, 0x00, 0x84], 0x20 + 9 * 4);
  const { client, memory, state } = g502HeroMouse({ 1: applyCrc(profile), 6: shared, 7: continued });
  await resolveIndex(client);
  await client.writeActiveProfile({ buttonMacros: [6, 5, 9].map((button) => ({ ...ZOOM_OUT, button })) });
  assert.deepEqual(state.sectors, [8, 9, 10, 1]);
  assert.deepEqual([...memory.get(6)!], [...shared]);
  assert.deepEqual([...memory.get(7)!], [...continued]);
});

test("a G502 HERO button whose record points at a profile sector or past the last sector gets a fresh macro sector", async () => {
  for (const target of [2, 7, 0x20]) {
    const profile = G502_HERO_PROFILE.slice();
    profile.set([0x00, target, 0x00, 0x00], 0x20 + 9 * 4);
    const { client, state } = g502HeroMouse({ 1: applyCrc(profile), 7: G502_HERO_PROFILE }, [1, 7]);
    await resolveIndex(client);
    await client.writeActiveProfile({ buttonMacros: [ZOOM_OUT] });
    assert.deepEqual(state.sectors, [6, 1], `record pointing at sector ${target}`);
  }
});

test("initialising refuses a mouse that already has profiles and writes nothing", async () => {
  const directory = factoryDirectoryForFormat(8, 255)!;
  const { client, state } = onboardMemoryMouse({ preload: { 0: directory } });
  await resolveIndex(client);
  await assert.rejects(client.initializeBlankOnboardProfiles(), /already has onboard profiles/);
  assert.equal(state.writes, 0);
  assert.equal(state.mode, 0x01);
});

test("initialising leaves the directory blank and the mouse in onboard mode when a write does not stick", async () => {
  const { client, memory, state } = onboardMemoryMouse({ ignoreWrites: true });
  await resolveIndex(client);
  await assert.rejects(client.initializeBlankOnboardProfiles(), /did not confirm/);
  assert.equal(memory.has(0), false, "directory never written");
  assert.equal(state.mode, 0x01, "not stranded in host mode");
});

test("initialising refuses a mouse that reports fewer profiles than the captured layout and writes nothing", async () => {
  const { client, state } = onboardMemoryMouse({ profileCount: 3 });
  await resolveIndex(client);
  await assert.rejects(client.initializeBlankOnboardProfiles(), /reports 3 profiles/);
  assert.equal(state.writes, 0);
  assert.equal(state.mode, 0x01);
});

const G305_INFO = [0x01, 0x03, 0x01, 0x01, 0x01, 0x06, 0x06, 0x00, 0xff];

test("a G305 that rejects reading its never-written directory has no onboard profiles", async () => {
  const { client, state } = onboardMemoryMouse({ info: G305_INFO, rejectUnwritten: 0x02 });
  await resolveIndex(client);
  assert.deepEqual(await client.readOnboardProfiles(), []);
  assert.equal(state.writes, 0);
});

test("a G305 with no onboard profiles refuses initialising and profile writes and writes nothing", async () => {
  const { client, state } = onboardMemoryMouse({ info: G305_INFO, rejectUnwritten: 0x02 });
  await resolveIndex(client);
  await assert.rejects(client.initializeBlankOnboardProfiles(), /not been captured for profile format 3/);
  await assert.rejects(client.writeActiveProfile({ sector: 1, name: "G305" }), /invalid argument/);
  assert.equal(state.writes, 0);
});

test("a directory read that fails any other way still fails the onboard profile read", async () => {
  for (const [rejectUnwritten, error] of [[0x05, /Logitech internal error/], [0x08, /device busy/], ["timeout", /did not answer/]] as const) {
    const { client, state } = onboardMemoryMouse({ info: G305_INFO, rejectUnwritten });
    await resolveIndex(client);
    await assert.rejects(client.readOnboardProfiles(), error, String(rejectUnwritten));
    assert.equal(state.writes, 0);
  }
});

test("a listed profile sector that rejects its read still fails the onboard profile read", async () => {
  const directory = new Uint8Array(255).fill(0xff);
  directory.set([0x00, 0x01, 0x01, 0x00]);
  const { client, state } = onboardMemoryMouse({ info: G305_INFO, rejectUnwritten: 0x02, preload: { 0: directory } });
  await resolveIndex(client);
  await assert.rejects(client.readOnboardProfiles(), /invalid argument/);
  assert.equal(state.writes, 0);
});

test("LightForce switch mode is refused on a HITS mouse and nothing is sent to Mode Status", async () => {
  const { client } = analogButtonsMouse();
  await resolveIndex(client);
  const device = (client as unknown as { device: { probed: Array<{ data: Uint8Array }> } }).device;
  await assert.rejects(client.setLightforceSwitchMode("Hybrid"), /no LightForce switches/);
  const askedForModeStatus = device.probed.some(({ data }) => data[1] === 0x00 && ((data[3] << 8) | data[4]) === 0x8090);
  assert.equal(askedForModeStatus, false, "the mode-status feature is never looked up, let alone written");
});

test("a Lightspeed Superlight 2 reads the wireless 0x8061 list, not the cable's 1 kHz list", async () => {
  // Issue #224. Function 0x10 with connection 0 is the wired mask (bits 0-3,
  // through 1000 Hz). Lightspeed is connection 1 and includes 8000 Hz (bit 6).
  const FEATURE_INDEX = 0x0b;
  const { client, device } = harness(LIGHTSPEED_RECEIVER, { 1: "mouse" });
  await resolveIndex(client);
  const functions: number[] = [];
  device.onRequest = (request) => {
    if (request[1] !== FEATURE_INDEX) return null;
    const functionId = request[2] & 0xf0;
    const connection = request[3];
    functions.push(functionId);
    if (functionId === 0x20) {
      return successReply(request[0], FEATURE_INDEX, functionId, [connection === 0x01 ? 6 : 3]);
    }
    const mask = connection === 0x01 ? 0x007f : 0x000f;
    return successReply(request[0], FEATURE_INDEX, functionId, [(mask >> 8) & 0xff, mask & 0xff]);
  };
  const driver = client as unknown as {
    wiredConnection: boolean;
    readSupportedPollingRates(index: number): Promise<number[]>;
    readPollingRate(index: number): Promise<number>;
  };

  driver.wiredConnection = false;
  assert.deepEqual(
    await driver.readSupportedPollingRates(FEATURE_INDEX),
    [125, 250, 500, 1000, 2000, 4000, 8000],
  );
  assert.equal(await driver.readPollingRate(FEATURE_INDEX), 8000);
  driver.wiredConnection = true;
  assert.deepEqual(await driver.readSupportedPollingRates(FEATURE_INDEX), [125, 250, 500, 1000]);
  assert.deepEqual(functions, [0x10, 0x20, 0x10]);
});

test("0x8061 function 0 supplies the Lightspeed rates when function 0x10 stays at 1000 Hz", async () => {
  const FEATURE_INDEX = 0x0b;
  const { client, device } = harness(LIGHTSPEED_RECEIVER, { 1: "mouse" });
  await resolveIndex(client);
  device.onRequest = (request) => {
    if (request[1] !== FEATURE_INDEX) return null;
    const functionId = request[2] & 0xf0;
    if (functionId === 0x10) {
      return successReply(request[0], FEATURE_INDEX, functionId, [0x00, 0x0f]);
    }
    if (functionId === 0x00 && request[3] === 0x01) {
      return successReply(request[0], FEATURE_INDEX, functionId, [0x00, 0x7f]);
    }
    return new Uint8Array([request[0], 0xff, FEATURE_INDEX, request[2], 0x05]);
  };
  const driver = client as unknown as {
    wiredConnection: boolean;
    readSupportedPollingRates(index: number): Promise<number[]>;
  };
  driver.wiredConnection = false;
  assert.deepEqual(
    await driver.readSupportedPollingRates(FEATURE_INDEX),
    [125, 250, 500, 1000, 2000, 4000, 8000],
  );
});

// --- Receiver firmware register (HID++ 1.0 register 0xF1) -------------------
// Live PRO LIGHTSPEED receiver replies stayed [1, 7, 2] and [2, 0, 17]
// across a G HUB update from 14.3.19 to 14.4.20. The bytes are useful
// diagnostics, but do not directly encode the receiver package version.

test("receiver firmware register queries MCU2 without inventing a version", async () => {
  const device = new FakeHidDevice(LIGHTSPEED_RECEIVER, "PRO LIGHTSPEED Receiver", USB_HIDPP_COLLECTIONS);
  device.onRequest = (request) => {
    if (request[0] === 0xff && request[1] === 0x81 && request[2] === 0xf1 && request[3] === 2) {
      return new Uint8Array([0xff, 0x81, 0xf1, 2, 0, 17]);
    }
    return null;
  };
  const client = new LogitechHidppClient(device as unknown as HIDDevice);
  const result = await client.readReceiverFirmware();
  assert.equal(result.version, null);
  assert.deepEqual(result.raw, [2, 0, 17]);
  const sent = device.probed.at(-1);
  assert.deepEqual([...(sent?.data ?? [])], [0xff, 0x81, 0xf1, 2, 0, 0]);
});

test("receiver firmware register can query MCU1 independently", async () => {
  const device = new FakeHidDevice(LIGHTSPEED_RECEIVER, "PRO LIGHTSPEED Receiver", USB_HIDPP_COLLECTIONS);
  device.onRequest = () => new Uint8Array([0xff, 0x81, 0xf1, 1, 7, 2]);
  const client = new LogitechHidppClient(device as unknown as HIDDevice);
  const result = await client.readReceiverFirmware(1);
  assert.equal(result.version, null);
  assert.deepEqual(result.raw, [1, 7, 2]);
  assert.deepEqual([...(device.probed.at(-1)?.data ?? [])], [0xff, 0x81, 0xf1, 1, 0, 0]);
});

test("receiver firmware register rejects the HID++ error promptly", async () => {
  const device = new FakeHidDevice(LIGHTSPEED_RECEIVER, "PRO LIGHTSPEED Receiver", USB_HIDPP_COLLECTIONS);
  device.onRequest = () => new Uint8Array([0xff, 0x8f, 0x81, 0xf1, 0x03, 0]);
  const client = new LogitechHidppClient(device as unknown as HIDDevice);
  await assert.rejects(client.readReceiverFirmware(), /HID\+\+ error 0x3/);
});

test("a profile write on a fresh client reads the link identity once and keeps the profile format", async () => {
  const client = new LogitechHidppClient({ productId: 0xc54f, collections: [] } as unknown as HIDDevice);
  const inner = client as unknown as {
    getFeature(id: number): Promise<{ index: number }>;
    readIdentity(index: number): Promise<{ transportIds: Record<string, string> }>;
    ensureProfileLinkContext(formatId: number): Promise<void>;
    profileFormatId: number | null;
    usbTransportId: string | null;
  };
  let reads = 0;
  inner.getFeature = async () => ({ index: 3 });
  inner.readIdentity = async () => {
    reads += 1;
    return { transportIds: { USB: "c0a9" } };
  };
  await inner.ensureProfileLinkContext(8);
  await inner.ensureProfileLinkContext(8);
  assert.equal(inner.profileFormatId, 8);
  assert.equal(inner.usbTransportId, "c0a9");
  assert.equal(reads, 1);
});

test("a mouse without onboard macro storage reports no macro support", async () => {
  const { client } = onboardMemoryMouse();
  await resolveIndex(client);
  assert.equal(await client.readOnboardMacroSupport(), null);
});

test("a mouse with onboard macro storage reports its sector size and button count", async () => {
  const { client } = onboardMemoryMouse({ macroFormatId: 1 });
  await resolveIndex(client);
  assert.deepEqual(await client.readOnboardMacroSupport(), { sectorSize: 255, buttonCount: 6 });
});

const G502_X_PLUS_INFO = [0x01, 0x05, 0x01, 0x05, 0x02, 0x0b, 0x10, 0x00, 0xff, 0x0a, 0x04];
const G502_X_PLUS_PROFILE_1 = Uint8Array.from(`
  01 01 00 20 03 b0 04 40 06 60 09 80 0c ff ff ff
  ff 00 ff ff ff ff ff ff ff ff ff ff 3c 00 ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  00 06 00 00 80 01 00 10 90 01 00 00 90 02 00 00
  90 0c 00 00 90 03 00 00 90 04 00 00 90 10 00 00
  90 11 00 00 ff ff ff ff ff ff ff ff ff ff ff ff
  80 01 00 01 80 01 00 02 80 01 00 04 80 01 00 08
  00 06 00 16 80 01 00 10 90 01 00 00 90 02 00 00
  90 0c 00 00 90 03 00 00 90 04 00 00 90 10 00 00
  90 11 00 00 ff ff ff ff ff ff ff ff ff ff ff ff
  50 00 52 00 4f 00 46 00 49 00 4c 00 45 00 5f 00
  4e 00 41 00 4d 00 45 00 5f 00 44 00 45 00 46 00
  41 00 55 00 4c 00 54 00 00 00 00 00 00 00 00 00
  04 00 00 00 00 00 00 88 01 64 13 00 00 00 00 00
  00 00 00 00 00 00 10 00 00 00 00 00 00 20 64 00
  00 00 00 00 00 00 00 00 00 00 00 00 03 bb 1d
`.trim().split(/\s+/), (byte) => parseInt(byte, 16));

async function g502XPlusMouse() {
  const directory = new Uint8Array(255).fill(0xff);
  [1, 2, 3, 4, 5].forEach((sector, index) => directory.set([0x00, sector, index === 0 ? 0x01 : 0x00, 0xff], index * 4));
  const mouse = onboardMemoryMouse({ info: G502_X_PLUS_INFO, preload: { 0: applyCrc(directory), 1: G502_X_PLUS_PROFILE_1 } });
  await resolveIndex(mouse.client);
  const onboard = mouse.device.onRequest;
  mouse.device.onRequest = (request) => {
    const featureId = (request[3] << 8) | request[4];
    if (request[1] === 0x00 && featureId === 0x0003) return successReply(request[0], 0x00, 0x00, [0x00]);
    if (request[1] === 0x00 && featureId === 0x2202) return successReply(request[0], 0x00, 0x00, [0x00]);
    if (request[1] === 0x00 && featureId === 0x2201) return successReply(request[0], 0x00, 0x00, [0x07]);
    if (request[1] === 0x07) return successReply(request[0], 0x07, 0x10, [0x00, 0x00, 0x64, 0xe0, 0x32, 0x64, 0x00]);
    return onboard(request);
  };
  return mouse;
}

test("a G502 X PLUS DPI slot write stores a CRC-valid format-5 sector that differs only in that slot", async () => {
  const { client, memory, state } = await g502XPlusMouse();
  await client.setProfileDpiStages({
    stages: [800, 1200, 1600, 2000, 3200].map((dpi) => ({ x: dpi, y: dpi, lod: 0 })),
    defaultIndex: 1,
  });
  const stored = memory.get(1)!;
  const changed = [...stored].flatMap((byte, index) => (byte === G502_X_PLUS_PROFILE_1[index] ? [] : [index]));
  assert.deepEqual(changed, [0x09, 0x0a, 0xfd, 0xfe]);
  assert.deepEqual([...stored.slice(0x09, 0x0b)], [0xd0, 0x07]);
  assert.equal(profileCrc(stored), storedCrc(stored));
  assert.deepEqual(state.sectors, [1]);
});

test("a G502 X PLUS reports no onboard macro support and refuses a macro save without writing", async () => {
  const { client, state } = await g502XPlusMouse();
  assert.equal(await client.readOnboardMacroSupport(), null);
  await assert.rejects(client.writeActiveProfile({ buttonMacros: [NEW_MACRO] }), /not been verified on profile format 5/);
  assert.equal(state.writes, 0);
});

function withLiveRates<T extends { client: LogitechHidppClient }>(mouse: T): T {
  Object.assign(mouse.client, { linkIdentityRead: true, supportedPollingRatesCache: [125, 250, 500, 1000] });
  return mouse;
}

test("a shared-interval profile refuses unequal wireless and wired rates and writes nothing", async () => {
  const hero = g502HeroMouse();
  await resolveIndex(hero.client);
  for (const { client, state } of [withLiveRates(await g502XPlusMouse()), withLiveRates(hero)]) {
    await assert.rejects(
      client.writeActiveProfile({ reportRateWirelessHz: 500, reportRateWiredHz: 1000 }),
      /stores one report rate for both links/,
    );
    assert.equal(state.writes, 0);
  }
});

test("a shared-interval profile still writes an equal rate pair or a single rate", async () => {
  const hero = g502HeroMouse();
  await resolveIndex(hero.client);
  for (const { client, memory } of [withLiveRates(await g502XPlusMouse()), withLiveRates(hero)]) {
    await client.writeActiveProfile({ reportRateWirelessHz: 500, reportRateWiredHz: 500 });
    assert.equal(memory.get(1)![0], 2);
    await client.writeActiveProfile({ reportRateWiredHz: 250 });
    assert.equal(memory.get(1)![0], 4);
    await client.writeActiveProfile({ reportRateWirelessHz: 125 });
    assert.equal(memory.get(1)![0], 8);
  }
});

test("a format 8 profile stores unequal wireless and wired rates in their own bytes", async () => {
  const { client, memory } = withLiveRates(onboardMemoryMouse({ preload: { 0: factoryDirectoryForFormat(8, 255)!, 1: factoryProfileForFormat(8, 255)! } }));
  await resolveIndex(client);
  await client.writeActiveProfile({ reportRateWirelessHz: 500, reportRateWiredHz: 250 });
  assert.deepEqual([...memory.get(1)!.slice(0, 2)], [2, 1]);
});

test("a client opened just to write lighting reads Color LED Effects zones first", async () => {
  // A G502 HERO has 0x8070 (Primary + Logo) and no 0x8071. Apps that open a
  // client per write call setLighting before any readStatus; the zone must
  // still resolve instead of falling through to "no RGB Effects controls".
  const { client } = harness(LIGHTSPEED_RECEIVER, { 1: "mouse" });
  const driver = client as unknown as {
    getFeature(featureId: number): Promise<{ index: number; version: number }>;
    request(featureIndex: number, functionId: number, ...parameters: number[]): Promise<Uint8Array>;
    requestLong(featureIndex: number, functionId: number, parameters: number[]): Promise<Uint8Array>;
  };
  driver.getFeature = async (featureId) => ({ index: featureId === 0x8070 ? 0x09 : 0, version: featureId === 0x8070 ? 1 : 0 });
  driver.request = async (_featureIndex, functionId, ...parameters) => {
    const reply = (...data: number[]) => new Uint8Array([0x01, 0x09, functionId, ...data]);
    if (functionId === 0x00) return reply(2, 0, 3, 0, 0, 0, 0); // two zones, not readable
    if (functionId === 0x10) return reply(parameters[0], 0x00, parameters[0] + 1, 2); // location 1 / 2, two effects
    if (functionId === 0x20) return reply(parameters[0], parameters[1], 0x00, parameters[1]); // Off, Static
    throw new Error(`unexpected 0x8070 function 0x${functionId.toString(16)}`);
  };
  const writes: Array<{ functionId: number; parameters: number[] }> = [];
  driver.requestLong = async (_featureIndex, functionId, parameters) => {
    writes.push({ functionId, parameters });
    return new Uint8Array();
  };

  await client.setLighting({
    zone: "Logo",
    modes: ["Off", "Static"],
    mode: "Static",
    color: "#ff0000",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: [],
    speeds: [],
    speed: null,
    writeOnly: true,
  } as unknown as Parameters<typeof client.setLighting>[0]);

  assert.equal(writes.length, 1);
  assert.equal(writes[0].functionId, 0x30);
  assert.deepEqual(writes[0].parameters.slice(0, 5), [0x01, 0x01, 0xff, 0x00, 0x00]); // Logo zone, Static, red
});

test("a lighting write leaves Color LED Effects alone on a mouse that also has RGB Effects", async () => {
  const { client } = harness(LIGHTSPEED_RECEIVER, { 1: "mouse" });
  const driver = client as unknown as {
    getFeature(featureId: number): Promise<{ index: number; version: number }>;
    request(featureIndex: number, ...rest: number[]): Promise<Uint8Array>;
    requestLong(featureIndex: number, ...rest: unknown[]): Promise<Uint8Array>;
  };
  const indexes: Record<number, number> = { 0x8070: 0x09, 0x8071: 0x0a };
  driver.getFeature = async (featureId) => ({ index: indexes[featureId] ?? 0, version: 1 });
  const used: number[] = [];
  driver.request = driver.requestLong = async (featureIndex) => {
    used.push(featureIndex);
    throw new Error("no reply");
  };

  await assert.rejects(client.setLighting({ zone: "Logo", mode: "Static", color: "#ff0000" } as unknown as Parameters<typeof client.setLighting>[0]));

  assert.ok(used.includes(0x0a));
  assert.ok(!used.includes(0x09));
});

test("a save that removes the running DPI stage moves the mouse to the default stage", async () => {
  const plan = { stages: [{ x: 1500, y: 1500, lod: 0 }], defaultIndex: 0 };
  const { client, state } = await g502XPlusMouse();
  state.dpiIndex = 1;
  await client.setProfileDpiStages(plan);
  assert.equal(state.dpiIndex, 0);

  const kept = await g502XPlusMouse();
  kept.state.dpiIndex = 1;
  await kept.client.setProfileDpiStages({ stages: [...plan.stages, ...plan.stages], defaultIndex: 0 });
  assert.equal(kept.state.dpiIndex, 1);

  // Saving the same plan again writes nothing to flash but still moves the mouse.
  state.dpiIndex = 1;
  await client.setProfileDpiStages(plan);
  assert.equal(state.dpiIndex, 0);
});
