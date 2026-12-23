import { BufferImageSource } from 'pixi.js';
import { JET_FADE, JET_FILL_LENGTH, JET_HEAT_ANGLE, JET_TRAIL_FOLLOW, JET_TRAIL_DRAG, JET_TRAIL_SPEED, JET_TRAIL_TIME } from '../config';
import { World } from '../world/world';
import { isGround } from '../world/tiles';

// El chorro del jetpack: una columna de aire caliente que se queda en el sitio por donde ha salido, como la estela de un avión. La
// boquilla suelta puntos por cada lado, que salen disparados, se frenan y se paran; lo que hay entre los dos lados es el chorro. Por
// eso crece al encender, se suelta por arriba al apagar y se curva si el personaje se mueve. Mientras vuela es uno solo: nunca se
// corta. Se pinta en una imagen pequeña anclada a los píxeles del mundo, con lo que necesita fx/heat.ts para deformar y teñir:
//   R = de un lado (0) a otro (1) · G = píxeles desde la boquilla · B = velo · A = fuerza de la onda (las dos, a menos hacia la punta)

const SIZE = 256;
const STEP = 1 / 60;
const OPEN = 0.1;                         // lo que tarda en abrirse al encender y en cerrarse al apagar (s): así los extremos son redondos
const RELIGHT = 0.3;                      // si se apaga menos que esto (s), al volver a encender sigue el mismo chorro

interface Dot { x: number; y: number; vx: number; vy: number; age: number; first: boolean; still: boolean }
interface Nozzle { x: number; y: number; dx: number; dy: number }

export class Trail {
  private data = new Uint8Array(SIZE * SIZE * 4);
  readonly source = new BufferImageSource({ resource: this.data, width: SIZE, height: SIZE, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'nearest' });
  /** El trozo de mundo que ocupa la imagen: x, y, ancho, alto */
  readonly rect = new Float32Array([0, 0, SIZE, SIZE]);
  /** Lo que ocupa el chorro (mundo) */
  readonly box = { x0: 0, y0: 0, x1: 1, y1: 1 };
  private lines: Dot[][] = [[], []];
  private from = { x: 0, y: 0, a: 0 };      // de dónde sale, respecto al cuerpo, y hacia dónde: sigue a la boquilla con suavidad
  private open = 0;                         // 0..1: lo abierto que está
  private off = 9;                          // s que lleva apagado
  private acc = 0;
  live = false;
  /** 0..1: al apagar, el chorro entero se desvanece poco a poco */
  fade = 1;

  constructor(private world: World) {}

  update(dt: number, nz: Nozzle, body: { x: number; y: number }, on: boolean) {
    if (!on && !this.live) { this.off = 9; return; }
    this.acc = Math.min(this.acc + dt, STEP * 3);
    let stepped = false;
    while (this.acc >= STEP) { this.acc -= STEP; this.step(nz, body, on); stepped = true; }
    if (stepped) this.paint();
  }

  private step(nz: Nozzle, body: { x: number; y: number }, on: boolean) {
    const { from } = this, slow = Math.exp(-STEP * JET_TRAIL_DRAG);
    const first = on && this.open === 0 && this.off > RELIGHT;
    this.open = Math.max(0, Math.min(1, this.open + (on ? STEP : -STEP) / OPEN));
    this.fade = Math.max(0, Math.min(1, this.fade + (on ? STEP / 0.1 : -STEP / JET_FADE)));
    const out = on || this.open > 0, wide = Math.sqrt(1 - (1 - this.open) ** 2);
    this.off = out ? 0 : this.off + STEP;
    // Al darse la vuelta la boquilla salta al otro lado de la espalda: el chorro pasa de un sitio a otro sin saltar
    const f = first ? 1 : 1 - Math.exp(-STEP / JET_TRAIL_FOLLOW);
    from.x += (nz.x - body.x - from.x) * f; from.y += (nz.y - body.y - from.y) * f; from.a += (Math.atan2(nz.dy, nz.dx) - from.a) * f;
    const ox = body.x + from.x, oy = body.y + from.y, ux = Math.cos(from.a), uy = Math.sin(from.a);
    this.lines.forEach((line, k) => {
      const side = k ? 1 : -1;
      for (const p of line) {
        p.age += STEP;
        if (p.still) continue;
        p.x += p.vx * STEP; p.y += p.vy * STEP; p.vx *= slow; p.vy *= slow;
        if (isGround(this.world.getTile(p.x, p.y))) p.still = true;          // en la roca se queda quieto
      }
      while (line.length && line[0].age > JET_TRAIL_TIME) line.shift();
      if (!out) return;
      const a = from.a - side * JET_HEAT_ANGLE * wide, dx = Math.cos(a), dy = Math.sin(a);
      line.push({ x: ox - uy * side * 1.5 * wide, y: oy + ux * side * 1.5 * wide, vx: dx * JET_TRAIL_SPEED, vy: dy * JET_TRAIL_SPEED, age: 0, first, still: false });
    });
    this.live = this.lines.some((l) => l.length > 0);
  }

