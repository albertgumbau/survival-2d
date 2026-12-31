import { chamfer } from '../../util/chamfer';
import { clamp, mix, smoothstep as sm } from '../../util/math';
import { mulberry32 } from '../../util/random';
import { FbmGrid, Grid, fbm, noise } from '../../entities/house/noise';
import { GEN_STEP as C } from '../../config';

// La forma de una zona arruinada, para que el generador la haga terreno: tres moles de roca plantadas en el suelo, con un túnel cada una y
// chimeneas para subir; losas que nacen de las paredes (lo que se atraviesa y se baja con la S); y detrás, la pared de unas ruinas enormes.
// La silueta sale de una hecha a mano (OUTLINE), partida en tres trozos que cambian de orden, de lado y de tamaño.
// Todo son distancias en px, en una rejilla con las mismas muestras que el terreno.

type P = [number, number];
const OUTLINE: P[] = [[9,244],[11,239],[18,234],[30,231],[37,226],[39,212],[48,201],[48,188],[44,182],[44,168],[54,161],[54,150],[57,147],[58,136],[75,136],[78,141],[87,141],[99,137],[104,126],[103,115],[108,109],[108,100],[111,97],[130,96],[142,110],[145,110],[147,107],[153,107],[157,100],[174,94],[174,74],[165,73],[156,64],[148,68],[148,59],[145,58],[142,52],[134,52],[129,43],[121,41],[119,30],[176,30],[186,40],[208,40],[215,43],[216,48],[229,46],[232,49],[233,70],[229,75],[227,86],[222,92],[222,111],[214,120],[215,133],[209,140],[206,153],[213,160],[215,169],[233,173],[248,181],[250,186],
  [253,185],[258,176],[258,154],[264,149],[265,123],[256,112],[254,98],[257,95],[267,93],[271,32],[283,33],[283,47],[292,52],[296,70],[305,70],[307,72],[313,89],[322,91],[323,94],[361,94],[369,96],[372,93],[377,93],[383,99],[383,106],[374,111],[376,130],[368,138],[369,149],[372,153],[372,165],[368,174],[348,172],[343,184],[346,198],[337,203],[340,216],[347,217],[361,226],
  [391,226],[401,218],[415,218],[417,201],[420,195],[432,195],[440,203],[440,206],[450,206],[452,194],[457,190],[462,190],[465,184],[479,184],[482,188],[485,188],[488,182],[495,181],[495,176],[498,173],[521,160],[522,147],[528,136],[546,135],[548,137],[549,198],[551,199],[551,206],[557,212],[557,244]];
const PIECES = [[0, 62], [61, 101], [100, OUTLINE.length]].map(([a, b]) => { const p = OUTLINE.slice(a, b), x0 = Math.min(...p.map((q) => q[0])); return { w: Math.max(...p.map((q) => q[0])) - x0, pts: p.map(([x, y]): P => [x - x0, 244 - y]) }; });
/** Lo que asoma por detrás: el gancho y la aguja de la misma silueta. Su pie va escondido tras la mole */
const SPURS = [[27, 53], [66, 80]].map(([a, b]) => { const p = OUTLINE.slice(a, b), x0 = Math.min(...p.map((q) => q[0])), low = Math.max(...p.map((q) => q[1])), foot = [p[0][0], p[p.length - 1][0]].map((x) => x - x0); return { foot, pts: p.map(([x, y]): P => [x - x0, low - y]) }; });
// La corona, calcada de su dibujo: x desde el tronco e y desde el suelo. Un tronco de fondo que se abre en brazos por encima de las moles...
const TREE: P[][] = [
  [[-80, 330], [-67, 327], [-23, 329], [-23, 316], [-34, 302], [-31, 275], [-33, 272], [-40, 274], [-51, 274], [-60, 282], [-65, 282], [-76, 298], [-85, 295], [-87, 299], [-93, 300], [-97, 293], [-108, 293], [-102, 304], [-88, 316], [-88, 326]],
  [[-104, 240], [-92, 237], [-91, 222], [-85, 216], [-85, 207], [-98, 212], [-108, 213], [-109, 226], [-120, 237]],
  [[-15, 240], [-2, 239], [0, 233], [11, 224], [11, 219], [27, 217], [27, 212], [17, 209], [16, 200], [0, 191], [-1, 183], [8, 172], [6, 155], [15, 150], [19, 142], [0, 142], [-2, 139], [13, 131], [28, 132], [32, 127], [28, 109], [32, 107], [26, 107], [21, 103], [23, 101], [17, 100], [17, 89], [6, 85], [9, 80], [4, 75], [-5, 74], [-3, 84], [-11, 97], [-8, 107], [-20, 121], [-30, 125], [-38, 137], [-43, 137], [-51, 130], [-73, 124], [-86, 127], [-100, 117], [-100, 110], [-125, 112], [-135, 98], [-152, 92], [-153, 109], [-144, 117], [-143, 129], [-138, 138], [-128, 141], [-123, 147], [-109, 147], [-90, 154], [-85, 169], [-76, 175], [-70, 186], [-65, 181], [-51, 179], [-46, 194], [-15, 204], [-13, 207], [-16, 210], [-35, 209], [-33, 226], [-29, 229], [-20, 228]],
  [[64, 250], [89, 250], [93, 239], [82, 225], [82, 219], [71, 224], [52, 224], [28, 225], [30, 238], [23, 245], [59, 246]],
  [[123, 204], [130, 195], [136, 195], [143, 186], [148, 185], [152, 178], [127, 175], [124, 171], [98, 171], [105, 186], [116, 191]],
  [[-11, 98], [46, 108], [45, 53], [37, 26], [46, -42], [-34, -42], [-30, 26], [-14, 63]],
];
// ... y tres peñascos colgados de él, de más bajo a más alto, con la cima llana y la panza en punta
const CRAGS: P[][] = [
  [[-43, 136], [-38, 136], [-31, 125], [-20, 120], [-17, 113], [-9, 107], [-12, 97], [-4, 84], [-6, 73], [0, 71], [0, 65], [-28, 52], [-32, 37], [-41, 48], [-57, 46], [-69, 55], [-64, 58], [-71, 70], [-79, 77], [-96, 81], [-99, 92], [-110, 100], [-110, 104], [-101, 108], [-99, 117], [-86, 126], [-73, 123], [-48, 129]],
  [[35, 225], [71, 223], [91, 214], [119, 214], [124, 211], [118, 194], [104, 186], [97, 169], [87, 159], [81, 142], [80, 125], [67, 125], [55, 111], [53, 99], [44, 97], [40, 115], [32, 121], [33, 127], [21, 137], [18, 148], [7, 155], [9, 172], [0, 180], [1, 191], [16, 199], [18, 209], [28, 212], [28, 224]],
  [[-93, 299], [-87, 298], [-85, 294], [-76, 297], [-65, 281], [-60, 281], [-51, 273], [-35, 273], [-31, 269], [-8, 267], [-19, 248], [-19, 230], [-29, 230], [-35, 224], [-38, 198], [-47, 194], [-51, 180], [-65, 182], [-70, 192], [-84, 205], [-84, 216], [-90, 222], [-91, 237], [-103, 241], [-119, 239], [-120, 249], [-130, 259], [-138, 262], [-141, 278], [-154, 288], [-152, 291], [-132, 290], [-127, 293], [-97, 292]],
];
const CROWN = 1.72, LIFT = 44;           // px por px del dibujo, y lo que se sube para pasar por debajo
const GAP = 350;                         // lo ancho que es el pozo de la corona
const WIDE = 2.8, TALL = 2.15;           // px por px de la silueta
const SIDE = 250;                        // lo que sigue la gravilla a cada lado, hasta perderse en el terreno
const PIT = 124;                         // lo ancho que es un pozo
const UP = 700, DOWN = 60;               // lo que se mira por encima y por debajo del suelo
const PLATE = 190;                       // lo grande que es una chapa de óxido
const SLAP = 150;                        // y un trozo de cemento
const THICK = 14;                        // el grosor de una losa, parejo de la punta a la pared
const CRUMB = 260;                       // trozos de mole de menos de tantas muestras, fuera

