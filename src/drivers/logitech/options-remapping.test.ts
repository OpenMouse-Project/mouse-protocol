import assert from "node:assert/strict";
import test from "node:test";

import {
  LOGITECH_PERSISTENT_KEY_MODIFIER,
  LOGITECH_PERSISTENT_MOUSE_BUTTON,
} from "@openmouse/protocol/logitech";
import { LogitechHidppClient } from "./hidpp.ts";
import { decodeOnboardButtonBinding } from "./onboard-profiles.ts";

(globalThis as unknown as { window: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } }).window = {
  setTimeout,
  clearTimeout,
};

const IDX_PERSISTENT = 0x0b;
const IDX_FORCE = 0x0c;
const IDX_SPEED = 0x0d;
const IDX_ANGLE = 0x0e;
const IDX_LEGACY_HIRES = 0x0f;
const IDX_REPROG = 0x0a;

class FakeBoltDevice {
  readonly productId = 0xc548;
  readonly productName = "Logi Bolt Receiver";
  readonly vendorId = 0x046d;
  readonly collections = [
    { usagePage: 0xff00, usage: 0x0001, children: [] },
    { usagePage: 0xff00, usage: 0x0002, children: [] },
  ];
  private listeners = new Map<string, (event: unknown) => void>();
  onRequest: (request: Uint8Array) => Uint8Array | null = () => null;

  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, listener);
  }

  removeEventListener(): void {}
  async open(): Promise<void> {}
  async close(): Promise<void> {}

  emitNotification(reportId: number, payload: number[]): void {
    const data = new Uint8Array(payload);
    this.listeners.get("inputreport")?.({
      reportId,
      data: new DataView(data.buffer),
    });
  }

  async sendReport(reportId: number, data: Uint8Array): Promise<void> {
    const answer = this.onRequest(data.slice());
    if (answer) {
      queueMicrotask(() => {
        this.listeners.get("inputreport")?.({
          reportId,
          data: new DataView(answer.buffer.slice(answer.byteOffset, answer.byteOffset + answer.byteLength)),
        });
      });
    }
  }
}

