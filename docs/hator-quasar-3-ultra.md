# Hator Quasar 3 Ultra 8K Wireless

A CompX report-8 mouse, driven by the shared Atlantis client.

## Identity

| Path | VID:PID | Status |
| --- | --- | --- |
| 2.4 GHz 8K receiver | `379a:0cec` | Read on hardware. HID product `Quasar 3UL`, manufacturer `Compx`, release `0x0215`, config collection `0xff02:0x0002`. |
| USB-C cable | unknown | Not observed, not claimed. |

- Handshake (`0x01`): CID 40, MID 9, type 5 (wireless 8K).
- Mouse firmware (`0x12`) v2.17, receiver firmware (`0x1d`) v2.15.

Hator's web configurator (hator.io, 3.2.14) does not list this product id. Its
"Quasar 3 ULTRA" entry is `379a:3307` / `379a:3308` with CID 40, MID 17, which
looks like a later revision. Those ids are not claimed here either.

## Evidence

Observed on hardware, read-only, through this driver: polling rate, DPI stages
and colours, active stage, lift-off, debounce, sleep, motion sync, angle
snapping, ripple, performance mode, DPI light, buttons, battery and firmware.
The settings bytes read at flash 0 to 188 are the fixture in
`src/drivers/hator/hid.test.ts`.

Taken from the configurator's Quasar 3 ULTRA entry and its CompX client, not
measured: PAW3950 sensor, 30,000 DPI ceiling, six stages, 125 to 8,000 Hz,
lift-off codes 3/1/2 for 0.7/1/2 mm, and the 20 ms debounce limit. The
configurator rounds to 100 DPI steps above 10,000; the stored format holds
50 DPI steps throughout.

Writes: a polling rate change from 8,000 to 1,000 Hz made in OpenMouse was
confirmed by a separate raw read of flash 0 (`40 15` before, `01 54` after).
Backlight changes made in OpenMouse were confirmed by eye (see below). Writes to
the other settings use the shared client and have not been tested on this mouse.

## Backlight

| Flash | Field |
| --- | --- |
| 160 to 166 | `[effect, r, g, b, speed, brightness, seal]`; speed and brightness are 0 to 9, shown as 1 to 10 |
| 167, 168 | on/off and its seal; "Off" clears only this |
| 179, 180 | lights off while moving and its seal |

Effects: 1 Rainbow Stream (`Wave`), 2 single colour breathing, 3 static, 4 neon,
5 colour switching (`Cycling`). The codes come from the configurator, and
HATOR MouseHUB's language file lists the names in the same order. Only
breathing and static take a colour; static has no speed.

Read on hardware: `01 ff 00 00 09 00 4c 01 54` while MouseHUB showed Rainbow
Stream at speed 10, and state 0 in an earlier capture. The mouse's owner then
tried the effects from OpenMouse and reported that they work as named; those
writes were not captured. MouseHUB also names a
sixth effect, "Colorful", which the configurator hides for mice, so it is not
offered.

MouseHUB's "Turn off timer when stationary" read 10 s while the sleep field
(flash 173) held 1, so it appears to be the existing sleep timeout.

## Not exposed

- Angle tuning: flash 189 and 191 are unwritten (`0xff`).
- Sensor mode (flash 185), profile switching and factory reset: untested.
