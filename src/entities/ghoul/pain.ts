import { Spring } from '../../core/spring';
import { Nerves } from './nerves';
import { rnd } from '../../util/random';
import { clamp, mix, smooth01 } from '../../util/math';

// Lo que le duele, por encima de lo que esté haciendo. Sale de cómo se mueve un cuerpo que sufre: respira mal; se tuerce despacio y se
// queda torcido (distonía); se protege lo que le duele con una mano; y le dan espasmos que suben, lo agarrotan (los brazos hacia dentro,
// nunca abiertos) y lo sueltan poco a poco (tétanos). Todo va con curvas suaves: nada salta de una postura a otra.

type Where = 'belly' | 'back' | 'neck' | 'side' | 'leg';
/** Cada cuánto le da un espasmo (s, de media) y dónde; effort = lo que jadea (0..1); nerve y storm = corrientes y descargas por segundo (nerves.ts) */
export interface Ache { gap: number; kit: Partial<Record<Where, number>>; effort: number; nerve: number; storm: number }

/** Lo que hace cada espasmo en su punto más alto. grip = cuánto lo para; arms = a dónde se le van las manos (w = cuánto) */
interface Cramp { up: number; hold: [number, number]; down: number; grip: number; hunch: number; hip: number; sink: number; head: number; jaw: number; shake: number; arms: [number, number, number, number][] }
const CRAMPS: Record<Where, Cramp> = {
  // Se dobla sobre la tripa, con las dos manos en ella
  belly: { up: 0.28, hold: [0.35, 0.9], down: 0.65, grip: 0.9, hunch: 0.42, hip: -4, sink: 4, head: 0.18, jaw: 0.3, shake: 0.012, arms: [[8, 12, 0.95, 1.3], [6, 14, 0.95, 1.2]] },
  // La espalda se tensa y tira de la cabeza hacia atrás; los brazos, encogidos contra el pecho
  back: { up: 0.4, hold: [0.3, 0.8], down: 0.8, grip: 0.8, hunch: -0.3, hip: 3, sink: 0, head: -0.3, jaw: 0.45, shake: 0.014, arms: [[8, 5, 0.9, 1.7], [6, 7, 0.9, 1.7]] },
  // El cuello se le va a un lado, despacio, y se lo sujeta
  neck: { up: 0.7, hold: [0.8, 2.2], down: 1, grip: 0.1, hunch: 0.08, hip: 0, sink: 0, head: 0.32, jaw: 0.1, shake: 0.008, arms: [[6, -6, 0.85, 1.4], [0, 0, 0, 0]] },
  side: { up: 0.35, hold: [0.6, 1.5], down: 0.7, grip: 0.35, hunch: 0.2, hip: -3, sink: 2, head: 0.1, jaw: 0.2, shake: 0.012, arms: [[0, 0, 0, 0], [4, 9, 0.95, 1.3]] },
  // Le falla una pierna
  leg: { up: 0.16, hold: [0.1, 0.3], down: 0.6, grip: 0.65, hunch: 0.22, hip: 3, sink: 7, head: -0.1, jaw: 0.2, shake: 0.01, arms: [[13, 14, 0.5, 0.5], [4, 19, 0.7, 0.6]] },
};

export class Pain {
  ache: Ache = { gap: 3, kit: {}, effort: 0.2, nerve: 1, storm: 0.3 };
  readonly nerves = new Nerves();
  /** Lo que suma a la postura (hacia donde mira) */
  hunch = 0; hip = 0; sink = 0; head = 0; jaw = 0; shake = 0;
  /** Lo agarrotado que está: lo frena (0..1) */
  grip = 0;
  /** Lo callado que está todo esto (0..1): ni temblor, ni espasmos, ni respiración (dread.ts) */
  hush = 0;
  private now: { c: Cramp; t: number; hold: number; k: number; sign: number } | null = null;
  private wait = rnd(0.8, 3);
  private effort = new Spring(0.2);
  private breath = rnd(0, 1);
  private t = rnd(0, 100);
  private env = 0;
  /** Cada uno está torcido a su manera, siempre igual: el cuello, la espalda */
  private readonly wry = rnd(0.06, 0.22) * (Math.random() < 0.7 ? 1 : -1);
  private readonly bent = rnd(0, 0.12);

