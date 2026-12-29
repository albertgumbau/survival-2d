import { Container, type Sprite } from 'pixi.js';
import type { RotSprite } from '../render/rotsprite';
import type { World } from '../world/world';
import type { BodyState } from './character/bodyState';
import type { Toucher } from './props';
import { bleed } from './blood';
import { Crumbs } from './ghoul/crumbs';
import { clamp, smooth01 } from '../util/math';
import { rnd } from '../util/random';
import { CREATURE_CORPSE, KILL_BLOW } from '../config';

// Los bichos muertos (cochinillas, coleópteros y crías), como los ghouls: el cuerpo se desploma, se queda donde caiga, se le puede empujar y
// pegar, y al rato se consume: se agrieta, se carboniza y lo que se suelta cae a trozos (ghoul/crumbs.ts).
// Cada pieza de su dibujo es un sólido con su peso, y las bisagras las unen. Se resuelve por posiciones, a pasos cortos (XPBD). Parado, no calcula nada.

const SUB = 4, GRAVITY = 700, GRIP = 0.6, BOUNCE = 0.22;
const THUD = 170;                         // golpe contra la roca que levanta polvo (px/s)
const WASTE = 0.12;                       // cada cuánto se consume un poco más (s)

/** Una pieza. mass = lo que pesa respecto a las demás */
export interface Limb { r: RotSprite; mass: number }
/** Une la pieza b a la a por un punto de cada una (px desde su pivote, mirando a la derecha). min, max = lo que gira b respecto a a, y rest = a donde se encoge al morir; end = lo que acaba dando de sí (max, si no se dice) */
export interface Hinge { a: number; b: number; ax: number; ay: number; bx: number; by: number; min: number; max: number; rest: number; end?: number }
/** Lo que no pesa y va pegado a las piezas. at = dónde y con qué giro */
export interface Trim { r?: RotSprite; s: Sprite; at: (limb: (i: number) => Pose) => Pose }
export interface Pose { x: number; y: number; a: number }
/** Lo que queda de un bicho. meat = la carne que suelta */
export interface Remains { view: Container; touch: Toucher; m: number; limbs: Limb[]; hinges: Hinge[]; trims?: Trim[]; vx: number; vy: number; meat: number }

interface Solid {
  r: RotSprite; im: number; ii: number; cx: number; cy: number;        // inversas de masa e inercia, y su centro desde el pivote
  x: number; y: number; q: number; vx: number; vy: number; w: number; px: number; py: number; pq: number;
  hull: { x: number; y: number }[]; dx: number; dy: number;            // y el píxel en el que se dibuja, respecto al primero
  hitV: number; nx: number; ny: number;                                // el golpe más fuerte contra la roca en este paso, y hacia dónde sale
}

const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
/** Redondea sin dudar entre dos píxeles */
const hold = (cur: number, v: number) => (Math.abs(v - cur) > 0.65 ? Math.round(v) : cur);
const RING = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)]);

/** Lo abierta que está una herida: recién hecha gotea seguido, y luego de vez en cuando */
export class Wound {
  private wet = 0; private drip = 0;
  open(power: number) { this.wet = Math.min(1, this.wet + 0.35 * power); this.drip = Math.min(this.drip, 0.1); }
  /** hurt = lo malherido que está (0..1). true = toca una gota */
  leak(dt: number, hurt: number) {
    this.wet *= Math.exp(-dt / 2.5);
    const rate = hurt <= 0 ? 0 : 7 * this.wet + 0.6 * hurt;
    if (rate < 0.05 || (this.drip -= dt) > 0) return false;
    this.drip = rnd(0.6, 1.4) / rate;
    return true;
  }
}

class Corpse {
  readonly parts: Solid[]; readonly rots: RotSprite[];
  gone = 0;
  private meat = 0;
  private age = 0; private calm = 0; private kickT = 0; private thudT = 0; private wasteT = 0; private late: number[] = [];
  private slow = 0; private airT = 0;                      // s que lleva casi sin moverse (se va posando del todo), y desde que tocó algo
  private ox = 1e6; private oy = 1e6;
  private wound = new Wound();
  /** Ha muerto dentro de la carne del nido: por dónde sale antes de caer (null = está fuera) */
  private exit: { x: number; y: number } | null = null;

