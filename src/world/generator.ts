import { Noise } from './noise';
import {
  CHUNK_SIZE, GEN_STEP, SURFACE_BG_MARGIN,
  SURFACE_LEVEL, SURFACE_AMPLITUDE, SURFACE_FREQUENCY,
  REGION_WIDTH, REGION_HEIGHT, CAVERN_WIDTH_MIN, CAVERN_WIDTH_MAX, CAVERN_FLATNESS,
  DIAGONAL_LINK_CHANCE, TUNNEL_RADIUS_MIN, TUNNEL_RADIUS_MAX, TUNNEL_MIN_HEIGHT, TUNNEL_WOBBLE,
  ENTRANCE_CHANCE, ENTRANCE_MAX_DEPTH, CHAMBER_CHANCE, CHAMBER_SIZE, SHAFT_CHANCE, SHAFT_SURFACE_CHANCE, SHAFT_WOBBLE, SHAFT_RADIUS, CAVE_SMOOTH_PASSES,
  CAVE_NOISE_AMPLITUDE, CAVE_NOISE_FREQUENCY, WALL_DETAIL_AMPLITUDE, WALL_DETAIL_FREQUENCY,
  SMOOTH_PASSES, REMOVE_FLOATING_ROCK, FLOATING_ROCK_MAX_SIZE, FILL_SMALL_HOLES,
  SAND_FREQUENCY, SAND_AMOUNT, POOL_CELL, POOL_CHANCE, POOL_WIDTH, POOL_DEPTH, POOL_FLATNESS, MOSS_FREQUENCY, MOSS_AMOUNT, MOSS_MIN_DEPTH,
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
const ENTRANCE_SLOPE = 0.55;    // pendiente de las entradas desde la superficie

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
    return SURFACE_LEVEL + this.surfaceNoise.fbm2(x * SURFACE_FREQUENCY, 0, 4) * SURFACE_AMPLITUDE;
  }

  /**
   * Cubeta del tramo c (o null): como mucho una por tramo, solo en zonas planas. Siempre la misma para la semilla.
   * level = altura del agua (el borde de la cubeta), center/half = dónde está, depth = lo honda que es.
   */
  poolSite(c: number): PoolSite | null {
    const hit = this.poolSites.get(c);
    if (hit !== undefined) return hit;
    let site: PoolSite | null = null;
    const r = (k: number) => {
      let h = Math.imul(this.seed ^ 0x51ed27, 0x85ebca6b) ^ Math.imul(c * 31 + k, 0xc2b2ae35);
      h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d); h ^= h >>> 13;
      return (h >>> 0) / 4294967296;
    };
    if (r(1) < POOL_CHANCE) {
      const half = (POOL_WIDTH[0] + r(2) * (POOL_WIDTH[1] - POOL_WIDTH[0])) / 2;
      const depth = POOL_DEPTH[0] + r(4) * (POOL_DEPTH[1] - POOL_DEPTH[0]);
      // El sitio más plano del tramo: alrededor (y un margen) el terreno apenas sube ni baja
      let best = Infinity, center = 0;
      for (let k = 0; k < 24; k++) {
        const cx = (c + 0.1 + k * 0.8 / 23) * POOL_CELL;
        let lo = Infinity, hi = -Infinity;
        for (let dx = -half - 16; dx <= half + 16; dx += 4) { const y = this.baseSurface(cx + dx); lo = Math.min(lo, y); hi = Math.max(hi, y); }
        if (hi - lo < best) { best = hi - lo; center = cx; }
      }
      if (best <= POOL_FLATNESS) {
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
  private poolDip(x: number): number {
    const c = Math.floor(x / POOL_CELL);
    for (let k = c - 1; k <= c + 1; k++) {
      const s = this.poolSite(k);
      if (!s) continue;
      const u = Math.abs(x - s.center) / s.half;
      if (u < 1.25) {
        // Cubeta de fondo plano y bordes suaves, excavada desde el nivel del agua (no desde el terreno)
        // Estanque: fondo plano y orillas en pendiente suave
        const t = Math.max(0, Math.min(1, (1.1 - u) / 0.45));
        const bottom = s.level + s.depth * t * t * (3 - 2 * t);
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
    const hAll = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const x = x0 + i * S;
      const h = this.surfaceHeightF(x);
      hAll[i] = h;
      for (let j = 0; j < N; j++) {
        const y = y0 + j * S, depth = y - h, k = j * N + i;
        if (depth < -FIELD_RANGE) { F[k] = -depth; continue; }     // muy por encima de la superficie: aire
        let a = A[k];
        if (a > -40 && a < 40) {                                    // solo cerca del borde de la cueva hace falta deformar
          a += lerp2(cRN, Nc, i, j) + WALL_DETAIL_AMPLITUDE * (
            this.detailNoise.noise2(x * WALL_DETAIL_FREQUENCY, y * WALL_DETAIL_FREQUENCY)
            + 0.5 * this.detailNoise.noise2(x * WALL_DETAIL_FREQUENCY * 2.3 + 77, y * WALL_DETAIL_FREQUENCY * 2.3));
        }
        F[k] = Math.max(-depth, a);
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
        under[j * K + i] = y - hAll[i + PADDING] - SURFACE_BG_MARGIN;
        sand[j * K + i] = this.sandAt(cx * CHUNK_SIZE + i * S, y);
        moss[j * K + i] = this.mossAt(cx * CHUNK_SIZE + i * S, y);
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

    if (rock && REMOVE_FLOATING_ROCK) for (const i of group) toAir.push(i);
    else if (!rock && !aboveSurface && group.length < MAX_HOLE) for (const i of group) toRock.push(i);
  }
  // Se aplican al final para que unas decisiones no cambien las otras
  for (const i of toAir) F[i] = S;
  for (const i of toRock) F[i] = -S;
}
