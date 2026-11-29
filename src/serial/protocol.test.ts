import { describe, expect, it } from 'vitest';
import { checksum, encodeAngles, encodeEnable, encodePing, LineSplitter, parseLine, toDeci } from './protocol';

describe('Prüfsumme', () => {
  it('XOR aller Zeichen als Hex', () => {
    // 'P' = 0x50
    expect(checksum('P')).toBe('50');
    // 'E' ^ ' ' ^ '1' = 0x45 ^ 0x20 ^ 0x31 = 0x54
    expect(checksum('E 1')).toBe('54');
  });
});

describe('Senden', () => {
  it('Ping und Servos ein/aus', () => {
    expect(encodePing()).toBe('P*50\n');
    expect(encodeEnable(true)).toBe('E 1*54\n');
    expect(encodeEnable(false)).toBe('E 0*55\n');
  });

  it('Winkel werden in Zehntelgrad gerundet', () => {
    expect(toDeci(24.53)).toBe(245);
    expect(toDeci(-109.06)).toBe(-1091);
  });

  it('Winkel-Nachricht: 18 Werte, Prüfsumme stimmt', () => {
    const angles = Array.from({ length: 18 }, (_, i) => (i % 3 === 2 ? -109.1 : i % 3 === 1 ? 24.5 : 0));
    const line = encodeAngles(7, angles);
    expect(line.endsWith('\n')).toBe(true);
    const [body, cs] = line.trim().split('*');
    expect(body.split(' ')).toHaveLength(2 + 18);
    expect(body.startsWith('A 7 0 245 -1091 0 245 -1091')).toBe(true);
    expect(cs).toBe(checksum(body));
  });

  it('Sequenznummer läuft bei 65536 über', () => {
    expect(encodeAngles(65537, new Array(18).fill(0)).startsWith('A 1 ')).toBe(true);
  });

  it('falsche Anzahl Winkel wird abgelehnt', () => {
    expect(() => encodeAngles(0, [1, 2, 3])).toThrow();
  });
});

describe('Empfangen', () => {
  it('PONG mit Prüfsumme', () => {
    const body = 'PONG 1 hexapod-link 0.1';
    expect(parseLine(`${body}*${checksum(body)}`)).toEqual({ type: 'pong', version: 1, firmware: 'hexapod-link 0.1' });
  });

  it('Status ohne Prüfsumme', () => {
    expect(parseLine('S 42 1 0 1000 3\r')).toEqual({
      type: 'status',
      lastSeq: 42,
      enabled: true,
      timeout: false,
      framesOk: 1000,
      framesBad: 3,
    });
  });

  it('falsche Prüfsumme → null', () => {
    expect(parseLine('S 42 1 0 1000 3*00')).toBeNull();
  });

  it('Zeilen werden auch aus zerstückelten Daten korrekt zusammengesetzt', () => {
    const s = new LineSplitter();
    expect(s.push('PON')).toEqual([]);
    expect(s.push('G 1 x\nS 1 0 ')).toEqual(['PONG 1 x']);
    expect(s.push('0 5 0\r\n')).toEqual(['S 1 0 0 5 0']);
  });
});
