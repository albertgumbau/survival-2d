import { RotSprite } from '../render/rotsprite';
import { Container, Sprite, Texture } from 'pixi.js';
import { World } from '../world/world';
import { isGround, isSolid } from '../world/tiles';
import { SHOULDER_BACK, SHOULDER_FRONT, Flesh } from './flesh';
import { Spring } from '../core/spring';
import {
  HARD_LAND_VY, BODY_GRID, JUMP_STYLE, HARD_LAND_RANGE, HARD_LAND_DIP, HARD_LAND_FOLD, JUMP_CHEST, JUMP_LOAD_DIP, JUMP_LOAD_LEAN, MAX_FALL_SPEED, RAGDOLL_GRAVITY, GU_STEPS, GU_EASE, GU_HOLD, GU_STAND, GU_BLEND, GU_SOFT, GU_DAMP, RAGDOLL_BOUNCE, RAGDOLL_THUD, RAGDOLL_FRICTION,
  JET_NOZZLE_BACK, JET_NOZZLE_DOWN, PUNCH_TIME, PUNCH_LUNGE, PUNCH_AIM_LIMIT, PUNCH_WINDUP, PUNCH_SNAP, PUNCH_DIP, PUNCH_TWIST,
  HIP_HEIGHT, FOOT_SPACING, STRIDE_LENGTH, STEP_HEIGHT, FOOT_ROLL, WALK_BOB,
  LEG_MIN_BEND, SLOPE_DIP, SLOPE_STRIDE_MIN, SLOPE_HALFLIFE, FOOT_RISE_MAX, FOOT_DROP_MAX, FAR_LIMB_TINT,
  PELVIS_HALFLIFE, POSE_HALFLIFE, AIR_HALFLIFE,
  IMPACT_HALFLIFE, JUMP_EXTEND, LAND_SQUASH, LAND_SQUASH_MAX, AIR_TUCK_UP, AIR_TUCK_DOWN,
  ARM_SWING, ARM_ELBOW, BODY_LEAN, SLOPE_TILT, SLOPE_TILT_MAX, HEAD_LAG, CROUCH_DROP,
  RUN_MIN_SPEED, RUN_STRIDE, RUN_SWING_FRACTION, RUN_LAND, RUN_TRAIL, RUN_KICK_HEIGHT, RUN_KNEE_HEIGHT, RUN_REACH,
  RUN_LEG_MIN, CROUCH_LEG_MIN, CROUCH_HUNCH, RUN_HIP_DROP, RUN_BOB, RUN_LEAN,
  RUN_ARM_SWING, RUN_ELBOW_FWD, RUN_ELBOW_BACK, RUN_HALFLIFE,
  AIR_LEG_SPREAD, AIR_LEG_HALFLIFE, HEAD_LOOK_UP, HEAD_LOOK_DOWN, HEAD_LOOK_SPEED } from '../config';

export const CHAR_PARTS = [
  'head', 'upper_body', 'lower_body', 'shoulder', 'upper_arm', 'lower_arm', 'upper_leg', 'lower_leg', 'foot',
] as const;

// ── Esqueleto (medidas en píxeles de sprite) ──
const L_UP_LEG = 13, L_LO_LEG = 17;          // hueso = distancia entre articulaciones (algo menos que el sprite, para que solapen)
const LEG_REACH = (L_UP_LEG + L_LO_LEG) * 0.99;   // lo máximo que estira una pierna sin quedar del todo recta
const LEG_MIN = LEG_MIN_BEND;                      // lo máximo que se dobla (distancia mínima cadera-tobillo)
const L_UP_ARM = 14, L_LO_ARM = 13;
// Levantarse: postura de cada paso [adelante, altura sobre el suelo] de pelvis, pecho y cabeza (el último lo pone la animación)
const GU_BODY: [number, number][][] = [
  [[-1, 6], [10, 9], [21, 15]],        // tumbado, levanta la cabeza y apoya una mano
  [[-1, 7], [9, 14], [18, 23]],        // la otra: el pecho se despega
  [[-2, 12], [8, 18], [17, 27]],       // una rodilla debajo
  [[-3, 17], [7, 22], [16, 31]],       // y la otra: a cuatro patas
  [[-2, 19], [4, 29], [8, 41]],        // un pie delante, la mano al muslo, el tronco sube
  [[0, 0], [0, 0], [0, 0]],
];
const GU_FOOT = 9;                           // dónde queda el pie adelantado en esas posturas
const GU_CROUCH = 0.45;                      // lo agachado que está al ponerse sobre los dos pies (0..1; con el techo bajo, más)
const GU_REACH = 130;                        // lo más rápido que lleva una mano o un pie a su sitio (px/s)
const GU_FAST = 210;                         // y lo más rápido que se mueve cualquier parte del cuerpo (px/s)
const GU_PATIENCE = 1.7;                     // si algo no llega a su sitio, a las tantas veces su tiempo se sigue igual
const REACH_TIME = 0.16;                     // s antes de tocar el suelo en que las piernas empiezan a buscarlo
const GROUND_LOOK = 5, BODY_SOFT = 0.03;     // cada cuántos px mira el suelo alrededor, y lo suave que cambia de altura el cuerpo (s)
const SQUASH_BOOST = 1.9;
const BUMP_VY = 120;                         // caer más lento que esto (~8 px) es un bache, no una caída
const STICK = 0.95;                           // lo que se tiene que apartar una pieza de su píxel para cambiar de sitio (más = tiembla menos)
type Vec = { x: number; y: number };
const LIMB_TURN = 26, LIMB_TURN_UP = 11;    // lo más rápido que se ve girar un miembro (radianes/s): cayendo y levantándose
const LEG_FOLD = 9;                          // lo mínimo que queda el tobillo por debajo de la cadera (movimiento físico)
const FOOT_H = 5;                            // del tobillo a la suela
const HIP_SIDE = 4, HIP_DY = 3;              // la cadera, respecto a la pelvis
const TORSO_DY = -11, HEAD_DY = -13;         // el torso respecto a la pelvis, y la cabeza respecto al torso
const COM_H = 44;                            // altura del centro de gravedad sobre los pies, estirado
const SHOULDER_SIDE = 8, SHOULDER_DY = -4;   // el hombro respecto al centro del torso

export interface BodyState {
  x: number; y: number;                      // y = suelo bajo los pies
  vx: number; vy: number;
  onGround: boolean;
  facing: number;                            // 1 = derecha, -1 = izquierda
  crouch?: number;                           // 0 = de pie, 1 = agachado
  shift?: number;                            // lo que se han movido los pies por encogerse y estirarse en el aire, en total
  run?: boolean;                             // quiere correr
  stumble?: number;                          // tropiezo: 0 = nada, 1 = a tope
  jet?: number;                              // jetpack encendido (0 / 1)
  jetX?: number;                             // hacia qué lado empuja (-1, 0, 1)
  pitch: number;                             // inclinación real del cuerpo
  fight?: number;                            // cayendo: cuánto pelea por mantener el equilibrio (0..1)...
  steer?: number;                            // ...y hacia qué lado intenta girar el cuerpo (-1..1)
  wild?: number;                             // cayendo sin control: 0 = nada, 1 = del todo
  load?: number;                             // cogiendo impulso para saltar (0..1)
  spin?: number;                             // y lo rápido que gira
  knock?: { id: number; t: number; vx: number; vy: number; hit?: number } | null;   // tumbado por una caída: ragdoll   // agarrado a un borde: punto de la mano, lado y lo que lleva subido (0..1)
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

  up: Sprite; lo: Sprite; foot: Sprite;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const frac = (v: number) => v - Math.floor(v);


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
  s.position.set(x, y);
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
  // Jetpack: el cuerpo cuelga del motor como un péndulo poco amortiguado (radianes y su velocidad)
  // Movimiento físico: lo que se separa cada parte de la pose (flesh.ts)
  readonly flesh = new Flesh();
  private fleshPose: { x: number; y: number }[] | null = null;
  private fightS = new Spring();              // pelear y soltarse, suavizados: no se empieza ni se deja en un fotograma
  private steerS = new Spring();
  private wildS = new Spring();
  private fleshVx = 0;
  private fleshVy = 0;

