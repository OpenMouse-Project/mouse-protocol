# Redragon M908 Impact (`04d9:fc4d`)

A wired Holtek gaming mouse with a 12-button side panel. It is the same RDCfg
OEM family as the M612/M724/M901, and the driver is the shared
`src/drivers/redragon/hid.ts` client with the M908 model descriptor
(`src/redragon/m908.ts`). Issue #295 mapped the write frames from USBPcap
captures of the vendor app; this change adds the read path, the button table
and a lighting table checked on hardware.

## Evidence

- **This unit**, USB `04d9:fc4d`, bcdDevice `0x0152`, product string
  `USB Gaming Mouse`. Read and written on Windows 11 over hidapi (Node
  `node-hid`) on interface 2, collection `0xFFA0:0x01`, on 2026-12-14, then
  used through the OpenMouse control panel over WebHID in Chrome.
- **Read-only memory dump** of `0x0000-0x04ff` before any write, in
  `captures/redragon-m908/memory-dump.hex`. Profile 1 was user-customised;
  profiles 2-5 were factory.
- **Vendor-app lighting read-backs** in
  `captures/redragon-m908/lighting-blocks.txt`: each effect was applied in the
  Redragon app on its own profile and the block read back with `F2`.
- **Issue #295**: three USBPcap captures of the vendor app (frames, address
  map, polling codes, five DPI points, factory button values).

## USB layout

- IF 0: boot mouse.
- IF 1: boot keyboard.
- IF 2: consumer control (`Col01`) and the vendor collection `0xFFA0:0x01`
  (`Col02`) with feature report 2 (16 B).

## Transport

Identical to the M901, including the answer header:

| frame | meaning |
|---|---|
| `02 F3 lo hi len 00 00 00 data<=8` | write `len` bytes at `hi:lo` |
| `02 F2 lo hi len` then GET report 2 | read; answer `02 08 lo 60+hi len 00 FA FA data` |
| `02 F1 02 code` | commit block `04 01 02 08 10` |
| `02 F5 00` / `02 F5 01` | session bracket |

The vendor app never reads, but the firmware answers `F2` reads for the whole
`0x0000-0x04ff` range. `replyAddressBase` is `0x60`, as on the M901.

## Settings memory (p = profile 0-4)

Shared Holtek layout (`holtek.ts`), profile stride `0xC0`:

| address | bytes | content |
|---|---|---|
| `0x2c` | 2 | active profile `[p, 00]` |
| `0x32 + 2p` | 1 | polling code `1000 / Hz` (1, 2, 4, 8) |
| `0x42`, `0x102`, `0x1b2`, `0x262`, `0x312` | 1 | active DPI stage per profile base |
| base + 2 + 6n | 5 | stage n `[enabled, x, xRange, y, yRange]` |
| button base + offset | 4 | button slot (see below) |
| `0x448 + 8p` | 8 | lighting `[flag, R, G, B, mode, speed, kind, 02]` |

## DPI

The 0xCFF table shared with the M724/M901: factory stages are codes
`0x0b 0x16 0x2d 0x43 0x8c` (500/1000/2000/3000/6200), and #295's captures
(400 -> 9, 800 -> 18, 3200 -> 72, 6400 -> 72 range 1) are table entries. The
model caps at 12400 like the M901.

Hardware: stage 1 of the active profile 3100 -> 3200 -> 3100, each read back.

## Polling

Hardware: 500 -> 1000 -> 500 Hz, each read back.

## Buttons

Per profile, slots at button base + `0x00..0x44` (18 physical buttons) and
`+0x58/+0x5c` (wheel up/down). Factory values in slot order: left, right,
middle, fire (`99 81 03`), DPI up (`8a`), DPI down (`89`), then the 12 side
keys as RDCfg SINGLE KEY `90 00 usage` for 1-0, keypad +, keypad -. The model
names them Side 1-12 in that order, so Side n is the side button that sends
factory key n.

`+0x48` (`84`) and `+0x4c` (`8d`) are populated in every profile but are not
tied to a physical button, so they are not offered and never written.

Plain keys use the SINGLE KEY form (`90 00 usage`), as the factory values do.
The action list is the M612's plus the media keys `8e 01 usage`; volume up/
down, play/pause and next track were read from this unit's own side keys.

Hardware: Side 3 Forward -> Back -> Forward, each read back; button remaps
then used through OpenMouse.

## Lighting

Per profile, one block at `0x448 + 8p` (the M724 position). The effect is
the pair byte 4 (`mode`) / byte 6 (`kind`), read back after applying each
effect in the vendor app:

| vendor app | OpenMouse | mode / kind | colour | speed byte |
|---|---|---|---|---|
| Full lighted | Static | 01 / 02 | yes | 00 |
| Breathing | Breathing single | 01 / 04 | yes | 04 |
| Rainbow | Spectrum | 01 / 08 | no | 04 |
| Flash | Single Flash | 01 / 10 | no | 04 |
| Wave (factory) | Wave | 02 / 00 | no | 04 |
| Go without trace | Chase | 06 / 00 | no | 04 |
| Reactive | Reactive | 07 / 00 | no | 04 |
| Off | Off | 00 / 00 | no | 00 |

The app writes a colour only for Full lighted and Breathing, and byte 7 is
always `02`. Writes set mode, kind, the speed byte (kept as read for animated
effects, 00 for still ones), byte 7 = `02` and the colour where the effect
takes one; the flag byte is kept. `0x446` stays `00 00` throughout and is not
written (unlike the M612's global selector).

Observed by eye while probing, and the reason the table is keyed on both
bytes: mode `03` (not offered by the app) changes colour on every click, and
byte 7 = `01` does the same. A single-byte effect table therefore mislabels
effects.

Hardware: Static written through the driver matches the app's Full lighted
bytes and shows a steady colour under clicks and movement.

## Not exposed

- Lighting speed and brightness: only the app's default speed `04` was
  captured, and byte 7 is not brightness.
- Report 3 (`03 F3 20 00 0A ...`), sent unchanged by the app on every push.
- Macros and the two unlabelled button slots.
