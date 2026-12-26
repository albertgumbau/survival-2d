import { Spring } from '../../core/spring';
import { FOOT_SPACING, GU_EASE, GU_HOLD, GU_SOFT, GU_STEPS } from '../../config';
import { clamp, mix } from '../../util/math';
import type { BodyState } from './bodyState';
import type { Ground } from './ground';
import type { Ragdoll } from './ragdoll';
import { FOOT_H, L_LO_ARM, L_LO_LEG, L_UP_ARM, L_UP_LEG, type Vec } from './skeleton';

// Levantarse, por apoyos. Como una persona de verdad: levanta la cabeza y apoya una mano, luego la otra, mete una rodilla debajo, la
// otra (a cuatro patas), adelanta un pie, pone la mano en ese muslo y empuja hasta agacharse sobre los dos pies. Sigue siendo el
// ragdoll: el cuerpo tiende a cada postura y lo que apoya se queda clavado al suelo. Un paso no empieza hasta que el anterior ha llegado.

/** Postura de cada paso [adelante, altura sobre el suelo] de pelvis, pecho y cabeza (el último lo pone la animación) */
const BODY: [number, number][][] = [
  [[-1, 6], [10, 9], [21, 15]],        // tumbado, levanta la cabeza y apoya una mano
  [[-1, 7], [9, 14], [18, 23]],        // la otra: el pecho se despega
  [[-2, 12], [8, 18], [17, 27]],       // una rodilla debajo
  [[-3, 17], [7, 22], [16, 31]],       // y la otra: a cuatro patas
  [[-2, 19], [4, 29], [8, 41]],        // un pie delante, la mano al muslo, el tronco sube
  [[0, 0], [0, 0], [0, 0]],
];
const LAST = GU_STEPS.length - 1;
const FOOT = 9;                              // dónde queda el pie adelantado en esas posturas
const REACH = 130;                           // lo más rápido que lleva una mano o un pie a su sitio (px/s)
const PATIENCE = 1.7;                        // si algo no llega a su sitio, a las tantas veces su tiempo se sigue igual
/** Lo agachado que está al ponerse sobre los dos pies (0..1; con el techo bajo, más) */
export const GU_CROUCH = 0.45;

/** Una mano o un pie: de dónde salió, adónde va y cómo va. to = null: suelto, donde caiga */
interface End { from: Vec; to: Vec | null; t: number; len: number; lift: number }

/** La animación normal, a la que hay que llegar */
export interface Standing {
  /** Se pone quieta en este sitio */
  settle(p: BodyState): void;
  /** Su pose de agachado, como puntos del esqueleto */
  crouched(dt: number, p: BodyState, crouch?: number): Vec[];
  /** Dónde tiene el pie adelantado */
  frontFoot(): Vec;
}

/** Una manera de levantarse: lleva el cuerpo físico hasta la pose de estar de pie */
export interface Getting {
  readonly active: boolean; readonly done: boolean;
  /** Acaba ya de pie: no hace falta estirarse después */
  readonly ready: boolean;
  start(p: BodyState): void;
  stop(): void;
  left(then: number): number;
  update(dt: number, p: BodyState): void;
}

export class Getup implements Getting {
  readonly ready = false;
  active = false;
  /** Ya sobre los dos pies */
  done = false;
  private x = 0; private y = 0; private dir = 1;
  private step = -1; private t = 0;          // por qué paso va, y cuánto lleva en él
  private free = false;                      // la mano ya ha soltado el muslo
  private arm = 0; private knee = 0;         // con qué mano y qué rodilla empieza (la que tenga más a mano)
  private body: Spring[] = [];               // hacia dónde van pelvis, pecho y cabeza (x, y de cada uno)
  private ends: End[] = [];                  // manos (0, 1) y pies (2, 3)

  constructor(private ground: Ground, private rag: Ragdoll, private standing: Standing) {}

