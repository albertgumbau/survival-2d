import { Filter, GlProgram, UniformGroup, defaultFilterVert } from 'pixi.js';
import { World } from '../world/world';
import { isGround } from '../world/tiles';
import { hash01 as hash } from '../util/random';
import { rgb } from '../util/math';
import { HEADER, MAPS, NOISE, LUMPS, LIGHT_UNIFORMS, LIGHT } from '../render/shaders/common';
import { Palette, TO_PALETTE } from './palette';
import type { BodyState } from '../entities/character/bodyState';
import { JET_HEAT_REACH, JET_HEAT_ANGLE, JET_WATER_PUSH } from '../config';
import {
  POOL_CELL, POOL_SCAN_MARGIN, WATER_COLOR, WATER_DEEP_COLOR, CAVE_POOL_CELL, CAVE_POOL_CHANCE, CAVE_POOL_MIN_DEPTH,
  CAVE_POOL_MAX_DEPTH, MUD_WIDTH,
  WATER_TINT, WATER_TINT_DEPTH, WATER_TINT_MAX, WATER_BAND, WATER_BED_LIGHT, WATER_BED_WIDTH, WATER_DISTORT, WATER_SPRING, WATER_DAMPING, WATER_SPREAD, WATER_SPLASH,
} from '../config';

// Charcos de agua en la superficie. El generador excava cubetas en zonas planas (siempre las mismas para una semilla) y
// aquí se llenan, si el terreno real de alrededor está entero (sin una cueva cerca que corte la cubeta).
// La superficie del agua es una fila de muelles unidos entre sí (como en Rain World): solo se menea, sin simular fluidos.
// Se dibuja con un filtro sobre toda la escena: dentro del agua, lo de detrás se ve distorsionado (como en Terraria),
// teñido de oscuro según la profundidad e iluminado con la misma luz del mapa.

const MAX_POOLS = 6;                 // charcos que se dibujan a la vez
const MAX_COLS = 256;                // columnas de superficie entre todos (se pasan al shader)

interface Pool {
  key: string;
  x0: number; x1: number;            // borde izquierdo y derecho del agua (píxeles de mundo)
  level: number;                     // altura de la superficie en reposo
  depth: number;                     // profundidad máxima
  step: number;                      // separación entre columnas
  over: number;                      // lo que sigue el agua más allá de cada orilla, donde el borde dibujado baja más que el suelo real: izquierda + derecha / 100
  h: Float32Array; v: Float32Array;  // desplazamiento y velocidad de cada columna (+ = hacia abajo)
}



