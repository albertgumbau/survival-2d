import { Noise } from '../noise';
import { Surface } from './surface';
import { Caves, type System } from './caves';
import { Badlands, type BadGroup } from './badlands';
import { Buildings, type Building } from './buildings';
import { HouseSites, type HouseSite } from './houses';
import { Ruins, type Ruin } from './ruins';
import type { WreckShape } from './wreckShape';
import { WreckSites, wreckCell, wreckSpan, type WreckSite } from './wrecks';
import { Mountains, type Poi } from './mountains';
import type { Range, ReliefTile } from './relief';
import { clamp01, smooth01 } from '../../util/math';
import { S, N, PADDING, FIELD_SIZE, FIELD_RANGE, lerp2, coarse, blur, cleanup, trimSlivers, removeSpecks } from './field';
import {
  CHUNK_SIZE, SURFACE_BG_MARGIN, CAVE_SMOOTH_PASSES, CAVE_NOISE_AMPLITUDE, CAVE_NOISE_FREQUENCY, WALL_DETAIL_AMPLITUDE,
  WALL_DETAIL_FREQUENCY, SMOOTH_PASSES, SAND_FREQUENCY, SAND_AMOUNT, MOSS_FREQUENCY, MOSS_AMOUNT, MOSS_MIN_DEPTH,
  MOUNTAIN_ROOF, BADLANDS_FORM_BELOW, BADLANDS_SLAB_SLOPE, BADLANDS_SLAB_MIN, RUIN_MARK, RUIN_FOOT, MATTER, BG_LUMP_DEPTH, RELIEF_TILE, HOUSE_CELL, RUIN_CELL, BADLANDS_CELL, WRECK_CELL,
} from '../../config';

export type { PoolSite } from './surface';
export type { Poi } from './mountains';

const same = (v: number) => new Float32Array(FIELD_SIZE * FIELD_SIZE).fill(v), SKY = same(FIELD_RANGE), ROCK = same(-FIELD_RANGE), NONE = ROCK, ZERO = same(0);
const FORM_TOP = 340;           // lo que suben como mucho una ruina o una formación (px)
const BAD_CRUST = 11;
const WRECK_ROOF = 90;          // lo que dejan de techo las cuevas bajo una zona arruinada           // grosor de la costra transitable (las losas) bajo las caras de arriba de la formación (px)

// Genera el terreno por chunks. Pasadas:
//   1. Cuevas (caves.ts) y formaciones de los badlands (badlands.ts) con su costra transitable (las losas)
//   2. Suavizado (quita picos y túneles demasiado finos)
//   3. Limpieza: quitar roca flotante y rellenar huecos pequeños (field.ts)
// Luego la GPU dibuja el borde exacto a la resolución de la pantalla (ver shaders/terrain.ts).
/** Lo que sale de generar un chunk. build: material de los edificios (null si no hay ninguno; ver buildings.ts) */
export interface ChunkData { field: Float32Array; under: Float32Array; sand: Float32Array; moss: Float32Array; build: Uint8Array | null; /** todo cielo o todo roca: field y under son los mismos para todos */ plain?: boolean; /** ya en bytes, para la gráfica (fieldBytes) */ bytes?: Uint8Array }

/** Lo que cuesta y sirve para muchos trozos: un macizo desgastado, un tramo del relieve, dónde va una casa o una ruina, las cuevas de un macizo (r = su piso) */
export interface Job { kind: 'range' | 'relief' | 'mountain' | 'house' | 'bad' | 'ruin' | 'cave' | 'wreck'; c: number; r?: number }
export type Ahead = Job & ({ kind: 'wreck'; wreck: WreckSite | null } | { kind: 'range'; range: Range } | { kind: 'relief'; tile: ReliefTile } | { kind: 'mountain'; ys: Float32Array | null } | { kind: 'house'; house: HouseSite | null } | { kind: 'bad'; group: BadGroup | null } | { kind: 'ruin'; site: Ruin | null } | { kind: 'cave'; r: number; system: System });
const span = (a: number, b: number, size: number) => { const out: number[] = []; for (let c = Math.floor(a / size); c <= Math.floor(b / size); c++) out.push(c); return out; };

