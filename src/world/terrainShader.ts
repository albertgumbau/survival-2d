import { FIELD_RANGE } from './generator';
import {
  BADLANDS_SHAFT, BG_LUMP_WIDTH, BG_LUMP_DEPTH, BADLANDS_FORM_BELOW, BADLANDS_ARCH_SHADOW, BADLANDS_DEPTH, BADLANDS_DEEP, BADLANDS_EDGE, PUMICE_ABOVE, SURFACE_BG_MARGIN,
  PRINT_DEPTH, PRINT_WIDTH,
  SPRITE_RELIEF, SSS_TINT,
  MAX_LIGHTS, SHADOW_STEPS, SHADOW_PENUMBRA, FLASH_SPOT_MIN, SUN_RAY_LENGTH, SKY_RAYS, SKY_RAY_LENGTH, SKY_RAY_SPREAD,
} from '../config';

// Mapa de obstáculos y rayos de sombra: lo usan el terreno (luces puntuales) y el mapa de luz
const SHADOW_GLSL = `uniform float uBad;   // hay badlands en la zona (1) o no (0)
float occ(vec2 p) { return (texture(uOcc, (p - uOccRect.xy) / uOccRect.zw).r * 255.0 - 128.0) / 127.0 * RANGE; }

// Cuánta luz llega desde lp hasta p (0..1). El rayo avanza a saltos del tamaño de la distancia al borde más cercano
// (en ese círculo no hay nada que cambie), así que basta con pocos pasos. Cuenta los píxeles de roca que cruza,
// sin contar la roca en la que ya está metido el punto (esa la oscurece el fundido a negro de la roca).
float occUnder(vec2 p) { return (texture(uOcc, (p - uOccRect.xy) / uOccRect.zw).g * 255.0 - 128.0) / 127.0 * RANGE; }
// Formaciones de los badlands (0..1): roca de fondo que también tapa el sol, así entra por sus arcos y ventanas
float occForm(vec2 p) { return 1.0 - texture(uOcc, (p - uOccRect.xy) / uOccRect.zw).a; }

// Igual que shadowTo, pero para el sol y el cielo: la luz solo cuenta si el rayo llega a salir por encima de la
// superficie. Si se queda dentro (aunque sea en el aire de una caverna enorme), no llega luz.
float skyRay(vec2 p, vec2 dir, float L, float f0);

// ¿Hay roca de verdad a esa distancia? El campo suavizado deja "valles" donde casi hay roca pero no la hay (restos de
// rocas finas que se borraron): sin esto, harían sombras en el aire, donde no hay nada
bool realRockNear(vec2 q, float f) {
  float r = f + 1.5;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.785398;
    if (occ(q + vec2(cos(a), sin(a)) * r) < 0.0) return true;
  }
  return false;
}

float shadowTo(vec2 p, vec2 lp, float f0) {
  // Dentro de la roca, el rayo sale desde el punto más cercano de su superficie (el fundido de la roca ya oscurece por dentro)
  if (f0 < 0.0) {
    vec2 g = vec2(occ(p + vec2(1.0, 0.0)) - occ(p - vec2(1.0, 0.0)), occ(p + vec2(0.0, 1.0)) - occ(p - vec2(0.0, 1.0)));
    if (dot(g, g) > 1e-6) p += normalize(g) * (-f0 + 1.0);
    f0 = 0.0;
  }
  vec2 d = lp - p;
  float L = length(d);
  if (L < 1.0) return 1.0;
  vec2 dir = d / L;
  float t = 0.0, rock = 0.0, pen = 1.0;
  for (int i = 0; i < SHADOW_STEPS; i++) {
    if (t >= L) break;
    float f = occ(p + dir * t);
    float s = max(abs(f), 1.0);
    if (f < 0.0) rock += min(s, L - t);
    // Penumbra: si el rayo pasa cerca de un obstáculo (lejos del punto), la sombra empieza a difuminarse
    else if (t > 6.0 && f < RANGE * 0.9 && ${SHADOW_PENUMBRA.toFixed(1)} * f / t < pen && realRockNear(p + dir * t, f)) pen = ${SHADOW_PENUMBRA.toFixed(1)} * f / t;
    t += s;
  }
  if (t < L) return 0.0;   // se acabaron los saltos sin llegar (rozando una pared): mejor sombra que luz colándose
  return clamp(1.0 - (rock - max(-f0, 0.0)) / uShadowSoft, 0.0, 1.0) * smoothstep(0.0, 1.0, clamp(pen, 0.0, 1.0));
}

float skyRay(vec2 p, vec2 dir, float L, float f0) {
  if (f0 < 0.0) {
    vec2 g = vec2(occ(p + vec2(1.0, 0.0)) - occ(p - vec2(1.0, 0.0)), occ(p + vec2(0.0, 1.0)) - occ(p - vec2(0.0, 1.0)));
    if (dot(g, g) > 1e-6) p += normalize(g) * (-f0 + 1.0);
    f0 = 0.0;
  }
  float t = 0.0, rock = 0.0, pen = 1.0;
  bool out_ = false;
  for (int i = 0; i < SHADOW_STEPS; i++) {
    if (t >= L) break;
    vec2 s_ = p + dir * t;
    if (occUnder(s_) < 0.0) { out_ = true; break; }       // ya está fuera, en el cielo
    float f = occ(s_);
    float s = max(abs(f), 1.0);
    if (f < 0.0) rock += s;
    else if (t > 6.0 && f < RANGE * 0.9 && ${SHADOW_PENUMBRA.toFixed(1)} * f / t < pen && realRockNear(p + dir * t, f)) pen = ${SHADOW_PENUMBRA.toFixed(1)} * f / t;
    t += s;
  }
  if (!out_) return 0.0;
  // Cuanto más largo el camino hasta el cielo, menos luz (se apaga poco a poco hacia el fondo, sin corte)
  float reach = 1.0 - smoothstep(L * 0.35, L, t);
  return clamp(1.0 - rock / uShadowSoft, 0.0, 1.0) * smoothstep(0.0, 1.0, clamp(pen, 0.0, 1.0)) * reach;
}
// Sombra de las formaciones de los badlands (arcos, pilares) sobre lo de delante: personajes, props y el suelo.
// Se mira hacia el sol; la roca de fondo que el punto ya tiene detrás no cuenta (está detrás, no encima).
float archShadow(vec2 p) {
  if (uBad < 0.5) return 1.0;
  vec2 sd = normalize(uSunDir.xy + vec2(0.0, -0.0001));
  if (sd.y > -0.03) return 1.0;
  // La formación es una pared al fondo: el sol la atraviesa por sus huecos y proyecta hacia delante su silueta,
  // desplazada en el ángulo del sol. Sombra = roca de esa pared un poco hacia el sol (igual que los haces de luz).
  float blk = 0.0;
  for (int i = 1; i <= 6; i++) blk += occForm(p + sd * float(i) * 8.0);
  return 1.0 - ${BADLANDS_ARCH_SHADOW.toFixed(2)} * smoothstep(0.15, 0.85, blk / 6.0);
}
`;

// Pinta el campo (rojo) y la profundidad bajo la superficie (verde) en el mapa de obstáculos de la zona visible
const MUD_GLSL = `
// Barro alrededor del agua: cerca de cada charco (su caja: de orilla a orilla y del nivel al fondo)
uniform vec4 uMudPools[8];
uniform float uMudCount;
uniform float uMudWidth;
float mudNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5);
  float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// El barro abraza la cubeta: distancia a media elipse bajo el nivel del agua (de orilla a orilla y hasta el fondo),
// y por encima del nivel solo se extiende un poco por los lados. El borde se deshilacha con ruido (nada de cajas).
float mudAmount(vec2 q) {
  float m = 0.0;
  for (int k = 0; k < 8; k++) {
    if (float(k) >= uMudCount) break;
    vec4 P = uMudPools[k];
    float cx = (P.x + P.y) * 0.5, hw = max((P.y - P.x) * 0.5, 1.0), top = P.z - 2.0, D = max(P.w - top, 1.0);
    float dx = q.x - cx, dy = q.y - top, dist;
    if (dy < 0.0) dist = length(vec2(max(abs(dx) - hw, 0.0), -dy));
    else {
      float e = length(vec2(dx / hw, dy / D));
      vec2 g = vec2(dx / (hw * hw), dy / (D * D)) / max(e, 1e-3);
      dist = max(e - 1.0, 0.0) / max(length(g), 1e-4);
    }
    float n = mudNoise(q * 0.09) * 0.65 + mudNoise(q * 0.23 + 5.0) * 0.35 - 0.5;
    m = max(m, 1.0 - (dist + n * uMudWidth * 0.9) / uMudWidth);
  }
  return m;
}
`;