export class WreckShape {
  constructor(readonly x0: number, readonly y0: number, readonly w: number, readonly h: number, private near: Float32Array, private slab: Float32Array, private far: Float32Array, private plate: Float32Array, private coat: Float32Array,
    private skin: (x: number, y: number) => number) {}

  private at(f: Float32Array, x: number, y: number, out: number) { const i = Math.round((x - this.x0) / C), j = Math.round((y - this.y0) / C); return i < 0 || j < 0 || i >= this.w || j >= this.h ? out : f[j * this.w + i]; }
  has(x: number) { return x >= this.x0 && x < this.x0 + this.w * C; }
  /** Lo lejos que está la roca de las moles y los derrumbes (< 0 = dentro) */
  rock(x: number, y: number) { return this.at(this.near, x, y, 60); }
  /** Y las losas */
  ledge(x: number, y: number) { return this.at(this.slab, x, y, 60); }
  /** La pared de fondo (> 0 = dentro) */
  wall(x: number, y: number) { return this.at(this.far, x, y, -99); }
  /** Óxido (0..1, 0.5 = borde de una chapa) */
  rust(x: number, y: number) { return clamp(0.5 + this.at(this.plate, x, y, -99) / 24, 0, 1); }
  /** Cemento (0..1, 0.5 = canto de un trozo; cambia 1 cada 48 px) */
  mortar(x: number, y: number) { return clamp(0.5 + this.at(this.coat, x, y, -99) / 48, 0, 1); }
  /** Gravilla del suelo (0..1) */
  gravel(x: number, y: number) { return this.has(x) ? this.skin(x - this.x0, y - this.y0) : 0; }
}

const BODY = 13, HOP = 13;               // (en muestras) lo alto que es un cuerpo y lo que sube de un salto

/** ¿Se cruza la zona andando y saltando en los dos sentidos, y se llega a lo más alto? Un cuerpo de 3 muestras de ancho que lo recorre todo */
function passable(rock: Uint8Array, slab: Float32Array, w: number, h: number): boolean {
  const N = w * h, free = new Uint8Array(N), rest = new Uint8Array(N), run = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) run[x] = rock[y * w + x] ? 0 : run[x] + 1;
    if (y >= BODY) for (let x = 1; x < w - 1; x++) free[y * w + x] = Math.min(run[x - 1], run[x], run[x + 1]) >= BODY ? 1 : 0;
  }
  const lip = (i: number) => slab[i] < 0 && slab[i - w] >= 0;
  for (let i = w; i < N - w; i++) if (free[i]) rest[i] = !free[i + w] || lip(i + w - 1) || lip(i + w) || lip(i + w + 1) ? 1 : 0;
  let peak = 0; while (peak < N && !rock[peak]) peak++;
  const walk = (from: number, to: number) => {
    let i = (h - 2) * w + from; while (i > 0 && !free[i]) i -= w;
    const best = new Int8Array(N).fill(-1), S = [i, 0]; let side = false, high = N;
    while (S.length) {
      const up = S.pop()!, k = S.pop()!; if (best[k] >= up) continue;
      best[k] = up; high = Math.min(high, k); if (k % w === to) side = true;
      const on = rest[k] === 1, u = on ? HOP : up, go = (q: number, v: number) => { if (q >= w && q < N - w && free[q] && best[q] < v) S.push(q, v); };
      if (on || u > 0) { go(k - 1, u); go(k + 1, u); }
      go(k + w, 0); go(k + w - 1, 0); go(k + w + 1, 0);
      if (u > 0) { go(k - w, u - 1); go(k - w - 1, u - 1); go(k - w + 1, u - 1); }
    }
    return side && high / w < peak / w + 1;
  };
  return walk(3, w - 4) && walk(w - 4, 3);
}

