import { Noise } from '../noise';
import { Surface } from './surface';
import { Caves } from './caves';
import { Badlands } from './badlands';
import { Buildings, type Building } from './buildings';
import { HouseSites } from './houses';
import { Ruins, type Ruin } from './ruins';
import { Mountains, type Poi } from './mountains';
import { S, N, PADDING, FIELD_SIZE, FIELD_RANGE, lerp2, blur, cleanup, trimSlivers, removeSpecks } from './field';
import {
  CHUNK_SIZE, SURFACE_BG_MARGIN, CAVE_SMOOTH_PASSES, CAVE_NOISE_AMPLITUDE, CAVE_NOISE_FREQUENCY, WALL_DETAIL_AMPLITUDE,
  WALL_DETAIL_FREQUENCY, SMOOTH_PASSES, SAND_FREQUENCY, SAND_AMOUNT, MOSS_FREQUENCY, MOSS_AMOUNT, MOSS_MIN_DEPTH,
  MOUNTAIN_ROOF, BADLANDS_FORM_BELOW, BADLANDS_SLAB_SLOPE, BADLANDS_SLAB_MIN,
} from '../../config';

export type { PoolSite } from './surface';
export type { Poi } from './mountains';

const RUIN_MARK = 64;    // (0..255) rojo del material donde la pared de fondo es de una ruina
const BAD_CRUST = 11;           // grosor de la costra transitable (las losas) bajo las caras de arriba de la formación (px)

// Genera el terreno por chunks. Pasadas:
//   1. Cuevas (caves.ts) y formaciones de los badlands (badlands.ts) con su costra transitable (las losas)
//   2. Suavizado (quita picos y túneles demasiado finos)
//   3. Limpieza: quitar roca flotante y rellenar huecos pequeños (field.ts)
// Luego la GPU dibuja el borde exacto a la resolución de la pantalla (ver shaders/terrain.ts).
/** Lo que sale de generar un chunk. build: material de los edificios (null si no hay ninguno; ver buildings.ts) */
export interface ChunkData { field: Float32Array; under: Float32Array; sand: Float32Array; moss: Float32Array; build: Uint8Array | null }

export type Ahead = { kind: 'mountain'; c: number; ys: Float32Array | null } | { kind: 'ruin'; c: number; site: Ruin | null };

export class WorldGenerator {
  private surface: Surface;
  private caves: Caves;
  private badlands: Badlands;
  private sandNoise: Noise;
  private mossNoise: Noise;
  readonly buildings: Buildings;
  readonly houses: HouseSites;
  readonly ruins: Ruins;

  constructor(seed: number) {
    this.surface = new Surface(seed);
    this.buildings = new Buildings(seed, this.surface);
    this.houses = new HouseSites(seed, this.surface);
    this.surface.dry = (x0, x1) => this.houses.near(x0, x1).length > 0;
    this.surface.grade = (x, h) => this.houses.grade(x, this.buildings.grade(x, h));
    this.caves = new Caves(seed, this.surface, (x) => this.surface.mountains.weight(x) > 0 || this.buildings.at(x, 160) !== null || this.houses.near(x - 380, x + 380).length > 0, (x, top) => this.houses.sink(x, top));
    this.ruins = new Ruins(seed, this.surface, (x0, x1) => this.houses.near(x0, x1).length > 0);
    this.badlands = new Badlands(seed, this.surface, this.ruins);
    this.sandNoise = new Noise(seed + 13);
    this.mossNoise = new Noise(seed + 29);
  }

  /** Lo que tarda en saberse de un tramo (el perfil de su montaña, dónde va su ruina): lo busca otro hilo y aquí llega hecho */
  find(kind: Ahead['kind'], c: number): Ahead { return kind === 'mountain' ? { kind, c, ys: this.surface.mountains.profile(c) } : { kind, c, site: this.ruins.site(c) }; }
  give(a: Ahead) { if (a.kind === 'ruin') this.ruins.give(a.c, a.site); else if (a.ys) this.surface.mountains.give(a.c, a.ys); }

  /** Sitios llanos de las montañas entre x0 y x1 (repisas, bocas, salas y cimas), para colocar cosas */
  poisNear(x0: number, x1: number): Poi[] { return this.surface.mountains.near(x0, x1).flatMap((m) => m.pois).filter((p) => p.x >= x0 && p.x <= x1); }

