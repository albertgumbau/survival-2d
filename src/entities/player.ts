import { clamp } from '../util/math';
import { World } from '../world/world';
import { Tile, isSolid, isPlatform } from '../world/tiles';
import {
  PLAYER_SPEED, RUN_SPEED_MULT, RUN_MAX_SLOPE, PLAYER_AIR_ACCEL, GRAVITY, JUMP_SPEED, MAX_FALL_SPEED,
  PLAYER_WIDTH, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, PLAYER_CROUCH_MIN, PLAYER_CROUCH_FULL, PLAYER_CROUCH_SPEED, PLAYER_TUCK_FEET, SLOPE_SLOWDOWN, SLOPE_SPEED_MIN, PLAYER_STEP_UP, PLATFORM_DROP_TIME, PLATFORM_TAP, PLAYER_AIR_STEP, PLAYER_CORNER_NUDGE,
  PLAYER_LEDGE, PLAYER_STEP_DOWN, JUMP_MIN_HEADROOM,
  STUMBLE_STEP,
  JET_ACCEL, JET_BRAKE, JET_SIDE_ACCEL, JET_MAX_RISE, JET_MAX_SIDE, JET_SPOOL, RAGDOLL_FALL_VY, RAGDOLL_TIME, RAGDOLL_GETUP, RAGDOLL_MAX, RAGDOLL_RECOVER, RAGDOLL_HIT, RAGDOLL_HIT_HEAD, RAGDOLL_HIT_BODY, RAGDOLL_EDGE_VY,
  PLAYER_CLIMB_SPEED, PLAYER_DUCK, AUTO_CROUCH, FEEL_JET_LEAN,
  FEEL_ACCEL, FEEL_TURN, FEEL_TURN_LEAN, FEEL_LAND_TWIST, FEEL_FRICTION, FEEL_SLOPE, FEEL_DOWNHILL, FEEL_SAND, FEEL_JUMP_RUNUP, FEEL_JUMP_MAX, FEEL_JUMP_LOAD, FEEL_JUMP_HEAVY, FEEL_DRAG, FEEL_BOUNCE,
  FEEL_STAGGER, FEEL_FALL, FEEL_BASE, FEEL_STIFF, FEEL_RUN_LEAN, FEEL_AIR_LEAN, JET_FUEL, SCRAMBLE_WAIT, SCRAMBLE_WAIT_HARD, SCRAMBLE_LOW, SCRAMBLE_RISE, HURT_LEGS, HURT_BRACE, STAMINA } from '../config';
import type { BodyState } from './character/bodyState';
import { Balance } from './balance';
import { Stamina } from './stamina';
import { Tank } from './tank';
import { Health } from './health';

// El cuerpo físico: una caja que anda y salta por el terreno. No sabe nada del dibujo (eso es character.ts).
//
// Es "irrompible" por cómo se mueve, igual que en los plataformas de Griffpatch (Scratch) o en Celeste:
//   - La caja vive en píxeles enteros. La velocidad se va acumulando y la caja avanza de 1 en 1 píxel.
//   - Antes de cada píxel se mira si en la nueva posición tocaría roca. Si toca, no se mueve.
//   - Lo mismo para todo lo que cambia la caja: subir una cuesta, pegarse al suelo, ponerse de pie.
// Como empieza fuera de la roca y nunca da un paso que la meta dentro, no puede acabar dentro.
// No hace falta ninguna regla que la "rescate" (esas reglas eran las que la sacaban por el techo).
//
// Todo paso de lado sale de una sola función, `step`: dice si cabe en la columna de al lado y qué tiene que hacer para
// caber (subir, agachar la cabeza). La usan el movimiento y la prueba de "¿tengo una pared delante?", así nunca discrepan.
//
// Tumbado (ragdoll) la caja no existe: manda el cuerpo. Al levantarse se busca el sitio libre más cercano a donde ha quedado.
const SURGE = 0.16;                    // s que tarda una pierna pesada en dar un empujón
const LOST = 3;                        // tumbado: s sin encontrar sitio donde ponerse antes de salir a gatas (de sobra para no estar cayendo)
export class Player implements BodyState {
  /** Pies: centro abajo de la caja, en píxeles enteros. La caja ocupa las columnas x-7..x+6 y las filas y-height..y-1 */
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  onGround = false;
  /** Al tocar suelo tras estar en el aire: velocidad del golpe (px/s, contando la caída entera) */
  onLand: ((impact: number) => void) | null = null;
  facing = 1;
  /** altura de la caja en píxeles (baja al agacharse) */
  height = PLAYER_HEIGHT;
  /** 0 = de pie, 1 = agachado del todo */
  crouch = 0;
  /** Un ghoul: quiere bajar por el suelo fino que pisa */
  sift = false;
  private pressT = 0; private downWas = false;      // s que lleva pulsada la S
  private dropT = 0;           // atravesando una plataforma hacia abajo (s que quedan)
  /** ¿quiere correr? (shift + dirección, en el suelo; en el aire se mantiene) */
  running = false;
  /** pendiente del suelo bajo los pies (suavizada): 0 = llano, 1 = 45°. Positiva = baja hacia la derecha */
  slope = 0;
  /** jetpack encendido, y hacia qué lado empuja (-1, 0, 1) */
  jetting = false;
  jetX = 0;
  private jetPower = 0;
  private jetReady = false;
  private remX = 0;          // lo que falta por mover que aún no llega a un píxel
  private remY = 0;
  private wasFacing = 1;
  private turnT = 0;                   // s que lleva dándose la vuelta (cuenta atrás)
  private loadT = 0;                   // s cogiendo impulso para saltar
  /** hacia dónde se pulsa (-1, 0, 1) */
  steering = 0;
  /** Las teclas pulsadas. A un cuerpo que no lleva el jugador (un ghoul) se las pulsa su cabeza */
  readonly keys = new Set<string>();
  /** Lo que pides con las teclas ahora mismo, estés como estés: de pie, cayendo, en el suelo o agarrado */
  get want() {
    const k = this.keys;
    return { x: (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0), up: k.has('Space') || k.has('KeyW') || k.has('ArrowUp'), down: k.has('KeyS') || k.has('ArrowDown') };
  }
  /** Un impulso de las piernas hacia ese lado, sumado a lo que lleve, sin pasar de top */
  thrust(dir: number, v: number, top: number) {
    const was = this.vx * dir;
    if (this.heavy) { this.surge = { dir, v, top, t: 0 }; return; }
    this.vx = dir * Math.max(was, Math.min(top, was + v));
    this.lean.hit(dir * Math.max(0, this.vx * dir - was), 0.12);
  }
  /** Atraviesa los suelos finos durante s segundos */
  pass(s: number) { this.dropT = Math.max(this.dropT, s); }
  /** Lo que le queda para correr y pegar (solo el jugador; un ghoul no se cansa así) */
  readonly stamina = new Stamina();
  /** La vida (solo la del jugador) */
  readonly health = new Health();
  /** Lo que le queda al jetpack */
  readonly fuel = new Tank(JET_FUEL);
  /** Lo rápido que anda y lo fuerte que salta, respecto al personaje */
  pace = 1;
  spring = 1;
  /** Pesa y le cuesta: las piernas cogen fuerza poco a poco, y echa el cuerpo antes de moverse (el ghoul) */
  heavy = false;
  private force = 0;
  /** ...y antes de arrancar desde parado carga el peso (0..1) */
  gather = 0;
  private braceT = 0;
  private surge = { dir: 1, v: 0, top: 0, t: 1 };     // empujón suyo a medias: la pierna tarda en darlo
  /** px/s a los que se agacha y se levanta */
  bendSpeed = 220;
  private stale = new Set<string>();   // teclas que ya estaban pulsadas al levantarse: no valen para saltar ni agacharse hasta soltarlas
  private recover = 0;                 // acaba de levantarse: s que faltan para tener todo el control
  slam = 0;                            // se acaba de estampar contra una pared, a esta velocidad (lo lee y lo borra quien lo empujó)
  private hit = 0;                     // este fotograma se ha dado un golpe que lo tumba: hacia qué lado iba (0 = no)
  private knockHit = 0;
  private impact = 0;                  // velocidad de caída sin el tope: lo fuerte que sería el golpe
  private downT = 0;                   // s que lleva tumbado
  private body: { x: number; y: number; calm: boolean } | null = null;   // el cuerpo tumbado (lo dice character.ts)
  // Movimiento físico: el cuerpo tiene peso y equilibrio, y se notan al moverse
  readonly lean = new Balance();
  private com = 0;                     // peso fuera de sitio (lo dice el cuerpo, flesh.ts)
  private twist = 0;                   // lo que lo hace girar el aire (ídem)
  private jolt = 0;                    // recién aterrizado de golpe: s que las piernas aún están amortiguando
  private saved = 0;                   // recién aterrizado sin llegar a batacazo: s en los que se tambalea, pero no se cae
  private prevCrouch = 0;
  get pitch() { return this.lean.angle; }
  private airT = 0;                    // s en el aire
  private jumped = false;              // está en el aire por un salto (no por un bache)
  private offX = 0;                    // lo que falta por ver de un salto de la caja en el aire (se desvanece)
  private offY = 0;
  private lifted = 0;                  // encogido en el aire: lo que han subido los pies (la cámara no lo sigue)
  private feetShift = 0;                   // lo que ha movido los pies el encogerse y estirarse, desde siempre (el dibujo lo descuenta)
  private spawned = false;
  private visual: BodyState = { x: 0, y: 0, vx: 0, vy: 0, onGround: false, facing: 1, crouch: 0, run: false, stumble: 0, pitch: 0 };

