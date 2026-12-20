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