  private gy = 0;                           // suelo bajo el centro del cuerpo (en cuestas, más abajo que la esquina de la caja)
  private baseOff = new Spring();           // altura del suelo bajo el centro del cuerpo, suavizada
  private prevY = 0;
  private prevShift = 0;
  private slope = new Spring();              // pendiente del suelo bajo el cuerpo
  private tuck = new Spring();              // lo recogidos que van los pies en el aire
  private air = new Spring();                 // 0 = en el suelo, 1 = en el aire
  private impact = new Spring();              // encogerse al aterrizar y estirarse al saltar
  private runAge = 0;                         // cuánto lleva corriendo seguido
  private rx = 0;                             // la pelvis (posición exacta)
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
  /** El puño ha chocado (con el terreno, `rock`, o con lo que devuelva punchProbe): punto y dirección del golpe */
  onPunchHit: ((x: number, y: number, dx: number, dy: number, rock: boolean) => void) | null = null;
  /** ¿Hay algo golpeable (una criatura) en este punto? Si lo hay, lo golpea y devuelve true */
  punchProbe: ((x: number, y: number, dx: number, dy: number) => boolean) | null = null;
  private punchHit = false;
  /** La boquilla del jetpack (detrás de la parte alta del torso) y hacia dónde echa el chorro, en el mundo */
  readonly nozzle = { x: 0, y: 0, dx: 0, dy: 1 };
  /** Hacia dónde mira de cintura para arriba: puede pegar hacia atrás mientras las piernas siguen a lo suyo */
  private punchFace = 0;
  private lastTop = 0;
  private landed = 9;                         // s desde que pisó suelo tras un salto
  private hard = 0;                           // lo fuerte que ha caído (0..1) y s que hace
  private hardT = 9;
  private bodyH = new Spring(); private bodyHWas = 0;   // altura del cuerpo ya suavizada, y la de antes sin suavizar
  private bodyAir = 0;                        // en el aire: velocidad de esa altura respecto a la caja, y la caja en el fotograma anterior
  private boxWas = 0;
  private reach = new Spring();
  private headLook = 0;                       // lo que gira la cabeza por mirar al ratón
  private loadS = new Spring();
  private chest = new Spring();               // al saltar, el pecho se va hacia atrás para equilibrarse
  /** Lanza un puñetazo hacia ese lado (1 = derecha, -1 = izquierda; 0 = al frente) */
  punch(side = 0) {
    if (this.punchT < PUNCH_TIME * 0.6) return;              // a medio golpe no se puede encadenar otro
    this.punchT = 0;
    this.punchFace = side;
    this.punchArm = 1 - this.punchArm;
    this.punchFired = false;
    this.punchHit = false;
    this.pa.init = false;
    this.punchNew = true;
  }
  private punchNew = false;
  private armWas = [{ up: 0, lo: 0 }, { up: 0, lo: 0 }];         // cómo se dibujaron los brazos (respecto a donde mira) y lo que falta al encadenar
  private armGap = [{ up: 0, lo: 0 }, { up: 0, lo: 0 }];
  /** Los pies: dónde están y si están apoyados (para las huellas) */
  feet(onGround: boolean): { x: number; y: number; down: boolean }[] {
    return this.legs.map((l) => {
      const down = onGround && (this.running ? l.stance : !l.swinging);
      return { x: this.running ? l.plantX : l.x, y: this.running ? l.plantY : l.groundY, down };
    });
  }
  /** Se llama en cada pisada (pie que se apoya al acabar el paso): x, y del suelo y velocidad */
  onStep: ((x: number, y: number, vx: number) => void) | null = null;
  /** Tumbado, algo del cuerpo da contra el suelo: dónde, a qué velocidad (px/s) y, si es el tronco, medio ancho del cuerpo (0 = un brazo o una pierna) */
  onThud: ((x: number, y: number, speed: number, half: number) => void) | null = null;
  private thudT = [0, 0];                       // s que faltan para poder avisar otra vez: tronco, extremidades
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
      vx: 0, vy: 0, lx: 0, ly: 0, v0x: 0, v0y: 0,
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
    return isGround(this.world.getTile(x, y));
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

  /** Altura media del suelo alrededor de x (más peso al centro): los cambios de cuesta y los escalones se ven venir y no dan saltos */
  private groundAround(x: number, y0: number): number {
    const mid = this.groundAt(x, y0);
    let sum = mid * 4, w = 4;
    for (let k = 1; k <= 3; k++) for (const s of [-1, 1]) { sum += clamp(this.groundAt(x + s * k * GROUND_LOOK, y0), mid - 14, mid + 14) * (4 - k); w += 4 - k; }
    return sum / w;
  }

  /** Inclinación del suelo en un punto, para apoyar bien el pie */
  private slopeAt(x: number, y: number): number {
    const dy = this.groundAt(x + 3, y - 8) - this.groundAt(x - 3, y - 8);
    return clamp(Math.atan2(dy, 6), -0.7, 0.7);
  }

