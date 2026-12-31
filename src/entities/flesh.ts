import { FEEL_FLOP, FEEL_WIND, FEEL_TUMBLE, GRAVITY, MAX_FALL_SPEED } from '../config';
import { Jolt } from '../core/spring';
import { clamp, wrap } from '../util/math';
import type { Vec } from './character/skeleton';

/**
 * Un trozo de cuerpo que gira en su articulación. from/to = puntos (los del ragdoll: 0 pelvis, 1 pecho, 2 cabeza,
 * 3/6 hombros, 4/7 codos, 5/8 manos, 9/12 caderas, 10/13 rodillas, 11/14 pies). turn = lo que se aparta de la pose (radianes).
 */
interface Part {
  from: number; to: number;
  stiff: number; flop: number; wind: number; max: number;
  mass: number;
  leg: boolean;
  arm: number;                               // qué brazo es (0, 1) o -1
  /** el hueso de antes (brazo del antebrazo, muslo de la espinilla) y hacia qué lado dobla (1 = adelante: codo; -1 = atrás: rodilla) */
  up: Part | null; bend: number;
  turn: number; vel: number;
  last: number; pace: number;                // ángulo de la pose en el fotograma anterior y lo que giraba
  hurt: number;                              // lo que lo tuerce un golpe (character/shock.ts)
  ease: number; easeV: number;               // lo que falta para llegar a la pose tras un cambio brusco (se desvanece solo, sin rebote)
}
const part = (from: number, to: number, stiff: number, flop: number, wind: number, max: number, mass: number, o: Partial<Part> = {}): Part =>
  ({ from, to, stiff, flop, wind, max, mass, leg: false, arm: -1, up: null, bend: 0, turn: 0, vel: 0, hurt: 0, last: NaN, pace: 0, ease: 0, easeV: 0, ...o });

/**
 * Fuerza del aire a esta velocidad (1 = la del cuerpo cayendo a tope). Al cuadrado sería lo exacto, pero tardaría casi un
 * segundo de caída en notarse: la parte lineal hace que el aire esté ahí desde el principio
 */
const airForce = (v: number) => { const u = Math.min(1.2, Math.abs(v) / MAX_FALL_SPEED); return 0.6 * u + 0.4 * u * u; };

// Para girar en el aire: de dónde a dónde va cada trozo, lo que pesa y lo ancho que es (px). El tronco y la cabeza pesan
// mucho para lo que ocupan; brazos y piernas, al revés: por eso el aire se los lleva hacia arriba y lo pesado cae delante
const BODY: [number, number, number, number][] = [
  [0, 1, 20, 13], [1, 2, 9, 11], [3, 4, 1.5, 5], [4, 5, 1.2, 5], [6, 7, 1.5, 5], [7, 8, 1.2, 5],
  [9, 10, 3, 7], [10, 11, 2, 6], [12, 13, 3, 7], [13, 14, 2, 6],
];

/** Hasta dónde gira un hombro respecto al torso (radianes, + = delante): ni nadando de espaldas ni por encima de la cabeza */
export const SHOULDER_BACK = 0.95, SHOULDER_FRONT = 2;
const ELBOW_MAX = 2.7;

const MASS = 40;
// Hasta dónde puede llevar la inercia un brazo respecto al torso (radianes, + = delante). La animación sí puede pasarse (correr, pegar)
const ARM_BACK = 0.45, ARM_FRONT = 0.5, FORE_BACK = 0.4, FORE_FRONT = 0.85;
// Lo que puede cambiar de ritmo la pose en un fotograma sin que se note (radianes): lo que pase de ahí lo suaviza el cuerpo
const SMOOTH = 0.05, SMOOTH_LEG = 0.09, SMOOTH_STEP = 0.2;
const EASE = 22, EASE_LEG = 28;                                  // lo rápido que se llega a la pose nueva (más alto = más seco)
const TURN_LAG = 0.3;                                            // al darse la vuelta, lo que se quedan atrás los brazos (0 = nada)
const BEND_AIR = 0.6;                                            // en el aire los codos van poco doblados (radianes)
const BEND_MAX = 2.5;                                            // lo que dobla un codo o una rodilla (radianes)

/**
 * La carne: cada parte del cuerpo tiene peso y cuelga de la pose de la animación con un músculo (un muelle). Si el cuerpo
 * acelera, frena o cae, lo que pesa se queda atrás y luego llega; el aire empuja brazos y piernas al caer; y lo que da
 * contra la roca se aparta. Los huesos solo giran en su articulación (no se estiran ni se sueltan) y los codos y las
 * rodillas solo doblan hacia su lado. Quieto, todos los giros son cero: se ve igual que siempre.
 */