export const OCC_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uField;
out vec4 fragColor;
// alfa = 1 - formación de badlands (solo sobre la superficie; lo que no está generado queda en 1 = nada)
void main() { vec4 t = texture(uField, vUV); float form = (t.g * 255.0 - 128.0) / 127.0 * ${FIELD_RANGE.toFixed(1)} < ${BADLANDS_FORM_BELOW.toFixed(1)} ? smoothstep(0.45, 0.55, t.a) : 0.0; fragColor = vec4(t.r, t.g, t.b, 1.0 - form); }   // rojo = borde, verde = bajo la superficie, azul = arena
`;

// Dibuja el terreno en la GPU. Para cada punto de la pantalla:
//   1. lo pasa a "píxel de terreno" (para que los píxeles sean del tamaño que se pida)
//   2. lee el campo del chunk (interpolado por la GPU) y decide roca / cueva / cielo
// Como el borde sale de un campo continuo, queda nítido a cualquier resolución.

export const TERRAIN_VERTEX = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
out vec2 vWorld;
out vec2 vUV;
void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vWorld = aPosition;
  vUV = aUV;
}
`;

export const TERRAIN_FRAGMENT = `#version 300 es
precision highp float;
#define MAX_LIGHTS ${MAX_LIGHTS}
#define SHADOW_STEPS ${SHADOW_STEPS}
in vec2 vWorld;
in vec2 vUV;
uniform sampler2D uField;
uniform sampler2D uTile;     // textura de la roca
uniform sampler2D uNormal;   // su mapa de normales (calculado de sus luces y sombras)
uniform sampler2D uSand;     // textura de la arena
uniform sampler2D uSandNormal;
uniform float uSandGrit;     // ruido del borde arena-roca
uniform float uSandClump;
${MUD_GLSL}    // cuánto se agrupa ese ruido en grumos
// Luz (ver lighting.ts)
uniform vec3 uSunDir;        // hacia el sol
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uSkyDepth;     // hasta dónde llega la luz del cielo bajo la superficie
uniform vec3 uCaveLight;     // luz de las cuevas profundas
uniform float uRockDepth;    // lo que penetra la luz en la roca
uniform float uRockDeep;     // la luz que queda dentro de la roca
uniform float uRockTail;     // hasta dónde llega (× uRockDepth) la luz más tenue antes del negro
uniform float uRockDither;   // tramado entre tonos dentro de la roca
uniform float uRockStones;
uniform float uRockNotch;
uniform float uChipDepth;    // hasta cuántos píxeles dentro del borde se borran las juntas
uniform float uChipCut;      // lo hondas que tienen que ser las juntas para borrarse (0..1)    // muescas en las piedras al fundirse en el negro
uniform float uCaveShadow;   // luz del fondo de cueva pegado a la pared
uniform float uCaveShadowWidth;   // cuánto siguen las piedras de la textura el paso a negro (0 = corte liso)
uniform float uBevel;        // anchura del bisel del borde
uniform float uBevelStrength;
uniform float uTexNormal;    // fuerza del relieve de la textura
uniform float uSteps;        // niveles de luz (0 = suave)
uniform float uLightCount;
uniform sampler2D uOcc;      // mapa de obstáculos: el campo de toda la zona visible
uniform sampler2D uLm;       // mapa de luz: sol, cielo y linterna, ya con sus sombras
uniform sampler2D uLm2;      // sombras de las 3 primeras luces puntuales
uniform float uCaveTex;      // textura en el fondo de las cuevas
uniform float uCaveTexBright;
uniform float uUnlit;        // 1 = sin iluminación
uniform sampler2D uMoss;     // musgo del bioma de setas (alfa del campo = bioma)
uniform float uMossDepth;    // grosor de la capa de musgo en los suelos (píxeles de terreno)
uniform float uMossGlow;
uniform sampler2D uMud;      // barro (bordes del agua)
uniform sampler2D uPumice;   // pumita (losas de los badlands)
uniform sampler2D uPumiceNormal;
uniform sampler2D uGrass;    // musgo de la superficie
uniform float uGrassDepth;
uniform float uGrassAmount;     // brillo propio del musgo
uniform vec4 uPrints[16];     // huellas en la arena: x, y (suelo), fuerza
uniform float uPrintCount;
uniform vec4 uSwamp[5];
uniform vec2 uSwampRect;
float swampAt(float x) {
  float t = (x - uSwampRect.x) / max(uSwampRect.y, 1.0);
  int i = clamp(int(floor(t)), 0, 18);
  float a = uSwamp[i / 4][i % 4], b = uSwamp[(i + 1) / 4][(i + 1) % 4];
  return mix(a, b, clamp(t - float(i), 0.0, 1.0));
}
uniform vec4 uLmRect;
uniform vec4 uFlash;         // linterna: x, y, ángulo, encendida
uniform vec4 uFlashTarget;   // a dónde apunta (el ratón): x, y, distancia, alargamiento de la mancha
uniform vec4 uFlashSpot;     // brillo de la mancha, brillo del cono sobre la pared del fondo, luz dispersa, su ángulo
uniform vec4 uFlashCone;     // alcance, media apertura, difuminado, separación de colores (radianes)
uniform vec3 uFlashColor;
uniform vec3 uFlashEdge;
uniform vec4 uFlashFx;       // fuerza, anillos, vetas, polvo en el aire
uniform vec4 uOccRect;       // la zona que cubre: x, y, ancho, alto (píxeles de juego)
uniform float uShadowSoft;   // roca que atraviesa la luz antes de la sombra total
uniform vec4 uLights[MAX_LIGHTS];       // x, y, radio, fuerza
uniform vec4 uLightColors[MAX_LIGHTS];  // r, g, b
uniform vec3 uRock;
uniform vec3 uCave;
uniform float uPPU;          // píxeles de pantalla por píxel de juego
uniform float uPixel;        // tamaño del píxel de terreno, en píxeles de pantalla
uniform float uRough;        // irregularidad del borde, en píxeles de terreno
uniform float uRoughFreq;    // irregularidades por píxel de terreno
uniform float uDirtRough;    // borde granulado de la tierra (no la arena)
uniform float uDirtClump;
uniform float uWorldPerUV;   // píxeles de juego que mide un salto de 1.0 en la textura del campo
out vec4 fragColor;

const float RANGE = ${FIELD_RANGE.toFixed(1)};

float field(vec2 uv) { return (texture(uField, uv).r * 255.0 - 128.0) / 127.0 * RANGE; }
${SHADOW_GLSL}
// La luz final se reduce a uSteps tonos como mucho (pixel art), el más oscuro negro. Se cuenta el brillo respecto a la luz máxima
// (pleno sol), y se conserva el color de la luz.
// dith (-0.5..0.5): desplaza el redondeo entre tonos; con un patrón por píxel hace tramado en vez de corte seco
vec3 stepsD(vec3 light, float dith) {
  if (uSteps <= 0.0) return light;
  const vec3 W = vec3(0.299, 0.587, 0.114);
  float full = max(dot(uAmbient + uSunColor, W), 1e-4);
  float lum = dot(light, W);
  float t = clamp(lum / full, 0.0, 2.0);                // puede pasar del pleno sol (la linterna de cerca deslumbra)
  float q = floor(t * (uSteps - 1.0) + 0.5 + dith) / max(uSteps - 1.0, 1.0);   // el tono más bajo es negro
  return light * (max(q, 0.0) * full / max(lum, 1e-4));
}
vec3 steps(vec3 light) { return stepsD(light, 0.0); }

// Patrón de Bayer 4×4 por píxel de terreno: -0.5..0.5
float bayer(ivec2 p) {
  int x = p.x & 3, y = p.y & 3;
  int b = ((x ^ y) & 1) * 8 + (y & 1) * 4 + (((x ^ y) >> 1) & 1) * 2 + ((y >> 1) & 1);
  return (float(b) + 0.5) / 16.0 - 0.5;
}

// Luz que recibe un punto (q, en el mundo) con normal N. lm = mapa de luz: sol y cielo que llegan ahí (0..1).
vec3 shade(vec3 N, vec2 q, vec3 lm, float f0) {
  float vis = lm.g;
  float sun = max(dot(N, uSunDir), 0.0) * lm.r;
  // La luz de cueva también viene de arriba (rebote del cielo), así las paredes tienen relieve: suelos más claros, techos más oscuros
  float caveDir = 0.6 + 0.8 * max(dot(N, normalize(vec3(0.0, -1.0, 0.6))), 0.0);
  vec3 light = uAmbient * vis + uCaveLight * (1.0 - vis) * caveDir + uSunColor * sun;
  // Luces dinámicas: atenuación suave hasta el radio, y entran de lado según la normal (sin sombras todavía)
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (float(i) >= uLightCount) break;
    vec4 L = uLights[i];
    vec2 d = L.xy - q;
    float dist = length(d);
    if (dist >= L.z) continue;
    vec3 dir = normalize(vec3(d, L.z * 0.25));
    float k = pow(1.0 - dist / L.z, 2.0) * L.w * max(dot(N, dir), 0.0);
    if (k < 0.002) continue;
    k *= i < 3 ? texture(uLm2, (q - uLmRect.xy) / uLmRect.zw)[i] : shadowTo(q, L.xy, f0);
    light += uLightColors[i].rgb * k;
  }
  return light;
}

float hash(ivec2 p) {
  uvec2 u = uvec2(p) * uvec2(1597334673u, 3812015801u);
  uint n = (u.x ^ u.y) * 1597334673u;
  n ^= n >> 16;
  return float(n) / 4294967295.0;
}
float vnoise(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + ivec2(1, 0)), f.x),
             mix(hash(i + ivec2(0, 1)), hash(i + ivec2(1, 1)), f.x), f.y);
}

// Color y forma del haz de la linterna en q (sin sombra ni relieve): cono con borde suave, el centro blanco y el borde
// verdoso-azulado, los colores un poco separados en el borde (como al pasar por una lente), anillos y vetas de la lente.
// Mancha que el haz dibuja en la pared del fondo, centrada en el ratón. Su tamaño sale del ángulo del cono y la
// distancia; se alarga en la dirección del haz cuanto más lejos (llega a la pared más de lado). Mismo color, anillos
// y separación de colores en el borde que el haz.
vec3 flashSpot(vec2 q) {
  float D = uFlashTarget.z;
  if (D <= 0.0) return vec3(0.0);
  vec2 dir = vec2(cos(uFlash.z), sin(uFlash.z));
  vec2 d = q - uFlashTarget.xy;
  float u = dot(d, dir), v = dot(d, vec2(-dir.y, dir.x));
  float r = max(D * tan(uFlashCone.y), ${FLASH_SPOT_MIN.toFixed(1)});
  float R = r * (1.0 + uFlashTarget.w * D / uFlashCone.x);
  float fr = uFlashCone.w / max(uFlashCone.y, 1e-3);
  vec3 e = vec3(length(vec2(u / R, v / r))) / vec3(1.0 - fr, 1.0, 1.0 + fr);
  float soft = clamp(uFlashCone.z / uFlashCone.y, 0.05, 0.9);
  vec3 spot = 1.0 - smoothstep(1.0 - soft, 1.0, e);
  float e0 = e.g;
  vec3 col = mix(uFlashColor, uFlashEdge, smoothstep(0.15, 0.95, e0));
  float rings = 1.0 + uFlashFx.y * sin(e0 * 19.0 + 1.3) * smoothstep(0.1, 0.4, e0);
  float hot = 1.0 + 0.6 * (1.0 - smoothstep(0.0, 0.5, e0));
  float fall = pow(1.0 - clamp(D / uFlashCone.x, 0.0, 1.0) * 0.75, 1.5);
  return col * spot * rings * hot * fall * uFlashFx.x * uFlashSpot.x;
}

// Luz dispersa alrededor del haz: tenue, amplia y suave, y se apaga antes que el haz. Llega a roca y fondo.
vec3 flashSpill(vec2 q) {
  vec2 d = q - uFlash.xy;
  float L = length(d);
  float R = uFlashCone.x;
  if (L >= R || uFlashSpot.z <= 0.0) return vec3(0.0);
  float da = abs(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265);
  float k = 1.0 - smoothstep(0.0, uFlashCone.y + uFlashSpot.w, da);
  k = mix(0.5, 1.0, k);    // detrás también llega bastante (rebota por todas partes), pero sobre todo hacia delante
  float fall = pow(1.0 - L / R, 1.5);
  return mix(uFlashColor, uFlashEdge, 0.5) * k * fall * uFlashSpot.z * uFlashFx.x;
}

vec3 flashBeam(vec2 q) {
  vec2 d = q - uFlash.xy;
  float L = length(d);
  if (L >= uFlashCone.x) return vec3(0.0);
  float da = abs(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265);
  float half_ = uFlashCone.y, soft = uFlashCone.z, fr = uFlashCone.w;
  vec3 edge = vec3(half_ - fr, half_, half_ + fr);           // rojo más estrecho, azul más ancho
  vec3 cone = 1.0 - smoothstep(edge - soft, edge, vec3(da));
  float a = da / half_;                                       // 0 en el centro, 1 en el borde
  vec3 col = mix(uFlashColor, uFlashEdge, smoothstep(0.15, 0.95, a));
  float rings = 1.0 + uFlashFx.y * sin(a * 19.0 + 1.3) * smoothstep(0.1, 0.4, a);
  float streak = 1.0 - uFlashFx.z * vnoise(vec2(a * 9.0 * sign(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265) + 40.0, 0.5));
  float fall = pow(1.0 - L / uFlashCone.x, 1.4) * smoothstep(4.0, 26.0, L);   // se apaga a lo lejos, y no deslumbra al propio jugador
  return col * cone * rings * streak * fall * uFlashFx.x;
}

// Borde del fondo (la pared lejana que asoma en las entradas de cueva): una fila de bultos de roca redondeados, de
// anchura y altura variadas (anclados al mundo). Las cimas llegan a la línea del fondo y entre bulto y bulto se hunde.
float lumpRow(float x, float W, int seed) {
  float k0 = floor(x / W);
  float best = 0.0;
  for (int o = -1; o <= 1; o++) {
    float k = k0 + float(o);
    float c = (k + 0.5) * W + (hash(ivec2(int(k), 977 + seed)) - 0.5) * W * 0.35;
    float r = W * (0.42 + 0.2 * hash(ivec2(int(k), 311 + seed)));   // separados: entre bulto y bulto hay un hueco
    float h = 0.45 + 0.55 * hash(ivec2(int(k), 53 + seed));
    float e = (x - c) / r;
    if (abs(e) < 1.0) best = max(best, h * sqrt(1.0 - e * e));
  }
  return best;
}
float bgLumps(float x) {
  // Bultos grandes y, encima, otros más pequeños (piedras): el borde no es una fila de semicírculos iguales
  float big = lumpRow(x, ${BG_LUMP_WIDTH.toFixed(1)}, 0);
  float small = lumpRow(x + 7.0, ${(BG_LUMP_WIDTH * 0.45).toFixed(2)}, 101);
  return max(big, big * 0.55 + small * 0.5);   // 0..1: 1 = cima de un bulto
}
bool bgEdgeCut(float under, vec2 cell, float stone, float unit) {
  if (under > ${BG_LUMP_DEPTH.toFixed(1)} + 1.0) return false;
  float x = (cell.x + 0.5) * unit;
  return under < ${BG_LUMP_DEPTH.toFixed(1)} * (1.0 - bgLumps(x));
}

// ── Badlands: luz de las formaciones ──
// Cuanto más roca hay entre el punto y el aire en la dirección del sol, más oscuro; junto al aire, claro.
// Se miran tres direcciones (la del sol y dos a los lados) para que no salgan rayas.
float badDepth(vec2 q) {
  vec2 sd = normalize(uSunDir.xy + vec2(0.0, -0.0001));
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
  // Centro del píxel de terreno en el que cae este punto
  float unit = uPixel / uPPU;                 // un píxel de terreno, en píxeles de juego
  vec2 cell = floor(vWorld / unit);
  vec2 q = (cell + 0.5) * unit;

  vec4 t = texture(uField, vUV + (q - vWorld) / uWorldPerUV);
  float f = (t.r * 255.0 - 128.0) / 127.0 * RANGE;   // píxeles hasta el borde
  float under = (t.g * 255.0 - 128.0) / 127.0 * RANGE;

  if (uRough > 0.0 && uRoughFreq > 0.0) {
    vec2 p = cell * uRoughFreq;
    float n = vnoise(p) * 0.65 + vnoise(p * 2.3 + 17.0) * 0.35 - 0.5;
    f += n * 2.0 * uRough * unit;
  }
  // Tierra: borde granulado (granos de 1 píxel y grumos pequeños que entran y salen). La arena queda como estaba.
  float mudA = uMudCount > 0.0 ? mudAmount(q) : 0.0;
  if (uDirtRough > 0.0 && f > -3.0 * unit && f < 3.0 * unit) {
    float g0 = mix(hash(ivec2(cell)), vnoise(cell * 0.5 + 11.0), uDirtClump) - 0.5;
    if (t.b + g0 * uSandGrit <= 0.5 && mudA + g0 * uSandGrit <= 0.5) f += (mix(hash(ivec2(cell) + ivec2(23, 61)), vnoise(cell * 0.45 + 3.0), uDirtClump) - 0.5) * 2.0 * uDirtRough * unit;
  }
  // Huellas en la arena (solo visual): bajo el pie apoyado la arena se hunde, con forma suave
  if (uPrintCount > 0.0 && t.b > 0.35 && f > -10.0 && f < 6.0) {
    float wf = 1.0 - smoothstep(2.0, 9.0, -f);   // se apaga suave hacia dentro (sin cortes)
    for (int k = 0; k < 16; k++) {
      if (float(k) >= uPrintCount) break;
      vec4 P = uPrints[k];
      float dx = abs(q.x - P.x), dy = q.y - P.y;
      if (dx > ${PRINT_WIDTH.toFixed(1)} || abs(dy) > 10.0) continue;
      float wy = 1.0 - smoothstep(4.0, 10.0, abs(dy));   // y se apaga suave arriba y abajo
      float u = dx / ${PRINT_WIDTH.toFixed(1)};
      float dent = u < 1.0 ? ${PRINT_DEPTH.toFixed(2)} * (0.5 + 0.5 * cos(3.14159 * u)) : 0.0;
      f += dent * P.z * wf * wy;
    }
  }

  // Luz del cielo: entra por arriba y se apaga con la profundidad bajo la superficie
  // Luz del sol, del cielo y de la linterna que llega aquí, ya con sombras (del mapa de luz)
  vec3 lm = texture(uLm, (q - uLmRect.xy) / uLmRect.zw).rgb;
  if (f <= 0.0) lm.r *= archShadow(q);   // suelo y losas a la sombra de los arcos
  vec3 flash = uFlash.w > 0.5 && lm.b > 0.001 ? lm.b * flashBeam(q) : vec3(0.0);
  vec3 spill = uFlash.w > 0.5 && lm.b > 0.001 ? lm.b * flashSpill(q) : vec3(0.0);
  float lod = clamp(log2(max(unit, 1.0)), 0.0, 6.0);

  // Contorno de piedras: en los primeros píxeles del borde, las juntas entre piedras se borran y se ve lo de detrás
  // (cielo o cueva). Así el borde del terreno sigue la forma de cada piedra. Solo es visual: la colisión no cambia.
  // Material: la arena viene en el azul del campo (0.5 = borde). Se le suma ruido por píxel de terreno, granos sueltos
  // y grumos, así el borde con la roca sale granulado y no es una línea lisa.
  float grit = mix(hash(ivec2(cell)), vnoise(cell * 0.35 + 31.0), uSandClump) - 0.5;
  // Barro (junto al agua): como la arena, con el mismo borde granulado. Es liso: no se le borran píxeles del borde
  bool mud = mudA + grit * uSandGrit > 0.5;
  bool sand = !mud && t.b + grit * uSandGrit > 0.5;
  bool pumice = f <= 0.0 && under < -${(SURFACE_BG_MARGIN + PUMICE_ABOVE).toFixed(1)};   // losas de los badlands (solo la roca: el fondo es fondo)
  if (pumice) { mud = false; sand = false; }
  // La pumita tiene su propio relieve (sus poros quedan hundidos y en sombra, no planos)
  vec2 tuv = q / (pumice ? vec2(textureSize(uPumice, 0)) : sand || mud ? vec2(textureSize(uSand, 0)) : vec2(textureSize(uTile, 0)));
  vec3 nm = pumice ? textureLod(uPumiceNormal, tuv, lod).rgb : sand || mud ? textureLod(uSandNormal, tuv, lod).rgb : textureLod(uNormal, tuv, lod).rgb;
  float stone = nm.b;                           // altura en la textura: 1 = centro de piedra, 0 = junta
  bool chipped = !mud && f <= 0.0 && uChipDepth > 0.0 && stone < uChipCut * (1.0 - (-f) / uChipDepth);

  if (f <= 0.0 && !chipped) {
    // Normal del borde: la pendiente del campo apunta hacia el aire. Cerca del borde inclina la luz (bisel).
    vec2 uv = vUV + (q - vWorld) / uWorldPerUV;
    float e = unit / uWorldPerUV;
    vec2 g = vec2(field(uv + vec2(e, 0.0)) - field(uv - vec2(e, 0.0)), field(uv + vec2(0.0, e)) - field(uv - vec2(0.0, e)));
    vec2 edgeN = dot(g, g) > 1e-6 ? normalize(g) : vec2(0.0);
    float bevel = 1.0 - smoothstep(0.0, uBevel, -f);
    // Relieve de la textura
    vec2 txy = nm.rg * 2.0 - 1.0;
    vec3 N = normalize(vec3(edgeN * bevel * uBevelStrength + txy * uTexNormal, sqrt(max(1.0 - dot(txy, txy), 0.0))));
    // La luz entra poco en la roca. Al alejarse del borde se van apagando primero las juntas y luego las piedras,
    // que se encogen hasta fundirse en el negro: así el corte sigue las piedras y no es una línea lisa.
    float d = 1.0 - smoothstep(0.0, uRockDepth, -f);
    // Muescas: cada píxel de terreno tiene un poco de azar, así las piedras que se apagan acaban mordidas y no redondas
    // (solo quitan: nunca encienden un píxel que ya estaba apagado, así no salen puntitos sueltos en el negro)
    float notch = hash(ivec2(floor(q))) * uRockNotch * 0.3 * (1.0 - d);
    float lit = clamp(d * (1.0 + uRockStones) + (stone - 1.0) * uRockStones - notch, 0.0, 1.0);
    // Cola: lo más tenue sigue más hondo y se apaga poco a poco (el interior sigue siendo negro)
    float tail = 1.0 - smoothstep(uRockDepth * 0.5, uRockDepth * uRockTail, -f);
    float depth = mix(uRockDeep * tail, 1.0, lit);
    // Tramado solo dentro de la roca (no en la cara iluminada del borde)
    vec3 albedo = pumice ? textureLod(uPumice, tuv, lod).rgb
                : mud ? textureLod(uMud, q / vec2(textureSize(uMud, 0)), lod).rgb
                : sand ? textureLod(uSand, tuv, lod).rgb : textureLod(uTile, tuv, lod).rgb;
    if (pumice) depth = max(depth, 0.85);   // la losa es fina: no se apaga hacia dentro como la roca
    // Bioma de musgo: una capa de musgo por todo el borde, con el fondo irregular (más gruesa en los suelos)
    float mossy = 0.0;
    if (!sand && !mud && under > ${BADLANDS_FORM_BELOW.toFixed(1)} && t.a > 0.3) {
      float bio = t.a + (hash(ivec2(cell) + ivec2(7, 91)) - 0.5) * 0.3;
      float up = 0.75 + 0.25 * smoothstep(-0.2, 0.6, -edgeN.y);
      float ragged = 0.5 + vnoise(cell * 0.6 + 5.0) * 0.9 + (hash(ivec2(cell) + ivec2(3, 17)) - 0.5) * 0.4;
      if (bio > 0.5 && -f < uMossDepth * unit * up * ragged) { albedo = textureLod(uMoss, q / vec2(textureSize(uMoss, 0)), lod).rgb; mossy = 1.0; }
    }
    // Musgo de la superficie: a manchas, en los suelos a cielo abierto (donde llega la luz del cielo)
    if (!sand && !mud && mossy < 0.5 && lm.g > 0.3) {
      float patchy = vnoise(q * 0.012 + 41.0) * 0.7 + vnoise(q * 0.05 + 3.0) * 0.3 + (hash(ivec2(cell) + ivec2(11, 5)) - 0.5) * 0.12;
      float up = smoothstep(0.15, 0.6, -edgeN.y);
      float ragged = 0.5 + vnoise(cell * 0.6 + 9.0) * 0.9 + (hash(ivec2(cell) + ivec2(5, 29)) - 0.5) * 0.4;
      // En el pantano la hierba lo cubre todo y es más gruesa
      float sw = smoothstep(0.35, 0.65, swampAt(q.x));
      if (patchy > 1.0 - mix(uGrassAmount, 1.2, sw) && -f < uGrassDepth * (1.0 + 0.7 * sw) * unit * up * ragged)
        albedo = textureLod(uGrass, q / vec2(textureSize(uGrass, 0)), lod).rgb;
    }
    // El tramado sigue la textura (lo claro de cada piedra aguanta más que las juntas) con algo de azar por píxel
    float texL = dot(albedo, vec3(0.299, 0.587, 0.114)) / max(dot(uRock, vec3(0.299, 0.587, 0.114)), 1e-3);
    float dith = clamp((texL - 1.0) * 0.9 + (hash(ivec2(cell)) - 0.5) * 0.35, -0.5, 0.5)
               * uRockDither * smoothstep(uRockDepth * 0.2, uRockDepth * 0.7, -f);
    vec2 fd = uFlash.xy - q;
    float fndl = max(dot(N, normalize(vec3(fd, length(fd) * 0.3))), 0.0);
    // La linterna solo entra en la franja del borde de la roca (no en la luz mínima del interior)
    fragColor = vec4(albedo * stepsD(shade(N, q, lm, f) * depth + (flash + spill) * fndl * d, dith), 1.0);
    fragColor.rgb += albedo * uMossGlow * mossy;      // el musgo brilla un poco por sí mismo
    if (uUnlit > 0.5) fragColor = vec4(albedo, 1.0);
  }
  // Fondo: el de las cuevas y, sobre la superficie, las formaciones de los badlands (van en el canal del musgo)
  // (la formación sigue un poco por debajo de la superficie: así se junta con el fondo de las cuevas, sin corte)
  else if ((under > 0.0 && !bgEdgeCut(under, cell, stone, unit)) || (under < ${BADLANDS_FORM_BELOW.toFixed(1)} && t.a > 0.5)) {
    // El fondo de la cueva se oscurece junto a las paredes (sombra de contacto), así tiene profundidad
    float ao = mix(uCaveShadow, 1.0, smoothstep(0.0, uCaveShadowWidth, f));
    // El fondo es una pared de roca lejana: su textura, más oscura y con poco relieve. Así la linterna ilumina una
    // superficie real en vez de una mancha plana. El polvo del aire hace algo visibles los haces de sol.
    vec3 alb = mix(uCave, (sand ? textureLod(uSand, tuv, lod).rgb : textureLod(uTile, tuv, lod).rgb) * uCaveTexBright, uCaveTex);
    vec2 bxy = (nm.rg * 2.0 - 1.0) * 0.6;
    vec3 Nb = normalize(vec3(bxy, 1.0));
    vec2 fd = uFlash.xy - q;
    float fndl = max(dot(Nb, normalize(vec3(fd, length(fd) * 0.6 + 8.0))), 0.0);
    vec3 haze = uFlashFx.w * uSunColor * lm.r * (1.0 - lm.g);
    // Sobre la pared del fondo: la mancha en el ratón y, antes de ella, el cono tenue
    vec3 flashBg = uFlash.w > 0.5 && lm.b > 0.001 ? lm.b * flashSpot(q) : vec3(0.0);
    flashBg += flash * uFlashSpot.y * (1.0 - smoothstep(uFlashTarget.z * 0.85, uFlashTarget.z, length(fd))) + spill;
    fragColor = vec4(alb * steps(shade(Nb, q, lm, f) * ao + flashBg * fndl * 1.4 * ao) + haze * uCave, 1.0);
    if (uBad > 0.5 && under < ${BADLANDS_FORM_BELOW.toFixed(1)} && t.a > 0.5) {
      float l = 1.0 - badDepth(q) / ${BADLANDS_DEPTH.toFixed(1)};
      fragColor.rgb *= mix(${BADLANDS_DEEP.toFixed(2)}, ${BADLANDS_EDGE.toFixed(2)}, floor(l * 4.0 + 0.5) / 4.0);   // por bandas (pixel art)
    }
    if (uUnlit > 0.5) fragColor = vec4(alb * 0.6, 1.0);   // el fondo de cueva algo más oscuro, para distinguirlo de la roca
  }
  else {
    fragColor = vec4(0.0);
  }
}
`;

