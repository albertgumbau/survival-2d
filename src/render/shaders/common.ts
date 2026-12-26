import { FIELD_RANGE } from '../../world/gen/field';
import {
  MOSS_LIGHT, MOSS_LIGHT_REACH, MOSS_LIGHT_COLOR, MOSS_HAZE, GLOW_HAZE,
  BADLANDS_SHAFT, SHAFT_CAVE_FADE, SHAFT_CAVE_DEPTH, SHAFT_SAMPLES, SHAFT_STEP,
  LIGHT_KNEE, LIGHT_BURN, SAND_STONES, SAND_WANDER, LIGHT_DARK_STEPS, MAX_LIGHTS, SHADOW_STEPS, SHADOW_PENUMBRA, FLASH_OPEN_CONE, FLASH_SPOT_MIN, PRINT_DEPTH, PRINT_WIDTH, SURFACE_BG_MARGIN, SLAB_ABOVE,
} from '../../config';

// Biblioteca GLSL común. Todos los shaders del juego (terreno, mapas de luz, sprites, haces, agua) leen el mundo y la luz
// con estas mismas funciones: así no hay dos versiones de la misma cuenta que puedan contradecirse.
//
// Mapas que se pintan cada fotograma (ver render/lightMaps.ts):
//   uOcc  (obstáculos)  r = distancia al borde de lo que tapa la luz, g = profundidad bajo la superficie, b = arena,
//                       a = pared de fondo de los badlands y sus huecos (occForm, occHole); bajo tierra, de 1 a 0.92, musgo
//   uLm   (luz)         r = llega la luz principal (sol o luna), g = llega el cielo (con sus rebotes), b = llega la
//                       linterna, a = luz indirecta de la linterna
//   uLm2, uLm3          sombra de las luces puntuales 0-3 y 4-7
//   uFm   (formación)   r = hueco de la pared de fondo, g = luz dentro de la roca de fondo, b = sombra de la pared
//   uSh   (haces)       r = haz de luz en el aire (arcos de los badlands y bocas de cueva), 0..1; g = el que da en la
//                       pared del fondo (en las cuevas empieza en la misma boca)

export const SHADOWED_LIGHTS = 8;

/** Cabecera: versión, precisión y constantes. Las texturas se leen siempre en su tamaño (las que tienen versiones reducidas
 *  piden la suya con textureLod): así la gráfica puede saltarse de verdad las ramas y los bucles que las leen */
export const HEADER = `#version 300 es
precision highp float;
#define MAX_LIGHTS ${MAX_LIGHTS}
#define SHADOW_STEPS ${SHADOW_STEPS}
const float RANGE = ${FIELD_RANGE.toFixed(1)};
#define texture(s, p) textureLod(s, p, 0.0)
`;

/** Los mapas compartidos y cómo se leen */
export const MAPS = `
uniform sampler2D uOcc;
uniform float uShut;        // 1 = hay casas cerradas cerca y la linterna encendida: su sombra va por uOccFlash
uniform vec4 uOccRect;      // la zona que cubre: x, y, ancho, alto (píxeles de juego)
uniform sampler2D uLm;
uniform sampler2D uLm2;
uniform sampler2D uLm3;
uniform vec4 uLmRect;
uniform sampler2D uFm;
uniform vec4 uFmRect;
uniform float uBad;         // hay badlands en la zona (1) o no (0)
float decodeField(float v) { return (v * 255.0 - 128.0) / 127.0 * RANGE; }
vec4 occAt(vec2 p) { return texture(uOcc, (p - uOccRect.xy) / uOccRect.zw); }
/** Distancia al borde de lo que tapa la luz (negativo = dentro). Las losas no tapan: son aire aquí */
float occ(vec2 p) { return decodeField(occAt(p).r); }
/** Píxeles bajo la superficie (negativo = por encima) */
float occUnder(vec2 p) { return decodeField(occAt(p).g); }
/** La luz que da el musgo en p: pegada a los bordes de su zona, se apaga al alejarse (la arena no tiene musgo) */
vec3 mossLight(vec2 p) {
  vec4 o = occAt(p);
  if (o.a > 0.998 || o.a < 0.9 || decodeField(o.g) < 32.0) return vec3(0.0);
  float d = decodeField(o.r);
  return vec3(${MOSS_LIGHT_COLOR.map((v) => v.toFixed(2)).join(', ')}) * (${MOSS_LIGHT.toFixed(2)} * clamp((1.0 - o.a) * 12.5, 0.0, 1.0) * (1.0 - o.b) * exp(-abs(d) / (d < 0.0 ? 4.0 : ${MOSS_LIGHT_REACH.toFixed(1)})));
}
/** Formación de los badlands en p (0..1): la pared de roca del fondo */
float occForm(vec2 p) { return clamp(1.0 - 2.0 * occAt(p).a, 0.0, 1.0); }
/** Hueco cerrado de esa pared: arco o ventana (0 o 1). El texel exacto: interpolado, cualquier borde pasaría por ese valor */
float occHole(vec2 p) {
  vec2 s = vec2(textureSize(uOcc, 0));
  float a = texelFetch(uOcc, ivec2(clamp((p - uOccRect.xy) / uOccRect.zw * s, vec2(0.0), s - 1.0)), 0).a;
  return a > 0.52 && a < 0.58 ? 1.0 : 0.0;
}
/** El cielo (g) va de 0 a 2: bajo techo, junto a una entrada, los rebotes suman más que el cielo solo */
vec4 lmAt(vec2 p) { return texture(uLm, (p - uLmRect.xy) / uLmRect.zw) * vec4(1.0, 2.0, 1.0, 1.0); }
vec4 lm2At(vec2 p) { return texture(uLm2, (p - uLmRect.xy) / uLmRect.zw); }
vec4 lm3At(vec2 p) { return texture(uLm3, (p - uLmRect.xy) / uLmRect.zw); }
uniform sampler2D uSh;      // mapa de haces (r)
uniform vec4 uShRect;
/** Haces de luz de los arcos en p (0..1) */
float shaftAt(vec2 p) { return texture(uSh, (p - uShRect.xy) / uShRect.zw).r; }
/** El haz sobre la pared del fondo */
float shaftWallAt(vec2 p) { return texture(uSh, (p - uShRect.xy) / uShRect.zw).g; }
float shaftCaveAt(vec2 p) { return texture(uSh, (p - uShRect.xy) / uShRect.zw).b; }
vec3 fmAt(vec2 p) { return uBad > 0.5 ? texture(uFm, (p - uFmRect.xy) / uFmRect.zw).rgb : vec3(0.0, 1.0, 1.0); }
/** Sombra de la pared de fondo de los badlands (1 = al sol) */
float wallShadow(vec2 p) { return fmAt(p).b; }
/** ¿Es losa? (híbrido: se pisa, pero para la luz y el dibujo es fondo). under = píxeles bajo la superficie */
bool isSlab(float under) { return under < -${(SURFACE_BG_MARGIN + SLAB_ABOVE).toFixed(1)}; }
`;

