import { Water } from './water';
import { Critters } from './critters';
import { Props } from './props';
import { Application, Assets, Container, FillGradient, Filter, GlProgram, Graphics, RenderTexture, Sprite, Texture, TextureSource, UniformGroup, defaultFilterVert, Rectangle } from 'pixi.js';
import { SPRITE_LIGHT_FRAGMENT } from './world/terrainShader';
import {
  BACKGROUND_COLOR, SKY_TOP_COLOR, SKY_BOTTOM_COLOR, TERRAIN_TEXTURE, SAND_TEXTURE, MOSS_TEXTURE, MUD_TEXTURE, GRASS_TEXTURE, SEED, NEW_SEED_KEY,
  CHUNKS_PER_FRAME, UNLIT_KEY, PLANT_SSS, TEST_LIGHT_KEY, FLASHLIGHT_KEY,
  FLASH_RANGE, FLASH_COLOR, FLASH_SOURCE_LIGHT, FLASH_SOURCE_RADIUS, FLASH_BOUNCE_LIGHT, FLASH_BOUNCE_RADIUS, CAMERA_FOLLOW, CAMERA_LOOK, CAMERA_LOOK_SMOOTH, CAMERA_LOOK_DEADZONE, MAP_KEY, MAP_HOLD_TO_VIEW, MAP_ZOOM, MAP_CHUNKS_PER_FRAME, MAP_MARKER_COLOR, CRITTER_DOME } from './config';
import { World } from './world/world';
import { DebugCamera } from './camera';
import { measureScreen } from './screen';
import { Player } from './player';
import { Character, CHAR_PARTS } from './character';
import { Lighting } from './lighting';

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
  const [mudTexture, grassTexture] = await Promise.all([Assets.load(MUD_TEXTURE), Assets.load(GRASS_TEXTURE)]);
  const world = new World(seed, rockTexture, sandTexture, mossTexture, mudTexture, grassTexture);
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
  const player = new Player(world, 0, world.surfaceHeight(0));
  const character = new Character(textures, world);
  // Props: en la capa del personaje pero detrás de él (comparten la luz y la máscara de roca)
  const props = await Props.create(world, seed, lighting);
  const water = new Water(world, seed, world.shared, world.occ, world.lm);
  scene.filters = [water.filter];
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
  root.addChildAt(rockLayer, root.getChildIndex(playerLayer));
  // Las criaturas, en su capa (relieve de cúpula), delante de los props y detrás del personaje
  const critterLayer = new Container();
  critterLayer.addChild(critters.container);
  root.addChildAt(critterLayer, root.getChildIndex(playerLayer));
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
  window.addEventListener('mousedown', (e) => e.preventDefault());
  window.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  document.body.style.userSelect = 'none';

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
  const spriteLight = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 1, type: 'f32' }, uDome: { value: 0, type: 'f32' } });
  const spriteGlow = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 1, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: 0, type: 'f32' } });
  const spritePlant = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: PLANT_SSS, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: 0, type: 'f32' } });
  const spriteRock = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: 0, type: 'f32' } });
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
  const spriteCritter = new UniformGroup({ uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uEmissive: { value: 0, type: 'f32' }, uSSS: { value: 0, type: 'f32' }, uHighlightOnly: { value: 0, type: 'f32' }, uDome: { value: CRITTER_DOME, type: 'f32' } });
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
  plantLayer.filters = [plantFilter];
  glowLayer.filters = [glowFilter];
  playerLayer.filters = [lightFilter];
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
    if (!mapMode) props.update(viewX, viewY, viewW, viewH);
    if (!mapMode) critters.update(frameDt, viewX, viewY, viewW, viewH, player.view());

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
    world.renderOcclusion(app.renderer, viewX, viewY, viewW, viewH);
    if (!mapMode) water.update(frameDt, viewX, viewY, viewW, viewH, viewX + offX / ppu, viewY + offY / ppu, ppu, player.view());
    else water.filter.enabled = false;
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
    (spriteGlow.uniforms.uView as Float32Array).set([viewX, viewY]);
    glowLayer.visible = !mapMode;
    glowLayer.position.set(-viewX, -viewY);
    (spritePlant.uniforms.uView as Float32Array).set([viewX, viewY]);
    plantLayer.visible = !mapMode;
    plantLayer.position.set(-viewX, -viewY);
    (spriteRock.uniforms.uView as Float32Array).set([viewX, viewY]);
    rockLayer.visible = !mapMode;
    rockLayer.position.set(-viewX, -viewY);
    (spriteCritter.uniforms.uView as Float32Array).set([viewX, viewY]);
    critterLayer.visible = !mapMode;
    critterLayer.position.set(-viewX, -viewY);
    world.renderLightmap(app.renderer, viewX, viewY, viewW, viewH);
    if (lighting.version !== skyVersion) { skyVersion = lighting.version; drawSky(); }
    marker.visible = mapMode;
    playerLayer.visible = !mapMode;
    playerLayer.position.set(-viewX, -viewY);

    // Cada capa filtra toda la textura (área fija y entera). Si no, Pixi ajusta el área al contenido, y como los props
    // están en posiciones con decimales (y el viento los mueve) el filtro se desalinea medio píxel: los props tiemblan
    // (va en coordenadas de la capa, que son las del mundo: la esquina de la vista)
    spriteArea.x = lastView.x; spriteArea.y = lastView.y; spriteArea.width = lowRes.width; spriteArea.height = lowRes.height;
    for (const l of [rockLayer, critterLayer, plantLayer, glowLayer, playerLayer]) l.filterArea = spriteArea;
    app.renderer.render({ container: root, target: lowRes, clear: true, clearColor: [0, 0, 0, 0] });
  }

  // Carga todo lo que se ve de golpe antes de empezar, para que no salga a trozos
  draw(Infinity);

  function tick(dt: number) {
    frameDt = dt;
    player.update(dt, !mapMode);
    character.update(dt, player.view());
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
    const g = { app, world, player, character, tick, water, props, critters };
    (window as any).__game = g;
    import('./dev/animProbe').then((m) => m.installAnimProbe(g));
  }
}

start();
