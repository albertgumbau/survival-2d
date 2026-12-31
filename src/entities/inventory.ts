import { Assets, BufferImageSource, Container, Texture } from 'pixi.js';
import { CURSOR, ITEM_DEFS, ItemKind, MONITOR } from '../config';
import { M, VhsArt, Warp, padPixels, pixelsOf } from '../fx/vhsArt';
import { MonitorView, Sky } from '../fx/monitor';
import { clamp } from '../util/math';

// El inventario: un monitor que sale por la izquierda al llevar ahí el ratón. Lo que se arrastra dentro deja de estar en el mundo y pasa a ser su
// icono; al sacarlo, al revés. La primera casilla es siempre la de las manos vacías.

const { slot: S, pitch: P, wide: W, glass: G, top: T, bottom: B } = MONITOR;
const FIRST = T + 2, LEFT = 2;                                     // dónde empieza la lista
type Vec = { x: number; y: number };

/** Una casilla. x, y = dónde está dibujada (px de juego, en la lista); glitch = lo que le queda de distorsión */
interface Slot { kind: ItemKind | null; x: number; y: number; glitch: number; luck: number; art: VhsArt }

export class Inventory {
  readonly view = new Container();
  /** El ratón está en el monitor */
  inside = false;
  /** Lo que se lleva cogido dentro, ya en su icono */
  carrying: ItemKind | null = null;
  readonly slots: Slot[] = [];
  /** La elegida (la 0, manos vacías) */
  chosen: Slot;
  private boxes = new Container();
  private open = 0; private peek = 0; private left = -1e4;
  private scroll = 0; private scrollTo = 0; private wheel = 0;
  private at: Vec = { x: 0, y: 0 };
  private pressed: { slot: Slot; x: number; y: number } | null = null;
  private wasAt = 1;                                               // de qué casilla salió lo que se lleva
  private hand: VhsArt; private handGlitch = 0; private handLuck = 0;
  private thumb: VhsArt; private thumbTall = 0;
  private hole: VhsArt;
  private boxCache = new Map<string, BufferImageSource>();

  static async create(terrain: Texture) {
    const icons = {} as Record<ItemKind, Texture>;
    await Promise.all((Object.keys(ITEM_DEFS) as ItemKind[]).map(async (k) => { icons[k] = await Assets.load<Texture>(ITEM_DEFS[k].icon); }));
    return new Inventory(new MonitorView(terrain), icons);
  }

  private constructor(private monitor: MonitorView, private icons: Record<ItemKind, Texture>) {
    this.hand = new VhsArt(this.box(null, false)); this.hole = new VhsArt(this.box(null, false, true)); this.thumb = new VhsArt(this.bar(1));
    this.chosen = this.make(null, 0, 0);
    this.slots.push(this.chosen);
    this.view.addChild(monitor.back, this.hole.view, this.boxes, this.thumb.view, monitor.front, this.hand.view);
  }

  /** Lo que ocupa a la vista por la izquierda (píxeles de pantalla) */
  get right() { return this.view.visible ? Math.max(0, this.left + W * this.scale) : 0; }
  private scale = 1; private tall = 300;
  get selected() { return this.chosen.kind; }

  // ── Dibujos ──
  /** Una casilla con su icono: el marco, el punto de lo que pesa y, si es la elegida, todo de su color. empty = solo el hueco donde va a caer algo */
  private box(kind: ItemKind | null, on: boolean, empty = false) {
    const key = `${kind}${on}${empty}`, hit = this.boxCache.get(key);
    if (hit) return hit;
    const px = new Uint8ClampedArray(S * S * 4), ink = on ? MONITOR.chosen : kind && !empty ? MONITOR.lit : MONITOR.dim;
    const set = (x: number, y: number, c: number[]) => px.set([...c.map((v) => v * 255), 255], (y * S + x) * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const edge = Math.min(x, y, S - 1 - x, S - 1 - y), near = Math.min(Math.abs(x - y), Math.abs(x + y - S + 1));
      if (edge < 2 || !kind && !empty && edge >= 4 && near <= 1) set(x, y, ink);
    }
    if (kind) {
      const i = pixelsOf(this.icons[kind]), ox = (S - i.w) >> 1, oy = (S - i.h) >> 1;
      for (let k = 0; k < i.w * i.h; k++) if (i.px[k * 4 + 3] > 127) set(ox + k % i.w, oy + Math.floor(k / i.w), on ? ink : [i.px[k * 4] / 255, i.px[k * 4 + 1] / 255, i.px[k * 4 + 2] / 255]);
      set(S - 4, S - 4, ink);
    }
    const art = padPixels(px, S, S);
    this.boxCache.set(key, art);
    return art;
  }
  private bar(h: number) {
    const px = new Uint8ClampedArray(h * 4);
    for (let i = 0; i < h; i++) px.set([...MONITOR.dim.map((v) => v * 255), 255], i * 4);
    return padPixels(px, 1, h);
  }
  private make(kind: ItemKind | null, x: number, y: number): Slot {
    const s: Slot = { kind, x, y, glitch: 1, luck: Math.random() * 6, art: new VhsArt(this.box(kind, false)) };
    this.boxes.addChild(s.art.view);
    return s;
  }

