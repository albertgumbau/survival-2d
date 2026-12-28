import { Assets, Container, RenderTexture, Sprite, Texture, type Renderer } from 'pixi.js';
import { GHOULS, GHOUL_ARM, GHOUL_HEADS, GHOUL_SPAWN } from '../config';
import { enlargeNext, keep } from '../render/rotsprite';
import { hashSeq } from '../util/random';
import type { World } from '../world/world';
import type { House, Houses } from './houses';
import type { Player } from './player';
import type { Character } from './character';
import { Ghoul, type Beam } from './ghoul/ghoul';
import type { HouseData } from './house/shape';
import { Crumbs } from './ghoul/crumbs';
import { Nav } from './ghoul/nav';
import { GHOUL_PARTS } from './ghoul/rig';
import { TONES, dye, skinRelief } from './ghoul/skin';

// Los ghouls de las casas: uno en cada una de las medianas y grandes, en lo más oscuro donde haya sitio para pelear, siempre el mismo para la misma semilla. Van y vienen con su casa.

interface Den { nav: Nav; ghouls: Ghoul[] }
const SMALL = ['choza'];        // las casas en las que no cabe una pelea: ahí no hay
const ROOM = 30;                // lo que necesita entre los pies y la pared a la que mira (px)
const ACTIVE = 700;             // a más distancia de su casa que esto, ni respiran (px)

/** La misma pieza con menos filas por el medio: los extremos quedan como están */
function shorten(t: Texture, rows: number): Texture {
  const cv = document.createElement('canvas'), w = cv.width = t.width, h = cv.height = t.height - rows, g = cv.getContext('2d')!, k = h >> 1, img = t.source.resource as CanvasImageSource;
  g.drawImage(img, 0, 0, w, k, 0, 0, w, k);
  g.drawImage(img, 0, k + rows, w, h - k, 0, k, w, h - k);
  const out = Texture.from(cv);
  out.source.scaleMode = 'nearest';
  return out;
}

export class Ghouls {
  readonly container = new Container();
  /** Las mismas piezas, con su relieve (ghoul/skin.ts) */
  readonly relief = new Container();
  private skin = new Map<Texture, Texture>();
  /** El haz de la linterna (lo pone main.ts al dibujarla) */
  readonly beam: Beam = { on: false, x: 0, y: 0, angle: 0, dist: 0 };
  onStep: ((x: number, y: number, vx: number) => void) | null = null;
  onBleed: Ghoul['onBleed'] = null;
  onAsh: Ghoul['onAsh'] = null;
  /** Los trozos que se les caen al consumirse */
  readonly crumbs: Crumbs;
  /** El cuerpo dibujado del personaje, para echársele encima (null = no pelean) */
  victim: Character | null = null;
  private dead = new Set<number>();          // las casas que ya no tienen
  private dens = new Map<House, Den>();
  private settling = new Map<House, Generator<void, Den>>();      // las que se están preparando

  /** tex = sus piezas, en cada color de piel */
  private constructor(private world: World, private houses: Houses, private tex: Record<string, Texture>[]) {
    this.crumbs = new Crumbs(world);
    this.crumbs.onAsh = (x, y) => this.onAsh?.(x, y);
    this.container.addChild(this.crumbs.container); this.relief.addChild(this.crumbs.relief);
  }

  static async create(world: World, houses: Houses) {
    const tex: Record<string, Texture> = {};
    const more = Array.from({ length: GHOUL_HEADS - 1 }, (_, i) => [`head_${i + 1}`, `jaw_${i + 1}`]).flat();
    if (GHOULS) await Promise.all([...GHOUL_PARTS, ...more].map(async (n) => { const t = tex[n] = await Assets.load<Texture>(`./assets/critters/ghoul_${n}.png`); t.source.scaleMode = 'nearest'; }));
    ['upper_arm', 'lower_arm'].forEach((n, i) => { if (tex[n]) tex[n] = shorten(tex[n], GHOUL_ARM[i]); });
    const g = new Ghouls(world, houses, TONES.map((c) => dye(tex, c)));
    for (const [i, [n, t]] of Object.entries(tex).entries()) { const r = skinRelief(t, i * 2); for (const own of g.tex) g.skin.set(own[n], r); }
    for (const t of [...g.tex.flatMap((own) => Object.values(own)), ...g.skin.values()]) keep(t);
    return g;
  }

  /** Sus piezas: ese color de piel y esa cabeza, con la mandíbula del mismo número (tint y head, 0..1), y con qué ronchas (spots) */
  private pieces(tint: number, head: number, spots: number): [Record<string, Texture>, number, number] {
    const tone = tint * TONES.length | 0, n = head * GHOUL_HEADS | 0, tex = this.tex[tone];
    return [n ? { ...tex, head: tex[`head_${n}`], jaw: tex[`jaw_${n}`] } : tex, tone, spots];
  }

