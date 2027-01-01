import assert from "node:assert/strict";
import test from "node:test";

import {
  RAZER_PRODUCTS,
  RAZER_PRODUCT_IDS,
  RATES_1K,
  RATES_8K,
} from "@openmouse/protocol/razer-devices";
import {
  RAZER_PACKET_LENGTH,
  RAZER_STATUS,
  RAZER_TRANSACTION_ID,
  RAZER_TRANSACTION_ID_FF,
  RAZER_TRANSACTION_ID_3F,
  razerChecksum,
  razerSetExtendedPollingCommand,
  razerSetLegacyPollingCommand,
} from "@openmouse/protocol/razer";
import { VIPER_MINI_PRODUCT_ID } from "./viper-mini-hid.ts";
import { VIPER_V4_PRO_PRODUCTS } from "./viper-v4-pro-hid.ts";
import { COBRA_PRODUCT_ID } from "./cobra-hid.ts";

interface VerifiedProfile {
  model: string;
  wireless: boolean;
  maxDpi: number;
  transactionId: number;
  rates: readonly number[];
  highRate: boolean;
}

/**
 * The models the driver already treated as verified before the OpenRazer
 * registry was added. `highRatePolling` was read off `wireless` back then, so
 * these seven also pin that the refactor changed no behaviour — see the
 * separate test below, which is a claim about *these* products rather than
 * about verified products in general.
 */
const REFACTOR_BASELINE: ReadonlyArray<[number, VerifiedProfile]> = [
  [0x00a5, { model: "Viper V2 Pro", wireless: false, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: false }],
  [0x00a6, { model: "Viper V2 Pro", wireless: true, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: true }],
  [0x00c0, { model: "Viper V3 Pro", wireless: false, maxDpi: 35000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: false }],
  [0x00c1, { model: "Viper V3 Pro", wireless: true, maxDpi: 35000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_8K, highRate: true }],
  [0x006e, { model: "DeathAdder Essential", wireless: false, maxDpi: 6400, transactionId: RAZER_TRANSACTION_ID_3F, rates: RATES_1K, highRate: false }],
  [0x0071, { model: "DeathAdder Essential White Edition", wireless: false, maxDpi: 6400, transactionId: RAZER_TRANSACTION_ID_3F, rates: RATES_1K, highRate: false }],
  [0x0098, { model: "DeathAdder Essential (2021)", wireless: false, maxDpi: 6400, transactionId: RAZER_TRANSACTION_ID_3F, rates: RATES_1K, highRate: false }],
];

/** Models promoted by a hardware report since. */
const VERIFIED_SINCE: ReadonlyArray<[number, VerifiedProfile]> = [
  // Reported against the stock HyperSpeed receiver: the extended polling
  // command is refused as unsupported, and 125/500/1000 Hz each round-tripped
  // on the legacy one.
  [0x00b8, { model: "Viper V3 HyperSpeed", wireless: true, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: false }],
  // Mouse Dock Pro with a Naga V2 Pro paired: settings passthrough on `0x1f`,
  // and polling rates discovered from which command the paired mouse answers.
  [0x00a4, { model: "Mouse Dock Pro", wireless: true, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: true }],
  // Naga V2 Pro (firmware 1.3): fixed 1 kHz ladder on cable and stock receiver;
  // also the paired mouse used to verify Dock Pro passthrough.
  [0x00a7, { model: "Naga V2 Pro (Wired)", wireless: false, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: false }],
  [0x00a8, { model: "Naga V2 Pro", wireless: true, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: true }],
  // DeathAdder V3 Pro (firmware 2.1) on the stock HyperSpeed receiver: the
  // legacy polling command changes the measured report rate (124 Hz at 125,
  // 842 Hz peak at 1000), and DPI, auto sleep and low power all persisted
  // across a reconnect and a power cycle.
  [0x00b7, { model: "DeathAdder V3 Pro", wireless: true, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: false }],
  // Same mouse over the cable, same session: 13/13 writes persisted, 126 Hz
  // peak measured at 125, battery reports "Charging".
  [0x00b6, { model: "DeathAdder V3 Pro (Wired)", wireless: false, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: false }],
  // Diamondback Chroma (firmware 1.0) over the cable through OpenMouse Bridge:
  // answers on `0xff`, and DPI and legacy polling each round-tripped.
  [0x004c, { model: "Diamondback Chroma", wireless: false, maxDpi: 16000, transactionId: RAZER_TRANSACTION_ID_FF, rates: RATES_1K, highRate: false }],
  // Naga V2 HyperSpeed (firmware 1.1) on the stock receiver: extended polling
  // refused, and DPI, legacy polling, auto sleep and low power each survived a
  // power cycle.
  [0x00b4, { model: "Naga V2 HyperSpeed", wireless: true, maxDpi: 30000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_1K, highRate: false }],
  // Basilisk V4 Pro (firmware 1.01) on cable (`0x00e2`) and HyperSpeed Gen-2
  // receiver (`0x00e3`) over `MI_03` (`0x0c:0x01` feature report 0): 50k DPI
  // stages, 8 kHz extended polling with 0x01 commit, HyperScroll Gen-2
  // (`02/b0`/`02/30`), Underglow (`0x0a`), symmetric & asymmetric lift-off,
  // sleep, low power, and all 14 buttons via class 0x02.
  [0x00e2, { model: "Basilisk V4 Pro", wireless: false, maxDpi: 50000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_8K, highRate: true }],
  [0x00e3, { model: "Basilisk V4 Pro", wireless: true, maxDpi: 50000, transactionId: RAZER_TRANSACTION_ID, rates: RATES_8K, highRate: true }],
  // Viper Ultimate (firmware "Mouse 1.6") on the stock dongle over native
  // hidapi: the status read returned battery, DPI and the 125/500/1000
  // ladder on `0x3f`; the extended polling command was refused as
  // unsupported, and 1000 Hz written on the legacy command read back.
  [0x007b, { model: "Viper Ultimate", wireless: true, maxDpi: 20_000, transactionId: RAZER_TRANSACTION_ID_3F, rates: RATES_1K, highRate: false }],
];

