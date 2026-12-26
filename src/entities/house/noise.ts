// Ruido de las casas. Un píxel de casa mira decenas de ruidos, y casi todos caen en la misma rejilla de una columna o fila a la
// siguiente: Grid lo deja todo calculado por columnas, por filas y en los cruces, y da exactamente lo mismo que noise().

const hash = (x: number, y: number, s: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const fade = (f: number) => f * f * f * (f * (f * 6 - 15) + 10);

export function noise(x: number, y: number, s: number) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = fade(x - ix), fy = fade(y - iy);
  const a = hash(ix, iy, s), b = hash(ix + 1, iy, s), c = hash(ix, iy + 1, s), d = hash(ix + 1, iy + 1, s);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}
export const fbm = (x: number, y: number, s: number) => noise(x, y, s) * 0.55 + noise(x * 2.1, y * 2.1, s + 1) * 0.3 + noise(x * 4.3, y * 4.3, s + 2) * 0.15;

type Axis = (k: number) => number;

/** noise(ax(x), ay(y), s) para las columnas 0..w-1 y las filas 0..h-1. Los ejes, crecientes */
export class Grid {
  private ix: Int32Array; private fx: Float64Array;
  private iy: Int32Array; private fy: Float64Array;
  private T: Float64Array; private n: number; private y0: number; private m: number;

  constructor(private ax: Axis, ay: Axis, private s: number, w: number, h: number) {
    const x0 = Math.floor(ax(0)), y0 = this.y0 = Math.floor(ay(0)) - 1, n = this.n = Math.floor(ax(w - 1)) - x0 + 2, m = this.m = Math.floor(ay(h - 1)) - y0 + 4;
    this.ix = new Int32Array(w); this.fx = new Float64Array(w); this.iy = new Int32Array(h); this.fy = new Float64Array(h);
    for (let x = 0; x < w; x++) { const v = ax(x), i = Math.floor(v); this.ix[x] = i - x0; this.fx[x] = fade(v - i); }
    for (let y = 0; y < h; y++) { const v = ay(y), i = Math.floor(v); this.iy[y] = (i - y0) * n; this.fy[y] = fade(v - i); }
    this.T = new Float64Array(n * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) this.T[j * n + i] = hash(i + x0, j + y0, s);
  }

  at(x: number, y: number) {
    const T = this.T, k = this.iy[y] + this.ix[x], q = k + this.n, fx = this.fx[x], fy = this.fy[y], a = T[k], c = T[q];
    return (a + (T[k + 1] - a) * fx) * (1 - fy) + (c + (T[q + 1] - c) * fx) * fy;
  }

  /** Lo mismo, a una altura v cualquiera (ya en la escala del ruido) */
  free(x: number, v: number) {
    const i = Math.floor(v), r = i - this.y0;
    if (r < 0 || r > this.m - 2) return noise(this.ax(x), v, this.s);
    const T = this.T, k = r * this.n + this.ix[x], q = k + this.n, fx = this.fx[x], fy = fade(v - i), a = T[k], c = T[q];
    return (a + (T[k + 1] - a) * fx) * (1 - fy) + (c + (T[q + 1] - c) * fx) * fy;
  }
}

/** Lo mismo con fbm() */
export class FbmGrid {
  private a: Grid; private b: Grid; private c: Grid;
  constructor(ax: Axis, ay: Axis, s: number, w: number, h: number) {
    this.a = new Grid(ax, ay, s, w, h);
    this.b = new Grid((k) => ax(k) * 2.1, (k) => ay(k) * 2.1, s + 1, w, h);
    this.c = new Grid((k) => ax(k) * 4.3, (k) => ay(k) * 4.3, s + 2, w, h);
  }
  at(x: number, y: number) { return this.a.at(x, y) * 0.55 + this.b.at(x, y) * 0.3 + this.c.at(x, y) * 0.15; }
}
