import type { HouseKind } from '../../world/gen/housePlans';
import { HouseFace, PIT, type HouseTiles } from './face';
import { HouseFrame } from './frame';
import { HouseInterior } from './inside';
import { HouseRaster } from './raster';

// Casas: bultos crecidos sobre el terreno. Cada una sale de un plano (housePlans.ts) y de su semilla: unos lóbulos fundidos, un túnel de
// entrada cortado a pico, agujeros agrupados como una cara y púas. Sin formas rectas salvo la boca del túnel.
// Aquí se juntan las partes: frame.ts (plano y distancias), face.ts (por fuera) y inside.ts (por dentro).

/** Lo que dice el azul del relieve en un agujero de la fachada */
export const HOLE = 140;

/** Las imágenes (RGBA) y los choques de una casa. tiles: 0 = lo que diga el terreno, 1 aire, 2 pared, 3 suelo fino */
export interface HousePart { deep?: Uint8Array; color?: Uint8Array; normal?: Uint8Array; cut: Uint8Array; cutNormal: Uint8Array; occ: Uint8Array; tiles: Uint8Array }
export interface HouseData extends HousePart {
  w: number; h: number;
  /** Su esquina, respecto al centro */
  ox: number; oy: number;
  /** Hacia dónde da la puerta */
  dir: number;
  /** El suelo de la casa en cada columna */
  gs: Float32Array;
}

/** ground(dx) = altura del terreno respecto a la del centro (px, + abajo). sand(dx, dy) = arena (0..1). skin = qué piel lleva */
export function buildHouse(kind: HouseKind, seed: number, ground: (dx: number) => number, sun: [number, number], sand: (dx: number, dy: number) => number, tiles: HouseTiles, skin: number): HouseData {
  const f = new HouseFrame(kind, seed, ground), { W, H } = f, r = new HouseRaster(W, H);
  const face = new HouseFace(f, r, sand, tiles, skin), inside = new HouseInterior(f, r, face, sun, sand, tiles), whole = inside.build();
  const col = face.color.data, nor = face.normal.data, { K, mass } = face;
  // Por los agujeros de la fachada se adivina la pared de dentro: se guarda su dibujo y su relieve, y solo la saca la linterna (shaders/house.ts)
  for (let i = 0; i < K.length; i++) if (K[i] === PIT && whole.tiles[i] & 1) {
    const j = i * 4;
    for (let k = 0; k < 3; k++) col[j + k] = whole.cut[j + k];
    nor[j] = whole.cutNormal[j]; nor[j + 1] = whole.cutNormal[j + 1]; nor[j + 2] = HOLE;
  }
  const deep = new Uint8Array(W * H * 4);
  for (let i = 0; i < mass.length; i++) if (mass[i] > 0 && i % W > 0 && i % W < W - 1) {
    const j = i * 4;
    deep[j] = Math.min(255, mass[i] * 1.5); deep[j + 3] = 255;
    // La tierra de debajo también se apaga: está dentro de la masa (shaders/house.ts)
    if (!col[j + 3]) { col[j + 3] = nor[j + 3] = 255; nor[j] = nor[j + 1] = 128; nor[j + 2] = 153; }
  }
  return {
    deep, color: new Uint8Array(col.buffer), normal: new Uint8Array(nor.buffer), cut: whole.cut, cutNormal: whole.cutNormal, occ: whole.occ, tiles: whole.tiles,
    w: W, h: H, ox: f.x0, oy: f.y0, dir: f.dir, gs: Float32Array.from(f.gs),
  };
}
