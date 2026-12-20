// Todos los valores ajustables del juego van aquí.
// Todas las distancias están en píxeles de juego (1 píxel de juego = 1 punto de terreno).

// ── Pantalla ─────────────────────────────────────────────
// El juego ocupa toda la ventana. El tamaño del pixel es siempre un número entero
// de píxeles de pantalla, así nunca hay píxeles de distinto tamaño.
export const TARGET_GAME_HEIGHT = 360; // alto aproximado de la vista en píxeles de juego (más bajo = píxeles más grandes)
export const PIXEL_SCALE = 0;          // 0 = automático según TARGET_GAME_HEIGHT; o un entero fijo (2, 3, 4...)
// El terreno se dibuja aparte de los sprites, por eso puede tener un pixel más fino.
export const TERRAIN_PIXEL_SIZE = 3;   // píxeles de pantalla por píxel de terreno: 1 = lo más fino; 0 = igual que los sprites; 2, 3...

// ── Colores ──────────────────────────────────────────────
export const BACKGROUND_COLOR = 0x1a1a1f;      // cielo / fondo de superficie
export const SKY_TOP_COLOR = 0xffecb5;         // cielo, arriba de la pantalla
export const SKY_BOTTOM_COLOR = 0xff2e00;      // cielo, abajo de la pantalla
export const TERRAIN_TEXTURE = './assets/tiles/earthy_ground.png';   // textura de la roca (cada píxel de la imagen = un píxel de terreno)
export const SAND_TEXTURE = './assets/tiles/sand.png';               // textura de los parches de arena
export const MOSS_TEXTURE = './assets/tiles/yellow_moss.png';        // musgo del bioma de setas (capa sobre los suelos de las cuevas)
export const ROCK_COLOR = 0x7f6369;            // roca sólida
export const CAVE_BACKGROUND_COLOR = 0x2b2226; // hueco de cueva (aire bajo tierra)

// ── Luz ──────────────────────────────────────────────────
// La luz del sol sale del color del cielo, así que si el cielo cambia (atardecer, noche...) la luz cambia con él.
export const SUN_ANGLE = 25;                   // de dónde viene el sol: grados desde la vertical (positivo = desde la derecha)
export const SUN_FRONT = 0.55;                 // cuánto viene el sol "desde la cámara": más alto = las caras planas reciben más luz
export const SUN_SKY_MIX = 0.3;                // color del sol: 0 = el de arriba del cielo, 1 = el de abajo
export const SUN_INTENSITY = 1.6;              // fuerza del sol
export const AMBIENT_INTENSITY = 0.55;         // luz que llega de todo el cielo (rellena las sombras)
export const SKY_LIGHT_DEPTH = 64;             // píxeles bajo la superficie hasta los que llega la luz del cielo (máximo 64)
export const CAVE_AMBIENT = 0.08;              // luz que hay en las cuevas profundas, para que se vea algo (0 = negro total). Lleva el tono del cielo
export const ROCK_LIGHT_DEPTH = 30;            // píxeles que penetra la luz dentro de la roca desde su borde
export const ROCK_FADE_TAIL = 2.2;              // la luz más tenue de la roca se apaga del todo a ROCK_LIGHT_DEPTH × esto (corte menos evidente)
export const ROCK_FADE_DITHER = 0.8;           // tramado de píxeles al pasar de un tono a otro dentro de la roca (0 = corte seco)
export const ROCK_DEEP_LIGHT = 0.3;            // luz que queda en el interior de la roca, lejos de cualquier borde
export const ROCK_FADE_STONES = 1.5;            // cuánto siguen las piedras de la textura el paso a negro: 0 = corte liso, más alto = más orgánico
export const ROCK_FADE_NOTCH = 1;           // muescas en las piedras al fundirse en el negro (0 = bordes redondos, más alto = más mordidas)
export const EDGE_STONE_DEPTH = 2;           // en el borde del terreno se borran las juntas entre piedras hasta esta profundidad (píxeles; 0 = borde liso)
export const EDGE_STONE_CUT = 0.6;            // qué parte de la junta se borra: más alto = huecos más grandes entre piedras
export const CAVE_WALL_SHADOW = 1;             // luz del fondo de la cueva pegado a las paredes (1 = sin sombra, más bajo = sombra de contacto)
export const CAVE_WALL_SHADOW_WIDTH = 28;      // anchura de esa sombra (píxeles)
export const EDGE_BEVEL = 4;                   // anchura del bisel del borde del terreno (píxeles): el borde de arriba brilla y el de abajo hace sombra
export const EDGE_BEVEL_STRENGTH = 0.5;        // cuánto se inclina la luz en ese bisel
export const TEXTURE_NORMAL_STRENGTH = 0.4;     // relieve de la textura (el mapa de normales que se calcula de sus luces y sombras)
export const TEXTURE_NORMAL_BAKE = 3;          // relieve con el que se calcula ese mapa al cargar (más alto = piedras más marcadas)
export const LIGHT_STEPS = 6;                  // tonos de luz como mucho, contando el negro: negro, sombra, medio y luz (0 = degradado suave)
export const MAX_LIGHTS = 16;
// Sombras de las luces dinámicas: cada píxel lanza un rayo hacia cada luz por el campo del terreno, a saltos (sphere tracing)
export const SHADOW_STEPS = 32;                // saltos máximos por rayo (más = sombras correctas más lejos, pero más caro)
export const SHADOW_PENUMBRA = 7;              // borde de las sombras: más bajo = penumbra más ancha (se abre con la distancia al obstáculo)
export const SHADOW_SOFT = 6;                  // píxeles de roca que puede atravesar la luz antes de quedar en sombra total (borde de la sombra)
export const OCC_TEXEL = 2;                    // resolución del mapa de obstáculos: píxeles de juego por texel (más alto = más barato y menos preciso)
export const OCC_MARGIN = 256;                 // el mapa cubre también esto fuera de pantalla. Tiene que ser >= que el rayo más largo (si no, la luz se cuela)
export const TEST_LIGHT_KEY = 'KeyL';          // (pruebas) enciende una luz que sigue al ratón
// Mapa de luz: los rayos se calculan aquí, a baja resolución, y el terreno solo lo lee (mucho más barato)
export const LIGHTMAP_TEXEL = 2;               // píxeles de juego por texel del mapa de luz (más alto = más barato y más borroso)
export const SUN_RAY_LENGTH = 240;             // hasta dónde se busca si algo tapa el sol (píxeles). Da los haces que entran en las cuevas
export const SKY_RAYS = 5;                     // rayos hacia el cielo por texel: la luz difusa que se cuela por las entradas
export const SKY_RAY_LENGTH = 200;             // hasta dónde se busca el cielo (más = la luz entra más hondo en las cuevas)
export const SKY_RAY_SPREAD = 65;              // abanico de esos rayos, en grados desde la vertical
export const LIGHT_HAZE = 0.15;                 // polvo en el aire de las cuevas: lo visibles que son los haces de luz (0 = nada)

