import { HEADER, MAPS, NOISE, LIGHT_UNIFORMS, SHADOW, SHAFT_CALC, FLASH, LUMP_REACH } from './common';
import { FLASH_BOUNCE_RADIUS, SUN_RAY_LENGTH, SKY_RAYS, SKY_RAY_LENGTH, SKY_RAY_SPREAD, BADLANDS_DEPTH, BADLANDS_ARCH_SHADOW,
  GI_TEXEL, GI_RAYS, GI_STEPS, GI_REACH, GI_ALBEDO, GI_AIR, GI_STRENGTH, GI_MARGIN, GI_BLEND } from '../../config';

// Mapas de luz: lo caro (los rayos de sombra) se calcula aquí, a baja resolución, una vez por fotograma. Los demás
// shaders solo los leen. Se dibujan con TERRAIN_VERTEX sobre un cuadrado de 0..1: p = esquina + vWorld * tamaño.

const MAP_HEAD = HEADER + `
in vec2 vWorld;
out vec4 fragColor;
${MAPS}${NOISE}${LIGHT_UNIFORMS}${SHADOW}
`;
// Las casas cerradas tapan la linterna y su rebote, pero no el sol (son una fachada): para ella hay otro mapa de obstáculos, uOccFlash.
// Con forFlash a true, todo lo que mira obstáculos mira ese
const FLASH_HEAD = MAP_HEAD.replace(/vec4 occAt\(vec2 p\) \{ return texture\(uOcc, (.*?)\); \}/, `uniform sampler2D uOccFlash;
bool forFlash = false;
vec4 occAt(vec2 p) { vec2 q = $1; return forFlash ? texture(uOccFlash, q) : texture(uOcc, q); }`);

// ── Luz indirecta ──
// Propagación de verdad de la luz en 2D, en una rejilla de GI_TEXEL px anclada al mundo:
//   1. DIRECT: qué celdas reciben de lleno la luz principal y la linterna.
//   2. GATHER: cada celda mira en todas las direcciones por el mapa de obstáculos. Si sale al aire libre, ve el cielo; si
//      da en una pared, ve la luz que esa pared devuelve (la directa y la indirecta del fotograma anterior: así, con un
//      solo rebote por fotograma, salen todos). De camino suma la luz que dispersa el aire iluminado (los haces).
//   3. El mapa de luz (LIGHTMAP) la lee sin cruzar paredes (giAt).
// Sin azar: con la escena quieta, la luz está quieta.
const GI_DECODE = `
uniform sampler2D uGi;
uniform vec4 uGiRect;
uniform vec4 uGiPrevRect;
`;

/** r = llega la luz principal, g = luz de la linterna (haz y mancha, 0..1 = 0..2.5) */
export const DIRECT_FRAGMENT = FLASH_HEAD + FLASH + `
uniform vec4 uGiRect;
void main() {
  vec2 p = uGiRect.xy + vWorld * uGiRect.zw;
  float f0 = occ(p);
  if (f0 < -12.0) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float sun = skyRay(p, sunDir2(), ${SUN_RAY_LENGTH.toFixed(1)}, f0, 1.0);
  float fl = 0.0;
  if (uFlash.w > 0.5 && distance(p, uFlash.xy) < uFlashCone.x) {
    vec3 l = flashBeam(p) + flashSpot(p) * 0.6;
    if (l.g > 0.004) { forFlash = uShut > 0.5; fl = l.g * shadowTo(p, uFlash.xy, occ(p)); }
  }
  fragColor = vec4(sun, fl / 2.5, 0.0, 1.0);
}
`;

