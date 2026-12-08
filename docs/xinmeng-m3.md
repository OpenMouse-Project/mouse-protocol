# Xinmeng M3

The Xinmeng M3 (`PAW3311`, tri-mode) uses the newer RongYuan **RY6601 / CH585**
(`0x50xx`) individual-command dialect under VID `0x3151`, rather than the older
`0xD3`/`0xD4`/`0xD0` block protocol used by `0x40xx` GearHub-V5 mice.

`GET_USB_VERSION` (`0x8F`) device id **3854** (`0x00000F0E`) identifies the
Xinmeng M3; the shared ODM product ids (`0x5043`, `0x5045`, `0x503C`) do not.
Because other brands ship mice on the same VID/PID set, `GearHubRy6601HidClient`
(`src/drivers/gearhub/ry6601-hid.ts`) keeps unrecognized device ids read-only
and refuses writes until `readStatus()` resolves a verified profile. No
application-specific UI or native service changes are required.

## Evidence

Hardware verification:

- **USB & 2.4 GHz:** Windows 11, USB firmware `v1.00` (`0x0100`), 2.4 GHz
  receiver USB version `0x0106`, 2026-12-07. Identity, reads, writes, read-back
  checks, and bit-exact restores were exercised on retail hardware over both the
  USB cable (`3151:5043`) and the 2.4 GHz 1K receiver (`3151:5045`). Live WebHID
  end-to-end UI testing in OpenMouse (Helium on Windows 11, 2026-12-08) passed
  over both 2.4 GHz (`3151:5045`) and USB wired (`3151:5043`) across polling
  rate, DPI, stage-count editing (`1 -> 2 -> 4 -> 1` with active-stage switch
  and color preservation), stage color, angle snapping, ripple control, button
  remapping, and auto-sleep, with clean restore and reload read-back and zero
  driver/WebHID console errors. Power-cycle persistence was also verified on
  retail hardware (changing debounce to `4 ms`, switching the mouse off for
  ~10 s and back on, and confirming `4 ms` persisted in onboard flash).
- **Bluetooth:** Arch Linux (kernel `7.3.6-arch1-2`, BlueZ `5.88`, via
  `/dev/hidraw0`), 2026-12-08. Identity, reads, battery poll, 34 reversible
  write/restore steps, read-back checks, and bit-exact restore were exercised
  on retail hardware over Bluetooth (`3151:503C`).

The official `qmk.top/v4/` catalog maps device id `3854` to
`mouse_ry6601_qfn48_ms305_zero3_3311_1k_1k_3m` (`displayName: "M3"`, sensor
`PAW3311`, `50..24000` DPI in 50 DPI steps, 8 stage slots, 1000 Hz wired and
2.4 GHz). No vendor binaries, proprietary source code, HID paths, Bluetooth MAC
addresses, or serial numbers are included. Receiver `0xFB` replies are
intentionally omitted from the capture fixture in case they contain an RF
pairing address.

`captures/xinmeng-m3.json` holds sanitized wired, 2.4 GHz, and Bluetooth
replies used as regression fixtures.

## Transports

| Connection | VID:PID | Control collection | Reports |
| --- | --- | --- | --- |
| USB cable (`XINMENG-M3`) | `3151:5043` | `FFFF:0002` | Unnumbered 64-byte feature |
| 2.4 GHz 1K receiver (`2.4G Wireless Mouse`) | `3151:5045` | `FFFF:0002` | Unnumbered 64-byte feature |
| Bluetooth (`XINMENG-M3`) | `3151:503C` | `FF55:0202` | ID 6, 65-byte input/output payload |

USB/2.4 GHz report descriptor:
`06ffff0902a10109021580257f75089540b102c0`.

Bluetooth vendor collection descriptor:
`0655ff0a0202a101850675089541150026ff000902810009029100c0`.

- **USB cable:** Direct Bit7-checksummed 64-byte feature reports (`byte[7] =
  (255 - sum(0..6)) & 0xFF`). Missing the checksum or sending an unsupported
  command (`0xD3`, `0xD4`, `0xD0`, `0xAD`, `0xD6`, `0x8B`, `0x8D`, `0x99`)
  echoes the 64-byte request verbatim.
- **2.4 GHz receiver:** Standard GearHub relay sequence (`0xF6 0x05` select
  mouse → `0xF7` wait `canSend` → Bit7 command → `0xF7` wait `canRead` →
  `0xFC` notice read → feature read). `0xFE 0x40` is not required. On relay
  failure, the driver releases the receiver with `0xF6 0x00`.
- **Bluetooth:** Same report-6 input/output framing as GearHub-V5 Bluetooth
  (`AJ179 PRO`): output payload `[0x55, ...64-byte Bit7 command]` via
  `sendReport(6, ...)`, replies arrive via `inputreport` on report ID `6` as
  `[0x55, ...64-byte reply]`. Measured round-trip latency ranged from `45` to
  `885 ms`, so the driver uses a `3000 ms` timeout. Of 34 hardware writes, 32
  emitted an un-enveloped write ACK (`[0x66, 0x0F, 0x01, ...]`) on report ID `6`
  within `36–540 ms`, while 2 (ignored `0 ms` debounce and the first DPI write,
  which still applied) emitted no ACK. The driver waits briefly (`600 ms` max)
  for a `0x66` ACK, ignores `0x66` packets during reads, and always verifies
  writes via read-back. On Linux/BlueZ, `uhid` initially exposed `0000:0000`
  before reconnecting as `3151:503C` (GATT PnP ID `0x2A50` always reported
  `3151:503C`).

## Protocol commands and quirks

