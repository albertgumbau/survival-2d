import { Spring } from '../../core/spring';
import { GU_HOLD, GU_SOFT, SCRAMBLE_LOW, SCRAMBLE_RISE } from '../../config';
import { clamp, mix, smooth01, wrap } from '../../util/math';
import type { BodyState } from './bodyState';
import type { Ground } from './ground';
import type { Ragdoll } from './ragdoll';
import type { Vec } from './skeleton';

// Levantarse deprisa, porque lo pides con las teclas. Sigue siendo el ragdoll, desde la postura en la que esté y con la velocidad que lleve:
// mete los pies debajo, se apoya en la mano que pille más cerca y, cuando pisa de verdad, sube hasta donde lo tendría la animación, que
// ya va andando hacia donde tú digas.

/** Encogido sobre los pies: [adelante, altura] de pelvis, pecho y cabeza */
const LOW: [number, number][] = [[-3, 15], [5, 25], [13, 35]];
const REACH = 25;                            // hasta dónde llega una mano apoyada (px)
const PATIENCE = 0.2;                       // lo que espera a que un pie pise, de más (s)

export class Scramble {
  active = false; done = false;
  private t = 0; private up = 0;             // s que lleva, y s que lleva subiendo (0 = aún abajo)
  private at: Spring[] = [];                 // los 15 puntos (x, y)
  private hand = -1; private palm: Vec | null = null;
  /** El tronco y el cuello: hacia dónde apuntan (rad, 0 = arriba) y lo que miden. Se enderezan girando: si cada punta fuera por su lado en línea recta, se cruzarían */
  private spine = [new Spring(), new Spring()]; private bone = [0, 0];

  constructor(private ground: Ground, private rag: Ragdoll) {}

  start(dt: number, dir: number) {
    const { pts: P } = this.rag;
    this.active = true; this.done = false; this.t = this.up = 0; this.palm = null;
    if (dir) this.rag.turn(dir);
    this.rag.soft.clear(); this.rag.guided = true; this.rag.pace = 2;
    const f = this.rag.face;
    for (const i of [0, 1]) {
      const dx = P[i + 1].x - P[i].x, dy = P[i + 1].y - P[i].y;
      this.bone[i] = Math.hypot(dx, dy); this.spine[i].set(Math.atan2(dx, -dy));
    }
    this.hand = P[5].x * f > P[8].x * f ? 5 : 8;
    this.at = P.flatMap((q) => [q.x - q.px, q.y - q.py].map((d, i) => { const s = new Spring(i ? q.y : q.x); s.vel = d / dt; return s; }));
  }

  stop() { if (!this.active) return; this.active = this.rag.guided = false; this.rag.pace = 1; this.rag.soft.clear(); }

  /** T = dónde tendría cada parte la animación normal, andando ya */
  update(dt: number, p: BodyState, T: Vec[]) {
    const { soft, pts: P, face: f } = this.rag, { ground } = this, base = p.y;
    this.t += dt;
    const planted = [11, 14].some((i) => Math.hypot(P[i].x - T[i].x, P[i].y - T[i].y) < 6);
    if (this.up > 0 || this.t >= SCRAMBLE_LOW && (planted || this.t > SCRAMBLE_LOW + PATIENCE)) this.up += dt;
    const w = smooth01(this.up / SCRAMBLE_RISE), k = GU_SOFT * mix(0.35, 2.2, smooth01(this.t / 0.16));      // (la fuerza le vuelve poco a poco)
    const go = (i: number, x: number, y: number, hold: number, ease = 0.058) => {
      const X = this.at[i * 2], Y = this.at[i * 2 + 1];
      X.step(dt, x, ease); Y.step(dt, y, ease);
      soft.set(i, { x: X.value, y: Y.value, k: hold });
    };
    const goal: Vec[] = [];
    for (let i = 0; i < 3; i++) {
      const [a, h] = LOW[i], y = Math.max(base - h, T[i].y);     // (con el techo bajo, no más arriba que la animación)
      let x = p.x + f * a;
      const r = i === 2 ? 9 : 5;                                 // (contra una pared, sin meter la cara)
      for (let n = 0; n < 9 && ground.solid(x + f * r, y); n++) x -= f * 2;
      goal.push({ x: mix(x, T[i].x, w), y: mix(y, T[i].y, w) });
    }
    go(0, goal[0].x, goal[0].y, k);
    let at = { x: this.at[0].value, y: this.at[1].value };
    for (const i of [0, 1]) {
      const s = this.spine[i], a = Math.atan2(goal[i + 1].x - goal[i].x, goal[i].y - goal[i + 1].y);
      s.step(dt, s.value + wrap(a - s.value), 0.066);
      at = { x: at.x + Math.sin(s.value) * this.bone[i], y: at.y - Math.cos(s.value) * this.bone[i] };
      soft.set(i + 1, { ...at, k });
    }
    for (const i of [10, 13]) go(i, T[i].x, T[i].y, k * 0.8);
    for (const i of [11, 14]) go(i, T[i].x, T[i].y, mix(k, GU_HOLD, w), 0.046);
    // Una mano al suelo, donde le pille, y empuja mientras llegue
    for (const h of [5, 8]) {
      const S = P[h - 2];
      if (h === this.hand && w < 0.45) {
        if (!this.palm || Math.hypot(this.palm.x - S.x, this.palm.y - S.y) > REACH + 6) {
          const x = S.x + f * 5, y = ground.at(x, base - 14);
          this.palm = Math.abs(y - base) < 16 && !ground.solid(x, y - 3) ? { x, y: y - 1 } : null;
        }
        if (this.palm) { go(h, this.palm.x, this.palm.y, k); soft.delete(h - 1); const E = this.at; E[(h - 1) * 2].set(P[h - 1].x); E[(h - 1) * 2 + 1].set(P[h - 1].y); continue; }
      }
      go(h - 1, T[h - 1].x, T[h - 1].y, k * mix(0.4, 1, w)); go(h, T[h].x, T[h].y, k * mix(0.4, 1, w));
    }
    const near = (i: number, d: number) => Math.hypot(P[i].x - T[i].x, P[i].y - T[i].y) < d;
    if (this.up >= SCRAMBLE_RISE && near(0, 4) && near(1, 4) && near(2, 5) || this.up > SCRAMBLE_RISE + 0.12) this.done = true;
  }

  /** Lo que le queda (s), más o menos. Nunca 0 mientras no haya acabado */
  get left() { return !this.active ? 0 : Math.max(0.01, clamp(SCRAMBLE_LOW + SCRAMBLE_RISE - this.t, 0, 1)); }
}
