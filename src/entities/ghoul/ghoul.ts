import type { Texture } from 'pixi.js';
import { FLASH_ANGLE, FLASH_RANGE, GHOUL_CORPSE, GHOUL_GLOW, GHOUL_HEAR, GHOUL_HEAR_RUN, GHOUL_HIGH, GHOUL_LIFE, GHOUL_LIT, GHOUL_MOVES, GHOUL_NERVE, GHOUL_PACE, GHOUL_PAIN, GHOUL_REST, GHOUL_ROAR, GHOUL_SPRING, GHOUL_WAIT, PLAYER_CROUCH_FULL, PUNCH_PUSH, RAGDOLL_THUD } from '../../config';
import { rnd } from '../../util/random';
import { clamp, mix, smooth01, wrap } from '../../util/math';
import { Tile, isGround } from '../../world/tiles';
import type { World } from '../../world/world';
import type { House } from '../houses';
import { Player } from '../player';
import type { Character } from '../character';
import { GhoulBody } from './body';
import { collide, touch, crashOf, lumps, nudge, slide } from './bodies';
import { Ambush } from './ambush';
import { Downed } from './downed';
import { bleed } from '../blood';
import { Grief } from './grief';
import { gesture } from './gestures';
import { Moves, type Move } from './moves';
import { Nerve } from './nerve';
import { Prowl } from './prowl';
import { Rider } from './rider';
import { Target } from './target';
import { Walk } from './walk';
import type { Nav, Spot } from './nav';
import { GhoulRig } from './rig';
import type { Ache } from './pain';

/** El haz de la linterna, si está encendida */
export interface Beam { on: boolean; x: number; y: number; angle: number; dist: number }

/** El personaje, tal como está ahora: tumbado, donde está su cuerpo */
export interface Prey { x: number; y: number; vx: number; height: number; crouch: number; running: boolean; knocked: boolean }

/**
 * sleep = en su rincón, temblando agachado o meciéndose absorto. rouse = se levanta. roar = ruge. chase = persigue.
 * maul = te tiene en el suelo. home = te has ido: corre a esconderse en lo más hondo. lurk = ahí está, agazapado a oscuras, esperando a que vuelvas
 */
export type Mood = 'sleep' | 'rouse' | 'roar' | 'chase' | 'maul' | 'lurk' | 'home';

/** Lo que le duele en cada momento */
const ACHE: Record<Mood, Ache> = {
  sleep: { gap: 4, effort: 0.1, nerve: 1.6, storm: 0.22, kit: { neck: 3, belly: 1.5, back: 1 } },
  rouse: { gap: 99, effort: 0.7, nerve: 4, storm: 1.2, kit: {} },
  roar: { gap: 99, effort: 1, nerve: 5, storm: 1, kit: {} },
  chase: { gap: 2.6, effort: 1, nerve: 3, storm: 0.4, kit: { side: 3, neck: 2, leg: 2.5, belly: 0.7, back: 0.7 } },
  maul: { gap: 99, effort: 1, nerve: 2.5, storm: 0.3, kit: {} },
  lurk: { gap: 99, effort: 0.35, nerve: 0.5, storm: 0, kit: {} },
  home: { gap: 2.6, effort: 1, nerve: 2.5, storm: 0.3, kit: { side: 3, neck: 2, leg: 2 } },
};
/**
 * Un ghoul. Su cuerpo es el mismo que el del personaje (player.ts: peso, equilibrio, choques), así que se tambalea y se cae de
 * verdad; esto es su cabeza, que decide qué teclas pulsa y qué hace con los brazos, la espalda y la boca.
 */
export class Ghoul {
  readonly body: Player;
  readonly rig: GhoulRig;
  readonly char: GhoulBody;
  mood: Mood = 'sleep';
  /** s que lleva así */
  t = 0;
  private lit = 0;                              // s que lleva dándole la luz
  readonly bad = Math.random() < 0.5 ? 1 : 0;      // el lado que le duele: ese brazo se lo sujeta
  private last: Spot | null = null;             // lo último que supo de ti dentro de la casa
  backing = false;
  private away = 0;                             // s que llevas fuera
  private again = 0;                            // s hasta que pueda volver a rugir
  // La pelea: se mide (stalk), elige un ataque según la distancia (moves.ts) y lo paga con aire. Caerse, se cae por equilibrio
  life = GHOUL_LIFE;
  dead = false;
  onDeath: (() => void) | null = null;
  readonly moves: Moves;
  readonly walk: Walk;
  readonly aim: Target;
  readonly rider: Rider;
  readonly nerve = new Nerve();
  readonly grief = new Grief();
  readonly prowl = new Prowl();
  readonly ambush: Ambush;
  private dashT = 0;                            // ...y s que corre para despegarse antes de trepar
  private brawl = 0;                            // s que lleva pegado a ti, a golpes: a la larga se va, sí o sí
  private idle = 0;                             // s que lleva parado
  private shaken = false;                       // se acaba de levantar de un golpe tuyo
  private slipT = 0;                            // s hasta que pueda volver a escaparse
  private from = 1;                             // ...y hacia qué lado te tiene
  private wept = false;                         // ya ha llorado por esta caída tuya
  private upT = 0;                              // s que llevas de pie
  private trapped = false;                      // no tiene sitio detrás
  private jam = 0;                              // huyendo, s que lleva atascado
  private hole: Spot | null = null;             // huyendo: a dónde
  /** Atacar cansa (0..1): cuanto más, más tarda en volver a intentarlo y más se le ve jadear */
  tired = 0;
  private rest = 0.8;                           // s hasta el siguiente ataque
  private last2: Move | null = null;            // el último, para no repetirse
  private lie = 9;                              // s desde que te soltó
  private preyVx = 0;
  stun = 0;                                     // s que tarda en volver a mandar en su cuerpo
  private lain = 0;                             // s que lleva en el suelo
  private bumpT = 0;                            // s hasta que otro choque se vuelva a notar
  private spasms: { at: number; i: number; x: number }[] = [];      // muerto: cuándo se le encoge un miembro, cuál y hacia dónde
  private post = 58; private postT = 0; private stuckT = 0;      // midiéndote: a qué distancia se pone, y s hasta que cambie de idea

  constructor(private world: World, tex: Record<string, Texture>, tone: number, spots: number, skin: Map<Texture, Texture>, private home: { x: number; y: number }, private face: number, readonly rocking: boolean) {
    this.body = new Player(world, home.x, home.y, false);
    this.body.bendSpeed = 95; this.body.heavy = true;
    this.body.facing = face;
    this.body.height = PLAYER_CROUCH_FULL;                      // (nace agachado: de pie no cabría en su rincón)
    this.char = new GhoulBody(this.rig = new GhoulRig(tex, tone, spots, skin), world);
    this.moves = new Moves(this.body, this.char);
    this.walk = new Walk(this, this.body, this.char, this.moves, world);
    this.aim = new Target(this.rig, this.char, this.nerve);
    this.rider = new Rider((x, y) => this.rig.floor(x, y));
    this.downed = new Downed(this.body, this.char);
    this.ambush = new Ambush(world);
  }

  get awake() { return this.mood !== 'sleep'; }
  /** Lo que de él va por delante del personaje: encima de él, medio cuerpo; pegando o agarrado, el brazo */
  get over() { const M = this.moves; return this.mood === 'maul' ? this.rig.front() : M.kind && M.phase === 'go' && M.hand === 1 && M.kind !== 'ram' ? this.rig.front().slice(-4) : []; }
  /** Por dónde va el grito (s), o -1 */
  get cry() { return this.mood === 'roar' ? this.t : -1; }
  drift = 0;                            // como t, pero se para cuando se calla: durmiendo, se queda a medio mecer
  private heard = false;                        // dormido: ya ha notado que andas cerca
  private readonly downed: Downed; private preyX = 0;
  /** Las arremetidas del grito: tres, ninguna igual (0..1) */
  get lunge() {
    const k = this.cry / GHOUL_ROAR, one = (at: number, w: number, a: number) => { const d = (k - at) / w; return d > 0 && d < 1 ? a * smooth01(d / 0.25) * (1 - smooth01((d - 0.35) / 0.65)) : 0; };
    return this.cry < 0 ? 0 : Math.max(one(0.17, 0.24, 1), one(0.4, 0.13, 0.55), one(0.52, 0.28, 0.9));
  }

  /** Le han cambiado el mapa: lo que sabía de él no vale */
  forget() { this.nerve.fleeT = 0; this.ambush.drop(); this.hole = null; this.last = null; this.walk.leap = null; this.walk.climb.stop(); }

  private get steady() { return !this.moves.kind && !this.walk.leap && !this.walk.climb.on && !this.body.knocked && this.body.onGround && this.stun <= 0; }

