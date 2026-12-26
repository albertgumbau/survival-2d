import { isGround } from '../world/tiles';
import { Sprite, Texture } from 'pixi.js';
import { World } from '../world/world';
import { Toucher } from '../entities/props';
import { rnd } from '../util/random';
import {
  DUST_AMOUNT, DUST_LAND, DUST_FADE, DUST_RISE, DUST_CURL, DUST_KICK, DUST_DRAG, DUST_TURBULENCE, DUST_COLOR, DUST_SAND_COLOR,
} from '../config';

// Humo y polvo: un fluido 2D de verdad (Stam, "stable fluids") en una rejilla pequeña que sigue a la acción.
//   - El aire va en celdas de CELL px: se arrastra a sí mismo, sube donde hay humo, se riza (vorticidad) y se corrige para que ni se
//     junte ni se separe (presión). La roca lo para y lo desvía. El personaje, las criaturas y el chorro del jetpack lo empujan.
//   - El humo va píxel a píxel, llevado por ese aire. Dos cantidades: cuánto hay, y cuánto de él es arena (para el color).
// Barato: solo se calcula la zona donde hay humo (más un margen), y nada cuando no lo hay.

const CELL = 2;
const NX = 168, NY = 92;                  // celdas de aire
const W = NX * CELL, H = NY * CELL;       // y píxeles de humo
const STEP = 1 / 60;                      // la simulación va siempre al mismo paso, sea como sea la pantalla
const PRESSURE = 12;                      // vueltas de la presión (parte de la del paso anterior: con pocas basta)
const MARGIN = 5;                         // celdas de aire que se calculan alrededor del humo
const EDGE = 44;                          // si el humo nace a menos de esto del borde, la rejilla se mueve (px)
const BUD = 0.45;                         // cada soplo va a más durante esta parte de lo que dura, y luego a menos
const FAINT = 0.012;                      // menos humo que esto no se ve: se borra

interface Emitter {
  x: number; y: number; vx: number; vy: number; r: number; rate: number; sand: number;
  life: number; t: number;                // lo que dura y cuánto lleva (negativo: aún no ha empezado)
  spin: number; wag: number; seed: number;                       // giro que le da al aire (px/s), cuánto serpentea (radianes) y a su aire
}
interface Jet { x: number; y: number; dx: number; dy: number; len: number; spread: number; power: number }


export class Dust {
  readonly width = W;
  readonly height = H;
  /** El chorro del jetpack, que empuja el aire (lo pone main.ts) */
  readonly jet: Jet = { x: 0, y: 0, dx: 0, dy: 1, len: 0, spread: 0, power: 0 };
  private u = new Float32Array(NX * NY); private v = new Float32Array(NX * NY);         // aire (px/s)
  private u2 = new Float32Array(NX * NY); private v2 = new Float32Array(NX * NY);
  private p = new Float32Array(NX * NY); private div = new Float32Array(NX * NY); private curl = new Float32Array(NX * NY);
  private rock = new Uint8Array(NX * NY).fill(2);                                       // 0 aire, 1 roca, 2 sin mirar
  private busy = new Uint8Array(NX * NY);                                               // hay humo en la celda
  private near = new Uint8Array(NX * NY);
  private d = new Float32Array(W * H); private d2 = new Float32Array(W * H);            // humo
  private s = new Float32Array(W * H); private s2 = new Float32Array(W * H);            // la parte que es arena
  ox = 0; oy = 0;                                                       // esquina de la rejilla, en el mundo
  private box = { i0: NX, j0: NY, i1: -1, j1: -1 };                                     // celdas con humo
  private drawn = { i0: NX, j0: NY, i1: -1, j1: -1 };
  /** Lo que hay pintado en `sprite`: su esquina en el mundo y el trozo con humo (px). La rejilla puede haberse movido ya */
  readonly shown = { ox: 0, oy: 0, x0: 0, y0: 0, x1: 0, y1: 0 };
  private emitters: Emitter[] = [];
  private last = -1;
  private size = 1; private sizeTo = 1;   // tamaño de lo que hay en el aire: lo pequeño flota y se retuerce menos, y se deshace antes
  private time = 0;
  live = false;                                                                         // hay humo
  private acc = 0;
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private img: ImageData;
  private tex: Texture;
  readonly sprite: Sprite;                                                              // el humo sin luz (lo pinta fx/smokeView.ts)

