import { GHOUL_DOOR } from '../../config';
import type { HouseData } from '../house/shape';

// Por dónde se puede ir dentro de una casa: los suelos en los que cabe un cuerpo, y cómo se pasa de uno a otro (andando, saltando o
// dejándose caer). Sale de los huecos de la casa y de nada más, así que vale para cualquier plano. Todo va en el espacio de su imagen.

const STEP = 4;                   // px entre columnas
const LOW = 40;                   // lo más bajo por donde se cabe (a gatas)
const WALK = 14;                  // lo que cambia el suelo de una columna a otra sin dejar de ser andar
const THROUGH = 104;              // ...y a través de un suelo fino, que no hay que esquivar nada: de abajo al piso, de un tirón
const JUMP_UP = 56, JUMP_FAR = 13; // lo más alto que se salta, y lo más lejos (columnas)
const DEN = 260, CRAMPED = 100;   // suelo seguido y de pie que se prefiere donde duerme, y con menos de cuánto no podría moverse (px)
const HIDDEN = 130;               // lo lejos que duerme de cualquier entrada, por dentro (px)
const FAR = Infinity;

export interface Spot {
  id: number;
  /** Es un suelo fino: se sube a través de él, y se puede bajar */
  thin: boolean;
  /** Columna, y el suelo y el techo que tiene ahí */
  c: number; x: number; y: number; top: number;
  /** Lo que hay por dentro de la casa hasta la calle o una chimenea (px): cuanto más, más oscuro */
  deep: number;
  /** A dónde se va desde aquí, y lo que cuesta */
  to: { id: number; cost: number; jump: boolean; drop?: boolean }[];
}

export class Nav {
  readonly spots: Spot[] = [];
  private cols: Spot[][] = [];
  private from: { id: number; cost: number }[][] = [];
  private goal = -1;
  /** Salientes a los que no se sube desde dentro: como si no estuvieran (si estás en uno, va a ponerse debajo) */
  private cut = new Set<number>();
  private cost: Float32Array = new Float32Array(0);

  constructor(private im: HouseData) {
    const n = Math.floor(im.w / STEP), air = (x: number, y: number) => x >= 0 && x < im.w && (im.tiles[y * im.w + x] & 1) === 1;      // (hueco o suelo fino)
    const deep = this.depth();
    for (let c = 0; c < n; c++) {
      const col: Spot[] = this.cols[c] = [], x = c * STEP;
      let top = -1;
      const add = (y: number, thin: boolean) => { if (y - top >= LOW) col.push(this.spots[this.spots.length] = { id: this.spots.length, thin, c, x, y, top, deep: deep(x, y - 20), to: [] }); };
      for (let y = 0; y <= im.h; y++) {
        // (el cuerpo mide 12 de ancho)
        const free = y < im.h && air(x - 5, y) && air(x, y) && air(x + 5, y);
        if (free) { if (top < 0) top = y; else if (im.tiles[y * im.w + x] === 3 && im.tiles[(y - 1) * im.w + x] === 1) add(y, true); continue; }
        if (top >= 0) add(y, false);
        top = -1;
      }
    }
    for (const s of this.spots) this.link(s);
    this.from = this.spots.map(() => []);
    for (const s of this.spots) for (const e of s.to) this.from[e.id].push({ id: s.id, cost: e.cost });
    if (!this.spots.length) return;
    const inside = this.spots.reduce((a, b) => (b.deep > a.deep ? b : a)), got = new Set([inside.id]);
    for (const id of got) for (const e of this.spots[id].to) got.add(e.id);
    if (got.size > this.spots.length / 2) for (const s of this.spots) if (!got.has(s.id)) this.cut.add(s.id);
  }

