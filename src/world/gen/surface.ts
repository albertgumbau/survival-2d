import { Noise } from '../noise';
import { Mountains } from './mountains';
import { hashSeq } from '../../util/random';
import { clamp01 } from '../../util/math';
import {
  SURFACE_LEVEL, SURFACE_AMPLITUDE, SURFACE_FREQUENCY, POOL_CELL, POOL_CHANCE, POOL_WIDTH, POOL_DEPTH, POOL_FLATNESS,
  SWAMP_FREQUENCY, GRASS_WATER_REACH, SWAMP_AMOUNT, SWAMP_FLATTEN, SWAMP_DROP, SWAMP_LAKE_CHANCE, SWAMP_LAKE_WIDTH,
  SWAMP_LAKE_DEPTH, SWAMP_PUDDLE_WIDTH, SWAMP_PUDDLE_DEPTH, POOL_BOTTOM_NOISE, BADLANDS_FREQUENCY, BADLANDS_AMOUNT,
} from '../../config';

export interface PoolSite { center: number; half: number; depth: number; level: number }

const MEMO = 4096;

/** La superficie: su altura, los biomas que van por columnas (pantano, badlands) y las cubetas de agua */
export class Surface {
  readonly surfaceNoise: Noise;
  readonly detailNoise: Noise;
  readonly mountains: Mountains;
  private poolSites = new Map<number, PoolSite | null>();
  // Últimas alturas calculadas: al generar se pregunta por las mismas columnas una y otra vez, en cada fila
  private memoX = new Float64Array(MEMO).fill(NaN);
  private memoH = new Float64Array(MEMO);

  constructor(private seed: number) {
    this.surfaceNoise = new Noise(seed);
    this.mountains = new Mountains(seed, this);
    this.detailNoise = new Noise(seed + 7);
  }

  /** La superficie sin cubetas */
  baseSurface(x: number): number {
    const sw = this.swampAt(x);
    return SURFACE_LEVEL + SWAMP_DROP * sw + this.surfaceNoise.fbm2(x * SURFACE_FREQUENCY, 0, 4) * SURFACE_AMPLITUDE * (1 - SWAMP_FLATTEN * sw);
  }

  /** Pantano en la columna x (0..1; más de 0.5 = pantano). Suave en los bordes, así el terreno no salta */
  swampAt(x: number): number {
    const n = this.surfaceNoise.fbm2(x * SWAMP_FREQUENCY + 913.7, 37.1, 2);
    const threshold = (0.5 - SWAMP_AMOUNT) * 0.9;
    return Math.max(0, Math.min(1, 0.5 + (n - threshold) * 4)) * (1 - this.mountains.weight(x));
  }

  /** Badlands en la columna x (0..1; más de 0.5 = badlands). Suave en los bordes. No coincide con el pantano. */
  badlandsAt(x: number): number {
    const n = this.surfaceNoise.fbm2(x * BADLANDS_FREQUENCY + 271.3, 91.7, 2);
    const threshold = (0.5 - BADLANDS_AMOUNT) * 0.9;
    return Math.max(0, Math.min(1, 0.5 + (n - threshold) * 4)) * (1 - this.swampAt(x)) * (1 - this.mountains.weight(x));
  }

  /**
   * Cubeta del tramo c (o null): como mucho una por tramo, solo en zonas planas. Siempre la misma para la semilla.
   * level = altura del agua (el borde de la cubeta), center/half = dónde está, depth = lo honda que es.
   */
  /** Hierba en la columna x (0..1): sale cerca del agua (de las cubetas), más lejos en los lagos grandes; en el pantano,
   *  por todas partes */
  grassAt(x: number): number {
    const c = Math.floor(x / POOL_CELL);
    let g = clamp01((this.swampAt(x) - 0.3) / 0.4);
    for (let k = -1; k <= 1; k++) {
      const st = this.poolSite(c + k);
      if (!st) continue;
      const reach = GRASS_WATER_REACH * (st.half > 60 ? 1.6 : 1);
      const t = clamp01(Math.max(0, Math.abs(x - st.center) - st.half) / reach);
      g = Math.max(g, 1 - t * t * (3 - 2 * t));
    }
    return g;
  }

