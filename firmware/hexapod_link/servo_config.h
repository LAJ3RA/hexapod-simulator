/**
 * Servo-Zuordnung und Kalibrierung.
 *
 * Der Simulator schickt Gelenkwinkel im Modell-Koordinatensystem:
 *   Coxa  0° = Bein zeigt in Grundrichtung, + = gegen den Uhrzeigersinn (von oben)
 *   Femur 0° = waagerecht, + = nach oben
 *   Tibia 0° = gestreckt, − = nach unten geknickt
 *
 * Für jedes Gelenk gilt:  Puls = centerUs + dir * (Winkel − neutralDeg) * usPerDeg
 *   neutralDeg = Gelenkwinkel, bei dem der Servo genau in Mittelstellung (centerUs) steht
 *   dir        = +1 oder −1, je nach Einbaurichtung (links/rechts oft gespiegelt!)
 *
 * Kalibrieren: Servos aus ("E 0"), Roboter aufbocken, "D" im Seriellen Monitor
 * zeigt die berechneten Pulse. Werte hier anpassen, bis Simulator und Roboter
 * dieselbe Haltung zeigen.
 */
#pragma once
#include <stdint.h>

struct ServoCal {
  uint8_t channel;     // Ausgang am Servotreiber
  float neutralDeg;    // Gelenkwinkel bei Mittelstellung
  int16_t centerUs;    // Puls in Mittelstellung (µs)
  int8_t dir;          // +1 / −1
  float usPerDeg;      // µs pro Grad (z. B. 2000 µs / 180° = 11,1)
  float minDeg, maxDeg;// Gelenkgrenzen (wie in robot.json)
};

// Typischer Servo: 500..2500 µs für 180°
constexpr float US_PER_DEG = 2000.0f / 180.0f;

// Reihenfolge wie im Protokoll: Bein 1..6, je Coxa, Femur, Tibia.
// Kanäle 0..15 = erster PCA9685 (0x40), 16..31 = zweiter (0x41).
// ACHTUNG: Platzhalter-Werte – an die neue Platine und den Aufbau anpassen!
const ServoCal SERVO_CAL[18] = {
    // ch  neutral  center dir  µs/°        min    max
    {0, 0, 1500, +1, US_PER_DEG, -60, 60},     // Bein 1 (vorne rechts) Coxa
    {1, 0, 1500, +1, US_PER_DEG, -90, 90},     //                       Femur
    {2, -90, 1500, +1, US_PER_DEG, -160, 0},   //                       Tibia
    {3, 0, 1500, +1, US_PER_DEG, -60, 60},     // Bein 2 (vorne links)  Coxa
    {4, 0, 1500, -1, US_PER_DEG, -90, 90},     //                       Femur
    {5, -90, 1500, -1, US_PER_DEG, -160, 0},   //                       Tibia
    {6, 0, 1500, +1, US_PER_DEG, -60, 60},     // Bein 3 (mitte links)  Coxa
    {7, 0, 1500, -1, US_PER_DEG, -90, 90},     //                       Femur
    {8, -90, 1500, -1, US_PER_DEG, -160, 0},   //                       Tibia
    {16, 0, 1500, +1, US_PER_DEG, -60, 60},    // Bein 4 (hinten links) Coxa
    {17, 0, 1500, -1, US_PER_DEG, -90, 90},    //                       Femur
    {18, -90, 1500, -1, US_PER_DEG, -160, 0},  //                       Tibia
    {19, 0, 1500, +1, US_PER_DEG, -60, 60},    // Bein 5 (hinten rechts) Coxa
    {20, 0, 1500, +1, US_PER_DEG, -90, 90},    //                       Femur
    {21, -90, 1500, +1, US_PER_DEG, -160, 0},  //                       Tibia
    {9, 0, 1500, +1, US_PER_DEG, -60, 60},     // Bein 6 (mitte rechts) Coxa
    {10, 0, 1500, +1, US_PER_DEG, -90, 90},    //                       Femur
    {11, -90, 1500, +1, US_PER_DEG, -160, 0},  //                       Tibia
};

constexpr int16_t PULSE_MIN_US = 500;
constexpr int16_t PULSE_MAX_US = 2500;

/** Gelenkwinkel (Zehntelgrad) → Servopuls (µs), mit Begrenzung */
inline int16_t angleToPulse(const ServoCal& c, int16_t deci) {
  float deg = deci / 10.0f;
  if (deg < c.minDeg) deg = c.minDeg;
  if (deg > c.maxDeg) deg = c.maxDeg;
  float us = c.centerUs + c.dir * (deg - c.neutralDeg) * c.usPerDeg;
  if (us < PULSE_MIN_US) us = PULSE_MIN_US;
  if (us > PULSE_MAX_US) us = PULSE_MAX_US;
  return (int16_t)(us + 0.5f);
}
