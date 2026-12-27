import type { Sprite } from 'pixi.js';
import { Spring } from '../../core/spring';
import { BODY_GRID } from '../../config';
import { clamp, mix } from '../../util/math';
import type { Rig } from './rig';
import type { Vec } from './skeleton';

/** Lo que se tiene que apartar una pieza de su píxel para cambiar de sitio (más = tiembla menos) */
export const STICK = 0.95;

/** Medidas entre dos piezas, en píxeles enteros: una no cambia hasta apartarse claramente. Redondeando sin más, un hueso casi quieto baila un píxel */
export class Pegs {
  private at: (number | undefined)[] = [];
  put(i: number, v: number) {
    const o = this.at[i];
    return o !== undefined && Math.abs(v - o) <= 0.85 ? o : this.at[i] = Math.round(v);
  }
  reset() { this.at.length = 0; }
}

/**
 * Lo último: dónde se dibuja cada pieza. Hasta aquí todo es exacto. El cuerpo es una sola cuadrícula de píxeles que parte de la
 * pelvis y se desliza entera, con la finura de la pantalla (ver render/playerLayer.ts): así no tiembla contra la cámara y las piezas
 * van alineadas. Cada una cae en un píxel de ella y no cambia hasta apartarse claramente. En el suelo los pies van por libre, en su
 * sitio exacto, o resbalarían. Quieto, la cuadrícula encaja poco a poco en píxeles enteros. (BODY_GRID = false: ver config.ts)
 */
export class PixelGrid {
  private rest = new Spring();
  private pix: Vec[] = [];

  reset() { this.pix.length = 0; }

  /** footAir = 1 si los pies van con el cuerpo (en el aire, tumbado), 0 si pisan */
  place(rig: Rig, dt: number, still: boolean, footAir: number) {
    this.rest.step(dt, still ? 1 : 0, still ? 0.12 : 0.03);
    const w = clamp(this.rest.value, 0, 1), body = BODY_GRID ? 1 : w;
    if (!BODY_GRID && !still && w < 0.01) { this.reset(); return; }
    const near = (i: number, qx: number, qy: number, stick: number) => {
      const o = this.pix[i] ??= { x: Math.round(qx), y: Math.round(qy) };
      if (Math.abs(qx - o.x) > stick) o.x = Math.round(qx);
      if (Math.abs(qy - o.y) > stick) o.y = Math.round(qy);
      return o;
    };
    // bx, by = la base exacta; gx, gy = la base ya colocada
    const put = (i: number, s: Sprite, bx: number, by: number, gx: number, gy: number, k = body) => {
      const x = s.position.x, y = s.position.y, o = near(i, x - bx, y - by, BODY_GRID ? STICK : 0.75);
      s.position.set(mix(x, gx + o.x, k), mix(y, gy + o.y, k));
      if (rig.loose) rig.slip.set(s, { x: x - pel[0] - s.position.x + pel[2], y: y - pel[1] - s.position.y + pel[3] });
      return [x, y, gx + o.x, gy + o.y] as const;
    };
    const P = rig.lowerBody.position, px = P.x, py = P.y, o = near(0, px, py, 0.75);
    P.set(mix(px, o.x, w), mix(py, o.y, w));
    const pel = [px, py, BODY_GRID ? P.x : o.x, BODY_GRID ? P.y : o.y] as const;
    const own = put(1, rig.upperBody, ...pel), chest = rig.loose ? pel : own;
    put(2, rig.head, ...chest);
    for (let i = 0; i < 2; i++) {
      const leg = rig.legs[i], n = 3 + i * 6;
      put(n, rig.shoulders[i], ...chest); put(n + 1, rig.armUp[i], ...chest); put(n + 2, rig.armLo[i], ...pel);
      put(n + 3, leg.up, ...pel); put(n + 4, leg.lo, ...pel);
      const F = leg.foot.position, f = near(15 + i, F.x, F.y, 0.75), fx = mix(F.x, f.x, w), fy = mix(F.y, f.y, w);
      if (BODY_GRID) put(n + 5, leg.foot, ...pel, 1);
      const a = BODY_GRID ? footAir : 0;
      F.set(mix(fx, F.x, a), mix(fy, F.y, a));
    }
  }
}
