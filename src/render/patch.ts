import { Container, Geometry, Mesh, RenderContainer, RenderTexture, Renderer, Shader, UniformGroup, WebGLRenderer } from 'pixi.js';

/** Para los shaders de Patch: coordenadas, y lo que ya hay pintado en la pantalla */
export const PATCH_HEADER = `
uniform sampler2D uBehind;
uniform vec4 uPatch;            // x, y, ancho, alto (píxeles de pantalla)
in vec2 vScreen;                // píxel de pantalla
// Lo de detrás en un píxel de pantalla (la copia sale del revés: la gráfica cuenta las filas desde abajo)
vec3 behind(vec2 p) {
  ivec2 i = clamp(ivec2(floor(p - uPatch.xy)), ivec2(0), ivec2(uPatch.zw) - 1);
  return texelFetch(uBehind, ivec2(i.x, int(uPatch.w) - 1 - i.y), 0).rgb;
}
`;
export const PATCH_VERTEX = `#version 300 es
in vec2 aPosition;
out vec2 vScreen;
uniform vec4 uPatch;
uniform vec2 uScreen;
void main() {
  vScreen = uPatch.xy + aPosition * uPatch.zw;
  gl_Position = vec4(vScreen.x / uScreen.x * 2.0 - 1.0, 1.0 - vScreen.y / uScreen.y * 2.0, 0.0, 1.0);
}
`;

/**
 * Un efecto que cambia un trozo de la pantalla ya pintada (el humo, la onda del jetpack). Copia solo ese trozo y lo vuelve a pintar
 * con su shader. Un filtro de Pixi haría lo mismo, pero repasando la pantalla entera: varios milisegundos de gráfica por nada.
 * Va directo sobre el lienzo, encima de la escena.
 */
export class Patch {
  readonly view = new Container();
  private copy = RenderTexture.create({ width: 64, height: 64, scaleMode: 'nearest' });
  private rect = { x: 0, y: 0, w: 0, h: 0 };
  private screenH = 1;
  private fb: WebGLFramebuffer | null = null;
  private fbTexture: WebGLTexture | null = null;
  private uniforms = new UniformGroup({
    uPatch: { value: new Float32Array(4), type: 'vec4<f32>' },
    uScreen: { value: new Float32Array(2), type: 'vec2<f32>' },
  });

  constructor(fragment: string, resources: Record<string, unknown>) {
    this.view.visible = false;
    const quad = new Geometry({ attributes: { aPosition: [0, 0, 1, 0, 1, 1, 0, 1] }, indexBuffer: [0, 1, 2, 0, 2, 3] });
    const shader = Shader.from({ gl: { vertex: PATCH_VERTEX, fragment }, resources: { patchU: this.uniforms, uBehind: this.copy.source, uBehindSampler: this.copy.source.style, ...resources } });
    const mesh = new Mesh<Geometry, Shader>({ geometry: quad, shader });
    mesh.blendMode = 'none';
    this.view.addChild(new RenderContainer((renderer: Renderer) => {
      this.grab(renderer as WebGLRenderer);
    }), mesh);
  }

  /** Copia el trozo de lo ya pintado. (A mano: copyToTexture de Pixi no vale con el lienzo, que no tiene canal alfa) */
  private grab(renderer: WebGLRenderer) {
    const { gl } = renderer, { x, y, w, h } = this.rect, b = this.screenH - y - h;
    renderer.texture.bind(this.copy, 0);
    const { texture } = renderer.texture.getGlSource(this.copy.source);
    this.fb ??= gl.createFramebuffer();
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fb);
    if (this.fbTexture !== texture) {
      this.fbTexture = texture;
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
    gl.blitFramebuffer(x, b, x + w, b + h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);                    // (el lienzo)
  }

  /** El trozo a repintar, de (x0, y0) a (x1, y1) en píxeles de pantalla; fuera de la pantalla no se pinta nada */
  place(renderer: Renderer, x0: number, y0: number, x1: number, y1: number) {
    const W = renderer.width, H = renderer.height;
    const x = Math.max(0, Math.floor(x0)), y = Math.max(0, Math.floor(y0)), w = Math.min(W, Math.ceil(x1)) - x, h = Math.min(H, Math.ceil(y1)) - y;
    this.view.visible = w > 0 && h > 0;
    if (!this.view.visible) return;
    // (la copia crece a saltos, para no rehacerla cada fotograma)
    if (this.copy.width < w || this.copy.height < h) this.copy.resize(Math.max(this.copy.width, Math.ceil(w / 256) * 256), Math.max(this.copy.height, Math.ceil(h / 256) * 256));
    Object.assign(this.rect, { x, y, w, h });
    this.screenH = H;
    (this.uniforms.uniforms.uPatch as Float32Array).set([x, y, w, h]);
    (this.uniforms.uniforms.uScreen as Float32Array).set([W, H]);
  }
}
