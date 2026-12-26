/** Algo que se gasta al usarlo y vuelve solo con el tiempo (el combustible del jetpack, la batería de la linterna). De 0 a 1 */
export class Tank {
  value = 1;
  /** Se ha agotado: no vale hasta que recupere un poco (again) */
  empty = false;
  private rest = 0;

  /** last = s que dura entero; refill = s que tarda en llenarse; wait = s sin usarlo hasta que empieza a volver */
  constructor(private o: { last: number; refill: number; wait: number; again: number }) {}

  update(dt: number, using: boolean) {
    if (using) {
      this.value = Math.max(0, this.value - dt / this.o.last); this.rest = this.o.wait;
      if (this.value === 0) this.empty = true;
    } else if ((this.rest -= dt) <= 0) this.value = Math.min(1, this.value + dt / this.o.refill);
    if (this.value >= this.o.again) this.empty = false;
  }
}
