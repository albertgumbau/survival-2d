import { rgb } from '../../util/math';
import { FIELD_SIZE } from '../../world/gen/field';
import {
  GEN_STEP, ROCK_COLOR, CAVE_BACKGROUND_COLOR, SAND_GRIT, SAND_GRIT_CLUMP, SHADOW_SOFT, CAVE_WALL_TEXTURE, CAVE_WALL_BRIGHTNESS, FLASH_RANGE, FLASH_ANGLE, FLASH_SOFT,
  FLASH_FRINGE, FLASH_COLOR, FLASH_EDGE_COLOR, FLASH_SPOT_BRIGHTNESS, FLASH_BEAM_AIR, FLASH_SPILL, FLASH_SPILL_ANGLE, EDGE_ROUGHNESS, EDGE_ROUGHNESS_FREQUENCY,
  DIRT_ROUGHNESS, DIRT_GRAIN_CLUMP, MOSS_DEPTH, MOSS_GLOW, GRASS_DEPTH, GRASS_AMOUNT, ROCK_LIGHT_DEPTH, ROCK_DEEP_LIGHT, ROCK_FADE_TAIL, ROCK_FADE_DITHER, ROCK_FADE_STONES,
  ROCK_FADE_NOTCH, EDGE_STONE_DEPTH, EDGE_STONE_CUT, CAVE_WALL_SHADOW, CAVE_WALL_SHADOW_WIDTH, EDGE_BEVEL, EDGE_BEVEL_STRENGTH, TEXTURE_NORMAL_STRENGTH, LIGHT_STEPS,
} from '../../config';

// Lo que sale de la configuración y no cambia jugando va en los shaders como constante, no como uniform. El dibujo es el mismo, pero la
// gráfica quita al compilar todo lo que con esos valores no hace falta: tarda la mitad (era casi toda la espera la primera vez que se abre el juego).

const rad = (deg: number) => (deg * Math.PI) / 180;

const FIXED: Record<string, number | readonly number[]> = {
  uRock: rgb(ROCK_COLOR),
  uCave: rgb(CAVE_BACKGROUND_COLOR),
  uCaveTex: CAVE_WALL_TEXTURE,
  uCaveTexBright: CAVE_WALL_BRIGHTNESS,
  uRough: EDGE_ROUGHNESS,
  uRoughFreq: EDGE_ROUGHNESS_FREQUENCY,
  uDirtRough: DIRT_ROUGHNESS,
  uMossDepth: MOSS_DEPTH,
  uMossGlow: MOSS_GLOW,
  uGrassDepth: GRASS_DEPTH,
  uGrassAmount: GRASS_AMOUNT,
  uDirtClump: DIRT_GRAIN_CLUMP,
  uWorldPerUV: FIELD_SIZE * GEN_STEP,
  uRockDepth: ROCK_LIGHT_DEPTH,
  uRockDeep: ROCK_DEEP_LIGHT,
  uRockTail: ROCK_FADE_TAIL,
  uRockDither: ROCK_FADE_DITHER,
  uRockStones: ROCK_FADE_STONES,
  uRockNotch: ROCK_FADE_NOTCH,
  uSandGrit: SAND_GRIT,
  uShadowSoft: SHADOW_SOFT,
  uFlashSpot: [FLASH_SPOT_BRIGHTNESS, FLASH_BEAM_AIR, FLASH_SPILL, rad(FLASH_SPILL_ANGLE)],
  uFlashCone: [FLASH_RANGE, rad(FLASH_ANGLE), rad(FLASH_SOFT), rad(FLASH_FRINGE)],
  uFlashColor: rgb(FLASH_COLOR),
  uFlashEdge: rgb(FLASH_EDGE_COLOR),
  uSandClump: SAND_GRIT_CLUMP,
  uChipDepth: EDGE_STONE_DEPTH,
  uChipCut: EDGE_STONE_CUT,
  uCaveShadow: CAVE_WALL_SHADOW,
  uCaveShadowWidth: CAVE_WALL_SHADOW_WIDTH,
  uBevel: EDGE_BEVEL,
  uBevelStrength: EDGE_BEVEL_STRENGTH,
  uTexNormal: TEXTURE_NORMAL_STRENGTH,
  uSteps: LIGHT_STEPS,
};

const num = (v: number) => { const s = String(v); return /[.e]/.test(s) ? s : s + '.0'; };
const lit = (v: number | readonly number[]) => (typeof v === 'number' ? num(v) : `vec${v.length}(${v.map(num).join(', ')})`);

/** Cambia por constantes los uniforms de `values` que declare el shader */
export const bake = (src: string, values: Record<string, number | readonly number[]> = FIXED) =>
  src.replace(/uniform (\w+) (\w+);/g, (all, type, name) => (name in values ? `const ${type} ${name} = ${lit(values[name])};` : all));
