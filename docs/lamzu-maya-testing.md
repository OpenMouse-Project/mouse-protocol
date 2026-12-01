# Lamzu Maya (0x3554) - capture notes

Hardware report from an original **Lamzu Maya** (not the Maya X), firmware `1.24`, Windows 10, 2026-12-01.
This unit is used with a 4K receiver.
Serial numbers are empty on this unit; nothing was redacted.

The Maya belongs to the Atlantis generation.
It speaks the CompX report-8 protocol documented in [lamzu-atlantis-testing.md](lamzu-atlantis-testing.md), on the same ids, so it uses `LamzuAtlantisHidClient` and needs no driver of its own.
The Maya X is different hardware: vendor id `0x373e`, products `0x001c`/`0x001d`/`0x001e`, served by the `lamzu` driver.

## Identity

| Connection | VID:PID | Product string | Manufacturer | Release | Verified |
| --- | --- | --- | --- | --- | --- |
| Cable | `3554:f50f` | `LAMZU MAYA` | `compx` | `0x0124` | On hardware |
| 4K receiver | `3554:f510` | `LAMZU 4K Receiver` | `Compx` | `0x0128` | On hardware |

The product string is what separates the Maya from the rest of the family.
An Atlantis Mini on the same product id reported `LAMZU Atlantis Pro`, and Lamzu's Windows configurator (`mouse drive beta.exe`, file version 1.0.0.4) opened this mouse straight onto a page titled "Maya" without asking for a model.
`lamzuAtlantisModelFromProductName` matches only the exact string `LAMZU MAYA`, and only on a cable product id.

The HID layout is identical to the Atlantis Mini's:

| Interface | Usage page | Usage | Role |
| --- | --- | --- | --- |
| MI_00 | 0x0001 | 0x0006 | Keyboard |
| MI_01 Col01 | 0xff05 | 0x0000 | Vendor |
| MI_01 Col02 | 0xff03 | 0x0000 | Vendor |
| MI_01 Col03 | 0x000c | 0x0001 | Consumer control |
| MI_01 Col04 | 0x0001 | 0x0080 | System control |
| **MI_01 Col05** | **0xff02** | **0x0002** | **Config channel, report 8** |
| MI_01 Col06 | 0xff04 | 0x0002 | Vendor, feature report 6 |
| MI_02 | 0x0001 | 0x0002 | Mouse |

## Read capture

Raw request and reply bodies are in [`captures/lamzu-maya/wired-read.json`](../captures/lamzu-maya/wired-read.json).
Only documented read commands were sent: `0x12` firmware, `0x04` battery, `0x0e` active profile, and `0x08` flash reads of addresses 0-199.
Every reply carried a valid packet checksum, and every field below carried a valid field seal.

| Field | Address | Bytes | Decoded | Lamzu configurator |
| --- | --- | --- | --- | --- |
| Firmware | cmd `0x12` | `01 24` | v1.24 | - |
| Battery | cmd `0x04` | `64 01 10 65` | 100%, charging, 4,197 mV | 100%, charging icon |
| Profile | cmd `0x0e` | `00` | Profile 1 | Profile 1 |
| Polling rate | 0 | `20 35` | see below | 1000 Hz |
| DPI stage count | 2 | `01 54` | 1 | 1 stage |
| Active stage | 4 | `00 55` | 0 | stage 1 |
| Lift-off | 10 | `01 54` | 1 mm | 1mm |
| Stage 0 | 12 | `1f 1f 00 17` | 1,600 DPI | 1600 |
| Stage 0 colour | 44 | `00 ff 00 56` | green | green |
| Button 6 | 96+ | - | not decoded here | DPI Loop |
| Debounce | 169 | `04 51` | 4 ms | 4ms |
| Motion sync | 171 | `01 54` | on | on |
| Sleep | 173 | `06 4f` | 60 s | - |
| Angle snapping | 175 | `00 55` | off | off |
| Ripple control | 177 | `00 55` | off | off |
| Peak performance | 181 | `00 55` | off | off |

### Polling rate on the cable

The flash held `0x20` while the configurator showed 1000 Hz on the cable.
`0x20` is the 4K receiver's byte for 4,000 Hz (see the F510 table in the Atlantis notes), and this mouse is normally used on that receiver.
The flash keeps whichever rate the last transport wrote, and the cable runs at its own ceiling.
The wired table alone decodes `0x20` as 2,000 Hz, a rate the cable does not offer, so the client now caps a decoded rate at the cable's highest supported rate.
This matches the vendor UI.
It does not establish the measured USB event rate.

## Write round trips

