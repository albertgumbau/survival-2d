# Arquitectura

```
src/
  main.ts            arranque, bucle, entrada, cámara, linterna, orden de capas
  config.ts          todos los valores ajustables (comentados)
  core/              camera, screen (tamaño y escala), spring
  util/
    math.ts          cuentas pequeñas de todo el juego (clamp, mix, smoothstep, wrap, rgb). No copiarlas en cada archivo
    random.ts        hashes y ruido comunes (gpuHash / gpuNoise = los del GLSL)
    chamfer.ts       distancia de cada casilla a la más cercana vacía (casas y ruinas)
  world/
    world.ts         chunks, uniforms compartidos (shared), mapas de luz, raycast
    chunk.ts         mallas de un chunk (terreno + su parte del mapa de obstáculos)
    tiles.ts         Tile y sus propiedades (solid, platform, blocksLight)
    gen/             generador: generator (junta todo), field (constantes, cómo se guarda la distancia, limpieza), surface, caves,
                     badlands, mountains, ruins, houses (dónde van) y housePlans (sus planos), buildings (apagado); worker = en otros hilos, crew = quién hace qué
  render/
    lighting.ts      la luz: cielo, luz principal (sol/luna, `day`), luces puntuales
    lightMaps.ts     mapas por fotograma: occ, lm, lm2/lm3, fm
    spriteLayers.ts  capas de sprites con material (player, rock, plant, matte, glow, critter)
    playerLayer.ts   el personaje, en su propia imagen a la finura de la pantalla
    rotsprite.ts
    warmup.ts        compila los shaders al arrancar sin congelar el navegador (un shader nuevo se añade a su lista)
    shaders/
      common.ts      biblioteca GLSL: lectura de mapas, ruido, luz, sombras, linterna, borde del terreno
      terrain.ts     terreno + OCC_FRAGMENT
      lightmaps.ts   mapa de luz, sombras de luces, mapa de formación
      sprite.ts      luz de los sprites
      shaft.ts       haces de luz (godrays)
      house.ts       casas: fachada, interior y su luz
  entities/          player, balance y flesh (física del cuerpo), critters, beetles, props
    character.ts     el dibujo del personaje: junta las partes y coloca pelvis, torso, cabeza y piernas
    character/       bodyState (lo que le cuenta player), skeleton (medidas), rig (las piezas), ground (busca el suelo), gait (los pies),
                     arms (brazos y puñetazos), ragdoll, getup (levantarse), steady (si una pieza salta de golpe al cambiar de pose, reparte el salto) y pixelGrid (de lo exacto a píxeles)
    houses.ts        pone las casas, las abre al entrar
    house/           shape (junta las partes), frame (plano y distancias), face (por fuera), inside (por dentro), raster (cuentas sobre
                     la imagen), noise (ruido por tablas) y worker (en otro hilo). El orden en que piden azar decide cómo sale cada casa
    nests.ts         pone los nidos de coleópteros
    brood.ts         las crías de los nidos
    host.ts          el cuerpo del personaje, para lo que se le agarra
    contour.ts       andar pegado al contorno de la roca (cochinillas y crías)
    nest/            land (dónde caben, sobre la roca ya hecha), shape (el dibujo y los choques) y worker (en otro hilo)
  fx/                water, heat, dust (polvo y humo), smokeView (cómo se ve), trail, palette
  dev/animProbe.ts   solo en desarrollo
  dev/lightProbe.ts  solo en desarrollo: `await __pruebaLuz()` en la consola. Pasarla siempre que se toque la luz, un shader, las casas o los bichos
deprecated/          código desactivado guardado "por si acaso" (deprecated.md) y sus assets
```

## Ruinas
Paredes de piedra rotas en la superficie (`world/gen/ruins.ts`, `RUIN_*`): decorado de fondo, sin choque. Van por el mismo canal que las formaciones de los badlands
(sombra, haces por las ventanas: `Badlands.wallAt`, `holesFor`), pero sin losas. Una como mucho por `RUIN_CELL`; nunca en badlands, en un cortado, junto a los arcos de una montaña ni junto a casas.
En las montañas sí: cada trozo mide su altura desde el suelo (alisado) que tiene debajo, y donde no cabe una ancha se pone una estrecha.
Cinco tipos (par, muro, hastial, arco, muralla): cada una se dibuja en una rejilla de 2 px (cima gastada a tramos desiguales, menos los huecos, más lo caído; se quita lo fino y lo que no toca el suelo) y de ahí sale su distancia al borde.
Su zona se marca con un rojo bajo en el material (`RUIN_MARK`; el metal es rojo alto): ahí el shader del terreno usa `cobblestone.png` y el borde sigue sus piedras.
Su sitio y el perfil erosionado de cada montaña tardan: los hilos del terreno los buscan a `WORLD_AHEAD` px y se los dan al juego (`World.lookAhead`, `crew.ts`, ver «Varios hilos»). Preguntar dónde hay montaña no la erosiona.

### Zonas arruinadas
- **Dónde** (`gen/wrecks.ts`): como mucho una por `WRECK_CELL`, en lo más llano y sin casas; charcos, bocas de cueva, badlands y nidos se apartan.
- **Forma** (`gen/wreckShape.ts`): tres moles con túnel y chimeneas, y en el pozo ancho la corona (tronco de fondo, tres peñascos y losas para subir). Son distancias en la rejilla del terreno, y el generador las une a su campo: misma luz, colisión y dibujo que la tierra.
- **Ruinas pequeñas entre los escombros** (`Ruins.among`): hasta `WRECK_RUINS` además de las normales, en los claros y con el pie enterrado.
- **Sin escalones por donde se anda**: los túneles salen en rampa y al pie de los cortados bajos hay escombro en talud.
- **Se comprueba sola** (`passable`): si no se cruza en los dos sentidos o no se llega a la cima, se prueba otra forma.
- **Cemento** (`mortar`, y `mortarAlb` en terrain.ts): trozos desconchados y con grietas que enseñan la piedra, con revoque encima y óxido que chorrea de los cantos. Es solo pintura.
- **Material**: gravilla (verde bajo, de la mitad hacia arriba) o cemento (de la mitad hacia abajo), y óxido (azul bajo), con `MATTER` como máximo; lo pinta `shaders/terrain.ts`.

## Linterna: una sola cuenta
Toda pared que se ve de frente (fondo de cueva, formación, fachada, interior de casa) usa `flashWall` + `flashFacing` (`shaders/common.ts`):
la mancha va en el ratón. Roca, suelo y sprites usan `flashHit`: al aire libre también acaba en el ratón (`FLASH_OPEN_CONE`), en las cuevas el haz sigue.
Con `flashBeam` a secas no sigue al ratón. Con el ratón bajo tierra, en la superficie, la mancha cae donde el haz toca el suelo (`flashCut` en `main.ts`). Lo tenue (luz dispersa, rebote) pasa por
`flashSoft`: al aire libre y de día, nada. Para el rebote, las casas por fuera no cuentan (`raycast(…, houses)`).

## Relieve
El perfil del terreno sale de `world/gen/relief.ts` (`RELIEF_*`), por trozos de `RELIEF_TILE` px que calculan los hilos del terreno (ver «Varios hilos»). Lo llano, esté a la altura que esté, cuenta como tierra baja (`Relief.low`): tierra en vez de pizarra, hierba y casas. En los montes, `MOUNTAIN_FOOT` px por encima del valle hay parches de tierra.
- El mundo es una fila de **valles**, cada uno a su altura, y entre dos valles hay un **macizo** (`gen/massif.ts`): sierra, monte o mesa (`KINDS`), con valles anchos y tranquilos en medio (`RELIEF_VALLEY`; dentro de una cordillera, `RELIEF_PASS`). De vez en cuando, dos o tres seguidos forman una **cordillera** altísima (`RELIEF_EPIC*`), nunca junto al inicio.
- Lo llano ondula con lomas (`Relief.hills`: formas de muchos tamaños y fondos rellenos; una sola ola suave parece un seno), que se apagan poco a poco al empezar una cuesta: de golpe salen dientes. Los llanos que quedan son los solares de las casas (`houses.ts`, `FLAT` y `RAMP`).
- Un macizo es un trozo de mundo con fondo que se desgasta: los ríos excavan según el agua que llevan y lo demasiado empinado se derrumba al ángulo que aguanta su roca (la dura hace pared, la blanda ladera). En la mesa la roca va a capas; en sierra y monte, por manchas grandes tumbadas (`bed`): por eso una ladera tiene paredones, hombros y collados y no es una recta. Cada 500 px de pared, más o menos, una veta blanda deja una repisa: un vuelo del jetpack sube unos 660. El juego es el corte por su mitad. Cada uno se calcula sin mirar a los demás: en los valles la altura ya está dada.
- **Pantano**: solo en lo bajo (`Relief.low`). `mesas` (dónde abundan las mesas) usa `wet`, que no mira el relieve (si no, se llamarían en círculo).
- **Badlands**: no son un bioma, son grupos de formaciones repartidos por todo el mundo, a cualquier altura (`Badlands.find`, `BADLANDS_*`): como mucho uno por `BADLANDS_CELL`, donde casi todos sus pilares
  tengan dónde apoyarse (`stand`), lejos de casas, pantano y de lo que se come una cueva (`Caves.openIn`). Ni el terreno ni las casas los miran. Entre ellos no hay hierba naranja (`Surface.grassAt`, `World.grassTone`).
  Los busca un hilo cualquiera (encargo `bad`), que antes espera al suelo y a las cuevas de ahí (`badNeeds`).
