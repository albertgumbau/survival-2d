import type { Sprite } from 'pixi.js';
import type { World } from '../world/world';
import { isSolid } from '../world/tiles';
import { Spring } from '../core/spring';
import { clamp, mix, smooth01, wrap } from '../util/math';
import { CRASH_BLOOD,
  AIR_HALFLIFE, BODY_LEAN, CROUCH_DROP, CROUCH_HUNCH, CROUCH_LEG_MIN, GU_BLEND, GU_STAND, HARD_LAND_DIP, HARD_LAND_FOLD, HARD_LAND_RANGE, HARD_LAND_VY,
  HEAD_LAG, HEAD_LOOK_DOWN, HEAD_LOOK_SPEED, HEAD_LOOK_UP, HIP_HEIGHT, IMPACT_HALFLIFE, JET_NOZZLE_BACK, JET_NOZZLE_DOWN, JUMP_CHEST, JUMP_EXTEND, JUMP_LOAD_DIP,
  JUMP_LOAD_LEAN, JUMP_STYLE, LAND_SQUASH, LAND_SQUASH_MAX, LEG_MIN_BEND, PELVIS_HALFLIFE, POSE_HALFLIFE, PUNCH_DIP, PUNCH_LUNGE, PUNCH_TWIST, TOSS, RUN_BOB, RUN_HIP_DROP,
  EAT, PLAYER_BLOOD_MOST, PLAYER_HEAL, RUN_LEAN, RUN_LEG_MIN, SLOPE_DIP, SLOPE_TILT, SLOPE_TILT_MAX, WALK_BOB , PUNCH_JAR } from '../config';
import { Flesh } from './flesh';
import { Arms, type PunchHooks, type Trunk } from './character/arms';
import type { BodyState } from './character/bodyState';
import { Gait, STANCE } from './character/gait';
import { Scrap } from './character/scrap';
import { Getup, GU_CROUCH, type Getting, type Standing } from './character/getup';
import { Ground } from './character/ground';
import { Shock, type Place } from './character/shock';
import { Under } from './character/under';
import { bleed } from './blood';
import { Scramble } from './character/scramble';
import { SteadyBody } from './character/steady';
import { PixelGrid, STICK } from './character/pixelGrid';
import { BEAT, Ragdoll, type Load } from './character/ragdoll';
import type { Rig } from './character/rig';
import { warm } from '../render/rotsprite';
import { Glide } from './character/glide';
import { COM_H, FOOT_H, HEAD_DY, HIP_DY, HIP_SIDE, LEG_REACH, L_LO_ARM, L_LO_LEG, L_UP_LEG, TORSO_DY, ikTurn, legTo, type Frame, type Vec } from './character/skeleton';

const BODY_SOFT = 0.03;                      // lo suave que cambia de altura el cuerpo (s)
const SQUASH_BOOST = 1.9;
const HUNCH = 0.13;                          // lo que se encorva molido del todo (rad)
const BUMP_VY = 120;                         // caer más lento que esto (~8 px) es un bache, no una caída
const LEG_FOLD = 9;                          // lo mínimo que queda el tobillo por debajo de la cadera

/**
 * Animación procedural del personaje.
 *
 * La idea, sacada de cómo lo hace Overgrowth: no hay estados que cambien de golpe, por ejemplo
 * andar, saltar, caer o aterrizar. Hay poses que se mezclan con pesos, y todos esos pesos los
 * lleva un muelle. Así cualquier transición es continua, y los golpes del salto y del aterrizaje
 * son empujones al muelle, no animaciones nuevas que empiecen y acaben.
 *
 * Los pies van aparte (gait.ts): la pelvis se coloca encima de ellos y las piernas se resuelven con IK de dos huesos.
 * Tumbado manda el ragdoll (ragdoll.ts, getup.ts). Cada parte está en character/; aquí se juntan.
 */
/** Lo agachado que acaba de levantarse deprisa (0..1) */
const SCR_CROUCH = 0.3;
/** Sin aliento: lo que se agacha (0..1), lo que se dobla de más (rad) y respiraciones por segundo, recién vaciado y ya más tranquilo */
const TIRED_CROUCH = 0.24, TIRED_HUNCH = 0.46, BREATH = [0.95, 0.65];

export class Character implements PunchHooks {
  // Movimiento físico: lo que se separa cada parte de la pose (flesh.ts)
  readonly flesh = new Flesh();
  lookAt: Vec | null = null;
  /** Tumbado: dónde apoya las manos (el pecho de quien tiene encima) */
  guard: Vec | null = null;
  foe: PunchHooks['foe'] = null;
  onPunch: PunchHooks['onPunch'] = null;
  onPunchHit: PunchHooks['onPunchHit'] = null;
  onScrap: PunchHooks['onScrap'] = null;
  punchProbe: PunchHooks['punchProbe'] = null;
  bodyAt: PunchHooks['bodyAt'] = null;
  /** Se llama en cada pisada (pie que se apoya al acabar el paso): x, y del suelo y velocidad */
  onStep: ((x: number, y: number, vx: number) => void) | null = null;
  /** Tumbado, algo del cuerpo da contra el suelo: dónde, a qué velocidad (px/s) y, si es el tronco, medio ancho del cuerpo (0 = un brazo o una pierna) */
  onThud: ((x: number, y: number, speed: number, half: number) => void) | null = null;
  /** La boquilla del jetpack (detrás de la parte alta del torso) y hacia dónde echa el chorro, en el mundo */
  readonly nozzle = { x: 0, y: 0, dx: 0, dy: 1 };

  protected readonly ground: Ground;
  protected readonly gait: Gait;
  private readonly arms: Arms;
  private readonly rag: Ragdoll;
  protected readonly getup: Getting;
  /** Los brazos, peleando desde el suelo o levantándose */
  readonly scrap: Scrap;
  /** Tirado: encogido (0..1). Y lo deprisa que se levanta (1 = lo normal) */
  curl = 0; hurry = 1;
  private readonly under: Under;
  private readonly scramble: Scramble;
  private pinT = 0;                          // s que lleva con algo encima
  private readonly grid = new PixelGrid();
  protected readonly steady = new SteadyBody();
  private way = 0;                           // hacia dónde miraban las piernas, el torso y la cabeza al dibujarlos
  private ready = false;

  // Todo lo que se mueve lleva muelle, así nada da saltos
  private pelvis = new Spring();
  private bodyH = new Spring(); private bodyHWas = 0;   // altura del cuerpo ya suavizada, y la de antes sin suavizar
  private bodyAir = 0;                       // en el aire: velocidad de esa altura respecto a la caja...
  private boxWas = 0;                        // ...y la caja en el fotograma anterior
  private shiftWas = 0;
  private lean = new Spring();
  private tilt = new Spring();               // giro de la parte de arriba del cuerpo hacia la cuesta (radianes)
  private chest = new Spring();              // al saltar, el pecho se va hacia atrás para equilibrarse
  private load = new Spring();               // cogiendo impulso para saltar
  private air = new Spring();                // 0 = en el suelo, 1 = en el aire
  private impact = new Spring();             // encogerse al aterrizar y estirarse al saltar
  private hard = 0; private hardT = 9;       // lo fuerte que ha caído (0..1) y s que hace
  private wasGround = true;
  private vyWas = 0;
  private fight = new Spring(); private steer = new Spring(); private wild = new Spring();   // pelear y soltarse, suavizados: no se empieza ni se deja en un fotograma

  private top = 0;                           // hacia dónde mira de cintura para arriba
  private headFace = 1;                      // y la cabeza: puede girarse hacia el ratón aunque el cuerpo no
  private headY = new Spring();              // la cabeza sigue la altura del cuerpo con un poco de retraso
  private lookA = 0;                         // giro suavizado de la cabeza hacia el ratón (+ = abajo)
  private headLook = 0;                      // y lo que gira por eso el sprite

  private fleshPose: Vec[] | null = null;
  private fleshVx = 0; private fleshVy = 0;

