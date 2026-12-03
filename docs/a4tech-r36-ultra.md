# A4Tech Bloody R36 Ultra protocol notes

Device: A4Tech Bloody R36 Ultra (`R36-ULTRA-BK`), 2.4 GHz WaveLink receiver,
USB `09da:fa38`, vendor collection `ff32:0438`, firmware `0x15`, configuration
family `0x0438`.

Everything below was measured on this unit. Tags: **[verified]** sent to the
hardware and read back, **[captured]** seen in a reply, **[assumed]** taken
from a public source and not yet confirmed on this unit.

## Transport [verified]

Three HID interfaces. The configuration channel is interface 2, collection
`ff32:0438` (`MI_02&COL04` on Windows):

| Interface | Consumer | Reports |
| --- | --- | --- |
| MI_00 | boot keyboard (macros) | report 1 |
| MI_01 | boot mouse | report 1 |
| MI_02 | NKRO keyboard, system control, consumer, **vendor `ff32:0438`** | 1-4, 7 |

- Feature report id **7**, **64 bytes including the id** (the older V7/V8M and
  A70 lines use 72 bytes; this firmware does not).
- Windows: `HidD_SetFeature` and `HidD_GetFeature` on the `MI_02&COL04` path,
  with `Mi_02&Col04` opened read+write. `HidD_GetFeature` rejects any length
  other than 64 and any report id other than 7.
- The reply to a feature request is the request echoed, with the answer from
  byte 8 on.
- Input reports are 64 bytes as well. The status report (`07 01`) is what
  carries live settings.

## Identification [captured]

| Request | Reply | Meaning |
| --- | --- | --- |
| `07 1f` | `07 1f 00 00 00 00 00 00 00 22 38 04 15 00 01 00 0f` | byte 9 flags `0x22`, bytes 10-11 family `0x0438` (little endian), byte 12 firmware `0x15` |
| `07 29` | `07 29 00 00 00 00 00 00 75 e2 37 b3 00 02 19 20` | unit identifier and date-like bytes |
| `07 05` | `07 05 00 00 00 00 00 00 01 01 e8 03 00 24 00 26 …` | `01 01`, `0x03e8` (1000) at bytes 10-11, then a 20-byte block |
| `07 11` | `07 11 … 03` | brightness level 3 |
| `07 1e` | `07 1e … 15 02 02` | config generation |

## Memory read [verified]

Reads are locked until the firmware receives `07 25 00 00 52 49 18 22 01`
(the four bytes spell `RIB`). Without it a `0x02` request returns zeros; with
it the same request returns data. Unlocking changes nothing observable on the
mouse.

```
07 02 00 <addr_hi> <addr_lo> <words>     read `words` little-endian 16-bit words
```

The reply echoes bytes 2-4 and carries data from byte 8, at most 56 bytes
(28 words) per request. Address space mirrors every `0x4000`.

Dumped regions (64 KB read, 2026-12-02):

| Range | Content |
| --- | --- |
| `0x0000`-`0x1fff` | firmware image (magic `2dd2 2f00 3717 8000` at 0) |
| `0x0100` | a configuration block headed `a4a4 0015 ffff 9368` |
| `0x2400` | `18 22 52 49 42 00 4f 00 00 …` - `RIB` marker |
| `0x2600` | button block headed `a4a4 ffff …` followed by key pairs |
| `0x2700` | device configuration (`0438`, `0015`, `a4a4`, twenty `…` words) |
| `0x3e00` | repeated `a4a4 03e8 0000 0000 8003 …` records |

The button block is a list of press/release pairs (`21 xx` key press,
`20 xx` key release, `24 0x` mouse button). No CPI preset table was found in
the dump; the sensitivity values live in the live status report instead.

Block checksum (shared with the older Bloody lines) **[assumed]**:

- word 2 = sum of words 4..127 modulo 2^16;
- word 3 = sum of `index * word` for words 4..127, modulo 2^16.

`a4techBlockChecksums()` implements this and is covered by a unit test, but the
R36 Ultra does not expose a block read for a live profile, so a write of a
modified block was not attempted on this unit.

## Active sensitivity [verified]

```
07 09 00 00 00 00 00 00 01      switch status reporting on
07 06                            ask for one status report
07 09                            switch reporting off
```

The answer arrives as an **input report**, not as a feature reply:

```
07 01 07 01 02 00 40 00 <B8> <B9> <B10> <B11> <B12> <B13> 00 00 …
```

| Byte | Meaning |
| --- | --- |
| 2 | flags, unrelated to any setting |
| 8 | number of presets minus one (4 presets -> `04`) |
| 9 | active level, **1-based** (levels 1..4 on this unit) |
| 10, 11 | X and Y scale, `40` for a linked preset |
| 12 | CPI code |
| 13 | polling-rate code |

Measured status frames:

```
07 01 07 01 02 00 40 00 04 04 40 40 48 11     level 4, 3200 CPI preset, 2000 Hz
07 01 07 01 02 00 40 00 04 04 40 40 48 01     level 4, 3200 CPI preset, 1000 Hz
07 01 07 01 02 00 40 00 04 01 40 40 48 01     level 1, 1000 Hz
```

## Live sensitivity write [verified]

```
07 0d 00 00 00 00 00 00 <count-1> <level-1> <x> <y> <code> <rate>
```

- `<level-1>` is **zero-based**: a request carrying `04` selected the fifth
  level. The status report shows that level as 1-based, so the driver converts
  with `a4techRequestLevel()`.