- **Apagado**: las montañas antiguas (`MOUNTAIN_CHANCE`, 0.65 = como estaban). Sus salas por dentro ya no se excavan (iban con las cuevas viejas): si vuelven, hay que rehacerlas en `caves.ts`.
- **Ojo**: preguntar una altura lejos calcula su trozo y su macizo. En el hilo principal, preguntar antes `World.knows(x)`; si dice que no, esperar al fotograma siguiente.

## Cuevas

`gen/caves.ts`. Un sistema por macizo (de valle a valle) y piso de `CAVE_ROW` px; cada uno se calcula solo y se guarda. Lo hace el hilo generador (unos 100 ms).

- **La roca** (`cost`): un mapa de lo que cuesta pasar. Barato en las crestas de un ruido; tumbadas (capas) o de pie (grietas) según la zona (`style`). Caro pegado a la ladera, imposible sin techo o bajo una casa (`sink`).
- **Entradas** (`findMouths`): leen el suelo ya hecho. `pie` = un llano topa con una pared; `ventana` = en mitad de un paredón; `sima` = embudo en lo llano. `neck` es el tramo de la boca hasta tener roca encima. Separadas `CAVE_MOUTH_GAP`.
- **Conductos**: cada boca, sala y paso busca el camino más barato hasta lo que ya hay (Dijkstra, `Search`), así que todo queda unido y se junta como ríos. Por donde pasan más, galería más grande (`bore`), con cañones, estrecheces y pozos. Más `CAVE_LOOPS` vueltas de más.
- **Pasos** entre sistemas (`sideDoor`, `floorDoors`): salen de la semilla, iguales vistos desde los dos lados. Un pico aislado es una cueva aparte.
- **Ruina sobre una cueva**: sus piedras siguen `RUIN_FOOT` px por la pared del fondo, cada vez más sueltas (cuántas va en el rojo de `uBuild`, `RUIN_MARK`).
- **Salas** (`placeRooms`, `stampRoom`): `boveda` (techo caído, suelo de derrumbe), `catedral` (con coladas), `queso`, `grieta`, `lago` (techo llano, fondo en cubeta); de vez en cuando, una enorme.

## Casas
Para los bichos son macizas enteras (`world.inHouse`) y la fachada los tapa (capas `behind` de `spriteLayers.ts`). Sol por los agujeros: `HOUSE_HOLE_SUN`.
Linterna desde fuera: la casa cerrada la para como la roca (el sol, no: para él es una fachada). Sus paredes van en un segundo mapa de
obstáculos, `uOccFlash` (`Houses.blockFlash`, `LightMaps.renderFlashOcclusion`; `uShut` = 1 si hace falta), que solo miran la linterna y su rebote.
La fachada coge luz en sus primeros 24 px desde el borde (`house.ts`); si ese borde es una entrada, nada. Por los agujeros (`HOLE`) solo se ve
la pared de dentro si el haz ha llegado hasta ella (`HOUSE_HOLE_FLASH`).

- **Dónde** (`gen/houses.ts`): como mucho una por `HOUSE_CELL` y nunca a menos de `HOUSE_GAP` de otra (sale sola: cada una se queda a la mitad de eso del borde de su tramo), fuera de las zonas de mesas. Bajo ella el terreno se suaviza
  (`grade`), no hay cubetas (`Surface.dry`) y las cuevas pasan por debajo del sótano (`sink`). Solo mira la superficie natural.
- **Choques**: `World.patches` va encima del terreno en `getTile`. Lo que solo quiere el terreno (props, charcos) usa `terrainTile`.
- **Planos** (`gen/housePlans.ts`): choza, casa, torre, larga, casona y caserón. Cada uno da su cuerpo por fuera (`lobes`), sus salas
  (`rooms`), salidas y chimeneas; `house/shape.ts` dibuja cualquiera. Todas se cruzan de lado a lado: si no, cortarían el paso.
  Por las chimeneas se baja y se sube (jetpack): van algo torcidas y se abren hacia abajo (`shaft`), para que ninguna pared haga de repisa.
  Piel de la fachada: estratos (`strata`) que se leen por el tono (sin saltos ni ruido: hacía manchones), con el dibujo y el relieve de `mud.png` encima (`World.ground.hide`), y sin oscurecer el borde (parecería un contorno). Desde el pie trepan parches del propio terreno (`climb`): su textura y su relieve, en su sitio del mundo (`World.ground`), mezclados con la piel y perdiéndose hacia arriba. Y al pie, un cordón de esa misma tierra de alto desigual (`HOUSE_FOOT`).
  Bocas (puerta, trasera, tubos del tejado, chimeneas): un labio gordo y pliegues que las rodean, como en los nidos (`pleat` en `HouseFace.puff`): relieve y tono (`crease`), y donde mandan (`gather`) se apagan los estratos y la piel. Solo dibujo.
  Por dentro, el fondo y el corte de los muros llevan la misma textura (`pelt`); los suelos finos no, para que se lean.
  Para que no parezca recortada: las cuatro pieles (`SKINS`) son distintas pero cálidas como la tierra, y van por turnos (dos vecinas nunca repiten); y el borde se tiñe con el trozo de cielo que tiene detrás (`HOUSE_SKY`, `Houses.setSky`; en los nidos, apagado).
- **Interior**: la lista `rooms`, en medidas del cuerpo (escalón de salto 46 px, de pie 80). En la planta baja se está de pie en toda ella: ahí se pelea. Cada piso es una plataforma larga y seguida, con un solo hueco (`hole`) y un lomo debajo de su borde (`hump`); por el suelo, bultos de unos 10 px (`bump`) que se pasan andando. Nada de tablones sueltos entre pisos. Toda bifurcación
  es un salto o una caída. Si se cambia algo hay que volver a recorrerla entera, en varios terrenos.
- **Agacharse**: solo, al andar hacia un hueco más bajo que él (`Player.lookAhead`, `AUTO_CROUCH`; si el hueco no lleva a ningún sitio cuenta como pared), o a voluntad manteniendo S. Hasta `PLAYER_DUCK` px solo baja la cabeza, sin ir más lento. El ghoul no lo usa: a él se lo dice su cabeza.
- **Suelos finos** (`Tile.Plank`, 3 en `tiles`): los de arriba, si son finos y hay sala por los dos lados (`HouseInterior.thin`). Son plataformas: se sube a través y con un toque de S se baja (soltarla antes de `PLATFORM_TAP`; mantenida, agacha). Son fondo: no tapan la luz (ni el sol ni la linterna), y se dibujan más oscuros que la pared cortada, con el canto de arriba algo más claro (`PLANK`, `PLANK_LIP` en `inside.ts`; clase 3 en `Q`). Donde se juntan con la pared, ella acaba en una punta redondeada por delante (`tuck`; solo dibujo). A cada piso se llega solo saltando (el salto da 57 px), desde un lomo o un escalón a unos 50 px por debajo de su borde; el ghoul, trepando (`THROUGH` en `nav.ts`, `ghoul/climb.ts`). Para la animación y el ragdoll no existen si quedan más de `OVER` px por encima de los pies (`Ground.feet`). El ghoul solo se deja caer si quiere (`Player.sift`, `Nav` `drop`). En el mapa de obstáculos no están. Para el ghoul: no ataca ni te mide si el suelo no sigue hasta ti (`Nav.flat`), entre pisos los cuerpos no chocan, y los salientes a los que no se sube no cuentan (`Nav.cut`).
- **Salidas**: todo hueco que da fuera asoma en la fachada con su tubo y su reborde (`back`, `lofts`, `ducts`). Si se añade uno, también.
- **Coordenadas pares**: la casa y su imagen. En impar, Pixi redondea su sitio en `occ` según la cámara y la luz parpadea.
- **Sin luz propia**: paredes y sótano solo se ven con la luz que les llega, y se apagan hacia dentro como la roca.
- **Luz**: cerrada no tapa nada. Al abrirse, sus paredes crecen en `occ` tras la fachada y luego la fachada se va.
- **Que nunca aparezcan de golpe**: se dibujan en hasta `HOUSE_WORKERS` hilos a `HOUSE_AHEAD` px de la vista (la más cercana primero), se ponen a `HOUSE_BUILD_MARGIN`, y sus imágenes suben a la gráfica de una en una. Las ya dibujadas se guardan (`HOUSE_KEEP`).
- **Dibujarlas deprisa**: los ruidos van por tablas (`house/noise.ts`, da lo mismo que `noise()`) y las distancias solo se calculan cerca del borde (`near`, `house/raster.ts`).
- **Luz del día en la fachada**: entra desde el borde y se apaga hacia dentro como en la roca (`rockLight`, `house.ts`), pero `HOUSE_LIGHT_REACH` veces más hondo y sin bajar de `HOUSE_LIGHT_FLOOR`. La distancia (`deep`, `house/shape.ts`) cuenta casa y terreno como una sola masa; la tierra de debajo se oscurece con la misma cuenta (`earth`).
- **El borde contra el cielo** (`SKY`, `face.ts`): la silueta no se corta en negro. Pintado en el dibujo: junto al borde se levantan los tonos hundidos, se alisa el relieve y se aclara lo que no mira al sol.

