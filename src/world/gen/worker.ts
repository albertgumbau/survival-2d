// Calcula el mundo en otro hilo: así no frena los fotogramas al moverse. Hay varios (ver crew.ts), con el mismo generador y la misma semilla
// que el hilo principal: sale exactamente lo mismo lo haga quien lo haga.
import { WorldGenerator, type Ahead, type ChunkData, type Job } from './generator';
import { fieldBytes } from './field';

let gen: WorldGenerator | null = null;

self.onmessage = (e: MessageEvent<{ seed: number } | { give: Ahead } | { job: Job } | { cx: number; cy: number }>) => {
  const m = e.data;
  if ('seed' in m) { gen = new WorldGenerator(m.seed); return; }
  if ('give' in m) { gen!.give(m.give); return; }
  if ('job' in m) { self.postMessage({ done: gen!.find(m.job) }); return; }
  const r: ChunkData = gen!.generateChunk(m.cx, m.cy);
  r.bytes = r.plain && r.field[0] > 0 ? undefined : fieldBytes(r);
  // (lo que comparten todos los trozos lisos no se puede ceder: se copia)
  const own = [r.bytes, r.build, ...(r.plain ? r.field[0] > 0 ? [] : [r.sand, r.moss] : [r.field, r.under, r.sand, r.moss])];
  (self as unknown as Worker).postMessage({ cx: m.cx, cy: m.cy, chunk: r }, own.flatMap((a) => (a ? [a.buffer as ArrayBuffer] : [])));
};
