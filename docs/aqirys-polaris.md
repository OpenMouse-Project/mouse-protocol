# AQIRYS Polaris (`25a7:fa0c` cable, `25a7:fa0f` receiver)

A 2.4 GHz / wired CompX mouse (PixArt PAW3335, 16,000 DPI, 1,000 Hz). It runs the
CompX OEM protocol of the Redragon M719RGB-PRO, M991 and M913, and is served by
`RedragonM719ProHidClient` with the `AQIRYS Polaris` model.

## Evidence

- **Captures**: USBPcap of the vendor software (v3.1, 2022-05-24) on Windows 11,
  mouse on its cable (`25a7:fa0c`), one file per action. Posted in
  OpenMouse-Project/openmouse discussion #1501. The receiver (`25a7:fa0f`) was
  plugged in but carried no vendor traffic.
- **Receiver reads** (`25a7:fa0f`, Windows, read-only: handshake and EEPROM reads
  only): the handshake with key `0x07` verifies, `0x03` reports online, `0x04`
  answers `06 00` (battery 6/10, not charging), and the EEPROM answers like the
  cable. With three stages enabled the table reads 400, 800, 1600 (`04`, `09`,
  `12`), then 3200, 8000, 10000, 16000 in the unused records. Cycling the DPI
  button 800 -> 1600 -> 800 -> 400 -> 800 changed only the active-stage byte at
  `0x0004` (1, 2, 1, 0, 1); the table did not move.
- **DPI edit**: editing the 800 DPI stage to 1000 in the vendor software changed
  only `0x0010`, from `09 09 00 43` to `0b 0b 00 3f` (read back over the
  receiver), the same bytes `aqirysPolarisEncodeDpiStage(1000)` produces. A second edit,
  to 6000 DPI, read back `47 47 00 c7`: code `0x47` from the M913 table with
  **hiByte 0** (the M913 encoder would write 1 above 5000). The packets
  themselves were not captured.
- **Writes over the receiver** (`25a7:fa0f`): with the vendor sequence (`0x03`
  ready check, `0x07` write, `0x08` read-back) a test value was written to an
  unused DPI stage (`0x0020`, 10000 -> 1200 -> restored) and to the lighting
  record (`0x00a0`, off -> steady -> restored). The mouse echoed each write,
  the read-back matched, and memory was byte-identical to a backup afterwards.
- **Vendor tool files** (`Cfg.ini`, `text.xml` in its install folder):
  `Sensor=0x3335`, `PSD=7,0,0,0` (the handshake key), `PID=0xFA0C`,
  `PID2=0xFA0B,0xFA0F` (0xfa0b is an extra receiver id, untested), `DM=7`
  stages, default stages 400/800/1600/3200/8000/10000/16000, `ShowMainEffect=1`,
  `ShowDpiEffect=0`, `ShowLOD=1`. Lighting effects listed: Steady, Respiration,
  Neon, Streaming, OFF.
- **Tests**: `src/drivers/redragon/polaris.test.ts` replays bytes from those
  captures: packet checksums, the handshake, the start-up EEPROM image, the
  lighting writes and the Forward-button write.

## What matches the M719 family

| item | Polaris |
|---|---|
| transport | feature report `0x08` out (17 bytes with id), input report `0x09` in |
| checksum | `0x55 - sum(bytes 0..15)`, and the same inline checksum on every EEPROM record |
| commands | `0x01` handshake, `0x02` driver online, `0x03` connect status, `0x04` battery/status, `0x07` write, `0x08` read, `0x09` restore defaults, `0x0a` unsolicited event |
| `0x0000` | polling rate `[v, 0x55-v]` (`01` = 1000 Hz, `02` = 500 Hz) |
| `0x0002` / `0x0004` | stage count / active stage |
| `0x000a` | `01 54` / `02 53` toggled by the software's "other" setting (meaning not confirmed) |
| `0x000c` | 8 DPI stage records `[code, code, hiByte, chk]` |
| `0x002c` | 8 stage colour records `[r, g, b, chk]` |
| `0x0060` | button matrix, 4 bytes per slot; Forward is slot 4 (`0x0070`) |
| `0x00a0` | lighting `[effect, r, g, b, speed, brightness, chk]`; effects seen: `00` neon, `01` breathing, `02` steady, `04` off |

## What differs

- **Handshake key**: the response is `[k+r1+r0, r2+2·r1, r3+3·r2, r0+4·r3]`. The
  captured pair `0f 48 24 36` → `5e b4 a2 e7` fits `k = 0x07`; Redragon's build
  uses `0x05`. The mouse answers CID/MID `0/0` to the 0x01 identification, so the
  driver picks the model from the product id.
- **DPI code**: every record in the start-up image decodes to a round number with
  the M913 sensor table (`09`=800, `12`=1600, `0a`=900, `17`=2000, `20`=2800,
  `00`=100, `bd`=16000), and not with the flat 50-step code (`17` would be 1200,
  `20` 1650). The 16,000 DPI record is `bd bd 00 db`, hiByte 0, so the Polaris
  encoder keeps hiByte 0; the M913 encoder would write 1.

## Not known yet

- **DPI writes**: only the stored results are known (1000 and 6000 DPI above),
  not the packets. Changing the DPI stage with the button produces only an
  unsolicited `0x0a` event (`01 01 61`).
- **Stage count**: `0x0002` holds the number of enabled stages (`01` in the
  cable capture, `03` on the owner's profile); the model's own maximum is not
  known, the client uses 5.
- **Buttons**: slots 5-9 hold records of types `02`-`07` (`04 28 03 26`,
  `02 01 00 52`, `07 00 00 4e`, `03 02 00 50`, `05 00 00 50`). Only the five mouse
  buttons are mapped.
- **Lighting**: the client offers Static, Breathing, Neon and Off (codes 2, 1, 0,
  4), which are the tool's Steady, Respiration, Neon and OFF. Its fifth effect,
  "Streaming", has never been captured (code probably 3) and is not offered.
- **Stages**: the mouse takes 7 (`DM=7`); this client handles the M719 family's 5.
- **Descriptor**: the collection holding input report `0x09` was not dumped. The
  client matches on report ids and usage pages, so it does not need it.

Nothing here has run on hardware yet: `verified` stays unclaimed until the
cable and the receiver are exercised in a browser.