  // ── Coger y dejar ──
  private slotAt() { const i = Math.floor((this.at.y - FIRST + this.scroll) / P); return this.at.x < LEFT + S && this.at.y >= T ? this.slots[i] ?? null : null; }
  /** En qué puesto caería lo que se lleva */
  private get place() { return clamp(Math.round((this.at.y - FIRST + this.scroll - S / 2) / P), 1, this.slots.length); }

  /** Algo que se tiene sin haberlo arrastrado, a la cola. show = que el monitor se asome a enseñarlo; from = de dónde viene volando a su casilla (píxeles de pantalla) */
  stock(kind: ItemKind, show = false, from: Vec | null = null) {
    const n = this.slots.length;
    this.slots.push(from ? this.make(kind, (from.x - this.left) / this.scale - S / 2 - LEFT, from.y / this.scale - S / 2 - FIRST + this.scroll) : this.make(kind, 0, n * P));
    if (show) { this.peek = MONITOR.peek; this.scrollTo = this.most; }
  }

  /** Gasta el elegido (lo ha lanzado). Si queda otro igual, ese pasa a la mano */
  spend() {
    const s = this.chosen, i = this.slots.indexOf(s);
    if (!s.kind) return null;
    this.slots.splice(i, 1); s.art.view.destroy();
    this.chosen = this.slots.slice(i).find((o) => o.kind === s.kind) ?? this.slots.find((o) => o.kind === s.kind) ?? this.slots[0];
    return s.kind;
  }

  /** Algo del mundo entra en el monitor */
  take(kind: ItemKind) { this.carrying = kind; this.wasAt = this.slots.length; this.hand.set(this.icon(kind)); this.handGlitch = 1; this.handLuck = Math.random() * 6; }
  /** Y lo que se lleva sale de él */
  give() { const k = this.carrying; this.carrying = null; return k; }
  private icon(kind: ItemKind) {
    const key = `icon ${kind}`, hit = this.boxCache.get(key);
    if (hit) return hit;
    const i = pixelsOf(this.icons[kind]), art = padPixels(i.px, i.w, i.h);
    this.boxCache.set(key, art);
    return art;
  }

  /** Se deja en la casilla que tiene debajo: las demás le hacen sitio */
  private put(i: number) {
    if (!this.carrying) return;
    const s = this.make(this.carrying, this.at.x - S / 2 - LEFT, this.at.y - S / 2 - FIRST + this.scroll);
    this.slots.splice(clamp(i, 1, this.slots.length), 0, s);
    this.carrying = null;
  }
  private lift(s: Slot) {
    const i = this.slots.indexOf(s);
    if (i < 1) return;
    this.slots.splice(i, 1);
    if (this.chosen === s) this.chosen = this.slots[0];
    s.art.view.destroy();
    this.take(s.kind!); this.wasAt = i;
  }

  /** Clic. true = era para el inventario */
  press() {
    if (!this.inside) return false;
    const slot = this.slotAt();
    if (slot) this.pressed = { slot, ...this.at };
    return true;
  }
  release() {
    if (this.pressed) this.choose(this.pressed.slot);              // (un clic sin arrastrar: la elige)
    this.pressed = null;
    this.put(this.place);
  }
  /** Se ha dejado a medias (otra ventana, el mapa): vuelve a donde estaba */
  cancel() { this.pressed = null; this.put(this.wasAt); }

  private choose(s: Slot) {
    if (this.chosen !== s) s.glitch = Math.max(s.glitch, 0.5);
    this.chosen = s;
    const y = this.slots.indexOf(s) * P, room = this.room;
    this.scrollTo = clamp(this.scrollTo, y + S - room, y);
  }
  private get room() { return this.tall - B - FIRST - 2; }
  private get most() { return Math.max(0, (this.slots.length + (this.carrying ? 1 : 0)) * P - 1 - this.room); }

