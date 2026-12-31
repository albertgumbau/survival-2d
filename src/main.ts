import { Blow } from './entities/character/blow';
import { Application, Assets, Container, FillGradient, Filter, GlProgram, Graphics, RenderTexture, Sprite, Texture, TextureSource, UniformGroup, defaultFilterVert } from 'pixi.js';
import {
  BACKGROUND_COLOR, PALETTE_GREYS, SKY_TOP_COLOR, SKY_BOTTOM_COLOR, TERRAIN_TEXTURE, SAND_TEXTURE, MUD_TEXTURE, GRASS_TEXTURE, GRASS_TONES, SLAB_TEXTURE, SLATE_TEXTURE, COBBLE_TEXTURE, GRAVEL_TEXTURE, NEW_SEED_KEY,
  TERRAIN_PIXEL_SIZE, CHUNKS_PER_FRAME, UNLIT_KEY, FLASHLIGHT_KEY, FLASH_RANGE, FLASH_COLOR, FLASH_BOUNCE_LIGHT, FLASH_BOUNCE_RADIUS,
  CAMERA_FOLLOW_X, CAMERA_FOLLOW_Y, CAMERA_REACH, HEALTH, CAMERA_LOOK, CAMERA_LOOK_SMOOTH, CAMERA_LOOK_DEADZONE, MAP_KEY, TELEPORT_KEY, GOTO_KEY, PLAYER_HEIGHT, MAP_HOLD_TO_VIEW, MAP_ZOOM, MAP_ZOOMS, MAP_CHUNKS_PER_FRAME, MAP_MARKER_COLOR,
  FLASH_BATTERY, FLASH_WEAK, LATER_REACH, PALETTE_COLORS, PUNCH_COMBO, PUNCH_STEP, PUNCH_KNOCK, PUNCH_RECOIL, STAMINA, LEECH, HIT_CAMERA, PUNCH_CAMERA, JET_HEAT_REACH, JET_HEAT_ANGLE, JET_SMOKE_RATE, GHOUL_SMOKE, KILL_BLOW, DUST_INDOOR_MORE, DUST_STEP, RAGDOLL_THUD, HARD_LAND_VY, HARD_LAND_RANGE,
  GIVE_KEY, TOSS, ITEM_DEFS, ItemKind,
} from './config';
import { World } from './world/world';
import { isGround } from './world/tiles';
import { SpriteLayers, MATERIALS } from './render/spriteLayers';
import { PlayerLayer } from './render/playerLayer';
import { SHAFT_FRAGMENT } from './render/shaders/shaft';
import { Water } from './fx/water';
import { TouchPads, isTouch } from './core/touch';
import { Heat } from './fx/heat';
import { Gore, OF } from './fx/gore';
import { Trail } from './fx/trail';
import { recolor } from './render/recolor';
import { Palette } from './fx/palette';
import { Critters } from './entities/critters';
import { Beetles } from './entities/beetles';
import { Props } from './entities/props';
import { DebugCamera } from './core/camera';
import { Spring } from './core/spring';
import { measureScreen } from './core/screen';
import { Player } from './entities/player';
import { Tank } from './entities/tank';
import { Character } from './entities/character';
import { CHAR_PARTS, Rig } from './entities/character/rig';
import { Lighting } from './render/lighting';
import { Dust } from './fx/dust';
import { Houses } from './entities/houses';
import { Nests } from './entities/nests';
import { Host } from './entities/host';
import { Ghouls } from './entities/ghouls';
import { SmokeView } from './fx/smokeView';
import { Bars } from './fx/bars';
import { Cursor } from './fx/cursor';
import { Outline } from './fx/outline';
import { Items } from './entities/items';
import { Inventory } from './entities/inventory';
import { Wield } from './entities/wield';
import { lob } from './entities/character/toss';
import { vhs } from './fx/vhs';
import { breathe, warmShaders } from './render/warmup';

// Todo pixelado, sin suavizado
TextureSource.defaultOptions.scaleMode = 'nearest';

