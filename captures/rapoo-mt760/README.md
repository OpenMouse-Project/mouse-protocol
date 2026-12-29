# Rapoo MT760 captures

Raw traffic of one Rapoo MT760, mouse firmware 0.1.1.4 and receiver 1.0.0.0, between 2026-10-16 and
2026-12-25. Requests include the report id `ba`; answers are exactly the bytes
the mouse returned to `GET_REPORT(Input)`. Device paths and the USB serial
string were left out.

| File | What it is |
| --- | --- |
| `receiver-reads.json` | Both setting blocks, the active stage across three presses of the DPI button, and answers that came late |
| `receiver-dpi-write.json` | One DPI stage written, read back, checked after a power cycle and restored |
| `receiver-polling-write.json` | The same for 1000 to 500 Hz |
| `receiver-notifications.json` | The `0xBB` reports a browser receives |
| `receiver-macos-driver.json` | Answer timing, and every write made with this driver through Bridge |
| `bluetooth-refused.json` | The queries the mouse refuses over Bluetooth |
| `wired-reads.json` | Battery and DPI over the cable |

The tests in `src/rapoo/mt760.test.ts` use these bytes. See
[docs/rapoo-mt760.md](../../docs/rapoo-mt760.md) for what they mean.
