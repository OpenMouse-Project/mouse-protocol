# Redragon M991 (`25a7:fa07` receiver, `25a7:fa08` cable)

A 2.4 GHz / wired CompX mouse with a PAW3370 sensor. The driver is the
M719RGB-PRO client (`src/drivers/redragon/m719-pro-hid.ts`) with the M991 model
from `src/redragon/m991.ts`.

## Evidence

- **Vendor tool**: `Redragon_M991_Setup_v3.1_20210916.exe` (Inno Setup).
  `OemDrv.exe` is the same CompX OEM tool as the M719RGB-PRO's v3.1; `Cfg.ini`
  sets `Sensor=0x3370`, `PID=0xFA08`, `PID2=0xFA07`, `ShowFWUpdate=0`.
  The PAW3370 stage table is built at `0x439dbf`, decoded at `0x43a032`; the
  battery level is read at `0x443140` and drawn at `0x40ff60`.
- **This unit**, USB `25a7:fa07`, product string `Compx 2.4G Wireless
  Receiver`. Read on Linux over hidraw on 2026-12-01: `HIDIOCSFEATURE` report
  8 on interface 1, answers as input report 9. Only Handshake (`0x01`),
  GetConnectStatus (`0x03`), GetBattery (`0x04`) and ReadEeprom (`0x08`)
  were sent; nothing was written.
- **Read-only memory dump** of `0x0000-0x14ff` in
  `captures/redragon-m991/memory-dump.hex` (owner's settings, not factory).

## What the dump confirms

| address | bytes | meaning |
|---|---|---|
| handshake | `46 91 07 57` for challenge `17 2a 3d 50` | M719RGB-PRO handshake key |
| battery | `04 00 00 00 02 07 00` | level 7 of 10 (70%), not charging |
| `0x0000` | `08 4d` | 125 Hz |
| `0x0002` / `0x0004` | `01 54` / `00 55` | 1 stage enabled, stage 0 active |
| `0x000c` | `17 17 00 27`, `13 13 00 2f`, ... `bd bd 01 da` | 1200, 1000, 4000, 8000, 19000 DPI (PAW3370 code, hiByte above 10000) |
| `0x002c` | `[r g b chk]` x5 | stage colors |
| `0x0060` slots 0-4 | `01 01/02/04/08/10 00 chk` | left, right, middle, back, forward |
| slot 6 `0x0078` | `09 00 00 4c` | profile switch (bottom button) |
| slot 8 `0x0080` | `04 28 03 26` | fire button, three click |
| slot 9 `0x0084` | `07 00 00 4e` | polling rate switch (button 9) |
| slot 10 `0x0088` | `06 0a ff 46` | macro 11, stored at `0x0300 + 10 * 0x180 = 0x1200` |
| `0x00a0` | `00 ff 00 00 2d ff 2a` | static red lighting |

## Not known yet

- The memory holds 8 stage and 8 color records (`0x000c-0x002b`,
  `0x002c-0x004b`); the tool uses 5.
- `0x000a` (`02 53`) and `0x0050-0x005f` are valid checksummed records with no
  known meaning.
- The write path has not run on this unit, and the cable PID `0xfa08` has not
  been seen on hardware.
