import { Spring } from '../../core/spring';
import { clamp, mix, smooth01 } from '../../util/math';
import {
  JUMP_STYLE, FOOT_SPACING, STRIDE_LENGTH, STEP_HEIGHT, FOOT_ROLL, SLOPE_STRIDE_MIN, SLOPE_HALFLIFE, FOOT_RISE_MAX, FOOT_DROP_MAX, AIR_TUCK_UP, AIR_TUCK_DOWN,
  RUN_MIN_SPEED, RUN_STRIDE, RUN_SWING_FRACTION, RUN_LAND, RUN_TRAIL, RUN_KICK_HEIGHT, RUN_KNEE_HEIGHT, RUN_REACH, RUN_HALFLIFE, AIR_LEG_SPREAD, AIR_LEG_HALFLIFE,
} from '../../config';
import type { BodyState } from './bodyState';
import type { Ground } from './ground';
import { FOOT_H, HIP_DY, HIP_SIDE, LEG_REACH, type Frame } from './skeleton';

// Los pies. Cada uno se clava donde pisa y se queda quieto hasta que le toca dar el paso; corriendo siguen un ciclo, y en el aire
// van con el cuerpo. Aquí solo se decide dónde está cada pie: las piernas las dobla character.ts.

const REACH_TIME = 0.16;                     // s antes de tocar el suelo en que las piernas empiezan a buscarlo
/** Corriendo, la parte del ciclo que un pie está apoyado; y lo que pisa por delante de su cadera */
export const STANCE = 1 - RUN_SWING_FRACTION;
const LAND = RUN_STRIDE * STANCE * RUN_LAND;

/** Un pie. sign = lado de la cadera (1 = adelantada, -1 = atrasada). El lejano (detrás del cuerpo) va adelantado, como su hombro. */
class Foot {
  x = 0; y = 0;                              // suela, en coordenadas del mundo
  groundY = 0;                               // la misma suela pero sin el arco del paso
  rot = 0;                                   // inclinación del pie (ángulo del suelo, en el mundo)
  // El paso: de dónde a dónde, por dónde va (0..1), lo que dura y lo que se levanta
  fromX = 0; fromY = 0; fromRot = 0;
  toX = 0; toY = 0; toRot = 0;
  t = 0; dur = 0.2; arc = 0;
  held = 0;                                  // s que este paso va a donde se le ha dicho (reachOut)
  swinging = false;
  wantX = 0;                                 // dónde quería pisar antes de acortar el paso por la cuesta
  v0x = 0; v0y = 0;                          // la velocidad que llevaba al empezar el paso
  // Correr
  stance = false;                            // el pie está apoyado (fase de apoyo del ciclo de correr)
  plantX = 0; plantY = 0;                    // dónde se apoyó
  liftRel = 0;                               // dónde despegó, respecto a su cadera (hacia delante = positivo)
  offX = 0; offY = 0;                        // al empezar a correr: distancia a la pose de antes, que se va desvaneciendo (sin saltos)
  // En el aire el pie va respecto al cuerpo (nunca respecto al mundo: así no se queda atrás y estira la pierna)
  readonly airX = new Spring(); readonly airY = new Spring(); readonly airRot = new Spring();
  vx = 0; vy = 0; lx = 0; ly = 0;            // velocidad del pie (medida) y su posición del fotograma anterior

  constructor(readonly sign: number) {}

  plant(x: number, y: number, rot: number) {
    this.x = this.fromX = this.toX = x;
    this.y = this.groundY = this.fromY = this.toY = y;
    this.rot = this.fromRot = this.toRot = rot;
    this.swinging = false;
    this.t = 0;
  }

  /** Aparece quieto ahí: sin la velocidad de antes */
  appear(x: number, y: number, rot: number) {
    this.plant(x, y, rot);
    this.lx = x; this.ly = y; this.vx = this.vy = 0;
  }
}

/**
 * Trayectoria del pie en el aire al correr, respecto a su cadera: [momento (0..1), adelante, altura sobre el suelo, giro del pie].
 * Despega detrás, se estira hacia atrás, el talón sube al glúteo, la rodilla tira hacia delante y arriba,
 * la pierna se estira por delante y baja a pisar. El primer y el último punto se ponen al usarla (despegue y apoyo).
 */
const RUN_PATH: [number, number, number, number][] = [
  [0, 0, 0, 0.6],
  [0.16, -RUN_TRAIL, 7, 1.0],
  [0.42, -RUN_TRAIL * 0.4, RUN_KICK_HEIGHT, 0.8],
  [0.68, RUN_REACH * 0.4, RUN_KNEE_HEIGHT, 0.2],
  [0.88, RUN_REACH, 5, -0.2],
  [1, 0, 0, 0],
];

