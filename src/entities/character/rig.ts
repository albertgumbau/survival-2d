import { Container, Sprite, Texture } from 'pixi.js';
import { RotSprite } from '../../render/rotsprite';
import { FAR_LIMB_TINT } from '../../config';
import { L_LO_ARM, type Vec } from './skeleton';

export const CHAR_PARTS = [
  'head', 'upper_body', 'lower_body', 'shoulder', 'upper_arm', 'lower_arm', 'upper_leg', 'lower_leg', 'foot',
] as const;

const pos = (s: Sprite): Vec => ({ x: s.position.x, y: s.position.y });

/** Las piezas del personaje, ya montadas. En brazos, hombros y piernas: 0 = lado lejano, 1 = cercano */
export class Rig {
  readonly container = new Container();
  readonly rots: RotSprite[] = [];
  readonly lowerBody: Sprite;
  readonly upperBody: Sprite;
  readonly head: Sprite;
  readonly shoulders: Sprite[] = [];
  readonly armUp: Sprite[] = [];
  readonly armLo: Sprite[] = [];
  readonly legs: { up: Sprite; lo: Sprite; foot: Sprite }[] = [];

  /** tag = para no confundir sus imágenes giradas con las de otro cuerpo */
  constructor(tex: Record<string, Texture>, tag = '') {
    const mk = (name: string, ax: number, ay: number, far = false) => {
      const s = new Sprite(tex[name]);
      s.anchor.set(ax, ay);
      if (far) s.tint = FAR_LIMB_TINT;
      this.container.addChild(s);
      this.rots.push(new RotSprite(s, `${tag}${name}:${ax}:${ay}:${tex[name].uid}`, tex[name], ax, ay));   // se dibuja girado con RotSprite
      return s;
    };
    const arm = (i: number, far: boolean) => {
      this.armUp[i] = mk('upper_arm', 0.5, 0, far);
      this.armLo[i] = mk('lower_arm', 0.5, 0, far);
      this.shoulders[i] = mk('shoulder', 0.5, 0.5, far);
    };
    const leg = (i: number, far: boolean) => { this.legs[i] = { up: mk('upper_leg', 0.375, 0, far), lo: mk('lower_leg', 0.375, 0, far), foot: mk('foot', 0.33, 0, far) }; };
    // Orden de dibujo: primero el lado lejano, luego el cuerpo y encima el cercano
    arm(0, true);
    leg(0, true);
    this.lowerBody = mk('lower_body', 0.5, 0.5);
    this.upperBody = mk('upper_body', 0.5, 0.5);
    this.head = mk('head', 0.5, 0.5);
    leg(1, false);
    arm(1, false);
  }

  /** Tirado o encima de alguien, rueda entero: cada pieza busca su píxel desde la cadera, no desde la de al lado. Redondeando una sobre otra ya redondeada, al girar el cuerpo daban un paso adelante y otro atrás */
  loose = false;
  /** Lo que cada pieza se ha apartado de su sitio exacto al llevarla a su píxel */
  readonly slip = new Map<Sprite, Vec>();
  /** Desde dónde se busca el píxel de lo que cuelga de esa pieza, y su sitio exacto visto desde ahí */
  frame(s: Sprite) {
    const P = s.position, O = this.loose ? this.lowerBody.position : P, e = this.loose ? this.slip.get(s) : undefined;
    return { ox: O.x, oy: O.y, x: P.x - O.x + (e?.x ?? 0), y: P.y - O.y + (e?.y ?? 0) };
  }

  all(): Sprite[] {
    return [this.lowerBody, this.upperBody, this.head, ...this.shoulders, ...this.armUp, ...this.armLo, ...this.legs.flatMap((l) => [l.up, l.lo, l.foot])];
  }

  /** Con la postura ya hecha, antes de llevarla a píxeles: lo que no puede separarse (el cuello del ghoul) */
  join() {}

  /** Con todo ya en su píxel: lo que va pegado a otra pieza (las manos y la mandíbula del ghoul) */
  attach() {}

  /** Los puntos del esqueleto (skeleton.ts), sacados de los sprites */
  points(): Vec[] {
    // El final de un hueso: su sprite está en la articulación y apunta al siguiente (rotación de seg())
    const end = (s: Sprite, len: number) => {
      const a = s.rotation + Math.PI / 2;
      return { x: s.position.x + Math.cos(a) * len, y: s.position.y + Math.sin(a) * len };
    };
    const T = [pos(this.lowerBody), pos(this.upperBody), pos(this.head)];
    for (let i = 0; i < 2; i++) {
      const s = 3 + i * 3, h = 9 + i * 3, leg = this.legs[i];
      T[s] = pos(this.armUp[i]); T[s + 1] = pos(this.armLo[i]); T[s + 2] = end(this.armLo[i], L_LO_ARM);
      T[h] = pos(leg.up); T[h + 1] = pos(leg.lo); T[h + 2] = { x: leg.foot.position.x, y: leg.foot.position.y + 1 };
    }
    return T;
  }
}
