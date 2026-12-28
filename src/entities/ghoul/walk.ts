import { FEEL_JUMP_HEAVY, GRAVITY, JUMP_SPEED } from '../../config';
import { clamp, mix } from '../../util/math';
import { rnd } from '../../util/random';
import type { House } from '../houses';
import type { Player } from '../player';
import type { GhoulBody } from './body';
import type { Mood } from './ghoul';
import type { Moves } from './moves';
import type { Nav, Spot } from './nav';
import { Climb } from './climb';
import { isSolid } from '../../world/tiles';
import type { World } from '../../world/world';

/** Persiguiendo, cómo se mueve en cada racha: run = corre a trompicones; limp = cojea, protegiéndose; crawl = a cuatro patas */
type Gait = 'run' | 'limp' | 'crawl';
const GAITS: [Gait, number, number, number][] = [['run', 5.5, 1.4, 3], ['limp', 2.5, 1, 2.2], ['crawl', 1.6, 1.3, 2.6]];

/** Lo que sube cuando te salta por encima (px): lo más alto que le deje el techo */
const VAULT = [52, 44, 36];

/** Cómo anda: a rachas, por el camino que marca nav, a saltos y tropezando */
export class Walk {
  /** Persigue; y está fuera de sí (despierto y de pie) */
  private get hunting() { return this.who.mood === 'chase'; }
  private get wild() { return this.who.awake && this.who.mood !== 'rouse'; }
  pace = 0.5; goal = 1;         // lo deprisa que va, y a lo que tiende
  how: Gait = 'limp';
  stiff = false;                        // esta racha anda como una persona, no a trompicones
  /** Un salto: a dónde cae; coil = s que le quedan encogido antes de saltar; up = lo que sube; air = ya ha despegado; climb = llega con las manos y trepa (climb.ts); thin = a través de un suelo fino; spin = lo que se tuerce al despegar */
  leap: { x: number; y: number; t: number; coil: number; up: number; air: boolean; face: number; climb: boolean; thin: boolean; spin: number; tall?: number } | null = null;
  reel = 0; reelTo = 1;         // s que el cuerpo se le sigue yendo, y hacia dónde
  steady = 1;                           // s que faltan para que pueda volver a tropezar
  air = 0;                              // s que lleva en el aire
  flat = false;                         // (de fallar el salto: se queda en el sitio)
  crash = 0;                            // recién caído, a cuatro patas (s)
  beat = 0;                             // s hasta el próximo cambio de ritmo
  dip = 0;                              // s que lleva encogido sobre las tablas, a punto de dejarse caer por ellas
  private dipFor = 0; private dipT = 0;
  /** Colándose junto a una pared (0) o con sitio delante (1): cuánto puede echarse hacia delante sin meter la cara en ella */
  room = 1;
  private dir = 1;
  private stuck = { x: 0, y: 0, t: 0 };

  constructor(private who: { readonly mood: Mood; readonly awake: boolean }, private body: Player, private char: GhoulBody, private moves: Moves, private world: World) { this.climb = new Climb(world, body, char); }
  readonly climb: Climb;
  /** Tiene prisa: trepa y se encoge sin recrearse */
  hurry = false;

  /** Cambia de manera de moverse cada poco, y va a la velocidad que le deja el dolor: cojeando, a tirones */
  rhythm(dt: number, lo: number, hi: number, gaits: Gait[]) {
    const { body, char } = this;
    if ((this.beat -= dt) <= 0 && !this.leap) {
      const all = GAITS.filter(([n]) => n !== this.how && gaits.includes(n));
      let r = Math.random() * all.reduce((a, g) => a + g[1], 0);
      const [how, , min, max] = all.find((g) => (r -= g[1]) < 0) ?? all[0] ?? GAITS[1];
      this.how = how; this.beat = rnd(min, max); this.stiff = how === 'limp' && Math.random() < 0.5;
      if (this.stiff) this.beat += 0.6;
      this.goal = how === 'run' ? rnd(mix(lo, hi, 0.65), hi) : how === 'crawl' ? hi * 0.95 : rnd(lo, mix(lo, hi, 0.4));
    }
    this.pace += (this.goal - this.pace) * (1 - Math.exp(-dt / 0.3));
    body.pace = Math.max(0.12, this.pace * this.surge(this.stiff ? 0.1 : this.how === 'limp' ? 0.32 : 0.12) * (1 - char.pain.grip));
  }

