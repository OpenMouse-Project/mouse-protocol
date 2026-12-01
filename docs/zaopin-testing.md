# Zaopin hardware notes

`ZaopinHidClient` (`src/drivers/zaopin/hid.ts`) is the Lamzu Atlantis
report-8 client with Zaopin's catalog (`src/zaopin/index.ts`) and a command
`0x01` handshake that names the model by MID. The receiver `0xf524` and the
wired `0xf526` are `verified: true`; the 8K receiver `0xf527` is untested.

## Hardware

- Mouse: Zaopin Z1 PRO (PAW3395) on its receiver, and on its cable with the
  receiver unplugged.
- Handshake: CID 7, MID 1, type 0 (wireless 1K) on the receiver; type 2
  (wired 1K) on the cable.
- Host: macOS 15 (Darwin 24.6, Apple Silicon), Node 22, the built
  `ZaopinHidClient` from `dist/` driven through a node-hid to `HIDDevice`
  adapter.
- OpenMouse (dev server, local package) in Chrome over WebHID: the receiver
  is detected and shown as "Zaopin Z1 PRO". Writes were exercised through the
  Node adapter above, not through the OpenMouse UI.

## Product ids

| PID | Transport | Status |
| --- | --- | --- |
| `0x3554:0xf524` | Receiver, "2.4G Wireless Receiver", manufacturer "Compx", bcdDevice `0x0111` | Verified (below) |
| `0x3554:0xf526` | Wired, "2.4G Dual Mode Mouse", bcdDevice `0x0109` | Verified (below) |
| `0x3554:0xf527` | 8K receiver (CH32V305, per hrtz) | Not tested |

## Firmware

- Mouse firmware (command `0x12`): v1.09, read as "Mouse v1.09".

## What was verified on 0xf524

- Registry: only the Zaopin driver claims the receiver (Pulsar no longer
  does), and `ZaopinHidClient.isSupported` is true.
- Full `readStatus`, matching a manual decode of flash: name "Zaopin Z1 PRO",
  firmware "Mouse v1.09", battery 40% / about 3,830 mV discharging, 500 Hz
  with rates 125-1000, stages 800/1600/3200 with active stage index 1,
  lift-off Low (1 mm), debounce 4 ms, motion sync, angle snapping and ripple
  on, profile 1 of 4, max DPI 26,000.
- Writes, each read back by the driver and then restored, all passed:
  polling 1000 Hz, active DPI stage 0, stage 3 value 2400, debounce 8 ms,
  motion sync off, angle snapping off, ripple off, lift-off Medium (2 mm).
- A full flash dump of `0x000`-`0x2ff` after the run was byte-identical to
  the backup taken before it.
- Stage values 12,800, 12,850 and 26,000 (the last two use the stage
  field's high bits) were written to stage 3, read back correctly and
  restored, and still read back correctly after 20 s idle (past the 10 s
  sleep) and a wake (4 rounds). The raw bytes at flash `0x14`: 12,850 is `00 00 44 11`, 26,000
  is `07 07 88 bf`, 12,800 is `ff ff 00 57`.
- The test file `src/drivers/zaopin/hid.test.ts` replays this mouse's raw
  handshake, firmware, battery, profile and flash replies.

## What was verified on 0xf526

- Registry: only the Zaopin driver claims the wired mouse.
- Full `readStatus`: name "Zaopin Z1 PRO", firmware "Mouse v1.09", connection
  wired, battery 95% / 4,197 mV charging, 1000 Hz with rates 125-1000,
  stages 800/1600/12800 with active stage index 2, lift-off Low, debounce
  4 ms, motion sync, angle snapping and ripple on, profile 1 of 4, max DPI
  26,000.
- The same eight writes as on the receiver all passed, each read back and
  restored.
- A flash dump of `0x000`-`0x2ff` was byte-identical before and after the
  run, and identical to the dump taken over the receiver.
- Command `0x17` answered status 1 (unsupported) on the cable too.

## Observed behaviour

- The mouse sleeps after 10 s (flash `0xBB` = `0x0a`). While it sleeps, the
  receiver still answers the `0x01` handshake (cached CID/MID) and `0x03`
  returns byte 0 = 0, but `0x04` and `0x08` go unanswered, which surfaces as
  the Atlantis client's "the mouse may be asleep or out of range" error.
- Pressing the DPI button on the mouse changes flash `0x04` (current stage).
- Command `0x17` (long range) answered status 1 (unsupported) on this
  receiver.
- Flash `0xB9` = 1 (HP) and `0xBB` = 10 s are present on MID 1, although hrtz
  offers the sleep setting only on MID 4. Both are read only here; neither is
  exposed.

## Not tested

- The `0xf527` 8K receiver, PAW3950 models (MIDs 4-6).
- DPI stage count and colour writes, profile switching, factory reset.

## Evidence

- hrtz by AzaeK (AGPL-3.0), hardware-tested on a Z1 PRO MAX (MID 4) and a Z2
  (MID 11): <https://github.com/azaek/hrtz/blob/main/docs/PROTOCOL.md> and
  `src-tauri/src/mice/compx/models.rs`.
- Captured Z1 PRO MAX handshake reply (raw report, report id first):
  `08 01 00 00 00 08 49 05 0c ea 07 04 05 00 00 00 f0`, which is CID 7, MID 4,
  type 5 (wireless 8K).
- The Z1 PRO captures above (handshake
  `08 01 00 00 00 08 a3 ee fa 53 07 01 00 00 00 00 5e`).
- The same Z1 PRO's handshake on its cable:
  `08 01 00 00 00 08 a3 ee fa 53 07 01 02 00 00 00 5c`, which is CID 7, MID 1,
  type 2 (wired 1K); battery reply
  `08 04 00 00 00 02 5f 01 10 65 ...`.

## Unknowns and not implemented

- Sleep lives at flash `0xBB` in seconds, not the Atlantis `0xAD` in 10 s
  units, so the sleep control is off.
- Flash `0xB9` is a sensor-mode enum (0 LP, 1 HP, 10 Corded), not the
  boolean hyper mode, so hyper mode is off. `0xB5`/`0xB7` (a peak-performance
  timeout on Zaopin) are unverified, so performance mode is off.
- The vendor app sends `0x02 [1]` ("PC driver status") so the mouse pushes
  unsolicited `0x0A` change notifications; this client sends neither `0x02`
  nor listens for `0x0A`, and stays on the polling path.
- The vendor app spaces writes about 8 ms apart; this client does not enforce
  that spacing.
- `0xF50F` and `0xF50D` are also Lamzu Atlantis product ids; they stay with
  the Lamzu driver until that overlap is settled.
- The Z11 (MID 9, PAW3311 DPI table; PIDs `0xF511`, `0xF5D5`) is out of scope.
  An unknown MID, CID 0 / MID 0 (receiver without an awake mouse) or another
  maker's CID leaves the mouse unidentified: shared controls only, no
  lift-off, 1,000 Hz ceiling, 26,000 DPI.