const VERIFIED = [...REFACTOR_BASELINE, ...VERIFIED_SINCE];

/**
 * Products a hardware report has actually covered.
 *
 * Deliberately smaller than REFACTOR_BASELINE: the DeathAdder Essential family
 * shipped with the driver but TESTING.md has always listed it as "not yet
 * hardware-tested", so it is pinned like the others without claiming to be
 * verified.
 */
const HARDWARE_VERIFIED: readonly number[] = [0x00a4, 0x00a5, 0x00a6, 0x00a7, 0x00a8, 0x00c0, 0x00c1, 0x00b8, 0x00b7, 0x00b6, 0x004c, 0x00b4, 0x00e2, 0x00e3, 0x007b];

test("every pinned product keeps exactly the profile it was given", () => {
  // A silent change to any of these would only show up on hardware, which is
  // the one place this project cannot re-run on demand.
  for (const [productId, expected] of VERIFIED) {
    const product = RAZER_PRODUCTS.get(productId);
    assert.ok(product, `0x${productId.toString(16)} is missing from the registry`);
    assert.equal(product.model, expected.model);
    assert.equal(product.wireless, expected.wireless);
    assert.equal(product.maxDpi, expected.maxDpi);
    assert.equal(product.transactionId, expected.transactionId);
    assert.deepEqual([...product.pollingRates], [...expected.rates]);
    assert.equal(product.highRatePolling, expected.highRate);
  }
});

test("splitting the polling command off `wireless` changed nothing for the models that predate it", () => {
  // The driver used to choose the polling command with `isWireless()`. For the
  // seven products that existed then the two must still agree, or the refactor
  // silently moved one of them onto the other encoding.
  for (const [productId, expected] of REFACTOR_BASELINE) {
    const product = RAZER_PRODUCTS.get(productId);
    assert.equal(product?.highRatePolling, product?.wireless, `0x${productId.toString(16)}`);
    assert.equal(product?.highRatePolling, expected.highRate);
  }
});

test("a wireless model can still answer only the legacy polling command", () => {
  // The reason the two are separate fields. 0x00b8 is wireless and refuses the
  // extended command; 0x00a6 is wireless, tops out at 1000 Hz too, and accepts
  // it. Neither the transport group nor the rate ceiling predicts which, so a
  // rule inferred from either would be wrong about one of these two.
  const hyperSpeed = RAZER_PRODUCTS.get(0x00b8);
  const viperV2 = RAZER_PRODUCTS.get(0x00a6);
  assert.equal(hyperSpeed?.wireless, true);
  assert.equal(hyperSpeed?.highRatePolling, false);
  assert.equal(viperV2?.wireless, true);
  assert.equal(viperV2?.highRatePolling, true);
  // Same ceiling, opposite encoding: the rate list cannot be what decides.
  assert.deepEqual([...hyperSpeed?.pollingRates ?? []], [...viperV2?.pollingRates ?? []]);
});

