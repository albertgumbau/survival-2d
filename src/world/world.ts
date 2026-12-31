import { wreckCell } from './gen/wrecks';
import { Container, Renderer, Texture, UniformGroup } from 'pixi.js';
import { LightMaps } from '../render/lightMaps';
import { Lighting, buildNormalMap, buildAtlas, tilePixels, type TilePixels } from '../render/lighting';
import { Chunk } from './chunk';
import { WorldGenerator, type ChunkData, type Job } from './gen/generator';
import { Crew } from './gen/crew';
import type { Building } from './gen/buildings';
import type { HouseSite } from './gen/houses';
import { Tile, blocksLight } from './tiles';
import {
  WORLD_AHEAD, AHEAD_TIME, CHUNK_LEAD, CHUNK_BUDGET, OCC_MARGIN, OCC_TEXEL, PRINT_MAX, PRINT_RECOVER, PRINT_WIDTH, PRINT_DEPTH, CHUNK_SIZE, CHUNK_LOAD_MARGIN, CHUNKS_PER_FRAME,
  LIGHT_HAZE, FLASH_INTENSITY, FLASH_RINGS, FLASH_STREAKS, FLASH_SPOT_ELONGATION, TERRAIN_PIXEL_SIZE,
} from '../config';

const key = (cx: number, cy: number) => cx * 0x200000 + cy;   // (un número: como texto, cada consulta crearía una cadena)

/** Un trozo del mundo con sus propios choques. tiles: 0 = lo que diga el terreno, 1 = aire, 2 = sólido, 3 = suelo fino (plataforma) */
export interface TilePatch { x: number; y: number; w: number; h: number; tiles: Uint8Array }

/** Carga y descarga chunks alrededor de la cámara, y responde qué hay en cada punto */
export class World {
  /** Aquí van los chunks. Se dibuja directamente en pantalla, a resolución real. */
  readonly container = new Container();
  private chunks = new Map<number, Chunk>();
  // El último trozo consultado: casi siempre se pregunta varias veces seguidas por el mismo
  private lastKey = NaN;
  private lastChunk: Chunk | undefined;
  private generator: WorldGenerator;
  /** Al moverse, el mundo se calcula en otros hilos */
  readonly crew: Crew;
  /** Valores que comparten todos los chunks en el shader (los que no cambian nunca van escritos en él: render/shaders/fixed.ts) */
  readonly shared = new UniformGroup({
    uPPU: { value: 1, type: 'f32' },
    uUnlit: { value: 0, type: 'f32' },             // 1 = sin iluminación (tecla H): colores tal cual
    uPixel: { value: 1, type: 'f32' },
    uMudPools: { value: new Float32Array(32), type: 'vec4<f32>', size: 8 },
    uMudCount: { value: 0, type: 'f32' },
    uMudWidth: { value: 14, type: 'f32' },
    uZoom: { value: 1, type: 'f32' },             // zoom del mapa (1 = normal): píxeles de mundo por píxel de la imagen de sprites
    // Pantano a lo largo de la vista (20 muestras, cada uSwampRect.y píxeles desde uSwampRect.x): hierba por todo
    uSwamp: { value: new Float32Array(20), type: 'vec4<f32>', size: 5 },
    uGrassTone: { value: new Float32Array(20), type: 'vec4<f32>', size: 5 },   // su color en esas mismas muestras (ver grassTone)
    uPrints: { value: new Float32Array(64), type: 'vec4<f32>', size: 16 },   // huellas en la arena: x, y (suelo), fuerza (0..1), -
    uPrintCount: { value: 0, type: 'f32' },
    uSwampRect: { value: new Float32Array(2), type: 'vec2<f32>' },
    uShut: { value: 0, type: 'f32' },
    uOccRect: { value: new Float32Array([0, 0, 512, 512]), type: 'vec4<f32>' },
    uBad: { value: 0, type: 'f32' },
    uLmRect: { value: new Float32Array([0, 0, 512, 512]), type: 'vec4<f32>' },
    uGiRect: { value: new Float32Array([0, 0, 512, 512]), type: 'vec4<f32>' },
    uGiPrevRect: { value: new Float32Array([0, 0, 0, 0]), type: 'vec4<f32>' },
    uFmRect: { value: new Float32Array([0, 0, 512, 512]), type: 'vec4<f32>' },
    uShRect: { value: new Float32Array([0, 0, 512, 512]), type: 'vec4<f32>' },
    uFlash: { value: new Float32Array([0, 0, 0, 0]), type: 'vec4<f32>' },
    uFlashTarget: { value: new Float32Array([0, 0, 0, FLASH_SPOT_ELONGATION]), type: 'vec4<f32>' },
    uFlashFx: { value: new Float32Array([FLASH_INTENSITY, FLASH_RINGS, FLASH_STREAKS, LIGHT_HAZE]), type: 'vec4<f32>' },
    ...Lighting.uniforms(),
  });
  /** Los mapas de luz de la zona visible (obstáculos, luz, sombras, pared de fondo) */
  readonly maps = new LightMaps(this.shared);

