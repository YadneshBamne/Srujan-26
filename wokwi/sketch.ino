// AquaTwin sensor node, simulated in Wokwi.
// Our twin's numbers arrive over Wi-Fi (read-only feed, see backend/signals.py), are turned back into the electrical
// signals the real sensors would make, and then read by this firmware exactly as it would on a real box:
//   flow     : YF-S201 pulses (7.5 Hz per L/min), counted by an interrupt        pin 33 -> wire -> pin 27
//   pressure : PWM-output transmitter, 100 Hz, duty 10-90% = 0-5 bar, timed by pulseIn   pin 25 -> wire -> pin 34
//              (Wokwi cannot drive an analog voltage from code, so the real-box ADC read is not simulated)
//   valve    : relay on pin 26 (HIGH = valve open = green LED)
//   probe    : HC-SR04 on pins 5 / 18 (distance slider only: Wokwi cannot move it from code)
// If the feed is unreachable it replays recorded data (playback.h), also forced by the blue button.
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <esp_timer.h>
#include "playback.h"

// ---- settings: fill these in ---------------------------------------------------------------------------------
const char *FEED = "https://YOUR-TUNNEL.ngrok-free.app";   // what `ngrok http 8001` prints
const char *NODE = "B3";                                    // B1..B6, Z1, Z2 or M0
const char *KEY = "YOUR_SIGNAL_KEY";                        // what `python signals.py` prints
const uint32_t POLL_MS = 2000;                              // how often to ask for new numbers
const float PRESS_TRIM_BAR = 0.0f;                          // calibration knob: real sensors read a little off
// ----------------------------------------------------------------------------------------------------------------

const int PIN_FLOW_IN = 27, PIN_FLOW_OUT = 33, PIN_PRESS_IN = 34, PIN_PRESS_OUT = 25;
const int PIN_RELAY = 26, PIN_TRIG = 5, PIN_ECHO = 18, PIN_BTN = 4;

Adafruit_SSD1306 oled(128, 64, &Wire, -1);

struct Sample { float flow, bar, level; bool open; };
Sample cur = {0, 3.0f, 80.0f, true};
bool live = false, forced = false, btnWas = false;
int fails = 0;
uint32_t pbIndex = 0, lastPoll = 0, lastMeasure = 0, lastPulses = 0;
float measFlow = 0, measBar = 0, echoCm = -1;

// ---- sensor emulation (stands in for the real sensors) ----
volatile uint32_t pulses = 0;
void IRAM_ATTR onPulse() { pulses++; }

esp_timer_handle_t pulseTimer;
bool pulseLevel = false, timerOn = false;
void pulseCb(void *) { pulseLevel = !pulseLevel; digitalWrite(PIN_FLOW_OUT, pulseLevel); }

void emulateFlow(float lpm) {
  lpm = min(lpm, 30.0f);                                // a YF-S201 tops out at 30 L/min (bigger pipes get bigger sensors)
  if (timerOn) { esp_timer_stop(pulseTimer); timerOn = false; }
  digitalWrite(PIN_FLOW_OUT, LOW);
  if (lpm < 0.2f) return;
  esp_timer_start_periodic(pulseTimer, (uint64_t)(1000000.0f / (2.0f * 7.5f * lpm)));   // toggles twice per pulse
  timerOn = true;
}

void startPressureSignal() {                                        // hardware PWM; two spellings across ESP32 core versions
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(PIN_PRESS_OUT, 100, 10);
#else
  ledcSetup(0, 100, 10);
  ledcAttachPin(PIN_PRESS_OUT, 0);
#endif
}

void emulatePressure(float bar) {
  int duty = (int)(constrain(0.10f + bar * 0.16f, 0.10f, 0.90f) * 1023);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(PIN_PRESS_OUT, duty);
#else
  ledcWrite(0, duty);
#endif
}

// ---- what the real firmware does with the signals ----
float readPressureBar() {
  unsigned long hi = pulseIn(PIN_PRESS_IN, HIGH, 50000), lo = pulseIn(PIN_PRESS_IN, LOW, 50000);
  if (!hi || !lo) return measBar;                                   // no signal: keep the last value
  return ((float)hi / (hi + lo) - 0.10f) / 0.16f + PRESS_TRIM_BAR;
}

float readEchoCm() {
  digitalWrite(PIN_TRIG, LOW); delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  unsigned long us = pulseIn(PIN_ECHO, HIGH, 30000);
  return us ? us / 58.0f : -1;
}