test("the DeathAdder V3 Pro receiver writes polling on the legacy command", () => {
  // Reported on hardware: the extended command was accepted and read back at
  // every rate, while the measured report rate never left 1000 Hz. The stock
  // receiver this model ships with has a 1000 Hz ceiling, so an encoding built
  // around 8000 was addressing a range the hardware does not have.
  const receiver = RAZER_PRODUCTS.get(0x00b7);
  assert.equal(receiver?.wireless, true);
  assert.equal(receiver?.highRatePolling, false);
  // The legacy encoding has to reach every rate still offered, or the fix
  // trades a silent no-op for a visible failure.
  for (const rate of receiver?.pollingRates ?? []) {
    assert.doesNotThrow(() => razerSetLegacyPollingCommand(rate));
  }
});

test("every Basilisk V3 Pro receiver writes polling on the legacy command at up to 1000 Hz", () => {
  for (const productId of [0x00ab, 0x00cd, 0x00d7]) {
    const receiver = RAZER_PRODUCTS.get(productId);
    assert.equal(receiver?.wireless, true, `0x${productId.toString(16)}`);
    assert.equal(receiver?.highRatePolling, false, `0x${productId.toString(16)}`);
    assert.deepEqual(receiver?.pollingRates, RATES_1K, `0x${productId.toString(16)}`);
    for (const rate of receiver?.pollingRates ?? []) {
      assert.doesNotThrow(() => razerSetLegacyPollingCommand(rate));
    }
  }
  assert.equal(RAZER_PRODUCTS.get(0x00cd)?.maxDpi, RAZER_PRODUCTS.get(0x00cc)?.maxDpi);
  assert.equal(RAZER_PRODUCTS.get(0x00d7)?.maxDpi, RAZER_PRODUCTS.get(0x00d6)?.maxDpi);
});

test("the wired DeathAdder V3 writes polling on the extended command", () => {
  // Reported on hardware: the legacy read `00/85` answered with status 0x05
  // (not supported) and the extended read `00/c0` answered 8000/4, so the mouse
  // was running at 2000 Hz while this row still capped the picker at 1000.
  const wired = RAZER_PRODUCTS.get(0x00b2);
  assert.equal(wired?.wireless, false);
  assert.equal(wired?.highRatePolling, true);
  // Both writes stay on 0x1f. The dongle's commit uses 0xff; copying that
  // here would address a transaction this mouse does not use for the commit.
  assert.equal(wired?.extendedPollingCommitTransactionId, RAZER_TRANSACTION_ID);
  // The rate the hardware was found at has to survive the round trip, or the
  // picker offers a value the mouse is already sitting at and cannot be set to.
  assert.ok(wired?.pollingRates.includes(2000));
  for (const rate of wired?.pollingRates ?? []) {
    assert.doesNotThrow(() => razerSetExtendedPollingCommand(rate));
  }
});

test("the DeathAdder V2 Pro receiver writes polling on the legacy command", () => {
  const wireless = RAZER_PRODUCTS.get(0x007d);
  assert.equal(wireless?.highRatePolling, false);
  assert.deepEqual(wireless?.pollingRates, RATES_1K);
});

test("the Viper Ultimate receiver writes polling on the legacy command", async () => {
  // Reported on hardware over native hidapi: the extended command was
  // refused as unsupported, and 1000 Hz written on the legacy command read
  // back. The status read also returned firmware, battery and the ladder.
  const wireless = RAZER_PRODUCTS.get(0x007b);
  assert.equal(wireless?.highRatePolling, false);
  assert.deepEqual(wireless?.pollingRates, RATES_1K);

  Object.assign(globalThis, { window: globalThis });
  const { RazerHidClient } = await import("./hid.ts");
  const sent: Uint8Array[] = [];
  let pending = new Uint8Array(RAZER_PACKET_LENGTH);
  const fakeReceiver = {
    vendorId: 0x1532,
    productId: 0x007b,
    productName: "Razer Viper Ultimate",
    opened: true,
    collections: [{ usagePage: 0x01, usage: 0x02, children: [], featureReports: [], inputReports: [], outputReports: [] }],
    open: async () => {},
    close: async () => {},
    sendFeatureReport: async (_reportId: number, data: Uint8Array) => {
      sent.push(data);
      const packet = new Uint8Array(RAZER_PACKET_LENGTH);
      packet[0] = RAZER_STATUS.ok;
      packet[1] = RAZER_TRANSACTION_ID_3F;
      packet[5] = 0x01;
      packet[6] = data[6]!;
      packet[7] = data[7]!;
      // The legacy read returns the divisor last written on the legacy write.
      packet[8] = data[7] === 0x85 ? 0x01 : (data[8] ?? 0x01);
      packet[88] = razerChecksum(packet);
      pending = packet;
    },
    receiveFeatureReport: async () => new DataView(pending.buffer.slice(0)),
  } as unknown as HIDDevice;
  const client = new RazerHidClient(fakeReceiver);
  assert.equal(await client.setPollingRate(1000), 1000);
  const write = sent.find((packet) => packet[6] === 0x00 && packet[7] === 0x05);
  assert.ok(write, "legacy polling write");
  assert.equal(write[1], RAZER_TRANSACTION_ID_3F);
  assert.equal(write[8], 0x01);
  assert.ok(sent.some((packet) => packet[6] === 0x00 && packet[7] === 0x85), "legacy polling read-back");
  assert.ok(!sent.some((packet) => packet[6] === 0x00 && (packet[7] === 0x40 || packet[7] === 0xc0)), "no extended polling command");
});

