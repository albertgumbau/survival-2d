import { Noise } from './noise';
import {
  CHUNK_SIZE, GEN_STEP, SURFACE_BG_MARGIN,
  SURFACE_LEVEL, SURFACE_AMPLITUDE, SURFACE_FREQUENCY,
  REGION_WIDTH, REGION_HEIGHT, CAVERN_WIDTH_MIN, CAVERN_WIDTH_MAX, CAVERN_FLATNESS,
  DIAGONAL_LINK_CHANCE, TUNNEL_RADIUS_MIN, TUNNEL_RADIUS_MAX, TUNNEL_MIN_HEIGHT, TUNNEL_WOBBLE,
  ENTRANCE_CHANCE, ENTRANCE_MAX_DEPTH, CHAMBER_CHANCE, CHAMBER_SIZE, SHAFT_CHANCE, SHAFT_SURFACE_CHANCE, SHAFT_WOBBLE, SHAFT_RADIUS, CAVE_SMOOTH_PASSES,
  CAVE_NOISE_AMPLITUDE, CAVE_NOISE_FREQUENCY, WALL_DETAIL_AMPLITUDE, WALL_DETAIL_FREQUENCY,
  SMOOTH_PASSES, REMOVE_FLOATING_ROCK, FLOATING_ROCK_MAX_SIZE, FILL_SMALL_HOLES,
  SAND_FREQUENCY, SAND_AMOUNT, POOL_CELL, POOL_CHANCE, POOL_WIDTH, POOL_DEPTH, POOL_FLATNESS, SWAMP_FREQUENCY, GRASS_WATER_REACH, SWAMP_AMOUNT, SWAMP_FLATTEN, SWAMP_DROP, SWAMP_LAKE_CHANCE, SWAMP_LAKE_WIDTH, SWAMP_LAKE_DEPTH, SWAMP_PUDDLE_WIDTH, SWAMP_PUDDLE_DEPTH, POOL_BOTTOM_NOISE, MOSS_FREQUENCY, MOSS_AMOUNT, MOSS_MIN_DEPTH,
  BADLANDS_FORM_BELOW, BADLANDS_PUMICE_SLOPE, BADLANDS_PUMICE_MIN, BADLANDS_FREQUENCY, BADLANDS_AMOUNT, BADLANDS_HEIGHT, BADLANDS_SLAB,
} from '../config';

const S = GEN_STEP;
// Muestras por lado de chunk. El campo se calcula en una rejilla de una muestra cada S píxeles.
const SAMPLES = CHUNK_SIZE / S;
/** Muestras por lado que guarda cada chunk (una más, para que encaje con el chunk vecino) */
export const FIELD_SIZE = SAMPLES + 1;
/** Los valores del campo se limitan a ± este valor (en píxeles) al guardarlos */
export const FIELD_RANGE = 64;

// Muestras extra alrededor de cada chunk. Se genera el chunk + este margen,
// se limpia todo junto y luego se recorta el centro. Así el suavizado y la limpieza
// dan el mismo resultado a los dos lados de cada borde de chunk.
const PADDING = 28;
const N = SAMPLES + PADDING * 2;
// Lo más grande que puede ser un trozo flotante para que se borre igual en todos los chunks
const MAX_SPAN = Math.min(Math.floor(FLOATING_ROCK_MAX_SIZE / S), PADDING - SMOOTH_PASSES - 1);
const MAX_HOLE = Math.floor(FILL_SMALL_HOLES / (S * S));

const STEP = 8;                 // distancia entre dos elipses consecutivas de un túnel
const MARGIN = 24;              // hasta dónde (fuera de cada elipse) se guarda cuánto falta para llegar a la cueva
const REACH_X = Math.ceil(2300 / REGION_WIDTH);   // hasta cuántas celdas lejos puede llegar una cueva que nace en una celda
const REACH_Y = Math.ceil(1100 / REGION_HEIGHT);
const ENTRANCE_SLOPE = 0.55;
const BAD_CRUST = 11;           // grosor de la costra transitable sobre la roca de los badlands (px)    // pendiente de las entradas desde la superficie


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
const BAD_SMOOTH = 6;           // radio de la unión suave entre piezas (px)

export interface PoolSite { center: number; half: number; depth: number; level: number }

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Un sistema de cuevas: elipses sueltas [x, y, radio x, radio y, ...] y su caja */
interface Cave { x0: number; x1: number; y0: number; y1: number; nodes: Float32Array }

