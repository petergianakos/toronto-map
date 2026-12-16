// Web Worker: fetches a chunk file and builds all of its geometry off the main thread.
import earcut from 'earcut';
import { CHUNK_SIZE } from './projection';
import type { BuiltChunk, ChunkData, GeomArrays } from './chunk-types';
import { COLLISION_CELL, WATER_RES, cellKey } from './chunk-types';
import {
  BUILDING_COLORS, TOWER_COLORS, ROOF_TINT, ROAD_WIDTH, ROAD_COLOR, LINE_WHITE, LINE_YELLOW,
  GREEN_COLOR, WATER_COLOR, RAIL_COLOR, type RGB,
} from './palette';

// palette is sRGB; GPU vertex colours are linear
const LIN = new Uint8Array(256).map((_, i) => {
  const c = i / 255;
  return Math.round((c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 255);
});

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  withNormals: boolean;
  constructor(withNormals: boolean) { this.withNormals = withNormals; }
  get vcount() { return this.pos.length / 3; }
  vert(x: number, y: number, z: number, c: RGB, nx = 0, ny = 1, nz = 0) {
    this.pos.push(x, y, z);
    if (this.withNormals) this.nor.push(nx, ny, nz);
    this.col.push(LIN[c[0] | 0], LIN[c[1] | 0], LIN[c[2] | 0]);
  }
  out(): GeomArrays {
    return {
      position: new Float32Array(this.pos),
      normal: this.withNormals ? new Float32Array(this.nor) : undefined,
      color: new Uint8Array(this.col),
      index: new Uint32Array(this.idx),
    };
  }
}

function decode(a: number[], start: number, ox: number, oz: number): number[] {
  const out: number[] = [];
  let x = 0, z = 0;
  for (let i = start; i + 1 < a.length; i += 2) {
    x += a[i]; z += a[i + 1];
    out.push(ox + x / 10, oz + z / 10);
  }
  return out;
}

const hash = (x: number, z: number) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const shade = (c: RGB, f: number): RGB => [Math.min(255, c[0] * f), Math.min(255, c[1] * f), Math.min(255, c[2] * f)];

function ringArea(r: number[]) {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += (r[j * 2] - r[i * 2]) * (r[j * 2 + 1] + r[i * 2 + 1]);
  return a / 2; // > 0 when clockwise seen from above (x east, z south)
}

// ---------------- buildings ----------------
function buildBuildings(data: ChunkData, ox: number, oz: number, edges: number[]) {
  const items = data.b.map((b) => {
    const ring = decode(b, 2, ox, oz);
    const area = Math.abs(ringArea(ring));
    return { h: b[0] / 10, t: b[1], ring, area, big: b[0] / 10 >= 18 || area > 900 };
  });
  // big buildings first, so the cheap distant version is just a shorter draw range
  items.sort((a, b) => Number(b.big) - Number(a.big));
  const B = new Builder(true);
  let lodCount = -1;
  for (const it of items) {
    if (!it.big && lodCount < 0) lodCount = B.idx.length;
    let ring = it.ring;
    if (ringArea(ring) < 0) {
      const r: number[] = [];
      for (let i = ring.length - 2; i >= 0; i -= 2) r.push(ring[i], ring[i + 1]);
      ring = r;
    }
    const n = ring.length / 2;
    const rnd = hash(ring[0], ring[1]);
    const pal = it.h >= 30 && (it.t === 1 || it.t === 4) ? TOWER_COLORS : BUILDING_COLORS[it.t] ?? BUILDING_COLORS[4];
    const base = shade(pal[Math.floor(rnd * pal.length) % pal.length], 0.92 + hash(ring[1], ring[0]) * 0.16);
    const h = it.h;
    // walls (each wall its own quad, so it is flat shaded)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = ring[i * 2], z0 = ring[i * 2 + 1], x1 = ring[j * 2], z1 = ring[j * 2 + 1];
      const dx = x1 - x0, dz = z1 - z0;
      const len = Math.hypot(dx, dz) || 1;
      // ring is clockwise from above -> outward normal is (-dz, dx)
      const nx = -dz / len, nz = dx / len;
      const v = B.vcount;
      B.vert(x0, 0, z0, base, nx, 0, nz);
      B.vert(x1, 0, z1, base, nx, 0, nz);
      B.vert(x1, h, z1, base, nx, 0, nz);
      B.vert(x0, h, z0, base, nx, 0, nz);
      B.idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
      edges.push(x0, z0, x1, z1);
    }
    // flat roof
    const tri = earcut(ring);
    const roof = shade(base, ROOF_TINT);
    const v0 = B.vcount;
    for (let i = 0; i < n; i++) B.vert(ring[i * 2], h, ring[i * 2 + 1], roof, 0, 1, 0);
    for (let i = 0; i < tri.length; i += 3) B.idx.push(v0 + tri[i], v0 + tri[i + 2], v0 + tri[i + 1]);
  }
  if (lodCount < 0) lodCount = B.idx.length;
  return { geom: B.out(), lodCount };
}

