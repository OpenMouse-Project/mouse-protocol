# Attack Shark X11 testing notes

Genuine X11 (receiver model id `0x55`), 2.4 GHz receiver `1d57:fa60` on
Windows 11 (Firefox 157) through OpenMouse Bridge. Reported in issue #161 by
sLimbutin; raw material is in `captures/attackshark-x11/`.

This is **not** a full hardware verification: no motion-ratio write
round-trip was measured on a genuine X11, and the wired path (`1d57:fa55`)
was not exercised. What the evidence establishes is the identity path and
that the controls the driver exposes match the hardware-verified Delux M600
Pro sibling on the same receiver and protocol
(`docs/delux-m600-pro-testing.md`).

## Identity

| Path | VID:PID | Product string | Receiver model id |
|---|---|---|---|
| Receiver | `1d57:fa60` | `2.4G Wireless Device` | `0x55` (X11) |

No string names Attack Shark, and there is no serial string. The receiver
names the paired mouse through byte 1 of its messages
(`03 <model> 40 01 <pct>`); this unit's messages carry `0x55`, the X11 id in
the `DeviceId` table (HarukaYamamoto0/attack-shark-x11-driver
`src/core/devices.ts`). Once such a message arrives, the client reports
`Attack Shark X11` with brand Attack Shark.

## USB shape (through Bridge on Windows)

Bridge lists seven collections merged into one device, every one with no
feature reports — the same rebuilt shape as
`captures/delux-m600-pro/windows-bridge.txt`:

```
usage 0x1:6  feat[none]     usage 0x1:80 feat[none]
usage 0xc:1  feat[none]     usage 0xa:0  feat[none]
usage 0x1:2  feat[none]     usage 0xb:0  feat[none]
usage 0x1:6  feat[none]
```

The `0x0b` config collection therefore declares nothing
(`x11RebuiltConfigCollection`). Before #174, `X11_REBUILT_CONFIG_MODELS`
listed only the Delux M600 Pro (`0x20`), so a genuine X11 stayed
`settingsReady: false` ("needs a native driver") even over Bridge — the
failure in #161. #174 adds `0x55`: same receiver, protocol and rebuilt
transport as the verified M600 Pro, resolving to the receiver's documented
56-byte DPI frame (`x11UsesShortDpiReport` returns the long form for
`0xfa60`). Models whose frame shape is not established (R1 `0x10`, X3 Max `0x4e`,
X3 Pro `0x01`, X6 `0x85`) stay read-only. The X3 (`0x4d`) has its own
protocol, see `docs/attackshark-x3-testing.md`.

The list is now called `X11_CHECKED_MODELS` and decides DPI writes on every
receiver transport, including Linux and native adapters. Without a receiver
message that names one of these models, no DPI table is written. The R1 is the
exception: it is named by its stored settings, as described in the X3 notes.

## Observed facts

Pre-fix Bridge diagnostic (`openmouse-1d57-fa60-2026-10-04-08-48-28.json`,
webapp `BETA · v2.0.c81`):

- `settingsReady: false`, `supportedPollingRates: []`, DPI 0, no battery.

Post-merge hardware test (`AttackSharkX11hardwaretest.json`, webapp
`BETA · v2.0.f3d`, 2026-10-06):

- `supportedPollingRates: [125, 250, 500, 1000]`, battery 100 % pass.
- DPI and polling-rate read-back fail. This build read report 0x04 with a
  bare GET_FEATURE, which returns stale buffer contents; see "Config
  read-back" below for the handshake that works.
- Polling sampling skipped (`avg 64 Hz vs reported 1000 Hz`): dropout/rate
  mismatch during the sample, not counted as a failure.
- Flash read-back fails (no decoded flash fields on this firmware).

Reporter confirmations on the merged fix:

- Changing the polling rate works.
- Final report: "I'm seeing DPI and polling rate controls now and both seem
  to be working."

The Bridge service log from the same session shows the pre-existing
`native-hid` limitation, fixed separately in the Bridge repo: its
`apply.mjs` X11 shortcut accepted polling-only requests
(`Attack Shark X11 native DPI control is not implemented yet`). DPI through
Bridge's own profile-apply path goes through the generic
`AttackSharkHidClient` 0x04 path there now.

## Config read-back

Genuine X11 (model id `0x55`, firmware `0x0107`) on the `1d57:fa60`
receiver, Linux hidraw, native (collection-less) path, 2026-10-23.

A bare GET_FEATURE on a config report returns whatever the receiver's
control buffer last held (descriptor bytes, string descriptors, firmware
code), so it never passes the 0x04 checksum. The reports read correctly
through the vendor app's 0xa0 handshake (`compx/x11-config.ts`):
`SET_FEATURE a0 [id, len, 0, flag, 0, 0, 0]`, poll `GET_FEATURE a0` until
byte 1 is `0x01`, then `GET_FEATURE id`. Every report was ready on the first
poll:

