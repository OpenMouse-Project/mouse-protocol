import assert from "node:assert/strict";
import test from "node:test";

import {
  LINGBAO_M1_PRO_CMD,
  LINGBAO_M1_PRO_DPI_VALUES,
  LINGBAO_M1_PRO_REPORT_ID,
  LINGBAO_M1_PRO_VENDOR_ID,
  LINGBAO_M1_PRO_WIRED_PID,
  LINGBAO_M1_PRO_WIRELESS_PID,
} from "@openmouse/protocol/gearhub/sprime";
import { LingbaoM1ProHidClient } from "./sprime-hid.ts";

interface MockSentReport {
  reportId: number;
  data: Uint8Array;
}

function createMockDevice(
  productId: number,
  replyQueue: Uint8Array[],
): { device: HIDDevice; sent: MockSentReport[] } {
  const sent: MockSentReport[] = [];
  const device = {
    vendorId: LINGBAO_M1_PRO_VENDOR_ID,
    productId,
    opened: false,
    collections: [{
      usagePage: 0xff00,
      usage: 0x01,
      featureReports: [{ reportId: LINGBAO_M1_PRO_REPORT_ID }],
    }],
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendFeatureReport(reportId: number, data: BufferSource) {
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      sent.push({ reportId, data: view.slice() });
    },
    async receiveFeatureReport() {
      const next = replyQueue.shift() ?? new Uint8Array(33);
      return new DataView(next.buffer, next.byteOffset, next.byteLength);
    },
  } as unknown as HIDDevice;

  return { device, sent };
}

function makeInfoReply(options: {
  battery?: number;
  charging?: boolean;
  online?: boolean;
  stage?: number;
  status?: number;
  identify?: string;
  rateCode?: number;
} = {}): Uint8Array {
  const reply = new Uint8Array(33);
  reply[0] = LINGBAO_M1_PRO_REPORT_ID;
  reply[3] = options.status ?? 0x00;
  reply.set(new TextEncoder().encode(options.identify ?? "M536"), 7);
  reply[7 + 4] = 0x01;
  reply[7 + 5] = 0x06;
  reply[7 + 8] = 0x25;
  reply[7 + 9] = ((options.stage ?? 2) & 0x0f) << 4;
  reply[7 + 10] = options.rateCode ?? 0x02;
  reply[7 + 11] = options.battery ?? 90;
  reply[7 + 12] = options.charging ? 1 : 0;
  reply[7 + 14] = options.online === false ? 0 : 1;
  return reply;
}

class FakeMouse {
  stages = [800, 1600, 3200, 6400];
  active = 1;
  rateCode = 0x02;
  matrix = [[0x20, 1, 0], [0x20, 2, 0], [0x20, 4, 0], [0x20, 8, 0], [0x20, 0x10, 0], [0x50, 1, 0]];
  identify = "M536";
  online = true;
  lostWrites = false;
  lateReads = 0;
  status: Partial<Record<number, number>> = {};
  log: string[] = [];
  writes: Uint8Array[] = [];
  private reply = new Uint8Array(33);
  private pending: Array<() => void> = [];

  connect(productId = LINGBAO_M1_PRO_WIRED_PID, extra: object = {}): HIDDevice {
    const { device } = createMockDevice(productId, []);
    const mouse = this;
    return Object.assign(device, {
      async close(this: { opened: boolean }) {
        mouse.log.push("close");
        this.opened = false;
      },
      async sendFeatureReport(_reportId: number, data: BufferSource) {
        mouse.receive(new Uint8Array(data as unknown as Uint8Array));
      },
      async receiveFeatureReport() {
        mouse.log.push("reply");
        return new DataView(mouse.reply.slice().buffer);
      },
    }, extra);
  }

  client(productId?: number, extra?: object): LingbaoM1ProHidClient {
    return new LingbaoM1ProHidClient(this.connect(productId, extra));
  }

  written(command: number): Uint8Array[] {
    return this.writes.filter((body) => body[1] === command);
  }

