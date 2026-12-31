import { clamp01, mix } from '../util/math';
import { Assets, Container, MeshPlane, Sprite, Texture } from 'pixi.js';
import { World } from '../world/world';
import { Tile, isSolid } from '../world/tiles';
import {
  PROPS, PROP_SLOT, PROP_CHANCE, PROP_CLUMP_CHANCE, SLAB_PROP_CHANCE, PROP_JITTER, PROP_SPAWN_MARGIN, WIND_STRENGTH, WIND_GUST_SPEED,
  CAVE_PROP_CELL, CAVE_PROP_CHANCE, CAVE_PROP_MIN_DEPTH, GRASS_AMOUNT, GRASS_TUFT_SPACING, GRASS_TUFT_COVER, MEADOW_TUFT_COVER, HILL_TUFT_COVER, HILL_TUFT_SLOPE, GRASS_LEAN, BUILDING_GRASS, GRASS_TONES, MOSS_TUFT_COVER, MOSS_TUFT_SHINE, BADLANDS_FORM_BELOW, BIRCH_CHANCE, BIRCH_GAP, BIRCH_LONE,
} from '../config';
import { Roots } from './roots';
import type { Building } from '../world/gen/buildings';
import type { BodyState } from './character/bodyState';
import { Lighting, PointLight } from '../render/lighting';
import { keep, prepare, rotated } from '../render/rotsprite';
import { grassTones, recolor } from '../render/recolor';
import { hash01, gpuHash, gpuNoise } from '../util/random';

// Props (árboles, arbustos, rocas, setas): decoración. Salen siempre en el mismo sitio para una semilla.
//   - Superficie: se divide en tramos de PROP_SLOT píxeles y un hash de (semilla, tramo) decide si hay prop, cuál y
//     dónde. Se eligen y se inclinan según la pendiente.
//   - Cuevas: una rejilla de celdas de CAVE_PROP_CELL; en cada celda el hash elige un punto y el prop se pega a la
//     pared más cercana (suelo, pared o techo), mirando hacia fuera de la roca.
// Se dibujan detrás del personaje; la base queda tapada por el terreno (lo hace el filtro de los sprites).
// Los que mueve el viento son mallas que se deforman por filas: la base queda quieta y la copa se dobla.

interface PropTex { name: string; tex: Texture; ax: number; ay: number }
type PropDef = typeof PROPS[number];
/** Una criatura que puede tocar los props: su centro, su velocidad y las partes de su cuerpo (círculos) */
export interface Toucher { x: number; y: number; vx: number; vy: number; parts: { x: number; y: number; r: number }[] }
/** Un prop puesto en el mundo. bend = cuánto se dobla la copa (píxeles, + = derecha), squash = aplastado (1 = normal) */
interface Item {
  s: Sprite | MeshPlane; def: PropDef; x: number; y: number; h: number; hw: number; flip: number;
  bend: number; vel: number; squash: number; sqVel: number; phase: number;
  base?: Float32Array; baseX: number; baseY: number; angle: number; light?: PointLight;
  still?: boolean;   // en una cueva: sin viento (sí se dobla al pasar)
}

const GRASS_CELL = 72;
/** Pasos de color entre una hierba y la siguiente (verde, seca, badlands) */
const TONES = 3;
const hash = hash01, shash = gpuHash, vnoise = gpuNoise;

/** Punto de apoyo de la imagen: el centro de los píxeles opacos de las últimas filas, menos lo que se entierra */
function baseOf(tex: Texture, sink: number): { ax: number; ay: number } {
  const w = tex.width, h = tex.height;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(tex.source.resource as CanvasImageSource, 0, 0);
  const d = ctx.getImageData(0, 0, w, h).data;
  let bottom = h - 1;
  find: for (; bottom > 0; bottom--) for (let x = 0; x < w; x++) if (d[(bottom * w + x) * 4 + 3] > 0) break find;
  let sx = 0, n = 0;
  for (let y = Math.max(0, bottom - 2); y <= bottom; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 0) { sx += x + 0.5; n++; }
  return { ax: (n ? sx / n : w / 2) / w, ay: (bottom + 1 - sink) / h };
}

/** Elige uno de la lista según su peso (u = 0..1) */
function pickWeighted(list: PropDef[], u: number): PropDef {
  let pick = u * list.reduce((s, d) => s + d.weight, 0);
  return list.find((d) => (pick -= d.weight) < 0) ?? list[list.length - 1];
}

/**
 * Mantiene un mapa de celdas → props: crea las de [a, b] que faltan (spawn devuelve undefined si aún no se puede: se
 * reintenta) y quita las que se salen de [a - keep, b + keep]
 */
function refresh<T>(map: Map<number, T>, keys: Iterable<number>, keep: (k: number) => boolean, spawn: (k: number) => T | undefined, drop: (v: T) => void) {
  for (const k of keys) {
    if (map.has(k)) continue;
    const v = spawn(k);
    if (v !== undefined) map.set(k, v);
  }
  for (const [k, v] of map) if (!keep(k)) { drop(v); map.delete(k); }
}
const range = function* (a: number, b: number) { for (let k = a; k <= b; k++) yield k; };

export class Props {
  /** Una capa por material (ver render/spriteLayers.ts); los que brillan, aparte */
  /** Las raíces: en la capa matte, detrás de lo demás, y las tapa la fachada de las casas */
  readonly hanging = new Container();
  readonly layers = { glow: new Container(), plant: new Container(), matte: new Container(), rock: new Container() };
  private tex = new Map<string, PropTex>();
  private slots = new Map<number, Item[] | null>();
  private cells = new Map<number, Item[] | null>();
  private slabSlots = new Map<number, Item | null>();
  /** Hierba: matas por tramos de GRASS_CELL (null = tramo aún sin generar) */
  private tufts = new Map<number, Item[]>();
  /** Hierba de dentro de los edificios (por edificio: la clave es su x0) */
  private builds = new Map<number, Item[]>();
  private time = 0;
  private roots!: Roots;