/** Ruido por píxel, el mismo en todos los shaders (y en util/random.ts, gpuHash / gpuNoise) */
export const NOISE = `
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
`;

/** Uniforms de la luz (ver lighting.ts) */
export const LIGHT_UNIFORMS = `
uniform vec3 uSunDir;        // hacia la luz principal: el sol de día, la luna de noche
uniform vec3 uSunColor;
uniform float uDay;          // 1 = de día (sol), 0 = de noche (luna)
uniform vec3 uAmbient;
uniform vec3 uCaveLight;     // luz de las cuevas profundas
uniform float uSteps;        // tonos de luz (0 = suave)
uniform float uLightCount;
uniform vec4 uLights[MAX_LIGHTS];       // x, y, radio, fuerza
uniform vec4 uLightColors[MAX_LIGHTS];  // r, g, b, 1 = hace halo
uniform vec4 uFlash;         // linterna: x, y, ángulo, encendida
uniform vec4 uFlashTarget;   // a dónde apunta (el ratón): x, y, distancia, alargamiento de la mancha
uniform vec4 uFlashSpot;     // brillo de la mancha, brillo del cono sobre la pared del fondo, luz dispersa, su ángulo
uniform vec4 uFlashCone;     // alcance, media apertura, difuminado, separación de colores (radianes)
uniform vec3 uFlashColor;
uniform vec3 uFlashEdge;
uniform vec4 uFlashFx;       // fuerza, anillos, vetas, polvo en el aire
uniform float uShadowSoft;   // roca que atraviesa la luz antes de la sombra total
uniform float uUnlit;        // 1 = sin iluminación
/** Dirección de la luz principal en el plano (hacia ella) */
vec2 sunDir2() { return normalize(uSunDir.xy + vec2(0.0, -0.0001)); }
/** Lo tenue de la linterna (luz dispersa y rebotes): al aire libre y de día no se nota. Si se sumase, cambiaría de tono piedras sueltas
 *  por todo el suelo. sky = cielo que llega (lm.g). En las cuevas y de noche, entera */
float flashSoft(float sky) { return 1.0 - uDay * smoothstep(0.45, 0.85, sky); }
`;

/**
 * La luz reducida a uSteps tonos como mucho (pixel art), el más oscuro negro. Se cuenta el brillo respecto a la luz
 * máxima (pleno sol) y se conserva el color. dith (-0.5..0.5) desplaza el redondeo: con un patrón por píxel hace tramado.
 */
