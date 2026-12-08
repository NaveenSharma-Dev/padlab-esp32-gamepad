#pragma once

// PadLab BLE GATT configuration and bounded macro runner.
// Requires NimBLE-Arduino 2.x, ArduinoJson 7, and the same XboxGamepadDevice
// library used by the controller sketch.

#include <Arduino.h>
#include <ArduinoJson.h>
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <XboxGamepadDevice.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>

class PadLabBridge : public NimBLECharacteristicCallbacks {
 public:
  static constexpr const char* SERVICE_UUID = "7a1f0001-5e8d-4c91-a3b2-4e5350470001";
  static constexpr const char* CONTROL_UUID = "7a1f0002-5e8d-4c91-a3b2-4e5350470001";
  static constexpr const char* STATUS_UUID  = "7a1f0003-5e8d-4c91-a3b2-4e5350470001";

  struct AxisConfig {
    int16_t min;
    int16_t center;
    int16_t max;
    uint16_t deadzone;
    float gain;
    float curve;
    bool invert;
  };

  bool begin() {
    _queue = xQueueCreate(2, sizeof(Command));
    if (!_queue) return false;
    _prefs.begin("padlab", false);
    loadConfig();

    NimBLEServer* server = nullptr;
    NimBLEAdvertising* advertising = nullptr;
    for (int i = 0; i < 250; ++i) {
      server = NimBLEDevice::getServer();
      if (server) {
        advertising = NimBLEDevice::getAdvertising();
        if (advertising && advertising->isAdvertising()) break;
      }
      delay(20);
    }
    if (!server || !advertising || !advertising->isAdvertising()) return false;

    NimBLEService* service = server->createService(SERVICE_UUID);
    _control = service->createCharacteristic(
      CONTROL_UUID,
      NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR,
      512
    );
    _status = service->createCharacteristic(
      STATUS_UUID,
      NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY,
      512
    );
    _control->setCallbacks(this);
    _status->setValue("{\"ok\":true,\"firmware\":\"PadLab-1.0\"}");
    service->start();

    // Keep the HID advertising data and add the configuration service UUID.
    advertising->stop();
    advertising->addServiceUUID(SERVICE_UUID);
    advertising->start();
    _ready = true;
    notifyState("PadLab BLE configuration ready");
    return true;
  }

  void onWrite(NimBLECharacteristic* characteristic, NimBLEConnInfo&) override {
    if (!_queue || !characteristic) return;
    const NimBLEAttValue value = characteristic->getValue();
    if (value.size() == 0 || value.size() > 480) {
      _queueOverflow = true;
      return;
    }
    Command command{};
    memcpy(command.bytes, value.data(), value.size());
    command.bytes[value.size()] = '\0';
    _activityPending = true;
    if (xQueueSend(_queue, &command, 0) != pdTRUE) {
      _queueOverflow = true;
    }
  }

  void loop() {
    if (!_ready) return;
    Command command{};
    if (xQueueReceive(_queue, &command, 0) == pdTRUE) {
      processCommand(command.bytes);
    }
    if (_queueOverflow) {
      _queueOverflow = false;
      notifyState("Command queue is full or the BLE command is too large", false);
    }
    advanceMacro(millis());
  }

  void setStandby(bool standby) {
    if (standby && !_standby && _macroActive) stopMacro("standby");
    _standby = standby;
  }

  bool macroRunning() const { return _macroActive; }

  bool consumeActivity() {
    const bool activity = _activityPending;
    _activityPending = false;
    return activity;
  }

  int16_t processAxis(const char* id, int raw) const {
    const AxisConfig& c = configFor(id);
    raw = constrain(raw, c.min, c.max);
    const int delta = raw - c.center;
    const int range = delta >= 0 ? c.max - c.center : c.center - c.min;
    if (range <= 0 || abs(delta) <= c.deadzone) return 0;

    const float dead = static_cast<float>(c.deadzone) / range;
    float amount = static_cast<float>(abs(delta)) / range;
    amount = (amount - dead) / (1.0f - dead);
    amount = constrain(amount, 0.0f, 1.0f);
    amount = powf(amount, c.curve) * c.gain;
    amount = constrain(amount, 0.0f, 1.0f);
    float output = (delta < 0 ? -amount : amount) * (c.invert ? -1.0f : 1.0f);
    const int32_t scaled = output < 0 ? lroundf(output * 32768.0f) : lroundf(output * 32767.0f);
    return static_cast<int16_t>(constrain(scaled, -32768L, 32767L));
  }

  bool macroButtonHeld(uint16_t xboxButton) const {
    return _macroActive && _stepType == STEP_BUTTON && _button == xboxButton;
  }

