import { bleed } from './blood';
import { Assets, Container, type Graphics, Sprite, Texture } from 'pixi.js';
import { World } from '../world/world';
import { isSolid } from '../world/tiles';
import { RotSprite, prepare } from '../render/rotsprite';
import { hashSeq, rnd } from '../util/random';
import { clamp, smooth01 } from '../util/math';
import type { BodyState } from './character/bodyState';
import type { Toucher } from './props';
import type { Nest } from './nests';
import type { NestHole } from './nest/shape';
import { Wound, type Hinge, type Morgue } from './corpse';
import { funnel, shade, type Way } from './nest/throat';
import { Slime, dry, strand, type Strand } from './nest/slime';
import { edge, march, type Spot } from './contour';
import { BUG_MEAT, BABY_AWAY, BABY_AIR, BABY_FLEE, BABY_FLY, BABY_LIFE, BABY_LIFT, BABY_OUT, BABY_ROAM, BABY_SCARE, BABY_SPEED, BABY_WALK, BEETLE_BLOOD, CRITTER_GRAVITY, NEST_BABIES, NEST_BABIES_OUT, NEST_LIP, NEST_OUT, NEST_SHY } from '../config';

// Las crías de coleóptero, hechas mirando avispas. No exploran. Viven dentro; por turnos, unas pocas (NEST_BABIES_OUT) se
// cuelan por un agujero, casi siempre de los pequeños: la cabeza primero, a apretones, con babas. Reptan por la piel del nido (cross) hasta
// otro agujero o hasta el contorno, y por él corretean a arreones (crawl). La mitad del
// tiempo vuelan (fly) como sus padres: pesan, cuelgan de las alas y les cuesta. Antes de despegar bombean el abdomen; en el aire dan vueltas pequeñas y
// torcidas, con las patas colgando a tientas; se posan a plomo y se meten las alas a empujones de abdomen. Como las avispas: arrastran el abdomen meneándolo contra el nido y,
// paradas, lo bombean para respirar, lo sacuden a ráfagas, se limpian la cabeza con las patas de delante, dan un golpe de alas o mastican la
// carne. Andan como sus padres (step, dart): seis patas en dos trípodes, a carreritas y parándose en seco. La baba solo sale con ellas del agujero. Nunca boca abajo ni por donde no caben. Si se acerca el personaje, echan a volar. Un golpe las lanza por
// el aire; donde caen se agarran. Todo mirando a la derecha, en px respecto al centro del tórax; m = 1 derecha, -1 izquierda.

interface Part { tex: string; w: number; h: number; px: number; py: number }                       // px, py = punto del que gira, en su imagen
const PART = {
  body: { tex: 'body', w: 9, h: 9, px: 4.5, py: 4.5 }, gaster: { tex: 'body', w: 9, h: 9, px: 7.5, py: 3 }, head: { tex: 'head', w: 11, h: 9, px: 1.5, py: 3.5 },
  wing: { tex: 'wing', w: 21, h: 8, px: 19, py: 4.5 },
  front: { tex: 'front_leg', w: 4, h: 7, px: 2, py: 0.5 }, back: { tex: 'back_leg', w: 5, h: 6, px: 4, py: 0.5 },
} satisfies Record<string, Part>;
type PartName = keyof typeof PART;
/** Dónde se enganchan las piezas. El abdomen son tres anillos, cada uno cuelga del anterior (RING); el último casi no asoma hasta que lo saca */
const WAIST = { x: -3, y: -0.5 }, RING = { x: -6, y: 2 }, NECK = { x: 3, y: -2 }, HINGE = { x: 1.5, y: -4.5 };
/** Patas, tres por lado: su cadera (metida en el cuerpo), hacia dónde va el pie en el dibujo, dónde pisa (px por delante del centro), y con qué trípode da el paso */
const LEGS: { part: PartName; x: number; y: number; foot: [number, number]; home: number; trio: number; far: boolean }[] = [true, false].flatMap((far) => {
  const s = far ? 2 : 0, back: [number, number] = [-1.5, 5];
  return [
    { part: 'back' as const, x: -3 + s, y: 1.5, foot: back, home: -7 + s, trio: far ? 1 : 0, far },
    { part: 'back' as const, x: 0 + s, y: 2, foot: back, home: -1.5 + s, trio: far ? 0 : 1, far },
    { part: 'front' as const, x: 2 + s, y: 1.5, foot: [0, 6] as [number, number], home: 5 + s, trio: far ? 1 : 0, far },
  ];
});
const FAR_TINT = 0x8c8078, RING_TINT = [0xe8dcd8, 0xcdbdb8, 0xa08a86], STAND = 7;      // y del centro del tórax al suelo
const STEP = 1.5, MID = 10, POINTS = 2 * MID + 3;        // el camino: separación, qué punto cae bajo el centro y cuántos se guardan
const DROOP = 0.55, COCK = 1.3, UP = 3;                                // lo que le cae el abdomen y lo que lo levanta como mucho, y lo que se separa de la roca (px)
const STRIDE = 6, SWING = 0.06, RADIUS = 6;               // lo que avanza cada paso (px) y lo que dura con la pata en el aire (s)
const LEAN = 1.05;                                       // la cuesta más empinada por la que andan (radianes)
const DEEP = 32, PEEK = -4, REACH = 105;                 // px bajo el borde a los que ya no se ve, a los que asoma la cabeza, y lo más largo que cruza por la piel
const SMALL = 0.85;                                      // de cada vez que pasa por un agujero, cuántas por uno pequeño

/** den: dentro, sin verse. cross: por la piel del nido, saliendo de un agujero o yendo a uno. crawl: por el contorno. fly: volando. air: por los aires de un golpe */
type Mode = 'den' | 'cross' | 'crawl' | 'fly' | 'air';
/** Lo que hace parada */
type Act = 'look' | 'pump' | 'shake' | 'groom' | 'chew' | 'flick' | 'warm' | 'tuck';       // (warm: antes de volar; tuck: recién posada)
const ACTS: [Act, number, readonly [number, number]][] = [['look', 1, [0.5, 1.3]], ['pump', 1.5, [1.4, 2.8]], ['shake', 1.1, [0.8, 1.5]], ['groom', 1.2, [1.2, 2.4]], ['chew', 1.4, [1.2, 2.2]], ['flick', 0.7, [0.5, 0.9]]];
/** Un trecho por la piel del nido: de dónde sale, hacia dónde y cuánto mide. a, b = los agujeros de cada punta; path = el contorno en el que acaba */
interface Route { x: number; y: number; ux: number; uy: number; l: number; a: Way | null; b: Way | null; path: Spot[] | null; end: number }

/** Vuelo: el centro de la vuelta (y su velocidad), a dónde va, los radios (y los que quiere), por dónde va la vuelta y a qué velocidad (y la que
 *  quiere), lo torcida que está; next = s hasta cambiar de idea; left = s de vuelo; away = apartándose del personaje; land = dónde se posa */
interface Flight { cx: number; cy: number; vx: number; vy: number; gx: number; gy: number; rx: number; ry: number; wx: number; wy: number; turn: number; w: number; ww: number; tilt: number; next: number; left: number; away: boolean; land: { x: number; y: number } | null }

/** Dónde pisa una pata, en px a lo largo del camino (como `walk`): de dónde a dónde da el paso, y cuánto lleva (1 = apoyada) */
interface Foot { at: number; from: number; to: number; t: number }

