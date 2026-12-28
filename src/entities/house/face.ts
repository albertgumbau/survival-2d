import type { TilePixels } from '../../render/lighting';
import { TEXTURE_NORMAL_STRENGTH, ROCK_VARIATION, SAND_DUST, SUN_ANGLE } from '../../config';
import { clamp, clamp01, smoothstep as sm } from '../../util/math';
import { noise, fbm } from './noise';
import type { HouseFrame } from './frame';
import type { HouseRaster } from './raster';

// La casa por fuera. Se calcula la ALTURA de cada píxel hacia la cámara y de ella salen la normal (la luz del juego la modela) y los
// tonos. Va por pasos, cada uno encima del anterior: agujeros, bulto, relieve, cordones, púas y pintura.

export type V3 = [number, number, number];
/** Un agujero de la fachada: dónde (respecto al centro de la casa), sus medios anchos y su giro */
export interface Hole { x: number; y: number; rx: number; ry: number; a: number }
interface Spike { x: number; y: number; dx: number; dy: number; len: number; w: number; curl: number }
/** Las texturas del terreno, y dónde está el centro de la casa en el mundo */
export interface HouseTiles { rock: TilePixels; sand: TilePixels; x: number; y: number }
type Sand = (dx: number, dy: number) => number;

/** Qué hay en cada píxel de la fachada. EDGE = el canto del agujero (el grosor de la pared) */
export const WALL = 0, PIT = 1, EDGE = 2, SPIKE = 3, CORD = 4;

const SKINS: V3[][] = [
  // de lo hondo a lo alto
  [[34, 30, 30], [58, 51, 47], [86, 76, 67], [116, 103, 89], [148, 133, 113]],       // hueso sucio
  [[32, 24, 24], [56, 40, 36], [82, 58, 50], [108, 78, 64], [136, 102, 82]],         // costra
  [[26, 30, 30], [44, 51, 48], [66, 75, 68], [92, 101, 88], [122, 130, 110]],        // piel gris verdosa
  [[30, 26, 32], [50, 43, 51], [76, 64, 72], [104, 88, 94], [134, 116, 118]],        // amoratada
];
export const BONE: V3[] = [[70, 52, 42], [124, 98, 72], [172, 146, 108]];
/** Lo que se marca el relieve de las piedras del terreno en la casa (en el suelo, además, la luz del cielo entra de lado: ver indirectRelief) */
const TILE_RELIEF = TEXTURE_NORMAL_STRENGTH * 1.7;
/** Hasta dónde se hincha la casa desde el borde (px) */
const PUFF = 64;
const SUN_X = Math.sin(SUN_ANGLE * Math.PI / 180), SUN_Y = Math.cos(SUN_ANGLE * Math.PI / 180);
/** Junto al cielo: hasta dónde entra su luz (px), cuánto levanta los tonos hundidos (0..1), cuánto aclara lo que no mira al sol, y lo que se alisa el relieve */
const SKY = { deep: 26, lift: 0.7, glow: 0.55, calm: 0.7 };

const lum = (r: number, g: number, b: number) => r * 0.299 + g * 0.587 + b * 0.114;
/** Un resalte de 1 en el centro que se apaga a los lados */
const bell = (v: number) => Math.exp(-(v ** 2));
/** El color medio de una textura */
const average = (t: TilePixels) => { const o: V3 = [0, 0, 0]; for (let i = 0; i < t.color.length; i += 4) for (let q = 0; q < 3; q++) o[q] += t.color[i + q] * 4 / t.color.length; return o; };

export class HouseFace {
  /** Distancia al borde (negativa dentro). Deformada por el ruido: la de verdad es E */
  readonly D: Float32Array;
  readonly E: Float32Array;
  /** Como E, contando la casa y el terreno como una sola masa: por ahí entra la luz en la fachada, como en la roca */
  readonly mass: Float32Array;
  readonly holes: Hole[] = [];
  /** Altura hacia la cámara, y qué hay en cada píxel */
  readonly Z: Float32Array;
  readonly K: Uint8Array;
  readonly skin: V3[];
  readonly color: ImageData;
  readonly normal: ImageData;
  private stain: Float32Array;
  private cord: Uint8Array;
  private strata: Float32Array;

