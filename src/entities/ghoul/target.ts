import { clamp, mix } from '../../util/math';
import type { Vec } from '../character/skeleton';
import type { GhoulBody, Zone } from './body';
import type { Nerve } from './nerve';
import type { GhoulRig } from './rig';

/** De un punto a un hueso (px) */
function boneGap(x: number, y: number, a: Vec, b: Vec) {
  const vx = b.x - a.x, vy = b.y - a.y, k = clamp(((x - a.x) * vx + (y - a.y) * vy) / (vx * vx + vy * vy + 0.01), 0, 1);
  return Math.hypot(a.x + vx * k - x, a.y + vy * k - y);
}

/** Dónde le dan: de un punto, a una parte de su cuerpo */
export class Target {
  /** El brazo del último golpe (0 lejos, 1 cerca) */
  arm = 1;
  constructor(private rig: GhoulRig, private char: GhoulBody, private nerve: Nerve) {}

  /** Qué parte del cuerpo hay en ese punto (y en arm, cuál de los dos brazos), o null. far = estás en el suelo o lejos: a la guardia es a lo que llegas */
  zoneAt(x: number, y: number, far: boolean): Zone | null {
    const { char } = this, R = this.rig, D = (q: { x: number; y: number }) => Math.hypot(q.x - x, q.y - y), C = char.chestAt, A = char.anchor;
    if (D(char.headAt) < 11) return 'face';
    const chest = D(C), belly = D({ x: mix(C.x, A.x, 0.75), y: mix(C.y, A.y, 0.75) });
    if (Math.min(chest, belly) > 7) for (const i of [1, 0]) if (boneGap(x, y, R.armLo[i].position, char.handAt(i)) < (far ? 7 : 4)) { this.arm = i; return 'arm'; }
    if (chest < 12 && chest <= belly) return 'chest';
    if (belly < 10) return 'belly';
    for (const n of [1, 0]) if (this.legGap(n, x, y) < 5) return 'leg';
    return chest < 12 ? 'chest' : null;
  }
  /** Lo que hay de un punto a esa pierna (px) */
  legGap(n: number, x: number, y: number) {
    const l = this.rig.legs[n];
    return Math.min(boneGap(x, y, l.up.position, l.lo.position), boneGap(x, y, l.lo.position, l.foot.position));
  }
  /** Lo que para un puño: el cuerpo, píxel a píxel. Los brazos no (de pie los aparta; ver hitAt) */
  bodyAt(x: number, y: number) {
    const A = this.char.anchor;
    return Math.abs(A.x - x) < 70 && Math.abs(A.y - y) < 70 && (this.nerve.closed ? this.rig.rots : this.rig.trunk).some((r) => r.covers(x, y));
  }
  /** La parte más cercana a un punto de su piel */
  closest(x: number, y: number): Zone {
    const { headAt: H, chestAt: C, anchor: A } = this.char, D = (px: number, py: number) => Math.hypot(px - x, py - y), F = D(H.x, H.y) - 11, c = D(C.x, C.y) - 12, b = D(mix(C.x, A.x, 0.75), mix(C.y, A.y, 0.75)) - 10, m = Math.min(F, c, b);
    return m > 5 ? 'leg' : m === F ? 'face' : m === c ? 'chest' : 'belly';
  }
  get parts() { const c = this.char; return { head: c.headAt, chest: c.chestAt, belly: c.anchor }; }
}
