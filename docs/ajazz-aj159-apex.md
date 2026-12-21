# AJAZZ AJ159 Apex

The AJ159 Apex uses the existing GearHub-V5 driver, not a separate AJAZZ
driver. GET_USB_VERSION device id **1755** (`0x06DB`) identifies the model;
the shared VID/PID does not. The profile supplies its PixArt PAW3950 limits
(50..42000 DPI, 0.7/1/2 mm lift-off) and button layout. No application-specific
UI or native service is required.

## Evidence

Hardware verification: Linux, firmware v3.02, 2026-12-06. Identity and settings
were exercised on real hardware over both the 2.4 GHz 8K receiver (`3151:5007`)
and USB cable (`3151:4026`). No vendor binaries, proprietary source, HID paths,
or serial numbers are included.

`captures/ajazz-aj159-apex.json` contains sanitized 2.4 GHz 8K receiver replies
used as regression fixtures.

## Transports

| Connection | VID:PID | Control collection | Reports |
| --- | --- | --- | --- |
| 2.4 GHz 8K receiver | 3151:5007 | FFFF:0002 | Unnumbered 64-byte feature |
| USB cable | 3151:4026 | FFFF:0002 | Unnumbered 64-byte feature |

Receiver commands use the existing F6/05 target selection, F7 readiness,
checksummed mouse command, F7 readiness, FC notice-read, feature-read
sequence. USB skips the relay. Both paths resolve the same device id (`1755`)
and firmware version (`v3.02`). The 8K charging dock screen has no configurable
controls claimed by this integration. Bluetooth mode was not tested on hardware
and is not claimed here.

## Settings and model-specific layout

- DPI: 50..42000 in 50-DPI increments; separate X/Y values, active-stage
  selection, and stage indicator colors.
- GET_DPI reports eight-slot capacity. Trailing stages disabled on both axes
  are omitted only from status; all eight slots and colors survive writes.
- Stored polling: 125/250/500/1000/2000/4000/8000 Hz on the 2.4 GHz 8K
  receiver; USB is capped at 1000 Hz.
- Low/Medium/High lift-off (PixArt PAW3950 0.7/1/2 mm), debounce 0..10 ms,
  angle snapping, ripple correction, and sleep.
- Button remapping reuses the shared six-button editor and nine mouse/DPI
  actions. Like the AJ179 PRO, AJ159 Apex has Forward in slot 3 and Back in
  slot 4, reversed from the default GearHub layout.
- Battery percentage is reported by the 2.4 GHz receiver (`0xF7` byte 2);
  charging state remains **Unknown** (`batteryPercentageOnly: true`).

## Hardware verification results

| Check | 2.4 GHz 8K Receiver (`3151:5007`) | USB (`3151:4026`) |
| --- | --- | --- |
| Identity (`GET_USB_VERSION` / `GET_FIRMWARE`) | Passed (`1755`, `v3.02`) | Passed (`1755`, `v3.02`) |
| Settings read (`OPTIONPARAM0`, `DPI`, `KEYMATRIX`) | Passed (8000 Hz, 84% battery) | Passed |
| Settings write/readback & bit-exact restore | Passed (debounce, Low/Medium/High LOD, angle snapping, ripple, sleep, 500/1000 Hz polling, DPI stage + active index) | Passed (debounce, Low/Medium/High LOD, angle snapping, ripple, sleep, 500/1000 Hz polling, DPI stage + active index) |
| Button remap write/readback & restore | Passed (slot 4 Back -> Middle Click -> restored) | Passed (slot 4 Back -> Middle Click -> restored) |

## Automated verification

Run `npm run check` in `mouse-protocol`, then install the local build into
`openmouse` without changing its manifest or lockfile and run `npm run check`
there.
