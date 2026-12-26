import type { World } from '../../world/world';
import type { House } from '../houses';
import type { HouseData } from '../house/shape';
import { Nav } from './nav';

const SIDE = 960, OVER = 130;     // terreno que abarca a cada lado de la casa, y aire que deja por encima de lo más alto (px)
const DEEP = 40;                  // roca bajo el suelo (px)

/**
 * La casa y la calle en un solo mapa: con él el ghoul sale por cualquier puerta y vuelve sin que nada cambie en cómo se mueve. La calle
 * cuenta aquí como hueco. Tarda unos 30 ms en hacerse, así que se va haciendo a ratos mientras te persigue por dentro (work).
 */
export class Yard {
  readonly box: House; readonly nav: Nav;
  private steps: Generator<void>;
  ready = false;

  constructor(private world: World, private home: House) {
    const X = home.X - SIDE, w = home.im.w + 2 * SIDE;
    let hi = home.Y, lo = home.Y + home.im.h;
    for (let x = 0; x < w; x += 16) { const y = world.surfaceHeight(X + x); hi = Math.min(hi, y); lo = Math.max(lo, y + DEEP); }
    const Y = Math.floor(hi) - OVER, h = Math.ceil(lo) - Y;
    const im = { w, h, tiles: new Uint8Array(w * h), gs: new Float32Array(w).fill(h), ox: 0, oy: 0 } as unknown as HouseData;
    this.box = { X, Y, im } as unknown as House;
    this.nav = new Nav(im, true);
    this.steps = this.build(im);
  }

  /** Un rato más (ms). true = ya está */
  work(ms: number) {
    for (const t = performance.now(); !this.ready && performance.now() - t < ms;) this.ready = !!this.steps.next().done;
    return this.ready;
  }

  private *build({ w, h, tiles }: HouseData) {
    const { box: { X, Y }, home, world } = this, H = home.im;
    for (let x = 0; x < w; x++) {
      const top = world.surfaceHeight(X + x) - Y, c = X + x - home.X, r0 = home.Y - Y;
      for (let y = 0; y < h; y++) {
        const r = y - r0, t = c >= 0 && c < H.w && r >= 0 && r < H.h ? H.tiles[r * H.w + c] : 0;
        tiles[y * w + x] = t || (y < top ? 1 : 2);
      }
      if (x % 16 === 15) yield;
    }
    yield* this.nav.build();
  }

  /** ¿Está ese punto dentro del mapa? (lejos de sus bordes) */
  holds(x: number, y: number) { const { X, Y, im } = this.box; return x > X + 80 && x < X + im.w - 80 && y > Y + 60 && y < Y + im.h; }
}