// ── Mapa de luz ──────────────────────────────────────────
// Un texel cada LIGHTMAP_TEXEL píxeles. Guarda cuánta luz llega a ese punto (0..1), con sus sombras:
//   rojo = sol (un rayo hacia él), verde = cielo (abanico de rayos hacia arriba), azul = linterna (un rayo hacia ella)
// El terreno lo lee y pone el color, la dirección de la luz y el relieve; aquí solo se calculan las sombras, que es lo caro.
export const LIGHTMAP_FRAGMENT = `#version 300 es
precision highp float;
#define SHADOW_STEPS ${SHADOW_STEPS}
#define SKY_RAYS ${SKY_RAYS}
in vec2 vWorld;
uniform sampler2D uOcc;
uniform vec4 uOccRect;
uniform float uShadowSoft;
uniform vec4 uLmRect;
uniform vec3 uSunDir;
uniform vec4 uFlash;        // x, y, ángulo, encendida
uniform vec4 uFlashSpot;
uniform vec4 uFlashCone;    // alcance, media apertura, difuminado, separación de colores (radianes)
out vec4 fragColor;
const float RANGE = ${FIELD_RANGE.toFixed(1)};
${SHADOW_GLSL}
void main() {
  vec2 p = uLmRect.xy + vWorld * uLmRect.zw;
  float f0 = occ(p);
  vec2 sd = normalize(uSunDir.xy + vec2(0.0, -0.0001));
  float sun = skyRay(p, sd, ${SUN_RAY_LENGTH.toFixed(1)}, f0);
  float sky = 0.0;
  for (int i = 0; i < SKY_RAYS; i++) {
    float a = radians(${SKY_RAY_SPREAD.toFixed(1)}) * (SKY_RAYS > 1 ? float(i) / float(SKY_RAYS - 1) * 2.0 - 1.0 : 0.0);
    sky += skyRay(p, vec2(sin(a), -cos(a)), ${SKY_RAY_LENGTH.toFixed(1)}, f0);
  }
  sky /= float(SKY_RAYS);
  float flash = 0.0;
  if (uFlash.w > 0.5) {
    vec2 d = p - uFlash.xy;
    float L = length(d);
    float da = abs(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265);
    // solo se lanza el rayo dentro del cono (con su borde): fuera no hace falta
    if (L < uFlashCone.x * 1.4 && (uFlashSpot.z > 0.0 || da < (uFlashCone.y + uFlashCone.z + uFlashCone.w) * 1.3 + 0.05)) flash = shadowTo(p, uFlash.xy, f0);
  }
  fragColor = vec4(sun, sky, flash, 1.0);
}
`;

