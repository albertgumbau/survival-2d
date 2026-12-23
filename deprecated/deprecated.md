# Código desactivado (por si acaso)

Lo que estaba en el juego pero apagado. Se quitó del código para que no estorbe; aquí queda entero para recuperarlo.
Para volver a meter algo: pegar cada trozo donde dice y añadir su config.

## 1. Agarrarse a bordes (antes `LEDGE_ENABLED = false`)

Al saltar contra un borde o caer por un despeñadero, el personaje se colgaba con la mano de atrás; W subía, S soltaba.

### Config (`config.ts`)
```ts
// ── Agarrarse a bordes ──
export const LEDGE_ENABLED = false;           // desactivado por ahora (el código sigue ahí: true para volver a tenerlo)
// Al saltar contra un borde, o al caer por un despeñadero, se agarra con la mano de atrás. Arriba (W / espacio) sube,
// abajo (S) se suelta.
export const LEDGE_REACH_UP = 8;              // hasta cuántos píxeles por encima de la cabeza alcanza el borde
export const LEDGE_REACH_DOWN = 18;           // y por debajo (al caer deprisa pasa varios píxeles por fotograma)
export const LEDGE_HANG_DROP = 66;            // colgado: los pies quedan tantos píxeles por debajo del borde
export const LEDGE_MIN_DROP = 40;             // solo si debajo hay un buen hueco (un escalón no es un despeñadero)
export const LEDGE_CLIMB_TIME = 0.9;          // lo que tarda en subir (manteniendo W)
export const LEDGE_COMMIT = 0.6;               // pasado este punto de la subida (el cuerpo ya está arriba) termina solo
export const LEDGE_SLIP_TIME = 0.5;           // al soltar W a medias, lo que tarda en volver a quedar colgado
export const LEDGE_REGRAB = 0.35;             // al soltarse, tiempo sin volver a agarrarse
```

### player.ts — Estado (campos de Player)
```ts
  /** agarrado a un borde (null = no). wx = columna de la pared, top = fila del borde */
  grab: { wx: number; top: number; dir: number; climb: number; x0: number; y0: number; x1: number; y1: number; h1: number; settle: number; sx: number; sy: number } | null = null;
  private regrab = 0;
  private climbVx = 0;          // subiendo: lo que avanza hacia dentro (para que el dibujo dé el paso)
  private pulling = false;      // subiendo con W pulsada (para el dibujo: se esfuerza)
  private jumpHeld = false;     // tras subir de un borde, la tecla de saltar sigue pulsada: no salta hasta soltarla
```

### player.ts — view(): el dibujo del agarre
```ts
    const L = this.grab;
    if (L && L.climb >= LEDGE_COMMIT) { v.onGround = true; v.vx = this.climbVx; }   // ya pisa el borde: el dibujo anda
    v.ledge = L ? { x: L.dir > 0 ? L.wx : L.wx + 1, y: L.top, dir: L.dir, climb: L.climb, pull: this.pulling } : null;
```

