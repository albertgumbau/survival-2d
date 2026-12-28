import { TOUCH_STICK, TOUCH_RUN, TOUCH_AIM_HOLD, TOUCH_KEY, FLASHLIGHT_KEY, GOTO_KEY, MAP_HOLD_TO_VIEW, MAP_KEY, NEW_SEED_KEY, TELEPORT_KEY, UNLIT_KEY } from '../config';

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

/** Arriba a la derecha, un botón con su letra por cada tecla suelta. La de la linterna, en la esquina; la de mundo nuevo, la más apartada */
class Keys {
  private all = new Map<string, HTMLElement>();
  constructor() {
    const row = document.createElement('div');
    row.style.cssText = 'position:fixed;z-index:6;top:calc(28px + env(safe-area-inset-top));right:calc(6px + env(safe-area-inset-right));display:flex;pointer-events:none';
    for (const code of [NEW_SEED_KEY, UNLIT_KEY, GOTO_KEY, TELEPORT_KEY, MAP_KEY, FLASHLIGHT_KEY]) {
      // (lo que se toca es algo más grande que lo que se ve)
      const hit = document.createElement('div'), key = document.createElement('div');
      hit.style.cssText = 'padding:4px;pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;user-select:none;-webkit-user-select:none';
      key.style.cssText = `width:${TOUCH_KEY}px;height:${TOUCH_KEY}px;box-sizing:border-box;display:grid;place-items:center;border-radius:7px;border:2px solid rgba(255,225,200,.35);color:rgba(255,225,200,.9);font:bold 14px monospace`;
      key.textContent = code.replace('Key', '');
      const lit = (on: boolean) => { key.style.background = on ? 'rgba(255,225,200,.45)' : 'rgba(20,10,8,.6)'; };
      const send = (type: string) => window.dispatchEvent(new KeyboardEvent(type, { code }));
      const hold = code === MAP_KEY && MAP_HOLD_TO_VIEW;
      let id: number | null = null;
      const end = (e: PointerEvent, tap: boolean) => {
        if (e.pointerId !== id) return;
        id = null; lit(false);
        // (al soltar, y no al tocar: la de ir a un sitio abre una ventana, y con el dedo puesto se quedaría pulsada)
        const b = hit.getBoundingClientRect(), on = e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
        if (hold) send('keyup'); else if (tap && on) { send('keydown'); send('keyup'); }
      };
      lit(false);
      for (const t of ['touchstart', 'touchend'] as const) hit.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
      hit.addEventListener('mousedown', (e) => e.stopPropagation());       // (con ratón: que no pegue además)
      hit.addEventListener('pointerdown', (e) => { if (id !== null) return; id = e.pointerId; lit(true); if (hold) send('keydown'); });
      hit.addEventListener('pointerup', (e) => end(e, true));
      hit.addEventListener('pointercancel', (e) => end(e, false));
      hit.addEventListener('pointerleave', (e) => end(e, false));
      hit.append(key); row.append(hit); this.all.set(code, hit);
    }
    document.body.append(row);
  }
  show(code: string, on: boolean) { const d = on ? '' : 'none', s = this.all.get(code)!.style; if (s.display !== d) s.display = d; }
}

export class TouchPads {
  private buttons = new Keys();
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

  /** La de aparecer ahí solo sirve en el mapa */
  set map(on: boolean) { this.buttons.show(TELEPORT_KEY, on); }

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
