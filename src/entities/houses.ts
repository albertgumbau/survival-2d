import { BufferImageSource, Container, Filter, GlProgram, Rectangle, Renderer, RenderTexture, Sprite, Texture, UniformGroup, WebGLRenderer, defaultFilterVert } from 'pixi.js';
import type { World, TilePatch } from '../world/world';
import type { HouseSite } from '../world/gen/houses';
import { housePlan } from '../world/gen/housePlans';
import { HOUSE_FRAGMENT } from '../render/shaders/house';
import type { SpriteLayers } from '../render/spriteLayers';
import type { Player } from './player';
import type { Props } from './props';
import { smooth01 } from '../util/math';
import { mouthDir } from './house/frame';
import type { HouseData, HousePart } from './house/shape';
import { HOUSE_AHEAD, HOUSE_KEEP, HOUSE_WORKERS, HOUSE_BUILD_MARGIN, HOUSE_FADE, THIN_BOXES } from '../config';

// Casas del mundo. Se piden a otro hilo antes de que se vean (house/worker.ts) y se ponen enteras: dibujo, choques y sombra. Por
// fuera se ve la fachada; al entrar se desvanece y queda el corte.

type Uniforms = ReturnType<SpriteLayers['makeUniforms']>;

/** Una imagen a la vista y su filtro: el dibujo y su relieve van en dos imágenes iguales */
class Pane {
  readonly view = new Sprite();
  readonly color = new Container();
  readonly relief = new Container();
  readonly deep = new Container();
  readonly a = RenderTexture.create({ width: 1, height: 1, scaleMode: 'nearest', dynamic: true });
  private b = RenderTexture.create({ width: 1, height: 1, scaleMode: 'nearest', dynamic: true });
  private c = RenderTexture.create({ width: 1, height: 1, scaleMode: 'nearest', dynamic: true });
  private area = new Rectangle();

  constructor(world: World, uniforms: Uniforms, house: UniformGroup) {
    this.view.texture = this.a;
    this.view.visible = false;
    this.view.filters = [new Filter({ glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: HOUSE_FRAGMENT }), resolution: 1, resources: {
      spriteLight: uniforms, houseUniforms: house, terrainUniforms: world.shared, ...world.maps.resources(), uRelieve: this.b.source, uRelieveSampler: this.b.source.style, uDeep: this.c.source, uDeepSampler: this.c.source.style,
      uNormal: world.normal.source, uNormalSampler: world.normal.source.style, uSandNormal: world.sandNormal.source, uSandNormalSampler: world.sandNormal.source.style,
      uOccFlash: world.maps.occFlash.source, uOccFlashSampler: world.maps.occFlash.source.style } })];
  }

  draw(r: Renderer, vx: number, vy: number, zoom: number, w: number, h: number) {
    this.view.visible = this.color.children.some((c) => c.visible);
    if (!this.view.visible) return;
    for (const [c, t] of [[this.color, this.a], [this.relief, this.b], [this.deep, this.c]] as const) {
      if (t.width !== w || t.height !== h) t.resize(w, h);
      c.position.set(-vx / zoom, -vy / zoom); c.scale.set(1 / zoom);
      r.render({ container: c, target: t, clear: true, clearColor: [0, 0, 0, 0] });
    }
    this.area.width = w; this.area.height = h;
    this.view.filterArea = this.area;
  }
}

export interface House {
  site: HouseSite; im: HouseData; X: number; Y: number; body: TilePatch;
  out: Sprite[]; cut: Sprite[]; block: Container;
  open: number;      // cuánto se ha ido la fachada (0..1)
  inside: boolean; insideT: number;
  thin: number[][];  // dónde tiene suelos finos (thinBoxes)
}

/** Al abrirse, primero crecen las paredes en el mapa de luz (tras la fachada) y luego se va ella: nunca se ve el interior a plena luz */
const walls = (open: number) => smooth01(Math.min(1, open * 1.8));
const isInside = (h: House, x: number, y: number) => {
  const c = Math.floor(x) - h.X, r = Math.floor(y) - h.Y;
  return c >= 0 && r >= 0 && c < h.im.w && r < h.im.h && (h.im.tiles[r * h.im.w + c] & 1) === 1;      // (hueco o suelo fino)
};

