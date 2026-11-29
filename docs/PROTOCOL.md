# Hexapod Link Protocol (v1)

Line-based text protocol between the browser simulator (WebSerial) and the robot firmware (ESP32).
Human-readable on purpose: every command can also be typed into the Arduino Serial Monitor.

## Transport

| | |
|---|---|
| Physical | USB serial (ESP32 USB-UART bridge) |
| Baud rate | 115200, 8N1 |
| Encoding | ASCII, one message per line, terminated by `\n` (`\r\n` is accepted) |
| Max line length | 160 characters (longer lines are discarded) |

## Checksum

Optional suffix `*XX`: XOR of all characters before the `*`, as two hex digits (same scheme as NMEA GPS sentences).
The simulator always sends it; the firmware always sends it. Messages typed by hand may omit it.

```
E 1*54      ← 'E' ^ ' ' ^ '1' = 0x45 ^ 0x20 ^ 0x31 = 0x54
```

Lines with a wrong checksum are dropped and counted (`framesBad`).

## Simulator → Robot

| Message | Meaning |
|---|---|
| `P` | Ping. Robot answers with `PONG`. |
| `E 1` / `E 0` | Enable / release all servos. Servos are released after power-up until `E 1` is received. |
| `A <seq> <a1> … <a18>` | Joint angles. `seq` = 0…65535 (wraps). 18 angles in **tenths of a degree**, order: leg 1…6, each coxa, femur, tibia. Sent at 50 Hz. |
| `D` | Debug: robot prints the 18 servo pulses it would output (`D <us1> … <us18>`). |

Example (all legs in the same pose: coxa 0°, femur 24.5°, tibia −109.1°):

```
A 17 0 245 -1091 0 245 -1091 0 245 -1091 0 245 -1091 0 245 -1091 0 245 -1091*67
```

### Angle convention (model coordinates)

Leg numbering: 1 front right, 2 front left, 3 middle left, 4 rear left, 5 rear right, 6 middle right.

| Joint | 0° | positive |
|---|---|---|
| Coxa | leg points in its base direction | counter-clockwise (seen from above) |
| Femur | horizontal | up |
| Tibia | in line with femur (stretched) | up (normally negative = bent down) |

The firmware converts model angles to servo pulses with a per-servo calibration table
(`firmware/hexapod_link/servo_config.h`):

```
pulse_us = centerUs + dir * (angle − neutralDeg) * usPerDeg      (clamped to joint limits and 500…2500 µs)
```

This keeps the protocol independent of servo type, mounting direction and driver board.

## Robot → Simulator

| Message | Meaning |
|---|---|
| `PONG <protocolVersion> <firmware name>` | Answer to `P`. |
| `S <lastSeq> <enabled> <timeout> <framesOk> <framesBad>` | Status, 5× per second. `timeout` = 1 if no `A` message for > 500 ms. |
| `D <us1> … <us18>` | Answer to `D`. |
| `ERR <text>` | Error message (reserved). |

Unknown lines (e.g. ESP32 boot messages) are ignored by the simulator.

## Safety behaviour

- Servos stay released after reset until `E 1`.
- Joint angles are clamped twice: in the simulator (limits from `robot.json`) and in the firmware (`servo_config.h`).
- On timeout the firmware **holds the last pose** and reports `timeout = 1` (releasing all servos would drop the robot).
- On disconnect the simulator sends `E 0`.

## Tests

- Simulator side: `src/serial/protocol.test.ts` (Vitest)
- Firmware side: `firmware/test/protocol_test.cpp` – parses lines produced by the TypeScript encoder, so both sides are checked against each other:
  ```
  g++ -std=c++17 -I firmware/hexapod_link firmware/test/protocol_test.cpp -o protocol_test && ./protocol_test
  ```
