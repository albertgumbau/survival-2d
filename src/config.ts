// Todos los valores ajustables del juego van aquí.
// Todas las distancias están en píxeles de juego (1 píxel de juego = 1 punto de terreno).

// ── Pantalla ─────────────────────────────────────────────
// El juego ocupa toda la ventana. El tamaño del pixel es siempre un número entero
// de píxeles de pantalla, así nunca hay píxeles de distinto tamaño.
export const TARGET_GAME_HEIGHT = 360; // alto aproximado de la vista en píxeles de juego (más bajo = píxeles más grandes)
export const TOUCH_MIN_WIDTH = 240;    // con el móvil de pie: lo menos que se ve de ancho (píxeles de juego)
export const TOUCH_STICK = 52;         // joysticks del móvil: radio (px de la página)...
export const TOUCH_RUN = 0.98;         // ...a partir de dónde se corre (1 = el borde)...
export const TOUCH_AIM_HOLD = 0.35;    // ...y lo que sigue apuntando al soltar el de pegar (s)
export const TOUCH_KEY = 32;           // botones con las letras de las teclas: lado (px de la página)
export const LATER_REACH = 500;        // al cargar: con una casa o un nido a menos de tantos px de la vista se espera también a sus shaders
export const PIXEL_SCALE = 0;          // 0 = automático según TARGET_GAME_HEIGHT; o un entero fijo (2, 3, 4...)
// El terreno se dibuja aparte de los sprites, por eso puede tener un pixel más fino.
export const TERRAIN_PIXEL_SIZE = 3;   // píxeles de pantalla por píxel de terreno: 1 = lo más fino; 0 = igual que los sprites; 2, 3...

// ── Colores ──────────────────────────────────────────────
export const BACKGROUND_COLOR = 0x1a1a1f;      // cielo / fondo de superficie
export const SKY_TOP_COLOR = 0xffecb5;         // cielo, arriba de la pantalla
export const SKY_BOTTOM_COLOR = 0xff2e00;      // cielo, abajo de la pantalla
export const TERRAIN_TEXTURE = './assets/tiles/earthy_ground.png';   // textura de la roca (cada píxel de la imagen = un píxel de terreno)
export const SAND_TEXTURE = './assets/tiles/sand.png';               // textura de los parches de arena
export const ROCK_COLOR = 0x7f6369;            // roca sólida
export const CAVE_BACKGROUND_COLOR = 0x2b2226; // hueco de cueva (aire bajo tierra)

// ── Luz ──────────────────────────────────────────────────
// La luz del sol sale del color del cielo, así que si el cielo cambia (atardecer, noche...) la luz cambia con él.
export const SUN_ANGLE = 25;                   // de dónde viene el sol: grados desde la vertical (positivo = desde la derecha)
export const SUN_FRONT = 0.55;                 // cuánto viene el sol "desde la cámara": más alto = las caras planas reciben más luz
export const SUN_SKY_MIX = 0.3;                // color del sol: 0 = el de arriba del cielo, 1 = el de abajo
export const SUN_INTENSITY = 1.6;              // fuerza del sol
export const LIGHT_SATURATION = 0.88;          // cuánto color del cielo llevan el sol y la luz ambiente (1 = todo, 0 = luz blanca)
export const LIGHT_KNEE = 0.7;                 // a partir de este brillo, lo iluminado se comprime sin cambiar de tono (si no, el naranja se quema a amarillo)
export const LIGHT_BURN = [1.0, 0.9, 0.7];      // hacia qué color se va lo que se pasa de brillo (crema)
export const AMBIENT_INTENSITY = 0.55;         // luz que llega de todo el cielo (rellena las sombras)
export const CAVE_AMBIENT = 0.04;              // luz que hay en las cuevas profundas, para que se vea algo (0 = negro total). Lleva el tono del cielo
export const ROCK_LIGHT_DEPTH = 30;            // píxeles que penetra la luz dentro de la roca desde su borde
export const ROCK_FADE_TAIL = 2.2;              // la luz más tenue de la roca se apaga del todo a ROCK_LIGHT_DEPTH × esto (corte menos evidente)
export const ROCK_FADE_DITHER = 0.8;           // tramado de píxeles al pasar de un tono a otro dentro de la roca (0 = corte seco)
export const ROCK_DEEP_LIGHT = 0.3;            // luz que queda en el interior de la roca, lejos de cualquier borde
export const ROCK_FADE_STONES = 1.5;            // cuánto siguen las piedras de la textura el paso a negro: 0 = corte liso, más alto = más orgánico
export const ROCK_FADE_NOTCH = 1;           // muescas en las piedras al fundirse en el negro (0 = bordes redondos, más alto = más mordidas)
export const CAVE_WALL_SHADOW = 1;             // luz del fondo de la cueva pegado a las paredes (1 = sin sombra, más bajo = sombra de contacto)
export const CAVE_WALL_SHADOW_WIDTH = 28;      // anchura de esa sombra (píxeles)
export const EDGE_BEVEL = 4;                   // anchura del bisel del borde del terreno (píxeles): el borde de arriba brilla y el de abajo hace sombra
export const EDGE_BEVEL_STRENGTH = 0.5;        // cuánto se inclina la luz en ese bisel
export const TEXTURE_NORMAL_STRENGTH = 0.4;     // relieve de la textura (el mapa de normales que se calcula de sus luces y sombras)
export const TEXTURE_NORMAL_BAKE = 3;          // relieve con el que se calcula ese mapa al cargar (más alto = piedras más marcadas)
export const LIGHT_STEPS = 6;                  // tonos de luz como mucho, contando el negro: negro, sombra, medio y luz (0 = degradado suave)
export const LIGHT_DARK_STEPS = 2;             // el tono más oscuro se parte en estos: la luz tenue de cuevas y edificios se apaga poco a poco
// Que se distinga el terreno (lo que se pisa) de la pared del fondo
export const BACK_SHADOW = 0.45;            // luz del fondo justo detrás del terreno: la sombra que echa sobre él (1 = sin sombra)
export const BACK_SHADOW_WIDTH = 16;        // hasta dónde llega esa sombra (píxeles)
export const EDGE_RIM = 0.25;                  // filo de luz en el borde del terreno: cuánta luz de más (0 = nada)
export const BACK_TINT = [0.84, 0.9, 1.0];   // color del fondo: más oscuro y frío que el terreno, para que quede lejos
export const BACK_BASE = 0.6;                  // luz de base de todo el fondo (formaciones y cuevas): oscuro salvo donde le da el sol
export const BACK_RELIEF = 0.5;                // relieve de las piedras del fondo (el terreno tiene más)
export const ROCK_VARIATION = 0.14;            // manchas grandes más claras y más oscuras en el terreno (0 = todo igual)
export const MAX_LIGHTS = 16;
export const LIGHT_SWAP = 0.4;                 // con más luces que sitios, lo que tarda una en apagarse y otra en encenderse (s)
// Sombras de las luces dinámicas: cada píxel lanza un rayo hacia cada luz por el campo del terreno, a saltos (sphere tracing)
export const SHADOW_STEPS = 32;                // saltos máximos por rayo (más = sombras correctas más lejos, pero más caro)
export const SHADOW_PENUMBRA = 5;              // borde de las sombras: más bajo = penumbra más ancha (se abre con la distancia al obstáculo)
export const SHADOW_SOFT = 6;                  // píxeles de roca que puede atravesar la luz antes de quedar en sombra total (borde de la sombra)
export const OCC_TEXEL = 2;                    // resolución del mapa de obstáculos: píxeles de juego por texel (más alto = más barato y menos preciso)
export const OCC_MARGIN = 528;                 // el mapa cubre también esto fuera de pantalla. Tiene que ser >= que el rayo más largo (si no, la luz se cuela) y que lo que miran los haces y los huecos de la pared de los badlands (SHAFT_SAMPLES × SHAFT_STEP + 16 + 24 + 288)
// Mapa de luz: los rayos se calculan aquí, a baja resolución, y el terreno solo lo lee (mucho más barato)
export const LIGHTMAP_TEXEL = 2;               // píxeles de juego por texel del mapa de luz (más alto = más barato y más borroso)
export const SUN_RAY_LENGTH = 256;             // hasta dónde se busca si algo tapa el sol (píxeles). Da los haces que entran en las cuevas
export const SKY_RAYS = 5;                     // rayos hacia el cielo por texel: la luz difusa que se cuela por las entradas
export const SKY_RAY_LENGTH = 200;             // hasta dónde se busca el cielo (más = la luz entra más hondo en las cuevas)
export const SKY_RAY_SPREAD = 65;              // abanico de esos rayos, en grados desde la vertical
// Luz indirecta: propagación de verdad, con rebotes en las paredes y dispersión en el aire (ver GATHER_FRAGMENT)
export const GI_TEXEL = 8;                     // píxeles de juego por celda de la rejilla de luz indirecta
export const GI_MARGIN = 200;                  // la rejilla cubre también esto fuera de pantalla: la luz de fuera de la vista también rebota
export const GI_RAYS = 32;                     // direcciones que mira cada celda (más = más fina y más cara)
export const GI_STEPS = 18;                    // saltos máximos de cada una
export const GI_REACH = 260;                   // el aire apaga la luz a esta distancia (px): más alto = entra más hondo en cuevas y edificios
export const GI_BLEND = 0.4;                   // cuánto de la luz indirecta nueva entra en cada pasada (más bajo = cambia más suave)
export const GI_STRENGTH = 2.4;                // fuerza de la luz indirecta del cielo bajo techo
export const GI_ALBEDO = 0.55;                 // qué parte de la luz devuelven las paredes en cada rebote
export const GI_AIR = 0.0035;                  // luz que dispersa el aire iluminado (el haz del sol y el de la linterna), por píxel
export const LIGHT_HAZE = 0.15;                 // polvo en el aire de las cuevas: lo visibles que son los haces de luz (0 = nada)

// ── Linterna ──
export const FLASHLIGHT_KEY = 'KeyF';          // enciende y apaga la linterna (apunta al ratón)
export const FLASH_BATTERY = { last: 90, refill: 25, wait: 1, again: 0.1 };      // su batería (como JET_FUEL)
export const FLASH_WEAK = 0.12;                // con menos batería que esto, la luz se va apagando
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
export const FLASH_OPEN_CONE = 0.45;           // al aire libre, brillo del cono en el suelo y los objetos que hay antes de la mancha
export const FLASH_SPOT_MIN = 22;              // radio mínimo de la mancha (con el ratón muy cerca no se queda en un puntito)
export const FLASH_SPILL = 0.2;               // luz dispersa fuera del cono: tenue pero cubre mucha más zona (0 = sin)
export const FLASH_SPILL_ANGLE = 120;           // cuántos grados más allá del borde del cono llega esa luz dispersa
export const FLASH_BOUNCE_LIGHT = 0.8;         // luz de rebote donde choca el centro del haz
export const FLASH_BOUNCE_RADIUS = 110;
export const CAVE_WALL_TEXTURE = 0.85;         // cuánto se ve la textura de la roca en el fondo de las cuevas (0 = color liso)
export const CAVE_WALL_BRIGHTNESS = 0.4;       // lo claro que es ese fondo respecto a la roca de delante                  // luces dinámicas (antorchas, fuego...) que puede haber a la vez en pantalla

// ── Mundo ────────────────────────────────────────────────
export const CHUNK_SIZE = 256;    // lado de un chunk, en píxeles
export const NEW_SEED_KEY = 'KeyR';      // al pulsarla, se carga un mundo nuevo con una semilla aleatoria

