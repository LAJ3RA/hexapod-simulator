/**
 * Bildschirm-Joystick für Handy/Tablet (funktioniert auch mit der Maus).
 * Liefert x und y im Bereich −1..1 (x: rechts positiv, y: oben positiv).
 */
export class VirtualJoystick {
  x = 0;
  y = 0;
  private readonly base: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private pointerId: number | null = null;

  constructor(parent: HTMLElement, side: 'left' | 'right', label: string, horizontalOnly = false) {
    this.base = document.createElement('div');
    this.base.className = `joystick joystick-${side}`;
    this.knob = document.createElement('div');
    this.knob.className = 'joystick-knob';
    const caption = document.createElement('span');
    caption.className = 'joystick-label';
    caption.textContent = label;
    this.base.append(this.knob, caption);
    parent.appendChild(this.base);

    this.base.addEventListener('pointerdown', (e) => {
      this.pointerId = e.pointerId;
      this.base.setPointerCapture(e.pointerId); // Finger darf den Kreis verlassen
      this.move(e, horizontalOnly);
    });
    this.base.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.pointerId) this.move(e, horizontalOnly);
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.pointerId) return;
      this.pointerId = null;
      this.x = 0;
      this.y = 0;
      this.knob.style.transform = '';
    };
    this.base.addEventListener('pointerup', release);
    this.base.addEventListener('pointercancel', release);
  }

  private move(e: PointerEvent, horizontalOnly: boolean): void {
    const rect = this.base.getBoundingClientRect();
    const radius = rect.width / 2;
    let dx = e.clientX - (rect.left + radius);
    let dy = e.clientY - (rect.top + radius);
    if (horizontalOnly) dy = 0;
    // auf den Kreis begrenzen
    const dist = Math.hypot(dx, dy);
    if (dist > radius) {
      dx = (dx / dist) * radius;
      dy = (dy / dist) * radius;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.x = dx / radius;
    this.y = -dy / radius; // Bildschirm-y zeigt nach unten
  }
}