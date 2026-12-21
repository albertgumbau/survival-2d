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