  /** Cantidad de arena en un punto: 0..1, y 0.5 es justo el borde del parche. Sube rápido cerca del borde para que el ruido del shader lo granule. */
  sandAt(x: number, y: number): number {
    const n = this.sandNoise.fbm2(x * SAND_FREQUENCY, y * SAND_FREQUENCY, 3);
    // fbm2 va más o menos de -0.6 a 0.6: se elige el umbral para que haya SAND_AMOUNT de arena
    const threshold = (0.5 - SAND_AMOUNT) * 0.9;
    return Math.max(0, Math.min(1, 0.5 + (n - threshold) * 3)) * Math.max(0, 1 - 1.6 * this.surface.mountains.slateAt(x, y));   // en la pizarra no hay
  }

  /** Bioma de musgo en un punto: 0..1, y 0.5 es el borde de la zona. Solo bajo tierra (se desvanece cerca de la superficie). */
  mossAt(x: number, y: number): number {
    const depth = y - this.surface.naturalHeightF(x);            // (las montañas no cuentan: dentro no hay)
    if (depth < MOSS_MIN_DEPTH) return 0;
    const n = this.mossNoise.fbm2(x * MOSS_FREQUENCY, y * MOSS_FREQUENCY, 3);
    const threshold = (0.5 - MOSS_AMOUNT) * 0.9;
    const fade = Math.min(1, (depth - MOSS_MIN_DEPTH) / 60);
    return Math.max(0, Math.min(1, 0.5 + (n - threshold) * 3)) * fade;
  }

  swampAt(x: number) { return this.surface.swampAt(x); }
  badlandsAt(x: number) { return this.surface.badlandsAt(x); }
  /** ¿Hay pared de fondo (arcos, pilares, ruinas) en la columna x? */
  formAt(x: number) { return this.badlands.wallAt(x); }
  buildingsNear(x0: number, x1: number): Building[] { return this.buildings.near(x0, x1); }
  buildingAt(x: number, margin = 0): Building | null { return this.buildings.at(x, margin); }
  grassAt(x: number) { return this.surface.grassAt(x); }
  poolSite(c: number) { return this.surface.poolSite(c); }
  /** Lo que una cubeta hunde la superficie en x (≈ lo hondo que es el agua ahí; 0 = fuera del agua) */
  poolDipAt(x: number) { return this.surface.poolDip(x); }
  /** Altura de la superficie en la columna x (en píxeles) */
  surfaceHeight(x: number) { return Math.floor(this.surface.surfaceHeightF(x)); }

