import { World } from '../world/world';
import { Tile, isSolid, isPlatform } from '../world/tiles';
import {
  PLAYER_SPEED, RUN_SPEED_MULT, RUN_MAX_SLOPE, PLAYER_ACCEL, PLAYER_AIR_ACCEL, PLAYER_FRICTION, GRAVITY, JUMP_SPEED, JUMP_HORIZONTAL, MAX_FALL_SPEED,
  PLAYER_WIDTH, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, PLAYER_CROUCH_MIN, PLAYER_CROUCH_SPEED, SLOPE_SLOWDOWN, SLOPE_SPEED_MIN, PLAYER_STEP_UP, PLATFORM_DROP_TIME, PLAYER_AIR_STEP, PLAYER_CORNER_NUDGE,
  PLAYER_LEDGE, PLAYER_STEP_DOWN, JUMP_MIN_HEADROOM,
  STUMBLE_AT, BALANCE_RECOVER, STUMBLE_SLOPE, STUMBLE_SLOPE_RATE, STUMBLE_LAND_VY, STUMBLE_LAND_RANGE,
  STUMBLE_HIT_SPEED, STUMBLE_HIT_RANGE, STUMBLE_STEP, STUMBLE_TIME, STUMBLE_SPEED_LOSS,
  JET_ACCEL, JET_BRAKE, JET_SIDE_ACCEL, JET_MAX_RISE, JET_MAX_SIDE, JET_SPOOL, RAGDOLL_FALL_VY, RAGDOLL_TIME, RAGDOLL_GETUP } from '../config';
import { BodyState } from './character';

// El cuerpo físico: una caja que anda y salta por el terreno. No sabe nada del dibujo (eso es character.ts).
//
// Es "irrompible" por cómo se mueve, igual que en los plataformas de Griffpatch (Scratch) o en Celeste:
//   - La caja vive en píxeles enteros. La velocidad se va acumulando y la caja avanza de 1 en 1 píxel.
//   - Antes de cada píxel se mira si en la nueva posición tocaría roca. Si toca, no se mueve.
//   - Lo mismo para todo lo que cambia la caja: subir una cuesta, pegarse al suelo, ponerse de pie.
// Como empieza fuera de la roca y nunca da un paso que la meta dentro, no puede acabar dentro.
// No hace falta ninguna regla que la "rescate" (esas reglas eran las que la sacaban por el techo).
export class Player implements BodyState {
  /** Pies: centro abajo de la caja, en píxeles enteros. La caja ocupa las columnas x-7..x+6 y las filas y-height..y-1 */
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  onGround = false;
  facing = 1;
  /** altura de la caja en píxeles (baja al agacharse) */
  height = PLAYER_HEIGHT;
  /** 0 = de pie, 1 = agachado del todo */
  crouch = 0;
  private dropT = 0;           // atravesando una plataforma hacia abajo (s que quedan)
  /** ¿quiere correr? (shift + dirección, en el suelo; en el aire se mantiene) */
  running = false;
  /** pendiente del suelo bajo los pies (suavizada): 0 = llano, 1 = 45°. Positiva = baja hacia la derecha */
  slope = 0;
  /** equilibrio perdido: 0 = estable, STUMBLE_AT = tropieza. Sube con lo que desestabiliza y baja solo */
  balance = 0;
  /** tiempo desde que empezó el tropiezo (< 0 = no está tropezando) */
  stumbleT = -1;
  /** jetpack encendido, y hacia qué lado empuja (-1, 0, 1) */
  jetting = false;
  jetX = 0;
  private jetPower = 0;
  private jetReady = false;
  private remX = 0;          // lo que falta por mover que aún no llega a un píxel
  private remY = 0;
  private keys = new Set<string>();
  private spawned = false;
  private visual: BodyState = { x: 0, y: 0, vx: 0, vy: 0, onGround: false, facing: 1, crouch: 0, run: false, stumble: 0 };

  /** Peso del tropiezo para el dibujo: sube deprisa y baja despacio (0 = nada, 1 = a tope) */
  private stumbleWeight() {
    if (this.stumbleT < 0) return 0;
    const u = Math.min(this.stumbleT / STUMBLE_TIME, 1);
    return Math.sin(Math.PI * Math.pow(u, 0.55));
  }

  /**
   * Lo que ve el dibujo: la misma caja, pero con la parte de píxel que aún no se ha movido. Así el personaje se
   * desliza suave aunque la caja salte de píxel en píxel. La colisión no usa esto nunca.
   */
  knockT = 0; knockVx = 0; knockVy = 0; knockId = 0;   // tumbado (ragdoll): tiempo que le queda y golpe con el que cayó
  get knocked() { return this.knockT > 0; }

