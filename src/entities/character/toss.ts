import { Spring } from '../../core/spring';
import { GRAVITY, TOSS } from '../../config';
import { clamp, mix, smooth01, wrap } from '../../util/math';
import type { Ground } from './ground';
import { L_LO_ARM, L_UP_ARM, type Vec } from './skeleton';

// Lanzar lo que lleva en la mano, como quien tira una piedra o una pelota. Mientras se apunta: el codo atrás a la altura del hombro y la mano
// arriba, junto a la cabeza; el otro brazo por delante, con el codo alto; las piernas abiertas y el peso en la de atrás. Al soltar va por orden, de abajo arriba: cadera y tronco, luego el codo por encima del hombro con la mano todavía atrás, y al final el
// antebrazo, como un látigo. El brazo sigue hasta abajo y vuelve.
// Los ángulos, como en arms.ts: 0 = colgando, positivo = hacia delante. Por detrás y por arriba son negativos: -π/2 atrás, -π arriba.

/** Con qué velocidad hay que lanzarlo para que caiga ahí (dx, dy desde la mano). Si no llega, lo más lejos que pueda hacia ese lado */
export function lob(dx: number, dy: number, speed: number): Vec {
  const x = Math.max(Math.abs(dx), 1), h = -dy, v2 = speed * speed, d = v2 * v2 - GRAVITY * (GRAVITY * x * x + 2 * h * v2);
  const a = d >= 0 ? Math.atan((v2 - Math.sqrt(d)) / (GRAVITY * x)) : Math.PI / 4 + Math.atan2(h, x) / 2;
  return { x: Math.cos(a) * speed * (dx < 0 ? -1 : 1), y: -Math.sin(a) * speed };
}

export class Toss {
  /** Lo echado atrás que está (0..1), y lo lanzado hacia delante */
  back = 0; drive = 0;
  /** Hacia qué lado */
  side = 1;
  /** Hacia dónde apunta, sobre la horizontal (rad, + = arriba) */
  rise = 0;
  /** Ya ha salido de la mano */
  gone = false;
  private flung = false;
  private want = false; private held = false;
  private live = false; private init = false;
  private aimT = 0; private t = -1;                 // s apuntando, y desde que se lanza (-1 = aún no)
  private fade = 1;                                  // dejándolo sin lanzar
  private pull = new Spring(); private up = new Spring(); private lo = new Spring(); private tuck = new Spring(); private tilt = new Spring();
  private from = { up: 0, lo: 0 };

  get on() { return this.live; }
  /** Con las piernas abiertas (0 o 1) */
  get stance() { return this.live && this.fade === 1 && this.t < 0.4 ? 1 : 0; }
  /** Apuntando, ya en su sitio */
  get set() { return this.live && this.t < 0 && this.aimT > 0.5; }

  aim() { this.want = this.held = true; }
  release() { this.held = false; }
  /** Lo deja: el brazo baja, y no lanza nada */
  quit() { this.want = false; if (this.live && !this.gone && this.fade === 1) this.fade = 0.999; }
  stop() { this.want = this.live = this.flung = this.gone = false; this.back = this.drive = 0; }
  /** Justo ahora sale de la mano (una sola vez) */
  take() { const f = this.flung; this.flung = false; return f; }

  advance(dt: number, free: boolean, face: number) {
    if (this.want && !this.live && free) {
      this.live = true; this.want = this.init = this.gone = false; this.t = -1; this.aimT = 0; this.fade = 1;
      this.side = face; this.pull.set(0); this.tuck.set(0); this.tilt.set(this.rise);
    }
    if (!this.live) return;
    this.tilt.step(dt, this.rise, 0.035);
    if (this.fade < 1) {
      this.fade -= dt / 0.22; this.back = this.pull.value * smooth01(this.fade); this.drive = 0;
      if (this.fade <= 0) this.stop();
      return;
    }
    if (this.t < 0) {
      this.aimT += dt; this.pull.step(dt, 1, 0.075); this.back = this.pull.value;
      if (this.held || this.aimT < TOSS.wind) return;
      this.t = 0; this.from = { up: this.up.value, lo: this.lo.value };
    }
    this.t += dt;
    const { t } = this;
    this.back = this.pull.value * (1 - smooth01(t / 0.1));
    this.drive = smooth01(t / 0.13) * (1 - smooth01((t - 0.27) / (TOSS.time - 0.27)));
    if (t >= TOSS.release && !this.gone) { this.gone = this.flung = true; }
    if (t >= TOSS.time) this.stop();
  }

