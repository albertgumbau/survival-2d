import { Water } from './water';
import { Critters } from './critters';
import { Rams } from './rams';
import { Props } from './props';
import { Application, Assets, Container, FillGradient, Filter, GlProgram, Graphics, RenderTexture, Sprite, Texture, TextureSource, UniformGroup, defaultFilterVert, Rectangle } from 'pixi.js';
import { SPRITE_LIGHT_FRAGMENT, SHAFT_FRAGMENT } from './world/terrainShader';
import { GLOW_PROP_MIN, PUNCH_PUSH, PUNCH_KNOCK, PUNCH_RECOIL, JET_HEAT_REACH, JET_HEAT_ANGLE, JET_SMOKE_RATE } from './config';
import { Heat } from './heat';
import {
  BACKGROUND_COLOR, SKY_TOP_COLOR, SKY_BOTTOM_COLOR, TERRAIN_TEXTURE, SAND_TEXTURE, MOSS_TEXTURE, MUD_TEXTURE, GRASS_TEXTURE, PUMICE_TEXTURE, SEED, NEW_SEED_KEY,
  CHUNKS_PER_FRAME, UNLIT_KEY, PLANT_SSS, TEST_LIGHT_KEY, FLASHLIGHT_KEY,
  FLASH_RANGE, FLASH_COLOR, FLASH_SOURCE_LIGHT, FLASH_SOURCE_RADIUS, FLASH_BOUNCE_LIGHT, FLASH_BOUNCE_RADIUS, CAMERA_FOLLOW, CAMERA_LOOK, CAMERA_LOOK_SMOOTH, CAMERA_LOOK_DEADZONE, MAP_KEY, MAP_HOLD_TO_VIEW, MAP_ZOOM, MAP_CHUNKS_PER_FRAME, MAP_MARKER_COLOR, CRITTER_DOME, RAM_DOME, RAM_DOME_RADIUS, RAMS_ENABLED } from './config';
