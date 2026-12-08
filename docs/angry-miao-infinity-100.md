# Angry Miao Infinity .100

The Angry Miao Infinity .100 (model AM30) is a wireless mouse. It is sold as
"AM Infinity", and the vendor app calls it "AM Infinity .100". Yichip makes its
chip and owns vendor ID 0x3151, so the mouse speaks the Yichip protocol.

- `AngryMiaoAm30HidClient` (`src/drivers/angry-miao/am30-hid.ts`) and its codec
  (`src/angry-miao/am30.ts`) handle everything that goes over the wire for this
  mouse: sending reports, passing commands through the receiver, and the
  settings layout. The setters and their checks are shared with the
  [Infinity .97 and .100R2](angry-miao-infinity-97-100R2.md) through
  `AngryMiaoHidClient` (`src/drivers/angry-miao/hid.ts`).
- Other brands use the same product IDs. The driver claims a device only when
  the product ID and the product name both say Angry Miao.
- The driver reads the device ID with `8F` during each status read that reaches
  the mouse. It writes to the mouse only when that ID is **2222** (`0x08AE`), so
  a caller must finish such a status read before it changes a mouse setting.
  For any other ID, mouse settings are read-only.
- A status read where only the receiver answers does not send `8F`. It clears
  the device ID, so mouse settings stay read-only until the mouse answers again.
- The receiver light belongs to the receiver, not the mouse. Its writes go
  straight to the receiver and do not need the device ID.
- Each setting change and each status read runs as one step. A change that
  starts during a status read waits for it, so two changes never undo each
  other.

How to read this page:

- A command is named by its first byte, in hex, such as `D3`.
- Byte numbers start at 0 in the 64-byte reply.
- A write gets no reply, so the driver reads back what the mouse can report.
  - Every options change (`53`) reads `D3` again and fails if a changed byte
    does not match. That covers the report rate, debounce, standby, lift-off,
    angle snapping, ripple control, motion sync and the mouse light.
  - A profile switch reads `85`, and a receiver light change reads `88` and
    `87`.
  - DPI table (`54`), button (`50`) and Blast Mode (`62`) writes are not read
    back. To confirm them, read the status again. `E2` does not reflect Blast
    Mode on SoC firmware 1.1.1.
- The vendor app is Angry Miao's own configurator.

## Connections

| Connection                         | VID:PID   | Control collection                           |
| ---------------------------------- | --------- | -------------------------------------------- |
| USB cable                          | 3151:402A | FFFF:0002, unnumbered 64-byte feature report |
| 2.4 GHz receiver                   | 3151:5007 | FFFF:0002, unnumbered 64-byte feature report |
| Bluetooth ("AM INFINITY BT MOUSE") | 3151:402C | FF55:0202, output and input report 6         |

### Bluetooth

- The driver sends the cable command with a `55` byte in front, as output
  report 6. The reply comes back as input report 6.
- `77` asks for the battery. It works on Bluetooth only. Byte 1 is the percent,
  and `88` means the mouse is asleep. `D6` also returns the battery.
- The vendor web app does not offer Bluetooth for this mouse.

### 2.4 GHz receiver

The receiver does not pass USB traffic straight to the mouse. The driver asks
the receiver to send each command to the mouse over 2.4 GHz, then to hand back
the reply. The vendor app does the same.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/angry-miao-relay-dark.svg">
  <img alt="The driver selects the mouse with F6 05, waits for F7, sets the length with FE 40, sends the command, waits for F7 again and reads the reply with FC, up to three times, then sends F6 00 if every try failed." src="diagrams/angry-miao-relay.svg">
</picture>

For each mouse command, the driver:

1. Sends `F6 05` to select the mouse.
2. Polls `F7` until byte 5 is 1 (the receiver can take a command).
3. Sends `FE 40` to set the length.
4. Sends the command.
5. Polls `F7` until byte 0 is 1 (the reply is ready).
6. Sends `FC` and reads the reply.