  constructor(private world: World) {
    this.canvas.width = W; this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d')!;
    this.img = this.ctx.createImageData(W, H);
    this.tex = Texture.from(this.canvas);
    this.tex.source.scaleMode = 'nearest';
    this.sprite = new Sprite(this.tex);
  }

  /** Polvo que salta del suelo en (x, y); speed = velocidad de lo que lo levanta (px/s, con signo); size = tamaño de la nube (1 = entera) */
  step(x: number, y: number, speed: number, size = 1) {
    const s = Math.min(1, Math.abs(speed) / 160);
    if (s < 0.15) return;                                         // quieto o casi: nada
    if (this.world.poolDipAt(x) > 0.5) return;                    // en el agua no
    const back = -Math.sign(speed), sand = this.world.sandAt(x, y + 2) > 0.5 ? 1 : 0;
    // La cuesta donde pisa: el humo sale perpendicular al suelo (a medias)
    const ang = Math.atan((this.groundAt(x + 4, y) - this.groundAt(x - 4, y)) / 8) * 0.6;
    // Cada pisada sale de una manera (nunca dos veces seguidas la misma). Un chorro recto y parejo hace siempre la misma seta: por eso
    // giran hacia un lado, serpentean y salen a trozos desiguales
    let kind = Math.floor(Math.random() * 4);
    if (kind === this.last) kind = (kind + 1 + Math.floor(Math.random() * 3)) % 4;
    this.last = kind;
    const wide = Math.sqrt(size), f = DUST_KICK * (0.5 + 0.7 * s) * size, much = DUST_AMOUNT * (0.4 + 0.9 * s) / wide;   // (lo pequeño, igual de denso)
    const puff = (dx: number, lean: number, speed: number, r: number, rate: number, life: number, spin: number, wag: number, late = 0) => {
      const px = x + dx * size, a = ang + back * lean;
      this.emit({ x: px, y: this.groundAt(px, y) - 1, vx: Math.sin(a) * f * speed, vy: -Math.cos(a) * f * speed, r: Math.max(1.2, r * wide), rate: much * rate, life: life * wide, t: -late, sand, spin: spin * f, wag, seed: rnd(0, 99) });
    };
    this.sizeTo = size;
    this.size = this.live ? Math.max(this.size, size) : size;
    const side = Math.random() < 0.5 ? -1 : 1;
    if (kind === 0) {
      // Rasante: el pie arrastra y el polvo corre pegado al suelo
      const n = 2 + Math.floor(rnd(0, 2));
      for (let k = 0; k < n; k++) puff(back * (k * rnd(3, 6)), rnd(1.2, 1.5), rnd(0.7, 1.3), rnd(1.6, 2.6), rnd(0.7, 1.1), rnd(0.12, 0.25), back * rnd(0.2, 0.8), 0.3, k * 0.04);
    } else if (kind === 1) {
      // Voluta: una sola, que se enrosca hacia un lado
      puff(back * 2, rnd(0.2, 1), rnd(0.5, 0.9), rnd(2, 3), rnd(0.8, 1.1), rnd(0.2, 0.34), side * rnd(1.8, 2.8), 0.9);
    } else if (kind === 2) {
      // Hebras: finas y largas, cada una por su lado
      const n = 2 + Math.floor(rnd(0, 2));
      for (let k = 0; k < n; k++) puff(rnd(-5, 5), rnd(-0.5, 1.1), rnd(0.4, 1), rnd(1.2, 1.8), rnd(1.1, 1.7), rnd(0.35, 0.65), rnd(-0.7, 0.7), rnd(0.8, 1.6), rnd(0, 0.12));
    } else {
      // Nubecilla: varios grumos bajos y sin fuerza
      const n = 3 + Math.floor(rnd(0, 3));
      for (let k = 0; k < n; k++) puff(rnd(-7, 7) + back * 3, rnd(-0.6, 1.3), rnd(0.15, 0.55), rnd(1.4, 3), rnd(0.4, 0.9), rnd(0.08, 0.22), rnd(-1, 1), 0.6, rnd(0, 0.1));
    }
  }

