import type { Sprite } from 'pixi.js';
import { Spring } from '../../core/spring';
import { clamp, wrap } from '../../util/math';
import type { Rig } from './rig';
import { L_LO_LEG, L_UP_LEG, ikTurn, legTo, type Vec } from './skeleton';

// El último seguro contra los tirones. La pose sale de muchos sitios (andar, pegar, la física, levantarse) y al pasar de uno a otro una
// pieza puede aparecer de golpe en otro lado. Aquí se nota ese salto y se reparte: la pieza sigue donde estaba y llega enseguida. Lo
// que se mueve deprisa pero seguido no se toca.

/** Lo que tarda en llegar (s, a medias), y lo que cuenta como salto en un fotograma: giro (rad; las piernas son más largas y se nota antes), pieza y cuerpo entero (px) */
const EASE = 0.03, TURN = 0.6, LEG = 0.4, SHIFT = 5, BODY = 8, FOOT = 10;
/** Lo más deprisa que gira un muslo del ghoul, de pie (rad/s): con el pie casi en la cadera (cuestas), la rodilla cambiaba de lado de golpe */
const THIGH = 20;
/** Más que esto no es un salto: ha aparecido en otro sitio (px) */
const FAR = 60;

/** Un número que no salta. round = es un ángulo */
export class Steady {
  private was = NaN; private vel = 0; private off = new Spring(); private ease = EASE;
  /** heavy = pesa más (el ghoul): un salto grande tarda más en llegar, y no se va para el otro lado */
  constructor(private round: boolean, public heavy = false) {}
  reset() { this.was = NaN; this.vel = 0; this.off.set(0); }
  /** Este cambio es a propósito: se acepta tal cual */
  accept(v: number) { this.was = v; this.vel = 0; this.off.set(0); return 0; }
  /** Lo ha movido otro: v es lo que tocaba y drawn lo que se ve. Seguirá desde ahí */
  sync(v: number, drawn: number) { this.was = v; this.vel = 0; this.off.set(this.round ? wrap(drawn - v) : drawn - v); }
  /** Lo que hay que sumarle a v para que no salte */
  add(v: number, dt: number, most: number) {
    if (Number.isNaN(this.was)) { this.was = v; return 0; }
    const by = this.round ? wrap(v - this.was) : v - this.was;
    if (!this.round && Math.abs(by) > FAR) { this.reset(); this.was = v; return 0; }
    this.was = v;
    this.off.step(dt, 0, this.ease);
    const go = this.vel * dt;
    if (Math.abs(by - go) > most * clamp(dt * 60, 0.7, 2)) {
      // (sigue un pelo con la marcha que traía. La de después del salto no se sabe: se parte de cero, o vería saltos donde no los hay)
      const o = this.off.value + clamp(go, -most, most) - by;
      this.off.value = this.round ? wrap(o) : o; this.vel = 0;
      // (cuanto más lejos ha saltado, más tarda: lo que se nota es lo deprisa que llega)
      if (this.heavy) this.ease = clamp(Math.abs(this.off.value) * (this.round ? 0.04 : 0.0055), EASE, 0.12);
    } else {
      this.vel = by / Math.max(dt, 1e-3);
      // (si lo que saltó vuelve hacia donde se ha quedado la pieza, ella lo espera: no se va para el otro lado)
      if (this.heavy && by * this.off.value > 0 && Math.abs(by) > most / 2) this.off.value -= Math.sign(by) * Math.min(Math.abs(by), Math.abs(this.off.value));
    }
    if (Math.abs(this.off.value) < (this.round ? 0.004 : 0.05) && Math.abs(this.off.vel) < 0.5) this.off.set(0);
    return this.off.value;
  }
}

/** El cuerpo entero: cada pieza cuelga de la anterior, así que nada se despega */
export class SteadyBody {
  private x = Array.from({ length: 9 }, () => new Steady(false)); private y = Array.from({ length: 9 }, () => new Steady(false));
  private a = Array.from({ length: 13 }, () => new Steady(true));

  private thigh = [NaN, NaN]; private slow = false;
  set heavy(on: boolean) { this.slow = on; for (const s of [...this.x, ...this.y, ...this.a]) s.heavy = on; }
  reset() { this.thigh.fill(NaN); for (const s of [...this.x, ...this.y, ...this.a]) s.reset(); }