async function createClient() {
  const device = new FakeBoltDevice();
  const persistent = new Map<number, [number, number, number, number, number]>([
    [0x0053, [0x02, 0x00, 0x08, 0x00, 0x00]], // Back default
    [0x0056, [0x02, 0x00, 0x10, 0x00, 0x00]], // Forward default
  ]);
  const persistentOrder = [0x0053, 0x0056];
  let forceValue = 4630;
  let pointerSpeed = 0x0100;
  let angleSnapping = 0;
  let legacyHiRes = 0;
  let reprogMappedTo = 0x0000; // 0x0000 = default
  let reprogFlags = 0x00;

  const FEATURES: Record<number, number> = {
    0x0003: 0x02,
    0x2201: 0x14,
    0x1b04: IDX_REPROG,
    0x1c00: IDX_PERSISTENT,
    0x19c0: IDX_FORCE,
    0x2205: IDX_SPEED,
    0x2230: IDX_ANGLE,
    0x2120: IDX_LEGACY_HIRES,
  };

  device.onRequest = (request) => {
    const dev = request[0]!;
    const feat = request[1]!;
    const fnByte = request[2]!;
    const fn = fnByte & 0xf0;
    const answer = (data: number[]) => new Uint8Array([dev, feat, fnByte, ...data]);

    if (dev !== 0x02) return new Uint8Array([dev, 0x8f, feat, fnByte, 0x08, 0]);
    if (feat === 0x00) {
      if (fn === 0x00) {
        const fid = (request[3]! << 8) | request[4]!;
        return answer([FEATURES[fid] ?? 0x00, 0x00, 0x02]);
      }
      return answer([0x04, 0x05, request[5] ?? 0]);
    }
    if (feat === IDX_PERSISTENT) {
      if (fn === 0x00) return answer([0x00, 0x07]);
      if (fn === 0x10) return answer([persistentOrder.length]);
      if (fn === 0x20) {
        const cid = persistentOrder[request[3]!] ?? 0;
        return answer([cid >> 8, cid & 0xff]);
      }
      if (fn === 0x30) {
        const cid = (request[3]! << 8) | request[4]!;
        const entry = persistent.get(cid) ?? [0, 0, 0, 0, 0];
        return answer([request[3]!, request[4]!, request[5]!, ...entry]);
      }
      if (fn === 0x40) {
        const cid = (request[3]! << 8) | request[4]!;
        persistent.set(cid, [request[6]!, request[7]!, request[8]!, request[9]!, 0x01]);
        return answer([]);
      }
      if (fn === 0x50) {
        const cid = (request[3]! << 8) | request[4]!;
        persistent.set(cid, cid === 0x0053 ? [0x02, 0x00, 0x08, 0x00, 0x00] : [0x02, 0x00, 0x10, 0x00, 0x00]);
        return answer([]);
      }
    }
    if (feat === IDX_FORCE) {
      if (fn === 0x00) return answer([0x01]);
      if (fn === 0x10) return answer([0x00, 0x01, 0x12, 0x16, 0x18, 0x0e, 0x0e, 0x78]);
      if (fn === 0x20) return answer([forceValue >> 8, forceValue & 0xff]);
      if (fn === 0x30) {
        forceValue = (request[4]! << 8) | request[5]!;
        return answer([]);
      }
    }
    if (feat === IDX_SPEED) {
      if (fn === 0x00) return answer([pointerSpeed >> 8, pointerSpeed & 0xff]);
      if (fn === 0x10) {
        pointerSpeed = (request[3]! << 8) | request[4]!;
        return answer([]);
      }
    }
    if (feat === IDX_ANGLE) {
      if (fn === 0x00) return answer([angleSnapping]);
      if (fn === 0x10) {
        angleSnapping = request[3]!;
        return answer([]);
      }
    }
    if (feat === IDX_LEGACY_HIRES) {
      if (fn === 0x00) return answer([legacyHiRes]);
      if (fn === 0x10) {
        legacyHiRes = request[3]!;
        return answer([]);
      }
    }
    if (feat === IDX_REPROG) {
      if (fn === 0x00) return answer([1]);
      if (fn === 0x10) return answer([0x00, 0xc3, 0x00, 0x9c, 0x31, 0x00, 0x02, 0x03, 0x05]);
      if (fn === 0x20) {
        return answer([0x00, 0xc3, reprogFlags, reprogMappedTo >> 8, reprogMappedTo & 0xff, 0x00]);
      }
      if (fn === 0x30) {
        const writtenFlags = request[5]!;
        if ((writtenFlags & 0x02) !== 0) {
          reprogFlags = (writtenFlags & 0x01) !== 0 ? reprogFlags | 0x01 : reprogFlags & ~0x01;
        }
        const target = (request[6]! << 8) | request[7]!;
        if (target !== 0) reprogMappedTo = target === 0x00c3 ? 0x0000 : target;
        return answer([]);
      }
    }
    return answer([0x00]);
  };

  const client = new LogitechHidppClient(device as unknown as HIDDevice);
  await client.open();
  await client.resolveDeviceIndex();
  return { client, device };
}

test("0x1C00 reads, writes, confirms, and resets persistent onboard button remaps", async () => {
  const { client } = await createClient();
  assert.equal(await client.readPersistentButtonCapabilities(), 0x0007);

  const initial = await client.readPersistentButtons();
  assert.equal(initial.length, 2);
  assert.equal(initial[0]!.name, "Back");
  assert.equal(initial[0]!.label, "Back");

  const updated = await client.setPersistentButtonAction(0x0053, {
    kind: "key",
    usage: 0x06,
    modifiers: LOGITECH_PERSISTENT_KEY_MODIFIER.leftCtrl,
  });
  assert.equal(updated.label, "Ctrl+C");
  assert.equal(updated.remapped, true);

  const mouseUpdated = await client.setPersistentButtonAction(0x0056, {
    kind: "mouse",
    buttonMask: LOGITECH_PERSISTENT_MOUSE_BUTTON.middle,
  });
  assert.equal(mouseUpdated.label, "Middle Click");

  const reset = await client.resetPersistentButtonAction(0x0053);
  assert.equal(reset?.label, "Back");
  assert.equal(reset?.remapped, false);
});

