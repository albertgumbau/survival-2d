import { BufferImageSource, Geometry, Mesh, Shader, Texture, UniformGroup } from 'pixi.js';
import { BARS, CURSOR } from '../config';
import { VHS_GLSL, vhs } from './vhs';
import { PATCH_VERTEX } from '../render/patch';

export const M = 10;                                                      // hasta dónde llega el resplandor (píxeles de juego)

/** El dibujo, visto por la misma pantalla de vídeo que las barras (vhs.ts), con su resplandor */
export const ART_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vScreen;
out vec4 color;
uniform sampler2D uArt;         // color, y en alfa lo lejos que está el dibujo (0 = es dibujo)
uniform vec4 uAt;               // esquina (píxel de pantalla), píxeles de pantalla por píxel de juego, tiempo
uniform float uShow;
uniform vec2 uScreen;
uniform vec2 uWarp;             // la distorsión del clic: cuánto (píxeles de pantalla), y un número al azar por clic
${VHS_GLSL}void main() {
  float t = uAt.w, band = vhsBand(vScreen.y, uAt.z, t, uScreen.y), live = vhsLive(t, band);
  // Al clicar, cada línea de la pantalla (de un píxel de juego) se va hacia un lado, unas más que otras, y la de al lado hacia el contrario:
  // si por azar fueran todas a una, se movería entera en vez de distorsionarse
  float n = floor(vScreen.y / uAt.z), h = 0.3 + 0.7 * fract(sin(n * 12.9898 + uWarp.y) * 43758.5453);
  float slip = vhsSlip(vScreen.y, uAt.z, t, band) + floor(uWarp.x * h * (mod(n, 2.0) < 0.5 ? 1.0 : -1.0) + 0.5);
  ivec2 p = ivec2(floor((vScreen - vec2(slip, 0.0) - uAt.xy) / uAt.z)), size = textureSize(uArt, 0);
  if (p.x < 0 || p.y < 0 || p.x >= size.x || p.y >= size.y) discard;
  vec4 art = texelFetch(uArt, p, 0);
  float d = art.a * 255.0 / 16.0;
  color = vhsLine(vScreen.y, uAt.z, t) * uShow * (d < 0.5
    ? vec4(art.rgb * ${CURSOR.power.toFixed(3)} * live, ${CURSOR.cover.toFixed(3)})
    : vec4(art.rgb * live * ${BARS.glow.toFixed(3)} * exp(-d * 0.42) * (1.0 - smoothstep(3.0, ${M}.0, d)), 0.0));
}
`;

/** Lo que se va cada línea al clicar: cuánto (px de juego), y un número al azar por clic */
export interface Warp { by: number; luck: number }

/** Un dibujo de la interfaz (el ratón, el borde de un item), por la pantalla de vídeo. Va suelto, por píxeles de pantalla */
export class VhsArt {
  readonly view: Mesh<Geometry, Shader>;
  private u = {
    uPatch: { value: new Float32Array(4), type: 'vec4<f32>' as const }, uScreen: { value: new Float32Array(2), type: 'vec2<f32>' as const },
    uAt: { value: new Float32Array(4), type: 'vec4<f32>' as const }, uShow: { value: 0, type: 'f32' as const }, uWarp: { value: new Float32Array(2), type: 'vec2<f32>' as const },
  };
  private group = new UniformGroup(this.u);
  private shader: Shader;

  constructor(private art: BufferImageSource) {
    const geometry = new Geometry({ attributes: { aPosition: [0, 0, 1, 0, 1, 1, 0, 1] }, indexBuffer: [0, 1, 2, 0, 2, 3] });
    this.shader = Shader.from({ gl: { vertex: PATCH_VERTEX, fragment: ART_FRAGMENT }, resources: { cursorU: this.group, uArt: art, uArtSampler: art.style } });
    this.view = new Mesh<Geometry, Shader>({ geometry, shader: this.shader });
    this.view.visible = false;
  }

  /** Cambia de dibujo */
  set(art: BufferImageSource) {
    if (art === this.art) return;
    this.art = art; this.shader.resources.uArt = art; this.shader.resources.uArtSampler = art.style;
  }

  /** x, y = su esquina (píxeles de pantalla); scale = píxeles de pantalla por píxel de juego; w, h = la pantalla; show = lo que se ve */
  place(x: number, y: number, scale: number, w: number, h: number, show: number, warp: Warp) {
    const { u, art } = this;
    u.uPatch.value.set([x, y, art.width * scale, art.height * scale]);
    u.uScreen.value.set([w, h]);
    u.uAt.value.set([x, y, scale, vhs.t]);
    u.uWarp.value.set([scale * warp.by, warp.luck]);
    this.group.uniforms.uShow = show;
  }
}

/** Los píxeles de un dibujo */
export function pixelsOf(tex: Texture) {
  const { x, y, width: w, height: h } = tex.frame;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c = cv.getContext('2d')!;
  c.drawImage(tex.source.resource as CanvasImageSource, x, y, w, h, 0, 0, w, h);
  return { px: c.getImageData(0, 0, w, h).data, w, h };
}
export function pad(tex: Texture) { const { px, w, h } = pixelsOf(tex); return padPixels(px, w, h); }

/** El dibujo con M píxeles de margen. Donde no hay dibujo, el color del píxel más cercano y lo lejos que está (para el resplandor) */
export function padPixels(src: Uint8ClampedArray, w: number, h: number) {
  const W = w + 2 * M, H = h + 2 * M, out = new Uint8Array(W * H * 4), far = new Float32Array(W * H).fill(Infinity);
  for (let i = 0; i < w * h; i++) {
    if (src[i * 4 + 3] < 128) continue;
    const x = M + i % w, y = M + Math.floor(i / w);
    for (let b = -M; b <= M; b++) for (let a = -M; a <= M; a++) {
      const k = (y + b) * W + x + a, d = Math.hypot(a, b);
      if (d < far[k]) { far[k] = d; out.set([src[i * 4], src[i * 4 + 1], src[i * 4 + 2]], k * 4); }
    }
  }
  for (let k = 0; k < W * H; k++) out[k * 4 + 3] = Math.min(255, Math.round(far[k] * 16));
  return new BufferImageSource({ resource: out, width: W, height: H, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'nearest' });
}
