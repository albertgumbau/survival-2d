import { FIELD_RANGE } from '../../world/gen/generator';
import { HEADER, LIB, EDGE, FLASH, LIGHT } from './common';
import { SHAFT_LIGHT, BG_LUMP_WIDTH, BG_LUMP_DEPTH, BADLANDS_FORM_BELOW, BADLANDS_DEEP, BADLANDS_EDGE, SURFACE_BG_MARGIN, SLAB_ABOVE } from '../../config';

// Terreno: cada chunk es un cuadrado con su campo en una textura pequeña (r = borde, g = bajo la superficie, b = arena,
// a = musgo bajo tierra / formación de los badlands sobre la superficie). La GPU interpola el campo, así que el borde
// queda nítido a cualquier resolución.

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

const enc = (v: string) => `clamp((128.0 + (${v}) / ${FIELD_RANGE.toFixed(1)} * 127.0) / 255.0, 0.0, 1.0)`;

/**
 * Mapa de obstáculos de un chunk (se pinta en el de toda la vista). Lo que tapa la luz es la roca de delante; las losas
 * no (son mitad fondo): ahí se guarda la distancia hasta el suelo (por lo bajo, para que los rayos no se la salten).
 * alfa = 1 - formación de los badlands (solo sobre la superficie; lo no generado queda en 1 = nada)
 */
export const OCC_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uField;
out vec4 fragColor;
void main() {
  vec4 t = texture(uField, vUV);
  float f = (t.r * 255.0 - 128.0) / 127.0 * ${FIELD_RANGE.toFixed(1)};
  float under = (t.g * 255.0 - 128.0) / 127.0 * ${FIELD_RANGE.toFixed(1)};
  float r = t.r;
  if (f <= 0.0 && under < -${(SURFACE_BG_MARGIN + SLAB_ABOVE).toFixed(1)}) r = ${enc(`max(1.0, (-under - ${SURFACE_BG_MARGIN.toFixed(1)}) * 0.5)`)};
  float form = under < ${BADLANDS_FORM_BELOW.toFixed(1)} ? smoothstep(0.45, 0.55, t.a) : 0.0;
  fragColor = vec4(r, t.g, t.b, 1.0 - form);
}
`;

export const TERRAIN_FRAGMENT = HEADER + `
in vec2 vWorld;
in vec2 vUV;
uniform sampler2D uField;
uniform sampler2D uTile;     // textura de la roca
uniform sampler2D uNormal;   // su mapa de normales (calculado de sus luces y sombras)
uniform sampler2D uSand;     // textura de la arena
uniform sampler2D uSandNormal;
uniform sampler2D uMoss;     // musgo del bioma de setas
uniform sampler2D uMud;      // barro (bordes del agua)
uniform sampler2D uSlab;     // losas de los badlands
uniform sampler2D uSlabNormal;
uniform sampler2D uGrass;    // musgo de la superficie
uniform float uMossDepth;    // grosor de la capa de musgo en los suelos (píxeles de terreno)
uniform float uMossGlow;
uniform float uGrassDepth;
uniform float uGrassAmount;
uniform vec4 uSwamp[5];      // pantano a lo largo de la vista: hierba por todo
uniform vec2 uSwampRect;
uniform float uRockDepth;    // lo que penetra la luz en la roca
uniform float uRockDeep;     // la luz que queda dentro de la roca
uniform float uRockTail;     // hasta dónde llega (× uRockDepth) la luz más tenue antes del negro
uniform float uRockDither;   // tramado entre tonos dentro de la roca
uniform float uRockStones;   // cuánto siguen las piedras de la textura el paso a negro
uniform float uRockNotch;    // muescas en las piedras al fundirse en el negro
uniform float uCaveShadow;   // luz del fondo de cueva pegado a la pared
uniform float uCaveShadowWidth;
uniform float uCaveTex;      // textura en el fondo de las cuevas
uniform float uCaveTexBright;
uniform float uBevel;        // anchura del bisel del borde
uniform float uBevelStrength;
uniform float uTexNormal;    // fuerza del relieve de la textura
uniform vec3 uRock;
uniform vec3 uCave;
uniform float uWorldPerUV;   // píxeles de juego que mide un salto de 1.0 en la textura del campo
out vec4 fragColor;
${LIB}
${EDGE}
${FLASH}
${LIGHT}
float field(vec2 uv) { return decodeField(texture(uField, uv).r); }
float swampAt(float x) {
  float t = (x - uSwampRect.x) / max(uSwampRect.y, 1.0);
  int i = clamp(int(floor(t)), 0, 18);
  float a = uSwamp[i / 4][i % 4], b = uSwamp[(i + 1) / 4][(i + 1) % 4];
  return mix(a, b, clamp(t - float(i), 0.0, 1.0));
}

