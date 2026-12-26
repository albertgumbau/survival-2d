import { SPRITE_LIGHT_FRAGMENT } from './sprite';
import { HOUSE_HOLE_FLASH, HOUSE_HOLE_SUN, HOUSE_LIGHT_FLOOR, HOUSE_LIGHT_REACH } from '../../config';
import { HOLE } from '../../entities/house/shape';

// La luz de los sprites, con el relieve de verdad de la casa en vez del que se adivina del dibujo. El azul del relieve dice qué es
// cada píxel: 0.6-0.8 fachada (0.7 = a ras de suelo; más, por encima), HOLE un agujero de ella, 1 pared cortada, y menos de
// 0.5 interior (cuánto sol le entra por los agujeros). La opacidad del dibujo es el fundido: no cambia la luz.
export const HOUSE_FRAGMENT = SPRITE_LIGHT_FRAGMENT
  .replace('uniform sampler2D uTexture;', 'uniform sampler2D uTexture;\nuniform sampler2D uRelieve;\nuniform float uRockDepth;\nuniform float uRockDeep;\nuniform float uRockTail;\nuniform float uRockStones;\nuniform float uStreet;   // 1 = las paredes ya tapan la luz: a la fachada se le da la de la calle\nuniform sampler2D uOccFlash;\nuniform sampler2D uDeep;\nuniform float uGround;   // lo que asoma el corte de lo que hay bajo tierra (opacidad del relieve < 1)\nfloat facadeRock;')
  .replace('void main() {', `const float SHELL = 24.0;   // hasta dónde se sabe lo lejos que está el borde de la casa (entities/house/shape.ts, verde del mapa de obstáculos)
vec4 shutAt(vec2 p) { return uShut > 0.5 ? texture(uOccFlash, (p - uOccRect.xy) / uOccRect.zw) : occAt(p); }
float shellDepth(vec2 p) { return clamp(decodeField(shutAt(p).g) - 1.0, -2.0, SHELL); }
// La luz que queda a x px del borde de la masa, como en la roca (terrain.ts): se van antes las juntas (high = 0) que las piedras (1)
const float FLOOR = ${HOUSE_LIGHT_FLOOR.toFixed(2)};
float rockLight(float x, float high) {
  float lit = clamp((1.0 - smoothstep(0.0, uRockDepth, x)) * (1.0 + uRockStones) + (high - 1.0) * uRockStones, 0.0, 1.0);
  return mix(uRockDeep * (1.0 - smoothstep(uRockDepth * 0.5, uRockDepth * uRockTail, x)), 1.0, lit);
}
void main() {`)
  // Lo que tapa el terreno, en la fachada: la superficie (en el mapa de obstáculos ahí están las paredes de la casa)
  .replace('float rock = decodeField(oc.r);\n  if (rock >= 3.0 * unit || isSlab(decodeField(oc.g))) return false;', 'float rock = facadeRock;\n  if (rock >= 3.0 * unit) return false;')
  .replace('if (covered(w)) {', `vec4 rel = texelFetch(uRelieve, ivec2(floor(vTextureCoord * uInputSize.xy + 0.25)), 0);
  bool facade = abs(rel.z - 0.7) < 0.11, hole = abs(rel.z * 255.0 - ${HOLE.toFixed(1)}) < 1.0;
  facadeRock = rel.z * 255.0 - 178.0;
  float fade = c.a;
  c = vec4(c.rgb / fade, 1.0);
  if (rel.a < 0.998) fade *= uGround;
  float deep = texelFetch(uDeep, ivec2(floor(vTextureCoord * uInputSize.xy + 0.25)), 0).r * ${(170 / HOUSE_LIGHT_REACH).toFixed(2)};
  bool earth = facade && rel.z < 0.602 && dot(c.rgb, vec3(1.0)) == 0.0;   // la tierra de debajo de la casa, no la casa
  if (earth && (uUnlit > 0.5 || !covered(w))) { fragColor = vec4(0.0); return; }
  if (facade && uUnlit < 0.5 && covered(w)) {
    // Tierra de debajo de la casa: ya va apagada según su propia superficie; aquí, lo que le falta
    float high = textureLod(uNormal, w / vec2(textureSize(uNormal, 0)), 0.0).b;
    fragColor = vec4(0.0, 0.0, 0.0, clamp(1.0 - rockLight(deep, high) / max(rockLight(max(-occ(w), 0.0), high), 0.02), 0.0, 1.0 - FLOOR) * fade);
    return;
  }
  if (facade && covered(w)) {`)
  .replace('vec4 lm = lmAt(w);', `N = vec3(rel.xy * 2.0 - 1.0, 0.0); N.z = sqrt(max(1.0 - dot(N.xy, N.xy), 0.02));
  vec4 lm = lmAt(w);
  if (facade || hole) lm = vec4(mix(lm.rg, vec2(1.0), uStreet), lm.b, mix(lm.a, 0.0, uStreet));`)
  .replace('vec3 light = spriteLight(N, false, w, lm, s0, s1, through);', `if (rel.z < 0.5) lm.r = max(lm.r, rel.z * ${HOUSE_HOLE_SUN.toFixed(2)});
  bool wall = facade || rel.z < 0.5;            // paredes que se ven de frente: la fachada y la del fondo
  float lamp = lm.b, skin = 0.0;
  if (facade && uFlash.w > 0.5) {
    // Por fuera, la casa es maciza para la linterna, como la roca (terrain.ts): la luz entra desde el borde y se apaga hacia dentro, primero en
    // lo hundido. Cuenta la que llega al borde más cercano; si ese borde es una entrada, la luz se cuela y aquí no da
    float in_ = shellDepth(w), d = 1.0 - smoothstep(0.0, SHELL, in_);
    if (d > 0.0) {
      vec2 g = vec2(shellDepth(w - vec2(3.0, 0.0)) - shellDepth(w + vec2(3.0, 0.0)), shellDepth(w - vec2(0.0, 3.0)) - shellDepth(w + vec2(0.0, 3.0)));
      vec2 out_ = dot(g, g) > 1e-4 ? normalize(g) : vec2(0.0);
      float high = clamp(dot(c.rgb, vec3(0.299, 0.587, 0.114)) * 2.2, 0.0, 1.0), open = smoothstep(-1.0, 1.0, decodeField(shutAt(w + out_ * (in_ - 5.0)).r));
      lamp = lmAt(w + out_ * (in_ + 3.0)).b;
      skin = clamp(d * (1.0 + uRockStones) + (high - 1.0) * uRockStones, 0.0, 1.0) * (1.0 - open);
    }
    lm.a *= d;
  }
  if (wall || hole) lm.b = 0.0;
  vec3 light = spriteLight(hole ? vec3(0.0, 0.0, 1.0) : N, false, w, lm, s0, s1, through);
  if (facade || hole) light *= max(rockLight(deep, clamp(dot(c.rgb, vec3(0.299, 0.587, 0.114)) * 2.2, 0.0, 1.0)), FLOOR);
  if (facade) light += (flashHit(w, vec4(lm.rg, lamp, lm.a)) + lamp * flashSpill(w) * flashSoft(lm.g)) * flashFacing(N, w) * skin;
  else if (wall) light += flashWall(w, vec4(lm.rg, lamp, lm.a)) * flashFacing(N, w);
  // Agujero: negro, y al fondo la pared de dentro donde le da la linterna
  if (hole) light = light * vec3(0.035, 0.027, 0.031) / max(c.rgb, vec3(0.02)) + lamp * flashSun(flashAim(w, 0.6), 1.0) * flashFacing(N, w) * ${HOUSE_HOLE_FLASH.toFixed(2)};
  if (rel.z > 0.9) {
    // Lo macizo, como la roca (terrain.ts): la luz entra desde el borde y se apaga hacia dentro, antes en lo hundido que en lo alto
    float in_ = max(-occ(w), 0.0), d = 1.0 - smoothstep(0.0, uRockDepth, in_), high = clamp(dot(c.rgb, vec3(0.299, 0.587, 0.114)) * 2.2, 0.0, 1.0);
    float lit_ = clamp(d * (1.0 + uRockStones) + (high - 1.0) * uRockStones, 0.0, 1.0);
    light *= mix(uRockDeep * (1.0 - smoothstep(uRockDepth * 0.5, uRockDepth * uRockTail, in_)), 1.0, lit_);
  }`)
  .replace('fragColor = vec4(expose(lit), c.a);', 'fragColor = vec4(expose(lit), 1.0) * fade;');
