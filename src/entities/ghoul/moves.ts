import { GHOUL_HAND, GHOUL_MOVES, GRAVITY, JUMP_SPEED, RAGDOLL_TIME, RAKE_PUSH, RAM_TOPPLE } from '../../config';
import { rnd } from '../../util/random';
import { clamp, mix, smooth01 } from '../../util/math';
import type { Character } from '../character';
import type { Vec } from '../character/skeleton';
import type { Player } from '../player';
import type { Place } from '../character/shock';
import type { Act, GhoulBody } from './body';
import { DROP_HOP, dropSpeed, dropTime } from './ambush';

// Los ataques del ghoul. Su arma es lo que pesa: tiene los brazos cortos, así que en todos echa el cuerpo entero. Cada uno se carga (el peso
// atrás, bien a la vista), sale (ya no puede echarse atrás) y lo deja vendido hasta que se rehace. Da lo que toca, con la fuerza que lleve.
//   rake = se alza con la garra detrás de la cabeza y se te viene encima. Un paso atrás y se queda doblado
//   back = desde ahí abajo, revés hacia arriba, si te ha dado y sigues cerca. Hay que apartarse
//   ram  = baja la cabeza y arranca, y si huyes te sigue. La saltas, la aguantas plantado, o la paras de un buen golpe
//   leap = se agazapa y se te tira encima; lo que pase luego lo dice el peso de cada uno (rider.ts). Desde un piso de arriba, igual (ambush.ts)

const SHOVE = 0.14;                             // s que dura ese empujón
const AIM = 0.28;                               // hasta que le queda eso para salir (s), la embestida te va apuntando
const CHASE = 2.3;                              // ...lo que te sigue si huyes (s),
const BEHIND = 60;                              // y lo que te da de más si te pilla de espaldas (px/s)
const THROUGH = 115;                            // la velocidad con la que se mete en tus golpes (px/s)
export type Move = 'rake' | 'back' | 'ram' | 'leap';
type Phase = 'wind' | 'go' | 'after';
/** Una mano en un arco alrededor del hombro: a = ángulo (0 = al frente, + = arriba), r = lo estirada (px) */
const arc = (a: number, r: number, wrist = 0.4) => ({ x: Math.cos(a) * r, y: -Math.sin(a) * r, w: 1, wrist });

/** Dónde te ha tocado */
interface Contact { place: Place; x: number; y: number }

export class Moves {
  kind: Move | null = null;
  phase: Phase = 'wind';
  dir = 1;
  t = 0;
  hand = 1;
  /** Ha dado; y al acabar, si ha sido al aire */
  hit = false;
  private len = 0;
  private led = false;                          // ya ha sacado el pie
  private push = 0;                             // la velocidad a la que lo lanza la pierna de atrás
  private close = 0;                            // cuerpo contra cuerpo (0..1): la garra va hacia delante, que hacia abajo no te encuentra
  private was: Vec[] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  /** Saltando: ya ha despegado */
  air = false;
  /** Se tira desde arriba: lo que baja hasta ti (px). 0 = estáis en el mismo suelo */
  high = 0;
  /** Lo que puede subir saltando sin darse con el techo (px) */
  lid = 40;

  constructor(private body: Player, private char: GhoulBody) {}

  /** Le has seguido pegando mientras cargaba, harto: se mete en tus golpes con más pie. Si te has apartado, no */
  through = false;

  start(kind: Move, dir: number) {
    this.kind = kind; this.through = false; this.dir = dir; this.hit = this.air = false; this.high = 0; this.go('wind');
    if (kind !== 'back') this.hand = Math.random() < 0.65 ? 1 : 0;
    this.len = GHOUL_MOVES[kind].wind * rnd(0.92, 1.15); this.led = false;
  }
  stop() { this.kind = null; }
  private go(p: Phase) { this.phase = p; this.t = 0; for (const i of [0, 1]) { const h = this.char.handAt(i); this.was[i] = { x: h.x, y: h.y }; } }
  /** Lanzado: un golpe lo frena, pero no lo para */
  get committed() { return this.phase === 'go'; }
  /** Lo que le falta para salir (1 = acaba de empezar a cargar, 0 = ya) */
  get load() { return this.phase === 'wind' ? smooth01(this.t / (this.len * 0.7)) : 0; }

