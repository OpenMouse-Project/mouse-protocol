# VortexSeries IGNIX F3 Pro testing notes

PAW3395 Pro, wired USB-C (`1d57:211b`) and 2.4 GHz receiver (`1d57:fa60`).
Tested on one retail unit on Windows 11 using Win32 HID (`HidP_GetCaps`,
`ReadFile`, `HidD_SetFeature`, `IOCTL_HID_GET_FEATURE`) on 2026-12-10.
Sanitized captures are in `captures/vortexseries-ignix-f3-pro/`.

## Identity

| Path | VID:PID | bcdDevice | Manufacturer / product strings |
|---|---|---|---|
| Wired | `1d57:211b` | `1102` | `BEKEN` / `USB Gaming Mouse` |
| Receiver | `1d57:fa60` | `1108` | `""` / `2.4G Wireless Device` |

No USB string names VortexSeries or IGNIX, and there is no serial number
string.

- **Wired (`1d57:211b`):** `0x211b` is not used by any other device in this
  catalogue, so `VortexSeriesHidClient` claims it by product ID alone
  (`VORTEXSERIES_UNBRANDED_PRODUCT_IDS`), matching the `DeluxHidClient` pattern
  for `1d57:fa71`.
- **Receiver (`1d57:fa60`):** shares the generic Beken 2.4 GHz receiver USB ID
  with Attack Shark X11 and Delux M600 Pro, so it routes through
  `AttackSharkHidClient` (`1d57-x11` family) and is identified by byte 1 of
  report `0x03` notifications: **`0xbc` (188)**.
- Both paths emitted model ID `0xbc` on the same unit:
  - Wireless (`1d57:fa60`, `MI_02&COL03`): `03 bc 40 01 3d` (61 %, discharging).
  - Wired (`1d57:211b`, `MI_02&COL03`, every ~2 s): `03 bc 40 03 64` (100 %,
    charging).

## USB shape

Both `1d57:211b` and `1d57:fa60` expose four HID interfaces splitting into seven
Windows HID collections (full dump in `captures/vortexseries-ignix-f3-pro/windows-hid-caps.txt`):

- `MI_00`: boot keyboard (`UP=0x0001 U=0x0006`)
- `MI_01`: boot mouse (`UP=0x0001 U=0x0002`)
- `MI_02&COL01`: system control (`UP=0x0001 U=0x0080`)
- `MI_02&COL02`: consumer control (`UP=0x000C U=0x0001`)
- `MI_02&COL03`: notifications (`UP=0x000A U=0x0000`, `In=5`, `caps=0`, Constant-only)
- `MI_02&COL04`: configuration (`UP=0x000B U=0x0000`, `Feat=262` wired / `134`
  receiver, `caps=0`, Constant-only)
- `MI_03`: keyboard bitmap (`UP=0x0001 U=0x0006`)

Because `COL03` and `COL04` declare only Constant HID items (`B1 01` / `81 01`),
`HidP_GetCaps` reports zero button/value caps, so Chrome on Windows hides both
collections. Accessing them on Windows requires OpenMouse Bridge or a native
HID adapter.

## Observed wired facts (`1d57:211b`)

All reads and write round-trips below were observed directly on the unit, with
every setting restored byte-for-byte after verification
(`captures/vortexseries-ignix-f3-pro/wired-roundtrip.txt`).

### Transport quirks

1. **Read handshake (`0xa0`):** bare `GET_FEATURE` without staging times out.
   Staging uses the 8-byte `SET_FEATURE(0xa0, [cmd, size, 0x00, profile, 0, 0, 0])`,
   followed by `GET_FEATURE(0xa0)` until byte 1 is `0x01`, then
   `GET_FEATURE(cmd)`.
2. **Transient USB STALL on `SET_FEATURE`:** the firmware periodically rejects
   the first `SET_FEATURE` (both `0xa0` staging and config writes) with Win32
   error `31` (`ERROR_GEN_FAILURE` / USB STALL) and accepts an identical retry
   ~220 ms later.
3. **8-bit `wLength` truncation & 262-byte buffer hazard (Windows):**
   `MI_02&COL04` reports `FeatureReportByteLength = 262`, but `262 & 0xff = 6`.
   - Calling `IOCTL_HID_GET_FEATURE` with a 262-byte buffer truncates every
     feature read (`0x04`, `0x05`, `0x06`, `0x08`, `0x0a`, `0x0b`) to exactly
     6 bytes. Passing the exact report length (`8`, `9`, `15`, `56`, `59`,
     `128`) returns the complete report.
   - Calling `HidD_SetFeature` with a 262-byte padded buffer for report `0x05`
     triggered Win32 error `1167` (`ERROR_DEVICE_NOT_CONNECTED`) and reset the
     control channel, whereas exact report lengths (`8`, `9`, `13`, `52`, `59`)
     succeeded cleanly.

### Verified configuration blocks