  /** Un cuerpo cae en (x, y) (y = suelo); force = 0..1, amount = cuánto polvo (1 = todo), half = medio ancho de lo que cae. El aire que aplasta echa el polvo a ras de suelo hacia los dos lados */
  land(x: number, y: number, force: number, amount = 1, half = 5) {
    if (force <= 0 || this.world.poolDipAt(x) > 0.5) return;
    const sand = this.world.sandAt(x, y + 2) > 0.5 ? 1 : 0, f = DUST_KICK * (0.9 + 1.5 * force), much = DUST_AMOUNT * DUST_LAND * amount * (0.8 + 1.2 * force);
    this.size = this.live ? Math.max(this.size, 0.6 + 0.4 * force) : 0.6 + 0.4 * force;
    this.sizeTo = this.size;
    for (const side of [-1, 1]) {
      // Una ola que corre por el suelo: soplos cada vez más lejos, más tarde y más flojos. Cada lado, a su manera
      const n = 3 + Math.round(force * 4 + Math.random()), gap = rnd(4, 6);
      for (let k = 0; k < n; k++) {
        const px = x + side * (half + k * gap + rnd(-1.5, 1.5)), g = this.groundAt(px, y), slope = Math.atan((this.groundAt(px + 4, y) - this.groundAt(px - 4, y)) / 8);
        if (!isGround(this.world.getTile(px + 0.5, g + 0.5))) continue;      // (más allá de un borde no hay polvo que levantar)
        const left = 1 - 0.7 * k / n, a = slope + side * rnd(0.9, 1.5), v = f * rnd(0.7, 1.2) * left;
        this.emit({ x: px, y: g - 1.5, vx: Math.sin(a) * v, vy: -Math.cos(a) * v, r: rnd(1.6, 2.8) + force, rate: much * rnd(0.6, 1.2) * left, life: rnd(0.1, 0.22) + 0.1 * force, t: -k * rnd(0.015, 0.03), sand, spin: rnd(-0.5, 0.5) * f, wag: 0.5, seed: rnd(0, 99) });
      }
    }
  }

  /** Un hilo de humo que sube de (x, y), sin empujar. Si la rejilla está ocupada en otro sitio, no la mueve */
  wisp(x: number, y: number, much = 1) {
    if (much <= 0 || this.live && (x < this.ox + EDGE || x > this.ox + W - EDGE || y < this.oy + EDGE || y > this.oy + H - EDGE / 2)) return;
    if (!this.live) this.size = this.sizeTo = 0.5;
    this.emit({ x, y, vx: rnd(-7, 7), vy: rnd(-26, -12), r: rnd(1.3, 2.3), rate: DUST_AMOUNT * 0.07 * much, life: rnd(0.35, 0.7), t: -rnd(0, 0.09), sand: 0, spin: rnd(-8, 8), wag: 0.8, seed: rnd(0, 99) });
  }

  /** Empieza a salir humo de un punto */
  emit(e: Emitter) {
    if (!this.live) { this.place(e.x, e.y); this.live = true; }
    else if (e.x < this.ox + EDGE || e.x > this.ox + W - EDGE || e.y < this.oy + EDGE || e.y > this.oy + H - EDGE / 2) this.follow(e.x, e.y);
    // (al ir a más poco a poco, cada soplo dura más; sale lo mismo en total)
    const life = Math.max(0.2, e.life * 1.5);
    e.rate *= e.life / life; e.life = life;
    this.emitters.push(e);
  }

  /** Altura del suelo en la columna x cerca de y0 */
  private groundAt(x: number, y0: number): number {
    const solid = (yy: number) => isGround(this.world.getTile(x + 0.5, yy + 0.5));
    let y = Math.round(y0);
    if (solid(y)) { for (let k = 0; k < 10 && solid(y - 1); k++) y--; return y; }
    for (let k = 0; k < 10 && !solid(y); k++) y++;
    return y;
  }

  // ── La rejilla ──

  private place(x: number, y: number) {
    this.ox = Math.round((x - W / 2) / CELL) * CELL; this.oy = Math.round((y - H * 0.68) / CELL) * CELL;
    this.rock.fill(2);
  }

