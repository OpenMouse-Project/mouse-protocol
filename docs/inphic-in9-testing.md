# INPHIC IN9 (`M9094`) testing notes

## Hardware tested

- **Model:** INPHIC IN9 (2.4 GHz USB receiver)
- **USB IDs:** `248a:5b2f` (`SSCYPL Wireless-Receiver`, `bcdDevice=0177`)
  - Wired PID `248a:5b2e` is referenced in the Windows configurator (`1.1.5`) but has **not** been exercised on hardware and stays read-only. Bluetooth is also unverified.
- **HID collection:** USB interface 1 (Windows `MI_01 / COL04`), usage page `0xFF00`, usage `0x0001`, 32-byte feature report ID `0x0C` (33 bytes including report ID).

## Observed status capture (`cmd 0x20`)

Request (33 bytes with report ID `0x0C`, sequence `0x1b`):

```text
0c 01 20 00 1b 00 00 00 ...
```

Sanitized replies observed over `248a:5b2f`:

```text
# Offline / asleep (byte 21 = 0x00):
0c 01 20 00 1b 01 10 00 4d 39 30 39 34 01 00 25 36 ff 49 00 ff 00 ...

# Online / linked (byte 21 = 0x01):
0c 01 20 00 2a 01 10 00 4d 39 30 39 34 01 00 25 36 ff 49 00 ff 01 ...
```

- Bytes `8..12` (payload `7..11`): ASCII `M9094` — full 5-byte identification signature distinguishing INPHIC IN9 from Kmart 43499755 (`M3612`) and Delux M800 Pro (`M802`) on the same `248a:5b2f` USB ID and `0xFF00:0x01` collection.
- Byte `15` (payload `14`): `0x25` — PMW3325 sensor code; matches all six observed DPI wire codes (`800=0x0007`, `1600=0x000f`, `2400=0x0017`, `3200=0x001f`, `6400=0x0034`, `10000=0x003b`).
- Byte `16` (payload `15`): `0x36` (`(activeStage + 1) << 4 | enabledStageCount`) — independently verified to read back `0x35` after disabling stage 6 and `0x36` after restoring it.
- Byte `17` (payload `16`): `0xff` — polling interval is not reported in status replies.
- Byte `18` (payload `17`): `0x49` — battery percentage (73%).
- Byte `19` (payload `18`): `0x00` — discharging (`01` charging, `02` full in configurator parser).
- Byte `21` (payload `20`): `0x00` offline / `0x01` online.

## Verified commands (captured from Windows configurator v1.1.5)

- `0x20` — Read-only status query (independently verified via Win32 HID probe).
- `0x04` — Button remapping (rear side button at wire index 3 verified for Forward `10 10 00` and Back `10 08 00`; wire order `Left, Right, Middle, Back, Forward, DPI`).
- `0x05` — DPI stage table write (`1–6` stages, PMW3325 1-based codes; active stage and enabled count verified via `0x20` read-back).
- `0x06` — DPI stage indicator colours (`8 × RGB`, 24 bytes; first 6 stages used, trailing 2 filled with `#ffffff`).
- `0x07` — Polling rate write (`125=08`, `250=04`, `500=02`, `1000=01` Hz; write-only).
- `0x08` — Main RGB lighting (`Off`, `Static`, `Breathing` 7-colour palette, `Neon`; write-only).
- `0x0b` — Power / sleep (`[0x06, 0x01]` / `[0x06, 0x00]`, 6-minute sleep with lights-off-while-moving toggle; write-only).
- `0x0c` — Motion wake (`[0x00]` off / `[0x01]` on; write-only).

## Gated / unverified features

The following commands exist in the Windows binary but have no hardware capture fixtures yet and remain gated out of the driver:

- `0x09` (lift-off distance), `0x0a` (debounce), `0x0e` (macro upload), `0x0f` (candidate reset), and input report `0x05` notifications.
- Arbitrary sleep timeout ranges beyond the observed 6-minute setting.
- Wired USB (`248a:5b2e`) and Bluetooth paths.