### player.ts — Buscar, colgarse y subir (métodos de Player)
```ts
  /**
   * ¿Hay un borde al que agarrarse en el lado dir? La pared está justo al lado de la caja y su borde (roca con aire
   * encima) cae a la altura de las manos levantadas. Devuelve la columna de la pared y la fila del borde.
   */
  private findLedge(dir: number, lowest = this.y - this.height + LEDGE_REACH_DOWN): { wx: number; top: number } | null {
    const wx = dir > 0 ? this.x + PLAYER_WIDTH / 2 : this.x - PLAYER_WIDTH / 2 - 1;   // primera columna fuera de la caja
    const head = this.y - this.height;
    // La mano alcanza unos píxeles hacia la pared (el terreno es orgánico: la pared rara vez toca la caja justo a esa altura)
    for (let reach = 1; reach <= 5; reach++) {
      const c = wx + dir * reach;
      for (let top = head - LEDGE_REACH_UP; top <= lowest; top++) {
        if (!this.solid(c, top) || this.solid(c, top - 1)) continue;
        // Es pared de verdad (roca maciza bajo el borde) y encima hay sitio para la mano (el borde puede subir un poco)
        if (!this.solid(c, top + 3) || !this.solid(c + dir * 3, top + 2)) continue;
        if (this.solid(c, top - 5) || this.solid(c + dir * 3, top - 6)) continue;
        // Entre la caja y el borde no hay roca a la altura de la cabeza (si no, no sería el borde de esa pared)
        let blocked = false;
        for (let k = 0; k < reach; k++) if (this.solid(wx + dir * k, top - 2)) blocked = true;
        if (blocked) continue;
        return { wx: c - dir, top };
      }
    }
    return null;
  }

  /** Dónde acaban los pies al subir a un borde, y con qué altura de caja (0 = no cabe) */
  private climbTarget(wx: number, top: number, dir: number) {
    // Los pies van encima del borde, un poco dentro. El borde puede subir o tener piedras: se prueba más adentro y más
    // arriba hasta encontrar sitio (de pie, o si no cabe, agachado)
    // (si el borde sigue subiendo en pendiente, los pies acaban más arriba, sobre la pendiente)
    for (let inward = 2; inward <= 20; inward += 2) {
      const x1 = dir > 0 ? wx + PLAYER_WIDTH / 2 + inward : wx - PLAYER_WIDTH / 2 - inward + 1;
      for (let y1 = top + 2; y1 >= top - 40; y1--) {
        for (const h1 of [PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT]) if (!this.collides(x1, y1, h1)) return { x1, y1, h1 };
      }
    }
    return { x1: wx, y1: top, h1: 0 };
  }

  /**
   * Intenta agarrarse a un borde del lado dir.
   * cliff = cayendo por un despeñadero (debajo tiene que haber un buen hueco). Si no, es un salto contra la pared:
   * si el borde queda a la altura de la cabeza se cuelga; si queda más bajo (pecho, cintura) se encarama directamente.
   */
  private tryGrab(dir: number, cliff: boolean): boolean {
    if (dir !== this.facing) return false;                       // solo se agarra a lo que tiene delante
    const f = this.findLedge(dir, cliff ? undefined : this.y - 10);
    if (!f) return false;
    return this.hang(f, dir, cliff, false);
  }

  /**
   * Al salir del suelo andando (sin saltar): si el borde que queda detrás da a un despeñadero, se agarra a él.
   * b = lado en el que queda el borde.
   */
  private grabEdgeBehind(b: number): boolean {
    if (b !== this.facing) return false;                         // solo si mira hacia el borde
    // La columna del borde: la más adelantada (hacia donde iba) que aún tiene suelo a la altura de los pies
    let best: { wx: number; top: number } | null = null;
    for (let k = 12; k >= -4; k--) {
      const c = this.x + b * (PLAYER_WIDTH / 2 + k) - (b > 0 ? 0 : 1);
      let top = -1;
      for (let y = this.y - 6; y <= this.y + 8; y++) if (this.solid(c, y)) { top = y; break; }
      if (top < 0 || this.solid(c, top - 1)) continue;
      if (!this.solid(c, top + 3) || !this.solid(c + b * 3, top + 2)) continue;
      best = { wx: c - b, top };
    }
    return best ? this.hang(best, b, true, true) : false;
  }

  /** Cuelga la caja del borde f (o se encarama si no hay sitio para colgar). settle = baja hasta colgar con una animación corta */
  private hang(f: { wx: number; top: number }, dir: number, cliff: boolean, settle: boolean): boolean {
    const head = this.y - this.height;
    const mantle = () => {
      const t = this.climbTarget(f.wx, f.top, dir);
      if (!t.h1) return false;
      this.vx = this.vy = 0; this.remX = this.remY = 0; this.facing = dir; this.running = false; this.stumbleT = -1;
      this.grab = { wx: f.wx, top: f.top, dir, climb: 0, x0: this.x, y0: this.y, x1: t.x1, y1: t.y1, h1: t.h1, settle: 1, sx: 0, sy: 0 };
      return true;
    };
    if (!cliff && f.top > head + LEDGE_REACH_DOWN) return mantle();
    // Debajo tiene que haber hueco (colgarse a un palmo del suelo no tiene sentido)

    // Colgando pegado a la pared si cabe; si la pared de abajo lo impide, se queda algo más separado
    let x = dir > 0 ? f.wx - PLAYER_WIDTH / 2 : f.wx + PLAYER_WIDTH / 2 + 1;
    let y = f.top + LEDGE_HANG_DROP;
    let ok = false;
    for (let back = 0; back <= 6 && !ok; back++) {
      for (const dy of [0, -1, 1, -2, 2, -3, 3]) if (!this.collides(x - dir * back, y + dy)) { x -= dir * back; y += dy; ok = true; break; }
    }
    if (!ok) return false;
    // Debajo tiene que haber hueco (colgarse a un palmo del suelo no tiene sentido)
    const need = cliff ? LEDGE_MIN_DROP : 12;
    // (se mira bajo el centro de los pies: la pared de al lado no cuenta como suelo)
    for (let d = 0; d < need; d++) for (let px = x - 3; px <= x + 2; px++) if (this.solid(px, y + d)) return cliff ? false : mantle();   // casi tocando el suelo: mejor encaramarse
    const sx = this.x, sy = this.y;
    if (!settle) { this.x = x; this.y = y; }
    this.vx = 0; this.vy = 0; this.remX = 0; this.remY = 0;
    this.facing = dir; this.running = false; this.stumbleT = -1;
    this.grab = { wx: f.wx, top: f.top, dir, climb: -1, x0: x, y0: y, x1: 0, y1: 0, h1: PLAYER_HEIGHT, settle: settle ? 0 : 1, sx, sy };
    return true;
  }

  /** Colgado o subiendo: ni gravedad ni colisiones normales. Devuelve true mientras sigue en el borde */
  private updateLedge(dt: number, dirIn: number, jumpIn: boolean, downIn: boolean): boolean {
    const L = this.grab!;
    if (L.climb < 0 && L.settle < 1) {
      // Bajando hasta quedar colgado (se acaba de agarrar al caer por el borde)
      L.settle = Math.min(1, L.settle + dt / 0.18);
      const e = L.settle * L.settle * (3 - 2 * L.settle);
      this.x = Math.round(L.sx + (L.x0 - L.sx) * e);
      this.y = Math.round(L.sy + (L.y0 - L.sy) * e);
      this.vx = this.vy = 0;
      return true;
    }
    if (L.climb < 0) {
      // Si el borde ha desaparecido (o ya no cabe), se suelta
      if (!this.solid(L.wx + L.dir, L.top) || this.collides(this.x, this.y)) { this.grab = null; return false; }
      if (downIn || dirIn === -L.dir) { this.grab = null; this.regrab = LEDGE_REGRAB; return false; }
      this.pulling = false;
      if (jumpIn && !this.jumpHeld) {
        // Subir: los pies acaban encima del borde, un poco dentro. Si de pie no cabe, sube agachado
        const t = this.climbTarget(L.wx, L.top, L.dir);
        if (t.h1) { L.climb = 0; L.x0 = this.x; L.y0 = this.y; L.x1 = t.x1; L.y1 = t.y1; L.h1 = t.h1; }
      }
      if (!jumpIn) this.jumpHeld = false;
      this.vx = this.vy = 0;
      return true;
    }
    // Subiendo: primero el cuerpo sube pegado a la pared y luego pasa por encima del borde.
    // Solo avanza mientras se mantiene W; al soltarla resbala hacia atrás y, si llega al principio, vuelve a colgar.
    // Pasado LEDGE_COMMIT el cuerpo ya está arriba: termina solo (y algo más deprisa), aunque se suelte W
    const committed = L.climb >= LEDGE_COMMIT;
    this.pulling = jumpIn && !committed;
    L.climb = committed ? Math.min(1, L.climb + dt / (LEDGE_CLIMB_TIME * 0.6))
            : jumpIn ? Math.min(1, L.climb + dt / LEDGE_CLIMB_TIME) : L.climb - dt / LEDGE_SLIP_TIME;
    if (L.climb <= 0) {
      L.climb = -1; L.settle = 1; this.pulling = false;
      this.x = L.x0; this.y = L.y0; this.vx = this.vy = 0;
      this.jumpHeld = false;
      return true;
    }
    const ease = (t: number) => t * t * (3 - 2 * t);
    const u = L.climb;
    // El cuerpo sube hasta el punto de compromiso; luego da el paso hacia dentro, ya con los pies sobre el borde
    const px = this.x;
    this.y = Math.round(L.y0 + (L.y1 - L.y0) * ease(Math.min(1, u / LEDGE_COMMIT)));
    this.x = Math.round(L.x0 + (L.x1 - L.x0) * ease(Math.max(0, (u - LEDGE_COMMIT * 0.75) / (1 - LEDGE_COMMIT * 0.75))));
    this.climbVx = (this.x - px) / Math.max(dt, 1e-3);
    this.vx = this.vy = 0;
    if (u >= 1) {
      this.x = L.x1; this.y = L.y1; this.height = L.h1;
      this.crouch = (PLAYER_HEIGHT - this.height) / (PLAYER_HEIGHT - PLAYER_CROUCH_MIN);
      this.onGround = true;
      this.grab = null;
      return false;
    }
    return true;
  }
```