export class Flesh {
  readonly torso = part(0, 1, 24, 0.6, 0, 0.5, 14);
  readonly head = part(1, 2, 17, 0.9, 0, 0.22, 6);
  readonly armUp = [0, 1].map((i) => part(3 + i * 3, 4 + i * 3, 13, 1, 0.45, 1.1, 1.5, { arm: i }));
  readonly armLo = [0, 1].map((i) => part(4 + i * 3, 5 + i * 3, 11, 1, 0.5, 1.2, 1.5, { arm: i, up: this.armUp[i], bend: 1 }));
  readonly legUp = [0, 1].map((i) => part(9 + i * 3, 10 + i * 3, 16, 0.7, 0.25, 0.6, 3, { leg: true }));
  readonly legLo = [0, 1].map((i) => part(10 + i * 3, 11 + i * 3, 12, 0.9, 0.4, 0.8, 3, { leg: true, up: this.legUp[i], bend: -1 }));
  private parts = [this.torso, this.head, ...this.armUp, ...this.armLo, ...this.legUp, ...this.legLo];
  /** dónde queda cada punto respecto a la pose, y su velocidad */
  readonly off: Vec[] = Array.from({ length: 15 }, () => ({ x: 0, y: 0 }));
  private vel: Vec[] = Array.from({ length: 15 }, () => ({ x: 0, y: 0 }));
  private legFace = 0;
  private stepT = 0;                         // s que lleva pisando: pasado un momento, las piernas las llevan los pies y solo se suavizan los cambios grandes
  private topFace = 0;
  private pushX = 0;                         // empujones que aún no ha notado el cuerpo
  private pushY = 0;
  /** lo que se ha movido el centro de gravedad respecto a la pose (px) */
  com = 0;
  /** lo que el aire hace girar el cuerpo entero (rad/s²) */
  twist = 0;

  private bow = new Jolt(0.42, 0.05); private snap = new Jolt(0.24);      // lo que el último golpe le ha torcido la espalda y el cuello: tarda en irse
  private loose = 0;                         // recién golpeado: el cuello y la espalda dan más de sí

  /** Le dan un golpe hacia ese lado: el latigazo del cuello (head) o del tronco. k = lo fuerte (1 = un buen puñetazo) */
  blow(dir: number, head: boolean, k: number) {
    this.loose = Math.max(this.loose, k);
    this.head.vel += dir * (head ? 34 : -10) * k; this.torso.vel += dir * (head ? 18 : 23) * k;
    this.bow.hit(dir * (head ? 0.24 : 0.36) * k); this.snap.hit(dir * (head ? 0.42 : -0.16) * k);
    for (const a of this.armUp) a.vel -= dir * 9 * k;
    for (const a of this.armLo) a.vel -= dir * 13 * k;
  }

  /** Recién golpeado: todo va más suelto un momento */
  shaken(k: number) { this.loose = Math.max(this.loose, k); }

  reset() {
    this.loose = 0; this.bow.reset(); this.snap.reset();
    for (const p of this.parts) { p.turn = p.vel = p.hurt = p.pace = p.ease = p.easeV = 0; p.last = NaN; }
    this.pushX = this.pushY = 0;
    for (const a of [this.off, this.vel]) for (const q of a) q.x = q.y = 0;
    this.com = this.twist = 0;
  }

  /** Está lanzando algo: a los brazos no se les ponen topes */
  wide = false;