  /** Andar es caer y parar la caída: corre al cambiar de pie y se frena al pasar por encima de la pierna que lo aguanta. Y un paso le sale más largo que el otro */
  surge(k: number) { const s = this.char.swing; return 1 + k * (1.6 * Math.abs(s) - 0.8 + 0.5 * s); }

  /** Un paso más por el camino que marca nav (ya apuntado): qué teclas pulsa */
  go(dt: number, at: Spot, h: House, nav: Nav) {
    const { body } = this, k = body.keys, x = body.x - h.X, steer = (gx: number, slack: number) => {
      if (Math.abs(gx - x) > slack) this.dir = Math.sign(gx - x); else if (slack) return;
      k.add(this.dir > 0 ? 'KeyD' : 'KeyA');
    };
    if (this.leap) {
      const L = this.leap, dx = L.x - x;
      if (L.coil > 0) {                                        // se encoge antes
        if (!body.onGround) { this.leap = null; return; }
        L.coil -= dt; k.add('KeyS');
        if (L.coil > 0.1 || L.climb) body.vx *= Math.exp(-dt / 0.045);      // (clava los pies: no se pasa del sitio)
        if (L.coil > 0) return;
        this.climb.haste = this.hurry ? 1.6 : 1.2;
        if (L.climb && this.climb.start(L.x + h.X, L.y + h.Y, L.face, L.thin)) { this.leap = null; return; }
        if (!this.aimLeap(L, dx)) { this.leap = null; return; }
      }
      L.t += dt;
      if (!body.onGround && !L.air) { L.air = true; body.vx = clamp(dx / this.flight, -150, 150); body.lean.hit(L.spin * L.face * 36, 1); this.char.lead = Math.random() < 0.5 ? 1 : 0; }
      if (L.air && body.onGround || L.t > 1.6 || !L.air && L.t > 0.35) {                      // (cómo cae: land)
        this.leap = null;
        if (L.air) return;
      } else {
        if (!L.air) k.add('Space');
        const gap = dx - body.vx * 0.08;
        if (Math.abs(gap) > 2) { this.dir = Math.sign(gap); k.add(this.dir > 0 ? 'KeyD' : 'KeyA'); }
        return;
      }
    }
    // Atascado: da un paso atrás y lo vuelve a intentar
    if ((this.away -= dt) > 0) { steer(x - this.off * 20, 0); return; }
    const S = this.stuck;
    if (Math.hypot(body.x - S.x, body.y - S.y) > 10 || this.char.pain.grip > 0.3) { S.x = body.x; S.y = body.y; S.t = 0; }
    else if ((S.t += dt) > (this.hunting ? 0.6 : 1.1) && body.onGround) { S.t = 0.4; this.away = rnd(0.3, 0.55); this.off = this.dir; if (this.tries++ % 2) this.off *= -1; return; }
    // (cayendo va encogido, y estira las piernas cuando ya llega)
    if (!body.onGround) { if (body.vy < 170) k.add('KeyS'); steer(x + this.dir * 20, 0); return; }
    // Unos pasos por delante, para no ir mirando a cada baldosa
    let s = at, to: Spot | null = null, drop = false, low = at.y - at.top < 73;
    for (let n = 0; n < 5; n++) {
      const e = nav.next(s);
      if (!e) break;
      if (e.jump) { to = e.spot; break; }
      if (e.drop) { drop = true; break; }
      s = e.spot; low ||= s.y - s.top < 73;
    }
    if (low || this.how === 'crawl') k.add('KeyS');
    if (to && Math.abs(s.x - x) < 4) {                         // justo donde se salta (apunta un poco más allá, para meterse del todo)
      this.dir = Math.sign(to.x - s.x) || body.facing;
      // Con carrera se tira sin pararse a medir; parado, se encoge antes
      const up = s.y - to.y, climb = up > 32, fast = !climb && body.vx * this.dir > 45;
      this.leap = { x: climb ? to.x : to.x + Math.sign(to.x - s.x) * rnd(5, 12), y: to.y, t: 0, coil: fast ? 0.08 : rnd(0.26, 0.42) * (this.hurry ? 0.55 : 1), up, air: false, face: this.dir, climb, thin: to.thin && to.c === s.c, spin: rnd(-0.4, 1.4) };
      return;
    }
    if (drop && Math.abs(s.x - x) < 6) {                       // aquí se deja caer: se encoge sobre las tablas, el peso se le va hacia un lado y pasa
      k.add('KeyS');
      if (this.dip <= 0) { this.dipFor = rnd(0.2, 0.32) * (this.hurry ? 0.55 : 1); this.room = this.beside(body.facing) ? 0 : 1; }
      this.dip += dt; this.dipT = 0.1;
      body.vx *= Math.exp(-dt / 0.05);
      if (this.dip > this.dipFor) { this.dip = 0; body.sift = true; body.lean.hit(rnd(0.1, 0.8) * this.room * this.dir * 36, 1); this.char.lead = Math.random() < 0.5 ? 1 : 0; }
      return;
    }
    if (s === at && !to) return;
    if (body.pace > 1.25 && !low) k.add('ShiftLeft');
    steer(s.x, 1);
    this.trip(dt, low);
  }

