import { Assets, Container, Sprite, Texture } from 'pixi.js';
import { World } from '../world/world';
import { isGround } from '../world/tiles';
import { RotSprite } from '../render/rotsprite';
import { BodyState } from './character';
import {
  CRITTER_CELL, CRITTER_CHANCE, CRITTER_SPEED, CRITTER_FLEE_SPEED, CRITTER_FLEE_DIST, CRITTER_GRAVITY, CRITTER_BOUNCE, CRITTER_SLIDE, CRITTER_HIT_LIFT,
  CRITTER_CEILING_DROP, CRITTER_MAX, CRITTER_CAVE_DEPTH, CRITTER_CEILING_SPAWN, CRITTER_PUSH,
} from '../config';

// Cochinillas: tres segmentos (cabeza, cuerpo, culo) unidos como una cadena.
//   - Andando: la cabeza avanza por la superficie de la roca siguiendo su normal (sube paredes, anda por el techo)
//     y los otros dos la siguen, cada uno pegado a la superficie que tiene debajo.
//   - Ragdoll: si pierde el suelo (o el jugador le da una patada) cada segmento es un punto con gravedad (Verlet),
//     unidos por distancias fijas y chocando con la roca. Cuando se queda quieta junto a una superficie, se agarra otra vez.
// IA: totalmente inofensiva. Vaga, se para a ratos, y si el jugador se acerca muchísimo se aparta (en el techo, a veces
// del susto se suelta y cae).

interface Seg {
  x: number; y: number;          // centro
  px: number; py: number;        // posición anterior (Verlet)
  nx: number; ny: number;        // normal de la superficie en la que se apoya
  r: number;                     // distancia del centro a la superficie (las patas tocan)
  angle: number;                 // giro dibujado (suavizado)
  sprite: Sprite; rot: RotSprite;
}

interface Critter {
  key: string;
  segs: Seg[];                   // 0 = cabeza, 1 = cuerpo, 2 = culo
  dist: number[];                // distancia cabeza-cuerpo y cuerpo-culo
  dir: number;                   // hacia qué lado anda sobre la superficie (1 / -1)
  mode: 'crawl' | 'ragdoll';
  speed: number;
  think: number;                 // tiempo hasta la próxima decisión
  flee: number;                  // tiempo que le queda huyendo
  still: number;                 // tiempo que lleva quieto en ragdoll
  phase: number;                 // ciclo de las patas
}

const PARTS = ['head', 'body', 'butt'] as const;
const RADIUS = [9, 9, 6];        // centro → patas, para cada segmento
const LINKS = [13, 11];          // distancia entre centros (se solapan un poco)

function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c + 0x1b873593, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

export class Critters {
  readonly container = new Container();
  private list: Critter[] = [];
  private cells = new Set<string>();
  private time = 0;

  private constructor(private world: World, private seed: number, private tex: Record<string, Texture>) {}

  static async create(world: World, seed: number): Promise<Critters> {
    const tex: Record<string, Texture> = {};
    for (const p of PARTS) {
      const t = await Assets.load<Texture>(`./assets/critters/cochineal_${p}.png`);
      t.source.scaleMode = 'nearest';
      tex[p] = t;
    }
    return new Critters(world, seed, tex);
  }

  get textures(): Texture[] { return Object.values(this.tex); }

  private solid(x: number, y: number) { return isGround(this.world.getTile(x, y)); }

