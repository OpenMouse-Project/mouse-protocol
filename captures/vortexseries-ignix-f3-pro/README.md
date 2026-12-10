# VortexSeries IGNIX F3 Pro sanitized captures

Captured on Windows 11 on 2026-12-10 from one retail VortexSeries IGNIX F3 Pro
unit connected both via its 2.4 GHz receiver (`1d57:fa60`) and via USB-C cable
(`1d57:211b`). No personal data or serial numbers are present (neither USB
device exposes a serial string).

- `windows-hid-caps.txt` — read-only `HidP_GetCaps` enumeration of both
  `1d57:211b` and `1d57:fa60`, plus passive `ReadFile` notifications from
  `MI_02&COL03` (`UP=0x000A`).
- `wired-roundtrip.txt` — complete `0xa0` read-back of blocks `0x0b`, `0x06`,
  `0x04`, `0x05`, `0x08`, `0x0a` and verified write + restore round-trips for
  `0x06`, `0x04`, `0x05`, `0x08` on wired `1d57:211b`.
- `wireless-roundtrip.txt` — USB speed/endpoint check (`Full(12M)`,
  `bInterval=1`), complete `0xa0` read-back of blocks `0x0b`, `0x06`, `0x04`,
  `0x05`, `0x08`, and verified write + ACK (`03 bc 50 00 <cmd>`) + restore
  round-trips over the 2.4 GHz receiver (`1d57:fa60`).
