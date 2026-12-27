# Attack Shark X3 testing notes

Native X3 support (`1d57:fa60` 2.4 GHz receiver, `1d57:fa61` wired USB).
Settings are HID feature reports on the config collection (usage page `0x000B`,
interface MI_02), which browsers on Windows cannot reach, so this runs through
OpenMouse Bridge or the desktop app.

Independent cross-check against the vendor Windows application:
[attackshark-x3-vendor-app-protocol.md](attackshark-x3-vendor-app-protocol.md).

## Hardware verification status

Verified on a physical Attack Shark X3 (PAW3395, firmware `1.05`,
`1d57:fa61` wired `bcdDevice 0x0109` and `1d57:fa60` receiver `bcdDevice 0x0112`):

- **Read-back (`0xa0` staging) works** on `0x04` (DPI/sensor), `0x05` (power/sleep/debounce),
  `0x06` (polling rate), `0x08` (buttons), `0x09` (macros), and `0x0b` (firmware version,
  staged with `flag = 0x01`). `0x0a` returns an empty profile frame (`0a 80 01 00...`).
- **Wired round-trips verified** via `AttackSharkHidClient` (`1d57:fa61`): DPI stages,
  stage count, colors, active stage, LOD, ripple, angle snap, motion sync, polling rates
  `125/250/500/1000 Hz`, sleep (`0.5..30 min`), deep sleep (`1..60 min`), debounce
  (`2..50 ms` even steps), button remapping (identity slot order on read and write),
  keyboard shortcuts (`0x11`), and timed multi-unit X11-format macros (`0x09` 64-byte
  chunks with `slot + 1`, delays including `> 1270 ms`, playback mode, repeats, name).
- **Model ID and battery (`0x10`):** On this hardware, `0x0b` reports `0b 08 01 10 00 83 01 05`
  (wired) / `0b 0a 01 10 00 83 01 05` (receiver), and wireless status packets arrive as
  `03 10 40 01 <level>` (e.g. `03 10 40 01 06` = `60%`). Both `X3.exe` and `WirelessBattery`
  decode `level * 10` (tenths scale, `0..10` -> `0..100%`), with `state = 0x02` as full
  (`100%`) and `state = 0x03` as charging.
- **2.4 GHz Bridge live verification (`1d57:fa60`, receiver firmware `1.01`):**
  - OpenMouse Bridge `v1.0.5` exposes `0x000B` as a rebuilt empty collection (`featureReports: []`),
    so selecting `"Attack Shark X3"` in the shared-model selector activates full read/write
    support (`settingsReady: true`, `valuesVerified: true`).
  - **All 8 DPI stage slots work on hardware** (6 enabled by default, `enabledMask = 0x3f`;
    enabling slots 7 and 8 sets `0xff` and cycles the underside DPI LED through stage 7 and 8).
  - **Stage 7 factory color:** Raw `0x04` read-back confirmed stage 4 (`[255, 255, 0]`,
    bytes `34..36`) and stage 7 (`[255, 64, 0]`, bytes `43..45`) occupy distinct slots, but the
    physical underside LED renders `[255, 64, 0]` yellowish-green (matching stage 4) because of
    the LED's strong green channel. Users who want a visually distinct stage 7 can pick a
    zero-green color (e.g. `#ff0080` or `#8000ff`) in the stage color picker.
  - **DPI button live updates:** Incoming `03 10 10 <stage>` (and wired `0xfa61`
    `03 00 10 <stage>`, verified live across stages `1..8` on firmware `1.05`/`1.01`) packets
    update `lastStatus` inside `AttackSharkHidClient`, so OpenMouse displays the updated
    stage on its next `refreshStatus()` poll (5 s default) rather than instantaneously.
  - **Observed `0x04` status byte `0x02`:** On `1d57:fa60`, a subsequent `0xa0` query for `0x04`
    returned `r[2] = 0x02` with `mask = 0x3f` (`sum = 0x0e7f`) after an earlier read returned
    `mask = 0xff` (`sum = 0x10eb`); keep an eye on `r[2]` handling if read-back stalls after edits.

