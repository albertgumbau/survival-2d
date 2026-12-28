// Dibuja las casas en otro hilo: cada una tarda alrededor de un segundo
import { WorldGenerator, type Ahead } from '../../world/gen/generator';
import { buildHouse } from './shape';
import type { World } from '../../world/world';
import type { HouseKind } from '../../world/gen/housePlans';

let gen: WorldGenerator | null = null, tiles: World['ground'] | null = null;

self.onmessage = (e: MessageEvent<{ give: Ahead } | { seed: number; ground: World['ground'] } | { cell: number; kind: HouseKind; house: number; x: number; y: number; sun: [number, number] }>) => {
  const m = e.data;
  if ('give' in m) { gen!.give(m.give); return; }
  if ('seed' in m) { gen = new WorldGenerator(m.seed); tiles = m.ground; return; }
  const g = gen!, im = buildHouse(m.kind, m.house, (d) => g.surfaceHeight(m.x + d) - m.y, m.sun, (dx, dy) => g.sandAt(m.x + dx, m.y + dy), { ...tiles!, x: m.x, y: m.y });
  const all = Object.values(im).filter((v) => ArrayBuffer.isView(v)).map((v) => (v as Uint8Array).buffer as ArrayBuffer);
  (self as unknown as Worker).postMessage({ cell: m.cell, im, sun: m.sun }, all);
};
