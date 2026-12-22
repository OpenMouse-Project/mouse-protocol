# Redragon M933-ULT

CompX report-8 wireless gaming mouse using the OM76 optical sensor on shared
vendor ID `0x3554`.

## Identity

| Path | VID:PID | Verified | Notes |
| --- | --- | --- | --- |
| 2.4 GHz 8K receiver | `3554:fb35` | Yes | HID product `2.4G Wireless 8K Receiver`, manufacturer `Compx`, config interface `0xff02:0x0002` (IF 1). |
| Wired USB-C | `3554:fb36` | Yes | HID product `3-mode mouse`, manufacturer `Compx`, config interface `0xff02:0x0002` (IF 1). |

Command `0x01` handshake on `3554:fb35`:

- Reply: `08 01 00 00 00 08 17 2f 00 00 17 2f 05 00 00 00 b3`
- CID: `0x17` (23), MID: `0x2f` (47), type: `0x05` (wireless 8K receiver)
- The driver asks before every operation on the receiver. Any other CID/MID, or
  no answer, is refused: another mouse may use a different DPI encoding.

## Firmware and Telemetry (observed on `3554:fb35`)

- Mouse firmware (`0x12`): `02 11` (`v2.11`)
- Receiver firmware (`0x1d`): `02 01` (`v2.01`)
- Battery (`0x04`): `3c 00 0f 61` (60%, not charging, 3937 mV)
- Active profile (`0x0e`): `00`

## OM76 DPI Encoding

Stored in the legacy four-byte `0x55`-checksummed flash records at offsets
`12..31` (5 stages):

- `10..10,000 DPI` (step `10`): `dpiEx = 0x00`, `raw = dpi / 10 - 1`
- `10,100..30,000 DPI` (step `100`): `dpiEx = 0x22`, `raw = dpi / 100`
- `30,200..45,000 DPI` (step `200`): `dpiEx = 0x33`, `raw = dpi / 200`

Note: the vendor Windows driver's `Config.ini` and flash write/read-back tests
on `3554:fb35` both support up to `45,000 DPI`.

## Hardware Round-Trips Verified (`3554:fb35` wireless & `3554:fb36` wired)

Every field below was read, written with a different value, read back to
confirm the change, and restored to its exact original bytes:

- Polling rate (offset `0`, wireless `3554:fb35`): `1000` (`01 54`) -> `125` (`08 4d`), `250` (`04 51`), `500` (`02 53`), `2000` (`10 45`), `4000` (`20 35`), `8000` (`40 15`) -> restored `1000` (`01 54`)
- Polling rate (offset `0`, wired `3554:fb36`): `1000` (`01 54`) -> `125` (`08 4d`), `250` (`04 51`), `500` (`02 53`), `1000` (`01 54`) -> restored `1000` (`01 54`)
- Lift-off distance (offset `10`): `0x01` (1 mm, `01 54`) -> `0x02` (2 mm, `02 53`) -> `0x03` (`03 52`) -> restored `0x01` (`01 54`)
- Debounce (offset `169`): `8` -> `10` (`0a 4b`) -> restored `8` (`08 4d`)
- Motion sync (offset `171`): `1` -> `0` (`00 55`) -> restored `1` (`01 54`)
- Sleep timeout (offset `173`): `180 s` (`12 43`) -> `60 s` (`06 4f`) -> restored `180 s` (`12 43`)
- Angle snapping (offset `175`): `0` -> `1` (`01 54`) -> restored `0` (`00 55`)
- Ripple control (offset `177`): `0` -> `1` (`01 54`) -> restored `0` (`00 55`)
- High performance (offset `185`): `1` (`01 54`) -> `0` (`00 55`) -> restored `1` (`01 54`)
- OM76 DPI stage 5 (offset `28`): `3200` (`3f 3f 44 93`) -> `10` (`00 00 00 55`), `10000` (`e7 e7 cc bb`), `10100` (`65 65 22 69`), `15000` (`96 96 22 07`), `26000` (`04 04 66 e7`), `30000` (`2c 2c 66 97`), `30200` (`97 97 33 f4`), `32000` (`a0 a0 33 e2`), `45000` (`e1 e1 33 60`) -> restored `3200` (`3f 3f 44 93`)
- Wired `3554:fb36` telemetry: `0x04` battery `46 01 0f be` (70%, charging, 4030 mV), `0x12` firmware `02 11` (`v2.11`), `0x0e` profile `00`; command `0x01` returns status `1` (unsupported on cable, so the driver skips it when wired).

## Not Exposed

- **Angle tuning / factory reset:** not exercised on hardware and left disabled.
- **Lift-off code `0x03`:** the mouse stores it, but its height is unknown, so only
  1 mm (`0x01`) and 2 mm (`0x02`) are offered.
