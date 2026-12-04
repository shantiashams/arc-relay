# Arc Relay

A Windows Wallpaper Engine project with a personalized boot sequence, an interactive laptop X-ray, live device alerts and a four-hour sensor recorder.

[Steam Workshop](https://steamcommunity.com/sharedfiles/filedetails/?id=3842323558) · [Download the wallpaper and Windows companion](https://github.com/shantiashams/arc-relay/releases/latest)

## Open the wallpaper

1. If you have the ZIP, extract the entire **Arc Relay** folder to a permanent location.
2. Double-click **Open Arc Relay.cmd**. The launcher locates Wallpaper Engine, starts the local sensor companion, and applies the project.
3. Each boot asks the companion to rediscover your machine, CPU, GPU and cooling sensors. The weather station reports separately. A personalized welcome follows the scan. Choose **Enter dashboard** to skip the greeting. **Configure → Reload & rescan hardware** or the terminal command `boot` reloads the wallpaper and requests a fresh hardware inventory.

For a windowed preview, run the following command from the Arc Relay folder.

```bat
"Open Arc Relay.cmd" -Preview
```

To add the project to another Wallpaper Engine library, copy the complete Arc Relay folder into that installation’s `wallpaper_engine\projects\myprojects` folder. Select **Arc Relay** in the Installed tab and run **telemetry\Start Telemetry.cmd** for hardware readings. The native project manifest is **project.json**. [Wallpaper Engine web project guide](https://docs.wallpaperengine.io/en/web/first/gettingstarted.html)

## Inspect the chassis and replay a session

1. Drag the laptop to rotate it and double-click to reset the view. Choose **Chassis X-ray** to lift the keyboard deck and reveal the CPU, GPU and cooling fans. The adjacent panel and synchronized two-minute traces show GPU temperature, power, and cooling fan speed.
2. Open **Session recap** and choose **30 min**, **1 hour**, or **4 hours**. To isolate a game or render, choose **Start session** before you begin and **Finish session** afterward. **Marked session** displays that interval within the available history.
3. Click a recorded peak to rewind the X-ray to that sample. For another moment, click the trace or move the playhead, then choose **Inspect in X-ray**. **Return to live** resumes current readings. Session notes estimate fan recovery when the recording includes a sustained GPU load, a preceding fan baseline, and enough subsequent cooling samples.

## Type in Configure or the terminal

Click **Configure → Welcome name**, **Weather station**, or the command field under **Event console**. For physical keyboard input with the companion running, press **Ctrl + Alt + Enter** while the field is open. Type in the Windows dialog and press **Enter** to submit or **Esc** to cancel. If another application owns the shortcut, open **telemetry\Open Keyboard.cmd** while the field is open. The wallpaper’s on-screen keys also work with the mouse.

Type arithmetic directly. `52/12` gives `4.33333333333`. The calculator supports parentheses, powers, percentages, `sqrt(…)`, `abs(…)`, and `ans` for the previous result in this session. Use `help` for wallpaper commands. `xray` opens the chassis, `recap` opens the recorder, and `live` resumes current readings.

## Personalize the dashboard

For the optional offline British voice **Kokoro Fable**, run `py -3.13 telemetry/fable/install.py` from this folder with 64-bit Python 3.13 installed, then restart the telemetry companion. In **Configure → Welcome briefing**, select **Kokoro Fable**. The installer downloads the model once for your Windows account. Your briefing text and sensor readings are synthesized locally.

- Choose a preset or pick custom primary, accent, and background colors. **Configure** also controls animations, scanlines, audio response, the clock format, and weather units.
- In **Configure → Welcome name**, enter a name and choose **Save name & preview welcome**. The name persists on this computer. You can also set it in Wallpaper Engine’s properties. Type `welcome` to replay the greeting.
- Under **Configure → Welcome briefing**, select an installed voice, adjust speaking speed and volume, or turn speech off for the short greeting. **Preview briefing** and the terminal command `welcome` use your current readings. Choose **Enter dashboard** or press Esc to stop the briefing immediately.
- The briefing greets you by name, gives today’s high and low in the configured weather units, and reports the CPU and GPU thermal status. Each spoken phrase cues its own animation. The companion speaks locally with Windows voices. A browser preview can use an installed local browser voice, and captions carry the briefing when speech is unavailable. Automatic voice selection prefers a British English voice when installed.
- With the companion running, USB, audio, Bluetooth, Wi-Fi and Ethernet changes can trigger a brief 3D overlay. On a laptop, the charger alert shows the switch to AC or battery power. Use **Configure → Preview device alert** to try either direction. The terminal commands `fx ethernet on` and `fx charger off` preview a wired connection and a switch to battery.
- In Wallpaper Engine, save permanent preferences in the wallpaper’s property panel. The on-wallpaper controls apply immediately to the current session.
- The initial weather station is **Tehran, IR**. Enter a city and country code such as **London, GB**, or coordinates such as **35.69, 51.42**.

## Sensor companion and storage

The Workshop wallpaper runs on its own and includes the boot graphics, chassis, on-screen keyboard, weather, audio spectrum, and color controls. Install and run the optional **Arc Relay Telemetry** Windows companion for hardware discovery, live sensor readings, recording, and the physical keyboard dialog.

The companion samples every two seconds while it runs, including when Wallpaper Engine pauses during a game. It keeps up to four hours of readings in `%LOCALAPPDATA%\Arc Relay\history-v2.bin` and serves them to the wallpaper over this computer’s loopback interface. If disk storage is unavailable, it keeps readings in memory for the lifetime of the companion. Gaps in the charts mark interruptions in sampling.

The overview covers processor and GPU load, memory, temperatures, fan RPM, GPU power, battery, disk capacity and I/O, and network traffic. **Sensor matrix** adds per-logical-processor load, thermal history, graphics and memory clocks, VRAM, processes, battery voltage, memory configuration, and active display modes. A dash marks an unavailable reading.

**Storage array** lists mounted local volumes, including USB sticks and external SSDs. It shows each volume’s Windows label and used and total space, and updates when Windows mounts or ejects a drive.

The launcher starts the sensors for your current sign-in. To have sensors ready whenever Wallpaper Engine starts after a reboot, open **telemetry\Sensor startup.cmd** from the permanent project folder and choose **E**. Choose **D** in the same tool to disable automatic startup. **telemetry\Stop Telemetry.cmd** stops the current session. The companion’s C# source and build script are included in **telemetry\source**.

## Weather and audio

Open-Meteo supplies current model conditions, a four-day forecast, and local sunrise and sunset times. The wallpaper refreshes weather every 15 minutes. A saved forecast can be shown for up to 24 hours and is marked **CACHED**. Station searches use Open-Meteo geocoding with GeoNames data. [Open-Meteo forecast API](https://open-meteo.com/en/docs) · [Weather data attribution](https://open-meteo.com/en/terms) · [GeoNames](https://www.geonames.org/)

The spectrum responds to system playback through Wallpaper Engine. When available, Windows media-session information adds the track and artist. To check the spectrum, play audio and enable Wallpaper Engine’s audio recording for the playback device. [Wallpaper Engine audio visualization](https://docs.wallpaperengine.io/en/web/audio/visualizer.html)

The renderer and fonts are included locally. Font licenses for Barlow, Barlow Semi Condensed, and IBM Plex Mono are in **fonts**.