  private down = false;                      // tumbado: el cuerpo es solo física
  private knockId = -1;
  private stand = 0;                         // 1 = recién puesto sobre los pies, baja a 0 al estirarse
  private blend = 0;                         // mezcla de la última pose física con la animación normal
  private lastAt = { x: 0, y: 0 };
  private lastPose = new Map<Sprite, { x: number; y: number; r: number }>();

  constructor(protected readonly rig: Rig, private world: World) {
    this.ground = new Ground(world);
    this.gait = new Gait(this.ground, (x, y, vx) => this.onStep?.(x, y, vx), () => this.turnTime > 0);
    this.arms = new Arms(this.ground, this);
    this.rag = new Ragdoll(this.ground, (x, y, speed, half) => this.onThud?.(x, y, speed, half));
    this.scrap = new Scrap(this.ground, this);
    this.under = new Under(this.ground, this.rag, this);
    this.scramble = new Scramble(this.ground, this.rag);
    this.getup = this.riser(this.ground, this.rag, {
      settle: (p) => this.settle(p),
      crouched: (dt, p, crouch = GU_CROUCH) => {
        this.pose(dt, this.smooth(dt, { ...p, facing: this.rag.face, crouch: Math.max(crouch, p.crouch ?? 0), vx: 0, vy: 0, onGround: true, jet: 0, knock: null, stumble: 0 }));
        return this.rig.points();
      },
      frontFoot: () => this.gait.legs[0],
    });
  }

  /** Al caer, parte de lo que se está viendo, no de la pose de debajo (de rodillas o contra algo no son la misma) */
  protected get asDrawn() { return false; }
  /** Trepando por un suelo fino: para el cuerpo no está */
  through = false;
  /** Cómo se levanta */
  protected riser(ground: Ground, rag: Ragdoll, standing: Standing): Getting { return new Getup(ground, rag, standing); }

  get container() { return this.rig.container; }
  /** De dónde parte la cuadrícula de píxeles del cuerpo: la pelvis dibujada */
  get anchor() { return this.rig.lowerBody.position; }
  /** ¿Tumbado? (para no dejar pegar ni pisar) */
  get ragdolling() { return this.down; }
  /** Dónde está el cuerpo tumbado (la pelvis), y si ya se ha parado */
  get bodyX() { return this.rag.pts.length ? this.rag.pts[0].x : 0; }
  get bodyY() { return this.rag.pts.length ? this.rag.pts[0].y : 0; }
  get bodyCalm() { return this.rag.still > 0.2; }
  /** Lo que le queda para estar de pie (s). 0 = ya */
  get getupLeft() { return this.scramble.active ? this.scramble.left : this.getup.active ? this.getup.left(this.getup.ready ? 0 : GU_STAND) : this.stand * GU_STAND; }
  /** Levantándose: hacia dónde acaba mirando (null = no se está levantando) */
  get standFace(): number | null { return this.scramble.active || this.getup.active || this.stand > 0 ? this.rag.face : null; }

  /** Poniéndose de pie (tumbado, o defendiéndose con alguien encima, aún no) */
  get rising() { return this.standFace !== null && !(this.down && this.under.active); }

  /** Lanza un puñetazo hacia ese lado (1 = derecha, -1 = izquierda; 0 = al frente) */
  punch(side = 0) { if (this.down && this.under.active) this.under.punch(); else if (this.down || this.stand > 0) this.scrap.punch(side); else this.arms.punch(side); }
  get punching() { return this.arms.punching; }
  /** Lanzar lo que lleva en la mano (toss.ts). Solo de pie */
  get toss() { return this.arms.toss; }
  /** Comerse lo que lleva en la mano (eat.ts). Solo de pie */
  get eat() { return this.arms.eat; }
  /** Lo deprisa que pega (1 = lo normal) */
  set tempo(v: number) { this.arms.tempo = v; }
  /** Sin aliento: los golpes se quedan en un intento */
  set weary(v: boolean) { this.arms.weary = v; }
  /** El brazo que pega (-1 = ninguno): a ese no se le ponen topes por delante */
  protected get striker() { return this.arms.active; }
  /** Ya hay otro golpe esperando a que acabe este */
  get queued() { return this.arms.waiting; }
  /** Levantándose, lo vuelven a tumbar: desde donde esté, cae */
  fallBack() { if (this.down && this.getup.active) this.getup.stop(); }
  /** La parte del cuerpo dibujada que hay en (x, y) (índice de skeleton.ts), o -1 */
  partAt(x: number, y: number) {
    const { rig } = this, [far, near] = rig.legs;
    let best = 1, at = -1;
    for (const [s, r, i] of [[rig.head, 11, 2], [rig.upperBody, 13, 1], [rig.lowerBody, 11, 0], [rig.armLo[0], 7, 5], [rig.armLo[1], 7, 8], [far.lo, 9, 10], [near.lo, 9, 13], [far.foot, 8, 11], [near.foot, 8, 14]] as [Sprite, number, number][]) {
      const d = Math.hypot(s.position.x - x, s.position.y - y) / r;
      if (d < best) { best = d; at = i; }
    }
    return at;
  }

