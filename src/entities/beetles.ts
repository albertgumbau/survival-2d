import { bleed } from './blood';
import { Assets, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { World } from '../world/world';
import { isGround } from '../world/tiles';
import { RotSprite, prepare, rotated } from '../render/rotsprite';
import { hashSeq, rnd } from '../util/random';
import { clamp } from '../util/math';
import type { BodyState } from './character/bodyState';
import { Toucher } from './props';
import type { Nest, Nests } from './nests';
import { Brood } from './brood';
import { Morgue, Wound, type Hinge } from './corpse';
import { dye, funnel, shade } from './nest/throat';
import { Temper } from './nest/temper';
import type { Host } from './host';
import { Slime, dry, strand, type Strand } from './nest/slime';
import type { NestHole } from './nest/shape';
import { BUG_MEAT, BEETLE_BLOOD, BEETLE_LIFE, BEETLE_HUNT, LEECH, NEST_TEMPER,
  BEETLE_CELL, BEETLE_CHANCE, BEETLE_FLY_SPEED, BEETLE_FLY_TIME, BEETLE_GROUND_TIME, BEETLE_ALTITUDE, BEETLE_WALK_SPEED, BEETLE_WING_HZ,
  BEETLE_WING_SWING, BEETLE_WING_ALPHA, BEETLE_WING_BLUR, BEETLE_WOBBLE, BEETLE_SCARE, BEETLE_ACCEL, BEETLE_OUCH, NEST_BEETLES, NEST_FAR, NEST_FLY, NEST_LIP, NEST_NEAR, NEST_OUT, NEST_REST, NEST_SHY,
} from '../config';

// Coleópteros: bichos grandes que vuelan por la superficie, se posan, andan un poco y vuelven a volar.
//   - Vuelo pesado y firme, de escarabajo grande: tramos largos, giros amplios y alguna parada en el aire. El cuerpo va colgado de las
//     alas, morro arriba, y se inclina al acelerar y al frenar; el abdomen y las patas van un poco por detrás.
//   - Alas: baten tan deprisa que no se ven sueltas. Se dibujan en varios momentos del mismo aleteo a la vez, medio transparentes.
//   - Andar a trípode: tres patas apoyadas (delante y detrás de un lado, la del medio del otro) mientras las otras tres dan el paso, que
//     dura siempre lo mismo. Y a arreones: corre, se para en seco, vuelve a correr.
//   - Cada uno es de un nido (nests.ts), tres como mucho por nido. Unos se quedan rondándolo y otros exploran los alrededores y vuelven:
//     si te cruzas con uno, sigue hacia donde vuelve. Nada los deja atravesar el suelo ni la carne, salvo entrar y salir por un agujero.
//   - Salir y entrar (EXIT, ENTER): como los escarabajos que viven en galerías. Primero tantean con las patas de delante, asoman la cabeza,
//     empujan con el tórax, que es lo más ancho, y el abdomen sale después a ondas. El agujero se abre al paso del cuerpo, se queda
//     pegado con babas y luego se cierra. La mitad de las veces lo hace volando: sale de un salto con las alas abiertas, o entra en picado. Dentro solo se ve lo que cae en el agujero; por el lado por el que sale, pasa por encima del borde.
//   - No buscan pelea: si su nido se enfurece (nest/temper.ts), o si les pegas, van a por ti (stalk). Te rondan de cara, cogen impulso echándose atrás y se
//     lanzan en línea recta (charge): si te apartas, pasan de largo. Si te dan, se te enganchan al pecho, clavan el morro y chupan (cling) hasta
//     llenarse o hasta que te los sacudes. De uno en uno.
// Todo se calcula mirando a la derecha, como el dibujo, y se refleja al colocarlo (m = 1 derecha, -1 izquierda). Las medidas son
// píxeles del dibujo entero, respecto al centro del tórax.

const O = { x: 38, y: 17 };
interface Part { tex: string; w: number; h: number; px: number; py: number }                     // px, py = punto del que gira, en su imagen
const PART = {
  thorax: { tex: 'upper_body', w: 25, h: 14, px: 11, py: 7 },
  abdomen: { tex: 'lower_body', w: 29, h: 18, px: 10, py: 9 },
  head: { tex: 'head', w: 23, h: 18, px: 2, py: 8 },
  wing: { tex: 'wing', w: 46, h: 15, px: 44, py: 8 },
  upFront: { tex: 'upper_front_leg', w: 4, h: 13, px: 2, py: 1 },
  loFront: { tex: 'lower_front_leg', w: 13, h: 13, px: 1, py: 0.5 },
  upBack: { tex: 'upper_back_leg', w: 5, h: 10, px: 3.5, py: 0.5 },
  loBack: { tex: 'lower_back_leg', w: 3, h: 12, px: 1, py: 0.5 },
} satisfies Record<string, Part>;
type PartName = keyof typeof PART;
const at = (x: number, y: number) => ({ x: x - O.x, y: y - O.y });
const NECK = at(43, 19), WAIST = at(33, 19), WING = at(46, 12);
const STAND = 22;                         // del centro del tórax al suelo, de pie
const RADIUS = 12;                        // lo que ocupa en el aire al chocar con la roca

// Patas: cadera, sus dos huesos en reposo, dónde pisa de pie y dónde cuelga volando. trio = cuál de los dos trípodes
interface LegDef { up: PartName; lo: PartName; hip: { x: number; y: number }; b1: { x: number; y: number }; b2: { x: number; y: number }; home: number; air: { x: number; y: number }; belly: boolean; far: boolean; trio: number }
const leg = (kind: 0 | 1 | 2, far: boolean): LegDef => {
  const s = far ? 3 : 0;
  const trio = (kind === 1) === far ? 0 : 1;
  if (kind === 0) return { up: 'upFront', lo: 'loFront', hip: at(43.5 + s, 21), b1: { x: 0, y: 9.5 }, b2: { x: 7.5, y: 12 }, home: 14 + s, air: { x: 19 + s, y: 17 }, belly: false, far, trio };
  if (kind === 1) return { up: 'upBack', lo: 'loBack', hip: at(35.5 + s, 21), b1: { x: -2.6, y: 8.5 }, b2: { x: 0, y: 11.5 }, home: -3 + s, air: { x: -8 + s, y: 21 }, belly: false, far, trio };
  return { up: 'upBack', lo: 'loBack', hip: at(27 + s, 25), b1: { x: -2.6, y: 8.5 }, b2: { x: 0, y: 11.5 }, home: -16 + s, air: { x: -21 + s, y: 23 }, belly: true, far, trio };
};
const LEGS = [leg(0, true), leg(1, true), leg(2, true), leg(2, false), leg(1, false), leg(0, false)];
const FAR_TINT = 0x8c8078;
const STRIDE = 13, SWING = 0.06;          // lo que avanza cada paso (px) y lo que dura con la pata en el aire (s)
const HURT = 0.5;                         // lo que dura dolido tras un golpe (s)
const GHOSTS = 4;                         // en cuántos momentos del aleteo se dibuja cada ala

interface Leg {
  def: LegDef; up: Sprite; lo: Sprite; rUp: RotSprite; rLo: RotSprite;
  x: number; y: number;                   // punta de la pata, en el mundo
  sx: number; sy: number; tx: number; ty: number; t: number;   // paso: de dónde a dónde y cuánto lleva (1 = apoyada)
  ox: number; oy: number; ovx: number; ovy: number;            // volando: lo que se aparta de donde cuelga (muelle)
  ax: number; ay: number; aw: number;     // en un agujero: dónde está agarrada, en el mundo, y s que le quedan al paso
}
interface Wing { s: Sprite; r: RotSprite; far: boolean; k: number }
/** den: dentro del nido, sin verse. out: saliendo. dock: volando hacia su agujero. in: metiéndose. charge: embistiendo. cling: enganchado al personaje */
type Mode = 'charge' | 'cling' | 'fly' | 'land' | 'ground' | 'launch' | 'den' | 'out' | 'dock' | 'in';
const TUNNEL = 58, PEEK = -11, LIP = 34;  // px del centro del agujero al sitio donde ya no se ve nada de él, al de solo asomar la cabeza y al de estar posado en el borde
type Act = 'crawl' | 'feel' | 'look' | 'belly' | 'dry';
/** Un tirón: hasta dónde va (px desde el centro del agujero), en cuánto (s), cuánto se queda ahí (s, de..a) y qué hace mientras */
type Heave = readonly [k: number, dur: number, rest: readonly [number, number], act: Act];
const EXIT: Heave[] = [
  [-32, 0.7, [0, 0.1], 'crawl'], [-21, 0.6, [0.5, 1.1], 'feel'], [PEEK, 0.6, [0.4, 1], 'look'],
  [-5, 0.5, [0.1, 0.2], 'crawl'], [1, 0.6, [0.12, 0.25], 'crawl'], [13, 0.42, [0.1, 0.25], 'crawl'],                // el tórax: cuesta, cuesta... y pasa
  [18, 0.45, [0.05, 0.1], 'belly'], [24, 0.5, [0.05, 0.12], 'belly'], [LIP, 0.6, [0.6, 1.2], 'dry']];
const PEEP: Heave[] = [[-26, 0.45, [0.3, 0.7], 'crawl'], [PEEK, 0.55, [0.3, 0.7], 'look']];
const ENTER: Heave[] = [
  [LIP, 0.6, [0.35, 0.7], 'dry'], [22, 0.6, [0.4, 0.8], 'feel'], [11, 0.55, [0.08, 0.15], 'crawl'], [4, 0.6, [0.1, 0.2], 'crawl'], [-8, 0.45, [0.06, 0.12], 'crawl'],
  [-14, 0.45, [0.05, 0.1], 'belly'], [-21, 0.5, [0.05, 0.1], 'belly'], [-TUNNEL, 1.1, [0, 0], 'crawl']];
// Volando (NEST_FLY de las veces): asoma la cabeza, mira y sale ya con las alas abiertas; o entra de cabeza, sin posarse
const EXIT_FLY: Heave[] = [[-24, 0.7, [0.1, 0.3], 'crawl'], [PEEK, 0.6, [0.5, 1.1], 'look']];
const DIVE = 78;                          // lo deprisa que entra volando, de media (px/s)
/** Por dónde se sale de un agujero: la dirección que antes llega al aire libre, y a cuántos px */
interface Door { hole: NestHole; dx: number; dy: number; clear: number }
/** Un hilo de baba, y de qué punto del cuerpo cuelga (en el abdomen, si es de atrás) */
type Drool = Strand & { px: number; py: number };
interface Beetle {
  key: number; home: number; view: Container; touch: Toucher;
  x: number; y: number; vx: number; vy: number; m: number; mode: Mode; t: number;    // t = s en este modo
  time: number; seed: number;
  pitch: number; pv: number; belly: number; bv: number; nod: number; nv: number;     // inclinación, abdomen y cabeza (con su velocidad)
  gx: number; gy: number; think: number; left: number;           // volando: a dónde va, s hasta cambiar y s hasta posarse; en el suelo, s hasta irse
  hover: boolean;
  goV: number; act: number; buzz: number; nextBuzz: number;      // en el suelo: velocidad que quiere, s del arreón o la parada, y del aleteo
  wing: number; beat: number; stroke: number;                    // cuánto baten (0..1), por dónde va el aleteo, y si es de vuelo (1) o de suelo (0)
  bob: number; trio: number;
  pushX: number; pushY: number;           // lo que lo aparta un golpe (se va gastando)
  hurt: number;                           // s que le quedan doliéndose del golpe
  nest: Nest | null; of: number; slot: number;                   // su nido, si está puesto, el tramo del que es, y cuál de los suyos
  life: number; wound: Wound;
  sore: number; dare: number; aim: { x: number; y: number }; side: number; clasp: number; full: number; red: number; drip: number;      // s que le dura el enfado propio, s hasta atreverse, hacia dónde embiste, por qué lado se ha enganchado, lo agarrado que está (0..1), y la sangre que lleva
  far: boolean; spot: number; stops: number;                     // ¿explora?, a dónde va (x), y las veces que se posa antes de volver
  door: Door | null; k: number; kv: number;                      // el agujero, lo salido que va (px desde su centro) y a qué velocidad
  heaves: Heave[]; from: number; ht: number; hold: number; act2: Act; fled: boolean; airy: boolean;      // tirones que le quedan, de dónde sale el de ahora, s que lleva y s parado al acabar; airy = esta vez pasa volando
  grip: number; strands: Drool[];        // cuánto se agarra con las patas al borde (0..1)
  mask: Graphics | null; offX: number; offY: number;
  legs: Leg[]; wings: Wing[]; thorax: RotSprite; abdomen: RotSprite; head: RotSprite;
}

const between = (r: readonly number[]) => rnd(r[0], r[1]);
const ease = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);