  private drift(dt: number, v: number, ease: number) { this.body.vx += (v * this.dir - this.body.vx) * (1 - Math.exp(-dt / ease)); }

  /** Un fotograma. Devuelve 'done' al acabar, 'next' si encadena el revés, 'on' si se te ha echado encima */
  update(dt: number, player: Player, victim: Character): 'done' | 'next' | 'on' | null {
    const { body, char, dir: D, kind } = this, M = GHOUL_MOVES[kind!], gap = (player.x - body.x) * D;
    this.t += dt; this.close = smooth01((44 - gap) / 12);
    if (this.phase === 'wind') {
      // El peso se va a la pierna de atrás; el paso hacia ti sale al final
      const k = this.t / this.len;
      if (kind === 'ram') {
        // Te sigue con la cabeza mientras carga; y si te vas, en cuanto tiene el peso atrás sale a por ti
        if (gap < -8 && this.len - this.t > AIM) { this.dir = -D; this.len = Math.max(this.len, this.t + AIM * 1.6); return null; }
        if (player.vx * D > 35 && k > 0.62) this.len = Math.min(this.len, this.t);
      }
      this.drift(dt, kind === 'back' ? 14 : k < 0.6 && !this.high ? -M.back : 0, 0.09);
      if (kind === 'leap' || kind === 'ram') body.keys.add('KeyS');
      body.lean.vel -= D * M.tilt * (k < 0.55 ? 1 : 0) * dt;
      // Antes de echarse encima saca el pie
      if (!this.led && (kind === 'rake' || kind === 'back') && this.t > this.len - 0.13) { this.led = true; char.stepOut(body.view(), D, clamp(gap - 16, 14, 25), 0.22); }
      if (this.t < this.len) return null;
      this.go('go');
      if (this.high) { this.high = Math.max(8, player.y - body.y); body.spring = Math.sqrt(2 * GRAVITY * DROP_HOP) / JUMP_SPEED; this.len = dropTime(this.high); }
      else if (kind === 'leap') { const up = Math.min(clamp(gap * 0.26, 17, 28), this.lid); body.spring = Math.sqrt(2 * GRAVITY * up) / JUMP_SPEED; this.len = 2 * Math.sqrt(2 * up / GRAVITY) * 0.82; }
      else this.push = Math.max(clamp((gap - 20) * (kind === 'ram' ? 2 : 4), M.step[0], M.step[1]), this.through ? THROUGH : 0);
      return null;
    }
    if (this.phase === 'go' && kind !== 'leap' && this.t < SHOVE + dt) {
      // La pierna de atrás empuja: coge la velocidad en un momento, no de un fotograma a otro
      const k = Math.min(dt, SHOVE + dt - this.t) / SHOVE;
      body.vx = D * Math.max(body.vx * D, this.push * smooth01(this.t / SHOVE)); body.lean.hit(D * this.push * k, 0.25); body.lean.hit(D * 26 * k, 1);
    }
    if (this.phase === 'after') {
      if (this.t < 0.22 && !this.hit) this.drift(dt, 42 * (1 - this.t / 0.22), 0.05);        // (al aire, los pies van detrás del cuerpo)
      if (kind === 'rake' && this.t > 0.16 && this.hit && gap < 46 && !player.knocked) return 'next';
      return this.t > M.after * (this.hit ? 0.75 : 1.2) ? 'done' : null;
    }
    if (kind === 'leap') return this.flying(player, victim, gap);
    if (kind === 'ram') { this.charge(dt, player, gap); return null; }
    // La garra: da en lo que toque por donde pase
    if (!this.hit) {
      const on = this.touching(this.hand, player, victim);
      if (on) this.land(on, player, victim);
    }
    if (this.t > M.go) { if (!this.hit) body.lean.hit(D * M.over, 1); this.go('after'); }
    return null;
  }

