import { mulberry32, hashInt } from '../../util/random';
import { Surface } from './surface';
import type { Ruins } from './ruins';
import { clamp01, mix } from '../../util/math';
import { BADLANDS_CELL, BADLANDS_CHANCE, BADLANDS_HALF, BADLANDS_HEIGHT, CHUNK_SIZE, GEN_STEP, MOUNTAIN_FORM_HEIGHT } from '../../config';

// Formaciones de los badlands (fondo; también salen, en pizarra, en los sitios suaves de las montañas): pilares (butte, columna, tocón) unidos por aletas con arcos, como en Arches.
// Todo es un campo de distancia: > 0 dentro de la roca, < 0 fuera.

/** Hueco de un arco: superelipse (p=2 redonda, p>2 más cuadrada). flat = ventana con suelo (no baja hasta el terreno) */
interface BadOpening { cx: number; a: number; b: number; gy: number; p: number; flat: boolean }
/** Aleta de roca entre dos pilares (como en Arches): cubierta de cima a cima, con huecos debajo */
interface BadFin { xa: number; xb: number; ea: number; eb: number; ya: number; yb: number; ph: number; open: BadOpening[]; y0: number }
interface BadPillar {
  x: number; base: number; H: number; hw: number; flare: number; cap: number; ph: number;
  fins: BadFin[]; linked: boolean;
}
const BAD_CELL = 150;           // ancho de cada tramo de los badlands (un pilar como mucho)
const BAD_CLEAR = 35;           // altura mínima de un hueco de arco
const HOLE_MARGIN = 448;        // cuánto se mira a cada lado para saber si un hueco está cerrado (px)
const HOLE_MIN = 30;            // tamaño mínimo de un hueco para que deje pasar un haz (celdas de GEN_STEP px)
const PILLAR_REACH = 23;        // hasta dónde se mira un pilar más allá de su pie (px)
const BAD_SMOOTH = 6;           // radio de la unión suave entre piezas (px)

/** Un grupo de formaciones: su centro, lo que ocupa a cada lado y lo altas que son (1 = BADLANDS_HEIGHT) */
export interface BadGroup { x: number; hw: number; tall: number }

export class Badlands {
  private groups = new Map<number, BadGroup | null>();
  private badBases = new Map<number, number>();
  private badPillars = new Map<number, BadPillar | null>();

  /** busy = ¿hay una casa o una boca de cueva entre x0 y x1? */
  constructor(private seed: number, private s: Surface, private ruins: Ruins, private busy: (x0: number, x1: number) => boolean) {}

  /** El grupo del tramo c, si lo hay */
  group(c: number): BadGroup | null {
    let g = this.groups.get(c);
    if (g === undefined) { g = this.find(c); this.groups.set(c, g); }
    return g;
  }
  /** Lo que ya ha buscado otro hilo */
  give(c: number, g: BadGroup | null) { if (!this.groups.has(c)) this.groups.set(c, g); }

  /** Cuánto se está dentro de un grupo en la columna x (0..1; 0.5 = su borde). Cada uno queda entero en su tramo */
  groupAt(x: number): number {
    const g = this.group(Math.floor(x / BADLANDS_CELL));
    return g ? clamp01(0.5 + (g.hw - Math.abs(x - g.x)) / 300) : 0;
  }

  /** Busca sitio: llano, rellano, collado o ladera suave, a cualquier altura. Primero uno ancho; si no cabe, cada vez más pequeño */
  private find(c: number): BadGroup | null {
    const r = mulberry32(hashInt(c, 6607, this.seed));
    if (r() > BADLANDS_CHANCE) return null;
    const most = mix(BADLANDS_HALF[0], BADLANDS_HALF[1], r()), tall = 0.72 + 0.33 * r(), T = 60;
    for (let t = 0; t < T; t++) {
      const hw = mix(most, BADLANDS_HALF[0], t / T), room = hw + 200, x = Math.round(c * BADLANDS_CELL + room + r() * (BADLANDS_CELL - 2 * room));
      if (this.s.swampAt(x) > 0.3) continue;
      // De punta a punta, sin mucha cuesta ni escalones grandes
      const a = this.s.surfaceHeightF(x - hw), b = this.s.surfaceHeightF(x + hw);
      if (Math.abs(b - a) > hw * 1.2) continue;
      let ok = true;
      for (let d = -hw; d <= hw && ok; d += 20) ok = Math.abs(this.s.surfaceHeightF(x + d) - (a + (b - a) * (d + hw) / (2 * hw))) < 110;
      if (!ok) continue;
      // Que haya dónde apoyar casi todos sus pilares
      let slots = 0, good = 0;
      for (let k = Math.ceil((x - hw) / BAD_CELL - 0.5); (k + 0.5) * BAD_CELL <= x + hw; k++) { slots++; if (this.stand(k, 0.5, 32) !== null) good++; }
      if (good >= Math.max(2, slots * 0.7) && !this.busy(x - hw - 70, x + hw + 70)) return { x, hw, tall };
    }
    return null;
  }

