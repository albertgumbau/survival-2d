import { Container, Sprite, type Texture } from 'pixi.js';
import { RotSprite } from '../../render/rotsprite';
import { FAR_LIMB_TINT, GHOUL_ARM } from '../../config';
import { clamp, smooth01, wrap } from '../../util/math';
import { hashSeq } from '../../util/random';
import { CHAR_PARTS, Rig } from '../character/rig';
import { Spring } from '../../core/spring';
import { Steady } from '../character/steady';
import { Pegs } from '../character/pixelGrid';
import { Contact, SOFT, SOLE } from './contact';
import { Hinges } from './hinges';
import { L_LO_ARM, L_LO_LEG, L_UP_ARM, L_UP_LEG, ikTurn, seg } from '../character/skeleton';

export const GHOUL_PARTS = [...CHAR_PARTS, 'hand', 'jaw'] as const;
/** Sus brazos son más cortos que los del personaje: del hombro al codo, y del codo a la muñeca */
export const G_UP_ARM = L_UP_ARM - GHOUL_ARM[0], G_LO_ARM = L_LO_ARM - GHOUL_ARM[1];
/** De la muñeca al suelo, con la mano apoyada (px) */
const HAND_H = 6;
/** La bisagra de la mandíbula: x desde el centro de la cabeza, y desde su borde de abajo (cada cabeza mide lo suyo) */
const HINGE = { x: -1.5, y: -3 };
/** El cuello: del centro del pecho a su arranque, y del centro de la cabeza a su base (los dos por dentro de la carne); lo que se separan libremente, y lo que dan de más (px) */
const NECK = { chest: 5, head: 5, free: 2.6, soft: 1 };
/** Lo que baja la mandíbula con la boca abierta del todo (px): recta, sin girar */
const JAW = 4;
/** Lo más rápido que gira una pierna de pie (rad/s) */
const SPIN = 30;

/** Como el personaje, y además manos y mandíbula: van pegadas al antebrazo y a la cabeza ya dibujados */
export class GhoulRig extends Rig {
  readonly hands: { s: Sprite; rot: RotSprite }[] = [];
  private jaw: { s: Sprite; rot: RotSprite };
  private readonly chin: number; private chinAt = { x: 0, y: 0 };
  private jowl: number;
  /** Lo abierta que está la boca (0..1), lo que cae cada mano (rad) y hacia dónde mira el tronco */
  open = 0;
  readonly wrist = [0, 0];
  /** Tirones de cada mano (rad) */
  readonly jerk = [0, 0];
  top = 1;
  /** Lo mismo, pasando por el medio al darse la vuelta (-1..1) */
  side = 1;
  /** Hacia dónde dobla cada codo estando tirado: solo cambia si está claro, y pasando por la recta */
  private elbow = [0, 0]; private elbowTo = [1, 1];
  /** De manos y rodillas (0..1), y dónde está el suelo bajo un punto (null = no hay cerca) */
  plant = 0;
  /** De rodillas, con las manos libres (0..1) */
  kneel = 0;
  floor: (x: number, y: number) => number | null = () => null;
  /** Tirado o levantándose: las manos van a donde llegarían las del personaje, que es donde está el suelo */
  lying = false;
  /** Levantándose: los codos van siempre hacia atrás, sin dudar */
  rising = false;
  /** Agarrado a un borde: dónde pone cada mano, y cuánto manda (0..1) */
  grip = 0; edge: { x: number; y: number }[] = [];
  private pin: (number | null)[] = [null, null];
  /** Dónde está cada muñeca: a gatas va hacia su apoyo desde ahí, sin saltar de uno a otro */
  private put = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  dt = 1 / 60;
  /** Los brazos y las manos tampoco saltan (character/steady.ts) */
  private still = [0, 1, 2, 3].map(() => new Steady(true, true));
  /** Tirado y levantándose, el cuerpo físico da pequeños latigazos: brazos y piernas llegan a cada postura con peso, como un muelle. Ya de pie se va en un momento (tail, 1..0) */
  private tail = 0;
  private limb = Array.from({ length: 8 }, () => new Spring(NaN));
  private smooth(i: number, a: number) {
    const s = this.limb[i], by = wrap(a - s.value);
    if (Number.isNaN(s.value) || !this.tail) { s.vel = Number.isNaN(s.value) ? 0 : clamp(by / this.dt, -8, 8); s.value = a; return a; }
    s.step(this.dt, s.value + by, this.lying ? (this.rising ? 0.04 : 0.015) : 0.022 * this.tail);
    return s.value;
  }
  private last = [0, 0, 0, 0];
  private hang = [0, 1].map(() => new Spring(NaN));
  /** De rodillas o a gatas, lo último que se dibujó de cada muslo y espinilla: entra y sale de ahí sin latigazos */
  private shin = Array.from({ length: 4 }, () => new Spring(NaN));
  private knee = [0, 1].map(() => ({ up: 0, lo: 0, w: new Spring() }));
  /** Pegando con esa mano, el brazo va seco a propósito */
  dry = false;
  /** Lo que abulta, contra el suelo y las paredes */
  readonly contact: Contact;
  private readonly hinges = new Hinges();
  /** Codos, muñecas y mandíbula, en su píxel */
  private readonly pegs = new Pegs();
  /** Todo menos los brazos */
  readonly trunk: RotSprite[];
  /** Las mismas piezas, con el relieve de su piel (skin.ts) */
  readonly relief = new Container();

