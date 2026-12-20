# Darmoshark M5 V2 (`dms_v2`)

The Darmoshark M5 V2 (Nordic nRF54L + PixArt PAW3950) uses Darmoshark's `dms_v2`
64-byte vendor protocol over HID usage page `0xFF0A`, usage `0x0001`, with
unnumbered input and output reports (`reportId = 0`).

| Connection | VID:PID | USB release | Reported product string |
| --- | --- | --- | --- |
| 2.4 GHz 8K receiver | `1915:0801` | `0x0119` | `8KPL Receiver` (mfg `MOJI`) |
| USB-C cable / paired ID | `1915:0808` | — | `Darmoshark M5 V2` |

On Windows (`HidP_GetCaps`), the `1915:0801` receiver exposes four USB
interfaces:
- `MI_00`: boot mouse (`0x0001:0x0002`, 8-byte input)
- `MI_01`: keyboard (`0x0001:0x0006`, 9-byte input, 2-byte output)
- `MI_02`: consumer control (`0x000C:0x0001`) and system control (`0x0001:0x0080`)
- `MI_03`: vendor configuration channel (`0xFF0A:0x0001`, 65-byte input/output
  including leading report ID `0`, no feature reports)

## Packet framing

Every command and response is 64 payload bytes under report ID `0`:

- `byte[0]`: command family (`0x00` version, `0x01` status/power, `0x02` profile,
  `0x03` button mapping, `0x04` sensor/system, `0x0A` save). Bit 6 (`0x40`)
  routes a command through the wireless receiver to the paired mouse; mouse
  replies echo `byte[0] | 0x40`.
- `byte[2]`: `0x80 | length` on requests.
- `byte[3]`: subcommand opcode.
- `byte[4..62]`: command payload.
- `byte[63]`: checksum `(0xA1 - (sum(bytes[0..62]) & 0xFF)) & 0xFF`.

## Captured hardware fixtures

Measured read-only transactions on `1915:0801` (`8KPL Receiver` v1.1.9 paired
to `1915:0808` Darmoshark M5 V2 v1.0.6):

- **Receiver handshake while mouse is asleep**:
  - TX: `0100810100...001e`
  - RX: `0100870300061519080800...00d2`
  - `byte[2]=0x87, byte[3]=0x03, byte[4]=0x00` indicates the mouse is asleep
    while still reporting `maxPollingRateCount = 6` (`byte[5]`) and paired ID
    `1915:0808` (`bytes[6..9]`).
- **Receiver handshake while mouse is awake**:
  - TX: `0100810100...001e`
  - RX: `0100990101061519080800480001ee02ee0205000603ff020505020600...0077`
  - Online (`byte[4]=1`), 6 polling rates (`125..8000 Hz`), paired `1915:0808`,
    discharging (`byte[10]=0`), 72% battery (`byte[11]=0x48`), profile 1
    (`byte[12]=0`), stage 2 (`byte[13]=1`) at `750` DPI (`0x02ee`).
- **Receiver & mouse firmware versions**:
  - Unrouted `00008100...20` -> `0000a600007d00001901...15190808...1b` (`v1.1.9`)
  - Routed `40008100...e0` -> `4000a600f07d00000601...15190808...8a` (`v1.0.6`)
- **Sensor / DPI block (`44008101...db`)**:
  - RX: `4400b6010000010102010001000103100e100eee02ee0200...00ff00ff00ff00ffffff00...0086`
  - Motion Sync on (`byte[6]=1`), three-way Esports power mode across `byte[7]`
    (`fullSpeedMode`) and `byte[8]` (`maxSpeedMode`: `[0,0]` = `Off`,
    `[1,0]` = `Esports Mode`, `[0,1]` / non-zero `byte[8]` =
    `Overclocked Gaming Mode`), LOD Medium (`byte[11]=1`), angle `0°`
    (`byte[12]=0`), active stage index `1` (`byte[13]=1`), enabled mask `0x03`
    (2 stages: `3600` and `750` DPI).
- **System block (`44008303...d7`)**:
  - RX: `440099033c003c0006040101010100010000f00100...0049`
  - Sleep `60 s` (`0x003c`), BLE sleep `60 s`, polling wire code `0x06`
    (`8000 Hz`), debounce `4 ms`, plus pass-through wake/RF flags at bytes
    `10..19` preserved on `04 .. 90 04` writes.
- **Per-button reads (`43008203<idx>`)**:
  - Indices `0, 1, 2, 3, 4, 10, 11` return `43 00 86 03 <idx> <4-byte action>`:
    Left (`0100f000`), Right (`0100f100`), Middle (`0100f200`), Forward
    (`0100f400`), Back (`0100f300`), Scroll Up (`0100f801`), Scroll Down
    (`0100f8ff`).
