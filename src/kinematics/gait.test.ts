import { describe, expect, it } from 'vitest';
import { ROBOT } from '../config/robot';
import { GaitEngine, type GaitName, type MotionCommand } from './gait';
import { solveRobot, type BodyPose } from './robot';

const DT = 1 / 60;
const FORWARD: MotionCommand = { forward: 1, sideways: 0, turn: 0 };
const STOP: MotionCommand = { forward: 0, sideways: 0, turn: 0 };
const GAIT_NAMES: GaitName[] = ['tripod', 'ripple', 'wave'];

function bodyPose(e: GaitEngine): BodyPose {
  return { x: e.base.x, y: e.base.y, z: ROBOT.stance.bodyHeight, roll: 0, pitch: 0, yaw: e.base.yaw };
}

describe('Gang-Engine', () => {
  it('läuft bei "vorwärts" geradeaus nach vorne', () => {
    const e = new GaitEngine(ROBOT);
    for (let i = 0; i < 300; i++) e.update(DT, FORWARD); // 5 s
    expect(e.base.x).toBeGreaterThan(100);
    expect(Math.abs(e.base.y)).toBeLessThan(1e-6);
    expect(Math.abs(e.base.yaw)).toBeLessThan(1e-9);
  });

  it('dreht bei "drehen" nach links (Gier wird positiv)', () => {
    const e = new GaitEngine(ROBOT);
    for (let i = 0; i < 300; i++) e.update(DT, { forward: 0, sideways: 0, turn: 1 });
    expect(e.base.yaw).toBeGreaterThan(0.2);
  });

  for (const gait of GAIT_NAMES) {
    it(`${gait}: stützende Füße rutschen nicht`, () => {
      const e = new GaitEngine(ROBOT);
      e.requestGait(gait);
      const cmd = { forward: 0.7, sideways: 0.3, turn: 0.4 };
      for (let step = 0; step < 600; step++) {
        const before = e.feet.map((f) => ({ ...f }));
        const wasSwinging = e.feet.map((_, i) => e.isSwinging(i));
        e.update(DT, cmd);
        e.feet.forEach((f, i) => {
          if (!wasSwinging[i] && !e.isSwinging(i)) expect(f).toEqual(before[i]);
        });
      }
    });

    it(`${gait}: alle Beine bleiben bei voller Fahrt erreichbar`, () => {
      const e = new GaitEngine(ROBOT);
      e.requestGait(gait);
      for (let step = 0; step < 600; step++) {
        e.update(DT, { forward: 1, sideways: 0.5, turn: 0.5 });
        for (const r of solveRobot(ROBOT, bodyPose(e), e.feet)) {
          expect(r.reachable).toBe(true);
          expect(r.limitViolations).toEqual([]);
        }
      }
    });
  }

  it('Tripod: immer mindestens 3 Füße am Boden', () => {
    const e = new GaitEngine(ROBOT);
    for (let step = 0; step < 300; step++) {
      e.update(DT, FORWARD);
      const onGround = e.feet.filter((f) => f.z < 1e-6).length;
      expect(onGround).toBeGreaterThanOrEqual(3);
    }
  });

  it('Wave: immer mindestens 5 Füße am Boden', () => {
    const e = new GaitEngine(ROBOT);
    e.requestGait('wave');
    for (let step = 0; step < 600; step++) {
      e.update(DT, FORWARD);
      const onGround = e.feet.filter((f) => f.z < 1e-6).length;
      expect(onGround).toBeGreaterThanOrEqual(5);
    }
  });

  it('nach dem Anhalten kehren alle Füße in die Grundstellung zurück und der Roboter steht still', () => {
    const e = new GaitEngine(ROBOT);
    e.requestGait('ripple');
    for (let i = 0; i < 200; i++) e.update(DT, FORWARD);
    for (let i = 0; i < 300; i++) e.update(DT, STOP);
    const x = e.base.x;
    const feet = e.feet.map((f) => ({ ...f }));
    for (let i = 0; i < 60; i++) e.update(DT, STOP);
    expect(e.base.x).toBe(x);
    expect(e.feet).toEqual(feet);
    expect(e.feet.every((f) => f.z === 0)).toBe(true);
  });

  it('Gangwechsel während der Fahrt: kein Bein springt, danach läuft die neue Gangart', () => {
    const e = new GaitEngine(ROBOT);
    for (let i = 0; i < 99; i++) e.update(DT, FORWARD);
    const prev = e.feet.map((f) => ({ ...f }));
    e.update(DT, FORWARD);
    e.requestGait('wave');
    // Ein Sprung zeigt sich als plötzliche Änderung der Fußgeschwindigkeit:
    // Weg in diesem Bild minus Weg im Bild davor (waagerecht, in mm).
    // Normale Schwingbewegungen bleiben unter ~5 mm, ein Sprung liegt bei 15–20 mm.
    let lastMove = e.feet.map((f, i) => ({ x: f.x - prev[i].x, y: f.y - prev[i].y }));
    for (let step = 0; step < 300; step++) {
      const before = e.feet.map((f) => ({ ...f }));
      e.update(DT, FORWARD);
      const move = e.feet.map((f, i) => ({ x: f.x - before[i].x, y: f.y - before[i].y }));
      move.forEach((m, i) => {
        expect(Math.hypot(m.x - lastMove[i].x, m.y - lastMove[i].y)).toBeLessThan(8);
      });
      lastMove = move;
      for (const r of solveRobot(ROBOT, bodyPose(e), e.feet)) expect(r.reachable).toBe(true);
    }
    expect(e.gait).toBe('wave');
    expect(e.gaitChangePending).toBeNull();
  });
});