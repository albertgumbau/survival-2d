import { mulberry32, hashInt, hash3 } from '../../util/random';
import { clamp, clamp01, mix, smooth01 } from '../../util/math';
import { Noise } from '../noise';
import type { Surface } from './surface';
import { S, N } from './field';
import { CAVES, CAVE_ROW, CAVE_ROOF, CAVE_TUNNEL, CAVE_ROOM_AREA, CAVE_LOOPS, CAVE_MOUTH_GAP, CAVE_SINKHOLE } from '../../config';

// Cuevas. Cada macizo (de valle a valle) tiene su sistema, partido en pisos de CAVE_ROW px. Como en las de verdad, el agua entra por donde
// el terreno la deja (el pie de una pared, una sima en lo llano) y busca lo hondo por la roca más débil, y sus conductos se juntan como ríos:
//   1. La roca: un mapa de lo que cuesta pasar. Lo fácil son las crestas de un ruido (los "espaguetis" de Minecraft): capas tumbadas o
//      grietas de pie, según la zona.
//   2. Las entradas (mouths), las salas y los pasos a los sistemas de al lado, que caen siempre en el mismo sitio visto desde los dos.
//   3. El camino más barato de cada una a lo que ya hay: así todo queda unido, y por donde pasan muchos la galería es más grande.
//   4. Se excava: túneles que se abren y se cierran, y salas de varios tipos (Room).

const G = 24;                     // celda del mapa de roca (px)
const MARGIN = 24;                // hasta dónde, fuera de una cueva, se guarda lo lejos que está
const SIDE = 60;                  // lo que un sistema puede asomar en el de al lado
const STEP = 10;                  // cada cuánto se excava un túnel

type RoomKind = 'boveda' | 'catedral' | 'queso' | 'grieta' | 'lago';
interface Room { kind: RoomKind; x: number; y: number; rx: number; ry: number; seed: number; lean: number; spikes: { x: number; w: number; len: number; up: boolean }[]; }
interface Box { x0: number; x1: number; y0: number; y1: number }
/** Un túnel: elipses seguidas (x, y, rx, ry) */
interface Tunnel extends Box { nodes: Float32Array }
export interface System { tunnels: Tunnel[]; rooms: (Room & Box)[]; mouths: Mouth[] }
/** Una entrada: neck = su primer tramo, desde fuera hasta donde ya hay roca de sobra encima */
export interface Mouth { x: number; y: number; dir: number; kind: 'pie' | 'ventana' | 'sima'; neck: number[]; score: number }
interface Pt { x: number; y: number }

export class Caves {
  private systems = new Map<string, System>();
  private rock: Noise;

  /** busy: ¿está ocupada la columna x (casa, edificio...)? sink: lo que tiene que bajar una cueva que llega hasta la altura top para no tocar la casa de encima */
  constructor(private seed: number, private s: Surface, private busy: (x: number) => boolean, private sink: (x: number, top: number) => number) { this.rock = new Noise(seed + 411); }