  /** Mueve la rejilla para que (x, y) quede dentro, con sitio. Lo que ya había se queda en su sitio del mundo */
  private follow(x: number, y: number) {
    const lx = x - this.ox, ly = y - this.oy;
    const mx = lx < EDGE ? lx - EDGE * 2 : lx > W - EDGE ? lx - W + EDGE * 2 : 0, my = ly < EDGE ? ly - EDGE * 2 : ly > H - EDGE / 2 ? ly - H + EDGE * 1.4 : 0;
    const ci = Math.round(mx / CELL), cj = Math.round(my / CELL);
    this.ox += ci * CELL; this.oy += cj * CELL;
    for (const a of [this.u, this.v, this.p]) shift(a, NX, NY, ci, cj, 0);
    shift(this.rock, NX, NY, ci, cj, 2);
    shift(this.busy, NX, NY, ci, cj, 0);
    for (const a of [this.d, this.s]) shift(a, W, H, ci * CELL, cj * CELL, 0);
    for (const b of [this.box, this.drawn]) { b.i0 = Math.max(0, b.i0 - ci); b.i1 = Math.min(NX - 1, b.i1 - ci); b.j0 = Math.max(0, b.j0 - cj); b.j1 = Math.min(NY - 1, b.j1 - cj); }
    this.drawn = { i0: 0, j0: 0, i1: NX - 1, j1: NY - 1 };
  }

  /** bodies = lo que se mueve por el aire y lo remueve */
  update(dt: number, bodies: Toucher[], player: { x: number; y: number; vx: number; vy: number }) {
    if (!this.live) return;
    this.acc = Math.min(this.acc + dt, STEP * 2.5);
    let stepped = false;
    while (this.live && this.acc >= STEP) { this.acc -= STEP; this.sim(bodies, player); stepped = true; }
    if (stepped) this.paint();
  }

  private stop() {
    this.live = false; this.acc = 0;
    for (const a of [this.u, this.v, this.p, this.d, this.s]) a.fill(0);
    this.busy.fill(0);
    this.img.data.fill(0); this.ctx.clearRect(0, 0, W, H);        // (si no, los restos saldrían en la nube siguiente)
    this.box = { i0: NX, j0: NY, i1: -1, j1: -1 }; this.drawn = { ...this.box };
    this.shown.x1 = this.shown.x0;
  }