  /** Persiguiendo se le traban los pies: el cuerpo se va hacia delante, y lo salva a trompicones, acaba de manos o se cae del todo */
  private trip(dt: number, low: boolean) {
    const { body } = this;
    if (!this.hunting || this.moves.kind || this.how === 'crawl' || low || this.steady > 0 || Math.abs(body.vx) < 45) return;
    if (Math.random() > dt / (this.how === 'limp' ? 11 : 16)) return;
    this.steady = rnd(6, 11);
    const side = Math.sign(body.vx), r = Math.random();
    if (r < 0.16) { body.fall(side, rnd(0.2, 0.6)); return; }
    if (r < 0.5) { this.crash = rnd(0.45, 0.8); body.vx *= 0.6; body.lean.hit(side * 36 * 2, 1); }
    else { this.reel = rnd(0.25, 0.5); this.reelTo = side; }
    body.vx *= 0.8;
  }

  /** ¿Hay pared a un palmo por ese lado, desde su cabeza hasta un cuerpo más abajo? */
  private beside(dir: number) {
    const { body } = this;
    for (let h = -44; h <= 52; h += 8) for (const d of [10, 17, 24]) if (isSolid(this.world.getTile(body.x + dir * d, body.y - h))) return true;
    return false;
  }
  /** Si deja de estar encima de las tablas, se le olvida que iba a colarse */
  settle(dt: number) { if (this.dip > 0 && (this.dipT -= dt) <= 0) this.dip = 0; }

  /** Cae como puede: unos pasos a trompicones, de manos y rodillas, o de bruces. t = s que ha estado en el aire */
  land(t: number, dropped = false) {
    const { body } = this, side = Math.sign(body.vx) || body.facing, r = Math.random(), hard = Math.min(1, t / 0.6);
    this.steady = Math.max(this.steady, rnd(1.5, 3));
    if (!this.wild || this.moves.kind || this.crash > 0.3) return;
    if (this.hunting && r < 0.06 * hard) { body.fall(side, rnd(0.25, 0.7)); return; }
    if (r < 0.14) { this.crash = rnd(0.4, 0.75); body.vx *= 0.5; body.lean.hit(side * rnd(1, 2.5) * 36, 1); }
    else if (dropped && t > 0.22) this.crash = rnd(0.1, 0.26) * (this.hurry ? 0.6 : 1);      // (de un piso a otro siempre se come el golpe: se hunde hasta las manos)
    else if (r > 0.45) this.crash = 0.04;                      // esta le ha salido bien
    else { this.crash = rnd(0.02, 0.1); this.reel = rnd(0.15, 0.35); this.reelTo = side; }
    this.beat = 0;
  }

