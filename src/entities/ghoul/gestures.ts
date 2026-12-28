import { GHOUL_ROAR } from '../../config';
import { clamp, mix, smooth01 } from '../../util/math';
import type { Character } from '../character';
import type { Act } from './body';
import type { Ghoul, Prey } from './ghoul';

const arm = (x: number, y: number, w: number, wrist = 0) => ({ x, y, w, wrist });

/** Qué hace con los brazos, la espalda y la boca, según lo que esté haciendo */
export function gesture(g: Ghoul, p: Prey, victim: Character | null): Act {
  const { t } = g, w = Math.sin, bad = g.bad;
  /** Cada brazo va con la pierna del otro lado (0 = el lejano) */
  const pend = (i: number) => (i ? -1 : 1) * g.char.swing;
  /** La mano que se protege (la del lado malo) y la otra */
  const arms = (hurt: ReturnType<typeof arm>, free: ReturnType<typeof arm>) => (bad ? [free, hurt] : [hurt, free]);
  if (g.cry >= 0) {
    // Una vieja rabiosa, rota de dolor. Primero se tuerce hacia atrás, agarrándose la cabeza; luego se te echa encima desde la cadera,
    // con el cuello estirado y la cara baja, escupiéndote el grito a arremetidas mientras el cuerpo se le retuerce solo. Una mano se
    // clava en la cabeza y la otra, torcida como una garra, te busca por abajo. Al final se queda colgando, sin cerrar la boca
    const k = g.cry / GHOUL_ROAR, back = smooth01(k / 0.13), out = smooth01((k - 0.15) / 0.07), end = smooth01((k - 0.8) / 0.18), on = out * (1 - end), hit = g.lunge;
    const twist = 0.6 * w(t * 5.3) + 0.4 * w(t * 8.7 + 1), roll = 0.6 * w(t * 6.1 + 2) + 0.4 * w(t * 3.7), claw = 0.6 * w(t * 4.3 + 1) + 0.4 * w(t * 7.9);
    return {
      hunch: 0.3 - 0.4 * back * (1 - out) + 0.32 * out + on * (0.2 * twist + 0.16 * hit) + 0.12 * end,
      hip: 3 * back * (1 - out) - 5 * out + on * (-4 * twist + 3 * hit) + 2 * end,
      head: -0.1 - 0.3 * back * (1 - out) + on * (-0.34 + 0.26 * roll - 0.16 * hit) + 0.5 * end,
      jaw: 0.1 + 0.2 * back * (1 - out) + on * (0.55 + 0.45 * hit) + 0.4 * end,
      sink: 2 * back + 3 * on + 2 * end, neck: on * (3 + 2.5 * hit) + end, shake: 0.008 * on, pace: 0.055,
      arms: arms(arm(mix(4, 7, out) + 3 * claw * on, mix(-9, -5, out) + 10 * end + 2 * twist * on, 1, 1.7), arm(mix(8, 14, out) + on * (3 * hit + 3 * claw) - 5 * end, mix(1, 6, out) + on * (5 * twist - 2 * hit) + 12 * end, 1, mix(1.6, 0.1, on) + 0.5 * claw)),
    };
  }
  if (victim && (g.mood === 'maul' || g.moves.kind)) {
    if (g.mood !== 'maul') return g.moves.pose(t);
    const at = (q: { x: number; y: number }) => [0, 1].map((i) => g.char.from(i, q));
    return g.rider.pose(t, { head: at(victim.headAt), chest: at(victim.chestAt), face: at(g.char.headAt) });
  }
  // Levantándose: encogido detrás de los brazos, uno más adelantado
  if (g.body.knocked) return { hunch: 0.42, hip: -4, head: 0, jaw: 0.35, sink: 6, neck: -1, shake: 0.006, pace: 0.07, arms: [arm(10, -6, 1, 1.4), arm(16, -4, 1, 1.2)] };
  const { vy } = g.body, L = g.walk.leap;
  if (g.walk.climb.on) return g.walk.climb.pose();
  if (L && L.coil > 0) return { hunch: 0.6, hip: -4, head: -0.4, jaw: 0.2, shake: 0, pace: 0.06, arms: [arm(8, 15, 1, 0.5), arm(4, 17, 1, 0.4)] };      // encogido, mirando a dónde
  // A punto de colarse por las tablas: encogido, las manos en el suelo y mirando abajo
  if (g.walk.dip > 0) return { hunch: mix(0.12, 0.66, g.walk.room), hip: -4 * g.walk.room, head: 0.22 * g.walk.room, jaw: 0.2, shake: 0, pace: 0.07, arms: [arm(13, 17, 1, 0.9), arm(5, 18, 1, 0.7)] };
  if (g.char.dropping) {
    // Cayendo de un piso a otro: los brazos se le quedan arriba, uno más que otro, y bajan buscando el suelo cuando ya llega
    const k = smooth01((vy - 90) / 210), one = arm(mix(9, 14, k), mix(-15, 9, k), 1, mix(0.2, 0.7, k)), two = arm(mix(-3, 9, k), mix(-7, 15, k), 1, mix(0.4, 0.8, k));
    return { hunch: mix(0.42, 0.62, k) * mix(0.2, 1, g.walk.room), hip: mix(1, -3, k), head: mix(0.18, -0.25, k) * g.walk.room, jaw: 0.35, shake: 0, pace: 0.08, arms: g.char.lead ? [two, one] : [one, two] };
  }
  if (g.walk.air > 0.07) {
    // Subiendo, las manos por delante buscando el borde; cayendo, hacia el suelo
    const up = smooth01(0.5 - vy / 200);
    // Un brazo por delante y el otro detrás, haciendo de contrapeso; al caer, los dos al suelo
    const reach = arm(mix(12, 16, up), mix(14, 3, up), 1, 0.3), late = arm(mix(7, -5, up), mix(18, 16, up), 1, 0.7);
    return { hunch: mix(0.55, 0.35, up), hip: 0, head: mix(-0.1, -0.4, up), jaw: 0.4, shake: 0, pace: 0.09, arms: g.char.lead ? [late, reach] : [reach, late] };
  }
  // De manos y rodillas, cargado sobre un brazo, con la cabeza colgando
  if (g.walk.crash > 0) return { hunch: 0.8 - Math.max(0, g.body.pitch * g.body.facing), hip: -3, head: 0.1, jaw: 0.35, shake: 0.012, pace: 0.07, arms: arms(arm(5, 15, 1, 1), arm(13, 18, 1, 0.8)) };
  const tip = g.body.pitch * g.body.facing;
  if (g.awake && g.body.onGround && Math.abs(tip) > 0.3) {
    // Perdiendo el equilibrio: las manos buscan dónde agarrarse, una antes que la otra
    const f = t * 11, k = smooth01((Math.abs(tip) - 0.3) / 0.4), fwd = tip > 0 ? 1 : -0.6;
    return { hunch: 0.35 + 0.2 * k * fwd, hip: 0, head: -0.25 * fwd, jaw: 0.4, shake: 0, pace: 0.06, arms: arms(arm(10 * fwd + 3 * w(f + 1.5), 13 + 3 * w(f), 1, 0.9), arm(16 * fwd + 2 * w(f * 0.8), 8 + 7 * k + 3 * w(f * 1.1 + 2), 1, 0.3)) };
  }
  const G = g.grief;
  if (G.on) {
    // Las manos delante de la cara, abiertas: qué he hecho. Luego una tapándose los ojos y la otra agarrándose la tripa
    const { broke: b, saw, hitch: i, wail: o } = G, q = g.char.headAt, f = g.body.facing, near = g.char.from(1, { x: q.x + f * 5, y: q.y - 1 });
    return { hunch: mix(0.2, 0.5 + 0.34 * o - 0.26 * i, b), hip: mix(0, -3 - 2 * o, b), head: mix(mix(0.42, -0.05, saw), 0.3 + 0.2 * o - 0.25 * i, b), jaw: mix(0.12, 0.12 + 0.75 * o + 0.1 * i, b), sink: b * (4 + 7 * o - 3 * i), neck: 0, over: true,
      shake: 0.006 + 0.012 * (1 - b) + 0.02 * b * o, pace: mix(0.12, 0.06, b), arms: [arm(mix(10, 7, b), mix(3, 12 - 2 * i, b), 1, mix(0.2, 1.3, b)), arm(mix(13, near.x, b), mix(1, near.y - 2 * i, b), 1, mix(0.2, 1.6, b))] };
  }
  switch (g.mood) {
    case 'sleep': {
      const t = g.drift, cold = 0.02 + 0.03 * Math.max(0, w(t * 0.9) * w(t * 0.31));                // tirita a rachas
      if (!g.rocking) return { hunch: 0.38, hip: -2, head: 0.38, jaw: 0, shake: cold, pace: 0.3, arms: [arm(11, 7, 1, 0.9), arm(12, 10, 1, 1.2)] };      // hecho un ovillo, abrazado
      // Meciéndose, una mano en la tripa y la otra frotándose la cara, muy despacio
      return { hunch: 0.28 + 0.13 * w(t * 1.25), hip: 1.5 * w(t * 1.25 + 0.6), head: 0.3 + 0.1 * w(t * 1.25 - 0.8), jaw: 0.05, shake: cold * 0.5, pace: 0.2,
        arms: arms(arm(8, 13 + 1.5 * w(t * 1.25), 1, 1.2), arm(8 + 1.5 * w(t * 1.6), -6 + 3 * w(t * 0.8), 1, 1.4)) };
    }
    case 'rouse': {
      // Los brazos se le descuelgan y se levanta sin usarlos, demasiado derecho
      const face = smooth01((t - 0.42) / 0.12), loose = smooth01((t - 0.55) / 0.5), rise = smooth01((t - 0.85) / 0.8);
      return { hunch: mix(0.38, 0.06, rise), hip: -2 * (1 - rise), head: mix(0.34, -0.05, face), jaw: 0, shake: 0, pace: 0.13, arms: [arm(mix(11, 4, loose), mix(8, 25, loose), 1, 0.9), arm(mix(12, 2, loose), mix(10, 26, loose), 1, 0.9)] };
    }
    case 'lurk': {
      // Agazapado: las garras por delante, casi en el suelo, y la cara levantada. Solo respira, muy despacio
      const breath = w(t * 1.3), low = smooth01(t / 0.9);
      return { hunch: mix(0.3, 0.52 + 0.03 * breath, low), hip: -3, head: mix(0, -0.3 + 0.03 * w(t * 0.5), low), jaw: 0.08 + 0.05 * breath, shake: 0, pace: 0.24, arms: arms(arm(10, 15 + breath, 1, 0.9), arm(15 + 1.5 * w(t * 0.7), 12 + breath, 1, 0.7)) };
    }
    default: {
      const step = g.char.swing, idle = 1 - clamp(Math.abs(g.body.vx) / 40, 0, 1), swing = pend(bad ? 0 : 1), puff = w(t * 3.1 + 1) * idle;      // (parado también respira y cambia el peso de pierna)
      if (g.walk.how === 'crawl' && g.body.crouch > 0.3 && (g.mood === 'chase' || g.mood === 'home')) {
        // A cuatro patas: una mano y luego la otra, tirando del cuerpo
        const a = step, b = -step;
        return { hunch: 0.6 + 0.05 * a, hip: -3, head: -0.45, jaw: 0.15, shake: 0, pace: 0.07, arms: [arm(11 + 6 * a, 16 - 4 * Math.max(0, b), 1, 0.5), arm(7 + 6 * b, 17 - 4 * Math.max(0, a), 1, 0.5)] };
      }
      // Callado, o andando como si se acordara de cómo se hacía: derecho, los brazos muertos, y arriba no se mueve nada
      const D = g.char.dread, far = Math.abs(p.x - g.body.x) > 80 && g.nerve.fleeT <= 0;
      if (g.body.onGround && g.nerve.up < 0.3 && (D.on || g.walk.stiff && g.walk.how === 'limp' && far && !g.backing)) {
        const k = D.on ? 0 : step;
        return { hunch: 0.05, hip: 0, head: -0.02, jaw: 0.05, sink: 0, shake: 0, pace: 0.14, arms: [arm(3 + 2.5 * k, 26, 1, 0.9), arm(1 - 2.5 * k, 26, 1, 0.9)] };
      }
      // Quitándose de en medio: la cara y el pecho se le van hacia atrás, las manos se quedan delante
      if (g.nerve.hopT > 0.1 && g.mood === 'chase') return { hunch: 0.12, hip: -7, head: -0.12, jaw: 0.3, sink: 6, neck: -2, shake: 0, pace: 0.055, arms: [arm(13, 6, 1, 0.9), arm(17, 1, 1, 0.8)] };
      // Cubriéndose: encogido detrás de los brazos, la barbilla metida, asomando un ojo
      const up = g.nerve.up;
      if (up > 0.3 && g.mood === 'chase') return { hunch: 0.34, hip: -5, head: 0.22, jaw: 0.15, sink: 7, neck: -2, shake: 0.012, pace: 0.045, arms: [arm(9, -12, 1, 1.5), arm(12, -5, 1, 1.5)] };
      // Midiéndote: bajo, el peso de una pierna a otra, una garra por delante y la otra lista. Cansado, se hunde y se le oye la espalda
      if (g.mood === 'chase' && g.body.onGround && g.backing && (Math.abs(p.y - g.body.y) < 40 || g.prowl.under)) {
        const slow = w(t * 1.5), breath = w(t * mix(2.6, 5, g.tired)), T = g.tired;
        return { hunch: 0.46 + 0.16 * T + 0.05 * slow + (0.025 + 0.05 * T) * breath, hip: 2.5 * slow, head: -0.22 + 0.05 * w(t * 1.1 + 1) + 0.25 * T, jaw: 0.2 + 0.35 * T + 0.08 * breath, sink: 5 + 1.2 * slow + 2 * T, neck: -1, shake: 0.005, pace: 0.12,
          arms: arms(arm(7 - 2 * slow, 14 + 2 * breath * T, 1, 1.1), arm(17 + 2 * slow, 5 + 1.5 * breath + 5 * T, 1, 0.6)) };
      }
      // Echado hacia ti, sujetándose el costado malo; el otro brazo, a medio estirar, se bambolea con el paso. De cerca, los dos te buscan
      const d = Math.abs(p.x - g.body.x), near = g.mood === 'chase' && g.nerve.fleeT <= 0 ? smooth01((54 - d) / 28) : 0, dy = clamp((p.y - g.body.y) * 0.4, -12, 12), rip = w(t * 3.4) * near, rip2 = w(t * 2.7 + 2) * near;
      return { hunch: 0.36 + 0.08 * rip + 0.045 * puff, hip: 0, head: -0.16 - 0.08 * near, jaw: 0.1 + 0.4 * near, shake: 0.006, pace: 0.1,
        arms: arms(arm(mix(5, 15, near) + 3 * rip2, mix(11, 5, near) + dy * near + 3 * rip2, 1, mix(1.3, 0.4, near)), arm(mix(11 + 5 * swing, 17, near) + 3 * rip, mix(11 - 2 * Math.abs(swing), 1, near) + dy + 4 * rip, 0.95, 0.4)) };
    }
  }
}
