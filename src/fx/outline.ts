import { BufferImageSource } from 'pixi.js';
import { ITEM_OUTLINE } from '../config';
import type { Item } from '../entities/items';
import { M, VhsArt, Warp } from './vhsArt';

const SIDE = 72;                                                   // lado de la imagen: caben el item y su resplandor

const WHOLE = { a: 0, b: 0, dx: 0, dy: 0, gx: 0, gy: 0 };

/** El borde del item que está bajo el ratón: un píxel de juego alrededor de su dibujo, por la misma pantalla de vídeo que el ratón */
export class Outline {
  private px = new Uint8Array(SIDE * SIDE * 4);
  private source = new BufferImageSource({ resource: this.px, width: SIDE, height: SIDE, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'nearest' });
  private art = new VhsArt(this.source);
  private item: Item | null = null;
  private version = -1; private loose = false;
  private shown = 0;
  get view() { return this.art.view; }

  /** over = el que lo lleva; ghost = si va suelto de él, dónde (va con su forma entera: el item, apretado contra la pared, está chafado y tiembla); x, y = el mundo en la esquina de la pantalla */
  draw(dt: number, over: Item | null, ghost: { x: number; y: number } | null, x: number, y: number, ppu: number, w: number, h: number, show: number, warp: Warp) {
    if (over && over !== this.item) { this.item = over; this.version = -1; this.shown = 0; }
    this.shown += ((over ? 1 : 0) - this.shown) * (1 - Math.exp(-dt / ITEM_OUTLINE.fade));
    const it = this.item;
    if (!it || it.art.sprite.destroyed || !over && this.shown < 0.02) { this.item = null; this.view.visible = false; return; }
    this.view.visible = !!ghost || it.art.sprite.visible;
    if (ghost) {
      if (!this.loose) { it.art.paint(it.q, WHOLE); this.trace(it); it.art.paint(it.q, it.shape); }
      this.version = -1;
    } else if (this.version !== it.art.version) { this.version = it.art.version; this.trace(it); }
    this.loose = !!ghost;
    const s = ghost ?? it.art.sprite, c = SIDE / 2;
    this.art.place(Math.round((s.x - c - x) * ppu), Math.round((s.y - c - y) * ppu), ppu, w, h, show * this.shown, warp);
  }

  /** Los píxeles vacíos que tocan el dibujo, y alrededor lo lejos que están (para el resplandor) */
  private trace(it: Item) {
    const { px, size: N, at } = it.art, o = SIDE / 2 - at, out = this.px, full = (i: number, j: number) => i >= 0 && j >= 0 && i < N && j < N && px[j * N + i] >>> 24 > 127;
    for (let i = 0; i < SIDE * SIDE; i++) { out[i * 4] = ITEM_OUTLINE.color[0]; out[i * 4 + 1] = ITEM_OUTLINE.color[1]; out[i * 4 + 2] = ITEM_OUTLINE.color[2]; out[i * 4 + 3] = 255; }
    for (let j = -1; j <= N; j++) for (let i = -1; i <= N; i++) {
      if (full(i, j) || !(full(i - 1, j) || full(i + 1, j) || full(i, j - 1) || full(i, j + 1))) continue;
      for (let b = -M; b <= M; b++) for (let a = -M; a <= M; a++) {
        const X = i + o + a, Y = j + o + b, k = (Y * SIDE + X) * 4 + 3;
        if (X >= 0 && Y >= 0 && X < SIDE && Y < SIDE) out[k] = Math.min(out[k], Math.round(Math.hypot(a, b) * 16));
      }
    }
    this.source.update();
  }
}