// ---------------- flat layers ----------------
function polygon(B: Builder, rings: number[][], y: number, c: RGB, ox: number, oz: number) {
  const flat: number[] = [];
  const holes: number[] = [];
  rings.forEach((r, i) => {
    if (i > 0) holes.push(flat.length / 2);
    flat.push(...decode(r, 0, ox, oz));
  });
  const tri = earcut(flat, holes.length ? holes : undefined);
  const v0 = B.vcount;
  for (let i = 0; i < flat.length; i += 2) B.vert(flat[i], y, flat[i + 1], c);
  for (let i = 0; i < tri.length; i += 3) B.idx.push(v0 + tri[i], v0 + tri[i + 2], v0 + tri[i + 1]);
  return flat;
}

function ribbon(B: Builder, pts: number[], w: number, y: number, c: RGB, offset = 0) {
  const n = pts.length / 2;
  if (n < 2) return;
  const v0 = B.vcount;
  for (let i = 0; i < n; i++) {
    const p = Math.max(0, i - 1), q = Math.min(n - 1, i + 1);
    let ax = pts[i * 2] - pts[p * 2], az = pts[i * 2 + 1] - pts[p * 2 + 1];
    let bx = pts[q * 2] - pts[i * 2], bz = pts[q * 2 + 1] - pts[i * 2 + 1];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    ax /= la; az /= la; bx /= lb; bz /= lb;
    if (i === 0) { ax = bx; az = bz; }
    if (i === n - 1) { bx = ax; bz = az; }
    let tx = ax + bx, tz = az + bz;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    const cos = Math.max(0.5, tx * bx + tz * bz);
    const nx = -tz / cos, nz = tx / cos;
    const x = pts[i * 2], z = pts[i * 2 + 1];
    const l = offset + w / 2, r = offset - w / 2;
    B.vert(x + nx * l, y, z + nz * l, c);
    B.vert(x + nx * r, y, z + nz * r, c);
    if (i > 0) {
      const a = v0 + (i - 1) * 2;
      B.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
}

function dashes(B: Builder, pts: number[], w: number, y: number, c: RGB, dash: number, gap: number, offset = 0) {
  let carry = 0; // distance into the current dash/gap pattern
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.01) continue;
    const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
    const ox = -dz * offset, oz = dx * offset;
    let s = -carry;
    while (s < len) {
      const a = Math.max(0, s), b = Math.min(len, s + dash);
      if (b > a + 0.2) {
        ribbon(B, [x0 + dx * a + ox, z0 + dz * a + oz, x0 + dx * b + ox, z0 + dz * b + oz], w, y, c);
      }
      s += dash + gap;
    }
    carry = len - (s - dash - gap);
    carry = ((carry % (dash + gap)) + dash + gap) % (dash + gap);
  }
}

function buildFlat(data: ChunkData, ox: number, oz: number) {
  const B = new Builder(false);
  const waterPolys: number[][] = [];
  // painter's order: green, water, rails, roads (small first), markings
  const greens = data.g.slice().sort((a, b) => [3, 2, 4, 0, 1].indexOf(a[0] as number) - [3, 2, 4, 0, 1].indexOf(b[0] as number));
  for (const g of greens) polygon(B, g.slice(1) as number[][], 0, GREEN_COLOR[g[0] as number] ?? GREEN_COLOR[0], ox, oz);
  for (const w of data.w) {
    polygon(B, w, 0, WATER_COLOR, ox, oz);
    waterPolys.push(...w.map((r) => decode(r, 0, ox, oz)));
  }
  const roads = data.r.map((r) => ({ c: r[0], p: decode(r, 1, ox, oz) }));
  for (const l of data.l) ribbon(B, decode(l, 1, ox, oz), l[0] === 2 ? 1.6 : 4, 0, RAIL_COLOR[l[0]]);
  const order = [8, 6, 5, 7, 4, 3, 2, 1, 0];
  roads.sort((a, b) => order.indexOf(a.c) - order.indexOf(b.c));
  // kerbs (slightly wider, lighter) under the major roads
  for (const r of roads) if (r.c <= 4) ribbon(B, r.p, ROAD_WIDTH[r.c] + 1.6, 0, [150, 146, 136]);
  for (const r of roads) ribbon(B, r.p, ROAD_WIDTH[r.c], 0, ROAD_COLOR[r.c]);
  const lodCount = B.idx.length;
  for (const r of roads) {
    const w = ROAD_WIDTH[r.c];
    if (r.c <= 1) {
      dashes(B, r.p, 0.25, 0, LINE_WHITE, 3, 9, w / 4);
      dashes(B, r.p, 0.25, 0, LINE_WHITE, 3, 9, -w / 4);
    } else if (r.c <= 4) {
      ribbon(B, r.p, 0.18, 0, LINE_YELLOW, 0.2);
      ribbon(B, r.p, 0.18, 0, LINE_YELLOW, -0.2);
      if (r.c <= 3) {
        dashes(B, r.p, 0.18, 0, LINE_WHITE, 3, 7, w / 4);
        dashes(B, r.p, 0.18, 0, LINE_WHITE, 3, 7, -w / 4);
      }
    } else if (r.c === 5) dashes(B, r.p, 0.15, 0, LINE_YELLOW, 2.5, 6);
  }
  return { geom: B.out(), lodCount, roads, waterPolys };
}

