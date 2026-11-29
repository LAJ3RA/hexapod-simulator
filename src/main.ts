import './style.css';
import * as THREE from 'three';
import GUI from 'lil-gui';
import { createScene } from './scene/createScene';
import { RobotView } from './scene/robotView';
import { ROBOT } from './config/robot';
import { solveRobot, type BodyPose } from './kinematics/robot';
import { GaitEngine, type GaitName } from './kinematics/gait';
import { degToRad, radToDeg } from './kinematics/math';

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
    new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.6 }),
  );
  scene.add(m);
  return m;
});

// ---------- Bedienung ----------
// Fahrbefehl −1..1
const command = { forward: 0, sideways: 0, turn: 0 };
// Zusätzliche Körperhaltung relativ zur laufenden Basis (Grad / mm)
const posture = { x: 0, y: 0, z: ROBOT.stance.bodyHeight, roll: 0, pitch: 0, yaw: 0 };
const readout = { status: '', speed: '', angles: ROBOT.mounts.map(() => '') };

const gui = new GUI({ title: ROBOT.name });

const driveFolder = gui.addFolder('Fahren');
driveFolder
  .add(engine, 'gait', { Tripod: 'tripod', Ripple: 'ripple', Wave: 'wave' } satisfies Record<string, GaitName>)
  .name('Gangart');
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

gui.add(readout, 'status').name('Status').listen().disable();
gui
  .add(
    {
      reset: () => {
        engine.reset();
        robotStart.set(0, 0, 0);
      },
    },
    'reset',
  )
  .name('Zurück zum Start');

const anglesFolder = gui.addFolder('Winkel Coxa / Femur / Tibia');
ROBOT.mounts.forEach((m, i) => {
  anglesFolder.add(readout.angles, i).name(`${m.id} ${m.name}`).listen().disable();
});
anglesFolder.close();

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
  engine.update(dt, command);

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

  const v = engine.currentVelocity;
  readout.speed = `${Math.hypot(v.vx, v.vy).toFixed(0)} mm/s, ${radToDeg(v.omega).toFixed(0)}°/s`;

  // Kamera läuft mit dem Roboter mit
  const now = new THREE.Vector3(engine.base.x, engine.base.y, 0);
  const delta = now.clone().sub(robotStart);
  camera.position.add(delta);
  controls.target.add(delta);
  robotStart.copy(now);

  controls.update();
  renderer.render(scene, camera);
});