- **Identity (`0x8F`):** Bytes `[1..4]` LE uint32 = `3854` (`0x00000F0E`);
  bytes `[5..6]` LE uint16 = `0x0100` (`v1.00`). Byte `7` differed across
  transports (`0x06` wired, `0x05` 2.4 GHz, `0x00` Bluetooth). Command `0x80`
  answered `80 01 00 F0 ...` and is documented without assigning a guessed
  version meaning.
- **All parameters (`0x9F`):** Active profile `[8]`, debounce `[9]` (also
  confirmed by `0x84`), scroll-up time `[10]` (also confirmed by `0x85`),
  2.4 GHz standby `[11..12]` LE seconds, Bluetooth standby `[13..14]` LE
  seconds, active polling code `[15]` (same GearHub bitmask codes:
  `1=1000, 2=500, 4=250, 8=125`), lift-off `[16]`, angle snapping `[17]`,
  ripple control `[18]`, raw motion-sync byte `[19]` (read `1`, untouched),
  per-profile polling codes `[20..27]`. Writing `0x08` over Bluetooth updated
  both `[15]` and profile 0's slot `[20]` without dropping the link; stored
  Bluetooth polling is **not** a measurement or guarantee of the BLE link's
  physical input rate.
- **Battery:** On 2.4 GHz, `0xF7` byte `2` moved from `0x59` (`89%`) before
  USB charging to `0x64` (`100%`) after charging, confirming live battery
  percentage reporting. On Bluetooth, the raw `[0x77, ...64 zeros]` poll
  returned `77 64 00 01 ...` (`100%`) while a live GATT `0x2A19` read gave
  `94%` (`packet[3] = 0x01` is unverified). Battery failures on Bluetooth are
  non-fatal (`batteryPercent: null`), and no charging-state flag is established
  on any transport, so `batteryState` stays `Unknown`. Over USB cable, `0xD6`
  echoes unchanged and wired battery stays `null`.
- **Debounce (`0x04`):** Writing `0 ms` was silently ignored on USB, 2.4 GHz,
  and Bluetooth (firmware kept the previous value and emitted no BLE `0x66`
  ACK). Values `1..10 ms` (matching `qmk.top`'s slider) write and read back
  cleanly; `setDebounceTime` rejects values outside `1..10 ms`.
- **Sensor limits (`PAW3311`):** `50..24000` DPI in 50 DPI increments,
  separate X/Y axes, editable stage count (`1..8` stages via `setDpiStageCount`
  and `SET_DPI` `0x10`), and per-stage indicator RGB. Lift-off distance and
  Motion Sync are hidden (`supportedLiftOffDistances: []`,
  `ui.hideMotionSync: true`). `GET_DPI` (`0x90`) reports 8-slot capacity;
  disabled `0×0` slots are hidden from status while all 8 slot colors survive
  writes and stage-count changes. Settings persist in onboard flash across
  power cycles.
- **Standby sleep (`0x06` / `0x07`):** 2.4 GHz and Bluetooth timers are
  independent on the wire; `setSleepTimeout` writes both and reads both back,
  while `readStatus()` reports the timer for the active wireless link.
- **Button remapping (`0x81` / `0x00`):** `GET_ALL_KEYS` (`[0x81, profile, 1]`)
  returns 16 × 4-byte slots starting at byte `0` (no echo header).
  `SET_KEY` (`0x00`) takes `byte[1] = slot`, `bytes[8..11] = 4-byte action`.
  Like AJAZZ models, `Forward` is slot `3` and `Back` is slot `4`. Slot `6`
  holds `[0x0A, 0x05, 0x00, 0x00]` (Pair) and is left untouched. `DPI -` is
  omitted from assignable actions because `qmk.top` contains conflicting
  encodings (`[20, 0, 2, 0]` vs `[0, 2, 0, 20]`).

## Hardware verification results

| Check | USB cable (`3151:5043`) | 2.4 GHz 1K receiver (`3151:5045`) | Bluetooth (`3151:503C`) |
| --- | --- | --- | --- |
| Identity (`0x8F`) & `0x9F` / `0x90` / `0x81` read | Passed (`3854`, `v1.00`) | Passed (`3854`, `v1.00`, 100% battery) | Passed (`3854`, `v1.00`, `0x77` 100% / GATT 94%) |
| Polling rate (`0x08`: 125 / 250 / 500 / 1000 Hz) | 4/4 passed | 4/4 passed | 1000 ↔ 500 Hz passed (BLE stayed up) |
| Debounce (`0x04`: `1..10 ms`; `0 ms` ignored) | Passed (`0 ms` ignored) | Passed (`0 ms` ignored) | Passed (1/4/10 ms; `0 ms` ignored) |
| Sleep timers (`0x06` 2.4G / `0x07` BT) | 9/9 passed (independent) | 4/4 passed (independent) | 6/6 passed (independent) |
| Angle snapping (`0x12`) & ripple (`0x13`) | 4/4 passed | 4/4 passed | 4/4 passed |
| DPI table (`0x10`: `50..24000`, XY, RGB, active stage) | 16/16 passed | 6/6 passed | 10/10 passed (active stage skipped: 1 enabled stage) |
| Side-button remap (`0x00`: slots 3 & 4) | 9/9 passed | 2/2 passed | 4/4 passed (slots 0/1/2/6 untouched) |
| Final bit-exact restore (`0x9F`, `0x90`, `0x81`) | Passed (0 byte diffs) | Passed (0 byte diffs) | Passed (0 byte diffs, 34/34 steps) |

Actual optical sensor CPI accuracy, Raw Input motion report-rate measurement,
physical button click redirection, and browser WebHID opening of the Bluetooth
vendor collection per OS were not measured in this pass.

## Automated verification

Run `npm run check` in `mouse-protocol`, then link the local build into
`openmouse` without changing its manifest or lockfile and run `openmouse`'s
build and test suite (`npm run check`).