/**
 * Curva suave (Hermite) que pasa por los puntos de RUN_PATH respetando sus tiempos, así la velocidad del pie no cambia
 * de golpe en ningún punto. groundVel = velocidad del suelo respecto a la cadera (en unidades de u): al despegar y al
 * pisar el pie va justo a esa velocidad, así el paso de apoyo a vuelo (y al revés) no da tirones.
 */
function runPath(u: number, lift: number, land: number, liftRot: number, landRot: number, groundVel: number) {
  const k = RUN_PATH, n = k.length;
  let j = 0;
  while (j < n - 2 && u >= k[j + 1][0]) j++;
  const u0 = k[j][0], u1 = k[j + 1][0], du = u1 - u0;
  const s = clamp((u - u0) / du, 0, 1);
  const val = (i: number, c: number) => {
    if (c === 1 && i === 0) return lift;
    if (c === 1 && i === n - 1) return land;
    if (c === 3 && i === 0) return liftRot;
    if (c === 3 && i === n - 1) return landRot;
    return k[i][c];
  };
  const tan = (i: number, c: number) => {
    if (c === 1 && (i === 0 || i === n - 1)) return groundVel;
    const a = Math.max(i - 1, 0), b = Math.min(i + 1, n - 1);
    return (val(b, c) - val(a, c)) / (k[b][0] - k[a][0]);
  };
  const s2 = s * s, s3 = s2 * s;
  const herm = (c: number) =>
    (2 * s3 - 3 * s2 + 1) * val(j, c) + (s3 - 2 * s2 + s) * du * tan(j, c) +
    (-2 * s3 + 3 * s2) * val(j + 1, c) + (s3 - s2) * du * tan(j + 1, c);
  return { rx: herm(1), h: Math.max(0, herm(2)), rot: herm(3) };
}

export const frac = (v: number) => v - Math.floor(v);

/** Lo que mide un paso en este fotograma: medio paso, lo que dura, y si quiere andar */
interface Step { half: number; dur: number; walk: boolean }

export class Gait {
  readonly legs = [new Foot(1), new Foot(-1)];
  /** Un cuerpo que se dobla y saca la cadera (ghoul/body.ts): lo que se aparta de donde la espera el andar (px). null = el personaje, que no lo hace */
  sway: { x: number; y: number } | null = null;
  /** De pie, lo que abre de más cada pierna (px) */
  wide = 0;
  walking = false;
  running = false;
  phase = 0;                                 // momento del ciclo de correr (0..1). Avanza con la distancia recorrida, no con el tiempo
  runAge = 0;                                // cuánto lleva corriendo seguido
  airFront = 1;                              // en el aire: qué pierna va delante (la que iba más adelantada al despegar)
  gy = 0;                                    // suelo bajo el centro del cuerpo (en cuestas, más abajo que la esquina de la caja)
  readonly base = new Spring();              // esa altura, suavizada
  readonly slope = new Spring();             // pendiente del suelo bajo el cuerpo
  private runS = new Spring();               // 0 = pose de andar, 1 = pose de correr
  private tuck = new Spring();               // lo recogidos que van los pies en el aire
  private reach = new Spring();
  private dir = 1;
  private lastStep = -1;                     // al andar: qué pierna dio el último paso (se alternan siempre)
  private landed = 9;                        // s desde que pisó suelo tras un salto
  private prevX = 0;
  private prevY = 0;
  private prevStumble = 0;
  private airFace = 0;
  private wasWalking = false; private first = false;

  constructor(private ground: Ground, private step: (x: number, y: number, vx: number) => void, private soft: () => boolean) {}

  /** Cuánto manda la pose de correr, y con el suelo a punto de llegar, cuánto lo buscan las piernas (0 = lejos, 1 = tocando) */
  get runW() { return clamp(this.runS.value, 0, 1); }
  get seek() { return clamp(this.reach.value, 0, 1); }
  /** Lo que se levantan los pies ahora mismo al andar (0..1) */
  get lift() { return Math.max(...this.legs.map((l) => (l.swinging ? Math.sin(l.t * Math.PI) : 0))); }


  /** ¿Está apoyado este pie? (si el cuerpo pisa el suelo) */
  planted(leg: Foot) { return this.running ? leg.stance : !leg.swinging; }

