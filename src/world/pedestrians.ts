// People walking the sidewalks around the player: one instanced mesh, limbs swung in the vertex shader,
// shirts/trousers/skin varied per person. They step aside when a car comes at them.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROAD_WIDTH } from './palette';
import type { ChunkStreamer } from './streaming';
import { makePath, at, Junctions, type Path } from './traffic';

interface Walker {
  path: Path; d: number; dir: 1 | -1; side: 1 | -1; off: number; speed: number;
  x: number; z: number; yaw: number; phase: number; dodge: number; scale: number;
  shirt: THREE.Color; pants: THREE.Color; skin: THREE.Color;
}

const SHIRTS = [0x1b1d22, 0xf0f0ee, 0x2c4a7a, 0x7a1f22, 0x3d5a3a, 0x8a8f96, 0xc9a26b, 0x4b2f4f, 0xd8c7a3, 0x16334d, 0xb04a2a, 0x5f6b73].map((c) => new THREE.Color(c));
const PANTS = [0x15171b, 0x23324d, 0x3b3d42, 0x4a3d2e, 0x6d6a63, 0x1e2a3a].map((c) => new THREE.Color(c));
const SKIN = [0xf1c9a5, 0xd9a47c, 0xb57a52, 0x8d5a3b, 0x5e3a26, 0xe8b896].map((c) => new THREE.Color(c));
const tmp = new THREE.Object3D();
const rand = <T>(a: T[]) => a[(Math.random() * a.length) | 0];

/** A simple ~1.75 m person facing -z. limb: 1/2 legs, 3/4 arms. tint: 1 shirt, 2 trousers, 3 skin. */
function personGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, x: number, y: number, z: number, limb: number, tint: number, col = new THREE.Color(0.06, 0.05, 0.045)) => {
    const geo = g.toNonIndexed();
    geo.translate(x, y, z);
    const n = geo.attributes.position.count;
    geo.setAttribute('limb', new THREE.BufferAttribute(new Float32Array(n).fill(limb), 1));
    geo.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(n).fill(tint), 1));
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set([col.r, col.g, col.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    geo.deleteAttribute('uv');
    parts.push(geo);
  };
  for (const [s, limb] of [[-1, 1], [1, 2]] as const) {
    add(new THREE.BoxGeometry(0.15, 0.86, 0.17), s * 0.095, 0.47, 0, limb, 2);
    add(new THREE.BoxGeometry(0.15, 0.08, 0.27), s * 0.095, 0.04, -0.04, limb, 0);
  }
  add(new THREE.BoxGeometry(0.4, 0.6, 0.23), 0, 1.2, 0, 0, 1);
  add(new THREE.BoxGeometry(0.42, 0.14, 0.25), 0, 0.95, 0, 0, 2); // hips
  for (const [s, limb] of [[-1, 3], [1, 4]] as const) {
    add(new THREE.BoxGeometry(0.1, 0.5, 0.12), s * 0.26, 1.22, 0, limb, 1);
    add(new THREE.BoxGeometry(0.08, 0.14, 0.09), s * 0.26, 0.9, 0, limb, 3);
  }
  add(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 6), 0, 1.54, 0, 0, 3);
  add(new THREE.SphereGeometry(0.11, 10, 8), 0, 1.66, 0, 0, 3);
  const hair = new THREE.SphereGeometry(0.118, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
  add(hair, 0, 1.675, 0.01, 0, 0, new THREE.Color(0.05, 0.035, 0.025));
  return mergeGeometries(parts)!;
}

export class Pedestrians {
  private mesh: THREE.InstancedMesh;
  private walkers: Walker[] = [];
  private paths: Path[] = [];
  private J = new Junctions();
  private cache = new WeakMap<object, Path>();
  private version = -1;
  private aPhase: THREE.InstancedBufferAttribute;
  private aShirt: THREE.InstancedBufferAttribute;
  private aPants: THREE.InstancedBufferAttribute;
  private aSkin: THREE.InstancedBufferAttribute;
  private view = { fx: 0, fz: -1 };
  private last = { x: Infinity, z: 0 };
  private warm = 0; // seconds of "fill the area now" after the start or a jump across the map
  static readonly MAX = 220;
  target = 90;

