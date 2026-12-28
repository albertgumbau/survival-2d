import { Container, Filter, GlProgram, Rectangle, Renderer, RenderTexture, Sprite, Texture, UniformGroup, defaultFilterVert } from 'pixi.js';
import { SPRITE_LIGHT_FRAGMENT } from './shaders/sprite';
import { FLESH_FRAGMENT } from './shaders/flesh';
import { World } from '../world/world';
import { SPRITE_RELIEF, PLANT_SSS, GLOW_PROP_MIN, CRITTER_DOME, CRITTER_PLATE_RELIEF, CRITTER_SHELL, GLOW_BOUNCE, GHOUL_RELIEF } from '../config';

// Capas de sprites. Todo lo que no es terreno (personaje, props, bichos, polvo) va en una capa con su material; cada
// capa se ilumina con el mismo filtro (shaders/sprite.ts) y la misma luz que el terreno, cambiando solo el material.
// Los sprites se pintan a resolución baja (un píxel = un píxel de juego) en una imagen que se muestra escalada.

export interface Material {
  relief: number;          // relieve del dibujo (× SPRITE_RELIEF; 0 = plano)
  sss?: number;            // luz que atraviesa las partes finas (plantas)
  emissive?: number;       // brillo propio mínimo
  highlightOnly?: boolean; // las normales solo suman brillos (el personaje: así no parece de plástico)
  buried?: boolean;        // props: plantados en el terreno, que los tapa con un corte limpio
  painted?: boolean;       // pintado encima del terreno (manchas): no lo tapa
  dome?: number;           // relieve de cúpula (bichos con caparazón)
  domeR?: number;
  shell?: number;          // caparazón pulido: cuánto refleja las luces
  bounce?: number;         // cuánto rebota en él la luz de setas y musgo
  contrast?: number;       // dibujos muy oscuros: cuánto se exagera su brillo al sacar el relieve
}

export const MATERIALS = {
  player: { relief: 1, highlightOnly: true },
  rock: { relief: 1, buried: true },
  plant: { relief: 1, sss: PLANT_SSS, buried: true },
  matte: { relief: 0.35, buried: true },                     // hierba seca y demás cosas secas y finas: ni brillan ni dejan pasar la luz
  glow: { relief: 1, emissive: GLOW_PROP_MIN, buried: true },
  stain: { relief: 0, painted: true },
  drop: { relief: 0 },
  smoke: { relief: 0, buried: true },
  critter: { relief: 1, dome: CRITTER_DOME, domeR: 3, contrast: CRITTER_PLATE_RELIEF, shell: CRITTER_SHELL, bounce: GLOW_BOUNCE },
  beetle: { relief: 1, dome: CRITTER_DOME, domeR: 3, bounce: GLOW_BOUNCE },
  ghoul: { relief: GHOUL_RELIEF },      // con su propio relieve (shaders/flesh.ts)
} satisfies Record<string, Material>;

interface Layer {
  content: Container;           // lo que se dibuja, en coordenadas del mundo
  uniforms: UniformGroup;
  hideOnMap: boolean;
  hidden?: Sprite;               // lo que se le pone delante (la fachada de una casa), borrándolo
  under?: Container;             // otra parte del contenido: detrás, y solo a ella la tapa la fachada
  // Las capas con mallas que se doblan se pintan primero sin filtro en su propia imagen y el filtro se aplica a un
  // sprite quieto de esa imagen: pintadas directamente dentro del filtro, el redondeo de los bordes de las mallas
  // cambiaba según dónde cayera la vista y temblaban al moverse
  pre?: { holder: Container; rt: RenderTexture; sprite: Sprite; relief?: { content: Container; rt: RenderTexture } };
  area: Rectangle;
}

export class SpriteLayers {
  /** Todas las capas, en orden (la primera, al fondo). Se dibuja en la imagen de sprites */
  readonly root = new Container();
  private layers: Layer[] = [];
  /** Lo que tapa a las capas `behind`: una imagen como la de los sprites, con la misma vista */
  front: Texture | null = null;

  constructor(private world: World) {}