export class Beetles {
  readonly container = new Container();
  /** Los coleópteros, tal como los notan los props */
  readonly touchers: Toucher[] = [];
  private list: Beetle[] = [];
  /** Un golpe le ha hecho sangre: en (x, y), hacia (dx, dy). power 0 = solo una gota que cae */
  onBleed: ((x: number, y: number, dx: number, dy: number, power: number) => void) | null = null;
  /** Uno lo ha matado, hacia (dx, dy) */
  onKill: ((dx: number, dy: number) => void) | null = null;
  /** Los muertos, también las crías */
  readonly morgue: Morgue;
  /** Los que ya has matado: su tramo y cuál era */
  private dead = new Set<string>();
  /** Las babas de los que han muerto, hasta que se secan */
  private loose: Drool[] = [];
  private cells = new Set<number>();
  nests: Nests | null = null;
  /** El humor de los nidos, el cuerpo al que se agarran, y los que lleva encima (se pintan delante de él) */
  readonly temper = new Temper();
  private body: Host | null = null;
  readonly clings = new Container();
  /** ¿Lleva alguno encima? */
  get clinging() { return this.clings.children.length > 1 || this.brood.clings.children.length > 0; }
  set host(h: Host) { this.body = this.brood.host = h; }
  private settled = new Set<Nest>();
  /** Lo abierto que está cada agujero (px), a qué velocidad cambia, y s que le quedan tragando */
  private lips = new Map<NestHole, { s: number; v: number; gulp: number; want: number }>();
  private doors = new WeakMap<NestHole, Door | 'none'>();
  private slime = new Slime((x, y) => this.solid(x, y));
  private started = false;
  private age = 0;

  private constructor(private world: World, private seed: number, private tex: Record<string, Texture>, private brood: Brood) {
    brood.touchers = this.touchers; brood.temper = this.temper;
    this.clings.addChild(brood.clings);
    this.morgue = brood.morgue = new Morgue(world, this.touchers, (x, y) => this.solid(x, y));
    this.morgue.onBleed = (...a) => this.onBleed?.(...a);
    this.container.addChild(this.morgue.container, brood.container);
  }

  static async create(world: World, seed: number): Promise<Beetles> {
    const tex: Record<string, Texture> = {};
    await Promise.all(Object.values(PART).map(async (p) => {
      const t = await Assets.load<Texture>(`./assets/critters/choleropteran_${p.tex}.png`);
      t.source.scaleMode = 'nearest';
      tex[p.tex] = t;
    }));
    // Lo lento, al cargar: ampliar las piezas y girar las alas (pasan por todos sus ángulos en cuanto echa a volar)
    for (const [k, p] of Object.entries(PART)) if (k !== 'wing') prepare(`beetle:${k}`, tex[p.tex], p.px / p.w, p.py / p.h);
    const w = PART.wing;
    for (let a = -1.4; a < 2; a += (Math.PI * 2) / 96) rotated('beetle:wing', tex.wing, w.px / w.w, w.py / w.h, a);
    return new Beetles(world, seed, tex, await Brood.create(world, seed));
  }

  // ── El mundo ──
  /** Las casas, macizas enteras para ellos: no entran por sus huecos */
  private solid(x: number, y: number) { return isGround(this.world.getTile(x, y)) || this.world.inHouse(x, y); }

  /** Suelo debajo de (x, y), como mucho a `max` px (si empieza dentro de roca, sube). Infinity = no hay, o no está cargado */
  private ground(x: number, y: number, max = 400): number {
    // (lo que no está cargado cuenta como roca: sin mirarlo, subiría sin fin buscando el aire)
    if (!this.world.isLoaded(x, y)) return Infinity;
    let g = Math.floor(y), i = 0;
    while (this.solid(x, g)) { if (++i > 60) return Infinity; g--; }
    const end = g + max;
    while (g < end && !this.solid(x, g)) g += 3;
    if (g >= end || !this.world.isLoaded(x, g)) return Infinity;
    for (i = 0; i < 3 && this.solid(x, g - 1); i++) g--;
    return g;
  }

  /** Lo que ocupa en el aire: tórax, cabeza y abdomen [x, y, radio], mirando a la derecha */
  private bulk(b: { m: number; pitch: number }) {
    const c = Math.cos(b.pitch), s = Math.sin(b.pitch);
    return [[0, 0, RADIUS], [19, 0, 7], [-21, 6, 8]].map(([x, y, r]) => [b.m * (x * c - y * s), x * s + y * c, r]);
  }