// Cuántos chunks extra se cargan alrededor de la pantalla
export const CHUNK_LOAD_MARGIN = 1;
// Máximo de chunks generados por frame (para que no se trabe)
export const WORLD_AHEAD = 4000;               // montañas y ruinas se buscan (en otro hilo) a tantos px de la vista
export const AHEAD_TIME = 1.5;                 // ...y a lo que se recorre en tantos segundos por donde se va
export const CHUNK_LEAD = 0.5;                 // los trozos, a lo que se recorre en tantos segundos
export const CHUNK_BUDGET = 5;                 // ms por fotograma, como mucho, montando trozos
export const CHUNKS_PER_FRAME = 2;

// ── Generación: acabado del terreno ──────────────────────
// El terreno es un campo continuo que se calcula cada GEN_STEP píxeles y se interpola,
// así que los bordes salen suaves aunque este valor sea grande.
export const GEN_STEP = 4;                    // más bajo = más fiel pero más lento (debe dividir a CHUNK_SIZE)
// Lo que ondula el borde del suelo: bultos anchos y otros pequeños encima, como el de las ruinas; nunca granos sueltos. Solo visual
// [px de terreno que entra y sale, lo juntos que van]. La suma de entra × juntos × 3 no debe pasar de 1, o vuelven los píxeles flotantes
export const EDGE_LUMPS = [[1.7, 0.055], [2, 0.14]];
export const BG_LUMP_WIDTH = 20;             // borde del fondo de las entradas de cueva: anchura de cada bulto de roca (píxeles)
export const BG_LUMP_DEPTH = 11;             // y lo que se hunde entre bulto y bulto
export const SURFACE_BG_MARGIN = 6;           // píxeles bajo la superficie a partir de los que el aire cuenta como cueva

// ── Generación: superficie ───────────────────────────────
export const SURFACE_LEVEL = 160;        // altura media de la superficie (y hacia abajo)
// El relieve (ver gen/relief.ts)
export const RELIEF_MESAS = [0.00045, 0.3];    // zonas donde abundan las mesas: su tamaño (más bajo = más largas) y qué parte del mundo son
export const RELIEF_TILE = 4096;          // se calcula por trozos de tantos px (múltiplo de 128)
export const RELIEF_RISE = 1100;          // lo que cambia de altura el fondo de los valles, a lo grande (px)
export const RELIEF_MASSIF = 8600;        // de valle a valle, de media (px). Entre los dos, un macizo: sierra, monte o mesa
export const RELIEF_VALLEY = [800, 2000]; // medio ancho de los valles: la calma entre montaña y montaña
export const RELIEF_PASS = [350, 700];    // y de los de dentro de una cordillera, más cortos
export const RELIEF_EPIC = 7;             // cordilleras: una cada tantos valles, de media. Terreno muy alto, de dos o tres macizos seguidos
export const RELIEF_EPIC_RISE = [2500, 3700];   // lo que suben sus montañas (px)
export const RELIEF_EPIC_BASE = 950;     // y lo que suben sus valles
export const RELIEF_SWELL = 0.3;          // falda de las montañas: la parte de su altura que ya sube el terreno al acercarse
export const RELIEF_OVERHANG = 9;        // cuánto entran y salen las capas de sus paredes (px)

// ── Generación: cuevas (ver gen/caves.ts) ───────────────
export const CAVES = true;
export const CAVE_ROW = 2000;             // alto de cada piso de cuevas (px); de ancho, un macizo
export const CAVE_ROOF = 40;              // roca que queda siempre entre una cueva y el suelo de encima (px)
export const CAVE_TUNNEL = [41, 92];      // semialtura de una galería: de un ramal a una principal
export const CAVE_ROOM_AREA = 1.9e6;      // una sala por cada tantos px² de roca
export const CAVE_LOOPS = 3;              // caminos de más por sistema, para que haya vueltas y no solo callejones
export const CAVE_MOUTH_GAP = 800;        // separación entre bocas
export const CAVE_SINKHOLE = 0.85;         // cuánto gusta una sima frente a una boca de pared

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
export const GLOW_PROP_MIN = 1.0;             // props que brillan (setas): su dibujo se ve siempre así de encendido (1 = tal cual está pintado), les dé la luz o no
export const MOSS_GLOW = 0.62;                // brillo propio del musgo (1 = tal cual está pintado)
export const MOSS_LIGHT = 0.55;               // la luz que da el musgo a lo que tiene cerca (pared del fondo, roca, personaje y bichos)
export const MOSS_LIGHT_REACH = 11;           // hasta dónde llega: a tantos píxeles queda un tercio
export const MOSS_LIGHT_COLOR = [1.0, 0.72, 0.2];
export const MOSS_HAZE = 0.2;                 // halo en el aire junto al musgo (0 = nada)...
export const GLOW_HAZE = 0.2;                 // ...y alrededor de las setas
export const MOSS_DEPTH = 5;                  // grosor de la capa de musgo en los suelos (en techos y paredes, algo menos)
export const SAND_AMOUNT = 0.3;               // cuánta arena hay: 0 = nada, 0.5 = la mitad del terreno, 1 = todo
export const SAND_GRIT = 0.35;                // lo granulado que es el borde arena-roca: 0 = borde liso, más alto = más ancho y ruidoso
export const SAND_STONES = 0.8;               // cuánto se mete la arena entre las piedras en el borde: rellena antes las juntas y deja piedras asomando (0 = nada)
export const SAND_WANDER = 0.5;               // lenguas de arena y de tierra que entran una en la otra (0 = borde redondeado)
export const SAND_DUST = 0.6;                 // cuánto se acercan sus colores junto al borde (0 = nada)
export const SAND_GRIT_CLUMP = 0.5;           // cuánto se agrupa ese ruido en grumos (0 = granos sueltos, 1 = solo grumos)

// ── Generación: limpieza ─────────────────────────────────
export const SMOOTH_PASSES = 2;               // pasadas de suavizado (quita picos y bordes feos)
export const REMOVE_FLOATING_ROCK = true;     // quitar trozos de roca flotando sueltos
export const FLOATING_ROCK_MAX_SIZE = 96;    // tamaño máximo (en píxeles) de trozo flotante que se borra
export const FILL_SMALL_HOLES = 1920;         // huecos cerrados con menos píxeles² que esto se rellenan

// ── Mapa alejado ─────────────────────────────────────────
export const MAP_KEY = 'KeyJ';              // mapa alejado con cámara libre (WASD); al salir vuelve al personaje
export const GOTO_KEY = 'KeyP';             // pide unas coordenadas y lleva allí al personaje
export const TELEPORT_KEY = 'KeyT';         // en el mapa: aparecer en la marca del centro
export const MAP_HOLD_TO_VIEW = false;      // false = pulsar para activar/desactivar, true = solo mientras la mantienes
export const MAP_ZOOMS = [1, 2, 3, 4, 6, 8, 12];   // cuántas veces más lejos (enteros; con la rueda se pasa de uno a otro)
export const MAP_ZOOM = 2;                  // el de la primera vez que se abre
export const MAP_CHUNKS_PER_FRAME = 40;     // chunks que se generan por frame en el mapa (más = carga más rápido)
export const MAP_MARKER_COLOR = 0xffffff;   // color de la marca de "estás aquí"

// ── Cámara de prueba ─────────────────────────────────────
export const DEBUG_CAMERA_SPEED = 200; // píxeles de juego por segundo (WASD / flechas)

// ── Personaje ───────────────────────────────────────────────────────────────
export const PLAYER_SPEED = 60;               // velocidad al andar (píxeles de juego por segundo)
export const PLAYER_AIR_ACCEL = 300;          // control en el aire
export const GRAVITY = 900;                   // píxeles/s²
export const JUMP_SPEED = 330;                // velocidad inicial del salto (con 900 de gravedad salta unos 60 px)
export const JUMP_MIN_HEADROOM = 12;         // espacio libre que hace falta sobre la cabeza para poder saltar (píxeles)
export const MAX_FALL_SPEED = 700;
export const PLAYER_WIDTH = 12;               // caja de colisión del cuerpo
export const PLAYER_HEIGHT = 70;
export const PLAYER_CROUCH_MIN = 42;          // lo más que se aprieta: solo si el techo lo pide (el agachado se adapta al hueco), o encogido en el aire
export const PLAYER_CROUCH_FULL = 48;         // altura a la que la postura ya está agachada del todo (más abajo solo se aprieta)
export const PLAYER_CROUCH_HEIGHT = 58;      // altura de la caja agachado: pasa por túneles de ese alto (los de menos de PLAYER_HEIGHT los pasa solo agachado)
export const RUN_SPEED_MULT = 1.9;            // velocidad al correr (multiplica a PLAYER_SPEED)
export const PLAYER_TUCK_FEET = 16;           // encogido en el aire, de lo que mengua (hasta PLAYER_CROUCH_MIN), lo que suben los pies; el resto lo baja la cabeza
export const PLAYER_CROUCH_SPEED = 0.6;       // velocidad al ir agachado (multiplica a PLAYER_SPEED)
export const SLOPE_SLOWDOWN = 0.6;            // cuánto frena una cuesta: a pendiente 1.0 (45°) pierde esta fracción de la velocidad
export const SLOPE_SPEED_MIN = 0.45;          // la velocidad nunca baja de esta fracción por la cuesta
export const CROUCH_DROP = 22;                // cuánto baja la pelvis al agacharse (píxeles)
export const CROUCH_HUNCH = 0.7;             // agachado: cuánto se encorva el torso hacia delante (radianes)
export const CROUCH_LEG_MIN = 3;              // agachado: distancia mínima cadera-tobillo (las rodillas se doblan más que de pie)
export const PLAYER_STEP_UP = 2;              // píxeles que sube por cada píxel que avanza (1 = pendientes de 45°, 2 = 63°)
export const PLAYER_AIR_STEP = 6;             // en el aire, si roza una esquina con los pies, sube por encima hasta tantos píxeles
export const PLAYER_CORNER_NUDGE = 4;         // saltando, si roza una esquina del techo con la cabeza, se aparta hasta tantos píxeles
export const PLAYER_CLIMB_SPEED = 95;         // lo más rápido que gana altura andando (px/s): en una pared muy empinada avanza despacio en vez de salir disparado
export const PLAYER_DUCK = 10;                // si el techo baja hasta tantos píxeles, agacha la cabeza solo y sigue, sin ir más lento
export const AUTO_CROUCH = [8, 0.16, 24];     // más bajo, se agacha entero: empieza a tantos px del hueco (más tantos s de lo que corre), y solo si sigue habiendo paso tantos px más allá
export const PLAYER_LEDGE = 10;               // escalones de hasta tantos píxeles los sube de golpe (y sin saltar)
// ── Movimiento físico (ver entities/balance.ts y entities/flesh.ts) ──
// Inercia
export const FEEL_ACCEL = 330;                // fuerza de las piernas al arrancar (px/s²; más bajo = más pesado)
export const FEEL_TURN = 470;                 // al frenar para darse la vuelta
export const FEEL_TURN_LEAN = 0.6;             // y lo que se queda atrás el cuerpo al hacerlo (1 = como un frenazo)
export const FEEL_LAND_TWIST = 0.009;          // si llega torcido al suelo, cuánto lo tuerce más el golpe (luego se recompone)
export const FEEL_FRICTION = 340;             // rozamiento de los pies al soltar la tecla (más bajo = patina más)
export const FEEL_SLOPE = 240;                // cuesta abajo cuesta más parar (se resta por cada 1.0 de pendiente)...
export const FEEL_DOWNHILL = 0.1;             // ...y se corre más (por cada 1.0 de pendiente)
export const FEEL_SAND = 0.8;                 // agarre en la arena (la roca es 1)
export const FEEL_JUMP_RUNUP = 80;            // el salto suma esto a lo que se lleva: con carrerilla llega más lejos que parado
export const FEEL_JUMP_MAX = 145;             // hasta esta velocidad de lado
export const FEEL_JUMP_LOAD = 0.065;           // lo que flexiona las piernas antes de despegar (segundos)
export const FEEL_JUMP_HEAVY = 1.35;           // bajando de un salto pesa esto más que subiendo
export const FEEL_DRAG = 0.0025;              // aire: frena más cuanto más rápido (px/s² por cada (px/s)²)
export const FEEL_BOUNCE = 0.22;              // rebote al darse contra una pared
// Peso
export const FEEL_BASE = 36;                  // altura del centro de gravedad (px; más alto = más lento al inclinarse)
export const FEEL_STIFF = 62;                 // lo fuerte que se endereza
export const FEEL_DAMP = 7;                  // lo pronto que deja de balancearse
export const FEEL_MUSCLE = 48;                // fuerza máxima de las piernas: si el empujón la supera, se cae
export const FEEL_RUN_LEAN = 0.0003;          // inclinación al ir a velocidad constante (por cada px/s; más = más echado hacia delante)
export const FEEL_STAGGER = 0.3;              // inclinado más que esto (radianes) da pasos hacia donde se cae...
export const FEEL_FALL = 1.15;                // ...y más que esto se va al suelo
export const FEEL_AIR_STIFF = 20;             // en el aire: lo que consigue enderezarse
export const FEEL_AIR_DAMP = 2.4;
export const FEEL_AIR_LEAN = 0.08;            // y lo que se inclina hacia donde se pulsa
export const FEEL_FIGHT = 340;                // cayendo más rápido que esto (~65 px, más que un salto) pelea por no volcar: brazos, piernas y espalda
export const FEEL_LOSE = 620;                 // y más rápido que esto (~215 px) empieza a perder
export const FEEL_TUMBLE = 1.6;               // cuánto lo hace girar el aire al caer (1 = lo justo)
export const FEEL_JET_LEAN = 0.27;             // jetpack: lo que se inclina para ir de lado (radianes)
export const FEEL_JET_STIFF = 50;             // jetpack: el empuje va hacia donde apunta el cuerpo
export const FEEL_JET_DAMP = 6;
// Carne
export const FEEL_FLOP = 1.1;                 // lo sueltos que van cabeza, brazos y torso (0 = rígido)
export const FEEL_WIND = 2;                   // cuánto levanta el aire los brazos y las piernas al caer

