import { HEADER, MAPS, LIGHT_UNIFORMS, SHAFT_COLOR } from './common';
import { SHAFT_WALL_AIR } from '../../config';

// Haces de luz de los arcos (los de las bocas de cueva los dibuja la pared del fondo, en terrain.ts): el polvo del aire iluminado por el haz, a lo largo de todo el haz (sobre el cielo y sobre la
// pared). Una capa entre el terreno y los sprites, con mezcla premultiplicada (con alfa 0 la cadena de filtros de
// después descarta el color). La luz que el haz echa sobre la pared, con su relieve, la pone el shader del terreno.
export const SHAFT_FRAGMENT = HEADER + `
in vec2 vTextureCoord;
out vec4 fragColor;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec2 uView;
uniform float uZoom;
${MAPS}${LIGHT_UNIFORMS}${SHAFT_COLOR}
void main() {
  fragColor = vec4(0.0);
  vec2 w = floor((vTextureCoord * uInputSize.xy + uOutputFrame.xy) * uZoom + uView) + 0.5;
  if (occ(w) <= 0.0) return;                     // terreno de delante
  float s = shaftAt(w);
  // Sobre la pared, casi nada: ahí la luz la pone la propia pared con su textura (un velo encima la emborrona)
  if (s >= 0.1) fragColor = shaftColor(s) * (occForm(w) > 0.5 || occUnder(w) > 0.0 ? ${SHAFT_WALL_AIR.toFixed(2)} : 1.0);
}
`;
