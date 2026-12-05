# ASUS ROG Harpe Ace Mini protocol notes

Device: ROG Harpe Ace Mini (P716). Wired USB `0x0B05:0x1B63`; the same mouse
behind a ROG Omni receiver `0x0B05:0x1ACE` is identified by pair-list product
id `0x0B05:0x1B65`.

Tags used throughout: **[verified]** sent to the hardware and read back,
**[captured]** seen in a reply or in a vendor capture but not read back,
**[assumed]** taken from a public source and not confirmed on this unit.

## Transports [verified]

Three different report ids are involved and they belong to different objects.
Mixing them up sends valid-looking frames that the receiver ignores.

| Path | Usage page | Report id | Data bytes | What it carries |
| --- | --- | --- | --- | --- |
| Wired mouse `0x1B63` | `0xFF01` | `0` | 64 | Every command below |
| Receiver itself `0x1ACE` | `0xFF02` | `1` | 63 | Pair list, firmware, booster, pairing |
| Paired mouse on the receiver | `0xFF02` | from the pair list | 63 | The same mouse commands, one byte shorter |

The pair list assigns a report id per paired device: 2 for a keyboard, 3 for a
mouse on the unit tested. `AsusHidClient` reads that id and speaks the normal
mouse protocol over it; it is not a receiver command. Frames are otherwise
identical between the two paths, which is why a single codec serves both.

Firmware readouts:

| Entity | Request | Field |
| --- | --- | --- |
| Mouse | `12 00` | bytes 14-16, BCD patch/minor/major |
| Receiver | `a1 01` | bytes 4-6 |

The tested pair reports mouse `1.00.15` and receiver `7.00.08`. Only models that
declare `firmwareVersion: true` decode the mouse field: the same three bytes mean
something else on other ASUS models, and guessing a version is worse than
showing none.

## Verification status

Everything marked [verified] was measured on hardware during bring-up, between
2026-11-30 and 2026-12-04, over both paths. The driver was **not** re-verified on
hardware after the branch merged upstream `main`; that merge does not touch the
wire. `payload()` and the input-report listener are unchanged from the version
these notes describe, and the `FF AA` retry under *Sleep and refusals* was added
during bring-up, before the merge. Automated coverage, not a second hardware
pass, is what guards the merged code.

One setting is absent rather than unverified: debounce. The vendor tool has no
debounce control for this model, so the notes below carry no frame for it and
the driver does not declare the capability.

## Read commands [verified]

| Request | Contents | Notes |
| --- | --- | --- |
| `12 00` | active profile (byte 10), active DPI stage (byte 11), firmware (14-16) | |
| `12 03` | lighting: mode (byte 4), brightness (5), colour (6-8) | |
| `12 04 00` | polling (12), angle snapping (16), angle tuning (18-19); byte 14 is left alone by the vendor tool | offsets assume 4 DPI stages: `4 + stages * 2 + field` |
| `12 04 02` | DPI values, X at `4 + i * 4`, Y at `6 + i * 4` | |
| `12 06` | lift-off distance (byte 7) and sensor block | |
| `12 07` | battery (4), voltage (7-8), charging (9), power config (4-11) | |
| `12 12 02` | serial number, 12 ASCII characters | **[captured]**; not read by this driver, and no unit's serial is recorded here. `12 12 00` answers all zeroes |

There is no read command for button mappings, lighting sync or surface
calibration. Those three are write-only and the application keeps its own
record, see *Write-only settings*.

## Write commands

Every write is followed by `50 03`, which commits the change to device memory.
Omitting it leaves the value live but not stored. Gear Link waits about half a
second before the commit; this driver sends it back to back, and every setting
that can be read back does survive a reconnect. The three write-only settings
cannot be checked that way, only by using them.

### Lighting [verified]

```
51 28 <zone> 00 <mode> <brightness> <r> <g> <b> <c0> <c2> <speed>   then 50 03
```

Modes: static `0x00`, breathing `0x01`, colour cycle `0x02`, reactive `0x04`,
battery `0x06`, off `0xF0`. `0x03` is unused by this firmware. Brightness is
0/25/50/75/100. Reading back `12 03` returns the same values, including mode
`0xF0` for off, so the card can show the real state instead of guessing.

### Performance [verified]

The field selector is fixed: polling `04`, angle snapping `06`. Angle tuning
uses `0x0b` and is the only signed value here.