export const waterFragment = (palette: boolean) => HEADER + `
in vec2 vTextureCoord;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
${MAPS}${NOISE}${LUMPS}${LIGHT_UNIFORMS}${LIGHT}
${palette ? TO_PALETTE : 'vec3 toPalette(vec3 c) { return c; }'}   // (el agua, también en los tonos de la paleta)
uniform vec3 uCam;                  // esquina de la vista en el mundo (x, y) y píxeles de pantalla por píxel de mundo
uniform float uTime;
uniform float uPoolCount;
uniform vec4 uPools[${MAX_POOLS}];  // x0, x1, nivel, primera columna
uniform vec4 uPoolsB[${MAX_POOLS}]; // separación de columnas, profundidad, número de columnas, lo que sigue más allá de cada orilla (izquierda + derecha / 100)
uniform vec4 uWave[${MAX_COLS / 4}];
uniform vec3 uWaterColor;
uniform vec3 uDeepColor;
uniform float uDistort;
out vec4 fragColor;

float waveAt(int i) {
  vec4 v = uWave[i / 4];
  int c = i - (i / 4) * 4;
  return c == 0 ? v.x : c == 1 ? v.y : c == 2 ? v.z : v.w;
}
float hash1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// Lo que queda de una luz tras atravesar d píxeles de agua: el agua se come lo cálido (queda gris azulada) y algo de brillo
vec3 throughWater(vec3 c, float d) {
  const vec3 TINT = vec3(${rgb(WATER_TINT).map((v) => v.toFixed(3)).join(', ')});
  float a = ${WATER_TINT_MAX.toFixed(2)} * (1.0 - exp(-max(d, 0.0) / ${WATER_TINT_DEPTH.toFixed(1)}));
  return mix(c, dot(c, vec3(0.299, 0.587, 0.114)) * TINT, a);
}

void main() {
  vec2 sp = vTextureCoord * uInputSize.xy + uOutputFrame.xy;      // píxel de pantalla
  vec2 w = uCam.xy + sp / uCam.z;                                 // punto del mundo
  vec2 px = floor(w) + 0.5;                                       // centro de su píxel de juego (bordes en pixel art)
  vec4 base = texture(uTexture, vTextureCoord);
  // La roca recibe la luz por el punto más cercano de su superficie: si ese punto está bajo el agua, le llega teñida
  float rock = lumpy(occ(px), px);                                // (el borde que se dibuja, no el liso: si no, quedaban huecos entre el agua y su lecho)
  vec2 lit = px;
  if (rock < -3.0) {
    vec2 g = vec2(occ(px + vec2(2.0, 0.0)) - occ(px - vec2(2.0, 0.0)), occ(px + vec2(0.0, 2.0)) - occ(px - vec2(0.0, 2.0)));
    if (rock < -60.0 || dot(g, g) < 1e-6) { fragColor = base; return; }
    lit = px - normalize(g) * rock;
  }
  float surf = 0.0, depthMax = 1.0, shore = 0.0;   // shore = distancia de lado a la orilla
  bool inside = false;
  for (int k = 0; k < ${MAX_POOLS}; k++) {
    if (float(k) >= uPoolCount) break;
    vec4 P = uPools[k], B = uPoolsB[k];
    if (lit.x < P.x - floor(B.w) || lit.x > P.y + fract(B.w) * 100.0) continue;
    float c = max(lit.x - P.x, 0.0) / B.x;
    int i0 = int(floor(c));
    int n = int(B.z);
    float a = waveAt(int(P.w) + min(i0, n - 1)), b = waveAt(int(P.w) + min(i0 + 1, n - 1));
    surf = floor(P.z + mix(a, b, fract(c)) + 0.5);
    depthMax = B.y;
    shore = max(min(px.x - P.x, P.y - px.x), 0.0);
    if (lit.y >= surf && lit.y < P.z + B.y + 6.0) { inside = true; break; }
  }
  if (!inside) { fragColor = base; return; }
  // Solo donde hay aire (el agua no tapa la roca). Entra unos píxeles en el borde (que es barro liso): así llena los
  // huecos del borde del terreno y no queda ninguna rendija con el cielo detrás
  // Filo de luz del lecho: los primeros píxeles de roca bajo el agua, con la luz que llega ahí, ya fría, y el temblor de
  // los reflejos de la superficie. Deja ver la textura de debajo
  float bed = rock < 0.0 ? 1.0 - smoothstep(${(WATER_BED_WIDTH - 1).toFixed(1)}, ${(WATER_BED_WIDTH + 1).toFixed(1)}, -rock) : 0.0;
  if (bed > 0.0 || rock < -3.0) {
    if (rock > -1.0) base.rgb = min(base.rgb, vec3(0.2));      // (el mapa redondea menos de un píxel: aquí podía asomar una mota de cielo)
    // Bajo el agua llega menos luz, y hacia dentro de la roca se apaga antes. Cerca de la orilla cuenta menos agua de la
    // que hay, tanto más cuanto más adentro de la roca: lo gris y lo cálido se juntan poco a poco, sin un corte vertical
    // (y muy adentro ya no se nota: si no, la mancha baja por la roca como una columna, de lados y fondo rectos)
    float dw = (1.0 - smoothstep(16.0, 46.0, -rock + (hash1(floor(px / 3.0)) - 0.5) * 6.0)) * min(lit.y - surf, mix(99.0, shore * 0.5, smoothstep(2.0, 14.0, -rock)));
    dw *= smoothstep(5.0, 14.0, depthMax) * (1.0 - uUnlit);     // (un charquito no oscurece la roca de debajo, y sin luz ninguno: en barro casi negro salían bloques de otro tono)
    float under = smoothstep(0.0, 14.0, dw);
    // En tonos planos (como el resto de la roca): lo claro de cada piedra aguanta un tono más que lo oscuro
    float keep = clamp(dot(base.rgb, vec3(0.299, 0.587, 0.114)) * 3.0, 0.0, 0.99);
    float dark = floor(under * (0.2 + 0.6 * smoothstep(3.0, 26.0, -rock)) * 5.0 + 1.0 - keep) / 5.0;
    vec3 c = throughWater(base.rgb, floor(dw / 5.0 + 1.0 - keep) * 5.0) * (1.0 - dark);
    if (bed > 0.0) {
      float L = dot(skyLight(vec3(0.0, 0.0, 1.0), lmAt(px), true), vec3(0.299, 0.587, 0.114));
      float shimmer = 0.85 + 0.15 * sin(px.x * 0.33 + uTime * 1.3) * sin(px.x * 0.13 - uTime * 0.9 + 2.0);
      c = mix(c, throughWater(vec3(1.0), 99.0) * min(L, 1.0) * shimmer, bed * ${WATER_BED_LIGHT.toFixed(2)} * smoothstep(0.0, 7.0, lit.y - surf));   // casi sin agua encima, casi nada
    }
    fragColor = vec4(toPalette(c), base.a);
    return;
  }
  float d = px.y - surf;                                          // profundidad de este píxel
  // Distorsión (como en Terraria): lo de detrás se ve ondulado, en saltos de píxel de juego
  vec2 off = vec2(sin(px.y * 0.55 + uTime * 2.3) + 0.6 * sin(px.x * 0.21 - uTime * 1.6),
                  0.5 * sin(px.x * 0.37 + uTime * 1.9)) * uDistort * smoothstep(0.0, 3.0, d);
  off = floor(off + 0.5);
  vec4 bg = texture(uTexture, vTextureCoord + off * uCam.z * uInputSize.zw);
  // Luz que llega al agua (cielo, sol, cueva), del mapa de luz
  vec3 light = skyLight(vec3(0.0, 0.0, 1.0), lmAt(px), true);
  // La profundidad, por escalones: fila a fila, la paleta saltaría de un tono a otro y vuelta, en rayas de un píxel
  float ds = (floor(d / ${WATER_BAND.toFixed(1)}) + 0.5) * ${WATER_BAND.toFixed(1)};
  float t = clamp(ds / max(depthMax, 1.0), 0.0, 1.0);
  vec3 water = mix(uWaterColor, uDeepColor, t) * throughWater(light, ds + 6.0);   // su luz también ha pasado por ella
  vec3 col = mix(throughWater(bg.rgb, ds), water, mix(0.45, 0.85, t));
  // La superficie: una línea clara (refleja el cielo), con algún brillo suelto que se mueve
  if (d < 1.0) {
    float glint = step(0.93, hash1(vec2(floor(px.x / 3.0), floor(uTime * 3.0))));
    col = mix(col, light * mix(uWaterColor * 2.2, vec3(1.0), 0.35), 0.6 + 0.4 * glint);
  }
  fragColor = vec4(toPalette(col), 1.0);
}
`;