export const STEPS = `
vec3 stepsD(vec3 light, float dith) {
  if (uSteps <= 0.0) return light;
  const vec3 W = vec3(0.299, 0.587, 0.114);
  float full = max(dot(uAmbient + uSunColor, W), 1e-4);
  float lum = dot(light, W);
  float t = clamp(lum / full, 0.0, 2.0);                // puede pasar del pleno sol (la linterna de cerca deslumbra)
  // En lo oscuro (hasta el primer tono) hay LIGHT_DARK_STEPS veces más tonos: el ojo los distingue mejor, y sin ellos la
  // luz tenue que se propaga por cuevas y edificios se quedaría en negro
  float n = max(uSteps - 1.0, 1.0), K = ${LIGHT_DARK_STEPS.toFixed(1)}, x = t * n;
  float idx = floor((x < 1.0 ? x * K : x + K - 1.0) + 0.5 + dith);
  float q = (idx <= K ? idx / K : idx - K + 1.0) / n;
  return light * (max(q, 0.0) * full / max(lum, 1e-4));
}
vec3 steps(vec3 light) { return stepsD(light, 0.0); }
/** Color final de algo iluminado: lo que se acerca al máximo se comprime entero, con su tono, y cuanto más
 *  se pasa más se aclara, hacia crema (LIGHT_BURN). Cortando cada canal por su
 *  cuenta, el rojo se para, el verde sigue y el naranja se quema a amarillo (la misma cuenta en fx/palette.ts) */
vec3 expose(vec3 c) {
  const float K = ${LIGHT_KNEE.toFixed(2)};
  float m = max(c.r, max(c.g, c.b));
  if (m <= K) return c;
  float top = K + (1.0 - K) * (1.0 - exp((K - m) / (1.0 - K)));
  return mix(c * top / m, top * vec3(${LIGHT_BURN.map((v) => v.toFixed(2)).join(', ')}), 1.0 - top / m);
}
`;

/**
 * El borde del terreno píxel a píxel: el campo con el granulado de la tierra, las huellas en la arena y el material.
 * Necesita uNormal (el relieve de la roca) declarado antes. Lo usan el terreno (para dibujarlo) y los sprites (que se esconden detrás exactamente del mismo borde).
 */
export const EDGE = `
uniform float uPixel;        // tamaño del píxel de terreno, en píxeles de pantalla
uniform float uPPU;          // píxeles de pantalla por píxel de juego
uniform float uRough;        // irregularidad del borde, en píxeles de terreno
uniform float uRoughFreq;
uniform float uDirtRough;    // borde granulado de la tierra (no la arena)
uniform float uDirtClump;
uniform float uSandGrit;     // ruido del borde arena-roca
uniform float uSandClump;
uniform float uChipDepth;    // hasta cuántos píxeles dentro del borde se borran las juntas de las piedras
uniform float uChipCut;      // lo hondas que tienen que ser las juntas para borrarse (0..1)
uniform vec4 uPrints[16];    // huellas en la arena: x, y (suelo), fuerza
uniform float uPrintCount;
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
/** Píxel de terreno en el que cae w, y su centro */
float terrainUnit() { return uPixel / uPPU; }
struct Edge { float f; bool mud; bool sand; float sandy; float wet; };   // mud = junto al agua (borde liso); sandy = cuánta arena hay (0..1); wet = lo mojado que está (0..1)
/** f = campo en el centro del píxel de terreno q (celda cell); sandA = arena del campo (0..1) */
Edge terrainEdge(vec2 cell, vec2 q, float f, float sandA) {
  float unit = terrainUnit();
  if (uRough > 0.0 && uRoughFreq > 0.0) {
    vec2 p = cell * uRoughFreq;
    f += (vnoise(p) * 0.65 + vnoise(p * 2.3 + 17.0) * 0.35 - 0.5) * 2.0 * uRough * unit;
  }
  // Tierra: borde granulado (granos de 1 píxel y grumos pequeños que entran y salen). La arena y el barro no.
  float mudA = uMudCount > 0.0 ? mudAmount(q) : 0.0;
  if (uDirtRough > 0.0 && f > -3.0 * unit && f < 3.0 * unit) {
    float g0 = mix(hash(ivec2(cell)), vnoise(cell * 0.5 + 11.0), uDirtClump) - 0.5;
    if (sandA + g0 * uSandGrit <= 0.5 && mudA + g0 * uSandGrit <= 0.5) f += (mix(hash(ivec2(cell) + ivec2(23, 61)), vnoise(cell * 0.45 + 3.0), uDirtClump) - 0.5) * 2.0 * uDirtRough * unit;
  }
  // Huellas en la arena (solo visual): bajo el pie apoyado la arena se hunde, con forma suave
  if (uPrintCount > 0.0 && sandA > 0.35 && f > -10.0 && f < 6.0) {
    float wf = 1.0 - smoothstep(2.0, 9.0, -f);   // se apaga suave hacia dentro (sin cortes)
    for (int k = 0; k < 16; k++) {
      if (float(k) >= uPrintCount) break;
      vec4 P = uPrints[k];
      float dx = abs(q.x - P.x), dy = q.y - P.y;
      if (dx > ${PRINT_WIDTH.toFixed(1)} || abs(dy) > 10.0) continue;
      float wy = 1.0 - smoothstep(4.0, 10.0, abs(dy));
      float u = dx / ${PRINT_WIDTH.toFixed(1)};
      f += (u < 1.0 ? ${PRINT_DEPTH.toFixed(2)} * (0.5 + 0.5 * cos(3.14159 * u)) : 0.0) * P.z * wf * wy;
    }
  }
  // Material: el borde arena-roca y el del barro salen granulados (ruido por píxel, granos sueltos y grumos)
  float grit = mix(hash(ivec2(cell)), vnoise(cell * 0.35 + 31.0), uSandClump) - 0.5;
  Edge e;
  e.f = f;
  // La arena no acaba en una línea: entra en lenguas, rellena primero las juntas y deja asomar las piedras más altas
  float lod = clamp(log2(max(unit, 1.0)), 0.0, 6.0);
  float high = sandA > 0.02 && sandA < 0.98 ? textureLod(uNormal, q / vec2(textureSize(uNormal, 0)), lod).b : 0.5;
  e.mud = mudA + grit * uSandGrit > 0.5;
  e.wet = smoothstep(0.0, 0.85, mudA);
  e.sandy = sandA + (vnoise(q * 0.05 + 13.0) * 0.65 + vnoise(q * 0.15 + 47.0) * 0.35 - 0.5) * ${SAND_WANDER.toFixed(2)};
  e.sand = e.sandy + (0.5 - high) * ${SAND_STONES.toFixed(2)} + grit * uSandGrit * 0.4 > 0.5;
  return e;
}
/** Contorno de piedras: en los primeros píxeles del borde las juntas (stone bajo) se borran y se ve lo de detrás */
bool chippedAt(Edge e, float stone) {
  return !e.mud && e.f <= 0.0 && uChipDepth > 0.0 && stone < uChipCut * (1.0 - (-e.f) / uChipDepth);
}
`;

