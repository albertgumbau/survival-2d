import type { Sprite } from 'pixi.js';
import type { RotSprite } from '../../render/rotsprite';
import type { Rig } from '../character/rig';
import { L_LO_LEG, L_UP_LEG, ik, type Vec } from '../character/skeleton';
import { Spring } from '../../core/spring';
import { clamp, wrap } from '../../util/math';

// Lo que abulta su cuerpo, contra el suelo y las paredes. La postura sale de huesos sin grosor; aquí se mira el contorno de cada pieza tal
// como se va a dibujar, y lo que quede dentro de la roca se saca: el tronco entero se levanta, y cada miembro se dobla lo justo.

/** Lo hondo que se busca la salida (px), y lo que tarda en salir y en volver (s) */
const DEEP = 24, OUT = 0.026, BACK = 0.07;
/** Lo que puede hundirse sin que se note: la carne cede (px) */
const SOFT = 1, SOLE = 2;
/** Al buscar cómo doblar una pieza: de cuánto en cuánto, y hasta dónde (rad) */
const STEP = 0.1, MOST = 1.7;
/** Lo más deprisa que cambia lo que se le corrige a un hueso (rad/s) */
const QUICK = 17;
/** Lo que vale la pena girar por cada punto que quede dentro (rad) */
const CROWD = 0.8;

interface Limb { rig: Rig; up: Sprite; lo: Sprite; end: Sprite; l1: number; l2: number; soft: number }
/** Lo que lleva corregido cada miembro: la punta, y el giro de cada hueso */
interface Fix { x: Spring; y: Spring; up: Spring; lo: Spring; bend: number; seat: Vec[]; idle: number; tu: number; tl: number }

/** Lo más deprisa que se saca de la roca una pieza (px/s) */
const FASTEST = 230;
const ease = (s: Spring, to: number, dt: number, top = Infinity) => {
  const was = s.value;
  s.step(dt, to, Math.abs(to) > Math.abs(was) ? OUT : BACK);
  if (Math.abs(s.value - was) > top * dt) { s.vel = Math.sign(s.value - was) * top; s.value = was + s.vel * dt; }
  return s.value;
};

export class Contact {
  solid: (x: number, y: number) => boolean = () => false;
  private readonly hulls = new Map<Sprite, Vec[]>();
  /** Cuánto manda (0..1): tirado, levantándose, a gatas o de rodillas. De pie, los pies los pone el andar (gait.ts) y aquí no se toca nada */
  private readonly hold = new Spring();
  get held() { return this.on ? clamp(this.hold.value, 0, 1) : 0; }
  get on() { return this.hold.value > 0.01; }
  /** down = tiene el cuerpo en el suelo */
  rest(dt: number, down: boolean) {
    this.hold.step(dt, down ? 1 : 0, down ? 0.02 : 0.06);
    if (this.on || down) return;
    this.hold.set(0);
    for (const s of [this.lift.x, this.lift.y]) s.set(0);
    for (const f of this.fixes.slice(2)) { for (const s of [f.x, f.y, f.up, f.lo]) s.set(0); f.bend = f.tu = f.tl = 0; f.seat = []; f.idle = 9; }
  }
  private readonly lift = { x: new Spring(), y: new Spring() };
  private readonly fixes: Fix[] = Array.from({ length: 4 }, () => ({ x: new Spring(), y: new Spring(), up: new Spring(), lo: new Spring(), bend: 0, seat: [], idle: 9, tu: 0, tl: 0 }));

  constructor(rots: RotSprite[]) { for (const r of rots) this.hulls.set(r.sprite, r.hull()); }

  /** Un punto del contorno de una pieza girada a, en el mundo */
  private *skin(s: Sprite, x: number, y: number, a: number) {
    const f = Math.sign(s.scale.x) || 1, c = Math.cos(a * f), n = Math.sin(a * f);
    for (const q of this.hulls.get(s)!) yield { x: x + (c * q.x - n * q.y) * f, y: y + n * q.x + c * q.y };
  }

