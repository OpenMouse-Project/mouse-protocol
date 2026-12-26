import assert from "node:assert/strict";
import test from "node:test";

import { AttackSharkCompxHidClient } from "./compx-hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { SCYROX_HANDSHAKE_KEY, scyroxEncodeHandshake } from "@openmouse/protocol/scyrox";
import {
  LAMZU_ATLANTIS_COMMAND as COMMAND,
  LAMZU_ATLANTIS_FLASH as FLASH,
  lamzuAtlantisDecodeDpiStage3955,
  lamzuAtlantisEncodeDpiStage3955,
  lamzuAtlantisSealField,
} from "@openmouse/protocol/lamzu";

function device(productId: number, productName: string, vendorId = 0x3554): HIDDevice {
  const collection = {
    usagePage: 0xff02,
    usage: 0x0002,
    type: 1,
    children: [],
    inputReports: [{ reportId: 8 }],
    outputReports: [{ reportId: 8 }],
    featureReports: [],
  } as unknown as HIDCollectionInfo;
  return { vendorId, productId, productName, collections: [collection] } as unknown as HIDDevice;
}

class HandshakeClient extends AttackSharkCompxHidClient {
  requestCount = 0;
  lastRequest: { command: number; address: number; payload: readonly number[] } | null = null;

  constructor(device: HIDDevice, private readonly reply: Uint8Array) {
    super(device);
  }

  async identifyForTest(): Promise<void> {
    await this.identify();
  }

  protected override async request(command: number, address = 0, payload: readonly number[] = []): Promise<Uint8Array> {
    this.requestCount += 1;
    this.lastRequest = { command, address, payload };
    return this.reply;
  }
}

test("Attack Shark CompX profile claims its exact wired name and generic receiver", () => {
  const wiredRs3 = device(0xf515, "RS3 Ultra");
  const wiredV2Air = device(0xf515, "V2 Air");
  const receiver = device(0xf517, "ATTACK SHARK Mouse");

  assert.equal(AttackSharkCompxHidClient.isSupported(wiredRs3), true);
  assert.equal(AttackSharkCompxHidClient.isSupported(wiredV2Air), true);
  assert.equal(AttackSharkCompxHidClient.isSupported(receiver), true);
  assert.equal(new AttackSharkCompxHidClient(wiredRs3).displayName(), "Attack Shark RS3 Ultra");
  assert.equal(new AttackSharkCompxHidClient(wiredV2Air).displayName(), "Attack Shark V2 Air");
  assert.equal(new AttackSharkCompxHidClient(receiver).displayName(), "Attack Shark Mouse");
});

test("the registry routes Attack Shark CompX devices to an Attack Shark profile", () => {
  for (const candidate of [device(0xf515, "RS3 Ultra"), device(0xf515, "V2 Air"), device(0xf517, "ATTACK SHARK Mouse")]) {
    const client = createSupportedClient(candidate);
    assert.ok(client instanceof AttackSharkCompxHidClient);
    assert.equal(deviceBrand(client), "Attack Shark");
  }
});

test("shared Scyrox ids stay with Scyrox when its HID name says Scyrox", () => {
  for (const candidate of [device(0xf515, "Scyrox V8S"), device(0xf517, "Scyrox Turbo 8k Dongle")]) {
    assert.equal(AttackSharkCompxHidClient.isSupported(candidate), false);
    assert.ok(createSupportedClient(candidate) instanceof ScyroxHidClient);
  }
});

test("the RS3 Ultra profile uses its advertised DPI ceiling and dual 8K rates", () => {
  const client = new AttackSharkCompxHidClient(device(0xf515, "RS3 Ultra"));
  assert.equal(client.maxDpi(), 52000);
  assert.equal(client.getDpiOptions().at(-1), 52000);
  assert.equal(client.getDpiOptions().includes(42002), true);
  assert.equal(client.getDpiOptions().includes(42003), false);
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);
});

test("the RS3 Ultra rejects upper odd DPI values that the 3955 codec cannot round-trip", async () => {
  const client = new AttackSharkCompxHidClient(device(0xf515, "RS3 Ultra"));
  await assert.rejects(client.setDpiStageValue(0, 42003), /2-DPI steps/);
});