  /** La rueda: dentro mueve la lista; fuera, elige */
  roll(dy: number) {
    if (this.inside) { this.scrollTo = clamp(this.scrollTo + clamp(dy, -120, 120) / 100 * P, 0, this.most); return; }
    this.wheel += dy;
    if (Math.abs(this.wheel) < 50) return;                         // (los paneles táctiles mandan muchos pasos pequeños)
    const n = this.slots.length;
    this.choose(this.slots[(this.slots.indexOf(this.chosen) + Math.sign(this.wheel) + n) % n]);
    this.wheel = 0; this.peek = MONITOR.peek;                      // (se asoma un momento, para ver qué se elige)
  }

  /** mouse = el ratón en píxeles de pantalla (null = no hay, o no toca) */
  update(dt: number, mouse: Vec | null, scale: number, screenH: number) {
    this.scale = scale; this.tall = Math.ceil(screenH / scale);
    this.monitor.forge(this.tall);
    this.peek -= dt;
    const x = mouse ? mouse.x / scale : Infinity, was = this.open;
    const want = x < (this.open > 0.5 ? W + MONITOR.leave : MONITOR.reach) || this.peek > 0;
    this.open += ((want ? 1 : 0) - this.open) * (1 - Math.exp(-dt / (want ? 0.055 : 0.09)));
    if (Math.abs(this.open - (want ? 1 : 0)) < 0.002) this.open = want ? 1 : 0;
    this.left = Math.round(-(1 - this.open) * (W + 1) * scale);
    if (mouse) this.at = { x: (mouse.x - this.left) / scale, y: mouse.y / scale };
    // (para salir hay que pasarse un poco: en el borde no va y viene)
    this.inside = !!mouse && was > 0 && this.at.x < W + (this.inside ? 2 : 0);
    const p = this.pressed;
    if (p && (!this.inside || Math.hypot(this.at.x - p.x, this.at.y - p.y) > 2)) { this.pressed = null; this.lift(p.slot); }
    // La lista sube y baja sola al arrastrar algo hasta sus extremos
    if (this.carrying && this.inside) { const e = this.at.y < T + 8 ? -1 : this.at.y > this.tall - 12 ? 1 : 0; this.scrollTo += e * dt * 120; }
    this.scrollTo = clamp(this.scrollTo, 0, this.most);
    this.scroll += (this.scrollTo - this.scroll) * (1 - Math.exp(-dt / 0.06));
    const gap = this.carrying && this.inside ? this.place : Infinity, k = 1 - Math.exp(-dt / 0.06), calm = Math.exp(-dt / MONITOR.calm);
    this.slots.forEach((s, i) => {
      s.x += (0 - s.x) * k; s.y += ((i + (i >= gap ? 1 : 0)) * P - s.y) * k; s.glitch *= calm;
    });
    this.handGlitch *= calm;
  }

  draw(visible: boolean, w: number, h: number, sky: Sky, dark: number, clock: number) {
    this.view.visible = visible && this.open > 0;
    if (!this.view.visible) return;
    const { scale: s, left } = this, shake = Math.cos(clock * CURSOR.shake);
    this.monitor.draw(true, left, s, w, h, sky, dark, 0);          // (el peso, cuando lo haya)
    const put = (art: VhsArt, x: number, y: number, warp: Warp, show = 1) => art.place(Math.round(left + (x - M) * s), Math.round((y - M) * s), s, w, h, show, warp);
    const still: Warp = { by: 0, luck: 0 };
    for (const o of this.slots) {
      const y = FIRST + o.y - this.scroll;
      o.art.view.visible = y > T - S && y < this.tall;
      o.art.set(this.box(o.kind, o === this.chosen));
      if (o.art.view.visible) put(o.art, LEFT + o.x, y, { by: o.glitch * MONITOR.glitch * shake, luck: o.luck });
    }
    const drop = !!this.carrying && this.inside;
    this.hole.view.visible = this.hand.view.visible = drop;
    if (drop) {
      const i = this.icons[this.carrying!].frame;
      put(this.hole, LEFT, FIRST + this.place * P - this.scroll, still);
      put(this.hand, this.at.x - i.width / 2, this.at.y - i.height / 2, { by: this.handGlitch * MONITOR.glitch * 1.6 * shake, luck: this.handLuck });
    }
    // La barrita de la lista: lo que se ve de ella
    const all = this.slots.length * P - 1, tall = Math.max(8, Math.round(this.room * Math.min(1, this.room / all)));
    if (tall !== this.thumbTall) { this.thumbTall = tall; this.thumb.set(this.bar(tall)); }
    this.thumb.view.visible = true;
    put(this.thumb, G - 3, FIRST + (this.most > 0 ? this.scroll / this.most * (this.room - tall) : 0), still);
  }
}
