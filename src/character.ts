import { RotSprite } from './rotsprite';
import { Container, Sprite, Texture } from 'pixi.js';
import { World } from './world/world';
import { Tile } from './world/tiles';
import { Spring } from './spring';
import {
  RAGDOLL_TIME, RAGDOLL_GETUP, RAGDOLL_GRAVITY, GU_A, GU_B, GU_C, GU_STAND, GU_BLEND, GU_SOFT, GU_DAMP, RAGDOLL_BOUNCE, RAGDOLL_FRICTION,
  JET_NOZZLE_BACK, JET_NOZZLE_DOWN, PUNCH_TIME, PUNCH_LUNGE, PUNCH_AIM_LIMIT, PUNCH_WINDUP, PUNCH_SNAP, PUNCH_DIP, PUNCH_TWIST,
  HIP_HEIGHT, FOOT_SPACING, STRIDE_LENGTH, STEP_HEIGHT, FOOT_ROLL, WALK_BOB,
  LEG_MIN_BEND, SLOPE_DIP, SLOPE_STRIDE_MIN, SLOPE_HALFLIFE, FOOT_RISE_MAX, FOOT_DROP_MAX, FAR_LIMB_TINT,
  PELVIS_HALFLIFE, POSE_HALFLIFE, AIR_HALFLIFE,
  IMPACT_HALFLIFE, JUMP_EXTEND, LAND_SQUASH, LAND_SQUASH_MAX, AIR_TUCK_UP, AIR_TUCK_DOWN,
  ARM_SWING, ARM_ELBOW, ARM_AIR_RISE, ARM_AIR_FALL, BODY_LEAN, SLOPE_TILT, SLOPE_TILT_MAX, STUMBLE_PITCH, HEAD_LAG, CROUCH_DROP,
  RUN_MIN_SPEED, RUN_STRIDE, RUN_SWING_FRACTION, RUN_LAND, RUN_TRAIL, RUN_KICK_HEIGHT, RUN_KNEE_HEIGHT, RUN_REACH,
  RUN_LEG_MIN, CROUCH_LEG_MIN, CROUCH_HUNCH, RUN_HIP_DROP, RUN_BOB, RUN_LEAN,
  RUN_ARM_SWING, RUN_ELBOW_FWD, RUN_ELBOW_BACK, RUN_HALFLIFE,
  AIR_LEG_SPREAD, AIR_LEG_HALFLIFE, JET_TILT, JET_WOBBLE_STIFF, JET_WOBBLE_DAMP, JET_SWAY, JET_TURBULENCE, HEAD_LOOK_UP, HEAD_LOOK_DOWN, HEAD_LOOK_SPEED } from './config';

export const CHAR_PARTS = [
  'head', 'upper_body', 'lower_body', 'shoulder', 'upper_arm', 'lower_arm', 'upper_leg', 'lower_leg', 'foot',
] as const;

// ── Esqueleto (medidas en píxeles de sprite) ──
const L_UP_LEG = 13, L_LO_LEG = 17;          // hueso = distancia entre articulaciones (algo menos que el sprite, para que solapen)
const LEG_REACH = (L_UP_LEG + L_LO_LEG) * 0.99;   // lo máximo que estira una pierna sin quedar del todo recta
const LEG_MIN = LEG_MIN_BEND;                      // lo máximo que se dobla (distancia mínima cadera-tobillo)
const L_UP_ARM = 14, L_LO_ARM = 13;
const GU_PHYS = GU_A + GU_B + GU_C;              // la parte del levantarse que es física (luego, animación)
const FOOT_H = 5;                            // del tobillo a la suela
const HIP_SIDE = 4, HIP_DY = 3;              // la cadera, respecto a la pelvis
const TORSO_DY = -11, HEAD_DY = -13;         // el torso respecto a la pelvis, y la cabeza respecto al torso
const SHOULDER_SIDE = 8, SHOULDER_DY = -4;   // el hombro respecto al centro del torso

export interface BodyState {
  x: number; y: number;                      // y = suelo bajo los pies
  vx: number; vy: number;
  onGround: boolean;
  facing: number;                            // 1 = derecha, -1 = izquierda
  crouch?: number;                           // 0 = de pie, 1 = agachado
  run?: boolean;                             // quiere correr
  stumble?: number;                          // tropiezo: 0 = nada, 1 = a tope
  jet?: number;                              // jetpack encendido (0 / 1)
  jetX?: number;                             // hacia qué lado empuja (-1, 0, 1)
  ledge?: { x: number; y: number; dir: number; climb: number; pull: boolean } | null;
  knock?: { id: number; t: number; vx: number; vy: number } | null;   // tumbado por una caída: ragdoll   // agarrado a un borde: punto de la mano, lado y lo que lleva subido (0..1)
}

/** Una pierna. sign = lado de la cadera (1 = adelantada, -1 = atrasada). La lejana (detrás del cuerpo) va adelantada, como su hombro. */
interface Leg {
  sign: number;
  x: number; y: number;                      // suela, en coordenadas del mundo
  groundY: number;                           // la misma suela pero sin el arco del paso: la usa la pelvis
  rot: number;                               // inclinación del pie (ángulo del suelo, en el mundo)
  fromX: number; fromY: number; fromRot: number;
  toX: number; toY: number; toRot: number;
  t: number; dur: number; arc: number;
  swinging: boolean;
  wantX: number;                             // dónde quería pisar antes de acortar el paso por la cuesta
  // Correr
  stance: boolean;                           // el pie está apoyado (fase de apoyo del ciclo de correr)
  plantX: number; plantY: number;            // dónde se apoyó
  liftRel: number;                           // dónde despegó, respecto a su cadera (hacia delante = positivo)
  offX: number; offY: number;                // al empezar a correr: distancia a la pose de antes, que se va desvaneciendo (sin saltos)
  // En el aire el pie va respecto al cuerpo (nunca respecto al mundo: así no se queda atrás y estira la pierna)
  airX: Spring; airY: Spring; airRot: Spring;
  vx: number; vy: number; lx: number; ly: number;   // velocidad del pie (medida) y su posición del fotograma anterior
  v0x: number; v0y: number;
  kox: number; koy: number;                  // rodilla respecto a la cadera, en píxeles enteros (con histéresis)                  // velocidad con la que empezó el paso: el pie no frena en seco al empezar uno nuevo
  up: Sprite; lo: Sprite; foot: Sprite;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const frac = (v: number) => v - Math.floor(v);
/** Redondeo con histéresis: solo cambia de píxel si el valor se ha alejado claramente del actual (evita el parpadeo) */
const hyst = (prev: number, v: number) => (Math.abs(v - prev) > 0.75 ? Math.round(v) : prev);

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

/** Dos huesos que llegan desde (ax,ay) hacia (tx,ty). bend = hacia qué lado se dobla la articulación (±1). */
function ik(ax: number, ay: number, tx: number, ty: number, l1: number, l2: number, bend: number) {
  const dx = tx - ax, dy = ty - ay;
  // IK suave: al acercarse a la pierna estirada del todo, se estira cada vez más despacio. Si no, la rodilla da un salto
  // en el último píxel (justo donde la pierna se queda recta).
  const L = l1 + l2, soft = L * 0.05, raw = Math.hypot(dx, dy);
  const ds = raw > L - soft ? L - soft + soft * (1 - Math.exp(-(raw - (L - soft)) / soft)) : raw;
  const d = clamp(ds, Math.abs(l1 - l2) + 0.01, L - 0.01);
  const base = Math.atan2(dy, dx);
  const A = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const a = base + bend * A;
  return { kx: ax + Math.cos(a) * l1, ky: ay + Math.sin(a) * l1, ex: ax + Math.cos(base) * d, ey: ay + Math.sin(base) * d };
}

/** Pone un sprite con su parte de arriba en (x,y), apuntando hacia (tx,ty) */
function seg(s: Sprite, x: number, y: number, tx: number, ty: number) {
  s.position.set(Math.round(x), Math.round(y));
  s.rotation = Math.atan2(ty - y, tx - x) - Math.PI / 2;
}

/**
 * Animación procedural del personaje.
 *
 * La idea, sacada de cómo lo hace Overgrowth: no hay estados que cambien de golpe, por ejemplo
 * andar, saltar, caer o aterrizar. Hay poses que se mezclan con pesos, y todos esos pesos los
 * lleva un muelle. Así cualquier transición es continua, y los golpes del salto y del aterrizaje
 * son empujones al muelle, no animaciones nuevas que empiecen y acaben.
 *
 * Las piernas van aparte: cada pie se clava donde pisa y se queda quieto hasta que le toca dar el
 * paso. La pelvis se coloca encima de los pies y las piernas se resuelven con IK de dos huesos.
 */
const smooth01 = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

export class Character {
  readonly container = new Container();
  private world: World;
  private legs: Leg[] = [];
  private armUp: Sprite[] = [];
  private armLo: Sprite[] = [];
  private shoulders: Sprite[] = [];
  private head!: Sprite;
  private upperBody!: Sprite;
  private lowerBody!: Sprite;

  // Todo lo que se mueve lleva muelle, así nada da saltos
  private pelvis = new Spring();
  private rots: RotSprite[] = [];
  private lean = new Spring();
  private tilt = new Spring();                 // giro de la parte de arriba del cuerpo hacia la cuesta (radianes)
  private prevStumble = 0;
  private armFix = [new Spring(), new Spring()];   // giro extra del brazo para no atravesar el suelo
  private grip = new Spring();                     // 0 = suelto, 1 = la mano de atrás agarrada al borde
  private gripAt = { x: 0, y: 0 };                 // dónde está (o estaba) agarrada
  private swing = 0;                               // colgado: el cuerpo se balancea como un péndulo alrededor de la mano (radianes)
  private swingV = 0;
  private swingT = 0;
  private hanging = false;
  // Jetpack: el cuerpo cuelga del motor como un péndulo poco amortiguado (radianes y su velocidad)
  private jetA = 0;
  private jetW = 0;
  private jetT = 0;
  private jetVx = 0;
  private effort = new Spring();                   // subiendo a un borde con W: 0 = nada, 1 = tirando con todo