export const STUMBLE_STEP = 4;                // corriendo, subir o bajar un escalón de más de tantos píxeles desequilibra un poco
export const PLAYER_STEP_DOWN = 8;            // baja pegado al suelo en bajadas de hasta tantos píxeles (para no "volar" en pendientes)
export const UNLIT_KEY = 'KeyH';              // quita y pone la iluminación (para ver el terreno con sus colores tal cual)
export const CAMERA_LOOK = 0.25;               // la cámara se adelanta hacia el ratón: con el ratón en el borde, esta fracción de media pantalla
export const CAMERA_LOOK_SMOOTH = 8;           // lo suave que va ese desplazamiento (más bajo = más suave)
export const CAMERA_LOOK_DEADZONE = 0.12;      // cerca del centro de la pantalla el ratón no mueve la cámara
// La cámara va por su cuenta: tiene su propia velocidad y persigue al personaje sin copiar sus tirones (s en recorrer media distancia: más = más suave)
export const CAMERA_FOLLOW_X = 0.13;
export const CAMERA_FOLLOW_Y = 0.17;
export const CAMERA_REACH = 60;               // a esta distancia del personaje (px) ya va el doble de rápido: en una caída larga no se queda atrás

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

// true = todas las piezas del cuerpo comparten una cuadrícula de píxeles (se desliza entera, fina como la cámara); false = cada pieza por
// su cuenta, aún más suave pero desalineadas entre sí una fracción de píxel al moverse
export const BODY_GRID = true;

// Movimiento físico: cuánto gesticula en un salto (pecho, zancada, brazos, flexión y aterrizaje). 1 = de dibujos animados, 0 = casi tieso. No cambia lo que salta
export const JUMP_STYLE = 0.5;
export const JUMP_CHEST = 0.24;                // al saltar, lo que echa el pecho hacia atrás para equilibrarse (radianes; movimiento físico)
export const JUMP_LOAD_DIP = 9;                // cogiendo impulso: lo que baja la cadera (px)...
export const JUMP_LOAD_LEAN = 0.16;            // ...y lo que se echa hacia delante (radianes)
// Caer de cierta altura sin llegar a batacazo: se encoge, y luego se recompone
export const HARD_LAND_VY = 380;               // desde esta velocidad (un salto normal llega a menos)...
export const HARD_LAND_RANGE = 280;            // ...y a tope con tanto más
export const HARD_LAND_DIP = 11;               // lo que baja la cadera (px)
export const HARD_LAND_FOLD = 0.5;             // y lo que se dobla la espalda (radianes)
export const ARM_SWING = 0.5;                 // cuánto se balancean los brazos al andar (ángulo máximo, en radianes)
export const ARM_ELBOW = 0.15;                // flexión del codo parado; al ir hacia delante se dobla más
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
// material: cómo recibe la luz (render/spriteLayers.ts): 'rock' (por defecto) con relieve, 'plant' deja pasar la luz
// por sus partes finas, 'matte' seco y apagado (ni brilla ni la deja pasar). cave: sale en las cuevas (en suelo, paredes
// o techo) en vez de en la superficie. glow: brilla y da luz. small: cabe en las losas. floor: también en el suelo de
// cualquier cueva. grass: va en matas por donde el terreno tiene hierba. wavy: se mueve como la hierba. clump: a
// veces sale en una mata de hasta tantos más al lado (PROP_CLUMP_CHANCE).
export const WIND_STRENGTH = 1;               // fuerza general del viento (0 = sin viento)
export const WIND_GUST_SPEED = 0.25;          // lo rápido que van y vienen las rachas
// Luz de los sprites (personaje y props): se les simula un mapa de normales a partir de su forma y su brillo.
export const SPRITE_RELIEF = 2.2;             // cuánto relieve (0 = planos)
export const PLANT_SSS = 0.55;                // luz que atraviesa las plantas por sus partes finas (subsurface scattering)
export const SSS_TINT: [number, number, number] = [1.0, 0.62, 0.32];   // color de esa luz (cálida, como a través de hojas secas)
export const PROP_SLOT = 36;
export const PROP_CHANCE = 0.4;
export const SLAB_PROP_CHANCE = 0.3;        // probabilidad de un matojo en cada tramo de losa
export const PALETTE_COLORS = 64;             // colores de toda la imagen (paleta por octree, ver fx/palette.ts); menos = más pixel art; 0 = sin límite
/** Grises que la paleta reserva aunque ninguna textura los tenga ya: sin ellos cambiarían los colores de todo. [r, g, b, cuántos] */
export const PALETTE_GREYS = [[172, 172, 174, 157], [103, 103, 107, 3], [154, 154, 156, 44], [126, 129, 130, 7], [125, 127, 128, 20], [93, 96, 98, 23], [110, 111, 112, 28], [82, 83, 84, 18], [190, 191, 193, 9], [197, 198, 200, 3],
  [63, 64, 66, 2], [63, 63, 64, 1], [48, 48, 48, 5]];
export const PROP_CLUMP_CHANCE = 0.5;         // los props con clump salen en matas (1..clump más al lado) con esta probabilidad; si no, solos
export const PROP_JITTER = 0.8;               // cuánto se mueve dentro de su tramo (0 = en el centro, 1 = en cualquier sitio)
export const CAVE_PROP_CELL = 40;             // cuevas: tamaño de las celdas de la rejilla (una seta como mucho por celda)
export const CAVE_PROP_CHANCE = 0.55;         // probabilidad de que una celda tenga prop (si cae cerca de una pared y en su bioma)
export const CAVE_PROP_MIN_DEPTH = 40;        // solo por debajo de tantos píxeles bajo la superficie
export const PROP_SPAWN_MARGIN = 220;         // se crean un poco antes de entrar en pantalla (píxeles)
export const PROPS: {
  name: string; weight: number; maxSlope: number; tilt: number; sink: number; far?: boolean; sway: number; bend?: boolean;
  crown?: number; cave?: boolean; hill?: boolean; material?: 'plant' | 'matte' | 'rock'; glow?: { color: number; radius: number; intensity: number };
  grass?: boolean; moss?: boolean; image?: string; small?: boolean; floor?: boolean; wavy?: boolean; clump?: number;
}[] = [
  { name: 'dead_tree', weight: 0.6, maxSlope: 0.45, tilt: 0.2, sink: 9, far: true, sway: 3, crown: 0.4, material: 'plant' },
  { name: 'crooked_dead_tree', weight: 0.6, maxSlope: 0.45, tilt: 0.2, sink: 9, far: true, sway: 3, crown: 0.4, material: 'plant' },
  // Abedul: solo en la hierba naranja de las montañas, a corros (ver spawnSurface)
  { name: 'birch_1', weight: 0, maxSlope: 1.1, tilt: 0, sink: 8, far: true, sway: 3, crown: 0.35, material: 'plant', hill: true },
  { name: 'birch_2', weight: 0, maxSlope: 1.1, tilt: 0, sink: 8, far: true, sway: 3, crown: 0.35, material: 'plant', hill: true },
  { name: 'big_dead_bush', weight: 0.8, maxSlope: 0.6, tilt: 0.35, sink: 3, far: true, sway: 4, bend: true, crown: 0.1, material: 'plant' },
  { name: 'dead_bush', weight: 2.5, maxSlope: 0.9, tilt: 0.6, sink: 2, sway: 2, bend: true, material: 'plant', small: true },
  // Hierba: no sale por tramos como los demás, sino en matas densas por donde el terreno tiene hierba
  { name: 'short_grass', weight: 0, maxSlope: 0.8, tilt: 0.5, sink: 1, sway: 3, bend: true, material: 'plant', grass: true },
  { name: 'dry_grass', image: 'short_grass', weight: 2, maxSlope: 0.8, tilt: 1, sink: 1, sway: 3, bend: true, material: 'matte', small: true, floor: true, wavy: true, clump: 3 },
  // Matas del musgo de las cuevas: por suelos, paredes y techos (ver spawnMoss)
  { name: 'moss_grass', image: 'short_grass', weight: 0, maxSlope: 99, tilt: 1, sink: 1, sway: 0, bend: true, grass: true, moss: true },
  { name: 'rock', weight: 2.5, maxSlope: 1.4, tilt: 1, sink: 3, sway: 0 },
  { name: 'tall_rock', weight: 1.5, maxSlope: 1.1, tilt: 1, sink: 3, sway: 0 },
  { name: 'glowing_mushrooms', weight: 1, maxSlope: 99, tilt: 1, sink: 2, sway: 0, bend: true, cave: true, glow: { color: 0xffd060, radius: 60, intensity: 1.15 } },
];

export const BIRCH_CHANCE = 0.9;              // en cada tramo de PROP_SLOT px de hierba naranja, dentro de un corro de abedules
export const BIRCH_GAP = [40, 62];            // el sitio que necesita cada uno a cada lado (px): entre dos, la suma. La copa mide unos 40 a cada lado
export const BIRCH_LONE = 0.3;                // y fuera de los corros