/** Sombras por el mapa de obstáculos (sphere tracing). Necesita MAPS y LIGHT_UNIFORMS */
export const SHADOW = `
// ¿Hay roca de verdad a esa distancia? El campo suavizado deja "valles" donde casi hay roca pero no la hay: sin esto,
// harían sombras en el aire, donde no hay nada
/** ¿Es de un edificio? (alfa del mapa de obstáculos = 0.75; ver OCC_FRAGMENT) */
bool occBuilding(vec2 p) { float a = occAt(p).a; return a > 0.6 && a < 0.9; }
bool realRockNear(vec2 q, float f) {
  float r = f + 1.5;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.785398;
    if (occ(q + vec2(cos(a), sin(a)) * r) < 0.0) return true;
  }
  return false;
}
// Dentro de la roca, el rayo sale desde el punto más cercano de su superficie (el fundido de la roca ya oscurece por dentro)
vec2 leaveRock(vec2 p, inout float f0) {
  if (f0 < 0.0) {
    vec2 g = vec2(occ(p + vec2(1.0, 0.0)) - occ(p - vec2(1.0, 0.0)), occ(p + vec2(0.0, 1.0)) - occ(p - vec2(0.0, 1.0)));
    if (dot(g, g) > 1e-6) p += normalize(g) * (-f0 + 1.0);
    f0 = 0.0;
  }
  return p;
}
// Cuánta luz llega desde lp hasta p (0..1). El rayo avanza a saltos del tamaño de la distancia al borde más cercano
// (en ese círculo no hay nada que cambie), así que basta con pocos pasos. Cuenta la roca que cruza.
float shadowTo(vec2 p, vec2 lp, float f0) {
  p = leaveRock(p, f0);
  vec2 d = lp - p;
  float L = length(d);
  if (L < 1.0) return 1.0;
  vec2 dir = d / L;
  float t = 0.0, rock = 0.0, pen = 1.0;
  for (int i = 0; i < SHADOW_STEPS; i++) {
    if (t >= L) break;
    float f = occ(p + dir * t);
    float s = max(abs(f), 1.0);
    if (f < 0.0) { rock += min(s, L - t); if (rock >= uShadowSoft) return 0.0; }     // ya no pasa nada: no hace falta seguir
    // Penumbra: si el rayo pasa cerca de un obstáculo (lejos del punto), la sombra empieza a difuminarse
    // (en los edificios no: sus paredes rectas la harían recta, un corte en L junto al suelo y las paredes)
    else if (t > 6.0 && f < RANGE * 0.9 && ${SHADOW_PENUMBRA.toFixed(1)} * f / t < pen && realRockNear(p + dir * t, f) && !occBuilding(p + dir * t)) pen = ${SHADOW_PENUMBRA.toFixed(1)} * f / t;
    t += s;
  }
  if (t < L) return 0.0;   // se acabaron los saltos sin llegar (rozando una pared): mejor sombra que luz colándose
  return clamp(1.0 - rock / uShadowSoft, 0.0, 1.0) * smoothstep(0.0, 1.0, clamp(pen, 0.0, 1.0));
}
// Igual, para el sol y el cielo: la luz solo cuenta si el rayo llega a salir por encima de la superficie. Si se queda
// dentro (aunque sea en el aire de una caverna enorme), no llega.
// Largo de cada rayo de sol, según dónde está de través del haz (0.65..1.15): bajo tierra la luz no acaba en un arco
// con la forma de la superficie, sino en vetas en la dirección de la luz, como los rayos de un godray
float rayLen(vec2 p, vec2 dir) {
  float u = dot(p, vec2(-dir.y, dir.x));
  return 0.65 + 0.35 * vnoise(vec2(u / 22.0, 3.7)) + 0.15 * vnoise(vec2(u / 7.0, 9.1));
}
float skyRay(vec2 p, vec2 dir, float L, float f0, float len) {
  p = leaveRock(p, f0);
  float t = 0.0, rock = 0.0, pen = 1.0;
  bool out_ = false;
  for (int i = 0; i < SHADOW_STEPS; i++) {
    if (t >= L) break;
    if (t >= L * len) return 0.0;                         // tan lejos la luz ya se ha apagado
    vec2 s_ = p + dir * t;
    if (occUnder(s_) < 0.0) { out_ = true; break; }       // ya está fuera, en el cielo
    float f = occ(s_);
    float s = max(abs(f), 1.0);
    if (f < 0.0) { rock += s; if (rock >= uShadowSoft) return 0.0; }
    else if (t > 6.0 && f < RANGE * 0.9 && ${SHADOW_PENUMBRA.toFixed(1)} * f / t < pen && realRockNear(p + dir * t, f)) pen = ${SHADOW_PENUMBRA.toFixed(1)} * f / t;
    t += s;
  }
  if (!out_) return 0.0;
  // Cuanto más largo el camino hasta el cielo, menos luz (se apaga poco a poco hacia el fondo, sin corte)
  float reach = 1.0 - smoothstep(L * 0.35 * len, L * len, t);
  return clamp(1.0 - rock / uShadowSoft, 0.0, 1.0) * smoothstep(0.0, 1.0, clamp(pen, 0.0, 1.0)) * reach;
}
`;