// El terreno es un CAMPO continuo: un número por punto que dice cuántos píxeles hay hasta el borde.
//   negativo = roca, positivo = aire, 0 = el borde.
// Se genera por pasadas:
//   1. Cuevas: gusanos que vacían elipses de tamaño variable (como los carvers de Minecraft)
//   2. Suavizado (quita picos y túneles demasiado finos)
//   3. Limpieza: quitar roca flotante y rellenar huecos pequeños
// Luego la GPU dibuja el borde exacto a la resolución de la pantalla (ver terrain shader).
export class WorldGenerator {
  private surfaceNoise: Noise;
  private detailNoise: Noise;
  private sandNoise: Noise;
  private mossNoise: Noise;
  private seed: number;
  private regions = new Map<number, Cave[]>();
  private poolSites = new Map<number, PoolSite | null>();
  private badBases = new Map<number, number>();
  private badPillars = new Map<number, BadPillar | null>();

  constructor(seed: number) {
    this.seed = seed;
    this.surfaceNoise = new Noise(seed);
    this.detailNoise = new Noise(seed + 7);
    this.sandNoise = new Noise(seed + 13);
    this.mossNoise = new Noise(seed + 29);
  }

  /** Cantidad de arena en un punto: 0..1, y 0.5 es justo el borde del parche. Sube rápido cerca del borde para que el ruido del shader lo granule. */
  sandAt(x: number, y: number): number {
    const n = this.sandNoise.fbm2(x * SAND_FREQUENCY, y * SAND_FREQUENCY, 3);
    // fbm2 va más o menos de -0.6 a 0.6: se elige el umbral para que haya SAND_AMOUNT de arena
    const threshold = (0.5 - SAND_AMOUNT) * 0.9;
    return Math.max(0, Math.min(1, 0.5 + (n - threshold) * 3));
  }

  /** Bioma de musgo en un punto: 0..1, y 0.5 es el borde de la zona. Solo bajo tierra (se desvanece cerca de la superficie). */
  mossAt(x: number, y: number): number {
    const depth = y - this.surfaceHeightF(x);
    if (depth < MOSS_MIN_DEPTH) return 0;
    const n = this.mossNoise.fbm2(x * MOSS_FREQUENCY, y * MOSS_FREQUENCY, 3);
    const threshold = (0.5 - MOSS_AMOUNT) * 0.9;
    const fade = Math.min(1, (depth - MOSS_MIN_DEPTH) / 60);
    return Math.max(0, Math.min(1, 0.5 + (n - threshold) * 3)) * fade;
  }

  /** La superficie sin cubetas */
  private baseSurface(x: number): number {
    const sw = this.swampAt(x);
    return SURFACE_LEVEL + SWAMP_DROP * sw + this.surfaceNoise.fbm2(x * SURFACE_FREQUENCY, 0, 4) * SURFACE_AMPLITUDE * (1 - SWAMP_FLATTEN * sw);
  }

  /** Pantano en la columna x (0..1; más de 0.5 = pantano). Suave en los bordes, así el terreno no salta */
  swampAt(x: number): number {
    const n = this.surfaceNoise.fbm2(x * SWAMP_FREQUENCY + 913.7, 37.1, 2);
    const threshold = (0.5 - SWAMP_AMOUNT) * 0.9;
    return Math.max(0, Math.min(1, 0.5 + (n - threshold) * 4));
  }

  /** Badlands en la columna x (0..1; más de 0.5 = badlands). Suave en los bordes. No coincide con el pantano. */
  badlandsAt(x: number): number {
    const n = this.surfaceNoise.fbm2(x * BADLANDS_FREQUENCY + 271.3, 91.7, 2);
    const threshold = (0.5 - BADLANDS_AMOUNT) * 0.9;
    return Math.max(0, Math.min(1, 0.5 + (n - threshold) * 4)) * (1 - this.swampAt(x));
  }

  /** Suelo de las formaciones: la superficie suavizada (no siguen cada bache) */
  private badBase(x: number): number {
    const hit = this.badBases.get(x);
    if (hit !== undefined) return hit;
    if (this.badBases.size > 20000) this.badBases.clear();
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += this.surfaceHeightF(x + k * 20);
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
    const x = (k + 0.5 + (r() - 0.5) * 0.5) * BAD_CELL;
    const b = this.badlandsAt(x);
    let P: BadPillar | null = null;
    if (b > 0.5 && r() < 0.95) {
      const edge = Math.min(1, 0.4 + (b - 0.5) * 3);
      const kind = r();
      // La cima sale de una cresta suave (vecinos a alturas parecidas: las cubiertas no quedan empinadas), más un poco propio
      const ridge = BADLANDS_HEIGHT * edge * (0.5 + 0.55 * (this.detailNoise.fbm2(x * 0.0015 + 11.0, 3.7, 2) * 0.5 + 0.5));
      const top = this.badBase(Math.round(x)) - ridge - (r() - 0.5) * 16;
      let H = Math.max(110, this.surfaceHeightF(x) - top);
      if (kind >= 0.92) H = Math.max(70, H * (0.5 + r() * 0.25));  // los tocones, más bajos que la cresta
      const hw = kind < 0.3 ? 28 + r() * 22 : kind < 0.92 ? 15 + r() * 10 : 16 + r() * 10;
      P = { x, base: this.surfaceHeightF(x), H, hw, flare: 8 + r() * 14, cap: kind >= 0.92 ? 1 : 0, ph: r() * 100, fins: [], linked: false };   // cap = tocón (bajo, suelto, sin arcos)
    }
    if (this.badPillars.size > 2000) this.badPillars.clear();
    this.badPillars.set(k, P);
    return P;
  }

