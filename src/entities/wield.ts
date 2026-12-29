import { Container, Texture } from 'pixi.js';
import { ITEM_DEFS, ItemKind } from '../config';
import { Item } from './items';
import { wrap } from '../util/math';

/** Redondea sin dudar entre dos píxeles */
const hold = (cur: number, v: number) => (Math.abs(v - cur) > 0.75 ? Math.round(v) : cur);

/**
 * Lo que el personaje lleva en la mano principal (la de su lado cercano): el item elegido en el inventario. Va detrás del antebrazo, así que
 * el puño lo agarra, en la misma cuadrícula de píxeles que el cuerpo. Gira con el brazo, con un poco de retraso, y si es blando tiembla.
 */
export class Wield {
  private item: Item | null = null;
  private dx = 0; private dy = 0;

  /** body = las piezas del personaje */
  constructor(private body: Container, private textures: Record<ItemKind, Texture>) {}

  set(kind: ItemKind | null) {
    if ((this.item?.kind ?? null) === kind) return;
    if (this.item) { this.item.art.sprite.destroy(); this.item.art.dispose(); this.item = null; }
    if (kind) this.item = new Item(kind, this.textures[kind], 0, 0);
  }

  /** hand = dónde está el puño, su giro y la pieza que lo lleva; hip = la cadera, de donde parte la cuadrícula */
  update(dt: number, hand: { x: number; y: number; angle: number; arm: Container }, hip: { x: number; y: number }) {
    const it = this.item;
    if (!it) return;
    const s = it.art.sprite, far = ITEM_DEFS[it.kind].mass * 0.05;
    if (!s.parent) { this.body.addChildAt(s, this.body.getChildIndex(hand.arm as never)); it.q = hand.angle; this.dx = 1e6; this.dy = 1e6; it.x = hand.x; it.y = hand.y; }
    const turn = wrap(hand.angle - it.q);
    it.carry(dt, hand.x, hand.y, it.q + (Math.abs(turn) > 1.8 ? turn : turn * (1 - Math.exp(-dt / far))));      // (al darse la vuelta, de golpe: como él)
    this.dx = hold(this.dx, hand.x - hip.x); this.dy = hold(this.dy, hand.y - hip.y);
    s.position.set(hip.x + this.dx, hip.y + this.dy);
  }
}