test("the wireless Viper V3 Pro commits polling with selector 0x01", () => {
  // Issue #228: the extended write applied live but the rate reverted after the
  // mouse powered off. OpenRazer sends a second selector-`0x01` write on `0x1f`
  // for `VIPER_V3_PRO_WIRELESS`; the wired id is not in that list and keeps the
  // single write.
  const wireless = RAZER_PRODUCTS.get(0x00c1);
  assert.equal(wireless?.highRatePolling, true);
  assert.equal(wireless?.extendedPollingCommitTransactionId, RAZER_TRANSACTION_ID);
  assert.equal(RAZER_PRODUCTS.get(0x00c0)?.extendedPollingCommitTransactionId, undefined);
});

test("the standalone HyperPolling dongle exposes 8 kHz and its two-step commit", () => {
  const dongle = RAZER_PRODUCTS.get(0x00b3);
  assert.equal(dongle?.model, "HyperPolling Wireless Dongle");
  assert.equal(dongle?.wireless, true);
  assert.equal(dongle?.highRatePolling, true);
  assert.deepEqual([...dongle?.pollingRates ?? []], [...RATES_8K]);
  assert.equal(dongle?.transactionId, RAZER_TRANSACTION_ID);
  assert.equal(dongle?.extendedPollingCommitTransactionId, RAZER_TRANSACTION_ID_FF);
});

test("the Viper V3 Pro SE pair matches the reference without inheriting the V3 Pro's evidence", () => {
  const wired = RAZER_PRODUCTS.get(0x00de);
  const wireless = RAZER_PRODUCTS.get(0x00df);

  // The SE is a protocol variant, so it shares the V3 Pro's transport, sensor
  // ceiling and transaction id.
  for (const product of [wired, wireless]) {
    assert.equal(product?.transport, "viper-receiver");
    assert.equal(product?.maxDpi, 35_000);
    assert.equal(product?.hasBattery, true);
    // Neither has been connected, so neither may claim the V3 Pro's flags: the
    // lift-off read cannot distinguish "no feature" from "Low", and `verified`
    // gates the "untested model" label and the strict battery read.
    assert.equal(product?.verified, false);
    assert.equal(product?.liftOff, false);
    assert.equal(product?.asymmetricLiftOff, false);
  }

  // Both rows are on the legacy polling command. The wired one always was; the
  // wireless one started on the 8 kHz ladder from OpenRazer's SE class until a
  // capture on the stock HyperSpeed receiver answered the extended read with
  // status 0x05 (not supported) and the legacy read with a divisor of 1.
  //
  // Do not restore RATES_8K here from the reference. The 8 kHz ceiling belongs
  // to the HyperPolling dongle, which is a different receiver and a different
  // product id.
  assert.deepEqual([...wired?.pollingRates ?? []], [...RATES_1K]);
  assert.deepEqual([...wireless?.pollingRates ?? []], [...RATES_1K]);
  assert.equal(wired?.wireless, false);
  assert.equal(wireless?.wireless, true);
  assert.equal(wired?.highRatePolling, false);
  assert.equal(wireless?.highRatePolling, false);
});

test("no product asks for a rate its polling command cannot encode", () => {
  // `highRatePolling` picks the encoding and `pollingRates` picks the values
  // offered; they are set independently, so nothing stops a product asking for
  // 8000 Hz through an encoding whose ceiling is 1000.
  for (const [productId, product] of RAZER_PRODUCTS) {
    const encode = product.highRatePolling ? razerSetExtendedPollingCommand : razerSetLegacyPollingCommand;
    for (const rate of product.pollingRates) {
      assert.doesNotThrow(
        () => encode(rate),
        `0x${productId.toString(16).padStart(4, "0")} ${product.model} cannot encode ${rate} Hz`,
      );
    }
  }
});

