# Attack Shark X3 — vendor Windows app protocol cross-check

Independent cross-check of the X3 wire protocol against the vendor's Windows
application (`X3.exe` plus its `hiddriver.dll` HID layer), written to corroborate
and refine [attackshark-x3-testing.md](attackshark-x3-testing.md) and the codec in
`src/compx/x3-config.ts`. No vendor code or binaries are reproduced here.
Findings are labelled **observed** (directly traced in the vendor binaries) or
**inferred** (deduced from packing/usage context).

## Identity and connection selection

| Path | VID:PID | Vendor driver instance |
|---|---|---|
| Wired | `1d57:fa61` | tried **first** |
| Receiver | `1d57:fa60` | tried second |

**Observed.** The vendor app calls `Set_VIDPID(0x1d57, 0xfa61)`, opens a monitor
interface and a feature (config) interface, and only if that fails repeats with
`0xfa60`. The two product IDs are the only distinction between the paths — selection
is PID-only, with no model-identification message. This answers the "wired
identification" item in the testing notes from the vendor side: wired units are
simply the `fa61` PID.

The vendor opener (`hiddriver`) enumerates HID interfaces with SetupDi, opens each
candidate, and fingerprints it by `HidD_GetAttributes` VID/PID plus a caps check
comparing a caps word against `0x0a` and `0x0b` for the two interface classes.
**Inferred:** those values are the usage pages `0x000A` (monitor/battery input) and
`0x000B` (config/feature) named in the testing notes. Settings IO uses
`HidD_SetFeature` on the config interface; the monitor interface carries input
reports and device-arrival notifications.

## Send path, pacing, and acknowledgement behaviour

All vendor writes funnel through one wrapper (observed):

- Non-macro commands on the receiver path (`fa60`) are **retried up to 10 times at
  500 ms intervals until the device acknowledges** (an ACK flag set from the monitor
  input-report handler; the flag is cleared before each block).
- Macro blocks (cmd `0x09`) are split into 60-byte payload chunks (see below).
  On the receiver path chunks are sent **1000 ms apart**, the whole block is
  re-sent until ACK (up to 10 attempts), and the final chunk's length byte is
  `0x0c` rather than `0x40`.
- On the wired path (`fa61`) there is no ACK wait: single-shot sends, with 200 ms
  between macro chunks.

**Discrepancies to verify on hardware** against the current implementation's pacing
(500 ms after every report; macro chunks at 15 ms on both paths): the vendor app
paces macro chunks much slower and gates them on ACK on the receiver, and does not
ACK-gate wired transfers at all.

Two further behavioural observations:

- The vendor app never calls `GetFeature`; there is no read-back of settings
  (consistent with the testing notes). Current state arrives as monitor input
  reports. Live driver globals confirmed the `fa60` feature handle open and the
  `fa61` handle closed on a receiver-connected machine.
- Applying unchanged settings in the vendor app sends **nothing**: it diffs the
  edited profile against the last-known device profile and emits only changed
  sections (`0x04`, `0x05`, `0x06`, `0x08`, per-button `0x09`). The current library
  instead keeps full settings and sends the whole burst. This is a behavioural
  difference, not a wire-format one. In the vendor burst order, cmd `0x0c` is only
  sent in one profile mode, so whether a commit lead is required before every
  burst (as the current implementation assumes) remains worth hardware-testing.
  No separate commit after a macro upload was observed; macro blocks are
  ACK-gated instead.

## Framing and checksum

Every packet is `[command][length][sub][payload…][checksum]`, where the checksum
is a 16-bit **additive sum of the payload bytes stored big-endian** immediately
after the summed range. Coverage and position per command (observed):

| Cmd | Len | Checksum position | Summed range |
|---|---|---|---|
| `0x04` | 56 | bytes 50..51, then 4 zero bytes | 3..49 |
| `0x05` | 15 | bytes 11..12, then 2 zero bytes | 3..10 |
| `0x06` | 9 | none (trailing zeros) | — |
| `0x08` | 59 | bytes 57..58 | 3..56 |
| `0x09` | 131 | bytes 129..130 | 3..128 |

These agree with the positions in the testing notes and add the byte order
(big-endian) and exact summed ranges.

