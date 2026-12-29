import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { DEVICE_DRIVERS, createSupportedClient, deviceBrand } from "./registry.ts";
import { HyperXUniversalHidClient } from "./hyperx/universal-hid.js";
import { HyperXHidClient } from "./hyperx/hid.ts";
import {
  HYPERX_HASTE_2_S_PID,
  HYPERX_HASTE_2_WIRELESS_PID,
  HYPERX_HASTE_2_WIRELESS_USAGE,
  HYPERX_HASTE_2_WIRELESS_USAGE_PAGE,
  HYPERX_UNIVERSAL_PIDS,
  HYPERX_UNIVERSAL_USAGE,
  HYPERX_UNIVERSAL_USAGE_PAGE,
  HYPERX_UNIVERSAL_VENDOR_ID,
} from "@openmouse/protocol/hyperx/universal";
import { UtechsmartVenusHidClient } from "./utechsmart/hid.ts";
import { RedragonHidClient } from "./redragon/hid.ts";
import { LamzuAtlantisHidClient } from "./lamzu-atlantis/hid.ts";
import { SUPPORTED_HID_FILTERS, VENDOR_ID } from "./vendors.ts";
import { LAMZU_ATLANTIS_PRODUCTS, LAMZU_PRODUCTS } from "@openmouse/protocol/lamzu";
import { SCYROX_PRODUCTS } from "@openmouse/protocol/scyrox";
import { HATOR_PRODUCTS } from "@openmouse/protocol/hator";
import { ZAOPIN_PRODUCTS } from "@openmouse/protocol/zaopin";
import { REDRAGON_COMPX_PRODUCTS } from "@openmouse/protocol/redragon";
import {
  NINJUTSO_SORA_4K_PRODUCTS,
  NINJUTSO_SORA_4K_VENDOR_ID,
  NINJUTSO_SORA_4K_WIRED_PID,
  NINJUTSO_SORA_4K_WIRELESS_PID,
} from "@openmouse/protocol/ninjutso";
import { NinjutsoSora4kHidClient } from "./ninjutso/sora-4k-hid.ts";
import { HITSCAN_PRODUCTS, HITSCAN_XVI_PRODUCTS } from "@openmouse/protocol/hitscan";
import { ORBITAL_DEVICES } from "@openmouse/protocol/orbital";
import {
  DARMOSHARK_PRODUCT_IDS,
  DARMOSHARK_USAGE,
  DARMOSHARK_USAGE_PAGE,
  DARMOSHARK_VENDOR_ID,
} from "@openmouse/protocol/darmoshark";
import { DarmosharkHidClient } from "./darmoshark/hid.ts";
import { MCHOSE_V3_PRODUCT_IDS } from "@openmouse/protocol/mchose";
import { KEYCHRON_8K_NORDIC_PRODUCT_IDS } from "@openmouse/protocol/keychron";
import { PULSAR_PRO_PRODUCT_IDS } from "@openmouse/protocol/pulsar";
import {
  DELUX_M600_PRO_WIRED_PID,
  DELUX_M800_MINI_WIRELESS_PID,
  DELUX_OEM_VENDOR_ID,
} from "@openmouse/protocol/delux";
import {
  VORTEXSERIES_IGNIX_F3_PRO_WIRED_PID,
  VORTEXSERIES_OEM_VENDOR_ID,
} from "@openmouse/protocol/vortexseries";
import { COOLERMASTER_PRODUCT_IDS } from "@openmouse/protocol/coolermaster";
import { FANTECH_COMPX_PRODUCT_IDS } from "@openmouse/protocol/fantech";
import { PWNAGE_PRODUCT_IDS } from "@openmouse/protocol/pwnage";
import { A4techHidClient } from "./a4tech/a4tech-hid.ts";
import {
  A4TECH_LEGACY_USAGE_PAGE,
  A4TECH_R90_PLUS_PRODUCT_ID,
  A4TECH_REPORT_ID,
  A4TECH_USAGE_PAGE,
  A4TECH_VENDOR_ID,
} from "@openmouse/protocol/a4tech";
import { BLOODY_PRODUCT_IDS } from "../bloody/index.ts";
import { KMART_PRODUCT_IDS, KMART_RECEIVER_PRODUCT_ID, KMART_USAGE, KMART_USAGE_PAGE, KMART_VENDOR_ID } from "@openmouse/protocol/kmart";
import { EIGHTBITDO_PRODUCT_IDS, EIGHTBITDO_USAGE, EIGHTBITDO_USAGE_PAGE, EIGHTBITDO_VENDOR_ID } from "../8bitdo/index.ts";
import {
  AOC_GM210_PRODUCT_IDS,
  AOC_GM210_REPORT_ID,
  AOC_GM210_USAGE,
  AOC_GM210_USAGE_PAGE,
  AOC_VENDOR_ID,
} from "../aoc/index.ts";
import { AocGm210HidClient } from "./aoc/gm210-hid.js";
import {
  REDGEAR_X13_VENDOR_ID,
  REDGEAR_X13_PRODUCT_ID,
  REDGEAR_X13_USAGE_PAGE,
  REDGEAR_X13_USAGE,
} from "../redgear/index.ts";

