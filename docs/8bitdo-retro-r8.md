# 8BitDo Retro R8 Mouse (2dc8:5206 receiver)

Read-only driver for the Retro R8 through its 2.4 GHz receiver. Verified on a
Retro R8 N Edition on Linux. Battery is not available on this connection (see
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

## Frame

Unnumbered 64-byte output report, reply as a 64-byte input report.

| Target | Request | Reply |
|---|---|---|
| Mouse (over the air) | `01 06 <cmd> 01 [args]` | `01 06 <cmd> 11 <payload>` |
| Receiver | `06 <class> <id> 01` | `26 <class> <id> 11 <payload>` |

`op` `01` reads; the vendor tool writes with `04`.

For a mouse request the receiver first acknowledges at once with
`21 06 <cmd> 01 … 14` while it forwards the request over the air; the mouse's
reply `01 06 <cmd> 11 …` follows about 5 ms later. Wait for the reply and skip
the acknowledgement. When the mouse is asleep, switched off, or does not know
the command, only the acknowledgement arrives.

## Verified reads

| Command | Payload | Example (N Edition) |
|---|---|---|
| Receiver `06 03 0A` | `[linked]` | `01` linked, `00` mouse asleep/off |
| `0x12` active DPI | `[stage count] [active stage, 0-based] [dpi u16 LE] [table…]` | `06 01 b0 04` → stage 2 of 6, 1200 |
| `0x28` DPI table, arg `00` X / `01` Y | `[axis] [enabled mask] [6 × dpi u16 LE]` | `00 3f` 800/1200/1600/2400/3200/6400 |
| `0x0D` polling | `[rate count] [active index, 0-based] 00 00 [6 × Hz u16 LE]` | `05 01` over 250/500/1000/2000/4000 → 500 Hz |
| `0x26` lift-off | `[level]` | `01` (the tool offers 1 and 2) |
| `0x25` edition | byte 3 | `01` N Edition; the tool also knows 0 Xbox, 3 C64, 7 Forest, 8 GoW |

Also answered but not used by the driver: `0x27` left-handed mode, `0x23`
wheel direction, `0x24` wheel speed (all `0` on the test mouse), receiver
`06 02 03` and mouse `01 04 04` (versions; the date-like fields have not been
confirmed).

## Not verified, not implemented

- **Writes.** The vendor tool writes DPI (`0x28`, `0x12`), polling (`0x0D`),
  lift-off, buttons, macros and the profile with op `04`. None of them has
  been sent to hardware for this driver.
- **Lift-off levels.** Mapped to `Low` (1) and `High` (2) after the order of
  the tool's two options; the distances are not documented.

## Battery

Not available through the receiver:

- the vendor tool never reads a battery value for PID `0x5206`;
- mouse reads `0x00`–`0x3F` and receiver classes `06 02 xx` and `06 03 xx`
  (`xx` = `0x00`–`0x3F`) were swept read-only with the mouse awake (link and
  active DPI re-read after every id): the unknown mouse ids get only the
  receiver's acknowledgement, the receiver ids return nothing battery-like,
  and charging on the dock changes no reply.

## Do not send

- Mouse `0x1E` and `0x20` (with op `01`) drop the mouse off the receiver. It
  comes back after moving it or switching it off and on, with its settings
  intact.
- Receiver `06 04 …` erases flash and `06 07 …` resets the receiver (the
  vendor tool's update path, opcodes `0x0004`/`0x0007`; `0x00C1`/`0x00C3`
  start the update and read its CRC). Never sweep receiver classes blindly.
