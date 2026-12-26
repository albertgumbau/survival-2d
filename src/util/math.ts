// Cuentas pequeñas que usa todo el juego

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** De 0 a 1 arrancando y frenando suave (fuera de ahí se queda en el extremo) */
export const smooth01 = (t: number) => { t = clamp01(t); return t * t * (3 - 2 * t); };
/** Lo mismo, entre a y b */
export const smoothstep = (a: number, b: number, x: number) => smooth01((x - a) / (b - a));
/** Un ángulo, entre -π y π */
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Color 0xRRGGBB → rojo, verde y azul (0..1) */
export const rgb = (hex: number): [number, number, number] => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
