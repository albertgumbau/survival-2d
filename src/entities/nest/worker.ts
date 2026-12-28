// Busca el sitio de cada nido y lo dibuja, en otro hilo
import { WorldGenerator, type Ahead } from '../../world/gen/generator';
import { findNest } from './land';
import { buildNest, nestSpan } from './shape';

let gen: WorldGenerator | null = null, world = 0;

self.onmessage = (e: MessageEvent<{ give: Ahead } | { seed: number } | { cell: number }>) => {
  const m = e.data;
  if ('give' in m) { gen!.give(m.give); return; }
  if ('seed' in m) { gen = new WorldGenerator(m.seed); world = m.seed; return; }
  const g = gen!, s = findNest(g, world, m.cell, nestSpan), im = s && buildNest(s.land, (x, y) => s.rock.at(x, y), (x, y) => g.sandAt(x, y), s.seed);
  (self as unknown as Worker).postMessage({ cell: m.cell, im }, im ? [im.deep, im.color, im.normal, im.occ, im.tiles].map((v) => v.buffer as ArrayBuffer) : []);
};
