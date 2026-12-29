# A4Tech Bloody R90 Plus (`09da:56dc`)

Hardware verification notes captured on a real **A4Tech Bloody R90 Plus** (2.4 GHz wireless receiver) on Windows 11 using USBPcap + Chrome WebHID.

## USB / HID Identity
- **VID:PID:** `0x09da:0x56dc`
- **Product Name:** `"USB Device "`
- **Vendor Collection:** `usagePage: 0xff30`, `usage: 0x0040`, Input Report `7`, Feature Report `7`
- **Report Length:** `72` bytes (report ID `0x07` + `71` payload bytes)

## Measured Frames

### Identification (`0x1f`)
```text
TX: 07 1f 00 ... (72 bytes)
RX: 07 1f 00 00 00 00 00 00 00  22 40 00 d1 00 00 00 0f  00 ...
```
- `reply[9]` = `0x22` (flags)
- `reply[10..11]` = `0x0040` LE (configuration family, matching HID `usage: 0x40`)
- `reply[12]` = `0xd1` (firmware revision)

### Flash Page `0x1f` Read (`0x25` unlock + `0x02` memory read)
Unlocking with `A4TECH_UNLOCK_PAYLOAD` (`07 25 00 00 52 49 18 22 01 ...`) enables `0x02` reads of flash page `0x1f` (128 × uint16 LE = 256 bytes, returned 32 words per 72-byte reply):
```text
TX: 07 02 00 1f 00 1c 00 ...
RX: 07 02 00 1f 20 1c 00 00
    a4 a4 ff ff 1a 04 d1 4a   // w[0]=0xa4a4, w[1]=0xffff, w[2]=sum(0x041a), w[3]=weighted(0x4ad1)
    00 00 00 00               // w[4]=mode, w[5]=activeSlot (0..4)
    73 00 73 00 00 00         // slot 0: 5000 DPI (0x73)
    68 00 68 00 00 00         // slot 1: 4500 DPI (0x68)
    24 00 24 00 00 00         // slot 2: 1600 DPI (0x24)
    2e 00 2e 00 00 00         // slot 3: 2000 DPI (0x2e)
    73 00 73 00 00 00         // slot 4: 5000 DPI (0x73)
    ...
    02 00 43 00               // w[30]=pollingCode (0x02=500Hz, 0x04=250Hz, 0x08=125Hz), w[31]=0x0043
```

### Live Config (`0x0d`) and Persistent Flash Write (`0x2f`)
1. Live RAM update: `07 0d 00 00 00 00 00 00 <mode> <activeSlot> <codeX> <codeY> 00 <pollingCode>`
   - CPI encoding (BC3332-S / PMW3325, ~43 CPI/step): `code = max(1, round(dpi / 43) - 1)`
   - Verified polling codes: `0x02` = 500 Hz, `0x04` = 250 Hz, `0x08` = 125 Hz
2. Unlock flash: `07 20 00 00 00 00 00 01`
3. Write 8 × 32-byte chunks (`07 2f 79 1f <wordOff> 80 00 00 <32 bytes>`) with `w[0..1] = 0xffff` and recomputed `a4techBlockChecksums(words)` in `w[2..3]`:
   - 500 Hz checksum: `(0x041a, 0x4ad1)`
   - 250 Hz checksum: `(0x041c, 0x4b0d)`
   - 125 Hz checksum: `(0x0420, 0x4b85)`
4. Commit marker: `07 2f 01 1f 00 00 00 00 a4 a4`
5. Apply config: `07 13 00 00 80 00 00 00 c3`
6. Lock flash: `07 20 00 00 00 00 00 00`
7. Read the page back and compare it with the written words. On a mismatch or a failed transfer the original page is written back, with up to five attempts. If the receiver is gone by then, the original page is written back the next time the mouse is read in the same session.

### Key Response / Debounce (`0x0c` and profile block `0x2000..0x224f`)
Captured in `BloodyR90Plus(Naraka).pcapng` (`1 ms` ↔ `5 ms`):
- Profile block spans **592 words** (`0x2000..0x224f`, 37 × 16-word chunks via `07 2f 79`), using the same `0xa4a4` marker and dual 16-bit checksums (`w[2]` sum, `w[3]` weighted sum from word 4):
  - `1 ms` (`w[6] = 0x0001`): `w[2] = 0xf0b3`, `w[3] = 0x9774`
  - `5 ms` (`w[6] = 0x0005`): `w[2] = 0xf0b7`, `w[3] = 0x978c` (`+4` sum, `+24` weighted)
- Flash write sequence:
  1. Unlock flash (`07 20 00 00 00 00 00 01`)
  2. Write 37 chunks (`07 2f 79 20 00 80 00 00 ...` through `07 2f 79 22 40 80 00 00 ...`)
  3. Commit marker (`07 2f 01 20 00 00 00 00 a4 a4`)
  4. Lock flash (`07 20 00 00 00 00 00 00`)
  5. Read the block back and compare it, with the same restore as page `0x1f`
  6. Live RAM update (`07 0c 00 00 00 00 00 00 00 80 <ms> 00`)
