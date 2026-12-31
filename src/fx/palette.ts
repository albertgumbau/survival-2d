import { BufferImageSource, Filter, GlProgram, Texture, defaultFilterVert } from 'pixi.js';
import { Lighting } from '../render/lighting';
import { BLOOD_TONES, GREEN_TONES, FLASH_COLOR, PALETTE_COLORS, CAVE_BACKGROUND_COLOR, CAVE_WALL_TEXTURE, CAVE_WALL_BRIGHTNESS, BACK_TINT, BACK_BASE, SHAFT_LIGHT, BADLANDS_SHAFT, SHAFT_WALL_AIR, LIGHT_KNEE, LIGHT_BURN, WATER_COLOR, WATER_DEEP_COLOR, WATER_TINT, WATER_TINT_MAX, WATER_TINT_DEPTH } from '../config';

// Paleta: el terreno y los sprites, ya dibujados. Cada píxel pasa al color más parecido de una paleta corta, así no quedan
// degradados finos. La paleta sale de un octree (cuantización de Gervautz-Purgathofer) alimentado con los colores que el
// juego puede dar: sus texturas y sprites bajo las luces de este cielo. El cielo queda fuera (su degradado es suave). No se saca de cada fotograma:
// los colores saltarían al moverse. Solo se rehace al cambiar el cielo.

type RGB = [number, number, number];
const DEPTH = 6;       // niveles del octree
const LUT = 48;        // lado de la tabla color → paleta (en raíz cuadrada: más finura en lo oscuro)

interface Node { n: number; r: number; g: number; b: number; kids: (Node | undefined)[] | null }
const node = (leaf: boolean): Node => ({ n: 0, r: 0, g: 0, b: 0, kids: leaf ? null : new Array(8) });

/** Los `count` colores que mejor resumen la lista (r, g, b de 0 a 255 y peso, seguidos) */
function octreePalette(colors: number[], count: number): RGB[] {
  const root = node(false);
  const levels: Node[][] = Array.from({ length: DEPTH }, () => []);
  levels[0].push(root);
  let leaves = 0;
  for (let i = 0; i < colors.length; i += 4) {
    const r = colors[i], g = colors[i + 1], b = colors[i + 2], w = colors[i + 3];
    let at = root;
    for (let d = 0; d < DEPTH; d++) {
      const s = 7 - d, k = ((r >> s) & 1) << 2 | ((g >> s) & 1) << 1 | ((b >> s) & 1);
      let next = at.kids![k];
      if (!next) {
        next = at.kids![k] = node(d === DEPTH - 1);
        if (next.kids) levels[d + 1].push(next); else leaves++;
      }
      at = next;
    }
    at.n += w; at.r += r * w; at.g += g * w; at.b += b * w;
  }
  // Se juntan las hojas de los nodos más hondos, los de menos peso antes, hasta que quedan las que se piden
  for (let d = DEPTH - 1; d >= 0 && leaves > count; d--) {
    const sum = (q: Node) => q.kids!.reduce((s, c) => s + (c ? c.n : 0), 0);
    for (const q of levels[d].map((q) => ({ q, w: sum(q) })).sort((a, b) => a.w - b.w).map((e) => e.q)) {
      if (leaves <= count) break;
      const kids = q.kids!.filter((c): c is Node => !!c);
      for (const c of kids) { q.n += c.n; q.r += c.r; q.g += c.g; q.b += c.b; }
      q.kids = null;
      leaves -= kids.length - 1;
    }
  }
  const out: RGB[] = [];
  const walk = (q: Node) => { if (q.kids) q.kids.forEach((c) => c && walk(c)); else out.push([q.r / q.n, q.g / q.n, q.b / q.n]); };
  walk(root);
  return out;
}

const HUE = 2;         // cuánto más pesa el tono que el brillo al elegir color: una piedra cambia de claro a oscuro, no de rojo a verde

/** El color de L (Oklab, de tres en tres) más parecido a (x, y, z). Se llama millones de veces: sin objetos de por medio */
function nearest(x: number, y: number, z: number, L: Float64Array): number {
  let best = 0, bd = Infinity;
  for (let k = 0; k < L.length; k += 3) {
    const a = x - L[k];
    let d = a * a;
    if (d >= bd) continue;
    const b = y - L[k + 1], c = z - L[k + 2];
    d = d + b * b + c * c;
    if (d < bd) { bd = d; best = k; }
  }
  return best / 3;
}