  /**
   * spin = lo rápido que gira el cuerpo entero;
   * pose = los puntos de la animación y rots = el giro de cada pieza, en el orden de `parts` (los puntos van redondeados a píxel); dvx/dvy = lo que ha cambiado la velocidad del cuerpo en este fotograma;
   * wild = cayendo sin control (los brazos se agitan más);
   * legFace / topFace = hacia dónde miran las piernas y de cintura para arriba;
   * puncher = qué brazo pega (-1 = ninguno). Mientras pega, los dos brazos son solo de la animación: aquí ni se tocan
   */
  step(dt: number, pose: Vec[], rots: number[], legFace: number, topFace: number, dvx: number, dvy: number, vx: number, vy: number, grounded: boolean, spin: number, puncher: number, wild: number, solid: (x: number, y: number) => boolean) {
    // Un golpe no llega a los brazos en un solo fotograma: el cuerpo lo amortigua
    this.pushX = clamp(this.pushX + dvx, -260, 260); this.pushY = clamp(this.pushY + dvy, -260, 260);
    const pass = 1 - Math.exp(-dt / 0.05);
    dvx = this.pushX * pass; dvy = this.pushY * pass;
    this.pushX -= dvx; this.pushY -= dvy;
    this.stepT = grounded ? this.stepT + dt : 0;
    this.loose *= Math.exp(-dt / 0.4);
    this.bow.step(dt); this.snap.step(dt);
    const flipLegs = legFace !== this.legFace, flipTop = topFace !== this.topFace;
    this.legFace = legFace; this.topFace = topFace;
    const drag = (v: number) => -Math.sign(v) * airForce(v) * GRAVITY * FEEL_WIND;
    // (los puntos van a píxel entero: de brazos y piernas se usa el giro exacto, que no da saltitos)
    const angle = (p: Part) => (p.leg || p.arm >= 0 ? rots[this.parts.indexOf(p)] + Math.PI / 2 : Math.atan2(pose[p.to].y - pose[p.from].y, pose[p.to].x - pose[p.from].x));
    this.parts.forEach((p, i) => {
      const face = p.leg ? legFace : topFace;
      // Transiciones sin tirones: si la pose cambia de ritmo de golpe (despegar, aterrizar, soltarse...), el cuerpo sigue con el
      // movimiento que llevaba y va llegando a la pose nueva sin pasarse
      const now = rots[i];
      if (p.arm >= 0 && puncher >= 0) {
        const k = flipTop ? 0 : Math.exp(-dt / 0.025);            // lo que llevaba de inercia se va enseguida
        p.turn *= k; p.ease *= k; p.vel = p.easeV = 0;
        p.pace = flipTop || Number.isNaN(p.last) ? 0 : wrap(now - p.last); p.last = now;
        return;
      }
      {
        const w = p.leg ? EASE_LEG : EASE, e = Math.exp(-w * dt);
        const b = p.easeV + w * p.ease;
        p.ease = e * (p.ease + b * dt); p.easeV = e * (p.easeV - w * b * dt);
      }
      if (!Number.isNaN(p.last)) {
        const pace = wrap(now - p.last), jump = pace - p.pace, ok = p.leg ? (this.stepT > 0.25 ? SMOOTH_STEP : SMOOTH_LEG) : SMOOTH;
        if (p.leg ? flipLegs : flipTop) {
          const from = p.ease + p.turn + wrap(p.last) - wrap(now);           // siempre por abajo, nunca por encima de la cabeza
          // Se da la vuelta: el cuerpo entero se refleja a la vez. Solo los brazos se quedan un poco atrás; lo demás lo pone el peso
          p.ease = p.arm >= 0 ? clamp(from * TURN_LAG, -0.6, 0.6) : p === this.torso || p === this.head ? p.ease : -p.ease;
          p.easeV = 0;
          if (p !== this.torso && p !== this.head) { p.turn = -p.turn; p.vel = -p.vel; }
          p.pace = 0;
        } else {
          if (Math.abs(jump) > ok) { const keep = Math.sign(jump) * ok - jump; p.ease += keep; p.easeV += keep / dt; }
          p.pace = pace;
        }
      }
      p.last = now;
      if (p.leg && grounded) {                                   // apoyadas, las piernas las llevan los pies
        const w = 18, e = Math.exp(-w * dt), b = p.vel + w * p.turn;
        p.turn = clamp(e * (p.turn + b * dt), -1.2, 1.2); p.vel = e * (p.vel - w * b * dt);
        return;
      }
      const len = Math.max(8, Math.hypot(pose[p.to].x - pose[p.from].x, pose[p.to].y - pose[p.from].y));
      const a = angle(p) + p.turn, ux = Math.cos(a), uy = Math.sin(a);
      // Solo gira lo que empuja de lado al hueso
      const across = (x: number, y: number) => (ux * y - uy * x) / len;
      p.vel -= across(dvx, dvy) * p.flop * FEEL_FLOP;
      const wy = vy > 0 ? drag(vy) * p.wind : 0;
      const wind = across(drag(vx) * p.wind, wy);
      const w = p.stiff * (1 - 0.35 * wild);
      const sag = p === this.torso ? this.bow.value : p === this.head ? this.snap.value : 0;
      p.vel += (-w * w * (p.turn - sag) - 1.4 * w * p.vel + wind) * dt;
      p.turn += p.vel * dt;
      const max = p.max * (p.leg ? 1.5 + 0.5 * wild : p === this.head ? 1 + 2 * Math.min(1, this.loose) : 1);                 // sin control, las piernas van sueltas
      if (Math.abs(p.turn) > max) { p.turn = Math.sign(p.turn) * max; p.vel = 0; }
      if (p.arm >= 0) {
        const pose0 = Math.PI / 2 - angle(p), own = wrap(pose0) * face, more = 1 + 1.2 * wild;   // 0 = colgando
        const back = (p.up ? FORE_BACK : ARM_BACK) * more, front = (p.up ? FORE_FRONT : ARM_FRONT) * more, at = own - p.turn * face;
        const ok = clamp(at, Math.min(own, -back), Math.max(own, front));
        if (ok !== at) { p.turn += ((own - ok) * face - p.turn) * (1 - Math.exp(-dt / 0.04)); p.vel *= 0.7; }   // tope blando
      }
      if (!p.up) return;
      // Codo y rodilla: solo doblan hacia su lado (o hasta donde ya los lleve la animación)
      if (p.arm >= 0) {                                          // el antebrazo sigue al brazo: es una pieza, no dos cintas
        const follow = 1 - Math.exp(-dt / 0.06);
        p.turn += (p.up.turn - p.turn) * follow; p.vel += (p.up.vel - p.vel) * follow;
      }
      const own = wrap(angle(p) - angle(p.up)) * -face * p.bend;   // en la pantalla, doblar hacia delante es girar al revés de lo que se mira
      const most = p.arm >= 0 && !grounded ? BEND_AIR : BEND_MAX;
      const bent = own + (p.turn - p.up.turn) * -face * p.bend, ok = clamp(bent, Math.min(0, own), Math.max(most, own));
      if (ok !== bent) { p.turn += (ok - bent) * -face * p.bend; p.vel = p.up.vel; }
    });

    // Lo que da en la roca se aparta: primero vuelve hacia su pose y, si la pose también choca, gira lo justo para librarla
    const Q = this.place(pose);
    const free = (p: Part, turn: number) => {
      const F = Q[p.from], T = pose[p.to], G = pose[p.from], c = Math.cos(turn), s = Math.sin(turn);
      const dx = (T.x - G.x) * c - (T.y - G.y) * s, dy = (T.x - G.x) * s + (T.y - G.y) * c;
      return !solid(F.x + dx, F.y + dy) && !solid(F.x + dx * 0.6, F.y + dy * 0.6);
    };
    // El torso se echa atrás si no cabe la cabeza (que abulta)
    const headFits = (turn: number) => {
      const P = pose[0], H = pose[2], c = Math.cos(turn), s = Math.sin(turn);
      const x = P.x + (H.x - P.x) * c - (H.y - P.y) * s, y = P.y + (H.x - P.x) * s + (H.y - P.y) * c;
      return !solid(x - 5, y) && !solid(x + 5, y);
    };
    // Lo que gira un hombro respecto al torso con ese giro de más
    const shoulder = (p: Part, turn: number) => wrap(rots[0] + this.torso.turn + this.torso.ease - rots[this.parts.indexOf(p)] - turn) * topFace;
    const escape = (p: Part, fits: (turn: number) => boolean, reach: number, rate = 0.15) => {
      const at = p.turn + p.ease;
      if (fits(at)) return;
      let goal: number | null = null;
      for (let d = 0.06; d <= reach && goal === null; d += 0.06) for (const s of [-Math.sign(p.turn) || 1, Math.sign(p.turn) || -1]) {
        if (fits(at + s * d)) { goal = at + s * d; break; }
      }
      if (goal === null) return;
      p.turn += clamp(goal - at, -rate, rate);
      p.vel *= -0.2;
    };
    escape(this.torso, headFits, 0.6, 0.04);                      // poco a poco: un roce no es un latigazo
    this.place(pose, Q);
    for (const p of this.parts) {
      // (en el suelo los brazos ya los aparta la animación, con muelle: hacerlo dos veces daba tirones en las cuestas)
      if (p === this.torso || p === this.head || grounded || (p.arm >= 0 && puncher >= 0)) continue;
      const arm = p.arm >= 0 && !p.up;
      escape(p, (turn) => free(p, turn) && (!arm || (shoulder(p, turn) > -SHOULDER_BACK && shoulder(p, turn) < SHOULDER_FRONT)), 1);
      this.place(pose, Q);
    }
    // El tope de verdad de hombros y codos, lo último: pase lo que pase antes (inercia, transiciones, roca), de aquí no salen
    for (let i = 0; i < 2; i++) {
      const up = this.armUp[i], lo = this.armLo[i], s = shoulder(up, up.turn + up.ease);
      if (this.wide) continue;                          // (lanzando, los brazos pasan por detrás y por arriba, y el codo dobla también hacia atrás)
      if (i === puncher && (s > -SHOULDER_BACK || s < -2.2)) continue;   // el que pega solo tiene el tope de atrás
      const ok = clamp(s, -SHOULDER_BACK, SHOULDER_FRONT);
      if (ok !== s) { up.ease -= (ok - s) * topFace; up.easeV = 0; }
      const e = wrap(rots[2 + i] + up.turn + up.ease - rots[4 + i] - lo.turn - lo.ease) * topFace;
      const fine = clamp(e, 0, ELBOW_MAX);
      if (fine !== e) { lo.ease -= (fine - e) * topFace; lo.easeV = 0; }
      up.ease = wrap(up.ease); lo.ease = wrap(lo.ease);           // al desvanecerse, que no dé una vuelta entera
    }
    this.place(pose, Q);

    // (el equilibrio no cuenta lo que tuerce un golpe: ese ya lleva su empujón)
    let com = 0;
    for (const p of this.parts) com += (Q[p.to].x - pose[p.to].x) * p.mass;
    this.com = com / MASS;
    this.twist = grounded ? 0 : this.airTwist(Q, vx, vy, spin);
    if (this.parts.some((p) => p.hurt)) this.place(pose, Q, 1);
    for (let i = 0; i < 15; i++) {
      const x = Q[i].x - pose[i].x, y = Q[i].y - pose[i].y, o = this.off[i], v = this.vel[i];
      v.x = clamp((x - o.x) / dt, -400, 400); v.y = clamp((y - o.y) / dt, -400, 400);
      o.x = x; o.y = y;
    }
  }