/** Los suelos finos de una casa: la caja de cada uno (x0, y0, x1, y1), con 2 px de margen */
const thinBoxes = (im: HouseData) => {
  const all: number[][] = [];
  for (let x = 0; x < im.w; x++) for (let y = 0; y < im.h; y++) {
    if (im.tiles[y * im.w + x] !== 3) continue;
    let e = y; while (e < im.h && im.tiles[e * im.w + x] === 3) e++;
    const b = all.find((q) => q[2] >= x - 2 && q[1] <= e && q[3] >= y);
    if (b) { b[1] = Math.min(b[1], y); b[2] = x; b[3] = Math.max(b[3], e); } else all.push([x, y, x, e]);
    y = e;
  }
  return all.filter((b) => b[2] - b[0] > 3).map(([a, b, c, d]) => [a - 2, b - 2, c + 3, d + 2]);
};

/** ¿Toca el cuerpo una pared de la casa puesta en (X, Y)? */
const hits = (p: Player, X: number, Y: number, im: HouseData) => {
  for (let y = 0; y <= 70; y += 5) for (const dx of [-7, 0, 6]) {
    const c = Math.floor(p.x + dx) - X, r = Math.floor(p.y - 1 - y) - Y;
    if (c >= 0 && r >= 0 && c < im.w && r < im.h && im.tiles[r * im.w + c] === 2) return true;
  }
  return false;
};

export class Houses {
  /** Las capas, de atrás adelante: el corte y la fachada */
  readonly view = new Container();
  private house = new UniformGroup({ uStreet: { value: 0, type: 'f32' }, uGround: { value: 0, type: 'f32' } });
  private inner: Pane;
  private outer: Pane;
  private list = new Map<number, House>();
  /** Dibujadas (puestas o no) y con qué sol; y las que se están dibujando */
  private built = new Map<number, { im: HouseData; sun: [number, number] }>();
  private busy = new Set<number>();
  /** Imágenes que faltan por subir a la gráfica: una por fotograma, antes de que se vean */
  private cold: Sprite[] = [];
  private idle: Worker[] = [];
  private onReady: (() => void) | null = null;

  constructor(private world: World, seed: number, private uniforms: Uniforms, private props: Props) {
    this.inner = new Pane(world, uniforms, this.house);
    this.outer = new Pane(world, uniforms, this.house);
    this.view.addChild(this.inner.view, this.outer.view);
    const n = Math.max(1, Math.min(HOUSE_WORKERS, Math.floor((navigator.hardwareConcurrency || 4) / 3)));
    for (let i = 0; i < n; i++) {
      const worker = new Worker(new URL('./house/worker.ts', import.meta.url), { type: 'module' });
      worker.postMessage({ seed, ground: world.ground });
      worker.onmessage = (e: MessageEvent<{ cell: number; im: HouseData; sun: [number, number] }>) => {
        const { cell, im, sun } = e.data;
        this.idle.push(worker); this.busy.delete(cell);
        if (!this.list.has(cell)) this.built.set(cell, { im, sun });
        this.onReady?.();
      };
      this.idle.push(worker);
    }
  }

  /** Manda dibujar las que faltan entre x0 y x1, las de más cerca de x primero */
  private ask(x: number, x0: number, x1: number) {
    if (!this.idle.length) return;
    const sun = this.world.shared.uniforms.uSunDir as Float32Array;
    // (las que aún no se han puesto se repiten si el sol se ha movido: llevan pintadas sus manchas)
    const old = (c: number) => { const b = this.built.get(c); return !b || !this.list.has(c) && Math.hypot(b.sun[0] - sun[0], b.sun[1] - sun[1]) > 0.05; };
    const want = this.world.housesNear(x0, x1).filter((s) => !this.busy.has(s.cell) && old(s.cell)).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
    for (const s of want.slice(0, this.idle.length)) {
      this.busy.add(s.cell);
      this.idle.pop()!.postMessage({ cell: s.cell, kind: s.kind, house: s.seed, x: s.x, y: s.y, sun: [sun[0], sun[1]] });
    }
  }

  /** ¿Están puestas las casas de alrededor de x? */
  loaded(x: number, margin = 0) { return this.world.housesNear(x - margin, x + margin).every((s) => this.list.has(s.cell)); }

  /** Las que están puestas ahora mismo */
  get placed(): Iterable<House> { return this.list.values(); }

