# PadLab ESP32 Gamepad Control Center

PadLab is a local desktop-style configuration app for the ESP32-WROOM-32 Xbox-compatible Bluetooth controller. It provides independent joystick calibration and response tuning, a live gamepad tester, local profiles, and a bounded macro/script editor.

The project mirror did not contain firmware files. The `firmware/PadLabGamepad` folder is therefore a complete companion sketch based on the controller firmware architecture and GPIO/calibration values preserved in the referenced conversation.

## Run the app

1. Install Node.js 20 or newer if it is not already installed.
2. Double-click `run.bat` to launch the app through localhost.
3. Use Microsoft Edge or Google Chrome on a computer with Bluetooth LE. Allow the browser to access Bluetooth when prompted.
4. To use it as a separate desktop window, open the browser menu and choose **Install this site as an app**.

The app server listens only on `127.0.0.1:8765`; it has no npm packages or external service dependencies. Profiles are stored in this browser on this computer. Use **Export profile** to create a portable JSON file or **Import a profile** to load one.

The app can edit and export profiles without the controller connected. Opening `index.html` directly will display the app, but Bluetooth requires the localhost launch from `run.bat`. Device connection, live readings, saving settings to the ESP32, and running macros require the PadLab firmware bridge below. The Gamepad tester uses the browser Gamepad API and can test controls whenever Windows and the browser expose the Bluetooth controller as a gamepad; it does not require the PadLab GATT connection.

## Test controller buttons

Open **Gamepad tester** and keep the PadLab tab focused; it starts scanning automatically. If the controller was already connected, press a button or move a stick while PadLab is focused so the browser exposes it to this page. If the browser reports the standard gamepad layout, PadLab labels the face buttons, triggers, menu buttons, stick clicks, and D-pad. If it reports an unknown layout, PadLab shows numbered raw buttons instead. This is an input monitor only; it does not emulate button presses or inject inputs into games.

If PadLab was already open when an update was made, reload it with **Ctrl+Shift+R** once to refresh the browser app files.

## Flash the firmware

The Arduino sketch is ready at `firmware/PadLabGamepad/PadLabGamepad.ino`; its BLE bridge header is next to it. Open that sketch directly in Arduino IDE.

Install these libraries in Arduino IDE:

- ESP32 board support for Arduino
- The same **ESP32-BLE-CompositeHID** library used by the existing controller firmware
- **NimBLE-Arduino 2.x** (2.4 or newer is recommended for services added to a running BLE server)
- **ArduinoJson 7**
- **Adafruit NeoPixel**
- **Callback** (required by ESP32-BLE-CompositeHID)

Select **ESP32 Dev Module**, compile and upload. The sketch keeps the existing Xbox HID device and adds PadLab's custom GATT service to the NimBLE server started by CompositeHID. The service is advertised under the same `ESP32 Gamepad` name. No USB serial configuration link is used because GPIO1 and GPIO3 are wired to LB and LT.

After upload, open PadLab in Edge or Chrome and choose **Connect controller**. If Windows currently has the controller connected, disconnect it temporarily (do not remove/unpair it) so the ESP32 advertises and appears in the browser chooser. Select **ESP32 Gamepad**. The browser then connects to the custom GATT service on the same BLE device.

### If the controller does not appear

Windows pairing only connects the controller's Xbox HID function; it does not install PadLab's BLE configuration service. First upload the PadLab sketch above. Then temporarily disconnect the controller from Windows Bluetooth while opening the device chooser, so the controller can advertise. In the chooser select **ESP32 Gamepad**. If you select it and PadLab reports that the configuration service is missing, the old firmware is still running or the upload did not complete. Macros reach a game only while the host has an active Xbox HID connection; whether Windows maintains that connection alongside the app's GATT session depends on its Bluetooth stack.

## Wiring guide

