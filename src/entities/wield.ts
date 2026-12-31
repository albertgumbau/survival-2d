import { Container, Texture } from 'pixi.js';
import { ItemKind } from '../config';
import { Item } from './items';

/** Redondea sin dudar entre dos píxeles */
const hold = (cur: number, v: number) => (Math.abs(v - cur) > 0.75 ? Math.round(v) : cur);

/**
 * Lo que el personaje lleva en la mano principal (la de su lado cercano): el item elegido en el inventario. Va detrás del antebrazo, así que
 * el puño lo agarra, en la misma cuadrícula de píxeles que el cuerpo. No gira: va siempre como está dibujado. Si es blando, tiembla.
 */
export class Wield {
  private item: Item | null = null;
  /** Los bocados que le faltan */
  bitten = 0;
  private dx = 0; private dy = 0;

  /** body = las piezas del personaje */
  constructor(private body: Container, private textures: Record<ItemKind, Texture>) {}

  set(kind: ItemKind | null) {
    if ((this.item?.kind ?? null) === kind) return;
    if (this.item) { this.item.art.sprite.destroy(); this.item.art.dispose(); this.item = null; }
    this.bitten = 0;
    if (kind) this.item = new Item(kind, this.textures[kind], 0, 0);
  }

  /** Le pegan un bocado, por el lado de la boca (side = hacia dónde mira quien se lo come): va desapareciendo de ese lado al otro */
  bite(side: number) {
    const { item: it } = this, n = this.bitten++;
    if (!it) return;
    const R = it.art.radius;
    it.art.bite(-side * R * [0.75, 0.55, 0.1][n % 3], R * [-0.35, 0.45, -0.3][n % 3], R * [0.5, 0.52, 0.5][n % 3]);
    it.shape.dx += side * 2;                                  // (el tirón)
  }
  /** Cómo de deformado va ahora mismo */
  get shape() { return this.item?.shape; }

  /** hand = dónde está el puño y la pieza que lo lleva; hip = la cadera, de donde parte la cuadrícula */
  update(dt: number, hand: { x: number; y: number; arm: Container }, hip: { x: number; y: number }) {
    const it = this.item;
    if (!it) return;
    const s = it.art.sprite;
    if (!s.parent) { this.body.addChildAt(s, this.body.getChildIndex(hand.arm as never)); this.dx = 1e6; this.dy = 1e6; it.x = hand.x; it.y = hand.y; }
    it.carry(dt, hand.x, hand.y, 0);
    this.dx = hold(this.dx, hand.x - hip.x); this.dy = hold(this.dy, hand.y - hip.y);
    s.position.set(hip.x + this.dx, hip.y + this.dy);
  }
}