  /** skin = el relieve de cada pieza; tone = su color de piel (las piezas giradas se guardan por color); spots = sus ronchas */
  constructor(tex: Record<string, Texture>, tone: number, spots: number, skin: Map<Texture, Texture>) {
    super(tex, `ghoul${tone}_`);
    const mk = (name: string, ax: number, ay: number, behind: Sprite, over: number) => {
      const s = new Sprite(tex[name]), rot = new RotSprite(s, `ghoul${tone}_${name}:${tex[name].uid}`, tex[name], ax, ay);
      this.container.addChildAt(s, this.container.getChildIndex(behind) + over);
      this.rots.push(rot);
      return { s, rot };
    };
    this.chin = tex.head.height / 2 + HINGE.y;
    this.jowl = HINGE.x - Math.round((18 - tex.head.width) / 5);      // (en una cabeza estrecha, algo más atrás)
    this.jaw = mk('jaw', 0.15, 0.25, this.head, 0);             // detrás de la cabeza: cerrada solo asoma la barbilla
    for (const i of [0, 1]) { this.hands[i] = mk('hand', 0.45, 0.1, this.armLo[i], 0); if (!i) this.hands[i].s.tint = FAR_LIMB_TINT; }
    const arms = [...this.armUp, ...this.armLo, ...this.hands.map((h) => h.s)];
    this.contact = new Contact(this.rots);
    this.trunk = this.rots.filter((r) => !arms.includes(r.sprite));
    // Las ronchas: la imagen es la misma para todos; el tinte del relieve dice cuánto se ve de cada reparto (ver skinRelief). No cuesta nada
    [...this.container.children].forEach((s, i) => {
      const r = this.rots.find((o) => o.sprite === s)!, m = this.relief.addChild(r.mirror(':piel', skin.get(r.sprite.texture)!)), k = (n: number) => Math.round((0.53 + 0.47 * Math.max(0, 1.5 * hashSeq(spots, 913, i * 2 + n) - 0.5)) * 255);      // (una de cada tres, ninguna)
      m.tint = 0xff0000 | k(0) << 8 | k(1);
    });
  }

  /** Muerto, se consume: k = lo que ya falta (0..1). Lo de arriba empieza antes; las puntas algo antes, y la cabeza algo después */
  waste(k: number, ash: (x: number, y: number) => void) {
    if (!this.late.length) {
      const ends = [...this.hands.map((h) => h.s), ...this.legs.map((l) => l.foot)], head = [this.head, this.jaw.s], ys = this.rots.map((r) => r.middle.y), low = Math.max(...ys), tall = Math.max(8, low - Math.min(...ys));
      this.late = this.rots.map((r, i) => clamp(0.2 * (1 - (low - ys[i]) / tall) + (ends.includes(r.sprite) ? -0.1 : head.includes(r.sprite) ? 0.08 : 0), 0, 0.45));
    }
    this.rots.forEach((r, i) => { const q = r.erode(clamp((k - this.late[i]) / 0.55, 0, 1)); if (q) ash(q.x, q.y); });
  }
  /** Sus piezas, de atrás adelante */
  get stacked() { const c = this.container; return this.order ??= [...this.rots].sort((a, b) => c.getChildIndex(a.sprite) - c.getChildIndex(b.sprite)); }
  private order: RotSprite[] | null = null;
  private late: number[] = [];                  // cuándo empieza cada pieza

