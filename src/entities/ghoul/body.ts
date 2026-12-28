import { Spring } from '../../core/spring';
import { clamp, mix, smooth01, wrap } from '../../util/math';
import { Character } from '../character';
import { FOOT_H, HIP_DY, HIP_SIDE, LEG_REACH, L_LO_LEG, L_UP_ARM, L_UP_LEG, ik, ikTurn, legTo, seg, type Frame } from '../character/skeleton';
import type { Trunk } from '../character/arms';
import type { BodyState } from '../character/bodyState';
import type { World } from '../../world/world';
import { G_LO_ARM, G_UP_ARM, type GhoulRig } from './rig';
import { clear, type Lump } from './bodies';
import { Blow } from '../character/blow';
import { Glide } from '../character/glide';
import { Heft } from './heft';
import { Muscles, type Muscle } from './muscle';
import { Dread } from './dread';
import { Pain } from './pain';
import { Rise } from './rise';
import type { Standing } from '../character/getup';
import type { Ground } from '../character/ground';
import type { Ragdoll } from '../character/ragdoll';

/** Lo que hace con el cuerpo por encima de andar y mantenerse en pie. Todo hacia donde mira: x = delante, y = abajo */
export interface Act {
  /** Lo que se dobla hacia delante (rad), y lo que se le va la cadera (px) */
  hunch: number; hip: number;
  /** La cabeza: lo que cae hacia delante (rad) y lo abierta que está la boca (0..1) */
  head: number; jaw: number;
  /** Lo que se le hunden las rodillas y lo que saca el cuello hacia delante (px) */
  sink?: number; neck?: number;
  /** Temblor (rad) */
  shake: number;
  /** A dónde van las manos desde su hombro (px), cuánto mandan (0..1) y cómo está la muñeca. 0 = brazo lejano */
  arms: { x: number; y: number; w: number; wrist: number }[];
  /** Las manos pueden pasar por encima del hombro (un puño que cae desde arriba) */
  over?: boolean;
  /** Lo rápido que cambia (s): poco = a tirones */
  pace: number;
}

export type Zone = 'face' | 'chest' | 'belly' | 'arm' | 'leg';
/** Cómo se queda mientras le duele cada sitio, encima de lo que esté haciendo; hold = lo que tarda en soltárselo (s) */
const SORE: Record<Zone, { hold: number; hunch: number; hip: number; sink: number; head: number; jaw: number }> = {
  face: { hold: 0.75, hunch: 0.16, hip: -4, sink: 1, head: 0.3, jaw: 0.35 },
  chest: { hold: 0.65, hunch: -0.12, hip: 2, sink: 1, head: 0.3, jaw: 0.4 },
  belly: { hold: 0.9, hunch: 0.5, hip: -7, sink: 5, head: 0.15, jaw: 0.7 },
  arm: { hold: 0.7, hunch: 0.22, hip: -2, sink: 1, head: 0.2, jaw: 0.3 },
  leg: { hold: 0.9, hunch: 0.26, hip: 3, sink: 6, head: -0.15, jaw: 0.35 },
};

/** Las posturas están pensadas para brazos largos: con los suyos, las manos se quedan más cerca y los codos doblados */
const REACH = 0.72;
/** Lo más corta que se queda una pierna de pie, de la cadera al tobillo (px) */
const FOLDED = 21;
/** Y agachado del todo (px) */
const TIGHT = 11.5;
/** Andando, lo más tumbada que va una espinilla (rad) */
const SHIN = 1;

