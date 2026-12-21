# Corsair SCIMITAR ELITE WIRELESS SE fixtures

Reference material for `src/corsair/bragi.ts` and `src/drivers/corsair/bragi-hid.ts`.
From one SCIMITAR ELITE WIRELESS SE (USB `0x1b1c:0x2b22`, `bcdDevice` 7.08) and its receiver on Linux.
No serial numbers or personal data are included.

| File | Trust | What it is |
|-|-|-|
| `usb-descriptors.txt` | Owner dump | The mouse's six HID interfaces, endpoints and report descriptors in hex (`usbhid-dump`), plus the SLIPSTREAM receiver's (`0x1b1c:0x2b00`) interfaces from `lsusb -v` only. Interface 1 is vendor page `0xFF42`, usage `0x01`, 64-byte input and output reports with no report id. Interface 2 is `0xFF42`, usage `0x02`, input only. |
| `properties.hex` | Owner probe | Three read-only GETs on interface 1 with the mouse on the cable: `0x11`, `0x0f`, `0x10`, with their replies. `src/corsair/bragi-scimitar-elite-wireless-se.test.ts` encodes the requests byte for byte and decodes the replies. |
| `sweeps.txt` | Owner probe | Guarded read-only GET sweeps on the cable (slot 0) and through the receiver (slot 1), as the status byte and value bytes the probe script printed. |
| `profile-read.txt` | Owner probe | The profile list `0x000f`, profile header `0x6d60` and settings table `0x6d76`, read on the cable in software mode on handle 0 (read-only). `src/corsair/bragi-scimitar-elite-wireless-se.test.ts` and `bragi-hid.test.ts` decode the same bytes. |

## Observed

- The request and reply layout is the one the other Bragi mice use: `[08] [02] [property]` out,
  `[00] [02] [status] [value, LE]` back, status `00`.
- `GET 0x11` returns `1c 1b`, which is `0x1b1c`, Corsair's vendor id. That is the self-check that the framing is right.
- `GET 0x0f` returned `0c 03` = 780, which the codec reads as 78.0 % (tenths of a percent). The value was not
  compared against another reading of the battery.
- `GET 0x10` returned `1` while the cable was plugged in.
- Reports are **64 bytes** (the descriptor says so), unlike the SCIMITAR RGB ELITE's 128.

## Seen through OpenMouse and the sweep script

One unit, firmware 7.8.11, hardware mode (GET `0x03` = 1). No profile or setting is written. The `sweeps.txt` sweeps
are GETs only. OpenMouse's status read also sends `SET mode 2` and `SET mode 1` (property `0x03`) around its read
of the onboard profile, because resource opens only work in software mode. Figures come from OpenMouse's status
read and hardware test and from `sweeps.txt`, not from a bus capture. This unit has one static DPI saved to its
onboard profile in iCUE, with the DPI button reprogrammed to another function, so the stage index never moves.

| Property | Cable (slot 0) | Receiver (slot 1) | Reading |
|-|-|-|-|
| `0x12` | `0x2b22` | `0x2b22` | product id |
| `0x13` | 7.8.11 | 7.8.11 | firmware |
| `0x14` | 1.5.3 | 1.5.3 | equals the "Bootloader version: 1.5.3" string in the USB descriptor |
| `0x01` | 4 | 4 | polling rate 1000 Hz |
| `0x0f` | 1000 | 1000 | battery 100.0 % |
| `0x10` | 3 | 2 | full on the cable, discharging through the receiver |
| `0x02` | 300 | 300 | lighting brightness 30 % on the SCIMITAR RGB ELITE's scale |
| `0x06` | 2 | 2 | lift-off "Low" on that mouse's scale |
| `0x07` | 0 | 0 | angle snapping off |
| `0x4f` | 0 | 0 | active DPI stage, 0-based |
| `0x50`, `0x51` | 0, 0 | 0, 0 | unknown |
| `0x1f`, `0x21`, `0x22` | status 5 | status 5 | unsupported: DPI mask and live DPI |

- Battery state values match ckb-next's enum: 1 while charging (78 % earlier, on the cable), 2 on battery
  through the receiver, 3 when full on the cable. The level was also seen dropping from 100 % to 99 % on battery.
