import { clamp, clamp01, smoothstep as sm } from '../../util/math';
import { chamfer } from '../../util/chamfer';
import { fieldByte } from '../../world/gen/field';
import { noise, type Grid, type FbmGrid } from './noise';
import type { Duct, HouseFrame } from './frame';
import type { HouseRaster } from './raster';
import { BONE, SPIKE, pelt, toned, type HouseFace, type HouseTiles, type V3 } from './face';

// La casa por dentro: el corte de sus paredes, la pared del fondo, por dónde se pasa y lo que tapa la luz.

/** Cómo es por dentro. Las imágenes van en RGBA; tiles: 0 = lo que diga el terreno, 1 aire, 2 pared, 3 suelo fino */
export interface Inside {
  cut: Uint8Array; cutNormal: Uint8Array; occ: Uint8Array; tiles: Uint8Array;
  /** Distancia a la pared más cercana desde el hueco (negativa = hueco) */
  C: Float32Array;
  /** Clase de cada píxel: 1 hueco, 2 pared cortada, 3 suelo fino. Y si tapa la luz */
  Q: Uint8Array; solid: Uint8Array;
  /** Lo lejos que está de lo macizo (out) o del aire (inn), y su altura hacia la cámara */
  out: Float32Array; inn: Float32Array; Y: Float32Array;
}

/** Lo más grueso que es un suelo fino, y el sitio que tiene que haber encima y debajo (px) */
const THIN = 26, ROOM = 40, UNDER = 30;
/** Lo oscuro que es: el tono más oscuro de la piel por esto, y el siguiente en el canto de arriba, que es donde se pisa */
const PLANK = 0.8, PLANK_LIP = 0.95;

export class HouseInterior {
  private edge: Grid; private bow: FbmGrid; private dune: FbmGrid; private crease: Grid; private dust: Grid;
  private ringN: Grid; private chip: Grid; private cutTone: FbmGrid; private backTone: FbmGrid;
  /** La arena, un punto cada 4 px */
  private grit: Uint8Array;
  private gritW: number;

