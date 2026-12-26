import type { Sprite } from 'pixi.js';
import { Spring } from '../../core/spring';
import { SCRAP_PUNCH } from '../../config';
import { clamp, smooth01, wrap } from '../../util/math';
import type { PunchHooks } from './arms';
import type { Ground } from './ground';
import type { Rig } from './rig';
import { L_LO_ARM, L_UP_ARM, ik, type Vec } from './skeleton';

// Pelear desde el suelo (el ghoul, también a medio levantarse): el brazo va encima de lo que esté haciendo el cuerpo (que no se entera) y luego vuelve.
// Puñetazo, taparse la cabeza y una mano por delante.

const REACH = L_UP_ARM + L_LO_ARM - 1;
interface Arm { on: boolean; x: Spring; y: Spring; w: Spring; bend: number; up: number; lo: number }

export class Scrap {
  /** Se tapa la cabeza con los dos brazos */
  cover = false;
  /** Una mano por delante, hacia ahí (null = nada). También levanta la cara y mira */
  guard: Vec | null = null;
  private arms: Arm[] = [0, 1].map(() => ({ on: false, x: new Spring(), y: new Spring(), w: new Spring(), bend: 1, up: 0, lo: 0 }));
  private look = new Spring();
  private t = Math.random() * 9;
  private punchT = Infinity; private puncher = 0; private hit = false; private side = 0;
  private at: Vec | null = null;

  constructor(private ground: Ground, private hooks: PunchHooks) {}

  get punching() { return this.punchT < SCRAP_PUNCH; }
  /** Dónde está la mano que pega */
  readonly fist: Vec = { x: 0, y: 0 };

  /** Un golpe hacia ese lado, o hacia `at`; si no, hacia donde mira (lookAt) */
  punch(side: number, at: Vec | null = null) {
    if (this.punchT < SCRAP_PUNCH * 0.8) { if (!at) this.next = side; return false; }
    this.next = null;
    this.punchT = 0; this.puncher = 1 - this.puncher; this.hit = false; this.side = side; this.at = at; this.hooks.onScrap?.();
    return true;
  }

  /** Un clic antes de tiempo: sale en cuanto pueda */
  private next: number | null = null;

  /** Deja de pegar: el brazo que estaba en ello vuelve, y el clic que esperaba se pierde */
  quit() { this.next = null; if (this.punchT < SCRAP_PUNCH * 0.72) this.punchT = SCRAP_PUNCH * 0.72; }

  stop() { this.next = null; this.punchT = Infinity; this.cover = false; this.guard = null; this.look.set(0); for (const a of this.arms) a.w.set(0); }

  /** Después de colocar el cuerpo: cambia los brazos (y la cara) lo que haga falta */
  apply(dt: number, rig: Rig, face: number) {
    this.t += dt; this.punchT += dt;
    if (this.next !== null) this.punch(this.next);
    const { t } = this, k = this.punchT / SCRAP_PUNCH, H = rig.head.position;
    for (const i of [0, 1]) {
      const up = rig.armUp[i], lo = rig.armLo[i], S = up.position, A = this.arms[i], on = k < 0.72 && i === this.puncher, s = Math.sin;
      const hx = -s(up.rotation) * L_UP_ARM - s(lo.rotation) * L_LO_ARM, hy = Math.cos(up.rotation) * L_UP_ARM + Math.cos(lo.rotation) * L_LO_ARM;
      let to: Vec | null = null, soft = 0.05, dx = 0, dy = 0;
      if (on) {
        const q = this.at ?? this.hooks.lookAt;
        dx = q ? q.x - S.x : (this.side || face) * 10; dy = q ? q.y - S.y : 0;
        const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        const out = k < 0.3 ? -3 : REACH;
        to = { x: dx * out, y: dy * out + (k < 0.3 ? 3 : 0) }; soft = k < 0.3 ? 0.03 : 0.016;
      } else if (this.cover) to = { x: H.x - S.x + face * (i ? 5 : -1) + s(t * 13 + i * 2), y: H.y - S.y - (i ? 3 : 7) + s(t * 11 + i) };
      else if (this.guard && i === 1) to = { x: Math.sign(this.guard.x - S.x) * (16 + 2 * s(t * 3.1)), y: -5 + 2 * s(t * 2.3) };
      if (A.w.value < 0.02) {
        if (!to) { A.w.set(0); continue; }
        A.x.set(hx); A.y.set(hy); A.up = A.lo = 0; A.bend = wrap(lo.rotation - up.rotation) > 0 ? -1 : 1;
      }
      if (!to && A.on) { A.up = wrap(A.up); A.lo = wrap(A.lo); }      // (al volver, por el lado corto)
      A.on = !!to;
      A.w.step(dt, to ? 1 : 0, on ? 0.025 : to ? 0.05 : 0.09);
      // (la mano se queda a este lado de la roca)
      if (to) for (let n = 0; n < 8 && this.ground.solid(S.x + to.x, S.y + to.y); n++) { to.x *= 0.85; to.y = to.y * 0.85 - 0.5; }
      A.x.step(dt, to?.x ?? hx, soft); A.y.step(dt, to?.y ?? hy, soft);
      const w = clamp(A.w.value, 0, 1), q = ik(S.x, S.y, S.x + A.x.value, S.y + A.y.value, L_UP_ARM, L_LO_ARM, A.bend);
      const turn = (o: Sprite, r: number, was: number) => { const by = was + wrap(r - o.rotation - was); o.rotation += by * w; return by; };      // (siempre hacia el mismo lado)
      A.up = turn(up, Math.atan2(q.ky - S.y, q.kx - S.x) - Math.PI / 2, A.up);
      A.lo = turn(lo, Math.atan2(q.ey - q.ky, q.ex - q.kx) - Math.PI / 2, A.lo);
      lo.position.set(S.x - s(up.rotation) * L_UP_ARM, S.y + Math.cos(up.rotation) * L_UP_ARM);
      if (!on) continue;
      const F = this.fist; F.x = lo.position.x - s(lo.rotation) * L_LO_ARM; F.y = lo.position.y + Math.cos(lo.rotation) * L_LO_ARM;
      if (this.hit || k < 0.32 || (F.x - S.x) * dx + (F.y - S.y) * dy < 11 || !this.hooks.punchProbe?.(F.x, F.y, dx, dy, 0.8)) continue;
      this.hit = true;
      A.x.vel *= 0.15; A.y.vel *= 0.15;                         // el puño se frena contra él, y sigue empujando
      this.hooks.onPunchHit?.(F.x, F.y, dx, dy, false);
    }
    // La cara: hacia quien tiene delante, y al taparse, metida entre los brazos
    const g = this.guard, h = rig.head, front = !!g && Math.sign(g.x - h.position.x) === face;
    this.look.step(dt, front || this.cover ? 1 : 0, 0.09);
    if (this.look.value > 0.01) {
      const aim = this.cover || !g ? face * 0.5 : face * clamp(Math.atan2(g.y - h.position.y, Math.abs(g.x - h.position.x)), -0.5, 0.5);
      h.rotation += clamp(wrap(aim - h.rotation), -1.1, 1.1) * smooth01(this.look.value) * (this.cover ? 0.5 : 0.8);
    }
  }
}
