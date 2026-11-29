import { describe, expect, it } from 'vitest';
import { ROBOT } from '../config/robot';
import type { IkResult } from '../kinematics/leg';
import { degToRad } from '../kinematics/math';
import { toRobotAngles } from './robotAngles';

function result(coxa: number, femur: number, tibia: number): IkResult {
  return {
    angles: { coxa: degToRad(coxa), femur: degToRad(femur), tibia: degToRad(tibia) },
    reachable: true,
    limitViolations: [],
  };
}

describe('Winkel für den Roboter', () => {
  it('18 Werte, Reihenfolge Bein 1..6 je Coxa/Femur/Tibia, in Grad', () => {
    const results = ROBOT.mounts.map((m) => result(m.id, 10 * m.id, -100 - m.id));
    const out = toRobotAngles(ROBOT, results);
    expect(out).toHaveLength(18);
    expect(out[0]).toBeCloseTo(1); // Bein 1 Coxa
    expect(out[4]).toBeCloseTo(20); // Bein 2 Femur
    expect(out[17]).toBeCloseTo(-106); // Bein 6 Tibia
  });

  it('Werte außerhalb der Grenzen werden begrenzt', () => {
    const results = ROBOT.mounts.map(() => result(90, -120, 30));
    const out = toRobotAngles(ROBOT, results);
    expect(out[0]).toBeCloseTo(60); // Coxa max
    expect(out[1]).toBeCloseTo(-90); // Femur min
    expect(out[2]).toBeCloseTo(0); // Tibia max
  });
});
