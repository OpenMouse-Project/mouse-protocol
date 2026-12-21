import assert from "node:assert/strict";
import test from "node:test";

// `hid.ts` schedules its inter-exchange delay through `window`, which node does
// not provide. The global carries the same `setTimeout`.
Object.assign(globalThis, { window: globalThis });

const { RazerNagaHidClient, NAGA_V2_HYPERSPEED_PRODUCT_ID } = await import("./naga-hid.ts");
const { RazerHidClient } = await import("./hid.ts");
const { createSupportedClient } = await import("../registry.ts");
const {
  razerButtonControlIndex,
  NAGA_V2_HYPERSPEED_BUTTON_CONTROLS,
  NAGA_V2_HYPERSPEED_BUTTON_MAPPINGS,
  RAZER_BUTTON_TRANSACTION_ID,
  RAZER_HYPERSHIFT_LAYER,
  RAZER_PACKET_LENGTH,
  RAZER_STATUS,
  RAZER_TRANSACTION_ID,
  razerChecksum,
  razerDecodeNagaButtonAction,
  razerSetKeyboardMappingCommand,
  razerSetNagaButtonCommand,
} = await import("@openmouse/protocol/razer");

const bytes = (text: string): number[] => text.trim().split(/\s+/).map((byte) => parseInt(byte, 16));

/**
 * Every record read off a Naga V2 HyperSpeed (firmware 1.1, stock receiver),
 * Standard then Hypershift, exactly as the mouse returned them. These are the
 * owner's Synapse assignments, not factory defaults.
 */
const CAPTURED: ReadonlyArray<readonly [string, string, string]> = [
  ["leftClick", "01 01 00 01 01 01 00 00 00 00", "01 01 00 01 01 01 00 00 00 00"],
  ["rightClick", "01 02 00 01 01 02 00 00 00 00", "01 02 00 01 01 02 00 00 00 00"],
  ["scrollClick", "01 03 00 01 01 03 00 00 00 00", "01 03 00 01 01 03 00 00 00 00"],
  ["wheelUp", "01 09 00 01 01 09 00 00 00 00", "01 09 00 01 01 09 00 00 00 00"],
  ["wheelDown", "01 0a 00 01 01 0a 00 00 00 00", "01 0a 00 01 01 0a 00 00 00 00"],
  ["topButton1", "01 0b 00 0a 02 00 e9 00 00 00", "01 0b 00 06 01 01 00 00 00 00"],
  ["topButton2", "01 0c 00 0a 02 00 ea 00 00 00", "01 0c 00 06 01 02 00 00 00 00"],
  ["tiltLeft", "01 34 00 0e 01 68 00 14 00 00", "01 34 00 0e 01 68 00 14 00 00"],
  ["tiltRight", "01 35 00 0e 01 69 00 14 00 00", "01 35 00 0e 01 69 00 14 00 00"],
  ["side1", "01 40 00 02 01 00 1e 00 00 00", "01 40 00 02 01 00 1e 00 00 00"],
  ["side2", "01 41 00 02 01 00 1f 00 00 00", "01 41 00 02 01 00 1f 00 00 00"],
  ["side3", "01 42 00 06 01 06 00 00 00 00", "01 42 00 02 01 00 20 00 00 00"],
  ["side4", "01 43 00 0a 02 00 b6 00 00 00", "01 43 00 02 01 00 21 00 00 00"],
  ["side5", "01 44 00 0a 02 00 cd 00 00 00", "01 44 00 02 01 00 22 00 00 00"],
  ["side6", "01 45 00 0a 02 00 b5 00 00 00", "01 45 00 02 01 00 23 00 00 00"],
  ["side7", "01 46 00 02 02 01 50 00 00 00", "01 46 00 02 01 00 24 00 00 00"],
  ["side8", "01 47 00 02 02 01 4f 00 00 00", "01 47 00 02 01 00 25 00 00 00"],
  ["side9", "01 48 00 0a 02 00 cd 00 00 00", "01 48 00 02 01 00 26 00 00 00"],
  ["side10", "01 49 00 01 01 04 00 00 00 00", "01 49 00 02 01 00 27 00 00 00"],
  ["side11", "01 4a 00 01 01 05 00 00 00 00", "01 4a 00 02 01 00 2d 00 00 00"],
  ["side12", "01 4b 00 02 02 08 35 00 00 00", "01 4b 00 02 01 00 2e 00 00 00"],
];

