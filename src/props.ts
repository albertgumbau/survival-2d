import { Assets, Container, MeshPlane, Sprite, Texture } from 'pixi.js';
import { World } from './world/world';
import { Tile } from './world/tiles';
import {
  PROPS, PROP_SLOT, PROP_CHANCE, PUMICE_PROP_CHANCE, PROP_JITTER, PROP_SPAWN_MARGIN, WIND_STRENGTH, WIND_GUST_SPEED,
  CAVE_PROP_CELL, CAVE_PROP_CHANCE, CAVE_PROP_MIN_DEPTH, GRASS_AMOUNT, GRASS_TUFT_SPACING, GRASS_TUFT_COVER,
} from './config';
import { BodyState } from './character';
import { Lighting, PointLight } from './lighting';
import { rotated } from './rotsprite';

// Props (árboles, arbustos, rocas, setas): decoración. Salen siempre en el mismo sitio para una semilla.
//   - Superficie: se divide en tramos de PROP_SLOT píxeles y un hash de (semilla, tramo) decide si hay prop, cuál y
//     dónde. Se eligen y se inclinan según la pendiente.
//   - Cuevas: una rejilla de celdas de CAVE_PROP_CELL; en cada celda el hash elige un punto y el prop se pega a la
//     pared más cercana (suelo, pared o techo), mirando hacia fuera de la roca.
// Se dibujan detrás del personaje; la base queda tapada por el terreno (lo hace el filtro de los sprites).
// Los que mueve el viento son mallas que se deforman por filas: la base queda quieta y la copa se dobla.

interface PropTex { name: string; tex: Texture; ax: number; ay: number }
type PropDef = typeof PROPS[number];
/** Un prop puesto en el mundo. bend = cuánto se dobla la copa (píxeles, + = derecha), squash = aplastado (1 = normal) */
interface Item {
  s: Sprite | MeshPlane; def: PropDef; x: number; y: number; h: number; hw: number; flip: number;
  bend: number; vel: number; squash: number; sqVel: number; phase: number;
  base?: Float32Array; baseX: number; baseY: number; angle: number; light?: PointLight;
  still?: boolean;   // en una cueva: sin viento (sí se dobla al pasar)
}

/** Hash entero de dos números (siempre igual para los mismos números) → 0..1 */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

// El mismo ruido que el shader del terreno (hash y vnoise), para saber dónde pinta hierba
function shash(x: number, y: number): number {
  const ux = Math.imul(x | 0, 1597334673) >>> 0, uy = Math.imul(y | 0, 3812015801 | 0) >>> 0;
  let n = Math.imul((ux ^ uy) >>> 0, 1597334673) >>> 0;
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967295;
}
function vnoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = shash(ix, iy), b = shash(ix + 1, iy), c = shash(ix, iy + 1), d = shash(ix + 1, iy + 1);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}
const GRASS_CELL = 72;

/** Punto de apoyo de la imagen: el centro de los píxeles opacos de las últimas filas, menos lo que se entierra */
function baseOf(tex: Texture, sink: number): { ax: number; ay: number } {
  const w = tex.width, h = tex.height;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d')!;
  ctx.drawImage(tex.source.resource as CanvasImageSource, 0, 0);
  const d = ctx.getImageData(0, 0, w, h).data;
  let bottom = h - 1;
  find: for (; bottom > 0; bottom--) for (let x = 0; x < w; x++) if (d[(bottom * w + x) * 4 + 3] > 0) break find;
  let sx = 0, n = 0;
  for (let y = Math.max(0, bottom - 2); y <= bottom; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 0) { sx += x + 0.5; n++; }
  return { ax: (n ? sx / n : w / 2) / w, ay: (bottom + 1 - sink) / h };
}

export class Props {
  /** props normales (reciben luz) */
  readonly container = new Container();
  /** plantas (reciben luz y además la dejan pasar por sus partes finas) */
  readonly plantContainer = new Container();
  /** props que brillan (no reciben luz: se ven siempre) */
  readonly glowContainer = new Container();
  private tex = new Map<string, PropTex>();
  private slots = new Map<number, Item | null>();
  private cells = new Map<number, Item | null>();
  private pslots = new Map<number, Item | null>();
  /** Hierba: matas por tramos de GRASS_CELL (null = tramo aún sin generar) */
  private tufts = new Map<number, Item[]>();
  private time = 0;