/** r = luz del cielo y del sol (raíz de la mitad, en unidades de cielo abierto), g = de la linterna, a = celda de aire */
export const GATHER_FRAGMENT = MAP_HEAD + GI_DECODE + `
uniform sampler2D uLd;
// Lo que se lee de la rejilla se apaga antes de GI_MARGIN px: así lo que está a la vista nunca depende del borde de la
// rejilla, que se mueve con la cámara (parpadeaba al andar)
float gridFade(float t) { return 1.0 - smoothstep(${(GI_MARGIN * 0.5).toFixed(1)}, ${(GI_MARGIN - GI_TEXEL * 2).toFixed(1)}, t); }
// La pasada anterior en q (a = 0 si no hay)
vec4 prevCell(vec2 q) {
  if (uGiPrevRect.z < 1.0) return vec4(0.0);
  ivec2 c = ivec2(floor((q - uGiPrevRect.xy) / ${GI_TEXEL.toFixed(1)}));
  ivec2 s = textureSize(uGi, 0);
  if (c.x < 0 || c.y < 0 || c.x >= s.x || c.y >= s.y) return vec4(0.0);
  return texelFetch(uGi, c, 0);
}
vec2 prevAt(vec2 q) { vec2 v = prevCell(q).rg; return v * v * 2.0; }
void main() {
  vec2 p = uGiRect.xy + vWorld * uGiRect.zw;
  float f0 = occ(p);
  if (f0 <= 0.5) { fragColor = vec4(0.0); return; }
  if (occUnder(p) < -16.0) { fragColor = vec4(0.7071, 0.0, 0.0, 1.0); return; }   // al aire libre
  const vec3 W = vec3(0.299, 0.587, 0.114);
  float sunK = dot(uSunColor, W) / max(dot(uAmbient, W), 1e-3) * 0.6;    // el sol, en unidades de cielo
  vec2 sum = vec2(0.0);
  for (int i = 0; i < ${GI_RAYS}; i++) {
    float a = (float(i) + 0.5) * ${(Math.PI * 2 / GI_RAYS).toFixed(6)};
    vec2 d = vec2(cos(a), sin(a));
    float t = 0.0, f = f0, cone = 1.0;
    vec2 got = vec2(0.0), last = p;
    bool open = false;
    for (int k = 0; k < ${GI_STEPS}; k++) {
      float s = clamp(f, 2.0, 24.0);
      t += s;
      if (t > ${(GI_REACH * 1.6).toFixed(1)}) break;
      vec2 q = p + d * t;
      vec4 o = occAt(q);
      f = decodeField(o.r);
      if (f <= 0.5) break;
      last = q;
      if (o.g < 0.002) break;                              // sin generar: no se sabe qué hay, no da luz
      // Cada dirección es un cono: si pasa rozando un obstáculo, solo entra una parte (sin rayas entre direcciones)
      cone = min(cone, (f + 3.0) / (3.0 + t * ${(Math.PI / GI_RAYS).toFixed(5)}));
      if (decodeField(o.g) < 0.0) { open = true; break; }
      vec2 air = texture(uLd, (q - uGiRect.xy) / uGiRect.zw).rg * vec2(sunK, 2.5);
      got += air * (s * ${GI_AIR.toFixed(5)} * exp(-t / ${GI_REACH.toFixed(1)}) * cone * gridFade(t));
    }
    float fade = exp(-t / ${GI_REACH.toFixed(1)});
    if (open) got.x += fade * cone;
    else {
      vec2 dir = texture(uLd, (last - uGiRect.xy) / uGiRect.zw).rg * vec2(sunK, 2.5);
      got += (dir + prevAt(last) * 0.5) * ${GI_ALBEDO.toFixed(3)} * fade * gridFade(t);
    }
    sum += got;
  }
  // × 2: en campo abierto solo la mitad de las direcciones ve el cielo, y eso es la luz entera
  vec2 g = clamp(sum / ${GI_RAYS.toFixed(1)}, 0.0, 1.0);
  // Entra poco a poco (sin saltos al moverse la linterna o al cargarse el terreno)
  vec4 old = prevCell(p);
  if (old.a > 0.5) g = mix(old.rg * old.rg, g, ${GI_BLEND.toFixed(2)});
  fragColor = vec4(sqrt(g), 0.0, 1.0);
}
`;

/** Copia de la rejilla, para leerla en el fotograma siguiente */
export const COPY_FRAGMENT = HEADER + `
in vec2 vUV;
uniform sampler2D uGi;
out vec4 fragColor;
void main() { fragColor = texture(uGi, vUV); }
`;

