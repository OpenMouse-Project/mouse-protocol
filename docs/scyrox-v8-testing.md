# Scyrox V8 hardware notes

This document records what was verified on real hardware for the older Scyrox
V8 on its "SCYROX 8K Dongle". The driver is the same `ScyroxHidClient` that
serves the V8S (see [scyrox-v8s-testing.md](scyrox-v8s-testing.md)); the V8
differs in its sensor, and so in where its DPI stages live. Evidence: raw
report-8 exchanges and full `readStatus` reads through node-hid on Windows,
one polling-rate round trip, a full flash dump of 0-191, and the Scyrox web
configurator (scyrox.net, "S-center": cfg.json, sensor.json and the English
UI strings), including a screenshot of it connected to the same mouse.

## Identity and transports

- Receiver: "SCYROX 8K Dongle", VID/PID `0x3554:0xf5f7`, release `0x0216`.
- Dongle version (command `0x1d`): `02 16`.
- Mouse firmware (command `0x12`): `02 22`, v2.22.
- Configuration collection: usage page `0xff02`, usage `2`, report id 8 in
  and out, on interface 1. The same interface exposes `0xff05`, `0xff03`,
  `0x000c:1`, `0x0001:0x80`, `0xff04:2` and `0xff06:2`; a report-8 write to
  any of them fails with `WriteFile` error 1. Interface 0 is a keyboard and
  interface 2 the mouse.
- The handshake (command `0x01`) was not sent, so CID and MID are unread.
  The configurator's device table lists the V8 (upgrade tool firmware v2.22)
  under CID 62, MID 1, 10 and 11, and the V6 (v2.24) under MID 2, 12 and 13,
  with the same 3950 sensor and 30,000 DPI ceiling. The firmware version is
  what names this mouse a V8.
- Command `0x03` answers whether the mouse is awake behind the dongle
  (byte 6: `01` awake, `00` asleep). While it reads `00`, every other command
  goes unanswered.

## Wired V8 (0xf5f6)

- Device: "SCYROX V8", VID/PID `0x3554:0xf5f6`, release `0x0220`, mouse
  firmware v2.20. Same collection layout as the dongle: `0xff02:2` with
  report 8 on interface 1, plus `0xff05`, `0xff03`, `0x000c:1`, `0x0001:0x80`
  and `0xff04:2`; interface 0 a keyboard, interface 2 the mouse.
- `ScyroxHidClient.readStatus` through node-hid on Windows: "Scyrox V8",
  one stage at 1,600 DPI, 1,000 Hz, battery 45% / 3,829 mV charging,
  profile 1, debounce 0 ms, sleep 300 s, motion sync and angle snapping on,
  ripple off, performance off, 20K on, firmware "Mouse v2.20".
- Polling rate round trip: 1,000 → 2,000 Hz (read back 2,000), then
  2,000 → 1,000 Hz (read back 1,000).
- Handshake (command `0x01`): a bare request fails with status 1; the
  configurator's payload (four random bytes, four zeros) is answered with
  payload `84 bf 7a f2 3e 01 02`: CID `0x3e`, MID `0x01` (V8), type `0x02`
  (wired 1K).

## V6 identification

The configurator (S-center 3.1.0, `cfg.json`) lists only five Scyrox
product ids: wired `0xF5F6` and `0xF515`, wireless `0xF5F4`, `0xF5F7` and
`0xF517`. It tells models apart by the handshake's MID, not by product id,
and gives the V8 (MID 1, 10, 11) and the V6 (MID 2, 12, 13) the same 3950
sensor, 30,000 DPI ceiling and controls. `ScyroxHidClient` therefore sends
the handshake on the V8 entries and names the mouse "Scyrox V6" for a V6
MID. `0xF5F4` (sensor unknown) is not claimed.

- **Unanswered or refused handshake:** the client keeps the catalog's
  "Scyrox V8" and asks again on a full read at least 30 s later. A mouse
  asleep behind the dongle is still named once it wakes, and a silent mouse
  costs one timeout per interval, not one per read. The first reply settles
  it for the connection.
- **Key bytes:** the handshake sends fixed key bytes (`4f 4d 53 01`) rather
  than the configurator's random ones, so captured traces are reproducible.
- **Connection type:** the reply's type byte is used too. A wired mouse
  reporting type 3 (wired 8K) is offered the 8K rate list instead of the
  wired 1K default.

### Writes wait for the handshake

The 3950 entries' extra writes (the lift-off stop table, angle tuning, the
30 ms Key Response Time and Restore) were tested on a V8 and a V6. The
client offers them once the handshake has named the mouse either model. A
mouse that has not answered yet gets the shared Atlantis controls only.

### V6 on hardware