## Nidos (entities/nests.ts, entities/nest/)
Bolsas de carne apiladas que salen del suelo: terreno de más, macizo (`World.addPatch`). Como mucho uno por `NEST_CELL`.
- **Dónde** (`land.ts`): cualquier terreno (llano, cuesta, cortado, montaña, badlands) menos junto a casas, ruinas y charcos, y donde se abra una cueva: genera esos trozos de mundo y mira que no haya ni un hueco bajo el suelo. El generador no sabe nada de ellos.
- **Forma** (`shape.ts`): las bolsas van en (s, altura): s = px andados por la línea del suelo, hacia arriba de la cuesta. En lo muy empinado crecen hacia fuera de la pared. Tres tamaños.
- **Agujeros**: vacíos (una garganta con pliegues, `THROAT`, que se pierde en lo negro; pintada en el dibujo, sin coste por fotograma) o llenos (piel pálida). Reventados no.
- **Luz**: la de la fachada de una casa (`house.ts`), en su propio `Pane`: solo cuesta con uno a la vista. Para el sol no tapan; para la linterna sí (`blockFlash`).
- **Lo que crecía ahí** se esconde (`Props.bury`).
- **Coleópteros** (`beetles.ts`): cada uno es de un nido, `NEST_BEETLES` como mucho. Unos rondan (`NEST_NEAR`) y otros exploran (`far`, `NEST_FAR`) y vuelven; con el nido fuera de la vista, el que explora puede entrar volando por el borde de la pantalla (`rest`). Los perdidos (`spawn`, `BEETLE_CHANCE`) son raros, van hacia su nido y cuentan como uno de los suyos.
- **Crías** (`brood.ts`, las lleva `Beetles`), hechas mirando avispas: `NEST_BABIES` por nido, casi todas dentro. Fuera, `NEST_BABIES_OUT` como mucho, y nunca más de `NEST_OUT` bichos del nido contando adultos. Modos: `den` → `cross` (se cuelan a apretones por un agujero, casi siempre de los pequeños, `NestData.small`, y reptan por la piel hasta otro o hasta el contorno: `track`) → `crawl` (corretean por el contorno, `contour.ts`) → `cross` → `den`. Sin saltos. A ratos vuelan (`fly`): como los adultos, con peso (`BABY_AIR`, `BABY_LIFT`): colgando de las alas, en vueltas pequeñas y torcidas por el nido (`BABY_FLY`), a su bola y apartándose del personaje (`BABY_AWAY`). Antes bombean el abdomen (`warm`) y al posarse se meten las alas a empujones (`tuck`). El abdomen cae por su peso hasta apoyarse (`raise`, `DROOP`). Andan como los adultos (`step`, `dart`): seis patas en dos trípodes, con los pies clavados, a carreritas y parándose en seco. La baba solo sale con ellas del agujero. Pasan más tiempo volando que andando (`BABY_WALK`, `BABY_FLY`). La que no avanza (`still`, `stuck`) despega hacia donde más hueco hay (`wayOut`), no se posan en rincones (`roomy`), las losas no cuentan como roca para ellas (son fondo; se encajaban entre una y el nido), y para volver a casa se posan donde tengan un agujero a mano. Paradas hacen un gesto (`ACTS`: bombear, sacudir el abdomen, limpiarse, masticar...). Nunca más empinado que `LEAN` ni por donde no caben (`room`). Si te acercas, echan a volar; un golpe las lanza (`air`) y se rehacen volando o se agarran donde caen (`grab`).
- **Cómo vuelan las crías** (`brood/hang.ts`): el cuerpo cuelga de las alas y lo que las mueve es su inclinación; abdomen (tres anillos) y patas son péndulos; la cabeza se queda nivelada. Para darse la vuelta se encabritan, y todo sigue apuntando a donde apuntaba (`mirror`). `fly` decide a dónde ir (`whim`), `glide` lo hace.
- **Nido furioso** (`nest/temper.ts`, `NEST_TEMPER`): pisar la carne, caer en ella o pegar suma enfado; desde `warn` avisan y en 1 salen a por el personaje (`Brood.hunt`, `Beetles.stalk` y `charge`), hasta que se les pasa o se aleja. Al que le pegan se enfada él solo (`sore`).
- **Agarrados** (`host.ts`, `LEECH`): modo `cling`. Frenan (`Player.pace`), chupan vida (`Health.lose`) y se sueltan a sacudidas (`Host.jolt`). Se pintan en su propia `PlayerLayer`, en la cuadrícula del personaje.
- **Garganta** (`nest/throat.ts`): lo que se ve de un bicho en un agujero. Sale de lo negro del centro y pasa por encima de la pared solo por el lado hacia el que va (`funnel`); cada pieza, más oscura cuanto más dentro (`shade`).
- **Baba** (`nest/slime.ts`): hilos de adultos y crías. Del que cruza un agujero solo se dibuja lo que se vería (`seen`); si no, quedaba su silueta pintada sobre la carne.
- **Nada atraviesa nada**: volando chocan con tórax, cabeza y abdomen (`bulk`, `move`) contra terreno, casas y nidos. Solo pasan por la carne al entrar y salir (`out`, `in`), por la dirección que antes llega al aire (`way`); a posarse y a su agujero solo van si hay línea libre (`line`).
- **Entrar y salir**: listas de tirones (`EXIT`, `ENTER`). De cada vez, `NEST_FLY` (0,5) lo hacen volando (`airy`, `EXIT_FLY`): asoman y saltan con las alas abiertas, o entran en picado. Las patas se agarran a la carne y el cuerpo pasa (`hold`); el agujero se abre según lo ancho que lo cruza y luego traga (`ooze` → `Nests.lips` → `uLumps`, `NEST_LIP`); las babas (`Strand`) se estiran, se rompen y gotean. En el agujero se recortan con una máscara (`cover`). Si te acercas a menos de `NEST_SHY` o les pegas, se meten.
- **Carne** (`Nests.animate`, `give` en `shaders/house.ts`): cede bajo los pies, y en los agujeros llenos algo se revuelve (dos bultos que giran y empujan la piel: `curled`). Se mueven píxeles enteros del dibujo antes de darle la luz; no cambia los choques ni añade pasadas.
- Para ir a uno: P y «nido».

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
- **Borde de la roca** (`lumpy`, `EDGE_LUMPS`): ondula en bultos suaves, solo en el dibujo. Todo lo que se pegue a ese borde usa la misma cuenta: terreno, sprites que se meten detrás y lecho del agua (si no, quedan huecos).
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
- Cuevas (el plano en `plan`; ahora no las excava nadie, ver «Cuevas»): salas en cadena de abajo arriba, algunas laterales, bocas que dan
  a repisas, un piso que cruza de lado a lado y una bajada a la sala más cercana del subsuelo. Los túneles entran a las
  salas por un lado (`door`) y bajo salas y bocas se guarda roca (`keep`): si no, se comerían el suelo.
- Nada suelto: sobre las cuevas queda siempre un techo (`MOUNTAIN_ROOF`; `Mountains.openAt` lo abre solo en las bocas, los túneles bajan bajo
  los collados con `dive` y las salas se corren o bajan con `settle`); solo hay boca donde la ladera es empinada (`MOUNTAIN_MOUTH_MAX`); una
  punta estrecha asoma como mucho `MOUNTAIN_TIP`; `cleanup` quita cualquier roca suelta que no sea una losa, `trimSlivers` los filos que se
  dibujarían como puntos, y el shader los granos del borde sin roca al lado.
