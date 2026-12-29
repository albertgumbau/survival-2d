import { bleed } from './blood';
import { Assets, Container, Sprite, Texture } from 'pixi.js';
import { World } from '../world/world';
import { HOUSE_DEPTH } from '../world/gen/houses';
import { isGround } from '../world/tiles';
import { RotSprite, prepare } from '../render/rotsprite';
import { hash3 } from '../util/random';
import { clamp, smooth01 } from '../util/math';
import type { BodyState } from './character/bodyState';
import { Toucher } from './props';
import { Morgue, Wound, type Hinge, type Trim } from './corpse';
import { edge, march, type Spot } from './contour';
import { BUG_MEAT, CRITTER_BLOOD, CRITTER_LIFE,
  CRITTER_CELL, CRITTER_CHANCE, CRITTER_SPEED, CRITTER_FLEE_SPEED, CRITTER_FLEE_DIST, CRITTER_GRAVITY, CRITTER_BOUNCE, CRITTER_ROLL_DRAG, CRITTER_HIT_LIFT,
  CRITTER_CEILING_DROP, CRITTER_MAX, CRITTER_CAVE_DEPTH, CRITTER_CEILING_SPAWN, CRITTER_PUSH, CRITTER_BALL_TIME, CRITTER_FEET_COLOR, CRITTER_PLATE_ARCH,
} from '../config';

// Cochinillas: siete placas que andan pegadas a la roca (suelos, paredes y techos) y se hacen una bola que rueda.
//   - Andando: por delante de la cabeza se va siguiendo el contorno de la roca y se guarda el camino, un punto cada STEP px. Cada placa
//     va sobre ese camino, a su distancia: el cuerpo entero se amolda a las curvas, sin tirones. La que manda es la cabeza.
//   - Patas: una por placa y lado, en ola de atrás adelante, como los isópodos. La que apoya se queda clavada en la roca.
//   - Bola: si le pegan, la chutan o se suelta del techo, se enrolla (las placas por fuera) y es un disco con masa, giro y rozamiento.
//     Cuando lleva un rato quieta, se pone derecha y se abre.
// IA: totalmente inofensiva. Vaga, se para a ratos, y si el jugador se acerca muchísimo se aparta (en el techo, a veces del susto se suelta).

// Las placas, de la cola a la cabeza: imagen, apoyo (centro de su base, en la imagen), alto y a qué distancia del centro del cuerpo va
const PLATES = [
  { tex: 0, w: 6, h: 9, px: 3, py: 9, s: -13 },
  { tex: 1, w: 7, h: 13, px: 4, py: 13, s: -9.5 },
  { tex: 2, w: 8, h: 15, px: 4, py: 15, s: -4.5 },
  { tex: 2, w: 8, h: 15, px: 4, py: 15, s: 1.5 },
  { tex: 3, w: 7, h: 14, px: 4, py: 14, s: 6.5 },
  { tex: 3, w: 7, h: 14, px: 4, py: 13, s: 10.5 },
  { tex: 4, w: 8, h: 8, px: 4, py: 8, s: 13 },
];
const ORDER = [6, 0, 1, 2, 3, 4, 5];      // de atrás adelante: cada placa monta sobre la de atrás, y la cabeza se mete debajo
const WRAP = PLATES.map((_, i) => (i - 3) * ((Math.PI * 2) / 7));   // en bola: a qué ángulo queda cada placa (0 = la del medio)
const STEP = 1.5, MID = 18, POINTS = 2 * MID + 3;  // el camino: separación, qué punto cae bajo el centro del cuerpo y cuántos se guardan
const SPINE = 6;                          // a qué altura del cuerpo se mide la distancia entre placas
const BEND = 0.26;                        // lo que se dobla como mucho una placa respecto a la de al lado (radianes)
const LIFT = 2;                           // lo que el cuerpo va por encima de la roca: ahí se ven las patas
const R = 9.5;                            // radio de la bola
// Entre placa y placa asoma otra por debajo, más oscura: tapa el hueco cuando el cuerpo se dobla (la última, solo en bola)
const UNDER = [0, 1, 2, 4, 5, 6, 0], UNDER_TINT = 0xa8a8a8;
const CYCLE = 6;                          // lo que avanza el cuerpo en un ciclo de patas (px)
const CURL = 0.13, OPEN = 0.75;           // lo que tarda en hacerse bola y en abrirse (s)

