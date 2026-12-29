import assert from "node:assert/strict";
import test from "node:test";

import { EweadnCompxHidClient } from "./compx-hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { SCYROX_HANDSHAKE_KEY, scyroxEncodeHandshake } from "@openmouse/protocol/scyrox";
import {
  LAMZU_ATLANTIS_COMMAND as COMMAND,
  LAMZU_ATLANTIS_FLASH as FLASH,
  lamzuAtlantisEncodeDpiStage,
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

class HandshakeClient extends EweadnCompxHidClient {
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

/**
 * A Z7 behind the "EWEADN 8K" dongle, modelled on the 2026-12-26 capture:
 * six sealed legacy DPI records at flash 12, six sealed stage colours at 44,
 * and the 3955 records at 6912 left blank (0xff) exactly as the mouse stores
 * them. Reading the stages through the V8S 3955 layout is what broke the
 * first live connection on "corrupt DPI stage from address 6912", so this
 * fake is the regression test for that fix.
 */
class FakeZ7 extends EventTarget {
  readonly vendorId = 0x3554;
  readonly productId = 0xf517;
  readonly productName = "EWEADN 8K";
  readonly collections: HIDCollectionInfo[];
  readonly flash: Uint8Array;
  readonly writes: number[] = [];
  readonly commands: number[] = [];
  private droppedHandshakes: number;
  private readonly identities: Array<readonly [number, number, number]>;

  constructor(droppedHandshakes = 0, identities: Array<readonly [number, number, number]> = []) {
    super();
    this.droppedHandshakes = droppedHandshakes;
    this.identities = [...identities];
    const collection = {
      usagePage: 0xff02,
      usage: 0x0002,
      type: 1,
      children: [],
      inputReports: [{ reportId: 8 }],
      outputReports: [{ reportId: 8 }],
      featureReports: [],
    } as unknown as HIDCollectionInfo;
    this.collections = [collection];
    // Blank CompX flash reads back as 0xff, including the unused 3955 region.
    this.flash = new Uint8Array(FLASH.sensor3955DpiValues + 64).fill(0xff);
    const fields: Array<[number, number]> = [
      [FLASH.reportRate, 1],
      [FLASH.dpiStageCount, 6],
      [FLASH.currentDpi, 2],
      [FLASH.liftOffDistance, 3],
      [FLASH.debounceTime, 1],
      [FLASH.motionSync, 1],
      [FLASH.sleepTime, 3],
      [FLASH.angleSnapping, 1],
      [FLASH.rippleControl, 1],
      [FLASH.performanceState, 1],
      [FLASH.angleTune, 0],
      [FLASH.angleTuneState, 0],
    ];
    for (const [address, value] of fields) this.flash.set(lamzuAtlantisSealField([value]), address);
    [400, 800, 1600, 3200, 6400, 30000].forEach((dpi, stage) => {
      this.flash.set(lamzuAtlantisEncodeDpiStage(dpi), FLASH.dpiValues + stage * 4);
    });
    const stageColors = [
      [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [0, 255, 255], [255, 0, 255],
    ];
    stageColors.forEach((rgb, stage) => {
      this.flash.set(lamzuAtlantisSealField(rgb), FLASH.dpiStageColors + stage * 4);
    });
  }

  async open(): Promise<void> {}
  async close(): Promise<void> {}

  async sendReport(_reportId: number, data: BufferSource): Promise<void> {
    const body = new Uint8Array(data as ArrayBuffer);
    const command = body[0]!;
    const address = (body[2]! << 8) | body[3]!;
    this.commands.push(command);
    // A waking wireless mouse stays silent past the first reports, exactly as
    // the live dongle did before the capture landed its handshake.
    if (command === 0x01 && this.droppedHandshakes > 0) {
      this.droppedHandshakes -= 1;
      return;
    }
    const reply = new Uint8Array(16);
    reply.set(body.subarray(0, 5));
    if (command === COMMAND.readFlashData) reply.set(this.flash.subarray(address, address + body[4]!), 5);
    else if (command === COMMAND.writeFlashData) {
      this.writes.push(address);
      // CompX firmware stores a field only when its payload seals to 0x55; an
      // unsealed write is ignored, so the driver's read-back fails just like
      // the 2026-12-26 hardware sweep showed a bad field failing.
      const len = body[4]!;
      const values = body.subarray(5, 5 + len);
      // The payload arrives sealed; storing value and checksum together is
      // what keeps the field intact for the driver's read-back.
      let sum = 0;
      for (const byte of values) sum = (sum + byte) & 0xff;
      if (sum === 0x55) this.flash.set(values, address);
    } else if (command === 0x01) {
      const identity = this.identities.shift() ?? [0x29, 0x08, 0x05];
      reply.set([0x59, 0x7e, 0x47, 0x68, ...identity, 0, 0, 0], 5);
    }
    else if (command === COMMAND.batteryLevel) reply.set([55, 0, 0x0f, 0x61], 5);
    else if (command === COMMAND.readVersionId) reply.set([3, 1], 5);
    reply[15] = (0x55 - reply.reduce((sum, byte) => sum + byte, 8)) & 0xff;
    queueMicrotask(() => this.dispatchEvent(
      Object.assign(new Event("inputreport"), { reportId: 8, data: new DataView(reply.buffer) }),
    ));
  }
}

test("the EWEADN profile claims its wired name and the generic 8K receiver", () => {
  const wiredZ7 = device(0xf515, "EWEADN Z7");
  const receiver = device(0xf517, "EWEADN 8K");

  assert.equal(EweadnCompxHidClient.isSupported(wiredZ7), true);
  assert.equal(EweadnCompxHidClient.isSupported(receiver), true);
  assert.equal(new EweadnCompxHidClient(wiredZ7).displayName(), "EWEADN Z7");
  assert.equal(new EweadnCompxHidClient(receiver).displayName(), "EWEADN Mouse");
});

test("foreign CompX names and other vendors stay out of the EWEADN profile", () => {
  for (const candidate of [
    device(0xf515, "Scyrox V8S"),
    device(0xf517, "Scyrox Turbo 8k Dongle"),
    device(0xf515, "RS3 Ultra"),
    device(0xf517, "ATTACK SHARK Mouse"),
    device(0xf517, "EWEADN 8K", 0x1234),
  ]) {
    assert.equal(EweadnCompxHidClient.isSupported(candidate), false);
  }
});

test("the registry routes EWEADN CompX devices to an EWEADN profile", () => {
  for (const candidate of [device(0xf515, "EWEADN Z7"), device(0xf517, "EWEADN 8K")]) {
    const client = createSupportedClient(candidate);
    assert.ok(client instanceof EweadnCompxHidClient);
    assert.equal(deviceBrand(client), "EWEADN");
  }
});

test("shared Scyrox ids stay with Scyrox when its HID name says Scyrox", () => {
  for (const candidate of [device(0xf515, "Scyrox V8S"), device(0xf517, "Scyrox Turbo 8k Dongle")]) {
    assert.equal(EweadnCompxHidClient.isSupported(candidate), false);
    assert.ok(createSupportedClient(candidate) instanceof ScyroxHidClient);
  }
});

test("Scyrox steps aside when the shared ids carry a foreign CompX name", () => {
  assert.equal(ScyroxHidClient.isSupported(device(0xf517, "EWEADN 8K")), false);
  assert.equal(ScyroxHidClient.isSupported(device(0xf517, "ATTACK SHARK Mouse")), false);
  assert.equal(ScyroxHidClient.isSupported(device(0xf517, "Scyrox Turbo 8k Dongle")), true);
  assert.equal(ScyroxHidClient.isSupported(device(0xf517, "")), true);
});

test("an EWEADN name on the Scyrox V8 ids stays with Scyrox", () => {
  for (const productId of [0xf5f6, 0xf5f7]) {
    const candidate = device(productId, "EWEADN 8K");
    assert.equal(EweadnCompxHidClient.isSupported(candidate), false);
    const client = createSupportedClient(candidate);
    assert.ok(client instanceof ScyroxHidClient);
    assert.equal(deviceBrand(client), "Scyrox");
  }
});

test("before identification the receiver keeps the generic V8S control profile", () => {
  const client = new EweadnCompxHidClient(device(0xf517, "EWEADN 8K"));
  assert.ok(client instanceof ScyroxHidClient);
  assert.equal(deviceBrand(client), "EWEADN");
  // No handshake yet, so no model spec: the catalog fallback stays in charge.
  assert.equal(client.maxDpi(), 50000);
  assert.equal(client.getDpiOptions().at(-1), 50000);
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);
  assert.equal(client.getDebounceMaxMs(), 15);
  assert.equal(EweadnCompxHidClient.prototype.setButtonMapping, ScyroxHidClient.prototype.setButtonMapping);
});

test("the receiver handshake identifies the Z7 and unlocks its exact profile", async () => {
  const client = new HandshakeClient(
    device(0xf517, "EWEADN 8K"),
    // request() returns the protocol payload; offsets 4-6 carry CID/MID/type.
    Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x29, 0x08, 0x05, 0, 0, 0),
  );

  await client.identifyForTest();

  assert.deepEqual(client.lastRequest, {
    command: 0x01,
    address: 0,
    payload: scyroxEncodeHandshake(SCYROX_HANDSHAKE_KEY),
  });
  assert.equal(client.displayName(), "EWEADN Z7");
  // The Z7 spec replaces the V8S guesses with the captured limits.
  assert.equal(client.maxDpi(), 30000);
  assert.equal(client.getDpiOptions().at(-1), 30000);
});

test("the identified Z7 reads its six stored stages from the legacy region", async () => {
  const client = new EweadnCompxHidClient(new FakeZ7() as unknown as HIDDevice);
  const status = await client.readStatus();

  assert.equal(status.name, "EWEADN Z7");
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 1600);
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 30000]);
  assert.deepEqual(
    status.dpiStageColors,
    ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff"],
  );
  assert.equal(status.ui?.dpiStageEditor?.maxStages, 6);
  assert.equal(status.ui?.dpiStageEditor?.maxDpi, 30000);
});