- Salidas (`exits`): una sala sin más camino que el de llegada saca una rampa hasta la ladera si la tiene a menos de `MOUNTAIN_EXIT_MAX` px
  y sale por un agujero pequeño, lejos de arcos y de otras bocas. Se deciden y se excavan las últimas: así no mueven nada de lo demás.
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
  entra luz por puertas, ventanas y claraboyas (con sus rebotes); la pared del fondo es lisa (`CONCRETE_BACK`; sin textura propia ya, usa la de las losas).
  En `occ`, alfa = 0.75 marca el edificio: ahí la linterna va sin penumbra y el fondo sin
  sombra de contacto (sus paredes rectas harían un corte en L).
- Texturas: el shader del terreno solo puede leer 16. Losa, concreto, metal, barro y hierba van en una tira
  (`uMatA`) y los relieves de losa, concreto y metal en otra (`uMatN`); `matA`/`matN` por índice.
- Hierba y musgo: un solo tile (`grass.png`) y una sola mata (`short_grass.png`), de dos tonos; cada variante cambia esos dos tonos (`GRASS_TONES`, config.ts).
  El color de cada sitio lo da `World.grassTone(x)`; el suelo lo pinta `grassTone` (terrain.ts) y las matas usan copias recoloreadas al cargar (`recolor.ts`).
  En los valles, cada charca lleva su pradera verde (`MEADOW`, `Surface.meadowAt`), y debajo no hay arena (`sandAt`).
  En las montañas sale a manchas (`MOUNTAIN_GRASS`, en `Surface.grassAt`); las matas del musgo, por suelos, paredes y techos (`Props.spawnMoss`).

## Comprobaciones

- `npx tsc --noEmit` (con `noUnusedLocals` y `noUnusedParameters`).
- El generador no debe cambiar sin querer: comparar los chunks con los del último commit (lejos de lo que se toque, idénticos).

## Personaje: caja, cuerpo y ragdoll

- `player.ts` es la caja (12 × 70 px, en píxeles enteros) y `character.ts` el dibujo procedural (con sus partes en `character/`). La caja solo se mueve de 1 en 1 px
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
  final; las de saltar y agacharse hay que volver a pulsarlas, y el control vuelve poco a poco (`RAGDOLL_RECOVER`). Quieto es ir despacio o no salir del sitio un rato. Si desde donde está no se ve
  ningún sitio libre (`LOST`), `crawlOut` busca el más cercano rodeando esquinas. El canto de un piso no ensarta el tronco: lo suelta `Ragdoll.unhook`.
- **Encogerse en el aire** (S volando o saltando, `tuck` en `player.ts`): la caja baja a `PLAYER_CROUCH_MIN` subiendo sobre todo los pies, y al
  soltar se estira solo si cabe de pie entera. `shift` le dice al dibujo cuánto se han movido los pies por eso, para que el cuerpo no salte.
- `settle` (`character.ts`) borra lo que la animación recordaba del sitio anterior. Hay que llamarla siempre que el cuerpo aparezca en otro lado.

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
  Levantarse (`character/getup.ts`): pasos `GU_STEPS` (mano, mano, rodilla, rodilla, pie delante y mano al muslo, empujar). Lo que apoya se clava al
  suelo de verdad (`support`), el cuerpo se adapta al techo (`roomAt`) y cada paso espera al anterior. El control vuelve cuando acaba (`player.waitBody`).
  Cayendo, `stepRagdoll` no deja que el cuerpo entero gane velocidad de la nada (un pie enganchado en un saliente lo lanzaba hacia arriba).
- Caer de altura sin llegar a batacazo (`HARD_LAND_*`): se encoge, dobla la espalda y adelanta los brazos, y luego se recompone. Un salto normal no llega (`HARD_LAND_VY`).
- El tobillo se queda siempre por debajo de la cadera (`LEG_FOLD`): si no, el muslo daba la vuelta por arriba al plegar la pierna.
- Pegando, los dos brazos quedan fuera de la física: son solo de la animación. El golpe va en ángulos seguidos (nada de "el camino más corto", que cambiaba de lado a mitad), y uno
  encadenado sale de donde estaban los brazos (`armGap`).
- Cuestas: la altura del cuerpo sigue la media del suelo de alrededor (`groundAround`) y pasa por un último filtro (`bodyH`); los pies sí pisan el suelo exacto. Caer más lento que `BUMP_VY` es un bache:
  ni flexión, ni golpe al equilibrio, ni sacudida. En el suelo, brazos y piernas los aparta y los lleva la animación, como en el clásico; la física no los corrige encima.
- El ragdoll arranca desde la postura y el giro exactos que llevaba.
- La velocidad de sus puntos se guarda siempre como desplazamiento por `BEAT` (1/60 s) y solo `Ragdoll.step` la pasa al fotograma de verdad. Quien le dé velocidad divide por `BEAT`, nunca por `dt`: si no, en pantallas de 120 o 144 Hz los golpes mandan el cuerpo dos o tres veces más lejos.

## Ghouls (entities/ghouls.ts, entities/ghoul/)

- **Quién hace qué**: `ghouls.ts` los pone (uno por casa, menos en las chozas, donde no cabe una pelea; siempre el mismo para la misma semilla, con uno de los cuatro colores de piel de `TONES`); `ghoul.ts` es la cabeza
  (`Mood`: sleep, rouse, roar, chase, maul, lurk, home) y la pelea; `walk.ts` cómo anda, salta, tropieza y cojea; `gestures.ts` la postura de cada momento; `target.ts` en qué parte le dan; `bodies.ts` el choque contigo; `contact.ts` el choque con la roca; `body.ts` lo que hace con el cuerpo; `rig.ts` las piezas; `nav.ts` por dónde se va.
- **El cuerpo es el del personaje**: un `Player` sin teclado (la cabeza rellena `keys`) y un `Character` con otras piezas. `body.ts` solo añade encima
  (`trunk`, `torso`, `act`): espalda, cabeza, boca, temblor y manos, cada cosa con su muelle. Manos y mandíbula se pegan al final (`Rig.attach`);
  ahí se le acortan también los brazos (`GHOUL_ARM`): la física sigue usando los huesos del personaje.
- **El dolor** (`pain.ts`): por encima de la postura, respira mal, se retuerce despacio y le dan espasmos (tripa, espalda, cuello, costado, pierna) que suben, lo agarrotan y lo
  sueltan. Cuáles y cada cuánto, en `ACHE` (`ghoul.ts`); `GHOUL_PAIN` = cuánto. Contenido y pesado: los brazos hacia dentro, nunca abiertos; la cabeza no se sacude.
- **Pesa** (`heft.ts`): cada parte (cadera, espalda, cabeza, manos) persigue su postura con su propio retraso, su rebote y una velocidad tope: nada arranca ni para a la vez, y nada cruza de golpe. Los brazos se quedan atrás cuando el hombro acelera (`GhoulBody.haul`) y cada pisada hunde el cuerpo (`tread`). El vaivén sale de los pies de verdad (`swing`), no de un reloj aparte.
- **Carga antes de moverse** (`Player.heavy`, solo él): parado, primero se recoge (`gather`) y luego arranca con la pierna de atrás; el impulso entra poco a poco (`thrust`, `surge`) y frena antes de darse la vuelta. En el zarpazo y el revés saca un pie (`Gait.reachOut`) y cae sobre él; la fuerza de los ataques entra en `SHOVE` s, no de golpe.
- **Los calambrazos** (`nerves.ts`): tirones secos que nacen casi siempre en la espalda y saltan de una parte a la siguiente; cada una se clava torcida un instante y se queda temblando. A ratos,
  una descarga: muchos seguidos. Cuántos, `nerve` y `storm` en `ACHE`. Van sumados después de los muelles (`body.ts`): si no, se los comerían.
- **Cabezas** (`GHOUL_HEADS`): `ghoul_head.png` y `ghoul_head_1.png`, `_2`..., cada una con su `ghoul_jaw` del mismo número; en las casas depende de la semilla. Para otra: los dos PNG y subir el número.
- **Manos y brazos**: la mano cuelga y nunca apunta hacia arriba (`rig.ts`); los brazos van cortos (`GHOUL_ARM`) y las posturas se encogen a su medida (`REACH`).
- **El grito** (`cry`, `lunge`): se tuerce hacia atrás y se echa encima desde la cadera, cuello fuera y cara baja, en tres arremetidas. Nada de puños al pecho ni agacharse: parecía un crío.
- **Nada salta**: posturas, hombros, codos y cuello van con muelles (`ease` en `body.ts`), y la velocidad sube y baja poco a poco. Al volverse, las manos pasan de lado por abajo.
- **De manos y rodillas** (`GhoulRig.ground`): al caer de un tropiezo, cada mano y cada rodilla busca el suelo que tiene debajo. Se hace al final, ya en píxeles, para que toquen. Tirado o levantándose (`lying`),
  las manos van a donde llegarían las del personaje. Tropieza poco: `steady` es lo que tarda en poder volver a hacerlo.