- Exposed via `readStatus().debounceMs` and `setDebounceTime(ms)` (`1..18 ms`).

### Passive Battery Telemetry (`IN Report 7`, types `0x09` and `0x19`)
Verified against both live captures (`BloodyR90Plus(Naraka)2.pcapng` / Chrome WebHID) and `BloodyWorkShop8.exe` (`TiomHidThreadId7M::Execute` `VA 0x0043DC38` → `Sys_battery::ProcessReport` `VA 0x00459128`):
- There is **no** on-demand Feature report for battery. Enabling Interrupt IN Report 7 via `07 09 00 00 00 00 00 00 01` causes the receiver to push passive `07 09` (packed 32-bit) or `07 19` (extended 6-byte) reports on wake/power-on and USB cable plug/unplug.
- Packed `07 09` layout (`raw = u32le(report[2..5])`, `dev = report[6] & 0x0f`, `1 = mouse`, `2 = keyboard`):
  - `factoryAdc = raw & 0x3ff` (`0x3ff` = uncalibrated; default `refAdc = 976` / `0x3d0` for A7127/SN8F22E83B R-series)
  - `stableAdc = (raw >>> 10) & 0x3ff`
  - `runningAdc = (raw >>> 20) & 0x3ff`
  - `usbPlugged = (report[5] & 0x80) !== 0`
  - `chargeDone = (report[5] & 0x40) !== 0` (active-low charging: `0x80` = Charging capped at 99%, `0xc0` = Full 100%, `0x00`/`0x40` = Discharging)
- Voltage conversion: `volts = (adc / refAdc) * 4.2`, mapped to `0..100%` via the 101-entry `T1_DISCHARGE` (`VA 0x01613DE4`) and `T2_CHARGE` (`VA 0x01613F78`, evaluated at `volts - 0.01`) lookup tables. A result above 4.3 V is not a cell voltage, so `voltageMv` is `null` then; both captures below are such readings, taken with a full battery.
- Measured live frames:
  - `07 09 ff fb ff 7f 01` → `Discharging` (`usbPlugged=0, chargeDone=1, stable=1022, running=1023`, `100%`)
  - `07 09 ff fb ff bf 01` → `Charging` (`usbPlugged=1, chargeDone=0`, `99%`)

### Button Remapping & Onboard Macros (Oscar Flash Image `0x2000..0x2700`)
Verified against `BloodyWorkShop8.exe` (`Oc_major::Compile` `VA 0x00619B60`, `Oc_assembler::AssembleLine` `VA 0x0060CA14`, `Iom_flash::WriteOscarFlash` `VA 0x0043B1E8`) and live `07 05` bounds (`startAddr = 0x2000`, `endAddr = 0x2700`, `1792` words):
- Header `w[0..15]`: `w[0] = 0xA4A4` (written last), `w[2..3]` dual 16-bit checksums over `w[4..N-1]`, `w[4] = ((P - 1) << 8) | activeProfile`, `w[5]` options, `w[6] = debounceMs`, `w[7]` mouse button root table, `w[8]` wheel root table, `w[9]` keyboard root table (`N = w[9] + P`), `w[10]` backlight, `w[11]` 22-word shoot table, `w[12] = 0xFFFF`. After a factory reset, entries 1 to 3 of the shoot table are `0xC000 | wordOffset` pointers to macros of 8, 12, and 16 words at the end of the bytecode pool, so they move with the image (`captures/a4tech-bloody-r90-plus/factory-reset.json`).
- Each profile stores `24 × 2` words (`[press, release]`): `0x262E` (`Disabled`), inline 16-bit Oscar opcode (`0x25xx`/`0x24xx` mouse, `0x21xx`/`0x20xx` key, `0x23xx`/`0x22xx` modifier, `0x34xx`/`0x30xx` consumer media, `0x2624..0x262A` DPI/Profile), or `0xC000 | wordOffset` pointing into the bytecode pool starting at `w[0x10]` (`0x2010`), terminated by `0x262F`.
- Physical R90 Plus button slots (`keyMask = 0x071F`): `0` Left, `1` Right, `2` Middle, `3` Back, `4` Forward, `8` Button 1, `9` Button N, `10` Button 3. A factory reset assigns DPI +, DPI -, and Cycle Profiles to the last three.
- Macro modes: `once` (`[...body, 0x262F]` / `0x262E`), `hold` (`[...body, rgoto(-L), 0x262F]` / `0x262D`), `toggle` (`[0x2621, ...body, rgoto(-L), 0x262F]` / `0x262E`), delays encoded as `0x2701..0x27FF` (seconds) + `0x2801..0x2BE7` (milliseconds).
- Exposed via `readStatus().buttonMappings` / `buttonOptions` / `defaultButtonMappings`, `setButtonMapping()`, `getMacros()`, `setMacro()`, and `clearMacro()` (`ui.aresonMacros = true`).