  private constructor(private world: World, private seed: number, private lighting: Lighting) {}

  static async create(world: World, seed: number, lighting: Lighting): Promise<Props> {
    const p = new Props(world, seed, lighting);
    const all = await Promise.all(PROPS.map((d) => Assets.load<Texture>(`./assets/props/${d.image ?? d.name}.png`)));
    for (const [i, def] of PROPS.entries()) {
      const tex = all[i];
      tex.source.scaleMode = 'nearest';
      const { ax, ay } = baseOf(tex, def.sink);
      // La hierba, en todos sus colores (el dibujo es uno)
      const looks = def.moss ? [[def.name, recolor(tex, GRASS_TONES.moss)] as const] : def.grass || def.wavy ? Array.from({ length: TONES * 2 + 1 }, (_, k) => [`${def.name}:${k}`, k ? recolor(tex, grassTones(k / TONES)) : tex] as const) : [[def.name, tex] as const];
      for (const [name, tex] of looks) { p.tex.set(name, { name, tex, ax, ay }); keep(tex); prepare(`prop:${name}`, tex, ax, ay); }
    }
    p.roots = await Roots.create(world, seed, p.hanging);
    return p;
  }

  /** Los dibujos de los props que cuentan para la paleta (el abedul y la raíz no: son de los mismos marrones, y la moverían) */
  get textures(): Texture[] { return [...this.tex.values()].filter((t) => !/:\d|moss|birch/.test(t.name) || /^short_grass:[036]$/.test(t.name)).map((t) => t.tex); }

  /** Roca (la losa no: sus props van aparte, en spawnSlab) */
  private solid(x: number, y: number) { return isSolid(this.world.terrainTile(x + 0.5, y + 0.5)); }

  /** Altura del suelo en la columna x cerca de y0 (null si no hay suelo cerca o no está generado) */
  private ground(x: number, y0: number): number | null {
    if (!this.world.isLoaded(x, y0 - 80) || !this.world.isLoaded(x, y0 + 80)) return null;
    let y = y0 - 80;
    if (this.solid(x, y)) return null;                       // tapado por arriba (saliente): no vale
    for (; y < y0 + 80; y++) if (this.solid(x, y)) return y;
    return null;
  }

  /** Pone un prop en (x, y), girado `angle` y reflejado si flip = -1 */
  private place(def: PropDef, x: number, y: number, angle: number, flip: number, phase: number): Item {
    // Hierba: del color de aquí; la que sale suelta es seca aunque haya agua cerca
    const tone = Math.max(def.wavy ? TONES : 0, Math.round((this.world.grassTone(x) + (hash(this.seed * 31 + 5, x) - 0.5) * 0.4) * TONES));
    const t = this.tex.get((def.grass || def.wavy) && !def.moss ? `${def.name}:${Math.min(tone, TONES * 2)}` : def.name)!;
    const rt = rotated(`prop:${t.name}`, t.tex, t.ax, t.ay, angle);
    const N = rt.texture.width;
    const moves = def.sway > 0 || !!def.bend;
    let s: Sprite | MeshPlane, base: Float32Array | undefined;
    if (moves) {
      // Malla con una fila de vértices cada 6 píxeles: el viento desplaza cada fila según su altura
      // (la hierba, una fila cada 2 píxeles: así se curva suave y no a tramos)
      // Filas en píxeles enteros (cada `step`; la última, en el borde): así cada píxel de la malla es un píxel de la
      // imagen y no hay píxeles a caballo entre dos, que según dónde caiga la cámara saldrían de uno u otro (tiembla)
      const step = def.grass || def.wavy ? 2 : 6, rows = Math.ceil(N / step) + 1;
      const m = new MeshPlane({ texture: rt.texture, verticesX: 2, verticesY: rows });
      const gp = m.geometry.positions, gu = m.geometry.uvs;
      for (let r = 0; r < rows; r++) {
        const y = Math.min(r * step, N);
        for (let c = 0; c < 2; c++) { gp[(r * 2 + c) * 2] = c * N; gp[(r * 2 + c) * 2 + 1] = y; gu[(r * 2 + c) * 2] = c; gu[(r * 2 + c) * 2 + 1] = y / N; }
      }
      m.geometry.getBuffer('aUV').update();
      // Apoyo en píxel entero: con fracciones, al mover la cámara cada píxel cae a un lado u otro y la planta tiembla
      m.pivot.set(Math.round(rt.anchorX * N), Math.round(rt.anchorY * N));
      base = new Float32Array(m.geometry.positions);
      s = m;
    } else {
      s = new Sprite(rt.texture);
      // Apoyo en píxel entero (con decimales, la imagen cae entre píxeles y tiembla al mover la cámara)
      s.anchor.set(Math.round(rt.anchorX * N) / N, Math.round(rt.anchorY * N) / N);
    }
    s.scale.x = flip;
    s.position.set(x, y);
    if (def.moss) s.tint = Math.round(MOSS_TUFT_SHINE * 255) * 0x010101;
    const layer = this.layers[def.glow || def.moss ? 'glow' : def.material ?? 'rock'];
    if (def.far) layer.addChildAt(s, 0); else layer.addChild(s);
    const it: Item = {
      s, def, x, y, h: Math.max(4, t.tex.height * t.ay), hw: t.tex.width * 0.3, flip,
      bend: 0, vel: 0, squash: 1, sqVel: 0, phase, base, baseX: moves ? Math.round(rt.anchorX * N) : rt.anchorX * N, baseY: moves ? Math.round(rt.anchorY * N) : rt.anchorY * N, angle,
    };
    if (def.glow) {
      // La luz sale un poco por delante de la seta (hacia fuera de la roca)
      const ux = Math.sin(angle), uy = -Math.cos(angle);
      it.light = this.lighting.addLight({ x: x + ux * 5, y: y + uy * 5, radius: def.glow.radius, color: def.glow.color, intensity: def.glow.intensity, haze: true });
    }
    return it;
  }

