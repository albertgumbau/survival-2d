import { Graphics } from 'pixi.js';
import type { RotSprite } from '../../render/rotsprite';
import type { NestHole } from './shape';
import { clamp } from '../../util/math';

// Lo que se ve de un bicho que pasa por un agujero. Un agujero es un embudo: la pared se ve en el borde y se pierde en lo negro del centro.
// El bicho sale de ahí, de lo negro, y pasa por encima de la pared y del borde por el lado hacia el que va. Por los otros lados no se ve:
// si se viera, parecería que atraviesa la carne. Y cuanto más dentro está cada pieza, más oscura.

/** El agujero por el que pasa, y hacia dónde queda lo de fuera */
export interface Way { hole: NestHole; dx: number; dy: number }

/** El embudo, en partes del radio: ancho en lo negro (y desde dónde), y dónde acaba de abrirse y con qué ancho */
const CORE = 0.5, FROM = -0.1, OPEN = 0.75, WIDE = 1.15;

/** ¿Se vería ahí? */
export function seen({ hole: h, dx, dy }: Way, x: number, y: number) {
  const X = x - h.x, Y = y - h.y, u = (X * dx + Y * dy) / h.r, v = Math.abs(X * dy - Y * dx) / h.r;
  if (u > OPEN) return true;
  if (u > FROM && v < CORE + (WIDE - CORE) * (u - FROM) / (OPEN - FROM)) return true;
  const cx = Math.floor(h.x + X / CORE), cy = Math.floor(h.y + Y / CORE);
  for (let i = 0; i < h.rows.length; i += 3) if (h.rows[i] === cy && cx >= h.rows[i + 1] && cx < h.rows[i + 2]) return true;
  return false;
}

/** Lo mismo, como máscara */
export function funnel({ hole: h, dx, dy }: Way): Graphics {
  const g = new Graphics(), F = 260, r = h.r, at = (u: number, v: number) => [dx * u - dy * v, dy * u + dx * v];
  for (let i = 0; i < h.rows.length; i += 3) g.rect((h.rows[i + 1] - h.x) * CORE, (h.rows[i] - h.y) * CORE, (h.rows[i + 2] - h.rows[i + 1]) * CORE, 1);
  g.poly([[FROM * r, CORE * r], [OPEN * r, WIDE * r], [OPEN * r, F], [F, F], [F, -F], [OPEN * r, -F], [OPEN * r, -WIDE * r], [FROM * r, -CORE * r]].flatMap(([u, v]) => at(u, v)));
  g.fill(0xffffff);
  g.position.set(h.x, h.y);
  return g;
}

const SHADE = [[8, 5, 6], [30, 23, 24], [62, 53, 54], [104, 94, 95], [160, 150, 151], [212, 206, 207], [255, 255, 255]];
const own = new WeakMap<RotSprite, number>();
/** Cambia el color de base de una pieza */
export function dye(p: RotSprite, tint: number) { if (p.sprite.tint === (own.get(p) ?? p.sprite.tint)) p.sprite.tint = tint; own.set(p, tint); }
/** Oscurece cada pieza según lo dentro que está (w = null: como son) */
export function shade(parts: RotSprite[], w: Way | null) {
  for (const p of parts) {
    let base = own.get(p); if (base === undefined) own.set(p, base = p.sprite.tint);
    let to = base;
    if (w) {
      const q = p.middle, u = ((q.x - w.hole.x) * w.dx + (q.y - w.hole.y) * w.dy) / Math.max(w.hole.r, 9), c = SHADE[clamp(Math.floor((u + 0.25) / 1.15 * 6), 0, 6)];
      to = Math.round((base >> 16 & 255) * c[0] / 255) << 16 | Math.round((base >> 8 & 255) * c[1] / 255) << 8 | Math.round((base & 255) * c[2] / 255);
    }
    if (p.sprite.tint !== to) p.sprite.tint = to;
  }
}
