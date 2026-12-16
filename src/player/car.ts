// Arcade car: speed-sensitive steering, handbrake drifts, slides along walls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { input } from './input';
import { resolveCircle, isWater } from '../world/collision';

const MAX_SPEED = 52; // m/s (~187 km/h)
const ACCEL = 13;
const BRAKE = 30;
const REVERSE_MAX = 12;
const WHEELBASE = 2.7;
const RADIUS = 1.9;

function colored(g: THREE.BufferGeometry, hex: string) {
  const geo = g.toNonIndexed();
  geo.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function buildCarMesh() {
  const body = '#e2482c', trim = '#1c1f26', glass = '#2a3a4c';
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, hex: string, x: number, y: number, z: number) => {
    g.translate(x, y, z);
    parts.push(colored(g, hex));
  };
  add(new THREE.BoxGeometry(1.9, 0.55, 4.3), body, 0, 0.6, 0);
  add(new THREE.BoxGeometry(1.95, 0.25, 4.4), trim, 0, 0.35, 0);
  const cabin = new THREE.BoxGeometry(1.6, 0.55, 2.1);
  // taper the cabin roof
  const p = cabin.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * 0.86); p.setZ(i, p.getZ(i) * 0.8); }
  add(cabin, glass, 0, 1.15, 0.25);
  add(new THREE.BoxGeometry(1.62, 0.06, 1.5), body, 0, 1.43, 0.3);
  for (const [x, z] of [[-0.88, -1.35], [0.88, -1.35], [-0.88, 1.4], [0.88, 1.4]]) {
    const w = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 10);
    w.rotateZ(Math.PI / 2);
    add(w, trim, x, 0.36, z);
  }
  add(new THREE.BoxGeometry(1.7, 0.1, 0.3), trim, 0, 0.95, 2.0); // spoiler
  const mesh = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshLambertMaterial({ vertexColors: true }));
  // lights: emissive so they bloom at night
  const head = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.5, 1.2) });
  const tail = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.05, 0.05) });
  for (const x of [-0.65, 0.65]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.05), head);
    h.position.set(x, 0.7, -2.16);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 0.05), tail);
    t.position.set(x, 0.72, 2.16);
    mesh.add(h, t);
  }
  return { mesh, tail };
}