  /** Dónde descansa el pie de esta pierna con el cuerpo parado */
  private restX(p: BodyState, leg: Foot) { return p.x + leg.sign * (FOOT_SPACING + this.wide) * p.facing; }

  /** La primera vez que se ve al personaje */
  start(p: BodyState) {
    for (const leg of this.legs) { const x = this.restX(p, leg), y = this.ground.at(x, p.y - 10); leg.appear(x, y, this.ground.tilt(x, y)); }
    this.base.set(p.y);
    this.gy = this.prevY = p.y;
  }

  /** De pie en este sitio, sin nada de lo que recordaba del anterior */
  settle(p: BodyState) {
    for (const leg of this.legs) {
      const x = this.restX(p, leg), y = clamp(this.ground.at(x, p.y - 14), p.y - 14, p.y + 16);
      leg.appear(x, y, this.ground.tilt(x, y));
      leg.stance = false; leg.offX = leg.offY = 0;
    }
    this.gy = clamp(this.ground.at(p.x, p.y - 12), p.y, p.y + 16);
    this.base.set(this.gy);
    this.slope.set(this.ground.slope(p.x, p.y));
    this.runS.set(0);
    this.prevX = p.x; this.prevY = p.y;
    this.running = this.walking = false; this.runAge = 0; this.prevStumble = 0; this.lastStep = -1;
  }

  /**
   * El suelo bajo el centro del cuerpo. La caja física se apoya en su esquina de cuesta arriba, así que en una cuesta queda más alta.
   * Se suaviza la altura del suelo en sí (no la diferencia con la caja): la caja sube y baja de píxel en píxel, pero el suelo bajo el
   * personaje es continuo, así que el cuerpo no da tirones.
   */
  private follow(dt: number, p: BodyState) {
    // En el aire viaja con el cuerpo (si se suavizase en el mundo, al caer rápido se quedaría atrás) y lo que le separaba de
    // la caja al despegar en una cuesta se desvanece, sin salto
    if (p.onGround) this.base.step(dt, clamp(this.ground.around(p.x, p.y - 12), p.y - 5, p.y + 16), 0.04);
    else this.base.set(p.y + (this.base.value - this.prevY) * Math.exp(-dt / 0.06));
    this.gy = this.base.value;
    this.prevY = p.y;
  }

  /** Empieza un paso de esta pierna hacia tx. En cuestas fuertes el paso se acorta. */
  private startSwing(leg: Foot, tx: number, dur: number, p: BodyState) {
    const refY = this.gy;
    leg.wantX = tx;
    let ty = this.ground.at(tx, refY - 14);
    // Si el pie caería muy por encima o por debajo del cuerpo, acorta el paso en vez de estirar la pierna
    for (let k = 0; k < 4 && (ty < refY - FOOT_RISE_MAX || ty > refY + FOOT_DROP_MAX); k++) {
      tx = p.x + (tx - p.x) * 0.7;
      ty = this.ground.at(tx, refY - 14);
    }
    // (contra una pared, el pie se queda de este lado)
    if (this.sway) for (let k = 0; k < 12 && this.ground.solid(tx, clamp(ty, refY - FOOT_RISE_MAX - 2, refY + FOOT_DROP_MAX + 2) - 3); k++) { tx -= Math.sign(leg.wantX - p.x) * 2; ty = this.ground.at(tx, refY - 14); }
    const wasSwinging = leg.swinging;
    leg.v0x = clamp(leg.vx, -320, 320);
    leg.v0y = clamp(leg.vy, -320, 320);
    leg.swinging = true;
    leg.t = 0;
    leg.dur = dur;
    leg.fromX = leg.x; leg.fromY = wasSwinging ? leg.y : leg.groundY; leg.fromRot = leg.rot;
    leg.groundY = leg.fromY;                                 // el paso parte de aquí (al salir de correr, groundY era el suelo)
    leg.toX = tx;
    leg.toY = clamp(ty, refY - FOOT_RISE_MAX - 2, refY + FOOT_DROP_MAX + 2);
    leg.toRot = this.ground.tilt(tx, leg.toY);
    leg.arc = STEP_HEIGHT + Math.max(0, leg.fromY - leg.toY) * 0.5;      // si sube un escalón, levanta más el pie
  }

  /** Lo que rueda el pie en el paso: la punta baja al despegar y sube al llegar (la pierna mala, menos) */
  private rollOf(leg: Foot) { return Math.sin(leg.t * Math.PI * 2) * FOOT_ROLL * this.dir; }

