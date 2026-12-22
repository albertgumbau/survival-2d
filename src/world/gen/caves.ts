import { mulberry32, hashInt } from '../../util/random';
import { Surface } from './surface';
import { S, N } from './field';
import {
  REGION_WIDTH, REGION_HEIGHT, CAVERN_WIDTH_MIN, CAVERN_WIDTH_MAX, CAVERN_FLATNESS,
  DIAGONAL_LINK_CHANCE, TUNNEL_RADIUS_MIN, TUNNEL_RADIUS_MAX, TUNNEL_MIN_HEIGHT, TUNNEL_WOBBLE,
  ENTRANCE_CHANCE, ENTRANCE_MAX_DEPTH, CHAMBER_CHANCE, CHAMBER_SIZE, SHAFT_CHANCE, SHAFT_SURFACE_CHANCE, SHAFT_WOBBLE, SHAFT_RADIUS,
} from '../../config';

// Cuevas: gusanos que vacían elipses de tamaño variable (como los "carvers" de Minecraft). El mundo se parte en celdas;
// cada celda tiene una sala, unida a sus vecinas por túneles (no hay cuevas aisladas), y a veces entrada y pozos.

const STEP = 8;                 // distancia entre dos elipses consecutivas de un túnel
const MARGIN = 24;              // hasta dónde (fuera de cada elipse) se guarda cuánto falta para llegar a la cueva
const REACH_X = Math.ceil(2300 / REGION_WIDTH);   // hasta cuántas celdas lejos puede llegar una cueva que nace en una celda
const REACH_Y = Math.ceil(1100 / REGION_HEIGHT);
const ENTRANCE_SLOPE = 0.55;    // pendiente de las entradas desde la superficie

interface Cave { x0: number; x1: number; y0: number; y1: number; nodes: Float32Array }

export class Caves {
  private regions = new Map<number, Cave[]>();

  /** taken: ¿hay algo construido cerca de la columna x? (ahí no se abren bocas) */
  constructor(private seed: number, private s: Surface, private taken: (x: number) => boolean) {}

  /** Vacía en A (rejilla N x N desde x0, y0) las cuevas que la tocan: guarda lo lejos que está cada muestra de la cueva */
  carve(A: Float32Array, x0: number, y0: number) {
    const x1 = x0 + N * S, y1 = y0 + N * S;
    for (let ry = Math.floor(y0 / REGION_HEIGHT) - REACH_Y; ry <= Math.floor(y1 / REGION_HEIGHT) + REACH_Y; ry++) {
      for (let rx = Math.floor(x0 / REGION_WIDTH) - REACH_X; rx <= Math.floor(x1 / REGION_WIDTH) + REACH_X; rx++) {
        for (const c of this.getRegion(rx, ry)) {
          if (c.x1 < x0 || c.x0 > x1 || c.y1 < y0 || c.y0 > y1) continue;
          const nd = c.nodes;
          for (let k = 0; k < nd.length; k += 4) {
            if (nd[k] + nd[k + 2] + MARGIN < x0 || nd[k] - nd[k + 2] - MARGIN > x1 ||
                nd[k + 1] + nd[k + 3] + MARGIN < y0 || nd[k + 1] - nd[k + 3] - MARGIN > y1) continue;
            this.stamp(A, nd[k], nd[k + 1], nd[k + 2], nd[k + 3], x0, y0);
          }
        }
      }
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
    const minY = this.s.surfaceHeightF(x) + Math.max(TUNNEL_MIN_HEIGHT / 2 + 8, w * CAVERN_FLATNESS) * 1.6 + 70;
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
      const sh = this.s.surfaceHeightF(n.x);
      if (n.y - sh < ENTRANCE_MAX_DEPTH && rng() < ENTRANCE_CHANCE) {
        const dir = rng() < 0.5 ? 1 : -1;
        let D = 400;
        for (let i = 0; i < 4; i++) D = Math.max(400, (n.y - this.s.surfaceHeightF(n.x + dir * D)) / ENTRANCE_SLOPE);
        const px = n.x + dir * D;
        if (!this.taken(px)) this.link(nodes, n.x, n.y, px, this.s.surfaceHeightF(px) - 10, rng, TUNNEL_RADIUS_MAX * 1.15);
      }
      // Pozos: hacia la sala de abajo (para ella es una salida por el techo) y hacia la superficie. Nunca rectos
      const below = this.nodePos(rx, ry + 1);
      if (below && rng() < SHAFT_CHANCE) {
        const side = (rng() - 0.5) * below.w;
        this.link(nodes, n.x, n.y, below.x + side, below.y, rng, SHAFT_RADIUS * (0.9 + rng() * 0.3), SHAFT_WOBBLE);
      }
      if (n.y - sh < ENTRANCE_MAX_DEPTH && rng() < SHAFT_SURFACE_CHANCE) {
        const px = n.x + (rng() - 0.5) * 400;
        if (!this.taken(px)) this.link(nodes, n.x, n.y, px, this.s.surfaceHeightF(px) - 10, rng, SHAFT_RADIUS * (0.9 + rng() * 0.3), SHAFT_WOBBLE);
      }
      caves.push(makeCave(nodes));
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
  private link(nodes: number[], ax: number, ay: number, bx: number, by: number, rng: () => number, r0?: number, wobble = TUNNEL_WOBBLE) {
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(2, Math.floor(len / STEP));
    r0 = r0 ?? TUNNEL_RADIUS_MIN + rng() * (TUNNEL_RADIUS_MAX - TUNNEL_RADIUS_MIN);
    const mult: number[] = [];
    for (let i = 0; i < Math.ceil(n / 20) + 2; i++) mult.push(0.85 + rng() * 0.45);
    const nx = -(by - ay) / len, ny = (bx - ax) / len;     // dirección perpendicular al túnel: hacia ahí serpentea
    const p1 = rng() * 6.28, p2 = rng() * 6.28;
    const chamberAt = rng() < CHAMBER_CHANCE && len > 700 ? Math.floor(n * (0.35 + rng() * 0.3)) : -1;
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
  private stamp(A: Float32Array, nx: number, ny: number, rx: number, ry: number, x0: number, y0: number) {
    const i0 = Math.max(0, Math.ceil((nx - rx - MARGIN - x0) / S)), i1 = Math.min(N - 1, Math.floor((nx + rx + MARGIN - x0) / S));
    const j0 = Math.max(0, Math.ceil((ny - ry - MARGIN - y0) / S)), j1 = Math.min(N - 1, Math.floor((ny + ry + MARGIN - y0) / S));
    const mr = Math.min(rx, ry);
    for (let j = j0; j <= j1; j++) {
      const dy = (y0 + j * S - ny) / ry, dy2 = dy * dy, row = j * N;
      for (let i = i0; i <= i1; i++) {
        const dx = (x0 + i * S - nx) / rx;
        const v = (1 - Math.sqrt(dx * dx + dy2)) * mr;
        if (v > A[row + i]) A[row + i] = v;
      }
    }
  }
}

function makeCave(list: number[]): Cave {
  const nodes = new Float32Array(list);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < nodes.length; k += 4) {
    x0 = Math.min(x0, nodes[k] - nodes[k + 2]); x1 = Math.max(x1, nodes[k] + nodes[k + 2]);
    y0 = Math.min(y0, nodes[k + 1] - nodes[k + 3]); y1 = Math.max(y1, nodes[k + 1] + nodes[k + 3]);
  }
  return { x0: x0 - MARGIN, x1: x1 + MARGIN, y0: y0 - MARGIN, y1: y1 + MARGIN, nodes };
}
