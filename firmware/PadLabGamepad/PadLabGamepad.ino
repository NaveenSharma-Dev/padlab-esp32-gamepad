// ESP32-WROOM-32 gamepad with the PadLab BLE configuration service.
// Hardware mapping and measured centres match the referenced controller project.

#include <BleCompositeHID.h>
#include <XboxGamepadDevice.h>
#include <Adafruit_NeoPixel.h>
#include "PadLabBridge.h"

#define LED_PIN 2
#define LED_COUNT 1
#define BTN_A 4
#define BTN_B 18
#define BTN_X 16
#define BTN_Y 5
#define BTN_RT 22
#define BTN_RB 23
#define BTN_LT 3
#define BTN_LB 1
#define PIN_DPAD_UP 25
#define PIN_DPAD_LEFT 14
#define PIN_DPAD_DOWN 27
#define PIN_DPAD_RIGHT 26
#define BTN_START 17
#define BTN_SELECT 13
#define BTN_L3 21
#define BTN_R3 19
#define LEFT_X_PIN 32
#define LEFT_Y_PIN 33
#define RIGHT_X_PIN 34
#define RIGHT_Y_PIN 35

const uint32_t INPUT_INTERVAL_MS = 5;
const uint32_t DEBOUNCE_MS = 18;
const uint32_t TELEMETRY_INTERVAL_MS = 100;
const uint32_t STANDBY_AFTER_MS = 5UL * 60UL * 1000UL;
const uint32_t STANDBY_WAKE_HOLD_MS = 800;
const int16_t STANDBY_AXIS_ACTIVITY = 4000;
const int16_t LEFT_X_CENTER = 1886;
const int16_t LEFT_Y_CENTER = 1856;
const int16_t RIGHT_X_CENTER = 1840;
const int16_t RIGHT_Y_CENTER = 1815;

Adafruit_NeoPixel statusLED(LED_COUNT, LED_PIN, NEO_GRB + NEO_KHZ800);
XboxGamepadDevice* gamepad = nullptr;
BleCompositeHID compositeHID("ESP32 Gamepad", "Custom ESP32", 100);
PadLabBridge padLab;

void OnVibrateEvent(XboxGamepadOutputReportData) { }
FunctionSlot<XboxGamepadOutputReportData> vibrationSlot(OnVibrateEvent);

struct ButtonInput {
  uint8_t pin;
  uint16_t xboxButton;
  bool previousReading;
  bool stableState;
  bool reportedState;
  uint32_t lastChange;
};

ButtonInput buttons[] = {
  {BTN_A, XBOX_BUTTON_A, HIGH, HIGH, false, 0},
  {BTN_B, XBOX_BUTTON_B, HIGH, HIGH, false, 0},
  {BTN_X, XBOX_BUTTON_X, HIGH, HIGH, false, 0},
  {BTN_Y, XBOX_BUTTON_Y, HIGH, HIGH, false, 0},
  {BTN_LB, XBOX_BUTTON_LB, HIGH, HIGH, false, 0},
  {BTN_RB, XBOX_BUTTON_RB, HIGH, HIGH, false, 0},
  {BTN_START, XBOX_BUTTON_START, HIGH, HIGH, false, 0},
  {BTN_SELECT, XBOX_BUTTON_SELECT, HIGH, HIGH, false, 0},
  {BTN_L3, XBOX_BUTTON_LS, HIGH, HIGH, false, 0},
  {BTN_R3, XBOX_BUTTON_RS, HIGH, HIGH, false, 0}
};
const size_t BUTTON_COUNT = sizeof(buttons) / sizeof(buttons[0]);
uint32_t lastInputUpdate = 0;
uint32_t lastTelemetry = 0;
uint32_t lastUserActivity = 0;
uint32_t wakeComboStartedAt = 0;
bool standbyMode = false;
bool wakeComboTiming = false;
bool wakeTriggersMustRelease = false;