/** La linterna: haz, luz dispersa y mancha en la pared del fondo. Necesita LIGHT_UNIFORMS y NOISE */
export const FLASH = `
float flashAngle(vec2 d) { return abs(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265); }
// Haz: cono con borde suave, el centro blanco y el borde verdoso-azulado, los colores un poco separados en el borde
// (como al pasar por una lente), anillos y vetas de la lente
vec3 flashCone(vec2 q, float half_, float blur) {
  vec2 d = q - uFlash.xy;
  float L = length(d);
  if (uFlash.w < 0.5 || L >= uFlashCone.x) return vec3(0.0);
  float da = flashAngle(d);
  float soft = uFlashCone.z * blur * half_ / uFlashCone.y, fr = uFlashCone.w * half_ / uFlashCone.y;
  vec3 edge = vec3(half_ - fr, half_, half_ + fr);           // rojo más estrecho, azul más ancho
  vec3 cone = 1.0 - smoothstep(edge - soft, edge, vec3(da));
  float a = da / half_;                                       // 0 en el centro, 1 en el borde
  vec3 col = mix(uFlashColor, uFlashEdge, smoothstep(0.15, 0.95, a));
  float rings = 1.0 + uFlashFx.y * sin(a * 19.0 + 1.3) * smoothstep(0.1, 0.4, a);
  float streak = 1.0 - uFlashFx.z * vnoise(vec2(a * 9.0 * sign(mod(atan(d.y, d.x) - uFlash.z + 3.14159265, 6.2831853) - 3.14159265) + 40.0, 0.5));
  float fall = pow(1.0 - L / uFlashCone.x, 1.4) * smoothstep(4.0, 26.0, L);   // se apaga a lo lejos, y no deslumbra al propio jugador
  return col * cone * rings * streak * fall * uFlashFx.x;
}
vec3 flashBeam(vec2 q) { return flashCone(q, uFlashCone.y, 1.0); }
// Luz dispersa alrededor del haz: tenue, amplia y suave, y se apaga antes que el haz
vec3 flashSpill(vec2 q) {
  vec2 d = q - uFlash.xy;
  float L = length(d);
  float R = uFlashCone.x;
  if (uFlash.w < 0.5 || L >= R || uFlashSpot.z <= 0.0) return vec3(0.0);
  float k = mix(0.5, 1.0, 1.0 - smoothstep(0.0, uFlashCone.y + uFlashSpot.w, flashAngle(d)));   // detrás también llega algo
  return mix(uFlashColor, uFlashEdge, 0.5) * k * pow(1.0 - L / R, 1.5) * uFlashSpot.z * uFlashFx.x;
}
// Medio largo y medio ancho de la mancha. Es un óvalo que toca por dentro los dos bordes del cono, para que uno acabe en la otra;
// de cerca no baja de un mínimo, y entonces es el cono el que se abre hasta tocarla (flashWall)
vec2 flashSpotSize() {
  float D = uFlashTarget.z, k = 1.0 + uFlashTarget.w * D / uFlashCone.x, t = tan(uFlashCone.y);
  float r = max(D * t / sqrt(1.0 + t * t * k * k), ${FLASH_SPOT_MIN.toFixed(1)});
  return vec2(r * k, r);
}
// Mancha que el haz dibuja en la pared del fondo, centrada en el ratón. Su tamaño sale del ángulo del cono y la
// distancia; se alarga en la dirección del haz cuanto más lejos (llega a la pared más de lado).
vec3 flashSpot(vec2 q) {
  float D = uFlashTarget.z;
  if (uFlash.w < 0.5 || D <= 0.0) return vec3(0.0);
  vec2 dir = vec2(cos(uFlash.z), sin(uFlash.z));
  vec2 d = q - uFlashTarget.xy;
  float u = dot(d, dir), v = dot(d, vec2(-dir.y, dir.x));
  vec2 S = flashSpotSize();
  float fr = uFlashCone.w / max(uFlashCone.y, 1e-3);
  vec3 e = vec3(length(vec2(u, v) / S)) / vec3(1.0 - fr, 1.0, 1.0 + fr);
  float soft = clamp(uFlashCone.z / uFlashCone.y, 0.05, 0.9);
  vec3 spot = 1.0 - smoothstep(1.0 - soft, 1.0, e);
  float e0 = e.g;
  vec3 col = mix(uFlashColor, uFlashEdge, smoothstep(0.15, 0.95, e0));
  float rings = 1.0 + uFlashFx.y * sin(e0 * 19.0 + 1.3) * smoothstep(0.1, 0.4, e0);
  float hot = 1.0 + 0.6 * (1.0 - smoothstep(0.0, 0.5, e0));
  float fall = pow(1.0 - clamp(D / uFlashCone.x, 0.0, 1.0) * 0.75, 1.5);
  return col * spot * rings * hot * fall * uFlashFx.x * uFlashSpot.x;
}
// Lo que alumbra el haz apuntando al ratón: la mancha y, antes de ella, el cono (con fuerza coneK). Más allá del ratón, nada
vec3 flashAim(vec2 q, float coneK) {
  vec3 c = flashSpot(q);
  vec2 S = flashSpotSize();
  float D = uFlashTarget.z, h2 = D * D - S.x * S.x;
  if (h2 > 1.0) {                                             // (con la lámpara dentro de la mancha no hay cono)
    // El cono, con los bordes tangentes a la mancha, y hasta donde la toca
    // (el borde, más nítido que el de la mancha: es tan tenue que, difuminado igual, se pierde y el cono se ve más estrecho que ella)
    vec2 d = q - uFlash.xy, dir = vec2(cos(uFlash.z), sin(uFlash.z)), p = vec2(dot(d, dir), dot(d, vec2(-dir.y, dir.x)));
    float end = h2 / D, inside = 1.0 - smoothstep(0.8, 1.0, length((p - vec2(D, 0.0)) / S));     // (dentro de la mancha sigue sumando hasta el ratón)
    float cut = max(1.0 - smoothstep(end * 0.85, end, p.x), inside * (1.0 - smoothstep(D * 0.85, D, length(d))));
    c += flashCone(q, atan(S.y, sqrt(h2)), 0.25) * coneK * cut;
  }
  return c;
}
/** Cuánto es al aire libre un punto (0 = cueva), por el cielo que le llega */
float flashOpen(float sky) { return smoothstep(0.45, 0.85, sky); }
// Al sol, sin el borde azulado de la lente: junto a lo anaranjado se ve como una mancha azul
vec3 flashSun(vec3 c, float sky) {
  return mix(dot(c, vec3(0.299, 0.587, 0.114)) * uFlashColor * mix(vec3(1.0), uSunColor / max(uSunColor.r, 1e-3), 0.5), c, flashSoft(sky));
}
// La linterna, SIEMPRE por una de estas dos (flashBeam a secas no sigue al ratón):
// en una pared que está detrás del aire (fondo de cueva, formación, fachada o interior de una casa). Falta multiplicar por su normal (flashFacing)
vec3 flashWall(vec2 q, vec4 lm) {
  if (lm.b <= 0.001) return vec3(0.0);
  return lm.b * (flashSun(flashAim(q, uFlashSpot.y), lm.g) + flashSpill(q) * flashSoft(lm.g));
}
// y en la roca, el suelo y los sprites. Al aire libre también acaba en el ratón; en las cuevas el haz sigue hasta donde alcance
vec3 flashHit(vec2 q, vec4 lm) {
  if (lm.b <= 0.001) return vec3(0.0);
  float open = flashOpen(lm.g);
  vec3 c = open < 1.0 ? flashBeam(q) * (1.0 - open) : vec3(0.0);
  if (open > 0.0) c += flashSun(flashAim(q, ${FLASH_OPEN_CONE.toFixed(2)}), lm.g) * open;
  return lm.b * c;
}
float flashFacing(vec3 N, vec2 q) {
  vec2 d = uFlash.xy - q;
  return max(dot(N, normalize(vec3(d, length(d) * 0.6 + 8.0))), 0.0) * 1.4;
}
`;

