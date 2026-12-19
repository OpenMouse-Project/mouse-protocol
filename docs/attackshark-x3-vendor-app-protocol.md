# Attack Shark X3 — vendor Windows app protocol cross-check

Independent cross-check of the X3 wire protocol against the vendor's Windows
application (`X3.exe` plus the two identical `hiddriver_1.dll` /
`hiddriver_2.dll` copies of its HID layer), written to corroborate
and refine [attackshark-x3-testing.md](attackshark-x3-testing.md)
and the codec in `src/compx/x3-config.ts`. No vendor code or binaries are
reproduced here.
Findings are labelled **observed** (directly traced in the vendor binaries) or
**inferred** (deduced from packing/usage context).

## Identity and connection selection

| Path | VID:PID | Driver copy / attempt order |
|---|---|---|
| Wired | `1d57:fa61` | `hiddriver_2`, tried **first** |
| Receiver | `1d57:fa60` | `hiddriver_1`, tried second |

**Observed.** The vendor app calls `Set_VIDPID(0x1d57, 0xfa61)` on the
`hiddriver_2` instance, opens a monitor interface and a feature (config)
interface, then calls `Set_VIDPID(0x1d57, 0xfa60)` on `hiddriver_1` and opens
both again. Each instance records its own success flag; the trace establishes
attempt order, not a retry only on failure, and whether both can be active at
once was not resolved. Vendor selection is PID-only, with no
model-identification message, so the vendor app treats `fa61` as its wired
path. `fa61` alone does not identify an X3 in OpenMouse: the driver records
that R1 wired also enumerates as `fa61` (and X3/X6 share the `fa60` receiver),
so no 1d57 PID names a model by itself. Wired X3 identification therefore
stays unresolved — the library still gates X3 on the receiver model id
`0x4d`, which a wired unit cannot send, and additional evidence (a wired
model-identifying message/string) would be needed to distinguish models
(see "Model id question" in the testing notes).

The vendor opener (`hiddriver`) enumerates HID interfaces with SetupDi, opens
each candidate, and fingerprints it by `HidD_GetAttributes` VID/PID plus a caps
check comparing a caps word against `0x0a` and `0x0b` for the two interface
classes. **Inferred:** those values are the usage pages `0x000A`
(monitor/battery input) and `0x000B` (config/feature) named in the testing
notes. Settings IO uses
`HidD_SetFeature` on the config interface; the monitor interface carries input
reports and device-arrival notifications.

## Send path, pacing, and acknowledgement behaviour

All traced settings writes funnel through one wrapper (observed, six call
sites), including a fallback branch noted below:

- Non-macro commands on the receiver path (`fa60`) are **retried up to 10
  times, sleeping 500 ms between attempts, until an ACK flag is set**. The
  flag's setter is **inferred** to be the monitor input-report handler (its
  parser offsets were not traced; see Method).
- Macro blocks (cmd `0x09`) are split into 60-byte payload chunks (see
  below). On the receiver ACK path (traced gate: receiver-success flag set
  and `[this+0x3ec] != 0`, a field whose meaning was not resolved) the ACK
  flag is cleared before sending, chunks are sent with **1000 ms sleeps**,
  and the whole block is re-sent until ACK (up to 10 attempts). The final
  chunk's length byte is `0x0c` rather than `0x40`.
- On the wired path (`fa61`) there is no ACK wait: single-shot sends, with
  200 ms between macro chunks.
- Fallback branch (traced condition `[this+0x3e0] != 0` and cmd != `0x06`):
  a synchronous SetupDi-enumerating transaction whose body was not traced.
  Cmd `0x06` (polling) is excluded from this branch.