  // Te has ido
  /** Los rincones de su casa donde puede esperarte (ghouls.ts), con la pared hacia la que duerme en cada uno */
  lairs: { x: number; y: number; face: number }[] = [];
  /** Fuera las de perder las tiene él: se va a lo más hondo, y a igual hondura, lejos de por donde has salido */
  private hide(at: Spot | null, h: House, nav: Nav) {
    this.nerve.drop(); this.prowl.drop(); this.ambush.drop(); this.char.dread.drop(); this.hole = null; this.dashT = 0; this.backing = false;
    let most = -1;
    for (const q of this.lairs) {
      const s = nav.at(q.x - h.X, q.y - h.Y);
      if (!s) continue;
      nav.aim(s);
      const far = s.deep + (this.last ? Math.min(nav.left(this.last), 2000) * 0.08 : 0);
      if (far > most && (!at || nav.left(at) < Infinity)) { most = far; this.home = { x: q.x, y: q.y }; this.face = q.face; }
    }
    this.walk.how = 'run'; this.walk.stiff = false; this.walk.beat = 3; this.walk.goal = GHOUL_PACE[1];
    this.be('home');
  }

  private watch = 1;                            // esperándote: hacia dónde mira
  /** Hacia qué lado queda por donde vas a venir */
  private way(at: Spot, nav: Nav) {
    if (!this.last) return -this.face;
    nav.aim(nav.inner(this.last));
    let s = at;
    for (let k = 0; k < 14; k++) s = nav.next(s)?.spot ?? s;
    return Math.sign(s.x - at.x) || -this.face;
  }

  private be(m: Mood) { this.mood = m; this.t = 0; this.walk.beat = 0; }

  /** ¿Hay algo que le corte el paso o la vista en esa dirección? (los suelos finos también, aunque la luz los cruce) */
  private wall(x: number, y: number, angle: number, far: number) { return !!this.world.raycast(x, y, angle, far, true); }

  /** ¿Se ven? (de cabeza a cabeza o de pecho a pecho) */
  private sees(p: Prey) {
    const x = this.body.x, y = this.body.y;
    return [[0.85, 0.85], [0.5, 0.5]].some(([a, b]) => {
      const y0 = y - this.body.height * a, dx = p.x - x, dy = p.y - p.height * b - y0, d = Math.hypot(dx, dy);
      return !this.wall(x, y0, Math.atan2(dy, dx), d - 4);
    });
  }

  /** La linterna: 1 = le da; menos = la tiene encendida ahí al lado, y algo le llega */
  private lamp(b: Beam) {
    if (!b.on) return 0;
    let most = 0;
    for (const k of [0.95, 0.7, 0.45, 0.15]) {
      const dx = this.body.x - b.x, dy = this.body.y - this.body.height * k - b.y, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      // (a oscuras el haz sigue más allá del ratón: shaders/common.ts, flashHit)
      const on = d < FLASH_RANGE * 0.93 && Math.abs(wrap(a - b.angle)) < (FLASH_ANGLE + 4) * Math.PI / 180 + 9 / Math.max(d, 8) ? 1 : d < GHOUL_GLOW ? 0.3 : 0;
      if (on > most && !this.world.raycast(b.x, b.y, a, d - 8)) most = on;
    }
    return most;
  }

  /** No está a por ti: durmiendo, escondiéndose o esperándote */
  private get unaware() { return this.mood === 'sleep' || this.mood === 'home' || this.mood === 'lurk'; }
  /** Algo lo saca de lo suyo: dormido se levanta y ruge; si ya sabía de ti, sale disparado */
  private stir() {
    this.lit = 0;
    if (this.mood === 'sleep') { this.be('rouse'); return; }
    this.away = 0; this.rest = 0.2; this.again = Math.max(this.again, 5); this.prowl.rush = 3; this.char.dread.drop(); this.be('chase');
  }

  /** Te nota (solo si estás dentro de su casa): por la linterna o porque pasas cerca sin agacharte. Esperándote, con que te acerques; escondiéndose, si te le echas encima */
  private notices(dt: number, p: Prey, beam: Beam, inside: boolean) {
    const lamp = inside && this.mood !== 'home' ? this.lamp(beam) : 0;
    this.lit = lamp ? this.lit + dt * lamp : Math.max(0, this.lit - dt * 0.3);
    if (!inside) return false;
    const near = Math.hypot(p.x - this.body.x, (p.y - this.body.y) * 1.3);
    if (this.mood === 'home') return near < 80 && this.steady && this.sees(p);
    const loud = p.knocked || p.crouch < 0.4 && near < (p.running ? GHOUL_HEAR_RUN : GHOUL_HEAR);
    return this.lit > GHOUL_LIT || (loud && near < GHOUL_HEAR_RUN || this.mood === 'lurk' && near < GHOUL_SPRING) && this.sees(p);
  }

  /** p = el personaje; inside = está dentro de su casa */
  update(dt: number, player: Player, victim: Character | null, beam: Beam, inside: boolean, h: House, nav: Nav) {
    dt = Math.min(dt, 1 / 30);
    this.leak(dt);
    if (this.dead) { this.rot(dt, player, victim); return; }
    const v = player.view(), lies = player.knocked && !!victim?.ragdolling,      // (tirado, estás donde está tu cuerpo, no donde te caíste)
      p: Prey = { x: lies ? victim!.bodyX : v.x, y: lies ? victim!.bodyY + 8 : v.y, vx: player.vx, height: player.knocked ? 20 : player.height, crouch: player.crouch, running: player.running, knocked: player.knocked };
    this.stun -= dt; this.rest -= dt; this.bumpT -= dt; this.lie += dt;
    this.nerve.tick(dt);
    if (this.mood === 'chase') this.ambush.tick(dt);
    if (this.mood === 'chase' && !p.knocked) {
      const far = Math.abs(p.x - this.body.x);
      this.brawl = far > 100 ? Math.max(0, this.brawl - dt * 2) : this.brawl + (far < 75 && !this.body.knocked ? dt : 0);
      if (this.fed) this.slipT = Math.min(this.slipT, 0);
    } else if (this.mood !== 'maul' && this.mood !== 'chase') this.brawl = 0;
    this.slipT -= dt; this.walk.hurry = !!this.ambush.goal || this.nerve.fleeT > 0 || this.mood === 'home';
    this.char.beat = this.mood === 'chase' ? 0.8 * this.tired * (this.char.dread.on ? 0.5 : 1) : 0;
    this.upT = p.knocked ? 0 : this.upT + dt;
    if (this.upT > 0.5) this.wept = false;
    if (this.grief.on && (this.mood !== 'chase' || this.body.knocked)) this.grief.stop();
    this.grief.update(dt);
    this.t += dt; this.drift += dt * (1 - this.char.dread.hush); this.again -= dt;
    const { body, char, moves: M, rider: R } = this;
    body.keys.clear(); body.sift = false;
    // Peleando se concentra: ni espasmos ni descargas, solo el temblor de siempre
    const A = ACHE[this.mood], K = this.walk.climb, busy = K.on || this.walk.leap || this.walk.crash > 0 || this.mood === 'maul' || this.mood === 'chase' && Math.abs(p.x - body.x) < 130;
    char.pain.ache = busy ? { gap: 99, kit: {}, effort: 0.6 + 0.4 * this.tired, nerve: 0.25, storm: 0 } : { ...A, gap: A.gap, nerve: A.nerve * GHOUL_PAIN, storm: A.storm * GHOUL_PAIN };
    body.bendSpeed = this.walk.leap || this.walk.air > 0 ? 220 : 95;              // despacio, le duele; pero para saltar por un hueco justo tiene que encogerse a tiempo
    this.walk.crash -= dt; this.walk.steady -= dt;
    if (K.on && (body.knocked || this.stun > 0)) { K.stop(); if (!body.knocked) body.fall(-K.dir, 0.3); }
    if (K.on) { if (K.update(dt)) { this.walk.crash = 0.3; this.walk.flat = true; this.walk.steady = 2; this.rest = Math.max(this.rest, 0.7); } }
    else if (this.mood === 'maul') { if (victim) this.ride(dt, player, victim); }
    else if (!body.knocked && this.stun <= 0) { this.think(dt, p, beam, inside, h, nav); if (victim) this.fight(dt, p, player, victim, inside, h, nav); }
    if (victim) {
      this.touch(player, victim);
    }
    if (M.kind && (body.knocked || this.mood !== 'chase')) M.stop();
    this.preyVx = player.vx; this.preyFar = player.knocked || Math.abs(player.x - body.x) > 38; this.preyX = p.x; this.tired = Math.max(0, this.tired - dt * (M.kind ? 0.03 : 0.17));
    if (body.slam) { char.smack(true, -Math.sign(body.slam), 0, 0.9); body.slam = 0; }
    if (player.slam) { if (victim) { victim.flinch(true, -Math.sign(player.slam), Math.min(1.2, Math.abs(player.slam) / 150)); char.onStep?.(player.x, player.y, -player.slam); } player.slam = 0; }
    this.totter(dt);
    if (this.mood !== 'maul' && !K.on) this.guard(h, nav);
    char.busy = M.kind && M.phase !== 'after' ? 1 : this.mood === 'maul' ? 0.7 * (1 - 0.8 * R.reeling) : 0;
    if (this.walk.crash > 0 && body.onGround) {
      // De manos: si estás a su altura, sigue viniendo a gatas (trepando no: se caería). Si lo que ha fallado es el salto, ahí se queda, y ahí lo tienes
      const to = Math.abs(p.x - body.x) > 36 && Math.abs(p.y - body.y) < 30 && !this.walk.flat && this.mood === 'chase' && [...body.keys].find((k) => k === 'KeyA' || k === 'KeyD');
      body.keys.clear(); body.keys.add('KeyS');
      if (to) { body.keys.add(to); body.pace = 1.1; }
    } else this.walk.flat = false;
    if ((this.walk.reel -= dt) > 0 && body.onGround && !body.knocked && body.lean.angle * this.walk.reelTo < 0.5 && body.lean.vel * this.walk.reelTo < 2.6) body.lean.hit(this.walk.reelTo * 36 * 75 * dt, 1);
    // Un empujón no lo sube por una pared: se queda contra ella
    const shove = Math.sign(body.vx);
    if (body.onGround && !body.knocked && (this.stun > 0 || this.nerve.hopT > 0 || M.kind) && [0, 1].every((n) => isGround(this.world.getTile(body.x + shove * (9 + n * 5), body.y - 11 - n * 5)))) body.vx *= Math.exp(-dt / 0.03);
    if (this.mood === 'maul') body.crouch = 1; else if (!K.on) body.update(dt, true);
    if (this.mood === 'chase' && this.backing && this.nerve.fleeT <= 0) body.facing = Math.sign(p.x - body.x) || 1;      // recula sin darte la espalda
    if (this.mood === 'maul') body.facing = R.dir;
    if (M.kind) body.facing = M.dir;
    if (this.walk.leap) body.facing = this.walk.leap.face;                // (corrigiendo en el aire no se da la vuelta)
    char.hanging = K.on ? 1 : 0; char.hauled = K.up; char.tug = K.pull; char.through = K.on; if (K.on) this.rig.edge = K.hands;
    this.rig.grip = K.grip;
    char.leaping = !K.on && !body.onGround && this.walk.air > 0.03 && (!!this.walk.leap || M.kind === 'leap' || char.dropping || this.walk.air > 0.12) ? clamp(1.25 - body.vy / 240, 0, 1) : 0;
    if (body.onGround && this.walk.air > 0.16 && !body.knocked && this.mood !== 'maul') this.walk.land(this.walk.air, char.dropping);
    char.dropping = !K.on && !body.onGround && !body.knocked && !this.walk.leap && !M.kind && this.mood !== 'maul' && (char.dropping || this.walk.air > 0.03);
    this.walk.settle(dt);
    if (body.knocked) this.walk.leap = null;
    this.walk.air = body.onGround || K.on ? 0 : this.walk.air + dt;
    char.lookAt = !this.awake || (this.mood === 'home' || this.mood === 'lurk') && !char.dread.on || this.mood === 'rouse' && this.t < 0.45 || this.stun > 0 || this.nerve.fleeT > 0 || this.grief.on && (this.grief.saw < 0.5 || this.grief.broke > 0.5) ? null : this.mood === 'maul' && victim ? victim.headAt : { x: p.x, y: p.y - p.height * 0.85 };
    char.kneel = this.mood === 'maul' && !body.knocked ? 1 : 0;
    char.seat = this.mood === 'maul' ? { x: R.hip.x, y: R.hip.y, lean: R.lean } : null;
    char.fours = this.walk.crash > 0.1 && body.onGround && !body.knocked ? 1 : 0;
    char.near = victim && Math.abs(victim.anchor.x - char.anchor.x) < 70 && !this.moves.air ? lumps(victim) : [];
    char.want = gesture(this, p, victim); char.gather = this.mood === 'maul' ? 0 : body.gather;
    char.toward = Math.abs(p.x - body.x) < 200 ? Math.sign(p.x - char.anchor.x) : 0;
    if (this.lain > 0 && !body.knocked && this.mood === 'chase' && Math.abs(p.x - body.x) < 90 && !p.knocked) { this.nerve.wake(Math.abs(p.x - body.x) < 46); this.shaken = true; this.slipT = Math.min(this.slipT, 0); }      // (de pie, y con la guardia aún puesta)
    this.downed.update(dt, player, victim);
    if (body.knocked) this.rig.open += ((char.scrap.cover ? 0.9 : 0.35) - this.rig.open) * Math.min(1, dt * 12);
    char.update(dt, body.view());
    body.feelBody(char.flesh.com, char.flesh.twist);
    // (peleando no espera a quedarse quieto del todo para levantarse)
    this.lain = body.knocked ? this.lain + dt : 0;
    if (char.ragdolling) body.followBody(char.bodyX, char.bodyY, char.bodyCalm || this.lain > 1);
    if (char.standFace !== null) body.facing = char.standFace;
    body.waitBody(char.getupLeft);
  }