/** rojo = luz principal (un rayo hacia ella), verde = cielo con sus rebotes, azul = linterna, alfa = su luz indirecta */
export const LIGHTMAP_FRAGMENT = FLASH_HEAD + GI_DECODE + `
// Hasta 0.6 tal cual y luego se comprime hacia 2 sin llegar nunca: con un tope seco, junto a las bocas la luz sería igual
// en todas partes, sin dirección, y las piedras quedarían planas
float skyCurve(float x) { return x < 0.6 ? x : 0.6 + 1.4 * (1.0 - exp(-(x - 0.6) / 1.4)); }
// La rejilla de luz indirecta en p: las 9 celdas de alrededor con un filtro suave, solo las que se ven desde p (la luz
// de una habitación no se cuela en la de al lado)
vec2 giAt(vec2 p) {
  vec2 g = (p - uGiRect.xy) / ${GI_TEXEL.toFixed(1)};
  vec2 c = floor(g), u = g - c;
  vec2 w0 = 0.5 * (1.0 - u) * (1.0 - u), w2 = 0.5 * u * u, w1 = 1.0 - w0 - w2;
  vec3 near = vec3(0.0), any_ = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec4 v = texelFetch(uGi, ivec2(c) + ivec2(i, j), 0);
    if (v.a < 0.5) continue;
    float w = (i < 0 ? w0.x : i > 0 ? w2.x : w1.x) * (j < 0 ? w0.y : j > 0 ? w2.y : w1.y) + 1e-4;
    vec3 x = vec3(v.rg * v.rg * 2.0, 1.0) * w;
    any_ += x;
    vec2 to = uGiRect.xy + (c + vec2(i, j) + 0.5) * ${GI_TEXEL.toFixed(1)} - p;
    float clear_ = min(occ(p + to * 0.33), occ(p + to * 0.66));
    near += x * smoothstep(-0.5, 1.5, clear_);
  }
  return near.z > 1e-4 ? near.xy / near.z : any_.z > 0.0 ? any_.xy / any_.z : vec2(0.0);
}
void main() {
  vec2 p = uLmRect.xy + vWorld * uLmRect.zw;
  float f0 = occ(p);
  if (f0 < -63.5) { fragColor = vec4(0.0); return; }   // muy dentro de la roca: siempre negro
  float sun = skyRay(p, sunDir2(), ${SUN_RAY_LENGTH.toFixed(1)}, f0, rayLen(p, sunDir2()));
  // Luz indirecta (con el cielo que se ve desde aquí). Sobre la superficie basta con mirar el cielo hacia arriba
  float f1 = f0;
  vec2 ps = leaveRock(p, f1);
  if (f1 < 2.0) {
    vec2 n = vec2(occ(ps + vec2(2.0, 0.0)) - occ(ps - vec2(2.0, 0.0)), occ(ps + vec2(0.0, 2.0)) - occ(ps - vec2(0.0, 2.0)));
    if (dot(n, n) > 1e-6) ps += normalize(n) * 2.0;
  }
  float inside = smoothstep(0.0, 6.0, occUnder(ps));
  vec2 gi = giAt(ps);
  float sky = 0.0;
  if (inside < 1.0) for (int i = 0; i < ${SKY_RAYS}; i++) {
    float a = radians(${SKY_RAY_SPREAD.toFixed(1)}) * (${SKY_RAYS} > 1 ? float(i) / float(${SKY_RAYS} - 1) * 2.0 - 1.0 : 0.0);
    sky += skyRay(p, vec2(sin(a), -cos(a)), ${SKY_RAY_LENGTH.toFixed(1)}, f0, 1.0);
  }
  sky = mix(sky / float(${SKY_RAYS}), skyCurve(gi.x * ${GI_STRENGTH.toFixed(2)}), inside);
  float flash = 0.0;
  if (uFlash.w > 0.5) {
    vec2 d = p - uFlash.xy;
    float L = length(d);
    float da = abs(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265);
    // solo se lanza el rayo dentro del cono (con su borde) o si hay luz dispersa
    if (L < uFlashCone.x * 1.4 && (uFlashSpot.z > 0.0 || da < (uFlashCone.y + uFlashCone.z + uFlashCone.w) * 1.3 + 0.05)) { forFlash = uShut > 0.5; flash = shadowTo(p, uFlash.xy, occ(p)); }
  }
  fragColor = vec4(sun, sky * 0.5, flash, min(gi.y, 1.0));
}
`;

/** Sombra de 4 luces puntuales (desde uLightOffset): una por canal */
export const POINT_SHADOW_FRAGMENT = FLASH_HEAD + `
uniform float uLightOffset;
void main() {
  vec2 p = uLmRect.xy + vWorld * uLmRect.zw;
  vec4 v = vec4(1.0);
  for (int c = 0; c < 4; c++) {
    int i = int(uLightOffset) + c;
    if (float(i) >= uLightCount) break;
    vec4 L = uLights[i];
    forFlash = uShut > 0.5 && L.z == ${FLASH_BOUNCE_RADIUS.toFixed(1)};      // (el rebote de la linterna: el único con ese radio)
    v[c] = distance(p, L.xy) < L.z ? shadowTo(p, L.xy, occ(p)) : 0.0;
  }
  fragColor = v;
}
`;

/**
 * Mapa de la pared de fondo de los badlands (solo si hay badlands en la zona). La formación es una pared al fondo: la
 * luz principal la atraviesa por sus huecos y proyecta hacia delante su silueta, desplazada en su ángulo.
 *   r = hueco: aire de la pared cerrado por todos lados (arco o ventana; lo calcula el generador, Badlands.holesFor)
 *   g = luz dentro de la roca de fondo: clara junto al aire del lado de la luz, oscura hacia dentro
 *   b = sombra que la pared echa sobre lo de delante (1 = al sol)
 */
export const FORMATION_FRAGMENT = MAP_HEAD + `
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
  float blk = 0.0;
  for (int i = 1; i <= 6; i++) blk += occForm(p + sd * float(i) * 8.0);
  float shadow = 1.0 - ${BADLANDS_ARCH_SHADOW.toFixed(2)} * smoothstep(0.15, 0.85, blk / 6.0);
  float inside = occForm(p) > 0.5 ? 1.0 - formDepth(p, sd) / ${BADLANDS_DEPTH.toFixed(1)} : 1.0;
  fragColor = vec4(occHole(p), inside, shadow, 1.0);
}
`;

/** Mapa de haces (r = arcos, en el aire; g = todos, sobre la pared; b = bocas de cueva, en el aire): ver SHAFT_CALC. Después del de formación; solo la vista (lee el de luz, que tiene más margen) */
export const SHAFT_MAP_FRAGMENT = MAP_HEAD + SHAFT_CALC + `
void main() {
  vec2 p = uShRect.xy + vWorld * uShRect.zw;
  if (occ(p) < -${(LUMP_REACH + 8).toFixed(1)}) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }      // dentro de la roca nadie lo mira
  fragColor = shaftCalc(p);
}
`;
