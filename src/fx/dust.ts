import { isGround } from '../world/tiles';
import { Container, Sprite, Texture } from 'pixi.js';
import { World } from '../world/world';
import { DUST_MAX, DUST_PER_STEP, DUST_LIFE, DUST_HEIGHT, DUST_CURL, DUST_OPACITY, DUST_COLOR, DUST_SAND_COLOR } from '../config';

// Polvo al andar: hilos finos de humo que se levantan del suelo en cada pisada, se retuercen al subir y se desvanecen
// (más densos abajo, transparentes arriba).
// Se pintan píxel a píxel en un búfer pequeño alrededor del personaje: cada píxel guarda la opacidad más alta de los
// hilos que pasan por él (no se suman), así dos hilos cruzados no se oscurecen. El búfer se sube como una sola textura.
// Muy barato: un número fijo de hilos que se reutilizan y un búfer de 200×160 que solo se rehace mientras hay humo.

const BW = 200, BH = 160;                     // tamaño del búfer (píxeles de juego)

interface Wisp {
  x: number; y: number; drift: number; age: number; life: number; height: number;
  phase: number; freq: number; curl: number; lean: number; alpha: number; color: number; alive: boolean;
  ux: number; uy: number;      // "arriba" del hilo: perpendicular al suelo donde nace (sigue la cuesta)
}

export class Dust {
  readonly container = new Container();
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private img: ImageData;
  private alphaBuf = new Float32Array(BW * BH);
  private colorBuf = new Uint32Array(BW * BH);
  private tex: Texture;
  private sprite: Sprite;
  private wisps: Wisp[] = [];
  private next = 0;
  private seed = 1;
  private shown = false;
  private row0 = 0;                          // filas del búfer con humo del fotograma anterior: solo esas hay que borrar
  private row1 = BH - 1;

  constructor(private world: World) {
    this.canvas.width = BW; this.canvas.height = BH;
    this.ctx = this.canvas.getContext('2d')!;
    this.img = this.ctx.createImageData(BW, BH);
    this.tex = Texture.from(this.canvas);
    this.tex.source.scaleMode = 'nearest';
    this.sprite = new Sprite(this.tex);
    this.sprite.visible = false;
    this.container.addChild(this.sprite);
    for (let i = 0; i < DUST_MAX; i++) {
      this.wisps.push({ x: 0, y: 0, drift: 0, age: 0, life: 1, height: 1, phase: 0, freq: 0, curl: 0, lean: 0, ux: 0, uy: -1, alpha: 0, color: 0, alive: false });
    }
  }

