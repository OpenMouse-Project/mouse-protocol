import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  A4TECH_COMMAND,
  A4TECH_LEGACY_REPORT_LENGTH,
  A4TECH_LEGACY_USAGE_PAGE,
  A4TECH_R36_ULTRA_FAMILY,
  A4TECH_R90_PLUS_CONFIG_PAGE,
  A4TECH_R90_PLUS_FAMILY,
  A4TECH_R90_PLUS_PAGE_WORDS,
  A4TECH_R90_PLUS_PROFILE_PAGE,
  A4TECH_OSCAR_MAGIC,
  A4TECH_OSCAR_OP,
  A4TECH_R90_PLUS_BUTTONS,
  A4TECH_R90_PLUS_DEFAULT_MAX_WORDS,
  A4TECH_R90_PLUS_PROFILE_WORDS,
  a4techOscarActionFromLabel,
  a4techOscarDecodeImage,
  a4techOscarEncodeImage,
  a4techOscarImageWordLength,
  A4TECH_R90_PLUS_PRODUCT_ID,
  A4TECH_REPORT_ID,
  A4TECH_REPORT_LENGTH,
  A4TECH_USAGE_PAGE,
  A4TECH_VENDOR_ID,
  a4techBlockChecksums,
} from "@openmouse/protocol/a4tech";
import { A4techHidClient } from "./a4tech-hid.ts";

const factoryPages: Record<"0x1f" | "0x20", string[]> = JSON.parse(
  readFileSync(new URL("../../../captures/a4tech-bloody-r90-plus/factory-reset.json", import.meta.url), "utf8"),
).pages;

function factoryWords(page: "0x1f" | "0x20"): number[] {
  return factoryPages[page].join(" ").split(" ").map((word) => parseInt(word, 16));
}

const PROFILE = 0x0438;
const LEVEL_COUNT = 4;
const LEVEL = 4;

function report(reportId: number): HIDReportInfo {
  return { reportId, items: [] } as unknown as HIDReportInfo;
}

function configCollection(usagePage = A4TECH_USAGE_PAGE, usage = PROFILE): HIDCollectionInfo {
  return {
    usagePage,
    usage,
    type: 1,
    children: [],
    featureReports: [report(A4TECH_REPORT_ID)],
    inputReports: [report(A4TECH_REPORT_ID)],
    outputReports: [],
  } as unknown as HIDCollectionInfo;
}

function toView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function fakeDevice(options: { code?: number; pollingCode?: number; family?: number } = {}) {
  const listeners: Array<(event: HIDInputReportEvent) => void> = [];
  const sent: Uint8Array[] = [];
  const state = {
    code: options.code ?? 0x16,
    pollingCode: options.pollingCode ?? 0x01,
    reporting: false,
  };
  let streamMode = false;

  const device = {
    vendorId: A4TECH_VENDOR_ID,
    productId: 0xfa38,
    productName: "USB Device",
    opened: false,
    collections: [configCollection()],
    addEventListener(type: string, listener: (event: HIDInputReportEvent) => void) {
      if (type === "inputreport") listeners.push(listener);
    },
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendFeatureReport(_reportId: number, data: BufferSource) {
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data as ArrayBuffer);
      sent.push(Uint8Array.of(A4TECH_REPORT_ID, ...view));
      const frame = sent.at(-1)!;
      const opcode = frame[1]!;
      if (opcode === A4TECH_COMMAND.sensitivity) {
        state.code = frame[12]!;
        state.pollingCode = frame[13]!;
      } else if (opcode === A4TECH_COMMAND.statusReporting) {
        state.reporting = frame[8] === 1;
      } else if (opcode === A4TECH_COMMAND.status && state.reporting) {
        const status = new Uint8Array(A4TECH_REPORT_LENGTH);
        if (streamMode) {
          status.set([0x07, 0x01, 0x07, 0x01, 0x02, 0x00, 0x40, 0x00, 0x84, 0x2f, 0x00, 0x0d, 0x0c, 0x11, 0x00, 0x00]);
          const event = { reportId: A4TECH_REPORT_ID, data: toView(status.slice(1)) } as HIDInputReportEvent;
          for (const listener of listeners) listener(event);
          return;
        }
        status.set([
          A4TECH_REPORT_ID, 0x01, A4TECH_REPORT_ID, 0x01, 0x02, 0x00, 0x40, 0x00,
          LEVEL_COUNT, LEVEL, 0x40, 0x40, state.code, state.pollingCode, 0x00, 0x00,
        ]);
        const event = { reportId: A4TECH_REPORT_ID, data: toView(status.slice(1)) } as HIDInputReportEvent;
        for (const listener of listeners) listener(event);
      }
    },
    async receiveFeatureReport(_reportId: number) {
      const request = sent.at(-1)!;
      const reply = new Uint8Array(A4TECH_REPORT_LENGTH - 1);
      reply.set(request.slice(1));
      if (request[1] === A4TECH_COMMAND.info) {
        reply[0] = A4TECH_COMMAND.info;
        const family = options.family ?? PROFILE;
        const frame = new Uint8Array(17);
        frame.set([A4TECH_REPORT_ID, A4TECH_COMMAND.info, 0, 0, 0, 0, 0, 0, 0, 0x22, family & 0xff, family >> 8, 0x15, 0, 1, 0, 0x0f]);
        reply.set(frame.slice(1));
      }
      return reply;
    },
  };
  return {
    device,
    sent,
    state,
    set streamInsteadOfStatus(value: boolean) { streamMode = value; },
  };
}

