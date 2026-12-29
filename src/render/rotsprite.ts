import { PLAYER_BLOOD } from '../config';
import { BufferImageSource, Sprite, Texture } from 'pixi.js';

// RotSprite: girar pixel art sin que se deforme. La pieza se amplía 8 veces con Scale2x (tres pasadas, que redondean
// los bordes como lo haría un artista), se gira, y se vuelve a muestrear a su tamaño. Se hace al cargar, para un
// número fijo de ángulos; en el juego solo se elige la imagen del ángulo más cercano (con histéresis, así no
// parpadea entre dos ángulos vecinos cuando el giro cambia muy poco).

/** El color de las manchas en un dibujo sin relieve */
const inkOf = ([r, g, b]: number[]) => (0xff000000 | b << 16 | g << 8 | r) >>> 0, INK = inkOf(PLAYER_BLOOD);
const STEPS_DEFAULT = 96;                          // ángulos por vuelta (3.75° cada uno); las piezas grandes pueden pedir más

/** Scale2x (EPX): duplica el tamaño conservando bordes nítidos */
function scale2x(src: Uint32Array, w: number, h: number): Uint32Array {
  // (las piezas son diminutas: 3 pasadas = 8x, se hace una vez al cargar)
  const out = new Uint32Array(w * 2 * h * 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, P = src[i];
    const A = y > 0 ? src[i - w] : 0, B = x < w - 1 ? src[i + 1] : 0, C = x > 0 ? src[i - 1] : 0, D = y < h - 1 ? src[i + w] : 0;
    const o = (y * 2) * (w * 2) + x * 2;
    out[o] = C === A && C !== D && A !== B ? A : P;
    out[o + 1] = A === B && A !== C && B !== D ? B : P;
    out[o + w * 2] = D === C && D !== B && C !== A ? C : P;
    out[o + w * 2 + 1] = B === D && B !== A && D !== C ? D : P;
  }
  return out;
}

