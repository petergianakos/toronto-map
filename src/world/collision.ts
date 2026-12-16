// Uniform grid of building wall edges, plus a coarse "water" mask per chunk.
import { CHUNK_SIZE, chunkKey } from './projection';
import { COLLISION_CELL, WATER_RES, cellKey } from './chunk-types';

interface ChunkCollision {
  cells: Map<number, Float32Array>;
  water: Uint8Array;
}

const chunks = new Map<string, ChunkCollision>();
const statics = new Map<number, number[]>(); // landmark walls

export function addChunkCollision(key: string, keys: Int32Array, starts: Uint32Array, edges: Float32Array, water: Uint8Array) {
  const cells = new Map<number, Float32Array>();
  for (let i = 0; i < keys.length; i++) cells.set(keys[i], edges.subarray(starts[i], starts[i + 1]));
  chunks.set(key, { cells, water });
}

export function removeChunkCollision(key: string) {
  chunks.delete(key);
}

export function addStaticEdges(edges: number[]) {
  const C = COLLISION_CELL;
  for (let i = 0; i < edges.length; i += 4) {
    const [x0, z0, x1, z1] = edges.slice(i, i + 4);
    for (let gx = Math.floor(Math.min(x0, x1) / C); gx <= Math.floor(Math.max(x0, x1) / C); gx++)
      for (let gz = Math.floor(Math.min(z0, z1) / C); gz <= Math.floor(Math.max(z0, z1) / C); gz++) {
        const k = cellKey(gx, gz);
        let a = statics.get(k);
        if (!a) statics.set(k, (a = []));
        a.push(x0, z0, x1, z1);
      }
  }
}

export function isWater(x: number, z: number): boolean {
  const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
  const c = chunks.get(chunkKey(cx, cz));
  if (!c) return false;
  const cell = CHUNK_SIZE / WATER_RES;
  const gx = Math.floor((x - cx * CHUNK_SIZE) / cell), gz = Math.floor((z - cz * CHUNK_SIZE) / cell);
  return c.water[gz * WATER_RES + gx] === 1;
}

export interface Hit { nx: number; nz: number; depth: number }

// Pushes a circle out of any wall it overlaps. Returns the summed push normal (or null).
export function resolveCircle(pos: { x: number; z: number }, radius: number): Hit | null {
  const C = COLLISION_CELL;
  const gx0 = Math.floor((pos.x - radius) / C), gx1 = Math.floor((pos.x + radius) / C);
  const gz0 = Math.floor((pos.z - radius) / C), gz1 = Math.floor((pos.z + radius) / C);
  const ccx = Math.floor(pos.x / CHUNK_SIZE), ccz = Math.floor(pos.z / CHUNK_SIZE);
  let hit: Hit | null = null;
  const test = (e: ArrayLike<number>) => {
    for (let i = 0; i < e.length; i += 4) {
      const x0 = e[i], z0 = e[i + 1], x1 = e[i + 2], z1 = e[i + 3];
      const dx = x1 - x0, dz = z1 - z0;
      const l2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((pos.x - x0) * dx + (pos.z - z0) * dz) / l2));
      const px = x0 + dx * t, pz = z0 + dz * t;
      let ex = pos.x - px, ez = pos.z - pz;
      const d = Math.hypot(ex, ez);
      if (d < radius) {
        if (d < 1e-4) { ex = -dz; ez = dx; } // exactly on the wall: use wall normal
        const el = Math.hypot(ex, ez) || 1;
        const nx = ex / el, nz = ez / el, depth = radius - d;
        pos.x += nx * depth;
        pos.z += nz * depth;
        if (!hit) hit = { nx: 0, nz: 0, depth: 0 };
        hit.nx += nx; hit.nz += nz; hit.depth = Math.max(hit.depth, depth);
      }
    }
  };
  for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
    const k = cellKey(gx, gz);
    // buildings belong to the chunk of their centre, so look in the neighbouring chunks too
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const c = chunks.get(chunkKey(ccx + ox, ccz + oz));
      const e = c?.cells.get(k);
      if (e) test(e);
    }
    const s = statics.get(k);
    if (s) test(s);
  }
  if (hit) {
    const h = hit as Hit;
    const l = Math.hypot(h.nx, h.nz) || 1;
    h.nx /= l; h.nz /= l;
  }
  return hit;
}
