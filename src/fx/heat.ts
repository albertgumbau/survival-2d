import { Filter, GlProgram, Matrix, Renderer, RenderTexture, UniformGroup, defaultFilterVert, Container } from 'pixi.js';
import { JET_HEAT_ANGLE, JET_HEAT_STRENGTH, JET_HEAT_WAVE, JET_HEAT_SPEED } from '../config';

// Onda de calor del jetpack: un cono que sale de la mochila hacia el suelo y deforma lo que hay detrás, con ondas que
// bajan. Es un filtro sobre toda la escena, pero pixel perfect: se calcula por píxel de juego (anclado al mundo) y solo
// desplaza píxeles enteros. El personaje no se deforma: una máscara con su silueta lo deja intacto.
const FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uMask;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec2 uApex;      // boquilla (mundo)
uniform vec2 uDir;       // hacia dónde va el cono
uniform float uLen;      // largo del cono hasta el suelo (píxeles de juego)
uniform float uPpu;      // píxeles de pantalla por píxel de juego
uniform vec2 uCam;       // el mundo en el píxel de pantalla (0, 0)
uniform vec4 uMaskRect;  // la máscara: x, y (mundo) y ancho, alto
uniform float uTime;
uniform float uPower;    // 0..1

bool isPlayer(vec2 w) {
  vec2 m = (floor(w) + 0.5 - uMaskRect.xy) / uMaskRect.zw;
  if (any(lessThan(m, vec2(0.0))) || any(greaterThan(m, vec2(1.0)))) return false;
  return texture(uMask, m).a > 0.01;
}

void main() {
  vec2 sp = vTextureCoord * uInputSize.xy + uOutputFrame.xy;   // píxel de pantalla
  vec2 wp = sp / uPpu + uCam;                                    // mundo
  vec2 cell = floor(wp) + 0.5;                                   // centro de su píxel de juego
  vec2 d = cell - uApex;
  float along = dot(d, uDir);
  float side = dot(d, vec2(-uDir.y, uDir.x));
  vec2 off = vec2(0.0);
  if (uPower > 0.0 && along > 0.0 && along < uLen) {
    float hw = 1.5 + along * ${Math.tan(JET_HEAT_ANGLE).toFixed(4)};
    float e = abs(side) / hw;
    if (e < 1.0) {
      float fall = (1.0 - e * e) * (1.0 - e * e) * smoothstep(0.0, 4.0, along) * (1.0 - smoothstep(0.75, 1.0, along / uLen))
                 * (1.0 - 0.5 * along / uLen);
      // Ondas que bajan (la fase avanza hacia el suelo), con algo de ruido para que no sean rayas perfectas
      float ph = along / ${JET_HEAT_WAVE.toFixed(2)} - uTime * ${JET_HEAT_SPEED.toFixed(2)};
      float w1 = sin(ph * 6.2832 + side * 0.35);
      float w2 = sin(ph * 3.7 + 1.7 - side * 0.5);
      float amp = ${JET_HEAT_STRENGTH.toFixed(2)} * uPower * fall;
      // Solo píxeles enteros: así no se rompe el pixel art
      off = floor(vec2(-uDir.y, uDir.x) * (w1 * 0.7 + w2 * 0.3) * amp + uDir * w2 * amp * 0.5 + 0.5);
    }
  }
  // El personaje ni se deforma ni se arrastra a otro sitio
  if (off != vec2(0.0) && (isPlayer(wp) || isPlayer(wp + off))) off = vec2(0.0);
  vec2 uv = vTextureCoord + off * uPpu * uInputSize.zw;
  uv = clamp(uv, vec2(0.0), uOutputFrame.zw * uInputSize.zw - uInputSize.zw);
  finalColor = texture(uTexture, uv);
}
`;

export class Heat {
  readonly uniforms = new UniformGroup({
    uApex: { value: new Float32Array(2), type: 'vec2<f32>' },
    uDir: { value: new Float32Array([0, 1]), type: 'vec2<f32>' },
    uLen: { value: 0, type: 'f32' },
    uPpu: { value: 1, type: 'f32' },
    uCam: { value: new Float32Array(2), type: 'vec2<f32>' },
    uMaskRect: { value: new Float32Array([0, 0, 1, 1]), type: 'vec4<f32>' },
    uTime: { value: 0, type: 'f32' },
    uPower: { value: 0, type: 'f32' },
  });
  private mask = RenderTexture.create({ width: 64, height: 64, scaleMode: 'nearest' });
  readonly filter = new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: FRAG }),
    resources: { heat: this.uniforms, uMask: this.mask.source, uMaskSampler: this.mask.source.style },
    resolution: 1,
  });
  private time = 0;
  private m = new Matrix();

  /** El chorro: boquilla y dirección (mundo), largo en píxeles de juego, fuerza 0..1 */
  update(dt: number, apexX: number, apexY: number, dx: number, dy: number, len: number, power: number) {
    this.time += dt;
    const u = this.uniforms.uniforms;
    (u.uApex as Float32Array)[0] = apexX; (u.uApex as Float32Array)[1] = apexY;
    (u.uDir as Float32Array)[0] = dx; (u.uDir as Float32Array)[1] = dy;
    u.uLen = len;
    u.uTime = this.time;
    u.uPower = power;
    this.filter.enabled = power > 0.01;
  }

  /** Cada fotograma, al dibujar: la vista (camX, camY = el mundo en el píxel 0,0 de pantalla) y la silueta del personaje */
  draw(renderer: Renderer, character: Container, camX: number, camY: number, ppu: number, viewX: number, viewY: number, w: number, h: number) {
    const u = this.uniforms.uniforms;
    (u.uCam as Float32Array)[0] = camX; (u.uCam as Float32Array)[1] = camY;
    u.uPpu = ppu;
    if (!this.filter.enabled) return;
    if (this.mask.width !== w || this.mask.height !== h) this.mask.resize(w, h);
    this.m.set(1, 0, 0, 1, -viewX, -viewY);
    renderer.render({ container: character, target: this.mask, clear: true, clearColor: [0, 0, 0, 0], transform: this.m });
    (u.uMaskRect as Float32Array).set([viewX, viewY, w, h]);
  }
}
