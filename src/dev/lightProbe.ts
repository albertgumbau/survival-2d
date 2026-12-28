import { CAVES, FLASHLIGHT_KEY, FLASH_RANGE } from '../config';
import { HOLE } from '../entities/house/shape';
import { isGround } from '../world/tiles';
// Solo en desarrollo: comprueba que la linterna y los bichos se llevan bien con el mundo. Pasarla SIEMPRE que se toque la
// luz, un shader, las casas o los bichos. Uso en la consola: await __pruebaLuz()
// Hace la misma foto con la linterna apagada y encendida y mira qué píxeles cambian. Mueve al personaje: luego, recargar.

type Pt = { x: number; y: number };

export function installLightProbe(g: any) {
  (window as any).__pruebaLuz = async () => {
    const { app, player, character, world, camera, houses, critters, beetles, ghouls, draw, tick } = g, out: string[] = [];
    const say = (ok: boolean, what: string, info: string) => out.push(`${ok ? 'bien' : 'MAL '} ${what}: ${info}`);
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    app.ticker.stop();
    const cv = app.canvas as HTMLCanvasElement, dpr = window.devicePixelRatio || 1;
    let on = false;
    const flash = (v: boolean) => { if (v !== on) { window.dispatchEvent(new KeyboardEvent('keydown', { code: FLASHLIGHT_KEY })); on = v; } };
    const ppu = g.ppu as () => number;
    /** Todo quieto, con la cámara en c y el ratón en m (los dos, del mundo) */
    const look = (c: Pt, m: Pt, n: number) => {
      for (let i = 0; i < n; i++) {
        camera.x = c.x; camera.y = c.y;
        const k = ppu();
        window.dispatchEvent(new MouseEvent('mousemove', { clientX: (cv.width / 2 + (m.x - c.x) * k) / dpr, clientY: (cv.height / 2 + (m.y - c.y) * k) / dpr }));
        draw(Infinity);
      }
    };
    const shot = () => {
      app.render();
      const v = document.createElement('canvas'); v.width = cv.width; v.height = cv.height;
      const k = v.getContext('2d', { willReadFrequently: true })!; k.drawImage(cv, 0, 0);
      return k.getImageData(0, 0, v.width, v.height).data;
    };
    /** Lleva al personaje a (x, y del suelo) y espera a que esté todo cargado */
    const go = async (x: number, y: number) => {
      for (let i = 0; i < 400; i++) {
        look({ x, y }, { x, y }, 1);
        houses.update(1 / 60, player, x - 480, 960);
        if (i > 20 && houses.loaded(x, 480) && [-300, 300].every((d) => world.isLoaded(x + d, y - 200) && world.isLoaded(x + d, y + 200))) break;
        await wait(10);
      }
      player.teleport(x, y - 35);
      player.vx = player.vy = 0;
      character.teleport(player.view());
      for (let i = 0; i < 40; i++) tick(1 / 60);
      flash(false);
    };
    /** Cuánto cambia la imagen al encender apuntando a m: cerca de m (o de at), y lejos de m y del personaje (en % de los píxeles) */
    const compare = (m: Pt, at = m, only: (x: number, y: number) => boolean = () => true) => {
      const c = { x: Math.round((player.x + m.x) / 2), y: Math.round((player.y - 30 + m.y) / 2) };
      for (const b of [critters, beetles, ghouls]) b.container.visible = false;       // (se mueven solos)
      flash(false); look(c, m, 30); const a = shot();
      flash(true); look(c, m, 30); const b = shot(), k = ppu();
      flash(false);
      for (const q of [critters, beetles, ghouls]) q.container.visible = true;
      const D = Math.hypot(m.x - player.x, m.y - (player.y - 60)), R = Math.max(40, D * 0.9), n = [0, 0], t = [0, 0];
      for (let y = 0; y < cv.height; y += 2) for (let x = 0; x < cv.width; x += 2) {
        const wx = c.x + (x - cv.width / 2) / k, wy = c.y + (y - cv.height / 2) / k, d = Math.hypot(wx - at.x, wy - at.y);
        if (Math.abs(wx - player.x) < 30 && wy > player.y - 90 && wy < player.y + 10) continue;
        const z = d < 14 ? 0 : d > R ? 1 : -1;
        if (z < 0 || !only(wx, wy)) continue;
        const i = (y * cv.width + x) * 4;
        t[z]++;
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 12) n[z]++;
      }
      return { near: (100 * n[0]) / Math.max(1, t[0]), far: (100 * n[1]) / Math.max(1, t[1]) };
    };
    const fmt = (r: { near: number; far: number }) => `cambia el ${r.near.toFixed(0)}% junto al ratón y el ${r.far.toFixed(2)}% lejos`;

    // Una casa: su fachada desde fuera, el cielo y su pared del fondo desde dentro
    let site: any = null;
    for (let c = 0; !site && c < 60; c++) site = world.houseSite(c);
    if (site) {
      await go(site.x - site.half, world.surfaceHeight(site.x - site.half));
      let edge = site.x - site.half;                       // donde empieza de verdad la casa, a la altura de la vista
      while (edge < site.x && ![40, 60, 80].every((u) => world.inHouse(edge, world.surfaceHeight(edge) - u))) edge++;
      const x = edge - 90, y = world.surfaceHeight(x);
      await go(x, y);
      const sky = compare({ x: player.x - 110, y: player.y - 190 });
      say(sky.near < 1 && sky.far < 0.5, 'al cielo, de día', fmt(sky));
      // Con el ratón en el aire, antes de llegar a la casa, el haz no la inunda
      const air = compare({ x: player.x + 40, y: player.y - 60 });
      say(air.far < 0.05, 'al aire, delante de la fachada', fmt(air));

      // En el suelo, la mancha está donde el ratón: un trozo lejano se enciende al apuntarlo, y no con el ratón a medio camino
      let floor: { x: number; y: number; dist: number } | null = null;
      const hx = player.x, hy = player.y - 60;
      for (let a = 0.2; a < 1.2 && !floor; a += 0.04) for (const ang of [Math.PI - a, a]) {
        const h = world.raycast(hx, hy, ang, 190);
        if (!floor && h && h.dist > 95 && !world.inHouse(h.x, h.y)) floor = h;
      }
      if (floor) {
        const there = compare(floor), half = compare({ x: hx + (floor.x - hx) * 0.4, y: hy + (floor.y - hy) * 0.4 }, floor);
        say(there.near > 10 && half.near < 1, 'suelo', `cambia el ${there.near.toFixed(0)}% apuntándolo y el ${half.near.toFixed(0)}% con el ratón a medio camino`);
      } else say(false, 'suelo', 'no encuentro un trozo para probar');
      // y apuntando bajo tierra, alumbra la superficie
      const deep = compare({ x: player.x - 60, y: world.surfaceHeight(player.x - 60) + 70 }, { x: player.x - 33, y: world.surfaceHeight(player.x - 33) });
      say(deep.near > 15, 'ratón bajo tierra', fmt(deep));
      // (si aquí no hay cochinillas, se buscan por ahí y se traen. Sueltas no se quedan: donde no hay nada cargado, desaparecen)
      for (let X = x + 700; !critters.list.length && X < x + 14000; X += 700) {
        const Y = world.surfaceHeight(X) - 20;
        for (let i = 0; i < 40 && !critters.list.length; i++) { look({ x: X, y: Y }, { x: X, y: Y }, 1); critters.update(1 / 60, X - 480, Y - 300, 960, 600, player.view()); await wait(5); }
      }
      const kept = critters.list.splice(0);
      await go(x, y);
      for (const c of kept) if (!critters.list.includes(c)) { c.x = x; c.y = y - 40; critters.list.push(c); }
      // Y un coleóptero sin nido, que vive aquí
      const bug = beetles.build(NaN, x, y - 90, () => 0.4);
      beetles.list.splice(beetles.list.indexOf(bug), 1); beetles.list.unshift(bug);
      // Los bichos: medio minuto echándolos contra la casa; ninguno puede acabar dentro
      let worst = 0;
      const all = () => [...critters.list, ...beetles.list];
      for (let i = 0; i < 1800; i++) {
        // Cada tres segundos se lanza una cochinilla hecha bola contra la puerta y se pone un coleóptero volando hacia la casa
        if (i % 180 === 0) {
          const c = critters.list[(i / 180) % Math.max(1, critters.list.length)], b = beetles.list[0];
          if (c) { critters.toBall(c, 420, -60); c.x = x + 20; c.y = world.surfaceHeight(x + 20) - 30; }
          if (b) { b.mode = 'fly'; b.x = x; b.y = y - 90; b.vx = 120; b.vy = 0; }
        }
        beetles.update(1 / 60, site.x - 480, site.y - 400, 960, 600, player.view());
        critters.update(1 / 60, site.x - 480, site.y - 400, 960, 600, player.view());
        worst = Math.max(worst, all().filter((b: any) => world.inHouse(b.x, b.y)).length);
        if (i % 60 === 0) { for (const b of beetles.list) if (b.mode === 'fly') { b.gx = site.x; b.gy = site.y - 60; } await wait(0); }
      }
      say(worst === 0 && (critters.list.length > 0 || !CAVES) && beetles.list.length > 0, 'bichos', `${critters.list.length} cochinillas y ${beetles.list.length} coleópteros contra la casa, ${worst} dentro`);
    }

    // Las fachadas, según la hitbox: el haz se queda en el borde donde da, como en la roca: ni más adentro ni por los agujeros; y el que se cuela por una entrada no la pinta
    const todo = new Set(['entrada', 'pared', 'agujero']);
    for (let c = 0, n = 0; todo.size && n < 24 && c < 90; c++) {
      const s = world.houseSite(c);
      if (!s) continue;
      n++;
      await go(s.x - s.half, world.surfaceHeight(s.x - s.half));
      const h = [...houses.list.values()].find((q: any) => q.site.cell === s.cell) as any;
      if (!h) continue;
      const im = h.im, cell = (x: number, y: number) => { const a = Math.floor(x) - h.X, b = Math.floor(y) - h.Y; return a < 0 || b < 0 || a >= im.w || b >= im.h ? -1 : b * im.w + a; };
      const isHole = (x: number, y: number) => { const k = cell(x, y); return k >= 0 && im.normal[k * 4 + 2] === HOLE; };
      const isWall = (x: number, y: number) => { const k = cell(x, y); return k >= 0 && im.normal[k * 4 + 3] > 0 && im.normal[k * 4 + 2] > 150 && y < world.surfaceHeight(x) - 4; };
      // Desde donde está de verdad la linterna: junto a la casa puede haber cuesta
      await go(h.X - 60, world.surfaceHeight(h.X - 60));
      const { x: X, y: Y } = character.lamp((x: number, y: number) => isGround(world.getTile(x, y)));
      // Lo primero que encuentra el haz yendo a m (0 = nada, 1 = hueco, 2 = pared), igual que un poco más arriba y más abajo
      const first = (m: Pt, side = 0.05) => {
        const a = Math.atan2(m.y - Y, m.x - X), D = Math.hypot(m.x - X, m.y - Y);
        const got = [-side, 0, side].map((e) => {
          for (let t = 0; t < D; t += 2) {
            const x = X + Math.cos(a + e) * t, y = Y + Math.sin(a + e) * t, k = cell(x, y);
            if (k >= 0 && im.tiles[k]) return im.tiles[k];
            if (world.terrainTile(x, y)) return 0;
          }
          return 0;
        });
        return got.every((v) => v === got[0]) ? got[0] : 0;
      };
      const edgeOf = (m: Pt) => world.raycast(X, Y, Math.atan2(m.y - Y, m.x - X), 290) ?? { x: m.x, y: m.y, dist: 290 };
      const spots: Record<string, Pt> = {};
      for (let y = h.Y; y < h.Y + im.h; y += 2) for (let x = h.X; x < X + 290; x += 2) {
        const m = { x, y }, D = Math.hypot(x - X, y - Y);
        if (D < 60 || D > 290) continue;
        const all = (f: (x: number, y: number) => boolean, r: number) => f(x, y) && f(x - r, y) && f(x + r, y) && f(x, y - r) && f(x, y + r);
        if (!spots.agujero && all(isHole, 2) && (first(m, 0) === 2 || edgeOf(m).dist < D - 20)) spots.agujero = m;
        if (!all(isWall, 12)) continue;
        const v = first(m);
        if (v === 1 && !spots.entrada && first(m, 0.12) === 1) spots.entrada = m;      // (con margen: la pared de encima del hueco sí se ilumina)
        if (v === 2 && !spots.pared && [...Array(24)].every((_, i) => isWall(x + Math.cos(i * 0.262) * 42, y + Math.sin(i * 0.262) * 42)) && D - edgeOf(m).dist > 50 && edgeOf(m).y < world.surfaceHeight(edgeOf(m).x) - 20) spots.pared = m;
      }
      if (![...todo].some((k) => spots[k])) continue;
      for (const k of [...todo]) {
        if (!spots[k]) continue;
        const m = spots[k], v = compare(m, m, k === 'agujero' ? isHole : isWall);
        say(v.near < 1, k === 'entrada' ? 'fachada, por una entrada' : k === 'pared' ? 'fachada, detrás de su borde' : 'agujero, con una pared delante', `cambia el ${v.near.toFixed(0)}%`);
        if (k === 'pared') {
          const e = compare(m, edgeOf(m), isWall);
          say(e.near > 30, 'fachada, en el borde donde da el haz', `cambia el ${e.near.toFixed(0)}%`);
        }
        todo.delete(k);
      }
    }
    if (todo.size) say(false, 'fachada', `no encuentro dónde probar: ${[...todo].join(', ')}`);

    // Una cueva: el haz hace su mancha en la pared del fondo
    let cave: Pt | null = null;
    for (let X = 1200; CAVES && !cave && X < 12000; X += 600) {
      const Y = world.surfaceHeight(X) + 500;
      for (let i = 0; i < 25; i++) { look({ x: X, y: Y }, { x: X, y: Y }, 1); await wait(5); }
      for (let x = X - 250; x < X + 250 && !cave; x += 10) for (let y = Y - 150; y < Y + 150 && !cave; y += 10) {
        if (world.houseAt(x, 200) || !world.getTile(x, y + 4)) continue;
        let free = true;
        for (let i = -20; i <= 130 && free; i += 10) for (let j = -90; j < 0 && free; j += 10) if (world.getTile(x + i, y + j)) free = false;
        // (con techo: al pie de un acantilado también hay aire por debajo del suelo de al lado)
        for (let i = -20; i <= 130 && free; i += 10) if (world.surfaceHeight(x + i) > y - 130) free = false;
        if (free) cave = { x, y };
      }
    }
    if (cave) {
      await go(cave.x, cave.y);
      const r = compare({ x: player.x + Math.min(90, FLASH_RANGE / 2), y: player.y - 55 });
      say(r.near > 60, 'cueva', fmt(r));
    } else if (CAVES) say(false, 'cueva', 'no encuentro ninguna para probar');
    app.ticker.start();
    const text = out.join('\n');
    console.log(text);
    return text;
  };
}