  /** El brazo que lanza. A = su hombro; up, lo = cómo iría sin lanzar; roll = lo girado que va el cuerpo entero. Todo en ángulos del mundo */
  arm(dt: number, ground: Ground, A: Vec, up: number, lo: number, top: number, roll: number): [number, number] {
    const u0 = up * top, e0 = Math.PI / 2 + wrap((lo - up) * top - Math.PI / 2), turn = roll * top;
    if (!this.init) { this.init = true; this.up.set(u0); this.lo.set(u0 + e0); }
    const aim = Math.PI / 2 + clamp(this.tilt.value, -1.2, 1.2) + turn;
    let U: number, L: number;
    if (this.t < 0) {
      // Codo atrás y antebrazo hacia arriba; cuanto más alto apunta, más baja el codo. Si detrás hay roca, lo pega al cuerpo hasta que quepa
      const far = -1.42 + 0.45 * clamp(this.tilt.value, -1, 1) + turn, at = (k: number) => [mix(far, -0.35, k), -3.05 + turn - 0.2 * k];
      const inRock = (k: number) => { const [a, b] = at(k), ex = A.x + Math.sin(a) * top * L_UP_ARM, ey = A.y + Math.cos(a) * L_UP_ARM; return ground.solid(ex + top * -2, ey) || [0.4, 0.8, 1.2].some((d) => ground.solid(ex + Math.sin(b) * top * L_LO_ARM * d, ey + Math.cos(b) * L_LO_ARM * d)); };
      let k = 0;
      while (k < 1 && inRock(k)) k += 0.125;
      this.tuck.step(dt, k, 0.05);
      const [a, b] = at(this.tuck.value);
      this.up.step(dt, a, 0.07); this.lo.step(dt, b, 0.085);      // (la mano llega un poco después que el codo)
      U = this.up.value; L = this.lo.value;
    } else {
      const { t, from } = this, front = aim - 2 * Math.PI, end = -2 * Math.PI + 0.3;
      const elbow = smooth01((t - 0.02) / 0.13), lag = smooth01(t / 0.085), whip = smooth01((t - 0.07) / 0.1), lay = -1.95 + turn, on = smooth01((t - 0.14) / 0.26);
      U = from.up + (front - from.up) * elbow + (end - front) * on;
      L = from.lo + (lay - from.lo) * lag + (front - lay) * whip + (end + 0.45 - front) * smooth01((t - 0.15) / 0.28);
    }
    const w = this.weight, u = u0 + wrap(U - u0) * w, e = mix(e0, L - U, w);
    return [u * top, (u + e) * top];
  }

  /** El otro brazo: por delante, con el codo alto y la mano algo caída, y al lanzar se recoge contra el cuerpo */
  other(up: number, lo: number, top: number, roll: number): [number, number] {
    const u0 = up * top, e0 = wrap(lo - up) * top, point = 1.6 + clamp(this.tilt.value, -0.8, 0.8) * 0.6 + roll * top;
    const w = clamp(this.back + this.drive * 0.8, 0, 1), k = this.t < 0 ? 0 : smooth01(this.t / 0.13);
    const u = u0 + wrap(mix(point, -0.55, k) - u0) * w, e = mix(e0, mix(-0.7, 1.5, k), w);
    return [u * top, (u + e) * top];
  }

  private get weight() { return this.fade < 1 ? smooth01(Math.max(0, this.fade)) : this.t < 0 ? 1 : 1 - smooth01((this.t - 0.36) / (TOSS.time - 0.36)); }
}