/** Un muelle por cada cosa: pasa de una postura a otra sin saltos, y el peso del cuerpo (flesh.ts) hace el resto */
export class GhoulBody extends Character {
  want: Act = { hunch: 0, hip: 0, head: 0, jaw: 0, shake: 0, pace: 0.1, arms: [{ x: 0, y: 25, w: 0, wrist: 0 }, { x: 0, y: 25, w: 0, wrist: 0 }] };
  // Cada parte, con su peso (heft.ts). La orden sale de la cadera y va llegando al pecho, a la cabeza, a los brazos y a las manos: nunca arrancan ni paran a la vez.
  // En orden: espalda, cadera, cabeza, boca, brazo lejano (x, y, cuánto manda, muñeca), brazo cercano, rodillas, cuello
  private s = ([[0.5, 0.74, 4.6], [0.2, 0.82, 75], [0.95, 0.68, 4.5], [0.6, 0.9, 6], [1.05, 0.66, 370], [1.05, 0.66, 370], [0.4, 0.99, 12], [1.5, 0.6, 9], [0.75, 0.66, 370], [0.75, 0.66, 370], [0.4, 0.99, 12], [1.2, 0.6, 9], [0.25, 0.74, 75], [0.8, 0.8, 45]]).map(([lag, firm, top]) => new Heft(lag, firm, top));
  private rate = 0.1;                        // lo rápido que cambia ahora: pasa de un ritmo a otro sin escalón
  /** Cargando las piernas antes de arrancar (0..1): baja y se echa hacia allí */
  gather = 0;
  private stepped = [false, false];
  private stride = new Spring();
  /** Por dónde van sus pies de verdad (-1..1): 1 = la pierna cercana delante, -1 = la lejana; 0 = una pasa junto a la otra */
  get swing() { return this.stride.value; }
  // Parado, el peso descansa en una pierna, y de vez en cuando pasa a la otra
  private poise = new Heft(0.5, 0.78); private restOn = 1; private restT = 1;
  readonly pain = new Pain();
  readonly dread = new Dread();
  private hands: number[][] = [[0, 25, 0, 0], [0, 25, 0, 0]];
  protected override turnTime = 0.2;
  private wasTop = 0;
  /** Saltando: las piernas cuelgan detrás (0..1); al caer buscan el suelo (gait.ts) */
  leaping = 0;
  /** Dejándose caer de un piso a otro: las rodillas recogidas, una más que otra, y no una pierna estirada atrás */
  dropping = false;
  /** Colgado de un borde (0 o 1): cuánto lo han izado ya (0..1), el tirón de ahora y lo que se balancean las piernas (px) */
  hanging = 0; hauled = 0; tug = 0; dangle = 0;
  private hung = new Spring();
  /** La pierna que tira en el aire; la otra va a rastras */
  lead = 1;
  /** De manos y rodillas en el suelo (0 o 1); llega con su muelle */
  fours = 0;
  private four = new Spring(); private low = new Spring();
  /** De rodillas encima de alguien (0 o 1) */
  kneel = 0;
  private knees = new Spring();
  private trail = new Spring();
  // Los golpes que le dan: van encima de todo lo demás, secos, y tardan en irse
  private neck = new Blow(15, 0.9); private back = new Blow(10, 0.7); private hitX = new Blow(14, 2.5); private hitY = new Blow(14, 1.5); private hipX = new Blow(9, 9);      // (la cabeza sale la primera; la espalda y la cadera, más pesadas, van detrás)
  /** La fuerza que le queda en cada parte */
  readonly muscles = new Muscles();
  private wave: { t: number; go: () => void }[] = [];             // lo que falta por llegarle a las demás partes
  private after(t: number, go: () => void) { this.wave.push({ t, go }); }
  private yelp = 0;                          // s que se queda con la boca abierta
  /** Encima de alguien: dónde tiene la cadera y lo inclinado que está, según su peso (rider.ts). null = va con sus pies */
  seat: { x: number; y: number; lean: number } | null = null;
  private seated = new Spring(); private sat = { x: 0, y: 0, lean: 0 };
  /** ...sin la vibración de dos cuerpos apretándose */
  private rest = [new Spring(), new Spring(), new Spring()];

  /** Un puñetazo que viene hacia (dx, dy), en la cabeza o en el cuerpo: se le va hacia allí. k = lo fuerte */
  smack(head: boolean, dx: number, dy: number, k: number) {
    const f = this.wasTop || 1, away = clamp(-dx * f + Math.max(0, -dy) * 0.8, -1, 1) || 1;       // 1 = le echa la cara hacia atrás
    this.neck.hit(-away * (head ? 0.62 : -0.25) * k); this.back.hit(-away * (head ? 0.26 : 0.12) * k);
    if (head) { this.hitX.hit(dx * 2.6 * k); this.hitY.hit(dy * 1.5 * k); } else this.back.hit(0.3 * k);      // (en la tripa, se dobla)
    this.hipX.hit(dx * 5 * k);
    this.yelp = Math.max(this.yelp, 0.22 + 0.25 * k);
  }
  /** Dónde le acaban de dar, lo que le queda de sujetárselo (s) y lo roto que lo llevan los golpes seguidos (0..1.5) */
  hurtZone: Zone | null = null; hurtT = 0; hurtK = 0;
  /** Lo ocupadas que tiene las manos en otra cosa (0..1): entonces no se tapa */
  busy = 0;
  private sore = Object.fromEntries((Object.keys(SORE) as Zone[]).map((z) => [z, new Spring()])) as Record<Zone, Spring>;
  private buckle = new Blow(9, 9); private armX = [new Blow(9, 13), new Blow(9, 13)]; private armY = [new Blow(9, 9), new Blow(9, 9)];
  private hands0 = new Spring();