// ── Raíces de las cuevas ──
// Cuelgan de cualquier techo de cueva con hueco debajo y se mueven como cuerdas (ver entities/roots.ts)
export const ROOT_CELL = 48;                  // como mucho una por celda de tantos px
export const ROOT_CHANCE = 0.8;               // probabilidad en cada celda con techo, donde más hay
export const ROOT_NEAR = 0.75;                // y en las entradas de las cuevas: 1 = tantas como donde más, 0 = a grupos como en lo hondo
export const ROOT_HOUSE = 0.14;               // en las casas, de las que cabrían, cuántas salen: unas pocas
export const ROOT_KINDS = [                   // sus dibujos: columna por la que cuelga y lo menos que asoma (px)
  { name: 'root_1', axis: 8, min: 34 },
  { name: 'root_2', axis: 10, min: 22 },
];
export const ROOT_GRAVITY = 700;              // peso (px/s²): más = se balancea más deprisa
export const ROOT_DRAG = 0.4;                 // lo pronto que se para (1/s)
export const ROOT_SWEEP = 13;                 // cuánto la arrastra quien pasa
export const ROOT_DRAFT = 16;                 // cuánto la mueve el aire de la cueva (px/s²)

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
export const MUD_WIDTH = 26;                  // grosor del barro alrededor del agua (píxeles)
export const WET_DARK = [0.42, 0.44, 0.5];      // tierra mojada junto al agua: la misma tierra, más oscura y algo más fría
export const MUD_TEXTURE = './assets/tiles/mud.png';
export const SLAB_TEXTURE = './assets/tiles/coarse_ground.png';   // losas de los badlands (plataformas)
export const GRASS_TEXTURE = './assets/tiles/grass.png';
// Toda la hierba y el musgo son el mismo dibujo (este tile y la mata short_grass) con sus dos tonos, [oscuro, claro], cambiados. El verde es el del
// dibujo: si se repinta con otros colores, hay que ponerlos aquí
export const GRASS_TONES = {
  green: [[82, 86, 63], [105, 114, 76]],      // junto al agua y en el pantano
  dry: [[86, 78, 61], [115, 104, 73]],        // lejos del agua
  badlands: [[128, 78, 44], [176, 122, 58]],  // y en las montañas
  moss: [[204, 153, 51], [229, 210, 87]],     // el del bioma de setas
} as const;
export const GRASS_DEPTH = 6;                 // grosor del musgo de la superficie (píxeles de terreno)
export const GRASS_TUFT_SPACING = 6;
export const GRASS_LEAN = 0.22;               // cuánto se inclina cada mata a un lado u otro, al azar (radianes): así un solo dibujo no se ve repetido
export const MEADOW = [25, 330];               // y antes, en los valles, una pradera verde de tantos píxeles a cada lado del agua: casi siempre corta, a veces larga
export const MEADOW_TUFT_COVER = 0.62;        // parte de la pradera (lo verde) que lleva matas
export const GRASS_TUFT_COVER = 0.45;         // parte del suelo con hierba que lleva matas (salen a grupos, con claros entre medias)          // hierba (prop): una mata cada tantos píxeles, por donde hay hierba
export const HILL_TUFT_COVER = 0.85;          // la naranja de las montañas lleva más...
export const HILL_TUFT_SLOPE = 1.8;           // ...y crece en cuestas de hasta esta pendiente
export const GRASS_AMOUNT = 0;                // parte de la superficie con hierba lejos del agua (0 = nada, 1 = todo)
export const MOUNTAIN_GRASS = 0.45;           // parte de la montaña con hierba, a manchas
export const MOSS_TUFT_COVER = 0.5;           // parte del musgo de las cuevas que lleva matas (a grupos)
export const MOSS_TUFT_SHINE = 0.88;          // lo encendidas que están (1 = como las setas; el musgo, MOSS_GLOW)
export const GRASS_WATER_REACH = 70;          // la hierba crece hasta tantos píxeles de la orilla (más en los lagos grandes), cada vez más rala
export const WATER_COLOR = 0x1d333a;          // color del agua cerca de la superficie
export const WATER_DEEP_COLOR = 0x05090c;     // color en lo hondo (gradiente según la profundidad)
export const WATER_TINT = 0x94bbd0;           // color de la luz que ha atravesado el agua (gris azulado): tiñe el lecho y lo que se ve a través
export const WATER_TINT_DEPTH = 10;           // píxeles de agua en los que la luz pierde casi todo su color cálido (más bajo = tiñe antes)
export const WATER_TINT_MAX = 0.72;           // cuánto llega a teñir en lo hondo (0 = nada, 1 = sin rastro del color original)
export const WATER_BAND = 5;                   // alto de las franjas de color del agua (píxeles de juego)
export const WATER_BED_LIGHT = 0.42;          // filo de luz sobre el lecho, de orilla a orilla: que se distinga el fondo (0 = nada)
export const WATER_BED_WIDTH = 2;              // grosor de ese filo (píxeles de juego)
export const WATER_DISTORT = 1.2;             // distorsión de lo que se ve a través (píxeles de juego)
export const WATER_SPRING = 60;               // lo que tira cada columna de vuelta al reposo
export const WATER_DAMPING = 2.5;             // lo que tarda en calmarse (más alto = se calma antes)
export const WATER_SPREAD = 900;              // lo que se contagia el movimiento a las columnas vecinas (la onda)
export const WATER_SPLASH = 2.6;               // cuánto la agita el personaje

// ── Jetpack ──
// En el aire, volver a pulsar W (o pulsarla al caer) lo enciende mientras se mantiene. Empuja hacia arriba y hacia el lado
// que se pulse (A / D), y el cuerpo se inclina hacia donde empuja.
// Combustible (entities/tank.ts): last = s que dura lleno; refill = s que tarda en volver; wait = s sin usarlo hasta que empieza;
// again = agotado, con cuánto vuelve a encender
export const JET_FUEL = { last: 6, refill: 4, wait: 0.6, again: 0.15 };
export const JET_ACCEL = 1250;                // empuje hacia arriba (píxeles/s²; la gravedad es 900)
export const JET_BRAKE = 2200;                // empuje extra mientras se cae: frena la caída enseguida
export const JET_SIDE_ACCEL = 260;            // empuje de lado (con A / D)
export const JET_MAX_RISE = 140;              // velocidad máxima subiendo
export const JET_MAX_SIDE = 100;              // velocidad máxima de lado
export const JET_SPOOL = 0.15;                // lo que tarda el motor en llegar a tope al encenderlo (segundos)
// Cabeza: mira hacia el ratón (sumado a lo que ya hace con el cuerpo), con límites para no romper el cuello
export const HEAD_LOOK_UP = 0.5;              // lo más que gira hacia arriba (radianes)
export const HEAD_LOOK_DOWN = 0.45;           // lo más que gira hacia abajo
export const HEAD_LOOK_SPEED = 6;             // lo rápido que sigue al ratón (más = más rápido)

// ── Criaturas: cochinillas ──
// Andan pegadas a la roca (suelos, paredes y techos), vagan sin rumbo y se apartan si el jugador se acerca muchísimo.
export const CRITTER_LIFE = 4;                // lo que aguanta: un puñetazo quita de 1 a 2, según el golpe de la serie
export const BEETLE_LIFE = 7;                 // ídem un coleóptero
export const BABY_LIFE = 1.5;                 // ...y una cría
// El golpe que mata: speed = lo deprisa que sale (veces la fuerza del golpe), lift = lo que se levanta (px/s), blood = la sangre (1 = un golpe normal) y camera = lo que se va la cámara (px)
export const KILL_BLOW = { speed: 2.3, lift: 120, blood: 2.6, camera: 5 };
export const CREATURE_CORPSE = [3.5, 9];      // muertos: s hasta que empiezan a consumirse, y lo que tardan en no quedar nada
export const CRITTER_CELL = 260;              // el mundo se divide en celdas; como mucho una cochinilla por celda
export const CRITTER_CHANCE = 0.35;           // probabilidad de que una celda tenga cochinilla
export const CRITTER_MAX = 14;                // cuántas a la vez como mucho
export const CRITTER_SPEED = 9;               // velocidad andando (píxeles por segundo)
export const CRITTER_FLEE_SPEED = 26;         // velocidad apartándose del jugador
export const CRITTER_FLEE_DIST = 22;          // a qué distancia del jugador se aparta
export const CRITTER_CEILING_DROP = 0.35;     // en el techo, probabilidad de soltarse del susto
export const CRITTER_GRAVITY = 700;           // gravedad hechas una bola
export const CRITTER_BOUNCE = 0.35;           // lo que bota la bola contra la roca (0 = nada, 1 = sin perder nada)
export const CRITTER_ROLL_DRAG = 34;          // lo que frena la bola al rodar (px/s²; más bajo = rueda más lejos)
export const CRITTER_BALL_TIME = [1.2, 2.6];  // cuánto espera quieta antes de abrirse (s, de mínimo a máximo)
export const CRITTER_HIT_LIFT = 95;           // al pegarles, lo que saltan hacia arriba antes de rodar
export const CRITTER_CEILING_SPAWN = 0.6;     // probabilidad de aparecer en el techo (si no, en el suelo)
export const CRITTER_PUSH = 1.1;              // cuánto de la velocidad del jugador les pasa al chocar (empujones y patadas)
export const CRITTER_DOME = 2.0;              // relieve de cúpula del caparazón con la luz (0 = plano)
export const CRITTER_PLATE_RELIEF = 5;        // y de cada placa: cuánto se hunden las juntas (su dibujo es tan oscuro que sin esto no se notan; 1 = nada)
export const CRITTER_SHELL = 0.9;             // cuánto refleja la luz el caparazón (0 = mate)
export const GLOW_BOUNCE = 1.1;               // la luz amarilla de setas y musgo que rebota en los bichos (0 = nada)...
export const GLOW_BOUNCE_REACH = 26;          // ...y hasta dónde les llega la del musgo (a tantos píxeles queda un tercio)
export const CRITTER_PLATE_ARCH = 0.45;       // lo abombada que es cada placa por separado (0 = lisa)
export const CRITTER_FEET_COLOR = [0xe0d8d4, 0x8c8480];   // patas: las de este lado y las del otro
export const CRITTER_CAVE_DEPTH = 50;         // solo aparecen en cuevas: al menos esto por debajo de la superficie