  private receive(body: Uint8Array): void {
    const command = body[1]!;
    this.log.push(`send:${command}`);
    if (command === LINGBAO_M1_PRO_CMD.GET_DEVICE_INFO) {
      if (this.pending.length > 0 && this.lateReads-- <= 0) this.pending.splice(0).forEach((apply) => apply());
      this.reply = makeInfoReply({
        identify: this.identify,
        online: this.online,
        stage: this.active + 1,
        rateCode: this.rateCode,
      });
      return;
    }
    this.writes.push(body);
    this.reply = new Uint8Array(33);
    if (this.lostWrites) return;
    this.reply[0] = LINGBAO_M1_PRO_REPORT_ID;
    this.reply[3] = this.status[command] ?? 0;
    if (this.reply[3] !== 0) return;
    if (this.lateReads > 0) this.pending.push(() => this.apply(command, body.subarray(6)));
    else this.apply(command, body.subarray(6));
  }

  private apply(command: number, payload: Uint8Array): void {
    if (command === LINGBAO_M1_PRO_CMD.SET_DPI) {
      this.active = (payload[0]! >> 4) - 1;
      this.stages = Array.from(
        { length: payload[0]! & 0x0f },
        (_, i) => LINGBAO_M1_PRO_DPI_VALUES[(payload[2 + i * 2]! | (payload[3 + i * 2]! << 8)) - 1]!,
      );
    } else if (command === LINGBAO_M1_PRO_CMD.SET_POLLING_RATE) {
      this.rateCode = payload[0]!;
    } else if (command === LINGBAO_M1_PRO_CMD.SET_KEY) {
      this.matrix[payload[0]!] = [...payload.subarray(1, 4)];
    } else if (command === LINGBAO_M1_PRO_CMD.SET_MATRIX) {
      this.matrix = Array.from({ length: 6 }, (_, i) => [...payload.subarray(i * 3, i * 3 + 3)]);
    }
  }
}

function withLocalStorage(run: () => Promise<void>) {
  return async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    });
    try {
      await run();
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  };
}

const STEPS = [
  { delayMs: 25, event: { type: "keyDown" as const, hidUsage: 0x04 } },
  { delayMs: 10, event: { type: "keyUp" as const, hidUsage: 0x04 } },
];

test("LingbaoM1ProHidClient.isSupported matches VID 0x088D wired/wireless with report 0x0F", () => {
  const { device: wired } = createMockDevice(LINGBAO_M1_PRO_WIRED_PID, []);
  const { device: wireless } = createMockDevice(LINGBAO_M1_PRO_WIRELESS_PID, []);
  assert.equal(LingbaoM1ProHidClient.isSupported(wired), true);
  assert.equal(LingbaoM1ProHidClient.isSupported(wireless), true);

  const wrongPid = { ...wired, productId: 0x9999 } as unknown as HIDDevice;
  assert.equal(LingbaoM1ProHidClient.isSupported(wrongPid), false);
});

test("LingbaoM1ProHidClient.readStatus decodes wireless battery, stage, and retries busy", async () => {
  const busy = makeInfoReply({ status: 1 });
  const ok = makeInfoReply({ battery: 75, charging: false, online: true, stage: 3 });
  const { device, sent } = createMockDevice(LINGBAO_M1_PRO_WIRELESS_PID, [busy, ok]);

  const client = new LingbaoM1ProHidClient(device);
  const status = await client.readStatus();

  assert.equal(status.brand, "Lingbao");
  assert.equal(status.name, "Lingbao M1 Pro");
  assert.equal(status.batteryPercent, 75);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.dpi, 2400);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.reportId, LINGBAO_M1_PRO_REPORT_ID);
  assert.equal(sent[0]!.data[0], 0); // wireless
  assert.equal(sent[0]!.data[1], LINGBAO_M1_PRO_CMD.GET_DEVICE_INFO);
});

test("LingbaoM1ProHidClient setters emit expected CDevSprime commands", async () => {
  const mouse = new FakeMouse();
  const client = mouse.client();

  assert.equal(await client.setPollingRate(1000), 1000);
  await client.setDpiStages([800, 1600], 1);

  assert.ok(client.getDpiOptions().includes(1200));
  assert.deepEqual(client.getSupportedPollingRates(), [125, 250, 500, 1000]);

  assert.equal(mouse.writes[0]![1], LINGBAO_M1_PRO_CMD.SET_POLLING_RATE);
  assert.equal(mouse.writes[0]![6], 0x01);
  assert.equal((await client.readStatus()).pollingRateHz, 1000);

  assert.equal(mouse.writes[1]![1], LINGBAO_M1_PRO_CMD.SET_DPI);
  assert.equal(mouse.writes[1]![6], 0x22);
});

