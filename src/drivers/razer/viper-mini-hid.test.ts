import assert from "node:assert/strict";
import test from "node:test";

// The client schedules its inter-exchange delay through `window`, which node
// does not provide. The global carries the same `setTimeout`.
Object.assign(globalThis, { window: globalThis });

import {
  RAZER_PACKET_LENGTH,
  RAZER_STATUS,
  RAZER_READ,
  encodeRazerRequest,
  razerChecksum,
  razerReadButtonMappingCommand,
  razerSetDpiCommand,
  razerSetExtendedEffectCommand,
  razerSetLegacyPollingCommand,
} from "@openmouse/protocol/razer";
import {
  VIPER_MINI_DPI_READ,
  VIPER_MINI_KEYMAP_TRANSACTION_ID,
  VIPER_MINI_PRODUCT_ID,
  VIPER_MINI_TRANSACTION_ID,
  RazerViperMiniHidClient,
} from "./viper-mini-hid.ts";

test("Viper Mini requests use the legacy 0xFF transaction id", () => {
  const packet = encodeRazerRequest(RAZER_READ.firmware, VIPER_MINI_TRANSACTION_ID);

  assert.equal(packet[1], 0xff);
  assert.equal(packet[6], 0x00);
  assert.equal(packet[7], 0x81);
});

test("Viper Mini DPI read uses the no-store byte openrazer pairs with writes", () => {
  const packet = encodeRazerRequest(VIPER_MINI_DPI_READ, VIPER_MINI_TRANSACTION_ID);

  assert.equal(packet[6], 0x04);
  assert.equal(packet[7], 0x85);
  assert.equal(packet[8], 0x00);
});

test("Viper Mini DPI write carries the storage byte and reads back through no-store", () => {
  const write = encodeRazerRequest(razerSetDpiCommand(1600, 800), VIPER_MINI_TRANSACTION_ID);
  const read = encodeRazerRequest(VIPER_MINI_DPI_READ, VIPER_MINI_TRANSACTION_ID);

  assert.deepEqual([...write.slice(8, 15)], [0x01, 0x06, 0x40, 0x03, 0x20, 0x00, 0x00]);
  assert.equal(read[8], 0x00);
});

test("Viper Mini polling writes the legacy divisor of 1000", () => {
  const packet = encodeRazerRequest(razerSetLegacyPollingCommand(500), VIPER_MINI_TRANSACTION_ID);

  assert.equal(packet[1], 0xff);
  assert.deepEqual([packet[6], packet[7], packet[8]], [0x00, 0x05, 2]);
});

test("Viper Mini effects match openrazer's extended matrix payloads", () => {
  const cases: Array<{ effect: "off" | "static" | "spectrum" | "reactive" | "breathing-random" | "breathing-single" | "breathing-dual"; options?: object; dataSize: number; args: number[] }> = [
    { effect: "off", dataSize: 0x06, args: [0x01, 0x04, 0x00, 0x00, 0x00, 0x00] },
    { effect: "static", options: { color: "#ff0000" }, dataSize: 0x09, args: [0x01, 0x04, 0x01, 0x00, 0x00, 0x01, 0xff, 0x00, 0x00] },
    { effect: "spectrum", dataSize: 0x06, args: [0x01, 0x04, 0x03, 0x00, 0x00, 0x00] },
    { effect: "reactive", options: { color: "#00ff00", speed: 2 }, dataSize: 0x09, args: [0x01, 0x04, 0x05, 0x00, 0x02, 0x01, 0x00, 0xff, 0x00] },
    { effect: "breathing-random", dataSize: 0x06, args: [0x01, 0x04, 0x02, 0x00, 0x00, 0x00] },
    { effect: "breathing-single", options: { color: "#0000ff" }, dataSize: 0x09, args: [0x01, 0x04, 0x02, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff] },
    { effect: "breathing-dual", options: { color: "#ff0000", color2: "#00ff00" }, dataSize: 0x0c, args: [0x01, 0x04, 0x02, 0x02, 0x00, 0x02, 0xff, 0x00, 0x00, 0x00, 0xff, 0x00] },
  ];

  for (const { effect, options, dataSize, args } of cases) {
    const command = razerSetExtendedEffectCommand(effect, options as Parameters<typeof razerSetExtendedEffectCommand>[1]);
    assert.equal(command.commandClass, 0x0f);
    assert.equal(command.commandId, 0x02);
    assert.equal(command.dataSize, dataSize);
    assert.deepEqual(command.args, args);
  }
});

