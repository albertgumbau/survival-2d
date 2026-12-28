import type { Ahead, ChunkData, Job, WorldGenerator } from './generator';

// El equipo que calcula el mundo: varios hilos iguales. Lo que cuesta de verdad (un monte, las cuevas de un macizo, dónde va una casa) lo
// calcula uno solo y se lo cuenta a los demás y al hilo principal. Cada cosa espera a que esté hecho aquello de lo que sale, y los trozos
// a la vista van antes que lo que se prepara por si acaso.

export type Arrived = ChunkData & { cx: number; cy: number };
interface Hand { w: Worker; busy: number; far: number }

const id = (j: Job) => j.kind + j.c + ',' + (j.r ?? 0);
const DEEP = 2;                  // encargos seguidos que se le dan a cada hilo (con uno solo esperaría al fotograma siguiente)

export class Crew {
  private hands: Hand[] = [];
  private done = new Set<string>();
  private asked = new Map<string, boolean>();        // (true = lo preparaba por si acaso)
  /** Todo lo que ya se sabe, para contárselo a los hilos que lleguen luego */
  private known: Ahead[] = [];
  private others: Worker[] = [];
  private pending = new Set<number>();
  private ready: Arrived[] = [];
  private onArrive: (() => void) | null = null;

  constructor(seed: number, private gen: WorldGenerator, private key: (cx: number, cy: number) => number) {
    const cores = navigator.hardwareConcurrency || 4, n = Math.max(1, Math.min(6, Math.floor(cores / 2)));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), hand: Hand = { w, busy: 0, far: 0 };
      w.postMessage({ seed });
      w.onmessage = (e: MessageEvent<{ done: Ahead } | { cx: number; cy: number; chunk: ChunkData }>) => {
        const m = e.data;
        hand.busy--;
        if ('done' in m) {
          const k = id(m.done);
          if (this.asked.get(k)) hand.far--;
          this.asked.delete(k); this.done.add(k); this.known.push(m.done);
          this.gen.give(m.done);
          for (const h of this.hands) if (h !== hand) h.w.postMessage({ give: m.done });
          for (const o of this.others) o.postMessage({ give: m.done });
        } else { this.pending.delete(this.key(m.cx, m.cy)); this.ready.push({ cx: m.cx, cy: m.cy, ...m.chunk }); }
        this.onArrive?.();
      };
      this.hands.push(hand);
    }
  }

  /** Otro hilo que también usa el generador (casas, nidos): se le cuenta lo que ya se sabe y lo que vaya saliendo */
  tell(w: Worker) { this.others.push(w); for (const a of this.known) w.postMessage({ give: a }); }

  get waiting() { return this.pending.size; }
  get arrived() { return this.ready.length; }
  isPending(k: number) { return this.pending.has(k); }
  /** Hasta n trozos de los que han llegado */
  take(): Arrived | undefined { return this.ready.shift(); }
  /** Espera a que llegue algo */
  next(): Promise<void> { return new Promise((r) => { this.onArrive = () => { this.onArrive = null; r(); }; }); }

  private free(far = false): Hand | null {
    let best: Hand | null = null;
    for (const h of this.hands) if (h.busy < DEEP && (!best || h.busy < best.busy)) best = h;
    // (lo que es por si acaso no ocupa todos los hilos, ni hace cola)
    if (best && far && (best.busy || this.hands.length > 1 && this.hands.filter((h) => h.far).length >= this.hands.length - 1 || this.hands.length === 1 && this.pending.size)) return null;
    return best;
  }

  /** ¿Está hecho? Si no, lo encarga (o, antes, aquello de lo que sale) */
  want(j: Job, far = false): boolean {
    const k = id(j);
    if (this.done.has(k)) return true;
    if (this.asked.has(k)) return false;
    let ok = true;
    for (const d of this.gen.needs(j)) if (!this.want(d, far)) ok = false;
    if (!ok) return false;
    const h = this.free(far);
    if (!h) return false;
    this.asked.set(k, far); h.busy++; if (far) h.far++;
    h.w.postMessage({ job: j });
    return false;
  }

  /** Encarga un trozo, o lo que le falta para poder hacerlo. false = no queda ningún hilo libre */
  chunk(cx: number, cy: number): boolean {
    const k = this.key(cx, cy);
    if (this.pending.has(k)) return true;
    if (!this.free()) return false;
    let ok = true;
    for (const d of this.gen.chunkNeeds(cx, cy)) if (!this.want(d)) ok = false;
    const h = ok ? this.free() : null;
    if (h) { this.pending.add(k); h.busy++; h.w.postMessage({ cx, cy }); }
    return true;
  }
}