  /** Cuánto se tambalea, según lo inclinado que vaya (0 = nada, 1 = a tope) */
  private stumbleWeight() {
    return this.onGround ? Math.min(1, Math.max(0, (Math.abs(this.lean.angle) - FEEL_STAGGER) / 0.4)) : 0;
  }

  /**
   * Lo que ve el dibujo: la misma caja, pero con la parte de píxel que aún no se ha movido. Así el personaje se
   * desliza suave aunque la caja salte de píxel en píxel. La colisión no usa esto nunca.
   */
  knockT = 0; knockVx = 0; knockVy = 0; knockId = 0;   // tumbado (ragdoll): tiempo que le queda y golpe con el que cayó
  get knocked() { return this.knockT > 0; }
  // Levantarse deprisa: en cuanto toca suelo, si lo pides con las teclas
  private scrT = 0;                    // s que lleva en ello (0 = no)
  private scrWait = 0;                 // s que aún tiene que pasar en el suelo antes de poder
  private bvx = 0;                     // a lo que va el cuerpo tumbado, de lado (px/s)
  private dtWas = 1 / 60;
  /** Levantándose deprisa: ya va hacia donde pulsas, pero aún no está de pie. Un golpe lo vuelve a tirar */
  get scrambling() { return this.scrT > 0; }
  private hurtT = 0; private hurtAge = 0;      // s desde el último golpe en los que las teclas pesan más, y s que lleva tambaleándose
  /** Tumbado, pide levantarse */
  private asks() { const w = this.want; return this.keyboard && this.held && (w.up || w.x !== 0); }
  private held = true;
  private pinT = 0;                    // s que le quedan con algo encima, si no lo renuevan
  /** ¿Tiene a alguien apoyado encima? Se mueve con lo que le dé el cuerpo (under.ts) */
  get pinned() { return this.pinT > 0 && this.knockT > 0; }
  /** El choque lo tira de espaldas hacia ese lado, con la velocidad que lleve */
  topple(side: number) { if (!this.knocked) { this.facing = -side; this.knockDown(Math.max(60, this.vy)); } }
  /** Alguien se está apoyando en él, en este fotograma */
  bear() { this.pinT = 0.12; }
  /** Va donde lo lleva otra cosa (el ghoul, encima de alguien): aquí no se mueve solo */
  carry(x: number, y: number) { this.x = Math.round(x); this.y = Math.round(y); this.remX = this.remY = this.offX = this.offY = this.vx = this.vy = 0; this.onGround = true; this.airT = this.impact = 0; this.lean.reset(); }
  /** Colgado de las manos: va donde lo llevan ellas, en el aire (el ghoul, trepando) */
  hang(x: number, y: number, vx: number, vy: number) { this.carry(x, y); this.remX = x - this.x; this.remY = y - this.y; this.vx = vx; this.vy = vy; this.onGround = false; this.jumped = true; }
  /** Se agacha un momento, sin tecla (para pegar a quien está en el suelo) */
  stoop(s: number) { this.stoopT = s; }
  private stoopT = 0;
  /** Ya no tiene nada encima */
  freed() { if (this.knockT > 0 && this.pinT > 0) { this.pinT = 0; this.scrWait = 0; this.knockT = RAGDOLL_GETUP + 0.25; } }

  view(): BodyState {
    const v = this.visual;
    v.x = this.x + this.remX + this.offX; v.y = this.y + this.remY + this.offY; v.vx = this.vx; v.vy = this.vy;
    v.onGround = this.onGround || this.skimming; v.facing = this.facing; v.crouch = this.crouch; v.run = this.running;
    v.stumble = this.stumbleWeight(); v.load = this.loadT > 0 ? 1 : 0;
    v.tired = this.keyboard && this.stamina.spent;
    v.jet = this.jetting ? 1 : 0; v.jetX = this.jetX;
    v.pitch = this.lean.angle; v.spin = this.lean.vel;
    v.wild = this.onGround || this.jetting ? 0 : this.lean.lost;
    v.fight = this.onGround ? 0 : this.lean.fight; v.steer = this.lean.steer;
    v.shift = this.feetShift;
    if (this.body) { v.x = this.body.x; v.y = this.body.y + 6; }
    v.pin = this.pinned; v.ask = this.pinned ? this.want : undefined; v.scramble = this.scrT > 0; v.plea = this.keyboard && this.held && (this.knockT > 0 && !this.pinned || this.scrT > 0) ? this.want.x : 0;
    v.knock = this.knockT > RAGDOLL_GETUP ? { id: this.knockId, t: this.knockT, vx: this.knockVx, vy: this.knockVy, hit: this.knockHit } : null;
    return v;
  }

  /** Un bache al andar: unos instantes en el aire con el suelo ahí mismo. Para el dibujo sigue pisando (si no, las piernas
   *  pasan a la pose de caer y vuelven en unos fotogramas) */
  private get skimming() {
    if (this.onGround || this.jumped || this.jetting || this.airT > 0.12 || this.knocked) return false;
    for (let d = 1; d <= 12; d++) if (this.collides(this.x, this.y + d, this.height, 1)) return true;
    return false;
  }

  /** A qué altura mira la cámara: la de los pies, o la del cuerpo si está tumbado */
  get camY() { return this.body ? this.body.y + 12 : this.y + this.remY + this.offY + this.lifted; }

  /** Empujón de lado dado a esa altura del cuerpo (1 = la cabeza, 0 = el centro, -1 = los pies) */
  shove(dv: number, height: number) { this.vx += dv; this.lean.hit(dv, height); }

  /** Un golpe que lo descoloca: además del empujón, durante s segundos las piernas no frenan ni mandan bien */
  stagger(dv: number, height: number, s: number) { this.shove(dv, height); this.reel(s); }
  reel(s: number) { if (this.reelT <= 0) this.hurtAge = 0; this.hurtT = Math.max(this.hurtT, s + 0.35); this.reelT = Math.max(this.reelT, s); }
  private reelT = 0;
  /** Lo que le fallan las piernas ahora (0..1) */
  get reeling() { return Math.min(1, this.reelT / 0.3); }

  /** Impulso propio (un puñetazo): echa el cuerpo hacia delante, pero no suma velocidad a la que ya se lleva */
  lunge(dir: number, v: number) {
    this.vx = dir * Math.max(this.vx * dir, Math.min(v, this.vx * dir + v));
    this.lean.hit(dir * v, 0.25);
  }

  /** El cuerpo dice cuánto se ha ido su peso hacia un lado (px) y cuánto lo hace girar el aire */
  feelBody(com: number, twist: number) { this.com = com; this.twist = twist; }