/** La luz que recibe un punto. Necesita MAPS y LIGHT_UNIFORMS */
export const LIGHT = `
// Luz principal (sol o luna) según la normal, cielo y cueva. lm = mapa de luz en el punto.
// isFlat = de cara a la cámara sin normal (lo plano). La luz de cueva también viene de arriba (rebote del cielo): con
// normal, los suelos quedan más claros que los techos.
vec3 skyLight(vec3 N, vec4 lm, bool isFlat) {
  float caveDir = isFlat ? 1.0 : 0.6 + 0.8 * max(dot(N, normalize(vec3(0.0, -1.0, 0.6))), 0.0);
  float sun = isFlat ? max(uSunDir.z, 0.0) : max(dot(N, uSunDir), 0.0);
  return uAmbient * lm.g + uCaveLight * max(1.0 - lm.g, 0.0) * caveDir + uSunColor * sun * lm.r
       + uFlashColor * lm.a * flashSoft(lm.g) * (isFlat ? 1.0 : 0.6 + 0.4 * N.z);
}
// Luces puntuales: atenuación suave hasta el radio, entran de lado según la normal y con la sombra de los mapas de
// luz 2 y 3 (las ${SHADOWED_LIGHTS} primeras). flatK > 0 = sin normal, con esta fuerza. through = la luz que llega sin
// mirar la normal (la que atraviesa las hojas)
vec3 pointLights(vec3 N, vec2 q, vec4 s0, vec4 s1, float flatK, inout vec3 through) {
  vec3 light = vec3(0.0);
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (float(i) >= uLightCount) break;
    vec4 L = uLights[i];
    vec2 d = L.xy - q;
    float dist = length(d);
    if (dist >= L.z) continue;
    float k = pow(1.0 - dist / L.z, 2.0) * L.w;
    k *= i < 4 ? s0[i] : i < ${SHADOWED_LIGHTS} ? s1[i - 4] : 1.0;
    if (k < 0.002) continue;
    float ndl = flatK > 0.0 ? flatK : max(dot(N, normalize(vec3(d, L.z * 0.25))), 0.0);
    light += uLightColors[i].rgb * k * ndl;
    through += uLightColors[i].rgb * k * 0.6;
  }
  return light;
}
/** Halo: el aire que se ilumina alrededor de las setas y del musgo. Degradado liso, sin tramado */
vec3 glowHaze(vec2 q, vec3 moss) {
  vec4 s0, s1;
  bool read = false;
  vec3 h = moss * ${MOSS_HAZE.toFixed(2)};
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (float(i) >= uLightCount) break;
    if (uLightColors[i].a < 0.5) continue;
    vec4 L = uLights[i];
    float dist = distance(L.xy, q);
    if (dist >= L.z) continue;
    if (!read) { read = true; s0 = lm2At(q); s1 = lm3At(q); }      // (las sombras, solo donde hay halo)
    float k = 1.0 - dist / L.z;
    h += uLightColors[i].rgb * (k * k * k * L.w * ${GLOW_HAZE.toFixed(2)} * (i < 4 ? s0[i] : i < ${SHADOWED_LIGHTS} ? s1[i - 4] : 1.0));
  }
  return h * vec3(1.0, 0.86, 0.7);         // (algo más cálido que la luz: en lo oscuro, el amarillo se ve verde)
}
`;

