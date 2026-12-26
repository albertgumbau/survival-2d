import { RenderTexture, Renderer, UniformGroup } from 'pixi.js';
import { Patch, PATCH_HEADER } from '../render/patch';
import { JET_FILL, JET_TONES, JET_HEAT_STRENGTH, JET_HEAT_WAVE, JET_HEAT_SPEED } from '../config';
import { Trail } from './trail';

// Onda de calor del jetpack: deforma lo que hay detrás del chorro (su forma viene de fx/trail.ts), con ondas que bajan, y lo aclara
// un poco para que se vea. Solo repinta el trozo de pantalla donde está. Pixel perfect: se calcula por píxel de juego (anclado al mundo) y
// solo desplaza píxeles enteros. Al personaje no lo toca: una máscara con su silueta lo deja intacto.
export const HEAT_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
${PATCH_HEADER}out vec4 finalColor;
uniform sampler2D uMask;
uniform vec2 uDir;       // hacia dónde va el chorro al salir
uniform float uPpu;      // píxeles de pantalla por píxel de juego
uniform vec2 uCam;       // el mundo en el píxel de pantalla (0, 0)
uniform vec4 uMaskRect;  // la máscara: x, y (mundo) y ancho, alto
uniform float uTime;
uniform sampler2D uTrail;   // el chorro, y el trozo de mundo que ocupa
uniform vec4 uTrailRect;
uniform float uFade;     // 1 = encendido; al apagar baja a 0

vec4 plume(vec2 cell) {
  vec2 t = (cell - uTrailRect.xy) / uTrailRect.zw;
  return any(lessThan(t, vec2(0.0))) || any(greaterThan(t, vec2(1.0))) ? vec4(0.0) : texture(uTrail, t);
}

const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);

bool isPlayer(vec2 w) {
  vec2 m = (w - uMaskRect.xy) / uMaskRect.zw;
  if (any(lessThan(m, vec2(0.0))) || any(greaterThan(m, vec2(1.0)))) return false;
  return texture(uMask, m).a > 0.01;
}

void main() {
  vec2 wp = vScreen / uPpu + uCam;                                    // mundo
  vec2 cell = floor(wp) + 0.5;                                   // centro de su píxel de juego
  vec2 off = vec2(0.0), across = vec2(-uDir.y, uDir.x);
  float fill = 0.0;
  // Ondas que bajan (la fase avanza al alejarse de la boquilla), con algo de ruido para que no sean rayas perfectas
  vec4 P = plume(cell);
  // (justo fuera del borde se lee la fase del vecino: así el borde ondula con la misma onda que lo de dentro)
  vec4 N = P.a > 0.0 ? P : max(plume(cell + across), plume(cell - across));
  if (N.a > 0.0) {
    float along = N.g * 255.0, side = N.r * 2.0 - 1.0;
    float ph = along / ${JET_HEAT_WAVE.toFixed(2)} - uTime * ${JET_HEAT_SPEED.toFixed(2)};
    float w1 = sin(ph * 6.2832 + side * 2.0), w2 = sin(ph * 3.7 + 1.7 - side * 3.0), w = w1 * 0.7 + w2 * 0.3;
    fill = plume(cell + across * floor(w + 0.5)).b;
    // El velo se va hacia la punta en pocos tonos, con tramado entre ellos (fijo al mundo, como el humo)
    ivec2 b = ivec2(floor(wp)) & 3;
    fill = floor(fill * ${JET_TONES.toFixed(1)} + (BAYER[b.y * 4 + b.x] + 0.5) / 16.0) / ${JET_TONES.toFixed(1)};
    if (P.a > 0.0) {
      float amp = ${JET_HEAT_STRENGTH.toFixed(2)} * P.a * uFade * (1.0 - side * side * side * side) * smoothstep(0.0, 4.0, along);
      // Solo píxeles enteros: así no se rompe el pixel art
      off = floor(across * w * amp + uDir * w2 * amp * 0.5 + 0.5);
    }
  }
  // El personaje ni se deforma ni se arrastra a otro sitio
  if (off != vec2(0.0) && (isPlayer(wp) || isPlayer(wp + off))) off = vec2(0.0);
  finalColor = vec4(behind(vScreen + off * uPpu), 1.0);
  if (fill > 0.0 && !isPlayer(wp)) {
    float l = dot(finalColor.rgb, vec3(0.299, 0.587, 0.114));
    finalColor.rgb = mix(finalColor.rgb, vec3(1.0), fill * uFade * ${JET_FILL.toFixed(3)} * (0.4 + 0.6 * l));      // (a oscuras, más tenue)
  }
}
`;

export class Heat {
  readonly uniforms = new UniformGroup({
    uDir: { value: new Float32Array([0, 1]), type: 'vec2<f32>' },
    uPpu: { value: 1, type: 'f32' },
    uCam: { value: new Float32Array(2), type: 'vec2<f32>' },
    uMaskRect: { value: new Float32Array([0, 0, 1, 1]), type: 'vec4<f32>' },
    uTime: { value: 0, type: 'f32' },
    uFade: { value: 1, type: 'f32' },
    uTrailRect: { value: new Float32Array([0, 0, 1, 1]), type: 'vec4<f32>' },
  });
  /** mask = la imagen con la silueta del personaje, y maskRect el trozo de mundo que ocupa (render/playerLayer.ts) */
  constructor(mask: RenderTexture, private maskRect: Float32Array, private trail: Trail) {
    this.patch = new Patch(HEAT_FRAGMENT, { heat: this.uniforms, uMask: mask.source, uMaskSampler: mask.source.style, uTrail: trail.source, uTrailSampler: trail.source.style });
  }
  readonly patch: Patch;
  private on = false;
  private time = 0;

  /** Hacia dónde sale el chorro. on = hay chorro que pintar */
  update(dt: number, dx: number, dy: number, on: boolean) {
    this.time += dt;
    const u = this.uniforms.uniforms;
    (u.uDir as Float32Array)[0] = dx; (u.uDir as Float32Array)[1] = dy;
    u.uTime = this.time;
    u.uFade = this.trail.fade ** 2 * (3 - 2 * this.trail.fade);      // (sin arranque ni final bruscos)
    this.on = on;
  }

  /** Cada fotograma, al dibujar: la vista (camX, camY = el mundo en el píxel 0,0 de pantalla). El personaje ya tiene que estar pintado */
  draw(renderer: Renderer, camX: number, camY: number, ppu: number) {
    this.patch.view.visible = false;
    if (!this.on) return;
    const { x0, y0, x1, y1 } = this.trail.box, M = 5;                  // (con sitio para lo que se desplaza)
    this.patch.place(renderer, (x0 - M - camX) * ppu, (y0 - M - camY) * ppu, (x1 + M - camX) * ppu, (y1 + M - camY) * ppu);
    const u = this.uniforms.uniforms;
    (u.uCam as Float32Array)[0] = camX; (u.uCam as Float32Array)[1] = camY;
    u.uPpu = ppu;
    (u.uMaskRect as Float32Array).set(this.maskRect);
    (u.uTrailRect as Float32Array).set(this.trail.rect);
  }
}
