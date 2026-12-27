import { GHOUL_BORED, GRAVITY, RIDER_BACK, RIDER_HANDS, RIDER_KNEES, RIDER_LEGS, RIDER_TIRE } from '../../config';
import { rnd } from '../../util/random';
import { clamp, mix, smooth01 } from '../../util/math';
import { BEAT, type Load, type Point } from '../character/ragdoll';
import type { Vec } from '../character/skeleton';
import type { Act } from './body';

// Encima de ti. Son dos masas, la cadera y el pecho, unidas por la espalda: caen por su peso, se apoyan en tu cuerpo y se sujetan con lo
// que da un cuerpo: las rodillas en el suelo, la fuerza de la espalda y las manos en tu pecho. Todo con tope. Nadie lo pega a ti ni te
// sujeta a ti: si le quitas el sitio, si lo pillas con la mano arriba o le das en la cabeza, no se aguanta y se cae.

/** De la cadera al pecho, y lo que abulta cada uno (px); y lo que abulta tu cuerpo tumbado */
const BACK = 19, FAT = [7, 8], YOU = 6;
/** De su pecho a su cabeza (px) */
const NECK = 13;
/** De pie sobre las rodillas, de la cadera al suelo (px) */
const SIT = 24;
/** De su pecho al tuyo sin tirar de los brazos (px): los tiene estirados, y así te queda sitio para pegar */
const ARMS = 25;

/** settle = se asienta. raise y slam = levanta el puño y te lo estampa. leave = se le pasa: se mira las manos y se levanta */
type Doing = 'settle' | 'raise' | 'slam' | 'leave';
/** Dónde tienes la cabeza y el pecho, vistos desde el hombro de cada una de sus manos (como en Act) */
export interface Aim { head: Vec[]; chest: Vec[]; /** ...y la suya */ face: Vec[] }

export class Rider implements Load {
  on = false;
  /** Cadera y pecho */
  readonly hip: Point = { x: 0, y: 0, px: 0, py: 0 }; readonly chest: Point = { x: 0, y: 0, px: 0, py: 0 };
  /** Hacia dónde mira: hacia tu cabeza */
  dir = 1;
  doing: Doing = 'settle';
  hand = 1; high = true;
  /** Lo que le responde el cuerpo (0..1): un golpe se lo quita y le vuelve solo */
  strength = 1;
  /** s sin apoyarse en ti */
  apart = 0;
  private t = 0; private age = 0; private row = 0; private struck = false; private wait = 0.5;
  private knee = 0; private step = 0; private from = 0;
  /** Cuánto te estás revolviendo (0..1): lo dice quien está debajo */
  shaken = 0;
  private reel = 0;                            // s que el golpe lo tiene echado hacia atrás, sin agarrarse
  private far0 = 0;                            // ...y hasta dónde se le va la espalda (rad)
  /** Lo sonado que lo llevan los golpes seguidos (0..1): a uno, se cae de encima */
  rocked = 0;
  private jolt = 0;                            // el empellón que le ha llegado de abajo en este fotograma (px)
  private over = 0;                            // s volcado
  private off = 0;                             // s con el pecho lejos del tuyo: sobre tus piernas, o a tu lado
  private below = 0;                           // s debajo de ti, en vez de encima
  private gc = 0;                              // ...y bajo su pecho
  private g = 0;                               // el suelo bajo él

  constructor(private floor: (x: number, y: number) => number | null) {}

  /** Lo inclinado que está (rad, + = hacia la derecha), y a lo que gira */
  get lean() { return Math.atan2(this.chest.x - this.hip.x, this.hip.y - this.chest.y); }
  private get spin() { const { hip: H, chest: C } = this, dx = C.x - H.x, dy = C.y - H.y; return (dx * ((C.y - C.py) - (H.y - H.py)) - dy * ((C.x - C.px) - (H.x - H.px))) / (dx * dx + dy * dy) * 60; }
  get velocity() { const { hip: H, chest: C } = this; return { x: (C.x - C.px + H.x - H.px) * 30, y: (C.y - C.py + H.y - H.py) * 30 }; }
  /** Con la mano arriba: no se agarra a nada */
  get open() { return this.doing === 'raise'; }
  /** Ya no quiere nada de ti */
  /** Recién golpeado (0..1): entra de golpe y se va despacio */
  get reeling() { return smooth01(this.reel / 0.2); }
  get done() { return this.doing === 'leave' && this.t > 0.7; }

