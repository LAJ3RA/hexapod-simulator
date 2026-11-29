/**
 * Gang-Engine: erzeugt aus einem Fahrbefehl (vor/seitwärts/drehen) die Fußpositionen.
 *
 * Grundidee:
 *  - Ein Gangzyklus läuft von Phase 0 bis 1 und wiederholt sich.
 *  - Jedes Bein hat einen Versatz im Zyklus. Ab diesem Versatz schwingt es
 *    (Fuß in der Luft, Anteil = swingFraction), danach steht es (Stützphase).
 *  - Stützende Füße bleiben in der Welt exakt stehen – der Körper bewegt sich darüber.
 *  - Ein schwingender Fuß fliegt auf einem Bogen zum nächsten Aufsetzpunkt.
 *
 * Alle Positionen in Welt-Koordinaten (mm). Die "Basis" ist der Punkt am Boden unter
 * der Körpermitte; sie trägt Position und Gier (Drehung) des Roboters.
 */
import type { Vec3 } from './leg';
import type { RobotConfig } from './robot';
import { neutralFeet } from './robot';

export type GaitName = 'tripod' | 'ripple' | 'wave';

export interface GaitPattern {
  /** Anteil des Zyklus, in dem ein Bein in der Luft ist */
  swingFraction: number;
  /** Zeitpunkt im Zyklus (0..1), an dem das Bein abhebt – Schlüssel = Bein-ID */
  offsets: Record<number, number>;
}

/** Bein-IDs: 1 VR, 2 VL, 3 ML, 4 HL, 5 HR, 6 MR */
export const GAITS: Record<GaitName, GaitPattern> = {
  // Zwei Dreiergruppen im Wechsel: schnell, 3 Füße immer am Boden
  tripod: { swingFraction: 1 / 2, offsets: { 1: 0, 3: 0, 5: 0, 2: 1 / 2, 4: 1 / 2, 6: 1 / 2 } },
  // Je Seite eine Welle von hinten nach vorne, Seiten um einen halben Zyklus versetzt
  ripple: { swingFraction: 1 / 3, offsets: { 5: 0, 6: 1 / 3, 1: 2 / 3, 4: 1 / 2, 3: 5 / 6, 2: 1 / 6 } },
  // Immer nur ein Bein in der Luft: langsam, sehr stabil
  wave: { swingFraction: 1 / 6, offsets: { 5: 0, 6: 1 / 6, 1: 2 / 6, 4: 3 / 6, 3: 4 / 6, 2: 5 / 6 } },
};

export interface GaitParams {
  stepLength: number; // mm, maximale Schrittweite eines Fußes pro Stützphase
  stepHeight: number; // mm, wie hoch der Fuß in der Schwingphase angehoben wird
  cycleTime: number; // s, Dauer eines kompletten Gangzyklus
}

/** Fahrbefehl, jeweils −1..1 */
export interface MotionCommand {
  forward: number; // + = vorwärts
  sideways: number; // + = nach links
  turn: number; // + = nach links drehen
}

export interface BasePose {
  x: number;
  y: number;
  yaw: number;
}

/** Zeit (s), um von 0 auf Höchstgeschwindigkeit zu beschleunigen */
const RAMP_TIME = 0.3;

interface LegState {
  swinging: boolean;
  liftOff: Vec3; // Welt-Position beim Abheben
  inWindowBefore: boolean;
}

export class GaitEngine {
  params: GaitParams = { stepLength: 60, stepHeight: 40, cycleTime: 1.0 };

  readonly base: BasePose = { x: 0, y: 0, yaw: 0 };
  /** aktuelle Fußpositionen (Welt) */
  readonly feet: Vec3[];
  /** Fußpositionen der Grundhaltung relativ zur Basis */
  private readonly neutral: Vec3[];
  private readonly legs: LegState[];
  private readonly cfg: RobotConfig;
  private phase = 0;
  private velocity = { vx: 0, vy: 0, omega: 0 };
  private activeGait: GaitName = 'tripod';
  private pendingGait: GaitName | null = null;

  constructor(cfg: RobotConfig) {
    this.cfg = cfg;
    this.neutral = neutralFeet(cfg);
    this.feet = this.neutral.map((p) => ({ ...p }));
    this.legs = this.neutral.map((p) => ({ swinging: false, liftOff: { ...p }, inWindowBefore: false }));
    this.reset();
  }

  reset(): void {
    Object.assign(this.base, { x: 0, y: 0, yaw: 0 });
    this.phase = 0;
    this.neutral.forEach((p, i) => {
      Object.assign(this.feet[i], p);
      this.legs[i].swinging = false;
      this.legs[i].inWindowBefore = this.inSwingWindow(i);
    });
  }

