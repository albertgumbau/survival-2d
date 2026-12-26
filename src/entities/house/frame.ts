import { mulberry32 } from '../../util/random';
import { clamp, clamp01, smoothstep as sm } from '../../util/math';
import { noise, fbm, Grid, FbmGrid } from './noise';
import { housePlan, type HouseKind, type HousePlan, type Pts, type Room } from '../../world/gen/housePlans';

// El armazón de una casa: su plano puesto en el terreno, y a qué distancia del borde está cada punto, por fuera y por dentro.
// Coordenadas: px, py = respecto al centro de la casa; x, y = en su imagen; X = hacia la puerta; u = altura sobre el suelo de la casa.

/** Junta dos distancias fundiendo la esquina */
const smin = (a: number, b: number, k: number) => { const h = clamp01(0.5 + 0.5 * (b - a) / k); return b + (a - b) * h - k * h * (1 - h); };
/** Un resalte de 1 en el centro que se apaga a los lados */
const bell = (v: number) => Math.exp(-(v ** 2));
const even = (v: number) => Math.floor(v / 2) * 2;
const random = (seed: number) => { const R = mulberry32(seed * 7919 + 13); for (let i = 0; i < 4; i++) R(); return R; };
/** Hacia dónde da la puerta */
export const mouthDir = (seed: number) => { const R = random(seed); R(); return R() < 0.5 ? -1 : 1; };

const TUNNEL_H = 110;
/** Una chimenea: sale de (x, u) hacia (dx, du) y acaba a `end`. w = medio ancho del hueco, r = el de fuera */
export interface Duct { x: number; u: number; dx: number; du: number; w: number; r: number; end: number }
/** Una sala, con su suelo y su techo ya calculados en cada columna */
type Space = Room & { fs: Float64Array; cs: Float64Array; liso: number };

export class HouseFrame {
  /** El azar de la casa: lo que se le pide y en qué orden decide cómo sale */
  readonly R: () => number;
  readonly size: number;
  readonly dir: number;
  readonly plan: HousePlan;
  readonly lobes: HousePlan['lobes'];
  readonly mouth: number;
  /** Lo alto que es el lóbulo más alto, y el radio de la cabeza del primero */
  readonly top: number;
  readonly headR: number;
  /** El suelo de la casa y el del terreno en cada columna */
  readonly gs: number[] = [];
  readonly G: number[] = [];
  readonly x0: number; readonly y0: number; readonly W: number; readonly H: number;
  /** Semilla de los ruidos */
  readonly S: number;
  readonly ducts: Duct[];
  readonly rooms: Space[];
  private wavy: Grid;
  private rough: Grid;

