// Traffic: cars driving the real street network around the player (right-hand lanes, following each
// other, stopping for the player), plus TTC streetcars running on the real streetcar tracks.
// Everything is drawn with a few instanced meshes.
import * as THREE from 'three';
import { trafficCarGeometry, streetcarSectionGeometry } from '../player/car-model';
import { ROAD_WIDTH } from './palette';
import type { ChunkStreamer } from './streaming';

export interface Path { p: Float32Array; c: number; len: number[]; total: number }
interface Agent {
  path: Path; d: number; dir: 1 | -1; speed: number; max: number;
  x: number; z: number; yaw: number; lane: number; kind: number; color: THREE.Color; wait: number;
  // knocked about by the player: offset from the lane, its speed, and a spin
  kx: number; kz: number; kvx: number; kvz: number; ky: number; kw: number;
  honk: number; // seconds until it may honk again
  honkDue: number; // > 0: honk when this counts down to zero (after being hit)
  blocked: number; // how long the player has been in its way
}

export interface TrafficEvent { kind: 'honk' | 'crash'; x: number; z: number; power: number; pitch: number }

const CAR_SPEED = [27, 22, 16, 14, 13, 11, 6, 14]; // m/s by road class
export const PAINT = [0x1d1f24, 0xe8e8e6, 0x8e9196, 0x5a5e63, 0x14284f, 0x6b0f12, 0x2f4a2c, 0xc9b28a, 0x9a9da1, 0x0e0e10, 0xd7d9db, 0x3c4b63].map((c) => new THREE.Color(c));
const tmp = new THREE.Object3D();

export function makePath(p: Float32Array, c: number): Path {
  const len: number[] = [0];
  for (let i = 2; i < p.length; i += 2) len.push(len[len.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
  return { p, c, len, total: len[len.length - 1] };
}
/** Point and direction at distance d along a path. */
export function at(path: Path, d: number) {
  const { p, len } = path;
  let i = 1;
  while (i < len.length - 1 && len[i] < d) i++;
  const t = (d - len[i - 1]) / Math.max(1e-6, len[i] - len[i - 1]);
  const ax = p[(i - 1) * 2], az = p[(i - 1) * 2 + 1], bx = p[i * 2], bz = p[i * 2 + 1];
  const l = Math.hypot(bx - ax, bz - az) || 1;
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / l, dz: (bz - az) / l };
}

/** Endpoint index: which paths start or end near each point, so agents can turn onto the next street. */
export class Junctions {
  private map = new Map<number, { path: Path; end: 0 | 1 }[]>();
  private key(x: number, z: number) { return Math.round(x / 2) * 100003 + Math.round(z / 2); }
  add(path: Path) {
    const n = path.p.length;
    for (const [end, x, z] of [[0, path.p[0], path.p[1]], [1, path.p[n - 2], path.p[n - 1]]] as const) {
      const k = this.key(x, z);
      let a = this.map.get(k);
      if (!a) this.map.set(k, (a = []));
      a.push({ path, end });
    }
  }
  next(x: number, z: number, from: Path) {
    const k = this.key(x, z);
    const opts: { path: Path; end: 0 | 1 }[] = [];
    for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) {
      for (const o of this.map.get(k + dx * 100003 + dz) ?? []) if (o.path !== from) opts.push(o);
    }
    return opts;
  }
}

export class Traffic {
  readonly group = new THREE.Group();
  private cars: THREE.InstancedMesh[];
  private trams: THREE.InstancedMesh;
  private agents: Agent[] = [];
  private streetcars: Agent[] = [];
  private roadPaths: Path[] = [];
  private tramPaths: Path[] = [];
  private roadJ = new Junctions();
  private tramJ = new Junctions();
  private version = -1;
  target = 30;
  /** Honks and crashes for the sound system to play (drained each frame). */
  events: TrafficEvent[] = [];
  // the same street keeps the same Path object while its chunk stays loaded, so cars on it survive rebuilds
  private pathCache = new WeakMap<object, Path>();
  private view = { fx: 0, fz: -1 };
  private last = { x: Infinity, z: 0 };
  private warm = 0;

