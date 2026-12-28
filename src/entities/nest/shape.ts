import { mulberry32 } from '../../util/random';
import { chamfer } from '../../util/chamfer';
import { clamp, mix, smoothstep as sm } from '../../util/math';
import { fieldByte } from '../../world/gen/field';
import { HouseRaster } from '../house/raster';
import { fbm, noise } from '../house/noise';
import type { Land } from './land';

// Nidos de coleópteros: bolsas de carne apiladas que salen del suelo, con tubos cortos arriba y agujeros. Los hay vacíos (una garganta que se pierde en lo negro) y llenos
// (tapados con piel pálida). Las bolsas se colocan andando por la línea del suelo, así que valen para cualquier terreno (land.ts).
// Aquí se dibuja: una altura por píxel, y de ella el color y el relieve.

type P3 = [number, number, number];
/** Bolsas: [s, altura sobre el suelo, radio de lado, radio de alto]. De abajo de la cuesta hacia arriba */
const BAGS: [number, number, number, number][] = [
  [-122, 46, 38, 37], [-74, 34, 46, 40], [-62, 90, 46, 39], [-14, 54, 43, 37], [30, 30, 48, 39], [26, 96, 38, 32], [70, 78, 48, 42], [112, 64, 40, 36], [112, 24, 48, 37], [158, 18, 36, 29]];
/** Agujeros: [bolsa, al lado, hacia arriba, radios, giro, si puede estar lleno] */
const HOLES: [number, number, number, number, number, number, boolean][] = [
  [0, -4, 8, 14, 18, 0.3, false], [2, -6, 10, 20, 14, -0.1, false], [2, 24, -12, 7, 6, 0, true], [1, -12, 24, 8, 7, 0, true], [0, 18, -20, 8, 10, -0.4, true], [3, -4, 6, 17, 14, 0.1, true],
  [5, -2, 8, 13, 11, 0, true], [6, 0, 10, 19, 16, 0, false], [6, -26, -14, 7, 6, 0, true], [7, 4, 10, 10, 13, 0.2, true], [8, -20, 26, 6, 5, 0, false], [9, -10, 6, 8, 11, -0.2, true], [4, -10, 14, 8, 6, 0, false]];
/** Tubos: [bolsa, ángulo, lo que asoma, grosor] */
const STUBS: [number, number, number, number][] = [[2, -1.95, 20, 13], [5, -1.25, 18, 10], [6, -1.2, 15, 13]];
/** Sombras que suben entre las bolsas: [s, altura, radios] */
const DARK: [number, number, number, number][] = [[-68, 8, 18, 24], [-4, 8, 15, 24], [52, 16, 20, 32], [108, 10, 18, 26]];
/** Cuántas bolsas tiene cada tamaño, y su probabilidad */
const SIZES: [number, number][] = [[10, 0.5], [6, 0.8], [4, 1]];

const SKIN = [[26, 13, 12], [56, 31, 25], [90, 55, 41], [126, 82, 59], [160, 112, 81]];
const FULL = [[46, 32, 34], [88, 66, 60], [128, 102, 90], [164, 138, 122], [190, 166, 148]];
const THROAT = [[0, 0, 0], [13, 6, 7], [27, 13, 13], [45, 23, 20], [68, 38, 30], [94, 56, 43]];      // por dentro de un agujero vacío, de lo hondo al borde
const PUFF = 30;                         // px desde el borde hasta que deja de abombarse
const DEEP = 110;                        // px que se dibujan bajo el suelo

/** Un agujero abierto por el que cabe un coleóptero. Sus filas [y, x0, x1), en el mundo; y hacia dónde se sale de él */
export interface NestHole { x: number; y: number; r: number; rows: number[]; dx: number; dy: number }
export interface NestData { deep: Uint8Array; color: Uint8Array; normal: Uint8Array; occ: Uint8Array; tiles: Uint8Array; w: number; h: number; x: number; y: number;
  /** De dónde a dónde ocupa el suelo (x) */
  x0: number; x1: number; holes: NestHole[]; small: NestHole[];
  /** Los agujeros llenos, que laten */
  full: { x: number; y: number; r: number }[] }

const bell = (v: number) => Math.exp(-v * v);
const smin = (a: number, b: number, k: number) => { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h); };

