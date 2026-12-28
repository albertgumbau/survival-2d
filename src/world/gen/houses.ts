import { hashSeq } from '../../util/random';
import { HOUSES, HOUSE_CELL, HOUSE_GAP, HOUSE_CHANCE, HOUSE_START_CLEAR } from '../../config';
import type { Surface } from './surface';
import { KIND_HALF, kindsAt, type HouseKind } from './housePlans';

/** Lo que ocupa la más grande a cada lado de su centro (px), y hasta dónde baja un sótano */
const HOUSE_HALF = Math.max(...Object.values(KIND_HALF));
export const HOUSE_DEPTH = 200;
const FLAT = 40;                  // más allá de la casa, hasta aquí el terreno es el suyo; de ahí a RAMP más allá vuelve al natural
const RAMP = 240;
const RISE = 46;                  // lo que sube y baja como mucho el terreno de punta a punta: con más, el camino por dentro se rompe
const HILLS = 190;                // y lo que podía subir y bajar antes de suavizarlo: con más, se notaría la obra (en una más ancha que HILLS_HALF, más en proporción)
const HILLS_HALF = 400;

export interface HouseSite { cell: number; x: number; y: number; seed: number;
  kind: HouseKind; half: number;      // qué casa es, y lo que ocupa a cada lado
  /** Altura media del terreno y cuánto se aplana (1 = nada) */
  mean: number; flat: number }

// Dónde hay casas: como mucho una por tramo, fuera de montañas y zonas de mesas. Bajo ella se suaviza el terreno, no hay charcos y las
// cuevas pasan por debajo del sótano (caves.ts). Solo mira la superficie natural: el resto del generador pregunta aquí.
export class HouseSites {
  private sites = new Map<number, HouseSite | null>();

  constructor(private seed: number, private s: Surface) {}

  site(c: number): HouseSite | null {
    let h = this.sites.get(c);
    if (h === undefined) { h = HOUSES ? this.find(c) : null; this.sites.set(c, h); }
    return h;
  }

  has(c: number): boolean { return this.sites.has(c); }
  /** Lo que ya ha buscado otro hilo */
  give(c: number, h: HouseSite | null) { if (!this.sites.has(c)) this.sites.set(c, h); }

  /** Las que tocan las columnas x0..x1. known = solo las que ya se han buscado */
  near(x0: number, x1: number, known = false): HouseSite[] {
    const out: HouseSite[] = [];
    for (let c = Math.floor((x0 - HOUSE_HALF) / HOUSE_CELL); c <= Math.floor((x1 + HOUSE_HALF) / HOUSE_CELL); c++) {
      const h = known ? this.sites.get(c) : this.site(c);
      if (h && h.x + h.half >= x0 && h.x - h.half <= x1) out.push(h);
    }
    return out;
  }

  /** Cuánto manda una casa en la columna x (0..1), y cuál */
  private pull(x: number): { h: HouseSite; w: number } | null {
    const h = this.site(Math.floor(x / HOUSE_CELL));          // (cada una queda entera en su tramo, con sus rampas)
    if (!h) return null;
    const t = 1 - (Math.abs(x - h.x) - h.half - FLAT) / RAMP;
    return t <= 0 ? null : { h, w: t >= 1 ? 1 : t * t * (3 - 2 * t) };
  }

  /** La altura h del terreno en la columna x, suavizada bajo las casas */
  grade(x: number, y: number): number {
    const p = this.pull(x);
    return p ? y + (p.h.mean + (y - p.h.mean) * p.h.flat - y) * p.w : y;
  }

  /** Lo que tiene que bajar una cueva que llega hasta la altura top en la columna x para no tocar la casa */
  sink(x: number, top: number): number {
    const p = this.pull(x);
    return p ? p.w * Math.max(0, p.h.mean + RISE / 2 + HOUSE_DEPTH - top) : 0;
  }

  private find(c: number): HouseSite | null {
    if (hashSeq(this.seed + 9311, c, 0) > HOUSE_CHANCE) return null;
    const STEP = 20, x0 = c * HOUSE_CELL, n = HOUSE_CELL / STEP, H: number[] = [], rock: boolean[] = [], form: boolean[] = [];
    for (let i = 0; i <= n; i++) { const x = x0 + i * STEP; H.push(this.s.baseSurface(x)); rock.push(this.s.mountains.weight(x) > 0); form.push(this.s.mesas(x) > 0.3); }
    // (sin mirar qué salió en los de al lado: cada tramo que se mira obliga a calcular su relieve)
    for (const k of kindsAt(this.seed, c)) { const h = this.fit(c, k, H, rock, form); if (h) return h; }
    return null;
  }

  private fit(c: number, kind: HouseKind, H: number[], rock: boolean[], form: boolean[]): HouseSite | null {
    const STEP = 20, x0 = c * HOUSE_CELL, n = HOUSE_CELL / STEP, half = KIND_HALF[kind], flatTo = half + FLAT, edge = flatTo + RAMP;
    const r = (k: number) => hashSeq(this.seed + 9311, c, k);
    // El sitio más llano del tramo, con algo de azar
    let best = Infinity, at = 0, range = 0;
    // (y lejos de los bordes: así entre dos casas seguidas hay siempre HOUSE_GAP)
    const from = Math.max(edge, HOUSE_GAP / 2) / STEP;
    for (let i = Math.ceil(from); i <= n - from; i += 2) {
      const x = x0 + i * STEP;
      if (Math.abs(x) < HOUSE_START_CLEAR + half) continue;
      const m = Math.ceil(edge / STEP), k = Math.ceil(flatTo / STEP);
      if (rock.slice(i - m, i + m + 1).some(Boolean) || form.slice(i - k, i + k + 1).some(Boolean)) continue;     // (sus rampas sí pueden entrar en ellas)
      const near = H.slice(i - k, i + k + 1), d = Math.max(...near) - Math.min(...near), cost = d + r(10 + i) * 50;
      if (d <= HILLS * Math.max(1, half / HILLS_HALF) && cost < best) { best = cost; at = i; range = d; }
    }
    if (best === Infinity) return null;
    const k = Math.ceil(flatTo / STEP), near = H.slice(at - k, at + k + 1), x = x0 + at * STEP;
    // (x e y, pares: si no, su sitio en el mapa de obstáculos, a mitad de resolución, se redondea según la cámara y la luz parpadea)
    const mean = (Math.max(...near) + Math.min(...near)) / 2, flat = Math.min(1, RISE / range);
    return { cell: c, kind, half, x, y: Math.floor((mean + (H[at] - mean) * flat) / 2) * 2, seed: 1 + Math.floor(r(2) * 1e6), mean, flat };
  }
}
