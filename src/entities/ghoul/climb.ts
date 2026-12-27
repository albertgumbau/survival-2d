import { GRAVITY, PLAYER_CROUCH_FULL } from '../../config';
import { clamp, mix, smooth01 } from '../../util/math';
import { rnd } from '../../util/random';
import { isGround, isSolid } from '../../world/tiles';
import type { World } from '../../world/world';
import type { Player } from '../player';
import type { Act, GhoulBody } from './body';

// Subir a donde no llega de un paso: no salta hasta arriba, que es de goma. Se encoge, da un salto corto, se agarra al borde, se queda un
// momento colgando de las manos y se iza de dos tirones hasta quedar a cuatro patas. El cuerpo va donde lo llevan las manos, así que no
// choca con nada; y mientras cuelga no puede defenderse: un golpe lo descuelga.

/** De los pies a los hombros, y lo que da el brazo hasta el borde (px) */
const SHOULDER = 52, ARM = 15;
const CALM = 0.16;                           // lo que tarda en dejar de caer al agarrarse (s)

type Phase = 'hop' | 'hang' | 'haul';

export class Climb {
  phase: Phase | null = null;
  t = 0; dir = 1;
  /** El borde: a dónde llega (los pies) y dónde pone cada mano */
  private to = { x: 0, y: 0 }; readonly hands = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  private from = { x: 0, y: 0 }; private low = { x: 0, y: 0 };
  private len = 0; private v = 0; private drop = 0;
  /** Lo que tira de los brazos ahora (0..1), lo izado que está (0..1) y hacia dónde se balancean las piernas */
  pull = 0; up = 0; sway = 0;

  constructor(private world: World, private body: Player, private char: GhoulBody) {}

  /** Con prisa: se cuelga y se iza así de deprisa */
  haste = 1;

  get on() { return this.phase !== null; }

  /** La cara de arriba del suelo que hay en esa columna, cerca de y. null = no hay */
  private edge(x: number, y: number) {
    let best: number | null = null;
    for (let k = -14; k <= 14; k++) if (isGround(this.world.getTile(x, y + k + 0.5)) && !isGround(this.world.getTile(x, y + k - 0.5)) && (best === null || Math.abs(k) < Math.abs(best - y))) best = Math.round(y) + k;
    return best;
  }

  /** Se agarra a (x, y), que es donde acabará de pie. thin = lo atraviesa por debajo; si no, va por delante del borde. false = no tiene de dónde agarrarse */
  start(x: number, y: number, dir: number, thin: boolean) {
    const { body } = this;
    // (el canto: la primera columna con suelo, viniendo desde fuera)
    let lip = x;
    if (!thin) for (let k = 0; k <= 26 && this.edge(lip - dir, y) !== null; k++) lip -= dir;
    const at = [thin ? x + dir * 12 : lip + dir * 7, thin ? x + dir * 6 : lip + dir * 2];
    for (const i of [0, 1]) { const e = this.edge(at[i], y); if (e === null) return false; this.hands[i] = { x: at[i], y: e }; }
    this.dir = dir; this.to = { x: thin ? x : lip + dir * 9, y: this.edge(thin ? x : lip + dir * 9, y) ?? y };
    this.low = { x: thin ? x : lip - dir * 8, y: Math.min(body.y, y + SHOULDER + ARM) };
    this.from = { x: body.x, y: body.y };
    // El salto justo para que las manos lleguen: si va lejos, más largo; entre los que valen, el que no se da con el techo
    const rise = this.from.y - this.low.y, dx = Math.abs(this.low.x - this.from.x), quick = Math.max(0.16, Math.sqrt(2 * rise / GRAVITY), dx / 150);
    this.len = [1, 1.15, 1.3, 1.5].map((k) => quick * k).find((T) => this.clear(T)) ?? quick;
    this.v = (rise + GRAVITY * this.len ** 2 / 2) / this.len;
    this.phase = 'hop'; this.t = this.pull = this.up = this.sway = 0;
    if (rise < 3 && dx < 6) this.catch(0);                       // (ya llega de puntillas)
    return true;
  }
  stop() { this.phase = null; this.pull = 0; }