const EXPECTED_STANDARD: Record<string, string> = {
  leftClick: "Left Click",
  rightClick: "Right Click",
  scrollClick: "Middle Click",
  wheelUp: "Scroll Up",
  wheelDown: "Scroll Down",
  topButton1: "Volume Up",
  topButton2: "Volume Down",
  tiltLeft: "Tilt Left",
  tiltRight: "Tilt Right",
  side1: "1",
  side2: "2",
  side3: "DPI Up Wrap",
  side4: "Previous Track",
  side5: "Play/Pause",
  side6: "Next Track",
  side7: "Ctrl+Left",
  side8: "Ctrl+Right",
  side9: "Play/Pause",
  side10: "Mouse Button 4",
  side11: "Mouse Button 5",
  side12: "Meta+`",
};

const EXPECTED_HYPERSHIFT: Record<string, string> = {
  rightClick: "Right Click",
  scrollClick: "Middle Click",
  wheelUp: "Scroll Up",
  wheelDown: "Scroll Down",
  topButton1: "DPI Up",
  topButton2: "DPI Down",
  tiltLeft: "Tilt Left",
  tiltRight: "Tilt Right",
  side1: "1",
  side2: "2",
  side3: "3",
  side4: "4",
  side5: "5",
  side6: "6",
  side7: "7",
  side8: "8",
  side9: "9",
  side10: "0",
  side11: "Minus",
  side12: "Equals",
};

/**
 * Writes that were sent to the mouse and then pressed, with what they did.
 * Each is the full 10-byte argument block of the class `0x02`/`0x0c` write.
 */
const PRESSED_WRITES: ReadonlyArray<{ control: string; layer: number; mapping: string; args: string }> = [
  { control: "side12", layer: 0, mapping: "Middle Click", args: "01 4b 00 01 01 03 00 00 00 00" }, // middle-clicked
  { control: "side10", layer: 0, mapping: "Mute", args: "01 49 00 0a 02 00 e2 00 00 00" }, // muted the host
  { control: "side9", layer: 0, mapping: "Disabled", args: "01 48 00 00 00 00 00 00 00 00" }, // sent nothing
  { control: "side8", layer: 0, mapping: "DPI Up", args: "01 47 00 06 01 01 00 00 00 00" }, // stage 3 -> 4
  { control: "side7", layer: 0, mapping: "Hypershift", args: "01 46 00 0c 01 01 00 00 00 00" }, // held: side 1 sent F17
];

function replyPacket(commandClass: number, commandId: number, dataSize: number, args: number[], status: number): Uint8Array {
  const packet = new Uint8Array(RAZER_PACKET_LENGTH);
  packet[0] = status;
  packet[1] = RAZER_TRANSACTION_ID;
  packet[5] = dataSize;
  packet[6] = commandClass;
  packet[7] = commandId;
  packet.set(args, 8);
  packet[88] = razerChecksum(packet);
  return packet;
}

interface FakeNagaOptions {
  /** Acknowledge button writes and keep the old record, as a rejected write would. */
  ignoreButtonWrites?: boolean;
  /** Answer every button read for this control id with an unknown action. */
  unknownControl?: number;
  /** Refuse this many reads of each listed control id before answering. */
  failReads?: Map<number, number>;
  /** Answer the first read of each listed control id with another control's record. */
  foreignOnce?: Set<number>;
  /** Acknowledge every button write with a reply to a different command. */
  staleWriteAck?: boolean;
}