### player.ts — update(): colgado o subiendo
```ts
    this.regrab = Math.max(0, this.regrab - dt);
    if (this.grab) {
      const downIn = controlled && (k.has('KeyS') || k.has('ArrowDown'));
      if (this.updateLedge(dt, dirIn, jumpIn, downIn)) { this.onGround = false; return; }
      this.jumpHeld = jumpIn;                                     // si sigue pulsando W al subir, no salta hasta soltarla
      if (this.grab === null && this.onGround) return;            // acaba de subir
    }
```

### player.ts — update(): agarrarse al caer o saltar contra un borde
```ts
    // Caerse andando por un borde: se agarra a él (corriendo no: así se puede saltar al vacío a propósito)
    if (LEDGE_ENABLED && wasGround && !this.onGround && !jumped && controlled && !this.running && !wantCrouch && this.regrab <= 0 && this.height === PLAYER_HEIGHT) {
      this.grabEdgeBehind(-(Math.sign(this.vx) || this.facing));
    }
    // Agarrarse a un borde: saltando contra él (cerca de lo alto del salto o cayendo) o cayendo por un despeñadero
    // (el borde del que se cae queda detrás). Con S pulsada no se agarra: así se puede bajar a propósito.
    if (LEDGE_ENABLED && !this.grab && !this.onGround && controlled && this.regrab <= 0 && this.height === PLAYER_HEIGHT && !wantCrouch && this.vy > -60) {
      const fwd = dirIn !== 0 ? dirIn : Math.sign(this.vx) || this.facing;
      // Hacia delante: saltando contra la pared (pulsando hacia ella). Hacia atrás: el borde del que se acaba de caer
      if (!(dirIn === fwd && this.tryGrab(fwd, false)) && this.vy > 0 && !this.tryGrab(fwd, true)) this.tryGrab(-fwd, true);
    }
    if (!jumpIn) this.jumpHeld = false;
```

Además, en `update()`, el salto llevaba `!this.jumpHeld` y la caída fuerte `&& !this.grab`.

### character.ts — Campo `ledge` de BodyState
```ts
  ledge?: { x: number; y: number; dir: number; climb: number; pull: boolean } | null;
```

### character.ts — Estado del agarre y el balanceo
```ts
  private grip = new Spring();                     // 0 = suelto, 1 = la mano de atrás agarrada al borde
  private gripAt = { x: 0, y: 0 };                 // dónde está (o estaba) agarrada
  private swing = 0;                               // colgado: el cuerpo se balancea como un péndulo alrededor de la mano (radianes)
  private swingV = 0;
  private swingT = 0;
  private hanging = false;
  private effort = new Spring();                   // subiendo a un borde con W: 0 = nada, 1 = tirando con todo
```

### character.ts — Esfuerzo al subir (inicio de updatePose)
```ts
    const lgE = p.ledge;
    const climbing = !!lgE && lgE.climb >= 0;
    this.effort.step(dt, climbing ? (lgE!.pull ? 1 : 0.35) * (1 - clamp((lgE!.climb - 0.55) / 0.3, 0, 1)) : 0, 0.07);
    const eff = clamp(this.effort.value, 0, 1);
```

### character.ts — Piernas pataleando contra la pared (en el aire)
```ts
        // Subiendo a un borde: las piernas patalean contra la pared buscando apoyo
        const kick = Math.sin(this.swingT * 13 + i * Math.PI);
        const etx = tx + eff * (3 + kick * 5), ety = ty - eff * (3 + (1 + Math.cos(this.swingT * 13 + i * Math.PI)) * 4);
        leg.airX.step(dt, etx, eff > 0.05 ? 0.03 : AIR_LEG_HALFLIFE);
        leg.airY.step(dt, ety, eff > 0.05 ? 0.03 : AIR_LEG_HALFLIFE);
```

### character.ts — Inclinación por esfuerzo (sumando en this.tilt.step)
```ts
eff * 0.4 * face
```

### character.ts — Mano de atrás al borde
```ts
    // Agarrado a un borde: la mano de atrás va a él. Al terminar de subir lo suelta poco a poco
    const lg = p.ledge;
    if (lg) { this.gripAt.x = lg.x; this.gripAt.y = lg.y; }
    this.grip.step(dt, lg && lg.climb < 0.75 ? 1 : 0, lg && lg.climb < 0.75 ? 0.04 : 0.1);
    const gripW = clamp(this.grip.value, 0, 1);
```

### character.ts — IK del brazo hasta el borde
```ts
      // La mano de atrás agarra al colgarse; subiendo, la otra también se apoya en el borde y tiran las dos
      const wArm = i === 0 ? gripW : gripW * eff;
      if (wArm > 0.001) {
        // IK hasta el borde (el codo se dobla hacia fuera de la pared). Se mezcla por el camino corto del ángulo
        const k = ik(ax, ay, this.gripAt.x + (i === 1 ? face * 5 : 0), this.gripAt.y - 1, L_UP_ARM, L_LO_ARM, face);
        const gUp = Math.atan2(k.kx - ax, k.ky - ay), gLo = Math.atan2(k.ex - k.kx, k.ey - k.ky);
        const wrap = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));
        aUp += wrap(gUp - aUp) * wArm;
        aLo += wrap(gLo - aLo) * wArm;
      }
      // Puñetazo: recoge el brazo atrás (codo doblado) y lo lanza hacia el objetivo. Va con un muelle que se pasa un
```

