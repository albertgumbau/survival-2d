import { mulberry32, hashInt } from '../../util/random';
import { GEN_STEP, WRECK_RUINS, RUIN_CELL, RUIN_CHANCE, RUIN_HEIGHT, RUIN_START_CLEAR } from '../../config';
import { chamfer } from '../../util/chamfer';
import type { Surface } from './surface';
import type { WreckSites } from './wrecks';
import type { WreckShape } from './wreckShape';

// Ruinas de piedra: paredes rotas en la superficie, detrás del jugador. Van por el mismo sitio que las formaciones de los
// badlands (pared de fondo sin choque, con su sombra y con haces por los huecos), pero sin losas y con su propia piedra.
// Cómo se cae un muro: se come por arriba y por el pie, aguantan las esquinas y los hastiales, los huecos de las ventanas son
// lo débil (algunos acaban abiertos por arriba) y lo caído queda amontonado. Nada va a plomo ni en escalones iguales.
// Se adapta al terreno: cada trozo mide su altura desde el suelo que tiene debajo, así un muro sube por una ladera.

const CELL = 2;                   // px por casilla de la silueta
const CLIFF = 26;                 // lo que puede saltar el suelo de 10 en 10 px bajo una ruina: con más, es un cortado
const WIDE = 130;                 // las anchas (par, muralla), solo donde el terreno sube y baja menos de esto
const CLIMB = 260;                // y las demás, menos de esto
const EDGE = 24;                  // aire alrededor de la silueta

type Kind = 'par' | 'muro' | 'hastial' | 'arco' | 'muralla';
/** Un trozo de muro: los puntos de su cima, de izquierda a derecha (x, altura sobre el suelo) */
type Top = [number, number][];
interface Hole { x: number; u: number; a: number; b: number; p: number; open: boolean; door: boolean }
export interface Ruin { cell: number; kind: Kind; x: number; half: number; base: number; seed: number }
interface Shape { x0: number; top: number; w: number; h: number; d: Float32Array }

export class Ruins {
  private sites = new Map<number, Ruin | null>();
  private shapes = new Map<number, Shape>();

  /** busy = ¿hay una casa entre x0 y x1? */
  constructor(private seed: number, private s: Surface, private busy: (x0: number, x1: number) => boolean) {}

  site(c: number): Ruin | null {
    let r = this.sites.get(c);
    if (r === undefined) { r = this.find(c); this.sites.set(c, r); }
    return r;
  }

  /** Lo que ya ha buscado otro hilo */
  give(c: number, r: Ruin | null) { if (!this.sites.has(c)) this.sites.set(c, r); }

  /** Lo pone el generador: las zonas arruinadas, que son de la misma pared */
  big: WreckSites | null = null;
  /** ¿Hay ruinas, pequeñas o de una zona, en la columna x? */
  at(x: number): boolean { return this.over(x) !== null || !!this.big?.near(x, x + 1); }

  /** La ruina de la columna x (con margen), si la hay. Cada una queda entera en su tramo */
  over(x: number, margin = EDGE): Ruin | null {
    const r = this.site(Math.floor(x / RUIN_CELL));
    return r && Math.abs(x - r.x) <= r.half + margin ? r : null;
  }

  private find(c: number): Ruin | null {
    const R = mulberry32(hashInt(c, 4517, this.seed));
    if (R() > RUIN_CHANCE) return null;
    const k = R(), r1 = R(), narrow: Kind = k < 0.45 ? 'muro' : k < 0.75 ? 'hastial' : 'arco';
    let kind: Kind = k < 0.36 ? 'par' : k < 0.6 ? 'muro' : k < 0.76 ? 'hastial' : k < 0.87 ? 'arco' : 'muralla';
    const size = (q: Kind) => Math.round({ par: 165 + r1 * 50, muro: 80 + r1 * 40, hastial: 85 + r1 * 25, arco: 85 + r1 * 30, muralla: 130 + r1 * 60 }[q]);
    for (let t = 0; t < 30; t++) {
      if (t === 12) kind = narrow;                               // no cabe una ancha: una que ocupe menos
      const half = size(kind), room = half + EDGE + 40, x = Math.round(c * RUIN_CELL + room + R() * (RUIN_CELL - 2 * room));
      if (Math.abs(x) < half + RUIN_START_CLEAR || this.busy(x - half - 70, x + half + 70)) continue;
      let lo = Infinity, hi = -Infinity, last = NaN, ok = true;
      for (let q = -half - 40; q <= half + 40 && ok; q += 10) {
        const X = x + q, g = this.s.surfaceHeightF(X);
        if (this.s.badlandsAt(X) > 0.05 || this.s.mountains.formAt(X, 150) || Math.abs(g - last) > CLIFF) ok = false;
        lo = Math.min(lo, g); hi = Math.max(hi, g); last = g;
      }
      if (ok && hi - lo <= (kind === 'par' || kind === 'muralla' ? WIDE : CLIMB)) return { cell: c, kind, x, half, base: Math.round(this.s.surfaceHeightF(x)), seed: Math.floor(R() * 1e9) };
    }
    return null;
  }

