import { Container, Geometry, Mesh, Shader, Texture, UniformGroup } from 'pixi.js';
import { MONITOR, TERRAIN_PIXEL_SIZE } from '../config';
import { rgb } from '../util/math';
import { PATCH_VERTEX } from '../render/patch';
import { ironwork } from './iron';
import { VHS_GLSL, vhs } from './vhs';

export interface Sky { skyTop: number; skyBottom: number; sunDir: [number, number, number] }

const f = (v: number) => v.toFixed(3), v3 = (c: number[]) => `vec3(${c.map(f).join(', ')})`;
const { wide: W, glass: G, top: T, bottom: B } = MONITOR;

/**
 * El monitor del inventario. Dos piezas con el mismo shader: detrás, el cristal; delante, el marco de hierro, que tapa lo que se salga de él.
 * El hierro ya viene hecho (iron.ts): aquí solo le da la luz. Las partes peladas reflejan el cielo y el terreno de al lado, que ya está
 * pintado en su imagen: unas lecturas por píxel, y nada que pintar de más.
 */
export const MONITOR_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vScreen;
out vec4 color;
uniform sampler2D uTerrain;     // el terreno tal como se ve, con hueco donde hay cielo
uniform sampler2D uLook;        // el hierro: color y lo que refleja
uniform sampler2D uShape;       // hacia dónde mira, y lo hundido que está
uniform vec4 uAt;               // esquina (píxel de pantalla), píxeles de pantalla por píxel de juego, tiempo
uniform vec2 uScreen;
uniform vec4 uTop;              // el cielo arriba; w = lo oscuro que está
uniform vec4 uBottom;           // y abajo; w = 1 el marco, 0 el cristal
uniform vec3 uSun;              // hacia el sol
uniform float uWeight;          // lo llena que está la barra del peso
${VHS_GLSL}
// Lo que hay en ese punto de la pantalla, muy borroso: el metal gastado no es un espejo. Más borroso a lo alto que a lo ancho
vec3 around(vec2 q) {
  vec3 sum = vec3(0.0);
  float all = 0.0;
  ivec2 size = textureSize(uTerrain, 0);
  for (int j = -2; j <= 2; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(float(i) * 7.0 + float(j) * 2.0, float(j) * 6.0 + float(i) * 2.0), at = (q + o) * uAt.z;
    float w = exp(-dot(o, o) / 140.0);
    vec4 t = texelFetch(uTerrain, clamp(ivec2(at / ${f(TERRAIN_PIXEL_SIZE)}), ivec2(0), size - 1), 0);
    sum += w * (t.rgb + mix(uTop.rgb, uBottom.rgb, clamp(at.y / uScreen.y, 0.0, 1.0)) * (1.0 - t.a)); all += w;
  }
  return sum / all;
}
void main() {
  vec2 p = floor((vScreen - uAt.xy) / uAt.z);
  float low = float(textureSize(uLook, 0).y) - ${f(B)}, day = 1.0 - uTop.w;
  bool glass = p.x < ${f(G)} && p.y >= ${f(T)} && p.y < low;
  if (uBottom.w < 0.5) {
    if (!glass) discard;
    // Las líneas de la pantalla, marrón y negro; el cristal está metido en el marco, que le hace sombra
    float band = vhsBand(vScreen.y, uAt.z, uAt.w, uScreen.y);
    float line = (vhsLine(vScreen.y, uAt.z, uAt.w) - ${f(MONITOR.gap)}) / (1.0 - ${f(MONITOR.gap)});
    float deep = min(min(p.y - ${f(T)}, ${f(G - 1)} - p.x), low - 1.0 - p.y), rim = smoothstep(-1.0, 4.0, deep);
    color = vec4(${v3(MONITOR.glassColor)} * line * vhsLive(uAt.w, band) * (1.0 + 1.5 * band) * rim, 1.0);
    return;
  }
  if (glass) discard;
  ivec2 at = ivec2(clamp(p, vec2(0.0), vec2(textureSize(uLook, 0)) - 1.0));
  vec4 look = texelFetch(uLook, at, 0), shape = texelFetch(uShape, at, 0);
  float metal = look.a;                                       // 0 = óxido, mate; 1 = chapa pelada
  // La forma grande, sin los bollos: el larguero es redondeado de lado a lado, y la placa de arriba, un poco abombada. Es la que manda en los reflejos
  bool side = p.y >= ${f(T)} && p.y < low;
  vec2 big = side ? vec2((p.x - ${f(G + 1.5)}) / 2.0, 0.0) : p.y < ${f(T)} ? vec2(p.x / ${f(W)} - 0.5, (p.y - ${f(T / 2)}) / ${f(T)}) * vec2(0.9, 1.1) : vec2(p.x / ${f(W)} - 0.5, (p.y - low) / ${f(B)} - 0.3);
  vec2 tilt = (shape.xy - 0.5) / 0.4;
  vec3 n = normalize(vec3(tilt + big * 0.5, 1.0)), smoothN = normalize(vec3(big + tilt * 0.14, 1.0));
  vec3 sun = normalize(vec3(uSun.xy, 0.7)), sky = mix(uTop.rgb, uBottom.rgb, 0.35);
  sky = mix(vec3(dot(sky, vec3(0.299, 0.587, 0.114))), sky, 0.45);          // (menos teñida: si no, todo el hierro sale naranja)
  float open = 0.35 + 1.1 * shape.z;                          // lo hundido recibe y refleja menos
  // El óxido reparte la luz por igual; el metal casi no: se ve por lo que refleja
  vec3 light = sky * (0.3 + 0.6 * (0.5 - 0.5 * n.y) + 0.95 * max(dot(n, sun), 0.0)) * mix(0.22, 1.0, day) * open;
  vec3 c = look.rgb * light * mix(1.0, 0.5, metal);
  // Se ve lo de al lado, del revés y encogido por la curva, a su misma altura: arriba el cielo, abajo el suelo, y el horizonte donde toca
  vec2 q = vec2(${f(W)} + 34.0 + big.x * 46.0, p.y + (side ? 0.0 : 16.0 + big.y * 60.0)) + tilt * 5.0;
  float graze = pow(1.0 - smoothN.z, 1.4);                    // de refilón refleja más
  c += around(q) * look.rgb * metal * (1.3 + 1.8 * graze) * open;
  // El sol: un brillo ancho que se apaga hacia los lados, no puntos. Cada sitio lo ve desde un ángulo algo distinto
  vec3 eye = normalize(vec3((vec2(${f(W * 0.5)}, side ? p.y : ${f(T * 0.45)}) - p) / 38.0, 1.0));
  float shine = max(dot(normalize(sun + eye), smoothN), 0.0);
  c += sky * day * open * (metal * (0.24 * pow(shine, 9.0) + 0.34 * pow(shine, 40.0)) + (1.0 - metal) * 0.018 * pow(shine, 5.0));
  // La barra del peso, hundida en el hierro
  if (p.y == ${f(MONITOR.bar)} && p.x >= 1.0 && p.x < ${f(G)}) c = (p.x - 1.0) / ${f(G - 1)} < uWeight ? ${v3(MONITOR.lit)} * vhsLive(uAt.w, 0.0) : vec3(0.0);
  color = vec4(c, 1.0);
}
`;

export class MonitorView {
  readonly back: Container; readonly front: Container;
  private tall = 0;
  private shaders: Shader[];
  private u = [0, 1].map((front) => new UniformGroup({
    uPatch: { value: new Float32Array(4), type: 'vec4<f32>' }, uScreen: { value: new Float32Array(2), type: 'vec2<f32>' }, uAt: { value: new Float32Array(4), type: 'vec4<f32>' },
    uTop: { value: new Float32Array(4), type: 'vec4<f32>' }, uBottom: { value: new Float32Array([0, 0, 0, front]), type: 'vec4<f32>' }, uSun: { value: new Float32Array(3), type: 'vec3<f32>' }, uWeight: { value: 0, type: 'f32' },
  }));

  /** terrain = la imagen del terreno (main.ts) */
  constructor(terrain: Texture) {
    const geometry = new Geometry({ attributes: { aPosition: [0, 0, 1, 0, 1, 1, 0, 1] }, indexBuffer: [0, 1, 2, 0, 2, 3] }), blank = Texture.WHITE.source;
    this.shaders = this.u.map((u) => Shader.from({ gl: { vertex: PATCH_VERTEX, fragment: MONITOR_FRAGMENT }, resources: { monitorU: u, uTerrain: terrain.source, uTerrainSampler: terrain.source.style, uLook: blank, uLookSampler: blank.style, uShape: blank, uShapeSampler: blank.style } }));
    const [back, front] = this.shaders.map((shader) => new Mesh<Geometry, Shader>({ geometry, shader }));
    this.back = back; this.front = front;
    back.visible = front.visible = false;
  }

  /** Forja el hierro para este alto de pantalla (px de juego), si no lo tiene ya */
  forge(tall: number) {
    if (tall === this.tall) return;
    this.tall = tall;
    const { look, shape } = ironwork(tall);
    for (const s of this.shaders) { s.resources.uLook = look; s.resources.uShape = shape; }
  }

  /** left = dónde está su borde izquierdo (píxeles de pantalla: negativo mientras sale); dark = lo oscuro que está ahí; weight = 0..1 */
  draw(visible: boolean, left: number, scale: number, w: number, h: number, sky: Sky, dark: number, weight: number) {
    this.back.visible = this.front.visible = visible;
    if (!visible) return;
    for (const g of this.u) {
      const u = g.uniforms as unknown as Record<string, Float32Array>;
      u.uPatch.set([left, 0, W * scale, h]); u.uScreen.set([w, h]); u.uAt.set([left, 0, scale, vhs.t]);
      u.uTop.set([...rgb(sky.skyTop), dark]); u.uBottom.set(rgb(sky.skyBottom));
      u.uSun.set(sky.sunDir);
      g.uniforms.uWeight = weight;
    }
  }
}
