import { TARGET_GAME_HEIGHT, PIXEL_SCALE, TOUCH_MIN_WIDTH } from '../config';
import { isTouch } from './touch';

export interface ScreenSize {
  canvasW: number; // tamaño del lienzo en píxeles reales de la pantalla
  canvasH: number;
  cssW: number;    // y en píxeles de la página
  cssH: number;
  scale: number;   // píxeles de pantalla por cada píxel de juego (siempre entero)
  gameW: number;   // tamaño de la vista en píxeles de juego
  gameH: number;
}

// Mide la ventana en píxeles reales (teniendo en cuenta el escalado de Windows)
// y elige un tamaño de pixel entero.
export function measureScreen(): ScreenSize {
  const dpr = window.devicePixelRatio || 1;
  const canvasW = Math.max(1, Math.round(window.innerWidth * dpr));
  const canvasH = Math.max(1, Math.round(window.innerHeight * dpr));
  const tall = Math.round(canvasH / TARGET_GAME_HEIGHT);
  const scale = PIXEL_SCALE > 0
    ? Math.round(PIXEL_SCALE)
    : Math.max(1, isTouch() ? Math.min(tall, Math.floor(canvasW / TOUCH_MIN_WIDTH)) : tall);
  return {
    canvasW,
    canvasH,
    cssW: window.innerWidth,
    cssH: window.innerHeight,
    scale,
    gameW: Math.ceil(canvasW / scale),
    gameH: Math.ceil(canvasH / scale),
  };
}