test("HyperX Pulsefire Haste 2 S routes to HyperXUniversalHidClient without overlapping legacy HyperX", () => {
  assert.equal(VENDOR_ID.hyperxHp, HYPERX_UNIVERSAL_VENDOR_ID);
  assert.deepEqual(
    SUPPORTED_HID_FILTERS.filter((filter) => filter.productId === HYPERX_HASTE_2_S_PID),
    [{
      vendorId: HYPERX_UNIVERSAL_VENDOR_ID,
      productId: HYPERX_HASTE_2_S_PID,
      usagePage: HYPERX_UNIVERSAL_USAGE_PAGE,
      usage: HYPERX_UNIVERSAL_USAGE,
    }],
  );
  const haste2s = {
    vendorId: HYPERX_UNIVERSAL_VENDOR_ID,
    productId: HYPERX_HASTE_2_S_PID,
    collections: [{
      ...collection(HYPERX_UNIVERSAL_USAGE_PAGE, HYPERX_UNIVERSAL_USAGE),
      inputReports: [report(0x11, 63)],
      outputReports: [report(0x10, 63)],
    }],
  } as unknown as HIDDevice;
  const client = createSupportedClient(haste2s)!;
  assert.ok(client instanceof HyperXUniversalHidClient);
  assert.equal(deviceBrand(client), "HyperX");
  assert.equal(HyperXHidClient.isSupported(haste2s), false);
  assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(haste2s)).length, 1);

  const haste2w = {
    vendorId: HYPERX_UNIVERSAL_VENDOR_ID,
    productId: HYPERX_HASTE_2_WIRELESS_PID,
    collections: [{
      ...collection(HYPERX_HASTE_2_WIRELESS_USAGE_PAGE, HYPERX_HASTE_2_WIRELESS_USAGE),
      inputReports: [report(0x11, 63)],
      outputReports: [report(0x10, 63)],
    }],
  } as unknown as HIDDevice;
  const wClient = createSupportedClient(haste2w)!;
  assert.ok(wClient instanceof HyperXUniversalHidClient);
  assert.equal(deviceBrand(wClient), "HyperX");
  assert.equal(HyperXHidClient.isSupported(haste2w), false);
  assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(haste2w)).length, 1);
});

test("Ninjutso Sora 4K routes exclusively to NinjutsoSora4kHidClient on wired and 4K dongle", () => {
  for (const productId of [NINJUTSO_SORA_4K_WIRED_PID, NINJUTSO_SORA_4K_WIRELESS_PID]) {
    assert.deepEqual(
      SUPPORTED_HID_FILTERS.filter(
        (filter) => filter.vendorId === NINJUTSO_SORA_4K_VENDOR_ID && filter.productId === productId,
      ),
      [{ vendorId: NINJUTSO_SORA_4K_VENDOR_ID, productId, usagePage: 0xff02, usage: 2 }],
    );
    const device = {
      vendorId: NINJUTSO_SORA_4K_VENDOR_ID,
      productId,
      collections: [collection(0xff02, 2, { input: [8], output: [8] })],
    } as unknown as HIDDevice;
    const client = createSupportedClient(device)!;
    assert.ok(client instanceof NinjutsoSora4kHidClient);
    assert.equal(deviceBrand(client), "Ninjutso");
    assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(device)).length, 1);
  }
});

