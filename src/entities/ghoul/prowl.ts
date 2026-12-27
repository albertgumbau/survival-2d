import { rnd } from '../../util/random';

// El acecho: ratos en los que no ataca. Te ronda desde lejos, o se queda debajo de ti (o encima) siguiéndote por el piso, y de golpe se lanza.
// Lo que da vida a la pelea es el contraste: lento y sin prisa, y luego una carrera.

export class Prowl {
  /** Rondándote en tu mismo suelo (s), y a qué distancia se pone */
  private farT = 0;
  readonly posts: [number, number] = [105, 150];
  /** Siguiéndote desde otro piso (s), y lo que se aparta de debajo de ti */
  private underT = 0; off = 0; private offT = 0;
  /** Se lanza: s de carrera */
  rush = 0;
  private wait = rnd(1, 4); private waitUnder = 0;

  get far() { return this.farT > 0; }
  get under() { return this.underT > 0; }

  /** true = acaba de decidirse: se te echa encima */
  tick(dt: number): boolean {
    this.wait -= dt; this.waitUnder -= dt; this.rush -= dt;
    const was = this.farT > 0 || this.underT > 0;
    this.farT -= dt; this.underT -= dt;
    if ((this.offT -= dt) <= 0) { this.off = rnd(-38, 38); this.offT = rnd(0.9, 1.8); }
    if (!was || this.farT > 0 || this.underT > 0) return false;
    this.rush = 2.4;
    return true;
  }
  /** Empieza a rondarte, si ha pasado un rato de la última vez */
  round() { if (this.wait > 0 || this.far) return; this.farT = rnd(1.2, 2.2); this.wait = this.farT + rnd(4, 8); }
  /** Estás en otro piso: antes de ir a por ti, se queda ahí */
  below() { if (this.waitUnder > 0 || this.under) return; this.underT = rnd(0.6, 1.3); this.waitUnder = this.underT + rnd(9, 15); this.farT = 0; }
  /** Se le corta (un golpe, o te le has metido encima) */
  drop() { this.farT = this.underT = this.rush = 0; }
}