  private sim(bodies: Toucher[], player: { x: number; y: number; vx: number; vy: number }) {
    const { u, v, u2, v2, p, div, curl, rock, d, d2, s, s2, busy, box, ox, oy } = this;
    this.size += (this.sizeTo - this.size) * STEP * 2;            // (tras el jetpack, poco a poco)
    const { size } = this;
    // ── Lo que sale ──
    this.emitters = this.emitters.filter((e) => {
      // Brota poco a poco (nunca de golpe) y se va apagando: la cabeza de la voluta y, detrás, la hebra que la une al suelo
      if ((e.t += STEP) <= 0) return true;
      const cx = e.x - ox, cy = e.y - oy, r = e.r, q0 = Math.min(1, e.t / e.life), left = q0 < BUD ? q0 / BUD : (1 - q0) / (1 - BUD);
      const rate = e.rate * left * left * (0.55 + 0.45 * Math.sin(e.t * 47 + e.seed * 3)), w = e.wag * Math.sin(e.t * 21 + e.seed), cw = Math.cos(w) * left, sw = Math.sin(w) * left;
      const vx = e.vx * cw - e.vy * sw, vy = e.vx * sw + e.vy * cw;
      for (let y = Math.max(1, Math.floor(cy - r)); y <= Math.min(H - 2, cy + r); y++) for (let x = Math.max(1, Math.floor(cx - r)); x <= Math.min(W - 2, cx + r); x++) {
        const q = 1 - ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / (r * r);
        if (q <= 0) continue;
        const k = y * W + x, add = rate * q * STEP;
        d[k] += add; s[k] += add * e.sand;
        const c = (y >> 1) * NX + (x >> 1);
        const tx = vx - ((y + 0.5 - cy) / r) * e.spin * left, ty = vy + ((x + 0.5 - cx) / r) * e.spin * left;
        u[c] += (tx - u[c]) * 0.35 * q; v[c] += (ty - v[c]) * 0.35 * q;
        busy[c] = 1;
      }
      box.i0 = Math.min(box.i0, Math.max(1, Math.floor((cx - r) / CELL))); box.i1 = Math.max(box.i1, Math.min(NX - 2, Math.ceil((cx + r) / CELL)));
      box.j0 = Math.min(box.j0, Math.max(1, Math.floor((cy - r) / CELL))); box.j1 = Math.max(box.j1, Math.min(NY - 2, Math.ceil((cy + r) / CELL)));
      return e.t < e.life;
    });
    if (box.i1 < box.i0) { if (!this.emitters.length) this.stop(); return; }
    const i0 = Math.max(1, box.i0 - MARGIN), i1 = Math.min(NX - 2, box.i1 + MARGIN), j0 = Math.max(1, box.j0 - MARGIN), j1 = Math.min(NY - 2, box.j1 + MARGIN);

    for (let j = j0 - 1; j <= j1 + 1; j++) for (let i = i0 - 1; i <= i1 + 1; i++) {
      const c = j * NX + i;
      if (rock[c] === 2) rock[c] = isGround(this.world.getTile(ox + i * CELL + 1, oy + j * CELL + 1)) ? 1 : 0;
    }

    // ── Lo que empuja el aire ──
    const push = (cx: number, cy: number, rx: number, ry: number, vx: number, vy: number, k: number) => {
      const a0 = Math.max(i0, Math.floor((cx - rx - ox) / CELL)), a1 = Math.min(i1, Math.floor((cx + rx - ox) / CELL));
      const b0 = Math.max(j0, Math.floor((cy - ry - oy) / CELL)), b1 = Math.min(j1, Math.floor((cy + ry - oy) / CELL));
      for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) {
        const q = 1 - ((ox + i * CELL + 1 - cx) / rx) ** 2 - ((oy + j * CELL + 1 - cy) / ry) ** 2;
        if (q <= 0) continue;
        const c = j * NX + i, f = k * Math.min(1, q * 2);
        u[c] += (vx - u[c]) * f; v[c] += (vy - v[c]) * f;
      }
    };
    if (Math.hypot(player.vx, player.vy) > 12) push(player.x, player.y - 34, 9, 36, player.vx * 0.7, player.vy * 0.7, DUST_DRAG);
    for (const b of bodies) if (Math.hypot(b.vx, b.vy) > 6) for (const q of b.parts) push(q.x, q.y, q.r + 3, q.r + 3, b.vx, b.vy, DUST_DRAG);
    const J = this.jet;
    if (J.power > 0.05) for (let a = 4; a < J.len; a += 4) {
      const r = 3 + (a / J.len) * J.spread, f = 260 * J.power * (1 - 0.4 * (a / J.len));
      push(J.x + J.dx * a, J.y + J.dy * a, r, r, J.dx * f, J.dy * f, 0.3);
    }