// Segundo mapa de luz: cuánta luz llega de cada una de las 3 primeras luces puntuales (rojo, verde, azul), con sombras
export const LIGHTMAP2_FRAGMENT = `#version 300 es
precision highp float;
#define SHADOW_STEPS ${SHADOW_STEPS}
#define MAX_LIGHTS ${MAX_LIGHTS}
in vec2 vWorld;
uniform sampler2D uOcc;
uniform vec4 uOccRect;
uniform float uShadowSoft;
uniform vec4 uLmRect;
uniform float uLightCount;
uniform vec4 uLights[MAX_LIGHTS];
uniform vec3 uSunDir;
out vec4 fragColor;
const float RANGE = ${FIELD_RANGE.toFixed(1)};
${SHADOW_GLSL}
void main() {
  vec2 p = uLmRect.xy + vWorld * uLmRect.zw;
  float f0 = occ(p);
  vec3 v = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    if (float(i) >= uLightCount) break;
    vec4 L = uLights[i];
    if (distance(p, L.xy) < L.z) v[i] = shadowTo(p, L.xy, f0);
  }
  fragColor = vec4(v, 1.0);
}
`;

// Luz sobre los sprites (personaje...): lee los mapas de luz en cada píxel. El sprite mira a la cámara (normal hacia fuera).
export const SPRITE_LIGHT_FRAGMENT = `#version 300 es
precision highp float;
#define MAX_LIGHTS ${MAX_LIGHTS}
const float RANGE = ${FIELD_RANGE.toFixed(1)};
in vec2 vTextureCoord;
uniform sampler2D uTexture;
uniform sampler2D uOcc;
uniform vec4 uPrints[16];
uniform float uPrintCount;
uniform vec4 uOccRect;
uniform float uUnlit;
uniform float uEmissive;        // brillo propio mínimo (setas...): reciben luz como todo, pero nunca bajan de esto
uniform float uSSS;             // subsurface scattering (plantas): cuánta luz las atraviesa
uniform float uHighlightOnly;   // 1 = las normales solo añaden brillos (el personaje)
uniform float uDome;            // > 0 = relieve de cúpula (criaturas): la altura es la opacidad media en un radio
uniform float uDomeR;           // separación entre anillos de esa media (2 = cochinillas; más para bichos grandes)
const float SPRITE_RELIEF = ${SPRITE_RELIEF.toFixed(2)};
const vec3 SSS_TINT = vec3(${SSS_TINT.map((v) => v.toFixed(3)).join(', ')});
uniform sampler2D uNormal;      // relieve de la roca (azul = altura de la piedra), para las muescas del borde
uniform sampler2D uSandNormal;
uniform float uPixel;
uniform float uPPU;
uniform float uChipDepth;
uniform float uChipCut;
uniform float uSandGrit;
uniform float uSandClump;
${MUD_GLSL}
uniform float uDirtRough;
uniform float uDirtClump;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform sampler2D uLm;
uniform sampler2D uLm2;
uniform vec2 uView;
uniform float uZoom;
uniform vec4 uLmRect;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uCaveLight;
uniform float uSteps;
uniform float uLightCount;
uniform vec4 uLights[MAX_LIGHTS];
uniform vec4 uLightColors[MAX_LIGHTS];
uniform vec4 uFlash;
uniform vec4 uFlashCone;
uniform vec4 uFlashSpot;
uniform vec4 uFlashFx;
uniform vec3 uFlashColor;
uniform vec3 uFlashEdge;
out vec4 fragColor;
vec3 steps(vec3 light) {
  if (uSteps <= 0.0) return light;
  const vec3 W = vec3(0.299, 0.587, 0.114);
  float full = max(dot(uAmbient + uSunColor, W), 1e-4);
  float lum = dot(light, W);
  float t = clamp(lum / full, 0.0, 2.0);
  float q = floor(t * (uSteps - 1.0) + 0.5) / max(uSteps - 1.0, 1.0);
  return light * (q * full / max(lum, 1e-4));
}
float hash(ivec2 p) {
  uvec2 u = uvec2(p) * uvec2(1597334673u, 3812015801u);
  uint n = (u.x ^ u.y) * 1597334673u;
  n ^= n >> 16;
  return float(n) / 4294967295.0;
}
float vnoise(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + ivec2(1, 0)), f.x),
             mix(hash(i + ivec2(0, 1)), hash(i + ivec2(1, 1)), f.x), f.y);
}
// Altura de un punto del sprite: la opacidad (fuera = 0) por el brillo del dibujo (lo claro sobresale)
float sprH(vec2 uv) {
  vec4 t = texture(uTexture, uv);
  float l = dot(t.rgb, vec3(0.299, 0.587, 0.114)) / max(t.a, 1e-3);
  return t.a * (0.55 + 0.45 * l);
}
// La luz que llega a un píxel de sprite con la normal N. plain = como antes de las normales (luz plana).
// through = la luz que llega sin mirar la normal (para la que atraviesa las plantas).
void spriteLight(vec3 N, bool plain, vec2 w, vec3 lm, vec3 lm2, out vec3 light, out vec3 through) {
  // La misma luz que el terreno (shade): sol según la normal, cielo, cueva desde arriba y luces que entran de lado
  float caveDir = plain ? 1.0 : 0.6 + 0.8 * max(dot(N, normalize(vec3(0.0, -1.0, 0.6))), 0.0);
  light = uAmbient * lm.g + uCaveLight * (1.0 - lm.g) * caveDir + uSunColor * (plain ? max(uSunDir.z, 0.0) : max(dot(N, uSunDir), 0.0)) * lm.r;
  through = uSunColor * lm.r;            // la luz que llega aquí sin mirar la normal (para la que atraviesa las hojas)
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (float(i) >= uLightCount) break;
    vec4 L = uLights[i];
    vec2 d = L.xy - w;
    float dist = length(d);
    if (dist >= L.z) continue;
    float k = pow(1.0 - dist / L.z, 2.0) * L.w;
    if (i < 3) k *= lm2[i];
    light += uLightColors[i].rgb * k * (plain ? 0.7 : max(dot(N, normalize(vec3(d, L.z * 0.25))), 0.0));
    through += uLightColors[i].rgb * k * 0.6;
  }
  // Linterna: haz y luz dispersa, con su sombra del mapa de luz, entrando según la normal
  if (uFlash.w > 0.5) {
    vec2 d = w - uFlash.xy;
    float L = length(d);
    if (L < uFlashCone.x) {
      float fndl = max(dot(N, normalize(vec3(-d, L * 0.3))), 0.0);
      float da = abs(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265);
      vec3 fl = vec3(0.0);
      if (lm.b > 0.001) {
        float cone = 1.0 - smoothstep(uFlashCone.y - uFlashCone.z, uFlashCone.y, da);
        float fall = pow(1.0 - L / uFlashCone.x, 1.4) * smoothstep(4.0, 26.0, L);
        fl += mix(uFlashColor, uFlashEdge, smoothstep(0.15, 0.95, da / uFlashCone.y)) * cone * fall * uFlashFx.x * lm.b;
      }
      float ks = mix(0.5, 1.0, 1.0 - smoothstep(0.0, uFlashCone.y + uFlashSpot.w, da));
      fl += mix(uFlashColor, uFlashEdge, 0.5) * ks * pow(1.0 - L / uFlashCone.x, 1.5) * 1.5 * uFlashSpot.z * uFlashFx.x * max(lm.b, step(L, 20.0));
      light += fl * (plain ? 1.0 : fndl * 1.4);
      through += fl;
    }
  }
}
uniform float uBad;
float occForm(vec2 p) { return 1.0 - texture(uOcc, (p - uOccRect.xy) / uOccRect.zw).a; }
// Sombra de las formaciones de los badlands (arcos, pilares) sobre lo de delante: personajes, props y el suelo.
// Se mira hacia el sol; la roca de fondo que el punto ya tiene detrás no cuenta (está detrás, no encima).
float archShadow(vec2 p) {
  if (uBad < 0.5) return 1.0;
  vec2 sd = normalize(uSunDir.xy + vec2(0.0, -0.0001));
  if (sd.y > -0.03) return 1.0;
  // La formación es una pared al fondo: el sol la atraviesa por sus huecos y proyecta hacia delante su silueta,
  // desplazada en el ángulo del sol. Sombra = roca de esa pared un poco hacia el sol (igual que los haces de luz).
  float blk = 0.0;
  for (int i = 1; i <= 6; i++) blk += occForm(p + sd * float(i) * 8.0);
  return 1.0 - ${BADLANDS_ARCH_SHADOW.toFixed(2)} * smoothstep(0.15, 0.85, blk / 6.0);
}

void main() {
  // El píxel exacto de la capa (sin interpolar): si cae justo entre dos, no depende del redondeo de cada fotograma
  vec4 c = texelFetch(uTexture, ivec2(floor(vTextureCoord * uInputSize.xy + 0.25)), 0);
  if (c.a <= 0.0) { fragColor = c; return; }
  vec2 w = (vTextureCoord * uInputSize.xy + uOutputFrame.xy) * uZoom + uView;
  // Los sprites van detrás del terreno: lo que cae dentro de la roca no se dibuja (el fondo de cueva sí queda detrás).
  // Se mira el mismo píxel de terreno que pinta el terreno, con su borde granulado y sus muescas (donde el terreno
  // borra las juntas de las piedras y deja ver lo de detrás, el sprite también se ve).
  float unit = uPixel / uPPU;
  vec2 cell = floor(w / unit);
  vec2 q = (cell + 0.5) * unit;
  vec4 oc = texture(uOcc, (q - uOccRect.xy) / uOccRect.zw);
  float rock = (oc.r * 255.0 - 128.0) / 127.0 * RANGE;
  // (las huellas de la arena, igual que en el terreno: lo que cae en el hoyo se ve)
  if (uPrintCount > 0.0 && oc.b > 0.35 && rock > -10.0 && rock < 6.0) {
    float wf = 1.0 - smoothstep(2.0, 9.0, -rock);
    for (int k = 0; k < 16; k++) {
      if (float(k) >= uPrintCount) break;
      vec4 P = uPrints[k];
      float dx = abs(q.x - P.x), dy = q.y - P.y;
      if (dx > ${PRINT_WIDTH.toFixed(1)} || abs(dy) > 10.0) continue;
      float wy = 1.0 - smoothstep(4.0, 10.0, abs(dy));   // y se apaga suave arriba y abajo
      float u = dx / ${PRINT_WIDTH.toFixed(1)};
      rock += (u < 1.0 ? ${PRINT_DEPTH.toFixed(2)} * (0.5 + 0.5 * cos(3.14159 * u)) : 0.0) * P.z * wf * wy;
    }
  }
  // La pumita es una plataforma que se atraviesa: el jugador y lo demás quedan por delante de ella
  bool pumiceHere = (oc.g * 255.0 - 128.0) / 127.0 * RANGE < -${(SURFACE_BG_MARGIN + PUMICE_ABOVE).toFixed(1)};
  if (rock < 3.0 * unit && !pumiceHere) {
    float grit = mix(hash(ivec2(cell)), vnoise(cell * 0.35 + 31.0), uSandClump) - 0.5;
    float mudA = uMudCount > 0.0 ? mudAmount(q) : 0.0;
    bool mud = mudA + grit * uSandGrit > 0.5;
    bool sand = !mud && oc.b + grit * uSandGrit > 0.5;
    if (uDirtRough > 0.0 && rock > -3.0 * unit) {
      float g0 = mix(hash(ivec2(cell)), vnoise(cell * 0.5 + 11.0), uDirtClump) - 0.5;
      if (oc.b + g0 * uSandGrit <= 0.5 && mudA + g0 * uSandGrit <= 0.5) rock += (mix(hash(ivec2(cell) + ivec2(23, 61)), vnoise(cell * 0.45 + 3.0), uDirtClump) - 0.5) * 2.0 * uDirtRough * unit;
    }
    if (rock <= 0.0) {
      bool chipped = false;
      if (!mud && uChipDepth > 0.0 && -rock < uChipDepth) {
        float lod = clamp(log2(max(unit, 1.0)), 0.0, 6.0);
        vec2 tuv = q / (sand ? vec2(textureSize(uSandNormal, 0)) : vec2(textureSize(uNormal, 0)));
        float stone = sand ? textureLod(uSandNormal, tuv, lod).b : textureLod(uNormal, tuv, lod).b;
        chipped = stone < uChipCut * (1.0 - (-rock) / uChipDepth);
      }
      if (!chipped) { fragColor = vec4(0.0); return; }
    }
  }
  if (uUnlit > 0.5) { fragColor = c; return; }
  // Normal simulada, como el mapa de normales del terreno: la altura sale de la forma del sprite (el borde baja, como un
  // bisel) y del brillo del dibujo (lo claro sobresale). Se mide en la imagen ya dibujada, así vale para todo:
  // girados, reflejados o doblados por el viento.
  vec2 tx = uInputSize.zw;
  float hR1 = sprH(vTextureCoord + vec2(tx.x, 0.0)), hL1 = sprH(vTextureCoord - vec2(tx.x, 0.0));
  float hD1 = sprH(vTextureCoord + vec2(0.0, tx.y)), hU1 = sprH(vTextureCoord - vec2(0.0, tx.y));
  float hR2 = sprH(vTextureCoord + vec2(tx.x * 2.0, 0.0)), hL2 = sprH(vTextureCoord - vec2(tx.x * 2.0, 0.0));
  float hD2 = sprH(vTextureCoord + vec2(0.0, tx.y * 2.0)), hU2 = sprH(vTextureCoord - vec2(0.0, tx.y * 2.0));
  vec2 grad = vec2(hR1 - hL1, hD1 - hU1) * 0.8 + vec2(hR2 - hL2, hD2 - hU2) * 0.35;
  vec3 N = normalize(vec3(-grad * SPRITE_RELIEF, 1.0));
  if (uDome > 0.0) {
    // Cúpula: la pendiente de la opacidad suavizada en un radio de ~6 px (todo el caparazón queda redondeado),
    // más el relieve fino del dibujo (las juntas de las placas)
    vec2 dg = vec2(0.0);
    for (int k = 0; k < 12; k++) {
      float an = float(k) * 0.5236;
      vec2 d = vec2(cos(an), sin(an));
      // (los bichos grandes miden con más anillos y más separados: la cúpula es de su tamaño, no solo del borde)
      int rings = uDomeR > 3.0 ? 5 : 3;
      for (int r = 1; r <= rings; r++) {
        vec2 sc = vTextureCoord + d * tx * float(r) * uDomeR;
        // Fuera de la imagen (más allá del borde de la pantalla) no se sabe qué hay: se supone que el bicho sigue igual.
        // Si contase como vacío, la luz cambiaría al acercarse al borde
        vec2 sp = sc * uInputSize.xy;
        bool inside = sp.x >= 0.5 && sp.y >= 0.5 && sp.x <= uOutputFrame.z - 0.5 && sp.y <= uOutputFrame.w - 0.5;
        float a = inside ? texture(uTexture, sc).a : c.a;
        dg += d * a / (uDomeR > 3.0 ? 2.2 : float(r));
      }
    }
    N = normalize(vec3(-dg * uDome * 0.35 - grad * SPRITE_RELIEF * 0.6, 1.0));
  }
  vec2 uv = (w - uLmRect.xy) / uLmRect.zw;
  vec3 lm = texture(uLm, uv).rgb;
  lm.r *= archShadow(w);   // a la sombra de los arcos de los badlands
  vec3 lm2 = texture(uLm2, uv).rgb;
  // Personaje: las normales solo suman brillos (nada de sombras: así no parece de plástico)
  vec3 light, through;
  spriteLight(N, false, w, lm, lm2, light, through);
  if (uHighlightOnly > 0.5) {
    vec3 flatL, flatT;
    spriteLight(vec3(0.0, 0.0, 1.0), true, w, lm, lm2, flatL, flatT);
    light = max(flatL, mix(flatL, light, 0.8));
  }
  // Subsurface scattering (plantas): por las partes finas (ramas, hojas) la luz pasa y sale por el otro lado, cálida.
  // Lo fino se mide con la opacidad de alrededor: donde hay poco sprite cerca, la planta es delgada.
  if (uSSS > 0.0) {
    float around = 0.0;
    for (int k = 0; k < 8; k++) {
      float an = float(k) * 0.785398;
      around += texture(uTexture, vTextureCoord + vec2(cos(an), sin(an)) * tx * 2.5).a;
    }
    float thin = 1.0 - around / 8.0;
    light += through * SSS_TINT * (0.25 + thin) * uSSS;
  }
  if (uEmissive > 0.0) light = max(light, vec3(uEmissive));
  fragColor = vec4(c.rgb * steps(light), c.a);
}
`;