  get list(): Ghoul[] { return [...this.dens.values(), ...(this.open ? [this.open.den] : [])].flatMap((d) => d.ghouls); }

  /** El de pruebas, a campo abierto: su «casa» es una caja invisible con el terreno de alrededor de donde empiezas */
  private open: { den: Den; box: House } | null = null;
  private field(p: Player) {
    const { world } = this, W = 4000, X = Math.round(p.x) - W / 2, ys: number[] = [];
    for (let x = 0; x < W; x += 8) ys.push(Math.ceil(world.surfaceHeight(X + x)));
    const Y = Math.round(Math.min(...ys)) - 130, H = Math.round(Math.max(...ys)) + 60 - Y;
    const tiles = new Uint8Array(W * H), gs = new Float32Array(W).fill(H);
    for (let x = 0; x < W; x++) { const top = ys[x >> 3] + ((ys[(x >> 3) + 1] ?? ys[x >> 3]) - ys[x >> 3]) * (x % 8) / 8 - Y; for (let y = 0; y < H; y++) tiles[y * W + x] = y < top ? 1 : 2; }
    const nav = new Nav({ w: W, h: H, tiles, gs, ox: 0, oy: 0 } as unknown as HouseData);
    return { nav, box: { X, Y, im: { w: W, h: H } } as unknown as House };
  }
  private wild(p: Player) {
    const { world } = this, { nav, box } = this.field(p), { X, Y, im } = box, W = im.w, H = im.h, at = nav.at(W / 2 - 170, world.surfaceHeight(p.x - 170) - Y) ?? nav.nearest(W / 2 - 170, H / 2);
    if (!at) return null;
    const g = new Ghoul(world, ...this.pieces(Math.random(), Math.random(), Math.random() * 1e6 | 0), this.skin, { x: X + at.x, y: Y + at.y - 2 }, 1, false);
    g.mood = 'rouse';
    this.join(g);
    return { den: { nav, ghouls: [g] }, box };
  }

  /** Prepara una casa por partes, una por fotograma (de golpe se notaba el parón) */
  private *settle(h: House): Generator<void, Den> {
    const nav = new Nav(h.im); yield;
    const nooks = SMALL.includes(h.site.kind) ? [] : nav.nooks(this.world.shared.uniforms.uSunDir as Float32Array); yield;
    const R = (k: number) => hashSeq(h.site.seed, 7717, k);
    const lairs = nooks.map((s) => {
      // De cara a la pared que tenga más cerca, que es darte la espalda
      const wall = (d: number) => { for (let k = 0; k < 60; k++) for (const y of [24, 40, 50]) if (h.im.tiles[(s.y - y) * h.im.w + s.x + d * k] !== 1) return k; return 60; };
      const face = wall(1) < wall(-1) ? 1 : -1, back = Math.max(0, Math.min(ROOM - wall(face), wall(-face) - 12));    // (encorvado, la cabeza le asoma por delante)
      return { x: h.X + s.x - face * back, y: h.Y + s.y - 2, face };
    });
    const ghouls = lairs.slice(0, this.dead.has(h.site.seed) ? 0 : 1).map((s) => {
      const g = new Ghoul(this.world, ...this.pieces(R(9), R(11), h.site.seed), this.skin, s, s.face, R(3) < 0.5);
      g.lairs = lairs;
      g.onDeath = () => this.dead.add(h.site.seed);
      return g;
    });
    while (enlargeNext()) yield;
    for (const g of ghouls) this.join(g);
    return { nav, ghouls };
  }

  private grip = new Container();
  private gripRT: RenderTexture | null = null;
  /** La silueta de lo que va por delante del personaje cuando uno lo tiene en el suelo (null = nada), del tamaño de la vista */
  drawGrip(renderer: Renderer, x: number, y: number, w: number, h: number): Texture | null {
    const parts = this.list.flatMap((g) => g.over);
    if (!parts.length) return null;
    const rt = this.gripRT ??= RenderTexture.create({ width: w, height: h, scaleMode: 'nearest', dynamic: true });
    if (rt.width !== w || rt.height !== h) rt.resize(w, h);
    while (this.grip.children.length < parts.length) this.grip.addChild(new Sprite());
    this.grip.children.forEach((c, i) => {
      const s = c as Sprite, p = parts[i];
      s.visible = !!p;
      if (p) { s.texture = p.texture; s.position.copyFrom(p.position); s.scale.copyFrom(p.scale); s.anchor.copyFrom(p.anchor); }
    });
    this.grip.position.set(-x, -y);
    renderer.render({ container: this.grip, target: rt, clear: true, clearColor: [0, 0, 0, 0] });
    return rt;
  }

