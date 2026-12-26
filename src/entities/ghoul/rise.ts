import { Spring } from '../../core/spring';
import { GU_HOLD, GU_SOFT } from '../../config';
import { mix, smooth01, wrap } from '../../util/math';
import type { BodyState } from '../character/bodyState';
import type { Getting, Standing } from '../character/getup';
import type { Ground } from '../character/ground';
import type { Ragdoll } from '../character/ragdoll';
import { L_LO_ARM, L_LO_LEG, L_UP_ARM, L_UP_LEG, ik, type Vec } from '../character/skeleton';

// Cómo se levanta el ghoul: medio en guardia, sin quitarte ojo. Se incorpora sobre una mano con el otro brazo ya por delante de la cara,
// mete los pies debajo, carga el peso sobre ellos y sube empujando, encogido, hasta la guardia de estar de pie. Sigue siendo el cuerpo
// físico: sale de la postura en la que haya caído, y el tronco se endereza girando, no en línea recta.

/** Lo que dura cada parte (s): incorporarse, ponerse sobre los pies, y subir */
const GATHER = 0.4, LOAD = 0.26, UP = 0.46, ALL = GATHER + LOAD + UP;
/** Pelvis, pecho y cabeza [adelante, altura] incorporado sobre la mano, y en cuclillas */
const SIT: [number, number][] = [[-7, 8], [-3, 19], [4, 29]], SQUAT: [number, number][] = [[-5, 15], [2, 25], [10, 34]];
const REACH = 25;                            // hasta dónde llega la mano que apoya (px)
const CROUCH = 0.35;                         // lo agachado que llega arriba

export class Rise implements Getting {
  active = false; done = false;
  readonly ready = true;
  private t = 0;
  private at: Spring[] = [];                 // pelvis, codos, manos, rodillas y pies (los 15 puntos, x e y)
  private spine = [new Spring(), new Spring()]; private bone = [0, 0];
  private palm: Vec | null = null;

  /** toward = hacia qué lado estás (0 = da igual) */
  constructor(private ground: Ground, private rag: Ragdoll, private standing: Standing, private toward: () => number) {}

  /** Por dónde va (0..1), y si ya tiene los pies debajo */
  get far() { return this.active ? Math.min(1, this.t / ALL) : 0; }
  get braced() { return this.active && this.t > GATHER; }

  start(p: BodyState) {
    const { rag } = this, P = rag.pts;
    this.active = true; this.done = false; this.t = 0; this.palm = null;
    const dir = this.toward() || Math.sign(P[2].x - P[0].x) || rag.face;
    rag.turn(dir); rag.guided = true; rag.soft.clear();
    for (const i of [0, 1]) { const dx = P[i + 1].x - P[i].x, dy = P[i + 1].y - P[i].y; this.bone[i] = Math.hypot(dx, dy); this.spine[i].set(Math.atan2(dx, -dy)); }
    this.at = P.flatMap((q) => [new Spring(q.x), new Spring(q.y)]);
    this.standing.settle({ ...p, facing: dir, crouch: Math.max(CROUCH, p.crouch ?? 0) });
  }

  stop() { if (this.active) { this.active = this.rag.guided = false; this.rag.soft.clear(); } }

  left(then: number) { return Math.max(0.01, ALL - this.t + then); }

