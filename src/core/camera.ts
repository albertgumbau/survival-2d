import { DEBUG_CAMERA_SPEED } from '../config';

// Cámara de prueba para mirar el mundo con WASD / flechas.
// Cuando haya jugador, la cámara le seguirá a él.
export class DebugCamera {
  x = 0;
  y = 0;
  private keys = new Set<string>();

  constructor(startX: number, startY: number) {
    this.x = startX;
    this.y = startY;
    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  // speedMul: en el mapa alejado se multiplica para que se mueva igual de rápido en pantalla
  update(dt: number, speedMul = 1) {
    const speed = DEBUG_CAMERA_SPEED * speedMul * (this.keys.has('ShiftLeft') ? 4 : 1);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.x -= speed * dt;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.x += speed * dt;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this.y -= speed * dt;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) this.y += speed * dt;
  }
}