  private gy = 0;                           // suelo bajo el centro del cuerpo (en cuestas, más abajo que la esquina de la caja)
  private baseOff = new Spring();           // altura del suelo bajo el centro del cuerpo, suavizada
  private prevY = 0;
  private vyF = 0;                          // velocidad vertical del cuerpo, suavizada
  private slope = new Spring();              // pendiente del suelo bajo el cuerpo
  private tuck = new Spring();              // lo recogidos que van los pies en el aire
  private air = new Spring();                 // 0 = en el suelo, 1 = en el aire
  private impact = new Spring();              // encogerse al aterrizar y estirarse al saltar
  private elbow = [{ x: 0, y: 0 }, { x: 0, y: 0 }];   // codo respecto al hombro, en píxeles enteros (con histéresis)
  private runAge = 0;                         // cuánto lleva corriendo seguido
  private rx = 0;                             // píxel de la pelvis (con histéresis)
  private ry = 0;
  /** A dónde mira (punto del mundo, el ratón) o null; y el giro actual de la cabeza hacia ahí */
  lookAt: { x: number; y: number } | null = null;
  // Puñetazo: tiempo desde que empezó (Infinity = nada) y el brazo que golpea (se van turnando)
  private punchT = Infinity;
  private punchArm = 1;
  private punchFired = false;
  // El brazo del golpe va con un muelle que rebota (inercia): ángulos y velocidades
  private pa = { up: 0, upV: 0, lo: 0, loV: 0, init: false };
  /** Se llama cuando el golpe sale (el cuerpo se lanza hacia delante): dir = hacia dónde */
  onPunch: ((dir: number) => void) | null = null;
  /** El puño ha chocado (con el terreno o con lo que devuelva punchProbe): punto y dirección del golpe */
  onPunchHit: ((x: number, y: number, dx: number, dy: number) => void) | null = null;
  /** ¿Hay algo golpeable (una criatura) en este punto? Si lo hay, lo golpea y devuelve true */
  punchProbe: ((x: number, y: number, dx: number, dy: number) => boolean) | null = null;
  private punchHit = false;
  /** La boquilla del jetpack (detrás de la parte alta del torso) y hacia dónde echa el chorro, en el mundo */
  readonly nozzle = { x: 0, y: 0, dx: 0, dy: 1 };
  /** Lanza un puñetazo (hacia el ratón si está delante; si no, al frente) */
  punch() {
    if (this.punchT < PUNCH_TIME * 0.6) return;              // a medio golpe no se puede encadenar otro
    this.punchT = 0;
    this.punchArm = 1 - this.punchArm;
    this.punchFired = false;
    this.punchHit = false;
    this.pa.init = false;
  }
  /** Los pies: dónde están y si están apoyados (para las huellas) */
  feet(onGround: boolean): { x: number; y: number; down: boolean }[] {
    return this.legs.map((l) => {
      const down = onGround && (this.running ? l.stance : !l.swinging);
      return { x: this.running ? l.plantX : l.x, y: this.running ? l.plantY : l.groundY, down };
    });
  }
  /** Se llama en cada pisada (pie que se apoya al acabar el paso): x, y del suelo y velocidad */
  onStep: ((x: number, y: number, vx: number) => void) | null = null;
  private lookA = 0;
  /** Hacia dónde mira la cabeza (1 = derecha, -1 = izquierda): puede girarse hacia el ratón aunque el cuerpo no */
  private headFace = 1;
  private headY = new Spring();               // la cabeza sigue la altura del cuerpo con un poco de retraso
  private armA = [
    { up: new Spring(), lo: new Spring() },
    { up: new Spring(), lo: new Spring() },
  ];

  private ready = false;
  private wasGround = true;
  private prevVy = 0;
  private walking = false;
  private running = false;
  private runW = new Spring();               // 0 = pose de andar, 1 = pose de correr
  private phase = 0;                         // momento del ciclo de correr (0..1). Avanza con la distancia recorrida, no con el tiempo
  private prevX = 0;
  private airFront = 1;
  private lastStep = -1;                     // al andar: qué pierna dio el último paso (se alternan siempre)                      // en el aire: qué pierna va delante (la que iba más adelantada al despegar)
  private dir = 1;

  constructor(tex: Record<string, Texture>, world: World) {
    this.world = world;
    const mk = (name: string, ax: number, ay: number, far = false) => {
      const s = new Sprite(tex[name]);
      s.anchor.set(ax, ay);
      if (far) s.tint = FAR_LIMB_TINT;
      this.container.addChild(s);
      this.rots.push(new RotSprite(s, `${name}:${ax}:${ay}`, tex[name], ax, ay));   // se dibuja girado con RotSprite
      return s;
    };
    const mkLeg = (sign: number, far: boolean): Leg => ({
      sign, x: 0, y: 0, groundY: 0, rot: 0,
      fromX: 0, fromY: 0, fromRot: 0, toX: 0, toY: 0, toRot: 0,
      t: 0, dur: 0.2, arc: 0, swinging: false, wantX: 0,
      stance: false, plantX: 0, plantY: 0, liftRel: 0, offX: 0, offY: 0,
      airX: new Spring(), airY: new Spring(), airRot: new Spring(),
      vx: 0, vy: 0, lx: 0, ly: 0, v0x: 0, v0y: 0, kox: 0, koy: 0,
      up: mk('upper_leg', 0.375, 0, far), lo: mk('lower_leg', 0.375, 0, far), foot: mk('foot', 0.33, 0, far),
    });
    // Orden de dibujo: primero el lado lejano, luego el cuerpo y encima el cercano
    this.armUp[0] = mk('upper_arm', 0.5, 0, true);
    this.armLo[0] = mk('lower_arm', 0.5, 0, true);
    this.shoulders[0] = mk('shoulder', 0.5, 0.5, true);
    this.legs[0] = mkLeg(1, true);
    this.lowerBody = mk('lower_body', 0.5, 0.5);
    this.upperBody = mk('upper_body', 0.5, 0.5);
    this.head = mk('head', 0.5, 0.5);
    this.legs[1] = mkLeg(-1, false);
    this.armUp[1] = mk('upper_arm', 0.5, 0);
    this.armLo[1] = mk('lower_arm', 0.5, 0);
    this.shoulders[1] = mk('shoulder', 0.5, 0.5);
  }

  private solid(x: number, y: number) {
    return this.world.getTile(x, y) !== Tile.Air;
  }

  /** Lanza un rayo hacia abajo desde (x, y0) y devuelve la altura del suelo en esa columna */
  private groundAt(x: number, y0: number): number {
    let y = y0, n = 0;
    while (this.solid(x, y) && n < 24) { y -= 1; n++; }        // si empieza dentro de roca, sube hasta el aire
    let m = 0;
    while (!this.solid(x, y) && m < 90) { y += 1; m++; }       // y baja hasta tocar roca
    let lo = y - 1, hi = y;                                    // afina el punto exacto
    for (let i = 0; i < 4; i++) {
      const mid = (lo + hi) / 2;
      if (this.solid(x, mid)) hi = mid; else lo = mid;
    }
    return hi;
  }

  /** Inclinación del suelo en un punto, para apoyar bien el pie */
  private slopeAt(x: number, y: number): number {
    const dy = this.groundAt(x + 3, y - 8) - this.groundAt(x - 3, y - 8);
    return clamp(Math.atan2(dy, 6), -0.7, 0.7);
  }

  /** Lo estirada que está la pierna de este pie: distancia de la cadera al tobillo */
  private stretch(p: BodyState, leg: Leg) {
    const hx = p.x + leg.sign * HIP_SIDE * p.facing;
    return Math.hypot(leg.x - hx, leg.y - FOOT_H - this.pelvis.value - HIP_DY);
  }

  /** Dónde descansa el pie de esta pierna con el cuerpo parado */
  private restX(p: BodyState, leg: Leg) {
    return p.x + leg.sign * FOOT_SPACING * p.facing;
  }

  private plant(leg: Leg, x: number, y: number, rot: number) {
    leg.x = leg.fromX = leg.toX = x;
    leg.y = leg.groundY = leg.fromY = leg.toY = y;
    leg.rot = leg.fromRot = leg.toRot = rot;
    leg.swinging = false;
    leg.t = 0;
  }

  /** Empieza un paso de esta pierna hacia tx. En cuestas fuertes el paso se acorta. */
  private startSwing(leg: Leg, tx: number, dur: number, p: BodyState, anchor = p.x, refY = this.gy) {
    leg.wantX = tx;
    let ty = this.groundAt(tx, refY - 14);
    // Si el pie caería muy por encima o por debajo del cuerpo, acorta el paso en vez de estirar la pierna.
    // Se acorta hacia `anchor` (al correr, dónde estará el cuerpo al aterrizar) y se mide contra `refY` (el suelo que tendrá debajo).
    for (let k = 0; k < 4 && (ty < refY - FOOT_RISE_MAX || ty > refY + FOOT_DROP_MAX); k++) {
      tx = anchor + (tx - anchor) * 0.7;
      ty = this.groundAt(tx, refY - 14);
    }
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
    leg.toRot = this.slopeAt(tx, leg.toY);
    leg.arc = STEP_HEIGHT + Math.max(0, leg.fromY - leg.toY) * 0.5;      // si sube un escalón, levanta más el pie
  }

  /** Cambia el destino de un paso a medias sin empezarlo de nuevo: el pie sigue desde donde está, en la misma fase */
  private retarget(leg: Leg, tx: number, p: BodyState) {
    const t = leg.t, e = t * t * (3 - 2 * t);
    if (e > 0.85) return;                                    // ya casi ha pisado: que termine
    const x = leg.x, gy = leg.groundY, rot = leg.rot, dur = leg.dur, arc = leg.arc, v0x = leg.v0x, v0y = leg.v0y;
    this.startSwing(leg, tx, dur, p);                        // calcula el nuevo destino (acortado en cuestas, altura...)
    // ...pero conserva la fase, la altura del arco y la velocidad inicial, y recalcula el origen para que el pie no salte
    leg.t = t; leg.v0x = v0x; leg.v0y = v0y; leg.arc = arc;
    const h10 = (t - 2 * t * t + t * t * t) * dur;
    leg.fromX = (x - h10 * v0x - leg.toX * e) / (1 - e);
    leg.fromY = (gy - leg.toY * e) / (1 - e);
    const roll = Math.sin(t * Math.PI * 2) * FOOT_ROLL * this.dir;          // el giro extra del pie al rodar
    leg.fromRot = (rot + roll - leg.toRot * e) / (1 - e);
  }

