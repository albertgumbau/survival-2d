// Andar pegado a la roca: el contorno, punto a punto. Lo usan los bichos que van por suelos, paredes y techos

/** Un punto de la superficie y hacia dónde está el aire */
export interface Spot { x: number; y: number; nx: number; ny: number }
type Solid = (x: number, y: number) => boolean;

/** El punto siguiente del contorno, a `step` px hacia dir (1 / -1). Gira alrededor de q desde la roca hasta dar con el aire. null = no hay por dónde */
export function march(q: Spot, dir: number, step: number, solid: Solid): Spot | null {
  const a0 = Math.atan2(-q.ny, -q.nx), turn = -dir * (Math.PI / 12);
  const hit = (a: number) => solid(q.x + Math.cos(a) * step, q.y + Math.sin(a) * step);
  let k = 0;
  while (k < 8 && !hit(a0 + turn * k)) k++;                 // (en una punta muy fina, la roca puede no estar justo debajo)
  if (k === 8) return null;
  while (k < 23 && hit(a0 + turn * k)) k++;
  if (k === 23) return null;
  let lo = a0 + turn * (k - 1), hi = a0 + turn * k;
  for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; if (hit(m)) lo = m; else hi = m; }
  const tx = Math.cos(hi), ty = Math.sin(hi);
  return { x: q.x + tx * step, y: q.y + ty * step, nx: ty * dir, ny: -tx * dir };
}

/** El borde exacto de la roca cerca de (x, y), que está dentro o pegado a ella, yendo hacia el aire (nx, ny) */
export function edge(x: number, y: number, nx: number, ny: number, solid: Solid): Spot {
  let lo = -2, hi = 3;
  for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (solid(x + nx * m, y + ny * m)) lo = m; else hi = m; }
  return { x: x + nx * lo, y: y + ny * lo, nx, ny };
}