  private tile: Texture;
  readonly normal: Texture;
  private sandTile: Texture;
  private slabNormal: Texture;
  private matA: Texture;
  private matN: Texture;
  readonly sandNormal: Texture;
  /** La tierra y la arena, en píxeles: la roca que trepa por las casas es la misma */
  readonly ground: { rock: TilePixels; sand: TilePixels; hide: TilePixels };

  constructor(seed: number, rockTexture: Texture, sandTexture: Texture, mudTexture: Texture, grassTexture: Texture, slabTexture: Texture, slateTexture: Texture, cobbleTexture: Texture, gravelTexture: Texture) {
    this.generator = new WorldGenerator(seed);
    this.crew = new Crew(seed, this.generator, key);
    // Sin suavizado y repitiéndose. Con mipmaps, para que al alejar la vista se promedie.
    for (const t of [rockTexture, sandTexture, mudTexture, grassTexture, slabTexture, slateTexture, cobbleTexture, gravelTexture]) {
      const src = t.source;
      src.autoGenerateMipmaps = true;
      src.style.addressMode = 'repeat';
      src.style.magFilter = 'nearest';
      src.style.minFilter = 'nearest';
      src.style.mipmapFilter = 'linear';
    }
    this.tile = rockTexture;
    this.ground = { rock: tilePixels(rockTexture), sand: tilePixels(sandTexture), hide: tilePixels(mudTexture) };
    this.normal = buildNormalMap(rockTexture);
    this.sandTile = sandTexture;
    this.sandNormal = buildNormalMap(sandTexture);
    this.slabNormal = buildNormalMap(slabTexture);
    // Materiales secundarios en dos tiras (color y relieve), por el límite de 16 texturas del shader. El orden es el de
    // los índices de matA/matN en shaders/terrain.ts
    this.matA = buildAtlas([slabTexture, mudTexture, grassTexture, slateTexture, cobbleTexture, gravelTexture]);
    this.matN = buildAtlas([this.slabNormal, buildNormalMap(slateTexture), buildNormalMap(cobbleTexture), buildNormalMap(gravelTexture)]);
  }

  private view = { x: 0, y: 0, w: 0, h: 0 };

  /** El mapa de obstáculos de la zona visible. Llamar cada fotograma antes de dibujar el terreno */
  renderOcclusion(renderer: Renderer, viewX: number, viewY: number, viewW: number, viewH: number) {
    this.view = { x: viewX, y: viewY, w: viewW, h: viewH };
    this.maps.renderOcclusion(renderer, this.view);
    // ¿Hay formaciones en la zona? (su pared de fondo tapa la luz y deja haces por sus huecos)
    const r = this.shared.uniforms.uOccRect as Float32Array;
    let bad = 0;
    for (let k = 0; k <= 16 && !bad; k++) { const x = r[0] + r[2] * k / 16; if (this.knows(x) && this.generator.formAt(x)) bad = 1; }
    this.shared.uniforms.uBad = bad;
  }

  /** Los mapas de luz. Llamar cada fotograma, después de renderOcclusion y applyLighting */
  renderLightmap(renderer: Renderer) {
    this.maps.renderLight(renderer, this.view, this.shared.uniforms.uBad > 0.5);
  }