  /** Vacía en A (rejilla N x N desde x0, y0) las cuevas que la tocan (¿hay alguna?): guarda lo lejos que está cada muestra de la cueva */
  carve(A: Float32Array, x0: number, y0: number): boolean {
    if (!CAVES) return false;
    const b = { x0, y0, x1: x0 + N * S, y1: y0 + N * S }, out = (o: Box) => o.x1 < b.x0 || o.x0 > b.x1 || o.y1 < b.y0 || o.y0 > b.y1;
    let any = false;
    for (const sys of this.near(b)) {
      for (const t of sys.tunnels) if (!out(t) && (any = true)) for (let k = 0; k < t.nodes.length; k += 4) stamp(A, t.nodes[k], t.nodes[k + 1], t.nodes[k + 2], t.nodes[k + 3], x0, y0);
      for (const r of sys.rooms) if (!out(r) && (any = true)) this.stampRoom(A, r, x0, y0);
    }
    return any;
  }
  near(b: Box): System[] { return this.keys(b).map(([c, r]) => this.system(c, r)); }
  /** Lo que ya ha calculado otro hilo */
  give(c: number, r: number, s: System) { const k = c + ',' + r; if (!this.systems.has(k)) this.systems.set(k, s); }
  /** Qué sistemas tocan ese trozo de mundo */
  keys(b: Box): [number, number][] {
    const out: [number, number][] = [], R = this.s.relief;
    for (let c = R.at(b.x0 - SIDE - MARGIN); c <= R.at(b.x1 + SIDE + MARGIN); c++) for (let r = Math.floor((b.y0 - SIDE - MARGIN) / CAVE_ROW); r <= Math.floor((b.y1 + SIDE + MARGIN) / CAVE_ROW); r++) out.push([c, r]);
    return out;
  }
  /** ¿Hay una boca de cueva entre las columnas x0 y x1? */
  mouthIn(x0: number, x1: number): boolean {
    if (!CAVES) return false;
    let t = Infinity, b = -Infinity;
    for (let x = x0; x <= x1; x += 24) { const h = this.s.groundAt(Math.round(x)); t = Math.min(t, h); b = Math.max(b, h); }
    return this.near({ x0, x1, y0: t, y1: b }).some((s) => s.mouths.some((m) => m.x >= x0 && m.x <= x1));
  }
  /** ¿Se queda sin suelo alguna columna entre x0 y x1? Mira todo lo que se come cada cueva (entradas, túneles y salas), no solo el punto de la entrada */
  openIn(x0: number, x1: number): boolean {
    if (!CAVES) return false;
    let t = Infinity, b = -Infinity;
    for (let x = x0; x <= x1; x += 24) { const h = this.s.groundAt(Math.round(x)); t = Math.min(t, h); b = Math.max(b, h); }
    const eats = (n: ArrayLike<number>) => {
      for (let i = 0; i < n.length; i += 4) {
        const w = n[i + 2];
        if (n[i] + w < x0 || n[i] - w > x1 || n[i + 1] - n[i + 3] > b + 45) continue;
        for (const q of [-0.8, 0, 0.8]) if (n[i + 1] - n[i + 3] * (q ? 0.6 : 1) < this.s.groundAt(Math.round(n[i] + w * q)) + 45) return true;
      }
      return false;
    };
    return this.near({ x0, x1, y0: t, y1: b }).some((s) => s.mouths.some((m) => eats(m.neck))
      || s.tunnels.some((u) => u.x1 >= x0 && u.x0 <= x1 && eats(u.nodes)) || s.rooms.some((o) => o.x1 >= x0 && o.x0 <= x1 && eats([o.x, o.y, o.rx, o.ry])));
  }
  system(c: number, r: number): System {
    const key = c + ',' + r;
    let s = this.systems.get(key);
    if (!s) { s = this.make(c, r); this.systems.set(key, s); }
    return s;
  }

  // ── La roca ──
  /** De qué es la zona: 0 = capas tumbadas (galerías largas) … 1 = grietas de pie; y cuánto tiene de esponja (queso) */
  private style(x: number, y: number) { return { crack: smooth01(0.5 + 1.5 * this.rock.noise2(x / 5200, y / 3000 + 9)), sponge: smooth01(0.45 + 1.4 * this.rock.noise2(x / 4300 + 50, y / 2600)) }; }
  /** Lo que cuesta pasar por ahí: poco en las crestas del ruido (|n| cerca de 0), que forman hilos largos y revirados */
  private cost(x: number, y: number, crack: number) {
    const n = this.rock, wx = x + 130 * n.noise2(x / 700, y / 700 + 30), wy = y + 90 * n.noise2(x / 600 + 70, y / 600);
    const bed = Math.abs(n.noise2(wx / 1150, wy / 330 + 200)), joint = Math.abs(n.noise2(wx / 360 + 300, wy / 1050));
    return 0.3 + 3.4 * smooth01(mix(bed, joint, crack) / 0.45);
  }

  // ── Los pasos a los sistemas de al lado: los calculan igual los dos ──
  private hash(a: number, b: number, k: number) { return hash3(hashInt(a, b, this.seed + 977), k, 17); }
  /** El paso bajo el valle c, en el piso r */
  private sideDoor(c: number, r: number): Pt | null {
    const x = this.s.relief.valley(c).x, y = Math.max((r + 0.2 + 0.6 * this.hash(c, r, 1)) * CAVE_ROW, this.top(x, 120) + 190);
    return y < (r + 1) * CAVE_ROW - 120 ? { x, y } : null;
  }
  /** Los pasos por el suelo del piso r */
  private floorDoors(c: number, r: number): Pt[] {
    const R = this.s.relief, a = R.valley(c).x, b = R.valley(c + 1).x, y = (r + 1) * CAVE_ROW, out: Pt[] = [];
    for (const [k, u] of [[2, 0.18], [3, 0.6]]) { const x = a + (b - a) * (u + 0.22 * this.hash(c, r, k)); if (this.top(x, 120) + 170 < y && !this.sink(x, y - 120)) out.push({ x, y }); }
    return out;
  }
  /** El punto más alto del suelo en |x - X| <= w */
  private top(X: number, w: number) { let t = Infinity, b = -Infinity; for (let x = X - w; x <= X + w; x += 24) { const h = this.s.groundAt(Math.round(x)); t = Math.min(t, h); b = Math.max(b, h); } return b; }