  constructor(kind: HouseKind, seed: number, terrain: (dx: number) => number) {
    const R = this.R = random(seed);
    this.size = this.rr(0, 1);
    const dir = this.dir = R() < 0.5 ? -1 : 1;
    const P = this.plan = housePlan(kind, seed), { back } = P, rooms = P.rooms();
    this.mouth = P.mouth * dir;
    this.lobes = P.lobes.map((l) => ({ ...l, x: l.x * dir, lean: l.lean * dir }));
    this.top = Math.max(...this.lobes.map((l) => l.h));
    this.headR = this.lobes[0].r1 / 0.8;
    const heights = new Map<number, number>();
    const ground = (x: number) => { let g = heights.get(x); if (g === undefined) heights.set(x, g = terrain(x)); return g; };
    // El suelo de la casa: el del terreno muy alisado (por dentro se pisa liso); en las dos bocas, el del terreno tal cual
    const wide = (x: number) => { let s = 0, w = 0; for (let k = -12; k <= 12; k++) { const q = 13 - Math.abs(k); s += ground(x + k * 14) * q; w += q; } return s / w; };
    const base = (x: number) => { const X = x * dir, k = Math.max(sm(P.mouth - 85, P.mouth + 15, X), sm(back.x + 68, back.x - 9, X)); return wide(x) * (1 - k) + ground(x) * k; };
    // Esquina y tamaño pares: la casa cae siempre entera en los puntos del mapa de obstáculos (uno cada 2 px)
    const front = P.mouth + 62, rear = 130 - back.x, x0 = this.x0 = even(dir > 0 ? -rear : -front), x1 = even(dir > 0 ? front : rear);
    let low = -1e9, high = 1e9;
    for (let x = x0; x <= x1; x++) { const g = base(x); this.gs.push(g); this.G.push(ground(x)); low = Math.max(low, ground(x), g); high = Math.min(high, g); }
    const y0 = this.y0 = even(high - this.top - 80), y1 = even(low + (rooms.some((q) => q.cellar) ? 172 : 60)), W = this.W = x1 - x0;
    this.H = y1 - y0;

    const S = this.S = seed * 31;
    const cols = (p: Pts) => Float64Array.from({ length: W + 1 }, (_, x) => this.profile(p, (x + x0) * dir));
    this.rooms = rooms.map((q) => ({ ...q, fs: cols(q.f), cs: cols(q.c), liso: q.liso ?? 1 }));
    const uLow = Math.floor(Math.min(...this.gs)) - y1 - 1, uSpan = Math.ceil(Math.max(...this.gs)) - y0 + 1 - uLow;
    this.wavy = new Grid((x) => (x + x0) / 19, (k) => (k + uLow) / 19, S + 100, W + 1, uSpan);
    this.rough = new Grid((x) => (x + x0) / 7, (k) => (k + uLow) / 7, S + 101, W + 1, uSpan);
    // Respiraderos: del techo de una sala hasta fuera, y ahí una chimenea con su reborde
    this.ducts = P.ducts.map(([x, u, tox, tou, w]) => {
      const l = Math.hypot(tox - x, tou - u), dx = (tox - x) / l, du = (tou - u) / l;
      let t = 0; for (let k = 0; k < 170; k++) if (this.body((x + dx * k) * dir, u + du * k) < 0) t = k;
      return { x, u, dx, du, w, r: w + 6, end: t + 24 };
    });
  }

  /** Al azar entre a y b */
  rr(a: number, b: number) { return a + (b - a) * this.R(); }

  /** El suelo de la casa en px */
  floor(px: number) { return this.gs[clamp(px - this.x0 | 0, 0, this.W)]; }

  /** La altura de un perfil (de un suelo o de un techo) en X */
  profile(p: Pts, X: number) {
    if (X >= p[0][0]) return p[0][1];
    for (let k = 1; k < p.length; k++) if (X >= p[k][0]) {
      const t = (p[k - 1][0] - X) / (p[k - 1][0] - p[k][0]);
      return p[k - 1][1] + (p[k][1] - p[k - 1][1]) * (t * 0.6 + t * t * (3 - 2 * t) * 0.4);
    }
    return p[p.length - 1][1];
  }

  // Un ruido ya preparado para toda la imagen. ex, ey = sus ejes: el sitio del píxel en la casa partido por a
  ex(a: number) { return (x: number) => (x + this.x0) / a; }
  ey(a: number) { return (y: number) => (y + this.y0) / a; }
  grid(a: number, b: number, s: number) { return new Grid(this.ex(a), this.ey(b), this.S + s, this.W, this.H); }
  fbmGrid(a: number, b: number, s: number) { return new FbmGrid(this.ex(a), this.ey(b), this.S + s, this.W, this.H); }

  // Un punto, visto desde una chimenea: lo que ha avanzado por ella y lo que se aparta de su eje
  along(q: Duct, X: number, u: number) { return (X - q.x) * q.dx + (u - q.u) * q.du; }
  across(q: Duct, X: number, u: number) { return (X - q.x) * q.du - (u - q.u) * q.dx; }