  /** Dónde está dibujada la cabeza, y el pecho */
  /** El puño del lado cercano, tal como está dibujado: dónde, su giro y su antebrazo */
  /** Dónde está esa parte (los índices de partAt: 0 cadera, 1 pecho, 2 cabeza, 10 y 13 espinillas) */
  limbAt(i: number): Vec { const { rig } = this; return (i === 0 ? rig.lowerBody : i === 1 ? rig.upperBody : i === 2 ? rig.head : rig.legs[i === 10 ? 0 : 1].lo).position; }
  get mainHand() {
    const arm = this.rig.armLo[1], angle = this.rig.rots.find((r) => r.sprite === arm)!.angle, l = L_LO_ARM - 1;
    return { x: arm.position.x - Math.sin(angle) * l, y: arm.position.y + Math.cos(angle) * l, angle, arm };
  }
  get headAt(): Vec { return this.rig.head.position; }
  get chestAt(): Vec { return this.rig.upperBody.position; }
  /** Tumbado: hacia qué lado tiene la cabeza */
  get lieDir() { return this.under.active ? this.under.dir : Math.sign(this.headAt.x - this.anchor.x) || 1; }
  /** Tirado con alguien encima, le dan en la cabeza o en el pecho: lo que le cambia la velocidad (px/s) */
  strike(head: boolean, x: number, y: number) {
    if (!this.down) return;
    for (const [i, k] of head ? [[2, 1], [1, 0.35], [3, 0.3], [6, 0.3]] : [[1, 0.8], [3, 0.7], [6, 0.7], [2, 0.4], [0, 0.3]]) this.rag.kick(i, x * k, y * k);
    this.under.stun(head ? 0.32 : 0.2);
    this.under.jolt(head, x, y);
    const k = Math.hypot(x, y) / 360, q = head ? this.headAt : this.chestAt;
    this.wound(q, q.x, q.y - 6, 0, k, head ? 1.3 : 0.8);
    this.onStruck?.(x / 360, y / 360, Math.max(0.6, k));
  }
  /** Lo cogen del cuello: la cabeza se le despega del suelo un poco, hasta donde da esa fuerza */
  hoist(dt: number) {
    const q = this.rag.pts[2], c = this.rag.pts[1];
    if (this.down && q) this.rag.kick(2, 0, -clamp(300 * (q.y - c.y + 9) + 16 * (q.y - q.py) / BEAT, 0, 2600) * dt);
  }
  /** Lo que tiene encima en este fotograma, apoyado en él */
  set weight(l: Load) { this.rag.load = l; }
  /** Donde se le puede apoyar encima */
  get belly() { return this.under.belly; }
  /** La fuerza que hace para levantarse (0..1), para las pruebas */
  get effort() { return this.under.power; }
  get struggle() { return this.under.struggle; }
  /** De pie, le dan un golpe hacia ese lado: la cabeza y la espalda se le van y las piernas ceden. k = lo fuerte */
  flinch(head: boolean, dir: number, k: number) {
    if (this.down || this.stand > 0) return;
    this.flesh.blow(dir, head, k);
    this.impact.kick(70 * k);
  }
  /** Cansado (0..1), por dónde va la respiración y lo que se nota (-1 = vacío, 1 = lleno) */
  private tired = new Spring(); private breathT = 0; private breath = 0; private heave = 0; private nodding = 0;
  /** Lo que sigue resoplando: dura más que el cansancio. Y s que lleva así, y la mano en la rodilla */
  private puff = new Spring(); private tiredT = 0; private prop = new Spring();
  private readonly shock = new Shock();
  /** Lo molido que está (0..1): va encorvado y manchado. Se le pasa solo si deja de recibir */
  battered = 0;
  private calmT = 0; private washT = 0;
  /** Le han dado: hacia dónde y lo fuerte (la cámara) */
  onStruck: ((dx: number, dy: number, k: number) => void) | null = null;
  /** Cada herida, venga de donde venga: lo que duele */
  onHurt: ((k: number) => void) | null = null;
  /** De pie, le dan en ese sitio, en (x, y) hacia (dx, dy): el golpe entra por ahí y se reparte. k = lo fuerte; cut = lo que sangra; pain = la vida que quita, respecto a lo fuerte */
  struck(place: Place, x: number, y: number, dx: number, dy: number, k: number, cut: number, pain = 1) {
    if (!this.down && this.stand <= 0) { this.shock.hit(place, dx, dy, k); this.flesh.shaken(k); if (k > 0.45) this.arms.jar(PUNCH_JAR); }
    this.wound(place === 'head' ? this.headAt : place === 'chest' ? this.chestAt : place === 'belly' ? this.anchor : { x: this.anchor.x, y: y }, x, y, dx, k, cut, pain);
    this.onStruck?.(dx, dy, k);
  }
  /** Una herida nueva: dónde, hacia dónde salta y cuánto (fx/gore.ts) */
  onBleed: ((x: number, y: number, dx: number, dy: number, power: number) => void) | null = null;
  /** Sangra por donde le han dado: de ese punto hacia esa parte del cuerpo */
  private wound(at: Vec, x: number, y: number, dx: number, k: number, cut: number, pain = 1) {
    this.battered = Math.min(1, this.battered + 0.16 * k); this.calmT = 0;
    this.onHurt?.(k * pain);
    if (cut <= 0) return;
    const ax = at.x - x, ay = at.y - y, d = Math.hypot(ax, ay), far = d > 3;
    const q = bleed(this.rig.rots, x, y, far ? ax / d : dx, far ? ay / d : 0, cut * k, PLAYER_BLOOD_MOST);
    this.onBleed?.(q.x, q.y, dx, far ? -0.4 : 0, 0.7 * cut * k);
  }
  private crashT = 0;
  /** A cuánto venía cuando se ha caído (px/s): las piernas frenan, pero el golpe es ese. Cuenta una vez al dar con la cadera y otra con lo de arriba */
  private fell = [0, 0];
  /** Tirado por ahí, se estampa contra la roca: si es fuerte, se hace sangre donde ha dado */
  private crash(dt: number) {
    const c = this.rag.crash, part = c.i === 0 ? 0 : c.i < 4 || c.i === 6 ? 1 : -1;      // (las manos, solo por lo suyo)
    this.crashT -= dt;
    for (const k of [0, 1]) this.fell[k] *= Math.exp(-dt / 1.5);
    const fell = part >= 0 && c.v > 60 ? this.fell[part] * 0.75 : 0, k = (Math.max(c.v, fell) - CRASH_BLOOD[0]) / CRASH_BLOOD[1];
    if (fell) this.fell[part] = 0;
    if (k <= 0 || this.crashT > 0 && !fell) return;
    this.crashT = 0.3;
    const at = [this.headAt, this.chestAt, this.anchor].reduce((a, b) => (Math.hypot(b.x - c.x, b.y - c.y) < Math.hypot(a.x - c.x, a.y - c.y) ? b : a));
    this.wound(at, c.x, c.y, Math.sign(c.dx) * Math.min(1, Math.abs(c.dx) / (Math.abs(c.dy) + 0.01)), 1 + Math.min(1, k), 1.5);
  }
  /** Se muere (el jugador; el ghoul lleva lo suyo) */
  expire() { this.lifeless = true; this.gone = 0; }
  private gone = Infinity;                     // s que lleva muerto
  /** Un muerto no se queda sentado ni apoyado en los brazos: se le escurren hacia delante, y el tronco se vence hacia donde ya se inclina */
  private slump(dt: number) {
    if ((this.gone += dt) < 0.25 || this.gone > 2) return;
    this.rag.limp();
    const [hip, chest, head] = this.rag.pts, dx = head.x - hip.x, dir = Math.sign(dx) || 1, up = hip.y - head.y;
    if (up > 9 && up > Math.abs(dx) * 0.6) { this.rag.kick(2, dir * 1500 * dt, 0); this.rag.kick(1, dir * 1500 * dt, 0); }
    if (this.ground.at(chest.x, chest.y) - chest.y < 9) return;
    for (const i of [4, 5, 7, 8]) this.rag.kick(i, dir * 1500 * dt, 0);
    this.rag.kick(1, 0, 500 * dt); this.rag.kick(2, 0, 700 * dt);
  }
  /** Como nuevo: ni molido ni manchado */
  mend() { this.battered = 0; this.lifeless = false; this.gone = Infinity; for (const r of this.rig.rots) r.wash(1); }
  /** Sin recibir un rato, se va enderezando y la sangre se le quita */
  private heal(dt: number) {
    if (!this.battered || (this.calmT += dt) < PLAYER_HEAL[0]) return;
    this.battered = Math.max(0, this.battered - dt / PLAYER_HEAL[1]);
    if ((this.washT -= dt) > 0 && this.battered) return;
    this.washT = 0.5;
    const left = this.battered * PLAYER_HEAL[1] / 0.5;               // (las veces que quedan)
    for (const r of this.rig.rots) r.wash(this.battered ? Math.min(1, 1.5 / left) : 1);
  }
  /** Tumbado, alguien le pasa por encima: (x, y) = sus pies, vx = a lo que va. Le aparta lo que pise. true = lo ha tocado */
  trample(x: number, y: number, vx: number) {
    if (!this.down || this.getup.active || this.scramble.active || this.under.active) return false;
    let hit = false;
    this.rag.pts.forEach((q, i) => {
      if (Math.abs(q.x - x) > 9 || q.y > y + 8 || q.y < y - 40) return;
      hit = true;
      const v = (q.x - q.px) * 60, dv = vx - v;
      if (dv * vx > 0) this.rag.kick(i, dv * 0.3, -Math.abs(dv) * 0.12);
    });
    return hit;
  }
  /** Tumbado, le caen encima a esa velocidad (px/s): se hunde donde le pisan y lo demás salta */
  stomp(x: number, y: number, v: number) {
    if (!this.down) return;
    this.rag.pts.forEach((q, i) => {
      const d = Math.abs(q.x - x);
      if (d < 34 && Math.abs(q.y - y) < 22) this.rag.kick(i, Math.sign(q.x - x) * v * 0.25 * (1 - d / 34), d < 10 ? v * 0.3 : -v * 0.4 * (1 - d / 34));
    });
  }
  /** Tumbado, lo apartan poco a poco: hasta esa velocidad (px/s), de most en most */
  shove(i: number, vx: number, vy: number, most: number) { if (this.down) this.rag.shove(i, vx, vy, most); }
  /** Muerto: se posa y ya no se mueve solo (ragdoll.ts) */
  lifeless = false;
  /** Tumbado, un tirón a una parte del cuerpo (índice de skeleton.ts; px/s) */
  kick(i: number, vx: number, vy: number) { if (this.down) this.rag.kick(i, vx, vy); }

