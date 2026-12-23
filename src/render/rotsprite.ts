import { Sprite, Texture } from 'pixi.js';

// RotSprite: girar pixel art sin que se deforme. La pieza se amplía 8 veces con Scale2x (tres pasadas, que redondean
// los bordes como lo haría un artista), se gira, y se vuelve a muestrear a su tamaño. Se hace al cargar, para un
// número fijo de ángulos; en el juego solo se elige la imagen del ángulo más cercano (con histéresis, así no
// parpadea entre dos ángulos vecinos cuando el giro cambia muy poco).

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

interface RotSet { tex: (Texture | undefined)[]; anchorX: number; anchorY: number; size: number; steps: number; get(i: number): Texture }
const cache = new Map<string, RotSet>();

/**
 * Las imágenes giradas de una textura, girando alrededor de su punto de anclaje (ax, ay en 0..1).
 * La ampliación se hace una vez; cada ángulo se gira la primera vez que se pide (así los sprites grandes no tardan al cargar).
 */
function build(key: string, texture: Texture, ax: number, ay: number, STEPS = STEPS_DEFAULT): RotSet {
  const hit = cache.get(key);
  if (hit) return hit;
  const f = texture.frame, w = Math.round(f.width), h = Math.round(f.height);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d')!;
  ctx.drawImage(texture.source.resource as CanvasImageSource, f.x, f.y, w, h, 0, 0, w, h);
  let big: Uint32Array = new Uint32Array(ctx.getImageData(0, 0, w, h).data.buffer.slice(0));
  let bw = w, bh = h;
  for (let i = 0; i < 3; i++) { big = scale2x(big, bw, bh); bw *= 2; bh *= 2; }

  // Lienzo cuadrado con el pivote en el centro (más su parte fraccionaria, para que el ángulo 0 sea idéntico al original)
  const px = ax * w, py = ay * h;
  const R = Math.max(Math.hypot(px, py), Math.hypot(w - px, py), Math.hypot(px, h - py), Math.hypot(w - px, h - py));
  const N = 2 * Math.ceil(R) + 2;
  const fx = px - Math.floor(px), fy = py - Math.floor(py);
  const cx = N / 2 + fx, cy = N / 2 + fy;
  const make = (s: number): Texture => {
    const a = (s / STEPS) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const out = document.createElement('canvas');
    out.width = N; out.height = N;
    const octx = out.getContext('2d')!;
    const img = octx.createImageData(N, N);
    const dst = new Uint32Array(img.data.buffer);
    for (let oy = 0; oy < N; oy++) for (let ox = 0; ox < N; ox++) {
      // centro del píxel de salida, girado al revés, en coordenadas de la imagen original
      const dx = ox + 0.5 - cx, dy = oy + 0.5 - cy;
      const sx = ca * dx + sa * dy + px, sy = -sa * dx + ca * dy + py;
      const bx = Math.floor(sx * 8), by = Math.floor(sy * 8);
      if (bx < 0 || by < 0 || bx >= bw || by >= bh) continue;
      dst[oy * N + ox] = big[by * bw + bx];
    }
    octx.putImageData(img, 0, 0);
    const t = Texture.from(out);
    t.source.scaleMode = 'nearest';
    return t;
  };
  const tex: (Texture | undefined)[] = new Array(STEPS);
  const set: RotSet = { tex, anchorX: cx / N, anchorY: cy / N, size: N, steps: STEPS, get: (i) => tex[i] ?? (tex[i] = make(i)) };
  cache.set(key, set);
  return set;
}

/** Deja hecha la ampliación (lo lento) de una textura que se pedirá con rotated(): al cargar, no a mitad de partida */
export const prepare = (key: string, texture: Texture, ax: number, ay: number) => { build(key, texture, ax, ay); };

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
  constructor(readonly sprite: Sprite, key: string, texture: Texture, ax: number, ay: number, steps = 192) {     // (el doble de fino: el final de un hueso largo no salta un píxel entero)
    this.set = build(key, texture, ax, ay, steps);
  }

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
  }
}
