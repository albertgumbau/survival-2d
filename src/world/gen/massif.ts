import { mulberry32 } from '../../util/random';
import { clamp01, mix, smooth01 } from '../../util/math';
import { Noise } from '../noise';

// Un macizo: el terreno entre dos valles, desgastado como el de verdad. Es un trozo de mundo con fondo (x, z) que parte de un bulto suave y
// en cada paso (a) los ríos excavan, más cuanta más agua llevan, y (b) lo que queda demasiado empinado se derrumba hasta el ángulo que su
// roca aguanta: la dura hace pared, la blanda ladera. El juego es el corte por su mitad. Cada macizo se calcula solo, sin mirar a los demás:
// en los valles de sus extremos la altura ya está dada, así que casa con el de al lado.

export type MassifKind = 'sierra' | 'monte' | 'mesa';
export interface MassifSpec { kind: MassifKind; seed: number; x0: number; x1: number; /** altura del valle en cada extremo y lo que sube el macizo (px, hacia arriba) */ h0: number; h1: number; rise: number }

const D = 32;                            // celda de la simulación
interface Rock { /** lo que excava el agua, lo que se deshace el suelo, ángulo de derrumbe de la roca blanda y de la dura */ k: number; creep: number; soft: number; hard: number; /** capas duras (solo la mesa): grosor medio, y cuánta roca dura hay */ layer: number; share: number; steps: number }
const ROCK: Record<MassifKind, Rock> = {
  sierra: { k: 0.05, creep: 0.05, soft: 0.4, hard: 3, layer: 420, share: 0.35, steps: 46 },
  monte: { k: 0.04, creep: 0.16, soft: 0.26, hard: 2, layer: 380, share: 0.3, steps: 40 },
  mesa: { k: 0.045, creep: 0.03, soft: 0.62, hard: 5, layer: 250, share: 0.42, steps: 34 },
};

/** Lo que aguanta la roca a la altura h: capas de grosor desigual, algo onduladas */
function layers(seed: number, r: Rock) {
  const rng = mulberry32(seed + 71), caps: number[] = [], hard: boolean[] = [];
  let y = -9000;
  while (y < 9000) { const a = r.layer * (1 - r.share) * (0.5 + rng()), b = r.layer * r.share * (0.4 + 1.2 * rng()); caps.push(y += a); hard.push(false); caps.push(y += b); hard.push(true); }
  return (h: number) => { let a = 0, b = caps.length - 1; while (a < b) { const m = (a + b) >> 1; if (caps[m] < h) a = m + 1; else b = m; } return hard[a]; };
}

