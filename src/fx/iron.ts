import { BufferImageSource } from 'pixi.js';
import { MONITOR } from '../config';
import { gpuHash, gpuNoise } from '../util/random';
import { clamp, clamp01, smoothstep } from '../util/math';

// El hierro del monitor. Se hace una vez (y al cambiar el alto de la pantalla): aquí puede ser todo lo complicado que haga falta, y pintarlo
// no cuesta nada. Va como el de verdad: chapa oscura con su cascarilla y arañazos; el óxido la levanta, es mate y va por edades (cerco naranja donde
// come, pardo rojizo y casi negro donde lleva años); empieza en las juntas, los remaches y los cantos, y el agua lo arrastra hacia abajo.

type RGB = [number, number, number];
const { wide: W, glass: G, top: T, bottom: B, bar: BAR } = MONITOR;
const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const fbm = (x: number, y: number) => gpuNoise(x, y) * 0.53 + gpuNoise(x * 2.1 + 17, y * 2.1 + 5) * 0.29 + gpuNoise(x * 4.3 + 41, y * 4.3 + 29) * 0.18;

const STEEL: RGB = [0.27, 0.28, 0.29], WORN: RGB = [0.52, 0.52, 0.51], STAIN: RGB = [0.3, 0.215, 0.145];
/** Las edades del óxido, de lo recién comido a lo viejo */
const AGES: [number, RGB][] = [[0, [0.3, 0.22, 0.15]], [0.14, [0.5, 0.31, 0.16]], [0.34, [0.37, 0.215, 0.12]], [0.62, [0.255, 0.15, 0.095]], [1, [0.15, 0.1, 0.075]]];
const age = (t: number): RGB => { for (let i = 1; i < AGES.length; i++) if (t <= AGES[i][0]) return mix3(AGES[i - 1][1], AGES[i][1], (t - AGES[i - 1][0]) / (AGES[i][0] - AGES[i - 1][0])); return AGES[AGES.length - 1][1]; };

/** tall = alto de la pantalla (px de juego). look: color, y en alfa lo que refleja. shape: hacia dónde mira (x, y) y lo hundido que está (z) */
export function ironwork(tall: number) {
  const n = W * tall, bump = new Float32Array(n), rust = new Float32Array(n), look = new Uint8Array(n * 4), shape = new Uint8Array(n * 4), low = tall - B;
  const rivets: [number, number][] = [[4, 5], [W - 5, 5]];
  const rivet = (x: number, y: number) => { let d = 9; for (const [a, b] of rivets) d = Math.min(d, Math.hypot(x - a, y - b)); return d; };
  const frame = (x: number, y: number) => x >= G || y < T || y >= low;
  /** Lo que sobresale la chapa: cantos redondeados, y los remaches */
  const plate = (x: number, y: number) => {
    const out = Math.min(W - 0.5 - x, y + 0.5, tall - y - 0.5), glass = x < G && y >= T && y < low ? 0 : Math.max(x - G + 1, Math.max(T - y, y - low + 1) * (x < G ? 1 : 0));
    const slot = x >= 1 && x < G && Math.abs(y - BAR) < 1 ? -0.9 : 0, d = rivet(x, y);
    return Math.min(1, out / 1.6) * 1.3 + Math.min(1, glass / 1.7) * 1.3 + slot + (d < 2.3 ? Math.sqrt(1 - (d / 2.3) ** 2) * 2.4 : d < 3.2 ? -0.5 : 0);
  };
  for (let y = 0, k = 0; y < tall; y++) for (let x = 0; x < W; x++, k++) {
    const bend = (fbm(x * 0.07 + 9, y * 0.07) - 0.5) * 9, m = fbm((x + bend) * 0.085 + 3, (y - bend) * 0.075 + 11);
    // Prende donde se queda el agua: bajo la barra, junto al cristal, en los remaches y en los cantos
    const seam = Math.max(x < G ? Math.exp(-Math.abs(y - T) / 2.4) : 0, Math.exp(-rivet(x, y + 0.6) / 1.8), 0.7 * Math.exp(-(W - 1 - x) / 1.3), y >= low ? 0.8 : 0);
    const r = rust[k] = clamp01((m + seam * 0.1 - 0.515) / 0.24) * (rivet(x, y) < 1.8 ? 0.15 : 1);         // (la cabeza del remache, pelada por el roce)
    // Levantado y rugoso; en la chapa, alguna picadura
    const pit = fbm(x * 0.55 + 70, y * 0.55 + 31);
    bump[k] = plate(x, y) + (r > 0 ? 0.3 + (gpuNoise(x * 0.3 + 50, y * 0.3) - 0.5) * 1.1 * Math.min(1, r * 3) : pit > 0.78 ? -0.35 : 0);
  }
  for (let y = 0, k = 0; y < tall; y++) for (let x = 0; x < W; x++, k++) {
    if (!frame(x, y)) continue;
    const at = (a: number, b: number) => bump[clamp(b, 0, tall - 1) * W + clamp(a, 0, W - 1)];
    const nx = (at(x - 1, y) - at(x + 1, y)) * 0.75, ny = (at(x, y - 1) - at(x, y + 1)) * 0.75, r = rust[k], grain = gpuHash(x + 7, y + 3) - 0.5;
    const sunk = clamp01(0.5 + (at(x, y) - (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) / 4) * 0.55);
    let c: RGB = STEEL, gloss: number;
    // La chapa: nubes de cascarilla, los cantos pelados por el roce y arañazos largos
    c = mix3(c, [0.17, 0.175, 0.185], smoothstep(0.42, 0.68, fbm(x * 0.13 + 88, y * 0.1 + 4)) * 0.8);
    const edge = Math.max(smoothstep(0.35, 1, Math.hypot(nx, ny)) * (nx - ny > 0 ? 1 : 0.35), rivet(x, y) < 1 ? 0.5 : 0), scratch = gpuNoise(x * 0.9 + y * 0.55 + 200, (y - x * 0.4) * 0.07 + 13) > 0.88 ? 0.3 : 0;
    const bare = clamp01(edge * smoothstep(0.3, 0.7, gpuNoise(x * 0.12 + 5, y * 0.09 + 60)) + scratch);
    c = mix3(c, WORN, bare); gloss = 0.55 + 0.45 * bare - 0.2 * smoothstep(0.42, 0.68, fbm(x * 0.13 + 88, y * 0.1 + 4));
    // Lo que ha escurrido: de cada mancha de arriba, hacia abajo y perdiéndose
    let run = 0;
    for (let d = 1; d < 22; d++) if (y - d >= 0 && rust[k - d * W] > 0.12) { run = (1 - d / 22) * smoothstep(0.4, 0.75, gpuNoise(x * 0.85 + 31, 7.5)); break; }
    if (y >= low) run = 0;
    c = mix3(c, STAIN, run * 0.75); gloss *= 1 - run * 0.6;
    if (r > 0) { c = age(clamp01(r + (gpuNoise(x * 0.24 + 13, y * 0.24 + 77) - 0.5) * 0.5)); gloss = 0.04; }
    const v = 1 + grain * 0.07;
    look.set([c[0] * 255 * v, c[1] * 255 * v, c[2] * 255 * v, gloss * 255], k * 4);
    shape.set([clamp01(0.5 + nx * 0.4) * 255, clamp01(0.5 + ny * 0.4) * 255, sunk * 255, 255], k * 4);
  }
  const make = (resource: Uint8Array) => new BufferImageSource({ resource, width: W, height: tall, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'nearest' });
  return { look: make(look), shape: make(shape) };
}
