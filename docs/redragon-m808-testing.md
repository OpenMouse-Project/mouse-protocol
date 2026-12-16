# Redragon M808 Storm (`04d9:fc5f`) test notes

One wired unit (part number M808W-RGB, `bcdDevice` 0x0120).

## Sources
- Static analysis of the vendor configuration tool: frame layout, DPI code
  table and effect bytes. No vendor files are included here.
- Settings memory read from the unit over hidapi before any write.

## Observed on hardware
- Read answers use `0x60 + addressHigh` in byte 3, like the M901 and M908:
  `02 08 2c 60 01 00 fa fa 00` at `0x002c`.
- hidapi (macOS): static colour and the five DPI stages written, read back and
  seen on the mouse.
- WebHID (Chrome, macOS): profile switching, DPI stages, polling rate and lighting effects changed
  from OpenMouse.
- Single Flash shows the chosen colour on this mouse, unlike the M908 table.

## Not covered
- Button remapping (layout not captured).
- Lighting speed and brightness (not exposed by this lighting path).
