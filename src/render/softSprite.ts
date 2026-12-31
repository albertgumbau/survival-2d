import { BufferImageSource, Sprite, Texture } from 'pixi.js';
import { enlarge } from './rotsprite';

/** Lo deformado que está algo blando. Desde su centro y en los ejes del mundo: a, b = estirado (a > 0, a lo ancho; b, en diagonal);
 *  dx, dy = lo que se queda atrás lo que está lejos de (gx, gy), el punto por donde se le sujeta (px) */
export interface Shape { a: number; b: number; dx: number; dy: number; gx: number; gy: number }

/**
 * RotSprite para lo que además se deforma: la misma ampliación (Scale2x tres veces) y el mismo muestreo a su tamaño, pero cada píxel
 * pasa antes por la deformación. Nunca hay medios píxeles. Tiene su propia imagen, que se repinta solo cuando cambia.
 */
export class SoftSprite {
  readonly sprite: Sprite;
  readonly size: number;                                   // lado de la imagen
  readonly px: Uint32Array;                                // lo que tiene pintado ahora
  readonly at: number;                                     // en qué píxel de la imagen cae la posición del sprite
  readonly radius: number;
  /** Cambia cada vez que se repinta */
  version = 0;
  private big: Uint32Array;
  private w: number; private h: number;
  private source: BufferImageSource;
  private last = [9, 9, 9, 9, 9, 9, 9];

  constructor(texture: Texture) {
    const w = this.w = Math.round(texture.frame.width), h = this.h = Math.round(texture.frame.height);
    this.big = enlarge(texture, w, h);
    this.radius = Math.hypot(w, h) / 2;
    const N = this.size = 2 * Math.ceil(this.radius * 1.7) + 2;
    this.at = N / 2;
    const bytes = new Uint8Array(N * N * 4);
    this.px = new Uint32Array(bytes.buffer);
    this.source = new BufferImageSource({ resource: bytes, width: N, height: N, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode: 'nearest' });
    this.sprite = new Sprite(new Texture({ source: this.source }));
    this.sprite.anchor.set(0.5);
  }

  /** Los puntos que más sobresalen del dibujo, desde su centro y sin girar */
  hull() {
    const { w, h, big } = this, out: { x: number; y: number }[] = [];
    for (let i = 0; i < 16; i++) {
      const c = Math.cos(i * Math.PI / 8), s = Math.sin(i * Math.PI / 8);
      let best = -Infinity, at = { x: 0, y: 0 };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const X = x + 0.5 - w / 2, Y = y + 0.5 - h / 2, v = X * c + Y * s;
        if (big[(y * 8 + 4) * w * 8 + x * 8 + 4] >>> 24 > 127 && v > best + 1e-6) { best = v; at = { x: X, y: Y }; }
      }
      if (!out.some((o) => o.x === at.x && o.y === at.y)) out.push(at);
    }
    return out;
  }

  /** Le quita un bocado: un círculo de radio r en (x, y), desde su centro y sin girar. El borde que queda, del color más oscuro del dibujo */
  bite(x: number, y: number, r: number) {
    const { w, h, big } = this, W = w * 8, light = (c: number) => (c & 255) + (c >>> 8 & 255) + (c >>> 16 & 255);
    let ink = 0, dark = Infinity;
    for (const c of big) if (c >>> 24 > 250 && light(c) < dark) { dark = light(c); ink = c; }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const d = Math.hypot(i + 0.5 - w / 2 - x, j + 0.5 - h / 2 - y);
      if (d > r + 1) continue;
      for (let b = j * 8; b < j * 8 + 8; b++) for (let a = i * 8; a < i * 8 + 8; a++) if (big[b * W + a] >>> 24) big[b * W + a] = d <= r ? 0 : ink;
    }
    this.last.fill(9);
  }

  /** ¿Hay algo pintado en ese punto del mundo? */
  covers(x: number, y: number) {
    const i = Math.floor(x - this.sprite.x + this.at), j = Math.floor(y - this.sprite.y + this.at), N = this.size;
    return i >= 0 && j >= 0 && i < N && j < N && this.px[j * N + i] >>> 24 > 127;
  }

  /** Lo pinta girado q y deformado. Si apenas ha cambiado, se queda como estaba */
  paint(q: number, m: Shape) {
    const R = this.radius, now = [q * R, m.a * R, m.b * R, m.dx, m.dy, m.gx * 0.3, m.gy * 0.3];
    if (now.every((v, i) => Math.abs(v - this.last[i]) < 0.12)) return;
    this.last = now;
    const { size: N, px, big, w, h } = this, c = Math.cos(q), s = Math.sin(q), det = 1 / (1 - m.a * m.a - m.b * m.b), W = w * 8, H = h * 8;
    // El centro, con su medio píxel si el lado es impar: sin girar ni deformar, sale el dibujo tal cual
    const ox = N / 2 + (w % 2) / 2, oy = N / 2 + (h % 2) / 2, far = 1 / (4 * R * R);
    for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) {
      const x = i + 0.5 - ox, y = j + 0.5 - oy;
      let u = x, v = y;
      for (let n = 0; n < 5; n++) { const e = u - m.gx, f = v - m.gy, t = Math.min(1, (e * e + f * f) * far); u = x - m.dx * t; v = y - m.dy * t; }
      const X = ((1 - m.a) * u - m.b * v) * det, Y = ((1 + m.a) * v - m.b * u) * det;
      const bx = Math.floor((c * X + s * Y + w / 2) * 8), by = Math.floor((-s * X + c * Y + h / 2) * 8);
      px[k] = bx < 0 || by < 0 || bx >= W || by >= H ? 0 : big[by * W + bx];
    }
    this.version++;
    this.source.update();
  }

  // (solo su memoria en la gráfica: ver RotSprite.dispose)
  dispose() { this.source.unload(); }
}

/** A dónde va a parar un punto del dibujo: girado c, s y deformado */
export function bend(x: number, y: number, c: number, s: number, m: Shape, R: number) {
  const X = c * x - s * y, Y = s * x + c * y, u = (1 + m.a) * X + m.b * Y, v = m.b * X + (1 - m.a) * Y;
  const e = u - m.gx, f = v - m.gy, t = Math.min(1, (e * e + f * f) / (4 * R * R));
  return { x: u + m.dx * t, y: v + m.dy * t };
}