  /** ¿Cabe la cabeza por todo ese salto? */
  private clear(T: number) {
    const v = (this.from.y - this.low.y + GRAVITY * T * T / 2) / T;
    for (let k = 1; k <= 8; k++) {
      const t = T * k / 8, x = mix(this.from.x, this.low.x, t / T), y = this.from.y - v * t + GRAVITY * t * t / 2 - 64;
      if ([-5, 5].some((d) => isSolid(this.world.getTile(x + d, y)))) return false;
    }
    return true;
  }

  private catch(vy: number) { this.phase = 'hang'; this.t = 0; this.len = rnd(0.3, 0.5); this.drop = clamp(vy * 0.02 + 3, 2, 6); this.sway = clamp((this.low.x - this.from.x) * 0.25, -7, 7); }

  /** Un fotograma. true = ya está arriba, a cuatro patas */
  update(dt: number): boolean {
    const { body, low, to } = this;
    this.t += this.phase === 'hop' ? dt : dt * this.haste;
    const was = { x: body.view().x, y: body.view().y };
    let x: number, y: number, crouch = 0;
    if (this.phase === 'hop') {
      const t = Math.min(this.t, this.len), k = t / this.len;
      x = mix(this.from.x, low.x, k); y = this.from.y - this.v * t + GRAVITY * t * t / 2; crouch = 1 - smooth01(k / 0.5);
      if (this.t >= this.len) this.catch(GRAVITY * this.len - this.v);
    } else {
      // El peso cae sobre los brazos y rebota un poco; luego, dos tirones: el pecho sobre el borde, y el resto detrás
      const swing = Math.exp(-(this.phase === 'hang' ? this.t : this.len + this.t) / 0.35);
      if (this.phase === 'hang' && this.t >= this.len) { this.phase = 'haul'; this.t = 0; }
      const t = this.phase === 'haul' ? this.t : 0, one = smooth01(t / 0.42), two = smooth01((t - 0.5) / 0.46);
      this.pull = this.phase === 'haul' ? Math.max(Math.sin(Math.PI * clamp(t / 0.46, 0, 1)), Math.sin(Math.PI * clamp((t - 0.46) / 0.5, 0, 1))) : 0;
      this.up = 0.55 * one + 0.45 * two;
      const sag = this.phase === 'hang' ? this.drop * Math.sin(Math.min(1, this.t / CALM) * Math.PI) + 1.5 * smooth01(this.t / this.len) : 1.5 * (1 - one);      // (y justo antes de tirar se deja caer)
      x = mix(low.x, to.x, two); y = mix(low.y, to.y, this.up) + sag; crouch = smooth01((this.up - 0.2) / 0.5);
      this.sway *= Math.exp(-dt / 0.5);
      if (this.phase === 'haul' && t > 0.98) { body.carry(to.x, to.y); body.crouch = 1; body.height = PLAYER_CROUCH_FULL; this.stop(); return true; }
      if (this.phase === 'hang') this.char.dangle = this.sway * Math.cos(this.t * 7) * swing;
    }
    body.hang(x, y, (x - was.x) / dt, (y - was.y) / dt);
    body.crouch = crouch; body.facing = this.dir;
    return false;
  }

  /** Cuánto mandan las manos en el borde (0..1) */
  get grip() { return this.phase === 'hop' ? smooth01((this.t / this.len - 0.55) / 0.4) : this.phase ? 1 : 0; }

  pose(): Act {
    const hop = this.phase === 'hop', k = hop ? smooth01(this.t / this.len / 0.6) : 1, a = [0, 1].map((i) => { const q = this.char.from(i, { x: this.hands[i].x, y: this.hands[i].y - 5 }); return { x: q.x, y: q.y, w: 1, wrist: 0.6 }; });
    const over = smooth01((this.up - 0.25) / 0.35), end = smooth01((this.up - 0.8) / 0.2), P = this.pull;
    return { hunch: mix(0.5, 0.12, k) + 0.75 * over - 0.1 * end + 0.1 * P * (1 - over), hip: -3 * k + 2 * over, head: -0.35 - 0.2 * P * (1 - end), jaw: 0.35 + 0.6 * P, sink: 0, neck: 1, shake: 0.004 + 0.012 * P, pace: 0.05, over: true, arms: a };
  }
}
