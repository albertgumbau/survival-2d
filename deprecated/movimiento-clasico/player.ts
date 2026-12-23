import { World } from '../world/world';
import { Tile, isSolid, isPlatform } from '../world/tiles';
import {
  PLAYER_SPEED, RUN_SPEED_MULT, RUN_MAX_SLOPE, PLAYER_ACCEL, PLAYER_AIR_ACCEL, PLAYER_FRICTION, GRAVITY, JUMP_SPEED, JUMP_HORIZONTAL, MAX_FALL_SPEED,
  PLAYER_WIDTH, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, PLAYER_CROUCH_MIN, PLAYER_CROUCH_SPEED, SLOPE_SLOWDOWN, SLOPE_SPEED_MIN, PLAYER_STEP_UP, PLATFORM_DROP_TIME, PLAYER_AIR_STEP, PLAYER_CORNER_NUDGE,
  PLAYER_LEDGE, PLAYER_STEP_DOWN, JUMP_MIN_HEADROOM,
  STUMBLE_AT, BALANCE_RECOVER, STUMBLE_SLOPE, STUMBLE_SLOPE_RATE, STUMBLE_LAND_VY, STUMBLE_LAND_RANGE,
  STUMBLE_HIT_SPEED, STUMBLE_HIT_RANGE, STUMBLE_STEP, STUMBLE_TIME, STUMBLE_SPEED_LOSS,
  JET_ACCEL, JET_BRAKE, JET_SIDE_ACCEL, JET_MAX_RISE, JET_MAX_SIDE, JET_SPOOL, RAGDOLL_FALL_VY, RAGDOLL_TIME, RAGDOLL_GETUP, RAGDOLL_MAX, RAGDOLL_RECOVER, RAGDOLL_HIT, RAGDOLL_HIT_HEAD, RAGDOLL_HIT_BODY, RAGDOLL_EDGE_VY,
  PLAYER_CLIMB_SPEED, PLAYER_DUCK } from '../config';
