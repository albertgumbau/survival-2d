import { HEADER, MAPS, LIGHT_UNIFORMS, SHAFT } from './common';
import { BADLANDS_SHAFT } from '../../config';

// Haces de luz (godrays) en el aire: el polvo iluminado sobre el cielo. Una capa entre el terreno y los sprites, con
// mezcla premultiplicada (con alfa 0 la cadena de filtros de después descarta el color). Donde hay fondo detrás (pared
// de los badlands, fondo de cueva) no se pinta aquí: esa luz la pone el shader del terreno, con el relieve de la pared.
export const SHAFT_FRAGMENT = HEADER + `
in vec2 vTextureCoord;
out vec4 fragColor;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec2 uView;
uniform float uZoom;
${MAPS}${LIGHT_UNIFORMS}${SHAFT}
void main() {
  fragColor = vec4(0.0);
  vec2 w = floor((vTextureCoord * uInputSize.xy + uOutputFrame.xy) * uZoom + uView) + 0.5;
  vec4 oc = occAt(w);
  float under = decodeField(oc.g);
  if (decodeField(oc.r) <= 0.0 || under > 0.0 || occForm(w) > 0.5) return;   // terreno de delante o fondo detrás
  float s = shaftAt(w, under);
  if (s <= 0.0) return;
  // Por tonos (pixel art, como el resto de la luz) en vez de un degradado liso
  s = floor(s * 4.0 + 0.5) / 4.0;
  if (s <= 0.0) return;
  // Color de la luz principal, saturado (cálido de día, frío de noche con la luna), sin mezclar con blanco
  vec3 c = uSunColor / max(max(uSunColor.r, uSunColor.g), max(uSunColor.b, 1e-3));
  c = pow(c, vec3(1.6)) * mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.9, 0.65), uDay);
  // Suma luz más que tapar: tapa poco (alfa bajo) y añade el color cálido
  float a = ${BADLANDS_SHAFT.toFixed(2)} * s * mix(0.45, 1.0, uDay);
  fragColor = vec4(c * a, a * 0.35);
}
`;