  constructor(private f: HouseFrame, private r: HouseRaster, sand: Sand, tiles: HouseTiles) {
    const { W, H, x0, y0, gs, G } = f, n = W * H;
    this.Z = new Float32Array(n); this.K = new Uint8Array(n); this.stain = new Float32Array(n); this.cord = new Uint8Array(n); this.strata = new Float32Array(n);
    const D = this.D = r.near((x, y) => y + y0 > gs[x] + 34 ? 1 : f.dist(x + x0, y + y0), -11, 11);
    this.E = r.depth((i) => D[i] < 0);
    this.mass = r.depth((i) => D[i] < 0 || (i / W | 0) + y0 >= G[i % W]);
    this.placeHoles();
    this.puff();
    this.carveHoles();
    this.addCords();
    this.addSpikes();
    // Hundido o saliente respecto a lo de alrededor: oscurece los pliegues y aclara los cantos
    const around = r.blur(this.Z, 7, D);
    this.skin = SKINS[(f.R() * SKINS.length) | 0];
    this.color = new ImageData(W, H); this.normal = new ImageData(W, H);
    this.paint(around, sand, tiles);
  }

  /** Agujeros: grupos como caras, en lo alto de los lóbulos */
  private placeHoles() {
    const { f, E, holes } = this, { R, lobes, headR: tr, gs, x0, y0, W, plan: { half, bodyH } } = f, rr = (a: number, b: number) => f.rr(a, b);
    const at = (x: number, u: number, rx: number, ry: number, a = 0) => {
      const px = Math.round(x), py = Math.round(gs[clamp(px - x0, 0, W)] - u), i = (py - y0) * W + px - x0;
      if (i < 0 || i >= E.length || E[i] < Math.max(rx, ry) + 5 || u < 60) return;
      if (holes.some((h) => Math.hypot(h.x - px, h.y - py) < Math.max(h.rx, h.ry) + Math.max(rx, ry) + 5)) return;
      holes.push({ x: px, y: py, rx, ry, a });
    };
    const T = lobes[0], big = rr(17, 24);
    const tc = (u: number) => T.x + T.lean * (u / T.h) ** 2;
    const face = R() * 4 | 0;
    if (face === 0) {
      // dos ojos y una boca abierta
      at(tc(T.h - tr * 1.55) + rr(-4, 4), T.h - tr * rr(1.5, 1.8), big, big * rr(0.95, 1.25), rr(-0.3, 0.3));
      for (const s of [-1, 1]) at(tc(T.h) + s * tr * rr(0.42, 0.56), T.h - tr * rr(0.72, 0.95), rr(7.5, 11), rr(9, 13), s * rr(0.1, 0.6));
    } else if (face === 1) {
      // un solo ojo, y debajo una boca de lado a lado
      at(tc(T.h) + rr(-6, 6), T.h - tr * rr(0.8, 0.95), big * 0.95, big, rr(-0.4, 0.4));
      at(tc(T.h - tr * 1.7) + rr(-8, 8), T.h - tr * rr(1.6, 1.8), rr(22, 32), rr(6, 9), rr(-0.25, 0.25));
    } else if (face === 2) {
      // un racimo de ojos, cada uno de un tamaño
      const n = 5 + (R() * 4 | 0);
      for (let k = 0; k < n; k++) {
        const q = k * 2.4 + rr(-0.4, 0.4), d = tr * 0.24 * Math.sqrt(k);
        at(tc(T.h) + Math.cos(q) * d * 1.1, T.h - tr * 0.95 + Math.sin(q) * d, rr(5, 12), rr(5, 12), rr(-0.7, 0.7));
      }
    } else {
      // dos cuencas hundidas y desiguales, sin boca
      const m = R() < 0.5 ? -1 : 1;
      for (const s of [-1, 1]) at(tc(T.h) + s * tr * 0.44, T.h - tr * (0.95 + s * rr(0.04, 0.16)), big * (s === m ? 0.95 : 0.6), big * (s === m ? 1.1 : 0.7), s * rr(0.2, 0.7));
    }
    if (R() < 0.7) at(tc(T.h) + rr(-3, 3), T.h - rr(12, 15), rr(9, 13), rr(5, 8));
    for (const l of lobes.slice(2)) {
      const n = 1 + (R() * 3 | 0);
      for (let k = 0; k < n; k++) at(l.x + (k - (n - 1) / 2) * rr(20, 30), l.h - rr(24, 46), rr(5, 11), rr(6, 12), rr(-0.7, 0.7));
    }
    for (let k = 0; k < 9; k++) {
      const q = [rr(-0.95, 0.95) * half, bodyH * rr(0.42, 1), rr(4, 11), rr(4, 9), rr(-0.5, 0.5)] as const;
      if (k < 5) at(...q);
    }
  }