  view(): BodyState {
    const v = this.visual;
    v.x = this.x + this.remX; v.y = this.y; v.vx = this.vx; v.vy = this.vy;
    v.onGround = this.onGround; v.facing = this.facing; v.crouch = this.crouch; v.run = this.running;
    v.stumble = this.stumbleWeight();
    v.jet = this.jetting ? 1 : 0; v.jetX = this.jetX;
    v.knock = this.knockT > RAGDOLL_GETUP ? { id: this.knockId, t: this.knockT, vx: this.knockVx, vy: this.knockVy } : null;
    return v;
  }

  constructor(private world: World, x: number, y: number) {
    this.x = Math.round(x);
    this.y = Math.round(y);
    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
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


  /** Altura del suelo en la columna x (solo para medir la pendiente, no mueve nada) */
  private groundY(x: number): number {
    let y = this.y - 14, n = 0;
    const g = (py: number) => this.solid(x, py) || this.platform(x, py);
    while (g(y) && n < 30) { y -= 1; n++; }
    for (let m = 0; m < 60 && !g(y); m++) y += 1;
    return y;
  }

  /** Mueve en horizontal píxel a píxel. Si choca, intenta subir (cuesta o escalón); si no puede, se para. */
  /** Tumbado: la caja sigue al cuerpo del ragdoll (así la cámara lo sigue y se levanta donde quedó) */
  slideTo(x: number) {
    const dx = x - (this.x + this.remX);
    if (Math.abs(dx) > 0.5) this.moveX(Math.max(-6, Math.min(6, dx)));
  }

  private moveX(amount: number) {
    this.remX += amount;
    let n = Math.trunc(this.remX);
    this.remX -= n;
    const dir = Math.sign(n);
    // En el aire también se perdona rozar una esquina con los pies: se sube por encima en vez de quedarse enganchado
    const maxUp = this.onGround ? Math.max(PLAYER_STEP_UP, PLAYER_LEDGE) : Math.max(PLAYER_STEP_UP, PLAYER_AIR_STEP);
    const plat = this.vy < 0 ? 0 : this.onGround ? PLAYER_STEP_UP + 1 : 1;   // subiendo (saltando a través de una losa) no se pisa
    while (n !== 0) {
      // Escalera de metal: sus escalones son plataformas con contrahuella, que el pie atraviesa. Andando, si delante hay
      // la cara de arriba de un escalón a poca altura, se sube a ella
      if (this.onGround && this.vy >= 0 && this.dropT <= 0) {
        const top = this.stairTop(this.x + dir, this.y);
        if (top !== null && !this.collides(this.x + dir, top, this.height, plat)) { this.x += dir; this.y = top; n -= dir; continue; }
      }
      if (!this.collides(this.x + dir, this.y, this.height, plat)) { this.x += dir; n -= dir; continue; }
      // Subir: se sube 1 píxel cada vez (comprobando que cabe) y desde ahí se prueba el paso de lado
      let moved = false, climbed = 0;
      for (let up = 1; up <= maxUp; up++) {
        if (this.collides(this.x, this.y - up)) break;              // techo: no se puede subir más
        if (!this.collides(this.x + dir, this.y - up, this.height, plat)) { this.x += dir; this.y -= up; moved = true; climbed = up; break; }
      }
      if (!moved) {
        // Chocar contra la roca yendo rápido desequilibra
        if (this.onGround) this.balance += Math.max(0, Math.abs(this.vx) - STUMBLE_HIT_SPEED) / STUMBLE_HIT_RANGE;
        this.vx = 0; this.remX = 0; return;
      }
      // Corriendo, subir de golpe un escalón alto desequilibra un poco
      if (this.running && this.onGround && climbed > STUMBLE_STEP) this.balance += (climbed - STUMBLE_STEP) * 0.08;
      n -= dir;
    }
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
              if (!this.collides(this.x + side * s, this.y) && !this.collides(this.x + side * s, this.y + dir)) { this.x += side * s; slid = true; break; }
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

  update(dt: number, controlled: boolean) {
    if (!this.spawned) { this.spawned = this.spawn(); if (!this.spawned) return; }
    dt = Math.min(dt, 1 / 30);
    // Tumbado por una caída fuerte: sin control hasta que se levanta
    if (this.knockT > 0) { this.knockT = Math.max(0, this.knockT - dt); controlled = false; this.vx *= Math.exp(-dt * 5); }
    const k = this.keys;
    const dirIn = controlled ? ((k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0)) : 0;
    const jumpIn = controlled && (k.has('Space') || k.has('KeyW') || k.has('ArrowUp'));
    this.dropT = Math.max(0, this.dropT - dt);

    // Agacharse con S (mientras se mantiene). Al soltarla se levanta solo hasta donde quepa: bajo un techo bajo se
    // queda tan agachado como haga falta. Encoger nunca choca; crecer va píxel a píxel y solo si la fila de arriba está libre.
    const wantCrouch = controlled && (k.has('KeyS') || k.has('ArrowDown'));
    // De pie sobre una plataforma de losa, S la atraviesa hacia abajo
    if (wantCrouch && this.onGround && this.dropT <= 0) {
      const hw = PLAYER_WIDTH / 2;
      let plat = false, rock = false;
      for (let px = this.x - hw; px < this.x + hw; px++) {
        const t = this.world.getTile(px + 0.5, this.y + 0.5);
        if (isPlatform(t)) plat = true; else if (isSolid(t)) rock = true;
      }
      if (plat && !rock) { this.dropT = PLATFORM_DROP_TIME; this.onGround = false; }
    }
    // Sin S, se levanta solo si cabe de pie del todo: bajo un techo bajo sigue agachado (y lento) hasta salir de él
    const fitsStanding = this.height >= PLAYER_HEIGHT || !this.collides(this.x, this.y, PLAYER_HEIGHT);
    // Agachado adaptativo: lo normal (PLAYER_CROUCH_HEIGHT) en espacio abierto; si el techo de aquí o el de justo
    // delante es más bajo, baja lo que haga falta (hasta PLAYER_CROUCH_MIN)
    let goal = PLAYER_HEIGHT;
    if (wantCrouch || !fitsStanding) {
      const hw = PLAYER_WIDTH / 2, fwd = dirIn !== 0 ? dirIn : this.facing;
      const room = Math.min(this.headroom(this.x - hw), this.headroom(this.x), this.headroom(this.x + hw - 1),
        this.headroom(this.x + fwd * (hw + 3)), this.headroom(this.x + fwd * (hw + 9)));
      goal = Math.max(PLAYER_CROUCH_MIN, Math.min(PLAYER_CROUCH_HEIGHT, Math.floor(room) - 2));
    }
    const rate = Math.max(1, Math.round(220 * dt));
    for (let i = 0; i < rate; i++) {
      if (this.height > goal) this.height--;
      else if (this.height < goal && !this.collides(this.x, this.y, this.height + 1)) this.height++;
      else break;
    }
    this.crouch = (PLAYER_HEIGHT - this.height) / (PLAYER_HEIGHT - PLAYER_CROUCH_MIN);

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
    const stumbling = this.stumbleT >= 0;
    if (stumbling) { this.stumbleT += dt; if (this.stumbleT >= STUMBLE_TIME) this.stumbleT = -1; }

    // Correr: shift mientras se anda, sin ir agachado. En el aire se conserva lo que se llevaba al saltar.
    if (this.onGround) this.running = !stumbling && dirIn !== 0 && (k.has('ShiftLeft') || k.has('ShiftRight')) && this.crouch < 0.3 && uphill < RUN_MAX_SLOPE;

    // Equilibrio: corriendo cuesta abajo por una pendiente fuerte se va perdiendo
    const downhill = Math.max(0, this.slope * moveDir);
    if (this.onGround && this.running && downhill > STUMBLE_SLOPE) {
      this.balance += (downhill - STUMBLE_SLOPE) * STUMBLE_SLOPE_RATE * dt * Math.min(1, Math.abs(this.vx) / (PLAYER_SPEED * RUN_SPEED_MULT));
    }

    // Horizontal
    const target = dirIn * PLAYER_SPEED * (this.running ? RUN_SPEED_MULT : 1) * slopeSpeed * (1 - (1 - PLAYER_CROUCH_SPEED) * this.crouch);
    const accel = (dirIn === 0 ? (this.onGround ? PLAYER_FRICTION : 0) : (this.onGround ? PLAYER_ACCEL : PLAYER_AIR_ACCEL)) * (stumbling ? 0.25 : 1);
    if (!this.onGround && (dirIn === 0 || (Math.sign(this.vx) === dirIn && Math.abs(this.vx) > Math.abs(target)))) {
      // En el aire se conserva el impulso: ni se frena solo ni se pierde el salto largo
    } else if (this.vx < target) this.vx = Math.min(target, this.vx + accel * dt);
    else if (this.vx > target) this.vx = Math.max(target, this.vx - accel * dt);
    if (dirIn !== 0) this.facing = dirIn;
    else if (Math.abs(this.vx) > 10) this.facing = Math.sign(this.vx);

    const wasGround = this.onGround;
    this.moveX(this.vx * dt);

    // Salto: solo desde el suelo, con sitio sobre la cabeza y sin estar metiéndose agachado en un túnel
    let jumped = false;
    if (jumpIn && !stumbling && this.onGround && !wantCrouch && this.height === PLAYER_HEIGHT && !this.collides(this.x, this.y - JUMP_MIN_HEADROOM)) {
      this.vy = -JUMP_SPEED;
      this.remY = 0;
      jumped = true;
      if (dirIn !== 0) this.vx = dirIn * Math.max(Math.abs(this.vx), JUMP_HORIZONTAL);   // salto largo hacia donde se pulsa
    }

    // Bajadas: se queda pegado al suelo bajando píxel a píxel (si en STEP_DOWN no hay suelo, empieza a caer)
    if (wasGround && !jumped && this.vy >= 0 && !this.collides(this.x, this.y + 1, this.height, 1)) {
      let d = 1;
      while (d <= PLAYER_STEP_DOWN && !this.collides(this.x, this.y + d, this.height, 1)) d++;
      if (d <= PLAYER_STEP_DOWN) {
        this.y += d - 1;
        if (this.running && d - 1 > STUMBLE_STEP) this.balance += (d - 1 - STUMBLE_STEP) * 0.08;
      }
    }

    // Jetpack: en el aire, una pulsación nueva de W lo enciende (la del salto no cuenta: hay que soltarla y volver a
    // pulsar). Mientras se mantiene empuja hacia arriba y hacia el lado que se pulse.
    if (this.onGround || jumped) { this.jetReady = false; this.jetting = false; }
    else if (!jumpIn) { this.jetReady = true; this.jetting = false; }
    else if (this.jetReady && controlled) this.jetting = true;
    // El motor arranca suave (sin tirón) y se apaga al momento
    this.jetPower = this.jetting ? Math.min(1, this.jetPower + dt / JET_SPOOL) : 0;
    if (this.jetting) {
      const pw = this.jetPower;
      // Arriba: si cae, frena con mucha más fuerza (así remonta enseguida). Nunca pasa de la velocidad máxima subiendo
      const up = (JET_ACCEL + (this.vy > 0 ? JET_BRAKE : 0)) * pw;
      if (this.vy > -JET_MAX_RISE) this.vy = Math.max(-JET_MAX_RISE, this.vy - up * dt);
      // De lado: suave, hacia la velocidad máxima de lado (si ya va más rápido no empuja más, ni frena de golpe)
      if (dirIn !== 0 && this.vx * dirIn < JET_MAX_SIDE) this.vx = dirIn * Math.min(JET_MAX_SIDE, this.vx * dirIn + JET_SIDE_ACCEL * pw * dt);
      this.jetX = dirIn;
    }

    // Vertical
    this.vy = Math.min(MAX_FALL_SPEED, this.vy + GRAVITY * dt);
    const fallSpeed = this.vy;
    this.moveY(this.vy * dt);
    this.onGround = this.vy >= 0 && this.collides(this.x, this.y + 1, this.height, 1);
    if (this.onGround) { this.vy = 0; this.remY = 0; }


    // Aterrizar fuerte desequilibra (corriendo, más)
    if (!wasGround && this.onGround) {
      if (fallSpeed >= RAGDOLL_FALL_VY) { this.knockT = RAGDOLL_TIME + RAGDOLL_GETUP; this.knockVy = fallSpeed; this.knockVx = this.vx; this.knockId++; }
      this.balance += Math.max(0, fallSpeed - STUMBLE_LAND_VY) / STUMBLE_LAND_RANGE * (this.running ? 1.6 : 1);
    }
    // Se recupera solo; si pasa del límite, tropieza: pierde velocidad y se queda medio equilibrado
    if (this.stumbleT < 0) this.balance = Math.max(0, this.balance - BALANCE_RECOVER * dt);
    this.balance = Math.min(this.balance, 1);
    if (this.stumbleT < 0 && this.onGround && this.balance >= STUMBLE_AT) {
      this.stumbleT = 0;
      this.vx *= 1 - STUMBLE_SPEED_LOSS;
      this.running = false;
      this.balance = 0.25;
    }
  }
}
