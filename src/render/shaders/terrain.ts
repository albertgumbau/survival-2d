import { FIELD_RANGE } from '../../world/gen/field';
import { bake } from './fixed';
import { HEADER, LIB, EDGE, LUMP_REACH, FLASH, LIGHT, SHAFT_COLOR } from './common';
import {
  BUILDINGS, RUIN_MARK, MATTER, RUST, MORTAR, PLASTER, STAIN, WET_DARK, BACK_SHADOW, BACK_SHADOW_WIDTH, EDGE_RIM, BACK_TINT, BACK_RELIEF, BACK_BASE, ROCK_VARIATION, SAND_DUST, CONCRETE_BRIGHTNESS, CONCRETE_GRAIN, CONCRETE_BACK, BUILDING_STEP, SHAFT_LIGHT, SHAFT_WALL_AIR, RUIN_BRIGHTNESS, RUIN_RELIEF, BG_LUMP_WIDTH, BG_LUMP_DEPTH, BADLANDS_FORM_BELOW, BADLANDS_EDGE, SURFACE_BG_MARGIN, SLAB_ABOVE, GRASS_TONES,
} from '../../config';

// Terreno: cada chunk es un cuadrado con su campo en una textura pequeña (r = borde, g = bajo la superficie, b = arena,
// a = musgo bajo tierra / formación de los badlands sobre la superficie). La GPU interpola el campo, así que el borde
// queda nítido a cualquier resolución.

const T = GRASS_TONES, tones = (p: readonly (readonly number[])[]) => p.map((c) => `vec3(${c.map((v) => (v / 255).toFixed(5)).join(', ')})`).join(', ');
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
uniform sampler2D uBuild;   // material de los edificios: r = metal (escaleras: como las losas, no tapan la luz)
out vec4 fragColor;
void main() {
  vec4 t = texture(uField, vUV);
  vec4 bm = texture(uBuild, vUV);
  bool metal = ${BUILDINGS ? 'bm.r > 0.5' : 'false'};
  float f = (t.r * 255.0 - 128.0) / 127.0 * ${FIELD_RANGE.toFixed(1)};
  float under = (t.g * 255.0 - 128.0) / 127.0 * ${FIELD_RANGE.toFixed(1)};
  float r = t.r;
  if (f <= 0.0 && under < -${(SURFACE_BG_MARGIN + SLAB_ABOVE).toFixed(1)}) r = ${enc(`max(1.0, (-under - ${SURFACE_BG_MARGIN.toFixed(1)}) * 0.5)`)};
  if (metal) r = bm.b;       // junto al metal, la distancia sin él: la luz no lo ve (ni se frena a su lado)
  float form = under < ${BADLANDS_FORM_BELOW.toFixed(1)} ? smoothstep(0.45, 0.55, t.a) : 0.0;
  // Edificio (su concreto y su aire de dentro): alfa = 0.75 (nunca hay edificios en los badlands)
  // Alfa: formación de 0 (dentro) a 0.5 (fuera), hueco de la formación 0.55, aire 1
  bool hole = bm.a > 0.5 && (bm.b < 0.01 || (bm.g < 0.5 && bm.r < 0.3 && bm.b < 0.8));    // (b = 0.63: hueco en la pizarra; 1: pizarra)
  fragColor = vec4(r, t.g, t.b, bm.g > 0.5 ? 0.75 : form > 0.0 ? 0.5 * (1.0 - form) : hole ? 0.55 : under > 32.0 ? 1.0 - 0.08 * smoothstep(0.42, 0.6, t.a) : 1.0);
}
`;

/** El shader del terreno. ruins = con lo de las ruinas (piedra, cemento, óxido, gravilla): va aparte porque solo con llevarlo dentro, aunque no
 *  saliera ninguna, cada píxel costaba el doble. Cada trozo usa el suyo (Chunk.buildMesh).
 *  Ojo: `a ? f() : g()` calcula las dos cosas siempre; lo que cueste va en un if */
const terrain = (ruins: boolean) => HEADER + bake(`
in vec2 vWorld;
in vec2 vUV;
uniform sampler2D uField;
uniform sampler2D uTile;     // textura de la roca
uniform sampler2D uNormal;   // su mapa de normales (calculado de sus luces y sombras)
uniform sampler2D uSand;     // textura de la arena
uniform sampler2D uSandNormal;
// Materiales secundarios, en tiras de 32×32 (solo caben 16 texturas): color = losa, barro,
// hierba, pizarra, piedra; relieve = losa, pizarra, piedra. Los edificios (apagados) usan la losa
uniform sampler2D uMatA;
uniform sampler2D uMatN;
uniform sampler2D uBuild;    // material de los edificios: r = metal, g = concreto, b = distancia sin el metal, a = rejilla (ver gen/buildings.ts)
uniform float uMossDepth;    // grosor de la capa de musgo en los suelos (píxeles de terreno)
uniform float uMossGlow;
uniform float uGrassDepth;
uniform float uGrassAmount;
uniform vec4 uSwamp[5];      // pantano a lo largo de la vista: hierba por todo
uniform vec4 uGrassTone[5];  // su color: 0 = verde, 1 = seca, 2 = la de los badlands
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
const float SLAB = 0.0, MUD = 1.0, GRASS = 2.0, SLATE = 3.0, COBBLE = 4.0, GRAVEL = 5.0, SLATE_N = 1.0, COBBLE_N = 2.0, GRAVEL_N = 3.0;   // (SLATE_N: su sitio en la tira de relieves)
vec2 matUV(sampler2D A, float i, vec2 q) { vec2 f = mod(q, 32.0); return vec2((i * 32.0 + f.x) / float(textureSize(A, 0).x), f.y / 32.0); }
vec3 matA(float i, vec2 q, float lod) { return textureLod(uMatA, matUV(uMatA, i, q), lod).rgb; }
vec3 matN(float i, vec2 q, float lod) { return textureLod(uMatN, matUV(uMatN, i, q), lod).rgb; }
// La hierba y el musgo: el mismo dibujo de dos tonos, con otros dos (oscuro y claro)
vec3 grassA(vec2 q, float lod, vec3 dark, vec3 light) { return mix(dark, light, clamp((matA(GRASS, q, lod).g - ${(T.green[0][1] / 255).toFixed(5)}) / ${((T.green[1][1] - T.green[0][1]) / 255).toFixed(5)}, 0.0, 1.0)); }
vec3 grassTone(vec2 q, float lod, float at) {
  return at < 1.0 ? mix(grassA(q, lod, ${tones(T.green)}), grassA(q, lod, ${tones(T.dry)}), at) : mix(grassA(q, lod, ${tones(T.dry)}), grassA(q, lod, ${tones(T.badlands)}), at - 1.0);
}
// El concreto, con sus motas suavizadas: en paredes tan finas parecían muescas
vec3 concreteAlb(vec2 q, float lod) { return mix(matA(SLAB, q, 5.0), matA(SLAB, q, lod), ${CONCRETE_GRAIN.toFixed(2)}) * ${CONCRETE_BRIGHTNESS.toFixed(2)}; }
float along(vec4 S[5], float x) {
  float t = (x - uSwampRect.x) / max(uSwampRect.y, 1.0);
  int i = clamp(int(floor(t)), 0, 18);
  float a = S[i / 4][i % 4], b = S[(i + 1) / 4][(i + 1) % 4];
  return mix(a, b, clamp(t - float(i), 0.0, 1.0));
}