  /** Los pies: dónde están y si están apoyados (para las huellas) */
  feet(onGround: boolean): { x: number; y: number; down: boolean }[] {
    const run = this.gait.running;
    return this.gait.legs.map((l) => ({ x: run ? l.plantX : l.x, y: run ? l.plantY : l.groundY, down: onGround && this.gait.planted(l) }));
  }

  /** La linterna: en la frente de la cabeza dibujada, y hacia dónde mira la cara. Si la frente toca roca, un poco más adentro */
  lamp(solid: (x: number, y: number) => boolean) {
    const h = this.rig.head, f = Math.sign(h.scale.x) || 1, a = this.rig.rots.find((o) => o.sprite === h)!.angle, c = Math.cos(a), s = Math.sin(a);
    let x = h.position.x, y = h.position.y;
    for (let k = 1; k <= 5; k++) {
      const lx = f * k, ly = -k * 0.6, nx = h.position.x + lx * c - ly * s, ny = h.position.y + lx * s + ly * c;
      if (solid(nx, ny)) break;
      x = nx; y = ny;
    }
    return { x, y, angle: Math.atan2(f * s, f * c) };
  }

  /** Ha aparecido en otro sitio: de pie ahí, sin arrastrar nada de antes (ni el ragdoll, ni un puñetazo a medias) */
  teleport(p: BodyState) {
    this.down = false; this.stand = this.blend = 0; this.ground.feet = p.y;
    this.getup.stop(); this.scramble.stop(); this.under.stop(); this.lastPose.clear(); this.grid.reset(); this.steady.reset();
    this.arms.stop(); this.scrap.stop();
    this.flesh.reset(); this.shock.reset(); this.fleshPose = null;
    this.settle(p);
  }

  update(dt: number, p: BodyState) {
    dt = Math.min(dt, 1 / 30);
    this.heal(dt);
    if (!this.down) this.ground.feet = this.through ? Infinity : p.y; else this.ground.feet = Math.max(this.ground.feet, Math.min(...this.rag.pts.map((q) => q.y)));
    if (p.knock && p.knock.id !== this.knockId) {
      this.knockId = p.knock.id; this.fell.fill(Math.hypot(p.knock.vx, p.knock.vy)); this.crashT = 0;
      const again = this.scramble.active;                        // a medio levantarse: cae desde donde está
      this.getup.stop(); this.scramble.stop(); this.under.stop(); this.pinT = 0;
      if (again) this.rag.drop(p.knock.vx * 0.9, Math.min(p.knock.vy, 120) - 60); else if (this.asDrawn && this.fleshPose) this.rag.start({ ...p, facing: Math.sign(this.rig.upperBody.scale.x) || p.facing }, this.rig.points(), this.flesh, false); else this.rag.start(p, this.fleshPose, this.flesh);
      this.down = true; this.stand = this.blend = 0; this.shock.reset();
      this.arms.stop();
      this.scrap.stop();
    }
    if (p.scramble && this.stand > 0) this.stand = 0;            // ya sobre los pies: el mando es tuyo
    if (this.down) {
      this.lie(dt, p); this.turnTop = this.turnMix = 0;
      if (this.scramble.active ? !this.scramble.done : !this.getup.done || !this.getup.active) return this.draw(dt, false, 1);
      // Ya agachado sobre los pies: pasa a la animación normal (agachado) y se va estirando
      this.down = false;
      const ready = this.scramble.active || this.getup.ready;
      this.getup.stop();
      this.blend = 1; this.stand = ready ? 0 : 1;
      if (ready) { this.scramble.stop(); this.flesh.reset(); this.fleshPose = null; }
      this.lastPose.clear(); this.lastAt.x = p.x; this.lastAt.y = p.y;
      for (const s of this.rig.all()) this.lastPose.set(s, { x: s.position.x, y: s.position.y, r: s.rotation });
    }
    // Estirándose: de agachado a de pie, despacio (aún sin control)
    if (this.stand > 0) {
      this.stand = Math.max(0, this.stand - dt / GU_STAND * this.hurry);
      p = { ...p, facing: this.rag.face, crouch: Math.max(p.crouch ?? 0, smooth01(this.stand) * GU_CROUCH), vx: 0, onGround: true };
    }
    p = this.smooth(dt, p);
    this.pose(dt, p);
    this.applyFlesh(dt, p);
    if (this.blend > 0) {
      this.blend = Math.max(0, this.blend - dt / GU_BLEND);
      const w = smooth01(this.blend);
      for (const [s, q] of this.lastPose) {
        s.position.set(mix(s.position.x, q.x + p.x - this.lastAt.x, w), mix(s.position.y, q.y + p.y - this.lastAt.y, w));
        s.rotation += wrap(q.r - s.rotation) * w;
      }
      // (mezclar sitio y giro por separado suelta las rodillas: cada espinilla, en la punta de su muslo; el pie lo busca tieFeet)
      for (const { up, lo } of this.rig.legs) lo.position.set(up.position.x - Math.sin(up.rotation) * L_UP_LEG, up.position.y + Math.cos(up.rotation) * L_UP_LEG);
    }
    this.scrap.apply(dt, this.rig, this.top);
    if (this.turnTime > 0) this.easeTurn(dt, p);
    this.tieFeet();
    this.onFeet = p.onGround && this.blend === 0 && this.stand === 0;
    const still = p.onGround && this.blend === 0 && !this.arms.punching && (!this.arms.toss.on || this.arms.toss.set) && !this.arms.eat.on && Math.abs(p.vx) < 2 && !this.gait.legs.some((l) => l.swinging);
    this.draw(dt, still, clamp(this.air.value, 0, 1));
  }

  /** Con un golpe, la pierna gira por su peso y el pie se queda pisando: la pierna se dobla lo que haga falta para llegar a él */
  private tieFeet() {
    for (const { up, lo, foot } of this.rig.legs) {
      const H = up.position, F = foot.position, ex = lo.position.x - Math.sin(lo.rotation) * L_LO_LEG, ey = lo.position.y + Math.cos(lo.rotation) * L_LO_LEG, w = smooth01((Math.hypot(ex - F.x, ey - 1 - F.y) - 1) / 2.5);
      if (w <= 0) continue;
      const bend = Math.abs(this.side) < 1 ? this.side : Math.sign(this.side), k = ikTurn(H.x, H.y, F.x, F.y + 1, L_UP_LEG, L_LO_LEG, -bend);
      // (a media vuelta la espinilla puede solaparse con el muslo: lo que se apartaba de su punta tampoco cambia de golpe)
      const v = Math.abs(bend) < 1 ? 1 - w : 0, ox = (lo.position.x - H.x + Math.sin(up.rotation) * L_UP_LEG) * v, oy = (lo.position.y - H.y - Math.cos(up.rotation) * L_UP_LEG) * v;
      up.rotation += wrap(Math.atan2(k.ky - H.y, k.kx - H.x) - Math.PI / 2 - up.rotation) * w;
      lo.position.set(H.x - Math.sin(up.rotation) * L_UP_LEG + (k.sx - k.kx) * w + ox, H.y + Math.cos(up.rotation) * L_UP_LEG + (k.sy - k.ky) * w + oy);
      lo.rotation += wrap(Math.atan2(k.ey - lo.position.y, k.ex - lo.position.x) - Math.PI / 2 - lo.rotation) * w;
      F.set(mix(F.x, k.ex, w), mix(F.y, k.ey - 1, w));
    }
  }

