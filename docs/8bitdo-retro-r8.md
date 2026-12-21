# 8BitDo Retro R8 Mouse (2dc8:5206 receiver)

Driver for the Retro R8 through its 2.4 GHz receiver: reads its settings and
firmware versions, and writes the polling rate, DPI stages and lift-off.
Verified on a Retro R8 N Edition on Linux. Battery is not available on this connection (see
below); over Bluetooth the mouse reports it through the standard Battery
Service.

## Hardware

- Receiver: VID `0x2dc8`, PID `0x5206`, bcdDevice `4.26`, product string
  "8BitDo Retro R8 Mouse Adapter". Four HID interfaces:
  - 0: mouse (report 1);
  - 1: keyboard, consumer and system control;
  - 2: vendor collection, usage page `0xFF00`, usage `0x01`, unnumbered
    64-byte input and output reports. **This is the configuration channel.**
  - 3: vendor usage page `0xFF0B` (reports `0x2A`–`0x2D`) and `0xFF02`
    (feature `0x14`): the Realtek update channel. Not used.
- Over Bluetooth LE the mouse shows up as PID `0x5205` with GATT Device
  Information, Battery (`0x180F`) and HID services.
- Receiver firmware identifies itself as Realtek SDK "RTK20250227D".

## Sources

- **8BitDo Ultimate Software V2, Windows V1.38**, read statically (it is a
  .NET application plus a native helper DLL). Used for: which frames it sends
  to PID `0x5206`, which reply bytes it checks, and the offsets it reads each
  value from. No vendor code or binary is included in this repository.
- **Hardware**: every read below was sent to the receiver on Linux through
  `/dev/hidraw` and the replies recorded. The DPI button was pressed while the
  replies were polled, and the active stage followed it through all six
  stages and back.
- **[mbs1337/r8-rs](https://github.com/mbs1337/r8-rs)** (GPL-3.0), an
  independent Linux tool for the same receiver, uses the same frame and
  `01 06 12 01` for the active DPI, which corroborates the layout above. No
  code from it is used here.

## Frame

Unnumbered 64-byte output report, reply as a 64-byte input report.

| Target | Request | Reply |
|---|---|---|
| Mouse (over the air) | `01 06 <cmd> 01 [args]` | `01 06 <cmd> 11 <payload>` |
| Receiver | `06 <class> <id> 01` | `26 <class> <id> 11 <payload>` |

`op` `01` reads; the vendor tool writes with `04`.

For a mouse request the receiver first acknowledges at once with
`21 06 <cmd> 01 … 14` while it forwards the request over the air; the mouse's
reply `01 06 <cmd> 11 …` follows 5–210 ms later. Wait for the reply and skip
the acknowledgement. When the mouse is asleep or switched off, only the
acknowledgement arrives.

The mouse answers almost every id with `11`, including ids it does not use:
those get an empty payload. An empty `01 06 <cmd> 11` therefore does not prove
that a command exists or that it read anything, and the driver rejects replies
without the payload it expects.

## Verified reads

| Command | Payload | Example (N Edition) |
|---|---|---|
| Receiver `06 03 0A` | `[linked]` | `01` linked, `00` mouse asleep, off or on Bluetooth |
| `0x12` active DPI | `[stage count] [active stage, 0-based] [dpi u16 LE] [table…]` | `06 01 b0 04` → stage 2 of 6, 1200 |
| `0x28` DPI table, arg `00` X / `01` Y | `[axis] [enabled mask] [6 × dpi u16 LE]` | `00 3f` 800/1200/1600/2400/3200/6400 |
| `0x0D` polling | `[rate count] [active index, 0-based] 00 00 [6 × Hz u16 LE]` | `05 01` over 250/500/1000/2000/4000 → 500 Hz |
| `0x26` lift-off | `[level]` | `01` (the tool offers 1 and 2) |
| `0x25` edition | byte 3 | `01` N Edition; the tool also knows 0 Xbox, 3 C64, 7 Forest, 8 GoW |
| Mouse `01 04 04` / receiver `06 02 03` | firmware version: major in payload byte 8, minor in byte 14 | mouse `0b`/`03` → 11.03, receiver `0a`/`0e` → 10.14 |

The versions match the newest entries of 8BitDo's firmware catalog (mouse
11.03, receiver 10.14), and the vendor tool computes them the same way.