// ── Criaturas: coleópteros ──
// Vuelan por la superficie, se posan en sitios llanos, andan a arreones y echan a volar otra vez (o si te acercas).
export const BEETLE_CELL = 1000;               // la superficie se divide en tramos; como mucho un coleóptero perdido por tramo
export const BEETLE_CHANCE = 0.03;             // probabilidad de que un tramo tenga uno perdido, lejos de su nido (raro: lo normal es verlos cerca de uno)
export const BEETLE_FLY_SPEED = 95;            // velocidad volando (px/s)
export const BEETLE_ALTITUDE = [50, 135];      // a qué altura sobre el suelo vuela (px)
export const BEETLE_FLY_TIME = [6, 15];        // cuánto vuela antes de buscar dónde posarse (s)
export const BEETLE_GROUND_TIME = [5, 12];     // cuánto se queda en el suelo (s)
export const BEETLE_WALK_SPEED = 62;           // velocidad en los arreones andando (px/s)
export const BEETLE_WING_HZ = 23;              // aleteos por segundo (con el borrón parecen muchos más)
export const BEETLE_WING_SWING = 0.42;         // amplitud del aleteo volando (radianes a cada lado)
export const BEETLE_WING_ALPHA = 0.6;          // lo opacas que son las alas plegadas (1 = nada transparentes)
export const BEETLE_WING_BLUR = 0.26;          // y batiendo
export const BEETLE_WOBBLE = 1;                // vaivén lento del cuerpo al flotar en el aire (0 = nada)
export const BEETLE_ACCEL = 170;               // lo que acelera, frena y gira volando (px/s²; bajo = pesado)
// Nidos de coleópteros (entities/nests.ts): en cualquier terreno, menos donde se abre una cueva
export const WRECK_CELL = 8000;                // zonas arruinadas (wrecks.ts): como mucho una por tramo de tantos px
export const WRECK_RUINS = 2;                  // ruinas pequeñas que asoman de más entre sus escombros, si hay claros
export const WRECK_CHANCE = 0.95;              // probabilidad en cada tramo (y además tiene que haber sitio)
export const WRECK_WIDTH = 2540;               // lo que ocupa la más ancha
export const WRECK_RELIEF = 760;               // lo que sube y baja como mucho el suelo de punta a punta
export const WRECK_SLOPE = 225;                // y en 200 px
export const NEST_CELL = 4200;                 // como mucho uno por tramo de tantos px
export const NEST_CHANCE = 0.8;                // probabilidad en cada tramo
export const NEST_TRIES = 12;                  // sitios que se prueban en cada tramo
export const NEST_START_CLEAR = 700;           // ninguno a menos de tantos px del inicio
export const NEST_AHEAD = 4500;                // se dibujan (en otro hilo) a tantos px de la vista...
export const NEST_KEEP = 1500;                 // ...y se ponen a tantos
export const NEST_BEETLES = 3;                 // coleópteros de cada nido, como mucho (contando los que andan por ahí)
export const NEST_BABIES = [8, 10];            // crías de cada nido (brood.ts), de..a
export const NEST_OUT = 4;                      // bichos a la vista en un nido a la vez, como mucho (crías y adultos juntos)...
export const NEST_BABIES_OUT = 3;              // ...y crías. Las demás, dentro
export const BABY_OUT = [24, 45];              // s que pasa fuera cada una
export const BABY_SPEED = 46;                  // lo deprisa que corretean (px/s)...
export const BABY_FLEE = 88;                   // ...y huyendo
export const BABY_SCARE = 24;                  // a cuántos px del personaje se asustan
export const BABY_FLY = [9, 18];                // s que vuela de un tirón
export const BABY_WALK = [2, 6];                // y s que corretea entre vuelo y vuelo
export const BABY_AIR = 58;                    // lo deprisa que vuela, como mucho (px/s)...
export const BABY_LIFT = 150;                  // ...y lo que acelera (px/s²; bajo = pesada)
export const BABY_AWAY = 60;                    // no vuelan a menos de tantos px del personaje
export const BABY_ROAM = 40;                   // lo que se apartan del nido, como mucho (px)
export const NEST_NEAR = 260;                  // los que se quedan rondando no se apartan más de tantos px
export const NEST_FAR = 1300;                  // y los que exploran, tantos: si ves uno, hay un nido cerca
export const NEST_REST = [4, 14];              // s que pasan dentro antes de volver a salir
export const NEST_SHY = 75;                    // con el personaje a menos de tantos px, no salen, y el que asomaba se esconde
export const NEST_DENT = 2.4;                 // lo que cede la carne del nido al pisarla (píxeles)
export const NEST_DENT_WIDTH = 9;             // a cuánto del pie abulta más
export const NEST_DENT_DEEP = 34;             // hasta dónde se nota hacia dentro
export const NEST_FLY = 0.5;                   // de cada vez que un escarabajo entra o sale, cuántas lo hace volando (0..1); las demás, a patas
export const NEST_LIP = 0.8;                   // lo que se abre el agujero al pasar el cuerpo por él (px)
/** Lo que enfada a un nido, por segundo (pisándolo: still = quieto encima) o de golpe (land = cayendo encima, hit, kill, thump = un puñetazo a la carne). Avisan
 *  desde warn, salen a por ti en 1, y se les pasa a calm por segundo (most = lo más enfadado que se queda). chase = hasta dónde persiguen (px), swarm = crías fuera a la vez */
export const NEST_TEMPER = { still: 0.03, crouch: 0.03, walk: 0.16, run: 0.5, land: 0.5, hit: 0.5, kill: 1, thump: 0.3, warn: 0.3, most: 1.5, calm: 0.08, chase: 230, swarm: 6 };
/** Los que se agarran y chupan. baby y beetle: lo que frenan (parte de la velocidad), lo que chupan por segundo (HEALTH.suck), s hasta llenarse, y lo que les cuesta
 *  soltarse (parte de cada sacudida que notan). most = lo más que frenan entre todos; turn, punch, jet = lo que sacude darse la vuelta,
 *  un puñetazo y el jetpack (por segundo); many = crías agarradas a la vez, dive = y lanzándose */
export const LEECH = { baby: { drag: 0.07, sip: 0.035, fill: 6, feel: 1 }, beetle: { drag: 0.38, sip: 0.13, fill: 5, feel: 0.75 }, most: 0.55, turn: 0.36, punch: 0.3, jet: 0.6, many: 3, dive: 2 };
export const BABY_HUNT = { air: 100, lift: 330, ring: 58, dive: 185, pull: 640 };      // las crías a por ti: velocidad y tirón rondando, a cuántos px, y al lanzarse
export const BEETLE_HUNT = { stalk: 88, high: 40, wind: 0.65, dash: 250, time: 0.8, rest: [1.3, 2.4], pain: 0.6 };      // y los padres: a cuántos px y a qué altura te rondan, s que cogen impulso, px/s y s de la embestida, s entre una y otra, y pain = la vida que quita el choque respecto a lo fuerte que es
export const NEST_STIR = 0.13;                // lo que empuja la piel lo que se revuelve en los agujeros llenos (parte del radio)

export const BEETLE_OUCH = 1;                  // lo exagerado que es el latigazo cuando le pegan (0 = solo retrocede)
export const BEETLE_SCARE = 34;                // a qué distancia del jugador echa a volar (corriendo, casi el doble)

// ── Bioma de pantano (superficie) ──
// Zonas llanas y algo hundidas: en cada tramo, un lago grande e irregular o un charco pequeño, y todo cubierto de hierba.
export const SWAMP_FREQUENCY = 0.0003;        // tamaño de las zonas (más bajo = pantanos más largos)
export const SWAMP_AMOUNT = 0.22;              // fracción de la superficie que es pantano
export const SWAMP_FLATTEN = 0.8;             // cuánto se aplana el terreno en el pantano (1 = llano del todo)
export const SWAMP_DROP = 14;                 // cuánto se hunde el pantano respecto a lo de alrededor (píxeles)
export const SWAMP_LAKE_CHANCE = 0.45;        // en cada tramo del pantano: probabilidad de lago (si no, charco)
export const SWAMP_LAKE_WIDTH = [180, 320];
export const SWAMP_LAKE_DEPTH = [16, 30];
export const SWAMP_PUDDLE_WIDTH = [26, 56];
export const SWAMP_PUDDLE_DEPTH = [5, 9];
export const POOL_BOTTOM_NOISE = 0.4;         // fondo irregular de las cubetas (0 = plano)

// ── Polvo al andar ──
// Humo simulado (un fluido 2D, ver fx/dust.ts): sale en cada pisada, en los golpes y donde el jetpack toca el suelo
export const DUST_AMOUNT = 240;                // cuánto sale
export const DUST_STEP = 0.55;                 // tamaño del polvo de las pisadas (1 = como el de un puñetazo o el jetpack)
export const DUST_LAND = 0.7;                    // polvo al caer de alto (0 = nada). Empieza en HARD_LAND_VY y crece con el golpe
export const DUST_FADE = 0.9;                 // lo que tarda en deshacerse (segundos)
export const DUST_KICK = 85;                  // con qué fuerza sale disparado (px/s)
export const DUST_RISE = 130;                 // lo que sube solo (px/s²)
export const DUST_CURL = 16;                  // lo que se riza en remolinos (0 = nada)
export const DUST_TURBULENCE = 170;           // lo que lo tuerce el aire, para que no salga siempre igual (0 = nada)
export const DUST_TONES = 4;                  // en cuántos tonos se pinta (entre ellos, tramado)
export const DUST_TINT = 0.2;                  // cuánto color le quita a lo que se ve a través (0 = nada)
export const DUST_DRAG = 0.22;                // cuánto lo arrastran los cuerpos que lo cruzan (0..1)
export const DUST_OPACITY = 0.44;             // opacidad como mucho
export const DUST_INDOOR = [0.47, 0.34, 0.24];    // dentro de una casa es de este color, óxido tirando a beige...
export const DUST_INDOOR_OPACITY = 0.62;        // ...y más tupido
export const DUST_BEAM = 0.55;                  // cuánto se enciende en el haz de la linterna (0 = nada)
export const DUST_INDOOR_MORE = 2.4;            // y a un ghoul le sale tantas veces más
export const DUST_COLOR = 0x4a3026;           // polvo de tierra
export const DUST_SAND_COLOR = 0x7a5c40;      // polvo de arena

// ── Huellas en la arena (solo visual) ──
export const PRINT_MAX = 16;                  // huellas a la vez
export const PRINT_RECOVER = 6;               // lo rápido que la arena vuelve a su sitio al levantar el pie
export const PRINT_DEPTH = 2.2;               // lo que se hunde la arena (píxeles)
export const PRINT_WIDTH = 4;                 // media anchura de la huella (píxeles)

// ── Puñetazo (clic izquierdo) ──
// Tres golpes que se encadenan si les coges el ritmo, cada uno más cargado que el anterior. El gesto es el mismo: un directo.
// wind = la carga; hold = hasta cuándo empuja; chain = desde cuándo sale el siguiente; time = lo que dura entero (s).
// push = lo que empujan las piernas (px/s); power = lo que pega
export const PUNCH_COMBO = [
  { wind: 0.09, hold: 0.23, chain: 0.37, time: 0.56, push: 60, power: 1 },
  { wind: 0.13, hold: 0.29, chain: 0.46, time: 0.68, push: 80, power: 1.35 },
  { wind: 0.23, hold: 0.42, chain: 0.66, time: 0.95, push: 95, power: 2 },
];
export const PUNCH_JAR = 0.4;                 // si te dan de pie, la serie se te corta y no puedes pegar durante esto (s)
export const PUNCH_AGAIN = 0.35;              // s sin pegar para que el siguiente vuelva a ser el primero
export const PUNCH_BUFFER = 0.28;             // un clic adelantado menos que esto (s) espera su turno; antes, no cuenta
export const PUNCH_SNAP = 34;                 // rapidez del brazo al golpear (más = más seco)
export const PUNCH_STEP = 2;                  // lo que alarga el paso por cada px que le falta para llegar a quien tiene delante
export const SCRAP_PUNCH = 0.46;              // ídem desde el suelo o levantándose (scrap.ts)
export const GHOUL_PINNED_HITS = 2;           // golpes en el suelo que retrasan que el ghoul se levante; al último se aparta
export const PUNCH_LUNGE = 3;                 // lo que el cuerpo se echa hacia el golpe (píxeles)
export const PUNCH_TWIST = 0.35;              // lo que gira el torso hacia el golpe (radianes)
export const PUNCH_DIP = 1.5;                 // lo que baja el cuerpo al cargar y golpear (píxeles)
export const PUNCH_PUSH = 70;                 // empujón real hacia delante al soltar el golpe (velocidad)
export const PUNCH_AIM_LIMIT = 1.3;           // lo que puede apuntar arriba o abajo (radianes desde la horizontal)
export const PUNCH_RECOIL = 40;               // al chocar el puño, lo que retrocede el cuerpo (velocidad)
export const PUNCH_KNOCK = 150;               // lo fuerte que salen despedidas las criaturas

