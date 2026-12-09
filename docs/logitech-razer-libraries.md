# Logitech & Razer Open-Source Protocol Library Audit

This document records the GitHub protocol libraries surveyed for Logitech (especially Logitech Options / Options+) and Razer button remapping, what protocol knowledge was ported cleanly into `@openmouse/protocol`, and what still requires physical hardware verification.

## GitHub Libraries Surveyed

### Logitech / Logitech Options+
- **Solaar** (`pwr-Solaar/Solaar`, GPL-2.0) — HID++ 1.0/2.0 feature catalog (`hidpp20_constants.py`), full CID/TID/Keycode/Consumer/MouseButton tables (`special_keys.py`), `0x1B04` `ReprogrammableKeyV4`, `0x1C00` `PERSISTENT_REMAPPABLE_ACTION` (`KeysArrayPersistent`), `0x2205` `POINTER_SPEED`, `0x2120` `HI_RES_SCROLLING`, `0x2230` `ANGLE_SNAPPING`, and `0x4531` `MULTIPLATFORM`.
- **logiops** (`PixlOne/logiops`, GPL-3.0) & **logiops-rs** (`aydiler/logiops-rs`) — `0x1B00`–`0x1B04` Reprog Controls auto-versioning, button diversion, raw-XY gesture reporting, and notification parsing.
- **familiar** (`Gingerbreadfork/familiar`) — Linux Logi Options+ alternative documenting MX Master 4 HID++ features including `0x19C0` `FORCE_SENSING_BUTTON`, `0x1B04` 16-bit capability flags and `0x0000` default remap normalization, `0x1B04` diverted button/raw-XY events, and `0x1815` fn `0x40` host friendly-name writes.
- **libratbag** (`libratbag/libratbag`) — HID++ 2.0 onboard profile (`0x8100`) structures, opcodes, and macro formats.
- **OpenLogi** (`luisfacarmo/OpenLogi`), **logi-web-hub** (`bamboostrip/logi-web-hub`), **orbit-mouse** (`talamar49/orbit-mouse`).

### Razer
- **razerqdhid** (`geezmolycos/razerqdhid`) — Complete 90-byte HID command documentation for class `0x02` (`0x8c`/`0x0c`) button remapping across all 16 action categories, physical button IDs (`0x01`–`0x6a`), class `0x05` onboard profile commands, and class `0x06` onboard macro storage and event-stream encoding.
- **Sidearm** (`danscMax/Sidearm`, MIT) — Razer Naga V2 HyperSpeed button catalog, Hypershift, and onboard mapping reference.
- **OpenRazer** (`openrazer/openrazer`, GPL-2.0) — Authoritative Razer mouse PID catalog, transaction IDs, and HyperScroll wheel commands (`0x02/0x14`/`0x94`, `0x02/0x16`/`0x96`, `0x02/0x17`/`0x97`).
- **OpenSynapse** / **razer-macos** / **razercfg** — Additional cross-checks on Razer HID framing and OS-level remapping limitations.

## What Was Integrated

### Logitech (`@openmouse/protocol/logitech` & `LogitechHidppClient`)
1. **`0x1B04` button remapping bug fixes & expansion** (`src/logitech/controls.ts`):
   - Normalized wire `mappedTo === 0x0000` ("default/unremapped") to `controlId` per Solaar and `familiar`, fixing read/restore errors on MX Master 2S/3/3S and Bolt mice.
   - Ensured `remappableControlTargets()` always permits restoring a control to itself when `groupMask !== 0`.
   - Added 140+ control ID names and 110+ task ID names from Solaar's `special_keys.py`, plus `additionalFlags` (`rawXy`, `forceRawXy`, `analyticsKeyEvents`, `rawWheel`), `buildControlReportingWrite()`, and event 0/1 diverted button & raw-XY decoders (`onDivertedButtons` / `onDivertedRawXy`).
2. **`0x1C00` Persistent Remappable Action** (`src/logitech/persistent-remapping.ts` & `LogitechHidppClient`):
   - Full onboard NVM remapping codec & read-back-verified driver methods (`readPersistentButtons`, `setPersistentButtonAction`, `resetPersistentButtonAction`) supporting keyboard chords (all 8 L/R modifiers), mouse buttons, horizontal scroll, HID Consumer/media usages, empty/disabled, and factory reset.
3. **Additional Logitech Options+ features** (`src/logitech/options.ts` & `LogitechHidppClient`):
   - `0x19C0` Force Sensing Button (MX Master 4 thumb force threshold).
   - `0x2205` Pointer Speed (Options mice without `0x2201`).
   - `0x2120` Legacy Hi-Res Scrolling fallback when `0x2121` is absent.
   - `0x2230` Standalone Angle Snapping.
   - `0x4531` MultiPlatform OS descriptor/write codec and `0x1815` fn `0x40` chunked host friendly-name writes.
4. **`0x8100` Onboard Profile button decoding** (`src/drivers/logitech/onboard-profiles.ts`):
   - Added missing opcodes (`Toggle performance mode`, `Host button`, `Scroll down`, `Scroll up`) and `decodeOnboardButtonBinding()` so keyboard chords, consumer/media usages, and macro pointers decode cleanly instead of showing opaque `"Custom"`.

### Razer (`@openmouse/protocol/razer`, `@openmouse/protocol/razer-devices` & `RazerHidClient`)
1. **Complete Class `0x02` Button Remapping, Profiles `0x05`, Macros `0x06`, & HyperScroll Codec** (`src/razer/buttons.ts`):
   - All 16 documented Razer action categories (`disabled`, `mouse`, `mouseDoubleClick`, `mouseTurbo`, `keyboard` with all 8 L/R modifiers, `keyboardTurbo`, `systemPower`, `consumer`, `dpiStep`, `dpiStage`, `dpiClutch`, `profileStep`, `profileSelect`, `hypershift`, `scrollModeSwitch`, and `macroFixed`/`macroHold`/`macroToggle`/`macroSequence`).
   - Per-family button layouts (`standard5`, `standard6`, `basilisk`, `basiliskV3`, `naga12`).
   - Onboard profile list (`0x05/0x80`, `0x05/0x81`), onboard macro stream encode/decode (`0x06`), and HyperScroll wheel mode / acceleration / Smart-Reel (`0x02/0x14`, `0x16`, `0x17`).
2. **Driver Integration & OpenRazer Device Sync** (`src/razer/devices.ts`, `src/drivers/razer/hid.ts`):
   - Added `readButtonAction`, `setButtonAction`, `readLayoutButtonActions`, `readOnboardProfiles`, `readScrollWheelConfig`, `setScrollMode`, `setScrollAcceleration`, and `setScrollSmartReel` to `RazerHidClient` with read-back verification.
   - Added 4 newly-listed OpenRazer mouse PIDs (`0x005f` DeathAdder 2000 Alt, `0x00da`/`0x00db` Cobra HyperSpeed Wired/Wireless, `0x00e0` Orochi V2 2026) — all marked `verified: false` pending physical hardware testing.

## Hardware Verification Status

- Existing hardware-verified allowlists (`verified: true`, `buttonMapping: true`) were deliberately **not** widened for untested models.
- Newly added codecs (`0x1C00`, `0x19C0`, `0x2205`, `0x2120`, `0x2230`, `0x4531`, Razer structured actions across non-Viper-V3/Mini/Naga models, Razer HyperScroll wheel control, and the 4 new OpenRazer PIDs) have automated unit and transport tests, and remain unverified on physical hardware until exercised with real devices.