## Packet notes (cross-check details)

### Cmd `0x04` (DPI configuration)

- Byte 5 is the stage-enable bitmask (bit *i* from the *i*-th enable flag).
- Stage values are emitted as `(storedValue - 1)` split into a lows-then-highs
  plane: bytes 8..15 are the low bytes of all eight slots, bytes 16..23 the high
  bytes. With stored values in units of 50 dpi steps this is the `dpi/50 - 1`
  encoding already documented; the storage unit itself was not traced to the
  slider handler.
- Byte 49 is the constant `0x01`, and bytes 52..55 are zero padding. Both were
  listed as unknowns in the testing notes; consider them resolved.
- Byte 24 is a stored byte plus one (likely the active stage index, inferred).

### Cmd `0x05` (secondary DPI/power packet)

The eight payload bytes are packed from profile fields at offsets
`0x924/0x928/0x92c/0x930/0x94c/0x958/0x95c..0x95e`, including two nibble-packed
bytes: one combines `(field_0x92c & 0xf0)` with `9 - field_0x928`, another shifts
`field_0x92c` left by four and ORs either a low byte of `field_0x924` (when
`field_0x94c` is 1 or 9) or the constant 8. This corroborates the testing notes'
deep-sleep/sleep/debounce semantics structurally; the individual field meanings
were not fully resolved.

### Cmd `0x06` (polling rate)

`06 09 01 <divisor> <~divisor> 00 00 00 00`. Enum-to-divisor mapping observed in
the vendor app: `0→8` (125 Hz), `1→4` (250 Hz), `2→2` (500 Hz), `3→1` (1000 Hz),
matching the documented codes.

### Cmd `0x08` (button assignments)

18 slots × 3 bytes. Each slot's function type is translated through a
20-byte-stride table (type key followed by three emitted bytes; unmapped types
emit `00 00 00`). Macro-type slots instead emit `[0x00][slotIndex+1]`, referencing
the cmd-`0x09` macro block for that slot. This matches the documented fixed slots
(`0D`, `3C`, `0F`, `3C` never touched by the library) being table entries the
vendor app also writes through.

### Cmd `0x09` (macro block, len 131)

Layout (observed): `[09][0x83][buttonIndex][byte][byte×3][byte-or-1]`,
zero/reserved bytes 8..27, action-pair count byte at 28, then 2-byte action
records from byte 29 — `[scaledValue | flag][actionType]`, where the flag is
`0x01` or `0x81` depending on the source event type and the value scales a stored
delay/count. Values above `0x4f6` take a separate path (observed marker type
`0x03`), consistent with key events rather than delays. The packet checksum
(bytes 129..130, over bytes 3..128) is part of the 128-byte payload that the
wrapper then splits into the three chunk reports
`[09][0x40|len][buttonIndex][chunk#][60 bytes]` — i.e. chunk lengths 64/64/12 on
the wire, as documented.

## Method and evidence limits

Static disassembly of the vendor `X3.exe` and `hiddriver.dll` (imports/exports,
the dynamic `GetProcAddress` resolution sites, and the packet-builder functions
for each command above), plus a runtime attach to the vendor app on a machine
with a receiver-connected X3 to enumerate loaded modules and read the live
VID/PID/handle globals. No vendor writes were triggered and no changing-apply
capture was taken, so pacing/ACK behaviour is traced statically, not measured.
Not traced: the monitor input-report parser offsets (battery/stage reporting),
the fallback synchronous transaction path used when neither `fa60` nor `fa61`
driver instance is active, and the exact semantics of a few profile fields
(`+0x8b0/+0x8b8`, the second 8-slot array at `+0x8e4`, `+0x93c`, `+0x950`).

## Summary of changes suggested by this cross-check

1. Mark `fa61` identification as vendor-confirmed PID-only selection.
2. Resolve cmd-`0x04` byte 49 (`0x01`) and trailing zeros (52..55 zero).
3. Hardware-test the pacing/ACK discrepancies in §Send path (receiver macro
   chunks at 1000 ms ACK-gated vs the current 15 ms; wired single-shot).
4. Hardware-test whether cmd `0x0c` must lead every burst.
5. Record checksum byte order (big-endian) and summed ranges from §Framing.
