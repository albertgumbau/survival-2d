import { GlProgram, GlProgramData, Renderer, WebGLRenderer, defaultFilterVert, generateProgram } from 'pixi.js';
import { PALETTE_COLORS } from '../config';
import { HEAT_FRAGMENT } from '../fx/heat';
import { PALETTE_FRAGMENT } from '../fx/palette';
import { SMOKE_FRAGMENT } from '../fx/smokeView';
import { BARS_FRAGMENT } from '../fx/bars';
import { MONITOR_FRAGMENT } from '../fx/monitor';
import { ART_FRAGMENT } from '../fx/vhsArt';
import { waterFragment } from '../fx/water';
import { PATCH_VERTEX } from './patch';
import { COPY_FRAGMENT, DIRECT_FRAGMENT, FORMATION_FRAGMENT, GATHER_FRAGMENT, LIGHTMAP_FRAGMENT, POINT_SHADOW_FRAGMENT, SHAFT_MAP_FRAGMENT } from './shaders/lightmaps';
import { SHAFT_FRAGMENT } from './shaders/shaft';
import { SPRITE_LIGHT_FRAGMENT } from './shaders/sprite';
import { FLESH_FRAGMENT } from './shaders/flesh';
import { SMOKE_LIGHT_FRAGMENT } from './shaders/smoke';
import { HOUSE_FRAGMENT } from './shaders/house';
import { OCC_FRAGMENT, TERRAIN_FRAGMENT, TERRAIN_RUIN_FRAGMENT, TERRAIN_VERTEX } from './shaders/terrain';

// La primera vez que se abre el juego, la gráfica tarda segundos en compilar los shaders (luego el navegador los guarda). Pixi
// los pide de uno en uno al dibujar y se queda esperando: el navegador entero se congelaba. Aquí se piden todos a la vez al
// arrancar, sin esperar, y se le dan a Pixi ya hechos. Un shader que falte en la lista funciona igual, pero da el parón.
// Los hace casi de uno en uno y en este orden: primero lo de la primera imagen (es lo que se espera al cargar) y al final los
// de LATER, que se acaban con el juego ya en marcha.
const PROGRAMS: [string, string[]][] = [
  [TERRAIN_VERTEX, [TERRAIN_FRAGMENT, OCC_FRAGMENT, DIRECT_FRAGMENT, GATHER_FRAGMENT, LIGHTMAP_FRAGMENT, COPY_FRAGMENT, POINT_SHADOW_FRAGMENT, FORMATION_FRAGMENT, SHAFT_MAP_FRAGMENT]],
  [defaultFilterVert, [SPRITE_LIGHT_FRAGMENT, SHAFT_FRAGMENT, waterFragment(PALETTE_COLORS > 0), ...(PALETTE_COLORS > 0 ? [PALETTE_FRAGMENT] : [])]],
  [PATCH_VERTEX, [ART_FRAGMENT, SMOKE_FRAGMENT, HEAT_FRAGMENT]],
];
/** Ruinas, barras, humo, casas y nidos, y ghouls: al empezar no hacen falta (salvo con una casa, un nido o una ruina cerca: main.ts) */
const LATER: [string, string[]][] = [[TERRAIN_VERTEX, [TERRAIN_RUIN_FRAGMENT]], [PATCH_VERTEX, [BARS_FRAGMENT, MONITOR_FRAGMENT]], [defaultFilterVert, [SMOKE_LIGHT_FRAGMENT, HOUSE_FRAGMENT, FLESH_FRAGMENT]]];

/** El de Pixi para mallas (raíces y props que se doblan): lo hacía al dibujar la primera, y daba un tirón de 150 ms. Tiene que ser el suyo
 *  (a cada copia le pone otro nombre), y lo guarda en privado: si algún día no está ahí, vuelve el tirón y nada más */
const pixiMesh = (renderer: Renderer) => (renderer.renderPipes as unknown as { mesh?: { _adaptor?: { _shader?: { glProgram?: GlProgram } } } }).mesh?._adaptor?._shader?.glProgram;

/** Deja respirar al navegador. (Un mensaje y no un setTimeout: esos, con la pestaña detrás, van a uno por segundo) */
export const breathe = () => new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

/** Pide lo de la primera imagen (first = ya está). later() pide lo demás y avisa cuando está todo: a la vez, lo uno retrasa a lo otro */
export function warmShaders(renderer: Renderer) {
  const mesh = pixiMesh(renderer), first = warm(renderer, PROGRAMS, mesh ? [mesh] : []);
  let rest: Promise<void> | null = null;
  return { first, later: () => Promise.all([first, rest ??= warm(renderer, LATER)]).then(() => {}) };
}

async function warm(renderer: Renderer, programs: [string, string[]][], made: GlProgram[] = []) {
  const { gl, shader } = renderer as WebGLRenderer;
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  if (!ext) return;                                          // sin esto no se puede saber si han acabado: los compila Pixi
  // (los mismos que usará quien los dibuje: Pixi los guarda por su texto)
  const jobs = [...programs.flatMap(([vertex, frags]) => frags.map((fragment) => GlProgram.from({ vertex, fragment }))), ...made].map((program) => {
    const made = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, program.vertex], [gl.FRAGMENT_SHADER, program.fragment]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src!);
      gl.compileShader(s);
      gl.attachShader(made, s);
    }
    gl.linkProgram(made);
    return { program, made };
  });
  const cache = (shader as unknown as { _programDataHash: Record<string, GlProgramData> })._programDataHash;
  while (jobs.length) {
    const i = jobs.findIndex((j) => gl.isContextLost() || gl.getProgramParameter(j.made, ext.COMPLETION_STATUS_KHR));
    if (i < 0) { await new Promise((r) => setTimeout(r, 15)); continue; }
    const { program, made } = jobs.splice(i, 1)[0];
    if (cache[program._key]) { gl.deleteProgram(made); continue; }     // ya ha hecho falta y lo ha compilado Pixi
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) continue;     // que lo intente Pixi, que explica el error
    // Pixi prepara lo suyo como siempre, pero con el programa ya compilado en vez de compilar otro
    const ready: Record<string, unknown> = { createProgram: () => made };
    for (const f of ['createShader', 'shaderSource', 'compileShader', 'attachShader', 'linkProgram', 'deleteShader']) ready[f] = () => null;
    cache[program._key] = generateProgram(new Proxy(gl, {
      get: (t, k) => { const v = ready[k as string] ?? Reflect.get(t, k, t); return typeof v === 'function' && !(k in ready) ? v.bind(t) : v; },
    }), program);
    for (const s of gl.getAttachedShaders(made) ?? []) gl.deleteShader(s);
    await breathe();
  }
}
