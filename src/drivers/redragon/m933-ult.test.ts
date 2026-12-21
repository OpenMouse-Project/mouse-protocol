import assert from "node:assert/strict";
import test from "node:test";

import {
  lamzuAtlantisDecodeDpiStageOm76,
  lamzuAtlantisEncodeDpiStageOm76,
  lamzuAtlantisOm76DpiOptions,
} from "@openmouse/protocol/lamzu";
import {
  REDRAGON_COMPX_CID,
  REDRAGON_COMPX_PRODUCTS,
  REDRAGON_COMPX_VENDOR_ID,
  REDRAGON_M933_ULT_MID,
  REDRAGON_M933_ULT_WIRED_PID,
  REDRAGON_M933_ULT_WIRELESS_PID,
  redragonCompxProduct,
} from "@openmouse/protocol/redragon";
import { DEVICE_DRIVERS, createSupportedClient, deviceBrand } from "../registry.ts";
import { RedragonCompxHidClient } from "./m933-ult-hid.ts";

function makeDevice(productId: number): HIDDevice {
  return {
    vendorId: REDRAGON_COMPX_VENDOR_ID,
    productId,
    productName: productId === REDRAGON_M933_ULT_WIRELESS_PID
      ? "2.4G Wireless 8K Receiver"
      : "Redragon M933-ULT",
    collections: [{
      usagePage: 0xff02,
      usage: 0x0002,
      inputReports: [{ reportId: 0x08 }],
      outputReports: [{ reportId: 0x08 }],
      featureReports: [],
      children: [],
    }],
  } as unknown as HIDDevice;
}

test("OM76 DPI codec matches captured M933-ULT flash records across all bands", () => {
  // Captured verbatim from Redragon M933-ULT (3554:fb35) flash 12..31
  const captured: Array<[number[], number]> = [
    [[0x27, 0x27, 0x00, 0x07], 400],
    [[0x4f, 0x4f, 0x00, 0xb7], 800],
    [[0x9f, 0x9f, 0x00, 0x17], 1600],
    [[0xef, 0xef, 0x00, 0x77], 2400],
    [[0x3f, 0x3f, 0x44, 0x93], 3200],
  ];
  for (const [bytes, expected] of captured) {
    assert.deepEqual(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from(bytes)), { x: expected, y: expected });
    assert.deepEqual(lamzuAtlantisEncodeDpiStageOm76(expected), bytes);
  }

  // Verified on hardware write-then-read-back across band boundaries
  const verified: Array<[number, number[]]> = [
    [10, [0x00, 0x00, 0x00, 0x55]],
    [10000, [0xe7, 0xe7, 0xcc, 0xbb]],
    [10100, [0x65, 0x65, 0x22, 0x69]],
    [15000, [0x96, 0x96, 0x22, 0x07]],
    [26000, [0x04, 0x04, 0x66, 0xe7]],
    [30000, [0x2c, 0x2c, 0x66, 0x97]],
    [30200, [0x97, 0x97, 0x33, 0xf4]],
    [32000, [0xa0, 0xa0, 0x33, 0xe2]],
    [45000, [0xe1, 0xe1, 0x33, 0x60]],
  ];
  for (const [dpi, expected] of verified) {
    assert.deepEqual(lamzuAtlantisEncodeDpiStageOm76(dpi), expected);
    assert.deepEqual(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from(expected)), { x: dpi, y: dpi });
  }
});

test("OM76 DPI codec rejects invalid step values, truncated buffers, and bad checksums", () => {
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x27, 0x27, 0x00])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x27, 0x27, 0x00, 0x00])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x27, 0x27, 0x11, 0x16])), null);
  // Out-of-band raw values with valid checksums must decode to null
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0xff, 0xff, 0xcc, 0x8b])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x00, 0x00, 0x22, 0x33])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x64, 0x64, 0x22, 0x6b])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0x96, 0x96, 0x33, 0xf6])), null);
  assert.equal(lamzuAtlantisDecodeDpiStageOm76(Uint8Array.from([0xe2, 0xe2, 0x33, 0x5e])), null);

  for (const bad of [0, 5, 15, 10050, 30100, 45200]) {
    assert.throws(() => lamzuAtlantisEncodeDpiStageOm76(bad));
  }
});

test("OM76 DPI options cover all three step bands cleanly", () => {
  const options = lamzuAtlantisOm76DpiOptions(10, 45000);
  assert.equal(options[0], 10);
  assert.equal(options.includes(10000), true);
  assert.equal(options.includes(10050), false);
  assert.equal(options.includes(10100), true);
  assert.equal(options.includes(30000), true);
  assert.equal(options.includes(30100), false);
  assert.equal(options.includes(30200), true);
  assert.equal(options[options.length - 1], 45000);
  assert.deepEqual(lamzuAtlantisOm76DpiOptions(10250, 10500), [10300, 10400, 10500]);
});

test("Redragon M933-ULT routes uniquely to RedragonCompxHidClient", () => {
  assert.equal(REDRAGON_COMPX_CID, 23);
  assert.equal(REDRAGON_M933_ULT_MID, 47);
  assert.equal(REDRAGON_COMPX_PRODUCTS.get(REDRAGON_M933_ULT_WIRELESS_PID)?.verified, true);
  assert.equal(REDRAGON_COMPX_PRODUCTS.get(REDRAGON_M933_ULT_WIRED_PID)?.verified, true);
  assert.equal(redragonCompxProduct(0x04d9, REDRAGON_M933_ULT_WIRELESS_PID), undefined);

  for (const pid of [REDRAGON_M933_ULT_WIRELESS_PID, REDRAGON_M933_ULT_WIRED_PID]) {
    const device = makeDevice(pid);
    const matches = DEVICE_DRIVERS.filter((driver) => driver.supports(device));
    assert.equal(matches.length, 1);
    const client = createSupportedClient(device);
    assert.ok(client instanceof RedragonCompxHidClient);
    assert.equal(deviceBrand(client), "Redragon");
    assert.equal(client.displayName(), "Redragon M933-ULT");
  }
});