function fakeR90PlusDevice(options: { dpiCode?: number; pollingCode?: number; family?: number; debounceMs?: number; oscar?: boolean; factory?: boolean } = {}) {
  const sent: Uint8Array[] = [];
  const page1f = new Array<number>(A4TECH_R90_PLUS_PAGE_WORDS).fill(0);
  page1f[0] = 0xa4a4;
  page1f[1] = 0xffff;
  page1f[4] = 0x0000;
  page1f[5] = 0x0000;
  page1f[6] = options.dpiCode ?? 0x73;
  page1f[7] = options.dpiCode ?? 0x73;
  page1f[9] = 0x68;
  page1f[10] = 0x68;
  page1f[12] = 0x24;
  page1f[13] = 0x24;
  page1f[15] = 0x2e;
  page1f[16] = 0x2e;
  page1f[18] = 0x73;
  page1f[19] = 0x73;
  page1f[30] = options.pollingCode ?? 0x02;
  page1f[31] = 0x0043;
  const { sum, weighted } = a4techBlockChecksums(page1f);
  page1f[2] = sum;
  page1f[3] = weighted;

  if (options.factory) page1f.splice(0, page1f.length, ...factoryWords("0x1f"));

  const page20 = new Array<number>(options.oscar || options.factory ? A4TECH_R90_PLUS_DEFAULT_MAX_WORDS : A4TECH_R90_PLUS_PROFILE_WORDS).fill(0);
  if (options.factory) {
    factoryWords("0x20").forEach((word, index) => {
      page20[index] = word;
    });
  } else if (options.oscar) {
    const buttons = Array.from({ length: 24 }, () => ({ press: [] as number[], release: [] as number[] }));
    for (const def of A4TECH_R90_PLUS_BUTTONS) {
      buttons[def.index] = a4techOscarActionFromLabel(def.defaultAction)!;
    }
    const img = a4techOscarEncodeImage({
      profileCount: 1,
      activeProfile: 0,
      options: 0x0040,
      debounceMs: options.debounceMs ?? 1,
      shootTable22: new Array(22).fill(A4TECH_OSCAR_OP.NULL),
      profiles: [{
        buttons,
        wheelDown: [A4TECH_OSCAR_OP.WHEEL_DOWN],
        wheelUp: [A4TECH_OSCAR_OP.WHEEL_UP],
        backlight: [0, 0],
      }],
    });
    img[0] = A4TECH_OSCAR_MAGIC;
    for (let i = 0; i < img.length; i += 1) page20[i] = img[i]!;
  } else {
    page20[0] = 0xa4a4;
    page20[1] = 0xffff;
    page20[5] = 0x0040;
    page20[6] = options.debounceMs ?? 1;
    page20[589] = 0x0239;
    const sums20 = a4techBlockChecksums(page20);
    page20[2] = sums20.sum;
    page20[3] = sums20.weighted;
  }

  const listeners: Array<(event: HIDInputReportEvent) => void> = [];
  let unlocked = false;
  let flashUnlocked = false;

  const device = {
    vendorId: A4TECH_VENDOR_ID,
    productId: A4TECH_R90_PLUS_PRODUCT_ID,
    productName: "USB Device ",
    opened: false,
    collections: [configCollection(A4TECH_LEGACY_USAGE_PAGE, A4TECH_R90_PLUS_FAMILY)],
    addEventListener(type: string, listener: (event: HIDInputReportEvent) => void) {
      if (type === "inputreport") listeners.push(listener);
    },
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendFeatureReport(_reportId: number, data: BufferSource) {
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data as ArrayBuffer);
      const frame = Uint8Array.of(A4TECH_REPORT_ID, ...view);
      sent.push(frame);
      const opcode = frame[1]!;
      if (opcode === A4TECH_COMMAND.unlock) {
        unlocked = true;
      } else if (opcode === A4TECH_COMMAND.flashLock) {
        flashUnlocked = frame[7] === 0x01;
      } else if (opcode === A4TECH_COMMAND.configBlock && frame[2] === 0x79 && frame[3] === A4TECH_R90_PLUS_CONFIG_PAGE && flashUnlocked) {
        const wordOff = frame[4]!;
        for (let i = 0; i < 16; i += 1) {
          page1f[wordOff + i] = frame[8 + i * 2]! | (frame[8 + i * 2 + 1]! << 8);
        }
      } else if (opcode === A4TECH_COMMAND.configBlock && frame[2] === 0x01 && frame[3] === A4TECH_R90_PLUS_CONFIG_PAGE && flashUnlocked) {
        page1f[0] = frame[8]! | (frame[9]! << 8);
      } else if (opcode === A4TECH_COMMAND.configBlock && frame[2] === 0x79 && frame[3]! >= A4TECH_R90_PLUS_PROFILE_PAGE && frame[3]! <= A4TECH_R90_PLUS_PROFILE_PAGE + 6 && flashUnlocked) {
        const wordOff = ((frame[3]! - A4TECH_R90_PLUS_PROFILE_PAGE) << 8) | frame[4]!;
        for (let i = 0; i < 16; i += 1) {
          if (wordOff + i < page20.length) {
            page20[wordOff + i] = frame[8 + i * 2]! | (frame[8 + i * 2 + 1]! << 8);
          }
        }
      } else if (opcode === A4TECH_COMMAND.configBlock && frame[2] === 0x01 && frame[3] === A4TECH_R90_PLUS_PROFILE_PAGE && flashUnlocked) {
        page20[0] = frame[8]! | (frame[9]! << 8);
      }
    },
    async receiveFeatureReport(_reportId: number) {
      const request = sent.at(-1)!;
      const reply = new Uint8Array(A4TECH_LEGACY_REPORT_LENGTH - 1);
      reply.set(request.slice(1));
      if (request[1] === A4TECH_COMMAND.oscarInfo) {
        const frame = new Uint8Array(A4TECH_LEGACY_REPORT_LENGTH);
        frame.set([
          A4TECH_REPORT_ID, A4TECH_COMMAND.oscarInfo, 0, 0, 0, 0, 0, 0,
          0x01, 0x00, 0xe8, 0x03, 0x00, 0x1f, 0x00, 0x20, 0x00, 0x27,
        ]);
        reply.set(frame.slice(1));
      } else if (request[1] === A4TECH_COMMAND.info) {
        const family = options.family ?? A4TECH_R90_PLUS_FAMILY;
        const frame = new Uint8Array(A4TECH_LEGACY_REPORT_LENGTH);
        frame.set([A4TECH_REPORT_ID, A4TECH_COMMAND.info, 0, 0, 0, 0, 0, 0, 0, 0x22, family & 0xff, family >> 8, 0xd1, 0, 0, 0, 0x0f]);
        reply.set(frame.slice(1));
      } else if (request[1] === A4TECH_COMMAND.memoryRead && unlocked && request[3] === A4TECH_R90_PLUS_CONFIG_PAGE) {
        const wordOff = request[4]!;
        const frame = new Uint8Array(A4TECH_LEGACY_REPORT_LENGTH);
        frame.set([A4TECH_REPORT_ID, A4TECH_COMMAND.memoryRead, 0x00, A4TECH_R90_PLUS_CONFIG_PAGE, (wordOff + 32) & 0xff, 0x1c, 0x00, 0x00]);
        for (let i = 0; i < 32; i += 1) {
          const w = page1f[wordOff + i] ?? 0;
          frame[8 + i * 2] = w & 0xff;
          frame[8 + i * 2 + 1] = (w >> 8) & 0xff;
        }
        reply.set(frame.slice(1));
      } else if (request[1] === A4TECH_COMMAND.memoryRead && unlocked && request[3]! >= A4TECH_R90_PLUS_PROFILE_PAGE && request[3]! <= A4TECH_R90_PLUS_PROFILE_PAGE + 6) {
        const wordOff = ((request[3]! - A4TECH_R90_PLUS_PROFILE_PAGE) << 8) | request[4]!;
        const nextAddr = (A4TECH_R90_PLUS_PROFILE_PAGE << 8) + wordOff + 32;
        const frame = new Uint8Array(A4TECH_LEGACY_REPORT_LENGTH);
        frame.set([A4TECH_REPORT_ID, A4TECH_COMMAND.memoryRead, 0x00, (nextAddr >> 8) & 0xff, nextAddr & 0xff, 0x1c, 0x00, 0x00]);
        for (let i = 0; i < 32; i += 1) {
          const w = page20[wordOff + i] ?? 0;
          frame[8 + i * 2] = w & 0xff;
          frame[8 + i * 2 + 1] = (w >> 8) & 0xff;
        }
        reply.set(frame.slice(1));
      }
      return toView(reply);
    },
  };
  const emitInput = (payload: Uint8Array) => {
    const event = { reportId: A4TECH_REPORT_ID, data: toView(payload) } as unknown as HIDInputReportEvent;
    for (const listener of listeners) listener(event);
  };
  return { device, sent, page1f, page20, emitInput };
}