/** El perfil del macizo, un punto cada D px (hacia arriba). rock = 1 donde la ladera es de roca dura */
export function massif(m: MassifSpec): { h: Float32Array; rock: Float32Array } {
  // (con más fondo cuanto más sube: si no, la montaña no tiene sitio para sus laderas de delante y de detrás y se queda baja)
  const r = ROCK[m.kind], NZ = Math.round(Math.max(72, Math.min(150, m.rise / 24)) / 2) * 2, n = Math.max(8, Math.round((m.x1 - m.x0) / D) + 1), N = n * NZ, noise = new Noise(m.seed), rng = mulberry32(m.seed);
  const base = (u: number) => mix(m.h0, m.h1, smooth01(u));
  const h = new Float32Array(n), rock = new Float32Array(n);
  const z = new Float32Array(N), fixed = new Uint8Array(N), hardAt = layers(m.seed, r);
  const peak = 0.3 + 0.4 * rng(), sharp = m.kind === 'mesa' ? 0.2 : 0.42, off = rng() * 400;
  // Lo que aguanta la roca (0 blanda … 1 dura). En la mesa, a capas. En las montañas, por manchas grandes algo tumbadas: así una ladera no es
  // una recta de abajo arriba, sino paredones, hombros y collados de tamaños distintos
  const tilt = (rng() - 0.5) * 1.2;
  const bed = (i: number, j: number, y: number) => {
    const a = (y + tilt * i * D) / 680, b = i * D / 2300 + j * 0.03;
    // Y ningún paredón sin descanso: cada 500 px o así lo cruza una veta blanda, que deja una repisa (con un vuelo del jetpack se llega de una a otra)
    const v = (y + 0.35 * tilt * i * D) / 500 + 0.4 * noise.noise2(i * D / 800 + 30, y / 900 + off), seam = Math.abs(v - Math.floor(v) - 0.5);
    // (es lo que más se pregunta al hacer el mundo: cada ruido, solo si aún puede cambiar algo)
    if (seam <= 0.05) return 0;
    const big = 0.62 + 1.5 * noise.noise2(a + off, b), hard = big >= 1.5 ? 1 : big <= -0.5 ? 0 : smooth01(big + 0.5 * noise.noise2(a * 2.3 + 60, b * 2.1 + off));
    return hard * smooth01((seam - 0.05) / 0.08);
  };
  const bend = (i: number, j: number) => 90 * noise.noise2(i * 0.012 + off, j * 0.02);
  // ── El bulto de partida ──
  const up = new Float32Array(N);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, u = i / (n - 1), warp = 0.09 * noise.noise2(i * 0.02, j * 0.028 + 40);
    const t = clamp01(u + warp * Math.min(1, u * 6, (1 - u) * 6)), s = t < peak ? t / peak : (1 - t) / (1 - peak);
    const dome = m.kind === 'mesa' ? smooth01(s / sharp) * (0.78 + 0.3 * noise.noise2(i * 0.017 + 9, j * 0.02)) : Math.pow(s, 0.8) * (0.72 + 0.5 * noise.noise2(i * 0.022 + 5, j * 0.03 + 3));
    up[k] = Math.max(0, dome) * m.rise;
    z[k] = base(u) + up[k] * (m.kind === 'mesa' ? 1 : 0.55) + 14 * noise.fbm2(i * 0.11, j * 0.11, 3) * Math.min(1, s * 4);
    if (i === 0 || i === n - 1) fixed[k] = 1;
    // Delante y detrás el agua también sale: a unos valles que bajan hacia los de los lados
    if (j === 0 || j === NZ - 1) { fixed[k] = 1; z[k] = base(u) + up[k] * 0.16; }
  }
  // ── Ríos y derrumbes ──
  const rec = new Int32Array(N), dist = new Float32Array(N), area = new Float32Array(N), count = new Int32Array(N + 1), donors = new Int32Array(N), stack = new Int32Array(N);
  const nb = Int32Array.of(-1, 1, -n, n, -n - 1, -n + 1, n - 1, n + 1);                 // (las cuatro primeras, de lado; las otras, en diagonal)
  const bends = m.kind === 'mesa' ? Float64Array.from({ length: N }, (_, k) => bend(k % n, (k / n) | 0)) : null;
  const old = new Float32Array(N), at = new Int32Array(N + 1), rise = Float64Array.from(up, (v) => v * 1.5 / r.steps), wear = r.creep * 0.25;
  for (let step = 0; step < r.steps; step++) {
    if (m.kind !== 'mesa') for (let k = 0; k < N; k++) if (!fixed[k]) z[k] += rise[k];                // el terreno sube mientras se gasta
    if (r.creep) { const o = old; o.set(z); for (let j = 1; j < NZ - 1; j++) for (let i = 1; i < n - 1; i++) { const k = j * n + i; z[k] = o[k] + wear * (o[k - 1] + o[k + 1] + o[k - n] + o[k + n] - 4 * o[k]); } }
    for (let k = 0; k < N; k++) {
      rec[k] = k; area[k] = 1;
      if (fixed[k]) continue;
      const zk = z[k]; let best = 0, low = Infinity, to = k, len = 1;
      for (let q = 0; q < 8; q++) {
        const o = k + nb[q], zo = z[o]; if (zo < low) low = zo;
        if (zo >= zk) continue;
        const l = q < 4 ? 1 : Math.SQRT2, s = (zk - zo) / l; if (s > best) { best = s; to = o; len = l; }
      }
      if (to !== k) { rec[k] = to; dist[k] = len * D; }
      if (rec[k] === k) z[k] = low + 0.5;                                                                    // un hoyo se rellena
    }
    count.fill(0);
    for (let k = 0; k < N; k++) if (rec[k] !== k) count[rec[k] + 1]++;
    for (let k = 0; k < N; k++) count[k + 1] += count[k];
    at.set(count);
    for (let k = 0; k < N; k++) if (rec[k] !== k) donors[at[rec[k]]++] = k;
    let top = 0;
    for (let k = 0; k < N; k++) if (rec[k] === k) { stack[top++] = k; for (let q = top - 1; q < top; q++) for (let d = count[stack[q]]; d < count[stack[q] + 1]; d++) stack[top++] = donors[d]; }
    for (let q = top - 1; q >= 0; q--) { const k = stack[q]; if (rec[k] !== k) area[rec[k]] += area[k]; }
    for (let q = 0; q < top; q++) {
      const k = stack[q], o = rec[k];
      if (o === k || fixed[k]) continue;
      const i = k % n, j = (k / n) | 0, tough = bends ? +hardAt(z[k] + bends[k]) : bed(i, j, z[k]), f = r.k * mix(1, 0.35, tough) * Math.sqrt(area[k]) * D / dist[k];
      if (z[k] > z[o]) z[k] = (z[k] + f * z[o]) / (1 + f);
      z[k] = Math.min(z[k], z[o] + mix(r.soft, r.hard, tough) * dist[k]);
    }
  }
  const j = NZ >> 1;
  for (let i = 0; i < n; i++) h[i] = z[j * n + i];
  // Ni rendijas ni dedos: lo que mide menos de unos 200 px de ancho se cierra o se quita
  const run = (a: Float32Array, pick: (p: number, q: number) => number) => a.map((_, i) => { let v = a[i]; for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) v = pick(v, a[k]); return v; });
  const shut = run(run(h, Math.max), Math.min), clean = run(run(shut, Math.min), Math.max);
  for (let i = 0; i < n; i++) { const k = j * n + i; h[i] = mix(h[i], clean[i], m.kind === 'mesa' ? 1 : 0.75); rock[i] = m.kind === 'mesa' ? +hardAt(z[k] + bend(i, j)) : bed(i, j, z[k]); }
  return { h, rock };
}