  /** ¿Toca esa mano (o el antebrazo) tu cuerpo dibujado, en cualquier punto de lo que ha recorrido? */
  private touching(i: number, player: Player, victim: Character): Contact | null {
    if (player.knocked) return null;
    const H = this.char.handAt(i), W = this.was[i], E = this.char.elbowAt(i), head = victim.headAt, A = victim.chestAt, B = victim.anchor;
    let out: Contact | null = null;
    const l = Math.hypot(H.x - E.x, H.y - E.y) || 1, tip = { x: H.x + (H.x - E.x) / l * 6, y: H.y + (H.y - E.y) / l * 6 };      // (los dedos: H es la muñeca)
    for (const [x, y, r] of [[tip.x, tip.y, 4], [W.x, W.y, 4], [mix(W.x, H.x, 0.5), mix(W.y, H.y, 0.5), 4], [H.x, H.y, 5], [mix(E.x, H.x, 0.5), mix(E.y, H.y, 0.5), 3]]) {
      if (Math.hypot(head.x - x, head.y - y) < 8 + r) { out = { place: 'head', x, y }; break; }
      const vx = B.x - A.x, vy = B.y - A.y, k = clamp(((x - A.x) * vx + (y - A.y) * vy) / (vx * vx + vy * vy + 0.01), 0, 1);
      if (Math.hypot(A.x + vx * k - x, A.y + vy * k - y) < 7 + r) { out = { place: k < 0.6 ? 'chest' : 'belly', x, y }; break; }
      if (Math.abs(x - mix(B.x, player.x, 0.5)) < 5 + r && y > B.y && y < player.y - 4) out = { place: 'legs', x, y };      // (las piernas, si no da en nada mejor)
    }
    W.x = H.x; W.y = H.y;
    return out;
  }

  /** Pega lo que lleve la mano y el cuerpo que va detrás, a la altura a la que te da */
  private land(on: Contact, player: Player, victim: Character) {
    const { body, char, dir: D } = this, V = char.handV[this.hand], k = clamp((Math.hypot(V.x, V.y) * 0.5 + (body.vx - player.vx) * D) / GHOUL_HAND, 0.55, 1.4);
    const low = Math.max(player.crouch, player.want.down ? 0.5 : 0), high = clamp((player.y - on.y - 34) / 24, -0.6, 1.1);
    this.hit = true;
    player.stagger(D * RAKE_PUSH * k * (1 - 0.35 * low), high * (1 - 0.5 * low), 0.16 + 0.1 * k);
    // (el golpe va hacia donde iba la mano: de arriba abajo, o de abajo arriba)
    victim.struck(on.place, on.x, on.y, D, clamp(V.y / 260, -1, 1), 1.05 * k, 1.5);
    body.vx *= 0.55;
  }

  // ── Embestida ──
  private charge(dt: number, player: Player, gap: number) {
    const { body, char, dir: D } = this, was = Math.abs(body.vx), M = GHOUL_MOVES.ram;
    body.pace = mix(1.75, 2.1, smooth01((this.t - 0.3) / 0.9)); body.keys.add(D > 0 ? 'KeyD' : 'KeyA'); body.keys.add('ShiftLeft');
    if (this.t < 0.2) body.vx += D * 420 * dt;
    if (this.t > 0.3 && was < 14 && gap > 34) { char.smack(true, -D, 0, 1); body.stagger(-D * 110, 1, 0.7); this.go('after'); return; }      // se come la pared
    // (si huyes, sigue mientras te tenga delante y a su altura)
    const after = gap > 0 && player.vx * D > 20 && Math.abs(player.y - body.y) < 50 && this.t < CHASE;
    if (gap < -16 || this.t > M.go && !after) { body.lean.hit(D * M.over, 1); this.go('after'); }
  }
  /** Embistiendo, se acaba el sitio: frena, sin darse contra nada */
  halt() { this.go('after'); }
  /** Embistiendo, y aún sin darte */
  get ramming() { return this.kind === 'ram' && this.phase === 'go' && !this.hit; }
  /** Dos cuerpos que chocan: se reparten lo que llevan. Bajo y plantado te da en los brazos y las piernas aguantan; por la espalda, te lleva por delante */
  crash(player: Player, victim: Character) {
    const { body, char, dir: D } = this, v = Math.max(0, (body.vx - player.vx) * D) + (player.vx * D > 20 ? BEHIND : 0);
    const low = Math.max(player.crouch, player.want.down ? 0.7 : 0, player.want.x === -D ? 0.5 : 0);
    this.hit = true;
    player.stagger(D * v * (0.8 - 0.35 * low), 1.05 * (1 - 0.8 * low), 0.35); body.shove(-D * v * (0.35 + 0.6 * low), 0.3 + 0.6 * low);
    victim.struck(low > 0.4 ? 'chest' : 'belly', char.headAt.x, char.headAt.y, D, 0, clamp(v / 115, 0.45, 1.4), 0.7); char.smack(false, -D, 0, 0.5 + 0.6 * low); char.onStep?.(player.x, player.y, -D * v);
    if (v * (1 - low) > RAM_TOPPLE) { if (player.facing === D) player.fall(D, RAGDOLL_TIME); else player.topple(D); }      // (de espaldas, de bruces; de cara, hacia atrás)
    this.go('after');
  }