```
51 31 <stage> 00 <dpi LE16> <colour>         DPI stage value
51 31 09 00 <stage+1>                        active stage
51 31 04 00 <rate index>                     polling
51 31 06 00 <0|1>                            angle snapping
51 31 0b 00 <int16 LE>                       angle tuning
```

All of these are read back through `12 04` and survive a reconnect.

### Power [verified]

```
51 37 00 00 <sleep> 00 <warning> <batteryType> <charge>   then 50 03
```

Sleep is an index into `[1, 2, 3, 5, 10]` minutes, `0xFF` for never. The warning
level is 0/10/20/30/40/50 %. Battery type is 0 for dry cells and 1 for
rechargeable; the device may answer 0 even when it is rechargeable, so the page
reset writes 1 explicitly.

### Surface calibration [captured]

```
51 35 01 00 ff      enter calibration; reply offset 6 = 01 on success, 00 fa on failure
```

The mouse has no readback for the result, so the application stores the outcome
locally and labels it as a local record. A failed attempt is retried once before
reporting failure.

Both attempts send the same five bytes and the reply carries no request
identifier, so a first attempt that times out and answers very late cannot be
told apart from the second attempt's own sample by content. The driver waits for
200 ms of silence on the channel before the retry, which absorbs an ordinary
late reply, but a reply that arrives after that window and during the second
sample would be read as the second attempt's result. Removing the retry would
remove the ambiguity at the cost of making the user press the button again after
a slow sample; the retry is what the vendor tool does, so it is kept.

Gear Link sets the lift-off distance to Low before every manual run and saves
it, so the sample is taken from a known sensor state. This driver does the same,
which means **running a calibration overwrites the user's lift-off setting**.
That side effect is not visible in the calibration card.

### Buttons [captured]

```
51 21 00 00 <button LE16> <action LE16>   then 50 03
```

One button per frame. Ids:

| Button | Id | Editable |
| --- | --- | --- |
| Left | `0x01F0` | no; official UI greys it out, but reset still writes it |
| Right | `0x01F1` | yes |
| Wheel click | `0x01F2` | yes |
| Backward | `0x01E4` | yes |
| Forward | `0x01E5` | yes |
| Scroll up | `0x01E8` | yes |
| Scroll down | `0x01E9` | yes |
| Bottom DPI switch | `0x01E6` | yes; not listed in the vendor UI |

Actions are the same numeric space: `0x01E3` double click, `0x01E4`/`0x01E5`
backward/forward, `0x01E6` DPI switch, `0x01E7` sniper, `0x01E8`/`0x01E9` scroll,
`0x01F0`-`0x01F2` left/right/wheel, `0x01FF` disabled. Keyboard remaps use
`0x00xx` with the low byte as the HID usage (`A` = `0x0004`); multimedia uses
`0x00F0`-`0x00F6` (play/pause, stop, previous, next, mute, volume down, volume
up). "Restore default" writes `button == action` for every button.

The vendor's own reset writes only the seven buttons it shows; ours adds the
bottom DPI switch so all eight return to their identity action. That eighth frame
is an addition, not a captured behaviour: the vendor tool has no row for that
button and therefore no default to restore.

**This frame carries a single usage and no modifier byte.** A button sends one
key, never a combination. The vendor tool records `Ctrl+C` and friends through a
keyboard hook in its Companion service; the device only ever receives `0x01FF`.

The vendor tool's virtual keyboard offers the complete layout: the punctuation
row, the numeric keypad, `PrtSc`/`ScrLk`/`Pause` and the navigation cluster. That
rules out a fixed-function firmware table, so punctuation and function keys are
storable usages rather than indexes into a preset list. Punctuation remaps were
bound and observed to type the right character.

The bottom DPI switch is the one button the vendor UI does not offer, and the
only one with no mirrored default to copy. Its id comes from the action enum; it
takes the same `51 21` frame as the other seven.

**The mapping cannot be read back.** Neither the vendor tool nor Armoury Crate
issues a read for it: on page load they push their own cached mapping to the
mouse instead. The application therefore stores what it wrote, per device and per
profile, and shows "not read back" when it has no record. Pressing the button is
the only confirmation that a write took effect.

### Profiles [verified]