function clientOf(options: { code?: number; pollingCode?: number; family?: number } = {}) {
  const fake = fakeDevice(options);
  const client = new A4techHidClient(fake.device as unknown as HIDDevice);
  return { ...fake, client };
}

function r90PlusClientOf(options: { dpiCode?: number; pollingCode?: number; family?: number; debounceMs?: number; oscar?: boolean } = {}) {
  const fake = fakeR90PlusDevice(options);
  const client = new A4techHidClient(fake.device as unknown as HIDDevice);
  return { ...fake, client };
}

test("only verified A4Tech vendor collections are claimed", () => {
  const { device } = fakeDevice();
  assert.equal(A4techHidClient.isSupported(device as unknown as HIDDevice), true);

  const { device: r90 } = fakeR90PlusDevice();
  assert.equal(A4techHidClient.isSupported(r90 as unknown as HIDDevice), true);

  const noCollection = { ...device, collections: [] };
  assert.equal(A4techHidClient.isSupported(noCollection as unknown as HIDDevice), false);
});

test("only the R90 Plus client carries a button reset", () => {
  assert.equal("resetButtonMappings" in clientOf().client, false);
  assert.equal("resetButtonMappings" in r90PlusClientOf().client, true);
});

test("readStatus reports the active preset and rate the R36 Ultra pushed", async () => {
  const { client, sent } = clientOf({ code: 0x48, pollingCode: 0x11 });
  const status = await client.readStatus();
  assert.equal(status.brand, "A4Tech");
  assert.equal(status.dpi, 3190);
  assert.equal(status.pollingRateHz, 2000);
  assert.equal(status.firmware[0], "15");
  assert.equal(status.activeProfile, LEVEL);
  assert.deepEqual([...sent.at(-1)!].slice(0, 9), [A4TECH_REPORT_ID, A4TECH_COMMAND.statusReporting, 0, 0, 0, 0, 0, 0, 0]);
});

test("readStatus refuses a configuration family it has not measured", async () => {
  const { client } = clientOf({ family: 0x04ec });
  await assert.rejects(() => client.readStatus(), /Unverified A4Tech configuration family/);
});

test("setDpi writes a sensitivity frame and confirms it through the status report", async () => {
  const { client, sent } = clientOf({ code: 0x16, pollingCode: 0x01 });
  const confirmed = await client.setDpi(3200);
  assert.equal(confirmed, 3190);
  const sensitivity = sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity).at(-1)!;
  assert.deepEqual([...sensitivity.slice(0, 14)], [
    A4TECH_REPORT_ID, A4TECH_COMMAND.sensitivity, 0, 0, 0, 0, 0, 0, LEVEL_COUNT, LEVEL - 1, 0x40, 0x40, 0x48, 0x01,
  ]);
});

test("setPollingRate keeps the active preset and only swaps the rate code", async () => {
  const { client, sent } = clientOf({ code: 0x48, pollingCode: 0x01 });
  const rate = await client.setPollingRate(2000);
  assert.equal(rate, 2000);
  const sensitivity = sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity).at(-1)!;
  assert.equal(sensitivity[12], 0x48);
  assert.equal(sensitivity[13], 0x11);
});

test("the driver reports the rates and DPI grid its receiver accepts", () => {
  const { client } = clientOf();
  assert.equal(client.pollIntervalMs, 0);
  assert.deepEqual(client.getSupportedPollingRates(), [1000, 2000]);
  assert.equal(client.getDpiOptions()[0], 100);
  assert.equal(A4TECH_R36_ULTRA_FAMILY, PROFILE);
});

test("setPollingRate rejects a rate the R36 Ultra does not offer", async () => {
  const { client } = clientOf();
  await assert.rejects(() => client.setPollingRate(4000), RangeError);
});

test("setDpi rejects a DPI outside the linked encoder's range", async () => {
  const { client } = clientOf();
  await assert.rejects(() => client.setDpi(20_000), RangeError);
});

test("a streamed status report is recovered with one sensitivity write", async () => {
  const fake = fakeDevice({ code: 0x48, pollingCode: 0x11 });
  const client = new A4techHidClient(fake.device as unknown as HIDDevice);
  const status = await client.readStatus();
  assert.equal(status.dpi, 3190);
  fake.streamInsteadOfStatus = true;
  const setDpi = client.setDpi(3190);
  await assert.rejects(() => setDpi, /did not answer the status request/);
});

test("the recovery path repeats the caller's own values", async () => {
  const fake = fakeDevice({ code: 0x48, pollingCode: 0x11 });
  const client = new A4techHidClient(fake.device as unknown as HIDDevice);
  await client.readStatus();
  const before = fake.sent.filter((f) => f[1] === A4TECH_COMMAND.sensitivity).length;
  fake.streamInsteadOfStatus = true;
  await client.setPollingRate(2000).catch(() => undefined);
  const after = fake.sent.filter((f) => f[1] === A4TECH_COMMAND.sensitivity);
  for (const frame of after.slice(before)) {
    assert.equal(frame[12], 0x48);
    assert.equal(frame[13], 0x11);
  }
});