// Luz de un punto del terreno con normal N: la de la escena, con las luces puntuales a sombra
// La luz indirecta (cielo con rebotes y dispersión de la linterna) también entra de lado: viene de donde hay más. Con eso
// el relieve de las piedras se marca igual que con el sol, en vez de quedar una mancha plana. De media no cambia el brillo.
// Donde llega igual por todos lados no hay dirección: ahí entra desde arriba, del cielo (up = cuánto, 0..1; de 1 a 2, siempre desde
// arriba: en la boca de una cueva el rebote del fondo borraba el relieve de una ruina en una franja, y parecía cortada)
vec4 indirectRelief(vec3 N, vec2 q, vec4 lm, float up) {
  const float R = 7.0;
  vec4 r = lmAt(q + vec2(R, 0.0)), l = lmAt(q - vec2(R, 0.0)), d = lmAt(q + vec2(0.0, R)), u = lmAt(q - vec2(0.0, R));
  vec2 gs = vec2(r.g - l.g, d.g - u.g) / max(lm.g, 0.05), gf = vec2(r.a - l.a, d.a - u.a) / max(lm.a, 0.05);
  float ls = length(gs), lf = length(gf);
  vec2 ds = ls > 1e-3 ? gs / ls * smoothstep(0.02, 0.2, ls) : vec2(0.0);
  ds *= clamp(2.0 - up, 0.0, 1.0);
  ds += vec2(0.0, -min(up, 1.0)) * (1.0 - length(ds));
  lm.g *= clamp(1.0 + dot(N.xy, ds) / N.z * 1.9, 0.15, 2.2);
  if (lf > 1e-3) lm.a *= clamp(1.0 + dot(N.xy, gf / lf) / N.z * 1.9 * smoothstep(0.02, 0.2, lf), 0.15, 2.2);
  return lm;
}
vec3 shade(vec3 N, vec2 q, vec4 lm, float up) {
  lm = indirectRelief(N, q, lm, up);
  vec3 through = vec3(0.0);
  return skyLight(N, lm, false) + pointLights(N, q, lm2At(q), lm3At(q), 0.0, through);
}

// Sitio para la hierba junto a q (0..1): nada donde el borde de la roca está bajo el agua de un charco, y cada vez menos al
// acercarse a la orilla
float dryLand(vec2 q, float f) {
  float dry = 1.0;
  for (int k = 0; k < int(uMudCount); k++) {
    vec4 P = uMudPools[k];
    if (q.y + f > P.z - 12.0 && q.y + f < P.w + 6.0) dry = min(dry, smoothstep(0.0, 14.0, max(P.x - q.x, q.x - P.y)));
  }
  return dry;
}
// Un solo modelo para todo el terreno (roca, arena, concreto, metal y fondo): la luz se corta en pocos tonos, con negro de
// verdad, y al apagarse se van primero las juntas y al final lo claro de cada piedra. rel = brillo de la textura en el
// punto respecto a su media; dark = cuánto manda la textura en el corte (0 = a plena luz, 1 = apagándose)
vec3 terrainTone(vec3 light, float rel, float dark, vec2 cell) {
  const vec3 W = vec3(0.299, 0.587, 0.114);
  float t = dot(light, W) / max(dot(uAmbient + uSunColor, W), 1e-4);
  dark = max(dark, 1.0 - smoothstep(0.1, 0.45, t));       // en la penumbra pasa igual que hacia dentro de la roca
  float dith = clamp((rel - 1.0) * 0.9 + (hash(ivec2(cell)) - 0.5) * 0.35, -0.5, 0.5) * uRockDither * dark;
  return stepsD(light, dith);
}
const vec3 LUM = vec3(0.299, 0.587, 0.114);

