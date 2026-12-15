import assert from "node:assert/strict";
import test from "node:test";

import { createSupportedClient, deviceBrand } from "../registry.ts";
import { SUPPORTED_HID_FILTERS } from "../vendors.ts";
import { AjazzAj139BluetoothHidClient } from "./aj139-bluetooth-hid.ts";

function fakeDevice(overrides: Partial<HIDDevice> = {}): HIDDevice {
  const refuse = async () => { throw new Error("the HID device must not be touched"); };
  return {
    vendorId: 0x2717,
    productId: 0x32b0,
    productName: "AJ139 V2 MC",
    opened: false,
    collections: [{ usagePage: 0x01, usage: 0x02, children: [], inputReports: [], outputReports: [], featureReports: [] }],
    open: refuse,
    close: refuse,
    sendReport: refuse,
    sendFeatureReport: refuse,
    receiveFeatureReport: refuse,
    addEventListener: () => {},
    removeEventListener: () => {},
    ...overrides,
  } as unknown as HIDDevice;
}

test("AJ139 V2 MC on Bluetooth is identified without touching the HID device", async () => {
  const client = createSupportedClient(fakeDevice());
  assert.ok(client instanceof AjazzAj139BluetoothHidClient);
  assert.equal(deviceBrand(client), "AJAZZ");
  await client.open();
  const status = await client.readStatus();
  await client.close();
  assert.equal(status.brand, "AJAZZ");
  assert.equal(status.name, "AJ139 V2 MC");
  assert.equal(status.connectionDetail, "Bluetooth");
  assert.equal(status.batteryPercent, null);
});

test("another product on the same ids is not claimed", () => {
  assert.equal(createSupportedClient(fakeDevice({ productName: "Some keyboard" })), null);
  assert.equal(createSupportedClient(fakeDevice({ productId: 0x32b1 })), null);
});

test("the Bluetooth id is in the HID filters", () => {
  assert.ok(SUPPORTED_HID_FILTERS.some((f) => f.vendorId === 0x2717 && f.productId === 0x32b0));
});
