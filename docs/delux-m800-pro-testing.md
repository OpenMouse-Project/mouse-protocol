# Delux M800 Pro (`M802`) testing notes

## Hardware tested

- **Model:** Delux M800 Pro (XCTECH 2.4 GHz receiver)
- **USB IDs:** `248a:5b2f` (`XCTECH Wireless-Receiver`, `bcdDevice=0121`)
  - Wired PID `248a:5b2e` is listed in the shared XCTECH filter table but has **not** been exercised on hardware and stays read-only.
- **HID collection:** USB interface 1, usage page `0xFF00`, usage `0x01`, 32-byte feature report ID `0x0C` (33 bytes including report ID).

## Observed status capture (`cmd 0x20`)

Request (33 bytes with report ID `0x0C`):

```text
0c 01 20 00 01 00 00 00 ...
```

Sanitized reply observed over `248a:5b2f`:

```text
0c 01 20 00 01 01 10 00 4d 38 30 32 25 01 00 70 25 ff 64 01 ff 01 ...
```

- Bytes `8..11` (payload `7..10`): ASCII `M802` — distinguishes Delux M800 Pro from Kmart 43499755 (`M3612`) on the identical `248a:5b2f` USB ID and `0xFF00:0x01` collection.
- Byte `15` (payload `14`): `0x70` (sensor code; PAW3370/M802 table — `50–10,000` DPI in 50 DPI steps, `10,100–19,000` DPI in 100 DPI steps).
- Byte `16` (payload `15`): `0x25` (`(activeStage + 1) << 4 | enabledStageCount`) — verified to update immediately after writing DPI stages (`cmd 0x05`).
- Byte `17` (payload `16`): `0xff` — unlike Kmart `M3612`, the `M802` status reply does not report the current polling interval.
- Byte `18` (payload `17`): battery percentage (`0x64` = 100%).
- Byte `19` (payload `18`): charge state (`0` discharging, `1` charging, `2` full).
- Byte `21` (payload `20`): radio link state (`1` online, `0` asleep).

## Verified commands and open-source references

Packet framing and commands cross-checked against public open-source drivers (`xb-bx/m800-pro-driver` and `DarkModeBR/M800Control`) and exercised on physical `248a:5b2f` hardware:

- `0x20` — Read-only status query (verified on hardware).
- `0x04` — Button remapping (`Left`, `Right`, `Middle`, `Back`, `Forward`, `DPI`; enforces keeping `Left click` on at least one button; write-only).
- `0x05` — DPI stage table write (`1–6` stages; active stage and enabled count confirmed via `0x20` read-back on hardware).
- `0x06` — DPI stage indicator colours (`8 × RGB`, 24 bytes; write-only).
- `0x07` — Polling rate write (`125 / 250 / 500 / 1000 Hz`; verified on hardware, write-only).
- `0x08` — RGB lighting effects (`Off`, `Static`, `Breathing single`, `Cycling`, `Neon`, `Wave`; brightness 25–100%, speed 1–3; write-only).
- `0x09` — Lift-off distance (`1` = 1 mm Low, `2` = 2 mm High; write-only).
- `0x0a` — Button debounce (`0–30 ms` even steps; write-only).
- `0x0b` — Auto-sleep timer (`3–10` minutes + light-off-while-moving flag; write-only).
- `0x0e` — Multi-chunk macro codec (`1–15` slots, up to `125` events, finite repeat mode `2`).

## Known limitations

- The `M802` firmware has no read-back command for DPI values, polling rate, LOD, debounce, or auto-sleep; sending empty frames to write commands (`0x04`–`0x08`) is treated by firmware as a write, not a read.
- Wired mode (`248a:5b2e`) remains read-only until tested on a data USB-C connection.
