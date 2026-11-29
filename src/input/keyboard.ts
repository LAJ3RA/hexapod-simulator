import type { MotionCommand } from '../kinematics/gait';

/**
 * Tastatur:  W/S oder ↑/↓ = vor/zurück,  A/D = seitwärts,  Q/E oder ←/→ = drehen,
 *            1/2/3 = Gangart (über onKey abfragbar)
 */
export class KeyboardInput {
  private readonly pressed = new Set<string>();
  /** Wird bei jedem Tastendruck aufgerufen (für Einmal-Aktionen wie Gangwechsel) */
  onKey: (code: string) => void = () => {};

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      if (!this.pressed.has(e.code)) this.onKey(e.code);
      this.pressed.add(e.code);
      if (e.code.startsWith('Arrow')) e.preventDefault(); // Seite nicht scrollen
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.code));
    // Fenster verliert den Fokus → alle Tasten als losgelassen werten
    window.addEventListener('blur', () => this.pressed.clear());
  }

  read(): MotionCommand {
    const k = (...codes: string[]) => (codes.some((c) => this.pressed.has(c)) ? 1 : 0);
    return {
      forward: k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'),
      sideways: k('KeyA') - k('KeyD'),
      turn: k('KeyQ', 'ArrowLeft') - k('KeyE', 'ArrowRight'),
    };
  }
}

/** Tippt der Nutzer gerade in ein Eingabefeld (z. B. im Bedienpanel)? */
function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');
}