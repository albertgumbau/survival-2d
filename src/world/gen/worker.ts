// Genera chunks en otro hilo: así generar (4-10 ms cada uno) no frena los frames al moverse.
// Mismo generador y misma semilla que el hilo principal: sale exactamente lo mismo.
import { WorldGenerator, type Ahead } from './generator';

let gen: WorldGenerator | null = null;

self.onmessage = (e: MessageEvent<{ seed: number } | { kind: Ahead['kind']; c: number } | { cx: number; cy: number }>) => {
  const m = e.data;
  if ('seed' in m) { gen = new WorldGenerator(m.seed); return; }
  if ('kind' in m) { self.postMessage(gen!.find(m.kind, m.c)); return; }
  const r = gen!.generateChunk(m.cx, m.cy);
  const buffers = [...new Set([r.field.buffer, r.under.buffer, r.sand.buffer, r.moss.buffer, ...(r.build ? [r.build.buffer] : [])])] as ArrayBuffer[];
  (self as unknown as Worker).postMessage({ cx: m.cx, cy: m.cy, ...r }, buffers);
};