test("Viper Mini accepts only its own PID on a single Generic Desktop Mouse collection", () => {
  const control = {
    vendorId: 0x1532,
    productId: VIPER_MINI_PRODUCT_ID,
    collections: [{ usagePage: 0x01, usage: 0x02, featureReports: [], children: [] }],
  } as unknown as HIDDevice;
  const wrongPid = { ...control, productId: 0x00c0 } as unknown as HIDDevice;
  const extraCollection = {
    ...control,
    collections: [
      { usagePage: 0x01, usage: 0x02, featureReports: [], children: [] },
      { usagePage: 0x01, usage: 0x06, featureReports: [], children: [] },
    ],
  } as unknown as HIDDevice;

  assert.equal(RazerViperMiniHidClient.isSupported(control), true);
  assert.equal(RazerViperMiniHidClient.isSupported(wrongPid), false);
  assert.equal(RazerViperMiniHidClient.isSupported(extraCollection), false);
});

function replyPacket(commandClass: number, commandId: number, dataSize: number, args: number[], status: number): Uint8Array<ArrayBuffer> {
  const packet = new Uint8Array(RAZER_PACKET_LENGTH);
  packet[0] = status;
  packet[1] = VIPER_MINI_TRANSACTION_ID;
  packet[5] = dataSize;
  packet[6] = commandClass;
  packet[7] = commandId;
  packet.set(args, 8);
  packet[88] = razerChecksum(packet);
  return packet;
}

/**
 * A mouse that answers what `readStatus` asks for, plus class `0x02`: each
 * control's stored action is read back and a write replaces it, the way the real
 * firmware stores whatever the write carried. `ignoreButtonWrites` models a unit
 * that acknowledges a write and keeps the old action — the case read-back
 * confirmation exists to catch.
 */
