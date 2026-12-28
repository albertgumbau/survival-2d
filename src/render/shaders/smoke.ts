import { SPRITE_LIGHT_FRAGMENT } from './sprite';
import { bake } from './fixed';
import { DUST_BEAM, DUST_INDOOR } from '../../config';

// La luz del humo: la de los sprites, y además se enciende en el haz de la linterna, como el humo de verdad.
// Dentro de una casa (uEmissive, que aquí es cuánto de dentro: 0..1) es de un tono medio, oxidado, que con poca luz ya se ve y con mucha
// no se quema: así destaca en lo oscuro y también delante de una pared alumbrada. Marrón, como fuera, se perdía en las dos
// (con lo del material que aquí no se usa ya quitado: MATERIALS.smoke)
export const SMOKE_LIGHT_FRAGMENT = bake(SPRITE_LIGHT_FRAGMENT, { uShell: 0, uBounce: 0, uSSS: 0, uHighlightOnly: 0, uDome: 0, uDomeR: 2, uContrast: 1, uFine: [1, 0, 0, 0], uRelief: 0, uBury: 1 })
  .replace('if (uEmissive > 0.0) lit = ', `vec3 beam = uFlash.w > 0.5 ? flashHit(w, lm) * ${DUST_BEAM.toFixed(2)} : vec3(0.0);
  lit += steps(beam) * vec3(0.92, 0.86, 0.78) * c.a;
  if (uEmissive > 0.0) {
    // (con la luz que le llega a la pared de detrás, no solo la del haz)
    float much = dot(steps(light + (uFlash.w > 0.5 ? flashWall(w, lm) : vec3(0.0))), vec3(0.299, 0.587, 0.114));
    lit = mix(lit, vec3(${DUST_INDOOR.map((v) => v.toFixed(2)).join(', ')}) * much / (much + 0.06) * c.a, uEmissive);
  }
  if (false) lit = `);