  private remove(it: Item) {
    if (it.light) this.lighting.removeLight(it.light);
    it.s.destroy();
  }

  /** Superficie: un prop por tramo (o ninguno) */
  private spawnSurface(slot: number): Item[] | null | undefined {
    const r = (k: number) => hash(this.seed * 7919 + k, slot);
    if (r(1) > PROP_CHANCE && r(6) > BIRCH_CHANCE) return null;
    const x = Math.round((slot + 0.5 + (r(2) - 0.5) * PROP_JITTER) * PROP_SLOT);
    if (!this.world.knows(x)) return undefined;
    if (this.world.buildingAt(x, 24)) return null;                     // donde hay un edificio, no
    // Todo lo que se mira alrededor (el suelo puede estar a 80 px de aquí, y las matas de al lado a otros 80) tiene que estar generado; si no, se reintenta
    const sy = this.world.surfaceHeight(x);
    for (const ox of [-48, 48]) for (const oy of [-166, 0, 166]) if (!this.world.isLoaded(x + ox, sy + oy)) return undefined;
    const g = this.ground(x, sy);
    if (g === null) return null;
    const gl = this.ground(x - 5, g), gr = this.ground(x + 5, g);
    if (gl === null || gr === null) return null;
    const slope = (gr - gl) / 10;
    // Elige entre los que aguantan esta pendiente, según su peso
    const grassy = this.grassy(x, g + 1);
    const room = grassy ? this.birchRoom(slot) : false;
    if (room === undefined) return undefined;
    const birch = room ? this.birch(x, g, slope, r) : null;
    if (birch) return [birch];
    if (r(1) > PROP_CHANCE) return null;
    const ok = PROPS.filter((d) => !d.cave && !d.grass && !d.hill && Math.abs(slope) <= d.maxSlope && !(d.wavy && grassy));   // (hierba seca, no sobre hierba)
    if (!ok.length) return null;
    const def = pickWeighted(ok, r(3));
    if (!def.bend && this.world.houseAt(x)) return null;                // delante de una casa, solo matojos
    const flip = r(4) < 0.5 ? -1 : 1;
    // Se inclina con el suelo (las rocas del todo, los árboles poco: crecen hacia arriba)
    return [this.place(def, x, g, Math.atan(slope) * def.tilt * flip, flip, r(5) * 6.283), ...this.clump(def, x, g, (k) => r(40 + k))];
  }

  /**
   * Si en este tramo toca abedul y tiene sitio. Cada uno tiene un número al azar: el que tiene al lado otro con el número más alto (y que se
   * queda) no sale. Así da igual por qué lado se llegue. undefined = aún no se sabe
   */
  private birchRoom(slot: number): boolean | undefined {
    const hit = this.birches.get(slot);
    if (hit !== undefined) return hit;
    const h = (s: number, k: number) => hash(this.seed * 7919 + k, s), at = (s: number) => Math.round((s + 0.5 + (h(s, 2) - 0.5) * PROP_JITTER) * PROP_SLOT);
    const wide = (s: number) => mix(BIRCH_GAP[0], BIRCH_GAP[1], h(s, 11)), x = at(slot);
    if (!this.world.knows(x)) return undefined;
    let ok = h(slot, 6) <= (vnoise(x * 0.004 + 71.3, 5.9) > 0.45 ? BIRCH_CHANCE : BIRCH_LONE) && this.world.grassTone(x) >= 1.6 && this.birchSoil(x);
    for (let d = 1, n = Math.ceil(2 * BIRCH_GAP[1] / PROP_SLOT) + 1; d <= n && ok; d++) for (const s of [slot - d, slot + d]) {
      if (!ok || h(s, 10) <= h(slot, 10) || Math.abs(at(s) - x) >= wide(s) + wide(slot)) continue;
      const other = this.birchRoom(s);
      if (other === undefined) return undefined;
      if (other) ok = false;
    }
    this.birches.set(slot, ok);
    return ok;
  }
  private birches = new Map<number, boolean>();
  /** Si el suelo le vale, sin esperar a que esté generado: hierba, ni muy empinado ni al borde de un cortado */
  private birchSoil(x: number): boolean {
    const w = this.world, y = w.surfaceHeight(x);
    return Math.abs(w.surfaceHeight(x + 5) - w.surfaceHeight(x - 5)) <= 10 && Math.max(w.surfaceHeight(x - 14), w.surfaceHeight(x + 14)) - y <= 14 && this.grassy(x, y + 1);
  }

  /** Un abedul en la hierba naranja: a corros, y alguno suelto. Derecho aunque haya cuesta, y más hundido cuanta más: que no asome la raíz del lado de abajo */
  private birch(x: number, g: number, slope: number, r: (k: number) => number): Item | null {
    const kinds = PROPS.filter((d) => d.hill), def = kinds[Math.floor(r(9) * kinds.length)], steep = Math.abs(slope);
    if (steep > def.maxSlope || this.world.houseAt(x, 40)) return null;
    for (const o of [-14, 14]) { const s = this.ground(x + o, g); if (s === null || s - g > 14) return null; }                // (ni al borde de un cortado: se le verían las raíces en el aire)
    for (let h = 12; h <= 160; h += 12) for (const o of [-8, 8]) if (this.solid(x + o, g - h - steep * 10)) return null;     // (que no se meta en un saliente)
    return this.place(def, x, g + Math.round(steep * 9 + r(7) * 3), 0, r(4) < 0.5 ? -1 : 1, r(5) * 6.283);
  }

