# ROCCAT Kone XP testing

How the Kone XP codec (`src/roccat/kone-xp.ts`) and driver
(`src/drivers/roccat/kone-xp-hid.ts`) were put together and what was checked
on hardware. The capture is in `captures/roccat-kone-xp/`.

The driver reads the name, firmware, active profile, DPI stages, polling rate
and button map. It writes the DPI stages, the polling rate and one button at
a time on the active profile. All three writes were tested on hardware.
Profile switching (report 0x05) is not written.

## Device

One ROCCAT Kone XP, wired (`1e7d:2c8b`), firmware 1.09, on Ubuntu 26.10
(kernel 7.3, `hid-generic`). The Kone XP Air (2cb2/2cb6) is a different
product and is not claimed.

## Transport

Four HID interfaces. Interface 3 is the configuration channel: vendor usage
page `0xFF01`, usage `0x0001`, feature reports only. Interface 1
(`0xFF00:0x0001`, 64-byte reports) looks like the Kone Pro Air's channel, but
the Air client is gated by product id and does not claim it.

| id | total bytes (incl. id) | use |
|-|-|-|
| `0x04` | 4 | SET: select `<profile> <request> 00` (`80` settings, `90` buttons); GET: ack, status in byte 1 |
| `0x05` | 4 | active profile `05 04 <profile> <xx>` |
| `0x06` | 174 | settings of the selected profile |
| `0x07` | 125 | button map of the selected profile |
| `0x09` | 9 | firmware, byte 2 = 109 means 1.09. **SET is a factory reset.** |

0x06 and 0x07 carry the length in byte 1, the profile in byte 2 and a
checksum in the last two bytes: the 16-bit sum of every other byte, report id
included, little-endian. A record whose length, profile or checksum does not
match is never decoded.

Every SET is followed by GET 0x04 every 150 ms until byte 1 is `01` (ok), at
most 20 polls. `02` is an error; `03` (busy) and any other value are polled
again. The ack does not echo the request bytes.

## Host quirks

Chrome returns feature reads with the report id as byte 0. OpenMouse Desktop
strips it. `roccatKoneXpNormaliseFeature` accepts both.

Chrome on Linux (Chrome 158) returns every feature read as 1043 bytes, sized
for the largest report (0x08). The real report sits at the start, followed by
stale buffer content. Byte 1 of the length-carrying reports (0x05, 0x06, 0x07,
0x09) reads `0x13`, the low byte of 1043. The driver cuts such reads to the
report's own length and sets byte 1 back to that length, which is what the
stored checksum covers; the 0x04 status byte is kept. Raw reads:
`captures/roccat-kone-xp/chrome-oversized-reads-2026-12-05.json`.

## Writes

Every setter runs one transaction on the active profile (after konexp's
write path):

1. GET 0x05, select, GET the record (header and checksum checked). The fresh
   record replaces the cache at once; a cached block of another profile (the
   mouse switched profiles since it was read) is dropped. If GET 0x05 fails,
   no record SET is sent and both caches are dropped; if the record read fails,
   no record SET is sent and that record's cache is dropped.
2. Validate the arguments, then patch a copy that changes only the bytes the
   setter owns and recomputes the checksum. An unchanged record is not sent.
3. SET with the bytes after the id (173 for 0x06, 124 for 0x07), then the ack
   poll.
4. Select and GET again; the record must match byte for byte. On a mismatch,
   or when that read fails, the record from step 1 is written back, read again and compared, and the
   call fails. The driver's cache only ever holds a verified record.

If the SET or its acknowledgement fails in any way (the SET call itself,
status `02`, busy until the poll gives up, or a failed GET 0x04), the call
fails with "stored on the mouse is unknown" and the cache of that record is
dropped: whether `02` means nothing was stored has not been tested on
hardware. After a mismatch or a failed read-back the rollback is checked the same way: if its SET is
not confirmed, or the block cannot be read again, the record is reported
unknown; if it reads back different from the previous block, the call says so
and the cache is dropped; only a rollback that reads back unchanged keeps (and
refreshes) the cache.

`close()` stops in-flight work before its next report: no select, SET or
rollback is sent for it, no cache is updated, and a read it overtook rejects
instead of returning an old status. A write that `close()` interrupts fails with
"the device was closed before the request finished" instead of the messages
above, and the cache stays empty.

No reload or profile re-activation is needed after a write; konexp sends none
either.

### DPI stages (0x06)

Byte 0x05 is the stage enable mask, 0x06 the active stage, 0x07 five X words
and 0x11 five Y words (DPI / 50). Values are 50..19000 in steps of 50. Swarm
writes X only, so stored Y values can be stale (factory Y 400/800/1200/...).
A stage whose X changes gets the same Y, as konexp does; the Y words of the
other stages are kept, because whether the firmware applies Y on its own is
not established. A request that changes nothing in the mask, the active stage
or X sends no write, so Y is never rewritten on its own.

Stage positions follow OpenMouse's stage editor: `dpiStages` lists the
enabled slots in slot order. The count control adds the next disabled slots
after the last enabled one (keeping their stored DPI; an unset slot takes the
last enabled value) or drops slots from the end. A mask whose only free slots
lie before an enabled slot cannot grow and is refused.

`getDpiOptions()` returns 50..19000 in steps of 50, because OpenMouse drops a
stage value that is not in that list before any I/O.

