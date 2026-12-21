// Tipos de tile. Se guardan como un número (Uint8), así que caben 256 tipos.
export const Tile = {
  Air: 0,
  Rock: 1,
  Sand: 2,
  Pumice: 3,   // plataforma: se pisa por arriba, se atraviesa desde abajo
} as const;

export type TileId = (typeof Tile)[keyof typeof Tile];