  constructor(readonly of: Remains, private solid: (x: number, y: number) => boolean, private wet: (x: number, y: number) => boolean) {
    const { m } = of;
    this.meat = of.meat;
    this.parts = of.limbs.map(({ r, mass }): Solid => {
      const s = r.sprite, q = r.angle, c = Math.cos(q), n = Math.sin(q), mid = r.middle, X = mid.x - s.x, Y = mid.y - s.y, cx = c * X + n * Y, cy = -n * X + c * Y;
      const hull = r.hull().map((h) => ({ x: h.x * m - cx, y: h.y - cy })), size = hull.reduce((a, h) => a + h.x * h.x + h.y * h.y, 0) / Math.max(1, hull.length);
      return { r, im: 1 / mass, ii: 1 / (mass * Math.max(3, size * 0.5)), cx, cy, x: mid.x, y: mid.y, q, vx: of.vx, vy: of.vy, w: 0, px: 0, py: 0, pq: 0, hull, dx: 1e6, dy: 1e6, hitV: 0, nx: 0, ny: 0 };
    });
    const rots = [...of.limbs.map((l) => l.r), ...(of.trims ?? []).flatMap((t) => (t.r ? [t.r] : []))];
    this.rots = rots.sort((a, b) => of.view.getChildIndex(a.sprite) - of.view.getChildIndex(b.sprite));
    const p = this.parts[0];
    if (solid(p.x, p.y)) this.exit = this.wayOut(p.x, p.y);
    this.wound.open(3);
  }

  get x() { return this.parts[0].x; }
  get y() { return this.parts[0].y; }
  get left() { return clamp(1 - (this.gone - CREATURE_CORPSE[0]) / CREATURE_CORPSE[1], 0, 1); }
  get still() { return this.calm > 0.4; }

  /** Hacia dónde queda más cerca el aire, mejor por arriba */
  private wayOut(x: number, y: number) {
    let best = Infinity, way = { x: 0, y: -1 };
    for (const [c, s] of RING) for (let d = 4; d < 170; d += 4) {
      const X = x + c * d, Y = y + s * d;
      if (this.solid(X, Y) || RING.some(([a, b]) => this.solid(X + a * 14, Y + b * 14))) continue;
      if (d + s * 24 < best) { best = d + s * 24; way = { x: c, y: s }; }
      break;
    }
    return way;
  }

  /** Un golpe en (x, y) hacia (dx, dy), de v px/s: donde da sale más deprisa y gira; lo demás va detrás, a tirones de las bisagras */
  strike(x: number, y: number, dx: number, dy: number, v: number, lift: number) {
    for (const p of this.parts) {
      const rx = x - p.x, ry = y - p.y, k = 0.6 + 0.4 * Math.exp(-(rx * rx + ry * ry) / 180);
      p.vx += dx * v * k; p.vy += dy * v * k - lift * k;
      p.w = clamp(p.w + (rx * dy - ry * dx) * v * 0.012 * k + Math.sign(dx) * v * 0.012, -14, 14);
    }
    this.calm = this.slow = 0; this.wound.open(1);
  }

  covers(x: number, y: number) { return RING.some(([a, b]) => this.rots.some((r) => r.covers(x + a * 4, y + b * 4))) || this.rots.some((r) => r.covers(x, y)); }

  /** El personaje, al pasar: corriendo lo patea, y andando lo aparta */
  private shove(dt: number, p: BodyState) {
    if ((this.kickT -= dt) > 0 || Math.abs(p.vx) < 25 || this.exit || this.age < 0.5) return;
    const hit = this.parts.filter((q) => Math.abs(q.x - p.x) < 9 && q.y > p.y - 40 && q.y < p.y + 6 && (q.x - p.x) * p.vx > -40);
    if (!hit.length) return;
    this.kickT = 0.25; this.calm = this.slow = 0;
    // (lo levanta un poco del suelo: a rastras no se mueve)
    const v = p.vx * (p.run ? 1.15 : 1), up = p.run ? rnd(80, 120) : 55;
    for (const q of this.parts) { const k = hit.includes(q) ? 1 : 0.6; q.vx += (v - q.vx) * k; q.vy -= up * k; }
  }