  start(hip: Vec, chest: Vec, vx: number, vy: number, dir: number) {
    const a = Math.atan2(chest.x - hip.x, hip.y - chest.y), H = this.hip, C = this.chest;
    this.on = true; this.dir = dir; this.rocked = 0; this.age = this.apart = 0; this.strength = 0.8; this.row = 0;
    H.x = hip.x; H.y = hip.y; C.x = hip.x + Math.sin(a) * BACK; C.y = hip.y - Math.cos(a) * BACK;
    H.px = H.x - vx / 60; H.py = H.y - vy / 60; C.px = C.x - vx * 1.1 / 60; C.py = C.y - vy / 60;
    this.knee = hip.x; this.step = 0; this.reel = 0; this.go('settle'); this.wait = rnd(0.45, 0.65); this.over = this.below = this.off = 0; this.g = this.floor(H.x, H.y - 12) ?? H.y + 30; this.gc = this.g + 10;
  }
  private go(d: Doing) {
    this.doing = d; this.t = 0; this.struck = false;
    // Deja caer el pecho detrás del puño: lo que pega es el cuerpo entero
    if (d === 'slam') { this.chest.px -= this.dir * 40 / 60; this.chest.py -= 120 / 60; }
  }

  /** Un golpe: (dx, dy) = lo que le cambia la velocidad (px/s) en el pecho o, si es en la cabeza, por encima; k = lo que lo deja flojo */
  hit(dx: number, dy: number, head: boolean, k: number) {
    const { hip: H, chest: C } = this, open = this.doing === 'raise' || this.doing === 'slam' && !this.struck;
    // Con el puño en alto no se agarra a nada: ahí es donde más daño le haces
    if (open) { dx *= 1.2; k *= 1.4; }
    this.rocked = Math.min(1, this.rocked + k);
    const out = this.rocked >= 1;
    if (out) dx *= 1.9;
    C.px -= dx * (head ? 1.15 : 0.8) / 60; C.py -= dy * 0.7 / 60; H.px -= dx * (head ? -0.1 : 0.35) / 60; H.py -= dy * 0.25 / 60;
    this.strength = Math.max(0.1, out ? 0.1 : Math.max(0.42, this.strength - k)); this.reel = out ? 1.2 : 0.26 + 0.22 * this.rocked; this.far0 = out ? 1.7 : 0.35 + 0.3 * this.rocked;
    if (out || this.doing !== 'slam' && this.doing !== 'leave') { this.go('settle'); this.wait = rnd(0.35, 0.6) + 0.25 * this.rocked; }
  }