### character.ts — Colgado: balanceo y temblor
```ts
    // ── Colgado: balanceo ────────────────────────────────────
    // Péndulo alrededor de la mano. Al agarrarse lleva un empujón (el cuerpo sigue un poco hacia donde iba y vuelve),
    // y luego se queda meciéndose suave. Positivo = el cuerpo se aparta de la pared.
    const hangNow = !!lg && lg.climb < 0;
    if (hangNow && !this.hanging) this.swingV += 0.55 + Math.min(0.5, Math.abs(this.vyF) * 0.002);
    this.hanging = hangNow;
    this.swingT += dt;
    const idle = hangNow ? Math.sin(this.swingT * 1.7) * 0.6 : 0;            // un poco de vaivén siempre
    this.swingV += (-26 * this.swing - (hangNow ? 1.4 : 9) * this.swingV + idle) * dt;
    this.swing += this.swingV * dt;
    this.swing = Math.max(-0.04, Math.min(0.22, this.swing));                 // hacia la pared casi nada: chocaría
    const sw = this.swing * gripW * (lg ? lg.dir : this.dir);
    // Tirando con fuerza: el cuerpo tiembla un píxel (no las manos, que están agarradas)
    if (eff > 0.3 && lg && lg.pull) {
      const shake = Math.round(Math.sin(this.swingT * 47) * 0.9 * eff);
      if (shake !== 0) for (let j = 0; j < this.container.children.length; j++) {
        const c = this.container.children[j];
        if (c !== this.armLo[0] && c !== this.armLo[1]) c.position.x += shake;
      }
    }
    if (Math.abs(sw) > 0.002) {
      const gx = this.gripAt.x, gy = this.gripAt.y, cs = Math.cos(sw), sn = Math.sin(sw);
      for (const c of this.container.children) {
        const dx = c.position.x - gx, dy = c.position.y - gy;
        c.position.set(Math.round(gx + dx * cs - dy * sn), Math.round(gy + dx * sn + dy * cs));
        c.rotation += sw;
      }
    }
```

Además, en los brazos: `if (inRock(0) && !(gripW > 0.05 && (i === 0 || eff > 0.05)))` y el puñetazo con `&& gripW < 0.05`.

## 2. Rams (bichos grandes de la superficie; antes `RAMS_ENABLED = false`)

Imágenes en `deprecated/assets/rams/`. Iban en su propia capa con la luz de sprites con cúpula (`uDome = RAM_DOME`,
`uDomeR = RAM_DOME_RADIUS`), pintada en una imagen con 48 px de margen alrededor de la pantalla (el relieve mira
~35 px alrededor de cada píxel y en el borde la luz cambiaba al mover la cámara).

### Config
```ts
// ── Rams (bichos grandes de la superficie) ──
export const RAMS_ENABLED = false;             // desactivados de momento (en desarrollo)
export const RAM_CELL = 900;                   // el mundo se parte en franjas de este ancho; cada una puede tener un ram
export const RAM_CHANCE = 0.45;                // probabilidad de que una franja tenga ram
export const RAM_MAX = 3;
export const RAM_SPEED = 16;                   // velocidad andando (px/s)
export const RAM_STRIDE = 22;                  // lo que avanza el cuerpo por ciclo de paso
export const RAM_LIFT = 4;                     // cuánto levanta el casco al dar el paso
export const RAM_FAR_TINT = 0x8c7d78;          // las patas del otro lado, más oscuras
export const RAM_EDGE_DROP = 18;               // si en 20 px el suelo de delante baja más que esto (barranco, cueva), se da la vuelta
export const RAM_EDGE_RISE = 16;               // y si sube más que esto (pared)
export const RAM_ACCEL = 9;                    // lo que gana o pierde de velocidad por segundo (bajo = pesado)
export const RAM_SAG = 0.8;                    // cuánto cede el cuerpo con una pata en el aire (px)
export const RAM_STOMP = 9;                    // golpe hacia abajo al plantar un casco
export const RAM_BODY_K = 70;                  // muelle del cuerpo sobre las patas (más alto = más rígido)
export const RAM_BODY_DAMP = 9;                // amortiguación (más bajo = se mece más)
export const RAM_PITCH_FOLLOW = 0.6;           // cuánto se inclina el cuerpo con la cuesta (1 = del todo)
export const RAM_ROT_STEPS = 384;              // ángulos por vuelta de sus piezas (< 1° cada uno: giran suave)
export const RAM_DOME = 1.4;                   // relieve de cúpula con la luz (como las cochinillas, pero a su tamaño)
export const RAM_DOME_RADIUS = 7;              // separación entre los anillos que miden la cúpula (px; más = más redondeado)
```