**Discrepancies to verify on hardware** against the current implementation
(500 ms after every burst report on the receiver, 15 ms on wired; macro
chunks at 15 ms on both paths; no ACK check or retry): the vendor app
re-sends receiver reports until its ACK flag is set, paces receiver macro
chunks at 1000 ms and wired macro chunks at 200 ms, and does not ACK-gate
wired transfers at all. Whether single-send pacing is sufficient on the
receiver, and the wired final macro chunk length (see cmd `0x09` below),
need hardware captures.

Two further behavioural observations:

- The vendor app never calls `GetFeature`; there is no read-back of settings
  (consistent with the testing notes). Device state instead arrives as
  monitor input reports (forwarding observed; the report-to-profile parser
  offsets were not traced — see Method). Live driver globals confirmed the
  `hiddriver_1` (`fa60`) feature handle open and the `hiddriver_2` (`fa61`)
  handle closed on a receiver-connected machine.
- Applying settings with no detected changes sends **nothing**: the working
  profile is diffed against a snapshot copy (not a value read back from the
  device, since `GetFeature` is unused) and only dirty sections are emitted.
  Exception: in non-zero profile mode the traced compare marks groups dirty
  wholesale. Traced burst order is cmd `0x0c` (only when the profile-mode
  field == 1), then `0x04`, `0x05`, `0x06`, per-button macro `0x09` blocks,
  then `0x08`. The current library instead keeps full settings and always
  sends the whole burst (`0C, 04, 05, 06, 08`), with macro upload separate.
  This is a behavioural difference, not a wire-format one. Whether a commit
  lead is required before every burst (as the current implementation assumes)
  remains worth hardware-testing: statically, `0x0c` appears only in profile
  mode 1 at the head of the burst, and no separate commit after a macro block
  appears in the traced apply order (macro blocks are ACK-gated, then `0x08`
  follows). Static absence is not hardware confirmation.

## Framing and checksum

Logical packets (before macro chunking) are
`[command][length][sub][payload...]`, followed where present by a 16-bit
**additive checksum stored big-endian** immediately after the summed range.
The checksum sums bytes 3..end-of-range — the three header bytes are excluded.
Cmd `0x06` has no checksum. Cmds `0x04`/`0x05` zero-pad after the checksum.
Cmd `0x09`'s checksum sits inside the 128-byte block that is split into
chunks, so chunk reports carry no per-chunk checksum. Coverage and position
per command (observed):

| Cmd | Logical len | Checksum position | Summed range |
|---|---|---|---|
| `0x04` | 56 | bytes 50..51, then 4 zero bytes | 3..49 |
| `0x05` | 15 | bytes 11..12, then 2 zero bytes | 3..10 |
| `0x06` | 9 | none (trailing zeros) | — |
| `0x08` | 59 | bytes 57..58 | 3..56 |
| `0x09` | 131 | bytes 129..130, inside the chunked block | 3..128 |
| `0x0c` | 10 | none (fixed bytes) | — |

These agree with the positions in the testing notes and add the byte order
(big-endian) and exact summed ranges.

## Packet notes (cross-check details)

### Cmd `0x04` (DPI configuration)

- Byte 5 is the stage-enable bitmask (bit *i* set iff the *i*-th enable dword
  == 1).
- Stage values are emitted as `(storedValue - 1)` split into a lows-then-highs
  plane: bytes 8..15 are the low bytes of all eight slots, bytes 16..23 the high
  bytes (the traced builder emits the low plane only when the signed result is
  >= 0). With stored values in units of 50 dpi steps this is the `dpi/50 - 1`
  encoding already documented; the storage unit itself was not traced to the
  slider handler.
- Byte 49 is the constant `0x01`, and bytes 52..55 are zero padding. Both were
  listed as unknowns in the testing notes; consider them resolved.
- Byte 24 is a stored byte plus one (likely the active stage index, inferred).

### Cmd `0x05` (secondary DPI/power packet)

Vendor packing of the eight payload bytes (bytes 3..10), observed:

