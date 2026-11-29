import { describe, expect, it } from 'vitest';
import { ROBOT } from '../config/robot';
import { GaitEngine, type GaitName } from './gait';
import { neutralFeet, neutralPose, solveRobot, type BodyPose } from './robot';
import { centerOfMass, convexHull, groundContacts, stabilityMargin } from './stability';

const square = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

describe('Konvexe Hülle', () => {
  it('lässt innere Punkte weg', () => {
    const hull = convexHull([...square, { x: 50, y: 50 }, { x: 20, y: 70 }]);
    expect(hull).toHaveLength(4);
    expect(hull).not.toContainEqual({ x: 50, y: 50 });
  });

  it('liefert die Ecken gegen den Uhrzeigersinn', () => {
    const hull = convexHull([...square].reverse());
    // Fläche nach Gaußscher Trapezformel: positiv = gegen den Uhrzeigersinn
    let area = 0;
    hull.forEach((p, i) => {
      const q = hull[(i + 1) % hull.length];
      area += p.x * q.y - q.x * p.y;
    });
    expect(area / 2).toBeCloseTo(10000);
  });
});

describe('Stabilitätsreserve', () => {
  const hull = convexHull(square);
  it('Mitte des Quadrats: 50 mm bis zum Rand', () => {
    expect(stabilityMargin(hull, { x: 50, y: 50 })).toBeCloseTo(50);
  });
  it('nah am Rand: kleiner Wert', () => {
    expect(stabilityMargin(hull, { x: 95, y: 50 })).toBeCloseTo(5);
  });
  it('außerhalb: negativ', () => {
    expect(stabilityMargin(hull, { x: 120, y: 50 })).toBeCloseTo(-20);
  });
  it('weniger als 3 Füße: nicht stabil', () => {
    expect(stabilityMargin(convexHull([{ x: 0, y: 0 }, { x: 10, y: 0 }]), { x: 5, y: 0 })).toBe(-Infinity);
  });
});

describe('Schwerpunkt', () => {
  it('Grundhaltung: Schwerpunkt liegt genau über der Körpermitte', () => {
    const pose = neutralPose(ROBOT);
    const angles = solveRobot(ROBOT, pose, neutralFeet(ROBOT)).map((r) => r.angles);
    const com = centerOfMass(ROBOT, pose, angles);
    expect(com.x).toBeCloseTo(0, 6);
    expect(com.y).toBeCloseTo(0, 6);
  });

  it('Körper nach vorne schieben verschiebt den Schwerpunkt nach vorne', () => {
    const pose = { ...neutralPose(ROBOT), x: 40 };
    const angles = solveRobot(ROBOT, pose, neutralFeet(ROBOT)).map((r) => r.angles);
    const com = centerOfMass(ROBOT, pose, angles);
    expect(com.x).toBeGreaterThan(20);
    expect(com.x).toBeLessThan(40); // Beine bleiben zum Teil zurück
  });
});

describe('Stabilität beim Laufen', () => {
  function minMargin(gait: GaitName): number {
    const e = new GaitEngine(ROBOT);
    e.requestGait(gait);
    let min = Infinity;
    for (let step = 0; step < 600; step++) {
      e.update(1 / 60, { forward: 1, sideways: 0, turn: 0 });
      const pose: BodyPose = { ...neutralPose(ROBOT), x: e.base.x, y: e.base.y, yaw: e.base.yaw };
      const angles = solveRobot(ROBOT, pose, e.feet).map((r) => r.angles);
      const com = centerOfMass(ROBOT, pose, angles);
      min = Math.min(min, stabilityMargin(convexHull(groundContacts(e.feet)), com));
    }
    return min;
  }

  it('alle Gangarten bleiben beim Geradeauslaufen statisch stabil', () => {
    for (const g of ['tripod', 'ripple', 'wave'] as GaitName[]) {
      expect(minMargin(g)).toBeGreaterThan(0);
    }
  });

  it('Wave ist stabiler als Tripod', () => {
    expect(minMargin('wave')).toBeGreaterThan(minMargin('tripod'));
  });
});