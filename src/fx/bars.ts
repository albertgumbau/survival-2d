import { Container, Geometry, Mesh, Shader, UniformGroup } from 'pixi.js';
import { BARS, BAR_COLORS, VHS } from '../config';
import { Spring } from '../core/spring';
import { clamp, mix } from '../util/math';
import { VHS_GLSL, vhs } from './vhs';
import type { Stamina } from '../entities/stamina';
import { PATCH_VERTEX } from '../render/patch';

// De más a menos importante: vida, stamina, combustible del jetpack y batería de la linterna. Para otra más: su alto aquí, sus colores,
// sus huecos y su línea en main (shader) y quién le da el valor (update). Con más de cuatro, los vec4 se quedan cortos.
const TALL = [4, 4, 1, 1];
const WIDE = 48;                                                   // de ancho, todas (píxeles de juego)
const BLOCK = 6;                                                   // stamina: siete bloques de esto, con uno de hueco
const CUTS = [15, 32];                                             // la vida, en tres tramos iguales (15, 16 y 15: no da para más exacto)
const FULL = TALL.reduce((a, b) => a + b + 1, 0);
const M = 16;                                                      // hasta dónde llega el resplandor
const rgb = (c: number[]) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`;

/**
 * Las barras, bajo los pies, como una pantalla de los 80. Son luz: se suman a lo que haya detrás, y se ven a través de la
 * pantalla de vídeo de fx/vhs.ts (líneas con huecos, banda de tracking). Lo lleno brilla alrededor. Cuando algo baja de golpe, chispea como un neón (Zap).
 */
export const BARS_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vScreen;
out vec4 color;
uniform vec4 uBar;              // esquina (píxel de pantalla), píxeles de pantalla por píxel de juego, tiempo
uniform vec4 uFill;             // de cada barra: lo llena que está
uniform vec4 uShow;             // su opacidad
uniform vec4 uPlace;            // lo que ha bajado (píxeles de pantalla)
uniform vec4 uZap;              // el chispazo (0..1)
uniform vec4 uOff;              // y lo que se apaga entre chispa y chispa
uniform float uSpent;           // sin aliento
uniform vec2 uHeal;             // hasta dónde llegaría la vida con lo que lleva en la mano, y lo que se ve
uniform vec2 uScreen;
${VHS_GLSL}// (sin listas ni bucles a propósito: hay gráficas de móvil que no los llevan bien y se quedan sin barras)
float x, live, line, inside;    // inside = aquí hay barra (si no, resplandor)
vec4 bars;
vec3 glow;
// Una barra. k = de la columna x, cuántas columnas encendibles tiene detrás (-1 = es un hueco); cells = las que tiene en total
void bar(float k, float fill, float show, float place, float z, float cut, float tall, float cells, float halo, vec3 off, vec3 on) {
  if (show <= 0.0) return;
  // (las de un píxel no llevan líneas: en un hueco desaparecerían)
  float seen = show * (tall < 1.5 ? ${VHS.thin.toFixed(3)} : line);
  // (cada una con su cuadrícula: mientras se mueve puede estar entre dos píxeles de juego)
  float y = floor((vScreen.y - uBar.y - place) / uBar.z), n = fill * cells;
  vec3 full = mix(on, ${rgb(BAR_COLORS.zap)}, z * 0.85) * (1.0 + 0.4 * z - cut);
  if (x >= 0.0 && x < ${WIDE}.0 && y >= 0.0 && y < tall && k >= 0.0) {
    // (la columna del borde se enciende poco a poco: así sube y baja sin saltos, y sin partir píxeles)
    inside = 1.0;
    bars += vec4(mix(off, full, clamp(n - k, 0.0, 1.0)) * live, ${BARS.dim.toFixed(3)}) * seen;
  }
  float d = length(max(max(-vec2(x, y), vec2(x, y) + 1.0 - vec2(fill * ${WIDE}.0, tall)), 0.0));
  glow += full * live * seen * halo * (${BARS.glow.toFixed(3)} + ${BARS.zapGlow.toFixed(3)} * z) * exp(-d * mix(0.42, 0.2, z)) * (1.0 - smoothstep(3.0, ${M}.0, d)) * min(fill * 12.0, 1.0);
}
void main() {
  float t = uBar.w;
  float band = vhsBand(vScreen.y, uBar.z, t, uScreen.y);
  x = floor((vScreen.x - vhsSlip(vScreen.y, uBar.z, t, band) - uBar.x) / uBar.z);
  live = vhsLive(t, band); line = vhsLine(vScreen.y, uBar.z, t);
  bars = vec4(0.0); inside = 0.0; glow = vec3(0.0);
  float life = abs(x - ${CUTS[0]}.0) < 0.5 || abs(x - ${CUTS[1]}.0) < 0.5 ? -1.0 : x;
  // Lo que curaría: el tramo que sigue a la vida, más claro, respirando despacio
  float extra = clamp(uHeal.x * ${WIDE}.0 - life, 0.0, 1.0) * uHeal.y * (0.8 + 0.2 * sin(t * 4.0));
  vec3 lifeOff = mix(${rgb(BAR_COLORS.lifeOff)}, ${rgb(BAR_COLORS.heal)}, extra);
  float blocks = mod(x, ${BLOCK + 1}.0) > ${BLOCK - 0.5} ? -1.0 : x - floor(x / ${BLOCK + 1}.0);
  float dots = mod(x, 2.0) > 0.5 ? -1.0 : x * 0.5;
  bar(life, uFill.x, uShow.x, uPlace.x, uZap.x, uOff.x, ${TALL[0]}.0, ${WIDE}.0, 1.0, lifeOff, ${rgb(BAR_COLORS.life)});
  bar(blocks, uFill.y, uShow.y, uPlace.y, uZap.y, uOff.y, ${TALL[1]}.0, ${7 * BLOCK}.0, 1.0, ${rgb(BAR_COLORS.staminaOff)}, mix(${rgb(BAR_COLORS.stamina)}, ${rgb(BAR_COLORS.spent)} * (0.88 + 0.12 * sin(t * 5.0)), uSpent));
  bar(x, uFill.z, uShow.z, uPlace.z, uZap.z, uOff.z, ${TALL[2]}.0, ${WIDE}.0, 0.45, ${rgb(BAR_COLORS.fuelOff)}, ${rgb(BAR_COLORS.fuel)});
  bar(dots, uFill.w, uShow.w, uPlace.w, uZap.w, uOff.w, ${TALL[3]}.0, ${WIDE / 2}.0, 0.35, ${rgb(BAR_COLORS.lightOff)}, ${rgb(BAR_COLORS.light)});
  color = inside > 0.5 ? bars : vec4(glow, 0.0);
}
`;