  update(dt: number, p: BodyState, on: Morgue) {
    if (!this.exit && this.age > 0.05) for (; this.meat > 0; this.meat--) on.onMeat?.(this.x + rnd(-3, 3), this.y - 2, this.parts[0].vx * rnd(0.35, 0.6), this.parts[0].vy * 0.4 - rnd(60, 130));      // (ya al aire libre, si ha muerto en la carne de un nido)
    this.age += dt; this.gone += dt; this.thudT -= dt; this.airT += dt;
    if (this.left > 0.3) this.shove(dt, p);
    if (this.calm <= 0.4) {
      for (let i = 0; i < SUB; i++) this.step(dt / SUB);
      let v = 0, mean = 0, hard: Solid | null = null;
      for (const q of this.parts) {
        v = Math.max(v, Math.hypot(q.vx, q.vy), Math.abs(q.w) * 6);
        mean += Math.hypot(q.vx, q.vy) / this.parts.length;
        if (q.hitV > THUD && q.hitV > (hard?.hitV ?? 0)) hard = q;
      }
      if (hard && this.thudT <= 0) {
        this.thudT = 0.15; on.onThud?.(hard.x - hard.nx * 5, hard.y - hard.ny * 5, hard.hitV);
        if (hard.hitV > THUD * 1.6 && this.age < 2) on.onBleed?.(hard.x, hard.y, hard.nx, hard.ny, 0.4);        // (y se deja sangre en ella)
      }
      this.slow = mean < 30 && this.airT < 0.15 ? this.slow + dt : 0;
      // Se duerme cuando deja de moverse de verdad (o si no hay manera, al rato)
      this.calm = !this.exit && this.slow > 0.3 && (v < 16 || this.slow > 1.5) ? this.calm + dt : 0;
      if (this.still) for (const q of this.parts) q.vx = q.vy = q.w = 0;
      this.place();
    }
    if (this.wound.leak(dt, this.gone < CREATURE_CORPSE[0] ? 1 : 0)) { const q = this.parts[0]; on.onBleed?.(q.x + rnd(-3, 3), q.y + rnd(-2, 2), q.vx * 0.35, q.vy * 0.35, 0); }
    const t = this.of.touch, a = this.parts[0], none = this.left < 0.3;
    t.x = a.x; t.y = none ? -1e7 : a.y; t.vx = a.vx; t.vy = a.vy;
    t.parts.forEach((o, i) => { const q = this.parts[i] ?? a; o.x = q.x; o.y = none ? -1e7 : q.y; });
    this.consume(dt, on);
  }

  private consume(dt: number, on: Morgue) {
    if (this.left >= 1 || (this.wasteT -= dt) > 0) return;
    this.wasteT = WASTE;
    if (!this.late.length) {
      const ys = this.rots.map((r) => r.middle.y), low = Math.max(...ys), tall = Math.max(8, low - Math.min(...ys));
      this.late = ys.map((y) => 0.2 * (1 - (low - y) / tall));
    }
    const k = 1 - this.left;
    this.rots.forEach((r, i) => { if (!r.sprite.visible) return; const q = r.erode(clamp((k - this.late[i]) / 0.75, 0, 1)); if (q && Math.random() < 0.6) on.onAsh?.(q.x, q.y); });
    (this.of.trims ?? []).forEach((t, i) => { if (!t.r && k > 0.1 + 0.5 * ((i * 0.618) % 1)) t.s.visible = false; });
    if (this.still) on.crumbs.shed(this.rots, this.x, this.y); else on.crumbs.forget();
  }

