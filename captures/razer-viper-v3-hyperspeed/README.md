# Razer Viper V3 HyperSpeed (`1532:00b8`) button-mapping session, 2026-12-12

Stock HyperSpeed receiver, mouse firmware 2.0 (Razer's updater calls it
v2.00.02), Windows 11. Driven from Node over hidapi
(node-hid 3.4) with an unmodified `RazerHidClient` from this package; Razer
Synapse uninstalled and OpenMouse Desktop closed. The control interface was
`MI_00`, the collection whose only usage is Generic Desktop Mouse.

- `button-read-2026-12-12.hex` and `button-read-results-2026-12-12.json`:
  firmware, battery, then a class `0x02`/`0x8c` read of every control in
  `RAZER_BUTTON_CONTROLS` and `RAZER_TOGGLE_CONTROLS`. Reads only; the script
  refused any command without the getter bit.
- `button-write-roundtrip-2026-12-12.hex` and `button-write-results-2026-12-12.json`:
  three phases on separate connections, marked `# phase:` in the hex file.
  - `set`: `setButtonMapping` Mouse Button 4 → Right Click, Mouse Button 5 →
    Disabled, then a full read.
  - `read`: a fresh connection after the mouse was switched off and on at its
    power switch.
  - `restore`: both side buttons written back to Mouse Button 4 / 5, then a
    full read.

Each report line is `<ISO time> OUT|IN <90 bytes>`; the Windows report-id
prefix is stripped so the bytes match what WebHID sees. No serial read was
sent.

Physical checks, done by the mouse's owner between phases: after `set`, the
back side button opened a context menu and the forward side button did nothing;
both still behaved that way after the power cycle, before `read`.

See `docs/razer-testing.md`, "Viper V3 HyperSpeed buttons", for what this
settled.