export class WorldGenerator {
  private surface: Surface;
  private caves: Caves;
  private badlands: Badlands;
  private sandNoise: Noise;
  private mossNoise: Noise;
  readonly buildings: Buildings;
  readonly houses: HouseSites;
  readonly ruins: Ruins;
  readonly wrecks: WreckSites;

  constructor(seed: number) {
    this.surface = new Surface(seed);
    this.buildings = new Buildings(seed, this.surface);
    this.houses = new HouseSites(seed, this.surface);
    this.wrecks = new WreckSites(seed, this.surface, this.houses);
    this.surface.dry = (x0, x1) => this.houses.near(x0, x1).length > 0 || this.wrecks.near(x0, x1);
    this.surface.grade = (x, h) => this.houses.grade(x, this.buildings.grade(x, h));
    this.caves = new Caves(seed, this.surface, (x) => this.surface.mountains.weight(x) > 0 || this.buildings.at(x, 160) !== null || this.houses.near(x - 60, x + 60).length > 0 || this.wrecks.near(x - 80, x + 80), (x, top) => this.houses.sink(x, top));
    this.ruins = new Ruins(seed, this.surface, (x0, x1) => this.houses.near(x0, x1).length > 0);
    this.ruins.big = this.wrecks;
    this.badlands = new Badlands(seed, this.surface, this.ruins, (x0, x1) => this.houses.near(x0, x1).length > 0 || this.wrecks.near(x0, x1) || this.caves.openIn(x0, x1));
    this.surface.forms = (x) => this.badlands.groupAt(x);
    this.sandNoise = new Noise(seed + 13);
    this.mossNoise = new Noise(seed + 29);
  }