### rams.ts
```ts
import { Assets, Container, Sprite, Texture } from 'pixi.js';
import { RotSprite, rotated } from './rotsprite';
import { World } from './world/world';
import { Tile } from './world/tiles';
import {
  RAM_ACCEL, RAM_SAG, RAM_STOMP, RAM_BODY_K, RAM_BODY_DAMP, RAM_CELL, RAM_CHANCE, RAM_MAX, RAM_SPEED, RAM_STRIDE, RAM_LIFT,
  RAM_FAR_TINT, RAM_EDGE_DROP, RAM_EDGE_RISE, RAM_PITCH_FOLLOW, RAM_ROT_STEPS, RAMS_ENABLED,
} from './config';

// ── Ram: bicho grande de cuatro patas que pasea por la superficie ──
// Las piezas están dibujadas mirando a la izquierda. Las medidas son en píxeles del dibujo, respecto al suelo bajo el
// centro del cuerpo (CX). En el mundo, cada pieza va a centro + m · (x del dibujo), con m = 1 mirando a la izquierda y
// m = -1 a la derecha.

interface PartDef { tex: string; ax: number; ay: number; w: number; h: number }
const PART: Record<string, PartDef> = {
  body: { tex: 'body', ax: 50, ay: 43.5, w: 100, h: 78 },
  head: { tex: 'head', ax: 62, ay: 40, w: 76, h: 86 },
  fu: { tex: 'front_upper', ax: 8.5, ay: 3, w: 17, h: 27 },
  fl: { tex: 'front_lower', ax: 4.5, ay: 1.5, w: 9, h: 16 },
  hu: { tex: 'hind_upper', ax: 14, ay: 4, w: 28, h: 31 },
  hl: { tex: 'hind_lower', ax: 5, ay: 1, w: 10, h: 22 },
};
const CX = 20;                            // centro del cuerpo (x del dibujo) entre patas delanteras y traseras
const BODY_AT = { x: 5 - CX, y: -50 }, HEAD_AT = { x: 3 - CX, y: -55 };

// Una pata: cadera, sus dos huesos (en reposo), dónde apoya el casco, su turno en el paso y cuándo gira al darse la vuelta
interface LegDef { up: string; lo: string; hip: { x: number; y: number }; b1: { x: number; y: number }; b2: { x: number; y: number }; foot: number; far: boolean; phase: number; turn: number; front: boolean }
const FAR_SHIFT = -5;                     // las patas del otro lado asoman un poco hacia delante
const front = (far: boolean, phase: number): LegDef => ({
  up: 'fu', lo: 'fl', hip: { x: 2.5 - CX + (far ? FAR_SHIFT : 0), y: -34 }, b1: { x: 0, y: 20 }, b2: { x: 0, y: 14 },
  foot: 4 - CX + (far ? FAR_SHIFT : 0), far, phase, turn: far ? 0.16 : 0.1, front: true,
});
const hind = (far: boolean, phase: number): LegDef => ({
  up: 'hu', lo: 'hl', hip: { x: 43.5 - CX + (far ? FAR_SHIFT : 0), y: -44 }, b1: { x: -8, y: 24 }, b2: { x: 0, y: 20.5 },
  foot: 35.5 - CX + (far ? FAR_SHIFT : 0), far, phase, turn: far ? 0.4 : 0.34, front: false,
});
// Orden del paso (como un bisonte al andar): trasera, delantera del mismo lado, trasera del otro, delantera del otro
const LEGS: LegDef[] = [hind(false, 0), front(false, 0.25), hind(true, 0.5), front(true, 0.75)];
const SWING = 0.3;                        // parte del ciclo con el casco en el aire
const TURN_HEAD = 0, TURN_BODY = 0;

interface Leg {
  def: LegDef;
  up: Sprite; lo: Sprite; rUp: RotSprite; rLo: RotSprite;
  fx: number; fy: number;                 // casco (en el mundo)
  sx: number; sy: number;                 // de dónde despegó
  swinging: boolean;
  t: number;                              // avance de la zancada (0..1)
  kx: number; ky: number;                 // rodilla respecto a la cadera, en píxeles enteros (con histéresis)
}

interface Ram {
  key: number;
  x: number; y: number;                   // suelo bajo el centro del cuerpo
  face: number;                           // 1 = mira a la izquierda (como el dibujo), -1 = a la derecha
  pendingTurn?: boolean;                  // quiere darse la vuelta (frenando para hacerlo)
  pitch: number; pv: number;              // inclinación y su velocidad
  vx: number; vy: number;
  ry: number;                             // altura redondeada (con histéresis)
  headA: number; headV: number;           // retraso de la cabeza
  walk: number;
  wantWalk: boolean;
  think: number;
  phase: number;
  graze: number;
  time: number;
  body: Sprite; head: Sprite; rBody: RotSprite; rHead: RotSprite;
  legs: Leg[];
  view: Container;
}

function hash(a: number, b: number, c: number) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const frac = (v: number) => v - Math.floor(v);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smooth = (t: number) => t * t * (3 - 2 * t);
const hyst = (cur: number, v: number) => (Math.abs(v - cur) > 0.7 ? Math.round(v) : cur);

export class Rams {
  readonly container = new Container();
  private list: Ram[] = [];
  private cells = new Set<number>();

  private constructor(private world: World, private seed: number, private tex: Record<string, Texture>) {}

  static async create(world: World, seed: number): Promise<Rams> {
    const tex: Record<string, Texture> = {};
    for (const n of ['body', 'head', 'front_upper', 'front_lower', 'hind_upper', 'hind_lower']) {
      const t = await Assets.load<Texture>(`./assets/rams/ram_${n}.png`);
      t.source.scaleMode = 'nearest';
      tex[n] = t;
    }
    // Las imágenes giradas se preparan al cargar: generarlas en pleno juego (la primera vez que sale cada ángulo)
    // daba tirones, sobre todo las del cuerpo y la cabeza, que son grandes
    if (!RAMS_ENABLED) return new Rams(world, seed, tex);       // desactivados: no hace falta preparar nada
    const STEP = (Math.PI * 2) / RAM_ROT_STEPS;
    for (const [p, d] of Object.entries(PART)) {
      // El cuerpo y la cabeza solo se inclinan un poco; las patas pueden girar más
      const n = p === 'body' || p === 'head' ? Math.ceil(0.7 / STEP) : Math.ceil(1.6 / STEP);
      for (let i = -n; i <= n; i++) rotated(`ram:${p}`, tex[d.tex], d.ax / d.w, d.ay / d.h, i * STEP, RAM_ROT_STEPS);
    }
    return new Rams(world, seed, tex);
  }

  private solid(x: number, y: number) { return this.world.getTile(x, y) !== Tile.Air; }

  /** Suelo en la columna x, buscando desde y0 (si empieza dentro de roca, sube). Infinity = no hay suelo cerca */
  private groundAt(x: number, y0: number, down = 120): number {
    let y = Math.floor(y0), n = 0;
    while (this.solid(x, y) && n < 40) { y--; n++; }
    let m = 0;
    while (!this.solid(x, y) && m < down) { y++; m++; }
    return m >= down ? Infinity : y;
  }

  private sprite(p: string, far: boolean): [Sprite, RotSprite] {
    const d = PART[p];
    const s = new Sprite(this.tex[d.tex]);
    s.anchor.set(d.ax / d.w, d.ay / d.h);
    if (far) s.tint = RAM_FAR_TINT;
    return [s, new RotSprite(s, `ram:${p}`, this.tex[d.tex], d.ax / d.w, d.ay / d.h, RAM_ROT_STEPS)];
  }

  private spawn(cell: number) {
    if (hash(this.seed, cell, 7) > RAM_CHANCE) return;
    const x = Math.round((cell + 0.15 + hash(this.seed, cell, 11) * 0.7) * RAM_CELL);
    const s = this.world.surfaceHeight(x);
    if (!this.world.isLoaded(x - 80, s - 120) || !this.world.isLoaded(x + 80, s + 60)) { this.cells.delete(cell); return; }
    const y = this.groundAt(x, s - 60, 200);
    if (!isFinite(y)) return;
    // Solo en sitios más o menos llanos
    const l = this.groundAt(x - 40, y - 30), r = this.groundAt(x + 40, y - 30);
    if (!isFinite(l) || !isFinite(r) || Math.abs(l - y) > 14 || Math.abs(r - y) > 14) return;

    const view = new Container();
    const legs: Leg[] = LEGS.map((def) => {
      const [lo, rLo] = this.sprite(def.lo, def.far);
      const [up, rUp] = this.sprite(def.up, def.far);
      return { def, up, lo, rUp, rLo, fx: 0, fy: 0, sx: 0, sy: 0, swinging: false, t: 0, kx: def.b1.x, ky: def.b1.y };
    });
    const [body, rBody] = this.sprite('body', false);
    const [head, rHead] = this.sprite('head', false);
    // Orden: patas del otro lado, cuerpo, cabeza, patas de este lado (la parte de abajo detrás de la de arriba)
    for (const L of legs) if (L.def.far) view.addChild(L.lo, L.up);
    view.addChild(body, head);
    for (const L of legs) if (!L.def.far) view.addChild(L.lo, L.up);
    const face = hash(this.seed, cell, 13) < 0.5 ? 1 : -1;
    const ram: Ram = {
      key: cell, x, y, face, pitch: 0, pv: 0, vx: 0, vy: 0, ry: Math.round(y), headA: 0, headV: 0,
      walk: 0, wantWalk: true, think: 2 + hash(this.seed, cell, 17) * 4, phase: 0, graze: 0, time: 0,
      body, head, rBody, rHead, legs, view,
    };
    for (const L of legs) {
      L.fx = x + face * L.def.foot;
      L.fy = this.groundAt(L.fx, y - 30);
      if (!isFinite(L.fy)) L.fy = y;
    }
    this.container.addChild(view);
    this.list.push(ram);
  }

  update(dt: number, viewX: number, viewY: number, viewW: number, viewH: number) {
    dt = Math.min(dt, 1 / 30);
    void viewY; void viewH;
    const cx = viewX + viewW / 2;
    for (let c = Math.floor((viewX - RAM_CELL) / RAM_CELL); c <= Math.floor((viewX + viewW + RAM_CELL) / RAM_CELL); c++) {
      if (this.cells.has(c) || this.list.length >= RAM_MAX) continue;
      this.cells.add(c);
      this.spawn(c);
    }
    for (const r of [...this.list]) {
      if (Math.abs(r.x - cx) > viewW * 2.5) {
        r.view.destroy({ children: true });
        this.list.splice(this.list.indexOf(r), 1);
      }
    }
    for (const c of [...this.cells]) {
      if (Math.abs((c + 0.5) * RAM_CELL - cx) > viewW * 3 && !this.list.some((r) => r.key === c)) this.cells.delete(c);
    }
    for (const r of this.list) this.step(r, dt);
  }

  /** Se da la vuelta: todo se refleja sobre el centro del cuerpo, también los cascos (que siguen apoyados en su
   *  reflejo, en el suelo) y las rodillas. Así la postura es la misma, solo que mirando al otro lado. */
  private turn(r: Ram) {
    r.face = -r.face;
    r.pitch = -r.pitch; r.pv = -r.pv;
    for (const L of r.legs) {
      L.swinging = false;
      L.fx = 2 * r.x - L.fx;
      const g = this.groundAt(L.fx, r.y - 30);
      L.fy = isFinite(g) ? g : r.y;
      L.kx = -L.kx;
    }
    r.think = Math.max(r.think, 1.5);
  }

  /** Hacia dónde mira cada pieza (todas igual) */
  private mirror(r: Ram, _start: number) { return r.face; }

  /** ¿Puede seguir andando hacia fw? Mira el suelo a tramos de 20 px por delante */
  private clearAhead(r: Ram, fw: number) {
    let prev = this.groundAt(r.x, r.y - 20);
    if (!isFinite(prev)) prev = r.y;
    for (let k = 1; k <= 4; k++) {
      const ax = r.x + fw * (CX + 20 + k * 20);
      const ga = this.groundAt(ax, prev - RAM_EDGE_RISE - 2, RAM_EDGE_DROP + RAM_EDGE_RISE + 4);
      if (!isFinite(ga) || ga - prev > RAM_EDGE_DROP || prev - ga > RAM_EDGE_RISE || this.solid(ax, ga - 40)) return false;
      prev = ga;
    }
    return true;
  }

  private step(r: Ram, dt: number) {
    r.time += dt;
    // ── Qué hace: andar un rato o quedarse quieto (a veces pastando); de vez en cuando se da la vuelta ──
    r.think -= dt;
    let wantTurn = false;
    if (r.think <= 0) {
      const h = hash(this.seed, r.key, Math.floor(r.time * 10));
      r.wantWalk = h < 0.6;
      if (h < 0.15) wantTurn = true;
      r.think = r.wantWalk ? 3 + h * 8 : 2 + h * 6;
    }
    const turning = false;
    const fw = -r.face;
    // No caerse por un barranco ni a una cueva, ni meterse contra una pared
    if (!turning && r.wantWalk && !this.clearAhead(r, fw)) wantTurn = true;
    if (wantTurn && !turning) r.pendingTurn = true;
    // Para darse la vuelta primero frena (es pesado); luego gira
    const stopping = !!r.pendingTurn;
    const goalV = r.wantWalk && !stopping ? fw * RAM_SPEED : 0;
    const dv = goalV - r.vx, acc = RAM_ACCEL * dt;
    r.vx += clamp(dv, -acc, acc);
    if (r.pendingTurn && Math.abs(r.vx) < 1.5) { r.pendingTurn = false; this.turn(r); }
    r.walk = Math.min(1, Math.abs(r.vx) / RAM_SPEED);
    r.x += r.vx * dt;
    r.graze += ((!r.wantWalk && r.walk < 0.05 && hash(this.seed, r.key, Math.floor(r.time / 4)) < 0.6 ? 1 : 0) - r.graze) * (1 - Math.exp(-dt * 1.5));

    // ── Paso ──
    r.phase += (Math.abs(r.vx) / RAM_STRIDE) * dt;
    let sag = 0;
    for (const L of r.legs) {
      const d = L.def;
      const m = this.mirror(r, d.turn);
      const homeX = r.x + m * d.foot;
      if (!L.swinging) {
        const p = frac(r.phase + d.phase);
        const walkTurn = r.walk > 0.05 && p >= 1 - SWING && p < 1 - SWING * 0.5;
        // Quieto o dándose la vuelta: recoloca los cascos que han quedado lejos de su sitio, de uno en uno
        const busy = r.legs.filter((o) => o.swinging).length;
        const shuffle = r.walk <= 0.3 && Math.abs(L.fx - homeX) > 5 && busy < 1;
        if (walkTurn || shuffle) { L.swinging = true; L.t = 0; L.sx = L.fx; L.sy = L.fy; }
      }
      if (L.swinging) {
        const dur = r.walk > 0.05 ? clamp((SWING * RAM_STRIDE) / Math.abs(r.vx), 0.3, 0.55) : 0.4;
        L.t = Math.min(1, L.t + dt / dur);
        const tx = homeX + fw * RAM_STRIDE * 0.5 * r.walk;
        let ty = this.groundAt(tx, L.sy - 24);
        if (!isFinite(ty)) ty = L.sy;
        const ex = smooth(L.t);
        const lift = Math.sin(Math.min(1, L.t * 1.15) * Math.PI);
        L.fx = L.sx + (tx - L.sx) * ex;
        L.fy = L.sy + (ty - L.sy) * ex - lift * RAM_LIFT * Math.min(1, Math.abs(tx - L.sx) / 6 + 0.3);
        sag += Math.sin(L.t * Math.PI) * RAM_SAG;
        if (L.t >= 1) { L.swinging = false; L.fx = tx; L.fy = ty; r.vy += RAM_STOMP; }
      }
    }

    // ── Cuerpo: a la altura de los cascos que apoyan, con un muelle blando ──
    let fX = 0, fY = 0, hX = 0, hY = 0;
    for (const L of r.legs) {
      const gy = L.swinging ? this.groundAt(L.fx, L.sy - 24) : L.fy;
      const y = isFinite(gy) ? gy : r.y;
      if (L.def.front) { fX += L.fx / 2; fY += y / 2; } else { hX += L.fx / 2; hY += y / 2; }
    }
    const span = hX - fX;
    let goalPitch = 0;
    if (Math.abs(span) > 12) {
      goalPitch = Math.atan2(hY - fY, span) - Math.atan2(0, span);
      goalPitch = Math.atan2(Math.sin(goalPitch), Math.cos(goalPitch));
      goalPitch = clamp(goalPitch * RAM_PITCH_FOLLOW, -0.3, 0.3);
    }
    r.pv += ((goalPitch - r.pitch) * 25 - r.pv * 9) * dt;
    r.pitch += r.pv * dt;
    const goalY = (fY + hY) / 2 + sag;
    r.vy += ((goalY - r.y) * RAM_BODY_K - r.vy * RAM_BODY_DAMP) * dt;
    r.y += r.vy * dt;

    const cs = Math.cos(r.pitch), sn = Math.sin(r.pitch);
    const off = (m: number, lx: number, ly: number) => ({ x: (m * lx) * cs - ly * sn, y: (m * lx) * sn + ly * cs });
    // Que todas las patas lleguen al suelo: si alguna no alcanza, el cuerpo baja lo que haga falta
    for (const L of r.legs) {
      const d = L.def, h = off(this.mirror(r, d.turn), d.hip.x, d.hip.y);
      const reach = (Math.hypot(d.b1.x, d.b1.y) + Math.hypot(d.b2.x, d.b2.y)) * 0.985;
      const dx = L.fx - (r.x + h.x);
      if (Math.abs(dx) >= reach) continue;
      const needY = L.fy - Math.sqrt(reach * reach - dx * dx) - h.y;
      if (r.y < needY) { r.y = needY; r.vy = Math.max(r.vy, 0); }
    }

    // ── Píxeles: x sin más (al andar cambia de píxel con ritmo regular); y con histéresis (no tiembla al mecerse) ──
    r.ry = hyst(r.ry, r.y);
    const ox = Math.round(r.x), oy = r.ry;
    const at = (m: number, lx: number, ly: number) => { const o = off(m, lx, ly); return { x: ox + Math.round(o.x), y: oy + Math.round(o.y) }; };

    const mb = this.mirror(r, TURN_BODY);
    const b = at(mb, BODY_AT.x, BODY_AT.y);
    r.body.position.set(b.x, b.y); r.body.scale.x = mb >= 0 ? 1 : -1; r.body.rotation = r.pitch;
    // La cabeza pesa: va por detrás del cuerpo al subir y bajar, cabecea al andar y, al darse la vuelta, se levanta un
    // poco mientras cruza por encima del cuerpo
    r.headV += ((r.vy * 0.012 - r.headA) * 40 - r.headV * 6) * dt;
    r.headA += r.headV * dt;
    const mh = this.mirror(r, TURN_HEAD);
    const cross = 0;
    const hd = at(mh, HEAD_AT.x, HEAD_AT.y - cross * 5);
    const sh = mh >= 0 ? 1 : -1;
    const nod = Math.sin(r.phase * Math.PI * 4 + 1.2) * 0.035 * r.walk;
    const grazeNod = r.graze * (-0.3 + Math.sin(r.time * 1.7) * 0.03);
    r.head.position.set(hd.x, hd.y + Math.round(r.graze * 3)); r.head.scale.x = sh;
    r.head.rotation = r.pitch + sh * (nod + grazeNod - r.headA - cross * 0.15);

    for (const L of r.legs) {
      const m = this.mirror(r, L.def.turn);
      const hf = off(m, L.def.hip.x, L.def.hip.y);
      this.leg(L, at(m, L.def.hip.x, L.def.hip.y), { x: r.x + hf.x, y: r.y + hf.y }, m >= 0 ? 1 : -1);
    }
    r.rBody.apply(); r.rHead.apply();
    for (const L of r.legs) { L.rUp.apply(); L.rLo.apply(); }
  }

  /** Coloca una pata con cinemática inversa: la rodilla hacia delante.
   *  Los ángulos salen de las posiciones reales (sin redondear): si salieran de píxeles enteros, cada vez que la
   *  cadera, la rodilla o el casco cambiasen de píxel la pieza saltaría varios grados y volvería (parpadeo).
   *  Solo se redondea dónde se dibuja cada pieza. */
  private leg(L: Leg, hip: { x: number; y: number }, hipF: { x: number; y: number }, f: number) {
    const d = L.def;
    const l1 = Math.hypot(d.b1.x, d.b1.y), l2 = Math.hypot(d.b2.x, d.b2.y);
    let dx = L.fx - hipF.x, dy = L.fy - hipF.y;
    let dist = Math.hypot(dx, dy) || 1e-3;
    const max = l1 + l2 - 0.05, min = Math.abs(l1 - l2) + 0.5;
    if (dist > max) { dx *= max / dist; dy *= max / dist; dist = max; }
    if (dist < min) { dx *= min / dist; dy *= min / dist; dist = min; }
    const base = Math.atan2(dy, dx);
    const a = Math.acos(clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1));
    const k1 = { x: Math.cos(base + a) * l1, y: Math.sin(base + a) * l1 };
    const k2 = { x: Math.cos(base - a) * l1, y: Math.sin(base - a) * l1 };
    const knee = (k1.x - k2.x) * -f > 0 ? k1 : k2;
    // Dónde se dibuja la parte de abajo: la rodilla, a distancia entera de la cadera (con histéresis)
    L.kx = hyst(L.kx, knee.x); L.ky = hyst(L.ky, knee.y);
    const rest1 = Math.atan2(d.b1.y, f * d.b1.x), rest2 = Math.atan2(d.b2.y, f * d.b2.x);
    L.up.position.set(hip.x, hip.y);
    L.up.scale.x = f;
    L.up.rotation = Math.atan2(knee.y, knee.x) - rest1;
    L.lo.position.set(hip.x + L.kx, hip.y + L.ky);
    L.lo.scale.x = f;
    L.lo.rotation = Math.atan2(dy - knee.y, dx - knee.x) - rest2;
  }
}
```

