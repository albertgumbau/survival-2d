import { BufferImageSource, Container, Sprite, Texture } from 'pixi.js';
import type { RotSprite } from '../../render/rotsprite';
import { clamp } from '../../util/math';
import { rnd } from '../../util/random';
import { isGround } from '../../world/tiles';
import type { World } from '../../world/world';

// Los trozos que se le sueltan a un muerto al consumirse. Cada poco se mira qué queda de él: lo que ya no está unido a nada que
// toque el suelo se corta y cae como un cuerpo rígido (gira, choca, rueda y se para), y se sigue quemando hasta que no queda nada.
// Barato: la cuenta se hace unas pocas veces por segundo, y un trozo quieto no calcula nada ni se vuelve a pintar salvo al quemarse.

const GW = 168, GH = 120;       // el trozo de mundo que se mira alrededor del cuerpo (px)
const GRAVITY = 620, BOUNCE = 0.18, GRIP = 0.55;
const MOST = 28;                // trozos a la vez
const TINY = 4;                 // con menos píxeles que esto no cae: se hace humo
const TURNS = 32;               // giros distintos en que se dibuja
const BURN = 0.12;              // cada cuánto se consume un poco más (s)

interface Crumb {
  x: number; y: number; vx: number; vy: number; a: number; w: number; inertia: number;
  sw: number; sh: number; px: number; py: number;              // su dibujo sin girar, y el píxel del centro
  color: Uint32Array; relief: Uint32Array; die: Float32Array;  // cuándo se consume cada píxel (s)
  hull: { x: number; y: number }[];
  age: number; life: number; burnT: number; rest: number; /** s que lleva apoyado en el cuerpo: al poco resbala y sigue cayendo */ lean: number; kick: number; turn: number;
  n: number; skin: Sprite; bump: Sprite;
}

export class Crumbs {
  /** Los trozos, y su relieve (van en la capa de los ghouls) */
  readonly container = new Container(); readonly relief = new Container();
  onAsh: ((x: number, y: number) => void) | null = null;
  private live: Crumb[] = [];
  get count() { return this.live.length; }

  // Lo que queda del cuerpo, píxel a píxel del mundo. label: 0 = nada, 1 = sin mirar, 2 = se sostiene, más = trozo suelto
  private gx = 0; private gy = 0; private filled = false;
  private label = new Uint8Array(GW * GH); private color = new Uint32Array(GW * GH); private bump = new Uint32Array(GW * GH);
  private stack = new Int32Array(GW * GH);

  constructor(private world: World) { this.container.visible = this.relief.visible = false; }

  private rock(x: number, y: number) { return isGround(this.world.getTile(x, y)); }
  /** Lo que para a un trozo: el suelo y lo que queda del cuerpo */
  private solid(c: Crumb, x: number, y: number) {
    if (this.rock(x, y)) return true;
    if (c.lean > 0.35) return false;
    const i = Math.floor(x) - this.gx, j = Math.floor(y) - this.gy;
    return this.filled && i >= 0 && j >= 0 && i < GW && j < GH && this.label[j * GW + i] === 2;
  }

  /** El cuerpo se ha movido o ya no está */
  forget() { this.filled = false; }