  private constructor(private world: World, private seed: number, private lighting: Lighting) {}

  static async create(world: World, seed: number, lighting: Lighting): Promise<Props> {
    const p = new Props(world, seed, lighting);
    for (const def of PROPS) {
      const tex = await Assets.load<Texture>(`./assets/props/${def.name}.png`);
      tex.source.scaleMode = 'nearest';
      const { ax, ay } = baseOf(tex, def.sink);
      p.tex.set(def.name, { name: def.name, tex, ax, ay });
    }
    return p;
  }

  /** Roca (la pumita no: sus props van aparte, en spawnPumice) */
  private solid(x: number, y: number) { const t = this.world.getTile(x + 0.5, y + 0.5); return t !== Tile.Air && t !== Tile.Pumice; }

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
    const t = this.tex.get(def.name)!;
    const rt = rotated(`prop:${def.name}`, t.tex, t.ax, t.ay, angle);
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
    const layer = def.glow ? this.glowContainer : def.plant ? this.plantContainer : this.container;
    if (def.far) layer.addChildAt(s, 0); else layer.addChild(s);
    const it: Item = {
      s, def, x, y, h: Math.max(4, t.tex.height * t.ay), hw: t.tex.width * 0.3, flip,
      bend: 0, vel: 0, squash: 1, sqVel: 0, phase, base, baseX: moves ? Math.round(rt.anchorX * N) : rt.anchorX * N, baseY: moves ? Math.round(rt.anchorY * N) : rt.anchorY * N, angle,
    };
    if (def.glow) {
      // La luz sale un poco por delante de la seta (hacia fuera de la roca)
      const ux = Math.sin(angle), uy = -Math.cos(angle);
      it.light = this.lighting.addLight({ x: x + ux * 5, y: y + uy * 5, radius: def.glow.radius, color: def.glow.color, intensity: def.glow.intensity });
    }
    return it;
  }

  private remove(it: Item) {
    if (it.light) this.lighting.removeLight(it.light);
    it.s.destroy();
  }

  /** Superficie: un prop por tramo (o ninguno) */
  private spawnSurface(slot: number): Item | null | undefined {
    const r = (k: number) => hash(this.seed * 7919 + k, slot);
    if (r(1) > PROP_CHANCE) return null;
    const x = Math.round((slot + 0.5 + (r(2) - 0.5) * PROP_JITTER) * PROP_SLOT);
    const g = this.ground(x, this.world.surfaceHeight(x));
    if (g === null) return this.world.isLoaded(x, this.world.surfaceHeight(x)) ? null : undefined;   // sin generar: se reintenta
    const gl = this.ground(x - 5, g), gr = this.ground(x + 5, g);
    if (gl === null || gr === null) return null;
    const slope = (gr - gl) / 10;
    // Elige entre los que aguantan esta pendiente, según su peso
    const grassy = this.grassy(x, g + 1);
    const ok = PROPS.filter((d) => !d.cave && !d.grass && Math.abs(slope) <= d.maxSlope && !(d.wavy && grassy));   // (hierba seca, no sobre hierba)
    if (!ok.length) return null;
    let pick = r(3) * ok.reduce((s, d) => s + d.weight, 0);
    const def = ok.find((d) => (pick -= d.weight) < 0) ?? ok[ok.length - 1];
    const flip = r(4) < 0.5 ? -1 : 1;
    // Se inclina con el suelo (las rocas del todo, los árboles poco: crecen hacia arriba)
    return this.place(def, x, g, Math.atan(slope) * def.tilt * flip, flip, r(5) * 6.283);
  }

  /** Losas de pumita de los badlands: como mucho un prop pequeño por tramo, de pie sobre la cara de arriba de una losa */
  private spawnPumice(slot: number): Item | null | undefined {
    const r = (k: number) => hash(this.seed * 5309 + k, slot);
    if (r(1) > PUMICE_PROP_CHANCE) return null;
    const x = Math.round((slot + 0.5 + (r(2) - 0.5) * PROP_JITTER) * PROP_SLOT);
    const sy = this.world.surfaceHeight(x);
    if (!this.world.isLoaded(x, sy - 420) || !this.world.isLoaded(x, sy)) return undefined;
    // Caras de arriba de pumita en esta columna (pumita con aire encima)
    const top = (px: number, from: number, to: number) => {
      for (let y = from; y <= to; y++) if (this.world.getTile(px + 0.5, y + 0.5) === Tile.Pumice && this.world.getTile(px + 0.5, y - 0.5) === Tile.Air) return y;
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
    let pick = r(4) * ok.reduce((s, d) => s + d.weight, 0);
    const def = ok.find((d) => (pick -= d.weight) < 0) ?? ok[ok.length - 1];
    const flip = r(5) < 0.5 ? -1 : 1;
    // Sin hundirse: la pumita no tapa los sprites, así que se apoya justo encima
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
    const out: Item[] = [];
    for (let k = 0; k * GRASS_TUFT_SPACING < GRASS_CELL; k++) {
      const r = (j: number) => hash(this.seed * 4111 + j, cell * 64 + k);
      const x = Math.round(cell * GRASS_CELL + (k + 0.5 + (r(1) - 0.5) * 0.8) * GRASS_TUFT_SPACING);
      const sy = this.world.surfaceHeight(x);
      if (!this.world.isLoaded(x, sy - 80) || !this.world.isLoaded(x, sy + 80)) { for (const it of out) this.remove(it); return undefined; }
      if (this.world.poolDipAt(x) > 0.5) continue;                       // dentro del agua no
      // A matojos: un ruido suave decide dónde hay grupo y dónde claro (el borde, algo deshilachado)
      if (vnoise(x * 0.045 + 7.3, 19.1) + (r(4) - 0.5) * 0.15 < 1 - GRASS_TUFT_COVER) continue;
      const g = this.ground(x, sy);
      if (g === null || Math.abs(g - sy) > 6 || !this.grassy(x, g + 1)) continue;
      const gl = this.ground(x - 3, g), gr = this.ground(x + 3, g);
      if (gl === null || gr === null) continue;
      const slope = (gr - gl) / 6;
      if (Math.abs(slope) > def.maxSlope) continue;
      const flip = r(2) < 0.5 ? -1 : 1;
      // Cada mata, hundida entre 0 y 5 píxeles al azar: así no salen todas igual de altas
      out.push(this.place(def, x, g + Math.floor(r(5) * 6), Math.atan(slope) * def.tilt * flip, flip, r(3) * 6.283));
    }
    return out;
  }

  /** Cuevas: un prop por celda (o ninguno), pegado a la pared más cercana, en cualquier dirección */
  private spawnCave(cx: number, cy: number): Item | null | undefined {
    const key = cx * 92821 + cy;
    const r = (k: number) => hash(this.seed * 6271 + k, key);
    if (r(1) > CAVE_PROP_CHANCE) return null;
    const x0 = cx * CAVE_PROP_CELL, y0 = cy * CAVE_PROP_CELL;
    // Todo lo de alrededor tiene que estar generado (lo no generado cuenta como roca y haría de pared falsa)
    for (const [ox, oy] of [[-48, -48], [48 + CAVE_PROP_CELL, -48], [-48, 48 + CAVE_PROP_CELL], [48 + CAVE_PROP_CELL, 48 + CAVE_PROP_CELL]]) {
      if (!this.world.isLoaded(x0 + ox, y0 + oy)) return undefined;
    }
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
    let pick = r(4) * ok.reduce((s, d) => s + d.weight, 0);
    const def = ok.find((d) => (pick -= d.weight) < 0) ?? ok[ok.length - 1];
    const flip = r(5) < 0.5 ? -1 : 1;
    // Girada para que su "arriba" apunte hacia fuera de la roca (en el techo, boca abajo)
    const angle = Math.atan2(nx, -ny) * flip;
    const it = this.place(def, Math.round(bx), Math.round(by), angle, flip, r(6) * 6.283);
    it.still = true;
    return it;
  }

  /** Crea los props que entran en la vista (más un margen) y quita los que se han quedado lejos */
  update(viewX: number, viewY: number, viewW: number, viewH: number) {
    const m = PROP_SPAWN_MARGIN;
    const a = Math.floor((viewX - m) / PROP_SLOT), b = Math.ceil((viewX + viewW + m) / PROP_SLOT);
    for (let slot = a; slot <= b; slot++) {
      if (this.slots.has(slot)) continue;
      const s = this.spawnSurface(slot);
      if (s !== undefined) this.slots.set(slot, s);
    }
    const keep = m * 2 / PROP_SLOT;
    for (const [slot, s] of this.slots) {
      if (slot >= a - keep && slot <= b + keep) continue;
      if (s) this.remove(s);
      this.slots.delete(slot);
    }
    // Losas de pumita
    for (let slot = a; slot <= b; slot++) {
      if (this.pslots.has(slot)) continue;
      const s = this.spawnPumice(slot);
      if (s !== undefined) this.pslots.set(slot, s);
    }
    for (const [slot, s] of this.pslots) {
      if (slot >= a - keep && slot <= b + keep) continue;
      if (s) this.remove(s);
      this.pslots.delete(slot);
    }
    // Hierba
    const ga = Math.floor((viewX - m) / GRASS_CELL), gb = Math.ceil((viewX + viewW + m) / GRASS_CELL);
    for (let c = ga; c <= gb; c++) {
      if (this.tufts.has(c)) continue;
      const t = this.spawnTufts(c);
      if (t) this.tufts.set(c, t);
    }
    const kg = m * 2 / GRASS_CELL;
    for (const [c, t] of this.tufts) {
      if (c >= ga - kg && c <= gb + kg) continue;
      for (const it of t) this.remove(it);
      this.tufts.delete(c);
    }
    // Cuevas
    const C = CAVE_PROP_CELL;
    const x0 = Math.floor((viewX - m) / C), x1 = Math.ceil((viewX + viewW + m) / C);
    const y0 = Math.floor((viewY - m) / C), y1 = Math.ceil((viewY + viewH + m) / C);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const key = cx * 92821 + cy;
      if (this.cells.has(key)) continue;
      // Si la celda está a la vista, se espera a que salga de ella: así las setas (y su luz) nunca aparecen delante
      // del jugador cuando la cueva termina de cargar
      if ((cx + 1) * C > viewX - 40 && cx * C < viewX + viewW + 40 && (cy + 1) * C > viewY - 40 && cy * C < viewY + viewH + 40) continue;
      const s = this.spawnCave(cx, cy);
      if (s !== undefined) this.cells.set(key, s);
    }
    const kc = m * 2 / C;
    for (const [key, s] of this.cells) {
      const cx = Math.round(key / 92821), cy = key - cx * 92821;
      if (cx >= x0 - kc && cx <= x1 + kc && cy >= y0 - kc && cy <= y1 + kc) continue;
      if (s) this.remove(s);
      this.cells.delete(key);
    }
  }

  /**
   * Viento y contacto con el personaje. Los árboles se mecen despacio y solo la copa (cuanto más arriba, más); los
   * arbustos se doblan desde la base. Al pisar un hierbajo o arbusto se dobla hacia donde vas y se aplasta un poco,
   * y al salir vuelve con un pequeño rebote.
   */
  animate(dt: number, p: BodyState) {
    dt = Math.min(dt, 1 / 30);
    this.time += dt;
    const t = this.time;
    const all: (Item | null)[] = [...this.slots.values(), ...this.pslots.values(), ...this.cells.values()];
    for (const tl of this.tufts.values()) for (const it of tl) all.push(it);
    for (const it of all) {
      if (!it || !it.base) continue;
      const bendy = !!it.def.bend, grass = !!(it.def.grass || it.def.wavy);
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