test("Redgear picker filter uses the protocol identity constants", () => {
  assert.equal(VENDOR_ID.redgear, REDGEAR_X13_VENDOR_ID);
  assert.deepEqual(
    SUPPORTED_HID_FILTERS.filter((filter) => filter.vendorId === REDGEAR_X13_VENDOR_ID),
    [{ vendorId: REDGEAR_X13_VENDOR_ID, productId: REDGEAR_X13_PRODUCT_ID,
      usagePage: REDGEAR_X13_USAGE_PAGE, usage: REDGEAR_X13_USAGE }],
  );
});

test("Holtek Venus discovery is disjoint from Redragon and picker targets config only", () => {
  assert.equal(VENDOR_ID.utechsmart, 0x04d9);
  assert.deepEqual(SUPPORTED_HID_FILTERS.filter((filter) => filter.productId === 0xfc55), [
    { vendorId: 0x04d9, productId: 0xfc55, usagePage: 0xffa0, usage: 1 },
  ]);
  for (const productId of [0xfc55, 0xfc7a, 0xfc61]) {
    const device = { vendorId: 0x04d9, productId, collections: [collection(0xffa0, 1, { feature: [2, 3] })] } as HIDDevice;
    const client = createSupportedClient(device)!;
    assert.ok(client instanceof (productId === 0xfc55 ? UtechsmartVenusHidClient : RedragonHidClient));
    assert.equal(deviceBrand(client), productId === 0xfc55 ? "UtechSmart" : "Redragon");
    assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(device)).length, 1);
  }
});

test("a Lamzu Maya on its cable routes to the Atlantis client, not the Pulsar fallback", () => {
  // The Atlantis collection shape Chrome reported on 3554:f50f (docs/lamzu-atlantis-testing.md),
  // which node-hid also enumerated on this Maya (docs/lamzu-maya-testing.md).
  const device = {
    vendorId: 0x3554,
    productId: 0xf50f,
    productName: "LAMZU MAYA",
    collections: [
      collection(0xff05, 0, { input: [16] }),
      collection(0xff03, 0, { input: [2] }),
      collection(0x000c, 1, { input: [5] }),
      collection(0x0001, 0x80),
      collection(0xff02, 2, { input: [8], output: [8] }),
      collection(0xff04, 2, { feature: [6] }),
    ],
  } as unknown as HIDDevice;
  const client = createSupportedClient(device)!;
  assert.ok(client instanceof LamzuAtlantisHidClient);
  assert.equal(client.displayName(), "Lamzu Maya");
  assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(device)).length, 1);
});

test("Kmart picker filters use the protocol identity constants", () => {
  assert.equal(VENDOR_ID.kmart, KMART_VENDOR_ID);
  assert.deepEqual(
    SUPPORTED_HID_FILTERS.filter((filter) => filter.vendorId === KMART_VENDOR_ID),
    [
      ...KMART_PRODUCT_IDS.map((productId) => ({
        vendorId: KMART_VENDOR_ID, productId, usagePage: KMART_USAGE_PAGE, usage: KMART_USAGE,
      })),
      { vendorId: KMART_VENDOR_ID, productId: KMART_RECEIVER_PRODUCT_ID, usagePage: 0x0001, usage: 0x0000 },
    ],
  );
});

test("8BitDo picker filters ask for the receiver's vendor collection only", () => {
  assert.equal(VENDOR_ID.eightBitDo, EIGHTBITDO_VENDOR_ID);
  assert.deepEqual(
    SUPPORTED_HID_FILTERS.filter((filter) => filter.vendorId === EIGHTBITDO_VENDOR_ID),
    EIGHTBITDO_PRODUCT_IDS.map((productId) => ({
      vendorId: EIGHTBITDO_VENDOR_ID, productId, usagePage: EIGHTBITDO_USAGE_PAGE, usage: EIGHTBITDO_USAGE,
    })),
  );
});