  /** Cuánto de dentro de una casa se está viendo (0..1) */
  get opened() { let o = 0; for (const h of this.list.values()) o = Math.max(o, h.open); return o; }
  /** ¿Está el personaje dentro de una casa? */
  get indoors() { return [...this.list.values()].some((h) => h.inside); }

  /** ¿Está el personaje metido en una pared? */
  blocked(p: Player) { return [...this.list.values()].some((h) => hits(p, h.X, h.Y, h.im)); }

  /** Al arrancar: espera a las casas que se verán primero */
  async preload(viewX: number, viewW: number) {
    const x = viewX + viewW / 2, m = viewW / 2;
    for (;;) {
      this.ask(x, x - m, x + m);
      this.install(null, x - m, x + m);
      if (this.loaded(x, m)) return;
      await new Promise<void>((r) => { this.onReady = r; });
      this.onReady = null;
    }
  }

  /** La casa más cercana a x (dónde ponerse para verla de frente a su puerta) */
  nearest(x: number): { x: number; y: number } | null {
    for (let d = 2000; d < 40000; d += 4000) {
      const s = this.world.housesNear(x - d, x + d).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
      if (s) { const to = s.x + mouthDir(s.seed) * (housePlan(s.kind, s.seed).mouth + 70); return { x: to, y: this.world.surfaceHeight(to) }; }
    }
    return null;
  }

  private sprites(p: HousePart, X: number, Y: number, w: number, h: number) {
    // (el mapa de obstáculos tiene un punto cada 2 px, justo en la raya entre dos píxeles de esto: ahí se promedian, linear)
    const make = (data: Uint8Array | undefined, scaleMode: 'nearest' | 'linear' = 'nearest') => {
      if (!data) return null;
      const s = new Sprite(new Texture({ source: new BufferImageSource({ resource: data, width: w, height: h, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode }) }));
      s.position.set(X, Y);
      return s;
    };
    return { deep: make(p.deep), color: make(p.color), normal: make(p.normal), cut: make(p.cut)!, cutNormal: make(p.cutNormal)!, occ: make(p.occ, 'linear')! };
  }

  /** Pone las que ya están dibujadas (nunca encima del personaje: si está donde irá una pared, se espera a que se aparte) */
  private install(p: Player | null, x0: number, x1: number) {
    for (const site of this.world.housesNear(x0, x1)) {
      const b = this.built.get(site.cell);
      if (!b || this.list.has(site.cell) || p && hits(p, site.x + b.im.ox, site.y + b.im.oy, b.im)) continue;
      this.place(site, b.im);
    }
  }

  place(site: HouseSite, im: HouseData) {
    const X = site.x + im.ox, Y = site.y + im.oy, s = this.sprites(im, X, Y, im.w, im.h), block = new Container();
    block.addChild(s.occ);
    this.outer.color.addChild(s.color!); this.outer.relief.addChild(s.normal!); this.outer.deep.addChild(s.deep!);
    this.inner.color.addChild(s.cut); this.inner.relief.addChild(s.cutNormal);
    const body = { x: X, y: Y, w: im.w, h: im.h, tiles: im.tiles };
    const h: House = { site, im, X, Y, body, out: [s.color!, s.normal!, s.deep!], cut: [s.cut, s.cutNormal], block, open: 0, inside: false, insideT: 0, thin: thinBoxes(im) };
    this.world.addPatch(body);
    this.cold.push(...h.out, ...h.cut, s.occ);
    this.list.set(site.cell, h);
    return h;
  }

  private remove(h: House) {
    this.world.removePatch(h.body);
    for (const s of [...h.out, ...h.cut, ...h.block.children as Sprite[]]) { s.removeFromParent(); s.destroy({ texture: true, textureSource: true }); }
    h.block.destroy();
    this.list.delete(h.site.cell);
  }