// ── Linterna ──
export const FLASHLIGHT_KEY = 'KeyF';          // enciende y apaga la linterna (apunta al ratón)
export const FLASH_RANGE = 300;                // alcance (píxeles)
export const FLASH_ANGLE = 17;                 // media apertura del cono (grados)
export const FLASH_SOFT = 4;                   // lo difuminado del borde del cono (grados)
export const FLASH_FRINGE = 0.8;               // separación de colores en el borde, como una lente (grados; 0 = sin)
export const FLASH_INTENSITY = 2.6;
export const FLASH_COLOR = 0xfff3dc;           // color del centro del haz (blanco cálido)
export const FLASH_EDGE_COLOR = 0xdcefe8;      // color hacia el borde (verdoso-azulado)
export const FLASH_RINGS = 0.08;               // anillos de la lente en el haz (0 = haz liso)
export const FLASH_STREAKS = 0.12;              // vetas e imperfecciones a lo largo del haz (0 = sin)
export const FLASH_SPOT_BRIGHTNESS = 1.0;      // brillo de la mancha que el haz dibuja en la pared del fondo, sobre el ratón
export const FLASH_SPOT_ELONGATION = 0.9;      // cuánto se alarga esa mancha en la dirección del haz cuanto más lejos (0 = siempre círculo)
export const FLASH_BEAM_AIR = 0.3;             // brillo del cono sobre la pared del fondo antes de la mancha (0 = solo la mancha)
export const FLASH_SOURCE_LIGHT = 0;         // luz en la boca de la linterna (ilumina al personaje y lo que tiene cerca)
export const FLASH_SOURCE_RADIUS = 120;
export const FLASH_SPOT_MIN = 22;              // radio mínimo de la mancha (con el ratón muy cerca no se queda en un puntito)
export const FLASH_SPILL = 0.2;               // luz dispersa fuera del cono: tenue pero cubre mucha más zona (0 = sin)
export const FLASH_SPILL_ANGLE = 120;           // cuántos grados más allá del borde del cono llega esa luz dispersa
export const FLASH_BOUNCE_LIGHT = 0.8;         // luz de rebote donde choca el centro del haz
export const FLASH_BOUNCE_RADIUS = 110;
export const CAVE_WALL_TEXTURE = 0.85;         // cuánto se ve la textura de la roca en el fondo de las cuevas (0 = color liso)
export const CAVE_WALL_BRIGHTNESS = 0.4;       // lo claro que es ese fondo respecto a la roca de delante                  // luces dinámicas (antorchas, fuego...) que puede haber a la vez en pantalla