  /** Lo que tarda el cuerpo de cintura para arriba en pasar de un lado al otro al darse la vuelta (s). 0 = de golpe, como el personaje: su giro es instantáneo a propósito */
  protected turnTime = 0;
  private turnMix = 0; private turnTop = 0;
  /** Hacia dónde dan las rodillas (-1..1): al darse la vuelta pasan por el medio */
  protected side = 0;
  private onFeet = false;
  private drawn = new Map<Sprite, { x: number; y: number; r: number }>(); private turnFrom = new Map<Sprite, { x: number; y: number; r: number }>();
  private turnBy = new Map<Sprite, number>();      // lo que le falta por girar a cada pieza: siempre hacia el mismo lado
  private easeTurn(dt: number, p: BodyState) {
    const { rig } = this, parts = [rig.upperBody, rig.head, ...rig.shoulders, ...rig.armUp, ...rig.armLo];
    if (this.turnTop && this.turnTop !== this.top && this.drawn.size) { this.turnMix = 1; [this.turnFrom, this.drawn] = [this.drawn, this.turnFrom]; this.turnBy.clear(); }
    this.turnTop = this.top;
    this.turnMix = Math.max(0, this.turnMix - dt / this.turnTime);
    const w = smooth01(this.turnMix), bone = rig.armUp.map((s, i) => Math.hypot(rig.armLo[i].position.x - s.position.x, rig.armLo[i].position.y - s.position.y));
    for (const s of parts) {
      const q = w > 0 && this.turnFrom.get(s);
      if (q) { s.position.set(mix(s.position.x, p.x + q.x, w), mix(s.position.y, p.y + q.y, w)); const was = this.turnBy.get(s) ?? 0, by = was + wrap(q.r - s.rotation - was); this.turnBy.set(s, by); s.rotation += by * w; }
      const i = rig.armLo.indexOf(s);
      if (q && i >= 0) { const u = rig.armUp[i]; s.position.set(u.position.x - Math.sin(u.rotation) * bone[i], u.position.y + Math.cos(u.rotation) * bone[i]); }      // (el codo no se suelta)
      this.drawn.set(s, { x: s.position.x - p.x, y: s.position.y - p.y, r: s.rotation });
    }
  }

  /** Lo exacto, a píxeles: cada pieza en su sitio de la cuadrícula y ya girada (RotSprite) */
  private draw(dt: number, still: boolean, footAir: number) {
    // (el giro instantáneo no es un tirón: no se reparte)
    const { rig } = this, way = [rig.lowerBody, rig.upperBody, rig.head].reduce((n, s) => n * 2 + (s.scale.x > 0 ? 1 : 0), 0), flip = way !== this.way && this.turnTime === 0 && !this.down;
    this.way = way;
    rig.loose = this.down && !this.getup.active && !this.scramble.active;
    this.steady.apply(rig, dt, this.arms.active, flip, this.onFeet && !this.down ? this.side : 0);
    rig.join();
    this.grid.place(this.rig, dt, still, footAir);
    this.rig.attach();
    for (const r of this.rig.rots) r.apply(STICK);
    warm(this.rig.rots, 0.4);
  }

  /** Tumbado, y luego levantándose: sigue siendo física, pero con apoyos y poses a las que tiende */
  private lie(dt: number, p: BodyState) {
    // Con algo encima: cae, y en cuanto da contra el suelo se defiende
    if (p.pin && !this.lifeless) {
      if ((this.pinT += dt) > 0.12 && !this.under.active) this.under.start();
      if (this.under.active) { if (p.ask) this.under.want = p.ask; this.under.update(dt); }
    } else { this.under.stop(); this.pinT = 0; }
    if (p.scramble && !this.scramble.active) {
      this.getup.stop();
      this.lastPose.clear(); this.lastAt.x = this.rag.pts[0].x; this.lastAt.y = this.rag.pts[0].y; this.blend = 1;      // (si se vuelve hacia el otro lado, los brazos van hasta allí)
      for (const s of [...this.rig.armUp, ...this.rig.armLo, ...this.rig.shoulders]) this.lastPose.set(s, { x: s.position.x, y: s.position.y, r: this.rig.rots.find((o) => o.sprite === s)?.angle ?? s.rotation });
      this.turnBy.clear();
      this.scramble.start(p.plea ?? 0);
      this.settle({ ...p, facing: this.rag.face, crouch: Math.max(GU_CROUCH, p.crouch ?? 0) });
    }
    if (!p.knock && !this.getup.active && !this.scramble.active) this.getup.start(p);
    if (this.scramble.active) {
      this.pose(dt, this.smooth(dt, { ...p, facing: this.rag.face, crouch: Math.max(SCR_CROUCH, p.crouch ?? 0), jet: 0, knock: null, stumble: 0, pitch: 0 }));
      this.scramble.update(dt, p, this.rig.points());
    } else if (this.getup.active) { this.rag.pace = this.hurry; this.getup.update(dt * this.hurry, p); }
    else if (!this.under.active) {
      this.huddle();
    }
    this.rag.jointed = !!p.pin; this.rag.dead = this.lifeless;      // (con alguien encima, desde el primer momento: su peso le doblaría un codo o una rodilla al revés)
    if (this.lifeless) this.slump(dt);
    this.rag.step(dt);
    if (!this.rag.load) this.crash(dt);                          // (con alguien encima, ya le hace sangre él)
    this.rag.load = this.guard = this.foe = null;      // (quien se apoye en él lo dice en cada fotograma)
    const torso = this.rag.pose(this.rig, dt);
    if (this.scramble.active && this.blend > 0) {
      this.blend = Math.max(0, this.blend - dt / 0.16);
      const w = smooth01(this.blend), P0 = this.rag.pts[0];
      for (const [s, q] of this.lastPose) {
        s.position.set(mix(s.position.x, q.x + P0.x - this.lastAt.x, w), mix(s.position.y, q.y + P0.y - this.lastAt.y, w));
        const was = this.turnBy.get(s) ?? 0, by = was + wrap(q.r - s.rotation - was); this.turnBy.set(s, by);      // (siempre por el mismo lado)
        s.rotation += by * w;
      }
    }
    if (this.under.active) this.scrap.stop(); else this.scrap.apply(dt, this.rig, this.rag.face);
    const f = this.rag.face, T = this.rag.pts[1], n = this.nozzle;
    n.x = T.x - f * JET_NOZZLE_BACK * Math.cos(torso); n.y = T.y - f * JET_NOZZLE_BACK * Math.sin(torso);
    n.dx = 0; n.dy = 1;
  }

  private huddled = 0;
  /** Encogido: las rodillas hacia el pecho */
  private huddle() {
    this.huddled += (this.curl - this.huddled) * 0.15;
    const { soft, pts: P } = this.rag;
    if (this.huddled < 0.03) { if (this.huddled) soft.clear(); this.huddled = 0; return; }
    for (const i of [10, 13]) soft.set(i, { x: mix(P[i].x, mix(P[0].x, P[1].x, 0.9), 0.5), y: P[i].y - 1, k: 0.05 * this.huddled });
  }

  /**
   * Pone la animación normal quieta en este sitio, sin nada de lo que recordaba del anterior (alturas suavizadas, pies,
   * velocidades). Para cuando el cuerpo ha aparecido en otro lado sin que ella lo viera moverse.
   */
  private settle(p: BodyState) {
    this.gait.settle(p); this.arms.settle(); this.side = 0;
    const crouch = p.crouch ?? 0;
    this.setHeight(p, this.gait.gy - HIP_HEIGHT + CROUCH_DROP * crouch);
    for (const s of [this.air, this.impact, this.lean]) s.set(0);
    this.tilt.set(crouch * CROUCH_HUNCH * p.facing);
    this.vyWas = 0; this.wasGround = true;
  }

  private setHeight(p: BodyState, hip: number) {
    this.pelvis.set(hip); this.headY.set(hip - this.gait.gy); this.bodyH.set(hip); this.bodyHWas = hip; this.boxWas = p.y; this.bodyAir = 0;
    this.ready = true;
  }