  /** Distancia a las paredes de las salas (negativa = en el hueco). shell = solo las que abultan por fuera */
  space(px: number, u: number, shell: boolean) {
    const { x0, W, S } = this, X = px * this.dir, x = px - x0, col = Number.isInteger(x) && x >= 0 && x <= W;      // (casi siempre, una columna justa)
    const n = ((col ? this.wavy.free(x, u / 19) : noise(px / 19, u / 19, S + 100)) - 0.5) * 7;
    const n2 = ((col ? this.rough.free(x, u / 7) : noise(px / 7, u / 7, S + 101)) - 0.5) * 3.4;
    let c = 1e9;
    for (const q of this.rooms) {
      if (shell && (q.out || q.cellar) || Math.max(q.a - X, X - q.b) > c + 11) continue;      // (tan lejos, no cambia nada)
      const f = col ? q.fs[x] : this.profile(q.f, X), t = col ? q.cs[x] : this.profile(q.c, X);
      // el suelo casi no baila (se pisa bien); techos y paredes, mucho
      c = smin(c, Math.max(f + n * 0.35 - u, u - t - (n + n2) * q.liso, q.a + n + n2 - X, X - q.b - n + n2), 5);
    }
    return c;
  }

  /** Distancia al borde de la casa (negativa dentro), sin las chimeneas */
  private body(px: number, u: number) {
    const { S, plan: P } = this, BACK_X = P.back.x, X = px * this.dir;
    const py = this.floor(px) - u;
    const wx = px + (fbm(px / 58, py / 58, S) - 0.5) * 24, wu = u + (fbm(px / 58, py / 58, S + 9) - 0.5) * 20;
    let d = 1e9;
    for (const l of this.lobes) {
      const top = l.h - l.r1, t = clamp01(wu / top), cx = l.x + l.lean * t * t, r = l.r0 + (l.r1 - l.r0) * (t * (1.6 - 0.6 * t));
      const q = wu > top ? Math.hypot(wx - cx, wu - top) - l.r1 : Math.abs(wx - cx) - r * (0.84 + 0.16 * sm(-0.1, 0.45, t));
      d = smin(d, q, 36);
    }
    // El túnel: techo recto que se funde con el cuerpo; la boca, cortada a pico
    const wob = (fbm(px / 40, 3, S + 4) - 0.5) * 12, lip = Math.abs(this.mouth) - X, tun = Math.max(u - TUNNEL_H - wob - 5 * bell((lip - 5) / 6), -X);
    d = smin(d, Math.max(tun, X - Math.abs(this.mouth)), 20);
    d = Math.min(d, this.space(px, u, true) - 14);                 // y siempre por fuera de las salas, con su pared
    // Las otras salidas también asoman: un túnel bajo por detrás y los morros de arriba, sobre el tejado
    const w2 = wob * 0.5, ring = (e: number) => 4 * bell((e - 5) / 5), nib = (noise(u / 11, 9, S + 7) - 0.5) * 5;
    d = smin(d, Math.max(u - this.profile(P.back.c, X) - 15 - w2 - ring(X - BACK_X), X - BACK_X - 96, BACK_X - X + nib + ((u - 32) / 34) ** 2 * 4), 14);
    for (const q of P.lofts) {
      const mid = (this.profile(q.f, q.x) + this.profile(q.c, q.x)) / 2;
      d = smin(d, Math.max(u - this.profile(q.c, X) - 11 - w2 * 0.6 - ring(q.x - X), this.profile(q.f, X) - 12 - u, q.from - X, X - q.x + nib + ((u - mid) / 34) ** 2 * 4), 12);
    }
    return Math.max(d, X - Math.abs(this.mouth) - (noise(u / 13, 7, S + 6) - 0.5) * 6 + ((u - 42) / 42) ** 2 * 5);
  }

  /** Distancia al borde de la casa entera (negativa dentro) */
  dist(px: number, py: number) {
    const u = -(py - this.floor(px)), X = px * this.dir;
    let d = this.body(px, u);
    for (const q of this.ducts) {
      const a = this.along(q, X, u), c = this.across(q, X, u), n = (noise(px / 8, u / 8, this.S + 8) - 0.5) * 3;
      d = smin(d, Math.max(Math.abs(c) - q.r - n - 2.5 * bell((q.end - a - 4) / 4), a - q.end + n * 0.8 + (c / q.r) ** 2 * 3, q.end - 50 - a), 9);
    }
    return d;
  }
}