  private think(dt: number, p: Prey, beam: Beam, inside: boolean, h: House, nav: Nav) {
    const { body } = this, side = Math.sign(p.x - body.x) || 1, at = nav.at(body.x - h.X, body.y - h.Y);
    if (inside) this.last = nav.at(p.x - h.X, p.y - h.Y) ?? this.last;
    this.away = inside ? 0 : this.away + dt;
    if (this.unaware && this.notices(dt, p, beam, inside)) { this.stir(); return; }
    const D = this.char.dread;
    switch (this.mood) {
      case 'sleep': {
        body.keys.add('KeyS');
        // Pasas cerca: se queda quieto a medio mecerse. Puede que te haya notado; no hace nada más
        const near = Math.hypot(p.x - body.x, (p.y - body.y) * 1.3);
        if (near > 190) this.heard = false; else if (!this.heard && near < 125) { this.heard = true; D.hold(rnd(1.6, 2.8), 0.16); }
        return;
      }
      case 'rouse':                                            // deja de temblar. La cabeza se vuelve hacia ti, ella sola; luego el cuerpo la sigue y se pone de pie, sin prisa
        if (this.t < 1.15) D.hold(0.1, 0.34);
        if (this.t < 0.85) body.keys.add('KeyS');
        if (this.t > 0.95) body.facing = side;
        if (this.t > 1.75) this.be('roar');
        return;
      case 'roar':
        body.facing = side;
        // En cada arremetida se le escapa medio paso hacia ti
        if (this.lunge > 0.35 && Math.abs(p.x - body.x) > 34) { body.pace = 0.35; body.keys.add(side > 0 ? 'KeyD' : 'KeyA'); }
        if (this.t > GHOUL_ROAR) { this.again = rnd(5, 9); this.be('chase'); }
        return;
      case 'chase': {
        if (this.away > 0.45) { this.hide(at, h, nav); return; }
        if (!at || !this.last) { this.walk.back(h, nav, this.t); return; }
        nav.aim(nav.inner(this.last));                         // (en la misma puerta no te sigue: te espera dentro)
        const gap = Math.abs(p.x - body.x);
        // En otro piso no se queda a pensárselo: si no te alcanza desde ahí, va a por ti
        this.idle = Math.abs(body.vx) < 12 && body.onGround && !this.walk.leap && !this.moves.kind && (this.walk.crash <= 0 || p.y < body.y) ? this.idle + dt : 0;
        if (this.idle > 0.33 && Math.abs(p.y - body.y) > 40) { this.idle = 0; this.ambush.holdT = 0; this.ambush.calm = Math.max(this.ambush.calm, 0.6); this.prowl.drop(); this.char.dread.drop(); }
        if (this.moves.kind) return;
        if (this.weep(dt, p, gap, side, h, nav)) return;
        if (this.scared(dt, p, gap, side, at, h, nav)) return;
        if (this.above(dt, p, gap, side, at, h, nav)) return;
        // (cara a cara, solo en el mismo suelo: si estás en otro piso o al otro lado de un agujero, va a por ti)
        const level = nav.flat(at, this.last) && Math.abs(p.y - body.y) < 34;      // (más arriba o más abajo no llega: se acerca)
        const R = this.prowl, near = body.onGround && !this.walk.leap && !p.knocked && this.walk.crash <= 0;
        if (R.tick(dt)) this.rest = Math.random() < 0.5 ? 0 : 0.7;      // se acabó mirar: o carga desde ahí, o viene corriendo
        if (R.far && gap < 56) R.drop();                       // (te le has metido encima)
        if (near && level && gap > 56 && gap < 170 && this.rest > 0 && this.nerve.room > 1) R.round();
        if (near && !level && gap < 150 && Math.abs(p.y - body.y) > 40) R.below();
        if (gap < (R.far ? 210 : 96) && level && body.onGround && !this.walk.leap && this.sees(p)) {      // cara a cara: te mide
          if (R.rush > 0 && gap < 66) { R.rush = 0; this.rest = Math.min(this.rest, 0.1); }
          if (R.rush <= 0) { this.stalk(dt, gap, side, p); return; }
        }
        if (R.under && near && !level && this.shadow(dt, p, at, h, nav)) return;
        this.backing = false;
        // De vez en cuando se para a rugirte otra vez, si te ve
        if (this.again < 0 && body.onGround && gap > 170 && this.sees(p)) { this.be('roar'); return; }
        if (R.rush > 0) { this.walk.how = 'run'; this.walk.stiff = false; this.walk.beat = Math.max(this.walk.beat, 0.5); this.walk.goal = GHOUL_PACE[1]; }
        this.walk.rhythm(dt, GHOUL_PACE[0], GHOUL_PACE[1], ['run', 'limp', 'crawl']);
        if (nav.left(at) < 6) {                                // más cerca no puede: se mueve por ahí, sin quitarte ojo
          if (gap < 96 && body.onGround) this.stalk(dt, gap, side, p); else body.facing = side;
          return;
        }
        this.walk.go(dt, at, h, nav);
        return;
      }
      case 'lurk':                                             // agazapado, de cara a por donde vas a venir, sin un ruido
        body.keys.add('KeyS');
        if (inside && Math.abs(p.x - body.x) < 200 && Math.abs(p.y - body.y) < 60 && this.sees(p)) this.watch = side;
        body.facing = this.watch;
        if (!inside && D.ready) D.hold(rnd(0.9, 1.6), 0.3);
        if (this.t > GHOUL_WAIT) { body.facing = this.face; this.be('sleep'); }
        return;
      case 'maul': return;                                     // (fight)
      case 'home': {                                           // corriendo, y sin parar: solo una vez, vuelve la cabeza y sigue
        const goal = nav.at(this.home.x - h.X, this.home.y - h.Y);
        if (!at || !goal) { this.walk.back(h, nav, this.t); return; }
        nav.aim(goal);
        if (nav.left(at) < 9) { this.watch = this.way(at, nav); this.be('lurk'); return; }
        if (this.t > 0.9 && this.t < 1 && !D.on && this.sees(p)) D.hold(0.9, 0.2);
        this.walk.rhythm(dt, 1.2, GHOUL_PACE[1], ['run', 'crawl']);
        this.walk.go(dt, at, h, nav);
      }
    }
  }

