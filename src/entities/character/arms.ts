import { Spring } from '../../core/spring';
import {
  ARM_ELBOW, ARM_SWING, JUMP_STYLE, POSE_HALFLIFE, PUNCH_AGAIN, PUNCH_AIM_LIMIT, PUNCH_BUFFER, PUNCH_COMBO, PUNCH_SNAP, RUN_ARM_SWING, RUN_ELBOW_BACK, RUN_ELBOW_FWD,
} from '../../config';
import { clamp, mix, smooth01, wrap } from '../../util/math';
import { SHOULDER_BACK, SHOULDER_FRONT } from '../flesh';
import { frac, type Gait } from './gait';
import type { Ground } from './ground';
import type { Rig } from './rig';
import { Eat } from './eat';
import { Toss } from './toss';
import { L_LO_ARM, L_UP_ARM, SHOULDER_DY, SHOULDER_SIDE, TORSO_DY, ik, type Frame, type Vec } from './skeleton';

// Los brazos: cuelgan del hombro y se balancean al contrario que las piernas, se apartan de la roca y pegan puñetazos.
// Los ángulos van en el espacio de "hacia donde mira": 0 = colgando, positivo = hacia delante.

/** Contra un cuerpo: lo menos que sale el puño del hombro, y lo que se hunde en él (px) */
const NEAR = 9, SINK = 2;

/** Lo que los puñetazos preguntan y cuentan fuera */
export interface PunchHooks {
  /** A dónde mira (punto del mundo, el ratón) o null */
  lookAt: Vec | null;
  /** El golpe sale (el cuerpo se lanza hacia delante): dir = hacia dónde */
  onPunch: ((dir: number, blow: number) => void) | null;
  /** Suelta uno desde el suelo o levantándose */
  onScrap?: (() => void) | null;
  /** El puño ha chocado (con el terreno, `rock`, o con lo que devuelva punchProbe): punto y dirección del golpe */
  onPunchHit: ((x: number, y: number, dx: number, dy: number, rock: boolean, blow?: number) => void) | null;
  /** ¿Hay algo golpeable (una criatura) en este punto? Si lo hay, lo golpea y devuelve true */
  punchProbe: ((x: number, y: number, dx: number, dy: number, power?: number) => boolean) | null;
  /** ¿Hay un cuerpo dibujado en ese punto? Es contra lo que choca el puño (no golpea nada) */
  bodyAt?: ((x: number, y: number) => boolean) | null;
  /** Tumbado: el pecho de quien tiene encima */
  guard?: Vec | null;
  /** ...su cabeza, y si va a pegarle */
  foe?: { head: Vec; blow: boolean } | null;
}

/** De dónde cuelgan: la pelvis, el giro del tronco (th) y lo que se adelanta (lean) */
export interface Trunk { x: number; y: number; th: number; lean: number; load: number; at(dx: number, dy: number): Vec }

interface Pair { up: number; lo: number }

export class Arms {
  /** Cuánto manda el puñetazo sobre los brazos, y sus fases: carga (el peso va atrás) y golpe (todo el cuerpo hacia delante) */
  weight = 0; charge = 0; drive = 0;
  // Puñetazo: tiempo desde que empezó (Infinity = nada), hacia qué lado (0 = al frente) y el brazo que golpea (se van turnando)
  tempo = 1;
  /** Sin aliento: el golpe que se empiece ahora no sale, se queda en un intento */
  weary = false;
  private limp = false;
  private punchT = Infinity;
  private side = 0;
  private puncher = 1;
  /** Cuál de los tres es (PUNCH_COMBO) */
  blow = 0;
  private queued: number | null = null;                        // un clic que ha llegado antes de tiempo: sale en cuanto pueda
  private fired = false;
  private hit = false;
  private sunk = Infinity;                                   // ha dado en un cuerpo: hasta dónde llega el puño, empujándolo
  private fresh = false;                                       // recién lanzado
  /** El brazo del golpe va con un muelle que rebota (inercia): ángulos y velocidades */
  private fist = { up: 0, upV: 0, lo: 0, loV: 0, init: false };
  private swing = [{ up: new Spring(), lo: new Spring() }, { up: new Spring(), lo: new Spring() }];
  private avoid = [new Spring(), new Spring()];                // giro extra para no atravesar el suelo
  private was: Pair[] = [{ up: 0, lo: 0 }, { up: 0, lo: 0 }];  // cómo se dibujaron (respecto a donde mira) y lo que falta al encadenar
  private gap: Pair[] = [{ up: 0, lo: 0 }, { up: 0, lo: 0 }];

