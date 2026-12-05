import assert from "node:assert/strict";
import test from "node:test";

import { AttackSharkCompxHidClient } from "./compx-hid.ts";
import { ScyroxHidClient } from "../scyrox/hid.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { SCYROX_HANDSHAKE_KEY, scyroxEncodeHandshake } from "@openmouse/protocol/scyrox";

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