// Haces de sol de los badlands: una capa propia entre el terreno y los sprites, que aclara hacia el color de la luz
// (mezcla normal premultiplicada: con alfa 0 la cadena de después descarta el color). Sale donde el sol entra por un hueco de una formación (ver badShaft), sobre el aire y la roca
// de fondo; no sobre el terreno de delante ni en las cuevas.
export const SHAFT_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 fragColor;
uniform sampler2D uOcc;
uniform vec4 uOccRect;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec2 uView;
uniform float uZoom;
uniform float uBad;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
float occForm(vec2 p) { return 1.0 - texture(uOcc, (p - uOccRect.xy) / uOccRect.zw).a; }
// ¿En sombra de una formación? (1 = sí). Más barato que archShadow: pasos más largos (solo para los haces)
float archDark(vec2 p, vec2 sd) {
  float blk = 0.0;                                 // (la misma regla que archShadow, con pasos algo más largos)
  for (int i = 0; i < 60; i++) blk += step(0.5, occForm(p + sd * float(i) * 4.0));
  return smoothstep(0.0, 2.0, blk);
}
// Haz de sol por un hueco: el punto está al sol pero a los dos lados (de través al sol) hay sombra de la formación.
// Así solo brilla la luz que entra por arcos y ventanas, no el borde de cualquier sombra. 0..1
float badShaft(vec2 p) {
  if (uBad < 0.5) return 0.0;
  vec2 sd = normalize(uSunDir.xy + vec2(0.0, -0.0001));
  if (sd.y > -0.03) return 0.0;
  vec2 pr = vec2(-sd.y, sd.x);
  // Al sol, con el borde suave (se mira también un poco a cada lado: el haz se apaga en escalones, no de golpe)
  float lit = 1.0 - (archDark(p, sd) + archDark(p + pr * 10.0, sd) + archDark(p - pr * 10.0, sd)
    + archDark(p + pr * 22.0, sd) + archDark(p - pr * 22.0, sd)) / 5.0;
  if (lit <= 0.0) return 0.0;
  float a = 0.0, b = 0.0;
  for (int k = 1; k <= 3; k++) {
    float d = float(k * k) * 22.0;                 // 22, 88, 198 px a cada lado
    a = max(a, archDark(p + pr * d, sd));
    b = max(b, archDark(p - pr * d, sd));
  }
  return lit * a * b;
}
// ¿Este punto de aire está en un hueco de la formación? (roca a los dos lados, de través al sol)
float aperture(vec2 p, vec2 pr) {
  if (occForm(p) > 0.5) return 0.0;
  float l = 0.0, r = 0.0;
  for (int k = 1; k <= 8; k++) {
    float d = float(k) * 22.0;                     // hasta 176 px a cada lado: huecos de arco de hasta ~350 px
    l = max(l, step(0.5, occForm(p + pr * d)));
    r = max(r, step(0.5, occForm(p - pr * d)));
  }
  return l * r;
}
// Godrays (como GPU Gems 3, cap. 13, pero con el sol en el infinito: líneas paralelas en su ángulo, no un abanico).
// Desde el punto se avanza hacia el sol sumando, con atenuación, la luz de los huecos por los que pasa el rayo. Solo
// si el rayo llega al sol sin cruzar roca (sí o no). Así el haz nace en el boquete y se apaga al alejarse de él.
float godRay(vec2 p) {
  vec2 sd = normalize(uSunDir.xy + vec2(0.0, -0.0001));
  if (sd.y > -0.03) return 0.0;
  for (int i = 0; i < 60; i++) if (occForm(p + sd * float(i) * 4.0) > 0.5) return 0.0;   // tapado: sombra
  vec2 pr = vec2(-sd.y, sd.x);
  float sum = 0.0, wsum = 0.0, dec = 1.0;
  for (int i = 0; i < 20; i++) {
    sum += dec * aperture(p + sd * float(i) * 12.0, pr);
    wsum += dec;
    dec *= 0.92;
  }
  return sum / wsum;
}
void main() {
  fragColor = vec4(0.0);
  if (uBad < 0.5) return;
  vec2 w = floor((vTextureCoord * uInputSize.xy + uOutputFrame.xy) * uZoom + uView) + 0.5;
  vec4 oc = texture(uOcc, (w - uOccRect.xy) / uOccRect.zw);
  if ((oc.r * 255.0 - 128.0) / 127.0 * ${FIELD_RANGE.toFixed(1)} <= 0.0) return;                         // terreno de delante
  if ((oc.g * 255.0 - 128.0) / 127.0 * ${FIELD_RANGE.toFixed(1)} > ${BADLANDS_FORM_BELOW.toFixed(1)}) return;   // cuevas
  // Haz: los huecos de la pared proyectados hacia delante en el ángulo del sol (la misma proyección que la sombra),
  // más fuerte junto al boquete y apagándose al alejarse de él
  vec2 sd = normalize(uSunDir.xy + vec2(0.0, -0.0001));
  if (sd.y > -0.03) return;
  vec2 pr = vec2(-sd.y, sd.x);
  float sum = 0.0, wsum = 0.0, dec = 1.0;
  for (int i = 1; i <= 12; i++) {
    sum += dec * aperture(w + sd * float(i) * 8.0, pr);
    wsum += dec; dec *= 0.9;
  }
  float s = smoothstep(0.1, 0.7, sum / wsum);
  vec3 c = uSunColor / max(max(uSunColor.r, uSunColor.g), max(uSunColor.b, 1e-3));
  // Cielo dinámico: el color sale de la luz de ese momento. De día, sol: cálido y más fuerte. De noche, luna (la luz
  // tenue del cielo nocturno): fría y más floja, pero el haz sigue ahí
  float sun = max(max(uSunColor.r, uSunColor.g), uSunColor.b);
  float day = smoothstep(0.2, 0.8, sun);
  float a = ${BADLANDS_SHAFT.toFixed(2)} * s * mix(0.45, 1.0, day);   // (premultiplicado: aclara hacia el color de la luz)
  fragColor = vec4(mix(c, vec3(1.0), 0.25) * mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.95, 0.75), day) * a, a);
}
`;