  private paint() {
    const { data, rect } = this;
    // Centrada en lo que ocupa el chorro (subiendo se estira mucho por debajo de la mochila)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const line of this.lines) for (const p of line) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    if (x0 <= x1) {
      Object.assign(this.box, { x0, y0, x1, y1 });
      rect[0] = Math.round((x0 + x1) / 2) - SIZE / 2; rect[1] = Math.round((y0 + y1) / 2) - SIZE / 2; }
    data.fill(0);
    const [L, R] = this.lines;
    const gap = (i: number) => Math.hypot(L[i].x + R[i].x - L[i - 1].x - R[i - 1].x, L[i].y + R[i].y - L[i - 1].y - R[i - 1].y) / 2;
    let total = 1e-3;
    for (let i = L.length - 1; i > 0; i--) total += gap(i);
    for (let i = L.length - 1, along = 0; i > 0; i--) {
      const a = L[i], b = R[i], c = L[i - 1], d = R[i - 1], next = along + gap(i), f = force(along / total, a.age), g = force(next / total, c.age), h = veil(along / total), m = veil(next / total);
      if (!a.first && !(a.still && b.still)) {
        const A = [a.x, a.y, 0, along, f, h], B = [b.x, b.y, 1, along, f, h], C = [c.x, c.y, 0, next, g, m], D = [d.x, d.y, 1, next, g, m];
        const rock = a.still || b.still || c.still || d.still;
        this.triangle(A, B, C, rock); this.triangle(B, D, C, rock);
        this.core((a.x + b.x) / 2, (a.y + b.y) / 2, (c.x + d.x) / 2, (c.y + d.y) / 2, along, f, h, rock);
      }
      along = next;
    }
    this.source.update();
  }

  /** El centro del chorro, de 2 píxeles: junto a la boquilla es tan fino que al girar se retorcería hasta cortarse */
  private core(x0: number, y0: number, x1: number, y1: number, along: number, f: number, h: number, rock: boolean) {
    const { data, rect } = this, len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(len * 2));
    for (let i = 0; i <= n; i++) {
      const x = Math.floor(x0 + (x1 - x0) * i / n - 0.5), y = Math.floor(y0 + (y1 - y0) * i / n);
      for (let q = x; q < x + 2; q++) {
        const cx = q - rect[0], cy = y - rect[1], k = (cy * SIZE + cx) * 4;
        if (cx < 0 || cy < 0 || cx >= SIZE || cy >= SIZE || data[k + 3] || (rock && isGround(this.world.getTile(q + 0.5, y + 0.5)))) continue;
        data[k] = 128; data[k + 1] = Math.min(255, along + len * i / n); data[k + 2] = 255 * h; data[k + 3] = 255 * f;
      }
    }
  }

  /** Rellena un triángulo; cada esquina: x, y, lado, distancia, fuerza, velo. rock = puede haber roca dentro (ahí no se pinta) */
  private triangle(a: number[], b: number[], c: number[], rock: boolean) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-6) return;
    const { data, rect } = this;
    const x0 = Math.max(rect[0], Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(rect[0] + SIZE - 1, Math.floor(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(rect[1], Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(rect[1] + SIZE - 1, Math.floor(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const u = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area, v = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area, w = 1 - u - v;
      if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
      const k = ((y - rect[1]) * SIZE + x - rect[0]) * 4, f = 255 * (a[4] * u + b[4] * v + c[4] * w);
      if (f <= data[k + 3] || (rock && isGround(this.world.getTile(px, py)))) continue;
      data[k] = 255 * (a[2] * u + b[2] * v + c[2] * w); data[k + 1] = Math.min(255, a[3] * u + b[3] * v + c[3] * w); data[k + 2] = 255 * (a[5] * u + b[5] * v + c[5] * w); data[k + 3] = f;
    }
  }
}

/** El velo se acaba antes que la onda */
const veil = (at: number) => Math.max(0, 1 - at / JET_FILL_LENGTH);
/** Fuerza de la onda: un degradado de la boquilla (at = 0) a la punta (1), que siempre llega a nada. Lo que se suelta al apagar
 *  también se va con la edad */
const force = (at: number, age: number) => Math.min(1, Math.max(0, 1 - at) ** 1.3 * 1.25) * Math.max(0, Math.min(1, (1 - age / JET_TRAIL_TIME) * 4));
