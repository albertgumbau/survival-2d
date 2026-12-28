import { SPRITE_LIGHT_FRAGMENT } from './sprite';
import { bake } from './fixed';
import { SKIN_HIGH } from '../../entities/ghoul/skin';
import { GHOUL_BLEED, GHOUL_BLOOD, GHOUL_BURN, GHOUL_FOLD, GHOUL_PALE, GHOUL_SHADE, GHOUL_SPOT, GHOUL_THIN, GHOUL_WET } from '../../config';

// La luz de los sprites, con el relieve que trae cada pieza (entities/ghoul/skin.ts) en vez del que se adivina del dibujo
// (y con lo del material que aquí no se usa ya quitado: MATERIALS.ghoul)
export const FLESH_FRAGMENT = bake(SPRITE_LIGHT_FRAGMENT, { uShell: 0, uBounce: 0, uSSS: 0, uHighlightOnly: 0, uDome: 0, uDomeR: 2, uContrast: 1, uFine: [1, 0, 0, 0], uEmissive: 0, uBury: 0 })
  .replace('uniform sampler2D uTexture;', 'uniform sampler2D uTexture;\nuniform sampler2D uRelieve;')
  .replace('void main() {', `float skinH(ivec2 p) { return texelFetch(uRelieve, p, 0).r * ${SKIN_HIGH.toFixed(1)}; }
void main() {`)
  .replace('vec4 lm = lmAt(w);', `ivec2 P = ivec2(floor(vTextureCoord * uInputSize.xy + 0.25));
  float hh = skinH(P), hr = skinH(P + ivec2(1, 0)), hl = skinH(P - ivec2(1, 0)), hd = skinH(P + ivec2(0, 1)), hu = skinH(P - ivec2(0, 1));
  N = normalize(vec3(-vec2(hr - hl, hd - hu) * 0.5 * uRelief, 1.0));
  const vec3 LUM = vec3(0.299, 0.587, 0.114);
  // Carne: la luz entra y se corre por debajo, el rojo más lejos que lo demás. Las líneas se quedan en su sitio, pero en carne viva
  vec3 sum = c.rgb * 2.0;
  float n = 2.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec4 q = texelFetch(uTexture, P + ivec2(i, j), 0);
    sum += q.rgb; n += q.a;
  }
  c.rgb = mix(c.rgb, sum / n, vec3(${GHOUL_BLEED.map((v) => v.toFixed(2)).join(', ')}));
  float wet = ${GHOUL_WET.toFixed(2)}, thin = 1.0 - smoothstep(2.0, 4.5, hh);
  // Ronchas (skin.ts): unas de piel muerta, blanquecina, y otras oscuras. El dibujo se ve debajo
  vec4 skin = texelFetch(uRelieve, P, 0);
  float tone = dot(c.rgb, LUM);
  if (skin.b > 0.5) c.rgb = vec3(${GHOUL_PALE.map((v) => v.toFixed(2)).join(', ')}) * tone / (tone + 0.33 * c.a) * c.a;
  else if (skin.g > 0.235 && skin.g < 0.5) c.rgb *= vec3(${GHOUL_SPOT.map((v) => v.toFixed(2)).join(', ')});
  // Lo hundido respecto a lo que lo rodea (un brazo que pasa por delante) se queda más oscuro y rojizo
  c.rgb *= mix(vec3(1.0), vec3(0.45, 0.3, 0.27), ${GHOUL_FOLD.toFixed(2)} * clamp(max(max(hr, hl), max(hd, hu)) - hh - 1.2, 0.0, 2.4) / 2.4);
  // La sangre (entities/ghoul/blood.ts): opaca y lisa: tapa el dibujo entero y casi no coge el relieve, que la rompía en motas
  if (skin.g > 0.5) { c.rgb = vec3(${GHOUL_BLOOD.map((v) => (v / 255).toFixed(4)).join(', ')}) * c.a; N = normalize(mix(N, vec3(0.0, 0.0, 1.0), 0.65)); }
  vec4 lm = lmAt(w);`)
  // El relieve da volumen, pero nunca tanta sombra ni tanto brillo que se coma el dibujo.
  // De cerca, la linterna lo quemaba y el relieve se perdía en manchas: se frena la luz entera (la que le
  // daría a algo plano), y así el contraste del relieve no cambia
  .replace('light += mossLight(w);', `light += mossLight(w);
  vec3 flatT;
  float lum = dot(spriteLight(vec3(0.0, 0.0, 1.0), true, w, lm, s0, s1, flatT) + mossLight(w), LUM), own = dot(light, LUM);
  light *= clamp(own, lum * ${GHOUL_SHADE[0].toFixed(2)}, lum * ${GHOUL_SHADE[1].toFixed(2)}) / max(own, 1e-4);
  // En la sombra, lo que llega es lo que ha pasado por dentro: rojizo. Y lo fino deja pasar la luz de detrás
  light *= mix(vec3(1.0), vec3(1.0, 0.76, 0.95), clamp(1.5 - 1.5 * own / max(lum, 1e-4), 0.0, 1.0));
  light += through * vec3(0.9, 0.1, 0.2) * thin * ${GHOUL_THIN.toFixed(2)};
  float over = max(lum - ${GHOUL_BURN.toFixed(2)}, 0.0);
  light *= (lum - over + over / (1.0 + over * 1.4)) / max(lum, 1e-4);`)
  // Mojado: un brillo frío y ancho, con un tornasol de carne pasada, donde el bulto mira a la luz
  .replace('if (uBounce > 0.0)', `lit += steps(shellLight(normalize(vec3(N.xy * 1.6, N.z)), w, lm, s0, s1)) * wet * c.a;
  if (uBounce > 0.0)`);
