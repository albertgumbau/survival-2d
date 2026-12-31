import { CHUNK_SIZE, GEN_STEP, NEST_CELL, NEST_CHANCE, NEST_START_CLEAR, NEST_TRIES, SLAB_ABOVE, SURFACE_BG_MARGIN } from '../../config';
import { hashSeq } from '../../util/random';
import { clamp, smoothstep as sm } from '../../util/math';
import type { WorldGenerator } from '../../world/gen/generator';
import { FIELD_SIZE as K } from '../../world/gen/field';

// Dónde cabe un nido: en cualquier terreno (llano, cuesta, cortado, montaña), menos donde se abre una cueva. No mira la superficie en
// teoría, sino la roca ya hecha: genera esos trozos de mundo.

export const NEST_REACH = 330;             // lo que se mira a cada lado del centro (px)
const ROCK = 110;                          // roca que tiene que haber debajo, sin huecos
const MOUTH = 22;                          // px que puede bajar el suelo de su sitio
const TALL = 420;                          // lo que sube y baja como mucho el suelo de punta a punta

/** El suelo bajo un nido: una línea que se recorre andando (s = px andados desde el centro, + hacia donde se construye) */
export class Land {
  private pts: { x: number; y: number; s: number }[] = [];

  constructor(readonly x: number, readonly dir: number, line: number[], x0: number, step: number) {
    // Suavizada: los bultos pequeños no mueven las bolsas
    const y = line.map((_, i) => { let a = 0, n = 0; for (let k = -3; k <= 3; k++) if (line[i + k] !== undefined) { a += line[i + k]; n++; } return a / n; });
    const mid = Math.round((x - x0) / step);
    let s = 0;
    const at = (i: number) => ({ x: x0 + i * step, y: y[i] });
    this.pts.push({ ...at(mid), s: 0 });
    for (const d of [1, -1]) {
      s = 0;
      for (let i = mid + d; i >= 0 && i < line.length; i += d) { s += Math.hypot(step, y[i] - y[i - d]); this.pts.push({ ...at(i), s: s * d * dir }); }
    }
    this.pts.sort((a, b) => a.s - b.s);
  }

  /** El punto del suelo a s px andados */
  at(s: number) {
    const P = this.pts; let a = 0, b = P.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (P[m].s > s) b = m; else a = m; }
    const t = clamp((s - P[a].s) / (P[b].s - P[a].s || 1), 0, 1);
    return { x: P[a].x + (P[b].x - P[a].x) * t, y: P[a].y + (P[b].y - P[a].y) * t };
  }

  /** Hacia dónde se levanta lo construido en s: hacia arriba, y en lo muy empinado, hacia fuera de la pared */
  out(s: number) {
    const a = this.at(s - 34), b = this.at(s + 34), l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let nx = (b.y - a.y) / l, ny = -(b.x - a.x) / l;
    if (ny > 0) { nx = -nx; ny = -ny; }
    const w = sm(0.6, 0.95, Math.abs(nx)), x = nx * w, y = -1 + (ny + 1) * w, m = Math.hypot(x, y);
    return { x: x / m, y: y / m };
  }

  /** Los puntos entre s0 y s1 */
  span(s0: number, s1: number) { return this.pts.filter((p) => p.s >= s0 && p.s <= s1); }
}

/** El terreno de verdad, a trozos según se pregunta */
export class Rock {
  private chunks = new Map<string, { field: Float32Array; under: Float32Array }>();
  constructor(private gen: WorldGenerator) {}

  /** ¿Hay terreno macizo en (x, y)? (las losas de los badlands no cuentan: son fondo) */
  at(x: number, y: number) {
    const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE), k = cx + ',' + cy;
    let c = this.chunks.get(k);
    if (!c) this.chunks.set(k, c = this.gen.generateChunk(cx, cy));
    const fx = (x - cx * CHUNK_SIZE) / GEN_STEP, fy = (y - cy * CHUNK_SIZE) / GEN_STEP, i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j, q = j * K + i;
    const mix = (f: Float32Array) => (f[q] * (1 - tx) + f[q + 1] * tx) * (1 - ty) + (f[q + K] * (1 - tx) + f[q + K + 1] * tx) * ty;
    return mix(c.field) <= 0 && mix(c.under) >= -(SURFACE_BG_MARGIN + SLAB_ABOVE);
  }
}

/** El sitio del nido del tramo c, o null */
export function findNest(gen: WorldGenerator, seed: number, c: number, half: (seed: number) => [number, number]): { land: Land; rock: Rock; seed: number } | null {
  const r = (k: number) => hashSeq(seed + 6121, c, k);
  if (r(0) > NEST_CHANCE) return null;
  const rock = new Rock(gen), STEP = 4;
  for (let t = 0; t < NEST_TRIES; t++) {
    const x = Math.round((c * NEST_CELL + NEST_REACH + r(10 + t) * (NEST_CELL - 2 * NEST_REACH)) / 2) * 2;
    if (Math.abs(x) < NEST_START_CLEAR || gen.houses.near(x - 520, x + 520).length || gen.wrecks.near(x - 420, x + 420)) continue;
    let ok = true;
    for (let q = -240; q <= 240 && ok; q += 20) if (gen.poolDipAt(x + q) > 0 || gen.ruins.over(x + q)) ok = false;
    if (!ok || gen.mouthIn(x - NEST_REACH - 60, x + NEST_REACH + 60)) continue;
    const line: number[] = [], x0 = x - NEST_REACH;
    for (let i = 0; i <= NEST_REACH * 2 / STEP && ok; i++) {
      const X = x0 + i * STEP;
      let y = gen.surfaceHeight(X) - 40, n = 0;
      while (rock.at(X, y) && n++ < 60) y -= 8;
      for (n = 0; !rock.at(X, y) && n < 260; n++) y++;
      if (n >= 260) ok = false;                         // no hay suelo: una boca
      line.push(y);
    }
    if (!ok) continue;
    const own = 1 + Math.floor(r(2) * 1e6), lean = line[line.length - 40] - line[40], dir = Math.abs(lean) > 40 ? -Math.sign(lean) : r(3) < 0.5 ? 1 : -1;
    const land = new Land(x, dir, line, x0, STEP), [s0, s1] = half(own), on = land.span(s0, s1);
    if (Math.max(...on.map((p) => p.y)) - Math.min(...on.map((p) => p.y)) > TALL) continue;
    // Ni un hueco en la roca de debajo, ni un poco más allá a los lados: ahí hay una cueva, o su entrada
    // (y si el suelo está mucho más abajo de donde debería, es que se ha metido por la boca)
    for (const p of land.span(s0 - 70, s1 + 70)) {
      const g = line[Math.round((p.x - x0) / STEP)];
      if (g > Math.max(gen.surfaceHeight(p.x - 8), gen.surfaceHeight(p.x), gen.surfaceHeight(p.x + 8)) + MOUTH) ok = false;
      for (let d = 8; d <= ROCK && ok; d += 6) if (!rock.at(p.x, g + d)) ok = false;
      if (!ok) break;
    }
    if (ok) return { land, rock, seed: own };
  }
  return null;
}
