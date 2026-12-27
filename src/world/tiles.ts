// Tipos de tile. Se guardan como un número (Uint8), así que caben 256 tipos.
// Qué hace cada uno está en una sola tabla (TILE_INFO): nada de comprobar tipos sueltos por el código.
export const Tile = {
  Air: 0,
  Rock: 1,
  Sand: 2,
  Slab: 3,   // losa de los badlands: mitad tile, mitad fondo (ver abajo)
  Concrete: 4,   // paredes y suelos de los edificios
  Metal: 5,  // escaleras de los edificios: como las losas
  Plank: 7,  // suelos finos de las casas: como las losas, pero sin piedra que los acompañe (entities/house)
  Grate: 6,  // rejillas de los suelos de los edificios sobre las escaleras: como las losas, pero aparte del escalón
} as const;

export type TileId = (typeof Tile)[keyof typeof Tile];

interface TileInfo {
  /** Choca por todos lados (el cuerpo no puede entrar) */
  solid: boolean;
  /** Se pisa solo por su cara de arriba: se atraviesa desde abajo y de lado, y con S se baja */
  platform: boolean;
  /** Tapa la luz (sol, linterna, luces): hace sombra */
  blocksLight: boolean;
}

// Las losas son un híbrido: se pisan como un tile, pero para la luz y el dibujo son fondo (no tapan la linterna ni los
// haces de sol, y los sprites se ven por delante)
const TILE_INFO: Record<TileId, TileInfo> = {
  [Tile.Air]: { solid: false, platform: false, blocksLight: false },
  [Tile.Rock]: { solid: true, platform: false, blocksLight: true },
  [Tile.Sand]: { solid: true, platform: false, blocksLight: true },
  [Tile.Slab]: { solid: false, platform: true, blocksLight: false },
  [Tile.Concrete]: { solid: true, platform: false, blocksLight: true },
  [Tile.Plank]: { solid: false, platform: true, blocksLight: false },
  [Tile.Metal]: { solid: false, platform: true, blocksLight: false },
  [Tile.Grate]: { solid: false, platform: true, blocksLight: false },
};

const info = (t: number) => TILE_INFO[t as TileId] ?? TILE_INFO[Tile.Rock];
/** Choca por todos lados */
export const isSolid = (t: number) => info(t).solid;
/** Plataforma (solo su cara de arriba) */
export const isPlatform = (t: number) => info(t).platform;
/** Se puede apoyar algo encima (pies, bichos, polvo, agua): sólido o plataforma */
export const isGround = (t: number) => info(t).solid || info(t).platform;
/** Hace sombra */
export const blocksLight = (t: number) => info(t).blocksLight;
