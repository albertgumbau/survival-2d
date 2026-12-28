import { Graphics } from 'pixi.js';
import { seen, type Way } from './throat';
import { clamp } from '../../util/math';

// La baba de los bichos del nido: hilos que van de la carne a un punto del cuerpo, se estiran, se rompen, se recogen y gotean.
// Nada aparece ni desaparece de golpe. Del que pasa por un agujero solo se dibuja lo que se vería (throat.ts).

const COLOR = 0xc2ae92, ALPHA = 0.72, FADE = 1.9;       // color, lo opaca que es y s que tarda en irse un hilo roto

/** Del borde (x, y) a un punto del cuerpo (bx, by), hasta que mide `len`. on = enganchado; age = s que lleva; mid = lo que queda de él por el
 *  medio (1..0); cut = s desde que se rompió, estando su punta del cuerpo en (ex, ey) y colgando `sag` px; dim = lo que se ve, si va metiéndose en lo oscuro (1..0) */
export interface Strand { x: number; y: number; bx: number; by: number; len: number; way: Way | null; on: boolean; age: number; mid: number; cut: number; ex: number; ey: number; sag: number; wept: boolean; dim?: number }
export const strand = (x: number, y: number, bx: number, by: number, len: number, way: Way | null): Strand => ({ x, y, bx, by, len, way, on: true, age: 0, mid: 1, cut: 0, ex: bx, ey: by, sag: 0, wept: false });
/** ¿Se ha ido del todo? */
export const dry = (s: Strand) => s.cut >= FADE;

const smooth = (v: number) => { const u = clamp(v, 0, 1); return u * u * (3 - 2 * u); };
export class Slime {
  readonly view = new Graphics();
  private drops: { x: number; y: number; vy: number; t: number; end: number }[] = [];
  private wet = false;
  constructor(private solid: (x: number, y: number) => boolean) {}

  /** strands = todos los que hay, con bx, by puestos donde está ahora el cuerpo */
  update(dt: number, strands: Strand[]) {
    const g = this.view, busy = this.drops.length > 0 || strands.length > 0;
    if (!busy && !this.wet) return;
    g.clear(); this.wet = busy;
    const spots = new Map<string, [number, number, number]>();
    let way: Way | null = null, dim = 1;
    const dot = (x: number, y: number, a: number) => { if (way && !seen(way, x, y)) return; a *= dim; const X = Math.round(x), Y = Math.round(y), k = X + ',' + Y, was = spots.get(k); if (!was || was[2] < a) spots.set(k, [X, Y, a]); };
    /** El hilo de (ax, ay) a (bx, by), que cuelga `sag` px y es más gordo en las puntas: solo lo que hay a menos de `reach` (0..0.5) de cada una de
     *  las dos (ends: 1 la primera, 2 la segunda, 3 ambas). a = lo que se ve, y mid = lo que se ve por el medio */
    const thread = (ax: number, ay: number, bx: number, by: number, sag: number, reach: number, a: number, mid: number, ends = 3, drip = 0) => {
      const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) + sag * 2) * 2);
      for (let i = 0; i <= n; i++) {
        const u = i / n, end = Math.min(u, 1 - u);
        if (end > reach || !(ends & (u <= 0.5 ? 1 : 2))) continue;
        const x = ax + (bx - ax) * u, y = ay + (by - ay) * u + sag * 4 * u * (1 - u) + drip * (end / Math.max(reach, 0.05)) ** 2;
        // (hacia donde acaba se va apagando: no hay puntas cortadas)
        const v = a * (mid + (1 - mid) * (1 - smooth(end / Math.max(reach, 0.01))));
        dot(x, y, v); if (end < 0.2) dot(x, y + 1, v); if (end < 0.09) dot(x + 1, y, v);
      }
    };
    for (const s of strands) {
      way = s.way; dim = s.dim ?? 1;
      const born = smooth((s.age += dt) / 0.5);
      if (s.on) {
        const l = Math.hypot(s.bx - s.x, s.by - s.y);
        s.ex = s.bx; s.ey = s.by; s.sag = Math.max(0, s.len - l) * 0.28;
        if (l < s.len) {
          // Nace por las dos puntas hasta juntarse, y al estirarse se afina por el medio
          s.mid += (Math.min(born, 1 - 0.75 * smooth((l / s.len - 0.6) / 0.4)) - s.mid) * (1 - Math.exp(-dt / 0.08));
          thread(s.x, s.y, s.bx, s.by, s.sag, 0.5 * born, born, s.mid);
          continue;
        }
        s.on = false;
      }
      // Roto: el medio se deshace, cada mitad se recoge hacia su lado y lo que queda en el borde gotea y se apaga
      s.cut += dt; s.mid *= Math.exp(-dt / 0.08);
      if (dry(s)) continue;
      const back = smooth((s.cut - 0.05) / 0.7), gone = 1 - smooth((s.cut - 0.5) / (FADE - 0.5));
      thread(s.x, s.y, s.ex, s.ey, s.sag, 0.5 * born * (1 - 0.65 * back), born * gone, s.mid, 1, 6 * smooth(s.cut / 1.1));
      if (back < 1) thread(s.bx + s.x - s.ex, s.by + s.y - s.ey, s.bx, s.by, s.sag, 0.5 * born * (1 - back), born * (1 - back), s.mid, 2);
      if (!s.wept && dim === 1 && s.cut > 0.45 && this.drops.length < 8) { s.wept = true; const k = 0.5 * born * (1 - 0.65 * back); const x = s.x + (s.ex - s.x) * k, y = s.y + (s.ey - s.y) * k + 3; if (!this.solid(x, y)) this.drops.push({ x, y, vy: 0, t: 0, end: 0 }); }
    }
    way = null; dim = 1;
    for (const q of this.drops) {
      q.t += dt;
      if (q.end > 0 || q.t > 0.25 && this.solid(q.x, q.y + 1)) q.end += dt; else if (q.t > 0.2) { q.vy += 260 * dt; q.y += q.vy * dt; }     // se forma, cae y se apaga
      const a = smooth(q.t / 0.25) * (1 - smooth(q.end / 0.35)) * (1 - smooth((q.t - 1.5) / 0.5));
      dot(q.x, q.y, a); dot(q.x, q.y - 1, a * 0.8);
    }
    this.drops = this.drops.filter((q) => q.t < 2 && q.end < 0.35);
    // Por escalones de transparencia: un relleno por cada uno
    for (let k = 1; k <= 8; k++) {
      let any = false;
      for (const [x, y, a] of spots.values()) if (Math.round(a * 8) === k) { g.rect(x, y, 1, 1); any = true; }
      if (any) g.fill({ color: COLOR, alpha: ALPHA * k / 8 });
    }
  }
}
