# Hexapod Simulator

[![Test & Deploy](https://github.com/LAJ3RA/hexapod-simulator/actions/workflows/deploy.yml/badge.svg)](https://github.com/LAJ3RA/hexapod-simulator/actions/workflows/deploy.yml)
[![Live demo](https://img.shields.io/badge/demo-live-brightgreen)](https://laj3ra.github.io/hexapod-simulator/)

![Hexapod walking in tripod gait with foot trails, support polygon and center of mass](docs/hexapod-demo.gif)

A browser-based simulator for my 18-DOF hexapod robot: inverse kinematics, body posture, three walking gaits,
a live static-stability check – and a USB link that streams the computed joint angles to the real robot (ESP32).

**▶ Try it: [laj3ra.github.io/hexapod-simulator](https://laj3ra.github.io/hexapod-simulator/)** – runs in any modern browser, also on mobile.

## Features

- **Real geometry** – segment lengths and leg mounts measured from the robot's CAD model, stored in a single [`robot.json`](src/config/robot.json)
- **Inverse & forward kinematics** per leg with joint limits and warnings for unreachable targets
- **Body posture** in 6 DOF (shift, height, roll, pitch, yaw) while the feet stay planted
- **Gaits:** tripod, ripple and wave – adjustable step length, step height and cycle time; gait changes are safe while walking
- **Controls:** keyboard, gamepad and on-screen joysticks (touch)
- **Visualisation:** foot trajectories, support polygon, center-of-mass projection and stability margin
- **Hardware link:** WebSerial (USB) to an ESP32 with a documented, checksummed [text protocol](docs/PROTOCOL.md) and matching [Arduino firmware](firmware/hexapod_link)
- **Tested:** 52 unit tests for kinematics, gaits, stability and protocol, plus a C++ test of the firmware parser – run on every push in CI before deployment

## Controls

| Action | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Walk | `W` `A` `S` `D` / arrow keys | left stick | left joystick |
| Turn | `Q` `E` / `←` `→` | right stick | right joystick |
| Gait: tripod / ripple / wave | `1` `2` `3` | A / X / Y | panel |
| Camera | mouse: rotate, pan, zoom | – | one / two fingers |

Body posture, gait parameters and overlays are in the panel on the right.

## How it works

```
input (keyboard / gamepad / touch)
        │  forward, sideways, turn  (−1 … 1)
        ▼
gait engine ──► foot positions (world)
        │
        ▼
body pose ──► world → body → leg frame ──► inverse kinematics ──► 18 joint angles
                                                                    │          │
                                                       three.js view ◄          ► WebSerial → ESP32 → servos
```

**Coordinate frames.** World (fixed to the ground), body (moves and tilts) and one frame per leg with its origin at the coxa axis.
Convention everywhere: X forward, Y left, Z up, millimetres.

**Inverse kinematics.** The coxa angle follows from `atan2(y, x)`. In the leg's vertical plane, femur, tibia and the line to the foot
form a triangle with three known sides, so the law of cosines gives the femur and tibia angles. Tests check that IK → FK reproduces the
target on a grid of foot positions and that FK → IK reproduces the angles.

**Gait engine.** A cycle runs from phase 0 to 1. Each leg has a phase offset and swings for a fixed fraction of the cycle
(tripod ½, ripple ⅓, wave ⅙). Feet in stance stay exactly fixed in the world while the body moves; swinging feet travel on an arc to
a touchdown point chosen so that they pass their neutral position in the middle of the next stance phase. Velocity changes are
ramped, which keeps in-flight touchdown targets from jumping.

**Static stability.** The support polygon is the convex hull of all grounded feet. The robot is statically stable while the
projected center of mass (body plus every leg segment) lies inside it; the stability margin is the distance to the nearest edge.
Walking straight at full speed, the minimum margin is about 10 mm for tripod, 69 mm for ripple and 93 mm for wave.

The kinematics code (`src/kinematics/`) is plain TypeScript without three.js, so it can be ported 1:1 to the robot's C++ firmware.

## Connecting the real robot

1. Flash [`firmware/hexapod_link`](firmware/hexapod_link) to an ESP32 (Arduino IDE, board "ESP32 Dev Module").
2. Open the simulator in Chrome or Edge, panel **Roboter (USB) → Verbinden …** (the UI is currently in German), pick the ESP32's port.
3. Enable the servos and walk.

The simulator sends model angles; the firmware maps them to servo pulses with a per-servo calibration table
([`servo_config.h`](firmware/hexapod_link/servo_config.h)), so the protocol is independent of servo type and driver board.
Without servos, the firmware still answers and prints the pulses it would output (`D` in the Serial Monitor).
Details: [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Development

```bash
npm install
npm run dev        # local server with hot reload
npm run test:run   # unit tests (Vitest)
npm run build      # production build → dist/
```

Every push to `main` runs the tests (TypeScript and firmware) and deploys to GitHub Pages via GitHub Actions.

```
src/
  config/      robot.json – geometry, limits, stance, masses
  kinematics/  leg IK/FK, body transforms, gait engine, stability (no three.js)
  scene/       three.js scene, robot and leg views, overlays
  input/       keyboard, gamepad, on-screen joystick
  serial/      protocol encoder/parser, WebSerial link
firmware/
  hexapod_link/  ESP32 Arduino sketch, protocol parser, servo calibration
  test/          host-side C++ test of the parser
docs/            protocol specification, demo GIF
```

**Tech:** TypeScript, three.js, Vite, Vitest, lil-gui, WebSerial, GitHub Actions, Arduino/ESP32 (C++).

## Roadmap

- Calibrate against the new control board and servos
- Bluetooth LE link (Web Bluetooth) as a wireless alternative to USB
- Real meshes from the CAD model instead of primitive shapes
- Dynamic stability / smoother body motion during gait transitions

## License

[MIT](LICENSE)
