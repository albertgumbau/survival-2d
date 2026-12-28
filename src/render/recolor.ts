import { Texture } from 'pixi.js';
import { GRASS_TONES } from '../config';

// La hierba es un solo dibujo de dos tonos (el tile y la mata): cada variante es el mismo con otros dos colores.

type RGB = readonly [number, number, number];
/** Oscuro y claro */
export type Tones = readonly [RGB, RGB];

/** De verde (0) a seca (1) y a la de los badlands (2) */
export function grassTones(at: number): Tones {
  const L = [GRASS_TONES.green, GRASS_TONES.dry, GRASS_TONES.badlands], i = at < 1 ? 0 : 1, k = at - i;
  return [0, 1].map((c) => [0, 1, 2].map((ch) => L[i][c][ch] + (L[i + 1][c][ch] - L[i][c][ch]) * k)) as unknown as Tones;
}

/** El dibujo, con sus dos tonos cambiados por estos */
export function recolor(tex: Texture, [dark, light]: Tones): Texture {
  const cv = document.createElement('canvas'), w = cv.width = tex.source.width, h = cv.height = tex.source.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(tex.source.resource as CanvasImageSource, 0, 0);
  const img = ctx.getImageData(0, 0, w, h), d = img.data, mid = (GRASS_TONES.green[0][1] + GRASS_TONES.green[1][1]) / 2;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) d.set((d[i + 1] > mid ? light : dark).map(Math.round), i);
  ctx.putImageData(img, 0, 0);
  const out = Texture.from(cv);
  out.source.scaleMode = 'nearest';
  return out;
}