  /** Por dónde sale antes de la roca una pieza: hacia arriba o hacia el lado de (hx) */
  private way(s: Sprite, x: number, y: number, a: number, hx: number): Vec {
    let ux = 0, uy = 0;
    for (const q of this.skin(s, x, y, a)) {
      if (!this.solid(q.x, q.y)) continue;
      const d = Math.sign(hx - q.x) || 1;
      let up = 1, side = 1;
      while (up < DEEP && this.solid(q.x, q.y - up)) up++;
      while (side < up && this.solid(q.x + d * side, q.y)) side++;
      if (side < up) { if (side > Math.abs(ux)) ux = d * side; } else if (up < DEEP) uy = Math.max(uy, up);
    }
    return { x: ux, y: -uy };
  }

  /** chin = la mandíbula, y dónde cae desde el centro de la cabeza. El tronco y la cabeza, fuera de la roca. Las piernas se doblan para que los pies sigan donde estaban */
  trunk(rig: Rig, chin: { s: Sprite; x: number; y: number }, dt: number) {
    if (!this.on) return;
    const L = this.lift, P = rig.lowerBody.position, h = clamp(this.hold.value, 0, 1);
    let x = 0, y = 0;
    const H = rig.head;
    for (const [s, X, Y, a] of [...[rig.lowerBody, rig.upperBody, H].map((s) => [s, s.position.x, s.position.y, s.rotation] as const), [chin.s, H.position.x + chin.x, H.position.y + chin.y, H.rotation] as const]) {
      const w = this.way(s, X, Y, a, P.x);
      if (Math.abs(w.x) > Math.abs(x)) x = w.x;
      y = Math.min(y, w.y);
    }
    const dx = ease(L.x, Math.sign(x) * Math.max(0, Math.abs(x) - SOFT), dt, FASTEST) * h, dy = ease(L.y, Math.min(0, y + SOFT), dt, FASTEST) * h;
    if (Math.abs(dx) + Math.abs(dy) < 0.05) return;
    const feet = rig.legs.map((l) => ({ x: l.foot.position.x, y: l.foot.position.y }));
    for (const s of [rig.lowerBody, rig.upperBody, rig.head, ...rig.shoulders, ...rig.armUp, ...rig.armLo, ...rig.legs.flatMap((l) => [l.up, l.lo, l.foot])]) s.position.set(s.position.x + dx, s.position.y + dy);
    rig.legs.forEach((l, i) => {
      const at = this.fold(l.up, l.lo, feet[i].x, feet[i].y + 1, L_UP_LEG, L_LO_LEG, this.fixes[2 + i]);
      l.lo.position.set(at.kx, at.ky); l.foot.position.set(at.ex, at.ey - 1);
    });
  }

  /** Dobla un miembro para que su punta llegue ahí, con la rodilla o el codo hacia el lado que ya tenía */
  private fold(up: Sprite, lo: Sprite, x: number, y: number, l1: number, l2: number, F: Fix) {
    const A = up.position, bow = Math.sin(wrap(lo.rotation - up.rotation));
    if (!F.bend || Math.abs(bow) > 0.35) F.bend = bow > 0 ? -1 : 1;
    const k = ik(A.x, A.y, x, y, l1, l2, F.bend), a = Math.atan2(k.ky - A.y, k.kx - A.x) - Math.PI / 2, b = Math.atan2(k.ey - k.ky, k.ex - k.kx) - Math.PI / 2;
    up.rotation += wrap(a - up.rotation); lo.rotation += wrap(b - lo.rotation);
    return k;
  }

  /** Cuánto de esa pieza, así girada, queda dentro (0 = cabe) */
  private inside(s: Sprite, x: number, y: number, a: number) {
    let n = 0;
    for (const q of this.skin(s, x, y, a)) if (this.solid(q.x, q.y) && this.solid(q.x, q.y - SOFT)) n++;
    return n;
  }