// ── Mundo ────────────────────────────────────────────────
export const CHUNK_SIZE = 256;    // lado de un chunk, en píxeles
export const SEED = 12345;        // misma semilla = mismo mundo
export const NEW_SEED_KEY = 'KeyR';      // al pulsarla, se carga un mundo nuevo con una semilla aleatoria

// Cuántos chunks extra se cargan alrededor de la pantalla
export const CHUNK_LOAD_MARGIN = 1;
// Máximo de chunks generados por frame (para que no se trabe)
export const CHUNKS_PER_FRAME = 1;

// ── Generación: acabado del terreno ──────────────────────
// El terreno es un campo continuo que se calcula cada GEN_STEP píxeles y se interpola,
// así que los bordes salen suaves aunque este valor sea grande.
export const GEN_STEP = 4;                    // más bajo = más fiel pero más lento (debe dividir a CHUNK_SIZE)
export const EDGE_ROUGHNESS = 1;              // cuánto se irregulan los bordes, en píxeles de terreno
export const DIRT_ROUGHNESS = 1;             // borde granulado de la tierra (no la arena): cuánto entra y sale, en píxeles de terreno. Solo visual
export const DIRT_GRAIN_CLUMP = 1;          // 0 = granos sueltos de 1 píxel, 1 = grumos algo mayores
export const EDGE_ROUGHNESS_FREQUENCY = 0; // irregularidades por píxel de terreno (0 = bordes lisos, 0.3 = finas)
export const SURFACE_BG_MARGIN = 6;           // píxeles bajo la superficie a partir de los que el aire cuenta como cueva

// ── Generación: superficie ───────────────────────────────
export const SURFACE_LEVEL = 160;        // altura media de la superficie (y hacia abajo)
export const SURFACE_AMPLITUDE = 144;    // cuánto sube y baja la superficie
export const SURFACE_FREQUENCY = 0.0015; // más alto = colinas más cortas

// ── Generación: cuevas (gusanos que excavan, como los "carvers" de Minecraft) ───────────────
// Cada "gusano" avanza paso a paso y va vaciando elipses de tamaño variable. Se ramifican y acaban en salas.
export const REGION_WIDTH = 2400;             // el mundo se divide en celdas de este tamaño; cada celda tiene UNA sala
export const REGION_HEIGHT = 900;             // (todas las salas se unen con sus vecinas, así que no hay cuevas aisladas)
export const CAVERN_WIDTH_MIN = 160;          // semianchura de las salas (en píxeles): mínima y máxima
export const CAVERN_WIDTH_MAX = 380;
export const CAVERN_FLATNESS = 0.7;           // altura / anchura de las salas (0.4 = bastante bajas y anchas)
export const DIAGONAL_LINK_CHANCE = 0.5;      // probabilidad de un 2º túnel diagonal (siempre hay al menos uno a la derecha y otro diagonal)
export const CHAMBER_CHANCE = 0.8;            // probabilidad de que a mitad de cada túnel haya una sala intermedia (más blobs)
export const CHAMBER_SIZE = 0.8;             // tamaño de esas salas respecto a las principales
export const TUNNEL_RADIUS_MIN = 32;          // semialtura típica de un túnel (el túnel mide el doble de alto)
export const TUNNEL_RADIUS_MAX = 44;
export const TUNNEL_MIN_HEIGHT = 64;          // altura mínima libre de cualquier túnel, en píxeles (que quepa el jugador)
export const TUNNEL_WOBBLE = 22;              // cuánto serpentean los túneles, en píxeles (0 = rectos)
export const SHAFT_CHANCE = 0.55;             // probabilidad de que una sala tenga un pozo hacia la sala de abajo (visto desde abajo: una salida por el techo)
export const SHAFT_SURFACE_CHANCE = 0.5;      // probabilidad de pozo hacia la superficie en las salas poco profundas
export const SHAFT_WOBBLE = 70;               // cuánto serpentean los pozos, en píxeles (nunca rectos)
export const SHAFT_RADIUS = 42;               // semianchura de los pozos (mínimo 32: tiene que caber el jugador)
export const ENTRANCE_CHANCE = 0.6;           // probabilidad de que una sala poco profunda tenga entrada desde la superficie
export const ENTRANCE_MAX_DEPTH = 700;        // profundidad máxima de una sala con entrada

// Aspecto de las paredes
export const CAVE_SMOOTH_PASSES = 5;         // suavizado extra solo de las cuevas: redondea las uniones entre túneles y salas (0 = cortes secos)
export const CAVE_NOISE_AMPLITUDE = 12;       // deformación suave del contorno de las cuevas, en píxeles (0 = lisas)
export const CAVE_NOISE_FREQUENCY = 0.012;    // más alto = deformaciones más pequeñas
export const WALL_DETAIL_AMPLITUDE = 4;       // imperfecciones finas de las paredes, en píxeles (0 = lisas)
export const WALL_DETAIL_FREQUENCY = 0.035;   // tamaño de esas imperfecciones: más alto = más finas

