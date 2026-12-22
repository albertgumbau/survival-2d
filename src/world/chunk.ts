import { BufferImageSource, Geometry, Mesh, Shader, Texture, UniformGroup } from 'pixi.js';
import type { ChunkData } from './gen/generator';
import { Tile } from './tiles';
import { CHUNK_SIZE, GEN_STEP, SURFACE_BG_MARGIN, SLAB_ABOVE, BUILDING_STEP } from '../config';
import { FIELD_SIZE, FIELD_RANGE } from './gen/generator';
import { TERRAIN_VERTEX, TERRAIN_FRAGMENT, OCC_FRAGMENT } from '../render/shaders/terrain';
import type { LightMaps } from '../render/lightMaps';

const K = FIELD_SIZE;
// Material de los edificios para los chunks que no tocan ninguno: nada
let noBuild: BufferImageSource | null = null;
const emptyBuild = () => noBuild ??= new BufferImageSource({ resource: new Uint8Array(4), width: 1, height: 1, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'nearest' });

const enc = (v: number) => Math.max(0, Math.min(255, Math.round(128 + (v / FIELD_RANGE) * 127)));

export class Chunk {
  readonly cx: number;
  readonly cy: number;
  /** Píxeles hasta el borde del terreno en cada muestra (negativo = roca). K x K muestras, una cada GEN_STEP píxeles */
  readonly field: Float32Array;
  /** true si el jugador lo ha cambiado: solo estos se guardarán */
  modified = false;
  mesh: Mesh<Geometry, Shader> | null = null;
  /** Copia que pinta solo el campo en el mapa de obstáculos (para las sombras) */
  occMesh: Mesh<Geometry, Shader> | null = null;
  private source: BufferImageSource | null = null;
  private shader: Shader | null = null;
  private geometry: Geometry | null = null;
  /** Píxeles por debajo de la superficie en cada muestra (para el fondo de cueva) */
  private readonly under: Float32Array;
  /** Cantidad de arena en cada muestra (0..1; más de 0.5 = arena) */
  private readonly sand: Float32Array;
  /** Bioma de musgo en cada muestra (0..1; más de 0.5 = bioma) */
  private readonly moss: Float32Array;
  /** Material de los edificios (r = metal, g = concreto, b = distancia sin el metal, a = rejilla; 0..255), o null si no hay */
  private readonly build: Uint8Array | null;
  private buildSource: BufferImageSource | null = null;

  constructor(cx: number, cy: number, d: ChunkData) {
    const { field, under, sand, moss } = d;
    this.build = d.build;
    this.cx = cx;
    this.cy = cy;
    this.field = field;
    this.under = under;
    this.sand = sand;
    this.moss = moss;
  }

  /** Bioma de musgo en un punto del chunk (0..1) */
  mossAt(lx: number, ly: number): number { return this.lerp(this.moss, lx, ly); }

  /** Interpolación bilineal de un campo de muestras, igual que la GPU */
  private lerp(f: Float32Array, lx: number, ly: number): number {
    const fx = Math.min(Math.max(lx / GEN_STEP, 0), K - 1.0001);
    const fy = Math.min(Math.max(ly / GEN_STEP, 0), K - 1.0001);
    const i = fx | 0, j = fy | 0;
    const tx = fx - i, ty = fy - j;
    const a = f[j * K + i], b = f[j * K + i + 1];
    const c = f[(j + 1) * K + i], d = f[(j + 1) * K + i + 1];
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
  }

  /** Valor del campo en un punto del chunk (x, y en píxeles, de 0 a CHUNK_SIZE). Interpolado igual que lo dibuja la GPU. */
  sample(lx: number, ly: number): number {
    const fx = Math.min(Math.max(lx / GEN_STEP, 0), K - 1.0001);
    const fy = Math.min(Math.max(ly / GEN_STEP, 0), K - 1.0001);
    const i = fx | 0, j = fy | 0;
    const tx = fx - i, ty = fy - j;
    const f = this.field;
    const a = f[j * K + i], b = f[j * K + i + 1];
    const c = f[(j + 1) * K + i], d = f[(j + 1) * K + i + 1];
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
  }

  /** Canal c del material de los edificios (0..1), interpolado como en la GPU */
  private buildAt(c: number, lx: number, ly: number): number {
    const b = this.build!;
    const fx = Math.min(Math.max(lx / GEN_STEP, 0), K - 1.0001);
    const fy = Math.min(Math.max(ly / GEN_STEP, 0), K - 1.0001);
    const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j;
    const at = (ii: number, jj: number) => b[(jj * K + ii) * 4 + c];
    return (at(i, j) * (1 - tx) * (1 - ty) + at(i + 1, j) * tx * (1 - ty) + at(i, j + 1) * (1 - tx) * ty + at(i + 1, j + 1) * tx * ty) / 255;
  }

