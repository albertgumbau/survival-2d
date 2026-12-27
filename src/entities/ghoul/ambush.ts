import { FEEL_JUMP_HEAVY, GHOUL_HIGH, GRAVITY } from '../../config';
import { clamp } from '../../util/math';
import { rnd } from '../../util/random';
import { isGround, isPlatform, isSolid } from '../../world/tiles';
import type { World } from '../../world/world';
import type { Nav, Spot } from './nav';

// La altura: a ratos deja la pelea y se sube al piso de arriba; desde ahí te sigue, y cuando pasas por debajo del hueco se asoma al borde, se
// encoge (se le ve de sobra) y se te tira encima. Si te quitas, se estampa. Aquí se decide a dónde y cuándo; el salto es el de siempre (moves.ts).

/** Lo que sube al asomarse, y de tus pies para arriba, a dónde apunta (px) */
const HOP = 14, HIP = 36;
/** Desde lo bajo y lo alto que se tira, y lo lejos que llega (px) */
const LOW = 48, HIGH = 170, REACH = 112;

/** Lo que tarda en caerte encima, estando h px más abajo */
export const dropTime = (h: number) => Math.sqrt(2 * HOP / GRAVITY) + Math.sqrt(2 * Math.max(8, h + HOP - HIP) / (GRAVITY * FEEL_JUMP_HEAVY));

export class Ambush {
  /** A dónde sube (null = a ningún lado), y s que le quedan para llegar */
  goal: Spot | null = null; private climbT = 0;
  /** Arriba, al acecho: s */
  holdT = 0;
  private wait = rnd(GHOUL_HIGH.every[0], GHOUL_HIGH.every[1]) * 0.5;
  /** s hasta que pueda volver a tirarse */
  calm = 0;
  /** Tú en el sótano: s que te espera arriba, junto al agujero */
  private guardT = 0; private below = false;
  private seekT = 0; private edge: Spot | null = null;

  constructor(private world: World) {}

  tick(dt: number) { this.wait -= dt; this.calm -= dt; this.holdT -= dt; this.seekT -= dt; if (this.goal && (this.climbT -= dt) <= 0) this.goal = null; }
  drop() { this.goal = this.edge = null; this.holdT = this.guardT = 0; }
  /** Ya se ha tirado, o se lo ha pensado mejor */
  spent() { this.drop(); this.calm = rnd(GHOUL_HIGH.again[0], GHOUL_HIGH.again[1]); }
  /** Ha llegado arriba */
  settle() { this.goal = null; this.holdT = rnd(GHOUL_HIGH.hold[0], GHOUL_HIGH.hold[1]); this.calm = Math.min(this.calm, 0.1); this.walkT = 1.8; this.tries = 2; }
  /** Arriba, yendo hacia ti: ese rato no le cuenta (sin pasarse) */
  coming(dt: number) { if ((this.walkT -= dt) > 0) this.holdT += dt; }
  /** Te has quitado justo cuando se iba a tirar: te busca otra vez */
  again() { if (this.tries-- <= 0) return; this.calm = 0.25; this.holdT = 1.2; }
  private walkT = 0; private tries = 0;

  private up = false;
  /** Te tiene debajo: la primera vez no baja a por ti sin más, se queda un rato al acecho */
  over(above: boolean) { if (above && !this.up && this.calm <= 0) this.holdT = Math.max(this.holdT, rnd(GHOUL_HIGH.hold[0], GHOUL_HIGH.hold[1])); this.up = above; }

  /** ¿Se va arriba? Solo si hay un piso encima de ti al que llegue antes que tú. now = se te está escapando: ya, y por el lado en el que no estás */
  climb(nav: Nav, at: Spot, you: Spot, X: number, Y: number, now = false): boolean {
    if (this.goal || !now && this.wait > 0) return false;
    this.wait = 0.8;                                           // (si ahora no puede, lo vuelve a mirar en un momento)
    const up = nav.spots.filter((s) => s.thin && you.y - s.y > LOW && you.y - s.y < HIGH && Math.abs(s.x - you.x) < 220 && nav.within(s) && s.y - s.top > 74);
    if (!up.length) return false;
    // Por dónde trepa: lejos de ti y sin tener que pasar por tu lado, que con tus puños cerca lo descuelgas
    const side = Math.sign(you.x - at.x), tried: number[] = [], close = Math.abs(at.y - you.y) < 40;
    let goal: Spot | null = null, best = Infinity;
    for (const s of up.sort((a, b) => Math.abs(a.x - at.x) - Math.abs(b.x - at.x))) {
      if (tried.some((x) => Math.abs(x - s.x) < 28)) continue;
      if (tried.push(s.x) > 7) break;
      nav.aim(s);
      const left = nav.left(at), foot = this.foot(nav, at);
      if (!foot || left > GHOUL_HIGH.far || left > best || close && (Math.abs(foot.x - you.x) < 64 || (foot.x - you.x) * side > 0)) continue;
      if (!this.useful(nav, s, you, X, Y)) continue;           // (subir para nada, no)
      goal = s; best = left;
    }
    if (!goal) return false;
    this.goal = goal; this.climbT = 4; this.wait = rnd(GHOUL_HIGH.every[0], GHOUL_HIGH.every[1]);
    return true;
  }

