# Royal Kludge M30

The M30's report-9 HID collection is already included in the SinoWealth 520-byte family discovery for USB (`258a:0136`) and its 2.4 GHz receiver (`258a:0138`). The model signature read returns `04 00 00 00 00 26`; the existing client previously refused that unknown model before reading or writing settings.

## Verified DPI scope

Windows 11, M30 firmware `V2.0.6` as shown in USB mode, Royal Kludge software `V2.0.0`:

- Both USB (`258a:0136`) and receiver (`258a:0138`) captures show report ID `09`, a 400-byte settings read using command `44`, and a full settings write using command `04`.
- Receiver replies pass the SC380 additive checksum. The captured M30 wired replies do not, although their report header and 400-byte settings block are well-formed; wired reads therefore validate the header and decoded settings block instead. The write request checksum matches the SC380 encoder on both paths.
- The settings block matches the existing SC380 codec's marker (`64`), sensor code (`18`), four DPI stages, active-stage encoding, and X/Y DPI offsets.
- By the codec's `(stored value + 1) * 100` mapping, the fourth stage was observed changing from 2400 to 5700 DPI by cable. On the receiver it changed from 2400 to 2600, then 5400 DPI. The subsequent reads confirmed those values.
- The receiver capture ends after a write restoring 2400 DPI, before a read-back confirms that final write.

The driver exposes the DPI stage list, active stage selection, and DPI stage edits. DPI edits preserve the rest of the settings block and require a read-back match before succeeding. Polling-rate changes, battery, buttons, lighting, Bluetooth, and other controls are not claimed as supported. The 2.4 GHz receiver path has been captured, but the OpenMouse driver has not yet been exercised on the M30 hardware.