  /** Primer punto que tapa la luz en línea recta desde (x, y) con este ángulo, hasta maxDist (o null). Para la linterna. Las casas también cuentan; sus suelos finos, solo con planks */
  raycast(x: number, y: number, angle: number, maxDist: number, planks = false): { x: number; y: number; dist: number } | null {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    for (let t = 2; t < maxDist; t += 2) {
      const px = x + dx * t, py = y + dy * t;
      const at = this.getTile(px, py);
      if (blocksLight(at) || planks && at === Tile.Plank) return { x: px, y: py, dist: t };
    }
    return null;
  }

  /** Lo que alumbra la linterna (0..1): con poca batería, menos */
  dimFlashlight(k: number) { (this.shared.uniforms.uFlashFx as Float32Array)[0] = FLASH_INTENSITY * k; }

  /** Linterna: desde (x, y) apuntando con este ángulo (radianes); la mancha va a dist píxeles, en (tx, ty). */
  setFlashlight(on: boolean, x = 0, y = 0, angle = 0, tx = 0, ty = 0, dist = 0) {
    (this.shared.uniforms.uFlash as Float32Array).set([x, y, angle, on ? 1 : 0]);
    const t = this.shared.uniforms.uFlashTarget as Float32Array;
    t[0] = tx; t[1] = ty; t[2] = on ? dist : 0;
  }

  /** Pasa el estado de la luz al shader. Llamar cada frame con la zona visible. */
  applyLighting(lighting: Lighting, viewX: number, viewY: number, viewW: number, viewH: number) {
    lighting.apply(this.shared.uniforms, viewX, viewY, viewW, viewH);
  }

  /** Altura de la superficie en la columna x (en píxeles) */
  surfaceHeight(x: number): number {
    return this.generator.surfaceHeight(x);
  }