void updateButtons() {
  const uint32_t now = millis();
  for (size_t i = 0; i < BUTTON_COUNT; ++i) {
    const bool reading = digitalRead(buttons[i].pin);
    if (reading != buttons[i].previousReading) {
      buttons[i].previousReading = reading;
      buttons[i].lastChange = now;
    }
    if ((uint32_t)(now - buttons[i].lastChange) >= DEBOUNCE_MS) {
      buttons[i].stableState = reading;
    }
    const bool effectiveDown = buttons[i].stableState == LOW ||
        padLab.macroButtonHeld(buttons[i].xboxButton);
    if (effectiveDown != buttons[i].reportedState) {
      buttons[i].reportedState = effectiveDown;
      if (effectiveDown) gamepad->press(buttons[i].xboxButton);
      else gamepad->release(buttons[i].xboxButton);
    }
  }
  const bool leftPhysical = digitalRead(BTN_LT) == LOW;
  const bool rightPhysical = digitalRead(BTN_RT) == LOW;
  if (wakeTriggersMustRelease && !leftPhysical && !rightPhysical) {
    wakeTriggersMustRelease = false;
  }
  const bool leftTrigger = (!wakeTriggersMustRelease && leftPhysical) || padLab.macroTriggerHeld(true);
  const bool rightTrigger = (!wakeTriggersMustRelease && rightPhysical) || padLab.macroTriggerHeld(false);
  gamepad->setLeftTrigger(leftTrigger ? XBOX_TRIGGER_MAX : 0);
  gamepad->setRightTrigger(rightTrigger ? XBOX_TRIGGER_MAX : 0);
}

void updateDpad() {
  bool up = digitalRead(PIN_DPAD_UP) == LOW || padLab.macroDpadHeld(XboxDpadFlags::NORTH);
  bool down = digitalRead(PIN_DPAD_DOWN) == LOW || padLab.macroDpadHeld(XboxDpadFlags::SOUTH);
  bool left = digitalRead(PIN_DPAD_LEFT) == LOW || padLab.macroDpadHeld(XboxDpadFlags::WEST);
  bool right = digitalRead(PIN_DPAD_RIGHT) == LOW || padLab.macroDpadHeld(XboxDpadFlags::EAST);
  if (up && down) up = down = false;
  if (left && right) left = right = false;
  uint8_t direction = XboxDpadFlags::NONE;
  if (up) direction |= XboxDpadFlags::NORTH;
  if (down) direction |= XboxDpadFlags::SOUTH;
  if (left) direction |= XboxDpadFlags::WEST;
  if (right) direction |= XboxDpadFlags::EAST;
  gamepad->pressDPadDirectionFlag((XboxDpadFlags)direction);
}

int16_t readAxis(const char* id, int pin) {
  return padLab.processAxis(id, analogRead(pin));
}

void updateJoysticks() {
  const int16_t lx = padLab.macroAxis("lx", readAxis("lx", LEFT_X_PIN));
  const int16_t ly = padLab.macroAxis("ly", readAxis("ly", LEFT_Y_PIN));
  const int16_t rx = padLab.macroAxis("rx", readAxis("rx", RIGHT_X_PIN));
  const int16_t ry = padLab.macroAxis("ry", readAxis("ry", RIGHT_Y_PIN));
  gamepad->setLeftThumb(lx, ly);
  gamepad->setRightThumb(rx, ry);
}

void updateStatusLED() {
  static bool previousConnection = false;
  static bool previousStandby = false;
  const bool connected = compositeHID.isConnected();
  if (connected == previousConnection && standbyMode == previousStandby) return;
  previousConnection = connected;
  previousStandby = standbyMode;
  if (standbyMode) statusLED.setPixelColor(0, statusLED.Color(0,0,0));
  else statusLED.setPixelColor(0, connected ? statusLED.Color(0,70,0) : statusLED.Color(0,0,80));
  statusLED.show();
}

bool hasUserActivity() {
  static const uint8_t activityPins[] = {
    BTN_A, BTN_B, BTN_X, BTN_Y, BTN_RT, BTN_RB, BTN_LT, BTN_LB,
    PIN_DPAD_UP, PIN_DPAD_LEFT, PIN_DPAD_DOWN, PIN_DPAD_RIGHT,
    BTN_START, BTN_SELECT, BTN_L3, BTN_R3
  };
  for (uint8_t pin : activityPins) {
    if (digitalRead(pin) == LOW) return true;
  }

  if (abs(padLab.processAxis("lx", analogRead(LEFT_X_PIN))) >= STANDBY_AXIS_ACTIVITY ||
      abs(padLab.processAxis("ly", analogRead(LEFT_Y_PIN))) >= STANDBY_AXIS_ACTIVITY ||
      abs(padLab.processAxis("rx", analogRead(RIGHT_X_PIN))) >= STANDBY_AXIS_ACTIVITY ||
      abs(padLab.processAxis("ry", analogRead(RIGHT_Y_PIN))) >= STANDBY_AXIS_ACTIVITY) return true;

  return padLab.macroRunning() || padLab.consumeActivity();
}

void releaseControllerInputs() {
  for (size_t i = 0; i < BUTTON_COUNT; ++i) {
    if (buttons[i].reportedState) gamepad->release(buttons[i].xboxButton);
    buttons[i].reportedState = false;
  }
  gamepad->setLeftTrigger(0);
  gamepad->setRightTrigger(0);
  gamepad->pressDPadDirectionFlag(XboxDpadFlags::NONE);
  gamepad->setLeftThumb(0, 0);
  gamepad->setRightThumb(0, 0);
}