/** Un tubo por esos puntos [x, y, radio]: la distancia a él. Más allá de 14 px da 99 */
function tube(p: P3[], flat: boolean) {
  const Q: P3[] = [], n = 8;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
    for (let k = 0; k < n; k++) { const t = k / n; Q.push([0, 1, 2].map((j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t)) as P3); }
  }
  Q.push(p[p.length - 1]);
  const pad = Math.max(...Q.map((q) => q[2])) + 14, x0 = Math.min(...Q.map((q) => q[0])) - pad, x1 = Math.max(...Q.map((q) => q[0])) + pad, y0 = Math.min(...Q.map((q) => q[1])) - pad, y1 = Math.max(...Q.map((q) => q[1])) + pad;
  const e = p[p.length - 1], f = p[p.length - 2], l = Math.hypot(e[0] - f[0], e[1] - f[1]), c = (e[0] - f[0]) / l, s = (e[1] - f[1]) / l;
  return (x: number, y: number) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return 99;
    let m = 1e9;
    for (let i = 0; i < Q.length - 1; i++) {
      const [ax, ay, ar] = Q[i], [bx, by, br] = Q[i + 1], dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      m = Math.min(m, Math.hypot(x - ax - dx * t, y - ay - dy * t) - mix(ar, br, t));
    }
    return flat ? Math.max(m, (x - e[0]) * c + (y - e[1]) * s) : m;       // (la boca, cortada recta)
  };
}

const sizeOf = (seed: number) => { const k = mulberry32(seed)(); return SIZES.find((s) => k < s[1])![0]; };
/** De dónde a dónde llega por el suelo */
export function nestSpan(seed: number): [number, number] {
  const b = BAGS.slice(0, sizeOf(seed));
  return [Math.min(...b.map((q) => q[0] - q[2])) - 28, Math.max(...b.map((q) => q[0] + q[2])) + 28];
}