  /** Normal de la superficie cerca de (x, y): apunta hacia el aire. null = no hay roca cerca (está en el aire) */
  private normal(x: number, y: number, reach: number): [number, number] | null {
    let sx = 0, sy = 0;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
      for (let d = 1; d <= reach; d++) {
        if (this.solid(x + dx * d, y + dy * d)) { const w = reach + 1 - d; sx -= dx * w; sy -= dy * w; break; }
      }
    }
    const l = Math.hypot(sx, sy);
    return l < 1e-3 ? null : [sx / l, sy / l];
  }

  /** Pega el segmento a la superficie: a distancia r de la roca a lo largo de su normal. false = no hay superficie */
  private snap(s: Seg, reach = s.r + 6): boolean {
    // Si está metido en la roca, primero sale hacia el aire
    for (let i = 0; i < 12 && this.solid(s.x, s.y); i++) { s.x += s.nx; s.y += s.ny; }
    for (let d = 0; d <= reach; d += 0.5) {
      if (this.solid(s.x - s.nx * d, s.y - s.ny * d)) {
        const k = d - s.r;
        s.x -= s.nx * k; s.y -= s.ny * k;
        return true;
      }
    }
    return false;
  }

  private updateNormal(s: Seg): boolean {
    const n = this.normal(s.x, s.y, s.r + 5);
    if (!n) return false;
    // Se suaviza un poco (si no, en las esquinas de píxel tiembla)
    const nx = s.nx * 0.4 + n[0] * 0.6, ny = s.ny * 0.4 + n[1] * 0.6, l = Math.hypot(nx, ny) || 1;
    s.nx = nx / l; s.ny = ny / l;
    return true;
  }

  /** Intenta poner una cochinilla en la celda (si toca por el hash y hay una superficie donde agarrarse) */
  private spawn(cx: number, cy: number) {
    const key = `${cx},${cy}`;
    if (hash(this.seed, cx, cy) > CRITTER_CHANCE) return;
    // La mayoría en el techo; el resto en el suelo
    const ceiling = hash(this.seed, cx * 11 + 3, cy * 17 + 5) < CRITTER_CEILING_SPAWN;
    for (let a = 0; a < 24; a++) {
      const x = (cx + hash(this.seed + a, cx, cy * 3 + 1)) * CRITTER_CELL;
      let y = (cy + hash(this.seed + a, cx * 7 + 2, cy)) * CRITTER_CELL;
      if (this.solid(x, y)) continue;
      // Desde un hueco de aire, hacia arriba hasta el techo (o hacia abajo hasta el suelo)
      const step = ceiling ? -1 : 1;
      let d = 0;
      while (d < 220 && !this.solid(x, y + step * d)) d++;
      if (d >= 220 || d < 4) continue;
      y += step * (d - 8);
      // Solo en cuevas: bajo la superficie
      if (y < this.world.surfaceHeight(x) + CRITTER_CAVE_DEPTH) continue;
      const n = this.normal(x, y, 30);
      if (!n) continue;
      const dir = hash(this.seed, cx + 5, cy) < 0.5 ? -1 : 1;
      const segs: Seg[] = [];
      let ok = true;
      for (let i = 0; i < 3; i++) {
        const sprite = new Sprite(this.tex[PARTS[i]]);
        sprite.anchor.set(0.5);
        const s: Seg = { x, y, px: x, py: y, nx: n[0], ny: n[1], r: RADIUS[i], angle: 0, sprite,
          rot: new RotSprite(sprite, `critter:${PARTS[i]}`, this.tex[PARTS[i]], 0.5, 0.5) };
        if (i > 0) {
          // Detrás del anterior, a lo largo de la superficie
          const prev = segs[i - 1], tx = -prev.ny * dir, ty = prev.nx * dir;
          s.x = prev.x - tx * LINKS[i - 1]; s.y = prev.y - ty * LINKS[i - 1];
          s.nx = prev.nx; s.ny = prev.ny;
        }
        if (!this.snap(s, 40) || !this.updateNormal(s) || !this.snap(s)) { ok = false; break; }
        s.px = s.x; s.py = s.y;
        segs.push(s);
      }
      if (!ok) continue;
      // Tiene que haber quedado de verdad en un techo (o en un suelo): si es una pared, se prueba otro sitio
      if (ceiling ? segs[1].ny < 0.5 : segs[1].ny > -0.5) { for (const s of segs) s.sprite.destroy(); continue; }
      const c: Critter = { key, segs, dist: [...LINKS], dir, mode: 'crawl', speed: CRITTER_SPEED, think: 1 + hash(this.seed, cx, cy + 9) * 3, flee: 0, still: 0, phase: 0 };
      // Orden de dibujo: el culo detrás y la cabeza delante
      for (let i = 2; i >= 0; i--) this.container.addChild(segs[i].sprite);
      this.list.push(c);
      return;
    }
  }

  private remove(c: Critter) {
    for (const s of c.segs) { this.container.removeChild(s.sprite); s.sprite.destroy(); }
    this.list.splice(this.list.indexOf(c), 1);
    this.cells.delete(c.key);
  }

  /** Darse la vuelta: los segmentos se reflejan alrededor del cuerpo a lo largo de la superficie (la cabeza pasa al
   *  otro lado de golpe, como el giro del personaje). Así nunca anda hacia atrás ni se pone del revés. */
  private turn(c: Critter) {
    c.dir = -c.dir;
    if (c.mode !== 'crawl') return;
    const m = c.segs[1], tx = -m.ny, ty = m.nx;
    for (const s of c.segs) {
      const along = (s.x - m.x) * tx + (s.y - m.y) * ty;
      s.x -= 2 * along * tx; s.y -= 2 * along * ty;
      if (s !== m) { s.nx = m.nx; s.ny = m.ny; this.snap(s, s.r + 10); this.updateNormal(s); }
      s.px = s.x; s.py = s.y;
    }
  }

  /** Un golpe en (x, y): si hay una criatura ahí, sale despedida en la dirección (dx, dy). true = le ha dado */
  hitAt(x: number, y: number, dx: number, dy: number, force: number): boolean {
    for (const c of this.list) {
      if (!c.segs.some((s) => Math.hypot(s.x - x, s.y - y) < s.r + 4)) continue;
      // Sale despedida en la dirección del golpe y siempre algo hacia arriba (vuela un poco); la cabeza más que la cola,
      // así gira en el aire
      const kx = dx * force, ky = dy * force * 0.6 - CRITTER_HIT_LIFT;
      c.mode = 'ragdoll'; c.still = 0;
      c.segs.forEach((s, i) => { const f = 1.2 - i * 0.2; s.px = s.x - (kx * f) / 60; s.py = s.y - (ky * f) / 60; });
      c.flee = 1.5;
      return true;
    }
    return false;
  }

  private toRagdoll(c: Critter, kx = 0, ky = 0) {
    c.mode = 'ragdoll'; c.still = 0;
    for (const s of c.segs) { s.px = s.x - kx / 60; s.py = s.y - ky / 60; }
  }

  /** Un paso de la cabeza por la superficie (1 píxel o menos). false = se ha quedado sin suelo */
  private crawlStep(c: Critter, step: number): boolean {
    const h = c.segs[0];
    if (!this.updateNormal(h)) return false;
    h.x += -h.ny * c.dir * step; h.y += h.nx * c.dir * step;
    if (!this.updateNormal(h) || !this.snap(h)) return false;
    // El resto sigue al de delante a su distancia, y se pega a su superficie
    for (let i = 1; i < 3; i++) {
      const a = c.segs[i - 1], s = c.segs[i];
      const dx = s.x - a.x, dy = s.y - a.y, l = Math.hypot(dx, dy) || 1;
      s.x = a.x + (dx / l) * c.dist[i - 1]; s.y = a.y + (dy / l) * c.dist[i - 1];
      // Si pierde la superficie o se ha doblado por delante del anterior, vuelve a su sitio detrás de él
      const ahead = ((s.x - a.x) * -a.ny + (s.y - a.y) * a.nx) * c.dir > 0;
      if (ahead || !this.updateNormal(s) || !this.snap(s)) this.layBehind(c, i);
    }
    return true;
  }

  /** Pone el segmento i detrás del anterior, a su distancia, a lo largo de la superficie, y lo pega a ella */
  private layBehind(c: Critter, i: number): boolean {
    const a = c.segs[i - 1], s = c.segs[i];
    s.x = a.x + a.ny * c.dir * c.dist[i - 1]; s.y = a.y - a.nx * c.dir * c.dist[i - 1];
    s.nx = a.nx; s.ny = a.ny;
    return this.snap(s, s.r + 10) && this.updateNormal(s) && this.snap(s);
  }

  private ragdoll(c: Critter, dt: number) {
    const g = CRITTER_GRAVITY * dt * dt;
    let moving = 0;
    // Velocidad del fotograma (con gravedad). Si va rápida, el movimiento se parte en pasos de 1.5 px como mucho y en
    // cada uno se mira el choque: si no, cayendo de muy alto atravesaría el suelo
    let maxV = 0;
    for (const s of c.segs) {
      const vx = (s.x - s.px) * 0.995, vy = (s.y - s.py) * 0.995 + g;
      s.px = s.x - vx; s.py = s.y - vy;
      moving = Math.max(moving, Math.hypot(vx, vy) / dt);
      maxV = Math.max(maxV, Math.hypot(vx, vy));
    }
    const sub = Math.min(12, Math.max(1, Math.ceil(maxV / 1.5)));
    for (let k = 0; k < sub; k++) {
    for (const s of c.segs) {
      const mx = (s.x - s.px) / sub, my = (s.y - s.py) / sub;
      s.x += mx; s.y += my; s.px += mx; s.py += my;
    }
    for (let it = 0; it < (sub > 1 ? 2 : 4); it++) {
      // Distancias fijas entre segmentos
      for (let i = 0; i < 2; i++) {
        const a = c.segs[i], b = c.segs[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, k = (l - c.dist[i]) / l / 2;
        a.x += dx * k; a.y += dy * k; b.x -= dx * k; b.y -= dy * k;
      }
      // Choque con la roca: cada segmento es un círculo; si toca, sale por la normal y pierde velocidad (rozamiento)
      for (const s of c.segs) {
        const rr = s.r * 0.75;
        const n = this.normal(s.x, s.y, Math.ceil(rr));
        if (!n) continue;
        // Velocidad antes de sacarlo de la roca (para el rebote)
        const vx0 = s.x - s.px, vy0 = s.y - s.py;
        let pushed = false;
        for (let i = 0; i < 6; i++) {
          let hit = false;
          for (let k = 0; k < 8 && !hit; k++) { const a = (k / 8) * Math.PI * 2; hit = this.solid(s.x + Math.cos(a) * rr, s.y + Math.sin(a) * rr); }
          if (!hit) break;
          s.x += n[0] * 0.5; s.y += n[1] * 0.5;
          pushed = true;
        }
        if (pushed) {
          // Rebota: lo que iba contra la roca sale hacia fuera (con pérdida) y lo que iba a lo largo roza
          const vn = vx0 * n[0] + vy0 * n[1];
          let vx = vx0, vy = vy0;
          if (vn < 0) { vx -= (1 + CRITTER_BOUNCE) * vn * n[0]; vy -= (1 + CRITTER_BOUNCE) * vn * n[1]; }
          const vt = vx * -n[1] + vy * n[0], vn2 = vx * n[0] + vy * n[1];
          vx = n[0] * vn2 - n[1] * vt * CRITTER_SLIDE; vy = n[1] * vn2 + n[0] * vt * CRITTER_SLIDE;
          s.px = s.x - vx; s.py = s.y - vy;
        }
        s.nx = n[0]; s.ny = n[1];
      }
    }
    }
    // Rozamiento estático: apoyada en la roca y yendo despacio, se queda quieta (si no, resbala sin fin por las cuestas)
    for (const s of c.segs) {
      const touching = !!this.normal(s.x, s.y, Math.ceil(s.r * 0.75) + 1);
      if (touching && Math.hypot(s.x - s.px, s.y - s.py) / dt < 30) { s.px = s.x; s.py = s.y; }
    }
    // Quieto y apoyado: se da la vuelta y vuelve a andar
    c.still = moving < 12 ? c.still + dt : 0;
    if (c.still > 0.5) {
      // Se agarra con la cabeza y el cuerpo, y el resto se recoloca en fila detrás de la cabeza (si no, un segmento
      // que ha caído doblado se queda girado para siempre)
      const saved = c.segs.map((s) => [s.x, s.y, s.nx, s.ny]);
      const h = c.segs[0], m = c.segs[1];
      let ok = this.updateNormal(h) && this.snap(h) && this.updateNormal(m);
      if (ok) {
        // Anda hacia donde ha quedado la cabeza
        c.dir = (h.x - m.x) * -m.ny + (h.y - m.y) * m.nx >= 0 ? 1 : -1;
        m.nx = h.nx; m.ny = h.ny;
        ok = this.layBehind(c, 1) && this.layBehind(c, 2);
      }
      if (ok) {
        for (const s of c.segs) { s.px = s.x; s.py = s.y; }
        c.mode = 'crawl'; c.think = 0.6;
      } else {
        c.segs.forEach((s, i) => { [s.x, s.y, s.nx, s.ny] = saved[i]; });
        c.still = 0;
      }
    }
  }

  /** En ragdoll, el cuerpo del jugador (su caja) la aparta y le pasa su velocidad: se la puede empujar y patear */
  private pushOut(c: Critter, p: BodyState, pcx: number, pcy: number, dt: number) {
    for (const s of c.segs) {
      const rr = s.r * 0.75;
      const qx = Math.max(pcx - 7, Math.min(pcx + 7, s.x)), qy = Math.max(pcy - 35, Math.min(pcy + 35, s.y));
      let dx = s.x - qx, dy = s.y - qy, d = Math.hypot(dx, dy);
      if (d >= rr) continue;
      if (d < 1e-3) { dx = s.x >= pcx ? 1 : -1; dy = 0; d = 1; }   // el centro dentro de la caja: sale por el lado
      const k = (rr - d) / d;
      s.x += dx * k; s.y += dy * k;
      // Hereda la velocidad del jugador (si va hacia ella), con un poco de pérdida
      const vx = (s.x - s.px) / dt, vy = (s.y - s.py) / dt;
      const nvx = Math.abs(p.vx) > Math.abs(vx) && p.vx * dx >= 0 ? p.vx * CRITTER_PUSH : vx;
      const nvy = p.vy < vy && dy < 0 ? Math.min(p.vy, 0) * 0.5 - 20 : vy;
      s.px = s.x - nvx * dt; s.py = s.y - nvy * dt;
      c.still = 0;
    }
  }

  update(dt: number, viewX: number, viewY: number, viewW: number, viewH: number, p: BodyState) {
    dt = Math.min(dt, 1 / 30);
    this.time += dt;
    // Aparecer: por celdas, solo las que ya están cargadas; desaparecer al alejarse mucho
    const M = CRITTER_CELL;
    for (let cy = Math.floor((viewY - M) / M); cy <= Math.floor((viewY + viewH + M) / M); cy++) {
      for (let cx = Math.floor((viewX - M) / M); cx <= Math.floor((viewX + viewW + M) / M); cx++) {
        const key = `${cx},${cy}`;
        if (this.cells.has(key) || this.list.length >= CRITTER_MAX) continue;
        if (!this.world.isLoaded(cx * M - 40, cy * M - 40) || !this.world.isLoaded(cx * M + M + 40, cy * M + M + 40)) continue;
        this.cells.add(key);
        this.spawn(cx, cy);
      }
    }
    for (const c of [...this.list]) {
      const h = c.segs[0];
      if (Math.abs(h.x - (viewX + viewW / 2)) > viewW * 1.6 || Math.abs(h.y - (viewY + viewH / 2)) > viewH * 1.6) this.remove(c);
    }
    for (const k of [...this.cells]) {
      const [cx, cy] = k.split(',').map(Number);
      if (Math.abs((cx + 0.5) * M - (viewX + viewW / 2)) > viewW * 2 || Math.abs((cy + 0.5) * M - (viewY + viewH / 2)) > viewH * 2) {
        if (!this.list.some((c) => c.key === k)) this.cells.delete(k);
      }
    }

    const pcx = p.x, pcy = p.y - 35;
    for (const c of this.list) {
      const h = c.segs[0];
      // El jugador: si le pasa por encima deprisa, le da una patada (ragdoll); si se acerca muchísimo, huye
      let near = Infinity;
      for (const s of c.segs) near = Math.min(near, Math.hypot(Math.max(0, Math.abs(s.x - pcx) - 7), Math.max(0, Math.abs(s.y - pcy) - 35)));
      const pspeed = Math.hypot(p.vx, p.vy);
      // Solo corriendo se las patea; andando o agachado se pasa sin tocarlas
      const kicks = !!p.run && (p.crouch ?? 0) < 0.3;
      if (near <= 1 && pspeed > 8 && c.mode === 'crawl' && kicks) {
        // Choca con el cuerpo del jugador: sale empujada (más fuerte cuanto más deprisa va), un poco hacia arriba
        this.toRagdoll(c, p.vx * CRITTER_PUSH, Math.min(p.vy, 0) * 0.5 - 30 - Math.abs(p.vx) * 0.35);
      } else if (near < CRITTER_FLEE_DIST && c.mode === 'crawl') {
        if (c.flee <= 0) {
          // Hacia el lado de la superficie que le aleja del jugador
          const tx = -h.ny, ty = h.nx;
          const want = (tx * (h.x - pcx) + ty * (h.y - pcy)) >= 0 ? 1 : -1;
          if (want !== c.dir) this.turn(c);
          // En el techo, del susto a veces se suelta
          if (h.ny > 0.6 && hash(this.seed, Math.floor(this.time * 3), c.segs.length) < CRITTER_CEILING_DROP) this.toRagdoll(c, 0, 20);
        }
        c.flee = 1.5;
      }

      if (c.mode === 'crawl') {
        // Decisiones: andar hacia un lado o pararse un rato
        c.flee -= dt; c.think -= dt;
        if (c.flee > 0) c.speed = CRITTER_FLEE_SPEED;
        else if (c.think <= 0) {
          const r = Math.random();
          c.speed = r < 0.3 ? 0 : CRITTER_SPEED * (0.7 + Math.random() * 0.6);
          if (Math.random() < 0.35) this.turn(c);
          c.think = 1.5 + Math.random() * 4;
        }
        let todo = c.speed * dt, ok = true;
        while (todo > 0 && ok) { const st = Math.min(1, todo); ok = this.crawlStep(c, st); todo -= st; }
        if (!ok) this.toRagdoll(c, -h.ny * c.dir * c.speed, h.nx * c.dir * c.speed);
        c.phase += c.speed * dt * 0.9;
        for (const s of c.segs) { s.px = s.x; s.py = s.y; }
      } else {
        this.ragdoll(c, dt);
        if (kicks) this.pushOut(c, p, pcx, pcy, dt);
      }

      // Dibujo. Andando: las patas hacia la superficie (el giro sale de su normal, da igual hacia dónde ande).
      // En ragdoll: cada segmento mira de su vecino de atrás al de delante.
      for (let i = 0; i < 3; i++) {
        const s = c.segs[i];
        let goal: number;
        if (c.mode === 'crawl') goal = Math.atan2(s.nx, -s.ny);
        else {
          const a = c.segs[Math.max(0, i - 1)], b = c.segs[Math.min(2, i + 1)];
          let fx = a.x - b.x, fy = a.y - b.y;
          if (i === 0) { fx = s.x - c.segs[1].x; fy = s.y - c.segs[1].y; }
          goal = Math.atan2(fy * c.dir, fx * c.dir);
        }
        let d = goal - s.angle;
        d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
        s.angle += d * (1 - Math.exp(-dt / 0.05));
        // Al andar, cada segmento sube y baja un poco con las patas (desfasados)
        const bob = c.mode === 'crawl' && c.speed > 0 ? Math.round(Math.max(0, Math.sin(c.phase + i * 2.1)) * 0.9) : 0;
        s.sprite.position.set(Math.round(s.x + s.nx * bob), Math.round(s.y + s.ny * bob));
        s.sprite.scale.x = c.dir;
        s.sprite.rotation = s.angle;
        s.rot.apply();
      }
    }
  }
}