test("only models connected by this project claim to be verified", () => {
  // `verified` drives the "untested model" label and whether a failed battery
  // read is fatal, so it must mean "someone plugged one in", not "shipped for
  // a while".
  const verified = RAZER_PRODUCT_IDS.filter((id) => RAZER_PRODUCTS.get(id)?.verified === true);
  assert.deepEqual([...verified].sort(), [...HARDWARE_VERIFIED].sort());
});

test("the DeathAdder Essential family does not claim to be tested", () => {
  // TESTING.md carries it under "not yet hardware-tested", and an earlier
  // revision of the registry contradicted that.
  for (const productId of [0x006e, 0x0071, 0x0098]) {
    assert.equal(RAZER_PRODUCTS.get(productId)?.verified, false, `0x${productId.toString(16)}`);
  }
});

test("lift-off is only offered where the mouse is known to have it", () => {
  // A model without lift-off can still answer 0x0b/0x85: the Basilisk X
  // HyperSpeed replies status 0x02 with zeros, which decode as "Low". Offering
  // the control on a successful read gave a picker where Medium was silently
  // ignored and High was refused, on a mouse with no lift-off control at all.
  const offered = RAZER_PRODUCT_IDS.filter((id) => RAZER_PRODUCTS.get(id)?.liftOff === true);
  assert.deepEqual(offered.sort(), [0x00a5, 0x00a6, 0x00b8, 0x00c0, 0x00c1, 0x00e2, 0x00e3]);
  for (const id of offered) {
    assert.equal(RAZER_PRODUCTS.get(id)?.verified, true, `0x${id.toString(16)} offers lift-off without being verified`);
  }
});

test("the asymmetric pair is never armed without the tracking control", () => {
  // The pair write is a superset: `setLiftOff` reads the same 0x0b/0x85 reply
  // back, so a product claiming the pair but not the level would probe a
  // command whose reply it does not trust.
  for (const [productId, product] of RAZER_PRODUCTS) {
    if (!product.asymmetricLiftOff) continue;
    assert.equal(product.liftOff, true, `0x${productId.toString(16)} claims the pair but not the level`);
  }
});

test("the asymmetric lift-off write probe is only armed where it was confirmed", () => {
  // Establishing the mode is a write, so an unverified model must not be sent
  // one during an ordinary status read.
  const armed = RAZER_PRODUCT_IDS.filter((id) => RAZER_PRODUCTS.get(id)?.asymmetricLiftOff === true);
  assert.deepEqual(armed.sort(), [0x00a5, 0x00a6, 0x00c0, 0x00c1, 0x00e2, 0x00e3]);
  for (const id of armed) assert.equal(RAZER_PRODUCTS.get(id)?.verified, true);
});

test("button mapping is only offered on connections where class 0x02 answered", () => {
  // Gated per product id and per connection, not per model. An all-zero reply
  // decodes as "Disabled" on every control, so a transport that does not
  // implement class 0x02 does not fail loudly — it produces a full, plausible
  // set of controls that all read Disabled and silently do nothing. Hence an
  // allowlist, and hence a hardware run per entry even for two connections of
  // the same mouse.
  const offered = RAZER_PRODUCT_IDS.filter((id) => RAZER_PRODUCTS.get(id)?.buttonMapping === true);
  assert.deepEqual(offered.sort(), [0x00b8, 0x00c0, 0x00c1]);
  for (const id of offered) {
    assert.equal(RAZER_PRODUCTS.get(id)?.verified, true, `0x${id.toString(16)} offers button mapping without being verified`);
  }
});

test("extended-matrix lighting is offered on the Basilisk V3 and V4 Pro models OpenRazer drives that way", () => {
  // Untested on hardware: a reporter with the mouse connected and asked for
  // the lighting, which is the only way an effect write without a read-back
  // ever gets checked. Each id here needs its owner to watch the LEDs.
  const offered = RAZER_PRODUCT_IDS.filter((id) => RAZER_PRODUCTS.get(id)?.extendedMatrixLighting === true);
  assert.deepEqual(offered, [0x0099, 0x00cb, 0x00e2, 0x00e3]);
  for (const id of offered) assert.notEqual(RAZER_PRODUCTS.get(id)?.standardMatrixLighting, true);
});

test("standard-matrix lighting is only offered on a model someone is testing it on", () => {
  // Effect writes have no read-back, so a mouse that ignores them looks the
  // same as one that obeys. Every entry needs its owner to watch the LEDs.
  const offered = RAZER_PRODUCT_IDS.filter((id) => RAZER_PRODUCTS.get(id)?.standardMatrixLighting === true);
  assert.deepEqual(offered, [0x004c]);
  for (const id of offered) assert.equal(RAZER_PRODUCTS.get(id)?.verified, true);
});