export class Car {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector2(); // x, z
  heading = 0; // compass bearing in radians (0 = north, + = clockwise)
  vel = new THREE.Vector2();
  yawRate = 0;
  slip = 0; // how much it's sliding sideways (for effects)
  bump = 0; // impact strength this frame
  frozen = false;
  y = 0; // height of the road under the car (NaN = not known yet)
  pitch = 0;
  private vy = 0;
  /** Real mode: returns the ground height under (x, z), searching down from fromY. */
  ground?: (x: number, z: number, fromY: number) => number | null;
  private tailMat: THREE.MeshBasicMaterial;
  private body: THREE.Mesh;
  private glow: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    const { mesh, tail } = buildCarMesh();
    this.body = mesh;
    this.tailMat = tail;
    mesh.castShadow = true;
    this.group.add(mesh);
    // fake headlight pool on the road (cheap, no real light)
    // soft beam: bright just ahead of the bumper, fading out down the road
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 128;
    const cx = cv.getContext('2d')!;
    cx.scale(1, 2); // an ellipse, twice as long as it is wide
    const g = cx.createRadialGradient(32, 50, 2, 32, 34, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.3)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = g;
    cx.fillRect(0, 0, 64, 64);
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 22).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), color: 0xfff0c8, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    pool.position.set(0, 0.05, -13);
    pool.renderOrder = 1.5;
    this.glow = pool;
    this.group.add(pool);
    scene.add(this.group);
  }

  get speed() {
    return this.vel.length();
  }
  get forward() {
    return new THREE.Vector2(Math.sin(this.heading), -Math.cos(this.heading));
  }

  place(x: number, z: number, heading: number) {
    if (this.ground) this.y = NaN;
    this.pos.set(x, z);
    this.heading = heading;
    this.vel.set(0, 0);
    this.yawRate = 0;
    this.sync();
  }

  update(dt: number, night: number) {
    this.bump = 0;
    if (this.frozen) { this.sync(); return; }
    if (this.ground && Number.isNaN(this.y)) {
      // waiting for the real ground to stream in under us
      const h = this.ground(this.pos.x, this.pos.y, 1500);
      if (h === null) { this.vel.set(0, 0); this.sync(); return; }
      this.y = h;
      this.vy = 0;
    }
    const f = this.forward;
    const r = new THREE.Vector2(Math.cos(this.heading), Math.sin(this.heading));
    let vf = this.vel.dot(f);
    let vr = this.vel.dot(r);
    const thr = input.throttle;

    if (thr > 0) {
      if (vf < -0.5) vf += BRAKE * dt; // braking out of reverse
      else vf += ACCEL * thr * dt * Math.max(0.15, 1 - vf / MAX_SPEED);
    } else if (thr < 0) {
      if (vf > 0.5) vf -= BRAKE * dt;
      else vf = Math.max(-REVERSE_MAX, vf - 7 * dt);
    } else {
      vf -= Math.sign(vf) * Math.min(Math.abs(vf), 2.2 * dt);
    }
    vf -= vf * 0.12 * dt; // air drag

    const hb = input.handbrake;
    if (hb) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 7 * dt);
    const grip = hb ? 1.4 : 8.5;
    vr *= Math.exp(-grip * dt);

    // steering gets gentler as speed rises
    const sp = Math.abs(vf);
    const maxSteer = THREE.MathUtils.lerp(0.62, 0.1, Math.min(1, sp / 45));
    const steer = input.steer * maxSteer;
    let target = (vf * Math.tan(steer)) / WHEELBASE;
    if (hb && sp > 5) target *= 1.6;
    this.yawRate += (target - this.yawRate) * Math.min(1, 10 * dt);
    this.heading += this.yawRate * dt;

    const nf = this.forward;
    const nr = new THREE.Vector2(Math.cos(this.heading), Math.sin(this.heading));
    // carry momentum: velocity stays in the world frame, re-split next frame
    this.vel.copy(f.multiplyScalar(vf)).add(r.multiplyScalar(vr));
    // blend towards the new heading according to grip
    const along = this.vel.dot(nf), side = this.vel.dot(nr);
    this.vel.copy(nf.clone().multiplyScalar(along)).add(nr.clone().multiplyScalar(side));
    this.slip = Math.abs(side);

    const prevX = this.pos.x, prevZ = this.pos.y;
    this.pos.addScaledVector(this.vel, dt);

    // walls: push out, slide, lose speed
    const p = { x: this.pos.x, z: this.pos.y };
    const hit = resolveCircle(p, RADIUS);
    if (hit) {
      this.pos.set(p.x, p.z);
      const n = new THREE.Vector2(hit.nx, hit.nz);
      const into = this.vel.dot(n);
      if (into < 0) {
        this.bump = -into;
        this.vel.addScaledVector(n, -into * 1.15);
        this.vel.multiplyScalar(Math.max(0.55, 1 - this.bump * 0.03));
      }
      this.yawRate *= 0.7;
    }
    // the lake: you can't drive into it
    if (isWater(this.pos.x, this.pos.y)) {
      this.bump = Math.max(this.bump, this.speed);
      this.pos.set(prevX, prevZ);
      this.vel.multiplyScalar(-0.25);
    }

    if (this.ground) this.followGround(dt);

    this.tailMat.color.setRGB(input.throttle < 0 && vf > 0 ? 3 : 1.4, 0.05, 0.05);
    (this.glow.material as THREE.MeshBasicMaterial).opacity = night * 0.45;
    this.sync();
  }

  // Real mode: stick to roads and bridges, roll down hills, fall off kerbs.
  private followGround(dt: number) {
    const f = this.forward;
    const probe = (ox: number, oz: number) => this.ground!(this.pos.x + ox, this.pos.y + oz, this.y + 3.5);
    const c = probe(0, 0);
    if (c !== null) {
      if (c >= this.y - 0.05) {
        // climbing (ease up so small bumps don't jolt the camera)
        this.y += Math.min(c - this.y, 25 * dt) ;
        this.vy = 0;
      } else {
        this.vy -= 9.8 * dt;
        this.y = Math.max(c, this.y + this.vy * dt);
        if (this.y === c) this.vy = 0;
      }
    }
    const a = probe(f.x * 1.6, f.y * 1.6), b = probe(-f.x * 1.6, -f.y * 1.6);
    if (a !== null && b !== null) {
      const target = THREE.MathUtils.clamp(Math.atan2(a - b, 3.2), -0.35, 0.35);
      this.pitch += (target - this.pitch) * Math.min(1, 8 * dt);
      // gravity along the slope
      const g = Math.sin(this.pitch) * 9.8 * dt;
      this.vel.addScaledVector(f, -g);
    }
  }

  private sync() {
    this.group.position.set(this.pos.x, Number.isNaN(this.y) ? 0 : this.y, this.pos.y);
    this.group.rotation.order = 'YXZ';
    this.group.rotation.y = -this.heading;
    this.group.rotation.x = this.pitch;
    // a little body roll and pitch for feel
    this.body.rotation.z = THREE.MathUtils.clamp(this.yawRate * this.speed * 0.006, -0.08, 0.08);
    this.body.rotation.x = THREE.MathUtils.clamp(-input.throttle * 0.02, -0.03, 0.03);
  }
}