  /** El mismo estado del cuerpo, con lo de caer suavizado */
  private smooth(dt: number, p: BodyState): BodyState {
    this.fight.step(dt, p.fight ?? 0, 0.06); this.steer.step(dt, p.steer ?? 0, 0.05); this.wild.step(dt, p.wild ?? 0, 0.08);
    this.tired.step(dt, p.tired ? 1 : 0, p.tired ? 0.13 : 0.2);
    const w = clamp(this.tired.value, 0, 1);
    // Resopla: el aire entra y sale casi a la par, cada vez más despacio. Empieza el pecho, le siguen los hombros y luego la cabeza.
    // Al enderezarse aún le dura un par de respiraciones
    if (p.tired && this.tired.value < 0.05) this.tiredT = 0;
    if (p.tired && this.puff.value < 0.02) this.breathT = 0.6;      // (lo primero, una bocanada)
    this.puff.step(dt, p.tired ? 1 : 0, p.tired ? 0.1 : 1.5);
    this.tiredT = p.tired ? this.tiredT + dt : this.puff.value > 0.02 ? this.tiredT : 0;
    this.breathT += dt * mix(BREATH[0], BREATH[1], clamp(this.tiredT / 3, 0, 1));
    const air = this.puff.value > 0.02 ? clamp(this.puff.value, 0, 1) : 0, lung = (late: number) => air * Math.sin((this.breathT - late) * 6.283);
    this.breath = lung(0); this.heave = lung(0.09); this.nodding = lung(0.17);
    this.prop.step(dt, p.tired && p.onGround && Math.abs(p.vx) < 6 && !this.arms.punching && !this.arms.toss.on && !this.arms.eat.on ? 1 : 0, 0.11);
    if (w > 0.01) p = { ...p, crouch: Math.max(p.crouch ?? 0, w * (TIRED_CROUCH - 0.035 * this.breath)) };
    return { ...p, fight: this.fight.value, steer: this.steer.value, wild: this.wild.value };
  }

  /** Movimiento físico: la animación propone la pose y el peso de cada parte la mueve */
  private applyFlesh(dt: number, p: BodyState) {
    if (this.stand > 0) { this.flesh.reset(); this.fleshPose = null; this.holdX.reset(); this.holdY.reset(); return; }
    const { rig, flesh: F } = this, T = rig.points(), first = !this.fleshPose, [far, near] = rig.legs;
    this.fleshPose = T;
    const rots = [rig.upperBody, rig.head, ...rig.armUp, ...rig.armLo, far.up, near.up, far.lo, near.lo].map((s) => s.rotation);
    rots[1] -= this.headLook;                                    // mirar al otro lado es girar la cabeza, no el cuello
    const dvx = first ? 0 : p.vx - this.fleshVx, bump = p.onGround && Math.abs(p.vy - this.fleshVy) < BUMP_VY * 1.5, dvy = first || bump ? 0 : p.vy - this.fleshVy;
    const K = this.shock;
    if (K.on || F.torso.hurt) {
      F.torso.hurt = K.back.value; F.head.hurt = K.neck.value;
      for (const i of [0, 1]) { const hold = i === this.striker ? 0 : 1; F.armUp[i].hurt = K.up[i].value * hold; F.armLo[i].hurt = K.lo[i].value * hold; }      // (el que pega no se suelta)
    }
    F.wide = this.arms.toss.on;
    F.step(dt, T, rots, p.facing, this.top, dvx, dvy, p.vx, p.vy, p.onGround, p.spin ?? 0, this.striker, p.wild ?? 0, (x, y) => isSolid(this.world.getTile(x, y)));
    this.fleshVx = p.vx; this.fleshVy = p.vy;
    // Cada pieza gira lo suyo (los píxeles los pone luego la cuadrícula)
    const move = (s: Sprite, i: number, part: { turn: number; ease: number; hurt: number }) => {
      s.position.set(s.position.x + F.off[i].x, s.position.y + F.off[i].y);
      s.rotation += part.turn + part.ease + part.hurt;
    };
    move(rig.upperBody, 1, F.torso);
    move(rig.head, 2, F.head);
    for (let i = 0; i < 2; i++) {
      const s = 3 + i * 3, h = 9 + i * 3, leg = rig.legs[i];
      move(rig.shoulders[i], s, F.torso);
      move(rig.armUp[i], s, F.armUp[i]);
      move(rig.armLo[i], s + 1, F.armLo[i]);
      move(leg.up, h, F.legUp[i]);
      move(leg.lo, h + 1, F.legLo[i]);
      const F0 = { x: leg.foot.position.x, y: leg.foot.position.y }, footY = F0.y, footR = leg.foot.rotation;
      move(leg.foot, h + 2, F.legLo[i]);
      if (p.onGround && this.gait.planted(this.gait.legs[i])) {      // apoyado, el pie está en el suelo y punto
        leg.foot.position.y = footY;
        if (this.gait.sway) { const G = this.gait.legs[i]; leg.foot.position.set(G.x, G.y - FOOT_H - 1); leg.foot.rotation = footR; }
      } else if (p.onGround) {      // (y dando el paso, por fuerte que sea el golpe, solo le tiembla)
        const P = leg.foot.position, [d, most] = this.gait.sway ? [0.25, 2] : [1, 4];
        P.set(F0.x + clamp((P.x - F0.x) * d, -most, most), F0.y + clamp((P.y - F0.y) * d, -most, most));
      }
    }
    if (this.gait.sway) this.hold(dt, p.onGround);
  }

  /** Un golpe se lleva la cadera, pero no más de lo que dan las piernas: si un pie apoyado no llegase, el cuerpo se queda con él (y el andar, que lo nota, da el paso) */
  protected held = { x: 0, y: 0 };
  private holdX = new Glide(0.03, 170, 0.04); private holdY = new Glide(0.03, 170, 0.04);
  private hold(dt: number, on: boolean) {
    const { rig, gait } = this, most = LEG_REACH + 1.5;
    let x = 0, y = 0;
    rig.legs.forEach((l, i) => {
      if (!on || !gait.planted(gait.legs[i])) return;
      const dx = l.foot.position.x - l.up.position.x - x, dy = l.foot.position.y + 1 - l.up.position.y - y, d = Math.hypot(dx, dy);
      if (d > most) { x += dx * (1 - most / d); y += dy * (1 - most / d); }
    });
    // (al levantar ese pie el cuerpo no se suelta de golpe: vuelve con su peso)
    x = this.held.x = this.holdX.step(dt, x); y = this.held.y = this.holdY.step(dt, y);
    if (Math.abs(x) + Math.abs(y) < 0.02) return;
    const feet = rig.legs.map((l) => l.foot);
    for (const s of rig.all()) if (!feet.includes(s)) s.position.set(s.position.x + x, s.position.y + y);
  }

  private briskT = 0;
  /** La animación normal: coloca todas las piezas */
  private pose(dt: number, p: BodyState) {
    const { gait, arms } = this, face = p.facing;             // el giro es total e instantáneo
    const top = this.top = arms.advance(dt, face);
    if (!this.ready) { gait.start(p); this.setHeight(p, p.y - HIP_HEIGHT); }
    // Peso de "estar en el aire": en vez de cambiar de pose de golpe, se mezcla la del suelo con la del aire
    this.air.step(dt, p.onGround ? 0 : 1, AIR_HALFLIFE);
    const airW = clamp(this.air.value, 0, 1), { absorb, rise } = this.land(dt, p);
    const f: Frame = { dt, p, face, top, speed: Math.abs(p.vx), crouch: p.crouch ?? 0, airW, wasGround: this.wasGround, absorb, tired: clamp(this.tired.value, 0, 1), breath: this.breath, heave: this.heave, prop: clamp(this.prop.value, 0, 1), stumble: p.stumble ?? 0, brisk: (this.briskT = arms.punching || arms.toss.drive > 0 ? 0.2 : this.briskT - dt) > 0 };
    gait.wide = arms.toss.stance * TOSS.stance;
    gait.update(f, this.pelvis.value);
    this.wasGround = p.onGround;
    this.vyWas = p.vy;
    this.load.step(dt, p.onGround ? p.load ?? 0 : 0, 0.022);

    // En el suelo se inclina desde los pies (la cadera se va un poco y el torso más); en el aire gira entero
    const lie = clamp(p.pitch * (1 - airW), -1, 1);
    this.shock.step(dt);
    const x = p.x + Math.sin(lie) * 9 - face * absorb * 4 + this.shock.hip.value + (arms.toss.drive - arms.toss.back) * TOSS.shift * top;    // (al absorber saca la cadera atrás, para que el pecho no lo tire)
    const trunk = this.trunk(f, x, this.height(f, x) + Math.max(0, this.shock.dip.value), lie, rise);
    this.torso(f, trunk);
    this.legs(f, trunk);
    arms.update(f, trunk, gait, this.rig);
    this.act(f, trunk);
    this.roll(face, trunk.th, p.pitch * airW);
  }

