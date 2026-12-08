# Royal Kludge M30

The M30's report-9 HID collection is already included in the SinoWealth 520-byte family discovery for USB (`258a:0136`) and its 2.4 GHz receiver (`258a:0138`). The model signature read returns `04 00 00 00 00 26`; the existing client previously refused that unknown model before reading or writing settings.

## Verified DPI scope

Windows 11, M30 firmware `V2.0.6` as shown in USB mode, Royal Kludge software `V2.0.0`:

- Both USB (`258a:0136`) and receiver (`258a:0138`) captures show report ID `09`, a 400-byte settings read using command `44`, and a full settings write using command `04`.
- Receiver replies pass the SC380 additive checksum. The captured M30 wired replies do not, although their report header and 400-byte settings block are well-formed; wired reads therefore validate the header and decoded settings block instead. The write request checksum matches the SC380 encoder on both paths.
- The settings block matches the existing SC380 codec's marker (`64`), sensor code (`18`), four DPI stages, active-stage encoding, and X/Y DPI offsets.
- By the codec's `(stored value + 1) * 100` mapping, the fourth stage was observed changing from 2400 to 5700 DPI by cable. On the receiver it changed from 2400 to 2600, then 5400 DPI. The subsequent reads confirmed those values.
- The receiver capture ends after a write restoring 2400 DPI, before a read-back confirms that final write.

The driver exposes the DPI stage list, active-stage selection, and DPI stage edits. DPI edits preserve the rest of the settings block and require a read-back match before succeeding.

## Button reassignment

The USBPcap capture `reasignacion 4.pcapng` contains the web configurator's button-map write over the same report-9 HID feature collection:

- `SET_FEATURE`, report ID `09`, interface 1, 520-byte report.
- Command `01`, argument `00`, one 80-byte payload: six four-byte button codes followed by zero padding.
- The captured checksum matches the additive report checksum. The configurator writes the complete table on each change; the M30 has no button-map read command or read-back.
- The capture changes slot 3 from `01040100` (Back) to `01030100` (Middle). Pressing that same side button afterwards produced the ordinary mouse input mask `04`.

OpenMouse exposes the confirmed mouse-button actions and DPI cycle. Since the current table cannot be read, it starts from the factory map and requires a deliberate **Restore defaults** write before editing, so other mappings are not silently replaced by guesses. Button writes are fire-and-forget; the visible mapping is OpenMouse's local copy of its last write, not a hardware read-back.

The command framing and table format also match the public [RK MG5/M30 protocol notes](https://github.com/blzkz/open-rk-mg5-control-panel/blob/main/docs/PROTOCOL.md), which describe the official web configurator bundle. The user's M30 capture independently confirms this write path and the Back-to-Middle remap. OpenMouse itself has not yet been exercised on this hardware.

Bluetooth, lighting, macros, and actions outside the confirmed list are not claimed as supported. The 2.4 GHz receiver path has been captured, but the OpenMouse driver has not yet been exercised on the M30 hardware.

