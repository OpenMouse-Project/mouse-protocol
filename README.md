# `@openmouse/protocol`

Transport-independent gaming mouse protocol codecs used by OpenMouse.

The package owns packet layouts, command constants, checksums, encoders,
decoders, protocol-specific value types, device catalogs, and the WebHID
drivers used by OpenMouse. Pure codec entry points do not depend on WebHID, so
browser, Node.js, and TypeScript projects can use them independently from the
optional driver layer.

```ts
import { buildFinalmouseReport } from "@openmouse/protocol/finalmouse";
import { encodeRazerRequest } from "@openmouse/protocol/razer";
import { RAZER_PRODUCTS } from "@openmouse/protocol/razer-devices";

import {
  createSupportedClient,
  SUPPORTED_HID_FILTERS,
} from "@openmouse/protocol/drivers";
```

## Development

```sh
npm install
npm run check
```

The `prepare` script builds `dist` automatically when this package is installed
directly from Git. Codec sources are grouped by brand under `src/`; WebHID
drivers, discovery filters, the driver registry, and shared status types live
under `src/drivers/`. OpenMouse retains application orchestration and UI code.

See [CONTRIBUTING.md](CONTRIBUTING.md) for protocol boundaries, hardware
evidence requirements, local OpenMouse integration, and the pull-request
checklist.

## Protocol entry points

