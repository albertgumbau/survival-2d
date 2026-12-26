import { clamp } from '../../util/math';

/**
 * Una parte del cuerpo que pesa, movida por un músculo. El músculo no tira de golpe: coge fuerza poco a poco (lag), así que la parte
 * arranca despacio, va deprisa a mitad de camino y llega frenando (la velocidad hace una campana, como en cualquier brazo de verdad).
 * Cambiar de idea a medias no la para: sigue con lo que llevaba y se va curvando hacia el sitio nuevo. Lo que pesa y va suelto se pasa un poco.
 */
export class Heft {
  value = 0; vel = 0;
  private aim = 0;

  /** lag = lo tarde que le llega la orden (respecto a pace): poco en la cadera, mucho en las manos. firm = lo que se sujeta (1 = no se pasa). top = lo más deprisa que la mueve su músculo (por segundo): un gesto largo tarda más que uno corto */
  constructor(readonly lag = 0.4, private firm = 0.8, private top = Infinity) {}

  /** pace = s que tarda en hacer medio camino, más o menos */
  step(dt: number, goal: number, pace: number, firm = this.firm) {
    const far = this.top * dt;
    this.aim += clamp((goal - this.aim) * (1 - Math.exp(-dt / Math.max(1e-3, pace * this.lag))), -far, far);
    const w = 1.75 / Math.max(1e-3, pace), z = Math.min(firm, 0.995), wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * dt), c = Math.cos(wd * dt), s = Math.sin(wd * dt) / wd, x = this.value - this.aim, v = this.vel;
    this.value = this.aim + e * (x * (c + z * w * s) + v * s);
    this.vel = e * (v * (c - z * w * s) - w * w * x * s);
    return this.value;
  }

  /** Lo que la arrastra al moverse aquello de lo que cuelga: se queda atrás */
  drag(dv: number, most = 1e3) { this.vel -= clamp(dv, -most, most); }

  /** Al otro lado (se ha dado la vuelta) */
  mirror() { this.value *= -1; this.vel *= -1; this.aim *= -1; }

  set(v: number) { this.value = this.aim = v; this.vel = 0; }
}
