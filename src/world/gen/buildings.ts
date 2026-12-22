import { hashSeq } from '../../util/random';
import type { Surface } from './surface';
import { FIELD_RANGE } from './field';
import {
  BUILDINGS, BUILDING_CELL, BUILDING_CHANCE, BUILDING_FREQUENCY, BUILDING_AMOUNT, BUILDING_WALL, BUILDING_STEP, PLAYER_HEIGHT, BG_LUMP_DEPTH,
} from '../../config';

// Edificios: habitaciones rectangulares apiladas, con puertas, ventanas, claraboyas y escaleras de metal de piso a piso
// por un hueco en el suelo de arriba. El terreno se allana debajo (grade), así que se apoyan sin cimientos a la vista.
// Todo son rectángulos con su distancia exacta (campo con signo): se estampan en el campo del terreno al final de
// generar cada chunk, así que el borde, la luz, las sombras y los choques salen solos, como en el resto del terreno.

const T = BUILDING_WALL;
const STEP = BUILDING_STEP;
const DOOR = PLAYER_HEIGHT + 10;                      // alto de puertas
const SILL = 32, WINDOW = 40;                          // ventanas: a qué altura del suelo empiezan y su alto
const APRON = 32;                                      // terreno llano delante de las puertas
const RAMP = 100;                                      // y lo que tarda en volver a su altura natural
const HOLE = PLAYER_HEIGHT + T + 20;                  // hueco de la escalera en el techo: cabe la cabeza al subir

export interface Box { x0: number; y0: number; x1: number; y1: number }

export interface Building {
  /** Caja que lo contiene todo (para saber qué chunks toca) */
  x0: number; x1: number; y0: number; y1: number;
  /** Terreno llano: de pad0 a pad1 a la altura base (el suelo de la planta baja) */
  pad0: number; pad1: number; base: number;
  /** Lo de fuera de cada habitación (concreto) y su hueco de dentro (aire) */
  outer: Box[];
  inner: Box[];
  /** Puertas, ventanas, claraboyas y huecos de escalera (aire en el concreto) */
  holes: Box[];
  /** Los que dan afuera (puertas, ventanas, claraboyas): ahí se ve el cielo, no la pared del fondo */
  open: Box[];
  /** Escalones de metal */
  steps: Box[];
  /** Rejillas de metal sobre los huecos de las escaleras (otra pieza: donde se cruzan con un escalón manda el escalón) */
  grates: Box[];
  /** Suelos de dentro, donde crece hierba: tramos a la altura y del pie */
  floors: { x0: number; x1: number; y: number }[];
}

// Todo va en una rejilla de STEP px: así cada escalón es justo una celda y se dibuja nítido (ver metal en terrain.ts)
const snap = (v: number) => Math.round(v / STEP) * STEP;
function boxDist(b: Box, x: number, y: number): number {
  const dx = Math.max(b.x0 - x, x - b.x1), dy = Math.max(b.y0 - y, y - b.y1);
  return dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy);
}

export class Buildings {
  private sites = new Map<number, Building | null>();

  constructor(private seed: number, private surface: Surface) {}

  /** Bioma de edificios en la columna x (0..1). Nunca en los badlands */
  biomeAt(x: number): number {
    if (this.surface.mountains.weight(x - 500) > 0 || this.surface.mountains.weight(x + 500) > 0) return 0;   // ni en las montañas
    const n = this.surface.surfaceNoise.fbm2(x * BUILDING_FREQUENCY + 517.3, 211.9, 2);
    const v = Math.max(0, Math.min(1, 0.5 + (n - (0.5 - BUILDING_AMOUNT) * 0.9) * 4));
    return v * (1 - Math.min(1, this.surface.badlandsAt(x) * 4));
  }

  /** Edificios que tocan las columnas x0..x1 */
  near(x0: number, x1: number): Building[] {
    const out: Building[] = [];
    for (let c = Math.floor(x0 / BUILDING_CELL) - 1; c <= Math.floor(x1 / BUILDING_CELL) + 1; c++) {
      const b = this.site(c);
      if (b && b.x1 >= x0 && b.x0 <= x1) out.push(b);
    }
    return out;
  }