function fakeViperMini(options: {
  ignoreButtonWrites?: boolean;
  staleReplies?: number;
  staleWriteAcks?: number;
  wrongControlReplies?: number;
  droppedReads?: number;
} = {}) {
  const sent: Uint8Array[] = [];
  let pending = new Uint8Array(RAZER_PACKET_LENGTH);
  let staleLeft = options.staleReplies ?? 0;
  let staleAcks = options.staleWriteAcks ?? 0;
  let wrongControls = options.wrongControlReplies ?? 0;
  // A reply the mouse is still holding from an earlier exchange: it comes out
  // of the buffer first, then the answer to the command just sent.
  let stalePending: Uint8Array | null = null;
  // Reads answered with "unsupported", the way a busy mouse drops a request.
  let droppedReads = options.droppedReads ?? 0;
  // Keyed by layer and control: the two layers store independent actions.
  const actions = new Map<string, number[]>([
    ["0:1", [0x01, 0x01, 0x01]],
    ["0:3", [0x01, 0x01, 0x03]],
    ["0:2", [0x01, 0x01, 0x02]],
    ["0:4", [0x01, 0x01, 0x04]],
    ["0:5", [0x01, 0x01, 0x05]],
    // A factory wheel-side button steps the sensitivity, not a mouse action.
    ["0:96", [0x06, 0x01, 0x06]],
    // Hypershift layer starts empty on a factory mouse.
    ["1:4", [0x00, 0x00, 0x00]],
    ["1:5", [0x00, 0x00, 0x00]],
  ]);
  const device = {
    vendorId: 0x1532,
    productId: VIPER_MINI_PRODUCT_ID,
    productName: "Razer Viper Mini",
    opened: true,
    collections: [{ usagePage: 0x01, usage: 0x02, children: [], featureReports: [], inputReports: [], outputReports: [] }],
    open: async () => {},
    close: async () => {},
    sendFeatureReport: async (_reportId: number, data: Uint8Array) => {
      sent.push(data);
      const commandClass = data[6];
      const commandId = data[7];
      // The firmware can still hold the answer to an exchange the caller gave
      // up on; the first read then returns that instead of its own reply.
      if (staleLeft > 0) {
        staleLeft -= 1;
        pending = replyPacket(0x05, 0x81, 0x02, [0x01, 0x01], RAZER_STATUS.ok);
        return;
      }
      if (commandClass === 0x00 && commandId === 0x81) {
        pending = replyPacket(commandClass, commandId, data[5], [0x01, 0x03], RAZER_STATUS.ok);
        return;
      }
      if (commandClass === 0x00 && commandId === 0x82) {
        pending = replyPacket(commandClass, commandId, data[5], [], RAZER_STATUS.unsupported);
        return;
      }
      if (commandClass === 0x04 && commandId === 0x85) {
        pending = replyPacket(commandClass, commandId, data[5], [data[8], 0x04, 0xb0, 0x04, 0xb0, 0x00, 0x00], RAZER_STATUS.ok);
        return;
      }
      if (commandClass === 0x00 && commandId === 0x85) {
        pending = replyPacket(commandClass, commandId, data[5], [8], RAZER_STATUS.ok);
        return;
      }
      const control = data[9];
      const slot = `${data[10]}:${data[9]}`;
      const read = commandClass === 0x02 && commandId === 0x8c;
      const write = commandClass === 0x02 && commandId === 0x0c;
      if (read || write) {
        if (write && !options.ignoreButtonWrites) {
          // A mouse action is three bytes, a keyboard key is four (type, len,
          // mods, usage) — the reply echoes whichever the write carried.
          actions.set(slot, data[11] === 0x02
            ? [data[11], data[12], data[13], data[14]]
            : [data[11], data[12], data[13]]);
        }
        const action = actions.get(slot) ?? [0x00, 0x00, 0x00];
        // A write the mouse applied but acknowledged with an older reply, which
        // is what the reporter's log showed as "answered by a different
        // command" on a write that had in fact stored.
        if (write && staleAcks > 0) {
          staleAcks -= 1;
          pending = replyPacket(0x05, 0x81, 0x02, [0x01, 0x01], RAZER_STATUS.ok);
          return;
        }
        if (read && droppedReads > 0) {
          droppedReads -= 1;
          pending = replyPacket(commandClass, commandId, data[5], [], RAZER_STATUS.unsupported);
          return;
        }
        if (read && wrongControls > 0) {
          wrongControls -= 1;
          stalePending = replyPacket(commandClass, commandId, data[5], [data[8], 0x05, data[10], ...(actions.get(`${data[10]}:5`) ?? [0x00, 0x00, 0x00])], RAZER_STATUS.ok);
        }
        pending = replyPacket(commandClass, commandId, data[5], [data[8], control, data[10], ...action], RAZER_STATUS.ok);
        return;
      }
      pending = replyPacket(commandClass, commandId, data[5], [], RAZER_STATUS.unsupported);
    },
    receiveFeatureReport: async () => {
      const out = stalePending ?? pending;
      stalePending = null;
      return new DataView(out.buffer.slice(0));
    },
  } as unknown as HIDDevice;
  return { client: new RazerViperMiniHidClient(device), sent, actions };
}

test("Viper Mini keymap commands answer on 0x1f, not the legacy default", () => {
  // Confirmed on hardware: class 0x02 is the one group on this firmware that
  // does not reply under the client's 0xFF id.
  const packet = encodeRazerRequest(razerReadButtonMappingCommand("mouse4"), VIPER_MINI_KEYMAP_TRANSACTION_ID);

  assert.equal(VIPER_MINI_KEYMAP_TRANSACTION_ID, 0x1f);
  assert.notEqual(VIPER_MINI_KEYMAP_TRANSACTION_ID, VIPER_MINI_TRANSACTION_ID);
  assert.equal(packet[1], 0x1f);
  assert.equal(packet[6], 0x02);
  assert.equal(packet[7], 0x8c);
  assert.deepEqual([...packet.slice(8, 11)], [0x01, 0x04, 0x00]);
});