- `<code>` follows the WorkShop linked encoder
  `code = floor((CPI + 22) / 44) - 1`, with both scales `0x40`:
  800 -> `0x11`, 1000 -> `0x16`, 1200 -> `0x1a`, 3200 -> `0x48`.
- `<rate>`: `01` = 1000 Hz, `11` = 2000 Hz. Writing any of the 125/250/500 Hz
  codes (`08`/`04`/`02`) leaves the mouse on its current rate.

Verified round trip on this unit:

```
07 0d … 04 00 40 40 16 11   -> status byte 12 = 16, byte 13 = 11
07 0d … 04 04 40 40 48 11   -> status byte 12 = 48, byte 13 = 11
07 0d … 04 04 40 40 48 02   -> status byte 13 = 02   (rate change, same preset)
07 0d … 04 04 40 40 48 01   -> status byte 13 = 01   (rate change, same preset)
```

The write is volatile: it applies immediately and is not stored in a preset
table the dump can see. The factory preset table this unit starts from is
`04 04 40 40 48 11` (level 4, 3200 CPI, 2000 Hz).

## What is not implemented

- **Battery**: a sweep of opcodes `00`-`2f` returns empty replies on this
  firmware and the memory dump holds no battery record. RE `0xff32:04ec`
  replies with zeros to the same sweep, so the battery command for this
  generation is still unknown. Do not guess one.
- **RGB**: the OpenRGB Bloody controller (`07 03 06 01`, `07 03 06 02`) is the
  only published lighting path. Not sent to this unit yet, because no effect
  byte has been confirmed.
- **Separate X and Y CPI**: the linked encoding repeats one code; the
  scaled-axis encoding needs a sensor table by resolution code, which the
  WorkShop binary holds and this unit's dump does not.
- **Onboard preset table edits**: the R36 Ultra answered no block read for a
  CPI profile, so only the live selection is written.

## Battery: what was tried and why there is no percentage

This firmware reports no battery level to a host. Three independent approaches
were tried on the unit; none produced a value, so the driver reports `null`
instead of a guess.

**Opcode sweep.** Every command from `00` to `2f` was sent with and without the
`0x25` memory unlock. Only the identification commands answer; the rest return
empty frames.

**Memory dump.** The configuration area was read back in full (see below) and
holds no battery or power record.

**Vendor API.** The module M-Esport installs for this model
(`module\R36Ultra\ESAPI.dll`) exports `GetBatteryValue`. Disassembled at RVA
`0x3230`, it builds the frame `00 00 00 00 8b 00 00 00 00 00 74`, calls the
module's `SendData`, expects the reply to echo `0x8b` and returns the high byte
of the answer. That frame was sent to the receiver byte for byte: the feature
report accepts it and returns nothing. The module's own entry points were then
called from a 32-bit host (the DLL is `0x014c`), with the interface defaults
read from its `.data` section (`usage page 0xFF02`, usage `6`): `ES_EnumDev`
returns `0`, because `ES_EnumDev` filters devices by exactly that
`ff02:0006` collection and this receiver exposes only `ff32:0438`. The vendor
battery command belongs to the Pro/Duo firmware family, not to this one.

**Candidate bytes.** The device block `07 05` was sampled before charging,
while charging and after unplugging. Byte 30 stayed `0x5a` (90) in all three
states. Bytes 44-45 moved once (`ff 02` → `fc ff` → `00 00`) and were then
stable at `00 00` across 20 reads, which rules out a percentage and a plain
cable flag.

The mouse measures its own cell internally; that is what makes the underside
LED blink at a low charge. It does not expose the measurement.

## Firmware: dump, update and the streaming mode

The configuration area was dumped twice: before and after the vendor utility
offered a firmware update. Both dumps are 15568 bytes with SHA-256
`79caad1125344925dfc11e487cc1d3d7bac766b7758456a4369b0919d0e2d1c3`, so the
update did not change anything the host can see, and `07 1f` still reports
family `0x0438` and firmware `0x15`. The dump is not the controller firmware
itself: `0x02` reads a configuration window, `0x1e00`-`0x23ff` answers with
zeros, and `0x4000` mirrors `0x0000`.

After the vendor utility had run, or after a session with the mouse on the USB
cable, the `07 01` input report stopped carrying settings and streamed
unrelated bytes instead (`84 2f 00 0d 0c ..`), while `07 1f` and `07 05` kept
answering. One sensitivity write that repeated the known values returned the
report to `04 04 40 40 48 11`. The driver now retries once through that
recovery and never invents a level or a rate while doing it.

## Evidence sources

- Prior art: [sprinterz5/bloody-w95-linux](https://github.com/sprinterz5/bloody-w95-linux)
  (W95 Max, `0xff33`, report 7 at 64 bytes), [jmcjm/Bloodless](https://github.com/jmcjm/Bloodless)
  (V7/V8M and A70, `0xff30`, 72 bytes), [tirlarim/open-blood](https://github.com/tirlarim/open-blood)
  (A70, `ff32:04ec`, WorkShop encoder notes).
- OpenRGB Bloody controller: the `07 03 06` lighting frames.
- Vendor software for this model: Bloody Wireless M-Esport
  `Bloody_Wireless_M-Esport_20260908-1.exe` (21.6 MB, SHA-256
  `6B4BE9402CC5C7C99C5C5DCA6B97CA7BFCD69B41010282DFC1A7BB0CD3ED14CF`),
  from the R36 Ultra page at bloody.com.
