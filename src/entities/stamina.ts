import { STAMINA } from '../config';
import { clamp, mix } from '../util/math';

// El fuelle del jugador (0..1). Se va corriendo y pegando, y vuelve al parar un momento: más deprisa quieto que andando. Un golpe al aire
// cuesta entero; el que da, menos. Vacío, se queda cansado (spent) hasta recuperar un poco: ni corre, ni le salen los golpes; anda despacio, salta
// poco y usa el jetpack.

export class Stamina {
  value = 1;
  /** Sin aliento: ha llegado a cero y aún no ha recuperado lo bastante para seguir */
  spent = false;
  /** Con lo que ha salido el último puñetazo (1 = entero) */
  power = 1;
  private wait = 0; private last = 0;

  /** Lo fresco que está para pegar (0..1): solo se nota en el último tramo */
  private get fresh() { return clamp(this.value / STAMINA.low, 0, 1); }
  /** Lo deprisa que pega */
  get tempo() { return mix(STAMINA.slow, 1, this.fresh); }

  /** Suelta un puñetazo que cuesta eso */
  swing(cost: number) { this.power = mix(STAMINA.weak, 1, this.fresh); this.last = cost; this.take(cost, STAMINA.wait); }
  /** Ha dado: le devuelve una parte */
  landed() { this.value = Math.min(1, this.value + this.last * STAMINA.back); this.last = 0; }

  refill() { this.value = 1; this.spent = false; this.wait = 0; }

  private take(v: number, wait: number) {
    this.value = Math.max(0, this.value - v); this.wait = Math.max(this.wait, wait);
    if (this.value <= 0 && !this.spent) { this.spent = true; this.wait = STAMINA.gasp; }
  }

  update(dt: number, running: boolean, still: boolean) {
    if (running) { this.take(STAMINA.run * dt, STAMINA.wait * 0.6); return; }
    if ((this.wait -= dt) > 0) return;
    this.value = Math.min(1, this.value + (still ? STAMINA.rest : STAMINA.walk) * dt);
    if (this.value >= STAMINA.again) this.spent = false;
  }
}
