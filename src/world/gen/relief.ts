import { hashInt } from '../../util/random';
import { clamp01, mix, smooth01 } from '../../util/math';
import { Noise } from '../noise';
import type { Surface } from './surface';
import { massif, type MassifKind } from './massif';
import { SURFACE_LEVEL, RELIEF_TILE, RELIEF_RISE, RELIEF_SWELL, RELIEF_MASSIF, RELIEF_VALLEY, RELIEF_PASS, RELIEF_EPIC, RELIEF_EPIC_RISE, RELIEF_EPIC_BASE } from '../../config';

// El relieve: la altura del terreno sin montañas, charcos ni casas. El mundo es una fila de valles, cada uno a su altura, y entre valle y valle
// hay un macizo desgastado por ríos y derrumbes (massif.ts). Aquí se decide dónde está cada valle y qué macizo toca, se juntan y se les pone
// el detalle fino. Va por trozos de RELIEF_TILE px, que calcula otro hilo (World.lookAhead).

const STEP = 4, SIDE = 256;             // px por punto del perfil, y margen de cada trozo a cada lado
const FLAT = 180;                       // px a cada lado que se miran para saber si algo es llano
const JOIN = 96;                        // a cada lado de una junta, lo que se funden los dos trozos (px)
const D = 32;                           // px por punto de un macizo

/** weight: lo que sale fuera y dentro de una zona de mesas. rise: lo que sube (px) */
const KINDS: { kind: MassifKind; weight: [number, number]; rise: [number, number]; crag: number }[] = [
  { kind: 'sierra', weight: [1.5, 0.3], rise: [1300, 2200], crag: 1 },
  { kind: 'monte', weight: [1, 0.3], rise: [520, 1050], crag: 0.35 },
  { kind: 'mesa', weight: [1.3, 2], rise: [450, 950], crag: 0 },
];

/** Un trozo del perfil, cada STEP px desde x0. ys = altura (y), wall = cuánto es pared (0..1), rock = cuánto entran y salen sus capas, crag = sierra (de pizarra), flat = llano y ancho */
export interface ReliefTile { x0: number; ys: Float32Array; wall: Float32Array; rock: Float32Array; crag: Float32Array; flat: Float32Array }
type Part = 'ys' | 'wall' | 'rock' | 'crag' | 'flat';
export interface Valley { x: number; w: number; h: number }
export interface Range { x0: number; x1: number; kind: MassifKind; crag: number; h: Float32Array; rock: Float32Array }

export class Relief {
  private tiles = new Map<number, ReliefTile>();
  private valleys = new Map<number, Valley>();
  private ranges = new Map<number, Range>();
  private noise: Noise;
  private level0: number;

  constructor(private seed: number, private s: Surface) {
    this.noise = new Noise(seed + 83);
    this.level0 = this.valley(0).h;
  }

  /** El valle c: su centro, su medio ancho y su altura (hacia arriba). El 0 es donde se empieza */
  valley(c: number): Valley {
    let v = this.valleys.get(c);
    if (v) return v;
    const h = (k: number) => hash(this.seed, c, 0, k), big = this.noise.noise2(c * 0.29, 5.5) + 0.35 * this.noise.noise2(c * 0.83, 15.5);
    const pass = this.epic(c - 1) && this.epic(c), wide = pass ? RELIEF_PASS : RELIEF_VALLEY;
    v = { x: c ? (c + (h(1) - 0.5) * 0.4) * RELIEF_MASSIF : 0, w: mix(wide[0], wide[1], c ? h(2) ** 1.3 : 0.5), h: big * RELIEF_RISE * 0.75 + (pass ? RELIEF_EPIC_BASE : 0) };
    this.valleys.set(c, v);
    return v;
  }

  /** ¿Es de una cordillera el macizo c? Van en grupos de dos o tres, y nunca junto al inicio */
  private epic(c: number): boolean {
    for (let g = Math.floor(c / RELIEF_EPIC) - 1; g <= Math.floor(c / RELIEF_EPIC); g++) {
      const a = g * RELIEF_EPIC + Math.floor(hash(this.seed, g, 2, 6) * (RELIEF_EPIC - 2)), b = a + (hash(this.seed, g, 2, 7) < 0.45 ? 3 : 2);
      if (c >= a && c < b) return b <= -1 || a >= 1;
    }
    return false;
  }

