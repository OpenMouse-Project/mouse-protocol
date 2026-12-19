import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

import { claimSecondarySoftwareId } from "../../logitech/index.ts";
import { LogitechReceiverEndpoint, LogitechReceiverTimeoutError, LogitechSharedReceiver } from "./shared-receiver.ts";

class FakeReceiver extends EventTarget implements HIDDevice {
  vendorId = 0x046d;
  productId = 0xc547;
  productName = "USB Receiver";
  opened = false;
  opens = 0;
  closes = 0;
  listeners = 0;
  collections = [{
    usagePage: 0xff00, usage: 1, children: [],
    inputReports: [], outputReports: [{ reportId: 0x10, items: [] }, { reportId: 0x11, items: [] }], featureReports: [],
  }];
  sent: Array<{ id: number; body: Uint8Array }> = [];

  async open() { this.opens += 1; this.opened = true; }
  async close() { this.closes += 1; this.opened = false; }
  async sendReport(id: number, data: Uint8Array) { this.sent.push({ id, body: data.slice() }); }
  async sendFeatureReport(): Promise<never> { throw new Error("unexpected report"); }
  async receiveFeatureReport(): Promise<never> { throw new Error("unexpected report"); }

  override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    this.listeners += 1;
    super.addEventListener(type, listener);
  }

  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    this.listeners -= 1;
    super.removeEventListener(type, listener);
  }

  input(id: 0x10 | 0x11, values: number[], padded = true) {
    const bytes = new Uint8Array(padded ? (id === 0x10 ? 6 : 19) : values.length);
    bytes.set(values);
    this.dispatchEvent(Object.assign(new Event("inputreport"), { device: this, reportId: id, data: new DataView(bytes.buffer) }));
  }
}

function short(slot: number) {
  return Uint8Array.of(slot, 3, 0x15, 0, 0, 0);
}

test("connection notifications cannot consume the reply to feature 0x41", async (t) => {
  const hardware = new FakeReceiver();
  const links: unknown[] = [];
  const receiver = new LogitechSharedReceiver(hardware, [], link => links.push(link));
  t.after(() => receiver.close());
  const endpoint = new LogitechReceiverEndpoint(receiver, 1, "Mouse");
  await endpoint.open();
  for (const fn of [0x10, 0x00]) {
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const request = endpoint.request(0x10, Uint8Array.of(1, 0x41, fn | 5, 0, 0, 0), 350);
      await setImmediate();
      const address = hardware.sent.at(-1)?.body[2];
      assert.ok(address !== undefined && address !== 0x11 && address !== 0x0c);
      hardware.input(0x10, [1, 0x41, fn === 0x10 ? 0x11 : 0x0c, 0xa2, 0x99, 0x40]);
      hardware.input(0x10, [1, 0x41, address, 0x2a]);
      assert.equal((await request)[3], 0x2a);
    }
  }
  assert.equal(links.length, 30);
});

test("shared receiver serializes commands and delivers only same-slot notifications and exact replies", async (t) => {
  const hardware = new FakeReceiver();
  const links: unknown[] = [];
  const receiver = new LogitechSharedReceiver(hardware, [], link => links.push(link));
  t.after(() => receiver.close());
  const mouse = new LogitechReceiverEndpoint(receiver, 1, "Mouse");
  const keyboard = new LogitechReceiverEndpoint(receiver, 2, "Keyboard");
  await Promise.all([mouse.open(), keyboard.open()]);
  const events: Array<[number, number]> = [];
  for (const endpoint of [mouse, keyboard]) {
    endpoint.addEventListener("inputreport", event => events.push([event.device === endpoint ? endpoint.slot : -1, event.data.getUint8(4)]));
  }

  const first = mouse.request(0x10, short(1), 1000);
  const second = keyboard.request(0x11, new Uint8Array([...short(2), ...new Uint8Array(13)]), 1000);
  await setImmediate();
  assert.equal(hardware.opens, 1);
  assert.equal(hardware.listeners, 1);
  assert.equal(hardware.sent.length, 1);
  const firstAddress = hardware.sent[0].body[2];
  hardware.input(0x11, [2, 0x0e, 0, 0, 100]);
  hardware.input(0x10, [2, 0x41, 0x11, 0x61, 0xb6, 0x40]);
  hardware.input(0x10, [2, 0x41, 0x11, 0xa1, 0xb6, 0x40]);
  hardware.input(0x10, [2, 3, firstAddress, 0x32]);
  hardware.input(0x10, [1, 4, firstAddress, 0x33]);
  hardware.input(0x11, [1, 3, firstAddress, 0x34], false);
  assert.equal(hardware.sent.length, 1);
  hardware.input(0x11, [1, 3, firstAddress, 0x35]);
  assert.equal((await first)[3], 0x35);

  await setImmediate();
  const secondAddress = hardware.sent[1].body[2];
  hardware.input(0x10, [1, 8, 0, 0, 25]);
  hardware.input(0x10, [2, 3, firstAddress, 0x36]);
  hardware.input(0x10, [2, 0xff, 4, secondAddress, 7]);
  hardware.input(0x10, [2, 3, secondAddress, 0x37]);
  assert.equal((await second)[3], 0x37);
  assert.deepEqual(events, [[2, 100], [1, 25]]);
  assert.deepEqual(links, [{ index: 2, wpid: 0x40b6, online: false }, { index: 2, wpid: 0x40b6, online: true }]);
});