  /** relief = la imagen con su relieve (shaders/flesh.ts) */
  makeFilter(u: UniformGroup, relief?: RenderTexture, fragment = relief ? FLESH_FRAGMENT : SPRITE_LIGHT_FRAGMENT) {
    return new Filter({
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment }),
      resources: {
        spriteLight: u,
        terrainUniforms: this.world.shared,
        ...this.world.maps.resources(),
        uNormal: this.world.normal.source, uNormalSampler: this.world.normal.source.style,
        uSandNormal: this.world.sandNormal.source, uSandNormalSampler: this.world.sandNormal.source.style,
        ...(relief && { uRelieve: relief.source, uRelieveSampler: relief.source.style }),
      },
      resolution: 1,
    });
  }

  makeUniforms(m: Material) {
    return new UniformGroup({
      uFine: { value: new Float32Array([1, 0, 0, 0]), type: 'vec4<f32>' },
      uView: { value: new Float32Array(2), type: 'vec2<f32>' },
      uRelief: { value: SPRITE_RELIEF * m.relief, type: 'f32' },
      uEmissive: { value: m.emissive ?? 0, type: 'f32' },
      uSSS: { value: m.sss ?? 0, type: 'f32' },
      uHighlightOnly: { value: m.highlightOnly ? 1 : 0, type: 'f32' },
      uDome: { value: m.dome ?? 0, type: 'f32' },
      uBury: { value: m.painted ? 2 : m.buried ? 1 : 0, type: 'f32' },
      uDomeR: { value: m.domeR ?? 2, type: 'f32' },
      uShell: { value: m.shell ?? 0, type: 'f32' },
      uBounce: { value: m.bounce ?? 0, type: 'f32' },
      uContrast: { value: m.contrast ?? 1, type: 'f32' },
    });
  }

  /** Añade una capa encima de las anteriores. prerender: ver Layer.pre. behind (con prerender): va detrás de `front`.
   *  under (con prerender): más cosas de la misma capa, detrás de `front` y de content.
   *  relief (con prerender): las mismas piezas con su relieve */
  add(content: Container, m: Material, opts: { prerender?: boolean; hideOnMap?: boolean; behind?: boolean; under?: Container; relief?: Container } = {}): Container {
    const uniforms = this.makeUniforms(m);
    const relief = opts.relief && { content: opts.relief, rt: RenderTexture.create({ width: 1, height: 1, scaleMode: 'nearest', dynamic: true }) };
    const filter = this.makeFilter(uniforms, relief?.rt);
    const layer: Layer = { content, uniforms, hideOnMap: !!opts.hideOnMap, area: new Rectangle(0, 0, 1, 1) };
    if (opts.prerender) {
      const rt = RenderTexture.create({ width: 1, height: 1, scaleMode: 'nearest', dynamic: true });   // (dynamic: ver main.ts)
      const sprite = new Sprite(rt);
      sprite.filters = [filter];
      const holder = new Container();
      if (opts.under) { layer.under = opts.under; layer.hidden = new Sprite(); layer.hidden.blendMode = 'erase'; holder.addChild(opts.under, layer.hidden); }
      holder.addChild(content);
      if (opts.behind) { layer.hidden = new Sprite(); layer.hidden.blendMode = 'erase'; holder.addChild(layer.hidden); }
      layer.pre = { holder, rt, sprite, relief };
      this.root.addChild(sprite);
    } else {
      content.filters = [filter];
      this.root.addChild(content);
    }
    this.layers.push(layer);
    return content;
  }

  /** Cada fotograma, antes de dibujar root: coloca las capas en la vista y pinta las que van aparte */
  update(renderer: Renderer, viewX: number, viewY: number, zoom: number, w: number, h: number, mapMode: boolean) {
    for (const L of this.layers) {
      // Sin nada que pintar, la capa entera se salta (su filtro recorre toda la imagen aunque esté vacía)
      const visible = !(mapMode && L.hideOnMap) && (L.content.children.some((c) => c.visible) || !!L.under?.children.length);
      L.content.visible = visible;
      (L.uniforms.uniforms.uView as Float32Array).set([viewX, viewY]);
      L.content.position.set(-viewX / zoom, -viewY / zoom);
      L.content.scale.set(1 / zoom);
      if (L.under) { L.under.position.copyFrom(L.content.position); L.under.scale.copyFrom(L.content.scale); }
      // El filtro cubre toda la imagen (área fija y entera). Si no, Pixi ajusta el área al contenido, y como los props
      // están en posiciones con decimales (y el viento los mueve) el filtro se desalinea medio píxel y tiemblan
      if (L.pre) {
        const { rt, sprite, holder, relief } = L.pre;
        if (rt.width !== w || rt.height !== h) rt.resize(w, h);
        sprite.visible = visible;
        if (L.hidden) { L.hidden.visible = !!this.front; if (this.front) L.hidden.texture = this.front; }
        if (visible) renderer.render({ container: holder, target: rt, clear: true, clearColor: [0, 0, 0, 0] });
        if (relief) {
          if (relief.rt.width !== w || relief.rt.height !== h) relief.rt.resize(w, h);
          relief.content.position.copyFrom(L.content.position); relief.content.scale.copyFrom(L.content.scale);
          if (visible) renderer.render({ container: relief.content, target: relief.rt, clear: true, clearColor: [0, 0, 0, 0] });
        }
        L.area.x = 0; L.area.y = 0; L.area.width = w; L.area.height = h;
        sprite.filterArea = L.area;
      } else {
        // (en coordenadas de la capa, que son las del mundo: la esquina de la vista)
        L.area.x = viewX; L.area.y = viewY; L.area.width = w; L.area.height = h;
        L.content.filterArea = L.area;
      }
    }
  }
}