- **El temblor desplaza el cuerpo un píxel**, no más: espalda, cadera y rodillas en `SIZE` y `SHAKE`.
- **Ritmo** (`rhythm`): persiguiendo corre, cojea sujetándose el costado o va a cuatro patas (`GAITS`). Se agacha despacio (`bendSpeed`), salvo saltando: si no, no cabe por los huecos justos.
- **Saltos** (`aimLeap`): llega, pero nunca igual: con carrera se tira sin pararse, sale torcido (`spin`), las piernas a destiempo (`lead`), y a veces se queda corto (`miss`) y lo repite.
- **Torpeza**: al caer (`land`) y corriendo (`trip`) se le va el cuerpo: lo salva a trompicones (`reel` empuja el equilibrio), acaba de manos (`crash`) o se cae de bruces (`Player.fall`, el
  ragdoll del personaje). Persigue por toda la casa igual: tras tocar esto, comprobar que sigue llegando siempre.
- **Caminos** (`Nav`): salen de los huecos de la casa (`HouseData.tiles`), no del plano: valen para cualquier casa nueva.
- **Embestida** (`Moves.charge`, `crash`): mientras carga te va apuntando; si huyes, sale antes y te sigue hasta `CHASE` s. Embistiendo, los cuerpos no se apartan (`collide`): el choque es cuando se tocan (`touch`), con toda la velocidad, y por encima de `RAM_TOPPLE` te tira. Se libra uno saltándola, y agachado se aguanta de pie.
- **Si sales de su casa** (`Ghoul.hide`): nunca sale a por ti. A los 0,45 s corre a esconderse (`home`) en el rincón más hondo de los de `Nav.nooks` (`lairs`; a igual hondura, el más lejos de por donde has salido) y te espera despierto y agazapado (`lurk`), mirando hacia donde vas a llegar (`way`). Salta sin rugir si te ve a menos de `GHOUL_SPRING`, si te oye, si le das con la linterna o si le pegas. A los `GHOUL_WAIT` s se duerme ahí mismo. Corriendo a esconderse no hace caso a la luz: solo se vuelve si te le echas encima.
- **Rincones** (`Nav.nooks`): lo más hondo desde la calle y las chimeneas (nunca a menos de `HIDDEN` px de una entrada; si no hay sitio así, la casa se queda sin ghoul), donde no llega el sol (`sunny`), con pared cerca, con mucho suelo seguido por delante (`DEN`) y siempre con camino al resto de la casa. Nunca en el sótano (`Nav.cellar`) ni en lo alto de un lomo. Nacen agachados: de pie no caben y saldrían por el tejado.
- **Despertar**: con el personaje dentro de la casa, linterna encima (`GHOUL_LIT` s; cuenta todo el haz, también más allá del ratón, porque a oscuras el haz sigue), linterna encendida a menos de `GHOUL_GLOW` aunque no le apuntes (tarda más), o pasar de pie cerca y a la vista. Dormido, agachado y sin luz, nunca. Su vista no cruza los suelos finos (`wall`); la luz sí.
- **No sale de casa** (`guard`): suelta la tecla, frena y no salta si va a acabar en la calle (`street`).
- **Regla de la pelea**: manda el peso. La tecla responde siempre y la física decide el resultado: ni duraciones ni finales fijos, ni nadie pegado a nadie, ni golpes que cuentan sin tocar, ni invulnerabilidad. Nada se congela al golpear (parecía lag).
- **Ataques del ghoul** (`moves.ts`, `GHOUL_MOVES`): cuatro, elegidos por distancia (`Ghoul.pick`): `rake` (se alza y se te echa encima), `back` (revés de abajo arriba: de cerca, o si te ha dado y sigues ahí), `ram` (embestida: se salta o se aguanta agachado),
  y `leap` (se te tira encima). Todos: carga a la vista (`wind`) → sale (`go`) → vendido (`after`). Atacar cansa (`tired`) y alarga la pausa. Entre medias te mide (`stalk`).
- **Encima de ti** (`rider.ts`): dos masas, cadera y pecho, que el ragdoll mueve a la vez que tu cuerpo (`Ragdoll.load`, renovado en cada fotograma). Se aguanta con las rodillas, la espalda y las manos, todo con tope (`RIDER_*`) y según su `strength`,
  que baja con tus golpes, si te revuelves (`shaken`) o si lo pillas con la mano arriba (`jolt`). Sin apoyo o volcado (`lost`), se cae con la velocidad que lleve.
- **Tú debajo** (`character/under.ts`): el mismo ragdoll, con músculos de fuerza limitada (`UNDER_*`). W empuja (al pulsar, golpe de cadera, que gasta aire); A/D te arrastran a empellones; S te tapa; clic, puñetazo. Sales arrastrándote en 2-3 s; machacar W no sirve. **Aún no tienes vida.**
  Codos y rodillas solo doblan hacia su lado (`ragdoll.ts`, `hinge`, solo consciente). Lo mira, y la cabeza se le va con los golpes (`nod`, solo dibujo); se tapa si le va a pegar (`foe`). Encogido, los pies van al aire: apoyados lo volcaban.
- **El puño choca con su cuerpo dibujado** (`Arms.strike`, `bodyAt`, `RotSprite.covers`): se para en el primer píxel del tronco, la cabeza o las piernas, con el codo doblado, y ahí da. Sus brazos no lo paran.
- **Te tira si te toca**: el salto, con su tronco en el tuyo. Más abajo solo te barre las piernas. Encima, si su pecho se aleja del tuyo (`Rider.off`), se cae.
- **Le pegas** (`Ghoul.hitAt`, `power`): le cambia la velocidad y el equilibrio (`Player.lean`), con el cuadrado de la fuerza; cargando o vendido se aguanta peor. Se cae solo si pierde el equilibrio. Ya lanzado, solo lo para uno fuerte. Peleando no tiene espasmos ni calambrazos.
- **Cómo lo nota su cuerpo** (`GhoulBody.hurt`, `Blow` en `muscle.ts`): cuello, espalda y cadera son muelles que pesan; la cabeza sale la primera. El cuello, corto (`hitX`, `hitY`): más parecía goma. Cada zona tiene su dolor en `SORE`.
- **Lo que te dan** (`Character.struck`, `character/shock.ts`): el golpe entra por donde toca (cabeza, pecho, tripa, piernas) y se reparte con retraso por lo demás. No cuenta para el equilibrio, que ya lleva su empujón. Mancha tu dibujo (`PLAYER_BLOOD`) y te encorva (`battered`); se quita solo (`PLAYER_HEAL`). La cámara se va un poco hacia el golpe y vuelve (`HIT_CAMERA`).
- **Stamina** (`stamina.ts`, `STAMINA`): se va corriendo (también a saltos, `Player.rushing`) y pegando; lo que da devuelve una parte. Vacía te deja cansado (`spent`, hasta `STAMINA.again`): doblado, una mano en la rodilla si está parado (`prop`) y resoplando (`TIRED_*` y `BREATH` en `character.ts`): empieza el pecho, le siguen los hombros y luego la cabeza, cada vez más despacio, y aún le dura un poco ya de pie (`puff`). Solo andas despacio, saltas menos de la mitad (`STAMINA.jump`) y usas el jetpack; los golpes se quedan en un intento (`limp` en `arms.ts`). Con el ghoul encima sí pegas, flojo. La cámara se va un poco hacia donde te pegan (`HIT_CAMERA`) y hacia donde das tú (`PUNCH_CAMERA`). Los ghouls no la usan.
  Sangre (`entities/blood.ts`: la mancha en el cuerpo; `fx/gore.ts`: gotas y suelo; de quién es, `OF`): también al estamparse tirado (`Character.crash`, `CRASH_BLOOD`), y los bichos al pegarles (`CRITTER_BLOOD`, `BEETLE_BLOOD`, `RotSprite.bleeds`). Sus tonos en pantalla van aparte de la paleta (`BLOOD_TONES`, `GREEN_TONES`).
  Las barras (`fx/bars.ts`, `BARS`, `BAR_COLORS`): la vida (raya roja; `health.ts`), la stamina (siete bloques), el combustible del jetpack (raya amarilla) y la batería de la linterna (puntitos blancos), bajo los pies, que se suman a lo de detrás; un solo dibujo directo a pantalla, sin copiar nada. Cada una solo se ve cuando le falta algo, y la vida un rato al perderla (hoy, cuando te dan). La más importante a la vista va en el primer sitio, y las demás bajan a hacerle hueco. El combustible y la batería son `Tank` (`entities/tank.ts`; `JET_FUEL`, `FLASH_BATTERY`): se gastan al usarlos y vuelven solos; agotados, no encienden hasta recuperar un poco. Con poca batería la linterna se va apagando (`FLASH_WEAK`, `World.dimFlashlight`). Un bajón de golpe (`Zap`), o que te peguen (`Bars.struck`), la hace chispear como un neón. A oscuras se atenúa (`BARS.opacity`).
  El ratón (`fx/cursor.ts`, `CURSOR`, `CURSOR_ART`): el del sistema se esconde y en su sitio va la cruz de `assets/ui/cursor_cross.png`, con el centro donde apunta, vista por la misma pantalla que las barras y encima de todo, también en el mapa. Con el dedo no sale. Con un botón apretado se atenúa (`press`), y en cada clic se distorsiona un instante: cada línea se va hacia un lado y vuelve (`warp`). Sobre un item es la mano abierta, y con él cogido la cerrada (`HANDS`, de `cursors.png`; la flecha de esa hoja no se usa). El item bajo el ratón lleva un borde naranja de un píxel (`fx/outline.ts`), por la misma pantalla: ratón y borde son `VhsArt` (`fx/vhsArt.ts`).
  Toda la interfaz se ve por una pantalla de vídeo (`fx/vhs.ts`, `VHS`): las líneas son de la pantalla (lo que se mueve pasa por detrás), línea y hueco miden un píxel de juego pero no se enganchan a ninguna rejilla: bajan despacio y las piezas se deslizan detrás por píxeles de pantalla. En los huecos se ve el juego, sin oscurecer, y cada tanto cruza una banda de tracking que las corre un poco de lado. Lo que se añada a la interfaz usa `VHS_GLSL` y la hora `vhs.t`.