test("AOC GM210 routes cleanly on VID 0x32C2 without overlapping Amkette XS Flow", () => {
  assert.equal(VENDOR_ID.aoc, AOC_VENDOR_ID);
  assert.deepEqual(
    SUPPORTED_HID_FILTERS.filter(
      (filter) => filter.vendorId === AOC_VENDOR_ID && filter.usagePage === AOC_GM210_USAGE_PAGE,
    ),
    AOC_GM210_PRODUCT_IDS.map((productId) => ({
      vendorId: AOC_VENDOR_ID,
      productId,
      usagePage: AOC_GM210_USAGE_PAGE,
      usage: AOC_GM210_USAGE,
    })),
  );
  for (const productId of AOC_GM210_PRODUCT_IDS) {
    const device = {
      vendorId: AOC_VENDOR_ID,
      productId,
      collections: [
        collection(AOC_GM210_USAGE_PAGE, AOC_GM210_USAGE, {
          input: [AOC_GM210_REPORT_ID],
          output: [AOC_GM210_REPORT_ID],
        }),
      ],
    } as unknown as HIDDevice;
    const client = createSupportedClient(device)!;
    assert.ok(client instanceof AocGm210HidClient);
    assert.equal(deviceBrand(client), "AOC");
    assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(device)).length, 1);
  }
});

test("Darmoshark M5 V2 wired and 8KPL receiver route to DarmosharkHidClient without clashing on 0x1915", () => {
  assert.equal(VENDOR_ID.darmoshark, DARMOSHARK_VENDOR_ID);
  for (const productId of [0x0801, 0x0808]) {
    const device = {
      vendorId: DARMOSHARK_VENDOR_ID,
      productId,
      collections: [collection(DARMOSHARK_USAGE_PAGE, DARMOSHARK_USAGE)],
    } as unknown as HIDDevice;
    const client = createSupportedClient(device)!;
    assert.ok(client instanceof DarmosharkHidClient);
    assert.equal(deviceBrand(client), "Darmoshark");
    assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(device)).length, 1);
  }
});

test("A4Tech Bloody R90 Plus routes to A4techHidClient on usage page 0xff30 without clashing with Bloody", () => {
  assert.equal(VENDOR_ID.a4tech, A4TECH_VENDOR_ID);
  assert.deepEqual(
    SUPPORTED_HID_FILTERS.filter((filter) => filter.vendorId === A4TECH_VENDOR_ID && (
      filter.usagePage === A4TECH_USAGE_PAGE || filter.usagePage === A4TECH_LEGACY_USAGE_PAGE
    )),
    [
      { vendorId: A4TECH_VENDOR_ID, productId: 0xfa38, usagePage: A4TECH_USAGE_PAGE },
      { vendorId: A4TECH_VENDOR_ID, productId: A4TECH_R90_PLUS_PRODUCT_ID, usagePage: A4TECH_LEGACY_USAGE_PAGE },
    ],
  );
  const r90Plus = {
    vendorId: A4TECH_VENDOR_ID,
    productId: A4TECH_R90_PLUS_PRODUCT_ID,
    collections: [collection(A4TECH_LEGACY_USAGE_PAGE, 0x40, { feature: [A4TECH_REPORT_ID], input: [A4TECH_REPORT_ID] })],
    addEventListener() {},
  } as unknown as HIDDevice;
  const client = createSupportedClient(r90Plus)!;
  assert.ok(client instanceof A4techHidClient);
  assert.equal(deviceBrand(client), "A4Tech");
  assert.equal(DEVICE_DRIVERS.filter((driver) => driver.supports(r90Plus)).length, 1);
});

const DEVICES_DIR = dirname(fileURLToPath(import.meta.url));

const REPORT_IDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 0x09, 0x0e, 0x0f, 0x10, 0x11, 0x20, 0x51, 0xa0, 0xa1, 0xb3, 0xb4, 0xb5];
const USAGE_PAGES = [0x01, 0x08, 0x0a, 0x0c, 0x8c, 0xFF07, 0xff, 0xff00, 0xff01, 0xff02, 0xff05, 0xff0a, 0xff0f, 0xff13, 0xff1c, 0xff30, 0xff32, 0xff42, 0xff43, 0xff55, 0xff60, 0xffa0, 0xffb5, 0xffc0, 0xffc1, 0xffc2, 0xffff];
// Usage 4 is the Corsair config collection; 0x61 is VIA raw HID; 0xc7 is
// Ryunix telemetry; 0x0e is Rapoo's 0xBA configuration channel; 0x4b on the
// LED page is the Thermaltake Iris config collection.
const USAGES = [0, 1, 0x0202, 0x0212, 2, 4, 0x0e, 0x10, 0x4b, 0x61, 0xc7];

