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
import type { NestHole } from './nest/shape';
import { BEETLE_BLOOD,
  BEETLE_CELL, BEETLE_CHANCE, BEETLE_MAX, BEETLE_FLY_SPEED, BEETLE_FLY_TIME, BEETLE_GROUND_TIME, BEETLE_ALTITUDE, BEETLE_WALK_SPEED, BEETLE_WING_HZ,
  BEETLE_WING_SWING, BEETLE_WING_ALPHA, BEETLE_WING_BLUR, BEETLE_WOBBLE, BEETLE_SCARE, BEETLE_ACCEL, BEETLE_OUCH, NEST_BEETLES, NEST_REST, NEST_SHY,
} from '../config';

// Coleópteros: bichos grandes que vuelan por la superficie, se posan, andan un poco y vuelven a volar.
//   - Vuelo pesado y firme, de escarabajo grande: tramos largos, giros amplios y alguna parada en el aire. El cuerpo va colgado de las
//     alas, morro arriba, y se inclina al acelerar y al frenar; el abdomen y las patas van un poco por detrás.
//   - Alas: baten tan deprisa que no se ven sueltas. Se dibujan en varios momentos del mismo aleteo a la vez, medio transparentes.
//   - Andar a trípode: tres patas apoyadas (delante y detrás de un lado, la del medio del otro) mientras las otras tres dan el paso, que
//     dura siempre lo mismo. Y a arreones: corre, se para en seco, vuelve a correr.
//   - Los de los nidos (nests.ts) viven dentro: asoman la cabeza por un agujero, salen, dan una vuelta y vuelven a meterse. Dentro solo se
//     ve lo que cae en el agujero; por el lado por el que sale, el cuerpo pasa por encima del borde.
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
}
interface Wing { s: Sprite; r: RotSprite; far: boolean; k: number }
/** den: dentro del nido, sin verse. out: saliendo. dock: volando hacia su agujero. in: metiéndose */
type Mode = 'fly' | 'land' | 'ground' | 'launch' | 'den' | 'out' | 'dock' | 'in';
const TUNNEL = 58, PEEK = -13;           // px del centro del agujero al sitio donde ya no se ve nada de él, y al de solo asomar la cabeza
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
  nest: Nest | null; hole: NestHole | null; k: number; kv: number; goal: number; peeks: number;   // su nido; el agujero, lo salido que va (px desde su centro), a qué velocidad, hasta dónde, y las veces que se asoma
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
  /** Un golpe le ha hecho sangre: en (x, y), hacia (dx, dy) */
  onBleed: ((x: number, y: number, dx: number, dy: number) => void) | null = null;
  private cells = new Set<number>();
  nests: Nests | null = null;
  private settled = new Set<Nest>();
  private started = false;
  private age = 0;

  private constructor(private world: World, private seed: number, private tex: Record<string, Texture>) {}

  static async create(world: World, seed: number): Promise<Beetles> {
    const tex: Record<string, Texture> = {};
    for (const p of Object.values(PART)) {
      const t = await Assets.load<Texture>(`./assets/critters/choleropteran_${p.tex}.png`);
      t.source.scaleMode = 'nearest';
      tex[p.tex] = t;
    }
    // Lo lento, al cargar: ampliar las piezas y girar las alas (pasan por todos sus ángulos en cuanto echa a volar)
    for (const [k, p] of Object.entries(PART)) if (k !== 'wing') prepare(`beetle:${k}`, tex[p.tex], p.px / p.w, p.py / p.h);
    const w = PART.wing;
    for (let a = -1.4; a < 2; a += (Math.PI * 2) / 96) rotated('beetle:wing', tex.wing, w.px / w.w, w.py / w.h, a);
    return new Beetles(world, seed, tex);
  }

  // ── El mundo ──
  /** Las casas, macizas enteras para ellos: no entran por sus huecos */
  private solid(x: number, y: number) { return isGround(this.world.getTile(x, y)) || this.world.inHouse(x, y); }

  /** Volando, los nidos no estorban: pasan por delante */
  private wall(x: number, y: number) {
    if (isGround(this.world.terrainTile(x, y))) return true;
    if (!this.world.inHouse(x, y)) return false;
    for (const n of this.nests?.placed ?? []) if (x >= n.im.x && x < n.im.x + n.im.w) return false;
    return true;
  }

  /** Suelo debajo de (x, y), como mucho a `max` px (si empieza dentro de roca, sube). Infinity = no hay, o no está cargado.
   *  bare = sin contar los nidos */
  private ground(x: number, y: number, max = 400, bare = false): number {
    const solid = (a: number, b: number) => bare ? this.wall(a, b) : this.solid(a, b);
    // (lo que no está cargado cuenta como roca: sin mirarlo, subiría sin fin buscando el aire)
    if (!this.world.isLoaded(x, y)) return Infinity;
    let g = Math.floor(y), i = 0;
    while (solid(x, g)) { if (++i > 60) return Infinity; g--; }
    const end = g + max;
    while (g < end && !solid(x, g)) g += 3;
    if (g >= end || !this.world.isLoaded(x, g)) return Infinity;
    for (i = 0; i < 3 && solid(x, g - 1); i++) g--;
    return g;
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

  private spawn(cell: number, viewX: number, viewW: number) {
    const h = (k: number) => hashSeq(this.seed ^ 0x3c0e, cell, k);
    if (h(1) > BEETLE_CHANCE) return;
    const x = Math.round((cell + 0.1 + h(2) * 0.8) * BEETLE_CELL), s = this.world.surfaceHeight(x), y = s - 70 - h(3) * 60;
    if (this.world.houseAt(x, 60)) return;
    // Nunca aparece a la vista (salvo al empezar la partida): se espera a que ese sitio quede fuera de la pantalla
    if (this.started && x > viewX - 60 && x < viewX + viewW + 60) { this.cells.delete(cell); return; }
    for (const [dx, dy] of [[-80, 0], [80, 0], [-80, 90], [80, 90]]) if (!this.world.isLoaded(x + dx, y + dy)) { this.cells.delete(cell); return; }
    for (let k = -30; k <= 30; k += 10) if (this.solid(x + k, y) || this.solid(x, y + k)) return;
    this.build(cell, x, y, h);
  }

  private build(cell: number, x: number, y: number, h: (k: number) => number): Beetle {

    const legs = LEGS.map((def): Leg => {
      const rUp = this.sprite(def.up, def.far), rLo = this.sprite(def.lo, def.far);
      return { def, up: rUp.sprite, lo: rLo.sprite, rUp, rLo, x, y, sx: x, sy: y, tx: x, ty: y, t: 1, ox: 0, oy: 0, ovx: 0, ovy: 0 };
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
      nest: null, hole: null, k: 0, kv: 0, goal: 0, peeks: 0, mask: null, offX: 0, offY: 0, legs, wings, thorax, abdomen, head,
    };
    this.container.addChild(view);
    this.list.push(b);
    this.touchers.push(b.touch);
    return b;
  }

  /** Los de un nido que acaba de ponerse: empiezan dentro, y van saliendo */
  private settle(n: Nest) {
    const many = n.holes.length ? Math.min(NEST_BEETLES, n.holes.length + 1) : 0;
    for (let i = 0; i < many; i++) {
      const h = (k: number) => hashSeq(this.seed ^ 0x51e7, n.cell * 8 + i, k), b = this.build(NaN, n.x, n.im.y, h);
      b.nest = n; b.home = n.x;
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
    for (let c = Math.floor((viewX - 300) / BEETLE_CELL); c <= Math.floor((viewX + viewW + 300) / BEETLE_CELL); c++) {
      if (this.cells.has(c) || this.list.reduce((n, b) => n + (b.nest ? 0 : 1), 0) >= BEETLE_MAX) continue;
      this.cells.add(c);
      this.spawn(c, viewX, viewW);
    }
    if (this.list.length || (this.age += dt) > 3) this.started = true;
    for (const n of this.nests?.placed ?? []) if (!this.settled.has(n)) { this.settled.add(n); this.settle(n); }
    for (const n of this.settled) if (!this.nests!.has(n)) this.settled.delete(n);
    for (const b of [...this.list]) {
      if (b.nest) { if (!this.settled.has(b.nest)) this.remove(b); continue; }
      if (Math.abs(b.x - cx) > viewW * 0.5 + 900 || Math.abs(b.y - cy) > viewH * 0.5 + 900 || !this.world.isLoaded(b.x - 60, b.y) || !this.world.isLoaded(b.x + 60, b.y)) this.remove(b);
    }
    for (const c of [...this.cells]) {
      if (Math.abs((c + 0.5) * BEETLE_CELL - cx) > viewW * 0.5 + 900 + BEETLE_CELL && !this.list.some((b) => b.key === c)) this.cells.delete(c);
    }
    for (const b of this.list) {
      if (b.nest && Math.abs(b.x - cx) > viewW * 0.5 + 500 && b.mode !== 'den') this.hide(b);      // fuera de la vista: a casa sin más
      if (b.mode === 'den') this.rest(b, dt, p, Math.abs(b.home - cx) < viewW * 0.5 + 350);
      else this.think(b, dt, p);
      // (el que acaba de esconderse no se coloca, y el que empieza a salir, sí: si no, se vería un instante donde estuvo antes)
      if ((b.mode as Mode) !== 'den') this.pose(b);
    }
  }

  /** Un golpe en (x, y): si hay un coleóptero ahí, retrocede encogiéndose, sin caerse. true = le ha dado */
  hitAt(x: number, y: number, dx: number, dy: number, force: number): boolean {
    for (const b of this.list) {
      if (b.mode === 'den' || b.hole && b.mode !== 'dock' && b.k < PEEK - 12) continue;
      if (Math.hypot(b.x - x, b.y - y) > 20 && Math.hypot(b.x + b.m * 14 - x, b.y - y) > 14) continue;
      // Latigazo: el golpe entra por el tórax, que sale hacia atrás y gira; la cabeza, el abdomen y las patas se quedan donde
      // estaban y llegan tarde. Cada cosa vuelve con su muelle
      const air = b.mode !== 'ground' && b.mode !== 'launch', q = BEETLE_OUCH, back = dx * b.m;      // back < 0 = le han dado de frente
      b.hurt = HURT;
      const cut = bleed([b.thorax, b.abdomen, b.head, ...b.legs.flatMap((L) => [L.rUp, L.rLo])], x, y, dx, dy, 1);
      this.onBleed?.(cut.x, cut.y, dx, dy);
      b.pushX = dx * force * 2.6; b.pushY = air ? dy * force * 0.8 : 0;
      b.vx *= 0.3;
      if (air) b.vy = this.ground(b.x, b.y, 50) < b.y + 48 ? -30 * q : 55 * q; else { b.bob = -130 * q; b.goV = 0; b.act = HURT + 0.1; }
      b.pv += back * (air ? 14 : 11) * q; b.nv -= back * 15 * q; b.bv -= back * 9 * q;
      for (const L of b.legs) { L.ovx -= back * rnd(200, 330) * q; L.ovy -= rnd(150, 280) * q; }
      if (b.mode === 'out') { b.pushX = b.pushY = 0; b.goal = -TUNNEL; b.peeks = 0; }           // asomado, se mete corriendo
      return true;
    }
    return false;
  }

  // ── Qué hace ──
  private go(b: Beetle, mode: Mode) { b.mode = mode; b.t = 0; b.think = 0; }

  private think(b: Beetle, dt: number, p: BodyState) {
    b.t += dt; b.time += dt; b.hurt = Math.max(0, b.hurt - dt);
    const pdx = b.x - p.x, near = Math.hypot(Math.max(0, Math.abs(pdx) - 7), Math.max(0, Math.abs(b.y - (p.y - 35)) - 35));
    if (b.mode === 'ground' && b.hurt === 0 && near < BEETLE_SCARE * (Math.abs(p.vx) > 60 ? 1.8 : 1)) {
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
    const cut = b.hurt > HURT - 0.09, wild = b.hurt > 0 && !cut;
    const inside = (b.mode === 'out' || b.mode === 'in') && b.k < 14;
    const on = cut || inside ? 0 : air || wild || b.buzz > 0 ? 1 : 0;
    b.wing += (on - b.wing) * ease(dt, on ? 0.03 : 0.06);
    b.stroke += ((air && !inside || wild ? 1 : 0) - b.stroke) * ease(dt, 0.05);
    b.beat += dt * 6.283 * BEETLE_WING_HZ * (wild ? 1.35 : 1) * (1 + 0.08 * Math.sin(b.time * 7 + b.seed));
  }

  /** Volando: va de un punto a otro; cuando le toca, busca dónde posarse y baja */
  private fly(b: Beetle, dt: number, near: number, pdx: number) {
    b.think -= dt; b.left -= dt;
    const speed = BEETLE_FLY_SPEED;
    if (b.mode === 'fly') {
      if (near < 34 && b.think < 0.5) { b.gx = b.x + (pdx >= 0 ? 90 : -90); b.gy = b.y - 50; b.think = 1.2; b.hover = false; }
      if (b.think <= 0 || (!b.hover && Math.hypot(b.gx - b.x, b.gy - b.y) < 30)) {
        if (b.left <= 0 && b.nest && Math.random() < 0.7) { this.dock(b); return; }
        if (b.left <= 0) {
          for (let i = 0; i < 5; i++) {
            const x = b.x + b.m * rnd(-60, 160), g = this.perch(x, b.y);
            if (g !== null && Math.abs(x - b.home) < BEETLE_CELL) { this.go(b, 'land'); b.gx = x; b.gy = g; return; }
          }
        }
        b.hover = !b.hover && Math.random() < 0.22;
        b.think = b.hover ? rnd(0.8, 1.8) : rnd(2.5, 5);
        if (!b.hover) {
          // Casi siempre sigue hacia donde iba; si se ha alejado mucho de su sitio, vuelve
          const away = b.x - b.home, dir = Math.abs(away) > BEETLE_CELL * 0.45 ? -Math.sign(away) : Math.random() < 0.8 ? b.m : -b.m;
          b.gx = b.x + dir * rnd(140, 360);
          const g = Math.min(this.ground(b.gx, b.y - 60, 400, true), this.water(b.gx, b.y));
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
      if (over && h <= 1) {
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
      if (b.t > 14 || near < NEST_SHY * 0.7) { this.go(b, 'fly'); b.hole = null; b.left = 3; }
    }
    const d = Math.hypot(dx, dy) || 1, still = b.mode === 'fly' && b.hover;
    let wx = still ? 0 : (dx / d) * top, wy = still ? 0 : (dy / d) * top;
    if (b.mode === 'fly') {
      // No se mete en la roca: mira por delante y por debajo
      const s = Math.sign(b.vx) || b.m;
      for (let k = 16; k <= 64; k += 8) if (this.wall(b.x + s * k, b.y) || this.wall(b.x + s * k, b.y + 12)) {
        wy = -speed; wx *= (k - 16) / 60;
        if (this.wall(b.x, b.y - 40)) { b.gx = b.x - s * 120; b.gy = b.y; b.think = 1; }                  // con techo: se da la vuelta
        break;
      }
      if (Math.min(this.ground(b.x, b.y, 50, true), this.water(b.x, b.y)) < b.y + 44) wy = Math.min(wy, -speed * 0.5);
    }
    // Pesa: acelera, frena y gira poco a poco (algo más vivo si se le echa la roca encima)
    const near2 = b.mode === 'land' || b.mode === 'dock' ? 4 : 2.6, cap = BEETLE_ACCEL, ax = clamp((wx - b.vx) * near2, -cap, cap), ay = clamp((wy - b.vy) * near2, -cap, cap * 0.8);
    b.vx += ax * dt; b.vy += ay * dt;
    this.move(b, dt);
    // Mira hacia donde va (al frenar o mecerse no se da la vuelta)
    if (Math.abs(wx) > 25 && Math.sign(wx) !== b.m && Math.sign(b.vx) !== b.m) { b.m = -b.m; for (const L of b.legs) L.ox = -L.ox; }
    // El cuerpo cuelga de las alas: morro arriba parado, más tumbado cuanto más corre; baja el morro al acelerar y lo sube al frenar
    const fwd = clamp((b.vx * b.m) / speed, -0.6, 1), w = b.time, q = b.seed;
    const goal = -0.36 + 0.22 * fwd + clamp((ax * b.m) / cap, -1, 1) * 0.12 + BEETLE_WOBBLE * 0.03 * Math.sin(w * 2.3 + q);
    b.pv += ((goal - b.pitch) * (b.hurt > 0 ? 95 : 45) - b.pv * (b.hurt > 0 ? 11 : 13)) * dt;
    b.pitch += b.pv * dt;
  }

  /** Mueve el cuerpo en el aire; si toca roca, sale de ella */
  private move(b: Beetle, dt: number) {
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.mode === 'land' || b.mode === 'dock') return;
    let nx = 0, ny = 0;
    for (let k = 0; k < 12; k++) {
      const a = k * 0.5236, cx = Math.cos(a), cy = Math.sin(a);
      if (this.wall(b.x + cx * RADIUS, b.y + cy * RADIUS)) { nx -= cx; ny -= cy; }
    }
    const l = Math.hypot(nx, ny);
    if (l < 0.01) { if (this.wall(b.x, b.y)) b.y -= 4; return; }
    nx /= l; ny /= l;
    b.x += nx * 1.5; b.y += ny * 1.5;
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) { b.vx -= vn * nx; b.vy -= vn * ny; }
  }

  // ── El nido ──
  /** Dentro del todo: ni se ve ni toca nada */
  private hide(b: Beetle) {
    this.go(b, 'den');
    b.view.visible = false; b.left = between(NEST_REST); b.vx = b.vy = 0; b.pushX = b.pushY = 0;
    b.x = b.home; b.y = b.nest!.im.y; b.hole = null; this.unmask(b);
    b.touch.vx = b.touch.vy = 0; b.touch.y = -1e7; for (const p of b.touch.parts) p.y = -1e7;
  }

  /** Un agujero libre de su nido, sin el personaje delante */
  private door(b: Beetle, p: BodyState | null): NestHole | null {
    const free = b.nest!.holes.filter((h) => !this.list.some((o) => o !== b && o.hole === h) && !(p && Math.hypot(h.x - p.x, h.y - p.y + 35) < NEST_SHY));
    return free.length ? free[Math.floor(Math.random() * free.length)] : null;
  }

  private rest(b: Beetle, dt: number, p: BodyState, seen: boolean) {
    if (!seen || (b.left -= dt) > 0) return;
    const h = this.door(b, p);
    if (!h) { b.left = 1.5; return; }
    this.go(b, 'out');
    b.hole = h; b.m = Math.sign(h.dx); b.k = -TUNNEL; b.kv = 0; b.goal = PEEK; b.act = rnd(0.7, 1.6); b.peeks = Math.random() < 0.4 ? 1 : 0; b.offX = b.offY = 0;
    b.x = h.x + h.dx * b.k; b.y = h.y + h.dy * b.k;
    b.pitch = Math.atan2(h.dy, Math.abs(h.dx)); b.pv = b.belly = b.bv = b.nod = b.nv = 0; b.wing = b.stroke = 0;
    for (const L of b.legs) { L.t = 1; L.ox = L.oy = L.ovx = L.ovy = 0; }
    this.cover(b, h, h.dx, h.dy);
    b.view.visible = true;
  }

  private dock(b: Beetle) {
    const h = this.door(b, null);
    if (!h) { b.left = 3; b.think = 0; return; }
    this.go(b, 'dock');
    b.hole = h; b.hover = false; b.gx = h.x + h.dx * 56; b.gy = h.y + h.dy * 56;
  }

  /** De cabeza al agujero */
  private enter(b: Beetle) {
    const h = b.hole!;
    this.go(b, 'in');
    b.k = 56; b.kv = 0; b.goal = -TUNNEL; b.act = 0; b.offX = b.x - b.gx; b.offY = b.y - b.gy;
    const m = -Math.sign(h.dx); if (m !== b.m) { b.m = m; for (const L of b.legs) L.ox = -L.ox; }
    this.cover(b, h, h.dx, h.dy);
  }

  /** Se ve lo que cae en el agujero, y lo que pasa de él hacia fuera */
  private cover(b: Beetle, h: NestHole, dx: number, dy: number) {
    this.unmask(b);
    const g = b.mask = new Graphics(), F = 130, ox = h.x + dx * h.r * 0.35, oy = h.y + dy * h.r * 0.35;
    for (let i = 0; i < h.rows.length; i += 3) g.rect(h.rows[i + 1], h.rows[i], h.rows[i + 2] - h.rows[i + 1], 1);
    g.poly([ox - dy * F, oy + dx * F, ox + dy * F, oy - dx * F, ox + dy * F + dx * F, oy - dx * F + dy * F, ox - dy * F + dx * F, oy + dx * F + dy * F]);
    g.fill(0xffffff);
    b.view.addChild(g); b.view.mask = g;
  }
  private unmask(b: Beetle) { if (!b.mask) return; b.view.mask = null; b.mask.destroy(); b.mask = null; b.view.tint = 0xffffff; }

  /** Por el agujero: asoma la cabeza, mira, y sale a empujones hasta que puede abrir las alas. O entra */
  private tunnel(b: Beetle, dt: number, p: BodyState) {
    const h = b.hole!, out = b.mode === 'out', shy = out && b.k < 12 && Math.hypot(h.x - p.x, h.y - p.y + 35) < NEST_SHY;
    if (shy && b.goal > -TUNNEL) { b.goal = -TUNNEL; b.peeks = 0; }
    const left = b.goal - b.k, flee = out && b.goal === -TUNNEL;
    // A empujones: cada uno arranca con fuerza y se agota
    const push = out && !flee ? (b.k > 12 ? 150 : 46 + 34 * Math.sin(b.time * 13)) : flee ? 190 : 95;
    b.kv += (clamp(left * 9, -push, push) - b.kv) * ease(dt, 0.07);
    b.k += b.kv * dt;
    if (out && Math.abs(left) < 2) {
      if (flee) { this.hide(b); return; }
      b.act -= dt;
      if ((b.nextBuzz -= dt) < 0) { b.nv += rnd(-5, 5); b.nextBuzz = rnd(0.2, 0.6); }          // mueve la cabeza, mirando
      if (b.act <= 0) {
        if (b.goal === PEEK && b.peeks > 0) { b.peeks--; b.goal = -34; b.act = rnd(0.3, 0.9); }
        else if (b.goal === -34) { b.goal = PEEK; b.act = rnd(0.4, 0.9); }
        else if (b.goal === PEEK) { b.goal = 13; b.act = rnd(0.12, 0.35); }
        else b.goal = 200;
      }
    }
    b.offX *= Math.exp(-dt / 0.12); b.offY *= Math.exp(-dt / 0.12);
    b.x = h.x + h.dx * b.k + b.offX; b.y = h.y + h.dy * b.k + b.offY; b.vx = h.dx * b.kv; b.vy = h.dy * b.kv;
    // El cuerpo va con el túnel; entrando, morro abajo
    const tilt = Math.atan2(h.dy, Math.abs(h.dx)) * (out ? 1 : -1);
    b.pv += ((tilt - b.pitch) * 160 - b.pv * 20) * dt; b.pitch += b.pv * dt;
    // Dentro no hay luz: se aclara al salir, a escalones
    const lit = [0x40383a, 0x6b6163, 0x9a9092, 0xcac4c5, 0xffffff][clamp(Math.floor((b.k + 36) / 11), 0, 4)];
    if (b.view.tint !== lit) b.view.tint = lit;
    if (!out && b.k < -TUNNEL + 3) { this.hide(b); return; }
    if (out && b.k > TUNNEL) {
      this.go(b, 'fly'); this.unmask(b); b.hole = null;
      b.gx = b.x + b.m * rnd(110, 220); b.gy = b.y - rnd(30, 90); b.think = 2.5; b.hover = false; b.left = between(BEETLE_FLY_TIME);
    }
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
    const m = b.m, hole = b.mode === 'out' || b.mode === 'in', air = hole || b.mode === 'fly' || b.mode === 'land' || b.mode === 'dock', w = b.time, q = b.seed;
    // En el aire flota un poco (solo el dibujo): un vaivén lento
    const sway = air && !hole ? BEETLE_WOBBLE * b.wing : 0;
    const X = b.x, Y = b.y + sway * 1.6 * Math.sin(w * 3.1 + q);
    const rx = Math.round(X), ry = Math.round(Y);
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
        L.tx = L.x; L.ty = L.y;
      }
      const foot = this.above(L, hip, m * (L.x - rx), L.y - ry, rx, ry, m, air && b.mode !== 'land');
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
    b.touch.x = b.touch.parts[0].x = b.x; b.touch.y = b.touch.parts[0].y = b.y; b.touch.vx = b.vx; b.touch.vy = b.vy;
  }

  /** El pie, sacado de la roca si ha caído dentro: se sube hasta que asoma (la pata se dobla más). Volando, solo de la del terreno */
  private above(L: Leg, hip: { x: number; y: number }, fx: number, fy: number, rx: number, ry: number, m: number, bare: boolean) {
    const d = L.def, long = Math.hypot(d.b1.x, d.b1.y) + Math.hypot(d.b2.x, d.b2.y) - 0.1;
    for (let k = 0; ; k++) {
      // Donde acaba de verdad: si está más lejos de lo que da la pata, se queda corta
      const dx = fx - hip.x, dy = fy - k - hip.y, s = Math.min(1, long / (Math.hypot(dx, dy) || 1)), x = hip.x + dx * s, y = hip.y + dy * s;
      if (k >= 30 || !(bare ? this.wall(rx + m * x, ry + y - 1.5) : this.solid(rx + m * x, ry + y - 1.5))) return { x, y };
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
