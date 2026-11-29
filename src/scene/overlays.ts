import * as THREE from 'three';
import type { Vec3 } from '../kinematics/leg';
import type { Point2 } from '../kinematics/stability';

const TRAIL_LENGTH = 240; // Punkte pro Fußbahn (~4 s bei 60 Bildern/s)
const LEG_COLORS = [0xef4444, 0xf59e0b, 0xeab308, 0x22c55e, 0x3b82f6, 0xa855f7];

/**
 * Zusätzliche Darstellungen: Fußbahnen, Stützpolygon und Schwerpunkt-Projektion.
 */
export class Overlays {
  readonly trails = new THREE.Group();
  readonly support = new THREE.Group();
  readonly com = new THREE.Group();

  private readonly trailLines: THREE.Line[] = [];
  private readonly trailCounts: number[] = [];
  private readonly polygonFill: THREE.Mesh;
  private readonly polygonEdge: THREE.LineLoop;
  private readonly comMarker: THREE.Mesh;
  private readonly comLine: THREE.Line;

  constructor(scene: THREE.Scene, legCount: number) {
    scene.add(this.trails, this.support, this.com);

    // Fußbahnen: eine Linie pro Bein mit festem Puffer
    for (let i = 0; i < legCount; i++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_LENGTH * 3), 3));
      geometry.setDrawRange(0, 0);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: LEG_COLORS[i % 6] }));
      line.frustumCulled = false; // Begrenzungsbox ändert sich laufend
      this.trails.add(line);
      this.trailLines.push(line);
      this.trailCounts.push(0);
    }

    // Stützpolygon: halbtransparente Fläche + Umriss, knapp über dem Boden
    this.polygonFill = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.18, side: THREE.DoubleSide }),
    );
    this.polygonEdge = new THREE.LineLoop(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x22c55e }),
    );
    this.polygonFill.frustumCulled = false;
    this.polygonEdge.frustumCulled = false;
    this.support.add(this.polygonFill, this.polygonEdge);

    // Schwerpunkt: Kugel am Boden + senkrechte Linie zum echten Schwerpunkt
    this.comMarker = new THREE.Mesh(
      new THREE.SphereGeometry(7, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.comLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 8, gapSize: 6 }),
    );
    this.comLine.frustumCulled = false;
    this.com.add(this.comMarker, this.comLine);
  }

  /** Neue Fußpositionen an die Bahnen anhängen (älteste Punkte fallen heraus). */
  updateTrails(feet: Vec3[]): void {
    feet.forEach((f, i) => {
      const attr = this.trailLines[i].geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const n = this.trailCounts[i];
      if (n === TRAIL_LENGTH) {
        arr.copyWithin(0, 3); // alles um einen Punkt nach vorne schieben
      } else {
        this.trailCounts[i] = n + 1;
      }
      const k = (this.trailCounts[i] - 1) * 3;
      arr[k] = f.x;
      arr[k + 1] = f.y;
      arr[k + 2] = f.z + 1;
      attr.needsUpdate = true;
      this.trailLines[i].geometry.setDrawRange(0, this.trailCounts[i]);
    });
  }

  clearTrails(): void {
    this.trailCounts.fill(0);
    this.trailLines.forEach((l) => l.geometry.setDrawRange(0, 0));
  }

  /** Stützpolygon und Schwerpunkt zeichnen; Farbe nach Stabilitätsreserve (mm). */
  updateStability(hull: Point2[], com: Vec3, margin: number): void {
    const color = margin > 20 ? 0x22c55e : margin > 0 ? 0xf59e0b : 0xef4444;

    // Polygon neu aufbauen (Fächer-Dreiecke von Ecke 0 aus – geht bei konvexen Polygonen)
    const z = 1;
    const vertices: number[] = [];
    for (let i = 1; i + 1 < hull.length; i++) {
      for (const p of [hull[0], hull[i], hull[i + 1]]) vertices.push(p.x, p.y, z);
    }
    this.polygonFill.geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    this.polygonEdge.geometry.setFromPoints(hull.map((p) => new THREE.Vector3(p.x, p.y, z)));
    (this.polygonFill.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.polygonEdge.material as THREE.LineBasicMaterial).color.setHex(color);

    // Schwerpunkt-Projektion
    this.comMarker.position.set(com.x, com.y, 2);
    (this.comMarker.material as THREE.MeshBasicMaterial).color.setHex(color);
    this.comLine.geometry.setFromPoints([new THREE.Vector3(com.x, com.y, 2), new THREE.Vector3(com.x, com.y, com.z)]);
    this.comLine.computeLineDistances(); // nötig für gestrichelte Linien
  }
}