  /** Lo que un cuerpo que no es el personaje hace con los brazos encima de esta pose (ghoul/body.ts) */
  protected act(_f: Frame, _body: Trunk) {}

  /**
   * Despegue y aterrizaje: empujones al muelle de la pelvis. El cuerpo se estira al saltar, se encoge al caer y vuelve solo a su sitio.
   * Si cae de cierta altura, las piernas y la espalda se comen el golpe (absorb), y luego se recompone (rise): cuanto más fuerte, más tarda
   */
  private land(dt: number, p: BodyState) {
    if (this.wasGround && !p.onGround && p.vy < 0) this.impact.kick(-JUMP_EXTEND * JUMP_STYLE);
    if (!this.wasGround && p.onGround) {
      this.hard = clamp((this.vyWas - HARD_LAND_VY) / HARD_LAND_RANGE, 0, 1); this.hardT = 0;
      // (un bache no es una caída: por debajo de cierta velocidad ni se nota)
      // y va más fuerte porque el filtro de altura del cuerpo se come una parte
      this.impact.kick(Math.min(this.vyWas * LAND_SQUASH * 1.5, LAND_SQUASH_MAX) * SQUASH_BOOST * mix(mix(0.4, 1, JUMP_STYLE), 1, Math.min(1, this.hard * 3)) * smooth01((this.vyWas - BUMP_VY) / BUMP_VY));
    }
    this.impact.step(dt, 0, IMPACT_HALFLIFE);
    this.hardT += dt;
    if (!p.onGround) return { absorb: 0, rise: 0 };
    const { hard, hardT } = this, moving = 1 - 0.35 * clamp(Math.abs(p.vx) / 90, 0, 1), time = (0.3 + 0.35 * hard) * moving;
    return {
      absorb: hard * moving * smooth01(hardT / 0.09) * (1 - smooth01((hardT - 0.12) / time)),
      rise: hard * smooth01((hardT - 0.12 - time * 0.45) / (time * 0.5)) * (1 - smooth01((hardT - 0.12 - time) / 0.3)),
    };
  }

  /**
   * A qué altura va la pelvis (x = dónde está). Va con el cuerpo físico (que ya sigue el suelo), no con los pies: así nunca se hunde ni
   * tiembla cuando un pie cambia de sitio. Después, los pies mandan: la cadera no puede quedar tan alta que la pierna no llegue, ni
   * tan baja que se doble del todo.
   */
  private height(f: Frame, x: number) {
    const { dt, p, face, crouch, airW, absorb } = f, { gait, arms, pelvis, bodyH } = this, { runW } = gait;
    const box = p.y - this.boxWas - ((p.shift ?? 0) - this.shiftWas);     // lo que se ha movido la caja (encogerse en el aire sube los pies, no el cuerpo)
    this.shiftWas = p.shift ?? 0; this.boxWas = p.y;
    // El cuerpo sube cuando una pierna pasa por el aire y baja cuando los dos pies están apoyados
    const bobWalk = gait.walking ? -WALK_BOB * gait.lift : 0;
    const ground = gait.gy - HIP_HEIGHT + RUN_HIP_DROP * runW + bobWalk * (1 - runW) + clamp(this.load.value, 0, 1) * JUMP_LOAD_DIP * mix(0.4, 1, JUMP_STYLE) + absorb * HARD_LAND_DIP
      + SLOPE_DIP * Math.min(1, Math.abs(gait.slope.value)) + CROUCH_DROP * crouch + this.impact.value + f.stumble * 4 + (arms.charge * 0.8 + arms.drive) * PUNCH_DIP + Math.max(arms.toss.back * 0.7, arms.toss.drive) * TOSS.dip;
    // En el aire la pelvis viaja con el cuerpo (si no, el muelle se queda atrás al subir rápido y las piernas se aplastan,
    // y al caer se estiran). El muelle solo suaviza la pose respecto al cuerpo.
    if (!p.onGround) pelvis.value += box;
    // El muelle siempre va un poco por detrás de algo que sube o baja a velocidad constante (una cuesta). Se compensa
    // para que el cuerpo no se hunda al subir.
    const lead = p.onGround ? clamp(gait.base.vel, -200, 200) * 1.4427 * (PELVIS_HALFLIFE + BODY_SOFT) : 0;
    const seek = p.onGround ? 0 : gait.seek;
    const goal = mix(ground + lead, p.y - HIP_HEIGHT - 2 * (1 - crouch) + CROUCH_DROP * crouch + seek * 5 * (1 - crouch) + this.impact.value, airW);
    // Agachado, las rodillas se doblan mucho más (si no, la pelvis apenas baja y la cabeza se mete en el techo)
    const legMin = mix(mix(LEG_MIN_BEND, RUN_LEG_MIN, runW), CROUCH_LEG_MIN, Math.max(crouch, absorb * 0.7));
    let min = -Infinity, max = Infinity;
    for (const leg of gait.legs) {
      const dx = Math.abs(leg.x - (x + leg.sign * HIP_SIDE * face));
      const ay = leg.y - FOOT_H;
      if (dx < LEG_REACH) min = Math.max(min, ay - Math.sqrt(LEG_REACH * LEG_REACH - dx * dx) - HIP_DY);
      if (dx < legMin) max = Math.min(max, ay - Math.sqrt(legMin * legMin - dx * dx) - HIP_DY);
    }
    pelvis.step(dt, clamp(goal, min, Math.max(min, max)), PELVIS_HALFLIFE);
    // Que la pierna llegue al pie es obligatorio (si no, se vería separada). Que no se doble demasiado lo corrige el muelle, sin tirones.
    // ...pero sin teletransportarse: baja deprisa, como mucho 5 px por fotograma (mientras, el pie se queda donde llega)
    if (pelvis.value < min) { pelvis.value = Math.min(min, pelvis.value + 300 * dt); pelvis.vel = Math.max(pelvis.vel, 0); }

    // Al correr el cuerpo baja a mitad del apoyo (amortigua) y sube en la fase de vuelo. Va fuera del muelle para que
    // marque bien el ritmo; solo la limita que las piernas lleguen a los pies.
    const bobRun = gait.running ? RUN_BOB * Math.cos(4 * Math.PI * (gait.phase - STANCE * 0.5)) * runW : 0;
    const y = Math.max(pelvis.value + bobRun, Math.min(min, pelvis.value));
    // Último filtro: la altura del cuerpo nunca cambia de golpe (en un corte del terreno, que estire la pierna antes que dar un salto)
    if (p.onGround) { bodyH.step(dt, y, BODY_SOFT); this.bodyAir = 0; }
    else if (p.vy < 0) {                                     // subiendo va con la caja, y lo que traía del suelo se desvanece
      bodyH.value = y + (bodyH.value - this.bodyHWas) * Math.exp(-dt / 0.05); bodyH.vel = p.vy; this.bodyAir = 0;
    } else {
      // Bajando, el mismo filtro pero respecto a la caja: al estirar las piernas para pisar, el cuerpo no da un saltito
      bodyH.value += box; bodyH.vel = this.bodyAir;
      bodyH.step(dt, y, BODY_SOFT);
      this.bodyAir = bodyH.vel; bodyH.vel += p.vy;
    }
    this.bodyHWas = y;
    if (Math.abs(bodyH.value - y) > 14) bodyH.set(y + 14 * Math.sign(bodyH.value - y));
    return bodyH.value;
  }