// ---------------- driveability + collision ----------------
function waterMask(polys: number[][], roads: { c: number; p: number[] }[], ox: number, oz: number) {
  const N = WATER_RES, cell = CHUNK_SIZE / N;
  const mask = new Uint8Array(N * N);
  // even-odd scanline fill across all rings (holes = islands cancel out)
  for (let row = 0; row < N; row++) {
    const z = oz + (row + 0.5) * cell;
    const xs: number[] = [];
    for (const r of polys) {
      const n = r.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const zi = r[i * 2 + 1], zj = r[j * 2 + 1];
        if ((zi > z) !== (zj > z)) xs.push(r[i * 2] + ((z - zi) / (zj - zi)) * (r[j * 2] - r[i * 2]));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - ox) / cell - 0.5)), c1 = Math.min(N - 1, Math.floor((xs[k + 1] - ox) / cell - 0.5));
      for (let c = c0; c <= c1; c++) mask[row * N + c] = 1;
    }
  }
  // roads (bridges, piers) stay drivable
  for (const r of roads) {
    if (r.c === 8) continue;
    const rad = ROAD_WIDTH[r.c] / 2 + cell;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const len = Math.hypot(r.p[i + 2] - r.p[i], r.p[i + 3] - r.p[i + 1]);
      const steps = Math.ceil(len / (cell * 0.5));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = r.p[i] + (r.p[i + 2] - r.p[i]) * t - ox, z = r.p[i + 1] + (r.p[i + 3] - r.p[i + 1]) * t - oz;
        const rc = Math.ceil(rad / cell);
        const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
        for (let dz = -rc; dz <= rc; dz++) for (let dx = -rc; dx <= rc; dx++) {
          const gx = cx + dx, gz = cz + dz;
          if (gx < 0 || gz < 0 || gx >= N || gz >= N) continue;
          if ((dx * cell) ** 2 + (dz * cell) ** 2 <= rad * rad) mask[gz * N + gx] = 0;
        }
      }
    }
  }
  return mask;
}

function collisionGrid(edges: number[]) {
  const cells = new Map<number, number[]>();
  const C = COLLISION_CELL;
  for (let i = 0; i < edges.length; i += 4) {
    const x0 = edges[i], z0 = edges[i + 1], x1 = edges[i + 2], z1 = edges[i + 3];
    const gx0 = Math.floor(Math.min(x0, x1) / C), gx1 = Math.floor(Math.max(x0, x1) / C);
    const gz0 = Math.floor(Math.min(z0, z1) / C), gz1 = Math.floor(Math.max(z0, z1) / C);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const k = cellKey(gx, gz);
      let a = cells.get(k);
      if (!a) cells.set(k, (a = []));
      a.push(x0, z0, x1, z1);
    }
  }
  const keys = new Int32Array(cells.size);
  const starts = new Uint32Array(cells.size + 1);
  const all: number[] = [];
  let i = 0;
  for (const [k, a] of cells) {
    keys[i] = k;
    starts[i] = all.length;
    for (const v of a) all.push(v);
    i++;
  }
  starts[i] = all.length;
  return { keys, starts, edges: new Float32Array(all) };
}

self.onmessage = async (ev: MessageEvent<{ key: string; url: string }>) => {
  const { key, url } = ev.data;
  const [cx, cz] = key.split('_').map(Number);
  const ox = cx * CHUNK_SIZE, oz = cz * CHUNK_SIZE;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const data = JSON.parse(text) as ChunkData;
    const edges: number[] = [];
    const b = buildBuildings(data, ox, oz, edges);
    const f = buildFlat(data, ox, oz);
    const grid = collisionGrid(edges);
    const water = waterMask(f.waterPolys, f.roads, ox, oz);
    const roads = f.roads.filter((r) => r.c !== 8).map((r) => ({ c: r.c, p: new Float32Array(r.p) }));
    const out: BuiltChunk = {
      key, ok: true, bytes: text.length,
      buildings: b.geom, buildingsLodCount: b.lodCount,
      flat: f.geom, flatLodCount: f.lodCount,
      cellKeys: grid.keys, cellStarts: grid.starts, cellEdges: grid.edges,
      water, roads,
    };
    const transfer: Transferable[] = [
      out.buildings.position.buffer, out.buildings.normal!.buffer, out.buildings.color.buffer, out.buildings.index.buffer,
      out.flat.position.buffer, out.flat.color.buffer, out.flat.index.buffer,
      grid.keys.buffer, grid.starts.buffer, grid.edges.buffer, water.buffer, ...roads.map((r) => r.p.buffer),
    ];
    (self as unknown as Worker).postMessage(out, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({ key, ok: false, error: String(err) });
  }
};
