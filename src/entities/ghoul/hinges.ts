import type { Sprite } from 'pixi.js';
import { clamp, mix, wrap } from '../../util/math';
import { L_LO_LEG, L_UP_LEG } from '../character/skeleton';
import { Glide } from '../character/glide';

// La última palabra sobre las piernas cuando no pisan (tirado, levantándose, de rodillas o a gatas). Antes de aquí las mueven la física,
// los apoyos y el suelo, y cada uno puede pedir otra cosa de un fotograma a otro. Se mira como lo que son, una cadera y una rodilla que
// solo doblan por donde doblan: de una postura a otra siempre van por el camino que haría una pierna, y a la velocidad de una pierna.

/** Lo que dan la cadera (hacia atrás, hacia delante) y la rodilla (rad) */
const HIP = [-1.1, 2.5], KNEE = [0, 2.7];

export class Hinges {
  private legs = [0, 1].map(() => ({ hip: new Glide(0.035, 11, 0.06), knee: new Glide(0.035, 14, 0.06), face: 0 }));

  /** w = cuánto manda (0 = de pie: solo se fija en por dónde van) */
  apply(legs: { up: Sprite; lo: Sprite; foot: Sprite }[], face: number, w: number, dt: number) {
    legs.forEach(({ up, lo, foot }, i) => {
      const J = this.legs[i];
      // (0 = el muslo hacia abajo, + = hacia delante; la rodilla, + = la espinilla hacia atrás)
      const h = 0.7 + wrap(-up.rotation * face - 0.7), k = 1.35 + wrap((lo.rotation - up.rotation) * face - 1.35);
      if (w < 0.01) { J.hip.set(h, dt); J.knee.set(k, dt); J.face = face; return; }
      if (J.face !== face) { J.hip.flip(); J.knee.flip(); J.face = face; }
      const hip = J.hip.step(dt, clamp(h, HIP[0], HIP[1])), knee = J.knee.step(dt, clamp(k, KNEE[0], KNEE[1]));
      const a = -mix(h, hip, w) * face, b = a + mix(k, knee, w) * face, H = up.position, F = foot.position, was = lo.rotation;
      const fx = F.x - lo.position.x + Math.sin(was) * L_LO_LEG, fy = F.y - lo.position.y - Math.cos(was) * L_LO_LEG, near = Math.hypot(fx, fy) < 5 ? 1 : 0;      // (lo que el pie se aparta de la punta: va con ella)
      up.rotation = a; lo.rotation = b;
      lo.position.set(H.x + Math.round(-Math.sin(a) * L_UP_LEG), H.y + Math.round(Math.cos(a) * L_UP_LEG));
      F.set(lo.position.x + Math.round(fx * near - Math.sin(b) * L_LO_LEG), lo.position.y + Math.round((near ? fy : -1) + Math.cos(b) * L_LO_LEG));
      foot.rotation += wrap(b - was);
    });
  }
}
