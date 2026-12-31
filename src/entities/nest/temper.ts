import type { BodyState } from '../character/bodyState';
import type { Nest, Nests } from '../nests';
import { NEST_TEMPER as T } from '../../config';
import { clamp } from '../../util/math';

// El humor de cada nido. Por defecto pasan de ti. Lo que les molesta es sentir la carne temblar: pisarla, y más corriendo o cayendo encima (agachado casi
// no se nota), y que les pegues. Primero avisan (warn): se paran, te miran y sacuden el abdomen, y lo de los agujeros llenos se revuelve. Si sigues, se
// enfurecen (rage) y salen a por ti hasta que se les pasa o te alejas lo bastante.

export class Temper {
  private of = new Map<number, { v: number; rage: boolean }>();
  private vy = 0; private ground = true;

  private get(n: Nest) { let m = this.of.get(n.cell); if (!m) this.of.set(n.cell, m = { v: 0, rage: false }); return m; }
  /** Lo enfadado que está (0..1 y pico) */
  level(n: Nest) { return this.of.get(n.cell)?.v ?? 0; }
  warns(n: Nest) { return this.level(n) > T.warn; }
  rages(n: Nest) { return this.of.get(n.cell)?.rage ?? false; }
  /** Lo que le ha molestado algo de golpe */
  upset(n: Nest, k: number) { const m = this.get(n); m.v = Math.min(T.most, m.v + k); if (m.v >= 1) m.rage = true; }

  /** ¿Está (x, y) lo bastante cerca del nido como para ir a por él? */
  reach(n: Nest, x: number, y: number, more = 0) { return x > n.im.x0 - T.chase - more && x < n.im.x1 + T.chase + more && y > n.im.y - T.chase - more && y < n.im.y + n.im.h + T.chase; }

  update(dt: number, nests: Nests, p: BodyState) {
    const on = p.onGround ? nests.under(p.x, p.y) : null, fell = p.onGround && !this.ground ? this.vy : 0;
    if (on) {
      const v = Math.abs(p.vx), low = (p.crouch ?? 0) > 0.35;
      if (fell > 120) this.upset(on, T.land * clamp((fell - 120) / 350, 0.1, 1.2) * (low ? 0.3 : 1));
      this.upset(on, (v < 8 ? T.still : low ? T.crouch : p.run ? T.run : T.walk) * dt);
    }
    this.ground = p.onGround; this.vy = p.vy;
    for (const n of nests.placed) {
      const m = this.of.get(n.cell);
      if (!m) continue;
      if (n !== on) m.v = Math.max(0, m.v - T.calm * (this.reach(n, p.x, p.y) ? 1 : 5) * dt);
      if (m.v < 0.12) m.rage = false;
    }
  }
}