  bool macroTriggerHeld(bool left) const {
    return _macroActive && _stepType == STEP_BUTTON &&
           _button == (left ? TRIGGER_LEFT : TRIGGER_RIGHT);
  }

  bool macroDpadHeld(XboxDpadFlags direction) const {
    if (!_macroActive || _stepType != STEP_BUTTON) return false;
    if (direction == XboxDpadFlags::NORTH) return _button == MACRO_DPAD_UP_CODE;
    if (direction == XboxDpadFlags::SOUTH) return _button == MACRO_DPAD_DOWN_CODE;
    if (direction == XboxDpadFlags::WEST) return _button == MACRO_DPAD_LEFT_CODE;
    if (direction == XboxDpadFlags::EAST) return _button == MACRO_DPAD_RIGHT_CODE;
    return false;
  }

  int16_t macroAxis(const char* id, int16_t physicalValue) const {
    if (!_macroActive || _stepType != STEP_STICK) return physicalValue;
    const bool leftStick = strcmp(_stick, "left") == 0;
    const bool xAxis = id[1] == 'x';
    if ((leftStick && (id[0] != 'l')) || (!leftStick && (id[0] != 'r'))) return physicalValue;
    return xAxis ? _stickX : _stickY;
  }

  void publishTelemetry(int lx, int ly, int rx, int ry) {
    if (!_ready || !_status) return;
    StaticJsonDocument<256> doc;
    doc["ok"] = true;
    doc["firmware"] = "PadLab-1.0";
    JsonObject raw = doc.createNestedObject("raw");
    raw["lx"] = lx; raw["ly"] = ly; raw["rx"] = rx; raw["ry"] = ry;
    String message;
    serializeJson(doc, message);
    _status->setValue(message.c_str());
    if (NimBLEDevice::getServer()->getConnectedCount() > 0) _status->notify();
  }

 private:
  static constexpr uint16_t TRIGGER_LEFT = 0xff01;
  static constexpr uint16_t TRIGGER_RIGHT = 0xff02;
  static constexpr uint16_t MACRO_DPAD_UP_CODE = 0xff11;
  static constexpr uint16_t MACRO_DPAD_DOWN_CODE = 0xff12;
  static constexpr uint16_t MACRO_DPAD_LEFT_CODE = 0xff13;
  static constexpr uint16_t MACRO_DPAD_RIGHT_CODE = 0xff14;
  enum StepType : uint8_t { STEP_NONE, STEP_BUTTON, STEP_STICK, STEP_WAIT };
  struct Command { char bytes[481]; };
  struct MacroStep {
    StepType type = STEP_WAIT;
    uint16_t button = 0;
    uint16_t ms = 100;
    int16_t x = 0, y = 0;
    char stick[6] = "left";
  };

  QueueHandle_t _queue = nullptr;
  volatile bool _queueOverflow = false;
  volatile bool _activityPending = false;
  Preferences _prefs;
  NimBLECharacteristic* _control = nullptr;
  NimBLECharacteristic* _status = nullptr;
  bool _ready = false;
  bool _standby = false;
  AxisConfig _axes[4] = {
    {0,1886,4095,75,1.0f,1.0f,false},
    {0,1856,4095,75,1.0f,1.0f,true},
    {0,1840,4095,75,1.0f,1.0f,false},
    {0,1815,4095,75,1.0f,1.0f,true}
  };
  MacroStep _steps[8];
  uint8_t _stepCount = 0, _stepIndex = 0, _repeatsLeft = 0;
  uint32_t _stepDeadline = 0;
  bool _macroActive = false;
  StepType _stepType = STEP_NONE;
  uint16_t _button = 0;
  char _stick[6] = "left";
  int16_t _stickX = 0, _stickY = 0;

  int axisIndex(const char* id) const {
    if (!strcmp(id,"lx")) return 0;
    if (!strcmp(id,"ly")) return 1;
    if (!strcmp(id,"rx")) return 2;
    return 3;
  }
  const AxisConfig& configFor(const char* id) const { return _axes[axisIndex(id)]; }

