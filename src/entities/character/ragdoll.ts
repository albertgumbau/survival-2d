import { MAX_FALL_SPEED, RAGDOLL_GRAVITY, RAGDOLL_BOUNCE, RAGDOLL_THUD, RAGDOLL_FRICTION, GU_DAMP } from '../../config';
import { clamp, wrap } from '../../util/math';
import { SHOULDER_BACK, type Flesh } from '../flesh';
import type { BodyState } from './bodyState';
import type { Ground } from './ground';
import type { Rig } from './rig';
import { COM_H, FOOT_H, HEAD_DY, HIP_DY, HIP_SIDE, L_LO_ARM, L_LO_LEG, L_UP_ARM, L_UP_LEG, SHOULDER_DY, SHOULDER_SIDE, TORSO_DY, seg, type Vec } from './skeleton';

const LIMB_TURN = 26, LIMB_TURN_UP = 11;     // lo más rápido que se ve girar un miembro (radianes/s): cayendo y levantándose
const SLEEP = 0.35;                          // muerto, lo que lleva sin moverse cuando se queda quieto del todo (s)
const HOOK = 16, HOOK_OUT = 40;             // ensartado en un canto: hasta dónde busca la salida (px) y lo deprisa que resbala hacia ella (px/s)
const GU_FAST = 210;                         // levantándose, lo más rápido que se mueve cualquier parte del cuerpo (px/s)

export interface Point extends Vec { px: number; py: number }
/** Algo que pesa encima del cuerpo y se mueve a la vez que él, a los mismos trozos (ghoul/rider.ts) */
/** Un punto guarda dónde estaba hace esto (s): su velocidad es siempre (x - px) / BEAT, a los fotogramas que vaya la pantalla. Así un golpe lanza lo mismo en todas */
export const BEAT = 1 / 60;
export interface Load { begin(dt: number): void; end(): void; sub(n: number, P: Point[], solid: (x: number, y: number) => boolean): void }
/** De un punto a otro: distancia y rigidez (1 = fija; 0 = solo no acercarse más) */
type Link = [a: number, b: number, d: number, rigid: number];

/** Consciente: codos y rodillas, y hacia qué lado doblan (mirando a la derecha) */
const HINGES: [number, number, number, number][] = [[3, 4, 5, -1], [6, 7, 8, -1], [9, 10, 11, 1], [12, 13, 14, 1]];
/** Del centro de la cabeza a la nuca (px): por ahí gira el cuello */
const NAPE = 7;

/** El cuerpo tumbado: los puntos del esqueleto unidos por huesos, solo con física */
export class Ragdoll {
  pts: Point[] = [];
  face = 1;
  /** s que lleva casi quieto */
  still = 0;
  /** Levantándose (getup.ts): va adonde le dicen, sin rebotes ni golpes */
  guided = false;
  /** Consciente: se mueve con sus músculos (under.ts), así que puede ganar velocidad */
  alive = false;
  /** Codos y rodillas doblan por donde deben. Tirado de verdad (nada más caer) van sueltos */
  jointed = false;
  /** Muerto: se posa donde cae, y una vez quieto no se mueve hasta que algo lo mueva */
  dead = false;
  private quiet = 0; private bed: Vec[] = [];
  /** Dónde estaban la cadera y el pecho la última vez que se movieron de verdad, y los s que llevan ahí */
  private rest: Vec[] = []; private restT = 0;
  /** Dormido, sigue apoyado en lo mismo */
  private get asleep() { return this.dead && this.quiet > SLEEP && this.bed.every((q) => this.ground.solid(q.x, q.y)); }
  /** Consciente: lo que gira el cuello (rad, + = la barbilla hacia el pecho). Solo se dibuja: no mueve el cuerpo */
  nod = 0;
  /** Lo que tiene encima */
  load: Load | null = null;
  /** Lo deprisa que puede moverse guiado (1 = levantándose) */
  pace = 1;
  /** Adónde tiende cada punto, y con cuánta fuerza */
  readonly soft = new Map<number, { x: number; y: number; k: number }>();
  private links: Link[] = [];
  private drawn: ({ up: number; lo: number } | undefined)[] = [];
  private thudT = [0, 0];                    // s que faltan para poder avisar otra vez de un golpe: tronco, extremidades