  /**
   * Une el pilar k con el k+1 con una aleta de roca: la cubierta va de la cima de uno a la del otro (así la pumita de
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
      // Gemelos
      const leg = 8 + r() * 6, a = (room - leg) / 4;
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

  /** Estratos: capas horizontales; las blandas se erosionan más y quedan metidas (px que se meten a esa altura) */
  private badStrata(x: number, y: number): number {
    const L = y / 15 + 0.6 * this.detailNoise.noise2(x * 0.003, 2.0);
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
   *  - las cimas y cubiertas son planas: por ahí se anda (pumita)
   */
  badForm(x0: number, y0: number): number {
    const N = this.detailNoise;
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
        let hw = P.hw * (1 - 0.12 * v) + P.flare * Math.pow(Math.max(0, 1 - up / 45), 2);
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

  /**
   * Cubeta del tramo c (o null): como mucho una por tramo, solo en zonas planas. Siempre la misma para la semilla.
   * level = altura del agua (el borde de la cubeta), center/half = dónde está, depth = lo honda que es.
   */
  /** Hierba en la columna x (0..1): sale cerca del agua (de las cubetas), más lejos en los lagos grandes; en el pantano,
   *  por todas partes */
  grassAt(x: number): number {
    const c = Math.floor(x / POOL_CELL);
    let g = clamp01((this.swampAt(x) - 0.3) / 0.4);
    for (let k = -1; k <= 1; k++) {
      const st = this.poolSite(c + k);
      if (!st) continue;
      const reach = GRASS_WATER_REACH * (st.half > 60 ? 1.6 : 1);
      const t = clamp01(Math.max(0, Math.abs(x - st.center) - st.half) / reach);
      g = Math.max(g, 1 - t * t * (3 - 2 * t));
    }
    return g;
  }

  poolSite(c: number): PoolSite | null {
    const hit = this.poolSites.get(c);
    if (hit !== undefined) return hit;
    let site: PoolSite | null = null;
    const r = (k: number) => {
      let h = Math.imul(this.seed ^ 0x51ed27, 0x85ebca6b) ^ Math.imul(c * 31 + k, 0xc2b2ae35);
      h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d); h ^= h >>> 13;
      return (h >>> 0) / 4294967296;
    };
    // En el pantano siempre hay agua: un lago grande o un charco pequeño
    const swamp = this.swampAt((c + 0.5) * POOL_CELL) > 0.5;
    const lake = swamp && r(5) < SWAMP_LAKE_CHANCE;
    const W = lake ? SWAMP_LAKE_WIDTH : swamp ? SWAMP_PUDDLE_WIDTH : POOL_WIDTH;
    const D = lake ? SWAMP_LAKE_DEPTH : swamp ? SWAMP_PUDDLE_DEPTH : POOL_DEPTH;
    if (swamp || r(1) < POOL_CHANCE) {
      const half = (W[0] + r(2) * (W[1] - W[0])) / 2;
      const depth = D[0] + r(4) * (D[1] - D[0]);
      // El sitio más plano del tramo: alrededor (y un margen) el terreno apenas sube ni baja
      let best = Infinity, center = 0;
      for (let k = 0; k < 24; k++) {
        const cx = (c + 0.1 + k * 0.8 / 23) * POOL_CELL;
        let lo = Infinity, hi = -Infinity;
        for (let dx = -half - 16; dx <= half + 16; dx += 4) { const y = this.baseSurface(cx + dx); lo = Math.min(lo, y); hi = Math.max(hi, y); }
        if (hi - lo < best) { best = hi - lo; center = cx; }
      }
      if (best <= POOL_FLATNESS * (lake ? 2.5 : 1)) {
        // El agua llega hasta el borde más bajo de los dos (así no se sale por ningún lado)
        let lipL = Infinity, lipR = Infinity;
        for (let dx = half * 0.8; dx <= half + 16; dx += 2) {
          lipL = Math.min(lipL, this.baseSurface(center - dx));
          lipR = Math.min(lipR, this.baseSurface(center + dx));
        }
        site = { center, half, depth, level: Math.floor(Math.max(lipL, lipR)) };
      }
    }
    this.poolSites.set(c, site);
    return site;
  }

  /** Lo que la cubeta de este punto hunde la superficie (0 si no hay cubeta) */
  /** Lo que una cubeta hunde la superficie en x (≈ lo hondo que es el agua ahí; 0 = fuera del agua) */
  poolDipAt(x: number): number { return this.poolDip(x); }

  private poolDip(x: number): number {
    const c = Math.floor(x / POOL_CELL);
    for (let k = c - 1; k <= c + 1; k++) {
      const s = this.poolSite(k);
      if (!s) continue;
      // Orillas irregulares (cada lado entra distinto) y fondo con bultos y hoyas, más hondo hacia el centro
      const nb = this.detailNoise.noise2(x * 0.03 + k * 13.1, 51.3), nf = this.detailNoise.noise2(x * 0.011 + k * 7.7, 9.2);
      const u = Math.abs(x - s.center) / s.half + nb * 0.08;
      if (u < 1.25) {
        // Cubeta excavada desde el nivel del agua (no desde el terreno), con orillas en pendiente suave
        const t = Math.max(0, Math.min(1, (1.1 - u) / 0.45));
        const bowl = 1 + POOL_BOTTOM_NOISE * nf + 0.25 * (1 - Math.min(1, u * u));
        const bottom = s.level + Math.max(1, s.depth * bowl) * t * t * (3 - 2 * t);
        return Math.max(0, bottom - this.baseSurface(x));
      }
    }
    return 0;
  }

  private surfaceHeightF(x: number): number {
    return this.baseSurface(x) + this.poolDip(x);
  }

  /** Altura de la superficie en la columna x (en píxeles) */
  surfaceHeight(x: number): number {
    return Math.floor(this.surfaceHeightF(x));
  }

  // ── Cuevas ───────────────────────────────────────────

  /** Posición de la sala de la celda (rx, ry), o null si la celda está por encima del suelo */
  private nodePos(rx: number, ry: number): { x: number; y: number; w: number; rng: () => number } | null {
    const rng = mulberry32(hashInt(rx, ry, this.seed));
    const X0 = rx * REGION_WIDTH, Y0 = ry * REGION_HEIGHT;
    const x = X0 + REGION_WIDTH / 2 + (rng() - 0.5) * 300;
    let y = Y0 + REGION_HEIGHT / 2 + (rng() - 0.5) * 120;
    const w = CAVERN_WIDTH_MIN + (CAVERN_WIDTH_MAX - CAVERN_WIDTH_MIN) * Math.pow(rng(), 1.4);
    const minY = this.surfaceHeightF(x) + Math.max(TUNNEL_MIN_HEIGHT / 2 + 8, w * CAVERN_FLATNESS) * 1.6 + 70;
    if (y < minY) {
      if (Y0 + REGION_HEIGHT * 0.9 < minY) return null;
      y = minY + rng() * 40;
    }
    return { x, y, w, rng };
  }

  /** Las cuevas que nacen en la celda (rx, ry): su sala, los túneles hacia las celdas de la derecha y la entrada */
  private getRegion(rx: number, ry: number): Cave[] {
    const key = rx * 100003 + ry;
    let caves = this.regions.get(key);
    if (caves) return caves;
    caves = [];
    const n = this.nodePos(rx, ry);
    if (n) {
      const { rng } = n;
      const nodes: number[] = [];
      this.cavern(nodes, n.x, n.y, n.w, rng);
      // Siempre hay un túnel a la derecha, y al menos uno diagonal: así todo el mundo queda conectado
      const right = this.nodePos(rx + 1, ry);
      if (right) this.link(nodes, n.x, n.y, right.x, right.y, rng);
      const upFirst = rng() < 0.5;
      const diagChance = [1, DIAGONAL_LINK_CHANCE];
      for (let k = 0; k < 2; k++) {
        if (rng() > diagChance[k]) continue;
        const d = (k === 0) === upFirst ? -1 : 1;
        const t = this.nodePos(rx + 1, ry + d);
        if (t) this.link(nodes, n.x, n.y, t.x, t.y, rng);
      }
      // Entrada desde la superficie: túnel suave que sube hasta el aire libre
      const sh = this.surfaceHeightF(n.x);
      if (n.y - sh < ENTRANCE_MAX_DEPTH && rng() < ENTRANCE_CHANCE) {
        const dir = rng() < 0.5 ? 1 : -1;
        let D = 400;
        for (let i = 0; i < 4; i++) D = Math.max(400, (n.y - this.surfaceHeightF(n.x + dir * D)) / ENTRANCE_SLOPE);
        const px = n.x + dir * D;
        this.link(nodes, n.x, n.y, px, this.surfaceHeightF(px) - 10, rng, TUNNEL_RADIUS_MAX * 1.15);
      }
      // Pozos: hacia la sala de abajo (para ella es una salida por el techo) y hacia la superficie. Nunca rectos
      const below = this.nodePos(rx, ry + 1);
      if (below && rng() < SHAFT_CHANCE) {
        const side = (rng() - 0.5) * below.w;
        this.link(nodes, n.x, n.y, below.x + side, below.y, rng, SHAFT_RADIUS * (0.9 + rng() * 0.3), SHAFT_WOBBLE);
      }
      if (n.y - sh < ENTRANCE_MAX_DEPTH && rng() < SHAFT_SURFACE_CHANCE) {
        const px = n.x + (rng() - 0.5) * 400;
        this.link(nodes, n.x, n.y, px, this.surfaceHeightF(px) - 10, rng, SHAFT_RADIUS * (0.9 + rng() * 0.3), SHAFT_WOBBLE);
      }
      caves.push(makeCave(nodes));
    }
    this.regions.set(key, caves);
    return caves;
  }

  /** Sala: una elipse grande achatada más varias elipses solapadas (lóbulos) */
  private cavern(nodes: number[], x: number, y: number, w: number, rng: () => number) {
    const h = Math.max(TUNNEL_MIN_HEIGHT / 2 + 8, w * CAVERN_FLATNESS);
    nodes.push(x, y, w, h);
    const lobes = 5 + Math.floor(rng() * 4);
    for (let i = 0; i < lobes; i++) {
      const lw = w * (0.3 + rng() * 0.4), lh = Math.max(TUNNEL_MIN_HEIGHT / 2 + 4, h * (0.55 + rng() * 0.6));
      nodes.push(x + (rng() - 0.5) * 1.6 * w, y + (rng() - 0.5) * h, lw, lh);
    }
  }

  /** Túnel de A a B: una curva suave que serpentea, con la anchura abultándose y estrechándose por el camino */
  private link(nodes: number[], ax: number, ay: number, bx: number, by: number, rng: () => number, r0?: number, wobble = TUNNEL_WOBBLE) {
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(2, Math.floor(len / STEP));
    r0 = r0 ?? TUNNEL_RADIUS_MIN + rng() * (TUNNEL_RADIUS_MAX - TUNNEL_RADIUS_MIN);
    const mult: number[] = [];
    for (let i = 0; i < Math.ceil(n / 20) + 2; i++) mult.push(0.85 + rng() * 0.45);
    const nx = -(by - ay) / len, ny = (bx - ax) / len;     // dirección perpendicular al túnel: hacia ahí serpentea
    const p1 = rng() * 6.28, p2 = rng() * 6.28;
    const chamberAt = rng() < CHAMBER_CHANCE && len > 700 ? Math.floor(n * (0.35 + rng() * 0.3)) : -1;
    const f1 = (2 * Math.PI) / (420 + rng() * 200), f2 = (2 * Math.PI) / (180 + rng() * 80);
    for (let s = 0; s <= n; s++) {
      const t = s / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
      const env = Math.min(1, t * 6, (1 - t) * 6);                    // sin desvío en los extremos
      const wob = env * wobble * (0.7 * Math.sin(t * len * f1 + p1) + 0.3 * Math.sin(t * len * f2 + p2));
      const u = s / 20, k = Math.floor(u), f = (1 - Math.cos((u - k) * Math.PI)) / 2;
      const ry = Math.max(TUNNEL_MIN_HEIGHT / 2, r0 * (mult[k] * (1 - f) + mult[k + 1] * f));
      nodes.push(x + nx * wob, y + ny * wob, ry * 1.35, ry);
      if (s === chamberAt) this.cavern(nodes, x + nx * wob, y + ny * wob, (CAVERN_WIDTH_MIN + (CAVERN_WIDTH_MAX - CAVERN_WIDTH_MIN) * rng()) * CHAMBER_SIZE, rng);
    }
  }

  /** Estampa una elipse en el campo de cuevas: guarda lo lejos que está cada muestra de entrar en la elipse */
  private stamp(A: Float32Array, nx: number, ny: number, rx: number, ry: number, x0: number, y0: number) {
    const i0 = Math.max(0, Math.ceil((nx - rx - MARGIN - x0) / S)), i1 = Math.min(N - 1, Math.floor((nx + rx + MARGIN - x0) / S));
    const j0 = Math.max(0, Math.ceil((ny - ry - MARGIN - y0) / S)), j1 = Math.min(N - 1, Math.floor((ny + ry + MARGIN - y0) / S));
    const mr = Math.min(rx, ry);
    for (let j = j0; j <= j1; j++) {
      const dy = (y0 + j * S - ny) / ry, dy2 = dy * dy, row = j * N;
      for (let i = i0; i <= i1; i++) {
        const dx = (x0 + i * S - nx) / rx;
        const v = (1 - Math.sqrt(dx * dx + dy2)) * mr;
        if (v > A[row + i]) A[row + i] = v;
      }
    }
  }

  /**
   * Devuelve dos campos de FIELD_SIZE x FIELD_SIZE muestras:
   *  - field: píxeles hasta el borde del terreno (negativo = roca)
   *  - under: píxeles por debajo de la superficie (positivo = bajo tierra, para el fondo de cueva)
   */
  generateChunk(cx: number, cy: number): { field: Float32Array; under: Float32Array; sand: Float32Array; moss: Float32Array } {
    const x0 = cx * CHUNK_SIZE - PADDING * S;
    const y0 = cy * CHUNK_SIZE - PADDING * S;
    const x1 = x0 + N * S, y1 = y0 + N * S;

    // ── Pasada 1: cuevas ──
    const A = new Float32Array(N * N).fill(-FIELD_RANGE);
    for (let ry = Math.floor(y0 / REGION_HEIGHT) - REACH_Y; ry <= Math.floor(y1 / REGION_HEIGHT) + REACH_Y; ry++) {
      for (let rx = Math.floor(x0 / REGION_WIDTH) - REACH_X; rx <= Math.floor(x1 / REGION_WIDTH) + REACH_X; rx++) {
        for (const c of this.getRegion(rx, ry)) {
          if (c.x1 < x0 || c.x0 > x1 || c.y1 < y0 || c.y0 > y1) continue;
          const nd = c.nodes;
          for (let k = 0; k < nd.length; k += 4) {
            if (nd[k] + nd[k + 2] + MARGIN < x0 || nd[k] - nd[k + 2] - MARGIN > x1 ||
                nd[k + 1] + nd[k + 3] + MARGIN < y0 || nd[k + 1] - nd[k + 3] - MARGIN > y1) continue;
            this.stamp(A, nd[k], nd[k + 1], nd[k + 2], nd[k + 3], x0, y0);
          }
        }
      }
    }

    // Suavizado extra solo de las cuevas: redondea las uniones entre túneles y salas
    if (CAVE_SMOOTH_PASSES > 0) { const t2 = new Float32Array(N * N); for (let p = 0; p < CAVE_SMOOTH_PASSES; p++) blur(A, t2, N); }

    // Deformación suave del contorno: cambia despacio, así que se calcula cada 2 muestras y se interpola
    const Nc = (N >> 1) + 1;
    const cRN = new Float32Array(Nc * Nc);
    for (let jc = 0; jc < Nc; jc++) {
      for (let ic = 0; ic < Nc; ic++) {
        cRN[jc * Nc + ic] = CAVE_NOISE_AMPLITUDE * this.detailNoise.fbm2(
          (x0 + ic * 2 * S) * CAVE_NOISE_FREQUENCY + 300, (y0 + jc * 2 * S) * CAVE_NOISE_FREQUENCY, 2);
      }
    }

    // Campo final: roca por debajo de la superficie, salvo donde hay cueva
    const F: Float32Array = new Float32Array(N * N);
    const BG = new Float32Array(N * N);
    const hAll = new Float32Array(N);
    // Badlands, pasada 1: la formación (fondo) y, por columna, dónde empieza cada tramo de roca por arriba (su cara
    // de arriba). La costra transitable (pumita) va debajo de esas caras.
    const ENT = new Float32Array(N * N).fill(NaN);
    const badCol = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const x = x0 + i * S;
      hAll[i] = this.surfaceHeightF(x);
      badCol[i] = this.badlandsAt(x) > 0.3 ? 1 : 0;
      let enter = NaN, open = false, gPrev = -1;
      for (let j = 0; j < N; j++) {
        const y = y0 + j * S, k = j * N + i;
        if (!badCol[i] || y - hAll[i] >= SURFACE_BG_MARGIN + BADLANDS_FORM_BELOW) { BG[k] = -99; continue; }
        const g = this.badForm(x, y);
        BG[k] = g;
        // (la cara se interpola entre muestras: con saltos de S px una rampa suave parecería una pared)
        if (g > 0) { if (open) { enter = y - S * g / (g - gPrev); open = false; } ENT[k] = enter; }
        else { open = true; enter = NaN; }
        gPrev = g;
        if (j === 0 && g > 0) {                                 // empieza dentro (el borde del trozo corta la roca): se sube a buscar su cara de arriba
          let yy = y, gi = g, go = this.badForm(x, yy - S);
          for (let t = 0; t < 60 && go > 0; t++) { yy -= S; gi = go; go = this.badForm(x, yy - S); }
          enter = yy - S * gi / (gi - go); ENT[k] = enter; open = false;
        }
      }
    }
    removeSpecks(BG, N);                                        // migas de formación sueltas en el aire: fuera
    // Pasada 2: la costra solo donde la cara de arriba se puede pisar (no en paredes empinadas) y bien por encima del
    // suelo (a ras de suelo no sirve de nada)
    const crust = (i: number, j: number): number => {
      const k = j * N + i, e = ENT[k];
      if (Number.isNaN(e)) return NaN;
      const y = y0 + j * S;
      if (y > hAll[i] - BADLANDS_PUMICE_MIN) return NaN;              // nada de losas a la altura de andar
      const el = i > 0 ? ENT[k - 1] : NaN, er = i < N - 1 ? ENT[k + 1] : NaN;
      const sl = Number.isNaN(el) ? 0 : Math.abs(el - e) / S, sr = Number.isNaN(er) ? 0 : Math.abs(er - e) / S;
      if (Math.max(sl, sr) > BADLANDS_PUMICE_SLOPE) return NaN;
      return y - e + S * 0.5;                                   // profundidad bajo la cara de arriba
    };

    for (let i = 0; i < N; i++) {
      const x = x0 + i * S;
      const h = hAll[i];
      for (let j = 0; j < N; j++) {
        const y = y0 + j * S, depth = y - h, k = j * N + i;
        let slabD = 99;
        if (badCol[i] && BG[k] > -99) {
          const g = BG[k];
          if (g > 0) { const dd = crust(i, j); slabD = Number.isNaN(dd) ? Math.max(4, g) : -Math.min(dd, BAD_CRUST - dd); }
          else slabD = Math.min(99, -g);                       // en el aire: a qué distancia está la roca (si no, el suavizado se come la losa)
        }
        if (depth < -FIELD_RANGE) { F[k] = Math.min(-depth, slabD); continue; }     // muy por encima de la superficie: aire
        let a = A[k];
        if (a > -40 && a < 40) {                                    // solo cerca del borde de la cueva hace falta deformar
          a += lerp2(cRN, Nc, i, j) + WALL_DETAIL_AMPLITUDE * (
            this.detailNoise.noise2(x * WALL_DETAIL_FREQUENCY, y * WALL_DETAIL_FREQUENCY)
            + 0.5 * this.detailNoise.noise2(x * WALL_DETAIL_FREQUENCY * 2.3 + 77, y * WALL_DETAIL_FREQUENCY * 2.3));
        }
        F[k] = Math.min(Math.max(-depth, a), slabD);
      }
    }

    // ── Pasada 2: suavizado ──
    const tmp = new Float32Array(N * N);
    for (let p = 0; p < SMOOTH_PASSES; p++) blur(F, tmp, N);

    // ── Pasada 3: limpieza ──
    cleanup(F, N, hAll, y0);

    // Recortar el centro (más una muestra para encajar con el chunk vecino)
    const K = FIELD_SIZE;
    const field = new Float32Array(K * K);
    const under = new Float32Array(K * K);
    const sand = new Float32Array(K * K);
    const moss = new Float32Array(K * K);
    for (let j = 0; j < K; j++) {
      const y = y0 + (j + PADDING) * S;
      for (let i = 0; i < K; i++) {
        field[j * K + i] = F[(j + PADDING) * N + i + PADDING];
        // Dentro de una cubeta, detrás del agua hay pared de fondo (no cielo): empieza en la superficie de antes de
        // excavar, con un borde irregular
        const xi = cx * CHUNK_SIZE + i * S;
        const dip = this.poolDip(xi);
        const ub = dip > 0 ? Math.min(hAll[i + PADDING], this.baseSurface(xi) - SURFACE_BG_MARGIN + 9 + 5 * (this.detailNoise.noise2(xi * 0.06, 3.7) * 0.5 + 0.5)) : hAll[i + PADDING];
        under[j * K + i] = y - ub - SURFACE_BG_MARGIN;
        sand[j * K + i] = this.sandAt(cx * CHUNK_SIZE + i * S, y);
        // Las losas de los badlands son de arenisca (naranja), como en el concepto
        const kk = (j + PADDING) * N + i + PADDING;
        // Por encima de la superficie no hay musgo: ese canal guarda las formaciones de fondo de los badlands (0..1,
        // 0.5 = borde). Así se dibujan como fondo pero no cuentan para la luz (no hacen sombra al terreno de delante)
        const hx = hAll[i + PADDING];
        if (y < hx + SURFACE_BG_MARGIN + BADLANDS_FORM_BELOW) {
          moss[j * K + i] = Math.max(0, Math.min(1, 0.5 + BG[kk] / 12));
        } else moss[j * K + i] = this.mossAt(cx * CHUNK_SIZE + i * S, y);
      }
    }
    return { field, under, sand, moss };
  }
}

