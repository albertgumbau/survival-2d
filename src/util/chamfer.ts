/**
 * Lo lejos que está cada casilla de la más cercana a 0 (barrido de chaflán: 1 de lado, 1.414 en diagonal). D trae 0 en unas y un
 * número enorme en las demás, y se cambia ahí mismo. sides = false: la rejilla
 * sigue más allá de los lados, así que esas dos columnas no se tocan
 */
export function chamfer(D: Float32Array, w: number, h: number, sides: boolean): Float32Array {
  const f = Math.fround, m = sides ? 0 : 1, right = w - 1, bottom = h - 1;
  for (let y = m; y < h; y++) for (let x = m, i = y * w + m; x < w - m; x++, i++) {
    let e = D[i], t; if (e === 0) continue;
    if (x > 0 && (t = D[i - 1] + 1) < e) e = f(t);
    if (y > 0) {
      if ((t = D[i - w] + 1) < e) e = f(t);
      if (x > 0 && (t = D[i - w - 1] + 1.414) < e) e = f(t);
      if (x < right && (t = D[i - w + 1] + 1.414) < e) e = f(t);
    }
    D[i] = e;
  }
  for (let y = bottom - m; y >= 0; y--) for (let x = right - m, i = y * w + x; x >= m; x--, i--) {
    let e = D[i], t; if (e === 0) continue;
    if (x < right && (t = D[i + 1] + 1) < e) e = f(t);
    if (y < bottom) {
      if ((t = D[i + w] + 1) < e) e = f(t);
      if (x < right && (t = D[i + w + 1] + 1.414) < e) e = f(t);
      if (x > 0 && (t = D[i + w - 1] + 1.414) < e) e = f(t);
    }
    D[i] = e;
  }
  return D;
}