- **La sangre** (`entities/blood.ts`, `GHOUL_BLOOD*`): cada golpe salpica donde da y mancha todas las piezas que toque (`RotSprite.stain`). Va en el verde del relieve, propio de cada ghoul, así que gira con la pieza sin pasadas de más; una sola capa, opaca
  (`shaders/flesh.ts`). Sus cuatro rojos (`BLOOD_TONES`) se suman a la paleta y solo los gana lo que ya es casi ese color.
- **Sangre que cae** (`fx/gore.ts`, `BLOOD_*`): `onBleed` del ghoul y del personaje suelta gotas (golpe) o una sola (goteo: `Ghoul.leak`). Donde caen pintan el suelo en cuadros de 64 px anclados al mundo, que se aclaran cada 0,4 s y se borran vacíos. Las manchas usan el modo `painted` del shader de sprites (`uBury` = 2: el terreno no las tapa). Ojo: `house.ts` se hace sustituyendo texto de `sprite.ts`; si cambias la línea `if (covered(w)) {`, las casas dejan de dibujarse.
- **Tus golpes** (`arms.ts`, `PUNCH_COMBO`): el gesto es siempre el mismo directo, con un brazo y luego el otro (el de antes de rehacer el combate: es el que gusta). Se encadenan de tres en tres con ritmo y el tercero pega más; un clic adelantado más de `PUNCH_BUFFER` no cuenta. No hay golpe cargado, ni esquiva, ni rodar: se quitaron por recargados.
- **Le duele** (`GhoulBody.hurt`, `beat`): cada golpe se nota en su zona, uno en la pierna le hace cojear un momento y cansado va encorvado y jadeando. No hay miembros rotos: se quitaron, daban más problemas que juego.
- **El acecho** (`ghoul/prowl.ts`): a ratos no ataca. Te ronda desde 105-150 px (`round`) o, si estás en otro piso, te sigue por debajo (`below`), y acaba lanzándose a la carrera (`rush`). Va de muy lento a muy rápido (`GHOUL_PACE`) y cambia de paso cada 1-3 s (`GAITS`): el contraste es lo que lo hace divertido.
- **La altura** (`ghoul/ambush.ts`, `Ghoul.above`, `GHOUL_HIGH`): a ratos deja la pelea y se sube (`climb`); arriba te sigue por el borde, y si cabe la caída (`fits`: ni techo, ni suelo, ni pared de por medio) se asoma, se encoge y se te tira (`leap` con `Moves.high`). Si te quitas mientras carga, no salta; si te quitas en el aire, se estampa. Contigo en el sótano espera un rato junto al agujero (`guards`) y luego baja. Herido, prefiere huir hacia arriba. Solo dentro de casa, y no en la larga (no tiene pisos finos). Solo sube si desde ese piso hay desde dónde tirarse (`useful`); arriba va hacia ti (`coming`) y, si te quitas, te busca otra vez (`again`). Al tirarse atraviesa las tablas que pisa (`Player.pass`).
- **Escaparse** (`Ghoul.slip`, `dashT`): si le llueven golpes, al levantarse, tras atacar, o harto de estar pegado a ti (`brawl`), corre hacia atrás o te salta por encima (`Walk.vault`); ya lejos, se sube o se vuelve. En otro piso no se queda parado (`idle`).
- **Su miedo** (`ghoul/nerve.ts`, `GHOUL_NERVE`): `press` (lo que le cae ahora) hace que se cubra o recule de cara; `sore` (lo que lleva encima) que huya (`Ghoul.refuge`: el sitio más lejos al que llega antes que tú), coja aire y vuelva. Cubierto, los brazos paran lo de arriba; por abajo entra, y el tercer golpe se los abre. Tras parar uno, o acorralado, devuelve el revés. Cargando un ataque, los flojos solo lo retrasan.
- **Su rabia** (`Nerve.anger`, `mad`): los golpes seguidos se la suben (`fury`, `cool`). Al llegar al tope (sobre el tercero) carga un ataque que ya no le cortas; si le sigues pegando mientras, se mete en tus golpes (`Moves.through`), y si acierta a veces remata saltándote encima (`finish`). Sin aire tú, ataca antes. Un golpe suyo de pie te corta la serie (`Arms.jar`, `PUNCH_JAR`).
- **Quedar tocado** (`Player.stagger`, `reel`): tras un golpe las piernas no responden un rato; si en ese rato da con una pared se estampa (`slam`).
- **No atraviesa el suelo** (`contact.ts`): los puntos del ragdoll no tienen grosor, así que se corrige lo dibujado: el tronco sube y cada hueso gira lo justo para salir de la roca, poco a poco (`QUICK`). El tronco y las piernas, solo tirado, a gatas o de rodillas (`rest`): de pie, los pies son cosa de `gait.ts`. La física no se toca.
- **Los pies, pisando**: el ghoul dobla y saca mucho la cadera, así que le dice al andar dónde la tiene de verdad (`Gait.sway`): da el paso cuando no llega, no antes ni después. Un golpe no le mueve el pie apoyado; si la cadera se va más de lo que da la pierna, el cuerpo se queda (`Character.hold`). En cuesta, la cadera sube o baja para que las piernas ni se estiren ni se plieguen (`legroom`). Y si aun así un pie salta, `steady` reparte el salto del pie y la rodilla lo sigue.
- **Choque** (`touch`, `bodies.ts`): cabeza, pecho y tripa de los dos son bultos que no se pisan (`lumps`) y se reparten el empujón, salvo saltando por encima. Al que está tirado se le pisa y se aparta (`trample`). Tocar a uno dormido lo despierta.
- **En el suelo** (`downed.ts`, `character/scrap.ts`): se le puede pegar tirado o levantándose; se tapa y, a los `GHOUL_PINNED_HITS`, deja de poder retrasarse su levantarse, y a veces da un zarpazo a las piernas. Tú también pegas caído (levantándote no: `character.rising`): el brazo va encima de `getup.ts`, que no se toca.
- **Sin baile de píxeles** (`Pegs` en `pixelGrid.ts`, `Rig.frame`): un hueso casi quieto no cambia de píxel hasta apartarse claramente. Tirado o encima de ti (`loose`), cada pieza busca su píxel desde la cadera exacta y no desde la pieza de al lado, ya redondeada: al girar el cuerpo se contradecían y daban un paso adelante y otro atrás. El tobillo tiene su peso, como la cadera y la rodilla (`hinges.ts`), y a quien le caen encima se le sujetan codos y rodillas desde el primer fotograma (`jointed`).
- **El muerto se posa** (`ragdoll.ts`, `dead`): cae y rueda como cualquiera, pero cuanto más despacio y más apoyado, antes se frena, y a los 0,35 s quieto se duerme. Lo despierta un golpe, una pisada o quedarse sin suelo. Solo tiene un par de espasmos lentos (`shudder`). Dos cuerpos tirados se apartan hasta una velocidad (`shove`), no con un empuje fijo por fotograma, que hacía temblar.
- **Sin cortes al cambiar de postura**: lo que se suelta, se suelta con peso (`character/glide.ts`: arranca, frena y tiene tope de velocidad). Lo usan la espalda y la cadera al encajar golpes, y la cadera cuando el pie que la sujetaba se levanta (`Character.hold`). Al girarse con las piernas dobladas la rodilla pasa por delante, solapando muslo y espinilla (`ikTurn`, `legTo`), y la cadera nunca baja hasta el pie (`TIGHT`). En el suelo y levantándose, `ghoul/hinges.ts` tiene la última palabra: cadera y rodilla solo doblan por donde doblan. Al caer, el cuerpo físico parte de lo que se está viendo (`asDrawn`).
- **Levantarse** (`ghoul/rise.ts`, no el `getup.ts` del jugador): se incorpora sobre una mano con la otra delante de la cara, mete los pies debajo, carga y sube en guardia (~1 s). Con los pies ya debajo (`braced`), un golpe flojo de frente lo para y sigue subiendo.
- **Subir de piso** (`ghoul/climb.ts`): más de 32 px no se salta, se trepa: se encoge, brinca lo justo para agarrarse al canto, cuelga y se iza en dos tirones. Si le pegas colgado, se cae. Los saltos que quedan (`walk.ts`) buscan un arco que no toque el techo y, si no lo hay, no salta; el ataque de salto también se ajusta al techo (`Moves.lid`).
- **Pasito atrás** (`Nerve.hop`): ~20 px y sin darse la vuelta, si te echas encima, si le llueven golpes o para coger sitio antes de atacar. `Nerve.room` es el sitio que tiene detrás: 0 nada, 1 un paso, 2 recular.
- **Nada se despega** (`GhoulRig.join`): lo último antes de los píxeles. El cuello es una articulación con tope (`NECK`), así que ningún golpe ni gesto separa la cabeza. Tirado y levantándose, brazos y piernas llegan a la pose del cuerpo físico con muelle (`smooth`), los codos van siempre hacia atrás y la cabeza no se gira hasta que está de pie.
- **Caer** (`character/scramble.ts`, `SCRAMBLE_*`): tumbado, W, A o D te levantan ya andando hacia ese lado. Sin teclas, el levantarse de siempre.
- **Sin cortes**: al darse la vuelta, de cintura para arriba pasa de un lado a otro en `turnTime` (`Character.easeTurn`; el personaje lo tiene a 0). A gatas, cada mano va a su apoyo (`GhoulRig.put`) y el cuerpo baja con muelle (`low`).
- **Vida**: `GHOUL_LIFE` (26: unos 11 golpes); sin barra. La casa cuya semilla está en `Ghouls.dead` no saca otro en esa partida.
- **Muerto** (`die`, `rot`, `slump` en `ghoul.ts`): se desploma como ragdoll y nunca se queda sentado. Lo apartas al pasar, tropiezas un poco, le caes encima o le pegas. A los `GHOUL_CORPSE[0]` s empieza a consumirse, y tarda `[1]` s (`Ghoul.consume` → `GhoulRig.waste` → `RotSprite.erode`): cada pieza pierde píxeles a lo largo de unas grietas que se van abriendo, con el filo quemado. Las grietas van por el mundo, no por la pieza: las que se tapan se cortan por el mismo sitio y salen cachos enteros. Lo que deja de estar unido a algo que toque el suelo se suelta (`ghoul/crumbs.ts`): es un cuerpo rígido que gira, choca, se puede patear y se sigue quemando. Se mira unas once veces por segundo, sus imágenes se reaprovechan y uno quieto no calcula nada. De donde cae algo sale un hilo de humo (`onAsh` → `Dust.wisp`, `GHOUL_SMOKE`), que no mueve la rejilla del humo si está en otro sitio. Dentro de una casa el humo es de un marrón oxidado (`shaders/smoke.ts`, `DUST_INDOOR`): un tono medio que con poca luz ya se ve y con mucha no se quema, para que destaque en lo oscuro y delante de la pared alumbrada. Ojo: separarlo del fondo píxel a píxel hacía chispas.
- **El de pruebas** (`GHOUL_SPAWN`, `Ghouls.wild`): uno suelto donde se empieza; su «casa» es una caja invisible de 4000 px. Apagado: para verlo hay que ir a una casa, o ponerlo a true.
- **Los giros de las piezas** (`rotsprite.ts`) se preparan a ratos muertos (`warm`, 0,4 ms por fotograma y cuerpo) y sin lienzos: hacerlos de golpe en plena pelea daba tirones.
- **Quién va delante**: los ghouls se dibujan detrás del personaje; en la pelea, `drawGrip` da la silueta de su brazo y pierna de delante y `PlayerLayer.cover` la borra del personaje.
- **Encima de ti** (`rider.ts`): sentado, te sujeta el cuello y te aporrea la cabeza con el puño, callado y a compás. Con la mano del cuello te levanta la cabeza (`hoist`) y al dar te clava al suelo: los miembros saltan sueltos (`shock` en `under.ts`) y sale polvo. Tus puños lo echan hacia atrás y un momento no se agarra (`reel`). A los `GHOUL_BORED` s se le pasa: se mira las manos y se levanta (`leave`). Tus puñetazos desde abajo te levantan la espalda, le echan hacia atrás (se lleva la mano a la cara) y se acumulan en `rocked`: con 3-4 seguidos cae.
- **Llora** (`grief.ts`, `weep` en `ghoul.ts`): si estás en el suelo y lo tienes cerca, se mira las manos, te mira, y recula llorando (hipidos y lamento). Acaba al rato de levantarte o si le pegas. No ataca mientras tanto.
- **Ronchas** (`rash` en `skin.ts`): unas blanquecinas (`GHOUL_PALE`) y otras oscuras (`GHOUL_SPOT`, sin tirar a rojo: parecían sangre). Dos repartos por pieza guardados en el azul y medio verde del relieve, iguales para todos; el tinte de cada pieza dice cuánto se ve de cada uno, así que cada ghoul es distinto sin imágenes ni pasadas de más.
- **El mal rollo** (`dread.ts`): a ratos cortos se le calla todo (temblor, espasmos, respiración), se yergue con los brazos muertos y ladea la cabeza. Al pasar cerca de él dormido, al despertar
  (la cabeza se vuelve antes que el cuerpo), acechando, contigo en el suelo, en la salida y al volver a su rincón. Un golpe o un ataque suyo lo corta. A veces cojea así de derecho (`stiff`).
