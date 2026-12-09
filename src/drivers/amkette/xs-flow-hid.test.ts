import assert from "node:assert/strict";
import test from "node:test";

import { AMKETTE_XS_FLOW_DPI_STAGES, amketteXsFlowDpiStage } from "../../amkette/index.ts";
import { createSupportedClient, deviceBrand } from "../registry.ts";
import { AMKETTE_XS_FLOW_HID_FILTERS, SUPPORTED_HID_FILTERS } from "../vendors.ts";
import { AmketteXsFlowHidClient, amketteXsFlowDevicesPresent } from "./xs-flow-hid.ts";

/** Reports captured listen-only on the receiver, report id first. */
const DPI_PRESS = (stage: number) => Uint8Array.of(0xb5, 0x66, 0xbc, 0x2f, 0x2c, 0xe0, 0x40, stage);
const WAKE = Uint8Array.of(0xb5, 0x67, 0xbc, 0x2f, 0x2c, 0xe0, 0x40, 0x00);

function report(reportId: number): HIDReportInfo {
  return { reportId, items: [] } as unknown as HIDReportInfo;
}

/** Interface 1 of the receiver: the 0xFFB5 vendor collection beside the pointer. */
function collections(usagePage = 0xffb5): HIDCollectionInfo[] {
  return [
    { usagePage: 0x01, usage: 0x02, type: 1, children: [], featureReports: [], inputReports: [report(0x02)], outputReports: [] },
    { usagePage, usage: 0x01, type: 1, children: [], featureReports: [], inputReports: [report(0xb5)], outputReports: [report(0xb5)] },
  ] as unknown as HIDCollectionInfo[];
}

function fakeDevice(overrides: Partial<HIDDevice> = {}) {
  let listener: ((event: HIDInputReportEvent) => void) | null = null;
  const sent: unknown[] = [];
  const device = {
    vendorId: 0x32c2,
    productId: 0x0066,
    productName: "2.4G Wireless",
    opened: false,
    collections: collections(),
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendReport(...args: unknown[]) { sent.push(args); },
    async sendFeatureReport(...args: unknown[]) { sent.push(args); },
    async receiveFeatureReport(...args: unknown[]) { sent.push(args); return new DataView(new ArrayBuffer(0)); },
    addEventListener(_type: string, value: (event: HIDInputReportEvent) => void) { listener = value; },
    removeEventListener(_type: string, value: (event: HIDInputReportEvent) => void) {
      if (listener === value) listener = null;
    },
    ...overrides,
  } as unknown as HIDDevice;
  return {
    device,
    sent,
    /** Delivers a captured report as WebHID does: id apart, body in an offset view. */
    emit(captured: Uint8Array) {
      const framed = Uint8Array.of(0xaa, ...captured.subarray(1), 0xcc);
      listener?.({ device, reportId: captured[0]!, data: new DataView(framed.buffer, 1, captured.length - 1) } as HIDInputReportEvent);
    },
    listenerAttached: () => listener !== null,
  };
}

test("XS Flow DPI events decode to the five fixed stages; other reports do not", () => {
  assert.deepEqual(AMKETTE_XS_FLOW_DPI_STAGES, [400, 800, 1600, 2400, 3200]);
  for (let stage = 0; stage < 5; stage += 1) {
    assert.equal(amketteXsFlowDpiStage(0xb5, DPI_PRESS(stage).subarray(1)), stage);
  }
  assert.equal(amketteXsFlowDpiStage(0xb5, DPI_PRESS(5).subarray(1)), null, "no sixth stage");
  assert.equal(amketteXsFlowDpiStage(0xb5, WAKE.subarray(1)), null, "the 0x67 wake report");
  assert.equal(amketteXsFlowDpiStage(0x02, DPI_PRESS(1).subarray(1)), null, "pointer report id");
  assert.equal(amketteXsFlowDpiStage(0xb5, DPI_PRESS(1).subarray(1, 6)), null, "truncated");
});

