import { Texture } from 'pixi.js';
import { rgb, smoothstep } from '../util/math';
import { SHADOWED_LIGHTS } from './shaders/common';
import {
  SUN_ANGLE, SUN_FRONT, SUN_SKY_MIX, LIGHT_SATURATION, SUN_INTENSITY, AMBIENT_INTENSITY, CAVE_AMBIENT, MAX_LIGHTS, LIGHT_SWAP, TEXTURE_NORMAL_BAKE,
} from '../config';

// Sistema de luz.
//
// Es la única fuente de verdad de la luz: todos los shaders la leen igual (render/shaders/common.ts).
// Hay dos tipos de luz:
//   - La del cielo: la luz principal (el sol de día, la luna de noche), que llega con una dirección, y la ambiente
//     que llega de todo el cielo. Las dos salen del color del cielo, así que si el cielo cambia, la luz cambia con él
//     (setSky). Bajo tierra se apagan poco a poco, así que las cuevas quedan a oscuras.
//   - Las puntuales: setas, el rebote de la linterna... (addLight). Caben MAX_LIGHTS a la vez, las más cercanas al centro de la vista, y
//     las SHADOWED_LIGHTS primeras con sombra: al cambiar cuáles son, unas se apagan y otras se encienden poco a poco (choose).
//   La linterna va aparte (World.setFlashlight): tiene su propio haz.
//
// En los sprites y el terreno la luz se calcula por píxel con un mapa de normales.

export type RGB = [number, number, number];

export interface PointLight {
  x: number; y: number;         // posición en el mundo (píxeles de juego)
  radius: number;               // hasta dónde llega (píxeles)
  color: number;                // 0xRRGGBB
  intensity: number;            // fuerza (1 = normal)
  haze?: boolean;               // hace halo en el aire (las setas; la linterna y su rebote, no)
}

const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** El mismo brillo con menos color */
const fade = (c: RGB): RGB => { const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114; return mix3([l, l, l], c, LIGHT_SATURATION); };

export class Lighting {
  skyTop = 0;
  skyBottom = 0;
  /** Sube cada vez que cambia el cielo: así se sabe cuándo hay que redibujarlo */
  version = 0;

  /** Hacia la luz principal (el sol de día, la luna de noche): para la luna, setSunAngle con su ángulo */
  sunDir: [number, number, number] = [0, -1, 0];
  sunColor: RGB = [1, 1, 1];
  /** 1 = de día, 0 = de noche (sale del brillo de la luz principal: un cielo oscuro es de noche) */
  day = 1;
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
    const sun = fade(mix3(t, b, SUN_SKY_MIX));
    this.sunColor = [sun[0] * SUN_INTENSITY, sun[1] * SUN_INTENSITY, sun[2] * SUN_INTENSITY];
    // La ambiente es la media del cielo, más apagada
    const amb = fade(mix3(t, b, 0.5));
    this.ambient = [amb[0] * AMBIENT_INTENSITY, amb[1] * AMBIENT_INTENSITY, amb[2] * AMBIENT_INTENSITY];
    // En las cuevas queda una luz tenue con el tono del cielo, pero menos saturada
    const am = Math.max(amb[0], amb[1], amb[2], 0.001);
    this.caveLight = [0, 1, 2].map((i) => (0.5 + 0.5 * amb[i] / am) * CAVE_AMBIENT) as RGB;
    this.day = smoothstep(0.2, 0.8, Math.max(...this.sunColor));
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
      uDay: { value: 1, type: 'f32' as const },
      uAmbient: { value: new Float32Array(3), type: 'vec3<f32>' as const },
      uCaveLight: { value: new Float32Array(3), type: 'vec3<f32>' as const },
      uLightCount: { value: 0, type: 'f32' as const },
      uLights: { value: new Float32Array(MAX_LIGHTS * 4), type: 'vec4<f32>' as const, size: MAX_LIGHTS },
      uLightColors: { value: new Float32Array(MAX_LIGHTS * 4), type: 'vec4<f32>' as const, size: MAX_LIGHTS },
    };
  }

  /** Los sitios que hay para luces (primero los que tienen sombra): qué luz tiene cada uno y cuánto está encendida (0..1) */
  private slots = Array.from({ length: MAX_LIGHTS }, () => ({ l: null as PointLight | null, k: 0 }));
  private seen = new Set<PointLight>();
  private last = { x: 0, y: 0, t: 0 };

  /** Reparte los sitios entre las luces a la vista. Una que se queda sin sitio, o lo gana, cambia poco a poco: ninguna salta */
  private choose(viewX: number, viewY: number, viewW: number, viewH: number) {
    const { slots, last } = this, mx = viewX + viewW / 2, my = viewY + viewH / 2, now = performance.now();
    const step = Math.min(0.05, (now - last.t) / 1000) / LIGHT_SWAP, jump = Math.abs(mx - last.x) > viewW * 0.5 || Math.abs(my - last.y) > viewH * 0.5;
    last.x = mx; last.y = my; last.t = now;
    if (jump) { this.seen.clear(); for (const s of slots) s.l = null; }
    const at = (l: PointLight, a: number, b: number) => { for (let i = a; i < b; i++) if (slots[i].l === l) return slots[i]; return null; };
    const S = SHADOWED_LIGHTS, view = this.lights.filter((l) => l.intensity > 0 && l.x + l.radius >= viewX && l.x - l.radius <= viewX + viewW && l.y + l.radius >= viewY && l.y - l.radius <= viewY + viewH);
    // (la que ya tiene sitio lo conserva mientras no haya otra bastante más cerca. La de la linterna, siempre la primera)
    const far = new Map(view.map((l) => [l, l.haze ? Math.hypot(l.x - mx, l.y - my) - (at(l, 0, S) ? 50 : at(l, S, slots.length) ? 25 : 0) : -1e9]));
    const order = view.sort((a, b) => far.get(a)! - far.get(b)!), first = new Set(order.slice(0, S)), want = new Set(order.slice(0, slots.length));
    const fill = (list: Iterable<PointLight>, a: number, b: number) => {
      for (const l of list) {
        if (at(l, a, b)) continue;
        const s = slots.slice(a, b).find((q) => !q.l);
        if (!s) return;
        s.l = l; s.k = this.seen.has(l) ? 0 : 1;                 // (la que acaba de entrar en la vista, encendida: aún no se ve)
      }
    };
    for (const s of slots) if (s.l && !far.has(s.l)) s.l = null;
    for (let i = 0; i < S; i++) { const s = slots[i]; if (s.l) { s.k = Math.max(0, Math.min(1, s.k + (first.has(s.l) ? step : -step))); if (!s.k && !first.has(s.l)) s.l = null; } }
    fill(first, 0, S);
    // Sin sombra: las demás, y las que están pasando de un lado a otro (entre los dos sitios suman una)
    for (let i = S; i < slots.length; i++) {
      const s = slots[i];
      if (!s.l) continue;
      const other = at(s.l, 0, S);
      s.k = other && want.has(s.l) ? Math.min(1 - other.k, s.k + step) : Math.max(0, Math.min(1, s.k + (want.has(s.l) ? step : -step)));
      if (!s.k && (other || !want.has(s.l))) s.l = null;
    }
    fill([...want].filter((l) => !first.has(l) || !at(l, 0, S)), S, slots.length);
    this.seen = new Set(view);
  }

  /** Copia el estado de la luz a los uniforms. Solo se envían las luces que tocan la zona visible. */
  apply(u: Record<string, any>, viewX: number, viewY: number, viewW: number, viewH: number) {
    u.uSunDir.set(this.sunDir);
    u.uSunColor.set(this.sunColor);
    u.uDay = this.day;
    u.uAmbient.set(this.ambient);
    u.uCaveLight.set(this.caveLight);
    const pos = u.uLights as Float32Array, col = u.uLightColors as Float32Array;
    let n = 0;
    this.choose(viewX, viewY, viewW, viewH);
    this.slots.forEach(({ l, k }, i) => {
      if (!l) { pos.fill(0, i * 4, i * 4 + 4); return; }
      const c = rgb(l.color);
      pos.set([l.x, l.y, l.radius, l.intensity * k], i * 4);
      col.set([c[0], c[1], c[2], l.haze ? 1 : 0], i * 4);
      n = i + 1;
    });
    u.uLightCount = n;
  }

}

