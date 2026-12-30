# Ninjutso Sora 4K (`0x3554:0xf51a` / `0xf51b`) testing notes

Original **Ninjutso Sora 4K** (Nordic nRF52840 + PAW3395 + CompX report-8 wireless stack).
This is distinct from the original 2022 1K Sora (`0x248a`, XCTECH feature-report protocol in
`src/kmart/index.ts`) and from the Sora V2 / V3 / TEN (`0x1915` / `0x093a`, NinjaForce
protocol in `src/ninjutso/index.ts`).

Serial strings are empty on this unit; nothing was redacted.

## Identity

| Connection | VID:PID | Product string | Manufacturer | `bcdDevice` | Handshake (`0x01`) |
| --- | --- | --- | --- | --- | --- |
| Wired USB-C | `3554:f51a` | `Ninjutso Sora 4K` | `compx` | `0x0120` | CID `0x11`, MID `0x01`, type `0x02` (wired 1K) |
| 4K wireless dongle | `3554:f51b` | `Ninjutso Sora 4K` | `Compx` | `0x0121` | CID `0x11`, MID `0x01`, type `0x01` (wireless 4K) |

## HID Collections

Both connections expose an unprotected vendor-defined configuration collection accessible
directly over WebHID (no OpenMouse Bridge required):

| Usage Page | Usage | In / Out / Feat (bytes) | Role |
| --- | --- | --- | --- |
| `0x0001` | `0x0002` | 8 / 0 / 0 | Mouse |
| `0x0001` | `0x0006` | 9 / 2 / 0 | Keyboard |
| `0x000c` | `0x0001` | 3 / 0 / 0 | Consumer control |
| `0x0001` | `0x0080` | 2 / 0 / 0 | System control |
| **`0xff02`** | **`0x0002`** | **17 / 17 / 0** | **Config channel (report ID `0x08`, 16-byte body)** |
| `0xff03` | `0x0000` | 8 / 0 / 0 | Vendor |
| `0xff04` | `0x0002` | 0 / 0 / 8 | Vendor feature |
| `0xff05` | `0x0000` | 8 / 0 / 0 | Vendor |
| `0xff06` | `0x0002` | 49 / 49 / 0 | Vendor (4K dongle `0xf51b` only) |

## Read Capture Summary

Raw request/reply exchanges are in [`captures/ninjutso-sora-4k/wireless-read.json`](../captures/ninjutso-sora-4k/wireless-read.json)
and [`captures/ninjutso-sora-4k/wired-read.json`](../captures/ninjutso-sora-4k/wired-read.json).
Every reply passed the report-8 checksum (`(0x55 - sum) & 0xff`), and every populated flash
field carried a valid `0x55` seal. Wired and wireless returned byte-identical flash images.

| Field | Command / Offset | Observed Bytes | Decoded |
| --- | --- | --- | --- |
| Identity | cmd `0x01` | `ad ee fa 53 11 01 01` (4K) / `... 02` (wired) | CID `0x11`, MID `0x01`, type `1` / `2` |
| Mouse firmware | cmd `0x12` | `01 20` | Mouse v1.20 |
| Dongle firmware | cmd `0x1d` | status `0x01` | Unsupported |
| Battery (4K dongle) | cmd `0x04` | `19 00 0e 24` | 25%, discharging, 3,620 mV |
| Battery (wired) | cmd `0x04` | `23 01 0e 9d` | 35%, charging, 3,741 mV |
| Active profile | cmd `0x0e` | `00` | Profile 1 |
| Polling rate | flash `0x00` | `20 35` | `0x20` = 4,000 Hz (CompX `"pulsar"` table; clamped to 1,000 Hz on wired) |
| DPI stage count | flash `0x02` | `04 51` | 4 stages |
| Active DPI stage | flash `0x04` | `03 52` | Stage 4 (0-based index 3) |
| Lift-off distance | flash `0x0a` | `01 54` | Low (1 mm) |
| DPI stages 0–3 | flash `0x0c..0x1b` | `07 07 00 47`, `0f 0f 00 37`, `1f 1f 00 17`, `3f 3f 00 d7` | 400, 800, 1600, 3200 DPI (PAW3395 50-DPI steps) |
| DPI colors 0–3 | flash `0x2c..0x3b` | `ff 00 00 56`, `ff 00 ff 57`, `00 00 ff 56`, `00 ff 00 56` | `#ff0000`, `#ff00ff`, `#0000ff`, `#00ff00` |
| Buttons 0–5 | flash `0x60..0x77` | `01 01 00 53` .. `02 01 00 52` | Left, Right, Middle, Back, Forward, DPI cycle |
| Debounce | flash `0xa9` | `04 51` | 4 ms |
| Motion Sync | flash `0xab` | `01 54` | On |
| Sleep timeout | flash `0xad` | `06 4f` | 60 s (`6 × 10 s`) |
| Angle Snapping | flash `0xaf` | `00 55` | Off |
| Ripple Control | flash `0xb1` | `00 55` | Off |
| Performance mode | flash `0xb5` / `0xb7` | `01 54` / `03 52` | On (30 s window) |
| Flash `0xb9` | flash `0xb9` | `00 55` | Hyper mode off in the initial capture |
| Flash `0xbb` | flash `0xbb` | `0a 4b` | Sealed `0x0a` (10); meaning unverified on Sora 4K, left untouched |
| Flash `0xbd+` | flash `0xbd..0xe5` | `ff ...` | Erased before the first angle write |