  /** fist = el brazo que está pegando (-1 = ninguno): ese va así de seco a propósito. flip = se ha dado la vuelta de golpe. knee = de pie en el suelo, hacia dónde doblan las rodillas (0 = no lo está) */
  apply(rig: Rig, dt: number, fist: number, flip: boolean, knee = 0) {
    const add = (s: Steady, v: number, most: number) => (flip ? s.accept(v) : s.add(v, dt, most));
    const P = rig.lowerBody.position, px = P.x, py = P.y, T = rig.upperBody.position, tx = T.x, ty = T.y;
    const shift = (i: number, x: number, y: number, most: number): Vec => ({ x: add(this.x[i], x, most), y: add(this.y[i], y, most) });
    const turn = (i: number, s: Sprite, most = TURN) => { const o = add(this.a[i], s.rotation, most); s.rotation += o; return o; };
    const push = (s: Sprite, d: Vec) => s.position.set(s.position.x + d.x, s.position.y + d.y);
    const p = shift(0, px, py, BODY), t = shift(1, tx - px, ty - py, SHIFT), chest = { x: p.x + t.x, y: p.y + t.y };
    const h = shift(2, rig.head.position.x - tx, rig.head.position.y - ty, SHIFT);
    push(rig.lowerBody, p); push(rig.upperBody, chest); push(rig.head, { x: chest.x + h.x, y: chest.y + h.y });
    turn(0, rig.upperBody); turn(1, rig.head); turn(2, rig.lowerBody);
    // up cuelga de su sitio, lo del final de up, y end (el pie) del final de lo
    const limb = (n: number, up: Sprite, lo: Sprite, end: Sprite | null, d: Vec, most: number) => {
      const U = up.position, L = lo.position, a = { x: L.x - U.x, y: L.y - U.y }, b = end && { x: end.position.x - L.x, y: end.position.y - L.y };
      const u = turn(n, up, most), l = turn(n + 1, lo, most);
      if (!u && !l && !d.x && !d.y) return;
      U.set(U.x + d.x, U.y + d.y);
      L.set(U.x + a.x * Math.cos(u) - a.y * Math.sin(u), U.y + a.x * Math.sin(u) + a.y * Math.cos(u));
      if (end && b) end.position.set(L.x + b.x * Math.cos(l) - b.y * Math.sin(l), L.y + b.x * Math.sin(l) + b.y * Math.cos(l));
    };
    for (const i of [0, 1]) {
      const A = rig.armUp[i].position, leg = rig.legs[i], H = leg.up.position;
      const s = shift(3 + i, A.x - tx, A.y - ty, SHIFT), g = shift(5 + i, H.x - px, H.y - py, SHIFT), at = { x: chest.x + s.x, y: chest.y + s.y };
      push(rig.shoulders[i], at);
      limb(3 + i * 2, rig.armUp[i], rig.armLo[i], null, at, i === fist ? TURN * 2.5 : TURN);
      turn(7 + i, leg.foot);
      const F = leg.foot.position, fx = this.x[7 + i], fy = this.y[7 + i], rx = F.x, ry = F.y, d = { x: p.x + g.x, y: p.y + g.y };
      if (!knee) {
        limb(9 + i * 2, leg.up, leg.lo, leg.foot, d, LEG);
        fx.sync(rx, F.x); fy.sync(ry, F.y); this.thigh[i] = leg.up.rotation;
        continue;
      }
      // De pie, lo que no salta es el pie, y la rodilla lo sigue: girando cada hueso por su cuenta, el pie se iría por los aires
      const o = { x: add(fx, rx, FOOT), y: add(fy, ry, FOOT) }, a = [leg.up.rotation, leg.lo.rotation];
      if (Math.abs(o.x) + Math.abs(o.y) + Math.abs(d.x) + Math.abs(d.y) > 0.01) {
        const k = ikTurn(H.x + d.x, H.y + d.y, rx + o.x, ry + o.y + 1, L_UP_LEG, L_LO_LEG, -knee);
        H.set(H.x + d.x, H.y + d.y);
        legTo(leg.up, leg.lo, H.x, H.y, k);
        F.set(k.ex, k.ey - 1);
      }
      const by = wrap(leg.up.rotation - this.thigh[i]), top = THIGH * dt;
      if (this.slow && !flip && Math.abs(by) > top) {
        // (la espinilla sale de donde haga falta para acabar en el pie)
        const r = this.thigh[i] + Math.sign(by) * top + Math.PI / 2, kx = H.x + Math.cos(r) * L_UP_LEG, ky = H.y + Math.sin(r) * L_UP_LEG, ex = F.x, ey = F.y + 1, n = Math.hypot(ex - kx, ey - ky);
        if (n > 3) legTo(leg.up, leg.lo, H.x, H.y, { kx, ky, ex, ey, sx: ex - (ex - kx) / n * L_LO_LEG, sy: ey - (ey - ky) / n * L_LO_LEG });
      }
      this.thigh[i] = leg.up.rotation;
      [leg.up, leg.lo].forEach((s, n) => this.a[9 + i * 2 + n].sync(a[n], s.rotation));
    }
  }
}