  constructor(scene: THREE.Scene, private streamer: ChunkStreamer) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.3, envMapIntensity: 0.8 });
    this.cars = [0, 1, 2].map((k) => {
      const m = new THREE.InstancedMesh(trafficCarGeometry(k), mat, 80);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(80 * 3), 3);
      return m;
    });
    this.trams = new THREE.InstancedMesh(streetcarSectionGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.2 }), 30);
    for (const m of [...this.cars, this.trams]) {
      m.count = 0;
      m.castShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
    }
    scene.add(this.group);
  }

  set visible(v: boolean) { this.group.visible = v; }

  private rebuildNetwork() {
    this.roadPaths = [];
    this.tramPaths = [];
    this.roadJ = new Junctions();
    this.tramJ = new Junctions();
    for (const c of this.streamer.loaded.values()) {
      for (const r of c.roads) if (r.c <= 5 || r.c === 7) {
        let path = this.pathCache.get(r);
        if (!path) this.pathCache.set(r, (path = makePath(r.p, r.c)));
        if (path.total > 4) { this.roadPaths.push(path); this.roadJ.add(path); }
      }
      for (const t of c.trams) {
        let path = this.pathCache.get(t);
        if (!path) this.pathCache.set(t, (path = makePath(t, 2)));
        if (path.total > 4) { this.tramPaths.push(path); this.tramJ.add(path); }
      }
    }
    // agents whose street was unloaded disappear
    const live = new Set(this.roadPaths);
    this.agents = this.agents.filter((a) => live.has(a.path));
    const liveT = new Set(this.tramPaths);
    this.streetcars = this.streetcars.filter((a) => liveT.has(a.path));
  }

  private spawn(px: number, pz: number, tram: boolean) {
    const paths = tram ? this.tramPaths : this.roadPaths;
    if (!paths.length) return;
    for (let tries = 0; tries < 12; tries++) {
      // prefer busier roads
      const path = paths[(Math.random() * paths.length) | 0];
      if (!tram && path.c >= 5 && Math.random() < 0.6) continue;
      const d = Math.random() * path.total;
      const q = at(path, d);
      const dist = Math.hypot(q.x - px, q.z - pz);
      if (dist < 60 || dist > (tram ? 650 : 480)) continue;
      // appear only where the player isn't looking (behind the camera, or far off in the haze)
      const facing = ((q.x - px) * this.view.fx + (q.z - pz) * this.view.fz) / dist;
      if (this.warm <= 0 && facing > -0.2 && dist < 380) continue;
      const kind = Math.random() < 0.6 ? 0 : Math.random() < 0.75 ? 1 : 2;
      const a: Agent = {
        path, d, dir: Math.random() < 0.5 ? 1 : -1, speed: 0, max: tram ? 11 : CAR_SPEED[path.c] * (0.85 + Math.random() * 0.25),
        x: q.x, z: q.z, yaw: 0, lane: 0, kind, color: PAINT[(Math.random() * PAINT.length) | 0], wait: 0,
        kx: 0, kz: 0, kvx: 0, kvz: 0, ky: 0, kw: 0, honk: 0, honkDue: 0, blocked: 0,
      };
      a.speed = a.max * 0.7;
      (tram ? this.streetcars : this.agents).push(a);
      return;
    }
  }

  private laneOffset(a: Agent, tram: boolean) {
    if (tram) return 0; // each track is mapped on its own
    const w = ROAD_WIDTH[a.path.c];
    return a.path.c <= 1 ? w / 4 + 0.6 : a.path.c === 5 ? 1.45 : a.path.c === 4 ? 2.1 : Math.max(1.6, w / 4);
  }

  private step(a: Agent, dt: number, tram: boolean, others: Agent[], player: { x: number; z: number; vx: number; vz: number }) {
    const J = tram ? this.tramJ : this.roadJ;
    // look ahead: slow for the car in front (same direction, roughly in our lane) and for the player
    const q = at(a.path, a.d);
    const fx = q.dx * a.dir, fz = q.dz * a.dir;
    let free = 60;
    const check = (x: number, z: number, len: number) => {
      const rx = x - a.x, rz = z - a.z;
      const ahead = rx * fx + rz * fz;
      const side = Math.abs(rx * -fz + rz * fx);
      if (ahead > 0 && ahead < free + len && side < (tram ? 2.2 : 2.6)) free = Math.min(free, ahead - len);
    };
    for (const o of others) if (o !== a) check(o.x, o.z, tram ? 32 : 5.5);
    const freeBefore = free;
    check(player.x, player.z, 5);
    // the player is parked in its way: lose patience and lean on the horn
    const pspeed = Math.hypot(player.vx, player.vz);
    if (free < freeBefore && free < 10 && pspeed < 3) a.blocked += dt; else a.blocked = Math.max(0, a.blocked - dt);
    a.honk = Math.max(0, a.honk - dt);
    if (a.honkDue > 0) {
      a.honkDue -= dt;
      if (a.honkDue <= 0) { a.honkDue = 0; this.honkFrom(a, tram); a.honk = 4; }
    }
    if (a.blocked > 2.2 && a.honk <= 0 && !tram) { this.honkFrom(a, tram); a.honk = 5 + Math.random() * 6; }
    const want = free < 6 ? 0 : Math.min(a.max, (free - 6) * 0.9);
    if (a.wait > 0) { a.wait -= dt; a.speed = Math.max(0, a.speed - 6 * dt); }
    else a.speed += THREE.MathUtils.clamp(want - a.speed, -9 * dt, 3 * dt);
    // streetcars stop every few hundred metres, like at a stop
    if (tram && Math.random() < dt / 35) a.wait = 8;
    a.d += a.speed * dt * a.dir;
    // reached the end of this street: carry on along a connected one (or turn around at a dead end)
    if (a.d < 0 || a.d > a.path.total) {
      const atEnd = a.d > a.path.total;
      const n = a.path.p.length;
      const ex = atEnd ? a.path.p[n - 2] : a.path.p[0], ez = atEnd ? a.path.p[n - 1] : a.path.p[1];
      const over = atEnd ? a.d - a.path.total : -a.d;
      const opts = J.next(ex, ez, a.path).filter((o) => tram || o.path.c <= 5 || o.path.c === 7);
      if (opts.length) {
        // mostly keep going straight-ish; sometimes turn
        let best = opts[0], bestScore = -Infinity;
        for (const o of opts) {
          const p = o.path.p, m = p.length;
          const dx = o.end === 0 ? p[2] - p[0] : p[m - 4] - p[m - 2], dz = o.end === 0 ? p[3] - p[1] : p[m - 3] - p[m - 1];
          const l = Math.hypot(dx, dz) || 1;
          const score = (dx * fx + dz * fz) / l + Math.random() * 0.9 + (o.path.c <= a.path.c ? 0.15 : 0);
          if (score > bestScore) { bestScore = score; best = o; }
        }
        a.path = best.path;
        a.dir = best.end === 0 ? 1 : -1;
        a.d = best.end === 0 ? over : best.path.total - over;
        if (!tram) a.max = CAR_SPEED[a.path.c] * (0.85 + Math.random() * 0.25);
      } else {
        a.dir = (a.dir * -1) as 1 | -1;
        a.d = atEnd ? a.path.total : 0;
      }
    }
    // knocked: slide and spin to a stop, sit there a moment, then ease back into the lane
    if (a.kvx || a.kvz || a.kx || a.kz || a.ky) {
      a.kx += a.kvx * dt; a.kz += a.kvz * dt; a.ky += a.kw * dt;
      const f = Math.exp(-2.6 * dt);
      a.kvx *= f; a.kvz *= f; a.kw *= Math.exp(-3 * dt);
      const moving = Math.hypot(a.kvx, a.kvz) > 0.3;
      if (moving) a.wait = Math.max(a.wait, 2);
      else if (a.wait <= 0) {
        const back = Math.exp(-0.9 * dt);
        a.kx *= back; a.kz *= back; a.ky *= back;
        if (Math.abs(a.kx) + Math.abs(a.kz) < 0.05 && Math.abs(a.ky) < 0.01) a.kx = a.kz = a.kvx = a.kvz = a.ky = a.kw = 0;
      }
    }
    const p = at(a.path, THREE.MathUtils.clamp(a.d, 0, a.path.total));
    const dx = p.dx * a.dir, dz = p.dz * a.dir;
    const off = this.laneOffset(a, tram);
    a.x = p.x - dz * off + a.kx;
    a.z = p.z + dx * off + a.kz;
    const yaw = Math.atan2(-dx, -dz);
    let dy = yaw - a.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    a.yaw += dy * Math.min(1, dt * 6);
  }

  frozen = false;
  update(dt: number, px: number, pz: number, vx: number, vz: number, level: number, camFx = 0, camFz = -1) {
    const fl = Math.hypot(camFx, camFz) || 1;
    this.view.fx = camFx / fl; this.view.fz = camFz / fl;
    if (this.frozen) dt = 0;
    if (this.streamer.version !== this.version) {
      this.version = this.streamer.version;
      this.rebuildNetwork();
    }
    this.target = [12, 28, 45][level] ?? 28;
    // keep the population up; drop agents only once they're far away and out of view
    const keep = (a: Agent, far: number) => {
      const dx = a.x - px, dz = a.z - pz, d = Math.hypot(dx, dz);
      return d < far || (d < far * 1.8 && (dx * this.view.fx + dz * this.view.fz) / d > 0.3);
    };
    this.agents = this.agents.filter((a) => keep(a, 560));
    this.streetcars = this.streetcars.filter((a) => keep(a, 750));
    if (Math.hypot(px - this.last.x, pz - this.last.z) > 150) this.warm = 2;
    this.last.x = px; this.last.z = pz;
    this.warm -= Math.max(dt, 0.016);
    for (let i = 0; i < (this.warm > 0 ? 30 : 3) && this.agents.length < this.target; i++) this.spawn(px, pz, false);
    if (this.streetcars.length < 5) this.spawn(px, pz, true);
    const player = { x: px, z: pz, vx, vz };
    for (const a of this.agents) this.step(a, dt, false, this.agents, player);
    for (const a of this.streetcars) this.step(a, dt, true, this.streetcars, player);

    const counts = [0, 0, 0];
    for (const a of this.agents) {
      const m = this.cars[a.kind];
      tmp.position.set(a.x, 0, a.z);
      tmp.rotation.set(0, a.yaw + a.ky, 0);
      tmp.scale.set(1, 1, 1);
      tmp.updateMatrix();
      m.setMatrixAt(counts[a.kind], tmp.matrix);
      m.setColorAt(counts[a.kind]++, a.color);
    }
    this.cars.forEach((m, k) => {
      m.count = counts[k];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
    // streetcars: three 10 m sections following the track behind the lead section
    let n = 0;
    for (const a of this.streetcars) {
      for (let s = 0; s < 3 && n < 30; s++) {
        const d = THREE.MathUtils.clamp(a.d - a.dir * (s * 10.3 + 5), 0, a.path.total);
        const p = at(a.path, d);
        tmp.position.set(p.x, 0, p.z);
        tmp.rotation.set(0, Math.atan2(-p.dx * a.dir, -p.dz * a.dir), 0);
        tmp.updateMatrix();
        this.trams.setMatrixAt(n++, tmp.matrix);
      }
    }
    this.trams.count = n;
    this.trams.instanceMatrix.needsUpdate = true;
  }

  private honkFrom(a: Agent, tram: boolean) {
    // each car has its own horn pitch (a little hash of its colour)
    const pitch = tram ? 0.55 : 0.85 + ((a.color.r * 7 + a.color.g * 13) % 1) * 0.4;
    this.events.push({ kind: 'honk', x: a.x, z: a.z, power: tram ? 1.2 : 0.7 + Math.random() * 0.4, pitch });
  }

  /** Push a circle (the player's car) out of any traffic it overlaps, and knock that car about.
   * `vx, vz` = the player's velocity. Returns the push for the player, or null. */
  collide(x: number, z: number, r: number, vx = 0, vz = 0, mass = 1) {
    for (const a of this.agents) {
      const dx = x - a.x, dz = z - a.z;
      const d = Math.hypot(dx, dz);
      if (d < r + 1.6 && d > 1e-3) {
        const nx = dx / d, nz = dz / d;
        // closing speed along the contact line (player into the car, minus the car's own motion)
        const into = -(vx * nx + vz * nz);
        a.wait = Math.max(a.wait, 2.5);
        a.blocked = 0;
        if (into > 1.5) {
          // the car takes most of the hit: shoved away, a bit of the player's sideways motion, and a spin
          const push = into * 0.85 * mass; // a heavy truck sends cars flying
          a.kvx += -nx * push + vx * 0.15;
          a.kvz += -nz * push + vz * 0.15;
          const side = Math.sign(vx * -nz + vz * nx) || 1;
          a.kw += side * Math.min(3.5, into * 0.12);
          a.speed = 0;
          this.events.push({ kind: 'crash', x: a.x, z: a.z, power: into, pitch: 1 });
          if (a.honk <= 0 && a.honkDue <= 0) a.honkDue = 0.5 + Math.random() * 0.4; // the other driver honks once they recover
        }
        return { nx, nz, depth: r + 1.6 - d, heavy: false, into };
      }
    }
    for (const a of this.streetcars) {
      // a streetcar is long: test against its centreline. It's far heavier: it doesn't budge.
      const fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
      for (let s = 0; s < 4; s++) {
        const cx = a.x - fx * s * 9 * 1, cz = a.z - fz * s * 9;
        const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
        if (d < r + 1.6 && d > 1e-3) {
          const nx = dx / d, nz = dz / d, into = -(vx * nx + vz * nz);
          a.wait = 3;
          if (into > 1.5) {
            this.events.push({ kind: 'crash', x: cx, z: cz, power: into * 1.2, pitch: 0.7 });
            if (a.honk <= 0 && a.honkDue <= 0) a.honkDue = 0.4;
          }
          return { nx, nz, depth: r + 1.6 - d, heavy: true, into };
        }
      }
    }
    return null;
  }
}