async function start() {
  let size = measureScreen();

  const app = new Application();
  await app.init({
    width: size.canvasW,
    height: size.canvasH,
    resolution: 1,        // trabajamos en píxeles reales de pantalla
    autoDensity: false,
    background: BACKGROUND_COLOR, // el cielo
    antialias: false,
    roundPixels: true,
    preference: 'webgl',
    autoStart: false,     // nada se dibuja hasta que está todo
  });
  const shaders = warmShaders(app.renderer);     // la gráfica los va compilando mientras se carga lo demás

  // El terreno se dibuja directamente en pantalla, a resolución real (bordes finos)
  // La semilla puede venir en la dirección (?seed=123). Si no, una al azar, que se apunta ahí: al recargar sigue el mismo mundo
  const anySeed = () => 1 + Math.floor(Math.random() * 999999);
  const query = new URLSearchParams(location.search), urlSeed = Number(query.get('seed'));
  const seed = Number.isFinite(urlSeed) && urlSeed > 0 ? urlSeed : anySeed();
  if (seed !== urlSeed) { query.set('seed', String(seed)); history.replaceState(null, '', `?${query}`); }
  const charTextures = Promise.all(CHAR_PARTS.map((n) => Assets.load<Texture>(`./assets/char/${n}.png`)));
  const [rockTexture, sandTexture, mudTexture, grassTexture, slabTexture, slateTexture, cobbleTexture, gravelTexture] = await Promise.all([TERRAIN_TEXTURE, SAND_TEXTURE, MUD_TEXTURE, GRASS_TEXTURE, SLAB_TEXTURE, SLATE_TEXTURE, COBBLE_TEXTURE, GRAVEL_TEXTURE].map((u) => Assets.load(u)));
  const world = new World(seed, rockTexture, sandTexture, mudTexture, grassTexture, slabTexture, slateTexture, cobbleTexture, gravelTexture);
  await breathe();
  // La luz sale del cielo: para cambiar el cielo (día, noche...) basta con lighting.setSky(arriba, abajo)
  const lighting = new Lighting(SKY_TOP_COLOR, SKY_BOTTOM_COLOR);
  window.addEventListener('keydown', (e) => {
    if (e.code !== NEW_SEED_KEY || e.repeat) return;
    location.search = `?seed=${anySeed()}`;
  });
  // Cielo: degradado suave de arriba a abajo de la pantalla, detrás del terreno
  const sky = new Graphics();
  // Toda la escena (cielo, terreno, sprites) va en un contenedor: el agua es un filtro sobre ella (refracta lo de detrás)
  const scene = new Container();
  app.stage.addChild(scene);
  scene.addChild(sky);
  function drawSky() {
    const g = new FillGradient({
      type: 'linear', start: { x: 0, y: 0 }, end: { x: 0, y: 1 },
      colorStops: [{ offset: 0, color: lighting.skyTop }, { offset: 1, color: lighting.skyBottom }],
      textureSpace: 'local',
    });
    sky.clear().rect(0, 0, size.canvasW, size.canvasH).fill(g);
  }
  // Terreno y sprites, juntos: van a la paleta (el cielo, detrás, no)
  const land = new Container();
  scene.addChild(land);
  // El terreno se calcula una vez por píxel de terreno en esta imagen, que se muestra ampliada: sale lo mismo que pintándolo en la
  // pantalla y la gráfica trabaja 9 veces menos (era casi todo lo que costaba un fotograma). En el mapa va directo
  const terrainRT = RenderTexture.create({ width: 1, height: 1, scaleMode: 'nearest', dynamic: true });
  const terrainSprite = new Sprite(terrainRT), terrainHolder = new Container();
  land.addChild(terrainSprite);
  terrainHolder.addChild(world.container);

  // Los sprites (jugador, bichos, marcas...) se dibujan a resolución baja en esta textura transparente...
  // (un píxel más de ancho y de alto: la imagen se desplaza una fracción de píxel con la cámara y así no se ve el borde)
  const lowRes = RenderTexture.create({ width: size.gameW + 1, height: size.gameH + 1, scaleMode: 'nearest', dynamic: true });   // dynamic: el sprite que la muestra se entera al cambiar de tamaño
  const root = new Container();

  // ...y esta textura se muestra escalada por un número entero. Así todos los sprites quedan a la misma escala de pixel.
  const screen = new Sprite(lowRes);
  screen.scale.set(size.scale);
  land.addChild(screen);

  // Marca de "estás aquí" para el mapa alejado: una cruz de 3x3 píxeles de juego en el centro
  const marker = new Graphics()
    .rect(-1, 0, 3, 1).rect(0, -1, 1, 3)
    .fill(MAP_MARKER_COLOR);
  marker.visible = false;

  // La vista se adapta a la ventana
  function applySize() {
    size = measureScreen();
    // (al tamaño exacto que se ha medido: si la barra del navegador del móvil lo cambia, la imagen no se estira)
    Object.assign(app.canvas.style, { width: `${size.cssW}px`, height: `${size.cssH}px` });
    app.renderer.resize(size.canvasW, size.canvasH);
    lowRes.resize(size.gameW + 1, size.gameH + 1);
    screen.scale.set(size.scale);
    marker.position.set(Math.floor(size.gameW / 2), Math.floor(size.gameH / 2));
    drawSky();
  }
  applySize();
  window.addEventListener('resize', applySize);

  { const x = Number(new URLSearchParams(location.search).get('x')); await world.prepare(0); if (x && Number.isFinite(x)) await world.prepare(x); }
  const camera = new DebugCamera(0, world.surfaceHeight(0) - 40);

  // ── Personaje ──
  const textures: Record<string, Texture> = {};
  (await charTextures).forEach((t, i) => { t.source.scaleMode = 'nearest'; textures[CHAR_PARTS[i]] = t; });
  // También se puede empezar en un sitio concreto: ?seed=123&x=-600&y=150
  const qs = new URLSearchParams(location.search);
  const startX = Number(qs.get('x')), startY = Number(qs.get('y'));
  const hasStart = qs.has('x') && Number.isFinite(startX);
  const player = new Player(world, hasStart ? startX : 0, hasStart && qs.has('y') && Number.isFinite(startY) ? startY : world.surfaceHeight(hasStart ? startX : 0));
  const character = new Character(new Rig(textures), world);
  camera.x = player.x; camera.y = player.y - 36;
  const reach = size.gameW / 2 + LATER_REACH, houseNear = world.housesNear(camera.x - reach, camera.x + reach).length > 0;
  if (houseNear) shaders.later();
  await breathe();
  const props = await Props.create(world, seed, lighting);
  await breathe();
  const critters = await Critters.create(world, seed);
  await breathe();
  const beetles = await Beetles.create(world, seed);
  await breathe();
  const dust = new Dust(world);
  const palette = PALETTE_COLORS > 0 ? new Palette([rockTexture, sandTexture, recolor(grassTexture, GRASS_TONES.moss), mudTexture, grassTexture, slabTexture, slateTexture, ...Object.values(textures), ...props.textures, ...critters.paletteTextures], PALETTE_GREYS) : null;
  const water = new Water(world, seed, palette);
  await breathe();
  // Onda de calor del jetpack (encima de todo, solo mientras se vuela)
  // El personaje va en su propia capa, encima de los demás sprites
  const layers = new SpriteLayers(world);
  const playerLayer = new PlayerLayer(layers, character.container);
  land.addChild(playerLayer.view);
  const trail = new Trail(world);
  const heat = new Heat(playerLayer.raw, playerLayer.rect, trail);
  palette?.rebuild(lighting);

  await breathe();
  if (palette) land.filters = [palette.filter];
  const smoke = new SmokeView(dust, layers, playerLayer.raw, playerLayer.rect);
  scene.filters = [water.filter];
  app.stage.addChildAt(smoke.patch.view, app.stage.getChildIndex(scene) + 1);
  app.stage.addChildAt(heat.patch.view, app.stage.getChildIndex(scene) + 2);
  const bars = new Bars();
  app.stage.addChildAt(bars.view, app.stage.getChildIndex(heat.patch.view) + 1);
  const cursor = await Cursor.create();
  const outline = new Outline();
  const inventory = await Inventory.create(terrainRT);
  const black = new Sprite(Texture.WHITE); black.tint = 0; black.visible = false;      // (al morir)
  app.stage.addChild(outline.view, inventory.view, black, cursor.view);                            // (encima de todo)
  let dark = 0;                                               // lo oscuro que está donde el personaje (bajo tierra, en una casa o de noche)
  let jetPow = 0, jetSmokeT = 0, allReady = false;     // allReady: ya están también los shaders de humo y barras

  // ── Capas de sprites, de atrás adelante ──
  // Primero los haces de luz (godrays): una capa a pantalla completa justo encima del terreno, que aclara
  const shaftU = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' } });
  const shaftSprite = new Sprite(Texture.WHITE);
  shaftSprite.filters = [new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SHAFT_FRAGMENT }),
    resources: { shaftU, terrainUniforms: world.shared, ...world.maps.resources() },
    resolution: 1,
  })];
  root.addChild(shaftSprite);
  // Luego los sprites, cada capa con su material (misma luz que el terreno). Las de mallas que se doblan van aparte
  root.addChild(layers.root);
  // Entre los dos, las casas
  const houses = new Houses(world, seed, layers.makeUniforms({ relief: 1, buried: true }), props);
  root.addChildAt(houses.view, 1);
  const nests = new Nests(world, seed, layers.makeUniforms({ relief: 1, buried: true }), props);
  root.addChildAt(nests.view, 1);
  beetles.nests = nests; nests.mood = (n) => beetles.temper.level(n);
  // Los que se le agarran al personaje van en su propia imagen, como él y delante de él
  const host = beetles.host = new Host(player, character), leechLayer = new PlayerLayer(layers, beetles.clings, 160, MATERIALS.beetle);
  land.addChild(leechLayer.view);
  layers.add(props.layers.glow, MATERIALS.glow, { prerender: true });
  layers.add(props.layers.plant, MATERIALS.plant, { prerender: true });
  layers.add(props.layers.matte, MATERIALS.matte, { prerender: true, under: props.hanging });
  layers.add(props.layers.rock, MATERIALS.rock, { prerender: true });
  const gore = new Gore(world, (x, y) => water.covers(x, y));
  layers.add(gore.stains, MATERIALS.stain, { prerender: true, hideOnMap: true, behind: true });
  layers.add(critters.container, MATERIALS.critter, { prerender: true, hideOnMap: true, behind: true });
  // Los items, con el brillo de los coleópteros (y en su misma capa: otra sería otra pasada). El que se lleva en la mano, aparte y delante
  const items = await Items.create(world), wield = new Wield(character.container, items.tex), handLayer = new PlayerLayer(layers, items.hand, 64, MATERIALS.beetle), bugs = new Container();
  land.addChild(handLayer.view);
  items.wet = (x, y) => water.covers(x, y);
  items.indoors = () => houses.indoors;
  items.onThud = (x, y, v) => dust.land(x, y, Math.min(1, (v - 200) / 500) * 0.35, 0.25, 4);
  bugs.addChild(beetles.container, items.container);
  layers.add(bugs, MATERIALS.beetle, { prerender: true, hideOnMap: true, behind: true });
  const ghouls = await Ghouls.create(world, houses);
  layers.add(ghouls.container, MATERIALS.ghoul, { prerender: true, hideOnMap: true, behind: true, relief: ghouls.relief });
  layers.add(gore.drops, MATERIALS.drop, { prerender: true, hideOnMap: true, behind: true });
  root.addChild(marker);

  // ── Mapa alejado con cámara libre (J) ──
  // Al entrar, la cámara libre empieza donde está el personaje y se mueve con WASD; al salir vuelve a seguirlo. Con T, él va a ella.
  let mapMode = false, teleporting = false, mapZoom: number = MAP_ZOOM, wheel = 0, litZoom = 0, litAge = 0;
  const setMap = (on: boolean) => {
    if (on && player.health.dead) return;
    if (on && !mapMode) { camera.x = player.x; camera.y = player.y - 36; }
    mapMode = on;
    teleporting = false;
  };
  /** P: pide a dónde ir. Vale "x y", solo "x" (a la superficie), "casa", "nido" o "ruinas" (lo más cercano) o el texto entero de arriba a la izquierda, con su semilla */
  async function askWhere() {
    const text = prompt('¿A dónde vas?   x y   (solo x: a la superficie)   o   casa   o   nido   o   ruinas', `${Math.round(player.x)} ${Math.round(player.y)}`);
    window.dispatchEvent(new Event('blur'));                  // (mientras está abierto no llega el soltar de las teclas)
    if (!text) return;
    const home = /casa/i.test(text) ? houses.nearest(player.x) : /nido/i.test(text) ? await nests.nearest(player.x) : /ruina|zona/i.test(text) ? await world.nearestWreck(player.x) : null;
    const tag = (k: string) => { const m = text.match(new RegExp(`${k}\\W*?(-?\\d+)`, 'i')); return m ? Number(m[1]) : undefined; };
    const n = (text.match(/-?\d+/g) ?? []).map(Number);
    let to = tag('seed'), x = tag('x'), y = tag('y');
    if (home) { to = undefined; x = home.x; y = home.y; }
    if (x === undefined) [to, x, y] = n.length > 2 ? n : [to, ...n];
    if (x === undefined) return;
    if (to !== undefined && to > 0 && to !== seed) { location.search = `?seed=${to}&x=${x}${y === undefined ? '' : `&y=${y}`}`; return; }
    setMap(false);
    camera.x = x; camera.y = (y ?? world.surfaceHeight(x)) - PLAYER_HEIGHT / 2;
    teleporting = true;
  }
  window.addEventListener('keydown', (e) => {
    if (e.code === UNLIT_KEY && !e.repeat) world.shared.uniforms.uUnlit = world.shared.uniforms.uUnlit > 0.5 ? 0 : 1;
    if (e.code === TELEPORT_KEY && !e.repeat && mapMode) teleporting = true;
    if (e.code === GOTO_KEY && !e.repeat) askWhere();
    if (e.key.toLowerCase() === GIVE_KEY && !e.repeat && !mapMode) inventory.stock('bug_meat', true);
    if (e.code !== MAP_KEY || e.repeat) return;
    setMap(MAP_HOLD_TO_VIEW ? true : !mapMode);
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === MAP_KEY && MAP_HOLD_TO_VIEW) setMap(false);
  });
  // Si la ventana pierde el foco con la tecla pulsada, no nos quedamos atascados en el mapa
  window.addEventListener('blur', () => { if (MAP_HOLD_TO_VIEW) setMap(false); });

  // La página no hace nada con el ratón (menú, selección, arrastrar, zoom, autoscroll): solo lo lee el juego
  for (const ev of ['contextmenu', 'selectstart', 'dragstart', 'auxclick'] as const) window.addEventListener(ev, (e) => e.preventDefault());
  /** Levantándose del suelo: hasta estar de pie no se pega */
  const rising = () => character.rising || player.scrambling;
  /** Lleva algo de comer en la mano y le falta vida: el clic se lo come, en vez de pegar */
  const hungry = () => !player.knocked && !character.toss.on && !character.punching && player.health.value < 1 && !!inventory.selected && ITEM_DEFS[inventory.selected].food > 0;
  /** Comiendo: cada bocado se nota en la carne y gotea; con el último, la vida */
  function eat() {
    const { eat: E } = character, kind = inventory.selected;
    if (E.on && player.knocked) E.stop();
    if (E.on && !E.gone && (kind !== eating || mapMode)) E.quit();
    if (!E.on) {
      eating = kind;
      if (munch && !rising() && !player.health.dead && !mapMode && hungry()) E.start(wield.bitten);      // (sigue pulsado: el siguiente)
    }
    const n = E.take();
    if (!n || !kind) return;
    const { x, y } = character.mainHand, side = player.facing;
    for (let i = 0; i < 4; i++) gore.drop(x - side * 3, y, side * (10 + Math.random() * 35) * (i % 2 ? 1 : -0.4), -20 - Math.random() * 30, OF.beetle, i === 0);
    if (E.gone) { inventory.spend(); player.health.heal(ITEM_DEFS[kind].food); } else wield.bite(side);
  }
  let eating: ItemKind | null = null, munch = false;      // lo que se está comiendo, y si sigue el clic pulsado
  /** Puñetazo hacia el ratón (si está detrás, se gira) */
  function punch() {
    if (rising() || player.health.dead || character.eat.on) return;
    if (hungry()) { character.eat.start(wield.bitten); return; }
    const at = { x: lastView.x + mouse.x / lastView.ppu, y: lastView.y + mouse.y / lastView.ppu };
    // Quieto se gira entero; corriendo o volando gira solo de cintura para arriba y las piernas siguen a lo suyo
    const side = !mouse.moved || Math.abs(at.x - player.x) < 2 ? player.facing : Math.sign(at.x - player.x);
    if (!player.knocked && Math.abs(player.vx) < 30 && player.steering === 0) player.facing = side;
    // Al que está en el suelo hay que agacharse a darle
    if (!player.knocked && at.y > player.y - 34 && ghouls.downNear(player.x, player.y)) player.stoop(0.5);
    character.punch(side);
  }
  /** Lanzar (clic derecho): mientras se apunta, se gira hacia el ratón; al salir de la mano, el item vuela hasta donde apunta */
  function toss() {
    const { toss: T } = character, to = character.lookAt;
    if (T.on && (!inventory.selected && !T.gone || mapMode)) T.quit();
    if (T.on && !T.gone && to) {
      const S = character.chestAt, side = Math.abs(to.x - player.x) < 3 ? T.side : Math.sign(to.x - player.x), v = lob(to.x - S.x, to.y - S.y, TOSS.speed);
      T.side = side; T.rise = Math.atan2(-v.y, Math.abs(v.x));
      if (!player.knocked && Math.abs(player.vx) < 30 && player.steering === 0) player.facing = side;
    }
  }
  function fling() {
    if (!character.toss.take()) return;
    const kind = inventory.spend(), H = character.mainHand, C = character.chestAt, dir = character.toss.side;
    if (!kind) return;
    // (si la mano ha pasado por dentro de la roca, sale de antes de llegar a ella)
    let k = 0;
    for (; k < 1; k += 0.1) { const q = k + 0.2; if (isGround(world.getTile(C.x + (H.x - C.x) * q, C.y + (H.y - C.y) * q))) break; }
    const x = C.x + (H.x - C.x) * Math.min(1, k), y = C.y + (H.y - C.y) * Math.min(1, k), to = character.lookAt ?? { x: x + dir * 200, y };
    const v = lob((to.x - x) * dir > 4 ? to.x - x : dir * 4, to.y - y, TOSS.speed + Math.max(0, player.vx * dir) * TOSS.run), it = items.add(kind, x, y, v.x, v.y, dir * TOSS.spin);
    it.q = 0; Object.assign(it.shape, wield.shape);
    if (player.onGround) player.thrust(dir, TOSS.push, 155);
  }
  window.addEventListener('mousedown', (e) => {
    e.preventDefault();
    { const dpr = window.devicePixelRatio || 1; mouse.x = e.clientX * dpr; mouse.y = e.clientY * dpr; mouse.moved = true; }
    if (e.button === 0 && !mapMode && !inventory.press() && !items.grab()) { punch(); munch = character.eat.on; }         // clic izquierdo: el inventario, coger el item que haya ahí o, si no, puñetazo
  });
  // Clic derecho: el item que haya ahí (o el que se lleve cogido) va al inventario; si no hay ninguno, se lanza el de la mano
  function stash(it = items.held ?? items.over) {
    if (!it) return false;
    inventory.stock(it.kind, true, mouse); items.remove(it);
    return true;
  }
  /** Con el derecho pulsado (si no está lanzando), recoge todo lo que toque el ratón al pasar. from = dónde estaba, en el mundo */
  const sweep = { on: false, from: null as { x: number; y: number } | null };
  function gather(at: { x: number; y: number } | null) {
    if (character.toss.on || mapMode) sweep.on = false;
    if (sweep.on && at && !inventory.inside) for (const it of items.along(sweep.from ?? at, at)) stash(it);
    sweep.from = at;
  }
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 2 || mapMode || inventory.inside || character.toss.on) return;
    if (!stash() && inventory.selected && !rising() && !player.knocked) { munch = false; character.toss.aim(); } else sweep.on = true;
  });
  window.addEventListener('mouseup', (e) => { if (e.button === 2) { character.toss.release(); sweep.on = false; } });
  window.addEventListener('mouseup', (e) => { if (e.button === 0) { munch = false; inventory.release(); items.release(); } });
  window.addEventListener('blur', () => { munch = sweep.on = false; character.toss.quit(); inventory.cancel(); items.release(); });
  // La rueda: el inventario y, en el mapa, se aleja y se acerca hacia donde apunta el ratón
  window.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!mapMode) { inventory.roll(e.deltaMode === 0 ? e.deltaY : e.deltaY * 33); return; }
    wheel += e.deltaMode === 0 ? e.deltaY : e.deltaY * 33;
    if (Math.abs(wheel) < 50) return;                         // (los paneles táctiles mandan muchos pasos pequeños)
    const next = MAP_ZOOMS[Math.max(0, Math.min(MAP_ZOOMS.length - 1, MAP_ZOOMS.indexOf(mapZoom) + Math.sign(wheel)))];
    wheel = 0;
    const dpr = window.devicePixelRatio || 1, k = (mapZoom - next) / size.scale;
    camera.x += (e.clientX * dpr - app.canvas.width / 2) * k;
    camera.y += (e.clientY * dpr - app.canvas.height / 2) * k;
    mapZoom = next;
  }, { passive: false });
  document.body.style.userSelect = 'none';

  // ── Semilla y coordenadas (arriba a la izquierda) ──
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;left:8px;top:6px;z-index:10;color:#fff;font:12px monospace;text-shadow:0 1px 2px #000;pointer-events:none;user-select:text';
  document.body.appendChild(hud);
  let hudT = 0;
  app.ticker.add(() => {
    hud.style.clipPath = `inset(-2px -2px -2px ${Math.max(-2, inventory.right / (window.devicePixelRatio || 1) - 8)}px)`;      // (el monitor le pasa por delante)
    if ((hudT += app.ticker.deltaMS) < 150) return;
    hudT = 0;
    hud.textContent = `seed ${seed}   x ${Math.round(player.x)}   y ${Math.round(player.y)}`;
  });

  // ── Ratón ──
  const lastView = { x: 0, y: 0, ppu: 1, left: 0, top: 0 };          // left, top = la esquina exacta, con su fracción de píxel
  /** Dónde apunta el ratón, para coger cosas (null = no hay ratón, o se está en el mapa) */
  const handAt = () => (cursor.on && mouse.moved && !mapMode ? { x: lastView.left + mouse.x / lastView.ppu, y: lastView.top + mouse.y / lastView.ppu } : null);
  const mouse = { x: 0, y: 0, moved: false };
  window.addEventListener('mousemove', (e) => {
    const dpr = window.devicePixelRatio || 1;
    mouse.x = e.clientX * dpr; mouse.y = e.clientY * dpr; mouse.moved = true;
  });
  // En el móvil, dos joysticks (también si alguien toca una pantalla que además tiene ratón)
  let pads: TouchPads | null = null;
  const touched = () => { pads ??= new TouchPads(() => { if (!mapMode) punch(); }); };
  if (isTouch()) touched(); else window.addEventListener('touchstart', touched, { once: true });
  const point = (at: { x: number; y: number } | null) => {
    mouse.moved = !!at;
    if (at) { mouse.x = (at.x - lastView.x) * lastView.ppu; mouse.y = (at.y - lastView.y) * lastView.ppu; }
  };
  // Desplazamiento de la cámara hacia el ratón (suavizado aparte, para que mirar alrededor sea suave)
  const look = { x: 0, y: 0 };

  // ── Linterna ──
  // Además de su haz, una luz puntual donde rebota el centro del haz (va la primera: tiene sombra)
  let flashOn = false;
  const battery = new Tank(FLASH_BATTERY);
  let flashCut = 0;                         // linterna: cuánto antes del ratón se queda la mancha, porque el haz da en el suelo
  let lampLimp = 0, lampAng = 0;            // linterna: cuánto manda la cabeza en vez del ratón (0-1), y hacia dónde mira ella
  const bounce = { x: 0, y: 0, radius: FLASH_BOUNCE_RADIUS, color: FLASH_COLOR, intensity: 0 };
  lighting.lights.unshift(bounce);
  window.addEventListener('keydown', (e) => {
    if (e.code === FLASHLIGHT_KEY && !e.repeat) flashOn = !flashOn && !battery.empty;
  });

  // Al soltar el puñetazo el cuerpo se lanza un poco hacia delante (solo en el suelo)
  // Las piernas empujan detrás del golpe; si hay alguien a un paso, el paso llega justo hasta él
  character.onPunch = (dir, blow) => {
    let far = Infinity;
    for (const g of ghouls.list) if (!g.dead && Math.abs(g.body.y - player.y) < 34) { const d = (g.char.anchor.x - player.x) * dir; if (d > 0 && d < far) far = d; }
    const push = PUNCH_COMBO[blow].push, need = far < 70 ? Math.max(0, far - 24) * PUNCH_STEP : 0;
    player.stamina.swing(STAMINA.punch[blow]); host.shake(LEECH.punch);
    if (player.onGround) player.thrust(dir, far < 24 ? push * 0.35 : push + need, 155);
    else player.thrust(dir, push * 0.3, 90);
  };
  // El puño choca: el cuerpo retrocede un poco y, si es roca, salta polvo; a las criaturas las lanza
  character.punchProbe = (x, y, dx, dy, power = 1) => {
    if (vain && player.knocked) return false;
    power *= player.stamina.power;
    const force = PUNCH_KNOCK * (power > 1.6 ? 1.5 : 1) * (1 + Math.min(0.6, Math.max(0, Math.abs(player.vx) - 80) / 150));     // (con carrera, más)
    return ghouls.hitAt(x, y, dx, dy, power) || critters.hitAt(x, y, dx, dy, force, power) || beetles.hitAt(x, y, dx, dy, force, power);
  };
  // En el suelo sin aliento tampoco le sale; con alguien encima sí, flojo: si no, no se lo quitaría nunca
  let vain = false;
  character.onScrap = () => { vain = player.stamina.spent && !player.pinned; player.stamina.swing(STAMINA.scrap); };
  // Un golpe que te dan: la cámara se va un poco hacia ese lado y vuelve
  const jolt = { x: new Blow(12, 5), y: new Blow(12, 5) };
  character.onStruck = (dx, dy, k) => { bars.struck(k); jolt.x.hit(dx * k * HIT_CAMERA); jolt.y.hit(dy * k * HIT_CAMERA * 0.7); };
  character.onHurt = (k) => player.health.hurt(k);
  character.bodyAt = (x, y) => ghouls.bodyAt(x, y);
  character.onPunchHit = (x, y, dx, dy, rock, blow = 0) => {
    const k = PUNCH_CAMERA * (1 + 0.35 * blow) * (rock ? 0.7 : 1) * player.stamina.power;
    jolt.x.hit(dx * k); jolt.y.hit(dy * k * 0.7);
    if (!rock) player.stamina.landed();
    if (!player.knocked) player.shove(-dx * PUNCH_RECOIL * (0.6 + 0.4 * blow), 0.8);
    if (rock) { dust.step(x, y, (dx >= 0 ? -1 : 1) * 160); beetles.thump(x + dx * 4, y + dy * 4); }
  };
  ghouls.onAsh = (x, y) => dust.wisp(x, y, GHOUL_SMOKE * (houses.indoors ? DUST_INDOOR_MORE : 1));
  // Sangre: con cada golpe salta; sin golpe, gotea
  ghouls.onBleed = (x, y, dx, dy, power) => (power > 0 ? gore.burst(x, y, dx, dy, power) : gore.drop(x, y, 0, 0, OF.ghoul, Math.random() < 0.35));
  character.onBleed = (x, y, dx, dy, power) => gore.burst(x, y, dx, dy, power, OF.player);
  host.onDrip = (x, y) => gore.drop(x, y, 0, 0, OF.player, Math.random() < 0.3);
  host.onSpill = (x, y, dx, dy, k) => gore.burst(x, y, dx, dy, k, OF.player);
  for (const [who, of] of [[critters, OF.critter], [beetles, OF.beetle]] as const) {
    who.onBleed = (x, y, dx, dy, power) => (power > 0 ? gore.burst(x, y, dx, dy, power, of) : gore.drop(x, y, dx, dy, of, Math.random() < 0.35));
    // El golpe que los mata se nota más: la cámara se va con él, y el cuerpo levanta polvo donde se estampa
    who.onKill = (dx, dy) => { jolt.x.hit(dx * KILL_BLOW.camera); jolt.y.hit(dy * KILL_BLOW.camera * 0.7); };
    who.morgue.onThud = (x, y, v) => dust.land(x, y, Math.min(1, (v - 120) / 400) * 0.5, 0.4, 6);
    who.morgue.onAsh = (x, y) => dust.wisp(x, y, GHOUL_SMOKE * 0.8 * (houses.indoors ? DUST_INDOOR_MORE : 1));
    who.morgue.onMeat = (x, y, vx, vy) => items.add('bug_meat', x, y, vx, vy, vx * 0.04);
    who.morgue.wet = (x, y) => water.covers(x, y);
  }
  // Cada paso levanta polvo
  ghouls.victim = character;
  character.onStep = ghouls.onStep = (x, y, vx) => dust.step(x, y, vx, DUST_STEP);

  // Y caer de alto, mucho más
  player.onLand = (v) => { if (v > HARD_LAND_VY) dust.land(player.view().x, player.y, Math.min(1, (v - HARD_LAND_VY) / HARD_LAND_RANGE)); };
  // Y si va tumbado, cada golpe del cuerpo contra el suelo
  character.onThud = (x, y, v, half) => dust.land(x, y, Math.min(1, (v - RAGDOLL_THUD) / 300) * (half ? 1 : 0.5), half ? 1 : 0.4, Math.max(5, half * 0.85));

  houses.setSky(lighting.skyTop, lighting.skyBottom);
  let skyVersion = lighting.version;
  let frameDt = 1 / 60, drawTerrainAt = { x: 0, y: 0 };
  function draw(maxNewChunks: number) {
    const zoom = mapMode ? mapZoom : 1;

    // Zona del mundo que se ve (en píxeles de juego del mundo)
    const viewW = size.gameW * zoom;
    const viewH = size.gameH * zoom;
    // La esquina se ajusta a múltiplos de "zoom" para que al reducir cada punto caiga en pixel entero.
    // Sin zoom, lo que sobra de píxel (fracX/fracY) se aplica desplazando todo unos píxeles de pantalla: el scroll va
    // fluido en vez de a saltos de píxel de juego, y el pixel art no se deforma (terreno y sprites se mueven juntos).
    const camX0 = camera.x - viewW / 2, camY0 = camera.y - viewH / 2;
    const viewX = zoom === 1 ? Math.floor(camX0) : Math.round(camX0 / zoom) * zoom;
    const viewY = zoom === 1 ? Math.floor(camY0) : Math.round(camY0 / zoom) * zoom;
    props.update(viewX, viewY, viewW, viewH);
    if (!mapMode) {
      critters.update(frameDt, viewX, viewY, viewW, viewH, player.view());
      beetles.update(frameDt, viewX, viewY, viewW, viewH, player.view());
    }

    // Píxeles de pantalla por píxel de juego (con el zoom del mapa, menos)
    const ppu = size.scale / zoom;
    world.container.scale.set(ppu);
    const offX = zoom === 1 ? Math.round((camX0 - viewX) * ppu) : 0;
    const offY = zoom === 1 ? Math.round((camY0 - viewY) * ppu) : 0;
    world.container.position.set(-viewX * ppu - offX, -viewY * ppu - offY);
    drawTerrainAt = { x: viewX * ppu + offX, y: viewY * ppu + offY };
    screen.position.set(-offX, -offY);
    scene.filterArea = app.screen;
    land.filterArea = app.screen;
    world.setPixelsPerUnit(ppu, zoom);
    world.update(viewX, viewY, viewW, viewH, maxNewChunks);
    world.updateSwamp(viewX, viewW);
    houses.blockLight(viewX, viewW);
    nests.blockLight();
    // Muy de lejos la luz cuesta mucho y casi no cambia: se rehace cada pocos fotogramas (o ya, al cambiar de distancia)
    const relight = zoom < 4 || zoom !== litZoom || ++litAge >= (zoom < 8 ? 3 : 5);
    if (relight) { litZoom = zoom; litAge = 0; world.renderOcclusion(app.renderer, viewX, viewY, viewW, viewH); }
    const lamp = flashOn && !mapMode, walls = lamp && houses.blockFlash(viewX, viewW), bags = lamp && nests.blockFlash(viewX, viewW);
    world.maps.renderFlashOcclusion(app.renderer, walls || bags);
    water.update(frameDt, viewX, viewY, viewW, viewH, viewX + offX / ppu, viewY + offY / ppu, ppu, player.view());
    lastView.x = viewX; lastView.y = viewY; lastView.ppu = ppu; lastView.left = viewX + offX / ppu; lastView.top = viewY + offY / ppu;
    items.draw(viewX, viewY, viewW, viewH, handAt());
    // Linterna: va en la frente del personaje, dibujado como esté (de pie, encogido, dando tumbos). Apunta al ratón, y
    // mientras está tumbado o levantándose, hacia donde mire la cabeza
    if (flashOn && !mapMode) {
      const lamp = character.lamp((x, y) => isGround(world.getTile(x, y))), ox = lamp.x, oy = lamp.y;
      const mx = viewX + mouse.x / ppu, my = viewY + mouse.y / ppu;
      const turn = (a: number, b: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a));
      const limp = character.ragdolling;
      lampLimp += ((limp ? 1 : 0) - lampLimp) * (1 - Math.exp(-frameDt / (limp ? 0.05 : 0.12)));
      if (lampLimp < 0.01) lampLimp = 0;
      // (la cabeza gira a saltos de píxel: el haz la sigue suavizado para no dar tirones)
      lampAng = lampLimp > 0 ? turn(lampAng, lampAng + (turn(lampAng, lamp.angle) - lampAng) * (1 - Math.exp(-frameDt / 0.05))) : lamp.angle;
      const aim = Math.atan2(my - oy, mx - ox), ang = aim + (turn(aim, lampAng) - aim) * lampLimp;
      // La mancha va sobre el ratón (como mucho, al alcance de la linterna)
      const far = Math.min(Math.hypot(mx - ox, my - oy), FLASH_RANGE);
      let dist = Math.max(8, far + (FLASH_RANGE * 0.5 - far) * lampLimp);
      const indoors = houses.indoors;
      // Al aire libre, con el ratón metido en la tierra o en una casa, la mancha cae donde el haz la toca (suavizado: el suelo tiene bultos)
      const within = (x: number, y: number) => isGround(world.terrainTile(x, y)) || world.inHouse(x, y);
      const ground = !indoors && oy < world.surfaceHeight(ox) + 10 && within(ox + Math.cos(ang) * dist, oy + Math.sin(ang) * dist)
        ? world.raycast(ox, oy, ang, dist) : null;
      flashCut += ((ground ? Math.max(0, dist - ground.dist - 4) : 0) - flashCut) * (1 - Math.exp(-frameDt / 0.06));
      if (flashCut < 0.05) flashCut = 0;
      dist = Math.max(8, dist - flashCut);
      const tx = ox + Math.cos(ang) * dist, ty = oy + Math.sin(ang) * dist;
      world.setFlashlight(true, ox, oy, ang, tx, ty, dist);
      Object.assign(ghouls.beam, { on: true, x: ox, y: oy, angle: ang, dist });
      // El rebote sale de lo que para el haz si choca antes de llegar al ratón; si no, de la mancha en la pared del fondo
      const hit = world.raycast(ox, oy, ang, dist);
      if (hit) {
        bounce.x = hit.x - Math.cos(ang) * 5; bounce.y = hit.y - Math.sin(ang) * 5;
        bounce.intensity = FLASH_BOUNCE_LIGHT * (1 - hit.dist / FLASH_RANGE) ** 1.4;
      } else {
        bounce.x = tx; bounce.y = ty;
        bounce.intensity = FLASH_BOUNCE_LIGHT * 0.6 * (1 - dist / FLASH_RANGE) ** 1.4;
      }
      // Al aire libre y de día no rebota: apuntando al cielo saldría una luz de la nada (y el sol la taparía igual). Ver flashSoft
      if (!indoors && world.inHouse(bounce.x, bounce.y)) bounce.intensity = 0;             // (ha entrado en una casa cerrada: no se ve por fuera)
      const power = Math.min(1, battery.value / FLASH_WEAK);
      bounce.intensity *= power; world.dimFlashlight(power);
      if (!indoors) bounce.intensity *= 1 - lighting.day * (1 - Math.max(0, Math.min(1, (bounce.y - world.surfaceHeight(bounce.x)) / 24)));
    } else {
      world.setFlashlight(false);
      ghouls.beam.on = false;
      bounce.intensity = 0;
    }
    world.applyLighting(lighting, viewX, viewY, viewW, viewH);
    if (relight) world.renderLightmap(app.renderer);
    if (lighting.version !== skyVersion) { skyVersion = lighting.version; palette?.rebuild(lighting); drawSky(); houses.setSky(lighting.skyTop, lighting.skyBottom); }
    (shaftU.uniforms.uView as Float32Array).set([viewX, viewY]);
    shaftSprite.width = lowRes.width; shaftSprite.height = lowRes.height;
    shaftSprite.visible = !mapMode;
    marker.visible = mapMode;
    {
      const n = TERRAIN_PIXEL_SIZE, small = zoom === 1 && n > 1;
      terrainSprite.visible = small;
      if (small && terrainHolder.parent) land.removeChild(terrainHolder);
      if (!small && !terrainHolder.parent) land.addChildAt(terrainHolder, 0);
      if (small) {
        const cx = Math.floor(drawTerrainAt.x / n), cy = Math.floor(drawTerrainAt.y / n);      // la primera celda a la vista
        const w = Math.ceil(size.canvasW / n) + 1, h = Math.ceil(size.canvasH / n) + 1;
        if (terrainRT.width !== w || terrainRT.height !== h) terrainRT.resize(w, h);
        terrainSprite.scale.set(n);
        terrainSprite.position.set(cx * n - drawTerrainAt.x, cy * n - drawTerrainAt.y);
        world.container.scale.set(ppu / n);
        world.container.position.set(-cx, -cy);
        app.renderer.render({ container: terrainHolder, target: terrainRT, clear: true, clearColor: [0, 0, 0, 0] });
      }
    }
    houses.draw(app.renderer, viewX, viewY, viewW, zoom, lowRes.width, lowRes.height);
    nests.draw(app.renderer, viewX, viewY, viewW, viewH, zoom, lowRes.width, lowRes.height);
    const front = layers.front = houses.front;               // va por delante de los bichos y del personaje
    layers.update(app.renderer, viewX, viewY, zoom, lowRes.width, lowRes.height, mapMode);
    app.renderer.render({ container: root, target: lowRes, clear: true, clearColor: [0, 0, 0, 0] });
    // Onda de calor: la vista (anclada a los píxeles del mundo) y la silueta del personaje (que no se deforma)
    playerLayer.cover = { textures: [front, ghouls.drawGrip(app.renderer, viewX, viewY, lowRes.width, lowRes.height)], x: viewX, y: viewY };
    playerLayer.draw(app.renderer, viewX + offX / ppu, viewY + offY / ppu, ppu, character.anchor, !mapMode);
    leechLayer.cover = { textures: [front], x: viewX, y: viewY };
    leechLayer.draw(app.renderer, viewX + offX / ppu, viewY + offY / ppu, ppu, character.anchor, !mapMode && beetles.clinging);
    handLayer.cover = { textures: [front], x: viewX, y: viewY };
    handLayer.draw(app.renderer, lastView.left, lastView.top, ppu, items.front?.art.sprite ?? player, !mapMode && !!items.front?.art.sprite.visible);
    smoke.draw(app.renderer, viewX + offX / ppu, viewY + offY / ppu, ppu, !mapMode && allReady, houses.opened);
    heat.draw(app.renderer, viewX + offX / ppu, viewY + offY / ppu, ppu);
    bars.draw(viewX + offX / ppu, viewY + offY / ppu, ppu, app.renderer.width, app.renderer.height, !mapMode && allReady);
    inventory.draw(!mapMode, app.renderer.width, app.renderer.height, lighting, dark, vhs.t);
    cursor.hidden = inventory.inside && !!inventory.carrying;      // (en su sitio va el icono)
    cursor.look = items.held ? 'closed' : items.over && !mapMode ? 'open' : 'cross';
    outline.draw(frameDt, mapMode ? null : items.over, items.ghost.k > 0 ? items.ghost : null, lastView.left, lastView.top, ppu, app.renderer.width, app.renderer.height, cursor.show, cursor.warp);
    cursor.draw(frameDt, size.scale, app.renderer.width, app.renderer.height, mapMode ? 0 : dark);
  }

  // Todo lo que se ve se carga antes de empezar, para que no salga a trozos. El humo y el chorro del jetpack se pintan un
  // instante en una esquina: así sus shaders se compilan ahora y no dan un parón la primera vez que salen
  await world.preload(Math.floor(camera.x - size.gameW / 2), Math.floor(camera.y - size.gameH / 2), size.gameW, size.gameH);
  await Promise.all([houses.preload(camera.x - size.gameW / 2, size.gameW), nests.preload(camera.x - size.gameW / 2, size.gameW)]);
  if (houses.blocked(player)) { player.teleport(player.x, player.y - PLAYER_HEIGHT / 2); character.teleport(player.view()); }     // (empieza donde hay una pared)
  // Casas, ghouls y humo se siguen compilando con el juego ya en marcha, si no hay ninguna casa, nido ni ruina cerca
  const near = houseNear || world.ruins || nests.any(camera.x - reach, camera.x + reach);
  await (near ? shaders.later() : shaders.first);
  draw(Infinity);
  ghouls.ready(player);                                       // (ya con el sol puesto: buscan sombra)
  for (const p of [smoke.patch, heat.patch]) p.place(app.renderer, 0, 0, 8, 8);
  app.render();
  document.getElementById('loading')?.remove();
  document.body.appendChild(app.canvas);
  cursor.hide();
  shaders.later().then(() => { allReady = true; });

  const camX = new Spring(camera.x), camY = new Spring(camera.y);          // dónde está la cámara siguiendo al personaje (sin el ratón)
  /** T en el mapa, o P: en cuanto está cargado lo de alrededor de la marca, el personaje aparece ahí y se vuelve a la vista normal */
  function teleport() {
    for (const [dx, dy] of [[-200, -200], [200, -200], [0, 0], [-200, 200], [200, 200]]) if (!world.isLoaded(camera.x + dx, camera.y + dy)) return;
    if (!houses.loaded(camera.x, 200) || !nests.loaded(camera.x, 200)) return;
    const res = player.teleport(camera.x, camera.y);
    if (typeof res === 'object') { camera.x = res.x; camera.y = res.y; return; }   // en el aire y sin suelo a la vista: la vista baja a buscarlo
    teleporting = false;
    if (!res) return;
    character.teleport(player.view());
    if (player.health.dead) { player.health.revive(); player.stamina.refill(); character.mend(); }
    camX.set(player.view().x); camY.set(player.camY - 36);
    setMap(false);
  }
  /** Muerto: se queda tirado, la pantalla se va a negro y vuelve a aparecer, entero, donde empezó */
  const home = { x: player.x, y: player.y - PLAYER_HEIGHT / 2 };
  let deadT = 0, tries = 0;
  function death(dt: number) {
    const dead = player.health.dead;
    if (dead && deadT === 0) { player.die(); character.expire(); character.toss.quit(); character.eat.quit(); setMap(false); tries = 0; }
    deadT = dead ? deadT + dt : 0;
    const dim = dead && deadT > HEALTH.lie;
    black.alpha = Math.max(0, Math.min(1, black.alpha * +black.visible + (dim ? dt : -dt) / HEALTH.fade));
    black.visible = black.alpha > 0;
    if (black.visible) black.setSize(app.renderer.width, app.renderer.height);
    if (dim && black.alpha === 1 && !teleporting) { camera.x = home.x + 40 * tries++; camera.y = home.y; teleporting = true; }      // (si ahí ya no cabe, algo más allá)
  }
  function tick(dt: number) {
    frameDt = dt;
    vhs.step(dt);
    if (window.innerWidth !== size.cssW || window.innerHeight !== size.cssH) applySize();      // (al girar el móvil, el aviso llega antes que la medida buena)
    death(dt);
    if (teleporting) teleport();
    battery.update(dt, flashOn && !mapMode);
    if (battery.empty) flashOn = false;
    if (pads) pads.map = mapMode;
    pads?.update(dt, character.chestAt, player.facing, point);
    character.lookAt = mouse.moved && !mapMode ? { x: lastView.x + mouse.x / lastView.ppu, y: lastView.y + mouse.y / lastView.ppu } : null;
    if (rising() || player.health.dead) character.scrap.quit();
    if (!mapMode && character.queued) punch();      // (el que espera sale hacia donde apunte el ratón al salir)
    toss();
    player.update(dt, !mapMode && !teleporting && !player.health.dead);
    character.tempo = player.stamina.tempo; character.weary = player.stamina.spent;
    character.update(dt, player.view());
    player.feelBody(character.flesh.com, character.flesh.twist);
    if (character.ragdolling) player.followBody(character.bodyX, character.bodyY, character.bodyCalm);
    if (character.standFace !== null) player.facing = character.standFace;
    player.waitBody(character.getupLeft);
    {
      const v = player.view(), deep = (v.y - 40 - world.surfaceHeight(v.x)) / 60;
      dark = Math.max(houses.indoors ? 1 : 0, 1 - lighting.day, Math.min(1, deep));
      bars.update(dt, player.health.value, inventory.selected && !character.eat.gone && !character.toss.gone ? ITEM_DEFS[inventory.selected].food : 0, player.stamina, player.fuel.value, battery.value, v.x, v.y, dark);
    }
    // Jetpack: el chorro (cono de calor) va de la boquilla hasta el suelo; donde lo toca, levanta humo a los lados
    {
      jetPow += ((player.jetting ? 1 : 0) - jetPow) * (1 - Math.exp(-dt * (player.jetting ? 10 : 5)));
      const nz = character.nozzle;
      let len = JET_HEAT_REACH, hit = false;
      for (let d = 2; d <= JET_HEAT_REACH; d++) {
        if (isGround(world.getTile(nz.x + nz.dx * d, nz.y + nz.dy * d))) { len = d; hit = true; break; }
      }
      trail.update(dt, nz, player.view(), player.jetting);
      heat.update(dt, nz.dx, nz.dy, trail.live);
      water.jet.x = nz.x; water.jet.y = nz.y; water.jet.dx = nz.dx; water.jet.dy = nz.dy; water.jet.power = jetPow;
      Object.assign(dust.jet, { x: nz.x, y: nz.y, dx: nz.dx, dy: nz.dy, len, spread: len * Math.tan(JET_HEAT_ANGLE), power: jetPow });
      jetSmokeT -= dt;
      if (hit && player.jetting && jetSmokeT <= 0) {
        jetSmokeT = JET_SMOKE_RATE * (0.6 + len / JET_HEAT_REACH);      // más cerca del suelo, más humo
        const gx = nz.x + nz.dx * len, gy = nz.y + nz.dy * len;
        const spread = 3 + len * Math.tan(JET_HEAT_ANGLE);
        const side = Math.random() < 0.5 ? -1 : 1;
        dust.step(gx + side * spread * Math.random(), gy, -side * 160, (0.3 + 0.7 * (1 - len / JET_HEAT_REACH)) * jetPow);   // hacia fuera del chorro, y más cuanto más cerca del suelo
      }
    }
    { const w = size.gameW * (mapMode ? mapZoom : 1); houses.update(dt, player, camera.x - w / 2, w); nests.update(player, camera.x - w / 2, w); }
    ghouls.update(dt, player);
    // Al llevar un item al monitor pasa a ser su icono, y al sacarlo vuelve al mundo, en la mano
    inventory.update(dt, cursor.on && mouse.moved && !mapMode && allReady && !character.toss.on ? mouse : null, size.scale, size.canvasH);
    if (mapMode) inventory.cancel();
    const at = handAt();
    if (inventory.inside && items.held) { inventory.take(items.held.kind); items.remove(items.held); }
    else if (!inventory.inside && inventory.carrying && at) items.grab(items.add(inventory.give()!, at.x, at.y), at);
    fling(); eat(); gather(at);
    wield.set(character.toss.gone || character.eat.gone ? null : inventory.selected); wield.update(dt, character.mainHand, character.anchor);
    items.update(dt, inventory.inside ? null : at);
    gore.update(dt, { x: camera.x - size.gameW / 2 - 16, y: camera.y - size.gameH / 2 - 16, w: size.gameW + 32, h: size.gameH + 32 });
    dust.update(dt, [...critters.touchers, ...beetles.touchers], player.view());
    { const feet = character.feet(player.onGround && !player.knocked); world.updateFootprints(dt, feet); nests.animate(dt, feet); }
    props.animate(dt, player.view(), [...critters.touchers, ...beetles.touchers, ...items.touchers]);
    // La cámara persigue al personaje a su aire (muelle sin rebote, más firme cuanto más lejos). Si aparece en otro sitio, salta con él
    {
      const tx = player.view().x, ty = player.camY - 36;
      let far = Math.hypot(tx - camX.value, ty - camY.value);
      if (far > 500) { camX.set(tx); camY.set(ty); far = 0; }
      const firm = 1 + (far / CAMERA_REACH) ** 2;
      camX.step(dt, tx, CAMERA_FOLLOW_X / firm);
      camY.step(dt, ty, CAMERA_FOLLOW_Y / firm);
    }
    if (mapMode) {
      camera.update(dt, mapZoom);
    } else if (!teleporting) {                                   // (yendo a otro sitio, la vista espera allí a que cargue)
      // Mirar alrededor: el ratón respecto al centro de la pantalla (-1..1), con zona muerta y curva suave
      let gx = 0, gy = 0;
      if (mouse.moved && !mapMode) {
        const shape = (v: number) => {
          const a = Math.max(0, Math.min(1, (Math.abs(v) - CAMERA_LOOK_DEADZONE) / (1 - CAMERA_LOOK_DEADZONE)));
          return Math.sign(v) * a * a * (3 - 2 * a);
        };
        gx = shape(mouse.x / app.canvas.width * 2 - 1) * size.gameW / 2 * CAMERA_LOOK;
        gy = shape(mouse.y / app.canvas.height * 2 - 1) * size.gameH / 2 * CAMERA_LOOK;
      }
      const lk = 1 - Math.exp(-CAMERA_LOOK_SMOOTH * dt);
      look.x += (gx - look.x) * lk;
      look.y += (gy - look.y) * lk;
      jolt.x.step(dt, 0); jolt.y.step(dt, 0);
      camera.x = camX.value + look.x + jolt.x.value;
      camera.y = camY.value + look.y + jolt.y.value;
    }
    draw(mapMode || teleporting ? MAP_CHUNKS_PER_FRAME : CHUNKS_PER_FRAME);
  }
  app.ticker.add((ticker) => tick(ticker.deltaMS / 1000));
  app.start();

  // Solo en desarrollo: acceso desde la consola para depurar (no va en el juego final)
  if (import.meta.env.DEV) {
    const g = { app, world, player, character, tick, water, props, critters, beetles, ghouls, items, inventory, gore, camera, draw, lowRes, dust, trail, houses, nests, lighting, ppu: () => lastView.ppu };
    (window as any).__game = g;
    import('./dev/animProbe').then((m) => m.installAnimProbe(g));
    import('./dev/lightProbe').then((m) => m.installLightProbe(g));
  }
}

start();