export function buildWreck(ground: (x: number) => number, from: number, seed: number, tries = 10): WreckShape {
  const R = mulberry32(seed), X = Math.floor(from / C) * C, W = Math.floor((1760 + SIDE * 2 + R() * 230) / C) * C, S = 1 + seed % 9973, rr = (R(), (a: number, b: number) => a + (b - a) * R()), order = [0, 1, 2]; for (const k of [2, 1]) { const j = Math.floor(R() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
  const G = Float64Array.from({ length: W }, (_, x) => ground(X + x)), g = G.map((v, x) => { let s = 0, n = 0; for (let k = -110; k <= 110; k += 5) { s += G[clamp(x + k, 0, W - 1)]; n++; } return mix(v, s / n, sm(0, 130, Math.min(x, W - 1 - x))); });
  const Y = Math.floor((Math.min(...g) - UP) / C) * C, H = Math.ceil((Math.max(...G) + DOWN - Y) / C) * C, w = W / C, h = H / C, N = w * h;
  const at = (M: Uint8Array, x: number, y: number) => M[clamp(Math.round(y / C), 0, h - 1) * w + clamp(Math.round(x / C), 0, w - 1)] === 1;

  // ── Las moles: trozos de la silueta, pintados en su plano ──
  const stamp = (M: Uint8Array, n: number, cx: number, kx: number, ky: number, back: boolean) => {
    const q = PIECES[n], x0 = cx - q.w * kx / 2, foot = g[clamp(Math.round(cx), 0, W - 1)] - Y + 8, pts = q.pts.map(([x, u]): P => [x0 + (back ? q.w - x : x) * kx, foot - u * ky]);
    pts.push([pts[pts.length - 1][0], H + 50], [pts[0][0], H + 50]); fill(M, pts);
    return { x0, x1: x0 + q.w * kx, foot, top: foot - Math.max(...q.pts.map((p) => p[1])) * ky };
  };
  const fill = (M: Uint8Array, pts: P[]) => {
    for (let r = 0; r < h; r++) {
      const y = r * C, xs: number[] = []; for (let k = 0; k < pts.length; k++) { const [ax, ay] = pts[k], [bx, by] = pts[(k + 1) % pts.length]; if (ay <= y !== by <= y) xs.push(ax + (y - ay) / (by - ay) * (bx - ax)); }
      xs.sort((a, b) => a - b); for (let k = 0; k + 1 < xs.length; k += 2) for (let c = Math.max(0, Math.ceil(xs[k] / C)); c < Math.min(w, xs[k + 1] / C); c++) M[r * w + c] = 1;
    }
  };
  const nearM = new Uint8Array(N), farM = new Uint8Array(N), sizes = order.map(() => rr(0.9, 1.12)), total = order.reduce((a, n, k) => a + PIECES[n].w * WIDE * sizes[k], 0), room = (W - SIDE * 2 - PIT - GAP) / total;
  const high = (k: number) => Math.max(...PIECES[order[k]].pts.map((p) => p[1])), hub = high(0) > high(2) ? 0 : 1;      // (el pozo de la corona, entre las dos más altas)
  let at_ = SIDE; const near = order.map((n, k) => { const l = PIECES[n].w * WIDE * sizes[k] * room, q = stamp(nearM, n, at_ + l / 2, l / PIECES[n].w, TALL * rr(0.88, 1.1), R() < 0.5); at_ += l + (k === hub ? GAP : PIT); return q; });
  const inM = (x: number, y: number) => x > 0 && x < W && y > 0 && y < H && at(nearM, x, y);
  const land = (x: number) => g[clamp(Math.round(x), 0, W - 1)] - Y;
  const crest = (x: number) => { for (let y = 0; y < H; y += C) if (at(nearM, x, y)) return y; return H; };
  // ── Cómo se cruza y se sube. Cada mole tiene un túnel de lado a lado, a media altura; a su boca se llega por un talud de escombro echado contra
  // la pared. En los pozos, de ahí para arriba, salientes que nacen de una pared y de la otra, por turnos, con la panza curva y el centro libre ──
  const heaps: { x: number; h: number; l: number }[] = [];
  /** Saliente: arraigado en `root`, con la punta en `tip`, lo de arriba en `y`, y lo que baja la panza junto a la raíz */
  const horns: { root: number; tip: number; y: number; h: number }[] = [];
  /** Las bocas de cada mole: [izquierda, derecha] */
  const mouths = near.map((q) => [0, 1].map((e): P => {
    const up = rr(44, 96), d = e ? -1 : 1; let x = e ? q.x1 + 10 : q.x0 - 10, y = land(x) - up; while (!inM(x, y) && x > q.x0 - 20 && x < q.x1 + 20) x += d;
    y = land(x) - up; heaps.push({ x: x + d * 12, h: up + 3, l: up * rr(1.35, 1.75) }); return [x, y];
  }));
  const pits: { x: number; a: number; b: number; top: number }[] = [];
  for (let n = 0; n < 2; n++) {
    const A = mouths[n][1], B = mouths[n + 1][0], c = (near[n].x1 + near[n + 1].x0) / 2, wall = (y: number, d: number) => { for (let k = 20; k < 150; k++) if (inM(c + d * k, y)) return k; return 0; };
    let y = Math.min(A[1], B[1]), side = A[1] < B[1] ? 1 : -1, a = 60, b = 60;
    for (let k = 0; k < 12; k++) {
      const v = y - rr(44, 49), l = wall(v, -1), q = wall(v, 1); if (!l || !q) break;
      y = v; a = l; b = q; const low = (side < 0 ? A : B)[1] - y; horns.push({ root: c + side * ((side < 0 ? l : q) + 26), tip: c + side * rr(20, 27), y, h: low < 125 ? 5 : rr(26, 46) }); side = -side;
    }
    pits.push({ x: c, a, b, top: y });
  }
  // Al fondo de los pozos, un muro roto que no llega arriba
  farM.set(nearM);
  for (const [n, q] of pits.entries()) { if (n === hub) continue; const tall = land(q.x) - q.top; for (let x = Math.round((q.x - q.a - 20) / C) * C; x < q.x + q.b + 20; x += C) { const e = q.top + tall * (0.12 + 0.75 * fbm((X + x) / 60, 3, S + 40)); for (let r = Math.max(0, Math.round(e / C)); r < h; r++) farM[r * w + x / C] = 1; } }
  // El fondo: uno o dos salientes que asoman por detrás de la mole, arraigados en ella
  const line = Array.from({ length: w }, (_, c) => crest(c * C)), tops = Array.from({ length: W }, (_, x) => line[(x / C) | 0]), dips: number[] = [];
  const dip = (x: number) => { let l = H, q = H; for (let v = 20; v <= 260; v += 6) { l = Math.min(l, tops[Math.max(0, x - v)]); q = Math.min(q, tops[Math.min(W - 1, x + v)]); } return tops[x] - Math.max(l, q) * 0.6 - Math.min(l, q) * 0.4; };
  for (let n = 0; n < 2; n++) {
    let x = 0, best = 70; for (let t = 0; t < 70; t++) { const c = Math.round(rr(SIDE + 95, W - SIDE - 95)), v = dip(c); if (v > best && tops[c] < g[c] - Y - 60 && dips.every((o) => Math.abs(o - c) > 380)) { best = v; x = c; } }
    if (!x) break; dips.push(x);
    const q = SPURS[(n + (seed & 1)) % 2], tall = Math.max(...q.pts.map((p) => p[1])), k = clamp((best + rr(30, 90)) / tall, 1.3, 2.5), back = R() < 0.5, wide = Math.max(...q.pts.map((p) => p[0])), X0 = (v: number) => (back ? wide - v : v) * k, mid = (X0(q.foot[0]) + X0(q.foot[1])) / 2, low = tops[x] + 12;
    const pts = q.pts.map(([px, u]): P => [x + X0(px) - mid, low - u * k]), z = pts.length - 1, out = Math.sign(pts[z][0] - pts[0][0]) * 34; pts.push([pts[z][0] + out * 0.4, low + 60], [x + rr(-20, 20), low + 150], [pts[0][0] - out * 0.4, low + 50]); fill(farM, pts);
  }
  /** Una cavidad: varios huecos comidos que se juntan, torcidos, cada uno a su aire */
  const cavity = (x: number, y: number, a: number) => { const t = rr(-0.9, 0.9); return Array.from({ length: 3 }, (_, k) => ({ x: x + Math.cos(t) * (k - 1) * a * 0.9 + rr(-8, 8), y: y + Math.sin(t) * (k - 1) * a * 0.9 + rr(-8, 8), a: a * rr(0.5, 1), b: a * rr(0.6, 1.25) })); };
  const dig = (M: Uint8Array, many: number, size: P) => {
    const o: ReturnType<typeof cavity> = [];
    for (let t = 0; t < 90 && many > 0; t++) { const x = rr(SIDE, W - SIDE), y = rr(near[0].foot - 400, near[0].foot - 40), a = rr(...size), pad = a * 1.8 + 24; if ([[0, 0], [pad, 0], [-pad, 0], [0, -pad], [pad * 0.7, -pad * 0.7], [-pad * 0.7, -pad * 0.7]].some(([dx, dy]) => !at(M, x + dx, y + dy)) || o.some((q) => Math.hypot(q.x - x, q.y - y) < 150)) continue; o.push(...cavity(x, y, a)); many--; }
    return (x: number, y: number) => o.some((q) => { const dx = (x - q.x) / q.a, dy = (y - q.y) / q.b; return Math.abs(dx) < 2 && Math.abs(dy) < 2 && Math.hypot(dx, dy) + (fbm((X + x) / 24, (Y + y) / 24, S + 70) - 0.5) * 1.4 < 0.95; });
  };
  const gash = dig(nearM, 2, [22, 36]);

  // Y una chimenea por mole, del túnel a la cima, donde arriba hay sitio para estar de pie: un montón debajo, y salientes de pared a pared
  const flues: { x: number; y0: number; y1: number; w: number }[] = [];
  const floorAt = (n: number, x: number) => { const [[ax, ay], [bx, by]] = mouths[n], c = clamp((x - ax) / (bx - ax), 0, 1); return mix(ay, by, sm(0.1, 0.9, c)) + (fbm((X + x) / 60, n, S + 71) - 0.5) * 46 * Math.sin(c * Math.PI); };
  near.forEach((q, n) => {
    let best = 0, at = 0, w = 54; for (let t = 0; t < 120; t++) {
      if (t === 60) { if (at) break; w = 43; }                                             // (si no cabe, más estrecha)
      const x = Math.round(rr(q.x0 + w + 40, q.x1 - w - 40)), low = floorAt(n, x), tops = [-60, -30, 0, 30, 60].map((d) => crest(x + d)), hi = Math.max(...tops), lo = Math.min(...tops); if (hi - lo > 70 || low - hi < 118) continue;
      let ok = true; for (let y = hi + 8; y < low - 95 && ok; y += 8) for (const d of [-w - 28, -40, 0, 40, w + 28]) if (y > crest(x + d) + 4 ? !inM(x + d, y) || gash(x + d, y) : Math.abs(d) < w + 20 && y > hi + 40) { ok = false; break; }
      if (!ok) continue; const v = low - hi + rr(0, 60); if (v > best) { best = v; at = x; }
    }
    if (!at) return;
    const low = floorAt(n, at), lump = land(at) - low + rr(40, 46); heaps.push({ x: at, h: lump + 4, l: Math.max(96, lump * 1.35) });
    let y = low - 42, side = R() < 0.5 ? 1 : -1; const top = Math.min(crest(at - 58), crest(at + 58));
    for (let k = 0; k < 14 && y - top > 40; k++) { y -= rr(44, 48); if (y < top + 8) break; horns.push({ root: at + side * (w + 28), tip: at + side * rr(6, w - 34), y, h: k ? rr(24, 44) : 6 }); side = -side; }
    flues.push({ x: at, y0: low - 60, y1: Math.min(...[-60, -30, 0, 30, 60].map((d) => crest(at + d))) - 20, w });
  });
  if (!flues.length && tries) return buildWreck(ground, from, seed + 7919, tries - 1);      // (sin ninguna, no hay por dónde subir: se prueba otra forma)
  // ── La corona: por encima de todo, plantada en el pozo ancho. Se sube de peñasco en peñasco por losas que salen de sus costados ──
  {
    const f = R() < 0.5 ? 1 : -1, l = near[hub].x1, r = near[hub + 1].x0, cx = f > 0 ? mix(l, r, 0.57) : mix(l, r, 0.43), foot = Math.min(land(cx - 60), land(cx), land(cx + 60)), wide = CROWN * rr(0.96, 1.08);
    // (que asome siempre por encima de las moles, aunque el pozo quede hondo)
    const lift = clamp(foot - 330 * CROWN - Math.min(near[hub].top, near[hub + 1].top) + 90, LIFT, 190);
    const X_ = (x: number) => cx + f * x * wide, Y_ = (u: number) => foot - lift - u * CROWN, put = (M: Uint8Array, P: P[]) => fill(M, P.map(([x, u]) => [X_(x), u < 0 ? foot + 60 : Y_(u)]));
    // (un brazo que casi toca su mole se mete en ella; si queda lejos acaba en punta: estirado era una viga)
    const reach = (x: number, u: number) => { let k = X_(x); const d = Math.sign(k - cx); for (let n = 0; n < 60; n += C) if (inM(k + d * n, Y_(u))) return f * (k + d * (n + 24) - cx) / wide; return x; };
    const arms = TREE.map((P) => P.map(([x, u]): P => (x < -140 && u < 120 || x > 145 ? [reach(x, u), u] : [x, u])));
    const crag = new Uint8Array(N); for (const P of CRAGS) { put(crag, P); put(nearM, P); put(farM, P); }
    // (con 12 px de más: los picos de detrás se quedaban sueltos, con una rendija de cielo hasta su peñasco)
    const back = new Uint8Array(N); for (const P of arms) put(back, P);
    for (let r = 3; r < h - 3; r++) for (let c = 3; c < w - 3; c++) if (back[r * w + c]) for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) if (a * a + b * b < 12) farM[(r + b) * w + c + a] = 1;
    /** El canto de lo que hay en M yendo de x hacia el lado d, a la altura y */
    const edge = (M: Uint8Array, x: number, y: number, d: number, on: boolean, far: number) => { for (let k = 0; k < far; k += C) if (at(M, x + d * k, y) === on) return x + d * k; return NaN; };
    const lay = (x: number, d: number, y: number, long: number) => { if (!Number.isNaN(x)) horns.push({ root: x - d * 26, tip: x + d * long, y, h: rr(34, 52) }); };
    const top = CRAGS.map((P) => Y_(Math.max(...P.map((p) => p[1])))), mid = CRAGS.map((P) => X_((Math.min(...P.map((p) => p[0])) + Math.max(...P.map((p) => p[0]))) / 2));
    /** Las alturas de los peldaños entre dos suelos: los justos para llegar de salto en salto, ni uno más */
    const steps = (low: number, high: number) => { const n = Math.ceil((low - high - 6) / 51); return Array.from({ length: Math.max(0, n - 1) }, (_, k) => low - (low - high) * (k + 1) / n); };
    /** Lo que asoma cada peldaño: el de abajo más, como una escalera rota */
    const jut = (k: number) => Math.max(52, 86 - k * 22) + rr(-5, 5);
    // Del suelo al primero: un derrumbe al pie del tronco, por el lado de dentro, y de ahí losas que nacen del peñasco
    const pile = Math.min(150, foot - top[0] - 130); heaps.push({ x: X_(46), h: pile, l: pile * 1.4 });
    for (const [k, y] of steps(foot - pile, top[0]).entries()) { const own = edge(crag, X_(70), y, -f, true, 190); if (!Number.isNaN(own)) lay(own, f, y, jut(k)); }
    // Y de cada uno al siguiente, por el costado que mira al de antes
    for (const [n, d] of [[1, -f], [2, f]] as const) for (const [k, y] of steps(top[n - 1], top[n]).entries()) lay(edge(crag, mid[n], y + 8, d, false, 260), d, y, jut(k));
  }
  // Del fondo, fuera lo que sea más fino que un brazo (vigas y tiras sueltas)
  {
    const R = 5, grow = (M: Uint8Array, v: number) => { const o = M.slice(); for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (M[r * w + c] === v && ((c && M[r * w + c - 1] !== v) || (c < w - 1 && M[r * w + c + 1] !== v) || (r && M[(r - 1) * w + c] !== v) || (r < h - 1 && M[(r + 1) * w + c] !== v))) for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) if (a * a + b * b <= R * R + 2 && c + a >= 0 && c + a < w && r + b >= 0 && r + b < h) o[(r + b) * w + c + a] = v; return o; };
    farM.set(grow(grow(farM, 0), 1));
  }

  const flue = (x: number, y: number) => flues.some((q) => y < q.y0 && y > q.y1 && Math.abs(x - q.x - (fbm((Y + y) / 70, q.x, S + 75) - 0.5) * 26) < q.w + (fbm((X + x) / 30, (Y + y) / 30, S + 76) - 0.5) * 18);
  /** Las losas: lo de arriba de cada saliente, y dentro (< 0) o lejos de ellas, en px. Son lajas finas y llanas, con un refuerzo corto donde se clavan en la pared: con la panza en cuña parecían triángulos */
  const lip = (q: typeof horns[number], x: number) => { const t = (x - q.tip) / (q.root - q.tip); return q.y - t * 2 + (fbm((X + x) / 26, q.y, S + 33) - 0.5) * 3; };
  const ledge = (x: number, y: number) => {
    let v = 60;
    for (const q of horns) {
      const a = Math.min(q.root, q.tip), b = Math.max(q.root, q.tip); if (x < a - 60 || x > b + 60 || Math.abs(y - q.y) > 110) continue;
      const u = y - lip(q, x), low = THICK + q.h * 0.3 * sm(46, 20, Math.abs(x - q.root)) + (fbm((X + x) / 15, q.y, S + 31) - 0.5) * 5;
      const nose = u * 0.35 + (fbm((X + q.tip) / 9, (Y + y) / 7, S + 32) - 0.5) * 9;      // (la punta, partida casi a plomo: afilada era un pincho y redonda, un dedo)
      v = Math.min(v, Math.max(-u, u - low, (q.tip < q.root ? q.tip - x : x - q.tip) + nose, q.tip < q.root ? x - b : a - x));
    }
    return v;
  };
  /** Los túneles: suelo que ondula de boca a boca y baja en rampa al salir (si no, acababa en un escalón), y el techo más alto por el medio */
  const hollow = (x: number, y: number) => flue(x, y) || mouths.some(([[ax], [bx]], n) => {
    if (x < Math.min(ax - 60, near[n].x0 - 40) || x > Math.max(bx + 60, near[n].x1 + 40)) return false;      // (de lado a lado de la mole, con su pie: que no tape la boca)
    const m = Math.sin(clamp((x - ax) / (bx - ax), 0, 1) * Math.PI), ramp = Math.max(0, ax + 50 - x, x - bx + 50) * 0.75, up = Math.min(floorAt(n, x) + ramp, land(x) - Math.max(0, mound[clamp(x | 0, 0, W - 1)]) + 6) - y, by = flues.reduce((v, q) => Math.min(v, sm(60, 150, Math.abs(x - q.x))), 1);      // (el techo baja junto a la chimenea)
    return up > 0 && up < 82 + ramp + m * (16 + 70 * fbm((X + x) / 70, n + 9, S + 73)) * by + (fbm((X + x) / 26, 9, S + 72) - 0.5) * 12;
  });
  // El derrumbe
  const mound = Float32Array.from({ length: W }, (_, x) => { let v = -99; for (const q of heaps) { const t = (Math.hypot((x - q.x) / q.l, 0.16) - 0.16) / 0.853; if (t < 1) v = Math.max(v, q.h * (1 - t) ** 1.12 - 4 + (fbm((X + x) / 34, 6, S + 8) - 0.5) * 22 * (1 - t) + (noise((X + x) / 9, 2, S + 9) - 0.5) * 4); } return v; });

  // Ruidos por columnas y filas de la rejilla (house/noise.ts): dan lo mismo que fbm y noise, sin repetir la cuenta en cada muestra
  const lattice = (ax: (v: number) => number, ay: (v: number) => number, k: number) => new Grid((c) => ax(X + c * C), (q) => ay(Y + q * C), S + k, w, h);
  const cloud = (ax: (v: number) => number, ay: (v: number) => number, k: number) => new FbmGrid((c) => ax(X + c * C), (q) => ay(Y + q * C), S + k, w, h);
  const slide = (d: number, o = 0) => (v: number) => v / d + o, even = (d: number) => [(v: number) => v / d, (v: number) => v / d] as const;
  // Lo que se tuerce cada muestra (la mole y el fondo, igual)
  const bentX = new Float64Array(N), bentY = new Float64Array(N);
  {
    const a = cloud(...even(70), 7), b = lattice(...even(13), 2), d = cloud(slide(60, 9), slide(60), 7);
    for (let q = 0; q < h; q++) for (let c = 0; c < w; c++) { bentX[q * w + c] = clamp(c * C + (a.at(c, q) - 0.5) * 22 + (b.at(c, q) - 0.5) * 5, 0, W - 1); bentY[q * w + c] = q * C - (d.at(c, q) - 0.5) * 10; }
  }
  const field = (on: (x: number, y: number) => boolean, tidy: (M: Uint8Array) => void) => {
    const M = new Uint8Array(N), A = new Float32Array(N), B = new Float32Array(N);
    for (let i = 0; i < N; i++) M[i] = on(bentX[i], bentY[i]) ? 1 : 0;
    tidy(M);
    for (let i = 0; i < N; i++) { A[i] = M[i] ? 0 : 1e4; B[i] = M[i] ? 1e4 : 0; }
    chamfer(A, w, h, true); chamfer(B, w, h, true);
    for (let i = 0; i < N; i++) A[i] = clamp((M[i] ? 0.5 - B[i] : A[i] - 0.5) * C, -99, 60);
    return A;
  };
  const spread = (M: Uint8Array, start: number[], held: Uint8Array) => { const o = start.filter((i) => M[i] && !held[i]); for (const i of o) held[i] = 1; for (let n = 0; n < o.length; n++) { const i = o[n], c = i % w; for (const k of [c ? i - 1 : -1, c < w - 1 ? i + 1 : -1, i - w, i + w]) if (k >= 0 && k < N && M[k] && !held[k]) { held[k] = 1; o.push(k); } } return o; };
  const solid = field((x, y) => at(nearM, x, y) && !gash(x, y) && !hollow(x, y), (M) => { const held = new Uint8Array(N); for (let i = 0; i < N; i++) if (M[i] && !held[i]) { const o = spread(M, [i], held); if (o.length < CRUMB) for (const k of o) M[k] = 0; } });
  // (del fondo, fuera lo que no se apoya en el suelo)
  const far = field((x, y) => at(farM, x, y) && !gash(x, y), (M) => { const held = new Uint8Array(N); spread(M, Array.from({ length: w }, (_, c) => clamp(Math.round((g[c * C] - Y) / C) + 1, 0, h - 1) * w + c), held); M.set(held); });
  // Una losa sin pared de la que nacer, fuera
  for (let k = horns.length - 1; k >= 0; k--) { const q = horns[k], d = Math.sign(q.root - q.tip); let ok = false; for (let e = -34; e <= 8 && !ok; e += C) for (const v of [4, 12, 20]) if (solid[clamp(Math.round((q.y + v) / C), 0, h - 1) * w + clamp(Math.round((q.root + d * e) / C), 0, w - 1)] < 0) ok = true; if (!ok) horns.splice(k, 1); }
  const slab = new Float32Array(N), plate = new Float32Array(N);

  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const i = r * w + c, x = c * C, y = r * C;
    slab[i] = ledge(x, y);
    far[i] = Math.max(-far[i] - 7, -slab[i] - 2);                 // (un poco menos que la mole: si no, asomaba por detrás como un reborde negro) Y detrás de cada losa, la suya: si no, los haces de luz se pintaban encima
    // (el suelo de la zona, solo hasta un poco por debajo del de siempre: más hondo mandan las cuevas)
    const top = g[x] - Y - mound[x], low = Math.max(top, G[x] - Y) + 30;
    solid[i] = Math.min(solid[i], clamp(Math.max(top - y, y - low) * 0.8, -99, 60));
  }
  const rock = solid.slice();                                    // (los materiales miran la mole sin el escombro)
  // Por donde se anda, ningún escalón: al pie de los cortados bajos, escombro en talud (se sigue el suelo de lado a lado, también por los túneles)
  {
    const full = (c: number, r: number) => r >= h || r * C + Y >= G[c * C] || (r >= 0 && solid[r * w + c] < 0), floor = new Float32Array(w); let r = clamp(Math.ceil((G[0] - Y) / C), 1, h - 1);
    for (let c = 0; c < w; c++) { while (r > 1 && full(c, r - 1)) r--; while (r < h && !full(c, r)) r++; floor[c] = r * C; }
    const pile = floor.slice(), lean = (c: number, o: number) => { if (Math.abs(floor[c] - floor[o]) < 90) pile[c] = Math.min(pile[c], pile[o] + C * 0.85); };
    for (let c = 1; c < w; c++) lean(c, c - 1); for (let c = w - 2; c >= 0; c--) lean(c, c + 1);
    for (let c = 0; c < w; c++) { const top = pile[c] + (fbm((X + c * C) / 30, 4, S + 61) - 0.5) * 6; if (pile[c] < floor[c] - 1) for (let y = Math.floor(top / C) - 3; y * C <= floor[c] + C; y++) if (y >= 0 && y < h) rock[y * w + c] = Math.min(rock[y * w + c], Math.max(-20, (top - y * C) * 0.75)); }
  }
  if (tries && !passable(Uint8Array.from(rock, (v, i) => (v < 0 || (((i / w) | 0) * C + Y >= G[(i % w) * C]) ? 1 : 0)), slab, w, h)) return buildWreck(ground, from, seed + 7919, tries - 1);
  // Chapas de óxido encajadas en la piedra, a zonas, roídas por los bordes: px hacia dentro desde su canto
  const dice = (cx: number, cy: number, k: number) => { let h = Math.imul(cx, 374761393) ^ Math.imul(cy, 668265263) ^ Math.imul(S + k, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  /** Los nueve puntos de alrededor de la celda (cx, cy), de una baraja; casi siempre son los de la muestra anterior */
  const ring = (size: number, lo: number, span: number, k: number) => {
    const px = new Float64Array(9), py = new Float64Array(9), luck = new Float64Array(9); let ox = NaN, oy = NaN;
    return { px, py, luck, to(cx: number, cy: number) {
      if (cx === ox && cy === oy) return; ox = cx; oy = cy;
      for (let j = -1, n = 0; j <= 1; j++) for (let q = -1; q <= 1; q++, n++) { px[n] = (cx + q + lo + span * dice(cx + q, cy + j, k)) * size; py[n] = (cy + j + lo + span * dice(cx + q, cy + j, k + 1)) * size; luck[n] = dice(cx + q, cy + j, k + 2); }
    }, /** el más cercano y el segundo */ first: 0, second: 0, near(a: number, b: number) {
      let d1 = Infinity, d2 = Infinity;
      for (let n = 0; n < 9; n++) { const u = a - px[n], v = b - py[n], d = u * u + v * v; if (d < d1) { d2 = d1; this.second = this.first; d1 = d; this.first = n; } else if (d < d2) { d2 = d; this.second = n; } }
    }, far(n: number, a: number, b: number) { return Math.hypot(a - px[n], b - py[n]); } };
  };
  const sheets = ring(PLATE, 0.15, 0.7, 1), R1 = cloud(...even(80), 10), R2 = cloud(slide(80, 3), slide(80), 11), R3 = cloud(...even(38), 14), R4 = lattice(...even(17), 12), R5 = lattice(...even(6), 13);
  const rust = (c: number, r: number, p: number) => {
    const x = X + c * C, y = Y + r * C, a = x + p * 900 + (R1.at(c, r) - 0.5) * 90 + y * 0.2, b = (y + (R2.at(c, r) - 0.5) * 90) * 1.35;
    sheets.to(Math.floor(a / PLATE), Math.floor(b / PLATE)); sheets.near(a, b);
    if (sheets.luck[sheets.first] > 0.3) return -99;
    const v = (sheets.far(sheets.second, a, b) - sheets.far(sheets.first, a, b)) * 0.45;
    return Math.min(v - 3 - R4.at(c, r) * 13 - R5.at(c, r) * 2, (0.74 - R3.at(c, r)) * 70);       // (y algún boquete por en medio)
  };
  // Cemento a trozos grandes: donde falta uno se ve la piedra, y entre los que quedan se abre alguna grieta que también la enseña. Px hacia dentro desde su canto
  const coat = new Float32Array(N);
  const slaps = ring(SLAP, 0.12, 0.76, 5), M1 = cloud(...even(64), 20), M2 = cloud(slide(64, 5), slide(64), 21), M3 = lattice(...even(21), 18), M4 = lattice(...even(21), 19), M5 = lattice(...even(19), 22), M6 = lattice(...even(7), 23);
  const M7 = cloud(...even(58), 24), M8 = cloud(slide(74, 9), slide(96), 29), M9 = lattice(...even(9), 30), M10 = cloud(...even(80), 34), M11 = cloud(...even(46), 25);
  const mortar = (c: number, r: number, p: number) => {
    const x = X + c * C, y = Y + r * C, a = x + p * 1300 + (M1.at(c, r) - 0.5) * 110 + (M3.at(c, r) - 0.5) * 30, b = y * 1.15 + (M2.at(c, r) - 0.5) * 110 + (M4.at(c, r) - 0.5) * 30;
    slaps.to(Math.floor(a / SLAP), Math.floor(b / SLAP)); slaps.near(a, b);
    const on = slaps.luck[slaps.first] < 0.82 - p * 0.04, by = slaps.luck[slaps.second] < 0.82 - p * 0.04;
    const gap = (slaps.far(slaps.second, a, b) - slaps.far(slaps.first, a, b)) * 0.5, rag = M5.at(c, r) * 9 + M6.at(c, r) * 3;
    if (!on) return -gap - rag * 0.4;
    // (entre dos trozos: grieta que se abre y se cierra. Y algún desconchón por en medio)
    const open = by ? (M7.at(c, r) - 0.47) * 60 : 2 + rag;
    // Y grietas que lo cruzan, más anchas a trechos, hasta cerrarse
    const vein = Math.abs(M8.at(c, r) - 0.5) * 190 + M9.at(c, r) * 3 - (M10.at(c, r) - 0.36) * 34;
    return Math.min(by && open < 0 ? 40 : gap - open * (by ? 0.55 : 1), (0.68 - M11.at(c, r)) * 90, vein);
  };
  const worn = cloud(...even(45), 15), shed = cloud(...even(45), 26);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const i = r * w + c, x = c * C, y = r * C, top = g[x] - Y - mound[x];
    // (de -24 para abajo ya no hay nada, y da igual cuánto: sin mirar los ruidos)
    const rusty = (Math.min(x, W - 1 - x, (H - 1 - y) * 2.5) - 30 - 130 * worn.at(c, r)) * 0.6;     // (y roído también donde acaba la zona)
    plate[i] = rusty <= -24 ? rusty : Math.min(rust(c, r, solid[i] < 0 || y > top ? 1 : 0), rusty);
    if (slab[i] < 6 && y < top) plate[i] = Math.min(plate[i], 10 - solid[i] * 1.5);       // (las losas, de piedra: a trozos de óxido no se leían)
    const bare = Math.min(-plate[i], (Math.min(x, W - 1 - x) - 40 - 120 * shed.at(c, r)) * 0.6, slab[i] < 6 && y < top ? 10 - solid[i] * 1.5 : 99, (top - y) * 0.8);
    coat[i] = bare <= -24 ? bare : Math.min(mortar(c, r, solid[i] < 0 ? 1 : 0), bare);
  }
  // Y el óxido chorrea por el cemento: sale de los cantos y las grietas, a rachas, y baja perdiendo fuerza
  const drip = new Float32Array(N);
  for (let c = 0; c < w; c++) {
    const wx = X + c * C, long = 34 + 150 * noise(wx / 13, 3, S + 28) ** 1.6; let run = 0;
    for (let r = 1; r < h; r++) {
      const i = r * w + c, up = i - w, wy = Y + r * C; run = Math.max(0, run - C / long);
      const wall = (k: number) => solid[k] < 0 ? 1 : far[k] > 0 ? 2 : 0; if (!wall(i) || wall(i) !== wall(up)) run = 0;
      if (coat[i] > 0 && coat[up] <= 0 && fbm(wx / 34, wy / 90, S + 27) > (plate[up] > -6 ? 0.4 : 0.54)) run = 1;
      drip[i] = run;
    }
  }
  for (let i = 1; i < N - 1; i++) if (coat[i] > -4) plate[i] = Math.max(plate[i], (drip[i] * 0.5 + (drip[i - 1] + drip[i + 1]) * 0.25 - 0.5) * 24);     // (de lado se difumina: a columnas salían rayas)
  /** La gravilla: una capa desde la superficie, más fina hacia los lados. Las moles, no */
  const skin = (x: number, y: number) => {
    const wx = X + x, side = sm(0, SIDE * 0.9, Math.min(x, W - 1 - x) + (fbm(wx / 60, 3, S + 90) - 0.5) * 120), top = Math.min(g[clamp(x, 0, W - 1)] - Math.max(0, mound[clamp(x, 0, W - 1)]), G[clamp(x, 0, W - 1)]) - Y, d = y - top;
    if (d < -14) return 0;
    const thick = (26 + 34 * fbm(wx / 90, 5, S + 91)) * side + Math.max(0, G[clamp(x, 0, W - 1)] - Y - top);
    return sm(thick + 14, thick - 14, d + (fbm(wx / 16, (Y + y) / 16, S + 50) - 0.5) * 26) * sm(0, 0.35, side);
  };
  return new WreckShape(X, Y, w, h, rock, slab, far, plate, coat, skin);
}