test("the generic Attack Shark receiver does not assume RS3-only DPI or lift-off settings", () => {
  const client = new AttackSharkCompxHidClient(device(0xf517, "ATTACK SHARK Mouse"));
  assert.equal(client.maxDpi(), 50000);
  assert.equal(client.getDpiOptions().at(-1), 50000);
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);
});

test("the receiver handshake identifies the RS3 Ultra and unlocks its exact profile", async () => {
  const client = new HandshakeClient(
    device(0xf517, "ATTACK SHARK Mouse"),
    // request() returns the protocol payload; offsets 4-6 carry CID/MID/type.
    Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x7c, 0x0e, 0x05, 0, 0, 0),
  );

  await client.identifyForTest();

  assert.deepEqual(client.lastRequest, {
    command: 0x01,
    address: 0,
    payload: scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY),
  });
  assert.equal(client.displayName(), "Attack Shark RS3 Ultra");
  assert.equal(client.maxDpi(), 52000);
  assert.equal(client.getDpiOptions().includes(42003), false);
});

test("closing forgets the receiver identity so the next open asks the paired mouse again", async () => {
  const client = new HandshakeClient(
    device(0xf517, "ATTACK SHARK Mouse"),
    Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x7c, 0x0e, 0x05, 0, 0, 0),
  );
  await client.identifyForTest();
  assert.equal(client.displayName(), "Attack Shark RS3 Ultra");

  await client.close();
  assert.equal(client.displayName(), "Attack Shark Mouse");
  await client.identifyForTest();
  assert.equal(client.requestCount, 2);
});

test("an unknown receiver handshake keeps the generic Attack Shark identity", async () => {
  const client = new HandshakeClient(
    device(0xf517, "ATTACK SHARK Mouse"),
    Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x3e, 0x05, 0x05, 0, 0, 0),
  );

  await client.identifyForTest();

  assert.equal(client.displayName(), "Attack Shark Mouse");
  assert.equal(client.maxDpi(), 50000);
});

test("Attack Shark keeps the V8S control implementation under its own identity", () => {
  const client = new AttackSharkCompxHidClient(device(0xf517, "ATTACK SHARK Mouse"));
  assert.ok(client instanceof ScyroxHidClient);
  assert.equal(deviceBrand(client), "Attack Shark");
  assert.equal(client.displayName(), "Attack Shark Mouse");
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);
  assert.equal(client.getDpiOptions().at(-1), 50000);
  assert.equal(client.getDebounceMaxMs(), 15);
  assert.equal(AttackSharkCompxHidClient.prototype.setButtonMapping, ScyroxHidClient.prototype.setButtonMapping);
  assert.equal(AttackSharkCompxHidClient.prototype.setDpiStageColor, ScyroxHidClient.prototype.setDpiStageColor);
  assert.equal(AttackSharkCompxHidClient.prototype.setProfile, ScyroxHidClient.prototype.setProfile);
});

test("the V2 Air wired profile uses its 60,000 DPI ceiling and dual 8K rates", async () => {
  const client = new AttackSharkCompxHidClient(device(0xf515, "V2 Air"));
  assert.equal(client.displayName(), "Attack Shark V2 Air");
  assert.equal(client.maxDpi(), 60000);
  assert.equal(client.getDpiOptions().at(-1), 60000);
  assert.equal(client.getDpiOptions().includes(42002), true);
  assert.equal(client.getDpiOptions().includes(42003), false);
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);
  await assert.rejects(client.setDpiStageValue(0, 42003), /2-DPI steps/);
});

test("the receiver handshake identifies the V2 Air and unlocks its 60,000 DPI profile", async () => {
  const client = new HandshakeClient(
    device(0xf517, "ATTACK SHARK Mouse"),
    // Hardware-verified payload for V2 Air: CID 0x7c, MID 0x13, type 0x05.
    Uint8Array.of(0x18, 0x00, 0xfa, 0x53, 0x7c, 0x13, 0x05, 0, 0, 0),
  );

  await client.identifyForTest();

  assert.equal(client.displayName(), "Attack Shark V2 Air");
  assert.equal(client.maxDpi(), 60000);
  assert.equal(client.getDpiOptions().at(-1), 60000);
  assert.equal(client.getDpiOptions().includes(42003), false);

  await client.close();
  assert.equal(client.displayName(), "Attack Shark Mouse");
});

