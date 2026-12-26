import { chamfer } from '../../util/chamfer';

type At = (i: number) => number;

/** Las cuentas que se hacen sobre la imagen entera de una casa (w × h píxeles) */
export class HouseRaster {
  /** Lo que ha dado slope() */
  gx = 0;
  gy = 0;

  constructor(readonly w: number, readonly h: number) {}

  // El píxel a k de i por cada lado (en el borde de la imagen, el último)
  right(i: number, x: number, k: number) { return i + Math.min(k, this.w - 1 - x); }
  left(i: number, x: number, k: number) { return i - Math.min(k, x); }
  down(i: number, y: number, k: number) { return i + Math.min(k, this.h - 1 - y) * this.w; }
  up(i: number, y: number, k: number) { return i - Math.min(k, y) * this.w; }

  /** Lo que sube la altura z en el píxel i, hacia la derecha y hacia abajo (en gx, gy) */
  slope(i: number, x: number, y: number, z: At) {
    this.gx = (z(this.right(i, x, 1)) - z(this.left(i, x, 1))) * 0.4 + (z(this.right(i, x, 2)) - z(this.left(i, x, 2))) * 0.12;
    this.gy = (z(this.down(i, y, 1)) - z(this.up(i, y, 1))) * 0.4 + (z(this.down(i, y, 2)) - z(this.up(i, y, 2))) * 0.12;
  }

  /**
   * f en cada píxel, para distancias de las que solo importa lo de cerca del borde. Se miran primero los cruces de una rejilla: el cuadro
   * que tiene los cuatro lejos (por fuera, más de hi; por dentro, menos de lo) se rellena, y solo se calculan píxel a píxel los demás
   */
  near(f: (x: number, y: number) => number, lo: number, hi: number) {
    const W = this.w, H = this.h, B = 4, n = Math.ceil(W / B) + 1, m = Math.ceil(H / B) + 1;
    const o = new Float32Array(W * H), N = new Float32Array(n * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) N[j * n + i] = f(Math.min(i * B, W - 1), Math.min(j * B, H - 1));
    for (let j = 0; j < m - 1; j++) for (let i = 0; i < n - 1; i++) {
      const k = j * n + i, a = N[k], b = N[k + 1], c = N[k + n], d = N[k + n + 1], xb = Math.min(W, (i + 1) * B), yb = Math.min(H, (j + 1) * B);
      const all = Math.min(a, b, c, d) > hi ? hi : Math.max(a, b, c, d) < lo ? lo : NaN;
      for (let y = j * B; y < yb; y++) for (let x = i * B; x < xb; x++) o[y * W + x] = all === all ? all : f(x, y);
    }
    return o;
  }

  /** Lo lejos que está cada píxel con algo del más cercano sin nada */
  depth(solid: (i: number) => boolean) {
    const E = new Float32Array(this.w * this.h);
    for (let i = 0; i < E.length; i++) E[i] = solid(i) ? 1e4 : 0;
    return chamfer(E, this.w, this.h, false);
  }

  /**
   * Media de los vecinos que son casa (D < 0), primero de lado y luego de arriba abajo. La suma va corriendo: entra uno y sale otro
   * (en los bordes de la imagen se repite el último)
   */
  blur(src: Float32Array, r: number, D: Float32Array) {
    const { w: W, h: H } = this, o = new Float32Array(W * H), t = new Float32Array(W * H);
    const run = (from: Float32Array, to: Float32Array, a: number, step: number, len: number) => {
      let s = 0, n = 0;
      const last = len - 1;
      const add = (k: number, q: number) => { const j = a + (k < 0 ? 0 : k > last ? last : k) * step; if (D[j] < 0) { s += from[j] * q; n += q; } };
      for (let k = -r; k <= r; k++) add(k, 1);
      for (let k = 0; k < len; k++) { const j = a + k * step; if (D[j] < 0) to[j] = s / n; add(k + r + 1, 1); add(k - r, -1); if (!n) s = 0; }
    };
    for (let y = 0; y < H; y++) run(src, t, y * W, 1, W);
    for (let x = 0; x < W; x++) run(t, o, x, W, H);
    return o;
  }
}