  /** Levantándose: el control vuelve cuando el cuerpo está de pie de verdad (left = s que le quedan) */
  waitBody(left: number) {
    if (this.scrT > 0) { if (left <= 0) this.risen(); return; }
    if (this.knockT > 0 && this.knockT <= RAGDOLL_GETUP) this.knockT = Math.max(1e-4, Math.min(left, RAGDOLL_GETUP));
  }
  /** Tumbado: dónde está el cuerpo y si ya se ha parado. La cámara lo sigue y ahí se levantará */
  followBody(x: number, y: number, calm: boolean) {
    if (this.knockT <= RAGDOLL_GETUP) return;
    if (this.body) this.bvx += (clamp((x - this.body.x) / this.dtWas, -260, 260) - this.bvx) * 0.35;
    this.body = { x, y, calm };
  }

  constructor(private world: World, x: number, y: number, private keyboard = true) {
    this.x = Math.round(x);
    this.y = Math.round(y);
    if (!keyboard) return;
    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); this.stale.delete(e.code); });
    window.addEventListener('blur', () => { this.keys.clear(); this.stale.clear(); });
  }

  /** ¿El píxel (px, py) es roca? Se mira su centro. La losa no cuenta: es plataforma (ver platform). */
  private solid(px: number, py: number) {
    return isSolid(this.world.getTile(px + 0.5, py + 0.5));
  }

  /**
   * ¿El píxel (px, py) es la cara de arriba de una losa? Plataforma como en Terraria, pero solo su superficie:
   * frena los pies y nada más (ni cabeza ni costados). Como el interior de la losa no cuenta, nunca se puede quedar
   * metido dentro ni engancharse con su borde: se atraviesa desde abajo y de lado, y con S se baja a través de ella.
   */
  private platform(px: number, py: number) {
    if (this.dropT > 0) return false;
    // Se pisa su cara de arriba: encima, otra cosa (un escalón bajo la rejilla del suelo también tiene cara)
    const t = this.world.getTile(px + 0.5, py + 0.5);
    return isPlatform(t) && this.world.getTile(px + 0.5, py - 0.5) !== t;
  }

  /**
   * ¿La caja con los pies en (x, y) y altura h toca roca? Se mira todo su contorno, píxel a píxel.
   * Basta con el contorno porque la caja solo se mueve de 1 en 1 píxel desde un sitio libre:
   * nada puede llegar a su interior sin cruzar antes el borde.
   */
  /** plat: cuántas filas de abajo de la caja frenan en la losa (0 = la atraviesa; 1 = solo los pies, para caer y
   *  aterrizar; más = andando, para subir sus cuestas aunque suban más de un píxel por columna) */
  private collides(x: number, y: number, h = this.height, plat = 0): boolean {
    const l = x - PLAYER_WIDTH / 2, r = l + PLAYER_WIDTH - 1, t = y - h, b = y - 1;
    for (let px = l; px <= r; px++) {
      if (this.solid(px, t) || this.solid(px, b)) return true;
      for (let d = 0; d < plat; d++) if (this.platform(px, b - d)) return true;
    }
    for (let py = t + 1; py < b; py++) if (this.solid(l, py) || this.solid(r, py)) return true;
    return false;
  }

  /** La cara de arriba más alta de un escalón de metal bajo la caja en x, hasta PLAYER_LEDGE px por encima de los pies */
  private stairTop(x: number, y: number): number | null {
    const l = x - PLAYER_WIDTH / 2;
    let best: number | null = null;
    for (let px = l; px < l + PLAYER_WIDTH; px++) {
      for (let yy = y - PLAYER_LEDGE; yy < y; yy++) {
        if (this.world.getTile(px + 0.5, yy + 0.5) === Tile.Metal && this.world.getTile(px + 0.5, yy - 0.5) !== Tile.Metal) {
          if (best === null || yy < best) best = yy;
          break;
        }
      }
    }
    return best;
  }

  /** Igual, pero mirando toda la caja por dentro (solo al aparecer) */
  private overlapsFull(x: number, y: number, h: number): boolean {
    const l = x - PLAYER_WIDTH / 2;
    for (let py = y - h; py < y; py++) for (let px = l; px < l + PLAYER_WIDTH; px++) if (this.solid(px, py)) return true;
    return false;
  }

  /** Espacio libre sobre la cabeza en la columna x, medido desde los pies (Infinity si es mucho) */
  private headroom(x: number): number {
    const y0 = this.y - 20;
    if (this.solid(x, y0)) return Infinity;
    for (let d = 0; d <= 90; d += 2) if (this.solid(x, y0 - d)) return 20 + d;
    return Infinity;
  }


  /**
   * En el aire: con S se encoge como un ovillo (los pies suben hacia el cuerpo y la cabeza baja), y al soltarla se estira en
   * cuanto cabe de pie entero, aquí y un poco a cada lado, hacia donde haya sitio. Si no cabe, sigue encogido.
   */
  private tuck(want: boolean, rate: number) {
    const move = (d: number) => { this.y += d; this.lifted -= d; this.feetShift += d; };
    if (want) {
      const total = PLAYER_HEIGHT - PLAYER_CROUCH_MIN;
      for (let i = 0; i < rate && this.height > PLAYER_CROUCH_MIN; i++) {
        if ((this.height * PLAYER_TUCK_FEET) % total < PLAYER_TUCK_FEET) move(-1);
        this.height--;
      }
      return;
    }
    const grow = PLAYER_HEIGHT - this.height;
    if (grow <= 0) return;
    // Cuánto de lo que crece va hacia abajo: lo más parecido a deshacer lo que se encogió
    const sides = [0, 4, -4].filter((d) => d === 0 || !this.collides(this.x + d, this.y));
    const best = Math.round(grow * PLAYER_TUCK_FEET / (PLAYER_HEIGHT - PLAYER_CROUCH_MIN));
    let down = -1;
    for (let k = 0; k <= grow && down < 0; k++) for (const g of [best + k, best - k]) {
      if (g >= 0 && g <= grow && sides.every((d) => !this.collides(this.x + d, this.y + g, PLAYER_HEIGHT))) { down = g; break; }
    }
    if (down < 0) return;
    for (let i = 0, up = grow - down; i < rate && down + up > 0; i++) {
      const d = down >= up ? 1 : 0;
      if (this.collides(this.x, this.y + d, this.height + 1)) return;
      if (d) { move(1); down--; } else up--;
      this.height++;
    }
  }

  /** Altura del suelo en la columna x (solo para medir la pendiente, no mueve nada) */
  private groundY(x: number): number {
    let y = this.y - 14, n = 0;
    const g = (py: number) => this.solid(x, py) || this.platform(x, py);
    while (g(y) && n < 30) { y -= 1; n++; }
    for (let m = 0; m < 60 && !g(y); m++) y += 1;
    return y;
  }

  /** Lo alto que es el paso bajo que tiene justo delante (px; Infinity = no hay, o no se puede seguir por él) */
  private passage = Infinity;
  /** Mira hacia dir si el techo baja y hay que agacharse. Un hueco que no lleva a ningún sitio es una pared */
  private lookAhead(dir: number) {
    const hw = PLAYER_WIDTH / 2, W = PLAYER_WIDTH / 2, near = AUTO_CROUCH[0] + Math.abs(this.vx) * AUTO_CROUCH[1], far = near + AUTO_CROUCH[2];
    const floor: number[] = [], roof: number[] = [], stand = (x: number, y: number) => this.solid(x, y) || this.platform(x, y);
    let y = this.y, low = Infinity, from = 0;
    for (let d = 1 - PLAYER_WIDTH; d <= far; d += 2) {
      const x = this.x + dir * (hw + d);
      let n = 0;
      while (n <= PLAYER_LEDGE && this.solid(x, y - 1)) { y--; n++; }
      if (n > PLAYER_LEDGE) return Infinity;
      if (n === 0) for (; n < 6 && !stand(x, y); n++) y++;
      let h = PLAYER_CROUCH_MIN - 12;
      while (h < PLAYER_HEIGHT + 12 && !this.solid(x, y - h)) h += 2;
      if (this.solid(x, y - h + 1)) h--;
      floor.push(y); roof.push(h >= PLAYER_HEIGHT + 12 ? -Infinity : y - h + 1);
      if (d < 1) continue;
      // Lo que cabe con el cuerpo entero ahí: del suelo más alto al techo más bajo
      const room = Math.min(...floor.slice(-W - 1)) - Math.max(...roof.slice(-W - 1));
      if (room < PLAYER_CROUCH_MIN) return Infinity;
      if (room < PLAYER_HEIGHT - PLAYER_DUCK + 3 && d <= near) { low = Math.min(low, room); from ||= d; }
      if (from && d > from + AUTO_CROUCH[2]) break;
    }
    return low;
  }

  /** Lo más que baja la cabeza solo para pasar bajo un techo */
  private get duckMin() { return this.passage < Infinity ? Math.min(this.height, PLAYER_CROUCH_MIN) : this.height > PLAYER_CROUCH_HEIGHT ? Math.min(this.height, PLAYER_HEIGHT - PLAYER_DUCK) : Math.min(this.height, PLAYER_CROUCH_MIN); }

  /**
   * El paso de una columna hacia dir: cuánto sube (up) y con qué altura cabe (h), o null si hay una pared.
   * Prueba lo más parecido a seguir igual: primero sin subir, luego subiendo, y en cada caso agachando la cabeza si hace falta.
   */
  private step(dir: number): { up: number; h: number } | null {
    const nx = this.x + dir, down = this.vy >= 0;
    const plat = !down ? 0 : this.onGround ? PLAYER_STEP_UP + 1 : 1;   // subiendo (saltando a través de una losa) no se pisa
    // Escalera de metal: sus escalones son plataformas con contrahuella, que el pie atraviesa. Andando, si delante hay
    // la cara de arriba de un escalón a poca altura, se sube a ella
    if (this.onGround && down && this.dropT <= 0) {
      const top = this.stairTop(nx, this.y);
      if (top !== null && !this.collides(nx, top, this.height, plat)) return { up: this.y - top, h: this.height };
    }
    // En el aire también se perdona rozar una esquina con los pies, pero solo si es una esquina: encima hay sitio donde pisar
    const maxUp = this.onGround ? PLAYER_LEDGE : PLAYER_AIR_STEP, min = this.onGround ? this.duckMin : this.height;
    for (let up = 0; up <= maxUp; up++) {
      for (let h = this.height; h >= min; h--) {
        // (para subir hay que caber también en la columna de ahora)
        if (up > 0 && this.collides(this.x, this.y - up, h)) continue;
        if (this.collides(nx, this.y - up, h, plat)) {
          if (this.feetBlocked(nx, this.y - up, plat)) break;           // chocan los pies: bajar la cabeza no ayuda
          continue;
        }
        if (up > 0 && !this.onGround && !this.levelAhead(nx, this.y - up, dir)) return null;
        return { up, h };
      }
    }
    return null;
  }

  /** ¿Choca la parte de abajo de la caja (la que no cambia al agacharse)? */
  private feetBlocked(x: number, y: number, plat: number) { return this.collides(x, y, PLAYER_CROUCH_MIN, plat); }

  /** ¿Sigue más o menos llano unos píxeles más allá? (una esquina que se puede pisar, no una pared) */
  private levelAhead(x: number, y: number, dir: number) {
    const e = x + (dir > 0 ? PLAYER_WIDTH / 2 - 1 : -PLAYER_WIDTH / 2);
    return !this.solid(e + dir * 4, y - 9);
  }

  /** Mueve en horizontal píxel a píxel. Si hay pared, se para. */
  private moveX(amount: number) {
    this.remX += amount;
    let n = Math.trunc(this.remX);
    this.remX -= n;
    const dir = Math.sign(n);
    while (n !== 0) {
      const s = this.step(dir);
      if (!s) {
        // Cayendo deprisa, un golpe contra la pared lo tumba (con la cabeza, antes)
        if (!this.onGround && this.vy > 0) {
          const e = this.x + (dir > 0 ? PLAYER_WIDTH / 2 : -PLAYER_WIDTH / 2 - 1), top = this.y - this.height;
          let head = false;
          for (let py = top; py < top + 22 && !head; py++) head = this.solid(e, py);
          if (Math.hypot(this.vx, this.impact * (head ? RAGDOLL_HIT_HEAD : RAGDOLL_HIT_BODY)) >= RAGDOLL_HIT) { this.hit = dir; this.knockVx = this.vx; }
        }
        this.remX = 0;
        const v = this.vx;
        this.vx = 0;
        // Va lanzado de un empujón: se estampa, y de espaldas o de cara acaba en el suelo si iba deprisa
        if (this.reelT > 0 && this.onGround && Math.abs(v) > 90) {
          this.slam = v;
          if (Math.abs(v) > 150) { this.hit = dir; this.knockVx = v * 0.4; return; }
        }
        // El golpe lo para, rebota un poco y lo inclina según dónde le haya dado: abajo, de bruces; arriba, de espaldas
        const force = Math.min(1, (Math.abs(v) - 50) / 64);        // andando apenas se nota; a la carrera, entero
        if (this.hit === 0 && force > 0) {
          this.vx = -v * FEEL_BOUNCE * force * (this.onGround ? 1 : 0.5);
          const at = this.contact(dir);
          this.lean.hit(-v * force * (this.onGround ? 1 : 0.5), at < 0 ? at * 3 + 0.9 : 0.9);    // en la cabeza no más que contra una pared entera
        }
        return;
      }
      this.height = s.h;
      this.x += dir; this.y -= s.up;
      if (!this.onGround) this.offY += s.up;                      // (en el suelo ya lo suaviza el dibujo)
      // Un escalón frena los pies y el cuerpo sigue
      if (this.onGround && s.up > STUMBLE_STEP) { this.lean.hit(dir * s.up * 5, 1); this.vx *= 1 - s.up * 0.02; }
      n -= dir;
    }
  }

  /** A qué altura del cuerpo da la pared que tiene delante: -1 = en los pies, 1 = en la cabeza, 0 = por igual */
  private contact(dir: number) {
    const e = this.x + (dir > 0 ? PLAYER_WIDTH / 2 : -PLAYER_WIDTH / 2 - 1), h = this.height;
    let n = 0, sum = 0;
    for (let d = 1; d <= h; d++) if (this.solid(e, this.y - d)) { n++; sum += d; }
    return n ? (sum / n / h) * 2 - 1 : 0;
  }

  /** Lo que agarra el suelo que pisa */
  private grip() { return this.world.getTile(this.x + 0.5, this.y + 1.5) === Tile.Sand ? FEEL_SAND : 1; }

  /**
   * Movimiento físico, de lado: las piernas empujan con una fuerza limitada (target = a qué velocidad quiere ir). Torcido
   * o amortiguando un golpe empujan menos, cuesta abajo cuesta parar, y si se está cayendo da pasos hacia ahí.
   */
  private drive(dt: number, dirIn: number, target: number, ready: number, slope: number) {
    const v = this.vx, tilt = this.lean.angle;
    if (!this.onGround) {
      if (dirIn !== 0 && v * dirIn < Math.abs(target)) this.vx = dirIn * Math.min(Math.abs(target), v * dirIn + PLAYER_AIR_ACCEL * ready * dt);
      this.vx -= Math.sign(this.vx) * Math.min(Math.abs(this.vx), FEEL_DRAG * this.vx * this.vx * dt);
      return;
    }
    const steady = 1 - 0.6 * Math.min(1, Math.max(0, (Math.abs(tilt) - FEEL_STAGGER) / 0.5));
    let sure = steady * (1 - 0.68 * this.reeling);
    if (this.keyboard && this.hurtT > 0 && dirIn !== 0) sure = Math.max(HURT_LEGS, sure);      // (un golpe nunca te quita las piernas del todo)
    const legs = this.grip() * sure * ready * (1 - 0.6 * Math.min(1, this.jolt / 0.25));
    const down = slope * Math.sign(v);                           // > 0 = va cuesta abajo
    if (dirIn !== 0) target *= 1 + FEEL_DOWNHILL * Math.max(0, slope * dirIn);
    let a: number;
    if (dirIn !== 0 && v * dirIn >= 0 && Math.abs(v) <= Math.abs(target)) a = FEEL_ACCEL;
    else a = Math.max(60, (dirIn !== 0 && v * dirIn < 0 ? FEEL_TURN : FEEL_FRICTION) - FEEL_SLOPE * down);
    a *= legs * dt;
    if (this.heavy) {
      // La fuerza sube y baja con su tiempo, y para cambiar de rumbo tiene que pasar por cero: ni sale disparado ni frena en seco
      const want = clamp((target - v) / 32, -1, 1);
      this.force += (want - this.force) * (1 - Math.exp(-dt / 0.1));
      a *= Math.max(0, this.force * Math.sign(target - v)) * (dirIn !== 0 && v * dirIn >= 0 ? 0.62 : 0.85);
      const need = 0.15 + 0.13 * Math.min(1, Math.abs(target) / 120), still = Math.abs(v) < 14 && this.surge.t >= SURGE;
      if (dirIn !== 0 && still && this.braceT < need) { this.braceT += dt; a = 0; this.gather = Math.sin(Math.min(1, this.braceT / need) * Math.PI * 0.5); }
      else { this.gather *= Math.exp(-dt / 0.12); if (dirIn === 0 && still) this.braceT = Math.max(0, this.braceT - dt * 0.6); }
    }
    this.vx = v < target ? Math.min(target, v + a) : Math.max(target, v - a);
    if (Math.abs(tilt) > FEEL_STAGGER) this.vx += (tilt - Math.sign(tilt) * FEEL_STAGGER) * 520 * dt;
  }

  /** Cuánto sube el suelo por cada píxel en los próximos hacia dir (lo que notan los pies de la caja, no el centro) */
  private steepness(dir: number): number {
    const e = this.x + (dir > 0 ? PLAYER_WIDTH / 2 - 1 : -PLAYER_WIDTH / 2);
    const at = (x: number) => { let y = this.y; for (let i = 0; i < 40 && this.solid(x, y - 1); i++) y--; return y; };
    // Deprisa, si es un muro (sube de golpe) no se frena antes de llegar, se lo come
    if (Math.abs(this.vx) > 60) {
      for (let d = 1, last = this.y; d <= 8; d++) { const top = at(e + dir * d); if (last - top > PLAYER_LEDGE) return 0; last = top; }
    }
    return Math.max(0, this.y - at(e + dir * 8)) / 8;
  }

  /** Mueve en vertical píxel a píxel. Si choca, se para. */
  private moveY(amount: number) {
    this.remY += amount;
    let n = Math.trunc(this.remY);
    this.remY -= n;
    const dir = Math.sign(n);
    while (n !== 0) {
      if (this.collides(this.x, this.y + dir, this.height, dir > 0 ? 1 : 0)) {
        // Subiendo, si solo roza la esquina de un techo con la cabeza, se aparta un poco a un lado y sigue
        let slid = false;
        if (dir < 0) {
          for (let s = 1; s <= PLAYER_CORNER_NUDGE && !slid; s++) {
            for (const side of [1, -1]) {
              if (!this.collides(this.x + side * s, this.y) && !this.collides(this.x + side * s, this.y + dir)) { this.x += side * s; this.offX -= side * s; slid = true; break; }
            }
          }
        }
        if (!slid) { this.vy = 0; this.remY = 0; return; }
      }
      this.y += dir;
      n -= dir;
    }
  }

  /**
   * Coloca la caja de pie sobre el suelo. Espera a que el terreno de alrededor esté generado (lo que no está
   * generado cuenta como roca, y si no se esperase aparecería en el aire). Aquí se mira toda la caja, no solo el borde.
   */
  private spawn(): boolean {
    for (const [dx, dy] of [[0, -120], [0, 0], [0, 120]]) if (!this.world.isLoaded(this.x + dx, this.y + dy)) return false;
    for (let i = 0; i < 400 && this.overlapsFull(this.x, this.y, this.height); i++) this.y -= 1;   // si está dentro de roca, sube
    for (let i = 0; i < 200 && !this.collides(this.x, this.y + 1); i++) this.y += 1;               // y baja hasta pisar suelo
    this.onGround = this.collides(this.x, this.y + 1);
    return true;
  }

  /**
   * Aparece en (x, y): en el sitio libre más cercano donde quepa de pie y, si queda en el aire, en el suelo de debajo.
   * Si no hay sitio cerca devuelve false, y si el suelo aún no está generado, el punto que hay que cargar para seguir
   * buscándolo; en los dos casos no se mueve
   */
  teleport(x: number, y: number): boolean | { x: number; y: number } {
    const cx = Math.round(x), cy = Math.round(y + PLAYER_HEIGHT / 2), H = PLAYER_HEIGHT, STEP = 6;
    const free = (px: number, py: number) => !this.collides(px, py, H) && !this.overlapsFull(px, py, H);
    let to: { x: number; y: number } | null = null;
    for (let r = 0; r <= 100 && !to; r++) {                    // en cuadrados cada vez más grandes; en cada uno, el más cercano
      let best = Infinity;
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j += Math.abs(i) === r ? 1 : Math.max(1, 2 * r)) {
        const d = i * i + j * j;
        if (d < best && free(cx + i * STEP, cy + j * STEP)) { best = d; to = { x: cx + i * STEP, y: cy + j * STEP }; }
      }
    }
    if (!to) return false;
    const half = PLAYER_WIDTH / 2 + 1, loaded = (py: number) => this.world.isLoaded(to!.x - half, py) && this.world.isLoaded(to!.x + half, py);
    while (loaded(to.y + 2) && !this.collides(to.x, to.y + 1, H)) to.y++;
    if (!loaded(to.y + 2)) return { x: to.x, y: to.y - H / 2 };
    this.x = to.x; this.y = to.y; this.height = H; this.crouch = 0;
    this.vx = this.vy = this.remX = this.remY = this.offX = this.offY = 0;
    this.knockT = this.downT = this.recover = this.impact = this.airT = this.dropT = this.loadT = this.saved = 0;
    this.scrT = this.hurtT = 0;
    this.com = this.twist = this.jolt = this.slope = this.jetPower = this.hit = this.lifted = this.pinT = this.reelT = this.slam = 0;
    this.body = null; this.lean.reset();
    this.running = this.jetting = this.jetReady = this.jumped = false;
    if (this.keyboard) this.stale = new Set(this.keys);
    this.onGround = this.collides(this.x, this.y + 1);
    this.spawned = true;
    return true;
  }

  /** ¿Ha caído solo sobre un canto o en una ladera muy empinada? Devuelve a qué lado está la roca (-1, 1) o 0 si pisa bien */
  private badFooting(): number {
    const l = this.x - PLAYER_WIDTH / 2;
    let n = 0, at = 0;
    for (let i = 0; i < PLAYER_WIDTH; i++) {
      for (let d = 0; d < 6; d++) if (this.solid(l + i, this.y + d) || this.platform(l + i, this.y + d)) { n++; at += i - (PLAYER_WIDTH - 1) / 2; break; }
    }
    return n < PLAYER_WIDTH / 2 ? Math.sign(at) : 0;
  }

  /** Cae tumbado: desde aquí manda el cuerpo (ragdoll). hit = se ha dado en el aire contra algo a ese lado (0 = contra el suelo) */
  private knockDown(fallSpeed: number, hit = 0) {
    this.knockHit = hit;
    this.impact = 0;
    this.knockT = RAGDOLL_TIME + RAGDOLL_GETUP; this.knockVy = fallSpeed; this.knockVx = this.vx; this.knockId++;
    this.vx = this.vy = this.remX = this.remY = this.offX = this.offY = 0;
    this.downT = 0; this.body = null;
    this.running = this.jetting = this.jetReady = false; this.jetPower = 0;
    this.lean.reset(); this.com = this.twist = this.jolt = 0;
    this.scrT = 0; this.bvx = this.knockVx * 0.5; this.scrWait = fallSpeed >= RAGDOLL_EDGE_VY || hit ? SCRAMBLE_WAIT_HARD : SCRAMBLE_WAIT;
  }

  /** Se va al suelo de bruces hacia ese lado, y se queda tirado unos `down` segundos */
  fall(side: number, down: number) {
    this.vx += side * 50;
    this.knockDown(Math.max(60, this.vy));
    this.knockT = down + RAGDOLL_GETUP;
  }

  /** Se muere: se desploma donde está y se queda tirado */
  die() { if (this.knockT <= RAGDOLL_GETUP) this.fall(Math.sign(this.vx) || this.facing, 1); }

  /** Tumbado: espera a que el cuerpo se pare, se coloca donde ha quedado y se levanta. Las teclas no cuentan */
  private updateDown(dt: number) {
    if (this.pinT > 0) { this.pinT -= dt; this.downT = 0; this.knockT = RAGDOLL_GETUP + 0.1; return; }
    if (this.health.dead) { this.knockT = Math.max(this.knockT, RAGDOLL_GETUP + 0.1); return; }      // (ya no se levanta)
    const was = this.knockT;
    this.downT += dt;
    if (this.keyboard && this.rush(dt)) return;
    this.knockT = Math.max(0, was - dt);
    if (was > RAGDOLL_GETUP && this.knockT <= RAGDOLL_GETUP) {
      if (this.body && !this.body.calm && this.downT < RAGDOLL_MAX) { this.knockT = RAGDOLL_GETUP + 0.15; return; }   // aún rueda
      // Sin sitio donde ponerse (aún en el aire): sigue cayendo
      if (this.body && !this.settle(this.body.x, this.body.y) && !(this.downT > LOST && this.crawlOut(this.body.x, this.body.y)) && this.downT < RAGDOLL_MAX * 1.5) { this.knockT = RAGDOLL_GETUP + 0.15; return; }
      this.body = null;
      this.onGround = true;
    }
    if (this.knockT <= 0) {
      this.recover = RAGDOLL_RECOVER;
      if (this.keyboard) this.stale = new Set(this.keys);
    }
  }

  /** ¿Toca el suelo y lo está pidiendo? Se pone en marcha ya, con la velocidad que lleve */
  private rush(dt: number) {
    const b = this.body;
    if (b) {
      let near = b.calm;
      for (let d = -4; d <= 24 && !near; d++) near = this.solid(b.x, b.y + d) || this.platform(b.x, b.y + d);
      if (!near) return false;
      this.scrWait -= dt;
    }
    if (!this.asks() || this.scrWait > 0) return false;
    if (b && !this.settle(b.x, b.y) && !this.crawlOut(b.x, b.y)) return false;
    if (b) { this.offX = b.x - this.x; this.offY = 0; while (this.height > PLAYER_CROUCH_FULL) this.height--; this.crouch = 1; this.vx = this.bvx; this.vy = 0; }
    this.body = null; this.onGround = true; this.knockT = 0; this.scrT = 1e-4; this.impact = this.airT = this.recover = this.reelT = 0; this.jumped = false;
    return true;
  }

  /** De pie otra vez, y con el mando entero */
  private risen() {
    this.scrT = 0; this.stoopT = 0;
    for (const k of ['Space', 'KeyW', 'ArrowUp']) if (this.keys.has(k)) this.stale.add(k);      // (para saltar hay que volver a pulsar)
  }

  /** Coloca la caja en el sitio libre más cercano al cuerpo (bx, by), con suelo debajo y sin roca en medio */
  private settle(bx: number, by: number): boolean {
    const cx = Math.round(bx), cy = Math.round(by);
    let best = Infinity, sx = this.x, sy = this.y, sh = this.height;
    for (let d = 0; d <= 60 && d < best; d++) for (const side of d ? [1, -1] : [1]) {
      const x = cx + d * side;
      // El suelo de la caja entera en esa columna, buscándolo desde un poco por encima del cuerpo
      for (let y = cy - 24; y <= cy + 48; y++) {
        if (!this.collides(x, y + 1, PLAYER_CROUCH_FULL, 1) || this.overlapsFull(x, y, PLAYER_CROUCH_FULL)) continue;
        const cost = d + Math.abs(y - cy - 6) * 0.5;
        if (cost < best && this.sees(cx, cy, x, y - 20)) { best = cost; sx = x; sy = y; sh = PLAYER_CROUCH_FULL; }
      }
    }
    if (best === Infinity) return false;
    this.stand(sx, sy, sh);
    return true;
  }

  /** Se pone ahí, tan estirado como quepa */
  private stand(x: number, y: number, h: number) {
    this.x = x; this.y = y; this.height = h;
    while (this.height < PLAYER_HEIGHT && !this.collides(this.x, this.y, this.height + 1)) this.height++;
    this.crouch = Math.min(1, (PLAYER_HEIGHT - this.height) / (PLAYER_HEIGHT - PLAYER_CROUCH_FULL));
    this.remX = this.remY = 0;
  }


  /**
   * En un rincón desde el que no se ve ningún sitio bueno: el más cercano al que se llega sin atravesar nada, aunque haya que
   * rodear una esquina o quedarse más encogido
   */
  private crawlOut(bx: number, by: number): boolean {
    const S = 2, R = 60, W = R * 2 + 1, seen = new Uint8Array(W * W), q: number[] = [];
    const add = (i: number, j: number) => {
      if (i < 0 || j < 0 || i >= W || j >= W || seen[j * W + i]) return;
      seen[j * W + i] = 1;
      if (!this.solid(cx + (i - R) * S, cy + (j - R) * S)) q.push(i, j);
    };
    const cx = Math.round(bx), cy = Math.round(by);
    for (let r = 0; r <= 6 && !q.length; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) add(R + i, R + j);      // (la cadera puede estar algo hundida)
    for (let n = 0; n < q.length; n += 2) {
      const i = q[n], j = q[n + 1], x = cx + (i - R) * S, y0 = cy + (j - R) * S;
      for (const h of [PLAYER_CROUCH_FULL, PLAYER_CROUCH_MIN]) for (let y = y0; y < y0 + S; y++) {
        if (!this.collides(x, y + 1, h, 1) || this.overlapsFull(x, y, h) || this.collides(x, y, h)) continue;
        this.stand(x, y, h);
        return true;
      }
      add(i - 1, j); add(i + 1, j); add(i, j - 1); add(i, j + 1);
    }
    return false;
  }

  /** ¿Hay línea libre entre dos puntos? */
  private sees(x0: number, y0: number, x1: number, y1: number) {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2);
    for (let i = 1; i <= n; i++) if (this.solid(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n)) return false;
    return true;
  }

  private leapt = false;               // está en el aire por un salto suyo, sin jetpack
  /** Va deprisa por su propio pie: corriendo, o a saltos (cada uno da impulso: encadenados van tan rápido como correr, y saldrían gratis) */
  private get rushing() {
    const v = Math.abs(this.vx), k = this.keys;
    if (this.steering === 0 || this.knocked) return false;
    return this.onGround ? (k.has('ShiftLeft') || k.has('ShiftRight')) && v > PLAYER_SPEED * 0.9 : this.leapt && v > PLAYER_SPEED * 1.15;
  }

  update(dt: number, controlled: boolean) {
    if (!this.spawned) { this.spawned = this.spawn(); if (!this.spawned) return; }
    dt = Math.min(dt, 1 / 30);
    this.dtWas = dt; this.held = controlled; this.hurtT = Math.max(0, this.hurtT - dt); this.hurtAge += dt;
    this.fuel.update(dt, this.jetting);
    if (this.keyboard) this.stamina.update(dt, controlled && this.rushing, !this.pinned && Math.abs(this.vx) < 8);
    if (this.scrT > 0) { if ((this.scrT += dt) > 1) this.risen(); else if (this.scrT < SCRAMBLE_LOW + SCRAMBLE_RISE * 0.5) this.stoopT = 0.02; }
    if (this.knockT > 0) { this.updateDown(dt); return; }
    const fade = Math.exp(-dt / 0.05);
    this.offX *= fade; this.offY *= fade;
    if (this.onGround) this.lifted *= fade;
    this.recover = Math.max(0, this.recover - dt); this.reelT = Math.max(0, this.reelT - dt);
    const k = this.keys;
    const dirIn = controlled ? ((k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0)) : 0;
    const on = (c: string) => k.has(c) && !this.stale.has(c);
    const jumpIn = controlled && (on('Space') || on('KeyW') || on('ArrowUp'));
    this.dropT = Math.max(0, this.dropT - dt);

    // Agacharse: solo, al ir hacia un hueco bajo (passage), o con S (mientras se mantiene). Al soltarla se levanta solo hasta donde quepa: bajo un techo bajo se
    // queda tan agachado como haga falta. Encoger nunca choca; crecer va píxel a píxel y solo si la fila de arriba está libre.
    this.stoopT -= dt;
    const wantCrouch = controlled && (on('KeyS') || on('ArrowDown') || this.stoopT > 0 && this.onGround);
    // Sobre un suelo fino, un toque de S (pulsar y soltar) lo atraviesa hacia abajo; mantenerla es agacharse. A un ghoul se lo dice su cabeza (sift)
    const downKey = controlled && (on('KeyS') || on('ArrowDown')), tap = !downKey && this.pressT > 0 && this.pressT <= PLATFORM_TAP;
    this.pressT = !downKey || !this.onGround ? 0 : this.pressT > 0 || !this.downWas ? this.pressT + dt : 0;      // (vale si se pulsa ya en el suelo)
    this.downWas = downKey;
    if ((this.keyboard ? tap : wantCrouch && this.sift) && this.stoopT <= 0 && this.onGround && this.dropT <= 0) {
      const hw = PLAYER_WIDTH / 2;
      let plat = false, rock = false;
      for (let px = this.x - hw; px < this.x + hw; px++) {
        const t = this.world.getTile(px + 0.5, this.y + 0.5);
        if (isPlatform(t)) plat = true; else if (isSolid(t)) rock = true;
      }
      if (plat && !rock) { this.dropT = PLATFORM_DROP_TIME; this.onGround = false; }
    }
    // Sin S, se levanta solo si cabe de pie del todo, aquí y un poco a cada lado: bajo un techo irregular no sube y baja la
    // cabeza a cada paso, sigue agachado hasta salir de él. (Un lado que es pared no cuenta: por ahí no se va a ir)
    const fitsAt = (d: number) => !this.collides(this.x + d, this.y, PLAYER_HEIGHT) || (d !== 0 && this.collides(this.x + d, this.y));
    const fitsStanding = this.height >= PLAYER_HEIGHT || (fitsAt(0) && fitsAt(4) && fitsAt(-4));
    // Solo ha bajado la cabeza bajo un saliente (ver step): no va agachado ni lento, y la sube cuando cabe
    const ducked = !wantCrouch && this.height >= PLAYER_HEIGHT - PLAYER_DUCK;
    // Agachado adaptativo: lo normal (PLAYER_CROUCH_HEIGHT) en espacio abierto; si el techo de aquí o el de justo
    // delante es más bajo, baja lo que haga falta (hasta PLAYER_CROUCH_MIN)
    this.passage = this.keyboard && this.onGround && dirIn !== 0 ? this.lookAhead(dirIn) : Infinity;
    let goal = PLAYER_HEIGHT;
    if (this.passage < Infinity && !wantCrouch) {
      goal = Math.max(PLAYER_CROUCH_MIN, Math.min(PLAYER_CROUCH_HEIGHT, Math.floor(this.passage) - 2));
      if (goal > this.height && goal < this.height + 7) goal = this.height;       // (no sube y baja con cada bulto del techo)
    }
    else if (ducked) goal = fitsStanding ? PLAYER_HEIGHT : this.height;
    else if (wantCrouch || !fitsStanding) {
      const hw = PLAYER_WIDTH / 2, fwd = dirIn !== 0 ? dirIn : this.facing;
      const room = Math.min(this.headroom(this.x - hw), this.headroom(this.x), this.headroom(this.x + hw - 1),
        this.headroom(this.x + fwd * (hw + 3)), this.headroom(this.x + fwd * (hw + 9)));
      goal = Math.max(PLAYER_CROUCH_MIN, Math.min(PLAYER_CROUCH_HEIGHT, Math.floor(room) - 2));
    }
    const rate = Math.max(1, Math.round(this.bendSpeed * dt));
    // (un bache al andar no cuenta como estar en el aire)
    if (!this.onGround && (this.jumped || this.jetting || this.airT > 0.12)) this.tuck(wantCrouch, rate);
    else for (let i = 0; i < rate; i++) {
      if (this.height > goal) this.height--;
      else if (this.height < goal && !this.collides(this.x, this.y, this.height + 1)) this.height++;
      else break;
    }
    this.crouch = Math.min(1, (PLAYER_HEIGHT - this.height) / (PLAYER_HEIGHT - PLAYER_CROUCH_FULL));

    // En cuestas se anda más despacio
    if (this.onGround) {
      const sl = (this.groundY(this.x + 8) - this.groundY(this.x - 8)) / 16;
      this.slope += (Math.max(-2, Math.min(2, sl)) - this.slope) * (1 - Math.exp(-dt / 0.06));
    }
    // Solo cuesta arriba (en la dirección en la que va) frena y quita el correr; cuesta abajo no cuesta nada
    const moveDir = dirIn !== 0 ? dirIn : Math.sign(this.vx);
    const uphill = Math.max(0, -this.slope * moveDir);
    const slopeSpeed = Math.max(SLOPE_SPEED_MIN, 1 - uphill * SLOPE_SLOWDOWN);

    // Tropezando: no corre, apenas controla y no salta hasta recuperarse
    const stumbling = this.scrT > 0 || (this.stumbleWeight() > 0.6 || this.reelT > 0.2) && !(this.keyboard && this.hurtT > 0 && this.hurtAge > 0.15);

    // Correr: shift mientras se anda, sin ir agachado. En el aire se conserva lo que se llevaba al saltar.
    if (this.onGround) this.running = !stumbling && dirIn !== 0 && (k.has('ShiftLeft') || k.has('ShiftRight')) && !this.stamina.spent && (ducked || this.crouch < 0.3) && uphill < RUN_MAX_SLOPE;

    // Horizontal
    const tired = this.keyboard && this.stamina.spent;
    const target = dirIn * PLAYER_SPEED * this.pace * (tired && this.onGround ? STAMINA.tired : 1) * (this.running ? RUN_SPEED_MULT : 1) * slopeSpeed * (1 - (1 - PLAYER_CROUCH_SPEED) * (ducked ? 0 : this.crouch));
    const ready = 1 - this.recover / RAGDOLL_RECOVER;            // recién levantado, arranca suave
    const v0 = this.vx;
    this.drive(dt, dirIn, target, ready, this.slope);
    const Q = this.surge;
    if (Q.t < SURGE) {
      const k = Math.min(dt, SURGE - Q.t) / SURGE; Q.t += dt;
      const go = this.vx * Q.dir;
      this.vx = Q.dir * Math.max(go, Math.min(Q.top, go + Q.v * k));
    }
    let feet = (this.vx - v0) / dt;                            // lo que han acelerado los pies: el cuerpo se queda atrás
    if (dirIn !== 0 && (!this.heavy || !this.onGround || this.vx * dirIn > -18)) this.facing = dirIn;      // (lo que pesa frena antes de darse la vuelta)

    this.steering = dirIn;
    this.turnT = this.facing !== this.wasFacing ? 0.35 : Math.max(0, this.turnT - dt);
    this.wasFacing = this.facing;

    // En una pared muy empinada se trepa despacio: la velocidad de subida tiene tope (si no, cada píxel de lado lo lanzaba hacia arriba)
    if (this.onGround && this.vx !== 0) {
      const st = this.steepness(Math.sign(this.vx)), cap = st > 0 ? PLAYER_CLIMB_SPEED / st : Infinity;
      if (Math.abs(this.vx) > cap) this.vx = Math.sign(this.vx) * Math.max(cap, 8.5);
    }
    // Pegado a una pared y empujando: quieto. (Sin esto la velocidad crecía y se borraba sin parar, y el cuerpo temblaba)
    const push = Math.sign(this.vx);
    if (push !== 0 && Math.abs(this.vx) < PLAYER_SPEED * 0.6 && !this.step(push)) { this.vx = 0; if (this.remX * push > 0) this.remX = 0; }

    const wasGround = this.onGround;
    this.moveX(this.vx * dt);
    if (this.hit !== 0) { const side = this.hit; this.hit = 0; this.vx = this.knockVx; this.knockDown(this.vy, side); return; }

    // Salto: solo desde el suelo y con sitio sobre la cabeza. Agachado también (en un túnel no hay sitio)
    let jumped = false;
    const canJump = (jumpIn || this.loadT > 0) && !stumbling && this.onGround && !this.collides(this.x, this.y - JUMP_MIN_HEADROOM);
    // Antes de despegar flexiona las piernas un instante (corriendo, menos: ya lleva impulso)
    this.loadT = canJump ? this.loadT + dt : 0;
    if (canJump && this.loadT > FEEL_JUMP_LOAD * (tired ? 2 : 1 - 0.4 * Math.min(1, Math.abs(this.vx) / 110))) {
      this.loadT = 0;
      this.vy = -JUMP_SPEED * this.spring * (tired ? STAMINA.jump : 1);      // (sin aliento, un saltito)
      this.remY = 0;
      jumped = this.jumped = this.leapt = true;
      if (dirIn !== 0) {
        const v = this.vx * dirIn;
        this.vx = dirIn * Math.max(v, tired ? Math.min(PLAYER_SPEED, v + 25) : Math.min(FEEL_JUMP_MAX, v + FEEL_JUMP_RUNUP));
        this.lean.hit(dirIn * 6, 1);
      }
    }

    // Bajadas: se queda pegado al suelo bajando píxel a píxel (si en STEP_DOWN no hay suelo, empieza a caer)
    if (wasGround && !jumped && this.vy >= 0 && !this.collides(this.x, this.y + 1, this.height, 1)) {
      let d = 1;
      while (d <= PLAYER_STEP_DOWN && !this.collides(this.x, this.y + d, this.height, 1)) d++;
      if (d <= PLAYER_STEP_DOWN) this.y += d - 1;
    }

    // Jetpack: en el aire, una pulsación nueva de W lo enciende (la del salto no cuenta: hay que soltarla y volver a
    // pulsar). Mientras se mantiene empuja hacia arriba y hacia el lado que se pulse.
    if (this.onGround || jumped) { this.jetReady = false; this.jetting = false; }
    else if (!jumpIn) { this.jetReady = true; this.jetting = false; }
    else if (this.fuel.empty) this.jetReady = this.jetting = false;      // (seco: se apaga, y luego hay que volver a pulsar)
    else if (this.jetReady && controlled) this.jetting = true;
    // El motor arranca suave (sin tirón) y se apaga al momento
    this.jetPower = this.jetting ? Math.min(1, this.jetPower + dt / JET_SPOOL) : 0;
    if (this.jetting) {
      this.leapt = false;
      const pw = this.jetPower;
      // Arriba: si cae, frena con mucha más fuerza (así remonta enseguida). Nunca pasa de la velocidad máxima subiendo
      const up = (JET_ACCEL + (this.vy > 0 ? JET_BRAKE : 0)) * pw;
      if (this.vy > -JET_MAX_RISE) this.vy = Math.max(-JET_MAX_RISE, this.vy - up * dt);
      // De lado: el motor va en la espalda, empuja hacia donde apunta el cuerpo, así que para ir de lado hay que inclinarse
      const a = Math.max(-1, Math.min(1, this.lean.angle / FEEL_JET_LEAN)), s = Math.sign(a);
      if (a !== 0 && this.vx * s < JET_MAX_SIDE) this.vx = s * Math.min(JET_MAX_SIDE, this.vx * s + JET_SIDE_ACCEL * 1.3 * Math.abs(a) * pw * dt);
      this.jetX = dirIn;
    }

    // Vertical
    // El aire frena la caída: encogido cae más rápido y atravesado más lento. El golpe cuenta la altura de verdad
    const top = MAX_FALL_SPEED * (1 + 0.15 * this.crouch - 0.2 * Math.abs(Math.sin(this.lean.angle)));
    this.impact = this.vy <= 0 || this.jetting ? Math.max(0, this.vy + GRAVITY * dt) : Math.sqrt(this.impact ** 2 + 2 * GRAVITY * this.vy * dt);
    // Bajando de un salto cae con más peso que subiendo (la altura del golpe es la misma)
    const heavy = this.jumped && this.vy > 0 && !this.jetting ? FEEL_JUMP_HEAVY : 1;
    this.vy += GRAVITY * heavy * (this.vy > 0 ? 1 - (this.vy / top) ** 2 : 1) * dt;
    const fallSpeed = this.vy;
    this.moveY(this.vy * dt);
    this.onGround = this.vy >= 0 && this.collides(this.x, this.y + 1, this.height, 1);
    if (this.onGround) { this.vy = 0; this.remY = 0; this.airT = 0; this.jumped = false; } else this.airT += dt;

    this.jolt = Math.max(0, this.jolt - dt);
    // Encogerse en el aire acelera el giro que se lleve (como un patinador) y estirarse lo frena
    if (!this.onGround) this.lean.vel *= 1 + 0.8 * (this.crouch - this.prevCrouch);
    this.prevCrouch = this.crouch;
    // Al arrancar se echa hacia delante lo que hace falta para no irse de espaldas; a velocidad constante va casi recto
    if (this.vx === 0 && dirIn !== 0) feet = 0;               // empujando una pared: los pies no van a ningún lado
    if (dirIn !== 0 && this.vx * dirIn < 0) feet *= FEEL_TURN_LEAN;      // al darse la vuelta el peso se queda atrás, sin llegar a frenazo
    // Recién golpeado, plantarse contra donde se va lo endereza, en vez de quitarle los pies de debajo
    if (this.keyboard && this.hurtT > 0 && this.onGround && dirIn && dirIn * this.lean.angle < 0) { feet *= 0.25; this.lean.vel += dirIn * HURT_BRACE * Math.min(1, Math.abs(this.lean.angle) / 0.3) * dt; }
    const start = feet * this.vx > 0 ? feet / FEEL_BASE / FEEL_STIFF : 0;
    if (this.scrT > 0) this.lean.reset();
    else if (this.onGround) this.lean.ground(dt, feet, this.vx * FEEL_RUN_LEAN + start * 1.3 + (this.heavy ? 0.1 * clamp((target - this.vx) / 60, -1, 1) : 0), this.com, (1 - 0.35 * Math.min(1, this.jolt / 0.25)) * (1 - 0.3 * this.reeling), this.turnT > 0);
    else this.lean.air(dt, dirIn * (this.jetting ? FEEL_JET_LEAN : FEEL_AIR_LEAN), this.twist, this.impact, this.jetting, this.vy > 0 && this.collides(this.x, this.y + this.vy * 0.25));
    if (wasGround && !this.onGround && !jumped && !this.skimming) this.lean.hit(this.vx, 0.2);   // se acaba el suelo: los pies caen antes
    if (!wasGround && this.onGround) {
      // Aterrizar: los pies se paran y el cuerpo sigue; torcido, la caída lo tuerce más
      const hard = Math.min(1, this.impact / 600) * Math.min(1, Math.max(0, (this.impact - 120) / 120));   // un bache no cuenta
      this.lean.hit(this.vx, 0.45 * hard);
      this.lean.vel += Math.sin(this.lean.angle) * this.impact * FEEL_LAND_TWIST * Math.min(1, hard * 3);
      this.vx *= 1 - 0.45 * hard * hard;
      this.jolt = Math.max(0, this.impact - 260) / 1100;
      this.saved = 0.8;
      this.onLand?.(this.impact);
    }

    // Aterrizar demasiado fuerte lo tumba
    if (!wasGround && this.onGround) {
      if (this.impact >= RAGDOLL_EDGE_VY) {
        const side = this.badFooting();
        if (side !== 0) { this.knockDown(fallSpeed, side); return; }
      }
      if (this.impact >= RAGDOLL_FALL_VY) { this.knockDown(fallSpeed); return; }
    }
    // De una caída que no es batacazo se sale siempre de pie, aunque llegue torcido
    this.saved = Math.max(0, this.saved - dt);
    if (this.saved > 0 && this.onGround && Math.abs(this.lean.angle) > 0.85) {
      this.lean.angle -= (this.lean.angle - Math.sign(this.lean.angle) * 0.85) * (1 - Math.exp(-dt / 0.05));
      if (this.lean.vel * this.lean.angle > 0) this.lean.vel *= 0.5;
    } else if (this.onGround && Math.abs(this.lean.angle) > FEEL_FALL) { this.vx += Math.sign(this.lean.angle) * 60; this.knockDown(60); }
  }
}
