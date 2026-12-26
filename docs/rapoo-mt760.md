# Rapoo MT760

The MT760 uses the VT9 Pro's `0xBA` channel (see
[rapoo-vt9-pro-testing.md](rapoo-vt9-pro-testing.md)) with a different register
map, DPI unit and answer length.

| Connection | ID | Connection byte | Support |
| --- | --- | --- | --- |
| 2.4 GHz receiver | `24ae:1870` | `a5` | Battery, DPI stages, polling rate; all but the battery can be changed |
| Cable | `24ae:4500` | `ff` | Same values, read-only |

Both connections were tested on a physical MT760 with this driver, OpenMouse
Bridge and the OpenMouse panel on macOS.

## Transport

Both connections expose the `ff00:000e` collection with a 31-byte input and
output report `ba`. Requests are the VT9 Pro's: connection byte, `a4` read,
`a5` write or `aa` battery, length, 32-bit little-endian address, data.

The answer only comes back through `GET_REPORT(Input)`, which WebHID does not
have. Settings therefore need OpenMouse Bridge, in a version that keeps the
first byte of Rapoo answers: the mouse does not repeat the report id, so that
byte is already the status.

| Answer | Bytes |
| --- | --- |
| Busy | `02` |
| Write accepted | `01` |
| Battery at 59% | `01 01 3b` |
| Block | `01`, three bytes, then the data |

Linux and macOS return these real lengths, down to a single byte.

Three things to handle:

- **There is one answer per command, and reading takes it.** Read before it is
  ready, the mouse says busy and the answer is lost. Read again after it, the
  request fails (a USB stall on macOS). So the driver does not poll like the
  VT9 Pro's: it sends, waits, reads once, and repeats the whole command if that
  was a busy. An awake mouse had its answer ready within 10-20 ms and kept it
  for at least 450 ms. The driver waits 100 ms, then 450 ms on the retries.
- **An answer does not name its address.** The driver reads 24 bytes at `0x630`
  and 24 at `0x638`. They share 16 bytes, and a pair that disagrees is dropped
  and read again. An answer can come late: one battery answer in the captures
  was returned to a later query.
- **A block can hold the last battery answer** in bytes 1 and 2
  (`01 01 58 00 …`). A battery answer only counts if nothing follows it.

## Registers

| Address | Value | Driver |
| --- | --- | --- |
| `0x630` | Polling code on the cable | Read, preserved |
| `0x631` | Polling code on the receiver | Read, written |
| `0x632`-`0x633` | Unknown, `ff ff` | Preserved |
| `0x638`-`0x645` | Seven little-endian u16 DPI values, in units of 50 | Read, written |
| `0x646` | Number of enabled stages, minus one | Read, written |
| `0x647` | Zero | Preserved |
| `0x648` | Active stage, zero-based | Read, written |
| `0x649`-`0x64b` | Unknown, `00 02 03` | Preserved |

Polling codes are `08`, `04`, `02` and `01` for 125, 250, 500 and 1000 Hz. DPI
goes from 50 to 4000 in steps of 50.

A DPI or stage count change writes the 16 bytes at `0x638`, a polling change the
4 bytes at `0x630` and an active stage change the 4 bytes at `0x648`, the same
blocks as in the captures. Before the stage in use is switched off, the last
stage that stays on is made active. Every other byte is sent back as it
was just read. Each write is sent once and counts only when both blocks read
back as expected.

## Without Bridge

The driver sends nothing. It listens for report `bb`, which the mouse sends by
itself: `b0 01`, the DPI as a little-endian u16, one byte that was always `01`,
and the battery percentage.

Bridge's own Node helper (`native-hid`: game profiles and the tray summary) is in
the same position. It runs this driver on `node-hid`, which has no
`GET_REPORT(Input)` as of 3.4.0. The VT9 Pro's driver has the same limit.

## Evidence

- [captures/rapoo-mt760](../captures/rapoo-mt760/README.md): reads and writes
  from one MT760 on Linux and macOS.
- Static analysis of Rapoo's `RapooOfficeDev` 1.2.1 driver, which supplies the
  register addresses, the write formats and the full polling table.
- Research log: https://github.com/gdsantana/rapoo-mouse

| | Measured on the mouse | Not measured |
| --- | --- | --- |
| Receiver | Battery, DPI table, active stage and polling reads. DPI writes to the active stage and to an inactive one. Active stage and stage count written and read back. 125, 250, 500 and 1000 Hz written and read back. A DPI change, 1000 to 500 Hz, the active stage and the stage count also survived a power cycle, so all are stored on the device. The panel recovers after sleep and after the receiver is plugged in again. | The real report rate |
| Cable | Battery, DPI table and polling reads | Any write |

Not known, and so not offered:

- button mapping;
- the charge state: byte 1 of the battery answer was `01` on the receiver and on
  the cable;
- the firmware version;
- Bluetooth (`24ae:3412`). It has the same collection, but on Linux and macOS the
  mouse refused every query to it and only echoed them back. It also did not
  offer the GATT service Rapoo's desktop driver looks for. Rapoo ties Bluetooth
  programming to a firmware update, and publishes 0.1.4.4 while the mouse tested
  has 0.1.1.4; whether that is the cause was not tested. Rapoo's web driver has
  no Bluetooth path for this mouse.

The vendor driver declares no macro support for this mouse.