  /** El bulto: hinchado hacia la cámara, con sus pliegues, sus tubos en las bocas, sus estratos y sus hoyos */
  private puff() {
    const { f, r, D, E, Z, strata } = this, { R, W, H, S, x0, y0, gs, dir, mouth, ducts } = f, { bodyH, lofts, back } = f.plan, BACK_X = back.x;
    R();
    const pits: { x: number; y: number; r: number }[] = [];
    for (let k = 0; k < W * H / 1500; k++) { const p = { x: f.rr(0, W), y: f.rr(0, H), r: 1.6 + R() ** 2 * 4 }; if (k % 5 === 0) pits.push(p); }
    // Estratos: capas tumbadas que ondulan y se acaban (-0.5..0.5; la junta, en 0)
    const layer = f.grid(60, 15, 40), bend = f.grid(24, 24, 41), rows = f.ey(15);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (D[y * W + x] < 0) strata[y * W + x] = layer.free(x, rows(y) + bend.at(x, y)) - 0.5;
    // El volumen grande: hinchado según lo lejos que está el borde, y suavizado (si no, se marcan aristas donde se juntan dos bordes)
    for (let i = 0; i < W * H; i++) if (D[i] < 0) Z[i] = Math.sqrt(1 - (1 - Math.min(E[i], PUFF) / PUFF) ** 2) * 58;
    const soft = r.blur(r.blur(Z, 4, D), 7, D);
    const lump = f.grid(42, 42, 20), fold = f.grid(40, 40, 23), vein = f.grid(13, 7, 50), fine = f.fbmGrid(6, 5, 51);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (D[i] >= 0) continue;
      const e = Math.min(E[i], PUFF), wx = x + x0, wy = y + y0, X = wx * dir, u = gs[x] - wy;
      let z = Z[i] + (soft[i] - Z[i]) * sm(1, 12, e);
      z += (lump.at(x, y) - 0.5) * 13 * sm(0, 14, e);                        // bultos
      // Al pie, pliegues verticales gordos: como si hubiera echado raíces
      if (u < bodyH * 0.62) { const n = noise(wx / 25 + (fold.at(x, y) - 0.5) * 2, wy / 150, S + 22); z += (1 - Math.abs(n - 0.5) * 4) * 10 * sm(bodyH * 0.62, 0, u) * sm(2, 16, e); }
      // El túnel es un tubo aparte, más metido que el cuerpo, con un reborde gordo en la boca
      const lip = Math.abs(mouth) - X;
      if (lip < 60) {
        const k = sm(60, 34, lip), c = clamp((u - 46) / 54, -1, 1), tz = Math.sqrt(1 - c * c) * 30 + 6;
        z = z * (1 - k) + (tz + (fbm(wx / 18, wy / 18, S + 21) - 0.5) * 12 + 8 * bell((lip - 6) / 5.5) - 5 * bell((lip - 17) / 4) + Math.sin(lip / 3.1) * 0.9 * sm(16, 24, lip)) * k;
      }
      // Lo mismo, más pequeño, en las otras salidas: e = lo que falta hasta la boca, c = de lado a lado del tubo (-1..1)
      const tube = (e: number, c: number, r: number, long: number, ring = 1) => {
        if (e > long || Math.abs(c) > 1.6) return;
        const k = sm(long, long * 0.55, e) * sm(1.6, 1.25, Math.abs(c)), m = Math.min(1, r / 24);
        const tz = Math.sqrt(1 - Math.min(1, c * c)) * r * 0.75 + 5 + (fbm(wx / 14, wy / 14, S + 24) - 0.5) * 9 * m;
        z = z * (1 - k) + (tz + ring * (4 + 4 * m) * bell((e - 3 - 2 * m) / (2.4 + 2.6 * m)) - ring * (3 + 2 * m) * bell((e - 9 - 6 * m) / 3) + Math.sin(e / 2.6) * 0.7 * sm(12, 18, e)) * k;
      };
      if (X < BACK_X + 106) { const top = f.profile(back.c, X) + 17; tube(X - BACK_X, (u - top * 0.42) / (top * 0.58), 32, 52); }
      for (const q of lofts) if (X > q.x - 69 && X < q.x + 6 && u > f.profile(q.f, X) - 14) {
        const b = f.profile(q.f, X) - 12, t = f.profile(q.c, X) + 12;
        tube(q.x - X, (u - (b + t) / 2) * 2 / (t - b), 32, 52);
      }
      for (const q of ducts) { const e = q.end - f.along(q, X, u); if (e <= 46) tube(e, f.across(q, X, u) / (q.r + 2), q.r, 46, 0.45); }   // (tumbado, el reborde da la espalda al sol: más bajo, o queda negro)
      // Los estratos, con su junta; y encima vetas cortas y suaves, para que lo liso no quede de plástico
      const b = strata[i];
      z += b * 5 * sm(0, 10, e) - 1.7 * bell(b * 18) + (vein.at(x, y) - 0.5) * 1.8 + (fine.at(x, y) - 0.5) * 2.2;
      Z[i] = z;
    }
    for (const p of pits) for (let y = Math.max(0, p.y - p.r - 2 | 0); y < Math.min(H, p.y + p.r + 2); y++) for (let x = Math.max(0, p.x - p.r - 2 | 0); x < Math.min(W, p.x + p.r + 2); x++) {
      const q = Math.hypot(x - p.x, y - p.y) / p.r;
      if (D[y * W + x] < 0) Z[y * W + x] += q < 1 ? -(1 - q * q) * p.r * 0.75 : Math.max(0, 1 - (q - 1) * 2.5) * 0.5;
    }
  }

  /** Vacía los agujeros, con su canto, su labio y su chorretón */
  private carveHoles() {
    const { D, Z, K, stain } = this, { W, H, S, x0, y0 } = this.f;
    for (const h of this.holes) {
      const c = Math.cos(h.a), s = Math.sin(h.a), m = Math.max(h.rx, h.ry), th0 = 1.6 + m * 0.2;
      for (let y = Math.floor(h.y - y0 - m * 2 - 6); y < h.y - y0 + m * 2 + 60; y++) for (let x = Math.floor(h.x - x0 - m * 2 - 6); x < h.x - x0 + m * 2 + 6; x++) {
        const i = y * W + x; if (y < 0 || x < 0 || x >= W || y >= H || D[i] >= 0) continue;
        const dx = x + x0 - h.x, dy = y + y0 - h.y, n = (noise((x + x0) / (m * 0.62), (y + y0) / (m * 0.62), S + 70) - 0.5) * 0.42;   // (ondas largas: borde limpio)
        const q = Math.hypot((dx * c + dy * s) / h.rx, (-dx * s + dy * c) / h.ry) + n;
        if (q < 1) {
          // El canto se ve por arriba: el hueco negro va un poco más abajo que el borde
          const inner = Math.hypot((dx * c + (dy - th0) * s) / (h.rx * 0.93), (-dx * s + (dy - th0) * c) / (h.ry * 0.96)) + n;
          K[i] = inner < 1 ? PIT : EDGE; if (K[i] === EDGE) Z[i] -= (1 - q) * m * 1.6;
        } else {
          const lip = (q - 1) * m;
          Z[i] += 4.2 * bell((lip - 2.6) / 2.6);                                  // labio hinchado alrededor
          if (dy > 0) {                                                           // chorretón
            const w = h.rx * 0.8, k = 1 - Math.abs(dx + (noise(y / 9, h.x, S) - 0.5) * 6) / w;
            if (k > 0) stain[i] = Math.max(stain[i], k * (1 - clamp01(dy / (m * 3 + 26))) * (0.4 + noise(x / 2.2, y / 30, S + 80)));
          }
        }
      }
    }
  }

  /** Cordones: tubos que salen de los agujeros y cuelgan por la pared */
  private addCords() {
    const { f, D, Z, K, stain, cord, holes } = this, { R, W, H, S, x0, y0 } = f;
    const cords = 5 + (R() * 5 | 0);
    for (let c = 0; c < cords && holes.length; c++) {
      const h = holes[R() * holes.length | 0], r = f.rr(1.3, 2.7), len = f.rr(80, 260), s0 = f.rr(-1, 1);
      if (c > cords / 2.5) continue;                                                        // (pocos: que se lean)
      let x = h.x - x0 + s0 * h.rx * 0.5, y = h.y - y0 + h.ry * 0.35, a = Math.PI / 2 + s0 * 0.5;
      for (let t = 0; t < len; t += 0.5) {
        a += (noise(t / 14, c * 7.3, S + 90) - 0.5) * 0.17 + (Math.PI / 2 + s0 * 0.35 - a) * 0.012;
        x += Math.cos(a) * 0.5; y += Math.sin(a) * 0.5;
        const w = r * (1 - 0.55 * t / len) * (1 + 0.14 * Math.sin(t * 1.1));
        for (let oy = -4; oy <= 4; oy++) for (let ox = -4; ox <= 4; ox++) {
          const X = Math.round(x) + ox, Y = Math.round(y) + oy, i = Y * W + X, q = Math.hypot(X - x, Y - y);
          if (X < 1 || Y < 1 || X >= W - 1 || Y >= H - 1 || D[i] >= -1) continue;
          if (t > h.ry * 1.6 && (K[i] === PIT || K[i] === EDGE)) continue;                 // (no cruza por delante de otros agujeros)
          if (q <= w) { cord[i] = Math.max(cord[i], 1 + Math.round((1 - q / w) * 2)); K[i] = CORD; }
          else if (q < w + 2.2 && !cord[i]) stain[i] = Math.max(stain[i], 0.85);   // (su sombra)
        }
      }
    }
    for (let i = 0; i < cord.length; i++) if (cord[i]) Z[i] += cord[i] * 1.7;
  }

  /** Púas: en racimos, por el borde de arriba */
  private addSpikes() {
    const { f, D, Z, K } = this, { R, W, H, x0, y0, gs, dir, ducts } = f, { bodyH, lofts, back } = f.plan, rr = (a: number, b: number) => f.rr(a, b);
    const edge: number[] = [];
    for (let x = 4; x < W - 4; x++) for (let y = 1; y < H; y++) { const i = y * W + x; if (D[i] < 0) { if (gs[x] - (y + y0) > bodyH * 0.8) edge.push(i); break; } }
    for (let y = 1; y < H; y++) for (const s of [-1, 1]) for (let k = 0; k < W; k++) {
      const x = s > 0 ? W - 1 - k : k, i = y * W + x;
      if (D[i] < 0) { if (gs[x] - (y + y0) > bodyH + 14) edge.push(i); break; }
    }
    // (en las bocas, ninguna: que se vean)
    const rim = edge.filter((i) => {
      const X = (i % W + x0) * dir, u = gs[i % W] - (i / W | 0) - y0;
      return !(X < back.x + 51 || lofts.some((q) => X > q.x - 69 && X < q.x + 12 && u > f.profile(q.f, X) - 8 && u < f.profile(q.c, X) + 40)
        || ducts.some((q) => q.end - f.along(q, X, u) < 34 && Math.abs(f.across(q, X, u)) < q.r + 12));
    });
    const spikes: Spike[] = [], groups = 5 + (R() * 4 | 0) + Math.round(f.size * 3);
    for (let g = 0; g < groups && rim.length; g++) {
      const c = rim[R() * rim.length | 0], n = 1 + (R() * 3 | 0), row = c / W | 0;
      for (let k = 0; k < n; k++) {
        const px = c % W + rr(-7, 7) * (k ? 1 : 0), off = (i: number) => Math.abs(i % W - px) + Math.abs((i / W | 0) - row);
        const near = rim.reduce((b, i) => off(i) < off(b) ? i : b, c), X = near % W, Y = near / W | 0, r = 7;
        let nx = 0, ny = 0;
        for (let a = 0; a < 16; a++) {
          const vx = Math.cos(a * 0.3927), vy = Math.sin(a * 0.3927), j = clamp(Y + vy * r | 0, 0, H - 1) * W + clamp(X + vx * r | 0, 0, W - 1);
          if (D[j] >= 0) { nx += vx; ny += vy; }
        }
        const an = Math.atan2(ny, nx) + rr(-0.5, 0.5);
        spikes.push({ x: X, y: Y, dx: Math.cos(an), dy: Math.sin(an), len: k ? rr(6, 14) : rr(14, 30), w: rr(1.7, 3), curl: rr(-0.5, 0.5) });
      }
    }
    for (const p of spikes) for (let t = -4; t < p.len; t += 0.4) {
      const s = Math.max(0, t / p.len), a = p.curl * s * s, dx = p.dx * Math.cos(a) - p.dy * Math.sin(a), dy = p.dx * Math.sin(a) + p.dy * Math.cos(a);
      const cx = p.x + dx * t, cy = p.y + dy * t, w = p.w * (1 - s) ** 0.8 + 0.35;
      for (let o = -w; o <= w; o += 0.4) {
        const x = Math.round(cx - dy * o), y = Math.round(cy + dx * o), i = y * W + x;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        K[i] = SPIKE; D[i] = Math.min(D[i], -0.1); Z[i] = 14 + Math.sqrt(Math.max(0, w * w - o * o)) * 1.6;
      }
    }
  }

  /**
   * Terreno que trepa desde el suelo, a parches; más arriba no hay. Es el mismo: su textura, su relieve y en su sitio del mundo (casa con
   * el de abajo). Devuelve su píxel (i), sus normales, su color y cuánto se nota (a), o null si ahí se ve la piel. Se va perdiendo hacia
   * arriba y hacia el borde del parche: primero las juntas y al final las piedras
   */
  private climber(sand: Sand, tiles: HouseTiles) {
    const { f } = this, { gs, S, y0 } = f, mean = { rock: average(tiles.rock), sand: average(tiles.sand) }, patchy = f.grid(44, 60, 34), patchy2 = f.grid(14, 14, 35);
    return (x: number, wx: number, wy: number) => {
      const m = patchy.at(x, wy - y0) * 0.78 + patchy2.at(x, wy - y0) * 0.22 - 0.4 - 0.5 * sm(0, 105, gs[x] - wy), u = Math.max(0, gs[x] - wy);
      if (m < -0.12) return null;
      const at = (t: TilePixels) => ((((wy + tiles.y) % t.h) + t.h) % t.h * t.w + (((wx + tiles.x) % t.w) + t.w) % t.w) * 4;
      const s = sand(wx, wy) + (noise((wx + tiles.x) / 20, (wy + tiles.y) / 20, S + 36) - 0.5) * 0.3 - 0.75 * sm(0, 26, u), high = tiles.rock.normal[at(tiles.rock) + 2] / 255;
      const a = Math.round(sm(-0.04, 0.3, m + (high - 0.5) * 0.16) * (1 - 0.45 * sm(4, 70, u)) * 5) / 5;
      if (a <= 0) return null;
      const sandy = s + (0.5 - high) * 0.3 > 0.5, t = sandy ? tiles.sand : tiles.rock;
      // Donde se juntan, la tierra se empolva y la arena se ensucia (groundAlb en terrain.ts)
      const k = Math.floor(SAND_DUST * (sandy ? 1 - sm(0.45, 0.95, s) : sm(0.05, 0.6, s)) * 5 + 0.5) / 5;
      const own = sandy ? mean.sand : mean.rock, other = sandy ? mean.rock : mean.sand, i = at(t), c = t.color, l = lum(c[i], c[i + 1], c[i + 2]) / lum(...own);
      return { a, n: t.normal, i, c: [0, 1, 2].map((q) => c[i + q] * (1 - k) + other[q] * l * k) as V3 };
    };
  }

  /** Color y normal de cada píxel. around = la altura media de lo de alrededor */
  private paint(around: Float32Array, sand: Sand, tiles: HouseTiles) {
    const { f, r, D, E, Z, K, skin, stain, cord, strata } = this, { W, H, S, x0, y0, gs, G } = f, col = this.color.data, nor = this.normal.data;
    const put = (i: number, c: V3) => { col[i * 4] = c[0]; col[i * 4 + 1] = c[1]; col[i * 4 + 2] = c[2]; col[i * 4 + 3] = 255; };
    const face = (i: number, x: number, y: number) => { const l = Math.hypot(x, y, 1); nor[i * 4] = (x / l * 0.5 + 0.5) * 255; nor[i * 4 + 1] = (y / l * 0.5 + 0.5) * 255; };
    const climb = this.climber(sand, tiles), blot = f.grid(48, 48, 60), tint = f.grid(15, 7, 52), grain = f.grid(2.6, 2.6, 53);
    const edge = r.blur(E.map((e) => Math.min(e, 30)), 5, D);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (D[i] >= 0) continue;
      const wx = x + x0, wy = y + y0, u = gs[x] - wy, k = K[i];
      // La silueta no se corta contra el cielo: le entra luz desde el borde, más por arriba. Sobre todo a lo oscuro: lo que da al sol
      // (sunny) ya la tiene, y con más se quemaría. (ix, iy) = hacia dentro
      let ix = 0, iy = 0, sky = 0, sunny = 0;
      if (E[i] < SKY.deep + 6) {
        r.slope(i, x, y, (j) => D[j] < 0 ? edge[j] : 0);
        const l = Math.hypot(r.gx, r.gy) || 1; ix = r.gx / l; iy = r.gy / l;
        sunny = clamp(-ix * SUN_X + iy * SUN_Y, 0, 1);
        sky = (1 - sm(1, SKY.deep, E[i] + (noise(wx / 26, wy / 26, S + 95) - 0.5) * 10)) * clamp(0.6 + 0.5 * iy, 0, 1);
      }
      const spike = k === SPIKE, no = Z[i] - (spike ? 2.2 : 0.5);
      r.slope(i, x, y, (j) => D[j] < 0 && (K[j] === SPIKE) === spike ? Z[j] : no);
      let gx = r.gx, gy = r.gy;
      if (k === PIT) { gx = 0; gy = 0; }
      { const g = Math.hypot(gx, gy), top = k ? 9 : 1.1; if (g > top) { gx *= top / g; gy *= top / g; } }      // (de canto del todo, el borde saldría negro)
      if (!k) { const s = 1 - sm(0, SKY.deep, E[i]), out = 0.4 * s * sunny; gx = gx * (1 - s * SKY.calm) + ix * out; gy = gy * (1 - s * SKY.calm) + iy * out; }
      face(i, -gx, -gy);
      nor[i * 4 + 2] = 178 + clamp(Math.round(G[x] - wy), -25, 25); nor[i * 4 + 3] = 255;
      if (k === PIT) { put(i, [9, 7, 8]); continue; }
      if (k === EDGE) { put(i, skin[1]); continue; }
      if (k === SPIKE) { put(i, BONE[clamp(1 + Math.round((noise(wx / 2, wy / 5, S + 5) - 0.4) * 2.2), 0, 2)]); continue; }
      if (k === CORD) { put(i, skin[clamp(cord[i] - 1 + ((x + y) % 5 === 0 ? -1 : 0), 0, 3)]); continue; }
      // Tonos planos a manchas grandes, como el terreno: sin tramado, y sin oscurecer junto a la silueta (parecería un contorno)
      const b = strata[i];
      let t = 2.3 + clamp((Z[i] - around[i]) * 0.17, -1.2, 0.8) * sm(3, 16, E[i]) + (blot.at(x, y) - 0.5) * 1.1 + b * 2.2 + (tint.at(x, y) - 0.5) * 0.7 - (Math.abs(b) < 0.018 ? 0.7 : 0);
      t -= stain[i] * 1.2 + sm(40, 0, u + (noise(wx / 14, 1, S + 61) - 0.5) * 20) * 0.4;       // chorretones y humedad de abajo
      t += (grain.at(x, y) - 0.5) * 1.1;                                    // grano
      t += (2.9 - t) * sky * SKY.lift;
      const glow = 1 + sky * (SKY.glow - 0.5 * sunny), tone = skin[clamp(Math.round(t), 0, 4)], g = climb(x, wx, wy);
      if (!g) { put(i, tone.map((c) => c * glow) as V3); continue; }
      // La piel sigue debajo, con sus estratos y sus bultos: el terreno se le mezcla encima
      const n = g.n, big = noise((wx + tiles.x) / 40, (wy + tiles.y) / 28, S + 37), shade = 1 + (Math.floor(clamp(big, 0, 0.999) * 3 + n[g.i + 2] / 255 * 0.6 - 0.3) - 1) * ROCK_VARIATION;
      face(i, -gx * (1 - g.a * 0.6) + (n[g.i] / 127.5 - 1) * TILE_RELIEF * g.a, -gy * (1 - g.a * 0.6) + (n[g.i + 1] / 127.5 - 1) * TILE_RELIEF * g.a);
      put(i, [0, 1, 2].map((c) => (tone[c] + (g.c[c] * shade - tone[c]) * g.a) * glow) as V3);
    }
  }
}
