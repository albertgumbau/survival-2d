import { EAT } from '../../config';
import { mix, smooth01, wrap } from '../../util/math';
import { L_LO_ARM, L_UP_ARM, ik, type Vec } from './skeleton';

// Comerse lo que lleva en la mano: se la lleva a la boca, le pega unos cuantos bocados (la cabeza va a por él, muerde y tira) y, cuando no queda
// nada, la baja masticando. Si le dan o hace otra cosa, lo deja; lo mordido, mordido está.

/** Dónde tiene la boca, desde el centro de la cabeza, y dónde queda la mano delante de ella (px, hacia donde mira) */
const MOUTH = { x: 5, y: 5 }, HOLD = { x: 4, y: -1 };

export class Eat {
  /** Lo que lleva la mano arriba (0..1) */
  near = 0;
  /** Lo que la cabeza va a por el bocado (0..1), y lo que tira hacia atrás al arrancarlo */
  gnaw = 0; tug = 0;
  /** Se lo ha comido entero: la mano ya va vacía */
  gone = false;
  private live = false; private t = 0; private next = 0; private down = false;
  private news = 0;

  get on() { return this.live; }
  /** Lo que mueve la mandíbula, masticando (-1..1) */
  get chew() { return this.live && this.t > EAT.first ? Math.sin(this.t * EAT.chew * 6.283) * this.near * (1 - Math.max(this.gnaw, this.tug)) : 0; }

  /** bitten = los bocados que ya le faltan */
  start(bitten: number) { if (this.live) return; this.live = true; this.gone = this.down = false; this.t = 0; this.next = bitten; this.count = this.news = 0; }
  quit() { if (this.live) this.down = true; }
  stop() { this.live = this.gone = this.down = false; this.near = this.gnaw = this.tug = this.news = 0; }
  /** Acaba de dar un bocado: cuántos lleva ya (0 = no; una sola vez) */
  take() { const n = this.news; this.news = 0; return n; }

  advance(dt: number) {
    if (!this.live) return;
    this.t += dt;
    this.near = Math.max(0, Math.min(1, this.near + (this.down ? -dt / EAT.lower : dt / EAT.raise)));
    if (this.down) { this.gnaw *= Math.exp(-dt / 0.05); this.tug *= Math.exp(-dt / 0.08); if (this.near === 0) this.stop(); return; }
    // Cada bocado: la cabeza baja a por él, y en cuanto muerde se echa atrás
    const u = (this.t - EAT.first) / EAT.every, k = Math.floor(u + 0.5), at = (u - k) * EAT.every;      // (s respecto al bocado más cercano)
    this.gnaw = k < 0 ? 0 : at < 0 ? smooth01(1 + at / 0.11) : 1 - smooth01(at / 0.09);
    this.tug = k < 0 || at < 0 ? 0 : smooth01(at / 0.05) * (1 - smooth01((at - 0.05) / 0.07));
    const n = Math.floor(u) + 1;
    if (n > this.count) { this.count = n; this.news = ++this.next; if (this.next >= EAT.bites) this.gone = this.down = true; }
  }
  private count = 0;

  /** El brazo que lo sujeta. A = su hombro; head, turn = la cabeza y lo girada que va; up, lo = cómo iría sin comer (ángulos del mundo) */
  arm(A: Vec, head: Vec, turn: number, up: number, lo: number, top: number): [number, number] {
    const w = smooth01(this.near), c = Math.cos(turn), s = Math.sin(turn), x = (MOUTH.x + HOLD.x + 1.5 * this.tug) * top, y = MOUTH.y + HOLD.y + 1.5 * this.tug;
    const k = ik(A.x, A.y, head.x + c * x - s * y, head.y + s * x + c * y, L_UP_ARM, L_LO_ARM, top);
    const U = Math.atan2(k.kx - A.x, k.ky - A.y) * top, L = Math.atan2(k.ex - k.kx, k.ey - k.ky) * top;
    // (el codo siempre por delante: de colgando a la boca no da la vuelta por detrás)
    const u0 = up * top, e0 = Math.PI / 2 + wrap((lo - up) * top - Math.PI / 2), e = Math.PI / 2 + wrap(L - U - Math.PI / 2), u = u0 + wrap(U - u0) * w;
    return [u * top, (u + mix(e0, e, w)) * top];
  }
}