  update(dt: number) {
    const { ache, now } = this, n = Math.sin;
    this.t += dt;
    const t = this.t;
    this.effort.step(dt, ache.effort, 0.6);
    const E = this.effort.value;
    if (now) { if ((now.t += dt) > now.c.up + now.hold + now.c.down) this.now = null; }
    else if (this.hush < 0.3 && (this.wait -= dt) <= 0) this.start();
    // Sube, se queda y suelta
    const c = now?.c, e = this.env = now ? smooth01(now.t / now.c.up) * (1 - smooth01((now.t - now.c.up - now.hold) / now.c.down)) * now.k * (1 - this.hush) : 0;
    // Respira: coge aire de un tirón y lo suelta despacio y a trompicones. Agarrotado, casi no puede
    this.breath = (this.breath + dt * mix(0.32, 1.35, E) * (1 - 0.75 * e)) % 1;
    const b = this.breath, air = b < 0.3 ? smooth01(b / 0.3) : 1 - smooth01((b - 0.3) / 0.7) + 0.09 * n(b * 40) * n((b - 0.3) * 4.4), deep = mix(0.045, 0.075, E);
    this.nerves.update(dt, ache.nerve, ache.storm);
    const Z = this.nerves.at, q = 1 - this.hush;
    for (const p in Z) Z[p as keyof typeof Z] *= q;
    // Y nunca está quieto del todo: se retuerce muy despacio
    const slow = n(t * 0.71) * n(t * 0.37 + 1), slow2 = n(t * 0.93 + 2) * n(t * 0.41);
    this.hunch = this.bent * q + (0.12 * slow - deep * (air - 0.4)) * q + Z.back + (c ? c.hunch * e : 0);
    this.head = this.wry + (0.14 * slow2 - deep * 1.1 * air) * q + (c && now ? c.head * e * now.sign : 0);
    // (la cadera va hacia donde no va la espalda: se tuerce en ese, como una culebra)
    this.hip = (1.2 * slow2 - 2.2 * slow) * q + Z.hip + (c ? c.hip * e : 0);
    this.sink = Math.abs(Z.knee) + (c ? c.sink * e : 0);
    this.jaw = (0.1 + 0.16 * E * (1 - air) + 0.05 * slow) * q + Z.jaw + (c ? c.jaw * e : 0);
    this.shake = c ? c.shake * e : 0;
    this.grip = c ? c.grip * e : 0;
  }

  /** La mano i (x, y, w, muñeca) con lo que le tire el espasmo */
  hand(i: number, a: number[], busy = 0) {
    const { now, env } = this, h = now?.c.arms[i], d = Math.sin(this.t * 0.83 + i * 2) * Math.sin(this.t * 0.47 + i) * (1 - this.hush), k = h ? h[2] * env * (1 - busy) : 0;      // (pegando, no se le agarrotan)
    // Las manos se le retuercen despacio, cada una por su lado
    const turn = 0.55 * Math.sin(this.t * 1.13 + i * 2.6) * Math.sin(this.t * 0.61 + i) * (1 - this.hush);
    if (!h || k <= 0) return [a[0] + 2.4 * d, a[1] + 2.4 * d, a[2], a[3] + turn];
    return [mix(a[0], h[0], k) + 2.4 * d, mix(a[1], h[1], k) + 2.4 * d, mix(a[2], 1, k), mix(a[3], h[3], k) + turn];
  }

  private start() {
    const kit = Object.entries(this.ache.kit) as [Where, number][];
    let r = Math.random() * kit.reduce((a, [, w]) => a + w, 0);
    const where = kit.find(([, w]) => (r -= w) < 0)?.[0];
    this.wait = this.ache.gap * clamp(-Math.log(1 - Math.random()), 0.25, 2.5);
    if (!where) return;
    const c = CRAMPS[where];
    this.now = { c, t: 0, hold: rnd(...c.hold), k: rnd(0.65, 1), sign: where === 'neck' && Math.random() < 0.35 ? -1 : 1 };
  }
}