  /**
   * Mata: con PROP_CLUMP_CHANCE, hasta def.clump más del mismo prop a los lados de (x, g), cada uno apoyado en su suelo
   * (si el suelo ahí sigue a la misma altura más o menos, y no es hierba para los que no van sobre hierba)
   */
  private clump(def: PropDef, x: number, g: number, r: (k: number) => number): Item[] {
    if (!def.clump || r(0) > PROP_CLUMP_CHANCE) return [];
    const out: Item[] = [];
    const n = 1 + Math.floor(r(1) * def.clump);
    let left = x, right = x;
    for (let i = 0; i < n; i++) {
      const side = r(2 + i * 4) < 0.5 ? -1 : 1;
      const gx = side < 0 ? (left -= 3 + Math.round(r(3 + i * 4) * 5)) : (right += 3 + Math.round(r(3 + i * 4) * 5));
      const gg = this.ground(gx, g);
      if (gg === null || Math.abs(gg - g) > 6) continue;
      const gl = this.ground(gx - 3, gg), gr = this.ground(gx + 3, gg);
      if (gl === null || gr === null) continue;
      const slope = (gr - gl) / 6;
      if (Math.abs(slope) > def.maxSlope || (def.wavy && this.grassy(gx, gg + 1))) continue;
      const flip = r(4 + i * 4) < 0.5 ? -1 : 1;
      out.push(this.place(def, gx, gg, Math.atan(slope) * def.tilt * flip, flip, r(5 + i * 4) * 6.283));
    }
    return out;
  }

  /** Losas de losa de los badlands: como mucho un prop pequeño por tramo, de pie sobre la cara de arriba de una losa */
  private spawnSlab(slot: number): Item | null | undefined {
    const r = (k: number) => hash(this.seed * 5309 + k, slot);
    if (r(1) > SLAB_PROP_CHANCE) return null;
    const x = Math.round((slot + 0.5 + (r(2) - 0.5) * PROP_JITTER) * PROP_SLOT);
    if (!this.world.knows(x)) return undefined;
    const sy = this.world.surfaceHeight(x);
    if (!this.world.isLoaded(x, sy - 420) || !this.world.isLoaded(x, sy)) return undefined;
    // Caras de arriba de losa en esta columna (losa con aire encima)
    const top = (px: number, from: number, to: number) => {
      for (let y = from; y <= to; y++) if (this.world.getTile(px + 0.5, y + 0.5) === Tile.Slab && this.world.getTile(px + 0.5, y - 0.5) === Tile.Air) return y;
      return null;
    };
    const tops: number[] = [];
    for (let y = sy - 420; y < sy - 40;) { const t = top(x, y, sy - 40); if (t === null) break; tops.push(t); y = t + 12; }
    if (!tops.length) return null;
    const g = tops[Math.floor(r(3) * tops.length)];
    // Apoyado del todo: losa a los dos lados y poca pendiente
    const gl = top(x - 4, g - 6, g + 6), gr = top(x + 4, g - 6, g + 6);
    if (gl === null || gr === null) return null;
    const slope = (gr - gl) / 8;
    const ok = PROPS.filter((d) => d.small && Math.abs(slope) <= d.maxSlope);
    if (!ok.length) return null;
    const def = pickWeighted(ok, r(4));
    const flip = r(5) < 0.5 ? -1 : 1;
    // Sin hundirse: la losa no tapa los sprites, así que se apoya justo encima
    return this.place(def, x, g - def.sink, Math.atan(slope) * def.tilt * flip, flip, r(6) * 6.283);
  }

  /** ¿Pinta el shader hierba en este punto del borde de la superficie? (misma cuenta que el terreno) */
  private grassy(x: number, y: number): boolean {
    if (this.world.sandAt(x, y) > 0.5) return false;
    const qx = Math.floor(x) + 0.5, qy = Math.floor(y) + 0.5;
    const patchy = vnoise(qx * 0.012 + 41, qy * 0.012 + 41) * 0.7 + vnoise(qx * 0.05 + 3, qy * 0.05 + 3) * 0.3
      + (shash(Math.floor(x) + 11, Math.floor(y) + 5) - 0.5) * 0.12;
    const s = this.world.grassAt(x), t = Math.max(0, Math.min(1, (s - 0.35) / 0.3)), sw = t * t * (3 - 2 * t);
    return patchy > 1 - (GRASS_AMOUNT + (1.2 - GRASS_AMOUNT) * sw);
  }

  /** Hierba de un tramo: una mata cada GRASS_TUFT_SPACING píxeles donde el suelo tiene hierba (fuera del agua) */
  private spawnTufts(cell: number): Item[] | undefined {
    const def = PROPS.find((d) => d.grass);
    if (!def) return [];
    if (!this.world.knows(cell * GRASS_CELL)) return undefined;
    const out: Item[] = [];
    // (la segunda vuelta, entre mata y mata, solo donde es naranja y en cuesta: ahí hay más suelo por cada píxel de ancho)
    const n = Math.ceil(GRASS_CELL / GRASS_TUFT_SPACING);
    for (let q = 0; q < n * 2; q++) {
      const k = q % n, extra = q >= n, r = (j: number) => hash(this.seed * 4111 + j + (extra ? 50 : 0), cell * 64 + k);
      const x = Math.round(cell * GRASS_CELL + (k + (extra ? 1 : 0.5) + (r(1) - 0.5) * 0.8) * GRASS_TUFT_SPACING);
      const tone = this.world.grassTone(x), hill = clamp01(tone - 1);  // (1 = la naranja de las montañas)
      if (extra && !hill) continue;
      const sy = this.world.surfaceHeight(x);
      if (!this.world.isLoaded(x, sy - 80) || !this.world.isLoaded(x, sy + 80)) { for (const it of out) this.remove(it); return undefined; }
      if (this.world.poolDipAt(x) > 0.5 || this.world.buildingAt(x, 8)) continue;   // dentro del agua o de un edificio no
      // A matojos: un ruido suave decide dónde hay grupo y dónde claro (el borde, algo deshilachado)
      const lush = vnoise(x * 0.045 + 7.3, 19.1) + (r(4) - 0.5) * 0.15 - (1 - mix(mix(MEADOW_TUFT_COVER, GRASS_TUFT_COVER, clamp01(tone)), HILL_TUFT_COVER, hill));
      if (lush < 0 || r(7) < mix(0.2, 0.08, hill)) continue;                             // (y algún hueco suelto, para que no sea un seto)
      const g = this.ground(x, sy);
      if (g === null || Math.abs(g - sy) > mix(6, 16, hill) || !this.grassy(x, g + 1)) continue;
      const gl = this.ground(x - 3, g), gr = this.ground(x + 3, g);
      if (gl === null || gr === null) continue;
      const slope = (gr - gl) / 6, steep = Math.abs(slope);
      if (steep > mix(def.maxSlope, HILL_TUFT_SLOPE, hill) || extra && r(8) > Math.hypot(1, steep) - 1) continue;
      const flip = r(2) < 0.5 ? -1 : 1;
      // Unas enteras y otras hundidas hasta 5 píxeles, mezcladas, y cada una inclinada a su manera
      const lean = (r(6) - 0.5) * 2 * GRASS_LEAN, sunk = Math.max(Math.floor(r(5) * 6), Math.round(Math.abs(lean) * 7), Math.round(Math.max(0, steep - 0.8) * 4));   // (la inclinada, al menos un poco: si no, se le vería el cielo por debajo)
      out.push(this.place(def, x, g + sunk, (Math.atan(slope) * def.tilt + lean) * flip, flip, r(3) * 6.283));
    }
    return out;
  }