/**
 * A Naga V2 HyperSpeed holding the captured records. Like the real firmware,
 * a button read answers the requested layer's action but echoes whichever layer
 * was written last.
 */
function fakeNaga(options: FakeNagaOptions = {}) {
  const sent: Uint8Array[] = [];
  const records = new Map<string, number[]>();
  for (const [, standard, hypershift] of CAPTURED) {
    const normal = bytes(standard);
    records.set(`${normal[1]}:0`, normal);
    records.set(`${normal[1]}:1`, bytes(hypershift));
  }
  let lastWrittenLayer = 0;
  let pending = new Uint8Array(RAZER_PACKET_LENGTH);
  const device = {
    vendorId: 0x1532,
    productId: NAGA_V2_HYPERSPEED_PRODUCT_ID,
    productName: "Razer Naga V2 HyperSpeed",
    opened: true,
    collections: [{ usagePage: 0x01, usage: 0x02, children: [], featureReports: [], inputReports: [], outputReports: [] }],
    open: async () => {},
    close: async () => {},
    sendFeatureReport: async (_reportId: number, data: Uint8Array) => {
      sent.push(data);
      const [commandClass, commandId] = [data[6], data[7]];
      const answer = (dataSize: number, args: number[]) => replyPacket(commandClass, commandId, dataSize, args, RAZER_STATUS.ok);
      if (commandClass === 0x02 && commandId === 0x0c) {
        const args = [...data.slice(8, 18)];
        lastWrittenLayer = args[2]!;
        if (!options.ignoreButtonWrites) records.set(`${args[1]}:${args[2]}`, args);
        pending = options.staleWriteAck
          ? replyPacket(0x02, 0x8c, 0x0a, args, RAZER_STATUS.ok)
          : answer(0x0a, args);
      } else if (commandClass === 0x02 && commandId === 0x8c) {
        const [, control, layer] = [data[8], data[9], data[10]];
        const stored = records.get(`${control}:${layer}`);
        const failures = options.failReads?.get(control!) ?? 0;
        if (failures > 0) {
          options.failReads!.set(control!, failures - 1);
          pending = replyPacket(commandClass, commandId, 0x0a, [], RAZER_STATUS.failure);
        } else if (options.foreignOnce?.delete(control!)) {
          pending = answer(0x0a, bytes("01 41 00 02 01 00 1f 00 00 00"));
        } else if (!stored) {
          pending = replyPacket(commandClass, commandId, 0x0a, [], RAZER_STATUS.unsupported);
        } else {
          const record = [...stored];
          record[2] = lastWrittenLayer;
          if (control === options.unknownControl) record.splice(3, 7, 0x03, 0x02, 0x01, 0x02, 0x00, 0x00, 0x00);
          pending = answer(0x0a, record);
        }
      } else if (commandClass === 0x00 && commandId === 0x81) pending = answer(0x02, [1, 1]);
      else if (commandClass === 0x07 && commandId === 0x80) pending = answer(0x02, [0x00, 0xf8]);
      else if (commandClass === 0x07 && commandId === 0x83) pending = answer(0x02, [0x03, 0x84]);
      else if (commandClass === 0x07 && commandId === 0x81) pending = answer(0x02, [0x0d]);
      else if (commandClass === 0x04 && commandId === 0x85) pending = answer(0x07, [0x01, 0x09, 0xc4, 0x09, 0xc4]);
      else if (commandClass === 0x00 && commandId === 0x85) pending = answer(0x01, [0x02]);
      else pending = replyPacket(commandClass, commandId, data[5], [], RAZER_STATUS.unsupported);
    },
    receiveFeatureReport: async () => new DataView(pending.buffer.slice(0)),
  } as unknown as HIDDevice;
  const buttonWrites = () => sent.filter((packet) => packet[6] === 0x02 && packet[7] === 0x0c);
  return { client: new RazerNagaHidClient(device), device, buttonWrites, records };
}

