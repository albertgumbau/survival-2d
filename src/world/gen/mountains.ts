import { mulberry32, hashInt } from '../../util/random';
import { clamp01, smooth01 } from '../../util/math';
import { Noise } from '../noise';
import type { Surface } from './surface';
import { S, N, FIELD_RANGE } from './field';
import {
  MOUNTAIN_ROOF, MOUNTAIN_MOUTH_MAX, MOUNTAIN_TIP, PLAYER_HEIGHT, MOUNTAIN_FORMS, MOUNTAIN_CELL, MOUNTAIN_CHANCE, MOUNTAIN_HALF, MOUNTAIN_HEIGHT, MOUNTAIN_OVERHANG, MOUNTAIN_CLEAR, MOUNTAIN_SLATE_BELOW, MOUNTAIN_FOOT, MOUNTAIN_EXIT_MAX, MOUNTAIN_TUNNEL, RELIEF_OVERHANG,
} from '../../config';

// Montañas: macizos sueltos (como mucho uno por tramo). Su perfil se levanta con crestas y luego se erosiona de verdad: la
// roca va en estratos inclinados, las capas blandas retroceden y las duras quedan en pared, y lo que cae se amontona al pie.
// Aquí se decide su forma y el plano de sus cuevas (salas y bocas); las excava caves.ts.

/** Sitio donde poner cosas: por fuera, tal como sale el terreno (el más suave que haya). y = el suelo, hw = media anchura */
export interface Poi { kind: 'ledge' | 'mouth' | 'room' | 'summit'; x: number; y: number; hw: number }
export interface Room { x: number; floor: number; rx: number; ry: number }
/** open = lo que entra (px) hasta que hay techo de sobra: solo ahí se puede abrir la ladera */
export interface Mouth { room: number; x: number; floor: number; dir: number; open: number }
/** Salida de una sala sin más camino que el de llegada: una rampa que sube hasta la ladera. rise = lo que sube por px */
export interface Exit extends Mouth { from: Room; rise: number }
export interface Mountain {
  c: number; x: number; half: number;
  /** Salas de abajo arriba. Cada una se une con la siguiente */
  rooms: Room[];
  /** Salas a un lado, unidas a la sala `to` */
  side: (Room & { to: number })[];
  /** Bocas: túnel de la sala k a la pared, a la altura del suelo de la sala o algo más arriba */
  mouths: Mouth[];
  exits: Exit[];
  pois: Poi[];
}
interface Shape {
  x: number; half: number; H: number; phase: number; rng: () => number;
  /** Lo que bajan los estratos por cada px hacia la derecha */
  dip: number;
  layers: Float32Array;
  /** Cuánto tiene de sierra y dónde cae la cumbre (los usa erode) */
  range: number; sx: number;
  /** Altura (y) del terreno cada STEP px desde x0. null = aún no se ha erosionado: tarda, y para saber dónde hay montaña no hace falta */
  x0: number; ys: Float32Array | null;
}

interface Column { x: number; m: Shape | null; w: number; g: number; far: number; bend: number; natural: number; top?: number; low?: number }

const FOOT = 90;       // a cada lado, lo que tarda el bioma en empezar (px)
const LAYERS = 5200;   // alto de la tabla de estratos (px)
const STEP = 4;        // separación entre puntos del perfil (px)
const TIP = 9;         // media anchura de lo que ya no es una punta (puntos del perfil)

export class Mountains {
  private shapes = new Map<number, Shape | null>();
  private plans = new Map<number, Mountain>();
  private tops = new Map<number, number>();
  private zones = new Map<number, { x: number; hw: number }[]>();
  private noise: Noise;

  constructor(private seed: number, private s: Surface) { this.noise = new Noise(seed + 53); }

  private shape(c: number): Shape | null {
    const hit = this.shapes.get(c);
    if (hit !== undefined) return hit;
    const rng = mulberry32(hashInt(c, 4421, this.seed));
    const go = rng() < MOUNTAIN_CHANCE;
    const half = MOUNTAIN_HALF[0] + rng() * (MOUNTAIN_HALF[1] - MOUNTAIN_HALF[0]);
    const x = Math.round((c + 0.3 + rng() * 0.4) * MOUNTAIN_CELL);
    // Las anchas tienden a ser las altas
    const k = 0.6 * (half - MOUNTAIN_HALF[0]) / (MOUNTAIN_HALF[1] - MOUNTAIN_HALF[0]) + 0.4 * rng();
    const H = MOUNTAIN_HEIGHT[0] + k * (MOUNTAIN_HEIGHT[1] - MOUNTAIN_HEIGHT[0]);
    let out: Shape | null = null;
    if (go && Math.abs(x) - half > MOUNTAIN_CLEAR) {
      out = { x, half, H, phase: rng() * 100, rng, dip: (rng() < 0.5 ? -1 : 1) * (0.06 + rng() * 0.3), range: rng(), sx: (rng() - 0.5) * 1.1, x0: x - half, ys: null, layers: new Float32Array(0) };
      out.layers = this.strata(out.phase);
    }
    this.shapes.set(c, out);
    return out;
  }

