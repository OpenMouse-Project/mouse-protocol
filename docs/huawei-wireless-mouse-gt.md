# HUAWEI Wireless Mouse GT

Status: **cable (0x10A8) and Bluetooth (0x10B1) tested on hardware; 0x10B0 untested.**

Source: the vendor's Windows configurator, version 1.5.83. The packet layouts come from
`HHMouV1.dll`, and the meaning of each field from how `HMGamingUI.exe` uses them. No vendor
binaries are committed. Codec: `src/huawei/index.ts`. Driver: `src/drivers/huawei/hid.ts`.

## Interfaces (VID 0x12D1)

| PID    | Link            | Collection | Report ID | Firmware in info reply   |
| ------ | --------------- | ---------- | --------- | ------------------------ |
| 0x10A8 | cable (type 0)  | 0xFF00:1   | 0         | bytes 5–8                |
| 0x10B0 | cable (type 1)  | 0xFF00:1   | 0         | bytes 21–24 and 25–28    |
| 0x10B1 | Bluetooth (2)   | 0xFF05:1   | 4         | bytes 5–8                |

The vendor app has no receiver: 0x10B1 is the Bluetooth link. The mouse reports `b1 10` in
its info reply there, and the app's own text says macro recording is "not supported via
Bluetooth". The vendor app disables the polling rate on that link. 0x10A8 is the cable
(confirmed); the role of 0x10B0 is unknown.

Over Bluetooth the collection's reports carry only **20 data bytes**. Linux (BlueZ) shows
the mouse with vendor and product id 0, so the driver also accepts 0:0 devices named
`HUAWEI Wireless Mouse GT` with a 0xFF05:1 collection. Every request fits in 20 bytes,
and so does every reply except button parameters: those stop inside the sixth button's
triple. The driver then shows a button on action 0x40 past that point as unknown and
fixed.

## Framing

The vendor app sends one 65-byte output report and reads one input report. In hidraw layout:

    [0] report id   [1] 0xC0 read / 0x40 write   [2] command   [3..4] length LE   [5..] payload

- A read reply echoes bytes 0–2 and carries its data from byte 5.
- A read error is `03 00 EC FA <err>` in bytes 3–7.
- A write is acknowledged with `EC AC` in bytes 5–6. Otherwise byte 7 holds the error.
- Error codes: 0 command, 1 key, 2 index, 3 length, 4 data.

## Commands

| Dir   | Cmd  | Payload / reply |
| ----- | ---- | --------------- |
| read  | 0x00 | request `27 34 42 51`; reply byte 12 polling index, 14 active stage, 15–19 stages ÷100 |
| read  | 0x01 | 5 effect, 6 brightness, 7 speed, 9–11 / 12–14 / 15–17 colours, 18 flags, 19 single-colour |
| read  | 0x02 | 5–11 action per button, 12–18 key per button |
| read  | 0x04 | 7 × 3 parameter bytes from byte 5 |
| read  | 0x0A | battery % at byte 11 |
| write | 0x04 | polling index: 0 = 1000, 1 = 500, 2 = 250, 3 = 125 Hz |
| write | 0x05 | angle snapping 0/1 (never sent by the vendor app; not exposed) |
| write | 0x06 | `stage, writeTable, d1..d5` (÷100, 100–16000) |
| write | 0x10 | the lighting layout of read 0x01 from byte 5, 15 bytes |
| write | 0x1A | `button+1, action, 0, key, p0, p1, p2` |
| write | 0x60 | `pidLo pidHi settings lighting buttons macro name`: commit to flash |
| write | 0x62 | factory reset, key `36 31 18 38 27 98 10 94` |
| write | 0x63 | `part` + the same key; 0 lighting, 1 buttons, 2 DPI, 3 polling |

### Lighting effects

| Wire value | Effect |
| ---------- | ------ |
| 0 | static |
| 1 | breathing |
| 2 | colourful |
| 3 | waving; with byte 19 = 1 it is single-colour flow |
| 4 | colourful loop |
| 5 | trigger |
| 6 | off |

- Colour 1 lights the wheel and colour 2 the front strip (front and front sides), in every
  effect. Colour 3 lights nothing (confirmed on hardware).