/**
 * Cálculo de los haces de luz (godrays), 0..1, para el mapa de haces (lo hace una vez por fotograma la pasada de
 * lightmaps.ts). Un haz es luz encerrada entre sombras, que nace en un hueco y se apaga poco a poco al alejarse de él:
 *  - Badlands: los huecos de la pared de fondo (mapa de formación, r). Cada punto toma el hueco más cercano hacia la
 *    luz, atenuado por la distancia: todo el hueco queda lleno de luz y de él sale la estela hacia delante (GPU Gems 3,
 *    cap. 13, con la luz en el infinito). Muestras finas y algo de difuminado de lado: sin escalones de copias.
 *    Solo donde llega de verdad la luz (no atraviesan el terreno de delante).
 *  - Bocas de cueva: la luz que entra bajo la superficie, según lo que lleva recorrido desde la boca: entera en
 *    la boca y se apaga al alejarse. Difuminada de lado: se esparce poco a poco más allá de sus bordes.
 * Necesita MAPS y LIGHT_UNIFORMS
 */
export const SHAFT_CALC = `
/** x = en el aire, los de los badlands; y = luz de todos sobre la pared del fondo; z = en el aire, los de las bocas de cueva */
vec4 shaftCalc(vec2 p) {
  vec2 sd = sunDir2();
  if (sd.y > -0.03) return vec4(0.0);
  vec2 pr = vec2(-sd.y, sd.x);
  float under = occUnder(p);
  float s = 0.0, through = 0.0, blocked = 0.0;
  if (uBad > 0.5) {
    float lit = smoothstep(0.0, 0.6, lmAt(p).r);
    if (lit > 0.0) {
      // Cada carril paralelo a la luz (u, de través) llega más o menos lejos, y el haz se abre al alejarse del hueco.
      // Si todos se apagasen a la vez, en cada tono se vería otra copia de la silueta del arco, como un sello repetido
      float u = dot(p, pr);
      float lane = 0.55 + 0.45 * vnoise(vec2(u / 26.0, 5.3)) + 0.3 * (vnoise(vec2(u / 8.0, 2.9)) - 0.5);
      for (int i = 0; i < ${SHAFT_SAMPLES}; i++) {
        float ti = float(i) * ${SHAFT_STEP.toFixed(1)}, w = 3.0 + ti * 0.05;
        float dec = 1.0 - smoothstep(0.05, 1.0, ti / (${(SHAFT_SAMPLES * SHAFT_STEP).toFixed(1)} * lane));
        if (dec <= s) break;                         // más lejos ya no puede dar más
        vec2 q = p + sd * ti;
        float ap = fmAt(q).r * 0.3 + (fmAt(q + pr * w).r + fmAt(q - pr * w).r) * 0.2 + (fmAt(q + pr * w * 2.0).r + fmAt(q - pr * w * 2.0).r) * 0.15;
        s = max(s, dec * ap);
      }
      through = s;
      s *= lit * (1.0 - smoothstep(0.0, ${SHAFT_CAVE_FADE.toFixed(1)}, under));
    }
  }
  float wall = s, cave = 0.0;
  if (under > 0.0) {
    // Recorrido de la luz desde la boca: hacia la luz hasta salir por encima de la superficie, interpolado entre
    // muestras (sin saltos de 8 px)
    float t = 256.0, pu = under, pt = 0.0;
    for (int i = 1; i <= 32; i++) {
      float ti = float(i) * 8.0, u = occUnder(p + sd * ti);
      if (u < 0.0) { t = pt + (ti - pt) * pu / max(pu - u, 1e-3); break; }
      pu = u; pt = ti;
    }
    // Con arcos y pilares encima, los haces y las sombras de la formación siguen hacia abajo por esta pared, en la
    // dirección de la luz: donde el rayo sale por roca, solo llega lo que pasa por los huecos
    if (uBad > 0.5 && t < 256.0) {
      for (int i = 1; i <= 6; i++) for (int j = -1; j <= 1; j++) blocked += occForm(p + sd * (t + float(i) * 8.0) + pr * float(j) * 4.0);
      blocked = smoothstep(0.1, 0.7, blocked / 18.0);
      // Pegado al pie de un pilar, la misma luz que en él: el paso es gradual, sin línea en la superficie
      float foot = (occForm(p + sd * (t + 4.0)) + occForm(p + sd * (t + 4.0) + pr * 5.0) + occForm(p + sd * (t + 4.0) - pr * 5.0)) / 3.0;
      blocked = max(blocked, foot * (1.0 - smoothstep(0.0, 72.0, t)));
    }
    // De lleno desde la misma boca, y se apaga al alejarse de ella (lo dibuja la pared del fondo: así no asoma al
    // cielo entre los bultos de su borde)
    float k = (1.0 - smoothstep(56.0, ${SHAFT_CAVE_DEPTH.toFixed(1)} * rayLen(p, sd), t));
    if (k > 0.0) {
      // La luz difuminada de lado: se esparce poco a poco más allá de sus bordes (como la luz dispersa de la
      // linterna), sin la forma exacta de la sombra
      float lb = 0.0, wb = 0.0;
      for (int j = -6; j <= 6; j++) {
        float wk = exp(-float(j * j) / 14.0);
        lb += wk * lmAt(p + pr * float(j) * 6.0).r;
        wb += wk;
      }
      float b = k * smoothstep(0.03, 0.8, lb / wb) * mix(1.0, through, blocked);
      cave = b;
      wall = max(wall, b);
    }
  }
  return vec4(s, wall, cave, 1.0);
}
`;

/** Color (premultiplicado) y opacidad del polvo del aire iluminado por un haz de fuerza s. Suma luz más que tapar */
export const SHAFT_COLOR = `
vec4 shaftColor(float s) {
  // Por tonos (pixel art, como el resto de la luz) en vez de un degradado liso
  s = floor(s * 4.0 + 0.5) / 4.0;
  // Color de la luz principal, saturado (cálido de día, frío de noche con la luna), sin mezclar con blanco
  vec3 c = uSunColor / max(max(uSunColor.r, uSunColor.g), max(uSunColor.b, 1e-3));
  c = pow(c, vec3(1.15)) * mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.82, 0.58), uDay);
  float a = ${BADLANDS_SHAFT.toFixed(2)} * s * mix(0.45, 1.0, uDay);
  return vec4(c * a, a * 0.35);
}
`;

/** Todo lo de arriba junto (para los shaders que lo usan casi todo) */
export const LIB = MAPS + NOISE + LIGHT_UNIFORMS + STEPS;
