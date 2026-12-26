import { clamp } from '../../util/math';

/** Algo que pesa y va a donde le mandan: arranca y frena con su inercia, y nunca pasa de cierta velocidad, por lejos que se lo pidan de golpe */
export class Glide {
  value = NaN; private vel = 0;
  /** ease = lo que tarda en llegar (s); top = lo más deprisa que va (por segundo); push = lo que tarda en coger esa velocidad (s) */
  constructor(private ease: number, private top: number, private push: number) {}
  step(dt: number, goal: number) {
    if (Number.isNaN(this.value)) { this.value = goal; return goal; }
    const most = this.top / this.push * dt, go = clamp((goal - this.value) / Math.max(this.ease, dt), -this.top, this.top);
    // (frenar, frena lo que haga falta: no se pasa)
    this.vel = Math.abs(go) < Math.abs(this.vel) && go * this.vel >= 0 ? go : this.vel + clamp(go - this.vel, -most, most);
    return this.value += this.vel * dt;
  }
  /** Lo lleva otro: solo se fija en por dónde va y a qué velocidad */
  set(v: number, dt: number) { this.vel = Number.isNaN(this.value) ? 0 : clamp((v - this.value) / dt, -this.top, this.top); this.value = v; }
  /** Al otro lado (se ha dado la vuelta) */
  flip() { this.value *= -1; this.vel *= -1; }
  reset() { this.value = NaN; this.vel = 0; }
}