  // ── Las entradas ──
  /** Los sitios del macizo que piden una boca: donde un llano o una repisa topa con una pared, en mitad de un paredón, y simas en lo llano */
  private findMouths(a: number, b: number, y0: number, y1: number, rng: () => number): Mouth[] {
    const h = (x: number) => this.s.groundAt(Math.round(x)), all: Mouth[] = [];
    const free = (x: number, w: number) => { for (let q = -w; q <= w; q += 40) if (this.busy(x + q) || this.s.poolDipAt(x + q) > 0) return false; return Math.abs(x) > 420; };
    for (let x = a + 160; x < b - 160; x += 32) {
      const y = h(x);
      if (y < y0 + 90 || y > y1 - 90) continue;
      for (const dir of [-1, 1]) {
        const rise = y - h(x + dir * 130), out = Math.abs(h(x - dir * 110) - y), deep = y - h(x + dir * 330);
        if (rise < 75 || deep < 110) continue;
        const foot = out < 70 && y - h(x + dir * 24) < 75, window = !foot && rise > 190 && h(x - dir * 90) - y > 120;
        if (!foot && !window) continue;
        const neck = this.neck(x, y, dir, rise, rng);
        if (!neck || !free(x + dir * 90, 200)) continue;
        all.push({ x, y, dir, kind: foot ? 'pie' : 'ventana', neck, score: (foot ? 1.2 : 0.35) + rise / 500 + rng() * 0.7 - (rise < 110 ? 9 : 0) });       // (una pared baja, solo si no hay otra cosa)
      }
      // Sima: un embudo en lo llano (nunca en el fondo de un valle encharcado)
      if (rng() < 0.4 && Math.abs(h(x + 150) - h(x - 150)) < 110 && Math.abs(h(x + 60) - h(x - 60)) < 40 && this.s.swampAt(x) < 0.3 && free(x, 260)) {
        const wide = 62 + 70 * rng() ** 2, D = 190 + 130 * rng(), neck: number[] = [], ph = rng() * 6, lean = (rng() - 0.5) * 90;
        for (let d = -14; d <= D; d += STEP) { const u = clamp01(d / D), r = 47 + (wide - 47) * Math.pow(1 - clamp01(d / 120), 1.6) + 5 * Math.sin(d / 34 + ph); neck.push(x + lean * smooth01(u) + 14 * Math.sin(d / 70 + ph) * u, y + d, r, 34); }
        if (y + D < y1 - 90 && !neck.some((_, k) => k % 4 === 0 && this.sink(neck[k], neck[k + 1] - 60) > 0)) all.push({ x, y, dir: 0, kind: 'sima', neck, score: CAVE_SINKHOLE * (0.6 + rng()) });
      }
    }
    // Las mejores, separadas; y si se puede, alguna a cada lado del monte
    all.sort((p, q) => q.score - p.score);
    const got: Mouth[] = [], mid = (a + b) / 2, max = 2 + Math.round((b - a) / 1700);
    const add = (m: Mouth) => { if (got.length < max && got.every((o) => Math.hypot(o.x - m.x, (o.y - m.y) * 1.6) > CAVE_MOUTH_GAP) && got.filter((o) => o.kind === m.kind).length < (m.kind === 'pie' ? 9 : 2)) got.push(m); };
    for (const left of [true, false]) { const m = all.find((o) => o.score > 0 && o.x < mid === left && o.kind !== 'sima'); if (m) add(m); }
    for (const m of all) if (m.score > 0 || !got.length) add(m);
    return got;
  }
  /** El primer tramo de una boca de pared: entra casi llano hasta tener roca de sobra encima. Su forma, según lo alta que sea la pared: portal, rendija o abrigo */
  private neck(x: number, y: number, dir: number, rise: number, rng: () => number): number[] | null {
    const h = (X: number) => this.s.groundAt(Math.round(X)), out: number[] = [], pick = rng(), ph = rng() * 6;
    const high = pick < 0.45 ? clamp(rise * 0.42, 60, 120) : pick < 0.75 ? clamp(rise * 0.55, 62, 165) : 56, wide = pick < 0.45 ? 1.25 : pick < 0.75 ? 0.6 : 2.1, len = pick < 0.45 ? 210 : pick < 0.75 ? 110 : 150, slope = 0.04 + 0.2 * rng();
    let from = -40;
    while (from > -130 && h(x + dir * from) < y + 6) from -= 20;                                      // (que asome fuera, sin comerse la repisa)
    from = Math.max(from, -50);
    for (let d = from; d <= 620; d += STEP) {
      const X = x + dir * d, u = clamp01(d / len), floor = y + 2 + slope * Math.max(0, d) + 4 * Math.sin(d / 60 + ph) * u;
      let ry = mix(high, 45, smooth01(u)) + 4 * Math.sin(d / 37 + ph);
      if (d > 30) { let roof = Infinity; for (const q of [-30, 0, 30]) roof = Math.min(roof, floor - h(X + q)); ry = Math.min(ry, (roof - CAVE_ROOF) / 2); if (ry < 40) { if (d > 90) return null; ry = 40; } }
      if (this.sink(X, floor - 2 * ry - 30) > 0) return null;
      out.push(X, floor - ry, Math.max(38, ry * mix(wide, 1.25, smooth01(u))), ry);
      if (d > 150 && floor - 45 - this.top(X, 60) > 130) return out;
    }
    return null;
  }