| Brand | Import |
| --- | --- |
| [A4Tech Bloody R36 Ultra](docs/a4tech-r36-ultra.md) / [R90 Plus](docs/a4tech-r90-plus.md) | `@openmouse/protocol/a4tech` |
| [AOC GM210 Tri-Mode](docs/aoc-gm210.md) | `@openmouse/protocol/aoc` |
| AJAZZ | `@openmouse/protocol/ajazz` |
| Angry Miao | `@openmouse/protocol/angry-miao` |
| ATK | `@openmouse/protocol/atk` |
| Corsair | `@openmouse/protocol/corsair` |
| Dareu | `@openmouse/protocol/dareu` |
| Delux M800 Mini / M600 Pro / M800 Pro | `@openmouse/protocol/delux` |
| Endgame Gear OP1/XM2 8K | `@openmouse/protocol/endgame-gear-op1` |
| Endgame Gear XM1r/OP1/OP1 RGB | `@openmouse/protocol/endgame-gear-ot` |
| Endgame Gear wireless | `@openmouse/protocol/endgame-gear-we` |
| Fantech | `@openmouse/protocol/fantech` |
| Finalmouse | `@openmouse/protocol/finalmouse` |
| G-Wolves | `@openmouse/protocol/gwolves` |
| GearHub (AJAZZ / Attack Shark / Lingbao) | `@openmouse/protocol/gearhub` |
| GearHub RY6601 (XINMENG M3) | `@openmouse/protocol/gearhub/ry6601` |
| [GearHub Sprime (Lingbao M1 Pro)](docs/lingbao-m1-pro.md) | `@openmouse/protocol/gearhub/sprime` |
| Glorious | `@openmouse/protocol/glorious` |
| Glorious classic (Model O/D, Series One Pro) | `@openmouse/protocol/glorious-classic` |
| Glorious Model I (original, wired) | `@openmouse/protocol/glorious-model-i` |
| Glorious core2 (O2/D2 Pro 4K/8K) | `@openmouse/protocol/glorious-core2` |
| [Hator Quasar 3 Ultra 8K (2.4 GHz receiver)](docs/hator-quasar-3-ultra.md) | `@openmouse/protocol/hator` |
| [HECATE G3M Pro (USB-C and 2.4 GHz receiver)](docs/hecate-g3m-pro.md) | `@openmouse/protocol/hecate` |
| Hitscan (Hyperlight web control / native Utility) | `@openmouse/protocol/hitscan` |
| HyperX | `@openmouse/protocol/hyperx` |
| INPHIC IN9 | `@openmouse/protocol/inphic` |
| Incott | `@openmouse/protocol/incott` |
| Instant A825 | `@openmouse/protocol/instant` |
| K-snake | `@openmouse/protocol/ksnake` |
| Keychron | `@openmouse/protocol/keychron` |
| Lamzu / CRDRAKO / Attack Shark / LunaFury | `@openmouse/protocol/lamzu` |
| LEOBOG GM3 | `@openmouse/protocol/leobog` |
| Logitech | `@openmouse/protocol/logitech` |
| MCHOSE | `@openmouse/protocol/mchose` |
| Microsoft | `@openmouse/protocol/microsoft` |
| Motospeed | `@openmouse/protocol/motospeed` |
| moddoMOUSE | `@openmouse/protocol/moddo` |
| Ninjutso (Sora 4K / Sora V2 / V3 / TEN) | `@openmouse/protocol/ninjutso` |
| Ninjutso Sora (original, 2022) | `@openmouse/protocol/kmart` |
| Orbital | `@openmouse/protocol/orbital` |
| RAWM | `@openmouse/protocol/rawm` |
| Pulsar / GravaStar | `@openmouse/protocol/pulsar` |
| Razer legacy/current | `@openmouse/protocol/razer` |
| Rapoo VT9 Pro, [VT9S](docs/rapoo-vt9-pro-testing.md#vt9s), VT2, [MT760](docs/rapoo-mt760.md) | `@openmouse/protocol/rapoo` |
| Razer V4 | `@openmouse/protocol/razer-v4` |
| Redragon (M612 / M724 / M690 PRO / M719RGB-PRO / M991) | `@openmouse/protocol/redragon` |
| ROCCAT Kone Pro Air / Kone XP | `@openmouse/protocol/roccat` |
| Ryunix | `@openmouse/protocol/ryunix` |
| Amkette XS series | `@openmouse/protocol/amkette` |
| SteelSeries Rival 3 (Gen 1) | `@openmouse/protocol/steelseries` |
| Teevolution | `@openmouse/protocol/teevolution` |
| VGN | `@openmouse/protocol/vgn` |
| VAXEE / ZYGEN | `@openmouse/protocol/vaxee` |
| WALLHACK | `@openmouse/protocol/wallhack` |
| WLMouse | `@openmouse/protocol/wlmouse` |
| Wooting | `@openmouse/protocol/wooting` |
| Zaunkoenig | `@openmouse/protocol/zaunkoenig` |

The Attack Shark RS3 Ultra appears under the CompX vendor id `0x3554` and uses
its own Attack Shark identity with the shared V8S/CompX controls. Its receiver
reports a generic product name, but the CompX identity handshake identifies
the paired RS3 Ultra. Its verification scope is documented in
[docs/attackshark-rs3-ultra.md](docs/attackshark-rs3-ultra.md).

An exported protocol means OpenMouse implements that wire format. It does not
claim every mouse from that brand works. When a catalog provides a `verified`
field, use it to distinguish hardware-tested support from USB recognition.

LunaFury uses the shared Lamzu/CompX driver at `@openmouse/protocol/lamzu`.
LUNA33 firmware `0.0.26.0` has owner-confirmed cable/8K coverage; TYPE33 and
bottom-button behavior are not hardware-verified. See the
[support and testing notes](docs/lunafury-testing.md) for the verified scope.

The Ninjutso catalog and packet layouts are derived from the JavaScript shipped
by the official NinjaForce WebHID panel. They have automated transport and
codec coverage, but are not marked as hardware-verified until tested on the
corresponding Sora V2/V3 and TEN-family devices.

AJAZZ AJ179 PRO is supported by the GearHub driver, identified by device id
1851 rather than its shared receiver PID. USB, 2.4 GHz and Bluetooth settings
have been exercised on hardware. See [docs/ajazz-aj179-pro.md](docs/ajazz-aj179-pro.md)
for transport framing, verified writes and remaining limitations. This does
not claim support for other AJAZZ models or measured high-rate Bluetooth input.

Xinmeng M3 (`3151:5043` wired, `3151:5045` 2.4 GHz 1K receiver, `3151:503C`
Bluetooth) uses the newer RY6601 (`0x50xx`) individual-command protocol under
`@openmouse/protocol/gearhub/ry6601`, identified by `0x8F` device id `3854`
(unknown device ids on these shared ODM PIDs remain read-only). USB, 2.4 GHz,
and Bluetooth settings were written, read back and restored bit-for-bit on
hardware. See [docs/xinmeng-m3.md](docs/xinmeng-m3.md).

A4Tech Bloody R36 Ultra (`09da:fa38`, 2.4 GHz receiver) keeps its
configuration channel in report 7 on usage page `0xFF32`; identification, DPI
and polling rate were written and read back on hardware. Battery has no
confirmed command on this firmware, so the status reports `null` rather than a
guess. See [docs/a4tech-r36-ultra.md](docs/a4tech-r36-ultra.md) for the
measured frames.

A4Tech Bloody R90 Plus (`09da:56dc`, 2.4 GHz receiver) uses the older 72-byte
report 7 on usage page `0xFF30`. DPI, polling rate and key response, plus
button remaps and onboard macros, are stored in flash pages `0x1f` and
`0x20`; every page is read back after a write and restored when it does not
match. Battery reports have only been captured from a full battery. See
[docs/a4tech-r90-plus.md](docs/a4tech-r90-plus.md) for the measured frames.

The SteelSeries Rival 3 Gen 1 codec and driver are derived from the public
rivalcfg project, corroborated against libratbag and OpenRGB. The device is
write-only — only the firmware version can be read back — and no entry is
marked hardware-verified yet. See
[docs/steelseries-testing.md](docs/steelseries-testing.md).

Glorious Series One Pro Wireless (`258a:2018` wired, `258a:2031` 2.4 GHz
receiver) is listed in the Glorious classic driver. Only its firmware and
battery reads have been exercised on hardware (wired); the classic RGB, DPI,
polling, lift-off and debounce writes have not. See
[docs/glorious-series-one-pro.md](docs/glorious-series-one-pro.md) for those
replies and the resident Compx bootloader protocol (entry, read-back,
erase/program behavior).

ASUS ROG Harpe Ace Mini (`0b05:1b63` wired, `0b05:1b65` over the bundled Omni
receiver) adds button remapping, surface calibration, power settings and a
factory reset to the ASUS driver, and marks both product ids verified after a
hardware pass over both paths. Button mappings, the lighting-sync flag and the
calibration result have no readback on this model, so the application keeps
them locally and labels the record as local. Debounce is not exposed and the
entry does not claim it. The bottom DPI button is absent from the vendor's own
list; its action comes from the firmware action enum and is the only mapping
inferred rather than observed. See
[docs/asus-harpe-ace-mini.md](docs/asus-harpe-ace-mini.md) for the frames.

The original wired Glorious Model I (`22d4:1503`) has its own driver. Polling
rate, debounce, lift-off distance, the DPI stage table, lighting and profile
selection were written, read back and restored on hardware. See
[docs/glorious-model-i.md](docs/glorious-model-i.md) for the protocol and the
firmware's write behaviour.

ROCCAT Kone XP (`1e7d:2c8b`, wired) is configured through feature reports on
usage page `0xFF01`. DPI stages, polling rate and button remaps on the active
onboard profile were written, read back and checked on hardware (firmware
1.09). Profile switching, lighting and macros are not built. See
[docs/roccat-kone-xp-testing.md](docs/roccat-kone-xp-testing.md).

ROCCAT Kone Pro Air (`1e7d:2c8e` dongle, `1e7d:2c92` cable) is configured
through 64-byte output reports on its vendor interface. DPI stages, polling
rate, lift-off distance, angle snapping, debounce, the saved lighting of both
zones and the active onboard profile are read and written; every write is read
back, and a block that reads back different is written back as it was.
Buttons and macros are not built. See
[docs/roccat-kone-pro-air-testing.md](docs/roccat-kone-pro-air-testing.md).

AOC GM210 Tri-Mode (`32c2:0024` wired, `32c2:0027` 2.4 GHz receiver) uses the
Beijing OnMicro OM6239 / `BYKC-V10` report-`0x0E` protocol on usage page
`0xFF0F:0x0001`, identified by model ID `0x00710004` (unknown models sharing
these OEM product IDs are rejected). Wired USB profile switching, DPI stages
(200 to 6400 in 50 DPI steps, up to 8 stages), polling rate (125 to 1000 Hz),
lift-off distance, ripple control, sleep timeout, DPI indicator color config
block and flash button remapping were written, read back and restored
bit-for-bit on hardware (firmware `7.02`). The GM210 has no main RGB lighting
zone. The 2.4 GHz receiver path and Bluetooth remain unverified on hardware, so
buttons and stage colors can only be changed over the USB cable.
See [docs/aoc-gm210.md](docs/aoc-gm210.md).