  /** ¿El terreno en este punto ya está generado? (lo que no lo está cuenta como roca) */
  isLoaded(x: number, y: number): boolean {
    return this.chunks.has(key(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE)));
  }

  /** ¿Y también lo que hay a m px a la redonda? Lo que no está cargado cuenta como roca: sin mirar esto, los bichos andan por el borde de un trozo
   *  que aún no existe, o las cosas se posan en él, y al cargarse se quedan flotando */
  isLoadedNear(x: number, y: number, m: number) { return this.isLoaded(x - m, y - m) && this.isLoaded(x + m, y - m) && this.isLoaded(x - m, y + m) && this.isLoaded(x + m, y + m); }

  /** Cubeta de agua del tramo c de la superficie (o null) */
  /** La zona arruinada más cercana a x: dónde ponerse para entrar andando (la busca el equipo que hace el mundo) */
  async nearestWreck(x: number): Promise<{ x: number; y: number } | null> {
    for (let d = 0; d < 12; d++) {
      const cells = [...new Set([-d, d])].map((s) => wreckCell(x) + s);
      while (!cells.map((c) => this.crew.want({ kind: 'wreck', c })).every(Boolean)) await new Promise((r) => setTimeout(r, 30));
      const near = cells.map((c) => this.generator.wrecks.site(c)).filter((s) => s !== null).sort((a, b) => Math.abs(a.x0 - x) - Math.abs(b.x0 - x))[0];
      if (near) { const to = near.x0 + 150; await this.prepare(to); return { x: to, y: this.surfaceHeight(to) }; }
    }
    return null;
  }
  poolSite(c: number) { return this.generator.poolSite(c); }

  /** Lo hondo que es el agua de una cubeta en x (0 = sin agua) */
  poolDipAt(x: number) { return this.generator.poolDipAt(x); }
  /** Huellas en la arena (solo visual): la arena se hunde mientras el pie está apoyado y vuelve al levantarlo */
  private prints: { x: number; y: number; s: number; leg: number }[] = [];
  /** Cada fotograma: los pies (dónde y si están apoyados en la arena) */
  updateFootprints(dt: number, feet: { x: number; y: number; down: boolean }[]) {
    feet.forEach((f, i) => {
      let cur = this.prints.find((p) => p.leg === i);
      if (cur && (!f.down || Math.abs(cur.x - f.x) > 1.5)) { cur.leg = -1; cur = undefined; }   // levantó el pie: suelta su huella
      if (!cur && f.down && this.generator.sandAt(f.x, f.y + 2) > 0.5) {
        if (this.prints.length >= PRINT_MAX) this.prints.shift();
        this.prints.push({ x: f.x, y: f.y, s: 0, leg: i });
      }
    });
    // Se hunde deprisa al pisar y vuelve más despacio (suave) al levantar
    for (const p of this.prints) {
      const goal = p.leg >= 0 ? 1 : 0;
      p.s += (goal - p.s) * (1 - Math.exp(-dt * (goal > p.s ? 30 : PRINT_RECOVER)));
    }
    this.prints = this.prints.filter((p) => p.leg >= 0 || p.s > 0.02);
    const a = this.shared.uniforms.uPrints as Float32Array;
    this.prints.forEach((p, i) => a.set([p.x, p.y, p.s, 0], i * 4));
    this.shared.uniforms.uPrintCount = this.prints.length;
  }
  /** Lo que se hunde la arena en x por las huellas (píxeles) */
  printDentAt(x: number, y: number): number {
    let d = 0;
    for (const p of this.prints) {
      const u = Math.abs(x - p.x) / PRINT_WIDTH;
      const ay = Math.abs(y - p.y); if (u < 1 && ay < 10) { const k = Math.min(1, Math.max(0, (ay - 4) / 6)); d = Math.max(d, PRINT_DEPTH * (0.5 + 0.5 * Math.cos(Math.PI * u)) * p.s * (1 - k * k * (3 - 2 * k))); }
    }
    return d;
  }

  /** Hierba en la columna x (0..1): cerca del agua */
  grassAt(x: number) { return this.generator.grassAt(x); }
  /** De qué color es la hierba en la columna x: 0 = verde (junto al agua), 1 = seca, 2 = la de las montañas (no entre las formaciones de los badlands) */
  grassTone(x: number) {
    const s = (v: number) => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
    const dry = s((0.85 - this.generator.grassAt(x)) / 0.4);
    return dry + (2 - dry) * s((this.generator.mountainAt(x) * (1 - Math.min(1, this.generator.badlandsAt(x) * 2)) - 0.2) / 0.6);
  }
  /** Casas que tocan las columnas x0..x1, la del tramo c y la de la columna x (con margen) */
  /** (Solo las que ya se sabe dónde van: de los tramos lejanos se encargan otros hilos y no se espera a que lo digan) */
  housesNear(x0: number, x1: number): HouseSite[] { return this.generator.houses.near(x0, x1, true); }
  houseSite(c: number) { return this.generator.houses.site(c); }
  houseAt(x: number, margin = 0): HouseSite | null { return this.housesNear(x - margin, x + margin)[0] ?? null; }
  /** Edificios que tocan las columnas x0..x1, y el de la columna x (con margen) */
  buildingsNear(x0: number, x1: number): Building[] { return this.generator.buildingsNear(x0, x1); }
  buildingAt(x: number, margin = 0): Building | null { return this.generator.buildingAt(x, margin); }
  /** Sitios llanos de las montañas (repisas, bocas, salas, cimas), para colocar cosas */
  poisNear(x0: number, x1: number) { return this.generator.poisNear(x0, x1); }
  /** Arena en (x, y) (0..1; más de 0.5 = arena) */
  sandAt(x: number, y: number) { return this.generator.sandAt(x, y); }

  /** Pantano en la columna x (0..1) */
  swampAt(x: number) { return this.generator.swampAt(x); }

  /** Pasa al shader el pantano de la zona visible. Llamar cada frame */
  updateSwamp(viewX: number, viewW: number) {
    // Muestras ancladas al mundo (cada 40 px, o múltiplos si la vista es muy ancha): si se movieran con la vista, el borde
    // de la hierba se desplazaría al mover la cámara
    const step = 40 * Math.max(1, Math.ceil((viewW + 200) / 19 / 40)), x0 = Math.floor((viewX - 100) / step) * step;
    const s = this.shared.uniforms.uSwamp as Float32Array;
    // (lo que se manda es la hierba: cerca del agua)
    const c = this.shared.uniforms.uGrassTone as Float32Array;
    for (let i = 0; i < 20; i++) { const x = x0 + i * step, ok = this.knows(x); s[i] = ok ? this.generator.grassAt(x) : 0; c[i] = ok ? this.grassTone(x) : 0; }
    (this.shared.uniforms.uSwampRect as Float32Array).set([x0, step]);
  }

  /** Bioma de musgo en un punto (0..1; más de 0.5 = bioma). 0 si no está generado. */
  mossAt(x: number, y: number): number {
    const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
    const chunk = this.chunks.get(key(cx, cy));
    return chunk ? chunk.mossAt(x - cx * CHUNK_SIZE, y - cy * CHUNK_SIZE) : 0;
  }

  /** Lo construido encima del terreno (las casas, ver entities/houses.ts): donde diga algo, manda */
  readonly patches: TilePatch[] = [];
  /** De dónde a dónde hay algo construido: fuera de ahí no hay que mirar (se pregunta miles de veces por fotograma) */
  private built0 = Infinity;
  private built1 = -Infinity;
  addPatch(p: TilePatch) { this.patches.push(p); this.boundPatches(); }
  removePatch(p: TilePatch) { const i = this.patches.indexOf(p); if (i >= 0) this.patches.splice(i, 1); this.boundPatches(); }
  private boundPatches() { this.built0 = Math.min(...this.patches.map((p) => p.x)); this.built1 = Math.max(...this.patches.map((p) => p.x + p.w)); }

  getTile(x: number, y: number): number {
    const t = this.patchAt(x, y);
    return t ? (t === 1 ? Tile.Air : t === 3 ? Tile.Plank : Tile.Rock) : this.terrainTile(x, y);
  }

  /** Lo que dicen las casas en este punto: 0 nada, 1 hueco, 2 pared, 3 suelo fino */
  private patchAt(x: number, y: number): number {
    if (x < this.built0 || x >= this.built1) return 0;
    for (const p of this.patches) {
      const c = Math.floor(x) - p.x, r = Math.floor(y) - p.y;
      if (c < 0 || r < 0 || c >= p.w || r >= p.h) continue;
      const t = p.tiles[r * p.w + c];
      if (t) return t;
    }
    return 0;
  }

  /** ¿Está ya puesto lo que se construye en la columna x? */
  builtAt(x: number): boolean { return this.patches.some((p) => x >= p.x && x < p.x + p.w); }

  /** ¿Está este punto en una casa (en sus paredes o dentro)? */
  inHouse(x: number, y: number): boolean { return this.patchAt(x, y) > 0; }

  /** Como getTile, pero solo el terreno: sin lo construido encima */
  terrainTile(x: number, y: number): number {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cy = Math.floor(y / CHUNK_SIZE);
    const k = key(cx, cy);
    if (k !== this.lastKey) { this.lastChunk = this.chunks.get(k); this.lastKey = k; }
    const chunk = this.lastChunk;
    if (!chunk) return Tile.Rock;
    return chunk.getTile(x - cx * CHUNK_SIZE, y - cy * CHUNK_SIZE);
  }

  /**
   * Cuántos píxeles de pantalla mide un píxel de juego ahora mismo (cambia con el zoom del mapa).
   * zoom = cuántas veces más lejos está la cámara. El píxel de terreno tiene un tamaño fijo en el mundo
   * (el que tiene sin zoom), así que en el mapa alejado se ve más pequeño, igual que todo lo demás.
   */
  setPixelsPerUnit(ppu: number, zoom = 1) {
    const u = this.shared.uniforms;
    u.uPPU = ppu;
    u.uZoom = zoom;
    u.uPixel = TERRAIN_PIXEL_SIZE > 0 ? TERRAIN_PIXEL_SIZE / zoom : ppu;
  }

  /** Pide a tiempo lo que tarda en saberse de los tramos que vienen, primero lo más cercano y más allá por donde se va. ¿Está ya todo? */
  private lookAhead(x0: number, x1: number, y0: number, y1: number, vx: number): boolean {
    const far = WORLD_AHEAD + (x1 - x0), a = x0 - far - Math.max(0, -vx) * AHEAD_TIME, b = x1 + far + Math.max(0, vx) * AHEAD_TIME, mid = (x0 + x1) / 2;
    const jobs: Job[] = this.generator.ground(a, b);
    jobs.push(...this.generator.features(a, b));
    jobs.push(...this.generator.cavesNear(a, b, y0 - 600, y1 + 600));
    const off = (j: Job) => Math.abs(this.generator.middle(j) - mid);
    let all = true;
    for (const j of jobs.sort((p, q) => off(p) - off(q))) if (!this.crew.want(j, true)) all = false;
    return all;
  }

  private sure = new Set<number>();
  /** ¿Se sabe ya cómo es el suelo alrededor de x? Si no, se encarga y hay que esperar: preguntar su altura lo calcularía aquí mismo, y es medio segundo */
  knows(x: number): boolean {
    const c = Math.floor(x / 512);
    if (this.sure.has(c)) return true;
    const jobs = this.generator.ground(c * 512 - 1000, c * 512 + 1512);
    jobs.push(...this.generator.features(c * 512, c * 512 + 511));
    const ok = jobs.map((j) => this.crew.want(j)).every(Boolean);
    if (ok) this.sure.add(c);
    return ok;
  }

  private last = { x: 0, y: 0, t: 0, vx: 0, vy: 0, ahead: 0, all: false };
  /** Llamar cada frame con la zona visible (en píxeles de juego del mundo). maxNew = cuántos se montan como mucho */
  update(viewX: number, viewY: number, viewW: number, viewH: number, maxNew = CHUNKS_PER_FRAME) {
    const now = performance.now(), L = this.last, dt = Math.max(1e-3, (now - L.t) / 1000), x = viewX + viewW / 2, y = viewY + viewH / 2;
    // A qué velocidad va la vista (px/s): se carga antes lo de por donde se va. (Un salto a otro sitio no cuenta)
    const jump = dt > 0.5 || Math.abs(x - L.x) > viewW * 0.5 || Math.abs(y - L.y) > viewH * 0.5, k = 1 - Math.exp(-dt / 0.15);
    L.vx = jump ? 0 : L.vx + ((x - L.x) / dt - L.vx) * k; L.vy = jump ? 0 : L.vy + ((y - L.y) / dt - L.vy) * k;
    L.x = x; L.y = y; L.t = now;
    const m = CHUNK_LOAD_MARGIN, lead = (v: number, size: number) => Math.max(-size / 2, Math.min(size / 2, v * CHUNK_LEAD));
    const lx = lead(L.vx, viewW), ly = lead(L.vy, viewH);
    const minCx = Math.floor((viewX + Math.min(0, lx)) / CHUNK_SIZE) - m, maxCx = Math.floor((viewX + viewW + Math.max(0, lx)) / CHUNK_SIZE) + m;
    const minCy = Math.floor((viewY + Math.min(0, ly)) / CHUNK_SIZE) - m, maxCy = Math.floor((viewY + viewH + Math.max(0, ly)) / CHUNK_SIZE) + m;

    if (maxNew === Infinity) {
      // Todo de golpe aquí mismo, para que no salga a trozos
      for (let cy = minCy; cy <= maxCy; cy++) for (let cx = minCx; cx <= maxCx; cx++) if (!this.chunks.has(key(cx, cy))) this.addChunk(cx, cy, this.generator.generateChunk(cx, cy));
    } else {
      // Lo que ya llegó de los otros hilos se monta (si aún hace falta), sin pasarse de tiempo
      for (let n = 0; n < maxNew && this.crew.arrived && performance.now() - now < CHUNK_BUDGET; ) {
        const d = this.crew.take()!;
        if (d.cx < minCx || d.cx > maxCx || d.cy < minCy || d.cy > maxCy || this.chunks.has(key(d.cx, d.cy))) continue;
        this.addChunk(d.cx, d.cy, d); n++;
      }
      // Y se piden los que faltan: primero lo que se ve, desde el centro, y luego los de alrededor
      const missing: { cx: number; cy: number; d: number }[] = [], px = x + lx / 2, py = y + ly / 2;
      for (let cy = minCy; cy <= maxCy; cy++) for (let cx = minCx; cx <= maxCx; cx++) {
        const q = key(cx, cy);
        if (this.chunks.has(q) || this.crew.isPending(q)) continue;
        const X = cx * CHUNK_SIZE, Y = cy * CHUNK_SIZE, seen = X + CHUNK_SIZE > viewX && X < viewX + viewW && Y + CHUNK_SIZE > viewY && Y < viewY + viewH;
        missing.push({ cx, cy, d: Math.hypot(X + CHUNK_SIZE / 2 - px, Y + CHUNK_SIZE / 2 - py) + (seen ? 0 : 1e5) });
      }
      missing.sort((a, b) => a.d - b.d);
      for (let i = 0; i < missing.length && i < 80; i++) if (!this.crew.chunk(missing[i].cx, missing[i].cy)) break;
    }
    // (mientras falte algo, en cada fotograma: así ningún hilo se queda esperando)
    if (now - L.ahead > 100 || jump || !L.all) { L.ahead = now; L.all = this.lookAhead(viewX, viewX + viewW, viewY, viewY + viewH, L.vx); }

    // Descargar los que quedan lejos
    for (const [k, chunk] of this.chunks) {
      if (chunk.cx < minCx - 1 || chunk.cx > maxCx + 1 || chunk.cy < minCy - 1 || chunk.cy > maxCy + 1) {
        chunk.destroy();
        this.chunks.delete(k);
        this.lastKey = NaN;
      }
    }

    // Los que quedan fuera de la vista (se cargan con margen) no se dibujan. El mapa de obstáculos llega más lejos
    const sees = (c: Chunk, m: number) => (c.cx + 1) * CHUNK_SIZE > viewX - m && c.cx * CHUNK_SIZE < viewX + viewW + m
      && (c.cy + 1) * CHUNK_SIZE > viewY - m && c.cy * CHUNK_SIZE < viewY + viewH + m;
    for (const c of this.chunks.values()) {
      c.mesh!.visible = sees(c, 4);
      c.occMesh!.visible = sees(c, OCC_MARGIN + OCC_TEXEL * 4);
    }
  }

  /** Al arrancar: lo que hace falta para saber la altura del suelo alrededor de x */
  async prepare(x: number) { for (const want = this.generator.ground(x - 1500, x + 1500);;) { if (want.map((j) => this.crew.want(j)).every(Boolean)) return; await this.crew.next(); } }

  /** Al arrancar: espera a lo que se verá primero */
  async preload(viewX: number, viewY: number, viewW: number, viewH: number) {
    const at = (v: number) => Math.floor(v / CHUNK_SIZE), m = CHUNK_LOAD_MARGIN;
    for (;;) {
      let all = true;
      for (let d; (d = this.crew.take());) if (!this.chunks.has(key(d.cx, d.cy))) this.addChunk(d.cx, d.cy, d);
      for (let cy = at(viewY) - m; cy <= at(viewY + viewH) + m; cy++) for (let cx = at(viewX) - m; cx <= at(viewX + viewW) + m; cx++) if (!this.chunks.has(key(cx, cy))) { all = false; this.crew.chunk(cx, cy); }
      if (all) return;
      await this.crew.next();
    }
  }

  /** ¿Hay algún trozo cargado con ruinas? (llevan su propio shader) */
  get ruins() { for (const c of this.chunks.values()) if (c.ruins) return true; return false; }

  private addChunk(cx: number, cy: number, d: ChunkData) {
    const chunk = new Chunk(cx, cy, d);
    this.container.addChild(chunk.buildMesh(this.shared, this.maps, { uTile: this.tile, uNormal: this.normal, uSand: this.sandTile, uSandNormal: this.sandNormal, uMatA: this.matA, uMatN: this.matN }));
    chunk.occMesh!.blendMode = 'none';   // el alfa guarda las formaciones de los badlands: se escribe tal cual
    this.maps.occContainer.addChild(chunk.occMesh!);
    this.chunks.set(key(cx, cy), chunk);
    this.lastKey = NaN;
  }
}