test("LingbaoM1ProHidClient setButtonMapping sends SET_KEY 0x04 and SET_MATRIX 0x01", async () => {
  const mouse = new FakeMouse();
  const { writes } = mouse;
  const client = mouse.client();

  await client.setButtonMapping("DPI", "Middle Click");
  assert.equal(writes[0]![1], LINGBAO_M1_PRO_CMD.SET_KEY);
  assert.deepEqual([...writes[0]!.subarray(6, 10)], [5, 0x20, 0x04, 0x00]);
  assert.equal(writes[1]![1], LINGBAO_M1_PRO_CMD.SET_MATRIX);
  assert.equal(writes[1]![5], 18);
  assert.equal(client.getButtonMappings()["DPI"], "Middle Click");

  await client.setMacro(0, "Quick A", STEPS);
  assert.equal(writes[2]![1], LINGBAO_M1_PRO_CMD.SET_MACRO);
  assert.equal(writes[2]![5], 7); // slot + 2 actions * 3 bytes
  assert.equal(writes[2]![6], 1); // 1-based buffer ID
  assert.equal(client.getMacros()[0]?.name, "Quick A");

  await client.setButtonMapping("DPI", "Macro 1");
  assert.deepEqual([...writes[3]!.subarray(6, 10)], [5, 0xa0, 0x21, 0x01]);
  assert.equal(writes[4]![1], LINGBAO_M1_PRO_CMD.SET_MATRIX);
  assert.equal(client.getButtonMappings()["DPI"], "Macro 1");

  await client.setButtonMapping("Forward", "Back");
  assert.deepEqual([...writes[5]!.subarray(6, 10)], [4, 0x20, 0x08, 0x00]);
  assert.equal(writes[6]![1], LINGBAO_M1_PRO_CMD.SET_MATRIX);
  assert.equal(client.getButtonMappings()["Forward"], "Back");
});

test("a new client for every write keeps the DPI table, buttons and macros", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  await mouse.client().setDpiStages([400, 900, 1700, 5000], 2);
  await mouse.client().setDpi(1000);
  assert.deepEqual(mouse.stages, [400, 900, 1000, 5000]);
  assert.equal(mouse.active, 2);

  await mouse.client().setMacro(0, "Quick A", STEPS);
  await mouse.client().setButtonMapping("Back", "Macro 1");
  await mouse.client().setButtonMapping("Right Click", "Left Click");
  await mouse.client().setButtonMapping("Left Click", "Right Click");
  assert.deepEqual(mouse.matrix.slice(0, 4), [[0x20, 2, 0], [0x20, 1, 0], [0x20, 4, 0], [0xa0, 0x21, 1]]);

  const status = await mouse.client().readStatus();
  assert.deepEqual(status.dpiStages, [400, 900, 1000, 5000]);
  assert.equal(status.dpi, 1000);
  assert.equal(status.buttonMappings?.["Back"], "Macro 1");
  assert.equal(status.leobogMacros?.[0]?.name, "Quick A");

  await mouse.client(LINGBAO_M1_PRO_WIRELESS_PID).setDpiStageValue(0, 600);
  assert.deepEqual(mouse.stages, [600, 900, 1000, 5000]);
}));

test("a mouse with its own serial number keeps its settings to itself", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  const stagesFor = async (serialNumber?: string) =>
    (await mouse.client(undefined, { serialNumber }).readStatus()).dpiStages;

  await mouse.client(undefined, { serialNumber: "52e" }).setDpiStages([400, 900], 0);
  assert.deepEqual(await stagesFor(), [600, 1200, 2400, 4800]);

  await mouse.client().setDpiStages([500, 700], 0);
  assert.deepEqual(await stagesFor("52e"), [400, 900]);
  assert.deepEqual(await stagesFor("B2"), [600, 1200, 2400, 4800]);
  assert.deepEqual(await stagesFor(), [500, 700]);
}));

