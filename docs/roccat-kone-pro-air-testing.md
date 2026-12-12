# ROCCAT Kone Pro Air testing

The protocol behind `src/roccat/index.ts` and the driver in
`src/drivers/roccat/hid.ts`. It follows the
[konectl protocol notes](https://github.com/Bl4ckspell7/konectl/blob/main/docs/protocol.md),
captured from ROCCAT Swarm 1.9482 with mouse firmware 4.32 and dongle firmware
4.19, and checked on hardware by konectl (Linux, dongle and cable). The
TypeScript here is written from those notes, not ported.

The driver reads and writes the onboard profile the mouse uses: DPI stages
(value, count, stage in use), polling rate, lift-off distance, angle snapping,
debounce time, saved lighting of both zones, and the active profile. Buttons,
macros, energy saving, LED time-out, lift-off calibration and pairing are not
built.

## Transport

| Mode            | VID:PID     | Interface | Usage page:usage |
|-----------------|-------------|-----------|------------------|
| Wireless dongle | `1e7d:2c8e` | 2         | `0xFF00:0x0001`  |
| USB cable       | `1e7d:2c92` | 1         | `0xFF13:0x0001`  |

64-byte unnumbered output reports (`sendReport(0, …)`); answers arrive as
input reports on the same interface. Other reports can arrive in between, so
the driver matches an answer by its first two bytes.

```text
offset 0   90 = read, 10 = write
offset 1   command
offset 2   payload length
offset 3   block number for 10 50, otherwise 00
offset 4…  payload
```

Writes and errors are answered with a status reply `<op> <cmd> 03 00 ec <status> [code]`:

- `ec ac`: accepted.
- `ec fa <code>`: refused. `03` answers `90 00` without its payload; `0d`
  answers `90 0a` while the mouse sleeps.

While the mouse sleeps or is switched off, the dongle answers for it: the info
request gets `90 00 39 00` and zeros. The driver reports that as "the mouse
does not answer" instead of reading zeros as settings.

## Requests

| Request                     | Meaning |
|-----------------------------|---------|
| `90 00 04 00 18 25 51 32`   | device info + block 0 of the selected profile |
| `90 00`                     | answered `ec fa 03`; sent once after opening so the error cannot be taken for the next answer |
| `90 01`                     | block 1 (saved lighting) of the selected profile, at offset 4 |
| `90 11`                     | profile table: 5 entries × 5 bytes; byte 0 ≠ 0 = slot in use |
| `10 13 01 00 <p>`           | select profile `p` for the reads that follow |
| `10 03 01 00 <p>`           | make profile `p` the active one |
| `10 11 06 00 <p> <entry>`   | write table entry `p` |
| `10 50 14 00 <20 bytes>`    | write block 0 |
| `10 50 0b 01 <11 bytes>`    | write block 1 |
| `90 0a`                     | battery |

Info answer (payload length `0x26`): mouse firmware at 5–6 (`04 20` = 4.32),
block 0 bytes 0–18 at 10–28, dongle firmware at 30–31 (`00 00` over the
cable), block 0 byte 19 (debounce) at 41.

Battery answer: percent at 10 (above 100 = unknown), `01` at 4 while powered
over the cable, `01` at 6 while charging.

## Block 0: sensor and DPI

| Byte  | Meaning |
|-------|---------|
| 0     | profile number, 1–5 |
| 1     | polling rate: `00` 1000 Hz, `01` 500, `02` 250, `03` 125 |
| 2     | angle snapping |
| 3     | stage in use, 0-based |
| 4–13  | stages 1–5, `u16` little-endian in steps of 50 DPI (50–19000); `0` = switched off |
| 14    | lift-off: `06` (OpenMouse "Low"), `07` ("High"), `08` calibrated (reported as unknown) |
| 15    | AUTO flag per stage; the driver clears it when it switches a stage off |
| 16    | unknown; reads can have bit 7 set, the vendor software writes it cleared, and so does the driver |
| 17    | LED time-out in minutes (kept as read) |
| 18    | effect after the time-out (kept as read) |
| 19    | debounce, 0–10 ms |

Each profile stores its own block 0. The vendor software shows one debounce
time and writes it into every profile in use; `setDebounceTime` does the same.

## Block 1: saved lighting

| Byte | Meaning |
|------|---------|
| 0    | effect: `00` off, `01` static, `02` breathing, `05` heartbeat, `06` wave, `08` blinking, `09` AIMO, `0a` battery indication |
| 1–2  | intensity of the left and right colour (kept as read) |
| 3    | brightness, 0–100 |
| 4    | speed, 1–11 |
| 5–7  | left zone RGB |
| 8–10 | right zone RGB |

Both zones share effect, brightness and speed; each has its own colour.
Heartbeat and AIMO have no OpenMouse mode: they show as an unknown mode and
are kept unless another mode is picked. AIMO reads back the colours being
shown, and the battery indication picks its own colours, brightness and speed
about a second after the write, so for those two the read-back compares only
the effect.

## Write sequence

Block writes go to the profile named in byte 0 of the last block 0 the mouse
received, not to the selected profile. Every setter therefore:

1. reads the profile table (an unused profile is refused) and the blocks it
   changes;
2. patches only the fields it knows; when nothing changes, nothing is sent;
3. writes the table entry as read, block 0 (always, even unchanged) and block 1
   when it changed, each answered `ec ac`;
4. reads the blocks back. A block that reads back different is written back as
   it was, and the error says whether that was confirmed.

The mouse sometimes drops a request that comes a few milliseconds after a
profile selection or a block write. The driver waits 40 ms after each write
(the vendor software leaves 60–90 ms) and sends an unanswered request again, up
to two more times; every request reads or sets an absolute value, so a repeat
does no harm. Reading another profile (debounce) selects it with `10 13` and
selects the active one again afterwards, also after an error.

## Hardware pass

One Kone Pro Air (mouse firmware 4.32, dongle firmware 4.19, three profiles
in use), Linux, 2026-12-10; both product IDs:

- OpenMouse's hardware test over WebHID (dongle): every read passes; the flash
  write round-trip wrote 800 DPI (`setDpi`) and 500 Hz, read both back and
  restored 900 DPI and 1000 Hz.
- The driver over hidraw, once on the dongle (`2c8e`, `0xFF00`) and once on
  the cable (`2c92`, interface 1, `0xFF13`): stage count 1 → 3 → 2, a stage
  value, the stage in use (also at 19000 DPI), angle snapping, debounce into
  all three profiles with the active one selected again, both lighting zones
  (static, breathing with speed and brightness, wave, battery indication),
  switching to profile 2 and back, and refusing the unused profile 4. Each
  value was read back, and blocks 0 and 1 of every profile read back byte for
  byte as before after the run.
- Mouse switched off, dongle plugged in: status reports that the mouse does
  not answer, with no settings and no battery.

Lift-off was not written: this unit uses a calibrated distance (`08`), which
OpenMouse has no value for.

## Earlier read-only driver

The first driver (see `captures/roccat-kone-pro-air/`) concluded that writes
were "acknowledged but not applied". The captures show why:

- its block-0 writes were answered `ec fa 04`, an error, read as accepted;
- its "settings query" `10 50 14` is an empty block-0 write, and its decoder
  read the DPI table from the trailing bytes of that error reply;
- its "commit tail" `10 50 18 04` is an empty write of block 4, the
  Easy-Shift button layer: **do not send it**;
- stages were read as one byte each (capped at 12,750 DPI), and no table entry
  was written before block 0.

The captures stay as history; their byte offsets for the info answer still
hold (`b10` = block 0 byte 0).
