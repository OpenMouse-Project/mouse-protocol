# Finalmouse UltralightX hardware testing

This driver targets the Finalmouse UltralightX control dongle (`361D:0100`) and
ports the report framing used by xpanel and verified in
[FinalmousePollingRateSwitcher](https://github.com/xBambooz/FinalmousePollingRateSwitcher).

1. Connect the ULX through its wireless dongle and turn the mouse on.
2. Close xpanel and stop any Finalmouse polling service before connecting so
   another process does not hold the HID interface.
3. Confirm DPI, polling rate, battery, LOD, Motion Sync, firmware, and RSSI are
   read correctly.
4. Stage and flash one setting at a time, reconnect, and confirm it persisted.
5. Test dongle LED and tournament-scroll modes last.
6. Let the mouse sleep while OpenMouse stays connected. If the receiver still
   answers, DPI, polling rate, LOD, Motion Sync, dongle LED and tournament
   scroll keep their last values and `finalmouseReadback` marks them as old.
   That a sleeping mouse is silent while its receiver answers is an
   assumption, not something seen on a real one.

Do not test firmware flashing. OpenMouse intentionally does not expose it.

## Starlight X (SLX) support — needs hardware verification

xpanel 2.6.2 speaks a superset of the same 63-byte framing to Starlight X
dongles (`361D:0300`/`0301`, output report `0x01`, input report `0x02`;
ULX stays on `0x04`/`0x05`). The SLX command set was reverse-engineered from
xpanel's static JS (`_app/immutable/chunks/idjvmUDg.js`) — no SLX hardware
was available, so every SLX path below is **unverified on hardware**:

- TMR-DS actuation: click mode cmd 31 (`[modeR, modeL]` + optional
  `[relR, relL]` and `[flagsR, flagsL]`; 0 mechanical / 1 analog; release
  0 normal / 1 early / 2 late), actuation cmd 53 (`[thrR, thrL]` u16le in 0.01 mm steps plus
  `[hystR, hystL]` rapid-trigger sensitivity in µm, 150-250, 220
  recommended), MSP reference cmd 55. The "Smart Rapid Trigger enabled"
  badge is derived from analog mode, not a separate command. Calibration
  capture/live-stream cmds 27-30 are intentionally not wired to any UI.
- PerfectPolling: display-only in xpanel (fixed 250 µs end-to-end claim);
  there is no writable command, so OpenMouse shows an info card.
- Polling rate: the Starlight X has none to set — PerfectPolling runs a fixed
  pipeline. The driver still surfaces the rate it reports for telemetry, but
  advertises no selectable rates (`supportedPollingRates: []`), refuses
  `setPollingRate`, and sets `pollingReadOnly` so the app hides the selector
  (`hideMotionSync` likewise, since Motion Sync is not user-facing there).
  Ultralight X keeps the full 500-8000 Hz ladder and its Motion Sync toggle.
- LOD custom: PAW cmd 25. Presets send raw 2 (= 1 mm) / raw 3 (= 2 mm);
  the custom slider sends raw 7-17 (= 0.7-1.7 mm). Surfaced through the
  shared `liftOffScale` slider plus the `setLiftOffScale` driver hook.
- Profiles: roster cmd 57 (`[active, count]`, max 5), per-profile content
  cmd 58, LED cmd 61, name cmd 62 (31 chars), enable cmd 63. The app wires
  switch/rename/enable; per-profile content writes exist in the driver
  but have no UI yet.
- Signal: RSSI cmd 13 maps to the 1-4 `signalStrength` scale with xpanel's
  thresholds (|rssi| < 40 → 4, < 50 → 3, < 65 → 2, else 1); link-state 0
  clears it. Enabled for ULX too.

When SLX hardware is available: connect through the SLX dongle, confirm
`readStatus` returns click mode / actuation / MSP / profiles / PAW LOD,
then stage each write and confirm persistence. If SLX writes land on the
wrong report ID, `FINALMOUSE_REPORT.slx` in `src/finalmouse/index.ts` is
the one-line fix. Do not test FOTA (cmds 48/49), pairing (40-42), or OTP
(50) — all deliberately unwired.

### SLX Ultraclick

The [XPanel TMR-DS controls](https://xpanel.finalmouse.com/tmr-ds) are the
reference for this interpretation. The tests exercise simulated HID reports.
Neither physical behavior nor persistence across reconnects has been verified.

To test the two local changes together, run `npm run check` in this driver
checkout. In the sibling OpenMouse checkout, run `npm ci`, then
`npm install --no-save --ignore-scripts ../mouse-protocol` and `npm run check`.
This keeps the other dependencies at their locked versions. A subsequent
`npm ci` restores the published driver, so repeat the local install after it.

In OpenMouse, open **Clicks → Actuation**. Select the left button, the right
button or both. The diagram shows the last reading from the mouse. Compare it
with the proposed settings before applying any changes.

- Mouse firmware must be at least 1.2.8. Wireless connections also require
  receiver **USB** firmware 1.2.0 or later (command 10). Check wired and
  wireless separately. Missing versions or incomplete button readings should
  keep Ultraclick unavailable.
- Record the active profile, release points, manual actuation and Intent Trigger
  for both buttons. Enable Ultraclick on the left, then the right, then both.
  Each selected button should report analog mode and bit 1 of its command 31
  flags set. Bit 0 retains the manual Intent preference. A manual threshold
  of 0.10 mm alone does not imply Ultraclick.
- An actuation reading of 0 means that side is not calibrated. OpenMouse sends
  0 for it, still changes the other side, and refuses Ultraclick only for the
  uncalibrated side. With both sides at 0 it refuses every actuation change.
  This follows XPanel. No mouse with an uncalibrated side has been read yet.
- Switch the profile and change a click setting in one step. The driver reads
  the mouse once in between and refuses the change if the mouse does not report
  the selected profile.
- Text replies (commands 10, 11, 12, 14 and 62) may carry an outer length one
  byte short, as the UltralightX receiver sends commands 10 and 11. Whether the
  Starlight X receiver does the same is unknown, so both framings are accepted.
- Check that the effective actuation is fixed at 0.10 mm and Intent Trigger
  stays on. Change the other button or its reset distance. Command 53 should
  use zero for each locked threshold and leave that stored value alone.
- Verify each change with a fresh six-byte command 31 response on the same
  profile. A successful send alone does not confirm application. Check the
  manual settings after leaving Ultraclick, then reconnect and read again
  before drawing any conclusion about onboard storage. Restore the original
  settings at the end.

### SLX button travel

- In **Clicks**, press and release each button separately, then both together.
  Compare the live travel readings in µm with the valid sides of command 30
  reports. Pressing a button must not move the configured actuation point or
  stage a change.
- Check that a valid zero is shown as zero. An invalid side or a silent stream
  should show as unavailable. Verify that the other side still works.
- Leave **Clicks** and check that command 29 stops renewing the stream.
  Reopen the panel, then disconnect. The old session must not reopen the mouse
  or supply readings to a new session. Repeat on wired USB and the receiver.

## Zeromouse Blade II with Finalmouse Falcon module

Observed in Windows and Chrome on 2026-12-28. The vendor control collection uses page `ff00`, usage 1. The standard mouse collection on page 1, usage 2 is excluded.

- Wired `361d:0104` (Falcon module) exposes 63-byte output 2 and input 3 only. HIDAPI reconstructed descriptor in hex is `0600ff0901a101850319012901150026ff007508953f8102850219012901150026ff007508953f9102c0`. Firmware, status and lift-off requests on output 2 returned no input. The wired client identifies this setup and sends no commands. The USB name identifies the electronics only.
- Wireless `361d:0100` (UltralightX dongle) adds 63-byte output 4 and input 5. It shares the ULX protocol and USB name. Choose the Blade II in the app's model selector. Neither the USB name nor the serial prefix alone proves the shell model.

[Receiver fixture](../src/drivers/finalmouse/blade-ii.hex) contains selected full 64-byte reports, one per line including the report ID. Lines 1–18 capture OpenMouse's Chrome WebHID startup requests and responses. Serial and manufacturing date reports are omitted. Output 4 asks for lift-off and all settings, output 2 asks for USB firmware. Replies 3 and 4 on input 5 carry unsigned little-endian DPI and Hz. Receiver firmware fields can omit the terminating zero, so keep the final printable byte.

Lines 19–28 pair UI writes with actual acknowledgements or fresh HIDAPI reads. The receiver answered 1,500 for 1,550 DPI. Direct 1,500 and 1,600 DPI writes matched. Polling changed to 4,000 Hz and back to 8,000 Hz. Each trial restored the initial values. Fresh reads and a Chrome production reload confirmed 1,600 DPI and 8,000 Hz. These are configured values, not independent sensor or timing measurements. Other setters and firmware updates were not exercised.
