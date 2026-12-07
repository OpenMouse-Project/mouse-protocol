# Corsair SCIMITAR ELITE WIRELESS SE fixtures

Reference material for `src/corsair/bragi.ts` and `src/drivers/corsair/bragi-hid.ts`.
From one wired SCIMITAR ELITE WIRELESS SE (USB `0x1b1c:0x2b22`, `bcdDevice` 7.08) on Linux.
No serial numbers or personal data are included.

| File | Trust | What it is |
|-|-|-|
| `usb-descriptors.txt` | Owner dump | The mouse's six HID interfaces, endpoints and report descriptors in hex (`usbhid-dump`), plus the SLIPSTREAM receiver's (`0x1b1c:0x2b00`) interfaces from `lsusb -v` only. Interface 1 is vendor page `0xFF42`, usage `0x01`, 64-byte input and output reports with no report id. Interface 2 is `0xFF42`, usage `0x02`, input only. |
| `properties.hex` | Owner probe | Three read-only GETs on interface 1 with the mouse on the cable: `0x11`, `0x0f`, `0x10`, with their replies. `src/corsair/bragi-scimitar-elite-wireless-se.test.ts` encodes the requests byte for byte and decodes the replies. |

## Observed

- The request and reply layout is the one the other Bragi mice use: `[08] [02] [property]` out,
  `[00] [02] [status] [value, LE]` back, status `00`.
- `GET 0x11` returns `1c 1b`, which is `0x1b1c`, Corsair's vendor id. That is the self-check that the framing is right.
- `GET 0x0f` returned `0c 03` = 780, which the codec reads as 78.0 % (tenths of a percent). The value was not
  compared against another reading of the battery.
- `GET 0x10` returned `1` while the cable was plugged in.
- Reports are **64 bytes** (the descriptor says so), unlike the SCIMITAR RGB ELITE's 128.

## Seen through OpenMouse with the patched driver

One unit, firmware 7.8.11 (GET `0x13` = `07 08 0b 00`), hardware mode (GET `0x03` = 1). Read-only; the driver
sent GETs only. Figures are from OpenMouse's status read and hardware test, not from a bus capture.

| Path | What answered | What did not |
|-|-|-|
| Cable (`0x2b22`, slot 0) | product id `0x2b22`, firmware, mode, polling rate 1000 Hz, battery 100 % with state 3 (full, LED solid) | DPI (`0x21`/`0x22`) |
| Receiver (`0x2b00`, slot 1) | product id `0x2b22` for the slot, firmware, mode, battery 100 %, later 99 %, with state 2 (discharging) | polling rate (`0x01`), DPI (`0x21`/`0x22`) |

- Battery state values match ckb-next's enum on all three: 1 while charging (78 % earlier, on the cable), 2 on
  battery through the receiver, 3 when full on the cable.
- WebHID lists two 0xFF42 collections on the receiver, usage `0x01` (commands) and `0x02` (input only), the same
  pair as on the mouse, so the picker offers the receiver twice and the driver claims the command one.
- The hardware test still fails DPI, polling-rate and flash read-back, so the supported-devices page keeps "Driver
  Needed". Those are separate properties from the battery and are not read yet.
- The level was seen dropping from 100 % to 99 % on battery through the receiver, so `0x0f` follows discharge as
  well as charge. It has not been compared with iCUE or logged over a full discharge.

## Hypotheses, not yet observed

- Whether the properties that did not answer returned status 5 (unsupported) or stayed silent. OpenMouse's status
  read treats both as "no value".
- Where this mouse keeps its DPI. The SCIMITAR RGB ELITE answers `0x21`/`0x22` and `0x4f`; this one does not
  answer the first two.
- The receiver's `0x36` slot mask. The driver falls back to slot 1 when that read fails, so a run that reads slot 1
  does not show which happened.

## Not captured yet

- A GET sweep of the properties the SCIMITAR RGB ELITE answers (`0x02`, `0x06`, `0x07`, `0x14`, `0x1f`, `0x4f`,
  `0x50`, `0x51`) and their status bytes, or an iCUE capture of DPI changes (VM with the mouse passed through,
  recorded with usbmon on the host).
- The polling rate through the receiver.
- Bluetooth mode.
- Every SET. The entry is read-only and sends none.