test("an unusable stored DPI table is ignored", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  await mouse.client().setDpiStages([400, 900], 0);
  const read = localStorage.getItem.bind(localStorage);
  for (const [from, to] of [["400", "450"], ["[400,900]", "7"]] as const) {
    localStorage.getItem = (key) => read(key)?.replace(from, to) ?? null;
    assert.deepEqual((await mouse.client().readStatus()).dpiStages, [600, 1200, 2400, 4800]);
  }
}));

test("DPI changes from a new client stay on the stage the mouse is on", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  mouse.active = 3;
  await mouse.client().setDpi(1000);
  assert.deepEqual([mouse.stages, mouse.active], [[600, 1200, 2400, 1000], 3]);

  mouse.active = 0;
  await mouse.client().setDpiStageValue(2, 3000);
  assert.deepEqual([mouse.stages, mouse.active], [[600, 1200, 3000, 1000], 0]);

  mouse.active = 2;
  await mouse.client().setDpiStageCount(5);
  assert.deepEqual([mouse.stages, mouse.active], [[600, 1200, 3000, 1000, 1000], 2]);
  await mouse.client().setDpiStages([400, 800, 1600]);
  assert.deepEqual([mouse.stages, mouse.active], [[400, 800, 1600], 2]);
  await mouse.client().setDpiStageCount(2);
  assert.deepEqual([mouse.stages, mouse.active], [[400, 800], 1]);
}));

test("a DPI change is refused while the mouse is on a stage outside the shown table", async () => {
  const mouse = new FakeMouse();
  mouse.active = 5;
  await assert.rejects(mouse.client().setDpi(1000), /DPI stage 6, which is not set here/);
  await assert.rejects(mouse.client().setDpiStageValue(0, 1000), /DPI stage 6, which is not set here/);
  await assert.rejects(mouse.client().setDpiStageValue(NaN, 1000), /DPI stage out of range/);
  assert.equal(mouse.writes.length, 0);

  const status = await mouse.client().readStatus();
  assert.equal(status.activeDpiStage, 5);
  assert.equal(status.dpi, 0);

  await mouse.client().setActiveDpiStage(1);
  assert.equal(mouse.active, 1);
});

test("the status says that stages, buttons and macros are not read from the mouse", async () => {
  const status = await new FakeMouse().client().readStatus();
  assert.equal(status.ui?.valuesVerified, false);
  assert.match(status.ui?.statusNote ?? "", /last values set here.*first change replaces the stages or buttons/);
});

test("settings that were never tested on the mouse are not offered", async () => {
  const client = new FakeMouse().client();
  const status = await client.readStatus();
  for (const field of ["debounceMs", "sleepTimeout", "motionSync", "angleSnapping", "rippleControl"] as const) {
    assert.equal(status[field], undefined, field);
  }
  assert.equal(status.liftOffDistance, null);
  assert.deepEqual(status.supportedLiftOffDistances, []);
  assert.equal(status.ui?.showAdvancedSection, undefined);
  for (const method of [
    "getDebounceOptions", "getSleepOptions", "setDebounceTime", "setDebounce", "setSleepTimeout",
    "setLiftOffDistance", "setLod", "setMotionSync", "setAngleSnapping", "setRippleControl", "resetToDefaults",
  ]) {
    assert.equal(method in client, false, method);
  }
});

const EVERY_WRITE: Array<(client: LingbaoM1ProHidClient) => Promise<unknown>> = [
  (client) => client.setDpi(1000),
  (client) => client.setDpiStageValue(0, 1000),
  (client) => client.setActiveDpiStage(2),
  (client) => client.setDpiStageCount(3),
  (client) => client.setDpiStages([800, 1600], 0),
  (client) => client.setPollingRate(1000),
  (client) => client.setButtonMapping("Back", "Disabled"),
  (client) => client.resetButtonMappings(),
  (client) => client.setMacro(0, "Quick A", STEPS),
];

test("a mouse that is not an M536 is refused and never written", async () => {
  const mouse = new FakeMouse();
  mouse.identify = "M999";
  await assert.rejects(mouse.client().readStatus(), /did not identify as a Lingbao M1 Pro/);
  for (const write of EVERY_WRITE) {
    await assert.rejects(write(mouse.client()), /did not identify as a Lingbao M1 Pro/);
  }
  assert.equal(mouse.writes.length, 0);

  const { device } = createMockDevice(LINGBAO_M1_PRO_WIRED_PID, []);
  await assert.rejects(new LingbaoM1ProHidClient(device).readStatus(), /did not identify as a Lingbao M1 Pro/);
});