  /** Pone un brazo de hombro a muñeca; hand = giro de la mano. w = cuánto manda sobre lo que ya había */
  private reach(i: number, x: number, y: number, hand: number, w: number) {
    const S = this.armUp[i].position, k = ikTurn(S.x, S.y, x, y, G_UP_ARM, G_LO_ARM, this.side), up = Math.atan2(k.ky - S.y, k.kx - S.x) - Math.PI / 2, lo = Math.atan2(k.ey - k.ky, k.ex - k.kx) - Math.PI / 2;
    this.armUp[i].rotation += wrap(up - this.armUp[i].rotation) * w;
    this.armLo[i].rotation += wrap(lo - this.armLo[i].rotation) * w;
    this.held[i] = { a: hand, w };
  }
  private palm: (number | null)[] = [null, null];
  private held: ({ a: number; w: number } | null)[] = [null, null];

  /** De manos y rodillas: cada palma y cada rodilla, en el suelo que tiene debajo. Se hace al final, ya en píxeles, para que toquen de verdad */
  private ground() {
    const w = Math.max(this.plant, this.kneel), f = this.side;
    if (this.plant > 0.02) for (const i of [0, 1]) {
      const S = this.armUp[i].position, sh = this.shoulders[i].position;
      const from = S.x + f * (i ? 3 : 7), was = this.pin[i], keep = was !== null && Math.abs(was - from) < 8, at = this.pin[i] = keep ? was : from;
      let g: number | null = null;                              // lo más alto que haya bajo los dedos
      for (const k of [3, 6]) { const q = this.floor(at! + f * k, S.y + 10); if (q !== null && (g === null || q < g)) g = q; }
      // El hombro de atrás queda más alto: se descuelga lo que le falte
      const drop = Math.round(clamp((g ?? S.y) - HAND_H - S.y - (G_UP_ARM + G_LO_ARM - 1), 0, 7) * this.plant);
      S.y += drop; sh.y += drop;
      // Va deprisa pero no de golpe, y algo levantada mientras le falte; sin suelo debajo, cuelga
      const P = this.put[i], X = g === null ? S.x + f * 4 : at!, dx = X - P.x, Y = (g === null ? S.y + G_UP_ARM + G_LO_ARM - 3 : g - HAND_H) - Math.min(3, Math.abs(dx) * 0.4), dy = Y - P.y;
      const far = Math.hypot(dx, dy), go = far > 60 ? 1 : Math.max(1 - Math.exp(-this.dt / 0.035), Math.min(1, 30 * this.dt / (far + 0.01)));
      P.x += dx * go; P.y += dy * go;
      this.reach(i, P.x, P.y, -0.75 * f, Math.min(1, this.plant * 2));
      this.palm[i] = P.y;
    }
    for (const [i, l] of this.legs.entries()) {
      const H = l.up.position, g = this.floor(H.x, H.y);
      // (sin suelo cerca, la pierna vuelve a lo suyo; y si lo hay a ratos, no va y viene de golpe)
      const K = this.knee[i], there = g !== null && g - H.y <= L_UP_LEG + 3;
      if (there) this.kneeAt(i, H, l.up, l.lo, f, g);
      K.w.step(this.dt, there ? 1 : 0, 0.035);
      const k = w * clamp(K.w.value, 0, 1);
      if (k < 0.01 && !this.kneel) continue;
      // (lo que el pie se apartaba de la punta de la espinilla: va con ella)
      const F = { x: l.foot.position.x - l.lo.position.x + Math.sin(l.lo.rotation) * L_LO_LEG, y: l.foot.position.y - l.lo.position.y - Math.cos(l.lo.rotation) * L_LO_LEG };
      for (const [n, s, to] of [[i * 2, l.up, K.up], [i * 2 + 1, l.lo, K.lo]] as [number, Sprite, number][]) {
        const q = this.shin[n], a = s.rotation + wrap(to - s.rotation) * k;
        if (Number.isNaN(q.value)) { q.set(this.last[n]); q.vel = 0; }
        q.step(this.dt, q.value + wrap(a - q.value), 0.034);
        s.rotation = q.value;
      }
      l.lo.position.set(H.x + Math.round(-Math.sin(l.up.rotation) * L_UP_LEG), H.y + Math.round(Math.cos(l.up.rotation) * L_UP_LEG));
      l.foot.position.set(l.lo.position.x + Math.round(F.x * (1 - k) - Math.sin(l.lo.rotation) * L_LO_LEG), l.lo.position.y + Math.round(F.y * (1 - k) + Math.cos(l.lo.rotation) * L_LO_LEG));
      l.foot.rotation += wrap(f * 1.35 - l.foot.rotation) * k;
    }
  }