  /** Cuánto se inclina la parte de arriba del cuerpo (torso, cabeza y brazos), que gira como un bloque alrededor de la pelvis */
  protected trunk(f: Frame, x: number, y: number, lie: number, rise: number): Trunk {
    const { dt, p, face, top, crouch, airW, absorb } = f, { gait } = this, { charge, drive, weight, toss } = this.arms;
    // Al saltar saca la cadera y echa el pecho atrás; según deja de subir, vuelve
    this.chest.step(dt, !p.onGround && !p.jet ? -face * JUMP_CHEST * JUMP_STYLE * clamp(-p.vy / 180, 0, 1) : face * (p.load ?? 0) * JUMP_LOAD_LEAN * JUMP_STYLE, p.onGround ? 0.07 : 0.05);
    // Se adelanta al ir rápido y al correr
    this.lean.step(dt, clamp(p.vx * BODY_LEAN, -3.5, 3.5) + RUN_LEAN * gait.runW * face + crouch * 4 * face + (drive - charge * 0.6) * PUNCH_LUNGE * top, POSE_HALFLIFE);
    // Gira solo hacia delante, al subir una cuesta andando o corriendo. Cuesta abajo, parado o en el aire, se mantiene erguido.
    const uphill = -gait.slope.value * face;                    // > 0 si la cuesta sube hacia donde mira
    const slope = p.onGround ? clamp(uphill * SLOPE_TILT, 0, SLOPE_TILT_MAX) * clamp(f.speed / 60, 0, 1) * (1 - airW) * face : 0;
    // Agachado: encorvado hacia delante (así la cabeza cabe bajo techos bajos)
    this.tilt.step(dt, slope + crouch * CROUCH_HUNCH * face + (drive - charge * 0.6) * PUNCH_TWIST * top + (toss.drive * TOSS.fold - toss.back * (TOSS.lean + 0.15 * clamp(toss.rise, -1, 1))) * top, f.stumble > 0.01 || weight > 0.01 || toss.on ? 0.05 : 0.12);
    // Peleando por no volcar, la espalda se arquea hacia el lado contrario; suelto, se encoge un poco
    const arch = airW * (-0.55 * clamp(p.pitch, -0.6, 0.6) * (p.fight ?? 0) + 0.2 * (p.wild ?? 0) * face);
    const th = this.tilt.value + lie * (lie * face > 0 ? 0.6 : 0.8) + arch + this.chest.value + face * (absorb * HARD_LAND_FOLD - rise * 0.07 + HUNCH * this.battered * (1 - airW) + (TIRED_HUNCH * f.tired - 0.09 * this.breath) * (1 - 0.5 * airW)), c = Math.cos(th), s = Math.sin(th);
    return {
      x, y, th, load: clamp(this.load.value, 0, 1),
      lean: this.lean.value * (0.3 + 0.7 * crouch),             // (el cuerpo ya se inclina de verdad: la inclinación pintada, que adelanta la cabeza, sobra casi toda)
      at: (dx, dy) => ({ x: x + dx * c - dy * s, y: y + dx * s + dy * c }),
    };
  }

  protected torso({ dt, face, top, tired }: Frame, body: Trunk) {
    const { rig, lookAt } = this, { th, lean } = body;
    rig.lowerBody.position.set(body.x, body.y);
    rig.lowerBody.scale.x = face;
    const T = body.at(lean * 0.5, TORSO_DY - 0.9 * this.breath);         // (al coger aire, el pecho sube; y la cabeza, detrás)
    rig.upperBody.position.set(T.x, T.y);
    rig.upperBody.scale.x = top;
    rig.upperBody.rotation = th;
    // La cabeza sigue la altura del cuerpo (respecto al suelo) con un poco de retraso: rebota al trotar y al aterrizar
    const ref = body.y - this.gait.gy;
    this.headY.step(dt, ref, HEAD_LAG);
    const H = body.at(lean, TORSO_DY + HEAD_DY + clamp(this.headY.value - ref, -1.5, 1.5) - 1.7 * this.nodding);
    { const { gnaw, tug } = this.arms.eat; rig.head.position.set(H.x + top * (2 * gnaw - tug), H.y + 1.5 * gnaw); }
    // Mirar al ratón: si queda claramente detrás, la cabeza se gira hacia ese lado (el cuerpo no); con margen para que no
    // cambie una y otra vez cuando el ratón está justo encima
    let goal = 0;
    const { eat } = this.arms;
    if (!lookAt || tired > 0.5 || eat.on) this.headFace = top;
    else {
      const dx = lookAt.x - H.x;
      if (dx * top > 4) this.headFace = top;
      else if (dx * top < -10) this.headFace = -top;
      // El ángulo respecto a "al frente", con límites. Se suma a la inclinación de siempre (agachado, tropiezos...) y se suaviza
      const far = Math.abs(dx), a = Math.atan2(lookAt.y - H.y, Math.max(far, 1e-3));
      goal = clamp(a - th * this.headFace, -HEAD_LOOK_UP, HEAD_LOOK_DOWN) * clamp(far / 12, 0, 1);   // (justo encima o debajo: poco giro)
    }
    // (cansado, le cuelga: mira al suelo)
    goal = mix(goal, 0.24 - 0.17 * this.nodding, 0.9 * tired);
    goal = mix(goal, 0.1, eat.near);                             // (comiendo, mira lo que come)
    this.lookA += (goal - this.lookA) * (1 - Math.exp(-dt * HEAD_LOOK_SPEED));
    this.headLook = this.headFace * (this.lookA + EAT.nod * (eat.gnaw - 0.45 * eat.tug) + 0.05 * eat.chew);
    rig.head.scale.x = this.headFace;
    rig.head.rotation = th + this.headLook;
  }

  private legs({ dt, face }: Frame, body: Trunk) {
    this.side = this.turnTime > 0 && this.side ? clamp(this.side + face * 2 * dt / this.turnTime, -1, 1) || face * 1e-3 : face;
    const { side } = this, way = Math.sign(side);
    this.rig.lowerBody.scale.x = way;
    for (let i = 0; i < 2; i++) {
      const foot = this.gait.legs[i], leg = this.rig.legs[i];
      const hx = body.x + foot.sign * HIP_SIDE * side, hy = body.y + HIP_DY;
      const ay = Math.max(foot.y - FOOT_H, hy + LEG_FOLD);         // el pie nunca a la altura de la cadera: la rodilla daría la vuelta
      const k = ikTurn(hx, hy, foot.x, ay, L_UP_LEG, L_LO_LEG, -side);     // la rodilla se dobla hacia delante
      legTo(leg.up, leg.lo, hx, hy, k);
      leg.foot.position.set(k.ex, k.ey - 1);           // el pie va en el mundo (si no, resbalaría al apoyarse)
      leg.foot.scale.x = way;
      leg.foot.rotation = foot.rot;
    }
  }

  /** En el aire (y con el jetpack) el cuerpo entero gira sobre su centro de gravedad. Y la boquilla, detrás de la espalda, con él */
  private roll(face: number, th: number, turn: number) {
    const pelvis = this.rig.lowerBody.position, T = this.rig.upperBody.position, n = this.nozzle;
    if (Math.abs(turn) > 0.002) {
      const gx = pelvis.x, gy = pelvis.y - (COM_H - HIP_HEIGHT), c = Math.cos(turn), s = Math.sin(turn);
      for (const o of this.container.children) {
        const dx = o.position.x - gx, dy = o.position.y - gy;
        o.position.set(gx + dx * c - dy * s, gy + dx * s + dy * c);
        o.rotation += turn;
      }
    }
    const c = Math.cos(th + turn), s = Math.sin(th + turn), bx = -face * JET_NOZZLE_BACK, by = JET_NOZZLE_DOWN;
    n.x = T.x + bx * c - by * s;
    n.y = T.y + bx * s + by * c;
    n.dx = -Math.sin(turn); n.dy = Math.cos(turn);              // el chorro va hacia abajo, inclinado con el cuerpo
  }
}