  /** ¿Puede haber roca de una formación en la columna x? */
  at(x: number): boolean { return this.s.badlandsAt(x) > 0.3 || this.s.mountains.formAt(x, 100) || this.reaches(x); }

  /** ¿Llega hasta x un pilar o una aleta? El último de la zona puede salirse de ella: sin esto acabaría en un corte recto */
  private reaches(x: number): boolean {
    const k0 = Math.floor(x / BAD_CELL);
    for (let k = k0 - 3; k <= k0 + 1; k++) {
      const P = this.badLink(k);
      if (P && (Math.abs(x - P.x) < P.hw + P.flare + PILLAR_REACH || P.fins.some((f) => x > f.xa && x < f.xb))) return true;
    }
    return false;
  }

  /** Lo mismo, contando las ruinas: también son pared de fondo, con sus huecos y sus haces */
  wallAt(x: number): boolean { return this.at(x) || this.ruins.at(x); }

  /** Dónde se apoya un pilar de medio ancho w en el tramo k: lo más cerca de `want` (0..1 del tramo) que haya suelo firme. null = en ningún sitio */
  private stand(k: number, want: number, w: number): number | null {
    for (let t = 0; t < 9; t++) {
      const f = want + (t & 1 ? 1 : -1) * ((t + 1) >> 1) * 0.09, x = (k + f) * BAD_CELL;
      if (f < 0.2 || f > 0.8) continue;
      const base = this.s.surfaceHeightF(x);
      let ok = true;
      for (let d = -w; d <= w && ok; d += 8) ok = this.s.surfaceHeightF(x + d) - base <= 34;      // (si baja más, colgaría; si sube, solo queda más metido)
      if (ok) return x;
    }
    return null;
  }

  /** Suelo de las formaciones: la superficie suavizada (no siguen cada bache) */
  private badBase(x: number): number {
    const hit = this.badBases.get(x);
    if (hit !== undefined) return hit;
    if (this.badBases.size > 20000) this.badBases.clear();
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += this.s.surfaceHeightF(x + k * 20);
    this.badBases.set(x, sum / 7);
    return sum / 7;
  }

  /**
   * Pilar k de los badlands (uno por tramo de BAD_CELL px, o null). Tipos reales: butte (ancho, cima plana), columna,
   * y tocón (bajo y macizo, suelto). Siempre igual para la semilla.
   */
  private badPillar(k: number): BadPillar | null {
    if (this.badPillars.has(k)) return this.badPillars.get(k)!;
    const r = mulberry32(hashInt(k, 7331, this.seed));
    const want = 0.5 + (r() - 0.5) * 0.5, mid = (k + 0.5) * BAD_CELL;
    const x = this.groupAt(mid) > 0.3 ? this.stand(k, want, 32) ?? mid : (k + want) * BAD_CELL;
    const rocky = this.s.mountains.formAt(x), b = rocky ? 1 : this.s.badlandsAt(x);
    let P: BadPillar | null = null;
    if (b > 0.5 && r() < 0.95) {
      const edge = rocky ? MOUNTAIN_FORM_HEIGHT : Math.min(1, 0.4 + (b - 0.5) * 3) * (this.group(Math.floor(x / BADLANDS_CELL))?.tall ?? 1);
      const kind = r();
      // La cima sale de una cresta suave (vecinos a alturas parecidas: las cubiertas no quedan empinadas), más un poco propio
      const ridge = BADLANDS_HEIGHT * edge * (0.5 + 0.55 * (this.s.detailNoise.fbm2(x * 0.0015 + 11.0, 3.7, 2) * 0.5 + 0.5));
      const top = this.badBase(Math.round(x)) - ridge - (r() - 0.5) * 16;
      let H = Math.max(110, this.s.surfaceHeightF(x) - top);
      if (kind >= 0.92) H = Math.max(70, H * (0.5 + r() * 0.25));  // los tocones, más bajos que la cresta
      const hw = kind < 0.3 ? 28 + r() * 22 : kind < 0.92 ? 15 + r() * 10 : 16 + r() * 10;
      P = { x, base: this.s.surfaceHeightF(x), H, hw, flare: 8 + r() * 14, cap: kind >= 0.92 ? 1 : 0, ph: r() * 100, fins: [], linked: false };   // cap = tocón (bajo, suelto, sin arcos)
    }
    // En una ladera, el pie que cuelga acabaría en un corte recto: ahí no hay pilar
    if (P) {
      const w = P.hw + P.flare, low = Math.max(this.s.surfaceHeightF(x - w), this.s.surfaceHeightF(x + w));
      if (low - P.base > 60) P = null;
    }
    if (this.badPillars.size > 2000) this.badPillars.clear();
    this.badPillars.set(k, P);
    return P;
  }

