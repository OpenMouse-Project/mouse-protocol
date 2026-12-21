# Pulsar X2H Mini Wireless on the 4K receiver

Hardware results for `PulsarHidClient` on a Pulsar X2H Mini Wireless through
its 4K receiver, tested 2026-12-03 with `@openmouse/protocol` 0.66.0.

## Identity

- Receiver: `3554:f509`, product string "Pulsar 4K Wireless Receiver".
- Handshake: CID `0x06`, MID `0x0D`, dongle type 0. The driver names the
  mouse "Pulsar X2H Mini Wireless" from the Nordic MID table.
- Firmware as reported by the driver: "Mouse v2.18; Dongle v2.21".
- Host: Linux, driven through hidraw by a WebHID-shaped wrapper (Mouse CTRL),
  not a browser.

## Written, read back and restored

Each setting was read, changed to the second value, read back, then set to
its original value and read back again. All passed.

| Setting | Values |
|---|---|
| Motion Sync | off / on |
| Angle snapping | off / on |
| Ripple control | off / on |
| Performance mode | off / on |
| Lift-off distance | Medium / High |
| Debounce | 3 / 4 ms |
| Polling rate | 1000 / 2000 Hz |
| DPI (active stage) | 400 / 450 |

A read through a separate driver afterwards showed the mouse's four DPI
stages and their colors unchanged.

## Not tested

- The cable (`3554:f507`) and the 1K receiver (`3554:f508`).
- 4000 and 8000 Hz polling, sleep timeout, button remapping and the receiver
  LED.

## Notes from a separate driver on the same mouse

Mouse CTRL's own Pulsar Nordic driver (same 4K receiver) found that stage
values and colors write and persist in every slot, but the stage count
(`0x02`) and the active-stage byte (`0x04`) store and read back without the
mouse acting on them; the mouse overwrites both on reconnect. `0x04` follows
the DPI button, so it reports the live stage. Changing either probably needs
a command Pulsar Fusion sends that has not been captured.