  /** Lo más fuerte que ha dado contra la roca en este fotograma, sin contar las piernas: dónde, hacia dónde y a cuánto (px/s); i = qué punto */
  readonly crash = { i: 0, x: 0, y: 0, dx: 0, dy: 0, v: 0 };

  constructor(private ground: Ground, private thud: (x: number, y: number, speed: number, half: number) => void) {}

  /** Cae desde la postura exacta que llevaba (pose), con lo que se apartaba de ella cada parte (flesh; apart = false: ya va en la pose) */
  start(p: BodyState, pose: Vec[] | null, flesh: Flesh, apart = true) {
    const k = p.knock!, f = p.facing, gx = p.x, gy = p.y;
    this.face = f;
    const pelY = gy - FOOT_H - L_UP_LEG - L_LO_LEG - HIP_DY;
    const chY = pelY + TORSO_DY, shY = chY + SHOULDER_DY + 3;
    const P: [number, number][] = [
      [0, pelY], [0, chY], [0, chY + HEAD_DY],
      [SHOULDER_SIDE * f, shY], [SHOULDER_SIDE * f + 2 * f, shY + L_UP_ARM], [SHOULDER_SIDE * f + 4 * f, shY + L_UP_ARM + L_LO_ARM],
      [-SHOULDER_SIDE * f, shY], [-SHOULDER_SIDE * f - 2 * f, shY + L_UP_ARM], [-SHOULDER_SIDE * f - 4 * f, shY + L_UP_ARM + L_LO_ARM],
      [HIP_SIDE * f, pelY + HIP_DY], [HIP_SIDE * f + 3 * f, pelY + HIP_DY + L_UP_LEG], [HIP_SIDE * f, gy - FOOT_H],
      [-HIP_SIDE * f, pelY + HIP_DY], [-HIP_SIDE * f + 3 * f, pelY + HIP_DY + L_UP_LEG], [-HIP_SIDE * f, gy - FOOT_H],
    ];
    // (los huesos conservan sus medidas de siempre)
    const len = P.map(([x, y]) => ({ x, y }));
    if (pose) for (let i = 0; i < 15; i++) { P[i][0] = pose[i].x + (apart ? flesh.off[i].x : 0) - gx; P[i][1] = pose[i].y + (apart ? flesh.off[i].y : 0); }
    // El golpe: los pies se paran en seco y lo de arriba sigue cayendo (cuanto más alto, más), así se desploma.
    // Un poco de giro hacia delante para que caiga de bruces o de espaldas según hacia dónde iba
    const dt = 1 / 60, h = gy - FOOT_H - pelY + 30;
    const dir = Math.sign(k.vx) || f;
    const tip = dir * (110 + Math.abs(k.vx) * 0.7);
    this.pts = P.map(([x, y], i) => {
      const up = Math.max(0, (gy - y) / h);                       // 0 en los pies, ~1 en la cabeza
      let vy = k.vy * 0.6 * up, vx = k.vx * 0.5 + tip * up * up * 2;
      if (i === 10 || i === 13) vx += dir * 120;                  // las rodillas ceden hacia delante: se dobla y se desploma
      if (i === 11 || i === 14) vx -= dir * 60;                   // y los pies resbalan hacia atrás
      if (k.hit) {
        // Golpe en el aire: el cuerpo sigue cayendo y lo de arriba se frena y sale despedido hacia el otro lado, así gira
        vy = k.vy * (0.95 - 0.5 * up);
        vx = -k.hit * (40 + Math.abs(k.vx) * 0.4) * (0.3 + 1.7 * up);
      }
      if (pose) { const o = flesh.velocity(i), w = p.spin ?? 0, cy = k.vy > 100 ? gy - COM_H : gy; vx += o.x + w * (cy - y); vy += o.y + w * x; }   // gira sobre su peso (o sobre los pies)
      return { x: gx + x, y, px: gx + x - vx * dt, py: y - vy * dt };
    });
    this.links = [];
    const link = (a: number, b: number, rig = 1) => {
      const d = Math.hypot(len[a].x - len[b].x, len[a].y - len[b].y);
      this.links.push([a, b, rig > 0 ? d : d * -rig, rig > 0 ? rig : 0]);
    };
    // Tronco rígido (con diagonales para que no se deforme)
    for (const [a, b] of [[0, 1], [1, 2], [1, 3], [1, 6], [3, 6], [0, 9], [0, 12], [9, 12], [0, 3], [0, 6], [1, 9], [1, 12], [2, 3], [2, 6], [3, 9], [6, 12]]) link(a, b);
    // Brazos y piernas: huesos de largo fijo
    for (const [a, b] of [[3, 4], [4, 5], [6, 7], [7, 8], [9, 10], [10, 11], [12, 13], [13, 14]]) link(a, b);
    // Que no se doblen del todo (la mano no llega al hombro, el pie no llega a la cadera)
    for (const [a, b] of [[3, 5], [6, 8]]) link(a, b, -0.55);
    for (const [a, b] of [[9, 11], [12, 14]]) link(a, b, -0.6);
    // Que la cabeza no se meta en el pecho
    link(2, 0, -0.95);
    // Pegado a una pared, los brazos y hombros caerían dentro de la roca: se arriman al cuerpo hasta quedar libres
    for (const q of this.pts) for (let n = 0; n < 14 && this.ground.solid(q.x, q.y); n++) {
      const d = Math.sign(gx - q.x);
      q.x += d; q.px += d;
    }
    this.drawn = []; this.floppy = false;
    this.alive = this.guided = this.jointed = this.dead = false; this.quiet = 0; this.load = null; this.pace = 1; this.still = this.nod = this.restT = 0; this.rest = []; this.soft.clear();
  }