function makeCave(list: number[]): Cave {
  const nodes = new Float32Array(list);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < nodes.length; k += 4) {
    x0 = Math.min(x0, nodes[k] - nodes[k + 2]); x1 = Math.max(x1, nodes[k] + nodes[k + 2]);
    y0 = Math.min(y0, nodes[k + 1] - nodes[k + 3]); y1 = Math.max(y1, nodes[k + 1] + nodes[k + 3]);
  }
  return { x0: x0 - MARGIN, x1: x1 + MARGIN, y0: y0 - MARGIN, y1: y1 + MARGIN, nodes };
}

/** Valor interpolado de una rejilla gruesa (una muestra cada dos) en la muestra fina (i, j) */
function lerp2(a: Float32Array, Nc: number, i: number, j: number): number {
  const ic = i >> 1, jc = j >> 1, k = jc * Nc + ic;
  const ox = i & 1, oy = j & 1;
  if (!ox && !oy) return a[k];
  if (ox && !oy) return (a[k] + a[k + 1]) * 0.5;
  if (!ox && oy) return (a[k] + a[k + Nc]) * 0.5;
  return (a[k] + a[k + 1] + a[k + Nc] + a[k + Nc + 1]) * 0.25;
}

/** Generador de números aleatorios con semilla */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Semilla estable para el cuadrado (i, j) */
function hashInt(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Suavizado [1 2 1] en horizontal y vertical: redondea esquinas y cierra túneles muy finos */
function blur(F: Float32Array, tmp: Float32Array, N: number) {
  for (let y = 0; y < N; y++) {
    const r = y * N;
    tmp[r] = F[r];
    tmp[r + N - 1] = F[r + N - 1];
    for (let x = 1; x < N - 1; x++) tmp[r + x] = (F[r + x - 1] + 2 * F[r + x] + F[r + x + 1]) * 0.25;
  }
  for (let x = 0; x < N; x++) {
    F[x] = tmp[x];
    F[(N - 1) * N + x] = tmp[(N - 1) * N + x];
  }
  for (let y = 1; y < N - 1; y++) {
    const r = y * N;
    for (let x = 0; x < N; x++) F[r + x] = (tmp[r - N + x] + 2 * tmp[r + x] + tmp[r + N + x]) * 0.25;
  }
}

/**
 * Busca grupos de puntos conectados (roca o aire). Un grupo que no toca el borde de la ventana
 * está cerrado del todo:
 *  - roca cerrada (rodeada de aire) = trozo flotante → se borra si es pequeño
 *  - aire cerrado (rodeado de roca) = hueco → se rellena si es pequeño
 */
const BAD_SPECK = 12;   // trozos sueltos de menos de tantas muestras se quitan (píxeles flotantes)

/** Quita de la formación de los badlands (BG > 0 = dentro) los trozos sueltos diminutos que no tocan el borde */
function removeSpecks(BG: Float32Array, N: number) {
  const seen = new Uint8Array(N * N), stack: number[] = [], group: number[] = [];
  for (let start = 0; start < N * N; start++) {
    if (seen[start] || !(BG[start] > 0)) continue;
    group.length = 0; stack.push(start); seen[start] = 1;
    let edge = false;
    while (stack.length) {
      const i = stack.pop()!; group.push(i);
      const x = i % N, y = (i / N) | 0;
      if (x === 0 || y === 0 || x === N - 1 || y === N - 1) edge = true;
      for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, y > 0 ? i - N : -1, y < N - 1 ? i + N : -1]) {
        if (j >= 0 && !seen[j] && BG[j] > 0) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!edge && group.length < BAD_SPECK) for (const i of group) BG[i] = -1;
  }
}

