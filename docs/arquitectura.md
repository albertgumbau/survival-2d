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
| occ | r = distancia a lo que tapa la luz, g = profundidad bajo la superficie, b = arena, a = 1 − formación | cada chunk (OCC_FRAGMENT) |
| lm  | r = llega la luz principal, g = llega el cielo, b = llega la linterna | LIGHTMAP_FRAGMENT |
| lm2, lm3 | sombra de las luces puntuales 0-3 y 4-7 | POINT_SHADOW_FRAGMENT |
| fm  | r = hueco de la pared de fondo, g = luz dentro de esa roca, b = sombra que echa | FORMATION_FRAGMENT (solo con badlands) |
| sh  | r = haz de luz (arcos de los badlands y bocas de cueva) | SHAFT_MAP_FRAGMENT |

- **Losas (Tile.Slab)**: híbrido. Se pisan por arriba, pero para la luz y el dibujo son fondo: en `occ` cuentan como
  aire, así no cortan la linterna, el sol ni los haces, y los sprites y los haces se dibujan por delante.
- **Haces** (`sh`): los huecos de la pared (`fm.r`, cerrados por arriba) proyectados en el ángulo de la luz, con
  muestras finas; polvo cálido en el aire (capa shaft) y luz con relieve sobre la pared (terreno); en las bocas de cueva se apagan poco a
  poco con la profundidad. Bocas de cueva: la franja de sol bajo la superficie con sombra a los dos lados (no toda la
  zona al sol: eso pintaba un velo con bordes duros, también tras el agua). El color sale de la luz principal (de
  noche, la luna).
- **Sprites**: un material por capa (`MATERIALS`). La hierba seca es `matte` (sin SSS, poco relieve).

## Comprobaciones

- `npx tsc --noEmit` (con `noUnusedLocals`).
- El generador no debe cambiar sin querer: hash del mundo para la semilla 12345 = `f5fb4a68`.