  /** ¿Hay en el piso de s algún sitio desde el que se te pueda tirar, a ti o a dos pasos de ti (que no te quedas quieto)? */
  private useful(nav: Nav, s: Spot, you: Spot, X: number, Y: number) { for (const q of nav.level(s, 200)) for (const d of [0, -44, 44]) if (this.fits(X + q.x, Y + q.y, X + you.x + d, Y + you.y - Math.abs(d) * 0.2)) return true; return false; }

  /** El sitio desde el que trepa, camino de donde apunta nav */
  private foot(nav: Nav, at: Spot): Spot | null {
    let s = at;
    for (let k = 0; k < 90; k++) { const e = nav.next(s); if (!e) return null; if (e.jump && s.y - e.spot.y > 32) return s; s = e.spot; }
    return null;
  }

  /** Estás en el sótano y él no: un rato espera a que salgas, y luego baja. true = espera */
  guards(dt: number, nav: Nav, at: Spot, you: Spot): boolean {
    const under = nav.cellar(you) && !nav.cellar(at);
    if (under !== this.below) { this.below = under; this.guardT = under ? rnd(GHOUL_HIGH.guard[0], GHOUL_HIGH.guard[1]) : 0; }
    if (!under || this.guardT <= 0) return false;
    let s = at;
    for (let k = 0; k < 9; k++) { const e = nav.next(s); if (!e) return false; if (nav.cellar(e.spot)) { this.guardT -= dt; return true; } s = e.spot; }
    return false;
  }

  /** El sitio de su piso desde donde puede tirarse a (x, y), coordenadas de la casa. null = por ahí no cabe */
  perch(nav: Nav, at: Spot, x: number, y: number, X: number, Y: number): Spot | null {
    if (this.calm > 0 || y - at.y < LOW || y - at.y > HIGH) { this.edge = null; return null; }
    if (this.seekT > 0) return this.edge;
    this.seekT = 0.18; this.edge = null;
    for (const s of nav.level(at, 200)) if (this.fits(X + s.x, Y + s.y, X + x, Y + y)) { this.edge = s; break; }
    return this.edge;
  }

  /** ¿Cabe la caída de (x, y) a (tx, ty)? Sin techo en el que darse, y sin suelo ni pared de por medio (las tablas que pisa las atraviesa) */
  fits(x: number, y: number, tx: number, ty: number): boolean {
    const d = Math.abs(tx - x), h = ty - y;
    if (d > REACH || d < 14 && !isPlatform(this.world.getTile(x, y + 0.5))) return false;
    const T = dropTime(h), top = Math.sqrt(2 * HOP / GRAVITY);
    for (let k = 1; k <= 14; k++) {
      const t = T * k / 14, px = x + (tx - x) * k / 14, py = y - (t < top ? GRAVITY * (top * t - t * t / 2) : HOP - GRAVITY * FEEL_JUMP_HEAVY * (t - top) ** 2 / 2);
      for (const o of [-6, 6]) {
        if (isSolid(this.world.getTile(px + o, py - 58)) || isSolid(this.world.getTile(px + o, py - 28))) return false;
        const t = this.world.getTile(px + o, py - 1);
        if (k > 1 && isGround(t) && !(isPlatform(t) && py - y < 24)) return false;
      }
    }
    return true;
  }
}
/** A lo que tiene que ir de lado para caerte encima (px/s) */
export const dropSpeed = (gap: number, h: number, vx: number) => clamp((gap + vx * 0.12) / dropTime(h), 24, 230);
export const DROP_HOP = HOP;