  /** Suelta lo que haya quedado en el aire. rots = sus piezas, de atrás adelante; (x, y) = por dónde está */
  shed(rots: RotSprite[], x: number, y: number) {
    const { label, color, bump, stack } = this, gx = this.gx = Math.round(x) - GW / 2, gy = this.gy = Math.round(y) - GH / 2;
    label.fill(0); this.filled = true;
    for (const r of rots) r.pixels((wx, wy, c, b) => {
      const i = wx - gx, j = wy - gy;
      if (i < 1 || j < 1 || i >= GW - 1 || j >= GH - 1) return;
      const k = j * GW + i; label[k] = 1; color[k] = c; bump[k] = b;
    });
    /** Marca con n todo lo unido a k. Devuelve cuántos son (quedan en stack) */
    const flood = (k: number, n: number) => {
      let top = 1; stack[0] = k; label[k] = n;
      for (let at = 0; at < top; at++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const q = stack[at] + b * GW + a; if (label[q] === 1) { label[q] = n; stack[top++] = q; } }
      return top;
    };
    // (solo hace falta mirar el suelo bajo los píxeles que no tienen cuerpo debajo)
    for (let k = GW; k < GW * (GH - 1); k++) if (label[k] === 1 && !label[k + GW] && (this.rock(gx + k % GW + 0.5, gy + (k / GW | 0) + 1.5) || this.rock(gx + k % GW + 0.5, gy + (k / GW | 0) + 2.5))) flood(k, 2);
    let n = 2, loose = false;
    for (let k = GW; k < GW * (GH - 1); k++) {
      if (label[k] !== 1) continue;
      n = Math.min(250, n + 1); loose = true;
      const size = flood(k, n);
      if (size < TINY || this.live.length >= MOST) this.onAsh?.(gx + k % GW, gy + (k / GW | 0)); else this.add(size);
    }
    if (loose) for (const r of rots) r.cut((wx, wy) => {
      const i = wx - gx, j = wy - gy;
      if (i < 1 || j < 1 || i >= GW - 1 || j >= GH - 1) return false;
      // (un píxel de margen: girada, la pieza no cae exacta en la cuadrícula; y lo que toca un trozo es siempre suyo)
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (label[(j + b) * GW + i + a] > 2) return true;
      return false;
    });
  }