// ── Lanzar lo que se lleva en la mano (clic derecho; character/toss.ts) ──
// speed = a cuánto sale (px/s), y run, lo que suma cada px/s de carrera; wind = lo menos que tarda en echar el brazo atrás; release = cuándo sale de la mano y time = lo que dura el lanzamiento (s);
// lean = lo que se tumba hacia atrás apuntando y fold, lo que se dobla hacia delante al lanzar (rad); stance = px que abre de más cada pierna; shift = px que se va la cadera; dip = px que baja; push = lo que empujan las piernas (px/s); spin = lo que gira en el aire
export const TOSS = { speed: 620, run: 0.6, wind: 0.3, release: 0.135, time: 0.66, lean: 0.18, fold: 0.42, stance: 12, shift: 4, dip: 2.5, push: 70, spin: 7 };
// Comerse el item de la mano (character/eat.ts): raise = s que tarda en llegar a la boca; first = s hasta el primer bocado, every = y entre uno y otro; bites = cuántos; chew = mordiscos
// por segundo al masticar; lower = s que tarda en bajar la mano; nod = lo que baja la cabeza a por cada bocado (rad)
export const EAT = { raise: 0.2, first: 0.28, every: 0.24, bites: 3, chew: 6, lower: 0.25, nod: 0.3 };

// ── Stamina (entities/stamina.ts), de 0 a 1 ──
// run = lo que gasta por segundo corriendo; punch = cada golpe de la serie; scrap = los del suelo; back = la parte que devuelve si da.
// rest / walk = lo que vuelve por segundo quieto y andando; wait = s sin gastar hasta que empieza a volver; gasp = ídem si se vacía;
// again = con cuánto puede volver a correr; low = por debajo de esto pega peor: con weak de su fuerza y slow de su velocidad, vacío; jump = la fuerza con la que salta vacío
export const STAMINA = { run: 1 / 60, punch: [0.09, 0.12, 0.18], scrap: 0.07, back: 0.35, rest: 0.3, walk: 0.2, wait: 0.8, gasp: 1.3, again: 0.4, tired: 0.5, low: 0.3, weak: 0.5, slow: 0.78, jump: 0.68 };

// Las barras de vida y stamina, bajo los pies (fx/bars.ts): below = px por debajo; smooth = s que tarda en llegar al valor; linger = s que aguanta ya llena;
// glow = resplandor (0 = nada); zap = s que dura el chispazo cuando algo baja de golpe, zapLight, lo blanca que se pone (0..1), y zapGlow, el resplandor de más; opacity = a plena luz y a oscuras;
// lifeStay = s que se queda la de vida al perderla; slide = s que tarda la otra en hacerle sitio (la mitad del camino);
// dim = lo que tapa lo de detrás (0 = solo suman su luz, como el ratón)
export const BARS = { below: 7, smooth: 0.09, linger: 0.35, glow: 0.15, dim: 0, zap: 0.4, zapLight: 0.4, zapGlow: 0.3, opacity: [1, 0.75], lifeStay: 2.5, slide: 0.045 };
// Sus colores (0..1), que se suman al fondo: lleno, vacío (Off), la stamina sin aliento, y el chispazo
export const BAR_COLORS = { life: [1, 0.15, 0.13], lifeOff: [0.3, 0.02, 0.04], heal: [0.8, 0.5, 0.42], stamina: [0.95, 0.38, 0.06], staminaOff: [0.23, 0.045, 0.02], fuel: [0.72, 0.5, 0.05], fuelOff: [0.15, 0.09, 0.02], light: [0.62, 0.61, 0.74], lightOff: [0.12, 0.12, 0.15], spent: [0.6, 0.13, 0.05], zap: [1, 0.86, 0.7] };

// ── Pantalla de vídeo por la que se ve la interfaz (fx/vhs.ts) ──
// gap = lo que queda de la interfaz en los huecos entre línea y línea (0 = solo se ve el juego); thin = lo que se ve de las barras de 1 px, que no llevan líneas; drift = lo que bajan las líneas (px de pantalla por segundo);
// la banda de tracking: cada cuánto sale y lo que tarda en cruzar (s), lo ancha que es y lo que se va de lado (px de juego)
export const VHS = { gap: 0.7, thin: 0.85, drift: 2, every: 11, cross: 5, band: 12, slip: 1 };

// ── Items (entities/items.ts) ──
// art = su dibujo, y icon, el del inventario; mass = lo que pesa (1 = normal: más, y le cuesta más seguir a la mano); bounce = lo que rebota; soft = lo blando que es (0 = rígido); food = la vida que da comérselo
export const ITEM_DEFS = {
  bug_meat: { art: './assets/items/bug_meat.png', icon: './assets/ui/icon_bug_meat.png', mass: 1, bounce: 0.18, soft: 0.45, food: 0.12 },
};
export type ItemKind = keyof typeof ITEM_DEFS;
// pull = lo que tarda en llegar a la mano (s); turn = lo que gira al llevarlo de un lado a otro; throwMax = lo más deprisa que sale lanzado (px/s);
// wobble = lo deprisa que tiembla lo blando (rad/s) y calm = lo pronto que se le pasa (0..1); reach = px alrededor en los que también se coge; slip = px que se tiene que quedar atrás, atascado, para que su borde siga sin él;
// thud = golpe que levanta polvo (px/s); most = cuántos puede haber (si hay más, desaparece el más viejo)
export const ITEMS = { pull: 0.014, turn: 0.0034, throwMax: 1000, wobble: 30, calm: 0.13, reach: 2, slip: 9, thud: 220, most: 80 };
// Para probar: esta tecla (la letra, no su sitio) añade una carne de bicho al inventario
export const GIVE_KEY = 'ñ';
// La carne que suelta cada insecto al morir
export const BUG_MEAT = { critter: 1, beetle: 2, baby: 1 };
// Las dos manos del ratón: su hoja y dónde está cada una (x, y, ancho, alto): abierta sobre un item, cerrada al cogerlo
export const HANDS_ART = './assets/ui/cursors.png';
export const HANDS = { open: [17, 6, 7, 8], closed: [31, 6, 7, 8] };
// El borde del item bajo el ratón (0..255), y lo que tarda en salir (s)
export const ITEM_OUTLINE = { color: [255, 67, 0], fade: 0.05 };

// ── Inventario (entities/inventory.ts, fx/monitor.ts) ──
// Medidas en px de juego: wide = ancho del monitor, y glass, lo que es cristal; top, bottom = el marco de arriba y de abajo; bar = a qué altura va la barra del peso;
// slot = lado de una casilla y pitch = de una a la siguiente; reach = a cuánto del borde izquierdo sale, y leave, lo que hay que alejarse de él para que se esconda;
// peek = s que se asoma al elegir con la rueda; glitch, calm = la distorsión al entrar algo (px) y lo que dura (s); gap = el hueco entre líneas (el de VHS)
export const MONITOR = {
  wide: 32, glass: 28, top: 23, bottom: 5, bar: 20, slot: 22, pitch: 23, reach: 14, leave: 10, peek: 1.2, glitch: 3, calm: 0.12, gap: VHS.gap,
  glassColor: [0.05, 0.028, 0.014],
  lit: [1, 0.18, 0], dim: [0.427, 0.078, 0], chosen: [1, 0.831, 0],
};

// ── Ratón (fx/cursor.ts) ──
export const CURSOR_ART = './assets/ui/cursor_cross.png';
// power = lo que brilla; cover = lo que tapa lo de detrás (0 = solo suma su luz); opacity = a la luz y a oscuras; press = lo que queda con el botón apretado;
// al clicar se distorsiona, cada línea hacia un lado: warp = cuánto (px de juego), calm = lo que tarda en calmarse (s), shake = lo deprisa que va y viene (rad/s)
export const CURSOR = { power: 1, cover: 0, opacity: [1, 0.75], press: 0.55, warp: 1.2, calm: 0.08, shake: 34 };

// ── Onda de calor del jetpack ──
export const JET_NOZZLE_BACK = 5;             // la boquilla, detrás del torso (píxeles)
export const JET_NOZZLE_DOWN = 2;             // y algo por debajo del centro del pecho
export const JET_HEAT_ANGLE = 0.22;           // apertura del cono (radianes a cada lado)
export const JET_HEAT_REACH = 100;            // hasta dónde llega el cono si no encuentra suelo (píxeles)
export const JET_HEAT_STRENGTH = 1.6;         // lo que deforma (píxeles de juego)
export const JET_HEAT_WAVE = 7;               // separación entre ondas (píxeles de juego)
export const JET_HEAT_SPEED = 5;              // ondas por segundo que bajan
export const JET_FILL = 0.09;                 // lo que aclara el chorro lo que tiene detrás, para que se vea (0 = solo la onda)
export const JET_FILL_LENGTH = 0.55;          // hasta qué parte del chorro llega ese velo (1 = igual de largo que la distorsión)
export const JET_FADE = 0.45;                 // al apagarlo, lo que tarda en desvanecerse (segundos)
export const JET_TONES = 2;                   // en cuántos tonos se degrada hacia la punta (menos = más se nota el tramado)
export const JET_TRAIL_TIME = 0.7;            // lo que dura cada trozo del chorro (segundos): más = más largo
export const JET_TRAIL_SPEED = 260;           // con qué velocidad sale (px/s)
export const JET_TRAIL_FOLLOW = 0.09;         // al darse la vuelta, lo que tarda el chorro en pasar al otro lado (segundos)
export const JET_TRAIL_DRAG = 2.5;            // lo que se frena en el aire (más = se queda antes donde salió)
export const JET_WATER_PUSH = 1500;           // lo que el chorro empuja el agua hacia abajo (las ondas salen solas)
export const JET_SMOKE_RATE = 0.07;           // cada cuánto sale humo donde el chorro toca el suelo (segundos)

