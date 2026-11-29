import type { IkResult } from '../kinematics/leg';
import { clamp, radToDeg } from '../kinematics/math';
import type { RobotConfig } from '../kinematics/robot';

/**
 * Stellt die 18 Winkel für den Roboter zusammen: sortiert nach Bein-ID (1..6),
 * je Coxa/Femur/Tibia, in Grad und auf die Gelenkgrenzen begrenzt.
 * Die Firmware begrenzt zusätzlich selbst – doppelt hält besser.
 */
export function toRobotAngles(cfg: RobotConfig, results: IkResult[]): number[] {
  const { limits } = cfg.leg;
  return cfg.mounts
    .map((m, i) => ({ id: m.id, a: results[i].angles }))
    .sort((p, q) => p.id - q.id)
    .flatMap(({ a }) => [
      radToDeg(clamp(a.coxa, limits.coxa.min, limits.coxa.max)),
      radToDeg(clamp(a.femur, limits.femur.min, limits.femur.max)),
      radToDeg(clamp(a.tibia, limits.tibia.min, limits.tibia.max)),
    ]);
}