test("a dongle silent while the mouse wakes still identifies the Z7", async () => {
  // The live capture needed several handshake tries before the waking mouse
  // answered; with the shared 3-attempt window the read would fall back to
  // the generic V8S layout and die on "corrupt DPI stage from address 6912".
  const client = new EweadnCompxHidClient(new FakeZ7(5) as unknown as HIDDevice);
  const status = await client.readStatus();

  assert.equal(status.name, "EWEADN Z7");
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 30000]);
});

test("a handshake that never answers still reads the legacy stages instead of dying", async () => {
  // All six attempts dropped: the identity stays unresolved and the flash
  // read must fall back to the Z7 legacy layout. The generic V8S catalog
  // would read the blank 3955 region and fail the whole status read even
  // though the mouse answers every other command, exactly like the live
  // dongle when the mouse sleeps through the handshake window.
  const client = new EweadnCompxHidClient(new FakeZ7(6) as unknown as HIDDevice);
  const status = await client.readStatus();

  assert.deepEqual(status.dpiStages, [400, 800, 1600, 3200, 6400, 30000]);
});

test("a wired EWEADN enumeration without a model token settles through the handshake", async () => {
  const named = new EweadnCompxHidClient(device(0xf515, "EWEADN Z7"));
  assert.equal(named.displayName(), "EWEADN Z7");

  const client = new HandshakeClient(
    device(0xf515, "EWEADN Mouse"),
    Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x29, 0x08, 0x05, 0, 0, 0),
  );
  await client.identifyForTest();
  assert.equal(client.requestCount, 1);
  assert.equal(client.displayName(), "EWEADN Z7");
});