## Identity

| Path | VID:PID | Config collection | Battery collection |
|---|---|---|---|
| Receiver | `1d57:fa60` | usage page `0x000B`, MI_02 | usage page `0x000A`, input report `0x03` |
| Wired | `1d57:fa61` | same | same |

Because `1d57:fa60` / `1d57:fa61` and model ID `0x10` are shared with the Attack Shark R1
and X6, the X3 path activates automatically on receiver model ID `0x4d` or when the user
explicitly selects `"Attack Shark X3"` via `setSharedModel` (`sharedModelFamily: "attackshark-1d57"`).
Other models on the shared PIDs stay unaffected by default.

## Reports (all feature reports, report id first)

| Id | Length | Content |
|---|---|---|
| `0x0C` | 10 | commit lead `0C 0A 01 FE 01 FE 00 00 00 00` |
| `0x04` | 56 | LOD, ripple, stage mask, angle snap, motion sync, 8 DPI slots (raw = dpi/50 - 1), active stage, 8 RGB colours, checksum at 50..51 |
| `0x05` | 15 | deep sleep, sleep (half minutes), debounce (2 ms units), checksum at 11..12 |
| `0x06` | 9 | polling code and complement |
| `0x08` | 59 | 18 button slots of 3 bytes, checksum at 57..58 |
| `0x09` | 64, 64, 12 | macro upload chunks, slot 2, checksum over the 128 byte block from offset 0 |

The X3 supports `0xa0` read-back of `0x04`, `0x05`, `0x06`, `0x08`, `0x09`, and `0x0b`
(`flag = 0x01`) on both wired (`0x1d57:0xfa61`, `bcdDevice 0x0109`, reporting `Firmware 1.05`)
and 2.4 GHz wireless (`0x1d57:0xfa60`, `bcdDevice 0x0112`, reporting `Firmware 1.01` over
receiver `0x0b` or `1.05` on wired `0xfa61`, with `+2` offset-1 length bytes `0x3a`, `0x11`,
`0x0b`, `0x3d`, `0x0a` on `0xfa60`). On Windows HID, feature writes on both `0xfa61` and `0xfa60` can return transient
`ERROR_GEN_FAILURE` (err=31) on the first attempt (`sendX3FeatureReport` retries transient
write failures up to 4 times with 150 ms backoff), wired `0x09` chunk 2 requires 64-byte
padding (12 bytes fails with `ERROR_INVALID_PARAMETER` err=87), and wireless `0xa0`
readiness can take more than one poll right after burst writes. While the mouse is sleeping,
`0xa0` read-back returns `valuesVerified: false` until awake, and `readStatus()` re-probes
when `col3` activity arrives or after 3 s.

Before read-back succeeds (or when read-back is unavailable on a transport),
the driver tracks local settings with `valuesVerified: false`; once read-back succeeds or a
write lands, `valuesVerified` becomes `true`. Every write sends the burst `0C, 04, 05, 06, 08`
preserving read-back unknown bytes (`sensorBase[49]`, `powerBase[3..8]`). Both wired `0xfa61`
and 2.4 GHz `0xfa60` hardware round-trips (DPI, polling, LOD, sensor toggles, sleep, deep
sleep, debounce, `Ctrl+X` shortcut, and timed `X11` macro chunk `0x09`) are verified end-to-end.

## Pacing

500 ms after every report of a burst on the receiver, 15 ms on wired, as in the
reference, which saw polling changes ignored on the receiver at 15 ms. A burst
takes about 2.5 s on the receiver. The wired 15 ms value was not validated, and
the reference's own analysis of the vendor app suggests it may use 500 ms on
wired too. Macro chunks use 15 ms on both. The vendor cross-check above traced
wired sends as single-shot with no ACK wait and 200 ms between macro chunks;
wired pacing is still unvalidated on our hardware either way.

## Buttons, macros, profiles