  constructor(private f: HouseFrame, private r: HouseRaster, private face: HouseFace, private sun: [number, number], sand: (dx: number, dy: number) => number, private tiles: HouseTiles) {
    const { W, H, x0, y0 } = f, GW = this.gritW = (W >> 2) + 1;
    this.edge = f.grid(9, 9, 102); this.bow = f.fbmGrid(50, 50, 110); this.dune = f.fbmGrid(20, 20, 111); this.crease = f.grid(24, 30, 112); this.dust = f.grid(3, 3, 113);
    this.ringN = f.grid(13, 13, 120); this.chip = f.grid(4, 4, 121); this.cutTone = f.fbmGrid(22, 22, 122); this.backTone = f.fbmGrid(26, 26, 123);
    this.grit = new Uint8Array(GW * ((H >> 2) + 1));
    for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) this.grit[(y >> 2) * GW + (x >> 2)] = clamp01(sand(x + x0, y + y0)) * 255;
  }

  build(): Inside {
    const { W, H } = this.f, C = this.hollow(), Q = new Uint8Array(W * H), solid = new Uint8Array(W * H);
    this.sort(C, Q, solid);
    const tiles = new Uint8Array(W * H), { D } = this.face;
    for (let i = 0; i < tiles.length; i++) tiles[i] = Q[i] === 1 ? 1 : solid[i] && D[i] < 0 ? 2 : 0;
    this.thin(tiles);
    // Los suelos finos son fondo: van delante de la pared del fondo, pero la luz pasa como si no estuvieran
    for (let i = 0; i < tiles.length; i++) if (tiles[i] === 3) { Q[i] = 3; solid[i] = 0; }
    this.tuck(tiles, Q);
    const wall = solid.slice(), plank = new Uint8Array(W * H);
    for (let i = 0; i < tiles.length; i++) if (tiles[i] === 3) { if (Q[i] === 3) plank[i] = 1; else wall[i] = 1; }
    const out = this.lightField(solid, false), inn = this.lightField(solid, true), rim = this.lightField(wall, true), rimP = this.lightField(plank, true);
    for (let i = 0; i < tiles.length; i++) if (plank[i]) rim[i] = rimP[i];
    const image = () => new Uint8ClampedArray(W * H * 4), occ = image(), col = image(), nor = image(), Y = new Float32Array(W * H);
    this.sculpt({ Q, solid, out, inn, rim, Y }, occ);
    this.paint({ Q, out, rim, Y }, col, nor);
    const raw = (d: Uint8ClampedArray) => new Uint8Array(d.buffer);
    return { cut: raw(col), cutNormal: raw(nor), occ: raw(occ), tiles, C, Q, solid, out, inn, Y };
  }

  /** Los suelos finos, con sala por encima y por debajo, son plataformas. El de la planta baja no: ahí hay que poder agacharse */
  private thin(tiles: Uint8Array) {
    const { W, H, y0, gs } = this.f;
    for (let x = 0; x < W; x++) {
      const end = Math.min(H, Math.floor(gs[x] - y0 - 30));
      for (let y = 1; y < end; y++) {
        if (tiles[y * W + x] !== 2 || tiles[(y - 1) * W + x] !== 1) continue;
        let b = y; while (b < H && tiles[b * W + x] === 2) b++;
        let over = 0, below = 0;
        while (y - over > 0 && over < ROOM && tiles[(y - over - 1) * W + x] & 1) over++;
        while (b + below < H && below < UNDER && tiles[(b + below) * W + x] & 1) below++;
        if (b - y <= THIN && over >= ROOM && below >= UNDER) for (let k = y; k < b; k++) tiles[k * W + x] = 3;
        y = b;
      }
    }
  }

  /** Distancia al hueco de una chimenea. Va torcida, pero se abre hacia abajo lo justo para que ninguna pared haga de repisa: quien cae no se queda apoyado */
  private shaft(q: Duct, X: number, u: number) {
    const k = q.dx / q.du, top = q.u + q.du * q.end;
    return Math.max(Math.abs(X - q.x - (u - q.u) * k) - q.w - Math.abs(k) * Math.max(0, top - u), q.u - 20 - u, this.f.along(q, X, u) - q.end - 14);
  }

  /** Dónde está hueco. Todo se funde: suelos, tabiques y túneles */
  private hollow() {
    const { f } = this, { x0, y0, gs, dir, ducts } = f;
    return this.r.near((x, y) => {
      const px = x + x0, u = gs[x] - y - y0;
      let c = f.space(px, u, false);
      for (const q of ducts) c = Math.min(c, this.shaft(q, px * dir, u));
      return c;
    }, -11, 26);
  }

  /** Clasifica cada píxel (Q) y dice si tapa la luz (solid) */
  private sort(C: Float32Array, Q: Uint8Array, solid: Uint8Array) {
    const { f, face: { D, K } } = this, { W, H, y0, G } = f;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, spike = K[i] === SPIKE, under = y + y0 >= G[x], wall = D[i] < 0 && !spike;
      if (C[i] < 0 && (wall || under)) Q[i] = 1;
      else if (spike ? D[i] < 0 : wall && !(y + y0 >= G[x] + 3 && C[i] > 12) || (under && C[i] < 10 + (this.edge.at(x, y) - 0.5) * 9)) Q[i] = 2;
      solid[i] = Q[i] !== 1 && (wall || under) ? 1 : 0;
    }
    // Lo macizo entre la planta baja y el sótano va relleno (si no, se ve un hueco negro)
    for (let x = 0; x < W; x++) {
      let low = H - 1; while (low > 0 && Q[low * W + x] !== 1) low--;
      for (let y = Math.max(0, G[x] - y0); y < low; y++) if (!Q[y * W + x]) Q[y * W + x] = 2;
    }
  }

  /** Distancia a lo que tapa la luz (o, con inv, a lo que no): lo que leen los rayos del juego */
  private lightField(solid: Uint8Array, inv: boolean) {
    const { W, H } = this.f, o = new Float32Array(W * H);
    for (let i = 0; i < o.length; i++) o[i] = (solid[i] === 1) !== inv ? 0 : 1e4;
    chamfer(o, W, H, false);
    for (let y = 0; y < H; y++) { o[y * W] = o[y * W + 1]; o[y * W + W - 1] = o[y * W + W - 2]; }
    for (let x = 0; x < W; x++) { o[x] = o[W + x]; o[(H - 1) * W + x] = o[(H - 2) * W + x]; }
    return o;
  }

  /** Los anillos de la pared cortada, como los de un tronco */
  private rings(x: number, y: number, inn: number) { return Math.sin((inn + (this.ringN.at(x, y) - 0.5) * 9) * 1.15); }

  /** Solo dibujo: donde un suelo fino toca la pared, ella acaba en una punta redondeada por delante de él, en vez de en un tajo */
  private tuck(tiles: Uint8Array, Q: Uint8Array) {
    const { W, H } = this.f, at = (x: number, y: number) => x >= 0 && x < W && y >= 0 && y < H ? tiles[y * W + x] : 0;
    for (let x = 1; x < W - 1; x++) for (const dir of [1, -1]) for (let y = 0; y < H; y++) {
      const cut = (r: number) => at(x, r) === 3 && at(x - dir, r) === 2;
      if (!cut(y)) continue;
      const top = y; while (cut(y)) y++;
      const tall = y - top, long = tall * 0.9 + 5;
      if (tall < 5) continue;
      let mid = (top + y) >> 1;
      for (let k = 0; k < long && at(x + dir * k, mid) === 3; k++) {
        const c = x + dir * k; let a = mid, b = mid;
        while (at(c, a - 1) === 3) a--;
        while (at(c, b + 1) === 3) b++;
        mid = (a + b) >> 1;
        const half = (b - a + 1) / 2 * Math.sqrt(1 - (k / long) ** 2) + (this.edge.at(c, mid) - 0.5) * 3 * Math.min(1, k / 6);
        for (let r = a; r <= b; r++) if (Math.abs(r - (a + b) / 2) < half) Q[r * W + c] = 2;
      }
    }
  }

  /** El mapa de obstáculos (occ) y la altura de cada píxel (Y) */
  private sculpt({ Q, solid, out, inn, rim, Y }: Pick<Inside, 'Q' | 'solid' | 'out' | 'inn' | 'Y'> & { rim: Float32Array }, occ: Uint8ClampedArray) {
    const { bow, dune, crease, dust, chip, grit, gritW, face: { D, E, K, Z } } = this, { W, H, x0, y0, G } = this.f;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, px = x + x0, dep = y + y0 - G[x];
      occ[i * 4] = fieldByte(solid[i] ? -inn[i] + 0.5 : out[i] - 0.5);
      occ[i * 4 + 1] = fieldByte(D[i] < 0 || Q[i] & 1 ? Math.max(dep, Math.min(E[i], 24) + 1) : dep);
      occ[i * 4 + 2] = grit[(y >> 2) * gritW + (x >> 2)]; occ[i * 4 + 3] = 255;
      // Hacia los bordes de la imagen se funde con el mapa del terreno: si no, se nota la costura
      const f = Math.min(1, Math.min(x, W - 1 - x, y, H - 1 - y) / 24); if (f < 1) for (let k = 0; k < 4; k++) occ[i * 4 + k] *= f;
      if (Q[i] === 1) {
        // Pared del fondo: hundida lejos de los bordes, con costillas que la recorren y pliegues
        const e = Math.min(out[i], 34), w = px + (bow.at(x, y) - 0.5) * 60, rib = Math.abs(((w / 27) % 1 + 1) % 1 - 0.5) * 2, a = crease.at(x, y) - 0.5;
        let z = -Math.sqrt(1 - (1 - e / 34) ** 2) * 20;
        z += (1 - rib * rib) * 7 * sm(3, 16, e) + (dune.at(x, y) - 0.5) * 11;
        z -= 3 * Math.exp(-((a * 22) ** 2));
        z += (dust.at(x, y) - 0.5) * 1.4; Y[i] = z;
      } else if (Q[i] === 3) Y[i] = Math.min(rim[i], 5) * 1.1 + this.rings(x, y, rim[i]) * 0.7;
      else if (Q[i] === 2) Y[i] = K[i] === SPIKE ? Z[i] : 6 + Math.min(rim[i], 5) * 1.3 + this.rings(x, y, rim[i]) * 1.3 * sm(20, 5, rim[i]) + (chip.at(x, y) - 0.5) * 2;
    }
  }

  /** Manchas de sol: la luz de cada agujero de la fachada cae en la pared del fondo, más abajo y al lado contrario del sol */
  private sunPatches() {
    const { sun, face: { holes } } = this, { W, H, S, x0, y0 } = this.f, patch = new Float32Array(W * H);
    for (const h of holes) {
      const cx = h.x - x0 - sun[0] * 26, cy = h.y - y0 - sun[1] * 26, c = Math.cos(h.a), s = Math.sin(h.a), m = Math.max(h.rx, h.ry) * 1.5;
      for (let y = Math.max(0, cy - m | 0); y < Math.min(H, cy + m); y++) for (let x = Math.max(0, cx - m | 0); x < Math.min(W, cx + m); x++) {
        const dx = x - cx, dy = y - cy, q = Math.hypot((dx * c + dy * s) / h.rx, (-dx * s + dy * c) / (h.ry * 1.15)) + (noise((x + x0) / 6, (y + y0) / 6, S + 70) - 0.5) * 0.35;
        if (q < 1.1) patch[y * W + x] = Math.max(patch[y * W + x], 1 - sm(0.75, 1.1, q));
      }
    }
    return patch;
  }

  /** Color y normal. En la opacidad de la normal: 253 = bajo tierra */
  private paint({ Q, out, rim, Y }: Pick<Inside, 'Q' | 'out' | 'Y'> & { rim: Float32Array }, col: Uint8ClampedArray, nor: Uint8ClampedArray) {
    const { r, cutTone, backTone, face: { K, skin } } = this, { W, H, x0, y0, G } = this.f, patch = this.sunPatches();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, q = Q[i]; if (!q) continue;
      const no = q === 1 ? Y[i] : Y[i] - 2.5;
      r.slope(i, x, y, (j) => Q[j] === q ? Y[j] : no);
      // (el pellejo de la fachada, también por dentro; en los suelos finos no: que se lean)
      const h = pelt(this.tiles, x + x0, y + y0), rough = q === 3 || K[i] === SPIKE ? 0 : q === 1 ? 0.8 : 0.6;
      const gx = r.gx - h.x * rough, gy = r.gy - h.y * rough, l = Math.hypot(gx, gy, 1);
      nor[i * 4] = (-gx / l * 0.5 + 0.5) * 255; nor[i * 4 + 1] = (-gy / l * 0.5 + 0.5) * 255;
      nor[i * 4 + 2] = q === 2 ? 255 : patch[i] * 120; nor[i * 4 + 3] = y + y0 > G[x] + 1 ? 253 : 255;
      let v: V3;
      if (q === 1) v = toned(skin, clamp(1.9 + Y[i] * 0.05 + (backTone.at(x, y) - 0.5) * 1.4 - sm(9, 0, out[i]) * 1.1, 0, 3) + h.t);
      else if (q === 3) {
        const lip = Q[i - W] === 1 || Q[i - 2 * W] === 1, k = lip ? PLANK_LIP : PLANK * (1 + 0.16 * this.rings(x, y, rim[i])), s = skin[lip ? 1 : 0];
        v = [s[0] * k, s[1] * k, s[2] * k];
      } else if (K[i] === SPIKE) v = BONE[1];
      else v = toned(skin, clamp(2.6 - rim[i] * 0.06 + this.rings(x, y, rim[i]) * 0.8 * sm(20, 5, rim[i]) + (cutTone.at(x, y) - 0.5) * 0.8, 1, 4) + h.t * 0.6);
      col[i * 4] = v[0]; col[i * 4 + 1] = v[1]; col[i * 4 + 2] = v[2]; col[i * 4 + 3] = 255;
    }
  }
}