  /** Qué macizo hay entre el valle c y el siguiente */
  kind(c: number) {
    if (this.epic(c)) return KINDS[0];
    const a = this.valley(c), b = this.valley(c + 1), bad = this.s.mesas((a.x + b.x) / 2) > 0.5 ? 1 : 0;
    let r = hash(this.seed, c, 1, 4) * KINDS.reduce((s, k) => s + k.weight[bad], 0);
    for (const k of KINDS) { r -= k.weight[bad]; if (r <= 0) return k; }
    return KINDS[0];
  }

  range(c: number): Range {
    let g = this.ranges.get(c);
    if (g) return g;
    const a = this.valley(c), b = this.valley(c + 1), k = this.kind(c), x0 = a.x + a.w, x1 = b.x - b.w;
    const up = this.epic(c) ? RELIEF_EPIC_RISE : k.rise, rise = mix(up[0], up[1], hash(this.seed, c, 1, 5)) * Math.min(1.15, (x1 - x0) / 5200);
    g = { x0, x1, kind: k.kind, crag: k.crag, ...massif({ kind: k.kind, seed: hashInt(c, 6151, this.seed), x0, x1, h0: a.h, h1: b.h, rise }) };
    this.ranges.set(c, g);
    return g;
  }
  /** Lo que ya ha calculado otro hilo */
  giveRange(c: number, g: Range) { if (!this.ranges.has(c)) this.ranges.set(c, g); }
  /** Los macizos que hacen falta para el trozo c */
  rangesOf(c: number): number[] { const a = this.at(c * RELIEF_TILE - SIDE), b = this.at((c + 1) * RELIEF_TILE + SIDE); return Array.from({ length: b - a + 1 }, (_, i) => a + i); }
  /** El valle que queda a la izquierda de la columna x */
  at(x: number): number {
    let c = Math.round(x / RELIEF_MASSIF);
    while (this.valley(c).x > x) c--;
    while (this.valley(c + 1).x <= x) c++;
    return c;
  }
  /** Los datos en bruto de la columna x: altura, roca dura, pizarra, y la altura del valle más o menos ahí */
  private raw(x: number): { h: number; rock: number; crag: number; floor: number } {
    const c = this.at(x), a = this.valley(c), b = this.valley(c + 1), floor = mix(a.h, b.h, smooth01((x - a.x - a.w) / (b.x - b.w - a.x - a.w)));
    if (x <= a.x + a.w || x >= b.x - b.w) return { h: floor, rock: 0, crag: 0, floor };
    const g = this.range(c), n = g.h.length, u = (x - g.x0) / (g.x1 - g.x0), p = u * (n - 1), i = Math.min(n - 2, p | 0), t = p - i, H = (k: number) => g.h[Math.max(0, Math.min(n - 1, k))];
    return { h: H(i) + (H(i + 1) - H(i)) * t, rock: g.rock[i] + (g.rock[i + 1] - g.rock[i]) * t, crag: g.crag * smooth01(Math.min(u, 1 - u) * 7 - 0.3), floor };
  }

  /** Terreno bajo (0..1): los valles y todo lo que es llano, esté a la altura que esté. 0 en las laderas */
  low(x: number): number { return Math.max(this.vale(x), this.read(x, 'flat')); }
  /** 1 en los valles; 0 al subir por un macizo */
  private vale(x: number): number {
    const c = this.at(x), a = this.valley(c), b = this.valley(c + 1);
    return 1 - smooth01(Math.min(x - a.x - a.w, b.x - b.w - x) / 450);
  }

  /** Lo que queda del macizo: casi nada bajo una montaña de las antiguas. up = falda de las montañas (px) */
  private quiet(x: number): { k: number; up: number } {
    let k = 1, up = 0;
    for (const m of this.s.mountains.shapesNear(x)) {
      const d = Math.abs(x - m.x);
      k *= 1 - 0.92 * smooth01((m.half + 700 - d) / 700);
      up += RELIEF_SWELL * m.H * smooth01((m.half + 1100 - d) / (m.half * 0.7 + 1100));
    }
    return { k, up };
  }