// ---- where the numbers come from ----
bool fetchLive(Sample &s) {
  if (WiFi.status() != WL_CONNECTED) return false;
  String url = String(FEED) + "/signals/" + NODE + "?key=" + KEY;
  WiFiClient plain;
  WiFiClientSecure tls;
  tls.setInsecure();                                    // simulation only: no certificate pinning
  HTTPClient http;
  bool began = strncmp(FEED, "https", 5) == 0 ? http.begin(tls, url) : http.begin(plain, url);
  if (!began) return false;
  http.addHeader("ngrok-skip-browser-warning", "1");
  http.setTimeout(4000);
  bool ok = false;
  if (http.GET() == 200) {
    String body = http.getString();                     // "flow,bar,level,open,sim_time"
    int open = 1;
    ok = sscanf(body.c_str(), "%f,%f,%f,%d", &s.flow, &s.bar, &s.level, &open) == 4;
    s.open = open != 0;
  }
  http.end();
  return ok;
}

void nextPlayback(Sample &s) {
  const float *r = PB[pbIndex++ % PB_N];
  s = {r[0], r[1], r[2], r[3] > 0.5f};
}

void poll() {
  Sample s;
  if (!forced && fetchLive(s)) { live = true; fails = 0; cur = s; }
  else if (forced || ++fails >= 3) { live = false; nextPlayback(cur); }   // 3 misses in a row -> replay
  else return;                                                            // one miss: keep last values
  emulateFlow(cur.flow);
  emulatePressure(cur.bar);
  digitalWrite(PIN_RELAY, cur.open ? HIGH : LOW);
}

void draw() {
  oled.clearDisplay();
  oled.setTextSize(1);
  oled.setTextColor(SSD1306_WHITE);
  oled.setCursor(0, 0);  oled.printf("%s  %s", NODE, live ? "LIVE" : "PLAYBACK");
  oled.setCursor(0, 14); oled.printf("Flow  %.1f L/min", measFlow);
  oled.setCursor(0, 26); oled.printf("Press %.2f bar", measBar);
  if (cur.level >= 0) { oled.setCursor(0, 38); oled.printf("Tank  %.0f %%", cur.level); }
  oled.setCursor(0, 50); oled.printf("Valve %s", cur.open ? "OPEN" : "CLOSED");
  oled.display();
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_FLOW_IN, INPUT);
  pinMode(PIN_FLOW_OUT, OUTPUT);
  pinMode(PIN_PRESS_IN, INPUT);
  pinMode(PIN_RELAY, OUTPUT);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_BTN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW_IN), onPulse, RISING);
  esp_timer_create_args_t args = {};
  args.callback = pulseCb;
  args.name = "flow-pulses";
  esp_timer_create(&args, &pulseTimer);
  startPressureSignal();

  Wire.begin(21, 22);
  oled.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  oled.clearDisplay(); oled.setCursor(0, 0); oled.print("AquaTwin node "); oled.print(NODE);
  oled.setCursor(0, 14); oled.print("connecting Wi-Fi..."); oled.display();

  WiFi.begin("Wokwi-GUEST", "", 6);
  for (int i = 0; i < 20 && WiFi.status() != WL_CONNECTED; i++) delay(500);   // then falls back to playback
  Serial.printf("Wi-Fi %s\n", WiFi.status() == WL_CONNECTED ? "connected" : "not connected (playback mode)");
  poll();
}

void loop() {
  bool btn = digitalRead(PIN_BTN) == LOW;                 // blue button: force playback on / off
  if (btn && !btnWas) { forced = !forced; fails = 0; lastPoll = 0; }
  btnWas = btn;

  if (millis() - lastPoll >= POLL_MS) { lastPoll = millis(); poll(); }

  uint32_t now = millis();
  if (now - lastMeasure >= 1000) {
    uint32_t n = pulses - lastPulses;                      // pulses counted in this window
    lastPulses = pulses;
    measFlow = n * 1000.0f / (now - lastMeasure) / 7.5f;   // pulses/s / 7.5 = L/min
    lastMeasure = now;
    measBar = readPressureBar();
    echoCm = readEchoCm();
    draw();
    Serial.printf("[%s] flow %.1f L/min  pressure %.2f bar  tank %.0f%%  valve %s  probe %.0f cm\n",
                  live ? "live" : "playback", measFlow, measBar, cur.level, cur.open ? "open" : "closed", echoCm);
  }
}
