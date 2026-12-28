import { Assets, Container, MeshPlane, Texture } from 'pixi.js';
import type { World } from '../world/world';
import { isSolid } from '../world/tiles';
import { ROOT_CELL, ROOT_CHANCE, ROOT_NEAR, ROOT_HOUSE, ROOT_KINDS, ROOT_GRAVITY, ROOT_DRAG, ROOT_SWEEP, ROOT_DRAFT } from '../config';
import { clamp01, mix } from '../util/math';
import { hash01 as hash, gpuNoise as vnoise } from '../util/random';
import type { BodyState } from './character/bodyState';
import type { Toucher } from './props';

// Raíces que cuelgan de cualquier techo donde quepan: cuevas, sus entradas, salientes y casas. Cada una es una cuerda: puntos con peso e inercia, a distancia fija unos de otros y colgados
// del primero. Quien pasa las arrastra consigo, resbalan por encima y se quedan balanceándose; contra la roca se paran. El dibujo se deforma
// por filas siguiendo la cuerda. Donde hay poco hueco nace más metida en el techo y asoma menos, o sale la corta.

const STEP = 1 / 60;
const LINK = 6;                          // px entre un punto y el siguiente
const ROW = 2;                           // px de dibujo por fila de la malla
const MAP_FAR = 2000;                    // con el mapa más alejado que esto (px de ancho) no están: ni se verían, y son muchísimas
const SKY = 700;                         // más arriba de esto sobre el suelo no hay techos (px)
const CALM = 0.75;                        // (1 = se para enseguida)

interface Kind { tex: Texture; axis: number; min: number }
interface Root {
  kind: Kind; m: MeshPlane; x: number; y: number; flip: number; sink: number; link: number; phase: number;
  /** Dónde está cada punto y dónde estaba en el paso anterior (desde x, y) */
  p: Float32Array; q: Float32Array;
}

export class Roots {
  private cells = new Map<number, Root[]>();
  private time = 0;
  private left = 0;
  private fresh = 60;
  private view = [0, 0, 0, 0];

  private constructor(private world: World, private seed: number, private layer: Container, private kinds: Kind[]) {}

  static async create(world: World, seed: number, layer: Container) {
    const kinds = await Promise.all(ROOT_KINDS.map(async ({ name, axis, min }) => {
      const tex = await Assets.load<Texture>(`./assets/props/${name}.png`);
      tex.source.scaleMode = 'nearest';
      return { tex, axis, min };
    }));
    return new Roots(world, seed, layer, kinds);
  }

  private solid(x: number, y: number) { return isSolid(this.world.getTile(x + 0.5, y + 0.5)); }

  /** La raíz de una celda, si hay techo del que colgar y hueco debajo. undefined = aún no está generado */
  private spawn(cx: number, cy: number): Root[] | undefined {
    const C = ROOT_CELL, x0 = cx * C, y0 = cy * C, H = Math.max(...this.kinds.map((k) => k.tex.height)), r = (k: number) => hash(this.seed * 3571 + k, cx * 92821 + cy);
    if (r(1) > ROOT_CHANCE) return [];
    if (!this.world.knows(x0)) return undefined;
    // En lo hondo, a grupos: muchas en unos sitios y sueltas en el resto. En las entradas de las cuevas, casi siempre
    const near = 1 - clamp01((y0 - this.world.surfaceHeight(x0) - 350) / 250);
    if (r(1) > ROOT_CHANCE * mix(0.25, 1, Math.max(near * ROOT_NEAR, clamp01((vnoise(x0 * 0.006 + 31.7, y0 * 0.006 + 8.3) - 0.42) * 8)))) return [];
    for (const ox of [-12, C + 12]) for (const oy of [-H, 0, C + H]) if (!this.world.isLoaded(x0 + ox, y0 + oy)) return undefined;
    for (let t = 0; t < 3; t++) {
      const x = Math.round(x0 + r(10 + t) * C);
      if (y0 + C < this.world.surfaceHeight(x) - SKY) continue;
      // (donde va una casa, cuando ya esté puesta)
      const house = this.world.houseAt(x, 20);
      if (house && !this.world.builtAt(house.x)) return undefined;
      for (let y = y0; y < y0 + C; y++) {
        if (this.solid(x, y) || !this.solid(x, y - 1) || !house && this.world.inHouse(x, y - 1)) continue;      // (de un nido, no)
        if (house && r(24) > ROOT_HOUSE && this.world.inHouse(x, y - 1)) return [];
        // Cuánto hueco hay debajo (junto al techo, solo en su columna: puede estar en cuesta) y cuánta roca encima que tape lo que se mete
        let room = 0, roof = 0;
        while (room < H + 10 && !this.solid(x, y + room) && (room < 14 || !this.solid(x - 5, y + room) && !this.solid(x + 5, y + room))) room++;
        while (roof < H && this.solid(x, y - 1 - roof) && (roof < 6 || this.solid(x - 9, y - 1 - roof) && this.solid(x + 9, y - 1 - roof))) roof++;
        // Una al azar; y si esa no cabe, la otra
        const first = Math.floor(r(23) * this.kinds.length);
        for (let i = 0; i < this.kinds.length; i++) {
          const kind = this.kinds[(first + i) % this.kinds.length], K = kind.tex.height, most = Math.min(K - 5, room - 8), least = Math.max(kind.min, K - roof);
          if (most >= least) return [this.hang(kind, x, y, K - Math.round(mix(most, least, r(20) ** 2 * 0.7)), r(21) < 0.5 ? -1 : 1, r(22) * 6.283)];
        }
      }
    }
    return [];
  }

