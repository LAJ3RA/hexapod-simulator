/**
 * Hexapod-Link-Protokoll (Version 1) – Firmware-Seite. Siehe docs/PROTOCOL.md
 *
 * Bewusst ohne Arduino-Abhängigkeiten (nur C-Standardbibliothek), damit sich
 * die Datei auch auf dem PC mit g++ testen lässt (firmware/test/).
 * Kein dynamischer Speicher (kein new/malloc/String) – gut für Mikrocontroller.
 */
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace hexlink {

constexpr int PROTOCOL_VERSION = 1;
constexpr int NUM_JOINTS = 18;     // 6 Beine × (Coxa, Femur, Tibia)
constexpr size_t MAX_LINE = 160;   // längste erlaubte Zeile (A-Nachricht ≈ 110 Zeichen)
constexpr int16_t MAX_DECI = 3600; // ±360,0° – alles darüber ist sicher ein Fehler

enum class MsgType { None, Angles, Ping, Enable, Dump, Invalid };

struct Message {
  MsgType type = MsgType::None;
  uint16_t seq = 0;
  int16_t deci[NUM_JOINTS] = {}; // Winkel in Zehntelgrad
  bool enable = false;
};

/** XOR über alle Zeichen (wie bei NMEA) */
inline uint8_t checksum(const char* s, size_t n) {
  uint8_t x = 0;
  for (size_t i = 0; i < n; i++) x ^= (uint8_t)s[i];
  return x;
}

/** Schreibt "body*XX\n" nach out. Liefert die Länge oder 0, wenn out zu klein ist. */
inline size_t frame(char* out, size_t cap, const char* body) {
  int n = snprintf(out, cap, "%s*%02X\n", body, checksum(body, strlen(body)));
  return (n > 0 && (size_t)n < cap) ? (size_t)n : 0;
}

inline int hexValue(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

/** Liest eine Ganzzahl und rückt p dahinter. false, wenn keine Zahl da ist. */
inline bool readInt(const char*& p, long& out) {
  while (*p == ' ') p++;
  char* end = nullptr;
  out = strtol(p, &end, 10);
  if (end == p) return false;
  p = end;
  return true;
}

/** Nur noch Leerzeichen bis zum Ende? */
inline bool atEnd(const char* p) {
  while (*p == ' ') p++;
  return *p == '\0';
}

/** Wertet eine Zeile (ohne '\n') aus. Bei Fehlern: type = Invalid. */
inline Message parseLine(const char* line) {
  Message msg;
  msg.type = MsgType::Invalid;

  // Arbeitskopie, '\r' am Ende entfernen
  char body[MAX_LINE + 1];
  size_t len = strlen(line);
  if (len > MAX_LINE) return msg;
  memcpy(body, line, len + 1);
  while (len > 0 && (body[len - 1] == '\r' || body[len - 1] == ' ')) body[--len] = '\0';
  if (len == 0) {
    msg.type = MsgType::None;
    return msg;
  }

  // Optionale Prüfsumme "*XX" am Ende
  char* star = strrchr(body, '*');
  if (star) {
    if (strlen(star) != 3) return msg;
    int hi = hexValue(star[1]);
    int lo = hexValue(star[2]);
    if (hi < 0 || lo < 0) return msg;
    if (checksum(body, (size_t)(star - body)) != (uint8_t)(hi * 16 + lo)) return msg;
    *star = '\0';
  }

  const char* p = body + 1; // hinter dem Befehlsbuchstaben
  if (body[1] != '\0' && body[1] != ' ') return msg; // Befehl ist genau ein Zeichen
  long v = 0;

  switch (body[0]) {
    case 'P':
      if (atEnd(p)) msg.type = MsgType::Ping;
      break;
    case 'D':
      if (atEnd(p)) msg.type = MsgType::Dump;
      break;
    case 'E':
      if (readInt(p, v) && (v == 0 || v == 1) && atEnd(p)) {
        msg.enable = (v == 1);
        msg.type = MsgType::Enable;
      }
      break;
    case 'A': {
      if (!readInt(p, v) || v < 0 || v > 0xFFFF) return msg;
      msg.seq = (uint16_t)v;
      for (int i = 0; i < NUM_JOINTS; i++) {
        if (!readInt(p, v) || v < -MAX_DECI || v > MAX_DECI) return msg;
        msg.deci[i] = (int16_t)v;
      }
      if (atEnd(p)) msg.type = MsgType::Angles;
      break;
    }
    default:
      break;
  }
  return msg;
}

/** Sammelt empfangene Zeichen, bis eine Zeile komplett ist. */
class LineBuffer {
 public:
  /** Ein Zeichen anhängen. true = eine vollständige Zeile liegt in line() bereit. */
  bool push(char c) {
    if (c == '\n') {
      buf_[len_] = '\0';
      bool ok = !overflow_;
      len_ = 0;
      overflow_ = false;
      return ok; // zu lange Zeilen werden verworfen
    }
    if (len_ < MAX_LINE) {
      buf_[len_++] = c;
    } else {
      overflow_ = true;
    }
    return false;
  }
  const char* line() const { return buf_; }

 private:
  char buf_[MAX_LINE + 1] = {};
  size_t len_ = 0;
  bool overflow_ = false;
};

}  // namespace hexlink
