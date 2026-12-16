// Chase camera with lag and a speed FOV boost. C cycles views, F toggles a free-fly debug camera.
import * as THREE from 'three';
import type { Car } from './car';
import { input } from './input';

const VIEWS = [
  { name: 'Chase', dist: 8.5, height: 3.2, look: 1.4 },
  { name: 'Far chase', dist: 15, height: 6, look: 1.6 },
  { name: 'Hood', dist: -0.6, height: 1.35, look: 1.2 },
  { name: 'Sky', dist: 30, height: 38, look: 0 },
];
// In Real Toronto mode the default chase sits higher, like a drone following the car: the 3D city is made
// from aerial photos, so it looks best (and least "melted") seen a little from above.
const REAL_CHASE = { name: 'Chase', dist: 13, height: 7, look: 1.2 };

export class ChaseCamera {
  view = 0;
  real = false;
  free = false;
  shake = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private yaw = 0;
  private pitch = -0.3;
  private dragging = false;

  constructor(readonly camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    dom.addEventListener('pointerdown', (e) => { if (this.free) { this.dragging = true; dom.setPointerCapture(e.pointerId); } });
    dom.addEventListener('pointerup', () => (this.dragging = false));
    dom.addEventListener('pointermove', (e) => {
      if (!this.free || !this.dragging) return;
      this.yaw -= e.movementX * 0.004;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.004, -1.5, 1.5);
    });
  }

  cycle() {
    this.view = (this.view + 1) % VIEWS.length;
    return VIEWS[this.view].name;
  }

  toggleFree(car: Car) {
    this.free = !this.free;
    car.frozen = this.free;
    if (this.free) {
      const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.yaw = e.y;
      this.pitch = e.x;
    } else this.snap(car);
    return this.free;
  }

  snap(car: Car) {
    this.update(car, 1, true);
  }

  update(car: Car, dt: number, instant = false) {
    const cam = this.camera;
    if (this.free) {
      const k = input.keys;
      const sp = (k.has('ShiftLeft') ? 220 : 60) * dt;
      const fwd = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      if (k.has('KeyW') || k.has('ArrowUp')) cam.position.addScaledVector(fwd, sp);
      if (k.has('KeyS') || k.has('ArrowDown')) cam.position.addScaledVector(fwd, -sp);
      if (k.has('KeyD') || k.has('ArrowRight')) cam.position.addScaledVector(right, sp);
      if (k.has('KeyA') || k.has('ArrowLeft')) cam.position.addScaledVector(right, -sp);
      if (k.has('KeyE')) cam.position.y += sp;
      if (k.has('KeyQ')) cam.position.y = Math.max(1, cam.position.y - sp);
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      cam.fov = 65;
      cam.updateProjectionMatrix();
      return;
    }
    const v = this.real && this.view === 0 ? REAL_CHASE : VIEWS[this.view];
    const speed = car.speed;
    // look where the car is heading, leaning a bit towards where it's actually going when drifting
    const f = car.forward;
    if (speed > 3 && v.dist > 0) {
      const vd = car.vel.clone().normalize();
      if (vd.dot(f) > 0) f.lerp(vd, 0.35).normalize();
    }
    const cx = car.pos.x, cz = car.pos.y, cy = Number.isNaN(car.y) ? 0 : car.y;
    const want = new THREE.Vector3(cx - f.x * v.dist, cy + v.height, cz - f.y * v.dist);
    const wantLook = new THREE.Vector3(cx + f.x * (v.dist < 0 ? 20 : 5), cy + v.look, cz + f.y * (v.dist < 0 ? 20 : 5));
    if (v.dist < 0) want.set(cx + f.x * 0.6, cy + v.height, cz + f.y * 0.6);
    const lag = v.dist < 0 ? 1 : 1 - Math.exp(-(this.view === 3 ? 3 : 5.5) * dt);
    if (instant) { this.pos.copy(want); this.look.copy(wantLook); }
    else { this.pos.lerp(want, lag); this.look.lerp(wantLook, v.dist < 0 ? 1 : 1 - Math.exp(-10 * dt)); }
    cam.position.copy(this.pos);
    if (this.shake > 0) {
      cam.position.x += (Math.random() - 0.5) * this.shake;
      cam.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    cam.lookAt(this.look);
    const fov = 62 + 18 * Math.min(1, speed / 45);
    cam.fov += (fov - cam.fov) * Math.min(1, 3 * dt);
    cam.updateProjectionMatrix();
  }
}