  /** Lanzar lo que lleva en la mano: va por delante de los puñetazos */
  readonly toss = new Toss();
  /** Comerse lo que lleva en la mano */
  readonly eat = new Eat();

  constructor(private ground: Ground, private hooks: PunchHooks) {}

  get punching() { return this.punchT < PUNCH_COMBO[this.blow].time; }
  get ready() { return this.punchT >= PUNCH_COMBO[this.blow].chain; }
  get waiting() { return this.queued !== null; }
  /** El brazo que está pegando, o -1 */
  get active() { return this.toss.on ? 1 : this.punching ? this.puncher : -1; }

  punch(side: number) {
    if (this.numb > 0 || this.toss.on || this.eat.on) return;
    const { chain, time } = PUNCH_COMBO[this.blow];
    if (this.punchT < chain) { if (chain - this.punchT < PUNCH_BUFFER) this.queued = side; return; }      // (machacar no adelanta nada)
    this.blow = this.punchT < time + PUNCH_AGAIN ? (this.blow + 1) % 3 : 0;
    if (this.cut) { this.blow = 0; this.cut = false; }
    this.limp = this.weary; if (this.limp) this.blow = 0;
    this.punchT = 0; this.queued = null;
    this.side = side;
    this.puncher = 1 - this.puncher;
    this.fired = this.hit = this.fist.init = false;
    this.fresh = true; this.sunk = Infinity;
  }

  /** Le han dado: el golpe que estaba cargando se queda en nada, y la serie se corta un momento */
  jar(s: number) {
    this.toss.quit(); this.eat.quit();
    this.numb = Math.max(this.numb, s); this.queued = null; this.cut = true;
    if (this.punching && this.punchT < PUNCH_COMBO[this.blow].wind) this.fired = true;
  }
  private numb = 0; private cut = false;

  /** Deja el puñetazo a medias */
  stop() { this.toss.stop(); this.eat.stop(); this.punchT = Infinity; this.queued = null; this.blow = 0; this.weight = this.charge = this.drive = 0; }

  settle() { for (const s of this.avoid) s.set(0); }

  /** Avanza el puñetazo. Devuelve hacia dónde mira de cintura para arriba: puede pegar hacia atrás mientras las piernas siguen a lo suyo */
  advance(dt: number, face: number) {
    this.numb -= dt;
    this.toss.advance(dt, this.numb <= 0 && (!this.punching || this.ready), face);
    if (this.toss.on) { this.punchT = Infinity; this.queued = null; this.eat.stop(); }
    this.eat.advance(dt);
    this.punchT += dt * this.tempo * (this.limp ? 0.75 : 1);
    if (this.queued !== null && this.punchT >= PUNCH_COMBO[this.blow].chain) this.punch(this.queued);
    // Carga (el peso va atrás) → golpe (todo el cuerpo hacia delante) → vuelta
    const { wind: W, hold, time } = PUNCH_COMBO[this.blow], t = this.punchT, on = t < time, top = this.toss.on ? this.toss.side : on && this.side !== 0 ? this.side : face;
    this.weight = !on ? 0 : t < 0.048 ? smooth01(t / 0.048) : t < hold + 0.03 ? 1 : 1 - smooth01((t - hold - 0.03) / (time - hold - 0.03));
    this.charge = !on ? 0 : t < W ? smooth01(t / W) : 1 - smooth01((t - W) / 0.048);
    this.drive = !on || t < W ? 0 : t < hold ? smooth01((t - W) / 0.036) : 1 - smooth01((t - hold) / (time - hold));
    if (this.limp) { this.charge *= 0.4; this.drive *= 0.5; }
    else if (t >= W && !this.fired && on) { this.fired = true; this.hooks.onPunch?.(top, this.blow); }
    return top;
  }

