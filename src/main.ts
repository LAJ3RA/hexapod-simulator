import './style.css';
import * as THREE from 'three';
import GUI from 'lil-gui';
import { createScene } from './scene/createScene';
import { RobotView } from './scene/robotView';
import { ROBOT } from './config/robot';
import { solveRobot, type BodyPose } from './kinematics/robot';
import { GaitEngine, type GaitName, type MotionCommand } from './kinematics/gait';
import { clamp, degToRad, radToDeg } from './kinematics/math';
import { KeyboardInput } from './input/keyboard';
import { GamepadInput } from './input/gamepad';
import { VirtualJoystick } from './input/joystick';
import { Overlays } from './scene/overlays';
import { centerOfMass, convexHull, groundContacts, stabilityMargin } from './kinematics/stability';
import { RobotLink } from './serial/robotLink';
import { toRobotAngles } from './serial/robotAngles';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('#app nicht gefunden');

const { scene, camera, renderer, controls } = createScene(app);
camera.position.set(-550, -600, 420);
controls.target.set(0, 0, 80);
controls.update();

const robot = new RobotView(ROBOT);
scene.add(robot.root);

const engine = new GaitEngine(ROBOT);

// Markierung unter jedem Fuß: grün = steht, blau = schwingt, orange/rot = Problem
const footMarkers = engine.feet.map(() => {
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(10, 24),
    new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.6,
    }),
  );
  scene.add(m);
  return m;
});

const overlays = new Overlays(scene, ROBOT.mounts.length);

// ---------- Bedienung ----------
// Fahrbefehl aus den Schiebereglern (−1..1); Tastatur, Gamepad und Joystick kommen dazu
const command = { forward: 0, sideways: 0, turn: 0 };
const gaitChoice = { gait: engine.gait as GaitName };
// Zusätzliche Körperhaltung relativ zur laufenden Basis (Grad / mm)
const posture = {
  x: 0,
  y: 0,
  z: ROBOT.stance.bodyHeight,
  roll: 0,
  pitch: 0,
  yaw: 0,
};
const readout = {
  status: '',
  speed: '',
  gamepad: 'nicht verbunden',
  stability: '',
  angles: ROBOT.mounts.map(() => ''),
};

const gui = new GUI({ title: ROBOT.name });

const driveFolder = gui.addFolder('Fahren');
const gaitController = driveFolder
  .add(gaitChoice, 'gait', {
    Tripod: 'tripod',
    Ripple: 'ripple',
    Wave: 'wave',
  } satisfies Record<string, GaitName>)
  .name('Gangart')
  .onChange((g: GaitName) => engine.requestGait(g));

function selectGait(g: GaitName) {
  gaitChoice.gait = g;
  gaitController.updateDisplay();
  engine.requestGait(g);
}
driveFolder.add(command, 'forward', -1, 1, 0.05).name('vor / zurück');
driveFolder.add(command, 'sideways', -1, 1, 0.05).name('links / rechts');
driveFolder.add(command, 'turn', -1, 1, 0.05).name('drehen');
driveFolder
  .add(
    {
      stop: () => {
        Object.assign(command, { forward: 0, sideways: 0, turn: 0 });
        driveFolder.controllersRecursive().forEach((c) => c.updateDisplay());
      },
    },
    'stop',
  )
  .name('Stopp');
driveFolder.add(readout, 'speed').name('Tempo').listen().disable();
driveFolder.add(readout, 'gamepad').name('Gamepad').listen().disable();

const paramFolder = gui.addFolder('Schritt');
paramFolder.add(engine.params, 'stepLength', 10, 120, 1).name('Schrittweite (mm)');
paramFolder.add(engine.params, 'stepHeight', 5, 80, 1).name('Schritthöhe (mm)');
paramFolder.add(engine.params, 'cycleTime', 0.4, 3, 0.05).name('Zykluszeit (s)');

const bodyFolder = gui.addFolder('Körperhaltung');
bodyFolder.add(posture, 'x', -60, 60, 1).name('vor/zurück (mm)');
bodyFolder.add(posture, 'y', -60, 60, 1).name('links/rechts (mm)');
bodyFolder.add(posture, 'z', 60, 220, 1).name('Höhe (mm)');
bodyFolder.add(posture, 'roll', -20, 20, 0.5).name('Roll (°)');
bodyFolder.add(posture, 'pitch', -20, 20, 0.5).name('Nick (°)');
bodyFolder.add(posture, 'yaw', -20, 20, 0.5).name('Gier (°)');
bodyFolder.close();