/** Una textura del terreno en píxeles: su color y su mapa de normales (RGBA) */
export interface TilePixels { w: number; h: number; color: Uint8ClampedArray<ArrayBuffer>; normal: Uint8ClampedArray<ArrayBuffer> }
export function tilePixels(tex: Texture): TilePixels {
  const src = tex.source, w = src.pixelWidth, h = src.pixelHeight, canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src.resource as CanvasImageSource, 0, 0);
  const color = ctx.getImageData(0, 0, w, h).data as Uint8ClampedArray<ArrayBuffer>;
  return { w, h, color, normal: normalsFromPixels(color, w, h, TEXTURE_NORMAL_BAKE) };
}

/**
 * Calcula el mapa de normales de una textura a partir de sus luces y sombras: lo claro se toma como alto
 * (las piedras) y lo oscuro como bajo (las juntas). Esa "altura" se suaviza un poco, para que las piedras
 * queden redondeadas, y su pendiente da la normal. La textura se repite, así que el mapa también.
 */
export function buildNormalMap(tex: Texture): Texture {
  const { w, h, normal } = tilePixels(tex), canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d')!.putImageData(new ImageData(normal, w, h), 0, 0);
  const nt = Texture.from(canvas);
  const s = nt.source;
  s.autoGenerateMipmaps = true;
  s.style.addressMode = 'repeat';
  s.style.magFilter = 'nearest';
  s.style.minFilter = 'nearest';
  s.style.mipmapFilter = 'linear';
  return nt;
}

/**
 * Varias texturas de 32×32 en una tira (una detrás de otra): el shader del terreno solo puede leer 16 texturas, así que
 * los materiales secundarios van juntos y se lee cada uno por su índice (ver matA/matN en shaders/terrain.ts)
 */
export function buildAtlas(list: Texture[]): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_TILE * list.length; canvas.height = ATLAS_TILE;
  const ctx = canvas.getContext('2d')!;
  list.forEach((t, i) => ctx.drawImage(t.source.resource as CanvasImageSource, i * ATLAS_TILE, 0, ATLAS_TILE, ATLAS_TILE));
  const at = Texture.from(canvas);
  const s = at.source;
  s.autoGenerateMipmaps = true;
  s.style.addressMode = 'clamp-to-edge';
  s.style.magFilter = 'nearest';
  s.style.minFilter = 'nearest';
  s.style.mipmapFilter = 'linear';
  return at;
}
const ATLAS_TILE = 32;

/** La cuenta del mapa de normales, separada para poder probarla sin navegador. Devuelve RGBA: rg = normal xy * 0.5 + 0.5, b = altura. */
function normalsFromPixels(px: ArrayLike<number>, w: number, h: number, strength: number): Uint8ClampedArray<ArrayBuffer> {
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