  // ── Salto ──
  private flying(player: Player, victim: Character, gap: number): 'on' | 'done' | null {
    const { body, char, dir: D } = this;
    if (!this.air) {
      body.keys.add('Space');
      if (!body.onGround || this.t > 0.18) { this.air = true; this.t = 0; if (this.high) body.pass(this.len); body.vx = D * (this.high ? dropSpeed(Math.max(gap, 0), this.high, player.vx * D) : clamp((Math.max(gap, 24) + player.vx * D * 0.15) / this.len, 110, 235)); }
      return null;
    }
    // Se te echa encima si te da en el tronco con el suyo. Más abajo solo te barre las piernas: tropiezas y él se come el suelo
    const C = char.chestAt, H = char.headAt, near = (q: Vec, r: number) => Math.min(Math.hypot(q.x - C.x, q.y - C.y), Math.hypot(q.x - H.x, q.y - H.y) + 2) < r;
    if (near(victim.chestAt, 17) || near(victim.headAt, 16) || (player.knocked ? near(victim.anchor, 17) : C.y < victim.anchor.y - 3 && near(victim.anchor, 15))) { this.hit = true; return 'on'; }
    if (!player.knocked && !this.hit && player.onGround && near({ x: player.x, y: player.y - 16 }, 13)) {
      this.hit = true;
      player.stagger(D * clamp((body.vx - player.vx) * D * 0.35, 20, 60), -0.5, 0.25); victim.struck('legs', player.x, player.y - 16, D, 0, 0.7, 0); body.vx *= 0.35;
    }
    return body.onGround && this.t > 0.1 || this.t > 1.2 ? 'done' : null;
  }