Also answered but not used by the driver: `0x27` left-handed mode, `0x23`
wheel direction, `0x24` wheel speed (all `0` on the test mouse).

## Verified writes

Op `04`, payload after `01 06 <cmd> 04`; the mouse confirms with
`01 06 <cmd> 14`. Layouts are the vendor tool's (`WriteLod`, `WriteDpiIndex`,
`WriteDpi`, `WriteRate`). The tool sends no separate save command, and none
was needed: the values were read back from the mouse.

| Command | Payload |
|---|---|
| `0x26` lift-off | `[level]`, 1 or 2 |
| `0x12` active stage | `06 [slot] [that slot's dpi u16 LE]` |
| `0x28` DPI table, per axis | `[axis] [enabled mask] [6 × dpi u16 LE]`; the tool writes X then Y |
| `0x0D` polling | `[rate count] [active index] 00 00 00 00 [6 × Hz u16 LE]` (rates two bytes later than in the read) |

DPI is 50–26,000 in steps of 50, the vendor tool's limits for this mouse.

On hardware, each write was made, read back and restored: polling 500 → 1000
Hz, lift-off 1 → 2, active stage 2 → 1 (three rounds), and an inactive stage
6400 → 6350 DPI; the mouse ended in exactly its starting state. Once, the read
right after a stage change went unanswered, so the driver retries its
verification reads. `readStatus` retries the settings it reports for the same
reason: the panel reads the status right after each write. With that, the
OpenMouse hardware test's write round-trip passes (DPI, polling 1000 → 2000 →
1000 Hz, lift-off).

### Other mouse ids

A read-only sweep of `0x00`–`0x3F` (every known id above, `0x1E` and `0x20`
skipped; link and active DPI re-read after every id, all unchanged), waiting
for the mouse's own reply past the acknowledgement:

- `0x0E` and `0x13` return the active DPI and the stage table in two other
  layouts (`03 06 60 09 …` and `06 03 20 03 …` with the mouse on stage 4 of 6);
- `0x17` returns one byte, `01`, of unknown meaning;
- `0x1B` and `0x2E` get only the receiver's acknowledgement;
- every other id, `0x1A` included, gets an empty `11`.

## Not verified, not implemented

- **Other writes.** The vendor tool also writes buttons, macros, the
  profile, wheel settings and left-handed mode with op `04`. None of them has
  been sent to hardware for this driver.
- **Stage count and mask.** The driver keeps the enabled mask and edits
  values only; turning stages on or off has not been tried.
- **Lift-off levels.** Mapped to `Low` (1) and `High` (2) after the order of
  the tool's two options; the distances are not documented.

## Battery

Not available through the receiver:

- the vendor tool never reads a battery value for PID `0x5206`;
- `0x1A`, the opcode of the vendor DLL's `ReadBAT` export (used for other
  products) and the read r8-rs tries, answers with an empty `11`; r8-rs's
  README also notes that the battery is not exposed over this link;
- the mouse-id sweep above returns nothing battery-like, nor do receiver
  classes `06 02 xx` and `06 03 xx` (`xx` = `0x00`–`0x3F`), and charging on
  the dock changes no reply.

## Do not send

- Mouse `0x1E` and `0x20` (with op `01`) drop the mouse off the receiver. It
  comes back after moving it or switching it off and on, with its settings
  intact.
- Receiver `06 04 …` erases flash and `06 07 …` resets the receiver (the
  vendor tool's update path, opcodes `0x0004`/`0x0007`; `0x00C1`/`0x00C3`
  start the update and read its CRC). Never sweep receiver classes blindly.
