import { HEADER, LIB, EDGE, FLASH, LIGHT, SHADOWED_LIGHTS } from './common';
import { SSS_TINT, MOSS_LIGHT_COLOR, GLOW_BOUNCE_REACH, THIN_BOXES } from '../../config';

// Luz de los sprites (personaje, props, bichos, polvo). Cada capa de sprites se pinta en su imagen y este filtro la
// ilumina píxel a píxel con la misma luz que el terreno. El sprite mira a la cámara; su relieve sale de su dibujo.
// Cada capa tiene su material (ver render/spriteLayers.ts).
export const SPRITE_LIGHT_FRAGMENT = HEADER + `
in vec2 vTextureCoord;
uniform sampler2D uTexture;
uniform sampler2D uNormal;      // relieve de la roca y la arena (azul = altura de la piedra), para las muescas del borde
uniform sampler2D uSandNormal;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec2 uView;
uniform float uZoom;
uniform vec4 uFine;             // el personaje, a la finura de la pantalla: píxeles de la imagen por píxel de juego (1 = lo normal) y dónde cae su cuadrícula
// Material de la capa
uniform float uRelief;          // relieve del dibujo (0 = plano, 1 = normal)
uniform float uEmissive;        // brillo propio mínimo (setas): el dibujo nunca se ve menos encendido que esto
uniform float uSSS;             // subsurface scattering (plantas): cuánta luz las atraviesa
uniform float uHighlightOnly;   // 1 = las normales solo añaden brillos (el personaje)
uniform float uDome;            // > 0 = relieve de cúpula (criaturas): la altura es la opacidad media en un radio
uniform float uBury;            // 1 = prop: lo tapa el terreno con un corte limpio; 2 = va pintado encima del terreno (manchas)
uniform float uContrast;        // cuánto se exagera el brillo del dibujo al sacar su relieve (dibujos muy oscuros)
uniform float uShell;           // > 0 = caparazón pulido: refleja las luces, con un tornasol
uniform float uBounce;          // cuánto rebota en él la luz de setas y musgo (bichos)
uniform vec4 uThin[${THIN_BOXES}];        // los suelos finos de la casa en la que estás (world.ts)
uniform float uDomeR;           // separación entre anillos de esa media
const vec3 SSS_TINT = vec3(${SSS_TINT.map((v) => v.toFixed(3)).join(', ')});
out vec4 fragColor;
${LIB}
${EDGE}
${FLASH}
${LIGHT}
// Altura de un punto del sprite: la opacidad (fuera = 0) por el brillo del dibujo (lo claro sobresale)
float sprH(vec2 uv) {
  vec4 t = texture(uTexture, uv);
  float l = dot(t.rgb, vec3(0.299, 0.587, 0.114)) / max(t.a, 1e-3);
  return t.a * (0.55 + 0.45 * min(l * uContrast, 1.0));
}
// La luz que llega a un píxel de sprite con la normal N (isFlat = como de cara a la cámara, sin normal).
// through = la luz que llega sin mirar la normal (la que atraviesa las plantas).
vec3 spriteLight(vec3 N, bool isFlat, vec2 w, vec4 lm, vec4 s0, vec4 s1, out vec3 through) {
  through = uSunColor * lm.r;
  vec3 light = skyLight(N, lm, isFlat) + pointLights(N, w, s0, s1, isFlat ? 0.7 : 0.0, through);
  // Linterna: haz y luz dispersa con su sombra del mapa de luz (pegado a la linterna siempre llega), según la normal
  if (uFlash.w > 0.5) {
    vec2 d = w - uFlash.xy;
    float L = length(d);
    if (L < uFlashCone.x) {
      vec3 fl = flashHit(w, lm) + max(lm.b, step(L, 20.0)) * flashSpill(w) * flashSoft(lm.g) * 1.5;
      light += fl * (isFlat ? 1.0 : max(dot(N, normalize(vec3(-d, L * 0.3))), 0.0) * 1.4);
      through += fl;
    }
  }
  return light;
}

// Caparazón: lo que refleja cada luz hacia la cámara. Un brillo pequeño y duro donde el reflejo apunta a la luz, y otro ancho y
// tenue alrededor. No depende del color del dibujo: un caparazón oscuro brilla igual
float gloss(vec3 R, vec3 L) {
  float s = max(dot(R, L), 0.0);
  return pow(s, 14.0) + 0.22 * pow(s, 3.0);
}
vec3 shellLight(vec3 N, vec2 w, vec4 lm, vec4 s0, vec4 s1) {
  vec3 R = vec3(2.0 * N.z * N.xy, 2.0 * N.z * N.z - 1.0);
  vec3 l = uSunColor * lm.r * gloss(R, uSunDir) + (uAmbient * lm.g + uCaveLight * max(1.0 - lm.g, 0.0)) * 0.5 * max(-R.y, 0.0);
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (float(i) >= uLightCount) break;
    vec4 P = uLights[i];
    vec2 d = P.xy - w;
    float dist = length(d);
    if (dist >= P.z) continue;
    float k = pow(1.0 - dist / P.z, 2.0) * P.w * (i < 4 ? s0[i] : i < ${SHADOWED_LIGHTS} ? s1[i - 4] : 1.0);
    l += uLightColors[i].rgb * k * gloss(R, normalize(vec3(d, P.z * 0.25)));
  }
  if (uFlash.w > 0.5) {
    vec2 d = w - uFlash.xy;
    float L = length(d);
    if (L < uFlashCone.x) l += (flashHit(w, lm) + max(lm.b, step(L, 20.0)) * flashSpill(w) * flashSoft(lm.g) * 1.5) * gloss(R, normalize(vec3(-d, L * 0.3)));
  }
  // Tornasol: el color del reflejo cambia según lo inclinada que esté la placa (la capa fina del caparazón)
  vec3 film = 0.6 + 0.4 * cos(6.2832 * (N.z * 1.3 + vec3(0.0, 0.33, 0.62)));
  // y algo frío: refleja la luz tal cual, sin teñirla del marrón del bicho
  return mix(l, vec3(dot(l, vec3(0.3, 0.5, 0.2))), 0.6) * mix(vec3(1.0), film, 0.5) * vec3(0.88, 1.0, 1.12);
}

// La luz amarilla de setas y musgo que rebota en un bicho: le da de lado, por donde está, y saca un brillo de su color
vec3 glowBounce(vec3 N, vec3 shellN, vec2 w, vec4 s0, vec4 s1) {
  vec3 R = vec3(2.0 * shellN.z * shellN.xy, 2.0 * shellN.z * shellN.z - 1.0), l = vec3(0.0);
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (float(i) >= uLightCount) break;
    if (uLightColors[i].a < 0.5) continue;
    vec4 P = uLights[i];
    vec2 d = P.xy - w;
    float dist = length(d);
    if (dist >= P.z) continue;
    vec3 L = normalize(vec3(d, P.z * 0.25));
    l += uLightColors[i].rgb * (1.0 - dist / P.z) * P.w * (i < 4 ? s0[i] : i < ${SHADOWED_LIGHTS} ? s1[i - 4] : 1.0) * (gloss(R, L) + 0.3 * max(dot(N, L), 0.0));
  }
  vec4 o = occAt(w);
  if (o.a < 0.998 && o.a > 0.9 && decodeField(o.g) > 32.0) {
    // El musgo cubre la roca: la luz viene del borde más cercano
    vec2 g = vec2(occ(w + vec2(4.0, 0.0)) - occ(w - vec2(4.0, 0.0)), occ(w + vec2(0.0, 4.0)) - occ(w - vec2(0.0, 4.0)));
    vec3 L = normalize(vec3(-g / max(length(g), 0.5), 0.45));
    l += vec3(${MOSS_LIGHT_COLOR.map((v) => v.toFixed(2)).join(', ')}) * (clamp((1.0 - o.a) * 12.5, 0.0, 1.0) * (1.0 - o.b) * exp(-max(decodeField(o.r), 0.0) / ${GLOW_BOUNCE_REACH.toFixed(1)}) * 2.0 * (gloss(R, L) + 0.4 * max(dot(N, L), 0.0)));
  }
  return l;
}

// Se sube a través de los suelos finos: ahí los cuerpos van por delante
bool onThin(vec2 w) {
  for (int i = 0; i < ${THIN_BOXES}; i++) if (all(greaterThan(w, uThin[i].xy)) && all(lessThan(w, uThin[i].zw))) return true;
  return false;
}
// ¿Pinta el terreno en este punto? La misma cuenta que en shaders/terrain.ts: donde borra las juntas de las piedras se ve
// lo de detrás, así que el sprite también. Las losas y el fondo no tapan
bool covered(vec2 w) {
  if (uBury > 1.5) return false;
  float unit = terrainUnit();
  vec2 cell = floor(w / unit), q = (cell + 0.5) * unit;
  vec4 oc = occAt(q);
  float rock = decodeField(oc.r);
  if (rock >= 3.0 * unit || isSlab(decodeField(oc.g))) return false;
  if (uBury > 0.5 && rock >= 0.0) return false;       // props: el grano suelto por encima del borde no les muerde píxeles
  if (uBury < 0.5 && onThin(q)) return false;
  Edge E = terrainEdge(cell, q, rock, oc.b);
  if (E.f > -0.5) return false;                      // (este mapa redondea un poco: en la duda, se ve el sprite)
  if (E.mud || uChipDepth <= 0.0 || -E.f >= uChipDepth) return true;
  float lod = clamp(log2(max(unit, 1.0)), 0.0, 6.0);
  vec2 tuv = q / (E.sand ? vec2(textureSize(uSandNormal, 0)) : vec2(textureSize(uNormal, 0)));
  return !chippedAt(E, (E.sand ? textureLod(uSandNormal, tuv, lod).b : textureLod(uNormal, tuv, lod).b) - 0.1);
}
void main() {
  // El píxel exacto de la capa (sin interpolar): si cae justo entre dos, no depende del redondeo de cada fotograma
  vec4 c = texelFetch(uTexture, ivec2(floor(vTextureCoord * uInputSize.xy + 0.25)), 0);
  if (c.a <= 0.0) { fragColor = c; return; }
  vec2 w = (vTextureCoord * uInputSize.xy + uOutputFrame.xy) * uZoom + uView;
  if (uFine.x > 1.0) {
    // La luz, por píxel de juego: todos los puntos de un mismo píxel del personaje miran su centro
    vec2 cell = floor((vTextureCoord * uInputSize.xy - uFine.yz) / uFine.x) + 0.5;
    w = (cell * uFine.x + uFine.yz) / uFine.x + uView;
  }
  // Los sprites van detrás del terreno de delante: se esconden donde él pinta, con su mismo borde. Un píxel de sprite solo
  // se quita si el terreno lo cubre entero (se miran su centro y sus esquinas: según el tamaño de la ventana caben varios
  // píxeles de terreno en él); si no, quedaría un agujero por el que se ve el cielo
  if (covered(w)) {
    bool all = true;
    for (int k = 0; k < 4 && all; k++) all = covered(w + (vec2(k & 1, k >> 1) - 0.5) * 0.8 * uZoom);
    if (all) { fragColor = vec4(0.0); return; }
  }
  if (uUnlit > 0.5) { fragColor = c; return; }
  // Normal simulada, como el mapa de normales del terreno: la altura sale de la forma del sprite (el borde baja, como un
  // bisel) y del brillo del dibujo (lo claro sobresale). Se mide en la imagen ya dibujada, así vale para todo:
  // girados, reflejados o doblados por el viento.
  if (uBury > 1.5) w.y -= 3.0;                       // manchas: la luz que le da al suelo es la de justo encima
  vec2 tx = uInputSize.zw * uFine.x;
  float hR1 = sprH(vTextureCoord + vec2(tx.x, 0.0)), hL1 = sprH(vTextureCoord - vec2(tx.x, 0.0));
  float hD1 = sprH(vTextureCoord + vec2(0.0, tx.y)), hU1 = sprH(vTextureCoord - vec2(0.0, tx.y));
  float hR2 = sprH(vTextureCoord + vec2(tx.x * 2.0, 0.0)), hL2 = sprH(vTextureCoord - vec2(tx.x * 2.0, 0.0));
  float hD2 = sprH(vTextureCoord + vec2(0.0, tx.y * 2.0)), hU2 = sprH(vTextureCoord - vec2(0.0, tx.y * 2.0));
  vec2 grad = vec2(hR1 - hL1, hD1 - hU1) * 0.8 + vec2(hR2 - hL2, hD2 - hU2) * 0.35;
  vec3 N = normalize(vec3(-grad * uRelief, 1.0)), shellN = N;
  if (uDome > 0.0) {
    // Cúpula: la pendiente de la opacidad suavizada en un radio (todo el caparazón queda redondeado), más el relieve
    // fino del dibujo (las juntas de las placas)
    vec2 dg = vec2(0.0);
    int rings = uDomeR > 3.0 ? 5 : 3;
    for (int k = 0; k < 12; k++) {
      float an = float(k) * 0.5236;
      vec2 d = vec2(cos(an), sin(an));
      for (int r = 1; r <= rings; r++) {
        vec2 sc = vTextureCoord + d * tx * float(r) * uDomeR;
        // Fuera de la imagen no se sabe qué hay: se supone que el bicho sigue igual (si contase como vacío, la luz
        // cambiaría al acercarse al borde de la pantalla)
        vec2 sp = sc * uInputSize.xy;
        bool inside = sp.x >= 0.5 && sp.y >= 0.5 && sp.x <= uOutputFrame.z - 0.5 && sp.y <= uOutputFrame.w - 0.5;
        dg += d * (inside ? texture(uTexture, sc).a : c.a) / (uDomeR > 3.0 ? 2.2 : float(r));
      }
    }
    N = normalize(vec3(-dg * uDome * 0.35 - grad * uRelief * 0.6, 1.0));
    shellN = normalize(vec3(-dg * uDome * 0.3 - grad * uRelief * 0.3, 1.0));      // pulido: el reflejo corre de placa en placa
  }
  vec4 lm = lmAt(w);
  lm.r *= wallShadow(w);   // a la sombra de la pared de fondo de los badlands
  vec4 s0 = lm2At(w), s1 = lm3At(w);
  vec3 through;
  vec3 light = spriteLight(N, false, w, lm, s0, s1, through);
  // Personaje: las normales solo suman brillos (nada de sombras: así no parece de plástico)
  if (uHighlightOnly > 0.5) {
    vec3 flatT;
    vec3 flatL = spriteLight(vec3(0.0, 0.0, 1.0), true, w, lm, s0, s1, flatT);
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
    light += through * SSS_TINT * (0.25 + 1.0 - around / 8.0) * uSSS;
  }
  light += mossLight(w);
  vec3 lit = c.rgb * steps(light);
  if (uEmissive > 0.0) lit = max(lit, c.rgb * uEmissive * vec3(1.0, 0.9, 0.8));      // encendido: sus colores de verdad, sin sombras encima
  if (uShell > 0.0) lit = lit * (1.0 - 0.55 * min(uShell, 1.0)) + steps(shellLight(shellN, w, lm, s0, s1)) * uShell * c.a;
  if (uBounce > 0.0) lit += steps(glowBounce(N, shellN, w, s0, s1)) * uBounce * c.a;
  fragColor = vec4(expose(lit), c.a);
}
`;