  /** Le han dado en esa zona, hacia (dx, dy): el cuerpo se va por ahí (deprisa) y luego se la sujeta un rato (despacio). hand = el brazo que se ha puesto en medio */
  hurt(zone: Zone, dx: number, dy: number, k: number, hand = 1) {
    const f = this.wasTop || 1, S = SORE[zone];
    this.hurtK = Math.min(1.5, (this.hurtT > 0 ? this.hurtK * 0.6 : 0) + 0.75 * k);
    // El reflejo (taparse, encogerse) tarda un poco; el golpe, no
    this.hurtT = 0;
    this.after(0.07, () => { this.hurtZone = zone; this.hurtT = S.hold * (0.75 + 0.45 * this.hurtK); this.hurtArm = hand; });
    const j = k * (0.85 + 0.25 * this.hurtK), away = dx * f < 0 ? 1 : -1, mine: Muscle = hand ? 'arm1' : 'arm0';
    const soft = (o: Partial<Record<Muscle, number>>) => this.muscles.drop(Object.fromEntries(Object.entries(o).map(([m, v]) => [m, v * Math.min(1.3, k)])));
    if (zone === 'face') {
      soft({ head: 0.8, torso: 0.35, arm0: 0.3, arm1: 0.3 });
      this.smack(true, dx, dy, j * 1.15);
      // La cabeza tira del pecho, los brazos se quedan atrás y las rodillas ceden
      this.after(0.05, () => { this.back.hit(-0.14 * away * j); for (const i of [0, 1]) { this.armX[i].hit((i ? 7 : 4) * j); this.armY[i].hit(-4 * j); } });
      this.after(0.1, () => this.buckle.hit(3.5 * j));
      return;
    }
    const from = dx * f < 0 ? 1 : -1;                          // 1 = le viene de cara
    if (zone === 'belly') {
      // Se hunde por ahí: la cadera sale hacia atrás, y se dobla con la cabeza y las manos detrás
      soft({ torso: 0.75, legs: 0.35, arm0: 0.3, arm1: 0.3 });
      this.hipX.hit(dx * 10 * j);
      this.after(0.03, () => this.back.hit(0.55 * j));
      this.after(0.06, () => { this.neck.hit(0.34 * j); this.hitY.hit(1.5 * j); for (const i of [0, 1]) { this.armX[i].hit((i ? 8 : 5) * j); this.armY[i].hit(4 * j); } });
      this.after(0.09, () => this.buckle.hit(3 * j));
    }
    else if (zone === 'chest') {
      soft({ torso: 0.75, head: 0.35, arm0: 0.35, arm1: 0.35 });
      this.back.hit(-0.46 * from * j); this.hitX.hit(dx * 3 * j);
      this.after(0.04, () => { this.neck.hit(0.55 * from * j); for (const i of [0, 1]) this.armX[i].hit((i ? 9 : 6) * from * j); });
      this.after(0.07, () => this.hipX.hit(dx * 5 * j));
    }
    else if (zone === 'leg') { soft({ legs: 0.8, torso: 0.3 }); this.buckle.hit(9 * j); this.hipX.hit(dx * 6 * j); this.back.hit(0.28 * j); this.neck.hit(-0.25 * j); }
    else { soft({ [mine]: 0.85, torso: 0.3 }); this.armY[hand].hit(5 * j); this.armX[hand].hit(-from * 15 * j); this.back.hit(-0.2 * from * j); this.neck.hit(-0.2 * j); this.hipX.hit(dx * 4 * j); }
    this.yelp = Math.max(this.yelp, 0.25 + 0.25 * j);
  }
  private hurtArm = 1;
  /** Lo que suma a la postura lo que le duele */
  private lame(key: 'hunch' | 'hip' | 'sink' | 'head' | 'jaw') { let v = 0; for (const z in SORE) v += SORE[z as Zone][key] * this.sore[z as Zone].value; return v; }

  /** Lo hecho polvo que está (0..1): encorvado, con la cabeza colgando y jadeando. Y por dónde va la respiración */
  beat = 0;
  private worn = new Spring(); private pantT = 0; private pant = { chest: 0, head: 0 };
  /** Saca un pie hacia ese lado: lo que venga después cae sobre él */
  stepOut(p: BodyState, dir: number, far: number, dur: number) { this.gait.reachOut(p, dir, far, dur); }
  /** Las piernas llegan a sus pies sin estirarse ni plegarse del todo: lo que hay que subir o bajar la cadera (px) */
  private fold = new Spring();

  /** Los bultos de quien tiene delante: su espalda no se los mete dentro */
  near: Lump[] = [];
  private room = new Spring(1);              // cuánto puede doblarse aquí
  private t = Math.random() * 100;

  constructor(private parts: GhoulRig, world: World) { super(parts, world);
    this.gait.sway = { x: 0, y: 0 }; this.steady.heavy = true;
    parts.floor = (x, y) => { for (let k = -8; k < 34; k++) if (this.ground.solid(x, y + k) && !this.ground.solid(x, y + k - 1)) return Math.floor(y + k); return null; };
    parts.contact.solid = (x, y) => this.ground.solid(x, y);
  }

  /** Hacia qué lado te tiene: se levanta de cara a ti */
  toward = 0;
  declare private rise: Rise;      // (lo pone riser, que se llama antes de que existan los demás campos)
  protected override riser(ground: Ground, rag: Ragdoll, standing: Standing) { return this.rise = new Rise(ground, rag, standing, () => this.toward); }
  /** Levantándose, ya con los pies debajo y la guardia puesta */
  get braced() { return this.rise.braced; }