interface Plate { sprite: Sprite; rot: RotSprite; s: number; x: number; y: number; a: number; rx: number; ry: number; dx: number; dy: number }
interface Under { sprite: Sprite; rot: RotSprite; dx: number; dy: number }
interface Foot { sprite: Sprite; plate: number; phase: number; far: boolean }
type Mode = 'crawl' | 'ball' | 'open';
interface Critter {
  key: string; view: Container; touch: Toucher;
  mode: Mode; t: number;                  // s en este modo
  path: Spot[]; off: number;              // el camino, de la cola a la cabeza, y cuánto ha avanzado hacia el punto siguiente (0..1)
  dir: number;                            // hacia qué lado anda sobre la superficie (1 / -1)
  speed: number; goal: number;            // a cuánto va y a cuánto quiere ir
  think: number; flee: number; walk: number;                        // s hasta decidir, s que le quedan huyendo, y px andados
  plates: Plate[]; unders: Under[]; feet: Foot[];
  x: number; y: number; vx: number; vy: number;                     // centro (en bola, el del disco)
  ox: number; oy: number;                 // y el píxel en el que se dibuja
  turn: number; spin: number;             // giro de la bola y su velocidad (rad/s)
  life: number; wound: Wound;
  curl: number; air: number; still: number; wait: number; from: number;          // lo enrollada que está (0..1), s que lleva en el aire, s que lleva quieta, s que espera, giro al abrirse
}

const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
/** Redondea sin dudar entre dos píxeles: solo cambia si se ha apartado de verdad */
const hold = (cur: number, v: number) => (Math.abs(v - cur) > 0.65 ? Math.round(v) : cur);

/** Abomba una placa: el dibujo es de un color liso, así que se aclara por el centro y se oscurece hacia las juntas y la base.
 *  De ahí saca la luz el relieve de cada una (CRITTER_PLATE_ARCH) */
function arch(t: Texture): Texture {
  const cv = document.createElement('canvas'), w = (cv.width = t.width), h = (cv.height = t.height), g = cv.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(t.source.resource as CanvasImageSource, 0, 0);
  const img = g.getImageData(0, 0, w, h), px = img.data;
  const plate = (x: number, y: number) => x >= 0 && x < w && px[(y * w + x) * 4 + 3] > 127 && lit[y * w + x];
  const lit = Array.from({ length: w * h }, (_, i) => px[i * 4] > 25);         // lo claro; lo oscuro son las juntas
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!plate(x, y)) continue;
    let a = x, b = x;
    while (plate(a - 1, y)) a--;
    while (plate(b + 1, y)) b++;
    const across = Math.sin((Math.PI * (x - a + 0.5)) / (b - a + 1)), k = 1 + CRITTER_PLATE_ARCH * (across - 0.6 + 0.35 * (0.5 - y / h));
    for (let c = 0; c < 3; c++) px[(y * w + x) * 4 + c] *= k;
  }
  g.putImageData(img, 0, 0);
  const out = Texture.from(cv);
  out.source.scaleMode = 'nearest';
  return out;
}

export class Critters {
  readonly container = new Container();
  /** Las criaturas, tal como las notan los props */
  readonly touchers: Toucher[] = [];
  private list: Critter[] = [];
  /** Un golpe le ha hecho sangre: en (x, y), hacia (dx, dy). power 0 = solo una gota que cae */
  onBleed: ((x: number, y: number, dx: number, dy: number, power: number) => void) | null = null;
  /** Uno la ha matado, hacia (dx, dy) */
  onKill: ((dx: number, dy: number) => void) | null = null;
  readonly morgue: Morgue;
  /** Las celdas en las que ya la has matado */
  private dead = new Set<string>();
  private cells = new Set<string>();
  private time = 0;

  private constructor(private world: World, private seed: number, private tex: Texture[], readonly paletteTextures: Texture[]) {
    this.morgue = new Morgue(world, this.touchers, (x, y) => this.solid(x, y));
    this.morgue.onBleed = (...a) => this.onBleed?.(...a);
    this.container.addChild(this.morgue.container);
  }

  static async create(world: World, seed: number): Promise<Critters> {
    const load = (urls: string[]) => Promise.all(urls.map((u) => Assets.load<Texture>(`./assets/${u}.png`)));
    const old$ = load(['head', 'body', 'butt'].map((n) => `palette/old_cochineal_${n}`));
    const tex = (await load([0, 1, 2, 3, 4].map((i) => `critters/cochineal_${i}`))).map((t) => arch(t));
    PLATES.forEach((p, i) => prepare(`critter:${i}`, tex[p.tex], p.px / p.w, p.py / p.h));
    // Los 64 colores del juego salieron contando con los dibujos antiguos: se siguen usando para eso, y solo para eso
    return new Critters(world, seed, tex, await old$);
  }

  /** Las casas, macizas enteras para ellos: no entran por sus huecos */
  private solid(x: number, y: number) { return isGround(this.world.getTile(x, y)) || this.world.inHouse(x, y); }

  // ── El contorno de la roca ──

  private march(q: Spot, dir: number) { return this.world.isLoadedNear(q.x, q.y, STEP * 2) ? march(q, dir, STEP, (x, y) => this.solid(x, y)) : null; }

  /** ¿Sigue habiendo roca a la que agarrarse? (Una casa puede quitarse de debajo) */
  private held(q: Spot) {
    if (this.solid(q.x - q.nx * 2, q.y - q.ny * 2)) return true;
    for (let i = 0; i < 8; i++) if (this.solid(q.x + Math.cos(i * Math.PI / 4) * 3, q.y + Math.sin(i * Math.PI / 4) * 3)) return true;
    return false;
  }