  /** Dentro de un edificio: hierba a matas por los suelos (y algún matojo seco) */
  private spawnBuilding(b: Building): Item[] | undefined {
    const grass = PROPS.find((d) => d.grass), small = PROPS.filter((d) => d.small);
    if (!grass) return [];
    const out: Item[] = [];
    let n = 0;
    for (const fl of b.floors) {
      for (let x = Math.round(fl.x0); x <= fl.x1; x += GRASS_TUFT_SPACING) {
        const r = (j: number) => hash(this.seed * 6007 + j, Math.round(b.x0) * 977 + n);
        n++;
        if (!this.world.isLoaded(x, fl.y - 80) || !this.world.isLoaded(x, fl.y + 80)) { for (const it of out) this.remove(it); return undefined; }
        if (vnoise(x * 0.04 + 3.1, fl.y * 0.03 + 7.7) + (r(1) - 0.5) * 0.2 < 1 - BUILDING_GRASS) continue;
        const g = this.ground(x, fl.y);
        if (g === null || Math.abs(g - fl.y) > 2) continue;
        const flip = r(2) < 0.5 ? -1 : 1;
        const def = r(4) < 0.12 && small.length ? pickWeighted(small, r(5)) : grass;
        const it = this.place(def, x, g + (def === grass ? Math.floor(r(3) * 6) : 0), 0, flip, r(6) * 6.283);
        it.still = true;
        out.push(it);
      }
    }
    return out;
  }

  /** Matas del musgo de una celda: por todo su borde (suelo, paredes y techo), a grupos. undefined = aún no está generado */
  private spawnMoss(cx: number, cy: number): Item[] | undefined {
    const C = CAVE_PROP_CELL, x0 = cx * C, y0 = cy * C, def = PROPS.find((d) => d.moss)!;
    for (const ox of [-8, C + 8]) for (const oy of [-8, C + 8]) if (!this.world.isLoaded(x0 + ox, y0 + oy)) return undefined;
    const out: Item[] = [], S = 5;
    if (![0, C / 2, C].some((a) => [0, C / 2, C].some((b) => this.world.mossAt(x0 + a, y0 + b) > 0.5))) return out;
    for (let j = 0; j < C; j += S) for (let i = 0; i < C; i += S) {
      const ax = x0 + i, ay = y0 + j, rock = this.solid(ax, ay);
      // ¿Pasa el borde entre este punto y el de al lado o el de debajo?
      const [dx, dy] = this.solid(ax, ay + S) !== rock ? [0, 1] : this.solid(ax + S, ay) !== rock ? [1, 0] : [0, 0];
      if (!dx && !dy) continue;
      const r = (k: number) => hash(this.seed * 8317 + k, ax * 7919 + ay);
      if (r(1) < 0.2 || vnoise(ax * 0.05 + 11.7, ay * 0.05 + 4.1) + (r(2) - 0.5) * 0.2 < 1 - MOSS_TUFT_COVER) continue;
      let k = 1;
      while (this.solid(ax + dx * k, ay + dy * k) === rock) k++;
      if (rock) k--;                                                      // (el primer píxel de roca)
      const x = ax + dx * k, y = ay + dy * k;
      if (this.world.mossAt(x, y) < 0.62 || y < this.world.surfaceHeight(x) + Math.max(CAVE_PROP_MIN_DEPTH, BADLANDS_FORM_BELOW) || this.world.sandAt(x, y) > 0.45) continue;
      if (out.some((o) => Math.hypot(o.x - x, o.y - y) < S)) continue;
      // Hacia dónde mira la roca
      let nx = 0, ny = 0;
      for (let oy = -4; oy <= 4; oy++) for (let ox = -4; ox <= 4; ox++) if (!this.solid(x + ox, y + oy)) { nx += ox; ny += oy; }
      const l = Math.hypot(nx, ny);
      if (l < 1) continue;
      nx /= l; ny /= l;
      const flip = r(3) < 0.5 ? -1 : 1, sunk = Math.floor(r(4) * 6), lean = (r(5) - 0.5) * 2 * GRASS_LEAN;
      const it = this.place(def, Math.round(x - nx * sunk), Math.round(y - ny * sunk), (Math.atan2(nx, -ny) + lean) * flip, flip, r(6) * 6.283);
      it.still = true;
      out.push(it);
    }
    return out;
  }