  /** Un trozo nuevo con los `size` primeros píxeles de stack */
  private add(size: number) {
    const { stack, color, bump, gx, gy } = this;
    let i0 = GW, i1 = 0, j0 = GH, j1 = 0, mx = 0, my = 0;
    for (let q = 0; q < size; q++) { const i = stack[q] % GW, j = stack[q] / GW | 0; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); mx += i; my += j; }
    const sw = i1 - i0 + 1, sh = j1 - j0 + 1, px = Math.round(mx / size + 0.5) - i0, py = Math.round(my / size + 0.5) - j0;
    const C = new Uint32Array(sw * sh), B = new Uint32Array(sw * sh), die = new Float32Array(sw * sh), ids: number[] = [];
    let inertia = 0;
    for (let q = 0; q < size; q++) { const k = stack[q], i = k % GW - i0, j = (k / GW | 0) - j0, at = j * sw + i; C[at] = color[k]; B[at] = bump[k]; ids.push(at); inertia += (i + 0.5 - px) ** 2 + (j + 0.5 - py) ** 2; }
    // Se consume de fuera adentro, a bocados: siempre queda un solo trozo, cada vez más pequeño
    const s0 = rnd(0, 9), s1 = rnd(0, 9), full = (i: number, j: number) => i >= 0 && j >= 0 && i < sw && j < sh && C[j * sw + i] !== 0;
    const when = ids.map((at) => {
      const i = at % sw, j = at / sw | 0;
      let deep = 5;
      for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) if (!full(i + a, j + b)) deep = Math.min(deep, Math.hypot(a, b));
      return { at, v: deep + 0.7 * (Math.sin(i * 0.8 + j * 0.3 + s0) + Math.sin(j * 0.9 - i * 0.25 + s1)) };
    }).sort((a, b) => a.v - b.v);
    const life = clamp(1.6 + size * 0.014, 1.8, 4.5) * rnd(0.85, 1.2);
    when.forEach(({ at }, k) => { die[at] = life * (0.2 + 0.8 * (k + 1) / size); });
    const N = [16, 32, 64, 128].find((s) => s >= 2 * Math.hypot(Math.max(px, sw - px), Math.max(py, sh - py)) + 2) ?? 128, [skin, bumpy] = this.pair(N);
    const c: Crumb = { x: gx + i0 + px, y: gy + j0 + py, vx: rnd(-16, 16), vy: 0, a: 0, w: rnd(-2, 2), inertia: Math.max(2, inertia / size), sw, sh, px, py, color: C, relief: B, die, hull: [], age: 0, life, burnT: BURN, rest: 0, lean: 0, kick: 0, turn: 0, n: N, skin, bump: bumpy };
    this.live.push(c); this.outline(c); this.paint(c); this.place(c);
    this.container.visible = this.relief.visible = true;
  }

  /** Los puntos que más sobresalen de lo que le queda: con esos choca */
  private outline(c: Crumb) {
    const best = Array.from({ length: 8 }, () => ({ v: -Infinity, x: 0, y: 0 }));
    for (let k = 0; k < c.die.length; k++) {
      if (c.die[k] <= c.age) continue;
      const x = k % c.sw + 0.5 - c.px, y = (k / c.sw | 0) + 0.5 - c.py;
      for (let d = 0; d < 8; d++) { const v = x * COS[d] + y * SIN[d], b = best[d]; if (v > b.v) { b.v = v; b.x = x; b.y = y; } }
    }
    c.hull = best.filter((b, i) => b.v > -Infinity && best.findIndex((o) => o.x === b.x && o.y === b.y) === i);
  }

  private paint(c: Crumb) {
    const { n: N, sw, sh, px, py, age } = c, a = c.turn / TURNS * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const A = c.skin.texture.source, B = c.bump.texture.source, out = new Uint32Array((A.resource as Uint8Array).buffer), rel = new Uint32Array((B.resource as Uint8Array).buffer);
    for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) {
      const dx = i + 0.5 - N / 2, dy = j + 0.5 - N / 2, x = Math.floor(ca * dx + sa * dy + px), y = Math.floor(ca * dy - sa * dx + py), k = y * sw + x;
      const left = x < 0 || y < 0 || x >= sw || y >= sh ? 0 : c.die[k] - age;
      if (left <= 0) { out[o] = rel[o] = 0; continue; }
      const q = left < 0.3 ? 0.32 : left < 0.55 ? 0.62 : 1, v = c.color[k];
      out[o] = q === 1 ? v : ((v & 0xff000000) | (v >>> 16 & 255) * q << 16 | (v >>> 8 & 255) * q << 8 | (v & 255) * q) >>> 0;
      rel[o] = c.relief[k];
    }
    A.update(); B.update();
  }
  private place(c: Crumb) { const x = Math.round(c.x) - c.n / 2, y = Math.round(c.y) - c.n / 2; c.skin.position.set(x, y); c.bump.position.set(x, y); }

  // Las imágenes se reaprovechan: hay de cuatro tamaños, y así no se crean ni se tiran en plena partida
  private spare: [Sprite, Sprite][] = [];
  private pair(n: number): [Sprite, Sprite] {
    const at = this.spare.findIndex(([s]) => s.texture.width === n), mk = (to: Container) => to.addChild(new Sprite(new Texture({ source: new BufferImageSource({ resource: new Uint8Array(n * n * 4), width: n, height: n, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode: 'nearest' }) })));
    const p = at < 0 ? [mk(this.container), mk(this.relief)] as [Sprite, Sprite] : this.spare.splice(at, 1)[0];
    p[0].visible = p[1].visible = true;
    return p;
  }
  private drop(c: Crumb) { c.skin.visible = c.bump.visible = false; this.spare.push([c.skin, c.bump]); }

  /** p = el personaje: al pasar corriendo les da con los pies */
  update(dt: number, p: { x: number; y: number; vx: number }) {
    if (!this.live.length) return;
    dt = Math.min(dt, 1 / 30);
    this.live = this.live.filter((c) => {
      c.age += dt; c.kick -= dt;
      if (c.age >= c.life) { this.onAsh?.(c.x, c.y); this.drop(c); return false; }
      let dirty = false;
      if ((c.burnT -= dt) <= 0) {
        c.burnT = BURN;
        const was = c.age - BURN;
        let n = 0, hit = -1;
        for (let k = 0; k < c.die.length; k++) if (c.die[k] > was && c.die[k] <= c.age && Math.random() * ++n < 1) hit = k;
        if (hit >= 0) { const [x, y] = this.at(c, hit % c.sw + 0.5 - c.px, (hit / c.sw | 0) + 0.5 - c.py); this.onAsh?.(x, y); this.outline(c); }
        dirty = true;
        if (c.rest > 0.25 && !c.hull.some((h) => { const [x, y] = this.at(c, h.x, h.y); return this.solid(c, x, y + 1.5); })) c.rest = 0;      // (se ha quemado lo que lo sostenía)
      }
      if (c.kick <= 0 && Math.abs(p.vx) > 40 && Math.abs(p.x - c.x) < 9 && Math.abs(p.y - c.y) < 14) { c.vx += p.vx * rnd(0.4, 0.8); c.vy -= rnd(25, 60); c.w += rnd(-5, 5); c.rest = 0; c.kick = 0.4; }
      if (c.rest <= 0.25) {
        for (let k = 0; k < 2; k++) this.step(c, dt / 2);
        const t = c.a / (Math.PI * 2) * TURNS;
        if (Math.abs(t - c.turn) > 0.7) { c.turn = Math.round(t); dirty = true; }
        this.place(c);
      }
      if (dirty) this.paint(c);
      return true;
    });
    this.container.visible = this.relief.visible = this.live.length > 0;
  }
  private at(c: Crumb, x: number, y: number): [number, number] { const ca = Math.cos(c.a), sa = Math.sin(c.a); return [c.x + ca * x - sa * y, c.y + sa * x + ca * y]; }

  private step(c: Crumb, dt: number) {
    c.vy = Math.min(c.vy + GRAVITY * dt, 420); c.w *= Math.exp(-dt * 0.8);
    c.x += c.vx * dt; c.y += c.vy * dt; c.a += c.w * dt;
    let touch = false, body = false, up = 0, side = 0;
    for (const h of c.hull) {
      const [x, y] = this.at(c, h.x, h.y);
      if (!this.solid(c, x, y)) continue;
      // Por dónde se sale antes: hacia arriba o hacia un lado
      let nx = 0, ny = 0, d = 1;
      for (; d <= 6 && !nx && !ny; d++) { if (!this.solid(c, x, y - d)) ny = -1; else if (d > 2 && !this.solid(c, x - d, y)) nx = -1; else if (d > 2 && !this.solid(c, x + d, y)) nx = 1; }
      if (!nx && !ny) continue;
      touch = true; body ||= !this.rock(x, y);
      if (ny) up = Math.max(up, d - 1 - (1 - (y - Math.floor(y)))); else side = nx * (d - 1);
      const rx = x - c.x, ry = y - c.y, vx = c.vx - c.w * ry, vy = c.vy + c.w * rx, vn = vx * nx + vy * ny;
      if (vn >= 0) continue;
      const cn = rx * ny - ry * nx, j = -(1 + (vn < -60 ? BOUNCE : 0)) * vn / (1 + cn * cn / c.inertia);
      const tx = -ny, ty = nx, ct = rx * ty - ry * tx, f = clamp(-(vx * tx + vy * ty) / (1 + ct * ct / c.inertia), -GRIP * j, GRIP * j);
      c.vx += nx * j + tx * f; c.vy += ny * j + ty * f; c.w += (cn * j + ct * f) / c.inertia;
    }
    c.y -= Math.min(up, 1.5); c.x += clamp(side, -1.5, 1.5);
    c.w = clamp(c.w, -14, 14);
    c.rest = touch && Math.hypot(c.vx, c.vy) < 14 && Math.abs(c.w) < 1.2 ? c.rest + dt : 0;
    if (body) { c.lean += dt; c.rest = 0; }
    if (c.rest > 0.25) c.vx = c.vy = c.w = 0;
  }
}
const COS = Array.from({ length: 8 }, (_, i) => Math.cos(i * Math.PI / 4)), SIN = Array.from({ length: 8 }, (_, i) => Math.sin(i * Math.PI / 4));