/** Un chispazo: se enciende de golpe y se va apagando a tirones, como un tubo que hace mal contacto */
class Zap {
  light = 0; off = 0;
  private left = 0; private gate = 1; private t = 0;
  /** k = 0..1 */
  hit(k: number) { this.left = Math.max(this.left, Math.min(1, k)); this.gate = 1; this.t = 0.05; }      // (lo primero, un destello entero)
  get on() { return this.left > 0; }
  update(dt: number) {
    this.left = Math.max(0, this.left - dt / BARS.zap);
    if ((this.t -= dt) <= 0) { this.t = 0.025 + Math.random() * 0.04; this.gate = this.gate > 0.5 ? Math.random() * 0.3 : 0.6 + Math.random() * 0.4; }
    const e = this.left * (2 - this.left);
    this.light = e * this.gate * BARS.zapLight; this.off = 0.4 * e * (1 - this.gate) * BARS.zapLight;
  }
}

/** Una de las barras: lo que marca, si está a la vista y a qué altura */
class Bar {
  alpha = 0;
  /** Quiere estar a la vista */
  on = false;
  readonly level = new Spring(1); readonly place = new Spring(0); readonly zap = new Zap();
  private was = 1; private idle = Infinity;

  constructor(readonly tall: number) {}
  /** Ocupa sitio: las de debajo se apartan, y no vuelven hasta que se ha ido casi del todo */
  get here() { return this.on || this.alpha > 0.1; }

  /** Va hacia ese valor. Un bajón de golpe (no lo que se va poco a poco) la hace chispear */
  set(dt: number, value: number) {
    if (this.was - value > 0.03) this.zap.hit(0.4 + (this.was - value) * 3);
    this.was = value;
    this.level.step(dt, value, BARS.smooth);
    // Solo está cuando falta algo: al llenarse aguanta un momento y se va
    this.idle = value < 1 || this.level.value < 0.995 ? 0 : this.idle + dt;
    this.on = this.idle < BARS.linger;
  }
}

export class Bars {
  readonly view = new Container();
  private list = TALL.map((t) => new Bar(t));
  private u = {
    uPatch: { value: new Float32Array(4), type: 'vec4<f32>' as const }, uScreen: { value: new Float32Array(2), type: 'vec2<f32>' as const },
    uBar: { value: new Float32Array(4), type: 'vec4<f32>' as const }, uFill: { value: new Float32Array(4), type: 'vec4<f32>' as const },
    uShow: { value: new Float32Array(4), type: 'vec4<f32>' as const }, uPlace: { value: new Float32Array(4), type: 'vec4<f32>' as const },
    uZap: { value: new Float32Array(4), type: 'vec4<f32>' as const }, uOff: { value: new Float32Array(4), type: 'vec4<f32>' as const },
    uSpent: { value: 0, type: 'f32' as const }, uHeal: { value: new Float32Array(2), type: 'vec2<f32>' as const },
  };
  private group = new UniformGroup(this.u);
  private healTo = new Spring(1); private healK = 0;
  private lifeT = 0; private spent = 0; private x = 0; private y = 0; private lag = 0; private shade = 0;