  // ── Ragdoll (caída fuerte) ─────────────────────────────────
  // Puntos: 0 pelvis, 1 pecho, 2 cabeza, 3/6 hombros, 4/7 codos, 5/8 manos, 9/12 caderas, 10/13 rodillas, 11/14 pies
  // (los índices de hombro/brazo/pierna van en el mismo orden que los sprites: 0 = lejano, 1 = cercano)
  private rag: { x: number; y: number; px: number; py: number }[] = [];
  private ragLinks: [number, number, number, number][] = [];   // a, b, distancia, rigidez (1 = fija; 0 = solo no acercarse más)
  private ragId = -1;
  private ragOn = false;
  private ragFace = 1;
  private ragPose = new Map<Sprite, { x: number; y: number; r: number }>();

  private startRagdoll(p: BodyState) {
    const k = p.knock!, f = p.facing, gx = p.x, gy = p.y;
    this.ragFace = f;
    const pelY = gy - FOOT_H - L_UP_LEG - L_LO_LEG - HIP_DY;
    const chY = pelY + TORSO_DY, shY = chY + SHOULDER_DY + 3;
    const P: [number, number][] = [
      [0, pelY], [0, chY], [0, chY + HEAD_DY],
      [SHOULDER_SIDE * f, shY], [SHOULDER_SIDE * f + 2 * f, shY + L_UP_ARM], [SHOULDER_SIDE * f + 4 * f, shY + L_UP_ARM + L_LO_ARM],
      [-SHOULDER_SIDE * f, shY], [-SHOULDER_SIDE * f - 2 * f, shY + L_UP_ARM], [-SHOULDER_SIDE * f - 4 * f, shY + L_UP_ARM + L_LO_ARM],
      [HIP_SIDE * f, pelY + HIP_DY], [HIP_SIDE * f + 3 * f, pelY + HIP_DY + L_UP_LEG], [HIP_SIDE * f, gy - FOOT_H],
      [-HIP_SIDE * f, pelY + HIP_DY], [-HIP_SIDE * f + 3 * f, pelY + HIP_DY + L_UP_LEG], [-HIP_SIDE * f, gy - FOOT_H],
    ];
    // El golpe: los pies se paran en seco y lo de arriba sigue cayendo (cuanto más alto, más), así se desploma.
    // Un poco de giro hacia delante para que caiga de bruces o de espaldas según hacia dónde iba
    const dt = 1 / 60, h = gy - FOOT_H - pelY + 30;
    const dir = Math.sign(k.vx) || f;
    const tip = dir * (110 + Math.abs(k.vx) * 0.7);
    this.rag = P.map(([x, y], i) => {
      const up = Math.max(0, (gy - y) / h);                       // 0 en los pies, ~1 en la cabeza
      let vy = k.vy * 0.6 * up, vx = k.vx * 0.5 + tip * up * up * 2;
      if (i === 10 || i === 13) vx += dir * 120;                  // las rodillas ceden hacia delante: se dobla y se desploma
      if (i === 11 || i === 14) vx -= dir * 60;                   // y los pies resbalan hacia atrás
      return { x: gx + x, y, px: gx + x - vx * dt, py: y - vy * dt };
    });
    const L: [number, number, number, number][] = [];
    const link = (a: number, b: number, rig = 1) => {
      const d = Math.hypot(this.rag[a].x - this.rag[b].x, this.rag[a].y - this.rag[b].y);
      L.push([a, b, rig > 0 ? d : d * -rig, rig > 0 ? rig : 0]);
    };
    // Tronco rígido (con diagonales para que no se deforme)
    for (const [a, b] of [[0, 1], [1, 2], [1, 3], [1, 6], [3, 6], [0, 9], [0, 12], [9, 12], [0, 3], [0, 6], [1, 9], [1, 12], [2, 3], [2, 6], [3, 9], [6, 12]]) link(a, b);
    // Brazos y piernas: huesos de largo fijo
    for (const [a, b] of [[3, 4], [4, 5], [6, 7], [7, 8], [9, 10], [10, 11], [12, 13], [13, 14]]) link(a, b);
    // Que no se doblen del todo (la mano no llega al hombro, el pie no llega a la cadera)
    for (const [a, b] of [[3, 5], [6, 8]]) link(a, b, -0.55);
    for (const [a, b] of [[9, 11], [12, 14]]) link(a, b, -0.6);
    // Que la cabeza no se meta en el pecho ni los brazos se crucen por el tronco
    for (const [a, b] of [[2, 0]]) link(a, b, -0.95);
    this.ragLinks = L;
    this.ragOn = true;
    this.gu = -1; this.stand = 0; this.blend = 0; this.soft.clear();
  }

  private stepRagdoll(dt: number) {
    const pts = this.rag;
    let maxV = 0;
    const g = RAGDOLL_GRAVITY * dt * dt;
    for (const q of pts) {
      const keep = this.gu >= 0 ? GU_DAMP : 0.995;               // levantándose: esfuerzo controlado, sin rebotes
      const vx = (q.x - q.px) * keep, vy = (q.y - q.py) * keep + g;
      q.px = q.x - vx; q.py = q.y - vy;
      maxV = Math.max(maxV, Math.hypot(vx, vy));
    }
    // A trozos de 1.5 px como mucho, para no atravesar la roca
    const sub = Math.min(10, Math.max(1, Math.ceil(maxV / 1.5)));
    for (let k = 0; k < sub; k++) {
      for (const q of pts) {
        const mx = (q.x - q.px) / sub, my = (q.y - q.py) / sub;
        const ox = q.x, oy = q.y;
        q.x += mx; q.y += my; q.px += mx; q.py += my;
        if (this.solid(q.x, q.y)) {
          // Choca: se queda donde estaba en el eje que choca, con rebote y rozamiento en el otro
          const vx = q.x - q.px, vy = q.y - q.py;
          const hitX = this.solid(q.x, oy), hitY = this.solid(ox, q.y);
          let nx = q.x, ny = q.y;
          let nvx = vx, nvy = vy;
          if (hitY || !hitX) { ny = oy; nvy = -vy * RAGDOLL_BOUNCE; nvx = vx * (1 - RAGDOLL_FRICTION); }
          if (hitX) { nx = ox; nvx = -vx * RAGDOLL_BOUNCE; if (!hitY) nvy = vy * (1 - RAGDOLL_FRICTION); }
          if (this.solid(nx, ny)) { nx = ox; ny = oy; }
          // Si aun así está dentro (empezó dentro), sube hasta salir
          let n = 0;
          while (this.solid(nx, ny) && n < 6) { ny -= 1; n++; }
          q.x = nx; q.y = ny; q.px = nx - nvx; q.py = ny - nvy;
        }
      }
      for (let it = 0; it < 4; it++) {
        for (const [a, b, d, rig] of this.ragLinks) {
          const A = pts[a], B = pts[b];
          const dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy) || 1e-4;
          if (rig === 0 && l >= d) continue;                          // límite: solo empuja si se acercan demasiado
          const e = ((l - d) / l) * 0.5;
          A.x += dx * e; A.y += dy * e; B.x -= dx * e; B.y -= dy * e;
        }
        // Objetivos blandos (levantarse): se resuelven junto a los huesos, no después, así no se pelean y no da tirones
        for (const [i, t] of this.soft) { const q = pts[i]; q.x += (t.x - q.x) * t.k; q.y += (t.y - q.y) * t.k; }
      }
    }
  }

