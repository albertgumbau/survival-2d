import { isGround } from '../world/tiles';
// Solo en desarrollo: mide la animación del personaje simulando un recorrido con teclas pseudoaleatorias (repetible).
// Uso en la consola: await __animProbe({ seconds: 120, seed: 1 })
// Cuenta temblores (una pieza va y vuelve 1 px), tirones (aceleración brusca respecto al cuerpo) y roturas.

type V = { x: number; y: number };

export function installAnimProbe(g: any) {
  (window as any).__animProbe = async (opts: { seconds?: number; seed?: number; x?: number } = {}) => {
    const { app, player, character, world, tick } = g;
    const seconds = opts.seconds ?? 120, frames = Math.round(seconds * 60);
    let s = opts.seed ?? 1;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    app.ticker.stop();
    const keys: Set<string> = player.keys;
    keys.clear();
    if (opts.x !== undefined) { player.x = opts.x; player.y = world.surfaceHeight(opts.x) - 40; }
    player.vx = player.vy = 0;
    character.ready = false;
    for (let i = 0; i < 60; i++) tick(1 / 60);
    const startX = player.x;

    const { rig, gait, ground } = character;
    const parts: [string, () => V][] = [
      ['pelvis', () => rig.lowerBody.position], ['torso', () => rig.upperBody.position], ['head', () => rig.head.position],
      ['footF', () => rig.legs[0].foot.position], ['footN', () => rig.legs[1].foot.position],
      ['kneeF', () => rig.legs[0].lo.position], ['kneeN', () => rig.legs[1].lo.position],
      ['handF', () => rig.armLo[0].position], ['handN', () => rig.armLo[1].position],
    ];
    const hist: V[][] = parts.map(() => []);
    const body: V[] = [];
    const count: Record<string, number> = { flicker: 0, jerk: 0, overstretch: 0, kneeBack: 0, footInRock: 0, footFloat: 0, kangaroo: 0 };
    const perPart: Record<string, number> = {};
    const worst: any[] = [];
    let seg = 0, segKeys: string[] = [], state = '';
    const kang: any[] = []; const jk: any[] = []; let lastRunF = -999, lastAirF = -999, lastFlipF = -999;

    for (let f = 0; f < frames; f++) {
      if (seg <= 0) {
        keys.clear();
        const r = rnd(), dir = rnd() < 0.5 ? 'KeyA' : 'KeyD';
        if (r < 0.12) { segKeys = []; state = 'idle'; }
        else if (r < 0.42) { segKeys = [dir]; state = 'walk'; }
        else if (r < 0.75) { segKeys = [dir, 'ShiftLeft']; state = 'run'; }
        else if (r < 0.9) { segKeys = [dir, 'ShiftLeft', 'Space']; state = 'runjump'; }
        else { segKeys = [dir, 'Space']; state = 'walkjump'; }
        seg = Math.round(30 + rnd() * 120);
        segKeys.forEach((k) => keys.add(k));
      }
      if (state.endsWith('jump') && seg % 40 === 20) keys.delete('Space');
      if (state.endsWith('jump') && seg % 40 === 0) keys.add('Space');
      seg--;
      const lastFace = player.facing;
      tick(1 / 60);
      if (player.facing !== lastFace) lastFlipF = f;

      body.push({ x: player.x, y: player.y });
      const root = rig.lowerBody.position;
      parts.forEach(([name, get], k) => {
        const p = get(); const h = hist[k];
        h.push({ x: p.x, y: p.y });
        const n = h.length;
        if (n >= 3 && k > 0) {
          // temblor: la posición respecto a la pelvis va y vuelve (A, B, A)
          const r0 = { x: h[n - 3].x, y: h[n - 3].y }, r1 = h[n - 2], r2 = h[n - 1];
          const b = hist[0];
          const rel = (q: V, i: number) => ({ x: q.x - b[i].x, y: q.y - b[i].y });
          const a0 = rel(r0, n - 3), a1 = rel(r1, n - 2), a2 = rel(r2, n - 1);
          if (k >= 3 && k <= 4) { /* los pies van en el mundo: temblor en el mundo */
            if ((r0.x === r2.x && r0.y === r2.y) && (r1.x !== r0.x || r1.y !== r0.y) && Math.hypot(r1.x - r0.x, r1.y - r0.y) <= 1.5) { count.flicker++; perPart[name] = (perPart[name] ?? 0) + 1; }
          } else if (a0.x === a2.x && a0.y === a2.y && (a1.x !== a0.x || a1.y !== a0.y)) { count.flicker++; perPart[name] = (perPart[name] ?? 0) + 1; }
        }
        if (n >= 3) {
          // tirón: aceleración de la pieza respecto al cuerpo físico
          // las piezas, respecto a la pelvis que se dibuja; la pelvis, en el mundo (la caja física cambia de velocidad de golpe
          // al saltar y aterrizar: medir respecto a ella daría tirones que no se ven)
          const b = k === 0 ? null : hist[0];
          const rx = (i: number) => h[i].x - (b ? b[i].x : 0), ry = (i: number) => h[i].y - (b ? b[i].y : 0);
          const ax = rx(n - 1) - 2 * rx(n - 2) + rx(n - 3);
          const ay = ry(n - 1) - 2 * ry(n - 2) + ry(n - 3);
          const a = Math.hypot(ax, ay);
          if (a > 4) { count.jerk++; if (jk.length < 80) jk.push({ flip: f - lastFlipF <= 2, f, part: name, a: +a.toFixed(0), state, run: gait.running, ph: +gait.phase.toFixed(2), slope: +gait.slope.value.toFixed(2), sinceAir: f - lastAirF, sinceRun: f - lastRunF }); const kk = (k <= 2 ? 'body' : name.slice(0, 4)) + '@' + state; perPart[kk] = (perPart[kk] ?? 0) + 1; if (worst.length < 400) worst.push({ f, what: name + ' jerk', a: +a.toFixed(1), state, onGround: player.onGround }); }
        }
      });
      void root;

      // roturas
      for (let i = 0; i < 2; i++) {
        const leg = gait.legs[i];
        const hx = rig.lowerBody.position.x + leg.sign * 4 * player.facing, hy = rig.lowerBody.position.y + 3;
        const ax = leg.x, ay = leg.y - 5;
        const d = Math.hypot(ax - hx, ay - hy);
        if (d > 30.5) { count.overstretch++; perPart['stretch@' + state] = (perPart['stretch@' + state] ?? 0) + 1; worst.push({ f, what: 'overstretch', d: +d.toFixed(1), state }); }
        // rodilla al revés: debe quedar hacia donde mira
        const kx = rig.legs[i].lo.position.x, ky = rig.legs[i].lo.position.y;
        const cross = (ax - hx) * (ky - hy) - (ay - hy) * (kx - hx);
        if (d < 28 && cross * player.facing > 6) { count.kneeBack++; worst.push({ f, what: 'kneeBack', state }); }
        if (player.onGround) {
          if (isGround(world.getTile(leg.x, leg.y - 2)) && isGround(world.getTile(leg.x, leg.y - 4))) { count.footInRock++; worst.push({ f, what: 'footInRock', state }); }
          if (!leg.swinging && !(gait.running && !leg.stance)) {
            const gy = ground.at(leg.x, leg.y - 6);
            if (gy - leg.y > 3) { count.footFloat++; worst.push({ f, what: 'footFloat', gap: +(gy - leg.y).toFixed(1), state }); }
          }
        }
      }
      if (player.onGround && gait.walking && !gait.running && gait.legs[0].swinging && gait.legs[1].swinging && gait.legs[0].dur > 0.08 && gait.legs[1].dur > 0.08) {
        count.kangaroo++;
        if (kang.length < 30) kang.push({ f, vx: Math.round(player.vx), slope: +gait.slope.value.toFixed(2), t: gait.legs.map((l: any) => +l.t.toFixed(2)), dur: gait.legs.map((l: any) => +l.dur.toFixed(2)), last: gait.lastStep, sinceRun: f - lastRunF });
      }
      if (gait.running) lastRunF = f;
      if (!player.onGround) lastAirF = f;
    }
    keys.clear();
    app.ticker.start();
    const byWhat: Record<string, number> = {};
    for (const w of worst) byWhat[w.what + '@' + w.state] = (byWhat[w.what + '@' + w.state] ?? 0) + 1;
    return { kang, jk, frames, moved: Math.round(player.x - startX), count, perPart, byWhat };
  };
}
