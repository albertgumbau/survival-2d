import { Assets, Container, Texture } from 'pixi.js';
import { GRAVITY, ITEMS, ITEM_DEFS, ItemKind } from '../config';
import { Shape, SoftSprite, bend } from '../render/softSprite';
import { isGround } from '../world/tiles';
import type { World } from '../world/world';
import type { Toucher } from './props';
import { clamp } from '../util/math';
import { rnd } from '../util/random';

// Las cosas que se cogen con el ratón. Cada una es un sólido con su contorno: cae, rueda, rebota y se posa; parada, no calcula nada.
// Cogida, la mano tira de ella por el punto por el que se cogió, y gira según hacia dónde y lo deprisa que se la lleve.
// Las blandas además se deforman: lo que está lejos de donde se las sujeta (la mano, o el suelo) se queda atrás y vuelve temblando.

type Vec = { x: number; y: number };
const RING = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)]);
/** Redondea sin dudar entre dos píxeles */
const hold = (cur: number, v: number) => (Math.abs(v - cur) > 0.65 ? Math.round(v) : cur);

export class Item {
  vx = 0; vy = 0; w = 0; q = rnd(0, 6.28);
  /** Se ha metido en una casa con el personaje (por fuera, las casas son macizas) */
  inside = false;
  held = false;
  readonly art: SoftSprite;
  readonly shape: Shape = { a: 0, b: 0, dx: 0, dy: 0, gx: 0, gy: 0 };
  readonly touch: Toucher;
  private speed = { a: 0, b: 0, dx: 0, dy: 0 };             // lo deprisa que se deforma
  private hull: Vec[];
  private grip: Vec = { x: 0, y: 0 };                       // por dónde está cogida, sin girar
  private rest = { x: 0, y: 0, q: 0 };                      // dónde lleva parada un rato
  ground = { t: 9, x: 0, y: 0 };                    // s desde que tocó algo, y hacia dónde le queda
  private pin = 0;                                          // s que lleva clavada
  private press = 0;                                        // lo apretada que la tiene la mano contra algo (0..1)
  private slow = 0; private calm = 0; private stuck = 0; private thudT = 0;
  private hit = { v: 0, x: 0, y: 0 };

  constructor(readonly kind: ItemKind, texture: Texture, public x: number, public y: number) {
    this.art = new SoftSprite(texture);
    this.hull = this.art.hull();
    this.touch = { x, y, vx: 0, vy: 0, parts: [{ x, y, r: this.art.radius * 0.7 }] };
    this.art.sprite.position.set(Math.round(x), Math.round(y));
    this.art.paint(this.q, this.shape);
  }

  get def() { return ITEM_DEFS[this.kind]; }
  get asleep() { return this.calm > 0.1; }
  wake() { this.calm = this.slow = 0; }

  grab(at: Vec) {
    const c = Math.cos(this.q), s = Math.sin(this.q), X = at.x - this.x, Y = at.y - this.y, k = Math.min(1, this.art.radius * 0.8 / (Math.hypot(X, Y) || 1));
    this.grip = { x: (c * X + s * Y) * k, y: (-s * X + c * Y) * k };
    this.held = true; this.wake();
  }
  drop(v: Vec) {
    this.held = false; this.wake();
    const k = Math.min(1, ITEMS.throwMax / (Math.hypot(v.x, v.y) || 1));
    this.vx = v.x * k; this.vy = v.y * k;
  }

  /** La mano la tiene clavada contra algo */
  get pinned() { return this.pin > 0.1; }
  /** Dónde queda su centro respecto a la mano que la tiene cogida */
  get hang(): Vec {
    const c = Math.cos(this.q), s = Math.sin(this.q), g = this.grip;
    return { x: s * g.y - c * g.x, y: -s * g.x - c * g.y };
  }

  /** En la mano del personaje: va donde le digan, y solo tiembla */
  carry(dt: number, x: number, y: number, q: number) {
    if (dt <= 0) return;
    const { vx, vy } = this, k = Math.hypot(x - this.x, y - this.y) > 40 ? 0 : 1, h = dt / 4;      // (si aparece en otro sitio, no es un tirón)
    this.vx = (x - this.x) / dt * k; this.vy = (y - this.y) / dt * k; this.x = x; this.y = y; this.q = q; this.held = true;
    if (this.def.soft) for (let i = 0; i < 4; i++) this.wobble(h, (this.vx - vx) / 4, (this.vy - vy) / 4, this.def.soft * 0.6, this.shape, this.art.radius);
    this.art.paint(q, this.shape);
  }