function cleanup(F: Float32Array, N: number, hAll: Float32Array, y0: number) {
  const visited = new Uint8Array(N * N);
  const stack: number[] = [];
  const group: number[] = [];
  const toAir: number[] = [];
  const toRock: number[] = [];

  for (let start = 0; start < N * N; start++) {
    if (visited[start]) continue;
    const rock = F[start] <= 0;
    let touchesEdge = false;
    let minX = N, maxX = 0, minY = N, maxY = 0;
    let aboveSurface = false;
    group.length = 0;
    stack.push(start);
    visited[start] = 1;

    while (stack.length) {
      const i = stack.pop()!;
      group.push(i);
      const x = i % N;
      const y = (i / N) | 0;
      if (x === 0 || y === 0 || x === N - 1 || y === N - 1) touchesEdge = true;
      if (y0 + y * S < hAll[x]) aboveSurface = true;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0 && !visited[i - 1] && (F[i - 1] <= 0) === rock) { visited[i - 1] = 1; stack.push(i - 1); }
      if (x < N - 1 && !visited[i + 1] && (F[i + 1] <= 0) === rock) { visited[i + 1] = 1; stack.push(i + 1); }
      if (y > 0 && !visited[i - N] && (F[i - N] <= 0) === rock) { visited[i - N] = 1; stack.push(i - N); }
      if (y < N - 1 && !visited[i + N] && (F[i + N] <= 0) === rock) { visited[i + N] = 1; stack.push(i + N); }
    }

    if (touchesEdge) continue;
    if (maxX - minX >= MAX_SPAN || maxY - minY >= MAX_SPAN) continue;

    // (las losas de los badlands flotan sobre la superficie a propósito: esas no se quitan)
    if (rock && REMOVE_FLOATING_ROCK && !aboveSurface) for (const i of group) toAir.push(i);
    else if (rock && aboveSurface && group.length < BAD_SPECK) for (const i of group) toAir.push(i);   // migas sueltas de losa
    else if (!rock && !aboveSurface && group.length < MAX_HOLE) for (const i of group) toRock.push(i);
  }
  // Se aplican al final para que unas decisiones no cambien las otras
  for (const i of toAir) F[i] = S;
  for (const i of toRock) F[i] = -S;
}
