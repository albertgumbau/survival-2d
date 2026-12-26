import { clamp } from '../../util/math';

// La fuerza de cada parte del cuerpo (1 = entera, 0 = suelta). Un golpe la quita donde da, y algo en lo de al lado (nunca en todo a la vez:
// parecería borracho); vuelve en unas décimas, más despacio cuantos más lleve. Mientras le falta, esa parte no sigue la postura.

export type Muscle = 'head' | 'torso' | 'arm0' | 'arm1' | 'legs';
const ALL: Muscle[] = ['head', 'torso', 'arm0', 'arm1', 'legs'];
const HOLD = 0.08;                              // s que se queda suelta antes de empezar a recuperarse

export class Muscles {
  readonly at: Record<Muscle, number> = { head: 1, torso: 1, arm0: 1, arm1: 1, legs: 1 };
  /** Lo molido que está de los golpes seguidos (0..1) */
  wear = 0;
  private hold = 0;

  /** Le quita fuerza ahí: de cada parte, cuánta (0..1) */
  drop(parts: Partial<Record<Muscle, number>>) {
    this.wear = Math.min(1, this.wear + 0.2); this.hold = HOLD;
    for (const m in parts) this.at[m as Muscle] = clamp(this.at[m as Muscle] - parts[m as Muscle]!, 0.05, 1);
  }

  update(dt: number) {
    this.wear = Math.max(0, this.wear - dt * 0.35);
    if ((this.hold -= dt) > 0) return;
    for (const m of ALL) this.at[m] = Math.min(1, this.at[m] + dt / (0.38 + 0.5 * this.wear));
  }

  /** Lo suelta que está (0..1) */
  slack(m: Muscle) { return 1 - this.at[m]; }
}