## Linux `udev` Rule (for local testing on Linux)

Save to `/etc/udev/rules.d/71-ninjutso-sora-4k.rules` (numbered before `73-seat-late.rules` so `TAG+="uaccess"` applies) and reload (`sudo udevadm control --reload-rules && sudo udevadm trigger`):

```udev
# Ninjutso Sora 4K (wired USB-C and 4K wireless dongle)
KERNEL=="hidraw*", ATTRS{idVendor}=="3554", ATTRS{idProduct}=="f51a", MODE="0660", TAG+="uaccess"
KERNEL=="hidraw*", ATTRS{idVendor}=="3554", ATTRS{idProduct}=="f51b", MODE="0660", TAG+="uaccess"
```

## Verification Status

- **Read-only Win32 HID verification:** Completed on Windows for both wired (`3554:f51a`) and 4K wireless dongle (`3554:f51b`).
- **OpenMouse WebHID Hardware Test — 4K wireless dongle (`3554:f51b`, Edge on Windows):** **`pass`** (13.3 s)
  - Read-back passed: `Ninjutso Sora 4K`, `Mouse v1.20`, `20%` discharging, `4,000 Hz`, DPI stages `400 / 800 / 1,600 / 3,200` (active `3,200`), LOD `Low`.
  - Flash write round-trip passed: wrote `800 DPI` → read back → restored `3,200 DPI`; wrote `2,000 Hz` → read back → restored `4,000 Hz` (no receiver disconnect); wrote `Medium` LOD → read back → restored `Low`.
  - Browser `pointermove` polling sample averaged `2,176 Hz` vs `4,000 Hz` (marked `skip` by OpenMouse due to browser event coalescing/dropout, confirming >1,000 Hz high-rate wireless polling remained active).
- **OpenMouse WebHID Hardware Test — wired USB-C (`3554:f51a`, Edge on Windows):** **`pass`** (13.2 s)
  - Read-back passed: `Ninjutso Sora 4K`, `Mouse v1.20`, `35%` charging, `1,000 Hz` (nRF52840 USB Full-Speed ceiling, handshake type `0x02`), DPI stages `400 / 800 / 1,600 / 3,200` (active `3,200`), LOD `Low`.
  - Polling rate sampling passed: `avg 851 Hz · peak 1,000 Hz · stability 96% · 4,203 samples`.
  - Flash write round-trip passed: wrote `800 DPI` → read back → restored `3,200 DPI`; wrote `500 Hz` → read back → restored `1,000 Hz`; wrote `Medium` LOD → read back → restored `Low`.
  - Battery observation: the unit reported `25%` / `3,620 mV` discharging over wireless (and `20%` during the later wireless test) vs `35%` / `3,741 mV` charging over USB—consistent with voltage-based percentage reporting rising under charge current.

## Follow-up WebHID tests via the 4K receiver (`3554:f51b`)

- Profile switching (`0x0f`, read back with `0x0e`) went from 1 (3200 DPI, 4000 Hz) to 2 (800 DPI, 1000 Hz) and back. Only those two slots are exposed.
- Hyper mode (`0xb9`) read back on and off. Its effect on sensor performance is unknown.
- The first angle write initialized the erased fields at `0xbd` and `0xbf` with a sealed zero and enable byte. Settings of −5°, 0° and +5° read back correctly. One swipe per setting measured +2.9°, +0.7° and −2.9° respectively. Exact rotation accuracy remains unverified.
- Factory reset (`0x09`) was acknowledged. After reconnecting, 3200 DPI and 4000 Hz became 800 DPI and 1000 Hz. The angle read +5° despite a pre-reset value of 0°. Explicitly setting 0° again persisted across a WebHID reconnect.

The wired path shares the flash layout. These four operations were only exercised on hardware through the receiver.

## Not Yet Verified on Hardware

- **Inherited CompX writes not individually round-tripped on hardware:** debounce time, sleep timer, Motion Sync, Angle Snapping, Ripple Control, performance mode, DPI stage count, DPI stage colors, and button remapping (all read cleanly with valid `0x55` seals and use the shared CompX report-8 layout).
