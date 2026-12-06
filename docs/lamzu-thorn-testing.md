# Lamzu Thorn (0x3554) - capture notes

Hardware report from a **Lamzu Thorn**, firmware `1.24`, on its 4K receiver, Linux (kernel 7.3), 2026-12-06.
OpenMouse BETA v2.0.158 in a Chromium-based browser (Vivaldi), over WebHID.

The Thorn belongs to the Atlantis generation.
It speaks the CompX report-8 protocol documented in [lamzu-atlantis-testing.md](lamzu-atlantis-testing.md), on the same ids, so it uses `LamzuAtlantisHidClient` and needs no driver or product id of its own.

## Identity

| Connection | VID:PID | Product string | Manufacturer | Release | Verified |
| --- | --- | --- | --- | --- | --- |
| 4K receiver | `3554:f510` | `LAMZU 4K Receiver` | `Compx` | `0x0128` | On hardware |
| Cable | `3554:f50f` | | | | Not tried |

Behind the receiver, OpenMouse named the mouse "Lamzu Thorn".
The receiver string cannot name the mouse, so that name came from the identity handshake answering MID `3`, the Thorn's entry in `LAMZU_ATLANTIS_MODELS_BY_MID`.
This is the first MID other than the Maya's `4` seen on hardware.

The receiver exposed the same collections the Maya notes record: `0xff05`/`0x0000`, `0xff03`/`0x0000`, `0x000c`/`0x0001`, `0xff02`/`0x0002`, `0xff04`/`0x0002`, `0xff06`/`0x0002` and `0x0001`/`0x0002`.
On Linux the receiver's `hidraw` nodes are root-only by default; a udev rule tagging `3554:f510` with `uaccess` let the browser open them.
The rule only takes effect from a file that sorts before systemd's `73-seat-late.rules`.

## OpenMouse hardware test

| Check | Result | Detail |
| --- | --- | --- |
| Identity and driver | pass | Lamzu Thorn, `lamzu-atlantis` |
| DPI and stages | pass | 1,600; stages 400, 1,600 |
| Polling rate read | pass | 2,000 Hz |
| Battery | pass | 80%, discharging |
| Firmware | pass | Mouse v1.24 |
| Lift-off | pass | Low |
| Wireless link and flash read | pass | decoded fields in range |
| Polling rate sampling | skip | average 1,570 Hz against 2,000 Hz reported |
| Flash write round trip | fail | "Could not confirm the restore to 2,000 Hz." |

The round trip read 2,000 Hz, wrote 4,000 Hz (the test doubles the current rate), read 4,000 Hz back, and then lost the restore.
The kernel log shows why: the receiver left the bus and came back as a new device one second later, during the test.

```
usb 6-4.2.4.4: USB disconnect, device number 17
usb 6-4.2.4.4: new high-speed USB device number 18 using xhci-pci
usb 6-4.2.4.4: New USB device found, idVendor=3554, idProduct=f510, bcdDevice= 1.28
```

This is a full USB re-enumeration, not a dropped radio link.
It matches the reconnect the Atlantis notes record on F510, and differs from the Maya run, where 4,000 -> 2,000 -> 4,000 Hz changes left the receiver connected.
A second same-second disconnect and reconnect appears in the log a minute before the test; the owner had most likely changed the rate in OpenMouse then.

## Report rate after the test

The rate the test left behind was measured on the receiver's mouse interface (`hidraw`, input report timestamps during continuous motion, 12 s, 35,251 reports):

- median interval 251 µs, about 3,986 Hz;
- 402 reports in the busiest 100 ms window, about 4,020 Hz.

So the 4,000 Hz write took effect and the restore to 2,000 Hz never landed.
OpenMouse read 4,000 Hz afterwards, which agrees with the measurement and with `0x20` decoding through the receiver's CompX table.
After re-enumeration the receiver's interrupt endpoints reported `bInterval` 4, 4 and 2 for interfaces 0, 1 and 2 (high speed, so 1 ms, 1 ms and 250 µs).

## Every rate change re-enumerates the receiver

The owner then changed the polling rate in OpenMouse several times, about 20 seconds apart, and OpenMouse lost the device after every change.
The kernel log shows one disconnect and reconnect per change, each back within a second:

```
01:56:16 usb 6-4.2.4.4: USB disconnect, device number 18
01:56:17 usb 6-4.2.4.4: new high-speed USB device number 19
01:56:35 usb 6-4.2.4.4: USB disconnect, device number 19
01:56:36 usb 6-4.2.4.4: new high-speed USB device number 20
01:56:57 usb 6-4.2.4.4: USB disconnect, device number 20
01:56:58 usb 6-4.2.4.4: new high-speed USB device number 21
01:57:14 usb 6-4.2.4.4: USB disconnect, device number 21
01:57:14 usb 6-4.2.4.4: new high-speed USB device number 22
```

The mouse interface's endpoint interval follows the rate.
At a measured 4,000 Hz, interface 2 reported `bInterval` 2 (250 µs); after the owner settled on 1,000 Hz it reported `bInterval` 4 (1 ms), while interfaces 0 and 1 stayed at 4.
A USB device can only change an endpoint's interval by re-enumerating, so the reset looks like the receiver applying the new rate rather than a fault.
That is a hypothesis from two descriptor reads, not a capture of the firmware's behaviour.
It does not explain the Maya run, where the same receiver id changed between 4,000 and 2,000 Hz without dropping.

For OpenMouse this means a rate write on F510 should be expected to close the WebHID handle: the write's own acknowledgement arrives, and the next request (a read-back or a restore) goes to a device that has left.

## Reconnecting in the browser needs the chooser every time

After each reset OpenMouse could not reconnect on its own; the owner had to press Reconnect and pick the receiver in Chrome's device chooser again.
That follows from the receiver having no USB serial number (`iSerial 0`).
Chromium keeps a WebHID grant only for a device with both a serial number and a product name; any other grant is ephemeral and is revoked when the device disconnects:

```cpp
bool HidChooserContext::CanStorePersistentEntry(
    const device::mojom::HidDeviceInfo& device) {
  return !device.serial_number.empty() && !device.product_name.empty();
}
```

(`chrome/browser/hid/hid_chooser_context.cc`; `DeviceRemoved` revokes the ephemeral grants.)
So after a rate write the re-enumerated receiver is not in `navigator.hid.getDevices()`, no `connect` event arrives, and `reconnectAuthorizedDevice` has nothing to find.
In the browser, a rate change on this receiver always costs a new chooser pick; a reconnect without a user gesture is not possible there.
The native Desktop app opens HID devices directly and is not bound by this; it was not tried.

## Not exercised

- The Thorn on its cable.
- Button remapping, macros, profile switching and RGB.
- Factory reset, pairing and firmware update: never sent.
