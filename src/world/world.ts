import { Container, Geometry, Mesh, Renderer, RenderTexture, Shader, Texture, UniformGroup } from 'pixi.js';
import { TERRAIN_VERTEX, LIGHTMAP_FRAGMENT, LIGHTMAP2_FRAGMENT } from './terrainShader';
import { Lighting, buildNormalMap } from '../lighting';
import { Chunk } from './chunk';
import { WorldGenerator, FIELD_SIZE } from './generator';
import { Tile } from './tiles';
import {
  PRINT_MAX, PRINT_RECOVER, PRINT_WIDTH, PRINT_DEPTH, CHUNK_SIZE, GEN_STEP, CHUNK_LOAD_MARGIN, CHUNKS_PER_FRAME,
  ROCK_COLOR, CAVE_BACKGROUND_COLOR, SAND_GRIT, SAND_GRIT_CLUMP, SHADOW_SOFT, OCC_TEXEL, OCC_MARGIN, LIGHTMAP_TEXEL, LIGHT_HAZE, CAVE_WALL_TEXTURE, CAVE_WALL_BRIGHTNESS,
  FLASH_RANGE, FLASH_ANGLE, FLASH_SOFT, FLASH_FRINGE, FLASH_INTENSITY, FLASH_COLOR, FLASH_EDGE_COLOR, FLASH_RINGS, FLASH_STREAKS, FLASH_SPOT_BRIGHTNESS, FLASH_SPOT_ELONGATION, FLASH_BEAM_AIR, FLASH_SPILL, FLASH_SPILL_ANGLE, TERRAIN_PIXEL_SIZE, EDGE_ROUGHNESS, EDGE_ROUGHNESS_FREQUENCY, DIRT_ROUGHNESS, DIRT_GRAIN_CLUMP, MOSS_DEPTH, MOSS_GLOW, GRASS_DEPTH, GRASS_AMOUNT,
  SKY_LIGHT_DEPTH, ROCK_LIGHT_DEPTH, ROCK_DEEP_LIGHT, ROCK_FADE_TAIL, ROCK_FADE_DITHER, ROCK_FADE_STONES, ROCK_FADE_NOTCH, EDGE_STONE_DEPTH, EDGE_STONE_CUT, CAVE_WALL_SHADOW, CAVE_WALL_SHADOW_WIDTH, EDGE_BEVEL, EDGE_BEVEL_STRENGTH, TEXTURE_NORMAL_STRENGTH, LIGHT_STEPS } from '../config';