| Report | Write len | Read len | Observed baseline (hex) | Round-trip verified |
|---|---|---|---|---|
| `0x0b` (version) | — | 8 | `0b 08 bc 7b dd 87 51 00` | Read-only (model `0xbc`, version word `0xbc7b`) |
| `0x06` (polling) | 9 | 9 | `06 09 01 44 bb 00 00 00 00` | `0x44` (1000 Hz) → `0x43` (500 Hz wired) → `0x44` |
| `0x04` (DPI/sensor) | 52 | 56 | `04 38 01 00 00 3f 20 00 1f 2f 3f 6f 9f 8f ... 02 0f c0 00 00 00 00` | Stages (incl. 30,000 DPI double flag), active stage, LOD/ripple/angleSnap/motionSync, stage LED RGB |
| `0x05` (power) | 13 | 15 | `05 0f 01 00 03 a8 00 ff 00 01 04 01 af 00 00` | Light sleep 30 s → 60 s, deep sleep 10 m → 15 m, debounce 8 ms → 10 ms → restored |
| `0x08` (buttons) | 59 | 59 | `08 3b 01 02 00 00 03 00 00 04 00 00 01 00 00 x3 05 00 00 06 00 00 01 00 00 x8 09 00 00 0a 00 00 00 32` | Slot 7 `0x06` → `0x18` (Play/Pause) → restored; **identity read/write order (no permutation)** |
| `0x0a` (profile) | — | 128 | Embeds `0x06`, `0x04`, `0x05`, `0x08` with little-endian checksums (`c0 0f`, `af 01`, `32 00`) | Read-only cross-check |

### Differences from Attack Shark X11 (`src/compx/x11-dpi.ts`)

1. **DPI encoding (`0x04`):** linear 16-bit stages, not the X11 sparse table:
   - `50..26,000 DPI` (50-step): `raw = (dpi - 50) / 50`, double bit clear.
   - `26,100..40,000 DPI` (100-step): `raw = floor((dpi - 1) / 100)`, byte-6
     double bit `1 << stage` set.
   - Factory stages `1f 2f 3f 6f 9f 8f` (with stage 6 high byte `0x01` and
     double bit `0x20`) decode to `1600 / 2400 / 3200 / 5600 / 8000 / 40000`.
2. **Sensor switches (`0x04` bytes 3–4):** nibble-packed:
   - Byte 3: `(lod << 4) | ripple` (`lod`: `0` = 1 mm Low, `1` = 2 mm High).
   - Byte 4: `(angleSnap << 4) | motionSync`.
3. **Polling rate (`0x06` byte 3):** dual 4-bit indices (`1 = 125 Hz`,
   `2 = 250 Hz`, `3 = 500 Hz`, `4 = 1000 Hz`; high nibble = 2.4 GHz, low nibble
   = wired), followed by its bitwise complement at byte 4.
4. **Button map (`0x08`):** identity read/write order (Back at slot 6, Forward
   at slot 7, Wheel Up at slot 16, Wheel Down at slot 17) — unlike X11's
   permuted read layout (`X11_BUTTON_READ_ORDER`).

## Observed wireless facts (`1d57:fa60`, model `0xbc`)

All wireless reads and confirmed write round-trips below were observed on the
same unit over its 2.4 GHz receiver through OpenMouse Bridge on Windows 11,
with every setting restored byte-for-byte afterwards
(`captures/vortexseries-ignix-f3-pro/wireless-roundtrip.txt`):

- **USB speed & max polling:** Full Speed (`12 Mbps`), `bInterval = 1` ms on
  all four interrupt endpoints → hardware maximum **1000 Hz** (`125 / 250 / 500
  / 1000 Hz`).
- **Config channel & framing:** `MI_02&COL04` (`UP=0x000B`, `Feat=134`) declares
  the full receiver-length feature reports (`0x04` = 56 B, `0x05` = 15 B,
  `0x06` = 9 B, `0x08` = 59 B, `0x0b` = 8 B, `0xa0` = 8 B). Unlike wired
  `1d57:211b`, report `0x0a` is declared as 8 bytes on `1d57:fa60` (not the
  128-byte combined profile block), so wireless loads read `0x04`, `0x06`,
  `0x05`, `0x08`, and `0x0b` individually.
- **Confirmed write ACKs:** every config write emits `03 bc 50 00 <reportId>`
  on `MI_02&COL03` within 19–147 ms. Occasional collisions with periodic
  `03 bc 40 01 <pct>` battery packets drop an ACK or `0xa0` query, so both
  queries and confirmed writes retry after respecting the 1,000 ms safe
  receiver write gap.
- **Verified wireless round-trips:**
  - `0x06` (9 B): high nibble controls wireless polling (`0x44` → `0x34`
    500 Hz wireless / 1000 Hz wired → `0x44`), ACK `03 bc 50 00 06`.
  - `0x04` (56 B): stages (incl. 30,000 DPI double flag), active stage, LOD,
    ripple, angle snapping, motion sync, and stage RGB, ACK `03 bc 50 00 04`.
  - `0x05` (15 B): light sleep, deep sleep, and debounce, ACK `03 bc 50 00 05`.
  - `0x08` (59 B): identity slot order (slot 7 Forward `0x06` → `0x18` →
    `0x06`), ACK `03 bc 50 00 08`.
- **Light sleep behaviour:** after the 30 s light-sleep timer expires, the
  receiver continues emitting cached `03 bc 40 01 <pct>` notifications every
  ~3.5 s while `0xa0` queries return `0x00` until the mouse is moved. Once
  awake, `0xa0` readiness flips in ~260–280 ms.

## Inferred / Unknowns

- **Physical effect of sensor switches and CPI calibration:** register read-back
  for DPI (including `> 26,000` double flag), LOD, ripple, angle snapping,
  motion sync, debounce, and sleep was verified on hardware (both wired and
  wireless); physical ruler CPI and lift-height measurements were not repeated
  on this unit (the linear formula and bit layout match those measured on the
  sibling Beken PAW3395 firmware in `mouse-protocol#171`).
- **IGNIX F3 (non-Pro, model ID `0x05`):** not available for testing and not
  claimed.
