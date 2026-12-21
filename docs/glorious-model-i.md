# Glorious Model I (original, wired)

USB `22d4:1503`. Codec: `@openmouse/protocol/glorious-model-i`. Driver:
`GloriousModelIHidClient` (`src/drivers/glorious/model-i-hid.ts`).

The Model I was previously listed in the classic Glorious product table. Its
configuration collection declares a 63-byte report, so the classic driver
connected but refused every write. It does not use the classic protocol.

## Transport

Interface 1, usage page `0xff01`, usage `0x02`, two numbered feature reports
(lengths include the report id):

| Report | Length | Use |
| --- | --- | --- |
| `0xA1` | 64 | Commands and short answers |
| `0xA0` | 1041 | Profile answers; the combined performance write |

Every write is followed by GET_REPORT for its answer. Byte [1] of an answer is
the status: 1 done, 3 or 4 busy (read the answer again, do not resend). The
firmware puts `0xA0` at [0] of every answer.

## Commands used

| Command | Bytes | Notes |
| --- | --- | --- |
| Active profile | `A1 0B 03` | Answer byte [16] is 1-3. |
| Read profile | `A1 0B 07`, profile at [5] | 1041-byte answer, see the layout below. |
| Select profile | `A1 0B 04`, profile at [5] | Confirmed with a fresh active-profile read. |
| Performance | `A0 0D 1F`, profile at [5] | Polling, debounce, angle, LOD, stage count, active stage and six X/Y pairs at 16-45; six `RGB 01 <stage>` colour records at 50. |
| Lighting | `A1 0C`, profile at [5] | Effect at 16, 13 RGB slots at 17-55, brightness 56, speed 58, sleep 59, colour count 60. |

Glorious CORE's Model I handler sends polling rate, debounce, lift-off distance
and the DPI table together through the performance command, and it never
offers angle snapping. The vendor DLL also exports one-setting commands
(`A1 0D 01` to `04`). A physical Model I acknowledges them but leaves its stored
profile unchanged, so the codec does not offer them.

## Stored profile (answer to `A1 0B 07`)

| Offset | Content |
| --- | --- |
| 16 | Profile number |
| 17 | Polling interval: 8, 4, 2, 1 for 125, 250, 500, 1000 Hz |
| 18 | Debounce, even 0-16 ms |
| 19 | Angle snapping, 0/1 |
| 20 | Lift-off distance, mm - 1 |
| 21 | Enabled stage count, 1-6 |
| 22 | Active stage, one-based; 0 means not reported |
| 23-46 | Six little-endian X/Y DPI pairs |
| 48-65 | Six packed RGB stage colours |
| 69 | Set to the debounce value by some performance writes; meaning unknown |
| 81-143 | Normal-layer buttons, seven bytes each (not edited by this driver) |
| 147-191 | Lighting: effect, 13 RGB slots, brightness, reserved, speed, sleep, colour count |

The read answers with the profile the mouse is running. With profile 1 active,
requests for profiles 2 and 3 returned profile 1's bytes, including 1 at [16].
The driver therefore only reads and edits the active profile.

## Behaviour observed on hardware

All of the following was observed on one unit through Linux hidraw, December
2026, with every profile backed up beforehand and compared byte for byte
afterwards.

- Polling rate, debounce, lift-off distance, stage DPI, active stage, stage
  colour, stage count, lighting (single colour, breathing, wave) and profile
  selection were each written, read back and restored.
- About one performance write in thirty (4 of 120 in a dedicated run) is
  acknowledged with status 1, but afterwards every profile read answers with
  an empty settings block: the profile number, buttons and lighting are
  present, bytes 17-80 are zero. Re-reading, querying the active profile,
  reading another profile and waiting three seconds did not end it. Sending
  the same write again did, every time. The driver re-reads once and then
  resends, up to three sends in all. In 80 driver writes, 3 needed one resend
  and none failed.
- Once, a lighting write sent 2.5 s after another one was answered with
  status `0x07` and not stored. The driver sends such a write again when the
  profile shows it unchanged.

Every write sets absolute values, so sending one again cannot compound.

## Not covered

Button assignments, macros, the alternate (Layer Shift) layer, the LED sleep
timer, the remaining lighting effects (Seamless breathing, Breathing RGB,
Tail, Rave) and firmware updates. Separate X/Y DPI is preserved on read, but a
stage edited here gets the same value on both axes.
