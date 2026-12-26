import { BufferImageSource, Container, Sprite, Texture } from 'pixi.js';
import { BEETLE_BLOOD, BLOOD_DRY, BLOOD_DROPS, BLOOD_STAIN, CRITTER_BLOOD, GHOUL_BLOOD, PLAYER_BLOOD } from '../config';
import { rnd } from '../util/random';
import { isGround, isPlatform, isSolid } from '../world/tiles';
import type { World } from '../world/world';

// La sangre que cae. Cada golpe suelta gotas que vuelan y pesan; una herida gotea; y donde caen, el suelo se mancha y la mancha se va
// secando hasta que no queda nada. (La de encima de los cuerpos está en entities/blood.ts.)

const GRAVITY = 620;
/** Las manchas van en cuadros de este lado, anclados a los píxeles del mundo (px) */
const SIZE = 64;
/** Cada cuánto se aclaran (s): el cambio de un paso a otro no se nota */
const STEP = 0.4;

interface Drop { x: number; y: number; vx: number; vy: number; big: boolean; who: number; t: number; head: Sprite; tail: Sprite }
/** left = lo que le queda a cada píxel (s); who = de quién es (OF) */
interface Tile { x: number; y: number; left: Float32Array; who: Uint8Array; data: Uint8Array; source: BufferImageSource; sprite: Sprite; /** s hasta repintarlo, y las que han pasado desde la última vez */ t: number; spent: number }

/** Lo que tapa una mancha recién hecha (0..1): debajo se sigue viendo el suelo */
const THICK = 0.8;

const hex = ([r, g, b]: number[]) => r << 16 | g << 8 | b;
/** De quién es la sangre */
export const OF = { ghoul: 0, player: 1, critter: 2, beetle: 3 };
const INK = [GHOUL_BLOOD, PLAYER_BLOOD, CRITTER_BLOOD, BEETLE_BLOOD], TINT = INK.map(hex);

export class Gore {
  /** Las gotas en el aire, y las manchas del suelo (capas aparte: unas van por delante de los cuerpos y otras por detrás) */
  readonly drops = new Container(); readonly stains = new Container();
  private live: Drop[] = []; private spare: Drop[] = [];
  private tiles = new Map<string, Tile>();

  /** wet = ¿hay agua ahí? (la gota se pierde) */
  constructor(private world: World, private wet: (x: number, y: number) => boolean) {}

  /** Un golpe en (x, y) hacia (dx, dy): la mayoría sale por donde iba el puño, y algo salta para atrás */
  burst(x: number, y: number, dx: number, dy: number, power: number, who = OF.ghoul) {
    const n = Math.round((5 + 7 * Math.min(power, 2.2)) * BLOOD_DROPS), way = Math.atan2(dy, dx);
    for (let i = 0; i < n; i++) {
      const back = Math.random() < 0.22, a = way + (back ? Math.PI : 0) + rnd(-0.75, 0.75), v = rnd(40, back ? 90 : 190) * (0.7 + 0.3 * Math.min(power, 2));
      this.drop(x, y, Math.cos(a) * v, Math.sin(a) * v - rnd(20, 90), who, Math.random() < 0.3);
    }
  }

  /** Una gota suelta */
  drop(x: number, y: number, vx: number, vy: number, who = OF.ghoul, big = false) {
    if (this.live.length >= 160) return;
    const d = this.spare.pop() ?? { head: this.dot(), tail: this.dot() } as Drop;
    Object.assign(d, { x, y, vx, vy, big, who, t: 0 });
    d.head.tint = d.tail.tint = TINT[who]; d.head.visible = d.tail.visible = true;
    d.head.scale.set(big ? 2 : 1);
    this.live.push(d); this.place(d);
  }
  private dot() { return this.drops.addChild(new Sprite(DOT)); }
  /** La cabeza, y detrás un píxel de estela si va deprisa */
  private place(d: Drop) {
    const v = Math.hypot(d.vx, d.vy), x = Math.floor(d.x), y = Math.floor(d.y), k = d.big ? 2 : 1;
    d.head.position.set(x, y);
    d.tail.visible = v > 70;
    d.tail.position.set(Math.round(x - d.vx / v * k), Math.round(y - d.vy / v * k));
  }