  /** De rodillas: hacia dónde van el muslo y la espinilla de esa pierna para que la rodilla toque el suelo */
  private kneeAt(i: number, H: { x: number; y: number }, up: Sprite, lo: Sprite, f: number, g: number) {
    const K = this.knee[i], dy = Math.min(g - 2 - H.y, L_UP_LEG), kx = H.x + f * Math.sqrt(Math.max(0, L_UP_LEG ** 2 - dy ** 2)) * (i ? 0.6 : 1), ky = H.y + dy;
    const back = this.floor(kx - f * L_LO_LEG, ky) ?? g, ey = Math.min(back - 3, ky + 5);
    const go = (was: number, to: number) => was + wrap(to - was) * (1 - Math.exp(-this.dt / 0.03));
    if (K.w.value < 0.01) { K.up = up.rotation; K.lo = lo.rotation; }
    K.up = go(K.up, Math.atan2(ky - H.y, kx - H.x) - Math.PI / 2);
    K.lo = go(K.lo, Math.atan2(ey - ky, -f * L_LO_LEG) - Math.PI / 2);
  }

  /** Lo que queda por delante de quien tiene debajo: el brazo y la pierna de este lado */
  front(): Sprite[] {
    const l = this.legs[1];
    return [l.up, l.lo, l.foot, this.armUp[1], this.armLo[1], this.hands[1].s, this.shoulders[1]];
  }

  /**
   * De pie, con el pie pegado a la cadera (cuesta empinada), la rodilla cambia de lado sin camino por el que ir. El pie se queda donde está,
   * y muslo y espinilla giran hasta allí a la velocidad de una pierna
   */
  private spun = [NaN, NaN, NaN, NaN];
  private swing(i: number, up: Sprite, lo: Sprite) {
    const most = SPIN * this.dt, go = (n: number, a: number) => { const was = this.spun[n]; return this.spun[n] = Number.isNaN(was) ? a : was + clamp(wrap(a - was), -most, most); };
    const a = go(i * 2, up.rotation), was = lo.rotation, b = go(i * 2 + 1, was);
    up.rotation = a;
    if (Math.abs(wrap(b - was)) < 1e-4) return;
    const L = lo.position, ex = L.x - Math.sin(was) * L_LO_LEG, ey = L.y + Math.cos(was) * L_LO_LEG;
    lo.rotation = b; L.set(ex + Math.sin(b) * L_LO_LEG, ey - Math.cos(b) * L_LO_LEG);
  }

