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
    playerLayer.ts   el personaje, en su propia imagen a la finura de la pantalla
    rotsprite.ts
    shaders/
      common.ts      biblioteca GLSL: lectura de mapas, ruido, luz, sombras, linterna, borde del terreno
      terrain.ts     terreno + OCC_FRAGMENT
      lightmaps.ts   mapa de luz, sombras de luces, mapa de formación
      sprite.ts      luz de los sprites
      shaft.ts       haces de luz (godrays)
  entities/          player, character, balance y flesh (física del cuerpo), critters, beetles, props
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

## Montañas (world/gen/mountains.ts)

- Macizos sueltos: como mucho uno por tramo de `MOUNTAIN_CELL`. `weight(x)` (0..1) apaga ahí el pantano, los badlands, las cubetas
  y los edificios.
- Formaciones: los arcos y pilares de los badlands (`badlands.ts`) salen también aquí, en pizarra y más bajos (`MOUNTAIN_FORMS`,
  `MOUNTAIN_FORM_HEIGHT`). `mountains.formAt` elige los sitios (collados, rellanos y crestas anchas; nunca en la cumbre ni ante
  una boca) y `badlands.at` dice si una columna puede tener formación. No cambian el perfil de la montaña. Sus huecos van con
  b = 160 en el material (b = 255 es pizarra normal, b = 0 un hueco de los badlands).
- Forma (`erode`, una vez por montaña, 10-50 ms): crestas (ruido plegado) → la ladera toma la forma de los estratos (`strata`: bancos
  duros y blandos, inclinados con `dip`) → erosión: lo blando retrocede, lo duro aguanta más pendiente y lo que cae se amontona
  al pie como derrubio. Nada se aplana a mano. En `depth` las capas blandas de las paredes se meten y las duras asoman: hay
  salientes, así que la superficie no es una función de x. `surfaceHeightF` da lo primero que se pisa bajando del cielo;
  `naturalHeightF`, el terreno sin montaña (lo que usan las cuevas de abajo y el musgo).
- `distance`: dentro de la montaña, el campo y `under` guardan distancia de verdad a la superficie, no profundidad vertical (en
  una pared, la luz no entraría en la roca). En el pie se pasa de una a otra poco a poco.
- Cuevas (el plano en `plan`, las excava `Caves.getMountain`): salas en cadena de abajo arriba, algunas laterales, bocas que dan
  a repisas, un piso que cruza de lado a lado y una bajada a la sala más cercana del subsuelo. Los túneles entran a las
  salas por un lado (`door`) y bajo salas y bocas se guarda roca (`keep`): si no, se comerían el suelo.
- Nada suelto: sobre las cuevas queda siempre un techo (`MOUNTAIN_ROOF`; `Mountains.openAt` lo abre solo en las bocas, los túneles bajan bajo
  los collados con `dive` y las salas se corren o bajan con `settle`); solo hay boca donde la ladera es empinada (`MOUNTAIN_MOUTH_MAX`); una
  punta estrecha asoma como mucho `MOUNTAIN_TIP`; `cleanup` quita cualquier roca suelta que no sea una losa, `trimSlivers` los filos que se
  dibujarían como puntos, y el shader los granos del borde sin roca al lado.
- Sitios para colocar cosas: `World.poisNear(x0, x1)` → repisas, bocas, salas y cimas, `x`, `y`, `hw`. Solo
  las salas tienen el suelo llano; los rellanos de fuera son los más suaves que deja la erosión.
- Pizarra (`slateAt`): va en el alfa de `uBuild` con b = 255. Los huecos del borde (`chippedAt`) los deciden siempre las piedras de
  la tierra, porque los sprites hacen la misma cuenta sin saber del material.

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
- El generador no debe cambiar sin querer: comparar los chunks con los del último commit (lejos de lo que se toque, idénticos).

## Personaje: caja, cuerpo y ragdoll