  /** La espalda y las rodillas, un fotograma: at = dónde le conviene ponerse (tu tripa) */
  drive(dt: number, at: Vec, chest: Vec) {
    const { hip: H, chest: C, dir: D } = this, kick = (q: Point, ax: number, ay: number) => { q.px -= ax * dt / 60; q.py -= ay * dt / 60; };
    this.age += dt; this.t += dt; this.reel -= dt; this.apart += dt;
    if (this.rocked >= 1) this.strength = 0.1; else this.rocked = Math.max(0, this.rocked - 0.22 * dt);
    if (this.rocked < 1) this.strength = clamp(this.strength + dt * (0.5 * (1 - this.shaken) - RIDER_TIRE * this.shaken), 0.1, 1);
    this.strength = Math.max(0.1, this.strength - Math.max(0, this.jolt - 0.5) * (this.open ? 0.16 : 0.035)); this.jolt = 0;
    const S = this.strength;
    this.over = Math.abs(this.lean) > 1.35 && (this.lean * D < 0 || this.apart > 0.1) || S < 0.36 && Math.abs(this.lean) > 0.75 ?      // (echado de bruces sobre ti no se ha caído)
      this.over + dt : 0;
    this.below = H.y > at.y + 2 && C.y > at.y + 2 ? this.below + dt : 0;
    const far = Math.hypot(chest.x - C.x, chest.y - C.y) - ARMS;
    this.off = far > 14 && !this.open ? this.off + dt * (far > 26 ? 4 : 1) : 0;
    this.gc = this.floor(C.x, C.y - 12) ?? this.gc + 200 * dt;
    this.g = this.floor(H.x, H.y - 12) ?? this.g + 200 * dt;
    // Las rodillas: una parte del peso, y lo que agarran al suelo. Si te mueves, da un paso de rodillas, y mientras se sujeta menos
    const near = clamp((SIT + 8 - (this.g - H.y)) / 8, 0, 1), away = at.x - this.knee;
    if (this.step > 0) { this.step -= dt; this.knee = mix(this.from + clamp(at.x - this.from, -16, 16), this.from, smooth01(this.step / 0.24)); }
    else if (Math.abs(away) > 8 && S > 0.45) { this.step = 0.24; this.from = this.knee; }
    if (Math.abs(H.x - this.knee) > 15) this.knee = H.x - 15 * Math.sign(H.x - this.knee);      // (le arrastran las rodillas)
    const hold = near * S * (this.step > 0 ? 0.8 : 1), vx = (H.x - H.px) * 60, vy = (H.y - H.py) * 60;
    // Si aún no te tiene debajo, trepa: hace fuerza con las piernas hasta ponerse encima. Una vez ahí, se deja caer
    const climb = smooth01((Math.abs(at.x - H.x) - 5) / 8), lift = clamp((SIT + 3 - (this.g - H.y)) * 220 + 24 * vy + GRAVITY * climb, 0, mix(GRAVITY * RIDER_LEGS * 2, GRAVITY * 3, climb));
    kick(H, clamp(110 * (this.knee - H.x) - 11 * vx, -RIDER_KNEES, RIDER_KNEES) * hold, -lift * hold);
    // La espalda: hacia donde quiere tener el pecho, con la fuerza que da. Echado sobre tu cabeza se apoya en las manos
    const a = this.lean, goal = D * (this.reel > 0 ? -this.far0 * mix(0.4, 1, this.reeling) : { settle: 0.16, raise: -0.1, slam: 0.6, leave: 0.05 }[this.doing]), brace = this.reel > 0 && this.rocked < 1 && a * D < -0.4, prop = brace ? 75 : !this.open && this.reel <= 0 && this.doing !== 'leave' && a * D > 0.1 && this.apart < 0.1 ? 22 : 0;
    const turn = clamp(110 * (goal - a) - 14 * this.spin, -RIDER_BACK - prop, RIDER_BACK + prop) * (brace ? Math.max(S, 0.8) : S) * mix(0.35, 1, near) * BACK, c = Math.cos(a), s = Math.sin(a);
    kick(C, c * turn, s * turn); kick(H, -c * turn * 0.55, -s * turn * 0.55);
  }

  /** ¿Se ha caído? Hacia qué lado (0 = sigue encima) */
  get lost() {
    const { chest: C } = this, a = this.lean;
    if (this.age < 0.12 || this.doing === 'leave') return 0;
    if (this.off > 0.6) return Math.sign(a) || 1;                           // (salís cada uno por su lado: ya no te tiene)
    if (this.age < 0.5 && this.apart < 0.3) return 0;                       // (aún cayendo los dos)
    if (this.over > 0.25 || this.below > 0.3 || C.y > this.gc - 9 && this.apart > 0.06 || this.apart > 0.35) return Math.sign(a) || 1;
    return 0;
  }