test("Viper Mini reports the four remappable controls in its status", async () => {
  const { client } = fakeViperMini();

  const status = await client.readStatus();

  assert.deepEqual(status.razerButtonMappings, {
    leftClick: "Left Click",
    scrollClick: "Middle Click",
    rightClick: "Right Click",
    mouse4: "Mouse Button 4",
    mouse5: "Mouse Button 5",
    dpiButton: "DPI Up Wrap",
  });
  assert.ok(status.razerButtonOptions?.includes("Hypershift"));
  assert.ok(status.razerButtonOptions?.includes("Middle Click"));
  assert.deepEqual(status.razerButtonOptions?.slice(0, 2), ["Left Click", "Middle Click"]);
});

test("Viper Mini assigns a middle click to another button", async () => {
  // `01 01 03` is the wheel press's own action, read off the device; assigning
  // it elsewhere is the same cross-assignment already confirmed for 1/2/4/5.
  const { client, sent } = fakeViperMini();

  assert.equal(await client.setButtonMapping("dpiButton", "Middle Click"), "Middle Click");
  assert.deepEqual([...sent.at(-2)!.slice(8, 18)], [0x01, 0x60, 0x00, 0x01, 0x01, 0x03, 0x00, 0x00, 0x00, 0x00]);
  assert.equal((await client.readStatus()).razerButtonMappings?.dpiButton, "Middle Click");
});

test("Viper Mini turns its wheel-side button into the Hypershift modifier", async () => {
  // The reporter's original ask, and the write verified on hardware: `0c 01 01`
  // on index 0x60 makes the button a layer modifier.
  const { client, sent } = fakeViperMini();

  assert.equal(await client.setButtonMapping("dpiButton", "Hypershift"), "Hypershift");
  assert.deepEqual([...sent.at(-2)!.slice(8, 18)], [0x01, 0x60, 0x00, 0x0c, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00]);
  assert.equal((await client.readStatus()).razerButtonMappings?.dpiButton, "Hypershift");
});

test("Viper Mini writes a mapping on 0x1f and confirms it by read-back", async () => {
  const { client, sent, actions } = fakeViperMini();

  assert.equal(await client.setButtonMapping("mouse4", "Right Click"), "Right Click");
  assert.deepEqual([...sent.at(-2)!.slice(8, 18)], [0x01, 0x04, 0x00, 0x01, 0x01, 0x02, 0x00, 0x00, 0x00, 0x00]);
  assert.equal(sent.at(-2)![1], 0x1f);
  assert.deepEqual(actions.get("0:4"), [0x01, 0x01, 0x02]);
  assert.equal((await client.readStatus()).razerButtonMappings?.mouse4, "Right Click");
});

test("Viper Mini refuses a mapping the mouse did not keep", async () => {
  // The firmware stores bytes without validating them, so a write can report
  // success and leave the button dead. Only the read-back catches that.
  const { client } = fakeViperMini({ ignoreButtonWrites: true });

  await assert.rejects(() => client.setButtonMapping("mouse5", "Disabled"), /Mouse Button 5 instead of Disabled/);
});

test("Viper Mini cannot reassign Left Click, matching the shared restriction", async () => {
  const { client } = fakeViperMini();

  await assert.rejects(() => client.setButtonMapping("leftClick", "Right Click"), /fixed on the Standard layer/);
});

test("Viper Mini resends after a reply left over from an earlier exchange", async () => {
  // Reproduced on hardware: a polling-rate write was answered with a `0x05`/
  // `0x81` profile reply the app had already given up on, which failed a write
  // that had landed. A stale reply on a read costs one more send, nothing else.
  const { client, sent } = fakeViperMini({ staleReplies: 1 });

  const status = await client.readStatus();

  assert.deepEqual(status.firmware, ["Mouse 1.3"]);
  assert.equal(status.pollingRateHz, 125);
  assert.equal(sent.filter((packet) => packet[6] === 0x00 && packet[7] === 0x81).length, 2);
});