const viewFolder = gui.addFolder('Anzeige');
viewFolder.add(overlays.trails, 'visible').name('Fußbahnen');
viewFolder.add(overlays.support, 'visible').name('Stützpolygon');
viewFolder.add(overlays.com, 'visible').name('Schwerpunkt');
viewFolder.add({ clear: () => overlays.clearTrails() }, 'clear').name('Bahnen löschen');

gui.add(readout, 'status').name('Status').listen().disable();
gui.add(readout, 'stability').name('Stabilität').listen().disable();
gui
  .add(
    {
      reset: () => {
        engine.reset();
        overlays.clearTrails();
        robotStart.set(0, 0, 0);
      },
    },
    'reset',
  )
  .name('Zurück zum Start');

// ---------- Verbindung zum echten Roboter ----------
const SEND_RATE = 50; // Winkel-Nachrichten pro Sekunde
const link = new RobotLink();
const linkInfo = { state: link.state as string, robot: '–', enabled: false };

const linkFolder = gui.addFolder('Roboter (USB)');
const connectButton = linkFolder
  .add(
    {
      toggle: async () => {
        if (link.isConnected) {
          await link.disconnect();
        } else {
          try {
            await link.connect();
          } catch (err) {
            linkInfo.robot = `nicht verbunden (${(err as Error).message})`;
          }
        }
        linkInfo.enabled = false;
        enableController.updateDisplay();
        connectButton.name(link.isConnected ? 'Trennen' : 'Verbinden …');
      },
    },
    'toggle',
  )
  .name('Verbinden …');
const enableController = linkFolder
  .add(linkInfo, 'enabled')
  .name('Servos aktiv')
  .onChange((on: boolean) => {
    if (!link.isConnected) {
      linkInfo.enabled = false;
      enableController.updateDisplay();
      return;
    }
    void link.setEnabled(on);
  });
linkFolder.add(linkInfo, 'state').name('Verbindung').listen().disable();
linkFolder.add(linkInfo, 'robot').name('Roboter').listen().disable();
if (link.state === 'nicht unterstützt') {
  connectButton.disable();
  enableController.disable();
  linkInfo.robot = 'nur in Chrome/Edge';
}

link.onMessage = (msg) => {
  if (msg.type === 'pong') linkInfo.robot = `${msg.firmware} (Protokoll v${msg.version})`;
  if (msg.type === 'status') {
    linkInfo.robot = `#${msg.lastSeq} · ok ${msg.framesOk} · Fehler ${msg.framesBad}${msg.timeout ? ' · TIMEOUT' : ''}`;
  }
  if (msg.type === 'error') linkInfo.robot = `Fehler: ${msg.text}`;
};

let sendTimer = 0;
let sending = false;
  const anglesFolder = gui.addFolder('Winkel Coxa / Femur / Tibia');
ROBOT.mounts.forEach((m, i) => {
  anglesFolder.add(readout.angles, i).name(`${m.id} ${m.name}`).listen().disable();
});
anglesFolder.close();

// ---------- Eingabegeräte ----------
const keyboard = new KeyboardInput();
keyboard.onKey = (code) => {
  if (code === 'Digit1') selectGait('tripod');
  if (code === 'Digit2') selectGait('ripple');
  if (code === 'Digit3') selectGait('wave');
};

const gamepad = new GamepadInput();
gamepad.onButton = (i) => {
  if (i === 0) selectGait('tripod'); // A / Kreuz
  if (i === 2) selectGait('ripple'); // X / Quadrat
  if (i === 3) selectGait('wave'); // Y / Dreieck
};

const moveStick = new VirtualJoystick(document.body, 'left', 'fahren');
const turnStick = new VirtualJoystick(document.body, 'right', 'drehen', true);

const help = document.createElement('div');
help.className = 'help';
help.textContent = 'W/A/S/D fahren · Q/E drehen · 1/2/3 Gangart · Maus: Ansicht drehen/zoomen';
document.body.appendChild(help);