  /** v = lo que se ve: las manchas de fuera ni se pintan */
  update(dt: number, v: { x: number; y: number; w: number; h: number }) {
    dt = Math.min(dt, 1 / 30);
    const { world } = this;
    this.live = this.live.filter((d) => {
      d.vy += GRAVITY * dt; d.vx *= Math.exp(-dt * 0.9); d.t += dt;
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(d.vx), Math.abs(d.vy)) * dt / 1.5));
      for (let i = 0; i < n; i++) {
        const x0 = d.x, was = world.getTile(x0, d.y);
        d.x += d.vx * dt / n; d.y += d.vy * dt / n;
        if (this.wet(d.x, d.y) || d.t > 4) return this.free(d);
        // (los suelos finos, solo si cae sobre ellos: de abajo arriba se atraviesan)
        const at = world.getTile(d.x, d.y);
        if (!isSolid(at) && !(isPlatform(at) && d.vy > 0 && !isPlatform(was))) continue;
        const wall = !isGround(world.getTile(x0, d.y));
        this.splat(Math.floor(d.x), Math.floor(d.y), wall, d);
        return this.free(d);
      }
      this.place(d);
      return true;
    });
    for (const [key, t] of this.tiles) { t.spent += dt; if ((t.t -= dt) <= 0) if (!this.dry(t)) { t.sprite.destroy({ texture: true, textureSource: true }); this.tiles.delete(key); continue; } const s = t.sprite.position; t.sprite.visible = s.x < v.x + v.w && s.x + SIZE > v.x && s.y < v.y + v.h && s.y + SIZE > v.y; }
  }
  private free(d: Drop) { d.head.visible = d.tail.visible = false; this.spare.push(d); return false; }

  /** La gota se aplasta: en el suelo, a lo ancho y calando un poco; en una pared, un hilo hacia abajo */
  private splat(x: number, y: number, wall: boolean, d: Drop) {
    const life = BLOOD_STAIN * rnd(0.75, 1.15), { who } = d;
    if (wall) { for (let i = 0, n = d.big ? 5 : 2; i < n; i++) if (this.solid(x, y + i)) this.paint(x, y + i, life, who); return; }
    const r = (d.big ? 2 : 1) + (Math.abs(d.vy) > 230 ? 1 : 0), lead = Math.sign(d.vx) * (Math.abs(d.vx) > 60 ? 1 : 0);
    for (let i = -r; i <= r; i++) {
      const cx = x + i + lead;
      let cy = y - 3, k = 0;
      while (!this.solid(cx, cy) && k++ < 7) cy++;
      if (k > 7 || this.solid(cx, cy - 1)) continue;            // (ahí hay un escalón)
      for (let j = 0, deep = Math.abs(i) < r ? (d.big ? 2 : 1) + (Math.random() < 0.4 ? 1 : 0) : Math.random() < 0.6 ? 1 : 0; j < deep; j++) this.paint(cx, cy + j, life, who);
    }
  }
  private solid(x: number, y: number) { return isGround(this.world.getTile(x + 0.5, y + 0.5)); }

  private paint(x: number, y: number, life: number, who: number) {
    const tx = Math.floor(x / SIZE), ty = Math.floor(y / SIZE), key = `${tx},${ty}`;
    let t = this.tiles.get(key);
    if (!t) {
      const data = new Uint8Array(SIZE * SIZE * 4), source = new BufferImageSource({ resource: data, width: SIZE, height: SIZE, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode: 'nearest' });
      const sprite = this.stains.addChild(new Sprite(new Texture({ source })));
      sprite.position.set(tx * SIZE, ty * SIZE);
      this.tiles.set(key, t = { x: tx, y: ty, left: new Float32Array(SIZE * SIZE), who: new Uint8Array(SIZE * SIZE), data, source, sprite, t: 0, spent: 0 });
    }
    const i = (y - ty * SIZE) * SIZE + x - tx * SIZE;
    if (life > t.left[i]) { t.left[i] = life; t.who[i] = who; t.t = 0; }
  }

  /** Pasa el tiempo para un cuadro y se pinta de nuevo. false = ya no queda nada */
  private dry(t: Tile) {
    const { left, who, data, spent } = t;
    let any = false;
    for (let i = 0; i < left.length; i++) {
      if (left[i] <= 0) continue;
      left[i] = Math.max(0, left[i] - spent);
      const a = THICK * Math.min(1, left[i] / (BLOOD_STAIN * BLOOD_DRY)), c = INK[who[i]], k = i * 4;
      any ||= a > 0;
      for (let j = 0; j < 3; j++) data[k + j] = Math.round(c[j] * a);
      data[k + 3] = Math.round(255 * a);
    }
    t.spent = 0; t.t = STEP;
    t.source.update();
    return any;
  }
}
const DOT = new Texture({ source: new BufferImageSource({ resource: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1, format: 'rgba8unorm', scaleMode: 'nearest' }) });