  start(p: BodyState) {
    const P = this.rag.pts;
    this.active = true; this.step = -1; this.t = 0; this.done = this.free = false;
    // Se levanta hacia donde tiene la cabeza (empuja con las manos ahí) y acaba mirando hacia ese lado
    const s = this.dir = Math.sign(P[2].x - P[0].x) || this.rag.face;
    this.rag.turn(s);
    this.rag.guided = true;
    // El sitio es el de la caja, que ya se ha colocado junto al cuerpo: el terreno de aquí, no el de donde cayó
    this.x = p.x; this.y = p.y;
    this.body = [0, 1, 2].flatMap((i) => [new Spring(P[i].x), new Spring(P[i].y)]);
    this.ends = [5, 8, 11, 14].map((i) => ({ from: { x: P[i].x, y: P[i].y }, to: null, t: 0, len: 1, lift: 0 }));
    this.arm = P[5].x * s > P[8].x * s ? 0 : 1;
    this.knee = P[10].x * s > P[13].x * s ? 0 : 1;
  }

  stop() { this.active = this.rag.guided = false; this.rag.soft.clear(); }

  /** Lo que le queda para acabar (s), y después `then` */
  left(then: number) {
    let t = then;
    for (let i = Math.max(0, this.step); i < GU_STEPS.length; i++) t += GU_STEPS[i];
    return t - (this.step < 0 ? 0 : Math.min(this.t, GU_STEPS[this.step] * 0.9));
  }

  /** Dónde apoyar algo lo más cerca posible de x: suelo de verdad, al alcance desde donde está el cuerpo */
  private support(x: number): Vec {
    const back = Math.sign(this.x - x), n = Math.ceil(Math.abs(this.x - x) / 2);
    for (let k = 0; k <= n; k++) {
      const X = k === n ? this.x : x + back * k * 2, y = this.ground.at(X, this.y - 16);
      if (y < this.y - 22 || y > this.y + 18 || this.ground.solid(X, y - 3)) continue;    // una pared o un hueco: más cerca
      return { x: X, y };
    }
    return { x: this.x, y: this.y };
  }

  /** Un punto del cuerpo a cierta altura sobre el suelo, sin meterse en el techo ni en una pared (r = lo que abulta) */
  private roomAt(x: number, h: number, r: number): Vec {
    const g = this.support(x);
    let y = g.y - 3;
    const top = g.y - h;
    while (y > top && !this.ground.solid(g.x, y - r - 1)) y--;
    return { x: g.x, y: Math.max(y, top) };
  }

  /** El punto desde el que se miden las posturas: el pie adelantado cae justo donde lo tendrá la animación */
  private origin() { return this.x + this.dir * (FOOT_SPACING - FOOT); }

  /** La mano, sobre el muslo del pie adelantado */
  private thigh(): Vec {
    const H = this.rag.pts[9], K = this.rag.pts[10];
    return { x: mix(H.x, K.x, 0.8), y: mix(H.y, K.y, 0.8) - 3 };
  }

  /** ¿Lo que se movía ha llegado a su sitio? */
  private arrived() {
    const P = this.rag.pts, B = this.body, near = (a: Vec, b: Vec, d: number) => Math.hypot(a.x - b.x, a.y - b.y) < d;
    return this.ends.every((e, i) => !e.to || (e.t >= e.len && near(P[5 + i * 3], e.to, 5))) && near(P[1], { x: B[2].value, y: B[3].value }, 6);
  }