test("no product is claimed by both this registry and a dedicated Razer driver", () => {
  // `driverFor` returns the first match in DEVICE_DRIVERS, so an overlap would
  // silently kill whichever driver is registered later.
  assert.equal(RAZER_PRODUCTS.has(VIPER_MINI_PRODUCT_ID), false);
  assert.equal(RAZER_PRODUCTS.has(COBRA_PRODUCT_ID), false);
  for (const productId of VIPER_V4_PRO_PRODUCTS.keys()) {
    assert.equal(RAZER_PRODUCTS.has(productId), false, `0x${productId.toString(16)} also has a Viper V4 Pro driver`);
  }
});

test("families that cannot work over this transport are left out", () => {
  // Orochi 2011 and the two DeathAdder 3.5G ids predate the 90-byte report and
  // need direct USB control writes, while 0x0095 is a Bluetooth path.
  for (const productId of [0x0013, 0x0016, 0x0029, 0x0095]) {
    assert.equal(RAZER_PRODUCTS.has(productId), false, `0x${productId.toString(16)} cannot be driven by this transport`);
  }
});

test("every product answers on a transaction id the protocol defines", () => {
  // A wrong id is silent — the mouse simply never replies — so an id outside
  // the three known ones would be a guess with no failure mode to catch it.
  const known = new Set([RAZER_TRANSACTION_ID, RAZER_TRANSACTION_ID_3F, RAZER_TRANSACTION_ID_FF]);
  for (const [productId, product] of RAZER_PRODUCTS) {
    assert.equal(known.has(product.transactionId), true, `0x${productId.toString(16)} uses an unknown transaction id`);
  }
});

/**
 * The transaction id every product is expected to answer on, transcribed from
 * the id OpenRazer's `razer_attr_read_firmware_version()` selects — the gating
 * first read, so a product that disagrees there cannot be reached at all.
 *
 * What this does and does not buy, stated plainly because the difference
 * matters: this list and the one in `devices.ts` were transcribed from the same
 * reading of the driver, in one sitting, by the same person. They are two
 * copies of one transcription, not two independent readings. A misreading of
 * the driver is therefore present in both and this test will not catch it.
 *
 * What it does catch is drift — an id edited in `devices.ts` without a
 * corresponding decision here — and it forces every deliberate divergence to be
 * declared in EXPECTED_DIVERGENCE with its evidence rather than sitting in the
 * table looking like an audited value. Independent confirmation only comes from
 * connecting the mouse.
 */
const OPENRAZER_TRANSACTION_IDS: ReadonlyMap<number, number> = new Map([
  ...[
    0x0050, 0x0059, 0x005a, 0x005c, 0x0060, 0x0064, 0x0065, 0x006f, 0x0070,
    0x0072, 0x0073, 0x007c, 0x007d, 0x0084, 0x008c,
  ].map((id) => [id, 0x3f] as const),
  ...[
    0x0062, 0x006c, 0x0077, 0x0080, 0x0085, 0x0086, 0x0088, 0x008d, 0x008f,
    0x0090, 0x0094, 0x0096, 0x0099, 0x009a, 0x009c, 0x009e, 0x009f, 0x00a1,
    0x00a5, 0x00a6, 0x00a7, 0x00a8, 0x00aa, 0x00ab, 0x00af, 0x00b0, 0x00b2,
    0x00b3, 0x00b4, 0x00b6, 0x00b7, 0x00b8, 0x00b9, 0x00be, 0x00bf, 0x00c0, 0x00c1,
    0x00c2, 0x00c3, 0x00c4, 0x00c5, 0x00c7, 0x00c8, 0x00cb, 0x00cc, 0x00cd,
    0x00d0, 0x00d1, 0x00d3, 0x00d4, 0x00d6, 0x00d7,
    // Viper V3 Pro SE. Read from PR #2818 rather than the merged driver: its
    // classes subclass the Viper V3 Pro ones, and the transaction id is a class
    // property, so the SE inherits `0x1f` from `0x00c0`/`0x00c1` at the source.
    // Not a divergence — but a pending PR is weaker provenance than the rest of
    // this table, and still no substitute for connecting one.
    0x00de, 0x00df,
    // Cobra HyperSpeed and Orochi V2 (2026), audited against OpenRazer
    // `razer_attr_read_firmware_version`.
    0x00da, 0x00db, 0x00e0,
    // Basilisk V4 Pro (`0x00e2` wired, `0x00e3` wireless), confirmed on
    // hardware (`0x00e3`, firmware 1.01) and OpenRazer PR #2975.
    0x00e2, 0x00e3,
  ].map((id) => [id, 0x1f] as const),
]);

