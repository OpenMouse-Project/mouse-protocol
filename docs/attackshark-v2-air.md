# Attack Shark V2 Air

The V2 Air uses the shared CompX report-8 transport at VID `0x3554`.
OpenMouse routes its Attack Shark HID identity to `AttackSharkCompxHidClient`
while reusing the existing Scyrox V8S control implementation. Its wired and
receiver product ids match the RS3 Ultra and Scyrox V8S:

| Connection | VID:PID | HID product name |
| --- | --- | --- |
| Wired | `3554:f515` | `V2 Air` |
| 2.4 GHz receiver | `3554:f517` | `ATTACK SHARK Mouse` |

On hardware (mouse firmware `v5.22`), the CompX `0x01` handshake returned:

- **2.4 GHz receiver (`3554:f517`):** `CID = 0x7c`, `MID = 0x13`, `type = 0x05` (wireless 8,000 Hz)
- **Wired (`3554:f515`):** `CID = 0x7c`, `MID = 0x13`, `type = 0x03` (wired 8,000 Hz)

OpenMouse uses the `0x7c / 0x13` CID/MID pair to identify the receiver as
"Attack Shark V2 Air" and matches the wired `"V2 Air"` product name directly.

Hardware testing over WebHID confirmed full status read-back on the 2.4 GHz
receiver (DPI, DPI stages, active stage, 2,000 Hz polling rate with live
sampling, 60% battery, firmware `Mouse v5.22`, lift-off distance, and the
`0x1b00` sensor3955 flash region). Both transports use the V2 Air's advertised
60,000 DPI ceiling (PAW3955MAX) with 2-DPI steps so values from 42,002 upward
round-trip cleanly through the halved sensor3955 encoding, along with dual
8,000 Hz polling rates and five lift-off heights (0.7, 0.9, 1.2, 1.4, and
1.6 mm).

Flash diffing against the official Attack Shark web configurator verified:

- `181`: Hunting Shark Competitive Mode (`performanceMode`, `0x00` / `0x01`)
- `185`: Sensor performance mode (`0x00` = LP, `0x01` = HP; `>= 2,000 Hz` or wired runs in automatic Corded mode)
- `225`: 20K FPS Scan Rate (`turboMode`, `0x00` / `0x01` — distinct from Scyrox V8S's flash `8`, independent of `181`)
- Command `0x16`: Long Distance Mode (`longRangeMode`, payload `[0x01, 0, ...]` / `[0x00, 0, ...]`)
- Commands `0x2d` (read) / `0x2c` (write): 3-LED wireless receiver status indication (`receiverLedModes`, 3 bytes `0x00` Off / `0x01` Connection Quality / `0x02` Battery / `0x03` Report Rate; absent over wired USB)
- Flash `0x4c` / `0x4e` / `0x50` / `0x52`: DPI Lighting Effect (`0x52` enable `0`/`1`, `0x4c` mode `1` Always On / `2` Breathing, `0x4e` brightness byte table for levels `1..10`, `0x50` speed `1..5`)