  /**
   * Devuelve dos campos de FIELD_SIZE x FIELD_SIZE muestras:
   *  - field: píxeles hasta el borde del terreno (negativo = roca)
   *  - under: píxeles por debajo de la superficie (positivo = bajo tierra, para el fondo de cueva)
   */
  generateChunk(cx: number, cy: number): ChunkData {
    const x0 = cx * CHUNK_SIZE - PADDING * S;
    const y0 = cy * CHUNK_SIZE - PADDING * S;
    // ── Pasada 1: cuevas ──
    const A = new Float32Array(N * N).fill(-FIELD_RANGE);
    this.caves.carve(A, x0, y0);

    // Suavizado extra solo de las cuevas: redondea las uniones entre túneles y salas
    if (CAVE_SMOOTH_PASSES > 0) { const t2 = new Float32Array(N * N); for (let p = 0; p < CAVE_SMOOTH_PASSES; p++) blur(A, t2, N); }

    // Deformación suave del contorno: cambia despacio, así que se calcula cada 2 muestras y se interpola
    const Nc = (N >> 1) + 1;
    const cRN = new Float32Array(Nc * Nc);
    for (let jc = 0; jc < Nc; jc++) {
      for (let ic = 0; ic < Nc; ic++) {
        cRN[jc * Nc + ic] = CAVE_NOISE_AMPLITUDE * this.surface.detailNoise.fbm2(
          (x0 + ic * 2 * S) * CAVE_NOISE_FREQUENCY + 300, (y0 + jc * 2 * S) * CAVE_NOISE_FREQUENCY, 2);
      }
    }

    // Campo final: roca por debajo de la superficie, salvo donde hay cueva
    const F: Float32Array = new Float32Array(N * N);
    const mountain = this.surface.mountains.distance(x0, y0), mCol = new Uint8Array(N);
    const mouths = mountain ? this.surface.mountains.near(x0 - 700, x0 + N * S + 700).flatMap((m) => [...m.mouths, ...m.exits]) : [];
    const BG = new Float32Array(N * N);
    const hAll = new Float32Array(N);
    // Ruinas: solo el fondo. Badlands, pasada 1: la formación (fondo) y, por columna, dónde empieza cada tramo de roca por arriba (su cara
    // de arriba). La costra transitable (losa) va debajo de esas caras.
    const ENT = new Float32Array(N * N).fill(NaN);
    const badCol = new Uint8Array(N), ruinCol = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const x = x0 + i * S;
      hAll[i] = this.surface.surfaceHeightF(x);
      mCol[i] = mountain && this.surface.mountains.weight(x) > 0 ? 1 : 0;
      badCol[i] = this.badlands.at(x) ? 1 : 0;
      ruinCol[i] = !badCol[i] && this.ruins.over(x) ? 1 : 0;     // (fondo sin más: sin losas)
      let enter = NaN, open = false, gPrev = -1;
      for (let j = 0; j < N; j++) {
        const y = y0 + j * S, k = j * N + i;
        if (ruinCol[i] && (mCol[i] ? mountain![k] : y - hAll[i]) < SURFACE_BG_MARGIN + BADLANDS_FORM_BELOW) { BG[k] = this.ruins.form(x, y); continue; }
        if (!badCol[i] || y - hAll[i] >= SURFACE_BG_MARGIN + BADLANDS_FORM_BELOW) { BG[k] = -99; continue; }
        const g = this.badlands.badForm(x, y);
        BG[k] = g;
        // (la cara se interpola entre muestras: con saltos de S px una rampa suave parecería una pared)
        if (g > 0) { if (open) { enter = y - S * g / (g - gPrev); open = false; } ENT[k] = enter; }
        else { open = true; enter = NaN; }
        gPrev = g;
        if (j === 0 && g > 0) {                                 // empieza dentro (el borde del trozo corta la roca): se sube a buscar su cara de arriba
          let yy = y, gi = g, go = this.badlands.badForm(x, yy - S);
          for (let t = 0; t < 60 && go > 0; t++) { yy -= S; gi = go; go = this.badlands.badForm(x, yy - S); }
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
      if (y > hAll[i] - BADLANDS_SLAB_MIN) return NaN;              // nada de losas a la altura de andar
      const el = i > 0 ? ENT[k - 1] : NaN, er = i < N - 1 ? ENT[k + 1] : NaN;
      const sl = Number.isNaN(el) ? 0 : Math.abs(el - e) / S, sr = Number.isNaN(er) ? 0 : Math.abs(er - e) / S;
      if (Math.max(sl, sr) > BADLANDS_SLAB_SLOPE) return NaN;
      return y - e + S * 0.5;                                   // profundidad bajo la cara de arriba
    };

    for (let i = 0; i < N; i++) {
      const x = x0 + i * S;
      const h = hAll[i], foot = mCol[i] ? (1 - this.surface.mountains.weight(x)) * 200 : 0;
      for (let j = 0; j < N; j++) {
        const y = y0 + j * S, k = j * N + i, depth = mCol[i] ? mountain![k] : y - h;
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
            this.surface.detailNoise.noise2(x * WALL_DETAIL_FREQUENCY, y * WALL_DETAIL_FREQUENCY)
            + 0.5 * this.surface.detailNoise.noise2(x * WALL_DETAIL_FREQUENCY * 2.3 + 77, y * WALL_DETAIL_FREQUENCY * 2.3));
        }
        // En la montaña las cuevas dejan siempre un techo, salvo en sus bocas
        if (mCol[i] && depth > 0 && a > depth - MOUNTAIN_ROOF) a = Math.min(a, depth - MOUNTAIN_ROOF + foot + 60 * Mountains.openAt(mouths, x, y));
        F[k] = Math.min(Math.max(-depth, a), slabD);
      }
    }

    // ── Pasada 2: suavizado ──
    const tmp = new Float32Array(N * N);
    for (let p = 0; p < SMOOTH_PASSES; p++) blur(F, tmp, N);