export class Water {
  readonly filter: Filter;
  private uniforms: UniformGroup;
  private pools = new Map<string, Pool>();
  private scanned = new Set<string>();
  private time = 0;

  constructor(private world: World, private seed: number, palette: Palette | null) {
    this.uniforms = new UniformGroup({
      uCam: { value: new Float32Array(3), type: 'vec3<f32>' },
      uTime: { value: 0, type: 'f32' },
      uPoolCount: { value: 0, type: 'f32' },
      uPools: { value: new Float32Array(MAX_POOLS * 4), type: 'vec4<f32>', size: MAX_POOLS },
      uPoolsB: { value: new Float32Array(MAX_POOLS * 4), type: 'vec4<f32>', size: MAX_POOLS },
      uWave: { value: new Float32Array(MAX_COLS), type: 'vec4<f32>', size: MAX_COLS / 4 },
      uWaterColor: { value: new Float32Array(rgb(WATER_COLOR)), type: 'vec3<f32>' },
      uDeepColor: { value: new Float32Array(rgb(WATER_DEEP_COLOR)), type: 'vec3<f32>' },
      uDistort: { value: WATER_DISTORT, type: 'f32' },
    });
    this.filter = new Filter({
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: waterFragment(!!palette) }),
      resources: {
        water: this.uniforms,
        terrainUniforms: world.shared,
        ...world.maps.resources(),
        ...palette?.resources,
      },
      resolution: 1,
    });
  }

  private solid(x: number, y: number) { return isGround(this.world.terrainTile(x + 0.5, y + 0.5)); }

  /** Altura del suelo real en la columna x, cerca de y0 (null si no hay suelo cerca) */
  private ground(x: number, y0: number): number | null {
    let y = y0 - 40;
    if (this.solid(x, y)) return null;
    for (; y < y0 + 60; y++) if (this.solid(x, y)) return y;
    return null;
  }

  /** Prepara el charco del tramo c (si el generador excavó una cubeta ahí y no hay cuevas que la corten) */
  private scan(c: number) {
    const site = this.world.poolSite(c);
    if (!site) return;
    // El nivel sale del suelo real (el terreno dibujado redondea la superficie 1-2 px): el borde más bajo de los dos lados
    let lipL = Infinity, lipR = Infinity;
    for (let dx = site.half * 0.5; dx <= site.half * 1.6; dx += 1) {
      const gl = this.ground(Math.round(site.center - dx), site.level), gr = this.ground(Math.round(site.center + dx), site.level);
      if (gl === null || gr === null) return;
      lipL = Math.min(lipL, gl); lipR = Math.min(lipR, gr);
    }
    const level = Math.max(lipL, lipR);
    // Donde el suelo real está por debajo del nivel, hay agua
    let x0 = Math.round(site.center), x1 = x0;
    const below = (x: number) => { const g = this.ground(x, level); return g !== null && g > level; };
    if (!below(x0)) return;
    while (x0 > site.center - site.half * 1.6 && below(x0 - 1)) x0--;
    while (x1 < site.center + site.half * 1.6 && below(x1 + 1)) x1++;
    if (below(x0 - 1) || below(x1 + 1) || x1 - x0 < 10) return;      // se saldría por un lado (o es un charquito de nada)
    // Sin cuevas cerca: alrededor, el suelo real es la superficie y debajo hay roca maciza
    let deepest = level;
    for (let x = x0 - 24; x <= x1 + 24; x += 2) {
      const g = this.ground(x, level);
      if (g === null) return;                                         // techo encima (una cueva que sale a la superficie)
      for (let d = 1; d <= 20; d += 3) if (!this.solid(x, g + d)) return;   // roca maciza debajo (sin cueva)
      deepest = Math.max(deepest, g);
    }
    this.add('s' + c, x0, x1, level, deepest - level);
  }

  /** ¿Es agua ese punto? */
  covers(x: number, y: number) { for (const p of this.pools.values()) if (x > p.x0 && x < p.x1 && y > p.level && y < p.level + p.depth + 4) return true; return false; }

  private add(key: string, x0: number, x1: number, level: number, depth: number) {
    for (const q of this.pools.values()) if (Math.abs(q.level - level) < 4 && q.x0 <= x1 && q.x1 >= x0) return;   // ya está (otra celda la encontró)
    const step = Math.max(2, Math.ceil((x1 - x0) / 60));
    const n = Math.floor((x1 - x0) / step) + 2;
    // Mientras el suelo quede justo por encima del nivel (o, en una pared, lo que ondula). Si vuelve a bajar, ahí se acaba: colgaría en el aire
    const past = (x: number, d: number) => { let k = 0; while (k < 16 && this.solid(x + d * (k + 1), level) && (k < 4 || !this.solid(x + d * (k + 1), level - 5))) k++; return k; };
    this.pools.set(key, { key, x0, x1, level, depth, step, over: past(x0, -1) + past(x1, 1) / 100, h: new Float32Array(n), v: new Float32Array(n) });
  }

  /** Un paso por el suelo de una cueva: la altura del suelo en x+dir, o 'wall' (sube de golpe) o 'drop' (cae de golpe) */
  private stepFloor(x: number, g: number, dir: number): number | 'wall' | 'drop' {
    const nx = x + dir;
    if (this.solid(nx, g - 1)) {
      let y = g - 1;
      while (this.solid(nx, y - 1) && g - y < 8) y--;
      return this.solid(nx, y - 1) ? 'wall' : y;
    }
    let y = g;
    while (!this.solid(nx, y) && y - g < 8) y++;
    return this.solid(nx, y) ? y : 'drop';
  }

  /** Charca subterránea de la celda (cx, cy): se busca una hondonada en el suelo de la cueva y se llena */
  private scanCave(cx: number, cy: number) {
    const C = CAVE_POOL_CELL, r = (k: number) => hash(this.seed * 7919 + k, cx * 92821 + cy * 68917);
    if (r(1) > CAVE_POOL_CHANCE) return;
    for (let a = 0; a < 8; a++) {
      const sx = Math.floor(cx * C + r(10 + a) * C), sy = Math.floor(cy * C + r(20 + a) * C);
      if (this.solid(sx, sy)) continue;
      let g = sy;
      while (!this.solid(sx, g) && g < sy + 90) g++;
      if (!this.solid(sx, g)) continue;
      // Bajar por el suelo hasta lo más hondo
      let x = sx;
      for (let i = 0; i < 300; i++) {
        const L = this.stepFloor(x, g, -1), R = this.stepFloor(x, g, 1);
        const l = typeof L === 'number' ? L : -1e9, rr = typeof R === 'number' ? R : -1e9;
        if (L === 'drop' || R === 'drop') { x = NaN; break; }
        if (l > g && l >= rr) { x--; g = l; } else if (rr > g) { x++; g = rr; } else break;
      }
      if (Number.isNaN(x)) continue;
      // El borde de cada lado: subiendo por el suelo hasta que vuelve a bajar (una pared sube del todo: contiene)
      const lip = (dir: number) => {
        let top = g, gx = x, gy = g;
        for (let d = 0; d < 140; d++) {
          const s = this.stepFloor(gx, gy, dir);
          if (s === 'wall') return -1e9;
          if (s === 'drop') return top;
          gx += dir; gy = s;
          if (gy < top) top = gy; else if (gy > top + 1) return top;
        }
        return top;
      };
      const level = Math.max(lip(-1), lip(1), g - CAVE_POOL_MAX_DEPTH);
      if (g - level < 3) continue;
      // Hasta dónde llega el agua. Debajo tiene que haber roca (si no, se saldría a otra cueva)
      const col = (xx: number) => {
        if (this.solid(xx, level)) return level;
        for (let y = level; y < level + CAVE_POOL_MAX_DEPTH + 12; y++) if (this.solid(xx, y)) return y;
        return null;
      };
      let x0 = x, x1 = x, ok = true, deepest = level;
      const check = (xx: number) => {
        const gg = col(xx);
        if (gg === null) { ok = false; return false; }
        if (gg <= level) return false;
        if (this.solid(xx, level - 2) || this.solid(xx, level - 5)) ok = false;        // techo demasiado bajo
        let roof = false;                                                             // y techo tiene que haber: es agua de cueva, no de la superficie
        for (let y = level - 6; y > level - 260 && !roof; y -= 3) roof = this.solid(xx, y);
        if (!roof) ok = false;
        if (!this.solid(xx, gg + 3) || !this.solid(xx, gg + 7)) ok = false;            // suelo fino: debajo hay hueco
        deepest = Math.max(deepest, gg);
        return true;
      };
      check(x);
      while (ok && x0 > x - 150 && check(x0 - 1)) x0--;
      while (ok && x1 < x + 150 && check(x1 + 1)) x1++;
      if (!ok || x1 - x0 < 8 || x0 <= x - 150 || x1 >= x + 150) continue;
      this.add(`c${cx},${cy}`, x0, x1, level, deepest - level);
      return;
    }
  }

  /** Charcos cerca de un punto (para el barro de sus bordes): x0, x1, nivel, fondo */
  near(cx: number, cy: number, max: number): number[][] {
    return [...this.pools.values()]
      .map((q) => [q.x0, q.x1, q.level, q.level + q.depth, Math.abs((q.x0 + q.x1) / 2 - cx) + Math.abs(q.level - cy)])
      .sort((a, b) => a[4] - b[4]).slice(0, max);
  }

  /** El chorro del jetpack: boquilla, dirección y fuerza (0 = apagado). Lo pone el juego cada fotograma */
  jet = { x: 0, y: 0, dx: 0, dy: 1, power: 0 };

  update(dt: number, viewX: number, viewY: number, viewW: number, viewH: number, camX: number, camY: number, ppu: number, p: BodyState) {
    dt = Math.min(dt, 1 / 30);
    this.time += dt;
    // Buscar charcos en lo que se ve (cada tramo una vez, cuando ya está generado)
    const s0 = Math.floor((viewX - POOL_SCAN_MARGIN) / POOL_CELL), s1 = Math.floor((viewX + viewW + POOL_SCAN_MARGIN) / POOL_CELL);
    for (let s = s0; s <= s1; s++) {
      if (this.scanned.has('s' + s) || !this.world.knows(s * POOL_CELL)) continue;
      const site = this.world.poolSite(s);
      if (!site) { this.scanned.add('s' + s); continue; }
      const a = site.center - site.half - 40, b = site.center + site.half + 40;
      if (!this.world.isLoaded(a, site.level - 50) || !this.world.isLoaded(b, site.level - 50) ||
          !this.world.isLoaded(a, site.level + 70) || !this.world.isLoaded(b, site.level + 70)) continue;
      this.scanned.add('s' + s);
      this.scan(s);
    }
    // Charcas de las cuevas
    const C = CAVE_POOL_CELL, M = POOL_SCAN_MARGIN;
    for (let cy = Math.floor((viewY - M) / C); cy <= Math.floor((viewY + viewH + M) / C); cy++) {
      for (let cx = Math.floor((viewX - M) / C); cx <= Math.floor((viewX + viewW + M) / C); cx++) {
        const key = `c${cx},${cy}`;
        if (this.scanned.has(key)) continue;
        const x0 = cx * C, y0 = cy * C;
        if (!this.world.knows(x0)) continue;
        if (y0 < this.world.surfaceHeight(x0 + C / 2) + CAVE_POOL_MIN_DEPTH) { this.scanned.add(key); continue; }
        if (!this.world.isLoaded(x0 - 80, y0 - 20) || !this.world.isLoaded(x0 + C + 80, y0 - 20) ||
            !this.world.isLoaded(x0 - 80, y0 + C + 100) || !this.world.isLoaded(x0 + C + 80, y0 + C + 100)) continue;
        this.scanned.add(key);
        this.scanCave(cx, cy);
      }
    }
    for (const [k, pool] of this.pools) {
      if (pool.x1 < viewX - M * 3 || pool.x0 > viewX + viewW + M * 3 || pool.level < viewY - M * 3 || pool.level > viewY + viewH + M * 3) {
        this.pools.delete(k);
        this.scanned.delete(k);
      }
    }
    for (const k of this.scanned) {      // celdas lejanas: se olvidan (al volver se buscan otra vez, con el mismo resultado)
      if (k[0] !== 'c' || this.pools.has(k)) continue;
      const [cx, cy] = k.slice(1).split(',').map(Number);
      if (Math.abs(cx * C - viewX) > M * 6 || Math.abs(cy * C - viewY) > M * 6) this.scanned.delete(k);
    }

    // Física: cada columna es un muelle hacia el reposo, unido a sus vecinas (la onda se propaga y se apaga)
    for (const pool of this.pools.values()) {
      const { h, v } = pool, n = h.length;
      // El personaje: al estar en el agua la mueve al andar, y al caer dentro la hunde
      if (p.x > pool.x0 - 4 && p.x < pool.x1 + 4 && p.y > pool.level - 2 && p.y < pool.level + pool.depth + 30) {
        const c = (p.x - pool.x0) / pool.step;
        for (let i = 0; i < n; i++) {
          const fall = Math.max(0, 1 - Math.abs(i - c) * pool.step / 8);
          if (fall <= 0) continue;
          v[i] += (Math.abs(p.vx) * 0.6 + Math.max(0, p.vy) * 0.25) * WATER_SPLASH * fall * dt * 60 * 0.05;
          // delante del personaje el agua se levanta y detrás se hunde (la ola que empuja)
          const side = Math.sign((i - c) * Math.sign(p.vx || 0));
          v[i] -= side * Math.abs(p.vx) * WATER_SPLASH * fall * dt * 0.6;
        }
      }
      // Jetpack: si el chorro llega a la superficie, la empuja hacia abajo bajo el cono (con temblor); las ondas salen solas
      const J = this.jet;
      if (J.power > 0.01 && J.dy > 0.2 && J.y < pool.level) {
        const dist = (pool.level - J.y) / J.dy;
        const cx = J.x + J.dx * dist;
        if (dist < JET_HEAT_REACH && cx > pool.x0 - 10 && cx < pool.x1 + 10) {
          const rad = 3 + dist * Math.tan(JET_HEAT_ANGLE);
          const str = J.power * Math.min(1, (JET_HEAT_REACH - dist) / 30) * JET_WATER_PUSH;   // fuerte hasta casi el final del alcance
          for (let i = 1; i < n - 1; i++) {
            const e = Math.abs(pool.x0 + i * pool.step - cx) / rad;
            if (e >= 1) continue;
            const fall = (1 - e * e) * (1 - e * e);
            v[i] -= str * fall * (0.6 + 0.4 * Math.sin(this.time * 23 + i * 1.7)) * dt;
          }
        }
      }
      // Viento: un temblor suave siempre
      for (let i = 0; i < n; i++) v[i] += Math.sin(this.time * 2.1 + (pool.x0 + i * pool.step) * 0.15) * 0.8 * dt;
      for (let it = 0; it < 2; it++) {
        const sdt = dt / 2;
        for (let i = 0; i < n; i++) {
          const l = h[Math.max(0, i - 1)], r = h[Math.min(n - 1, i + 1)];
          v[i] += (-WATER_SPRING * h[i] - WATER_DAMPING * v[i] + WATER_SPREAD * (l + r - 2 * h[i])) * sdt;
        }
        for (let i = 0; i < n; i++) h[i] = Math.max(-3, Math.min(3, h[i] + v[i] * sdt));
      }
      // Los bordes quedan quietos (el agua toca la orilla)
      h[0] = h[n - 1] = 0;
    }

    // Al shader: los charcos más cercanos a la vista
    const u = this.uniforms.uniforms as any;
    const visible = [...this.pools.values()]
      .filter((pl) => pl.x1 > viewX - 10 && pl.x0 < viewX + viewW + 10 && pl.level > viewY - 20 && pl.level < viewY + viewH + 20)
      .slice(0, MAX_POOLS);
    let col = 0, count = 0;
    for (const pl of visible) {
      const n = pl.h.length;
      if (col + n > MAX_COLS) break;
      (u.uPools as Float32Array).set([pl.x0, pl.x1, pl.level, col], count * 4);
      (u.uPoolsB as Float32Array).set([pl.step, pl.depth, n, pl.over], count * 4);
      (u.uWave as Float32Array).set(pl.h, col);
      col += n; count++;
    }
    u.uPoolCount = count;
    // Al terreno: los charcos cercanos, para pintar el barro de sus bordes
    const mud = this.near(viewX + viewW / 2, viewY + viewH / 2, 8);
    const su = this.world.shared.uniforms as any;
    for (let i = 0; i < mud.length; i++) (su.uMudPools as Float32Array).set(mud[i].slice(0, 4), i * 4);
    su.uMudCount = mud.length;
    su.uMudWidth = MUD_WIDTH;
    u.uTime = this.time;
    (u.uCam as Float32Array).set([camX, camY, ppu]);
    this.filter.enabled = count > 0;
  }
}