  bool readAxis(JsonObjectConst object, AxisConfig& out) {
    if (object.isNull() || !object.containsKey("min") || !object.containsKey("center") ||
        !object.containsKey("max") || !object.containsKey("deadzone") ||
        !object.containsKey("gain") || !object.containsKey("curve") ||
        !object.containsKey("invert")) return false;
    const int minValue = object["min"] | 0;
    const int centerValue = object["center"] | 2048;
    const int maxValue = object["max"] | 4095;
    const int deadzone = object["deadzone"] | 75;
    const float gain = object["gain"] | 1.0f;
    const float curve = object["curve"] | 1.0f;
    if (minValue < 0 || maxValue > 4095 || minValue >= centerValue ||
        centerValue >= maxValue || deadzone < 0 || deadzone > 1200 ||
        deadzone >= min(centerValue-minValue,maxValue-centerValue) ||
        gain < 0.5f || gain > 2.0f || curve < 0.5f || curve > 2.5f) return false;
    out = {static_cast<int16_t>(minValue), static_cast<int16_t>(centerValue),
           static_cast<int16_t>(maxValue), static_cast<uint16_t>(deadzone), gain,
           curve, object["invert"] | false};
    return true;
  }

  void loadConfig() {
    const String saved = _prefs.getString("axes", "");
    if (saved.length() == 0) return;
    JsonDocument doc;
    if (deserializeJson(doc, saved)) return;
    const char* ids[] = {"lx","ly","rx","ry"};
    AxisConfig loaded[4];
    for (int i=0;i<4;i++) if (!readAxis(doc[ids[i]].as<JsonObjectConst>(), loaded[i])) return;
    memcpy(_axes, loaded, sizeof(_axes));
  }

  void saveConfig() {
    JsonDocument doc;
    const char* ids[] = {"lx","ly","rx","ry"};
    for (int i=0;i<4;i++) {
      JsonObject item=doc.createNestedObject(ids[i]);
      item["min"]=_axes[i].min; item["center"]=_axes[i].center; item["max"]=_axes[i].max;
      item["deadzone"]=_axes[i].deadzone; item["gain"]=_axes[i].gain;
      item["curve"]=_axes[i].curve; item["invert"]=_axes[i].invert;
    }
    String json; serializeJson(doc,json); _prefs.putString("axes",json);
  }

  void notifyState(const char* message=nullptr, bool ok=true) {
    if (!_status) return;
    JsonDocument doc;
    doc["ok"]=ok; doc["firmware"]="PadLab-1.0";
    if(message) doc["message"]=message;
    if(_macroActive) doc["macro"]="started";
    JsonObject all=doc.createNestedObject("axes");
    const char* ids[]={"lx","ly","rx","ry"};
    for(int i=0;i<4;i++){
      JsonObject item=all.createNestedObject(ids[i]);
      item["min"]=_axes[i].min;item["center"]=_axes[i].center;item["max"]=_axes[i].max;
      item["deadzone"]=_axes[i].deadzone;item["gain"]=_axes[i].gain;
      item["curve"]=_axes[i].curve;item["invert"]=_axes[i].invert;
    }
    String json; serializeJson(doc,json); _status->setValue(json.c_str());
    if(NimBLEDevice::getServer()->getConnectedCount()>0) _status->notify();
  }

  uint16_t buttonCode(const char* name) const {
    if(!strcmp(name,"A")) return XBOX_BUTTON_A;
    if(!strcmp(name,"B")) return XBOX_BUTTON_B;
    if(!strcmp(name,"X")) return XBOX_BUTTON_X;
    if(!strcmp(name,"Y")) return XBOX_BUTTON_Y;
    if(!strcmp(name,"LB")) return XBOX_BUTTON_LB;
    if(!strcmp(name,"RB")) return XBOX_BUTTON_RB;
    if(!strcmp(name,"START")) return XBOX_BUTTON_START;
    if(!strcmp(name,"SELECT")) return XBOX_BUTTON_SELECT;
    if(!strcmp(name,"L3")) return XBOX_BUTTON_LS;
    if(!strcmp(name,"R3")) return XBOX_BUTTON_RS;
    if(!strcmp(name,"LT")) return TRIGGER_LEFT;
    if(!strcmp(name,"RT")) return TRIGGER_RIGHT;
    if(!strcmp(name,"D-UP")) return MACRO_DPAD_UP_CODE;
    if(!strcmp(name,"D-DOWN")) return MACRO_DPAD_DOWN_CODE;
    if(!strcmp(name,"D-LEFT")) return MACRO_DPAD_LEFT_CODE;
    if(!strcmp(name,"D-RIGHT")) return MACRO_DPAD_RIGHT_CODE;
    return 0;
  }