  // ── Un sistema ──
  private make(c: number, r: number): System {
    const none: System = { tunnels: [], rooms: [], mouths: [] }, R = this.s.relief, a = R.valley(c).x, b = R.valley(c + 1).x, y0 = r * CAVE_ROW, y1 = y0 + CAVE_ROW;
    const nx = Math.ceil((b - a) / G) + 1, ny = Math.round(CAVE_ROW / G) + 1, dx = (b - a) / (nx - 1), n = nx * ny, X = (k: number) => a + (k % nx) * dx, Y = (k: number) => y0 + ((k / nx) | 0) * G;
    // El suelo de cada columna (el más bajo de alrededor: ahí es donde una cueva asomaría)
    const h0 = new Float32Array(nx + 10), roof = new Float32Array(nx), near = new Float32Array(nx);
    for (let i = 0; i < nx + 10; i++) h0[i] = this.s.groundAt(Math.round(a + (i - 5) * dx));
    let any = false;
    for (let i = 0; i < nx; i++) { let v = -Infinity; for (let q = 0; q < 11; q++) v = Math.max(v, h0[i + q]); roof[i] = v; near[i] = Math.max(h0[i + 3], h0[i + 4], h0[i + 5], h0[i + 6], h0[i + 7]); if (v + 200 < y1) any = true; }
    if (!any) return none;
    const rng = mulberry32(hashInt(c, r, this.seed + 5309)), rock = new Float32Array(n), crack = new Float32Array(n);
    for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = X(k), y = y0 + j * G;
      if (y - near[i] < CAVE_ROOF + 45) { rock[k] = Infinity; continue; }
      crack[k] = this.style(x, y).crack;
      rock[k] = this.sink(x, y - 85) > 0 ? Infinity : this.cost(x, y, crack[k]) + (y - roof[i] < CAVE_ROOF + 52 ? 9 : 0);       // (pegado a la ladera, solo si no hay más remedio)
    }
    const cell = (p: Pt) => clamp(Math.round((p.y - y0) / G), 0, ny - 1) * nx + clamp(Math.round((p.x - a) / dx), 0, nx - 1);

    // Lo que hay que unir
    const mouths = this.findMouths(a, b, y0, y1, rng), ends: { k: number; at: Pt }[] = [];
    const put = (p: Pt) => { const k = cell(p); rock[k] = Math.min(rock[k], 1); ends.push({ k, at: p }); };
    for (const p of [this.sideDoor(c, r), this.sideDoor(c + 1, r), ...this.floorDoors(c, r), ...this.floorDoors(c, r - 1)]) if (p) put(p);
    const doors = new Map<Pt, Mouth>();
    for (const m of mouths) { const q = m.neck.length - 4, p = { x: m.neck[q], y: m.neck[q + 1] }; doors.set(p, m); put(p); }
    const rooms = this.placeRooms(a, b, y0, y1, roof, dx, mouths, rng), first = ends.length;
    for (const o of rooms) put({ x: o.x, y: o.y + o.ry * (o.kind === 'grieta' ? 0.3 : 0.25) });
    if (!ends.length) return none;