test("a sleeping wireless mouse is not written", async () => {
  const mouse = new FakeMouse();
  mouse.online = false;
  for (const write of EVERY_WRITE) {
    await assert.rejects(write(mouse.client(LINGBAO_M1_PRO_WIRELESS_PID)), /asleep or offline/);
  }
  assert.equal(mouse.writes.length, 0);
});

test("a lost write is reported and not stored", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  mouse.lostWrites = true;
  await assert.rejects(mouse.client().setPollingRate(1000), /did not confirm 1000 Hz/);
  await assert.rejects(mouse.client().setActiveDpiStage(3), /did not confirm the DPI change/);
  await assert.rejects(mouse.client().setDpiStages([400, 900], 0), /did not confirm the DPI change/);
  assert.deepEqual((await mouse.client().readStatus()).dpiStages, [600, 1200, 2400, 4800]);
}));

test("a write that the mouse reports a little later is accepted", async () => {
  const mouse = new FakeMouse();
  mouse.lateReads = 3;
  assert.equal(await mouse.client().setPollingRate(250), 250);
  mouse.lateReads = 3;
  assert.equal(await mouse.client().setActiveDpiStage(3), 3);
  assert.equal(mouse.active, 3);
});

test("polling rates the M1 Pro does not list are refused", async () => {
  const mouse = new FakeMouse();
  await assert.rejects(mouse.client().setPollingRate(4000), /Unsupported polling rate/);
  assert.equal(mouse.writes.length, 0);
});

test("a button change that fails halfway puts the known button back", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  await mouse.client().setButtonMapping("Back", "Middle Click");
  mouse.status[LINGBAO_M1_PRO_CMD.SET_MATRIX] = 0x03;
  await assert.rejects(mouse.client().setButtonMapping("Back", "Disabled"), /did not accept the command/);
  assert.deepEqual(mouse.matrix[3], [0x20, 4, 0]);
  assert.equal((await mouse.client().readStatus()).buttonMappings?.["Back"], "Middle Click");
}));

test("close waits for queued writes and leaves the device closed", async () => {
  const mouse = new FakeMouse();
  const device = mouse.connect();
  const client = new LingbaoM1ProHidClient(device);
  const pending = client.setDpiStages([800, 1600], 1);
  await client.close();
  await pending;
  assert.equal(device.opened, false);
  assert.equal(mouse.log.at(-1), "close");
  assert.deepEqual(mouse.stages, [800, 1600]);
});

test("a status read and a write at the same time never mix their replies", async () => {
  const mouse = new FakeMouse();
  mouse.active = 2;
  const client = mouse.client();
  const [status, rate] = await Promise.all([client.readStatus(), client.setPollingRate(1000), client.setPollingRate(250)]);
  assert.equal(status.activeDpiStage, 2);
  assert.equal(status.pollingRateHz, 500);
  assert.equal(rate, 1000);
  assert.equal(mouse.rateCode, 0x04);
  mouse.log.forEach((entry, index) => assert.equal(entry.startsWith("send:"), index % 2 === 0));
});

test("an older client does not bring back settings another client replaced", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  const older = mouse.client();
  await mouse.client().setDpiStages([800, 1600], 0);
  await mouse.client().setButtonMapping("Back", "Disabled");

  await older.setButtonMapping("Forward", "Disabled");
  assert.deepEqual(mouse.matrix.slice(3, 5), [[0x70, 0, 0], [0x70, 0, 0]]);
  await older.setDpiStageValue(1, 3200);
  assert.deepEqual(mouse.stages, [800, 3200]);
}));

test("setDpiStages without a stage keeps the one chosen by a queued change", async () => {
  const mouse = new FakeMouse();
  const client = mouse.client();
  await Promise.all([client.setActiveDpiStage(2), client.setDpiStages([800, 1600, 3200, 6400])]);
  assert.equal(mouse.active, 2);
});