| Byte(s) | Vendor packing |
|---|---|
| 3 | `(byte[P+0x94c] << 4)` |
| 4 | `(byte[P+0x92c] & 0xf0) \| (9 - dword[P+0x928])` (low byte of the subtraction) |
| 5 | `(byte[P+0x92c] << 4) \| (dword[P+0x94c] == 1 \|\| dword[P+0x94c] == 9 ? byte[P+0x924] : 8)` |
| 6..8 | bytes `[P+0x95c]`, `[P+0x95d]`, `[P+0x95e]` |
| 9 | byte `[P+0x930]` |
| 10 | byte `[P+0x958]` |

Comparison with the current codec (`buildX3Power`) is **not** resolved by
this trace and should not be read as corroboration of the testing notes'
deep-sleep/sleep/debounce field meanings: the codec hard-codes byte 3 = 0,
byte 4 low nibble = `0x03`, byte 5 low nibble = 8, bytes 6..7 = 0 and byte 8 =
`0xFF`, whereas the vendor derives byte 3 from `+0x94c`, byte 4's low nibble
from `+0x928`, byte 5's low nibble conditionally from `+0x924`, and bytes
6..8 from profile bytes `+0x95c..0x95e`. In particular, vendor byte 8 is the
profile byte `+0x95e`, so the library's `0xFF` there presumably reflects a
profile default whose value was not traced. Hardware or vendor-profile
captures are needed to map these fields before changing the codec.

### Cmd `0x06` (polling rate)

`06 09 01 <divisor> <~divisor> 00 00 00 00`. Enum-to-divisor mapping observed in
the vendor app: `0→8` (125 Hz), `1→4` (250 Hz), `2→2` (500 Hz),
`3→1` (1000 Hz), matching the documented codes.

### Cmd `0x08` (button assignments)

18 slots × 3 bytes. Each slot's function type is translated through a
20-byte-stride table (match dword type key, emit bytes at `tbl`, `tbl+4`,
`tbl+8`; unmapped types emit `00 00 00`). Two special cases were traced:
type `0x10` carries entry-specific bytes rather than a pure table translation,
and the traced macro special case emits `[0x00][slotIndex+1]`, referencing the
cmd-`0x09` macro block for that slot. That traced emit specifies only two
bytes: the third byte and the exact positions within the 3-byte entry were
not established. For comparison, the library emits `[0x12, 0x00, slot]`
(`x3MacroAction`, slot default 2); whether the vendor entry matches that
framing or instead references the macro by button index needs a
changing-apply capture. The table contents themselves were not traced, so
the claim that the documented fixed slots (`0D`, `3C`, `0F`, `3C` — never
remapped by the library UI) are vendor table entries the vendor app also
writes through is **inferred**, not observed. Note both sides write all 18
slots in the packet: "never touched" means never remapped by the UI, not
absent from `0x08`, whose slots the codec fills with factory values.

### Cmd `0x09` (macro block, len 131)

Layout (observed): byte 3 = `byte[entry+0xc]`; bytes 4..6 = `byte[entry+0x43c]`
repeated three times; byte 7 = `byte[entry+0x40]`, or `1` if that byte is zero;
zero/reserved bytes 8..27; byte 28 = low byte of (actionCount + encodedPairs)
as traced; then 2-byte action records from byte 29 —
`[scaledValue | flag][actionType]`. The flag is `0x01` when the source type
byte == 1, else `0x81`; `scaledValue = (int)(value / floatConst + doubleConst)`
clamped to >= 1, with the two scale constants not resolved (see Method).
Values above `0x4f6` take a separate path with the type byte forced to `0x03`
(observed); reading that split as key events versus delays is **inferred**.
The current codec implements only a subset of this format (flag byte plus key
usage byte, no scaled delay values and no `> 0x4f6` path), so the testing
notes' "no delays" describes the library subset, not the full vendor record
format — defining delay encoding needs the constants and a capture.

