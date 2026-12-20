import { Texture } from 'pixi.js';
import {
  SUN_ANGLE, SUN_FRONT, SUN_SKY_MIX, SUN_INTENSITY, AMBIENT_INTENSITY, SKY_LIGHT_DEPTH, CAVE_AMBIENT,
  MAX_LIGHTS, LIGHT_STEPS, TEXTURE_NORMAL_BAKE, SURFACE_BG_MARGIN,
} from './config';

// Sistema de luz.
//
// Hay dos tipos de luz:
//   - La del cielo: el sol, que llega desde arriba con una dirección, y la luz ambiente que llega de todo el cielo.
//     Las dos salen del color del cielo, así que si el cielo cambia, la luz cambia con él (setSky).
//     Bajo tierra se apaga poco a poco según la profundidad, así que las cuevas quedan a oscuras.
//   - Las dinámicas: puntos de luz (antorchas, fuego, linternas...). Todavía no las usa nada, pero el shader ya
//     las suma, así que para añadir una basta con addLight().
//
// La luz se calcula por píxel de terreno en el shader, con un mapa de normales: el del borde del terreno
// (sale del propio campo del terreno) más el relieve de la textura (que se calcula de sus luces y sombras).

export type RGB = [number, number, number];

export interface PointLight {
  x: number; y: number;         // posición en el mundo (píxeles de juego)
  radius: number;               // hasta dónde llega (píxeles)
  color: number;                // 0xRRGGBB
  intensity: number;            // fuerza (1 = normal)
}