// ── Ragdoll del personaje al caer de muy alto ──
// (la fuerza del golpe es la velocidad que llevaría sin MAX_FALL_SPEED: así también cuentan las caídas más largas)
export const RAGDOLL_FALL_VY = 800;            // aterrizar con más que esto (px/s) lo tumba (~355 px de caída)
export const RAGDOLL_EDGE_VY = 680;            // si cae en el canto de un saliente o en una ladera muy empinada, basta con esto (~255 px)
// Cayendo, darse contra una pared o un saliente también lo tumba. Fuerza = velocidad de lado y parte de la de caída
export const RAGDOLL_HIT = 500;               // fuerza a partir de la que el golpe lo tumba (px/s): con la cabeza, ~285 px de caída
export const RAGDOLL_HIT_HEAD = 0.7;          // parte de la velocidad de caída que cuenta si da con la cabeza...
export const RAGDOLL_HIT_BODY = 0.5;          // ...o con el resto del cuerpo
export const RAGDOLL_TIME = 1.6;               // segundos tirado en el suelo (sin control)
// Levantarse, paso a paso (segundos): una mano, la otra, una rodilla, la otra, un pie delante, y empujar hasta quedar agachado.
// Luego se estira de agachado a de pie. Si a algo le cuesta llegar, el paso se alarga
export const GU_STEPS = [0.3, 0.27, 0.27, 0.3, 0.42, 0.4];
export const GU_STAND = 0.5;
export const GU_BLEND = 0.15;                  // paso de la última pose física a la animación normal
export const GU_SOFT = 0.12;                   // fuerza con la que cada punto va a su pose (por iteración; bajo = más blando)
export const GU_DAMP = 0.86;                   // velocidad que conserva cada fotograma al levantarse (bajo = sin rebotes)
export const GU_EASE = 0.09;                   // lo suave que pasa el cuerpo de una postura a otra (s)
export const GU_HOLD = 0.6;                    // lo clavado que se queda lo que apoya
export const RAGDOLL_GETUP = GU_STEPS.reduce((a, b) => a + b) + GU_STAND;   // tiempo sin control mientras se levanta
export const RAGDOLL_MAX = 7;                  // si no para de rodar, se levanta igualmente a los tantos segundos
export const RAGDOLL_RECOVER = 0.25;           // al levantarse, el control vuelve poco a poco en tantos segundos
export const RAGDOLL_GRAVITY = 900;
export const RAGDOLL_THUD = 180;              // tumbado: golpes contra el suelo más fuertes que esto (px/s) levantan polvo
export const SCRAMBLE_WAIT = 0.22;             // tumbado y pidiendo levantarse con las teclas: s que tiene que llevar en el suelo...
export const SCRAMBLE_WAIT_HARD = 0.5;         // ...y si ha sido un batacazo
export const SCRAMBLE_LOW = 0.25;              // lo que tarda en meter los pies debajo (s)...
export const SCRAMBLE_RISE = 0.32;             // ...y en subir

// ── Con alguien encima (under.ts, ghoul/rider.ts): aceleraciones en px/s² (la gravedad son 900) ──
export const UNDER_LIFT = 3000;               // lo que empuja tu tronco para levantarse: a ti solo te sobra; con él encima, casi
export const UNDER_BURST = 5200;              // ...y el golpe de cadera al pulsar W
export const UNDER_WIND = 0.38;               // el aire que gasta cada golpe de cadera (0..1)
export const UNDER_PUSH = 1500;               // lo que tiras de lado
export const UNDER_PUNCH = 0.46;              // lo que dura un puñetazo desde el suelo (s)
export const GHOUL_BORED = 3.1;               // s que te tiene en el suelo hasta que se cansa de ti (y 0,7 más mirándose las manos antes de levantarse)
export const RIDER_BACK = 58;                 // la fuerza de su espalda para no torcerse (rad/s²)
export const RIDER_HANDS = 1700;              // lo que aguantan sus manos agarradas a tu pecho; con una arriba, la mitad
export const RIDER_TIRE = 1.5;                // lo que se le afloja el agarre por segundo aguantándote mientras te revuelves
export const RIDER_KNEES = 700;               // lo que agarran sus rodillas al suelo
export const RIDER_LEGS = 0.3;                // la parte de su peso que se queda en las rodillas (el resto lo aguantas tú)

export const HURT_LEGS = 0.55;                 // recién golpeado, lo menos que obedecen las piernas (0..1)
export const HURT_BRACE = 10;                  // recién golpeado, lo que ayuda a no caer pulsar hacia el otro lado (rad/s²)
export const CRASH_BLOOD = [320, 400];         // estamparse contra la roca más fuerte que esto (px/s) hace sangre, y con tanto más, a tope
// La vida del jugador (entities/health.ts), de 0 a 1: hit = lo que quita un golpe de fuerza 1; suck = lo que baja por cada parte que le chupan (sip de LEECH);
// lo que cura cada comida, en ITEM_DEFS (food). Al morir: lie = s tirado hasta que
// se va a negro; fade = s que tarda en irse, y en volver
export const HEALTH = { hit: 0.14, suck: 0.3, lie: 1.8, fade: 0.7 };
export const RAGDOLL_BOUNCE = 0.25;            // rebote al chocar con la roca
export const RAGDOLL_FRICTION = 0.75;          // rozamiento con la roca (0 = hielo, 1 = se pega)

// ── Badlands: grupos de formaciones rocosas repartidos por el mundo, en cualquier terreno donde quepan ──
// Detrás, formaciones de fondo (decorado) con arcos y agujeros; delante, losas de roca que se pueden pisar: encima de
// las formaciones, repisas a media altura y montículos en la base
export const BADLANDS_CELL = 1750;             // un grupo como mucho por cada tramo de tantos px...
export const BADLANDS_CHANCE = 0.92;           // ...con esta probabilidad (si hay un sitio que valga)
export const BADLANDS_HALF = [170, 620];       // lo que ocupa un grupo a cada lado (px): de un arco suelto a una fila larga
export const BADLANDS_HEIGHT = 230;            // altura de las formaciones (px sobre la superficie)
export const BADLANDS_FORM_BELOW = 20;         // la formación sigue tantos px bajo la superficie (se junta con el fondo de cueva)
export const BADLANDS_DEPTH = 40;             // a cuántos px del aire (hacia el sol) la formación queda ya del todo oscura
export const BADLANDS_EDGE = 1.7;              // lo clara que queda junto al aire del lado del sol
export const BADLANDS_SLAB_MIN = 45;         // las losas solo por encima de tantos px sobre el suelo (así no molestan al andar)
export const BADLANDS_SLAB_SLOPE = 1.5;      // pendiente máxima de la cara de arriba para llevar losa (1 = 45°)
export const SLAB_ABOVE = 4;                // la roca que queda tantos px por encima de la superficie es losa (losas)
export const PLATFORM_TAP = 0.22;               // soltar la S antes de esto es un toque: baja de la plataforma. Más, es agacharse (s)
export const PLATFORM_DROP_TIME = 0.22;        // al bajar de una plataforma, cuánto tiempo deja de pisarlas (s)
export const SHAFT_SAMPLES = 48;              // haces: muestras hacia la luz (más = más largos y suaves)
export const SHAFT_STEP = 4;                  // separación entre muestras (px): SAMPLES × STEP = largo máximo del haz
export const SHAFT_CAVE_DEPTH = 220;          // en las bocas de cueva, el haz se apaga tras recorrer tanto desde la boca (px)
export const SHAFT_CAVE_FADE = 90;            // los haces se apagan en tantos px al entrar bajo la superficie (boca de cueva)
export const BADLANDS_SHAFT = 0.4;            // fuerza del polvo iluminado de los haces en el aire, sobre el cielo (0 = nada)
export const SHAFT_WALL_AIR = 0.55;            // cuánto del polvo de los haces se ve sobre la pared (el resto es luz en su textura; más = más velado)
export const SHAFT_LIGHT = 1.8;               // luz que los haces echan sobre la pared y el fondo de cueva (× luz del sol; con su relieve)
export const BADLANDS_ARCH_SHADOW = 0.7;      // cuánto sol quitan los arcos y pilares a lo que tienen debajo (personajes, props, suelo)

// ─── Montañas ───
// Macizos sueltos de pizarra: crestas erosionadas en estratos inclinados y cuevas propias que bajan hasta las del subsuelo.
export const MOUNTAIN_CELL = 5600;            // como mucho una montaña por tramo de tantos px
export const MOUNTAIN_CHANCE = 0;             // probabilidad de montaña de las antiguas en cada tramo (0.65 = como estaban). Apagadas: las sierras las hace el relieve
export const MOUNTAIN_HALF = [1000, 1550];    // media anchura (px; menos de 0.28 × MOUNTAIN_CELL: no se sale de su tramo)
export const MOUNTAIN_HEIGHT = [750, 1350];   // altura del pico sobre el terreno (px)
export const MOUNTAIN_OVERHANG = 24;          // cuánto entran y salen las paredes (px; 0 = sin salientes)
export const MOUNTAIN_TUNNEL = [46, 54];       // semialtura de sus túneles (mín, máx)
export const MOUNTAIN_ROOF = 24;              // roca que queda siempre sobre sus cuevas, salvo en las bocas (px): sin esto se abren zanjas y quedan trozos sueltos
export const MOUNTAIN_MOUTH_MAX = 84;         // una boca se abre en menos de tantos px; donde la ladera es más tendida, no hay boca
export const MOUNTAIN_EXIT_MAX = 700;         // una sala sin salida saca una rampa a la ladera si la tiene a menos de tantos px (0 = nunca)
export const MOUNTAIN_TIP = 26;               // lo que puede asomar una punta estrecha sobre la roca de alrededor (px)
export const MOUNTAIN_FORMS = 3;              // zonas con formaciones (arcos y pilares) por montaña, como mucho (0 = ninguna)
export const MOUNTAIN_FORM_HEIGHT = 0.72;     // lo altas que son, respecto a las de los badlands
export const MOUNTAIN_CLEAR = 700;            // no hay montañas a menos de tantos px del inicio
export const MOUNTAIN_FOOT = 700;            // al pie de una montaña hay parches de la tierra de los valles, cada vez menos hasta tantos px de altura
export const MOUNTAIN_SLATE_BELOW = 130;      // la pizarra sigue tantos px bajo el terreno de alrededor
export const SLATE_TEXTURE = './assets/tiles/slate.png';

// ─── Edificios ───
// Su propio bioma (nunca en los badlands ni en el agua). Habitaciones de concreto apiladas, con escaleras de
// metal (escalones de verdad: se suben solos, ver PLAYER_LEDGE) y huecos por donde entra la luz.
export const BUILDINGS: boolean = false;       // edificios sí o no (apagados: el diseño está por madurar)
export const BUILDING_CELL = 750;             // como mucho un edificio por tramo de tantos px
export const BUILDING_CHANCE = 0.9;           // probabilidad de edificio en cada tramo dentro del bioma
export const BUILDING_FREQUENCY = 0.00022;    // tamaño del bioma (más bajo = zonas más largas)
export const BUILDING_AMOUNT = 0.55;          // cuánto del mundo es bioma de edificios (0..1)
export const BUILDING_WALL = 8;               // grosor de paredes, suelos y techos (px)
export const BUILDING_STEP = 8;               // escalones: alto y ancho (px; <= PLAYER_LEDGE para subirlos andando)
export const CONCRETE_BRIGHTNESS = 0.7;       // lo claro que es el concreto (1 = como en su textura)
export const CONCRETE_GRAIN = 0.22;            // cuánto se notan las motas y poros de su textura (0 = liso)
export const CONCRETE_BACK = 0.4;              // lo clara que es la pared del fondo de dentro, respecto a las de delante
export const BUILDING_GRASS = 0.55;           // cuánta hierba crece dentro (0..1)