test("closing forgets the receiver identity so the next open asks the paired mouse again", async () => {
  const client = new HandshakeClient(
    device(0xf517, "EWEADN 8K"),
    Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x29, 0x08, 0x05, 0, 0, 0),
  );
  await client.identifyForTest();
  assert.equal(client.displayName(), "EWEADN Z7");

  await client.close();
  assert.equal(client.displayName(), "EWEADN Mouse");
  await client.identifyForTest();
  assert.equal(client.requestCount, 2);
});

test("the identified Z7 stores every write the 2026-12-26 hardware sweep verified", async () => {
  const fake = new FakeZ7();
  const client = new EweadnCompxHidClient(fake as unknown as HIDDevice);
  await client.readStatus();

  // The sweep wrote each field on the live mouse and the read-back matched.
  assert.equal(await client.setPollingRate(4000), 4000);
  assert.equal(fake.flash[FLASH.reportRate], 0x20);

  assert.equal(await client.setDebounceTime(4), 4);
  assert.equal(fake.flash[FLASH.debounceTime], 4);

  // The V8S profile mirrors the sleep timer into the performance timer.
  assert.equal(await client.setSleepTimeout(40), 40);
  assert.equal(fake.flash[FLASH.sleepTime], 4);
  assert.equal(fake.flash[FLASH.performanceTime], 4);

  assert.equal(await client.setMotionSync(false), false);
  assert.equal(fake.flash[FLASH.motionSync], 0);
  assert.equal(await client.setAngleSnapping(false), false);
  assert.equal(fake.flash[FLASH.angleSnapping], 0);
  assert.equal(await client.setRippleControl(false), false);
  assert.equal(fake.flash[FLASH.rippleControl], 0);

  // Angle tuning switches its state byte on, then stores the degrees.
  assert.equal(await client.setAngleTuning(2), 2);
  assert.equal(fake.flash[FLASH.angleTuneState], 1);

  // Legacy 4-byte stage records and the sealed colour records.
  assert.equal(await client.setDpiStageValue(0, 800), 800);
  assert.deepEqual(
    [...fake.flash.subarray(FLASH.dpiValues, FLASH.dpiValues + 4)],
    [0x0f, 0x0f, 0x00, 0x37],
  );
  assert.equal(await client.setDpiStageColor(1, "#123456"), "#123456");
  assert.deepEqual(
    [...fake.flash.subarray(FLASH.dpiStageColors + 4, FLASH.dpiStageColors + 7)],
    [0x12, 0x34, 0x56],
  );

  assert.equal(await client.setActiveDpiStage(0), 0);
  assert.equal(fake.flash[FLASH.currentDpi], 0);
});