  /** Un puñetazo en (x, y) hacia (dx, dy): si le da a alguno, true */
  hitAt(x: number, y: number, dx: number, dy: number, power = 1) { return this.list.some((g) => g.char.container.visible && g.hitAt(x, y, dx, dy, power)); }

  /** ¿Hay cuerpo de alguno, tal como está dibujado, en (x, y)? */
  bodyAt(x: number, y: number) { return this.list.some((g) => g.char.container.visible && g.aim.bodyAt(x, y)); }

  /** ¿Hay alguno en el suelo a mano de (x, y)? */
  downNear(x: number, y: number) { return this.list.some((g) => g.body.knocked && Math.abs(g.char.anchor.x - x) < 52 && Math.abs(g.char.anchor.y - y) < 40); }

  private join(g: Ghoul) {
    g.char.onStep = (x, y, vx) => this.onStep?.(x, y, vx);
    g.onBleed = (x, y, dx, dy, power) => this.onBleed?.(x, y, dx, dy, power);
    g.onAsh = (x, y) => this.onAsh?.(x, y);
    g.onWaste = (calm) => { if (calm) this.crumbs.shed(g.rig.stacked, g.char.anchor.x, g.char.anchor.y); else this.crumbs.forget(); };
    g.char.container.visible = g.rig.relief.visible = false;           // (hasta que update lo coloque: sus piezas nacen amontonadas en el (0, 0))
    this.container.addChildAt(g.char.container, 0); this.relief.addChildAt(g.rig.relief, 0);      // (los trozos, por delante)
  }
  private remove(g: Ghoul) { for (const r of g.rig.rots) r.dispose(); g.char.container.destroy({ children: true }); g.rig.relief.destroy({ children: true }); }

  /** Un muerto se consume (Ghoul.consume). false = ya no queda nada */
  private lasts(g: Ghoul) { if (g.left <= 0) { this.remove(g); this.crumbs.forget(); } return g.left > 0; }

  private near(h: House, p: Player) { return p.x > h.X - ACTIVE && p.x < h.X + h.im.w + ACTIVE; }
  /** Un paso más de una casa que se está preparando */
  private prepare(h: House) {
    let s = this.settling.get(h);
    if (!s) this.settling.set(h, s = this.settle(h));
    const r = s.next();
    if (r.done) { this.dens.set(h, r.value); this.settling.delete(h); }
  }
  /** Al arrancar: las casas de al lado, enteras */
  ready(p: Player) { if (GHOULS) for (const h of this.houses.placed) while (this.near(h, p) && !this.dens.has(h)) this.prepare(h); }

  update(dt: number, p: Player) {
    if (!GHOULS) return;
    this.crumbs.update(dt, p);
    if (GHOUL_SPAWN) {
      const o = this.open ??= this.wild(p);
      if (o) {
        // (si os vais lejos, la caja se va con vosotros)
        if (Math.abs(p.x - o.box.X - o.box.im.w / 2) > 1500) { const f = this.field(p); o.box = f.box; o.den.nav = f.nav; for (const g of o.den.ghouls) g.forget(); }
        const { X, Y, im } = o.box, near = p.x > X - ACTIVE && p.x < X + im.w + ACTIVE, inside = p.x > X + 60 && p.x < X + im.w - 60 && p.y > Y + 60 && p.y < Y + im.h;
        for (const g of o.den.ghouls) { g.char.container.visible = g.rig.relief.visible = near; if (near) g.update(dt, p, this.victim, this.beam, inside, o.box, o.den.nav); }
        o.den.ghouls = o.den.ghouls.filter((g) => this.lasts(g));
        if (!o.den.ghouls.length) this.open = null;            // (viene otro)
      }
    }
    const placed = new Set(this.houses.placed);
    for (const [h, d] of this.dens) if (!placed.has(h)) { for (const g of d.ghouls) this.remove(g); this.dens.delete(h); }
    for (const h of this.settling.keys()) if (!placed.has(h)) this.settling.delete(h);
    for (const h of placed) {
      const near = this.near(h, p), d = this.dens.get(h);
      if (!d) { if (near) this.prepare(h); continue; }
      for (const g of d.ghouls) {
        g.char.container.visible = g.rig.relief.visible = near;
        if (near) g.update(dt, p, this.victim, this.beam, h.inside, h, d.nav);
      }
      d.ghouls = d.ghouls.filter((g) => this.lasts(g));
    }
  }
}
