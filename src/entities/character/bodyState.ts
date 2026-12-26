/** Lo que el cuerpo físico (player.ts) cuenta a quien lo dibuja o lo nota */
export interface BodyState {
  x: number; y: number;                      // y = suelo bajo los pies
  vx: number; vy: number;
  onGround: boolean;
  facing: number;                            // 1 = derecha, -1 = izquierda
  crouch?: number;                           // 0 = de pie, 1 = agachado
  shift?: number;                            // lo que se han movido los pies por encogerse y estirarse en el aire, en total
  run?: boolean;                             // quiere correr
  tired?: boolean;                           // sin aliento: doblado, con los brazos colgando
  stumble?: number;                          // tropiezo: 0 = nada, 1 = a tope
  jet?: number;                              // jetpack encendido (0 / 1)
  jetX?: number;                             // hacia qué lado empuja (-1, 0, 1)
  pitch: number;                             // inclinación real del cuerpo
  fight?: number;                            // cayendo: cuánto pelea por mantener el equilibrio (0..1)...
  steer?: number;                            // ...y hacia qué lado intenta girar el cuerpo (-1..1)
  wild?: number;                             // cayendo sin control: 0 = nada, 1 = del todo
  load?: number;                             // cogiendo impulso para saltar (0..1)
  spin?: number;                             // y lo rápido que gira
  pin?: boolean;                             // tumbado con alguien encima (under.ts)...
  ask?: { x: number; up: boolean; down: boolean };   // ...y lo que pide con las teclas
  plea?: number;                             // tumbado: hacia qué lado pide moverse
  scramble?: boolean;                        // levantándose deprisa, porque lo pide (scramble.ts)
  knock?: { id: number; t: number; vx: number; vy: number; hit?: number } | null;   // tumbado por una caída: ragdoll
}
