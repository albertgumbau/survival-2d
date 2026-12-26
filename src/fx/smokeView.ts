import { Container, Rectangle, RenderTexture, Renderer, UniformGroup } from 'pixi.js';
import { DUST_INDOOR_OPACITY, DUST_OPACITY, DUST_TONES, DUST_TINT } from '../config';
import { Patch, PATCH_HEADER } from '../render/patch';
import { HEADER } from '../render/shaders/common';
import { MATERIALS, SpriteLayers } from '../render/spriteLayers';
import { SMOKE_LIGHT_FRAGMENT } from '../render/shaders/smoke';
import { Dust } from './dust';

// Cómo se ve el humo (la simulación está en dust.ts). Primero se ilumina en su propia imagen, con el filtro de los sprites (que
// además lo esconde tras el terreno). Luego se repinta ese trozo de pantalla, mezclado con lo que tenga detrás, en pocos
// tonos y con tramado entre ellos, fijo a los píxeles del mundo. No pasa por la paleta: sus colores saltaban de más.
export const SMOKE_FRAGMENT = HEADER + PATCH_HEADER + `
out vec4 fragColor;
uniform sampler2D uSmoke;       // el humo, ya iluminado
uniform sampler2D uMask;        // la silueta del personaje: el humo pasa por detrás
uniform vec3 uCam;              // el mundo en el píxel (0, 0) de la pantalla, y píxeles de pantalla por píxel de juego
uniform vec4 uSmokeRect;        // x, y, ancho, alto (mundo)
uniform vec4 uMaskRect;
uniform float uIndoor;          // dentro de una casa (0..1): más tupido
const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
void main() {
  fragColor = vec4(behind(vScreen), 1.0);
  vec2 w = uCam.xy + vScreen / uCam.z;
  vec2 cell = floor(w), s = (cell + 0.5 - uSmokeRect.xy) / uSmokeRect.zw;
  if (any(lessThan(s, vec2(0.0))) || any(greaterThan(s, vec2(1.0)))) return;
  vec4 smoke = texture(uSmoke, s);
  if (smoke.a <= 0.0) return;
  vec2 m = (w - uMaskRect.xy) / uMaskRect.zw;
  if (all(greaterThan(m, vec2(0.0))) && all(lessThan(m, vec2(1.0))) && texture(uMask, m).a > 0.01) return;
  // Cuánto tapa: pocos tonos, y entre uno y otro, tramado
  ivec2 b = ivec2(cell) & 3;
  float k = floor(smoke.a * ${DUST_TONES.toFixed(1)} + (BAYER[b.y * 4 + b.x] + 0.5) / 16.0) / ${DUST_TONES.toFixed(1)};
  if (k <= 0.0) return;
  // Lo de detrás, en un punto por píxel de juego (el cielo es un degradado más fino)
  vec3 bg = behind((cell + 0.5 - uCam.xy) * uCam.z);
  // A través del humo, lo de detrás pierde color; y encima, el del polvo con su luz
  vec3 through = mix(bg, vec3(dot(bg, vec3(0.299, 0.587, 0.114))), k * ${DUST_TINT.toFixed(2)});
  fragColor = vec4(mix(through, min(smoke.rgb / smoke.a, vec3(1.0)), k * mix(${DUST_OPACITY.toFixed(2)}, ${DUST_INDOOR_OPACITY.toFixed(2)}, uIndoor)), 1.0);
}
`;

export class SmokeView {
  readonly patch: Patch;
  private lit: RenderTexture;
  private holder = new Container();
  private light: UniformGroup;
  private uniforms = new UniformGroup({
    uCam: { value: new Float32Array(3), type: 'vec3<f32>' },
    uSmokeRect: { value: new Float32Array([0, 0, 1, 1]), type: 'vec4<f32>' },
    uIndoor: { value: 0, type: 'f32' },
    uMaskRect: { value: new Float32Array([0, 0, 1, 1]), type: 'vec4<f32>' },
  });

  /** mask, maskRect = la silueta del personaje y el trozo de mundo que ocupa (render/playerLayer.ts) */
  constructor(private dust: Dust, layers: SpriteLayers, mask: RenderTexture, private maskRect: Float32Array) {
    const { width, height } = dust;
    this.lit = RenderTexture.create({ width, height, scaleMode: 'nearest' });
    this.light = layers.makeUniforms(MATERIALS.smoke);
    dust.sprite.filters = [layers.makeFilter(this.light, undefined, SMOKE_LIGHT_FRAGMENT)];
    dust.sprite.filterArea = new Rectangle(0, 0, width, height);
    this.holder.addChild(dust.sprite);
    this.patch = new Patch(SMOKE_FRAGMENT, { smoke: this.uniforms, uSmoke: this.lit.source, uSmokeSampler: this.lit.source.style, uMask: mask.source, uMaskSampler: mask.source.style });
  }

  /** Cada fotograma, con la luz ya lista y el personaje pintado. indoor = cuánto de dentro de una casa (0..1). camX, camY = el mundo en el píxel (0, 0) de la pantalla */
  draw(renderer: Renderer, camX: number, camY: number, ppu: number, visible: boolean, indoor: number) {
    this.patch.view.visible = false;
    if (!visible || !this.dust.live) return;
    const u = this.uniforms.uniforms, { width, height } = this.dust, { ox, oy, x0, y0, x1, y1 } = this.dust.shown;
    if (x1 <= x0) return;
    this.patch.place(renderer, (ox + x0 - camX) * ppu, (oy + y0 - camY) * ppu, (ox + x1 - camX) * ppu, (oy + y1 - camY) * ppu);
    if (!this.patch.view.visible) return;
    u.uIndoor = this.light.uniforms.uEmissive = indoor;
    (this.light.uniforms.uView as Float32Array).set([ox, oy]);
    renderer.render({ container: this.holder, target: this.lit, clear: true, clearColor: [0, 0, 0, 0] });
    (u.uCam as Float32Array).set([camX, camY, ppu]);
    (u.uSmokeRect as Float32Array).set([ox, oy, width, height]);
    (u.uMaskRect as Float32Array).set(this.maskRect);
  }
}
