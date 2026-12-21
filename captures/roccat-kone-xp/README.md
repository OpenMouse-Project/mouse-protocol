# ROCCAT Kone XP fixtures

Hardware reference material for `src/roccat/kone-xp.ts` and
`src/drivers/roccat/kone-xp-hid.ts`. Captured on ROCCAT Kone XP
(USB `1e7d:2c8b`, wired, firmware 1.09) on Ubuntu 26.10, 2026-12-05.

| File | What it is |
|-|-|
| `kone-xp-fw109-2026-12-05.json` | The report descriptors of the four interfaces, and the raw HIDIOCGFEATURE buffers (report id as byte 0) of `0x05`, `0x06` and `0x07` for all five profiles, `0x09`, `0x0f` and `0x11`. Also the `0x04` acks seen after each select. |

How it was taken: `python3 -m konexp dump` from
[konexp](https://github.com/cakebomb999/konexp) by cakebomb999, 0.2.0 (GPL-3.0-or-later), plus a
script that only sends `SET 04 <profile> <0x80|0x90> 00` selects and GETs. No
settings were written, and the active profile was selected again at the end.

Profiles 4 and 5 (`p3`, `p4`, 0-based) are empty slots. The device has no serial number
(`HID_UNIQ` is empty), and the host's USB topology path was removed.

`chrome-oversized-reads-2026-12-05.json` holds the first 0x09 and 0x05 reads
from the OpenMouse web app diagnostics log in Google Chrome on Linux (1043-byte
buffers, logged prefix only). The driver tests use it as a regression fixture.
