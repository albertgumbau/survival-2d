import { HEALTH } from '../config';

// La vida del jugador (0..1). La quitan los golpes, las caídas y lo que se le agarra a chupar. No vuelve sola: hay que comer.

export class Health {
  value = 1;
  /** Ha llegado a cero: ya no vuelve sola (revive) */
  dead = false;

  /** k = lo fuerte que ha sido el golpe (1 = un zarpazo) */
  hurt(k: number) { this.lose(HEALTH.hit * k); }
  lose(v: number) {
    if (this.dead || v <= 0) return;
    this.value = Math.max(0, this.value - v);
    this.dead = this.value === 0;
  }
  heal(v: number) { if (!this.dead) this.value = Math.min(1, this.value + v); }
  revive() { this.value = 1; this.dead = false; }
}