  /** Tú en el suelo y él en sí: recula llorando (grief.ts). Cuando te levantas se le vuelve a ir la cabeza. true = está en ello */
  private weep(dt: number, p: Prey, gap: number, to: number, h: House, nav: Nav): boolean {
    const { body, grief: G } = this;
    if (!G.on) {
      if (!p.knocked || this.wept || gap > 100 || Math.abs(p.y - body.y) > 50 || !body.onGround || this.walk.leap || this.walk.crash > 0) return false;
      this.wept = true; G.start(); this.from = gap < 40 ? this.rider.dir : to; this.char.dread.drop(); this.nerve.drop(); this.walk.pace = 0;
    }
    if (this.upT > 1.7 || G.t > 9) { G.stop(); this.char.dread.woke = true; this.rest = rnd(0.5, 1); this.postT = 0; return false; }
    // A pasitos, a trompicones: hipando anda, y con cada lamento se para y le ceden las piernas
    // (siempre hacia el mismo lado: si está sobre tus piernas, por donde tienes los pies)
    const side = gap > 40 ? this.from = to : this.from, x = body.x - h.X, y = body.y - h.Y, off = (p.x - body.x) * side < 40, wall = this.wall(body.x, body.y - 22, side > 0 ? Math.PI : 0, 16) || this.street(h, nav, x - side * 22, y - 20);
    this.backing = true; body.facing = side;
    this.walk.pace += ((wall || gap > 170 ? 0 : off ? 0.75 : G.broke * mix(0.72, 0.14, G.wail)) - this.walk.pace) * (1 - Math.exp(-dt / 0.12));

    body.pace = this.walk.pace * this.walk.surge(0.3);
    if (this.walk.pace > 0.08) body.keys.add(side > 0 ? 'KeyA' : 'KeyD');
    if (G.sag && !wall) body.lean.hit(-side * rnd(8, 20), 0.8);
    return true;
  }

  /** Lo que hace por miedo (nerve.ts): huir, recular o cubrirse. true = está en ello */
  private scared(dt: number, p: Prey, gap: number, side: number, at: Spot, h: House, nav: Nav): boolean {
    const { body, char, nerve: N } = this, x = body.x - h.X, y = body.y - h.Y;
    this.trapped = [16, 30].some((d) => this.street(h, nav, x - side * d, y - 14) && this.street(h, nav, x - side * d, y - 26)) || this.wall(body.x, body.y - 22, side > 0 ? Math.PI : 0, 30);
    N.room = !this.trapped ? 2 : (this.street(h, nav, x - side * 24, y - 26) || this.wall(body.x, body.y - 36, side > 0 ? Math.PI : 0, 20)) ? 0 : 1;
    if (p.knocked) { N.drop(); return false; }                  // (en cuanto caes, se le pasa)
    if (this.ambush.goal || this.dashT > 0) { N.drop(); return false; }           // (ya sabe a dónde va: ni se cubre ni duda)
    if ((this.fed || (N.press > 0.6 || this.shaken) && !N.mad) && gap < 76 && this.slip(side, at, nav, h)) return false;
    if (N.broken && gap < 110 && Math.abs(p.y - body.y) < 60 && !this.walk.leap) {
      N.flee(); this.hole = this.refuge(p, at, h, nav); this.walk.how = 'run'; this.walk.beat = rnd(0.9, 1.6); this.walk.goal = GHOUL_PACE[1]; this.walk.pace = Math.max(this.walk.pace, 1.4); this.backing = false;
      if (!this.hole) { N.fleeT = 0; N.bite = true; }           // acorralado
      else body.thrust(-side, 60, 120);
    }
    if (N.fleeT > 0 && this.hole) {
      N.fleeT -= dt; this.backing = false;
      // No avanza y te tiene encima: se acabó correr
      this.jam = gap < 60 && Math.abs(body.vx) < 32 && body.onGround ? this.jam + dt : 0;
      if (this.jam > 0.35) { this.jam = 0; N.drop(); N.bite = true; this.rest = 0; body.facing = side; return false; }
      nav.aim(this.hole);
      if (nav.left(at) > 8) { this.walk.rhythm(dt, 1.1, GHOUL_PACE[1], ['run', 'limp', 'crawl']); this.walk.go(dt, at, h, nav); return true; }
      N.fleeT = 0; N.sore *= 0.4; this.rest = rnd(0.15, 0.5); this.postT = 0; if (p.y - body.y > 40) this.ambush.settle();      // ha llegado: coge aire y se vuelve
      body.facing = side;
      return true;
    }
    if (gap > 80 || Math.abs(p.y - body.y) > 40 || !body.onGround || this.walk.leap) return false;
    if (N.dartT > 0 && !this.trapped) {
      if (!N.off) { N.off = true; body.thrust(-side, 80, 120); body.lean.hit(side * 14, 1); }      // el tirón: las piernas salen antes que el cuerpo
      this.backing = true; this.walk.pace += (2 - this.walk.pace) * (1 - Math.exp(-dt / 0.06));
      body.pace = this.walk.pace;
      body.keys.add(side > 0 ? 'KeyA' : 'KeyD');
      this.rest = Math.min(this.rest, N.dartT + 0.25);           // (y desde ahí, si vas detrás, te espera)
      return true;
    }
    if (N.hopT > 0 && N.room) {
      // Un pasito atrás: saca el pie de detrás, echa el peso sobre él y el cuerpo se quita de donde estaba. Y a veces, vuelve
      if (!N.off) { N.off = true; char.stepOut(body.view(), -side, 19, 0.2); body.thrust(-side, 95, 105); body.lean.hit(-side * 16, 0.8); this.walk.pace = 0; }
      this.backing = true; body.facing = side;
      this.rest = N.spring ? Math.min(this.rest, N.hopT) : Math.max(this.rest, 0.35);
      this.post = clamp(gap, 40, 72); this.postT = 0.6;
      return true;
    }
    if (N.guarding) { this.backing = true; body.facing = side; this.stalk(dt, gap, side, p); return true; }
    return false;
  }

  /** A dónde huir: lo más lejos de ti a donde llegue antes que tú */
  private refuge(p: Prey, at: Spot, h: House, nav: Nav): Spot | null {
    const you = nav.at(p.x - h.X, p.y - h.Y) ?? this.last;
    if (!you) return null;
    nav.aim(you);
    const far = nav.spots.map((s) => nav.left(s));
    nav.aim(at);
    let best: Spot | null = null, v = 70;
    nav.spots.forEach((s, i) => { const mine = nav.left(s), q = Math.min(far[i], 260) - mine * 0.25 + (you.y - s.y > 50 ? 70 : 0);      // (mejor hacia arriba)
      if (mine < 320 && (mine < far[i] * 0.85 || Math.abs(s.x - at.x) > 70 && (s.x - at.x) * (you.x - at.x) <= 0 && mine < far[i]) && nav.within(s) && q > v) { v = q; best = s; } });
    return best;
  }