const rgb = (hex: number): RGB => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Lighting {
  skyTop = 0;
  skyBottom = 0;
  /** Sube cada vez que cambia el cielo: así se sabe cuándo hay que redibujarlo */
  version = 0;

  sunDir: [number, number, number] = [0, -1, 0];
  sunColor: RGB = [1, 1, 1];
  ambient: RGB = [0.5, 0.5, 0.5];
  /** Luz de las cuevas profundas, donde ya no llega el cielo */
  caveLight: RGB = [0.3, 0.3, 0.3];

  readonly lights: PointLight[] = [];

  constructor(skyTop: number, skyBottom: number) {
    this.setSunAngle(SUN_ANGLE);
    this.setSky(skyTop, skyBottom);
  }

  /** Cambia el cielo. La luz del sol y la ambiente se recalculan a partir de sus colores. */
  setSky(top: number, bottom: number) {
    this.skyTop = top;
    this.skyBottom = bottom;
    const t = rgb(top), b = rgb(bottom);
    // El sol tiene el color y el brillo del cielo: un cielo oscuro (noche) da un sol tenue
    const sun = mix3(t, b, SUN_SKY_MIX);
    this.sunColor = [sun[0] * SUN_INTENSITY, sun[1] * SUN_INTENSITY, sun[2] * SUN_INTENSITY];
    // La ambiente es la media del cielo, más apagada
    const amb = mix3(t, b, 0.5);
    this.ambient = [amb[0] * AMBIENT_INTENSITY, amb[1] * AMBIENT_INTENSITY, amb[2] * AMBIENT_INTENSITY];
    // En las cuevas queda una luz tenue con el tono del cielo, pero menos saturada
    const am = Math.max(amb[0], amb[1], amb[2], 0.001);
    this.caveLight = [0, 1, 2].map((i) => (0.5 + 0.5 * amb[i] / am) * CAVE_AMBIENT) as RGB;
    this.version++;
  }

  /** Grados desde la vertical (positivo = el sol está a la derecha) */
  setSunAngle(deg: number) {
    const a = (deg * Math.PI) / 180;
    // Vector que apunta HACIA el sol. Pantalla: x a la derecha, y hacia abajo, z hacia la cámara.
    const v = [Math.sin(a), -Math.cos(a), SUN_FRONT];
    const l = Math.hypot(v[0], v[1], v[2]);
    this.sunDir = [v[0] / l, v[1] / l, v[2] / l];
  }

  addLight(light: PointLight): PointLight {
    this.lights.push(light);
    return light;
  }

  removeLight(light: PointLight) {
    const i = this.lights.indexOf(light);
    if (i >= 0) this.lights.splice(i, 1);
  }

  /** Valores iniciales de los uniforms de luz, para el grupo que comparten todos los chunks */
  static uniforms() {
    return {
      uSunDir: { value: new Float32Array(3), type: 'vec3<f32>' as const },
      uSunColor: { value: new Float32Array(3), type: 'vec3<f32>' as const },
      uAmbient: { value: new Float32Array(3), type: 'vec3<f32>' as const },
      uCaveLight: { value: new Float32Array(3), type: 'vec3<f32>' as const },
      uLightCount: { value: 0, type: 'f32' as const },
      uLights: { value: new Float32Array(MAX_LIGHTS * 4), type: 'vec4<f32>' as const, size: MAX_LIGHTS },
      uLightColors: { value: new Float32Array(MAX_LIGHTS * 4), type: 'vec4<f32>' as const, size: MAX_LIGHTS },
    };
  }

  /** Copia el estado de la luz a los uniforms. Solo se envían las luces que tocan la zona visible. */
  apply(u: Record<string, any>, viewX: number, viewY: number, viewW: number, viewH: number) {
    u.uSunDir.set(this.sunDir);
    u.uSunColor.set(this.sunColor);
    u.uAmbient.set(this.ambient);
    u.uCaveLight.set(this.caveLight);
    const pos = u.uLights as Float32Array, col = u.uLightColors as Float32Array;
    let n = 0;
    for (const l of this.lights) {
      if (n >= MAX_LIGHTS) break;
      if (l.x + l.radius < viewX || l.x - l.radius > viewX + viewW || l.y + l.radius < viewY || l.y - l.radius > viewY + viewH) continue;
      const c = rgb(l.color);
      pos.set([l.x, l.y, l.radius, l.intensity], n * 4);
      col.set([c[0], c[1], c[2], 0], n * 4);
      n++;
    }
    u.uLightCount = n;
  }

  /** Igual que en el shader: deja la luz en LIGHT_STEPS tonos como mucho, contando el brillo respecto al pleno sol */
  quantize(light: RGB): RGB {
    if (LIGHT_STEPS <= 0) return light;
    const lumOf = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const full = Math.max(lumOf([this.ambient[0] + this.sunColor[0], this.ambient[1] + this.sunColor[1], this.ambient[2] + this.sunColor[2]]), 1e-4);
    const lum = lumOf(light);
    const t = Math.min(1, Math.max(0, lum / full));
    const q = Math.round(t * (LIGHT_STEPS - 1)) / Math.max(LIGHT_STEPS - 1, 1);   // el tono más bajo es negro
    const k = (q * full) / Math.max(lum, 1e-4);
    return [light[0] * k, light[1] * k, light[2] * k];
  }

  /**
   * Luz que recibe un objeto (el personaje, bichos...) en un punto del mundo. Misma cuenta que el shader, pero para
   * algo de cara a la cámara. surfaceY = altura de la superficie en esa columna. Devuelve un tinte 0xRRGGBB.
   */
  tintAt(x: number, y: number, surfaceY: number): number {
    const under = y - surfaceY - SURFACE_BG_MARGIN;
    const vis = 1 - smooth(0, SKY_LIGHT_DEPTH, under);
    const sun = this.sunDir[2] * vis;
    let out: RGB = [0, 0, 0];
    for (let i = 0; i < 3; i++) out[i] = this.ambient[i] * vis + this.caveLight[i] * (1 - vis) + this.sunColor[i] * sun;
    for (const l of this.lights) {
      const d = Math.hypot(l.x - x, l.y - y);
      if (d >= l.radius) continue;
      const k = (1 - d / l.radius) ** 2 * l.intensity;
      const c = rgb(l.color);
      for (let i = 0; i < 3; i++) out[i] += c[i] * k;
    }
    out = this.quantize(out);
    const to = (v: number) => Math.round(Math.min(1, v) * 255);
    return (to(out[0]) << 16) | (to(out[1]) << 8) | to(out[2]);
  }
}

