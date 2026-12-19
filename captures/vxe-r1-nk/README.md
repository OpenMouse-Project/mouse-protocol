# ATK VXE R1 NK (`373b:124c` wired, `373b:1216` NearLink receiver) captures

Raw traces from one VXE R1 NK (mouse firmware 1.0.12, receiver firmware
1.0.20) on Linux hidraw, talking the BITMOUSE protocol on report `08` of the
`0xff05` collection (see `src/bitmouse/index.ts`). The same unit was captured
over its USB cable and through the NearLink receiver, with the mouse awake. No
vendor application was involved and the files carry no serial number or
radio identity. The kernel module that polls the receiver (`hid_atk_vxe`) was
unloaded first so its replies did not mix into the traces.

| File | What it is |
| --- | --- |
| `wired.json`, `receiver.json` | Read-only sessions: cid/mid, link type, firmware versions, receiver link status, battery, charging, charge time, the config block (`0x09`, sent with both length pairs), the DPI table, sensor mode, long range, light and the button table. |

Layout follows the other trace folders: `device` (ids, product string,
connection, firmware, report collections) and then `trace`, a list of
`{ name, request, reply }`. Frames are the report id followed by the 63 report
bytes, as hex, nothing truncated. Requests carry the checksum in byte 1; replies
carry none. A request with no matching reply would show `"reply": null`; there
are none. Frames that were not an answer to a request go under `unsolicited`.

Two facts the traces settle for this unit:

- Slot 4 (index 3) of the DPI table read x = 3150, y = 3200, a pair set earlier
  with atk-control. The mouse keeps the two axes separately.
- A `0x17` read through the receiver returns the full ten bytes only when the
  request sends command length 13; with command length 3 the receiver relays
  just two data bytes.

Sources: the protocol notes and the capture tool (`tools/capture.py`, which
produced these files) are in
[randalthor17/hw-re-docs](https://github.com/randalthor17/hw-re-docs) under
`atk-vxe-r1-nk/`. Working support for this mouse was added in
[NasirA1991/atk-control issue 10](https://github.com/NasirA1991/atk-control/issues/10).