  private hang(kind: Kind, x: number, y: number, sink: number, flip: number, phase: number): Root {
    const H = kind.tex.height, rows = H / ROW + 1, m = new MeshPlane({ texture: kind.tex, verticesX: 2, verticesY: Math.ceil(rows) });
    const uv = m.geometry.uvs;
    for (let k = 0; k < Math.ceil(rows); k++) for (let c = 0; c < 2; c++) { uv[(k * 2 + c) * 2] = c; uv[(k * 2 + c) * 2 + 1] = Math.min(1, k * ROW / H); }
    m.geometry.getBuffer('aUV').update();
    m.position.set(x, y);
    const len = H - sink, n = Math.max(4, Math.round(len / LINK)) + 1, link = len / (n - 1), p = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) p[i * 2 + 1] = i * link;
    const root: Root = { kind, m, x, y, flip, sink, link, phase, p, q: p.slice() };
    this.pose(root);
    this.layer.addChildAt(m, 0);
    return root;
  }

  /** Crea las que van a entrar en la vista (nunca ya dentro: se verían aparecer) y quita las que quedan lejos */
  update(viewX: number, viewY: number, viewW: number, viewH: number, margin: number) {
    this.view = [viewX - 100, viewY - 100, viewX + viewW + 100, viewY + viewH + 20];
    if (viewW > MAP_FAR) {
      if (this.cells.size) { for (const l of this.cells.values()) for (const r of l) r.m.destroy(); this.cells.clear(); }
      this.fresh = 30;
      return;
    }
    // (recién empezado, o al volver de lejos, también las que ya están en la vista)
    const all = this.fresh > 0;
    if (all) this.fresh--;
    const C = ROOT_CELL, a = Math.floor((viewX - margin) / C), b = Math.ceil((viewX + viewW + margin) / C), c = Math.floor((viewY - margin) / C), d = Math.ceil((viewY + viewH + margin) / C), far = 2 * margin / C;
    for (let cy = c; cy <= d; cy++) for (let cx = a; cx <= b; cx++) {
      if (!all && (cx + 1) * C > viewX - 30 && cx * C < viewX + viewW + 30 && (cy + 1) * C > viewY - 100 && cy * C < viewY + viewH + 10) continue;
      const key = cx * 92821 + cy;
      if (this.cells.has(key)) continue;
      const r = this.spawn(cx, cy);
      if (r) this.cells.set(key, r);
    }
    for (const [key, l] of this.cells) {
      const cx = Math.round(key / 92821), cy = key - cx * 92821;
      if (cx >= a - far && cx <= b + far && cy >= c - far && cy <= d + far) continue;
      for (const r of l) r.m.destroy();
      this.cells.delete(key);
    }
  }

  animate(dt: number, b: BodyState, others: readonly Toucher[]) {
    this.left = Math.min(this.left + dt, 3 * STEP);
    // El personaje, a círculos: de pie, uno sobre otro; tumbado, a lo largo del suelo
    const lying = !!(b.knock || b.pin), crouch = b.crouch ?? 0;
    const me: Toucher = { x: b.x, y: b.y - 28, vx: b.vx, vy: b.vy, parts: (lying ? [-20, 0, 20].map((o) => [o, 8]) : [8, 22, 36, 50].map((h) => [0, h * (1 - 0.35 * crouch)])).map(([ox, h]) => ({ x: b.x + ox, y: b.y - h, r: 9 })) };
    // (las que no se ven, quietas)
    const all: Root[] = [], [x0, y0, x1, y1] = this.view;
    for (const l of this.cells.values()) for (const r of l) if (r.x > x0 && r.x < x1 && r.y > y0 && r.y < y1) all.push(r);
    const moved = this.left >= STEP;
    for (; this.left >= STEP; this.left -= STEP) {
      this.time += STEP;
      for (const r of all) this.step(r, me, others);
    }
    if (moved) for (const r of all) this.pose(r);
  }

  /** Un paso de la cuerda */
  private step(r: Root, me: Toucher, others: readonly Toucher[]) {
    const { p, q, link } = r, n = p.length / 2, reach = link * n + 40;
    const near = [me, ...others].filter((o) => Math.abs(o.x - r.x) < reach && Math.abs(o.y - r.y) < reach + 40);
    // El aire de la cueva: apenas se mueve
    const air = ROOT_DRAFT * (Math.sin(this.time * 0.8 + r.x * 0.013 + r.phase * 0.3) + 0.4 * Math.sin(this.time * 1.9 + r.phase));
    for (let i = 1; i < n; i++) {
      const X = i * 2, Y = X + 1, x = p[X], y = p[Y], keep = 1 - ROOT_DRAG * STEP;
      let vx = (x - q[X]) / STEP * keep + air * STEP, vy = (y - q[Y]) / STEP * keep + ROOT_GRAVITY * STEP;
      // Lo que pasa por delante la arrastra: tanto más cuanto más de lleno le da
      for (const o of near) {
        let hit = 0;
        for (const c of o.parts) hit = Math.max(hit, 1 - Math.hypot(r.x + x - c.x, r.y + y - c.y) / (c.r + 5));
        if (hit <= 0) continue;
        const f = 1 - Math.exp(-ROOT_SWEEP * Math.min(1, hit * 2) * STEP), size = Math.min(1, o.parts.reduce((m, c) => Math.max(m, c.r), 0) / 7);
        vx += (o.vx - vx) * f * size; vy += (o.vy - vy) * f * size * 0.6;
      }
      let nx = x + vx * STEP, ny = y + vy * STEP;
      // Contra la roca se para (los primeros nacen de ella)
      if (i > 2) {
        if (this.solid(r.x + nx, r.y + y)) nx = x;
        if (this.solid(r.x + nx, r.y + ny)) ny = y;
      }
      q[X] = x; q[Y] = y; p[X] = nx; p[Y] = ny;
    }
    // La distancia entre puntos, fija; y algo tiesa por arriba, donde es gorda: no se dobla en ángulo
    for (let it = 0; it < 6; it++) {
      for (let i = 1; i < n; i++) this.tie(p, i - 1, i, link, 1, i === 1);
      for (let i = 2; i < n; i++) this.tie(p, i - 2, i, link * 2, mix(0.35, 0.06, i / n), i === 2);
    }
    // Y al final, de arriba abajo: que no se estire ni un píxel. Casi sin que cuente como velocidad: si no, se daría impulso sola y no pararía nunca
    for (let i = 1; i < n; i++) {
      const X = i * 2, dx = p[X] - p[X - 2], dy = p[X + 1] - p[X - 1], l = Math.hypot(dx, dy) || 1;
      const x = p[X - 2] + dx / l * link, y = p[X - 1] + dy / l * link;
      q[X] += (x - p[X]) * CALM; q[X + 1] += (y - p[X + 1]) * CALM; p[X] = x; p[X + 1] = y;
    }
  }

  private tie(p: Float32Array, a: number, b: number, len: number, k: number, pinned: boolean) {
    const A = a * 2, B = b * 2, dx = p[B] - p[A], dy = p[B + 1] - p[A + 1], l = Math.hypot(dx, dy) || 1, f = (l - len) / l * k, u = pinned ? 0 : 0.5;
    p[A] += dx * f * u; p[A + 1] += dy * f * u; p[B] -= dx * f * (1 - u); p[B + 1] -= dy * f * (1 - u);
  }

  /** Coloca las filas del dibujo a lo largo de la cuerda, en píxeles enteros (como los demás props: así no tiembla) */
  private pose(r: Root) {
    const { p, link, flip } = r, { axis, tex: { width: W, height: H } } = r.kind, n = p.length / 2, pos = r.m.geometry.positions, at = (i: number, k: number) => p[Math.max(0, Math.min(n - 1, i)) * 2 + k];
    for (let k = 0; k * 4 < pos.length; k++) {
      const s = Math.min(k * ROW, H) - r.sink;
      let x = 0, y = s, tx = 0, ty = 1;
      if (s > 0) {
        // Curva suave por los puntos
        const u = Math.min(n - 1.001, s / link), i = Math.floor(u), t = u - i;
        const c = (o: number) => { const a = i ? at(i - 1, o) : -at(1, o), b = at(i, o), d = at(i + 1, o), e = i + 2 < n ? at(i + 2, o) : 2 * d - b; return [b + 0.5 * t * (d - a + t * (2 * a - 5 * b + 4 * d - e + t * (3 * (b - d) + e - a))), 0.5 * (d - a + t * (2 * (2 * a - 5 * b + 4 * d - e) + 3 * t * (3 * (b - d) + e - a)))]; };
        const [X, vx] = c(0), [Y, vy] = c(1), l = Math.hypot(vx, vy) || 1;
        x = X; y = Y; tx = vx / l; ty = vy / l;
      }
      // Poco inclinada, las filas solo se corren de lado (cada píxel sigue siendo uno del dibujo); mucho, giran con la cuerda
      const w = clamp01((Math.abs(tx) - 0.45) / 0.35), a = Math.atan2(tx, ty) * w, cx = Math.cos(a), cy = -Math.sin(a);
      for (let c = 0; c < 2; c++) {
        const o = (c ? W - axis : -axis) * flip;
        // (+0.01: que ningún píxel caiga justo en la frontera entre dos)
        pos[(k * 2 + c) * 2] = Math.round(x) + Math.round(o * cx * 2) / 2 + 0.01; pos[(k * 2 + c) * 2 + 1] = Math.round(y) + Math.round(o * cy) + 0.01;
      }
    }
    r.m.geometry.getBuffer('aPosition').update();
  }
}
