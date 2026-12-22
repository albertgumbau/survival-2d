# Arquitectura

```
src/
  main.ts            arranque, bucle, entrada, cámara, linterna, orden de capas
  config.ts          todos los valores ajustables (comentados)
  core/              camera, screen (tamaño y escala), spring
  util/random.ts     hashes y ruido comunes (gpuHash / gpuNoise = los del GLSL)
  world/
    world.ts         chunks, uniforms compartidos (shared), mapas de luz, raycast
    chunk.ts         mallas de un chunk (terreno + su parte del mapa de obstáculos)
    tiles.ts         Tile y sus propiedades (solid, platform, blocksLight)
    gen/             generador: field (constantes y limpieza), surface, caves, badlands, generator
  render/
    lighting.ts      la luz: cielo, luz principal (sol/luna, `day`), luces puntuales
    lightMaps.ts     mapas por fotograma: occ, lm, lm2/lm3, fm
    spriteLayers.ts  capas de sprites con material (player, rock, plant, matte, glow, critter)
    rotsprite.ts
    shaders/
      common.ts      biblioteca GLSL: lectura de mapas, ruido, luz, sombras, linterna, borde del terreno
      terrain.ts     terreno + OCC_FRAGMENT
      lightmaps.ts   mapa de luz, sombras de luces, mapa de formación
      sprite.ts      luz de los sprites
      shaft.ts       haces de luz (godrays)
  entities/          player, character, critters, props
  fx/                water, heat, dust
  dev/animProbe.ts   solo en desarrollo
deprecated/          código desactivado guardado "por si acaso" (deprecated.md) y sus assets
```

## Luz: una sola lógica

Todos los shaders leen el mundo y la luz con las mismas funciones (`shaders/common.ts`). Lo caro se calcula una vez por
fotograma en `LightMaps`, en este orden:

| mapa | qué guarda | quién lo pinta |
|---|---|---|
| occ | r = distancia a lo que tapa la luz, g = profundidad bajo la superficie, b = arena, a = pared de fondo de los badlands (0..0.5) y sus huecos (0.55), 1 = aire | cada chunk (OCC_FRAGMENT) |
| ld  | rejilla de 8 px: r = llega la luz principal, g = luz de la linterna | DIRECT_FRAGMENT |
| gi  | la misma rejilla: luz indirecta, r = del cielo y el sol, g = de la linterna, a = celda de aire | GATHER_FRAGMENT |
| lm  | r = llega la luz principal, g = cielo con sus rebotes (0..2), b = llega la linterna, a = su luz indirecta | LIGHTMAP_FRAGMENT |
| lm2, lm3 | sombra de las luces puntuales 0-3 y 4-7 | POINT_SHADOW_FRAGMENT |
| fm  | r = hueco de la pared de fondo, g = luz dentro de esa roca, b = sombra que echa | FORMATION_FRAGMENT (solo con badlands) |
| sh  | r = haz en el aire de los arcos, g = luz de todos sobre la pared del fondo, b = haz en el aire de las bocas de cueva (lo pinta el terreno, desde el borde) | SHAFT_MAP_FRAGMENT |

- **Luz indirecta** (`gi`): cada celda mira en `GI_RAYS` direcciones por `occ`. Si sale al aire libre ve el cielo; si da en
  una pared, ve la luz que devuelve (la directa y la indirecta de la pasada anterior: un rebote por pasada). De camino
  suma lo que dispersa el aire iluminado. Sin azar (quieta si la escena está quieta), un fotograma sí y otro no. `lm` la
  lee sin cruzar paredes (`giAt`) y la comprime sin tope seco (`skyCurve`: un tope la dejaría sin dirección, plana).
  Para que no parpadee al andar: `ld`, `gi` y `lm` van a 16 bits y lo que se lee de la rejilla se apaga antes de su borde
  (`gridFade`), porque el borde se mueve con la cámara.
- **Relieve de la indirecta** (`indirectRelief`, terreno): entra desde donde hay más luz. Bajo la superficie, si llega igual por
  todos lados, entra desde arriba.
- **Tonos** (`terrainTone`): el mismo corte para roca, arena, concreto, metal y fondo; al apagarse se van antes las juntas.
  El primer tono se parte en `LIGHT_DARK_STEPS` (pocos: con 5 la roca quedaba en degradado, borrosa). Todo lo que multiplica
  después (manchas, mojado, bandas, polvo) va también en tonos planos, con el corte siguiendo las piedras (`stone`).
- **Terreno y fondo** (`EDGE_RIM`, `BACK_*`): sin contorno; el fondo lleva la sombra que
  este le echa, es más frío y con menos relieve, y nunca es de arena. El terreno tiene un filo de luz en el borde y manchas
  grandes de tono (`ROCK_VARIATION`).
- **Orilla mojada**: no hay textura de barro; la tierra o la arena se oscurece hacia el agua (`Edge.wet`, `WET_DARK`).
- **Hierba**: solo en el borde de la superficie (profundidad ≈ distancia al borde) y fuera del agua real de los charcos
  (`uMudPools`): la textura con `dryLand`, las matas con `underWater` (props.ts).
- **Arena y tierra** (`terrainEdge`, `groundAlb`): la arena entra en lenguas y rellena antes las juntas (`uNormal.b`); cerca
  del borde los dos colores se acercan.
- **Agua** (`fx/water.ts`): la luz que la atraviesa pierde lo cálido (`throughWater`, gris azulado). Tiñe lo que se ve a
  través y también la roca del lecho, según la profundidad del punto de su superficie que la ilumina.
  El borde del lecho lleva un filo de luz fría (`WATER_BED_LIGHT`).