// Color de la tierra o de la arena. Cerca de donde se juntan se acercan: la tierra se empolva y la arena se ensucia, cada
// una con el dibujo de su textura; justo en el borde son casi el mismo color y no hay corte
vec3 groundAlb(bool sand, vec2 tuv, float lod, float sandy) {
  vec3 c = sand ? textureLod(uSand, tuv, lod).rgb : textureLod(uTile, tuv, lod).rgb;
  float k = ${SAND_DUST.toFixed(2)} * (sand ? 1.0 - smoothstep(0.45, 0.95, sandy) : smoothstep(0.05, 0.6, sandy));
  k = floor(k * 5.0 + 0.5) / 5.0;
  if (k <= 0.0) return c;
  vec3 meanS = textureLod(uSand, vec2(0.5), 5.0).rgb, meanR = textureLod(uTile, vec2(0.5), 5.0).rgb;
  vec3 own = sand ? meanS : meanR, other = sand ? meanR : meanS;
  return mix(c, other * dot(c, LUM) / max(dot(own, LUM), 1e-3), k);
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
bool bgEdgeCut(float under, vec2 cell, float unit, vec2 uv) {
  if (under > ${BG_LUMP_DEPTH.toFixed(1)} + 1.0) return false;
  float x = (cell.x + 0.5) * unit, y = (cell.y + 0.5) * unit, wall = 0.0;
  // En una pared, los bultos se miran en el punto del borde más cercano: por columnas dejaban píxeles sueltos en el aire
  vec2 e = vec2(4.0 / uWorldPerUV, 0.0);
  vec2 g = vec2(decodeField(texture(uField, uv + e.xy).g) - decodeField(texture(uField, uv - e.xy).g), decodeField(texture(uField, uv + e.yx).g) - decodeField(texture(uField, uv - e.yx).g));
  if (dot(g, g) > 1e-4) { vec2 n = normalize(g); x -= n.x * under; y -= n.y * under; wall = smoothstep(0.45, 0.85, abs(n.x)); }
  return under < ${BG_LUMP_DEPTH.toFixed(1)} * (1.0 - (wall < 1.0 ? bgLumps(x) * (1.0 - wall) : 0.0) - (wall > 0.0 ? bgLumps(y + 500.0) * wall : 0.0));   // (de pie, los bultos van de arriba abajo)
}
// Óxido de las zonas arruinadas: chapas de pocos tonos, con el canto más claro. on = cuánto hay (0.5 = canto)
const vec3 RUSTS[5] = vec3[5](${tones(RUST)});
vec3 rustAlb(vec2 q, float on, float lod) {
  vec2 w = mat2(0.8, 0.6, -0.6, 0.8) * q + (vec2(vnoise(q * 0.05), vnoise(q * 0.05 + 31.0)) - 0.5) * 30.0;     // (girado y torcido: sin cortes rectos)
  float v = 1.9 + 1.0 * (1.0 - smoothstep(0.5, 0.72, on)) + (vnoise(w * 0.021 + 5.0) * 0.65 + vnoise(w * 0.057) * 0.35 - 0.5) * 1.7 + (matA(MUD, q, lod).g / max(matA(MUD, q, 5.0).g, 1e-3) - 1.0) * 1.6;
  return RUSTS[int(clamp(floor(v + 0.5), 0.0, 4.0))];
}
// Cemento de las zonas arruinadas: churretes de arriba abajo en pocos tonos, con la textura del barro. Bien dentro de cada trozo queda encima el
// revoque, más claro. in_ = px desde el canto; stain = óxido que le chorrea (0..1)
const vec3 MORTARS[5] = vec3[5](${tones(MORTAR)});
const vec3 PLASTERS[5] = vec3[5](${tones(PLASTER)});
const vec3 STAINS[4] = vec3[4](${tones(STAIN)});
vec3 mortarAlb(vec2 q, float in_, float stain, float lod) {
  float grain = matA(MUD, q, lod).g / max(matA(MUD, q, 5.0).g, 1e-3) - 1.0, streak = vnoise(vec2(q.x * 0.11, q.y * 0.014)) - 0.5;
  float v = 2.0 + (vnoise(q * 0.03 + 11.0) - 0.5) * 1.5 + streak * 1.3 + grain * 0.9;
  bool coat = in_ + (vnoise(q * 0.035 + 71.0) - 0.5) * 34.0 + (vnoise(q * 0.13 + 3.0) - 0.5) * 9.0 > 12.0;
  int k = int(clamp(floor(v + 0.5), 0.0, 4.0));
  vec3 c = coat ? PLASTERS[k] : MORTARS[k];
  float s = stain;
  if (stain > 0.05) s += (vnoise(vec2(q.x * 0.28, q.y * 0.022 + 9.0)) - 0.5) * 0.5 * smoothstep(0.05, 0.3, stain);
  s += grain * 0.12;
  c = s > 0.84 ? STAINS[0] : s > 0.56 ? STAINS[1] : s > 0.32 ? STAINS[2] : s > 0.15 ? mix(c, STAINS[3], 0.6) : c;
  // Grano: el de la roca y el de la gravilla, muy rebajados, y a zonas (liso del todo parecía plástico)
  float rough = textureLod(uTile, q / vec2(textureSize(uTile, 0)), lod).g / max(textureLod(uTile, vec2(0.5), 5.0).g, 1e-3) - 1.0, pits = matA(GRAVEL, q + 13.0, lod).g / max(matA(GRAVEL, q, 5.0).g, 1e-3) - 1.0;
  return c * (1.0 + clamp(rough * 0.3 + pits * 0.08 + grain * 0.5, -0.24, 0.17) * (0.55 + 0.75 * vnoise(q * 0.04 + 37.0)));
}
// Su grosor: el canto (hacia fuera), y cuánto cae la sombra de lo que hay encima sobre la piedra que asoma debajo
float mortarAt(vec2 uv) { return (0.5 - texture(uBuild, uv).g * ${(255 / MATTER).toFixed(4)}) * 96.0 - 24.0; }
// La gravilla, con las juntas casi del tono de sus piedras (si no, cada una salía con un contorno negro)
vec3 gravelAlb(vec2 q, float lod) {
  vec3 a = matA(GRAVEL, q, lod), m = matA(GRAVEL, q, 5.0);
  return mix(a, m, 0.75 * (1.0 - smoothstep(0.75, 1.0, dot(a, vec3(0.3, 0.59, 0.11)) / max(dot(m, vec3(0.3, 0.59, 0.11)), 1e-3))));
}
${SHAFT_COLOR}
const float RUIN0 = ${RUIN_MARK[0].toFixed(1)}, RUIN1 = ${RUIN_MARK[1].toFixed(1)};
void main() {
  // Centro del píxel de terreno en el que cae este punto
  float unit = terrainUnit();
  vec2 cell = floor(vWorld / unit);
  vec2 q = (cell + 0.5) * unit;
  vec2 uv = vUV + (q - vWorld) / uWorldPerUV;
  vec4 t = texture(uField, uv);
  float under = decodeField(t.g);
  // Edificios: el concreto y el metal tienen el borde recto (sin el irregular de la roca)
  // Escaleras: cada celda de la rejilla de los escalones es entera metal o aire (se mira su centro): escalones nítidos
  vec4 bm = texture(uBuild, uv);
  vec2 uvc = uv + ((floor(q / ${BUILDING_STEP.toFixed(1)}) + 0.5) * ${BUILDING_STEP.toFixed(1)} - q) / uWorldPerUV;
  vec4 bc = ${BUILDINGS ? 'texture(uBuild, uvc)' : 'vec4(0.0)'};      // (sin edificios no hay ni metal ni concreto)
  bool metalCell = bc.r > 0.5, grate = metalCell && bc.a > 0.5;
  bool house = ${BUILDINGS ? 'bm.g > 0.5' : 'false'};                       // edificio: su concreto y su aire de dentro
  // Lo que se sabe ya cómo sale, sin hacer la cuenta de la luz: el cielo (nada) y el interior de la roca, donde ya no llega
  // ninguna (negro). Es casi media pantalla
  // Ruina: el borde de su pared sigue sus piedras (las que asoman, enteras; las juntas, comidas)
  bool ruin = ${ruins ? '!metalCell && !house && bm.r > 0.12' : 'false'};
  if (ruin && t.a > 0.3 && t.a < 0.7) t.a += (matN(COBBLE_N, q, 0.0).b - 0.6) * 0.22;
  float f0 = decodeField(t.r);
  if (!metalCell && f0 > ${(LUMP_REACH + 2).toFixed(1)} && under <= 0.0 && t.a <= 0.5) { fragColor = vec4(0.0); return; }
  if (!metalCell && !house && f0 < -${(FIELD_RANGE - 0.4).toFixed(1)} && uRockDepth * uRockTail < ${(FIELD_RANGE + 4).toFixed(1)} && !isSlab(under) && uUnlit < 0.5) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  bool metal = false, concrete = !metalCell && house;
  Edge E;
  if (metalCell) {
    metal = decodeField(texture(uField, uvc).r) < 0.0;
    float fr = decodeField(t.r);
    E = Edge(metal ? min(fr, -1.0) : max(fr, 1.0), false, false, 0.0, 0.0);
  }
  else if (concrete) E = Edge(decodeField(t.r), false, false, 0.0, 0.0);
  else E = terrainEdge(cell, q, decodeField(t.r), t.b);
  // Pizarra de las montañas: en el alfa del material, con b alto. Se junta con la tierra en lenguas y siguiendo sus piedras
  float slateA = !metalCell && !house && bm.b > 0.5 ? bm.a : 0.0;
  float f = E.f;
  bool slab = f <= 0.0 && !metal && !concrete && isSlab(under);     // losa de los badlands (solo lo sólido: el fondo es fondo)
  bool plate = slab && !(bm.r > 0.12 && bm.r < 0.5);               // (las de las zonas arruinadas son de la misma piedra que el terreno, un punto más oscura)
  bool sand = E.sand && !slab;

  // Luz principal, cielo y linterna que llegan aquí, ya con sombras (del mapa de luz)
  vec4 lm = lmAt(q);
  if (f <= 0.0) lm.r *= wallShadow(q);       // suelo y losas a la sombra de la pared de fondo de los badlands
  float lod = clamp(log2(max(unit, 1.0)), 0.0, 6.0);

  // La losa tiene su propio relieve (sus poros quedan hundidos y en sombra, no planos)
  vec2 tuv = q / (sand ? vec2(textureSize(uSand, 0)) : vec2(textureSize(uTile, 0)));
  vec3 nm;
  if (metal || concrete || plate) nm = matN(SLAB, q, lod);
  else if (sand) nm = textureLod(uSandNormal, tuv, lod).rgb;
  else nm = textureLod(uNormal, tuv, lod).rgb;
  bool slate = slateA > 0.02 && !metal && !concrete && !sand      // (y las losas de sus formaciones)
    && slateA + (vnoise(q * 0.05 + 29.0) - 0.5) * 0.5 + (hash(ivec2(cell) + ivec2(41, 7)) - 0.5) * 0.15 + (0.5 - nm.b) * 0.25 > 0.5;
  if (slate) nm = matN(SLATE_N, q, lod);
  // Zonas arruinadas: gravilla que se deshace piedra a piedra en la tierra, y chapas de óxido
  bool zone = ruin && f <= 0.0, gravel = false, rust = false, coat = false;
  float rustOn = 0.0, coatIn = -99.0, under_ = 1.0;
  vec2 lip = vec2(0.0);
  if (ruin) {
    if (zone && !slab) gravel = bm.g * ${(510 / MATTER).toFixed(3)} - 1.0 + (matN(GRAVEL_N, q, 0.0).b - 0.6) * 0.5 > 0.5;
    if (bm.b < 0.5 && bm.a < 0.02) rustOn = bm.b * ${(255 / MATTER).toFixed(3)} + (nm.b - 0.6) * 0.12;
    rust = zone && !gravel && rustOn > 0.5;
    // Cemento: px hacia dentro de su canto (< 0 = la piedra que asoma), y hacia dónde cae el canto
    if (!slab && !gravel) coatIn = mortarAt(uv) + (vnoise(q * 0.31 + 17.0) - 0.5) * 3.0;
    coat = coatIn > 0.0;
    if (abs(coatIn) < 4.0) { vec2 e = vec2(3.0 / uWorldPerUV, 0.0); lip = vec2(mortarAt(uv - e.xy) - mortarAt(uv + e.xy), mortarAt(uv - e.yx) - mortarAt(uv + e.yx)); lip = dot(lip, lip) > 0.01 ? normalize(lip) : vec2(0.0); }
    if (!coat && coatIn > -4.0) under_ = 1.0 - 0.38 * smoothstep(-0.1, 0.5, lip.y + 0.3);       // (debajo del canto, su sombra)
    if (coat) {
      rust = false; rustOn = 0.0;
      if (bm.a < 0.02) rustOn = texture(uBuild, uv + vec2((vnoise(q * vec2(0.07, 0.045) + 51.0) - 0.5) * 12.0 / uWorldPerUV, 0.0)).b * ${(255 / MATTER).toFixed(3)};     // (los chorretones se tuercen un poco al bajar)
      if (f <= 0.0) { nm = vec3(mix(vec2(0.5), nm.rg, 0.22) + (coatIn < 2.5 ? lip * 0.3 : vec2(0.0)), 0.8); sand = false; }
    }
    if (gravel) { nm = matN(GRAVEL_N, q, lod); nm.rg = mix(vec2(0.5), nm.rg, 0.6); nm.b = mix(0.75, nm.b, 0.5); sand = false; }
    if (rust) { nm.rg = mix(vec2(0.5), nm.rg, 0.45); sand = false; }
  }
  // (el cemento y el óxido, una sola vez para lo de delante y lo de detrás: la gráfica copia la función entera en cada llamada)
  vec3 cement = vec3(0.0), rustA = vec3(0.0);
  if (ruin && (f <= 0.0 || under > 0.0 || t.a > 0.5)) {
    if (coat) cement = mortarAlb(q, coatIn, rustOn, lod);
    else if (rustOn > 0.5) rustA = rustAlb(q, rustOn, lod);
  }
  float stone = nm.b;                           // altura en la textura: 1 = centro de piedra, 0 = junta
  if (f <= 0.0) {
    // Normal del borde: la pendiente del campo apunta hacia el aire. Cerca del borde inclina la luz (bisel).
    float e = unit / uWorldPerUV;
    vec2 g = vec2(field(uv + vec2(e, 0.0)) - field(uv - vec2(e, 0.0)), field(uv + vec2(0.0, e)) - field(uv - vec2(0.0, e)));
    vec2 edgeN = dot(g, g) > 1e-6 ? normalize(g) : vec2(0.0);
    float bevel = 1.0 - smoothstep(0.0, uBevel, -f);
    vec2 txy = nm.rg * 2.0 - 1.0;
    vec3 N = normalize(vec3(edgeN * bevel * uBevelStrength * (concrete ? 0.5 : 1.0) + txy * uTexNormal * (concrete ? ${CONCRETE_GRAIN.toFixed(2)} : 1.0), sqrt(max(1.0 - dot(txy, txy), 0.0))));
    // La luz entra poco en la roca. Al alejarse del borde se van apagando primero las juntas y luego las piedras,
    // que se encogen hasta fundirse en el negro: así el corte sigue las piedras y no es una línea lisa.
    float d = 1.0 - smoothstep(0.0, uRockDepth, -f);
    // Muescas: un poco de azar por píxel, así las piedras que se apagan acaban mordidas (solo quitan luz)
    float notch = hash(ivec2(floor(q))) * uRockNotch * 0.3 * (1.0 - d);
    // El concreto se apaga con las piedras de la roca (la suya no tiene juntas): enterrado, sigue el mismo fundido
    float fadeStone = stone;
    if (concrete) fadeStone = textureLod(uNormal, q / vec2(textureSize(uTile, 0)), lod).b;
    float lit = clamp(d * (1.0 + uRockStones) + (fadeStone - 1.0) * uRockStones - notch, 0.0, 1.0);
    // Cola: lo más tenue sigue más hondo y se apaga poco a poco (el interior sigue siendo negro)
    float tail = 1.0 - smoothstep(uRockDepth * 0.5, uRockDepth * uRockTail, -f);
    float depth = mix(uRockDeep * tail, 1.0, lit);
    vec3 albedo;
    float mean;                                   // (el brillo medio de su textura)
    if (gravel) { albedo = gravelAlb(q, lod); mean = dot(matA(GRAVEL, q, 5.0), LUM); }
    else if (coat) { albedo = cement; mean = dot(MORTARS[2], LUM); }
    else if (rust) { albedo = rustA; mean = dot(RUSTS[2], LUM); }
    else if (metal) { albedo = matA(SLAB, q, lod); mean = dot(matA(SLAB, q, 5.0), LUM) * (grate ? 0.62 : 1.0); }
    else if (concrete) { albedo = concreteAlb(q, lod); mean = dot(matA(SLAB, q, 5.0), LUM) * ${CONCRETE_BRIGHTNESS.toFixed(2)}; }
    else {
      mean = dot(uRock, LUM);
      if (slate) { albedo = matA(SLATE, q, lod); mean = dot(matA(SLATE, q, 5.0), LUM); }
      else if (plate) albedo = matA(SLAB, q, lod);
      else albedo = groundAlb(sand, tuv, lod, E.sandy);
    }
    // Manchas grandes, como vetas de tierra distinta: que una pared entera no sea una masa igual
    albedo *= under_;
    if (!metal && !concrete && !plate && !rust && !coat) {
      float big = vnoise(vec2(q.x * 0.013 + 7.0, q.y * 0.03 + q.x * 0.006)) * 0.6 + vnoise(q * 0.045 + 19.0) * 0.4 - 0.5;
      albedo *= 1.0 + (floor(clamp(big + 0.5, 0.0, 0.999) * 3.0 + stone * 0.6 - 0.3) - 1.0) * ${ROCK_VARIATION.toFixed(2)};   // en tonos planos: el corte sigue las piedras
    }
    if (slab && !plate) albedo *= edgeN.y < -0.55 && f > -3.5 ? 1.3 : 0.8;     // (la cima, gastada de pisarla: es lo que la hace leerse como repisa)
    if (slab || metal) depth = max(depth, 0.85);   // la losa y la escalera son finas: no se apagan hacia dentro como la roca
    if (metal && grate) albedo *= 0.62;             // la rejilla del suelo, más oscura: queda detrás de la escalera
    // Bioma de musgo: una capa de musgo por todo el borde, con el fondo irregular (más gruesa en los suelos)
    float mossy = 0.0;
    if (!sand && under > ${BADLANDS_FORM_BELOW.toFixed(1)} && t.a > 0.3) {
      float bio = t.a + (hash(ivec2(cell) + ivec2(7, 91)) - 0.5) * 0.3;
      float up = 0.75 + 0.25 * smoothstep(-0.2, 0.6, -edgeN.y);
      float ragged = 0.5 + vnoise(cell * 0.6 + 5.0) * 0.9 + (hash(ivec2(cell) + ivec2(3, 17)) - 0.5) * 0.4;
      if (bio > 0.5 && -f < uMossDepth * unit * up * ragged) { albedo = grassA(q, lod, ${tones(T.moss)}); mossy = 1.0; }
    }
    // Hierba de la superficie: a manchas. Solo en el borde de la superficie de verdad (ahí la profundidad bajo ella es más o
    // menos la distancia al borde; en una cueva es mucha más: se va perdiendo al entrar) y nunca bajo el agua
    float grassy = !sand && !gravel && !rust && !metal && mossy < 0.5 && lm.g > 0.3 ? (1.0 - smoothstep(6.0, 22.0, under + f)) * dryLand(q, f) : 0.0;
    if (grassy > 0.0) {
      float patchy = vnoise(q * 0.012 + 41.0) * 0.7 + vnoise(q * 0.05 + 3.0) * 0.3 + (hash(ivec2(cell) + ivec2(11, 5)) - 0.5) * 0.12;
      float up = smoothstep(0.15, 0.6, -edgeN.y);
      float ragged = 0.5 + vnoise(cell * 0.6 + 9.0) * 0.9 + (hash(ivec2(cell) + ivec2(5, 29)) - 0.5) * 0.4;
      // En el pantano la hierba lo cubre todo y es algo más gruesa
      float sw = smoothstep(0.35, 0.65, along(uSwamp, q.x));
      if (patchy > 1.0 - mix(uGrassAmount, 1.2, sw) && -f < uGrassDepth * (1.0 + 0.2 * sw) * unit * up * ragged * grassy)
        albedo = grassTone(q, lod, clamp(floor((along(uGrassTone, q.x) + (vnoise(q * 0.09 + 13.0) - 0.5) * 0.5) * 3.0 + 0.5) / 3.0, 0.0, 2.0));   // en pocos pasos y a manchas: el cambio no es una raya
    }
    // Tramado dentro de la roca: sigue la textura (lo claro de cada piedra aguanta más que las juntas) con algo de azar
    // (el concreto y el metal, respecto a la media de su propia textura)
    float texL = dot(albedo, LUM) / max(mean, 1e-3);
    // Tierra mojada: la misma, cada vez más oscura al acercarse al agua (sin textura aparte: no hay borde)
    if (!metal && !concrete && !slab) albedo *= mix(vec3(1.0), vec3(${WET_DARK.map((v) => v.toFixed(2)).join(', ')}), clamp(floor(E.wet * 3.0 + stone) / 3.0, 0.0, 1.0));
    if (uUnlit > 0.5) { fragColor = vec4(albedo, 1.0); return; }      // (sin luz, lo demás no hace falta)
    float dark = smoothstep(uRockDepth * 0.2, uRockDepth * 0.7, -f);
    // Filo de luz: los primeros píxeles del borde reciben más (se ve dónde empieza lo sólido)
    float rim = 1.0 + ${EDGE_RIM.toFixed(2)} * (1.0 - smoothstep(1.0, 3.5, -f / unit)) * smoothstep(-4.0, 6.0, under);
    vec3 flash = flashHit(q, lm);
    vec3 spill = lm.b > 0.001 ? lm.b * flashSpill(q) * flashSoft(lm.g) : vec3(0.0);
    vec2 fd = uFlash.xy - q;
    float fndl = max(dot(N, normalize(vec3(fd, length(fd) * 0.3))), 0.0);
    // La linterna solo entra en la franja del borde de la roca (no en la luz mínima del interior)
    fragColor = vec4(albedo * terrainTone(shade(N, q, lm, smoothstep(8.0, 40.0, under)) * depth * rim + mossLight(q) * (1.0 - mossy) + (flash + spill) * fndl * d, texL, dark, cell), 1.0);
    fragColor.rgb = expose(fragColor.rgb + albedo * uMossGlow * mossy * (0.75 + 0.5 * vnoise(q * 0.07 + 23.0)));      // el musgo brilla por sí mismo, a manchas
  }
  // Fondo: el de las cuevas y, sobre la superficie, la pared de fondo de los badlands (va en el canal del musgo; sigue
  // un poco por debajo de la superficie, así se junta con el fondo de las cuevas sin corte)
  else if ((under > 0.0 && (house || !bgEdgeCut(under, cell, unit, uv))) || (under < ${BADLANDS_FORM_BELOW.toFixed(1)} && t.a > 0.5)) {
    // Junto a las paredes, el fondo de la cueva se oscurece (sombra de contacto)
    // (dentro de un edificio no: sus esquinas rectas harían un corte en L en la sombra; ahí el aire lleva el concreto)
    float ao = house ? 1.0 : mix(uCaveShadow, 1.0, smoothstep(0.0, uCaveShadowWidth, f));
    // La sombra que echa el terreno sobre el fondo (en los edificios no)
    if (!house) ao *= mix(${BACK_SHADOW.toFixed(2)}, 1.0, smoothstep(0.0, ${BACK_SHADOW_WIDTH.toFixed(1)}, f));
    // El fondo es una pared de roca lejana: su textura, más oscura y con poco relieve. Así la linterna ilumina una
    // superficie real en vez de una mancha plana. El polvo del aire hace algo visibles los haces de sol.
    // (siempre roca: la arena del fondo se confundía con la de delante). Dentro de un edificio, una pared lisa de concreto
    vec2 buv = q / vec2(textureSize(uTile, 0));
    // (la pizarra, en lenguas, como la de delante; las piedras de la ruina bajan sueltas, cada vez menos: las más altas llegan más abajo)
    bool slateB = false;
    if (slateA > 0.02) slateB = slateA + (vnoise(q * 0.05 + 29.0) - 0.5) * 0.5 + (0.5 - textureLod(uNormal, buv, lod).b) * 0.25 > 0.5;
    float foot = clamp((bm.r * 255.0 - RUIN0) / (RUIN1 - RUIN0), 0.0, 1.0);
    bool ruinB = false;
    if (ruin && (under >= ${BADLANDS_FORM_BELOW.toFixed(1)} || t.a > 0.5)) ruinB = (foot > 0.99 || foot + (vnoise(q * 0.045 + 7.0) - 0.5) * 0.5 + (matN(COBBLE_N, q, lod).b - 0.6) * 0.7 > 0.5);
    bool coatB = ruinB && coat, rustB = ruinB && !coat && rustOn > 0.5;
    vec3 rockB, nmB;
    float meanB;
    if (coatB) { rockB = cement * vec3(1.1, 0.96, 0.84) * ${RUIN_BRIGHTNESS.toFixed(2)} * 0.95; meanB = dot(MORTARS[2], LUM) * ${RUIN_BRIGHTNESS.toFixed(2)} * 0.95; nmB = vec3(0.5 + (coatIn < 2.5 ? lip * 0.4 : vec2(0.0)) + (textureLod(uNormal, buv, lod).rg - 0.5) * 0.2, 0.8); }
    else if (ruinB) {
      if (rustB) { rockB = rustA * ${RUIN_BRIGHTNESS.toFixed(2)} * 0.8; meanB = dot(RUSTS[2], LUM) * ${RUIN_BRIGHTNESS.toFixed(2)} * 0.8; }
      else { rockB = matA(COBBLE, q, lod) * ${RUIN_BRIGHTNESS.toFixed(2)}; meanB = dot(matA(COBBLE, q, 5.0), LUM) * ${RUIN_BRIGHTNESS.toFixed(2)}; }
      nmB = matN(COBBLE_N, q, lod);
    }
    else if (slateB) { rockB = matA(SLATE, q, lod); meanB = dot(matA(SLATE, q, 5.0), LUM); nmB = matN(SLATE_N, q, lod); }
    else { rockB = textureLod(uTile, buv, lod).rgb; meanB = dot(uRock, LUM); nmB = textureLod(uNormal, buv, lod).rgb; }
    vec3 alb = mix(uCave, rockB * uCaveTexBright, uCaveTex) * vec3(${BACK_TINT.map((v) => v.toFixed(2)).join(', ')});
    if (ruinB) alb *= under_;
    if (house) alb = concreteAlb(q, lod) * ${CONCRETE_BACK.toFixed(2)};
    if (house) nmB = vec3(0.5, 0.5, 1.0);
    if (uUnlit > 0.5) { fragColor = vec4(alb * 0.6, 1.0); return; }   // el fondo de cueva algo más oscuro, para distinguirlo de la roca
    vec3 Nb = normalize(vec3((nmB.rg * 2.0 - 1.0) * (rustB ? 0.25 : ruinB ? ${RUIN_RELIEF.toFixed(2)} : ${BACK_RELIEF.toFixed(2)}), 1.0));
    // El fondo es una pared lejana: su sombra es suave. La luz principal se promedia en un círculo pequeño, así el
    // corte entre tonos sigue una curva y no la rejilla del mapa de luz (escalones cuadrados)
    vec4 lmB = lm;
    float sr = lm.r;
    for (int k = 0; k < 8; k++) { float an = float(k) * 0.785398; sr += lmAt(q + vec2(cos(an), sin(an)) * 5.0).r; }
    lmB.r = sr / 9.0;
    vec3 haze = uFlashFx.w * uSunColor * floor(lmB.r * max(1.0 - lm.g, 0.0) * 4.0 + 0.5) / 4.0;
    // Pared de fondo de los badlands: clara junto al aire del lado de la luz, oscura hacia dentro, por bandas
    // Todo el fondo parte de la misma base oscura (BACK_BASE), en la formación y bajo tierra: así no hay línea entre las
    // dos. Solo lo aclara el sol que le da, por los arcos o por la boca de una cueva (shaftL y el aire iluminado)
    float base = house ? 1.0 : ${BACK_BASE.toFixed(2)};
    float band = uBad > 0.5 && under < ${BADLANDS_FORM_BELOW.toFixed(1)} && t.a > 0.5
      ? mix(${BACK_BASE.toFixed(2)}, ${BADLANDS_EDGE.toFixed(2)}, floor(fmAt(q).g * 4.0 + 0.5) / 4.0) : base;
    band = mix(band, base, floor(smoothstep(1.0, 18.0, under) * 3.0 + 0.5) / 3.0);
    // Haces de luz de los arcos: luz de sol que da en la pared, con el relieve de su textura (cuenta entera aunque la
    // pared esté en la parte oscura de las bandas)
    float sh = shaftWallAt(q);
    vec3 shaftL = sh > 0.0 ? uSunColor * sh * ${SHAFT_LIGHT.toFixed(2)} * max(dot(Nb, uSunDir), 0.0) / band : vec3(0.0);
    float relB = dot(rockB, LUM) / max(meanB, 1e-3);
    vec3 moss = mossLight(q);
    vec3 lightB = shade(Nb, q, lmB, 1.0 + (ruin ? foot : 0.0)) * ao + shaftL * ao + flashWall(q, lm) * flashFacing(Nb, q) * ao + moss * 1.6 / band;
    // (la pared lisa de un edificio, sin azar en el corte entre tonos: saldría punteado)
    fragColor = vec4(alb * (house ? steps(lightB) : terrainTone(lightB, relB, 0.0, cell)) * band + haze * uCave, 1.0);
    // El halo de las setas y del musgo: no es la pared, es el aire de delante
    fragColor.rgb = expose(fragColor.rgb + glowHaze(q, moss));
    // Bocas de cueva: el aire iluminado por el haz, desde el borde mismo (los de los arcos van en shaft.ts, sobre el cielo)
    vec4 air = shaftColor(max(shaftCaveAt(q) - shaftAt(q), 0.0)) * ${SHAFT_WALL_AIR.toFixed(2)};
    fragColor.rgb = fragColor.rgb * (1.0 - air.a) + air.rgb;
  }
  else {
    fragColor = vec4(0.0);
  }
}
`);
/** El de casi todo el mundo, sin nada de las ruinas; y el de los trozos que las tienen */
export const TERRAIN_FRAGMENT = terrain(false), TERRAIN_RUIN_FRAGMENT = terrain(true);