  /** Cambia el destino de un paso a medias sin empezarlo de nuevo: el pie sigue desde donde está, en la misma fase */
  private retarget(leg: Foot, tx: number, p: BodyState) {
    const t = leg.t, e = t * t * (3 - 2 * t);
    if (e > 0.85) return;                                    // ya casi ha pisado: que termine
    const x = leg.x, gy = leg.groundY, rot = leg.rot, dur = leg.dur, arc = leg.arc, v0x = leg.v0x, v0y = leg.v0y;
    this.startSwing(leg, tx, dur, p);                        // calcula el nuevo destino (acortado en cuestas, altura...)
    // ...pero conserva la fase, la altura del arco y la velocidad inicial, y recalcula el origen para que el pie no salte
    leg.t = t; leg.v0x = v0x; leg.v0y = v0y; leg.arc = arc;
    const h10 = (t - 2 * t * t + t * t * t) * dur;
    leg.fromX = (x - h10 * v0x - leg.toX * e) / (1 - e);
    leg.fromY = (gy - leg.toY * e) / (1 - e);
    leg.fromRot = (rot + this.rollOf(leg) - leg.toRot * e) / (1 - e);
  }

  /** Saca hacia ahí el pie que ya va más adelantado, a esa distancia del cuerpo: el peso le cae encima después */
  reachOut(p: BodyState, dir: number, far: number, dur: number) {
    if (this.running || !p.onGround) return;
    const k = (this.legs[1].x - this.legs[0].x) * dir > 0 ? 1 : 0, leg = this.legs[k], other = this.legs[1 - k];
    if (other.swinging) other.plant(other.x, this.ground.at(other.x, p.y - 14), other.rot);
    this.startSwing(leg, p.x + dir * far, dur, p);
    leg.arc *= 1.5; leg.held = dur; this.dir = dir; this.lastStep = k;
  }

  private hipX(leg: Foot, f: Frame) { return f.p.x + leg.sign * HIP_SIDE * f.face; }

