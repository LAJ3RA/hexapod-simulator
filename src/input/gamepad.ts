import type { MotionCommand } from '../kinematics/gait';

const DEADZONE = 0.15; // kleine Ausschläge der Sticks ignorieren

/**
 * Gamepad (z. B. Xbox- oder PlayStation-Controller per USB/Bluetooth):
 *   linker Stick = fahren, rechter Stick (links/rechts) = drehen,
 *   Tasten A / X / Y (Kreuz / Quadrat / Dreieck) = Tripod / Ripple / Wave
 *
 * Der Browser meldet ein Gamepad erst, nachdem eine Taste gedrückt wurde.
 */
export class GamepadInput {
  /** Wird aufgerufen, wenn eine Taste neu gedrückt wird (Index nach "Standard Gamepad") */
  onButton: (index: number) => void = () => {};
  connected = false;
  private lastButtons: boolean[] = [];

  read(): MotionCommand {
    const pad = navigator.getGamepads?.().find((p) => p !== null) ?? null;
    this.connected = pad !== null;
    if (!pad) return { forward: 0, sideways: 0, turn: 0 };

    // Neu gedrückte Tasten erkennen (Flanke wie bei einem Taster am ESP32)
    pad.buttons.forEach((b, i) => {
      if (b.pressed && !this.lastButtons[i]) this.onButton(i);
      this.lastButtons[i] = b.pressed;
    });

    const axis = (i: number) => {
      const v = pad.axes[i] ?? 0;
      if (Math.abs(v) < DEADZONE) return 0;
      // Totzone herausrechnen, damit der Wert trotzdem sanft bei 0 beginnt
      return (Math.sign(v) * (Math.abs(v) - DEADZONE)) / (1 - DEADZONE);
    };
    // Sticks: nach oben = negativ, nach rechts = positiv
    return { forward: -axis(1), sideways: -axis(0), turn: -axis(2) };
  }
}