interface Piece { r: RotSprite; dx: number; dy: number }
interface Baby {
  life: number; wound: Wound;
  nest: Nest; view: Container; touch: Toucher; mode: Mode; t: number;                       // t = s en este modo
  left: number; stuck: number;                           // s que le quedan fuera, y las veces seguidas que no ha podido seguir
  route: Route | null; s: number; wait: number; back: boolean;                              // por dónde cruza, px que lleva, s asomada, y si se vuelve adentro
  mask: Graphics | null; way: Way | null; strands: (Strand & { px: number; py: number; hang?: number })[];      // hang = le cuelga del vientre, y s que le quedan
  act: Act; actT: number;
  flight: Flight | null; warm: number; bout: number; wx: number; wy: number; still: number; tip: number; wings: number; beat: number;    // warm = s que le quedan para despegar; bout = y para que le toque volar otra vez; still = s que lleva sin apartarse de (wx, wy); tip = lo que saca el último anillo; wings = cuánto baten (0..1), y por dónde va el aleteo
  path: Spot[]; off: number; m: number;                  // el camino, de la cola a la cabeza, lo avanzado hacia el punto siguiente (0..1), y hacia dónde anda
  speed: number; goal: number; think: number; flee: number; shy: number; walk: number; time: number; seed: number;
  x: number; y: number; vx: number; vy: number; a: number; spin: number; fly: number;           // centro, su velocidad en el aire, giro del cuerpo, y s en el aire
  ex: number; ey: number;                                // lo que le falta para estar en su sitio, recién caída
  ox: number; oy: number;                                // el píxel en el que se dibuja
  nod: number; belly: number; bv: number; feet: Foot[]; trio: number; gm: number; dip: number; dv: number; tilt: number; tv: number; peer: number; pump: number; open: number; paw: number;       // cabeza, abdomen, pies (y a qué trípode le toca, y hacia dónde miraba), lo que bota y cabecea el cuerpo sobre las patas, hacia dónde mira, bombeo, alas y patas en la cara
  up: number; cock: number;                              // lo que se separa de la roca en un rincón, y lo que levanta el abdomen para no meterlo en ella
  body: Piece; rings: Piece[]; wing: Piece; blur: Piece[]; head: Piece; legs: Piece[];
}

const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
const ease = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);
/** Redondea sin dudar entre dos píxeles */
const hold = (cur: number, v: number) => (Math.abs(v - cur) > 0.65 ? Math.round(v) : cur);

export class Brood {
  readonly container = new Container();
  /** Dónde se apuntan, para que las noten los props */
  touchers: Toucher[] = [];
  /** Los agujeros que se abren a su paso (Nests.lips) */
  lips: number[][] = [];
  /** Los muertos (los lleva Beetles) */
  morgue!: Morgue;
  /** Cuántas has matado ya de cada nido */
  private dead = new Map<number, number>();
  private loose: Baby['strands'] = [];
  private list: Baby[] = [];
  private settled = new Set<Nest>();
  private slime = new Slime((x, y) => this.solid(x, y));

  private constructor(private world: World, private seed: number, private tex: Record<string, Texture>) {}

  static async create(world: World, seed: number): Promise<Brood> {
    const tex: Record<string, Texture> = {};
    await Promise.all([...new Set(Object.values(PART).map((p) => p.tex))].map(async (n) => { const t = tex[n] = await Assets.load<Texture>(`./assets/critters/choleropteran_baby_${n}.png`); t.source.scaleMode = 'nearest'; }));
    for (const [k, p] of Object.entries(PART)) prepare(`baby:${k}`, tex[p.tex], p.px / p.w, p.py / p.h);
    return new Brood(world, seed, tex);
  }

  /** Lo macizo para ellas. Las repisas (losas) son fondo: pasan por delante; si no, se quedaban encajadas entre una y el nido */
  private solid = (x: number, y: number) => isSolid(this.world.getTile(x, y)) || this.world.inHouse(x, y);
  private march(q: Spot, dir: number) { return this.world.isLoadedNear(q.x, q.y, STEP * 2) ? march(q, dir, STEP, this.solid) : null; }

  /** El camino de un cuerpo entero con el centro en q. null = no cabe */
  private lay(q: Spot, dir: number): Spot[] | null {
    const path = [q];
    for (let i = 0; i < MID; i++) { const p = this.march(path[0], -dir); if (!p) return null; path.unshift(p); }
    while (path.length < POINTS) { const p = this.march(path[path.length - 1], dir); if (!p) return null; path.push(p); }
    return path;
  }

  /** Avanza por el contorno. false = no puede seguir */
  private advance(b: Baby, dist: number): boolean {
    b.off += dist / STEP;
    while (b.off >= 1) {
      const p = this.march(b.path[POINTS - 1], b.m), old = b.path[POINTS - 3];
      if (!p || Math.hypot(p.x - old.x, p.y - old.y) < 0.6) { b.off = 0.99; return false; }
      b.path.push(p); b.path.shift(); b.off -= 1;
    }
    return true;
  }

  private flip(b: Baby) {
    b.path.reverse(); b.m = -b.m; b.off = 2 - b.off; b.speed = 0; b.shy = 0.5;
    b.nod = -b.nod;
    this.advance(b, 0);
  }