Known limit: the OpenMouse editor pads rows beyond the enabled count with the
last enabled value and writes that value into a slot it enables, so a stored
value in a disabled slot is not shown and is overwritten when the slot is
switched on from the app. Showing it would need a new MouseStatus field and
an openmouse change.

### Polling rate (0x06 offset 0x1d)

konexp maps codes 0/1/2/3 to 125/250/500/1000 Hz and rated the table
"probable". Measured with a hidraw script (each code written to the active
profile through the path above, then the boot-mouse input reports timed for
5 s while the mouse moved):

| code | median interval | rate | intervals |
|-|-|-|-|
| 3 | 1.000 ms | 1000 Hz | 4854 |
| 2 | 2.000 ms | 500 Hz | 2498 |
| 1 | 4.000 ms | 250 Hz | 1219 |
| 0 | 8.000 ms | 125 Hz | 591 |

The table matches konexp, and a new rate applies at once. The Kone Pro Air
uses the reverse order, so the two tables stay separate. `setPollingRate`
accepts exactly these four rates and refuses others before any I/O.

### Buttons (0x07)

`07 7d <profile>`, then 30 entries of 4 bytes `[b0, b1, b2, typ]` from byte 3,
then the checksum at 0x7b. Indexes 0 to 14 are the normal layer, 15 to 29 the
Easy-Shift layer in the same order. Action codes (typ and b2) follow konexp
`docs/PROTOCOL.md` and `konexp/functions.py`: mouse actions `01`, DPI `02`,
profile `08`, Easy-Shift `0a`, disabled all zero. Entries the codec cannot
name (macros, keys) show as `Custom (..)` and are written back unchanged.

`setButtonMapping(button, action)` changes one normal-layer entry, with two
rules:

- Left stays "Left click". The driver refuses anything else and reports Left
  in `fixedButtons`, so the OpenMouse card greys it out.
- Setting Behind Wheel to Disabled also clears Easy-Shift slot 29 while it is
  still Profile Cycle, so holding Easy-Shift does not keep cycling profiles.
  Any other assignment leaves slot 29 alone.

## Hardware test log (5 Dec 2026)

- **Reads.** `konexp dump` and a select+GET script: every 0x06 and 0x07 block
  of all five profiles has a valid header and checksum, and the decoded
  values match konexp's own `status` output. The built client, run through a
  hidraw shim that only allowed SET 0x04, reported firmware 1.09, profile 2,
  1800 DPI and 1000 Hz, with the report id kept and stripped.
- **DPI (19:39, OpenMouse web app in Chrome).** Stage count 1 to 3: one SET
  06, mask `01` to `07`, ack `03` then `01`, read-back identical. The value
  edits of that session were dropped by OpenMouse before any I/O (empty
  `getDpiOptions()`, since fixed). A physical button then toggled 400/1800:
  that is the behind-wheel Profile Cycle switching between profile 1 (400)
  and profile 2 (1800), not the DPI table.
- **Buttons (21:53).** A backup of 0x05/0x06/0x07 for all profiles was read
  first; 0x07 matched the morning capture byte for byte. Three remaps on
  profile 2, each one SET 07 that changed only its entry and the checksum,
  ack `03` then `01`, read-back identical, and the buttons acted as set:

  | button | index | before | after |
  |-|-|-|-|
  | Behind Wheel | 14 | `00 00 01 08` Profile Cycle | `00 00 01 02` DPI Cycle |
  | Rear Side | 8 | `00 00 00 00` Disabled | `00 00 08 01` Tilt right |
  | Front Side | 7 | `00 00 01 02` DPI Cycle | `00 00 07 01` Tilt left |

- **Polling (22:30, script; 22:03, web app).** The measurement above, then
  seven moves of the OpenMouse rate slider (500, 1000, 250, 125, 1000, 125,
  1000 Hz): each one SET 06 changing only 0x1d and the checksum, read-back
  identical. Two DPI value edits right after (stage 1 to 2000, stage 2 to
  1400) went through the same way.

## Open

- **Profile switch.** konexp sends `SET 05 04 <profile> 05`; not built or
  tested. `0x05` byte 3 read `02` on this unit, where konexp documents `05`.
- **Y stages** are decoded (0 = unset) but not reported;
  `supportsSeparateDpiAxes` is false.
- Events from the mouse (profile and DPI button presses on interface 1) are
  not handled, so the status refreshes on the next read only.

## Evidence

- [konexp](https://github.com/cakebomb999/konexp) by cakebomb999,
  GPL-3.0-or-later, v0.2.0 (e95fbc4): `docs/PROTOCOL.md`, `konexp/device.py`,
  `konexp/reports.py`, `konexp/functions.py`. The report layout, the
  select/ack sequence, the checksum, the button action codes, the polling
  table and the read, write, read-back and restore pattern come from there;
  the TypeScript here is written fresh, not translated. The factory
  settings vector in `src/roccat/kone-xp.test.ts` is `SETTINGS_P0_HEX` from
  `konexp/defaults.py`.
- [OpenRGB](https://gitlab.com/CalcProgrammer1/OpenRGB)
  `Controllers/RoccatController/RoccatKoneXPController` by Mola19,
  GPL-2.0-or-later: documents the same 0x06 layout, select/ack and checksum
  (it round-trips DPI and polling unchanged and has no button map). Used as a
  cross-check only; no code was taken.
- `captures/roccat-kone-xp/kone-xp-fw109-2026-12-05.json` (this unit).