## 3. Luz en la boca de la linterna (antes a 0)

Un punto de luz en la boca de la linterna que iluminaba al personaje. Ocupaba el primer hueco de las luces con sombra.

```ts
export const FLASH_SOURCE_LIGHT = 0;         // luz en la boca de la linterna (ilumina al personaje y lo que tiene cerca)
export const FLASH_SOURCE_RADIUS = 120;
// main.ts
const flashSource = { x: 0, y: 0, radius: FLASH_SOURCE_RADIUS, color: FLASH_COLOR, intensity: 0 };
// cada fotograma, con la linterna encendida:
flashSource.x = ox + Math.cos(ang) * 4; flashSource.y = oy + Math.sin(ang) * 4; flashSource.intensity = FLASH_SOURCE_LIGHT;
```

## 4. Funciones sin uso

### Player.ceilingLow
```ts
  /** ¿Hay un techo bajo aquí o justo delante, de modo que de pie no cabe? */
  private ceilingLow(dir: number): boolean {
    const margin = this.height < PLAYER_HEIGHT ? 6 : 0;    // para salir del agachado hace falta algo más de sitio (así no parpadea)
    const hw = PLAYER_WIDTH / 2;
    let min = Math.min(this.headroom(this.x), this.headroom(this.x - hw), this.headroom(this.x + hw - 1));
    if (dir !== 0) min = Math.min(min, this.headroom(this.x + dir * 12), this.headroom(this.x + dir * 22));
    return min < PLAYER_HEIGHT + margin;
  }
```

