import { BufferImageSource, Container, Renderer, Sprite, Texture, UniformGroup, WebGLRenderer } from 'pixi.js';
import type { World, TilePatch } from '../world/world';
import type { Player } from './player';
import type { Props } from './props';
import type { NestData, NestHole } from './nest/shape';
import { Pane, type Uniforms } from './houses';
import { NEST_AHEAD, NEST_CELL, NEST_KEEP, NEST_STIR } from '../config';

// Nidos de coleópteros del mundo: terreno de más, macizo. Otro hilo busca el sitio de cada tramo y lo dibuja antes de que se vea
// (nest/worker.ts); aquí se ponen y se quitan. Los bichos que viven en ellos son cosa de beetles.ts.

export interface Nest { cell: number; x: number; holes: NestHole[]; im: NestData; body: TilePatch; views: Sprite[]; block: Sprite }

/** Lo que hay encogido dentro de un agujero lleno, a los t segundos: un bulto grande (cabeza y lomo) y, al otro lado, uno pequeño (una pata)
 *  que a ratos empuja. Se gira despacio, se para y vuelve, sin ritmo fijo. q: el de cada agujero. Bultos: [x, y, radio, empuje], en partes del radio */
const curled = (t: number, q: number): [number, number, number, number][] => {
  const turn = q + 1.5 * Math.sin(t * 0.23 + q) + 0.8 * Math.sin(t * 0.61 + q * 2.1) + 0.3 * Math.sin(t * 1.37 + q * 0.7);
  const off = 0.34 + 0.12 * Math.sin(t * 0.43 + q * 1.3), leg = turn + Math.PI + 0.7 * Math.sin(t * 0.79 + q * 3.1), out = 0.5 + 0.5 * Math.sin(t * 0.97 + q * 1.9 + Math.sin(t * 0.37 + q));
  const kick = out * out * (3 - 2 * out);
  return [[off * Math.cos(turn), off * Math.sin(turn), 0.58, 1], [(0.45 + 0.3 * kick) * Math.cos(leg), (0.45 + 0.3 * kick) * Math.sin(leg), 0.34, 0.25 + 0.85 * kick]];
};

export class Nests {
  readonly view: Container;
  private pane: Pane;
  /** Lo que mueve la carne: pisadas [x, y, hundido, -] y bultos dentro de los agujeros llenos [x, y, radio, px que empujan] (ver shaders/house.ts) */
  private flesh = new UniformGroup({ uStreet: { value: 0, type: 'f32' }, uGround: { value: 0, type: 'f32' }, uSkyTop: { value: new Float32Array(4), type: 'vec4<f32>' }, uSkyLow: { value: new Float32Array(3), type: 'vec3<f32>' },
    uPokes: { value: new Float32Array(8 * 4), type: 'vec4<f32>', size: 8 }, uPokeCount: { value: 0, type: 'f32' },
    uLumps: { value: new Float32Array(20 * 4), type: 'vec4<f32>', size: 20 }, uLumpCount: { value: 0, type: 'f32' } });
  /** Agujeros que se abren (+) o se cierran (-) al pasar un bicho: [x, y, radio, px] (los pone beetles.ts) */
  lips: number[][] = [];
  private pokes: { x: number; y: number; s: number; leg: number }[] = [];
  private list = new Map<number, Nest>();
  /** Lo que ha dicho el otro hilo de cada tramo (null = ahí no hay) */
  private built = new Map<number, NestData | null>();
  private busy: number | null = null;
  private cold: Sprite[] = [];
  private worker: Worker;
  private onReady: (() => void) | null = null;

  constructor(private world: World, seed: number, private uniforms: Uniforms, private props: Props) {
    this.pane = new Pane(world, uniforms, this.flesh);
    this.view = this.pane.view;
    this.worker = new Worker(new URL('./nest/worker.ts', import.meta.url), { type: 'module' });
    this.worker.postMessage({ seed });
    world.crew.tell(this.worker);
    this.worker.onmessage = (e: MessageEvent<{ cell: number; im: NestData | null }>) => { this.busy = null; this.built.set(e.data.cell, e.data.im); this.onReady?.(); };
  }

  /** Los tramos entre x0 y x1 (cada nido queda entero en el suyo) */
  private cells(x0: number, x1: number) { const o: number[] = []; for (let c = Math.floor(x0 / NEST_CELL); c <= Math.floor(x1 / NEST_CELL); c++) o.push(c); return o; }

  private ask(x: number, x0: number, x1: number) {
    if (this.busy !== null) return;
    const off = (c: number) => Math.abs((c + 0.5) * NEST_CELL - x), c = this.cells(x0, x1).filter((c) => !this.built.has(c)).sort((a, b) => off(a) - off(b))[0];
    if (c === undefined) return;
    this.busy = c;
    this.worker.postMessage({ cell: c });
  }