  /** Te mide: despacio, con el peso bajo, a dos pasos de ti. Entra y sale cuando quiere, no a cada momento */
  private stalk(dt: number, gap: number, side: number, p: Prey) {
    const { body } = this, d = gap - this.post, lurks = this.prowl.far, far = p.knocked ? [46, 70] : lurks ? this.prowl.posts : this.tired > 0.6 ? [70, 88] : [50, 72];
    this.backing = true;
    this.stuckT = Math.abs(d) > 5 && Math.abs(body.vx) < 5 ? this.stuckT + dt : 0;
    if ((this.postT -= dt) <= 0 || this.stuckT > 0.5 || lurks && this.post < 96) { this.post = this.stuckT > 0.5 ? clamp(gap, lurks ? 96 : 24, lurks ? 150 : 90) : rnd(far[0], far[1]); this.postT = rnd(0.6, 1.3); this.stuckT = 0; }
    // A veces se le pasa todo: se yergue y viene hacia ti despacio, con los brazos colgando.
    const D = this.char.dread, N = this.nerve;
    if (!p.knocked && D.ready && gap > 46 && this.rest > 0.3 && this.tired < 0.75 && N.press < 0.2 && N.sore < 1 && !N.guarding) D.hold(rnd(0.8, 1.3), 0.3);
    if (D.on && !p.knocked && !lurks) { this.post = 40; this.postT = 0; this.rest = Math.max(this.rest, 0.45 - D.held); }

    // (se para antes de llegar y no corrige por un par de píxeles)
    const want = smooth01((Math.abs(d) - 4) / 14) * (D.on ? 0.42 : lurks ? (d > 0 ? 0.6 : 0.9) : d > 0 ? 0.75 : 0.6);
    this.walk.pace += (want - this.walk.pace) * (1 - Math.exp(-dt / 0.16));
    body.pace = this.walk.pace * this.walk.surge(D.on ? 0 : 0.25);
    if (this.walk.pace > 0.08 && Math.abs(d) > 4) body.keys.add(d * side > 0 ? 'KeyD' : 'KeyA');
  }

  /** Harto de estar pegado a ti */
  private get fed() { return this.brawl > GHOUL_HIGH.brawl; }

  /** ¿Tiene detrás tantos px de suelo seguido? */
  private clearRun(at: Spot, side: number, nav: Nav, far: number) { for (const s of nav.level(at, far)) if ((at.x - s.x) * side >= far - 8) return true; return false; }

  /** Se te escapa: un tirón hacia atrás o, acorralado, por encima de ti. Ya lejos, se sube o da media vuelta y va a por ti (above). false = no tiene por dónde */
  private slip(side: number, at: Spot, nav: Nav, h: House): boolean {
    const { body, walk: W } = this, you = this.last;
    if (this.slipT > 0 || !you || !body.onGround || W.leap || W.crash > 0) return false;
    const back = this.clearRun(at, side, nav, this.fed ? 44 : 72);
    let over = false;
    if (!back || Math.random() < 0.3) for (const s of nav.level(at, 190)) if ((s.x - you.x) * side > 34 && s.y - s.top > 74 && (over = W.vault(s.x, s.y, h.X, side))) break;
    if (!back && !over) return false;
    this.slipT = rnd(GHOUL_HIGH.slip[0], GHOUL_HIGH.slip[1]); this.stun = this.brawl = 0; this.shaken = false; this.nerve.drop(); this.prowl.drop(); this.char.dread.drop(); this.backing = false;
    W.how = 'run'; W.stiff = false; W.beat = 3; W.goal = GHOUL_PACE[1]; W.pace = Math.max(W.pace, 1.6); this.dashT = over ? 1.6 : 1.1;
    if (over) body.facing = side; else { body.thrust(-side, 95, 150); body.lean.hit(side * 14, 1); }
    return true;
  }

  /** La altura (ambush.ts): se sube, te acecha desde arriba y se te tira encima. true = está en ello */
  private above(dt: number, p: Prey, gap: number, side: number, at: Spot, h: House, nav: Nav): boolean {
    const { body, ambush: A, walk: W } = this, you = this.last!;
    if (p.knocked) { A.drop(); this.dashT = 0; return false; }
    const ready = body.onGround && !W.leap && W.crash <= 0;
    // Primero se despega de ti
    if (this.dashT > 0 && W.leap) { W.go(dt, at, h, nav); return true; }
    if (this.dashT > 0 && ready) {
      this.dashT -= dt;
      if (gap < 104 && Math.abs(p.y - body.y) < 40 && this.clearRun(at, side, nav, 32)) {
        this.backing = false; W.pace += (GHOUL_PACE[1] - W.pace) * (1 - Math.exp(-dt / 0.08)); body.pace = W.pace; body.keys.add(side > 0 ? 'KeyA' : 'KeyD'); body.keys.add('ShiftLeft');
        return true;
      }
      this.dashT = 0;
      if (!A.climb(nav, at, you, h.X, h.Y, true)) { body.facing = side; this.rest = 0; return false; }
    }
    if (ready) {
      A.over(p.y - body.y > 45 && gap < 240 && !nav.cellar(you));
      // Debajo del borde: se asoma y se te tira
      const s = A.perch(nav, at, p.x - h.X, p.y - h.Y, h.X, h.Y);
      if (s && this.rest < 0.6) {
        const d = s.x + h.X - body.x;
        this.backing = false;
        if (Math.abs(d) < 5 || A.fits(body.x, body.y, p.x, p.y)) {      // (ya en el sitio, se tira: no se queda buscando el píxel)
          A.spent(); this.begin('leap', side); this.moves.high = p.y - body.y; return true; }
        W.pace += (1.3 - W.pace) * (1 - Math.exp(-dt / 0.12)); body.pace = W.pace * W.surge(0.15);
        body.keys.add(d > 0 ? 'KeyD' : 'KeyA');
        return true;
      }
      // Estás en el sótano: te espera junto al agujero, mirándolo
      nav.aim(nav.inner(you));
      if (A.guards(dt, nav, at, you)) { body.facing = side; if (this.char.dread.ready) this.char.dread.hold(rnd(0.7, 1.2), 0.36); return true; }
      // Y a ratos, desde el mismo suelo, te deja y se va para arriba
      if (!A.goal && gap > 34 && gap < 190 && Math.abs(p.y - body.y) < 34 && (gap > 95 || this.clearRun(at, side, nav, 64)) && A.climb(nav, at, you, h.X, h.Y)) {
        this.prowl.drop(); W.how = 'run'; W.stiff = false; W.beat = 3; W.goal = GHOUL_PACE[1]; this.char.dread.drop();
      }
    }
    if (!A.goal) {
      if (p.y - body.y < 40 || !body.onGround || W.leap) return false;
      if (A.holdT <= 0) { W.how = 'run'; W.stiff = false; W.beat = Math.max(W.beat, 0.5); W.goal = GHOUL_PACE[1]; return false; }      // (si baja, baja a por ti)
      if (gap > 60 || !this.shadow(dt, p, at, h, nav)) {
        // Va por su piso hasta lo más cerca de ti que llegue
        let to = at;
        for (const s of nav.level(at, 200)) if (Math.abs(s.x + h.X - p.x) < Math.abs(to.x + h.X - p.x)) to = s;
        const d = to.x + h.X - body.x;
        this.backing = false;
        W.pace += ((Math.abs(d) > 6 ? 1.5 : 0) - W.pace) * (1 - Math.exp(-dt / 0.12)); body.pace = W.pace * W.surge(0.2);
        if (Math.abs(d) > 6) { body.keys.add(d > 0 ? 'KeyD' : 'KeyA'); A.coming(dt); } else body.facing = side;
      }
      return true;
    }
    this.backing = false;
    // Sigues pegado a él: aquí no trepa; te lo quita de encima y ya subirá
    if (ready && gap < 48 && Math.abs(p.y - body.y) < 40) { A.drop(); this.nerve.bite = Math.random() < 0.6; this.rest = Math.min(this.rest, 0.15); return false; }
    nav.aim(A.goal);
    if (nav.left(at) < 10 && body.onGround) { A.settle(); return true; }
    if (nav.left(at) === Infinity) { A.drop(); return false; }
    W.rhythm(dt, 1.1, GHOUL_PACE[1], ['run', 'crawl']); W.go(dt, at, h, nav);
    return true;
  }

  /** Estás en otro piso: te sigue por el suyo, despacio y sin quitarte ojo, siempre más o menos debajo de ti (o encima). false = por ahí no se puede */
  private shadow(dt: number, p: Prey, at: Spot, h: House, nav: Nav): boolean {
    const { body } = this, to = nav.at(p.x + this.prowl.off - h.X, body.y - h.Y);
    if (!to || !nav.flat(at, to)) return false;
    const d = to.x + h.X - body.x, D = this.char.dread;
    this.backing = true;
    this.walk.pace += (smooth01((Math.abs(d) - 4) / 18) * (D.on ? 0 : 1) - this.walk.pace) * (1 - Math.exp(-dt / 0.16));
    body.pace = this.walk.pace * this.walk.surge(0.25);
    if (this.walk.pace > 0.08 && Math.abs(d) > 4) body.keys.add(d > 0 ? 'KeyD' : 'KeyA');
    return true;
  }

  /** ¿Es la calle ese punto de su casa? (aire de fuera; la roca de alrededor no) */
  private street(h: House, nav: Nav, x: number, y: number) { return nav.street(x, y) && this.world.getTile(h.X + x, h.Y + y) === Tile.Air; }

