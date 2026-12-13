# VXE R1 NK hardware notes

What was verified on one VXE R1 NK (mouse firmware 1.0.12, receiver firmware
1.0.20) for the BITMOUSE driver in `src/drivers/atk/bitmouse-hid.ts`. Raw traces
are in `captures/vxe-r1-nk/`.

The driver reads this model and refuses every write (`readOnly` in the product
table) until each setting is verified through the driver on hardware and added.

## Sources

- The protocol notes and the capture tool come from
  [randalthor17/hw-re-docs](https://github.com/randalthor17/hw-re-docs)
  (`atk-vxe-r1-nk/`), including `PROTOCOL.md`, `FEATURES.md` and
  `tools/capture.py`, which produced the traces here.
- Working support for this mouse was added in
  [NasirA1991/atk-control issue 10](https://github.com/NasirA1991/atk-control/issues/10).

## Identity and transport

- Cable: `373b:124c`, product string "VXE R1 NK".
- Receiver: `373b:1216`, product string "NK mouse NANO dongle" (manufacturer
  "ATK" before receiver firmware 1.0.20, "MADLIONS" after). **Other NearLink mice
  enumerate behind this id** (the ATK A9 Plus 2.0+ is one), so the driver reads
  the mouse's cid,mid (`0x4a`) before anything else and accepts only the pairs
  the receiver lists. That pair also picks the product: the R1 NK's lift-off,
  profile and polling-rate limits apply only to a mouse that answers `2,8`.
- cid,mid is `2,8`. The same pair means a VXE R1 Pro under Compx's `0x3554`, a
  different mouse; the BITMOUSE products are scoped to `0x373b`.
- Configuration channel: usage page `0xff05`, usage `0x0001`, report `08`, the
  same frames as the ATK ZERO. The mouse is addressed on target `0` over the cable
  and target `1` through the receiver.
- Memory reads (`0x17`) use paramLen 10, cmdLen 13 on both paths. A shorter
  command length through the receiver returns only two data bytes.

## What the driver reads

Both transports return the same values.

| Value | Source | Notes |
| --- | --- | --- |
| Report rate | config block byte 2 | 125, 250, 500 or 1000 Hz. The mouse is a 1K device, so the product caps the offered rates at 1000. |
| DPI stages and active stage | memory `0x0001`-`0x0042` | Four stages configured of eight slots; the sensor range is 200-18000 in 50 steps. |
| Lift-off | config block byte 5 | The level is the millimetre itself, 1 or 2 mm, shown as Low and High. The ZERO's tenths-of-a-millimetre slider does not apply. |
| Profile | config block byte 0 | Four profiles, shown 1-based. |
| Motion sync, ripple control, linear correction (angle snapping) | config block bytes 6-8 | |
| Debounce, sleep | config block bytes 9-11 | |
| Sensor mode | memory `0x004a` | 0 basic, 4 competitive; "competitive max" is not on this model. |
| Battery, charging | `0x07`, `0x0f` | |
| Firmware | `0x1c`, `0x88` | Mouse, and the receiver when one is in use. |

Through the receiver the driver also reports the receiver's link flag (`0x81` on
target 0, non-zero while the mouse is linked) as receiver telemetry. The receiver
returns no RF identifier, signal strength or pairing countdown, and its pair-status
byte (`0x84`) reads `1` on a settled link, so none of those are reported: the
driver leaves `rfId` and `pairingStatus` null. `0x89` (the paired mouse's cid/mid)
returns zeros on this receiver, so the mouse's own `0x4a` is the only identity.

The model has no long-range mode; the driver never reads it. Slot 4 (index 3) of
the test unit held x = 3150, y = 3200 (set earlier with atk-control): the mouse
keeps the two axes separately, and the driver reports the X value.

## Not done

Every write, macros, button remapping, light control, pairing, factory reset and
firmware update are not wired into the driver. Only this one unit was tested.