  /** Aktuelle Gangart */
  get gait(): GaitName {
    return this.activeGait;
  }

  /** Gangart, auf die gerade gewechselt wird (oder null) */
  get gaitChangePending(): GaitName | null {
    return this.pendingGait;
  }

  /**
   * Gangart wechseln. Sicher auch während der Fahrt: Es werden keine neuen
   * Schritte begonnen, laufende Schritte landen, und erst wenn alle Füße am
   * Boden stehen, wird umgeschaltet.
   */
  requestGait(name: GaitName): void {
    if (name === this.activeGait) {
      this.pendingGait = null;
      return;
    }
    this.pendingGait = name;
    this.trySwitchGait();
  }

  private trySwitchGait(): void {
    if (this.pendingGait === null || this.legs.some((l) => l.swinging)) return;
    this.activeGait = this.pendingGait;
    this.pendingGait = null;
    // Neue Versätze gelten ab jetzt; kein Bein soll deswegen sofort abheben
    this.legs.forEach((l, i) => (l.inWindowBefore = this.inSwingWindow(i)));
  }

  isSwinging(i: number): boolean {
    return this.legs[i].swinging;
  }

  /** Aktuelle Geschwindigkeit der Basis: vx/vy in mm/s (Basis-System), omega in rad/s */
  get currentVelocity() {
    return { ...this.velocity };
  }

  /** Einen Zeitschritt (Sekunden) weiterrechnen. */
  update(dt: number, cmd: MotionCommand): void {
    this.trySwitchGait();
    const switching = this.pendingGait !== null;
    const pattern = GAITS[this.gait];
    const stanceTime = (1 - pattern.swingFraction) * this.params.cycleTime;
    // Zielgeschwindigkeit; während eines Gangwechsels kurz anhalten, bis alle Füße stehen
    const wanted = switching ? { vx: 0, vy: 0, omega: 0 } : this.commandToVelocity(cmd, stanceTime);
    this.velocity = this.ramp(this.velocity, wanted, dt, stanceTime);
    const { vx, vy, omega } = this.velocity;
    const idle = vx === 0 && vy === 0 && omega === 0;

    // Im Stand pausiert der Zyklus, sobald alle Füße in Grundstellung am Boden stehen
    if (idle && this.allFeetSettled()) return;

    // 1) Basis weiterbewegen (Geschwindigkeit gilt im gedrehten Basis-System)
    const c = Math.cos(this.base.yaw);
    const s = Math.sin(this.base.yaw);
    this.base.x += (c * vx - s * vy) * dt;
    this.base.y += (s * vx + c * vy) * dt;
    this.base.yaw += omega * dt;

    // 2) Phase weiterzählen
    this.phase = (this.phase + dt / this.params.cycleTime) % 1;

    // 3) Jedes Bein: abheben, fliegen oder landen
    this.cfg.mounts.forEach((_, i) => {
      const leg = this.legs[i];
      const inWindow = this.inSwingWindow(i);
      const justEntered = inWindow && !leg.inWindowBefore;
      leg.inWindowBefore = inWindow;

      if (justEntered && !leg.swinging && !switching) {
        // Im Stand nur dann einen Schritt machen, wenn der Fuß nicht schon richtig steht
        if (!(idle && this.isAtNeutral(i))) {
          leg.swinging = true;
          leg.liftOff = { ...this.feet[i] };
        }
      }

      if (leg.swinging && !inWindow) {
        // Schwingphase vorbei → genau auf dem Ziel aufsetzen
        Object.assign(this.feet[i], this.touchdownTarget(i, 0, stanceTime));
        leg.swinging = false;
      } else if (leg.swinging) {
        const t = this.swingProgress(i); // 0..1
        const remaining = (1 - t) * pattern.swingFraction * this.params.cycleTime;
        const target = this.touchdownTarget(i, remaining, stanceTime);
        const ease = (1 - Math.cos(Math.PI * t)) / 2; // sanft anfahren und abbremsen
        this.feet[i].x = leg.liftOff.x + (target.x - leg.liftOff.x) * ease;
        this.feet[i].y = leg.liftOff.y + (target.y - leg.liftOff.y) * ease;
        this.feet[i].z = this.params.stepHeight * Math.sin(Math.PI * t);
      }
      // Stützphase: nichts tun – der Fuß bleibt, wo er ist.
    });
  }

  // ---------- Hilfsfunktionen ----------

  /** Lokale Phase eines Beins: 0 = Abheben */
  private legPhase(i: number): number {
    const offset = GAITS[this.gait].offsets[this.cfg.mounts[i].id] ?? 0;
    return (((this.phase - offset) % 1) + 1) % 1;
  }

