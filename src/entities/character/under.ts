import { UNDER_BURST, UNDER_LIFT, UNDER_PUNCH, UNDER_PUSH, UNDER_WIND } from '../../config';
import { Spring } from '../../core/spring';
import { clamp, mix, smooth01, wrap } from '../../util/math';
import type { PunchHooks } from './arms';
import type { Ground } from './ground';
import { BEAT, type Ragdoll } from './ragdoll';
import { L_LO_ARM, L_UP_ARM, ik, type Vec } from './skeleton';

// Tirado con alguien encima. Aquí no hay ninguna regla que diga "no te levantas": el cuerpo es el ragdoll, el otro es un peso que se
// apoya en él (ragdoll.ts, load), y tus teclas son músculos con una fuerza máxima. Si no te levantas es porque pesa.
//   W = empujas para levantarte; al pulsarla, un golpe de cadera     A/D = tiras del cuerpo hacia ese lado, a empellones
//   S = te haces un ovillo y te tapas                                clic = puñetazo desde abajo

/** El tronco: lo que empuja para arriba (y lo que pesan los miembros que cuelgan de él) */
const TRUNK = [0, 1, 2, 3, 6, 9, 12];
const REACH = L_UP_ARM + L_LO_ARM - 1;
/** Por dónde va un puñetazo cuando puede salir el siguiente (0..1) */
const CHAIN = 0.62;
/** Seguidos, cada uno lleva más cuerpo detrás que el anterior; más tarde que esto (s), se empieza de nuevo */
const COMBO = [1, 1.15, 1.4], LAPSE = 1;

export class Under {
  active = false;
  /** Hacia dónde tiene la cabeza */
  dir = 1;
  want = { x: 0, up: false, down: false };
  /** El aire que le queda para empujar (0..1) */
  wind = 1;
  private t = 0; private lift = 0; private burst = 0; private force = 0; private upWas = true;
  private ball = 0;                            // encogido y tapado (0..1)
  private stroke = 0;                          // por dónde va el empellón de lado (0..1)
  private punchT = Infinity; private hand = 0; private hit = false;
  private daze = 0;                            // le acaban de dar: s en los que los músculos no le responden bien

  private neck = new Spring();                 // lo que gira el cuello (rad): lo mira, y un golpe se la tuerce
  private fear = 0;                            // las manos, de empujarlo a taparse la cara (0..1)
  private wince = 0;                           // encogido por un golpe en el cuerpo (0..1)
  private shock = 0;                           // el golpe le recorre el cuerpo: los miembros, sueltos (0..1)
  private rolled = 0;                          // s con la cabeza del otro lado

  constructor(private ground: Ground, private rag: Ragdoll, private hooks: PunchHooks) {}

  start() {
    const P = this.rag.pts;
    this.active = this.rag.alive = true; this.t = this.lift = this.burst = this.stroke = 0; this.wind = 1; this.upWas = true; this.punchT = Infinity; this.next = false; this.row = 0;
    this.neck.value = this.rag.nod; this.neck.vel = 0; this.shock = this.fear = this.wince = this.rolled = 0;
    this.dir = Math.sign(P[2].x - P[0].x) || -this.rag.face;
    this.rag.turn(-this.dir);                                   // boca arriba
  }
  stop() { if (!this.active) return; this.active = this.rag.alive = false; }

  /** El otro puño sale cuando este ya vuelve. Un clic antes de tiempo espera su turno: machacando, van uno detrás de otro */
  punch() {
    if (!this.active) return;
    if (this.punchT < UNDER_PUNCH * CHAIN) { this.next = true; return; }
    this.next = false; this.punchT = 0; this.hand = 1 - this.hand; this.hit = false; this.hooks.onScrap?.();
  }
  private next = false;
  /** Los que lleva acertados seguidos, y s desde el último */
  private row = 0; private rowT = 9;
  /** Le dan: durante un rato empuja peor */
  stun(s: number) { this.row = 0; this.daze = Math.max(this.daze, s); this.lift *= 0.4; }

  /** Le dan: la cabeza se le va con el golpe; si es en el cuerpo, se encoge */
  jolt(head: boolean, x: number, y: number) {
    const { pts: P, face } = this.rag, dx = P[2].x - P[1].x, dy = P[2].y - P[1].y, l = Math.hypot(dx, dy) || 1;
    if (head) this.neck.vel += clamp((dx * y - dy * x) / l * face * 0.09, -13, 13); else { this.neck.vel += 5; this.wince = 1; }
    // Lo que no toca el suelo salta: las piernas se encogen de golpe y las manos se abren
    const k = clamp(Math.hypot(x, y) / 430, 0, 1.2), d = this.dir; this.shock = Math.min(1, k);
    for (const i of [10, 13]) this.rag.kick(i, 0, -190 * k);
    for (const i of [11, 14]) this.rag.kick(i, 0, -150 * k);
    for (const i of [5, 8]) if (this.punchT >= UNDER_PUNCH) this.rag.kick(i, (i === 5 ? -d : d) * 170 * k, -120 * k);
  }

