# VAXEE Control Center protocol

Source: the public [VAXEE Control Center](https://vcc.vaxee.cn/index.php), version 3.6, specifically its `api/api_core.js`, `api/api.js`, and `api/paramter.js` modules. The global site has the same page but currently serves a browser challenge to automated requests. The code in this repository is an independent implementation of the commands exposed by those modules.

The site advertises USB VID `3057`, the `FF05:0001` control collection, feature report `0E`, and the product IDs in `src/vaxee/index.ts`. Requests are 63 data bytes after the report ID. The panel sends a request, waits 100 ms, then reads feature report `0E`. On Windows the WebHID `DataView` includes the report ID at byte 0, so payload data begins at byte 5; implementations must also tolerate platforms that strip the prefix. Read replies carry `A5 <command> 01 <length> <data...>` and write acknowledgements carry `A5 <command> 03 01 01 ...`. The battery value is in 5% steps, which the panel multiplies by five.

A receiver can answer the previous request when another application is polling the same collection. The Control Center retries a failed read; the driver does the same with a short pause before resending.

OpenMouse exposes all four DPI stages, the active stage, polling rate, battery, lift-off distance, click latency, Motion Sync, Competitive/Standard tracking mode, and trajectory. DPI stage values, the active stage, polling, LOD, click latency, Motion Sync, tracking mode, and trajectory writes are followed by a read-back. Over USB the firmware disables Standard tracking mode, so the driver refuses that write and the app disables the switch. The driver limits DPI writes to the common 100–26,000 range in steps of 50 and limits the polling choices to rates the current wired or receiver path can safely use. Switching to Standard mode requires 1,000 Hz or lower. VAXEE's newer 3954 models expose additional DPI and 8 kHz options, while the Control Center also supports profiles and key remapping. Those need model-specific verification before they are exposed here.

No model or connection path had been exercised on physical hardware when the driver was added. To validate one, record the mouse and receiver USB IDs, firmware versions, control-collection descriptor, and sanitized replies for commands `01`, `02`, `04`, `07`, `09`, `0A`, `0B`, and `10`. Test read-back after each setting change and note which writes persist after reconnection. The receiver may report a mouse PID distinct from its own USB PID. Avoid sharing device serial numbers or raw captures with personal data.

## Hardware verification

A VAXEE E1 Wireless (mouse PID `0x1010`) behind the VXD02 4K receiver
(`3057:2001`, product string `VAXEE 4K Wireless 1.0`) was tested on Windows
WebHID. The official Control Center and the driver both report four enabled
stages: 400 / 800 / 800 / 3,200 DPI, with stage 3 active at 800 DPI and
1,000 Hz polling. The mouse reported firmware `0x0059`, low LOD, tracking mode
1 (Competitive, Motion Sync off), trajectory 0 (Smooth), click latency 0 ms,
and a battery level of 7 steps (35%) while discharging.

Measured replies (report ID included):

```text
mouse PID    0E A5 0A 01 02 10 10
DPI stage    0E A5 02 01 01 03
DPI enabled  0E A5 03 01 04 01 01 01 01
DPI stage 1  0E A5 04 01 03 01 90 01   (400 DPI)
DPI stage 2  0E A5 04 01 03 02 20 03   (800 DPI)
DPI stage 3  0E A5 04 01 03 03 20 03   (800 DPI)
DPI stage 4  0E A5 04 01 03 04 80 0C   (3,200 DPI)
click       0E A5 05 01 01 05           (index 5 = 0 ms)
tracking    0E A5 08 01 01 01           (Competitive, Motion Sync off)
trajectory  0E A5 13 01 01 00           (Smooth)
polling     0E A5 07 01 01 02
LOD         0E A5 09 01 01 01
battery     0E A5 0B 01 01 07
charging    0E A5 10 01 01 00
firmware    0E A5 01 01 02 59 00
```

A stage write is acknowledged with `0E A5 04 03 01 01` and read back as
`0E A5 04 01 03 <stage> <DpiLow> <DpiHigh>`. When the edited stage is the
active one, the driver selects that stage again with a `0x02` write so the
firmware applies the new DPI to the sensor; the Control Center does the same.
Stage 3 was written to 800 DPI and read back as
`0E A5 04 01 03 03 20 03`. Click latency 2 ms (index 1),
Motion Sync on (value 3), Standard mode (value 2), and Stable trajectory
(value 1) were also written and read back, then restored. Polling and LOD
writes were acknowledged and read back. Persistence across a power cycle has
not been tested.

The same E1 was tested over USB (`3057:1010`, product name `VAXEE E1
Wireless`). It exposed the same `FF05` collection and the same four stages and
active stage. Motion Sync, click latency, Stable trajectory, 500/1,000 Hz
polling, stage values and the active stage were written and read back, then
restored. The wired firmware refuses Standard tracking mode; the driver
rejects that write while Competitive mode and Motion Sync remain available.
