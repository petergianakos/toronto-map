// Arcade car: speed-sensitive steering, handbrake drifts, slides along walls.
import * as THREE from 'three';
import type { CarModel } from './car-model';
import { buildDesign } from './car-designs';
import { type CarSpec } from './cars';
import { input } from './input';
import { resolveCircle, isWater } from '../world/collision';

// each car's speed, grip and steering come from its spec in cars.ts
const BOOST_ACCEL = 2.1; // times normal pull while boosting
const REVERSE_MAX = 12;
const RADIUS = 1.9;

export class Car {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector2(); // x, z
  heading = 0; // compass bearing in radians (0 = north, + = clockwise)
  vel = new THREE.Vector2();
  yawRate = 0;
  gripMul = 1; // less on wet or snowy roads (set by the weather)
  slip = 0; // how much it's sliding sideways (for effects)
  bump = 0; // impact strength this frame
  boostFuel = 1; // 0..1: drains while boosting, refills on its own
  boosting = false;
  gear = 1; // for the engine sound
  frozen = false;
  y = 0; // height of the road under the car (NaN = not known yet)
  pitch = 0;
  /** Extra solid things to bump into (returns push-out normal and depth). */
  obstacles?: (x: number, z: number, fx: number, fz: number) => { nx: number; nz: number; depth: number } | null;
  private vy = 0;
  /** Real mode: returns the ground height under (x, z), searching down from fromY. */
  ground?: (x: number, z: number, fromY: number) => number | null;
  private tailMat: THREE.MeshBasicMaterial;
  private body: THREE.Group;
  private model: CarModel;
  private spin = 0;
  private glow: THREE.Mesh;

  constructor(scene: THREE.Scene, public spec: CarSpec) {
    this.model = buildDesign(spec.id, spec.color);
    this.body = this.model.body;
    this.tailMat = this.model.tail;
    this.group.add(this.model.root);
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

  /** Swap to another car from the garage, keeping position and speed. */
  setSpec(spec: CarSpec) {
    this.spec = spec;
    this.group.remove(this.model.root);
    this.model.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    this.model = buildDesign(spec.id, spec.color);
    this.body = this.model.body;
    this.tailMat = this.model.tail;
    this.group.add(this.model.root);
    this.sync();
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

  private good = { x: 0, z: 0, heading: 0, ok: false };

  /** Safety net: if the maths ever goes bad (a number becomes invalid), put the car back where it last was fine. */
  heal() {
    if (!Number.isFinite(this.pos.x + this.pos.y + this.vel.x + this.vel.y + this.heading + this.yawRate + this.slip)) {
      console.warn('car: invalid numbers, restoring', this.pos.x, this.pos.y, this.vel.x, this.vel.y, this.heading, this.yawRate);
      if (this.good.ok) { this.pos.set(this.good.x, this.good.z); this.heading = this.good.heading; }
      this.vel.set(0, 0); this.yawRate = 0; this.slip = 0;
      this.sync();
    } else {
      this.good.x = this.pos.x; this.good.z = this.pos.y; this.good.heading = this.heading; this.good.ok = true;
    }
  }

  update(dt: number, night: number) {
    this.bump = 0;
    // safety net: if the maths ever goes bad (a number becomes invalid), put the car back where it last was fine
    this.heal();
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

    // boost: a few seconds of extra pull and top speed, refilling when you let go
    const wantBoost = input.boost && thr > 0 && vf > -0.5;
    if (wantBoost && this.boostFuel > 0.02) {
      this.boosting = true;
      this.boostFuel = Math.max(0, this.boostFuel - dt / 4.5);
    } else {
      this.boosting = false;
      if (!input.boost) this.boostFuel = Math.min(1, this.boostFuel + dt / 9);
    }
    const S = this.spec;
    const top = this.boosting ? S.boostSpeed : S.maxSpeed;
    if (thr > 0) {
      if (vf < -0.5) vf += S.brake * dt; // braking out of reverse
      else {
        // strong off the line, tapering towards top speed (gentler taper than before, so it feels punchier)
        const pull = Math.max(0.12, 1 - (Math.max(0, vf) / top) ** S.torque); // (rolling back slightly: full pull, and no maths error)
        vf += S.accel * (this.boosting ? BOOST_ACCEL : 1) * thr * dt * pull;
      }
    } else if (thr < 0) {
      if (vf > 0.5) vf -= S.brake * dt;
      else vf = Math.max(-REVERSE_MAX, vf - 9 * dt);
    } else {
      vf -= Math.sign(vf) * Math.min(Math.abs(vf), 2.2 * dt);
    }
    vf -= vf * 0.12 * dt; // air drag
    if (vf > top) vf += (top - vf) * Math.min(1, 1.5 * dt); // ease back down after a boost

    const hb = input.handbrake;
    if (hb) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 7 * dt);
    // a bit more grip at speed (downforce), so fast corners stay planted unless you drift
    const grip = (hb ? 1.4 : S.grip + Math.min(3, Math.abs(vf) / 15)) * this.gripMul;
    vr *= Math.exp(-grip * dt);

    // steering gets gentler as speed rises
    const sp = Math.abs(vf);
    const maxSteer = THREE.MathUtils.lerp(S.steer, S.steerFast, Math.min(1, sp / (S.maxSpeed * 0.92)));
    const steer = input.steer * maxSteer;
    let target = (vf * Math.tan(steer)) / (S.length * 0.6);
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
    // move in small steps so a fast car can never jump across a wall in one frame
    const steps = Math.max(1, Math.ceil((this.vel.length() * dt) / 0.7));
    for (let i = 0; i < steps; i++) {
      this.pos.addScaledVector(this.vel, dt / steps);
      // walls: push out, slide, lose speed
      const p = { x: this.pos.x, z: this.pos.y };
      let hit = resolveCircle(p, RADIUS);
      if (hit) this.pos.set(p.x, p.z);
      else if (this.obstacles) {
        // poles and tree trunks (the car's real box shape, so you can squeeze past them)
        hit = this.obstacles(this.pos.x, this.pos.y, nf.x, nf.y);
        if (hit) this.pos.add(new THREE.Vector2(hit.nx * hit.depth, hit.nz * hit.depth));
      }
      if (!hit) continue;
      const n = new THREE.Vector2(hit.nx, hit.nz);
      const into = this.vel.dot(n);
      if (into < 0) {
        this.bump = Math.max(this.bump, -into);
        this.vel.addScaledVector(n, -into * 1.15);
        this.vel.multiplyScalar(Math.max(0.55, 1 - -into * 0.03));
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

    // gear for the engine note: six gears spread over the speed range
    const g = [0, 7, 15, 24, 34, 45, 99], gs = S.maxSpeed / 52;
    let gi = 1;
    while (gi < 6 && Math.abs(vf) > g[gi] * gs) gi++;
    this.gear = vf < -0.5 ? 0 : gi;
    this.tailMat.color.setRGB(input.throttle < 0 && vf > 0 ? 3 : 1.2, 0.04, 0.03);
    // wheels: front ones turn with the steering, all roll with the road
    this.spin -= (vf * dt) / 0.35;
    for (const w of this.model.wheels) w.rotation.x = this.spin;
    for (const p of this.model.steer) p.rotation.y = -input.steer * 0.45;
    (this.glow.material as THREE.MeshBasicMaterial).opacity = night * 0.45;
    this.sync();
    this.heal();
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
