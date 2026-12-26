import { Spring } from '../../core/spring';
import { rnd } from '../../util/random';

// Las corrientes: como si le dieran calambrazos. Un tirón seco nace casi siempre en mitad de la espalda y salta de una parte a la siguiente
// (cuello, mandíbula, hombro, codo, muñeca, cadera, rodilla), cada una un poco después. Cada parte se clava torcida un instante, a veces
// da otro chasquido hacia el lado contrario, y se suelta. De vez en cuando viene una descarga: muchas seguidas y el cuerpo entero temblando.

const PARTS = ['back', 'neck', 'jaw', 'sh0', 'el0', 'wr0', 'sh1', 'el1', 'wr1', 'hip', 'knee'] as const;
export type Part = typeof PARTS[number];
const NEXT: Record<Part, Part[]> = {
  back: ['neck', 'sh0', 'sh1', 'hip'], neck: ['jaw', 'back'], jaw: ['neck'], hip: ['knee', 'back'], knee: ['hip'],
  sh0: ['el0', 'back'], el0: ['wr0', 'sh0'], wr0: ['el0'], sh1: ['el1', 'back'], el1: ['wr1', 'sh1'], wr1: ['el1'],
};
/** Hasta dónde se clava cada parte en un tirón (rad; cadera y rodilla, px). Espalda, cadera y rodillas llevan el cuerpo entero detrás: solo un píxel.
 *  Y lo que tiembla: lo justo para que la punta se mueva un píxel */
const SIZE: Record<Part, number> = { back: 0.05, neck: 0.12, jaw: 0.25, sh0: 0.17, el0: 0.26, wr0: 0.55, sh1: 0.17, el1: 0.26, wr1: 0.55, hip: 0.9, knee: 0.9 };
const SHAKE: Record<Part, number> = { back: 0.007, neck: 0.02, jaw: 0.04, sh0: 0.012, el0: 0.024, wr0: 0.05, sh1: 0.012, el1: 0.024, wr1: 0.05, hip: 0.22, knee: 0.25 };
const SNAP = 0.045, LOOSE = 0.13;              // s: lo seco que es el tirón, y lo que tarda en soltarse

interface Nerve { s: Spring; to: number; hold: number; again: boolean; tone: number }

export class Nerves {
  /** Lo que se aparta ahora cada parte */
  readonly at = Object.fromEntries(PARTS.map((p) => [p, 0])) as Record<Part, number>;
  /** Lo fuerte de la descarga que le está dando (0..1) */
  shock = 0;
  private n = Object.fromEntries(PARTS.map((p) => [p, { s: new Spring(), to: 0, hold: 0, again: false, tone: 0 }])) as Record<Part, Nerve>;
  private queue: { p: Part; t: number; k: number }[] = [];
  private wait = rnd(0, 1);
  private rest = rnd(1, 3);               // s hasta la próxima descarga
  private left = 0;                       // s que le quedan a la de ahora
  private t = rnd(0, 100);

  /** rate = corrientes por segundo, de media; storm = descargas por segundo */
  update(dt: number, rate: number, storm: number) {
    this.t += dt;
    if (this.left > 0) this.left -= dt;
    else if ((this.rest -= dt * storm) <= 0) { this.left = rnd(0.35, 0.95); this.rest = rnd(0.4, 1.8); this.wait = 0; }
    this.shock += ((this.left > 0 ? 1 : 0) - this.shock) * (1 - Math.exp(-dt / (this.left > 0 ? 0.03 : 0.12)));
    if ((this.wait -= dt) <= 0) {
      this.run(Math.random() < 0.55 ? 'back' : PARTS[Math.random() * PARTS.length | 0], rnd(0.45, 1));
      this.wait = this.left > 0 ? rnd(0.14, 0.3) : Math.random() < 0.15 ? rnd(0.2, 0.4) : -Math.log(1 - Math.random() * 0.95) / Math.max(rate, 0.01);
    }
    for (const q of this.queue) if ((q.t -= dt) <= 0) {
      const n = this.n[q.p];
      n.to = SIZE[q.p] * q.k * (Math.random() < 0.5 ? -1 : 1); n.hold = rnd(0.1, 0.24); n.again = Math.random() < 0.25; n.tone = 1;
    }
    this.queue = this.queue.filter((q) => q.t > 0);
    PARTS.forEach((p, i) => {
      const n = this.n[p], { t } = this;
      if (n.to && (n.hold -= dt) <= 0) {
        if (n.again) { n.to *= -rnd(0.4, 0.7); n.hold = rnd(0.1, 0.18); n.again = false; } else n.to = 0;
      }
      n.s.step(dt, n.to, n.to ? SNAP : LOOSE);
      // Tras el tirón la parte se queda temblando un rato; y en reposo nunca para del todo, a rachas
      n.tone *= Math.exp(-dt / 0.35);
      const idle = 0.4 * Math.max(0, Math.sin(t * 0.9 + i * 1.7) * Math.sin(t * 0.37 + i * 2.9)) + 0.25;
      this.at[p] = n.s.value + SHAKE[p] * Math.min(1.3, idle + n.tone * 0.6 + this.shock * 0.7) * (Math.sin(t * 71 + i * 2.1) + Math.sin(t * 53 + i * 4.3)) * 0.6;
    });
  }

  /** Una descarga ahora mismo, de tantos segundos */
  zap(s: number) { this.left = Math.max(this.left, s); this.wait = 0; }

  /** Lanza una corriente: de ahí a las partes de al lado, perdiendo fuerza y a veces cortándose */
  private run(from: Part, k: number) {
    const seen = new Set<Part>([from]), go = (p: Part, t: number, k: number) => {
      this.queue.push({ p, t, k });
      for (const n of NEXT[p]) if (!seen.has(n) && Math.random() < 0.65) { seen.add(n); go(n, t + rnd(0.03, 0.08), k * rnd(0.7, 1)); }
    };
    go(from, 1e-4, k);
  }
}