test("timeouts and cancellation leave the other slot and physical lease usable", async (t) => {
  const hardware = new FakeReceiver();
  const receiver = new LogitechSharedReceiver(hardware, [], () => undefined);
  t.after(() => receiver.close());
  const mouse = new LogitechReceiverEndpoint(receiver, 1, "Mouse");
  const keyboard = new LogitechReceiverEndpoint(receiver, 2, "Keyboard");
  await Promise.all([mouse.open(), keyboard.open()]);
  await assert.rejects(keyboard.request(0x10, short(2), 5), LogitechReceiverTimeoutError);
  const expiredAddress = hardware.sent[0].body[2];

  const obsolete = keyboard.request(0x10, short(2), 1000);
  const canceled = assert.rejects(obsolete, /offline/);
  const queued = assert.rejects(keyboard.request(0x10, short(2), 1000), /offline/);
  const surviving = mouse.request(0x10, short(1), 1000);
  await setImmediate();
  keyboard.setOnline(false);
  await Promise.all([canceled, queued]);
  await keyboard.close();
  assert.equal(hardware.closes, 0);

  await setImmediate();
  assert.deepEqual(hardware.sent.map(({ body }) => body[0]), [2, 2, 1]);
  hardware.input(0x10, [1, 3, hardware.sent[2].body[2], 0x55]);
  assert.equal((await surviving)[3], 0x55);
  keyboard.setOnline(true);
  await keyboard.open();
  const reopened = keyboard.request(0x10, short(2), 1000);
  await setImmediate();
  hardware.input(0x10, [2, 3, expiredAddress, 0x66]);
  hardware.input(0x10, [2, 3, hardware.sent[3].body[2], 0x77]);
  assert.equal((await reopened)[3], 0x77);
  assert.equal(hardware.opens, 1);
  assert.equal(hardware.listeners, 1);
  await receiver.close();
  assert.equal(hardware.closes, 1);
  assert.equal(hardware.listeners, 0);
});

test("a claimed software ID waits for its timed-out address instead of failing", async (t) => {
  claimSecondarySoftwareId();
  const hardware = new FakeReceiver();
  const receiver = new LogitechSharedReceiver(hardware, [], () => undefined);
  t.after(() => receiver.close());
  const mouse = new LogitechReceiverEndpoint(receiver, 1, "Mouse");
  await mouse.open();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const first = assert.rejects(mouse.request(0x10, short(1), 5), LogitechReceiverTimeoutError);
  for (let step = 0; step < 5; step += 1) await setImmediate();
  t.mock.timers.tick(5);
  await first;
  const retry = mouse.request(0x10, short(1), 1000);
  await setImmediate();
  assert.equal(hardware.sent.length, 1);
  t.mock.timers.tick(6001);
  for (let step = 0; step < 5; step += 1) await setImmediate();
  assert.equal(hardware.sent.length, 2);
  assert.equal(hardware.sent[1].body[2], 0x1f);
  hardware.input(0x10, [1, 3, 0x1f, 0x42]);
  assert.equal((await retry)[3], 0x42);
});