/** Afina la paleta del octree (que junta por cubos de RGB, sin mirar el tono): cada color pasa a la media de los que le tocan */
function refine(pal: RGB[], colors: number[], passes: number) {
  const n = colors.length / 4, labs = new Float64Array(n * 3), lin = Float64Array.from({ length: 256 }, (_, v) => linear(v));
  for (let i = 0; i < n; i++) lab(lin[colors[i * 4]], lin[colors[i * 4 + 1]], lin[colors[i * 4 + 2]], labs, i * 3);
  for (let p = 0; p < passes; p++) {
    const L = labPalette(pal), sum = new Float64Array(pal.length * 4);
    for (let i = 0; i < n; i++) {
      const s = nearest(labs[i * 3], labs[i * 3 + 1], labs[i * 3 + 2], L) * 4, w = colors[i * 4 + 3];
      for (let c = 0; c < 3; c++) sum[s + c] += colors[i * 4 + c] * w;
      sum[s + 3] += w;
    }
    for (let k = 0; k < pal.length; k++) { const s = k * 4, w = sum[s + 3]; if (w > 0) pal[k] = [sum[s] / w, sum[s + 1] / w, sum[s + 2] / w]; }
  }
}

/** Un canal (0 a 255) en luz lineal */
const linear = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };

/** De luz lineal a Oklab (con el tono por HUE), escrito en out[o..]: la distancia entre dos colores se parece a la que ve el ojo */
function lab(r: number, g: number, b: number, out: Float64Array, o: number) {
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0815 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  out[o] = 0.2105 * l + 0.7936 * m - 0.0041 * s;
  out[o + 1] = HUE * (1.978 * l - 2.4286 * m + 0.4506 * s);
  out[o + 2] = HUE * (0.0259 * l + 0.7828 * m - 0.8087 * s);
}
function labPalette(pal: RGB[]) {
  const L = new Float64Array(pal.length * 3);
  pal.forEach((c, k) => lab(linear(c[0]), linear(c[1]), linear(c[2]), L, k * 3));
  return L;
}

/** El color de la paleta más parecido a c (para los shaders: hay que darles Palette.resources) */
export const TO_PALETTE = `
uniform sampler2D uLut;
vec3 toPalette(vec3 c) {
  ivec3 i = ivec3(sqrt(clamp(c, 0.0, 1.0)) * ${(LUT - 1).toFixed(1)} + 0.5);
  return texelFetch(uLut, ivec2(i.r + i.b * ${LUT}, i.g), 0).rgb;
}
`;