If a try fails, the driver tries again, up to three times in total, 100 ms
apart. After the last failure it sends `F6 00` to release the receiver. A write
is retried only if it failed before the driver sent it. A relayed reply is
byte for byte the same as the reply on the cable.

A second app that polls the receiver at the same time mixes up the replies.
Cutting one app off in the middle of a relay left `F7` byte 5 at 0 until the
receiver was unplugged.

The receiver answers some commands itself, with no relay:

| Command      | What it returns or does                                                                                                                            |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `F7` byte 2  | Battery in the mouse. Same as `D6` byte 3                                                                                                          |
| `F7` byte 4  | Not 0 when the mouse is asleep, off or on another link                                                                                             |
| `F7` byte 10 | Charge of the spare battery: 1 to 100. The vendor app reads 100 as full, lower as charging and 0 as no battery. It read 0 with the spare taken out |
| `F0`, `AE`   | USB and LED firmware versions, as a 16-bit little-endian number at bytes 1 and 2. Wait 500 ms after `F0`                                           |
| `FB`         | RF firmware version, at byte 3. The reply does not repeat the command byte                                                                         |
| `87` / `07`  | Receiver light on or off: read / write                                                                                                             |
| `88` / `08`  | Receiver light effect, speed, brightness and colour: read / write                                                                                  |

- The receiver has no battery of its own. It charges a spare mouse battery that
  you can swap in and out.
- On the receiver, the mouse's own `AD` firmware read returns 0. OpenMouse shows
  the receiver versions instead: `Receiver USB 0x0008`, `Receiver RF 0xf0` and
  `Receiver LED 0x0109`.
- When `F7` byte 4 is not 0, OpenMouse shows only the receiver (firmware, light
  and spare battery) and sends nothing to the mouse. The driver names it
  "Angry Miao Receiver" until the mouse answers again.

## Settings

The mouse supports 50 to 30000 DPI in up to 8 stages, and polling rates from
125 to 8000 Hz.

### Main settings (`D3`)

| Byte               | Setting                                                                               |
| ------------------ | ------------------------------------------------------------------------------------- |
| 8                  | Active profile. It follows a profile switch                                           |
| 9                  | Polling rate (codes below)                                                            |
| 10, 61, 62         | Debounce time for USB, 2.4 GHz and Bluetooth                                          |
| 12                 | Ripple control: 1 is on                                                               |
| 17, 18             | Not changed. A write sends back the values it read                                    |
| 40, 41             | Bluetooth standby time                                                                |
| 44, 45             | 2.4 GHz standby time                                                                  |
| 52                 | Lift-off distance: 0 Low, 1 Medium, 2 High                                            |
| 53                 | Angle snapping                                                                        |
| 54 to 56, 57 to 59 | Mouse light colour (RGB). The vendor app has one colour control and writes it to both |
| 60                 | Mouse light: 1 is on                                                                  |
| 63                 | Motion sync: 1 is on                                                                  |

Polling rate codes:

| Rate | 125 Hz | 250 Hz | 500 Hz | 1000 Hz | 2000 Hz | 4000 Hz | 8000 Hz |
| ---- | ------ | ------ | ------ | ------- | ------- | ------- | ------- |
| Code | 8      | 4      | 2      | 1       | 132     | 130     | 129     |

Debounce is one slider with seven stops: 30, 25, 20, 15, 10, 5 and 0 ms. The
byte value for each stop depends on the polling rate:

| Rate           | Byte value for 30, 25, 20, 15, 10, 5 and 0 ms |
| -------------- | --------------------------------------------- |
| 125 to 1000 Hz | 10, 8, 6, 4, 3, 2, 0                          |
| 2000 Hz        | 20, 16, 12, 8, 4, 2, 0                        |
| 4000 Hz        | 39, 31, 23, 15, 7, 3, 0                       |
| 8000 Hz        | 79, 63, 47, 31, 15, 7, 0                      |

- A write sets bytes 10 and 61 from the row for the current rate.
- Byte 62 (Bluetooth) always uses the 125 to 1000 Hz row.
- When the rate changes, the stop stays the same.
- A value that is not in the row shows as the nearest stop.