  /** ¿Está ya puesto lo que hay alrededor de x? */
  loaded(x: number, margin = 0) { return this.cells(x - margin, x + margin).every((c) => { const im = this.built.get(c); return im === null || im && (this.list.has(c) || im.x > x + margin || im.x + im.w < x - margin); }); }

  get placed(): Iterable<Nest> { return this.list.values(); }
  /** ¿Hay alguno entre x0 y x1? (de los que ya se conocen) */
  any(x0: number, x1: number) { return [...this.built.values()].some((im) => im && im.x < x1 && im.x + im.w > x0); }
  /** El más cercano a x de los que ya se conocen, esté puesto o no */
  around(x: number) {
    let best: { cell: number; x: number } | null = null;
    for (const [cell, im] of this.built) if (im?.holes.length) { const at = (im.x0 + im.x1) / 2; if (!best || Math.abs(at - x) < Math.abs(best.x - x)) best = { cell, x: at }; }
    return best;
  }
  has(n: Nest) { return this.list.get(n.cell) === n; }

  /** Al arrancar: espera a lo que se verá primero */
  async preload(viewX: number, viewW: number) {
    const x = viewX + viewW / 2, m = viewW / 2 + 200;
    for (;;) {
      this.ask(x, x - m, x + m);
      this.install(null, x - m, x + m);
      if (this.loaded(x, m)) return;
      await new Promise<void>((r) => { this.onReady = r; });
      this.onReady = null;
    }
  }

  /** El más cercano a x (de momento, entre los que se conocen: se van buscando) */
  async nearest(x: number): Promise<{ x: number; y: number } | null> {
    for (let d = 0; d < 12; d++) for (const s of d ? [-d, d] : [0]) {
      const c = Math.floor(x / NEST_CELL) + s;
      while (!this.built.has(c)) {
        if (this.busy === null) { this.busy = c; this.worker.postMessage({ cell: c }); }
        await new Promise((r) => setTimeout(r, 30));
      }
      const im = this.built.get(c);
      if (im) { const to = im.x0 - 60; return { x: to, y: this.world.surfaceHeight(to) }; }
    }
    return null;
  }

  /** Pone los ya dibujados (nunca encima del personaje: se espera a que se aparte) */
  private install(p: Player | null, x0: number, x1: number) {
    for (const c of this.cells(x0, x1)) {
      const im = this.built.get(c);
      if (!im || this.list.has(c) || im.x > x1 || im.x + im.w < x0) continue;
      if (p && p.x > im.x - 12 && p.x < im.x + im.w + 12 && p.y > im.y && p.y < im.y + im.h) continue;
      const make = (data: Uint8Array, scaleMode: 'nearest' | 'linear' = 'nearest') => {
        const s = new Sprite(new Texture({ source: new BufferImageSource({ resource: data, width: im.w, height: im.h, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode }) }));
        s.position.set(im.x, im.y);
        return s;
      };
      const color = make(im.color), normal = make(im.normal), deep = make(im.deep), block = make(im.occ, 'linear');
      this.pane.color.addChild(color); this.pane.relief.addChild(normal); this.pane.deep.addChild(deep);
      const body = { x: im.x, y: im.y, w: im.w, h: im.h, tiles: im.tiles };
      this.world.addPatch(body);
      this.cold.push(color, normal, deep, block);
      this.list.set(c, { cell: c, x: (im.x0 + im.x1) / 2, holes: im.holes, im, body, views: [color, normal, deep], block });
    }
  }

  private remove(n: Nest) {
    this.world.removePatch(n.body);
    for (const s of [...n.views, n.block]) { s.removeFromParent(); s.destroy({ texture: true, textureSource: true }); }
    this.props.bury(n.im.x, n.im.x + n.im.w, () => false, true);
    this.list.delete(n.cell);
  }

  /** Cada fotograma: pide los que se acercan y quita los lejanos */
  update(p: Player, viewX: number, viewW: number) {
    const mid = viewX + viewW / 2;
    this.ask(mid, viewX - NEST_AHEAD, viewX + viewW + NEST_AHEAD);
    this.install(p, viewX - NEST_KEEP, viewX + viewW + NEST_KEEP);
    for (const n of this.list.values()) if (n.im.x + n.im.w < viewX - NEST_KEEP * 1.5 || n.im.x > viewX + viewW + NEST_KEEP * 1.5) this.remove(n);
    // Se guarda lo que dijo de cada tramo, pero no los dibujos de los que quedan muy lejos
    if (this.built.size > 24) for (const c of this.built.keys()) if (!this.list.has(c) && Math.abs((c + 0.5) * NEST_CELL - mid) > viewW / 2 + NEST_AHEAD + NEST_CELL * 2) this.built.delete(c);
  }