  /** Coloca los sprites según el esqueleto del ragdoll */
  private poseRagdoll() {
    const P = this.rag, r = Math.round, f = this.ragFace;
    const ang = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.atan2(b.x - a.x, -(b.y - a.y));   // 0 = hacia arriba
    const torso = ang(P[0], P[1]);
    const cs = Math.cos(torso), sn = Math.sin(torso);
    this.lowerBody.position.set(r(P[0].x), r(P[0].y)); this.lowerBody.rotation = torso; this.lowerBody.scale.x = f;
    this.upperBody.position.set(r(P[1].x), r(P[1].y)); this.upperBody.rotation = torso; this.upperBody.scale.x = f;
    this.head.position.set(r(P[2].x), r(P[2].y)); this.head.rotation = ang(P[1], P[2]); this.head.scale.x = f;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 3 : 6, side = i === 0 ? 1 : -1;
      // el sprite del hombro va 3 px por encima del arranque del brazo (a lo largo del tronco)
      this.shoulders[i].position.set(r(P[s].x + sn * 3), r(P[s].y - cs * 3));
      this.shoulders[i].rotation = torso; this.shoulders[i].scale.x = side * f;
      seg(this.armUp[i], P[s].x, P[s].y, P[s + 1].x, P[s + 1].y);
      seg(this.armLo[i], P[s + 1].x, P[s + 1].y, P[s + 2].x, P[s + 2].y);
      const h = i === 0 ? 9 : 12, leg = this.legs[i];
      seg(leg.up, P[h].x, P[h].y, P[h + 1].x, P[h + 1].y);
      seg(leg.lo, P[h + 1].x, P[h + 1].y, P[h + 2].x, P[h + 2].y);
      leg.foot.position.set(r(P[h + 2].x), r(P[h + 2].y) - 1);
      leg.foot.scale.x = f;
      leg.foot.rotation = Math.atan2(P[h + 2].y - P[h + 1].y, P[h + 2].x - P[h + 1].x) - Math.PI / 2;
    }
    this.nozzle.x = P[1].x - f * JET_NOZZLE_BACK * cs; this.nozzle.y = P[1].y - f * JET_NOZZLE_BACK * sn;
    this.nozzle.dx = 0; this.nozzle.dy = 1;
  }

  // ── Levantarse (fases con apoyos) ──────────────────────────
  // Sigue el ragdoll, pero cada punto clave tiende a una pose que va cambiando poco a poco, y lo que apoya se queda
  // clavado al suelo: A) recoge manos y rodillas, B) empuja con los brazos a cuatro patas, C) pasa el peso a los pies.
  private gu = -1;                                               // tiempo levantándose (-1 = no)
  private blend = 0;                                             // mezcla de la última pose física con la animación normal
  private stand = 0;                                             // 1 = agachado del todo, baja a 0 al estirarse
  private guX = 0; guY = 0; private guDir = 1;
  private guFrom: { x: number; y: number }[] = [];
  private guPin = new Map<number, { x: number; y: number }>();

  private startGetup(p: BodyState) {
    const P = this.rag;
    this.gu = 0;
    // Se levanta hacia donde tiene la cabeza (empuja con las manos ahí) y acaba mirando hacia ese lado
    this.guDir = Math.sign(P[2].x - P[0].x) || this.ragFace;
    this.ragFace = this.guDir;
    this.guX = P[0].x; this.guY = p.y;
    this.guFrom = P.map((q) => ({ x: q.x, y: q.y }));
    this.guPin.clear();
    this.guPh = -1;
  }

  /** Suelo bajo x cerca de donde se levanta */
  private guGround(x: number) { return this.groundAt(x, this.guY - 20); }

  // Poses clave: [punto, adelante (px, hacia donde se levanta), altura sobre el suelo (px)]
  private static GU_POSES: [number, number, number][][] = [
    // A: recogido en el suelo, manos delante y rodillas bajo el cuerpo
    [[0, -2, 7], [1, 9, 9], [2, 16, 11], [5, 9, 1], [8, 13, 1], [10, -1, 2], [13, 1, 2], [11, -13, 1], [14, -11, 1]],
    // B: a cuatro patas (brazos estirados)
    [[0, -1, 16], [1, 9, 24], [2, 15, 31], [5, 9, 1], [8, 13, 1], [10, -1, 2], [13, 1, 2], [11, -12, 3], [14, -10, 3]],
    // C: agachado sobre los pies, el tronco se endereza y las manos se sueltan
    [[0, -2, 19], [1, 3, 31], [2, 6, 43], [5, 3, 14], [8, 5, 14], [10, 4, 14], [13, 6, 13], [11, -4, FOOT_H], [14, 1, FOOT_H]],
  ];

  private soft = new Map<number, { x: number; y: number; k: number }>();
  private guPh = -1;

  private getupGoals(dt: number, body: BodyState) {
    const ph = this.gu < GU_A ? 0 : this.gu < GU_A + GU_B ? 1 : 2;
    const t0 = ph === 0 ? 0 : ph === 1 ? GU_A : GU_A + GU_B;
    const len = ph === 0 ? GU_A : ph === 1 ? GU_B : GU_C;
    let u = clamp((this.gu - t0) / len, 0, 1);
    u = u * u * (3 - 2 * u);
    const s = this.guDir, P = this.rag;
    const goalOf = (pose: [number, number, number][], i: number) => {
      const e = pose.find((q) => q[0] === i)!;
      const x = this.guX + s * e[1];
      return { x, y: this.guGround(x) - e[2] };
    };
    // Al empezar una fase, lo que va a apoyar se clava donde está de verdad (en el suelo), no donde "debería" estar:
    // si no, salta de golpe a su sitio
    if (ph !== this.guPh) {
      if (ph === 0) this.guFrom = P.map((q) => ({ x: q.x, y: q.y }));
      // Antes de la última fase, la animación normal se pone al día: los pies bajo el cuerpo (si no, seguían plantados
      // donde estaban antes de caer y la pose de agachado salía retorcida)
      if (ph === 2) for (const leg of this.legs) {
        const x = this.guX + leg.sign * FOOT_SPACING * this.ragFace;
        this.plant(leg, x, this.guGround(x), 0);
        leg.stance = true; leg.plantX = leg.x; leg.plantY = leg.y;
      }
      if (ph === 1 || ph === 2) {
        this.guPin.clear();
        const ids = ph === 1 ? [5, 8, 10, 13] : [5, 8];
        for (const i of ids) this.guPin.set(i, { x: P[i].x, y: Math.min(P[i].y, this.guGround(P[i].x) - 1) });
      }
      // La pose de la que parte esta fase es donde está ahora (así no hay saltos entre fases)
      this.guFrom = P.map((q) => ({ x: q.x, y: q.y }));
      this.guPh = ph;
    }
    this.soft.clear();
    // Última fase: el objetivo es la pose de agachado de la animación normal (la misma con la que se sigue luego), así
    // el paso de la física a la animación no se nota
    const anim = ph === 2 ? this.crouchTargets(dt, body) : null;
    for (const e of Character.GU_POSES[ph]) {
      const i = e[0];
      if (this.guPin.has(i) && !(ph === 2 && u > 0.35)) continue;
      const from = this.guFrom[i], to = anim ? anim[i] : goalOf(Character.GU_POSES[ph], i);
      // Los pies en la última fase tiran fuerte (ahí va el peso); el resto, suave
      const k = ph === 2 && (i === 11 || i === 14) ? 0.35 : GU_SOFT;
      this.soft.set(i, { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u, k });
    }
    for (const [i, q] of this.guPin) {
      if (ph === 2 && u > 0.35) continue;                        // en C, las manos se sueltan pronto
      this.soft.set(i, { x: q.x, y: q.y, k: 0.6 });
    }
  }

  /** La pose de agachado de la animación normal, como puntos del esqueleto del ragdoll */
  private crouchTargets(dt: number, p: BodyState) {
    this.updatePose(dt, { ...p, facing: this.ragFace, crouch: 1, vx: 0, vy: 0, onGround: true, jet: 0, ledge: null, knock: null, stumble: 0 });
    const pos = (sp: Sprite) => ({ x: sp.position.x, y: sp.position.y });
    // El final de un hueso: su sprite está en la articulación y apunta al siguiente (rotación de seg())
    const end = (sp: Sprite, len: number) => {
      const a = sp.rotation + Math.PI / 2;
      return { x: sp.position.x + Math.cos(a) * len, y: sp.position.y + Math.sin(a) * len };
    };
    const T: { x: number; y: number }[] = [];
    T[0] = pos(this.lowerBody); T[1] = pos(this.upperBody); T[2] = pos(this.head);
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 3 : 6, h = i === 0 ? 9 : 12, leg = this.legs[i];
      T[s] = pos(this.armUp[i]); T[s + 1] = pos(this.armLo[i]); T[s + 2] = end(this.armLo[i], L_LO_ARM);
      T[h] = pos(leg.up); T[h + 1] = pos(leg.lo); T[h + 2] = { x: leg.foot.position.x, y: leg.foot.position.y + 1 };
    }
    return T;
  }

  private getupPins() {}

  /** Levantándose: hacia dónde acaba mirando (null = no se está levantando) */
  get standFace(): number | null { return this.ragOn && this.gu >= 0 || this.stand > 0 ? this.ragFace : null; }

  private allSprites(): Sprite[] {
    const out: Sprite[] = [this.lowerBody, this.upperBody, this.head, ...this.shoulders, ...this.armUp, ...this.armLo];
    for (const l of this.legs) out.push(l.up, l.lo, l.foot);
    return out;
  }

  /** ¿Tumbado? (para no dejar pegar ni pisar) */
  get ragdolling() { return this.ragOn; }
  /** Dónde está el cuerpo tumbado (la pelvis) */
  get ragdollX() { return this.gu >= 0 ? this.guX : this.rag.length ? this.rag[0].x : 0; }

  update(dt: number, p: BodyState) {
    dt = Math.min(dt, 1 / 30);
    // Ragdoll: mientras está tumbado, el cuerpo es solo física
    if (p.knock && p.knock.id !== this.ragId) { this.ragId = p.knock.id; this.startRagdoll(p); this.punchT = Infinity; }
    if (this.ragOn) {
      // Se acabó el tiempo tumbado: empieza a levantarse (sigue siendo física, pero con apoyos y poses a las que tiende)
      if (!p.knock && this.gu < 0) this.startGetup(p);
      if (this.gu >= 0) { this.gu += dt; this.getupGoals(dt, p); }
      this.stepRagdoll(dt);
      if (this.gu >= 0) this.getupPins();
      this.poseRagdoll();
      if (this.gu >= GU_PHYS) {
        // Ya agachado sobre los pies: pasa a la animación normal (agachado) y se va estirando
        this.ragOn = false;
        this.gu = -1;
        this.soft.clear();
        this.blend = 1;
        this.stand = 1;
        this.ragPose.clear();
        for (const s of this.allSprites()) this.ragPose.set(s, { x: s.position.x, y: s.position.y, r: s.rotation });
      } else {
        for (const rs of this.rots) rs.apply();
        return;
      }
    }
    // Estirándose: de agachado a de pie, despacio (aún sin control)
    if (this.stand > 0) {
      this.stand = Math.max(0, this.stand - dt / GU_STAND);
      const u = this.stand * this.stand * (3 - 2 * this.stand);
      p = { ...p, facing: this.ragFace, crouch: Math.max(p.crouch ?? 0, u), vx: 0, onGround: true };
    }
    this.updatePose(dt, p);
    if (this.blend > 0) {
      this.blend = Math.max(0, this.blend - dt / GU_BLEND);
      const w = this.blend * this.blend * (3 - 2 * this.blend);
      for (const [s, q] of this.ragPose) {
        s.position.set(Math.round(s.position.x + (q.x - s.position.x) * w), Math.round(s.position.y + (q.y - s.position.y) * w));
        let d = q.r - s.rotation;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        s.rotation += d * w;
      }
    }
    for (const rs of this.rots) rs.apply();
  }

  private updatePose(dt: number, p: BodyState) {
    const lgE = p.ledge;
    const climbing = !!lgE && lgE.climb >= 0;
    this.effort.step(dt, climbing ? (lgE!.pull ? 1 : 0.35) * (1 - clamp((lgE!.climb - 0.55) / 0.3, 0, 1)) : 0, 0.07);
    const eff = clamp(this.effort.value, 0, 1);
    const speed = Math.abs(p.vx);
    const face = p.facing;                                     // el giro es total e instantáneo
    const crouch = p.crouch ?? 0;
    // Puñetazo. Fases: carga (el peso va atrás) → golpe (todo el cuerpo hacia delante) → vuelta
    this.punchT += dt;
    const pk = this.punchT / PUNCH_TIME, WIND = PUNCH_WINDUP;
    const pW = pk >= 1 ? 0 : pk < 0.08 ? smooth01(pk / 0.08) : pk < 0.6 ? 1 : 1 - smooth01((pk - 0.6) / 0.4);   // cuánto manda sobre el brazo
    const charge = pk >= 1 ? 0 : pk < WIND ? smooth01(pk / WIND) : 1 - smooth01((pk - WIND) / 0.08);
    const drive = pk >= 1 || pk < WIND ? 0 : pk < 0.55 ? smooth01((pk - WIND) / 0.06) : 1 - smooth01((pk - 0.55) / 0.45);
    if (pk >= WIND && !this.punchFired && pk < 1) { this.punchFired = true; this.onPunch?.(p.facing); }

    if (!this.ready) {
      for (const leg of this.legs) {
        const x = this.restX(p, leg), y = this.groundAt(x, p.y - 10);
        this.plant(leg, x, y, this.slopeAt(x, y));
        leg.lx = x; leg.ly = y; leg.vx = leg.vy = 0;
      }
      this.baseOff.set(p.y);
      this.gy = p.y;
      this.pelvis.set(p.y - HIP_HEIGHT);
      this.headY.set(-HIP_HEIGHT);
      this.prevY = p.y;
      this.ready = true;
    }

    // La caja física se apoya en su esquina de cuesta arriba, así que en una cuesta queda más alta que el suelo bajo el
    // centro del cuerpo. El personaje se coloca sobre el suelo del centro.
    // Se suaviza la altura del suelo en sí (no la diferencia con la caja): la caja sube y baja de píxel en píxel,
    // pero el suelo bajo el personaje es continuo, así que el cuerpo no da tirones.
    const gyGoal = p.onGround ? clamp(this.groundAt(p.x, p.y - 12), p.y, p.y + 16) : p.y;
    // En el aire va pegada al cuerpo: si se suavizase, al caer rápido se quedaría atrás y al aterrizar los pies se apoyarían en el aire
    if (p.onGround) this.baseOff.step(dt, gyGoal, 0.04); else this.baseOff.set(gyGoal);
    this.gy = this.baseOff.value;

    // ── Peso de "estar en el aire" ───────────────────────────
    // En vez de cambiar de pose de golpe, se mezcla la del suelo con la del aire
    this.air.step(dt, p.onGround ? 0 : 1, AIR_HALFLIFE);
    this.tuck.step(dt, p.vy < 0 ? AIR_TUCK_UP : AIR_TUCK_DOWN, 0.08);
    const airW = clamp(this.air.value, 0, 1);

    // Despegue y aterrizaje: empujones al muelle de la pelvis. El cuerpo se estira al saltar,
    // se encoge al caer y vuelve solo a su sitio.
    if (this.wasGround && !p.onGround && p.vy < 0) this.impact.kick(-JUMP_EXTEND);
    if (!this.wasGround && p.onGround) {
      this.impact.kick(Math.min(this.prevVy * LAND_SQUASH, LAND_SQUASH_MAX));
    }
    this.impact.step(dt, 0, IMPACT_HALFLIFE);

    // ── Ciclo de andar ───────────────────────────────────────
    // Pendiente del suelo bajo el cuerpo (suavizada). En cuestas fuertes el paso se acorta para que las piernas lleguen
    if (p.onGround) {
      const sl = (this.groundAt(p.x + 8, p.y - 14) - this.groundAt(p.x - 8, p.y - 14)) / 16;
      this.slope.step(dt, clamp(sl, -2, 2), SLOPE_HALFLIFE);
    }
    const slopeAbs = Math.abs(this.slope.value);
    // Un paso = una pierna en el aire mientras la otra está apoyada, y luego se cambian. El pie cae a `half` por delante
    // del cuerpo. En cuestas fuertes el paso se acorta para que el pie nunca quede más alto o bajo de lo que la pierna alcanza.
    const half0 = STRIDE_LENGTH / 4;
    // Agachado, pasos cortos: con la cadera baja, una zancada larga no llega al suelo y obligaría a levantarse
    const stride = STRIDE_LENGTH * clamp((FOOT_DROP_MAX - 1) / ((half0 + FOOT_SPACING) * slopeAbs + 0.001) * 1.0, SLOPE_STRIDE_MIN, 1) * (1 - 0.45 * crouch);
    const wantsWalk = p.onGround && speed > 8;
    // Entra en modo correr al pasar de RUN_MIN_SPEED y no sale hasta que va bastante más lento (en cuestas la velocidad baja sola)
    const wasRunning = this.running;
    this.running = p.onGround && this.wasGround && !!p.run && speed > (this.running ? RUN_MIN_SPEED * 0.55 : RUN_MIN_SPEED);
    const runMode = this.running;
    this.runW.step(dt, runMode || (!p.onGround && !!p.run) ? 1 : 0, RUN_HALFLIFE);
    const runW = clamp(this.runW.value, 0, 1);
    if (wantsWalk) this.dir = Math.sign(p.vx) || face;
    this.walking = wantsWalk;
    const half = stride / 4;
    const dur = clamp(stride / (2 * Math.max(speed, 1)), 0.09, 0.5);   // el paso dura lo mismo que la pierna apoyada: sin prisa

    // ── Ciclo de correr ──────────────────────────────────────
    // Cada pierna repite el mismo ciclo, la segunda media vuelta por detrás: apoyo (el pie queda clavado en el suelo)
    // y vuelo (sigue RUN_PATH). Como el ciclo avanza con la distancia, el pie apoyado nunca resbala, vaya a la velocidad que vaya.
    const stanceFrac = 1 - RUN_SWING_FRACTION;
    const stanceLen = RUN_STRIDE * stanceFrac;              // lo que avanza el cuerpo con un pie apoyado
    const land = stanceLen * RUN_LAND;                      // el pie pisa tanto por delante de su cadera...
    const hipOf = (leg: Leg) => p.x + leg.sign * HIP_SIDE * face;
    const entering = runMode && !wasRunning;
    if (entering) {
      // Empieza a correr: el ciclo arranca donde encajan los pies de verdad. Un pie apoyado entre el punto de pisar y el de
      // despegar sigue apoyado, en el momento del ciclo que le corresponde por su posición; el otro va por el aire.
      const rel = this.legs.map((l) => (l.x - hipOf(l)) * face);
      let f = -1, tf = 0;
      for (let k = 0; k < 2; k++) {
        const t = (land - rel[k]) / RUN_STRIDE;
        if (t >= 0 && t < stanceFrac - 0.02 && (f < 0 || rel[k] > rel[f])) { f = k; tf = t; }
      }
      if (f < 0) {                                          // ninguno encaja: el más adelantado apoya, lo más cerca posible
        f = rel[1] > rel[0] ? 1 : 0;
        tf = clamp((land - rel[f]) / RUN_STRIDE, 0, stanceFrac - 0.02);
      }
      this.phase = frac(tf - 0.5 * f);
      for (let i = 0; i < 2; i++) {
        const leg = this.legs[i];
        leg.stance = i === f;
        leg.plantX = leg.x;
        leg.plantY = this.groundAt(leg.x, this.gy - 14);
        leg.liftRel = rel[i];
        leg.swinging = false;
      }
    }
    if (runMode) this.phase = frac(this.phase + Math.abs(p.x - this.prevX) / RUN_STRIDE);
    this.runAge = runMode ? this.runAge + dt : 0;
    if (!runMode && wasRunning && p.onGround) {
      // Deja de correr: los pies apoyados se quedan donde están y los que van por el aire bajan al suelo con un paso corto
      // Si los dos van por el aire, baja antes el que estaba más cerca de pisar: así no pisan a la vez (canguro)
      const both = !this.legs[0].stance && !this.legs[1].stance;
      const tOf = (k: number) => frac(this.phase + 0.5 * k);
      const first = tOf(0) > tOf(1) ? 0 : 1;
      for (let k = 0; k < 2; k++) {
        const leg = this.legs[k];
        if (leg.stance) this.plant(leg, leg.plantX, leg.plantY, leg.rot);
        else {
          leg.swinging = true;
          this.startSwing(leg, hipOf(leg) + this.dir * half * 0.5, both ? (k === first ? 0.1 : 0.22) : 0.14, p);
          leg.arc = Math.min(leg.arc, 3);                      // ya va levantado: solo baja
        }
        leg.stance = false;
      }
    }
    this.prevX = p.x;

    // ── Tropiezo ─────────────────────────────────────────────
    // Al empezar, el pie que va más atrás da un paso rápido y largo hacia delante para no caerse
    const stum = p.stumble ?? 0;
    const mdir = Math.sign(p.vx) || face;
    if (stum > 0 && this.prevStumble === 0 && p.onGround && !runMode) {
      const behind = (l: Leg) => (p.x - l.x) * mdir;
      const k = behind(this.legs[0]) > behind(this.legs[1]) ? 0 : 1;
      const leg = this.legs[k];
      if (leg.swinging) this.retarget(leg, p.x + mdir * half * 1.6, p);
      else this.startSwing(leg, p.x + mdir * half * 1.6, 0.13, p);
      this.lastStep = k;
    }
    this.prevStumble = stum;

    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i];
      const other = this.legs[1 - i];

      if (runMode) {
        const t = frac(this.phase + 0.5 * i);
        const hx = hipOf(leg);
        let tx: number, ty: number;
        if (t < stanceFrac) {
          if (!leg.stance) {                       // acaba de pisar
            leg.stance = true;
            leg.plantX = leg.x;
            // (sobre un precipicio no busca suelo más abajo de lo que una pierna puede llegar)
            leg.plantY = Math.min(this.groundAt(leg.x, this.gy - 14), this.gy + 24);
            leg.rot = this.slopeAt(leg.plantX, leg.plantY);
            // Si el suelo real está más abajo (o arriba) de donde llegaba el pie (cuestas fuertes), el pie baja hasta él
            // poco a poco en vez de saltar; y con él la pelvis, que si no se teletransportaba
            leg.offX = 0;
            leg.offY = leg.y - leg.plantY;
            if (p.onGround && this.onStep) this.onStep(leg.plantX, leg.plantY, p.vx);
          }
          tx = leg.plantX;
          ty = leg.groundY = leg.plantY;
        } else {
          if (leg.stance) {                        // acaba de despegar
            leg.stance = false;
            leg.liftRel = (leg.x - hx) * face;
          }
          const u = (t - stanceFrac) / RUN_SWING_FRACTION;
          const path = runPath(u, leg.liftRel, land, 0.6, 0, -RUN_STRIDE * RUN_SWING_FRACTION);
          tx = hx + path.rx * face;
          const g = clamp(this.groundAt(tx, this.gy - 14), this.gy - 12, this.gy + 12);
          leg.groundY = g;
          ty = g - path.h;
          leg.rot = path.rot * face;
        }
        if (entering) { leg.offX = leg.x - tx; leg.offY = leg.y - ty; }
        const k = Math.exp(-dt / 0.06);
        leg.offX *= k; leg.offY *= k;
        leg.x = tx + leg.offX;
        leg.y = ty + leg.offY;
      } else if (p.onGround) {
        const lagOf = (l: Leg) => (p.x + l.sign * FOOT_SPACING * face - l.x) * this.dir;   // cuánto se ha quedado atrás el pie
        if (wantsWalk) {
          // Da el paso la pierna que más atrás se ha quedado, en cuanto la otra ha pisado. Así se alternan siempre
          // y se adaptan al terreno y a la velocidad sin fases que se desajusten.
          // Se alternan siempre: da el paso la pierna que no lo dio la última vez. Solo se salta el turno si la otra se ha
          // quedado claramente más atrás (al aterrizar, al girarse...). Comparar solo "cuál va más atrás" no vale: la separación
          // lateral de los pies es casi medio paso, y a veces la misma pierna daba dos pasos seguidos (andar de canguro).
          const myTurn = this.lastStep !== i || lagOf(leg) > lagOf(other) + half;
          if (!leg.swinging && !other.swinging && myTurn && lagOf(leg) >= half * 0.5) {
            this.startSwing(leg, p.x + p.vx * dur + this.dir * half + leg.sign * FOOT_SPACING * face, dur, p);
            this.lastStep = i;
          }
        } else if (!leg.swinging && !other.swinging && Math.abs(leg.x - this.restX(p, leg)) > 3) {
          this.startSwing(leg, this.restX(p, leg), 0.16, p);   // parado, los pies se juntan
        }
        // Si la pierna no llegase, da el paso ya (aunque la otra esté en el aire) en vez de estirarse.
        // Si la otra está en el aire, este paso es muy rápido: así pisa antes que ella y no acaban moviéndose a la vez (canguro).
        if (!leg.swinging) {
          const hx = hipOf(leg);
          if (Math.hypot(leg.x - hx, leg.y - FOOT_H - this.pelvis.value - HIP_DY) > LEG_REACH + 2) {
            this.startSwing(leg, this.restX(p, leg) + this.dir * 4, other.swinging ? Math.max(0.04, Math.min(0.08, other.dur * (1 - other.t) * 0.5)) : 0.14, p);
            this.lastStep = i;
          }
        }

        // Si el cuerpo cambia de rumbo en mitad de un paso, el pie se reorienta hacia dónde va ahora, en vez de seguir hacia atrás
        if (leg.swinging && wantsWalk) {
          const rem = Math.max(leg.dur * (1 - leg.t), 0.08);
          const ideal = p.x + p.vx * rem + this.dir * half + leg.sign * FOOT_SPACING * face;
          if (Math.abs(ideal - leg.wantX) > 7) this.retarget(leg, ideal, p);
        }

        if (leg.swinging) {
          leg.t += dt / leg.dur;
          if (leg.t >= 1) {
            this.plant(leg, leg.toX, leg.toY, leg.toRot);
            if (p.onGround && this.onStep) this.onStep(leg.toX, leg.toY, p.vx);
          } else {
            const t = leg.t, e = t * t * (3 - 2 * t);           // acelera y frena
            const h10 = (t - 2 * t * t + t * t * t) * leg.dur;    // empieza con la velocidad que ya llevaba el pie (sin frenazo)
            leg.x = mix(leg.fromX, leg.toX, e) + h10 * leg.v0x;
            leg.groundY = mix(leg.fromY, leg.toY, e);
            leg.y = leg.groundY - Math.sin(t * Math.PI) * leg.arc + h10 * leg.v0y;
            // El pie rueda: la punta baja al despegar y sube al llegar, como al andar de verdad
            leg.rot = mix(leg.fromRot, leg.toRot, e) - Math.sin(leg.t * Math.PI * 2) * FOOT_ROLL * this.dir;
          }
        }
      }

      // ── En el aire ──
      // Los pies van respecto al cuerpo, con muelles: salen de la pose que tenían al despegar y van hacia la del aire.
      // Subiendo, la pierna de delante sube la rodilla y la de detrás se queda estirada atrás; cayendo, se juntan
      // y bajan un poco por delante para recibir el suelo.
      if (!p.onGround) {
        if (this.wasGround) {
          if (i === 0) {
            const fwd = this.legs.map((l) => (l.x - hipOf(l)) * face + (l.swinging || (runMode && !l.stance) ? 6 : 0));
            this.airFront = fwd[1] >= fwd[0] ? 1 : 0;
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
        const front = i === this.airFront ? 1 : -1;
        const spread = AIR_LEG_SPREAD * clamp(speed / 90, 0.25, 1);
        const rising = clamp(-p.vy / 200, 0, 1);              // 1 = subiendo rápido, 0 = en lo alto o cayendo
        const tx = leg.sign * FOOT_SPACING * 0.5 + front * mix(2, spread, rising);
        const ty = -mix(AIR_TUCK_DOWN + (front > 0 ? 2 : 0), front > 0 ? this.tuck.value + 3 : 1, rising);
        const trot = front > 0 ? mix(-0.1, 0.2, rising) : mix(0.1, 0.7, rising);
        // Subiendo a un borde: las piernas patalean contra la pared buscando apoyo
        const kick = Math.sin(this.swingT * 13 + i * Math.PI);
        const etx = tx + eff * (3 + kick * 5), ety = ty - eff * (3 + (1 + Math.cos(this.swingT * 13 + i * Math.PI)) * 4);
        leg.airX.step(dt, etx, eff > 0.05 ? 0.03 : AIR_LEG_HALFLIFE);
        leg.airY.step(dt, ety, eff > 0.05 ? 0.03 : AIR_LEG_HALFLIFE);
        leg.airRot.step(dt, trot, AIR_LEG_HALFLIFE);
        leg.x = p.x + leg.airX.value * face;
        leg.y = leg.groundY = p.y + leg.airY.value;
        leg.rot = leg.airRot.value * face;
      } else if (!this.wasGround) {
        // Aterrizaje: los dos pies se apoyan donde estén, en el suelo que haya debajo. Si un pie iba por encima del suelo,
        // baja con un paso rapidísimo en vez de pegarse de golpe.
        const gx = leg.x, gyy = this.groundAt(gx, p.y - 14);
        if (gyy - leg.y > 1.5) {
          leg.swinging = true;
          this.startSwing(leg, gx + leg.vx * 0.03, 0.07, p);
          leg.arc = 0;
        } else this.plant(leg, gx, gyy, this.slopeAt(gx, gyy));
      }
    }

    for (const leg of this.legs) {
      leg.vx = (leg.x - leg.lx) / dt; leg.vy = (leg.y - leg.ly) / dt;
      leg.lx = leg.x; leg.ly = leg.y;
    }
    this.wasGround = p.onGround;
    this.prevVy = p.vy;

    // ── Pelvis ───────────────────────────────────────────────
    // Va con el cuerpo físico (que ya sigue el suelo), no con los pies: así nunca se hunde ni tiembla cuando
    // un pie cambia de sitio. Solo baja un poco en las cuestas. Después, los pies mandan: la cadera no puede
    // quedar tan alta que la pierna no llegue, ni tan baja que se doble del todo.
    const [far, near] = this.legs;
    // El cuerpo sube cuando una pierna pasa por el aire y baja cuando los dos pies están apoyados
    const swingSin = this.legs.map((l) => (l.swinging ? Math.sin(l.t * Math.PI) : 0));
    const bobWalk = this.walking ? -WALK_BOB * Math.max(...swingSin) : 0;
    const ground = this.gy - HIP_HEIGHT + RUN_HIP_DROP * runW + bobWalk * (1 - runW) + SLOPE_DIP * Math.min(1, slopeAbs) + CROUCH_DROP * crouch + this.impact.value + stum * 4 + (charge * 0.8 + drive) * PUNCH_DIP;
    // El muelle siempre va un poco por detrás de algo que sube o baja a velocidad constante (una cuesta). Se compensa
    // para que el cuerpo no se hunda al subir.
    this.vyF = mix(this.vyF, (p.y - this.prevY) / dt, 1 - Math.exp(-dt / 0.08));
    // En el aire la pelvis viaja con el cuerpo (si no, el muelle se queda atrás al subir rápido y las piernas se aplastan,
    // y al caer se estiran). El muelle solo suaviza la pose respecto al cuerpo.
    if (!p.onGround) this.pelvis.value += p.y - this.prevY;
    this.prevY = p.y;
    const lead = clamp(this.vyF, -200, 200) * 1.4427 * PELVIS_HALFLIFE;
    let goal = mix(ground + lead, p.y - HIP_HEIGHT - 2 + this.impact.value, airW);
    // Agachado, las rodillas se doblan mucho más (si no, la pelvis apenas baja y la cabeza se mete en el techo)
    const legMin = mix(mix(LEG_MIN, RUN_LEG_MIN, runW), CROUCH_LEG_MIN, crouch);
    let pMin = -Infinity, pMax = Infinity;
    for (const leg of this.legs) {
      const dx = Math.abs(leg.x - (p.x + leg.sign * HIP_SIDE * face));
      const ay = leg.y - FOOT_H;
      if (dx < LEG_REACH) pMin = Math.max(pMin, ay - Math.sqrt(LEG_REACH * LEG_REACH - dx * dx) - HIP_DY);
      if (dx < legMin) pMax = Math.min(pMax, ay - Math.sqrt(legMin * legMin - dx * dx) - HIP_DY);
    }
    goal = clamp(goal, pMin, Math.max(pMin, pMax));
    this.pelvis.step(dt, goal, PELVIS_HALFLIFE);
    // Que la pierna llegue al pie es obligatorio (si no, se vería separada). Que no se doble demasiado lo corrige el muelle, sin tirones.
    // ...pero sin teletransportarse: baja deprisa, como mucho 5 px por fotograma (mientras, el pie se queda donde llega)
    if (this.pelvis.value < pMin) { this.pelvis.value = Math.min(pMin, this.pelvis.value + 300 * dt); this.pelvis.vel = Math.max(this.pelvis.vel, 0); }
    void far; void near;

    // Al correr el cuerpo baja a mitad del apoyo (amortigua) y sube en la fase de vuelo. Va fuera del muelle para que
    // marque bien el ritmo; solo la limita que las piernas lleguen a los pies.
    const bobRun = runMode ? RUN_BOB * Math.cos(4 * Math.PI * (this.phase - stanceFrac * 0.5)) * runW : 0;
    const px = p.x;
    const py = Math.max(this.pelvis.value + bobRun, Math.min(pMin, this.pelvis.value));
    // Inclinación: hacia delante al ir rápido y al correr, y hacia la cuesta (cuesta arriba hacia delante, abajo hacia atrás)
    this.lean.step(dt, clamp(p.vx * BODY_LEAN, -3.5, 3.5) + RUN_LEAN * runW * face + crouch * 4 * face + (drive - charge * 0.6) * PUNCH_LUNGE * face, POSE_HALFLIFE);
    // La parte de arriba del cuerpo (torso, cabeza y brazos) gira como un bloque alrededor de la pelvis: solo hacia delante,
    // al subir una cuesta andando o corriendo. Cuesta abajo, parado o en el aire, se mantiene erguido.
    const uphill = -this.slope.value * face;                    // > 0 si la cuesta sube hacia donde mira
    const tiltGoal = p.onGround ? clamp(uphill * SLOPE_TILT, 0, SLOPE_TILT_MAX) * clamp(speed / 60, 0, 1) * (1 - airW) * face : 0;
    // Tropezando, el torso se va hacia delante (deprisa) y vuelve
    // Subiendo a un borde: el torso se echa hacia delante, sobre el borde
    // Agachado: encorvado hacia delante (así la cabeza cabe bajo techos bajos)
    this.tilt.step(dt, tiltGoal + stum * STUMBLE_PITCH * mdir + eff * 0.4 * face + crouch * CROUCH_HUNCH * face + (drive * PUNCH_TWIST - charge * PUNCH_TWIST * 0.6) * face, stum > 0.01 || pW > 0.01 ? 0.05 : 0.12);
    const th = this.tilt.value, ct = Math.cos(th), st = Math.sin(th);
    const lean = this.lean.value;

    // La cabeza sigue la altura del cuerpo (respecto al suelo) con un poco de retraso: rebota al trotar y al aterrizar
    const ref = py - this.gy;
    this.headY.step(dt, ref, HEAD_LAG);
    const headOff = clamp(this.headY.value - ref, -1.5, 1.5);

    // ── Píxeles ──────────────────────────────────────────────
    // Solo se redondea la pelvis; cada pieza va a una distancia entera de su padre. Si cada pieza se redondease por su
    // cuenta, unas cruzarían el medio píxel antes que otras y el cuerpo temblaría.
    // Con histéresis: la pelvis solo cambia de píxel cuando se ha movido claramente, no al oscilar en el medio píxel
    if (Math.abs(px - this.rx) > 0.7) this.rx = Math.round(px);
    if (Math.abs(py - this.ry) > 0.7) this.ry = Math.round(py);
    const rx = this.rx, ry = this.ry;
    const r = Math.round;

    // ── Torso y cabeza ───────────────────────────────────────
    // Un punto de la parte de arriba (respecto a la pelvis), girado con la inclinación
    const upX = (dx: number, dy: number) => rx + r(dx * ct - dy * st);
    const upY = (dx: number, dy: number) => ry + r(dx * st + dy * ct);
    this.lowerBody.position.set(rx, ry);
    this.lowerBody.scale.x = face;
    this.upperBody.position.set(upX(lean * 0.5, TORSO_DY), upY(lean * 0.5, TORSO_DY));
    this.upperBody.scale.x = face;
    this.upperBody.rotation = th;
    const hdx = lean, hdy = TORSO_DY + HEAD_DY + headOff;
    const hx = upX(hdx, hdy), hy = upY(hdx, hdy);
    this.head.position.set(hx, hy);
    // Mirar al ratón: si queda claramente detrás, la cabeza se gira hacia ese lado (el cuerpo no); con margen para que no
    // cambie una y otra vez cuando el ratón está justo encima
    if (!this.lookAt) this.headFace = face;
    else {
      const ddx = this.lookAt.x - hx;
      if (ddx * face > 4) this.headFace = face;
      else if (ddx * face < -10) this.headFace = -face;
    }
    const hf = this.headFace;
    this.head.scale.x = hf;
    // Mirar al ratón: el ángulo respecto a "al frente", con límites; si el ratón queda detrás, vuelve a mirar al frente.
    // Se suma a la inclinación de siempre (agachado, tropiezos...) y se suaviza
    let lookGoal = 0;
    if (this.lookAt) {
      const dx = Math.abs(this.lookAt.x - hx), dy = this.lookAt.y - hy;
      const a = Math.atan2(dy, Math.max(dx, 1e-3));
      const side = clamp(dx / 12, 0, 1);                               // justo encima o debajo: poco giro
      lookGoal = clamp(a - th * hf, -HEAD_LOOK_UP, HEAD_LOOK_DOWN) * side;
    }
    this.lookA += (lookGoal - this.lookA) * (1 - Math.exp(-dt * HEAD_LOOK_SPEED));
    this.head.rotation = th + hf * this.lookA;

    // ── Piernas ──────────────────────────────────────────────
    for (const leg of this.legs) {
      const hx = rx + leg.sign * HIP_SIDE * face, hy = ry + HIP_DY;
      const ax = leg.x, ay = leg.y - FOOT_H;
      const k = ik(hx, hy, ax, ay, L_UP_LEG, L_LO_LEG, -face);     // la rodilla se dobla hacia delante
      leg.kox = hyst(leg.kox, k.kx - hx); leg.koy = hyst(leg.koy, k.ky - hy);
      const kx = hx + leg.kox, ky = hy + leg.koy;                 // la rodilla, a distancia entera de la cadera
      seg(leg.up, hx, hy, k.kx, k.ky);
      seg(leg.lo, kx, ky, k.ex, k.ey);
      leg.foot.position.set(r(k.ex), r(k.ey) - 1);           // el pie va en el mundo (si no, resbalaría al apoyarse)
      leg.foot.scale.x = face;
      leg.foot.rotation = leg.rot;
    }

    // Agarrado a un borde: la mano de atrás va a él. Al terminar de subir lo suelta poco a poco
    const lg = p.ledge;
    if (lg) { this.gripAt.x = lg.x; this.gripAt.y = lg.y; }
    this.grip.step(dt, lg && lg.climb < 0.75 ? 1 : 0, lg && lg.climb < 0.75 ? 0.04 : 0.1);
    const gripW = clamp(this.grip.value, 0, 1);

    // ── Brazos ───────────────────────────────────────────────
    // Cuelgan rectos del hombro y se balancean como un péndulo, al contrario que las piernas.
    // Los ángulos van en el espacio de "hacia donde mira": positivo = hacia delante.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;                           // hombro lejano adelantado y cercano atrasado (igual que las caderas)
      const sdx = lean * 0.5 + side * SHOULDER_SIDE * face, sdy = TORSO_DY + SHOULDER_DY;
      this.shoulders[i].position.set(upX(sdx, sdy), upY(sdx, sdy));
      this.shoulders[i].scale.x = side * face;
      this.shoulders[i].rotation = th;
      const ax = upX(sdx, sdy + 3), ay = upY(sdx, sdy + 3);

      // En el suelo siguen al pie contrario; en el aire van atrás al subir y delante al caer
      const opposite = this.legs[1 - i];                       // cada brazo va con la pierna del otro lado
      const fwd = clamp(((opposite.x - px) * face) / 14, -1, 1);
      const walkUp = fwd * ARM_SWING + crouch * 0.25;
      const walkLo = walkUp + ARM_ELBOW + Math.max(0, fwd) * 0.45 + crouch * 0.2;
      // Al correr los brazos siguen el ciclo de la pierna contraria: delante el codo va doblado y la mano alta,
      // detrás el brazo se estira hacia atrás
      const fwdRun = Math.cos(2 * Math.PI * (frac(this.phase + 0.5 * (1 - i)) + 0.08));
      const runUp = fwdRun * RUN_ARM_SWING * (fwdRun > 0 ? 1.1 : 0.85);
      const runLo = runUp + mix(RUN_ELBOW_BACK, RUN_ELBOW_FWD, (fwdRun + 1) / 2);
      const groundUp0 = mix(walkUp, runUp, runW);
      const groundLo0 = mix(walkLo, runLo, runW);
      // Tropezando, los brazos van hacia delante a buscar el equilibrio
      const groundUp1 = mix(groundUp0, 1.3 - i * 0.35, stum * 0.9);
      const groundLo = mix(groundLo0, 1.3 - i * 0.35 + 0.7, stum * 0.9);
      const airUp = mix(ARM_AIR_RISE, ARM_AIR_FALL, clamp(p.vy / 220 + 0.5, 0, 1));
      const a = this.armA[i];
      // Al correr los brazos siguen el ritmo de cerca, pero no nada más empezar: ahí el ciclo arranca en el momento que
      // encaja con los pies, que puede no ser el que llevaban los brazos (si no, darían un latigazo)
      const armHL = mix(POSE_HALFLIFE, 0.03, runW * clamp(this.runAge / 0.3, 0, 1));
      a.up.step(dt, mix(groundUp1, airUp, airW), armHL);
      a.lo.step(dt, mix(groundLo, airUp + ARM_ELBOW + 0.5, airW), armHL);

      // Que el brazo no atraviese el suelo: si el codo o la mano caerían en la roca, busca el giro más pequeño
      // (hacia un lado u otro) que los deja en el aire. Va con muelle, así no da saltos.
      const u0 = a.up.value * face - th, l0 = a.lo.value * face - th;   // los brazos giran con el torso
      const inRock = (o: number) => {
        const ux = ax + Math.sin(u0 + o) * L_UP_ARM, uy = ay + Math.cos(u0 + o) * L_UP_ARM;
        const sl = Math.sin(l0 + o), cl = Math.cos(l0 + o);
        return this.solid(ux, uy) || this.solid(ux + sl * L_LO_ARM * 0.6, uy + cl * L_LO_ARM * 0.6) || this.solid(ux + sl * L_LO_ARM, uy + cl * L_LO_ARM);
      };
      // Prueba primero hacia el lado al que ya se estaba apartando, así no salta de un lado a otro
      const fx = this.armFix[i];
      const pref = fx.value < 0 ? -1 : 1;
      let need = 0;
      if (inRock(0) && !(gripW > 0.05 && (i === 0 || eff > 0.05))) {
        for (let k = 1; k <= 10; k++) {
          const o = k * 0.1;
          if (!inRock(pref * o)) { need = pref * o; break; }
          if (!inRock(-pref * o)) { need = -pref * o; break; }
        }
      }
      fx.step(dt, need, 0.07);                                  // siempre con muelle: nada de saltos
      let aUp = u0 + this.armFix[i].value, aLo = l0 + this.armFix[i].value;
      // La mano de atrás agarra al colgarse; subiendo, la otra también se apoya en el borde y tiran las dos
      const wArm = i === 0 ? gripW : gripW * eff;
      if (wArm > 0.001) {
        // IK hasta el borde (el codo se dobla hacia fuera de la pared). Se mezcla por el camino corto del ángulo
        const k = ik(ax, ay, this.gripAt.x + (i === 1 ? face * 5 : 0), this.gripAt.y - 1, L_UP_ARM, L_LO_ARM, face);
        const gUp = Math.atan2(k.kx - ax, k.ky - ay), gLo = Math.atan2(k.ex - k.kx, k.ey - k.ky);
        const wrap = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));
        aUp += wrap(gUp - aUp) * wArm;
        aLo += wrap(gLo - aLo) * wArm;
      }
      // Puñetazo: recoge el brazo atrás (codo doblado) y lo lanza hacia el objetivo. Va con un muelle que se pasa un
      // poco y rebota (inercia del brazo). El otro brazo se va atrás para compensar el giro del cuerpo.
      if (pW > 0.001 && gripW < 0.05) {
        const wrap = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));
        if (i === this.punchArm) {
          let aim = face * Math.PI / 2;                         // al frente
          if (this.lookAt) {
            // Desde el centro del cuerpo (no desde el hombro, que se mueve con el golpe y está a un lado): si el ratón
            // queda justo encima o debajo, el golpe va arriba o abajo (con el límite), nunca al frente por error
            const dx = Math.max((this.lookAt.x - px) * face, 0.5) * face, dy = this.lookAt.y - ay;
            aim = Math.atan2(dx, dy);
          }
          const elev = clamp(aim * face - Math.PI / 2, -PUNCH_AIM_LIMIT, PUNCH_AIM_LIMIT);
          aim = (Math.PI / 2 + elev) * face;
          const pa = this.pa;
          if (!pa.init) { pa.up = aUp; pa.lo = aLo; pa.upV = pa.loV = 0; pa.init = true; }
          const striking = pk >= WIND;
          let gUp = striking ? aim : aim - face * 2.4;         // carga: codo atrás y abajo
          let gLo = striking ? aim : aim + face * 0.6;         //        puño junto al pecho
          // Lo primero sólido en la línea del golpe: el puño llega justo ahí (con el codo doblado) y no lo atraviesa
          const dxA = Math.sin(aim), dyA = Math.cos(aim), reach = L_UP_ARM + L_LO_ARM;
          let contact = reach;
          for (let d = 6; d <= reach; d++) if (this.solid(ax + dxA * d, ay + dyA * d)) { contact = d - 1; break; }
          if (striking && contact < reach) {
            const k = ik(ax, ay, ax + dxA * contact, ay + dyA * contact, L_UP_ARM, L_LO_ARM, face);
            gUp = Math.atan2(k.kx - ax, k.ky - ay); gLo = Math.atan2(k.ex - k.kx, k.ey - k.ky);
          }
          // Cargando, despacio y sin rebote; golpeando, muy rápido y poco amortiguado (se pasa y vuelve)
          const w0 = striking ? PUNCH_SNAP : 16, z = striking ? 0.5 : 0.9;
          for (let n = 0; n < 2; n++) {
            const h = dt / 2;
            pa.upV += (w0 * w0 * wrap(gUp - pa.up) - 2 * z * w0 * pa.upV) * h; pa.up += pa.upV * h;
            // el antebrazo va un poco por detrás del brazo (latigazo)
            const wl = w0 * 0.85;
            pa.loV += (wl * wl * wrap(gLo - pa.lo) - 2 * z * wl * pa.loV) * h; pa.lo += pa.loV * h;
          }
          // El puño: si toca roca (o una criatura) mientras golpea, se frena en seco (impacto) una sola vez
          if (striking && !this.punchHit) {
            const ex = ax + Math.sin(pa.up) * L_UP_ARM, ey = ay + Math.cos(pa.up) * L_UP_ARM;
            const hx = ex + Math.sin(pa.lo) * L_LO_ARM, hy = ey + Math.cos(pa.lo) * L_LO_ARM;
            const out = (hx - ax) * dxA + (hy - ay) * dyA;          // lo que ha avanzado el puño en la línea del golpe
            const rock = contact < reach && out >= contact - 1.5;
            const hit = rock || (out > 8 && !!this.punchProbe?.(hx, hy, dxA, dyA));
            if (hit) {
              this.punchHit = true;
              pa.upV *= -0.15; pa.loV *= -0.15;                      // rebota un poco: se nota el choque
              this.onPunchHit?.(rock ? ax + dxA * (contact + 1) : hx, rock ? ay + dyA * (contact + 1) : hy, dxA, dyA);
            }
          }
          aUp += wrap(pa.up - aUp) * pW;
          aLo += wrap(pa.lo - aLo) * pW;
        } else {
          const back = -face * 0.7, w = (drive * 0.8 + charge * 0.2) * pW;   // al golpear, el otro brazo atrás y doblado
          aUp += wrap(back - aUp) * w;
          aLo += wrap(back + face * 1.6 - aLo) * w;
        }
      }
      const eo = this.elbow[i];
      eo.x = hyst(eo.x, Math.sin(aUp) * L_UP_ARM); eo.y = hyst(eo.y, Math.cos(aUp) * L_UP_ARM);
      const ex = ax + eo.x, ey = ay + eo.y;                       // codo a distancia entera del hombro
      this.armUp[i].position.set(ax, ay);
      this.armUp[i].rotation = -aUp;
      this.armLo[i].position.set(ex, ey);
      this.armLo[i].rotation = -aLo;
    }

    // ── Colgado: balanceo ────────────────────────────────────
    // Péndulo alrededor de la mano. Al agarrarse lleva un empujón (el cuerpo sigue un poco hacia donde iba y vuelve),
    // y luego se queda meciéndose suave. Positivo = el cuerpo se aparta de la pared.
    const hangNow = !!lg && lg.climb < 0;
    if (hangNow && !this.hanging) this.swingV += 0.55 + Math.min(0.5, Math.abs(this.vyF) * 0.002);
    this.hanging = hangNow;
    this.swingT += dt;
    const idle = hangNow ? Math.sin(this.swingT * 1.7) * 0.6 : 0;            // un poco de vaivén siempre
    this.swingV += (-26 * this.swing - (hangNow ? 1.4 : 9) * this.swingV + idle) * dt;
    this.swing += this.swingV * dt;
    this.swing = Math.max(-0.04, Math.min(0.22, this.swing));                 // hacia la pared casi nada: chocaría
    const sw = this.swing * gripW * (lg ? lg.dir : this.dir);
    // Tirando con fuerza: el cuerpo tiembla un píxel (no las manos, que están agarradas)
    if (eff > 0.3 && lg && lg.pull) {
      const shake = Math.round(Math.sin(this.swingT * 47) * 0.9 * eff);
      if (shake !== 0) for (let j = 0; j < this.container.children.length; j++) {
        const c = this.container.children[j];
        if (c !== this.armLo[0] && c !== this.armLo[1]) c.position.x += shake;
      }
    }
    if (Math.abs(sw) > 0.002) {
      const gx = this.gripAt.x, gy = this.gripAt.y, cs = Math.cos(sw), sn = Math.sin(sw);
      for (const c of this.container.children) {
        const dx = c.position.x - gx, dy = c.position.y - gy;
        c.position.set(Math.round(gx + dx * cs - dy * sn), Math.round(gy + dx * sn + dy * cs));
        c.rotation += sw;
      }
    }

    // ── Jetpack: inclinación ─────────────────────────────────
    // Todo el cuerpo se inclina hacia donde empuja, girando alrededor de la pelvis
    // Péndulo: tiende a inclinarse hacia donde empuja, pero se pasa y rebota; al acelerar de lado el cuerpo se queda
    // atrás (inercia) y mientras el motor va, la turbulencia lo sacude. En el suelo se endereza enseguida.
    {
      const jet = p.jet ?? 0, h = Math.min(dt, 1 / 30);
      this.jetT += h;
      const acc = (p.vx - this.jetVx) / Math.max(h, 1e-3);
      this.jetVx = p.vx;
      const goal = jet * (p.jetX ?? 0) * JET_TILT;
      const t = this.jetT;
      const turb = jet * JET_TURBULENCE * (Math.sin(t * 13.1) * 0.5 + Math.sin(t * 7.7 + 1.3) * 0.35 + Math.sin(t * 23.3 + 0.4) * 0.25);
      const damp = p.onGround ? 14 : JET_WOBBLE_DAMP;
      const torque = -JET_WOBBLE_STIFF * (this.jetA - goal) - damp * this.jetW - clamp(acc, -900, 900) * JET_SWAY + turb;
      this.jetW += torque * h;
      this.jetA = clamp(this.jetA + this.jetW * h, -0.75, 0.75);
    }
    const jl = this.jetA;
    if (Math.abs(jl) > 0.002) {
      const gx = this.rx, gy = this.ry, cs = Math.cos(jl), sn = Math.sin(jl);
      for (const c of this.container.children) {
        const dx = c.position.x - gx, dy = c.position.y - gy;
        c.position.set(Math.round(gx + dx * cs - dy * sn), Math.round(gy + dx * sn + dy * cs));
        c.rotation += jl;
      }
    }

    // Boquilla del jetpack: detrás de la espalda, a la altura del pecho; el chorro va hacia abajo, inclinado con el cuerpo
    {
      const ang = this.tilt.value + jl, cs = Math.cos(ang), sn = Math.sin(ang);
      const bx = -face * JET_NOZZLE_BACK, by = JET_NOZZLE_DOWN;
      this.nozzle.x = this.upperBody.position.x + bx * cs - by * sn;
      this.nozzle.y = this.upperBody.position.y + bx * sn + by * cs;
      this.nozzle.dx = -Math.sin(jl); this.nozzle.dy = Math.cos(jl);
    }

    // ── RotSprite ────────────────────────────────────────────
    // Las piezas giradas se cambian por su imagen ya girada con RotSprite (sin dientes ni parpadeo)
  }
}