  protected override get striker() { return this.want.over ? 1 : super.striker; }

  override update(dt: number, p: BodyState) {
    if (this.ragdolling || p.knock) { this.seat = null; this.seated.set(0); this.four.set(0); this.low.set(0); this.knees.set(0); this.bowed.reset(); this.aside.reset(); }
    this.parts.dt = Math.min(dt, 1 / 30); this.parts.dry = this.want.pace < 0.03;
    this.parts.lying = this.ragdolling || !!p.knock;
    this.parts.rising = this.standFace !== null;
    if (this.parts.rising) this.lookAt = null;                  // (levantándose mira al suelo: la cabeza no se da la vuelta hasta que está de pie)
    super.update(dt, p);
    this.track(Math.min(dt, 1 / 30));
  }

  private hipWas = 0; private ahead = 0;
  /** Por fuerte que le den, el tronco pesa: lo que se inclina (rad) y lo que se aparta de sus pies (px) */
  private bowed = new Glide(0.035, 3.4, 0.06); private aside = new Glide(0.03, 100, 0.06);
  protected override get asDrawn() { return true; }
  protected override trunk(f: Frame, x: number, y: number, lie: number, rise: number): Trunk {
    this.hipWas = y;
    const w = this.want, vals = [w.hunch, w.hip, w.head, w.jaw, ...w.arms.flatMap((a) => [a.x, a.y, a.w, a.wrist]), (w.sink ?? 0) + 5 * this.gather, w.neck ?? 0];
    vals[0] += 0.14 * this.gather; vals[1] -= 3 * this.gather;
    // Al darse la vuelta, las manos, la espalda y la cadera siguen donde estaban y pasan al otro lado: no aparecen allí de golpe
    if (this.wasTop && this.wasTop !== f.top) { for (const i of [0, 1, 4, 8, 13]) this.s[i].mirror(); this.poise.mirror(); }
    this.wasTop = f.top;
    // (la mano puede ir seca; el tronco pesa más y nunca salta)
    // Una parte sin fuerza no llega a la postura: va tarde, y se le nota más el golpe
    const M = this.muscles;
    M.update(f.dt);
    const [LT, LH, L0, L1, LL] = (['torso', 'head', 'arm0', 'arm1', 'legs'] as const).map((m) => M.slack(m));
    for (const q of this.wave) if ((q.t -= f.dt) <= 0) q.go();
    this.wave = this.wave.filter((q) => q.t > 0);
    this.rate = w.pace < 0.03 ? w.pace : this.rate + (w.pace - this.rate) * (1 - Math.exp(-f.dt / (w.pace < this.rate ? 0.04 : 0.14)));
    const back = this.s[0].vel, dry = w.pace < 0.03;
    vals.forEach((v, i) => { const L = i < 2 ? LT : i < 4 || i === 13 ? LH : i < 8 ? L0 : i < 12 ? L1 : LL; this.s[i].step(f.dt, v, (i < 4 || i > 11 ? Math.max(this.rate, 0.032) : this.rate) * (1 + 1.5 * L) + 0.16 * L * L, dry ? 0.9 : undefined); });
    // La cabeza pesa: cuando la espalda arranca o frena, ella se queda atrás y luego la alcanza
    this.s[2].drag((this.s[0].vel - back) * 0.45, 3);
    this.tread(f);
    this.t += f.dt; this.yelp -= f.dt;
    this.neck.step(f.dt, LH); this.hitX.step(f.dt, LH); this.hitY.step(f.dt, LH); this.back.step(f.dt, LT); this.hipX.step(f.dt, LT);
    const { pain, s } = this;
    this.dread.update(f.dt);
    if (this.dread.woke) { this.dread.woke = false; pain.nerves.zap(0.16); }
    pain.hush = this.dread.hush;
    pain.update(f.dt);
    this.hurtT -= f.dt;
    for (const z in SORE) { const on = this.hurtT > 0 && z === this.hurtZone; this.sore[z as Zone].step(f.dt, on ? Math.min(1.25, 0.55 + 0.5 * this.hurtK) : 0, on ? 0.075 : 0.2); }
    this.hands0.step(f.dt, this.busy, 0.05);
    this.buckle.step(f.dt, LL); this.armX.forEach((j, i) => { const L = i ? L1 : L0; j.step(f.dt, L); this.armY[i].step(f.dt, L); });
    this.hands = [0, 1].map((i) => pain.hand(i, [0, 1, 2, 3].map((k) => s[4 + i * 4 + k].value), clamp(this.hands0.value, 0, 1)));
    y += pain.sink + s[12].value + this.lame('sink') + this.buckle.value;
    const still = 1 - clamp(this.four.value + this.knees.value, 0, 1);
    this.worn.step(f.dt, this.beat, 0.25);
    const worn = clamp(this.worn.value, 0, 1) * still;
    this.pantT += f.dt * mix(0.8, 1.25, worn);
    this.pant.chest = worn * Math.sin(this.pantT * 6.283); this.pant.head = worn * Math.sin((this.pantT - 0.14) * 6.283);
    y += 1.5 * worn - 0.9 * this.pant.chest;
    this.four.step(f.dt, this.fours, this.fours ? 0.05 : 0.09);
    const four = this.parts.plant = clamp(this.four.value, 0, 1), under = this.parts.floor(x, y + 8);
    // (lo que se agacha hasta el suelo, con su muelle: en un borde el suelo aparece y desaparece)
    this.low.step(f.dt, four > 0.02 && under !== null ? Math.max(0, under - 17 - y) * four : 0, four > 0.02 ? 0.04 : 0.02);
    y += Math.max(0, this.low.value);
    this.knees.step(f.dt, this.kneel, 0.07);
    const knees = this.parts.kneel = clamp(this.knees.value, 0, 1);
    if (this.seat) {
      const { x: sx, y: sy, lean } = this.seat;
      [sx, sy, lean].forEach((v, i) => { const s = this.rest[i]; if (this.seated.value < 0.01) s.set(v); else s.step(f.dt, v, 0.024); });
      this.sat = { x: this.rest[0].value, y: this.rest[1].value, lean: this.rest[2].value };
    }
    this.seated.step(f.dt, this.seat ? 1 : 0, 0.035);
    const seated = clamp(this.seated.value, 0, 1);
    if (knees > 0.02 && under !== null && seated < 0.02) y = mix(y, under - 23 + s[12].value, knees);
    if (seated > 0.01) { x = mix(x, this.sat.x - (s[1].value + pain.hip) * f.face, seated); y = mix(y, this.sat.y, seated); }
    // Andando, el cuerpo pasa por encima de la pierna que lo aguanta (arriba a mitad de paso) y cae sobre la otra. Parado, descansa en una
    const vault = this.gait.walking && !this.gait.running ? this.gait.lift : 0;
    y += still * (0.7 * Math.abs(this.poise.value) - 1.7 * vault * clamp(f.speed / 40, 0, 1));
    x += (s[1].value + pain.hip + this.lame('hip') + 2.3 * this.poise.value * still) * f.face + this.hipX.value;
    if (seated > 0.01) this.aside.reset(); else x = f.p.x + this.aside.step(f.dt, x - f.p.x);
    const hipY = y, W0 = this.gait.sway!;
    if (f.p.onGround && still > 0.98 && !this.seat) y += this.legroom(f, x + this.ahead, y); else this.fold.set(0);
    W0.y = clamp(hipY - this.hipWas + this.held.y, -10, 12);
    const b = super.trunk(f, x, y, lie, rise), bend = (s[0].value - 0.045 * this.poise.value + 0.17 * worn - 0.07 * this.pant.chest + pain.hunch + this.lame('hunch') + this.tremor(0) + this.back.value) * f.top;
    this.ahead = b.x - x;
    W0.x = clamp(b.x - f.p.x + this.flesh.off[9].x + this.held.x, -20, 20);      // (la cadera de verdad: con lo que se inclina y lo que se la lleve un golpe)
    // Contra una pared o un techo se dobla lo que quepa: la cabeza no los atraviesa
    const fits = (k: number) => { const a = mix(b.th * Math.min(1, k * 2), this.sat.lean, seated) + bend * k, R = 26; return clear(this.near, b.x, y, a, this.want.pace < 0.03 ? 0.7 : 0.85) && !this.ground.solid(b.x + Math.sin(a) * R + f.top * 8, y - Math.cos(a) * R) && !this.ground.solid(b.x + Math.sin(a) * R, y - Math.cos(a) * R - 7); };
    let k = 1;
    while (k > 0 && !fits(k)) k -= 0.1;
    this.room.step(f.dt, k > 0.05 ? k : this.near.length ? 0 : 1, 0.03);
    const r = clamp(this.room.value, 0, 1), most = mix(-0.8, -0.6, knees), up = clamp(mix(b.th * Math.min(1, r * 2) + bend * r, bend * r, knees) * f.top, most, 1.1) * f.top,      // (por fuerte que le den y mal que esté, la espalda no se parte ni se pliega)
      own = mix(up, f.top * (1.3 + pain.nerves.at.back), four * r), th = mix(this.bowed.step(f.dt, own), this.sat.lean + bend, seated), c = Math.cos(th), n = Math.sin(th);
    return { ...b, th, at: (dx, dy) => ({ x: b.x + dx * c - dy * n, y: b.y + dx * n + dy * c }) };
  }