  /**
   * Une el pilar k con el k+1 con una aleta de roca: la cubierta va de la cima de uno a la del otro (así la losa de
   * arriba es continua) y debajo se abre el hueco. Variantes reales: arco simple, arcos gemelos (dos huecos con una pata
   * en medio) y arco doble apilado (hueco grande abajo y una ventana encima, con su propio suelo).
   */
  private badLink(k: number): BadPillar | null {
    const A = this.badPillar(k);
    if (!A || A.linked) return A;
    A.linked = true;
    const r = mulberry32(hashInt(k, 9157, this.seed));
    if (A.cap || r() > 0.92) return A;
    let B = this.badPillar(k + 1), M: BadPillar | null = null;
    if (!B || B.cap) {
      // Puente largo al siguiente, por encima del hueco o del tocón de en medio (queda dentro del arco)
      M = B; B = this.badPillar(k + 2);
      if (!B || B.cap) return A;
    }
    const span = B.x - A.x, ea = A.x + A.hw * 1.05, eb = B.x - B.hw * 1.05, lim = Math.max(0, eb - ea) * 0.8;
    let ya = A.base - A.H, yb = B.base - B.H;
    if (Math.abs(ya - yb) > lim) return A;                          // demasiado empinada: quedaría una pared; van sueltos
    const f: BadFin = { xa: A.x, xb: B.x, ea, eb, ya, yb, ph: r() * 100, open: [], y0: Math.min(ya, yb) - 12 };
    const deck = (cx: number) => ya + (yb - ya) * Math.max(0, Math.min(1, (cx - ea) / (eb - ea)));
    const ground = (cx: number) => A.base + (B.base - A.base) * (cx - A.x) / span;
    if (M && M.base - M.H < Math.max(ya, yb) + 40) return A;       // el tocón de en medio no cabe debajo
    const in0 = A.x + A.hw * 0.85, in1 = B.x - B.hw * 0.85, room = in1 - in0;
    const th = M ? 10 + r() * 8 : 12 + r() * 16;                                      // grosor de la cubierta
    const p = 2 + r() * 1.6;
    const add = (cx: number, a: number, bottom: number, top: number, flat: boolean) => {
      const bb = bottom - top;
      if (bb >= (flat ? 22 : BAD_CLEAR) && a > 12) f.open.push({ cx, a, b: bb, gy: bottom, p, flat });
    };
    const style = r();
    if (room < 40) return A;
    if (!M && style < 0.25 && room > 95) {
      // Gemelos (la columna de en medio, con cuerpo: sus capas le comen hasta 13 px y más fina se partiría en trozos)
      const leg = 18 + r() * 6, a = (room - leg) / 4;
      for (const cx of [in0 + a, in1 - a]) add(cx, a * (0.9 + r() * 0.1), ground(cx), deck(cx) + th, false);
    } else {
      const a = room / 2 * (0.8 + r() * 0.2), cx = in0 + room / 2 + (r() - 0.5) * (room / 2 - a);
      const gnd = ground(cx), top = deck(cx) + th;
      if (!M && style < 0.65 && gnd - top > 125) {
        // Apilado: hueco abajo, suelo, ventana encima
        const lowTop = gnd - (gnd - top) * (0.5 + r() * 0.12), floor = 10 + r() * 8;
        add(cx, a, gnd, lowTop, false);
        const a2 = a * (0.4 + r() * 0.4), cx2 = cx + (r() - 0.5) * (a - a2);
        add(cx2, a2, lowTop - floor, top, true);
      } else add(cx, a, gnd, top, false);
    }
    if (!f.open.length) return A;
    A.fins.push(f);
    return A;
  }