/** Status after connect plus the two refreshes that bring in the Hypershift layer. */
async function settledStatus(client: InstanceType<typeof RazerNagaHidClient>) {
  await client.readStatus();
  await client.readStatus();
  return client.readStatus();
}

test("every record captured from the mouse decodes to what it plays", () => {
  for (const [control, standard, hypershift] of CAPTURED) {
    assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes(standard))), EXPECTED_STANDARD[control], control);
    if (control === "leftClick") continue;
    assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes(hypershift))), EXPECTED_HYPERSHIFT[control], `${control} hypershift`);
  }
});

test("each write pressed on hardware encodes to the exact bytes that were sent", () => {
  for (const write of PRESSED_WRITES) {
    const command = razerSetNagaButtonCommand(write.control as never, write.mapping as never, write.layer);
    assert.deepEqual(command.args, bytes(write.args), write.mapping);
    assert.equal(command.commandClass, 0x02);
    assert.equal(command.commandId, 0x0c);
    // Played on hardware under the shared write's pinned id.
    assert.equal(command.transactionId, RAZER_BUTTON_TRANSACTION_ID);
  }
  // F17 on side 1's Hypershift layer, played while side 7 held Hypershift.
  const key = razerSetKeyboardMappingCommand("side1", { mods: 0, usage: 0x6c }, RAZER_HYPERSHIFT_LAYER);
  assert.deepEqual(key.args, bytes("01 40 01 02 02 00 6c 00 00 00"));
  // Ctrl+Shift+Alt+Meta+F16 on side 12: all four modifiers arrived.
  const chord = razerSetKeyboardMappingCommand("side12", { mods: 0x0f, usage: 0x6b });
  assert.deepEqual(chord.args, bytes("01 4b 00 02 02 0f 6b 00 00 00"));
});

test("every offered mapping round-trips through the decoder", () => {
  for (const mapping of NAGA_V2_HYPERSPEED_BUTTON_MAPPINGS) {
    const command = razerSetNagaButtonCommand("side12", mapping);
    assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(command.args ?? [])), mapping, mapping);
  }
});

test("an unknown record, or a known type with extra bytes, is not given a label", () => {
  // A type this driver has never seen.
  assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes("01 40 00 03 02 01 02 00 00 00"))), null);
  // Tilt's opaque record with a different trailing byte.
  assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes("01 34 00 0e 01 68 00 15 00 00"))), null);
  // A keyboard record with stray bytes after the usage.
  assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes("01 40 00 02 02 00 1e 01 00 00"))), null);
  // Too short to hold a record.
  assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes("01 40 00 02"))), null);
});

test("left click can only be given its own action back", () => {
  assert.throws(() => razerSetNagaButtonCommand("leftClick", "Right Click"), /fixed/);
  assert.throws(() => razerSetKeyboardMappingCommand("leftClick", { mods: 0, usage: 0x68 }), /fixed/);
  assert.deepEqual(razerSetNagaButtonCommand("leftClick", "Left Click").args, bytes("01 01 00 01 01 01 00 00 00 00"));
});

test("a mapping outside the Naga's list is refused rather than guessed", () => {
  assert.throws(() => razerSetNagaButtonCommand("side1", "Cycle Up Sensitivity Stages" as never), /not a button mapping/);
});

test("the status carries both layers, the control order and the option list", async () => {
  const { client } = fakeNaga();
  const status = await settledStatus(client);
  assert.deepEqual(status.razerButtonMappings, EXPECTED_STANDARD);
  assert.deepEqual(status.razerHypershiftMappings, EXPECTED_HYPERSHIFT);
  assert.equal(status.razerHypershiftWritable, true);
  assert.deepEqual(status.razerButtonControls, [...NAGA_V2_HYPERSPEED_BUTTON_CONTROLS]);
  assert.deepEqual(status.razerButtonOptions, [...NAGA_V2_HYPERSPEED_BUTTON_MAPPINGS]);
  assert.equal(status.ui?.showAdvancedSection, true);
  // The shared client's reads are still all there.
  assert.equal(status.dpi, 2500);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.batteryPercent, 97);
});