test("setters refuse a device of another configuration family before writing", async () => {
  const { client, sent } = clientOf({ family: 0x04ec });
  await assert.rejects(() => client.setDpi(800), /Unverified A4Tech configuration family/);
  await assert.rejects(() => client.setPollingRate(2000), /Unverified A4Tech configuration family/);
  assert.equal(sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity).length, 0);
});

test("setDpi refuses to guess an unknown polling rate", async () => {
  const { client, sent } = clientOf({ code: 0x16, pollingCode: 0x02 });
  await assert.rejects(() => client.setDpi(800), /no known polling rate/);
  assert.equal(sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity).length, 0);
});

// --- Bloody R90 Plus (09da:56dc, 0xFF30 72-byte) ---

test("Bloody R90 Plus reads DPI, polling rate, and firmware from flash page 0x1f", async () => {
  const { client } = r90PlusClientOf({ dpiCode: 0x73, pollingCode: 0x02 });
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500]);
  assert.equal(client.getDpiOptions().at(-1), 5000);

  const status = await client.readStatus();
  assert.equal(status.brand, "A4Tech");
  assert.equal(status.name, "A4Tech Bloody R90 Plus");
  assert.equal(status.dpi, 5000);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(status.debounceMs, 1);
  assert.equal(status.ui?.showAdvancedSection, true);
  assert.equal(status.ui?.hideProcessingCard, true);
  assert.equal(status.firmware[0], "D1");
  assert.equal(status.activeProfile, 1);
});

test("Bloody R90 Plus setDpi updates live RAM, persists flash page 0x1f, and confirms readback", async () => {
  const { client, sent, page1f } = r90PlusClientOf({ dpiCode: 0x73, pollingCode: 0x02 });
  const confirmed = await client.setDpi(1600);
  assert.equal(confirmed, 1600);
  assert.equal(page1f[6], 0x24);
  assert.equal(page1f[7], 0x24);
  assert.equal(page1f[0], 0xa4a4);

  const live = sent.filter((f) => f[1] === A4TECH_COMMAND.sensitivity).at(-1)!;
  assert.deepEqual([...live.slice(0, 14)], [
    A4TECH_REPORT_ID, A4TECH_COMMAND.sensitivity, 0, 0, 0, 0, 0, 0, 0x00, 0x00, 0x24, 0x24, 0x00, 0x02,
  ]);
});

test("Bloody R90 Plus setPollingRate updates live RAM, persists flash page 0x1f, and confirms readback", async () => {
  const { client, page1f } = r90PlusClientOf({ dpiCode: 0x73, pollingCode: 0x02 });
  assert.equal(await client.setPollingRate(250), 250);
  assert.equal(page1f[30], 0x04);
  assert.equal(await client.setPollingRate(125), 125);
  assert.equal(page1f[30], 0x08);
});

test("Bloody R90 Plus rejects unsupported DPI, polling rate, or unverified family", async () => {
  const { client } = r90PlusClientOf();
  await assert.rejects(() => client.setDpi(6000), RangeError);
  await assert.rejects(() => client.setPollingRate(1000), RangeError);

  const { client: wrongFamily } = r90PlusClientOf({ family: 0x0099 });
  await assert.rejects(() => wrongFamily.readStatus(), /Unverified A4Tech configuration family/);
});

test("Bloody R90 Plus setDebounceTime persists flash page 0x20, sends live 0x0c, and confirms readback", async () => {
  const { device, sent, page20 } = fakeR90PlusDevice({ debounceMs: 1 });
  const client = new A4techHidClient(device as unknown as HIDDevice);

  assert.equal(client.getDebounceMaxMs(), 18);
  assert.equal(client.getDebounceOptions().length, 18);
  assert.equal(await client.setDebounceTime(5), 5);
  assert.equal(page20[6], 5);

  const flashChunks = sent.filter((f) => f[1] === A4TECH_COMMAND.configBlock && f[2] === 0x79 && f[3]! >= A4TECH_R90_PLUS_PROFILE_PAGE);
  assert.equal(flashChunks.length, 37);
  const liveKeyResponse = sent.find((f) => f[1] === A4TECH_COMMAND.keyResponse);
  assert.ok(liveKeyResponse);
  assert.equal(liveKeyResponse[9], 0x80);
  assert.equal(liveKeyResponse[10], 5);

  const status = await client.readStatus();
  assert.equal(status.debounceMs, 5);
  await assert.rejects(() => client.setDebounceTime(0), RangeError);
  await assert.rejects(() => client.setDebounceTime(19), RangeError);
});

test("Bloody R90 Plus enables passive report 7 notifications and updates battery on 0x09 frames", async () => {
  const { client, sent, emitInput } = r90PlusClientOf();
  assert.equal(client.pollIntervalMs, 30_000);

  let changes = 0;
  assert.equal(await client.startNotifications(() => { changes += 1; }), true);
  assert.ok(
    sent.some((f) => f[1] === A4TECH_COMMAND.statusReporting && f[8] === 0x01),
    "expected 07 09 ... 01 to enable passive report 7",
  );

  const initial = await client.readStatus();
  assert.equal(initial.batteryPercent, null);
  assert.equal(initial.batteryState, "Unknown");
  assert.equal(initial.ui?.forceShowBattery, true);

  // Captured discharging report (without leading report ID 0x07, as delivered by WebHID)
  emitInput(Uint8Array.from([0x09, 0xff, 0xfb, 0xff, 0x7f, 0x01, 0x00]));
  assert.equal(changes, 1);
  const discharging = await client.readStatus();
  assert.equal(discharging.batteryPercent, 100);
  assert.equal(discharging.batteryState, "Discharging");
  assert.equal(discharging.batteryVoltageMv, null);

  emitInput(Uint8Array.from([0x09, 0xff, 0xc3, 0x0d, 0x77, 0x01, 0x00]));
  assert.equal(changes, 2);
  const lower = await client.readStatus();
  assert.equal(lower.batteryPercent, 48);
  assert.equal(lower.batteryVoltageMv, 3787);

  // Captured charging report
  emitInput(Uint8Array.from([0x09, 0xff, 0xfb, 0xff, 0xbf, 0x01, 0x00]));
  assert.equal(changes, 3);
  const charging = await client.readStatus();
  assert.equal(charging.batteryPercent, 99);
  assert.equal(charging.batteryState, "Charging");

  // Full charge report
  emitInput(Uint8Array.from([0x09, 0xff, 0xfb, 0xff, 0xff, 0x01, 0x00]));
  assert.equal(changes, 4);
  const full = await client.readStatus();
  assert.equal(full.batteryPercent, 100);
  assert.equal(full.batteryState, "Full");
});

