import { GHOUL_PINNED_HITS, RAGDOLL_GETUP } from '../../config';
import { rnd } from '../../util/random';
import type { Character } from '../character';
import type { Player } from '../player';
import type { GhoulBody } from './body';

// El ghoul en el suelo o levantándose: se tapa, un golpe lo vuelve a tumbar, y cuando ya le han dado bastante se aparta rodando o te
// tira un zarpazo a las piernas. Nunca se le puede tener en el suelo para siempre.

/** Peleando, lo que se da prisa en levantarse */
const HURRY = 1.15;

export class Downed {
  private hits = 0; private hurt = 0;        // golpes desde que cayó, y s que le queda tapándose
  private lashT = 0; private lashed = false;  // zarpazo a las piernas: s que lleva (0 = nada)
  private wait = 0;

  constructor(private body: Player, private char: GhoulBody) {}

  /** Le dan estando así, en esa parte (índice de skeleton.ts), hacia (dx, dy). from = dónde estás */
  hit(i: number, dx: number, dy: number, from: number, power: number) {
    const { body, char } = this;
    // Ya con los pies debajo y los brazos por delante, uno normal de cara lo para y sigue subiendo
    if (char.braced && power < 1.7 && (from - char.anchor.x) * char.standFace! > 0 && i !== 0 && i < 9) { this.hurt = 0.22; char.kick(1, dx * 70 * power, 0); char.kick(2, dx * 60 * power, 0); return; }
    this.hurt = 0.7; this.hits++;
    if (!char.ragdolling) return;                                // (ya casi de pie: solo se tapa)
    const last = this.hits === GHOUL_PINNED_HITS;
    if (this.hits <= GHOUL_PINNED_HITS) {
      char.fallBack();
      body.knockT = Math.max(body.knockT, RAGDOLL_GETUP + (last ? 0.35 : 0.25));
    }
    if (last && Math.abs(body.view().x - from) < 40 && Math.random() < 0.5) { this.hurt = 0.15; this.wait = 0.2; this.lashed = false; }
    else { const s = this.hits > GHOUL_PINNED_HITS ? 0.25 : 1; for (const [k, f] of [[i, 1], [1, 0.45], [0, 0.35], [2, 0.3]]) char.kick(k, dx * 190 * f * s, (dy * 90 - 60) * f * s); }      // (hecho un ovillo, ya no lo mueves: se está levantando)
    char.hurry = Math.min(1.7, HURRY + 0.15 * this.hits);             // (cada vez se levanta más deprisa)
  }

  update(dt: number, player: Player, victim: Character | null) {
    const { body, char } = this, S = char.scrap;
    if (!body.knocked) { if (this.hits || this.hurt > 0 || this.lashT || char.hurry !== 1) { this.hits = this.hurt = this.lashT = 0; char.hurry = 1; } this.lashed = false; this.wait = rnd(0.5, 1.1); S.cover = false; char.curl = 0; return; }
    if (!this.hits && char.hurry === 1) char.hurry = HURRY;
    this.hurt -= dt;
    const p = player.view(), rising = char.standFace !== null, x = char.headAt.x, gap = Math.abs(p.x - char.anchor.x), near = gap < 150 && Math.abs(p.y - body.view().y) < 60;
    S.cover = this.hurt > 0;
    char.curl = this.hurt > 0 && !rising ? 1 : 0;
    // Estás encima: zarpazo a las piernas, una vez
    if ((rising || this.hits >= GHOUL_PINNED_HITS) && gap < 44 && near && !player.knocked && !this.lashed && !S.cover && (this.wait -= dt) < 0) {
      this.lashed = true; this.lashT = 1e-3; S.punch(Math.sign(p.x - x) || 1, { x: p.x, y: p.y - 14 });
    }
    if (!this.lashT) return;
    this.lashT += dt;
    if (!S.punching) { this.lashT = 0; return; }
    if (this.lashT < 0.13 || player.knocked || Math.abs(S.fist.x - p.x) > 11 || S.fist.y < p.y - 36) return;
    const d = Math.sign(p.x - x) || 1;
    this.lashT = 0;
    player.stagger(d * 45, 0.3, 0.14); victim?.flinch(false, d, 0.5);
  }
}