  private rnd() {            // aleatorio rápido y sin memoria
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /** Una pisada en (x, y) (y = suelo); speed = velocidad del personaje (px/s, con signo) */
  step(x: number, y: number, speed: number) {
    const s = Math.min(1, Math.abs(speed) / 160);
    if (s < 0.15) return;                                         // quieto o casi: nada
    if (this.world.poolDipAt(x) > 0.5) return;                    // en el agua no
    const color = this.world.sandAt(x, y + 2) > 0.5 ? DUST_SAND_COLOR : DUST_COLOR;
    const n = Math.max(1, Math.round(DUST_PER_STEP * (0.6 + 0.6 * s)));
    const back = -Math.sign(speed);
    // La cuesta donde pisa: el humo sale perpendicular al suelo (a medias, como los props: no del todo tumbado)
    const gl = this.groundAt(x - 4, y), gr = this.groundAt(x + 4, y);
    const ang = Math.atan((gr - gl) / 8) * 0.6;
    const ux = Math.sin(ang), uy = -Math.cos(ang);
    for (let i = 0; i < n; i++) {
      const w = this.wisps[this.next];
      this.next = (this.next + 1) % this.wisps.length;            // si están todos en uso, se reutiliza el más viejo
      w.alive = true;
      w.x = x + (this.rnd() - 0.5) * 7 + back * 2;
      // La base, en el primer píxel de aire sobre el suelo (en el fondo de la huella si la hay): nunca flota
      w.y = this.groundAt(w.x, y) - 1 + Math.round(this.world.printDentAt(w.x, y));
      w.drift = back * (3 + this.rnd() * 6) * s;                  // se lo lleva un poco hacia atrás
      w.age = 0;
      w.life = DUST_LIFE * (0.75 + this.rnd() * 0.5);
      w.height = DUST_HEIGHT * (0.6 + this.rnd() * 0.6) * (0.7 + 0.3 * s);
      w.phase = this.rnd() * 6.283;
      w.freq = 0.3 + this.rnd() * 0.2;                           // lo apretadas que van las curvas (pocas y amplias)
      w.lean = (this.rnd() - 0.5) * 0.9 + back * 0.25;           // abanico: cada uno se inclina a un lado, más hacia atrás
      w.curl = DUST_CURL * (0.6 + this.rnd() * 0.8) * (this.rnd() < 0.5 ? -1 : 1);
      w.alpha = DUST_OPACITY * (0.75 + this.rnd() * 0.25) * (0.85 + 0.15 * s);
      w.color = color;
      w.ux = ux; w.uy = uy;
    }
  }

  /** Altura del suelo en la columna x cerca de y0 */
  private groundAt(x: number, y0: number): number {
    const solid = (yy: number) => isGround(this.world.getTile(x + 0.5, yy + 0.5));
    let y = Math.round(y0);
    if (solid(y)) { for (let k = 0; k < 10 && solid(y - 1); k++) y--; return y; }
    for (let k = 0; k < 10 && !solid(y); k++) y++;
    return y;
  }

  /** (cx, cy) = el personaje: el búfer va centrado en él */
  update(dt: number, cx: number, cy: number) {
    dt = Math.min(dt, 1 / 30);
    let any = false;
    for (const w of this.wisps) {
      if (!w.alive) continue;
      w.age += dt;
      if (w.age >= w.life) { w.alive = false; continue; }
      any = true;
    }
    if (!any) {
      if (this.shown) { this.sprite.visible = false; this.shown = false; }
      return;
    }
    // El búfer se encuadra sobre el humo vivo (no sobre el personaje): así no se corta aunque el personaje suba volando
    let minX = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const w of this.wisps) if (w.alive) { minX = Math.min(minX, w.x); maxX = Math.max(maxX, w.x); maxY = Math.max(maxY, w.y); }
    const ox = Math.round(minX < Infinity ? (minX + maxX) / 2 : cx) - BW / 2;
    const oy = maxY > -Infinity ? Math.round(maxY) + 10 - BH : Math.round(cy) - BH / 2;   // abajo, la base más baja (y su parte enterrada)
    const A = this.alphaBuf, C = this.colorBuf;
    A.fill(0, this.row0 * BW, (this.row1 + 1) * BW);
    let r0 = BH, r1 = -1;
    for (const w of this.wisps) {
      if (!w.alive) continue;
      const t = w.age / w.life;
      // Crece desde el suelo (rápido al principio, luego despacio). La base nunca se mueve
      const len = w.height * (1 - Math.pow(1 - Math.min(1, t * 1.4), 2));
      // Al final solo se apaga (no se mueve ni se acorta): la base sigue pegada al suelo hasta desaparecer
      const vis = 1;
      // Entra suave y se apaga con una curva que acaba plana (sin corte al final)
      const tin = Math.min(1, t * 5), tout = Math.min(1, Math.max(0, (t - 0.3) / 0.7));
      const fade = tin * tin * (3 - 2 * tin) * (1 - tout * tout * (3 - 2 * tout));
      const flow = w.age * 7 * (1 - 0.6 * t);                    // la onda sube cada vez más despacio (al final, casi quieta)
      const baseX = w.x, baseY = w.y;
      // Empieza unos píxeles DENTRO del suelo: lo que cae en el terreno lo tapa el filtro (como a los props), así la base
      // llega siempre al borde que se ve, aunque el borde dibujado (rugoso, con piedras mordidas) no sea el de colisión
      for (let s = -4; s <= len; s += 0.5) {
        const h = Math.max(0, s) / Math.max(len, 1);
        const u = h / vis;
        if (u >= 1) break;
        // Fino abajo y cada vez más ancho y difuso arriba (como una pluma de humo), menos opaco cuanto más se abre
        // (abajo, 2 píxeles de ancho y lo más opaco: la base es lo que más se ve)
        const hw = 1.3 + 2.6 * h;
        // Densidad que varía a lo largo (bocanadas), así no se lee como una línea continua
        const puff = 0.6 + 0.4 * Math.sin(s * 0.45 + w.phase * 2 - flow * 0.6);
        const a = w.alpha * fade * (1 - u * u) * puff / (1 + hw * 0.35);
        // La onda sube por el hilo (el humo fluye hacia arriba) y se abre más cuanto más alto; se inclina a un lado
        const lat = w.lean * Math.max(0, s) + Math.sin(s * w.freq - flow + w.phase) * w.curl * Math.pow(h, 1.2) + w.drift * t * h;
        // A lo largo de su "arriba" (perpendicular al suelo) y de lado en su "derecha"
        const xo = baseX + w.ux * s - w.uy * lat;
        const py = Math.round(baseY + w.uy * s + w.ux * lat) - oy;
        if (py < 0 || py >= BH) continue;
        if (py < r0) r0 = py;
        if (py > r1) r1 = py;
        const cx0 = xo - ox - 0.5, row = py * BW;
        const x0 = Math.floor(cx0 - hw), x1 = Math.ceil(cx0 + hw);
        for (let x = x0; x <= x1; x++) {
          if (x < 0 || x >= BW) continue;
          const e = Math.abs(x - cx0) / (hw + 0.8);
          if (e >= 1) continue;
          const wgt = (1 - e * e) * (1 - e * e);           // borde muy suave, sin núcleo duro
          const v = a * wgt, k = row + x;
          if (v > A[k]) { A[k] = v; C[k] = w.color; }
        }
      }
    }
    const d = this.img.data;
    const from = Math.min(r0, this.row0) * BW, to = (Math.max(r1, this.row1) + 1) * BW;
    this.row0 = r0; this.row1 = r1;
    for (let k = from; k < to; k++) {
      const a = A[k], j = k * 4;
      if (a <= 0.01) { d[j + 3] = 0; continue; }
      const c = C[k];
      d[j] = (c >> 16) & 255; d[j + 1] = (c >> 8) & 255; d[j + 2] = c & 255;
      d[j + 3] = Math.round(Math.min(1, a) * 255);
    }
    this.ctx.putImageData(this.img, 0, 0);
    this.tex.source.update();
    this.sprite.position.set(ox, oy);
    if (!this.shown) { this.sprite.visible = true; this.shown = true; }
  }
}
