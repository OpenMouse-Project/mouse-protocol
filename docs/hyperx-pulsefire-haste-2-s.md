# HyperX Pulsefire Haste 2 S (`03F0:0BB8` / `03F0:0AB8`) & Haste 2 Wireless (`03F0:0F98`)

Hardware verification notes for the HyperX NGENUITY 3.x ("universal") protocol
driver (`src/hyperx/universal.ts`, `src/drivers/hyperx/universal-hid.ts`).

## USB & HID interfaces

- **Pulsefire Haste 2 S (2.4 GHz receiver)**: `0x03F0:0x0BB8` (`bcdDevice = 0x4101`),
  Usage Page `0xFF90`, Usage `0xFF00`.
- **Pulsefire Haste 2 S (USB-C wired)**: `0x03F0:0x0AB8` (`bcdDevice = 0x1101`),
  Usage Page `0xFF90`, Usage `0xFF00` (`52 01` connection query is skipped when wired;
  battery % and `Charging` state remain readable via `50 02`).
- **Pulsefire Haste 2 Wireless (2.4 GHz receiver)**: `0x03F0:0x0F98` (`bcdDevice = 0x4107`),
  Usage Page `0xFF00`, Usage `0x0001`. Motion Sync is not supported by firmware (reads back `0`),
  `Wave (3)` collapses to `Cycling (4)`, and `40 01` brightness writes apply without emitting an ACK.
- **Pulsefire Haste 2 Wireless (USB-C wired)**: `0x03F0:0x0D97` (`bcdDevice = 0x1114`),
  Usage Page `0xFF00`, Usage `0x0001`. Direct USB writes (`32 01`, etc.) apply without a dongle
  `0xFF` ACK and are verified via read-back; `52 01` returns `0` when wired and is skipped.
- **Reports**: Numbered 63-byte payloads (64 bytes on the wire including the
  1-byte report ID).
  - Output / Feature report IDs: `0x10 0x12 0x14 0x20 0x22 0x30 0x32 0x34 0x36 0x40 0x42 0x44 0x50 0x52 0x60 0x62 0xF0 0xFA 0xFC` (`0x34` present on Haste 2 S only)
  - Input report IDs: `0x11 0x13 0x15 0x21 0x23 0x31 0x33 0x35 0x37 0x41 0x43 0x45 0x51 0x53 0x61 0xF1 0xFB 0xFD 0xFF` (`0x35` present on Haste 2 S only)
- Disjoint from legacy Pulsefire Haste (`HyperXHidClient`), which uses Usage
  Page `0xFF00`, Usage `0x01` with unnumbered report ID `0`.

## Verified hardware behavior (macOS, 2.4 GHz receiver)

Reference protocol documentation: `PMarinov1994/ngenuity-linux-cli` (`universal.md`).

All commands below were exercised on physical Pulsefire Haste 2 S (`03F0:0BB8`)
hardware with reversible round-trip write + read-back tests:

- **`10 01` -> `11 01` (Device info & firmware)**: Verified. Answered by the
  receiver even when the mouse is asleep. Receiver (dongle) firmware BCD sits at
  wire bytes `[43..44]` (`01 41` -> `4.1.0.1` on Haste 2 S, `00 00` on wired
  Haste 2 Wireless `0D97`) and mouse firmware BCD sits at `[47..48]` (`01 11` ->
  `1.1.0.1` on Haste 2 S, `14 11` -> `1.1.1.4` on Haste 2 Wireless, matching the
  wired mouse USB `bcdDevice`). Over USB-C wired connections the driver reports
  only the mouse firmware line.
- **`52 01` -> `53 01` (Connection / wake state)**: Verified (`0x01` awake,
  `0x00` asleep). Unsolicited `FB 0A 00` / `FB 0A 01` events fire on sleep/wake.
- **`50 02` -> `51 02` & `50 01` (Battery & low-battery alert)**: Verified (`level %`,
  `charge_status`, `temperature °C`, `voltage mV`, and writable `low_battery_warning_threshold`
  5–25% read back at byte 10).
- **`32 02` / `32 01` (DPI table & polling rate)**: Verified (`50-26,000` DPI
  in `50` DPI steps; `30,000` rejected with status `0x01`; up to 5 stages with
  RGB colors; `125 / 250 / 500 / 1000` Hz, `2000/4000/8000` Hz rejected with
  status `0x01`).
- **`36 02` / `36 01` (Sensor settings)**: Verified (`lift-off` `0x00` = 1 mm Low,
  `0x02` = 2 mm High, `0x01` and `0x03` rejected; `angle_snap` 0/1; `angle_tune`
  signed int8 `-30..+30°` + `angle_tune_enable` 0/1; `motion_sync` 0/1).
- **`40 02` / `40 01` (LED brightness)**: Verified (`0x00..0xFF` mapped to `0–100%`).
- **`42 03` / `42 02` (Lighting presets)**: Verified (`Off`, `Static`,
  `Breathing single`, `Wave`, `Cycling`, and Layer-2 trigger `Reactive` Fade `0x80`).
- **`20 03` / `20 04` / `20 05` / `20 01` / `20 02` (Button remapping)**:
  Verified (reset, write, read-back, and restore defaults).

### Profile slot quirk on Haste 2 S

On the Pulsefire Haste 2 S firmware, writing `32 01` (DPI / polling rate) or
`36 01` (sensor settings) to slot `0` (`00 00`) is ACKed with status `0x00` but
does **not** update the live or onboard values. Writing to **slot `1` (`01 00`)**
updates **both** slot `0` (live) and slot `1` (onboard flash) atomically across
all settings (`32 01`, `36 01`, `40 01`, `42 02`, `20 xx`), so settings take
effect immediately and persist across power cycles.