- Speed runs 0–4 on the wire. The UI shows it as 1–5.
- On every write the vendor app sets flags `0x11`, plus `0x22` for the outline ring.
- When reading, the ring shows in bit 5 for connection type 0 and in bit 1 for the others.

### Buttons

- Order: Left, Right, Middle, Back, Forward, DPI up, DPI down.
- Action `0xFF` restores the factory function.
- Action `0x40` assigns a mouse function, with its code in p1. Middle click (3) is confirmed; 1, 2, 4 and 5 (left, right,
  back, forward) are inferred.
- Actions `0x42` and `0x43` are DPI up and DPI down, with p1 = 6 and 7.
- Actions 1–13 select a macro slot.

## Factory state and firmware

- A factory reset (0x62), run on the tested GT after changing every setting, restores:
  - effect 4 (colourful loop), brightness 100, speed 2, colours `#005AFF`, flags `0x77`;
  - DPI stages 400/800/1600/3200/7600, active stage 3 (1600);
  - polling index 0 (1000 Hz);
  - action `0xFF` on every button, with parameters `FF FF FF`.
- The vendor app's `default_mouse.json` holds only app-side defaults: brightness 100,
  speed 3 (wire 2), colour `#005AFF` and six predefined macros.
- The app's update feed (`huaweigc.blob.core.windows.net/mouse/sw.json`) lists firmware
  `0028` as `fw.zip`, which holds `AD21_mouse_v0028_20210531.sfw`. That file is encrypted
  (`SFW\x02` header, near-random content). `FWUpdater.dll` expects it as `FWUpdater.hex`.
  The firmware itself is not included here.

## Not implemented

- Macro recording (the SetMacroKeyData and NameInfo commands)
- Angle snapping
- Pairing (command 0x09)
- Firmware update

## Hardware check (0x10A8, firmware 0.0.2.8, 2026-12-13)

Tested through `HuaweiHidClient` over hidraw, with every change read back.

**Confirmed:**
- The vendor collection is 0xFF00:1, unnumbered, 64 bytes in and out.
- Info reply:
  - bytes 9–10 hold the PID (little endian);
  - byte 12 is the polling index. Counting movement reports gave 0 = 1000, 1 = 500,
    2 = 250, 3 = 125 Hz, the reverse of rate order;
  - byte 14 is the active stage;
  - bytes 15–19 are the stages.
- DPI table writes, stage selection, polling and lighting writes, and store (0x60) are all
  acknowledged with `EC AC` and read back.
- The factory lighting flags read `0x77`:
  - The vendor app writes only `0x11 | ring·0x22`. That drops `0x44`, and the mouse keeps
    the change.
  - The driver therefore keeps bits it does not recognise: outline off reads `0x55`, on reads `0x77`.
- The outline ring follows bit 5, and was seen going off and on.
- Button action `0x40` with p1 = 3 on Back made it a middle click (seen on the host).
  Action `0xFF` restores the factory function; the parameter bytes are ignored and left as they were.
- Battery read: length 4, payload `00 5a 01 00`, byte 11 `0x64`. The vendor UI reads byte 11,
  which gives 100 % on the cable. What `0x5a` and `0x01` mean is unknown.
- Read 0x09 (connection status) answers error 2 (index) on the cable.

## Hardware check over Bluetooth (0x10B1, same mouse, 2026-12-13)

The same driver steps as on the cable were run, except the polling rate, which the
driver refuses on this link. Every write was acknowledged and read back:
- DPI table, active stage, lighting effects and colours, outline off/on.
- The lighting flags went `0x77`, then `0x55` (outline off), then `0x77`.
- Button mapping and reset.

Other readings:
- The stored polling index reads 0. The driver hides the polling card on this link, as the
  Amkette driver does.
- Battery payload `01 5a 00 00`, byte 11 `0x64`. BlueZ read 100 % from the standard
  Bluetooth battery service at the same time, which matches byte 11 (the vendor UI's byte),
  not byte 6 (`0x5a`, 90). Byte 5 looks like the link (0 cable, 1 Bluetooth); byte 7 looks
  like charging (1 on the cable, 0 here).

## Still to verify on hardware

- 0x10B0
- Outline flag on read for connection type 2 (bit 1; both bits read the same so far)
- Mouse function codes other than middle click (1, 2, 4, 5)
- Battery byte 11 below 100 % (so far it was only read on a full battery)
