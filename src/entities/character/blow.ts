import { clamp } from '../../util/math';

/** Un golpe en una parte: coge velocidad y la espalda (o el cuello) la frena y la devuelve, como algo que pesa. Suelta, tarda más */
export class Blow {
  value = 0;
  private vel = 0;
  /** w = lo firme que está (1/s): más, vuelve antes */
  constructor(private w: number, private most: number) {}
  /** a = hasta dónde lo aparta, más o menos */
  hit(a: number) { this.vel = clamp(this.vel + a * this.w * 2.1, -this.most * this.w * 2.1, this.most * this.w * 2.1); }
  step(dt: number, slack: number) {
    const w = this.w * (1 - 0.4 * slack);
    for (let n = 0; n < 2; n++) { this.vel += (-w * w * this.value - 1.6 * w * this.vel) * dt / 2; this.value += this.vel * dt / 2; }
  }
  /** Ya no se nota */
  get still() { return Math.abs(this.value) < 1e-3 * this.most && Math.abs(this.vel) < 1e-2 * this.most; }
  reset() { this.value = this.vel = 0; }
}
