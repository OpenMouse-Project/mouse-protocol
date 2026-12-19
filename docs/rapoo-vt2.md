# Rapoo VT2

The original VT2 uses the Nordic N54L15 controller and PAW3398 sensor. Rapoo's
AHUB identifies its wired mouse as `24ae:4622` and the 2.4 GHz receiver as
`24ae:1422`. Windows enumerated both product IDs with the vendor configuration
collection `ff00:0002`. The original VT2 MAX uses `24ae:4623` and `24ae:1423`.
The VT2 V2 and VT9 Pro also have separate product IDs.

## Transport

| Operation | Report | Data |
| --- | --- | --- |
| Request | Output `0x06` | Link (`0xff` wired, `0xa5` receiver), `0xa4` read or `0xa5` write, byte count, little-endian 32-bit address, optional write bytes |
| Reply | Feature `0x08` | Status `0x01` for success or `0x02` for busy, followed by register data at offset 4 for reads |
| Telemetry | Input `0x07` | Battery percentage at offset 7 |

Offsets above exclude the report ID. WebHID takes the output ID separately,
but a feature reply can include a leading `0x08`. The VT2 decoder accepts both
`08 01 …` and `01 …` for a successful reply. The VT9 Pro uses a
GET_REPORT(Input) response through OpenMouse Bridge for its settings.

## Settings

Read the current onboard profile index from `0x010c` on each operation. The
register addresses below are for profile zero. Add `0x400 × profile index` for
the other seven slots.

| Address | Value |
| --- | --- |
| `0x0880` | Polling rate for the current connection |
| `0x0885` | Motion Sync |
| `0x0888`, `0x08c8` | Seven little-endian X and Y DPI values |
| `0x0896`, `0x0898` | Highest enabled DPI stage and active stage, both zero-based |
| `0x08c0`, `0x08c1` | Press and release debounce in milliseconds |
| `0x08c2` | Sleep timeout in minutes |
| `0x08c3` | Angle snapping and ripple control disable bits at bits 0 and 1 |
| `0x08c4` | Signed sensor-angle offset in degrees |

Setting writes are addressed to the current onboard slot and checked by a
register read. The shared debounce control writes the press byte. Firmware
updates, profile management, Bluetooth and button remapping are outside this
driver's initial scope.

## Evidence and verification

- Rapoo AHUB's `index-ChFGWQoH.js`, extracted from a supplied HTTP capture,
  supplies the model manifest, report framing, register map and allowed values.
  REA static analysis evidence ID
  `ev_5d348e54fc620a4fba09e02841c59e60adeeb20c8ad9d48800bd9876643c969b`.
- Tested a physical VT2 in Microsoft Edge on Windows over USB and the 2.4 GHz
  receiver. On each connection, the driver changed X/Y DPI, polling rate,
  press debounce, sleep timeout, Motion Sync and sensor angle. Register reads
  confirmed all six changes before and after reconnecting the cable or
  receiver. The wireless test also included powering the mouse off and on.
  The original settings were restored and verified after each test.
- The driver tests simulate the documented reports, including busy replies,
  a nonzero profile index, truncated replies, byte-preserving writes and
  read-back failure. The test fixtures are synthetic.