  /** Por mucho que quiera, un paso a la calle no lo da */
  private guard(h: House, nav: Nav) {
    const { body } = this, x = body.x - h.X, y = body.y - h.Y;
    if (body.knocked || this.mood === 'maul') return;
    // (si ya está fuera, la calle es todo lo que lo aleje de la entrada)
    const out = this.street(h, nav, x, y - 12) ? Math.sign(x - (nav.nearest(x, y)?.x ?? x)) : 0;
    for (const [key, d, other] of [['KeyD', 1, 'KeyA'], ['KeyA', -1, 'KeyD']] as const) {
      const v = body.vx * d, far = 12 + Math.max(0, v) * 0.22;
      if (!body.keys.has(key) && v < 8 || out === -d) continue;
      if (out !== d && ![0.35, 0.7, 1].some((k) => this.street(h, nav, x + d * far * k, y - 14) && this.street(h, nav, x + d * far * k, y - 26))) continue;
      body.keys.delete(key);
      if (body.onGround) { body.keys.delete('Space'); this.walk.leap = null; }
      if (this.moves.ramming) this.moves.halt();
      if (v > 8) { body.pace = 1; body.keys.add(other); body.vx *= 0.86; }
    }
  }

  /** El siguiente ataque: a cada distancia, los suyos, y sin repetirse */
  private pick(gap: number, p: Prey, lands: boolean): Move | null {
    const W: Partial<Record<Move, number>> = p.knocked ? (lands && this.lie > 5 ? { leap: 1 } : {}) : gap < 46 ? { rake: 3, back: 1 } : gap < 80 ? { rake: 3, leap: lands && gap > 52 ? 1.4 : 0 } : { ram: lands ? 2.4 : 0, leap: lands ? 1.6 : 0 };
    if (this.moves.lid < 15) W.leap = 0;                       // (sin techo para saltar)
    const all = (Object.entries(W) as [Move, number][]).map(([m, w]) => [m, m === this.last2 ? w * 0.25 : w] as const);
    let r = Math.random() * all.reduce((a, [, w]) => a + w, 0);
    return all.find(([, w]) => w > 0 && (r -= w) <= 0)?.[0] ?? null;
  }

  /** ¿Cae dentro de la casa si se lanza? */
  private lands(gap: number, dir: number, p: Prey, h: House, nav: Nav) { return ![20, gap + 14, gap + 30].some((x) => this.street(h, nav, this.body.x + dir * x - h.X, p.y - h.Y - 16)); }
  /** ¿Puede rematar de un salto? */
  private leaps(gap: number, dir: number, p: Prey, h: House, nav: Nav) {
    this.moves.lid = this.walk.headroom(dir, gap) - 3;
    return !p.knocked && gap > 26 && gap < 110 && this.moves.lid >= 15 && Math.abs(p.y - this.body.y) < 34 && this.lands(gap, dir, p, h, nav);
  }

  private begin(m: Move, dir: number) { this.char.dread.drop(); this.moves.start(m, dir); this.last2 = m; this.tired = Math.min(1, this.tired + GHOUL_MOVES[m].air); }

  private fight(dt: number, p: Prey, player: Player, victim: Character, inside: boolean, h: House, nav: Nav) {
    const { body, moves: M, nerve: N } = this, gap = Math.abs(p.x - body.x), dir = Math.sign(p.x - body.x) || body.facing;
    if (M.kind) {
      body.keys.clear();
      // (asomado arriba: si te has quitado de debajo, no se tira)
      if (M.high && M.phase === 'wind' && !this.ambush.fits(body.x, body.y, p.x, p.y)) { M.stop(); this.rest = 0.3; this.ambush.again(); return; }
      const end = M.update(dt, player, victim);
      if (end === 'on') { M.stop(); this.mount(player, victim); }
      else if (end === 'next') { N.keep(2.2); this.begin('back', dir); }
      else if (end === 'done') {
        if (M.kind === 'leap') { this.walk.flat = true; this.walk.crash = rnd(0.7, 0.95); body.vx *= 0.5; }      // se ha estampado, y ahí lo tienes
        const more = M.kind !== 'leap' && N.vent(M.hit) && this.leaps(gap, dir, p, h, nav);
        M.stop();
        if (more) { this.begin('leap', dir); return; }
        // Ha soltado lo suyo y le estabas dando: no se queda a ver qué pasa
        const at = this.fed || N.sore > 0.8 && gap < 80 && Math.random() < 0.85 ? nav.at(body.x - h.X, body.y - h.Y) : null;
        if (at && inside && this.slip(dir, at, nav, h)) return;
        this.rest = mix(GHOUL_REST[0], GHOUL_REST[1], this.tired) + rnd(0, 0.45); this.postT = 0;
      }
      return;
    }
    if (this.mood !== 'chase' || !inside || this.walk.leap || this.walk.crash > 0 || !body.onGround || Math.abs(p.y - body.y) > 34 || gap > 135) return;
    if (player.scrambling || player.knocked && this.lie <= 5) { this.rest = Math.max(this.rest, 0.4); return; }      // (te deja ponerte de pie)
    if (this.grief.on) { this.rest = Math.max(this.rest, 0.4); return; }
    if (N.fleeT > 0 || this.dashT > 0) return;                   // (decidido a irse, se va)
    // Harto de cobrar: con lo que tenga más a mano, y ya no lo paras a puñetazos
    if (N.mad && this.stun <= 0 && gap < 80) { N.keep(2.8); this.begin(gap < 44 && Math.random() < 0.65 ? 'back' : 'rake', dir); return; }
    if (this.ambush.goal) return;                                // (se está yendo para arriba)
    N.watch(dt, gap < 60 && victim.punching, gap < 50 && p.vx * dir < -45, this.tired);
    // Acaba de parar uno, o no tiene salida: la devuelve según está
    if (N.bite && gap < 48) { N.drop(); this.begin('back', dir); return; }
    if (N.dartT > 0 || N.hopT > 0 || N.guarding || this.prowl.far) return;
    // Si te le metes encima no espera tanto; si te echas atrás, tampoco
    if (gap < 34 || p.vx * dir > 40) this.rest -= dt * 0.8;
    if (player.stamina.spent) this.rest -= dt * 1.5;             // (sin aire eres presa fácil, y lo sabe)
    if (this.rest > 0 || !this.sees(p)) return;
    // Demasiado cerca para echar el cuerpo: a veces se quita primero, y ataca desde ahí
    if (gap < 42 && N.room && !p.knocked && !player.stamina.spent && this.last2 !== null && Math.random() < 0.45) { N.hop(); this.last2 = null; return; }
    M.lid = this.walk.headroom(dir, gap) - 3;
    const at = nav.at(body.x - h.X, body.y - h.Y);
    if (gap > 30 && at && this.last && !nav.flat(at, this.last)) return;                       // (no se tira a por ti por encima de un agujero)
    const lands = this.lands(gap, dir, p, h, nav), m = this.pick(gap, p, lands);
    if (m) this.begin(m, dir); else this.rest = 0.3;
  }

  /** Te ha caído encima: los dos cuerpos se reparten lo que llevan. Si no te aguantas de pie, os vais al suelo con esa velocidad; si estabas bien plantado, rebota */
  private mount(player: Player, victim: Character) {
    const { body, char } = this, D = Math.sign(body.vx) || body.facing, v = Math.max(0, (body.vx - player.vx) * D), low = Math.max(player.crouch, player.want.down ? 0.5 : 0) * (player.onGround ? 1 : 0);
    if (!player.knocked) {
      const push = v * 0.6 + (this.moves.high ? 0.4 * Math.max(0, body.vy) : 0);      // (desde arriba, el peso entero)
      victim.flinch(false, D, 0.7);
      if (push * (1 - 0.62 * low) < 62) { player.stagger(D * push, 0.7, 0.3); body.vx = -D * v * 0.35; body.fall(-D, 0.5); this.rest = 1.5; return; }
      player.vx += D * push; player.topple(D);
    }
    const f = char.chestAt, q = char.anchor;
    this.rider.start(q, f, D * v * 0.62, Math.min(body.vy, 160), D);
    this.lie = 0; this.be('maul');
  }

  /** Encima de ti: su peso contra tu cuerpo (rider.ts). Aquí solo se decide qué te hace */
  private ride(dt: number, player: Player, victim: Character) {
    const { rider: R, body, char } = this;
    if (R.done) { this.leave(player); return; }
    if (R.on && (R.lost || !player.knocked)) { this.dismount(player); return; }
    if (R.doing !== 'leave') char.dread.hold(0.25, 0.22);         // (te pega callado, sin un temblor)
    if (R.doing === 'raise') victim.hoist(dt);                  // (la mano del cuello te despega la cabeza del suelo)
    victim.weight = R; victim.guard = char.chestAt; victim.foe = { head: char.headAt, blow: R.doing === 'raise' || R.doing === 'slam' }; player.bear(); this.lie = 0;
    if (victim.lieDir !== R.dir && R.lean * R.dir < 0) R.dir = victim.lieDir;
    R.shaken = victim.struggle;
    R.drive(dt, victim.belly, victim.chestAt);
    body.carry(R.hip.x, this.rig.floor(R.hip.x, R.hip.y - 10) ?? body.y);
    if (R.high && Math.hypot(victim.headAt.x - char.chestAt.x, victim.headAt.y - char.chestAt.y) > 34) R.high = false;      // (no llega a la cara: al pecho)
    const H = char.handAt(R.hand), { high } = R, q = high ? victim.headAt : victim.chestAt, there = Math.hypot(H.x - q.x, H.y - q.y) < 14, blow = R.act(there);
    if (!blow) return;
    const V = char.handV[R.hand], k = clamp(Math.hypot(V.x, V.y) / 260, 0.5, 1.2), soft = player.want.down ? 0.45 : 1;
    victim.strike(high, R.dir * (high ? 0 : 40) * k * soft, (high ? 360 : 240) * k * soft); victim.onThud?.(q.x, player.view().y, RAGDOLL_THUD + 170 * k * soft, 7);
  }