  /** La altura h del terreno en la columna x, allanada bajo los edificios y en rampa suave a los lados */
  grade(x: number, h: number): number {
    let sum = 0, tot = 0, most = 0;
    for (let c = Math.floor((x - 400) / BUILDING_CELL); c <= Math.floor((x + 400) / BUILDING_CELL); c++) {
      const b = this.site(c);
      if (!b) continue;
      const t = Math.min(1, Math.max(b.pad0 - x, x - b.pad1, 0) / RAMP);
      if (t >= 1) continue;
      const w = 1 - t * t * (3 - 2 * t), k = w / (1.0001 - w);  // (con dos cerca, manda del todo el que se pisa)
      sum += b.base * k; tot += k; most = Math.max(most, w);
    }
    return tot > 0 ? h + (sum / tot - h) * most : h;
  }

  /** ¿Hay un edificio en la columna x? (lo de la superficie, como árboles y hierba, no sale ahí) */
  at(x: number, margin = 0): Building | null {
    for (const b of this.near(x - margin, x + margin)) if (x >= b.x0 - margin && x <= b.x1 + margin) return b;
    return null;
  }

  site(c: number): Building | null {
    let b = this.sites.get(c);
    if (b === undefined) { b = this.build(c); this.sites.set(c, b); }
    return b;
  }

  private build(c: number): Building | null {
    if (!BUILDINGS) return null;
    const r = (k: number) => hashSeq(this.seed + 5113, c, k);
    if (r(0) > BUILDING_CHANCE) return null;
    // Se prueban unos sitios en el tramo: donde haya que mover poca tierra
    for (let tryN = 0; tryN < 14; tryN++) {
      const cx = snap((c + 0.3 + r(1 + tryN) * 0.4) * BUILDING_CELL);
      if (Math.abs(cx) < 900 || this.biomeAt(cx) < 0.5) continue;
      const b = this.shape(cx, (k) => r(20 + k));
      if (b) return b;
    }
    return null;
  }

