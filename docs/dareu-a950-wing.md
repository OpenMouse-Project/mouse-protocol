# Dareu A950 Wing

The A950 Wing (`TM275D`) uses the same Jm protocol as the A950 PRO Mg. Packet framing, the checksum and the memory map are in
[dareu-a950-pro-mg.md](dareu-a950-pro-mg.md); this page lists what differs and
what was verified.

## Product IDs

| Product | VID:PID | Vendor model | Verified |
|---|---|---|---|
| A950 Wing, USB | `260D:1196` | `TM275D` | yes |
| 2.4G 8K receiver | `260D:1154` | `TM275DGDongle` | yes |

Dareu's web panel (`driver.dareu.com`, `allinone/products/1196/1196.json` and
`1154/1154.json`) names both products. Its pairing table lists four mice for
the `1154` receiver; the A950 Wing is the one that reports CID `10`, MID `13`.

## Differences from the A950 PRO Mg

From the vendor product file, each confirmed on hardware unless noted:

- DPI range 100 to 30,000 in steps of 50, with the same stage records and
  sensor-map identifiers (30,000 is `0x8857`).
- Polling rates up to 8,000 Hz over USB and through the receiver. 8,000 Hz is
  rate identifier `64`.
- Five buttons. There is no DPI button and no DPI indicator; the indicator
  records in memory still hold values and are ignored.

Observed on hardware, not described by the vendor panel:

- A refused command is answered with status byte `1` (reply byte 1) and has
  no effect.
- The receiver refuses its own firmware query (command `29`), so only the
  mouse firmware is reported.
- The profile switch (command `15`) is refused with target `0x81` and accepted
  with target `0x01`. Profiles 1 to 4 are accepted; a fifth is refused.

## Paired-mouse check

Because the `1154` receiver is shared between models, the driver reads the
device info (command `1`, length `8`) before every operation and continues
only for CID `10` / MID `13`. The vendor panel sends four random nonce bytes
with that command; an all-zero nonce returned the same CID and MID.

## Hardware verification

Retail A950 Wing, mouse firmware 2.18, on Windows 11, through the `260D:1154`
receiver and over USB (`260D:1196`). Both paths gave the same results:

- The command collection is `0xFF02:2` with 16-byte input and output report
  `8`, next to a `0xFF05:0` service collection.
- Status reads: battery, firmware, active profile, DPI stages, polling rate,
  sleep timeout and the five button records.
- Writes, each read back and then restored: polling rate (125, 2,000 and
  8,000 Hz), DPI stage value (900 and 30,000), active stage, stage count,
  sleep timeout, a side-button mapping and the profile switch.

Over USB the mouse exposes the same service and command collections as the
receiver, and the battery state reads as charging.

Firmware, reset, calibration, pairing and macro-write commands are not sent.