The V6 was first checked read-only: identification and a full read. It was
then used and tested with the same controls as the V8 (see "Verified writes
on the V8 and V6"), which worked as they do on the V8.

The read-only check used a Scyrox V6 on the "SCYROX 8K Dongle" (`0x3554:0xf5f7`, release `0x0216`,
dongle version `02 16`), read through node-hid on Windows with a read-only
build of `ScyroxHidClient` that refuses every command but 0x01, 0x03, 0x04,
0x08, 0x0e, 0x12 and 0x1d:

- Same product id and collection layout as the V8's dongle.
- Handshake payload `e0 ec fc 6b 3e 02 05`: CID `0x3e`, MID 2 (V6), type 5
  (wireless 8K). The client named it "Scyrox V6".
- Firmware `02 24`, v2.24, the version the configurator's V6 upgrade tool
  ships.
- `readStatus`: three stages 500/800/1,600 with stage 2 active, 1,000 Hz,
  battery 75% / 4,013 mV discharging, profile 1, debounce 0 ms, sleep 300 s,
  motion sync, angle snapping, ripple control and performance on, 20K off,
  firmware "Mouse v2.24". Every field carried its seal.
- The raw flash agrees field by field: rate `01 54`, three stages `03 52`,
  active stage `02 53`, 20K `00 55`, legacy stages `09 09 00 43`,
  `0f 0f 00 37` and `1f 1f 00 17` (500, 800, 1,600 DPI), sleep `1e 37` at 173
  and 183, performance `01 54` at 181. The 3955 region at 6912 reads `ff`, as
  on the V8, confirming the legacy layout.

A second V6 on the same dongle (`0x3554:0xf5f7`, release `0x0216`) was read
on macOS through hidapi with a standalone script that sends only 0x01, 0x03,
0x04 and 0x12, framed and checksummed as the configurator does. hidapi lists
the configuration collection as `0xff02:2` on interface 1, the same layout as
on Windows. Mouse sleep was 30 minutes and it was in use during the read.

- Handshake reply `01 00 00 00 08 3f 77 37 bb 3e 02 05 00 00 00 57`: CID
  `0x3e`, MID 2 (V6), type 5 (wireless 8K).
- Online (0x03) `03 00 00 00 01 01 42 d8 cf ...`: awake.
- Battery (0x04) `04 00 00 00 02 5a 00 0f e8 ...`: 90%, discharging,
  4,072 mV. The reply declares 2 bytes but carries 4, as the decoder expects.
- Firmware (0x12) `02 24`, v2.24.
- Every reply's checksum held.
- The first two runs read online `00` (and so got no battery or version
  reply) while the mouse was in use. A third run a minute later read `01`
  straight away. This is consistent with the dongle reporting a mouse that
  has just dropped into a low-power state as asleep until it next wakes.

## Protocol family

The V8 speaks the same CompX report-8 flash protocol as the V8S, and every
field the Atlantis client reads carried its 0x55 seal. The flash dump,
address by address:

| Flash | Bytes | Meaning |
| --- | --- | --- |
| 0 | `10 45` | Rate byte `0x10`, 2,000 Hz |
| 2 | `05 50` | Five DPI stages |
| 4 | `02 53` | Active stage 2 (1,600 DPI) |
| 8 | `00 55` | 20K switch off |
| 10 | `03 52` | Lift-off code 3, 0.7 mm on the 3950 |
| 12-31 | `07 07 00 47`, `0f 0f 00 37`, `1f 1f 00 17`, `3f 3f 00 d7`, `7f 7f 00 57` | Stages 400, 800, 1,600, 3,200 and 6,400 DPI |
| 169 | `00 55` | Debounce 0 ms |
| 171 | `00 55` | Motion sync off |
| 173 | `b4 a1` | Sleep 180, 30 minutes |
| 175, 177 | `00 55` | Angle snapping and ripple control off |
| 181 | `01 54` | Performance state on |
| 183 | `b4 a1` | Timer, same value as 173 |
| 185 | `00 55` | SensorMode |
| 189-191 | `ff ff ff` | Angle tuning fields, unsealed |

Battery (command `0x04`) read 75% to 80% at about 4,005 mV, discharging. The
profile query (command `0x0e`) answered profile 1.

The full `readStatus` of the new catalog entry returned "Scyrox V8", stages
400/800/1,600/3,200/6,400 with stage 2 active, 2,000 Hz, the stage colours
`#ff0000`, `#00ffff`, `#00ff00`, `#ffffff` and `#ffff00`, sleep 1,800 s,
performance mode on and firmware "Mouse v2.22".

### Rate bytes

The configurator offers the V8S's seven rates for the V8 and showed 2,000 Hz
while the rate byte held `0x10`, which is CompX's own table, so the V8 also
declares rate family "pulsar". Written on hardware through
`ScyroxHidClient.setPollingRate`: 2,000 → 1,000 Hz (read back 1,000), then
1,000 → 2,000 Hz (read back 2,000). The 125-500 Hz and 4,000/8,000 Hz bytes
come from the configurator's encoder, as on the V8S.

### DPI stage values

The 3950 keeps its stages in the legacy four-byte fields at flash 12, which
held the five stages the configurator showed. Reading the 3955 region at
6912, as the V8S does, failed with a corrupt stage. The catalog entry
therefore keeps the default legacy layout.

The ceiling is 30,000 DPI in 50-DPI steps. Both numbers are the
configurator's: its device table gives the V8 `"sensor": "3950",
"maxDpi": 30000`, and its 3950 table starts with a 50-30,000 band in steps of
50. That table also has a doubled band (30,100-60,000 in steps of 100,
DPIex 17), which the device's own 30,000 cap keeps out of reach, so the
driver does not encode it.

The legacy field holds ten bits per axis, enough for 51,200 DPI, but
`pulsarVgnEncodeDpi` stops at Pulsar's 26,000. The Atlantis client now
writes legacy stages through `lamzuAtlantisEncodeDpiStage`, which produces the
same bytes up to 26,000 and covers the whole field; each product's `maxDpi`
still bounds what is written.

## Vendor configurator mapping

The configurator's V8 entry matches the V8S's controls with these
differences, which the catalog follows:

- Lift-off: the 3950 offers three heights coded 3, 1 and 2 for 0.7, 1 and
  2 mm. That order fits neither the Atlantis two-stop write nor the 1-to-n
  scale the V8S uses, so the catalog gives it an explicit stop table
  (`liftOffStopCodes: { Low: 3, Medium: 1, High: 2 }`) and no
  `liftOffMillimetres`. A byte outside the table reads as no stop
  (`liftOffDistance: null`). The three stops stay on offer, so choosing one
  writes a known code over it.
- Angle tuning: the configurator shows it only when 189 and 191 are sealed.
  On the first V8 dump both read `ff`. A later read found them sealed (angle
  0, on), and the angle round trip below was verified on that V8, so
  `supportsAngleTuning` is on for an identified V8.
- Key response time: the configurator allows up to 30 ms on the V8
  (`maxDebounceMs: 30`); the Atlantis client's default ceiling is 15 ms.
- Restore: the configurator's Restore button, command `0x09`, as on the
  V8S (`supportsFactoryReset`).
- Sleep: 173 and 183 held the same value, as the configurator's Scyrox sleep
  setter writes them, so `mirrorSleepToPerformanceTime` stays on.
- SensorMode at 185 is left alone (`supportsHyperMode: false`), as on the
  V8S.
- The 20K switch at flash 8 is shown for the V8 too (`FpsScanShow: true`) and
  read `00 55`. The configurator greys it out until Competitive Mode
  (performance mode, flash 181) is on, so on Scyrox the two are linked:
  - 20K on turns performance mode on first.
  - Performance mode off turns 20K off first.
  - If the second write of a pair does not take, the first is put back.
  - Other Atlantis products keep the two switches separate.

The lift-off stop table, angle tuning, the 30 ms ceiling and Restore are
offered only once the handshake names the mouse a V8 or a V6 (see "Writes
wait for the handshake").

## Verified writes on the V8 and V6

On the V8 behind its 8K dongle, each was written, read back and restored:

- the polling rate
- lift-off
- the DPI stage colour
- the angle
- debounce

The V6 behind the 8K dongle was used and tested with the same controls, and
they worked as on the V8.

## Not yet verified

- Sleep, the 20K switch and its link to performance mode, profiles, buttons
  and Restore have not been written to a V8 or V6.
- The sleep reading: the flash held 180 (30 minutes), while the configurator
  screenshot showed "1min", likely its default before the device read.
- The V6 on its cable (expected `0xf5f6`).
- A wired 8K Scyrox (handshake type 3); the rate list it gets comes from the
  configurator's type table.
- What `0xF5F4` is. The configurator lists it as a wireless mouse id.
- The 4,000 and 8,000 Hz bytes on the V8: the configurator offers them, but
  neither has been read from this mouse.

## Product-id ownership

`0xf5f7` joins `SCYROX_PRODUCT_IDS`, so Pulsar's catch-all `0x3554` claim and
the Lamzu Atlantis client both leave it to the Scyrox client.

## Validation

- `npm run build`: passing.
- `npm test`: 2,745/2,747 passing. The two failures are Corsair tests that
  match a comma-grouped number (`18,000`) and fail under a French locale,
  where `toLocaleString` groups with a space; this change does not touch
  them.
- `npm pack --dry-run`: 900 files.