test("Viper Mini assigns a keyboard key and confirms it by read-back", async () => {
  // Verified on hardware: F13 (usage 0x68) on the back button, pressed and seen
  // as a real F13 in `wev`. The payload is the mouse-action layout with the
  // keyboard type and a four-byte action.
  const { client, sent } = fakeViperMini();

  assert.equal(await client.setKeyboardMapping("mouse4", { mods: 0x00, usage: 0x68 }), "F13");
  assert.deepEqual([...sent.at(-2)!.slice(8, 18)], [0x01, 0x04, 0x00, 0x02, 0x02, 0x00, 0x68, 0x00, 0x00, 0x00]);
  assert.equal(sent.at(-2)![1], 0x1f);
  assert.equal((await client.readStatus()).razerButtonMappings?.mouse4, "F13");
});

test("Viper Mini reports a key already stored on the mouse instead of dropping the control", async () => {
  // The mouse's own DPI button ships as `02 02 00 73` (F24); a control decoded
  // as a mouse action returns null, so without the keyboard read the row would
  // vanish from the card.
  const { client, actions } = fakeViperMini();
  actions.set("0:5", [0x02, 0x02, 0x01, 0x68]);

  const status = await client.readStatus();

  assert.equal(status.razerButtonMappings?.mouse5, "Ctrl+F13");
  assert.equal(status.razerButtonMappings?.mouse4, "Mouse Button 4");
});


test("Viper Mini keeps a write whose acknowledgement was lost", async () => {
  // The reporter hit this as "Class 0x02 command 0x0c was answered by a
  // different command" on a binding that had actually stored. The ack is never
  // what proves a write here — the read-back is — so it must not fail the write,
  // and the write must not be sent twice.
  const { client, sent } = fakeViperMini({ staleWriteAcks: 1 });

  assert.equal(await client.setButtonMapping("mouse4", "Right Click"), "Right Click");
  assert.equal(sent.filter((packet) => packet[6] === 0x02 && packet[7] === 0x0c).length, 1);
});

const ALL_DEFAULT_MAPPINGS = {
  leftClick: "Left Click",
  scrollClick: "Middle Click",
  rightClick: "Right Click",
  mouse4: "Mouse Button 4",
  mouse5: "Mouse Button 5",
  dpiButton: "DPI Up Wrap",
};

test("Viper Mini ignores a mapping reply that echoes another control", async () => {
  const { client } = fakeViperMini({ wrongControlReplies: 1 });

  assert.deepEqual(await client.readButtonMappings(), ALL_DEFAULT_MAPPINGS);
});

test("Viper Mini still reports every control after a write before the first status read", async () => {
  const { client } = fakeViperMini();

  await client.setButtonMapping("mouse4", "Right Click");
  assert.deepEqual((await client.readStatus()).razerButtonMappings, { ...ALL_DEFAULT_MAPPINGS, mouse4: "Right Click" });
});

test("Viper Mini reads the mappings again after it is closed", async () => {
  const { client, actions } = fakeViperMini();

  await client.readStatus();
  actions.set("0:4", [0x01, 0x01, 0x02]);
  await client.close();
  assert.equal((await client.readStatus()).razerButtonMappings?.mouse4, "Right Click");
});

test("Viper Mini reports a lighting write the mouse never acknowledged", async () => {
  const { client } = fakeViperMini({ staleReplies: 1 });

  await assert.rejects(
    () => client.setLighting({ zone: "Logo", mode: "Static", color: "#00ff00", color2: null, speed: null } as never),
    /did not confirm/,
  );
});

test("Viper Mini reads the mappings again when a write's read-back is refused", async () => {
  const { client, actions } = fakeViperMini({ ignoreButtonWrites: true });

  await client.readStatus();
  await assert.rejects(() => client.setButtonMapping("mouse4", "Right Click"));
  actions.set("0:4", [0x01, 0x01, 0x02]);
  assert.equal((await client.readStatus()).razerButtonMappings?.mouse4, "Right Click");
});

