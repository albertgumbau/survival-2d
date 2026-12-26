import { GHOUL_BLOOD_MOST, GHOUL_BLOOD_SIZE } from '../config';
import type { RotSprite } from '../render/rotsprite';
import { rnd } from '../util/random';

// La sangre: cada golpe deja una salpicadura en el cuerpo, donde da el puño. Se queda pintada en la imagen de relieve de cada pieza
// (RotSprite.stain; la dibuja shaders/flesh.ts), así que gira con ella. En el jugador, que no tiene relieve, va en su propio dibujo. Es una sola capa: donde ya hay, otra encima no cambia nada.

/** Una gota alargada: de un punto a otro, con el grosor de cada extremo (px) */
interface Drop { x: number; y: number; dx: number; dy: number; r0: number; r1: number }

/** La forma: una herida pequeña, un par de salpicaduras cortas hacia donde iba el golpe y, a veces, un hilo hacia abajo */
function splatter(x: number, y: number, dx: number, dy: number, power: number): Drop[] {
  const out: Drop[] = [], k = GHOUL_BLOOD_SIZE * Math.sqrt(Math.min(power, 2.6)), way = Math.atan2(dy, dx), R = 2.4 * k * rnd(0.85, 1.2);
  const add = (a: number, from: number, len: number, r0: number, r1: number) => out.push({ x: x + Math.cos(a) * from, y: y + Math.sin(a) * from, dx: Math.cos(a) * len, dy: Math.sin(a) * len, r0, r1 });
  add(0, 0, 0, R, R);
  for (let i = 0; i < 2; i++) add(way + rnd(-1.4, 1.4), R * 0.5, rnd(2, 4) * k, R * 0.6, 0.7);
  if (Math.random() < 0.5) add(Math.PI / 2, R * 0.5, rnd(2, 5) * k, 0.8, 0.8);
  return out;
}

/** Lo dentro que está de la mancha (1 = en medio, 0 = en el borde, menos = fuera) */
const depth = (S: Drop[], x: number, y: number) => S.reduce((m, s) => {
  const l = s.dx * s.dx + s.dy * s.dy, k = l ? Math.min(1, Math.max(0, ((x - s.x) * s.dx + (y - s.y) * s.dy) / l)) : 0, r = s.r0 + (s.r1 - s.r0) * k;
  return Math.max(m, 1 - Math.hypot(x - s.x - s.dx * k, y - s.y - s.dy * k) / r);
}, -9);
/** Si ese píxel se mancha: el centro casi siempre, el borde a medias, y alguna mota suelta alrededor. Lo que le cuesta a cada píxel es
 *  siempre lo mismo (grain): golpes seguidos en un sitio lo van llenando, pero nunca queda un parche liso */
const speck = (d: number, grain: number) => grain < (d > 0 ? 0.4 + 0.7 * d : 0.2 * Math.max(0, 1 + d / 1.3)) - rnd(0, 0.12);
const grain = (i: number, piece: number) => { const v = Math.sin(i * 127.1 + piece * 311.7) * 43758.5453; return v - Math.floor(v); };

/** Un golpe en (x, y) hacia (dx, dy) sobre estas piezas; power = 1 es un directo; most = lo más que se cubre cada una (0..1) */
export function bleed(parts: RotSprite[], x: number, y: number, dx: number, dy: number, power: number, most = GHOUL_BLOOD_MOST) {
  // El puño se queda corto o se pasa: la herida va en lo primero que encuentre del cuerpo por su camino, un poco hacia dentro
  const on = (d: number) => parts.some((p) => p.covers(x + dx * d, y + dy * d));
  let d = -6;
  while (d < 18 && !on(d)) d++;
  if (d >= 18) d = 0;
  const S = splatter(x + dx * (d + 2), y + dy * (d + 2), dx, dy, power);
  parts.forEach((p, n) => p.stain((px, py, i) => speck(depth(S, px, py), grain(i, n)), most));
  return { x: x + dx * d, y: y + dy * d };                     // dónde está la herida: de ahí salta (fx/gore.ts)
}