  /** Lo que tarda en saberse: lo busca otro hilo y aquí llega hecho (ver crew.ts) */
  find({ kind, c, r = 0 }: Job): Ahead {
    const { relief, mountains } = this.surface;
    switch (kind) {
      case 'range': return { kind, c, range: relief.range(c) };
      case 'relief': return { kind, c, tile: relief.tile(c) };
      case 'mountain': return { kind, c, ys: mountains.profile(c) };
      case 'wreck': return { kind, c, wreck: this.wrecks.site(c) };
      case 'house': return { kind, c, house: this.houses.site(c) };
      case 'bad': return { kind, c, group: this.badlands.group(c) };
      case 'ruin': return { kind, c, site: this.ruins.site(c) };
      case 'cave': return { kind, c, r, system: this.caves.system(c, r) };
    }
  }
  give(a: Ahead) {
    if (a.kind === 'range') this.surface.relief.giveRange(a.c, a.range);
    else if (a.kind === 'relief') this.surface.relief.give(a.c, a.tile);
    else if (a.kind === 'house') this.houses.give(a.c, a.house);
    else if (a.kind === 'wreck') this.wrecks.give(a.c, a.wreck);
    else if (a.kind === 'bad') this.badlands.give(a.c, a.group);
    else if (a.kind === 'ruin') this.ruins.give(a.c, a.site);
    else if (a.kind === 'cave') this.caves.give(a.c, a.r, a.system);
    else if (a.ys) this.surface.mountains.give(a.c, a.ys);
  }
  /** De qué sale cada cosa. (Si aquí faltara algo saldría lo mismo: solo que cada hilo lo calcularía por su cuenta) */
  needs({ kind, c }: Job): Job[] {
    if (kind === 'relief') return this.surface.relief.rangesOf(c).map((c) => ({ kind: 'range', c }));
    if (kind === 'house') return this.ground(c * HOUSE_CELL - 200, (c + 1) * HOUSE_CELL + 200, false, false);
    if (kind === 'wreck') { const [a, b] = wreckSpan(c); return c === 0 ? [] : this.ground(a - 200, b + 200, true, false); }
    if (kind === 'bad') return this.badNeeds(c);
    if (kind === 'ruin') return [...this.ground(c * RUIN_CELL - 900, (c + 1) * RUIN_CELL + 900), ...span(c * RUIN_CELL, (c + 1) * RUIN_CELL - 1, BADLANDS_CELL).map((c): Job => ({ kind: 'bad', c }))];
    if (kind === 'cave') { const R = this.surface.relief; return this.ground(R.valley(c).x - 900, R.valley(c + 1).x + 900); }
    return [];
  }
  /** Lo que hace falta para saber la altura del suelo entre x0 y x1 */
  ground(x0: number, x1: number, houses = true, wrecks = true): Job[] {
    return [...span(x0, x1, RELIEF_TILE).map((c): Job => ({ kind: 'relief', c })), ...(houses ? span(x0 - 700, x1 + 700, HOUSE_CELL).map((c): Job => ({ kind: 'house', c })) : []),
      ...(wrecks ? Array.from({ length: wreckCell(x1 + 700) - wreckCell(x0 - 700) + 1 }, (_, i): Job => ({ kind: 'wreck', c: wreckCell(x0 - 700) + i })) : [])];
  }
  private badCaves = new Map<number, Job[]>();
  /** Un grupo de formaciones: el suelo y, cuando ya se sabe por dónde va, las cuevas que pueden abrirse en él */
  private badNeeds(c: number): Job[] {
    const x0 = c * BADLANDS_CELL, x1 = x0 + BADLANDS_CELL, ground = this.ground(x0 - 900, x1 + 900);
    if (ground.some((j) => !(j.kind === 'relief' ? this.surface.relief : j.kind === 'wreck' ? this.wrecks : this.houses).has(j.c))) return ground;
    let caves = this.badCaves.get(c);
    if (!caves) {
      let t = Infinity, b = -Infinity;
      for (let x = x0; x <= x1; x += 25) { const h = this.surface.groundF(x); t = Math.min(t, h); b = Math.max(b, h); }
      this.badCaves.set(c, caves = this.cavesNear(x0, x1, t, b));
    }
    return [...ground, ...caves];
  }
  /** Las formaciones y ruinas que hacen falta para saber qué hay entre x0 y x1 */
  features(x0: number, x1: number): Job[] {
    return [...span(x0 - 700, x1 + 700, BADLANDS_CELL).map((c): Job => ({ kind: 'bad', c })), ...span(x0 - 200, x1 + 200, RUIN_CELL).map((c): Job => ({ kind: 'ruin', c }))];
  }
  /** Por dónde cae cada cosa (px) */
  middle({ kind, c }: Job): number {
    if (kind === 'range' || kind === 'cave') return (this.surface.relief.valley(c).x + this.surface.relief.valley(c + 1).x) / 2;
    if (kind === 'wreck') return c * WRECK_CELL;
    return (c + 0.5) * (kind === 'relief' ? RELIEF_TILE : kind === 'house' ? HOUSE_CELL : kind === 'bad' ? BADLANDS_CELL : RUIN_CELL);
  }
  chunkNeeds(cx: number, cy: number): Job[] {
    const x0 = cx * CHUNK_SIZE - PADDING * S, y0 = cy * CHUNK_SIZE - PADDING * S, x1 = x0 + N * S, y1 = y0 + N * S;
    return [...this.ground(x0 - 1000, x1 + 1000), ...this.features(x0, x1), ...this.caves.keys({ x0, x1, y0, y1 }).map(([c, r]): Job => ({ kind: 'cave', c, r }))];
  }
  /** Las cuevas entre x0 y x1, de la altura y0 a la y1 */
  cavesNear(x0: number, x1: number, y0: number, y1: number): Job[] { return this.caves.keys({ x0, x1, y0, y1 }).map(([c, r]): Job => ({ kind: 'cave', c, r })); }

  /** Sitios llanos de las montañas entre x0 y x1 (repisas, bocas, salas y cimas), para colocar cosas */
  poisNear(x0: number, x1: number): Poi[] { return this.surface.mountains.near(x0, x1).flatMap((m) => m.pois).filter((p) => p.x >= x0 && p.x <= x1); }