| Component / signal | ESP32 GPIO | Wiring / calibration |
|---|---:|---:|
| Left stick X / VRx | GPIO32 | centre 1886; range 0–4095; deadzone 75 |
| Left stick Y / VRy | GPIO33 | centre 1856; range 0–4095; deadzone 75 |
| Right stick X / VRx | GPIO34 | centre 1840; range 0–4095; deadzone 75 |
| Right stick Y / VRy | GPIO35 | centre 1815; range 0–4095; deadzone 75 |
| Face buttons: A / B / X / Y | A=GPIO4, B=GPIO18, X=GPIO16, Y=GPIO5 | — |
| Shoulder buttons and triggers | RT=GPIO22, RB=GPIO23, LT=GPIO3, LB=GPIO1 | — |
| D-pad directions | Up=GPIO25, Left=GPIO14, Down=GPIO27, Right=GPIO26 | — |
| Menu buttons / stick clicks | Start=GPIO17, Select=GPIO13, L3=GPIO21, R3=GPIO19 | — |
| WS2812 data (DIN) | GPIO2 | LED status: blue while waiting, green when Xbox HID is connected; share GND and power per module rating. |

Joystick wiring: connect each module VCC to ESP32 3V3, GND to common GND, and X/VRx and Y/VRy outputs to the GPIOs above; keep analog outputs at or below 3V3. Button wiring: connect each switch between its assigned GPIO and GND; the firmware uses internal pull-ups, so pressed reads LOW. All component grounds must be common. The ADC range is 0–4095; X axes are normal and Y axes inverted. GPIO1/3 are used by LB/LT, so keep USB serial logging disabled. GPIO2/GPIO5 are boot-strapping pins; disconnect the LED or Y button if booting fails. Centre capture averages recent readings; move each axis to its physical endpoint before min/max capture.

## BLE configuration protocol

The app and firmware share these UUIDs:

| GATT item | UUID | Access |
|---|---|---|
| PadLab service | `7a1f0001-5e8d-4c91-a3b2-4e5350470001` | Custom service on the existing NimBLE server |
| Control | `7a1f0002-5e8d-4c91-a3b2-4e5350470001` | Write JSON command, max 480 bytes |
| Status | `7a1f0003-5e8d-4c91-a3b2-4e5350470001` | Read and notify JSON status/telemetry |

The app sends `{"op":"get"}` to read the current settings and `{"op":"config","axes":{...}}` to apply calibration. The firmware validates those values, uses them in its ADC-to-Xbox-axis mapping, and stores the settings in ESP32 NVS flash. The status characteristic sends the saved settings and four raw ADC readings at 10 Hz for the live preview and calibration capture. Macro steps use compact arrays on the BLE control channel to stay within its 480-byte command limit.

Macro profiles stay on the computer and are included in profile export. When **Run on controller** is pressed, PadLab sends the selected sequence to the ESP32. The firmware emits timed Xbox controller button/stick reports; it does not install a background service or inject input into another process.

The firmware accepts up to 8 steps and 5 repeats, with a total run capped at 15 seconds. Face buttons, shoulders, triggers, D-pad directions, stick clicks, stick positions, and waits are supported. The run is finite, the editor has an explicit stop control, and physical button input is combined with macro button state so a macro release does not cancel a physically held button. Stopping the app or disconnecting BLE does not extend a macro's timer; the ESP32 completes the bounded run unless it receives a stop command.

Games and platforms decide whether standard controller reports are accepted. Some games disallow automation or restrict input behavior; follow their rules. PadLab does not promise compatibility with every game and cannot bypass anti-cheat or game restrictions.

## Hardware notes

- GPIO1 and GPIO3 are ESP32 UART pins and are used by LB/LT here. The sketch deliberately does not use `Serial`.
- GPIO2 and GPIO5 are ESP32 boot-strapping pins, matching the existing wiring; confirm the board still boots reliably with those buttons and the LED connected.
- The configuration link and Xbox HID both use BLE. The ESP32 and computer must permit the HID connection and the app's GATT connection to coexist. If connection capacity is limited by the installed NimBLE configuration, set the peripheral connection limit to at least two.
- No controller or ESP32 was connected in this workspace. The desktop app and firmware bridge have not been exercised against the physical device here.