test("a write to one layer is confirmed despite the reply echoing the other", async () => {
  const { client, buttonWrites } = fakeNaga();
  await client.readStatus();
  // After a Hypershift write, every reply reports layer 1. The Standard
  // write that follows must still be confirmed by its action bytes.
  await client.setKeyboardMapping("side1", { mods: 0, usage: 0x6c }, RAZER_HYPERSHIFT_LAYER);
  assert.equal(await client.setButtonMapping("side12", "Middle Click"), "Middle Click");
  const status = await settledStatus(client);
  assert.equal(status.razerHypershiftMappings?.side1, "F17");
  assert.equal(status.razerButtonMappings?.side12, "Middle Click");
  // Untouched controls keep what they held.
  assert.equal(status.razerButtonMappings?.side1, "1");
  assert.equal(buttonWrites().length, 2);
});

test("a write the mouse does not keep is reported, and the status shows what it kept", async () => {
  const { client } = fakeNaga({ ignoreButtonWrites: true });
  await client.readStatus();
  await assert.rejects(client.setButtonMapping("side12", "Mute"), /kept Meta\+` for Side Button 12 instead of Mute/);
  const status = await client.readStatus();
  assert.equal(status.razerButtonMappings?.side12, "Meta+`");
});

test("a record the driver cannot name is shown by its bytes, never relabelled, and not written", async () => {
  const { client, buttonWrites } = fakeNaga({ unknownControl: 0x42 });
  const status = await settledStatus(client);
  assert.equal(status.razerButtonMappings?.side3, "Unrecognised action (03 02 01 02)");
  assert.equal(status.razerHypershiftMappings?.side3, "Unrecognised action (03 02 01 02)");
  assert.ok(!NAGA_V2_HYPERSPEED_BUTTON_MAPPINGS.includes(status.razerButtonMappings?.side3 as never));
  assert.equal(status.razerButtonMappings?.side4, "Previous Track");
  assert.equal(buttonWrites().length, 0);
});

test("the button layers are read once per connection, not on every refresh", async () => {
  const { client, device } = fakeNaga();
  const reads = countReads(device);
  await settledStatus(client);
  // Twenty-one controls on Standard, twenty on Hypershift (left click is fixed).
  assert.equal(reads(), 41);
  await client.readStatus();
  assert.equal(reads(), 41);
  await client.close();
  await client.readStatus();
  assert.equal(reads(), 41 + 21);
});

test("the registry hands the Naga its own client and every other Razer the shared one", () => {
  const collections = [{ usagePage: 0x01, usage: 0x02, children: [], featureReports: [], inputReports: [], outputReports: [] }];
  const naga = createSupportedClient({ vendorId: 0x1532, productId: 0x00b4, productName: "Razer Naga V2 HyperSpeed", collections } as unknown as HIDDevice);
  assert.ok(naga instanceof RazerNagaHidClient);
  const viper = createSupportedClient({ vendorId: 0x1532, productId: 0x00c1, productName: "Razer Viper V3 Pro", collections } as unknown as HIDDevice);
  assert.ok(viper instanceof RazerHidClient);
  assert.ok(!(viper instanceof RazerNagaHidClient));
});

/** Counts class `0x02`/`0x8c` reads sent to the fake. */
function countReads(device: HIDDevice): () => number {
  let reads = 0;
  const send = device.sendFeatureReport.bind(device);
  (device as unknown as { sendFeatureReport: typeof send }).sendFeatureReport = async (id: number, data: BufferSource) => {
    const packet = data as Uint8Array;
    if (packet[6] === 0x02 && packet[7] === 0x8c) reads += 1;
    return send(id, data);
  };
  return () => reads;
}

test("two status reads at connect share one pass over the buttons", async () => {
  const { client, device } = fakeNaga();
  const reads = countReads(device);
  const [first, second] = await Promise.all([client.readStatus(), client.readStatus()]);
  // Standard only: Hypershift is left for the refreshes after connect.
  assert.equal(reads(), 21);
  assert.deepEqual(first.razerButtonMappings, second.razerButtonMappings);
});

test("a write made while a layer is being read is not overwritten by that read", async () => {
  const { client } = fakeNaga();
  // The pass starts, then the write is issued before it finishes.
  const status = client.readStatus();
  const write = client.setButtonMapping("scrollClick", "Mute");
  await Promise.all([status, write]);
  assert.equal((await client.readStatus()).razerButtonMappings?.scrollClick, "Mute");
});

test("a read still running when the connection closes does not refill the cache", async () => {
  const { client, device } = fakeNaga();
  const reads = countReads(device);
  const pending = client.readButtonMappings();
  await client.close();
  await pending;
  await client.readStatus();
  // The pass cut off by close() read Standard (21). Had it refilled the cache,
  // the next status would have gone on to Hypershift (10); it reads Standard again.
  assert.equal(reads(), 21 + 21);
});

test("controls that did not answer are retried on later refreshes, not hidden for the session", async () => {
  // Each refuses twice: the first pass, and the immediate retry in the same status read.
  const { client } = fakeNaga({ failReads: new Map([[0x40, 2], [0x4b, 2]]) });
  const first = await client.readStatus();
  assert.equal(first.razerButtonMappings?.side1, undefined);
  assert.equal(first.razerButtonMappings?.side12, undefined);
  assert.equal(first.razerButtonMappings?.side2, "2");
  const second = await client.readStatus();
  assert.equal(second.razerButtonMappings?.side1, "1");
  assert.equal(second.razerButtonMappings?.side12, "Meta+`");
});

test("a mouse that answers no button read at connect still gets its card on a later refresh", async () => {
  const failReads = new Map(CAPTURED.map(([, standard]) => [bytes(standard)[1]!, 2] as [number, number]));
  const { client } = fakeNaga({ failReads });
  assert.equal((await client.readStatus()).razerButtonMappings, undefined);
  let status = await client.readStatus();
  for (let refresh = 0; refresh < 20 && Object.keys(status.razerButtonMappings ?? {}).length < 21; refresh += 1) {
    status = await client.readStatus();
  }
  assert.deepEqual(status.razerButtonMappings, EXPECTED_STANDARD);
});

test("a reply that names another control is read again rather than trusted", async () => {
  const { client } = fakeNaga({ foreignOnce: new Set([0x4b]) });
  const status = await client.readStatus();
  assert.equal(status.razerButtonMappings?.side12, "Meta+`");
});

test("a write whose acknowledgement is stale is still confirmed by the read-back", async () => {
  const { client } = fakeNaga({ staleWriteAck: true });
  await client.readStatus();
  assert.equal(await client.setButtonMapping("side12", "Mute"), "Mute");
  assert.equal((await client.readStatus()).razerButtonMappings?.side12, "Mute");
});

test("the Viper's two-state toggle write is refused on the Naga", async () => {
  const { client, buttonWrites } = fakeNaga();
  await assert.rejects(client.setToggleControl("scrollUp", "Disabled"), /no two-state/);
  assert.equal(buttonWrites().length, 0);
});

test("controls the Naga does not have are refused before anything is sent", async () => {
  const { client, buttonWrites } = fakeNaga();
  for (const control of ["mouse4", "mouse5", "dpiButton"] as const) {
    await assert.rejects(client.setButtonMapping(control, "Mute"), /has no/);
    await assert.rejects(client.setKeyboardMapping(control, { mods: 0, usage: 0x68 }), /has no/);
  }
  // A name from another model's toggle set is not a button control at all.
  await assert.rejects(client.setButtonMapping("scrollUp" as never, "Scroll Up"), /not a button control|has no/);
  assert.equal(buttonWrites().length, 0);
});

test("the shared client refuses a Naga control name instead of writing it to a Viper", async () => {
  const { device, buttonWrites } = fakeNaga();
  const viper = new RazerHidClient(device);
  await assert.rejects(viper.setButtonMapping("side10", "Mouse Button 4"), /has no Side Button 10/);
  assert.equal(buttonWrites().length, 0);
});

test("left click is refused on the Hypershift layer as well", () => {
  assert.throws(() => razerSetNagaButtonCommand("leftClick", "Left Click", RAZER_HYPERSHIFT_LAYER), /fixed/);
});

test("keyboard records the label cannot name exactly are not decoded", () => {
  // Right Ctrl (0x10) would otherwise read as a bare "A".
  assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes("01 40 00 02 02 10 04 00 00 00"))), null);
  // The short form has only ever carried no modifiers.
  assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes("01 40 00 02 01 05 04 00 00 00"))), null);
  // Modifiers with no key.
  assert.equal(razerDecodeNagaButtonAction(Uint8Array.from(bytes("01 40 00 02 02 01 00 00 00 00"))), null);
});