test("an unknown MID or a foreign CID keeps the generic EWEADN identity", async () => {
  const unknownMid = new HandshakeClient(
    device(0xf517, "EWEADN 8K"),
    Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x29, 0x09, 0x05, 0, 0, 0),
  );
  await unknownMid.identifyForTest();
  assert.equal(unknownMid.displayName(), "EWEADN Mouse");
  assert.equal(unknownMid.maxDpi(), 50000);

  const foreignCid = new HandshakeClient(
    device(0xf517, "EWEADN 8K"),
    Uint8Array.of(0x59, 0x7e, 0x47, 0x68, 0x3e, 0x05, 0x05, 0, 0, 0),
  );
  await foreignCid.identifyForTest();
  assert.equal(foreignCid.displayName(), "EWEADN Mouse");
});

const dpiWrites: Array<[string, (client: EweadnCompxHidClient) => Promise<unknown>]> = [
  ["setDpi", (client) => client.setDpi(1000)],
  ["setDpiStageValue", (client) => client.setDpiStageValue(5, 1000)],
  ["setDpiStageCount", (client) => client.setDpiStageCount(6)],
  ["setDpiStageColor", (client) => client.setDpiStageColor(5, "#123456")],
];

test("a client that never read a status identifies the Z7 before every DPI write", async () => {
  const expected: Record<string, [number, number[]]> = {
    setDpi: [FLASH.dpiValues + 2 * 4, lamzuAtlantisEncodeDpiStage(1000)],
    setDpiStageValue: [FLASH.dpiValues + 5 * 4, lamzuAtlantisEncodeDpiStage(1000)],
    setDpiStageCount: [FLASH.dpiStageCount, lamzuAtlantisSealField([6])],
    setDpiStageColor: [FLASH.dpiStageColors + 5 * 4, lamzuAtlantisSealField([0x12, 0x34, 0x56])],
  };
  for (const [name, write] of dpiWrites) {
    const fake = new FakeZ7();
    fake.flash.set(lamzuAtlantisSealField([5]), FLASH.dpiStageCount);
    await write(new EweadnCompxHidClient(fake as unknown as HIDDevice));
    const [address, bytes] = expected[name]!;
    assert.deepEqual(fake.writes, [address], name);
    assert.deepEqual([...fake.flash.subarray(address, address + bytes.length)], [...bytes], name);
  }
});

