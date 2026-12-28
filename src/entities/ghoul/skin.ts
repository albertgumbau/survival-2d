import { Texture } from 'pixi.js';
import { clamp } from '../../util/math';
import { hashSeq } from '../../util/random';

// El relieve del ghoul: de cada pieza de su dibujo sale una imagen igual con su altura (rojo, px / SKIN_HIGH), que usa
// shaders/flesh.ts. Solo el bulto de la pieza, sin mirar el dibujo: los detalles (costillas, dientes, agujeros) son los
// del dibujo, y el relieve no se inventa otros que choquen con ellos.

export const SKIN_HIGH = 10;

/** Colores de piel, los mismos cuatro de las casas (house/face.ts): hueso sucio, costra, gris verdosa y amoratada */
export const TONES: [number, number, number][] = [[184, 166, 140], [160, 100, 78], [126, 134, 114], [142, 106, 126]];

/** Las piezas de su dibujo con otro color de piel. Lo negro (ojos, nariz, boca) y los dientes se quedan como están */
export function dye(tex: Record<string, Texture>, tone: [number, number, number]): Record<string, Texture> {
  const parts = Object.entries(tex).map(([name, t]) => {
    const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true })!;
    cv.width = t.width; cv.height = t.height;
    g.drawImage(t.source.resource as CanvasImageSource, 0, 0);
    return { name, cv, g, img: g.getImageData(0, 0, cv.width, cv.height) };
  });
  const lum = (d: ArrayLike<number>, i: number) => d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
  // La piel del dibujo es lo pardo; su media pasa a ser el color nuevo
  const skin = [0, 0, 0];
  let n = 0;
  for (const { img: { data: d } } of parts) for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 127 && d[i] - d[i + 2] > 20 && lum(d, i) < 170) { for (let c = 0; c < 3; c++) skin[c] += d[i + c]; n++; }
  const mid = skin.map((v) => v / Math.max(n, 1) || 1), base = lum(mid, 0);
  return Object.fromEntries(parts.map(({ name, cv, g, img }) => {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const l = lum(d, i);
      if (d[i + 3] < 128 || l <= 25 || l >= 170) continue;
      // (la línea gris, en el tono de su piel: teñida como lo demás salía verdosa o azul, y eran motas)
      const line = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) < 12;
      for (let c = 0; c < 3; c++) d[i + c] = Math.min(255, (line ? l / base : d[i + c] / mid[c]) * tone[c]);
    }
    g.putImageData(img, 0, 0);
    const out = Texture.from(cv);
    out.source.scaleMode = 'nearest';
    return [name, out];
  }));
}

/** Dónde puede tener ronchas una pieza: unas cuantas manchas redondeadas (0.9 en medio y menos hacia fuera). Cada ghoul enseña más o menos de cada una */
function rash(full: (x: number, y: number) => boolean, w: number, h: number, seed: number): Float32Array {
  const R = (k: number, j: number) => hashSeq(seed, 5021, k * 5 + j), out = new Float32Array(w * h), inside = Array.from({ length: w * h }, (_, i) => i).filter((i) => full(i % w, i / w | 0));
  for (let k = 0, n = Math.max(1, Math.round(inside.length / 170)); k < n; k++) {
    const c = inside[R(k, 0) * inside.length | 0], a = R(k, 1) * Math.PI, r = 3 + 2.5 * R(k, 2), long = 1.2 + 0.7 * R(k, 3), ca = Math.cos(a), sa = Math.sin(a), wob = R(k, 4) * 6;
    for (const i of inside) {
      const x = i % w - c % w, y = (i / w | 0) - (c / w | 0), u = (x * ca + y * sa) / long, v = y * ca - x * sa, d = Math.hypot(u, v) * (1 + 0.16 * Math.sin(Math.atan2(v, u) * 3 + wob));
      out[i] = Math.max(out[i], 0.9 * (1 - d / (2 * r)));
    }
  }
  return out;
}

/** Rojo = altura. Azul, y verde hasta la mitad = dos repartos de ronchas; de la mitad para arriba, el verde es sangre (blood.ts) */
export function skinRelief(t: Texture, seed: number): Texture {
  const cv = document.createElement('canvas'), w = cv.width = t.width, h = cv.height = t.height, g = cv.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(t.source.resource as CanvasImageSource, 0, 0);
  const img = g.getImageData(0, 0, w, h), px = img.data, n = w * h;
  const full = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && px[(y * w + x) * 4 + 3] > 127;
  /** Media con los vecinos de dentro de la pieza */
  const blur = (v: ArrayLike<number>) => Float32Array.from({ length: n }, (_, i) => {
    let a = 0, k = 0;
    for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (full(i % w + c, (i / w | 0) + b)) { a += v[i + c + b * w]; k++; }
    return k ? a / k : 0;
  });
  const edge = new Float32Array(n);
  let deep = 0;
  for (let i = 0; i < n; i++) {
    const x = i % w, y = i / w | 0;
    if (!full(x, y)) continue;
    let d = 9;
    for (let b = -6; b <= 6; b++) for (let a = -6; a <= 6; a++) if (!full(x + a, y + b)) d = Math.min(d, Math.hypot(a, b) - 0.5);
    edge[i] = d; deep = Math.max(deep, d);
  }
  const r = Math.min(deep, 6);
  const raw = edge.map((d) => {
    if (!d) return 0;
    const k = Math.min(d, r) / r;
    return Math.sqrt(1 - (1 - k) ** 2) * r * 0.85;
  }), high = blur(blur(raw));
  const one = rash(full, w, h, seed), two = rash(full, w, h, seed + 1);
  for (let i = 0; i < n; i++) {
    const on = px[i * 4 + 3] > 127;
    px[i * 4] = on ? clamp((high[i] + 2) / SKIN_HIGH, 0, 1) * 255 : 0; px[i * 4 + 1] = on ? two[i] * 120 : 0; px[i * 4 + 2] = on ? one[i] * 255 : 0; px[i * 4 + 3] = on ? 255 : 0;
  }
  g.putImageData(img, 0, 0);
  const out = Texture.from(cv);
  out.source.scaleMode = 'nearest';
  return out;
}
