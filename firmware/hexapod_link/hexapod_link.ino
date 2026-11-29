/**
 * hexapod_link – empfängt Gelenkwinkel vom Hexapod-Simulator (USB, WebSerial)
 * und stellt die Servos. Protokoll: docs/PROTOCOL.md
 *
 * Hardware: ESP32 + Servotreiber. Welcher Treiber, wird unten gewählt.
 * Ohne Treiber (SERVO_DRIVER_NONE) läuft der Sketch trotzdem: Mit "D" im
 * Seriellen Monitor (115200 Baud, Zeilenende "Neue Zeile") siehst du die Pulse.
 */
#include "link_protocol.h"
#include "servo_config.h"

// ---------- Servotreiber wählen (genau eine Zeile aktiv) ----------
#define SERVO_DRIVER_NONE
// #define SERVO_DRIVER_PCA9685   // 2× PCA9685 an I2C (Adafruit PWM Servo Driver Library)

#ifdef SERVO_DRIVER_PCA9685
#include <Adafruit_PWMServoDriver.h>
Adafruit_PWMServoDriver pwmA(0x40);
Adafruit_PWMServoDriver pwmB(0x41);

void servoBegin() {
  for (auto* p : {&pwmA, &pwmB}) {
    p->begin();
    p->setOscillatorFrequency(27000000);
    p->setPWMFreq(50);
  }
}
void servoWriteUs(uint8_t ch, int16_t us) {
  (ch < 16 ? pwmA : pwmB).writeMicroseconds(ch % 16, us);
}
void servoRelease(uint8_t ch) {
  (ch < 16 ? pwmA : pwmB).setPWM(ch % 16, 0, 0);  // kein Puls → Servo locker
}
#else
void servoBegin() {}
void servoWriteUs(uint8_t, int16_t) {}
void servoRelease(uint8_t) {}
#endif

// ---------- Einstellungen ----------
const char* FIRMWARE = "hexapod-link 0.1";
constexpr uint32_t BAUD = 115200;
constexpr uint32_t TIMEOUT_MS = 500;          // so lange ohne Winkel → Timeout-Flag
constexpr uint32_t STATUS_INTERVAL_MS = 200;  // Statusmeldung 5× pro Sekunde
constexpr int LED_PIN = 2;                    // Onboard-LED vieler ESP32-Boards

// ---------- Zustand ----------
hexlink::LineBuffer rx;
int16_t targetDeci[hexlink::NUM_JOINTS];
bool enabled = false;
bool timedOut = false;
uint16_t lastSeq = 0;
uint32_t framesOk = 0;
uint32_t framesBad = 0;
uint32_t lastFrameMs = 0;
uint32_t lastStatusMs = 0;

void sendLine(const char* body) {
  char out[hexlink::MAX_LINE + 8];
  if (hexlink::frame(out, sizeof(out), body)) Serial.print(out);
}

void applyAngles() {
  for (int j = 0; j < hexlink::NUM_JOINTS; j++) {
    servoWriteUs(SERVO_CAL[j].channel, angleToPulse(SERVO_CAL[j], targetDeci[j]));
  }
}

void releaseAll() {
  for (int j = 0; j < hexlink::NUM_JOINTS; j++) servoRelease(SERVO_CAL[j].channel);
}

/** "D" – berechnete Pulse ausgeben (zum Kalibrieren ohne Simulator) */
void dumpPulses() {
  char body[hexlink::MAX_LINE];
  int n = snprintf(body, sizeof(body), "D");
  for (int j = 0; j < hexlink::NUM_JOINTS && n < (int)sizeof(body); j++) {
    n += snprintf(body + n, sizeof(body) - n, " %d", angleToPulse(SERVO_CAL[j], targetDeci[j]));
  }
  sendLine(body);
}

void handleLine(const char* line) {
  hexlink::Message msg = hexlink::parseLine(line);
  switch (msg.type) {
    case hexlink::MsgType::Angles:
      memcpy(targetDeci, msg.deci, sizeof(targetDeci));
      lastSeq = msg.seq;
      lastFrameMs = millis();
      timedOut = false;
      framesOk++;
      digitalWrite(LED_PIN, !digitalRead(LED_PIN));  // LED flackert bei Empfang
      if (enabled) applyAngles();
      break;
    case hexlink::MsgType::Ping: {
      char body[48];
      snprintf(body, sizeof(body), "PONG %d %s", hexlink::PROTOCOL_VERSION, FIRMWARE);
      sendLine(body);
      break;
    }
    case hexlink::MsgType::Enable:
      enabled = msg.enable;
      if (enabled) applyAngles();
      else releaseAll();
      break;
    case hexlink::MsgType::Dump:
      dumpPulses();
      break;
    case hexlink::MsgType::Invalid:
      framesBad++;
      break;
    case hexlink::MsgType::None:
      break;
  }
}

void setup() {
  Serial.begin(BAUD);
  pinMode(LED_PIN, OUTPUT);
  servoBegin();
  // Startpose = Mittelstellung aller Servos; Servos bleiben aus, bis "E 1" kommt
  for (int j = 0; j < hexlink::NUM_JOINTS; j++) targetDeci[j] = (int16_t)(SERVO_CAL[j].neutralDeg * 10);
  releaseAll();
}

void loop() {
  while (Serial.available()) {
    if (rx.push((char)Serial.read())) handleLine(rx.line());
  }

  uint32_t now = millis();
  // Kommt nichts mehr vom Simulator: letzte Haltung halten, aber melden.
  // (Servos einfach abzuschalten würde den Roboter zusammensacken lassen.)
  if (enabled && !timedOut && now - lastFrameMs > TIMEOUT_MS) timedOut = true;

  if (now - lastStatusMs >= STATUS_INTERVAL_MS) {
    lastStatusMs = now;
    char body[64];
    snprintf(body, sizeof(body), "S %u %d %d %lu %lu", lastSeq, enabled ? 1 : 0, timedOut ? 1 : 0,
             (unsigned long)framesOk, (unsigned long)framesBad);
    sendLine(body);
  }
}
