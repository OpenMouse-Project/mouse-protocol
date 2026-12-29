# Cooler Master MM710 captures

Replies from a real Cooler Master MM710 (`2516:012f`), read over WebHID on
2026-12-29 while the settings were changed one at a time in MasterPlus+. Only
read commands were sent. Frames are the 64-byte payloads without the report ID.

| File | What it shows |
|---|---|
| `get-debounce.hex` | Debounce time: byte 16 holds ms / 4. Byte 12 stays at 5. |
| `get-performance.hex` | Angle snapping (byte 28, bit 0) and sensor angle (byte 27, signed). |

## Observed on the same mouse

- **Lift-off distance**: MasterPlus+ writes bits 1-2 of byte 28 in the
  performance block as 1 for Low and 3 for High. A factory-reset mouse holds 2.
- **Saving**: a write alone is applied but lost when the mouse is unplugged.
  MasterPlus+ follows each change with `41 01`, `50 55`, `41 00`; after the same
  sequence DPI, polling rate, debounce, angle and angle snapping survived
  unplugging.
- **Handshake**: after plugging the mouse in, reads were answered but writes
  timed out until `41 80` was sent.