- Remappable: Left (slot 0), Right (slot 1), Middle (slot 2), Forward (slot 6), Back (slot 7),
  and underside DPI button (slot 3, default `DPI Cycle`). Actions:
  clicks, Forward/Backward, double click, fire, scroll, DPI cycle/+/-, Easy Aim,
  media, My Computer, Browser Home, Off, Macro, and keyboard shortcuts typed as
  `Ctrl+Shift+Alt+Win+<key>` (A-Z, 0-9, F1-F12, Enter, Esc, Backspace, Tab, Space).
- Slots 4, 5 and 8 (factory `3C` Mode/BT switch, `0F`, `3C`) are never touched;
  their physical controls/firmware flags should not be overwritten. At least one slot must stay Left Click.
- Macros: legacy simple key macros (`uploadMacro({events})`, up to 50 events,
  slot 2 only, then `setButtonMapping(button, "Macro")`) and timed X11-format
  macros (`assignX11Macro(button, events, playback, repeats, name)`, delays
  including `> 1270 ms`, playback mode, repeats, name, 64-byte `0x09` chunks
  with `slot + 1`).
- Profiles: not supported. The protocol has one profile (byte `0x01`) and no
  select report.

## Battery

Verified on hardware (`03 10 40 01 06` = `60%` discharging, `state = 0x02` = full/`100%`,
`state = 0x03` = charging, `0..10` tenths scale matching `X3.exe` and `WirelessBattery`).
Byte 2 is an event code (`0x40`/`0x41`), not voltage, so `voltage` is reported as `0`
(`batteryVoltageMv: null`). `03 4d 40 01 <pct>` also supports direct `0..100` percentage
when `level > 10`.

## Model id question: 0x4d versus 0x10

The `DeviceId` table names `0x4d` as X3, but the battery packet starts
`03 10`, the same shape as an R1 message (`0x10`). Once `0x4d` has been learned
the library routes `03 10 xx 01 09` to the X3 battery parser. Before that, such
a packet still reads as an R1 under automatic detection. If a real X3 emits
`0x10` instead of `0x4d` (or connects over wired `fa61`, which sends no receiver
messages), automatic identification leaves `fa61`/`0x10` out of the X3 write
path, while explicit `setSharedModel("Attack Shark X3")` activates full X3 control.

## Unknowns

Wired identification in OpenMouse (the vendor app selects `fa61` by PID only,
but R1 wired also uses `fa61`; the library still needs a wired identification
source / distinguishing evidence), factory `0x3C` slots,
power byte 8 `0xFF` (the vendor emits profile byte `+0x95e` there; why the
library hard-codes `0xFF` is unconfirmed), whether a commit is needed after a
macro upload, LOD naming (Low = 1 mm, High = 2 mm), battery scale and
charging bit.

## Steps for a tester with a real X3 (through Bridge)

1. Plug in the receiver (or USB cable), open OpenMouse through Bridge, export the diagnostic
   and confirm the collections include `0x000B` and `0x000A`, and confirm the device is
   named Attack Shark X3 (model id `0x4d`) — or, if it identifies as R1 (`0x10`) or an
   unnamed wired/wireless `0x1d57` device, select **Attack Shark X3** in the shared-model
   selector (`setSharedModel("Attack Shark X3")`).
2. Change polling to 500, 250, 125 and 1000, waiting about 3 s each, and check
   with a polling-rate tool (evhz) that it applies.
3. Change DPI stage values, active stage, stage count and colours; confirm the
   cursor speed and LED colour follow.
4. Toggle lift-off, ripple, angle snapping and motion sync; set sleep and
   debounce. Confirm a polling change afterwards did not reset them.
5. Remap Forward to `Ctrl+X`, Back to DPI Cycle, Middle to Play/Pause; verify
   each, and that Left cannot be set to Off.
6. Upload a macro (7 taps of key `0x06`), bind it with `Macro` and press the
   button. Report whether it plays or needs a follow-up commit.
7. Watch the battery value for a while, then plug in charging, and report the
   raw bytes of `03 10 xx 01 09` against a known charge level.
8. If you own a wired `fa61` unit, report what the diagnostic shows.