  private hasCaveProp(cx: number, cy: number) { return hash(this.seed * 6271 + 1, cx * 92821 + cy) <= CAVE_PROP_CHANCE; }
  /** ¿Está cargado todo lo que mira el prop de una celda? */
  private roomLoaded(cx: number, cy: number) {
    const x0 = cx * CAVE_PROP_CELL, y0 = cy * CAVE_PROP_CELL, far = 48 + CAVE_PROP_CELL, W = this.world;
    return W.isLoaded(x0 - 48, y0 - 48) && W.isLoaded(x0 + far, y0 - 48) && W.isLoaded(x0 - 48, y0 + far) && W.isLoaded(x0 + far, y0 + far);
  }

  /** Cuevas: un prop por celda (o ninguno), pegado a la pared más cercana, en cualquier dirección */
  private spawnCave(cx: number, cy: number): Item[] | null | undefined {
    const key = cx * 92821 + cy;
    const r = (k: number) => hash(this.seed * 6271 + k, key);
    if (!this.hasCaveProp(cx, cy)) return null;
    const x0 = cx * CAVE_PROP_CELL, y0 = cy * CAVE_PROP_CELL;
    // Todo lo de alrededor tiene que estar generado (lo no generado cuenta como roca y haría de pared falsa)
    if (!this.roomLoaded(cx, cy)) return undefined;
    // Un punto de aire de la celda, en el bioma de musgo (se prueban varios: en cuevas estrechas casi todo es roca)
    let px = 0, py = 0, found = false;
    for (let k = 0; k < 8 && !found; k++) {
      px = Math.floor(x0 + r(10 + k) * CAVE_PROP_CELL); py = Math.floor(y0 + r(20 + k) * CAVE_PROP_CELL);
      found = py >= this.world.surfaceHeight(px) + CAVE_PROP_MIN_DEPTH && !this.solid(px, py);
    }
    if (!found) return null;
    // La pared más cercana, mirando en 16 direcciones
    let best = Infinity, hx = 0, hy = 0;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
      for (let d = 1; d < Math.min(best, 40); d++) {
        const x = Math.round(px + dx * d), y = Math.round(py + dy * d);
        if (this.solid(x, y)) { best = d; hx = x; hy = y; break; }
      }
    }
    if (best === Infinity) return null;
    // Hacia dónde mira la pared: hacia el aire de alrededor del punto de choque
    let nx = 0, ny = 0;
    for (let oy = -4; oy <= 4; oy++) for (let ox = -4; ox <= 4; ox++) {
      if (!this.solid(hx + ox, hy + oy)) { nx += ox; ny += oy; }
    }
    const nl = Math.hypot(nx, ny);
    if (nl < 1e-3) return null;
    nx /= nl; ny /= nl;
    // Se apoya en el borde: desde el punto de choque, avanza hacia el aire hasta salir de la roca
    let bx = hx, by = hy;
    for (let k = 0; k < 6 && this.solid(Math.round(bx), Math.round(by)); k++) { bx += nx; by += ny; }
    // Las de cueva, bien dentro del bioma de musgo (así siempre tienen musgo alrededor); las de suelo, en cualquier
    // cueva pero solo en el suelo (de pie, no en paredes ni techos)
    const moss = this.world.mossAt(bx, by) >= 0.65 && this.world.mossAt(px, py) >= 0.5;
    const ok = PROPS.filter((d) => moss ? d.cave : d.floor && ny < -0.75);   // (en el musgo, setas como siempre)
    if (!ok.length) return null;
    const def = pickWeighted(ok, r(4));
    const flip = r(5) < 0.5 ? -1 : 1;
    // Girada para que su "arriba" apunte hacia fuera de la roca (en el techo, boca abajo)
    const angle = Math.atan2(nx, -ny) * flip;
    const it = this.place(def, Math.round(bx), Math.round(by), angle, flip, r(6) * 6.283);
    it.still = true;
    // En el suelo, la hierba seca también sale en matas
    const more = ny < -0.75 ? this.clump(def, Math.round(bx), Math.round(by), (k) => r(40 + k)) : [];
    for (const m of more) m.still = true;
    return [it, ...more];
  }

  /** Crea los props que entran en la vista (más un margen) y quita los que se han quedado lejos */
  update(viewX: number, viewY: number, viewW: number, viewH: number) {
    const m = PROP_SPAWN_MARGIN;
    const drop = (it: Item | null) => { if (it) this.remove(it); };
    const dropAll = (l: Item[] | null) => { if (l) for (const it of l) this.remove(it); };
    this.roots.update(viewX, viewY, viewW, viewH, m);
    // Superficie y losas: por tramos
    const a = Math.floor((viewX - m) / PROP_SLOT), b = Math.ceil((viewX + viewW + m) / PROP_SLOT), keep = m * 2 / PROP_SLOT;
    const inSlots = (k: number) => k >= a - keep && k <= b + keep;
    refresh(this.slots, range(a, b), inSlots, (k) => this.spawnSurface(k), dropAll);
    refresh(this.slabSlots, range(a, b), inSlots, (k) => this.spawnSlab(k), drop);
    // Hierba
    const ga = Math.floor((viewX - m) / GRASS_CELL), gb = Math.ceil((viewX + viewW + m) / GRASS_CELL), kg = m * 2 / GRASS_CELL;
    refresh(this.tufts, range(ga, gb), (c) => c >= ga - kg && c <= gb + kg, (c) => this.spawnTufts(c), (t) => { for (const it of t) this.remove(it); });
    // Edificios
    const near = new Map<number, Building>();
    for (const bd of this.world.buildingsNear(viewX - m, viewX + viewW + m)) near.set(Math.round(bd.x0), bd);
    const kept = new Set(this.world.buildingsNear(viewX - m * 3, viewX + viewW + m * 3).map((bd) => Math.round(bd.x0)));
    refresh(this.builds, near.keys(), (k) => kept.has(k), (k) => this.spawnBuilding(near.get(k)!), (t) => { for (const it of t) this.remove(it); });
    // Cuevas: rejilla 2D. Si la celda está a la vista se espera a que salga de ella: así las setas (y su luz) nunca
    // aparecen delante del jugador cuando la cueva termina de cargar
    const C = CAVE_PROP_CELL, kc = m * 2 / C;
    const x0 = Math.floor((viewX - m) / C), x1 = Math.ceil((viewX + viewW + m) / C);
    const y0 = Math.floor((viewY - m) / C), y1 = Math.ceil((viewY + viewH + m) / C);
    const cellKeys = function* () {
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        if ((cx + 1) * C > viewX - 40 && cx * C < viewX + viewW + 40 && (cy + 1) * C > viewY - 40 && cy * C < viewY + viewH + 40) continue;
        yield cx * 92821 + cy;
      }
    };
    refresh(this.cells, cellKeys(), (key) => {
      const cx = Math.round(key / 92821), cy = key - cx * 92821;
      return cx >= x0 - kc && cx <= x1 + kc && cy >= y0 - kc && cy <= y1 + kc;
    }, (key) => { const cx = Math.round(key / 92821), cy = key - cx * 92821;
      // (primero lo barato: si al prop le falta terreno, el musgo se creaba y se tiraba en cada fotograma)
      if (this.hasCaveProp(cx, cy) && !this.roomLoaded(cx, cy)) return undefined;
      const moss = this.spawnMoss(cx, cy);
      if (!moss) return undefined;
      const props = this.spawnCave(cx, cy);
      return moss.length ? [...moss, ...props ?? []] : props ?? null;
    }, dropAll);
  }

  /** Lo opaco que es lo que crece en la superficie de x0 a x1 (delante de una casa se va con la fachada) */
  fade(x0: number, x1: number, alpha: number) {
    for (const l of [...this.slots.values(), ...this.tufts.values()]) if (l) for (const it of l) if (it.x > x0 && it.x < x1) it.s.alpha = alpha;
  }

  /** Lo que nace de x0 a x1 dentro de algo macizo (un nido) no se ve; lo de encima o al lado, sí. off = ya no está */
  bury(x0: number, x1: number, inside: (x: number, y: number) => boolean, off = false) {
    const one = (it: Item) => { if (it.x > x0 && it.x < x1) it.s.alpha = !off && [5, 11, 18, it.h * 0.5].some((h) => inside(it.x, it.y - h)) ? 0 : 1; };
    for (const l of [...this.slots.values(), ...this.tufts.values()]) l?.forEach(one);
    for (const it of this.slabSlots.values()) if (it) one(it);
  }

  /** ¿Bajo el agua de verdad? (los charcos cercanos, los mismos que usa el terreno: orilla a orilla, nivel y fondo) */
  private underWater(x: number, y: number): boolean {
    const u = this.world.shared.uniforms, P = u.uMudPools as Float32Array;
    for (let i = 0; i < (u.uMudCount as number) * 4; i += 4) {
      if (x > P[i] - 1 && x < P[i + 1] + 1 && y > P[i + 2] + 1 && y < P[i + 3] + 8) return true;
    }
    return false;
  }

  /**
   * Una criatura sobre un prop: cuánto lo pisa (0..1) y cuánto lo dobla (px). Se mide en los ejes del prop: "arriba" es hacia
   * donde crece (en el techo, hacia abajo) y "de lado", hacia donde se dobla. Si es mucho más alto que ella, apenas se inmuta
   */
  private touch(it: Item, o: Toucher): { near: number; bend: number } | null {
    const ux = Math.sin(it.angle) * it.flip, uy = -Math.cos(it.angle);
    const side = Math.abs(it.angle) > Math.PI / 2 ? -1 : 1, sx = -uy * side, sy = ux * side;
    let near = 0, size = 0;
    for (const q of o.parts) {
      const along = (q.x - it.x) * sx + (q.y - it.y) * sy, up = (q.x - it.x) * ux + (q.y - it.y) * uy;
      if (up < -q.r || up > it.h + q.r) continue;
      near = Math.max(near, 1 - Math.abs(along) / (it.hw + q.r)); size = Math.max(size, q.r * 3);
    }
    if (near <= 0) return null;
    // Igual que con el personaje: hacia donde va, y apartándose de ella (poco a poco: pasa despacio)
    const amp = Math.min(it.h * 0.35, 4 + it.h * 0.05) * Math.min(1, size / it.h);
    const push = Math.max(-1, Math.min(1, (o.vx * sx + o.vy * sy) / 90));
    const away = Math.max(-1, Math.min(1, -((o.x - it.x) * sx + (o.y - it.y) * sy) / 6));
    return { near, bend: push * amp * Math.min(1, near * 2) + away * amp * 0.35 * near };
  }

  /**
   * Viento y contacto con el personaje. Los árboles se mecen despacio y solo la copa (cuanto más arriba, más); los
   * arbustos se doblan desde la base. Al pisar un hierbajo o arbusto se dobla hacia donde vas y se aplasta un poco,
   * y al salir vuelve con un pequeño rebote. Con las criaturas pasa lo mismo, también en paredes y techos.
   */
  animate(dt: number, p: BodyState, others: readonly Toucher[] = []) {
    dt = Math.min(dt, 1 / 30);
    this.time += dt;
    this.roots.animate(dt, p, others);
    const t = this.time;
    const all: (Item | null)[] = [...this.slabSlots.values()];
    for (const l of [...this.slots.values(), ...this.cells.values()]) if (l) all.push(...l);
    for (const tl of this.tufts.values()) for (const it of tl) all.push(it);
    for (const it of all) {
      if (!it || !it.base) continue;
      const bendy = !!it.def.bend, grass = !!(it.def.grass || it.def.wavy);
      if (grass) { it.s.visible = !this.underWater(it.x, it.y); if (!it.s.visible) continue; }
      // Viento: rachas lentas que recorren el mapa; los arbustos tienen además un balanceo propio algo más vivo
      const gust = 0.5 + 0.5 * Math.sin(t * WIND_GUST_SPEED * 6.283 - it.x * 0.004);
      const sway = bendy
        ? 0.55 + 0.45 * (0.7 * Math.sin(t * 1.3 + it.phase) + 0.3 * Math.sin(t * 2.1 + it.phase * 1.7))
        : 0.7 + 0.3 * Math.sin(t * 0.7 + it.phase);
      let goal = it.def.sway * WIND_STRENGTH * gust * sway;
      if (grass) {
        // Hierba (como un prado de Zelda): olas de viento que recorren la pradera de lado a lado, unas largas y lentas
        // y otras cortas y rápidas encima, y cada mata con su temblor propio. Todo suave: senos que viajan por x.
        // Una ola ancha y lenta que barre la pradera (la que se ve), otra más corta encima y un temblor leve por mata
        const wave = 0.7 * Math.sin(it.x * 0.012 - t * 1.25) + 0.22 * Math.sin(it.x * 0.031 - t * 2.1 + 1.3)
          + 0.08 * Math.sin(t * 3.3 + it.phase);
        goal = it.def.sway * WIND_STRENGTH * (0.5 + 0.7 * gust) * (0.6 + 0.75 * wave);
      }
      if (it.still) goal = 0;
      let sqGoal = 1;
      // Contacto: el personaje pasa por encima (cerca de la base, en el suelo o casi)
      if (bendy) {
        // (la caja del personaje: 7 px a cada lado de los pies y unos 60 hacia arriba)
        const dx = p.x - it.x;
        if (Math.abs(dx) < it.hw + 7 && it.y > p.y - 62 && it.y < p.y + 6) {
          const near = 1 - Math.abs(dx) / (it.hw + 5);
          const push = Math.max(-1, Math.min(1, p.vx / 90));
          // Hacia donde va, y apartándose. Los grandes casi no se inmutan: el empujón es como mucho de unos píxeles
          const amp = Math.min(it.h * 0.35, 4 + it.h * 0.05);
          goal += push * amp * Math.min(1, near * 2) + (dx < 0 ? 1 : -1) * amp * 0.35 * near;
          sqGoal = 1 - near * (it.h < 40 ? 0.3 : 0.04);       // los pequeños (setas, hierbajos) se aplastan; los grandes apenas
        }
        for (const o of others) {
          const range = it.h + it.hw + 40;
          if (Math.abs(o.x - it.x) > range || Math.abs(o.y - it.y) > range) continue;
          const c = this.touch(it, o);
          if (!c) continue;
          goal += c.bend;
          sqGoal = Math.min(sqGoal, 1 - c.near * (it.h < 40 ? 0.3 : 0.04));
        }
      }
      // Árboles: muelle sin rebote (suave). Arbustos: algo flojo, vuelven con un pequeño rebote
      // (la hierba: muelle blando y algo amortiguado, sigue a las olas sin tirones)
      const k = grass ? 70 : bendy ? 160 : 10, c = grass ? 7 : bendy ? 9 : 6.3;
      it.vel += (k * (goal - it.bend) - c * it.vel) * dt;
      it.bend += it.vel * dt;
      it.sqVel += (220 * (sqGoal - it.squash) - 16 * it.sqVel) * dt;
      it.squash += it.sqVel * dt;
      // Deforma la malla: cada vértice se desplaza según su altura sobre la base, medida en la dirección del prop
      // (en una seta del techo, "arriba" es hacia abajo). La imagen está girada `angle` dentro de la malla.
      const crown = it.def.crown ?? 0, curve = crown > 0 ? 2 : 1.2;
      const mesh = it.s as MeshPlane, pos = mesh.geometry.positions, b = it.base;
      const ux = Math.sin(it.angle), uy = -Math.cos(it.angle);          // "arriba" del prop, dentro de la malla
      const tx = -uy, ty = ux;                                          // su "derecha"
      const shift = it.bend * it.flip * (Math.abs(it.angle) > Math.PI / 2 ? -1 : 1);   // la malla está reflejada si flip = -1
      for (let i = 0; i < pos.length; i += 2) {
        const up = ((b[i] - it.baseX) * ux + (b[i + 1] - it.baseY) * uy) / it.h;   // 0 en la base, 1 en lo alto
        const w = Math.pow(Math.max(0, (up - crown) / (1 - crown)), curve);
        const drop = Math.abs(it.bend) * w * w * 0.12;                 // al doblarse, la copa baja un poco (arco)
        pos[i] = b[i] + tx * shift * w - ux * drop;
        pos[i + 1] = b[i + 1] + ty * shift * w - uy * drop;
        // (se redondea al final, tras el aplastado)
      }
      // Aplastado: hacia la base, en la dirección del prop (en las del suelo, scale.y; en las giradas, la malla)
      // (siempre en la malla, no con scale.y: así también se redondea a píxel)
      if (Math.abs(it.squash - 1) > 0.002) for (let i = 0; i < pos.length; i += 2) {
        const ox = pos[i] - it.baseX, oy = pos[i + 1] - it.baseY, along = ox * ux + oy * uy;
        pos[i] -= ux * along * (1 - it.squash); pos[i + 1] -= uy * along * (1 - it.squash);
      }
      // Vértices en píxel entero (pixel snapping): las filas saltan de píxel en píxel, sin temblar al mover la cámara
      // (+0.01: un sesgo fijo para que ningún píxel caiga justo en la frontera entre dos píxeles de la imagen)
      for (let i = 0; i < pos.length; i++) pos[i] = Math.round(pos[i]) + 0.01;
      mesh.geometry.getBuffer('aPosition').update();
    }
  }
}
