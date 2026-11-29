/**
 * Statische Stabilität: Liegt der Schwerpunkt (senkrecht auf den Boden projiziert)
 * innerhalb des Stützpolygons – der Fläche, die die Füße am Boden aufspannen?
 *
 * Stabilitätsreserve = kürzester Abstand vom projizierten Schwerpunkt zum Rand des
 * Polygons. Positiv = innen (steht stabil), negativ = außen (kippt).
 */
import { forwardKinematics, type LegAngles, type Vec3 } from './leg';
import { bodyToWorld, legToBody, type BodyPose, type RobotConfig } from './robot';

export interface Point2 {
  x: number;
  y: number;
}

/**
 * Konvexe Hülle ("Gummiband um alle Punkte"), Andrew's Monotone-Chain-Verfahren.
 * Ergebnis gegen den Uhrzeigersinn, ohne doppelten Endpunkt.
 */
export function convexHull(points: Point2[]): Point2[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;

  // > 0: Linkskurve von o über a nach b
  const cross = (o: Point2, a: Point2, b: Point2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point2[] = [];
  for (const p of [...pts].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  // Letzter Punkt jeder Kette ist der erste der anderen
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * Vorzeichenbehafteter Abstand eines Punktes zum Rand eines konvexen Polygons
 * (gegen den Uhrzeigersinn). Positiv = innen. Weniger als 3 Ecken → −Infinity.
 */
export function stabilityMargin(hull: Point2[], p: Point2): number {
  if (hull.length < 3) return -Infinity;
  let margin = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    // Abstand zur Kante; positiv, wenn p links der Kante liegt (= innen)
    const d = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
    margin = Math.min(margin, d);
  }
  return margin;
}

/**
 * Gesamtschwerpunkt in Welt-Koordinaten: Körpermasse + Masse jedes Beinsegments
 * (jeweils in der Segmentmitte angenommen).
 */
export function centerOfMass(cfg: RobotConfig, pose: BodyPose, legAngles: LegAngles[]): Vec3 {
  const m = cfg.mass;
  let total = m.body;
  const body = bodyToWorld(pose, m.bodyCenterOfMass);
  let sx = body.x * m.body;
  let sy = body.y * m.body;
  let sz = body.z * m.body;

  const add = (p: Vec3, mass: number) => {
    sx += p.x * mass;
    sy += p.y * mass;
    sz += p.z * mass;
    total += mass;
  };
  const mid = (a: Vec3, b: Vec3): Vec3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

  cfg.mounts.forEach((mount, i) => {
    const j = forwardKinematics(cfg.leg, legAngles[i]);
    const toWorld = (p: Vec3) => bodyToWorld(pose, legToBody(mount, p));
    add(toWorld(mid(j.coxa, j.femur)), m.coxa);
    add(toWorld(mid(j.femur, j.tibia)), m.femur);
    add(toWorld(mid(j.tibia, j.foot)), m.tibia);
  });

  return { x: sx / total, y: sy / total, z: sz / total };
}

/** Füße, die als "am Boden" gelten (Toleranz in mm) */
export function groundContacts(feet: Vec3[], tolerance = 0.5): Point2[] {
  return feet.filter((f) => f.z <= tolerance).map((f) => ({ x: f.x, y: f.y }));
}