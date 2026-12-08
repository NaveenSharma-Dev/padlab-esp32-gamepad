# PadLab ESP32 Gamepad Control Center

PadLab is a local desktop-style configuration app for the ESP32-WROOM-32 Xbox-compatible Bluetooth controller. It provides independent joystick calibration and response tuning, a live gamepad tester, local profiles, and a bounded macro/script editor.

The `firmware/PadLabGamepad` folder contains the companion ESP32 sketch and BLE configuration bridge for the controller's GPIO mapping and calibration values.

## Component list

### Required parts

| Qty. | Component | What to look for |
|---:|---|---|
| 1 | ESP32-WROOM-32 development board | ESP32 DevKit-style board with USB programming connection and 3.3 V GPIO. |
| 2 | Two-axis analog joystick modules | Each module has VCC, GND, X/VRx, and Y/VRy. Power from 3V3 and make sure its analog outputs stay at or below 3.3 V. |
| 16 | Normally-open momentary buttons or switches | One each for A, B, X, Y, RT, RB, LT, LB, four D-pad directions, Start, Select, L3, and R3. The stick-click buttons can be built into the joystick mechanisms if they provide separate switch terminals. |
| 1 | WS2812 addressable LED or module | One data input (DIN), compatible with the firmware's GPIO2 signal. Check the module's supply and logic-level requirements. |
| As needed | Hookup wire and a way to mount the parts | Breadboard for a temporary build, or solderable prototyping board and an enclosure for a finished controller. |
| 1 | USB data cable for the ESP32 board | Must support data for uploading firmware; a charge-only cable will not work. |

### Helpful LED wiring parts

These are commonly used when wiring a bare WS2812 LED or strip; follow the LED module's own requirements:

- A 330–470 Ω resistor in series with the GPIO2 data line, placed near the LED data input.
- A bulk capacitor (often 500–1000 µF) across the LED supply and ground near the LED, with a voltage rating above the supply voltage.
- If the LED is powered at 5 V and does not reliably accept 3.3 V data, a 3.3-to-5 V logic-level shifter for the data line.

The wiring guide below gives the exact GPIO assignment for each joystick axis, button, and the LED. Join all grounds. Do not power joystick modules in a way that lets their analog outputs exceed the ESP32's 3.3 V input limit. This parts list does not specify a battery or charging circuit; choose those only as a separate, properly rated power design.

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

Use this as a signal-by-signal connection list for the ESP32-WROOM-32. GPIO numbers below are the numbers printed in the firmware pin map. Connect every component ground to ESP32 GND so the signals share a common reference.

### Joystick modules

For each analog joystick module, connect VCC to ESP32 3V3, GND to ESP32 GND, then connect the module's X and Y output pins as shown.

| Joystick | Module output | Connect to ESP32 | Centre ADC | Deadzone |
|---|---|---:|---:|---:|
| Left | X / VRx | GPIO32 | 1886 | 75 |
| Left | Y / VRy | GPIO33 | 1856 | 75 |
| Right | X / VRx | GPIO34 | 1840 | 75 |
| Right | Y / VRy | GPIO35 | 1815 | 75 |

The firmware reads 12-bit ADC values (0–4095). The starting calibration range is 0–4095 on every axis. X axes are non-inverted; Y axes are inverted. You can recalibrate min, centre, max, deadzone, gain, curve, and direction in PadLab.

### Push buttons

Each button is a simple switch: connect one terminal to its GPIO and the other terminal to GND. The firmware enables the ESP32's internal pull-up, so a pressed button reads LOW. No external pull-up resistor is needed for these button inputs.

| Button group | Button | GPIO |
|---|---|---:|
| Face | A | 4 |
| Face | B | 18 |
| Face | X | 16 |
| Face | Y | 5 |
| Shoulder / trigger | RT | 22 |
| Shoulder / trigger | RB | 23 |
| Shoulder / trigger | LT | 3 |
| Shoulder / trigger | LB | 1 |
| D-pad | Up | 25 |
| D-pad | Left | 14 |
| D-pad | Down | 27 |
| D-pad | Right | 26 |
| Menu / stick click | Start | 17 |
| Menu / stick click | Select | 13 |
| Menu / stick click | L3 | 21 |
| Menu / stick click | R3 | 19 |

### WS2812 status LED

| LED connection | ESP32 connection |
|---|---|
| Data In (DIN) | GPIO2 |
| Ground | ESP32 GND (shared ground) |
| Power | Use the voltage required by your WS2812 module |

The LED is blue while waiting and green when Xbox HID is connected. Connect the LED's DIN input, not its DOUT output, to GPIO2.

### Quick wiring checks

1. Tie the joystick grounds, button grounds, LED ground, and ESP32 GND together.
2. Connect joystick VCC to 3V3; do not connect joystick analog outputs to 5V.
3. Wire each button between its listed GPIO and GND. Pressed means the pin is pulled LOW.
4. GPIO1 and GPIO3 are used by LB and LT, so keep USB serial logging disabled while those buttons are connected.
5. GPIO2 and GPIO5 are ESP32 boot-strapping pins and are used by the LED and Y button. If the board fails to boot, disconnect those loads while troubleshooting.

The app's centre capture averages recent live samples. For min/max capture, move one axis to its physical limit before pressing capture.

## Five-minute idle standby

After five minutes without button presses, stick movement, a running macro, or a PadLab command, the firmware enters standby. It sends a neutral gamepad state, turns off the status LED, pauses joystick telemetry, and ignores controller inputs except the wake gesture. To wake it, press and hold **LT + RT together for about 0.8 seconds**, then release both triggers before using them normally. The GPIO mapping stays the same: LT is GPIO3 and RT is GPIO22. BLE remains connected, so the host does not need to pair again.

This is a BLE-preserving standby state, not ESP32 deep sleep: the ESP32 and BLE radio remain powered to keep the connection and watch for the trigger gesture, so battery savings are limited. On the classic ESP32, deep-sleep external wake is restricted to RTC-capable GPIOs; the existing GPIO3/GPIO22 trigger pins are not in that set. A deeper sleep design would require different trigger wiring and would disconnect BLE while asleep.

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