  // ── Lo que mueve el ragdoll, a la vez que tu cuerpo (ragdoll.ts) ──
  private beat = 1;                            // lo que dura este fotograma, en BEAT
  begin(dt: number) {
    const b = this.beat = dt / BEAT, keep = 0.992 ** b, top = 9 * b;
    for (const q of [this.hip, this.chest]) { const vx = (q.x - q.px) * b * keep, vy = (q.y - q.py) * b * keep + GRAVITY * dt * dt; q.px = q.x - clamp(vx, -top, top); q.py = q.y - clamp(vy, -top, top); }
  }
  end() { const b = this.beat; if (b !== 1) for (const q of [this.hip, this.chest]) { q.px = q.x - (q.x - q.px) / b; q.py = q.y - (q.y - q.py) / b; } }
  sub(n: number, P: Point[], solid: (x: number, y: number) => boolean) {
    const { hip: H, chest: C } = this;
    for (const [q, r] of [[H, FAT[0]], [C, FAT[1]]] as [Point, number][]) {
      const mx = (q.x - q.px) / n, my = (q.y - q.py) / n;
      q.x += mx; q.px += mx; q.y += my; q.py += my;
      // El suelo y las paredes
      for (const [ox, oy] of [[0, r], [r, 0], [-r, 0], [0, -r]]) for (let k = 0; k < 5 && solid(q.x + ox, q.y + oy); k++) { q.x -= Math.sign(ox); q.y -= Math.sign(oy); if (oy) q.px += ((q.x - q.px) * 0.3); }
      this.press(q, r, P, n, solid);
    }
    this.brow(P);
    this.clutch(P, n);
    const dx = C.x - H.x, dy = C.y - H.y, l = Math.hypot(dx, dy) || 1, e = (l - BACK) / l * 0.5;
    H.x += dx * e; H.y += dy * e; C.x -= dx * e; C.y -= dy * e;
  }

  /** Las manos, agarradas a tu pecho: tiran de los dos por igual y hasta donde aguantan. Más lejos que los brazos, se sueltan */
  private clutch(P: Point[], n: number) {
    const { hip: H, chest: C } = this, T = P[1], dx = T.x - C.x, dy = T.y - C.y, l = Math.hypot(dx, dy) || 1;
    if (l > ARMS + 16 || this.below > 0 || this.reel > 0 || this.doing === 'leave') return;              // (desde abajo no te sujeta: solo te volcaría)
    if (this.strength > 0.35 && l < ARMS + 9) this.apart = Math.min(this.apart, 0.1);      // (con las manos puestas no se ha soltado)
    const most = RIDER_HANDS * this.strength * (this.open ? 0.5 : 1), sx = ((C.x - C.px) - (T.x - T.px)) * 60 / this.beat, pull = Math.max(0, l - ARMS) * 160;
    let fx = dx / l * pull - sx * 13, fy = dy / l * pull; const f = Math.hypot(fx, fy), k = (f > most ? most / f : 1) / 3600 / n * this.beat ** 2; fx *= k; fy *= k;
    C.px -= fx; C.py -= fy; H.px -= fx * 0.7; H.py -= fy * 0.4;
    for (const i of TRUNK) { P[i].px += fx * 0.45; P[i].py += fy * 0.45; }
  }

  /** Su cabeza, al final de la espalda, tampoco se mete en tu cuerpo ni en tu cara: si da, el pecho se le queda atrás */
  private brow(P: Point[]) {
    const { hip: H, chest: C } = this, l = Math.hypot(C.x - H.x, C.y - H.y) || 1, x = C.x + (C.x - H.x) / l * NECK, y = C.y + (C.y - H.y) / l * NECK;
    for (const [a, b, r] of [[0, 1, 13], [1, 2, 14]]) {
      const A = P[a], B = P[b], vx = B.x - A.x, vy = B.y - A.y, k = clamp(((x - A.x) * vx + (y - A.y) * vy) / (vx * vx + vy * vy + 0.01), 0, 1), dx = x - A.x - vx * k, dy = y - A.y - vy * k, d = Math.hypot(dx, dy) || 1, pen = Math.min(r - d, 2);
      if (pen <= 0) continue;
      const mx = dx / d * pen * 0.4, my = dy / d * pen * 0.4;
      C.x += mx; C.y += my; C.px += mx * 0.6; C.py += my * 0.6;
    }
  }