  /** Cada fotograma: pide las que se acercan, quita las lejanas, y lo que pasa en la que está el personaje */
  update(dt: number, p: Player, viewX: number, viewW: number) {
    dt = Math.min(dt, 1 / 30);
    this.ask(viewX + viewW / 2, viewX - HOUSE_AHEAD, viewX + viewW + HOUSE_AHEAD);
    this.install(p, viewX - HOUSE_BUILD_MARGIN, viewX + viewW + HOUSE_BUILD_MARGIN);
    for (const h of this.list.values()) {
      const s = h.site;
      if (s.x + s.half <= viewX - HOUSE_BUILD_MARGIN * 1.5 || s.x - s.half >= viewX + viewW + HOUSE_BUILD_MARGIN * 1.5) this.remove(h);
    }
    // De las guardadas, si hay muchas, fuera la más lejana
    if (this.built.size > HOUSE_KEEP) {
      const off = (c: number) => Math.abs(this.world.houseSite(c)!.x - viewX - viewW / 2), c = [...this.built.keys()].filter((c) => !this.list.has(c)).sort((a, b) => off(b) - off(a))[0];
      if (c !== undefined && off(c) > viewW / 2 + HOUSE_AHEAD) this.built.delete(c);
    }
    for (const h of this.list.values()) {
      const v = p.view(), now = isInside(h, v.x, v.y - (p.knocked ? 6 : 24));
      h.insideT = now === h.inside ? 0 : h.insideT + dt;      // (un instante de margen: en una grieta no parpadea)
      if (h.insideT > 0.08) { h.inside = now; h.insideT = 0; }
      h.open = Math.max(0, Math.min(1, h.open + (h.inside ? dt : -dt) / HOUSE_FADE));
    }
    const T = this.world.shared.uniforms.uThin as Float32Array, on = [...this.list.values()].filter((h) => h.open > 0).sort((a, b) => b.open - a.open)
      .flatMap((h) => h.thin.map(([a, b, c, d]) => [h.X + a, h.Y + b, h.X + c, h.Y + d]));
    for (let i = 0; i < THIN_BOXES; i++) T.set(on[i] ?? [0, 0, 0, 0], i * 4);
  }

  /** Antes de pintar el mapa de obstáculos: las paredes, encima de los trozos de terreno */
  blockLight(viewX: number, viewW: number) {
    let street = 0, ground = 0;
    for (const h of this.list.values()) {
      // Cerrada no tapa nada (es una fachada al sol). Al abrirse, las paredes van creciendo en el mapa: la luz no cambia de golpe
      h.block.visible = h.open > 0 && h.X < viewX + viewW + 600 && h.X + h.im.w > viewX - 600;
      for (const s of h.block.children) s.alpha = walls(h.open);
      if (h.block.visible) street = Math.max(street, Math.min(1, h.open * 8));
      ground = Math.max(ground, smooth01(Math.max(0, h.open * 2 - 1)));
      this.world.maps.occContainer.addChild(h.block);
    }
    this.house.uniforms.uStreet = street;
    this.house.uniforms.uGround = ground;
  }

  /** Para la linterna las casas cerradas también están: pone sus paredes en el mapa de obstáculos. ¿Hay alguna cerca? (después de blockLight y su mapa) */
  blockFlash(viewX: number, viewW: number) {
    let any = false;
    for (const h of this.list.values()) {
      if (h.open >= 1 || h.X > viewX + viewW + 600 || h.X + h.im.w < viewX - 600) continue;
      any = h.block.visible = true;
      for (const s of h.block.children) s.alpha = 1;
    }
    return any;
  }

  /** La fachada tal y como se ve ahora, si hay alguna a la vista: va por delante del personaje */
  get front(): Texture | null { return this.outer.view.visible ? this.outer.a : null; }

  draw(r: Renderer, vx: number, vy: number, viewW: number, zoom: number, w: number, h: number) {
    const next = this.cold.shift();
    if (next && !next.destroyed) (r as WebGLRenderer).texture.initSource(next.texture.source);
    for (const o of this.list.values()) {
      const seen = o.X < vx + viewW && o.X + o.im.w > vx, a = 1 - smooth01(Math.max(0, (o.open - 0.35) / 0.65));
      for (const s of o.cut) s.visible = seen && o.open > 0.1;
      for (const s of o.out) s.visible = seen && a > 0;
      o.out[0].alpha = a;
      this.props.fade(o.site.x - o.site.half * 0.85, o.site.x + o.site.half * 0.85, a);     // y lo que crece delante, con ella
    }
    (this.uniforms.uniforms.uView as Float32Array).set([vx, vy]);
    this.inner.draw(r, vx, vy, zoom, w, h);
    this.outer.draw(r, vx, vy, zoom, w, h);
  }
}