import { World } from './world/world';
import { DebugCamera } from './camera';
import { measureScreen } from './screen';
import { Player } from './player';
import { Character, CHAR_PARTS } from './character';
import { Lighting } from './lighting';
import { Dust } from './dust';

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
  });
  document.body.appendChild(app.canvas);

  // El terreno se dibuja directamente en pantalla, a resolución real (bordes finos)
  // La semilla puede venir en la dirección (?seed=123). La tecla de nuevo mundo recarga con una aleatoria.
  const urlSeed = Number(new URLSearchParams(location.search).get('seed'));
  const seed = Number.isFinite(urlSeed) && urlSeed > 0 ? urlSeed : SEED;
  const rockTexture = await Assets.load(TERRAIN_TEXTURE);
  const sandTexture = await Assets.load(SAND_TEXTURE);
  const mossTexture = await Assets.load(MOSS_TEXTURE);
  const [mudTexture, grassTexture, pumiceTexture] = await Promise.all([Assets.load(MUD_TEXTURE), Assets.load(GRASS_TEXTURE), Assets.load(PUMICE_TEXTURE)]);
  const world = new World(seed, rockTexture, sandTexture, mossTexture, mudTexture, grassTexture, pumiceTexture);
  // La luz sale del cielo: para cambiar el cielo (día, noche...) basta con lighting.setSky(arriba, abajo)
  const lighting = new Lighting(SKY_TOP_COLOR, SKY_BOTTOM_COLOR);
  window.addEventListener('keydown', (e) => {
    if (e.code !== NEW_SEED_KEY || e.repeat) return;
    const next = 1 + Math.floor(Math.random() * 999999);
    location.search = `?seed=${next}`;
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
  scene.addChild(world.container);

  // Los sprites (jugador, bichos, marcas...) se dibujan a resolución baja en esta textura transparente...
  // (un píxel más de ancho y de alto: la imagen se desplaza una fracción de píxel con la cámara y así no se ve el borde)
  const spriteArea = new Rectangle(0, 0, 1, 1);
  const lowRes = RenderTexture.create({ width: size.gameW + 1, height: size.gameH + 1, scaleMode: 'nearest' });
  const root = new Container();

  // ...y esta textura se muestra escalada por un número entero. Así todos los sprites quedan a la misma escala de pixel.
  const screen = new Sprite(lowRes);
  screen.scale.set(size.scale);
  scene.addChild(screen);

  // El personaje va en su propia capa, que se mueve con la cámara
  const playerLayer = new Container();
  root.addChild(playerLayer);

  // Marca de "estás aquí" para el mapa alejado: una cruz de 3x3 píxeles de juego en el centro
  const marker = new Graphics()
    .rect(-1, 0, 3, 1).rect(0, -1, 1, 3)
    .fill(MAP_MARKER_COLOR);
  marker.visible = false;
  root.addChild(marker);

  // La vista se adapta a la ventana
  function applySize() {
    size = measureScreen();
    app.renderer.resize(size.canvasW, size.canvasH);
    lowRes.resize(size.gameW + 1, size.gameH + 1);
    screen.scale.set(size.scale);
    marker.position.set(Math.floor(size.gameW / 2), Math.floor(size.gameH / 2));
    drawSky();
  }
  applySize();
  window.addEventListener('resize', applySize);

  const camera = new DebugCamera(0, world.surfaceHeight(0) - 40);

  // ── Personaje ──
  const textures: Record<string, Texture> = {};
  for (const name of CHAR_PARTS) {
    const t = await Assets.load<Texture>(`./assets/char/${name}.png`);
    t.source.scaleMode = 'nearest';
    textures[name] = t;
  }
  // También se puede empezar en un sitio concreto: ?seed=123&x=-600&y=150
  const qs = new URLSearchParams(location.search);
  const startX = Number(qs.get('x')), startY = Number(qs.get('y'));
  const hasStart = qs.has('x') && Number.isFinite(startX);
  const player = new Player(world, hasStart ? startX : 0, hasStart && qs.has('y') && Number.isFinite(startY) ? startY : world.surfaceHeight(hasStart ? startX : 0));
  const character = new Character(textures, world);
  // Props: en la capa del personaje pero detrás de él (comparten la luz y la máscara de roca)
  const props = await Props.create(world, seed, lighting);
  const water = new Water(world, seed, world.shared, world.occ, world.lm);
  // Onda de calor del jetpack (encima de todo, solo mientras se vuela)
  const heat = new Heat();
  heat.filter.enabled = false;
  scene.filters = [water.filter, heat.filter];
  let jetPow = 0, jetSmokeT = 0;
  // Los que brillan (setas) van en su propia capa, detrás del personaje, con el mismo filtro pero sin recibir luz
  const glowLayer = new Container();
  glowLayer.addChild(props.glowContainer);
  root.addChildAt(glowLayer, root.getChildIndex(playerLayer));
  // Las plantas, en otra capa con su filtro (el mismo, con subsurface scattering)
  const plantLayer = new Container();
  plantLayer.addChild(props.plantContainer);
  root.addChildAt(plantLayer, root.getChildIndex(playerLayer));
  // Las rocas y demás props, en otra (con relieve completo: el personaje solo lleva brillos)
  const rockLayer = new Container();
  rockLayer.addChild(props.container);
  // Las criaturas, en la misma capa (relieve y luz como las rocas), por delante de los props
  const critters = await Critters.create(world, seed);
  const rams = await Rams.create(world, seed);
  root.addChildAt(rockLayer, root.getChildIndex(playerLayer));
  // Las criaturas, en su capa (relieve de cúpula), delante de los props y detrás del personaje
  const critterLayer = new Container();
  critterLayer.addChild(critters.container);
  root.addChildAt(critterLayer, root.getChildIndex(playerLayer));
  // Los rams, en su propia capa: la misma luz, pero con la cúpula de relieve a su tamaño
  const ramLayer = new Container();
  ramLayer.addChild(rams.container);
  root.addChildAt(ramLayer, root.getChildIndex(critterLayer));
  playerLayer.addChild(character.container);

  // ── Mapa alejado con cámara libre (J) ──
  // Al entrar, la cámara libre empieza donde está el personaje y se mueve con WASD; al salir vuelve a seguirlo.
  let mapMode = false;
  const setMap = (on: boolean) => {
    if (on && !mapMode) { camera.x = player.x; camera.y = player.y - 36; }
    mapMode = on;
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === UNLIT_KEY && !e.repeat) world.shared.uniforms.uUnlit = world.shared.uniforms.uUnlit > 0.5 ? 0 : 1;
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
  window.addEventListener('mousedown', (e) => {
    e.preventDefault();
    if (e.button === 0 && !mapMode && !player.knocked) {                     // clic izquierdo: puñetazo (si el ratón está detrás, se gira)
      const dpr = window.devicePixelRatio || 1;
      const mx = lastView.x + (e.clientX * dpr) / lastView.ppu;
      if ((mx - player.x) * player.facing < -2 && Math.abs(player.vx) < 30) player.facing = Math.sign(mx - player.x);
      character.punch();
    }
  });
  window.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  document.body.style.userSelect = 'none';

  // ── Semilla y coordenadas (arriba a la izquierda) ──
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;left:8px;top:6px;z-index:10;color:#fff;font:12px monospace;text-shadow:0 1px 2px #000;pointer-events:none;user-select:text';
  document.body.appendChild(hud);
  let hudT = 0;
  app.ticker.add(() => {
    if ((hudT += app.ticker.deltaMS) < 150) return;
    hudT = 0;
    hud.textContent = `seed ${seed}   x ${Math.round(player.x)}   y ${Math.round(player.y)}`;
  });

  // ── Luz de prueba: sigue al ratón (tecla L) ──
  const lastView = { x: 0, y: 0, ppu: 1 };
  const mouse = { x: 0, y: 0, moved: false };
  window.addEventListener('mousemove', (e) => {
    const dpr = window.devicePixelRatio || 1;
    mouse.x = e.clientX * dpr; mouse.y = e.clientY * dpr; mouse.moved = true;
  });
  // Desplazamiento de la cámara hacia el ratón (suavizado aparte, para que mirar alrededor sea suave)
  const look = { x: 0, y: 0 };
  const testLight = { on: false, light: { x: 0, y: 0, radius: 220, color: 0xffe0b0, intensity: 2.5 } };
  window.addEventListener('keydown', (e) => {
    if (e.code !== TEST_LIGHT_KEY || e.repeat) return;
    testLight.on = !testLight.on;
    if (testLight.on) lighting.addLight(testLight.light); else lighting.removeLight(testLight.light);
  });

  let flashOn = false;
  // Las luces de la linterna van las primeras: las 3 primeras tienen sombras precalculadas (mapa de luz 2)
  const flashSource = { x: 0, y: 0, radius: FLASH_SOURCE_RADIUS, color: FLASH_COLOR, intensity: 0 };
  const bounce = { x: 0, y: 0, radius: FLASH_BOUNCE_RADIUS, color: FLASH_COLOR, intensity: 0 };
  lighting.lights.unshift(flashSource, bounce);

  // El personaje lee la luz en cada píxel (sol, cielo, linterna...) con un filtro
  const spriteLight = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 1, type: 'f32' }, uDome: { value: 0, type: 'f32' }, uDomeR: { value: 2, type: 'f32' } });
  const spriteGlow = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: GLOW_PROP_MIN, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: 0, type: 'f32' }, uDomeR: { value: 2, type: 'f32' } });
  const spritePlant = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: PLANT_SSS, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: 0, type: 'f32' }, uDomeR: { value: 2, type: 'f32' } });
  const spriteRock = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: 0, type: 'f32' }, uDomeR: { value: 2, type: 'f32' } });
  const lightFilter = new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SPRITE_LIGHT_FRAGMENT }),
    resources: {
      spriteLight,
      terrainUniforms: world.shared,
      uLm: world.lm.source, uLmSampler: world.lm.source.style,
      uOcc: world.occ.source, uOccSampler: world.occ.source.style,
      uNormal: world.normal.source, uNormalSampler: world.normal.source.style,
      uSandNormal: world.sandNormal.source, uSandNormalSampler: world.sandNormal.source.style,
      uLm2: world.lm2.source, uLm2Sampler: world.lm2.source.style,
    },
    resolution: 1,
  });
  const glowFilter = new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SPRITE_LIGHT_FRAGMENT }),
    resources: {
      spriteLight: spriteGlow,
      terrainUniforms: world.shared,
      uLm: world.lm.source, uLmSampler: world.lm.source.style,
      uOcc: world.occ.source, uOccSampler: world.occ.source.style,
      uNormal: world.normal.source, uNormalSampler: world.normal.source.style,
      uSandNormal: world.sandNormal.source, uSandNormalSampler: world.sandNormal.source.style,
      uLm2: world.lm2.source, uLm2Sampler: world.lm2.source.style,
    },
    resolution: 1,
  });
  const plantFilter = new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SPRITE_LIGHT_FRAGMENT }),
    resources: {
      spriteLight: spritePlant,
      terrainUniforms: world.shared,
      uLm: world.lm.source, uLmSampler: world.lm.source.style,
      uOcc: world.occ.source, uOccSampler: world.occ.source.style,
      uNormal: world.normal.source, uNormalSampler: world.normal.source.style,
      uSandNormal: world.sandNormal.source, uSandNormalSampler: world.sandNormal.source.style,
      uLm2: world.lm2.source, uLm2Sampler: world.lm2.source.style,
    },
    resolution: 1,
  });
  const rockFilter = new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SPRITE_LIGHT_FRAGMENT }),
    resources: {
      spriteLight: spriteRock,
      terrainUniforms: world.shared,
      uLm: world.lm.source, uLmSampler: world.lm.source.style,
      uOcc: world.occ.source, uOccSampler: world.occ.source.style,
      uNormal: world.normal.source, uNormalSampler: world.normal.source.style,
      uSandNormal: world.sandNormal.source, uSandNormalSampler: world.sandNormal.source.style,
      uLm2: world.lm2.source, uLm2Sampler: world.lm2.source.style,
    },
    resolution: 1,
  });
  rockLayer.filters = [rockFilter];
  // Polvo al andar: en su capa, con la luz de las rocas (la opacidad de cada píxel la pone el propio polvo, sin sumarse)
  const dust = new Dust(world);
  const dustLayer = new Container();
  dustLayer.addChild(dust.container);
  root.addChildAt(dustLayer, root.getChildIndex(playerLayer));
  dustLayer.filters = [new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SPRITE_LIGHT_FRAGMENT }),
    resources: {
      spriteLight: spriteRock,
      terrainUniforms: world.shared,
      uLm: world.lm.source, uLmSampler: world.lm.source.style,
      uOcc: world.occ.source, uOccSampler: world.occ.source.style,
      uNormal: world.normal.source, uNormalSampler: world.normal.source.style,
      uSandNormal: world.sandNormal.source, uSandNormalSampler: world.sandNormal.source.style,
      uLm2: world.lm2.source, uLm2Sampler: world.lm2.source.style,
    },
    resolution: 1,
  })];
  // Al soltar el puñetazo el cuerpo se lanza un poco hacia delante (solo en el suelo)
  character.onPunch = (dir) => { if (player.onGround) player.vx += dir * PUNCH_PUSH; };
  // El puño choca: polvo donde da y el cuerpo retrocede un poco; a las criaturas las lanza
  character.punchProbe = (x, y, dx, dy) => critters.hitAt(x, y, dx, dy, PUNCH_KNOCK);
  character.onPunchHit = (x, y, dx) => {
    player.vx -= dx * PUNCH_RECOIL;
    dust.step(x, y, (dx >= 0 ? -1 : 1) * 160);
  };
  character.onStep = (x, y, vx) => {
    // En la arena, huella (solo visual); y el polvo
    dust.step(x, y, vx);
  };
  const spriteCritter = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: CRITTER_DOME, type: 'f32' }, uDomeR: { value: 2, type: 'f32' } });
  const critterFilter = new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SPRITE_LIGHT_FRAGMENT }),
    resources: {
      spriteLight: spriteCritter,
      terrainUniforms: world.shared,
      uLm: world.lm.source, uLmSampler: world.lm.source.style,
      uOcc: world.occ.source, uOccSampler: world.occ.source.style,
      uNormal: world.normal.source, uNormalSampler: world.normal.source.style,
      uSandNormal: world.sandNormal.source, uSandNormalSampler: world.sandNormal.source.style,
      uLm2: world.lm2.source, uLm2Sampler: world.lm2.source.style,
    },
    resolution: 1,
  });
  critterLayer.filters = [critterFilter];
  const spriteRam = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: RAM_DOME, type: 'f32' }, uDomeR: { value: RAM_DOME_RADIUS, type: 'f32' } });
  const ramFilter = new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SPRITE_LIGHT_FRAGMENT }),
    resources: {
      spriteLight: spriteRam,
      terrainUniforms: world.shared,
      uLm: world.lm.source, uLmSampler: world.lm.source.style,
      uOcc: world.occ.source, uOccSampler: world.occ.source.style,
      uNormal: world.normal.source, uNormalSampler: world.normal.source.style,
      uSandNormal: world.sandNormal.source, uSandNormalSampler: world.sandNormal.source.style,
      uLm2: world.lm2.source, uLm2Sampler: world.lm2.source.style,
    },
    resolution: 1,
  });
  ramLayer.filters = [ramFilter];
  plantLayer.filters = [plantFilter];
  glowLayer.filters = [glowFilter];
  // Las capas con mallas que se doblan (plantas, setas) se pintan primero sin filtro en su propia textura y el filtro se
  // aplica a un sprite quieto de esa textura. Pintadas directamente dentro del filtro, el redondeo de los bordes de las
  // mallas cambiaba según dónde cayera la vista y los props temblaban al moverse
  // Rams: su capa se pinta en una imagen más grande que la pantalla (con margen) y la luz se calcula ahí. El relieve
  // mira hasta ~35 px alrededor de cada píxel; Pixi recorta el filtro a la pantalla, así que con un ram en el borde
  // la parte de fuera "no existía" y su luz cambiaba al mover la cámara
  const RAM_MARGIN = 48;
  const ramRT = RenderTexture.create({ width: lowRes.width + RAM_MARGIN * 2, height: lowRes.height + RAM_MARGIN * 2, scaleMode: 'nearest' });
  const ramLitRT = RenderTexture.create({ width: lowRes.width + RAM_MARGIN * 2, height: lowRes.height + RAM_MARGIN * 2, scaleMode: 'nearest' });
  const ramOut = new Sprite(ramLitRT);
  root.addChildAt(ramOut, root.getChildIndex(ramLayer));
  const ramHolder = new Container();
  ramHolder.addChild(ramLayer);
  ramLayer.filters = null;
  const ramSrc = new Sprite(ramRT);
  ramSrc.filters = [ramFilter];
  const ramSrcArea = new Rectangle(0, 0, 1, 1);
  const ramSrcHolder = new Container();
  ramSrcHolder.addChild(ramSrc);

  const prerendered = [plantLayer, glowLayer, rockLayer, critterLayer, dustLayer].map((layer) => {
    const rt = RenderTexture.create({ width: lowRes.width, height: lowRes.height, scaleMode: 'nearest' });
    const sprite = new Sprite(rt);
    root.addChildAt(sprite, root.getChildIndex(layer));
    const holder = new Container();
    holder.addChild(layer);
    sprite.filters = [...layer.filters];
    layer.filters = null;
    return { layer, holder, rt, sprite, area: new Rectangle(0, 0, 1, 1) };
  });
  playerLayer.filters = [lightFilter];
  // Haces de sol por los huecos de los badlands: capa a pantalla completa justo encima del terreno, solo suma luz
  const shaftU = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' } });
  const shaftFilter = new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: SHAFT_FRAGMENT }),
    resources: { shaftU, terrainUniforms: world.shared, uOcc: world.occ.source, uOccSampler: world.occ.source.style },
    resolution: 1,
  });
  const shaftSprite = new Sprite(Texture.WHITE);
  shaftSprite.filters = [shaftFilter];
  root.addChildAt(shaftSprite, 0);
  window.addEventListener('keydown', (e) => {
    if (e.code === FLASHLIGHT_KEY && !e.repeat) flashOn = !flashOn;
  });

  let skyVersion = lighting.version;
  let frameDt = 1 / 60;
  function draw(maxNewChunks: number) {
    const zoom = mapMode ? MAP_ZOOM : 1;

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
    if (!mapMode) critters.update(frameDt, viewX, viewY, viewW, viewH, player.view());
    if (!mapMode && RAMS_ENABLED) rams.update(frameDt, viewX, viewY, viewW, viewH);

    // Píxeles de pantalla por píxel de juego (con el zoom del mapa, menos)
    const ppu = size.scale / zoom;
    world.container.scale.set(ppu);
    const offX = zoom === 1 ? Math.round((camX0 - viewX) * ppu) : 0;
    const offY = zoom === 1 ? Math.round((camY0 - viewY) * ppu) : 0;
    world.container.position.set(-viewX * ppu - offX, -viewY * ppu - offY);
    screen.position.set(-offX, -offY);
    scene.filterArea = app.screen;
    world.setPixelsPerUnit(ppu, zoom);
    world.update(viewX, viewY, viewW, viewH, maxNewChunks);
    world.updateSwamp(viewX, viewW);
    world.renderOcclusion(app.renderer, viewX, viewY, viewW, viewH);
    water.update(frameDt, viewX, viewY, viewW, viewH, viewX + offX / ppu, viewY + offY / ppu, ppu, player.view());
    lastView.x = viewX; lastView.y = viewY; lastView.ppu = ppu;
    if (testLight.on) {
      testLight.light.x = viewX + mouse.x / ppu;
      testLight.light.y = viewY + mouse.y / ppu;
    }
    // Linterna: sale del pecho del personaje hacia el ratón
    if (flashOn && !mapMode) {
      const ox = player.x + player.facing * 3, oy = player.y - 46;
      const mx = viewX + mouse.x / ppu, my = viewY + mouse.y / ppu;
      const ang = Math.atan2(my - oy, mx - ox);
      // La mancha va sobre el ratón (como mucho, al alcance de la linterna)
      const dist = Math.max(8, Math.min(Math.hypot(mx - ox, my - oy), FLASH_RANGE));
      const tx = ox + Math.cos(ang) * dist, ty = oy + Math.sin(ang) * dist;
      world.setFlashlight(true, ox, oy, ang, tx, ty, dist);
      // Dos puntos de luz: la boca de la linterna y el rebote donde choca el centro del haz
      flashSource.x = ox + Math.cos(ang) * 4; flashSource.y = oy + Math.sin(ang) * 4;
      // El rebote sale de la roca si el haz choca antes de llegar al ratón; si no, de la mancha en la pared del fondo
      const hit = world.raycast(ox, oy, ang, dist);
      if (hit) {
        bounce.x = hit.x - Math.cos(ang) * 5; bounce.y = hit.y - Math.sin(ang) * 5;
        bounce.intensity = FLASH_BOUNCE_LIGHT * (1 - hit.dist / FLASH_RANGE) ** 1.4;
      } else {
        bounce.x = tx; bounce.y = ty;
        bounce.intensity = FLASH_BOUNCE_LIGHT * 0.6 * (1 - dist / FLASH_RANGE) ** 1.4;
      }
    } else {
      world.setFlashlight(false);
      flashSource.intensity = 0; bounce.intensity = 0;
    }
    if (flashOn && !mapMode) flashSource.intensity = FLASH_SOURCE_LIGHT;
    world.applyLighting(lighting, viewX, viewY, viewW, viewH);
    (spriteLight.uniforms.uView as Float32Array).set([viewX, viewY]);
    (shaftU.uniforms.uView as Float32Array).set([viewX, viewY]);
    shaftSprite.width = lowRes.width; shaftSprite.height = lowRes.height;
    shaftSprite.visible = !mapMode;
    (spriteGlow.uniforms.uView as Float32Array).set([viewX, viewY]);
    glowLayer.position.set(-viewX / zoom, -viewY / zoom);
    glowLayer.scale.set(1 / zoom);
    (spritePlant.uniforms.uView as Float32Array).set([viewX, viewY]);
    plantLayer.position.set(-viewX / zoom, -viewY / zoom);
    plantLayer.scale.set(1 / zoom);
    (spriteRock.uniforms.uView as Float32Array).set([viewX, viewY]);
    rockLayer.position.set(-viewX / zoom, -viewY / zoom);
    dustLayer.position.set(-viewX / zoom, -viewY / zoom);
    dustLayer.scale.set(1 / zoom);
    rockLayer.scale.set(1 / zoom);
    (spriteCritter.uniforms.uView as Float32Array).set([viewX, viewY]);
    critterLayer.visible = !mapMode;
    critterLayer.position.set(-viewX, -viewY);
    (spriteRam.uniforms.uView as Float32Array).set([viewX - RAM_MARGIN, viewY - RAM_MARGIN]);
    ramLayer.visible = !mapMode && RAMS_ENABLED;
    ramLayer.position.set(-viewX + RAM_MARGIN, -viewY + RAM_MARGIN);
    world.renderLightmap(app.renderer, viewX, viewY, viewW, viewH);
    if (lighting.version !== skyVersion) { skyVersion = lighting.version; drawSky(); }
    marker.visible = mapMode;
    playerLayer.visible = !mapMode;
    playerLayer.position.set(-viewX, -viewY);

    // Cada capa filtra toda la textura (área fija y entera). Si no, Pixi ajusta el área al contenido, y como los props
    // están en posiciones con decimales (y el viento los mueve) el filtro se desalinea medio píxel: los props tiemblan
    // (va en coordenadas de la capa, que son las del mundo: la esquina de la vista)
    spriteArea.x = lastView.x; spriteArea.y = lastView.y; spriteArea.width = lowRes.width; spriteArea.height = lowRes.height;
    playerLayer.filterArea = spriteArea;
    for (const pr of prerendered) {
      if (pr.rt.width !== lowRes.width || pr.rt.height !== lowRes.height) pr.rt.resize(lowRes.width, lowRes.height);
      pr.sprite.visible = pr.layer.visible;
      if (pr.layer.visible) app.renderer.render({ container: pr.holder, target: pr.rt, clear: true, clearColor: [0, 0, 0, 0] });
      pr.area.width = lowRes.width; pr.area.height = lowRes.height;
      pr.sprite.filterArea = pr.area;
    }
    {
      const W = lowRes.width + RAM_MARGIN * 2, H = lowRes.height + RAM_MARGIN * 2;
      if (ramRT.width !== W || ramRT.height !== H) { ramRT.resize(W, H); ramLitRT.resize(W, H); }
      ramOut.visible = ramLayer.visible;
      ramOut.position.set(-RAM_MARGIN, -RAM_MARGIN);
      if (ramLayer.visible) {
        app.renderer.render({ container: ramHolder, target: ramRT, clear: true, clearColor: [0, 0, 0, 0] });
        ramSrcArea.width = W; ramSrcArea.height = H;
        ramSrc.filterArea = ramSrcArea;
        app.renderer.render({ container: ramSrcHolder, target: ramLitRT, clear: true, clearColor: [0, 0, 0, 0] });
      }
    }
    app.renderer.render({ container: root, target: lowRes, clear: true, clearColor: [0, 0, 0, 0] });
    // Onda de calor: la vista (anclada a los píxeles del mundo) y la silueta del personaje (que no se deforma)
    heat.draw(app.renderer, character.container, viewX + offX / ppu, viewY + offY / ppu, ppu, viewX, viewY, lowRes.width, lowRes.height);
  }

  // Carga todo lo que se ve de golpe antes de empezar, para que no salga a trozos
  draw(Infinity);

  function tick(dt: number) {
    frameDt = dt;
    player.update(dt, !mapMode);
    character.lookAt = mouse.moved && !mapMode ? { x: lastView.x + mouse.x / lastView.ppu, y: lastView.y + mouse.y / lastView.ppu } : null;
    character.update(dt, player.view());
    if (character.ragdolling) player.slideTo(character.ragdollX);
    if (character.standFace !== null) player.facing = character.standFace;
    // Jetpack: el chorro (cono de calor) va de la boquilla hasta el suelo; donde lo toca, levanta humo a los lados
    {
      jetPow += ((player.jetting ? 1 : 0) - jetPow) * (1 - Math.exp(-dt * (player.jetting ? 10 : 5)));
      const nz = character.nozzle;
      let len = JET_HEAT_REACH, hit = false;
      for (let d = 2; d <= JET_HEAT_REACH; d++) {
        if (world.getTile(nz.x + nz.dx * d, nz.y + nz.dy * d) !== 0) { len = d; hit = true; break; }
      }
      heat.update(dt, nz.x, nz.y, nz.dx, nz.dy, len, jetPow);
      water.jet.x = nz.x; water.jet.y = nz.y; water.jet.dx = nz.dx; water.jet.dy = nz.dy; water.jet.power = jetPow;
      jetSmokeT -= dt;
      if (hit && player.jetting && jetSmokeT <= 0) {
        jetSmokeT = JET_SMOKE_RATE * (0.6 + len / JET_HEAT_REACH);      // más cerca del suelo, más humo
        const gx = nz.x + nz.dx * len, gy = nz.y + nz.dy * len;
        const spread = 3 + len * Math.tan(JET_HEAT_ANGLE);
        const side = Math.random() < 0.5 ? -1 : 1;
        dust.step(gx + side * spread * Math.random(), gy, -side * 160);   // el humo sale hacia fuera del chorro
      }
    }
    dust.update(dt, player.x, player.y);
    world.updateFootprints(dt, character.feet(player.onGround && !player.knocked));
    props.animate(dt, player.view());
    // El personaje recibe la misma luz que el terreno donde está
    if (mapMode) {
      camera.update(dt, mapMode ? MAP_ZOOM : 1);
    } else {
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
      const k = 1 - Math.exp(-CAMERA_FOLLOW * dt);
      camera.x += (player.view().x + look.x - camera.x) * k;   // la posición suave (la caja va de píxel en píxel)
      camera.y += (player.y - 36 + look.y - camera.y) * k;
    }
    draw(mapMode ? MAP_CHUNKS_PER_FRAME : CHUNKS_PER_FRAME);
  }
  app.ticker.add((ticker) => tick(ticker.deltaMS / 1000));

  // Solo en desarrollo: acceso desde la consola para depurar (no va en el juego final)
  if (import.meta.env.DEV) {
    const g = { app, world, player, character, tick, water, props, critters, rams, camera, draw, lowRes, dust };
    (window as any).__game = g;
    import('./dev/animProbe').then((m) => m.installAnimProbe(g));
  }
}

start();
