import { clamp } from '../../util/math';
import { rnd } from '../../util/random';

// El cuerpo de una cría en el aire. Cuelga de las alas, y todo sale de ahí: para ir hacia un lado primero se inclina, y es la inclinación lo que la
// lleva; para frenar levanta el morro. Lo que cuelga (tres anillos de abdomen, seis patas) son péndulos sueltos, cada uno con su peso: llegan tarde y se
// pasan. La cabeza no: se queda nivelada y mira. A ratos las alas le fallan, cae un poco y tiene que batir más fuerte para rehacerse.
// Para darse la vuelta se encabrita hasta quedar casi de pie, gira, y se deja caer hacia el otro lado.
//
// Los giros son los del dibujo (mirando a la derecha; m = -1 lo refleja) y respecto al mundo, no a la pieza de la que cuelga cada cosa.

const HOVER = -0.74, LEAN = 0.62;                        // cabeceo parada en el aire, y lo que se inclina como mucho para acelerar
const HEFT = 260;                                       // lo que pesa lo que cuelga (px/s²)
const REAR = -1.2;                                      // para darse la vuelta, hasta dónde se encabrita
/** Un péndulo: su giro, su velocidad, y hacia dónde apunta sin girar */
interface Bob { a: number; v: number; dir: number }

export class Hang {
  /** Cabeceo del cuerpo y de la cabeza */
  readonly body: Bob = { a: HOVER, v: 0, dir: 0 };
  readonly head: Bob = { a: 0, v: 0, dir: 0 };
  readonly tail: Bob[] = [0, 1, 2].map(() => ({ a: HOVER, v: 0, dir: Math.PI }));
  readonly legs: Bob[];
  /** Lo que se esfuerzan las alas (0..1) */
  effort = 0.5;
  /** Le cuesta más: lleva peso (0..1) */
  load = 0;
  private lift = 0; private slip = 0; private next = rnd(0.8, 2.5);
  private turning = 0; private curl = 0; private curlTo = 0; private curlT = 0; private peer = 0; private peerT = 0;
  private time = rnd(0, 50);

  /** dirs = hacia dónde apunta cada pata en el dibujo */
  constructor(dirs: number[]) { this.legs = dirs.map((dir) => ({ a: 0, v: 0, dir })); }

  /** Empieza a volar desde esta postura (giros respecto al mundo) */
  start(body: number, tail: number[], legs: number[], head: number) {
    const set = (b: Bob, a: number) => { b.a = a; b.v = 0; };
    set(this.body, body); set(this.head, head); this.tail.forEach((t, i) => set(t, tail[i])); this.legs.forEach((l, i) => set(l, legs[i]));
    this.lift = this.slip = this.turning = 0; this.next = rnd(1.2, 2.5);
  }

  /** ¿Dándose la vuelta? */
  get turns() { return this.turning > 0; }
  /** Un topetazo */
  bump(v: number) { this.body.v += v; }

  /** Vuela un instante hacia (tx, ty): acelera como mucho `pull` y no pasa de `top`. face = hacia qué lado quiere mirar; level = posándose, cuánto se
   *  pone llana (0..1); eager = lo que aprieta (1 = a su aire). Cambia la velocidad y el lado de b */
  step(dt: number, b: { x: number; y: number; vx: number; vy: number; m: number }, tx: number, ty: number, top: number, pull: number, face: number, level: number, eager = 1) {
    const { body, head } = this;
    this.time += dt;
    // Lo que querría hacer
    let wx = (tx - b.x) * 3.2 * eager, wy = (ty - b.y) * 3.2 * eager;
    const l = Math.hypot(wx, wy); if (l > top) { wx *= top / l; wy *= top / l; }
    const Ax = clamp((wx - b.vx) * 5.5 * eager, -pull, pull), Ay = clamp((wy - b.vy) * 5.5 * eager, -pull * (0.75 - 0.25 * this.load), pull);
    // La vuelta
    if (face !== b.m && this.turning <= 0) this.turning = 0.5;
    if (this.turning > 0) {
      this.turning -= dt;
      if (face !== b.m && (body.a < REAR + 0.12 || this.turning < 0.25)) { this.mirror(); b.m = face; this.turning = 0.22; }
      else if (face === b.m && this.turning > 0.22) this.turning = 0;
    }
    const rears = this.turning > 0 && face !== b.m, rest = (HOVER - 0.1 * clamp(-Ay / pull, 0, 1)) * (1 - level) - 0.1 * level;
    const goal = rears ? REAR - 0.12 : rest + LEAN * clamp(Ax * b.m / pull, -0.9, 1) + 0.12 * clamp(b.vx * b.m / 60, -1, 1.4) * (1 - level);
    body.v += ((goal - body.a) * 170 - body.v * 15) * dt; body.a += body.v * dt;
    // Y lo que hace: lo que manda es lo inclinada que está
    const lean = clamp((body.a - rest) / LEAN, -1.1, 1.1), spin = clamp(this.turning / 0.22, 0, 1);
    const ax = pull * lean * b.m * (1 - spin) + Ax * 0.6 * spin - b.vx * 0.5;
    this.lift += (Ay - this.lift) * (1 - Math.exp(-dt / (0.07 + 0.05 * this.load)));
    if (this.slip > 0) this.slip -= dt;
    else if ((this.next -= dt) <= 0 && level < 0.1) { this.slip = rnd(0.1, 0.22) * (1 + 0.5 * this.load); this.next = rnd(0.9, 3.2) * (1 - 0.5 * this.load); body.v += rnd(-1.5, 1); }
    const falls = this.slip > 0 ? 1 : 0, ay = this.lift + Math.abs(lean) * 24 + falls * 210;
    b.vx += ax * dt; b.vy += ay * dt;
    const effort = falls ? 0.1 : clamp(0.5 - this.lift / pull * 0.6 + 0.25 * Math.abs(lean), 0.15, 1);
    this.effort += (effort - this.effort) * (1 - Math.exp(-dt / 0.06));
    this.dangle(dt, ax, ay, b);
    this.legs.forEach((g, i) => {
      // Las de delante buscan, las de atrás arrastran; ninguna a la vez que otra
      const pair = i % 3, w = this.time * (1.7 + 0.23 * i) + i * 2.4, seek = Math.sin(w) * Math.sin(w * 0.37 + i);
      const fit = body.a * (0.45 - 0.35 * level) + [0.5, 0.1, -0.35][pair] * (1 - 0.7 * level) + 0.28 * seek * (1 - level) + 0.3 * clamp(b.vx * b.m / 60, -0.7, 1.3);
      g.v += (-(110 + 16 * i) * (g.a - fit) + ax * b.m * 0.24 - (8 + (i % 2) * 2) * g.v) * dt; g.a += g.v * dt;
      g.a = body.a + clamp(g.a - body.a, -0.7, 1.35);
    });
    // La cabeza no cuelga: mira
    if ((this.peerT -= dt) <= 0) { this.peerT = rnd(0.35, 1.6); this.peer = rnd(-0.22, 0.3); }
    const look = clamp(-0.08 + this.peer + 0.3 * clamp(b.vy / 60, -1, 1) - body.a, -0.2, 0.8) + body.a;
    head.v += ((look - head.a) * 260 - head.v * 26) * dt; head.a += head.v * dt; head.a = body.a + clamp(head.a - body.a, -0.35, 0.9);
  }