test("values changed by the caller while a write waits are not used", async () => {
  const mouse = new FakeMouse();
  const client = mouse.client();
  const stages = [800, 1600];
  const steps = STEPS.map((step) => ({ ...step, event: { ...step.event } }));
  const pending = [client.setDpiStages(stages, 0), client.setMacro(0, "Quick A", steps)];
  stages[0] = 2400;
  steps[0]!.event.hidUsage = 0x05;
  await Promise.all(pending);
  assert.deepEqual(mouse.stages, [800, 1600]);
  assert.deepEqual((await client.readStatus()).dpiStages, [800, 1600]);
  assert.equal(mouse.written(LINGBAO_M1_PRO_CMD.SET_MACRO)[0]![9], 0x04);
  assert.equal(client.getMacros()[0]?.steps[0]?.event.hidUsage, 0x04);
});

test("colours are checked before the DPI stages are written, and a failed colour write keeps the stages", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  await assert.rejects(mouse.client().setDpiStages([800, 1600], 1, ["invalid"]), /Invalid RGB hex color/);
  assert.equal(mouse.writes.length, 0);

  mouse.status[LINGBAO_M1_PRO_CMD.SET_DPI_COLOR] = 0x03;
  await assert.rejects(mouse.client().setDpiStages([800, 1600], 1, ["#112233"]), /did not accept the command/);
  const status = await mouse.client().readStatus();
  assert.deepEqual(status.dpiStages, [800, 1600]);
  assert.equal(status.dpiStageColors?.[0], "#ff0000");
}));

test("a macro stays stored when sending its button again fails", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  await mouse.client().setButtonMapping("Back", "Macro 1");
  mouse.status[LINGBAO_M1_PRO_CMD.SET_KEY] = 0x03;
  await assert.rejects(mouse.client().setMacro(0, "Quick A", STEPS), /did not accept the command/);
  assert.equal((await mouse.client().readStatus()).leobogMacros?.[0]?.name, "Quick A");
}));

test("a mouse that stays busy after accepting a DPI change is asked again", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  const device = mouse.connect();
  const receive = device.receiveFeatureReport.bind(device);
  let busyReads = 0;
  device.receiveFeatureReport = async (reportId) => {
    const reply = await receive(reportId);
    const lastSent = mouse.log.filter((entry) => entry.startsWith("send:")).at(-1);
    const confirming = mouse.written(LINGBAO_M1_PRO_CMD.SET_DPI).length > 0
      && lastSent === `send:${LINGBAO_M1_PRO_CMD.GET_DEVICE_INFO}`;
    if (confirming && busyReads < 4) {
      busyReads += 1;
      reply.setUint8(3, 0x01);
    }
    return reply;
  };
  await new LingbaoM1ProHidClient(device).setDpiStages([400, 900], 0);
  assert.equal(busyReads, 4);
  assert.deepEqual((await mouse.client().readStatus()).dpiStages, [400, 900]);
}));

test("with full browser storage the newest settings stay in use", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  const client = mouse.client();
  await client.setDpiStages([800, 1600, 3200, 6400], 0);
  localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  await client.setDpiStageValue(0, 400);
  assert.deepEqual((await client.readStatus()).dpiStages, [400, 1600, 3200, 6400]);
  await client.setDpiStageValue(3, 5000);
  assert.deepEqual(mouse.stages, [400, 1600, 3200, 5000]);
}));

test("stored colours and button codes that cannot be right are ignored", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  await mouse.client().resetButtonMappings();
  const healthy = await mouse.client().readStatus();
  const read = localStorage.getItem.bind(localStorage);
  localStorage.getItem = (key) => {
    const state = JSON.parse(read(key)!);
    state.buttonTable[3] = [999, -5, 1e99];
    state.stageColors = [null, {}, [], "x"];
    return JSON.stringify(state);
  };
  const status = await mouse.client().readStatus();
  assert.deepEqual(status.buttonMappings, healthy.buttonMappings);
  assert.deepEqual(status.dpiStageColors, healthy.dpiStageColors);
}));

test("only macros that exist are offered for a button", withLocalStorage(async () => {
  const mouse = new FakeMouse();
  const offered = async () => (await mouse.client().readStatus()).buttonOptions!.filter((label) => label.startsWith("Macro"));
  assert.deepEqual(await offered(), []);
  await mouse.client().setMacro(2, "Quick A", STEPS);
  assert.deepEqual(await offered(), ["Macro 3"]);
}));
