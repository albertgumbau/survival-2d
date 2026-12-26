/**
 * Muelle críticamente amortiguado: llega al objetivo lo más rápido posible sin rebotar.
 * Es exacto para cualquier dt, así que no tiembla aunque los frames duren distinto.
 * halfLife = segundos que tarda en recorrer la mitad de lo que le falta.
 */
export class Spring {
  value: number;
  vel = 0;

  constructor(value = 0) {
    this.value = value;
  }

  step(dt: number, goal: number, halfLife: number) {
    const y = 1.3862944 / Math.max(0.0001, halfLife);     // 2 · ln(2) / halfLife
    const j0 = this.value - goal;
    const j1 = this.vel + j0 * y;
    const e = Math.exp(-y * dt);
    this.value = e * (j0 + j1 * dt) + goal;
    this.vel = e * (this.vel - j1 * y * dt);
  }

  /** Empujón de velocidad: sirve para el impacto al aterrizar o el impulso al saltar */
  kick(v: number) {
    this.vel += v;
  }

  set(v: number) {
    this.value = v;
    this.vel = 0;
  }
}

/** Un golpe: se aparta de un tirón y vuelve despacio, sin rebotar (lo que rebota parece de goma) */
export class Jolt {
  value = 0;
  private load = 0;

  /** fall = lo que tarda en irse; rise = lo que tarda en llegar (s) */
  constructor(private fall = 0.25, private rise = 0.022) {}

  /** a = hasta dónde lo aparta. Golpes seguidos se suman solo en parte */
  hit(a: number) { this.load = this.load * a > 0 ? Math.sign(a) * (Math.max(Math.abs(a), Math.abs(this.load)) + 0.35 * Math.min(Math.abs(a), Math.abs(this.load))) : this.load * 0.3 + a; }

  step(dt: number) {
    this.load *= Math.exp(-dt / this.fall);
    this.value += (this.load * 1.15 - this.value) * (1 - Math.exp(-dt / this.rise));
    return this.value;
  }

  reset() { this.value = this.load = 0; }
}
