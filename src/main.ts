import { Application, Assets, Container, FillGradient, Filter, GlProgram, Graphics, RenderTexture, Sprite, Texture, TextureSource, UniformGroup, defaultFilterVert } from 'pixi.js';
import {
  BACKGROUND_COLOR, SKY_TOP_COLOR, SKY_BOTTOM_COLOR, TERRAIN_TEXTURE, SAND_TEXTURE, MOSS_TEXTURE, MUD_TEXTURE, GRASS_TEXTURE, SLAB_TEXTURE, CONCRETE_TEXTURE, METAL_TEXTURE, SLATE_TEXTURE, SEED, NEW_SEED_KEY,
  TERRAIN_PIXEL_SIZE, CHUNKS_PER_FRAME, UNLIT_KEY, FLASHLIGHT_KEY, FLASH_RANGE, FLASH_COLOR, FLASH_BOUNCE_LIGHT, FLASH_BOUNCE_RADIUS,
  CAMERA_FOLLOW_X, CAMERA_FOLLOW_Y, CAMERA_REACH, CAMERA_LOOK, CAMERA_LOOK_SMOOTH, CAMERA_LOOK_DEADZONE, MAP_KEY, TELEPORT_KEY, MAP_HOLD_TO_VIEW, MAP_ZOOM, MAP_CHUNKS_PER_FRAME, MAP_MARKER_COLOR,
  PALETTE_COLORS, PUNCH_PUSH, PUNCH_KNOCK, PUNCH_RECOIL, JET_HEAT_REACH, JET_HEAT_ANGLE, JET_SMOKE_RATE, DUST_STEP, RAGDOLL_THUD, HARD_LAND_VY, HARD_LAND_RANGE,
} from './config';
import { World } from './world/world';
import { isGround } from './world/tiles';
import { SpriteLayers, MATERIALS } from './render/spriteLayers';
import { PlayerLayer } from './render/playerLayer';
import { SHAFT_FRAGMENT } from './render/shaders/shaft';
import { Water } from './fx/water';
import { Heat } from './fx/heat';
import { Trail } from './fx/trail';
import { Palette } from './fx/palette';
import { Critters } from './entities/critters';
import { Beetles } from './entities/beetles';
import { Props } from './entities/props';
import { DebugCamera } from './core/camera';
import { Spring } from './core/spring';
import { measureScreen } from './core/screen';
import { Player } from './entities/player';
import { Character, CHAR_PARTS } from './entities/character';
import { Lighting } from './render/lighting';
import { Dust } from './fx/dust';
import { SmokeView } from './fx/smokeView';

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
  const [mudTexture, grassTexture, slabTexture, concreteTexture, metalTexture, slateTexture] = await Promise.all([MUD_TEXTURE, GRASS_TEXTURE, SLAB_TEXTURE, CONCRETE_TEXTURE, METAL_TEXTURE, SLATE_TEXTURE].map((u) => Assets.load(u)));
  const world = new World(seed, rockTexture, sandTexture, mossTexture, mudTexture, grassTexture, slabTexture, concreteTexture, metalTexture, slateTexture);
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
  const props = await Props.create(world, seed, lighting);
  const critters = await Critters.create(world, seed);
  const beetles = await Beetles.create(world, seed);
  const dust = new Dust(world);
  const palette = PALETTE_COLORS > 0 ? new Palette([rockTexture, sandTexture, mossTexture, mudTexture, grassTexture, slabTexture, concreteTexture, metalTexture, slateTexture, ...Object.values(textures), ...props.textures, ...critters.paletteTextures]) : null;
  const water = new Water(world, seed, palette);
  // Onda de calor del jetpack (encima de todo, solo mientras se vuela)
  // El personaje va en su propia capa, encima de los demás sprites
  const layers = new SpriteLayers(world);
  const playerLayer = new PlayerLayer(layers, character.container);
  land.addChild(playerLayer.view);
  const trail = new Trail(world);
  const heat = new Heat(playerLayer.raw, playerLayer.rect, trail);
  palette?.rebuild(lighting);
  if (palette) land.filters = [palette.filter];
  const smoke = new SmokeView(dust, layers, playerLayer.raw, playerLayer.rect);
  scene.filters = [water.filter];
  app.stage.addChildAt(smoke.patch.view, app.stage.getChildIndex(scene) + 1);
  app.stage.addChildAt(heat.patch.view, app.stage.getChildIndex(scene) + 2);
  let jetPow = 0, jetSmokeT = 0;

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
  layers.add(props.layers.glow, MATERIALS.glow, { prerender: true });
  layers.add(props.layers.plant, MATERIALS.plant, { prerender: true });
  layers.add(props.layers.matte, MATERIALS.matte, { prerender: true });
  layers.add(props.layers.rock, MATERIALS.rock, { prerender: true });
  layers.add(critters.container, MATERIALS.critter, { prerender: true, hideOnMap: true });
  layers.add(beetles.container, MATERIALS.beetle, { prerender: true, hideOnMap: true });
  root.addChild(marker);

  // ── Mapa alejado con cámara libre (J) ──
  // Al entrar, la cámara libre empieza donde está el personaje y se mueve con WASD; al salir vuelve a seguirlo. Con T, él va a ella.
  let mapMode = false, teleporting = false;
  const setMap = (on: boolean) => {
    if (on && !mapMode) { camera.x = player.x; camera.y = player.y - 36; }
    mapMode = on;
    teleporting = false;
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === UNLIT_KEY && !e.repeat) world.shared.uniforms.uUnlit = world.shared.uniforms.uUnlit > 0.5 ? 0 : 1;
    if (e.code === TELEPORT_KEY && !e.repeat && mapMode) teleporting = true;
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
      // Quieto se gira entero; corriendo o volando gira solo de cintura para arriba y las piernas siguen a lo suyo
      const side = Math.abs(mx - player.x) < 2 ? player.facing : Math.sign(mx - player.x);
      if (Math.abs(player.vx) < 30 && player.steering === 0) player.facing = side;
      character.punch(side);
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

  // ── Ratón ──
  const lastView = { x: 0, y: 0, ppu: 1 };
  const mouse = { x: 0, y: 0, moved: false };
  window.addEventListener('mousemove', (e) => {
    const dpr = window.devicePixelRatio || 1;
    mouse.x = e.clientX * dpr; mouse.y = e.clientY * dpr; mouse.moved = true;
  });
  // Desplazamiento de la cámara hacia el ratón (suavizado aparte, para que mirar alrededor sea suave)
  const look = { x: 0, y: 0 };

  // ── Linterna ──
  // Además de su haz, una luz puntual donde rebota el centro del haz (va la primera: tiene sombra)
  let flashOn = false;
  let lampLimp = 0, lampAng = 0;            // linterna: cuánto manda la cabeza en vez del ratón (0-1), y hacia dónde mira ella
  const bounce = { x: 0, y: 0, radius: FLASH_BOUNCE_RADIUS, color: FLASH_COLOR, intensity: 0 };
  lighting.lights.unshift(bounce);
  window.addEventListener('keydown', (e) => {
    if (e.code === FLASHLIGHT_KEY && !e.repeat) flashOn = !flashOn;
  });

  // Al soltar el puñetazo el cuerpo se lanza un poco hacia delante (solo en el suelo)
  character.onPunch = (dir) => { if (player.onGround && dir * player.vx > -30) player.lunge(dir, PUNCH_PUSH); };
  // El puño choca: el cuerpo retrocede un poco y, si es roca, salta polvo; a las criaturas las lanza
  character.punchProbe = (x, y, dx, dy) => critters.hitAt(x, y, dx, dy, PUNCH_KNOCK) || beetles.hitAt(x, y, dx, dy, PUNCH_KNOCK);
  character.onPunchHit = (x, y, dx, _dy, rock) => {
    player.shove(-dx * PUNCH_RECOIL, 0.8);
    if (rock) dust.step(x, y, (dx >= 0 ? -1 : 1) * 160);
  };
  // Cada paso levanta polvo
  character.onStep = (x, y, vx) => dust.step(x, y, vx, DUST_STEP);

  // Y caer de alto, mucho más
  player.onLand = (v) => { if (v > HARD_LAND_VY) dust.land(player.view().x, player.y, Math.min(1, (v - HARD_LAND_VY) / HARD_LAND_RANGE)); };
  // Y si va tumbado, cada golpe del cuerpo contra el suelo
  character.onThud = (x, y, v, half) => dust.land(x, y, Math.min(1, (v - RAGDOLL_THUD) / 300) * (half ? 1 : 0.5), half ? 1 : 0.4, Math.max(5, half * 0.85));

  let skyVersion = lighting.version;
  let frameDt = 1 / 60, drawTerrainAt = { x: 0, y: 0 };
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
    world.renderOcclusion(app.renderer, viewX, viewY, viewW, viewH);
    water.update(frameDt, viewX, viewY, viewW, viewH, viewX + offX / ppu, viewY + offY / ppu, ppu, player.view());
    lastView.x = viewX; lastView.y = viewY; lastView.ppu = ppu;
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
      const dist = Math.max(8, far + (FLASH_RANGE * 0.5 - far) * lampLimp);
      const tx = ox + Math.cos(ang) * dist, ty = oy + Math.sin(ang) * dist;
      world.setFlashlight(true, ox, oy, ang, tx, ty, dist);
      // El rebote sale de lo que para el haz si choca antes de llegar al ratón; si no, de la mancha en la pared del fondo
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
      bounce.intensity = 0;
    }
    world.applyLighting(lighting, viewX, viewY, viewW, viewH);
    world.renderLightmap(app.renderer);
    if (lighting.version !== skyVersion) { skyVersion = lighting.version; palette?.rebuild(lighting); drawSky(); }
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
    layers.update(app.renderer, viewX, viewY, zoom, lowRes.width, lowRes.height, mapMode);
    app.renderer.render({ container: root, target: lowRes, clear: true, clearColor: [0, 0, 0, 0] });
    // Onda de calor: la vista (anclada a los píxeles del mundo) y la silueta del personaje (que no se deforma)
    playerLayer.draw(app.renderer, viewX + offX / ppu, viewY + offY / ppu, ppu, character.anchor, !mapMode);
    smoke.draw(app.renderer, viewX + offX / ppu, viewY + offY / ppu, ppu, !mapMode);
    heat.draw(app.renderer, viewX + offX / ppu, viewY + offY / ppu, ppu);
  }

  // Carga todo lo que se ve de golpe antes de empezar, para que no salga a trozos. El humo y el chorro del jetpack se pintan un
  // instante en una esquina: así sus shaders se compilan ahora y no dan un parón la primera vez que salen
  draw(Infinity);
  for (const p of [smoke.patch, heat.patch]) p.place(app.renderer, 0, 0, 8, 8);
  app.render();

  const camX = new Spring(camera.x), camY = new Spring(camera.y);          // dónde está la cámara siguiendo al personaje (sin el ratón)
  /** T en el mapa: en cuanto está cargado lo de alrededor de la marca, el personaje aparece ahí y se vuelve a la vista normal */
  function teleport() {
    for (const [dx, dy] of [[-200, -200], [200, -200], [0, 0], [-200, 200], [200, 200]]) if (!world.isLoaded(camera.x + dx, camera.y + dy)) return;
    const res = player.teleport(camera.x, camera.y);
    if (typeof res === 'object') { camera.x = res.x; camera.y = res.y; return; }   // en el aire y sin suelo a la vista: la vista baja a buscarlo
    teleporting = false;
    if (!res) return;
    character.teleport(player.view());
    camX.set(player.view().x); camY.set(player.camY - 36);
    setMap(false);
  }
  function tick(dt: number) {
    frameDt = dt;
    if (teleporting) teleport();
    player.update(dt, !mapMode);
    character.lookAt = mouse.moved && !mapMode ? { x: lastView.x + mouse.x / lastView.ppu, y: lastView.y + mouse.y / lastView.ppu } : null;
    character.update(dt, player.view());
    player.feelBody(character.flesh.com, character.flesh.twist);
    if (character.ragdolling) player.followBody(character.bodyX, character.bodyY, character.bodyCalm);
    if (character.standFace !== null) player.facing = character.standFace;
    player.waitBody(character.getupLeft);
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
    dust.update(dt, [...critters.touchers, ...beetles.touchers], player.view());
    world.updateFootprints(dt, character.feet(player.onGround && !player.knocked));
    props.animate(dt, player.view(), [...critters.touchers, ...beetles.touchers]);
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
      camera.x = camX.value + look.x;
      camera.y = camY.value + look.y;
    }
    draw(mapMode ? MAP_CHUNKS_PER_FRAME : CHUNKS_PER_FRAME);
  }
  app.ticker.add((ticker) => tick(ticker.deltaMS / 1000));

  // Solo en desarrollo: acceso desde la consola para depurar (no va en el juego final)
  if (import.meta.env.DEV) {
    const g = { app, world, player, character, tick, water, props, critters, beetles, camera, draw, lowRes, dust, trail };
    (window as any).__game = g;
    import('./dev/animProbe').then((m) => m.installAnimProbe(g));
  }
}

start();
