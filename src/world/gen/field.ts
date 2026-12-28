import { CHUNK_SIZE, GEN_STEP, SMOOTH_PASSES, REMOVE_FLOATING_ROCK, FLOATING_ROCK_MAX_SIZE, FILL_SMALL_HOLES } from '../../config';
import { clamp } from '../../util/math';

// La rejilla del campo y las pasadas que lo limpian.
// El terreno es un CAMPO continuo: un número por punto que dice cuántos píxeles hay hasta el borde.
//   negativo = roca, positivo = aire, 0 = el borde.

export const S = GEN_STEP;
// Muestras por lado de chunk. El campo se calcula en una rejilla de una muestra cada S píxeles.
const SAMPLES = CHUNK_SIZE / S;
/** Muestras por lado que guarda cada chunk (una más, para que encaje con el chunk vecino) */
export const FIELD_SIZE = SAMPLES + 1;
/** Los valores del campo se limitan a ± este valor (en píxeles) al guardarlos */
export const FIELD_RANGE = 64;
/** Un valor del campo, guardado en un byte (128 = el borde) */
export const fieldByte = (v: number) => clamp(Math.round(128 + v / FIELD_RANGE * 127), 0, 255);

/** Los cuatro campos de un trozo en la imagen que lee la gráfica: rojo = borde, verde = bajo tierra, azul = arena, alfa = bioma de musgo */
export function fieldBytes(d: { field: Float32Array; under: Float32Array; sand: Float32Array; moss: Float32Array }): Uint8Array {
  const n = d.field.length, data = new Uint8Array(n * 4);
  for (let k = 0; k < n; k++) {
    data[k * 4] = fieldByte(d.field[k]);
    data[k * 4 + 1] = fieldByte(d.under[k]);
    data[k * 4 + 2] = Math.round(d.sand[k] * 255);
    data[k * 4 + 3] = Math.round(d.moss[k] * 255);
  }
  return data;
}

// Muestras extra alrededor de cada chunk. Se genera el chunk + este margen,
// se limpia todo junto y luego se recorta el centro. Así el suavizado y la limpieza
// dan el mismo resultado a los dos lados de cada borde de chunk.
export const PADDING = 28;
export const N = SAMPLES + PADDING * 2;
// Lo más grande que puede ser un trozo flotante para que se borre igual en todos los chunks
const MAX_SPAN = Math.min(Math.floor(FLOATING_ROCK_MAX_SIZE / S), PADDING - SMOOTH_PASSES - 1);
const MAX_HOLE = Math.floor(FILL_SMALL_HOLES / (S * S));

/** Valor interpolado de una rejilla gruesa (una muestra cada dos) en la muestra fina (i, j) */
export function lerp2(a: Float32Array, Nc: number, i: number, j: number): number {
  const ic = i >> 1, jc = j >> 1, k = jc * Nc + ic;
  const ox = i & 1, oy = j & 1;
  if (!ox && !oy) return a[k];
  if (ox && !oy) return (a[k] + a[k + 1]) * 0.5;
  if (!ox && oy) return (a[k] + a[k + Nc]) * 0.5;
  return (a[k] + a[k + 1] + a[k + Nc] + a[k + Nc + 1]) * 0.25;
}

/** Un ruido que cambia despacio, en una rejilla de K x K muestras: se calcula una de cada dos y se interpola */
export function coarse(K: number, at: (i: number, j: number) => number): (i: number, j: number) => number {
  const Nc = (K >> 1) + 2, a = new Float32Array(Nc * Nc);
  for (let i = 0; i < Nc; i++) for (let j = 0; j < Nc; j++) a[j * Nc + i] = at(i * 2, j * 2);
  return (i, j) => lerp2(a, Nc, i, j);
}

/** Suavizado [1 2 1] en horizontal y vertical: redondea esquinas y cierra túneles muy finos */
export function blur(F: Float32Array, tmp: Float32Array, N: number) {
  for (let y = 0; y < N; y++) {
    const r = y * N;
    tmp[r] = F[r];
    tmp[r + N - 1] = F[r + N - 1];
    for (let x = 1; x < N - 1; x++) tmp[r + x] = (F[r + x - 1] + 2 * F[r + x] + F[r + x + 1]) * 0.25;
  }
  for (let x = 0; x < N; x++) {
    F[x] = tmp[x];
    F[(N - 1) * N + x] = tmp[(N - 1) * N + x];
  }
  for (let y = 1; y < N - 1; y++) {
    const r = y * N;
    for (let x = 0; x < N; x++) F[r + x] = (tmp[r - N + x] + 2 * tmp[r + x] + tmp[r + N + x]) * 0.25;
  }
}

const SLAB_HOLE = 60;    // entre las losas puede haber huecos, pero no agujeritos de menos de tantas muestras
const BAD_SPECK = 12;   // trozos sueltos de menos de tantas muestras se quitan (píxeles flotantes)

