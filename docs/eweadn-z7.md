# EWEADN Z7

The Z7 uses the shared CompX report-8 transport at VID `0x3554`. OpenMouse
routes its EWEADN HID identity to a dedicated client while reusing the
existing Scyrox V8S control implementation. The wired and receiver product ids
overlap Scyrox's:

| Connection | VID:PID | HID product name |
| --- | --- | --- |
| Wired | `3554:f515` | EWEADN enumeration carrying the model token |
| 2.4 GHz receiver | `3554:f517` | `EWEADN 8K` (manufacturer `Compx`) |

The receiver string is generic and the PIDs are shared with Scyrox, so the
paired mouse identifies itself over the receiver. A raw WebHID capture of the
Z7 dongle showed command `0x01` returning CID/MID/type `0x29/0x08/0x05`. The
`0x29` CID is EWEADN's on this stack, MID `0x08` is the Z7, and type `0x05`
denotes the wireless 8,000 Hz link. OpenMouse uses the CID/MID pair to name
this receiver "EWEADN Z7"; an unanswered or unknown identity keeps the generic
"EWEADN Mouse". A wired enumeration whose USB name already carries the model
token ("EWEADN Z7") settles without a handshake; Scyrox's own claim of the
shared ids steps aside when the name reads EWEADN or Attack Shark, so the
registry stays first-match disjoint.

The EWEADN client reuses the Scyrox V8S profile for active stages, DPI stages,
colors, polling rate, sleep, motion sync, angle snapping, ripple control,
performance mode, angle tuning, lift-off height, button remapping, debounce,
profiles, turbo mode, and restore. The flash layout is the exception: a
2026-12-26 capture behind the `EWEADN 8K` dongle showed the Z7 stores its DPI
stages the way the 3950-family V8 does, not the way the V8S does:

- Six sealed legacy records at flash `12` (stride 4): 400, 800, 1600, 3200,
  6400, and 30000 DPI in 50-DPI steps. Every record's seal byte checks out
  (`0x55 - (xLo + yLo + flags)`).
- The 3955 records at flash `6912` (stride 6) read back blank (`0xff`).
  Reading stages through the V8S 3955 layout is what made the first live
  OpenMouse connection fail with "corrupt DPI stage from address 6912".
- Six sealed colour records at flash `44` (`[r, g, b, seal]`, stride 4),
  stage count `6` at flash `2`, and the active stage index at flash `4`.
- Firmware v3.01, battery 55%, polling-rate byte `1`, and the advanced fields
  (debounce, motion sync, sleep, angle snapping, ripple control, performance
  state, angle tuning) all present as sealed `[value, 0x55 - value]` pairs.

So the Z7 profile reads the legacy stage layout, exposes six stages, and caps
the DPI editor at 30,000 — the highest stored stage, and the same ceiling the
V8 catalog carries. The dual 8,000 Hz rate list stays as-is; the polling-rate
read path was already proven on hardware.

**Verification status.** The dongle enumeration, the config collection
(`0xFF02`/`0x02`, 17-byte reports, report id `0x08`), the handshake reply, and
the full read path (battery, profile, firmware, polling rate, stages, colors,
advanced fields) are confirmed on hardware by the 2026-12-26 capture. The write
path was hardware-swept the same day with every original value restored after
each test: polling-rate field (0), lift-off (10), debounce (169), sleep timer
(173), motion sync (171), angle snapping (175), ripple control (177), lights
off while moving (179), performance state (181), high performance (185), angle
tuning state (191), active stage (4), a legacy DPI stage record (12) and a
stage colour (44) all accepted sealed `writeFlashData` payloads and read back
the stored byte. The Z7 has no product page on eweadn.com, so the 30,000-DPI
ceiling rests on the capture alone; if a vendor tool later proves a higher one,
it is a one-line change in the driver spec. Any control that misbehaves on real
hardware should be corrected against a fresh capture (see `capture-z7.ps1` and
`capture-z7-flash.ps1` in the workspace used for the initial probe).