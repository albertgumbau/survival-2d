import { Assets, BufferImageSource, Rectangle, Texture } from 'pixi.js';
import { CURSOR, CURSOR_ART, HANDS, HANDS_ART } from '../config';
import { mix } from '../util/math';
import { VhsArt, Warp, pad } from './vhsArt';

type Look = 'cross' | keyof typeof HANDS;

/** El ratón del juego: el del sistema se esconde (hide) y en su sitio va CURSOR_ART, o una mano, con el centro donde apunta */
export class Cursor {
  /** Lo que se ve: la cruz, la mano abierta (sobre un item) o cerrada (con él cogido) */
  look: Look = 'cross';
  /** Lo que brilla, y la distorsión del clic: el borde del item va a la par */
  show = 0;
  readonly warp: Warp = { by: 0, luck: 0 };
  hidden = false;
  private art: VhsArt;
  private at: { x: number; y: number } | null = null;              // píxeles de la página (null = no hay ratón, o está fuera de la ventana)
  private shade = 0; private down = false; private press = 0; private since = 9;     // since = s desde el último clic

  static async create() {
    const [cross, sheet] = await Promise.all([Assets.load<Texture>(CURSOR_ART), Assets.load<Texture>(HANDS_ART)]);
    const hand = ([x, y, w, h]: number[]) => pad(new Texture({ source: sheet.source, frame: new Rectangle(x, y, w, h) }));
    return new Cursor({ cross: pad(cross), open: hand(HANDS.open), closed: hand(HANDS.closed) });
  }

  private constructor(private arts: Record<Look, BufferImageSource>) {
    this.art = new VhsArt(arts.cross);
    // (con el dedo no sale)
    const move = (e: PointerEvent) => { this.at = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null; this.down = e.buttons > 0; };
    for (const n of ['pointermove', 'pointerdown', 'pointerup', 'pointerover'] as const) window.addEventListener(n, move);
    // (mousedown y no pointerdown: ese solo avisa del primer botón)
    window.addEventListener('mousedown', () => { this.since = 0; this.warp.luck = Math.random() * 6; });
    document.documentElement.addEventListener('pointerleave', () => { this.at = null; });
  }

  get view() { return this.art.view; }
  /** ¿Hay ratón en la ventana? */
  get on() { return !!this.at; }

  hide() { document.documentElement.style.cursor = 'none'; }

  /** scale = píxeles de pantalla por píxel de juego; dark = lo oscuro que está (0..1): a oscuras se atenúa, como las barras */
  draw(dt: number, scale: number, w: number, h: number, dark: number) {
    this.shade += (dark - this.shade) * (1 - Math.exp(-dt / 0.4));
    this.press += ((this.down ? 1 : 0) - this.press) * (1 - Math.exp(-dt / (this.down ? 0.03 : 0.09)));      // (se apaga enseguida y vuelve más despacio)
    this.since += dt;
    this.show = mix(CURSOR.opacity[0], CURSOR.opacity[1], this.shade) * mix(1, CURSOR.press, this.press);
    this.warp.by = CURSOR.warp * Math.exp(-this.since / CURSOR.calm) * Math.cos(this.since * CURSOR.shake);
    this.view.visible = !!this.at && !this.hidden;
    if (!this.at) return;
    const art = this.arts[this.look], dpr = window.devicePixelRatio || 1;
    this.art.set(art);
    this.art.place(Math.round(this.at.x * dpr - art.width / 2 * scale), Math.round(this.at.y * dpr - art.height / 2 * scale), scale, w, h, this.show, this.warp);
  }
}