/** Quita de la formación de los badlands (BG > 0 = dentro) los trozos sueltos diminutos que no tocan el borde */
export function removeSpecks(BG: Float32Array, N: number) {
  const seen = new Uint8Array(N * N), stack: number[] = [], group: number[] = [];
  for (let start = 0; start < N * N; start++) {
    if (seen[start] || !(BG[start] > 0)) continue;
    group.length = 0; stack.push(start); seen[start] = 1;
    let edge = false;
    while (stack.length) {
      const i = stack.pop()!; group.push(i);
      const x = i % N, y = (i / N) | 0;
      if (x === 0 || y === 0 || x === N - 1 || y === N - 1) edge = true;
      for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, y > 0 ? i - N : -1, y < N - 1 ? i + N : -1]) {
        if (j >= 0 && !seen[j] && BG[j] > 0) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!edge && group.length < BAD_SPECK) for (const i of group) BG[i] = -1;
  }
}

/**
 * Filos: donde el campo ronda el 0 (roca de un par de píxeles, o aire que casi es roca) sin roca de verdad cerca. Al dibujarlo, el
 * grano del borde lo deshace en puntos sueltos: se deja en aire claro
 */
export function trimSlivers(F: Float32Array, N: number, where: (k: number) => boolean) {
  const out: number[] = [];
  for (let y = 2; y < N - 2; y++) for (let x = 2; x < N - 2; x++) {
    const k = y * N + x;
    if (F[k] >= S || F[k] < -2.5 || !where(k)) continue;
    let deep = false;
    for (let j = -2; j <= 2 && !deep; j++) for (let i = -2; i <= 2; i++) if (F[k + j * N + i] < -2.5) { deep = true; break; }
    if (!deep) out.push(k);
  }
  for (const k of out) F[k] = S;
}

/**
 * Busca grupos de puntos conectados (roca o aire). Un grupo que no toca el borde de la ventana
 * está cerrado del todo:
 *  - roca cerrada (rodeada de aire) = trozo flotante → se borra si es pequeño
 *  - aire cerrado (rodeado de roca) = hueco → se rellena si es pequeño
 * slabs: ¿hay formaciones en esa columna? (entre sus losas sí puede haber huecos)
 * loose: ¿lo que hay en esa muestra, por encima de la superficie, puede ir suelto?
 */
export function cleanup(F: Float32Array, N: number, hAll: Float32Array, y0: number, loose: (k: number) => boolean, slabs: (x: number) => boolean) {
  const visited = new Uint8Array(N * N);
  const stack: number[] = [];
  const group: number[] = [];
  const toAir: number[] = [];
  const toRock: number[] = [];

  for (let start = 0; start < N * N; start++) {
    if (visited[start]) continue;
    const rock = F[start] <= 0;
    let touchesEdge = false;
    let minX = N, maxX = 0, minY = N, maxY = 0;
    let aboveSurface = false;
    group.length = 0;
    stack.push(start);
    visited[start] = 1;

    while (stack.length) {
      const i = stack.pop()!;
      group.push(i);
      const x = i % N;
      const y = (i / N) | 0;
      if (x === 0 || y === 0 || x === N - 1 || y === N - 1) touchesEdge = true;
      if (!aboveSurface && y0 + y * S < hAll[x] && loose(i)) aboveSurface = true;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0 && !visited[i - 1] && (F[i - 1] <= 0) === rock) { visited[i - 1] = 1; stack.push(i - 1); }
      if (x < N - 1 && !visited[i + 1] && (F[i + 1] <= 0) === rock) { visited[i + 1] = 1; stack.push(i + 1); }
      if (y > 0 && !visited[i - N] && (F[i - N] <= 0) === rock) { visited[i - N] = 1; stack.push(i - N); }
      if (y < N - 1 && !visited[i + N] && (F[i + N] <= 0) === rock) { visited[i + N] = 1; stack.push(i + N); }
    }

    if (touchesEdge) continue;
    if (maxX - minX >= MAX_SPAN || maxY - minY >= MAX_SPAN) continue;

    // (las losas de los badlands flotan sobre la superficie a propósito: esas no se quitan)
    if (rock && REMOVE_FLOATING_ROCK && !aboveSurface) for (const i of group) toAir.push(i);
    else if (rock && aboveSurface && group.length < BAD_SPECK) for (const i of group) toAir.push(i);   // migas sueltas de losa
    else if (!rock && group.length < (aboveSurface && slabs(minX) ? SLAB_HOLE : MAX_HOLE)) for (const i of group) toRock.push(i);
  }
  // Se aplican al final para que unas decisiones no cambien las otras
  for (const i of toAir) F[i] = S;
  for (const i of toRock) F[i] = -S;
}
