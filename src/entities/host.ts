import type { Character } from './character';
import type { Player } from './player';
import { HEALTH, LEECH } from '../config';
import { clamp } from '../util/math';

// El cuerpo del personaje, para lo que se le agarra (los coleópteros y sus crías). Cada cosa agarrada tira de él, le chupa la vida y se suelta a
// sacudidas: darse la vuelta de golpe, pegar, caer con fuerza, el chorro del jetpack. Si lo tumban, se sueltan todas.

/** Por dónde se le agarran: su índice (Character.limbAt), y a cuántos px de su centro queda la superficie */
export const HOLDS = [{ i: 1, r: 6 }, { i: 0, r: 6 }, { i: 2, r: 5 }, { i: 13, r: 3 }, { i: 10, r: 3 }];

export class Host {
  /** Lo que se sacude en este fotograma (0 = nada, 1 = suelta a cualquiera) */
  jolt = 0;
  private next = 0; private face = 1; private vy = 0; private ground = true;
  private weight = 0;
  /** Gotas suyas: en (x, y) */
  onDrip: ((x: number, y: number) => void) | null = null;
  /** Revienta una que iba llena: su sangre */
  onSpill: ((x: number, y: number, dx: number, dy: number, k: number) => void) | null = null;

  constructor(private player: Player, private character: Character) {}

  get hip() { return this.character.anchor; }
  /** Tirado no se le agarran */
  get down() { return this.player.knocked || this.character.ragdolling; }
  get vx() { return this.player.vx; }
  part(i: number) { return this.character.limbAt(i); }
  shake(k: number) { this.next += k; }

  /** Uno agarrado: lo que pesa (lo que frena) y lo que chupa por segundo */
  bear(weight: number, sip: number, dt: number) { this.weight += weight; this.player.health.lose(sip * dt * HEALTH.suck); }
  /** El picotazo, o el choque: por dónde, hacia dónde y lo fuerte */
  bite(i: number, x: number, y: number, dx: number, k: number, push: number, pain = 1) {
    this.character.struck(i === 2 ? 'head' : i === 1 ? 'chest' : i === 0 ? 'belly' : 'legs', x, y, dx, 0, k, 0.8, pain);
    if (push) this.player.shove(dx * push, 0.4);
  }
  tug(v: number) { if (this.player.onGround) this.player.shove(v, 0.6); }

  /** Antes que los bichos: lo que se ha sacudido desde la última vez, y lo que le pesaban entonces */
  update(dt: number) {
    const p = this.player, k = 1 - clamp(this.weight, 0, LEECH.most);
    p.pace = k; p.spring = 1 - 0.35 * (1 - k); this.weight = 0;
    if (p.facing !== this.face) { this.face = p.facing; this.next += LEECH.turn; }
    if (p.onGround && !this.ground && this.vy > 160) this.next += clamp((this.vy - 160) / 500, 0.1, 0.8);
    if (p.jetting) this.next += LEECH.jet * dt;
    this.ground = p.onGround; this.vy = p.vy;
    this.jolt = this.down ? 9 : this.next; this.next = 0;
  }
}