test("the XS Flow receiver is matched by id and vendor collection, and offered in the picker", () => {
  assert.equal(AmketteXsFlowHidClient.isSupported(fakeDevice().device), true);
  assert.equal(AmketteXsFlowHidClient.isSupported(fakeDevice({ productId: 0x6621, collections: [collections()[0]!] }).device), true, "Bluetooth, pointer only");
  assert.equal(AmketteXsFlowHidClient.isSupported(fakeDevice({ productId: 0x0067 }).device), false);
  assert.equal(AmketteXsFlowHidClient.isSupported(fakeDevice({ vendorId: 0x04f3 }).device), false);
  assert.equal(AmketteXsFlowHidClient.isSupported(fakeDevice({ collections: collections(0xff00) }).device), false);
  assert.equal(AmketteXsFlowHidClient.isSupported(fakeDevice({ collections: [collections()[0]!] }).device), false);

  const client = createSupportedClient(fakeDevice().device);
  assert.ok(client instanceof AmketteXsFlowHidClient);
  assert.equal(deviceBrand(client), "Amkette");
  assert.deepEqual(AMKETTE_XS_FLOW_HID_FILTERS, [
    { vendorId: 0x32c2, productId: 0x0066, usagePage: 0xffb5, usage: 0x01 },
    { vendorId: 0x32c2, productId: 0x6621 },
  ]);
  for (const filter of AMKETTE_XS_FLOW_HID_FILTERS) assert.ok(SUPPORTED_HID_FILTERS.includes(filter));
});