  /** El perfil de la montaña del tramo c (null = no hay). Un hilo lo calcula y se lo da a otro (give), que así no espera */
  profile(c: number): Float32Array | null { const m = this.shape(c); return m && (m.ys ??= this.erode(m)); }
  give(c: number, ys: Float32Array) { const m = this.shape(c); if (m) m.ys ??= ys; }

  private lastC = NaN;
  private lastShape: Shape | null = null;
  private shapeAt(x: number): Shape | null {
    const c = Math.floor(x / MOUNTAIN_CELL);                   // (nunca se sale de su tramo: ver MOUNTAIN_HALF)
    if (c !== this.lastC) { const s = this.shape(c); this.lastShape = s; this.lastC = c; }
    const m = this.lastShape;
    return m && Math.abs(x - m.x) < m.half + FOOT ? m : null;
  }

  /** Montaña en la columna x: 0 = nada, 1 = dentro. Suave en el pie */
  weight(x: number): number {
    const m = this.shapeAt(x);
    return m ? smooth01((m.half + FOOT - Math.abs(x - m.x)) / FOOT) : 0;
  }

  /** Lo que están desplazados los estratos en la columna x */
  private bend(m: Shape, x: number): number { return m.dip * (x - m.x) + 30 * this.noise.noise2(x * 0.0025, m.phase + 3); }
  /** Dureza de la roca a la altura v (ya sin su inclinación): 0 = capa blanda, 1 = dura */
  private layer(m: Shape, v: number): number {
    const i = Math.max(0, Math.min(m.layers.length - 1, Math.round((v + LAYERS / 2) / 2)));
    return m.layers[i];
  }
  /** Los estratos, de arriba abajo (una muestra cada 2 px): bancos gruesos y, dentro, capas finas */
  private strata(phase: number): Float32Array {
    const out = new Float32Array(LAYERS / 2);
    for (let i = 0; i < out.length; i++) {
      const v = i * 2;
      out[i] = smooth01((this.noise.noise2(v * 0.0062, phase + 50) + 0.3 * this.noise.noise2(v * 0.03, phase + 70) + 0.15) / 0.45);
    }
    return out;
  }

  /** Crestas: ruido plegado (1 - |ruido|), con el detalle solo donde ya es alto (en los valles se queda suave). ~0..1 */
  private ridges(x: number, ph: number): number {
    let sum = 0, amp = 0.58, w = 1, f = 0.00125;
    for (let o = 0; o < 4; o++) {
      const r = (1 - Math.abs(this.noise.noise2(x * f, ph + o * 17.3))) ** 2;
      sum += r * amp * w;
      w = Math.min(1, r * 1.3); amp *= 0.5; f *= 2.13;
    }
    return sum;
  }

