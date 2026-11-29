/// <reference types="w3c-web-serial" />
/**
 * Verbindung zum echten Roboter über USB (WebSerial).
 * Funktioniert nur in Chrome/Edge und nur über https:// oder localhost.
 */
import { encodeAngles, encodeEnable, encodePing, LineSplitter, parseLine, type RobotMessage } from './protocol';

export type LinkState = 'nicht unterstützt' | 'getrennt' | 'verbinde …' | 'verbunden';

export class RobotLink {
  state: LinkState = 'serial' in navigator ? 'getrennt' : 'nicht unterstützt';
  /** Wird für jede gültige Nachricht vom Roboter aufgerufen */
  onMessage: (msg: RobotMessage) => void = () => {};
  /** Zeilen mit falscher Prüfsumme */
  badLines = 0;

  private port: SerialPort | null = null;
  private writer: WritableStreamDefaultWriter<string> | null = null;
  private reader: ReadableStreamDefaultReader<string> | null = null;
  private seq = 0;
  private closing = false;

  get isConnected(): boolean {
    return this.state === 'verbunden';
  }

  /** Öffnet den Auswahldialog des Browsers und verbindet sich mit dem gewählten Port. */
  async connect(baudRate = 115200): Promise<void> {
    if (this.state === 'nicht unterstützt') throw new Error('WebSerial wird von diesem Browser nicht unterstützt');
    this.state = 'verbinde …';
    try {
      this.port = await navigator.serial.requestPort();
      await this.port.open({ baudRate });

      // Text-Streams: der Browser wandelt Bytes ↔ Text (UTF-8) automatisch um
      const encoder = new TextEncoderStream();
      encoder.readable.pipeTo(this.port.writable!).catch(() => {});
      this.writer = encoder.writable.getWriter();

      const decoder = new TextDecoderStream();
      this.port.readable!.pipeTo(decoder.writable as WritableStream<Uint8Array>).catch(() => {});
      this.reader = decoder.readable.getReader();

      this.state = 'verbunden';
      void this.readLoop();
      await this.send(encodePing());
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  async disconnect(): Promise<void> {
    if (this.closing) return; // läuft schon (z. B. gleichzeitig aus der Leseschleife)
    this.closing = true;
    try {
      if (this.writer) await this.send(encodeEnable(false)); // Servos sicherheitshalber aus
      await this.reader?.cancel();
      await this.writer?.close();
      await this.port?.close();
    } catch {
      // Port war evtl. schon weg (Kabel gezogen) – egal
    }
    this.reader = null;
    this.writer = null;
    this.port = null;
    if (this.state !== 'nicht unterstützt') this.state = 'getrennt';
    this.closing = false;
  }

  async setEnabled(on: boolean): Promise<void> {
    await this.send(encodeEnable(on));
  }

  /** 18 Gelenkwinkel in Grad senden (Bein 1..6, je Coxa/Femur/Tibia) */
  async sendAngles(anglesDeg: number[]): Promise<void> {
    this.seq = (this.seq + 1) & 0xffff;
    await this.send(encodeAngles(this.seq, anglesDeg));
  }

  private async send(line: string): Promise<void> {
    if (!this.writer) return;
    await this.writer.write(line);
  }

  private async readLoop(): Promise<void> {
    const splitter = new LineSplitter();
    try {
      while (this.reader) {
        const { value, done } = await this.reader.read();
        if (done) break;
        for (const line of splitter.push(value)) {
          const msg = parseLine(line);
          if (msg) this.onMessage(msg);
          else this.badLines++;
        }
      }
    } catch {
      // Lesefehler, z. B. USB-Kabel gezogen
    }
    await this.disconnect();
  }
}