  /** Se ha cansado de ti: se levanta por su pie y se queda mirándote (stalk) */
  private leave(player: Player) {
    const { rider: R, body } = this;
    R.on = false; player.freed();
    body.facing = R.dir; body.vx = body.vy = 0; body.crouch = 1; body.height = PLAYER_CROUCH_FULL;
    this.rest = rnd(1.8, 2.6); this.lie = 0; this.be('chase');
    this.post = 58; this.postT = 1.5; this.walk.pace = 0;
  }

  /** Se ha caído de encima: sigue con la velocidad que llevaba, y a ti ya no te pesa nadie */
  private dismount(player: Player) {
    const { rider: R, body } = this, v = R.velocity, side = R.lost || Math.sign(v.x) || 1;
    R.on = false; player.freed();
    this.rest = rnd(1.2, 2); this.lie = 0; this.be('chase');
    body.vx = v.x; body.vy = Math.max(0, v.y); body.fall(side, rnd(0.35, 0.6));
  }

  /** Los dos cuerpos ocupan sitio: si se dan, se empujan los dos según lo que lleven; y si uno está tirado, el otro le pasa por encima a trompicones */
  private touch(player: Player, victim: Character) {
    const { body, char } = this, dx = player.x - body.x, side = Math.sign(dx) || body.facing;
    if (this.mood === 'maul' || this.moves.air || this.walk.climb.on) return;
    if (player.knocked || body.knocked) {
      if (player.knocked && body.knocked && victim.ragdolling && char.standFace === null) slide(char, victim);
      if (player.knocked === body.knocked) return;
      if (body.knocked && char.standFace !== null && player.onGround) nudge(char, player, victim);
      const [up, down, lying] = player.knocked ? [body, player, victim] : [player, body, char];
      if (Math.abs(up.vx) < 12 || !down.knocked || !lying.trample(up.x, up.y, up.vx)) return;
      up.vx *= 0.96;
      if (this.bumpT <= 0) { up.lean.hit(up.vx * 0.5, 1); this.bumpT = 0.5; }
      return;
    }
    // (embistiendo no se apartan: chocan, y con todo lo que traiga; saltándolo, un roce no cuenta)
    if (this.moves.ramming) { const D = this.moves.dir; if ((player.x - body.x) * D > 0 && touch(char, victim, D, player.onGround ? 0 : 7)) { this.moves.crash(player, victim); this.bumpT = 0.4; } return; }
    const hit = collide(body, char, player, victim, this.walk.leap?.air ? 0.2 : 0.6, !!this.moves.kind);      // (subiendo de un salto a donde estás, el que se aparta eres tú)
    if (!hit) return;
    if (this.unaware) this.stir();
    const { closing } = hit, hard = crashOf(closing);
    if (hard <= 0 || this.bumpT > 0) return;
    // Se nota en los dos, y a él lo tambalea más
    this.bumpT = 0.4;
    player.lean.hit(side * Math.min(75, closing * 0.45), 0.8); body.lean.hit(-side * Math.min(120, closing * 0.7), 0.9);
    victim.flinch(false, side, 0.35 + 0.5 * hard); char.flinch(false, -side, 0.2 + 0.2 * hard); char.smack(false, -side, 0, 0.3 + 0.4 * hard);
  }

  private preyFar = false;                      // estás en el suelo o lejos: a la guardia es a lo que llegas
  /** Con sus pies, tambaleándose hacia atrás: hacia dónde, lo que le queda (s) y a qué velocidad */
  private back2 = { d: 0, t: 0, v: 0 };
  private totter(dt: number) {
    const B = this.back2, { body } = this;
    if ((B.t -= dt) <= 0 || !body.onGround || body.knocked || this.mood === 'maul') { B.t = 0; return; }
    body.vx += (B.d * B.v * (0.35 + 0.65 * smooth01(B.t / 0.3)) - body.vx) * (1 - Math.exp(-dt / 0.045));
  }

  /** power = lo que lleva el golpe (1 = un directo). Le cambia la velocidad y el equilibrio, y lo demás viene solo: si el peso lo tenía atrás, se cae */
  hitAt(x: number, y: number, dx: number, dy: number, power = 1) {
    const { char, body, moves: M } = this;
    char.dread.drop(); this.grief.stop(); this.prowl.drop();
    if (body.knocked) {                                          // en el suelo o levantándose (downed.ts)
      let i = char.partAt(x, y);
      if (i < 0) { if (!this.aim.bodyAt(x, y)) return false; i = 1; }
      this.life -= i === 2 ? 2 : 1; this.nerve.sore += 0.6 * power;
      this.cut(x, y, dx, dy, power);
      char.smack(i === 2, dx, dy, 0.7 * Math.min(1.6, power));
      if (this.dead) for (const [k, f] of [[i, 1], [1, 0.5], [0, 0.4], [2, 0.35]]) char.kick(k, dx * 260 * f * power, (dy * 120 - 90) * f * power); else if (this.life <= 0) this.die(Math.sign(dx) || 1); else this.downed.hit(i, dx, dy, this.preyX, power);
      return true;
    }
    const riding = this.mood === 'maul', skin = !riding && this.aim.bodyAt(x, y);
    let zone = this.aim.zoneAt(x, y, this.preyFar);
    if (skin && (!zone || zone === 'arm')) { zone = this.aim.closest(x, y); }      // (en su piel da siempre)
    if (!zone) return false;
    const toFace = (most: number, off: number) => { const hx = char.headAt.x - x, hy = char.headAt.y - y, on = hx * dx + hy * dy; return on > -4 && on < most && Math.abs(hx * dy - hy * dx) < off; };
    // De camino a la cara el puño roza antes el pecho o un brazo: sigue hasta donde iba
    if (riding ? zone !== 'face' && toFace(13, 13) : zone === 'arm' && !this.preyFar && Object.values(this.aim.parts).some((q) => { const hx = q.x - x, hy = q.y - y, on = hx * dx + hy * dy; return on > 0 && on < 24 && Math.abs(hx * dy - hy * dx) < 10; })) return false;
    if (!riding && (zone === 'chest' || zone === 'belly') && toFace(26, 10)) zone = 'face';
    const head = zone === 'face', side = Math.sign(dx) || -body.facing, run = clamp(1 + ((this.preyVx - body.vx) * side - PUNCH_PUSH) / 220, 0.85, 1.5), P = power * run;      // (con carrera, o si venía hacia ti, más; el impulso del propio puñetazo no cuenta)
    // Con los brazos delante, lo de arriba lo para. Por abajo no, y uno de los gordos se los abre
    const N = this.nerve;
    const mad = !riding && (N.anger(P) || N.mad);
    if (N.closed && !mad && !riding && !M.kind && side === -body.facing && (head || zone === 'chest') && power < 1.7) {
      const q = GHOUL_NERVE.block;
      this.life -= q * power; N.block(P);
      this.cut(x, y, dx, dy, power * 0.4);
      char.hurt('arm', dx, dy, 0.4 + 0.25 * P, this.aim.arm);
      body.lean.hit(side * 18 * P, 0.7); body.vx += side * 34 * P;
      return true;
    }
    this.life -= (head ? 2 : 1) * power;
    this.cut(x, y, dx, dy, power * (head ? 1.25 : 1));
    char.hurt(zone, dx, dy, (0.62 + 0.38 * Math.min(P, 2.4)) * (riding ? 1.5 : mad && M.kind ? 0.6 : 1), this.aim.arm);
    if (this.life <= 0) { this.die(side); return true; }
    if (riding) { this.rider.hit(-this.rider.dir * (68 + 38 * Math.abs(dx)) * Math.min(P, 1.4), dy * 110 * P, head, (head ? 0.33 : 0.2) * P); return true; }
    if (this.unaware) this.stir(); else if (this.mood === 'roar') this.be('chase');
    if (this.walk.climb.on && this.walk.climb.up > 0.5) return true;      // (ya tiene medio cuerpo arriba)
    if (this.walk.climb.on) { this.walk.climb.stop(); body.fall(side, rnd(0.3, 0.6)); return true; }      // (colgado no se aguanta: al suelo)
    this.walk.crash = Math.min(this.walk.crash, 0.1); this.walk.leap = null;
    // Cargando, el peso lo tiene en la pierna de atrás; vendido, por delante de los pies: en los dos casos se aguanta peor
    const loose = M.kind && M.phase === 'wind' ? 1.35 : M.kind && M.phase === 'after' ? 1.2 : 1, height = head ? 1 : zone === 'chest' ? 0.7 : zone === 'belly' ? 0.25 : zone === 'leg' ? -0.7 : 0.5;
    body.lean.hit(side * 58 * P ** 2 * loose * (1 + 0.4 * this.tired) * (mad ? 0.35 : 1), height);      // (uno flojo lo mece; uno con todo el cuerpo detrás, más de lo que se corrige con un paso)
    if (M.air && mad && power < 1.7) { body.vx *= 0.88; return true; }
    if (M.air) { body.vx *= 0.35; body.vx += side * 60 * Math.min(P, 1.8); if (P > 0.9) body.fall(side, rnd(0.3, 0.5)); return true; }
    if (M.committed && mad) { body.vx = body.vx * 0.92 + side * 8 * P; return true; }
    if (M.committed) { body.vx = body.vx * (1 - 0.25 * Math.min(2, P)) + side * 30 * P; if (P < 1.7) return true; }      // ya lanzado, lo frenas; pararlo cuesta uno de los gordos
    if (mad && M.kind && M.phase === 'wind') { M.through = true; body.vx += side * 12 * P; N.sore += 0.5 * P; return true; }
    // Los flojos no le quitan de la cabeza lo que ya iba a hacer: lo retrasan
    if (M.kind && M.phase === 'wind' && power < 1.7) { M.t = Math.max(0, M.t - 0.07); body.vx += side * 24 * P; N.press += 0.2; N.sore += P; if (N.press > 0.6 && N.room && !M.air && Math.random() < 0.4) { M.stop(); N.hop(); } return true; }      // (y si le llueven, lo deja y se quita)
    M.stop(); if (mad) N.sore += P; else N.take(P);
    body.vx = body.vx * 0.5 + side * 28 * P;
    this.back2 = { d: side, t: 0.12 + 0.08 * P, v: 30 + 20 * P }; body.reel(0.1 + 0.08 * P);
    // (si le está lloviendo, el miedo lo espabila antes)
    this.stun = (0.16 + 0.15 * Math.min(P, 2.5)) * (1 - 0.55 * clamp(N.press - 0.4, 0, 1)) * (this.ambush.goal || this.dashT > 0 ? 0.4 : 1); this.rest = clamp(this.rest, 0.15, 0.4); this.postT = 0;
    if (zone === 'leg') { this.walk.how = 'limp'; this.walk.beat = 1.6; this.walk.goal = GHOUL_PACE[0]; }
    return true;
  }

