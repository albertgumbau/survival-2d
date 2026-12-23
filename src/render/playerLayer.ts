import { Container, RenderTexture, Renderer, Sprite, UniformGroup } from 'pixi.js';
import { MATERIALS, SpriteLayers } from './spriteLayers';

const BOX = 176;                            // lado del trozo de mundo que se pinta (píxeles de juego): cabe tumbado y estirado

/**
 * El personaje, en su propia imagen a la finura de la pantalla: cada píxel suyo sigue siendo un cuadrado de un píxel de juego,
 * pero las piezas se colocan en píxeles de pantalla. En la imagen baja de los demás sprites solo podía estar en píxeles de juego
 * enteros, y con la cámara moviéndose más fino que eso temblaba un píxel en cada fotograma. Se ilumina con el mismo filtro que el resto.
 */
export class PlayerLayer {
  /** Lo que se muestra, ya iluminado: va en la pantalla, encima de los demás sprites */
  readonly view: Sprite;
  /** La silueta (sin luz) y el trozo de mundo que ocupa: x, y, ancho, alto */
  readonly raw = RenderTexture.create({ width: BOX, height: BOX, scaleMode: 'nearest', dynamic: true });
  readonly rect = new Float32Array([0, 0, 1, 1]);
  private lit = RenderTexture.create({ width: BOX, height: BOX, scaleMode: 'nearest', dynamic: true });
  private holder = new Container();
  private src = new Sprite(this.raw);
  private uniforms: UniformGroup;

  constructor(layers: SpriteLayers, private content: Container) {
    this.holder.addChild(content);
    this.uniforms = layers.makeUniforms(MATERIALS.player);
    this.src.filters = [layers.makeFilter(this.uniforms)];
    this.view = new Sprite(this.lit);
  }

  /** camX, camY = el mundo en el píxel (0, 0) de la pantalla; anchor = de dónde parte su cuadrícula de píxeles (la pelvis) */
  draw(renderer: Renderer, camX: number, camY: number, ppu: number, anchor: { x: number; y: number }, visible: boolean) {
    this.view.visible = visible;
    if (!visible) return;
    const n = BOX * ppu;
    if (this.raw.width !== n) { this.raw.resize(n, n); this.lit.resize(n, n); }
    // La esquina, en un píxel de pantalla entero
    const sx = Math.round((anchor.x - camX) * ppu) - n / 2, sy = Math.round((anchor.y - camY) * ppu) - n / 2;
    const x = camX + sx / ppu, y = camY + sy / ppu;
    this.content.scale.set(ppu);
    this.content.position.set(-x * ppu, -y * ppu);
    renderer.render({ container: this.holder, target: this.raw, clear: true, clearColor: [0, 0, 0, 0] });
    const u = this.uniforms.uniforms;
    (u.uView as Float32Array).set([x, y]);
    // La cuadrícula: dónde cae, dentro de la imagen, el borde de uno de sus píxeles (la pelvis está en n / 2)
    (u.uFine as Float32Array).set([ppu, (n / 2) % ppu, (n / 2) % ppu, 0]);
    renderer.render({ container: this.src, target: this.lit, clear: true, clearColor: [0, 0, 0, 0] });
    this.view.position.set(sx, sy);
    this.rect.set([x, y, BOX, BOX]);
  }
}
