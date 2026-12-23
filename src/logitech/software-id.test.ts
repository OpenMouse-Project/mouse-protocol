import assert from "node:assert/strict";
import test from "node:test";
import { LogitechHidppClient } from "../drivers/logitech/hidpp.js";
import { claimSecondarySoftwareId, SECONDARY_SOFTWARE_ID, secondarySoftwareIdClaimed, withSoftwareId } from "./index.js";

test("a second process can claim its own HID++ software ID", () => {
  assert.equal(secondarySoftwareIdClaimed(), false);
  assert.equal(withSoftwareId(0x1a), 0x15);
  claimSecondarySoftwareId();
  assert.equal(secondarySoftwareIdClaimed(), true);
  assert.equal(withSoftwareId(0x1a), 0x10 | SECONDARY_SOFTWARE_ID);
});

test("a process that claimed its own software ID keeps it on every wired request", async () => {
  claimSecondarySoftwareId();
  Object.assign(globalThis, { window: globalThis });
  const ids: number[] = [];
  let receive: ((event: unknown) => void) | undefined;
  const client = new LogitechHidppClient({
    vendorId: 0x046d,
    productId: 0xc099,
    productName: "G502 X",
    opened: true,
    collections: [{ usagePage: 0xff00, usage: 1, children: [] }],
    addEventListener: (_type: string, listener: (event: unknown) => void) => { receive = listener; },
    removeEventListener: () => {},
    open: async () => {},
    close: async () => {},
    sendReport: async (reportId: number, request: Uint8Array) => {
      ids.push(request[2] & 0x0f);
      queueMicrotask(() => receive?.({ reportId, data: new DataView(request.slice().buffer) }));
    },
  } as unknown as HIDDevice) as unknown as { open(): Promise<void>; getFeature(featureId: number): Promise<unknown> };

  await client.open();
  await client.getFeature(0x0003);
  await client.getFeature(0x2201);
  assert.ok(ids.length >= 2);
  assert.deepEqual([...new Set(ids)], [SECONDARY_SOFTWARE_ID]);
});