  /** Dice al ragdoll adónde tiende cada parte en este fotograma */
  update(dt: number, p: BodyState) {
    const s = this.dir, { soft, pts: P } = this.rag, B = this.body;
    this.t += dt;
    const len = this.step < 0 ? 0 : GU_STEPS[this.step];
    // (si algo lo estorba, tras un rato, sigue igual)
    if (this.t >= len && (this.arrived() || this.t >= len * PATIENCE)) {
      if (this.step === LAST) this.done = true;
      else {
        this.step++; this.t = 0;
        // La animación normal se pone al día antes de adelantar el pie: así se apoya justo donde lo tendrá ella
        if (this.step === 4) this.standing.settle({ ...p, facing: s, crouch: Math.max(GU_CROUCH, p.crouch ?? 0) });
        this.begin(this.step);
      }
    }
    const st = this.step, u = clamp(this.t / GU_STEPS[st], 0, 1);
    // Últimos dos pasos: adonde se va es la pose de agachado de la animación, la misma con la que se sigue luego
    const anim = st >= 4 ? this.standing.crouched(dt, p) : null;
    const o = this.origin();
    for (let i = 0; i < 3; i++) {
      const [f, h] = BODY[st][i];
      const g = st === LAST ? anim![i] : this.roomAt(o + s * f, h, i === 2 ? 8 : 5);
      B[i * 2].step(dt, g.x, GU_EASE); B[i * 2 + 1].step(dt, g.y, GU_EASE);
      soft.set(i, { x: B[i * 2].value, y: B[i * 2 + 1].value, k: GU_SOFT });
    }
    // Manos y pies: el que se mueve va por el aire haciendo un arco; el apoyado no se mueve
    for (let i = 0; i < 4; i++) {
      const e = this.ends[i], k0 = 3 + i * 3, end = k0 + 2;
      if (anim && st === LAST && i !== 2) {
        // Empujando: el pie de atrás se junta, y la mano aguanta en el muslo hasta medio camino
        if (i === 1 && u < 0.45) e.to = this.thigh();
        else {
          if (i === 1 && !this.free) { this.free = true; e.from = { x: P[end].x, y: P[end].y }; e.t = 0; e.len = 0.25; e.lift = 0; }
          e.to = anim[end];
        }
      } else if (st === 4 && i === 1) e.to = this.thigh();
      if (!e.to) { soft.delete(end); soft.delete(end - 1); continue; }
      e.t += dt;
      let w = clamp(e.t / e.len, 0, 1);
      w = w * w * (3 - 2 * w);
      const x = mix(e.from.x, e.to.x, w), y = mix(e.from.y, e.to.y, w) - Math.sin(Math.PI * w) * e.lift;
      soft.set(end, { x, y, k: w >= 1 ? GU_HOLD : GU_SOFT * 1.6 });
      // El codo o la rodilla, donde los pone el hueso: codos hacia atrás, rodillas hacia delante
      const arm = i < 2, r = P[k0], a = arm ? L_UP_ARM : L_UP_LEG, b = arm ? L_LO_ARM : L_LO_LEG;
      const dx = x - r.x, dy = y - r.y, d = clamp(Math.hypot(dx, dy), 4, a + b - 0.5), m = (a * a - b * b + d * d) / (2 * d);
      const q = Math.sqrt(Math.max(0, a * a - m * m)) * (arm ? -s : s), l = Math.hypot(dx, dy) || 1;
      soft.set(end - 1, { x: r.x + dx / l * m + dy / l * q, y: r.y + dy / l * m - dx / l * q, k: GU_SOFT });
    }
  }

  /** Empieza un paso: qué mano, rodilla o pie se mueve y dónde se va a apoyar */
  private begin(st: number) {
    const s = this.dir, o = this.origin(), P = this.rag.pts;
    const move = (i: number, to: Vec, len: number, lift: number) => {
      const q = P[5 + i * 3];
      this.ends[i] = { from: { x: q.x, y: q.y }, to, t: 0, len: Math.max(GU_STEPS[st] * len, Math.hypot(to.x - q.x, to.y - q.y) / REACH), lift };   // (lejos, tarda más)
    };
    const on = (f: number, h: number) => { const g = this.support(o + s * f); return { x: g.x, y: g.y - h }; };
    // La mano de delante apoya más lejos que la otra (si no, los brazos se cruzarían)
    const hand = (i: number) => move(i, on(i === 0 ? 17 : 10, 1), 0.8, 4);
    // Rodilla en tierra: el pie queda detrás, estirado por el suelo
    const kneel = (i: number) => move(2 + i, on(i === 0 ? -14 : -19, 3), 0.9, 3);
    if (st === 0) hand(this.arm);
    else if (st === 1) hand(1 - this.arm);
    else if (st === 2) kneel(this.knee);
    else if (st === 3) kneel(1 - this.knee);
    else if (st === 4) { const f = this.standing.frontFoot(); move(2, { x: f.x, y: f.y - FOOT_H + 1 }, 0.75, 6); move(1, this.thigh(), 0.9, 2); }
    else { move(3, P[14], 0.8, 3); move(0, P[5], 0.8, 0); }
  }
}