  // ── El cuerpo ──
  private step(h: number) {
    const { parts } = this, { m, hinges } = this.of, soft = this.age < 0.18, damp = Math.exp(-h * (this.slow > 0 ? 9 + 30 * this.slow : this.age > 1.5 ? 2.2 : 0.5)), shut = smooth01((this.age - 0.2) / 0.9);
    for (const p of parts) {
      const wet = this.wet(p.x, p.y);
      if (this.exit) { const k = 1 - Math.exp(-h / 0.12); p.vx += (this.exit.x * 210 - p.vx) * k; p.vy += (this.exit.y * 210 - p.vy) * k; } else p.vy += GRAVITY * (wet ? 0.3 : 1) * h;
      const d = wet ? Math.exp(-h * 5) : damp, v = Math.hypot(p.vx, p.vy), top = v > 620 ? 620 / v : 1;
      p.vx *= d * top; p.vy *= (wet ? d : 1) * top; p.w = clamp(p.w * d, -20, 20);
      p.px = p.x; p.py = p.y; p.pq = p.q; p.hitV = 0;
      p.x += p.vx * h; p.y += p.vy * h; p.q += p.w * h;
    }
    const curl = 0.02 * smooth01((this.age - 0.35) / 1.2);                 // (las patas se encogen poco a poco, como a los insectos)
    for (let pass = 0; pass < 2; pass++) {
      for (const j of hinges) {
        const a = parts[j.a], b = parts[j.b], ca = Math.cos(a.q), sa = Math.sin(a.q), cb = Math.cos(b.q), sb = Math.sin(b.q);
        const lx = j.ax * m - a.cx, ly = j.ay - a.cy, kx = j.bx * m - b.cx, ky = j.by - b.cy;
        const rx = ca * lx - sa * ly, ry = sa * lx + ca * ly, ux = cb * kx - sb * ky, uy = sb * kx + cb * ky;
        const dx = b.x + ux - a.x - rx, dy = b.y + uy - a.y - ry, d = Math.hypot(dx, dy);
        if (d > 1e-4) {
          const nx = dx / d, ny = dy / d, ra = rx * ny - ry * nx, rb = ux * ny - uy * nx, l = (soft ? Math.min(d, 90 * h) : d) / (a.im + b.im + a.ii * ra * ra + b.ii * rb * rb);
          a.x += nx * l * a.im; a.y += ny * l * a.im; a.q += a.ii * ra * l;
          b.x -= nx * l * b.im; b.y -= ny * l * b.im; b.q -= b.ii * rb * l;
        }
        const rel = wrap(b.q - a.q) * m, max = j.max + ((j.end ?? j.max) - j.max) * shut, over = rel > max ? rel - max : rel < j.min ? rel - j.min : 0;
        const fix = (over * (soft ? 0.05 : 0.5) + (over ? 0 : (rel - j.rest) * curl)) * m / (a.ii + b.ii);
        a.q += fix * a.ii; b.q -= fix * b.ii;
      }
      if (!this.exit) for (const p of parts) this.touch(p, h);
    }
    for (const p of parts) {
      p.vx = (p.x - p.px) / h; p.vy = (p.y - p.py) / h; p.w = (p.q - p.pq) / h;
      if (p.hitV > 110) { p.vx += p.nx * p.hitV * BOUNCE; p.vy += p.ny * p.hitV * BOUNCE; }
    }
    // Las bisagras rozan: el cuerpo es flojo, no un muelle
    const rub = 1 - Math.exp(-h / 0.07);
    for (const { a: i, b: k } of hinges) { const a = parts[i], b = parts[k], w = (a.w / a.ii + b.w / b.ii) / (1 / a.ii + 1 / b.ii); a.w += (w - a.w) * rub; b.w += (w - b.w) * rub; }
    if (this.exit && (this.age > 1.4 || !parts.some((p) => this.solid(p.x, p.y) || p.hull.some((q) => { const c = Math.cos(p.q), s = Math.sin(p.q); return this.solid(p.x + c * q.x - s * q.y, p.y + s * q.x + c * q.y); })))) this.exit = null;
  }

  /** Saca de la roca los puntos que se han metido, con su rozamiento */
  private touch(p: Solid, h: number) {
    const c0 = Math.cos(p.pq), s0 = Math.sin(p.pq);
    for (const o of p.hull) {
      const c = Math.cos(p.q), s = Math.sin(p.q), rx = c * o.x - s * o.y, ry = s * o.x + c * o.y, x = p.x + rx, y = p.y + ry;
      if (!this.solid(x, y)) continue;
      let nx = 0, ny = 0;
      for (const [a, b] of RING) for (const r of [2.5, 5]) if (this.solid(x + a * r, y + b * r)) { nx -= a; ny -= b; }
      let l = Math.hypot(nx, ny);
      if (l < 0.5) { nx = p.x - x; ny = p.y - y - 0.01; l = Math.hypot(nx, ny); }
      nx /= l; ny /= l;
      let deep = 0.5;
      while (deep < 7 && this.solid(x + nx * deep, y + ny * deep)) deep += 0.5;
      const mx = x - (p.px + c0 * o.x - s0 * o.y), my = y - (p.py + s0 * o.x + c0 * o.y), into = Math.max(0, -(mx * nx + my * ny));
      if (into / h > p.hitV) { p.hitV = into / h; p.nx = nx; p.ny = ny; }
      // (lo que ya estaba dentro sale despacio: de golpe, saldría disparado)
      const out = Math.min(deep - 0.25, into + 45 * h), rn = rx * ny - ry * nx, f = out / (p.im + p.ii * rn * rn), press = Math.min(1, into / out);        // press = lo que de verdad aprieta: solo eso roza
      const tx = -ny, ty = nx, rt = rx * ty - ry * tx, g = clamp(-(mx * tx + my * ty) / (p.im + p.ii * rt * rt), -f * press * GRIP, f * press * GRIP);
      const k = 1 - press;                               // (y sin coger velocidad por ello: temblaría)
      p.x += (nx * f + tx * g) * p.im; p.y += (ny * f + ty * g) * p.im; p.q += p.ii * (rn * f + rt * g);
      p.px += nx * f * k * p.im; p.py += ny * f * k * p.im; p.pq += p.ii * rn * f * k;
      this.airT = 0;
    }
  }