/** Alle Eingaben zusammenzählen und auf −1..1 begrenzen */
function readCommand(): MotionCommand {
  const k = keyboard.read();
  const g = gamepad.read();
  readout.gamepad = gamepad.connected ? 'verbunden' : 'nicht verbunden';
  return {
    forward: clamp(command.forward + k.forward + g.forward + moveStick.y, -1, 1),
    sideways: clamp(command.sideways + k.sideways + g.sideways - moveStick.x, -1, 1),
    turn: clamp(command.turn + k.turn + g.turn - turnStick.x, -1, 1),
  };
}

// ---------- Hauptschleife ----------
const clock = new THREE.Clock();
const robotStart = new THREE.Vector3(); // für die mitlaufende Kamera

/** Körperhaltung = laufende Basis + eingestellte Haltung (im gedrehten Basis-System) */
function currentBodyPose(): BodyPose {
  const { x, y, yaw } = engine.base;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    x: x + c * posture.x - s * posture.y,
    y: y + s * posture.x + c * posture.y,
    z: posture.z,
    roll: degToRad(posture.roll),
    pitch: degToRad(posture.pitch),
    yaw: yaw + degToRad(posture.yaw),
  };
}

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05); // große Sprünge vermeiden (z. B. Tab im Hintergrund)
  engine.update(dt, readCommand());

  const pose = currentBodyPose();
  robot.setPose(pose);

  const results = solveRobot(ROBOT, pose, engine.feet);
  const problems: string[] = [];
  results.forEach((r, i) => {
    robot.setLegAngles(i, r.angles);
    const a = r.angles;
    readout.angles[i] =
      `${radToDeg(a.coxa).toFixed(0)}° / ${radToDeg(a.femur).toFixed(0)}° / ${radToDeg(a.tibia).toFixed(0)}°`;

    let color = engine.isSwinging(i) ? 0x3b82f6 : 0x22c55e;
    if (!r.reachable) {
      color = 0xef4444;
      problems.push(`B${ROBOT.mounts[i].id}: Reichweite`);
    } else if (r.limitViolations.length > 0) {
      color = 0xf59e0b;
      problems.push(`B${ROBOT.mounts[i].id}: ${r.limitViolations.join('+')}`);
    }
    const f = engine.feet[i];
    footMarkers[i].position.set(f.x, f.y, 0.5);
    (footMarkers[i].material as THREE.MeshBasicMaterial).color.setHex(color);
  });
  readout.status = problems.length === 0 ? 'OK' : problems.join(', ');

  // Fußbahnen, Stützpolygon, Schwerpunkt
  overlays.updateTrails(engine.feet);
  const hull = convexHull(groundContacts(engine.feet));
  const com = centerOfMass(
    ROBOT,
    pose,
    results.map((r) => r.angles),
  );
  const margin = stabilityMargin(hull, com);
  overlays.updateStability(hull, com, margin);
  readout.stability = Number.isFinite(margin)
    ? `${margin >= 0 ? 'stabil' : 'KIPPT'} (${margin.toFixed(0)} mm)`
    : 'KIPPT (< 3 Füße)';

    // Winkel an den echten Roboter schicken (höchstens SEND_RATE mal pro Sekunde)
  linkInfo.state = link.state;
  sendTimer = Math.min(sendTimer + dt, 1);
  if (link.isConnected && !sending && sendTimer >= 1 / SEND_RATE) {
    sendTimer = 0;
    sending = true;
    link
      .sendAngles(toRobotAngles(ROBOT, results))
      .catch(() => {})
      .finally(() => (sending = false));
  }
    const v = engine.currentVelocity;
  readout.speed = engine.gaitChangePending
    ? 'Gangwechsel …'
    : `${Math.hypot(v.vx, v.vy).toFixed(0)} mm/s, ${radToDeg(v.omega).toFixed(0)}°/s`;

  // Kamera läuft mit dem Roboter mit
  const now = new THREE.Vector3(engine.base.x, engine.base.y, 0);
  const delta = now.clone().sub(robotStart);
  camera.position.add(delta);
  controls.target.add(delta);
  robotStart.copy(now);

  controls.update();
  renderer.render(scene, camera);
});