test("the V2 Air uses flash address 225 for 20K FPS Scan Rate instead of Scyrox's address 8", async () => {
  const wired = new AttackSharkCompxHidClient(device(0xf515, "V2 Air")) as unknown as {
    turboModeAddress(): number | null;
    supportsLongDistanceCommand(): boolean;
    supportsSensorPerformanceMode(): boolean;
    linksTurboToPerformanceMode(): boolean;
    requiresPerformanceModeForTurbo(): boolean;
  };
  assert.equal(wired.turboModeAddress(), 225);
  assert.equal(wired.supportsLongDistanceCommand(), true);
  assert.equal(wired.supportsSensorPerformanceMode(), true);
  assert.equal(wired.linksTurboToPerformanceMode(), false);
  assert.equal(wired.requiresPerformanceModeForTurbo(), false);

  const rs3 = new AttackSharkCompxHidClient(device(0xf515, "RS3 Ultra")) as unknown as {
    turboModeAddress(): number | null;
    supportsLongDistanceCommand(): boolean;
    supportsSensorPerformanceMode(): boolean;
    linksTurboToPerformanceMode(): boolean;
    requiresPerformanceModeForTurbo(): boolean;
  };
  assert.equal(rs3.turboModeAddress(), 8);
  assert.equal(rs3.supportsLongDistanceCommand(), false);
  assert.equal(rs3.supportsSensorPerformanceMode(), false);
  assert.equal(rs3.linksTurboToPerformanceMode(), true);
  assert.equal(rs3.requiresPerformanceModeForTurbo(), true);
});

test("the V2 Air rejects manual Corded selection for sensor performance mode", async () => {
  const client = new AttackSharkCompxHidClient(device(0xf515, "V2 Air"));
  await assert.rejects(client.setSensorMode("Ultra"), /Corded mode is automatic/);
});

test("the V2 Air encodes and decodes independent X/Y DPI axes across 3955 bands", () => {
  const record = Uint8Array.from(lamzuAtlantisEncodeDpiStage3955(1600, 48000));
  assert.deepEqual(lamzuAtlantisDecodeDpiStage3955(record), { x: 1600, y: 48000 });

  const high = Uint8Array.from(lamzuAtlantisEncodeDpiStage3955(50000, 60000));
  assert.deepEqual(lamzuAtlantisDecodeDpiStage3955(high), { x: 50000, y: 60000 });
});

class MockV2AirClient extends AttackSharkCompxHidClient {
  writes: Array<{ address: number; data: number[] }> = [];
  requests: Array<{ command: number; address: number; payload: number[] }> = [];
  failNextReadRaw = false;
  failIdentify = false;
  pollingRateByte = 0x04; // 1000 Hz
  flash = new Map<number, number>();
  receiverLeds = [0, 0, 0];

  constructor(dev: HIDDevice, private readonly midReply = Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x7c, 0x13, 0x05, 0, 0, 0)) {
    super(dev);
  }

  async identifyForTest(): Promise<void> {
    await this.identify();
  }

  protected override async request(command: number, address = 0, payload: readonly number[] = []): Promise<Uint8Array> {
    this.requests.push({ command, address, payload: [...payload] });
    if (command === 0x01 && this.failIdentify) {
      throw new Error("device asleep");
    }
    if (command === 0x01) return this.midReply;
    if (command === 0x2c) this.receiverLeds = payload.slice(0, 3);
    if (command === 0x2d) return Uint8Array.from([...this.receiverLeds, 0, 0, 0, 0, 0, 0, 0]);
    return new Uint8Array(10);
  }

  protected override async readField(address: number, length: number): Promise<Uint8Array> {
    if (address === 0 && length === 1) return Uint8Array.of(this.pollingRateByte);
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) out[i] = this.flash.get(address + i) ?? 0;
    return out;
  }

  protected override async readRaw(address: number, length: number): Promise<Uint8Array> {
    if (this.failNextReadRaw) {
      this.failNextReadRaw = false;
      throw new Error("verification read timeout");
    }
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) out[i] = this.flash.get(address + i) ?? 0;
    return out;
  }

  protected override async write(address: number, data: readonly number[]): Promise<void> {
    this.writes.push({ address, data: [...data] });
    data.forEach((byte, offset) => this.flash.set(address + offset, byte));
  }

  protected override async writeByte(address: number, value: number): Promise<number> {
    this.writes.push({ address, data: [value] });
    lamzuAtlantisSealField([value]).forEach((byte, offset) => this.flash.set(address + offset, byte));
    return value;
  }

  setCachedStatusForTest(status: Record<string, unknown>, stagesY: number[]): void {
    (this as unknown as { lastStatus: unknown; stagesY: number[] }).lastStatus = status;
    (this as unknown as { stagesY: number[] }).stagesY = stagesY;
  }

  getCachedStateForTest(): { lastStatus: Record<string, unknown> | null; stagesY: number[]; longRangeState: boolean | undefined } {
    const internal = this as unknown as {
      lastStatus: Record<string, unknown> | null;
      stagesY: number[];
      longRangeState: boolean | undefined;
    };
    return {
      lastStatus: internal.lastStatus,
      stagesY: internal.stagesY,
      longRangeState: internal.longRangeState,
    };
  }
}