/** Products where this driver knowingly sends something else, and why. */
const EXPECTED_DIVERGENCE: ReadonlyMap<number, { ours: number; openRazer: number; why: string }> = new Map([
  [0x007a, { ours: 0x3f, openRazer: 0xff, why: "hardware report: 0x1f silent, 0x3f reads correctly" }],
  [0x007b, { ours: 0x3f, openRazer: 0xff, why: "hardware report: 0x1f silent, 0x3f reads correctly" }],
  [0x006e, { ours: 0x3f, openRazer: 0xff, why: "predates the audit; untested either way" }],
  [0x0071, { ours: 0x3f, openRazer: 0xff, why: "predates the audit; untested either way" }],
  [0x0098, { ours: 0x3f, openRazer: 0xff, why: "predates the audit; untested either way" }],
  // Not a mouse in OpenRazer's table; the dock answers on the paired mouse's
  // generation id. Confirmed with a Naga V2 Pro.
  [0x00a4, { ours: 0x1f, openRazer: 0xff, why: "hardware report with Naga V2 Pro: dock answers on 0x1f" }],
  // DeathAdder V4 Pro Carbon Fiber Edition: not in OpenRazer's table at all
  // yet (a cosmetic SKU, likely too new), so the audit map has no entry and
  // the fallback would be 0xff. Assumed to share 0x00be/0x00bf's 0x1f as the
  // same electronics under a different shell — unverified either way.
  [0x00ef, { ours: 0x1f, openRazer: 0xff, why: "not yet in OpenRazer; assumed same generation as 0x00be" }],
  [0x00f0, { ours: 0x1f, openRazer: 0xff, why: "not yet in OpenRazer; assumed same generation as 0x00bf" }],
  [0x00e7, { ours: 0x1f, openRazer: 0xff, why: "OpenRazer PRs #2904 and #2945 (unmerged) group it with the Naga V2 Pro 0x00a7" }],
  [0x00e8, { ours: 0x1f, openRazer: 0xff, why: "OpenRazer PRs #2904 and #2945 (unmerged) group it with the Naga V2 Pro 0x00a8" }],
]);

test("every transaction id matches OpenRazer, or is a divergence with a reason", () => {
  // This field has no failure mode that reaches the user as anything but
  // silence, so it is checked product by product against the reference rather
  // than inherited from a transport group — which is how 26 of them were wrong.
  const wrong: string[] = [];
  for (const [productId, product] of RAZER_PRODUCTS) {
    const divergence = EXPECTED_DIVERGENCE.get(productId);
    const expected = divergence?.ours ?? OPENRAZER_TRANSACTION_IDS.get(productId) ?? 0xff;
    if (product.transactionId !== expected) {
      wrong.push(`0x${productId.toString(16).padStart(4, "0")} ${product.model}:`
        + ` sends 0x${product.transactionId.toString(16)}, expected 0x${expected.toString(16)}`);
    }
  }
  assert.deepEqual(wrong, [], "A transaction id disagrees with the OpenRazer audit and is not a listed divergence.");
});

test("each declared divergence really does differ from OpenRazer", () => {
  // Otherwise the list accumulates entries that no longer say anything, and the
  // next person cannot tell which ones still need a decision.
  for (const [productId, divergence] of EXPECTED_DIVERGENCE) {
    assert.notEqual(divergence.ours, divergence.openRazer, `0x${productId.toString(16)} is listed but does not diverge`);
    assert.equal(OPENRAZER_TRANSACTION_IDS.has(productId), false,
      `0x${productId.toString(16)} is in both the audit map and the divergence list`);
    assert.ok(divergence.why.length > 0);
  }
});

test("every advertised polling rate can be encoded by the command that model uses", () => {
  // The two encodings are divisors of 1000 and 8000, so a rate that divides
  // neither would be offered in the panel and then rejected by the builder.
  for (const [productId, product] of RAZER_PRODUCTS) {
    for (const rate of product.pollingRates) {
      const build = () => (product.highRatePolling
        ? razerSetExtendedPollingCommand(rate)
        : razerSetLegacyPollingCommand(rate));
      assert.doesNotThrow(build, `0x${productId.toString(16)} cannot encode ${rate} Hz`);
    }
  }
});

test("a model is only offered rates above 1000 Hz when it uses the extended command", () => {
  // The legacy command encodes a divisor of 1000, so it cannot express a faster
  // rate at all.
  for (const [productId, product] of RAZER_PRODUCTS) {
    if (product.highRatePolling) continue;
    const fastest = Math.max(...product.pollingRates);
    assert.ok(fastest <= 1000, `0x${productId.toString(16)} offers ${fastest} Hz on the legacy command`);
  }
});