test("a client that never read a status refuses DPI writes without a known model", async () => {
  const cases: Array<[() => FakeZ7, RegExp]> = [
    [() => new FakeZ7(0, [[0x29, 0x09, 0x05]]), /does not recognise this mouse, so nothing was changed/],
    [() => new FakeZ7(0, [[0x3e, 0x05, 0x05]]), /does not recognise this mouse, so nothing was changed/],
    [() => new FakeZ7(0, [[0, 0, 0]]), /did not identify itself, so nothing was changed/],
    [() => new FakeZ7(6), /did not identify itself, so nothing was changed/],
  ];
  for (const [create, message] of cases) {
    for (const [name, write] of dpiWrites) {
      const fake = create();
      const before = [...fake.flash];
      await assert.rejects(write(new EweadnCompxHidClient(fake as unknown as HIDDevice)), message, name);
      assert.deepEqual(fake.writes, [], name);
      assert.deepEqual([...fake.flash], before, name);
    }
  }
});

test("a client that read a status refuses DPI writes while the model is still unknown", async () => {
  const fake = new FakeZ7(12);
  const client = new EweadnCompxHidClient(fake as unknown as HIDDevice);
  assert.equal((await client.readStatus()).name, "EWEADN Mouse");

  await assert.rejects(client.setDpiStageValue(1, 1000), /did not identify itself, so nothing was changed/);
  assert.deepEqual(fake.writes, []);

  assert.equal(await client.setDpiStageValue(1, 1000), 1000);
  assert.deepEqual(fake.writes, [FLASH.dpiValues + 4]);
  assert.equal((await client.readStatus(true)).name, "EWEADN Z7");
});

test("a CID 0 / MID 0 reply does not settle the identity", async () => {
  const fake = new FakeZ7(0, [[0, 0, 0]]);
  const client = new EweadnCompxHidClient(fake as unknown as HIDDevice);
  const asleep = await client.readStatus();
  assert.equal(asleep.name, "EWEADN Mouse");
  assert.deepEqual(asleep.dpiStages, [400, 800, 1600, 3200, 6400, 30000]);

  assert.equal((await client.readStatus(true)).name, "EWEADN Mouse");
  assert.equal(fake.commands.filter((command) => command === 0x01).length, 1);

  (client as unknown as { nextEweadnIdentifyAt: number }).nextEweadnIdentifyAt = 0;
  assert.equal((await client.readStatus(true)).name, "EWEADN Z7");
  assert.equal(fake.commands.filter((command) => command === 0x01).length, 2);
});

test("lift-off and turbo mode stay out of the status", async () => {
  const client = new EweadnCompxHidClient(new FakeZ7() as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.equal(status.liftOffScale, undefined);
  assert.equal(status.supportedLiftOffDistances, undefined);
  assert.equal(status.liftOffDistance, null);
  assert.equal(status.turboMode, undefined);
  assert.equal(status.performanceMode, true);
});

test("lift-off, turbo mode and factory reset are refused with and without a status read", async () => {
  const refused: Array<[RegExp, (client: EweadnCompxHidClient) => Promise<unknown>]> = [
    [/does not expose a lift-off scale/, (client) => client.setLiftOffScale(2)],
    [/does not expose a configurable lift-off distance/, (client) => client.setLiftOffDistance("Low")],
    [/does not expose a turbo frame-rate mode/, (client) => client.setTurboMode(true)],
    [/does not expose a settings restore/, (client) => client.factoryReset()],
  ];
  for (const readFirst of [false, true]) {
    for (const [message, write] of refused) {
      const fake = new FakeZ7();
      const client = new EweadnCompxHidClient(fake as unknown as HIDDevice);
      if (readFirst) await client.readStatus();
      await assert.rejects(write(client), message);
      assert.deepEqual(fake.writes, []);
      assert.equal(fake.commands.includes(0x09), false);
    }
  }
});

test("turning performance mode off writes only the performance byte", async () => {
  for (const readFirst of [false, true]) {
    const fake = new FakeZ7();
    const client = new EweadnCompxHidClient(fake as unknown as HIDDevice);
    if (readFirst) await client.readStatus();
    assert.equal(await client.setPerformanceMode(false), false);
    assert.deepEqual(fake.writes, [FLASH.performanceState]);
    assert.equal(fake.flash[8], 0xff);
  }
});