  /** La fuerza que tiene ahora mismo (0..1) */
  get power() { return smooth01((this.t - 0.15) / 0.5) * (0.35 + 0.65 * this.wind) * (1 - 0.6 * clamp(this.daze / 0.4, 0, 1)); }

  update(dt: number) {
    const { rag, want: W, dir: d } = this, P = rag.pts, w = Math.sin;
    this.t += dt; this.punchT += dt; this.rowT += dt; if (this.rowT > LAPSE) this.row = 0; if (this.next) this.punch();
    this.daze = Math.max(0, this.daze - dt); this.burst -= dt;
    // (el golpe te clava al suelo, no te hace resbalar)
    if (this.shock > 0.05) for (const i of TRUNK) rag.kick(i, -(P[i].x - P[i].px) / BEAT * Math.min(0.6, this.shock), 0);
    this.shock *= Math.exp(-dt / 0.16);
    this.pose(dt);
    const { t } = this, F = this.power, on = P.some((q) => this.ground.solid(q.x, q.y + 3)), floor = this.ground.at(P[0].x, P[0].y - 14);
    if (W.up && !this.upWas) { this.burst = 0.17; this.force = smooth01(this.wind / 0.8); this.wind = Math.max(0, this.wind - UNDER_WIND); }      // (sin aire, casi nada)
    this.upWas = W.up;
    this.lift += ((W.up ? 1 : 0) - this.lift) * (1 - Math.exp(-dt / 0.12));
    this.wind = clamp(this.wind + dt * (W.up ? -0.2 : W.x ? -0.1 : 0.34), 0, 1);
    this.ball += ((W.down ? 1 : 0) - this.ball) * (1 - Math.exp(-dt / 0.12));

    // Para arriba: cadera, pecho y cabeza, cada uno a donde estaría sentándose. La fuerza sale del suelo: sin tocarlo, no hay
    if (on) for (const i of TRUNK) {
      const h = i === 2 ? 32 : i === 1 || i === 3 || i === 6 ? 23 : 13, q = P[i], v = (q.y - q.py) / BEAT, far = q.y - (floor - h);
      const push = clamp(far * 260 - v * -26, 0, UNDER_LIFT) * this.lift * F + (this.burst > 0 && floor - P[0].y < 20 ? UNDER_BURST * F * this.force * (i === 0 || i > 8 ? 1.5 : 0.55) : 0);
      rag.kick(i, W.x * push * 0.16 * dt, -push * dt);
    }
    // Encogido con su peso delante, se deja caer de espaldas en vez de volcarse hacia él (gira, no se desplaza)
    const back = clamp((16 - (P[2].x - P[0].x) * d) / 14, 0, 1) * this.ball * (1 - this.lift) * 1700 * dt;
    if (back > 0) { for (const i of [2, 1]) rag.kick(i, d * back, 0); for (const i of [0, 9, 12]) rag.kick(i, -d * back * 0.66, 0); }
    // De lado, a empellones: clava los talones, tira, y coge aire
    if (W.x && on) {
      this.stroke = (this.stroke + dt / 0.62) % 1;
      const k = smooth01(this.stroke / 0.2) * (1 - smooth01((this.stroke - 0.45) / 0.2)), v = (P[0].x - P[0].px) / BEAT * W.x;
      if (v < 70) for (const i of TRUNK) rag.kick(i, W.x * UNDER_PUSH * F * k * (i === 0 || i > 8 ? 1.25 : 0.85) * dt, -UNDER_PUSH * 0.32 * F * k * (i === 0 || i > 8 ? 1 : 0) * dt);
    } else this.stroke = 0;

    // Las piernas, dobladas y empujando (encogido, las rodillas al pecho y los pies en el aire: en el suelo harían palanca y lo volcarían); las manos, por delante
    const move = Math.max(this.lift + (W.x ? 0.7 : 0), 0.4), curl = Math.max(this.ball, 0.8 * this.wince), tone = (0.35 + 0.65 * F) * (1 - 0.85 * this.shock);
    for (const i of [0, 1]) {
      const a = w(t * 4.6 + i * Math.PI) * move, K = 10 + i * 3;
      this.pull(dt, K, P[0].x - d * mix(9 + 3 * i, 1 + 3 * i, curl), mix(floor - 15 - 3 * a - 2 * i, P[0].y - 14, curl), 190 * tone, 1900);
      this.pull(dt, K + 1, P[0].x - d * mix(17 - 5 * i + 5 * a, 16 + 2 * i, curl), mix(floor - 2 - 3 * Math.max(0, a), P[0].y - 9 - 2 * i, curl), 220 * tone, 1900);
    }
    for (const i of [0, 1]) this.arm(dt, i, tone);
  }