  private inSwingWindow(i: number): boolean {
    return this.legPhase(i) < GAITS[this.gait].swingFraction;
  }

  private swingProgress(i: number): number {
    return this.legPhase(i) / GAITS[this.gait].swingFraction;
  }

  /**
   * Geschwindigkeit sanft an das Ziel heranführen (in RAMP_TIME von 0 auf Vollgas).
   * Verhindert Sprünge der Aufsetzpunkte, wenn sich der Befehl plötzlich ändert.
   */
  private ramp(
    current: { vx: number; vy: number; omega: number },
    wanted: { vx: number; vy: number; omega: number },
    dt: number,
    stanceTime: number,
  ) {
    const { vMax, omegaMax } = this.limits(stanceTime);
    const step = (from: number, to: number, max: number) => {
      const maxDelta = (max / RAMP_TIME) * dt;
      return Math.abs(to - from) <= maxDelta ? to : from + Math.sign(to - from) * maxDelta;
    };
    return {
      vx: step(current.vx, wanted.vx, vMax),
      vy: step(current.vy, wanted.vy, vMax),
      omega: step(current.omega, wanted.omega, omegaMax),
    };
  }

  /** Höchstgeschwindigkeiten, bei denen ein Fuß pro Stützphase genau stepLength wandert */
  private limits(stanceTime: number) {
    const radius = Math.max(...this.neutral.map((p) => Math.hypot(p.x, p.y)));
    return {
      vMax: this.params.stepLength / stanceTime,
      omegaMax: this.params.stepLength / (radius * stanceTime),
    };
  }

  /**
   * Begrenzt den Befehl so, dass kein Fuß in einer Stützphase weiter
   * als stepLength wandern muss (auch beim gleichzeitigen Drehen).
   */
  private commandToVelocity(cmd: MotionCommand, stanceTime: number) {
    const { vMax, omegaMax } = this.limits(stanceTime);

    let vx = clamp1(cmd.forward) * vMax;
    let vy = clamp1(cmd.sideways) * vMax;
    let omega = clamp1(cmd.turn) * omegaMax;

    // Größter Fußweg pro Stützphase über alle Beine
    const worst = Math.max(
      ...this.neutral.map((p) => Math.hypot(vx - omega * p.y, vy + omega * p.x) * stanceTime),
    );
    if (worst > this.params.stepLength) {
      const k = this.params.stepLength / worst;
      vx *= k;
      vy *= k;
      omega *= k;
    }
    const dead = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v);
    return { vx: dead(vx), vy: dead(vy), omega: dead(omega) };
  }

  /**
   * Wo soll der Fuß aufsetzen? So, dass er in der Mitte der folgenden Stützphase
   * genau unter seiner Grundstellung steht. "remaining" = Zeit bis zum Aufsetzen.
   */
  private touchdownTarget(i: number, remaining: number, stanceTime: number): Vec3 {
    const { vx, vy, omega } = this.velocity;
    const n = this.neutral[i];
    // Weg, den der Fuß relativ zum Körper während der Stützphase zurücklegt
    const halfX = ((vx - omega * n.y) * stanceTime) / 2;
    const halfY = ((vy + omega * n.x) * stanceTime) / 2;
    const local = { x: n.x + halfX, y: n.y + halfY };

    // Vorausberechnete Lage der Basis im Moment des Aufsetzens
    const yaw = this.base.yaw + omega * remaining;
    const c0 = Math.cos(this.base.yaw);
    const s0 = Math.sin(this.base.yaw);
    const bx = this.base.x + (c0 * vx - s0 * vy) * remaining;
    const by = this.base.y + (s0 * vx + c0 * vy) * remaining;

    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return { x: bx + c * local.x - s * local.y, y: by + s * local.x + c * local.y, z: 0 };
  }

  /** Fußposition der Grundstellung in Welt-Koordinaten */
  private neutralWorld(i: number): Vec3 {
    const n = this.neutral[i];
    const c = Math.cos(this.base.yaw);
    const s = Math.sin(this.base.yaw);
    return { x: this.base.x + c * n.x - s * n.y, y: this.base.y + s * n.x + c * n.y, z: 0 };
  }

  private isAtNeutral(i: number): boolean {
    const t = this.neutralWorld(i);
    const f = this.feet[i];
    return Math.hypot(f.x - t.x, f.y - t.y) < 0.5 && Math.abs(f.z) < 0.01;
  }

  private allFeetSettled(): boolean {
    return this.legs.every((l, i) => !l.swinging && this.isAtNeutral(i));
  }
}

function clamp1(v: number): number {
  return Math.max(-1, Math.min(1, v));
}