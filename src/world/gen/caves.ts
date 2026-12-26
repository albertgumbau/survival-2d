import { mulberry32, hashInt } from '../../util/random';
import { Surface } from './surface';
import type { Mountain, Mouth, Room } from './mountains';
import { S, N } from './field';
import {
  MOUNTAIN_ROOF, PLAYER_HEIGHT, MOUNTAIN_TUNNEL, REGION_WIDTH, REGION_HEIGHT, CAVERN_WIDTH_MIN, CAVERN_WIDTH_MAX, CAVERN_FLATNESS,
  DIAGONAL_LINK_CHANCE, TUNNEL_RADIUS_MIN, TUNNEL_RADIUS_MAX, TUNNEL_MIN_HEIGHT, TUNNEL_WOBBLE,
  ENTRANCE_CHANCE, ENTRANCE_MAX_DEPTH, CHAMBER_CHANCE, CHAMBER_SIZE, SHAFT_CHANCE, SHAFT_SURFACE_CHANCE, SHAFT_WOBBLE, SHAFT_RADIUS,
} from '../../config';

// Cuevas: gusanos que vacían elipses de tamaño variable (como los "carvers" de Minecraft). El mundo se parte en celdas;
// cada celda tiene una sala, unida a sus vecinas por túneles (no hay cuevas aisladas), y a veces entrada y pozos.

const STEP = 8;                 // distancia entre dos elipses consecutivas de un túnel
const MARGIN = 24;              // hasta dónde (fuera de cada elipse) se guarda cuánto falta para llegar a la cueva
const FLOOR_KEEP = 30;          // grosor de la roca que se guarda bajo los sitios de las montañas
const REACH_X = Math.ceil(2300 / REGION_WIDTH);   // hasta cuántas celdas lejos puede llegar una cueva que nace en una celda
const REACH_Y = Math.ceil(1100 / REGION_HEIGHT);
const ENTRANCE_SLOPE = 0.55;    // pendiente de las entradas desde la superficie

interface Cave { x0: number; x1: number; y0: number; y1: number; nodes: Float32Array;
  /** Suelo llano a esta altura (salas de las montañas) */
  floor?: number }

export class Caves {
  private regions = new Map<number, Cave[]>();
  private mountains = new Map<number, Cave[]>();

  /** taken: ¿hay una montaña o algo construido en la columna x? (ahí no se abren bocas). sink: lo que baja una cueva para pasar por debajo de una casa */
  constructor(private seed: number, private s: Surface, private taken: (x: number) => boolean, private sink: (x: number, top: number) => number) {}

  private cave(nodes: number[], floor?: number): Cave {
    for (let k = 0; k < nodes.length; k += 4) nodes[k + 1] += this.sink(nodes[k], nodes[k + 1] - nodes[k + 3] - MARGIN);
    return makeCave(nodes, floor);
  }

  /** Vacía en A (rejilla N x N desde x0, y0) las cuevas que la tocan: guarda lo lejos que está cada muestra de la cueva */
  carve(A: Float32Array, x0: number, y0: number) {
    const x1 = x0 + N * S, y1 = y0 + N * S;
    for (let ry = Math.floor(y0 / REGION_HEIGHT) - REACH_Y; ry <= Math.floor(y1 / REGION_HEIGHT) + REACH_Y; ry++) {
      for (let rx = Math.floor(x0 / REGION_WIDTH) - REACH_X; rx <= Math.floor(x1 / REGION_WIDTH) + REACH_X; rx++) {
        for (const c of this.getRegion(rx, ry)) this.dig(A, c, x0, y0, x1, y1);
      }
    }
    // (margen: la bajada de una montaña a las cuevas de abajo puede acabar lejos de ella)
    for (const m of this.s.mountains.near(x0 - REGION_WIDTH, x1 + REGION_WIDTH)) {
      for (const c of this.getMountain(m)) this.dig(A, c, x0, y0, x1, y1);
      // Bajo las salas y las bocas queda una losa de roca, pase el túnel que pase por debajo
      for (const p of m.pois) if (p.kind === 'room' || p.kind === 'mouth') this.keep(A, p.x, p.y, p.hw, x0, y0);
    }
  }