  /** ¿Puede ir volando en línea recta de a a b sin tocar nada? */
  private line(ax: number, ay: number, bx: number, by: number) {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 8);
    for (let i = 0; i <= n; i++) { const x = ax + (bx - ax) * i / (n || 1), y = ay + (by - ay) * i / (n || 1); for (const [ox, oy] of [[0, 0], [-15, 0], [15, 0], [0, -13], [0, 15]]) if (this.solid(x + ox, y + oy)) return false; }
    return true;
  }

  /** Altura del agua en la columna x, si la hay cerca de y */
  private water(x: number, y: number): number {
    const u = this.world.shared.uniforms, P = u.uMudPools as Float32Array;
    for (let i = 0; i < (u.uMudCount as number) * 4; i += 4) if (x > P[i] - 6 && x < P[i + 1] + 6 && y > P[i + 2] - 200 && y < P[i + 3] + 10) return P[i + 2];
    return Infinity;
  }

  /** ¿Se puede estar de pie en x? Más o menos llano, sin agua y con sitio encima. Devuelve el suelo, o null */
  private perch(x: number, y: number): number | null {
    if (this.world.houseAt(x, 30)) return null;               // en las casas, tampoco
    const g = this.ground(x, y);
    if (!isFinite(g) || !this.world.isLoaded(x, g + 20)) return null;
    for (const d of [-18, 16]) if (Math.abs(this.ground(x + d, g - 24, 60) - g) > 9) return null;
    if (this.water(x, g) < g + 2) return null;
    for (let h = 10; h <= 60; h += 10) if (this.solid(x - 20, g - h - 12) || this.solid(x + 20, g - h - 12)) return null;
    return g;
  }

  // ── Aparecer y desaparecer ──
  private sprite(name: PartName, far = false): RotSprite {
    const p = PART[name], s = new Sprite(this.tex[p.tex]);
    s.anchor.set(p.px / p.w, p.py / p.h);
    if (far) s.tint = FAR_TINT;
    return new RotSprite(s, `beetle:${name}`, this.tex[p.tex], p.px / p.w, p.py / p.h, name === 'wing' ? 96 : 192).bleeds(BEETLE_BLOOD);
  }

  /** Uno perdido, lejos de su nido. Muy de vez en cuando */
  private spawn(cell: number, viewX: number, viewW: number) {
    const h = (k: number) => hashSeq(this.seed ^ 0x3c0e, cell, k);
    if (h(1) > BEETLE_CHANCE) return;
    const x = Math.round((cell + 0.1 + h(2) * 0.8) * BEETLE_CELL), n = this.nests?.around(x);
    if (!n || this.dead.has(`${n.cell}:0`) || this.list.some((b) => b.of === n.cell)) return;             // (con el nido puesto, ya están los suyos)
    // Nunca aparece a la vista (salvo al empezar la partida): se espera a que ese sitio quede fuera de la pantalla
    if (this.started && x > viewX - 60 && x < viewX + viewW + 60) { this.cells.delete(cell); return; }
    const y = this.aloft(x);
    if (y === 'later') { this.cells.delete(cell); return; }
    if (y === null) return;
    const b = this.build(cell, x, y, h);
    b.of = n.cell; b.home = n.x; b.far = true; b.stops = 2; b.spot = x + rnd(-200, 200);
  }

  /** Altura libre para aparecer volando en x. null = ahí no se puede; 'later' = aún no está cargado */
  private aloft(x: number): number | null | 'later' {
    if (!this.world.knows(x)) return 'later';
    if (this.world.houseAt(x, 60)) return null;
    const y = this.world.surfaceHeight(x) - rnd(70, 130);
    for (const [dx, dy] of [[-80, 0], [80, 0], [-80, 90], [80, 90]]) if (!this.world.isLoaded(x + dx, y + dy)) return 'later';
    for (let k = -30; k <= 30; k += 10) if (this.solid(x + k, y) || this.solid(x, y + k)) return null;
    return y;
  }

  private build(cell: number, x: number, y: number, h: (k: number) => number): Beetle {

    const legs = LEGS.map((def): Leg => {
      const rUp = this.sprite(def.up, def.far), rLo = this.sprite(def.lo, def.far);
      return { def, up: rUp.sprite, lo: rLo.sprite, rUp, rLo, x, y, sx: x, sy: y, tx: x, ty: y, t: 1, ox: 0, oy: 0, ovx: 0, ovy: 0, ax: 0, ay: 0, aw: 0 };
    });
    const wings = [true, false].flatMap((far) => Array.from({ length: GHOSTS }, (_, k): Wing => { const r = this.sprite('wing', far); return { s: r.sprite, r, far, k }; }));
    const thorax = this.sprite('thorax'), abdomen = this.sprite('abdomen'), head = this.sprite('head');
    // De atrás adelante, como en el dibujo: lo del otro lado, el cuerpo, las patas y el ala de este lado, y la cabeza
    const view = new Container();
    for (const L of legs) if (L.def.far) view.addChild(L.lo, L.up);
    for (const w of wings) if (w.far) view.addChild(w.s);
    view.addChild(abdomen.sprite);
    for (const L of legs) if (!L.def.far) view.addChild(L.lo, L.up);
    view.addChild(thorax.sprite);
    for (const w of wings) if (!w.far) view.addChild(w.s);
    view.addChild(head.sprite);
    const b: Beetle = {
      key: cell, home: x, view, touch: { x, y, vx: 0, vy: 0, parts: [{ x, y, r: RADIUS }, ...legs.map(() => ({ x, y, r: 3 }))] },
      x, y, vx: 0, vy: 0, m: h(4) < 0.5 ? 1 : -1, mode: 'fly', t: 0, time: h(5) * 100, seed: h(6) * 6.283,
      pitch: -0.3, pv: 0, belly: 0, bv: 0, nod: 0, nv: 0, gx: x, gy: y, think: 0, left: between(BEETLE_FLY_TIME) * h(7), hover: false,
      goV: 0, act: 0, buzz: 0, nextBuzz: 1, wing: 1, beat: h(8) * 6.283, stroke: 1, bob: 0, trio: 0, pushX: 0, pushY: 0, hurt: 0,
      nest: null, of: NaN, slot: 0, life: BEETLE_LIFE, wound: new Wound(), sore: 0, dare: rnd(0.4, 1.2), aim: { x: 1, y: 0 }, side: 1, clasp: 0, full: 0, red: 0, drip: 0, far: false, spot: x, stops: 0, door: null, k: 0, kv: 0, heaves: [], from: 0, ht: 0, hold: 0, act2: 'crawl', airy: false, fled: false, grip: 0, strands: [], mask: null, offX: 0, offY: 0, legs, wings, thorax, abdomen, head,
    };
    this.container.addChild(view, this.slime.view);          // (las babas, siempre por encima)
    this.list.push(b);
    this.touchers.push(b.touch);
    return b;
  }

  /** Los de un nido que acaba de ponerse: empiezan dentro, y van saliendo */
  private settle(n: Nest) {
    const stray = this.list.find((b) => !b.nest && b.of === n.cell);              // (el que andaba perdido era uno de los suyos)
    if (stray) stray.nest = n;
    const many = n.holes.length ? Math.min(NEST_BEETLES, 2 + Math.floor(hashSeq(this.seed ^ 0x51e7, n.cell, 1) * (NEST_BEETLES - 1))) : 0;
    for (let i = stray ? 1 : 0; i < many; i++) {
      if (this.dead.has(`${n.cell}:${i}`)) continue;
      const h = (k: number) => hashSeq(this.seed ^ 0x51e7, n.cell * 8 + i, k), b = this.build(NaN, n.x, n.im.y, h);
      b.nest = n; b.of = n.cell; b.slot = i; b.home = n.x; b.far = i === 0 || i === 2 && h(10) < 0.5;           // uno explora seguro, otro ronda seguro
      this.hide(b);
      b.left = 0.5 + i * 3 + h(9) * 3;
    }
  }

  private remove(b: Beetle) {
    this.unmask(b);
    for (const r of [b.thorax, b.abdomen, b.head, ...b.legs.flatMap((L) => [L.rUp, L.rLo])]) r.dispose();
    b.view.destroy({ children: true });
    this.list.splice(this.list.indexOf(b), 1);
    this.touchers.splice(this.touchers.indexOf(b.touch), 1);
    if (!b.nest) this.cells.delete(b.key);                 // su tramo puede volver a tener uno
  }

  update(dt: number, viewX: number, viewY: number, viewW: number, viewH: number, p: BodyState) {
    dt = Math.min(dt, 1 / 30);
    const cx = viewX + viewW / 2, cy = viewY + viewH / 2;
    this.body?.update(dt);
    if (this.nests) this.temper.update(dt, this.nests, p);
    for (let c = Math.floor((viewX - 300) / BEETLE_CELL); c <= Math.floor((viewX + viewW + 300) / BEETLE_CELL); c++) {
      if (this.cells.has(c)) continue;
      this.cells.add(c);
      this.spawn(c, viewX, viewW);
    }
    if (this.list.length || (this.age += dt) > 0.6) this.started = true;
    for (const n of this.nests?.placed ?? []) if (!this.settled.has(n)) { this.settled.add(n); this.settle(n); }
    for (const n of this.settled) if (!this.nests!.has(n)) this.settled.delete(n);
    for (const b of [...this.list]) {
      if (b.nest) { if (!this.settled.has(b.nest)) this.remove(b); continue; }
      if (Math.abs(b.x - cx) > viewW * 0.5 + 900 || Math.abs(b.y - cy) > viewH * 0.5 + 900 || !this.world.isLoaded(b.x - 60, b.y) || !this.world.isLoaded(b.x + 60, b.y)) this.remove(b);
    }
    for (const c of [...this.cells]) {
      if (Math.abs((c + 0.5) * BEETLE_CELL - cx) > viewW * 0.5 + 900 + BEETLE_CELL && !this.list.some((b) => b.key === c)) this.cells.delete(c);
    }
    for (const l of this.lips.values()) l.want = 0;
    for (const b of this.list) {
      if (b.nest && Math.abs(b.x - cx) > viewW * 0.5 + 500 && b.mode !== 'den') this.hide(b);      // fuera de la vista: a casa sin más
      if (b.mode === 'den') this.rest(b, dt * (this.angry(b, p) ? 8 : 1), p, Math.abs(b.home - cx) < viewW * 0.5 + 350, cx, viewW);
      else this.think(b, dt, p);
      // (el que acaba de esconderse no se coloca, y el que empieza a salir, sí: si no, se vería un instante donde estuvo antes)
      if ((b.mode as Mode) === 'den') continue;
      this.pose(b);
      if (!b.mask && b.wound.leak(dt, 1 - b.life / BEETLE_LIFE)) this.onBleed?.(b.x - b.m * rnd(0, 16), b.y + 6, 0, 0, 0);
    }
    this.morgue.update(dt, p, cx, cy, Math.max(viewW, viewH) * 0.5 + 500);
    this.brood.update(dt, this.nests?.placed ?? [], cx, viewW, p, (n) => this.about(n), (h) => this.list.some((b) => b.door?.hole === h));
    this.ooze(dt);
  }

  /** Un puñetazo a la roca en (x, y): si es carne de un nido, lo nota */
  thump(x: number, y: number) { const n = this.nests?.of(x, y); if (n) this.temper.upset(n, NEST_TEMPER.thump); }

  /** Un golpe en (x, y): si hay un coleóptero ahí, retrocede encogiéndose, sin caerse. true = le ha dado */
  hitAt(x: number, y: number, dx: number, dy: number, force: number, power = 1): boolean {
    for (const b of this.list) {
      if (b.mode === 'den' || this.boring(b) && b.k < PEEK - 12) continue;
      if (Math.hypot(b.x - x, b.y - y) > 20 && Math.hypot(b.x + b.m * 14 - x, b.y - y) > 14) continue;
      b.sore = 14; if (b.nest) this.temper.upset(b.nest, b.life - power > 0 ? NEST_TEMPER.hit : NEST_TEMPER.kill);
      // (a medio salir de un agujero no muere: se mete dentro, malherido)
      if ((b.life -= power) <= 0) { if (!b.mask || this.boring(b) && b.k > LIP - 6) { this.die(b, x, y, dx, dy, force); return true; } b.life = 0.1; }
      b.wound.open(power);
      // Latigazo: el golpe entra por el tórax, que sale hacia atrás y gira; la cabeza, el abdomen y las patas se quedan donde
      // estaban y llegan tarde. Cada cosa vuelve con su muelle
      const air = b.mode !== 'ground' && b.mode !== 'launch', q = BEETLE_OUCH, back = dx * b.m;      // back < 0 = le han dado de frente
      if (b.mode === 'cling') { b.clasp -= 0.55; b.hurt = 0.2; b.pv += back * 5; this.onBleed?.(x, y, dx, dy, 0.8); bleed([b.thorax, b.abdomen, b.head], x, y, dx, dy, 1); return true; }
      if (b.mode === 'charge') { this.go(b, 'fly'); b.dare = between(BEETLE_HUNT.rest); }
      b.hurt = HURT;
      const cut = bleed([b.thorax, b.abdomen, b.head, ...b.legs.flatMap((L) => [L.rUp, L.rLo])], x, y, dx, dy, 1);
      this.onBleed?.(cut.x, cut.y, dx, dy, 0.8);
      b.pushX = dx * force * 2.6; b.pushY = air ? dy * force * 0.8 : 0;
      b.vx *= 0.3;
      if (air) b.vy = this.ground(b.x, b.y, 50) < b.y + 48 ? -30 * q : 55 * q; else { b.bob = -130 * q; b.goV = 0; b.act = HURT + 0.1; }
      b.pv += back * (air ? 14 : 11) * q; b.nv -= back * 15 * q; b.bv -= back * 9 * q;
      for (const L of b.legs) { L.ovx -= back * rnd(200, 330) * q; L.ovy -= rnd(150, 280) * q; }
      if (this.boring(b)) { b.pushX = b.pushY = 0; if (b.mode === 'out' && b.k < 16) this.flee(b); else if (b.mode === 'out') b.heaves = []; }           // asomado, se mete corriendo
      return true;
    }
    const cut = this.brood.hitAt(x, y, dx, dy, force, power);
    if (cut === 'dead') this.onKill?.(dx, dy); else if (cut) this.onBleed?.(cut.x, cut.y, dx, dy, 0.8);
    return !!cut || this.morgue.hitAt(x, y, dx, dy, force);
  }

  /** Muere: cada pieza cuelga de la suya, y las patas se le van encogiendo (corpse.ts) */
  private die(b: Beetle, x: number, y: number, dx: number, dy: number, force: number) {
    this.dead.add(`${b.of}:${b.slot}`);
    if (b.full > 0.15) this.body?.onSpill?.(b.x - b.m * 14, b.y + 4, dx, dy, 1 + b.full);          // (la sangre era tuya)
    this.unmask(b); b.door = null;
    for (const s of b.strands) s.on = false;
    this.loose.push(...b.strands);
    this.list.splice(this.list.indexOf(b), 1);
    if (!b.nest) this.cells.delete(b.key);
    const wings = b.wings.filter((w) => { w.s.visible = w.k === 0; w.s.alpha = BEETLE_WING_ALPHA; return w.k === 0; });
    const limbs = [{ r: b.thorax, mass: 6 }, { r: b.abdomen, mass: 5 }, { r: b.head, mass: 3 }];
    const hinges: Hinge[] = [{ a: 0, b: 1, ax: WAIST.x, ay: WAIST.y, bx: 0, by: 0, min: -0.4, max: 0.5, rest: 0 }, { a: 0, b: 2, ax: NECK.x, ay: NECK.y, bx: 0, by: 0, min: -0.55, max: 0.6, rest: 0.25 }];
    const hang = (a: number, r: RotSprite, mass: number, ax: number, ay: number, min: number, max: number, rest: number) => { hinges.push({ a, b: limbs.length, ax, ay, bx: 0, by: 0, min, max, rest }); return limbs.push({ r, mass }) - 1; };
    for (const L of b.legs) {
      const d = L.def, front = d.home > 10, o = d.belly ? WAIST : { x: 0, y: 0 };
      const up = hang(d.belly ? 1 : 0, L.rUp, 0.6, d.hip.x - o.x, d.hip.y - o.y, -1.5, 1.5, front ? 0.7 : 0.35);
      hang(up, L.rLo, 0.5, d.b1.x, d.b1.y, front ? -0.4 : -2, front ? 2.1 : 0.5, front ? 1.5 : -1.4);
    }
    for (const w of wings) hang(0, w.r, 0.5, WING.x, WING.y, -0.25, 1.1, w.far ? 0.35 : 0.12);
    this.morgue.take({ view: b.view, touch: b.touch, m: b.m, limbs, hinges, vx: b.vx * 0.3, vy: b.vy * 0.3, meat: BUG_MEAT.beetle }, x, y, dx, dy, force, 1.35);
    this.onKill?.(dx, dy);
  }

  // ── Qué hace ──
  private go(b: Beetle, mode: Mode) { b.mode = mode; b.t = 0; b.think = 0; }

  private think(b: Beetle, dt: number, p: BodyState) {
    b.t += dt; b.time += dt; b.hurt = Math.max(0, b.hurt - dt);
    const pdx = b.x - p.x, near = Math.hypot(Math.max(0, Math.abs(pdx) - 7), Math.max(0, Math.abs(b.y - (p.y - 35)) - 35));
    const mad = this.angry(b, p); b.sore -= dt;
    if (mad) { if (b.mode === 'ground' && b.hurt === 0) { b.m = pdx >= 0 ? -1 : 1; this.go(b, 'launch'); } else if (b.mode === 'dock' || b.mode === 'land') { this.go(b, 'fly'); b.door = null; } }
    else if (b.mode === 'ground' && b.hurt === 0 && near < BEETLE_SCARE * (Math.abs(p.vx) > 60 ? 1.8 : 1)) {
      // Se asusta: se va volando hacia el otro lado
      b.m = pdx >= 0 ? 1 : -1;
      this.go(b, 'launch');
    }
    // Un golpe lo aparta unos píxeles, si no hay roca detrás
    if (Math.abs(b.pushX) + Math.abs(b.pushY) > 4) {
      const x = b.x + b.pushX * dt, y = b.y + b.pushY * dt, s = Math.sign(b.pushX) * 16;
      // De pie tampoco se le empuja a un barranco ni a un escalón
      const feet = b.y + STAND, stands = b.mode === 'ground' || b.mode === 'launch';
      if (this.solid(x + s, y) || this.solid(x + s, y + 8) || (stands && !(Math.abs(this.ground(x + s, feet - 14, 34) - feet) < 14))) b.pushX = 0; else b.x = x;
      if (this.solid(x, y + Math.sign(b.pushY) * 14)) b.pushY = 0; else b.y = y;
      const k = Math.exp(-dt / 0.13);
      b.pushX *= k; b.pushY *= k;
    }
    const vx0 = b.vx, vy0 = b.vy;
    if (b.mode === 'out' || b.mode === 'in') this.tunnel(b, dt, p);
    else if (b.mode === 'cling') this.suck(b, dt);
    else if (b.mode === 'charge') this.charge(b, dt);
    else if (b.mode === 'fly' && mad) this.stalk(b, dt, p);
    else if (b.mode === 'fly' || b.mode === 'land' || b.mode === 'dock') this.fly(b, dt, near, pdx);
    else this.walk(b, dt);
    // Lo blando se queda atrás al acelerar: el abdomen, la cabeza y las patas colgando
    const ax = clamp((b.vx - vx0) / dt, -1500, 1500) * b.m, ay = clamp((b.vy - vy0) / dt, -1500, 1500);
    const air = b.mode !== 'ground' && b.mode !== 'launch';
    b.bv += ((air ? -0.16 : 0) - b.belly) * 190 * dt - b.bv * 20 * dt + (ay * 0.006 - ax * 0.003) * dt * 6;
    b.belly = clamp(b.belly + b.bv * dt, -0.5, 0.4);
    b.nv += -b.nod * 320 * dt - b.nv * 28 * dt + (ay * 0.006 - ax * 0.004) * dt * 6;
    b.nod = clamp(b.nod + b.nv * dt, -0.4, 0.4);
    b.legs.forEach((L, i) => {
      const k = 150 + i * 22;
      L.ovx += (-L.ox * k - ax * 0.35) * dt - L.ovx * 17 * dt; L.ovy += (-L.oy * k - ay * 0.25) * dt - L.ovy * 17 * dt;
      L.ox = clamp(L.ox + L.ovx * dt, -9, 9); L.oy = clamp(L.oy + L.ovy * dt, -8, 6);
    });
    // Alas
    // (un golpe se las corta un instante; luego baten como locas hasta que se rehace)
    const cut = b.hurt > HURT - 0.09, wild = b.hurt > 0 && !cut || b.mode === 'charge', sits = b.mode === 'cling';
    const inside = this.boring(b) && (b.mode === 'in' ? b.k < (b.airy ? 6 : LIP + 8) : b.heaves.length > 0);
    const on = cut ? 0 : sits ? (b.t < 0.35 || Math.sin(b.time * 2.3) * Math.sin(b.time * 0.9) > 0.35 ? 1 : 0) : inside ? (b.buzz > 0 ? 1 : 0) : air || wild || b.buzz > 0 ? 1 : 0;
    b.wing += (on - b.wing) * ease(dt, on ? 0.03 : 0.06);
    b.stroke += ((air && !inside || wild && !inside ? 1 : 0) - b.stroke) * ease(dt, 0.05);
    b.beat += dt * 6.283 * BEETLE_WING_HZ * (wild ? 1.35 : 1) * (1 + 0.08 * Math.sin(b.time * 7 + b.seed));
  }

  // ── A por el personaje ──
  /** ¿Va a por él? Si su nido está furioso y lo tiene cerca, o si le ha pegado. Harto de sangre, no */
  private angry(b: Beetle, p: BodyState) { return !!this.body && b.full < 1 && (!!b.nest && this.temper.rages(b.nest) && this.temper.reach(b.nest, p.x, p.y) || b.sore > 0); }

  /** Empuja el cuerpo en el aire hacia esa velocidad, y lo inclina hacia ese cabeceo */
  private push(b: Beetle, dt: number, wx: number, wy: number, k: number, cap: number, goal: number, stiff = 45) {
    b.vx += clamp((wx - b.vx) * k, -cap, cap) * dt; b.vy += clamp((wy - b.vy) * k, -cap, cap) * dt;
    this.move(b, dt);
    b.pv += ((goal - b.pitch) * stiff - b.pv * 2 * Math.sqrt(stiff)) * dt; b.pitch += b.pv * dt;
  }
  private look(b: Beetle, m: number) { if (m !== b.m) { b.m = m; for (const L of b.legs) L.ox = -L.ox; } }

  /** Lo ronda de cara, a media altura, balanceándose. Cuando le toca y no hay otro en ello, embiste */
  private stalk(b: Beetle, dt: number, p: BodyState) {
    const A = BEETLE_HUNT, side = Math.sign(b.x - p.x) || 1, slot = this.list.filter((o) => o !== b && o.mode === 'fly' && Math.sign(o.x - p.x) === side && Math.abs(o.x - p.x) < Math.abs(b.x - p.x)).length;
    const gx = p.x + side * (A.stalk + slot * 46) + 12 * Math.sin(b.time * 1.3 + b.seed), g = this.ground(b.x, b.y, 90);
    const gy = Math.min(p.y - 36 - A.high + 9 * Math.sin(b.time * 2.1 + b.seed), g - 44), dx = gx - b.x, dy = gy - b.y, d = Math.hypot(dx, dy) || 1, top = Math.min(150, d * 2.2);
    b.hover = false; b.left = Math.max(b.left, 2);
    this.look(b, d > 260 ? Math.sign(dx) : -side);
    const fwd = clamp(b.vx * b.m / 120, -0.8, 1);
    this.push(b, dt, dx / d * top, dy / d * top, 3, BEETLE_ACCEL * 1.7, -0.36 + 0.24 * fwd);
    if (d < 46 && b.hurt === 0 && (b.dare -= dt) <= 0) {
      if (this.body!.down || this.list.some((o) => o.mode === 'charge' || o.mode === 'cling')) b.dare = rnd(0.4, 1);
      else { this.go(b, 'charge'); b.aim.x = 0; }
    }
  }

  /** Se echa atrás encabritándose, zumbando más fuerte, y sale disparado hacia donde estabas */
  private charge(b: Beetle, dt: number) {
    const A = BEETLE_HUNT, H = this.body!, q = H.part(1), t = b.t - A.wind;
    if (t < 0) {
      const u = b.t / A.wind;
      this.push(b, dt, -b.m * 46 * (1 - u), -26 * (1 - u), 6, 420, -0.36 - 0.5 * u, 90);
      if (Math.sign(q.x - b.x) !== b.m && Math.abs(q.x - b.x) > 14) this.look(b, -b.m);
      return;
    }
    if (!b.aim.x) { const dx = q.x - b.x, dy = q.y + 4 - b.y, l = Math.hypot(dx, dy) || 1; b.aim.x = dx / l || 1e-3; b.aim.y = dy / l; this.look(b, Math.sign(b.aim.x) || 1); b.pv += 4; }
    this.push(b, dt, b.aim.x * A.dash, b.aim.y * A.dash, 14, 1900, Math.atan2(b.aim.y, Math.abs(b.aim.x)) * 0.8 - 0.05, 220);
    const c = Math.cos(b.pitch), s = Math.sin(b.pitch), nx = b.x + b.m * 20 * c, ny = b.y + 20 * s;
    if (!H.down) for (const [i, r] of [[1, 17], [2, 12], [0, 14]]) {
      const v = H.part(i);
      if (Math.hypot(v.x - nx, v.y - ny) > r && Math.hypot(v.x - b.x, v.y - b.y) > r) continue;
      b.side = Math.sign(b.x - q.x) || 1; this.look(b, -b.side);
      H.bite(1, q.x + b.side * 6, q.y + 3, -b.side, 0.75, 75, BEETLE_HUNT.pain);
      this.go(b, 'cling'); b.clasp = 1; b.grip = 0; b.drip = 0.3; this.clings.addChild(b.view);
      return;
    }
    // Contra la roca, o de largo
    const stop = t > 0.12 && Math.hypot(b.vx, b.vy) < A.dash * 0.35;
    if (stop) { b.hurt = 0.35; b.pv -= 6; b.vx = -b.aim.x * 60; b.vy = -30; }
    if (stop || t > A.time) { this.go(b, 'fly'); b.dare = between(A.rest); b.gx = b.x + b.m * 60; b.gy = b.y - 30; b.think = 1; }
  }

  /** Enganchado al pecho: el morro dentro, las patas abrazándolo y el abdomen bombeando */
  private suck(b: Beetle, dt: number) {
    const H = this.body!, q = H.part(1), L = LEECH.beetle, x = b.x, y = b.y;
    b.clasp = Math.min(1, b.clasp + 0.1 * dt) - H.jolt * L.feel;
    if (b.clasp <= 0) { this.drop(b); b.vx = b.side * 150 + H.vx * 0.4; b.vy = -80; b.hurt = HURT; b.pv -= 9; b.dare = between(BEETLE_HUNT.rest) + 1; return; }
    if (H.jolt > 0) { b.pv -= H.jolt * 9; b.bv += H.jolt * 9; }
    const pull = 0.5 - 0.5 * Math.cos(b.t * 4.4), dig = Math.min(1, b.t / 0.3), k = ease(dt, 0.05);
    b.x += (q.x + b.side * (27 - 4 * dig + 1.5 * pull) - b.x) * k; b.y += (q.y + 9 - b.y) * k;
    b.vx = (b.x - x) / dt; b.vy = (b.y - y) / dt; b.pushX = b.pushY = 0;
    b.pv += ((-0.42 - 0.06 * pull - b.pitch) * 160 - b.pv * 15) * dt; b.pitch += b.pv * dt;
    b.nv += (0.12 + 0.1 * pull) * 320 * dt; b.bv += 190 * dt * (0.05 + 0.2 * pull);
    b.grip += (1 - b.grip) * ease(dt, 0.06);
    b.full = Math.min(1, b.full + dt / L.fill); this.stain(b);
    H.bear(L.drag, L.sip, dt);
    if ((b.drip -= dt) <= 0) { b.drip = rnd(0.25, 0.7); H.onDrip?.(q.x + b.side * 6, q.y + 5); if (Math.random() < 0.6) H.tug(b.side * 22); }
    if (b.full >= 1) { this.drop(b); b.vx = b.side * 50; b.vy = -30; b.sore = 0; b.far = true; b.stops = 0; b.gx = b.x + b.side * 90; b.gy = b.y - 60; b.think = 1.2; }
  }

  private drop(b: Beetle) {
    for (const o of this.list) if (o !== b) o.dare = Math.max(o.dare, rnd(1, 1.8));                // (un respiro antes del siguiente)
    this.go(b, 'fly'); this.container.addChildAt(b.view, 0); b.grip = 0; b.hover = false;
    for (const L of b.legs) { L.ovx = L.ovy = 0; }
  }

  /** La sangre que lleva se le ve a través del abdomen */
  private stain(b: Beetle) {
    if (b.full === b.red || Math.abs(b.full - b.red) < 0.04 && b.full > 0 && b.full < 1) return;
    b.red = b.full;
    dye(b.abdomen, 0xff0000 | Math.round(255 - 150 * b.full) << 8 | Math.round(255 - 165 * b.full));
  }

  /** Volando: va de un punto a otro; cuando le toca, busca dónde posarse y baja */
  private fly(b: Beetle, dt: number, near: number, pdx: number) {
    b.think -= dt; b.left -= dt;
    const speed = BEETLE_FLY_SPEED;
    if (b.mode === 'fly') {
      if (near < 34 && b.think < 0.5) { b.gx = b.x + (pdx >= 0 ? 90 : -90); b.gy = b.y - 50; b.think = 1.2; b.hover = false; }
      if (b.think <= 0 || (!b.hover && Math.hypot(b.gx - b.x, b.gy - b.y) < 30)) {
        const off = Math.abs(b.x - b.home), back = b.far && b.stops <= 0;
        if (b.nest && (b.far ? back : b.left <= 0) && off < NEST_NEAR + 140 && (b.far || Math.random() < 0.7)) { this.dock(b); return; }
        if (b.left <= 0 && !back) {
          for (let i = 0; i < 5; i++) {
            const x = b.x + b.m * rnd(-60, 160), g = this.perch(x, b.y);
            if (g !== null && (b.far || Math.abs(x - b.home) < NEST_NEAR) && this.line(b.x, b.y, x, g - STAND - 22)) { this.go(b, 'land'); b.gx = x; b.gy = g; return; }
          }
        }
        b.hover = !b.hover && Math.random() < 0.22;
        b.think = b.hover ? rnd(0.8, 1.8) : rnd(2.5, 5);
        if (!b.hover) {
          // Casi siempre sigue hacia donde iba. El que explora va a su sitio, y luego a casa; el que ronda no se aleja
          const away = b.x - b.home, to = back ? b.home : b.far ? b.spot : b.x;
          const dir = Math.abs(to - b.x) > 130 ? Math.sign(to - b.x) : !b.far && Math.abs(away) > NEST_NEAR * 0.6 ? -Math.sign(away) : Math.random() < 0.8 ? b.m : -b.m;
          b.gx = b.x + dir * (b.far ? rnd(140, 360) : rnd(90, 200));
          const g = Math.min(this.ground(b.gx, b.y - 60), this.water(b.gx, b.y));
          b.gy = (isFinite(g) ? g : b.y + 90) - between(BEETLE_ALTITUDE);
        }
      }
    }
    let dx = b.gx - b.x, dy = b.gy - b.y, top = speed;
    if (b.mode === 'land') {
      // Primero se pone encima del sitio y luego baja despacio
      const over = Math.abs(dx) < 7;
      const h = b.gy - STAND - b.y;
      dy = over ? h : h - 22;
      top = clamp(Math.hypot(dx, dy) * 1.5, 26, speed);
      if (over && h <= 3) {
        this.go(b, 'ground');
        b.left = between(BEETLE_GROUND_TIME); b.act = rnd(0.25, 0.6); b.goV = 0; b.buzz = 0.18; b.nextBuzz = rnd(0.3, 1);
        b.bob = b.vy; b.vx = b.vy = 0;
        for (const L of b.legs) this.step(b, L, 0);
        return;
      }
      if (b.t > 10) { this.go(b, 'fly'); b.left = 2; }
    }
    if (b.mode === 'dock') {
      // Se para delante del agujero, y adentro
      const far = Math.hypot(dx, dy);
      top = clamp(far * 1.5, 22, speed);
      if (far < 9 && Math.hypot(b.vx, b.vy) < 45) { this.enter(b); return; }
      if (b.t > 9 || near < NEST_SHY * 0.7) { this.go(b, 'fly'); b.door = null; b.left = 3; }
    }
    const d = Math.hypot(dx, dy) || 1, still = b.mode === 'fly' && b.hover;
    let wx = still ? 0 : (dx / d) * top, wy = still ? 0 : (dy / d) * top;
    if (b.mode === 'fly') {
      // No se mete en la roca: mira por delante y por debajo
      const s = Math.sign(b.vx) || b.m;
      for (let k = 16; k <= 64; k += 8) if (this.solid(b.x + s * k, b.y) || this.solid(b.x + s * k, b.y + 12)) {
        wy = -speed; wx *= (k - 16) / 60;
        if (this.solid(b.x, b.y - 40)) { b.gx = b.x - s * 120; b.gy = b.y; b.think = 1; }                  // con techo: se da la vuelta
        break;
      }
      if (Math.min(this.ground(b.x, b.y, 50), this.water(b.x, b.y)) < b.y + 44) wy = Math.min(wy, -speed * 0.5);
    }
    // Pesa: acelera, frena y gira poco a poco (algo más vivo si se le echa la roca encima)
    const near2 = b.mode === 'land' || b.mode === 'dock' ? 4 : 2.6, cap = BEETLE_ACCEL, ax = clamp((wx - b.vx) * near2, -cap, cap), ay = clamp((wy - b.vy) * near2, -cap, cap * 0.8);
    b.vx += ax * dt; b.vy += ay * dt;
    this.move(b, dt);
    // Mira hacia donde va (al frenar o mecerse no se da la vuelta)
    if (Math.abs(wx) > 25 && Math.sign(wx) !== b.m && Math.sign(b.vx) !== b.m) { b.m = -b.m; for (const L of b.legs) L.ox = -L.ox; }
    // El cuerpo cuelga de las alas: morro arriba parado, más tumbado cuanto más corre; baja el morro al acelerar y lo sube al frenar
    const fwd = clamp((b.vx * b.m) / speed, -0.6, 1), w = b.time, q = b.seed;
    const level = b.mode === 'land' ? clamp((b.gy - STAND - b.y) / 24, 0, 1) : 1;         // al posarse se pone llano, para no dar con el abdomen
    const goal = (-0.36 + 0.22 * fwd) * level + clamp((ax * b.m) / cap, -1, 1) * 0.12 + BEETLE_WOBBLE * 0.03 * Math.sin(w * 2.3 + q);
    b.pv += ((goal - b.pitch) * (b.hurt > 0 ? 95 : 45) - b.pv * (b.hurt > 0 ? 11 : 13)) * dt;
    b.pitch += b.pv * dt;
  }

  /** Mueve el cuerpo en el aire; si toca roca, sale de ella */
  private move(b: Beetle, dt: number) {
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (this.solid(b.x, b.y)) { b.y -= 4; return; }            // (no debería: si le han puesto algo encima, sale hacia arriba)
    // Un par de empujones por fotograma: lo justo para no hundirse
    for (let i = 0; i < 3; i++) {
      let nx = 0, ny = 0;
      for (const [ox, oy, r] of this.bulk(b)) for (let k = 0; k < 12; k++) {
        const cx = Math.cos(k * 0.5236), cy = Math.sin(k * 0.5236);
        if (this.solid(b.x + ox + cx * r, b.y + oy + cy * r)) { nx -= cx; ny -= cy; }
      }
      const l = Math.hypot(nx, ny);
      if (l < 0.01) return;
      nx /= l; ny /= l;
      b.x += nx * 1.2; b.y += ny * 1.2;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) { b.vx -= vn * nx; b.vy -= vn * ny; }
    }
  }

  // ── El nido ──
  /** Dentro del todo: ni se ve ni toca nada */
  private hide(b: Beetle) {
    this.go(b, 'den');
    b.full = 0; this.stain(b); b.sore = 0;
    b.view.visible = false; b.left = between(NEST_REST); b.vx = b.vy = 0; b.pushX = b.pushY = 0;
    b.x = b.home; b.y = b.nest!.im.y; b.door = null; for (const s of b.strands) s.on = false; this.unmask(b);
    b.touch.vx = b.touch.vy = 0; b.touch.y = -1e7; for (const p of b.touch.parts) p.y = -1e7;
  }

  /** ¿Está pasando por un agujero? */
  private boring(b: Beetle) { return b.mode === 'out' || b.mode === 'in'; }

  /** Por dónde se sale de ese agujero: se prueban direcciones hacia arriba y a los lados, y gana la que antes llega al aire */
  private way(h: NestHole): Door | null {
    const was = this.doors.get(h);
    if (was) return was === 'none' ? null : was;
    if (![-150, 150].every((d) => this.world.isLoaded(h.x + d, h.y - 150) && this.world.isLoaded(h.x + d, h.y + 60))) return null;
    let best: Door | null = null;
    for (const side of [Math.sign(h.dx), -Math.sign(h.dx)]) for (let a = -0.1; a < 1.15; a += 0.12) {
      const dx = side * Math.cos(a), dy = -Math.sin(a), body = this.bulk({ m: side, pitch: -a });
      let last = 0;                                            // lo más lejos que aún toca algo
      for (let k = 0; k <= 190; k += 6) if (body.some(([x, y, r]) => [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].some(([u, v]) => this.solid(h.x + dx * k + x + u, h.y + dy * k + y + v)))) last = k;
      if (last < 150 && (!best || last + 8 < best.clear - 8)) best = { hole: h, dx, dy, clear: Math.max(LIP + 26, last + 8) };
    }
    this.doors.set(h, best ?? 'none');
    return best;
  }

  /** Los adultos de ese nido que están fuera */
  private about(n: Nest) { return this.list.filter((b) => b.nest === n && b.mode !== 'den').length; }

  /** Un agujero libre de su nido, sin el personaje delante */
  private pick(b: Beetle, p: BodyState | null): Door | null {
    const free = b.nest!.holes.filter((h) => !this.list.some((o) => o !== b && o.door?.hole === h) && !this.brood.uses(h) && !(p && Math.hypot(h.x - p.x, h.y - p.y + 35) < NEST_SHY)).map((h) => this.way(h)).filter((d) => d !== null);
    return free.length ? free[Math.floor(Math.random() * free.length)] : null;
  }

  private rest(b: Beetle, dt: number, p: BodyState, seen: boolean, cx: number, viewW: number) {
    if ((b.left -= dt) > 0) return;
    const mad = this.angry(b, p);
    if (!mad && this.about(b.nest!) + this.brood.outside(b.nest!) >= NEST_OUT) { b.left = 1.5; return; }           // bastantes hay ya fuera
    if (!seen) {
      // Con el nido lejos de la vista, el que explora puede estar ya por aquí: entra volando desde fuera de la pantalla
      if (!b.far) return;
      const side = Math.sign(b.home - cx), x = cx + (Math.random() < 0.7 ? side : -side) * (viewW * 0.5 + rnd(110, 260)), y = Math.abs(x - b.home) < NEST_FAR ? this.aloft(x) : null;
      if (typeof y !== 'number') { b.left = rnd(3, 6); return; }
      this.go(b, 'fly');
      b.x = b.gx = x; b.y = b.gy = y; b.m = Math.sign(cx - x); b.vx = b.m * 50; b.vy = 0; b.pitch = -0.3; b.pv = 0; b.wing = b.stroke = 1; b.hover = false;
      b.stops = Math.floor(rnd(1, 3)); b.spot = clamp(cx + rnd(-200, 200), b.home - NEST_FAR, b.home + NEST_FAR); b.left = rnd(3, 7);
      b.view.visible = true;
      return;
    }
    const d = this.pick(b, mad ? null : p);
    if (!d) { b.left = 1.5; return; }
    this.go(b, 'out');
    b.door = d; b.m = Math.sign(d.dx); b.k = -TUNNEL; b.kv = 0; b.offX = b.offY = 0; b.fled = false; b.grip = 1; b.airy = mad || Math.random() < NEST_FLY;
    const script = b.airy ? [...EXIT_FLY] : [...EXIT]; if (!mad && Math.random() < 0.3) script.splice(b.airy ? 2 : 3, 0, ...PEEP);
    this.heave(b, this.fit(d.hole, mad ? script.map(([k, dur, [a, z], act]): Heave => [k, dur * 0.5, [a * 0.3, z * 0.3], act]) : script));
    b.x = d.hole.x + d.dx * b.k; b.y = d.hole.y + d.dy * b.k;
    b.pitch = Math.atan2(d.dy, Math.abs(d.dx)); b.pv = b.belly = b.bv = b.nod = b.nv = 0; b.wing = b.stroke = 0; b.buzz = 0;
    for (const L of b.legs) { L.t = 1; L.ox = L.oy = L.ovx = L.ovy = 0; L.aw = -1; }
    this.cover(b, d);
    b.view.visible = true;
    if (b.far) { b.stops = Math.floor(rnd(2, 5)); b.spot = b.home + (Math.random() < 0.5 ? -1 : 1) * rnd(0.35, 0.9) * NEST_FAR; }
  }

  /** A casa: si desde aquí no se llega en línea recta a la boca del agujero, primero se pone por encima */
  private dock(b: Beetle) {
    const d = this.pick(b, null);
    if (!d) { b.left = 3; b.think = 2; b.gx = b.x; b.hover = true; return; }
    const x = d.hole.x + d.dx * d.clear, y = d.hole.y + d.dy * d.clear;
    if (this.line(b.x, b.y, x, y)) { this.go(b, 'dock'); b.door = d; b.hover = false; b.gx = x; b.gy = y; return; }
    b.hover = false; b.think = rnd(1.2, 2);
    b.gx = x + Math.sign(d.dx) * rnd(0, 60); b.gy = y - rnd(40, 100);
  }

  /** De cabeza al agujero */
  private enter(b: Beetle) {
    const d = b.door!;
    this.go(b, 'in');
    b.k = d.clear; b.kv = 0; b.act = 0; b.offX = b.x - b.gx; b.offY = b.y - b.gy; b.grip = 0;
    const [[k, , rest, act], ...more] = this.fit(d.hole, ENTER);
    b.airy = Math.random() < NEST_FLY;
    if (b.airy) this.heave(b, [[-TUNNEL, (d.clear + TUNNEL) / DIVE, [0, 0], 'crawl']]);
    else this.heave(b, [[Math.min(k, d.clear), 0.5 + Math.max(0, d.clear - k) / 60, rest, act], ...more]);
    const m = -Math.sign(d.dx); if (m !== b.m) { b.m = m; for (const L of b.legs) L.ox = -L.ox; }
    for (const L of b.legs) L.aw = -1;
    this.cover(b, d);
  }

  /** En un agujero más ancho, los mismos tirones, algo más afuera */
  private fit(h: NestHole, list: Heave[]) { const off = Math.max(0, h.r - 11) * 0.9; return list.map(([k, dur, rest, act]): Heave => [k > -TUNNEL ? k + off : k, dur, rest, act]); }
  /** El borde del agujero en esa dirección */
  private rim(h: NestHole, dx: number, dy: number) {
    let l = 4;
    for (; l < 40; l++) { const x = Math.floor(h.x + dx * l), y = Math.floor(h.y + dy * l); let hit = false; for (let i = 0; i < h.rows.length; i += 3) if (h.rows[i] === y && x >= h.rows[i + 1] && x < h.rows[i + 2]) { hit = true; break; } if (!hit) break; }
    return { x: h.x + dx * l, y: h.y + dy * l };
  }
  private heave(b: Beetle, list: Heave[]) { b.heaves = list; b.from = b.k; b.ht = 0; b.hold = between(list[0][2]); b.act2 = list[0][3]; }
  private flee(b: Beetle) { if (!b.fled) { b.fled = true; this.heave(b, [[-TUNNEL, 0.5, [0, 0], 'crawl']]); } }

  /** Se ve lo que cae en el agujero, y lo que pasa de él hacia fuera */
  private cover(b: Beetle, d: Door) {
    this.unmask(b);
    b.view.addChild(b.mask = funnel(d)); b.view.mask = b.mask;
  }
  private unmask(b: Beetle) { if (!b.mask) return; b.view.mask = null; b.mask.destroy(); b.mask = null; shade(this.pieces(b), null); }
  private pieces(b: Beetle) { return [b.thorax, b.abdomen, b.head, ...b.legs.flatMap((L) => [L.rUp, L.rLo]), ...b.wings.map((W) => W.r)]; }

  /** Por el agujero, a tirones suaves (EXIT, ENTER). Al acabar de salir, abre las alas y se va volando */
  private tunnel(b: Beetle, dt: number, p: BodyState) {
    const d = b.door!, h = d.hole, out = b.mode === 'out';
    if (out && !b.fled && !this.angry(b, p) && Math.hypot(h.x - p.x, h.y - p.y + 35) < NEST_SHY) { if (b.k < 12 && b.heaves.length) this.flee(b); else if (b.act2 === 'dry') b.heaves = []; }
    const was = b.k, now = b.heaves[0];
    if (now) {
      b.ht += dt;
      const u = clamp(b.ht / now[1], 0, 1);
      b.k = b.from + (now[0] - b.from) * u * u * u * (u * (u * 6 - 15) + 10);
      if (b.ht > now[1] + b.hold) { b.heaves.shift(); if (b.heaves.length) this.heave(b, b.heaves); }
      b.kv = (b.k - was) / dt;
    } else if (out && !b.fled) { b.kv = Math.min(150, b.kv + 300 * dt); b.k += b.kv * dt; }
    if ((!out || b.fled) && (!b.heaves.length || b.k < -TUNNEL + 1 && b.ht > 0.3)) { const l = this.lips.get(h); if (l && !b.fled) l.gulp = 0.9; this.hide(b); return; }
    b.offX *= Math.exp(-dt / 0.2); b.offY *= Math.exp(-dt / 0.2);
    b.x = h.x + d.dx * b.k + b.offX; b.y = h.y + d.dy * b.k + b.offY; b.vx = d.dx * b.kv; b.vy = d.dy * b.kv;
    // El cuerpo va con el túnel; entrando, morro abajo
    const tilt = Math.atan2(d.dy, Math.abs(d.dx)) * (out ? 1 : -1), flying = !b.heaves.length || !out && b.k > LIP + 10;
    b.pv += (((flying && !out ? tilt * 0.4 : tilt) - b.pitch) * 90 - b.pv * 19) * dt; b.pitch += b.pv * dt;
    const loose = b.airy && !out ? b.k > 6 : flying;           // sin tocar la carne: las patas van colgando
    b.grip += ((loose ? 0 : 1) - b.grip) * ease(dt, 0.1);
    if (b.airy && loose && !out) for (const L of b.legs) L.aw = -1;
    // La cabeza mira; el abdomen se arrastra a ondas y, posado, bombea
    const w = b.time, q = b.seed, a = b.act2, still = now && b.ht > now[1] * 0.8;
    b.nv += 320 * dt * (a === 'look' ? 0.3 * Math.sin(w * 2.1 + q) * Math.sin(w * 0.9 + q * 2) : a === 'feel' ? 0.14 * Math.sin(w * 3.1 + q) : 0);
    b.bv += 190 * dt * (0.16 + (a === 'belly' ? 0.24 * Math.sin(w * 5.2) : a === 'dry' ? 0.1 * Math.sin(w * 7) - 0.04 : 0.05 * Math.sin(w * 3)));
    b.buzz -= dt;
    if (a === 'dry' && still && out && (b.nextBuzz -= dt) <= 0) { b.buzz = rnd(0.12, 0.3); b.nextBuzz = b.buzz + rnd(0.2, 0.5); }           // se sacude las alas
    // El borde se abre con lo ancho que es lo que pasa por él: la cabeza, el tórax y el abdomen
    const at = (h.r * 0.5 - b.k) * (out ? 1 : -1), bell = (c: number, s: number) => Math.exp(-(((at - c) / s) ** 2));
    let l = this.lips.get(h); if (!l) this.lips.set(h, l = { s: 0, v: 0, gulp: 0, want: 0 });
    l.want = Math.min(1, 0.55 * bell(17, 9) + bell(0, 10) + 0.85 * bell(-22, 11));
    if (out && !b.fled && b.heaves.length > (b.airy ? 1 : 7)) l.want = 0.3 + 0.25 * Math.sin(b.t * 4.2);           // antes de asomar, algo empuja desde dentro
    // Babas: se pegan a lo que cruza el borde
    if (b.strands.length < 5 && !b.fled && (b.heaves.length || b.airy)) for (const [i, [px, py]] of [[8, -5], [-2, 7], [-16, -7], [-22, 7], [-30, 1]].entries()) {
      if (b.strands.some((s) => s.px === px)) continue;
      const v = this.spotOn(b, px, py), s = (v.x - h.x) * d.dx + (v.y - h.y) * d.dy, up = i % 2 ? 0.9 : -0.9, c = Math.cos(up), n = Math.sin(up);
      if (out ? s < h.r * 0.75 || s > h.r * 1.5 : s > h.r * 0.9 || s < 0) continue;
      const at = this.rim(h, d.dx * c - d.dy * n, d.dy * c + d.dx * n);
      b.strands.push({ ...strand(at.x, at.y, v.x, v.y, rnd(22, 46), d), px, py });
    }
    if (out && b.k > d.clear) {
      this.go(b, 'fly'); this.unmask(b); b.door = null;
      b.gx = b.x + b.m * rnd(110, 220); b.gy = b.y - rnd(30, 90); b.think = 2.5; b.hover = false; b.left = between(BEETLE_FLY_TIME);
    }
  }

  /** Un punto del abdomen (o del tórax, si es de delante), en el mundo */
  private spotOn(b: Beetle, px: number, py: number) {
    const a = b.pitch + (px < -10 ? b.belly : 0), c = Math.cos(a), s = Math.sin(a);
    return { x: b.x + b.m * (px * c - py * s), y: b.y + px * s + py * c };
  }

  /** En un agujero, cada pata se agarra a la carne y ahí se queda mientras pasa el cuerpo; cuando ya no llega, da un paso. Tanteando, las
   *  de delante se adelantan y van tocando el borde */
  private clutch(b: Beetle, L: Leg, i: number) {
    const d = L.def, front = d.home > 10, kick = b.act2 === 'belly' && d.home < -10, w = b.time;
    const feel = front && b.act2 === 'feel' ? 1 : 0, s = w * 5 + (d.far ? 2.4 : 0);
    const to = this.spotOn(b, d.home * 0.9 + (front ? 6 : 0) + feel * (4 + 3 * Math.sin(s)) + (kick ? 3 * Math.sin(w * 8 + i) : 0), 15 - feel * (4 - 4 * Math.cos(s)));
    const off = (L.ax - to.x) * b.m * Math.cos(b.pitch) + (L.ay - to.y) * Math.sin(b.pitch), gap = Math.hypot(L.ax - to.x, L.ay - to.y);
    if (L.aw < 0) { L.ax = to.x; L.ay = to.y; L.aw = 0; }
    else if (feel || kick || L.aw > 0) { const e = feel || kick ? 0.12 : 0.3; L.ax += (to.x - L.ax) * e; L.ay += (to.y - L.ay) * e; L.aw = Math.max(0, L.aw - 1 / 60); }
    else if ((Math.abs(off) > 7 || gap > 11) && !b.legs.some((o) => o !== L && o.def.trio !== d.trio && o.aw > 0)) L.aw = 0.16;
    L.x += (L.ax - L.x) * b.grip; L.y += (L.ay - L.y) * b.grip;
  }

  /** Enganchado, las patas lo abrazan: las de delante al pecho, las de atrás a la cadera */
  private hug(b: Beetle, L: Leg) {
    const d = L.def, H = this.body!, c = H.part(1), h = H.part(0), u = d.home > 10 ? 0 : d.home > -10 ? 0.6 : 1.25, far = d.far ? 4 : 0;
    const x = c.x + (h.x - c.x) * u + b.side * (u ? 4 : 1) - b.side * far, y = c.y + (h.y - c.y) * u + (u ? 0 : -4) + far * 0.5;
    L.x += (x - L.x) * b.grip; L.y += (y - L.y) * b.grip;
  }

  /** Los agujeros se abren y se cierran despacio, y las babas se estiran, se rompen y gotean */
  private ooze(dt: number) {
    const lips: number[][] = [], byHole = new Map(this.list.filter((b) => b.mask).map((b) => [b.door!.hole, b]));
    for (const [h, l] of this.lips) {
      l.gulp = Math.max(0, l.gulp - dt);
      const goal = l.want || (l.gulp > 0 ? -0.6 * Math.sin(Math.PI * l.gulp / 0.9) : 0);
      l.v += ((goal - l.s) * 70 - l.v * 15) * dt; l.s += l.v * dt;
      if (goal === 0 && Math.abs(l.s) < 0.02 && Math.abs(l.v) < 0.05) { this.lips.delete(h); continue; }
      lips.push([h.x, h.y, h.r, l.s * NEST_LIP]);
      byHole.get(h)?.mask!.scale.set(1 + Math.max(0, l.s) * NEST_LIP / h.r);
    }
    if (this.nests) this.nests.lips = [...lips, ...this.brood.lips];
    for (const b of this.list) {
      for (const s of b.strands) {
        if (b.mode !== 'den') { const e = this.spotOn(b, s.px, s.py); s.bx = e.x; s.by = e.y; }
        if (b.mode === 'fly' || b.mode === 'in' && b.k < -16) s.on = false;
      }
      if (!this.boring(b)) b.strands = b.strands.filter((s) => !dry(s));
    }
    this.loose = this.loose.filter((s) => !dry(s));
    this.slime.update(dt, [...this.list.flatMap((b) => b.strands), ...this.loose]);
  }

  /** En el suelo: arreones y paradas, aleteos quieto; y el salto para echar a volar */
  private walk(b: Beetle, dt: number) {
    b.act -= dt; b.buzz -= dt; b.left -= dt;
    let crouch = 0;
    if (b.mode === 'launch') {
      b.goV = 0; crouch = 5;
      if (b.t > 0.05) b.buzz = 0.1;
      if (b.t > 0.15) {
        this.go(b, 'fly');
        if (b.far && --b.stops > 0) b.spot = clamp(b.x + b.m * rnd(120, 380), b.home - NEST_FAR, b.home + NEST_FAR);
        b.vx = b.m * 45; b.vy = -115;
        b.gx = b.x + b.m * rnd(120, 240); b.gy = b.y - rnd(60, 110); b.think = 2; b.hover = false; b.left = between(BEETLE_FLY_TIME);
        for (const L of b.legs) { L.t = 1; L.ox = L.oy = 0; L.ovx = 0; L.ovy = 60; }
        return;
      }
    } else if (b.act <= 0) {
      if (b.goV !== 0) {
        // Se para en seco: casi siempre un instante; a veces, un rato
        b.goV = 0; b.act = Math.random() < 0.6 ? rnd(0.05, 0.22) : rnd(0.5, 1.7);
        b.nv += rnd(-3, 3);
      } else if (b.left <= 0) this.go(b, 'launch');
      else {
        if (Math.random() < 0.16) this.turn(b);
        if (!this.clear(b)) { this.turn(b); if (!this.clear(b)) this.go(b, 'launch'); }
        b.goV = b.m * BEETLE_WALK_SPEED * rnd(0.65, 1.25); b.act = rnd(0.12, 0.42);
        b.pv += rnd(-1.2, 0.4);
      }
    } else if (b.goV !== 0 && !this.clear(b)) b.act = 0;
    // Quieto, de vez en cuando bate las alas sobre el sitio
    if (b.goV === 0 && b.mode === 'ground' && (b.nextBuzz -= dt) <= 0) { b.buzz = rnd(0.12, 0.55); b.nextBuzz = b.buzz + (Math.random() < 0.5 ? rnd(0.06, 0.2) : rnd(0.7, 2)); }

    b.vx += (b.goV - b.vx) * ease(dt, 0.025);
    b.x += b.vx * dt;
    // Pasos: cuando un trípode se ha quedado atrás (o fuera de sitio) y el otro está apoyado, da el paso entero
    const v = b.vx + b.pushX, dir = Math.sign(v), run = Math.abs(v) > 8;          // (empujado, las patas corren detrás del cuerpo)
    if (b.legs.every((L) => L.t >= 1)) for (const g of [b.trio, 1 - b.trio]) {
      const off = Math.max(...b.legs.filter((L) => L.def.trio === g).map((L) => { const d = b.x + b.m * L.def.home - L.x; return run ? d * dir : Math.abs(d); }));
      if (off < (run ? STRIDE * 0.3 : 3)) continue;
      for (const L of b.legs) if (L.def.trio === g) this.step(b, L, run ? dir * STRIDE * 0.55 : 0);
      b.trio = 1 - g;
      break;
    }
    let gy = 0, front = 0, back = 0;
    for (const L of b.legs) {
      if (L.t < 1) {
        L.t = Math.min(1, L.t + dt / SWING);
        const u = L.t * L.t * (3 - 2 * L.t);
        L.x = L.sx + (L.tx - L.sx) * u;
        L.y = L.sy + (L.ty - L.sy) * u - Math.sin(L.t * Math.PI) * 4;
      }
      gy += L.ty / 6;
      if (L.def.home > 10) front += L.ty / 2; else if (L.def.home < -10) back += L.ty / 2;
    }
    // El cuerpo, sobre un muelle: bota al posarse, al pararse y con cada paso
    const hum = b.wing * 0.8 * Math.sin(b.time * 41);
    b.bob += ((gy - STAND + crouch + hum - b.y) * 420 - b.bob * 17) * dt;
    b.y = clamp(b.y + b.bob * dt, gy - STAND - (b.hurt > 0 ? 9 : 4), gy - STAND + 7);
    b.vy = 0;
    const slope = Math.atan2(front - back, 30);
    b.pv += ((clamp(slope * 0.8, -0.4, 0.4) - (crouch ? 0.16 : 0.02) + b.vx * b.m * 0.0006 - b.pitch) * 300 - b.pv * 17) * dt;
    b.pitch += b.pv * dt;
  }

  /** Una pata empieza un paso hacia su sitio (más `ahead`) */
  private step(b: Beetle, L: Leg, ahead: number) {
    L.sx = L.x; L.sy = L.y; L.t = 0;
    L.tx = b.x + b.m * L.def.home + ahead;
    const base = b.mode === 'ground' || b.mode === 'launch' ? b.y + STAND : L.y, g = this.ground(L.tx, base - 16, 40);
    L.ty = isFinite(g) ? g : base;
  }

  private turn(b: Beetle) {
    b.m = -b.m;
    // Los pies apoyados se reflejan con él y luego se recolocan
    for (const L of b.legs) { L.x = 2 * b.x - L.x; L.t = 1; this.step(b, L, 0); L.sx = L.x; }
  }

  /** ¿Puede seguir andando hacia delante? */
  private clear(b: Beetle): boolean {
    let g = b.y + STAND;
    for (let k = 12; k <= 36; k += 8) {
      const x = b.x + b.m * k, n = this.ground(x, g - 14, 30);
      if (!isFinite(n) || Math.abs(n - g) > 9 || this.solid(x, n - 30) || this.water(x, n) < n + 2) return false;
      g = n;
    }
    return true;
  }

  // ── Dibujo ──
  private pose(b: Beetle) {
    const m = b.m, hole = this.boring(b), sits = b.mode === 'cling', air = hole || sits || b.mode === 'charge' || b.mode === 'fly' || b.mode === 'land' || b.mode === 'dock', w = b.time, q = b.seed;
    // En el aire flota un poco (solo el dibujo): un vaivén lento
    const sway = air && !hole && !sits ? BEETLE_WOBBLE * b.wing : 0;
    const X = b.x, Y = b.y + sway * 1.6 * Math.sin(w * 3.1 + q);
    // (enganchado, en la cuadrícula de píxeles del personaje)
    const hip = sits ? this.body!.hip : null;
    if (hip) { b.offX = Math.abs(X - hip.x - b.offX) > 0.7 ? Math.round(X - hip.x) : b.offX; b.offY = Math.abs(Y - hip.y - b.offY) > 0.7 ? Math.round(Y - hip.y) : b.offY; }
    const rx = hip ? hip.x + b.offX : Math.round(X), ry = hip ? hip.y + b.offY : Math.round(Y);
    const turn = (v: { x: number; y: number }, a: number) => { const c = Math.cos(a), s = Math.sin(a); return { x: v.x * c - v.y * s, y: v.x * s + v.y * c }; };
    const put = (r: RotSprite, x: number, y: number, a: number) => {
      r.sprite.position.set(rx + m * Math.round(x), ry + Math.round(y));
      r.sprite.scale.x = m; r.sprite.rotation = m * a;
      r.apply();
    };
    const waist = turn(WAIST, b.pitch), neck = turn(NECK, b.pitch), root = turn(WING, b.pitch);
    const tail = b.pitch + b.belly;
    put(b.thorax, 0, 0, b.pitch);
    put(b.abdomen, waist.x, waist.y, tail);
    put(b.head, neck.x, neck.y, b.pitch * 0.5 + b.nod);      // la cabeza se queda más nivelada que el cuerpo

    // Patas: en el suelo, a su pisada; en el aire, colgando; al posarse, buscan el suelo
    const reach = b.mode === 'land' ? clamp(1 - (b.gy - STAND - b.y - 4) / 26, 0, 1) : 0;
    b.legs.forEach((L, i) => {
      const d = L.def;
      const hip = d.belly ? (() => { const r = turn({ x: d.hip.x - WAIST.x, y: d.hip.y - WAIST.y }, tail); return { x: waist.x + r.x, y: waist.y + r.y }; })() : turn(d.hip, b.pitch);
      if (air) {
        const hang = turn(d.air, b.pitch * 0.7 + (d.belly ? b.belly : 0));
        const fx = hang.x + L.ox, fy = hang.y + L.oy;
        L.x = X + m * (fx + (d.home - fx) * reach); L.y = Y + fy + (STAND + 1 - fy) * reach;
        if (hole) this.clutch(b, L, i); else if (sits) this.hug(b, L);
        L.tx = L.x; L.ty = L.y;
      }
      const foot = this.above(L, hip, m * (L.x - rx), L.y - ry, rx, ry, m, hole || sits);
      this.bend(L, hip, foot.x, foot.y, put);
      const part = b.touch.parts[i + 1];
      part.x = L.x; part.y = L.y - 2;
    });

    // Alas: cada copia es el ala un poco antes en el mismo aleteo. Plegadas se ve solo una
    const span = 6.283 * BEETLE_WING_HZ * 0.016;
    const swing = BEETLE_WING_SWING * b.stroke + 0.2 * (1 - b.stroke), mid = 0.5 * b.stroke + 0.2 * (1 - b.stroke);
    const lift = b.mode === 'launch' ? 0.5 * Math.min(1, b.t / 0.1) : 0;
    for (const W of b.wings) {
      const a = b.beat - (span * W.k) / GHOSTS + (W.far ? 0.35 : 0);
      const ang = b.wing * (mid + swing * Math.sin(a)) + lift + (W.far ? 0.07 : 0);
      W.s.alpha = W.k === 0 ? BEETLE_WING_ALPHA + (BEETLE_WING_BLUR - BEETLE_WING_ALPHA) * b.wing : BEETLE_WING_BLUR * 0.65 * b.wing;
      W.s.visible = W.s.alpha > 0.06;
      if (W.s.visible) put(W.r, root.x + (W.far ? 1 : 0), root.y, b.pitch + ang);
    }
    if (b.mask) shade(this.pieces(b), b.door);
    b.touch.x = b.touch.parts[0].x = b.x; b.touch.y = b.touch.parts[0].y = b.y; b.touch.vx = b.vx; b.touch.vy = b.vy;
  }

  /** El pie, sacado de la roca si ha caído dentro: se sube hasta que asoma (la pata se dobla más). free = da igual (por un agujero) */
  private above(L: Leg, hip: { x: number; y: number }, fx: number, fy: number, rx: number, ry: number, m: number, free: boolean) {
    const d = L.def, long = Math.hypot(d.b1.x, d.b1.y) + Math.hypot(d.b2.x, d.b2.y) - 0.1;
    for (let k = 0; ; k++) {
      // Donde acaba de verdad: si está más lejos de lo que da la pata, se queda corta
      const dx = fx - hip.x, dy = fy - k - hip.y, s = Math.min(1, long / (Math.hypot(dx, dy) || 1)), x = hip.x + dx * s, y = hip.y + dy * s;
      if (free || k >= 30 || !this.solid(rx + m * x, ry + y - 1.5)) return { x, y };
    }
  }

  /** Coloca una pata entre la cadera y el pie, con la rodilla hacia atrás. Todo mirando a la derecha y respecto al cuerpo */
  private bend(L: Leg, hip: { x: number; y: number }, fx: number, fy: number, put: (r: RotSprite, x: number, y: number, a: number) => void) {
    const d = L.def, l1 = Math.hypot(d.b1.x, d.b1.y), l2 = Math.hypot(d.b2.x, d.b2.y);
    const dx = fx - hip.x, dy = fy - hip.y, dist = clamp(Math.hypot(dx, dy), Math.abs(l1 - l2) + 1, l1 + l2 - 0.1), base = Math.atan2(dy, dx);
    const a = base + Math.acos(clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1));
    const kx = Math.cos(a) * l1, ky = Math.sin(a) * l1;
    const ex = Math.cos(base) * dist, ey = Math.sin(base) * dist;
    put(L.rUp, hip.x, hip.y, a - Math.atan2(d.b1.y, d.b1.x));
    put(L.rLo, hip.x + kx, hip.y + ky, Math.atan2(ey - ky, ex - kx) - Math.atan2(d.b2.y, d.b2.x));
  }
}
