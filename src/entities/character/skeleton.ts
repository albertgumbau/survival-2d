import type { Sprite } from 'pixi.js';
import type { BodyState } from './bodyState';
import { clamp } from '../../util/math';

// El esqueleto del personaje: medidas (en píxeles de sprite) y las cuentas para doblar brazos y piernas.
// Puntos: 0 pelvis, 1 pecho, 2 cabeza, 3/6 hombros, 4/7 codos, 5/8 manos, 9/12 caderas, 10/13 rodillas, 11/14 pies
// (los brazos y las piernas van en el orden de los sprites: 0 = lejano, 1 = cercano)

export interface Vec { x: number; y: number }

export const L_UP_LEG = 13, L_LO_LEG = 17;          // hueso = distancia entre articulaciones (algo menos que el sprite, para que solapen)
export const LEG_REACH = (L_UP_LEG + L_LO_LEG) * 0.99;   // lo máximo que estira una pierna sin quedar del todo recta
export const L_UP_ARM = 14, L_LO_ARM = 13;
export const FOOT_H = 5;                            // del tobillo a la suela
export const HIP_SIDE = 4, HIP_DY = 3;              // la cadera, respecto a la pelvis
export const TORSO_DY = -11, HEAD_DY = -13;         // el torso respecto a la pelvis, y la cabeza respecto al torso
export const COM_H = 44;                            // altura del centro de gravedad sobre los pies, estirado
export const SHOULDER_SIDE = 8, SHOULDER_DY = -4;   // el hombro respecto al centro del torso

/** Lo que comparten las partes de la animación en un fotograma */
export interface Frame {
  /** Pegando o esquivando: pasos cortos y rápidos, para que los pies no se queden atrás */
  brisk?: boolean;
 
  dt: number;
  p: BodyState;
  /** Hacia dónde miran las piernas, y de cintura para arriba (mientras pega, hacia donde pega) */
  face: number; top: number;
  speed: number; crouch: number;
  /** 0 = en el suelo, 1 = en el aire. Y si en el fotograma anterior pisaba */
  airW: number; wasGround: boolean;
  /** Al caer de cierta altura: cuánto se come el golpe */
  absorb: number;
  stumble: number;
  /** Sin aliento (0..1); la respiración (-1 = vacío, 1 = lleno), en el pecho y, un poco después, en los hombros; y lo apoyado que está en la rodilla (0..1) */
  tired: number; breath: number; heave: number; prop: number;
}

/** Dos huesos que llegan desde (ax,ay) hacia (tx,ty). bend = hacia qué lado se dobla la articulación (±1). k = la articulación, e = el final */
export function ik(ax: number, ay: number, tx: number, ty: number, l1: number, l2: number, bend: number) {
  const dx = tx - ax, dy = ty - ay;
  // IK suave: al acercarse a la pierna estirada del todo, se estira cada vez más despacio. Si no, la rodilla da un salto
  // en el último píxel (justo donde la pierna se queda recta).
  const L = l1 + l2, soft = L * 0.05, raw = Math.hypot(dx, dy);
  const ds = raw > L - soft ? L - soft + soft * (1 - Math.exp(-(raw - (L - soft)) / soft)) : raw;
  const d = clamp(ds, Math.abs(l1 - l2) + 0.01, L - 0.01);
  const base = Math.atan2(dy, dx);
  const A = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const a = base + bend * A;
  return { kx: ax + Math.cos(a) * l1, ky: ay + Math.sin(a) * l1, ex: ax + Math.cos(base) * d, ey: ay + Math.sin(base) * d };
}

/** Lo mismo, pasando de doblarse a un lado a doblarse al otro (bend = -1..1): la articulación cruza por la recta, no salta.
 *  Muy doblada no hay recta por la que cruzar: la rodilla pasa por delante, apuntando a quien mira, y la pierna se ve más corta (los dos huesos
 *  se solapan). sx, sy = de dónde sale entonces el segundo hueso para acabar justo en el pie */
export function ikTurn(ax: number, ay: number, tx: number, ty: number, l1: number, l2: number, bend: number) {
  const q = ik(ax, ay, tx, ty, l1, l2, bend < 0 ? -1 : 1);
  if (Math.abs(bend) >= 1) return { ...q, sx: q.kx, sy: q.ky };
  const o = ik(ax, ay, tx, ty, l1, l2, bend < 0 ? 1 : -1), w = (1 - Math.abs(bend)) / 2;
  let kx = q.kx + (o.kx - q.kx) * w, ky = q.ky + (o.ky - q.ky) * w;
  // (con el pie pegado a la cadera, la rodilla pasa por debajo, nunca por encima)
  const D = Math.hypot(tx - ax, ty - ay) || 1, ux = (tx - ax) / D, uy = (ty - ay) / D, low = Math.max(0, l1 * 0.8 - (kx - ax) * ux - (ky - ay) * uy) * Math.min(1, 3 * w);
  kx += ux * low; ky += uy * low;
  // (y la espinilla siempre mira hacia el pie, aunque la rodilla ya esté a su altura)
  const c = l1 * 0.8 * Math.min(1, 3 * w), vx = q.ex - kx + ux * c, vy = q.ey - ky + uy * c, d = Math.hypot(vx, vy) || 1;
  return { ...q, kx, ky, sx: q.ex - vx / d * l2, sy: q.ey - vy / d * l2 };
}

/** Pone muslo y espinilla según ikTurn */
export function legTo(up: Sprite, lo: Sprite, x: number, y: number, k: ReturnType<typeof ikTurn>) {
  seg(up, x, y, k.kx, k.ky); seg(lo, k.sx, k.sy, k.ex, k.ey);
}

/** Pone un sprite con su parte de arriba en (x,y), apuntando hacia (tx,ty) */
export function seg(s: Sprite, x: number, y: number, tx: number, ty: number) {
  s.position.set(x, y);
  s.rotation = Math.atan2(ty - y, tx - x) - Math.PI / 2;
}