  private holeCols = new Map<number, { top: number; solid: Uint8Array }>();
  private holeMasks = new Map<number, Set<number>>();

  /** Columna i de la rejilla (GEN_STEP px): qué celdas son roca, desde bien por encima de las cimas hasta el suelo */
  private holeCol(i: number) {
    let c = this.holeCols.get(i);
    if (c) return c;
    const x = i * GEN_STEP, h = this.s.surfaceHeightF(x), top = Math.floor((h - (this.ruins.big?.near(x, x + 1) ? 900 : BADLANDS_HEIGHT * 1.5)) / GEN_STEP);
    const solid = new Uint8Array(Math.max(1, Math.ceil(h / GEN_STEP) - top));
    // (con 2 px de más: una cubierta con un agujero de un píxel sigue siendo un techo)
    const bad = this.at(x);
    if (bad || this.ruins.at(x)) for (let j = 0; j < solid.length; j++) solid[j] = (bad ? this.badForm(x, (top + j) * GEN_STEP) : this.ruins.form(x, (top + j) * GEN_STEP)) > -2 ? 1 : 0;
    if (this.holeCols.size > 4000) this.holeCols.clear();
    this.holeCols.set(i, c = { top, solid });
    return c;
  }

  /**
   * Huecos de la pared en la columna de chunks cx: el aire rodeado de roca y suelo por todos lados (arcos y ventanas).
   * Se rellena desde el cielo, como un cubo de pintura: lo que el cielo alcanza no es un hueco (dos pilares sin techo, o
   * con la cubierta partida). Se mira HOLE_MARGIN px a cada lado, más que el arco más ancho: así un hueco sale entero e
   * igual desde cualquier chunk. Devuelve si la celda (columna, fila) de la rejilla es hueco.
   */
  holesFor(cx: number): (i: number, j: number) => boolean {
    const id = (i: number, j: number) => (i - i0) * 65536 + (j + 32768);
    const m = HOLE_MARGIN / GEN_STEP, w = CHUNK_SIZE / GEN_STEP + 1 + 2 * m, i0 = cx * CHUNK_SIZE / GEN_STEP - m;
    let holes = this.holeMasks.get(cx);
    if (!holes) {
      const cols = Array.from({ length: w }, (_, k) => this.holeCol(i0 + k));
      const top = Math.min(...cols.map((c) => c.top)) - 1, H = Math.max(...cols.map((c) => c.top + c.solid.length)) - top + 1;
      const g = new Uint8Array(w * H);                            // 0 = aire, 1 = roca o suelo, 2 = alcanzado
      cols.forEach((c, i) => { for (let j = 0; j < H; j++) { const r = j + top - c.top; g[j * w + i] = r < 0 ? 0 : r >= c.solid.length ? 1 : c.solid[r]; } });
      const stack: number[] = [];
      const push = (k: number) => { if (g[k] === 0) { g[k] = 2; stack.push(k); } };
      const flood = () => {
        const got: number[] = [];
        while (stack.length) {
          const k = stack.pop()!, i = k % w;
          got.push(k);
          if (i > 0) push(k - 1);
          if (i < w - 1) push(k + 1);
          if (k >= w) push(k - w);
          if (k < w * (H - 1)) push(k + w);
        }
        return got;
      };
      for (let i = 0; i < w; i++) push(i);
      for (let j = 0; j < H; j++) { push(j * w); push(j * w + w - 1); }
      flood();
      holes = new Set();
      for (let k = 0; k < g.length; k++) {
        if (g[k] !== 0) continue;
        push(k);
        const cells = flood();
        if (cells.length < (this.ruins.at((i0 + cells[0] % w) * GEN_STEP) ? HOLE_MIN / 3 : HOLE_MIN)) continue;                     // un poro de la roca no deja pasar un haz
        // Una celda más por cada lado: que llegue hasta la misma roca
        for (const c of cells) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) holes.add(id(i0 + c % w + di, top + Math.floor(c / w) + dj));
      }
      if (this.holeMasks.size > 64) this.holeMasks.clear();
      this.holeMasks.set(cx, holes);
    }
    const set = holes;
    return (i, j) => set.has(id(i, j));
  }

  /** Estratos: capas horizontales; las blandas se erosionan más y quedan metidas (px que se meten a esa altura) */
  private badStrata(x: number, y: number): number {
    const L = y / 15 + 0.6 * this.s.detailNoise.noise2(x * 0.003, 2.0);
    const li = Math.floor(L), fr = L - li;
    const h = Math.sin(li * 127.1 + this.seed * 0.013) * 43758.5453;
    const soft = h - Math.floor(h);
    const s = 2 * fr - 1;
    return soft * soft * 5 * (1 - s * s * s * s);
  }

  /**
   * Formación de los badlands en (x, y): > 0 dentro (px), < 0 fuera. Campos de distancia de las piezas, unidos con un
   * máximo suave. Detalles de formaciones reales:
   *  - estratos horizontales: las caras verticales tienen entrantes por capas (no ondas en el eje)
   *  - pie de derrubios: el pilar se abre en la base como un talud
   *  - las cimas y cubiertas son planas: por ahí se anda (losa)
   */
  badForm(x0: number, y0: number): number {
    const N = this.s.detailNoise;
    const x = x0 + 2.5 * N.noise2(x0 * 0.02 + 3.0, y0 * 0.02), y = y0 + 2 * N.noise2(x0 * 0.02 + 41.0, y0 * 0.02 + 7.0);
    const k0 = Math.floor(x / BAD_CELL);
    let G = -99;
    const K = BAD_SMOOTH;
    const smax = (a: number, b: number) => {
      const h = Math.max(0, Math.min(1, 0.5 + 0.5 * (b - a) / K));
      return a + (b - a) * h + K * h * (1 - h);
    };
    let st = -1;
    const strata = () => (st < 0 ? (st = this.badStrata(x, y)) : st);
    for (let k = k0 - 3; k <= k0 + 1; k++) {
      const P = this.badLink(k);
      if (!P) continue;
      const up = P.base - y, dx = x - P.x;
      if (up < P.H + 20 && up > -260 && Math.abs(dx) < P.hw * Math.max(1, P.cap) + P.flare + 20) {
        const v = Math.max(0, Math.min(1, up / P.H));
        let hw = P.hw * (1 - 0.12 * v) + P.flare * Math.pow(Math.max(0, Math.min(1.25, 1 - up / 45)), 2);   // (con tope: por debajo de la base no se abre más, o lo cortaría en vertical el límite de arriba)
        hw -= strata() * Math.min(1, P.hw / 30);                  // en los finos se notan menos (si no, parecen retorcidos)
        let g = Math.min(hw - Math.abs(dx), P.H - up);
        G = G < -90 ? g : smax(G, g);
      }
      for (const f of P.fins) {
        if (x < f.xa || x > f.xb || y < f.y0) continue;
        const t = Math.max(0, Math.min(1, (x - f.ea) / (f.eb - f.ea)));   // plana sobre las cimas, en rampa entre ellas
        const top = f.ya + (f.yb - f.ya) * t + N.noise2(x * 0.03, f.ph);
        let g = Math.min(x - f.xa, f.xb - x, y - top);
        for (const o of f.open) {
          const ex = Math.abs(x - o.cx) / (o.a + strata());
          let ey = (o.gy - y) / o.b;
          if (!o.flat) ey = Math.abs(ey);
          const e = Math.pow(Math.pow(ex, o.p) + Math.pow(Math.max(0, ey), o.p), 1 / o.p);
          let d = (e - 1) * Math.min(o.a, o.b) + 1.5 * N.noise2(x * 0.06 + f.ph, y * 0.06);
          if (o.flat) d = Math.max(d, y - o.gy);
          g = Math.min(g, d);
        }
        G = G < -90 ? g : smax(G, g);
      }
    }
    if (G > -10) G += N.noise2(x0 * 0.12, y0 * 0.12) * 1.2;    // grano del borde
    return G;
  }
}