    // Los conductos: cada uno por lo más barato hasta lo que ya hay
    const parent = new Int32Array(n).fill(-1), net = new Uint8Array(n), flow = new Float32Array(n), done = new Uint8Array(ends.length), paths: number[][] = [], jump = new Set<number>();
    const search = new Search(nx, ny, rock);
    net[ends[0].k] = 1; done[0] = 1;
    const nets = [ends[0].k];
    for (;;) {
      const goal = new Map<number, number>();
      ends.forEach((e, i) => { if (!done[i]) { if (net[e.k]) done[i] = 1; else goal.set(e.k, i); } });
      if (!goal.size) break;
      const got = search.run(nets, (k) => goal.has(k));
      if (got < 0) {
        // Lo que queda está en otro monte del mismo piso: si tiene boca, es una cueva aparte (un paso de lado a lado, o un abrigo)
        const e = ends.findIndex((q, i) => !done[i] && doors.has(q.at));
        if (e < 0) break;
        net[ends[e].k] = 1; done[e] = 1; nets.push(ends[e].k);
        continue;
      }
      const path = search.trace(got);                                   // de la meta a lo que ya había
      for (let i = 0; i < path.length - 1; i++) { parent[path[i]] = path[i + 1]; net[path[i]] = 1; nets.push(path[i]); }
      done[goal.get(got)!] = 1;
      paths.push(path);
    }
    ends.forEach((e, i) => { if (done[i]) for (let k = e.k, t = 0; k >= 0 && t < n; k = parent[k], t++) flow[k]++; });
    // Y unas cuantas vueltas: sin ellas todo serían callejones
    const live = ends.map((_, i) => i).filter((i) => done[i]);
    for (let t = 0, made = 0; t < CAVE_LOOPS * 4 && made < CAVE_LOOPS && live.length > 3; t++) {
      const i = live[Math.floor(rng() * live.length)], o = live.filter((q) => q !== i && !jump.has(i * 99 + q)).sort((p, q) => dist(ends[p].at, ends[i].at) - dist(ends[q].at, ends[i].at))[1 + Math.floor(rng() * 2)];
      if (o === undefined || dist(ends[o].at, ends[i].at) > 2600) continue;
      jump.add(i * 99 + o); jump.add(o * 99 + i);
      if (search.run([ends[i].k], (k) => k === ends[o].k, net) < 0) continue;
      const path = search.trace(ends[o].k), fresh = path.filter((k) => !net[k]).length;
      if (fresh < 18) continue;
      made++;
      // (solo lo nuevo: lo que va por una galería ya hecha se queda como está)
      let run: number[] = [];
      path.forEach((k, q) => { if (!net[k] || net[path[q + 1]] === 0 || net[path[q - 1]] === 0) run.push(k); else { if (run.length > 4) paths.push(run); run = []; } });
      if (run.length > 4) paths.push(run);
      for (const k of path) net[k] = 1;
    }