  /** Lo que los pies le hacen al resto: cada pisada le hunde las rodillas y le sacude la espalda y la cabeza, por ese orden */
  private tread(f: Frame) {
    const { dt } = f, [far, near] = this.gait.legs, on = f.p.onGround && !this.seat;
    this.stride.step(dt, on && f.speed > 6 ? clamp((near.x - far.x) * f.face / 20, -1, 1) : 0, 0.03);
    this.gait.legs.forEach((leg, i) => {
      const up = this.gait.running ? !leg.stance : leg.swinging;
      if (this.stepped[i] && !up && on) { const k = clamp(f.speed / 60, 0.15, 1.5); this.s[12].vel += 62 * k; this.s[0].vel += 0.95 * k; this.after(0.05, () => { this.s[2].vel += 1.5 * k; }); }
      this.stepped[i] = up;
    });
    const calm = on && f.speed < 8 && this.want.pace > 0.055 && this.fours < 0.5 && this.kneel < 0.5 && f.crouch < 0.3;
    if ((this.restT -= dt) <= 0) { this.restOn *= -1; this.restT = 0.9 + 2.2 * Math.random(); }
    this.poise.step(dt, calm ? this.restOn * (1 - 0.6 * this.dread.hush) : 0, calm ? 0.2 : 0.1);
  }