  /** El cuello y el miedo. Y si se ha dado la vuelta (la cabeza, del otro lado), boca arriba hacia allí */
  private pose(dt: number) {
    const { rag, hooks: { foe } } = this, P = rag.pts, f = rag.face, away = (P[2].x - P[0].x) * this.dir;
    this.rolled = away < -8 ? this.rolled + dt : 0;
    if (this.rolled > 0.15) { this.dir = -this.dir; this.rolled = 0; rag.turn(-this.dir); this.neck.value *= -1; this.neck.vel *= -1; }
    this.wince *= Math.exp(-dt / 0.22);
    const cover = this.want.down || this.daze > 0.12 || !!foe?.blow;
    this.fear += ((cover ? 1 : 0) - this.fear) * (1 - Math.exp(-dt / 0.09));
    // Lo mira; si le va a pegar, mete la barbilla
    const neck = Math.atan2(P[2].x - P[1].x, P[1].y - P[2].y), see = foe ? wrap(Math.atan2(foe.head.x - P[2].x, P[2].y - foe.head.y) + -f * Math.PI / 2 - neck) * f : 0;
    const goal = this.daze > 0.2 ? this.neck.value * 0.5 : this.want.down ? 0.6 : foe?.blow ? 0.5 : clamp(see, 0.1, 0.5);
    this.neck.step(dt, goal, 0.11);
    if (this.neck.value < -0.45 || this.neck.value > 0.8) { this.neck.value = clamp(this.neck.value, -0.45, 0.8); this.neck.vel *= -0.2; }
    rag.nod = this.neck.value;
  }

  /** Un músculo tira de un punto hacia ahí, y el tronco nota el tirón al revés (back = cuánto: lo demás lo aguanta el suelo) */
  private pull(dt: number, i: number, x: number, y: number, k: number, most: number, damp = 20, back = 1) {
    const { rag } = this, q = rag.pts[i], T = rag.pts[i < 9 ? 1 : 0];
    let ax = k * (x - q.x) - damp * ((q.x - q.px) - (T.x - T.px)) / BEAT, ay = k * (y - q.y) - damp * ((q.y - q.py) - (T.y - T.py)) / BEAT - 900;
    const l = Math.hypot(ax, ay), c = l > most ? most / l : 1; ax *= c; ay *= c;
    rag.kick(i, ax * dt, ay * dt);
    for (const j of TRUNK) rag.kick(j, -ax * back * dt / 7, -ay * back * dt / 7);
  }

  /** El codo, donde le toca para que la mano llegue ahí doblando hacia su lado */
  private elbow(dt: number, i: number, x: number, y: number, k: number, most: number) {
    const S = this.rag.pts[3 + i * 3], E = ik(S.x, S.y, x, y, L_UP_ARM, L_LO_ARM, this.rag.face);
    this.pull(dt, 4 + i * 3, E.kx, E.ky, k, most);
  }