The packet checksum (bytes 129..130, over bytes 3..128) is the last two bytes
of the 128-byte logical payload (bytes 3..130) that the wrapper splits
60/60/8 into three chunk reports
`[09][reportLen][buttonIndex][chunk#][payload...]`. `reportLen` is `0x40` for
chunks 0..1 (64-byte reports, 60 payload bytes each); the final chunk carries
8 payload bytes with `reportLen` byte `0x0c` on the receiver ACK path and
`0x40` in the traced wired template, so the wired final transfer length
(12-byte versus 64-byte report) is not settled by the header byte alone and
needs a capture. **Discrepancy:** the current codec always sends 64/64/12-byte
reports and hard-codes chunk byte 2 to `0x08`, whereas the vendor copies the
logical packet's byte 2 (`buttonIndex`) into chunk byte 2. Whether `0x08` is
correct for the library's supported macro slot (the slot / buttonIndex /
`entry+0xc` mapping was not traced) or a reference-derived constant the
vendor differs on must be hardware-tested.

## Method and evidence limits

Static disassembly of the installed vendor binaries (imports/exports, the
dynamic `GetProcAddress` resolution sites, and the packet-builder functions
for each command above), plus a runtime attach to the vendor app on a machine
with a receiver-connected X3 to enumerate loaded modules and read the live
VID/PID/handle globals. Analysed copies: `X3.exe` (646,360 bytes, SHA-256
`db7e366f06aa6b06e73cd3a76c7c4d02cf8927e0d9b80d6a838a179d4c52ab41`) and
`hiddriver_1.dll` / `hiddriver_2.dll` (identical, 81,408 bytes each, SHA-256
`f9efbf0630218b3e13e894b132d77ceb16113acef1bc841e25af8ce57eac39f4`; internal
name `hiddriver.dll`, loaded twice at runtime as separate instances). No
vendor writes were triggered and no changing-apply capture was taken, so
pacing/ACK behaviour is traced statically, not measured. Not traced: the
monitor input-report parser offsets (battery/stage reporting, including the
ACK flag's setter), the fallback synchronous transaction body (traced gate
above), the button-type table contents at `0x41c4ac`, the macro delay-scale
constants (float at `0x4207b8`, double at `0x4207b0`), the wired final macro
chunk transfer length, the macro slot / buttonIndex / `entry+0xc` mapping,
and the exact semantics of a few profile fields (`+0x8b0/+0x8b4/+0x8b8`, the
second 8-slot array at `+0x8e4`, `+0x93c`, `+0x950`).

## Summary: resolved, recorded, and still to test

Resolved or recorded here:

1. Cmd `0x04` byte 49 (`0x01`) and trailing zeros (bytes 52..55 zero) are
   resolved; the testing notes' Unknowns list is updated accordingly.
2. Checksum byte order (big-endian) and summed ranges are recorded in
   [Framing and checksum](#framing-and-checksum) above (the codec already
   stores them big-endian).
3. Vendor-side `fa61` selection is PID-only (see Identity), but `fa61` alone
   also matches R1 wired and cannot name an X3. OpenMouse wired
   identification stays on the testing notes' Unknowns list: the library
   still needs a wired identification source / distinguishing evidence.

Still to hardware-test:

4. Pacing/ACK discrepancies in
   [Send path](#send-path-pacing-and-acknowledgement-behaviour):
   receiver ACK retries and 1000 ms macro chunks, wired single-shot sends
   with 200 ms macro chunks, versus current single-send 500/15 ms pacing.
5. Whether cmd `0x0c` must lead every burst (vendor: profile mode 1 only).
6. Macro chunk byte 2 (`0x08` hard-coded in the codec versus vendor
   `buttonIndex`), the complete vendor macro entry in `0x08` (third byte /
   positions versus library `[0x12, 0x00, slot]`), the wired final chunk
   transfer length, and delay-record encoding (scale constants unresolved).
7. Cmd `0x05` hard-coded bytes versus vendor profile fields, including
   power byte 8.