  /** hand = dónde está la mano, si la tiene cogida */
  update(dt: number, solid: (x: number, y: number) => boolean, wet: boolean, hand: Vec | null, thud: (x: number, y: number, v: number) => void) {
    const n = clamp(Math.ceil(Math.hypot(this.vx, this.vy) * dt / 2.5), 4, 24), h = dt / n;
    let hard = 0;
    for (let i = 0; i < n; i++) { this.step(h, solid, wet, hand); hard = Math.max(hard, this.hit.v); }
    this.thudT -= dt;
    if (hard > ITEMS.thud && this.thudT <= 0) { this.thudT = 0.2; thud(this.x - this.hit.x * 5, this.y - this.hit.y * 5, hard); }
    // Metida en la roca del todo: sale por donde antes haya aire
    this.stuck = solid(this.x, this.y) ? this.stuck + dt : 0;
    if (this.stuck > 0.25) this.free(solid);
    const m = this.shape, d = this.speed, p0 = this.rest, R = this.art.radius;
    // Quieta es no haberse apartado de su sitio en un rato (la velocidad no vale: en un montón, la caída la empuja en cada paso)
    if (this.held || this.ground.t > 0.12 || Math.hypot(this.x - p0.x, this.y - p0.y) > 2.5 || Math.abs(this.q - p0.q) * R > 2.5) { this.rest = { x: this.x, y: this.y, q: this.q }; this.slow = 0; } else this.slow += dt;
    const still = this.slow > 0.4 && (this.slow > 1.5 || Math.hypot(d.dx, d.dy) < 5 && Math.hypot(d.a, d.b) * R < 5);
    this.calm = still ? this.calm + dt : 0;
    if (this.asleep) { this.vx = this.vy = this.w = 0; d.a = d.b = d.dx = d.dy = 0; }
    this.art.paint(this.q, m);
    const t = this.touch, p = t.parts[0];
    t.x = p.x = this.x; t.y = p.y = this.y; t.vx = this.vx; t.vy = this.vy;
  }

  private step(h: number, solid: (x: number, y: number) => boolean, wet: boolean, hand: Vec | null) {
    const { shape: m, def } = this, R = this.art.radius, was = { x: this.vx, y: this.vy };
    let fall = 0;
    if (hand && this.held) {
      const c = Math.cos(this.q), s = Math.sin(this.q), gx = c * this.grip.x - s * this.grip.y, gy = s * this.grip.x + c * this.grip.y;
      let X = (hand.x - gx - this.x) / ITEMS.pull, Y = (hand.y - gy - this.y) / ITEMS.pull;
      const top = Math.min(1, 2400 / (Math.hypot(X, Y) || 1)), k = 1 - Math.exp(-h / (0.01 * def.mass));
      X *= top; Y *= top;
      // Con roca en medio, la mano solo la apoya: ni la aplasta ni la hace girar, y solo resbala si tira más de lado que hacia dentro
      const o = this.ground, r = Math.hypot(o.x, o.y), into = r > 1 ? (X * o.x + Y * o.y) / r : 0, on = o.t < (this.pin > 0.1 ? 0.4 : 0.05) && into > 0;      // (clavada, apenas la roza: un rato sin tocar no es soltarse)
      this.press = on ? this.press + (1 - this.press) * (1 - Math.exp(-h / 0.015)) : into < 0 ? 0 : this.press * Math.exp(-h / 0.06);
      if (!on) this.pin = 0;
      if (this.press > 0.01) {
        const nx = o.x / r, ny = o.y / r, ix = X - nx * into, iy = Y - ny * into, side = Math.hypot(ix, iy) || 1, slide = Math.min(160, Math.max(0, side - into * (this.pinned ? 1.3 : 0.7))) / side, lean = Math.min(into, 12), p = this.press;
        X += (ix * slide + nx * lean - X) * p; Y += (iy * slide + ny * lean - Y) * p;
        this.pin = slide === 0 && p > 0.8 ? this.pin + h : 0;
      }
      this.vx += (X - this.vx) * k; this.vy += (Y - this.vy) * k;
      // El giro: lo que cuelga de la mano se queda atrás. Cogida por el centro, como si se cogiera algo más arriba
      const turn = clamp((gx * this.vy - (gy - R * 0.7) * this.vx) * ITEMS.turn / def.mass, -16, 16);
      this.w += (turn * (1 - this.press) - this.w) * (1 - Math.exp(-h / (0.08 - 0.065 * this.press)));
    } else {
      this.press = this.pin = 0;
      fall = GRAVITY * (wet ? 0.25 : 1) * h;
      const d = Math.exp(-h * (wet ? 4 : this.slow > 0 ? 6 + 25 * this.slow : 0.25)), spin = Math.exp(-h * (wet ? 4 : this.ground.t < 0.05 ? 3 + 30 * this.slow : 0.4));
      this.vx *= d; this.vy = this.vy * d + fall; this.w *= spin;
    }
    const px = this.x, py = this.y, pq = this.q;
    this.x += this.vx * h; this.y += this.vy * h; this.q += this.w * h;
    this.ground.t += h; this.hit.v = 0;
    const lost = this.touchRock(px, py, pq, h, solid);
    if (this.pin > 0.1) { const k = Math.max(0.15, 1 - (this.pin - 0.1) / 0.25); this.x = px + (this.x - px) * k; this.y = py + (this.y - py) * k; this.q = pq + (this.q - pq) * k; }      // (clavada: se va quedando quieta)
    if (lost) {
      this.vx = (this.x - lost.x) / h; this.vy = (this.y - lost.y) / h; this.w = clamp((this.q - lost.q) / h, -25, 25);
      if (this.hit.v > 90) { this.vx += this.hit.x * this.hit.v * def.bounce; this.vy += this.hit.y * this.hit.v * def.bounce; }
    }
    if (this.pinned) { this.vx = this.vy = this.w = this.hit.v = 0; was.x = was.y = 0; }
    if (def.soft) this.wobble(h, this.vx - was.x, this.vy - was.y - fall, def.soft, m, R);
  }