  /** El cuerpo en cada momento: que se lea de lejos lo que va a hacer */
  pose(time: number): Act {
    const { kind, phase, t, hand } = this, w = Math.sin, M = GHOUL_MOVES[kind!], k = clamp(t / this.len, 0, 1), two = (a: Act['arms'][number], b: Act['arms'][number]) => (hand ? [b, a] : [a, b]);      // (a = la que pega)
    if (kind === 'rake') {
      if (phase === 'wind') {
        // Se recoge abajo y se alza, con la garra por detrás de la cabeza
        const dip = smooth01(k / 0.35) * (1 - smooth01((k - 0.35) / 0.35)), up = smooth01((k - 0.12) / 0.6);
        return { hunch: mix(0.5, -0.3, up) + 0.2 * dip, over: true, hip: -7 * up, head: mix(-0.1, -0.3, up), jaw: 0.2 + 0.7 * up, neck: -2 * up, sink: 7 * dip + 2 * up, shake: 0.004, pace: 0.055, arms: two(arc(mix(-0.7, 1.95, up), 26, 0.5), arc(mix(-0.8, 0.35, up), 21, 0.7)) };
      }
      // (primero la cadera y la espalda; el brazo viene detrás, como un látigo)
      const d = phase === 'go' ? smooth01(t / 0.24) : 1, a = phase === 'go' ? smooth01((t - 0.09) / 0.22) : 1, e = phase === 'after' ? smooth01((t - M.after * 0.45) / (M.after * 0.55)) : 0;
      return { hunch: mix(mix(-0.3, 1.02, d), 0.55, e), over: e < 0.5, hip: mix(mix(-7, 6, d), 0, e), head: mix(-0.35, 0.05, d), jaw: mix(0.9, 0.4, e), neck: 3 * d * (1 - e), sink: mix(6 * d, 4, e), shake: 0, pace: phase === 'go' ? 0.018 : 0.075, arms: two(arc(mix(mix(1.95, mix(-1.15, -0.3, this.close * (1 - e)), a), -0.8, e), mix(mix(25, 30, a * this.close), 22, e), 0.3), arc(mix(mix(0.15, -2.1, a), -0.8, e), 19, 0.8)) };
    }
    if (kind === 'back') {
      if (phase === 'wind') { const c = smooth01(k / 0.6); return { hunch: mix(0.95, 0.72, c), hip: mix(4, -3, c), head: mix(0, -0.35, c), jaw: 0.4, sink: 7, neck: 0, shake: 0, pace: 0.06, arms: two(arc(mix(-1.15, -2.2, c), 22, 0.9), arc(-0.6, 18, 0.7)) }; }
      const d = phase === 'go' ? smooth01(t / 0.22) : 1, a = phase === 'go' ? smooth01((t - 0.08) / 0.22) : 1, e = phase === 'after' ? smooth01((t - M.after * 0.4) / (M.after * 0.6)) : 0;
      return { hunch: mix(mix(0.72, -0.12, d), 0.45, e), hip: mix(mix(-3, 4, d), 0, e), head: mix(-0.35, 0.1, d), jaw: 0.85 - 0.4 * e, sink: mix(7, 1, d) + 3 * e, neck: 0, shake: 0, pace: phase === 'go' ? 0.018 : 0.08, arms: two(arc(mix(mix(-2.2, 0.55, a), -0.7, e), mix(25, 20, e), 0.1), arc(mix(mix(-0.6, -1.9, a), -0.9, e), 20, 0.8)) };
    }
    if (kind === 'ram') {
      if (phase === 'wind') { const c = smooth01(k / 0.6), scrape = w(k * 13) * smooth01((k - 0.4) / 0.2); return { hunch: mix(0.5, 1.05, c), hip: -9 * c, head: -0.65 * c, jaw: 0.2 + 0.8 * c, sink: 8 * c + 1.5 * scrape, neck: -2 * c, shake: 0, pace: 0.07, arms: [arc(mix(-0.8, -2.4, c), 21, 0.9), arc(mix(-0.8, -2.1, c), 21, 0.9)] }; }
      const e = phase === 'after' ? smooth01((t - 0.25) / 0.4) : 0;
      return { hunch: mix(1.1, 0.5, e), hip: 2 * (1 - e), head: mix(-0.3, 0, e), jaw: 0.9 - 0.5 * e, sink: 5, neck: 4 * (1 - e), shake: 0, pace: phase === 'go' ? 0.05 : 0.08, arms: [arc(mix(-2.3 + 0.35 * w(time * 12), -0.8, e), 20, 0.8), arc(mix(-2 - 0.35 * w(time * 12), -0.7, e), 20, 0.8)] };
    }
    // Agazapado del todo, los brazos atrás; y en el aire, estirado hacia ti
    if (phase === 'wind') { const c = smooth01(k / 0.55); return { hunch: mix(0.5, 1, c), hip: -8 * c, head: -0.7 * c, jaw: 0.2 + 0.5 * c, sink: 9 * c, neck: -2 * c, shake: 0.004, pace: 0.065, arms: [arc(mix(-0.8, -2.3, c), 20, 0.8), arc(mix(-0.8, -1.9, c), 21, 0.8)] }; }
    return { hunch: 0.8, hip: 3, head: -0.45, jaw: 1, neck: 4, shake: 0, pace: 0.045, arms: [arc(0.45, 26, 0), arc(0.05, 26, 0)] };
  }
}
