# Attack Shark RS3 Ultra

The RS3 Ultra uses the shared CompX report-8 transport at VID `0x3554`.
OpenMouse routes its Attack Shark HID identity to a separate Attack Shark
client while reusing the existing Scyrox V8S control implementation. The
wired and receiver product ids overlap Scyrox's:

| Connection | VID:PID | HID product name |
| --- | --- | --- |
| Wired | `3554:f515` | `RS3 Ultra` |
| 2.4 GHz receiver | `3554:f517` | `ATTACK SHARK Mouse` |

The receiver string is generic and the PID is shared with Scyrox, but the
paired mouse can identify itself over the receiver. A capture of the official
Attack Shark configurator showed command `0x01` returning CID/MID/type
`0x7c/0x0e/0x05` on the RS3 Ultra dongle. The configurator showed the RS3 Ultra
while making this exchange. OpenMouse now uses the CID/MID pair to name this
receiver as "Attack Shark RS3 Ultra"; an unanswered or unknown identity keeps
the generic name. Type `0x05` denotes the wireless 8,000 Hz link.

The Attack Shark client reuses the Scyrox V8S profile for active stages, DPI stages and
colors, polling rate, sleep, motion sync, angle snapping, ripple control,
performance mode, angle tuning, lift-off height, button remapping, debounce,
profiles, turbo mode, and restore. The user's screenshots show all four
configuration tabs available while connected wirelessly and the user reports
being able to change the settings. Prior diagnostics specifically confirm DPI
and polling-rate reads and writes on both connections; individual read/write
captures for every advanced control were not provided.

The wired descriptor and receiver handshake confirm the RS3 Ultra model, so
both links use the 52,000 DPI ceiling. The RS3 is advertised with 1-DPI
adjustments, but the shared 3955 encoder halves values
from 42,002 upward, so odd values in that range cannot be read back. OpenMouse
uses 2-DPI steps on the wired profile to prevent failed writes. The shared
profile includes the five lift-off heights (0.7, 0.9, 1.2, 1.4, and 1.6 mm).
The manufacturer lists dual 8,000 Hz polling and those sensor specifications
on the [official product
page](https://attackshark.com/products/rs3-ultra-carbon-fiber-gaming-mouse).

The driver retains the controls offered by the existing V8S profile without
displaying the Scyrox identity. Macros, RGB, and other controls not present in
those four tabs are not implemented here.

The existing Attack Shark client covers other OEM families (`0x1d57`,
`0x25a7`, and `0x373e`). This CompX path is registered alongside those
families, with the HID product name and collection shape disambiguating it
from Scyrox and other `0x3554` devices.