- **El relieve** (`skin.ts`): al cargar, de cada pieza sale otra imagen con su altura: solo el bulto. Los detalles son los de su dibujo, que manda siempre. `RotSprite.mirror` la
  hace girar con la pieza, `SpriteLayers.add(…, { relief })` las dibuja en una segunda imagen y `shaders/flesh.ts` ilumina con ella como carne (el rojo se corre bajo la piel, lo fino se transparenta, brillo húmedo: `GHOUL_BLEED`, `GHOUL_THIN`, `GHOUL_WET`), sin dejar que la sombra se coma el dibujo (`GHOUL_SHADE`), y frena la linterna
  sin perder contraste. Mandos: `GHOUL_RELIEF`, `GHOUL_FOLD`, `GHOUL_SHADE`, `GHOUL_BURN`. Nada de detalle fino (llagas, babas): era ruido.

## Rendimiento

**Varios hilos** (`gen/crew.ts`): hasta 6 (la mitad de los núcleos), todos con el mismo generador. Un macizo, las cuevas, una casa o una ruina los calcula uno solo y se lo cuenta a los demás, al hilo principal y a los de casas y nidos (`give`).
Cada encargo (`Job`) espera a lo que necesita (`needs`, `chunkNeeds`). Lo que se ve va antes que lo de por si acaso, que nunca ocupa todos los hilos. Se carga antes hacia donde se mueve la vista (`CHUNK_LEAD`, `AHEAD_TIME`).
Un trozo todo cielo o todo roca sale casi gratis (`plain`), y arena, musgo y pizarra se calculan en una muestra de cada dos (`coarse`).


**La carga** (la primera vez, en frío) es casi toda compilar shaders. Reglas para que no vuelva a crecer (de 17 a 3-4 s):

- `shaders/fixed.ts`: lo que sale de `config.ts` y no cambia jugando va en `FIXED` y `bake` lo escribe como constante. Los shaders derivados del de sprites (casa, ghoul, humo) hornean también lo de su material que no usan.
- Una función grande se llama desde **un solo sitio**: la gráfica la copia entera en cada llamada. Por eso `covered` y `rockCell` van dentro de un único bucle, y la linterna se calcula una vez por píxel (`lampAt`).
- Los bucles, con su tope de verdad (`k < int(uMudCount)`), no con el máximo y un `break`.
- `warmup.ts`: primero lo de la primera imagen; casas, ghouls, humo y barras (`LATER`) se compilan con el juego ya en marcha, salvo que haya una casa o un nido cerca (`LATER_REACH`).

- `warmup.ts` prepara también el shader de mallas de Pixi (raíces y props que se doblan): si no, la primera que aparecía daba un tirón de 150 ms.