  /** Con la cadera ahí, ¿llegan las piernas? Lo que hay que bajarla para que alcancen el suelo, o subirla para que no se plieguen (en cuesta arriba, un pie queda muy alto) */
  private legroom(f: Frame, x: number, y: number) {
    let low = -Infinity, high = Infinity, tight = Infinity;
    for (const leg of this.gait.legs) {
      const dx = Math.abs(leg.x - x - leg.sign * HIP_SIDE * f.face), ay = leg.groundY - FOOT_H - HIP_DY;
      if (!leg.swinging && dx < LEG_REACH) low = Math.max(low, ay - Math.sqrt(LEG_REACH ** 2 - dx * dx));
      if (dx < TIGHT) tight = Math.min(tight, ay - Math.sqrt(TIGHT ** 2 - dx * dx));
      if (dx < FOLDED) high = Math.min(high, ay - Math.sqrt(FOLDED ** 2 - dx * dx));
    }
    const deep = Math.min(tight, mix(high, y, clamp(f.crouch * 1.5, 0, 1)));      // (agachado se pliegan a propósito, pero la cadera no llega al pie: la rodilla no sabría hacia dónde ir)
    low = Math.min(low, y + 5);                                   // (empujado lejos de sus pies no se hunde: da el paso)
    this.fold.step(f.dt, clamp(y, low, Math.max(low, deep)) - y, 0.025);
    return this.fold.value;
  }

  /** Temblor irregular: varias ondas rápidas que no casan, a ráfagas */
  private tremor(k: number) {
    const t = this.t, burst = 0.55 + 0.45 * Math.sin(t * 2.3 + k) * Math.sin(t * 0.9 + k * 2);
    return (this.want.shake * burst * (1 - this.pain.hush) + this.pain.shake) * (Math.sin(t * 47 + k * 5) + Math.sin(t * 34 + k * 9)) * 0.5;
  }

  protected override torso(f: Frame, body: Trunk) {
    super.torso(f, body);
    const h = this.rig.head, fwd = Math.sign(h.scale.x), a = clamp(clamp(this.s[2].value + this.pain.head + this.lame('head') + 0.3 * clamp(this.worn.value, 0, 1) - 0.1 * this.pant.head, -0.75, 0.75) + this.dread.tilt + this.neck.value, -0.95, 0.9) + this.tremor(1);
    if (fwd !== this.wasFwd) { this.joint[4].set(NaN); this.wasFwd = fwd; }        // (al volverse, la cara cambia de lado con el dibujo)
    h.rotation = this.ease(4, f.dt, h.rotation + (a - this.neck.value) * fwd) + this.neck.value * fwd + this.pain.nerves.at.neck;
    // El cuello gira desde los hombros, no desde la nariz: la cabeza se va un poco hacia donde cae
    h.position.set(h.position.x + a * 5 * fwd + this.s[13].value * f.top + this.hitX.value, h.position.y + Math.abs(a) * 1.5 + Math.abs(this.s[13].value) * 0.4 + this.hitY.value);
    this.parts.open = clamp(Math.max(this.s[3].value + this.pain.jaw + this.lame('jaw') + 0.28 * clamp(this.worn.value, 0, 1) + 0.16 * this.pant.head, this.dread.jaw, this.yelp > 0 ? smooth01(this.yelp / 0.12) : 0), 0, 1.1);
    this.parts.top = f.top;
    this.parts.side = clamp(this.parts.side + f.top * 2 * f.dt / this.turnTime, -1, 1);
  }

  /** Hombros, codos y cuello llegan a su ángulo por el camino corto y sin tirones, se le pida lo que se le pida */
  private joint = [0, 1, 2, 3, 4].map(() => new Spring(NaN));
  private wasFwd = 0;
  private ease(i: number, dt: number, a: number) {
    const s = this.joint[i];
    if (Number.isNaN(s.value)) s.set(a);
    // (de detrás a delante, casi media vuelta: siempre por abajo. Por el camino corto dudaba entre los dos lados y se quedaba clavado)
    const d = wrap(a - s.value), by = i < 4 && Math.abs(d) > 1.9 ? wrap(a) - wrap(s.value) : d;
    s.step(dt, s.value + by, this.want.pace < 0.03 ? 0.014 : 0.03);      // (pegando, los brazos van secos)
    return s.value;
  }