import { BodyState } from './character';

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
  private stale = new Set<string>();   // teclas que ya estaban pulsadas al levantarse: no valen para saltar ni agacharse hasta soltarlas
  private recover = 0;                 // acaba de levantarse: s que faltan para tener todo el control
  private hit = 0;                     // este fotograma se ha dado un golpe que lo tumba: hacia qué lado iba (0 = no)
  private knockHit = 0;
  private impact = 0;                  // velocidad de caída sin el tope: lo fuerte que sería el golpe
  private downT = 0;                   // s que lleva tumbado
  private body: { x: number; y: number; calm: boolean } | null = null;   // el cuerpo tumbado (lo dice character.ts)
  private airT = 0;                    // s en el aire
  private jumped = false;              // está en el aire por un salto (no por un bache)
  private offX = 0;                    // lo que falta por ver de un salto de la caja en el aire (se desvanece)
  private offY = 0;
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
    v.x = this.x + this.remX + this.offX; v.y = this.y + this.offY; v.vx = this.vx; v.vy = this.vy;
    v.onGround = this.onGround || this.skimming; v.facing = this.facing; v.crouch = this.crouch; v.run = this.running;
    v.stumble = this.stumbleWeight();
    v.jet = this.jetting ? 1 : 0; v.jetX = this.jetX;
    if (this.body) { v.x = this.body.x; v.y = this.body.y + 6; }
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
  get camY() { return this.body ? this.body.y + 12 : this.y + this.offY; }

  /** Tumbado: dónde está el cuerpo y si ya se ha parado. La cámara lo sigue y ahí se levantará */
  followBody(x: number, y: number, calm: boolean) { if (this.knockT > RAGDOLL_GETUP) this.body = { x, y, calm }; }

  constructor(private world: World, x: number, y: number) {
    this.x = Math.round(x);
    this.y = Math.round(y);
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


  /** Altura del suelo en la columna x (solo para medir la pendiente, no mueve nada) */
  private groundY(x: number): number {
    let y = this.y - 14, n = 0;
    const g = (py: number) => this.solid(x, py) || this.platform(x, py);
    while (g(y) && n < 30) { y -= 1; n++; }
    for (let m = 0; m < 60 && !g(y); m++) y += 1;
    return y;
  }

  /** Lo más que baja la cabeza solo para pasar bajo un techo */
  private get duckMin() { return this.height > PLAYER_CROUCH_HEIGHT ? Math.min(this.height, PLAYER_HEIGHT - PLAYER_DUCK) : Math.min(this.height, PLAYER_CROUCH_MIN); }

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
        // Chocar contra la roca yendo rápido desequilibra
        if (this.onGround) this.balance += Math.max(0, Math.abs(this.vx) - STUMBLE_HIT_SPEED) / STUMBLE_HIT_RANGE;
        // Cayendo deprisa, un golpe contra la pared lo tumba (con la cabeza, antes)
        else if (this.vy > 0) {
          const e = this.x + (dir > 0 ? PLAYER_WIDTH / 2 : -PLAYER_WIDTH / 2 - 1), top = this.y - this.height;
          let head = false;
          for (let py = top; py < top + 22 && !head; py++) head = this.solid(e, py);
          if (Math.hypot(this.vx, this.impact * (head ? RAGDOLL_HIT_HEAD : RAGDOLL_HIT_BODY)) >= RAGDOLL_HIT) { this.hit = dir; this.knockVx = this.vx; }
        }
        this.vx = 0; this.remX = 0; return;
      }
      this.height = s.h;
      this.x += dir; this.y -= s.up;
      if (!this.onGround) this.offY += s.up;                      // (en el suelo ya lo suaviza el dibujo)
      // Corriendo, subir de golpe un escalón alto desequilibra un poco
      if (this.running && this.onGround && s.up > STUMBLE_STEP) this.balance += (s.up - STUMBLE_STEP) * 0.08;
      n -= dir;
    }
  }

  /** Cuánto sube el suelo por cada píxel en los próximos hacia dir (lo que notan los pies de la caja, no el centro) */
  private steepness(dir: number): number {
    const e = this.x + (dir > 0 ? PLAYER_WIDTH / 2 - 1 : -PLAYER_WIDTH / 2);
    const at = (x: number) => { let y = this.y; for (let i = 0; i < 40 && this.solid(x, y - 1); i++) y--; return y; };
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
    this.balance = 0; this.stumbleT = -1; this.downT = 0; this.body = null;
    this.running = this.jetting = this.jetReady = false; this.jetPower = 0;
  }

  /** Tumbado: espera a que el cuerpo se pare, se coloca donde ha quedado y se levanta. Las teclas no cuentan */
  private updateDown(dt: number) {
    const was = this.knockT;
    this.downT += dt;
    this.knockT = Math.max(0, was - dt);
    if (was > RAGDOLL_GETUP && this.knockT <= RAGDOLL_GETUP) {
      if (this.body && !this.body.calm && this.downT < RAGDOLL_MAX) { this.knockT = RAGDOLL_GETUP + 0.15; return; }   // aún rueda
      // Sin sitio donde ponerse (aún en el aire): sigue cayendo
      if (this.body && !this.settle(this.body.x, this.body.y) && this.downT < RAGDOLL_MAX * 3) { this.knockT = RAGDOLL_GETUP + 0.15; return; }
      this.body = null;
      this.onGround = true;
    }
    if (this.knockT <= 0) {
      this.recover = RAGDOLL_RECOVER;
      this.stale = new Set(this.keys);
    }
  }

  /** Coloca la caja en el sitio libre más cercano al cuerpo (bx, by), con suelo debajo y sin roca en medio */
  private settle(bx: number, by: number): boolean {
    const cx = Math.round(bx), cy = Math.round(by);
    let best = Infinity, sx = this.x, sy = this.y, sh = this.height;
    for (let d = 0; d <= 60 && d < best; d++) for (const side of d ? [1, -1] : [1]) {
      const x = cx + d * side;
      // El suelo de la caja entera en esa columna, buscándolo desde un poco por encima del cuerpo
      for (let y = cy - 24; y <= cy + 48; y++) {
        if (!this.collides(x, y + 1, PLAYER_CROUCH_MIN, 1) || this.overlapsFull(x, y, PLAYER_CROUCH_MIN)) continue;
        const cost = d + Math.abs(y - cy - 6) * 0.5;
        if (cost < best && this.sees(cx, cy, x, y - 20)) { best = cost; sx = x; sy = y; sh = PLAYER_CROUCH_MIN; }
      }
    }
    if (best === Infinity) return false;
    this.x = sx; this.y = sy; this.height = sh;
    while (this.height < PLAYER_HEIGHT && !this.collides(this.x, this.y, this.height + 1)) this.height++;
    this.crouch = (PLAYER_HEIGHT - this.height) / (PLAYER_HEIGHT - PLAYER_CROUCH_MIN);
    this.remX = this.remY = 0;
    return true;
  }

  /** ¿Hay línea libre entre dos puntos? */
  private sees(x0: number, y0: number, x1: number, y1: number) {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2);
    for (let i = 1; i <= n; i++) if (this.solid(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n)) return false;
    return true;
  }

  update(dt: number, controlled: boolean) {
    if (!this.spawned) { this.spawned = this.spawn(); if (!this.spawned) return; }
    dt = Math.min(dt, 1 / 30);
    if (this.knockT > 0) { this.updateDown(dt); return; }
    const fade = Math.exp(-dt / 0.05);
    this.offX *= fade; this.offY *= fade;
    this.recover = Math.max(0, this.recover - dt);
    const k = this.keys;
    const dirIn = controlled ? ((k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0)) : 0;
    const on = (c: string) => k.has(c) && !this.stale.has(c);
    const jumpIn = controlled && (on('Space') || on('KeyW') || on('ArrowUp'));
    this.dropT = Math.max(0, this.dropT - dt);

    // Agacharse con S (mientras se mantiene). Al soltarla se levanta solo hasta donde quepa: bajo un techo bajo se
    // queda tan agachado como haga falta. Encoger nunca choca; crecer va píxel a píxel y solo si la fila de arriba está libre.
    const wantCrouch = controlled && (on('KeyS') || on('ArrowDown'));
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
    // Sin S, se levanta solo si cabe de pie del todo, aquí y un poco a cada lado: bajo un techo irregular no sube y baja la
    // cabeza a cada paso, sigue agachado hasta salir de él. (Un lado que es pared no cuenta: por ahí no se va a ir)
    const fitsAt = (d: number) => !this.collides(this.x + d, this.y, PLAYER_HEIGHT) || (d !== 0 && this.collides(this.x + d, this.y));
    const fitsStanding = this.height >= PLAYER_HEIGHT || (fitsAt(0) && fitsAt(4) && fitsAt(-4));
    // Solo ha bajado la cabeza bajo un saliente (ver step): no va agachado ni lento, y la sube cuando cabe
    const ducked = !wantCrouch && this.height >= PLAYER_HEIGHT - PLAYER_DUCK;
    // Agachado adaptativo: lo normal (PLAYER_CROUCH_HEIGHT) en espacio abierto; si el techo de aquí o el de justo
    // delante es más bajo, baja lo que haga falta (hasta PLAYER_CROUCH_MIN)
    let goal = PLAYER_HEIGHT;
    if (ducked) goal = fitsStanding ? PLAYER_HEIGHT : this.height;
    else if (wantCrouch || !fitsStanding) {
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
    if (this.onGround) this.running = !stumbling && dirIn !== 0 && (k.has('ShiftLeft') || k.has('ShiftRight')) && (ducked || this.crouch < 0.3) && uphill < RUN_MAX_SLOPE;

    // Equilibrio: corriendo cuesta abajo por una pendiente fuerte se va perdiendo
    const downhill = Math.max(0, this.slope * moveDir);
    if (this.onGround && this.running && downhill > STUMBLE_SLOPE) {
      this.balance += (downhill - STUMBLE_SLOPE) * STUMBLE_SLOPE_RATE * dt * Math.min(1, Math.abs(this.vx) / (PLAYER_SPEED * RUN_SPEED_MULT));
    }

    // Horizontal
    const target = dirIn * PLAYER_SPEED * (this.running ? RUN_SPEED_MULT : 1) * slopeSpeed * (1 - (1 - PLAYER_CROUCH_SPEED) * (ducked ? 0 : this.crouch));
    const ready = 1 - this.recover / RAGDOLL_RECOVER;            // recién levantado, arranca suave
    const accel = ready * (dirIn === 0 ? (this.onGround ? PLAYER_FRICTION : 0) : (this.onGround ? PLAYER_ACCEL : PLAYER_AIR_ACCEL)) * (stumbling ? 0.25 : 1);
    if (!this.onGround && (dirIn === 0 || (Math.sign(this.vx) === dirIn && Math.abs(this.vx) > Math.abs(target)))) {
      // En el aire se conserva el impulso: ni se frena solo ni se pierde el salto largo
    } else if (this.vx < target) this.vx = Math.min(target, this.vx + accel * dt);
    else if (this.vx > target) this.vx = Math.max(target, this.vx - accel * dt);
    if (dirIn !== 0) this.facing = dirIn;
    else if (Math.abs(this.vx) > 10) this.facing = Math.sign(this.vx);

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

    // Salto: solo desde el suelo, con sitio sobre la cabeza y sin estar metiéndose agachado en un túnel
    let jumped = false;
    if (jumpIn && !stumbling && this.onGround && !wantCrouch && this.height >= PLAYER_HEIGHT - PLAYER_DUCK && !this.collides(this.x, this.y - JUMP_MIN_HEADROOM)) {
      this.vy = -JUMP_SPEED;
      this.remY = 0;
      jumped = this.jumped = true;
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
    this.impact = this.vy < MAX_FALL_SPEED ? this.vy : Math.max(this.impact, MAX_FALL_SPEED) + GRAVITY * dt;
    this.moveY(this.vy * dt);
    this.onGround = this.vy >= 0 && this.collides(this.x, this.y + 1, this.height, 1);
    if (this.onGround) { this.vy = 0; this.remY = 0; this.airT = 0; this.jumped = false; } else this.airT += dt;


    // Aterrizar fuerte desequilibra (corriendo, más)
    if (!wasGround && this.onGround) {
      if (this.impact >= RAGDOLL_EDGE_VY) {
        const side = this.badFooting();
        if (side !== 0) { this.knockDown(fallSpeed, side); return; }
      }
      if (this.impact >= RAGDOLL_FALL_VY) { this.knockDown(fallSpeed); return; }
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