  /** ax, ay = lo que ha cambiado su velocidad en este paso (sin contar la caída, que tira de todo por igual) */
  private wobble(h: number, ax: number, ay: number, soft: number, m: Shape, R: number) {
    const d = this.speed, down = this.ground.t < 0.05 || this.pinned;
    // De dónde se la sujeta: de la mano, de lo que toca, o de ninguna parte
    const c = Math.cos(this.q), s = Math.sin(this.q), kg = 1 - Math.exp(-h / (this.held ? 0.02 : down ? 0.05 : 0.25));
    const g = this.held ? { x: c * this.grip.x - s * this.grip.y, y: s * this.grip.x + c * this.grip.y } : down ? this.ground : { x: 0, y: 0 };
    m.gx += (g.x - m.gx) * kg; m.gy += (g.y - m.gy) * kg;
    // Lo de lejos sigue como iba, y vuelve como un muelle
    const k = ITEMS.wobble ** 2, rub = 2 * ITEMS.calm * ITEMS.wobble * (1 + 3 * this.slow);
    d.dx += -ax * soft - (k * m.dx + rub * d.dx) * h; d.dy += -ay * soft - (k * m.dy + rub * d.dy) * h;
    m.dx += d.dx * h; m.dy += d.dy * h;
    const l = Math.hypot(m.dx, m.dy), most = R * 0.55;
    if (l > most) { const f = most / l, v = (d.dx * m.dx + d.dy * m.dy) / (l * l); m.dx *= f; m.dy *= f; if (v > 0) { d.dx -= v * m.dx; d.dy -= v * m.dy; } }
    // Se estira hacia donde va, se chafa contra lo que choca y, posada, se desparrama un poco
    const v = Math.hypot(this.vx, this.vy), long = Math.min(0.2, v / 3500) * soft * 2, i = v > 1 ? 1 / (v * v) : 0, n = this.hit;
    let A = long * (this.vx ** 2 - this.vy ** 2) * i, B = long * 2 * this.vx * this.vy * i;
    if (down) { const o = this.ground, r = Math.hypot(o.x, o.y) || 1; A -= 0.14 * soft * (o.x * o.x - o.y * o.y) / (r * r); B -= 0.14 * soft * 2 * o.x * o.y / (r * r); }
    if (n.v > 40) { const q = n.v * 0.035 * soft; d.a -= q * (n.x * n.x - n.y * n.y); d.b -= q * 2 * n.x * n.y; }
    const K = (ITEMS.wobble * 1.25) ** 2, D = rub * 1.25;
    d.a += (K * (A - m.a) - D * d.a) * h; d.b += (K * (B - m.b) - D * d.b) * h;
    m.a += d.a * h; m.b += d.b * h;
    const e = Math.hypot(m.a, m.b);
    if (e > 0.34) { m.a *= 0.34 / e; m.b *= 0.34 / e; d.a *= 0.5; d.b *= 0.5; }
  }