  /** Fuera de la casa (lo han echado): vuelve a entrar por donde le pille más cerca */
  back(h: House, nav: Nav, t: number) {
    const { body } = this, to = nav.nearest(body.x - h.X, body.y - h.Y), S = this.stuck;
    if (!to) return;
    body.pace = 1.4;
    body.keys.add(h.X + to.x > body.x ? 'KeyD' : 'KeyA');
    if (Math.abs(body.x - S.x) > 8) { S.x = body.x; S.y = body.y; S.t = t; } else if (t - S.t > 0.5 || t < S.t) { body.spring = 0.9; body.keys.add('Space'); if (t - S.t > 0.7 || t < S.t) S.t = t; }
  }

  private flight = 0.5;                         // s que va a estar en el aire
  private away = 0; private off = 1; private tries = 0;      // atascado: s que le quedan de apartarse, y de qué lado
  /** El salto justo: lo más bajo que llega sin ir disparado de lado ni darse en la cabeza. false = no hay ninguno */
  private aimLeap(L: { up: number; tall?: number }, dx: number): boolean {
    const { body } = this, up = Math.max(L.up, 0), time = (h: number) => Math.sqrt(2 * h / GRAVITY) + Math.sqrt(2 * (h - L.up) / (GRAVITY * FEEL_JUMP_HEAVY));
    let best = 0, fast = Infinity;
    for (let h = Math.max(up + 8, L.tall ?? 0); h <= Math.max(up + 10, 60); h += 3) {
      if (!this.clear(h, dx, time(h))) break;                  // (más alto, peor)
      const v = Math.abs(dx) / time(h);
      if (v < fast) { best = h; fast = v; }
      if (v < 125) break;
    }
    if (!best || fast > 190) { this.away = 0.35; this.off = this.dir; return false; }
    this.flight = time(best); body.spring = Math.sqrt(2 * GRAVITY * best) / JUMP_SPEED;
    return true;
  }
  /** Te salta por encima, para caer en x (de la casa). false = no le cabe */
  vault(x: number, y: number, X: number, dir: number): boolean {
    const dx = x + X - this.body.x, tall = VAULT.find((v) => { const T = Math.sqrt(2 * v / GRAVITY) + Math.sqrt(2 * v / (GRAVITY * FEEL_JUMP_HEAVY)); return Math.abs(dx) / T < 190 && this.clear(v, dx, T); });
    if (!tall) return false;
    this.leap = { x, y, t: 0, coil: 0.2, up: 0, air: false, face: dir, climb: false, thin: false, spin: 0.6, tall };
    return true;
  }
  /** ¿Le cabe el cuerpo por ese arco? */
  private clear(h: number, dx: number, T: number) {
    const { body } = this, v = Math.sqrt(2 * GRAVITY * h), top = v / GRAVITY;
    for (let k = 1; k <= 10; k++) {
      const t = T * k / 10, y = body.y - (t < top ? v * t - GRAVITY * t * t / 2 : h - GRAVITY * FEEL_JUMP_HEAVY * (t - top) ** 2 / 2) - 66, x = body.x + dx * k / 10;
      if ([-5, 5].some((d) => isSolid(this.world.getTile(x + d, y)))) return false;
    }
    return true;
  }
  /** Lo que le queda libre por encima de la cabeza de aquí a `far` px hacia ese lado, hasta 40 */
  headroom(dir: number, far: number) {
    const { body } = this;
    let free = 40;
    for (let k = 0; k <= 4; k++) for (let n = 0; n < free; n++) if (isSolid(this.world.getTile(body.x + dir * far * k / 4, body.y - 62 - n))) { free = n; break; }
    return free;
  }
}