  /** El punto del contorno a s px del centro, hacia la cabeza */
  private spot(b: Baby, s: number): Spot {
    const k = clamp(s / STEP + MID + b.off, 0, POINTS - 1.001), i = Math.floor(k), f = k - i, p = b.path[i], q = b.path[i + 1];
    return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, nx: p.nx + (q.nx - p.nx) * f, ny: p.ny + (q.ny - p.ny) * f };
  }

  /** Dónde va el cuerpo: sobre la media de lo que pisa, sin copiar cada bache */
  private rest(b: Baby) {
    let x = 0, y = 0;
    for (let k = -2; k <= 2; k++) { const p = this.spot(b, k * 3); x += p.x / 5; y += p.y / 5; }
    const p = this.spot(b, -7), q = this.spot(b, 7), l = Math.hypot(q.x - p.x, q.y - p.y);
    const mid = this.spot(b, 0), nx = l < 2 ? mid.nx : (q.y - p.y) / l * b.m, ny = l < 2 ? mid.ny : -(q.x - p.x) / l * b.m;
    return { x: x + nx * STAND, y: y + ny * STAND, a: Math.atan2(nx, -ny) };
  }

  /** ¿Cae en la roca el punto (x, y) del cuerpo, puesto en (cx, cy) con giro a? */
  private inside(b: Baby, cx: number, cy: number, a: number, x: number, y: number) {
    const c = Math.cos(a), s = Math.sin(a);
    return this.solid(cx + b.m * x * c - y * s, cy + b.m * x * s + y * c);
  }

  /** Lo que se tiene que separar para no meter el cuerpo ni la cabeza en la roca. Más de UP = no cabe */
  private room(b: Baby, q: { x: number; y: number; a: number }) {
    const nx = Math.sin(q.a), ny = -Math.cos(q.a);
    let u = 0;
    for (; u <= UP; u++) if (![[0, 3], [-3, 0], [5, 1], [11, 0], [9, -4], [12, 4]].some(([x, y]) => this.inside(b, q.x + nx * u, q.y + ny * u, q.a, x, y))) break;
    return u;
  }

  /** Hasta dónde le cae el abdomen: por su peso, hasta apoyarlo. Si la roca sube, lo levanta */
  private raise(b: Baby) {
    for (let r = -DROOP; r < COCK; r += 0.1) {
      const c = Math.cos(r), s = Math.sin(r);
      if (![[-4, 4], [-9, 5], [-14, 2], [-15, -4], [-17, 3]].some(([x, y]) => this.inside(b, b.x, b.y, b.a, WAIST.x + x * c - y * s, WAIST.y + x * s + y * c))) return r;
    }
    return COCK;
  }

  /** ¿Puede estar ahí? Ni muy empinado ni estrecho */
  private fits(b: Baby) { const q = this.rest(b); return Math.abs(q.a) < LEAN && this.room(b, q) <= 1; }

  /** ¿Hay algo de carne por donde andar alrededor? (ni una punta suelta ni un rincón con roca encima) */
  private roomy(q: Spot) {
    let n = 0;
    for (const dir of [-1, 1]) {
      let s: Spot | null = q, steep = 0;
      for (let i = 0; i < 30 && steep < 5; i++) { s = this.march(s, dir); if (!s) break; steep = -s.ny < Math.cos(LEAN) || this.solid(s.x + s.nx * 15, s.y + s.ny * 15) ? steep + 1 : 0; n++; }
    }
    return n * STEP > 50;
  }

  // ── Aparecer y desaparecer ──
  private age = 0;
  /** seen = se está viendo el nido: entonces están todas dentro y van saliendo (si no, aparecerían de la nada) */
  private settle(n: Nest, seen: boolean): boolean {
    const { x0, x1, y, h } = n.im;
    for (const x of [x0 - 60, (x0 + x1) / 2, x1 + 60]) if (!this.world.isLoaded(x, y) || !this.world.isLoaded(x, y + h * 0.6)) return false;
    const r = (k: number) => hashSeq(this.seed ^ 0x2bab, n.cell, k), many = NEST_BABIES[0] + Math.floor(r(0) * (NEST_BABIES[1] - NEST_BABIES[0] + 1));
    for (let i = this.dead.get(n.cell) ?? 0; i < many; i++) {
      const b = this.build(n);
      // Al llegar ya hay un par fuera
      for (let t = 0; !seen && t < 8 && i < NEST_BABIES_OUT - 1 && b.mode === 'den'; t++) {
        const at = this.stand(b, x0 + (x1 - x0) * (i + r(i * 8 + t + 1)) / (NEST_BABIES_OUT - 1));
        if (!at) continue;
        b.x = at.x; b.y = at.y; b.a = at.a;
        this.go(b, 'crawl'); b.view.visible = true; b.left = rnd(4, BABY_OUT[1]);
      }
      if (b.mode === 'den') this.hide(b);
    }
    return true;
  }

  private go(b: Baby, m: Mode) { b.mode = m; b.t = 0; b.still = 0; b.wx = b.x; b.wy = b.y; if (m === 'crawl') b.bout = rnd(BABY_WALK[0], BABY_WALK[1]); }
  private hide(b: Baby) {
    this.go(b, 'den'); this.cover(b, null);
    b.strands = b.strands.filter((s) => s.hang === undefined);             // (el hilo que llevaba se va con ella; los del borde se quedan y se secan)
    for (const s of b.strands) s.on = false;
    b.view.visible = false; b.route = b.flight = null; b.wings = 0; b.left = rnd(2, 14); b.vx = b.vy = b.speed = b.goal = 0; b.flee = 0; b.back = false;
    b.touch.vx = b.touch.vy = 0; b.touch.y = b.touch.parts[0].y = -1e7;
  }

  /** ¿Está alguna pasando por ese agujero? */
  uses(h: NestHole) { return this.list.some((b) => b.route && (b.route.a?.hole === h || b.route.b?.hole === h)); }
  /** Cuántas hay fuera en ese nido */
  outside(n: Nest) { let k = 0; for (const b of this.list) if (b.nest === n && b.mode !== 'den') k++; return k; }

  /** Lo más alto del nido en esa x */
  private above(n: Nest, x: number): Spot | null {
    let y = n.im.y - 6;
    for (const end = y + n.im.h; !this.solid(x, y); y++) if (y > end) return null;
    return edge(x, y, 0, -1, this.solid);
  }

  /** De pie en lo alto del nido en esa x, si ahí se puede (deja puesto su camino) */
  private stand(b: Baby, x: number) {
    const q = this.above(b.nest, x), path = q && this.roomy(q) && this.lay(q, b.m);
    if (!path) return null;
    b.path = path; b.off = 0;
    return this.fits(b) ? { ...this.rest(b), path } : null;
  }

  private build(nest: Nest): Baby {
    const view = new Container();
    const piece = (name: PartName, tint = 0xffffff): Piece => {
      const p = PART[name], s = new Sprite(this.tex[p.tex]);
      s.tint = tint;
      return { r: new RotSprite(s, `baby:${name}`, this.tex[p.tex], p.px / p.w, p.py / p.h).bleeds(BEETLE_BLOOD), dx: 1e6, dy: 1e6 };
    };
    const legs = LEGS.map((l) => piece(l.part, l.far ? FAR_TINT : 0xffffff)), body = piece('body'), rings = RING_TINT.map((t) => piece('gaster', t)), wing = piece('wing'), blur = [0, 1, 2].map(() => piece('wing')), head = piece('head');
    // De atrás adelante: las patas del otro lado, el abdomen, las de este, el tórax, las alas por encima de todo el lomo, y la cabeza
    LEGS.forEach((l, i) => { if (l.far) view.addChild(legs[i].r.sprite); });
    view.addChild(rings[2].r.sprite, rings[1].r.sprite, rings[0].r.sprite);
    LEGS.forEach((l, i) => { if (!l.far) view.addChild(legs[i].r.sprite); });
    view.addChild(body.r.sprite, ...blur.map((w) => w.r.sprite), wing.r.sprite, head.r.sprite);
    const b: Baby = {
      life: BABY_LIFE, wound: new Wound(),
      nest, view, touch: { x: 0, y: 0, vx: 0, vy: 0, parts: [{ x: 0, y: 0, r: RADIUS }] }, mode: 'den', t: 0, left: 0, stuck: 0, route: null, s: 0, wait: 0, back: false, mask: null, way: null, strands: [],
      act: 'look', actT: 0, flight: null, warm: 0, bout: rnd(2, 5), wx: 0, wy: 0, still: 0, tip: 0, wings: 0, beat: rnd(0, 6), path: [], off: 0, m: Math.random() < 0.5 ? 1 : -1,
      speed: 0, goal: 0, think: rnd(0, 2), flee: 0, shy: 0, walk: rnd(0, 20), time: rnd(0, 100), seed: rnd(0, 6.283),
      x: 0, y: 0, vx: 0, vy: 0, a: 0, spin: 0, fly: 0, ex: 0, ey: 0, ox: 1e6, oy: 1e6, nod: 0, belly: 0, bv: 0, feet: LEGS.map((l) => ({ at: l.home, from: l.home, to: l.home, t: 1 })), trio: 0, gm: 0, dip: 0, dv: 0, tilt: 0, tv: 0, peer: 0, pump: 0, open: 0, paw: 0, up: 0, cock: 0, body, rings, wing, blur, head, legs,
    };
    view.visible = false;
    this.container.addChild(view, this.slime.view); this.list.push(b); this.touchers.push(b.touch);          // (la baba, por encima)
    return b;
  }

  private pieces(b: Baby) { return [b.body, ...b.rings, b.wing, ...b.blur, b.head, ...b.legs].map((p) => p.r); }
  private remove(b: Baby) {
    this.cover(b, null);
    for (const r of this.pieces(b)) r.dispose();
    b.view.destroy({ children: true });
    this.list.splice(this.list.indexOf(b), 1);
    this.touchers.splice(this.touchers.indexOf(b.touch), 1);
  }

  /** adults = los adultos a la vista en un nido; busy = si uno está pasando por ese agujero */
  update(dt: number, placed: Iterable<Nest>, cx: number, viewW: number, p: BodyState, adults: (n: Nest) => number, busy: (h: NestHole) => boolean) {
    const here = new Set(placed);
    this.age += dt;
    for (const n of here) if (!this.settled.has(n) && this.settle(n, this.age > 1 && n.im.x1 > cx - viewW / 2 - 40 && n.im.x0 < cx + viewW / 2 + 40)) this.settled.add(n);
    for (const n of this.settled) if (!here.has(n)) this.settled.delete(n);
    this.lips = [];
    for (const b of [...this.list]) {
      if (!here.has(b.nest)) { this.remove(b); continue; }
      if (Math.abs(b.nest.x - cx) >= viewW * 0.5 + 400) continue;             // (lejos de la vista se quedan como están)
      b.time += dt; b.t += dt; b.still += dt;
      if (Math.hypot(b.x - b.wx, b.y - b.wy) > 16) { b.wx = b.x; b.wy = b.y; b.still = 0; }
      if (b.mode === 'den') {
        if ((b.left -= dt) > 0) continue;
        const out = this.outside(b.nest);
        if (out >= NEST_BABIES_OUT || out + adults(b.nest) >= NEST_OUT) { b.left = rnd(1, 4); continue; }
        this.leave(b, p, busy);
        if ((b.mode as Mode) === 'den') continue;
      } else if (b.mode === 'air') this.fall(b, dt);
      else if (b.mode === 'cross') this.cross(b, dt, p);
      else if (b.mode === 'fly') this.fly(b, dt, p);
      else {
        if ((b.left -= dt) > 0) this.crawl(b, dt, p);
        // Ya es hora (o no tiene por dónde seguir): si hay un agujero a mano, a casa; si no, vuela a donde lo haya
        else if (b.t < 0.6 || Math.random() > dt * 5 || !this.home(b, p, busy)) this.crawl(b, dt, p);
      }
      if ((b.mode as Mode) === 'den') continue;
      this.pose(b);
      if (!b.mask && b.wound.leak(dt, 1 - b.life / BABY_LIFE)) this.morgue.onBleed?.(b.x, b.y + 3, 0, 0, 0);
    }
    for (const b of this.list) {
      if (b.mode !== 'den') for (const s of b.strands) {
        const e = s.px < -8 ? this.tail(b, s.px, s.py) : this.at(b, s.px, s.py); s.bx = e.x; s.by = e.y;
        if (s.hang === undefined) continue;
        // Al entrar en un agujero se mete con ella: se ve lo mismo que de su cuerpo, y se pierde en lo oscuro
        const h = this.at(b, -3, 5), R = b.route, k = R?.b ? R.l - b.s : 99;
        s.way = k < 26 ? R!.b : null; s.dim = smooth01((k + 14) / 22);
        s.ex += h.x - s.x; s.ey += h.y - s.y; s.x = h.x; s.y = h.y;
        if ((s.hang -= dt) < 0) s.on = false;
      }
      if (b.strands.length) b.strands = b.strands.filter((s) => !dry(s));
    }
    this.loose = this.loose.filter((s) => !dry(s));
    this.slime.update(dt, [...this.list.flatMap((b) => b.strands), ...this.loose]);
  }

  // ── Los agujeros y la piel ──
  /** Un trecho por la piel de (x, y) a (x1, y1), si es todo carne desde los mismos pies (nada de cruzar por el aire), sin otros agujeros y no muy en vertical */
  private track(n: Nest, x: number, y: number, x1: number, y1: number, a: NestHole | null, b: NestHole | null): Route | null {
    const l = Math.hypot(x1 - x, y1 - y), ux = (x1 - x) / l, uy = (y1 - y) / l, { im } = n;
    if (l < (b && a ? 46 : 14) || l > REACH || Math.abs(uy) > 0.95) return null;
    for (let s = a ? a.r + 4 : STAND + 3; s < l - (b ? b.r + 4 : STAND + 3); s += 4) {
      const px = x + ux * s, py = y + uy * s, X = Math.floor(px) - im.x, Y = Math.floor(py) - im.y;
      if (X < 0 || Y < 0 || X >= im.w || Y >= im.h || im.tiles[Y * im.w + X] !== 2) return null;
      for (const h of [...im.holes, ...im.small, ...im.full]) if (h !== a && h !== b && Math.hypot(h.x - px, h.y - py) < h.r + 7) return null;
    }
    return { x, y, ux, uy, l, a: a && { hole: a, dx: ux, dy: uy }, b: b && { hole: b, dx: -ux, dy: -uy }, path: null, end: 0 };
  }

  /** Los agujeros por los que puede pasar ahora, en el orden en que los prueba */
  private doors(n: Nest, p: BodyState, busy: (h: NestHole) => boolean) {
    const free = (l: NestHole[]) => l.filter((h) => !busy(h) && !this.uses(h) && Math.hypot(h.x - p.x, h.y - p.y + 35) > NEST_SHY).sort(() => Math.random() - 0.5);
    const small = free(n.im.small), big = free(n.im.holes);
    return Math.random() < SMALL ? [...small, ...big] : [...big, ...small];
  }

  /** Sale por un agujero, hacia otro o hacia el contorno */
  private leave(b: Baby, p: BodyState, busy: (h: NestHole) => boolean) {
    b.left = rnd(0.3, 0.8);
    const all = this.doors(b.nest, p, busy);
    for (const h of all.slice(0, 3)) {
      let r: Route | null = null;
      if (Math.random() < 0.2) for (const o of all) if (o !== h && (r = this.track(b.nest, h.x, h.y, o.x, o.y, h, o))) break;
      for (let i = 0; i < 4 && !r; i++) {
        const x = h.x + (Math.random() < 0.5 ? -1 : 1) * rnd(8, 90);
        b.m = Math.sign(x - h.x);
        const at = this.stand(b, x);
        if (!at || this.list.some((o) => o.mode === 'crawl' && Math.hypot(o.x - at.x, o.y - at.y) < 30)) continue;
        if ((r = this.track(b.nest, h.x, h.y, at.x, at.y, h, null))) { r.path = at.path; r.end = at.a; }
      }
      if (!r) continue;
      b.m = Math.sign(r.ux) || 1; b.a = Math.atan2(r.uy * b.m, Math.abs(r.ux)); b.s = -DEEP; b.wait = rnd(0.5, 1.4);
      b.belly = b.bv = b.cock = b.up = b.nod = b.pump = b.open = b.paw = b.speed = 0;
      this.set(b, r); b.x = r.x - r.ux * DEEP; b.y = r.y - r.uy * DEEP; b.view.visible = true; this.cover(b, r.a);
      return;
    }
  }

  /** De vuelta por el agujero que tenga a mano. false = ninguno */
  private home(b: Baby, p: BodyState, busy: (h: NestHole) => boolean) {
    for (const h of this.doors(b.nest, p, busy)) {
      const r = this.track(b.nest, b.x, b.y, h.x, h.y, null, h);
      if (!r) continue;
      if (Math.sign(r.ux) !== b.m && r.ux) { b.m = -b.m; b.nod = -b.nod; }
      b.s = 0; b.wait = 0; this.set(b, r);
      return true;
    }
    return false;
  }
  private set(b: Baby, r: Route) { b.route = r; b.back = false; b.goal = BABY_SPEED * 0.7; b.think = rnd(0.4, 1.2); this.go(b, 'cross'); }

  /** Cruzando un agujero solo se ve lo que cae en él, y lo que queda de él hacia fuera */
  private cover(b: Baby, w: Way | null) {
    if (w === b.way) return;
    if (b.mask) { b.view.mask = null; b.mask.destroy(); b.mask = null; }
    b.way = w;
    if (!w) { shade(this.pieces(b), null); return; }
    b.view.addChild(b.mask = funnel(w)); b.view.mask = b.mask;
  }

  /** Por la piel del nido. En los agujeros, a apretones: empuja, se queda, empuja */
  private cross(b: Baby, dt: number, p: BodyState) {
    const R = b.route!, x = b.x, y = b.y, near = Math.hypot(b.x - p.x, b.y - p.y + 35) < NEST_SHY * 0.8;
    const ka = R.a ? b.s : 99, kb = R.b ? R.l - b.s : 99, k = Math.min(ka, kb), door = ka < kb ? R.a : R.b;      // lo que está fuera del agujero de cada punta
    b.think -= dt; b.actT += dt; b.flee -= dt;
    if (near) { if (R.a && b.s < 12) b.back = true; b.flee = 0.6; }
    let v: number;
    if (b.back) v = -80;
    else if (R.a && b.s >= PEEK && b.wait > 0) { v = 0; b.wait -= dt; b.act = 'look'; }                     // la cabeza fuera: se queda mirando
    else if (k < 17) { const u = Math.sin(b.t * 5.2 + b.seed); v = b.flee > 0 ? 70 : 34 * Math.max(0, u) * (1.15 + 0.35 * Math.sin(b.t * 1.7)); b.act = 'look'; }
    else {
      if (b.flee > 0) b.goal = BABY_FLEE;
      else if (b.think <= 0) this.dart(b);
      v = b.goal;
    }
    const was = b.speed;
    b.speed += (v - b.speed) * ease(dt, k < 17 ? 0.05 : 0.03);
    b.s += b.speed * dt; b.walk += b.speed * dt;
    const end = R.b ? R.l + DEEP : R.l;
    if (b.s <= -DEEP && b.speed < 0 || R.b && b.s >= end) { this.hide(b); return; }
    if (b.s >= end) {
      b.path = R.path!; b.off = 0; b.route = null; this.cover(b, null); b.ex = b.ey = b.up = 0; b.stuck = 0; b.left = rnd(BABY_OUT[0], BABY_OUT[1]); b.think = rnd(0.3, 1); b.goal = 0; b.act = 'flick'; b.actT = 0;
      this.go(b, 'crawl');
      return;
    }
    const q = Math.min(1, b.t / 0.25);                                     // (viniendo del contorno, se acuesta sobre la piel poco a poco)
    b.x = R.x + R.ux * b.s; b.y = R.y + R.uy * b.s;
    const along = Math.atan2(R.uy * b.m, Math.abs(R.ux)), goal = R.path ? along + wrap(R.end - along) * smooth01((b.s - R.l + 14) / 14) : along;
    b.a += wrap(goal - b.a) * ease(dt, R.a ? 0.05 : 0.05 + 0.1 * (1 - q));
    this.cover(b, k < 26 ? door : null);
    if (b.mask) {
      const h = door!.hole, wide = Math.exp(-((k / 10) ** 2));
      if (wide > 0.02) { this.lips.push([h.x, h.y, h.r, wide * NEST_LIP * 1.3]); b.mask.scale.set(1 + wide * NEST_LIP * 1.3 / h.r); }
      // Al salir, lo que cruza el borde viene pegado, y se lleva un hilo colgando del vientre un rato. De fuera no sale baba
      if (door === R.a && k > 13 && !b.back && !b.strands.some((s) => s.hang !== undefined)) {
        const g = this.at(b, -3, 5), e = this.tail(b, -14, 5);
        b.strands.push({ ...strand(g.x, g.y, e.x, e.y, rnd(24, 34), null), px: -14, py: 5, hang: rnd(1.5, 3.5) });
      }
      if (door === R.a && b.strands.length < 4 && !b.back) for (const [i, [px, py]] of [[6, 2], [-3, -5], [-9, 5], [-14, 4]].entries()) {
        const e = this.at(b, px, py), out = (e.x - h.x) * door!.dx + (e.y - h.y) * door!.dy;
        if (b.strands.some((s) => s.px === px) || Math.abs(out - h.r) > 2) continue;
        const up = i % 2 ? 0.8 : -0.8, c = Math.cos(up), n = Math.sin(up), rx = door!.dx * c - door!.dy * n, ry = door!.dy * c + door!.dx * n;
        b.strands.push({ ...strand(h.x + rx * h.r, h.y + ry * h.r, e.x, e.y, rnd(10, 19), door), px, py });
      }
      if (door === R.b && k < -8) for (const s of b.strands) s.on = false;
    }
    b.vx = (b.x - x) / dt; b.vy = (b.y - y) / dt; b.cock += (0 - b.cock) * ease(dt, 0.1);
    this.soft(b, dt, (b.speed - was) / dt);
  }

  /** Un punto de su cuerpo, en el mundo */
  private at(b: Baby, x: number, y: number) { const c = Math.cos(b.a), s = Math.sin(b.a); return { x: b.x + b.m * x * c - y * s, y: b.y + b.m * x * s + y * c }; }

  /** Y uno del abdomen, que se mueve por su cuenta */
  private tail(b: Baby, x: number, y: number) { const a = b.belly * 1.1 + b.cock, c = Math.cos(a), s = Math.sin(a), X = x - WAIST.x, Y = y - WAIST.y; return this.at(b, WAIST.x + X * c - Y * s, WAIST.y + X * s + Y * c); }

  // ── Andar ──
  /** Una carrerita, y se para en seco: casi siempre un instante, a veces a hacer algo */
  private dart(b: Baby) {
    if (b.goal > 0) { if (Math.random() < 0.14) this.pause(b); else { b.goal = 0; b.act = 'look'; b.actT = 0; b.think = rnd(0.05, 0.22); } b.peer = rnd(-0.3, 0.35); b.tv += 1.1; }
    else { b.goal = BABY_SPEED * rnd(0.65, 1.25); b.think = rnd(0.18, 0.6); b.tv -= rnd(0.3, 1.2); }
  }

  /** Se para a hacer algo de avispa */
  private pause(b: Baby) {
    let q = Math.random() * ACTS.reduce((n, a) => n + a[1], 0);
    const [act, , time] = ACTS.find((a) => (q -= a[1]) < 0) ?? ACTS[0];
    b.goal = 0; b.act = act; b.actT = 0; b.think = rnd(time[0], time[1]);
  }

  private crawl(b: Baby, dt: number, p: BodyState) {
    b.think -= dt; b.flee -= dt; b.shy -= dt; b.actT += dt;
    if (b.warm > 0) { b.goal = 0; b.act = 'warm'; b.think = 1; if ((b.warm -= dt) <= 0) { this.takeoff(b); return; } }
    const mid = this.spot(b, 0), way = Math.sign(-mid.ny * b.m) || b.m;     // hacia qué lado de la pantalla va
    const dx = b.x - p.x, near = Math.hypot(Math.max(0, Math.abs(dx) - 7), Math.max(0, Math.abs(b.y - (p.y - 35)) - 35));
    if (near < BABY_SCARE && b.t > 0.4) { this.takeoff(b); return; }
    if (near < BABY_SCARE) {
      if (b.shy <= 0 && way * dx < 0) this.flip(b);
      b.flee = rnd(0.6, 1.1); b.left = Math.min(b.left, 0.4);
    }
    // No se alejan del nido
    const roam = b.left > 0 ? BABY_ROAM : -20, out = b.x < b.nest.im.x0 - roam ? 1 : b.x > b.nest.im.x1 + roam ? -1 : 0;
    const low = b.y > b.nest.im.y + b.nest.im.h + BABY_ROAM && mid.nx * b.m > 0.3;              // (tampoco pared abajo)
    if ((out && way !== out || low) && b.shy <= 0 && b.flee <= 0) this.flip(b);
    // Si se topa con otra, se para a esperar o se da la vuelta
    if (b.speed > 4 && b.shy <= 0 && b.flee <= 0) {
      const fx = -mid.ny * b.m, fy = mid.nx * b.m;
      if (this.list.some((o) => o !== b && o.mode === 'crawl' && Math.hypot(o.x - b.x, o.y - b.y) < 24 && (o.x - b.x) * fx + (o.y - b.y) * fy > 8)) {
        if (Math.random() < 0.5) this.pause(b); else this.flip(b);
        b.shy = rnd(1.5, 3);
      }
    }
    if (b.flee > 0) { b.goal = BABY_FLEE; b.think = Math.min(b.think, 0.2); }
    else if (b.think <= 0) {
      if (b.goal === 0) {
        if (b.t > b.bout || b.stuck >= 2 || b.still > 3.5) { this.pause(b); b.act = 'warm'; b.warm = b.t > b.bout ? rnd(0.9, 1.6) : 0.5; return; }
        if (Math.random() < 0.1) this.flip(b);
      }
      this.dart(b);
    }
    const was = b.speed;
    b.speed += (b.goal - b.speed) * ease(dt, 0.03);
    if (b.goal === 0 && b.speed < 0.5) b.speed = 0;
    const path = [...b.path], off = b.off, lean = Math.abs(this.rest(b).a);
    let q = this.rest(b), room = this.room(b, q);
    if (b.speed > 0) {
      const tight = room, ok = this.advance(b, b.speed * dt);
      if (ok) { q = this.rest(b); room = this.room(b, q); }
      // Ni boca abajo ni donde no cabe: si por ahí va a peor, no da ese paso
      if (!ok || Math.abs(q.a) > LEAN && Math.abs(q.a) > lean || room > 1 && room > tight) {
        b.path = path; b.off = off; b.stuck++; this.flip(b); b.goal = 0; b.act = 'look'; b.think = rnd(0.6, 1.8);
        q = this.rest(b); room = this.room(b, q);
      }
    }
    b.walk += b.speed * dt;
    if (b.speed > 20) b.stuck = Math.max(0, b.stuck - dt * 2);
    const x = b.x, y = b.y;
    b.up += (Math.min(room, UP) - b.up) * ease(dt, room > b.up ? 0.03 : 0.12);
    q.x += Math.sin(q.a) * b.up; q.y -= Math.cos(q.a) * b.up;
    b.ex *= Math.exp(-dt / 0.07); b.ey *= Math.exp(-dt / 0.07);
    b.x = q.x + b.ex; b.y = q.y + b.ey;
    b.a += wrap(q.a - b.a) * ease(dt, 0.06);
    b.vx = (b.x - x) / dt; b.vy = (b.y - y) / dt;
    const cock = this.raise(b);
    b.cock += (cock - b.cock) * ease(dt, cock > b.cock ? 0.04 : 0.2);
    this.soft(b, dt, (b.speed - was) / dt);
  }

  // ── Volar ──
  /** ¿Se puede ir volando de a a b sin tocar nada? */
  private free(ax: number, ay: number, bx: number, by: number) {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 7);
    for (let i = 0; i <= n; i++) { const x = ax + (bx - ax) * i / (n || 1), y = ay + (by - ay) * i / (n || 1); for (const [ox, oy] of [[0, 0], [-10, 0], [10, 0], [0, -9], [0, 9]]) if (!this.world.isLoaded(x + ox, y + oy) || this.solid(x + ox, y + oy)) return false; }
    return true;
  }

  private takeoff(b: Baby) {
    const o = this.wayOut(b.x, b.y), l = Math.hypot(o.x - b.x, o.y - b.y) || 1, open = this.free(b.x + Math.sin(b.a) * 12, b.y - Math.cos(b.a) * 12, b.x + Math.sin(b.a) * 22, b.y - Math.cos(b.a) * 22 - 14);
    const nx = open ? Math.sin(b.a) : (o.x - b.x) / l, ny = open ? -Math.cos(b.a) : (o.y - b.y) / l;
    b.flight = { cx: b.x + nx * 12, cy: b.y + ny * 12 - 5, vx: 0, vy: 0, gx: b.x + nx * 20, gy: b.y + ny * 20 - 16, rx: 0, ry: 0, wx: 7, wy: 4, turn: rnd(0, 6.28), w: 0, ww: (Math.random() < 0.5 ? -1 : 1) * rnd(2.6, 3.4), tilt: rnd(-0.4, 0.4), next: rnd(0.7, 1.2), left: rnd(BABY_FLY[0], BABY_FLY[1]), away: false, land: null };
    b.vx = nx * 18; b.vy = ny * 18 - 14; b.speed = b.goal = 0; b.flee = 0; b.warm = b.still = 0; b.up = b.ex = b.ey = 0; b.stuck = 0; b.a = wrap(b.a);
    this.go(b, 'fly');
  }

  /** Como los padres: pesa, acelera poco y cuelga. Va persiguiendo sin llegar del todo a un punto que da vueltas pequeñas; sube a duras penas y baja de golpe */
  private fly(b: Baby, dt: number, p: BodyState) {
    const F = b.flight!, { x0, x1 } = b.nest.im, hx = p.x, hy = p.y - 40, shy = (x: number, y: number) => Math.hypot(x - hx, y - hy) < BABY_AWAY;
    F.next -= dt; F.left -= dt; b.left -= dt; b.actT += dt;
    // A su bola: si el personaje se le echa encima, se aparta
    if (shy(b.x, b.y) && !F.away) { F.away = true; F.land = null; F.next = 0; } else if (!shy(b.x, b.y)) F.away = false;
    let top = BABY_AIR, over = false;
    if (F.land) {
      // Se pone encima, y baja casi a plomo
      over = Math.abs(b.x - F.land.x) < 8;
      F.gx = F.land.x; F.gy = F.land.y - (over ? 0 : 20); F.wx = 2; F.wy = 1;
      if (Math.hypot(b.x - F.land.x, b.y - F.land.y) < 5) {
        const x = b.x, y = b.y, v = b.vy, at = this.stand(b, F.land.x);
        if (at) {
          b.flight = null; b.ex = x - at.x; b.ey = y - at.y; b.up = 0; b.vx = b.vy = 0; b.think = rnd(1.5, 2); b.goal = b.speed = 0; b.act = 'tuck'; b.actT = 0;
          b.bv -= clamp(v, 0, 60) * 0.05;                                      // el vientre llega después
          this.go(b, 'crawl');
          return;
        }
        F.land = null;
      } else if (F.next < -5 || b.still > 3) { F.land = null; F.next = 0; b.still = 0; }
    } else if (F.next <= 0) {
      F.next = rnd(2, 4.5); F.wx = rnd(9, 17); F.wy = rnd(4, 8); F.ww = Math.sign(F.ww) * rnd(2.6, 3.8) * (Math.random() < 0.25 ? -1 : 1); F.tilt = rnd(-0.6, 0.6);
      const tired = F.left <= 0 || b.left <= 0;
      let found = false;
      for (let i = 0; i < 6; i++) {
        const x = tired ? clamp(F.cx + rnd(-70, 70), x0, x1) : clamp(F.cx + rnd(-80, 80), x0 - BABY_ROAM, x1 + BABY_ROAM), q = this.above(b.nest, x), g = q?.y ?? this.ground(x, F.cy);
        if (g === null) continue;
        if (tired) {
          // Se posa donde tenga un agujero a mano (y si no lo encuentra en un buen rato, donde pueda)
          const at = this.stand(b, x);
          if (at && !shy(at.x, at.y) && this.free(F.cx, F.cy, at.x, at.y - 20) && (b.left > 0 || F.left < -14 || [...b.nest.im.small, ...b.nest.im.holes].some((h) => this.track(b.nest, at.x, at.y, h.x, h.y, null, h)))) { F.land = { x: at.x, y: at.y }; F.next = 0; break; }
        } else { const y = g - rnd(22, 62); if (!shy(x, y) && !(F.away && Math.sign(x - b.x) !== Math.sign(b.x - hx)) && this.free(F.cx, F.cy, x, y)) { F.gx = x; F.gy = y; found = true; break; } }
      }
      // Metida en un rincón: sale por donde más hueco haya
      if (!F.land && !found && (b.still > 1.5 || !tired)) { const o = this.wayOut(b.x, b.y); F.gx = o.x; F.gy = o.y; F.next = 1; }
    }
    // El centro de la vuelta, a la deriva hacia donde va
    const gx = F.gx, gy = F.gy, d = Math.hypot(gx - F.cx, gy - F.cy) || 1, drift = Math.min(over ? 34 : BABY_AIR * 0.7, d * 1.8);
    F.vx += ((gx - F.cx) / d * drift - F.vx) * ease(dt, 0.4); F.vy += ((gy - F.cy) / d * drift - F.vy) * ease(dt, 0.4);
    F.cx += F.vx * dt; F.cy += F.vy * dt;
    F.rx += (F.wx - F.rx) * ease(dt, 0.6); F.ry += (F.wy - F.ry) * ease(dt, 0.6); F.w += (F.ww - F.w) * ease(dt, 0.5); F.turn += F.w * (1 + 0.3 * Math.sin(b.time * 1.3 + b.seed)) * dt;
    const c = Math.cos(F.tilt), s = Math.sin(F.tilt), ox = Math.cos(F.turn) * F.rx, oy = Math.sin(F.turn) * F.ry, tx = F.cx + ox * c - oy * s, ty = F.cy + ox * s + oy * c;
    // Y el cuerpo detrás. Hacia arriba le cuesta más que hacia abajo
    let wx = F.vx + (tx - b.x) * 5, wy = F.vy + (ty - b.y) * 5;
    const l = Math.hypot(wx, wy), A = BABY_LIFT;
    if (l > top) { wx *= top / l; wy *= top / l; }
    const ax = clamp((wx - b.vx) * 5, -A, A), ay = clamp((wy - b.vy) * 5, -A * 0.75, A);
    b.vx += ax * dt; b.vy += ay * dt;
    b.x += b.vx * dt; b.y += b.vy * dt;
    for (let i = 0; i < 4; i++) {
      let nx = 0, ny = 0;
      for (let q = 0; q < 12; q++) { const C = Math.cos(q * 0.5236), S = Math.sin(q * 0.5236); if (this.solid(b.x + C * 8, b.y + S * 8)) { nx -= C; ny -= S; } }
      const l = Math.hypot(nx, ny);
      if (l < 0.01 || F.land && Math.hypot(b.x - F.land.x, b.y - F.land.y) < 12) break;
      nx /= l; ny /= l; b.x += nx; b.y += ny; F.cx += nx * 1.5; F.cy += ny * 1.5;
      const v = b.vx * nx + b.vy * ny; if (v < 0) { b.vx -= v * nx; b.vy -= v * ny; }
    }
    // Mira hacia donde va
    const look = gx - F.cx;
    b.shy -= dt;
    if (Math.abs(look) > 24 && Math.sign(look) !== b.m && b.shy <= 0) { b.m = -b.m; b.shy = 1.2; }
    // Cuelga de las alas: morro arriba parada, más tumbada cuanto más corre
    const fwd = clamp(b.vx * b.m / BABY_AIR, -0.5, 1), goal = over && b.t > 1 ? -0.12 * b.m : (-0.55 + 0.3 * fwd + 0.05 * Math.sin(b.time * 2.3 + b.seed)) * b.m;
    b.a += wrap(goal - b.a) * ease(dt, 0.16);
    b.cock += (0 - b.cock) * ease(dt, 0.1);
    this.soft(b, dt, ax * b.m * 0.6);
  }

  /** El punto más lejano al que se llega en línea recta, mejor hacia arriba */
  private wayOut(x: number, y: number) {
    let best = -1, at = { x, y: y - 20 };
    for (let q = 0; q < 16; q++) {
      const c = Math.cos(q * Math.PI / 8), s = Math.sin(q * Math.PI / 8);
      let d = 0;
      while (d < 70 && ![[0, 0], [-s * 6, c * 6], [s * 6, -c * 6]].some(([ox, oy]) => this.solid(x + c * (d + 8) + ox, y + s * (d + 8) + oy))) d += 4;
      const v = d * (1.3 - 0.5 * s);
      if (v > best) { best = v; at = { x: x + c * Math.max(0, d - 8), y: y + s * Math.max(0, d - 8) }; }
    }
    return at;
  }

  /** El suelo debajo de (x, y) */
  private ground(x: number, y: number) { for (let g = y; g < y + 260; g += 4) if (this.solid(x, g)) return g; return null; }

  /** Los pasos, como los de los padres: los pies se clavan donde pisan, y cuando un trípode se ha quedado atrás da el paso entero de golpe. El cuerpo
   *  va encima sobre un muelle: bota con cada paso y cabecea al arrancar y al pararse */
  private step(b: Baby, dt: number) {
    if (b.gm !== b.m) { b.gm = b.m; b.feet.forEach((f, i) => { f.from = f.at = b.walk - clamp(f.at - b.walk, -9, 9); f.to = b.walk + LEGS[i].home; f.t = 0; }); }
    const run = Math.abs(b.speed) > 4, dir = Math.sign(b.speed);
    if (b.feet.every((f) => f.t >= 1)) for (const g of [b.trio, 1 - b.trio]) {
      const off = Math.max(...LEGS.map((l, i) => { const d = b.walk + l.home - b.feet[i].at; return l.trio !== g ? -99 : run ? d * dir : Math.abs(d); }));
      if (off < (run ? STRIDE * 0.3 : 1.5)) continue;
      LEGS.forEach((l, i) => { if (l.trio === g) { const f = b.feet[i]; f.from = f.at; f.to = b.walk + l.home + (run ? dir * STRIDE * 0.55 : 0); f.t = 0; } });
      b.trio = 1 - g; b.dv += 9; b.tv += g ? 0.7 : -0.7;
      break;
    }
    for (const f of b.feet) if (f.t < 1) { f.t = Math.min(1, f.t + dt / SWING); f.at = f.from + (f.to - f.from) * smooth01(f.t); }
    b.dv += (-b.dip * 420 - b.dv * 19) * dt; b.dip = clamp(b.dip + b.dv * dt, -1.2, 1.2);
    b.tv += (-b.tilt * 300 - b.tv * 17) * dt; b.tilt = clamp(b.tilt + b.tv * dt, -0.16, 0.16);
  }

  /** Lo blando: el abdomen llega tarde, se arrastra meneándose y, parada, hace lo que toque */
  private soft(b: Baby, dt: number, push: number) {
    const w = b.time, flies = b.mode === 'fly', idle = b.goal === 0 && b.speed < 6 && b.mode !== 'air' && !flies, t = b.actT, act = idle ? b.act : null, on = smooth01(t / 0.25) * smooth01(b.think / 0.3), fast = b.mode === 'air';
    // Sacudida de avispa: tres ráfagas cortas del abdomen contra el nido
    const burst = act === 'shake' ? on * Math.max(0, Math.sin(t * 6)) * Math.sin(t * 44) : 0, heave = act === 'tuck' ? on * Math.max(0, Math.sin(t * 7.5)) : 0;
    const wag = 0.14 * clamp(b.speed / 15, 0, 1) * Math.sin(b.walk / STRIDE * Math.PI * 0.8) + 0.05 * Math.sin(w * 2.1 + b.seed);
    b.bv += ((wag + burst * 0.16 + heave * 0.2 + (fast ? -0.5 : flies ? -0.34 : 0) - b.belly) * (flies ? 110 : 300) - b.bv * (flies ? 12 : 24) - clamp(push, -900, 900) * 0.008) * dt;
    b.belly = clamp(b.belly + b.bv * dt, -0.6, 0.45);
    // Bombeo: los anillos se estiran y se recogen, unas cuantas veces seguidas; en un agujero, para empujar
    const squeeze = b.mask ? 0.5 + 0.5 * Math.sin(b.t * 5.2 + b.seed + 1.2) : act === 'pump' ? on * (0.5 - 0.5 * Math.cos(t * 6)) : act === 'warm' ? 0.5 - 0.5 * Math.cos(t * (7 + 2 * Math.min(t, 1.5))) : 0.12 + 0.12 * Math.sin(w * 3 + b.seed);
    b.pump += (squeeze - b.pump) * ease(dt, 0.07);
    // El último anillo sale y entra, despacio y a su aire
    const poke = act === 'pump' || act === 'warm' ? 1 - squeeze : act === 'shake' ? on : flies || act === 'chew' ? 0.45 + 0.45 * Math.sin(w * 1.7 + b.seed) : 0;
    b.tip += (poke - b.tip) * ease(dt, 0.14);
    const nod = act === 'chew' ? on * (0.44 + 0.09 * Math.sin(t * 9)) : act === 'groom' ? on * (0.3 + 0.07 * Math.sin(t * 8)) : act === 'look' || b.mask ? b.peer + 0.12 * Math.sin(w * 2.6 + b.seed) : b.peer * 0.4;
    b.nod += (nod - b.nod) * ease(dt, 0.05);
    b.paw += ((act === 'groom' ? on : 0) - b.paw) * ease(dt, 0.08);
    const open = act === 'flick' ? on * 0.06 : act === 'warm' ? 0.24 * smooth01(t / 1.2) + 0.03 * Math.sin(w * 38) : act === 'tuck' ? 0.34 * (1 - smooth01((t - 0.2) / 1.3)) + 0.05 * heave : fast ? 0.32 + 0.08 * Math.sin(w * 40) : 0;
    b.open += (open - b.open) * ease(dt, 0.05);
    b.wings += ((flies ? 1 : act === 'flick' ? 0.6 * on : 0) - b.wings) * ease(dt, flies ? 0.1 : 0.08); b.beat += dt * 150;
    if (b.mode === 'crawl' || b.mode === 'cross') this.step(b, dt); else { b.gm = 0; b.dip *= Math.exp(-dt / 0.1); b.tilt *= Math.exp(-dt / 0.1); b.dv = b.tv = 0; }
  }

  // ── Por los aires ──
  /** Un golpe en (x, y): si hay una cría ahí, sale despedida (por la piel del nido, solo echa a correr). Devuelve de dónde sangra, o si la ha matado */
  hitAt(x: number, y: number, dx: number, dy: number, force: number, power: number): { x: number; y: number } | 'dead' | null {
    for (const b of this.list) {
      if (!b.view.visible || Math.hypot(b.x - x, b.y - y) > 14) continue;
      const R = b.route;
      if (R && Math.min(R.a ? b.s : 99, R.b ? R.l - b.s : 99) < 8) continue;
      if ((b.life -= power) <= 0) { if (!b.mask) { this.die(b, x, y, dx, dy, force); return 'dead'; } b.life = 0.1; }           // (a medio salir de un agujero, no)
      b.wound.open(power);
      if (R) { b.flee = 1.5; b.bv -= dx * b.m * 9; }
      else {
        this.go(b, 'air'); b.flight = null; b.fly = 0; b.speed = b.goal = 0;
        b.warm = 0; b.vx = dx * force * 0.8; b.vy = dy * force * 0.4 - 75;
        b.spin = Math.sign(dx || b.m) * rnd(2.5, 4.5); b.bv -= dx * b.m * 9;
      }
      return bleed(this.pieces(b), x, y, dx, dy, 0.5);
    }
    return null;
  }

  /** Muere: como sus padres, floja y encogiéndose (corpse.ts) */
  private die(b: Baby, x: number, y: number, dx: number, dy: number, force: number) {
    this.dead.set(b.nest.cell, (this.dead.get(b.nest.cell) ?? 0) + 1);
    this.cover(b, null); b.route = null;
    for (const s of b.strands) s.on = false;
    this.loose.push(...b.strands);
    this.list.splice(this.list.indexOf(b), 1);
    for (const w of b.blur) w.r.sprite.visible = false;
    b.wing.r.sprite.alpha = 1;
    const limbs = [b.body, ...b.rings, b.head, b.wing, ...b.legs].map((p, i) => ({ r: p.r, mass: [2, 1.6, 1.4, 1, 1.4, 0.4][i] ?? 0.3 }));
    const to = (a: number, i: number, ax: number, ay: number, min: number, max: number, rest: number): Hinge => ({ a, b: i, ax, ay, bx: 0, by: 0, min, max, rest });
    const hinges = [to(0, 1, WAIST.x, WAIST.y, -0.7, 0.6, -0.3), to(1, 2, RING.x, RING.y, -0.5, 0.4, -0.35), to(2, 3, -1.5, 0.5, -0.4, 0.4, -0.3), to(0, 4, NECK.x, NECK.y, -0.5, 0.8, 0.45), to(0, 5, HINGE.x, HINGE.y, -0.3, 1, 0.1),
      ...LEGS.map((l, i) => to(0, 6 + i, l.x, l.y, -1.3, 1.3, l.part === 'front' ? 0.9 : -0.8))];
    this.morgue.take({ view: b.view, touch: b.touch, m: b.m, limbs, hinges, vx: b.vx * 0.3, vy: b.vy * 0.3, meat: BUG_MEAT.baby }, x, y, dx, dy, force, 0.95);
  }

  private fall(b: Baby, dt: number) {
    b.fly += dt;
    const n = clamp(Math.ceil(Math.hypot(b.vx, b.vy) * dt / 2), 1, 10), h = dt / n;
    let touch = false;
    for (let k = 0; k < n; k++) {
      b.vy = Math.min(b.vy + CRITTER_GRAVITY * h, 560);
      b.x += b.vx * h; b.y += b.vy * h; b.a += b.spin * h;
      for (let i = 0; i < 4; i++) {
        let nx = 0, ny = 0;
        for (let q = 0; q < 12; q++) { const c = Math.cos(q * 0.5236), s = Math.sin(q * 0.5236); if (this.solid(b.x + c * RADIUS, b.y + s * RADIUS)) { nx -= c; ny -= s; } }
        const l = Math.hypot(nx, ny);
        if (l < 0.01) break;
        nx /= l; ny /= l; touch = true;
        b.x += nx * 0.8; b.y += ny * 0.8;
        const v = b.vx * nx + b.vy * ny;
        if (v < 0) { b.vx -= 1.35 * v * nx; b.vy -= 1.35 * v * ny; const t = b.vx * -ny + b.vy * nx; b.vx -= t * -ny * 0.25; b.vy -= t * nx * 0.25; b.spin = b.spin * 0.6 + t / RADIUS * 0.4; }
      }
    }
    this.soft(b, dt, 0);
    if (b.fly > 0.5 && b.left > 0 && Math.random() < dt * 3 && !this.solid(b.x, b.y - 14)) { b.a = wrap(b.a); this.takeoff(b); return; }        // se rehace en el aire
    if (b.fly > 2) { b.a = wrap(b.a); this.takeoff(b); return; }
    if (touch && b.fly > 0.25 && Math.hypot(b.vx, b.vy) < 70) this.grab(b);
  }

  /** Se agarra a lo que tenga más cerca, si ahí puede estar. Si pasan los segundos y no hay nada mejor, donde sea */
  private grab(b: Baby) {
    let best: Spot | null = null, far = 18;
    for (let q = 0; q < 24; q++) {
      const c = Math.cos(q * Math.PI / 12), s = Math.sin(q * Math.PI / 12);
      for (let d = 0; d < far; d++) if (this.solid(b.x + c * d, b.y + s * d)) { if (d > 0) { far = d; best = edge(b.x + c * d, b.y + s * d, -c, -s, this.solid); } break; }
    }
    const x = b.x, y = b.y;
    for (const m of best ? [b.m, -b.m] : []) {
      const path = this.lay(best!, m);
      if (!path) continue;
      b.path = path; b.off = 0; b.m = m;
      if (!this.fits(b) && b.fly < 3) continue;
      this.go(b, 'crawl'); b.think = rnd(0.5, 1.1); b.speed = b.goal = 0; b.flee = 0; b.up = 0; b.stuck = 0; b.left = Math.min(b.left, 5);
      const q = this.rest(b); b.ex = x - q.x; b.ey = y - q.y; b.a = wrap(b.a);
      return;
    }
  }

  // ── Dibujo ──
  /** x, y = desde el centro del cuerpo, sin girar y mirando a la derecha; a = su giro */
  private put(b: Baby, p: Piece, x: number, y: number, a: number) {
    const c = Math.cos(b.a), s = Math.sin(b.a), s1 = p.r.sprite;
    p.dx = hold(p.dx, x * b.m * c - y * s); p.dy = hold(p.dy, x * b.m * s + y * c);
    s1.position.set(b.ox + p.dx, b.oy + p.dy);
    s1.scale.x = b.m; s1.rotation = b.a + b.m * a;
    p.r.apply();
  }

  private pose(b: Baby) {
    // El cuerpo bota y cabecea sobre las patas (solo el dibujo: los pies siguen clavados)
    const { x, y, a } = b;
    b.x += Math.sin(a) * b.dip; b.y -= Math.cos(a) * b.dip; b.a += b.tilt * b.m;
    this.draw(b);
    b.x = x; b.y = y; b.a = a;
    const t = b.touch, q = t.parts[0];
    t.x = q.x = b.x; t.y = q.y = b.y; t.vx = b.vx; t.vy = b.vy;
  }

  private draw(b: Baby) {
    b.ox = hold(b.ox, b.x); b.oy = hold(b.oy, b.y);
    const c = Math.cos(b.a), s = Math.sin(b.a);
    this.put(b, b.body, 0, 0, 0);
    const a1 = b.belly * 0.6 + b.cock, a2 = b.belly * 1.5 + b.cock, long = 1 - 0.32 * b.pump, rx = RING.x * long, ry = RING.y * long;
    this.put(b, b.rings[0], WAIST.x + b.pump * 0.8, WAIST.y, a1);
    const x1 = WAIST.x + rx * Math.cos(a1) - ry * Math.sin(a1), y1 = WAIST.y + rx * Math.sin(a1) + ry * Math.cos(a1), a3 = a2 + b.belly * 0.6 - 0.12 * b.tip, k = 1.2 + 3.2 * b.tip;
    this.put(b, b.rings[1], x1, y1, a2);
    this.put(b, b.rings[2], x1 - k * Math.cos(a3) - 0.6 * Math.sin(-a3), y1 - k * Math.sin(a3) + 0.6 * Math.cos(a3), a3);
    const rest = -0.1 + b.open + Math.max(0, b.cock) * 0.8 + b.belly * 0.25, on = b.wings;
    this.put(b, b.wing, HINGE.x, HINGE.y, rest + on * (0.45 + 0.38 * Math.sin(b.beat) - rest));
    b.wing.r.sprite.alpha = 1 - 0.68 * on;
    // Batiendo, un borrón: la misma ala en otros momentos del aleteo
    b.blur.forEach((w, i) => {
      const s2 = w.r.sprite;
      s2.alpha = 0.18 * on; s2.visible = s2.alpha > 0.04;
      if (s2.visible) this.put(b, w, HINGE.x, HINGE.y, rest + on * (0.45 + 0.38 * Math.sin(b.beat - (i + 1) * 0.6) - rest));
    });
    this.put(b, b.head, NECK.x, NECK.y, b.nod);
    LEGS.forEach((l, i) => {
      const front = l.part === 'front';
      let fx = l.foot[0] + (front ? -3.5 : 3) + 0.7 * Math.sin(b.time * 9 + i * 2.1), fy = l.foot[1] - 1.5;       // de un golpe, encogidas
      if (b.mode === 'fly') { fx = l.foot[0] + (front ? 1.5 : -2.5) + 1.8 * Math.sin(b.time * 2.1 + i * 2.4) * Math.sin(b.time * 0.8 + i) - clamp(b.vx * b.m / 40, -1, 1.5); fy = l.foot[1]; }      // abiertas y colgando, a tientas
      else if (b.mode !== 'air') {
        const f = b.feet[i], ahead = f.at - b.walk, up = f.t < 1 ? 2.2 * Math.sin(f.t * Math.PI) : 0;
        if (b.mode === 'crawl') {
          const g = this.spot(b, ahead), dx = g.x + g.nx * up - b.x + b.ex, dy = g.y + g.ny * up - b.y + b.ey;
          fx = (dx * c + dy * s) * b.m - l.x; fy = -dx * s + dy * c - l.y;
        } else { fx = ahead - l.x; fy = STAND + b.dip - up - l.y; }                                   // (por la piel, pisa a lo largo de por donde va)
      }
      let a = clamp(wrap(Math.atan2(fy, fx) - Math.atan2(l.foot[1], l.foot[0])), -1.2, 1.2);
      if (front && b.paw > 0.01) a += (-1.1 + 0.22 * Math.sin(b.actT * 9 + (l.far ? Math.PI : 0)) - a) * b.paw;            // frotándose la cara, una y otra
      this.put(b, b.legs[i], l.x, l.y, a);
    });
    if (b.mask) shade(this.pieces(b), b.way);
  }
}