/**
 * Calcula el mapa de normales de una textura a partir de sus luces y sombras: lo claro se toma como alto
 * (las piedras) y lo oscuro como bajo (las juntas). Esa "altura" se suaviza un poco, para que las piedras
 * queden redondeadas, y su pendiente da la normal. La textura se repite, así que el mapa también.
 */
export function buildNormalMap(tex: Texture): Texture {
  const src = tex.source;
  const w = src.pixelWidth, h = src.pixelHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src.resource as CanvasImageSource, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const out = normalsFromPixels(img.data, w, h, TEXTURE_NORMAL_BAKE);
  img.data.set(out);
  ctx.putImageData(img, 0, 0);
  const nt = Texture.from(canvas);
  const s = nt.source;
  s.autoGenerateMipmaps = true;
  s.style.addressMode = 'repeat';
  s.style.magFilter = 'nearest';
  s.style.minFilter = 'nearest';
  s.style.mipmapFilter = 'linear';
  return nt;
}

/** La cuenta del mapa de normales, separada para poder probarla sin navegador. Devuelve RGBA: rg = normal xy * 0.5 + 0.5, b = altura. */
export function normalsFromPixels(px: ArrayLike<number>, w: number, h: number, strength: number): Uint8ClampedArray {
  // Altura = brillo, de 0 a 1 entre el píxel más oscuro y el más claro
  let hgt = new Float32Array(w * h);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < w * h; i++) {
    const l = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    hgt[i] = l; lo = Math.min(lo, l); hi = Math.max(hi, l);
  }
  for (let i = 0; i < w * h; i++) hgt[i] = hi > lo ? (hgt[i] - lo) / (hi - lo) : 0.5;
  const at = (a: Float32Array, x: number, y: number) => a[((y + h) % h) * w + ((x + w) % w)];
  // Suavizado (desenfoque de caja, repitiéndose por los bordes): redondea las piedras
  for (let pass = 0; pass < 2; pass++) {
    const nh = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += at(hgt, x + dx, y + dy);
      nh[y * w + x] = s / 9;
    }
    hgt = nh;
  }
  let hlo = Infinity, hhi = -Infinity;
  for (let i = 0; i < w * h; i++) { hlo = Math.min(hlo, hgt[i]); hhi = Math.max(hhi, hgt[i]); }
  // Pendiente (Sobel) → normal. x a la derecha, y hacia abajo, z hacia la cámara.
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = (at(hgt, x + 1, y - 1) + 2 * at(hgt, x + 1, y) + at(hgt, x + 1, y + 1))
             - (at(hgt, x - 1, y - 1) + 2 * at(hgt, x - 1, y) + at(hgt, x - 1, y + 1));
    const gy = (at(hgt, x - 1, y + 1) + 2 * at(hgt, x, y + 1) + at(hgt, x + 1, y + 1))
             - (at(hgt, x - 1, y - 1) + 2 * at(hgt, x, y - 1) + at(hgt, x + 1, y - 1));
    let nx = -gx * strength / 4, ny = -gy * strength / 4, nz = 1;
    const l = Math.hypot(nx, ny, nz);
    nx /= l; ny /= l; nz /= l;
    const k = (y * w + x) * 4;
    out[k] = Math.round((nx * 0.5 + 0.5) * 255);
    out[k + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    // En el azul va la altura (0 = junta, 1 = centro de piedra). La z de la normal se recalcula en el shader.
    out[k + 2] = Math.round(((at(hgt, x, y) - hlo) / Math.max(hhi - hlo, 1e-4)) * 255);
    out[k + 3] = 255;
  }
  return out;
}