### Character.stretch
```ts
  private stretch(p: BodyState, leg: Leg) {
    const hx = p.x + leg.sign * HIP_SIDE * p.facing;
    return Math.hypot(leg.x - hx, leg.y - FOOT_H - this.pelvis.value - HIP_DY);
  }
```

## Luz de prueba (tecla L)

Una luz puntual que seguía al ratón, para probar sombras. Quitada en el refactor. Para volver a ponerla en main.ts:

```ts
// config.ts
export const TEST_LIGHT_KEY = 'KeyL';          // (pruebas) enciende una luz que sigue al ratón

// main.ts, tras crear `mouse`
const testLight = { on: false, light: { x: 0, y: 0, radius: 220, color: 0xffe0b0, intensity: 2.5 } };
window.addEventListener('keydown', (e) => {
  if (e.code !== TEST_LIGHT_KEY || e.repeat) return;
  testLight.on = !testLight.on;
  if (testLight.on) lighting.addLight(testLight.light); else lighting.removeLight(testLight.light);
});
// en draw(), antes de world.applyLighting
if (testLight.on) { testLight.light.x = viewX + mouse.x / ppu; testLight.light.y = viewY + mouse.y / ppu; }
```

## 5. Movimiento clásico (antes `FEEL = false`, tecla P)

