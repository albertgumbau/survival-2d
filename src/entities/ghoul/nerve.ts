import { GHOUL_NERVE } from '../../config';
import { rnd } from '../../util/random';

// El miedo del ghoul: lo que hace cuando es él quien cobra. Lleva dos cuentas: lo que le está cayendo ahora mismo (press) y lo que lleva
// encima (sore). Con la primera se cubre o recula; con la segunda sale corriendo a recuperar el aire. Sin sitio detrás, muerde.

export class Nerve {
  press = 0; sore = 0;
  /** Los brazos delante de la cara: s que le quedan, y lo arriba que están (0..1) */
  private shieldT = 0; up = 0;
  /** Recula de un tirón, sin darte la espalda (s) */
  dartT = 0;
  /** Un pasito atrás para que no le llegue (s); spring = y de ahí se te echa encima */
  hopT = 0; spring = false;
  /** ...ya ha dado el tirón, o el paso */
  off = false;
  /** Huye (s), y s hasta que pueda volver a huir */
  fleeT = 0; private calm = 0;
  /** El sitio que tiene detrás: 0 = ninguno, 1 = para un paso, 2 = para recular */
  room = 2;
  /** Le toca devolverla */
  bite = false;
  /** Rabia: los golpes seguidos se la suben, y a su tope (cada vez uno) aguanta lo que le caiga y te la devuelve (madT, s) */
  private fury = 0; private top = rnd(GHOUL_NERVE.fury[0], GHOUL_NERVE.fury[1]); private madT = 0;
  get mad() { return this.madT > 0; }
  private wait = 0; private was = false; private came = false;      // lo que tarda en ver venir un puñetazo

  get guarding() { return this.shieldT > 0; }
  /** Los brazos ya están donde paran un golpe */
  get closed() { return this.up > 0.6; }

  tick(dt: number) {
    this.press = Math.max(0, this.press - dt * 0.4); this.sore = Math.max(0, this.sore - dt * GHOUL_NERVE.heal);
    this.fury = Math.max(0, this.fury - dt * GHOUL_NERVE.cool); this.madT -= dt;
    this.shieldT -= dt; this.hopT -= dt; if ((this.dartT -= dt) <= 0 && this.hopT <= 0) this.off = false; this.calm -= dt;
    this.up += ((this.shieldT > 0 ? 1 : 0) - this.up) * (1 - Math.exp(-dt / 0.045));
  }

  /** Suelta todo lo que estuviera haciendo por miedo */
  drop() { this.shieldT = this.dartT = this.hopT = this.fleeT = 0; this.bite = false; }

  /** Otro golpe: ¿se le acaba la paciencia? */
  anger(power: number): boolean {
    if (this.mad || (this.fury += power) < this.top) return false;
    this.drop(); this.fury = 0; this.top = rnd(GHOUL_NERVE.fury[0], GHOUL_NERVE.fury[1]); this.madT = 2;
    return true;
  }
  /** Sigue: el siguiente ataque tampoco se lo paras */
  keep(s: number) { if (this.mad) this.madT = Math.max(this.madT, s); }
  /** Ya la ha devuelto. true = te ha dado y quiere rematar */
  vent(hit: boolean): boolean {
    if (hit && this.mad && Math.random() < GHOUL_NERVE.finish) { this.madT = 1.5; return true; }
    this.madT = 0;
    return false;
  }

  /** Le ha entrado un golpe */
  take(power: number) {
    this.press += 0.42 * power; this.sore += power; this.shieldT = this.hopT = 0;
    if (this.press < 0.35) return;
    const r = Math.random();
    if (r < 0.5 && this.room) this.hop(); else if (this.room < 2) { this.shield(); this.bite = Math.random() < 0.5; } else if (this.press > 0.5 && r < 0.7) this.dartT = rnd(0.5, 0.85); else this.shield();
  }
  /** Lo ha parado con los brazos: se la guarda */
  block(power: number) {
    this.press += 0.15 * power; this.sore += 0.25 * power;
    if (Math.random() < GHOUL_NERVE.counter) { this.bite = true; this.shieldT = Math.min(this.shieldT, 0.12); }
  }
  /** Un pasito atrás */
  hop() { this.hopT = rnd(0.32, 0.42); this.off = false; this.spring = Math.random() < GHOUL_NERVE.spring; this.bite = false; }
  /** Acaba de ponerse de pie contigo delante */
  wake(close: boolean) { this.shieldT = rnd(0.45, 0.8); if (close) this.hop(); }
  private shield() { this.shieldT = rnd(0.7, 1.2); }

  /** Cara a cara: ve venir el puñetazo (tarde: el primero suele entrarle) y a veces reacciona */
  watch(dt: number, punching: boolean, coming: boolean, tired: number) {
    if (punching && !this.was) this.wait = rnd(0.05, 0.14);
    this.was = punching;
    // Te le echas encima: a veces te quita el sitio antes de que pegues
    const came = coming && !this.came;
    this.came = coming;
    if (came && this.room && this.shieldT <= 0 && this.dartT <= 0 && this.hopT <= 0 && Math.random() < 0.3 * (1 - 0.5 * tired)) { this.hop(); return; }
    if (this.wait <= 0 || (this.wait -= dt) > 0 || this.shieldT > 0 || this.dartT > 0 || this.hopT > 0) return;
    if (Math.random() > (GHOUL_NERVE.wits + 0.35 * Math.min(1, this.press)) * (1 - 0.4 * tired)) return;
    // Un pasito, los brazos por delante o, si ya le está cayendo, el tirón largo
    const r = Math.random();
    if (this.room && r < 0.5) this.hop(); else if (this.room > 1 && r < 0.58 + 0.2 * this.press) this.dartT = rnd(0.35, 0.6); else this.shield();
  }

  /** ¿Se larga? Lleva demasiado encima y hace rato de la última */
  get broken() { return this.sore > GHOUL_NERVE.limit && this.calm <= 0 && !this.mad; }
  flee() { this.drop(); this.fleeT = rnd(2.2, 3.4); this.calm = this.fleeT + rnd(3, 5); }
}