test("0x1B04 restores a button whose firmware reports default as 0x0000 and delivers diverted events", async () => {
  const { client, device } = await createClient();

  const buttons = await client.readButtons();
  assert.equal(buttons[0]!.mappedTo, 0x00c3);

  // Restoring to self succeeds even when firmware stores/returns 0x0000
  const restored = await client.setButtonMapping(0x00c3, 0x00c3);
  assert.equal(restored[0]!.mappedTo, 0x00c3);

  const seenButtons: number[][] = [];
  const seenMoves: Array<{ dx: number; dy: number }> = [];
  const offButtons = client.onDivertedButtons((ids) => seenButtons.push(ids));
  const offMove = client.onDivertedRawXy((delta) => seenMoves.push(delta));

  await client.setButtonDiversion(0x00c3, { diverted: true, rawXy: true });
  device.emitNotification(0x11, [0x02, IDX_REPROG, 0x00, 0x00, 0xc3, 0x00, 0x00]);
  device.emitNotification(0x11, [0x02, IDX_REPROG, 0x10, 0x00, 0x05, 0xff, 0xfb]);

  // Event 0x00 delivered; event 0x01 has function nibble 0x01 (report[2] === 0x01)
  device.emitNotification(0x11, [0x02, IDX_REPROG, 0x01, 0x00, 0x05, 0xff, 0xfb]);

  assert.deepEqual(seenButtons, [[0x00c3]]);
  assert.deepEqual(seenMoves, [{ dx: 5, dy: -5 }]);
  offButtons();
  offMove();
});

test("Logitech Options features 0x19C0, 0x2205, 0x2230, and 0x2120 round-trip with read-back", async () => {
  const { client } = await createClient();

  const forceButtons = await client.readForceButtons();
  assert.equal(forceButtons.length, 1);
  assert.equal(forceButtons[0]!.currentForce, 4630);
  assert.equal(await client.setForceButton(0, 5000), 5000);
  await assert.rejects(() => client.setForceButton(0, 9000), /between 3704 and 6158/);

  assert.equal(await client.readPointerSpeed(), 256);
  assert.equal(await client.setPointerSpeed(320), 320);

  assert.equal(await client.readAngleSnapping(), false);
  assert.equal(await client.setAngleSnapping(true), true);

  // 0x2120 fallback when 0x2121 is absent
  assert.equal(await client.setHiResScroll(true), true);
});

test("0x8100 onboard button decoder names keyboard shortcuts, media keys, macros, and newer opcodes", () => {
  assert.deepEqual(decodeOnboardButtonBinding([0x80, 0x02, 0x01, 0x06]), {
    kind: "keyboard",
    key: 0x06,
    modifiers: 0x01,
    label: "Ctrl+C",
  });
  assert.deepEqual(decodeOnboardButtonBinding([0x80, 0x03, 0x00, 0xe9]), {
    kind: "consumer",
    usage: 0x00e9,
    label: "Volume Up",
  });
  assert.deepEqual(decodeOnboardButtonBinding([0x00, 0x03, 0x06, 0x00]), {
    kind: "macro",
    button: 3,
    sector: 6,
    offset: 0,
    label: "Macro (sector 6)",
  });
  assert.deepEqual(decodeOnboardButtonBinding([0x90, 0x11, 0x00, 0x00]), {
    kind: "action",
    action: "Scroll up",
  });
});