- `player.ts` es la caja (12 × 70 px, en píxeles enteros) y `character.ts` el dibujo procedural. La caja solo se mueve de 1 en 1 px
  a sitios libres, así que nunca acaba dentro de la roca. Todo paso de lado sale de `step(dir)`: cuánto sube y si tiene que bajar
  la cabeza (`PLAYER_DUCK`), o `null` si hay pared. Pegado a una pared y empujando, la velocidad es 0 (no crece y se borra).
- Subir está limitado por `PLAYER_CLIMB_SPEED`. En el aire solo se perdona una esquina si encima se puede pisar.
- El dibujo no ve la caja tal cual, sino `view()`: los saltos de la caja en el aire se desvanecen (`offX`, `offY`) y un bache de
  unos fotogramas en el aire cuenta como suelo (`skimming`).
- Tumba aterrizar a más de `RAGDOLL_FALL_VY` (o a `RAGDOLL_EDGE_VY` si es en un canto o una ladera muy empinada: `badFooting`) o, cayendo, darse contra la roca con fuerza (`RAGDOLL_HIT`; con la cabeza basta menos).
- Cámara (`main.ts`): va desvinculada del personaje, con un muelle propio sin rebote (`CAMERA_FOLLOW_X/Y`) que aprieta con la distancia (`CAMERA_REACH`).
  La mirada con el ratón se suma aparte. Si el personaje aparece lejos (> 500 px), salta con él.
- Ragdoll: tumbado, la caja no existe y manda el cuerpo (`followBody`; la cámara va con él). Cuando se para (`bodyCalm`, o
  `RAGDOLL_MAX`), `settle` pone la caja en el sitio libre más cercano al cuerpo y ahí se levanta. Las teclas no cuentan hasta el
  final; las de saltar y agacharse hay que volver a pulsarlas, y el control vuelve poco a poco (`RAGDOLL_RECOVER`).
- **Encogerse en el aire** (S volando o saltando, `tuck` en `player.ts`): la caja baja a `PLAYER_CROUCH_MIN` subiendo sobre todo los pies, y al
  soltar se estira solo si cabe de pie entera. `shift` le dice al dibujo cuánto se han movido los pies por eso, para que el cuerpo no salte.
- `settlePose` borra lo que la animación recordaba del sitio anterior. Hay que llamarla siempre que el cuerpo aparezca en otro lado.

### Movimiento físico (el clásico está en `deprecated/movimiento-clasico/`)

- La caja sigue siendo la única que choca con el terreno. Cambia de dónde sale su velocidad y que el cuerpo le devuelve cosas:
  - `balance.ts`: el cuerpo es un péndulo invertido (`angle`, `vel`). Lo inclinan acelerar, frenar, los golpes y el peso fuera de sitio; los
    músculos lo enderezan con fuerza limitada. Muy inclinado da pasos hacia ahí (`FEEL_STAGGER`) y más allá se cae (`FEEL_FALL`).
  - `flesh.ts`: lo que gira cada parte respecto a la pose por su inercia, el aire y la roca (huesos fijos; codos y rodillas doblan solo hacia su lado). Quieto vale cero: se ve igual que en el
    clásico. Su centro de gravedad (`com`) vuelve a `Balance` por `player.feelBody`.
- `player.drive` es el movimiento de lado con fuerzas. Los empujones externos van por `player.shove(dv, altura)` y los propios (puñetazo) por `player.lunge`, que no acumula velocidad; no tocar `vx`.
- En el aire gira sobre su centro de gravedad (`COM_H`) y lo tuerce el aire: `flesh.airTwist` empuja cada trozo según su superficie, su
  orientación y su velocidad (`BODY`: peso y ancho). Nada de ondulaciones inventadas. Bajo el umbral de batacazo nunca se cae (`saved`).
- Cayendo pasa por tres fases (`Balance.air`): normal, pelea por no volcar (`fight` desde `FEEL_FIGHT`: brazos, pies y espalda reaccionan a
  `steer`, lo que intenta corregir) y suelto (`lost` desde `FEEL_LOSE`).
- Transiciones: si la pose de la animación cambia de ritmo de golpe (`SMOOTH`, `SMOOTH_LEG`), `flesh.ts` guarda la diferencia en `ease` y la
  desvanece sin rebote (`EASE`). Va aparte de `turn` (la inercia) a propósito: si se mezclan, los topes de `turn` lo cortan y sale un latigazo.