  /** Antes de pintar el mapa de obstáculos. Para el sol no tapan (como la fachada de una casa); para la linterna sí: blockFlash */
  blockLight() { for (const n of this.list.values()) { n.block.visible = false; this.world.maps.occContainer.addChild(n.block); } }

  /** Los pone en el mapa de la linterna. ¿Hay alguno cerca? */
  blockFlash(viewX: number, viewW: number) {
    let any = false;
    for (const n of this.list.values()) if (n.im.x < viewX + viewW + 600 && n.im.x + n.im.w > viewX - 600) any = n.block.visible = true;
    return any;
  }

  /** El nido del que es la carne en (x, y) */
  of(x: number, y: number): Nest | null {
    for (const n of this.list.values()) { const { im } = n, c = Math.floor(x) - im.x, r = Math.floor(y) - im.y; if (c >= 0 && r >= 0 && c < im.w && r < im.h && im.tiles[r * im.w + c] === 2) return n; }
    return null;
  }
  /** El que se pisa con los pies en (x, y) */
  under(x: number, y: number) { for (const d of [0, -6, 6]) { const n = this.of(x + d, y + 3); if (n) return n; } return null; }
  /** Lo enfadado que está cada uno (lo dice beetles.ts): lo de los agujeros llenos se revuelve más */
  mood: (n: Nest) => number = () => 0;
  private stirred = new Map<number, number>();

  /** La carne cede bajo los pies, como la arena (World.updateFootprints), y al soltarla vuelve despacio. Solo se ve: no cambia los choques */
  animate(dt: number, feet: { x: number; y: number; down: boolean }[]) {
    for (const n of this.list.values()) this.stirred.set(n.cell, (this.stirred.get(n.cell) ?? 0) + dt * (1 + 5 * Math.min(1, this.mood(n))));
    feet.forEach((f, i) => {
      let cur = this.pokes.find((p) => p.leg === i);
      if (cur && (!f.down || Math.abs(cur.x - f.x) > 1.5)) { cur.leg = -1; cur = undefined; }
      if (!cur && f.down && this.of(f.x, f.y + 3)) {
        if (this.pokes.length >= 8) this.pokes.shift();
        this.pokes.push({ x: f.x, y: f.y, s: 0, leg: i });
      }
    });
    for (const p of this.pokes) p.s = p.leg >= 0 ? Math.min(1, p.s + dt / 0.22) : p.s - dt / 0.9;
    this.pokes = this.pokes.filter((p) => p.leg >= 0 || p.s > 0);
  }

  /** Lo que se mueve la carne de los que se ven */
  private stir(seen: Nest[]) {
    const u = this.flesh.uniforms, a = u.uPokes as Float32Array, b = u.uLumps as Float32Array;
    this.pokes.forEach((p, i) => a.set([p.x, p.y, p.s * p.s * (3 - 2 * p.s), 0], i * 4));
    const all = seen.flatMap((n) => n.im.full.map((q) => ({ q, t: this.stirred.get(n.cell) ?? 0 }))).slice(0, 8).flatMap(({ q, t }) => curled(t, q.x * 0.7).map(([x, y, r, k]) => [q.x + x * q.r, q.y + y * q.r, r * q.r, k * q.r * NEST_STIR]));
    all.unshift(...this.lips.slice(0, 4)); all.length = Math.min(all.length, 20);
    all.forEach((q, i) => b.set(q, i * 4));
    u.uPokeCount = this.pokes.length; u.uLumpCount = all.length;
  }

  draw(r: Renderer, vx: number, vy: number, viewW: number, viewH: number, zoom: number, w: number, h: number) {
    const next = this.cold.shift();
    if (next && !next.destroyed) (r as WebGLRenderer).texture.initSource(next.texture.source);
    const shown: Nest[] = [];
    for (const n of this.list.values()) {
      const { im, views } = n;
      const seen = im.x < vx + viewW && im.x + im.w > vx && im.y < vy + viewH && im.y + im.h > vy;
      for (const s of views) s.visible = seen;
      if (seen) shown.push(n);
      if (seen) this.props.bury(im.x, im.x + im.w, (x, y) => { const c = Math.floor(x) - im.x, r = Math.floor(y) - im.y; return c >= 0 && r >= 0 && c < im.w && r < im.h && im.tiles[r * im.w + c] === 2; });
    }
    this.stir(shown);
    (this.uniforms.uniforms.uView as Float32Array).set([vx, vy]);
    this.pane.draw(r, vx, vy, zoom, w, h);
  }
}
