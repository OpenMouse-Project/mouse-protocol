# Corsair SCIMITAR RGB ELITE fixtures

Reference material for `src/corsair/bragi.ts` and `src/drivers/corsair/bragi-hid.ts`.
From a wired SCIMITAR RGB ELITE (USB `0x1b1c:0x1be3`, firmware 1.2.21 as iCUE
reports it), captured 2026-10-15: iCUE on Windows 11 in a virtual machine with the
mouse passed through to the guest, USB traffic recorded with usbmon on the Linux
host. The iCUE build is the one Corsair served on that date; its version was not
recorded. No serial numbers or personal data are included; the other devices on the
bus, the pointer and keyboard interfaces, and the lighting stream were left out.

| File | Trust | What it is |
|-|-|-|
| `properties.hex` | Vendor capture | 219 request/reply pairs on the vendor interface (interface 1, EP `0x04` OUT / `0x84` IN): the connect-time GETs iCUE sends (`01 02 03 07 11 12 13 14 4f 50 51`), DPI and polling-rate, brightness and angle-snapping SETs, with their replies. `src/corsair/bragi-scimitar.test.ts` re-encodes every request byte for byte. |
| `usb-descriptors.txt` | Vendor capture | The four HID interfaces, their endpoints, and the report descriptors in hex. Interface 1 is vendor page `0xFF42`, usage `0x01`, 128-byte input and output reports with no report id. Interface 2 is `0xFF42`, usage `0x02`, input only. |

## What differs from the IRONCLAW

- Reports are **128 bytes**, not 64 (the descriptor says so). The codec takes a per-mouse
  `packetSize`; the IRONCLAW entry keeps 64.
- Replies are the same shape: `[slot] [command] [status] [value, LE]`, here slot 0 on
  the cable. Status `05` means unsupported (e.g. battery on this wired mouse).
- Extra properties that answered a GET: `02` brightness, `07` angle snapping, `4f`
  active DPI stage.

## Checked on the real mouse

With iCUE closed, the mouse in hardware mode (`GET 03` = 1) and direct HID access on
Linux, one unit:

- Every GET in `properties.hex` answers with status `00`; `GET 21`/`22` return the live
  DPI, which iCUE itself never reads.
- A live DPI SET (`21`/`22`) is acked and reads back, **and is lost on an unplug and
  replug**. The mouse falls back to the stored value of the active stage.
- DPI range, probed with SET on X: 100 and 18,000 are acked ok; 50, 99, 18,001, 20,000,
  26,000 and 65,535 are acked with status `01` (invalid value) and change nothing.
- Polling rate SET `1`/`2`/`3`/`4` = 125/250/500/1000 Hz. The mouse **re-enumerates on
  USB** right after the ack, so a read-back needs the new device. The value is stored:
  it survived that reset and an unplug.
