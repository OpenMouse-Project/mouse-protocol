import assert from "node:assert/strict";
import test from "node:test";

import { AttackSharkCompxHidClient } from "./compx-hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";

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

test("Attack Shark CompX profile claims its exact wired name and generic receiver", () => {
  const wired = device(0xf515, "RS3 Ultra");
  const receiver = device(0xf517, "ATTACK SHARK Mouse");

  assert.equal(AttackSharkCompxHidClient.isSupported(wired), true);
  assert.equal(AttackSharkCompxHidClient.isSupported(receiver), true);
  assert.equal(new AttackSharkCompxHidClient(wired).displayName(), "Attack Shark RS3 Ultra");
  assert.equal(new AttackSharkCompxHidClient(receiver).displayName(), "Attack Shark Mouse");
});

test("the registry routes Attack Shark CompX devices to an Attack Shark profile", () => {
  for (const candidate of [device(0xf515, "RS3 Ultra"), device(0xf517, "ATTACK SHARK Mouse")]) {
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
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);
});

test("the generic Attack Shark receiver does not assume RS3-only DPI or lift-off settings", () => {
  const client = new AttackSharkCompxHidClient(device(0xf517, "ATTACK SHARK Mouse"));
  assert.equal(client.maxDpi(), 50000);
  assert.equal(client.getDpiOptions().at(-1), 50000);
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000, 2000, 4000, 8000]);
});

test("unverified Attack Shark controls refuse writes instead of using Scyrox behavior", async () => {
  const client = new AttackSharkCompxHidClient(device(0xf515, "RS3 Ultra"));
  await assert.rejects(client.setButtonMapping("M4", "Forward"), /not yet verified/);
  await assert.rejects(client.setDpiStageColor(0, "#ff0000"), /not yet verified/);
  await assert.rejects(client.setDebounceTime(5), /not yet verified/);
  await assert.rejects(client.setProfile(1), /not yet verified/);
});