test("Bloody R90 Plus remaps buttons and writes/reads/clears onboard Oscar macros", async () => {
  const { client } = r90PlusClientOf({ oscar: true, debounceMs: 2 });

  const initial = await client.readStatus();
  assert.equal(initial.ui?.aresonMacros, true);
  assert.equal(initial.buttonMappings?.["Left"], "Left Click");
  assert.equal(initial.buttonMappings?.["Forward"], "Forward");
  assert.equal(initial.buttonMappings?.["Button N"], "DPI -");

  // Guard against unbinding the sole Left Click button.
  await assert.rejects(() => client.setButtonMapping("Left", "Disabled"), RangeError);

  // Remap Forward to Mute and verify persistence.
  assert.equal(await client.setButtonMapping("Forward", "Mute"), "Mute");
  const afterRemap = await client.readStatus();
  assert.equal(afterRemap.buttonMappings?.["Forward"], "Mute");

  // Write a hold-mode macro to Button 1 and read it back.
  await client.setMacro("Button 1", {
    name: "Copy",
    repeat: "hold",
    events: [
      { kind: "modifier", code: 0x01, press: true, delayMs: 10 },
      { kind: "key", code: 0x06, press: true, delayMs: 25 },
      { kind: "key", code: 0x06, press: false, delayMs: 10 },
      { kind: "modifier", code: 0x01, press: false, delayMs: 0 },
    ],
  });
  const afterMacro = await client.readStatus();
  assert.equal(afterMacro.buttonMappings?.["Button 1"], "Macro");
  assert.equal(afterMacro.buttonMappings?.["Forward"], "Mute");

  const macros = await client.getMacros();
  assert.equal(macros.length, A4TECH_R90_PLUS_BUTTONS.length);
  const btn1Idx = A4TECH_R90_PLUS_BUTTONS.findIndex((b) => b.label === "Button 1");
  assert.ok(macros[btn1Idx]);
  assert.equal(macros[btn1Idx]!.repeat, "hold");
  assert.equal(macros[btn1Idx]!.events.length, 4);

  // Debounce update still works cleanly on the dynamically sized Oscar image.
  assert.equal(await client.setDebounceTime(6), 6);
  const afterDebounce = await client.readStatus();
  assert.equal(afterDebounce.debounceMs, 6);
  assert.equal(afterDebounce.buttonMappings?.["Button 1"], "Macro");

  // Clear macro restores default action.
  await client.clearMacro("Button 1");
  const afterClear = await client.readStatus();
  assert.equal(afterClear.buttonMappings?.["Button 1"], "DPI +");
  const clearedMacros = await client.getMacros();
  assert.equal(clearedMacros[btn1Idx], null);
});

test("A4techHidClient setMacro persists macros whose bytecode matches Double Click", async () => {
  const { device } = fakeR90PlusDevice({ oscar: true });
  const client = new A4techHidClient(device as unknown as HIDDevice);

  await client.setMacro("Button 1", {
    name: "Double Click Macro",
    repeat: 1,
    events: [
      { kind: "mouse", code: 0x01, press: true, delayMs: 64 },
      { kind: "mouse", code: 0x01, press: false, delayMs: 64 },
      { kind: "mouse", code: 0x01, press: true, delayMs: 64 },
      { kind: "mouse", code: 0x01, press: false, delayMs: 0 },
    ],
  });
  const status = await client.readStatus();
  assert.equal(status.buttonMappings?.["Button 1"], "Double Click");
});

test("A4techHidClient rejects incomplete config page reads instead of flashing zeros", async () => {
  const { device } = fakeR90PlusDevice({ dpiCode: 0x73, pollingCode: 0x02 });
  const origReceive = device.receiveFeatureReport.bind(device);
  let configReads = 0;
  device.receiveFeatureReport = async (reportId: number) => {
    const reply = await origReceive(reportId);
    if (reply.getUint8(0) === A4TECH_COMMAND.memoryRead && reply.getUint8(2) === A4TECH_R90_PLUS_CONFIG_PAGE) {
      configReads += 1;
      if (configReads === 2) {
        return toView(new Uint8Array(reply.buffer, reply.byteOffset, 15));
      }
    }
    return reply;
  };
  const client = new A4techHidClient(device as unknown as HIDDevice);
  await assert.rejects(() => client.setDpi(800), /incomplete config page/i);
});

test("A4techHidClient setDpi rejects corrupted config page checksums before flashing", async () => {
  const { device, page1f } = fakeR90PlusDevice({ dpiCode: 0x73, pollingCode: 0x02 });
  page1f[31] ^= 0x0001;
  const client = new A4techHidClient(device as unknown as HIDDevice);
  await assert.rejects(() => client.setDpi(800), /checksum mismatch/i);
});

test("A4techHidClient resetButtonMappings restores defaults and getMacros preserves name and repeat", async () => {
  const { device } = fakeR90PlusDevice({ oscar: true });
  const client = new A4techHidClient(device as unknown as HIDDevice);

  await client.setButtonMapping("Forward", "Mute");
  await client.setMacro("Button 1", {
    name: "Rapid Fire",
    repeat: 3,
    events: [
      { kind: "mouse", code: 0x01, press: true, delayMs: 20 },
      { kind: "mouse", code: 0x01, press: false, delayMs: 20 },
    ],
  });

  const macros = await client.getMacros();
  const btn1Idx = A4TECH_R90_PLUS_BUTTONS.findIndex((b) => b.label === "Button 1");
  assert.equal(macros[btn1Idx]?.name, "Rapid Fire");
  assert.equal(macros[btn1Idx]?.repeat, 3);
  assert.equal(macros[btn1Idx]?.events.length, 2);

  await client.resetButtonMappings!();
  const status = await client.readStatus();
  assert.equal(status.buttonMappings?.["Forward"], "Forward");
  assert.equal(status.buttonMappings?.["Button 1"], "DPI +");
  assert.equal((await client.getMacros())[btn1Idx], null);
});