function report(reportId: number, byteLength = 16): HIDReportInfo {
  return { reportId, items: [{ reportSize: 8, reportCount: byteLength }] } as unknown as HIDReportInfo;
}

function collection(
  usagePage: number,
  usage: number,
  options: { feature?: number[]; input?: number[]; output?: number[] } = {},
): HIDCollectionInfo {
  return {
    usagePage,
    usage,
    type: 1,
    children: [],
    featureReports: (options.feature ?? []).map((id) => report(id)),
    inputReports: (options.input ?? []).map((id) => report(id)),
    outputReports: (options.output ?? []).map((id) => report(id)),
  } as unknown as HIDCollectionInfo;
}

/**
 * The collection shapes a hypothetical device can present.
 *
 * The vocabulary is deliberately finite so the sweep can exhaust it, but it is
 * kept as small as it can be while still firing every driver: each usage page ×
 * usage gets one collection carrying every report id, plus singleton shapes for
 * the drivers that require exactly one input/output report (Teevolution,
 * Pulsar) or a lone feature report. The exhaustive per-page × per-usage ×
 * per-report-id cross product this used to enumerate was ~8,600 shapes and made
 * the file take ~15 minutes; this pruned set is ~250. The "every driver fires"
 * assertion below is the guard that the pruning did not drop a driver.
 */
function collectionShapes(): HIDCollectionInfo[][] {
  const shapes: HIDCollectionInfo[][] = [[]];
  shapes.push([{ ...collection(0xff01, 1), featureReports: [report(6, 40)] }]);
  // Native descriptor of the X13 Pro: report 3, 39 payload bytes + report ID.
  shapes.push([{ ...collection(0xff00, 1), featureReports: [report(3, 39)] } as HIDCollectionInfo]);
  // Dareu's receiver exposes a service collection beside its report-8 command
  // channel; retain both so strict multi-collection drivers are exercisable.
  shapes.push([
    collection(0xff05, 0),
    collection(0xff02, 2, { input: [8], output: [8] }),
  ]);
  // G-Wolves XVI: a single unnumbered 64-byte feature report, found by shape.
  shapes.push([{ ...collection(0xff00, 1), featureReports: [report(0, 64)] } as HIDCollectionInfo]);
  // A device offering every usage page at once, so a driver that only needs one
  // of them is reachable without a shape per page.
  shapes.push(USAGE_PAGES.map((page) =>
    collection(page, 1, { feature: REPORT_IDS, input: REPORT_IDS, output: REPORT_IDS })));
  for (const page of USAGE_PAGES) {
    for (const usage of USAGES) {
      shapes.push([collection(page, usage, { feature: REPORT_IDS, input: REPORT_IDS, output: REPORT_IDS })]);
    }
  }
  for (const id of REPORT_IDS) {
    // Exactly one input and one output report.
    shapes.push([collection(0x01, 0, { input: [id], output: [id] })]);
    // Exactly one feature report.
    shapes.push([collection(0x01, 0, { feature: [id] })]);
  }
  // The Pulsar XS1 dongle is claimed on the 0xffff:0x01 feature interface but
  // only when no legacy input/output control collection sits beside it, so
  // probe that interface feature-only.
  shapes.push([collection(0xffff, 0x01, { feature: REPORT_IDS })]);
  // Endgame Gear OT mice are claimed only on the vendor's 0xffa1:0x00a5
  // interface, whose usage is not in USAGES.
  shapes.push([collection(0xffa1, 0x00a5, { feature: [0] })]);
  // The G3M Pro uses 63 payload bytes on report 4 on the FF1C:0092 collection.
  shapes.push([{ ...collection(0xff1c, 0x92), inputReports: [report(4, 63)], outputReports: [report(4, 63)] }]);
  // HyperX Pulsefire Haste 2 S uses 63-byte numbered reports on FF90:FF00.
  shapes.push([{ ...collection(0xff90, 0xff00), inputReports: [report(0x11, 63)], outputReports: [report(0x10, 63)] }]);
  return shapes;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [full] : [];
  });
}