  /** El camino de un cuerpo entero con el centro en q. null = no cabe */
  private lay(q: Spot, dir: number): Spot[] | null {
    const path = [q];
    for (let i = 0; i < MID; i++) { const p = this.march(path[0], -dir); if (!p) return null; path.unshift(p); }
    while (path.length < POINTS) { const p = this.march(path[path.length - 1], dir); if (!p) return null; path.push(p); }
    return path;
  }

  /** Avanza por el contorno. false = no puede seguir */
  private advance(c: Critter, dist: number): boolean {
    c.off += dist / STEP;
    while (c.off >= 1) {
      const p = this.march(c.path[POINTS - 1], c.dir), old = c.path[POINTS - 3];
      if (!p || Math.hypot(p.x - old.x, p.y - old.y) < 0.6) { c.off = 0.99; return false; }     // sin salida, o una grieta sin fondo
      c.path.push(p); c.path.shift();
      c.off -= 1;
    }
    return true;
  }

  private spot(c: Critter, s: number): Spot {
    const k = clamp(s / STEP + MID + c.off, 0, POINTS - 1.001), i = Math.floor(k), f = k - i, a = c.path[i], b = c.path[i + 1];
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, nx: a.nx + (b.nx - a.nx) * f, ny: a.ny + (b.ny - a.ny) * f };
  }

  /** Un punto del camino suavizado: la media de lo que hay `w` px a cada lado (el cuerpo es rígido: no copia cada bache), y la
   *  normal de la cuerda entre los dos extremos */
  private rest(c: Critter, s: number, w: number): Spot {
    let x = 0, y = 0;
    for (let k = -1; k <= 1; k++) { const p = this.spot(c, s + k * w * 0.6); x += p.x / 3; y += p.y / 3; }
    const a = this.spot(c, s - w), b = this.spot(c, s + w), l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1) { const p = this.spot(c, s), m = Math.hypot(p.nx, p.ny) || 1; return { x, y, nx: p.nx / m, ny: p.ny / m }; }
    return { x, y, nx: ((b.y - a.y) / l) * c.dir, ny: (-(b.x - a.x) / l) * c.dir };
  }

  /** Coloca las placas sobre la roca, de la del medio hacia las puntas. La distancia entre ellas se mide a media altura del cuerpo:
   *  así no se abren en las crestas ni se amontonan en los hoyos */
  private chain(c: Critter) {
    const set = (i: number, s: number, x: number, y: number, a: number) => {
      const p = c.plates[i];
      p.s = s; p.a = a;
      p.x = x - Math.sin(a) * (SPINE - LIFT); p.y = y + Math.cos(a) * (SPINE - LIFT);
    };
    const s0 = PLATES[3].s, g0 = this.rest(c, s0, 8), a0 = Math.atan2(g0.nx, -g0.ny);
    const x0 = g0.x + g0.nx * SPINE, y0 = g0.y + g0.ny * SPINE;
    set(3, s0, x0, y0, a0);
    for (const way of [-1, 1]) {
      let s = s0, a = a0, fx = x0, fy = y0;
      for (let i = 3 + way; i >= 0 && i < PLATES.length; i += way) {
        const want = Math.abs(PLATES[i].s - PLATES[i - way].s), from = s;
        let d = 0, before = 0, g = g0;
        while (d < want && Math.abs(s - from) < want * 2) {
          before = d; s += way * 0.75; g = this.rest(c, s, 8);
          d = Math.hypot(g.x + g.nx * SPINE - fx, g.y + g.ny * SPINE - fy);
        }
        if (d > want) { s -= way * 0.75 * ((d - want) / (d - before)); g = this.rest(c, s, 8); }
        const last = a;
        a += clamp(wrap(Math.atan2(g.nx, -g.ny) - a), -BEND, BEND);
        // Hacia la roca, pero siempre a su distancia y sin doblarse más de la cuenta (en un rincón cerrado, el cuerpo hace puente)
        const side = c.dir * way, ahead = Math.atan2(Math.sin(last) * side, Math.cos(last) * side);
        const to = d > 0.5 ? Math.atan2(g.y + g.ny * SPINE - fy, g.x + g.nx * SPINE - fx) : ahead;
        const go = ahead + clamp(wrap(to - ahead), -BEND * 1.6, BEND * 1.6);
        fx += Math.cos(go) * want; fy += Math.sin(go) * want;
        set(i, s, fx, fy, a);
      }
    }
  }

  /** Darse la vuelta: el cuerpo se queda en el mismo sitio y la cabeza pasa a donde estaba la cola */
  private flip(c: Critter) {
    c.path.reverse();
    c.dir = -c.dir;
    c.off = 2 - c.off;
    c.speed = 0;
    if (!this.advance(c, 0)) c.goal = 0;
  }

  // ── Aparecer y desaparecer ──

  /** Intenta poner una cochinilla en la celda (si toca por el hash y hay una superficie donde agarrarse) */
  private later = new Map<string, number>();
  private eye = { x: 1e9, y: 1e9 };
  private arrived = 0;
  private spawn(cx: number, cy: number): Critter | null {
    const key = `${cx},${cy}`;
    if (hash3(this.seed, cx, cy) > CRITTER_CHANCE || this.dead.has(key)) return null;
    // La mayoría en el techo; el resto en el suelo
    const ceiling = hash3(this.seed, cx * 11 + 3, cy * 17 + 5) < CRITTER_CEILING_SPAWN, step = ceiling ? -1 : 1;
    const dir = hash3(this.seed, cx + 5, cy) < 0.5 ? -1 : 1;
    for (let a = 0; a < 24; a++) {
      const x = (cx + hash3(this.seed + a, cx, cy * 3 + 1)) * CRITTER_CELL;
      let y = (cy + hash3(this.seed + a, cx * 7 + 2, cy)) * CRITTER_CELL;
      if (this.solid(x, y)) continue;
      // Desde un hueco de aire, hacia arriba hasta el techo (o hacia abajo hasta el suelo)
      let d = 0;
      while (d < 220 && !this.solid(x, y + step * d)) d++;
      if (d >= 220 || d < 4) continue;
      y += step * d;
      // Solo en cuevas: bajo la superficie
      if (y < this.world.surfaceHeight(x) + CRITTER_CAVE_DEPTH) continue;
      if (this.world.houseAt(x) && y < this.world.surfaceHeight(x) + HOUSE_DEPTH) continue;      // en el sótano de una casa, no
      const path = this.lay(edge(x, y, 0, -step, (a, b) => this.solid(a, b)), dir);
      if (!path) continue;
      const c = this.make(key, path, dir);
      // Tiene que haber quedado de verdad en un techo (o en un suelo): si es una pared, se prueba otro sitio
      const n = this.rest(c, 0, 12);
      if (ceiling ? n.ny < 0.5 : n.ny > -0.5) { c.view.destroy({ children: true }); continue; }
      c.think = 1 + hash3(this.seed, cx, cy + 9) * 3;
      this.container.addChild(c.view);
      this.list.push(c);
      this.touchers.push(c.touch);
      return c;
    }
    return null;
  }

  private make(key: string, path: Spot[], dir: number): Critter {
    const view = new Container();
    const piece = (i: number) => {
      const p = PLATES[i], sprite = new Sprite(this.tex[p.tex]);
      sprite.anchor.set(p.px / p.w, p.py / p.h);
      return { sprite, rot: new RotSprite(sprite, `critter:${i}`, this.tex[p.tex], p.px / p.w, p.py / p.h).bleeds(CRITTER_BLOOD), dx: 1e6, dy: 1e6 };
    };
    const plates = PLATES.map((_, i): Plate => ({ ...piece(i), s: 0, x: 0, y: 0, a: 0, rx: 0, ry: 0 }));
    const unders = UNDER.map(piece);
    for (const u of unders) u.sprite.tint = UNDER_TINT;
    const feet: Foot[] = [];
    for (const far of [true, false]) for (let i = 0; i < PLATES.length; i++) {
      const sprite = new Sprite(Texture.WHITE);
      sprite.tint = CRITTER_FEET_COLOR[far ? 1 : 0];
      feet.push({ sprite, plate: i, phase: i * 0.16 + (far ? 0.5 : 0), far });
      view.addChild(sprite);
    }
    for (const u of unders) view.addChild(u.sprite);
    for (const i of ORDER) view.addChild(plates[i].sprite);
    return {
      key, view, touch: { x: 0, y: 0, vx: 0, vy: 0, parts: PLATES.map(() => ({ x: 0, y: 0, r: 7 })) }, mode: 'crawl', t: 0, path, off: 0, dir,
      speed: 0, goal: CRITTER_SPEED, think: 1, flee: 0, walk: 0, plates, unders, feet, x: path[MID].x, y: path[MID].y, vx: 0, vy: 0, ox: 1e6, oy: 1e6, turn: 0, spin: 0,
      life: CRITTER_LIFE, wound: new Wound(), curl: 0, air: 0, still: 0, wait: 0, from: 0,
    };
  }

  /** (su celda no se olvida aquí, sino cuando queda lejos: si no, al momento nacería otra en el sitio de siempre, a la vista) */
  private remove(c: Critter) {
    for (const p of c.plates) p.rot.dispose();
    c.view.destroy({ children: true });
    this.list.splice(this.list.indexOf(c), 1);
    this.touchers.splice(this.touchers.indexOf(c.touch), 1);
  }

  // ── Hacerse bola ──

  /** Un golpe en (x, y): si hay una criatura ahí, se hace bola y sale despedida en la dirección (dx, dy). true = le ha dado */
  hitAt(x: number, y: number, dx: number, dy: number, force: number, power = 1): boolean {
    for (const c of this.list) {
      const hit = c.mode === 'crawl' ? c.touch.parts.some((s) => Math.hypot(s.x - x, s.y - y) < s.r + 4) : Math.hypot(c.x - x, c.y - y) < R + 5;
      if (!hit) continue;
      if ((c.life -= power) <= 0) { this.die(c, x, y, dx, dy, force); return true; }
      c.wound.open(power);
      this.toBall(c, dx * force * 1.5, dy * force * 0.5 - CRITTER_HIT_LIFT);
      const q = bleed(c.plates.map((p) => p.rot), x, y, dx, dy, 1);
      this.onBleed?.(q.x, q.y, dx, dy, 0.8);
      return true;
    }
    return this.morgue.hitAt(x, y, dx, dy, force);
  }

  /** Muere: las placas se sueltan unas de otras lo que dan de sí, y se queda floja (corpse.ts) */
  private die(c: Critter, x: number, y: number, dx: number, dy: number, force: number) {
    this.dead.add(c.key);
    this.list.splice(this.list.indexOf(c), 1);
    // Van unidas por media altura: ahí la distancia entre ellas es la misma estirada que hecha una bola
    const hinges = PLATES.slice(1).map((q, i): Hinge => { const p = PLATES[i], up = 4 - Math.min(p.h, q.h), half = (q.s - p.s) / 2; return { a: i, b: i + 1, ax: half, ay: up, bx: -half, by: up, min: -0.3, max: 0.95, end: 0.26, rest: 0.12 }; });
    const trims: Trim[] = c.unders.flatMap((u, i): Trim[] => {
      if (i === PLATES.length - 1) { u.sprite.visible = false; return []; }
      u.sprite.visible = true;
      return [{ r: u.rot, s: u.sprite, at: (l) => { const p = l(i), q = l(i + 1); return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, a: p.a + wrap(q.a - p.a) / 2 }; } }];
    });
    for (const f of c.feet) {
      f.sprite.visible = true;
      trims.push({ s: f.sprite, at: (l) => {
        const p = l(f.plate), cs = Math.cos(p.a), sn = Math.sin(p.a), k = c.dir * (f.far ? 1.5 : -1), tall = Math.abs(cs) > Math.abs(sn);
        f.sprite.scale.set(tall ? 1 : 2, tall ? 2 : 1);
        return { x: p.x + cs * k - sn * 0.5 - (!tall && sn > 0 ? 1 : 0), y: p.y + sn * k + cs * 0.5 - (tall && cs < 0 ? 1 : 0), a: 0 };
      } });
    }
    this.morgue.take({ view: c.view, touch: c.touch, m: c.dir, limbs: c.plates.map((p, i) => ({ r: p.rot, mass: PLATES[i].h / 10 })), hinges, trims, vx: c.vx * 0.3, vy: c.vy * 0.3, meat: BUG_MEAT.critter }, x, y, dx, dy, force);
    this.onKill?.(dx, dy);
  }

  /** Se enrolla y sale con esa velocidad */
  private toBall(c: Critter, vx: number, vy: number) {
    c.still = 0; c.air = 1; c.wait = CRITTER_BALL_TIME[0] + Math.random() * (CRITTER_BALL_TIME[1] - CRITTER_BALL_TIME[0]);
    c.vx = vx; c.vy = vy;
    if (c.mode === 'ball') return;
    if (c.mode === 'crawl') {
      // El disco nace pegado a donde estaba el cuerpo; las placas se guardan respecto a él, para cerrarse sobre la marcha
      const m = this.rest(c, 0, 6);
      c.x = m.x + m.nx * (R + 0.5); c.y = m.y + m.ny * (R + 0.5);
      c.turn = Math.atan2(m.nx, -m.ny); c.spin = 0; c.curl = 0;
    }
    c.from = c.turn;
    for (const p of c.plates) { p.rx = p.x - c.x; p.ry = p.y - c.y; }
    c.mode = 'ball'; c.t = 0;
  }

  /** La bola: un disco que cae, rebota y rueda. Con la roca comparte velocidad y giro según el rozamiento */
  private roll(c: Critter, dt: number) {
    c.t += dt;
    c.curl = Math.min(1, c.curl + dt / CURL);
    if (c.still > 0.3 && c.vx === 0 && c.vy === 0) { c.still += dt; return; }           // parada: ni se mira la roca
    const sub = clamp(Math.ceil((Math.hypot(c.vx, c.vy) * dt) / 2), 1, 10), h = dt / sub;
    let touching = false;
    for (let k = 0; k < sub; k++) {
      c.vy = Math.min(c.vy + CRITTER_GRAVITY * h, 620);
      c.x += c.vx * h; c.y += c.vy * h;
      c.turn += c.spin * h;
      for (let pass = 0; pass < 3; pass++) {
        let nx = 0, ny = 0;
        for (let i = 0; i < 16; i++) {
          const a = i * (Math.PI / 8), ux = Math.cos(a), uy = Math.sin(a);
          if (this.solid(c.x + ux * R, c.y + uy * R)) { nx -= ux; ny -= uy; }
        }
        const l = Math.hypot(nx, ny);
        if (l < 0.01) { if (this.solid(c.x, c.y)) c.y -= 1; break; }
        nx /= l; ny /= l;
        touching = true;
        for (let i = 0; i < 6 && this.solid(c.x - nx * R, c.y - ny * R); i++) { c.x += nx * 0.35; c.y += ny * 0.35; }
        const vn = c.vx * nx + c.vy * ny;
        if (vn >= 0) continue;
        const push = -vn * (vn < -70 ? 1 + CRITTER_BOUNCE : 1);
        c.vx += push * nx; c.vy += push * ny;
        // Rozamiento: iguala lo que corre el borde del disco con lo que corre el centro (un tercio de uno, dos tercios del otro)
        const tx = -ny, ty = nx, slip = c.vx * tx + c.vy * ty - c.spin * R, grip = clamp(slip / 3, -push, push);
        c.vx -= tx * grip; c.vy -= ty * grip;
        c.spin += (2 * grip) / R;
      }
    }
    const v = Math.hypot(c.vx, c.vy);
    if (touching) {
      const k = Math.max(0, 1 - (CRITTER_ROLL_DRAG * dt) / Math.max(v, 1));
      c.vx *= k; c.vy *= k; c.spin *= k;
    }
    // Quieta de verdad (parada da botes de menos de un píxel: hasta que no lleva un rato en el aire, cuenta como apoyada)
    c.air = touching ? 0 : c.air + dt;
    if (c.air < 0.1 && v < 16) { c.still += dt; if (c.still > 0.3) c.vx = c.vy = c.spin = 0; } else c.still = 0;
  }

  /** Se agarra a la roca que tiene debajo y empieza a abrirse. false = aquí no puede */
  private open(c: Critter, p: BodyState): boolean {
    let best: Spot | null = null, far = R + 5;
    for (let i = 0; i < 16; i++) {
      const a = i * (Math.PI / 8), ux = Math.cos(a), uy = Math.sin(a);
      for (let d = 2; d < far; d += 0.5) if (this.solid(c.x + ux * d, c.y + uy * d)) { far = d; best = edge(c.x + ux * d, c.y + uy * d, -ux, -uy, (a, b) => this.solid(a, b)); break; }
    }
    const dir = p.x < c.x ? 1 : -1, path = best && this.lay(best, dir);
    if (!path) return false;
    c.path = path; c.dir = dir; c.off = 0;
    const m = this.rest(c, 0, 6);
    if (m.ny > 0) c.dir = dir;
    c.turn = Math.atan2(m.nx, -m.ny) + wrap(c.turn - Math.atan2(m.nx, -m.ny));          // el giro que le falta para quedar derecha
    c.from = c.turn;
    c.mode = 'open'; c.t = 0;
    return true;
  }

  /** El cuerpo del jugador empuja la bola: le pasa su velocidad */
  private kick(c: Critter, p: BodyState, pcx: number, pcy: number) {
    const qx = clamp(c.x, pcx - 7, pcx + 7), qy = clamp(c.y, pcy - 35, pcy + 35);
    let dx = c.x - qx, dy = c.y - qy, d = Math.hypot(dx, dy);
    if (d >= R || Math.hypot(p.vx, p.vy) < 5) return;
    if (d < 1e-3) { dx = p.vx >= 0 ? 1 : -1; dy = 0; d = 1; }
    if (p.vx * dx > 0 && Math.abs(c.vx) < Math.abs(p.vx) * CRITTER_PUSH) { c.vx = p.vx * CRITTER_PUSH; if (p.run && c.vy > -20) c.vy -= 45; }
    if (dy < 0 && p.vy < c.vy) c.vy = p.vy;
    const x = c.x + (dx / d) * (R - d), y = c.y + (dy / d) * (R - d);
    if (!this.solid(x + Math.sign(dx) * (R - 1), y - 2)) { c.x = x; if (dy < 0) c.y = y; }
    c.still = 0;
  }

  update(dt: number, viewX: number, viewY: number, viewW: number, viewH: number, p: BodyState) {
    dt = Math.min(dt, 1 / 30);
    this.time += dt;
    // Aparecer: por celdas, solo las que ya están cargadas; desaparecer al alejarse mucho
    const M = CRITTER_CELL, mx = viewX + viewW / 2, my = viewY + viewH / 2;
    if (Math.abs(mx - this.eye.x) > viewW || Math.abs(my - this.eye.y) > viewH) { this.arrived = this.time; this.later.clear(); }
    this.eye.x = mx; this.eye.y = my;
    const arriving = this.time - this.arrived < 0.5, inView = (x: number, y: number, s: number) => x + s > viewX && x < viewX + viewW && y + s > viewY && y < viewY + viewH;
    for (let cy = Math.floor((viewY - M) / M); cy <= Math.floor((viewY + viewH + M) / M); cy++) {
      for (let cx = Math.floor((viewX - M) / M); cx <= Math.floor((viewX + viewW + M) / M); cx++) {
        const key = `${cx},${cy}`;
        if (this.cells.has(key) || this.list.length >= CRITTER_MAX) continue;
        // Ninguna aparece a la vista (salvo al llegar a un sitio): se espera a que ese trozo quede fuera
        if (!arriving && (inView(cx * M, cy * M, M) || (this.later.get(key) ?? 0) > this.time)) continue;
        if (!this.world.isLoaded(cx * M - 40, cy * M - 40) || !this.world.isLoaded(cx * M + M + 40, cy * M + M + 40)) continue;
        this.cells.add(key);
        const c = this.spawn(cx, cy);
        if (c && !arriving && inView(c.path[MID].x - 20, c.path[MID].y - 20, 40)) { this.remove(c); this.cells.delete(key); this.later.set(key, this.time + 1); }
      }
    }
    for (const c of [...this.list]) {
      if (Math.abs(c.x - (viewX + viewW / 2)) > viewW * 1.6 || Math.abs(c.y - (viewY + viewH / 2)) > viewH * 1.6) this.remove(c);
    }
    for (const k of [...this.cells]) {
      const [cx, cy] = k.split(',').map(Number);
      if (Math.abs((cx + 0.5) * M - (viewX + viewW / 2)) > viewW * 2 || Math.abs((cy + 0.5) * M - (viewY + viewH / 2)) > viewH * 2) {
        if (!this.list.some((c) => c.key === k)) this.cells.delete(k);
      }
    }

    this.morgue.update(dt, p, mx, my, Math.max(viewW, viewH) * 1.6);
    const pcx = p.x, pcy = p.y - 35;
    for (const c of this.list) {
      if (!this.world.isLoadedNear(c.x, c.y, R + 6)) continue;            // su trozo de mundo no está: se queda como está hasta que vuelva
      let near = Infinity;
      for (const s of c.touch.parts) near = Math.min(near, Math.hypot(Math.max(0, Math.abs(s.x - pcx) - 7), Math.max(0, Math.abs(s.y - pcy) - 35)));
      // Solo corriendo se las patea; andando o agachado se pasa sin tocarlas (la bola sí se empuja andando)
      const low = (p.crouch ?? 0) >= 0.3;
      if (near <= 1 && c.mode === 'crawl' && p.run && !low && Math.hypot(p.vx, p.vy) > 8) {
        this.toBall(c, p.vx * CRITTER_PUSH * 1.2, Math.min(p.vy, 0) * 0.5 - 50);
      } else if (c.mode === 'crawl') this.crawl(c, dt, near, pcx, pcy);
      if (c.mode === 'ball') {
        this.roll(c, dt);
        if (!low) this.kick(c, p, pcx, pcy);
        // Espera un rato quieta; con el jugador encima, no se abre
        if (c.still > c.wait && near > CRITTER_FLEE_DIST && !this.open(c, p)) c.still = c.wait - 0.5;
      } else if (c.mode === 'open' && (c.t += dt) >= OPEN) {
        c.mode = 'crawl'; c.t = 0; c.curl = 0; c.think = 0.4; c.goal = c.speed = 0;
      }
      this.pose(c);
      if (c.wound.leak(dt, 1 - c.life / CRITTER_LIFE)) this.onBleed?.(c.x, c.y + 3, 0, 0, 0);
    }
  }

  private crawl(c: Critter, dt: number, near: number, pcx: number, pcy: number) {
    const m = c.path[MID];
    if (!this.held(m)) { this.toBall(c, 0, 20); return; }
    if (near < CRITTER_FLEE_DIST) {
      if (c.flee <= 0) {
        // Hacia el lado de la superficie que le aleja del jugador
        const want = -m.ny * (m.x - pcx) + m.nx * (m.y - pcy) >= 0 ? 1 : -1;
        if (want !== c.dir) this.flip(c);
        // En el techo, del susto a veces se suelta
        if (m.ny > 0.6 && hash3(this.seed, Math.floor(this.time * 3), 3) < CRITTER_CEILING_DROP) { this.toBall(c, 0, 20); return; }
      }
      c.flee = 1.5;
    }
    c.flee -= dt; c.think -= dt;
    if (c.flee > 0) c.goal = CRITTER_FLEE_SPEED;
    else if (c.think <= 0) {
      // Andar un buen trecho, pararse, y a veces darse la vuelta
      const stop = c.goal > 0 && Math.random() < 0.5;
      c.goal = stop ? 0 : CRITTER_SPEED * (0.8 + Math.random() * 0.6);
      if (!stop && Math.random() < 0.25) this.flip(c);
      c.think = stop ? 0.5 + Math.random() * 1.8 : 2 + Math.random() * 5;
    }
    c.speed += (c.goal - c.speed) * (1 - Math.exp(-dt / 0.14));
    if (c.speed < 0.3 && c.goal === 0) c.speed = 0;
    if (!this.advance(c, c.speed * dt)) this.flip(c);
    c.walk += c.speed * dt;
  }

  // ── Dibujo ──
  /** Pone una placa en su píxel. Se redondea lo que se aparta del centro del cuerpo, no su sitio en el mundo: así todas pasan de
   *  píxel a la vez y no bailan entre ellas */
  private put(c: Critter, p: Under, x: number, y: number, a: number) {
    p.dx = hold(p.dx, x - c.x); p.dy = hold(p.dy, y - c.y);
    p.sprite.position.set(c.ox + p.dx, c.oy + p.dy);
    p.sprite.scale.x = c.dir;
    p.sprite.rotation = a;
    p.rot.apply();
  }

  private pose(c: Critter) {
    const flat = c.mode !== 'ball';
    // Al abrirse, primero se pone derecha y luego se estira
    const u = c.mode === 'open' ? c.t / OPEN : 0;
    const shut = c.mode === 'ball' ? smooth01(c.curl) : c.mode === 'open' ? 1 - smooth01((u - 0.4) / 0.6) : 0;
    const mid = flat ? this.rest(c, 0, 6) : null, up = mid ? Math.atan2(mid.nx, -mid.ny) : 0;
    if (c.mode === 'open') {
      c.turn = up + (c.from - up) * (1 - smooth01(u / 0.5));
      const k = smooth01(u * 2);
      c.x += (mid!.x + mid!.nx * R - c.x) * k; c.y += (mid!.y + mid!.ny * R - c.y) * k;
    } else if (c.mode === 'crawl') { c.x = mid!.x + mid!.nx * 7; c.y = mid!.y + mid!.ny * 7; }

    const T = c.touch;
    if (flat) this.chain(c);
    c.ox = hold(c.ox, c.x); c.oy = hold(c.oy, c.y);
    c.plates.forEach((p, i) => {
      const d = PLATES[i];
      let x = 0, y = 0, a = 0;
      if (flat) {
        x = p.x; y = p.y;
        a = p.a;
      } else {
        // Las placas tal como estaban al enrollarse, girando con la bola
        const w = c.turn - c.from, cs = Math.cos(w), sn = Math.sin(w);
        x = c.x + p.rx * cs - p.ry * sn; y = c.y + p.rx * sn + p.ry * cs; a = p.a + w;
      }
      if (shut > 0) {
        const b = c.turn + c.dir * WRAP[i], out = R + 0.5 - d.h;
        x += (c.x + Math.sin(b) * out - x) * shut; y += (c.y - Math.cos(b) * out - y) * shut;
        a += (b - a) * shut;
      }
      p.x = x; p.y = y;
      this.put(c, p, x, y, a);
      const t = T.parts[i];
      if (shut > 0.5) { t.x = c.x; t.y = c.y; t.r = R; } else { t.x = x + Math.sin(a) * d.h * 0.45; t.y = y - Math.cos(a) * d.h * 0.45; t.r = d.h * 0.5; }
    });
    c.unders.forEach((u, i) => {
      const last = i === PLATES.length - 1, p = c.plates[i], q = c.plates[last ? i : i + 1];
      u.sprite.visible = !last || shut > 0.6;
      if (!u.sprite.visible) return;
      const b = c.turn + c.dir * (WRAP[i] + Math.PI / 7), out = R - PLATES[UNDER[i]].h;
      let x = (p.x + q.x) / 2, y = (p.y + q.y) / 2, a = (p.sprite.rotation + q.sprite.rotation) / 2;
      x += (c.x + Math.sin(b) * out - x) * shut; y += (c.y - Math.cos(b) * out - y) * shut; a += (b - a) * shut;
      this.put(c, u, x, y, a);
    });
    T.x = c.x; T.y = c.y;
    if (c.mode === 'crawl') { T.vx = -mid!.ny * c.dir * c.speed; T.vy = mid!.nx * c.dir * c.speed; } else { T.vx = c.vx; T.vy = c.vy; }

    for (const f of c.feet) {
      f.sprite.visible = shut < 0.1;
      if (!f.sprite.visible) continue;
      // Tres cuartos del ciclo apoyada (se queda atrás según avanza el cuerpo) y uno en el aire, volviendo hacia delante
      const k = c.walk / CYCLE + 1 - f.phase, q = k - Math.floor(k), swing = q > 0.75;
      const s = c.plates[f.plate].s + (f.far ? 1.5 : 0) + (swing ? -2.25 + (q - 0.75) * 18 : 2.25 - q * 6);
      const g = this.spot(c, s), l = Math.hypot(g.nx, g.ny) || 1, lift = swing ? 1.5 : 0.5;
      f.sprite.position.set(Math.floor(g.x + (g.nx / l) * lift), Math.floor(g.y + (g.ny / l) * lift));
      // Dos píxeles, a lo largo de la pata
      const tall = Math.abs(g.ny) > Math.abs(g.nx);
      f.sprite.scale.set(tall ? 1 : 2, tall ? 2 : 1);
      if (tall ? g.ny < 0 : g.nx < 0) f.sprite.position[tall ? 'y' : 'x'] -= 1;
    }
  }
}