- Every property that answered on the cable answered through the receiver with the same value.
- WebHID lists two 0xFF42 collections on the receiver, usage `0x01` (commands) and `0x02` (input only), the same
  pair as on the mouse, so the picker offers the receiver twice and the driver claims the command one.
- OpenMouse's hardware test once showed the polling rate as unread through the receiver, while the sweep script
  read it there (`0x01` = 4). That difference is not explained.
- Before the onboard profile was read, the hardware test failed DPI, polling-rate and flash read-back. With the
  profile read (see below) it passes on the cable and through the receiver; only the flash write round-trip is
  skipped, because the driver is read-only. The supported-devices page is left to the maintainers.

## Onboard profile (read over the cable)

`profile-read.txt` holds the three resources read with a guarded probe: the profile list `0x000f`, the profile
header `0x6d60` (79 bytes) and the settings table `0x6d76` (106 bytes, magic `0xd43d`, 17 entries of u16 id and
u32 value, not sorted by id). The DPI is kept there, not in a live property:

| Ids | Meaning (this unit) |
| --- | --- |
| `0x18`..`0x1c` | stage 1-5 DPI: 2000, 800, 1200, 1600, 3200 (one value per stage, no separate Y) |
| `0x1d` | sniper DPI, 400 |
| `0x1f` | `0x80000001`: bits 0-4 enabled stages (only stage 1), bit 31 sniper |
| `0x2f`..`0x33`, `0x34` | stage colours, sniper colour (`0x00RRGGBB`) |
| `0x49` | profile indicator colour |
| `0x06`, `0x07`, `0x08` | lift-off 2, angle snapping 0, unknown 0 |

How the reads have to be done, from the probe and from a usbmon capture of iCUE changing the DPI:

- Resource opens return status 3 in hardware mode. They work after `SET mode 2` (software), on handle 0, and the
  mouse goes back with `SET mode 1`. iCUE does the same around every read and write.
- Close is `[slot, 0x05, 0x01, handle]`. A probe that sent `[slot, 0x05, handle, 0x01]` never closed handle 0, so
  every later open in the session returned status 3 (the two orders are identical for handle 1).
- iCUE changes a DPI by rewriting all 106 bytes of `0x6d76` (only the changed value differs), then rewrites the
  header `0x6d60`, where only byte 2 changes (`0xcd` to `0xe4`, then `0xe5` for a repeat write of identical settings).
  This unit's header reads `40 d1` in bytes 2-3, so that field is not a small counter. Its meaning is unknown and
  nothing here writes a header.
- The profile list has five slots (`13 00 05 00`) and only the first, `0x6d60`, is filled.

## Warning: do not write to interface 3

A 64-byte report starting `08 02 01` was written by mistake to the hidraw node of interface 3 (the keyboard
interface, EP `0x01` OUT) instead of interface 1. The mouse then re-enumerated with `bcdDevice` 0.00 and only
interfaces 0 and 1 (normally 7.08 and six interfaces), its LED flashed white, and its onboard settings were not
applied. Switching the mouse off and on restored 7.08 with six interfaces, and nothing had been erased. Only
interface 1 (usage page `0xFF42`, usage `0x01`) takes Bragi packets. Check a node's report descriptor before
writing to it. The driver's filter for `0x2b22` is pinned to that usage, so OpenMouse does not touch interface 3.

## Hypotheses, not yet observed

- That brightness, lift-off, angle snapping and the stage index mean on this mouse what they mean on the
  SCIMITAR RGB ELITE. The values look plausible but were not compared with iCUE or changed.
- What `0x50` and `0x51` are.
- The receiver's `0x36` slot mask. The driver falls back to slot 1 when that read fails, so a run that reads slot 1
  does not show which happened.

## Not captured yet

- Receiver (slot 1) reads of the onboard profile, three consecutive DPI changes (header bytes 2-3), enabling
  stage 2, and a polling-rate change in iCUE.
- Bluetooth mode.
- Every write. The entry is read-only; its only SETs are the `mode 2` / `mode 1` pair around the profile read.