  /** pelvisY = dónde estaba la pelvis: si la pierna no llega, da el paso */
  update(f: Frame, pelvisY: number) {
    const { dt, p, face, speed, crouch, wasGround } = f;
    this.follow(dt, p);
    this.tuck.step(dt, p.vy < 0 ? AIR_TUCK_UP : AIR_TUCK_DOWN, 0.08);
    if (p.onGround) this.slope.step(dt, this.ground.slope(p.x, p.y), SLOPE_HALFLIFE);

    // Un paso = una pierna en el aire mientras la otra está apoyada, y luego se cambian. El pie cae a `half` por delante
    // del cuerpo. En cuestas fuertes el paso se acorta para que el pie nunca quede más alto o bajo de lo que la pierna alcanza.
    // Agachado, pasos cortos: con la cadera baja, una zancada larga no llega al suelo y obligaría a levantarse
    const steep = (STRIDE_LENGTH / 4 + FOOT_SPACING) * Math.abs(this.slope.value) + 0.001;
    // (el que se dobla pesa: pasos más largos y menos, y más largos cuanto más deprisa)
    const stride = (this.sway ? clamp(32 + speed * 0.32, 36, 58) : STRIDE_LENGTH) * clamp((FOOT_DROP_MAX - 1) / steep, SLOPE_STRIDE_MIN, 1) * (1 - 0.45 * crouch);
    const walk = this.walking = p.onGround && speed > 8;
    // el paso dura lo mismo que la pierna apoyada: sin prisa
    const st: Step = { half: stride / 4, dur: clamp(stride / (2 * Math.max(speed, 1)), 0.09, f.brisk ? 0.1 : 0.5), walk };
    // Entra en modo correr al pasar de RUN_MIN_SPEED y no sale hasta que va bastante más lento (en cuestas la velocidad baja sola)
    const wasRunning = this.running;
    this.running = p.onGround && wasGround && !!p.run && p.vx * face > 0 && (wasRunning || !p.load) && speed > (wasRunning ? RUN_MIN_SPEED * 0.55 : RUN_MIN_SPEED);
    this.runS.step(dt, this.running || (!p.onGround && !!p.run) ? 1 : 0, RUN_HALFLIFE);
    if (walk) this.dir = Math.sign(p.vx) || face;
    // El que pesa arranca con la pierna de atrás, y la de delante lo aguanta
    if (this.sway && walk && !this.wasWalking && !this.legs.some((l) => l.swinging)) { this.lastStep = (this.legs[1].x - this.legs[0].x) * this.dir > 0 ? 1 : 0; this.first = true; }
    this.wasWalking = walk;

    const entering = this.running && !wasRunning;
    if (entering) this.startRun(f);
    if (this.running) this.phase = frac(this.phase + Math.abs(p.x - this.prevX) / RUN_STRIDE);
    this.runAge = this.running ? this.runAge + dt : 0;
    if (!this.running && wasRunning && p.onGround) this.stopRun(f, st);
    this.prevX = p.x;
    this.stumble(f, st);

    // Con el suelo a punto de llegar, las piernas se estiran a buscarlo
    let reach = 0;
    if (!p.onGround && !p.jet && p.vy > 0) {
      const d = this.ground.at(p.x, p.y - 2) - p.y;
      reach = smooth01(1 - (d / p.vy - 0.03) / REACH_TIME) * (1 - (p.wild ?? 0));
    }
    this.reach.step(dt, reach, 0.012);

    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i];
      if (this.running) this.runLeg(i, f, entering);
      else if (p.onGround) this.walkLeg(i, f, st, pelvisY);
      if (f.brisk && p.onGround && !this.running) {            // el pie que se queda atrás, arrastra
        const hx = this.hipX(leg, f), d = leg.x - hx, most = leg.swinging ? 26 : 20;
        if (Math.abs(d) > most) {
          leg.x = hx + most * Math.sign(d);
          if (!leg.swinging) leg.plant(leg.x, clamp(this.ground.at(leg.x, p.y - 14), leg.y - 4, leg.y + 4), leg.rot);
        }
      }
      if (!p.onGround) this.airLeg(i, f);
      else if (!wasGround) {
        // Aterrizaje: los dos pies se apoyan donde estén, en el suelo que haya debajo. Si un pie iba por encima del suelo,
        // baja con un paso rapidísimo en vez de pegarse de golpe.
        const x = leg.x, y = this.ground.at(x, p.y - 14);
        if (y - leg.y > 1.5) {
          leg.swinging = true;
          this.startSwing(leg, x + leg.vx * 0.03, 0.07, p);
          leg.arc = 0;
        } else leg.plant(x, y, this.ground.tilt(x, y));
      }
    }
    for (const leg of this.legs) {
      leg.vx = (leg.x - leg.lx) / dt; leg.vy = (leg.y - leg.ly) / dt;
      leg.lx = leg.x; leg.ly = leg.y;
    }
    if (p.onGround) this.landed = wasGround ? this.landed + dt : 0;
  }

  // ── Correr ───────────────────────────────────────────────
  // Cada pierna repite el mismo ciclo, la segunda media vuelta por detrás: apoyo (el pie queda clavado en el suelo)
  // y vuelo (sigue RUN_PATH). Como el ciclo avanza con la distancia, el pie apoyado nunca resbala, vaya a la velocidad que vaya.

  /**
   * Empieza a correr: el ciclo arranca donde encajan los pies de verdad. Un pie apoyado entre el punto de pisar y el de
   * despegar sigue apoyado, en el momento del ciclo que le corresponde por su posición; el otro va por el aire.
   */
  private startRun(f: Frame) {
    const rel = this.legs.map((l) => (l.x - this.hipX(l, f)) * f.face);
    let on = -1, t0 = 0;
    for (let k = 0; k < 2; k++) {
      const t = (LAND - rel[k]) / RUN_STRIDE;
      if (t >= 0 && t < STANCE - 0.02 && (on < 0 || rel[k] > rel[on])) { on = k; t0 = t; }
    }
    if (on < 0) {                                         // ninguno encaja: el más adelantado apoya, lo más cerca posible
      on = rel[1] > rel[0] ? 1 : 0;
      t0 = clamp((LAND - rel[on]) / RUN_STRIDE, 0, STANCE - 0.02);
    }
    this.phase = frac(t0 - 0.5 * on);
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i];
      leg.stance = i === on;
      leg.plantX = leg.x;
      leg.plantY = this.ground.at(leg.x, this.gy - 14);
      leg.liftRel = rel[i];
      leg.swinging = false;
    }
  }

  /** Deja de correr: los pies apoyados se quedan donde están y los que van por el aire bajan al suelo con un paso corto */
  private stopRun(f: Frame, st: Step) {
    // Si los dos van por el aire, baja antes el que estaba más cerca de pisar: así no pisan a la vez (canguro)
    const both = !this.legs[0].stance && !this.legs[1].stance;
    const tOf = (k: number) => frac(this.phase + 0.5 * k);
    const first = tOf(0) > tOf(1) ? 0 : 1;
    for (let k = 0; k < 2; k++) {
      const leg = this.legs[k];
      if (leg.stance) leg.plant(leg.plantX, leg.plantY, leg.rot);
      else {
        leg.swinging = true;
        this.startSwing(leg, this.hipX(leg, f) + this.dir * st.half * 0.5, both ? (k === first ? 0.1 : 0.22) : 0.14, f.p);
        leg.arc = Math.min(leg.arc, 3);                      // ya va levantado: solo baja
      }
      leg.stance = false;
    }
  }

  private runLeg(i: number, f: Frame, entering: boolean) {
    const leg = this.legs[i], { p, face, dt } = f, t = frac(this.phase + 0.5 * i), hx = this.hipX(leg, f);
    let tx: number, ty: number;
    if (t < STANCE) {
      if (!leg.stance) {                       // acaba de pisar
        leg.stance = true;
        leg.plantX = leg.x;
        // (sobre un precipicio no busca suelo más abajo de lo que una pierna puede llegar)
        leg.plantY = Math.min(this.ground.at(leg.x, this.gy - 14), this.gy + 24);
        leg.rot = this.ground.tilt(leg.plantX, leg.plantY);
        // Si el suelo real está más abajo (o arriba) de donde llegaba el pie (cuestas fuertes), el pie baja hasta él
        // poco a poco en vez de saltar; y con él la pelvis, que si no se teletransportaba
        leg.offX = 0;
        leg.offY = leg.y - leg.plantY;
        this.step(leg.plantX, leg.plantY, p.vx);
      }
      tx = leg.plantX;
      ty = leg.groundY = leg.plantY;
    } else {
      if (leg.stance) {                        // acaba de despegar
        leg.stance = false;
        leg.liftRel = (leg.x - hx) * face;
      }
      const u = (t - STANCE) / RUN_SWING_FRACTION;
      const path = runPath(u, leg.liftRel, LAND, 0.6, 0, -RUN_STRIDE * RUN_SWING_FRACTION);
      tx = hx + path.rx * face;
      const g = clamp(this.ground.at(tx, this.gy - 14), this.gy - 12, this.gy + 12);
      leg.groundY = g;
      ty = g - path.h;
      leg.rot = path.rot * face;
    }
    if (entering) { leg.offX = leg.x - tx; leg.offY = leg.y - ty; }
    const k = Math.exp(-dt / 0.06);
    leg.offX *= k; leg.offY *= k;
    leg.x = tx + leg.offX;
    leg.y = ty + leg.offY;
  }

  // ── Andar ────────────────────────────────────────────────

  /** Tropiezo: al empezar, el pie que va más atrás da un paso rápido y largo hacia delante para no caerse */
  private stumble(f: Frame, st: Step) {
    const { p } = f;
    if (f.stumble > 0 && this.prevStumble === 0 && p.onGround && !this.running) {
      const dir = Math.sign(p.vx) || f.face, behind = (l: Foot) => (p.x - l.x) * dir;
      const k = behind(this.legs[0]) > behind(this.legs[1]) ? 0 : 1, leg = this.legs[k], to = p.x + dir * st.half * 1.6;
      if (leg.swinging) this.retarget(leg, to, p);
      else this.startSwing(leg, to, 0.13, p);
      this.lastStep = k;
    }
    this.prevStumble = f.stumble;
  }

  private walkLeg(i: number, f: Frame, st: Step, pelvisY: number) {
    const leg = this.legs[i], other = this.legs[1 - i], { p, face, dt } = f, { half, dur } = st;
    if (st.walk) {
      // Da el paso la pierna que más atrás se ha quedado, en cuanto la otra ha pisado. Así se adaptan al terreno y a la velocidad sin
      // fases que se desajusten. Se alternan siempre: solo se salta el turno si la otra se ha quedado claramente más atrás (al
      // aterrizar, al girarse...). Comparar solo "cuál va más atrás" no vale: la separación lateral de los pies es casi medio paso, y
      // a veces la misma pierna daba dos pasos seguidos (andar de canguro).
      const lagOf = (l: Foot) => (p.x + l.sign * FOOT_SPACING * face - l.x) * this.dir;   // cuánto se ha quedado atrás el pie
      const myTurn = this.lastStep !== i || lagOf(leg) > lagOf(other) + half;
      if (!leg.swinging && !other.swinging && myTurn && lagOf(leg) >= half * (this.first ? -0.2 : 0.5)) {
        this.first = false;
        this.startSwing(leg, p.x + p.vx * dur * (f.brisk ? 0.7 : 1) + this.dir * half * (f.brisk ? 0.6 : 1) + leg.sign * FOOT_SPACING * face, dur, p);
        this.lastStep = i;
      }
    } else if (!leg.swinging && !other.swinging && f.absorb < 0.35 && Math.abs(leg.x - this.restX(p, leg)) > 3) {
      this.startSwing(leg, this.restX(p, leg), f.brisk ? 0.11 : this.sway && (p.crouch ?? 0) < 0.3 ? 0.27 : 0.16, p);   // parado, los pies se juntan
    }
    // Si la pierna no llegase, da el paso ya (aunque la otra esté en el aire) en vez de estirarse.
    // Si la otra está en el aire, este paso es muy rápido: así pisa antes que ella y no acaban moviéndose a la vez (canguro).
    // (el que se dobla se espera a que pise la otra, si no se le va mucho; y es un paso de verdad, no un pie que aparece en otro lado)
    const S = this.sway, late = S && other.swinging ? 9 : 2;
    if (!leg.swinging && Math.hypot(leg.x - this.hipX(leg, f) - (S?.x ?? 0), leg.y - FOOT_H - pelvisY - HIP_DY - (S?.y ?? 0)) > LEG_REACH + late) {
      this.startSwing(leg, S ? this.restX(p, leg) + clamp(S.x, -8, 8) + clamp(p.vx * 0.1, -14, 14) : this.restX(p, leg) + this.dir * 4, S ? 0.12 : other.swinging ? Math.max(0.04, Math.min(0.08, other.dur * (1 - other.t) * 0.5)) : 0.14, p);
      this.lastStep = i;
    }
    // Si el cuerpo cambia de rumbo en mitad de un paso, el pie se reorienta hacia dónde va ahora, en vez de seguir hacia atrás
    leg.held -= dt;
    if (leg.swinging && st.walk && leg.held <= 0) {
      const rem = Math.max(leg.dur * (1 - leg.t), 0.08);
      const ideal = p.x + p.vx * rem + this.dir * half + leg.sign * FOOT_SPACING * face;
      if (Math.abs(ideal - leg.wantX) > 7) this.retarget(leg, ideal, p);
    }
    if (!leg.swinging) return;
    // (si ha cogido velocidad a medio paso, lo acaba antes: el pie llega a tiempo de aguantarlo)
    leg.t += dt / (S && st.walk && leg.held <= 0 ? Math.min(leg.dur, dur) : leg.dur);
    if (leg.t >= 1) {
      leg.plant(leg.toX, leg.toY, leg.toRot);
      this.step(leg.toX, leg.toY, p.vx);
      return;
    }
    const t = leg.t, e = t * t * (3 - 2 * t);           // acelera y frena
    const h10 = (t - 2 * t * t + t * t * t) * leg.dur;    // empieza con la velocidad que ya llevaba el pie (sin frenazo)
    leg.x = mix(leg.fromX, leg.toX, e) + h10 * leg.v0x;
    leg.groundY = mix(leg.fromY, leg.toY, e);
    leg.y = leg.groundY - Math.sin(t * Math.PI) * leg.arc + h10 * leg.v0y;
    leg.rot = mix(leg.fromRot, leg.toRot, e) - this.rollOf(leg);
  }

  // ── En el aire ───────────────────────────────────────────
  // Los pies van respecto al cuerpo, con muelles: salen de la pose que tenían al despegar y van hacia la del aire.
  // Subiendo, la pierna de delante sube la rodilla y la de detrás se queda estirada atrás; cayendo, se juntan
  // y bajan un poco por delante para recibir el suelo.

  private takeOff(i: number, f: Frame) {
    const leg = this.legs[i], { p, face, speed } = f;
    if (i === 0) {
      const fwd = this.legs.map((l) => (l.x - this.hipX(l, f)) * face + (l.swinging ? 6 : 0));
      // Saltando seguido cambia de pierna en cada salto, como al ir a saltitos
      if (speed > 20 && this.landed < 0.4) this.airFront = 1 - this.airFront;
      else if (speed <= 20) this.airFront = 0;      // parado, cada pie sube y baja en su sitio
      else this.airFront = fwd[1] >= fwd[0] ? 1 : 0;
    }
    leg.airX.set((leg.x - p.x) * face);
    leg.airY.set(leg.y - p.y);
    leg.airRot.set(leg.rot * face);
    // ...y con la velocidad que llevaba respecto al cuerpo (si no, se frena en seco al despegar)
    leg.airX.vel = clamp((leg.vx - p.vx) * face, -300, 300);
    leg.airY.vel = clamp(leg.vy - p.vy, -300, 300);
    leg.swinging = false;
    leg.stance = false;
  }

  private airLeg(i: number, f: Frame) {
    const leg = this.legs[i], { p, face, speed, crouch, dt } = f, seek = this.seek;
    if (f.wasGround) this.takeOff(i, f);
    // (si se da la vuelta en el aire, los pies pasan al otro lado: no aparecen allí)
    else if (this.airFace !== face && this.soft()) for (const l of i === 0 ? this.legs : []) for (const s of [l.airX, l.airRot]) { s.value *= -1; s.vel *= -1; }
    this.airFace = face;
    const front = i === this.airFront ? 1 : -1;
    const spread = AIR_LEG_SPREAD * clamp(speed / 90, 0.25, 1);
    const rising = clamp(-p.vy / 200, 0, 1);              // 1 = subiendo rápido, 0 = en lo alto o cayendo
    let tx = leg.sign * FOOT_SPACING * 0.5 + front * mix(2, spread, rising);
    let ty = -mix(AIR_TUCK_DOWN + (front > 0 ? 2 : 0), front > 0 ? this.tuck.value + 3 : 1, rising);
    let trot = front > 0 ? mix(-0.1, 0.2, rising) : mix(0.1, 0.7, rising), hl = AIR_LEG_HALFLIFE;
    if (!p.jet) {
      // Salto con peso: una pierna empuja y se queda estirada atrás mientras la otra sube la rodilla; arriba se recogen, y
      // al bajar la de delante se estira a buscar el suelo. Parado, las dos casi a la par
      const go = clamp(speed / 90, 0, 1), up = clamp(-p.vy / 260, 0, 1), down = clamp(p.vy / 260, 0, 1), mid = 1 - up - down;
      const pose = (u: number, m: number, d: number) => up * u + mid * m + down * d;
      const wide = mix(0.5, 1, JUMP_STYLE), high = mix(0.3, 1, JUMP_STYLE);
      if (front > 0) { tx = mix(pose(3, 5, 3), pose(12, 13, 11), go) * wide; ty = -mix(pose(7, 9, 2), pose(15, 14, 2), go) * high; trot = pose(0.1, 0, -0.2) * go; }
      else { tx = mix(pose(-3, -3, -2), pose(-14, -12, -7), go) * wide; ty = -mix(pose(2, 6, 1), pose(3, 11, 9), go) * high; trot = mix(pose(0.5, 0.3, 0), pose(0.9, 0.8, 0.4), go); hl = 0.07; }
    }
    if (crouch > 0) {
      // Encogido: las rodillas al pecho y los pies recogidos debajo, dentro de la caja
      tx = mix(tx, front > 0 ? 6 : -2, crouch); ty = mix(ty, front > 0 ? -2 : -1, crouch); trot = mix(trot, front > 0 ? 0.1 : 0.35, crouch);
      hl = mix(hl, 0.04, crouch);
    }
    const fight = (p.fight ?? 0) * (1 - 0.8 * crouch), wild = (p.wild ?? 0) * (1 - 0.8 * crouch);
    if (fight + wild > 0) {
      // Cayendo busca el suelo: los pies siguen debajo aunque el cuerpo se tuerza, uno delante y otro detrás, y patalea para
      // corregir. Cuando ya no controla, las rodillas se doblan flojas
      const under = Math.sin(clamp(p.pitch, -0.7, 0.7)) * 30 * face;
      tx += fight * (under + front * (6 + 5 * (p.steer ?? 0) * face)) + wild * (4 + front * 3);
      ty -= fight * (front > 0 ? 5 : 2) + wild * (front > 0 ? 9 : 5) + (tx * tx) / 70;
    }
    if (seek > 0) {
      // Cada pie va hacia el suelo que tiene debajo (corriendo, el de atrás llega un pelo después)
      const under = clamp(this.ground.at(leg.x, p.y - 6) - p.y, -4, 8);
      tx = mix(tx, mix(leg.sign * FOOT_SPACING, tx, clamp(speed / 40, 0, 1)), seek);   // parado cae ya con los pies en su sitio
      ty = mix(ty, under - (front > 0 ? 0 : 3 * clamp(speed / 90, 0, 1)), seek);
      trot = mix(trot, 0, seek); hl = mix(hl, 0.025, seek);
    }
    leg.airX.step(dt, tx, hl);
    leg.airY.step(dt, ty, hl);
    leg.airRot.step(dt, trot, hl);
    leg.x = p.x + leg.airX.value * face;
    leg.y = leg.groundY = p.y + leg.airY.value;
    leg.rot = leg.airRot.value * face;
  }
}