  /** Lo que hay que girar una pieza para que quepa: lo menos posible, y sin cambiar de lado porque sí. way = hacia dónde no da la articulación */
  private turn(s: Sprite, x: number, y: number, was: number, stiff: number) {
    const a = s.rotation, now = this.inside(s, x, y, a);
    if (!now) return 0;
    const side = Math.sign(was) || 1;
    let best = 0, cost = now * CROWD;
    // (si no hay manera de que quepa entera, lo que compense: girar mucho para sacar un pico no merece la pena)
    for (const d of [side, -side]) for (let k = STEP; k <= MOST; k += STEP) {
      const n = this.inside(s, x, y, a + d * k), c = k * (d === side ? 1 : 2) * (d === stiff ? 2.5 : 1) + n * CROWD;
      if (c >= cost) { if (n) continue; break; }
      cost = c; best = d * k;
      if (n) continue;
      let lo = k - STEP, hi = k;
      for (let i = 0; i < 3; i++) { const m = (lo + hi) / 2; if (this.inside(s, x, y, a + d * m)) lo = m; else hi = m; }
      best = d * hi;
      break;
    }
    return best;
  }

  /** Un brazo (0, 1) o una pierna (2, 3), ya en su píxel: ni la punta ni los huesos se quedan dentro */
  limb(n: number, { rig, up, lo, end, l1, l2, soft }: Limb, dt: number) {
    // (los brazos, siempre: agazapado en una cuesta, las manos dan con ella)
    const leg = n > 1;
    if (leg && !this.on) return;
    const h = leg ? clamp(this.hold.value, 0, 1) : 1, F = this.fixes[n], A = up.position, up0 = up.rotation, lo0 = lo.rotation, E = end.position, sole = leg ? 1 : 0, L0 = lo.position, G = rig.frame(up), from = [L0, E].map((q) => ({ x: Math.round(q.x - G.ox), y: Math.round(q.y - G.oy) }));
    const w = this.way(end, E.x, E.y, end.rotation, A.x);
    const fx = ease(F.x, Math.sign(w.x) * Math.max(0, Math.abs(w.x) - soft), dt) * h, fy = ease(F.y, Math.min(0, w.y + soft), dt) * h;
    const tip = Math.abs(fx) + Math.abs(fy) > 0.1, off = { x: E.x - lo.position.x + Math.sin(lo.rotation) * l2, y: E.y - lo.position.y - Math.cos(lo.rotation) * l2 };
    if (tip) this.fold(up, lo, E.x + fx, E.y + fy + sole, l1, l2, F);
    const bow = Math.sign(Math.sin(wrap(lo.rotation - up.rotation)));
    const du = ease(F.up, this.turn(up, A.x, A.y, F.up.value, 0), dt) * h; up.rotation += du;
    // (lo que se le corrige en total cambia poco a poco: si la rodilla se da la vuelta, se ve girar)
    const most = QUICK * dt, slow = (was: number, to: number) => was + clamp(wrap(to - was), -most, most);
    up.rotation = up0 + (F.tu = slow(F.tu, wrap(up.rotation - up0)));
    const kx = A.x - Math.sin(up.rotation) * l1, ky = A.y + Math.cos(up.rotation) * l1;
    const dl = ease(F.lo, this.turn(lo, kx, ky, F.lo.value, -bow), dt) * h; lo.rotation = lo0 + (F.tl = slow(F.tl, wrap(lo.rotation + dl - lo0)));
    F.idle = tip || Math.abs(F.tu) + Math.abs(F.tl) > 0.01 ? 0 : F.idle + dt;
    if (F.idle > 0.25) { F.seat = []; return; }
    // (cada articulación, en un píxel entero, y no cambia hasta apartarse claramente)
    const seat = (i: number, x: number, y: number, was: Vec) => {      // (was = donde estaba, en su píxel: al empezar a corregir no da un paso porque sí)
      const o = F.seat[i] ??= was;
      if (Math.abs(x - o.x) > 0.8) o.x = Math.round(x);
      if (Math.abs(y - o.y) > 0.8) o.y = Math.round(y);
      return o;
    };
    const keep = tip || Math.hypot(off.x, off.y) > 4 ? 0 : 1, ex = kx - A.x + G.x, ey = ky - A.y + G.y, K = seat(0, ex, ey, from[0]), T = seat(1, ex + off.x * keep - Math.sin(lo.rotation) * l2, ey + off.y * keep - (tip ? sole : 0) + Math.cos(lo.rotation) * l2, from[1]);
    lo.position.set(G.ox + K.x, G.oy + K.y);
    E.set(G.ox + T.x, G.oy + T.y);
  }
}
export { SOFT, SOLE };