  getTile(lx: number, ly: number): number {
    if (this.build) {
      // Escaleras: cada celda de BUILDING_STEP px es entera metal o aire (se mira su centro), igual que en el shader
      const mx = (Math.floor(lx / BUILDING_STEP) + 0.5) * BUILDING_STEP, my = (Math.floor(ly / BUILDING_STEP) + 0.5) * BUILDING_STEP;
      if (this.buildAt(0, mx, my) > 0.5) return this.sample(mx, my) >= 0 ? Tile.Air : this.buildAt(3, mx, my) > 0.5 ? Tile.Grate : Tile.Metal;
    }
    if (this.sample(lx, ly) > 0) return Tile.Air;
    if (this.build && this.buildAt(1, lx, ly) > 0.5) return Tile.Concrete;
    if (this.lerp(this.under, lx, ly) < -(SURFACE_BG_MARGIN + SLAB_ABOVE)) return Tile.Slab;   // losa de los badlands
    return this.lerp(this.sand, lx, ly) > 0.5 ? Tile.Sand : Tile.Rock;
  }

  /** Crea el cuadrado que dibuja este chunk. El shader lee el campo y pinta el borde a resolución de pantalla. */
  buildMesh(shared: UniformGroup, maps: LightMaps, textures: Record<string, Texture>): Mesh<Geometry, Shader> {
    // El campo viaja a la GPU como una textura pequeña: rojo = borde, verde = bajo tierra, azul = arena
    const data = new Uint8Array(K * K * 4);
    for (let k = 0; k < K * K; k++) {
      data[k * 4] = enc(this.field[k]);
      data[k * 4 + 1] = enc(this.under[k]);
      data[k * 4 + 2] = Math.round(this.sand[k] * 255);
      data[k * 4 + 3] = Math.round(this.moss[k] * 255);    // alfa = bioma de musgo
    }
    this.source = new BufferImageSource({
      resource: data,
      width: K,
      height: K,
      format: 'rgba8unorm',
      alphaMode: 'no-premultiply-alpha',
      scaleMode: 'linear', // la GPU interpola entre muestras
    });

    // El material de los edificios, en otra textura igual (r = metal, g = concreto, b = distancia sin el metal, a = rejilla)
    if (this.build) this.buildSource = new BufferImageSource({ resource: this.build, width: K, height: K, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'linear' });
    const build = this.buildSource ?? emptyBuild();

    const ox = this.cx * CHUNK_SIZE;
    const oy = this.cy * CHUNK_SIZE;
    const u0 = 0.5 / K;
    const u1 = (CHUNK_SIZE / GEN_STEP + 0.5) / K;
    this.geometry = new Geometry({
      attributes: {
        aPosition: [ox, oy, ox + CHUNK_SIZE, oy, ox + CHUNK_SIZE, oy + CHUNK_SIZE, ox, oy + CHUNK_SIZE],
        aUV: [u0, u0, u1, u0, u1, u1, u0, u1],
      },
      indexBuffer: [0, 1, 2, 0, 2, 3],
    });
    this.shader = Shader.from({
      gl: { vertex: TERRAIN_VERTEX, fragment: TERRAIN_FRAGMENT },
      resources: {
        uField: this.source,
        uFieldSampler: this.source.style,
        uBuild: build,
        uBuildSampler: build.style,
        ...Object.fromEntries(Object.entries(textures).flatMap(([k, t]) => [[k, t.source], [k + 'Sampler', t.source.style]])),
        ...maps.resources(),
        terrainUniforms: shared,
      },
    });
    const mesh = new Mesh<Geometry, Shader>({ geometry: this.geometry, shader: this.shader });
    this.mesh = mesh;
    this.occMesh = new Mesh<Geometry, Shader>({
      geometry: this.geometry,
      shader: Shader.from({
        gl: { vertex: TERRAIN_VERTEX, fragment: OCC_FRAGMENT },
        resources: { uField: this.source, uFieldSampler: this.source.style, uBuild: build, uBuildSampler: build.style },
      }),
    });
    return mesh;
  }

  destroy() {
    this.mesh?.destroy();
    this.occMesh?.destroy();
    this.geometry?.destroy();
    this.source?.destroy();
    this.buildSource?.destroy();
    this.buildSource = null;
    // el shader comparte el grupo de uniformes con todos los chunks: no se destruye con él
    this.mesh = null;
    this.geometry = null;
    this.source = null;
    this.shader = null;
  }
}