  /** Saca de la roca los puntos que se han metido, con su rozamiento (como los cadáveres: corpse.ts). Devuelve de dónde hay que contar la velocidad */
  private touchRock(px: number, py: number, pq: number, h: number, solid: (x: number, y: number) => boolean) {
    const m = this.shape, R = this.art.radius, im = 1, ii = 1 / (R * R * 0.4), from = { x: px, y: py, q: pq }, c0 = Math.cos(pq), s0 = Math.sin(pq);
    let any = false;
    for (const o of this.hull) {
      const r = bend(o.x, o.y, Math.cos(this.q), Math.sin(this.q), m, R), x = this.x + r.x, y = this.y + r.y;
      if (!solid(x, y)) continue;
      let nx = 0, ny = 0;
      for (const [a, b] of RING) for (const e of [2.5, 5]) if (solid(x + a * e, y + b * e)) { nx -= a; ny -= b; }
      let l = Math.hypot(nx, ny);
      if (l < 0.5) { nx = this.x - x; ny = this.y - y - 0.01; l = Math.hypot(nx, ny); }
      nx /= l; ny /= l;
      let deep = 0.5;
      while (deep < 7 && solid(x + nx * deep, y + ny * deep)) deep += 0.5;
      const r0 = bend(o.x, o.y, c0, s0, m, R), mx = x - from.x - r0.x, my = y - from.y - r0.y, into = Math.max(0, -(mx * nx + my * ny));
      if (into / h > this.hit.v) { this.hit.v = into / h; this.hit.x = nx; this.hit.y = ny; }
      const out = Math.min(deep - 0.25, into + 45 * h), rn = r.x * ny - r.y * nx, f = out / (im + ii * rn * rn), press = Math.min(1, into / out);
      const tx = -ny, ty = nx, rt = r.x * ty - r.y * tx, g = clamp(-(mx * tx + my * ty) / (im + ii * rt * rt), -f * press * 0.6, f * press * 0.6), k = 1 - press;
      this.x += nx * f + tx * g; this.y += ny * f + ty * g; this.q += ii * (rn * f + rt * g);
      from.x += nx * f * k; from.y += ny * f * k; from.q += ii * rn * f * k;
      const e = this.pinned ? 0 : this.ground.t > 0.1 ? 1 : 0.06;                      // (suavizado: apoya en varios puntos a ratos)
      this.ground.t = 0; this.ground.x += (r.x - this.ground.x) * e; this.ground.y += (r.y - this.ground.y) * e;
      any = true;
    }
    return any ? from : null;
  }

  private free(solid: (x: number, y: number) => boolean) {
    this.stuck = 0;
    for (let d = 3; d < 90; d += 3) for (let i = 0; i < 12; i++) {
      const [a, b] = RING[(9 + (i % 2 ? -1 : 1) * Math.ceil(i / 2) + 12) % 12], X = this.x + a * d, Y = this.y + b * d;      // (primero, hacia arriba)
      if (solid(X, Y) || RING.some(([e, f]) => solid(X + e * 5, Y + f * 5))) continue;
      this.x = X; this.y = Y; this.vx = this.vy = 0;
      return;
    }
  }
}

export class Items {
  /** Las que están por el mundo, y la que se lleva en la mano (esa va delante de todo y a la finura de la pantalla, como el ratón) */
  readonly container = new Container();
  readonly hand = new Container();
  readonly list: Item[] = [];
  readonly touchers: Toucher[] = [];
  /** La que está bajo el ratón, y la que se tiene cogida */
  over: Item | null = null;
  held: Item | null = null;
  /** La última que se cogió: sigue delante hasta que se coge otra */
  front: Item | null = null;
  onThud: ((x: number, y: number, v: number) => void) | null = null;
  wet: (x: number, y: number) => boolean = () => false;
  indoors: () => boolean = () => false;
  /** Atascada contra algo: su borde se suelta y sigue con la mano. (x, y) = dónde se dibuja; k = lo suelto que va (0 = en su sitio) */
  readonly ghost = { on: false, k: 0, x: 0, y: 0 };
  private hang: Vec = { x: 0, y: 0 }; private left: Vec = { x: 0, y: 0 }; private jam = 0;
  private track: { x: number; y: number; t: number }[] = [];         // por dónde ha pasado la mano hace nada
  private time = 0;
  private at: Vec | null = null;

