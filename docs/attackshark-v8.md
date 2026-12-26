# Attack Shark V8

The V8 (PAW3950MAX, 42,000 DPI) uses the shared CompX report-8 transport at VID
`0x3554`, through `AttackSharkCompxHidClient`. Its product ids match the RS3
Ultra, V2 Air and Scyrox V8S:

| Connection | VID:PID | HID product name |
| --- | --- | --- |
| Wired | `3554:f515` | `V8` |
| 2.4 GHz receiver | `3554:f517` | `ATTACK SHARK Mouse` |

Both expose the config collection at usage page `0xff02`, usage `0x02`, report 8.

## Read from hardware

Read-only requests (`0x01`, `0x12`, `0x08`) over WebHID on the cable returned:

- Handshake: `CID = 0x7c`, `MID = 0x05`, `type = 0x03` (wired 8,000 Hz); the
  receiver answers the same with `type = 0x05`
- Version: `03 03`
- Polling rate byte: `0x01` (1,000 Hz); six DPI stages; active stage 0
- DPI stages at flash 12, in four-byte sealed fields:

| Bytes | DPI |
| --- | --- |
| `1f 1f 00 17` | 1,600 |
| `2f 2f 00 f7` | 2,400 |
| `3f 3f 00 d7` | 3,200 |
| `6f 6f 00 77` | 5,600 |
| `9f 9f 00 17` | 8,000 |
| `a3 a3 55 ba` | 42,000 |

- Flash 6912 to 6971: erased (`0xff`)
- Sleep at flash 173 holds 6 while flash 183 holds 3, so they are not mirrored

The Scyrox V8S entry reads six-byte 3955 records at flash 6912, which is why
OpenMouse failed with "The mouse returned a corrupt DPI stage from address 6912."

The last stage sets bits 0 and 4 of the flags byte, which double the value. The
plain legacy decoder would report 21,000. The `legacy-doubled` layout covers it.

## Tested in OpenMouse

Each write was confirmed in Attack Shark's own software afterwards:

- 2.4 GHz receiver: the mouse is identified as a V8 and its stages are read, so
  it reports MID `0x05` there too. Polling rate and the sixth DPI stage (42,000
  to 21,000) were written.
- 2.4 GHz receiver at 1,000 Hz: the 20K scan rate (flash 225), the LP/HP sensor
  mode (flash 185) and the angle (flash 189, -30 to 30 degrees) were written.
  These are the V2 Air's fields. Attack Shark's software does not tie the 20K
  scan rate to another setting.
- 2.4 GHz receiver: Motion Sync, angle snapping, ripple control, Competitive
  Mode, sleep, debounce, a DPI stage color and a side button were written.
- Sensor mode switches to Corded by itself on the cable and at 2,000 Hz.
- Cable: the sixth DPI stage was written to 42,000 and to 30,100, the first value
  stored with the doubling bits.

The hardware test passes on the receiver at 1,000 Hz: 998 Hz average over 1,078
samples, and the DPI (1,600 to 800) and polling rate (1,000 to 2,000 Hz) round
trips read back and restore. Battery read 100% there, and 95% charging on the
cable.

A receiver whose mouse is not identified follows the V8S profile, so DPI, sleep,
lift-off and factory reset writes are refused. That covers a mouse that has not
answered the handshake and one whose CID/MID is not listed. An empty reply (CID 0,
MID 0), which other CompX receivers can give without an awake mouse, counts as no
answer and is asked again; it has not been seen on a V8.

## Not verified

- Lift-off height and factory reset are not offered, because they have not been
  checked on a V8.
