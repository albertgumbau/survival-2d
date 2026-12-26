import { TOUCH_STICK, TOUCH_RUN, TOUCH_AIM_HOLD } from '../config';

// En el móvil: dos joysticks. El izquierdo pulsa las teclas de moverse (arriba = saltar, abajo = agacharse, a tope = correr) y el
// derecho apunta y, al soltarlo, pega. Salen donde pongas el dedo, en su mitad de la pantalla. El resto del juego no sabe que existen.

/** ¿Se maneja con el dedo? */
export const isTouch = () => matchMedia('(pointer: coarse)').matches;

/** Un joystick: x, y = hacia dónde (-1..1), far = lo lejos que está el dedo (1 = el borde) */
class Stick {
  x = 0; y = 0; far = 0;
  private id: number | null = null;
  private ox = 0; private oy = 0;
  private base = document.createElement('div');
  private knob = document.createElement('div');

  constructor(side: 'left' | 'right', private onMove: () => void, private onEnd: (cancelled: boolean) => void) {
    const R = TOUCH_STICK, zone = document.createElement('div');
    zone.style.cssText = `position:fixed;top:0;bottom:0;${side}:0;width:50%;z-index:5;touch-action:none;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;user-select:none;-webkit-user-select:none`;
    this.base.style.cssText = `position:absolute;${side}:calc(28px + env(safe-area-inset-${side}));bottom:calc(28px + env(safe-area-inset-bottom));width:${R * 2}px;height:${R * 2}px;box-sizing:border-box;border-radius:50%;border:2px solid rgba(255,225,200,.35);background:rgba(20,10,8,.18);opacity:.55;pointer-events:none`;
    this.knob.style.cssText = `position:absolute;left:50%;top:50%;width:${R * 0.9}px;height:${R * 0.9}px;margin:${-R * 0.45}px;border-radius:50%;background:rgba(255,225,200,.4)`;
    this.base.append(this.knob); zone.append(this.base); document.body.append(zone);
    // (sin esto el navegador se inventa además un clic de ratón, que pegaría)
    for (const e of ['touchstart', 'touchmove', 'touchend'] as const) zone.addEventListener(e, (q) => { if (q.cancelable) q.preventDefault(); }, { passive: false });
    zone.addEventListener('pointerdown', (e) => {
      if (this.id !== null || e.pointerType === 'mouse') return;
      this.id = e.pointerId;                       // (con el dedo, el navegador ya manda aquí todo lo que haga hasta soltar)
      const box = zone.getBoundingClientRect(); this.ox = e.clientX; this.oy = e.clientY;
      Object.assign(this.base.style, { left: `${e.clientX - box.left - R}px`, top: `${e.clientY - box.top - R}px`, right: 'auto', bottom: 'auto', opacity: '1' });
      this.set(0, 0);
    });
    zone.addEventListener('pointermove', (e) => { if (e.pointerId === this.id) this.set((e.clientX - this.ox) / R, (e.clientY - this.oy) / R); });
    zone.addEventListener('pointerup', (e) => { if (e.pointerId === this.id) this.release(false); });
    zone.addEventListener('pointercancel', (e) => { if (e.pointerId === this.id) this.release(true); });
    window.addEventListener('blur', () => this.release(true));
    this.rest = this.base.style.cssText;
  }
  private rest: string;
  get held() { return this.id !== null; }

  private set(dx: number, dy: number) {
    this.far = Math.hypot(dx, dy);
    const k = 1 / Math.max(1, this.far);
    this.x = dx * k; this.y = dy * k;
    this.knob.style.transform = `translate(${this.x * TOUCH_STICK}px,${this.y * TOUCH_STICK}px)`;
    this.onMove();
  }
  private release(cancelled: boolean) {
    if (this.id === null) return;
    this.id = null; this.onEnd(cancelled);
    this.x = this.y = this.far = 0;
    this.base.style.cssText = this.rest; this.knob.style.transform = '';
    this.onMove();
  }
}

export class TouchPads {
  private down = new Set<string>();
  private move: Stick;
  private hit: Stick;
  private aim = { x: 0, y: 0 };
  private keep = 0;                              // s que sigue apuntando ahí después de soltar, mientras sale el golpe

  /** punch = pegar hacia donde se apunta */
  constructor(private punch: () => void) {
    this.move = new Stick('left', () => this.keys(), () => {});
    this.hit = new Stick('right', () => { if (this.hit.far > 0.25) this.aim = { x: this.hit.x, y: this.hit.y }; }, (cancelled) => {
      if (cancelled) return;
      if (this.hit.far <= 0.25) this.aim = { x: 0, y: 0 };      // (un toque sin apuntar: hacia donde mira)
      this.keep = TOUCH_AIM_HOLD; this.fire = true;
    });
  }
  private fire = false;

  private keys() {
    const { x, y, far } = this.move, was = this.down, want = new Set<string>();
    // (para soltar hay que volver un poco más atrás que para pulsar: en el límite no parpadea)
    const on = (code: string, v: number, at: number) => { if (v > (was.has(code) ? at - 0.12 : at)) want.add(code); };
    on('KeyD', x, 0.35); on('KeyA', -x, 0.35); on('KeyW', -y, 0.55); on('KeyS', y, 0.7);
    if (want.has('KeyD') || want.has('KeyA')) on('ShiftLeft', far, TOUCH_RUN);
    for (const c of was) if (!want.has(c)) window.dispatchEvent(new KeyboardEvent('keyup', { code: c }));
    for (const c of want) if (!was.has(c)) window.dispatchEvent(new KeyboardEvent('keydown', { code: c }));
    this.down = want;
  }

  /** Cada fotograma. from = el pecho, facing = hacia dónde mira; point pone ahí la mira (null = no se apunta) */
  update(dt: number, from: { x: number; y: number }, facing: number, point: (at: { x: number; y: number } | null) => void) {
    if (!this.hit.held && this.keep <= 0) return;
    const aiming = this.keep > 0 || this.hit.far > 0.25, a = this.aim.x || this.aim.y ? this.aim : { x: facing, y: 0 };
    if (!this.hit.held && !this.fire) this.keep -= dt;
    const l = Math.hypot(a.x, a.y);
    point(aiming && (this.hit.held || this.keep > 0) ? { x: from.x + a.x / l * 70, y: from.y + a.y / l * 70 } : null);
    if (this.fire) { this.fire = false; this.punch(); }
  }
}