test("the XS Flow follows DPI presses from unknown, ignores wake reports, and never writes", async () => {
  const transport = fakeDevice();
  const client = new AmketteXsFlowHidClient(transport.device);
  let changes = 0;
  assert.equal(await client.startNotifications(() => { changes += 1; }), true);

  let status = await client.readStatus();
  assert.equal(status.brand, "Amkette");
  assert.equal(status.name, "XS Flow");
  assert.equal(status.connectionDetail, "2.4 GHz receiver");
  assert.deepEqual(status.dpiStages, [400, 800, 1600, 2400, 3200]);
  assert.equal(status.dpi, 0, "unknown until the first press");
  assert.equal("activeDpiStage" in status, false);
  assert.equal(status.ui?.settingsReady, true);
  assert.match(status.ui?.statusNote ?? "", /only when its DPI button is pressed/);

  transport.emit(WAKE);
  assert.equal(changes, 1, "hearing the receiver marks the mouse as paired to it");
  transport.emit(WAKE);
  assert.equal(changes, 1, "a repeat is no change");
  assert.equal("activeDpiStage" in (await client.readStatus()), false);

  // Five presses from the default 1600 DPI, as measured: 3, 4, 0, 1, 2.
  const seen: Array<[number | undefined, number]> = [];
  for (const stage of [3, 4, 0, 1, 2]) {
    transport.emit(DPI_PRESS(stage));
    transport.emit(WAKE);
    status = await client.readStatus();
    seen.push([status.activeDpiStage, status.dpi]);
  }
  assert.deepEqual(seen, [[3, 2400], [4, 3200], [0, 400], [1, 800], [2, 1600]]);
  assert.equal(changes, 6);
  assert.match(status.ui?.statusNote ?? "", /follows the mouse's DPI button/);

  for (const setter of ["setDpi", "setActiveDpiStage", "setDpiStageValue", "setPollingRate", "setLiftOffDistance"]) {
    assert.equal(setter in client, false, setter);
  }
  assert.deepEqual(transport.sent, [], "nothing is sent to the device");

  await client.close();
  assert.equal(transport.listenerAttached(), false);
  assert.equal(transport.device.opened, false);
});

test("pairing moves between the receiver and Bluetooth, and each side says so", async () => {
  const receiver = fakeDevice();
  const bluetooth = fakeDevice({ productId: 0x6621, productName: "AMK XS Flow1", collections: [collections()[0]!] });
  const onReceiver = new AmketteXsFlowHidClient(receiver.device);
  let changes = 0;
  await onReceiver.startNotifications(() => { changes += 1; });
  const idleBefore = await onReceiver.readStatus();
  receiver.emit(DPI_PRESS(4));
  assert.equal((await onReceiver.readStatus()).activeDpiStage, 4);

  // The pairing button moves the mouse to Bluetooth: its HID device appears.
  const onBluetooth = new AmketteXsFlowHidClient(bluetooth.device);
  const beforeBluetooth = changes;
  const overBluetooth = await onBluetooth.readStatus();
  assert.equal(changes, beforeBluetooth + 1, "the receiver's subscriber hears it is idle now");
  await onBluetooth.readStatus();
  assert.equal(changes, beforeBluetooth + 1, "reopening the same link is silent");
  assert.equal(overBluetooth.connectionDetail, "Bluetooth");
  assert.equal("activeDpiStage" in overBluetooth, false, "no DPI events over Bluetooth");
  assert.match(overBluetooth.ui?.statusNote ?? "", /Over Bluetooth/);
  assert.equal(overBluetooth.ui?.bluetoothBattery, true, "battery is in the BLE Battery Service");
  assert.equal(overBluetooth.ui?.supersedesReceiver, true, "one device while on Bluetooth");
  assert.equal(idleBefore.ui?.bluetoothBattery, undefined, "the receiver has no Bluetooth battery");
  assert.equal(idleBefore.ui?.supersedesReceiver, undefined);
  const idle = await onReceiver.readStatus();
  assert.equal(idle.connectionDetail, "2.4 GHz receiver (idle)");
  assert.equal("activeDpiStage" in idle, false, "a stage from before the switch is not shown as current");
  assert.match(idle.ui?.statusNote ?? "", /paired over Bluetooth/);

  // Back to the receiver: it sends its link report.
  const before = changes;
  receiver.emit(WAKE);
  assert.equal(changes, before + 1);
  const back = await onReceiver.readStatus();
  assert.equal(back.connectionDetail, "2.4 GHz receiver");
  assert.equal("activeDpiStage" in back, false, "presses made over Bluetooth were not heard, so the stage is unknown again");
  receiver.emit(DPI_PRESS(1));
  assert.equal((await onReceiver.readStatus()).activeDpiStage, 1);

  // Over to Bluetooth and back once more, this time with no link report from the
  // receiver: the Bluetooth device vanishing from a scan is what ends the idle state.
  await onBluetooth.readStatus();
  const devices = [receiver.device, bluetooth.device];
  amketteXsFlowDevicesPresent(devices);
  assert.match((await onReceiver.readStatus()).ui?.statusNote ?? "", /paired over Bluetooth/, "still on Bluetooth while it is listed");
  const beforeLeaving = changes;
  amketteXsFlowDevicesPresent([receiver.device]);
  assert.equal(changes, beforeLeaving + 1, "the receiver's subscriber hears Bluetooth went away");
  const left = await onReceiver.readStatus();
  assert.equal(left.connectionDetail, "2.4 GHz receiver");
  assert.doesNotMatch(left.ui?.statusNote ?? "", /paired over Bluetooth/);
  assert.equal("activeDpiStage" in left, false, "the stage from before Bluetooth is not shown as current");
  receiver.emit(DPI_PRESS(2));
  assert.equal((await onReceiver.readStatus()).activeDpiStage, 2);

  // A closed client hears no presses, so it forgets its stage.
  await onReceiver.close();
  assert.equal("activeDpiStage" in (await onReceiver.readStatus()), false, "a reopened client waits for a new press");
  assert.deepEqual([receiver.sent, bluetooth.sent], [[], []], "nothing is sent either way");
  await onReceiver.close();
  await onBluetooth.close();
});