  static async create(world: World) {
    const tex = {} as Record<ItemKind, Texture>;
    await Promise.all((Object.keys(ITEM_DEFS) as ItemKind[]).map(async (k) => { tex[k] = await Assets.load<Texture>(ITEM_DEFS[k].art); }));
    return new Items(world, tex);
  }
  private constructor(private world: World, readonly tex: Record<ItemKind, Texture>) {}

  add(kind: ItemKind, x: number, y: number, vx = 0, vy = 0, w = 0) {
    const it = new Item(kind, this.tex[kind], x, y);
    it.vx = vx; it.vy = vy; it.w = w;
    this.list.push(it); this.container.addChild(it.art.sprite);
    if (this.list.length > ITEMS.most) this.remove(this.list.find((o) => o !== this.held && o !== this.front)!);
    return it;
  }
  /** Las que se apoyaban en ella caen */
  private stir(it: Item) { for (const o of this.list) if (Math.hypot(o.x - it.x, o.y - it.y) < 45) o.wake(); }
  remove(it: Item) {
    this.list.splice(this.list.indexOf(it), 1);
    this.stir(it);
    if (this.held === it) this.held = null;
    if (this.front === it) { this.front = null; this.ghost.on = false; this.ghost.k = 0; }
    if (this.over === it) this.over = null;
    it.art.sprite.destroy(); it.art.dispose();
  }

  /** Coge la que haya bajo el ratón (o esa, por ahí). false = no hay ninguna */
  grab(it = this.over, at = this.at) {
    if (!it || !at) return false;
    this.at = at;
    if (this.front && this.front !== it) this.container.addChild(this.front.art.sprite);
    this.held = this.front = it;
    this.hand.addChild(it.art.sprite);
    this.ghost.on = false; this.ghost.k = this.jam = 0;
    it.grab(at); this.track.length = 0;
    this.stir(it);
    return true;
  }

  /** La suelta con la velocidad que llevaba la mano */
  release() {
    if (!this.held) return;
    const a = this.track[0], b = this.track.at(-1), t = a && b ? b.t - a.t : 0;
    this.held.drop(t > 0.01 ? { x: (b!.x - a.x) / t, y: (b!.y - a.y) / t } : { x: this.held.vx, y: this.held.vy });
    this.held = null;
  }

  private solidFor = (it: Item) => {
    const open = it.inside || this.indoors();
    return (x: number, y: number) => isGround(this.world.getTile(x, y)) || !open && this.world.inHouse(x, y);
  };

  /** at = dónde apunta el ratón, en el mundo (null = no hay ratón, o no toca) */
  update(dt: number, at: Vec | null) {
    dt = Math.min(dt, 1 / 30);
    this.at = at; this.time += dt;
    if (this.held && (!at || !this.world.isLoadedNear(this.held.x, this.held.y, 24))) this.release();
    if (at) { this.track.push({ ...at, t: this.time }); while (this.track[0].t < this.time - 0.07) this.track.shift(); } else this.track.length = 0;
    this.touchers.length = 0;
    const indoors = this.indoors();
    for (const it of this.list) {
      if (!this.world.isLoadedNear(it.x, it.y, 24)) continue;
      const home = this.world.inHouse(it.x, it.y);
      it.inside = home && (it.inside || indoors);
      if (it.asleep) continue;
      it.update(dt, this.solidFor(it), this.wet(it.x, it.y), it.held ? at : null, (x, y, v) => this.onThud?.(x, y, v));
      this.touchers.push(it.touch);
    }
    this.crowd();
    this.over = this.held ?? this.under(at, indoors);
    this.slip(dt, at);
  }