test("an unidentified V2 Air receiver identifies before setTurboMode writes flash 225 and never falls back to flash 8", async () => {
  const unresolved = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  unresolved.failIdentify = true;
  assert.equal((unresolved as unknown as { turboModeAddress(): number | null }).turboModeAddress(), null);
  await assert.rejects(unresolved.setTurboMode(false), /does not expose a turbo frame-rate mode/);
  assert.equal(unresolved.writes.length, 0);

  const receiver = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  const confirmed = await receiver.setTurboMode(false);
  assert.equal(confirmed, false);
  assert.equal(receiver.requests.some((entry) => entry.command === 0x01), true);
  assert.deepEqual(receiver.writes, [{ address: 225, data: [0] }]);
});

test("a DPI write that identifies the receiver clears cached generic status", async () => {
  const fakeDevice = Object.assign(device(0xf517, "ATTACK SHARK Mouse"), {
    opened: false,
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as HIDDevice;
  const client = new MockV2AirClient(fakeDevice);
  client.failIdentify = true;
  const generic = await client.readStatus();
  assert.equal(generic.name, "Attack Shark Mouse");
  assert.notEqual(client.getCachedStateForTest().lastStatus, null);

  client.failIdentify = false;
  (client as unknown as { nextAttackSharkIdentifyAt: number }).nextAttackSharkIdentifyAt = 0;
  assert.equal(await client.setTurboMode(false), false);
  assert.equal(client.displayName(), "Attack Shark V2 Air");
  assert.equal(client.getCachedStateForTest().lastStatus, null);

  const focused = await client.readStatus(true);
  assert.equal(focused.name, "Attack Shark V2 Air");
  assert.equal(focused.ui?.dpiStageEditor?.maxDpi, 60000);
});

test("a live read survives an identification that keeps the display name", async () => {
  const fakeDevice = Object.assign(device(0xf517, "ATTACK SHARK V2 Air"), {
    opened: false,
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as HIDDevice;
  const client = new MockV2AirClient(fakeDevice);
  client.failIdentify = true;
  await client.readStatus();
  client.failIdentify = false;
  (client as unknown as { nextAttackSharkIdentifyAt: number }).nextAttackSharkIdentifyAt = 0;
  assert.equal((await client.readStatus(true)).name, "Attack Shark V2 Air");
});

test("V2 Air rejects manual sensor mode changes when locked on wired or >= 2000 Hz wireless", async () => {
  const wired = new MockV2AirClient(device(0xf515, "V2 Air"));
  await assert.rejects(wired.setSensorMode("Eco"), /locked to Corded over a wired connection/);
  assert.equal(wired.writes.length, 0);

  const wireless2k = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  wireless2k.pollingRateByte = 0x10; // 2000 Hz
  await assert.rejects(wireless2k.setSensorMode("Eco"), /locked to Corded at 2,000 Hz or higher/);
  assert.equal(wireless2k.writes.length, 0);

  const wireless1k = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  wireless1k.pollingRateByte = 0x01; // 1000 Hz
  assert.equal(await wireless1k.setSensorMode("Eco"), "Eco");
  assert.deepEqual(wireless1k.writes, [{ address: 185, data: [0] }]);
});

test("a receiver stage-count change identifies the mouse before validating or writing", async () => {
  const unresolved = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  unresolved.failIdentify = true;
  await assert.rejects(unresolved.setDpiStageCount(5), /did not identify itself/);
  assert.equal(unresolved.writes.length, 0);

  unresolved.failIdentify = false;
  (unresolved as unknown as { nextAttackSharkIdentifyAt: number }).nextAttackSharkIdentifyAt = 0;
  assert.equal(await unresolved.setDpiStageCount(5), 5);
  assert.deepEqual(unresolved.writes, [{ address: FLASH.dpiStageCount, data: [5] }]);
});

test("scalar DPI writes update dpiStagesY and verification failure invalidates cached stages", async () => {
  const client = new MockV2AirClient(device(0xf515, "V2 Air"));
  client.setCachedStatusForTest(
    { activeDpiStage: 0, dpi: 1600, dpiY: 2400, dpiStages: [1600, 3200], dpiStagesY: [2400, 3200] },
    [2400, 3200],
  );

  await client.setDpiStageValue(0, 800);
  const afterScalar = client.getCachedStateForTest();
  assert.deepEqual(afterScalar.lastStatus?.dpiStages, [800, 3200]);
  assert.deepEqual(afterScalar.lastStatus?.dpiStagesY, [800, 3200]);
  assert.deepEqual(afterScalar.stagesY, [800, 3200]);

  client.failNextReadRaw = true;
  await assert.rejects(client.setDpiStageAxes!(0, 1200, 2400), /verification read timeout/);
  const afterFail = client.getCachedStateForTest();
  assert.equal(afterFail.lastStatus, null);
  assert.deepEqual(afterFail.stagesY, []);
});

test("closing the V2 Air client clears cached longRangeState", async () => {
  const client = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  await client.setLongRangeMode(true);
  assert.equal(client.getCachedStateForTest().longRangeState, true);

  await client.close();
  assert.equal(client.getCachedStateForTest().longRangeState, undefined);
});

test("a V2 Air identification whose resolved model stays the same keeps confirmed long-range state", async () => {
  const client = new MockV2AirClient(device(0xf517, "ATTACK SHARK V2 Air"));
  await client.setLongRangeMode(true);
  assert.equal(client.getCachedStateForTest().longRangeState, true);

  await client.identifyForTest();
  assert.equal(client.getCachedStateForTest().longRangeState, true);
});

test("V2 Air reads and writes 3-LED wireless receiver modes via commands 0x2d and 0x2c", async () => {
  const wired = new MockV2AirClient(device(0xf515, "V2 Air"));
  await assert.rejects(wired.setReceiverLedModes([1, 2, 3]), /does not expose wireless receiver LED modes/);

  const receiver = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  await receiver.identifyForTest();
  receiver.setCachedStatusForTest({ receiverLedModes: [1, 2, 3] }, []);
  const saved = await receiver.setReceiverLedModes([0, 2, 3]);
  assert.deepEqual(saved, [0, 2, 3]);
  assert.deepEqual(receiver.getCachedStateForTest().lastStatus?.receiverLedModes, [0, 2, 3]);
  assert.deepEqual(receiver.requests.find((entry) => entry.command === 0x2c), {
    command: 0x2c,
    address: 0,
    payload: [0, 2, 3, 0, 0, 0, 0, 0, 0, 0],
  });

  await assert.rejects(receiver.setReceiverLedModes([0, 4, 1]), /three integers from 0 to 3/);
});

test("V2 Air reads and writes DPI Lighting Effect (Off/Always On/Breathing, brightness, speed)", async () => {
  const client = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  const saved = await client.setDpiLighting(1, 6, 4);
  assert.deepEqual(saved, { mode: 1, brightness: 6, speed: 4 });
  assert.deepEqual(client.writes, [
    { address: 0x4c, data: [1] },
    { address: 0x4e, data: [0x96] },
    { address: 0x50, data: [4] },
    { address: 0x52, data: [1] },
  ]);

  client.writes.length = 0;
  const disabled = await client.setDpiLighting(0, 5, 3);
  assert.deepEqual(client.writes, [{ address: 0x52, data: [0] }]);
  assert.deepEqual(disabled, { mode: 0, brightness: 6, speed: 4 });
});

test("V2 Air invalidates cached status on DPI lighting mismatch and receiver LED write failure", async () => {
  const client = new MockV2AirClient(device(0xf517, "ATTACK SHARK Mouse"));
  client.setCachedStatusForTest({ dpiLedMode: 1, dpiLedBrightness: 6, dpiLedSpeed: 4, receiverLedModes: [1, 2, 3] }, []);

  // Simulate writeByte mismatch on 0x52
  const origWriteByte = (client as unknown as { writeByte(a: number, v: number): Promise<number> }).writeByte;
  (client as unknown as { writeByte(a: number, v: number): Promise<number> }).writeByte = async (a, v) => (a === 0x52 ? 1 : v);
  await assert.rejects(client.setDpiLighting(0, 5, 3), /kept DPI LED enable at 1/);
  assert.equal(client.getCachedStateForTest().lastStatus, null);
  (client as unknown as { writeByte(a: number, v: number): Promise<number> }).writeByte = origWriteByte;

  // Snapshot modes at call time even if caller mutates input array before transaction runs
  const mutable: [number, number, number] = [1, 2, 3];
  const pending = client.setReceiverLedModes(mutable);
  mutable[0] = 99;
  assert.deepEqual(await pending, [1, 2, 3]);
});

class FakeV2Air extends EventTarget {
  readonly vendorId = 0x3554;
  readonly collections: HIDCollectionInfo[];
  opened = false;
  flash = new Uint8Array(FLASH.sensor3955DpiValues + 64);
  leds = [1, 2, 3];
  ledsStuck = false;
  ledsSilent = false;
  staleLedReads = 0;
  onLedQuery: (() => void) | null = null;
  commands: number[] = [];

  constructor(readonly productId = 0xf517, readonly productName = "ATTACK SHARK Mouse") {
    super();
    this.collections = [...device(productId, productName).collections];
    const fields: Array<[number, number]> = [
      [FLASH.reportRate, 1], [FLASH.dpiStageCount, 1], [FLASH.currentDpi, 0], [FLASH.liftOffDistance, 1],
      [FLASH.debounceTime, 4], [FLASH.sleepTime, 6], [FLASH.motionSync, 1], [FLASH.angleSnapping, 0],
      [FLASH.rippleControl, 0], [FLASH.performanceState, 0], [FLASH.highPerformance, 1],
      [0x4c, 2], [0x4e, 60], [0x50, 4], [0x52, 1],
    ];
    for (const [address, value] of fields) this.flash.set(lamzuAtlantisSealField([value]), address);
    this.flash.set(lamzuAtlantisSealField([255, 0, 0]), FLASH.dpiStageColors);
    this.flash.set(lamzuAtlantisEncodeDpiStage3955(1600), FLASH.sensor3955DpiValues);
  }

  async open(): Promise<void> { this.opened = true; }
  async close(): Promise<void> { this.opened = false; }

  async sendReport(_reportId: number, data: BufferSource): Promise<void> {
    const body = new Uint8Array(data as ArrayBuffer);
    const command = body[0]!;
    const address = (body[2]! << 8) | body[3]!;
    this.commands.push(command);
    if (command === 0x2d) this.onLedQuery?.();
    if (command === 0x2d && this.ledsSilent) return;
    const reply = new Uint8Array(16);
    reply.set(body.subarray(0, 5));
    if (command === COMMAND.readFlashData) reply.set(this.flash.subarray(address, address + body[4]!), 5);
    else if (command === COMMAND.writeFlashData) this.flash.set(body.subarray(5, 5 + body[4]!), address);
    else if (command === 0x01) reply.set([0x59, 0x7e, 0x47, 0x68, 0x7c, 0x13, 0x05], 5);
    else if (command === COMMAND.batteryLevel) reply.set([60, 0, 0x0f, 0x61], 5);
    else if (command === COMMAND.readVersionId) reply.set([5, 0x22], 5);
    else if (command === 0x2c && !this.ledsStuck) this.leds = [...body.subarray(5, 8)];
    else if (command === 0x2d) reply.set(this.staleLedReads-- > 0 ? [1, 2, 3] : [...this.leds], 5);
    reply[15] = (0x55 - reply.reduce((sum, byte) => sum + byte, 8)) & 0xff;
    queueMicrotask(() => this.dispatchEvent(
      Object.assign(new Event("inputreport"), { reportId: 8, data: new DataView(reply.buffer) }),
    ));
  }
}

const clientFor = (fake: FakeV2Air) => new AttackSharkCompxHidClient(fake as unknown as HIDDevice);

test("V2 Air status reports the stored DPI lighting and receiver LED modes", async () => {
  const status = await clientFor(new FakeV2Air()).readStatus();
  assert.equal(status.name, "Attack Shark V2 Air");
  assert.equal(status.dpi, 1600);
  assert.deepEqual(
    [status.dpiLedMode, status.dpiLedBrightness, status.dpiLedSpeed, status.receiverLedModes],
    [2, 3, 4, [1, 2, 3]],
  );
  assert.deepEqual(status.ui?.dpiLighting?.modes, [0, 1, 2]);

  const wired = await clientFor(new FakeV2Air(0xf515, "V2 Air")).readStatus();
  assert.equal(wired.dpiLedBrightness, 3);
  assert.equal("receiverLedModes" in wired, false);
});

test("V2 Air brightness levels use the bytes of Attack Shark's web tool", async () => {
  const fake = new FakeV2Air();
  const client = clientFor(fake);
  const bytes = [16, 30, 60, 90, 128, 150, 180, 210, 230, 255];
  for (const [index, byte] of bytes.entries()) {
    await client.setDpiLighting(1, index + 1, 3);
    assert.deepEqual([...fake.flash.subarray(0x4e, 0x50)], lamzuAtlantisSealField([byte]));
    assert.equal((await client.readStatus()).dpiLedBrightness, index + 1);
  }
});

test("V2 Air status survives unsealed DPI lighting fields and leaves the control out", async () => {
  const fake = new FakeV2Air();
  fake.flash.fill(0xff, 0x4c, 0x54);
  const status = await clientFor(fake).readStatus();
  assert.equal(status.dpi, 1600);
  assert.equal(status.dpiLedMode, undefined);
  assert.equal(status.ui?.dpiLighting, undefined);
});

test("V2 Air switches the DPI lighting off and reports what the mouse still holds", async () => {
  const fake = new FakeV2Air();
  const client = clientFor(fake);
  await client.readStatus();
  assert.deepEqual(await client.setDpiLighting(0, 10, 1), { mode: 0, brightness: 3, speed: 4 });
  const live = await client.readStatus(true);
  assert.deepEqual([live.dpiLedMode, live.dpiLedBrightness, live.dpiLedSpeed], [0, 3, 4]);
});

test("V2 Air rejects receiver LED modes the receiver did not keep", async () => {
  const fake = new FakeV2Air();
  const client = clientFor(fake);
  await client.readStatus();
  assert.deepEqual(await client.setReceiverLedModes([3, 0, 1]), [3, 0, 1]);
  assert.deepEqual(fake.leds, [3, 0, 1]);
  fake.ledsStuck = true;
  await assert.rejects(client.setReceiverLedModes([0, 0, 0]), /kept LED modes 3, 0, 1 instead of 0, 0, 0/);
  assert.deepEqual((await client.readStatus(true)).receiverLedModes, [3, 0, 1]);
});

test("a receiver that never answers the LED query is not asked again on every poll", async () => {
  const fake = new FakeV2Air();
  fake.ledsSilent = true;
  const client = clientFor(fake);
  assert.equal("receiverLedModes" in await client.readStatus(), false);
  const asked = fake.commands.filter((command) => command === 0x2d).length;
  await client.readStatus(true);
  await client.readStatus(true);
  assert.equal(fake.commands.filter((command) => command === 0x2d).length, asked);

  await client.close();
  fake.ledsSilent = false;
  assert.deepEqual((await client.readStatus()).receiverLedModes, [1, 2, 3]);
});

test("a receiver that applies new LED modes a moment later is still confirmed", async () => {
  const fake = new FakeV2Air();
  const client = clientFor(fake);
  await client.readStatus();
  fake.staleLedReads = 2;
  assert.deepEqual(await client.setReceiverLedModes([0, 0, 1]), [0, 0, 1]);
});

test("a confirmed LED write ends the pause after an unanswered LED query", async () => {
  const fake = new FakeV2Air();
  fake.ledsSilent = true;
  const client = clientFor(fake);
  await client.readStatus();
  fake.ledsSilent = false;
  await client.setReceiverLedModes([3, 3, 3]);
  assert.deepEqual((await client.readStatus()).receiverLedModes, [3, 3, 3]);
});

test("closing during an LED query does not pause the query after reopening", async () => {
  const fake = new FakeV2Air();
  fake.ledsSilent = true;
  const client = clientFor(fake);
  const queried = new Promise<void>((resolve) => { fake.onLedQuery = resolve; });
  const reading = client.readStatus();
  await queried;
  await client.close();
  await assert.rejects(reading, /connection to the mouse was closed/);
  fake.ledsSilent = false;
  assert.deepEqual((await client.readStatus()).receiverLedModes, [1, 2, 3]);
});