  /** Una herida nueva: dónde, hacia dónde salta y cuánto (power 0 = solo una gota que cae) */
  onBleed: ((x: number, y: number, dx: number, dy: number, power: number) => void) | null = null;
  private drip = 0;                             // s hasta la próxima gota
  private wet = 0;                              // lo abierta que está la herida (0..1): recién hecha gotea seguido
  private sore = 0;                             // ...y en qué parte: 2 la cabeza, 1 el pecho
  private cut(x: number, y: number, dx: number, dy: number, power: number) {
    const q = bleed(this.rig.rots, x, y, dx, dy, power), H = this.char.headAt, C = this.char.chestAt;
    this.onBleed?.(q.x, q.y, dx, dy, power);
    this.wet = Math.min(1, this.wet + 0.35 * power); this.drip = Math.min(this.drip, 0.1);
    this.sore = Math.hypot(H.x - q.x, H.y - q.y) < Math.hypot(C.x - q.x, C.y - q.y) ? 2 : 1;
  }
  /** Las heridas gotean: mucho al principio, y luego una de vez en cuando mientras esté malherido. Muerto se vacía y para */
  private leak(dt: number) {
    const hurt = this.dead ? (this.gone < GHOUL_CORPSE[0] + 2 ? 1 : 0) : clamp(1 - this.life / GHOUL_LIFE, 0, 1);
    this.wet *= Math.exp(-dt / 3.5);
    const rate = hurt <= 0 ? 0 : 7 * this.wet + 1.1 * hurt;
    if (rate < 0.05 || (this.drip -= dt) > 0) return;
    this.drip = rnd(0.6, 1.4) / rate;
    const q = this.sore === 2 ? this.char.headAt : this.char.chestAt;
    this.onBleed?.(q.x + rnd(-4, 4), q.y + (this.dead ? 0 : 6), 0, 0, 0);
  }

  private die(side: number) {
    const { body, char, rider: R } = this;
    // Encima de ti: se te va de las manos con la velocidad que llevaba
    if (this.mood === 'maul') { const v = R.velocity; body.vx = v.x; body.vy = v.y; R.on = false; this.mood = 'chase'; }
    this.dead = true; this.life = 0; this.walk.leap = null; this.walk.climb.stop(); this.moves.stop(); this.grief.stop(); char.dread.drop();
    char.seat = null; char.kneel = char.fours = char.hanging = char.leaping = char.curl = char.beat = 0; char.scrap.cover = false; char.through = false; this.rig.grip = 0;
    this.stun = 0; this.spasms = [0.75, 1.5].map((at) => ({ at: at + rnd(0, 0.35), i: [10, 13, 4, 7][Math.random() * 4 | 0], x: rnd(-1, 1) })); this.gone = 0; char.lifeless = true;
    if (body.knocked) char.fallBack(); else body.fall(side, 0);
    this.onDeath?.();
  }

  /** Muerto, s que lleva */
  private gone = 0;
  /** Lo que queda de él (1..0): un rato entero, y luego se consume */
  get left() { return this.dead ? clamp(1 - (this.gone - GHOUL_CORPSE[0]) / GHOUL_CORPSE[1], 0, 1) : 1; }
  private fellV = 0;                            // lo deprisa que caías, por si le caes encima

  /** Se va deshaciendo: de cada sitio del que cae algo, sale humo */
  onAsh: ((x: number, y: number) => void) | null = null;
  /** Se ha consumido un poco más (calm = el cuerpo está quieto) */
  onWaste: ((calm: boolean) => void) | null = null;
  private ashT = 0;
  private consume(dt: number) {
    if (this.left >= 1 || (this.ashT -= dt) > 0) return;
    this.ashT = 0.09;
    this.rig.waste(1 - this.left, (x, y) => this.onAsh?.(x, y));
    this.onWaste?.(this.char.bodyCalm || !this.char.ragdolling);
  }

  private sat = 0;                              // s que lleva venciéndose
  /** Un muerto no se queda sentado: el tronco se le vence hacia donde ya se inclina (si algo lo sujeta, ahí se queda) */
  private slump(dt: number) {
    const { char } = this, dx = char.headAt.x - char.bodyX, up = char.bodyY - char.headAt.y;
    if (!char.ragdolling || this.gone < 0.5) return;
    if (up < 9 || up < Math.abs(dx) * 0.6) { this.sat = Math.max(0, this.sat - dt); return; }
    if ((this.sat += dt) > 2.5) return;
    const f = (Math.sign(dx) || 1) * 900 * dt;
    char.kick(2, f, 0); char.kick(1, f * 0.7, 0);
  }

  /** Un par de espasmos: una rodilla o un codo se encoge despacio y se suelta. Pocos y con peso: muchos tirones sueltos parecían un fallo */
  private shudder(dt: number) {
    for (const { at, i, x } of this.spasms) {
      const k = (this.gone - at) / 0.28;
      if (k > 0 && k < 1) this.char.kick(i, x * 700 * Math.sin(k * Math.PI) * dt, -1500 * Math.sin(k * Math.PI) * dt);
    }
  }

  /** Muerto: el cuerpo se queda donde caiga, con unas últimas sacudidas. Sigue siendo un cuerpo: lo apartas al pasar, tropiezas con él, le caes encima, le pegas */
  private rot(dt: number, player: Player, victim: Character | null) {
    const { body, char } = this;
    this.gone += dt; this.bumpT -= dt;
    this.consume(dt);
    const some = this.left > 0.3;                            // (con lo que queda después no se tropieza)
    if (player.knocked) { if (some && victim?.ragdolling && char.ragdolling) slide(char, victim); }
    else if (some && Math.abs(player.vx) > 12 && char.trample(player.x, player.y, player.vx)) {
      player.vx *= 0.95;
      if (this.bumpT <= 0) { player.lean.hit(player.vx * 0.35, 1); this.bumpT = 0.5; }
    }
    if (player.onGround && this.fellV > 110) char.stomp(player.x, player.y, this.fellV);
    this.fellV = player.onGround || player.knocked ? 0 : player.vy;
    body.knockT = 1e6; body.keys.clear();
    this.shudder(dt);
    this.slump(dt);
    body.update(dt, false);
    this.rig.open += (0.55 - this.rig.open) * Math.min(1, dt * 5);
    char.lookAt = null;
    char.update(dt, body.view());
    if (char.ragdolling) body.followBody(char.bodyX, char.bodyY, char.bodyCalm);
  }
}