    // ── El aire se arrastra a sí mismo, y el humo lo hace subir ──
    const keep = Math.exp(-STEP * 1.1), T = STEP / CELL;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * NX + i;
      if (rock[c]) { u2[c] = v2[c] = 0; continue; }
      const x = Math.max(0, Math.min(NX - 1.001, i - u[c] * T)), y = Math.max(0, Math.min(NY - 1.001, j - v[c] * T));
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, a = yi * NX + xi;
      const w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy;
      u2[c] = (u[a] * w0 + u[a + 1] * w1 + u[a + NX] * w2 + u[a + NX + 1] * w3) * keep;
      const k = j * CELL * W + i * CELL, den = Math.min(1.5, (d[k] + d[k + 1] + d[k + W] + d[k + W + 1]) * 0.25);
      v2[c] = (v[a] * w0 + v[a + 1] * w1 + v[a + NX] * w2 + v[a + NX + 1] * w3) * keep - den * DUST_RISE * size * STEP;
    }
    // ── Rizos: se refuerzan los remolinos que la rejilla iría borrando ──
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * NX + i;
      curl[c] = i === i0 || i === i1 || j === j0 || j === j1 ? 0 : (v2[c + 1] - v2[c - 1] - u2[c + NX] + u2[c - NX]) * 0.5;
    }
    for (let j = j0 + 1; j < j1; j++) for (let i = i0 + 1; i < i1; i++) {
      const c = j * NX + i;
      if (rock[c] || !busy[c]) continue;
      const gx = Math.abs(curl[c + 1]) - Math.abs(curl[c - 1]), gy = Math.abs(curl[c + NX]) - Math.abs(curl[c - NX]), l = Math.sqrt(gx * gx + gy * gy) + 0.5;
      u2[c] += (gy / l) * curl[c] * DUST_CURL * STEP; v2[c] -= (gx / l) * curl[c] * DUST_CURL * STEP;
    }
    // Turbulencia: remolinos de aire que ya estaban ahí, de dos tamaños, y que van cambiando. Tuercen cada voluta a su manera
    this.time += STEP;
    const t = this.time, F = DUST_TURBULENCE * size * STEP;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * NX + i;
      if (rock[c] || !busy[c]) continue;
      const x = ox + i * CELL, y = oy + j * CELL;
      u2[c] += F * (Math.sin(y * 0.17 + t * 1.3 + 1.7 * Math.sin(x * 0.06 - t * 0.7)) + 0.8 * Math.sin(y * 0.41 - x * 0.13 + t * 2.9));
      v2[c] += F * (Math.sin(x * 0.19 - t * 1.1 + 1.7 * Math.sin(y * 0.07 + t * 0.9)) + 0.8 * Math.sin(x * 0.37 + y * 0.11 - t * 2.3));
    }
    // ── Presión: el aire ni se amontona ni deja huecos ──
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const c = j * NX + i; div[c] = (u2[c + 1] - u2[c - 1] + v2[c + NX] - v2[c - NX]) * 0.5; }
    for (let n = 0; n < PRESSURE; n++) for (let odd = 0; odd < 2; odd++) for (let j = j0; j <= j1; j++) {
      for (let i = i0 + ((i0 + j + odd) & 1), c = j * NX + i; i <= i1; i += 2, c += 2) {
        if (rock[c]) continue;
        const o = p[c];
        p[c] = o + 1.5 * (((rock[c - 1] ? o : p[c - 1]) + (rock[c + 1] ? o : p[c + 1]) + (rock[c - NX] ? o : p[c - NX]) + (rock[c + NX] ? o : p[c + NX]) - div[c]) * 0.25 - o);
      }
    }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * NX + i;
      if (rock[c]) { u[c] = v[c] = 0; continue; }
      const o = p[c];
      u[c] = u2[c] - ((rock[c + 1] ? o : p[c + 1]) - (rock[c - 1] ? o : p[c - 1])) * 0.5;
      v[c] = v2[c] - ((rock[c + NX] ? o : p[c + NX]) - (rock[c - NX] ? o : p[c - NX])) * 0.5;
    }

    // ── El humo, llevado por el aire. Solo donde puede haber llegado: celdas con humo cerca ──
    // (`near`: las celdas con humo, ensanchadas REACH celdas a cada lado; más lejos no llega en un paso salvo aire muy rápido)
    const { near } = this, REACH = 3;
    near.fill(0);
    for (let j = j0; j <= j1; j++) for (let i = i0, done = -1; i <= i1; i++) {
      if (!busy[j * NX + i]) continue;
      const to = Math.min(NX - 1, i + REACH);
      near.fill(1, j * NX + Math.max(0, i - REACH, done + 1), j * NX + to + 1);
      done = to;
    }
    const nearAt = (i: number, j: number) => { for (let b = Math.max(j0, j - REACH); b <= Math.min(j1, j + REACH); b++) if (near[b * NX + i]) return true; return false; };
    const fade = Math.exp(-STEP / (DUST_FADE * Math.sqrt(size)));
    let n0 = NX, n1 = -1, m0 = NY, m1 = -1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * NX + i, k0 = j * CELL * W + i * CELL;
      const can = nearAt(i, j) || (Math.abs(u[c]) + Math.abs(v[c])) * T > REACH - 1;
      let top = 0;
      const rim = Math.min(i, NX - 1 - i, j, NY - 1 - j), lose = fade * (rock[c] ? 0.9 : rim < 8 ? 0.8 + rim * 0.025 : 1);
      for (let q = 0; q < 4; q++) {
        const k = k0 + (q & 1) + (q >> 1) * W;
        if (!can) { d2[k] = s2[k] = 0; continue; }
        // El aire en este píxel, entre las cuatro celdas de alrededor
        const gx = q & 1 ? 0.25 : -0.25, gy = q >> 1 ? 0.25 : -0.25, sx = gx > 0 ? 1 : -1, sy = gy > 0 ? NX : -NX;
        const U = (u[c] * 0.75 + u[c + sx] * 0.25) * 0.75 + (u[c + sy] * 0.75 + u[c + sy + sx] * 0.25) * 0.25;
        const V = (v[c] * 0.75 + v[c + sx] * 0.25) * 0.75 + (v[c + sy] * 0.75 + v[c + sy + sx] * 0.25) * 0.25;
        const x = Math.max(0, Math.min(W - 1.001, i * CELL + (q & 1) - U * STEP)), y = Math.max(0, Math.min(H - 1.001, j * CELL + (q >> 1) - V * STEP));
        const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, a = yi * W + xi;
        const w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy;
        let den = (d[a] * w0 + d[a + 1] * w1 + d[a + W] * w2 + d[a + W + 1] * w3) * lose;
        if (den < FAINT) den = 0;
        d2[k] = den;
        s2[k] = den ? (s[a] * w0 + s[a + 1] * w1 + s[a + W] * w2 + s[a + W + 1] * w3) * lose : 0;
        if (den > top) top = den;
      }
      u2[c] = top;                       // (se apunta aparte: `busy` aún se está leyendo)
    }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * NX + i, on = u2[c] > 0;
      busy[c] = on ? 1 : 0;
      if (on) { if (i < n0) n0 = i; if (i > n1) n1 = i; if (j < m0) m0 = j; if (j > m1) m1 = j; }
    }
    this.d = d2; this.d2 = d; this.s = s2; this.s2 = s;
    // Fuera de la zona calculada no hay nada (lo que quedase ahí es de pasos anteriores)
    for (let y = 0; y < H; y++) {
      const inside = y >= j0 * CELL && y < (j1 + 1) * CELL, r = y * W;
      if (!inside) { d2.fill(0, r, r + W); s2.fill(0, r, r + W); continue; }
      d2.fill(0, r, r + i0 * CELL); s2.fill(0, r, r + i0 * CELL); d2.fill(0, r + (i1 + 1) * CELL, r + W); s2.fill(0, r + (i1 + 1) * CELL, r + W);
    }
    box.i0 = n0; box.i1 = n1; box.j0 = m0; box.j1 = m1;
    if (n1 < 0 && !this.emitters.length) this.stop();
  }

  private paint() {
    if (!this.live) return;
    const px = this.img.data, { d, s, box, drawn } = this;
    const x0 = Math.min(box.i0, drawn.i0) * CELL, x1 = (Math.max(box.i1, drawn.i1) + 1) * CELL, y0 = Math.min(box.j0, drawn.j0) * CELL, y1 = (Math.max(box.j1, drawn.j1) + 1) * CELL;
    this.drawn = { ...box };
    Object.assign(this.shown, { ox: this.ox, oy: this.oy, x0: box.i0 * CELL, y0: box.j0 * CELL, x1: (box.i1 + 1) * CELL, y1: (box.j1 + 1) * CELL });
    const A = [DUST_COLOR >> 16, (DUST_COLOR >> 8) & 255, DUST_COLOR & 255], B = [DUST_SAND_COLOR >> 16, (DUST_SAND_COLOR >> 8) & 255, DUST_SAND_COLOR & 255];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const k = y * W + x, j = k * 4, den = d[k];
      if (den <= 0) { px[j + 3] = 0; continue; }
      const f = s[k] / den;
      px[j] = A[0] + (B[0] - A[0]) * f; px[j + 1] = A[1] + (B[1] - A[1]) * f; px[j + 2] = A[2] + (B[2] - A[2]) * f;
      px[j + 3] = 255 * (1 - Math.exp(-den * 0.75));
    }
    if (x1 > x0 && y1 > y0) { this.ctx.putImageData(this.img, 0, 0, x0, y0, x1 - x0, y1 - y0); this.tex.source.update(); }
  }
}

/** Desplaza una rejilla: lo que estaba en (i + di, j + dj) pasa a (i, j) */
function shift(a: Float32Array | Uint8Array, w: number, h: number, di: number, dj: number, empty: number) {
  // En el sitio, sin memoria nueva: las filas, en el orden en que ninguna se pisa antes de haberse leído
  const from = Math.max(0, -di), to = Math.max(from, Math.min(w, w - di));
  for (let n = 0; n < h; n++) {
    const j = dj >= 0 ? n : h - 1 - n, r = j * w, q = j + dj;
    if (q < 0 || q >= h || to === from) { a.fill(empty, r, r + w); continue; }
    a.copyWithin(r + from, q * w + from + di, q * w + to + di);
    a.fill(empty, r, r + from); a.fill(empty, r + to, r + w);
  }
}