    // ── Pasada 3: limpieza ──
    const slabs = (k: number) => BG[k] > 0 && !ruinCol[k % N];
    if (mountain) trimSlivers(F, N, (k) => mCol[k % N] === 1 && !slabs(k));
    cleanup(F, N, hAll, y0, (k) => !mCol[k % N] || slabs(k));   // (en la montaña, solo las losas de sus formaciones van sueltas a propósito)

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
        const dip = this.surface.poolDip(xi);
        const ub = dip > 0 ? Math.min(hAll[i + PADDING], this.surface.baseSurface(xi) - SURFACE_BG_MARGIN + 9 + 5 * (this.surface.detailNoise.noise2(xi * 0.06, 3.7) * 0.5 + 0.5)) : hAll[i + PADDING];
        const kk = (j + PADDING) * N + i + PADDING, mt = mCol[i + PADDING] === 1;
        under[j * K + i] = (mt ? mountain![kk] : y - ub) - SURFACE_BG_MARGIN;
        sand[j * K + i] = this.sandAt(cx * CHUNK_SIZE + i * S, y);
        // Las losas de los badlands son de arenisca (naranja), como en el concepto
        // Por encima de la superficie no hay musgo: ese canal guarda las formaciones de fondo de los badlands (0..1,
        // 0.5 = borde). Así se dibujan como fondo pero no cuentan para la luz (no hacen sombra al terreno de delante)
        const hx = hAll[i + PADDING];
        // (en la montaña, bajo un saliente también hay aire: la ruina sigue hasta la roca de verdad)
        if ((mt && ruinCol[i + PADDING] ? mountain![kk] : y - hx) < SURFACE_BG_MARGIN + BADLANDS_FORM_BELOW) {
          moss[j * K + i] = Math.max(0, Math.min(1, 0.5 + BG[kk] / 12));
        } else moss[j * K + i] = this.mossAt(cx * CHUNK_SIZE + i * S, y) * (mt ? Math.max(0, Math.min(1, (mountain![kk] - 40) / 20)) : 1);
      }
    }
    // ── Edificios: al final (la limpieza se comería sus suelos y escaleras, que van sueltos en el aire) ──
    const build = this.buildings.stamp(cx * CHUNK_SIZE, cy * CHUNK_SIZE, K, S, field, under);
    return { field, under, sand, moss, build: build ?? this.holes(cx, cy, badCol, ruinCol, mountain ? this.slate(cx, cy) : null) };
  }

  /** Pizarra de las montañas: su cantidad va en el alfa del material de los edificios, con b = 255 para distinguirla */
  private slate(cx: number, cy: number): Uint8Array {
    const K = FIELD_SIZE, out = new Uint8Array(K * K * 4), m = this.surface.mountains;
    for (let i = 0; i < K; i++) {
      const x = cx * CHUNK_SIZE + i * S;
      if (m.weight(x) <= 0) continue;
      for (let j = 0; j < K; j++) { const k = (j * K + i) * 4; out[k + 2] = 255; out[k + 3] = Math.round(255 * m.slateAt(x, cy * CHUNK_SIZE + j * S)); }
    }
    return out;
  }

  /** Huecos de la pared de las formaciones (de ahí nacen los haces): van en el alfa del material de los edificios, que ahí
   *  nunca hay, con lo demás a 0. En las montañas, b = 160: sigue siendo pizarra */
  private holes(cx: number, cy: number, badCol: Uint8Array, ruinCol: Uint8Array, out: Uint8Array | null): Uint8Array | null {
    const ruin = ruinCol.includes(1);
    if (!badCol.includes(1) && !ruin) return out;
    const K = FIELD_SIZE, i0 = cx * CHUNK_SIZE / S, j0 = cy * CHUNK_SIZE / S, isHole = this.badlands.holesFor(cx);
    for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) if (isHole(i0 + i, j0 + j)) {
      const k = (j * K + i) * 4;
      out ??= new Uint8Array(K * K * 4);
      out[k + 2] = out[k + 2] ? 160 : 0; out[k + 3] = 255;
    }
    // La zona de una ruina se marca con un rojo bajo (el metal es rojo alto): su pared de fondo es de su piedra (RUIN_MARK)
    if (ruin) { out ??= new Uint8Array(K * K * 4); for (let i = 0; i < K; i++) if (ruinCol[i + PADDING]) for (let j = 0; j < K; j++) out[(j * K + i) * 4] = RUIN_MARK; }
    return out;
  }
}
