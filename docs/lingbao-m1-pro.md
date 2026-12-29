# Lingbao M1 Pro

The Lingbao M1 Pro (`LB-M1Pro`, sensor PAW3325) uses the vendor's `CDevSprime`
protocol. The codec is `@openmouse/protocol/gearhub/sprime`, the driver is
`src/drivers/gearhub/sprime-hid.ts`.

| Connection | USB ID | Control collection | Reports |
| --- | --- | --- | --- |
| USB cable | `088D:052E` | `FF00:0001` | Feature report `0x0F`, 33 bytes including the id |
| 2.4 GHz receiver | `088D:052F` | `FF00:0001` | Feature report `0x0F`, 33 bytes including the id |

## Evidence

The packet layouts come from the vendor's configuration file (`MS.ini`) and
`CBMouse.exe`. The author of the driver used these commands on a real mouse with
firmware `0x0106`, by cable and through the receiver:

| Command | Purpose |
| --- | --- |
| `0x30` | Device info |
| `0x05`, `0x06` | DPI stages with the active stage, stage colors |
| `0x07` | Polling rate: 125, 250, 500 or 1000 Hz |
| `0x04`, then `0x01` | One button, then the whole button table |
| `0x0E` | Macros |

## Device info

Offsets are in the payload, which starts at byte 7 of the 33-byte reply:

| Bytes | Meaning |
| --- | --- |
| 0-3 | `M536` |
| 4-5 | Firmware version, high byte first |
| 8 | Sensor code |
| 9 | Active DPI stage in the high nibble, counted from 1 |
| 10 | Polling rate code |
| 11 | Battery percent |
| 12 | Charging |
| 14 | Mouse online |

A mouse that does not answer with `M536` is refused. The driver reads the device
info before every change, so nothing is written to an unknown or sleeping mouse.

## Settings that cannot be read

The device info is the only known read. The mouse does not report its DPI
values, stage colors, buttons or macros, so the driver keeps the last values it
wrote and shows the vendor's defaults until then. The status says so with
`valuesVerified: false` and a note.

- The values are stored under the serial number if the host exposes one, and
  otherwise under the vendor id and the wired product id. Two identical mice
  without a serial number share them.
- The cable and the receiver also share them. The vendor's configuration lists
  both as one mouse. That both reach the same stored settings was not checked on
  hardware.
- Every DPI change sends the whole stage table, and every button change sends
  `SET_KEY` and the whole button table. The first change therefore replaces the
  stages or buttons that another tool stored on the mouse. It is unknown whether
  `SET_KEY` works without the table.

## Confirming a change

It is unknown whether a reply repeats the command and sequence number, so status
byte 0 alone does not prove that a change arrived. After a DPI or polling rate
change the driver reads the device info again and fails if the active stage or
the rate is different. DPI values, colors, buttons and macros have no such check.

## Not offered

Debounce (`0x0A`), lift-off (`0x09`), sleep (`0x0B`), ripple control (`0x10`),
angle snapping (`0x11`), motion sync (`0x12`) and factory reset (`0x0F`) have
packet builders taken from the vendor's software. They were not tested on a
mouse and cannot be read back, so the driver has no setters for them and leaves
them out of the status.
