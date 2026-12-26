import { Container, Geometry, Mesh, Renderer, RenderTexture, Shader, UniformGroup } from 'pixi.js';
import { TERRAIN_VERTEX } from './shaders/terrain';
import { DIRECT_FRAGMENT, GATHER_FRAGMENT, COPY_FRAGMENT, LIGHTMAP_FRAGMENT, POINT_SHADOW_FRAGMENT, FORMATION_FRAGMENT, SHAFT_MAP_FRAGMENT } from './shaders/lightmaps';
import { SHAFT_SAMPLES, SHAFT_STEP } from '../config';
import { OCC_TEXEL, OCC_MARGIN, LIGHTMAP_TEXEL, GI_TEXEL, GI_MARGIN } from '../config';

// Los mapas que describen la luz de la zona visible. Se pintan una vez por fotograma, en este orden:
//   occ  mapa de obstáculos: el campo de todos los chunks (lo pinta cada chunk con su occMesh)
//   ld   luz directa en una rejilla gruesa, y gi, la indirecta (rebotes y dispersión; giPrev = la del fotograma anterior)
//   lm   luz principal, cielo y linterna con sus sombras, y la indirecta
//   lm2, lm3  sombras de las luces puntuales 0-3 y 4-7
//   fm   pared de fondo de los badlands (huecos, luz de la roca de fondo y su sombra) — solo si hay badlands
//   sh   haces de luz: arcos de los badlands (lee fm) y bocas de cueva
// Todos los shaders los leen con las mismas funciones (shaders/common.ts, MAPS) y los reciben con resources().

const FM_TEXEL = 2;
// El mapa de luz cubre también esto fuera de la vista: los haces de las bocas de cueva lo miran de lado (36 px de
// difuminado). Sin margen leerían el borde de la textura repetido (rayas). No más: el coste crece con el área
const LM_MARGIN = 40;
const FM_MARGIN = SHAFT_SAMPLES * SHAFT_STEP + 16;   // los haces miran hasta tan lejos hacia la luz

interface View { x: number; y: number; w: number; h: number }

export class LightMaps {
  readonly occ = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  /** El mismo, con las casas cerradas también: para la linterna */
  readonly occFlash = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  // La luz, con decimales (16 bits): con 8 bits los tonos y el relieve de lo oscuro saltaban con cambios mínimos
  readonly lm = RenderTexture.create({ format: 'rgba16float', width: 256, height: 256, scaleMode: 'linear' });
  readonly lm2 = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  readonly lm3 = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  readonly fm = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  readonly sh = RenderTexture.create({ width: 256, height: 256, scaleMode: 'linear' });
  private frame = 0;
  private ld = RenderTexture.create({ format: 'rgba16float', width: 64, height: 64, scaleMode: 'linear' });
  private gi = RenderTexture.create({ format: 'rgba16float', width: 64, height: 64, scaleMode: 'nearest' });
  private giPrev = RenderTexture.create({ format: 'rgba16float', width: 64, height: 64, scaleMode: 'nearest' });
  /** Aquí cada chunk añade su occMesh */
  readonly occContainer = new Container();
  private passes: { mesh: Mesh<Geometry, Shader>; holder: Container; target: RenderTexture }[] = [];

  constructor(private shared: UniformGroup) {}

  /** Texturas para los shaders: todas, con los nombres que usa MAPS */
  resources() {
    const r: Record<string, unknown> = {};
    for (const [name, t] of [['uOcc', this.occ], ['uLm', this.lm], ['uLm2', this.lm2], ['uLm3', this.lm3], ['uFm', this.fm], ['uSh', this.sh]] as const) {
      r[name] = t.source; r[name + 'Sampler'] = t.source.style;
    }
    return r;
  }

  private rect(v: View, texel: number, margin: number) {
    const x0 = Math.floor((v.x - margin) / texel) * texel, y0 = Math.floor((v.y - margin) / texel) * texel;
    const w = Math.ceil((v.w + margin * 2) / texel) + 1, h = Math.ceil((v.h + margin * 2) / texel) + 1;
    return { x0, y0, w, h, rect: [x0, y0, w * texel, h * texel] };
  }

  /** El mapa de obstáculos: llamar cada fotograma antes de dibujar el terreno */
  renderOcclusion(renderer: Renderer, v: View) {
    const r = this.rect(v, OCC_TEXEL, OCC_MARGIN);
    if (this.occ.width !== r.w || this.occ.height !== r.h) this.occ.resize(r.w, r.h);
    this.occContainer.scale.set(1 / OCC_TEXEL);
    this.occContainer.position.set(-r.x0 / OCC_TEXEL, -r.y0 / OCC_TEXEL);
    // Lo que no está generado cuenta como aire (rojo = 1 → muy lejos del borde) y sin formación (alfa = 1)
    renderer.render({ container: this.occContainer, target: this.occ, clear: true, clearColor: [1, 0, 0, 1] });
    (this.shared.uniforms.uOccRect as Float32Array).set(r.rect);
  }

