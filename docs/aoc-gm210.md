# AOC GM210 Tri-Mode

The AOC GM210 Tri-Mode uses Beijing OnMicro's `OM6239` MCU running the
`BYKC-V10` firmware protocol over HID report ID `0x0E` on vendor collection
`0xFF0F:0x0001`.

## Identity and connection paths

| Path | VID | PID | Product string | Vendor collection | Verified |
| --- | ---: | ---: | --- | --- | --- |
| Wired USB-C | `0x32C2` | `0x0024` | `USB Game Mouse` (Mfr `OM6239`, Ver `0x6239`) | `0xFF0F:0x0001`, report `0x0E` (31-byte payload in/out) | Yes (fw `7.02`) |
| 2.4 GHz receiver | `0x32C2` | `0x0027` | shared OEM dongle | `0xFF0F:0x0001`, report `0x0E` (31-byte in / 15-byte out) | No |
| Bluetooth | — | — | — | none | No |

Because `32C2:0024` and `32C2:0027` are shared OnMicro OEM product IDs (also
used by other `BYKC-V10` mice with different optical sensors and DPI encodings),
the driver reads command `0x21` and accepts only signature `BYKC-V10` with
model ID `0x00710004`.

## Framing and dongle offset

Output reports use report ID `0x0E` with 31 data bytes over wired USB (`32`
bytes including the report ID) and 15 data bytes over the 2.4 GHz receiver
(`16` bytes including the report ID). Input replies are always 31 data bytes
(`32` bytes including `0x0E`) and echo the wire opcode at byte 0 of the
payload.

Over the 2.4 GHz receiver (`32C2:0027`), commands directed at the mouse add
`+0x40` to the opcode byte; command `0x20` without the offset queries the
receiver itself for link and battery status (`byte 7 = charging<<7 | percent`,
`byte 8 bit 7 = online`, in payload coordinates without the report ID).

## Hardware-verified frames (wired `32C2:0024`, firmware `7.02`)

Shown with the report ID `0x0E` first, captured directly from a physical AOC
GM210 over USB:

- **Model / firmware (`0x21`)**:
  - TX: `0e 21 00 ...`
  - RX: `0e 21 00 00 00 00 00 00 00 00 00 00 00 00 00 71 00 04 07 02 00 04 42 59 4b 43 2d 56 31 30 00 00`
  - Decodes to model ID `0x00710004`, firmware `7.02`, signature `BYKC-V10`.
- **State (`0x20 00 00`)**:
  - RX: `0e 20 00 00 f0 f2 f2 f2 43 00 23 07 12 44 01 00 00 00 00 00 00 00 00 02 00 18 87 00 4e 6d 21 7c`
  - Active profile `0` (Profile 1 of 4); per-profile bytes `f0 f2 f2 f2` pack
    `usbRate << 6 | wlRate << 4 | activeDpiStage` (`1000 Hz`, stages `[0, 2, 2, 2]`).
  - Lighting register bytes (`7..10` in payload coordinates, factory
    `40 00 13 07`): although the shared `BYKC-V10` firmware accepts and echoes
    `0x20` lighting mode writes, the GM210 hardware only has a scroll-wheel DPI
    indicator LED and no main RGB zone, so main lighting controls are
    intentionally not exposed.
  - Advanced bytes `12 44 01` = wireless sleep `60 s` / deep `10 min`,
    Bluetooth sleep `3 min` / deep `30 min`, LOD code `1` (2 mm / Medium),
    ripple control off.
- **DPI table (`0x22 00`)**:
  - RX: `0e 22 12 10 18 20 30 40 50 64 80 00 ...`
  - Codes `0x10..0x80` map linearly at `50 DPI/step`:
    `800, 1200, 1600, 2400, 3200, 4000, 5000, 6400 DPI`.
  - Trailing `0xff` entries reduce the active stage count (tested with
    `10 20 30 40 ff ff ff ff` and restored bit-for-bit).
- **Flash reads (`0x12`)**:
  - Profile button tables at `0x0000`, `0x0400`, `0x0800`, `0x0C00` (32 bytes
    each: 15 little-endian uint16 button codes, profile index at `0x1e`,
    `0x5A`-seeded XOR checksum at `0x1f`). All four profiles verified valid.
  - Configuration block at `0x1000..0x10FF` (`0x5A`-seeded XOR checksum `0xD3`
    at `0xFE`, marker `0x01` at `0xFF`) holds 8 DPI-stage RGB indicator colors
    at `0x10 + i * 8 + 4`: `#ff0000`, `#ffff00`, `#00ff00`, `#0000ff`,
    `#00ffff`, `#ff00ff`, `#ffff00`, `#ff3f7f`.

## Verified write-and-restore operations

Every write below was executed on the physical wired GM210, verified by
reading back from the mouse, and restored bit-for-bit to its original bytes:

- Profile selection (`0x20, 0x20 | profile, 0x00`): switched to Profile 2 and restored Profile 1.
- Active DPI stage (`0x20, 0x00, 0x0f, s0..s3`): wrote stages 1 and 4 and restored stage 0.
- Polling rate (`0x20, 0x00, 0xf0, r0..r3`): wrote 500 Hz and restored 1000 Hz.
- Advanced settings (`0x20, 0x40, 0x00, ...`): wrote LOD 3 mm + ripple on + 120 s sleep and restored.
- DPI table (`0x22, 0x80, c0..c7`): wrote 4-stage table (`800..3200`, trailing `0xff`) and restored all 8 stages.
- Flash button table (`0x13` erase, `0x11` FIFO, `0x10` commit with `0xFA21` 16-bit word sum, `0x20 0x80` reload): modified Profile 4 slot 2 (`0x0C00`), confirmed read-back, and restored the original 256-byte sector bit-for-bit.
- Flash configuration block (`0x1000` sector erase/FIFO/commit + `0x20 0x80` reload): confirmed write, `0x5A` XOR checksum update at `0x10FE`, read-back, and bit-for-bit restore.

## Remaining limitations and unknowns

- The 2.4 GHz receiver path (`32C2:0027`, `+0x40` command offset, battery link
  query `0x20`) follows documented sibling `BYKC-V10` drivers and has unit-test
  coverage, but has not been exercised on a physical GM210 dongle yet (`verified: false`).
- The GM210 has only a scroll-wheel DPI indicator LED and no main RGB lighting
  zone; main lighting controls are intentionally omitted (DPI indicator stage
  colors in `0x1000` remain supported).
- Wired USB does not report battery percentage or charging state.
- Onboard macros (stored in flash at `profile * 0x0400 + 0x20`) are preserved
  when updating button mappings, but macro authoring is not exposed yet.
- Bootloader (`0x1E`) and factory reset (`0x1F`) commands are intentionally not
  encoded or sent.