  void processCommand(const char* payload) {
    JsonDocument doc;
    if(deserializeJson(doc,payload)) { notifyState("Invalid JSON command",false); return; }
    const char* op=doc["op"] | "";
    if(_standby && !strcmp(op,"run")) { notifyState("Controller is in standby; press both triggers to wake",false); return; }
    if(!strcmp(op,"get")) { notifyState("Controller settings loaded"); return; }
    if(!strcmp(op,"config")) {
      JsonObjectConst axes=doc["axes"].as<JsonObjectConst>();
      const char* ids[]={"lx","ly","rx","ry"}; AxisConfig proposed[4];
      for(int i=0;i<4;i++) if(!readAxis(axes[ids[i]].as<JsonObjectConst>(),proposed[i])) { notifyState("Invalid calibration or response setting",false); return; }
      memcpy(_axes,proposed,sizeof(_axes)); saveConfig(); notifyState("Settings applied and saved to ESP32 flash"); return;
    }
    if(!strcmp(op,"stop")) { stopMacro("stopped"); return; }
    if(!strcmp(op,"run")) { startMacro(doc); return; }
    notifyState("Unknown command",false);
  }

  void startMacro(JsonDocument& doc) {
    JsonArrayConst steps=doc["steps"].as<JsonArrayConst>();
    const int repeat=doc["repeat"] | 1;
    if(steps.isNull() || steps.size()==0 || steps.size()>8 || repeat<1 || repeat>5) { notifyState("Sequence must contain 1–8 steps and repeat 1–5",false); return; }
    MacroStep proposed[8]; uint32_t total=0; uint8_t count=0;
    for(JsonVariantConst item:steps){
      JsonArrayConst s=item.as<JsonArrayConst>();
      if(s.isNull() || s.size()<2){notifyState("Malformed sequence step",false);return;}
      const char* type=s[0] | "";
      int ms=0;
      MacroStep step;
      if(!strcmp(type,"b")){step.type=STEP_BUTTON;step.button=buttonCode(s[1] | "");ms=s[2] | 0;if(s.size()!=3||!step.button){notifyState("Unsupported button step",false);return;}}
      else if(!strcmp(type,"s")){step.type=STEP_STICK;if(s.size()!=5){notifyState("Malformed stick step",false);return;}const char* side=s[1] | "";if(!strcmp(side,"l"))strlcpy(step.stick,"left",sizeof(step.stick));else if(!strcmp(side,"r"))strlcpy(step.stick,"right",sizeof(step.stick));else{notifyState("Unsupported stick",false);return;}int x=s[2]|0,y=s[3]|0;ms=s[4]|0;if(abs(x)>100||abs(y)>100){notifyState("Stick position must be between −100 and 100",false);return;}step.x=x<0?lroundf(x*327.68f):lroundf(x*327.67f);step.y=y<0?lroundf(y*327.68f):lroundf(y*327.67f);}
      else if(!strcmp(type,"w")){step.type=STEP_WAIT;if(s.size()!=2){notifyState("Malformed wait step",false);return;}ms=s[1]|0;}
      else{notifyState("Unsupported sequence step",false);return;}
      if(ms<20 || ms>5000){notifyState("Step duration must be 20–5000 ms",false);return;}
      step.ms=ms;total+=ms;
      proposed[count++]=step;
    }
    if(total*repeat>15000){notifyState("Sequence duration exceeds the 15 second safety limit",false);return;}
    memcpy(_steps,proposed,sizeof(MacroStep)*count);_stepCount=count;_stepIndex=0;_repeatsLeft=repeat;_macroActive=true;startStep(millis());
    if(_status){_status->setValue("{\"ok\":true,\"macro\":\"started\"}");if(NimBLEDevice::getServer()->getConnectedCount()>0)_status->notify();}
  }

  void clearMacroOutput(){_stepType=STEP_NONE;_button=0;_stickX=0;_stickY=0;}
  void startStep(uint32_t now){
    clearMacroOutput();
    if(!_macroActive || _stepIndex>=_stepCount)return;
    const MacroStep& s=_steps[_stepIndex];_stepType=s.type;_button=s.button;
    strlcpy(_stick,s.stick,sizeof(_stick));_stickX=s.x;_stickY=s.y;_stepDeadline=now+s.ms;
  }
  void advanceMacro(uint32_t now){
    if(!_macroActive || static_cast<int32_t>(now-_stepDeadline)<0)return;
    clearMacroOutput();_stepIndex++;
    if(_stepIndex>=_stepCount){
      if(--_repeatsLeft==0){stopMacro("complete");return;}
      _stepIndex=0;
    }
    startStep(now);
  }
  void stopMacro(const char* state){
    _macroActive=false;_stepType=STEP_NONE;_button=0;_stickX=0;_stickY=0;_stepCount=0;
    if(_status){char message[64];snprintf(message,sizeof(message),"{\"ok\":true,\"macro\":\"%s\"}",state);_status->setValue(message);if(NimBLEDevice::getServer()->getConnectedCount()>0)_status->notify();}
  }
};