test("A4techHidClient rolls back config page 0x1f with 0xa4a4 marker on mid-write failure", async () => {
  const { device, page1f } = fakeR90PlusDevice({ dpiCode: 0x73, pollingCode: 0x02 });
  const origSend = device.sendFeatureReport.bind(device);
  let configChunks = 0;
  let failedOnce = false;
  device.sendFeatureReport = async (reportId: number, data: BufferSource) => {
    const view = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data as ArrayBuffer);
    if (!failedOnce && view[0] === A4TECH_COMMAND.configBlock && view[1] === 0x79 && view[2] === A4TECH_R90_PLUS_CONFIG_PAGE) {
      configChunks += 1;
      if (configChunks === 3) {
        failedOnce = true;
        throw new Error("Simulated USB drop mid-write");
      }
    }
    return origSend(reportId, data);
  };
  const client = new A4techHidClient(device as unknown as HIDDevice);
  await assert.rejects(() => client.setDpi(800), /Simulated USB drop/);
  assert.equal(page1f[0], 0xa4a4);
  const status = await client.readStatus();
  assert.equal(status.dpi, 5000);
});

test("A4techHidClient rolls back profile page 0x20 with 0xa4a4 marker on mid-write failure", async () => {
  const { device, page20 } = fakeR90PlusDevice({ oscar: true });
  const origSend = device.sendFeatureReport.bind(device);
  let profileChunks = 0;
  let failedOnce = false;
  device.sendFeatureReport = async (reportId: number, data: BufferSource) => {
    const view = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data as ArrayBuffer);
    if (!failedOnce && view[0] === A4TECH_COMMAND.configBlock && view[1] === 0x79 && view[2]! >= A4TECH_R90_PLUS_PROFILE_PAGE) {
      profileChunks += 1;
      if (profileChunks === 3) {
        failedOnce = true;
        throw new Error("Simulated USB drop mid-profile-write");
      }
    }
    return origSend(reportId, data);
  };
  const client = new A4techHidClient(device as unknown as HIDDevice);
  await assert.rejects(() => client.setButtonMapping("Forward", "Mute"), /Simulated USB drop/);
  assert.equal(page20[0], 0xa4a4);
  const status = await client.readStatus();
  assert.equal(status.buttonMappings?.["Forward"], "Forward");
});

type R90Fake = ReturnType<typeof fakeR90PlusDevice>;

function onFlashWrite(fake: R90Fake, decide: (index: number) => "store" | "lose" | "fail") {
  const send = fake.device.sendFeatureReport.bind(fake.device);
  let index = 0;
  fake.device.sendFeatureReport = async (reportId: number, data: BufferSource) => {
    if ((data as Uint8Array)[0] !== A4TECH_COMMAND.configBlock) return send(reportId, data);
    const outcome = decide(index);
    index += 1;
    if (outcome === "fail") throw new Error("Simulated USB failure");
    if (outcome === "store") await send(reportId, data);
  };
}

const r90PlusChanges: Array<[string, number, (client: A4techHidClient) => Promise<unknown>]> = [
  ["setDpi", 9, (client) => client.setDpi(1600)],
  ["setPollingRate", 9, (client) => client.setPollingRate(250)],
  ["setButtonMapping", 39, (client) => client.setButtonMapping("Forward", "Mute")],
  ["setDebounceTime", 39, (client) => client.setDebounceTime(7)],
];

function assertFactoryFlash(fake: R90Fake, message: string) {
  assert.equal(fake.page1f[0], A4TECH_OSCAR_MAGIC, message);
  assert.deepEqual(fake.page1f.slice(2), factoryWords("0x1f").slice(2), message);
  assert.equal(fake.page20[0], A4TECH_OSCAR_MAGIC, message);
  assert.deepEqual(fake.page20.slice(2, 608), factoryWords("0x20").slice(2), message);
}

test("Bloody R90 Plus reset keeps a factory-fresh button layout", async () => {
  const fake = fakeR90PlusDevice({ factory: true });
  const client = new A4techHidClient(fake.device as unknown as HIDDevice);
  const factory = await client.readStatus();
  assert.equal(factory.buttonMappings?.["Button 1"], "DPI +");
  assert.equal(factory.buttonMappings?.["Button N"], "DPI -");
  assert.equal(factory.buttonMappings?.["Button 3"], "Cycle Profiles");
  assert.deepEqual(factory.defaultButtonMappings, factory.buttonMappings);

  const words = factoryWords("0x20");
  await client.resetButtonMappings!();
  assert.deepEqual(fake.page20.slice(16, words[7]), words.slice(16, words[7]));

  await client.setButtonMapping("Button 1", "Mute");
  await client.setButtonMapping("Button 3", "Disabled");
  await client.resetButtonMappings!();
  assert.deepEqual((await client.readStatus()).buttonMappings, factory.buttonMappings);
  assert.deepEqual(fake.page20.slice(16, words[7]), words.slice(16, words[7]));
});

for (const [name, writes, change] of r90PlusChanges) {
  test(`Bloody R90 Plus ${name} restores the page when a flash write is lost without an error`, async () => {
    for (let lost = 0; lost < writes; lost += 1) {
      const fake = fakeR90PlusDevice({ factory: true });
      onFlashWrite(fake, (index) => (index === lost ? "lose" : "store"));
      const outcome = await change(new A4techHidClient(fake.device as unknown as HIDDevice)).then(() => "stored", () => "refused");
      if (outcome === "refused") assertFactoryFlash(fake, `${name}, write ${lost}`);
      const status = await new A4techHidClient(fake.device as unknown as HIDDevice).readStatus();
      assert.ok(status.buttonMappings, `${name}, write ${lost}`);
    }
  });

  test(`Bloody R90 Plus ${name} restores the page after several failed writes in a row`, async () => {
    for (let first = 0; first < writes; first += 1) {
      const fake = fakeR90PlusDevice({ factory: true });
      onFlashWrite(fake, (index) => (index >= first && index < first + 4 ? "fail" : "store"));
      await assert.rejects(() => change(new A4techHidClient(fake.device as unknown as HIDDevice)), /Simulated USB failure/);
      assertFactoryFlash(fake, `${name}, write ${first}`);
    }
  });
}

