import { Spring } from '../../core/spring';
import { rnd } from '../../util/random';
import { clamp, smooth01 } from '../../util/math';

// Lo que da mal rollo. Un bicho que tiembla y se retuerce da asco; lo que inquieta es que de golpe se le calle todo (temblor, espasmos,
// hasta la respiración) y por un momento parezca casi una persona: erguido, los brazos muertos, la cara fija en ti. No tiene ojos,
// así que no se sabe qué quiere. Son ratos cortos; lo de siempre (pain.ts, nerves.ts) vuelve después de un tirón.

export class Dread {
  /** Lo callado que está (0..1) */
  hush = 0;
  /** Lo que ladea la cabeza (rad): despacio, y al final cede un poco más, de dos chasquidos */
  tilt = 0;
  /** La boca se le va abriendo sin que haga nada con ella (0..1) */
  jaw = 0;
  /** Acaba de soltarse: le toca el tirón */
  woke = false;
  private left = 0; private t = 0; private side = 1; private most = 0.3; private wait = rnd(2, 5);
  private lean = new Spring();

  get on() { return this.left > 0; }
  /** s que lleva callado */
  get held() { return this.on ? this.t : 0; }
  /** Ha pasado bastante desde la última vez */
  get ready() { return !this.on && this.wait <= 0; }

  /** Se calla tantos segundos. tilt = cuánto ladea la cabeza como mucho (0 = nada) */
  hold(s: number, tilt = 0.3) {
    if (!this.on) { this.t = 0; this.side = Math.random() < 0.7 ? 1 : -1; this.most = tilt * rnd(0.8, 1.1); }
    this.left = Math.max(this.left, s);
  }
  /** Se le corta (un golpe, un ataque) */
  drop() { this.left = 0; }

  update(dt: number) {
    const was = this.on;
    this.left -= dt;
    if (was) { this.t += dt; if (!this.on) { this.woke = true; this.wait = rnd(3.5, 7); } } else this.wait -= dt;
    // Se calla de golpe; volver le cuesta algo más
    this.hush = clamp(this.hush + ((this.on ? 1 : 0) - this.hush) * (1 - Math.exp(-dt / (this.on ? 0.05 : 0.16))), 0, 1);
    const { t } = this, k = this.on ? 0.45 * smooth01((t - 0.15) / 0.6) + 0.3 * smooth01((t - 0.85) / 0.08) + 0.25 * smooth01((t - 1.25) / 0.08) : 0;
    this.lean.step(dt, this.side * this.most * k, this.on ? 0.02 : 0.22);      // (la cabeza se endereza tarde, con el cuerpo ya en marcha)
    this.tilt = this.lean.value;
    this.jaw += ((this.on ? 0.75 * smooth01((t - 0.3) / 1.6) : 0) - this.jaw) * (1 - Math.exp(-dt / 0.12));
  }
}