  /** El cuello es una articulación: haga lo que haga la cabeza (un golpe, un gesto, estirarse), su base no se aparta del tronco más que esto */
  override join() {
    this.loose ||= !this.rising && this.kneel > 0.05;
    if (this.lying) this.plant = this.kneel = 0;
    this.tail = this.lying || this.rising ? 1 : Math.max(0, this.tail - this.dt / 0.4);
    this.legs.forEach(({ up, lo, foot }, i) => {
      const a = this.smooth(4 + i * 2, up.rotation), b = this.smooth(5 + i * 2, lo.rotation);
      if (!this.tail) { this.swing(i, up, lo); return; }
      this.spun[i * 2] = up.rotation; this.spun[i * 2 + 1] = lo.rotation;
      const H = up.position, F = foot.position, L = lo.position, fx = F.x - (L.x - Math.sin(lo.rotation) * L_LO_LEG), fy = F.y - (L.y + Math.cos(lo.rotation) * L_LO_LEG);
      foot.rotation += wrap(b - lo.rotation);
      up.rotation = a; lo.rotation = b;
      L.set(H.x - Math.sin(a) * L_UP_LEG, H.y + Math.cos(a) * L_UP_LEG);
      F.set(L.x - Math.sin(b) * L_LO_LEG + fx, L.y + Math.cos(b) * L_LO_LEG + fy);
    });
    const T = this.upperBody, H = this.head, t = T.rotation, h = H.rotation, dx = H.position.x + -Math.sin(h) * NECK.head - T.position.x - Math.sin(t) * NECK.chest, dy = H.position.y + Math.cos(h) * NECK.head - T.position.y + Math.cos(t) * NECK.chest, d = Math.hypot(dx, dy);
    if (d > NECK.free) {
      // (llega al tope poco a poco: un tope seco se nota)
      const k = (NECK.free + NECK.soft * (1 - Math.exp(-(d - NECK.free) / NECK.soft))) / d - 1;
      H.position.set(H.position.x + dx * k, H.position.y + dy * k);
    }
    this.contact.rest(this.dt, this.lying || this.rising || this.plant > 0.05 || this.kneel > 0.05);
    this.contact.trunk(this, { s: this.jaw.s, ...this.chinAt }, this.dt);
  }