test("a key that does not fit the record is refused rather than truncated", () => {
  assert.throws(() => razerSetKeyboardMappingCommand("side1", { mods: 0, usage: 0 }), /usage/);
  assert.throws(() => razerSetKeyboardMappingCommand("side1", { mods: 0, usage: 0x1e4 }), /usage/);
  assert.throws(() => razerSetKeyboardMappingCommand("side1", { mods: 0x10, usage: 0x04 }), /Modifier/);
});

test("an unknown control name is refused instead of encoding control byte 0x00", () => {
  assert.throws(() => razerButtonControlIndex("scrollUp" as never), /not a button control/);
});

test("connect reads Standard only; Hypershift arrives over the next two refreshes", async () => {
  const { client, device } = fakeNaga();
  const reads = countReads(device);
  const connect = await client.readStatus();
  assert.deepEqual(connect.razerButtonMappings, EXPECTED_STANDARD);
  assert.equal(connect.razerHypershiftMappings, undefined);
  assert.equal(reads(), 21);
  const first = await client.readStatus();
  assert.equal(Object.keys(first.razerHypershiftMappings ?? {}).length, 10);
  assert.equal(reads(), 31);
  const second = await client.readStatus();
  assert.deepEqual(second.razerHypershiftMappings, EXPECTED_HYPERSHIFT);
  assert.equal(reads(), 41);
});

test("controls that keep failing do not starve another failed control of retries", async () => {
  // Three controls never answer; side 12 fails once. Each refresh retries three,
  // so side 12 is only reached if the repeat failures move behind it.
  const failReads = new Map([[0x03, 1000], [0x02, 1000], [0x09, 1000], [0x4b, 1]]);
  const { client } = fakeNaga({ failReads });
  let status = await client.readStatus();
  for (let refresh = 0; refresh < 3 && status.razerButtonMappings?.side12 === undefined; refresh += 1) {
    status = await client.readStatus();
  }
  assert.equal(status.razerButtonMappings?.side12, "Meta+`");
});

test("a write waits out a read pass started by another waiting reader", async () => {
  // The first pass leaves three controls unread. A second reader waiting on it
  // starts the retry pass before the write runs; that pass must not read the
  // old action and store it after the write is confirmed.
  const { client } = fakeNaga({ failReads: new Map([[0x03, 1], [0x02, 1], [0x09, 1]]) });
  const first = client.readButtonMappings();
  const second = client.readButtonMappings();
  const write = client.setButtonMapping("scrollClick", "Mute");
  await Promise.all([first, second, write]);
  assert.equal((await client.readButtonMappings())?.scrollClick, "Mute");
});