test("every product has a usable DPI range", () => {
  for (const [productId, product] of RAZER_PRODUCTS) {
    assert.ok(Number.isInteger(product.maxDpi), `0x${productId.toString(16)} has a non-integer ceiling`);
    // 100 is the floor the driver offers, so a lower ceiling would leave the
    // DPI control with nothing to show.
    assert.ok(product.maxDpi >= 100, `0x${productId.toString(16)} has a ceiling below the 100 DPI floor`);
    assert.ok(product.pollingRates.length > 0, `0x${productId.toString(16)} advertises no polling rate`);
    assert.ok(product.model.length > 0);
  }
});

test("only wireless-capable models are sent battery commands", () => {
  // An unsupported reply to the battery read aborts the whole status read, so a
  // wired-only model must never be asked. The converse is not true: a wireless
  // mouse on its cable still has a cell.
  for (const [productId, product] of RAZER_PRODUCTS) {
    if (!product.wireless) continue;
    assert.equal(product.hasBattery, true, `0x${productId.toString(16)} is wireless but reports no battery`);
  }
});

test("Mouse Dock Pro discovers the paired mouse's polling ladder", () => {
  const dock = RAZER_PRODUCTS.get(0x00a4);
  assert.ok(dock);
  assert.equal(dock.probePollingRates, true);
  assert.equal(dock.connectionLabel, "Mouse Dock Pro");
  assert.equal(dock.verified, true);
  // Pre-probe defaults only; the driver replaces both after the first read.
  assert.deepEqual([...dock.pollingRates], [...RATES_1K]);
  assert.equal(dock.highRatePolling, true);
});

test("Naga V2 Pro is hardware-verified on cable and stock receiver", () => {
  const wired = RAZER_PRODUCTS.get(0x00a7);
  const receiver = RAZER_PRODUCTS.get(0x00a8);
  assert.equal(wired?.verified, true);
  assert.equal(receiver?.verified, true);
  assert.deepEqual([...(wired?.pollingRates ?? [])], [...RATES_1K]);
  assert.deepEqual([...(receiver?.pollingRates ?? [])], [...RATES_1K]);
  assert.equal(wired?.highRatePolling, false);
  assert.equal(receiver?.highRatePolling, true);
});

test("the picker filter list covers every product in the registry", () => {
  // Built from the same map, so this guards the wiring rather than the data:
  // an id in the registry with no filter can never reach the driver.
  assert.equal(RAZER_PRODUCT_IDS.length, RAZER_PRODUCTS.size);
  assert.equal(new Set(RAZER_PRODUCT_IDS).size, RAZER_PRODUCT_IDS.length, "duplicate product id");
});

test("the catch-all filter does not widen a filter that was deliberately narrowed", async () => {
  // The Viper V2/V3 collection filters are limited to known ids so they cannot
  // surface Razer keyboards or the V4 Pro's boot-mouse interfaces. A whole-device
  // filter for the same id would put those interfaces back in the picker.
  const { RAZER_REGISTRY_FILTERS, SUPPORTED_HID_FILTERS, VENDOR_ID } = await import("../vendors.ts");

  const broad = new Set(RAZER_REGISTRY_FILTERS.map((filter) => filter.productId));
  for (const productId of [0x00a4, 0x00a5, 0x00a6, 0x00c0, 0x00c1, 0x006e, 0x0071, 0x0098]) {
    assert.equal(broad.has(productId), false, `0x${productId.toString(16)} is filtered twice`);
  }
  // Every registry id still reaches the picker, through one filter or another.
  // The one exception is a `nativeOnly` product, whose control channel WebHID
  // can never expose and which must therefore stay out of the picker.
  const offered = SUPPORTED_HID_FILTERS
    .filter((filter) => filter.vendorId === VENDOR_ID.razer && filter.productId !== undefined)
    .map((filter) => filter.productId);
  for (const productId of RAZER_PRODUCT_IDS) {
    if (RAZER_PRODUCTS.get(productId)?.nativeOnly) continue;
    assert.ok(offered.includes(productId), `0x${productId.toString(16)} is not offered in the picker`);
  }
});

test("the Naga V3 Pro follows the Naga V2 Pro transport on cable and receiver", () => {
  for (const [productId, wireless] of [[0x00e7, false], [0x00e8, true]] as const) {
    const product = RAZER_PRODUCTS.get(productId);
    assert.ok(product);
    assert.equal(product.wireless, wireless);
    assert.equal(product.transactionId, RAZER_TRANSACTION_ID);
    assert.equal(product.maxDpi, 50000);
    assert.deepEqual(product.pollingRates, RATES_1K);
    assert.equal(product.verified, false);
  }
});
