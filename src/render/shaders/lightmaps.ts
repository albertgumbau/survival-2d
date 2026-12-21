import { HEADER, MAPS, NOISE, LIGHT_UNIFORMS, SHADOW, SHAFT_CALC } from './common';
import { SUN_RAY_LENGTH, SKY_RAYS, SKY_RAY_LENGTH, SKY_RAY_SPREAD, BADLANDS_DEPTH, BADLANDS_ARCH_SHADOW } from '../../config';

// Mapas de luz: lo caro (los rayos de sombra) se calcula aquí, a baja resolución, una vez por fotograma. Los demás
// shaders solo los leen. Se dibujan con TERRAIN_VERTEX sobre un cuadrado de 0..1: p = esquina + vWorld * tamaño.

const MAP_HEAD = HEADER + `
in vec2 vWorld;
out vec4 fragColor;
${MAPS}${NOISE}${LIGHT_UNIFORMS}${SHADOW}
`;

/** rojo = luz principal (un rayo hacia ella), verde = cielo (abanico de rayos hacia arriba), azul = linterna */
export const LIGHTMAP_FRAGMENT = MAP_HEAD + `
void main() {
  vec2 p = uLmRect.xy + vWorld * uLmRect.zw;
  float f0 = occ(p);
  float sun = skyRay(p, sunDir2(), ${SUN_RAY_LENGTH.toFixed(1)}, f0, rayLen(p, sunDir2()));
  float sky = 0.0;
  for (int i = 0; i < ${SKY_RAYS}; i++) {
    float a = radians(${SKY_RAY_SPREAD.toFixed(1)}) * (${SKY_RAYS} > 1 ? float(i) / float(${SKY_RAYS} - 1) * 2.0 - 1.0 : 0.0);
    sky += skyRay(p, vec2(sin(a), -cos(a)), ${SKY_RAY_LENGTH.toFixed(1)}, f0, 1.0);
  }
  sky /= float(${SKY_RAYS});
  float flash = 0.0;
  if (uFlash.w > 0.5) {
    vec2 d = p - uFlash.xy;
    float L = length(d);
    float da = abs(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265);
    // solo se lanza el rayo dentro del cono (con su borde) o si hay luz dispersa
    if (L < uFlashCone.x * 1.4 && (uFlashSpot.z > 0.0 || da < (uFlashCone.y + uFlashCone.z + uFlashCone.w) * 1.3 + 0.05)) flash = shadowTo(p, uFlash.xy, f0);
  }
  fragColor = vec4(sun, sky, flash, 1.0);
}
`;

/** Sombra de 4 luces puntuales (desde uLightOffset): una por canal */
export const POINT_SHADOW_FRAGMENT = MAP_HEAD + `
uniform float uLightOffset;
void main() {
  vec2 p = uLmRect.xy + vWorld * uLmRect.zw;
  float f0 = occ(p);
  vec4 v = vec4(1.0);
  for (int c = 0; c < 4; c++) {
    int i = int(uLightOffset) + c;
    if (float(i) >= uLightCount) break;
    vec4 L = uLights[i];
    v[c] = distance(p, L.xy) < L.z ? shadowTo(p, L.xy, f0) : 0.0;
  }
  fragColor = v;
}
`;

/**
 * Mapa de la pared de fondo de los badlands (solo si hay badlands en la zona). La formación es una pared al fondo: la
 * luz principal la atraviesa por sus huecos y proyecta hacia delante su silueta, desplazada en su ángulo.
 *   r = hueco: aire de la pared con roca a los dos lados, de través a la luz, y cerrado por arriba (una ventana o un
 *       arco; entre dos pilares sueltos con cielo abierto encima no hay hueco: de ahí no nacen haces)
 *   g = luz dentro de la roca de fondo: clara junto al aire del lado de la luz, oscura hacia dentro
 *   b = sombra que la pared echa sobre lo de delante (1 = al sol)
 */
export const FORMATION_FRAGMENT = MAP_HEAD + `
float aperture(vec2 p, vec2 pr) {
  if (occForm(p) > 0.5) return 0.0;
  // Cerrado por arriba: con roca encima del punto y también encima de los de 24 px a cada lado (un arco cubre todo su
  // hueco; la franja de cielo junto a un pilar inclinado no: uno de sus lados es cielo abierto)
  for (int j = -1; j <= 1; j++) {
    vec2 o = p + pr * float(j) * 24.0;
    float up = 0.0;
    for (int k = 0; k <= 24; k++) up = max(up, step(0.5, occForm(o - vec2(0.0, float(k) * 12.0))));
    if (up < 0.5) return 0.0;
  }
  float l = 0.0, r = 0.0;
  for (int k = 1; k <= 24; k++) {
    float d = float(k) * 12.0;                     // hasta 288 px a cada lado y arriba, cada 12 px (no se salta roca fina)
    l = max(l, step(0.5, occForm(p + pr * d)));
    r = max(r, step(0.5, occForm(p - pr * d)));
  }
  return l * r;
}
// Cuánta roca hay entre el punto y el aire hacia la luz. Se miran tres direcciones (la de la luz y dos a los lados)
// para que no salgan rayas
float formDepth(vec2 q, vec2 sd) {
  float best = ${BADLANDS_DEPTH.toFixed(1)};
  for (int k = -1; k <= 1; k++) {
    float an = float(k) * 0.6;
    vec2 d = vec2(sd.x * cos(an) - sd.y * sin(an), sd.x * sin(an) + sd.y * cos(an));
    for (int i = 1; i <= 14; i++) {
      float t = float(i) * ${(BADLANDS_DEPTH / 14).toFixed(2)};
      if (occForm(q + d * t) < 0.5) { best = min(best, t * (k == 0 ? 1.0 : 1.3)); break; }
    }
  }
  return best;
}
void main() {
  vec2 p = uFmRect.xy + vWorld * uFmRect.zw;
  vec2 sd = sunDir2();
  if (sd.y > -0.03) { fragColor = vec4(0.0, 1.0, 1.0, 1.0); return; }   // luz rasante o por debajo: sin efecto
  vec2 pr = vec2(-sd.y, sd.x);
  float blk = 0.0;
  for (int i = 1; i <= 6; i++) blk += occForm(p + sd * float(i) * 8.0);
  float shadow = 1.0 - ${BADLANDS_ARCH_SHADOW.toFixed(2)} * smoothstep(0.15, 0.85, blk / 6.0);
  float inside = occForm(p) > 0.5 ? 1.0 - formDepth(p, sd) / ${BADLANDS_DEPTH.toFixed(1)} : 1.0;
  fragColor = vec4(aperture(p, pr), inside, shadow, 1.0);
}
`;

/** Mapa de haces (r): ver SHAFT_CALC. Después del de formación; solo la vista (lee el de luz, que tiene más margen) */
export const SHAFT_MAP_FRAGMENT = MAP_HEAD + SHAFT_CALC + `
void main() {
  fragColor = vec4(shaftCalc(uShRect.xy + vWorld * uShRect.zw), 0.0, 0.0, 1.0);
}
`;