test("Viper Mini writes and reads the Hypershift layer separately", async () => {
  // The layer byte is the third argument: 0 Standard, 1 Hypershift. A binding
  // on Hypershift only does something if that layer holds its own action.
  const { client, sent } = fakeViperMini();

  assert.equal(await client.setButtonMapping("mouse4", "Middle Click", 1), "Middle Click");
  assert.deepEqual([...sent.at(-2)!.slice(8, 18)], [0x01, 0x04, 0x01, 0x01, 0x01, 0x03, 0x00, 0x00, 0x00, 0x00]);
  assert.equal((await client.readStatus()).razerHypershiftMappings?.mouse4, "Middle Click");
});

test("Viper Mini reports only what it wrote to the Hypershift layer", async () => {
  // The class `0x02` read ignores the layer argument and answers with whichever
  // layer was written last, so a read must never be presented as the Hypershift
  // layer's contents.
  const { client } = fakeViperMini();

  const untouched = await client.readStatus();
  assert.equal(untouched.razerHypershiftMappings, undefined);
  assert.equal(untouched.razerHypershiftWritable, true);

  await client.setButtonMapping("mouse4", "Middle Click", 1);
  const written = await client.readStatus();
  assert.equal(written.razerHypershiftMappings?.mouse4, "Middle Click");
  assert.equal(written.razerHypershiftMappings?.mouse5, undefined);
  assert.equal(written.razerButtonMappings?.mouse4, "Mouse Button 4");
});

test("Viper Mini keeps the Standard cache through a Hypershift write", async () => {
  const { client, sent } = fakeViperMini();

  await client.readStatus();
  await client.setButtonMapping("mouse4", "Middle Click", 1);
  const before = sent.length;
  const status = await client.readStatus();

  const keymapReads = sent.slice(before).filter((packet) => packet[6] === 0x02);
  assert.equal(keymapReads.length, 0);
  assert.equal(status.razerButtonMappings?.mouse4, "Mouse Button 4");
  assert.equal(status.razerHypershiftMappings?.mouse4, "Middle Click");
});

test("Viper Mini re-probes the controls a read missed", async () => {
  // The card showed two rows on hardware because three reads were dropped and
  // the short map was cached. An incomplete probe must not be cached.
  const { client } = fakeViperMini({ droppedReads: 3 });

  const first = await client.readStatus();
  assert.ok(Object.keys(first.razerButtonMappings ?? {}).length < 6);

  const second = await client.readStatus();
  assert.deepEqual(second.razerButtonMappings, ALL_DEFAULT_MAPPINGS);
});

test("Viper Mini reports every control when status is read twice at once", async () => {
  // Two status reads used to interleave their probes and answer each other's
  // reads, leaving one layer with the first few controls and the other with the
  // rest. Only one probe may run at a time.
  const { client } = fakeViperMini();

  const [first, second] = await Promise.all([client.readStatus(), client.readStatus()]);

  assert.deepEqual(first.razerButtonMappings, ALL_DEFAULT_MAPPINGS);
  assert.deepEqual(second.razerButtonMappings, ALL_DEFAULT_MAPPINGS);
});

test("Viper Mini names the wheel-side button's factory DPI action", async () => {
  // A mouse nobody has remapped reads that button as a DPI step, which is
  // a type the mouse-action decoder reports as unknown. Without this the row
  // would vanish on exactly the mice that have never been touched.
  const { client } = fakeViperMini();

  const status = await client.readStatus();

  assert.equal(status.razerButtonMappings?.dpiButton, "DPI Up Wrap");
});

test("Viper Mini still reports a keyboard key left on the wheel-side button", async () => {
  const { client, actions } = fakeViperMini();
  actions.set("0:96", [0x02, 0x02, 0x00, 0x73]);

  const status = await client.readStatus();

  assert.equal(status.razerButtonMappings?.dpiButton, "F24");
});