- Brightness (`0`–`1000`, tenths of a percent; iCUE's steps are 0/33/66/100 %) and angle
  snapping (`0`/`1`) are stored across an unplug too.
- `GET 4f` follows the mouse's own DPI button (stage 1 → 2 read 0 → 1 with DPI 800 → 1500)
  and kept its value through a replug and through the polling-rate reset. `SET 4f`
  accepts `0`–`4` (status `00`) and rejects `5` (status `01`).
- Lift-off distance (`06`): `SET 06` accepts `2` (Low), `3` (Medium), and `4` (High)
  with read-back matching; `0`, `1`, `5`, and `6` return status `01` (invalid value).
- Onboard profile resources (`0x0d` open handle, `0x09` probe size, `0x08` read,
  `0x06`/`0x07` write/continue-write, `0x05` close handle): resource `0x000f` lists the
  three onboard profiles (`0x0007`, `0x0008`, `0x0009`); each profile header holds its
  name, settings resource id (magic `0xd43d`: enabled DPI stage mask `0x1f`, per-stage
  X/Y DPI `0x23`–`0x2c`, stage RGB colours `0x2f`–`0x33` in `0x00RRGGBB`, Sniper stage
  `0x2d`/`0x2e`/`0x34`), and hardware lighting list id (magic `0x6c69`, e.g. `0x6d99` →
  layer `0x6d72`).
- Hardware lighting layers (`0x6d72`):
  - **Static** (magic `0x207e`): `7e 20 01 00 00 00 01 <opacity 0–100> <B> <G> <R> <zoneCount> <zoneIds...>`
    — verified `B, G, R` byte order on hardware (`ff 00 00` = Blue, `00 ff 00` = Green,
    `00 ff ff` = Yellow).
  - **Spectrum / Rainbow** (magic `0xa402`): `02 a4 <speed 1–3> <dir 0x04> 00 00 00 <zoneCount> <zoneIds...>`.
  - Writing the layer resource in place, verifying read-back, and toggling `mode` (`2 → 1`)
    reloads the hardware lighting immediately while keeping the mouse in hardware mode.
  - Zones `0` (Logo), `1` (Scroll wheel), and `2` (Front) follow the hardware layer
    (`0x6d72`) live and persist across USB power cycles. Zone `3` (12-button Side
    keypad) is **not** driven by `0x6d72` on `mode 2 → 1` or on cold boot: if
    `0x0049` (`profileIndicatorColor`) is present in `0x6d9a`, firmware 1.2.21 forces
    LED `3` to solid red regardless of value (even when set to pure green `0x0000ff00`
    and cold-booted via USB unplug/replug). Once `0x0049` is stripped from `0x6d9a`,
    LED `3` boots off on cold USB power-up instead of stuck red, and retains whatever
    colour was last written to the direct framebuffer (`0x0001`, 15-byte planar
    `RRRRR GGGGG BBBBB`) before returning to hardware mode. The driver strips `0x0049`
    once and paints LED `3` via `0x0001` during `mode 2 → 1`, giving the 12-button
    Side keypad independent Static/Off colour control in hardware mode.

## What the driver does with it

It adds the mouse to the Bragi table and reads name, firmware, mode, DPI X/Y, polling
rate, lift-off distance, angle snapping, brightness, active stage, the active onboard
profile's DPI stages and colours, and its hardware lighting layers. In hardware mode
(`GET 03` = 1), it writes and verifies via read-back: live DPI X/Y, active DPI stage,
lift-off distance, angle snapping, global lighting brightness (`0x02`), and onboard
hardware lighting layers (`Off`, `Static` `#rrggbb`, `Spectrum` speed `1–3`, and
per-zone enablement for Logo, Scroll wheel, and Front). The 12-button Side keypad
(`0x0001` framebuffer) is write-only and retained in memory without colour read-back.
Polling rate remains read-only (writing `0x01` re-enumerates USB).

## Not captured, or not understood

- **Property `03`** (mode) is read as `1` = hardware, `2` = software like the IRONCLAW
  table says. iCUE writes `2`, `1`, `2` at connect; why is unknown.
- **`14`** replies `00 01 04` and **`50`/`51`** reply `3`/`1` (or `0` on another unit);
  their meaning is unknown and the codec does not name them.
- **Onboard profile / key-assignment writes.** Full DPI-stage edits, profile
  switching, and 12-button side keypad key remaps (`0x6d70` / `0x6d62`–`0x6d6f`) are
  not yet implemented (only removing `0x0049` from `0xd43d` and editing `0x6d72`
  hardware lighting layers are written today).
- **Direct software lighting streaming.** The driver uses one-shot `0x0001` direct
  frames (`08 06 00 0f` followed by five R, five G, five B bytes) during `mode 2 → 1`
  reloads to paint LED `3` in hardware mode, rather than continuous software-mode
  RGB streaming.
- **Other variants.** Only the wired `0x1be3` was exercised. The wireless SCIMITAR models
  and receivers are not covered.
- Whether the same properties behave identically at other firmware versions.