// ── Generación: arena ────────────────────────────────────
// Parches de arena dentro del terreno. Es sólida como la roca; solo cambia el material.
export const SAND_FREQUENCY = 0.006;          // tamaño de los parches: más alto = parches más pequeños y más numerosos
// Bioma de musgo amarillo (y setas brillantes): zonas bajo tierra. Sus suelos llevan una capa de musgo.
export const MOSS_FREQUENCY = 0.0035;         // tamaño de las zonas: más alto = zonas más pequeñas y más numerosas
export const MOSS_AMOUNT = 0.22;              // cuánto terreno bajo tierra es bioma de musgo (0..1)
export const MOSS_MIN_DEPTH = 60;             // solo por debajo de tantos píxeles bajo la superficie
export const MOSS_GLOW = 0.35;                // brillo propio del musgo (se ve algo aunque no le dé la luz)
export const MOSS_DEPTH = 5;                  // grosor de la capa de musgo en los suelos (en techos y paredes, algo menos)
export const SAND_AMOUNT = 0.3;               // cuánta arena hay: 0 = nada, 0.5 = la mitad del terreno, 1 = todo
export const SAND_GRIT = 0.35;                // lo granulado que es el borde arena-roca: 0 = borde liso, más alto = más ancho y ruidoso
export const SAND_GRIT_CLUMP = 0.5;           // cuánto se agrupa ese ruido en grumos (0 = granos sueltos, 1 = solo grumos)

// ── Generación: limpieza ─────────────────────────────────
export const SMOOTH_PASSES = 2;               // pasadas de suavizado (quita picos y bordes feos)
export const REMOVE_FLOATING_ROCK = true;     // quitar trozos de roca flotando sueltos
export const FLOATING_ROCK_MAX_SIZE = 96;    // tamaño máximo (en píxeles) de trozo flotante que se borra
export const FILL_SMALL_HOLES = 1920;         // huecos cerrados con menos píxeles² que esto se rellenan

// ── Mapa alejado ─────────────────────────────────────────
export const MAP_KEY = 'KeyJ';              // mapa alejado con cámara libre (WASD); al salir vuelve al personaje
export const MAP_HOLD_TO_VIEW = false;      // false = pulsar para activar/desactivar, true = solo mientras la mantienes
export const MAP_ZOOM = 2;                  // cuántas veces más lejos (2 o 4; 4 ya carga bastante)
export const MAP_CHUNKS_PER_FRAME = 6;      // chunks que se generan por frame en el mapa (más = carga más rápido)
export const MAP_MARKER_COLOR = 0xffffff;   // color de la marca de "estás aquí"

// ── Cámara de prueba ─────────────────────────────────────
export const DEBUG_CAMERA_SPEED = 200; // píxeles de juego por segundo (WASD / flechas)