void enterStandby() {
  if (standbyMode) return;
  standbyMode = true;
  padLab.setStandby(true);
  releaseControllerInputs();
  updateStatusLED();
}

void wakeFromStandby() {
  standbyMode = false;
  padLab.setStandby(false);
  wakeTriggersMustRelease = true;
  wakeComboTiming = false;
  lastUserActivity = millis();
  const uint32_t now = millis();
  for (size_t i = 0; i < BUTTON_COUNT; ++i) {
    const bool reading = digitalRead(buttons[i].pin);
    buttons[i].previousReading = reading;
    buttons[i].stableState = reading;
    buttons[i].reportedState = false;
    buttons[i].lastChange = now;
  }
  updateStatusLED();
}

void setup() {
  // GPIO1 and GPIO3 are used by LB/LT; keep Serial logging disabled.
  const uint8_t inputs[] = {
    BTN_A,BTN_B,BTN_X,BTN_Y,BTN_RT,BTN_RB,BTN_LT,BTN_LB,
    PIN_DPAD_UP,PIN_DPAD_LEFT,PIN_DPAD_DOWN,PIN_DPAD_RIGHT,BTN_START,BTN_SELECT,BTN_L3,BTN_R3
  };
  for (uint8_t pin : inputs) pinMode(pin, INPUT_PULLUP);
  for (size_t i=0;i<BUTTON_COUNT;i++) {
    const bool reading=digitalRead(buttons[i].pin);
    buttons[i].previousReading=reading;
    buttons[i].stableState=reading;
    buttons[i].reportedState=false;
    buttons[i].lastChange=millis();
  }

  analogReadResolution(12);
  analogSetPinAttenuation(LEFT_X_PIN, ADC_11db);
  analogSetPinAttenuation(LEFT_Y_PIN, ADC_11db);
  analogSetPinAttenuation(RIGHT_X_PIN, ADC_11db);
  analogSetPinAttenuation(RIGHT_Y_PIN, ADC_11db);

  statusLED.begin();
  statusLED.setBrightness(40);
  statusLED.setPixelColor(0, statusLED.Color(0,0,80));
  statusLED.show();

  XboxSeriesXControllerDeviceConfiguration* config =
      new XboxSeriesXControllerDeviceConfiguration();
  BLEHostConfiguration hostConfig = config->getIdealHostConfiguration();
  gamepad = new XboxGamepadDevice(config);
  gamepad->onVibrate.attach(vibrationSlot);
  compositeHID.addDevice(gamepad);
  compositeHID.begin(hostConfig);

  // Adds the PadLab service to the NimBLE server owned by CompositeHID.
  // This does not create a second BLE server or replace the Xbox HID service.
  if (!padLab.begin()) {
    statusLED.setPixelColor(0, statusLED.Color(80,20,0));
    statusLED.show();
  }
  lastUserActivity = millis();
}

void loop() {
  padLab.loop();
  const uint32_t now = millis();

  if (standbyMode) {
    const bool bothTriggersHeld = digitalRead(BTN_LT) == LOW && digitalRead(BTN_RT) == LOW;
    if (bothTriggersHeld) {
      if (!wakeComboTiming) {
        wakeComboTiming = true;
        wakeComboStartedAt = now;
      } else if ((uint32_t)(now - wakeComboStartedAt) >= STANDBY_WAKE_HOLD_MS) {
        wakeFromStandby();
      }
    } else {
      wakeComboTiming = false;
    }
    updateStatusLED();
    if (standbyMode) {
      delay(10);
      return;
    }
  }

  if ((uint32_t)(now-lastInputUpdate)>=INPUT_INTERVAL_MS) {
    lastInputUpdate=now;
    if (hasUserActivity()) lastUserActivity = now;
    else if ((uint32_t)(now-lastUserActivity)>=STANDBY_AFTER_MS) enterStandby();

    if (!standbyMode && compositeHID.isConnected()) {
      updateButtons();
      updateDpad();
      updateJoysticks();
    }
  }
  if ((uint32_t)(now-lastTelemetry)>=TELEMETRY_INTERVAL_MS) {
    lastTelemetry=now;
    padLab.publishTelemetry(analogRead(LEFT_X_PIN),analogRead(LEFT_Y_PIN),
                            analogRead(RIGHT_X_PIN),analogRead(RIGHT_Y_PIN));
  }
  updateStatusLED();
}