  /** Se apoya en tu tronco: los dos se apartan a medias; pero lo que tengas contra el suelo no puede bajar más, y entonces lo aguantas tú */
  private press(q: Point, r: number, P: Point[], n: number, solid: (x: number, y: number) => boolean) {
    let best = Infinity, cx = 0, cy = 0;
    for (const [a, b] of [[0, 1], [1, 2]]) {
      const A = P[a], B = P[b], vx = B.x - A.x, vy = B.y - A.y, k = clamp(((q.x - A.x) * vx + (q.y - A.y) * vy) / (vx * vx + vy * vy + 0.01), 0, 1), x = A.x + vx * k, y = A.y + vy * k, d = Math.hypot(q.x - x, q.y - y);
      if (d < best) { best = d; cx = x; cy = y; }
    }
    // (tus piernas quedan entre las suyas: a horcajadas, se apoya pero no lo levantan)
    if (q === this.hip) for (const i of [10, 13]) if (Math.hypot(q.x - (P[i].x + P[0].x) / 2, q.y - (P[i].y + P[0].y) / 2) < 15) this.apart = 0;
    const pen = Math.min(r + YOU - best, 2);
    if (pen <= -1) return;
    this.apart = 0;
    if (pen <= 0) return;
    const nx = best > 0.1 ? (q.x - cx) / best : 0, ny = best > 0.1 ? (q.y - cy) / best : -1, half = pen * 0.5;
    let held = 0;
    for (const i of TRUNK) { const p = P[i], x = p.x - nx * half, y = p.y - ny * half; if (solid(x, y)) held += 0.5; else { p.x = x; p.y = y; p.px -= nx * half * 0.5; p.py -= ny * half * 0.5; } }
    const mine = pen - half * (1 - Math.min(1, held));
    q.x += nx * mine; q.y += ny * mine; q.px += nx * mine * 0.5; q.py += ny * mine * 0.5;
    // Un golpe de cadera se nota por lo deprisa que sube lo que tiene debajo: con las manos puestas lo aguanta, sin ellas se queda sin base
    if (q === this.hip) { const up = (P[0].py - P[0].y + P[9].py - P[9].y) / 2; if (up > 0) this.jolt = Math.max(this.jolt, up / this.beat); }
    // Y se rozan: si te mueves, te lo llevas
    let vx = 0, vy = 0;
    for (const i of TRUNK) { vx += (P[i].x - P[i].px) / 7; vy += (P[i].y - P[i].py) / 7; }
    const slide = ((q.x - q.px - vx) * -ny + (q.y - q.py - vy) * nx) * 0.32 / n, tx = -ny * slide, ty = nx * slide;
    q.px += tx; q.py += ty; for (const i of TRUNK) { P[i].px -= tx * 0.6; P[i].py -= ty * 0.6; }
  }

  // ── Lo que te hace ──
  /** there = el puño ha llegado. true = te acaba de dar */
  act(there: boolean): boolean {
    const { t } = this, steady = Math.abs(this.lean - this.dir * 0.3) < 0.6 && this.strength > 0.6 && this.apart < 0.1;
    if (this.age > GHOUL_BORED && this.doing === 'settle' || this.age > GHOUL_BORED + 0.7 && this.doing !== 'leave') { this.go('leave'); return false; }
    if (this.doing === 'settle') { if (t > this.wait && steady) { this.row = Math.random() * 2 + 3 | 0; this.lift(); } }
    else if (this.doing === 'raise') { if (Math.abs(this.lean) > 0.6 && this.lean * this.dir < 0) this.go('settle'); else if (t > this.up) this.go('slam'); }
    else if (this.doing === 'slam') {
      if (!this.struck && t > 0.05 && (there || t > 0.34)) { this.struck = true; if (there) return true; }
      // Siempre el mismo puño, al mismo compás, como quien parte algo. Cada pocos golpes coge aire
      if (t > 0.46) { if (--this.row > 0 && this.strength > 0.5 && this.apart < 0.15 && this.age < GHOUL_BORED) this.lift(); else { this.go('settle'); this.wait = rnd(0.3, 0.5); } }
    }
    return false;
  }
  private up = 0.5;
  private lift() { this.up = this.doing === 'settle' ? 0.6 : 0.5; this.high = true; this.go('raise'); }