  /** Lo estirada que está la pierna de este pie: distancia de la cadera al tobillo */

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
    // Movimiento físico: cae desde la postura exacta que llevaba (los huesos conservan sus medidas de siempre)
    const pose = this.fleshPose, len = P.map(([x, y]) => ({ x, y }));
    if (pose) for (let i = 0; i < 15; i++) { P[i][0] = pose[i].x + this.flesh.off[i].x - gx; P[i][1] = pose[i].y + this.flesh.off[i].y; }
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
      if (k.hit) {
        // Golpe en el aire: el cuerpo sigue cayendo y lo de arriba se frena y sale despedido hacia el otro lado, así gira
        vy = k.vy * (0.95 - 0.5 * up);
        vx = -k.hit * (40 + Math.abs(k.vx) * 0.4) * (0.3 + 1.7 * up);
      }
      if (pose) { const o = this.flesh.velocity(i), w = p.spin ?? 0, cy = k.vy > 100 ? gy - COM_H : gy; vx += o.x + w * (cy - y); vy += o.y + w * x; }   // gira sobre su peso (o sobre los pies)
      return { x: gx + x, y, px: gx + x - vx * dt, py: y - vy * dt };
    });
    const L: [number, number, number, number][] = [];
    const link = (a: number, b: number, rig = 1) => {
      const d = Math.hypot(len[a].x - len[b].x, len[a].y - len[b].y);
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
    // Pegado a una pared, los brazos y hombros caerían dentro de la roca: se arriman al cuerpo hasta quedar libres
    for (const q of this.rag) for (let n = 0; n < 14 && this.solid(q.x, q.y); n++) {
      const d = Math.sign(gx - q.x);
      q.x += d; q.px += d;
    }
    this.ragOn = true;
    this.drawn = [];
    this.gu = -1; this.stand = 0; this.blend = 0; this.ragStill = 0; this.soft.clear();
  }

  /** Velocidad media del cuerpo tumbado (px por fotograma) */
  private ragSpeed(): Vec {
    let x = 0, y = 0;
    for (const q of this.rag) { x += q.x - q.px; y += q.y - q.py; }
    return { x: x / this.rag.length, y: y / this.rag.length };
  }

  private stepRagdoll(dt: number) {
    const pts = this.rag;
    const was = this.gu >= 0 ? pts.map((q) => ({ x: q.x, y: q.y })) : null;
    let maxV = 0;
    const thud = [0, 0], at = [pts[0], pts[0]];   // el golpe más fuerte contra el suelo en este fotograma: tronco, extremidades
    const g = RAGDOLL_GRAVITY * dt * dt;
    for (const q of pts) {
      const keep = this.gu >= 0 ? GU_DAMP : 0.995;               // levantándose: esfuerzo controlado, sin rebotes
      let vx = (q.x - q.px) * keep, vy = (q.y - q.py) * keep + g;
      const v = Math.hypot(vx, vy), top = MAX_FALL_SPEED * dt;     // con tope, o en una caída larga atravesaría la roca
      if (v > top) { vx *= top / v; vy *= top / v; }
      q.px = q.x - vx; q.py = q.y - vy;
      maxV = Math.max(maxV, Math.hypot(vx, vy));
    }
    const v0 = this.ragSpeed();
    // A trozos de 1.5 px como mucho, para no atravesar la roca
    const sub = Math.min(10, Math.max(1, Math.ceil(maxV / 1.5)));
    for (let k = 0; k < sub; k++) {
      for (let i = 0; i < pts.length; i++) {
        const q = pts[i];
        const mx = (q.x - q.px) / sub, my = (q.y - q.py) / sub;
        const ox = q.x, oy = q.y;
        q.x += mx; q.y += my; q.px += mx; q.py += my;
        if (this.solid(q.x, q.y)) {
          // Choca: se queda donde estaba en el eje que choca, con rebote y rozamiento en el otro
          const vx = q.x - q.px, vy = q.y - q.py;
          const hitX = this.solid(q.x, oy), hitY = this.solid(ox, q.y);
          let nx = q.x, ny = q.y;
          let nvx = vx, nvy = vy;
          const part = i < 4 || i % 3 === 0 ? 0 : 1;               // (pelvis, pecho, cabeza, hombros y caderas; o lo demás)
          if (hitY && vy > thud[part]) { thud[part] = vy; at[part] = q; }
          if (hitY || !hitX) { ny = oy; nvy = -vy * RAGDOLL_BOUNCE; nvx = vx * (1 - RAGDOLL_FRICTION); }
          if (hitX) { nx = ox; nvx = -vx * RAGDOLL_BOUNCE; if (!hitY) nvy = vy * (1 - RAGDOLL_FRICTION); }
          if (this.solid(nx, ny)) { nx = ox; ny = oy; }
          // Si aun así está dentro (los huesos lo han metido), sale por donde menos roca haya. (Siempre hacia arriba, un pie
          // enganchado en un saliente fino lanzaba el cuerpo entero como un muelle)
          if (this.solid(nx, ny)) for (let n = 1; n <= 6; n++) {
            const side = !this.solid(nx, ny - n) ? [0, -1] : this.gu >= 0 ? null : !this.solid(nx - n, ny) ? [-1, 0] : !this.solid(nx + n, ny) ? [1, 0] : !this.solid(nx, ny + n) ? [0, 1] : null;
            if (side) { nx += side[0] * n; ny += side[1] * n; break; }
          }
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
      // Los hombros no giran hacia atrás más de lo que da un hombro: el brazo vuelve por donde le pilla más cerca
      if (this.gu < 0) for (const s of [3, 6]) {
        const S = pts[s], E = pts[s + 1], H = pts[s + 2], f = this.ragFace;
        const down = Math.atan2(pts[0].y - pts[1].y, pts[0].x - pts[1].x), arm = Math.atan2(E.y - S.y, E.x - S.x);
        const rel = Math.atan2(Math.sin(down - arm), Math.cos(down - arm)) * f;
        if (rel >= -SHOULDER_BACK) continue;
        const goal = rel > -(SHOULDER_BACK + Math.PI) / 2 ? -SHOULDER_BACK : -Math.PI;
        const most = 0.16 / sub, turn = -clamp(goal - rel, -most, most) * f, c = Math.cos(turn), n = Math.sin(turn);
        for (const q of [E, H]) {
          const dx = q.x - S.x, dy = q.y - S.y, x = S.x + dx * c - dy * n, y = S.y + dx * n + dy * c;
          if (this.solid(x, y)) continue;
          q.px += (x - q.x) * 0.8; q.py += (y - q.y) * 0.8; q.x = x; q.y = y;
        }
      }
    }
    // Cayendo, el cuerpo entero no gana velocidad de la nada: ni más de la que traía, ni hacia arriba más que su rebote (o lo que
    // da subir una cuesta rodando). Se le quita a todo por igual, así la postura no cambia
    if (this.gu < 0) {
      const v = this.ragSpeed(), most = Math.hypot(v0.x, v0.y), now = Math.hypot(v.x, v.y);
      const k = now > most ? most / now : 1, up = Math.min(v0.y, 0) - RAGDOLL_BOUNCE * Math.max(v0.y, 0) - Math.abs(v0.x) * 0.5;
      const fx = v.x - v.x * k, fy = v.y - Math.max(v.y * k, up);
      if (fx || fy) for (const q of pts) { q.px += fx; q.py += fy; }
    }
    // Levantándose nada pega tirones: si algo estaba atascado y se suelta, vuelve a su sitio poco a poco
    if (was) for (let i = 0; i < pts.length; i++) {
      const q = pts[i], dx = q.x - was[i].x, dy = q.y - was[i].y, d = Math.hypot(dx, dy), top = GU_FAST * dt;
      if (d <= top) continue;
      const x = was[i].x + dx / d * top, y = was[i].y + dy / d * top;
      if (this.solid(x, y)) continue;
      q.px += x - q.x; q.py += y - q.y; q.x = x; q.y = y;
    }
    for (let k = 0; k < 2; k++) {
      this.thudT[k] -= dt;
      const v = thud[k] / dt;
      if (this.gu >= 0 || v < RAGDOLL_THUD || this.thudT[k] > 0) continue;
      this.thudT[k] = 0.2;
      if (k) { this.onThud?.(at[k].x, at[k].y, v, 0); continue; }
      let x0 = Infinity, x1 = -Infinity;
      for (const q of pts) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); }
      this.onThud?.((x0 + x1) / 2, at[k].y, v, (x1 - x0) / 2);
    }
  }

  /**
   * Un miembro del ragdoll tal como se dibuja (0, 1 = brazos; 2, 3 = piernas): sigue a la física, pero girando a una
   * velocidad creíble, y los brazos sin pasar nunca por detrás del hombro (ángulos respecto al torso, + = delante).
   */
  private limb(i: number, A: Vec, B: Vec, C: Vec, torso: number, dt: number): [Vec, Vec] {
    const arm = i < 2, f = this.ragFace, down = torso + Math.PI, wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const dir = (p: Vec, q: Vec) => Math.atan2(q.x - p.x, p.y - q.y);
    let up = wrap(down - dir(A, B)) * f, lo = wrap(down - dir(B, C)) * f;
    if (arm && up < -SHOULDER_BACK) up = up > -(SHOULDER_BACK + Math.PI) / 2 ? -SHOULDER_BACK : Math.PI;
    const old = this.drawn[i], most = (this.gu >= 0 ? LIMB_TURN_UP : LIMB_TURN) * dt;
    if (old) {
      up = old.up + clamp(arm ? up - old.up : wrap(up - old.up), -most, most);
      lo = old.lo + clamp(wrap(lo - old.lo), -most * 1.3, most * 1.3);
    }
    this.drawn[i] = { up: arm ? up : wrap(up), lo: wrap(lo) };
    const end = (p: Vec, a: number, len: number) => ({ x: p.x + Math.sin(down - a * f) * len, y: p.y - Math.cos(down - a * f) * len });
    const M = end(A, up, Math.hypot(B.x - A.x, B.y - A.y));
    return [M, end(M, lo, Math.hypot(C.x - B.x, C.y - B.y))];
  }
  private drawn: ({ up: number; lo: number } | undefined)[] = [];

  /** Coloca los sprites según el esqueleto del ragdoll */
  private poseRagdoll(dt: number) {
    const P = this.rag, f = this.ragFace;
    const ang = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.atan2(b.x - a.x, -(b.y - a.y));   // 0 = hacia arriba
    const torso = ang(P[0], P[1]);
    const cs = Math.cos(torso), sn = Math.sin(torso);
    this.lowerBody.position.set(P[0].x, P[0].y); this.lowerBody.rotation = torso; this.lowerBody.scale.x = f;
    this.upperBody.position.set(P[1].x, P[1].y); this.upperBody.rotation = torso; this.upperBody.scale.x = f;
    this.head.position.set(P[2].x, P[2].y); this.head.rotation = ang(P[1], P[2]); this.head.scale.x = f;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 3 : 6, side = i === 0 ? 1 : -1;
      // el sprite del hombro va 3 px por encima del arranque del brazo (a lo largo del tronco)
      this.shoulders[i].position.set(P[s].x + sn * 3, P[s].y - cs * 3);
      this.shoulders[i].rotation = torso; this.shoulders[i].scale.x = side * f;
      const h = i === 0 ? 9 : 12, leg = this.legs[i];
      const [E, H] = this.limb(i, P[s], P[s + 1], P[s + 2], torso, dt);
      const [K, F] = this.limb(i + 2, P[h], P[h + 1], P[h + 2], torso, dt);
      seg(this.armUp[i], P[s].x, P[s].y, E.x, E.y);
      seg(this.armLo[i], E.x, E.y, H.x, H.y);
      seg(leg.up, P[h].x, P[h].y, K.x, K.y);
      seg(leg.lo, K.x, K.y, F.x, F.y);
      leg.foot.position.set(F.x, F.y - 1);
      leg.foot.scale.x = f;
      leg.foot.rotation = Math.atan2(F.y - K.y, F.x - K.x) - Math.PI / 2;
    }
    this.nozzle.x = P[1].x - f * JET_NOZZLE_BACK * cs; this.nozzle.y = P[1].y - f * JET_NOZZLE_BACK * sn;
    this.nozzle.dx = 0; this.nozzle.dy = 1;
  }

  // ── Levantarse (por apoyos) ────────────────────────────────
  // Como una persona de verdad: levanta la cabeza y apoya una mano, luego la otra, mete una rodilla debajo, la otra (a cuatro
  // patas), adelanta un pie, pone la mano en ese muslo y empuja hasta agacharse sobre los dos pies. Sigue siendo el ragdoll: el
  // cuerpo tiende a cada postura y lo que apoya se queda clavado al suelo. Un paso no empieza hasta que el anterior ha llegado.
  private gu = -1;                                               // tiempo levantándose (-1 = no)
  private blend = 0;                                             // mezcla de la última pose física con la animación normal
  private stand = 0;                                             // 1 = recién puesto sobre los pies, baja a 0 al estirarse
  private guX = 0; guY = 0; private guDir = 1;
  private guStep = -1; private guT = 0;                          // por qué paso va, y cuánto lleva en él
  private guDone = false;                                        // ya sobre los dos pies
  private guFree = false;                                        // la mano ya ha soltado el muslo
  private guArm = 0; private guKnee = 0;                         // con qué mano y qué rodilla empieza (la que tenga más a mano)
  private guBody: Spring[] = [];                                 // hacia dónde van pelvis, pecho y cabeza (x, y de cada uno)
  /** Manos (0, 1) y pies (2, 3): de dónde salió, adónde va y cómo va. to = null: suelto, donde caiga */
  private guEnds: { from: Vec; to: Vec | null; t: number; len: number; lift: number }[] = [];
  private soft = new Map<number, { x: number; y: number; k: number }>();

  private startGetup(p: BodyState) {
    const P = this.rag;
    this.gu = 0; this.guStep = -1; this.guT = 0; this.guDone = this.guFree = false;
    // Se levanta hacia donde tiene la cabeza (empuja con las manos ahí) y acaba mirando hacia ese lado
    this.guDir = Math.sign(P[2].x - P[0].x) || this.ragFace;
    if (this.guDir !== this.ragFace) {
      // Se da la vuelta: los miembros se quedan donde están (menos un brazo que quedaría a la espalda, que se refleja con el cuerpo)
      this.drawn = this.drawn.map((d, i) => d && (i < 2 && d.up > SHOULDER_BACK ? d : { up: -d.up, lo: -d.lo }));
    }
    this.ragFace = this.guDir;
    // El sitio es el de la caja, que ya se ha colocado junto al cuerpo: el terreno de aquí, no el de donde cayó
    this.guX = p.x; this.guY = p.y;
    this.guBody = [0, 1, 2].flatMap((i) => [new Spring(P[i].x), new Spring(P[i].y)]);
    this.guEnds = [5, 8, 11, 14].map((i) => ({ from: { x: P[i].x, y: P[i].y }, to: null, t: 0, len: 1, lift: 0 }));
    const s = this.guDir;
    this.guArm = P[5].x * s > P[8].x * s ? 0 : 1;
    this.guKnee = P[10].x * s > P[13].x * s ? 0 : 1;
  }

  /** Lo que le queda para estar de pie (s). 0 = ya */
  get getupLeft() {
    if (this.gu < 0) return this.stand * GU_STAND;
    let t = GU_STAND;
    for (let i = Math.max(0, this.guStep); i < GU_STEPS.length; i++) t += GU_STEPS[i];
    return t - (this.guStep < 0 ? 0 : Math.min(this.guT, GU_STEPS[this.guStep] * 0.9));
  }

  /** Dónde apoyar algo lo más cerca posible de x: suelo de verdad, al alcance desde donde está el cuerpo */
  private support(x: number): Vec {
    const back = Math.sign(this.guX - x), n = Math.ceil(Math.abs(this.guX - x) / 2);
    for (let k = 0; k <= n; k++) {
      const X = k === n ? this.guX : x + back * k * 2, y = this.groundAt(X, this.guY - 16);
      if (y < this.guY - 22 || y > this.guY + 18 || this.solid(X, y - 3)) continue;    // una pared o un hueco: más cerca
      return { x: X, y };
    }
    return { x: this.guX, y: this.guY };
  }

  /** Un punto del cuerpo a cierta altura sobre el suelo, sin meterse en el techo ni en una pared (r = lo que abulta) */
  private roomAt(x: number, h: number, r: number): Vec {
    const g = this.support(x);
    let y = g.y - 3;
    const top = g.y - h;
    while (y > top && !this.solid(g.x, y - r - 1)) y--;
    return { x: g.x, y: Math.max(y, top) };
  }

  private getupGoals(dt: number, body: BodyState) {
    const s = this.guDir, P = this.rag, E = this.guEnds, B = this.guBody, last = GU_STEPS.length - 1;
    this.guT += dt;
    const near = (a: Vec, b: Vec, d: number) => Math.hypot(a.x - b.x, a.y - b.y) < d;
    // ¿Siguiente paso? Cuando lo que se movía ha llegado a su sitio (y si algo lo estorba, tras un rato, sigue igual)
    const len = this.guStep < 0 ? 0 : GU_STEPS[this.guStep];
    const there = E.every((e, i) => !e.to || (e.t >= e.len && near(P[5 + i * 3], e.to, 5))) && near(P[1], { x: B[2].value, y: B[3].value }, 6);
    const next = this.guT >= len && (there || this.guT >= len * GU_PATIENCE);
    if (next && this.guStep === last) this.guDone = true;
    else if (next) {
      this.guStep++; this.guT = 0;
      // La animación normal se pone al día antes de adelantar el pie: así se apoya justo donde lo tendrá ella
      if (this.guStep === 4) this.settlePose({ ...body, facing: s, crouch: Math.max(GU_CROUCH, body.crouch ?? 0) });
      this.beginStep(this.guStep);
    }
    const st = this.guStep, u = clamp(this.guT / GU_STEPS[st], 0, 1);
    // Últimos dos pasos: adonde se va es la pose de agachado de la animación, la misma con la que se sigue luego
    const anim = st >= 4 ? this.crouchTargets(dt, body) : null;
    const o = this.guOrigin();
    for (let i = 0; i < 3; i++) {
      const [f, h] = GU_BODY[st][i];
      const g = st === last ? anim![i] : this.roomAt(o + s * f, h, i === 2 ? 8 : 5);
      B[i * 2].step(dt, g.x, GU_EASE); B[i * 2 + 1].step(dt, g.y, GU_EASE);
      this.soft.set(i, { x: B[i * 2].value, y: B[i * 2 + 1].value, k: GU_SOFT });
    }
    // Manos y pies: el que se mueve va por el aire haciendo un arco; el apoyado no se mueve
    for (let i = 0; i < 4; i++) {
      const e = E[i], k0 = 3 + i * 3, end = k0 + 2;
      if (anim && st === last && i !== 2) {
        // Empujando: el pie de atrás se junta, y la mano aguanta en el muslo hasta medio camino
        if (i === 1 && u < 0.45) e.to = this.thigh();
        else {
          if (i === 1 && !this.guFree) { this.guFree = true; e.from = { x: P[end].x, y: P[end].y }; e.t = 0; e.len = 0.25; e.lift = 0; }
          e.to = anim[end];
        }
      } else if (st === 4 && i === 1) e.to = this.thigh();
      if (!e.to) { this.soft.delete(end); this.soft.delete(end - 1); continue; }
      e.t += dt;
      let w = clamp(e.t / e.len, 0, 1);
      w = w * w * (3 - 2 * w);
      const x = mix(e.from.x, e.to.x, w), y = mix(e.from.y, e.to.y, w) - Math.sin(Math.PI * w) * e.lift;
      this.soft.set(end, { x, y, k: w >= 1 ? GU_HOLD : GU_SOFT * 1.6 });
      // El codo o la rodilla, donde los pone el hueso: codos hacia atrás, rodillas hacia delante
      const arm = i < 2, r = P[k0], a = arm ? L_UP_ARM : L_UP_LEG, b = arm ? L_LO_ARM : L_LO_LEG;
      const dx = x - r.x, dy = y - r.y, d = clamp(Math.hypot(dx, dy), 4, a + b - 0.5), m = (a * a - b * b + d * d) / (2 * d);
      const q = Math.sqrt(Math.max(0, a * a - m * m)) * (arm ? -s : s), l = Math.hypot(dx, dy) || 1;
      this.soft.set(end - 1, { x: r.x + dx / l * m + dy / l * q, y: r.y + dy / l * m - dx / l * q, k: GU_SOFT });
    }
  }

  /** El punto desde el que se miden las posturas: el pie adelantado cae justo donde lo tendrá la animación */
  private guOrigin() { return this.guX + this.guDir * (FOOT_SPACING - GU_FOOT); }

  /** La mano, sobre el muslo del pie adelantado */
  private thigh(): Vec {
    const H = this.rag[9], K = this.rag[10];
    return { x: mix(H.x, K.x, 0.8), y: mix(H.y, K.y, 0.8) - 3 };
  }

  /** Empieza un paso: qué mano, rodilla o pie se mueve y dónde se va a apoyar */
  private beginStep(st: number) {
    const s = this.guDir, o = this.guOrigin(), P = this.rag;
    const move = (i: number, to: Vec, len: number, lift: number) => {
      const q = P[5 + i * 3];
      this.guEnds[i] = { from: { x: q.x, y: q.y }, to, t: 0, len: Math.max(GU_STEPS[st] * len, Math.hypot(to.x - q.x, to.y - q.y) / GU_REACH), lift };   // (lejos, tarda más)
    };
    const on = (f: number, h: number) => { const g = this.support(o + s * f); return { x: g.x, y: g.y - h }; };
    // La mano de delante apoya más lejos que la otra (si no, los brazos se cruzarían)
    const hand = (i: number) => move(i, on(i === 0 ? 17 : 10, 1), 0.8, 4);
    // Rodilla en tierra: el pie queda detrás, estirado por el suelo
    const kneel = (i: number) => move(2 + i, on(i === 0 ? -14 : -19, 3), 0.9, 3);
    if (st === 0) hand(this.guArm);
    else if (st === 1) hand(1 - this.guArm);
    else if (st === 2) kneel(this.guKnee);
    else if (st === 3) kneel(1 - this.guKnee);
    else if (st === 4) { move(2, { x: this.legs[0].x, y: this.legs[0].y - FOOT_H + 1 }, 0.75, 6); move(1, this.thigh(), 0.9, 2); }
    else { move(3, P[14], 0.8, 3); move(0, P[5], 0.8, 0); }
  }

  /**
   * Pone la animación normal quieta en este sitio, sin nada de lo que recordaba del anterior (alturas suavizadas, pies,
   * velocidades). Para cuando el cuerpo ha aparecido en otro lado sin que ella lo viera moverse.
   */
  private settlePose(p: BodyState) {
    for (const leg of this.legs) {
      const x = this.restX(p, leg), y = clamp(this.groundAt(x, p.y - 14), p.y - 14, p.y + 16);
      this.plant(leg, x, y, this.slopeAt(x, y));
      leg.stance = false; leg.offX = leg.offY = 0;
      leg.lx = x; leg.ly = y; leg.vx = leg.vy = 0;
    }
    this.gy = clamp(this.groundAt(p.x, p.y - 12), p.y, p.y + 16);
    this.baseOff.set(this.gy);
    this.slope.set(clamp((this.groundAt(p.x + 8, p.y - 14) - this.groundAt(p.x - 8, p.y - 14)) / 16, -2, 2));
    const hip = this.gy - HIP_HEIGHT + CROUCH_DROP * (p.crouch ?? 0);
    this.pelvis.set(hip); this.headY.set(hip - this.gy); this.bodyH.set(hip); this.bodyHWas = hip; this.boxWas = p.y; this.bodyAir = 0;
    for (const s of [this.air, this.impact, this.lean, this.runW, ...this.armFix]) s.set(0);
    this.tilt.set((p.crouch ?? 0) * CROUCH_HUNCH * p.facing);
    this.prevX = p.x; this.prevY = p.y; this.prevVy = 0;
    this.wasGround = true; this.running = this.walking = false; this.runAge = 0; this.prevStumble = 0; this.lastStep = -1;
    this.rx = p.x; this.ry = hip;
    this.ready = true;
  }

  /** Ha aparecido en otro sitio: de pie ahí, sin arrastrar nada de antes (ni el ragdoll, ni un puñetazo a medias) */
  teleport(p: BodyState) {
    this.ragOn = false; this.gu = -1; this.stand = this.blend = 0;
    this.soft.clear(); this.ragPose.clear(); this.pix.length = 0;
    this.punchT = Infinity;
    this.flesh.reset(); this.fleshPose = null;
    this.settlePose(p);
  }

  /** La pose de agachado de la animación normal, como puntos del esqueleto del ragdoll */
  private crouchTargets(dt: number, p: BodyState) {
    this.updatePose(dt, { ...p, facing: this.ragFace, crouch: Math.max(GU_CROUCH, p.crouch ?? 0), vx: 0, vy: 0, onGround: true, jet: 0, knock: null, stumble: 0 });
    return this.skeleton();
  }

  /** Los puntos del esqueleto, sacados de los sprites */
  private skeleton() {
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

  /**
   * Lo último: dónde se dibuja cada pieza. Hasta aquí todo es exacto. El cuerpo es una sola cuadrícula de píxeles que parte de la
   * pelvis y se desliza entera, con la finura de la pantalla (ver render/playerLayer.ts): así no tiembla contra la cámara y las piezas
   * van alineadas. Cada una cae en un píxel de ella y no cambia hasta apartarse claramente. En el suelo los pies van por libre, en su
   * sitio exacto, o resbalarían. Quieto, la cuadrícula encaja poco a poco en píxeles enteros. (BODY_GRID = false: ver config.ts)
   * footAir = 1 si los pies van con el cuerpo (en el aire, tumbado), 0 si pisan
   */
  private grid(dt: number, still: boolean, footAir: number) {
    this.rest.step(dt, still ? 1 : 0, still ? 0.12 : 0.03);
    const w = clamp(this.rest.value, 0, 1), body = BODY_GRID ? 1 : w;
    if (!BODY_GRID && !still && w < 0.01) { this.pix.length = 0; return; }
    const near = (i: number, qx: number, qy: number, stick: number) => {
      const o = this.pix[i] ??= { x: Math.round(qx), y: Math.round(qy) };
      if (Math.abs(qx - o.x) > stick) o.x = Math.round(qx);
      if (Math.abs(qy - o.y) > stick) o.y = Math.round(qy);
      return o;
    };
    // bx, by = la base exacta; gx, gy = la base ya colocada
    const put = (i: number, s: Sprite, bx: number, by: number, gx: number, gy: number, k = body) => {
      const x = s.position.x, y = s.position.y, o = near(i, x - bx, y - by, BODY_GRID ? STICK : 0.75);
      s.position.set(mix(x, gx + o.x, k), mix(y, gy + o.y, k));
      return [x, y, gx + o.x, gy + o.y] as const;
    };
    const P = this.lowerBody.position, px = P.x, py = P.y, o = near(0, px, py, 0.75);
    P.set(mix(px, o.x, w), mix(py, o.y, w));
    const pel = [px, py, BODY_GRID ? P.x : o.x, BODY_GRID ? P.y : o.y] as const;
    const chest = put(1, this.upperBody, ...pel);
    put(2, this.head, ...chest);
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i], n = 3 + i * 6;
      put(n, this.shoulders[i], ...chest); put(n + 1, this.armUp[i], ...chest); put(n + 2, this.armLo[i], ...pel);
      put(n + 3, leg.up, ...pel); put(n + 4, leg.lo, ...pel);
      const F = leg.foot.position, f = near(15 + i, F.x, F.y, 0.75), fx = mix(F.x, f.x, w), fy = mix(F.y, f.y, w);
      if (BODY_GRID) put(n + 5, leg.foot, ...pel, 1);
      const a = BODY_GRID ? footAir : 0;
      F.set(mix(fx, F.x, a), mix(fy, F.y, a));
    }
  }
  private rest = new Spring();
  private pix: { x: number; y: number }[] = [];

  /** Movimiento físico: la animación propone la pose y el peso de cada parte la mueve */
  private applyFlesh(dt: number, p: BodyState) {
    if (this.stand > 0) { this.flesh.reset(); this.fleshPose = null; return; }
    const T = this.skeleton(), F = this.flesh, first = !this.fleshPose;
    this.fleshPose = T;
    const L = this.legs, rots = [this.upperBody, this.head, ...this.armUp, ...this.armLo, L[0].up, L[1].up, L[0].lo, L[1].lo].map((s) => s.rotation);
    rots[1] -= this.headLook;                                    // mirar al otro lado es girar la cabeza, no el cuello
    F.step(dt, T, rots, p.facing, this.lastTop, first ? 0 : p.vx - this.fleshVx, first || (p.onGround && Math.abs(p.vy - this.fleshVy) < BUMP_VY * 1.5) ? 0 : p.vy - this.fleshVy, p.vx, p.vy, p.onGround, p.spin ?? 0,
      this.punchT < PUNCH_TIME ? this.punchArm : -1, p.wild ?? 0, (x, y) => isSolid(this.world.getTile(x, y)));
    this.fleshVx = p.vx; this.fleshVy = p.vy;
    // Cada pieza gira lo suyo (los píxeles los pone luego grid())
    const move = (s: Sprite, i: number, part: { turn: number; ease: number }) => {
      const turn = part.turn + part.ease;
      s.position.set(s.position.x + F.off[i].x, s.position.y + F.off[i].y);
      s.rotation += turn;
    };
    move(this.upperBody, 1, F.torso);
    move(this.head, 2, F.head);
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 3 : 6, h = i === 0 ? 9 : 12, leg = this.legs[i];
      move(this.shoulders[i], s, F.torso);
      move(this.armUp[i], s, F.armUp[i]);
      move(this.armLo[i], s + 1, F.armLo[i]);
      move(leg.up, h, F.legUp[i]);
      move(leg.lo, h + 1, F.legLo[i]);
      const footY = leg.foot.position.y;
      move(leg.foot, h + 2, F.legLo[i]);
      if (p.onGround && (this.running ? leg.stance : !leg.swinging)) leg.foot.position.y = footY;   // apoyado, el pie está en el suelo y punto
    }
  }

  /** Levantándose: hacia dónde acaba mirando (null = no se está levantando) */
  get standFace(): number | null { return this.ragOn && this.gu >= 0 || this.stand > 0 ? this.ragFace : null; }

  private allSprites(): Sprite[] {
    const out: Sprite[] = [this.lowerBody, this.upperBody, this.head, ...this.shoulders, ...this.armUp, ...this.armLo];
    for (const l of this.legs) out.push(l.up, l.lo, l.foot);
    return out;
  }

  /** De dónde parte la cuadrícula de píxeles del cuerpo: la pelvis dibujada */
  get anchor() { return this.lowerBody.position; }

  /** La linterna: en la frente de la cabeza dibujada, y hacia dónde mira la cara. Si la frente toca roca, un poco más adentro */
  lamp(solid: (x: number, y: number) => boolean) {
    const h = this.head, f = Math.sign(h.scale.x) || 1, a = this.rots.find((o) => o.sprite === h)!.angle, c = Math.cos(a), s = Math.sin(a);
    let x = h.position.x, y = h.position.y;
    for (let k = 1; k <= 5; k++) {
      const lx = f * k, ly = -k * 0.6, nx = h.position.x + lx * c - ly * s, ny = h.position.y + lx * s + ly * c;
      if (solid(nx, ny)) break;
      x = nx; y = ny;
    }
    return { x, y, angle: Math.atan2(f * s, f * c) };
  }

  /** ¿Tumbado? (para no dejar pegar ni pisar) */
  get ragdolling() { return this.ragOn; }
  /** Dónde está el cuerpo tumbado (la pelvis), y si ya se ha parado */
  get bodyX() { return this.rag.length ? this.rag[0].x : 0; }
  get bodyY() { return this.rag.length ? this.rag[0].y : 0; }
  get bodyCalm() { return this.ragStill > 0.2; }
  private ragStill = 0;                                          // s que lleva casi quieto

  update(dt: number, p: BodyState) {
    dt = Math.min(dt, 1 / 30);
    // Ragdoll: mientras está tumbado, el cuerpo es solo física
    if (p.knock && p.knock.id !== this.ragId) { this.ragId = p.knock.id; this.startRagdoll(p); this.punchT = Infinity; }
    if (this.ragOn) {
      // Se acabó el tiempo tumbado: empieza a levantarse (sigue siendo física, pero con apoyos y poses a las que tiende)
      if (!p.knock && this.gu < 0) this.startGetup(p);
      if (this.gu >= 0) { this.gu += dt; this.getupGoals(dt, p); }
      this.stepRagdoll(dt);
      const q = this.rag[0], t = this.rag[1], v = Math.max(Math.hypot(q.x - q.px, q.y - q.py), Math.hypot(t.x - t.px, t.y - t.py)) / dt;
      this.ragStill = v < 45 ? this.ragStill + dt : 0;
      this.poseRagdoll(dt);
      if (this.gu >= 0 && this.guDone) {
        // Ya agachado sobre los pies: pasa a la animación normal (agachado) y se va estirando
        this.ragOn = false;
        this.gu = -1;
        this.soft.clear();
        this.blend = 1;
        this.stand = 1;
        this.ragPose.clear();
        for (const s of this.allSprites()) this.ragPose.set(s, { x: s.position.x, y: s.position.y, r: s.rotation });
      } else {
        this.grid(dt, false, 1);
        for (const rs of this.rots) rs.apply(STICK);
        return;
      }
    }
    // Estirándose: de agachado a de pie, despacio (aún sin control)
    if (this.stand > 0) {
      this.stand = Math.max(0, this.stand - dt / GU_STAND);
      const u = this.stand * this.stand * (3 - 2 * this.stand);
      p = { ...p, facing: this.ragFace, crouch: Math.max(p.crouch ?? 0, u * GU_CROUCH), vx: 0, onGround: true };
    }
    this.updatePose(dt, p);
    this.applyFlesh(dt, p);
    if (this.blend > 0) {
      this.blend = Math.max(0, this.blend - dt / GU_BLEND);
      const w = this.blend * this.blend * (3 - 2 * this.blend);
      for (const [s, q] of this.ragPose) {
        s.position.set(mix(s.position.x, q.x, w), mix(s.position.y, q.y, w));
        let d = q.r - s.rotation;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        s.rotation += d * w;
      }
    }
    this.grid(dt, p.onGround && this.blend === 0 && this.punchT >= PUNCH_TIME && Math.abs(p.vx) < 2 && !this.legs.some((l) => l.swinging), clamp(this.air.value, 0, 1));
    for (const rs of this.rots) rs.apply(STICK);
  }

  private updatePose(dt: number, p: BodyState) {
    this.fightS.step(dt, p.fight ?? 0, 0.06); this.steerS.step(dt, p.steer ?? 0, 0.05); this.wildS.step(dt, p.wild ?? 0, 0.08);
    p.fight = this.fightS.value; p.steer = this.steerS.value; p.wild = this.wildS.value;
    const speed = Math.abs(p.vx);
    const face = p.facing;                                     // el giro es total e instantáneo
    const crouch = p.crouch ?? 0;
    const shifted = (p.shift ?? 0) - this.prevShift;           // encogerse en el aire sube los pies, no el cuerpo
    this.prevShift = p.shift ?? 0;
    // De cintura para arriba: mientras pega, hacia donde pega
    const top = this.punchT + dt < PUNCH_TIME && this.punchFace !== 0 ? this.punchFace : face;
    this.lastTop = top;
    // Puñetazo. Fases: carga (el peso va atrás) → golpe (todo el cuerpo hacia delante) → vuelta
    this.punchT += dt;
    const pk = this.punchT / PUNCH_TIME, WIND = PUNCH_WINDUP;
    const pW = pk >= 1 ? 0 : pk < 0.08 ? smooth01(pk / 0.08) : pk < 0.6 ? 1 : 1 - smooth01((pk - 0.6) / 0.4);   // cuánto manda sobre el brazo
    const charge = pk >= 1 ? 0 : pk < WIND ? smooth01(pk / WIND) : 1 - smooth01((pk - WIND) / 0.08);
    const drive = pk >= 1 || pk < WIND ? 0 : pk < 0.55 ? smooth01((pk - WIND) / 0.06) : 1 - smooth01((pk - 0.55) / 0.45);
    if (pk >= WIND && !this.punchFired && pk < 1) { this.punchFired = true; this.onPunch?.(top); }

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
      this.bodyH.set(p.y - HIP_HEIGHT); this.bodyHWas = p.y - HIP_HEIGHT; this.boxWas = p.y;
      this.prevY = p.y;
      this.ready = true;
    }

    // La caja física se apoya en su esquina de cuesta arriba, así que en una cuesta queda más alta que el suelo bajo el
    // centro del cuerpo. El personaje se coloca sobre el suelo del centro.
    // Se suaviza la altura del suelo en sí (no la diferencia con la caja): la caja sube y baja de píxel en píxel,
    // pero el suelo bajo el personaje es continuo, así que el cuerpo no da tirones.
    const gyGoal = !p.onGround ? p.y : clamp(this.groundAround(p.x, p.y - 12), p.y - 5, p.y + 16);
    // En el aire viaja con el cuerpo (si se suavizase en el mundo, al caer rápido se quedaría atrás) y lo que le separaba de
    // la caja al despegar en una cuesta se desvanece, sin salto
    if (p.onGround) this.baseOff.step(dt, gyGoal, 0.04);
    else this.baseOff.set(p.y + (this.baseOff.value - this.prevY) * Math.exp(-dt / 0.06));
    this.gy = this.baseOff.value;

    // ── Peso de "estar en el aire" ───────────────────────────
    // En vez de cambiar de pose de golpe, se mezcla la del suelo con la del aire
    this.air.step(dt, p.onGround ? 0 : 1, AIR_HALFLIFE);
    this.tuck.step(dt, p.vy < 0 ? AIR_TUCK_UP : AIR_TUCK_DOWN, 0.08);
    const airW = clamp(this.air.value, 0, 1);

    // Despegue y aterrizaje: empujones al muelle de la pelvis. El cuerpo se estira al saltar,
    // se encoge al caer y vuelve solo a su sitio.
    if (this.wasGround && !p.onGround && p.vy < 0) this.impact.kick(-JUMP_EXTEND * JUMP_STYLE);
    if (!this.wasGround && p.onGround) {
      this.hard = clamp((this.prevVy - HARD_LAND_VY) / HARD_LAND_RANGE, 0, 1); this.hardT = 0;
      // (un bache no es una caída: por debajo de cierta velocidad ni se nota)
      // y va más fuerte porque el filtro de altura del cuerpo se come una parte
      this.impact.kick(Math.min(this.prevVy * LAND_SQUASH * 1.5, LAND_SQUASH_MAX) * SQUASH_BOOST * mix(mix(0.4, 1, JUMP_STYLE), 1, Math.min(1, this.hard * 3)) * smooth01((this.prevVy - BUMP_VY) / BUMP_VY));
    }
    this.impact.step(dt, 0, IMPACT_HALFLIFE);
    // Caída de cierta altura: las piernas y la espalda se comen el golpe, y luego se recompone (cuanto más fuerte, más tarda)
    this.hardT += dt;
    const settle = (0.3 + 0.35 * this.hard) * (1 - 0.35 * clamp(Math.abs(p.vx) / 90, 0, 1));
    const absorb = !p.onGround ? 0 : this.hard * (1 - 0.35 * clamp(Math.abs(p.vx) / 90, 0, 1)) * smooth01(this.hardT / 0.09) * (1 - smooth01((this.hardT - 0.12) / settle));
    const rise = !p.onGround ? 0 : this.hard * smooth01((this.hardT - 0.12 - settle * 0.45) / (settle * 0.5)) * (1 - smooth01((this.hardT - 0.12 - settle) / 0.3));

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
    this.running = p.onGround && this.wasGround && !!p.run && p.vx * face > 0 && (wasRunning || !p.load) && speed > (this.running ? RUN_MIN_SPEED * 0.55 : RUN_MIN_SPEED);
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

    // Movimiento físico: con el suelo a punto de llegar, las piernas se estiran a buscarlo (0 = lejos, 1 = tocando)
    let reach = 0;
    if (!p.onGround && !p.jet && p.vy > 0) {
      const d = this.groundAt(p.x, p.y - 2) - p.y;
      reach = smooth01(1 - (d / p.vy - 0.03) / REACH_TIME) * (1 - (p.wild ?? 0));
    }
    this.reach.step(dt, reach, 0.012);
    const seek = p.onGround ? 0 : clamp(this.reach.value, 0, 1);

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
        } else if (!leg.swinging && !other.swinging && absorb < 0.35 && Math.abs(leg.x - this.restX(p, leg)) > 3) {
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
          const under = clamp(this.groundAt(leg.x, p.y - 6) - p.y, -4, 8);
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
    this.landed = p.onGround ? (this.wasGround ? this.landed + dt : 0) : this.landed;
    this.wasGround = p.onGround;
    this.prevVy = p.vy;

    // Movimiento físico: en el suelo se inclina desde los pies (la cadera se va un poco y el torso más); en el aire gira entero
    const lie = clamp(p.pitch * (1 - airW), -1, 1);
    // Peleando por no volcar, la espalda se arquea hacia el lado contrario; suelto, se encoge un poco
    const arch = airW * (-0.55 * clamp(p.pitch, -0.6, 0.6) * (p.fight ?? 0) + 0.2 * (p.wild ?? 0) * face);
    this.loadS.step(dt, p.onGround ? p.load ?? 0 : 0, 0.022);
    const load = clamp(this.loadS.value, 0, 1);
    const px = p.x + Math.sin(lie) * 9 - face * absorb * 4;          // (al absorber saca la cadera atrás, para que el pecho no lo tire)

    // Al saltar saca la cadera y echa el pecho atrás; según deja de subir, vuelve
    this.chest.step(dt, !p.onGround && !p.jet ? -face * JUMP_CHEST * JUMP_STYLE * clamp(-p.vy / 180, 0, 1) : face * (p.load ?? 0) * JUMP_LOAD_LEAN * JUMP_STYLE, p.onGround ? 0.07 : 0.05);

    // ── Pelvis ───────────────────────────────────────────────
    // Va con el cuerpo físico (que ya sigue el suelo), no con los pies: así nunca se hunde ni tiembla cuando
    // un pie cambia de sitio. Solo baja un poco en las cuestas. Después, los pies mandan: la cadera no puede
    // quedar tan alta que la pierna no llegue, ni tan baja que se doble del todo.
    const [far, near] = this.legs;
    // El cuerpo sube cuando una pierna pasa por el aire y baja cuando los dos pies están apoyados
    const swingSin = this.legs.map((l) => (l.swinging ? Math.sin(l.t * Math.PI) : 0));
    const bobWalk = this.walking ? -WALK_BOB * Math.max(...swingSin) : 0;
    const ground = this.gy - HIP_HEIGHT + RUN_HIP_DROP * runW + bobWalk * (1 - runW) + load * JUMP_LOAD_DIP * mix(0.4, 1, JUMP_STYLE) + absorb * HARD_LAND_DIP + SLOPE_DIP * Math.min(1, slopeAbs) + CROUCH_DROP * crouch + this.impact.value + stum * 4 + (charge * 0.8 + drive) * PUNCH_DIP;
    // El muelle siempre va un poco por detrás de algo que sube o baja a velocidad constante (una cuesta). Se compensa
    // para que el cuerpo no se hunda al subir.
    // En el aire la pelvis viaja con el cuerpo (si no, el muelle se queda atrás al subir rápido y las piernas se aplastan,
    // y al caer se estiran). El muelle solo suaviza la pose respecto al cuerpo.
    if (!p.onGround) this.pelvis.value += p.y - this.prevY - shifted;
    this.prevY = p.y;
    const lead = p.onGround ? clamp(this.baseOff.vel, -200, 200) * 1.4427 * (PELVIS_HALFLIFE + BODY_SOFT) : 0;
    let goal = mix(ground + lead, p.y - HIP_HEIGHT - 2 * (1 - crouch) + CROUCH_DROP * crouch + seek * 5 * (1 - crouch) + this.impact.value, airW);
    // Agachado, las rodillas se doblan mucho más (si no, la pelvis apenas baja y la cabeza se mete en el techo)
    const legMin = mix(mix(LEG_MIN, RUN_LEG_MIN, runW), CROUCH_LEG_MIN, Math.max(crouch, absorb * 0.7));
    let pMin = -Infinity, pMax = Infinity;
    for (const leg of this.legs) {
      const dx = Math.abs(leg.x - (px + leg.sign * HIP_SIDE * face));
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
    let py = Math.max(this.pelvis.value + bobRun, Math.min(pMin, this.pelvis.value));
    // Último filtro: la altura del cuerpo nunca cambia de golpe (en un corte del terreno, que estire la pierna antes que dar un salto)
    if (p.onGround) this.bodyH.step(dt, py, BODY_SOFT);
    else if (p.vy < 0) {                                     // subiendo va con la caja, y lo que traía del suelo se desvanece
      this.bodyH.value = py + (this.bodyH.value - this.bodyHWas) * Math.exp(-dt / 0.05); this.bodyH.vel = p.vy; this.bodyAir = 0;
    } else {
      // Bajando, el mismo filtro pero respecto a la caja: al estirar las piernas para pisar, el cuerpo no da un saltito
      this.bodyH.value += p.y - this.boxWas - shifted; this.bodyH.vel = this.bodyAir;
      this.bodyH.step(dt, py, BODY_SOFT);
      this.bodyAir = this.bodyH.vel; this.bodyH.vel += p.vy;
    }
    if (p.onGround) this.bodyAir = 0;
    this.bodyHWas = py; this.boxWas = p.y;
    if (Math.abs(this.bodyH.value - py) > 14) this.bodyH.set(py + 14 * Math.sign(this.bodyH.value - py));
    py = this.bodyH.value;
    // Inclinación: hacia delante al ir rápido y al correr, y hacia la cuesta (cuesta arriba hacia delante, abajo hacia atrás)
    this.lean.step(dt, clamp(p.vx * BODY_LEAN, -3.5, 3.5) + RUN_LEAN * runW * face + crouch * 4 * face + (drive - charge * 0.6) * PUNCH_LUNGE * top, POSE_HALFLIFE);
    // La parte de arriba del cuerpo (torso, cabeza y brazos) gira como un bloque alrededor de la pelvis: solo hacia delante,
    // al subir una cuesta andando o corriendo. Cuesta abajo, parado o en el aire, se mantiene erguido.
    const uphill = -this.slope.value * face;                    // > 0 si la cuesta sube hacia donde mira
    const tiltGoal = p.onGround ? clamp(uphill * SLOPE_TILT, 0, SLOPE_TILT_MAX) * clamp(speed / 60, 0, 1) * (1 - airW) * face : 0;
    // Agachado: encorvado hacia delante (así la cabeza cabe bajo techos bajos)
    this.tilt.step(dt, tiltGoal + crouch * CROUCH_HUNCH * face + (drive * PUNCH_TWIST - charge * PUNCH_TWIST * 0.6) * top, stum > 0.01 || pW > 0.01 ? 0.05 : 0.12);
    const th = this.tilt.value + lie * (lie * face > 0 ? 0.6 : 0.8) + arch + this.chest.value + face * (absorb * HARD_LAND_FOLD - rise * 0.07), ct = Math.cos(th), st = Math.sin(th);
    // (el cuerpo ya se inclina de verdad: la inclinación pintada, que adelanta la cabeza, sobra casi toda)
    const lean = this.lean.value * (0.3 + 0.7 * crouch);

    // La cabeza sigue la altura del cuerpo (respecto al suelo) con un poco de retraso: rebota al trotar y al aterrizar
    const ref = py - this.gy;
    this.headY.step(dt, ref, HEAD_LAG);
    const headOff = clamp(this.headY.value - ref, -1.5, 1.5);

    // ── Píxeles ──────────────────────────────────────────────
    // Aquí todo es exacto; a píxeles se pasa una sola vez, al final (grid)
    const rx = this.rx = px, ry = this.ry = py;

    // ── Torso y cabeza ───────────────────────────────────────
    // Un punto de la parte de arriba (respecto a la pelvis), girado con la inclinación
    const upX = (dx: number, dy: number) => rx + dx * ct - dy * st;
    const upY = (dx: number, dy: number) => ry + dx * st + dy * ct;
    this.lowerBody.position.set(rx, ry);
    this.lowerBody.scale.x = face;
    this.upperBody.position.set(upX(lean * 0.5, TORSO_DY), upY(lean * 0.5, TORSO_DY));
    this.upperBody.scale.x = top;
    this.upperBody.rotation = th;
    const hdx = lean, hdy = TORSO_DY + HEAD_DY + headOff;
    const hx = upX(hdx, hdy), hy = upY(hdx, hdy);
    this.head.position.set(hx, hy);
    // Mirar al ratón: si queda claramente detrás, la cabeza se gira hacia ese lado (el cuerpo no); con margen para que no
    // cambie una y otra vez cuando el ratón está justo encima
    if (!this.lookAt) this.headFace = top;
    else {
      const ddx = this.lookAt.x - hx;
      if (ddx * top > 4) this.headFace = top;
      else if (ddx * top < -10) this.headFace = -top;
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
    this.headLook = hf * this.lookA;
    this.head.rotation = th + this.headLook;

    // ── Piernas ──────────────────────────────────────────────
    for (const leg of this.legs) {
      const hx = rx + leg.sign * HIP_SIDE * face, hy = ry + HIP_DY;
      const ax = leg.x, ay = Math.max(leg.y - FOOT_H, hy + LEG_FOLD);   // el pie nunca a la altura de la cadera: la rodilla daría la vuelta
      const k = ik(hx, hy, ax, ay, L_UP_LEG, L_LO_LEG, -face);     // la rodilla se dobla hacia delante
      const kx = k.kx, ky = k.ky;
      seg(leg.up, hx, hy, k.kx, k.ky);
      seg(leg.lo, kx, ky, k.ex, k.ey);
      leg.foot.position.set(k.ex, k.ey - 1);           // el pie va en el mundo (si no, resbalaría al apoyarse)
      leg.foot.scale.x = face;
      leg.foot.rotation = leg.rot;
    }


    // ── Brazos ───────────────────────────────────────────────
    // Cuelgan rectos del hombro y se balancean como un péndulo, al contrario que las piernas.
    // Los ángulos van en el espacio de "hacia donde mira": positivo = hacia delante.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;                           // hombro lejano adelantado y cercano atrasado (igual que las caderas)
      const sdx = lean * 0.5 + side * SHOULDER_SIDE * top, sdy = TORSO_DY + SHOULDER_DY;
      this.shoulders[i].position.set(upX(sdx, sdy), upY(sdx, sdy));
      this.shoulders[i].scale.x = side * top;
      this.shoulders[i].rotation = th;
      const ax = upX(sdx, sdy + 3), ay = upY(sdx, sdy + 3);

      // En el suelo siguen al pie contrario; en el aire van atrás al subir y delante al caer
      const opposite = this.legs[1 - i];                       // cada brazo va con la pierna del otro lado
      const fwd = clamp(((opposite.x - px) * top) / 14, -1, 1);
      const walkUp = fwd * ARM_SWING + crouch * 0.25;
      const walkLo = walkUp + ARM_ELBOW + Math.max(0, fwd) * 0.45 + crouch * 0.2;
      // Al correr los brazos siguen el ciclo de la pierna contraria: delante el codo va doblado y la mano alta,
      // detrás el brazo se estira hacia atrás
      const fwdRun = face * top * Math.cos(2 * Math.PI * (frac(this.phase + 0.5 * (1 - i)) + 0.08));
      const runUp = fwdRun * RUN_ARM_SWING * (fwdRun > 0 ? 1.1 : 0.85);
      const runLo = runUp + mix(RUN_ELBOW_BACK, RUN_ELBOW_FWD, (fwdRun + 1) / 2);
      const groundUp = mix(walkUp, runUp, runW);
      const groundLo = mix(walkLo, runLo, runW);
      // En el aire, sueltos y cada uno a lo suyo: el contrario a la pierna adelantada va algo delante y el otro algo
      // detrás. Los dos a la vez parecían un abrazo al caer y una brazada al saltar
      const airT = clamp(p.vy / 220 + 0.5, 0, 1), ahead = 1 - i === this.airFront;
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
      const a = this.armA[i];
      // Al correr los brazos siguen el ritmo de cerca, pero no nada más empezar: ahí el ciclo arranca en el momento que
      // encaja con los pies, que puede no ser el que llevaban los brazos (si no, darían un latigazo)
      const armHL = mix(POSE_HALFLIFE, 0.03, runW * clamp(this.runAge / 0.3, 0, 1));
      a.up.step(dt, mix(groundUp - load * 0.5 + absorb * (ahead ? 0.75 : 0.3), airUp, airW), armHL);
      a.lo.step(dt, mix(groundLo - load * 0.35 + absorb * (ahead ? 1.1 : 0.6), airLo, airW), armHL);

      // Que el brazo no atraviese el suelo: si el codo o la mano caerían en la roca, busca el giro más pequeño
      // (hacia un lado u otro) que los deja en el aire. Va con muelle, así no da saltos.
      const u0 = a.up.value * top - th, l0 = a.lo.value * top - th;   // los brazos giran con el torso
      const inRock = (o: number) => {
        const ux = ax + Math.sin(u0 + o) * L_UP_ARM, uy = ay + Math.cos(u0 + o) * L_UP_ARM;
        const sl = Math.sin(l0 + o), cl = Math.cos(l0 + o);
        return this.solid(ux, uy) || this.solid(ux + sl * L_LO_ARM * 0.6, uy + cl * L_LO_ARM * 0.6) || this.solid(ux + sl * L_LO_ARM, uy + cl * L_LO_ARM);
      };
      const fits = (o: number) => !inRock(o) && clamp(a.up.value + o * top, -SHOULDER_BACK, SHOULDER_FRONT) === a.up.value + o * top;
      // Prueba primero hacia el lado al que ya se estaba apartando, así no salta de un lado a otro
      const fx = this.armFix[i];
      const pref = fx.value < 0 ? -1 : 1;
      let need = 0;
      if (inRock(0)) {
        need = fx.value;                              // si no hay hueco, se queda como está (ir y volver daba tirones)
        for (let k = 1; k <= 10; k++) {
          const o = k * 0.1;
          if (fits(pref * o)) { need = pref * o; break; }
          if (fits(-pref * o)) { need = -pref * o; break; }
        }
      }
      fx.step(dt, need, 0.07);                                  // siempre con muelle: nada de saltos
      let aUp = u0 + this.armFix[i].value, aLo = l0 + this.armFix[i].value;
      // poco y rebota (inercia del brazo). El otro brazo se va atrás para compensar el giro del cuerpo.
      if (pW > 0.001) {
        const wrap = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));
        if (i === this.punchArm) {
          let aim = top * Math.PI / 2;                         // al frente
          if (this.lookAt) {
            // Desde el centro del cuerpo (no desde el hombro, que se mueve con el golpe y está a un lado): si el ratón
            // queda justo encima o debajo, el golpe va arriba o abajo (con el límite), nunca al frente por error
            const dx = Math.max((this.lookAt.x - px) * top, 0.5) * top, dy = this.lookAt.y - ay;
            aim = Math.atan2(dx, dy);
          }
          const elev = clamp(aim * top - Math.PI / 2, -PUNCH_AIM_LIMIT, PUNCH_AIM_LIMIT);
          aim = (Math.PI / 2 + elev) * top;
          const roll = p.pitch * airW;               // en el aire luego gira el cuerpo entero: el puño sigue yendo a donde apunta
          const pa = this.pa;
          if (!pa.init) { pa.up = aUp; pa.lo = aUp + wrap(aLo - aUp); pa.upV = pa.loV = 0; pa.init = true; }
          const striking = pk >= WIND;
          let gUp = striking ? aim : aim - top * 2.4;         // carga: codo atrás y abajo
          let gLo = striking ? aim : aim + top * 0.6;         //        puño junto al pecho
          // Lo primero sólido en la línea del golpe: el puño llega justo ahí (con el codo doblado) y no lo atraviesa
          const dxA = Math.sin(aim), dyA = Math.cos(aim), reach = L_UP_ARM + L_LO_ARM;
          let contact = reach;
          for (let d = 6; d <= reach; d++) if (this.solid(ax + dxA * d, ay + dyA * d)) { contact = d - 1; break; }
          if (striking && contact < reach) {
            const k = ik(ax, ay, ax + dxA * contact, ay + dyA * contact, L_UP_ARM, L_LO_ARM, top);
            gUp = Math.atan2(k.kx - ax, k.ky - ay); gLo = Math.atan2(k.ex - k.kx, k.ey - k.ky);
          }
          // Todo en ángulos seguidos (0 = colgando, + = delante), sin "el camino más corto": corriendo o girando el cuerpo, lo más
          // corto cambiaba de lado a mitad del golpe y el brazo daba la vuelta por detrás
          const bend = striking ? wrap(gLo - gUp) * top : 0, s = Math.PI / 2 + wrap(((striking ? gUp : aim) + roll) * top - Math.PI / 2);
          const front = clamp(s, -SHOULDER_BACK, 3.4);
          gUp = (striking ? front : Math.max(front - 2.4, -SHOULDER_BACK - th * top)) * top;
          gLo = striking ? gUp + bend * top : (front + 0.6) * top;
          // Cargando, despacio y sin rebote; golpeando, muy rápido y poco amortiguado (se pasa y vuelve)
          const w0 = striking ? PUNCH_SNAP : 16, z = striking ? 0.5 : 0.9;
          for (let n = 0; n < 2; n++) {
            const h = dt / 2;
            pa.upV += (w0 * w0 * (gUp - pa.up) - 2 * z * w0 * pa.upV) * h; pa.up += pa.upV * h;
            // el antebrazo va un poco por detrás del brazo (latigazo)
            const wl = w0 * 0.85;
            // El antebrazo llega siempre por el lado por el que dobla el codo (con el cuerpo girado, lo más corto podía ser del revés)
            const eLo = gLo - pa.lo;
            pa.loV += (wl * wl * eLo - 2 * z * wl * pa.loV) * h; pa.lo += pa.loV * h;
          }
          if ((pa.lo - pa.up) * top > 2.9) { pa.lo = pa.up + 2.9 * top; pa.loV = pa.upV; }   // el codo no se pliega más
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
              this.onPunchHit?.(rock ? ax + dxA * (contact + 1) : hx, rock ? ay + dyA * (contact + 1) : hy, dxA, dyA, rock);
            }
          }
          aLo = aUp + wrap(aLo - aUp); aUp += (pa.up - aUp) * pW; aLo += (pa.lo - aLo) * pW;
        } else {
          const back = -top * 0.7, w = (drive * 0.8 + charge * 0.2) * pW;   // al golpear, el otro brazo atrás y doblado
          aUp += wrap(back - aUp) * w;
          aLo += wrap(back + top * 1.6 - aLo) * w;
        }
      }
      {
        // Un golpe encadenado con el anterior sale de donde estaban los brazos, no de la pose de reposo
        const was = this.armWas[i], gap = this.armGap[i];
        // (hombro y codo seguidos, sin dar la vuelta: 0 = colgando y 0 = recto; lo = lo que dobla el codo)
        const el = (aLo - aUp) * top, bend = Math.PI / 2 + Math.atan2(Math.sin(el - Math.PI / 2), Math.cos(el - Math.PI / 2));
        if (this.punchNew) { gap.up = was.up - aUp * top; gap.lo = was.lo - bend; }
        const k = pk < 1 ? 1 - smooth01(this.punchT / 0.13) : 0;
        was.up = aUp * top + gap.up * k; was.lo = Math.max(bend + gap.lo * k, -0.1);
        aUp = was.up * top; aLo = (was.up + was.lo) * top;
        if (i === 1) this.punchNew = false;
      }
      const ex = ax + Math.sin(aUp) * L_UP_ARM, ey = ay + Math.cos(aUp) * L_UP_ARM;
      this.armUp[i].position.set(ax, ay);
      this.armUp[i].rotation = -aUp;
      this.armLo[i].position.set(ex, ey);
      this.armLo[i].rotation = -aLo;
    }


    // ── En el aire (y con el jetpack) el cuerpo entero gira sobre su centro de gravedad ──
    const jl = p.pitch * airW;
    if (Math.abs(jl) > 0.002) {
      const gx = this.rx, gy = this.ry - (COM_H - HIP_HEIGHT), cs = Math.cos(jl), sn = Math.sin(jl);
      for (const c of this.container.children) {
        const dx = c.position.x - gx, dy = c.position.y - gy;
        c.position.set(gx + dx * cs - dy * sn, gy + dx * sn + dy * cs);
        c.rotation += jl;
      }
    }

    // Boquilla del jetpack: detrás de la espalda, a la altura del pecho; el chorro va hacia abajo, inclinado con el cuerpo
    {
      const ang = th + jl, cs = Math.cos(ang), sn = Math.sin(ang);
      const bx = -face * JET_NOZZLE_BACK, by = JET_NOZZLE_DOWN;
      this.nozzle.x = this.upperBody.position.x + bx * cs - by * sn;
      this.nozzle.y = this.upperBody.position.y + bx * sn + by * cs;
      this.nozzle.dx = -Math.sin(jl); this.nozzle.dy = Math.cos(jl);
    }

    // ── RotSprite ────────────────────────────────────────────
    // Las piezas giradas se cambian por su imagen ya girada con RotSprite (sin dientes ni parpadeo)
  }
}