  /** Dentro de una ruina (> 0, px) o fuera (< 0); -99 lejos de todas */
  form(x: number, y: number): number {
    const r = this.over(x), own = r ? this.sample(r, x, y) : -99, b = this.big?.shape(x);
    if (!b) return own;
    let v = Math.max(own, b.wall(x, y));
    for (const q of this.among(b)) if (Math.abs(x - q.x) <= q.half + EDGE) v = Math.max(v, this.sample(q, x, y));
    return v;
  }

  private mixed = new Map<number, Ruin[]>();
  /** Alguna ruina pequeña más en los claros de una zona arruinada, con el pie metido en el escombro */
  private among(b: WreckShape): Ruin[] {
    let o = this.mixed.get(b.x0);
    if (o) return o;
    o = [];
    const R = mulberry32(hashInt(b.x0, 7211, this.seed)), end = b.x0 + b.w * GEN_STEP;
    for (let t = 0; t < 160 && o.length < WRECK_RUINS; t++) {
      const k = R(), kind: Kind = k < 0.45 ? 'arco' : k < 0.75 ? 'hastial' : 'muro', half = Math.round(kind === 'arco' ? 85 + R() * 15 : 66 + R() * 24), x = Math.round(b.x0 + half + 60 + R() * (end - b.x0 - 2 * half - 120)), seed = Math.floor(R() * 1e7) * 100 + 40 + Math.floor(R() * 60);     // (los arcos, enteros: medio arco solo era un poste)
      if (o.some((q) => Math.abs(q.x - x) < 420)) continue;
      let ok = true, clear = 0, n = 0, lo = Infinity, hi = -Infinity, last = NaN;
      for (let q = -half - 30; q <= half + 30 && ok; q += 10) {
        const X = x + q, g = this.s.surfaceHeightF(X), near = this.over(X, 34);
        if (near || Math.abs(g - last) > CLIFF || b.rock(X, g - 64) < 0) ok = false;      // (ni pegada a otra, ni en un cortado, ni enterrada)
        lo = Math.min(lo, g); hi = Math.max(hi, g); last = g; n++;
        if ([40, 90, 140].every((u) => b.wall(X, g - u) < -4 && b.rock(X, g - u) > 4)) clear++;
      }
      if (ok && hi - lo < WIDE + 40 && clear / n > 0.55) o.push({ cell: 1e7 + b.x0 * 4 + o.length, kind, x, half, base: Math.round(this.s.surfaceHeightF(x)), seed });
    }
    if (this.mixed.size > 20) this.mixed.clear();
    this.mixed.set(b.x0, o);
    return o;
  }

  private sample(r: Ruin, x: number, y: number): number {
    let S = this.shapes.get(r.cell);
    if (!S) { if (this.shapes.size > 40) this.shapes.clear(); this.shapes.set(r.cell, S = this.build(r)); }
    const fx = (x - S.x0) / CELL - 0.5, fy = Math.min((y - S.top) / CELL - 0.5, S.h - 1.001);   // (hacia abajo sigue: el pie se mete en la tierra)
    if (fx < 0 || fy < 0 || fx >= S.w - 1) return -99;
    const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j, k = j * S.w + i, d = S.d;
    return (d[k] * (1 - tx) + d[k + 1] * tx) * (1 - ty) + (d[k + S.w] * (1 - tx) + d[k + S.w + 1] * tx) * ty;
  }