  update(dt: number, p: BodyState) {
    const { rag, ground } = this, { soft, pts: P, face: f } = rag, T = this.standing.crouched(dt, p, CROUCH * (1 - 0.7 * smooth01((this.t - GATHER - LOAD) / UP)));
    this.t += dt;
    const low = smooth01((this.t - GATHER * 0.8) / LOAD), up = smooth01((this.t - GATHER - LOAD) / UP);
    // Justo antes de empujar se hunde un poco más
    const dip = 2.5 * smooth01((this.t - GATHER - LOAD * 0.4) / (LOAD * 0.6)) * (1 - up), k = GU_SOFT * mix(0.3, 1.8, smooth01(this.t / 0.2));
    const go = (i: number, x: number, y: number, hold: number, ease: number) => {
      const X = this.at[i * 2], Y = this.at[i * 2 + 1];
      X.step(dt, x, ease); Y.step(dt, y, ease); soft.set(i, { x: X.value, y: Y.value, k: hold });
    };
    const goal: Vec[] = [0, 1, 2].map((i) => {
      const h = mix(SIT[i][1], SQUAT[i][1], low) - dip, y = Math.max(p.y - h, T[i].y), r = i === 2 ? 9 : 5;
      let x = p.x + f * mix(SIT[i][0], SQUAT[i][0], low);
      for (let n = 0; n < 9 && ground.solid(x + f * r, y); n++) x -= f * 2;      // (contra una pared, sin meter la cara)
      return { x: mix(x, T[i].x, up), y: mix(y, T[i].y, up) };
    });
    go(0, goal[0].x, goal[0].y, k, 0.085);
    let at = { x: this.at[0].value, y: this.at[1].value };
    for (const i of [0, 1]) {
      const s = this.spine[i], a = Math.atan2(goal[i + 1].x - goal[i].x, goal[i].y - goal[i + 1].y);
      s.step(dt, s.value + wrap(a - s.value), i ? 0.075 : 0.095);
      at = { x: at.x + Math.sin(s.value) * this.bone[i], y: at.y - Math.cos(s.value) * this.bone[i] };
      soft.set(i + 1, { ...at, k });
    }
    // Los pies, uno detrás de otro, hasta donde los tendrá de pie
    for (const [i, late] of [[14, 0.06], [11, 0.24]]) {
      const w = smooth01((this.t - late) / 0.3), F = T[i];
      go(i, F.x, F.y - 4 * Math.sin(Math.PI * w), mix(k * 0.4, GU_HOLD, w * w), 0.06);
      // (la rodilla, donde la ponga la pierna: siempre hacia delante)
      const H = P[i - 2], q = ik(H.x, H.y, this.at[i * 2].value, this.at[i * 2 + 1].value, L_UP_LEG, L_LO_LEG, -f);
      go(i - 1, mix(q.kx, T[i - 1].x, up), mix(q.ky, T[i - 1].y, up), k * 0.6 * w, 0.05);
    }
    // La mano lejana, al suelo por detrás hasta que empuja con las piernas; la otra, delante de la cara desde el principio
    const S = P[3];
    // (aún echado hacia atrás no llega sin retorcerse el hombro)
    if (up < 0.25 && this.spine[0].value * f > -0.35) {
      if (!this.palm || Math.hypot(this.palm.x - S.x, this.palm.y - S.y) > REACH + 5) {
        const x = S.x + f * mix(3, 7, low), y = ground.at(x, p.y - 14);
        this.palm = Math.abs(y - p.y) < 16 && !ground.solid(x, y - 3) ? { x, y: y - 1 } : null;
      }
    } else this.palm = null;
    const raise = (i: number, to: Vec, live: number, hold: number, ease: number) => {
      const A = P[i], x = mix(to.x, T[i + 2].x, live), y = mix(to.y, T[i + 2].y, live), e = ik(A.x, A.y, x, y, L_UP_ARM, L_LO_ARM, f);
      go(i + 1, e.kx, e.ky, hold * 0.7, ease); go(i + 2, x, y, hold, ease);
    };
    if (this.palm) raise(3, this.palm, 0, k, 0.06); else raise(3, { x: S.x + f * 12, y: S.y - 2 }, up, k * 0.8, 0.075);
    raise(6, { x: P[6].x + f * 16, y: P[6].y - 9 }, up, k * 0.8, 0.075);
    const near = (i: number, d: number) => Math.hypot(P[i].x - T[i].x, P[i].y - T[i].y) < d;
    if (this.t >= ALL && near(0, 4) && near(1, 4) && near(2, 5) || this.t > ALL + 0.3) this.done = true;
  }
}