  // ── Dibujo ──
  private pivot(i: number): Pose { const p = this.parts[i], c = Math.cos(p.q), s = Math.sin(p.q); return { x: p.x - c * p.cx + s * p.cy, y: p.y - s * p.cx - c * p.cy, a: p.q }; }
  /** Todas se redondean respecto a la primera: así pasan de píxel a la vez y no bailan entre ellas */
  place() {
    const { m, trims } = this.of, o = this.pivot(0);
    this.ox = hold(this.ox, o.x); this.oy = hold(this.oy, o.y);
    this.parts.forEach((p, i) => {
      const at = this.pivot(i), s = p.r.sprite;
      p.dx = hold(p.dx, at.x - o.x); p.dy = hold(p.dy, at.y - o.y);
      s.position.set(this.ox + p.dx, this.oy + p.dy); s.scale.x = m; s.rotation = at.a;
      p.r.apply();
    });
    for (const t of trims ?? []) {
      const at = t.at((i) => { const p = this.parts[i]; return { x: this.ox + p.dx, y: this.oy + p.dy, a: p.q }; });
      if (t.r) { t.s.position.set(Math.round(at.x), Math.round(at.y)); t.s.scale.x = m; t.s.rotation = at.a; t.r.apply(); } else t.s.position.set(Math.floor(at.x), Math.floor(at.y));
    }
  }
}

/** Los muertos de una capa de bichos, y sus trozos */
export class Morgue {
  readonly container = new Container();
  readonly crumbs: Crumbs;
  onBleed: ((x: number, y: number, dx: number, dy: number, power: number) => void) | null = null;
  onAsh: ((x: number, y: number) => void) | null = null;
  onThud: ((x: number, y: number, v: number) => void) | null = null;
  /** Suelta un trozo de carne, que sale con esa velocidad */
  onMeat: ((x: number, y: number, vx: number, vy: number) => void) | null = null;
  /** ¿Hay agua ahí? */
  wet: (x: number, y: number) => boolean = () => false;
  readonly list: Corpse[] = [];

  /** touchers = donde se apuntan, para que los sigan notando los props */
  constructor(private world: World, private touchers: Toucher[], private solid: (x: number, y: number) => boolean) {
    this.crumbs = new Crumbs(world);
    this.crumbs.onAsh = (x, y) => this.onAsh?.(x, y);
    this.container.addChild(this.crumbs.container);
  }

  /** Acaba de morir de un golpe en (x, y) hacia (dx, dy), de fuerza `force`. Su dibujo pasa a ser cosa de aquí. heavy = lo que le cuesta salir volando (1 = normal) */
  take(of: Remains, x: number, y: number, dx: number, dy: number, force: number, heavy = 1) {
    const cut = bleed(of.limbs.map((l) => l.r), x, y, dx, dy, KILL_BLOW.blood), c = new Corpse(of, this.solid, (a, b) => this.wet(a, b));
    c.strike(cut.x, cut.y, dx, dy, Math.min(520, force * KILL_BLOW.speed) / heavy, KILL_BLOW.lift / Math.sqrt(heavy));
    this.list.push(c);
    this.container.addChildAt(of.view, this.container.children.length - 1);                          // (los trozos, por delante)
    c.place();
    this.onBleed?.(cut.x, cut.y, dx, dy, KILL_BLOW.blood);
  }

  /** Un puñetazo a un muerto */
  hitAt(x: number, y: number, dx: number, dy: number, force: number) {
    const c = this.list.find((o) => o.left > 0.3 && o.gone > 0.15 && o.covers(x, y));
    if (!c) return false;
    const cut = bleed(c.rots, x, y, dx, dy, 1);
    c.strike(x, y, dx, dy, force * 1.1, 70);
    this.onBleed?.(cut.x, cut.y, dx, dy, 0.6);
    return true;
  }

  /** far = a más distancia de (cx, cy) que esto, se olvidan (px) */
  update(dt: number, p: BodyState, cx: number, cy: number, far: number) {
    this.crumbs.update(dt, p);
    for (const c of [...this.list]) {
      if (this.world.isLoadedNear(c.x, c.y, 40)) c.update(dt, p, this);
      if (c.left > 0 && Math.abs(c.x - cx) < far && Math.abs(c.y - cy) < far) continue;
      this.list.splice(this.list.indexOf(c), 1); this.touchers.splice(this.touchers.indexOf(c.of.touch), 1);
      for (const r of c.rots) r.dispose();
      c.of.view.destroy({ children: true });
      this.crumbs.forget();
    }
  }
}
