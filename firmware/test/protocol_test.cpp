// Test des Firmware-Protokolls auf dem PC:
//   g++ -std=c++17 -I../hexapod_link protocol_test.cpp -o protocol_test && ./protocol_test
#include <cassert>
#include <cstdio>
#include <cstring>

#include "link_protocol.h"
#include "servo_config.h"

using namespace hexlink;

static int failures = 0;
#define CHECK(cond)                                              \
  do {                                                           \
    if (!(cond)) {                                               \
      printf("FEHLER Zeile %d: %s\n", __LINE__, #cond);          \
      failures++;                                                \
    }                                                            \
  } while (0)

int main() {
  // Vom TypeScript-Simulator erzeugte Zeilen (encodeAngles / encodePing / encodeEnable)
  const char* fromSimulator =
      "A 4711 -123 245 -1091 -93 245 -1091 -63 245 -1091 -33 245 -1091 -3 245 -1091 27 245 -1091*46\n"
      "P*50\n"
      "E 1*54\n"
      "E 0*55\n";

  LineBuffer rx;
  Message msgs[4];
  int count = 0;
  for (const char* p = fromSimulator; *p; p++) {
    if (rx.push(*p)) msgs[count++] = parseLine(rx.line());
  }
  CHECK(count == 4);
  CHECK(msgs[0].type == MsgType::Angles);
  CHECK(msgs[0].seq == 4711);
  CHECK(msgs[0].deci[0] == -123);
  CHECK(msgs[0].deci[1] == 245);
  CHECK(msgs[0].deci[2] == -1091);
  CHECK(msgs[0].deci[15] == 27);
  CHECK(msgs[1].type == MsgType::Ping);
  CHECK(msgs[2].type == MsgType::Enable && msgs[2].enable);
  CHECK(msgs[3].type == MsgType::Enable && !msgs[3].enable);

  // Von Hand getippt: ohne Prüfsumme, mit Windows-Zeilenende
  CHECK(parseLine("E 1\r").type == MsgType::Enable);
  CHECK(parseLine("D").type == MsgType::Dump);

  // Fehlerfälle
  CHECK(parseLine("P*51").type == MsgType::Invalid);          // falsche Prüfsumme
  CHECK(parseLine("A 1 2 3").type == MsgType::Invalid);       // zu wenige Winkel
  CHECK(parseLine("E 2").type == MsgType::Invalid);           // ungültiger Wert
  CHECK(parseLine("X").type == MsgType::Invalid);             // unbekannter Befehl
  CHECK(parseLine("Ping").type == MsgType::Invalid);          // Befehl ist genau ein Zeichen
  CHECK(parseLine("A 1 9999 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0").type == MsgType::Invalid);  // Unsinnswinkel

  // Zu lange Zeile wird verworfen, die nächste wieder angenommen
  LineBuffer rx2;
  for (int i = 0; i < 300; i++) rx2.push('A');
  CHECK(!rx2.push('\n'));
  for (const char* p = "P\n"; *p; p++) {
    if (rx2.push(*p)) CHECK(parseLine(rx2.line()).type == MsgType::Ping);
  }

  // Antworten der Firmware: muss der Simulator mit derselben Prüfsumme lesen können
  char out[64];
  frame(out, sizeof(out), "PONG 1 hexapod-link 0.1");
  CHECK(strcmp(out, "PONG 1 hexapod-link 0.1*6A\n") == 0);  // *6A = Wert, den auch der Simulator berechnet

  // Kalibrierung: Mittelstellung → 1500 µs, Grenzen werden eingehalten
  ServoCal c{0, -90, 1500, +1, US_PER_DEG, -160, 0};
  CHECK(angleToPulse(c, -900) == 1500);
  CHECK(angleToPulse(c, 0) == 2500);     // +90° → 1500 + 1000
  CHECK(angleToPulse(c, 300) == 2500);   // über der Grenze → begrenzt
  ServoCal m{0, 0, 1500, -1, US_PER_DEG, -90, 90};
  CHECK(angleToPulse(m, 450) == 1000);   // gespiegelter Servo: +45° → 1500 − 500

  if (failures == 0) printf("Alle Firmware-Tests bestanden.\n");
  return failures == 0 ? 0 : 1;
}