  tile(c: number): ReliefTile {
    let t = this.tiles.get(c);
    if (!t) { t = this.make(c); this.give(c, t); }
    return t;
  }
  has(c: number): boolean { return this.tiles.has(c); }
  give(c: number, t: ReliefTile) { if (!this.tiles.has(c)) this.tiles.set(c, t); }

  private make(c: number): ReliefTile {
    const n = (RELIEF_TILE + 2 * SIDE) / STEP, x0 = c * RELIEF_TILE - SIDE, up = new Float32Array(n), rock = new Float32Array(n), crag = new Float32Array(n), ys = new Float32Array(n), steep = new Float32Array(n), N = this.noise;
    for (let i = 0; i < n; i++) {
      const x = x0 + i * STEP, r = this.raw(x), q = this.quiet(x);
      up[i] = r.floor + (r.h - r.floor) * q.k + q.up; rock[i] = r.rock * q.k; crag[i] = r.crag * q.k;
    }
    // (los puntos de un macizo van cada D px: sin esquinas entre uno y otro)
    blur(up, D / STEP / 2); blur(up, D / STEP / 4); blur(rock, D / STEP);
    // El detalle: el suelo ondula siempre (en lo llano, con lomas), y donde hay cuesta asoma la roca, más basta cuanto más empinado, pero solo a ratos: seguido parece una sierra de dientes
    const o = up.slice(), slope = new Float32Array(n), flat = new Float32Array(n);
    // Llano: en FLAT px a cada lado apenas sube ni baja
    const top = slide(o, FLAT / STEP, Math.max), bottom = slide(o, FLAT / STEP, Math.min);
    for (let i = 0; i < n; i++) flat[i] = 1 - smooth01(((top[i] - bottom[i]) / FLAT - 0.16) / 0.2);
    blur(flat, 14);
    for (let i = 0; i < n; i++) slope[i] = clamp01(Math.abs(o[Math.min(n - 1, i + 6)] - o[Math.max(0, i - 6)]) / (12 * STEP) * 1.1);
    const calm = slope.map((s) => 1 - s);       // (con cambios graduales: si las lomas se cortan de golpe salen dientes)
    for (let p = 0; p < 2; p++) blur(calm, 24);
    for (let i = 0; i < n; i++) {
      const x = x0 + i * STEP, s = slope[i] * smooth01(0.45 + 1.3 * N.noise2(x * 0.0013, 63.1)), dry = 1 - 0.5 * this.s.wet(x) * Math.max(this.vale(x), flat[i]);
      const e = dry * (30 * N.noise2(x * 0.0011, 41.3) + (0.3 + 0.7 * calm[i]) * this.hills(x)) + (5 + 28 * s) * N.noise2(x * 0.0085, 53.3) + (3 + 11 * s) * N.noise2(x * 0.021, 57.7) + (1.5 + 5 * s) * N.noise2(x * 0.06, 59.1);
      ys[i] = SURFACE_LEVEL + this.level0 - o[i] - e;
    }
    for (let i = 3; i < n - 3; i++) steep[i] = clamp01((Math.abs(ys[i + 3] - ys[i - 3]) / (6 * STEP) - 0.95) / 0.6);
    const wall = slide(steep, 14, Math.max);
    for (let p = 0; p < 2; p++) blur(wall, 6);
    return { x0, ys, wall, rock, crag, flat };
  }

