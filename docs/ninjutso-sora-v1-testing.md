# Ninjutso Sora V1 (`M108`) testing notes

The original 2022 Sora (1000 Hz, PAW3395). The Sora V2, V3 and TEN use different USB IDs and protocols.

## Hardware tested

- **USB IDs:** `248a:5b2f` receiver (`XCTECH` / `Ninjutso Sora`, `bcdDevice=0122`) and `248a:5b2e` cable (`bcdDevice=0127`).
  Both accept writes. While the cable is plugged in, the receiver reports the mouse as offline.
- **HID collection:** usage page `0xFF00`, usage `0x01`, feature report `0x0C`, 33 bytes including the report ID.
- **Host:** Windows 11 through the Win32 HID API, and OpenMouse over WebHID in a desktop browser.
- **WebHID result (receiver):** model and battery (53%) read correctly, and the tester confirmed that DPI, polling rate
  and timing changes, DPI stage colours, and recording, binding and unbinding a macro from the interface work, that a
  DPI button press updates the DPI, stage and polling rate shown, and that a profile key restores a changed button.
  The built-in hardware test still ends in `fail`, because DPI and polling cannot be read back.

## Observed status capture (`cmd 0x20`)

```text
0c 01 20 00 51 00 00 00 ...                                              request
0c 01 20 00 51 01 10 00 4d 31 30 38 27 01 00 95 01 ff 37 00 ff 01 ...   reply
```

- Bytes `8..11`: ASCII `M108`. The vendor application tests for exactly these four bytes.
- Byte `15`: `0x95`, sensor code for the PAW3395.
- Byte `16`: `(activeStage + 1) << 4 | enabledStageCount` after a host write, read back as `11`, `14`, `34` and `22`.
  After the stage was changed with the mouse's own DPI button the high nibble is `0` and the low nibble is the active
  stage, counted from 1 (`02`, `03`, `04`, `01`, matched against the LED colours); the stage count is then not reported.
  One read lagged one button press behind.
- Byte `17`: `0xff`, polling rate not reported.
- Byte `18`: battery percentage (`0x37` = 55%). Over the cable it read `0x64` while the receiver still reported `0x34`
  (52%), so the driver shows no percentage while charging.
- Byte `19`: charge state (`0` discharging and `1` charging observed; `2` full comes from the vendor application).
- Byte `21`: radio link (`1` online, `0` asleep or on the cable; all observed).

## Write commands

Read from the vendor's configurator (`GamingMS.exe`, software V1.1.28) by static analysis. A write is answered with
`0c 01 <cmd> <00 or 01> <seq> 01 00 ...`; both values of byte `3` were seen and its meaning is unknown. An answer shows
that the receiver processed the report, not that the setting took effect.

| Command | Data | Evidence |
| --- | --- | --- |
| `0x05` DPI stages | 18 bytes, as on the M802, 4 stages; code = `DPI / 50 - 1`, 50 to 26,000 DPI | Stage count and active stage read back; 2400 against 1200 DPI measured (below); other values not measured |
| `0x07` polling | `[8, 4, 2 or 1]` for 125, 250, 500, 1000 Hz | All four rates measured (below) |
| `0x09` lift-off | `[1 or 2, 0]`; length is 2 here, 1 on the M802 | Answered; the difference in height was not measured conclusively |
| `0x0a` debounce | `[ms]`, even values 0 to 16 | Answered; effect not measured |
| `0x0b` power | `[minutes, lights off while moving]`, 3 to 10 minutes | Answered; effect not measured. The link drops after about a minute idle whatever the value, so that is not this timer |
| `0x04` buttons | `[index, type, b1, b2]`: Left, Right, Middle, Back, Forward, DPI | Observed on the host (below) |
| `0x06` DPI colours | 8 x RGB | Red, green, blue and magenta seen on the LED for stages 1 to 4 |
| `0x08` lighting | up to 25 bytes | Answered; no visible effect on battery or while charging. Not in the driver |
| `0x0e` macro | `[slot, up to 25 event bytes]`, chunk byte `index << 4 \| total`, as on the M802 | Playback observed on the host (below) |
| `0x0f` | `[0xff]` | Sent by the vendor application after a confirmation dialog; probably a factory reset. Never sent; do not send |