  /** Lo que hace con los brazos, la cabeza y la boca. La espalda y la cadera ya van donde dice el peso */
  pose(time: number, at: Aim): Act {
    const w = Math.sin, { t, doing, hand, dir } = this, off = smooth01((Math.abs(this.lean - dir * 0.4) - 0.45) / 0.4), fwd = this.lean * dir > 0.4;
    const A = (x: number, y: number, wrist = 0.3) => ({ x, y, w: 1, wrist }), grab = (i: number) => A(at.chest[i].x + w(time * 3 + i), at.chest[i].y - 2, 0.2), neck = (i: number) => A(mix(at.chest[i].x, at.head[i].x, 0.55), mix(at.chest[i].y, at.head[i].y, 0.55), 0.2), two = (a: Act['arms'][number], b: Act['arms'][number]) => (hand ? [b, a] : [a, b]);
    let P: Act;
    if (doing === 'raise') {
      const k = smooth01(t / (this.up * 0.5)), f = mix(0.2, TOP, k), r = 27;
      // Una mano te sujeta por el cuello; la otra sube cerrada
      P = { hunch: mix(0.15, -0.1, k), hip: 0, head: 0.3, jaw: 0.1, shake: 0, pace: 0.03, over: true, arms: two(A(Math.cos(f) * r, -Math.sin(f) * r, 0.5), neck(1 - hand)) };
    } else if (doing === 'slam') {
      // Baja en arco por delante, con el brazo estirado
      const q = this.high ? at.head[hand] : at.chest[hand], end = smooth01((t - 0.32) / 0.14), down = smooth01(t / 0.17), f = mix(TOP, Math.atan2(-q.y - 3, q.x), down), r = mix(27, Math.hypot(q.x, q.y + 3), down);
      P = { hunch: mix(0.38, 0.12, end), hip: 0, head: 0.25, jaw: 0.1, neck: 2, shake: 0, pace: end > 0 ? 0.05 : 0.014, over: true, arms: two(A(Math.cos(f) * r, -Math.sin(f) * r), neck(1 - hand)) };
    }
    else if (doing === 'leave') P = { hunch: 0.12, hip: 0, head: 0.4, jaw: 0.1, shake: 0.018, pace: 0.13, arms: [A(10, 3, 0.2), A(13, 1, 0.2)] };      // (se mira las manos: grief.ts)
    else P = { hunch: 0.12 + 0.05 * w(time * 3.3), hip: 0, head: -0.2, jaw: 0.35 + 0.1 * w(time * 3.3), shake: 0, pace: 0.07, arms: [grab(0), grab(1)] };
    // Recién golpeado: una mano a la cara, y la otra se le va al aire
    const hurt = doing === 'leave' ? 0 : this.reeling;
    if (hurt > 0) {
      const to = two(A(-4 - 7 * this.rocked, 4 - 9 * hurt, 0.7), A(at.face[1 - hand].x, at.face[1 - hand].y, 1));
      P = { ...P, hunch: mix(P.hunch, -0.12, hurt), head: mix(P.head, 0.1, hurt), jaw: mix(P.jaw, 0.6, hurt), pace: 0.05, arms: P.arms.map((a, i) => A(mix(a.x, to[i].x, hurt), mix(a.y, to[i].y, hurt), 0.6)) };
    }
    if (off <= 0 || doing === 'leave') return P;
    // Se le va el cuerpo: las manos buscan el suelo por donde cae; hacia atrás, una lo busca y la otra se va al aire
    const to = fwd ? [A(17, 14, 0.8), A(12, 18, 0.8)] : [A(-12, 15, 0.8), A(13 + 2 * w(time * 9), -9 + 2 * w(time * 8), 0.8)];
    return { ...P, jaw: Math.max(P.jaw, 0.8 * off), head: mix(P.head, fwd ? -0.3 : 0.35, off), arms: P.arms.map((a, i) => A(mix(a.x, to[i].x, off), mix(a.y, to[i].y, off), 0.6)) };
  }
}
/** Hasta dónde levanta el puño: por encima de la cabeza y algo atrás (rad) */
const TOP = 1.9;
const TRUNK = [0, 1, 2, 3, 6, 9, 12];