Standby time is a 16-bit little-endian number of seconds. `0xFFFF` means never.
OpenMouse offers 15 s, 30 s, 1 min, 10 min, 30 min, 1 h and never. A write
changes only the timer for the link in use, as the vendor app does.

### DPI (`D4` read, `54` write)

- The range is 50 to 30000 DPI in steps of 50. There are 8 stages, each with a
  colour, and one active stage.
- `D4` byte 3 is the number of stages in use (1 to 8). If the active stage is
  past the new count, it moves to the last stage in use.
- A write always sends all 8 stages, so stages past the count keep their
  values. A stage that reads 0 gets 800 DPI and red, as in the vendor app.

### Buttons (`D0` read, `50 <profile> <slot>` write)

A write is the `50` command, the profile, the button slot, then a 4-byte action.

- Slots: Left, Right, Middle, Back (slot 4), Forward (slot 3), Scroll Up
  (slot 14) and Scroll Down (slot 15).
- Left always stays Left Click, as in the vendor app.
- Slot 5 reads DPI Loop, but the mouse has no DPI button, so OpenMouse does not
  offer it.
- Slots 12 and 13 hold a second pair of wheel actions (`F9`). The vendor app
  does not show them.
- Restore defaults rewrites each button that differs from its factory action.

| Action               | Bytes                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------- |
| Scroll up / down     | `01 00 F5 01` / `01 00 F5 FF`                                                            |
| DPI loop / up / down | `14 00 00 00` / `14 00 01 00` / `14 00 02 00`                                            |
| Media key            | `03 00 <usage> 00`. Usages: `E9` volume up, `EA` volume down, `E2` mute, `CD` play/pause |
| Disabled             | `00 00 00 00`                                                                            |

Mouse button actions (left, right, middle, back and forward click) are offered
too.

### Other commands

- **Battery (`D6`).** Byte 1 is 0 on battery, 1 when charging and 2 when full.
  Byte 2 says whether the percent is valid. Byte 3 is the percent.
- **Blast Mode.** This runs the sensor at its top frame rate. OpenMouse calls
  it Turbo mode. Write `62 <0|1>` and read `E2` byte 1. On SoC firmware 1.1.1,
  `E2` read 0 even right after `62 01`. The driver therefore keeps the last
  value it wrote, as the vendor app does.
- **Profiles.** The mouse has 2.
  - `85` byte 1 is the active profile. The driver reads it before `D0`.
  - When `85` does not answer, the driver does not know which profile is
    active. It hides the button mappings and refuses to change them until the
    next status read gets an answer.
  - To switch, send `05 <profile> 02`, confirm with `85`, then send `62 00`, as
    the vendor app does.
  - The `D0` request names the profile. `D3`, `D4` and `54` have no profile
    byte.
  - The vendor app says each profile has its own DPI table, polling rate and
    buttons. The polling rate is confirmed on hardware. The light and standby
    read the same on both profiles.
- **Receiver light write.** The format is
  `08 effect speed brightness 07 R G B checksum`, with the checksum in byte 8.
  - Effects 1 to 8: always on, breathing, neon, light wave, marquee, ring,
    buffer, chase.
  - Speed 1 to 5 is stored as 4 down to 0. Brightness 0 to 100 % is stored as
    0 to 4.
  - Colour option 7 is a custom RGB value. Options 0 to 6 are presets.

## Status against the vendor app

Not done yet:

| Feature                      | What we know                                                                                       | Next step                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| DPI quick switch             | `63 <0\|1>`, then the vendor app rewrites `54` unchanged. `E3` byte 1 is the read (from a capture) | Add a switch. Check whether `E3` follows the write (`E2` does not) |
| Sensor rotation (-90 to 90°) | `65 <signed angle>`. `E5` byte 1 is the read (from a capture)                                      | Add an angle control. Check the `E5` read-back                     |

## Automated tests

`npm run check` runs them. They decode the captured replies, send each captured
change through the driver and compare all 64 bytes with the vendor app's write.
They also check that no other driver claims the Angry Miao IDs.