```
0x0b  0b 08 01 07 00 00 00 00                     firmware 0x0107 (flag 0)
0x06  06 09 01 01 fe 00 00 00 00                  1000 Hz
0x04  04 38 01 00 01 07 20 20 0c 0e 0f 12 75 81 01 01 00 00 00 00 00 01 00 00
      02 ff 00 00 00 ff 00 00 00 ff ff ff 00 00 ff ff ff 00 ff ff 40 00 ff ff
      ff 02 0e b3 00 00 00 00
```

The 0x04 table has three of six stages enabled (mask `0x07`: 550, 600,
650 DPI, stage 2 active), the factory colours and `01 01` in the unused
stage 7/8 slots, none of which the factory-table writer kept. A write built
on this read-back (stage 3: 650 → 700 → 650) changed only byte 10 and the
checksum, was acknowledged both times (`03 55 50 00 04`), and the restored
table read back byte-identical.

Read-back is only tried once a receiver message names model `0x55`; the
handshake is unverified on the Delux M600 Pro sharing the receiver.

## Unknowns

- No measured motion-ratio DPI round-trip on genuine X11 hardware (the M600
  Pro sibling measured 3.5–3.8x on a 4x swipe; nothing equivalent exists for
  `0x55`).
- Wired path (`1d57:fa55`, 52-byte DPI form) untested on a genuine X11.
- Bluetooth transport has no test coverage in OpenMouse.
- Whether settings persist across power cycles was not tested.
- The receiver write-spacing freeze (writes <1 s apart freeze the link until
  replug) was measured on the M600 Pro sibling and is enforced for all X11
  receiver writes; not re-measured on the X11.
- The vendor panel for this X11 does not offer lift-off distance or motion
  sync. The DPI writer retains the other sensor bits during edits.

## Windows receiver settings

A later Windows capture from a genuine X11 receiver (`1d57:fa60`, model
`0x55`, firmware `0x0113`) showed polling writes at 125, 250, 500, and 1000 Hz,
active DPI stage changes, angle snapping and ripple control, 4/8/12 ms
debounce writes, normal sleep, a side-button remap, and a three-page macro
that presses and releases A. A follow-up verified browser read-back of the
side-button map and lighting mode and receiver acknowledgments for the
macro upload and binding.

| Report | Driver coverage and evidence |
| --- | --- |
| `0x04` | DPI stages, values, colors, active stage, angle snapping, and ripple control. Stage-count and color edits reuse the observed table layout and are covered by offline tests. |
| `0x05` | Normal and deep sleep, debounce, lighting effects, color, speed, and brightness. The two sleep timers and the LED fields share a packet. Deep sleep and the broader lighting options come from the reference protocol and have offline coverage. |
| `0x06` | All four polling rates, with receiver acknowledgment before the driver updates its cached rate. |
| `0x08` | Button maps and keyboard shortcuts. The codec handles both the Windows receiver's write-order response and the documented permuted response. |
| `0x09` | Upload and assign an onboard macro. The recorded sample used one fixed playback pass. Repeat modes and extended action delays come from the reference protocol. Macro definitions are kept in the browser library. |
| `0x0b` | Firmware version. The driver also listens for battery and active DPI stage changes on input report `0x03`. |

Static inspection of the Windows vendor app (version `1.0.0.2`) confirmed
that its macro writer sums logical payload offsets 3 through 128 inclusive.
The final action byte at logical offset 128 goes to offset 9 of the third
feature report and contributes to its checksum. The short receiver capture
had a zero there. An offline 50-unit regression test exercises that byte with
a nonzero value. A 50-unit upload on hardware remains untested.

The receiver needed about 520 ms before the first readiness read on Windows.
Repeated scans were associated with a pointer freeze. OpenMouse can request an
explicit settings scan and keep regular status refreshes passive. Scans require
receiver model `0x55`, use a gap of two seconds between requests, and stop at
the first missing or invalid reply. The driver reads DPI, polling, and firmware
before optional controls so a missing reply for an optional block still leaves
those settings available. Confirmed receiver writes use at least one second
between configuration reports. The driver leaves unrelated settings intact
when it has a valid report to edit.

The current captures cover profile 1. Switching onboard profiles, reading
back existing macro contents, and wake-up controls still need device-specific
validation. Additional lighting modes listed in the reference have no
confirmed effect on this model.

Protocol references include
[attack-shark-x11-driver by HarukaYamamoto0](https://github.com/HarukaYamamoto0/attack-shark-x11-driver)
and
[SharkX11 by Miguel Sanz and contributors](https://github.com/vasfvitor/attackshark-x11).
Both reference projects publish their work under the MIT license.