/** 0 en las grietas y hasta 1 lejos de ellas: las líneas donde un ruido suave pasa por la mitad */
const CRACKS = 7;
function crack(x: number, y: number) {
  const X = x / CRACKS, Y = y / CRACKS, i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const at = (a: number, b: number) => { const q = Math.sin((i + a) * 127.1 + (j + b) * 311.7) * 43758.5453; return q - Math.floor(q); };
  return 2 * Math.abs((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v - 0.5);
}

/** Lo ancho que es el filo quemado de lo que se va deshaciendo, y lo oscuro que queda (de lo que falta para que caiga) */
const CHAR = 0.13, SOOT = 0.32;

/** burn = deshaciéndose: cuándo cae cada píxel (0..1) y por dónde va. big = la pieza ampliada 8 veces; w, h = su tamaño; px, py = su pivote; mask = sus píxeles manchados; ink = de qué color (sin él, se apunta en el verde: es un relieve) */
interface RotSet { tex: (Texture | undefined)[]; anchorX: number; anchorY: number; size: number; steps: number; big: Uint32Array; w: number; h: number; px: number; py: number; mask?: Uint8Array; ink?: number; burn?: { when: Float32Array; at: number }; get(i: number): Texture }
const cache = new Map<string, RotSet>();
/** Las que aún no se han pedido: se amplían al usarlas, o de una en una con enlargeNext() */
const cold: { ready(): boolean; set: RotSet }[] = [];

/** Los píxeles de una textura */
function read(texture: Texture): Uint32Array {
  const f = texture.frame, cv = document.createElement('canvas'), w = cv.width = Math.round(f.width), h = cv.height = Math.round(f.height);
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(texture.source.resource as CanvasImageSource, f.x, f.y, w, h, 0, 0, w, h);
  return new Uint32Array(ctx.getImageData(0, 0, w, h).data.buffer);
}
const kept = new WeakMap<Texture, Uint32Array>();
/** Para lo que se estrena a mitad de partida: deja leídos sus píxeles al cargar. Leer luego un dibujo es esperar a la gráfica (hasta 50 ms) */
export const keep = (texture: Texture) => { kept.set(texture, read(texture)); };

/** La textura ampliada 8 veces, con el color ya multiplicado */
export function enlarge(texture: Texture, w: number, h: number): Uint32Array {
  let big: Uint32Array = (kept.get(texture) ?? read(texture)).slice();
  let bw = w, bh = h;
  // El color, ya multiplicado por su opacidad: así se sube tal cual
  for (let i = 0; i < big.length; i++) {
    const c = big[i], a = c >>> 24, m = (s: number) => Math.round(((c >>> s) & 255) * a / 255) << s;
    if (a < 255) big[i] = (a << 24 | m(16) | m(8) | m(0)) >>> 0;
  }
  for (let i = 0; i < 3; i++) { big = scale2x(big, bw, bh); bw *= 2; bh *= 2; }
  return big;
}

/**
 * Las imágenes giradas de una textura, girando alrededor de su punto de anclaje (ax, ay en 0..1).
 * La ampliación se hace una vez; cada ángulo se gira la primera vez que se pide (así los sprites grandes no tardan al cargar).
 */
function build(key: string, texture: Texture, ax: number, ay: number, STEPS = STEPS_DEFAULT): RotSet {
  const hit = cache.get(key);
  if (hit) return hit;
  const w = Math.round(texture.frame.width), h = Math.round(texture.frame.height);
  // Lienzo cuadrado con el pivote en el centro (más su parte fraccionaria, para que el ángulo 0 sea idéntico al original)
  const px = ax * w, py = ay * h;
  const R = Math.max(Math.hypot(px, py), Math.hypot(w - px, py), Math.hypot(px, h - py), Math.hypot(w - px, h - py));
  const N = 2 * Math.ceil(R) + 2;
  const fx = px - Math.floor(px), fy = py - Math.floor(py);
  const cx = N / 2 + fx, cy = N / 2 + fy;
  const tex: (Texture | undefined)[] = new Array(STEPS);
  let big: Uint32Array | null = null;
  const set: RotSet = { tex, anchorX: cx / N, anchorY: cy / N, size: N, steps: STEPS, get big() { return big ??= enlarge(texture, w, h); }, w, h, px, py, get: (i) => tex[i] ?? (tex[i] = turn(set, i)) };
  cache.set(key, set); cold.push({ ready: () => !!big, set });
  return set;
}

/** La pieza girada s pasos. old = una imagen suya que se pinta de nuevo, en vez de estrenar otra */
function turn({ big, w, h, px, py, mask, ink, burn, size: N, steps, anchorX, anchorY }: RotSet, s: number, old?: Texture): Texture {
    const a = (s / steps) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), bw = w * 8, bh = h * 8, cx = anchorX * N, cy = anchorY * N;
    const dst = old ? new Uint32Array((old.source.resource as Uint8Array).buffer) : new Uint32Array(N * N);      // (sin lienzo: crear uno por imagen se nota cuando se estrenan muchas a la vez)
    for (let oy = 0; oy < N; oy++) for (let ox = 0; ox < N; ox++) {
      // centro del píxel de salida, girado al revés, en coordenadas de la imagen original
      const dx = ox + 0.5 - cx, dy = oy + 0.5 - cy;
      const sx = ca * dx + sa * dy + px, sy = -sa * dx + ca * dy + py;
      const bx = Math.floor(sx * 8), by = Math.floor(sy * 8);
      if (bx < 0 || by < 0 || bx >= bw || by >= bh) continue;
      let c = big[by * bw + bx];
      if (burn && c) {
        const left = burn.when[(by >> 3) * w + (bx >> 3)] - burn.at;
        if (left < 0) { dst[oy * N + ox] = 0; continue; }
        if (left < CHAR && burn.at > 0) { const k = SOOT + (left / CHAR > 0.6 ? 0.3 : 0); c = ((c & 0xff000000) | ((c >>> 16 & 255) * k) << 16 | ((c >>> 8 & 255) * k) << 8 | (c & 255) * k) >>> 0; }
      }
      dst[oy * N + ox] = mask && mask[(by >> 3) * w + (bx >> 3)] && c >>> 24 > 127 ? ink ?? (c | 0xff00) : c;
    }
    if (old) { old.source.update(); return old; }
    return new Texture({ source: new BufferImageSource({ resource: new Uint8Array(dst.buffer), width: N, height: N, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode: 'nearest' }) });
}

