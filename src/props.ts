import { Assets, Container, MeshPlane, Sprite, Texture } from 'pixi.js';
import { World } from './world/world';
import { Tile } from './world/tiles';
import {
  PROPS, PROP_SLOT, PROP_CHANCE, PROP_JITTER, PROP_SPAWN_MARGIN, WIND_STRENGTH, WIND_GUST_SPEED,
  CAVE_PROP_CELL, CAVE_PROP_CHANCE, CAVE_PROP_MIN_DEPTH,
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
}

/** Hash entero de dos números (siempre igual para los mismos números) → 0..1 */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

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

  private solid(x: number, y: number) { return this.world.getTile(x + 0.5, y + 0.5) !== Tile.Air; }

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
      const m = new MeshPlane({ texture: rt.texture, verticesX: 2, verticesY: Math.max(3, Math.ceil(N / 6)) });
      m.pivot.set(rt.anchorX * N, rt.anchorY * N);
      base = new Float32Array(m.geometry.positions);
      s = m;
    } else {
      s = new Sprite(rt.texture);
      s.anchor.set(rt.anchorX, rt.anchorY);
    }
    s.scale.x = flip;
    s.position.set(x, y);
    const layer = def.glow ? this.glowContainer : def.plant ? this.plantContainer : this.container;
    if (def.far) layer.addChildAt(s, 0); else layer.addChild(s);
    const it: Item = {
      s, def, x, y, h: Math.max(4, t.tex.height * t.ay), hw: t.tex.width * 0.3, flip,
      bend: 0, vel: 0, squash: 1, sqVel: 0, phase, base, baseX: rt.anchorX * N, baseY: rt.anchorY * N, angle,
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
    const ok = PROPS.filter((d) => !d.cave && Math.abs(slope) <= d.maxSlope);
    if (!ok.length) return null;
    let pick = r(3) * ok.reduce((s, d) => s + d.weight, 0);
    const def = ok.find((d) => (pick -= d.weight) < 0) ?? ok[ok.length - 1];
    const flip = r(4) < 0.5 ? -1 : 1;
    // Se inclina con el suelo (las rocas del todo, los árboles poco: crecen hacia arriba)
    return this.place(def, x, g, Math.atan(slope) * def.tilt * flip, flip, r(5) * 6.283);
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
      found = py >= this.world.surfaceHeight(px) + CAVE_PROP_MIN_DEPTH && !this.solid(px, py) && this.world.mossAt(px, py) >= 0.5;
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
    if (this.world.mossAt(bx, by) < 0.65) return null;                     // bien dentro del bioma: así siempre tienen musgo alrededor
    const ok = PROPS.filter((d) => d.cave);
    if (!ok.length) return null;
    let pick = r(4) * ok.reduce((s, d) => s + d.weight, 0);
    const def = ok.find((d) => (pick -= d.weight) < 0) ?? ok[ok.length - 1];
    const flip = r(5) < 0.5 ? -1 : 1;
    // Girada para que su "arriba" apunte hacia fuera de la roca (en el techo, boca abajo)
    const angle = Math.atan2(nx, -ny) * flip;
    return this.place(def, Math.round(bx), Math.round(by), angle, flip, r(6) * 6.283);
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
    // Cuevas
    const C = CAVE_PROP_CELL;
    const x0 = Math.floor((viewX - m) / C), x1 = Math.ceil((viewX + viewW + m) / C);
    const y0 = Math.floor((viewY - m) / C), y1 = Math.ceil((viewY + viewH + m) / C);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const key = cx * 92821 + cy;
      if (this.cells.has(key)) continue;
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
    for (const it of [...this.slots.values(), ...this.cells.values()]) {
      if (!it || !it.base) continue;
      const bendy = !!it.def.bend;
      // Viento: rachas lentas que recorren el mapa; los arbustos tienen además un balanceo propio algo más vivo
      const gust = 0.5 + 0.5 * Math.sin(t * WIND_GUST_SPEED * 6.283 - it.x * 0.004);
      const sway = bendy
        ? 0.55 + 0.45 * (0.7 * Math.sin(t * 1.3 + it.phase) + 0.3 * Math.sin(t * 2.1 + it.phase * 1.7))
        : 0.7 + 0.3 * Math.sin(t * 0.7 + it.phase);
      let goal = it.def.sway * WIND_STRENGTH * gust * sway;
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
      const k = bendy ? 160 : 10, c = bendy ? 9 : 6.3;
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
      }
      // Aplastado: hacia la base, en la dirección del prop (en las del suelo, scale.y; en las giradas, la malla)
      if (Math.abs(it.angle) < 0.3) it.s.scale.y = it.squash;
      else for (let i = 0; i < pos.length; i += 2) {
        const ox = pos[i] - it.baseX, oy = pos[i + 1] - it.baseY, along = ox * ux + oy * uy;
        pos[i] -= ux * along * (1 - it.squash); pos[i + 1] -= uy * along * (1 - it.squash);
      }
      mesh.geometry.getBuffer('aPosition').update();
    }
  }
}