- Girarse: el cuerpo entero se refleja a la vez, de una pieza (nada de cruzar hombros ni barrer cada parte: parecía que se rompía el cuello). Lo suave lo pone el
  peso: el cuerpo se queda atrás y vuelve sin pasarse (`FEEL_TURN_LEAN`), y los brazos un poco (`TURN_LAG`). Solo se gira por la tecla (o al pegar quieto), nunca por la velocidad.
- Salto: flexiona un instante (`FEEL_JUMP_LOAD`), despega y baja con más peso que sube (`FEEL_JUMP_HEAVY`; el golpe se sigue midiendo por altura).
  Lo que gesticula (pecho, zancada, brazos, flexión) lo regula `JUMP_STYLE`, sin cambiar lo que salta. Justo antes de tocar, las piernas se
  estiran a buscar el suelo (`reach`) y el pie apoyado se dibuja siempre en el suelo.
  Saltando seguido cambia de pierna (`airFront`). La pose de pelear por el equilibrio no empieza si el suelo está a menos de 0,25 s.
- Nada de redondear por el camino: pose, inercia y giros van exactos, y `Character.grid` decide al final. El cuerpo es una sola cuadrícula
  de píxeles que parte de la pelvis: las piezas van alineadas entre sí y la cuadrícula entera se desliza con la finura de la pantalla
  (`render/playerLayer.ts`), igual que la cámara; en píxeles de juego enteros temblaba un píxel por fotograma, sobre todo al caer. Los pies
  que pisan van aparte, en su sitio exacto, para no resbalar. Quieto, todo encaja en píxeles enteros del mundo. `BODY_GRID = false`
  (config.ts) suelta cada pieza por su cuenta: más suave, pero desalineadas.
- Al saltar, el pecho se va hacia atrás (`JUMP_CHEST`) mientras sube y vuelve solo.
- Pegar tiene su propio lado (`punch(side)`): en movimiento gira solo de cintura para arriba (`top`) y las piernas siguen con `facing`; quieto se gira entero.
- `impact` es la velocidad que tendría sin aire, según la altura caída: los umbrales del ragdoll son los mismos en los dos modos.
- Hombros: nunca giran hacia atrás más de `SHOULDER_BACK` (nada de brazos a crol). Es lo último que se aplica en `flesh.step`, y en el ragdoll en `Character.limb`,
  que además limita lo rápido que se ve girar cada miembro (`LIMB_TURN`): tumbado y levantándose no hay saltos aunque la física los dé.
  Levantarse (`getupGoals`): pasos `GU_STEPS` (mano, mano, rodilla, rodilla, pie delante y mano al muslo, empujar). Lo que apoya se clava al
  suelo de verdad (`support`), el cuerpo se adapta al techo (`roomAt`) y cada paso espera al anterior. El control vuelve cuando acaba (`player.waitBody`).
  Cayendo, `stepRagdoll` no deja que el cuerpo entero gane velocidad de la nada (un pie enganchado en un saliente lo lanzaba hacia arriba).
- Caer de altura sin llegar a batacazo (`HARD_LAND_*`): se encoge, dobla la espalda y adelanta los brazos, y luego se recompone. Un salto normal no llega (`HARD_LAND_VY`).
- El tobillo se queda siempre por debajo de la cadera (`LEG_FOLD`): si no, el muslo daba la vuelta por arriba al plegar la pierna.
- Pegando, los dos brazos quedan fuera de la física: son solo de la animación. El golpe va en ángulos seguidos (nada de "el camino más corto", que cambiaba de lado a mitad), y uno
  encadenado sale de donde estaban los brazos (`armGap`).
- Cuestas: la altura del cuerpo sigue la media del suelo de alrededor (`groundAround`) y pasa por un último filtro (`bodyH`); los pies sí pisan el suelo exacto. Caer más lento que `BUMP_VY` es un bache:
  ni flexión, ni golpe al equilibrio, ni sacudida. En el suelo, brazos y piernas los aparta y los lleva la animación, como en el clásico; la física no los corrige encima.