/** Deja hecha la ampliación (lo lento) de una textura que se pedirá con rotated(): al cargar, no a mitad de partida */
export const prepare = (key: string, texture: Texture, ax: number, ay: number) => { void build(key, texture, ax, ay).big; };
/** Amplía una de las que esperan. false = no queda ninguna */
export function enlargeNext() {
  for (let c; (c = cold.pop());) if (!c.ready()) { void c.set.big; return true; }
  return false;
}

/** Textura girada con RotSprite (el ángulo se redondea al paso más cercano) y su anclaje */
export function rotated(key: string, texture: Texture, ax: number, ay: number, angle: number, steps = STEPS_DEFAULT) {
  const set = build(key, texture, ax, ay, steps);
  const STEPS = set.steps;
  const i = ((Math.round(angle / (Math.PI * 2) * STEPS) % STEPS) + STEPS) % STEPS;
  return { texture: set.get(i), anchorX: set.anchorX, anchorY: set.anchorY };
}

/** Un sprite que se dibuja girado con RotSprite. Se le pone la rotación como siempre y luego se llama a apply(). */
export class RotSprite {
  private set: RotSet;
  private idx = 0;
  private twin: { sprite: Sprite; set: RotSet } | null = null;
  constructor(readonly sprite: Sprite, private key: string, texture: Texture, private ax: number, private ay: number, private steps = 192) {     // (el doble de fino: el final de un hueso largo no salta un píxel entero)
    this.set = build(key, texture, ax, ay, steps);
  }

  /** Otra imagen de la misma pieza (su relieve) que va siempre con ella: mismo sitio, mismo giro */
  mirror(tag: string, texture: Texture): Sprite {
    const sprite = new Sprite(texture);
    this.twin = { sprite, set: build(this.key + tag, texture, this.ax, this.ay, this.steps) };
    return sprite;
  }

  // Manchas propias de esta pieza (las giradas de siempre las comparten todas las iguales): van en el verde de su relieve o, si no tiene, en su dibujo
  private own: { set: RotSet; base: RotSet; mask: Uint8Array; count: number; area: number; version: number } | null = null;

  private ink = INK;
  /** Sangra de este color (sin relieve; si no se dice, del jugador) */
  bleeds(color: number[]) { this.ink = inkOf(color); return this; }