  /**
   * El aire empuja cada trozo del cuerpo según su superficie y de qué cara le da (de plano mucho, de canto casi nada), y
   * eso hace girar el conjunto alrededor de su centro de gravedad. Girar también roza con el aire, así que se frena solo.
   */
  private airTwist(Q: Vec[], vx: number, vy: number, spin: number) {
    let m = 0, cx = 0, cy = 0, area = 0;
    for (const [a, b, w] of BODY) { m += w; cx += w * (Q[a].x + Q[b].x) / 2; cy += w * (Q[a].y + Q[b].y) / 2; }
    cx /= m; cy /= m;
    let inertia = 0, torque = 0;
    for (const [a, b, w, wide] of BODY) {
      const dx = Q[b].x - Q[a].x, dy = Q[b].y - Q[a].y, len = Math.hypot(dx, dy) || 1;
      const rx = (Q[a].x + Q[b].x) / 2 - cx, ry = (Q[a].y + Q[b].y) / 2 - cy;
      inertia += w * (rx * rx + ry * ry + (len * len) / 12);
      const ux = vx - spin * ry, uy = vy + spin * rx;             // velocidad de este trozo, con el giro
      const speed = Math.hypot(ux, uy);
      const nx = -dy / len, ny = dx / len, face = len * wide;
      area += face;
      if (speed < 1) continue;
      const push = airForce(speed) * face / speed, flat = ux * nx + uy * ny, edge = (ux * dx + uy * dy) / len;
      const fx = -push * (flat * nx + 0.2 * edge * dx / len), fy = -push * (flat * ny + 0.2 * edge * dy / len);
      torque += rx * fy - ry * fx;
    }
    return clamp((torque / area) * m * GRAVITY * FEEL_TUMBLE / inertia, -40, 40);
  }

  /** Coloca los puntos con los giros de cada parte, del tronco hacia fuera */
  private place(pose: Vec[], Q: Vec[] = pose.map((q) => ({ x: q.x, y: q.y })), hurt = 0) {
    const put = (from: number, to: number, turn: number) => {
      const dx = pose[to].x - pose[from].x, dy = pose[to].y - pose[from].y, c = Math.cos(turn), s = Math.sin(turn);
      Q[to].x = Q[from].x + dx * c - dy * s; Q[to].y = Q[from].y + dx * s + dy * c;
    };
    const t = this.torso.turn + this.torso.ease + this.torso.hurt * hurt;
    put(0, 1, t); put(0, 3, t); put(0, 6, t);
    for (let i = 1; i < this.parts.length; i++) { const p = this.parts[i]; put(p.from, p.to, p.turn + p.ease + p.hurt * hurt); }
    return Q;
  }

  velocity(i: number) { return this.vel[i]; }
}
