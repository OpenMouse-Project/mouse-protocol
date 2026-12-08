# Royal Kludge M30

The M30's report-9 HID collection is already included in the SinoWealth 520-byte family discovery for USB (`258a:0136`) and its 2.4 GHz receiver (`258a:0138`). The model signature read returns `04 00 00 00 00 26`; the existing client previously refused that unknown model before reading or writing settings.

## Verified DPI scope

Windows 11, M30 firmware `V2.0.6` as shown in USB mode, Royal Kludge software `V2.0.0`:

- Both USB (`258a:0136`) and receiver (`258a:0138`) captures show report ID `09`, a 400-byte settings read using command `44`, and a full settings write using command `04`.
- Receiver replies pass the SC380 additive checksum. The captured M30 wired replies do not, although their report header and 400-byte settings block are well-formed; wired reads therefore validate the header and decoded settings block instead. The write request checksum matches the SC380 encoder on both paths.
- The settings block matches the existing SC380 codec's marker (`64`), sensor code (`18`), four DPI stages, active-stage encoding, and X/Y DPI offsets.
- By the codec's `(stored value + 1) * 100` mapping, the fourth stage was observed changing from 2400 to 5700 DPI by cable. On the receiver it changed from 2400 to 2600, then 5400 DPI. The subsequent reads confirmed those values.
- The receiver capture ends after a write restoring 2400 DPI, before a read-back confirms that final write.

The driver exposes the DPI stage list, active-stage selection, and DPI stage edits from 100 to 24,000 DPI in 100-DPI increments. The user confirmed that the OpenMouse performance control reaches 24,000 DPI on the M30. DPI edits preserve the rest of the settings block and require a read-back match before succeeding.

The local OpenMouse performance panel was also verified after reconnecting the M30 over USB. It displayed all six stored stages, including 13,200 DPI, and the polling-rate controls. The M30 retries settings-block reads up to three times when a response is invalid or delayed, which helps recover from transient HID read failures after reconnecting.

## Polling rate

The M30's 400-byte settings block stores polling rate in the low four bits of byte 2. The documented encodings are `1` = 125 Hz, `2` = 250 Hz, `3` = 500 Hz, and `4` = 1000 Hz. OpenMouse now exposes those rates, preserves the upper four bits when changing the setting, writes the settings block, and reads it back to confirm the requested rate. This encoding is documented in the [M30 protocol notes](https://github.com/blzkz/open-rk-mg5-control-panel/blob/main/docs/PROTOCOL.md#bloque-de-configuraci%C3%B3n-400-bytes). The 500 → 1000 → 500 Hz round trip was confirmed on the M30 over USB and the 2.4 GHz receiver.

## Button reassignment

The USBPcap capture `reasignacion 4.pcapng` contains the web configurator's button-map write over the same report-9 HID feature collection:

- `SET_FEATURE`, report ID `09`, interface 1, 520-byte report.
- Command `01`, argument `00`, one 80-byte payload: six four-byte button codes followed by zero padding.
- The captured checksum matches the additive report checksum. The configurator writes the complete table on each change; the M30 has no button-map read command or read-back.
- The capture changes slot 3 from `01040100` (Back) to `01030100` (Middle). Pressing that same side button afterwards produced the ordinary mouse input mask `04`.

OpenMouse exposes the confirmed mouse-button actions and DPI cycle. It cannot read the M30's current button map, so it displays the factory map as an initial local copy and disables edits until **Restore defaults** writes that map to the mouse. This resets button assignments only, replacing any custom assignments. After reconnecting or reopening OpenMouse, restore defaults again before editing; the app still cannot read the map back. Button writes are fire-and-forget, and the visible mapping is OpenMouse's local copy of its last write.

Live OpenMouse testing showed that the previous UI labels were reversed: the old `Back` row controlled the physical front side button, and the old `Forward` row controlled the rear one. The driver now labels the physical front button `Forward` and the rear button `Back`, with the matching action-code mapping.

The command framing and table format also match the public [RK MG5/M30 protocol notes](https://github.com/blzkz/open-rk-mg5-control-panel/blob/main/docs/PROTOCOL.md), which describe the official web configurator bundle. The user's M30 capture independently confirms this write path and the Back-to-Middle remap. The OpenMouse remap was tested on the M30 over USB and through the 2.4 GHz receiver and worked: the front side button's middle-click assignment survived disconnect/reconnect, while the rear button continued to work as Back.

Bluetooth, lighting, macros, and actions outside the confirmed list are not claimed as supported.


