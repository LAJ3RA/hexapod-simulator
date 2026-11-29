/**
 * Hexapod-Link-Protokoll (Version 1) – siehe docs/PROTOCOL.md
 *
 * Zeilenbasierter Text, jede Nachricht endet mit '\n'.
 * Optional am Ende: '*' + Prüfsumme (XOR aller Zeichen davor, 2 Hex-Ziffern),
 * wie bei NMEA-Sätzen von GPS-Modulen. Der Simulator sendet sie immer mit;
 * von Hand im Seriellen Monitor getippte Befehle dürfen sie weglassen.
 */

export const PROTOCOL_VERSION = 1;

/** XOR über alle Zeichen, als zweistellige Hex-Zahl (Großbuchstaben) */
export function checksum(body: string): string {
  let x = 0;
  for (let i = 0; i < body.length; i++) x ^= body.charCodeAt(i) & 0xff;
  return x.toString(16).toUpperCase().padStart(2, '0');
}

/** Hängt Prüfsumme und Zeilenende an */
export function frame(body: string): string {
  return `${body}*${checksum(body)}\n`;
}

/** Winkel in Grad → ganzzahlige Zehntelgrad (z. B. 24.53° → 245) */
export function toDeci(deg: number): number {
  return Math.round(deg * 10);
}

/**
 * Winkel-Nachricht: "A <seq> <18 Werte>"
 * Reihenfolge: Bein 1..6, je Coxa, Femur, Tibia, in Zehntelgrad.
 */
export function encodeAngles(seq: number, anglesDeg: number[]): string {
  if (anglesDeg.length !== 18) throw new Error(`18 Winkel erwartet, ${anglesDeg.length} erhalten`);
  return frame(`A ${seq & 0xffff} ${anglesDeg.map(toDeci).join(' ')}`);
}

export const encodePing = () => frame('P');
export const encodeEnable = (on: boolean) => frame(`E ${on ? 1 : 0}`);

/** Nachrichten vom Roboter */
export type RobotMessage =
  | { type: 'pong'; version: number; firmware: string }
  | {
      type: 'status';
      lastSeq: number;
      enabled: boolean;
      timeout: boolean;
      framesOk: number;
      framesBad: number;
    }
  | { type: 'error'; text: string }
  | { type: 'unknown'; line: string };

/** Eine empfangene Zeile auswerten. Liefert null bei falscher Prüfsumme. */
export function parseLine(raw: string): RobotMessage | null {
  let line = raw.trim();
  const star = line.lastIndexOf('*');
  if (star >= 0) {
    const body = line.slice(0, star);
    if (checksum(body) !== line.slice(star + 1).toUpperCase()) return null;
    line = body;
  }
  const parts = line.split(/\s+/);
  switch (parts[0]) {
    case 'PONG':
      return { type: 'pong', version: Number(parts[1]), firmware: parts.slice(2).join(' ') };
    case 'S':
      return {
        type: 'status',
        lastSeq: Number(parts[1]),
        enabled: parts[2] === '1',
        timeout: parts[3] === '1',
        framesOk: Number(parts[4]),
        framesBad: Number(parts[5]),
      };
    case 'ERR':
      return { type: 'error', text: parts.slice(1).join(' ') };
    default:
      return { type: 'unknown', line };
  }
}

/** Zerlegt einen Strom von Textstücken in vollständige Zeilen. */
export class LineSplitter {
  private buffer = '';

  push(chunk: string): string[] {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? ''; // letztes Stück ist (noch) unvollständig
    return lines.filter((l) => l.length > 0);
  }
}