  /** Un punto del mundo, visto desde el hombro de esa mano (las medidas de Act) */
  from(i: number, q: { x: number; y: number }) { const A = this.rig.armUp[i].position; return { x: (q.x - A.x) * (this.wasTop || 1) / REACH, y: (q.y - A.y) / REACH }; }
  /** A qué velocidad va esa mano (px/s): lo que pega de verdad */
  handV = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  private handWas = [{ x: NaN, y: 0 }, { x: NaN, y: 0 }];
  private track(dt: number) {
    this.handWas.forEach((q, i) => {
      const h = this.handAt(i), v = this.handV[i], k = 1 - Math.exp(-dt / 0.02);
      if (!Number.isNaN(q.x) && dt > 0) { v.x += ((h.x - q.x) / dt - v.x) * k; v.y += ((h.y - q.y) / dt - v.y) * k; }
      q.x = h.x; q.y = h.y;
    });
  }
  /** A dónde va cada mano a sujetarse lo que le duele (como en `hands`), y cuánto manda */
  private holds(body: Trunk): [number, number, number][] {
    const f = this.wasTop || 1, head = this.rig.head.position, out: [number, number, number][] = [[0, 0, 0], [0, 0, 0]], knee = this.rig.legs[1].lo.position, free = 1 - clamp(this.hands0.value, 0, 1) * 0.85;
    for (const z in SORE) {
      const w = clamp(this.sore[z as Zone].value * 1.1, 0, 1) * free;
      if (w < 0.01) continue;
      const mine = this.hurtArm, at = (i: number): { x: number; y: number } | null => {
        if (z === 'face') return { x: head.x + f * (i ? 6 : 8), y: head.y + (i ? 2 : -2) };
        if (z === 'belly') return body.at(f * (i ? 8 : 10), i ? -5 : -8);
        if (z === 'chest') return i ? body.at(f * 7, -16) : null;
        if (z === 'leg') return i ? { x: knee.x + f * 2, y: knee.y - 3 } : null;
        return i === mine ? body.at(f * 9, -10) : body.at(f * 12, -13);      // el brazo malo, recogido; el otro se lo agarra
      };
      for (const i of [0, 1]) { const q = at(i), o = out[i]; if (!q) continue; const p = this.from(i, q), k = o[2] + w; o[0] = (o[0] * o[2] + p.x * w) / k; o[1] = (o[1] * o[2] + p.y * w) / k; o[2] = k; }
    }
    for (const o of out) o[2] = Math.min(1, o[2]);
    return out;
  }
  elbowAt(i: number) { return this.parts.armLo[i].position; }
  /** Dónde está dibujada esa mano */
  handAt(i: number) { return this.parts.hands[i].s.position; }

  /** Las manos cuelgan de los hombros: si el hombro da un tirón, ellas se quedan donde estaban y vienen detrás */
  private shoulder = [0, 1].map(() => ({ x: NaN, y: 0, vx: 0, vy: 0 }));
  private haul({ top, dt, p }: Frame) {
    const k = this.want.pace < 0.03 || this.busy > 0.9 ? 0.12 : 0.55;
    this.shoulder.forEach((q, i) => {
      const A = this.rig.armUp[i].position, x = A.x - p.x, y = A.y - p.y;
      if (!Number.isNaN(q.x) && dt > 0) {
        const e = 1 - Math.exp(-dt / 0.03), dx = (clamp((x - q.x) / dt, -260, 260) - q.vx) * e, dy = (clamp((y - q.y) / dt, -260, 260) - q.vy) * e;
        q.vx += dx; q.vy += dy;
        this.s[4 + i * 4].drag(dx * top * k / REACH, 60); this.s[5 + i * 4].drag(dy * k / REACH, 60);
      }
      q.x = x; q.y = y;
    });
  }