export const PALETTE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
uniform sampler2D uTexture;
${TO_PALETTE}out vec4 fragColor;
void main() {
  vec4 c = texture(uTexture, vTextureCoord);
  fragColor = c.a < 0.999 ? c : vec4(toPalette(c.rgb), c.a);     // (el cielo, con o sin haz de luz delante, tal cual)
}
`;

export class Palette {
  readonly filter: Filter;
  private readonly data = new Uint8Array(LUT * LUT * LUT * 4);
  private readonly lut = new BufferImageSource({ resource: this.data, width: LUT * LUT, height: LUT, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'nearest' });
  readonly resources = { uLut: this.lut, uLutSampler: this.lut.style };
  private readonly albedo: number[] = [];

  /** textures = todo lo que se dibuja (terreno y sprites); la primera, la roca (también es la de la pared del fondo). greys = colores sueltos que se añaden: [r, g, b, cuántos] */
  constructor(textures: Texture[], greys: number[][] = []) {
    const seen = new Set<unknown>();
    for (const t of textures) {
      if (seen.has(t.source)) continue;
      seen.add(t.source);
      const cv = document.createElement('canvas');
      cv.width = t.source.width; cv.height = t.source.height;
      const ctx = cv.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(t.source.resource as CanvasImageSource, 0, 0);
      const px = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const solid: number[] = [];
      for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) solid.push(i);
      // La misma cantidad de cada textura: que una imagen grande no se quede con la paleta
      const n = Math.min(160, solid.length);
      for (let k = 0; k < n; k++) { const i = solid[Math.floor(k * solid.length / n)]; this.albedo.push(px[i], px[i + 1], px[i + 2]); }
    }
    for (const [r, g, b, n] of greys) for (let k = 0; k < n; k++) this.albedo.push(r, g, b);
    this.filter = new Filter({ glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: PALETTE_FRAGMENT }), resources: this.resources });
  }

  /** Rehace la paleta para este cielo */
  rebuild(light: Lighting) {
    const cols: number[] = [];
    // (con la misma compresión de lo muy iluminado que en los shaders: expose)
    const K = LIGHT_KNEE * 255;
    const add = (r: number, g: number, b: number, w: number) => {
      const m = Math.max(r, g, b);
      if (m > K) { const top = K + (255 - K) * (1 - Math.exp((K - m) / (255 - K))), e = top / m, f = (v: number, k: number) => v * e * e + top * LIGHT_BURN[k] * (1 - e); r = f(r, 0); g = f(g, 1); b = f(b, 2); }
      cols.push(...[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v)))), w);
    };
    const hex = (h: number): RGB => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
    const flash = hex(FLASH_COLOR).map((v) => v / 255);
    const lights: RGB[] = [];
    const mix = (sun: number, amb: number, cave: number, fl: number) => lights.push([0, 1, 2].map((i) => light.sunColor[i] * sun + light.ambient[i] * amb + light.caveLight[i] * cave + flash[i] * fl) as RGB);
    for (const s of [0, 0.2, 0.45, 0.7, 1]) mix(s, 1, 0, 0);
    for (const a of [0.15, 0.4, 0.7]) mix(0, a, 0, 0);
    mix(0, 0, 0.5, 0); mix(0, 0, 1, 0); mix(0, 0, 1, 0.4); mix(0, 0, 1, 0.9);
    const A = this.albedo;
    for (let i = 0; i < A.length; i += 3) for (const l of lights) add(A[i] * l[0], A[i + 1] * l[1], A[i + 2] * l[2], 1);
    // La pared del fondo (la misma cuenta que en shaders/terrain.ts), de su sombra a pleno haz, con más o menos polvo
    // iluminado encima (shaftColor). Ocupa mucho: pesa más, o sus piedras saltarían entre tonos que no son suyos
    const cave = hex(CAVE_BACKGROUND_COLOR);
    const top = Math.max(...light.sunColor, 1e-3), day = light.day;
    const dust = light.sunColor.map((v, k) => (v / top) ** 1.15 * ([0.85, 0.92, 1][k] * (1 - day) + [1, 0.82, 0.58][k] * day));
    for (let i = 0; i < 160 * 3; i += 3) for (const s of [0, 0.1, 0.25, 0.4, 0.6, 0.8, 1]) {
      const c = [0, 1, 2].map((k) => (cave[k] + (A[i + k] * CAVE_WALL_BRIGHTNESS - cave[k]) * CAVE_WALL_TEXTURE) * BACK_TINT[k] * (light.ambient[k] * BACK_BASE + light.sunColor[k] * SHAFT_LIGHT * s));
      for (const d of s > 0.05 ? [0, 0.25, 0.5, 0.75, 1] : [0]) {
        const a = BADLANDS_SHAFT * SHAFT_WALL_AIR * d * (0.45 + 0.55 * day), m = [0, 1, 2].map((k) => c[k] * (1 - 0.35 * a) + 255 * a * dust[k]);
        add(m[0], m[1], m[2], 4);
      }
    }
    // El agua (la misma cuenta que en fx/water.ts): el cielo visto a través, de la superficie a lo hondo
    const sky = [hex(light.skyTop), hex(light.skyBottom)], wc = hex(WATER_COLOR), dc = hex(WATER_DEEP_COLOR), tint = hex(WATER_TINT);
    const through = (c: number[], d: number) => {
      const a = WATER_TINT_MAX * (1 - Math.exp(-d / WATER_TINT_DEPTH)), l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
      return c.map((v, k) => v + (l * tint[k] / 255 - v) * a);
    };
    for (let i = 0; i <= 8; i++) for (const D of [12, 30, 60]) for (let j = 0; j <= 12; j++) {
      const t = j / 12, d = t * D, s = through([0, 1, 2].map((k) => sky[0][k] + (sky[1][k] - sky[0][k]) * i / 8), d);
      const lt = through([0, 1, 2].map((k) => light.ambient[k] + light.sunColor[k] * 0.5), d + 6), m = 0.45 + 0.4 * t;
      const c = [0, 1, 2].map((k) => s[k] * (1 - m) + (wc[k] + (dc[k] - wc[k]) * t) * lt[k] * m);
      add(c[0], c[1], c[2], 12);
    }
    const pal = octreePalette(cols, PALETTE_COLORS - 1);
    refine(pal, cols, 5);
    pal.push([0, 0, 0]);                               // el negro de dentro de la roca, siempre exacto
    // Los rojos de la sangre van aparte: la paleta no los tiene, y solo los gana lo que ya es casi ese rojo (nada del resto cambia)
    const blood = [...BLOOD_TONES, ...GREEN_TONES] as RGB[], B = labPalette(blood), off = (P: Float64Array, k: number) => Math.hypot(q[0] - P[k * 3], q[1] - P[k * 3 + 1], q[2] - P[k * 3 + 2]);
    const L = labPalette(pal), at = Float64Array.from({ length: LUT }, (_, i) => linear((i / (LUT - 1)) ** 2 * 255)), q = new Float64Array(3);
    for (let bi = 0; bi < LUT; bi++) for (let g = 0; g < LUT; g++) for (let r = 0; r < LUT; r++) {
      lab(at[r], at[g], at[bi], q, 0);
      const best = nearest(q[0], q[1], q[2], L), red = nearest(q[0], q[1], q[2], B), c = off(B, red) < off(L, best) * 0.6 ? blood[red] : pal[best];
      const o = (g * LUT * LUT + bi * LUT + r) * 4;
      this.data[o] = Math.round(c[0]); this.data[o + 1] = Math.round(c[1]); this.data[o + 2] = Math.round(c[2]); this.data[o + 3] = 255;
    }
    // Cada color de la paleta se queda como está
    for (const c of pal) {
      const [r, g, b] = c.map((v) => Math.round(Math.sqrt(v / 255) * (LUT - 1)));
      this.data.set(c.map(Math.round), (g * LUT * LUT + b * LUT + r) * 4);
    }
    this.lut.update();
  }
}