  poolSite(c: number): PoolSite | null {
    const hit = this.poolSites.get(c);
    if (hit !== undefined) return hit;
    let site: PoolSite | null = null;
    const r = (k: number) => hashSeq(this.seed, c, k);
    // En el pantano siempre hay agua: un lago grande o un charco pequeño
    const swamp = this.swampAt((c + 0.5) * POOL_CELL) > 0.5;
    const lake = swamp && r(5) < SWAMP_LAKE_CHANCE;
    const W = lake ? SWAMP_LAKE_WIDTH : swamp ? SWAMP_PUDDLE_WIDTH : POOL_WIDTH;
    const D = lake ? SWAMP_LAKE_DEPTH : swamp ? SWAMP_PUDDLE_DEPTH : POOL_DEPTH;
    if (swamp || r(1) < POOL_CHANCE) {
      const half = (W[0] + r(2) * (W[1] - W[0])) / 2;
      const depth = D[0] + r(4) * (D[1] - D[0]);
      // El sitio más plano del tramo: alrededor (y un margen) el terreno apenas sube ni baja
      let best = Infinity, center = 0;
      for (let k = 0; k < 24; k++) {
        const cx = (c + 0.1 + k * 0.8 / 23) * POOL_CELL;
        let lo = Infinity, hi = -Infinity;
        for (let dx = -half - 16; dx <= half + 16; dx += 4) { const y = this.baseSurface(cx + dx); lo = Math.min(lo, y); hi = Math.max(hi, y); }
        if (hi - lo < best) { best = hi - lo; center = cx; }
      }
      const dry = this.mountains.weight(center - half - 40) === 0 && this.mountains.weight(center + half + 40) === 0;
      if (dry && !this.dry?.(center - half - 60, center + half + 60) && best <= POOL_FLATNESS * (lake ? 2.5 : 1)) {
        // El agua llega hasta el borde más bajo de los dos (así no se sale por ningún lado)
        let lipL = Infinity, lipR = Infinity;
        for (let dx = half * 0.8; dx <= half + 16; dx += 2) {
          lipL = Math.min(lipL, this.baseSurface(center - dx));
          lipR = Math.min(lipR, this.baseSurface(center + dx));
        }
        site = { center, half, depth, level: Math.floor(Math.max(lipL, lipR)) };
      }
    }
    this.poolSites.set(c, site);
    return site;
  }

  /** Lo que la cubeta de este punto hunde la superficie (0 si no hay cubeta) */
  /** Lo que una cubeta hunde la superficie en x (≈ lo hondo que es el agua ahí; 0 = fuera del agua) */
  poolDipAt(x: number): number { return this.poolDip(x); }

  poolDip(x: number): number {
    const c = Math.floor(x / POOL_CELL);
    for (let k = c - 1; k <= c + 1; k++) {
      const s = this.poolSite(k);
      if (!s) continue;
      // Orillas irregulares (cada lado entra distinto) y fondo con bultos y hoyas, más hondo hacia el centro
      const nb = this.detailNoise.noise2(x * 0.03 + k * 13.1, 51.3), nf = this.detailNoise.noise2(x * 0.011 + k * 7.7, 9.2);
      const u = Math.abs(x - s.center) / s.half + nb * 0.08;
      if (u < 1.25) {
        // Cubeta excavada desde el nivel del agua (no desde el terreno), con orillas en pendiente suave
        const t = Math.max(0, Math.min(1, (1.1 - u) / 0.45));
        const bowl = 1 + POOL_BOTTOM_NOISE * nf + 0.25 * (1 - Math.min(1, u * u));
        const bottom = s.level + Math.max(1, s.depth * bowl) * t * t * (3 - 2 * t);
        return Math.max(0, bottom - this.baseSurface(x));
      }
    }
    return 0;
  }

  /** La superficie con sus cubetas, sin montañas y antes de allanarla bajo los edificios */
  naturalHeightF(x: number): number {
    const k = Math.floor(x) & (MEMO - 1);
    if (this.memoX[k] === x) return this.memoH[k];
    const h = this.baseSurface(x) + this.poolDip(x);
    this.memoX[k] = x; this.memoH[k] = h;
    return h;
  }

  /** Lo pone el generador: donde hay una casa no hay cubetas (ver HouseSites) */
  dry: ((x0: number, x1: number) => boolean) | null = null;

  /** Lo pone el generador: allana el terreno bajo los edificios (ver Buildings.grade) */
  grade: ((x: number, h: number) => number) | null = null;

  /** Lo primero que se pisa bajando desde el cielo (en una montaña, por encima de sus salientes) */
  surfaceHeightF(x: number): number {
    const top = this.mountains.top(x);
    if (top !== null) return top;
    const h = this.naturalHeightF(x);
    return this.grade ? this.grade(x, h) : h;
  }

  /** Altura de la superficie en la columna x (en píxeles) */
  surfaceHeight(x: number): number {
    return Math.floor(this.surfaceHeightF(x));
  }
}