  /** El perfil de la montaña: primero se levanta, luego se desgasta */
  private erode(m: Shape): Float32Array {
    const { range, sx, half, H, phase } = m, n = Math.floor(2 * half / STEP) + 1;
    const ground = new Float32Array(n), rock = new Float32Array(n), scree = new Float32Array(n);
    // De un pico dominante (range 0) a una sierra de cimas parecidas (1); la cumbre, donde caiga (sx)
    for (let i = 0; i < n; i++) {
      const x = m.x0 + i * STEP, u = (x - m.x) / half;
      ground[i] = this.s.naturalHeightF(x);
      const t = clamp01(u < sx ? (u + 1) / (sx + 1) : (1 - u) / (1 - sx));
      const env = (Math.pow(t, 1.15) * (1 - range) + (1 - (1 - t) ** 2.4) * 0.8 * range) * smooth01(t * 5);
      rock[i] = -ground[i] + H * env * (0.3 + 0.95 * this.ridges(x, phase));      // aquí, altura hacia arriba
    }
    const top = (i: number) => rock[i] + scree[i];
    const cut = new Float32Array(n), bend = new Float32Array(n);
    for (let i = 0; i < n; i++) bend[i] = this.bend(m, m.x0 + i * STEP);
    const hardAt = (i: number) => this.layer(m, bend[i] - rock[i]);
    // La ladera ya nace con la forma de sus capas: empinada en los bancos duros y tendida en los blandos (siguiendo su
    // inclinación, no en escalones planos)
    let mean = 0;
    const lo = -H * 1.3, sum = new Float32Array(Math.ceil((H * 1.3 + 500) / 2));
    for (let k = 0; k < sum.length; k++) mean += this.layer(m, lo + k * 2) / sum.length;
    for (let k = sum.length - 2; k >= 0; k--) sum[k] = sum[k + 1] + (this.layer(m, lo + k * 2) - mean) * 2;
    for (let i = 0; i < n; i++) {
      const up = rock[i] + ground[i], k = Math.round((bend[i] - rock[i] - lo) / 2), k0 = Math.round((bend[i] + ground[i] - lo) / 2);
      const at = (q: number) => sum[Math.max(0, Math.min(sum.length - 1, q))];
      rock[i] = -ground[i] + Math.max(0, up + 1.45 * (at(k) - at(k0)) * clamp01(up / 150));
    }
    for (let it = 0; it < 260; it++) {
      // Desgaste: la ladera retrocede, mucho más deprisa en lo blando. Bajo los derrubios, nada
      if (it < 200) {
        for (let i = 1; i < n - 1; i++) {
          const slope = Math.max(0, top(i) - Math.min(top(i - 1), top(i + 1))) / STEP;
          const soft = 1 - hardAt(i);
          cut[i] = scree[i] > 3 ? 0 : (0.03 + 0.97 * soft * soft) * Math.min(slope, 2.5) * 0.75;
        }
        for (let i = 1; i < n - 1; i++) { rock[i] -= cut[i]; scree[i] += cut[i] * 0.12; }   // casi todo se lo lleva el agua
      }
      // Desprendimientos: cada roca aguanta una pendiente; lo que se pasa cae al vecino y se queda como derrubio
      for (let i0 = 1; i0 < n - 1; i0++) {
        const i = it & 1 ? n - 1 - i0 : i0, j = top(i - 1) < top(i + 1) ? i - 1 : i + 1, d = top(i) - top(j);
        if (d <= 0) continue;
        if (scree[i] > 0) {
          const move = Math.min(scree[i], Math.max(0, d - 0.62 * STEP) * 0.45);
          scree[i] -= move; scree[j] += move;
        }
        const h = hardAt(i), hold = (0.8 + 4.2 * h * h) * STEP, r = rock[i] - top(j) - hold;
        if (r > 0) { rock[i] -= r * 0.3; scree[j] += r * 0.3 * 0.5; }
      }
    }
    // Puntas: lo que asoma estrecho sobre lo de alrededor se queda en poca cosa (un núcleo duro solo dejaba un pincho)
    const slide = (a: Float32Array, pick: (p: number, q: number) => number) => a.map((_, i) => {
      let v = a[i];
      for (let k = Math.max(0, i - TIP); k <= Math.min(n - 1, i + TIP); k++) v = pick(v, a[k]);
      return v;
    });
    const wide = slide(slide(rock.map((_, i) => top(i)), Math.min), Math.max);
    for (let i = 0; i < n; i++) { const e = top(i) - wide[i]; rock[i] -= e - MOUNTAIN_TIP * (1 - Math.exp(-e / MOUNTAIN_TIP)); }
    // Rugosidad: más en la roca viva que en los derrubios. En los bordes, el terreno de siempre
    const ys = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = m.x0 + i * STEP, bare = 1 - Math.min(1, scree[i] / 8) * 0.6;
      const y = -top(i) - bare * (this.noise.noise2(x * 0.03, phase + 7) * 6 + this.noise.noise2(x * 0.085, phase + 9) * 3.5);
      ys[i] = ground[i] + Math.min(0, y - ground[i]) * smooth01(Math.min(i, n - 1 - i) * STEP / 160);
    }
    return ys;
  }

  /** Altura del terreno en x con la montaña (antes de los salientes de las paredes) */
  height(x: number): number {
    const m = this.shapeAt(x);
    if (!m) return this.s.naturalHeightF(x);
    const ys = m.ys ??= this.erode(m), f = (x - m.x0) / STEP, i = Math.floor(f);
    if (i < 0 || i >= ys.length - 1) return this.s.naturalHeightF(x);
    return ys[i] + (ys[i + 1] - ys[i]) * (f - i);
  }

  /** Las montañas que quedan cerca de la columna x (dónde están y cuánto suben): el relieve se prepara para ellas */
  shapesNear(x: number): Shape[] {
    const c = Math.floor(x / MOUNTAIN_CELL), out: Shape[] = [];
    for (let k = c - 1; k <= c + 1; k++) { const m = this.shape(k); if (m) out.push(m); }
    return out;
  }

  /** Montaña o, fuera de ellas, el terreno allanado bajo las casas */
  private lift(x: number): number { return this.shapeAt(x) ? this.height(x) : this.s.groundAt(x); }

  /** Píxeles bajo la superficie en (x, y), en vertical. En las paredes las capas blandas quedan metidas y las duras asoman */
  depth(x: number, y: number): number { return this.depthIn(this.column(x), y); }

  /** Lo de depth() que solo depende de la columna: se calcula una vez y sirve para todas sus alturas */
  private column(x: number): Column {
    const m = this.shapeAt(x), w = this.weight(x);
    if (!m || w <= 0) {
      // Pared del relieve: como en las montañas, las capas blandas metidas y las duras fuera (w < 0 = es una)
      const cw = this.s.relief.wall(x);
      if (cw < 0.02) return { x, m: null, w: 0, g: 0, far: 0, bend: 0, natural: this.s.groundF(x) };
      const G = (dx: number) => this.s.groundAt(x + dx), far = clamp01(Math.abs(G(26) - G(-26)) / 80 - 0.4) * (0.3 + 0.7 * this.s.relief.rock(x)), natural = G(0);
      // Sus capas solo mueven el borde entre lo más alto y lo más bajo de alrededor (top..low): fuera de ahí no hay que mirarlas
      let top = natural, low = natural;
      if (far > 0) for (let dx = -Math.ceil(RELIEF_OVERHANG * 1.7); dx <= RELIEF_OVERHANG * 1.7; dx += 1) { const h = G(dx); top = Math.min(top, h); low = Math.max(low, h); }
      return { x, m: null, w: -cw, g: Math.max(-1, Math.min(1, (G(12) - G(-12)) / 24)), far, bend: 0, natural, top: top - 6, low: low + 6 };
    }
    // Hacia dónde cae la ladera (-1..1): en una pared, el terreno se mira algo más afuera (se mete) o más adentro (asoma)
    const g = Math.max(-1, Math.min(1, (this.height(x + 14) - this.height(x - 14)) / 28));
    // En las puntas no: la ladera tiene que seguir cayendo también de lejos (si no, saldrían pagodas)
    const far = clamp01(Math.abs(this.height(x + 55) - this.height(x - 55)) / 110 * 1.3 - 0.35);
    return { x, m, w, g, far, bend: this.bend(m, x), natural: 0 };
  }
  private depthIn(c: Column, y: number): number {
    const { x, m, w, g, far } = c;
    if (!m) return w < 0 && far > 0 && y > c.top! && y < c.low! ? y - this.s.groundAt(x + g * (1.1 - 2 * this.s.relief.hard(x, y) + this.noise.noise2(x * 0.012, y * 0.011) * 0.4) * far * RELIEF_OVERHANG * -w) : y - c.natural;
    const n = (0.6 - this.layer(m, y + c.bend) + this.noise.noise2(x * 0.011, y * 0.021) * 0.5) * far;
    return y - this.height(x + g * Math.max(-1, Math.min(1, n)) * MOUNTAIN_OVERHANG * w);
  }

  /** Lo primero que se encuentra bajando desde el cielo en la columna x (null = no hay montaña) */
  top(xf: number): number | null {
    const x = Math.round(xf);
    const over = this.weight(x) > 0 ? MOUNTAIN_OVERHANG : this.s.relief.wall(x) >= 0.02 ? Math.ceil(RELIEF_OVERHANG * 1.7) : 0;
    if (!over) return null;
    const hit = this.tops.get(x);
    if (hit !== undefined) return hit;
    if (this.tops.size > 40000) this.tops.clear();
    let y = Infinity;
    for (let dx = -over; dx <= over; dx += 2) y = Math.min(y, this.lift(x + dx));
    const col = this.column(x);
    let d = this.depthIn(col, y);
    for (let i = 0; i < 600 && d < 0; i++) { y += Math.min(3, Math.max(0.25, -d)); d = this.depthIn(col, y); }
    this.tops.set(x, y);
    return y;
  }

  private cragMemo = new Float64Array(2048).fill(NaN);
  /** Pizarra en (x, y): 0..1, 0.5 = el borde. La montaña entera, y por debajo acaba mezclándose con la tierra */
  slateAt(x: number, y: number): number {
    const m = this.shapeAt(x);
    if (!m) {                                                  // las sierras del relieve
      // (en lo llano, tierra; y al pie, cada vez más parches de la tierra de los valles)
      const R = this.s.relief, q = (x * 0.25) & 1023, M = this.cragMemo;
      if (M[q * 2] !== x) { M[q * 2] = x; M[q * 2 + 1] = R.crag(x) * (1 - R.low(x)); }
      const c = M[q * 2 + 1];
      if (c < 0.05) return 0;
      const n = this.noise.fbm2(x * 0.012 + 80, y * 0.012, 2), foot = 1 - smooth01((R.foot(x) - y) / MOUNTAIN_FOOT);
      const earth = foot > 0 ? foot * Math.max(0, 1.5 + 2.8 * this.noise.noise2(x * 0.0032 + 17, y * 0.0045)) : 0;
      return clamp01(0.5 + Math.min((c - 0.4) * 4, (this.s.groundAt(x) + MOUNTAIN_SLATE_BELOW - y) / 90) - earth + n * 0.6) * smooth01(c * 3);
    }
    const g = this.s.naturalHeightF(x), n = this.noise.fbm2(x * 0.012 + 80, y * 0.012, 2);
    const up = (g - this.height(x)) / 45 - 0.4, down = (g + MOUNTAIN_SLATE_BELOW - y) / 90;
    return clamp01(0.5 + Math.min(up, down) + n * 0.6) * smooth01(this.weight(x) * 2);
  }

  /** ¿Hay formaciones (arcos y pilares, ver badlands.ts) en la columna x? margin = px de más a cada lado */
  formAt(x: number, margin = 0): boolean {
    return this.shapeAt(x) !== null && this.formZones(Math.floor(x / MOUNTAIN_CELL)).some((z) => Math.abs(x - z.x) < z.hw + margin);
  }

  /** Dónde salen: en collados, rellanos y crestas anchas, nunca en una ladera empinada, en la cumbre ni delante de una boca */
  private formZones(c: number): { x: number; hw: number }[] {
    const hit = this.zones.get(c);
    if (hit) return hit;
    const out: { x: number; hw: number }[] = [], m = this.shape(c), plan = this.plan(c);
    this.zones.set(c, out);
    if (!m || !plan) return out;
    const rng = mulberry32(hashInt(c, 6607, this.seed));
    for (let t = 0; t < 240 && out.length < MOUNTAIN_FORMS; t++) {
      const x = Math.round(m.x + (rng() - 0.5) * 1.8 * m.half), hw = 220 - 130 * (t / 240) + rng() * 60;   // primero se buscan sitios anchos
      if (Math.abs(x - m.x) > m.half - hw - 120 || this.s.naturalHeightF(x) - this.height(x) < 120) continue;
      if (out.some((z) => Math.abs(z.x - x) < z.hw + hw + 200)) continue;
      if (plan.pois.some((p) => (p.kind === 'mouth' || p.kind === 'summit') && Math.abs(p.x - x) < hw + 110)) continue;
      // Suave de punta a punta y sin baches grandes
      const a = this.height(x - hw), b = this.height(x + hw);
      if (Math.abs(b - a) > hw * 0.95) continue;
      let ok = true;
      for (let d = -hw; d <= hw && ok; d += 12) ok = Math.abs(this.height(x + d) - (a + (b - a) * (d + hw) / (2 * hw))) < 55;
      if (ok) out.push({ x, hw });
    }
    return out;
  }

  /** Cuánto se puede abrir la ladera en (x, y): 1 = en una boca, 0 = tiene que quedar techo */
  static openAt(bs: (Mouth & { rise?: number })[], x: number, y: number): number {
    let o = 0;
    for (const b of bs) {
      const into = (b.x - x) * b.dir;                          // hacia dentro de la montaña
      o = Math.max(o, Math.min(clamp01((Math.min(b.open, MOUNTAIN_MOUTH_MAX) + 30 - into) / 30), clamp01((into + 80) / 30), clamp01((100 - Math.abs(y - b.floor - (b.rise ?? 0) * into + 45)) / 30)));
    }
    return o;
  }

  near(x0: number, x1: number): Mountain[] {
    const out: Mountain[] = [];
    for (let c = Math.floor(x0 / MOUNTAIN_CELL); c <= Math.floor(x1 / MOUNTAIN_CELL); c++) {
      const m = this.plan(c);
      if (m && m.x + m.half >= x0 && m.x - m.half <= x1) out.push(m);
    }
    return out;
  }

  /** El plano de la montaña del tramo c: salas, bocas y repisas */
  private plan(c: number): Mountain | null {
    const hit = this.plans.get(c);
    if (hit) return hit;
    const m = this.shape(c);
    if (!m) return null;
    const { rng } = m;
    const out: Mountain = { c, x: m.x, half: m.half, rooms: [], side: [], mouths: [], exits: [], pois: [] };
    this.plans.set(c, out);
    let ref = Infinity, topY = Infinity, topX = m.x;
    for (let x = Math.round(m.x - m.half); x <= m.x + m.half; x += 8) {
      ref = Math.min(ref, this.s.naturalHeightF(x));
      const h = this.height(x);
      if (h < topY) { topY = h; topX = x; }
    }
    // Dónde sale al aire quien va en horizontal desde la cumbre, a la altura y, hacia dir
    const face = (y: number, dir: number): number => {
      let x = topX;
      while (Math.abs(x - m.x) < m.half && this.height(x) < y) x += dir * 2;
      return x;
    };
    // Una sala necesita roca encima: si cae bajo un collado se corre hacia el centro, y si ni así, baja
    const settle = <T extends Room>(r: T): T => {
      const dir = side0(topX - r.x), cover = (x: number) => {
        let c = Infinity;
        for (let d = -0.7; d <= 0.71; d += 0.2) c = Math.min(c, r.floor - this.height(x + d * r.rx));
        return c;
      };
      const want = r.ry * 1.6 + MOUNTAIN_ROOF * 2;
      for (let d = 0; d <= 160; d += 20) if (cover(r.x + dir * d) >= want) { r.x += dir * d; return r; }
      r.floor += Math.round(want - cover(r.x));
      return r;
    };
    // Salas: de abajo arriba, alternando de lado, mientras quepan
    let y = ref - 30 - rng() * 30, side = rng() < 0.5 ? -1 : 1;
    while (y > topY + (out.rooms.length ? 240 : 170)) {   // (más arriba, la cima quedaría hueca)
      const L = face(y - 40, -1), R = face(y - 40, 1), room = R - L;
      if (room < 300) break;
      const rx = Math.min(room * 0.22, 75 + rng() * 60), ry = 58 + rng() * 26;
      const at = (s: number, rx: number) => (L + R) / 2 + s * Math.min(room / 2 - rx - 60, 520) * (0.3 + rng() * 0.45);
      out.rooms.push(settle({ x: at(side, rx), floor: Math.round(y), rx, ry }));
      // En los pisos anchos, otra sala al otro lado, algo más alta o más baja
      const rx2 = 60 + rng() * 50;
      if (room > 800 && rng() < 0.75) out.side.push(settle({ x: at(-side * 1.5, rx2), floor: Math.round(y + (rng() - 0.5) * 70), rx: rx2, ry: 56 + rng() * 18, to: out.rooms.length - 1 }));
      side = -side;
      y -= 195 + rng() * 80;
    }
    // Bocas: una sala cruza la montaña de lado a lado; las demás salen por su lado más cercano (casi siempre)
    const cross = out.rooms.length > 1 ? 1 + Math.floor(rng() * Math.min(2, out.rooms.length - 1)) : 0;
    // Una boca, si la ladera es bastante empinada para que la cueva tenga techo enseguida
    const tryMouth = (k: number, dir: number, fl: number): Mouth | null => {
      const r = out.rooms[k], fx = face(fl - 30, dir);
      if (Math.abs(fx - m.x) > m.half - 30 || Math.abs(fx - r.x) < r.rx) return null;
      let open = 0;
      while (open < 600 && this.height(fx - dir * open) > fl - PLAYER_HEIGHT - 8 - MOUNTAIN_ROOF) open += 4;
      return { room: k, x: fx, floor: fl, dir, open };
    };
    let spare: Mouth | null = null;                            // la menos mala, por si no hay ninguna buena
    const addMouth = (b: Mouth) => { out.mouths.push(b); out.pois.push({ kind: 'mouth', x: b.x - b.dir * 40, y: b.floor, hw: 34 }); };
    out.rooms.forEach((r, k) => {
      const last = k === out.rooms.length - 1, d = side0(r.x - topX);
      for (const dir of [-1, 1]) {
        if (!(k === cross || last && dir === d || dir === d && rng() < 0.6)) continue;
        const fl = Math.round(r.floor - (last && k !== cross ? 40 : rng() * 24));
        for (const dy of [0, -18, 18, -36, 36, -54, 54]) {       // algo más arriba o más abajo puede haber una pared mejor
          const b = tryMouth(k, dir, fl + dy);
          if (!b || out.mouths.some((o) => Math.abs(o.x - b.x) < 330 && Math.abs(o.floor - b.floor) < (o.dir === dir ? 420 : 270))) continue;   // (ni pegada a otra)
          if (!spare || b.open < spare.open) spare = b;
          if (b.open <= MOUNTAIN_MOUTH_MAX) { addMouth(b); break; }
        }
      }
    });
    if (!out.mouths.length && spare) addMouth(spare);
    const paths = [...out.rooms.slice(1).map((r, k) => [out.rooms[k], r]), ...out.side.map((r) => [out.rooms[r.to], r]),
      ...out.side.filter((r) => r.to > 0).map((r) => [out.rooms[r.to - 1], r]), ...out.mouths.map((b) => [out.rooms[b.room], b])];
    const inside = (d: number) => d > -20 && d < 190;
    // Rellanos: los sitios más suaves que haya dejado la erosión, lejos de las bocas y entre sí
    const free = (x: number, hw: number) => out.pois.every((p) => p.kind === 'room' || Math.abs(p.x - x) > p.hw + hw + 90);
    for (let t = 0, n = 0; t < 120 && n < 6; t++) {
      const x = Math.round(m.x + (rng() - 0.5) * 1.8 * m.half), hw = 32 + rng() * 26, yy = this.height(x);
      if (this.s.naturalHeightF(x) - yy < 90 || !free(x, hw)) continue;
      let lo = Infinity, hi = -Infinity;
      for (let dx = -hw; dx <= hw; dx += 6) { const h = this.height(x + dx); lo = Math.min(lo, h); hi = Math.max(hi, h); }
      if (hi - lo > hw * 0.6) continue;
      // (ni sobre una sala o un túnel: se abriría)
      if (paths.some(([a, b]) => { for (let u = 0; u <= 1; u += 0.05) if (Math.abs(a.x + (b.x - a.x) * u - x) < hw + 70 && inside(a.floor + (b.floor - a.floor) * u - yy)) return true; return false; })) continue;
      if ([...out.rooms, ...out.side].some((r) => Math.abs(r.x - x) < r.rx + hw && yy > r.floor - r.ry * 2 - 40 && yy < r.floor + 60)) continue;
      out.pois.push({ kind: 'ledge', x, y: Math.round(yy), hw }); n++;
    }
    out.pois.unshift({ kind: 'summit', x: topX, y: Math.round(topY), hw: 14 + rng() * 14 });
    for (const r of [...out.rooms, ...out.side]) out.pois.push({ kind: 'room', x: r.x, y: r.floor, hw: r.rx * 0.8 });
    // Salas sin salida: si la ladera no queda lejos, una rampa hasta ella (lo último: así nada de lo demás se mueve)
    const between = (o: Room) => out.rooms.some((a, k) => out.rooms[k + 1] && out.side.find((q) => q.to === k + 1 && (q.x - a.x) * (q.x - out.rooms[k + 1].x) < 0) === o);
    const forms = this.formZones(c), top = out.rooms.length - 1;
    const ends = out.side.filter((o) => !between(o)).map((from) => ({ from, room: from.to }));
    if (top > 0 && !out.mouths.some((b) => b.room === top) && !out.side.some((o) => o.to === top)) ends.push({ from: out.rooms[top] as Room & { to: number }, room: top });
    for (const { from, room } of ends) {
      const b = this.exit(m, out, from, room, forms);
      if (!b) continue;
      out.exits.push(b);
      out.pois.push({ kind: 'mouth', x: b.x - b.dir * 40, y: Math.round(b.floor + b.rise * 74), hw: 34 });
    }
    return out;
  }

  /** La mejor rampa de la sala `from` a la ladera (la más corta que salga por un agujero pequeño), o null si no hay ninguna buena */
  private exit(m: Shape, plan: Mountain, from: Room, room: number, forms: { x: number; hw: number }[]): Exit | null {
    const need = PLAYER_HEIGHT + 8 + MOUNTAIN_ROOF, high = 2 * MOUNTAIN_TUNNEL[1], rooms = [...plan.rooms, ...plan.side];
    let best: Exit | null = null, cost = Infinity;
    for (const dir of [-1, 1]) for (let rise = -0.4; rise < 0.62; rise += 0.1) {
      const floor = (d: number) => from.floor - rise * Math.max(0, d - from.rx);      // d = lo que se ha alejado de la sala
      let d = from.rx;
      while (d < MOUNTAIN_EXIT_MAX && this.height(from.x + dir * d) < floor(d) - 30) d += 4;
      const x = from.x + dir * d, fl = Math.round(floor(d));
      if (d >= MOUNTAIN_EXIT_MAX || d < from.rx + 60 || Math.abs(x - m.x) > m.half - 30) continue;
      const roof = (q: number) => floor(q) - this.height(from.x + dir * q);
      let open = 0;
      while (open < d - from.rx && roof(d - open) < need) open += 4;
      const c = d + 3 * open;
      if (open > (rise < -0.05 ? 0.45 : 1) * MOUNTAIN_MOUTH_MAX || c >= cost) continue;      // (hacia abajo, solo por una pared empinada: si no, es una rendija)
      // Con roca encima todo el camino, y sin cruzarse con otra sala ni salir pegada a otra boca o bajo un arco
      let ok = ![...plan.mouths, ...plan.exits].some((o) => Math.abs(o.x - x) < 330 && Math.abs(o.floor - fl) < 270) && !forms.some((z) => Math.abs(z.x - x) < z.hw);
      for (let q = from.rx; q < d - open && ok; q += 12) {
        const xx = from.x + dir * q, y = floor(q);
        ok = roof(q) > high + MOUNTAIN_ROOF || q > d - open - 120;
        ok &&= !rooms.some((o) => o !== from && Math.abs(o.x - xx) < o.rx + 60 && y > o.floor - 2 * o.ry - 40 && y < o.floor + high + 50);
      }
      if (ok) { cost = c; best = { room, from, x, floor: fl, dir, open, rise }; }
    }
    return best;
  }

  /**
   * Profundidad de cada muestra (rejilla N x N desde x0, y0) como distancia de verdad a la superficie, no en vertical: en una
   * pared, lo vertical crece tan deprisa que la luz no entraría en la roca. null si no toca ninguna montaña
   */
  distance(x0: number, y0: number): Float32Array | null {
    const w = new Float32Array(N);
    let any = false;
    for (let i = 0; i < N; i++) { const r = this.s.relief.wall(x0 + i * S); w[i] = Math.max(this.weight(x0 + i * S), r < 0.02 ? 0 : r); if (w[i] > 0) any = true; }
    if (!any) return null;
    // Del todo dentro o del todo fuera: no hay borde que medir
    let lo = Infinity, hi = -Infinity;
    for (let x = x0 - MOUNTAIN_OVERHANG - S; x <= x0 + N * S + MOUNTAIN_OVERHANG; x += S) { const h = this.lift(x); lo = Math.min(lo, h); hi = Math.max(hi, h); }
    const far = FIELD_RANGE * 1.5;
    if (y0 > hi + far + 20) return new Float32Array(N * N).fill(far);
    if (y0 + N * S < lo - far - 20) return new Float32Array(N * N).fill(-far);
    const d = new Float32Array(N * N), e = new Float32Array(N * N).fill(1e6);
    for (let i = 0; i < N; i++) { const c = this.column(x0 + i * S); for (let j = 0; j < N; j++) d[j * N + i] = this.depthIn(c, y0 + j * S); }
    // Junto al borde, la distancia sale de la pendiente; de ahí se extiende a los dos lados (barridos)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, v = d[k], in0 = v > 0;
      const l = i > 0 ? d[k - 1] : v, r = i < N - 1 ? d[k + 1] : v, u = j > 0 ? d[k - N] : v, b = j < N - 1 ? d[k + N] : v;
      if (l > 0 === in0 && r > 0 === in0 && u > 0 === in0 && b > 0 === in0) continue;
      // Hasta el cruce en cada eje (S si no lo hay cerca) y de ahí a la recta que pasa por los dos
      const cut = (o: number) => o > 0 === in0 ? Infinity : S * v / (v - o);
      const hx = Math.min(cut(l), cut(r)), hy = Math.min(cut(u), cut(b));
      e[k] = hx === Infinity ? hy : hy === Infinity ? hx : hx * hy / Math.max(1e-3, Math.hypot(hx, hy));
    }
    const relax = (j: number, i: number, end: number, step: number) => {
      const row = j * N, up = j > 0 ? -N : 0, down = j < N - 1 ? N : 0;
      for (; i !== end; i += step) {
        const k = row + i, l = i > 0 ? e[k - 1] : 1e6, r = i < N - 1 ? e[k + 1] : 1e6, u = up ? e[k + up] : 1e6, b0 = down ? e[k + down] : 1e6, a = l < r ? l : r, b = u < b0 ? u : b0, near = a < b ? a : b;
        if (near >= e[k]) continue;                               // (lo que saldría es siempre más que la menor de al lado)
        const v = Math.abs(a - b) >= S ? near + S : (a + b + Math.sqrt(2 * S * S - (a - b) * (a - b))) / 2;
        if (v < e[k]) e[k] = v;
      }
    };
    for (let p = 0; p < 2; p++) {
      for (let j = 0; j < N; j++) relax(j, 0, N, 1);
      for (let j = 0; j < N; j++) relax(j, N - 1, -1, -1);
      for (let j = N - 1; j >= 0; j--) relax(j, N - 1, -1, -1);
      for (let j = N - 1; j >= 0; j--) relax(j, 0, N, 1);
    }
    for (let k = 0; k < N * N; k++) {
      // En el pie, de la vertical a la distancia poco a poco
      const v = Math.max(-far, Math.min(far, d[k])), dist = Math.min(e[k], far) * (d[k] > 0 ? 1 : -1);
      d[k] = v + (dist - v) * w[k % N];
    }
    return d;
  }
}

const side0 = (v: number) => (v < 0 ? -1 : 1);