  private floppy = false;
  /** El cuello deja de sujetar la cabeza: cuelga del pecho, sin llegar a meterse en él (hasta la próxima caída) */
  limp() {
    if (this.floppy) return;
    this.floppy = true;
    const far = (a: number, b: number) => Math.hypot(this.pts[a].x - this.pts[b].x, this.pts[a].y - this.pts[b].y);
    this.links = this.links.filter(([a, b]) => a !== 2 && b !== 2 || a === 1 || b === 1);
    this.links.push([2, 0, far(2, 0) * 0.72, 0], [2, 3, far(2, 3) * 0.6, 0], [2, 6, far(2, 6) * 0.6, 0]);
  }

  /** Un tirón a un punto (px/s) */
  kick(i: number, vx: number, vy: number) { const q = this.pts[i]; if (q) { this.quiet = 0; q.px -= vx / 60; q.py -= vy / 60; } }

  /** Lo apartan: coge esa velocidad si no la llevaba ya. Un empuje fijo por fotograma, contra el suelo o contra otro cuerpo, lo haría temblar */
  shove(i: number, vx: number, vy: number, most: number) {
    const q = this.pts[i];
    if (!q) return;
    const go = (v: number, to: number) => (to > 0 ? clamp(to - v, 0, most) : -clamp(v - to, 0, most)), x = go((q.x - q.px) * 60, vx), y = go((q.y - q.py) * 60, vy);
    if (Math.abs(x) + Math.abs(y) > 0.5) this.kick(i, x, y);
  }

  /** Vuelve a caer tal como está, con lo que llevaba y otro empujón (vx, vy) que coge sobre todo lo de arriba */
  drop(vx: number, vy: number) {
    const low = Math.max(...this.pts.map((q) => q.y)), h = Math.max(12, low - Math.min(...this.pts.map((q) => q.y)));
    this.guided = false; this.pace = 1; this.still = 0; this.soft.clear();
    this.pts.forEach((_, i) => { const up = (low - this.pts[i].y) / h; this.kick(i, vx * (0.3 + 1.1 * up), vy * up); });
  }

  /** Mira hacia ese lado. Los miembros se quedan donde están (menos un brazo que quedaría a la espalda, que se refleja con el cuerpo) */
  turn(dir: number) {
    if (dir !== this.face) this.drawn = this.drawn.map((d, i) => d && (i < 2 && d.up > SHOULDER_BACK ? d : { up: -d.up, lo: -d.lo }));
    this.face = dir;
  }

  private rock = (x: number, y: number) => this.ground.solid(x, y);
  /** Velocidad media del cuerpo (px por fotograma) */
  private speed(): Vec {
    let x = 0, y = 0;
    for (const q of this.pts) { x += q.x - q.px; y += q.y - q.py; }
    return { x: x / this.pts.length, y: y / this.pts.length };
  }

