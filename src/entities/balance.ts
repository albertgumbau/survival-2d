import { FEEL_BASE, FEEL_STIFF, FEEL_DAMP, FEEL_MUSCLE, FEEL_AIR_STIFF, FEEL_AIR_DAMP, FEEL_JET_STIFF, FEEL_JET_DAMP, FEEL_LOSE, FEEL_FIGHT, GRAVITY } from '../config';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/**
 * El equilibrio: el cuerpo entero es un péndulo invertido, con el peso arriba y los pies abajo. angle = inclinación
 * (0 = recto, positivo = hacia la derecha) y vel = lo rápido que gira.
 *
 * En el suelo giran el peso (cuanto más torcido, más tira), los tirones de los pies al acelerar o frenar, y los músculos,
 * que enderezan pero tienen una fuerza máxima: si no basta, se cae. En el aire no hay dónde apoyarse: el giro se conserva,
 * apenas se corrige, y es el aire el que lo tuerce.
 */
export class Balance {
  angle = 0;
  vel = 0;
  /** cayendo: cuánto pelea por no volcar (0..1), y hacia qué lado intenta girar el cuerpo (-1..1). Lo dibuja character.ts */
  fight = 0;
  steer = 0;
  /** cuánto ha perdido el control (0..1) */
  lost = 0;

  reset() { this.angle = this.vel = this.fight = this.steer = this.lost = 0; }

  /** Un golpe: empujón dv dado a esa altura respecto al centro de gravedad (1 = la cabeza, -1 = los pies) */
  hit(dv: number, height: number) { this.vel = clamp(this.vel + (dv / FEEL_BASE) * height, -7, 7); }

  /** accel = lo que aceleran los pies; goal = hacia dónde se inclina a propósito; com = peso fuera de sitio (px); legs = fuerza (0..1); calm = dándose la vuelta: sin balanceo */
  ground(dt: number, accel: number, goal: number, com: number, legs: number, calm = false) {
    this.fight = this.steer = this.lost = 0;
    const g = GRAVITY / FEEL_BASE;
    const muscle = clamp(-FEEL_STIFF * (this.angle - goal) - FEEL_DAMP * (calm ? 2 : 1) * this.vel, -FEEL_MUSCLE, FEEL_MUSCLE) * legs;
    this.step(dt, g * (Math.sin(this.angle) + com / FEEL_BASE) - (accel / FEEL_BASE) * Math.cos(this.angle) + muscle);
  }

  /**
   * twist = lo que lo hace girar el aire al empujar cada parte del cuerpo (rad/s², lo calcula flesh.ts); impact = velocidad de
   * caída sin tope: cuanto más larga la caída, menos consigue enderezarse
   */
  air(dt: number, goal: number, twist: number, impact: number, jet: boolean, soon: boolean) {
    // Primero pelea por mantenerse recto, con brazos, piernas y espalda; cuando el aire ya le gana, se suelta
    const lost = this.lost = jet ? 0 : clamp((impact - FEEL_LOSE) / 300, 0, 1);
    // (si el suelo ya está ahí no empieza: serían unos aspavientos de una décima)
    const fight = jet ? 0 : clamp((impact - FEEL_FIGHT) / 150, 0, 1) * (1 - lost);
    this.fight = soon ? Math.min(fight, this.fight) : fight;
    const k = jet ? FEEL_JET_STIFF : FEEL_AIR_STIFF * (1 - 0.92 * lost), d = jet ? FEEL_JET_DAMP : FEEL_AIR_DAMP * (1 - 0.85 * lost);
    // Un salto normal se controla bien; con los brazos y las piernas también se corrige más que quieto
    const easy = jet ? 0 : clamp(1 - (impact - FEEL_FIGHT) / 150, 0, 1);
    const effort = (-k * (this.angle - goal) - d * this.vel) * (1 + 0.6 * this.fight + 1.4 * easy);
    this.steer += (clamp(effort / 5, -1, 1) * this.fight - this.steer) * (1 - Math.exp(-dt / 0.07));   // reacciona con un poco de retraso
    this.step(dt, effort + twist * (jet ? 0.3 : 1));
  }

  private step(dt: number, acc: number) {
    this.vel += acc * dt;
    this.angle += this.vel * dt;
    if (this.angle > Math.PI) this.angle -= Math.PI * 2; else if (this.angle < -Math.PI) this.angle += Math.PI * 2;
  }
}