  /** Dibuja la silueta en una rejilla y saca lo lejos que está cada casilla del borde */
  private build(r: Ruin): Shape {
    const R = mulberry32(r.seed), rr = (a: number, b: number) => a + (b - a) * R(), N = this.s.detailNoise;
    const tops: Top[] = [], holes: Hole[] = [], flip = R() < 0.5 ? -1 : 1, H = rr(RUIN_HEIGHT[0], RUIN_HEIGHT[1]);
    // Alturas sobre la base: el suelo, y el suelo muy alisado (rise), que es desde donde mide el muro
    const far = r.half + EDGE + 90, G: number[] = [];
    for (let q = -far; q <= far; q += 2) G.push(r.base - this.s.surfaceHeightF(r.x + q * flip));
    const ground = (x: number) => G[Math.max(0, Math.min(G.length - 1, Math.round((x + far) / 2)))];
    const soft = (x: number) => { let v = 0; for (let k = -5; k <= 5; k++) v += ground(x + k * 13) * (6 - Math.abs(k)); return v / 36; };
    let flat: [number, number] | null = null;                    // centro y medio ancho de lo que va recto (un arco no se tuerce)
    const rise = (x: number) => {
      if (!flat) return soft(x);
      const t = Math.max(0, Math.min(1, (Math.abs(x - flat[0]) - flat[1]) / 55)), a = soft(flat[0]);
      return a + (soft(x) - a) * t * t * (3 - 2 * t);
    };
    const low = (x: number) => ground(x) - rise(x) + 4;          // a ras de suelo
    /** Cima gastada de a hasta b, cayendo de ha a hb: tramos desiguales, unos casi llanos y otros a pico. bend > 1 cae más al principio */
    const worn = (P: Top, xa: number, xb: number, ha: number, hb: number, bend = 1) => {
      const dir = Math.sign(xb - xa), L = Math.abs(xb - xa);
      let h = ha;
      if (!P.length) P.push([xa, ha]);
      for (let t = 0; t < L;) {
        const w = rr(7, 34); t = L - t - w < 8 ? L : t + w;
        const want = hb + (ha - hb) * Math.pow(1 - t / L, bend), q = R();
        // Repisa (se queda casi igual), a pico (cae de golpe) o según la caída
        if (q < 0.3) P.push([xa + dir * t, h += rr(-3, 3)]);
        else if (q < 0.5) { P.push([xa + dir * (t - rr(2, 4)), h]); P.push([xa + dir * t, h = want + rr(-6, 4)]); }
        else P.push([xa + dir * t, h = want + rr(-8, 8)]);
      }
      P[P.length - 1][1] = hb;
    };
    const add = (P: Top) => { tops.push(P.sort((a, b) => a[0] - b[0])); };
    /** Esquina en pie: x = su cara de fuera, dir = hacia dónde cae. Devuelve dónde acaba */
    const corner = (x: number, dir: number, h: number, L: number, hump: number) => {
      const w = rr(14, 26), end = x + dir * L, P: Top = [[x, h - rr(0, 9)], [x + dir * w * rr(0.35, 0.6), h], [x + dir * w, h - rr(6, 20)]];
      const s = x + dir * (w + rr(3, 9)), h2 = h - rr(20, 44); P.push([s, h2]);
      if (hump) {                                                 // cae, hace un lomo (el muro de en medio) y vuelve a caer
        const m = s + dir * (L - w) * rr(0.45, 0.58), v = h * rr(0.34, 0.46), n = m + dir * rr(30, 52), v2 = v + rr(4, 20);
        worn(P, s, m, h2, v, rr(0.9, 1.3)); worn(P, m + dir * 4, n, v2, v2 - rr(0, 10)); worn(P, n, end, v2 - 8, low(end), rr(0.8, 1.2));
      } else worn(P, s, end, h2, low(end), rr(0.85, 1.4));
      add(P);
      // Por fuera se ensancha hacia el pie, como un contrafuerte comido
      if (R() < 0.75) { const b = rr(8, 20), h1 = h * rr(0.4, 0.62); add([[x - dir * b, h1 * rr(0.05, 0.3)], [x - dir * b * rr(0.4, 0.6), h1 * rr(0.45, 0.7)], [x + dir * 3, h1]]); }
      return end;
    };
    const half = r.half - 14;
    if (r.kind === 'par') {
      // Las dos puntas del mismo edificio, con el hueco de lo que falta
      const a = half * rr(0.55, 0.75), b = half * rr(0.95, 1.2);
      const ea = corner(-half, 1, H * rr(0.75, 1), a, 0), eb = corner(half, -1, H, b, 1);
      if (R() < 0.6 && eb - ea > 50) { const m = (ea + eb) / 2, w = rr(12, 22), P: Top = []; worn(P, m - w, m + w, low(m) + rr(14, 30), low(m) + 8); add(P); }
    } else if (r.kind === 'muro') corner(-half, 1, H, half * 2, R() < 0.6 ? 1 : 0);
    else if (r.kind === 'hastial') {
      // Hastial: la pared del tejado a dos aguas; un lado entero y el otro roto
      const c = -half * rr(0.1, 0.3), w = half * rr(0.6, 0.72), eave = H * rr(0.48, 0.6);
      flat = [c, w * 0.6];
      const P: Top = [[c + rr(3, 8), H - rr(0, 6)]]; worn(P, c - 5, c - w, H, eave, rr(0.9, 1.15)); add(P);
      const Q: Top = [[c - 5, H - rr(0, 5)]]; worn(Q, c + 6, half, H - rr(4, 14), low(half), rr(1, 1.5)); add(Q);
      holes.push({ x: c + rr(-4, 4), u: H * rr(0.56, 0.63), a: rr(8, 11.5), b: rr(15, 21), p: rr(2.8, 4), open: false, door: false });
      if (R() < 0.8) holes.push({ x: c + rr(-9, 9), u: H * rr(0.18, 0.24), a: rr(11, 16), b: rr(18, 24), p: rr(2.8, 4), open: false, door: false });
    } else if (r.kind === 'arco') {
      // Una puerta en arco que ha aguantado, o de la que solo queda el arranque de un lado: se pasa por debajo
      const a = rr(25, 34), half1 = a + rr(20, 30);
      flat = [0, a + 16];
      const g = Math.max(ground(-a * 0.6), ground(0), ground(a * 0.6)) - rise(0), top = g + rr(90, 104), t = top + rr(18, 42), P: Top = [], Q: Top = [];
      worn(Q, -half1, -half, t * rr(0.5, 0.85), low(-half), rr(1, 1.5)); add(Q);
      if (r.seed % 100 < 40) {
        worn(P, -half1, a * rr(0.05, 0.4), t, t - rr(8, 20)); add(P);
        const M: Top = []; worn(M, a - 2, half, top * rr(0.45, 0.8), low(half), rr(1, 1.7)); add(M);
      } else { worn(P, -half1, a + 10, t, t - rr(2, 16)); worn(P, a + 14, half, t - rr(12, 30), low(half), rr(1, 1.7)); add(P); }
      holes.push({ x: 0, u: g, a, b: top - g, p: 2, open: false, door: true });
    } else {
      // Muralla baja, mordida, con un trozo algo más alto
      const lo = H * 0.3, P: Top = []; worn(P, -half, half, lo + rr(0, 14), lo - rr(4, 18)); add(P);
      const m = rr(-0.5, 0.5) * half, w = rr(24, 40), Q: Top = []; worn(Q, m, m - w, H * rr(0.5, 0.66), lo + 4, 1.2); add(Q);
      const Q2: Top = []; worn(Q2, m - 4, m + w * 1.3, H * rr(0.44, 0.6), lo + 4, 0.8); add(Q2);
      const gap = rr(-0.75, 0.75) * half; if (Math.abs(gap - m) > w * 1.6) holes.push({ x: gap, u: low(gap) - 8, a: rr(14, 24), b: 200, p: 2, open: true, door: true });
    }
    const topAt = (x: number) => {
      let h = -999;
      for (const P of tops) for (let k = 1; k < P.length; k++) if (x >= P[k - 1][0] && x < P[k][0]) {
        const t = (x - P[k - 1][0]) / (P[k][0] - P[k - 1][0]); h = Math.max(h, P[k - 1][1] + (P[k][1] - P[k - 1][1]) * (t * 0.5 + t * t * (3 - 2 * t) * 0.5)); break;
      }
      return h < -900 ? h : h + rise(x) + 3 * N.noise2(x * 0.06 + r.x, 5.1) + 2 * N.noise2(x * 0.17 + r.x, 8.3);
    };
    for (const o of holes) o.u += rise(o.x);
    // Ventanas por pisos: donde hay muro de sobra, enteras; donde la cima ya llega al dintel, alguna abierta por arriba
    if (r.kind === 'par' || r.kind === 'muro') {
      const wide = rr(8, 11.5), tall = rr(13, 19), p = rr(2.8, 4);
      for (const floor of [rr(42, 52), rr(94, 108)]) for (let x = -half + 22 + rr(0, 12), next = -1e9; x < half - 22; x += 4) {
        if (x < next) continue;
        const u = floor + rise(x) + rr(-5, 5), a = wide * rr(0.85, 1.12), b = tall * rr(0.85, 1.15); let min = 1e9;
        for (let q = -a - 10; q <= a + 10; q += 3) min = Math.min(min, topAt(x + q));
        if (u - b < Math.max(ground(x - a), ground(x), ground(x + a)) + 14) continue;
        if (holes.some((o) => Math.abs(o.x - x) < o.a + a + 12 && Math.abs(o.u - u) < o.b + b + 12)) continue;
        if (min > u + b + 9) { if (R() < 0.85) holes.push({ x, u, a, b, p, open: false, door: false }); next = x + rr(42, 62); }
        else if (min > u + 2 && min < u + b && R() < 0.1) { holes.push({ x, u, a, b, p, open: true, door: false }); next = x + rr(46, 60); }
      }
    }
    // Lo caído: piedras amontonadas al pie, más donde el muro acaba. Y mordiscos en la cima
    const heap: [number, number, number][] = [], bites: [number, number, number][] = [];
    for (let k = 0, n = 6 + R() * 8; k < n; k++) { const x = rr(-1, 1) * (half + 4); if (topAt(x) < ground(x) + 60) heap.push([x, ground(x) + rr(-3, 3), rr(5, 12)]); }
    for (let k = 0, n = r.half / 24; k < n; k++) { const x = rr(-1, 1) * half; bites.push([x, topAt(x) + rr(0, 5), rr(4, 10)]); }

    // La cima, ya calculada cada px: se consulta en cada punto de la rejilla
    const line = new Float32Array(2 * far + 1); for (let q = -far; q <= far; q++) line[q + far] = topAt(q);
    let most = 0, least = 0;
    for (let x = -r.half - EDGE; x <= r.half + EDGE; x += 4) { most = Math.max(most, topAt(x)); least = Math.min(least, ground(x)); }
    const w = Math.ceil((r.half + EDGE) * 2 / CELL), up = most + EDGE, h = Math.ceil((up - least + 36) / CELL), M = new Uint8Array(w * h);
    for (let i = 0; i < w; i++) {
      const X = ((i + 0.5) * CELL - r.half - EDGE) * flip;
      // Los bultos mueven cada punto 6 px como mucho de lado y 2 de alto: por encima de la cima no hay nada y, si no pilla cerca
      // ningún hueco, mordisco ni piedra, por debajo es todo muro. Solo se calcula lo de en medio
      let lo = Infinity, hi = -Infinity; for (let q = Math.floor(X + far) - 6; q <= X + far + 7; q++) { lo = Math.min(lo, line[q]); hi = Math.max(hi, line[q]); }
      const stones = heap.some(([hx, , q]) => Math.abs(X - hx) < q * 1.25 + 6), cuts = holes.some((o) => Math.abs(X - o.x) < o.a + 6) || bites.some(([bx, , q]) => Math.abs(X - bx) < q + 6);
      for (let j = 0; j < h; j++) {
        const U = up - (j + 0.5) * CELL;
        if (!stones && U > hi + 2) continue;
        if (!cuts && U < lo - 2) { M[j * w + i] = 1; continue; }
        // Nada recto: bultos grandes y pequeños en todas las caras
        const x = X + 4 * N.noise2(X * 0.012 + r.x, U * 0.02) + 1.6 * N.noise2(X * 0.07 + r.x, U * 0.07 + 30), u = U + 1.8 * N.noise2(X * 0.05 + r.x + 50, U * 0.05);
        let on = u < line[Math.round(x + far)];
        if (on) for (const o of holes) {
          const ex = Math.abs(x - o.x) / o.a, ey = (u - o.u) / o.b;
          // Ventana: de esquinas redondas; puerta: jambas y arco de medio punto
          if (ex < 1 && (o.door ? o.open || u < o.u + o.b - o.a * (1 - Math.sqrt(1 - ex * ex)) : o.open && ey > 0 || ex ** o.p + Math.abs(ey) ** o.p < 1)) { on = false; break; }
        }
        if (on) for (const [bx, bu, q] of bites) if ((x - bx) ** 2 + (u - bu) ** 2 < q * q) { on = false; break; }
        if (!on) for (const [hx, hu, q] of heap) if (((x - hx) / 1.25) ** 2 + (u - hu) ** 2 < q * q) { on = true; break; }
        if (on) M[j * w + i] = 1;
      }
    }
    // Distancia con signo (barrido de chaflán hacia los dos lados) y un poco de suavizado: esquinas gastadas
    const sweep = (inside: number) => {
      const D = new Float32Array(w * h);
      for (let k = 0; k < D.length; k++) D[k] = M[k] === inside ? 1e4 : 0;
      return chamfer(D, w, h, true);
    };
    // Fuera agujas y pegotes finos (y de paso, esquinas romas), y fuera lo que no se apoya en el suelo
    const keep = (inside: number, q: number) => {
      const D = sweep(inside), old = M.slice();
      for (let k = 0; k < D.length; k++) M[k] = D[k] > q ? inside : 1 - inside;
      const E = sweep(1 - inside);
      for (let k = 0; k < E.length; k++) M[k] = E[k] <= q && old[k] === inside ? inside : 1 - inside;
    };
    keep(1, 3); keep(0, 1.5);
    const stack: number[] = [], held = new Uint8Array(w * h), hold = (k: number) => { if (M[k] && !held[k]) { held[k] = 1; stack.push(k); } };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (M[j * w + i] && up - (j + 0.5) * CELL <= ground(((i + 0.5) * CELL - r.half - EDGE) * flip) + 4) hold(j * w + i);
    while (stack.length) { const k = stack.pop()!, i = k % w; if (i) hold(k - 1); if (i < w - 1) hold(k + 1); if (k >= w) hold(k - w); if (k < w * (h - 1)) hold(k + w); }
    M.set(held);
    const I = sweep(1), O = sweep(0), d = new Float32Array(w * h), t = new Float32Array(w * h);
    for (let k = 0; k < d.length; k++) d[k] = Math.max(-40, Math.min(40, (M[k] ? I[k] - 0.5 : 0.5 - O[k]) * CELL));
    for (let p = 0; p < 2; p++) {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i; t[k] = (d[k - (i ? 1 : 0)] + 2 * d[k] + d[k + (i < w - 1 ? 1 : 0)]) / 4; }
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i; d[k] = (t[k - (j ? w : 0)] + 2 * t[k] + t[k + (j < h - 1 ? w : 0)]) / 4; }
    }
    // El suavizado parte los cuellos finos: lo que solo cuelga de uno se quita, que si no queda una piedra en el aire
    const near = new Uint8Array(w * h), q: number[] = [], CORE = 2.5;
    const grow = (tag: number, min: number) => {
      while (q.length) { const k = q.pop()!, i = k % w; for (const n of [i ? k - 1 : -1, i < w - 1 ? k + 1 : -1, k - w, k + w]) if (n >= 0 && n < d.length && !near[n] && d[n] > min) { near[n] = tag; q.push(n); } }
    };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i; if (d[k] > 0 && up - (j + 0.5) * CELL <= ground(((i + 0.5) * CELL - r.half - EDGE) * flip) + 10) { near[k] = 1; q.push(k); } }
    const foot = q.slice(); grow(1, CORE);
    // Los macizos que no llegan al suelo, fuera enteros, con su borde
    for (let k = 0; k < d.length; k++) if (d[k] > CORE && !near[k]) { near[k] = 2; q.push(k); }
    for (let p = 0, ring = q.splice(0); p < 4 && ring.length; p++) { const next: number[] = []; for (const k of ring) { const i = k % w; for (const n of [i ? k - 1 : -1, i < w - 1 ? k + 1 : -1, k - w, k + w]) if (n >= 0 && n < d.length && !near[n] && d[n] > 0) { near[n] = 2; next.push(n); } } ring = next; }
    // Y lo que quede suelto alrededor
    for (let k = 0; k < d.length; k++) if (near[k] === 1) q.push(k);
    q.push(...foot); grow(1, 0);
    for (let k = 0; k < d.length; k++) if (d[k] > 0 && near[k] !== 1) d[k] = -CORE;
    return { x0: r.x - r.half - EDGE, top: r.base - up, w, h, d };
  }
}