// ─── Ruinas ───
// Paredes de piedra rotas en la superficie, detrás del jugador y sin choque, como los arcos (world/gen/ruins.ts)
export const COBBLE_TEXTURE = './assets/tiles/cobblestone.png';
export const GRAVEL_TEXTURE = './assets/tiles/gravel.png';     // el suelo de las zonas arruinadas
export const RUIN_CELL = 900;                 // como mucho una por tramo de tantos px
export const RUIN_CHANCE = 0.9;               // probabilidad en cada tramo (si hay un sitio que valga)
export const RUIN_HEIGHT = [135, 185];        // altura de lo que queda en pie (px)
export const RUIN_START_CLEAR = 120;          // ninguna a menos de tantos px del inicio
export const RUIN_BRIGHTNESS = 1.8;            // lo clara que es su piedra (1 = como en su textura)
export const RUIN_RELIEF = 0.6;               // cuánto se marcan sus piedras
export const RUIN_FOOT = 85;                  // sobre una cueva, sus piedras siguen tantos px bajo el suelo, cada vez más sueltas
export const MATTER = 110;                     // (interno, 0..255) en el material: todo gravilla (verde) o todo óxido (azul), en las zonas arruinadas
export const RUST = [[25, 16, 14], [55, 34, 27], [92, 57, 43], [130, 84, 62], [166, 115, 84]];     // el óxido, de lo hondo a lo alto
export const MORTAR = [[52, 41, 34], [78, 64, 53], [106, 89, 73], [134, 114, 95], [160, 139, 117]];    // el cemento de las zonas arruinadas, de lo hondo a lo alto
export const PLASTER = [[72, 58, 48], [100, 83, 69], [127, 107, 90], [152, 131, 112], [176, 154, 133]];   // y el revoque que queda encima, a trozos
export const STAIN = [[52, 26, 19], [98, 46, 26], [138, 72, 38], [154, 100, 66]];                    // lo que chorrea el óxido por ellos, de recién salido a seco
export const RUIN_MARK = [36, 72];            // (interno, 0..255) rojo del material que marca su zona: de ninguna piedra a todas

// ─── Casas ───
// Ruinas de la superficie con su interior (entities/house/shape.ts). Salen en terreno suave, seco y sin cuevas debajo.
export const HOUSES: boolean = true;
export const HOUSE_CELL = 6000;               // como mucho una casa por tramo de tantos px
export const HOUSE_CHANCE = 1;             // probabilidad de casa en cada tramo (si hay un sitio que valga)
export const HOUSE_GAP = 3000;                // de una casa a la siguiente, como poco (de centro a centro, px)
export const HOUSE_START_CLEAR = 250;         // ninguna a menos de tantos px del inicio
export const HOUSE_AHEAD = 5500;              // se dibujan (en otros hilos) a tantos px de la vista: tardan alrededor de un segundo
export const HOUSE_BUILD_MARGIN = 1700;       // y se ponen en el mundo a tantos
export const HOUSE_WORKERS = 3;               // hilos para dibujarlas, como mucho
export const HOUSE_KEEP = 7;                  // las ya dibujadas que se guardan, para no repetirlas al volver
export const HOUSE_FADE = 0.55;               // s que tarda la fachada en desvanecerse al entrar (y en volver)
export const HOUSE_HOLE_FLASH = 4;              // cuánto se ve desde fuera, por los agujeros, la pared de dentro alumbrada con la linterna
export const HOUSE_LIGHT_REACH = 3.6;   // la luz del día entra en la fachada desde el borde, como en la roca, pero tantas veces más hondo
export const HOUSE_LIGHT_FLOOR = 0.3;   // y en el centro queda esta parte (0 = negro, como la roca)
export const HOUSE_SKY = 0.55;          // cuánto tiñe el cielo que tiene detrás el borde de la fachada (0 = nada: parece recortada)...
export const HOUSE_SKY_DEEP = 15;       // ...y hasta cuántos px entra
export const HOUSE_FOOT = 0.75;         // cuánto tapa la tierra el pie de la pared (0..1)
export const HOUSE_HOLE_SUN = 1.6;            // cuánto sol dejan en la pared del fondo los agujeros de la fachada (0 = nada; con mucho, parecen pegatinas)

// ── Ghouls ──
export const GHOULS: boolean = true;             // duerme uno en el rincón más oscuro de cada casa
export const GHOUL_LIT = 0.08;                   // s que tiene que darle la linterna para despertarlo
export const GHOUL_GLOW = 110;                   // con la linterna encendida más cerca que esto (px), aunque no le apuntes, acaba notándola
export const GHOUL_HEAR = 76;                    // pasar de pie más cerca que esto (px) lo despierta aunque no haya luz...
export const GHOUL_HEAR_RUN = 160;               // ...y corriendo, desde aquí. A gatas, nunca
export const GHOUL_ROAR = 2.7;                   // lo que dura el grito (s)
export const GHOUL_PACE = [0.5, 2];           // persiguiendo: lo despacio y lo deprisa que va (1 = el personaje andando)
export const GHOUL_PAIN = 0.55;                     // cuánto le duele: cada cuánto le dan espasmos y calambrazos (0.5 = la mitad, 2 = el doble)
export const GHOUL_ARM = [5, 6];                 // lo que se le acortan el brazo y el antebrazo respecto a su dibujo (px)
// Si sales de su casa, corre a esconderse en lo más hondo y te espera despierto
export const GHOUL_WAIT = 45;                    // s que te espera ahí antes de volver a dormirse
export const GHOUL_SPRING = 105;                 // esperándote, se te echa encima si te ve más cerca que esto (px), aunque vayas a gatas
export const GHOUL_HEADS = 3;                    // cabezas distintas: ghoul_head.png y ghoul_head_1.png, _2..., cada una con su ghoul_jaw del mismo número
export const GHOUL_SPAWN: boolean = false;       // uno suelto donde se empieza, para probar la pelea a campo abierto
export const GHOUL_DOOR = 44;                    // no se acerca a la calle más que esto (px)
export const GHOUL_LIFE = 26;                    // lo que aguanta: un puñetazo quita 1, y en la cabeza 2 (Infinity = no muere, para probar la pelea)
export const GHOUL_CORPSE = [3.5, 13];           // muerto: s hasta que empieza a consumirse, y lo que tarda en no quedar nada
export const GHOUL_SMOKE = 1;                    // el humo que echa al consumirse (0 = nada, 2 = el doble)
export const GHOUL_HAND = 210;                  // la velocidad de la mano (px/s) a la que un zarpazo empuja eso; más lenta, menos
// Cada ataque: wind = lo que se le ve venir; go = lo que dura el golpe; after = lo que tarda en rehacerse (s); back = lo que recula al cargar,
// step = el paso que da al salir, mínimo y máximo (px/s); tilt = lo que se echa atrás (rad/s²); over = lo que se le va el cuerpo si falla; air = lo que le cansa
export const GHOUL_MOVES = {
  rake: { wind: 0.9, go: 0.4, after: 0.75, back: 24, step: [55, 135], tilt: 5, over: 42, air: 0.24 },
  back: { wind: 0.6, go: 0.38, after: 0.75, back: 0, step: [35, 75], tilt: 0, over: 30, air: 0.18 },
  ram: { wind: 1.05, go: 1.05, after: 0.7, back: 38, step: [90, 150], tilt: 3, over: 85, air: 0.34 },
  leap: { wind: 0.95, go: 1.2, after: 0.6, back: 22, step: [0, 0], tilt: 2, over: 0, air: 0.4 },
};
// Su miedo (nerve.ts): limit = lo que aguanta encima antes de salir corriendo (1 = un directo); heal = lo que se le pasa por segundo;
// wits = las veces que ve venir un puñetazo (0..1); counter = las que devuelve uno que ha parado; block = lo que le llega de un golpe parado
// fury = los golpes seguidos que aguanta antes de devolvértela pase lo que pase (entre uno y otro), y cool = lo que se le pasa por segundo;
// finish = las veces que, si te ha dado así, remata echándosete encima; spring = los pasitos atrás que son para coger impulso y volver
export const GHOUL_NERVE = { limit: 6, heal: 0.25, wits: 0.42, counter: 0.7, block: 0.3, fury: [2.4, 3.6], cool: 0.8, finish: 0.7, spring: 0.8 };
// La altura (ambush.ts): every = cada cuánto se le ocurre subirse a un piso; far = lo largo que puede ser el camino; hold = lo que acecha desde arriba;
// slip = cada cuánto se te puede escapar si le estás cascando; again = lo que tarda en volver a tirarse; guard = lo que te espera junto al agujero si te metes en el sótano (s, y px)
export const GHOUL_HIGH = { every: [4, 8], far: 400, hold: [1.2, 2.4], again: [2, 4], guard: [0.9, 1.7], slip: [2.5, 4.5], brawl: 2.8 };
export const GHOUL_REST = [0.2, 1];         // lo que espera entre un ataque y otro: fresco y cansado (s)
export const RAKE_PUSH = 125;                  // lo que te empuja una garra (px/s) a la velocidad GHOUL_HAND
export const RAM_TOPPLE = 120;                  // embistiendo: desde qué choque te tira al suelo (px/s). Agachado lo aguantas; yendo andando hacia él, casi
export const GHOUL_BLOOD = [52, 2, 7];          // el color de su sangre (rojo muy oscuro), antes de la luz
export const BLOOD_TONES = [[22, 2, 5], [42, 4, 8], [64, 6, 10], [90, 9, 13]];   // ...y como queda en pantalla, de sombra a sol (se suman a la paleta)
export const PLAYER_BLOOD = [80, 5, 9];         // la del jugador, antes de la luz
export const CRITTER_BLOOD = [15, 34, 7];        // la de las cochinillas (verde muy oscuro), antes de la luz
export const GREEN_TONES = [[6, 13, 4], [11, 25, 7], [19, 40, 11], [30, 60, 17]];   // ...y como queda en pantalla
export const BEETLE_BLOOD = [17, 1, 3];         // la de los coleópteros (casi negra, con un punto de rojo)
export const PLAYER_BLOOD_MOST = 0.45;          // lo más que se llega a cubrir cada pieza suya (0..1)
export const PLAYER_HEAL = [12, 25];            // s sin recibir hasta que empieza a reponerse, y lo que tarda en quedar limpio y derecho
export const PUNCH_CAMERA = 2.4;                // y hacia donde pegas tú, con el primer golpe de la serie (los otros, más)
export const HIT_CAMERA = 3;                    // lo que se va la cámara hacia donde te pegan (px), en un buen golpe
export const BLOOD_DROPS = 1;                   // cuántas gotas saltan con cada golpe (0 = ninguna, 2 = el doble)
export const BLOOD_STAIN = 45;                  // lo que dura una mancha en el suelo (s)...
export const BLOOD_DRY = 0.7;                   // ...y qué parte de ese tiempo pasa desvaneciéndose (0..1)
export const GHOUL_BLOOD_SIZE = 0.8;             // lo grandes que son las salpicaduras
export const GHOUL_BLOOD_MOST = 0.7;           // lo más que se llega a cubrir cada pieza (0..1): entero, parecería otro bicho
export const GHOUL_RELIEF = 0.5;                // el relieve de su cuerpo (el bulto de cada pieza; 0 = plano)
export const GHOUL_FOLD = 0.4;                  // cuánto se oscurece lo que queda detrás de otra pieza
export const GHOUL_SHADE = [0.7, 1.25];           // lo más oscuro y lo más claro que el relieve deja una parte, respecto a la luz que hay: más, y se come su dibujo
export const GHOUL_BLEED = [0.36, 0.16, 0.2];     // carne: cuánto se corre la luz bajo la piel, en rojo, verde y azul (0 = dibujo nítido). El rojo llega más lejos
export const GHOUL_SPOT = [0.48, 0.46, 0.44];       // ronchas oscuras: lo que oscurecen la piel, en rojo, verde y azul (con menos verde y azul que rojo parecen sangre)
export const GHOUL_PALE = [1.2, 1.09, 0.93];         // ronchas blanquecinas: su color
export const GHOUL_THIN = 0.2;                  // cuánta luz atraviesa lo fino (dedos, bordes, mandíbula)
export const GHOUL_WET = 0.38;                  // brillo húmedo
export const GHOUL_BURN = 1.05;                   // desde cuánta luz se frena, para que la linterna no lo queme
