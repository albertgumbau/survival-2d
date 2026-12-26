import { rnd } from '../../util/random';
import { clamp, smooth01 } from '../../util/math';

// Cuando te tiene en el suelo y se le pasa, vuelve en sí: se mira las manos, te mira a ti, y se echa atrás llorando. El llanto va como
// el de verdad: coge aire a hipidos, tres o cuatro seguidos que le suben los hombros, y lo suelta en un lamento largo que lo dobla entero.

export class Grief {
  on = false;
  /** s que lleva */
  t = 0;
  /** Cogiendo aire a hipidos, y soltándolo (0..1) */
  hitch = 0; wail = 0;
  /** Acaba de empezar un lamento: le fallan las piernas */
  sag = false;
  private at = 0; private take = 0.7; private long = 1.8; private n = 3;

  start() { if (this.on) return; this.on = true; this.t = this.at = this.hitch = this.wail = 0; this.breathe(); }
  stop() { this.on = false; }
  private breathe() { this.n = 3 + (Math.random() * 2 | 0); this.take = this.n * rnd(0.15, 0.2); this.long = this.take + rnd(0.9, 1.5); }

  /** Ya se ha visto las manos, y ya te ha visto */
  get saw() { return smooth01((this.t - 0.75) / 0.2); }
  get broke() { return smooth01((this.t - 1.25) / 0.3); }

  update(dt: number) {
    this.sag = false;
    if (!this.on) return;
    this.t += dt;
    if (this.t < 1.15) return;
    const was = this.at;
    if ((this.at += dt) > this.long) { this.at = 0; this.breathe(); }
    const { at, take, long, n } = this, k = at / take;
    // Cada hipido sube de golpe un escalón y cede un poco
    if (k < 1) { const i = Math.floor(k * n), f = k * n - i; this.hitch = clamp((i + smooth01(f / 0.3) - 0.35 * smooth01((f - 0.4) / 0.6)) / n, 0, 1); this.wail *= Math.exp(-dt / 0.1); return; }
    if (was <= take) this.sag = true;
    const out = (at - take) / (long - take);
    this.hitch *= Math.exp(-dt / 0.12);
    // El lamento sale temblando y se queda sin aire
    this.wail = smooth01(out / 0.18) * (1 - smooth01((out - 0.7) / 0.3)) * (0.86 + 0.14 * Math.sin(at * 38));
  }
}