// ── Personaje ───────────────────────────────────────────────────────────────
export const PLAYER_SPEED = 60;               // velocidad al andar (píxeles de juego por segundo)
export const PLAYER_ACCEL = 700;              // lo rápido que arranca en el suelo
export const PLAYER_AIR_ACCEL = 300;          // control en el aire
export const PLAYER_FRICTION = 900;           // lo rápido que frena en el suelo al soltar la tecla
export const GRAVITY = 900;                   // píxeles/s²
export const JUMP_SPEED = 330;                // velocidad inicial del salto (con 900 de gravedad salta unos 60 px)
export const JUMP_HORIZONTAL = 130;          // impulso hacia delante al saltar con A o D pulsada (píxeles por segundo). Se conserva en el aire
export const JUMP_MIN_HEADROOM = 12;         // espacio libre que hace falta sobre la cabeza para poder saltar (píxeles)
export const MAX_FALL_SPEED = 700;
export const PLAYER_WIDTH = 14;               // caja de colisión del cuerpo
export const PLAYER_HEIGHT = 70;
export const PLAYER_CROUCH_HEIGHT = 58;      // altura de la caja agachado: pasa por túneles de ese alto (los de menos de PLAYER_HEIGHT los pasa solo agachado)
export const RUN_SPEED_MULT = 1.9;            // velocidad al correr (multiplica a PLAYER_SPEED)
export const PLAYER_CROUCH_SPEED = 0.6;       // velocidad al ir agachado (multiplica a PLAYER_SPEED)
export const SLOPE_SLOWDOWN = 0.6;            // cuánto frena una cuesta: a pendiente 1.0 (45°) pierde esta fracción de la velocidad
export const SLOPE_SPEED_MIN = 0.45;          // la velocidad nunca baja de esta fracción por la cuesta
export const CROUCH_DROP = 13;                // cuánto baja la pelvis al agacharse (píxeles)
export const CROUCH_HUNCH = 0.45;             // agachado: cuánto se encorva el torso hacia delante (radianes)
export const CROUCH_LEG_MIN = 6;              // agachado: distancia mínima cadera-tobillo (las rodillas se doblan más que de pie)
export const PLAYER_STEP_UP = 2;              // píxeles que sube por cada píxel que avanza (1 = pendientes de 45°, 2 = 63°)
export const PLAYER_LEDGE = 6;                // escalones de hasta tantos píxeles los sube de golpe (y sin saltar)
// Equilibrio y tropiezos. El equilibrio es un valor oculto (0..1) que sube con lo que desestabiliza y baja solo.
// Mientras no llega a STUMBLE_AT no se nota nada; al llegar, tropieza.
export const STUMBLE_AT = 0.6;                // a partir de aquí tropieza
export const BALANCE_RECOVER = 0.5;           // lo que se recupera por segundo
export const STUMBLE_SLOPE = 0.6;             // corriendo cuesta abajo por encima de esta pendiente se va desequilibrando...
export const STUMBLE_SLOPE_RATE = 3;          // ...a este ritmo (por segundo y por cada 1.0 de pendiente de más)
export const STUMBLE_LAND_VY = 330;           // aterrizar más rápido que esto desequilibra...
export const STUMBLE_LAND_RANGE = 400;        // ...y esto más rápido ya es tropiezo seguro (corriendo, x1.6)
export const STUMBLE_HIT_SPEED = 60;          // chocar con roca yendo más rápido que esto desequilibra...
export const STUMBLE_HIT_RANGE = 60;          // ...y esto más rápido ya es tropiezo seguro
export const STUMBLE_STEP = 4;                // corriendo, subir o bajar un escalón de más de tantos píxeles desequilibra un poco
export const STUMBLE_TIME = 0.55;             // lo que dura el tropiezo (s)
export const STUMBLE_SPEED_LOSS = 0.45;       // velocidad que pierde al tropezar
export const STUMBLE_PITCH = 0.5;             // cuánto se le va el torso hacia delante (radianes)
export const PLAYER_STEP_DOWN = 8;            // baja pegado al suelo en bajadas de hasta tantos píxeles (para no "volar" en pendientes)
export const UNLIT_KEY = 'KeyH';              // quita y pone la iluminación (para ver el terreno con sus colores tal cual)
export const CAMERA_LOOK = 0.25;               // la cámara se adelanta hacia el ratón: con el ratón en el borde, esta fracción de media pantalla
export const CAMERA_LOOK_SMOOTH = 8;           // lo suave que va ese desplazamiento (más bajo = más suave)
export const CAMERA_LOOK_DEADZONE = 0.12;      // cerca del centro de la pantalla el ratón no mueve la cámara
export const CAMERA_FOLLOW = 18;              // lo rápido que la cámara sigue al personaje

// Animación procedural
export const HIP_HEIGHT = 35;                 // altura de la pelvis sobre los pies (las piernas miden 30: de pie van casi rectas y se doblan al andar)
export const FOOT_SPACING = 4;                // separación de cada pie respecto al centro, parado
export const STRIDE_LENGTH = 36;              // píxeles que avanza el cuerpo en dos pasos. Más largo = pasos más lentos y más abiertos
export const STEP_HEIGHT = 2.5;               // cuánto levanta el pie en cada paso (píxeles)
export const FOOT_ROLL = 0.35;                // cuánto gira el pie al despegar y al aterrizar (radianes)
export const WALK_BOB = 1;                  // cuánto sube y baja el cuerpo al andar (píxeles)
export const SLOPE_DIP = 3;                   // cuánto baja la pelvis en una cuesta (píxeles por cada 1.0 de pendiente)
export const LEG_MIN_BEND = 14;               // lo más que se doblan las piernas: distancia mínima cadera-tobillo (píxeles; más alto = se doblan menos, pero el cuerpo da más tirones)
export const SLOPE_STRIDE_MIN = 0.3;          // en cuestas muy fuertes el paso se acorta hasta esta fracción
export const SLOPE_HALFLIFE = 0.05;           // lo rápido que se adapta el paso a la cuesta (segundos, más alto = más lento)
export const FOOT_RISE_MAX = 10;              // cuánto más alto que el cuerpo puede apoyar un pie (píxeles). En cuestas fuertes el paso se acorta
export const FOOT_DROP_MAX = 6;               // cuánto más bajo (la pierna casi no puede estirar más)
export const FAR_LIMB_TINT = 0xb4b4b4;        // tinte del brazo y la pierna del lado lejano (los que van por detrás del cuerpo)