Raw exchanges are in [`captures/lamzu-maya/wired-roundtrip.json`](../captures/lamzu-maya/wired-roundtrip.json).
Each step wrote one sealed field with command `0x07`, read it back with `0x08`, then restored the value read before the step and read that back too.
All steps passed, and every field was restored.

| Field | Address | Original | Written and read back | Restored |
| --- | --- | --- | --- | --- |
| Polling rate | 0 | `20` | `02` (500 Hz), `08` (125 Hz) | `20` |
| Lift-off | 10 | `01` | `02` (2 mm) | `01` |
| Debounce | 169 | `04` | `06` (6 ms) | `04` |
| Motion sync | 171 | `01` | `00` | `01` |
| DPI stage 0 | 12 | `1f 1f 00` | `0f 0f 00` (800 DPI) | `1f 1f 00` |
| Stage count | 2 | `01` | `02` | `01` |

A read-back proves the flash stored the value.
It does not by itself prove the sensor changed behaviour.
That still needs an end-to-end check in OpenMouse.

## 4K receiver

The receiver enumerates with the same seven collections as the cable, plus one more vendor collection, `0xff06`/`0x0002`, which this driver does not use.
Windows reports the product string `LAMZU 4K Receiver` both from HID (`HidD_GetProductString`, via node-hid) and from the USB descriptor (`BusReportedDeviceDesc`).
Chrome's `navigator.hid.getDevices()` reported the same `productName`, `LAMZU 4K Receiver`, for `f510`; on the cable it reported `LAMZU MAYA`.
That is the same string the Atlantis notes record for that family's receiver, so the string cannot name the mouse.
The mouse names itself instead, through CompX's identity handshake: command `0x01` with four key bytes and four zero bytes, the exchange `src/scyrox/index.ts` already decodes for Scyrox.
Through the receiver the Maya answered CID `0x0b` and MID `4` (capture: [`captures/lamzu-maya/receiver-4k-handshake.json`](../captures/lamzu-maya/receiver-4k-handshake.json)).
Lamzu's Windows configurator lists `CID=11` and maps `MID=4` to `Maya` in its Config.ini (version 1.5.0.43), beside 1 Atlantis OG V2, 2 Atlantis Mini, 3 Thorn, 5 Paro and 9 Atlantis Nordic-R'lyeh.
The client asks once per connection, on receivers only, and keeps the family name when the reply is refused, carries another CID, or names an unknown MID.
Only MID 4 has been seen on hardware; the other names come from the vendor table.
A handshake followed at once by the full read sequence got all 23 replies, with flash identical to the first capture, so the handshake leaves the receiver and mouse as they were.

The read capture is in [`captures/lamzu-maya/receiver-4k-read.json`](../captures/lamzu-maya/receiver-4k-read.json).
Every flash byte from 0 to 199 matched the cable read, because it is the same mouse's flash.
The firmware command answered `01 24` (the mouse, not the receiver), and the battery read `64 00 10 5d`: 100%, not charging, 4,189 mV.
The rate byte `0x20` decodes through the receiver's CompX table to 4,000 Hz.

The round trips are in [`captures/lamzu-maya/receiver-4k-roundtrip.json`](../captures/lamzu-maya/receiver-4k-roundtrip.json).
Lift-off, debounce, motion sync, DPI stage 0 and the stage count were each written, read back and restored through the receiver, and all passed.
The script skipped the polling-rate step on purpose, because the Atlantis notes record that a rate write can make this receiver re-enumerate; the rate was instead changed through OpenMouse (below).

## OpenMouse in Chrome

Run by the owner on the dev build with this branch's package, 2026-12-01:

| Connection | Name shown | DPI | Polling | Battery | Profile | Firmware |
| --- | --- | --- | --- | --- | --- | --- |
| Cable | Lamzu Maya | 1600 | 1000 Hz | 95%, charging | 1 | Mouse v1.24 |
| 4K receiver | Lamzu Atlantis (before the handshake change) | 1600 | 4000 Hz | 100%, discharging | 1 | Mouse v1.24 |
| 4K receiver, with the handshake | Lamzu Maya | | | | | |

On the receiver, the owner then changed the polling rate in OpenMouse from 4,000 to 2,000 Hz and back to 4,000 Hz.
The receiver did not drop off or re-enumerate, and each new rate showed afterwards without an error.
This differs from the Atlantis notes' F510 run, where a rate write reconnected the receiver; the cause of that reconnect is still unknown.

## Not exercised

- Button remapping, macros, profile switching and RGB on the Maya.
- Factory reset, pairing and firmware update: never sent.
- Command ids outside the Atlantis table: never sent, because this firmware family's write path includes a factory reset.