  /** Cantidad de arena en un punto: 0..1, y 0.5 es justo el borde del parche. Sube rápido cerca del borde para que el ruido del shader lo granule. */
  sandAt(x: number, y: number): number {
    const n = this.sandNoise.fbm2(x * SAND_FREQUENCY, y * SAND_FREQUENCY, 3);
    // fbm2 va más o menos de -0.6 a 0.6: se elige el umbral para que haya SAND_AMOUNT de arena
    const threshold = (0.5 - SAND_AMOUNT) * 0.9;
    let sand = Math.max(0, Math.min(1, 0.5 + (n - threshold) * 3));
    if (sand > 0) {                                              // bajo la pradera hay tierra: en la arena no crecería
      const deep = Math.max(0, Math.min(1, (y - this.surface.naturalHeightF(x) - 25) / 70));
      if (deep < 1) sand *= 1 - this.surface.meadowAt(x) * (1 - deep);
    }
    return sand * Math.max(0, 1 - 1.6 * this.surface.mountains.slateAt(x, y));   // en la pizarra no hay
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
  /** Montaña en la columna x: 0..1 */
  mountainAt(x: number) { return this.surface.high(x); }
  /** ¿Hay pared de fondo (arcos, pilares, ruinas) en la columna x? */
  formAt(x: number) { return this.badlands.wallAt(x); }
  /** ¿Hay una boca de cueva entre las columnas x0 y x1? */
  mouthIn(x0: number, x1: number): boolean { return this.caves.mouthIn(x0, x1); }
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
    const plain = this.plain(cx, cy);
    if (plain === 'cielo') return { field: SKY, under: NONE, sand: ZERO, moss: ZERO, build: null, plain: true };
    // ── Pasada 1: cuevas ──
    const A = new Float32Array(N * N).fill(-FIELD_RANGE);
    const hollow = this.caves.carve(A, x0, y0);
    if (plain === 'tierra' && (!hollow || !this.touches(A))) return this.solid(cx, cy);

    // Suavizado extra solo de las cuevas: redondea las uniones entre túneles y salas
    if (hollow && CAVE_SMOOTH_PASSES > 0) { const t2 = new Float32Array(N * N); for (let p = 0; p < CAVE_SMOOTH_PASSES; p++) blur(A, t2, N); }

    // Deformación suave del contorno: cambia despacio, así que se calcula cada 2 muestras y se interpola
    const Nc = (N >> 1) + 1;
    const cRN = new Float32Array(Nc * Nc);
    if (hollow) for (let jc = 0; jc < Nc; jc++) {
      for (let ic = 0; ic < Nc; ic++) {
        cRN[jc * Nc + ic] = CAVE_NOISE_AMPLITUDE * this.surface.detailNoise.fbm2(
          (x0 + ic * 2 * S) * CAVE_NOISE_FREQUENCY + 300, (y0 + jc * 2 * S) * CAVE_NOISE_FREQUENCY, 2);
      }
    }

    // Campo final: roca por debajo de la superficie, salvo donde hay cueva
    const F: Float32Array = new Float32Array(N * N);
    const mountain = this.surface.mountains.distance(x0, y0), mCol = new Uint8Array(N), wall = new Uint8Array(N);   // (mCol = montaña; wall = montaña o pared: ahí la profundidad es la distancia)
    const mouths = mountain ? this.surface.mountains.near(x0 - 700, x0 + N * S + 700).flatMap((m) => [...m.mouths, ...m.exits]) : [];
    const BG = new Float32Array(N * N);
    const hAll = new Float32Array(N);
    // Ruinas: solo el fondo. Badlands, pasada 1: la formación (fondo) y, por columna, dónde empieza cada tramo de roca por arriba (su cara
    // de arriba). La costra transitable (losa) va debajo de esas caras.
    const ENT = new Float32Array(N * N).fill(NaN);
    const badCol = new Uint8Array(N), ruinCol = new Uint8Array(N);
    // Zonas arruinadas: su roca (con los derrumbes) y sus losas. SOLID: lo lejos que está su roca
    const wrecks = Array.from({ length: N }, (_, i) => this.wrecks.shape(x0 + i * S)), some = wrecks.some(Boolean), SOLID = some ? new Float32Array(N * N).fill(60) : null;
    for (let i = 0; i < N; i++) {
      const x = x0 + i * S;
      hAll[i] = this.surface.surfaceHeightF(x);
      mCol[i] = mountain && this.surface.mountains.weight(x) > 0 ? 1 : 0;
      wall[i] = mCol[i] || (mountain && this.surface.relief.wall(x) >= 0.02) ? 1 : 0;
      badCol[i] = this.badlands.at(x) ? 1 : 0;
      ruinCol[i] = !badCol[i] && this.ruins.at(x) ? 1 : 0;     // (fondo sin más: sin losas)
      let enter = NaN, open = false, gPrev = -1;
      for (let j = 0; j < N; j++) {
        const y = y0 + j * S, k = j * N + i;
        if (ruinCol[i] && (wall[i] ? mountain![k] : y - hAll[i]) < SURFACE_BG_MARGIN + BADLANDS_FORM_BELOW) { BG[k] = this.ruins.form(x, y); continue; }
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
        const y = y0 + j * S, k = j * N + i, depth = wall[i] ? mountain![k] : y - h;
        let slabD = 99;
        const wr = wrecks[i];
        if (wr) { const a = SOLID![k] = wr.rock(x, y), b = Math.max(-7, wr.ledge(x, y)), m = Math.max(0, 10 - Math.abs(a - b)); slabD = Math.min(a, b) - (b < 40 ? m * m / 40 : 0); }     // (roca y losa se funden, sin esquina)     // (la losa, siempre a ras: donde entra en la roca salía un punto negro)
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
        // Y bajo una zona arruinada también: nada de simas al pie de sus moles
        if (wr && depth > 0) a = Math.min(a, depth - WRECK_ROOF - 60 * this.surface.detailNoise.noise2(x * 0.011, 71.3) + 220 * (1 - Math.min(1, Math.min(x - wr.x0, wr.x0 + wr.w * S - x) / 160)));
        F[k] = Math.min(Math.max(-depth, a), slabD);
      }
    }

    // ── Pasada 2: suavizado ──
    const tmp = new Float32Array(N * N);
    for (let p = 0; p < SMOOTH_PASSES; p++) blur(F, tmp, N);

    // ── Pasada 3: limpieza ──
    const slabs = (k: number) => BG[k] > 0 && !ruinCol[k % N];
    trimSlivers(F, N, (k) => wall[k % N] === 1 && !slabs(k));
    cleanup(F, N, hAll, y0, (k) => slabs(k) || (wrecks[k % N] !== null && y0 + Math.floor(k / N) * S < hAll[k % N] + 40) || (badCol[k % N] === 1 && !wall[k % N]), (x) => badCol[x] === 1);   // (en la montaña, solo las losas de sus formaciones van sueltas a propósito)

    // Recortar el centro (más una muestra para encajar con el chunk vecino)
    const K = FIELD_SIZE, WALL = BG_LUMP_DEPTH + 2;               // (desde ahí el fondo es pared seguro: los bultos de su borde no llegan)
    const field = new Float32Array(K * K);
    const under = new Float32Array(K * K);
    const sand = new Float32Array(K * K);
    const moss = new Float32Array(K * K);
    const sandy = coarse(K, (i, j) => this.sandAt(cx * CHUNK_SIZE + i * S, cy * CHUNK_SIZE + j * S)), mossy = coarse(K, (i, j) => this.mossAt(cx * CHUNK_SIZE + i * S, cy * CHUNK_SIZE + j * S));
    // Dentro de una cubeta, detrás del agua hay pared de fondo (no cielo): empieza en la superficie de antes de excavar, con un borde irregular
    const bank = new Float64Array(K);
    for (let i = 0; i < K; i++) {
      const xi = cx * CHUNK_SIZE + i * S, h = hAll[i + PADDING];
      bank[i] = this.surface.poolDip(xi) > 0 ? Math.min(h, this.surface.baseSurface(xi) - SURFACE_BG_MARGIN + 9 + 5 * (this.surface.detailNoise.noise2(xi * 0.06, 3.7) * 0.5 + 0.5)) : h;
    }
    for (let j = 0; j < K; j++) {
      const y = y0 + (j + PADDING) * S;
      for (let i = 0; i < K; i++) {
        field[j * K + i] = F[(j + PADDING) * N + i + PADDING];
        const kk = (j + PADDING) * N + i + PADDING, mt = wall[i + PADDING] === 1;
        under[j * K + i] = (mt ? mountain![kk] : y - bank[i]) - SURFACE_BG_MARGIN;
        // (en las moles de una zona arruinada, lo hondo es lo que falta hasta su borde: así son roca, y no losas)
        const above = !!wrecks[i + PADDING] && y < hAll[i + PADDING] + 8;
        if (SOLID && wrecks[i + PADDING]) under[j * K + i] = Math.max(under[j * K + i], -SOLID[kk] - SURFACE_BG_MARGIN);
        // Techo finísimo de una cueva cerrada: detrás hay pared (si no, se colaba una rendija de cielo)
        const u = under[j * K + i];
        if (!above && u > -14 && u < WALL && F[kk] > -18 && A[kk] > -30 && this.enclosed(F, kk)) under[j * K + i] = WALL;
        sand[j * K + i] = sandy(i, j);
        // Las losas de los badlands son de arenisca (naranja), como en el concepto
        // Por encima de la superficie no hay musgo: ese canal guarda las formaciones de fondo de los badlands (0..1,
        // 0.5 = borde). Así se dibujan como fondo pero no cuentan para la luz (no hacen sombra al terreno de delante)
        const hx = hAll[i + PADDING];
        // (en la montaña, bajo un saliente también hay aire: la ruina sigue hasta la roca de verdad)
        if ((mt && ruinCol[i + PADDING] ? mountain![kk] : y - hx) < SURFACE_BG_MARGIN + BADLANDS_FORM_BELOW) {
          moss[j * K + i] = Math.max(0, Math.min(1, 0.5 + BG[kk] / 12));
        } else moss[j * K + i] = mossy(i, j) * (mCol[i + PADDING] ? Math.max(0, Math.min(1, (mountain![kk] - 40) / 20)) : 1);
      }
    }
    // ── Edificios: al final (la limpieza se comería sus suelos y escaleras, que van sueltos en el aire) ──
    const build = this.buildings.stamp(cx * CHUNK_SIZE, cy * CHUNK_SIZE, K, S, field, under);
    return { field, under, sand, moss, build: build ?? this.holes(cx, cy, badCol, ruinCol, this.slate(cx, cy), under, wrecks) };
  }