    // Se excava
    const at = new Map<number, Pt>();
    for (const e of ends) at.set(e.k, e.at);
    const tunnels = paths.map((p) => this.bore(p.map((k) => at.get(k) ?? { x: X(k), y: Y(k) }), p.map((k) => Math.max(1, flow[k])), rng));
    const open = ends.flatMap((e, i) => (done[i] && doors.has(e.at) ? [doors.get(e.at)!] : []));
    for (const m of open) tunnels.push(tunnel(m.neck));
    return { tunnels, rooms: rooms.filter((_, i) => done[first + i]).map((o) => ({ ...o, x0: o.x - o.rx * 1.25 - MARGIN - Math.abs(o.lean) * o.ry, x1: o.x + o.rx * 1.25 + MARGIN + Math.abs(o.lean) * o.ry, y0: o.y - o.ry * 1.25 - MARGIN, y1: o.y + o.ry * 1.25 + MARGIN })), mouths: open };
  }

  /** Un túnel por esos puntos: curvas suaves, más grande cuanta más agua junta, y con estrecheces y ensanches. Donde baja mucho, pozo; y a ratos, cañón: alto y con el suelo hundido */
  private bore(p: Pt[], flow: number[], rng: () => number): Tunnel {
    // Se suaviza el zigzag de la rejilla sin mover los extremos
    let q = p.map((o) => ({ ...o }));
    for (let t = 0; t < 7; t++) q = q.map((o, i) => (i === 0 || i === q.length - 1 ? o : { x: (q[i - 1].x + 2 * o.x + q[i + 1].x) / 4, y: (q[i - 1].y + 2 * o.y + q[i + 1].y) / 4 }));
    const nodes: number[] = [], ph = rng() * 900;
    let run = 0;
    for (let i = 0; i < q.length; i++) {
      const o = q[i], e = q[Math.min(q.length - 1, i + 1)], L = Math.hypot(e.x - o.x, e.y - o.y), st = Math.max(1, Math.round(L / STEP));
      const u = q[Math.max(0, i - 2)], v = q[Math.min(q.length - 1, i + 2)], steep = smooth01((Math.abs(v.y - u.y) / (Math.hypot(v.x - u.x, v.y - u.y) + 1) - 0.6) / 0.3);
      for (let s = 0; s < (i === q.length - 1 ? 1 : st); s++) {
        const t = s / st, x = o.x + (e.x - o.x) * t, y = o.y + (e.y - o.y) * t;
        run += L / st;
        const f = flow[i], wide = 0.5 + 0.5 * this.rock.noise2(run / 420 + ph, 3), big = this.rock.noise2(run / 900 + ph, 8), size = mix(CAVE_TUNNEL[0], CAVE_TUNNEL[1], clamp01(0.75 * wide * wide + 0.15 * Math.log2(f)));
        const canyon = smooth01((big - 0.25) / 0.3) * (1 - steep), low = smooth01((-big - 0.45) / 0.25) * (1 - steep);
        let ry = size * (1 + 0.95 * canyon) * mix(1, 0.84, low), rx = size * mix(mix(1.35, 1, canyon), 1.7, low) * mix(1, 0.95, steep);
        // (con su techo de roca: si el suelo de fuera está cerca, más bajo)
        ry = clamp(ry, 40, Math.max(40, y + 40 - CAVE_ROOF - this.top(x, 48)));
        while (ry > 40 && this.sink(x, y + size - 2 * ry - 30) > 0) ry -= 8;                      // (y sin tocar la casa de encima)
        nodes.push(x, y + size - ry, rx, ry);
      }
    }
    return tunnel(nodes);
  }

  // ── Las salas ──
  /** Dónde y cuáles: separadas, con su techo, más grandes cuanto más hondo, y del tipo que pida la roca */
  private placeRooms(a: number, b: number, y0: number, y1: number, roof: Float32Array, dx: number, mouths: Mouth[], rng: () => number): Room[] {
    const out: Room[] = [], want = Math.round(((b - a) * (y1 - y0)) / CAVE_ROOM_AREA);
    for (let t = 0; t < want * 14 && out.length < want; t++) {
      const x = mix(a, b, rng()), y = mix(y0, y1, rng()), { crack, sponge } = this.style(x, y), depth = y - this.s.groundAt(Math.round(x)), k = rng(), huge = !out.length && depth > 900 && rng() < 0.3, grow = huge ? 1.9 + 0.7 * rng() : (0.7 + 0.85 * rng() ** 1.7) * (1 + 0.3 * smooth01(depth / 2600));
      // (de vez en cuando, una enorme: lo que se recuerda de una cueva)
      const kind: RoomKind = huge ? (k < 0.65 ? 'catedral' : 'boveda') : k < 0.75 * sponge ? 'queso' : k < 0.75 * sponge + 0.6 * crack * (1 - 0.6 * sponge) ? 'grieta' : rng() < 0.36 ? 'boveda' : rng() < 0.55 ? 'catedral' : 'lago';
      let [rx, ry] = { boveda: [250, 125], catedral: [330, 185], queso: [390, 210], grieta: [95, 290], lago: [330, 82] }[kind];
      rx *= grow; ry *= grow;
      const lean = kind === 'grieta' ? (rng() - 0.5) * 0.7 : (rng() - 0.5) * 0.16, w = rx + Math.abs(lean) * ry;
      if (x - w * 1.2 < a + 20 || x + w * 1.2 > b - 20 || y - ry * 1.2 < y0 + 20 || y + ry * 1.2 > y1 - 20) continue;
      let ok = true;
      for (let i = Math.floor((x - w * 1.15 - a) / dx); i <= Math.ceil((x + w * 1.15 - a) / dx) && ok; i++) if (y - ry * 1.15 - roof[clamp(i, 0, roof.length - 1)] < CAVE_ROOF + 40 || this.sink(a + i * dx, y - ry * 1.15 - 30) > 0) ok = false;
      if (!ok || out.some((o) => Math.abs(o.x - x) < o.rx + w + 150 && Math.abs(o.y - y) < o.ry + ry + 90) || mouths.some((m) => Math.hypot(m.x - x, m.y - y) < w + 200)) continue;
      const room: Room = { kind, x, y, rx, ry, lean, seed: rng() * 900, spikes: [] };
      if (kind === 'catedral') {
        // Coladas: pocas, gordas y separadas. Las que cuelgan dejan sitio para pasar por debajo (no se puede ir por detrás)
        for (let t = 0, n = 2 + rx / 170; t < n * 4 && room.spikes.length < n; t++) {
          const sx = x + rx * (rng() - 0.5) * 1.5, w = (22 + 16 * rng()) * Math.sqrt(grow), up = rng() < 0.3, tall = ry * (1.45 - 0.9 * ((sx - x) / rx) ** 2);
          const len = up ? Math.min(0.3 * tall, tall - 120) : Math.min((0.35 + 0.4 * rng()) * tall, tall - 125);
          if (len > w * 1.1 && room.spikes.every((q) => Math.abs(q.x - sx) > 95 + q.w + w)) room.spikes.push({ x: sx, w, len, up });
        }
      }
      out.push(room);
    }
    return out;
  }

  /** Lo dentro que está de la sala cada muestra (px) */
  private stampRoom(A: Float32Array, r: Room & Box, x0: number, y0: number) {
    const i0 = Math.max(0, Math.ceil((r.x0 - x0) / S)), i1 = Math.min(N - 1, Math.floor((r.x1 - x0) / S)), j0 = Math.max(0, Math.ceil((r.y0 - y0) / S)), j1 = Math.min(N - 1, Math.floor((r.y1 - y0) / S));
    const n = this.rock, mr = Math.min(r.rx, r.ry), q = r.seed;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + i * S, y = y0 + j * S, ex = (x - r.x - r.lean * (y - r.y)) / r.rx, ey = (y - r.y) / r.ry;
      if (ex * ex + ey * ey > 1.7) continue;
      // Contorno irregular, a lo grande: ninguna sala es un óvalo
      const wob = 1 + 0.17 * n.noise2(ex * 1.3 + q, ey * 1.3) + 0.08 * n.noise2(ex * 3.1, ey * 3.1 + q);
      let v = (wob - Math.sqrt(ex * ex + ey * ey)) * mr;
      if (r.kind === 'boveda' || r.kind === 'catedral') {
        // El techo se cayó: el suelo es el derrumbe, a montones
        const floor = r.y + r.ry * (0.5 - 0.22 * n.noise2(x / 230 + q, 5) - 0.1 * n.noise2(x / 85, q));
        v = Math.min(v, (floor - y) * 0.9);
      } else if (r.kind === 'queso') { const e2 = ex * ex + ey * ey; v = Math.min(v + 30, 70 * (n.noise2(x / 270 + q, y / 185) + 0.25 * n.noise2(x / 120, y / 100 + q) + 0.62 - 1.25 * e2 * e2)); }      // (se cierra poco a poco hacia el borde: cortado de golpe deja flecos)
      else if (r.kind === 'lago') v = Math.min(v, (y - r.y + r.ry * (0.75 + 0.35 * n.noise2(x / 190, q))) * 0.9);        // techo de capa, casi llano; el fondo, una cubeta
      else v = Math.min(v, (1 + 0.55 * n.noise2(3, y / 150 + q)) * r.rx - Math.abs(ex) * r.rx);                         // la grieta se estrecha y se abre
      if (v > -MARGIN) {
        for (const s of r.spikes) {
          const base = s.up ? r.y + r.ry * 0.6 : r.y - r.ry * Math.sqrt(Math.max(0, 1 - ((s.x - r.x) / r.rx) ** 2)) * 1.02, d = (s.up ? base - y : y - base) / s.len;
          if (d < 1.15) v = Math.min(v, Math.abs(x - s.x - 5 * n.noise2(y / 60, s.x)) - s.w * Math.pow(clamp01(1 - d), 0.75));
        }
      }
      const k = j * N + i;
      if (v > A[k]) A[k] = v;
    }
  }
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
function tunnel(list: number[]): Tunnel {
  const nodes = new Float32Array(list), t: Tunnel = { nodes, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (let k = 0; k < nodes.length; k += 4) {
    t.x0 = Math.min(t.x0, nodes[k] - nodes[k + 2] - MARGIN); t.x1 = Math.max(t.x1, nodes[k] + nodes[k + 2] + MARGIN);
    t.y0 = Math.min(t.y0, nodes[k + 1] - nodes[k + 3] - MARGIN); t.y1 = Math.max(t.y1, nodes[k + 1] + nodes[k + 3] + MARGIN);
  }
  return t;
}

/** Estampa una elipse: guarda lo lejos que está cada muestra de entrar en ella */
function stamp(A: Float32Array, nx: number, ny: number, rx: number, ry: number, x0: number, y0: number) {
  const i0 = Math.max(0, Math.ceil((nx - rx - MARGIN - x0) / S)), i1 = Math.min(N - 1, Math.floor((nx + rx + MARGIN - x0) / S));
  const j0 = Math.max(0, Math.ceil((ny - ry - MARGIN - y0) / S)), j1 = Math.min(N - 1, Math.floor((ny + ry + MARGIN - y0) / S));
  const mr = Math.min(rx, ry);
  for (let j = j0; j <= j1; j++) {
    const dy = (y0 + j * S - ny) / ry, dy2 = dy * dy, row = j * N;
    for (let i = i0; i <= i1; i++) { const dx = (x0 + i * S - nx) / rx, v = (1 - Math.sqrt(dx * dx + dy2)) * mr; if (v > A[row + i]) A[row + i] = v; }
  }
}

/** El camino más barato por la rejilla (Dijkstra). Subir y bajar cuesta algo más que ir de lado */
class Search {
  private d: Float32Array; private from: Int32Array; private heap: number[] = [];
  constructor(private nx: number, private ny: number, private rock: Float32Array) { this.d = new Float32Array(nx * ny); this.from = new Int32Array(nx * ny); }

  /** Desde starts hasta la primera celda que cumple goal (-1 = no se llega). avoid: celdas que cuestan de más, para no repetir galería */
  run(starts: number[], goal: (k: number) => boolean, avoid?: Uint8Array): number {
    const { nx, ny, rock, d, from } = this, h = this.heap;
    d.fill(Infinity); h.length = 0;
    for (const k of starts) { d[k] = 0; from[k] = -1; this.push(k); }
    while (h.length) {
      const k = this.pop(), dk = d[k];
      if (dk < 0) continue;
      if (goal(k)) return k;
      d[k] = -1 - dk;                                    // (cerrada)
      const i = k % nx, j = (k / nx) | 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        if ((!a && !b) || i + a < 0 || i + a >= nx || j + b < 0 || j + b >= ny) continue;
        const o = k + b * nx + a;
        if (d[o] < 0 || rock[o] === Infinity) continue;
        const c = dk + rock[o] * (a && b ? 1.5 : b ? 1.35 : 1) * (avoid?.[o] ? 5 : 1);
        if (c < d[o]) { d[o] = c; from[o] = k; this.push(o); }
      }
    }
    return -1;
  }
  trace(k: number): number[] { const out: number[] = []; for (let t = 0; k >= 0 && t < 1e5; t++) { out.push(k); k = this.from[k]; } return out; }

  // Montón de parejas (coste, celda)
  private push(k: number) {
    const h = this.heap, v = this.d[k];
    let i = h.length; h.push(v, k);
    while (i > 0) { const p = ((i >> 1) - 1) >> 1 << 1; if (h[p] <= v) break; h[i] = h[p]; h[i + 1] = h[p + 1]; i = p; }
    h[i] = v; h[i + 1] = k;
  }
  private pop(): number {
    const h = this.heap, top = h[1], k = h.pop()!, v = h.pop()!, n = h.length;
    if (n) { let i = 0; for (;;) { let c = 2 * i + 2; if (c >= n) break; if (c + 2 < n && h[c + 2] < h[c]) c += 2; if (h[c] >= v) break; h[i] = h[c]; h[i + 1] = h[c + 1]; i = c; } h[i] = v; h[i + 1] = k; }
    return top;
  }
}