  constructor() {
    this.view.visible = false;
    const geometry = new Geometry({ attributes: { aPosition: [0, 0, 1, 0, 1, 1, 0, 1] }, indexBuffer: [0, 1, 2, 0, 2, 3] });
    this.view.addChild(new Mesh<Geometry, Shader>({ geometry, shader: Shader.from({ gl: { vertex: PATCH_VERTEX, fragment: BARS_FRAGMENT }, resources: { barU: this.group } }) }));
  }

  /** Le han dado: la vida sale y chispea, aunque baje poco. k = lo fuerte que ha sido */
  struck(k: number) { this.list[0].zap.hit(0.35 + k * 0.5); this.lifeT = BARS.lifeStay; }

  /** food = la vida que daría lo que lleva en la mano (0 = nada); life, fuel, light = lo que queda (0..1); x, y = los pies; dark = lo oscuro que está ahí (0..1): a oscuras cantarían, así que se atenúan */
  update(dt: number, life: number, food: number, stamina: Stamina, fuel: number, light: number, x: number, y: number, dark: number) {
    const { list } = this;
    this.shade += (dark - this.shade) * (1 - Math.exp(-dt / 0.4));
    this.spent += ((stamina.spent ? 1 : 0) - this.spent) * (1 - Math.exp(-dt / 0.15));
    [life, stamina.value, fuel, light].forEach((v, i) => list[i].set(dt, v));
    // (al quitarse, se apaga donde estaba)
    const heals = food > 0 && life < 1, to = Math.min(1, life + food);
    if (heals) { if (this.healK < 0.02) this.healTo.set(to); else this.healTo.step(dt, to, BARS.smooth); }
    this.healK += ((heals ? 1 : 0) - this.healK) * (1 - Math.exp(-dt / 0.09));
    // La vida, como las demás: mientras no esté llena. Y un rato con cada golpe
    if ((this.lifeT -= dt) > 0) list[0].on = true;
    // Cada una va debajo de las más importantes que haya a la vista
    let at = 0;
    for (const b of list) {
      if (b.alpha === 0) b.place.set(at); else b.place.step(dt, at, BARS.slide);
      if (b.here) at += b.tall + 1;
    }
    list.forEach((b, i) => {
      // Para salir espera a que la de debajo le haya hecho sitio
      const room = list.every((o, k) => k <= i || o.alpha === 0 || o.place.value > b.place.value + b.tall + 0.4);
      if (!b.on || room) b.alpha = clamp(b.alpha + (b.on ? dt / (b.zap.on ? 0.05 : 0.12) : -dt / 0.45), 0, 1);
      if (b.alpha > 0) b.zap.update(dt);                       // (el chispazo espera a que se la vea)
    });
    // Pegadas a los pies, menos en los baches del suelo, que los sigue un pelo más suave
    this.lag = clamp((this.lag + this.y - y) * Math.exp(-dt / 0.05), -4, 4);
    this.x = x; this.y = y;
  }

  /** camX, camY = el mundo en el píxel (0, 0) de la pantalla */
  draw(camX: number, camY: number, ppu: number, w: number, h: number, visible: boolean) {
    const { u, list } = this;
    this.view.visible = visible && list.some((b) => b.alpha > 0);
    if (!this.view.visible) return;
    const x = Math.round((this.x - WIDE / 2 - camX) * ppu), y = Math.round((this.y + this.lag + BARS.below - camY) * ppu);
    u.uPatch.value.set([x - M * ppu, y - M * ppu, (WIDE + 2 * M) * ppu, (FULL + 2 * M) * ppu]);
    u.uScreen.value.set([w, h]);
    u.uBar.value.set([x, y, ppu, vhs.t]);
    const o = mix(BARS.opacity[0], BARS.opacity[1], this.shade);
    list.forEach((b, i) => {
      u.uFill.value[i] = clamp(b.level.value, 0, 1); u.uShow.value[i] = b.alpha * o; u.uPlace.value[i] = Math.round(b.place.value * ppu);
      u.uZap.value[i] = b.zap.light; u.uOff.value[i] = b.zap.off;
    });
    this.group.uniforms.uSpent = this.spent; u.uHeal.value.set([this.healTo.value, this.healK]);
  }
}
