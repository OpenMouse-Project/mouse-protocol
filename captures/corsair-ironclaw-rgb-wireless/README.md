# Corsair IRONCLAW RGB WIRELESS fixtures

Reference material for `src/corsair/bragi.ts` and
`src/drivers/corsair/bragi-hid.ts`. From a community USBPcap capture
(ticket-0159, Windows, 2026-10-02): the mouse paired to a SLIPSTREAM WIRELESS
USB Receiver (VID `0x1b1c`, PID `0x1bdc`) while the owner dragged iCUE's DPI
slider. No serial numbers or personal data are included; the pointer traffic
and the other USB devices in the capture were left out. A second capture and a
set of hardware checks (2026-12-12) cover the wired mouse, below.

| File | Trust | What it is |
|-|-|-|
| `dpi-slider.hex` | Vendor capture | Every frame on the receiver's interface 1: 101 pairs of `SET 0x21` (DPI X) and `SET 0x22` (DPI Y) addressed to slot 1 (`09 01 …`), 1391 to 11,288 DPI, each answered `01 01 00` (slot 1, SET, ok). `src/corsair/bragi.test.ts` re-encodes all 202 requests byte for byte. |
| `wired-dpi-save.hex` | Vendor capture | The wired mouse (`0x1b4c`, slot 0): iCUE saving a DPI stage to device memory, settings table `0x6d6b` (deleted with command `0x0b`, then rewritten) then profile header `0x0007`, on handle 1. `src/corsair/bragi.test.ts` rebuilds the write packets byte for byte. |
| `usb-descriptors.txt` | Vendor capture | The receiver's device and configuration descriptors: six HID interfaces, Bragi on interface 1 (EP `0x04` OUT, `0x84` IN), notifications on interface 2. |

Why this is the IRONCLAW and not the M75 Wireless (OpenRGB names `0x1bdc`
after the M75 receiver; OpenLinkHub lists it as a generic SLIPSTREAM
receiver): the slider values only fit iCUE's 100 to 18,000 scale in 208 steps
of 86.06 DPI, and the M75 Wireless goes to 26,000.

## Checked on the wired mouse

Firmware 5.1.135, Windows, iCUE closed unless stated.

- GETs answer on usage page `0xFF42`, usage `0x01`: product id, firmware, mode,
  polling rate, battery, brightness, lift-off, angle snapping, live DPI and the
  active DPI stage.
- **Hardware mode refuses SETs** (status 3). In software mode they are accepted.
  After the return to hardware mode, polling rate, brightness, lift-off and the
  active DPI stage still read back the new value; live DPI and angle snapping
  revert.
- The profile list `0x000f` refuses to open (status 3) in both modes, on handles
  0 and 1. iCUE opens the profile header `0x0007` directly: reads on handle 0 in
  software mode, writes on handle 1.
- A DPI stage save without iCUE (table overwritten in place, with no delete,
  then header with the revision raised) read back, survived a replug and set
  the live DPI when its stage was selected.

## Not checked yet

- Writes through a receiver (`0x1bdc` or the IRONCLAW's own `0x1b66`).
- The HID report descriptors.
- Polling-rate writes need the client to reconnect after the mouse re-enumerates.
- What the lift-off values mean (the mouse reports `1`; `2` is accepted).
- Button bindings (`0x6d67` and the entries it lists) and lighting resources.