  /** Lo que hay desde cada hueco hasta la calle, sin atravesar paredes (a cuadros de STEP) */
  private depth(): (x: number, y: number) => number {
    const { im } = this, w = Math.floor(im.w / STEP), h = Math.floor(im.h / STEP), d = new Float32Array(w * h).fill(FAR), queue: number[] = [];
    const tile = (c: number, r: number) => im.tiles[r * STEP * im.w + c * STEP];
    const outside = (c: number, r: number) => c < 0 || r < 0 || c >= w || tile(c, r) === 0 && r * STEP < im.gs[Math.min(im.gs.length - 1, c * STEP)] - im.oy - 2;
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      if (tile(c, r) === 1 && (outside(c - 1, r) || outside(c + 1, r) || outside(c, r - 1))) { d[r * w + c] = 0; queue.push(r * w + c); }
    }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q], c = i % w, r = i / w | 0;
      for (const [a, b] of [[c - 1, r], [c + 1, r], [c, r - 1], [c, r + 1]]) {
        if (a < 0 || b < 0 || a >= w || b >= h || d[b * w + a] !== FAR || tile(a, b) !== 1) continue;
        d[b * w + a] = d[i] + STEP; queue.push(b * w + a);
      }
    }
    return (x: number, y: number) => { const v = d[Math.min(h - 1, y / STEP | 0) * w + Math.min(w - 1, x / STEP | 0)]; return v === FAR ? 0 : v; };
  }

  private link(s: Spot) {
    // (con suelo a los dos lados, y fino en todo lo que ocupa el cuerpo: junto al borde de un agujero se caería por él, y junto a lo macizo se daría en la cabeza)
    const wide = (t: Spot) => [-3, -2, 2, 3].every((d) => this.cols[t.c + d]?.some((o) => (o.thin || Math.abs(d) > 2) && Math.abs(o.y - t.y) <= WALK));
    // Un suelo fino: abajo se va dejándose caer, y desde abajo, de un salto a través de él
    for (const t of this.cols[s.c]) {
      if (t.top !== s.top || t === s) continue;
      if (s.thin && t.y > s.y && !this.cols[s.c].some((o) => o.y > s.y && o.y < t.y)) s.to.push({ id: t.id, cost: 14 + (t.y - s.y) * 0.4, jump: false, drop: true });
      if (t.thin && s.y - t.y > WALK && s.y - t.y <= THROUGH && wide(t)) s.to.push({ id: t.id, cost: 80 + s.y - t.y, jump: true });
    }
    for (const dir of [1, -1]) {
      for (const t of this.cols[s.c + dir] ?? []) {
        const dy = t.y - s.y, tight = Math.min(t.y, s.y) - Math.max(t.top, s.top) < LOW - 4;
        if (tight) continue;
        if (dy > WALK && this.cols[t.c].some((o) => o !== t && o.y >= s.y - WALK && o.y < t.y)) continue;      // (hay suelo antes)
        if (Math.abs(dy) <= WALK) s.to.push({ id: t.id, cost: STEP + (t.y - t.top < 72 ? 3 : 0), jump: false });
        else if (dy > 0) s.to.push({ id: t.id, cost: STEP + dy * 0.4, jump: false });          // se deja caer
      }
      // Saltos: arriba tiene que caber en esta columna, y a esa altura en todas las de en medio
      let low = s.top;
      for (let k = 1; k <= JUMP_FAR; k++) {
        const col = this.cols[s.c + dir * k];
        if (!col) break;
        for (const t of col) {
          const up = s.y - t.y;
          if (up < -WALK || up > JUMP_UP || up <= WALK && k < 4 || Math.max(low, t.top) > Math.min(s.y, t.y) - LOW - 6) continue;
          s.to.push({ id: t.id, cost: 80 + k * STEP + Math.max(0, up), jump: true });
        }
        const over = col.filter((t) => t.top < s.y - LOW && t.y > s.y - JUMP_UP).pop();         // (el de más abajo: los finos no cortan el paso)
        if (!over || over.y < s.y - WALK) break;                                                // (una pared, o un suelo más alto: ahí se acaba el salto)
        low = Math.max(low, over.top);
      }
    }
  }

  /** El suelo que hay bajo un punto, o el más cercano de esa columna y las de al lado. null = no está dentro */
  at(x: number, y: number): Spot | null {
    let best: Spot | null = null, cost = 60;
    const c0 = Math.round(x / STEP);
    for (let c = c0 - 5; c <= c0 + 5; c++) for (const s of this.cols[c] ?? []) {
      if (this.cut.has(s.id)) continue;
      const over = s.y - y, d = Math.abs(c - c0) * 5 + (y - 8 < s.top ? 60 : over < -10 ? -over * 2 : over * 0.15);
      if (d < cost) { cost = d; best = s; }
    }
    return best;
  }

  /** ¿Sigue el suelo de uno a otro, sin agujeros ni escalones? (uno de dos pasos se pasa de largo) */
  flat(a: Spot, b: Spot): boolean {
    const dir = Math.sign(b.c - a.c);
    let y = a.y, miss = 0;
    for (let c = a.c; c !== b.c; c += dir) {
      const s = this.cols[c + dir].find((t) => Math.abs(t.y - y) <= WALK);
      if (s) { y = s.y; miss = 0; } else if (++miss > 2) return false;
    }
    return Math.abs(b.y - y) <= WALK;
  }

  /** Los sitios de su mismo suelo, del más cercano al más lejano (hasta ahí, px): donde se corta, no sigue */
  *level(a: Spot, far: number): Generator<Spot> {
    const end = [a, a] as (Spot | null)[];
    yield a;
    for (let k = 1; k * STEP <= far; k++) for (const i of [0, 1]) {
      const s = end[i];
      if (!s) continue;
      const t = end[i] = this.cols[s.c + (i ? 1 : -1)]?.find((o) => Math.abs(o.y - s.y) <= WALK) ?? null;
      if (t) yield t;
    }
  }

  /** Prepara el camino hacia un sitio desde todos los demás (se guarda hasta que cambia) */
  aim(goal: Spot) {
    if (goal.id === this.goal) return;
    this.goal = goal.id;
    const n = this.spots.length, cost = this.cost = new Float32Array(n).fill(FAR), buckets: number[][] = [[goal.id]];
    cost[goal.id] = 0;
    for (let b = 0; b < buckets.length; b++) for (const id of buckets[b] ?? []) {
      if (Math.floor(cost[id]) !== b) continue;
      for (const e of this.from[id]) {
        const v = cost[id] + e.cost;
        if (v >= cost[e.id]) continue;
        cost[e.id] = v; (buckets[Math.floor(v)] ??= []).push(e.id);
      }
    }
  }

  /** De aquí hacia dentro ya no está en la puerta (px hasta la calle) */
  private readonly safe = () => Math.min(GHOUL_DOOR, Math.max(...this.spots.map((s) => s.deep)) * 0.4);
  private edge = -1;
  private inners = new Map<number, Spot>();

  /** ¿Está bien dentro, lejos de la calle? */
  within(s: Spot) { if (this.edge < 0) this.edge = this.safe(); return s.deep >= this.edge; }

  /** El sitio más cercano a ese que no sea la puerta (él mismo, si está bien dentro) */
  inner(s: Spot): Spot {
    if (this.edge < 0) this.edge = this.safe();
    if (s.deep >= this.edge) return s;
    let best = this.inners.get(s.id);
    if (best) return best;
    this.aim(s);
    best = s;
    let v = FAR;
    for (const o of this.spots) if (o.deep >= this.edge && this.cost[o.id] < v) { v = this.cost[o.id]; best = o; }
    this.inners.set(s.id, best);
    return best;
  }

  /** El más cercano a un punto, esté donde esté */
  nearest(x: number, y: number): Spot | null {
    let best: Spot | null = null, v = FAR;
    for (const s of this.spots) { const d = Math.abs(s.x - x) + Math.abs(s.y - y); if (d < v) { v = d; best = s; } }
    return best;
  }

  /** ¿Hay calle (aire de fuera de la casa) ahí? */
  street(x: number, y: number) { const { im } = this, X = Math.round(x), Y = Math.round(y); return X < 0 || Y < 0 || X >= im.w || Y >= im.h || im.tiles[Y * im.w + X] === 0; }

  /** Lo que queda desde un sitio hasta donde se apuntó (Infinity = no se puede) */
  left(s: Spot) { return this.cost[s.id] ?? FAR; }

  /** El paso siguiente hacia allí */
  next(s: Spot) {
    let best: Spot['to'][number] | null = null, v = this.left(s);
    if (v === FAR) return null;
    for (const e of s.to) if (this.cost[e.id] + e.cost <= v + 0.01) { v = this.cost[e.id] + e.cost; best = e; }
    return best && { spot: this.spots[best.id], jump: best.jump, drop: !!best.drop };
  }

  /** ¿Le llega el sol a alguien agachado ahí, por la puerta, una grieta o una chimenea? (con margen: el hueco no es un punto) */
  private sunny(s: Spot, sun: ArrayLike<number>) {
    const { im } = this;
    for (const dx of [-14, 0, 14]) for (const h of [12, 34, 52]) for (const turn of [-0.12, 0, 0.12]) {
      const vx = sun[0] - sun[1] * turn, vy = sun[1] + sun[0] * turn;
      for (let k = 0; k < 6000; k += 2) {
        const x = Math.round(s.x + dx + vx * k), y = Math.round(s.y - h + vy * k);
        if (x < 0 || x >= im.w || y < 0) return true;
        const t = im.tiles[y * im.w + x];
        if (t === 2) break;
        if (t === 0) { if (y < im.gs[x] - im.oy) return true; break; }
      }
    }
    return false;
  }

  /** ¿Es el sótano? (bajo el terreno: cerrado y con una sola salida) */
  cellar(s: Spot) { return s.y > this.im.gs[Math.min(this.im.gs.length - 1, s.x)] - this.im.oy + 30; }

  /** Los rincones más oscuros, de más a menos: hondos (nunca en una entrada ni en el sótano, donde no puede pelear), sin sol, con pared cerca y mucho
   *  suelo por delante; lejos unos de otros, y siempre con salida al resto de la casa. sun = hacia dónde está */
  nooks(sun: ArrayLike<number>): Spot[] {
    const up = this.spots.filter((s) => !this.cellar(s)), max = Math.max(...up.map((s) => s.deep));
    const wall = (s: Spot) => { for (let k = 2; k <= 9; k++) for (const d of [1, -1]) if (this.im.tiles[(s.y - 34) * this.im.w + s.x + d * k * STEP] === 2) return k; return 10; };   // (pared de verdad: un borde no lo es)
    const flat = (s: Spot) => [-3, -2, 2, 3].every((k) => this.cols[s.c + k]?.some((t) => Math.abs(t.y - s.y) <= 8 && t.y - t.top >= 54));
    const run = (s: Spot, dir: number) => {
      let y = s.y, n = 0;
      for (let c = s.c + dir; n * STEP < DEN; c += dir, n++) { const t = this.cols[c]?.find((o) => Math.abs(o.y - y) <= 8 && o.y - o.top >= 72); if (!t) break; y = t.y; }
      return n * STEP;
    };
    const crest = (s: Spot) => [-14, 14].every((k) => this.cols[s.c + k]?.some((t) => t.y > s.y + 6 && t.y - s.y < 60 && t.top < s.y));      // (en lo alto de un lomo se le vería de lejos)
    const leaves = (s: Spot) => { const got = new Set([s.id]); for (const id of got) for (const e of this.spots[id].to) got.add(e.id); return got.size > this.spots.length / 2; };
    const good = up.filter((s) => s.deep >= Math.min(HIDDEN, max * 0.5) && s.y - s.top >= 54 && !this.cut.has(s.id) && flat(s)).map((s) => {
      const room = run(s, 1) + run(s, -1);
      return { s, v: room < CRAMPED ? -9 : s.deep / max + (s.y - s.top < 100 ? 0.25 : 0) - wall(s) * 0.08 - 0.5 * (1 - Math.min(1, room / DEN)) - (crest(s) ? 0.4 : 0) - (this.sunny(s, sun) ? 2 : 0) };
    }).filter((q) => q.v > -9).sort((a, b) => b.v - a.v);
    const out: Spot[] = [];
    for (const { s } of good) if (out.every((o) => Math.abs(o.x - s.x) + Math.abs(o.y - s.y) > 110) && leaves(s)) out.push(s);
    return out;
  }
}