**Lo caro del terreno**: en los shaders, `a ? f() : g()` hace las dos cuentas; lo que cuesta va en un `if` de verdad. Y las ruinas tienen el suyo (`TERRAIN_RUIN_FRAGMENT`, lo elige `Chunk.ruins`): con su código dentro, todo el terreno costaba el doble aunque no hubiera ninguna. Los dos salen de la misma función (`terrain(ruins)`).
**Al crear el mundo**: los ruidos de una rejilla, con `Grid` y `FbmGrid` (`house/noise.ts`), que dan lo mismo sin repetir cuentas (así va `wreckShape.ts`); y cada ruido, solo si aún puede cambiar el resultado (`bed`, en `massif.ts`).
**Antes de crear algo, lo barato**: si a una celda le falta terreno cargado, se mira primero (`Props.roomLoaded`); el musgo se creaba y se tiraba en cada fotograma.

**Nada de leer dibujos a mitad de partida**: `getImageData` de algo que está en la gráfica la espera (hasta 50 ms). Lienzos de lectura con `willReadFrequently`, y `keep` (rotsprite.ts) al cargar para lo que se estrena luego. El ghoul de cada casa se prepara por partes (`Ghouls.settle`), una por fotograma.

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
- **Abedules** (`Props.birch`, `BIRCH_*`): solo donde la hierba es naranja, a corros y con sitio entre uno y otro (`birchRoom`, `BIRCH_GAP`); derechos, más hundidos cuanta más cuesta, y nunca al borde de un cortado.
- **Raíces** (`entities/roots.ts`, `ROOT_*`): cuelgan de cualquier techo con hueco debajo: cuevas, sus entradas, salientes y casas (de los nidos no); donde hay poco, nacen más metidas en la roca y asoman menos, o sale otra más corta (`ROOT_KINDS`). Son cuerdas (puntos a distancia fija) que arrastra
  quien pasa (`Toucher`); solo se mueven las que se ven. Van en la capa `matte` (`under`): detrás de lo demás y tapadas por la fachada de las casas, sin pasadas nuevas. Con el mapa muy lejos no se crean (`MAP_FAR`): son muchísimas y frenaban el vuelo.
- Los props se doblan y se aplastan con el personaje y con las criaturas: cada criatura nueva solo tiene que ofrecer su `Toucher`
  (props.ts; ver `Critters.touchers`) y pasarse a `props.animate`.
- **Lo que no está cargado cuenta como roca**: lo que ande o se pose cerca del borde de un trozo tiene que mirar `world.isLoadedNear`, no solo `isLoaded` en su punto, o al cargarse el trozo de al lado se queda flotando.
- **Vida** (`health.ts`, `HEALTH`): `player.health`. La quitan todas las heridas (`Character.onHurt`, desde `wound`: golpes y caídas) y lo que se agarra a chupar (`Host.bear`). No vuelve sola: se come. Con algo con `food` en la mano y vida de menos, el clic lo come en vez de pegar (`hungry` y `eat` en `main.ts`; `character/eat.ts`, `EAT`): `EAT.bites` bocados que se le quitan al dibujo (`SoftSprite.bite`), y cura con el último. Con comida en la mano, la barra enseña hasta dónde llegaría (`uHeal`). A medias se deja si le dan, lanza o cambia de item; lo mordido se queda. Con el clic mantenido, sigue con el siguiente (`munch`). La barra es la primera de `fx/bars.ts`. A cero: `death` en `main.ts` lo tira (`Player.die`, `Character.expire`), funde a negro y usa el mismo viaje que el mapa (`teleport`) para que aparezca donde empezó.
- **Items** (`items.ts`, `ITEM_DEFS`, `ITEMS`): lo que se coge con el ratón. De momento solo la carne de bicho (`bug_meat`), que sueltan los insectos al morir (`BUG_MEAT`, `Morgue.onMeat`). Cada uno es un sólido con su contorno; posado, se duerme. Clic encima = cogerlo (y no se pega); lo lleva la mano por ese punto, gira según hacia dónde se mueva (`turn`) y al soltar sale con la velocidad de la mano. Si se atasca contra algo, su borde se suelta y sigue a la mano (`Items.ghost`, `ITEMS.slip`); llevado así al monitor, se guarda igual. Apretado contra la roca, la mano solo lo apoya (`press`) y, si no tira de lado, se queda clavado y quieto (`pinned`). Se empieza con el inventario vacío; la ñ (`GIVE_KEY`) añade una carne más. Los blandos (`soft`) se deforman: `render/softSprite.ts` es RotSprite con deformación, repintado solo cuando cambia. Van en la capa de los coleópteros (sin pasadas nuevas); el último cogido, en una `PlayerLayer` propia, pequeña, para que no tiemble respecto al ratón. Las casas son macizas para ellos salvo que hayan entrado con el personaje (`inside`). Más de `most`: desaparece el más viejo. No se guardan al recargar. Clic derecho sobre uno, o con él cogido, lo manda al inventario (`stash` en `main.ts`): su icono vuela a la última casilla. Si se mantiene, recoge todo lo que toque el ratón al pasar (`gather`, `Items.along`). Sin ninguno debajo, el clic derecho lanza.
- **Lanzar** (`character/toss.ts`, `TOSS`): clic derecho mantenido = apunta con el item elegido; al soltarlo, lo lanza. Codo atrás a la altura del hombro y mano arriba junto a la cabeza, el otro brazo por delante, piernas abiertas (`Gait.wide`). Al lanzar va por orden: cadera y tronco, codo, antebrazo. `lob` calcula la velocidad para que caiga donde apunta el ratón; si no llega, lo más lejos que pueda. Corriendo sale más fuerte. Mientras dura no hay puñetazos, ni topes de hombro y codo (`Flesh.wide`), y el monitor no sale. Si lo tiran, le dan fuerte o se va a otra ventana, no lanza y no lo pierde. Al gastarlo pasa a la mano otro igual, si queda. En la mano el item no gira nunca (`wield.ts`).
- **Inventario** (`inventory.ts`, `fx/monitor.ts`, `MONITOR`): un monitor que sale por la izquierda al llevar ahí el ratón. Un item que se arrastra dentro deja el mundo y pasa a ser su icono (`ITEM_DEFS.icon`); se mete en la casilla donde se suelta y las demás le hacen sitio; al sacarlo vuelve al mundo, en la mano. La primera casilla es siempre la de manos vacías (`null`). Rueda fuera: elige (`selected`, y el monitor se asoma un momento); dentro: mueve la lista. Clic: elige. Cada casilla es un `VhsArt`. El hierro (`fx/iron.ts`) se genera una vez en CPU, en dos imágenes (color y reflejo; hacia dónde mira y lo hundido): chapa con cascarilla, cantos pelados, remaches y óxido por edades con sus chorretones. El shader solo le da la luz: sol, cielo, y el reflejo del terreno de al lado leyendo su imagen ya pintada (sin pasadas nuevas); refleja la chapa, el óxido es mate. En los reflejos manda la forma grande (larguero redondeado, placa abombada), no los bollos: así el brillo es ancho y no salen puntos. La casilla elegida va en `MONITOR.chosen` (FFD400), y su item sale en la mano principal del personaje (`wield.ts`, `character.mainHand`): detrás del antebrazo, en la cuadrícula del cuerpo y sin girar. La barra y los puntos del peso están dibujados, pero no hacen nada. No se guarda al recargar.
- **Bichos muertos** (`corpse.ts`: `Morgue`, uno para las cochinillas y otro para coleópteros y crías): aguantan `CRITTER_LIFE`, `BEETLE_LIFE` y `BABY_LIFE`; heridos gotean (`Wound`). El golpe que mata lanza el cuerpo mucho más (`KILL_BLOW`), con más sangre y más cámara. El muerto es un sólido por cada pieza del dibujo, unidas con bisagras (XPBD, cuatro pasos por fotograma); posado, se duerme y no calcula nada. Se le patea al correr y se le puede pegar. A los `CREATURE_CORPSE` s se consume igual que el ghoul (`RotSprite.erode` y `Crumbs`). Muerto sobre la piel de un nido, sale primero al aire (`exit`); a medio salir de un agujero no muere. Los muertos no vuelven a salir en esa partida (`dead`).
- **Cochinillas** (`critters.ts`): la cabeza sigue el contorno de la roca (`march`) y guarda el camino; las siete placas y las patas
  van sobre él. Modos `crawl`, `ball` (disco con giro y rozamiento) y `open`. `arch` abomba cada placa para la luz. Los dibujos antiguos
  (`assets/palette/old_cochineal_*`) solo se cargan para calcular la paleta de 64 colores: si se quitan, cambian los colores del juego.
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

## Móvil

`core/touch.ts`: dos joysticks (HTML encima del lienzo), solo con pantalla táctil. El izquierdo pulsa las teclas de siempre (arriba W, abajo S, a tope Shift) y el derecho mueve la mira y pega al soltar; el juego no distingue. Arriba a la derecha, un botón con su letra por cada tecla suelta (F, J, T en el mapa, P, H, R): una tecla nueva se añade a la lista de `Keys`. De pie, el píxel se hace más pequeño para que quepan `TOUCH_MIN_WIDTH` px de ancho (`core/screen.ts`).
