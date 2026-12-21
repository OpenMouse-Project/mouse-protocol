# Corsair IRONCLAW RGB (wired)

**VID/PID:** `0x1B1C` / `0x1B5D`, firmware 3.24, bootloader 3.05.
Read over Linux hidraw on one physical mouse, 2026-12-04. No vendor software involved.

The wired model speaks the same NXP protocol as the NIGHTSWORD RGB (see
`../corsair-nightsword/PROTOCOL.md`), not Bragi like the IRONCLAW RGB WIRELESS.
The config interface is usage page `0xffc2`, usage 4, with a 64-byte feature
report on id 0.

## GET replies

First bytes only; the remaining bytes are zero except in the identity reply.

```
ident    0e 01 00 00 01 01 00 01 24 03 05 03 1c 1b 5d 1b 01
mask     0e 13 05 00 03
current  0e 13 02 00 01 06 40 06 40
lift     0e 13 03 00 00
snap     0e 13 04 00 00
d0       0e 13 d0 00 00 06 40 06 40 ff ff 00
d1       0e 13 d1 00 00 06 40 06 40 00 bf ff
```

## Writes checked through the driver

Each was confirmed with a separate readback outside the driver: active-stage DPI,
stage DPI, stage colour, active stage, stage count 1 and 3, lift-off Low / Medium /
High (raw 1 / 3 / 5), and angle snapping on / off.

## Differences from the NIGHTSWORD

- **Four slots, not six.** d4 and d5 answer GETs and their mask bits can be set,
  but a DPI written to them always reads back as 0, even 500 ms later. Enabling
  one leaves a 0-DPI stage, so the catalog lists 4 slots: Sniper plus 3 stages.
- **Lift-off read 0** before anything had written it. That is outside the 1-5
  range, so the driver reports it as unknown until a level is chosen.

## Not checked

- DPI near the 18,000 maximum, which comes from ckb-next.
- Polling-rate writes, which the driver does not offer.
- Whether live writes survive a power cycle. The NIGHTSWORD's do not.