  /** ¿Se ha quedado atrás por algo que hay en medio? (Solo por ir deprisa no cuenta: tiene que estar tocándolo) */
  private slip(dt: number, at: Vec | null) {
    const { held: it, ghost: g } = this, was = g.on;
    if (it && at) {
      const h = it.hang, far = Math.hypot(at.x + h.x - it.x, at.y + h.y - it.y);
      this.jam = far > ITEMS.slip && (it.ground.t < 0.04 || it.pinned) ? this.jam + dt : 0;
      g.on = was ? far > 4 : this.jam > 0.08;
      if (g.on && !was) this.hang = h;
    } else { g.on = false; this.jam = 0; }
    g.k += ((g.on ? 1 : 0) - g.k) * (1 - Math.exp(-dt / 0.045));
    if (!g.on && g.k < 0.03) g.k = 0;
  }

  /** Entre ellas se apartan */
  private crowd() {
    const { list } = this;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.asleep && b.asleep) continue;
      const dx = b.x - a.x, dy = b.y - a.y, near = (a.art.radius + b.art.radius) * 0.66, d = Math.hypot(dx, dy);
      if (d >= near) continue;
      const nx = d > 0.01 ? dx / d : 0, ny = d > 0.01 ? dy / d : -1, close = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny, knock = close > 25 || a.held || b.held;
      if (knock) { a.wake(); b.wake(); }
      // (una dormida que no se entera es como roca, y la de la mano tampoco se aparta)
      const ia = a.held || a.asleep ? 0 : 1 / a.def.mass, ib = b.held || b.asleep ? 0 : 1 / b.def.mass, all = ia + ib;
      // Lo de debajo hace de suelo
      for (const [o, k] of [[a, 1], [b, -1]] as const) if (ny * k > 0.3 && o.ground.t > 0.02) { o.ground.t = 0; o.ground.x = nx * k * o.art.radius; o.ground.y = ny * k * o.art.radius; }
      const push = (near - d) * 0.2 / all, hit = Math.max(0, close) * (close > 60 ? 1.2 : 1) / all;
      a.x -= nx * push * ia; a.y -= ny * push * ia; b.x += nx * push * ib; b.y += ny * push * ib;
      if (!knock) for (const o of [a, b]) if (!o.asleep) { o.vx *= 0.85; o.w *= 0.8; }                                 // (amontonadas, se frenan unas a otras)
      a.vx -= nx * hit * ia; a.vy -= ny * hit * ia; b.vx += nx * hit * ib; b.vy += ny * hit * ib;
    }
  }

  /** Las que pisa el ratón yendo de un punto a otro (deprisa, entre un fotograma y el siguiente se saltaría alguna) */
  along(a: Vec, b: Vec) {
    const out = new Set<Item>(), n = Math.min(200, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4)), indoors = this.indoors();
    for (let i = 0; i <= n; i++) { const k = n ? i / n : 1, it = this.under({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, indoors); if (it) out.add(it); }
    return out;
  }

  private under(at: Vec | null, indoors: boolean) {
    if (!at) return null;
    let best: Item | null = null, near = Infinity;
    for (const it of this.list) {
      const d = Math.hypot(it.x - at.x, it.y - at.y);
      if (d > it.art.radius + 6 || d >= near || !indoors && this.world.inHouse(it.x, it.y)) continue;
      if (!it.art.covers(at.x, at.y) && !RING.some(([a, b]) => it.art.covers(at.x + a * ITEMS.reach, at.y + b * ITEMS.reach))) continue;
      best = it; near = d;
    }
    return best;
  }

  /** at = dónde ha quedado el ratón al mover la cámara: la que se lleva va con él, y no un fotograma por detrás */
  draw(x: number, y: number, w: number, h: number, at: Vec | null) {
    for (const it of this.list) {
      const s = it.art.sprite;
      s.visible = it.x > x - 32 && it.x < x + w + 32 && it.y > y - 32 && it.y < y + h + 32;
      if (it.held && at && this.at) { const k = 1 - this.ghost.k; s.position.set(it.x + (at.x - this.at.x) * k, it.y + (at.y - this.at.y) * k); }
      else s.position.set(hold(s.x, it.x), hold(s.y, it.y));
    }
    const g = this.ghost, s = this.front?.art.sprite;
    if (this.held && at) this.left = at;                              // (al soltarla, el borde vuelve con ella desde donde estaba)
    if (s && g.k > 0) { g.x = s.x + (this.left.x + this.hang.x - s.x) * g.k; g.y = s.y + (this.left.y + this.hang.y - s.y) * g.k; }
  }
}