  update(f: Frame, body: Trunk, gait: Gait, rig: Rig) {
    const { top } = f, { th } = body;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;                           // hombro lejano adelantado y cercano atrasado (igual que las caderas)
      const sdx = body.lean * 0.5 + side * SHOULDER_SIDE * top, sdy = TORSO_DY + SHOULDER_DY - 2 * f.heave;      // (al coger aire, los hombros suben)
      const S = body.at(sdx, sdy), A = body.at(sdx, sdy + 3), shoulder = rig.shoulders[i], a = this.swing[i];
      shoulder.position.set(S.x, S.y);
      shoulder.scale.x = side * top;
      shoulder.rotation = th;

      this.hang(i, f, body, gait);
      // (los brazos giran con el torso)
      const u0 = a.up.value * top - th, l0 = a.lo.value * top - th, off = this.clear(i, f, A, u0, l0);
      let up = u0 + off, lo = l0 + off;
      if (i === 1 && f.prop > 0.01) {
        // Parado y sin aliento: una mano se apoya en su rodilla; la otra cuelga
        const K = rig.legs[1].lo.position, k = ik(A.x, A.y, K.x + top, K.y - 2, L_UP_ARM, L_LO_ARM, top);
        up += wrap(Math.atan2(k.kx - A.x, k.ky - A.y) - up) * f.prop; lo += wrap(Math.atan2(k.ex - k.kx, k.ey - k.ky) - lo) * f.prop;
      }
      if (this.weight > 0.001) {
        if (i === this.puncher) {
          this.strike(f, body, A, up, lo);
          lo = up + wrap(lo - up); up += (this.fist.up - up) * this.weight; lo += (this.fist.lo - lo) * this.weight;
        } else {
          // Al golpear, el otro brazo atrás y doblado, para compensar el giro del cuerpo
          const back = -top * 0.7, w = (this.drive * 0.8 + this.charge * 0.2) * this.weight;
          up += wrap(back - up) * w;
          lo += wrap(back + top * 1.6 - lo) * w;
        }
      }
      if (this.toss.on) { const roll = f.p.pitch * f.airW; [up, lo] = i === 1 ? this.toss.arm(f.dt, this.ground, A, up, lo, top, roll) : this.toss.other(up, lo, top, roll);
        this.was[i].up = wrap(up * top); this.was[i].lo = Math.max((lo - up) * top, 0); this.fresh = false;      // (lanzando, el antebrazo también se dobla hacia atrás)
      } else [up, lo] = this.chain(i, up, lo, top);
      if (i === 1 && this.eat.on) [up, lo] = this.eat.arm(A, rig.head.position, rig.head.rotation, up, lo, top);
      rig.armUp[i].position.set(A.x, A.y);
      rig.armUp[i].rotation = -up;
      rig.armLo[i].position.set(A.x + Math.sin(up) * L_UP_ARM, A.y + Math.cos(up) * L_UP_ARM);
      rig.armLo[i].rotation = -lo;
    }
  }

  /** La pose sin puñetazo: el balanceo en el suelo y en el aire */
  private hang(i: number, f: Frame, body: Trunk, gait: Gait) {
    const { p, top, face, crouch, speed, airW, absorb } = f, { load } = body, { runW } = gait;
    // En el suelo siguen al pie contrario; en el aire van atrás al subir y delante al caer
    const opposite = gait.legs[1 - i];                       // cada brazo va con la pierna del otro lado
    const fwd = clamp(((opposite.x - body.x) * top) / 14, -1, 1);
    const walkUp = fwd * ARM_SWING + crouch * 0.25;
    const walkLo = walkUp + ARM_ELBOW + Math.max(0, fwd) * 0.45 + crouch * 0.2;
    // Al correr los brazos siguen el ciclo de la pierna contraria: delante el codo va doblado y la mano alta,
    // detrás el brazo se estira hacia atrás
    const fwdRun = face * top * Math.cos(2 * Math.PI * (frac(gait.phase + 0.5 * (1 - i)) + 0.08));
    const runUp = fwdRun * RUN_ARM_SWING * (fwdRun > 0 ? 1.1 : 0.85);
    const runLo = runUp + mix(RUN_ELBOW_BACK, RUN_ELBOW_FWD, (fwdRun + 1) / 2);
    const groundUp = mix(walkUp, runUp, runW);
    const groundLo = mix(walkLo, runLo, runW);
    // En el aire, sueltos y cada uno a lo suyo: el contrario a la pierna adelantada va algo delante y el otro algo
    // detrás. Los dos a la vez parecían un abrazo al caer y una brazada al saltar
    const airT = clamp(p.vy / 220 + 0.5, 0, 1), ahead = 1 - i === gait.airFront;
    let airUp = ahead ? mix(0.2, 0.3, airT) : mix(-0.3, -0.12, airT);
    let airLo = airUp + ARM_ELBOW + (ahead ? 0.25 : 0.1);
    if (!p.jet) {
      // Con carrerilla, los brazos acompañan a las piernas: sube el contrario a la rodilla de delante
      const go = clamp(speed / 90, 0, 1) * (1 - airT) * JUMP_STYLE;
      airUp += (ahead ? 0.45 : -0.2) * go; airLo += (ahead ? 0.9 : -0.1) * go;
    }
    if (p.fight && p.fight > 0.01) {
      // Peleando: como en la cuerda floja, un brazo a cada lado, y los dos giran al revés de lo que quiere girar el cuerpo
      const open = p.fight * clamp(0.45 + Math.abs(p.steer ?? 0) * 0.8, 0, 1), swing = (p.steer ?? 0) * top * 0.45;
      const up = clamp((ahead ? 1.1 : -0.75) + swing, -0.85, 1.3);
      airUp = mix(airUp, up, open); airLo = mix(airLo, up + (ahead ? 0.3 : 0.2), open);
    }
    if (crouch > 0) { airUp = mix(airUp, i === 0 ? -0.8 : 0.1, crouch); airLo = mix(airLo, i === 0 ? 1.5 : 1.6, crouch); }   // encogido: codos atrás, pegados al cuerpo, y las manos en las espinillas
    // Al correr los brazos siguen el ritmo de cerca, pero no nada más empezar: ahí el ciclo arranca en el momento que
    // encaja con los pies, que puede no ser el que llevaban los brazos (si no, darían un latigazo)
    const dead = clamp(f.tired * (1 - runW), 0, 1), limpUp = body.th * top + 0.08 + fwd * 0.1 + 0.05 * f.breath * (i ? 1 : 0.6), a = this.swing[i], hl = mix(POSE_HALFLIFE, 0.03, runW * clamp(gait.runAge / 0.3, 0, 1));
    a.up.step(f.dt, mix(mix(groundUp - load * 0.5 + absorb * (ahead ? 0.75 : 0.3), airUp, airW), limpUp, dead), hl);
    a.lo.step(f.dt, mix(mix(groundLo - load * 0.35 + absorb * (ahead ? 1.1 : 0.6), airLo, airW), limpUp + 0.14, dead), hl);
  }

  /**
   * Que el brazo no atraviese el suelo: si el codo o la mano caerían en la roca, busca el giro más pequeño
   * (hacia un lado u otro) que los deja en el aire. Va con muelle, así no da saltos.
   */
  private clear(i: number, { dt, top }: Frame, A: Vec, u0: number, l0: number) {
    const { ground } = this, up = this.swing[i].up.value, fx = this.avoid[i];
    const inRock = (o: number) => {
      const ux = A.x + Math.sin(u0 + o) * L_UP_ARM, uy = A.y + Math.cos(u0 + o) * L_UP_ARM;
      const sl = Math.sin(l0 + o), cl = Math.cos(l0 + o);
      return ground.solid(ux, uy) || ground.solid(ux + sl * L_LO_ARM * 0.6, uy + cl * L_LO_ARM * 0.6) || ground.solid(ux + sl * L_LO_ARM, uy + cl * L_LO_ARM);
    };
    const fits = (o: number) => !inRock(o) && clamp(up + o * top, -SHOULDER_BACK, SHOULDER_FRONT) === up + o * top;
    let need = 0;
    if (inRock(0)) {
      need = fx.value;                              // si no hay hueco, se queda como está (ir y volver daba tirones)
      // Prueba primero hacia el lado al que ya se estaba apartando, así no salta de un lado a otro
      const pref = fx.value < 0 ? -1 : 1;
      for (let k = 1; k <= 10; k++) {
        const o = k * 0.1;
        if (fits(pref * o)) { need = pref * o; break; }
        if (fits(-pref * o)) { need = -pref * o; break; }
      }
    }
    fx.step(dt, need, 0.07);
    return fx.value;
  }

  /** El brazo que golpea (this.fist): carga con el codo atrás y sale disparado hacia donde apunta. up, lo = de dónde parte */
  private strike({ dt, p, top, airW }: Frame, body: Trunk, A: Vec, up: number, lo: number) {
    const F = this.fist, { lookAt } = this.hooks, { x: ax, y: ay } = A;
    let aim = top * Math.PI / 2;                         // al frente
    if (lookAt) {
      // Desde el centro del cuerpo (no desde el hombro, que se mueve con el golpe y está a un lado): si el ratón
      // queda justo encima o debajo, el golpe va arriba o abajo (con el límite), nunca al frente por error
      const dx = Math.max((lookAt.x - body.x) * top, 0.5) * top, dy = lookAt.y - ay;
      aim = Math.atan2(dx, dy);
    }
    // (cansado, el brazo no pasa de media altura y vuelve a caer)
    const elev = this.limp ? -0.38 : clamp(aim * top - Math.PI / 2, -PUNCH_AIM_LIMIT, PUNCH_AIM_LIMIT);
    aim = (Math.PI / 2 + elev) * top;
    const roll = p.pitch * airW;               // en el aire luego gira el cuerpo entero: el puño sigue yendo a donde apunta
    if (!F.init) { F.up = up; F.lo = up + wrap(lo - up); F.upV = F.loV = 0; F.init = true; }
    const { wind } = PUNCH_COMBO[this.blow], t = this.punchT, striking = t >= wind;
    // Lo primero que hay en la línea del golpe, roca o cuerpo: el puño llega justo ahí (con el codo doblado) y no lo atraviesa
    const dx = Math.sin(aim), dy = Math.cos(aim), reach = L_UP_ARM + L_LO_ARM;
    let contact = this.limp ? reach * 0.88 : reach;
    for (let d = 6; d <= contact; d++) if (this.ground.hard(ax + dx * d, ay + dy * d)) { contact = d - 1; break; }
    let flesh = false;
    if (striking && this.hooks.bodyAt) {
      // (el puño tiene su grosor: basta con que lo roce por arriba o por abajo. Pegado a él, no se encoge más que hasta el pecho)
      const { bodyAt } = this.hooks, most = Math.min(contact, this.sunk);
      for (let d = 0; d < most && !flesh; d++) for (const s of [0, -3, 3]) if (bodyAt(ax + dx * d - dy * s, ay + dy * d + dx * s)) { contact = Math.min(Math.max(d, NEAR) + SINK, reach - 0.5); flesh = true; break; }
      if (!flesh) contact = most;
    }
    let toUp = aim, toLo = aim;
    if (striking && contact < reach) {
      const k = ik(ax, ay, ax + dx * contact, ay + dy * contact, L_UP_ARM, L_LO_ARM, top);
      toUp = Math.atan2(k.kx - ax, k.ky - ay); toLo = Math.atan2(k.ex - k.kx, k.ey - k.ky);
    }
    // Todo en ángulos seguidos (0 = colgando, + = delante), sin "el camino más corto": corriendo o girando el cuerpo, lo más
    // corto cambiaba de lado a mitad del golpe y el brazo daba la vuelta por detrás
    const bend = striking ? wrap(toLo - toUp) * top : 0, s = Math.PI / 2 + wrap((toUp + roll) * top - Math.PI / 2);
    const front = clamp(s, -SHOULDER_BACK, 3.4);
    // (cargando: codo atrás y abajo, y el puño junto al pecho)
    toUp = (striking ? front : Math.max(front - 2.4, -SHOULDER_BACK - body.th * top)) * top;
    toLo = striking ? toUp + bend * top : (front + 0.6) * top;
    // Cargando, sin rebote y a tiempo de llegar; golpeando, muy rápido y poco amortiguado (se pasa y vuelve)
    const w0 = this.limp ? 16 : striking ? PUNCH_SNAP : Math.max(16, 2.4 / wind), z = this.sunk < reach || this.limp ? 1 : striking ? 0.5 : 0.9;
    for (let n = 0; n < 4; n++) {
      const h = dt / 4;
      F.upV += (w0 * w0 * (toUp - F.up) - 2 * z * w0 * F.upV) * h; F.up += F.upV * h;
      // El antebrazo va un poco por detrás del brazo (latigazo), y llega siempre por el lado por el que dobla el codo
      const wl = w0 * 0.85;
      F.loV += (wl * wl * (toLo - F.lo) - 2 * z * wl * F.loV) * h; F.lo += F.loV * h;
    }
    if ((F.lo - F.up) * top > 2.9) { F.lo = F.up + 2.9 * top; F.loV = F.upV; }   // el codo no se pliega más
    if (!striking || this.limp) return;
    // El puño: si toca roca (o una criatura) mientras golpea, se frena en seco (impacto) una sola vez
    const ex = ax + Math.sin(F.up) * L_UP_ARM, ey = ay + Math.cos(F.up) * L_UP_ARM;
    let hx = ex + Math.sin(F.lo) * L_LO_ARM, hy = ey + Math.cos(F.lo) * L_LO_ARM;
    const out = (hx - ax) * dx + (hy - ay) * dy;          // lo que ha avanzado el puño en la línea del golpe
    const there = contact < reach && out >= contact - 1.5, rock = there && !flesh;
    // Contra un cuerpo se queda en su piel, por muy lanzado que vaya
    if (flesh && there) { F.up = toUp; F.lo = toLo; F.upV *= 0.1; F.loV *= 0.1; hx = ax + dx * contact; hy = ay + dy * contact; }
    if (this.hit || t < wind + (flesh ? 0.015 : 0.03)) return;       // (primero sale el puño; luego da)
    if (!rock && !((there || out > 8) && this.hooks.punchProbe?.(hx, hy, dx, dy, PUNCH_COMBO[this.blow].power))) return;
    this.hit = true;
    const back = rock ? -0.15 : 0.12;                    // (la roca lo para; un cuerpo lo frena, y el puño sigue empujándolo)
    if (!rock) this.sunk = Math.min(reach, Math.max(out, contact) + 4);      // (lo sigue mientras cede, pero no lo persigue)
    F.upV *= back; F.loV *= back;
    this.hooks.onPunchHit?.(rock ? ax + dx * (contact + 1) : hx, rock ? ay + dy * (contact + 1) : hy, dx, dy, rock, this.blow);
  }

  /** Un golpe encadenado con el anterior sale de donde estaban los brazos, no de la pose de reposo. Devuelve los ángulos definitivos */
  private chain(i: number, up: number, lo: number, top: number): [number, number] {
    const was = this.was[i], gap = this.gap[i];
    // (hombro y codo seguidos, sin dar la vuelta: 0 = colgando y 0 = recto; lo = lo que dobla el codo)
    const bend = Math.PI / 2 + wrap((lo - up) * top - Math.PI / 2);
    if (this.fresh) { gap.up = was.up - up * top; gap.lo = was.lo - bend; }
    const k = this.punching ? 1 - smooth01(this.punchT / (0.04 + PUNCH_COMBO[this.blow].wind * 0.6)) : 0;
    was.up = up * top + gap.up * k; was.lo = Math.max(bend + gap.lo * k, -0.1);
    if (i === 1) this.fresh = false;
    return [was.up * top, (was.up + was.lo) * top];
  }
}