// Suavizado: son medias vidas, en segundos. Es el tiempo que tarda en recorrer la mitad de lo que le falta.
// Más alto = más lento y suave; 0 = instantáneo.
export const PELVIS_HALFLIFE = 0.09;         // la pelvis siguiendo a los pies
export const POSE_HALFLIFE = 0.07;            // brazos, inclinación del torso y agacharse
export const AIR_HALFLIFE = 0.06;             // mezcla entre la pose del suelo y la del aire
export const IMPACT_HALFLIFE = 0.13;          // lo que dura el encogerse al aterrizar y el estirarse al saltar

// Salto y aterrizaje: empujones al muelle de la pelvis, no poses nuevas
export const JUMP_EXTEND = 130;               // cuánto se estira el cuerpo al despegar (son unos 4 px)
export const LAND_SQUASH = 0.45;              // cuánto se encoge al aterrizar, por cada unidad de velocidad de caída
export const LAND_SQUASH_MAX = 260;           // tope de ese encogimiento (unos 8 px)
export const AIR_TUCK_UP = 9;                 // cuánto recoge las piernas al subir (píxeles)
export const AIR_TUCK_DOWN = 1;               // y al caer: casi nada, para que los pies toquen justo al tocar el suelo
export const AIR_LEG_SPREAD = 9;              // en un salto con carrerilla, cuánto se separan los pies (uno delante y otro detrás)
export const AIR_LEG_HALFLIFE = 0.06;         // lo rápido que las piernas pasan a la pose del aire

export const ARM_SWING = 0.5;                 // cuánto se balancean los brazos al andar (ángulo máximo, en radianes)
export const ARM_ELBOW = 0.15;                // flexión del codo parado; al ir hacia delante se dobla más
export const ARM_AIR_RISE = -0.5;             // ángulo de los brazos al subir (negativo = hacia atrás)
export const ARM_AIR_FALL = 0.35;             // y al caer (positivo = hacia delante)
export const SLOPE_TILT = 0.25;                // cuánto se inclina la parte de arriba del cuerpo hacia la cuesta (radianes por cada 1.0 de pendiente)
export const SLOPE_TILT_MAX = 0.2;            // inclinación máxima (radianes, ~11°)
export const HEAD_LAG = 0.06;                 // la cabeza sigue al cuerpo con este retraso (s): rebote más vivo al trotar y al aterrizar
export const BODY_LEAN = 0.03;                // cuánto se inclina el torso hacia delante al ir rápido

// ── Correr ──
export const RUN_MIN_SPEED = 80;              // por debajo de esta velocidad se anima como andar aunque se pulse correr (px/s)
export const RUN_MAX_SLOPE = 0.6;             // en cuestas más empinadas que esto no se corre (1.0 = 45°)
export const RUN_STRIDE = 80;                 // píxeles que avanza el cuerpo en un ciclo completo (dos pasos). Más largo = zancada más larga y lenta
export const RUN_SWING_FRACTION = 0.62;       // parte del ciclo que cada pie va en el aire. Más de 0.5 = hay fase de vuelo con los dos pies sin tocar suelo
export const RUN_LAND = 0.45;                 // dónde pisa el pie: qué parte del apoyo queda por delante de la cadera (el resto, por detrás al despegar)
export const RUN_TRAIL = 20;                  // cuánto se estira la pierna hacia atrás justo después de despegar (píxeles)
export const RUN_KICK_HEIGHT = 15;            // cuánto sube el talón hacia el glúteo (píxeles sobre el suelo)
export const RUN_KNEE_HEIGHT = 12;            // altura del pie cuando la rodilla tira hacia delante
export const RUN_REACH = 17;                  // cuánto se estira la pierna por delante antes de pisar (píxeles)
export const RUN_LEG_MIN = 10;                // lo máximo que se dobla la pierna al correr (menor que LEG_MIN_BEND: se dobla más)
export const RUN_HIP_DROP = 3;                // cuánto baja la pelvis al correr respecto a andar (píxeles)
export const RUN_BOB = 3;                   // cuánto sube y baja el cuerpo en cada zancada (píxeles)
export const RUN_LEAN = 1.5;                  // inclinación extra del torso hacia delante al correr (píxeles; mucho = chepa)
export const RUN_ARM_SWING = 1.0;             // balanceo de los brazos al correr (radianes)
export const RUN_ELBOW_FWD = 1.2;             // codo con el brazo delante (radianes: más = más doblado)
export const RUN_ELBOW_BACK = 0.2;            // codo con el brazo detrás (casi estirado)
export const RUN_HALFLIFE = 0.1;              // lo rápido que se mezcla la pose de andar con la de correr