const key = (cx: number, cy: number) => `${cx},${cy}`;
const rgb = (hex: number) => new Float32Array([((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]);

// Carga y descarga chunks alrededor de la cámara.
const rad = (deg: number) => (deg * Math.PI) / 180;
const rgb3 = (c: number) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];

export class World {
  /** Aquí van los chunks. Se dibuja directamente en pantalla, a resolución real. */
  readonly container = new Container();
  /** Mapa de obstáculos: el campo del terreno de la zona visible (y un margen), repintado cada frame. Lo usan las sombras. */
  readonly occ = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  private occContainer = new Container();
  /** Mapa de luz: sol, cielo y linterna con sus sombras, a baja resolución (ver LIGHTMAP_FRAGMENT) */
  readonly lm = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  private lmContainer = new Container();
  /** Segundo mapa de luz: sombras de las 3 primeras luces puntuales */
  readonly lm2 = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  private lm2Container = new Container();
  private chunks = new Map<string, Chunk>();
  private generator: WorldGenerator;
  /** Valores que comparten todos los chunks en el shader */
  readonly shared = new UniformGroup({
    uRock: { value: rgb(ROCK_COLOR), type: 'vec3<f32>' },
    uCave: { value: rgb(CAVE_BACKGROUND_COLOR), type: 'vec3<f32>' },
    uCaveTex: { value: CAVE_WALL_TEXTURE, type: 'f32' },
    uCaveTexBright: { value: CAVE_WALL_BRIGHTNESS, type: 'f32' },
    uPPU: { value: 1, type: 'f32' },
    uUnlit: { value: 0, type: 'f32' },             // 1 = sin iluminación (tecla H): colores tal cual
    uPixel: { value: 1, type: 'f32' },
    uRough: { value: EDGE_ROUGHNESS, type: 'f32' },
    uRoughFreq: { value: EDGE_ROUGHNESS_FREQUENCY, type: 'f32' },
    uDirtRough: { value: DIRT_ROUGHNESS, type: 'f32' },
    uMossDepth: { value: MOSS_DEPTH, type: 'f32' },
    uMossGlow: { value: MOSS_GLOW, type: 'f32' },
    uMudPools: { value: new Float32Array(32), type: 'vec4<f32>', size: 8 },
    uMudCount: { value: 0, type: 'f32' },
    uMudWidth: { value: 14, type: 'f32' },
    uGrassDepth: { value: GRASS_DEPTH, type: 'f32' },
    uGrassAmount: { value: GRASS_AMOUNT, type: 'f32' },
    uZoom: { value: 1, type: 'f32' },             // zoom del mapa (1 = normal): píxeles de mundo por píxel de la imagen de sprites
    // Pantano a lo largo de la vista (20 muestras, cada uSwampRect.y píxeles desde uSwampRect.x): hierba por todo
    uSwamp: { value: new Float32Array(20), type: 'vec4<f32>', size: 5 },
    uPrints: { value: new Float32Array(64), type: 'vec4<f32>', size: 16 },   // huellas en la arena: x, y (suelo), fuerza (0..1), -
    uPrintCount: { value: 0, type: 'f32' },
    uSwampRect: { value: new Float32Array(2), type: 'vec2<f32>' },
    uDirtClump: { value: DIRT_GRAIN_CLUMP, type: 'f32' },
    uWorldPerUV: { value: FIELD_SIZE * GEN_STEP, type: 'f32' }, // la textura del campo cubre FIELD_SIZE muestras de GEN_STEP píxeles
    uSkyDepth: { value: Math.min(SKY_LIGHT_DEPTH, 64), type: 'f32' },
    uRockDepth: { value: ROCK_LIGHT_DEPTH, type: 'f32' },
    uRockDeep: { value: ROCK_DEEP_LIGHT, type: 'f32' },
    uRockTail: { value: ROCK_FADE_TAIL, type: 'f32' },
    uRockDither: { value: ROCK_FADE_DITHER, type: 'f32' },
    uRockStones: { value: ROCK_FADE_STONES, type: 'f32' },
    uRockNotch: { value: ROCK_FADE_NOTCH, type: 'f32' },
    uSandGrit: { value: SAND_GRIT, type: 'f32' },
    uOccRect: { value: new Float32Array([0, 0, 512, 512]), type: 'vec4<f32>' },
    uBad: { value: 0, type: 'f32' },
    uShadowSoft: { value: SHADOW_SOFT, type: 'f32' },
    uLmRect: { value: new Float32Array([0, 0, 512, 512]), type: 'vec4<f32>' },
    uFlash: { value: new Float32Array([0, 0, 0, 0]), type: 'vec4<f32>' },
    uFlashTarget: { value: new Float32Array([0, 0, 0, FLASH_SPOT_ELONGATION]), type: 'vec4<f32>' },
    uFlashSpot: { value: new Float32Array([FLASH_SPOT_BRIGHTNESS, FLASH_BEAM_AIR, FLASH_SPILL, rad(FLASH_SPILL_ANGLE)]), type: 'vec4<f32>' },
    uFlashCone: { value: new Float32Array([FLASH_RANGE, rad(FLASH_ANGLE), rad(FLASH_SOFT), rad(FLASH_FRINGE)]), type: 'vec4<f32>' },
    uFlashColor: { value: new Float32Array(rgb3(FLASH_COLOR)), type: 'vec3<f32>' },
    uFlashEdge: { value: new Float32Array(rgb3(FLASH_EDGE_COLOR)), type: 'vec3<f32>' },
    uFlashFx: { value: new Float32Array([FLASH_INTENSITY, FLASH_RINGS, FLASH_STREAKS, LIGHT_HAZE]), type: 'vec4<f32>' },
    uSandClump: { value: SAND_GRIT_CLUMP, type: 'f32' },
    uChipDepth: { value: EDGE_STONE_DEPTH, type: 'f32' },
    uChipCut: { value: EDGE_STONE_CUT, type: 'f32' },
    uCaveShadow: { value: CAVE_WALL_SHADOW, type: 'f32' },
    uCaveShadowWidth: { value: CAVE_WALL_SHADOW_WIDTH, type: 'f32' },
    uBevel: { value: EDGE_BEVEL, type: 'f32' },
    uBevelStrength: { value: EDGE_BEVEL_STRENGTH, type: 'f32' },
    uTexNormal: { value: TEXTURE_NORMAL_STRENGTH, type: 'f32' },
    uSteps: { value: LIGHT_STEPS, type: 'f32' },
    ...Lighting.uniforms(),
  });

  private tile: Texture;
  readonly normal: Texture;
  private sandTile: Texture;
  private pumiceNormal: Texture;
  readonly sandNormal: Texture;

  constructor(seed: number, rockTexture: Texture, sandTexture: Texture, private mossTexture: Texture, private mudTexture: Texture, private grassTexture: Texture, private pumiceTexture: Texture) {
    this.generator = new WorldGenerator(seed);
    // Sin suavizado y repitiéndose. Con mipmaps, para que al alejar la vista se promedie.
    for (const t of [rockTexture, sandTexture, mossTexture, mudTexture, grassTexture, pumiceTexture]) {
      const src = t.source;
      src.autoGenerateMipmaps = true;
      src.style.addressMode = 'repeat';
      src.style.magFilter = 'nearest';
      src.style.minFilter = 'nearest';
      src.style.mipmapFilter = 'linear';
    }
    this.tile = rockTexture;
    this.normal = buildNormalMap(rockTexture);
    this.sandTile = sandTexture;
    this.sandNormal = buildNormalMap(sandTexture);
    this.pumiceNormal = buildNormalMap(pumiceTexture);
  }

  /** Repinta el mapa de obstáculos para la zona visible. Llamar cada frame antes de dibujar el terreno. */
  renderOcclusion(renderer: Renderer, viewX: number, viewY: number, viewW: number, viewH: number) {
    const x0 = Math.floor((viewX - OCC_MARGIN) / OCC_TEXEL) * OCC_TEXEL;
    const y0 = Math.floor((viewY - OCC_MARGIN) / OCC_TEXEL) * OCC_TEXEL;
    const w = Math.ceil((viewW + OCC_MARGIN * 2) / OCC_TEXEL) + 1;
    const h = Math.ceil((viewH + OCC_MARGIN * 2) / OCC_TEXEL) + 1;
    if (this.occ.width !== w || this.occ.height !== h) this.occ.resize(w, h);
    this.occContainer.scale.set(1 / OCC_TEXEL);
    this.occContainer.position.set(-x0 / OCC_TEXEL, -y0 / OCC_TEXEL);
    // Lo que no está generado cuenta como aire (rojo = 1 → muy lejos del borde)
    renderer.render({ container: this.occContainer, target: this.occ, clear: true, clearColor: [1, 0, 0, 1] });
    (this.shared.uniforms.uOccRect as Float32Array).set([x0, y0, w * OCC_TEXEL, h * OCC_TEXEL]);
    // ¿Hay badlands en la zona? (sus formaciones tapan el sol: los rayos tienen que mirar también sobre la superficie)
    let bad = 0;
    for (let k = 0; k <= 8 && !bad; k++) if (this.generator.badlandsAt(x0 + (w * OCC_TEXEL) * k / 8) > 0.3) bad = 1;
    this.shared.uniforms.uBad = bad;
  }

  /** Calcula el mapa de luz de la zona visible. Llamar cada frame, después de renderOcclusion y applyLighting. */
  renderLightmap(renderer: Renderer, viewX: number, viewY: number, viewW: number, viewH: number) {
    if (!this.lmMesh) {
      const quad = new Geometry({
        attributes: { aPosition: [0, 0, 1, 0, 1, 1, 0, 1], aUV: [0, 0, 1, 0, 1, 1, 0, 1] },
        indexBuffer: [0, 1, 2, 0, 2, 3],
      });
      const mk = (fragment: string) => new Mesh<Geometry, Shader>({
        geometry: quad,
        shader: Shader.from({
          gl: { vertex: TERRAIN_VERTEX, fragment },
          resources: { uOcc: this.occ.source, uOccSampler: this.occ.source.style, terrainUniforms: this.shared },
        }),
      });
      this.lmMesh = mk(LIGHTMAP_FRAGMENT);
      this.lm2Mesh = mk(LIGHTMAP2_FRAGMENT);
      this.lmContainer.addChild(this.lmMesh);
      this.lm2Container.addChild(this.lm2Mesh);
    }
    const T = LIGHTMAP_TEXEL, M = 8;
    const x0 = Math.floor((viewX - M) / T) * T, y0 = Math.floor((viewY - M) / T) * T;
    const w = Math.ceil((viewW + M * 2) / T) + 1, h = Math.ceil((viewH + M * 2) / T) + 1;
    if (this.lm.width !== w || this.lm.height !== h) { this.lm.resize(w, h); this.lm2.resize(w, h); }
    this.lmMesh.scale.set(w, h);
    this.lm2Mesh!.scale.set(w, h);
    (this.shared.uniforms.uLmRect as Float32Array).set([x0, y0, w * T, h * T]);
    renderer.render({ container: this.lmContainer, target: this.lm, clear: true, clearColor: [0, 0, 0, 1] });
    renderer.render({ container: this.lm2Container, target: this.lm2, clear: true, clearColor: [0, 0, 0, 1] });
  }
  private lmMesh: Mesh<Geometry, Shader> | null = null;
  private lm2Mesh: Mesh<Geometry, Shader> | null = null;

  /** Primer punto de roca en línea recta desde (x, y) con este ángulo, hasta maxDist (o null). Para la luz de rebote. */
  raycast(x: number, y: number, angle: number, maxDist: number): { x: number; y: number; dist: number } | null {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    for (let t = 2; t < maxDist; t += 2) {
      const px = x + dx * t, py = y + dy * t;
      if (this.getTile(px, py) !== Tile.Air) return { x: px, y: py, dist: t };
    }
    return null;
  }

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

  /** Punto del terreno en coordenadas del mundo (píxeles). Si el chunk no está cargado, devuelve roca. */
  /** ¿El terreno en este punto ya está generado? (lo que no lo está cuenta como roca) */
  isLoaded(x: number, y: number): boolean {
    return this.chunks.has(key(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE)));
  }

  /** Cubeta de agua del tramo c de la superficie (o null) */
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
    for (let i = 0; i < 20; i++) s[i] = this.generator.grassAt(x0 + i * step);
    (this.shared.uniforms.uSwampRect as Float32Array).set([x0, step]);
  }

  /** Bioma de musgo en un punto (0..1; más de 0.5 = bioma). 0 si no está generado. */
  mossAt(x: number, y: number): number {
    const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
    const chunk = this.chunks.get(key(cx, cy));
    return chunk ? chunk.mossAt(x - cx * CHUNK_SIZE, y - cy * CHUNK_SIZE) : 0;
  }

  getTile(x: number, y: number): number {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cy = Math.floor(y / CHUNK_SIZE);
    const chunk = this.chunks.get(key(cx, cy));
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

  /** Llamar cada frame con la zona visible (en píxeles de juego del mundo) */
  update(viewX: number, viewY: number, viewW: number, viewH: number, maxNew = CHUNKS_PER_FRAME) {
    const minCx = Math.floor(viewX / CHUNK_SIZE) - CHUNK_LOAD_MARGIN;
    const maxCx = Math.floor((viewX + viewW) / CHUNK_SIZE) + CHUNK_LOAD_MARGIN;
    const minCy = Math.floor(viewY / CHUNK_SIZE) - CHUNK_LOAD_MARGIN;
    const maxCy = Math.floor((viewY + viewH) / CHUNK_SIZE) + CHUNK_LOAD_MARGIN;

    // Cargar los que faltan, empezando por el centro, con límite por frame
    const centerX = (minCx + maxCx) / 2;
    const centerY = (minCy + maxCy) / 2;
    const missing: [number, number][] = [];
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        if (!this.chunks.has(key(cx, cy))) missing.push([cx, cy]);
      }
    }
    missing.sort((a, b) =>
      Math.hypot(a[0] - centerX, a[1] - centerY) - Math.hypot(b[0] - centerX, b[1] - centerY));

    for (let i = 0; i < Math.min(maxNew, missing.length); i++) {
      const [cx, cy] = missing[i];
      const { field, under, sand, moss } = this.generator.generateChunk(cx, cy);
      const chunk = new Chunk(cx, cy, field, under, sand, moss);
      this.container.addChild(chunk.buildMesh(this.shared, this.tile, this.normal, this.sandTile, this.sandNormal, this.mossTexture, this.mudTexture, this.grassTexture, this.pumiceTexture, this.pumiceNormal, this.occ, this.lm, this.lm2));
      chunk.occMesh!.blendMode = 'none';   // el alfa guarda las formaciones de los badlands: se escribe tal cual
      this.occContainer.addChild(chunk.occMesh!);
      this.chunks.set(key(cx, cy), chunk);
    }

    // Descargar los que quedan lejos
    for (const [k, chunk] of this.chunks) {
      if (chunk.cx < minCx - 1 || chunk.cx > maxCx + 1 || chunk.cy < minCy - 1 || chunk.cy > maxCy + 1) {
        chunk.destroy();
        this.chunks.delete(k);
      }
    }
  }
}