- **Losas (Tile.Slab)**: híbrido. Se pisan por arriba, pero para la luz y el dibujo son fondo: en `occ` cuentan como
  aire, así no cortan la linterna, el sol ni los haces, y los sprites y los haces se dibujan por delante.
- **Fondo**: una sola base oscura (`BACK_BASE`) para la formación y las cuevas; solo lo aclara el sol que le llega (`sh`).
- **Haces** (`sh`): los huecos de la pared (`fm.r`) proyectados en el ángulo de la luz. Cada
  carril paralelo a la luz llega a una distancia distinta (si no, al apagarse por tonos se repite la silueta del arco); polvo cálido en el aire (capa shaft) y luz con relieve sobre la pared (terreno); en las bocas de cueva se apagan poco a
  poco con la profundidad. Bocas de cueva: la franja de sol bajo la superficie con sombra a los dos lados (no toda la
  zona al sol: eso pintaba un velo con bordes duros, también tras el agua). El color sale de la luz principal (de
  noche, la luna).
  Qué es un hueco lo decide el generador (`Badlands.holesFor`), rellenando desde el cielo como un cubo de pintura: solo
  lo que el cielo no alcanza (arcos y ventanas enteros). Va en el alfa de `uBuild` y de ahí a `occ` (`occHole`).
- **Exposición** (`expose`, `LIGHT_KNEE`): lo muy iluminado se comprime entero, con su tono (cortando por canal, el naranja
  se quemaba a amarillo). El sol y la ambiente llevan solo parte del color del cielo (`LIGHT_SATURATION`).
- **Paleta** (`fx/palette.ts`, `PALETTE_COLORS`): un filtro sobre terreno y sprites (`land`) lleva cada píxel al color más parecido de una paleta
  corta. Sale de un octree con las texturas bajo las luces de este cielo, afinado por medias en Oklab (el tono pesa más
  que el brillo). No se saca de cada fotograma: parpadearía. Se rehace con el cielo (unos 90 ms). El cielo y
  los haces sobre él quedan fuera (alfa < 1): conservan el degradado. El agua va después y pasa por la misma paleta (`TO_PALETTE`).
- **Sprites**: un material por capa (`MATERIALS`). Los props (`buried`) los tapa el terreno con un corte limpio: el grano
  del borde no les muerde píxeles, y un píxel solo se quita si el terreno pinta todo él (`covered`); el personaje y los bichos se esconden tras el borde píxel a píxel. La hierba seca es `matte` (sin SSS, poco relieve).

## Edificios (world/gen/buildings.ts)

Desactivados por ahora (`BUILDINGS` en config.ts): el diseño está por madurar.

- Bioma propio por columnas (`biomeAt`): nunca en los badlands (con 120 px de margen), ni sobre una cubeta, ni junto al
  inicio. Como mucho uno por tramo de `BUILDING_CELL`; solo donde haya que mover poca tierra.
- El terreno se adapta al edificio: `Surface.surfaceHeightF` pasa por `Buildings.grade`, que lo deja llano a la altura de
  la planta baja y vuelve en rampa. Los sitios se eligen con `naturalHeightF` (sin allanar). Cerca no se abren cuevas.
- Forma: 2-4 habitaciones rectangulares apiladas, a ras de una pared de la de abajo o volando 56 px. Paredes de
  `BUILDING_WALL`, puertas a los dos lados de la planta baja, ventanas iguales, claraboya, y escaleras de metal en zigzag
  hasta un hueco en el suelo de arriba.
- El canal del concreto (`uBuild.g`) sobresale 4 px por fuera de las paredes: el borde es suyo, recto. Si no, lo llevaría la
  roca, con su granulado (muescas).
- Todo en una rejilla de `BUILDING_STEP` (8 px): cada escalón es una celda, y el shader y `getTile` deciden metal/aire
  por el centro de la celda (escalones nítidos aunque el campo tenga una muestra cada 4 px). El jugador sube los
  escalones con `stairTop` (en `player.ts`; las plataformas normales solo se pisan por su fila de arriba).
- El hueco de cada escalera lo tapa una rejilla (`grates`, `Tile.Grate`, alfa de `uBuild`): plataforma como el
  metal pero otra pieza, para que el último escalón bajo ella siga teniendo cara que pisar. Donde se cruzan, manda el
  escalón. Se dibuja más oscura (queda detrás de la escalera).
- Se estampa al final de `generateChunk` (la limpieza se comería suelos y escaleras): concreto y metal en el campo,
  el interior como "bajo tierra" (fondo y luz por los huecos) salvo puertas/ventanas/claraboyas, y el material en
  una segunda textura por chunk (`uBuild`: r = metal, g = concreto, a = rejilla; 1×1 vacía si no hay edificio).
- Luz: junto al metal, el mapa de obstáculos usa la distancia sin él (canal b de `uBuild`): la luz no lo ve, ni se
  frena a su lado. Dentro, oscuro como las cuevas: solo
  entra luz por puertas, ventanas y claraboyas (con sus rebotes); la pared del fondo es de concreto liso (`CONCRETE_BACK`).
  En `occ`, alfa = 0.75 marca el edificio: ahí la linterna va sin penumbra y el fondo sin
  sombra de contacto (sus paredes rectas harían un corte en L).
- Texturas: el shader del terreno solo puede leer 16. Losa, concreto, metal, musgo, barro y hierba van en una tira
  (`uMatA`) y los relieves de losa, concreto y metal en otra (`uMatN`); `matA`/`matN` por índice.

## Comprobaciones

- `npx tsc --noEmit` (con `noUnusedLocals`).
- El generador no debe cambiar sin querer: hash del mundo para la semilla 12345 = `f5fb4a68`.