for (const [name, writes, change] of r90PlusChanges) {
  test(`Bloody R90 Plus ${name} gets its page back when the receiver returns after leaving mid-write`, async () => {
    for (let first = 1; first < writes; first += 1) {
      const fake = fakeR90PlusDevice({ factory: true });
      let gone = false;
      onFlashWrite(fake, (index) => {
        if (index === first) gone = true;
        return gone ? "fail" : "store";
      });
      await assert.rejects(() => change(new A4techHidClient(fake.device as unknown as HIDDevice)), /Simulated USB failure/);
      assert.equal(name.startsWith("setDpi") || name.startsWith("setPolling") ? fake.page1f[0] : fake.page20[0], 0xffff);

      gone = false;
      const status = await new A4techHidClient(fake.device as unknown as HIDDevice).readStatus();
      assertFactoryFlash(fake, `${name}, write ${first}`);
      assert.equal(status.dpi, 1000);
      assert.equal(status.debounceMs, 1);
      assert.equal(status.buttonMappings?.["Forward"], "Forward");
    }
  });

  test(`Bloody R90 Plus ${name} succeeds when one reply is lost after the page is stored`, async () => {
    for (let lost = 0; ; lost += 1) {
      const fake = fakeR90PlusDevice({ factory: true });
      const receive = fake.device.receiveFeatureReport.bind(fake.device);
      let replies = 0;
      fake.device.receiveFeatureReport = async (reportId: number) => {
        const committed = fake.sent.some((frame) => frame[1] === A4TECH_COMMAND.configBlock && frame[2] === 0x01);
        if (committed && replies++ === lost) throw new Error("Simulated missing reply");
        return receive(reportId);
      };
      await change(new A4techHidClient(fake.device as unknown as HIDDevice));
      if (replies <= lost) break;
    }
  });
}

test("Bloody R90 Plus leaves a readable page alone after an interrupted write", async () => {
  const broken = await interruptR90();

  const other = fakeR90PlusDevice({ oscar: true });
  const status = await new A4techHidClient(other.device as unknown as HIDDevice).readStatus();
  assert.equal(status.dpi, 5000);
  assert.equal(other.sent.some((frame) => frame[1] === A4TECH_COMMAND.configBlock), false);

  assert.equal((await new A4techHidClient(broken.device as unknown as HIDDevice).readStatus()).dpi, 1000);
  assertFactoryFlash(broken, "after the other mouse was read");
});

async function interruptR90(key?: string) {
  const fake = fakeR90PlusDevice({ factory: true });
  const send = fake.device.sendFeatureReport.bind(fake.device);
  if (key) Object.assign(fake.device, { infoKey: key });
  onFlashWrite(fake, (index) => (index === 0 ? "store" : "fail"));
  await assert.rejects(() => new A4techHidClient(fake.device as unknown as HIDDevice).setDpi(1600), /Simulated USB failure/);
  assert.equal(fake.page1f[0], 0xffff);
  fake.device.sendFeatureReport = send;
  return fake;
}
const wroteFlash = (fake: R90Fake) => fake.sent.some((frame) => frame[1] === A4TECH_COMMAND.configBlock);

test("Bloody R90 Plus does not get another mouse's settings while it does not answer", async () => {
  const broken = await interruptR90();
  const other = fakeR90PlusDevice({ oscar: true });
  const receive = other.device.receiveFeatureReport.bind(other.device);
  let asleep = true;
  other.device.receiveFeatureReport = async (reportId: number) => {
    if (asleep && other.sent.at(-1)![1] === A4TECH_COMMAND.memoryRead) throw new Error("Simulated silence");
    return receive(reportId);
  };
  await assert.rejects(() => new A4techHidClient(other.device as unknown as HIDDevice).readStatus());
  asleep = false;
  assert.equal((await new A4techHidClient(other.device as unknown as HIDDevice).readStatus()).dpi, 5000);
  assert.equal(wroteFlash(other), false);
  await new A4techHidClient(broken.device as unknown as HIDDevice).readStatus();
  assertFactoryFlash(broken, "the interrupted mouse");
});

test("Bloody R90 Plus gets its page back when the browser hands out a new device after a replug", async () => {
  const broken = await interruptR90();
  broken.device.opened = false;
  const replugged = { ...broken.device };
  assert.equal((await new A4techHidClient(replugged as unknown as HIDDevice).readStatus()).dpi, 1000);
  assertFactoryFlash(broken, "after the replug");
});

test("Bloody R90 Plus gets its newest page back when it was interrupted twice", async () => {
  const fake = await interruptR90();
  const first = fake.device as unknown as HIDDevice;
  await new A4techHidClient(first).readStatus();
  await interruptAgain(fake, first);
  fake.device.opened = false;
  const second = { ...fake.device } as unknown as HIDDevice;
  fake.page1f.splice(0, fake.page1f.length, ...factoryWords("0x1f"));
  await new A4techHidClient(second).setDpi(3200);
  await interruptAgain(fake, second);
  assert.equal((await new A4techHidClient(second).readStatus()).dpi, 3200);
  await new A4techHidClient(first).readStatus();
});

async function interruptAgain(fake: R90Fake, device: HIDDevice) {
  const send = device.sendFeatureReport;
  let writes = 0;
  device.sendFeatureReport = async (reportId: number, data: BufferSource) => {
    if ((data as Uint8Array)[0] === A4TECH_COMMAND.configBlock && writes++ > 0) throw new Error("Simulated USB failure");
    return send.call(device, reportId, data);
  };
  await assert.rejects(() => new A4techHidClient(device).setDpi(1600), /Simulated USB failure/);
  assert.equal(fake.page1f[0], 0xffff);
  device.sendFeatureReport = send;
}

test("Bloody R90 Plus pages are told apart by the key of the desktop app", async () => {
  const first = await interruptR90("receiver-a");
  const second = await interruptR90("receiver-b");
  const stranger = fakeR90PlusDevice({ factory: true });
  Object.assign(stranger.device, { infoKey: "receiver-c" });
  stranger.page1f[0] = 0xffff;
  await assert.rejects(() => new A4techHidClient(stranger.device as unknown as HIDDevice).readStatus());
  assert.equal(wroteFlash(stranger), false);
  for (const fake of [first, second]) {
    await new A4techHidClient({ ...fake.device } as unknown as HIDDevice).readStatus();
    assertFactoryFlash(fake, "own page");
  }
});

test("Bloody R90 Plus setDebounceTime repeats a live update that fails once", async () => {
  const fake = fakeR90PlusDevice({ factory: true });
  const send = fake.device.sendFeatureReport.bind(fake.device);
  let failures = 0;
  fake.device.sendFeatureReport = async (reportId: number, data: BufferSource) => {
    if ((data as Uint8Array)[0] === A4TECH_COMMAND.keyResponse && failures++ === 0) throw new Error("Simulated USB failure");
    return send(reportId, data);
  };
  assert.equal(await new A4techHidClient(fake.device as unknown as HIDDevice).setDebounceTime(7), 7);
  assert.equal(fake.page20[6], 7);
  assert.equal(fake.sent.filter((frame) => frame[1] === A4TECH_COMMAND.keyResponse).length, 1);
});