  /** De un punto del mundo al píxel de la pieza que hay ahí dibujado */
  private pixel(x: number, y: number) {
    const s = this.sprite, S = this.set, a = (this.idx / S.steps) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a), dx = (x - s.x) * Math.sign(s.scale.x), dy = y - s.y;
    return { x: Math.floor(c * dx + n * dy + S.px), y: Math.floor(-n * dx + c * dy + S.py) };
  }
  private solid(x: number, y: number) { const { w, h, big, burn } = this.set; return x >= 0 && y >= 0 && x < w && y < h && !(burn && burn.when[y * w + x] < burn.at) && big[(y * 8 + 4) * w * 8 + x * 8 + 4] >>> 24 > 127; }
  /** Los puntos que más sobresalen de su contorno, desde el pivote y sin girar (px) */
  hull(): { x: number; y: number }[] {
    const { w, h, px, py } = this.set, best = Array.from({ length: 16 }, () => ({ v: -Infinity, x: 0, y: 0 }));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!this.solid(x, y)) continue;
      best.forEach((b, i) => { const a = i * Math.PI / 8, X = x + 0.5 - px, Y = y + 0.5 - py, v = X * Math.cos(a) + Y * Math.sin(a); if (v > b.v + 1e-6) { b.v = v; b.x = X; b.y = Y; } });
    }
    return best.filter((b, i) => b.v > -Infinity && best.findIndex((o) => o.x === b.x && o.y === b.y) === i).map(({ x, y }) => ({ x, y }));
  }
  /** ¿Hay pieza dibujada en ese punto del mundo? */
  covers(x: number, y: number) { const p = this.pixel(x, y); return this.solid(p.x, p.y); }

  /** Mancha los píxeles de la pieza para los que on(x, y, i) es cierto (x, y = en el mundo; i = qué píxel de la pieza es), hasta cubrir `most` de ella (0..1) */
  stain(on: (x: number, y: number, i: number) => boolean, most: number) {
    const { twin, sprite: s } = this;
    const { w, h, px, py, steps } = this.set, a = (this.idx / steps) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a), f = Math.sign(s.scale.x), hits: number[] = [];
    if (this.own && this.own.count >= this.own.area * most || this.ash && !twin) return;           // (deshaciéndose, su dibujo ya no se mancha)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (this.own?.mask[y * w + x] || !this.solid(x, y)) continue;
      const dx = x + 0.5 - px, dy = y + 0.5 - py;
      if (on(s.x + (c * dx - n * dy) * f, s.y + n * dx + c * dy, y * w + x)) hits.push(y * w + x);
    }
    if (!hits.length) return;
    if (!this.own) {
      let area = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (this.solid(x, y)) area++;
      const base = twin ? twin.set : this.set, done: number[] = [], mask = new Uint8Array(w * h), own = { set: { ...base, mask, ink: twin ? undefined : this.ink, tex: [] as (Texture | undefined)[] }, base, mask, count: 0, area, version: 0 };
      own.set.get = (i) => { if (done[i] !== own.version) { own.set.tex[i] = turn(own.set, i, own.set.tex[i]); done[i] = own.version; } return own.set.tex[i]!; };
      this.own = own; if (twin) twin.set = own.set; else this.set = own.set;
    }
    const o = this.own;
    for (const i of hits) o.mask[i] = 1;
    o.count += hits.length; o.version++;
    (twin?.sprite ?? s).texture = o.set.get(this.idx);
  }

  /** El centro de lo dibujado, en el mundo */
  get middle() { const S = this.set, a = this.angle * Math.sign(this.sprite.scale.x), dx = S.w / 2 - S.px, dy = S.h / 2 - S.py; return { x: this.sprite.x + (Math.cos(a) * dx - Math.sin(a) * dy) * Math.sign(this.sprite.scale.x), y: this.sprite.y + Math.sin(a) * dx + Math.cos(a) * dy }; }
  private ash: { set: RotSet; when: Float32Array; at: number; version: number } | null = null;
  /** Empieza a poder perder píxeles: imágenes suyas, aparte de las que comparte */
  private kindle() {
    if (this.ash) return this.ash;
    const when = this.order(), done: number[] = [], burn = { when, at: 0 }, set: RotSet = { ...this.set, burn, tex: [] }, ash = this.ash = { set, when, at: 0, version: 0 };
    set.get = (i) => { if (done[i] !== ash.version) { set.tex[i] = turn(set, i, set.tex[i]); done[i] = ash.version; } return set.tex[i]!; };
    this.set = set;
    return ash;
  }
  /** Se deshace: at = lo que ya falta (0..1), a mordiscos grandes que entran por los bordes. Devuelve un punto del mundo de donde acaba de caer algo, si ha caído */
  erode(at: number): { x: number; y: number } | null {
    if (at <= (this.ash?.at ?? 0)) return null;
    const { w, h } = this.set;
    const A = this.kindle(), was = A.at, S = this.set, s = this.sprite;
    let n = 0, hit = -1;
    for (let i = 0; i < w * h; i++) if (A.when[i] >= was && A.when[i] < at && this.solid(i % w, i / w | 0) && Math.random() * ++n < 1) hit = i;
    A.at = S.burn!.at = at; A.version++; s.visible = at < 1; if (this.twin) this.twin.sprite.visible = s.visible;
    s.texture = S.get(this.idx);
    if (hit < 0) return null;
    const a = (this.idx / S.steps) * Math.PI * 2, c = Math.cos(a), d = Math.sin(a), dx = hit % w + 0.5 - S.px, dy = (hit / w | 0) + 0.5 - S.py;
    return { x: s.x + (c * dx - d * dy) * Math.sign(s.scale.x), y: s.y + d * dx + c * dy };
  }
  /** Lo que tiene dibujado ahora: cada píxel del mundo, con su color y su relieve (ya teñidos) */
  pixels(on: (x: number, y: number, color: number, relief: number) => void) {
    const { sprite: s, twin } = this;
    if (!s.visible) return;
    const N = this.set.size, f = Math.sign(s.scale.x), X = s.x - s.anchor.x * N * f, Y = s.y - s.anchor.y * N, look = (q: Sprite) => new Uint32Array((q.texture.source.resource as Uint8Array).buffer), A = look(s), B = twin && look(twin.sprite), ta = s.tint, tb = twin?.sprite.tint ?? 0xffffff;
    const thin = (c: number) => (s.alpha >= 1 ? c : ((c >>> 24) * s.alpha << 24 | (c >>> 16 & 255) * s.alpha << 16 | (c >>> 8 & 255) * s.alpha << 8 | (c & 255) * s.alpha) >>> 0);        // (las alas se transparentan)
    const dye = (c: number, t: number) => (t === 0xffffff ? c : ((c & 0xff000000) | (c >>> 16 & 255) * (t & 255) / 255 << 16 | (c >>> 8 & 255) * (t >> 8 & 255) / 255 << 8 | (c & 255) * (t >> 16) / 255) >>> 0);
    for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) if (A[k] >>> 24 > 127) on(Math.floor(X + (i + 0.5) * f), Math.floor(Y + j + 0.5), thin(dye(A[k], ta)), B ? dye(B[k], tb) : 0);
  }
  /** Pierde de golpe los píxeles que caen en esos puntos del mundo */
  cut(gone: (x: number, y: number) => boolean) {
    const { sprite: s } = this;
    if (!s.visible) return;
    const { w, h, px, py, steps } = this.set, a = (this.idx / steps) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a), f = Math.sign(s.scale.x), hits: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - px, dy = y + 0.5 - py;
      if (this.solid(x, y) && gone(Math.floor(s.x + (c * dx - n * dy) * f), Math.floor(s.y + n * dx + c * dy))) hits.push(y * w + x);
    }
    if (!hits.length) return;
    const A = this.kindle();
    for (const i of hits) A.when[i] = -1;
    A.version++; s.texture = this.set.get(this.idx);
  }
  /** Cuándo cae cada píxel (0..1, repartido por igual): primero se agrieta, y las grietas se van abriendo. Van por el mundo, no por la pieza:
   *  las que se tapan unas a otras se cortan por el mismo sitio, y salen cachos enteros. Lo de fuera y lo de arriba, algo antes */
  private order() {
    const { w, h, px, py, steps } = this.set, { sprite: s } = this, v = new Float32Array(w * h), ids: number[] = [], M = w + 6, full = new Uint8Array(M * (h + 6));
    const a = (this.idx / steps) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a), f = Math.sign(s.scale.x), tall = Math.max(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (this.solid(x, y)) { full[(y + 3) * M + x + 3] = 1; ids.push(y * w + x); }
    for (const i of ids) {
      const x = i % w, y = i / w | 0, k = (y + 3) * M + x + 3, dx = x + 0.5 - px, dy = y + 0.5 - py, up = n * dx + c * dy;
      let deep = 16;
      for (let b = -3; b <= 3; b++) for (let e = -3; e <= 3; e++) if (!full[k + b * M + e]) deep = Math.min(deep, e * e + b * b);
      v[i] = crack(s.x + (c * dx - n * dy) * f, s.y + up) + Math.sqrt(deep) * 0.05 + 0.25 * up / tall;
    }
    ids.sort((p, q) => v[p] - v[q]).forEach((i, k) => { v[i] = (k + 0.5) / ids.length; });
    return v;
  }

  /** Se le va quitando: cada píxel manchado, con esa probabilidad (1 = limpia del todo) */
  wash(k: number) {
    const { own: o, twin } = this;
    if (!o) return;
    for (let i = 0; i < o.mask.length; i++) if (o.mask[i] && (k >= 1 || Math.random() < k)) { o.mask[i] = 0; o.count--; }
    o.version++;
    const clean = o.count <= 0;
    if (clean) { if (twin) twin.set = o.base; else this.set = o.base; }
    (twin?.sprite ?? this.sprite).texture = (clean ? o.base : o.set).get(this.idx);
    if (clean) this.dispose();
  }

  /** Suelta las imágenes que son solo suyas (manchadas o deshaciéndose). Solo su memoria en la gráfica: Pixi puede tenerlas aún en un grupo ya
   *  hecho, y si se destruyen (destroy) falla al dibujarlo y el juego se queda congelado. Lo demás se va solo cuando nadie las usa */
  dispose() { for (const t of [...this.own?.set.tex ?? [], ...this.ash?.set.tex ?? []]) t?.source.unload(); this.own = this.ash = null; }

  /** Prepara un giro que aún no se haya usado (y el de su relieve). false = ya los tiene todos */
  warm() {
    if (this.ash || this.own && !this.twin) return false;
    for (; this.ready < this.set.steps; this.ready++) {
      const i = this.ready, a = this.set, b = this.own ? undefined : this.twin?.set;      // (manchada, sus giros se hacen al usarlos)
      if (a.tex[i] && (!b || b.tex[i])) continue;
      a.get(i); b?.get(i);
      return true;
    }
    return false;
  }
  private ready = 0;

  /** El giro con el que está dibujado (sprite.rotation se queda a 0) */
  get angle() { return ((this.idx * Math.PI * 2) / this.set.steps) * (this.sprite.scale.x < 0 ? -1 : 1); }

  /** Cambia la rotación del sprite por la imagen ya girada más cercana (stick = pasos que se tiene que apartar para cambiar) */
  apply(stick = 0.65) {
    const s = this.sprite;
    // Con el sprite reflejado (scale.x < 0), girar la imagen al revés equivale a lo que hacía la rotación
    const a = s.rotation * (s.scale.x < 0 ? -1 : 1);
    const STEPS = this.set.steps;
    const step = (Math.PI * 2) / STEPS;
    const cur = this.idx * step;
    let d = a - cur;
    d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
    if (Math.abs(d) > step * stick) this.idx = ((Math.round(a / step) % STEPS) + STEPS) % STEPS;
    s.texture = this.set.get(this.idx);
    // El anclaje, en un píxel entero de la imagen: así todas las piezas comparten cuadrícula aunque se dibujen a la finura de la pantalla
    const n = this.set.size, ax = this.set.anchorX * n, ay = this.set.anchorY * n;
    s.anchor.set((s.scale.x < 0 ? Math.floor(ax + 0.5) : Math.ceil(ax - 0.5)) / n, Math.ceil(ay - 0.5) / n);
    s.rotation = 0;
    if (!this.twin) return;
    const t = this.twin.sprite;
    t.texture = this.twin.set.get(this.idx);
    t.position.copyFrom(s.position); t.scale.copyFrom(s.scale); t.anchor.copyFrom(s.anchor);
  }
}

/** Va preparando giros de estas piezas a ratos muertos, `ms` por fotograma: así no se hacen todos de golpe la primera vez que se mueven mucho */
export function warm(rots: RotSprite[], ms: number) {
  const end = performance.now() + ms;
  for (const r of rots) while (r.warm()) if (performance.now() > end) return;
}