  step(dt: number) {
    const { pts, guided } = this, beat = dt / BEAT;
    if (this.asleep) { for (const q of pts) { q.px = q.x; q.py = q.y; } this.crash.v = 0; this.still += dt; return; }
    // (dentro de aquí, en px por fotograma)
    if (beat !== 1) for (const q of pts) { q.px = q.x - (q.x - q.px) * beat; q.py = q.y - (q.y - q.py) * beat; }
    if (!this.alive) this.nod *= Math.exp(-dt / 0.12);
    const was = guided ? pts.map((q) => ({ x: q.x, y: q.y })) : null;
    let maxV = 0;
    const thud = [0, 0], at = [pts[0], pts[0]];   // el golpe más fuerte contra el suelo en este fotograma: tronco, extremidades
    const g = RAGDOLL_GRAVITY * dt * dt, keep = guided ? GU_DAMP : (this.alive ? 0.985 : this.dead ? this.settle() : 0.995) ** beat;   // levantándose: esfuerzo controlado, sin rebotes
    for (const q of pts) {
      let vx = (q.x - q.px) * keep, vy = (q.y - q.py) * keep + g;
      const v = Math.hypot(vx, vy), top = MAX_FALL_SPEED * dt;     // con tope, o en una caída larga atravesaría la roca
      if (v > top) { vx *= top / v; vy *= top / v; }
      q.px = q.x - vx; q.py = q.y - vy;
      maxV = Math.max(maxV, Math.hypot(vx, vy));
    }
    const v0 = this.speed(), { crash } = this;
    crash.v = 0;
    // A trozos de 1.5 px como mucho, para no atravesar la roca
    const sub = Math.min(10, Math.max(this.load ? 6 : 1, Math.ceil(maxV / 1.5)));
    this.load?.begin(dt);
    for (let k = 0; k < sub; k++) {
      for (let i = 0; i < pts.length; i++) {
        const q = pts[i], fx = q.x - q.px, fy = q.y - q.py, vy = this.move(q, sub), part = i < 4 || i % 3 === 0 ? 0 : 1;   // (pelvis, pecho, cabeza, hombros y caderas; o lo demás)
        if (vy > thud[part]) { thud[part] = vy; at[part] = pts[i]; }
        // (lo que ha perdido de golpe es lo fuerte que ha dado)
        const lost = i < 9 && !guided ? Math.hypot(fx - q.x + q.px, fy - q.y + q.py) / (1 + RAGDOLL_BOUNCE) / dt : 0;
        if (lost > crash.v) { crash.v = lost; crash.i = i; crash.x = q.x; crash.y = q.y; crash.dx = fx; crash.dy = fy; }
      }
      this.solve();
      this.load?.sub(sub, pts, this.rock);
      if (!guided) this.holdShoulders(sub);
      if (this.alive || this.jointed) this.hinge(sub);
    }
    if (!guided && !this.alive && !this.load) { this.unhook(dt); this.calm(v0); }
    if (was) this.slow(was, dt);
    for (let k = 0; k < 2; k++) {
      this.thudT[k] -= dt;
      const v = thud[k] / dt;
      if (guided || v < RAGDOLL_THUD || this.thudT[k] > 0) continue;
      this.thudT[k] = 0.2;
      if (k) { this.thud(at[k].x, at[k].y, v, 0); continue; }
      let x0 = Infinity, x1 = -Infinity;
      for (const q of pts) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); }
      this.thud((x0 + x1) / 2, at[k].y, v, (x1 - x0) / 2);
    }
    const pace = (q: Point) => Math.hypot(q.x - q.px, q.y - q.py);
    // Quieto es ir despacio o no salir del sitio (mal apoyado, los huesos tiran sin parar y nunca va despacio)
    if (this.rest.length && this.rest.every((r, i) => Math.hypot(pts[i].x - r.x, pts[i].y - r.y) < 3)) this.restT += dt;
    else { this.rest = [0, 1].map((i) => ({ x: pts[i].x, y: pts[i].y })); this.restT = 0; }
    this.still = Math.max(pace(pts[0]), pace(pts[1])) / dt < 45 || this.restT > 0.6 ? this.still + dt : 0;
    this.load?.end();
    if (this.dead) this.doze(dt);
    if (beat !== 1) for (const q of pts) { q.px = q.x - (q.x - q.px) / beat; q.py = q.y - (q.y - q.py) / beat; }
  }

  /** Un muerto no rebota ni se balancea: cuanto más despacio va y más apoyado está, antes se para. Cayendo o rodando deprisa, como cualquiera */
  private settle() {
    let v = 0, on = 0;
    for (const q of this.pts) { v += Math.hypot(q.x - q.px, q.y - q.py) * 60 / 15; if (this.ground.solid(q.x, q.y + 2)) on++; }
    return 0.995 - 0.2 * clamp(on / 4, 0, 1) * (1 - clamp((v - 15) / 60, 0, 1));
  }
  /** Se queda quieto cuando de verdad ya no va a ningún sitio, se apoye como se apoye */
  private doze(dt: number) {
    const { spot } = this, far = this.pts.some((q, i) => !spot[i] || Math.hypot(q.x - spot[i].x, q.y - spot[i].y) > 1.2);
    if (far) { this.spot = this.pts.map(({ x, y }) => ({ x, y })); this.quiet = 0; return; }
    if ((this.quiet += dt) <= SLEEP) return;
    this.bed = this.pts.filter((q) => this.ground.solid(q.x, q.y + 2)).map((q) => ({ x: q.x, y: q.y + 2 }));
    if (!this.bed.length) this.quiet = 0;                       // (en el aire no se duerme nadie)
  }
  private spot: Vec[] = [];

  /** Avanza un punto una parte de su camino y lo saca de la roca. Devuelve a qué velocidad ha dado contra el suelo (0 = no ha dado) */
  private move(q: Point, sub: number) {
    const { ground } = this;
    const mx = (q.x - q.px) / sub, my = (q.y - q.py) / sub;
    const ox = q.x, oy = q.y;
    q.x += mx; q.y += my; q.px += mx; q.py += my;
    if (!ground.solid(q.x, q.y)) return 0;
    // Choca: se queda donde estaba en el eje que choca, con rebote y rozamiento en el otro
    const vx = q.x - q.px, vy = q.y - q.py;
    const hitX = ground.solid(q.x, oy), hitY = ground.solid(ox, q.y);
    let nx = q.x, ny = q.y;
    let nvx = vx, nvy = vy;
    if (hitY || !hitX) { ny = oy; nvy = -vy * RAGDOLL_BOUNCE; nvx = vx * (1 - RAGDOLL_FRICTION); }
    if (hitX) { nx = ox; nvx = -vx * RAGDOLL_BOUNCE; if (!hitY) nvy = vy * (1 - RAGDOLL_FRICTION); }
    if (ground.solid(nx, ny)) { nx = ox; ny = oy; }
    // Si aun así está dentro (los huesos lo han metido), sale por donde menos roca haya. (Siempre hacia arriba, un pie
    // enganchado en un saliente fino lanzaba el cuerpo entero como un muelle)
    if (ground.solid(nx, ny)) for (let n = 1; n <= 6; n++) {
      const side = !ground.solid(nx, ny - n) ? [0, -1] : this.guided ? null : !ground.solid(nx - n, ny) ? [-1, 0] : !ground.solid(nx + n, ny) ? [1, 0] : !ground.solid(nx, ny + n) ? [0, 1] : null;
      if (side) { nx += side[0] * n; ny += side[1] * n; break; }
    }
    q.x = nx; q.y = ny; q.px = nx - nvx; q.py = ny - nvy;
    return hitY ? vy : 0;
  }

  /** Los huesos vuelven a su largo, y a la vez cada punto va hacia su objetivo (si se hiciera después, se pelearían y daría tirones) */
  private solve() {
    const { pts } = this;
    for (let it = 0; it < 4; it++) {
      for (const [a, b, d, rigid] of this.links) {
        const A = pts[a], B = pts[b];
        const dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy) || 1e-4;
        if (rigid === 0 && l >= d) continue;                        // límite: solo empuja si se acercan demasiado
        const e = ((l - d) / l) * 0.5;
        A.x += dx * e; A.y += dy * e; B.x -= dx * e; B.y -= dy * e;
      }
      for (const [i, t] of this.soft) { const q = pts[i]; q.x += (t.x - q.x) * t.k; q.y += (t.y - q.y) * t.k; }
    }
  }

  /** Un codo o una rodilla que ha quedado doblado al revés pasa al otro lado, sin saltos: por la recta, estirándose */
  private hinge(sub: number) {
    const { pts, face } = this;
    for (const [a, b, c, way] of HINGES) {
      const A = pts[a], B = pts[b], C = pts[c], lx = C.x - A.x, ly = C.y - A.y, l = Math.hypot(lx, ly) || 1, s = way * face;
      const off = ((B.x - A.x) * ly - (B.y - A.y) * lx) / l * s;          // lo que sobresale hacia su lado (px)
      if (off >= 1) continue;
      const k = Math.min(1 - off, 2.4 / sub) * s / l, x = B.x + ly * k, y = B.y - lx * k;
      if (this.ground.solid(x, y)) {                                      // (el suelo no la deja: se aparta el otro extremo)
        if (!this.ground.solid(C.x - ly * k, C.y + lx * k)) { C.x -= ly * k; C.px -= ly * k; C.y += lx * k; C.py += lx * k; }
        continue;
      }
      B.px += x - B.x; B.py += y - B.y; B.x = x; B.y = y;
    }
  }

  /**
   * El tronco solo choca por las puntas de sus huesos: el canto de un piso puede quedar entre dos y dejarlo ensartado.
   * Entonces resbala hacia el lado por el que antes se sale, sin ganar velocidad
   */
  private unhook(dt: number) {
    const { pts, ground } = this;
    for (const [a, b] of [[0, 1], [1, 2]]) {
      const A = pts[a], B = pts[b], dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy) || 1, mx = A.x + dx / 2, my = A.y + dy / 2;
      if (!ground.solid(mx, my)) continue;
      const nx = -dy / l, ny = dx / l;
      let side = 0;
      for (let n = 1; n <= HOOK && !side; n++) side = !ground.solid(mx + nx * n, my + ny * n) ? 1 : !ground.solid(mx - nx * n, my - ny * n) ? -1 : 0;
      if (side && !ground.solid(mx + nx * side * -2, my + ny * side * -2)) continue;      // (apenas lo roza: es un bulto del suelo)
      const go = side * HOOK_OUT * dt;
      if (go) for (const q of pts) {
        const x = q.x + nx * go, y = q.y + ny * go;
        if (ground.solid(x, y)) continue;
        q.x = x; q.y = y; q.px += nx * go; q.py += ny * go;
      }
    }
  }

  /** Los hombros no giran hacia atrás más de lo que da un hombro: el brazo vuelve por donde le pilla más cerca */
  private holdShoulders(sub: number) {
    const { pts, face: f } = this;
    for (const s of [3, 6]) {
      const S = pts[s], E = pts[s + 1], H = pts[s + 2];
      const down = Math.atan2(pts[0].y - pts[1].y, pts[0].x - pts[1].x), arm = Math.atan2(E.y - S.y, E.x - S.x);
      const rel = wrap(down - arm) * f;
      if (rel >= -SHOULDER_BACK) continue;
      const goal = rel > -(SHOULDER_BACK + Math.PI) / 2 ? -SHOULDER_BACK : -Math.PI;
      const most = 0.16 / sub, turn = -clamp(goal - rel, -most, most) * f, c = Math.cos(turn), n = Math.sin(turn);
      for (const q of [E, H]) {
        const dx = q.x - S.x, dy = q.y - S.y, x = S.x + dx * c - dy * n, y = S.y + dx * n + dy * c;
        if (this.ground.solid(x, y)) continue;
        q.px += (x - q.x) * 0.8; q.py += (y - q.y) * 0.8; q.x = x; q.y = y;
      }
    }
  }

  /**
   * Cayendo, el cuerpo entero no gana velocidad de la nada: ni más de la que traía (v0), ni hacia arriba más que su rebote (o lo que
   * da subir una cuesta rodando). Se le quita a todo por igual, así la postura no cambia
   */
  private calm(v0: Vec) {
    const v = this.speed(), most = Math.hypot(v0.x, v0.y), now = Math.hypot(v.x, v.y);
    const k = now > most ? most / now : 1, up = Math.min(v0.y, 0) - RAGDOLL_BOUNCE * Math.max(v0.y, 0) - Math.abs(v0.x) * 0.5;
    const fx = v.x - v.x * k, fy = v.y - Math.max(v.y * k, up);
    if (fx || fy) for (const q of this.pts) { q.px += fx; q.py += fy; }
  }

  /** Levantándose nada pega tirones: si algo estaba atascado y se suelta, vuelve a su sitio poco a poco */
  private slow(was: Vec[], dt: number) {
    for (let i = 0; i < was.length; i++) {
      const q = this.pts[i], dx = q.x - was[i].x, dy = q.y - was[i].y, d = Math.hypot(dx, dy), top = GU_FAST * this.pace * dt;
      if (d <= top) continue;
      const x = was[i].x + dx / d * top, y = was[i].y + dy / d * top;
      if (this.ground.solid(x, y)) continue;
      q.px += x - q.x; q.py += y - q.y; q.x = x; q.y = y;
    }
  }

  /**
   * Un miembro tal como se dibuja (0, 1 = brazos; 2, 3 = piernas): sigue a la física, pero girando a una
   * velocidad creíble, y los brazos sin pasar nunca por detrás del hombro (ángulos respecto al torso, + = delante).
   */
  private limb(i: number, A: Vec, B: Vec, C: Vec, torso: number, dt: number): [Vec, Vec] {
    const arm = i < 2, f = this.face, down = torso + Math.PI;
    const dir = (p: Vec, q: Vec) => Math.atan2(q.x - p.x, p.y - q.y);
    let up = wrap(down - dir(A, B)) * f, lo = wrap(down - dir(B, C)) * f;
    if (arm && up < -SHOULDER_BACK) up = up > -(SHOULDER_BACK + Math.PI) / 2 ? -SHOULDER_BACK : Math.PI;
    const old = this.drawn[i], most = (this.guided ? LIMB_TURN_UP * this.pace : LIMB_TURN) * dt;
    if (old) {
      up = old.up + clamp(arm ? up - old.up : wrap(up - old.up), -most, most);
      lo = old.lo + clamp(wrap(lo - old.lo), -most * 1.3, most * 1.3);
    }
    this.drawn[i] = { up: arm ? up : wrap(up), lo: wrap(lo) };
    const end = (p: Vec, a: number, len: number) => ({ x: p.x + Math.sin(down - a * f) * len, y: p.y - Math.cos(down - a * f) * len });
    const M = end(A, up, Math.hypot(B.x - A.x, B.y - A.y));
    return [M, end(M, lo, Math.hypot(C.x - B.x, C.y - B.y))];
  }

  /** Coloca las piezas según los puntos. Devuelve el giro del torso */
  pose(rig: Rig, dt: number) {
    const P = this.pts, f = this.face;
    const ang = (a: Vec, b: Vec) => Math.atan2(b.x - a.x, -(b.y - a.y));   // 0 = hacia arriba
    const torso = ang(P[0], P[1]);
    const cs = Math.cos(torso), sn = Math.sin(torso);
    rig.lowerBody.position.set(P[0].x, P[0].y); rig.lowerBody.rotation = torso; rig.lowerBody.scale.x = f;
    rig.upperBody.position.set(P[1].x, P[1].y); rig.upperBody.rotation = torso; rig.upperBody.scale.x = f;
    const neck = ang(P[1], P[2]), nod = neck + this.nod * f;
    rig.head.position.set(P[2].x + (Math.sin(nod) - Math.sin(neck)) * NAPE, P[2].y - (Math.cos(nod) - Math.cos(neck)) * NAPE); rig.head.rotation = nod; rig.head.scale.x = f;
    for (let i = 0; i < 2; i++) {
      const s = 3 + i * 3, h = 9 + i * 3, side = i === 0 ? 1 : -1, leg = rig.legs[i];
      // el sprite del hombro va 3 px por encima del arranque del brazo (a lo largo del tronco)
      rig.shoulders[i].position.set(P[s].x + sn * 3, P[s].y - cs * 3);
      rig.shoulders[i].rotation = torso; rig.shoulders[i].scale.x = side * f;
      const [E, H] = this.limb(i, P[s], P[s + 1], P[s + 2], torso, dt);
      const [K, F] = this.limb(i + 2, P[h], P[h + 1], P[h + 2], torso, dt);
      seg(rig.armUp[i], P[s].x, P[s].y, E.x, E.y);
      seg(rig.armLo[i], E.x, E.y, H.x, H.y);
      seg(leg.up, P[h].x, P[h].y, K.x, K.y);
      seg(leg.lo, K.x, K.y, F.x, F.y);
      leg.foot.position.set(F.x, F.y - 1);
      leg.foot.scale.x = f;
      leg.foot.rotation = Math.atan2(F.y - K.y, F.x - K.x) - Math.PI / 2;
    }
    return torso;
  }
}