test("Bloody R90 Plus skips live DPI rollback when flash recovery fails", async () => {
  const fake = fakeR90PlusDevice({ factory: true });
  onFlashWrite(fake, () => "fail");
  await assert.rejects(() => new A4techHidClient(fake.device as unknown as HIDDevice).setDpi(1600), /Simulated USB failure/);
  const liveWrites = fake.sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity);
  assert.equal(liveWrites.length, 1);
  assert.deepEqual([...liveWrites[0]!.slice(8, 14)], [0x04, 0x00, 0x24, 0x24, 0x00, 0x02]);
});

test("Bloody R90 Plus restores live DPI when flash unlock fails before writing", async () => {
  const fake = fakeR90PlusDevice({ factory: true });
  const send = fake.device.sendFeatureReport.bind(fake.device);
  fake.device.sendFeatureReport = async (reportId: number, data: BufferSource) => {
    const bytes = data as Uint8Array;
    if (bytes[0] === A4TECH_COMMAND.flashLock && bytes[6] === 0x01) {
      throw new Error("Simulated flash unlock failure");
    }
    return send(reportId, data);
  };
  await assert.rejects(() => new A4techHidClient(fake.device as unknown as HIDDevice).setDpi(1600), /Simulated flash unlock failure/);
  const liveWrites = fake.sent.filter((frame) => frame[1] === A4TECH_COMMAND.sensitivity);
  assert.equal(liveWrites.length, 2);
  assert.deepEqual([...liveWrites.at(-1)!.slice(8, 14)], [0x04, 0x00, 0x16, 0x16, 0x00, 0x02]);
});

test("Bloody R90 Plus reads flash back only after locking it", async () => {
  for (const [name, , change] of r90PlusChanges) {
    const fake = fakeR90PlusDevice({ factory: true });
    await change(new A4techHidClient(fake.device as unknown as HIDDevice));
    let unlocked = false;
    for (const frame of fake.sent) {
      if (frame[1] === A4TECH_COMMAND.flashLock) unlocked = frame[7] === 0x01;
      if (frame[1] === A4TECH_COMMAND.memoryRead) assert.equal(unlocked, false, name);
    }
    assert.equal(unlocked, false, name);
  }
});

test("Bloody R90 Plus accepts a page that reads back correctly on the next attempt", async () => {
  const fake = fakeR90PlusDevice({ factory: true });
  const receive = fake.device.receiveFeatureReport.bind(fake.device);
  let wrong = 0;
  fake.device.receiveFeatureReport = async (reportId: number) => {
    const reply = await receive(reportId);
    const committed = fake.sent.some((frame) => frame[1] === A4TECH_COMMAND.configBlock && frame[2] === 0x01);
    if (committed && wrong < 2 && fake.sent.at(-1)![1] === A4TECH_COMMAND.memoryRead) {
      wrong += 1;
      reply.setUint8(20, reply.getUint8(20) ^ 0xff);
    }
    return reply;
  };
  assert.equal(await new A4techHidClient(fake.device as unknown as HIDDevice).setDpi(1600), 1600);
  assert.equal(fake.sent.filter((frame) => frame[1] === A4TECH_COMMAND.configBlock && frame[2] === 0x01).length, 1);
});

test("Bloody R90 Plus restores the page while the mouse rejects every reply", async () => {
  for (const [name, writes, change] of r90PlusChanges) {
    for (let failed = 0; failed < writes; failed += 1) {
      const fake = fakeR90PlusDevice({ factory: true });
      const receive = fake.device.receiveFeatureReport.bind(fake.device);
      let silent = false;
      fake.device.receiveFeatureReport = async (reportId: number) => {
        if (silent) throw new Error("Simulated missing reply");
        return receive(reportId);
      };
      onFlashWrite(fake, (index) => {
        if (index !== failed) return "store";
        silent = true;
        return "fail";
      });
      await assert.rejects(() => change(new A4techHidClient(fake.device as unknown as HIDDevice)), /Simulated USB failure/);
      assertFactoryFlash(fake, `${name}, write ${failed}`);
    }
  }
});

test("Bloody R90 Plus scopes cached macro metadata by activeProfile", async () => {
  const { device, page20 } = fakeR90PlusDevice({ oscar: true });
  const readImage = () => a4techOscarDecodeImage(page20.slice(0, a4techOscarImageWordLength(page20)!));
  const writeImage = (image: ReturnType<typeof a4techOscarDecodeImage>) => {
    const encoded = a4techOscarEncodeImage(image);
    encoded[0] = A4TECH_OSCAR_MAGIC;
    page20.fill(0);
    for (let i = 0; i < encoded.length; i += 1) page20[i] = encoded[i]!;
  };

  const base = readImage();
  writeImage({
    ...base,
    profileCount: 2,
    activeProfile: 0,
    profiles: [structuredClone(base.profiles[0]!), structuredClone(base.profiles[0]!)],
  });

  const client = new A4techHidClient(device as unknown as HIDDevice);
  const btn1Def = A4TECH_R90_PLUS_BUTTONS.find((b) => b.label === "Button 1")!;
  const btn1Idx = A4TECH_R90_PLUS_BUTTONS.indexOf(btn1Def);

  await client.setMacro("Button 1", {
    name: "Profile 0 Macro",
    repeat: 3,
    events: [
      { kind: "mouse", code: 0x01, press: true, delayMs: 20 },
      { kind: "mouse", code: 0x01, press: false, delayMs: 20 },
    ],
  });
  assert.equal((await client.getMacros())[btn1Idx]?.name, "Profile 0 Macro");

  // Switch to profile 1 with identical macro bytecode on Button 1: profile 0's cached name must not leak.
  const afterWrite = readImage();
  afterWrite.profiles[1]!.buttons[btn1Def.index] = structuredClone(afterWrite.profiles[0]!.buttons[btn1Def.index]!);
  afterWrite.activeProfile = 1;
  writeImage(afterWrite);
  assert.equal((await client.getMacros())[btn1Idx]?.name, "Button 1");

  // Remapping Button 1 on profile 1 must not evict profile 0's cached metadata.
  await client.setButtonMapping("Button 1", "Mute");
  const backToProfile0 = readImage();
  backToProfile0.activeProfile = 0;
  writeImage(backToProfile0);
  assert.equal((await client.getMacros())[btn1Idx]?.name, "Profile 0 Macro");
});
