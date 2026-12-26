// Números "aleatorios" que siempre salen iguales para la misma entrada (todo el mundo sale de la semilla)

/** Generador de números aleatorios con semilla */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Semilla estable para el cuadrado (i, j) */
export function hashInt(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Hash entero de dos números → 0..1 */
export function hash01(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Hash entero de tres números → 0..1 */
export function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c + 0x1b873593, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Hash de una secuencia (semilla, celda, k) → 0..1. El de las cubetas de agua */
export function hashSeq(seed: number, c: number, k: number): number {
  let h = Math.imul(seed ^ 0x51ed27, 0x85ebca6b) ^ Math.imul(c * 31 + k, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

// Los mismos hash y ruido que los shaders (shaders/common.ts): para saber en la CPU lo que pinta la GPU
export function gpuHash(x: number, y: number): number {
  const ux = Math.imul(x | 0, 1597334673) >>> 0, uy = Math.imul(y | 0, 3812015801 | 0) >>> 0;
  let n = Math.imul((ux ^ uy) >>> 0, 1597334673) >>> 0;
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967295;
}
export function gpuNoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = gpuHash(ix, iy), b = gpuHash(ix + 1, iy), c = gpuHash(ix, iy + 1), d = gpuHash(ix + 1, iy + 1);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

/** Al azar de verdad (cada vez sale otra cosa), entre a y b */
export const rnd = (a: number, b: number) => a + Math.random() * (b - a);
