import { WRECK_CELL, WRECK_CHANCE, WRECK_RELIEF, WRECK_SLOPE, WRECK_WIDTH } from '../../config';
import { hashSeq } from '../../util/random';
import type { Surface } from './surface';
import type { HouseSites } from './houses';
import { buildWreck, type WreckShape } from './wreckShape';

// Dónde va cada zona arruinada: el sitio más llano de cada tramo del mundo, sin casas. Solo mira el relieve y las casas: los
// charcos, las bocas de cueva, los badlands y los nidos preguntan aquí y se apartan. Las ruinas pequeñas no estorban: quedan detrás.

export interface WreckSite { cell: number; x0: number; x1: number; seed: number }
const EDGE = 200, STEP = 20;

/** El tramo de la columna x (el del inicio, centrado en él: ahí nunca hay) */
export const wreckCell = (x: number) => Math.floor(x / WRECK_CELL + 0.5);
export const wreckSpan = (c: number): [number, number] => [(c - 0.5) * WRECK_CELL, (c + 0.5) * WRECK_CELL];

export class WreckSites {
  private known = new Map<number, WreckSite | null>();
  constructor(private seed: number, private s: Surface, private houses: HouseSites) {}

  site(c: number): WreckSite | null {
    let w = this.known.get(c);
    if (w === undefined) this.known.set(c, w = this.find(c));
    return w;
  }
  has(c: number) { return this.known.has(c); }
  /** Lo que ya ha buscado otro hilo */
  give(c: number, w: WreckSite | null) { if (!this.known.has(c)) this.known.set(c, w); }

  /** ¿Hay alguna entre x0 y x1? */
  near(x0: number, x1: number): boolean {
    for (let c = wreckCell(x0); c <= wreckCell(x1); c++) { const w = this.site(c); if (w && w.x0 < x1 && w.x1 > x0) return true; }
    return false;
  }

  private shapes = new Map<number, WreckShape>();
  /** La forma de la que pasa por la columna x, si pasa alguna */
  shape(x: number): WreckShape | null {
    const w = this.site(wreckCell(x));
    if (!w || x < w.x0 || x >= w.x1) return null;
    let s = this.shapes.get(w.cell);
    if (!s) { if (this.shapes.size > 2) this.shapes.clear(); this.shapes.set(w.cell, s = buildWreck((q) => Math.floor(this.s.surfaceHeightF(q)), w.x0, w.seed)); }
    return s.has(x) ? s : null;
  }

  private find(c: number): WreckSite | null {
    const r = (k: number) => hashSeq(this.seed + 8219, c, k);
    if (c === 0 || r(0) > WRECK_CHANCE) return null;
    const from = wreckSpan(c)[0], n = Math.floor(WRECK_CELL / STEP), H = Array.from({ length: n + 1 }, (_, i) => this.s.baseSurface(from + i * STEP)), wide = Math.ceil(WRECK_WIDTH / STEP);
    let best = Infinity, at = 0;
    for (let i = EDGE / STEP; i + wide <= n - EDGE / STEP; i += 4) {
      const x = from + i * STEP;
      if (this.houses.near(x - 280, x + WRECK_WIDTH + 280).length) continue;                // (con sus rampas)
      const on = H.slice(i, i + wide + 1), drop = Math.max(...on) - Math.min(...on);
      let steep = 0; for (let k = 10; k < on.length; k++) steep = Math.max(steep, Math.abs(on[k] - on[k - 10]));
      const cost = drop + steep * 1.5 + r(10 + i) * 60;
      if (drop > WRECK_RELIEF || steep > WRECK_SLOPE || cost >= best) continue;
      best = cost; at = x;
    }
    return best === Infinity ? null : { cell: c, x0: at, x1: at + WRECK_WIDTH, seed: 1 + Math.floor(r(1) * 1e6) };
  }
}