function candidateProductIds(): number[] {
  const ids = new Set<number>([
    0x0000,
    0x0001,
    0x1234,
    0xffff,
    ...LAMZU_PRODUCTS.keys(),
    ...LAMZU_ATLANTIS_PRODUCTS.keys(),
    // Scyrox's ids live in the codec package, not under src/drivers/, so the
    // source scan below would not find them.
    ...SCYROX_PRODUCTS.keys(),
    ...HATOR_PRODUCTS.keys(),
    ...ZAOPIN_PRODUCTS.keys(),
    ...REDRAGON_COMPX_PRODUCTS.keys(),
    ...NINJUTSO_SORA_4K_PRODUCTS.keys(),
    // Likewise defined in src/hitscan/.
    ...HITSCAN_PRODUCTS.keys(),
    ...HITSCAN_XVI_PRODUCTS.keys(),
    ...ORBITAL_DEVICES.keys(),
    ...DARMOSHARK_PRODUCT_IDS,
    // The MCHOSE V3 driver matches on an id allowlist and shares its usage
    // page with the V2, so the probe needs a real one to reach it at all.
    ...MCHOSE_V3_PRODUCT_IDS,
    // The Keychron 8K Nordic driver claims its ids out of the 4K family's
    // shared collection, so the probe needs them to reach it.
    ...KEYCHRON_8K_NORDIC_PRODUCT_IDS,
    // Pro ids live in the codec package, outside the driver source scan.
    ...PULSAR_PRO_PRODUCT_IDS,
    ...HYPERX_UNIVERSAL_PIDS,
    // The Cooler Master driver matches on an id allowlist, but its only
    // product id (0x0101) is defined in src/coolermaster/ and appears as no
    // literal under src/drivers/, so the source scan below would not find it.
    ...COOLERMASTER_PRODUCT_IDS,
    ...FANTECH_COMPX_PRODUCT_IDS,
    ...PWNAGE_PRODUCT_IDS,
    // Claimed by id alone and defined outside src/drivers, so the source
    // scan below would not find it.
    DELUX_M600_PRO_WIRED_PID,
    VORTEXSERIES_IGNIX_F3_PRO_WIRED_PID,
    ...BLOODY_PRODUCT_IDS,
  ]);
  for (const filter of SUPPORTED_HID_FILTERS) {
    if (filter.productId !== undefined) ids.add(filter.productId);
  }
  for (const file of sourceFiles(DEVICES_DIR)) {
    const text = readFileSync(file, "utf8");
    // Ids a driver compares directly against `device.productId`.
    for (const line of text.split("\n")) {
      if (!/product|pid/i.test(line)) continue;
      for (const match of line.matchAll(/0x[0-9a-f]{4}\b/gi)) {
        ids.add(Number.parseInt(match[0], 16));
      }
    }
    // Ids listed inside a product-id set or map. Their entries rarely carry the
    // word "product" on the line itself (e.g. Glorious' [[0x821d, {…}]] table,
    // Gravastar's bare id list), so match the declaration and take every id
    // literal up to the closing bracket. Scanning every 0x#### literal in the
    // tree instead pulled in ~700 report sizes and command bytes that no driver
    // can ever match on; this keeps the list to real product ids.
    for (const decl of text.matchAll(
      /(?:PRODUCT_IDS|PRODUCTS|PRODUCT_MAP|productIds?)\b[^=\n]*[=:][^=\n]*?(?:new\s+(?:Set|Map)\s*\(|\[)/gi,
    )) {
      let depth = 1;
      let cursor = (decl.index ?? 0) + decl[0].length;
      const start = cursor;
      while (cursor < text.length && depth > 0) {
        const ch = text[cursor];
        if (ch === "[" || ch === "(") depth += 1;
        else if (ch === "]" || ch === ")") depth -= 1;
        cursor += 1;
      }
      for (const match of text.slice(start, cursor).matchAll(/0x[0-9a-f]{4}\b/gi)) {
        ids.add(Number.parseInt(match[0], 16));
      }
    }
  }
  return [...ids];
}

const SHAPES = collectionShapes();
const PRODUCT_IDS = candidateProductIds();
const VENDOR_IDS = [...new Set(Object.values(VENDOR_ID))];

const probe = {
  vendorId: 0,
  productId: 0,
  productName: "probe",
  opened: false,
  collections: [] as HIDCollectionInfo[],
} as unknown as HIDDevice;

const NAMED_PROBES = [
  {
    vendorId: DELUX_OEM_VENDOR_ID,
    productId: DELUX_M800_MINI_WIRELESS_PID,
    productName: "Delux M800 Mini",
    collections: [] as HIDCollectionInfo[],
  },
  {
    vendorId: DELUX_OEM_VENDOR_ID,
    productId: DELUX_M600_PRO_WIRED_PID,
    productName: "USB Gaming Mouse",
    collections: [collection(0x0b, 0, { feature: [4, 6] })],
  },
  {
    vendorId: VORTEXSERIES_OEM_VENDOR_ID,
    productId: VORTEXSERIES_IGNIX_F3_PRO_WIRED_PID,
    productName: "USB Gaming Mouse",
    collections: [collection(0x0b, 0, { feature: [4, 6] })],
  },
  // Angry Miao is claimed by name: other brands reuse both product ids.
  { vendorId: 0x3151, productId: 0x402a, productName: "Angry Miao Infinity", collections: [collection(0xffff, 0x02)] },
  { vendorId: 0x3151, productId: 0x5007, productName: "AM INFINITY 8K MOUSE", collections: [collection(0xffff, 0x02)] },
  { vendorId: 0x3151, productId: 0x402c, productName: "AM INFINITY BT MOUSE", collections: [collection(0xff55, 0x0202)] },
  // EWEADN is claimed by name: the Z7 reuses both CompX product ids, and
  // Scyrox's isSupported steps aside for the foreign name so the claim stays
  // disjoint.
  { vendorId: 0x3554, productId: 0xf517, productName: "EWEADN 8K", collections: [collection(0xff02, 2, { input: [8], output: [8] })] },
  // AJAZZ AJ139 V2 MC over Bluetooth, on Xiaomi's vendor id.
  { vendorId: 0x2717, productId: 0x32b0, productName: "AJ139 V2 MC", collections: [collection(0x01, 0x02, { input: [1] })] },
  // HUAWEI Wireless Mouse GT over Bluetooth on Linux.
  {
    vendorId: 0,
    productId: 0,
    productName: "HUAWEI Wireless Mouse GT",
    collections: [collection(0x01, 0x02, { input: [1] }), collection(0xff05, 0x01, { input: [4], output: [4] })],
  },
] as const;

function claimsFor(
  vendorId: number,
  productId: number,
  collections: HIDCollectionInfo[],
  productName = "probe",
): string[] {
  const mutable = probe as unknown as {
    vendorId: number;
    productId: number;
    productName: string;
    collections: HIDCollectionInfo[];
  };
  mutable.vendorId = vendorId;
  mutable.productId = productId;
  mutable.productName = productName;
  mutable.collections = collections;
  const claims: string[] = [];
  for (const driver of DEVICE_DRIVERS) {
    if (driver.supports(probe)) claims.push(driver.brand);
  }
  return claims;
}

/**
 * One pass over the whole probe space. Both the coverage check and the overlap
 * check read this single result: the space is millions of devices × 80
 * drivers, and sweeping it once per test doubled the file's cost for no
 * benefit.
 */
function sweepProbeSpace(): { fired: Set<number>; clashes: string[] } {
  const fired = new Set<number>();
  const clashes = new Set<string>();
  const visit = (
    vendorId: number,
    productId: number,
    collections: HIDCollectionInfo[],
    productName = "probe",
  ): void => {
    const mutable = probe as unknown as {
      vendorId: number;
      productId: number;
      productName: string;
      collections: HIDCollectionInfo[];
    };
    mutable.vendorId = vendorId;
    mutable.productId = productId;
    mutable.productName = productName;
    mutable.collections = collections;
    const claims: string[] = [];
    DEVICE_DRIVERS.forEach((driver, index) => {
      if (driver.supports(probe)) {
        fired.add(index);
        claims.push(driver.brand);
      }
    });
    if (claims.length > 1) {
      clashes.add(
        `vid 0x${vendorId.toString(16)} pid 0x${productId.toString(16)}`
        + (productName === "probe" ? "" : ` name "${productName}"`)
        + `: ${claims.join(" + ")}`,
      );
    }
  };
  for (const vendorId of VENDOR_IDS) {
    for (const productId of PRODUCT_IDS) {
      for (const collections of SHAPES) visit(vendorId, productId, collections);
    }
  }
  for (const named of NAMED_PROBES) {
    visit(named.vendorId, named.productId, named.collections, named.productName);
  }
  return { fired, clashes: [...clashes] };
}

const PROBE_RESULT = sweepProbeSpace();

test("the probe matrix can trigger every driver", () => {
  const never = DEVICE_DRIVERS
    .map((driver, index) => ({ driver, index }))
    .filter(({ index }) => !PROBE_RESULT.fired.has(index))
    .map(({ driver, index }) => `[${index}] ${driver.brand}`);
  assert.deepEqual(
    never,
    [],
    "No synthetic device satisfies this driver's isSupported(), so the overlap test above proves nothing about it. Add its report id, usage page, or product id to REPORT_IDS / USAGE_PAGES.",
  );
});

test("no device can be claimed by more than one driver", () => {
  assert.deepEqual(
    PROBE_RESULT.clashes,
    [],
    "Two drivers accept the same device. driverFor() returns the first match in DEVICE_DRIVERS, so the later one is silently dead. Narrow one driver's isSupported().",
  );
});

test("every product id offered in the picker has a driver", () => {
  const orphans: string[] = [];
  for (const filter of SUPPORTED_HID_FILTERS) {
    const { vendorId, productId } = filter;
    if (vendorId === undefined || productId === undefined) continue;
    const claimed = SHAPES.some((collections) => claimsFor(vendorId, productId, collections).length > 0)
      || NAMED_PROBES.some((named) => named.vendorId === vendorId && named.productId === productId
        && claimsFor(vendorId, productId, [...named.collections], named.productName).length > 0);
    if (!claimed) orphans.push(`vid 0x${vendorId.toString(16)} pid 0x${productId.toString(16)}`);
  }
  assert.deepEqual(
    orphans,
    [],
    "These ids are offered in the browser picker but no driver accepts them, so the device connects and then fails to read.",
  );
});

const WITHOUT_TESTS = new Set(["lamzu"]);

function deviceDirectories(): string[] {
  return readdirSync(DEVICES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

test("a new device directory ships tests", () => {
  const missing = deviceDirectories().filter((name) =>
    !WITHOUT_TESTS.has(name) && !readdirSync(join(DEVICES_DIR, name)).some((file) => file.endsWith(".test.ts")));
  assert.deepEqual(missing, [], "Add a *.test.ts covering this device's protocol encoding.");
});

test("the grandfathered list only names directories that still exist", () => {
  const present = new Set(deviceDirectories());
  const stale = [...WITHOUT_TESTS].filter((name) => !present.has(name));
  assert.deepEqual(stale, [], "Remove stale entries from WITHOUT_TESTS as devices gain coverage.");
});

test("every exported HID filter list is offered in the picker", async () => {
  const vendors = await import("./vendors.ts") as Record<string, unknown>;
  const offered = new Set(SUPPORTED_HID_FILTERS.map((filter) => JSON.stringify(filter)));
  const orphans: string[] = [];
  for (const [name, value] of Object.entries(vendors)) {
    if (name === "SUPPORTED_HID_FILTERS" || !name.endsWith("FILTERS") || !Array.isArray(value)) continue;
    if (!value.every((filter) => offered.has(JSON.stringify(filter)))) orphans.push(name);
  }
  assert.deepEqual(
    orphans,
    [],
    "These filters are defined but never spread into SUPPORTED_HID_FILTERS, so the browser picker never offers the device and it is simply never detected.",
  );
});
