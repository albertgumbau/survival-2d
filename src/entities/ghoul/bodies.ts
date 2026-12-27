import { clamp } from '../../util/math';
import type { Character } from '../character';
import type { Player } from '../player';
import type { Vec } from '../character/skeleton';
import type { GhoulBody } from './body';

// Los dos cuerpos ocupan sitio, tal como están dibujados: cabeza, pecho y tripa son bultos que no se atraviesan. Aquí se mide lo que se
// pisan y se reparte el empujón según lo que lleve cada uno; lo que se dobla la espalda del ghoul al darte contigo lo para body.ts.

export interface Lump extends Vec { r: number }
/** Lo que ocupan los dos de pie, de centro a centro (px); y lo deprisa que se separan si aun así se han metido (px/s por px) */
const WIDE = 24, APART = 13;

/** Los bultos del tronco de un cuerpo, donde está dibujado */
export function lumps(c: Character): Lump[] {
  const { headAt: H, chestAt: C, anchor: A } = c;
  return [{ x: H.x, y: H.y, r: 8 }, { x: C.x, y: C.y, r: 8 }, { x: (C.x + A.x) / 2, y: (C.y + A.y) / 2, r: 7 }, { x: A.x, y: A.y, r: 7 }];
}

/** Lo que tendría que apartarse un cuerpo del otro hacia ese lado para no pisarse (px) */
function overlap(a: Character, b: Character, side: number) {
  let most = 0;
  for (const p of lumps(a)) for (const q of lumps(b)) {
    const R = p.r + q.r, dy = Math.abs(p.y - q.y);
    if (dy < R) most = Math.max(most, Math.sqrt(R * R - dy * dy) - (q.x - p.x) * side);
  }
  return most;
}

/** ¿Se tocan los dos cuerpos, tal como están dibujados? */
export const touch = (a: Character, b: Character, side: number, deep = 0) => overlap(a, b, side) > deep;

/** Un encontronazo de pie. Devuelve hacia dónde y lo fuerte (0 = se rozan), o null si no se tocan. mine = la parte del empujón que se lleva el ghoul; busy = está atacando: no te aparta de su propio golpe, solo se queda de este lado */
export function collide(body: Player, char: GhoulBody, player: Player, victim: Character, mine: number, busy: boolean): { side: number; closing: number } | null {
  const dx = player.x - body.x, side = Math.sign(dx) || body.facing, dy = Math.abs(player.y - body.y);
  // (ni saltando por encima ni de un piso a otro se enganchan; en una cuesta, uno más arriba que otro, sí)
  const over = Math.min(player.y, body.y) - Math.max(player.y - player.height, body.y - body.height);
  if (over < 8 || dy > (player.onGround && body.onGround ? 34 : 18) || Math.abs(dx) > 70) return null;
  const pen = Math.max(WIDE - Math.abs(dx), overlap(char, victim, side) - 2);
  if (pen <= 0) return null;
  const closing = (body.vx - player.vx) * side, apart = Math.min(pen, busy ? 2 : 16) * APART;      // (cuanto más metidos, más deprisa se separan)
  if (closing <= -apart) return { side, closing: 0 };
  const J = closing + apart;
  body.vx -= side * J * mine; player.vx += side * J * (1 - mine);
  return { side, closing: Math.max(0, closing) };
}

/** ¿Cabe el tronco sin meterse en esos bultos? (x, y) = la cadera, a = lo inclinado; soft = lo que se aprietan (1 = nada) */
export function clear(at: Lump[], x: number, y: number, a: number, soft: number) {
  const s = Math.sin(a), c = Math.cos(a);
  for (const [up, r] of [[12, 8], [25, 8]]) for (const q of at) if (Math.hypot(q.x - x - s * up, q.y - y + c * up) < (r + q.r) * soft) return false;
  return true;
}

/** Él levantándose y tú de pie en medio: te aparta poco a poco */
export function nudge(char: GhoulBody, player: Player, victim: Character) {
  const side = Math.sign(victim.anchor.x - char.anchor.x) || 1, pen = Math.abs(victim.anchor.x - char.anchor.x) < 60 && Math.abs(victim.anchor.y - char.anchor.y) < 50 ? overlap(char, victim, side) : 0, v = Math.min(pen * 6, 75);
  if (v > 0 && player.vx * side < v) player.vx += (v - player.vx * side) * side * 0.35;
}

/** Los dos tirados, él encima: resbala hacia el lado al que cae, no se queda dentro de ti */
export function slide(char: GhoulBody, victim: Character) {
  const mine = [char.anchor, char.chestAt, char.headAt], side = Math.sign(char.anchor.x - victim.anchor.x) || 1;
  mine.forEach((p, i) => {
    let pen = 0;
    for (const q of lumps(victim)) pen = Math.max(pen, 7 + q.r - Math.hypot(p.x - q.x, p.y - q.y));
    if (pen > 1.5) { const k = Math.min(pen, 8); char.shove(i, side * k * 9, -k * 6, k * 2.5); }
  });
}

/** Lo fuerte de un encontronazo (0..1) */
export const crashOf = (closing: number) => clamp((closing - 40) / 140, 0, 1);
