import { clamp } from '../../util/math';
import { Blow } from './blow';

// Un golpe que recibe el jugador de pie: la parte donde da sale primero y muy deprisa, y desde ahí le va llegando a las demás, cada vez con
// menos fuerza y más peso. Va encima de la postura (flesh.ts y character.ts): no decide si se cae, eso es el equilibrio (balance.ts).

export type Place = 'head' | 'chest' | 'belly' | 'legs';

export class Shock {
  /** Giros (rad): cuello, espalda, brazos y antebrazos */
  readonly neck = new Blow(15, 0.85); readonly back = new Blow(10, 0.55);
  readonly up = [new Blow(9, 1.1), new Blow(8, 1.1)]; readonly lo = [new Blow(8, 1.3), new Blow(7, 1.3)];
  /** Lo que se le va la cadera y lo que ceden las rodillas (px) */
  readonly hip = new Blow(9, 9); readonly dip = new Blow(9, 8);
  private all = [this.neck, this.back, ...this.up, ...this.lo, this.hip, this.dip];
  private wave: { t: number; go: () => void }[] = [];
  private slack = 0;
  on = false;

  /** dx, dy = hacia dónde iba el golpe; k = lo fuerte (1 = un buen zarpazo) */
  hit(place: Place, dx: number, dy: number, k: number) {
    const d = Math.sign(dx) || 1, down = Math.max(0, dy), after = (t: number, go: () => void) => { this.wave.push({ t, go }); };
    this.on = true; this.slack = Math.min(1, this.slack + 0.6 * k);
    // Los brazos se quedan atrás: el cuerpo se va y ellos cuelgan hacia quien ha pegado
    const arms = (a: number) => this.up.forEach((b, i) => { b.hit(d * a * (i ? 1 : 0.7) * k); this.lo[i].hit(d * a * (i ? 1.35 : 1) * k); });
    if (place === 'head') {
      this.neck.hit(d * (0.75 + 0.2 * down) * k);
      after(0.04, () => this.back.hit(d * 0.3 * k)); after(0.06, () => arms(0.5));
      after(0.09, () => { this.hip.hit(d * 3.5 * k); this.dip.hit((3 + 2 * down) * k); });
    } else if (place === 'chest') {
      this.back.hit(d * 0.42 * k);
      after(0.03, () => this.neck.hit(-d * 0.5 * k)); after(0.05, () => arms(0.7));
      after(0.08, () => { this.hip.hit(d * 4.5 * k); this.dip.hit((3 + 2 * down) * k); });
    } else if (place === 'belly') {
      this.hip.hit(d * 7.5 * k);
      after(0.03, () => this.back.hit(-d * 0.45 * k)); after(0.05, () => arms(0.45));
      after(0.07, () => { this.neck.hit(-d * 0.3 * k); this.dip.hit(4 * k); });
    } else {
      this.dip.hit(6 * k); this.hip.hit(d * 5 * k);
      after(0.05, () => this.back.hit(-d * 0.3 * k)); after(0.08, () => { this.neck.hit(-d * 0.25 * k); arms(0.4); });
    }
  }

  step(dt: number) {
    if (!this.on) return;
    for (const q of this.wave) if ((q.t -= dt) <= 0) q.go();
    this.wave = this.wave.filter((q) => q.t > 0);
    this.slack = clamp(this.slack - dt / 0.6, 0, 1);
    for (const b of this.all) b.step(dt, this.slack);
    if (!this.wave.length && this.all.every((b) => b.still)) this.reset();
  }

  reset() { this.wave = []; this.slack = 0; this.on = false; for (const b of this.all) b.reset(); }
}