// ── Props (árboles, arbustos, rocas) ──
// Salen sobre la superficie según la semilla. La superficie se divide en tramos de PROP_SLOT píxeles; en cada tramo
// hay un prop con probabilidad PROP_CHANCE. maxSlope: pendiente máxima donde puede salir (1 = 45°).
// tilt: cuánto se inclina con el suelo (0 = recto hacia arriba, 1 = sigue la pendiente). sink: píxeles que se entierra.
// far: se dibuja detrás de los demás props (los árboles grandes).
// sway: cuánto mueve el viento la copa (píxeles). bend: si se dobla al pasar por encima (hierbajos, arbustos).
// crown: desde qué altura se mueve con el viento (0 = todo, desde la base; 0.45 = solo la copa, por encima del 45 %).
// plant: deja pasar la luz por sus partes finas (subsurface scattering). cave: sale en las cuevas (en suelo, paredes o techo) en vez de en la superficie. glow: brilla y da luz.
export const WIND_STRENGTH = 1;               // fuerza general del viento (0 = sin viento)
export const WIND_GUST_SPEED = 0.25;          // lo rápido que van y vienen las rachas
// Luz de los sprites (personaje y props): se les simula un mapa de normales a partir de su forma y su brillo.
export const SPRITE_RELIEF = 2.2;             // cuánto relieve (0 = planos)
export const PLANT_SSS = 0.55;                // luz que atraviesa las plantas por sus partes finas (subsurface scattering)
export const SSS_TINT: [number, number, number] = [1.0, 0.62, 0.32];   // color de esa luz (cálida, como a través de hojas secas)
export const PROP_SLOT = 36;
export const PROP_CHANCE = 0.4;
export const PROP_JITTER = 0.8;               // cuánto se mueve dentro de su tramo (0 = en el centro, 1 = en cualquier sitio)
export const CAVE_PROP_CELL = 40;             // cuevas: tamaño de las celdas de la rejilla (una seta como mucho por celda)
export const CAVE_PROP_CHANCE = 0.55;         // probabilidad de que una celda tenga prop (si cae cerca de una pared y en su bioma)
export const CAVE_PROP_MIN_DEPTH = 40;        // solo por debajo de tantos píxeles bajo la superficie
export const PROP_SPAWN_MARGIN = 220;         // se crean un poco antes de entrar en pantalla (píxeles)
export const PROPS: {
  name: string; weight: number; maxSlope: number; tilt: number; sink: number; far?: boolean; sway: number; bend?: boolean;
  crown?: number; cave?: boolean; plant?: boolean; glow?: { color: number; radius: number; intensity: number };
}[] = [
  { name: 'dead_tree', weight: 0.6, maxSlope: 0.45, tilt: 0.2, sink: 9, far: true, sway: 3, crown: 0.4, plant: true },
  { name: 'crooked_dead_tree', weight: 0.6, maxSlope: 0.45, tilt: 0.2, sink: 9, far: true, sway: 3, crown: 0.4, plant: true },
  { name: 'big_dead_bush', weight: 0.8, maxSlope: 0.6, tilt: 0.35, sink: 3, far: true, sway: 4, bend: true, crown: 0.1, plant: true },
  { name: 'dead_bush', weight: 2.5, maxSlope: 0.9, tilt: 0.6, sink: 2, sway: 2, bend: true, plant: true },
  { name: 'rock', weight: 2.5, maxSlope: 1.4, tilt: 1, sink: 3, sway: 0 },
  { name: 'tall_rock', weight: 1.5, maxSlope: 1.1, tilt: 1, sink: 3, sway: 0 },
  { name: 'glowing_mushrooms', weight: 1, maxSlope: 99, tilt: 1, sink: 2, sway: 0, bend: true, cave: true, glow: { color: 0xffd860, radius: 48, intensity: 1.1 } },
];

// ── Agua (charcos en la superficie) ──
// El generador excava cubetas pequeñas en zonas planas de la superficie (siempre las mismas para una semilla) y se
// llenan de agua si no hay ninguna cueva cerca que las corte. La superficie solo se menea (como en Rain World).
export const POOL_CELL = 380;                 // la superficie se divide en tramos de tantos píxeles; como mucho una cubeta por tramo
export const POOL_CHANCE = 0.75;              // probabilidad de que un tramo tenga cubeta (si es plano)
export const POOL_WIDTH: [number, number] = [44, 90];   // anchura de la cubeta (mín, máx)
export const POOL_DEPTH: [number, number] = [9, 16];    // profundidad (mín, máx)
export const POOL_FLATNESS = 8;               // el terreno alrededor no puede subir o bajar más de tantos píxeles (zona plana)
export const POOL_SCAN_MARGIN = 260;          // se preparan un poco antes de entrar en pantalla
// Agua subterránea: charcas en las hondonadas del suelo de las cuevas
export const CAVE_POOL_CELL = 220;            // la zona de cuevas se divide en celdas; como mucho una charca por celda
export const CAVE_POOL_CHANCE = 0.45;         // probabilidad de que una celda busque charca
export const CAVE_POOL_MIN_DEPTH = 80;        // por debajo de la superficie
export const CAVE_POOL_MAX_DEPTH = 22;        // profundidad máxima del agua
export const MUD_WIDTH = 14;                  // grosor del barro alrededor del agua (píxeles)
export const MUD_TEXTURE = './assets/tiles/mud.png';
export const GRASS_TEXTURE = './assets/tiles/grass.png';
export const GRASS_DEPTH = 6;                 // grosor del musgo de la superficie (píxeles de terreno)
export const GRASS_AMOUNT = 0.55;             // parte de la superficie con musgo (0 = nada, 1 = todo)
export const WATER_COLOR = 0x1d333a;          // color del agua cerca de la superficie
export const WATER_DEEP_COLOR = 0x05090c;     // color en lo hondo (gradiente según la profundidad)
export const WATER_DISTORT = 1.2;             // distorsión de lo que se ve a través (píxeles de juego)
export const WATER_SPRING = 60;               // lo que tira cada columna de vuelta al reposo
export const WATER_DAMPING = 2.5;             // lo que tarda en calmarse (más alto = se calma antes)
export const WATER_SPREAD = 900;              // lo que se contagia el movimiento a las columnas vecinas (la onda)
export const WATER_SPLASH = 2.6;               // cuánto la agita el personaje

