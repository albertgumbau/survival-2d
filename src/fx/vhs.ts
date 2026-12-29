import { VHS } from '../config';

const f = (v: number) => v.toFixed(4);

/** La hora de la pantalla: la misma para todo lo que se dibuja en ella (la adelanta main) */
export const vhs = { t: 0, step(dt: number) { this.t = (this.t + dt) % 3600; } };

/**
 * La pantalla de vídeo por la que se ve toda la interfaz (barras, ratón). Las líneas son del cristal, y lo que se mueve pasa por detrás de
 * ellas. Línea y hueco miden un píxel de juego, pero van sueltos, por píxeles de pantalla: nada se engancha a una rejilla y todo se desliza.
 * En los huecos no hay luz, así que se ve el juego: no se oscurece nada.
 * y = píxel de pantalla, s = píxeles de pantalla por píxel de juego, t = la hora, h = alto de la pantalla.
 */
export const VHS_GLSL = `
// Lo que se ve de esta fila (1 = línea). Bajan muy despacio: se mide cuánta línea pisa la fila, para que no vayan a saltos
float vhsLine(float y, float s, float t) {
  float a = mod(floor(y) - t * ${f(VHS.drift)}, 2.0 * s);
  return mix(${f(VHS.gap)}, 1.0, clamp(s - a, 0.0, 1.0) + clamp(a + 1.0 - 2.0 * s, 0.0, 1.0));
}
// La banda de tracking, que cruza la pantalla de arriba abajo cada tanto (0..1)
float vhsBand(float y, float s, float t, float h) {
  float d = (y - (mod(t, ${f(VHS.every)}) / ${f(VHS.cross)} * (h + 80.0 * s) - 40.0 * s)) / (${f(VHS.band)} * s);
  return exp(-d * d);
}
// Lo que se va de lado cada línea al pasar la banda (píxeles de pantalla)
float vhsSlip(float y, float s, float t, float band) {
  float n = floor((floor(y) - t * ${f(VHS.drift)}) / (2.0 * s));
  return floor(band * band * s * ${f(VHS.slip)} * (0.6 + 0.4 * sin(n * 2.4 + t * 9.0)) + 0.5);
}
// El brillo: un temblor mínimo y algo más de luz en la banda
float vhsLive(float t, float band) { return 1.0 + 0.018 * sin(t * 39.0) + 0.014 * sin(t * 23.7 + 1.0) + 0.16 * band; }
`;