The LED on top lights only while charging, at power-on and when the DPI stage changes.

## Buttons and macros

Windows Raw Input, keys and buttons received by the host after each write (receiver, unless noted).

- Remapping reached the physical right, middle, back, forward and DPI buttons at indexes 1 to 5.
- Played on the back button: left, right, middle, back, forward and triple click; Ctrl, Alt and Win combinations; mute,
  volume, play/pause, next, previous, stop and calculator; DPI cycle, up and down; disabled.
- The remaining shortcuts and launch keys use the same two encodings and were not pressed one by one.
- Macro binding is `[0x90, mode << 4 | slot, count]`, slots 1 to 15. Mode `2` played a macro three times for count 3;
  mode `1` played it while the button was held (27 plays in 3 s) and stopped after a tap; mode `4` kept playing after a
  tap until the wheel was clicked. The count byte is 0 for modes `1` and `4`.
- Macros: two keys with two repeats, 12 steps in two frames, and Shift with a middle click played back in order.
- Cable: a remapped key on the back button, the forward button, and from the OpenMouse interface a macro with the
  playback modes.

## What the mouse reports about its settings

The vendor application only ever asks for the status report (`0x20`); the settings it shows come from its own files. The
mouse can report some of them:

| Source | Setting | Connection |
| --- | --- | --- |
| request `0x26` | DPI stage colours, 8 RGB triplets | cable |
| request `0x27` | polling interval, one byte | cable |
| input report `0x05`, sent on a DPI button press | active stage, its DPI, polling interval | cable and receiver |

The two requests were found by reading the command table of the V1.29 firmware image contained in the vendor's updater
(the updater was not run), and then confirmed on hardware. They use the status request's framing, and the reply carries
`01`, the length and the data from byte `5`. The receiver returns the request without data. The same table has `0x28`
(lighting) and `0x2F` (the macro last written or played, without its slot); the driver does not use them. No command that
reads the DPI table, buttons, lift-off, debounce or sleep was found in that image. The tested mouse is probably on V1.27
(status bytes `12..13` are `27 01` and the cable has `bcdDevice=0127`), and its `0x28` reply did not match the image.

Input report `0x05` (usage page `0x0001`, usage `0x00`, 33 bytes including the ID) arrives on another collection. Over the
cable that collection is on the same USB interface as the settings; on the receiver it is on a separate one, so the
browser must be granted both:

```text
05 06 02 02 01 17 00 17 00 ...   cable
05 06 01 02 01 17 00 17 00 ...   receiver
```

Byte `2` is the connection, `3` the polling interval (`02` = 500 Hz), `4` the active stage counted from 1, `5..6` and
`7..8` the X and Y DPI codes (`0x17` = 1200 DPI). Stepping through all stages in order therefore gives the whole DPI
table, which the driver then treats as known.

For everything else the driver keeps its last writes in `localStorage`, like the Glorious drivers, and shows them after
a reload. The receiver and the cable share that record, since they are two HID devices for one mouse. Changes made with
other software or another browser are not visible, and two mice of this model used in one browser share the record.
`savedSettings` in the status is that record as text, and `restoreSettings` writes it back; settings it does not know are
left alone. OpenMouse carries it in its profile key.

## Measured effect

Windows Raw Input, mouse moved in circles by hand. The table is from the receiver; 250, 500 and 1000 Hz and the DPI
stage read-back were also confirmed over the cable. Lift-off, debounce, sleep and colours use the same frames
there but were not checked separately over the cable.

| Set | Reports in 3 s | Rate between reports |
| --- | --- | --- |
| 1000 Hz | 3011 | 1000 Hz |
| 500 Hz | 1396 and 1508 | 500 Hz |
| 250 Hz | 753 | 250 Hz |
| 125 Hz | 372 | 125 Hz |

Pointer counts over six alternating 1.2 s windows each at 1200 and 2400 DPI: ratio 2400/1200 = 2.00. This confirms the
ratio, not the absolute DPI.

Vendor defaults: stages 400, 800, 1600 and 3200 DPI with red, magenta, blue and green colours, lift-off 1 mm, debounce 12 ms, sleep 3 minutes.