```
50 02 <index>      switch to profile 1-5, index from 0
50 04              factory reset prefix   \
51 36 00 00 01     preset surface          >  50 04, 51 36, then 50 03 twice
50 03              save                   /
```

`51 21` applies to the current profile, so each of the five slots can hold
different actions; switching sends `50 02` alone and rewrites nothing.
`51 36 00 00 01` has no confirmed standalone effect and is only used as part of
the factory-reset sequence.

### Omni receiver [verified]

Pairing mode, unpair and reboot use the `a2` command family; the pair list comes
from `a1`. The receiver is shared with ASUS keyboards and reports each paired
device with its own report id, so a mouse command must be addressed to the id the
pair list names rather than to report 1.

## Scope

| Scope | Settings |
| --- | --- |
| Per profile | button mappings, lighting, angle tuning, angle snapping, four DPI values, active stage, polling, lift-off distance, power |
| Device-wide | preset surface (`51 36`), lighting sync (`51 42`), factory reset |

Evidence: eight capture rounds covering lighting, power, DPI and polling, profile
switching, sync and reset, off mode, and the factory values of all five slots.

## Write-only settings

| Setting | Why it cannot be read | What the app does |
| --- | --- | --- |
| Button mappings | No read command exists on either path | Stores its own record; labels it as not read back |
| Lighting sync (`51 42`) | No read command | Session state only, shown as a local record |
| Surface calibration | Reply carries a status, not a result | Stores the outcome locally |
| Sniper target DPI | No setting exists; firmware decides | Maps the action only, documents the gap |

## Not implemented

- **Macros.** The vendor tool records them to `.GMAC` files on the PC (3 bytes
  before saving, 128 after) and replays them through a Companion service and
  filter driver. Saving and assigning a macro produced four `51 21 ... FF 01`
  frames and no macro payload. A pure WebHID client cannot replay them.
- **Modifier combinations.** Same reason: recorded by the Companion keyboard
  hook, sent to the device as `0x01FF`.
- **Windows shortcuts, text input, stealth mode, Copilot, microphone mute.** All
  Companion-carried; the device receives `0x01FF` for every one of them.
- **DPI up/down (`0x01F3`/`0x01F4`).** Present in the vendor enum, absent from
  this model's action list. Writing them is acknowledged but changes nothing:
  ten to twenty consecutive presses left `12 04` unchanged.
- **Side keys 1-6 (`0x01EA`-`0x01EF`) and profile action (`0x01E0`).** In the
  enum, not in this model's list. The two physical side buttons are backward and
  forward, not side keys 1 and 2.
- **8 kHz polling.** Needs the ROG Polling Rate Booster, which was not available.
  The driver reads the booster byte and does not raise the 1000 Hz cap without it.
- **Debounce.** Gear Link has no debounce control on this model and no read path
  for one, so `51 31 05` is not implemented and the model does not declare the
  capability. Its performance reset leaves settings-block byte 14 untouched,
  which is the only hint that the firmware may keep a value there; nothing a
  user can reach exposes it.

## Sleep and refusals [captured]

A frame sent while the mouse is asleep, out of range, or refusing the request is
answered `FF AA`. The first command after an idle spell is often applied by the
firmware anyway, so the driver retries `FF AA` once after a short delay and
treats a second one as a real refusal.

## Automated coverage versus hardware coverage

The automated suite pins exact request bytes for every setter and the reply
parsing for every getter, plus two frame orders that carry meaning: the
factory-reset sequence (`50 04`, `51 36`, then two `50 03`) and the order the
button reset writes its defaults in.

Hardware coverage is finer on some axes and coarser on others:

- Every setting above was exercised on both the wired and the receiver path
  during bring-up.
- Button coverage has two axes and they were not crossed. By button: every
  assignable button except scroll up and scroll down was given at least one
  remap. By action: each class (mouse action, multimedia, a keyboard letter,
  punctuation) was exercised on some button. The full button-by-action grid was
  not walked, because the frame carries a single 16-bit value and nothing about
  the button changes how that value is encoded.
- The Omni simulator in the consuming repository models the wired path only
  (report 0, 64 bytes). The receiver path is covered by hardware, not by
  simulation.

## Validation

- `npm run check` passes: 3,732 tests in the package, 62 of them for the ASUS
  driver.
- The paired application passes its build, test, bundle-size and audit gates
  against the local package.