  /** Lo que se sabe de un trozo sin hacer la cuenta: 'cielo' (nada), 'tierra' (muy por debajo de la superficie; puede haber cuevas) o null */
  private plain(cx: number, cy: number): 'cielo' | 'tierra' | null {
    const x0 = cx * CHUNK_SIZE, y0 = cy * CHUNK_SIZE, s = this.surface;
    if (s.mountains.near(x0 - 200, x0 + CHUNK_SIZE + 200).length || this.buildings.near(x0 - 200, x0 + CHUNK_SIZE + 200).length) return null;
    // (primero a ojo, con el relieve: casi siempre basta para saber que hay que hacer la cuenta)
    let top = Infinity, low = -Infinity;
    for (let x = x0 - 48; x <= x0 + CHUNK_SIZE + 48; x += S) { const h = s.groundF(x); top = Math.min(top, h); low = Math.max(low, h); }
    if (y0 > low + FIELD_RANGE * 2) return 'tierra';
    top -= FIELD_RANGE + 24;
    if (y0 + CHUNK_SIZE > top) return null;
    // (sobre unas ruinas o una formación, por encima de ellas)
    if (this.wrecks.near(x0 - 200, x0 + CHUNK_SIZE + 200)) return y0 + CHUNK_SIZE < top - 1500 ? 'cielo' : null;
    for (let x = x0 - 16; x <= x0 + CHUNK_SIZE + 16; x += 8) if (this.badlands.wallAt(x)) return y0 + CHUNK_SIZE < top - FORM_TOP ? 'cielo' : null;
    return 'cielo';
  }
  /** ¿Llega alguna cueva hasta el trozo (o tan cerca que se note)? */
  private touches(A: Float32Array): boolean {
    for (let j = PADDING - 14; j < N - PADDING + 14; j++) for (let i = PADDING - 14; i < N - PADDING + 14; i++) if (A[j * N + i] > -FIELD_RANGE) return true;
    return false;
  }
  /** Un trozo de roca maciza */
  private solid(cx: number, cy: number): ChunkData {
    const K = FIELD_SIZE, x0 = cx * CHUNK_SIZE, y0 = cy * CHUNK_SIZE, sand = new Float32Array(K * K), moss = new Float32Array(K * K);
    const sandy = coarse(K, (i, j) => this.sandAt(x0 + i * S, y0 + j * S)), mossy = coarse(K, (i, j) => this.mossAt(x0 + i * S, y0 + j * S));
    for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) { sand[j * K + i] = sandy(i, j); moss[j * K + i] = mossy(i, j); }
    return { field: ROCK, under: SKY, sand, moss, build: this.slate(cx, cy), plain: true };
  }

  /** ¿Hay aire en la muestra k (o justo debajo) con roca cerca encima y a los dos lados? Bajo un saliente que da al cielo, no */
  private enclosed(F: Float32Array, k: number): boolean {
    for (let d = 0; d < 3 && F[k] <= 0; d++) k += N;
    if (F[k] <= 0) return false;
    const hits = (step: number, n: number) => { for (let q = 1; q <= n; q++) if (F[k + step * q] <= 0) return true; return false; };
    return hits(-N, 5) && hits(-1, 20) && hits(1, 20);
  }


  /** Pizarra de las montañas: su cantidad va en el alfa del material de los edificios, con b = 255 para distinguirla */
  private slate(cx: number, cy: number): Uint8Array | null {
    const K = FIELD_SIZE, m = this.surface.mountains, r = this.surface.relief, has = (x: number) => m.weight(x) > 0 || r.crag(x) >= 0.05;
    let any = false;
    for (let i = 0; i < K && !any; i += 4) any = has(cx * CHUNK_SIZE + i * S);
    if (!any) return null;
    const out = new Uint8Array(K * K * 4), slaty = coarse(K, (i, j) => m.slateAt(cx * CHUNK_SIZE + i * S, cy * CHUNK_SIZE + j * S));
    for (let i = 0; i < K; i++) {
      const x = cx * CHUNK_SIZE + i * S;
      if (!has(x)) continue;
      for (let j = 0; j < K; j++) { const k = (j * K + i) * 4; out[k + 2] = 255; out[k + 3] = Math.round(255 * slaty(i, j)); }
    }
    return out;
  }

  /** Huecos de la pared de las formaciones (de ahí nacen los haces): van en el alfa del material de los edificios, que ahí
   *  nunca hay, con lo demás a 0. En las montañas, b = 160: sigue siendo pizarra */
  private holes(cx: number, cy: number, badCol: Uint8Array, ruinCol: Uint8Array, out: Uint8Array | null, under: Float32Array, wrecks: (WreckShape | null)[]): Uint8Array | null {
    const ruin = ruinCol.includes(1);
    if (!badCol.includes(1) && !ruin) return out;
    const K = FIELD_SIZE, i0 = cx * CHUNK_SIZE / S, j0 = cy * CHUNK_SIZE / S, isHole = this.badlands.holesFor(cx);
    for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) if (isHole(i0 + i, j0 + j)) {
      const k = (j * K + i) * 4;
      out ??= new Uint8Array(K * K * 4);
      out[k + 2] = out[k + 2] ? 160 : 0; out[k + 3] = 255;
    }
    // La zona de una ruina se marca con un rojo bajo (el metal es rojo alto): su pared de fondo es de su piedra. Cuánta, de RUIN_MARK[0] a [1]:
    // toda sobre el suelo, y bajo tierra cada vez menos, hasta quedar en la pared de la cueva
    if (ruin) {
      out ??= new Uint8Array(K * K * 4);
      for (let i = 0; i < K; i++) if (ruinCol[i + PADDING]) for (let j = 0; j < K; j++) {
        const k = j * K + i, u = under[k]; let a = 0;
        if (u < RUIN_FOOT) a = 1 - smooth01(u / RUIN_FOOT);
        if (a > 0 && u > 0) a *= 1 - Math.min(1, u / 20) * (1 - clamp01(this.ruins.form((i0 + i) * S, (j0 + j) * S) / 22));
        out[k * 4] = Math.round(RUIN_MARK[0] + (RUIN_MARK[1] - RUIN_MARK[0]) * a);
        // En una zona arruinada, además: gravilla o cemento (verde bajo) y óxido (azul bajo). Pizarra, no
        const wr = wrecks[i + PADDING];
        if (!wr && out[k * 4 + 3] < 32) out[k * 4 + 2] = out[k * 4 + 3] = 0;       // (sin pizarra, sin su marca: al borde de una zona se leía como una raya de óxido)
        out[k * 4 + 1] = MATTER / 2;                                                  // (verde a medias: ni gravilla, hacia arriba, ni cemento, hacia abajo)
        if (wr) { const x = (i0 + i) * S, y = (j0 + j) * S; if (out[k * 4 + 2] === 255) out[k * 4 + 3] = 0; out[k * 4 + 1] = Math.round(MATTER * (0.5 + 0.5 * wr.gravel(x, y) - 0.5 * wr.mortar(x, y))); out[k * 4 + 2] = Math.round(MATTER * wr.rust(x, y)); }
      }
    }
    return out;
  }
}
