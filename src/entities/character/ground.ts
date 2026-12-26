import type { World } from '../../world/world';
import { Tile, isGround, isSolid } from '../../world/tiles';
import { clamp } from '../../util/math';

const OVER = 24;                             // hasta cuánto por encima de los pies cuenta un suelo fino (px)
const LOOK = 5;                              // cada cuántos px mira el suelo alrededor

/** El suelo, tal como lo busca la animación: con más finura que la caja física */
export class Ground {
  constructor(private world: World) {}

  /** Dónde están los pies (al caerse, donde estaban). Los suelos finos de las casas que quedan más arriba no se tocan: se pasa por delante */
  feet = -Infinity;
  solid(x: number, y: number) { const t = this.world.getTile(x, y); return isGround(t) && (t !== Tile.Plank || y > this.feet - OVER); }
  /** Macizo de verdad: lo que para un puño */
  hard(x: number, y: number) { return isSolid(this.world.getTile(x, y)); }

  /** Lanza un rayo hacia abajo desde (x, y0) y devuelve la altura del suelo en esa columna */
  at(x: number, y0: number): number {
    let y = y0, n = 0;
    while (this.solid(x, y) && n < 24) { y -= 1; n++; }        // si empieza dentro de roca, sube hasta el aire
    let m = 0;
    while (!this.solid(x, y) && m < 90) { y += 1; m++; }       // y baja hasta tocar roca
    let lo = y - 1, hi = y;                                    // afina el punto exacto
    for (let i = 0; i < 4; i++) {
      const mid = (lo + hi) / 2;
      if (this.solid(x, mid)) hi = mid; else lo = mid;
    }
    return hi;
  }

  /** Altura media del suelo alrededor de x (más peso al centro): los cambios de cuesta y los escalones se ven venir y no dan saltos */
  around(x: number, y0: number): number {
    const mid = this.at(x, y0);
    let sum = mid * 4, w = 4;
    for (let k = 1; k <= 3; k++) for (const s of [-1, 1]) { sum += clamp(this.at(x + s * k * LOOK, y0), mid - 14, mid + 14) * (4 - k); w += 4 - k; }
    return sum / w;
  }

  /** Inclinación del suelo en un punto, para apoyar bien el pie */
  tilt(x: number, y: number): number {
    const dy = this.at(x + 3, y - 8) - this.at(x - 3, y - 8);
    return clamp(Math.atan2(dy, 6), -0.7, 0.7);
  }

  /** Pendiente del suelo bajo el cuerpo */
  slope(x: number, y: number): number { return clamp((this.at(x + 8, y - 14) - this.at(x - 8, y - 14)) / 16, -2, 2); }
}