// ── Agarrarse a bordes ──
export const LEDGE_ENABLED = false;           // desactivado por ahora (el código sigue ahí: true para volver a tenerlo)
// Al saltar contra un borde, o al caer por un despeñadero, se agarra con la mano de atrás. Arriba (W / espacio) sube,
// abajo (S) se suelta.
export const LEDGE_REACH_UP = 8;              // hasta cuántos píxeles por encima de la cabeza alcanza el borde
export const LEDGE_REACH_DOWN = 18;           // y por debajo (al caer deprisa pasa varios píxeles por fotograma)
export const LEDGE_HANG_DROP = 66;            // colgado: los pies quedan tantos píxeles por debajo del borde
export const LEDGE_MIN_DROP = 40;             // solo si debajo hay un buen hueco (un escalón no es un despeñadero)
export const LEDGE_CLIMB_TIME = 0.9;          // lo que tarda en subir (manteniendo W)
export const LEDGE_COMMIT = 0.6;               // pasado este punto de la subida (el cuerpo ya está arriba) termina solo
export const LEDGE_SLIP_TIME = 0.5;           // al soltar W a medias, lo que tarda en volver a quedar colgado
export const LEDGE_REGRAB = 0.35;             // al soltarse, tiempo sin volver a agarrarse

// ── Jetpack ──
// En el aire, volver a pulsar W (o pulsarla al caer) lo enciende mientras se mantiene. Empuja hacia arriba y hacia el lado
// que se pulse (A / D), y el cuerpo se inclina hacia donde empuja.
export const JET_ACCEL = 1250;                // empuje hacia arriba (píxeles/s²; la gravedad es 900)
export const JET_BRAKE = 2200;                // empuje extra mientras se cae: frena la caída enseguida
export const JET_SIDE_ACCEL = 260;            // empuje de lado (con A / D)
export const JET_MAX_RISE = 140;              // velocidad máxima subiendo
export const JET_MAX_SIDE = 100;              // velocidad máxima de lado
export const JET_SPOOL = 0.15;                // lo que tarda el motor en llegar a tope al encenderlo (segundos)
export const JET_TILT = 0.4;                  // inclinación del cuerpo hacia donde empuja (radianes)

// ── Criaturas: cochinillas ──
// Andan pegadas a la roca (suelos, paredes y techos), vagan sin rumbo y se apartan si el jugador se acerca muchísimo.
export const CRITTER_CELL = 260;              // el mundo se divide en celdas; como mucho una cochinilla por celda
export const CRITTER_CHANCE = 0.35;           // probabilidad de que una celda tenga cochinilla
export const CRITTER_MAX = 14;                // cuántas a la vez como mucho
export const CRITTER_SPEED = 9;               // velocidad andando (píxeles por segundo)
export const CRITTER_FLEE_SPEED = 26;         // velocidad apartándose del jugador
export const CRITTER_FLEE_DIST = 22;          // a qué distancia del jugador se aparta
export const CRITTER_CEILING_DROP = 0.35;     // en el techo, probabilidad de soltarse del susto
export const CRITTER_GRAVITY = 700;           // gravedad en ragdoll
export const CRITTER_CEILING_SPAWN = 0.6;     // probabilidad de aparecer en el techo (si no, en el suelo)
export const CRITTER_PUSH = 1.1;              // cuánto de la velocidad del jugador les pasa al chocar (empujones y patadas)
export const CRITTER_DOME = 2.0;              // relieve de cúpula del caparazón con la luz (0 = plano)
export const CRITTER_CAVE_DEPTH = 50;         // solo aparecen en cuevas: al menos esto por debajo de la superficie