El movimiento anterior al físico: velocidad con aceleración fija, sin peso ni inercia del cuerpo, y tropiezos por un equilibrio oculto
(`STUMBLE_*`). Lo sustituyó el movimiento físico (`balance.ts`, `flesh.ts`).

Está entero en `movimiento-clasico/`: `player.ts` y `character.ts` tal como estaban en el commit `6011d55`, antes de empezar el físico.
Para volver a él:

- Lo más fácil para probarlo: `git checkout 6011d55`.
- En el código de ahora: poner esos dos archivos en `src/entities/`, añadir la config de abajo y, en `main.ts`, cambiar `player.lunge` y
  `player.shove` por sumar a `player.vx`, `character.punch(side)` por `character.punch()` y quitar `player.feelBody` y
  la comprobación de `player.steering`. El compilador señala justo esas líneas.

### Config que ya no está (`config.ts`)
```ts
export const PLAYER_ACCEL = 700;              // lo rápido que arranca en el suelo
export const PLAYER_FRICTION = 900;           // lo rápido que frena en el suelo al soltar la tecla
export const JUMP_HORIZONTAL = 130;          // impulso hacia delante al saltar con A o D pulsada (píxeles por segundo). Se conserva en el aire
export const STUMBLE_AT = 0.6;                // a partir de aquí tropieza
export const BALANCE_RECOVER = 0.5;           // lo que se recupera por segundo
export const STUMBLE_SLOPE = 0.6;             // corriendo cuesta abajo por encima de esta pendiente se va desequilibrando...
export const STUMBLE_SLOPE_RATE = 3;          // ...a este ritmo (por segundo y por cada 1.0 de pendiente de más)
export const STUMBLE_LAND_VY = 330;           // aterrizar más rápido que esto desequilibra...
export const STUMBLE_LAND_RANGE = 400;        // ...y esto más rápido ya es tropiezo seguro (corriendo, x1.6)
export const STUMBLE_HIT_SPEED = 60;          // chocar con roca yendo más rápido que esto desequilibra...
export const STUMBLE_HIT_RANGE = 60;          // ...y esto más rápido ya es tropiezo seguro
export const STUMBLE_TIME = 0.55;             // lo que dura el tropiezo (s)
export const STUMBLE_SPEED_LOSS = 0.45;       // velocidad que pierde al tropezar
export const STUMBLE_PITCH = 0.5;             // cuánto se le va el torso hacia delante (radianes)
export const CAMERA_FOLLOW = 18;              // lo rápido que la cámara sigue al personaje
export const ARM_AIR_RISE = -0.5;             // ángulo de los brazos al subir (negativo = hacia atrás)
export const ARM_AIR_FALL = 0.35;             // y al caer (positivo = hacia delante)
export const JET_WOBBLE_STIFF = 55;          // jetpack: fuerza con la que el cuerpo vuelve a su inclinación (más bajo = más flojo)
export const JET_WOBBLE_DAMP = 3.2;           // amortiguación del bamboleo (más bajo = rebota más)
export const JET_SWAY = 0.004;                // cuánto se queda atrás el cuerpo al acelerar de lado
export const JET_TURBULENCE = 1.5;              // sacudidas mientras el motor empuja
export const JET_TILT = 0.4;                  // inclinación del cuerpo hacia donde empuja (radianes)
```