- El ragdoll arranca desde la postura y el giro exactos que llevaba.

## Rendimiento

Brillo de las setas y del musgo: dibujo encendido (`GLOW_PROP_MIN`, `MOSS_GLOW`), halo liso en el aire (`glowHaze`; solo las luces con `haze`, la linterna no) y luz del musgo a lo
que tiene cerca (`mossLight`, sale de la distancia al borde; la zona de musgo va en el alfa del mapa de obstáculos, de 1 a 0.92).
En los bichos rebota además como brillo dorado (`glowBounce` en `shaders/sprite.ts`, `GLOW_BOUNCE`).

El terreno se calcula una vez por píxel de terreno (`TERRAIN_PIXEL_SIZE`) en una imagen aparte que se amplía (`terrainRT` en `main.ts`): sale
idéntico y trabaja 9 veces menos. En el mapa alejado va directo a la pantalla.

Casi todo el coste es de la gráfica, y lo más caro son las cuevas (rayos de sombra de la linterna y las setas).

- `HEADER` (shaders/common.ts) hace que `texture()` lea siempre sin elegir tamaño sola. Sin eso, la gráfica no puede saltarse las
  ramas ni cortar los bucles. Una textura con versiones reducidas (mipmaps) se lee con `textureLod` y su `lod`.
- Los rayos (`shadowTo`, `skyRay`) paran en cuanto han cruzado `SHADOW_SOFT` px de roca: ya no llega luz.
- El terreno no calcula la luz del cielo ni del interior de la roca (sale siempre vacío o negro).
- Los props se doblan y se aplastan con el personaje y con las criaturas: cada criatura nueva solo tiene que ofrecer su `Toucher`
  (props.ts; ver `Critters.touchers`) y pasarse a `props.animate`.
- **Cochinillas** (`critters.ts`): la cabeza sigue el contorno de la roca (`march`) y guarda el camino; las siete placas y las patas
  van sobre él. Modos `crawl`, `ball` (disco con giro y rozamiento) y `open`. `arch` abomba cada placa para la luz. Los dibujos antiguos
  (`cochineal_head/body/butt`) solo se cargan para calcular la paleta de 64 colores: si se quitan, cambian los colores del juego.
- **Humo** (`fx/dust.ts`, config `DUST_*`): fluido 2D en CPU. Aire en celdas de 2 px, humo píxel a píxel, solo donde lo hay; a paso fijo de
  1/60 s. Para sacar humo de otro sitio: `dust.emit(...)`. Lo remueven el personaje, los `touchers` y el chorro (`dust.jet`).
  Se ve con `fx/smokeView.ts`, que lo mezcla con lo de detrás, en pocos tonos y con tramado entre ellos (sin pasar por la paleta). `dust.step` = pisadas, puño y jetpack; `dust.land` = caer de alto (`player.onLand`) y los golpes del ragdoll contra el suelo (`character.onThud`).
  La forma del chorro del jetpack (se queda en el aire por donde pasa y se curva) es `fx/trail.ts`; `fx/heat.ts` pone dentro la onda de calor y un velo claro (`JET_FILL`, `JET_TRAIL_*`).
  Los dos usan `render/patch.ts`: copia y repinta solo el trozo de pantalla afectado. Un efecto así no debe ser un filtro sobre la escena
  (repasa la pantalla entera, unos 2 ms de gráfica).
- Coleópteros (`beetles.ts`, config `BEETLE_*`): modos `fly`, `land`, `ground` y `launch`. Todo se calcula mirando a la derecha y se
  refleja al dibujar. Las alas son varias copias translúcidas en momentos seguidos del aleteo (el borrón); las patas van a trípode, con pisada fija.
- Lo lento de una sola vez se hace al cargar: compilar el calor del jetpack (`main.ts`) y ampliar los props para girarlos (`prepare`, rotsprite.ts). Antes daban un parón de 200-300 ms jugando.
- No se dibujan los trozos fuera de la vista ni las capas de sprites vacías.
- Generación: lo que solo depende de la columna se calcula una vez por columna (`Mountains.column`, `Surface.naturalHeightF`).