  /** Vuelve a dejar roca bajo el suelo y, de x - hw a x + hw */
  private keep(A: Float32Array, x: number, y: number, hw: number, x0: number, y0: number) {
    if (x + hw + MARGIN < x0 || x - hw - MARGIN > x0 + N * S || y + FLOOR_KEEP + MARGIN < y0 || y - MARGIN > y0 + N * S) return;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const yy = y0 + j * S, v = Math.min(yy - y, y + FLOOR_KEEP - yy, hw - Math.abs(x0 + i * S - x));
      const a = v > 0 ? -3 * v : -v;                        // (el triple de hondo: el ruido de las paredes no la perfora)
      if (v > -MARGIN && A[j * N + i] > a) A[j * N + i] = a;
    }
  }

  private dig(A: Float32Array, c: Cave, x0: number, y0: number, x1: number, y1: number) {
    if (c.x1 < x0 || c.x0 > x1 || c.y1 < y0 || c.y0 > y1) return;
    const nd = c.nodes;
    for (let k = 0; k < nd.length; k += 4) {
      if (nd[k] + nd[k + 2] + MARGIN < x0 || nd[k] - nd[k + 2] - MARGIN > x1 ||
          nd[k + 1] + nd[k + 3] + MARGIN < y0 || nd[k + 1] - nd[k + 3] - MARGIN > y1) continue;
      this.stamp(A, nd[k], nd[k + 1], nd[k + 2], nd[k + 3], x0, y0, c.floor);
    }
  }

  /** Las cuevas de una montaña: sus salas en cadena, las bocas a la pared y la bajada a la sala más cercana del subsuelo */
  private getMountain(m: Mountain): Cave[] {
    let caves = this.mountains.get(m.c);
    if (caves) return caves;
    caves = [];
    this.mountains.set(m.c, caves);
    const rng = mulberry32(hashInt(m.c, 6607, this.seed)), R = MOUNTAIN_TUNNEL, mid = R[0] - 4;
    const tunnel = (ax: number, ay: number, bx: number, by: number, r: number, wobble: number, mouth?: Mouth) => {
      const nodes: number[] = [];
      this.link(nodes, ax, ay, bx, by, rng, r, wobble, false);
      this.dive(nodes, mouth);
      caves!.push(this.cave(nodes));
    };
    // Puerta de una sala hacia x: un paso llano por ese lado. Lo que baja, baja desde ahí: por el centro se comería el suelo
    const door = (r: Room, x: number) => {
      const dx = r.x + (x < r.x ? -1 : 1) * (r.rx + 80);
      tunnel(r.x, r.floor - mid, dx, r.floor - mid, R[0], 0);
      return dx;
    };
    const room = (r: Room) => {
      const nodes = [r.x, r.floor - r.ry * 0.7, r.rx, r.ry];
      for (let i = 0; i < 4; i++) nodes.push(r.x + (rng() - 0.5) * 1.3 * r.rx, r.floor - r.ry * (0.7 + rng() * 0.6), r.rx * (0.35 + rng() * 0.3), r.ry * (0.6 + rng() * 0.5));
      caves!.push(this.cave(nodes, r.floor));
    };
    m.rooms.forEach((r, k) => {
      room(r);
      // Hacia la de arriba, o hacia la sala lateral de ese piso si está en medio (con su suelo cortaría el paso)
      const main = m.rooms[k + 1], mid1 = m.side.find((o) => o.to === k + 1 && (o.x - r.x) * (o.x - main.x) < 0);
      const up = mid1 ?? main;
      if (!up) return;
      // Casi una encima de otra: sube recto por el lado, no en diagonal por debajo de su suelo
      const dx = door(up, r.x), sx = Math.abs(r.x - up.x) < up.rx + 130 ? Math.max(r.x - r.rx, Math.min(r.x + r.rx, dx)) : r.x;
      tunnel(sx, r.floor - mid, dx, up.floor - mid, R[0] + rng() * (R[1] - R[0]), TUNNEL_WOBBLE);
    });
    for (const r of m.side) {
      const a = m.rooms[r.to];
      room(r);
      tunnel(a.x, a.floor - mid, door(r, a.x), r.floor - mid, R[0] + rng() * (R[1] - R[0]) * 0.5, TUNNEL_WOBBLE);
    }
    for (const b of m.mouths) {
      const r = m.rooms[b.room];
      tunnel(r.x, r.floor - mid, b.x + b.dir * 34, b.floor - mid, R[0] + rng() * (R[1] - R[0]) * 0.5, TUNNEL_WOBBLE * 0.7, b);
    }
    const low = m.rooms[0];
    if (low) {
      let best = Infinity, to: { x: number; y: number } | null = null;
      const c = Math.floor(low.x / REGION_WIDTH);
      for (let rx = c - 1; rx <= c + 1; rx++) for (let ry = -1; ry <= 2; ry++) {
        const n = this.nodePos(rx, ry);
        if (!n) continue;
        const d = Math.hypot(n.x - low.x, n.y - low.floor);
        if (d < best) { best = d; to = n; }
      }
      if (to) tunnel(door(low, to.x), low.floor - mid, to.x, to.y, R[0], SHAFT_WOBBLE);
    }
    // Las rampas de las salas sin salida (las últimas: así no cambia nada de lo demás)
    for (const b of m.exits) tunnel(b.from.x + b.dir * b.from.rx, b.from.floor - mid, b.x + b.dir * 34, b.floor - b.rise * 34 - mid, R[0], TUNNEL_WOBBLE * 0.4, b);
    return caves;
  }

  /** Bajo un collado, el túnel pasa por debajo con sitio para el techo (menos al salir por su boca) */
  private dive(nodes: number[], mouth?: Mouth) {
    const n = nodes.length / 4, need = new Float32Array(n), W = 10;
    let any = false;
    for (let i = 0; i < n; i++) {
      const x = nodes[i * 4];
      if (mouth && (mouth.x - x) * mouth.dir < mouth.open + 40) continue;
      need[i] = Math.max(0, this.s.mountains.height(x) + MOUNTAIN_ROOF + PLAYER_HEIGHT + 10 - nodes[i * 4 + 1] - nodes[i * 4 + 3]);
      if (need[i] > 0) any = true;
    }
    if (!any) return;
    const max = need.map((_, i) => { let v = 0; for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) v = Math.max(v, need[k]); return v; });
    for (let i = 0; i < n; i++) {                              // (la bajada, en rampa: sin escalones)
      let sum = 0, c = 0;
      for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) { sum += max[k]; c++; }
      nodes[i * 4 + 1] += sum / c;
    }
  }

  // ── Cuevas ───────────────────────────────────────────

  /** Posición de la sala de la celda (rx, ry), o null si la celda está por encima del suelo */
  private nodePos(rx: number, ry: number): { x: number; y: number; w: number; rng: () => number } | null {
    const rng = mulberry32(hashInt(rx, ry, this.seed));
    const X0 = rx * REGION_WIDTH, Y0 = ry * REGION_HEIGHT;
    const x = X0 + REGION_WIDTH / 2 + (rng() - 0.5) * 300;
    let y = Y0 + REGION_HEIGHT / 2 + (rng() - 0.5) * 120;
    const w = CAVERN_WIDTH_MIN + (CAVERN_WIDTH_MAX - CAVERN_WIDTH_MIN) * Math.pow(rng(), 1.4);
    const minY = this.s.naturalHeightF(x) + Math.max(TUNNEL_MIN_HEIGHT / 2 + 8, w * CAVERN_FLATNESS) * 1.6 + 70;
    if (y < minY) {
      if (Y0 + REGION_HEIGHT * 0.9 < minY) return null;
      y = minY + rng() * 40;
    }
    return { x, y, w, rng };
  }

  /** Las cuevas que nacen en la celda (rx, ry): su sala, los túneles hacia las celdas de la derecha y la entrada */
  private getRegion(rx: number, ry: number): Cave[] {
    const key = rx * 100003 + ry;
    let caves = this.regions.get(key);
    if (caves) return caves;
    caves = [];
    const n = this.nodePos(rx, ry);
    if (n) {
      const { rng } = n;
      const nodes: number[] = [];
      this.cavern(nodes, n.x, n.y, n.w, rng);
      // Siempre hay un túnel a la derecha, y al menos uno diagonal: así todo el mundo queda conectado
      const right = this.nodePos(rx + 1, ry);
      if (right) this.link(nodes, n.x, n.y, right.x, right.y, rng);
      const upFirst = rng() < 0.5;
      const diagChance = [1, DIAGONAL_LINK_CHANCE];
      for (let k = 0; k < 2; k++) {
        if (rng() > diagChance[k]) continue;
        const d = (k === 0) === upFirst ? -1 : 1;
        const t = this.nodePos(rx + 1, ry + d);
        if (t) this.link(nodes, n.x, n.y, t.x, t.y, rng);
      }
      // Entrada desde la superficie: túnel suave que sube hasta el aire libre
      const sh = this.s.naturalHeightF(n.x);
      if (n.y - sh < ENTRANCE_MAX_DEPTH && rng() < ENTRANCE_CHANCE) {
        const dir = rng() < 0.5 ? 1 : -1;
        let D = 400;
        for (let i = 0; i < 4; i++) D = Math.max(400, (n.y - this.s.naturalHeightF(n.x + dir * D)) / ENTRANCE_SLOPE);
        const px = n.x + dir * D;
        if (!this.taken(px)) this.link(nodes, n.x, n.y, px, this.s.naturalHeightF(px) - 10, rng, TUNNEL_RADIUS_MAX * 1.15);
      }
      // Pozos: hacia la sala de abajo (para ella es una salida por el techo) y hacia la superficie. Nunca rectos
      const below = this.nodePos(rx, ry + 1);
      if (below && rng() < SHAFT_CHANCE) {
        const side = (rng() - 0.5) * below.w;
        this.link(nodes, n.x, n.y, below.x + side, below.y, rng, SHAFT_RADIUS * (0.9 + rng() * 0.3), SHAFT_WOBBLE);
      }
      if (n.y - sh < ENTRANCE_MAX_DEPTH && rng() < SHAFT_SURFACE_CHANCE) {
        const px = n.x + (rng() - 0.5) * 400;
        if (!this.taken(px)) this.link(nodes, n.x, n.y, px, this.s.naturalHeightF(px) - 10, rng, SHAFT_RADIUS * (0.9 + rng() * 0.3), SHAFT_WOBBLE);
      }
      caves.push(this.cave(nodes));
    }
    this.regions.set(key, caves);
    return caves;
  }

  /** Sala: una elipse grande achatada más varias elipses solapadas (lóbulos) */
  private cavern(nodes: number[], x: number, y: number, w: number, rng: () => number) {
    const h = Math.max(TUNNEL_MIN_HEIGHT / 2 + 8, w * CAVERN_FLATNESS);
    nodes.push(x, y, w, h);
    const lobes = 5 + Math.floor(rng() * 4);
    for (let i = 0; i < lobes; i++) {
      const lw = w * (0.3 + rng() * 0.4), lh = Math.max(TUNNEL_MIN_HEIGHT / 2 + 4, h * (0.55 + rng() * 0.6));
      nodes.push(x + (rng() - 0.5) * 1.6 * w, y + (rng() - 0.5) * h, lw, lh);
    }
  }

  /** Túnel de A a B: una curva suave que serpentea, con la anchura abultándose y estrechándose por el camino */
  private link(nodes: number[], ax: number, ay: number, bx: number, by: number, rng: () => number, r0?: number, wobble = TUNNEL_WOBBLE, chamber = true) {
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(2, Math.floor(len / STEP));
    r0 = r0 ?? TUNNEL_RADIUS_MIN + rng() * (TUNNEL_RADIUS_MAX - TUNNEL_RADIUS_MIN);
    const mult: number[] = [];
    for (let i = 0; i < Math.ceil(n / 20) + 2; i++) mult.push(0.85 + rng() * 0.45);
    const nx = -(by - ay) / len, ny = (bx - ax) / len;     // dirección perpendicular al túnel: hacia ahí serpentea
    const p1 = rng() * 6.28, p2 = rng() * 6.28;
    const chamberAt = rng() < CHAMBER_CHANCE && chamber && len > 700 ? Math.floor(n * (0.35 + rng() * 0.3)) : -1;
    const f1 = (2 * Math.PI) / (420 + rng() * 200), f2 = (2 * Math.PI) / (180 + rng() * 80);
    for (let s = 0; s <= n; s++) {
      const t = s / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
      const env = Math.min(1, t * 6, (1 - t) * 6);                    // sin desvío en los extremos
      const wob = env * wobble * (0.7 * Math.sin(t * len * f1 + p1) + 0.3 * Math.sin(t * len * f2 + p2));
      const u = s / 20, k = Math.floor(u), f = (1 - Math.cos((u - k) * Math.PI)) / 2;
      const ry = Math.max(TUNNEL_MIN_HEIGHT / 2, r0 * (mult[k] * (1 - f) + mult[k + 1] * f));
      nodes.push(x + nx * wob, y + ny * wob, ry * 1.35, ry);
      if (s === chamberAt) this.cavern(nodes, x + nx * wob, y + ny * wob, (CAVERN_WIDTH_MIN + (CAVERN_WIDTH_MAX - CAVERN_WIDTH_MIN) * rng()) * CHAMBER_SIZE, rng);
    }
  }

  /** Estampa una elipse en el campo de cuevas: guarda lo lejos que está cada muestra de entrar en la elipse */
  private stamp(A: Float32Array, nx: number, ny: number, rx: number, ry: number, x0: number, y0: number, floor = Infinity) {
    const i0 = Math.max(0, Math.ceil((nx - rx - MARGIN - x0) / S)), i1 = Math.min(N - 1, Math.floor((nx + rx + MARGIN - x0) / S));
    const j0 = Math.max(0, Math.ceil((ny - ry - MARGIN - y0) / S)), j1 = Math.min(N - 1, Math.floor((ny + ry + MARGIN - y0) / S));
    const mr = Math.min(rx, ry);
    for (let j = j0; j <= j1; j++) {
      const dy = (y0 + j * S - ny) / ry, dy2 = dy * dy, row = j * N;
      for (let i = i0; i <= i1; i++) {
        const dx = (x0 + i * S - nx) / rx;
        const v = Math.min((1 - Math.sqrt(dx * dx + dy2)) * mr, floor - y0 - j * S);
        if (v > A[row + i]) A[row + i] = v;
      }
    }
  }
}

function makeCave(list: number[], floor?: number): Cave {
  const nodes = new Float32Array(list);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < nodes.length; k += 4) {
    x0 = Math.min(x0, nodes[k] - nodes[k + 2]); x1 = Math.max(x1, nodes[k] + nodes[k + 2]);
    y0 = Math.min(y0, nodes[k + 1] - nodes[k + 3]); y1 = Math.max(y1, nodes[k + 1] + nodes[k + 3]);
  }
  return { x0: x0 - MARGIN, x1: x1 + MARGIN, y0: y0 - MARGIN, y1: y1 + MARGIN, nodes, floor };
}
