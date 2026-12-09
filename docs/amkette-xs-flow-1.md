# Amkette XS Flow (first generation)

The first-generation Amkette XS Flow (Bluetooth name `AMK XS Flow1`) is a
different chip and firmware from the XS Flow 2 Speed (`0x04F3`, see
`amkette-xs-flow-testing.md`). Amkette publishes no configurator for it, so its
command protocol is unknown. Everything below comes from one owned unit on
macOS, observed listen-only, apart from a single write probe (one output report,
described under Bluetooth GATT below) that changed nothing. The driver itself
never writes.

`src/amkette/xs-flow.ts` holds the identity and the one decoded event;
`src/drivers/amkette/xs-flow-hid.ts` (`AmketteXsFlowHidClient`) is a
listen-only driver for the receiver. It sends no output or feature reports and
has no setters, because probing an unknown command channel could unpair or
damage the mouse.

## Identity and connection paths

| Path | VID | PID | Product string | Vendor collection |
| --- | ---: | ---: | --- | --- |
| 2.4 GHz receiver | `0x32C2` | `0x0066` | `2.4G Wireless` | usage page `0xFFB5`, usage `0x01` (interface 1) |
| Bluetooth LE | `0x32C2` | `0x6621` | `AMK XS Flow1` | none |

On the receiver's interface 1 the vendor collection declares report `0xB5`
with a 7-byte input and a 7-byte output:

```text
06 b5 ff 09 01 a1 01 85 b5 09 02 15 00 26 ff 00 75 08 95 07 81 02
09 02 15 00 26 ff 00 75 08 95 07 91 02 c0
```

The same interface carries the pointer report `0x02`: buttons (8 bits: left,
right, middle, back, forward), X/Y as 12-bit values packed into 3 bytes, wheel
(int8) and AC pan (int8).

Over Bluetooth LE the mouse exposes only pointer (`0x01`), keyboard (`0x02`),
consumer (`0x03`) and system (`0x04`) reports and no vendor collection. The
driver still recognises it (product id `0x6621`) for pairing status and the
battery hint, but it reports no DPI.

## Observed input reports (receiver, report `0xB5`)

Shown with the report id first.

- `b5 66 bc 2f 2c e0 40 NN` arrives on every press of the mouse's DPI button.
  `NN` is the new DPI stage, 0-4 = 400, 800, 1600, 2400, 3200 DPI; 1600
  (stage 2) is the default. Five presses from the default gave 3, 4, 0, 1, 2.
- `b5 67 bc 2f 2c e0 40 00` arrives at wake or reconnect and around other
  activity, with constant bytes. Its meaning is unknown and the driver ignores it.

Bytes 2-6 (`bc 2f 2c e0 40`) were the same in both reports and look like a link
or device id; the decoder does not check them, since another unit may differ.

No battery, polling rate or settings data was ever seen.

## Driver behaviour

- Shown as Amkette XS Flow over the 2.4 GHz receiver, with the five fixed DPI
  stages.
- The active stage is unknown until the DPI button is pressed: the mouse does
  not report its stage on connect, only on change. Until then the status has no
  `activeDpiStage` and `dpi` is 0.
- Battery, polling rate, lift-off and every other setting are not shown. The
  DPI stage can only be changed with the mouse's own button.

## Unknown

- The meaning of the `0x67` report and of bytes 2-6.
- The command protocol behind the 7-byte output report `0xB5`. Apart from the
  one probe above, nothing has been sent to it, and nothing more should be until
  a capture of a vendor tool exists.
- Whether other units report the same constant bytes.

## Pairing

The driver also claims the Bluetooth device (`0x6621`) so the mouse shows up
when paired that way; it reports no DPI there. The receiver never says when the
mouse leaves it, so the receiver and Bluetooth clients share one "last heard
from" link: the Bluetooth device appearing marks the receiver idle, and any
receiver report (movement, a DPI press, the `b5 67` link report sent on
switching back) makes it current again. The DPI stage is forgotten on each
switch, since presses made on the other pairing are not heard.

## Bluetooth GATT (read-only survey)

Device Information names the chip vendor as Beijing OnMicro Electronics
(hardware `S201x/S202`, software `SVN13562_V121`, PnP ID `02 c2 32 21 66 01 00`:
the PID 0x6621 matches OnMicro's OM6621). Battery Service reports the level
(95% when read). The other services are a Nordic-style Secure DFU service
(`FE59`, control point `8EC90001…`, packet `8EC90002…`): firmware update,
never to be written; and a vendor service `2EB70001-C5F5-4F60-9FB8-838830DAEA50`
whose one characteristic (`2EB70002…`) is read/notify only. So Bluetooth offers
no settings channel. On the receiver, sending the mouse's own DPI event back
(`b5 66 bc 2f 2c e0 40 01`) changed nothing (the receiver answered with `b5 67`).