  private arm(dt: number, i: number, tone: number) {
    const { rag, dir: d, t } = this, P = rag.pts, S = P[3 + i * 3], h = 5 + i * 3, w = Math.sin, k = this.punchT / UNDER_PUNCH, on = i === this.hand && k < 1;
    if (!on) {
      // Contra su pecho; si va a pegar, los dos antebrazos delante de la cara
      const { guard: g } = this.hooks, k = this.fear, by = g ? { x: g.x + (i ? 4 : -4), y: g.y + 5 } : { x: S.x + d * (5 - 6 * i), y: S.y - 15 };
      const x = mix(by.x, P[2].x - d * (i ? 1 : 7), k), y = mix(by.y, P[2].y - 11 - 2 * i, k);
      this.pull(dt, h, x + 1.2 * w(t * 3.7 + i * 2), y + 1.2 * w(t * 2.9 + i), 260 * tone, 2400);
      this.elbow(dt, i, x, y, 160 * tone, 1500);
      return;
    }
    const { lookAt, foe } = this.hooks;
    let dx = -d * 8, dy = -24;
    if (lookAt) { dx = lookAt.x - S.x; dy = Math.min(lookAt.y - S.y, -4 - Math.abs(dx) * 0.35); }
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    // Con su cabeza a menos de un brazo, el puño va a ella: no pasa de largo por detrás
    const far = foe && lookAt && Math.hypot(foe.head.x - lookAt.x, foe.head.y - lookAt.y) < 18 ? clamp(l + 3, 12, REACH + 4) : REACH + 4;
    // Echa el puño atrás, junto a la oreja y con el codo abierto; sale en arco con el brazo entero, y vuelve
    const go = k >= 0.36 && k < 0.7, back = k < 0.36 ? smooth01(k / 0.26) : go ? 1 - smooth01((k - 0.36) / 0.1) : 0, out = k < 0.7 ? far : mix(REACH, 12, smooth01((k - 0.7) / 0.3));
    const x = S.x + mix(k < 0.36 ? dx * 12 : dx * out, d * 17, back), y = S.y + mix(k < 0.36 ? dy * 12 : dy * out, -5, back);
    this.pull(dt, h, x, y, go ? 1700 : 520, go ? 17000 : 5200, go ? 22 : 26, go ? 0.3 : 1);
    this.drive(dt, i, k, dx, dy);
    if (!go) this.elbow(dt, i, x, y, 500, 4500);      // (al salir, todo va en el puño)
    if (go) rag.kick(3 + i * 3, dx * 900 * dt, dy * 900 * dt);
    if (!go || this.hit) return;
    const H = P[h];
    if (k < 0.42 || Math.hypot(H.x - S.x, H.y - S.y) < Math.min(17, far - 6)) return;
    // Con el brazo ya estirado, lo que tenga justo delante de los nudillos también cuenta: por unos píxeles no se falla
    const at = (k > 0.5 ? [0, 5, 10] : [0]).find((a) => this.hooks.punchProbe?.(H.x + dx * a, H.y + dy * a, dx, dy, mix(0.72, 1.26, this.power) * COMBO[this.row]));
    if (at === undefined) return;
    this.hit = true; this.rowT = 0;
    H.px = mix(H.px, H.x, 0.5); H.py = mix(H.py, H.y, 0.5);      // (sigue empujando)
    this.hooks.onPunchHit?.(H.x, H.y, dx, dy, false, this.row);
    // El tercero va con la cadera debajo: es el que se lo quita de encima
    if (this.row === 2) { this.burst = 0.12; this.force = 0.8; }
    this.row = Math.min(2, this.row + 1);
  }

  /** Lo que pega es el cuerpo: se clava contra el suelo al cargar, y luego la cadera empuja, el hombro sale por delante y la espalda se despega detrás del puño */
  private drive(dt: number, i: number, k: number, dx: number, dy: number) {
    const { rag, dir: d } = this, [H, C] = rag.pts, F = 0.4 + 0.6 * this.power, floor = this.ground.at(H.x, H.y - 14);
    const w = smooth01((k - 0.28) / 0.1) * (1 - smooth01((k - 0.6) / 0.3));
    // La espalda va a un ángulo y vuelve: es un golpe, no levantarse
    const a = mix(k < 0.3 ? 0.1 : 0.25, 1.05 + 0.08 * this.row, w), l = Math.hypot(C.x - H.x, C.y - H.y);
    let ax = 1000 * (H.x + d * Math.cos(a) * l - C.x) - 36 * ((C.x - C.px) - (H.x - H.px)) / BEAT, ay = 1000 * (H.y - Math.sin(a) * l - C.y) - 36 * ((C.y - C.py) - (H.y - H.py)) / BEAT;
    const f = Math.hypot(ax, ay), most = 9000 * F, c = f > most ? most / f : 1; ax *= c; ay *= c;
    for (const j of [1, 2, 3, 6]) rag.kick(j, ax * dt, ay * dt);
    rag.kick(3 + i * 3, dx * 1500 * w * F * dt, dy * 1500 * w * F * dt);
    if (floor - H.y < 18) for (const j of [0, 9 + i * 3]) rag.kick(j, 0, -1500 * w * F * dt);
  }

  /** Lo que se está revolviendo (0..1) */
  get struggle() { return this.active ? clamp((this.want.x ? smooth01(this.stroke / 0.2) * (1 - smooth01((this.stroke - 0.5) / 0.25)) * 1.25 : 0) + (this.burst > 0 ? 0.9 * this.force : 0) + this.lift * 0.3 * this.wind, 0, 1) * this.power : 0; }
  /** El centro de lo que tiene para apoyarse encima */
  get belly(): Vec { const [a, b] = this.rag.pts; return { x: mix(a.x, b.x, 0.45), y: mix(a.y, b.y, 0.45) }; }
}