  override attach() {
    // (tirado manda el cuerpo caído: las manos miran a su lado ya en el suelo, no a media subida)
    if (this.lying) this.top = this.side = Math.sign(this.lowerBody.scale.x) || 1;
    this.held = [null, null]; this.palm = [null, null];
    if (Math.max(this.plant, this.kneel) > 0.02 && !this.lying) this.ground(); else { this.pin = [null, null]; for (const k of this.knee) k.w.set(0); for (const s of this.shin) s.value = NaN; }
    if (this.grip > 0.01 && !this.lying) for (const i of [0, 1]) this.reach(i, this.edge[i].x, this.edge[i].y - HAND_H + 1, -0.75 * this.side, this.grip);
    // (al soltarse de ahí, join sigue desde lo que se ve)
    this.legs.forEach((l, i) => [l.up, l.lo].forEach((s, n) => { this.last[i * 2 + n] = s.rotation; if (!Number.isNaN(this.shin[i * 2 + n].value)) { this.limb[4 + i * 2 + n].set(s.rotation); this.tail = Math.max(this.tail, 0.8); } }));
    if (!this.lying) this.elbow = [0, 0];
    else for (const i of [0, 1]) {
      // Con los brazos más cortos, el codo se abre lo que haga falta para que la punta de la mano llegue al mismo sitio
      const S = this.armUp[i].position, b = this.armUp[i].rotation, a = this.armLo[i].rotation, ex = S.x - Math.sin(b) * L_UP_ARM - Math.sin(a) * L_LO_ARM, ey = S.y + Math.cos(b) * L_UP_ARM + Math.cos(a) * L_LO_ARM;
      const bow = Math.sin(wrap(a - b));
      if (this.rising) this.elbowTo[i] = this.side;
      else if (Math.abs(bow) > 0.2 || !this.elbow[i]) this.elbowTo[i] = bow > 0 ? -1 : 1;
      this.elbow[i] = this.elbow[i] ? clamp(this.elbow[i] + this.elbowTo[i] * this.dt / 0.07, -1, 1) || 1e-3 : this.elbowTo[i];
      const k = ikTurn(S.x, S.y, ex, ey, G_UP_ARM, G_LO_ARM + HAND_H, this.elbow[i]);
      seg(this.armUp[i], S.x, S.y, k.kx, k.ky);
      const r = this.armLo[i].rotation = Math.atan2(k.ey - k.ky, k.ex - k.kx) - Math.PI / 2;
      this.held[i] = { a: r, w: 1 };
    }
    for (const i of [0, 1]) {
      // El cuerpo se mueve con los huesos del personaje; aquí, ya en su píxel, el codo y la mano se arriman al hombro
      const up = this.armUp[i], arm = this.armLo[i], most = this.dry ? 1.5 : 0.6, b = up.rotation = this.smooth(i, up.rotation + this.still[i].add(up.rotation, this.dt, most)), a = arm.rotation = this.smooth(i + 2, arm.rotation + this.still[i + 2].add(arm.rotation, this.dt, most)), { s } = this.hands[i];
      const A = this.frame(up), ex = A.x - Math.sin(b) * G_UP_ARM, ey = A.y + Math.cos(b) * G_UP_ARM, E = this.pegs;
      arm.position.set(A.ox + E.put(i * 4, ex), A.oy + E.put(i * 4 + 1, ey));
      s.position.set((this.loose ? A.ox + E.put(i * 4 + 2, ex - Math.sin(a) * G_LO_ARM) : arm.position.x + E.put(i * 4 + 2, -Math.sin(a) * G_LO_ARM)), (this.loose ? A.oy + E.put(i * 4 + 3, ey + Math.cos(a) * G_LO_ARM) : arm.position.y + E.put(i * 4 + 3, Math.cos(a) * G_LO_ARM)));
      s.scale.x = this.top;
      // Lo que se haya perdido al redondear y al estirar el brazo: se mueve el brazo entero y la palma queda justo en el suelo
      const g = this.palm[i];
      if (g !== null) { const k = Math.round(clamp(g - s.y, -5, 5) * this.plant); for (const o of [this.shoulders[i], up, arm, s]) o.y += k; }
      if (g === null) { this.put[i].x = s.position.x; this.put[i].y = s.position.y; }
      // La mano cuelga: cae hacia el suelo lo que dé la muñeca, y aunque suba el antebrazo nunca apunta hacia arriba
      // (con el antebrazo hacia arriba cae para un lado o para el otro: no cambia de lado hasta que está claro)
      const hang = this.hang[i], side = Math.sign(hang.value), r0 = wrap(a), r = r0 * side < 0 && Math.abs(r0) > Math.PI - 0.7 ? r0 + side * 2 * Math.PI : r0, d = Math.max(0, this.wrist[i]);
      let to = clamp(r - clamp(r, -d, d), -1.3, 1.3);
      const h = this.held[i];
      if (h) to += wrap(h.a - to) * h.w;
      // (y entonces pasa por abajo, no aparece allí)
      if (Number.isNaN(hang.value)) hang.set(to);
      hang.value = wrap(hang.value);
      hang.step(this.dt, h && h.w > 0.5 ? hang.value + wrap(to - hang.value) : to, 0.025);
      s.rotation = hang.value + this.jerk[i];
    }
    // Lo último: nada se queda dentro del suelo
    for (const i of [0, 1]) {
      const l = this.legs[i];
      this.contact.limb(i, { rig: this, up: this.armUp[i], lo: this.armLo[i], end: this.hands[i].s, l1: G_UP_ARM, l2: G_LO_ARM, soft: SOFT }, this.dt);
      this.contact.limb(2 + i, { rig: this, up: l.up, lo: l.lo, end: l.foot, l1: L_UP_LEG, l2: L_LO_LEG, soft: SOLE }, this.dt);
    }
    this.hinges.apply(this, Math.sign(this.lowerBody.scale.x) || 1, this.contact.held, this.dt);
    const h = this.head, f = Math.sign(h.scale.x) || 1, a = h.rotation, c = Math.cos(a), n = Math.sin(a), x = this.jowl * f, y = this.chin, fall = this.open * JAW,
      // Se abre hacia abajo: con la cara levantada no se le va hacia delante (tumbado, con la cabeza)
      ahead = -fall * n * (n * f < 0 ? smooth01((Math.abs(a) - 0.9) / 0.4) : 1);
    this.jaw.s.position.set(h.position.x + this.pegs.put(8, x * c - y * n + ahead), h.position.y + this.pegs.put(9, x * n + y * c + fall * Math.max(c, 0.3)));
    this.chinAt = { x: this.jaw.s.position.x - h.position.x, y: this.jaw.s.position.y - h.position.y };
    this.jaw.s.scale.x = f;
    this.jaw.s.rotation = a;
  }
}