  private shape(cx: number, r: (k: number) => number): Building | null {
    // Planta baja. El terreno se allana a la altura media de la zona, así que solo vale donde no haya que mover mucha tierra
    const W0 = snap(192 + r(0) * 88);
    const ix0 = cx - snap(W0 / 2), ix1 = ix0 + W0;
    const pad0 = ix0 - T - APRON, pad1 = ix1 + T + APRON;
    let lo = Infinity, hi = -Infinity;
    for (let x = pad0 - RAMP / 2; x <= pad1 + RAMP / 2; x += 16) { const y = this.surface.naturalHeightF(x); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    if (hi - lo > 96) return null;
    const base = snap((lo + hi) / 2);

    const outer: Box[] = [], inner: Box[] = [], holes: Box[] = [], open: Box[] = [], steps: Box[] = [], grates: Box[] = [];
    const floors: { x0: number; x1: number; y: number }[] = [];
    const rooms: Box[] = [];
    const nFloors = 2 + Math.floor(r(1) * 3);
    let bot = base, k = 2;
    let dir = r(k++) < 0.5 ? 1 : -1;
    for (let i = 0; i < nFloors; i++) {
      const H = STEP * (14 + Math.floor(r(k++) * 3)) - T;        // alto de la sala: el piso de arriba queda a escalones justos
      let x0: number, x1: number;
      if (i === 0) { x0 = ix0; x1 = ix1; }
      else {
        // Sobre la de abajo: a ras de una de sus paredes o, a veces, volando bastante hacia un lado (nada de escaloncitos)
        const p = rooms[i - 1];
        let W = snap(176 + r(k++) * 96);
        if (Math.abs(W - (p.x1 - p.x0)) < 40) W = p.x1 - p.x0;       // casi igual de ancha: igual
        const m = r(k++);
        x0 = m < 0.35 ? p.x0 : m < 0.7 ? p.x1 - W : m < 0.85 ? p.x0 - 56 : p.x1 + 56 - W;
        x1 = x0 + W;
        const need = H + T + 40;                                 // solape mínimo
        if (Math.min(x1, p.x1) - Math.max(x0, p.x0) < need) {
          if (x0 > p.x0) { x0 = snap(Math.max(p.x0, Math.min(x0, p.x1 - need))); x1 = x0 + W; }
          else { x1 = snap(Math.min(p.x1, Math.max(x1, p.x0 + need))); x0 = x1 - W; }
        }
      }
      const room: Box = { x0, y0: bot - H, x1, y1: bot };
      // Escalera desde el piso de abajo hasta este: sube STEP por escalón, y su final queda bajo un hueco en este suelo
      if (i > 0) {
        const p = rooms[i - 1];
        const R = (p.y1 - p.y0) + T, n = R / STEP, run = n * STEP;
        let placed = false;
        for (const d of [dir, -dir]) {
          // Pie y cabeza de la escalera (d = 1: sube hacia la derecha)
          // (al pie, sitio para llegar andando; arriba, suelo donde salir)
          const lo = d > 0 ? Math.max(p.x0 + 24, room.x0 + 6 + HOLE - run) : Math.max(p.x0 + 6 + run, room.x0 + 30 + run);
          const hi = d > 0 ? Math.min(p.x1 - 6 - run, room.x1 - 30 - run) : Math.min(p.x1 - 24, room.x1 - 6 - HOLE + run);
          if (lo > hi) continue;
          const xs = Math.ceil((lo + (hi - lo) * r(k++)) / STEP) * STEP;   // donde empieza (abajo), en la rejilla
          if (xs > hi) continue;
          for (let s = 0; s < n; s++) {
            const a = d > 0 ? xs + s * STEP : xs - (s + 1) * STEP;
            steps.push({ x0: a, x1: a + STEP, y0: p.y1 - (s + 1) * STEP, y1: Math.min(p.y1, p.y1 - (s - 1) * STEP) });
          }
          const top = d > 0 ? xs + run : xs - run;
          const hole: Box = d > 0 ? { x0: top - HOLE, x1: top, y0: p.y0 - T - 1, y1: p.y0 + 1 } : { x0: top, x1: top + HOLE, y0: p.y0 - T - 1, y1: p.y0 + 1 };
          holes.push(hole);
          // Rejilla de metal tapando el hueco: se sube por debajo y se pisa arriba (para bajar, agacharse)
          grates.push({ x0: Math.floor(hole.x0 / STEP) * STEP, x1: Math.ceil(hole.x1 / STEP) * STEP, y0: p.y0 - T, y1: p.y0 - T + STEP });
          // El suelo de este piso, sin el hueco
          if (hole.x0 - room.x0 > 12) floors.push({ x0: room.x0 + 4, x1: hole.x0 - 4, y: bot });
          if (room.x1 - hole.x1 > 12) floors.push({ x0: hole.x1 + 4, x1: room.x1 - 4, y: bot });
          dir = -d;                                              // la siguiente, al revés (zigzag)
          placed = true;
          break;
        }
        if (!placed) break;
      } else floors.push({ x0: x0 + 4, x1: x1 - 4, y: bot });
      rooms.push(room);

      inner.push(room);
      outer.push({ x0: room.x0 - T, y0: room.y0 - T, x1: room.x1 + T, y1: room.y1 + T });

      // Puertas (planta baja, a los dos lados) y ventanas
      if (i === 0) {
        open.push({ x0: x0 - T - 2, x1: x0 + 1, y0: bot - DOOR, y1: bot + 0.5 });
        open.push({ x0: x1 - 1, x1: x1 + T + 2, y0: bot - DOOR, y1: bot + 0.5 });
      }
      for (const side of [-1, 1]) {
        if (i === 0 || r(k++) > 0.7) continue;
        const wy = bot - SILL, wh = WINDOW;
        open.push(side < 0 ? { x0: x0 - T - 2, x1: x0 + 1, y0: wy - wh, y1: wy } : { x0: x1 - 1, x1: x1 + T + 2, y0: wy - wh, y1: wy });
      }
      bot = room.y0 - T;
    }
    if (rooms.length < 2) return null;
    // Claraboya en el techo de arriba
    const topRoom = rooms[rooms.length - 1];
    if (r(k++) < 0.6) {
      const w = 40, x = snap(topRoom.x0 + 24 + (topRoom.x1 - topRoom.x0 - 48 - w) * r(k++));
      open.push({ x0: x, x1: x + w, y0: topRoom.y0 - T - 2, y1: topRoom.y0 + 1 });
    }

    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity;
    const by1 = base + T;
    for (const q of rooms) { bx0 = Math.min(bx0, q.x0 - T - 4); bx1 = Math.max(bx1, q.x1 + T + 4); by0 = Math.min(by0, q.y0 - T - 4); }
    const b: Building = { x0: bx0, x1: bx1, y0: by0, y1: by1, pad0, pad1, base, outer, inner, holes: [...holes, ...open], open, steps, grates, floors };
    // Nunca en los badlands ni encima del agua (con margen)
    for (let x = b.x0 - 120; x <= b.x1 + 120; x += 24) if (this.surface.badlandsAt(x) > 0.01) return null;
    for (let x = Math.min(b.x0, pad0) - RAMP - 24; x <= Math.max(b.x1, pad1) + RAMP + 24; x += 8) if (this.surface.poolDip(x) > 0) return null;
    return b;
  }

  /**
   * Estampa los edificios en un chunk (muestras cada S px desde x0, y0; K por lado): concreto y escalones en el campo,
   * el interior como "bajo tierra" (fondo, y la luz entra por los huecos como en una cueva) y, en build, el material
   * (r = metal, g = concreto, b = distancia sin el metal, a = rejilla). null si no toca ninguno.
   */
  stamp(x0: number, y0: number, K: number, S: number, field: Float32Array, under: Float32Array): Uint8Array | null {
    const x1 = x0 + (K - 1) * S, y1 = y0 + (K - 1) * S;
    const bs = this.near(x0 - 16, x1 + 16).filter((b) => b.y1 >= y0 - 16 && b.y0 <= y1 + 16);
    if (!bs.length) return null;
    const build = new Uint8Array(K * K * 4);
    for (const b of bs) {
      for (let j = 0; j < K; j++) {
        const y = y0 + j * S;
        if (y < b.y0 - 64 || y > b.y1 + 64) continue;
        for (let i = 0; i < K; i++) {
          const x = x0 + i * S;
          if (x < b.x0 - 64 || x > b.x1 + 64) continue;
          let dOut = Infinity, dIn = Infinity, dStair = Infinity, dGrate = Infinity, dOpen = Infinity;
          for (const q of b.outer) dOut = Math.min(dOut, boxDist(q, x, y));
          for (const q of b.inner) dIn = Math.min(dIn, boxDist(q, x, y));
          let dCarve = dIn;
          for (const q of b.holes) dCarve = Math.min(dCarve, boxDist(q, x, y));
          for (const q of b.steps) dStair = Math.min(dStair, boxDist(q, x, y));
          for (const q of b.grates) dGrate = Math.min(dGrate, boxDist(q, x, y));
          const dStep = Math.min(dStair, dGrate);
          for (const q of b.open) dOpen = Math.min(dOpen, boxDist(q, x, y));
          // Lo de dentro del edificio (sin los huecos que dan afuera): positivo dentro
          const env = Math.min(-dOut, dOpen);
          const k = j * K + i;
          const terr = Math.max(field[k], -dCarve);                // el terreno de dentro (y de las puertas) fuera
          const wall = Math.max(dOut, -dCarve);
          field[k] = Math.min(terr, wall, dStep);
          // Dentro cuenta como bajo tierra, y hondo: el fondo no se recorta en grumos como junto a la superficie
          under[k] = Math.max(under[k], env > 0 ? Math.max(env, BG_LUMP_DEPTH + 2) : env);
          // El material es el de lo sólido más cercano (también en el aire de al lado: así el borde lo lleva)
          const near = Math.min(terr, wall, dStep);
          if (near < 24) {
            build[k * 4] = dStep === near ? 255 : 0;
            // Junto al metal: la distancia sin él (como el campo), para el mapa de obstáculos: la luz no lo ve
            if (dStep === near) build[k * 4 + 2] = Math.max(0, Math.min(255, Math.round(128 + (Math.min(terr, wall) / FIELD_RANGE) * 127)));
            build[k * 4 + 3] = dStep === near && dStair > 0 && dGrate < dStair ? 255 : 0;   // rejilla (no escalón)
          }
          // Concreto: todo lo del edificio, con su aire de dentro (pared del fondo), y unos px por fuera de sus paredes,
          // para que el borde sea suyo (recto) y no de la roca (granulado). Contra la tierra, justo hasta su borde
          const cw = Math.max(-dOut, Math.min(4, Math.min(terr, 6) - dOut));
          build[k * 4 + 1] = Math.max(0, Math.min(255, Math.round(128 + cw * 16)));
        }
      }
    }
    return build;
  }
}
