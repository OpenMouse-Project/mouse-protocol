# HECATE G3M Pro

The Edifier HECATE G3M Pro (EDF702003) presents two USB identities. USB
interface 1 on each exposes the `ff1c:0092` vendor collection, with input and
output report 4 (63 payload bytes each).

| Connection | VID:PID | USB device release |
| --- | --- | --- |
| 2.4 GHz receiver | `320f:706e` | `0x0100` |
| USB-C cable | `320f:706b` | `0x0103` |

## Settings

OpenMouse exposes the active DPI, values and indicator colors for enabled DPI
stages, active stage selection, polling rate, battery status, debounce,
lift-off distance, angle snapping and ripple control. Polling choices on this
model are 125, 250, 500 and 1,000 Hz. The values reported through this protocol
are configuration read-backs.

DPI stage controls address enabled slots. The driver preserves disabled slots
and their settings when editing the profile. Button mapping and macros need
separate verified command sequences. For configuration, use USB-C or the
2.4 GHz receiver. The public macOS reference reports Bluetooth connection
and battery status, with settings control over the receiver.

## Transport and transactions

The [MIT-licensed macOS controller](https://github.com/BoBppy/g3mpro-macos) and
its [HID implementation](https://github.com/BoBppy/g3mpro-macos/blob/main/Sources/CHIDBridge/CHIDBridge.c)
provided the starting command layout. The [Windows controller's notes](https://github.com/BlueEve04/G3M-PRO-Controller)
describe the advanced settings. The [driver fixture](../src/drivers/hecate/g3m-pro-hid.test.ts)
uses report data observed on Linux.

The USB report ID precedes a little-endian 16-bit sum of request bytes 3–63.
The command, length, offset (little-endian), and status occupy bytes 3–7.
Data begins at byte 8. WebHID and OpenMouse Bridge carry the report ID
separately. Read replies on this unit echo the original request checksum.
A write reply is an acknowledgement, so a separate profile read confirms
the result.

The receiver checks whether the mouse is online (`aa`) before starting a
configuration session. The cable rejects that command and starts directly
with `01`. The client reads the 34-byte device header (`03`) and the selected
84-byte profile (`05`), then ends the session (`02`). The header reports the
chunk size (24 on this unit). A one-byte profile read at offset zero gives
the selected index, whose data starts at `86 × index`.

The tested sensor reports ID 13205. DPI is the header's DPI base plus the
stage's encoded value multiplied by the header's DPI step. Profile bytes 11
and 12 carry the polling rate code and current physical stage index. The
battery query is `1a` with length 6.

Every settings change reads the selected profile afresh and sends a modified
copy in chunks with `06`. Polling (`29`) and stage selection (`28`) apply their
runtime value before the profile write. The session ends with `02` after the
observed 10 ms delay. A fresh session checks the active profile index and
compares its bytes with the requested copy before the driver reports success.

## Hardware verification

On Linux through both USB-C and the 2.4 GHz receiver, each DPI, polling,
active stage, indicator color, debounce, lift-off, angle snapping and ripple
control trial changed only the intended profile bytes. The original profile
was restored after each trial. The battery query reported a percentage on
both connections and detected charging over the cable.

Firefox with OpenMouse Bridge 1.0.4 read, changed and restored DPI, polling
rate and the active stage through the OpenMouse controls on both connections.
