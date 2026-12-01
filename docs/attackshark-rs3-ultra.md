# Attack Shark RS3 Ultra

The RS3 Ultra uses the shared CompX report-8 transport at VID `0x3554`.
OpenMouse routes its Attack Shark HID identity to a separate Attack Shark
profile instead of applying the Scyrox product catalog, even though the wired
and receiver product ids overlap Scyrox's:

| Connection | VID:PID | HID product name |
| --- | --- | --- |
| Wired | `3554:f515` | `RS3 Ultra` |
| 2.4 GHz receiver | `3554:f517` | `ATTACK SHARK Mouse` |

The receiver string is generic and the PID is shared, so the UI keeps the
receiver name generic. The driver reuses `LamzuAtlantisHidClient` for the CompX
packet transport, checksums, flash fields, and sensor-3955 DPI records. The
wired descriptor confirms the RS3 Ultra profile: 52,000 DPI at 1-DPI
increments and the five published lift-off heights (0.7, 0.9, 1.2, 1.4, and
1.6 mm). The owner has confirmed DPI and polling-rate reads and writes through
OpenMouse on both connections. Since the receiver does not identify the model,
its DPI ceiling, DPI step, and lift-off settings remain conservative/unclaimed.
The manufacturer lists dual 8,000 Hz polling and those sensor specifications
on the [official product page](https://attackshark.com/products/rs3-ultra-carbon-fiber-gaming-mouse).

This profile intentionally does not enable Scyrox-only angle tuning, factory
restore, sleep mirroring, performance mode, or 20K sensor-FPS controls. It
also hides debounce, onboard profiles, DPI-stage colors, and button remapping
until their read/write behavior is verified on this profile. Macros, RGB, and
other advanced sensor controls are not yet implemented here.

The existing Attack Shark client covers other OEM families (`0x1d57`,
`0x25a7`, and `0x373e`). This CompX path is registered alongside those
families, with the HID product name and collection shape disambiguating it
from Scyrox and other `0x3554` devices.
