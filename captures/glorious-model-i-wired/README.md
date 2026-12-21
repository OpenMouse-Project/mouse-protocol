# Glorious Model I, wired (22d4:1503)

Owner captures from a physical Model I on Linux, read and written through
`hidraw` (`HIDIOCSFEATURE` / `HIDIOCGFEATURE`) on the configuration interface
(interface 1, usage page `0xff01`, usage `0x02`). The descriptor declares
feature report `0xA1` with 63 payload bytes and feature report `0xA0` with
1040 payload bytes; every answer carries `0xA0` at [0], whichever report was
read.

`profile-reports.hex` holds whole frames, trailing zeros dropped:

| Label | What it is |
| --- | --- |
| `active-profile` | Answer to `A1 0B 03` (active profile query); byte [16] is profile 1. |
| `dpi-before` | Profile 1 (`A1 0B 07`, profile at [5]) before a combined performance write. |
| `dpi-command` | The `A0 0D 1F` combined write that was sent. Its colour records were sliced from the stored profile instead of being rebuilt, so their `01 <stage>` markers are wrong; the firmware stored the first three bytes of each record as that stage's colour. |
| `dpi-after` | Profile 1 read back after `dpi-command`. Only the packed stage colours (48-65) changed. |
| `dpi-after-debounce-4` | The same write repeated with debounce 4 ms: byte [18] became 4 and so did byte [69]. |
| `lighting-before` | Profile 1 before a lighting write. |
| `lighting-after` | Profile 1 after `A1 0C` with single colour `#ff0000`, brightness 100, speed 60, sleep 255, colour count 0: the block at 147-191 changed and nothing else did. |

Command encoders were also compared byte for byte with the exported functions
of Glorious CORE's `model_i_dll.dll` (SHA-256
`1f30b8e7c5cc249d7a77b8082d1cde9ed2da3c84402fbbbd44bcb40589c9562d`),
executed offline in an x86-64 emulator with every import trapped. The DLL is
not included here.

The reports hold no serial number, name or other identifier. Bytes 81-143
are the unit's normal-layer button assignments, seven bytes per button.