// Luz de un punto del terreno con normal N: la de la escena, con las luces puntuales a sombra
vec3 shade(vec3 N, vec2 q, vec3 lm) {
  vec3 through = vec3(0.0);
  return skyLight(N, lm, false) + pointLights(N, q, lm2At(q), lm3At(q), 0.0, through);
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
bool bgEdgeCut(float under, vec2 cell, float unit) {
  if (under > ${BG_LUMP_DEPTH.toFixed(1)} + 1.0) return false;
  return under < ${BG_LUMP_DEPTH.toFixed(1)} * (1.0 - bgLumps((cell.x + 0.5) * unit));
}

void main() {
  // Centro del píxel de terreno en el que cae este punto
  float unit = terrainUnit();
  vec2 cell = floor(vWorld / unit);
  vec2 q = (cell + 0.5) * unit;
  vec2 uv = vUV + (q - vWorld) / uWorldPerUV;
  vec4 t = texture(uField, uv);
  float under = decodeField(t.g);
  Edge E = terrainEdge(cell, q, decodeField(t.r), t.b);
  float f = E.f;
  bool slab = f <= 0.0 && isSlab(under);     // losa de los badlands (solo lo sólido: el fondo es fondo)
  bool mud = E.mud && !slab, sand = E.sand && !slab;

  // Luz principal, cielo y linterna que llegan aquí, ya con sombras (del mapa de luz)
  vec3 lm = lmAt(q);
  if (f <= 0.0) lm.r *= wallShadow(q);       // suelo y losas a la sombra de la pared de fondo de los badlands
  vec3 flash = lm.b > 0.001 ? lm.b * flashBeam(q) : vec3(0.0);
  vec3 spill = lm.b > 0.001 ? lm.b * flashSpill(q) : vec3(0.0);
  float lod = clamp(log2(max(unit, 1.0)), 0.0, 6.0);

  // La losa tiene su propio relieve (sus poros quedan hundidos y en sombra, no planos)
  vec2 tuv = q / (slab ? vec2(textureSize(uSlab, 0)) : sand || mud ? vec2(textureSize(uSand, 0)) : vec2(textureSize(uTile, 0)));
  vec3 nm = slab ? textureLod(uSlabNormal, tuv, lod).rgb : sand || mud ? textureLod(uSandNormal, tuv, lod).rgb : textureLod(uNormal, tuv, lod).rgb;
  float stone = nm.b;                           // altura en la textura: 1 = centro de piedra, 0 = junta
  Edge Em = E; Em.mud = mud;
  bool chipped = chippedAt(Em, stone);

  if (f <= 0.0 && !chipped) {
    // Normal del borde: la pendiente del campo apunta hacia el aire. Cerca del borde inclina la luz (bisel).
    float e = unit / uWorldPerUV;
    vec2 g = vec2(field(uv + vec2(e, 0.0)) - field(uv - vec2(e, 0.0)), field(uv + vec2(0.0, e)) - field(uv - vec2(0.0, e)));
    vec2 edgeN = dot(g, g) > 1e-6 ? normalize(g) : vec2(0.0);
    float bevel = 1.0 - smoothstep(0.0, uBevel, -f);
    vec2 txy = nm.rg * 2.0 - 1.0;
    vec3 N = normalize(vec3(edgeN * bevel * uBevelStrength + txy * uTexNormal, sqrt(max(1.0 - dot(txy, txy), 0.0))));
    // La luz entra poco en la roca. Al alejarse del borde se van apagando primero las juntas y luego las piedras,
    // que se encogen hasta fundirse en el negro: así el corte sigue las piedras y no es una línea lisa.
    float d = 1.0 - smoothstep(0.0, uRockDepth, -f);
    // Muescas: un poco de azar por píxel, así las piedras que se apagan acaban mordidas (solo quitan luz)
    float notch = hash(ivec2(floor(q))) * uRockNotch * 0.3 * (1.0 - d);
    float lit = clamp(d * (1.0 + uRockStones) + (stone - 1.0) * uRockStones - notch, 0.0, 1.0);
    // Cola: lo más tenue sigue más hondo y se apaga poco a poco (el interior sigue siendo negro)
    float tail = 1.0 - smoothstep(uRockDepth * 0.5, uRockDepth * uRockTail, -f);
    float depth = mix(uRockDeep * tail, 1.0, lit);
    vec3 albedo = slab ? textureLod(uSlab, tuv, lod).rgb
                : mud ? textureLod(uMud, q / vec2(textureSize(uMud, 0)), lod).rgb
                : sand ? textureLod(uSand, tuv, lod).rgb : textureLod(uTile, tuv, lod).rgb;
    if (slab) depth = max(depth, 0.85);   // la losa es fina: no se apaga hacia dentro como la roca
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
    // Tramado dentro de la roca: sigue la textura (lo claro de cada piedra aguanta más que las juntas) con algo de azar
    float texL = dot(albedo, vec3(0.299, 0.587, 0.114)) / max(dot(uRock, vec3(0.299, 0.587, 0.114)), 1e-3);
    float dith = clamp((texL - 1.0) * 0.9 + (hash(ivec2(cell)) - 0.5) * 0.35, -0.5, 0.5)
               * uRockDither * smoothstep(uRockDepth * 0.2, uRockDepth * 0.7, -f);
    vec2 fd = uFlash.xy - q;
    float fndl = max(dot(N, normalize(vec3(fd, length(fd) * 0.3))), 0.0);
    // La linterna solo entra en la franja del borde de la roca (no en la luz mínima del interior)
    fragColor = vec4(albedo * stepsD(shade(N, q, lm) * depth + (flash + spill) * fndl * d, dith), 1.0);
    fragColor.rgb += albedo * uMossGlow * mossy;      // el musgo brilla un poco por sí mismo
    if (uUnlit > 0.5) fragColor = vec4(albedo, 1.0);
  }
  // Fondo: el de las cuevas y, sobre la superficie, la pared de fondo de los badlands (va en el canal del musgo; sigue
  // un poco por debajo de la superficie, así se junta con el fondo de las cuevas sin corte)
  else if ((under > 0.0 && !bgEdgeCut(under, cell, unit)) || (under < ${BADLANDS_FORM_BELOW.toFixed(1)} && t.a > 0.5)) {
    // Junto a las paredes, el fondo de la cueva se oscurece (sombra de contacto)
    float ao = mix(uCaveShadow, 1.0, smoothstep(0.0, uCaveShadowWidth, f));
    // El fondo es una pared de roca lejana: su textura, más oscura y con poco relieve. Así la linterna ilumina una
    // superficie real en vez de una mancha plana. El polvo del aire hace algo visibles los haces de sol.
    vec3 alb = mix(uCave, (sand ? textureLod(uSand, tuv, lod).rgb : textureLod(uTile, tuv, lod).rgb) * uCaveTexBright, uCaveTex);
    vec3 Nb = normalize(vec3((nm.rg * 2.0 - 1.0) * 0.6, 1.0));
    vec2 fd = uFlash.xy - q;
    float fndl = max(dot(Nb, normalize(vec3(fd, length(fd) * 0.6 + 8.0))), 0.0);
    // El fondo es una pared lejana: su sombra es suave. La luz principal se promedia en un círculo pequeño, así el
    // corte entre tonos sigue una curva y no la rejilla del mapa de luz (escalones cuadrados)
    vec3 lmB = lm;
    float sr = lm.r;
    for (int k = 0; k < 8; k++) { float an = float(k) * 0.785398; sr += lmAt(q + vec2(cos(an), sin(an)) * 5.0).r; }
    lmB.r = sr / 9.0;
    vec3 haze = uFlashFx.w * uSunColor * lmB.r * (1.0 - lm.g);
    // Sobre la pared del fondo: la mancha en el ratón y, antes de ella, el cono tenue
    vec3 flashBg = lm.b > 0.001 ? lm.b * flashSpot(q) : vec3(0.0);
    flashBg += flash * uFlashSpot.y * (1.0 - smoothstep(uFlashTarget.z * 0.85, uFlashTarget.z, length(fd))) + spill;
    // Pared de fondo de los badlands: clara junto al aire del lado de la luz, oscura hacia dentro, por bandas
    float band = uBad > 0.5 && under < ${BADLANDS_FORM_BELOW.toFixed(1)} && t.a > 0.5
      ? mix(${BADLANDS_DEEP.toFixed(2)}, ${BADLANDS_EDGE.toFixed(2)}, floor(fmAt(q).g * 4.0 + 0.5) / 4.0) : 1.0;
    // Haces de luz de los arcos: luz de sol que da en la pared, con el relieve de su textura (cuenta entera aunque la
    // pared esté en la parte oscura de las bandas)
    float sh = shaftAt(q);
    vec3 shaftL = sh > 0.0 ? uSunColor * sh * ${SHAFT_LIGHT.toFixed(2)} * max(dot(Nb, uSunDir), 0.0) / band : vec3(0.0);
    fragColor = vec4(alb * steps(shade(Nb, q, lmB) * ao + shaftL * ao + flashBg * fndl * 1.4 * ao) * band + haze * uCave, 1.0);
    if (uUnlit > 0.5) fragColor = vec4(alb * 0.6, 1.0);   // el fondo de cueva algo más oscuro, para distinguirlo de la roca
  }
  else {
    fragColor = vec4(0.0);
  }
}
`;
