import { Assets, Container, RenderTexture, Sprite, Texture, type Renderer } from 'pixi.js';
import { GHOULS, GHOUL_ARM, GHOUL_HEADS, GHOUL_SPAWN } from '../config';
import { hashSeq } from '../util/random';
import type { World } from '../world/world';
import type { House, Houses } from './houses';
import type { Player } from './player';
import type { Character } from './character';
import { Ghoul, type Beam } from './ghoul/ghoul';
import type { HouseData } from './house/shape';
import { Crumbs } from './ghoul/crumbs';
import { Nav } from './ghoul/nav';
import { Yard } from './ghoul/yard';
import { GHOUL_PARTS } from './ghoul/rig';
import { TONES, dye, skinRelief } from './ghoul/skin';

// Los ghouls de las casas: uno en cada una, en lo más oscuro, siempre el mismo para la misma semilla. Van y vienen con su casa.

interface Den { nav: Nav; ghouls: Ghoul[]; /** La casa con la calle de alrededor, para salir a por ti */ yard?: Yard }
const ROOM = 30;                // lo que necesita entre los pies y la pared a la que mira (px)
const LOST = 4;                 // si sale y se queda donde ya no hay mundo a tu alrededor, tarda estos s en volver a su rincón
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

  private settle(h: House): Den {
    const nav = new Nav(h.im), nooks = nav.nooks(this.world.shared.uniforms.uSunDir as Float32Array), R = (k: number) => hashSeq(h.site.seed, 7717, k);
    const ghouls = nooks.slice(0, this.dead.has(h.site.seed) ? 0 : 1).map((s, i) => {
      // De cara a la pared que tenga más cerca, que es darte la espalda
      const wall = (d: number) => { for (let k = 0; k < 60; k++) for (const y of [24, 40, 50]) if (h.im.tiles[(s.y - y) * h.im.w + s.x + d * k] !== 1) return k; return 60; };
      const face = wall(1) < wall(-1) ? 1 : -1, back = Math.max(0, Math.min(ROOM - wall(face), wall(-face) - 12));    // (encorvado, la cabeza le asoma por delante)
      const g = new Ghoul(this.world, ...this.pieces(R(9), R(11), h.site.seed), this.skin, { x: h.X + s.x - face * back, y: h.Y + s.y - 2 }, face, R(3 + i) < 0.5);
      g.onDeath = () => this.dead.add(h.site.seed);
      this.join(g);
      return g;
    });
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
    this.container.addChildAt(g.char.container, 0); this.relief.addChildAt(g.rig.relief, 0);      // (los trozos, por delante)
  }
  private remove(g: Ghoul) { for (const r of g.rig.rots) r.dispose(); g.char.container.destroy({ children: true }); g.rig.relief.destroy({ children: true }); }

  /** Un muerto se consume (Ghoul.consume). false = ya no queda nada */
  private lasts(g: Ghoul) { if (g.left <= 0) { this.remove(g); this.crumbs.forget(); } return g.left > 0; }

  /** ¿Hay mundo hecho ahí? (lo que no lo está cuenta como roca: se quedaría dentro) */
  private around(x: number, y: number) { return this.world.inHouse(x, y - 20) || [-150, 0, 150].every((d) => this.world.isLoaded(x + d, y - 20) && this.world.isLoaded(x + d, y + 30)); }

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
    for (const h of placed) {
      const near = p.x > h.X - ACTIVE && p.x < h.X + h.im.w + ACTIVE;
      let d = this.dens.get(h);
      if (!near && !d) continue;
      if (!d) this.dens.set(h, d = this.settle(h));
      for (const g of d.ghouls) {
        const b = g.body, on = g.out ? this.around(b.x, b.y) : near;
        g.char.container.visible = g.rig.relief.visible = on;
        g.astray = g.out && !on ? g.astray + dt : 0;
        if (g.astray > LOST && !g.dead) g.recall();
        if (!on) continue;
        // El mapa de fuera se va haciendo mientras te persigue por dentro
        if (g.awake && !g.dead) (d.yard ??= new Yard(this.world, h)).work(0.8);
        const Y = d.yard;
        if (Y?.ready && !h.inside && g.follows && Y.holds(p.x, p.y)) g.follow(h, d.nav);
        g.settles(h.inside);
        if (g.out && Y) g.update(dt, p, this.victim, this.beam, g.mood !== 'home' || h.inside, Y.box, Y.nav);
        else g.update(dt, p, this.victim, this.beam, h.inside, h, d.nav);
      }
      d.ghouls = d.ghouls.filter((g) => this.lasts(g));
    }
  }
}