  /**
   * Las lomas de lo tranquilo (px, hacia arriba). Una sola ola suave parece un seno, por eso: formas de muchos tamaños a la vez, que en unos
   * sitios suben más y en otros casi nada; un lado más tendido que el otro; y los fondos, rellenos de lo que baja de las lomas: llanos,
   * que es donde se junta el agua y crece la hierba
   */
  private hills(x: number): number {
    const N = this.noise, f = (q: number) => 0.62 * N.noise2(q * 0.0013, 44.7) + 0.4 * N.noise2(q * 0.0031, 47.9) + 0.15 * N.noise2(q * 0.0072, 49.3) + 0.045 * N.noise2(q * 0.017, 51.1);
    // (el corrimiento, siempre menor que el paso: si se pliega salen picos)
    const lean = 170 * N.noise2(x * 0.0006, 38.9), v = f(x + 60 * N.noise2(x * 0.0021, 36.1) + lean * 0.62 * N.noise2(x * 0.0013, 44.7)), size = 80 + 120 * smooth01(0.5 + 0.9 * N.noise2(x * 0.00075, 33.7));
    // Por debajo de `fill` se allana poco a poco
    const fill = 0.12 * N.noise2(x * 0.0009, 31.3) - 0.02, d = v - fill, soft = 0.16;
    return size * (fill + (d > 0 ? d * d / (d + soft) : 0.3 * d));
  }

  private lastC = NaN;
  private last!: ReliefTile;
  private read(x: number, what: Part): number {
    const c = Math.floor(x / RELIEF_TILE);
    if (c !== this.lastC) { this.last = this.tile(c); this.lastC = c; }
    const v = sample(this.last, x, what), off = x - c * RELIEF_TILE;
    if (off < JOIN) return mix(sample(this.tile(c - 1), x, what), v, 0.5 + 0.5 * smooth01(off / JOIN));
    if (off > RELIEF_TILE - JOIN) return mix(sample(this.tile(c + 1), x, what), v, 0.5 + 0.5 * smooth01((RELIEF_TILE - off) / JOIN));
    return v;
  }
  /** Altura (y) en la columna x */
  height(x: number): number { return this.read(x, 'ys'); }
  /** Cuánto es pared la columna x: 0 = suelo normal, 1 = pared. Suave a los lados */
  wall(x: number): number { return this.read(x, 'wall'); }
  /** Cuánto entran y salen ahí las capas de roca (0..1) */
  rock(x: number): number { return this.read(x, 'rock'); }
  /** Sierra en la columna x: 0..1 */
  crag(x: number): number { return this.read(x, 'crag'); }
  /** Altura (y) del fondo de los valles de los lados, a la altura de la columna x */
  foot(x: number): number {
    if (x === this.footX) return this.footY;
    const c = this.at(x), a = this.valley(c), b = this.valley(c + 1);
    this.footX = x;
    return this.footY = SURFACE_LEVEL + this.level0 - mix(a.h, b.h, smooth01((x - a.x - a.w) / (b.x - b.w - a.x - a.w)));
  }
  private footX = NaN;
  private footY = 0;
  /** Dureza de la roca en (x, y): 0 = capa blanda (queda metida), 1 = dura (asoma) */
  hard(x: number, y: number): number {
    const v = y + 26 * this.noise.noise2(x * 0.003, 3.1);
    // (capas anchas y desiguales, y a lo largo de la pared unas se pierden: finas y seguidas parecían un peine)
    const fade = 0.5 + 0.5 * this.noise.noise2(x * 0.0021 + 9, v * 0.0024);
    return mix(0.55, clamp01((this.noise.noise2(v * 0.0062 + 0.4 * this.noise.noise2(v * 0.0019, 12.3), 50.5) + 0.12 * this.noise.noise2(v * 0.021, 70.5) + 0.22) / 0.75), 0.35 + 0.65 * fade);
  }
}

const hash = (seed: number, a: number, b: number, k: number) => hashInt(a * 7 + k, b * 13 + k * 101, seed + 4001) / 4294967296;

const sample = (t: ReliefTile, x: number, what: Part) => { const a = t[what], f = (x - t.x0) / STEP, i = Math.floor(f); return a[i] + (a[i + 1] - a[i]) * (f - i); };

/** El mínimo (o máximo) a r puntos de cada uno */
function slide(a: Float32Array, r: number, pick: (p: number, q: number) => number): Float32Array {
  const n = a.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = a[i]; for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) v = pick(v, a[k]); out[i] = v; }
  return out;
}

function blur(a: Float32Array, r: number) {
  const b = a.slice();
  for (let i = 0; i < a.length; i++) { let s = 0, c = 0; for (let k = Math.max(0, i - r); k <= Math.min(a.length - 1, i + r); k++) { s += b[k]; c++; } a[i] = s / c; }
}