  protected override act(f: Frame, body: Trunk) {
    const { top, dt } = f;
    this.haul(f);
    this.trail.step(dt, this.leaping, 0.035);
    const back = clamp(this.trail.value, 0, 1), { side } = this;
    // Saltando, una rodilla recogida delante y la otra pierna se queda atrás
    if (back > 0.01) for (const i of [0, 1]) {
      const l = this.rig.legs[i], hx = l.up.position.x, hy = l.up.position.y, F = l.foot.position;
      const k = ikTurn(hx, hy, mix(F.x, body.x + side * (i === this.lead ? this.dropping ? 9 : 8 : this.dropping ? -5 : -13), back), mix(F.y, body.y + (i === this.lead ? this.dropping ? 15 : 20 : this.dropping ? 21 : 25), back), L_UP_LEG, L_LO_LEG, -side);
      legTo(l.up, l.lo, hx, hy, k);
      F.set(k.ex, k.ey - 1); l.foot.rotation = mix(l.foot.rotation, side * (i === this.lead ? 0.1 : this.dropping ? 0.5 : 1), back);
    }
    // Colgado, las piernas son peso muerto; al tirar se encogen, y al final sube una rodilla al borde
    this.hung.step(dt, this.hanging, 0.05);
    const hung = clamp(this.hung.value, 0, 1);
    if (hung > 0.01) for (const i of [0, 1]) {
      const l = this.rig.legs[i], hx = l.up.position.x, hy = l.up.position.y, F = l.foot.position, knee = i ? smooth01((this.hauled - 0.55) / 0.3) : smooth01((this.hauled - 0.85) / 0.15), T = this.tug * (i ? 1 : 0.6);
      const k = ikTurn(hx, hy, mix(F.x, hx + mix(side * (i ? -2 : -7) * (1 - T) + side * 5 * T + this.dangle, side * 9, knee), hung), mix(F.y, hy + mix(28 - 7 * T, 15, knee), hung), L_UP_LEG, L_LO_LEG, -side);
      legTo(l.up, l.lo, hx, hy, k);
      F.set(k.ex, k.ey - 1); l.foot.rotation = mix(l.foot.rotation, side * mix(0.7, 0.1, knee), hung);
    }
    // Dando un paso, la espinilla no pasa de ir echada hacia atrás: en cuesta arriba, el pie que viene de abajo no se levanta más que eso
    if (!this.gait.running && back < 0.01 && hung < 0.01) this.rig.legs.forEach((l, i) => {
      const a = wrap(l.lo.rotation), G = this.gait.legs[i];
      if (!G.swinging || Math.abs(a) <= SHIN) return;
      l.lo.rotation = Math.sign(a) * (SHIN + 0.2 * (1 - Math.exp(-(Math.abs(a) - SHIN) / 0.2)));
      const K = l.lo.position, F = l.foot.position;
      F.set(K.x - Math.sin(l.lo.rotation) * L_LO_LEG, K.y + Math.cos(l.lo.rotation) * L_LO_LEG - 1);
    });
    const held = this.holds(body);
    for (const i of [0, 1]) {
      const H = this.hands[i], [hx0, hy0, hk] = held[i], x = mix(H[0], hx0, hk) + this.armX[i].value, y0 = mix(H[1], hy0, hk) + this.armY[i].value, w = mix(H[2], 1, hk), wrist = mix(H[3], 1.2, hk), y = mix(y0, Math.max(y0, 14), smooth01(1.25 - Math.abs(x) / 8) * (1 - hk) * (this.want.over ? 0 : 1)),      // (la mano pasa de un lado a otro por abajo, no por el hombro)
        Z = this.pain.nerves.at, up = this.rig.armUp[i], lo = this.rig.armLo[i], A = up.position, a = lo.rotation;
      this.parts.wrist[i] = wrist + 0.6; this.parts.jerk[i] = Z[i ? 'wr1' : 'wr0'];
      if (w < 0.01) continue;
      const b = up.rotation, hx = A.x - Math.sin(b) * G_UP_ARM - Math.sin(a) * G_LO_ARM, hy = A.y + Math.cos(b) * G_UP_ARM + Math.cos(a) * G_LO_ARM;
      let tx = mix(hx, A.x + (x * REACH + this.tremor(3 + i) * 14) * top, w), ty = mix(hy, A.y + y * REACH + this.tremor(5 + i) * 14, w);
      // Contra una pared, la mano se queda de este lado
      for (let n = 0; n < 12 && (this.ground.solid(tx, ty) || this.ground.solid(tx, ty + 6) || this.ground.solid(tx + top * 4, ty + 3)); n++) { tx += (A.x - top * 4 - tx) * 0.12; ty += (A.y + 6 - ty) * 0.12; }
      const k = ik(A.x, A.y, tx, ty, G_UP_ARM, G_LO_ARM, top);
      seg(up, A.x, A.y, k.kx, k.ky); seg(lo, k.kx, k.ky, k.ex, k.ey);
      // (las corrientes van aparte: si no, el muelle se las comería)
      const j = Z[i ? 'sh1' : 'sh0']; up.rotation = this.ease(i, dt, up.rotation) + j;
      lo.rotation = this.ease(i + 2, dt, lo.rotation) + j + Z[i ? 'el1' : 'el0'];
      // (los hombros suben y bajan al jadear)
      const fall = -0.8 * this.pant.chest;
      A.y += fall; this.rig.shoulders[i].position.y += fall;
      lo.position.set(A.x - Math.sin(up.rotation) * L_UP_ARM, A.y + Math.cos(up.rotation) * L_UP_ARM);      // (los huesos, los del personaje: ver rig.ts)
    }
  }
}