  constructor(scene: THREE.Scene, private streamer: ChunkStreamer) {
    const geo = personGeometry();
    const N = Pedestrians.MAX;
    this.aPhase = new THREE.InstancedBufferAttribute(new Float32Array(N), 1);
    this.aShirt = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.aPants = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.aSkin = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    geo.setAttribute('aPhase', this.aPhase);
    geo.setAttribute('aShirt', this.aShirt);
    geo.setAttribute('aPants', this.aPants);
    geo.setAttribute('aSkin', this.aSkin);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
attribute float limb; attribute float tint; attribute float aPhase;
attribute vec3 aShirt; attribute vec3 aPants; attribute vec3 aSkin;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
if (limb > 0.5) {
  // swing legs from the hip and arms from the shoulder, opposite to each other
  float pivot = limb < 2.5 ? 0.92 : 1.46;
  float sgn = (limb == 1.0 || limb == 4.0) ? 1.0 : -1.0;
  float a = sin(aPhase) * sgn * (limb < 2.5 ? 0.5 : 0.4);
  vec3 q = transformed - vec3(0.0, pivot, 0.0);
  transformed = vec3(q.x, q.y * cos(a) - q.z * sin(a), q.y * sin(a) + q.z * cos(a)) + vec3(0.0, pivot, 0.0);
}`)
        .replace('#include <color_vertex>', `#include <color_vertex>
if (tint > 2.5) vColor.rgb = aSkin; else if (tint > 1.5) vColor.rgb = aPants; else if (tint > 0.5) vColor.rgb = aShirt;`);
    };
    this.mesh = new THREE.InstancedMesh(geo, mat, N);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }

  set visible(v: boolean) { this.mesh.visible = v; }

  private rebuild() {
    this.paths = [];
    this.J = new Junctions();
    for (const c of this.streamer.loaded.values()) for (const r of c.roads) {
      if (r.c < 2 || r.c > 5) continue;
      let p = this.cache.get(r);
      if (!p) this.cache.set(r, (p = makePath(r.p, r.c)));
      if (p.total > 8) { this.paths.push(p); this.J.add(p); }
    }
    const live = new Set(this.paths);
    this.walkers = this.walkers.filter((w) => live.has(w.path));
  }

  private sidewalk(c: number) {
    // keep to the open middle of the sidewalk, clear of lamps/trees at the kerb and shop fronts
    return ROAD_WIDTH[c] / 2 + (c <= 3 ? 3.1 : 1.7);
  }

  private spawn(px: number, pz: number) {
    if (!this.paths.length) return;
    for (let tries = 0; tries < 10; tries++) {
      const path = this.paths[(Math.random() * this.paths.length) | 0];
      if (path.c === 5 && Math.random() < 0.5) continue; // busier on main streets
      const d = Math.random() * path.total;
      const q = at(path, d);
      const dist = Math.hypot(q.x - px, q.z - pz);
      if (dist < (this.warm > 0 ? 8 : 35) || dist > 170) continue;
      const facing = ((q.x - px) * this.view.fx + (q.z - pz) * this.view.fz) / dist;
      if (this.warm <= 0 && facing > -0.1 && dist < 120) continue; // appear out of sight
      const side: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const off = this.sidewalk(path.c) + (Math.random() - 0.5) * 0.8;
      this.walkers.push({
        path, d, dir: Math.random() < 0.5 ? 1 : -1, side, off, speed: 1.1 + Math.random() * 0.55,
        x: q.x - q.dz * off * side, z: q.z + q.dx * off * side, yaw: 0, phase: Math.random() * 6.28, dodge: 0,
        scale: 0.9 + Math.random() * 0.17, shirt: rand(SHIRTS), pants: rand(PANTS), skin: rand(SKIN),
      });
      return;
    }
  }

  update(dt: number, px: number, pz: number, carVx: number, carVz: number, level: number, camFx: number, camFz: number) {
    if (this.streamer.version !== this.version) { this.version = this.streamer.version; this.rebuild(); }
    const fl = Math.hypot(camFx, camFz) || 1;
    this.view.fx = camFx / fl; this.view.fz = camFz / fl;
    this.target = [30, 80, 140][level] ?? 80;
    this.walkers = this.walkers.filter((w) => {
      const dx = w.x - px, dz = w.z - pz, d = Math.hypot(dx, dz);
      return d < 200 || (d < 320 && (dx * this.view.fx + dz * this.view.fz) / d > 0.3);
    });
    if (Math.hypot(px - this.last.x, pz - this.last.z) > 150) this.warm = 2;
    this.last.x = px; this.last.z = pz;
    this.warm -= Math.max(dt, 0.016);
    for (let i = 0; i < (this.warm > 0 ? 40 : 4) && this.walkers.length < Math.min(this.target, Pedestrians.MAX); i++) this.spawn(px, pz);
    const carSpeed = Math.hypot(carVx, carVz);
    let n = 0;
    for (const w of this.walkers) {
      w.d += w.speed * dt * w.dir;
      if (w.d < 0 || w.d > w.path.total) {
        // carry on along a connected street, or turn back
        const atEnd = w.d > w.path.total, m = w.path.p.length;
        const ex = atEnd ? w.path.p[m - 2] : w.path.p[0], ez = atEnd ? w.path.p[m - 1] : w.path.p[1];
        const opts = this.J.next(ex, ez, w.path).filter((o) => o.path.c >= 2 && o.path.c <= 5);
        if (opts.length && Math.random() < 0.75) {
          const o = opts[(Math.random() * opts.length) | 0];
          w.path = o.path;
          w.dir = o.end === 0 ? 1 : -1;
          w.d = o.end === 0 ? 0.01 : o.path.total - 0.01;
          w.off = this.sidewalk(o.path.c) + (Math.random() - 0.5) * 0.8;
        } else {
          w.dir = (w.dir * -1) as 1 | -1;
          w.d = THREE.MathUtils.clamp(w.d, 0, w.path.total);
        }
      }
      const q = at(w.path, w.d);
      // a car coming at them: hop out of the way, away from the road
      const rx = w.x - px, rz = w.z - pz, rd = Math.hypot(rx, rz);
      let want = 0;
      if (rd < 9 && carSpeed > 2 && (rx * carVx + rz * carVz) / (rd * carSpeed) > 0.4) want = 2.6;
      w.dodge += (want - w.dodge) * Math.min(1, dt * (want > w.dodge ? 6 : 0.8));
      const off = w.off + w.dodge;
      const tx = q.x - q.dz * off * w.side, tz = q.z + q.dx * off * w.side;
      // ease towards the target so turns onto the next street don't jump
      const k = Math.min(1, dt * 5);
      const mx = (tx - w.x) * k, mz = (tz - w.z) * k;
      w.x += mx; w.z += mz;
      const moveYaw = Math.atan2(-q.dx * w.dir, -q.dz * w.dir);
      let dy = moveYaw - w.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      w.yaw += dy * Math.min(1, dt * 6);
      w.phase += (w.speed * dt) / 0.42 * (1 + w.dodge * 0.4);
      tmp.position.set(w.x, 0, w.z);
      tmp.rotation.set(0, w.yaw, 0);
      tmp.scale.setScalar(w.scale);
      tmp.updateMatrix();
      this.mesh.setMatrixAt(n, tmp.matrix);
      this.aPhase.setX(n, w.phase);
      this.aShirt.setXYZ(n, w.shirt.r, w.shirt.g, w.shirt.b);
      this.aPants.setXYZ(n, w.pants.r, w.pants.g, w.pants.b);
      this.aSkin.setXYZ(n, w.skin.r, w.skin.g, w.skin.b);
      if (++n >= Pedestrians.MAX) break;
    }
    this.mesh.count = n;
    for (const a of [this.mesh.instanceMatrix, this.aPhase, this.aShirt, this.aPants, this.aSkin]) a.needsUpdate = true;
  }
}