  /** El abdomen: nota su peso, el tirón (ax, ay) y el aire */
  private dangle(dt: number, ax: number, ay: number, b: { vx: number; vy: number; m: number }, heft = 1) {
    const { body, tail } = this;
    const X = -ax * b.m - b.vx * b.m * 1.6, Y = HEFT * heft - ay * 0.8 - b.vy * 0.8, down = Math.atan2(-Y, -X), pull2 = Math.hypot(X, Y);
    if ((this.curlT -= dt) <= 0) { this.curlT = rnd(0.7, 2.4); this.curlTo = Math.random() < 0.35 ? rnd(-0.55, -0.3) : rnd(-0.15, 0.12); }
    this.curl += (this.curlTo - this.curl) * (1 - Math.exp(-dt / 0.3));
    tail.forEach((t, i) => {
      const up = i ? tail[i - 1].a : body.a, fit = up + [-0.18, -0.2, -0.25][i] + this.curl * [0.4, 0.7, 0.7][i], k = [115, 75, 60][i];
      t.v += (-k * (t.a - fit) - pull2 * [0.16, 0.22, 0.22][i] * Math.sin(t.a - down) - [7.5, 5.5, 5][i] * t.v) * dt;
      t.a += t.v * dt;
      const off = t.a - up, max = [0.5, 0.45, 0.4][i], min = [-0.8, -0.65, -0.5][i];
      if (off > max || off < min) { t.a = up + clamp(off, min, max); t.v *= 0.5; }
    });
  }

  /** Agarrada a algo que se mueve: se aferra a esa postura (pose), y con cada tirón se le va el cuerpo. dig = lo que clava la cabeza (0..1) */
  cling(dt: number, b: { vx: number; vy: number; m: number }, pose: number, ax: number, ay: number, dig: number, heft: number) {
    const { body, head } = this;
    this.time += dt; this.effort = 0.3;
    body.v += ((pose - body.a) * 150 - body.v * 13 - clamp(ax, -900, 900) * b.m * 0.03) * dt; body.a += body.v * dt;
    body.a = pose + clamp(body.a - pose, -0.7, 0.7);
    this.dangle(dt, clamp(ax, -700, 700), clamp(ay, -500, 500), { vx: 0, vy: 0, m: b.m }, heft);
    this.legs.forEach((g, i) => {
      const fit = body.a + [-0.95, -0.55, 0.1][2 - i % 3] + 0.1 * Math.sin(this.time * 3 + i * 2);
      g.v += (-190 * (g.a - fit) + clamp(ax, -900, 900) * b.m * 0.1 - 16 * g.v) * dt; g.a += g.v * dt; g.a = body.a + clamp(g.a - body.a, -1.35, 0.8);
    });
    const fit = body.a + 0.15 + 0.35 * dig;
    head.v += ((fit - head.a) * 300 - head.v * 24) * dt; head.a += head.v * dt; head.a = body.a + clamp(head.a - body.a, -0.35, 0.9);
  }

  /** Cambia de lado sin que nada se mueva del sitio: cada cosa sigue apuntando a donde apuntaba */
  private mirror() {
    for (const q of [this.body, ...this.tail, ...this.legs, this.head]) {
      const a = Math.PI - 2 * q.dir - q.a;
      q.a = a - Math.round((a + 1) / (Math.PI * 2)) * Math.PI * 2; q.v = -q.v;
    }
  }
}