export function buildNest(land: Land, rockAt: (x: number, y: number) => boolean, sandAt: (x: number, y: number) => number, seed: number): NestData {
  const R = mulberry32(seed), size = (R(), sizeOf(seed)), S = 1 + seed % 9973, m = land.dir, rr = (a: number, b: number) => a + (b - a) * R();
  const [s0, s1] = nestSpan(seed), cs = (s0 + s1) / 2, far = (s1 - s0) / 2;
  /** De (s, altura) al mundo */
  const spot = (s: number, up: number) => { const g = land.at(s), o = land.out(s); return { x: g.x + o.x * up, y: g.y + o.y * up, tilt: Math.atan2(o.x, -o.y) }; };
  const bags = BAGS.slice(0, size).map(([s, up, rx, ry]) => ({ ...spot(s + rr(-7, 7), up + rr(-5, 6)), rx: rx * rr(0.92, 1.08), ry: ry * rr(0.92, 1.08) }));

  // ── La imagen (su esquina, en par: ver Houses) ──
  const ground = land.span(s0 - 10, s1 + 10), even = (v: number) => Math.floor(v / 2) * 2;
  // (la carne entra DEEP px en la roca, a escuadra con el suelo: en una cuesta eso se va también de lado, y la imagen tiene que llegar)
  const into = ground.map((p) => { const a = land.at(p.s - 34), b = land.at(p.s + 34), l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return p.x - ((b.y - a.y) / l) * Math.sign((b.x - a.x) || 1) * (DEEP + 6); });
  const X = even(Math.min(...into, ...ground.map((p) => p.x - 24), ...bags.map((b) => b.x - b.rx - 30))), Y = even(Math.min(...bags.map((b) => b.y - b.ry - 36), ...ground.map((p) => p.y - 40)));
  const W = even(Math.max(...into, ...ground.map((p) => p.x + 24), ...bags.map((b) => b.x + b.rx + 30)) - X) + 2, H = even(Math.max(...ground.map((p) => p.y)) + DEEP - Y) + 2, N = W * H, r = new HouseRaster(W, H);

  // Lo que se aparta cada píxel del suelo (+ aire, - roca), su altura en vertical y por dónde del suelo cae (s, cada 8 px)
  const rock = new Uint8Array(N), air = new Float32Array(N), inn = new Float32Array(N), top = new Float32Array(W).fill(1e4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (rockAt(X + x + 0.5, Y + y + 0.5)) { rock[y * W + x] = 1; if (top[x] > y) top[x] = y; }
  // (lo hondo se mide desde el aire de fuera: una cueva que pasa por debajo no cuenta, o la carne bajaría hasta su techo)
  const out = new Uint8Array(N), todo: number[] = [];
  const open = (i: number) => { if (!rock[i] && !out[i]) { out[i] = 1; todo.push(i); } };
  for (let x = 0; x < W; x++) open(x);
  while (todo.length) { const i = todo.pop()!, x = i % W; if (x) open(i - 1); if (x < W - 1) open(i + 1); if (i >= W) open(i - W); if (i < N - W) open(i + W); }
  for (let i = 0; i < N; i++) { air[i] = rock[i] ? 0 : 1e4; inn[i] = out[i] ? 0 : 1e4; }
  chamfer(air, W, H, true); chamfer(inn, W, H, true);
  const GW = (W >> 3) + 2, near = new Float32Array(GW * ((H >> 3) + 2)), walk = land.span(-1e9, 1e9).filter((_, i) => i % 2 === 0);
  for (let j = 0; j < near.length; j++) {
    const px = X + (j % GW) * 8, py = Y + Math.floor(j / GW) * 8; let best = 1e9;
    for (const p of walk) { const d = (p.x - px) ** 2 + (p.y - py) ** 2; if (d < best) { best = d; near[j] = p.s; } }
  }
  const along = (x: number, y: number) => { const i = x >> 3, j = y >> 3, a = (x & 7) / 8, b = (y & 7) / 8, k = j * GW + i; return (near[k] * (1 - a) + near[k + 1] * a) * (1 - b) + (near[k + GW] * (1 - a) + near[k + GW + 1] * a) * b; };
  const over = (i: number) => rock[i] ? -inn[i] : air[i];

  // ── La silueta: el suelo, las bolsas y los tubos, fundidos ──
  const tubes = STUBS.filter(([b]) => b < size).map(([b, a, out, th]) => {
    const q = bags[b], ang = (m > 0 ? a : -Math.PI - a) + rr(-0.15, 0.15) + q.tilt, c = Math.cos(ang), s = Math.sin(ang), edge = 1 / Math.hypot(c / q.rx, s / q.ry), at = (k: number, w: number): P3 => [q.x + c * (edge + k), q.y + s * (edge + k), w];
    return tube([at(-24, th * 1.9), at(2, th * 1.05), at(out * 0.6, th * 0.78), at(out, th)], true);
  });
  tubes.push(tube(([[-116, -14, 18], [-118, 6, 16], [-118, 26, 24]] as P3[]).map(([s, up, w]) => { const q = spot(s, up); return [q.x, q.y, w]; }), false));
  const M = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, px = X + x, py = Y + y, a = px + (fbm(px / 24, py / 24, S) - 0.5) * 10, b = py + (fbm(px / 24 + 5, py / 24, S + 1) - 0.5) * 10;
    let d = 99;
    for (const q of bags) if (Math.abs(a - q.x) < q.rx + 20 && Math.abs(b - q.y) < q.ry + 20) d = smin(d, (Math.hypot((a - q.x) / q.rx, (b - q.y) / q.ry) - 1) * Math.min(q.rx, q.ry), 6);
    for (const f of tubes) d = smin(d, f(a, b), 11);
    M[i] = rock[i] ? Math.min(-inn[i], d) : smin(air[i], d, 7);
    if (!rock[i] && M[i] < 0 && d > 8) M[i] = 0.1;         // (lejos de las bolsas, el suelo se queda como está)
  }
  // Lo que queda hueco debajo de las bolsas se rellena, menos en la punta de abajo, que cuelga
  for (let x = 0; x < W; x++) {
    let inside = false, from = 0;                               // (from: dónde empieza el hueco)
    for (let y = 0; y < Math.min(H, top[x]); y++) {
      const i = y * W + x;
      if (M[i] < 0) { inside = true; from = y + 1; }
      else if (inside && top[x] - y < 95) {
        // (de lado hace cintura, y se abre al llegar al suelo: a plomo parecía cortado)
        const s = along(x, y), t = (y - from) / Math.max(1, top[x] - from), waist = 26 * Math.sin(Math.PI * Math.pow(t, 0.75)) + (fbm((X + x) / 18, (Y + y) / 18, S + 33) - 0.5) * 14 - 16 * t * t;
        if (s > s0 + 90 + waist && s < s1 - 40 - waist) M[i] = -1;
      }
    }
  }
  const E = r.depth((i) => M[i] < 0);
  // Cuánto se nota en el suelo de alrededor: se va apagando a escalones
  const I = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, px = X + x, py = Y + y;
    if (M[i] >= 0) continue;
    const al = sm(far, far - 34, Math.abs(along(x, y) - cs) + (fbm(px / 14, py / 14, S + 30) - 0.5) * 46) * sm(DEEP - 4, DEEP - 40, inn[i]);
    I[i] = over(i) > 1 ? 1 : Math.round(al * 4) / 4;
  }

  // ── Agujeros ──
  const holes = HOLES.filter(([b]) => b < size).map(([b, dx, up, rx, ry, a, may]) => { const k = rr(0.92, 1.1); return { x: bags[b].x + dx * m, y: bags[b].y - up, rx: rx * k, ry: ry * k, a: a * m, may, full: may && R() < 0.42 }; })
    .filter((q) => { const x = Math.round(q.x) - X, y = Math.round(q.y) - Y, i = y * W + x; return x > 0 && y > 0 && x < W && y < H && !rock[i] && air[i] > Math.min(q.rx, q.ry) * 0.7 && E[i] > Math.min(q.rx, q.ry) * 0.8 + 2; })
    .filter((q, n, list) => !list.slice(0, n).some((o) => Math.hypot(o.x - q.x, o.y - q.y) < Math.max(o.rx, o.ry) + Math.max(q.rx, q.ry) + 3));      // (si se pisan, el primero)
  if (!holes.some((q) => q.full)) { const q = holes.find((q) => q.may); if (q) q.full = true; }
  const A = new Float32Array(N).fill(1e3), which = new Int16Array(N).fill(-1);
  holes.forEach((q, n) => {
    const big = Math.max(q.rx, q.ry), c = Math.cos(q.a), s = Math.sin(q.a), cx = q.x - X, cy = q.y - Y, reach = big * 3 + 10;
    for (let y = Math.max(0, cy - reach | 0); y < Math.min(H, cy + reach); y++) for (let x = Math.max(0, cx - reach | 0); x < Math.min(W, cx + reach); x++) {
      const dx = x - cx, dy = y - cy, p = (Math.hypot((dx * c + dy * s) / q.rx, (-dx * s + dy * c) / q.ry) + (noise((X + x) / (big * 0.8), (Y + y) / (big * 0.8), S + 70) - 0.5) * 0.35 - 1) * big, i = y * W + x;
      if (p < A[i]) { A[i] = p; which[i] = n; }
    }
  });

  // ── Lo negro: el suelo de debajo, que sube entre las bolsas ──
  const dark = new Float32Array(N).fill(99), arcs = DARK.filter(([s]) => s < s1 - 60).map(([s, up, rx, ry]) => ({ ...spot(s, up), rx, ry }));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, px = X + x, py = Y + y; if (M[i] >= 0) continue;
    const a = px + (noise(px / 13, py / 13, S + 90) - 0.5) * 9, b = py + (noise(px / 13 + 9, py / 13, S + 91) - 0.5) * 9, s = along(x, y);
    let d = (over(i) + 14) * 0.85 + 26 * (sm(s0 + 124, s0 + 66, s) + sm(s1 - 84, s1 - 26, s));
    for (const q of arcs) d = smin(d, (Math.hypot((a - q.x) / q.rx, (b - q.y) / q.ry) - 1) * Math.min(q.rx, q.ry), 16);
    dark[i] = d;
  }
  for (let x = 0; x < W; x++) { let low = 99; for (let y = 0; y < H; y++) { const i = y * W + x; if (M[i] >= 0) { low = 99; continue; } low = Math.min(low, dark[i]); if (low < 14) dark[i] = Math.min(dark[i], low); } }

  // ── La altura: cada bolsa es una bola, con su surco donde toca a otra ──
  const Z = new Float32Array(N), seam = new Float32Array(N), line = new Float32Array(N), all = new Float32Array(N).fill(-1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (M[i] >= 0) continue;
    const px = X + x, py = Y + y, a = px + (fbm(px / 24, py / 24, S) - 0.5) * 10, b = py + (fbm(px / 24 + 5, py / 24, S + 1) - 0.5) * 10;
    let v = 0, v2 = 0;
    for (const q of bags) { const k = ((a - q.x) / (q.rx + 2)) ** 2 + ((b - q.y) / (q.ry + 2)) ** 2; if (k < 1) { const z = Math.sqrt(1 - k) * Math.min(q.rx, q.ry) * 0.9; if (z > v) { v2 = v; v = z; } else if (z > v2) v2 = z; } }
    seam[i] = v2 > 0 ? bell((v - v2) / 2.6) : 0;
    Z[i] = Math.max(v, Math.sqrt(1 - (1 - Math.min(E[i], PUFF) / PUFF) ** 2) * PUFF * 0.4) - seam[i] * 2.5;
  }
  const soft = r.blur(r.blur(Z, 3, all), 4, all), kind = new Uint8Array(N);       // kind: 1 agujero, 2 lleno
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (M[i] >= 0) continue;
    const px = X + x, py = Y + y, e = E[i], a = A[i];
    let z = mix(Z[i], soft[i], sm(1, 8, e)) + (fbm(px / 30, py / 30, S + 20) - 0.5) * 14 * sm(0, 14, e) * 0.57;
    // Pliegues: siguen el contorno y rodean los agujeros
    const f = Math.min(e, Math.max(a, 0) * 1.1 + 1), q = (f + (fbm(px / 34, py / 34, S + 41) - 0.5) * mix(6, 58, sm(4, 46, f))) / mix(4.6, 8.5, sm(4, 40, f)), rib = Math.pow(Math.sin(Math.PI * (q - Math.floor(q))), 0.7), am = mix(0.5, 1.25, noise(px / 21, py / 21, S + 43)) * 0.28;
    line[i] = (rib - 0.6) * am; z += rib * 3.1 * am * sm(0, 3, e);
    if (a < 0) {
      const h = holes[which[i]], w = Math.min(h.rx, h.ry), d = clamp(-a / w, 0, 1);
      kind[i] = h.full ? 2 : 1;
      if (h.full) { z += w * 0.46 * Math.sqrt(1 - (1 - d) ** 2) + (fbm(px / 9, py / 9, S + 150) - 0.5) * 3 - 1.5 * bell((a + 0.6) / 1.1); line[i] = -0.05 - 0.35 * bell((d - 0.12) / 0.16) - 0.9 * bell((a + 0.4) / 0.9); }
    } else if (a < 9) z += 2.2 * bell((a - 2.5) / 2.4);
    Z[i] = z;
  }

  // ── Color y relieve ──
  const flat = r.blur(Z, 6, all), color = new Uint8Array(N * 4), normal = new Uint8Array(N * 4), deep = new Uint8Array(N * 4), occ = new Uint8Array(N * 4), tiles = new Uint8Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, j = i * 4, px = X + x, py = Y + y;
    if (M[i] < 0 && !rock[i]) tiles[i] = 2;
    if (M[i] >= 0 || I[i] <= 0) continue;
    const k = kind[i], no = Z[i] - 0.6, f = I[i];
    deep[j] = Math.min(255, E[i] * 0.8); deep[j + 3] = 255;
    r.slope(i, x, y, (q) => M[q] < 0 ? Z[q] : no);
    let gx = k === 1 ? 0 : r.gx, gy = k === 1 ? 0 : r.gy; const l = Math.hypot(gx, gy); if (l > 1.5) { gx *= 1.5 / l; gy *= 1.5 / l; }
    const u = Math.hypot(gx, gy, 1);
    normal[j] = (-gx / u * 0.5 + 0.5) * 255; normal[j + 1] = (-gy / u * 0.5 + 0.5) * 255; normal[j + 2] = 203; normal[j + 3] = 255;
    color[j + 3] = f * 255;
    if (k === 1) {
      // La pared entra curvándose, con pliegues que la rodean, y se pierde en lo negro. La de abajo coge luz; la de arriba queda en sombra
      const h = holes[which[i]], w = Math.min(h.rx, h.ry), d = clamp(-A[i] / w, 0, 1), ux = (px - h.x) / h.rx, uy = (py - h.y) / h.ry, wob = fbm(px / 11, py / 11, S + 200) - 0.5;
      const fold = Math.sin((d * w + wob * 5) / 3.6 * Math.PI) * 0.75 * (1 - sm(0.3, 0.8, d));
      const lit = (4.6 * (1 - sm(-0.05, 0.78, d - 0.2 * uy + wob * 0.18)) + fold) * mix(0.3, 1, sm(-10, 24, dark[i]));        // (en lo oscuro del nido, también)
      const c = THROAT[clamp(Math.round(lit), 0, 5)], l = Math.hypot(ux * 0.7, uy * 0.7, 1);
      normal[j] = (-ux * 0.7 / l * 0.5 + 0.5) * 255; normal[j + 1] = (-uy * 0.7 / l * 0.5 + 0.5) * 255;
      color[j] = c[0] * f; color[j + 1] = c[1] * f; color[j + 2] = c[2] * f;
      continue;
    }
    const t = 2.05 + clamp((Z[i] - flat[i]) * 0.24, -1.5, 1.3) + line[i] * 1.15 + (fbm(px / 40, py / 40, S + 60) - 0.5) * 1.2 + 0.55 * bell((A[i] - 2) / 1.8);
    const tone = E[i] < 2.3 ? clamp(Math.round(3.6 - (r.gy > 0 ? 1.6 : 0)), 0, 4)
      : clamp(Math.round(t - 0.15 - seam[i] * 1.05 - sm(26, 70, E[i]) * 0.6 - sm(26, -6, dark[i] + (fbm(px / 16, py / 16, S + 97) - 0.5) * 14) * 1.6 + (k === 2 ? 0.25 : 0)), 0, 3);
    const lit = clamp(Math.ceil(sm(-34, 2, dark[i] + (fbm(x / 13, y / 13, S + 98) - 0.5) * 16) * 5) / 5, 0, 1), c = (k === 2 ? FULL : SKIN)[tone];
    color[j] = c[0] * 0.84 * lit * f; color[j + 1] = c[1] * 0.86 * lit * f; color[j + 2] = c[2] * 0.9 * lit * f;
  }

  // ── Lo que para la linterna (como las paredes de una casa cerrada: house/inside.ts) ──
  const gap = new Float32Array(N); for (let i = 0; i < N; i++) gap[i] = M[i] < 0 ? 0 : 1e4;
  chamfer(gap, W, H, true);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, j = i * 4, dep = -over(i), f = Math.min(1, Math.min(x, W - 1 - x, y, H - 1 - y) / 24);
    occ[j] = fieldByte(M[i] < 0 ? -E[i] + 0.5 : gap[i] - 0.5) * f;
    occ[j + 1] = fieldByte(tiles[i] ? Math.max(dep, Math.min(E[i], 24) + 1) : dep) * f;
    occ[j + 2] = clamp(sandAt(X + (x & ~3), Y + (y & ~3)), 0, 1) * 255 * f; occ[j + 3] = 255 * f;
  }

  // ── Por dónde entran y salen: los agujeros vacíos grandes, hacia el lado que esté más libre ──
  const doors: NestHole[] = [], small: NestHole[] = [];            // (small: por los que solo caben las crías)
  holes.forEach((q, n) => {
    if (q.full) return;
    const tight = Math.min(q.rx, q.ry) < 10.5;
    const rows: number[] = []; let ax = 0, ay = 0, count = 0;
    for (let y = Math.max(0, q.y - Y - 40 | 0); y < Math.min(H, q.y - Y + 40); y++) for (let x = Math.max(0, q.x - X - 40 | 0); x < Math.min(W, q.x - X + 40);) {
      const is = (c: number) => c < W && kind[y * W + c] === 1 && which[y * W + c] === n;
      if (!is(x)) { x++; continue; }
      const from = x; while (is(x)) { ax += x; ay += y; count++; x++; }
      rows.push(Y + y, X + from, X + x);
    }
    if (count < (tight ? 50 : 200)) return;
    const cx = X + ax / count, cy = Y + ay / count;
    if (tight) { small.push({ x: cx, y: cy, r: Math.min(q.rx, q.ry), rows, dx: 0, dy: -1 }); return; }
    const a = rr(0.35, 0.65);
    const free = (d: number) => { for (let k = 12; k <= 84; k += 8) for (const o of [-14, 0, 24]) if (rockAt(cx + d * Math.cos(a) * k, cy - Math.sin(a) * k + o)) return false; return true; };
    const side = R() < 0.5 ? 1 : -1, d = free(side) ? side : free(-side) ? -side : 0;
    if (d) doors.push({ x: cx, y: cy, r: Math.min(q.rx, q.ry), rows, dx: d * Math.cos(a), dy: -Math.sin(a) });
  });
  return { deep, color, normal, occ, tiles, w: W, h: H, x: X, y: Y, x0: Math.min(...ground.map((p) => p.x)), x1: Math.max(...ground.map((p) => p.x)), holes: doors, small, full: holes.filter((q) => q.full).map((q) => ({ x: q.x, y: q.y, r: (q.rx + q.ry) / 2 })) };
}