  /** El de la linterna, si hace falta (shut): después de renderOcclusion y con las paredes de las casas ya puestas */
  renderFlashOcclusion(renderer: Renderer, shut: boolean) {
    this.shared.uniforms.uShut = shut ? 1 : 0;
    if (!shut) return;
    if (this.occFlash.width !== this.occ.width || this.occFlash.height !== this.occ.height) this.occFlash.resize(this.occ.width, this.occ.height);
    renderer.render({ container: this.occContainer, target: this.occFlash, clear: true, clearColor: [1, 0, 0, 1] });
  }

  /** Los mapas de luz: llamar cada fotograma, después de renderOcclusion y con la luz ya puesta en los uniforms */
  renderLight(renderer: Renderer, v: View, badlands: boolean) {
    if (!this.passes.length) {
      const quad = new Geometry({
        attributes: { aPosition: [0, 0, 1, 0, 1, 1, 0, 1], aUV: [0, 0, 1, 0, 1, 1, 0, 1] },
        indexBuffer: [0, 1, 2, 0, 2, 3],
      });
      const add = (fragment: string, target: RenderTexture, extra: Record<string, unknown> = {}) => {
        const mesh = new Mesh<Geometry, Shader>({
          geometry: quad,
          shader: Shader.from({ gl: { vertex: TERRAIN_VERTEX, fragment }, resources: { uOcc: this.occ.source, uOccSampler: this.occ.source.style, uOccFlash: this.occFlash.source, uOccFlashSampler: this.occFlash.source.style, terrainUniforms: this.shared, ...extra } }),
        });
        mesh.blendMode = 'none';   // se escribe tal cual (el alfa también es un dato)
        const holder = new Container();
        holder.addChild(mesh);
        this.passes.push({ mesh, holder, target });
      };
      const giRes = (t: RenderTexture) => ({ uGi: t.source, uGiSampler: t.source.style });
      add(DIRECT_FRAGMENT, this.ld);
      add(GATHER_FRAGMENT, this.gi, { ...giRes(this.giPrev), uLd: this.ld.source, uLdSampler: this.ld.source.style });
      add(LIGHTMAP_FRAGMENT, this.lm, giRes(this.gi));
      add(COPY_FRAGMENT, this.giPrev, giRes(this.gi));
      add(POINT_SHADOW_FRAGMENT, this.lm2, { pointU: new UniformGroup({ uLightOffset: { value: 0, type: 'f32' } }) });
      add(POINT_SHADOW_FRAGMENT, this.lm3, { pointU: new UniformGroup({ uLightOffset: { value: 4, type: 'f32' } }) });
      add(FORMATION_FRAGMENT, this.fm);
      add(SHAFT_MAP_FRAGMENT, this.sh, { uFm: this.fm.source, uFmSampler: this.fm.source.style, uLm: this.lm.source, uLmSampler: this.lm.source.style });
      // Todas se dibujan una vez ya: así se compilan al empezar y no la primera vez que hacen falta (al entrar en una
      // cueva con luces el juego se congelaba casi medio segundo)
      for (const p of this.passes) renderer.render({ container: p.holder, target: p.target, clear: true, clearColor: [0, 0, 0, 0] });
    }
    const lr = this.rect(v, LIGHTMAP_TEXEL, LM_MARGIN);
    (this.shared.uniforms.uLmRect as Float32Array).set(lr.rect);
    const sr = this.rect(v, LIGHTMAP_TEXEL, 8);
    (this.shared.uniforms.uShRect as Float32Array).set(sr.rect);
    const fr = this.rect(v, FM_TEXEL, FM_MARGIN);
    (this.shared.uniforms.uFmRect as Float32Array).set(fr.rect);
    // La luz indirecta, un fotograma sí y otro no (cambia despacio y su rejilla está anclada al mundo). Si la vista cambia
    // de tamaño o salta, se calcula ya
    const gr = this.rect(v, GI_TEXEL, GI_MARGIN), last = this.shared.uniforms.uGiRect as Float32Array;
    const jump = this.gi.width !== gr.w || this.gi.height !== gr.h || Math.abs(last[0] - gr.x0) > 64 || Math.abs(last[1] - gr.y0) > 64;
    const giNow = jump || ++this.frame % 2 === 0;
    if (giNow) last.set(gr.rect);
    const count = this.shared.uniforms.uLightCount as number;
    for (const p of this.passes) {
      const fm = p.target === this.fm;
      if (fm && !badlands) continue;                          // sin badlands no hace falta (los haces no lo leen)
      if ((p.target === this.lm2 && count === 0) || (p.target === this.lm3 && count <= 4)) continue;   // sin luces que sombrear
      const grid = p.target === this.ld || p.target === this.gi || p.target === this.giPrev;
      if (grid && !giNow) continue;
      const r = grid ? gr : fm ? fr : p.target === this.sh ? sr : lr;
      if (p.target.width !== r.w || p.target.height !== r.h) p.target.resize(r.w, r.h);
      p.mesh.scale.set(r.w, r.h);
      renderer.render({ container: p.holder, target: p.target, clear: true, clearColor: [0, 0, 0, 0] });
    }
    if (giNow) (this.shared.uniforms.uGiPrevRect as Float32Array).set(gr.rect);
  }
}
