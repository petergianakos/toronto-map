// Web Worker: fetches a chunk file and builds all of its geometry off the main thread.
import earcut from 'earcut';
import { BuildingBuilder, addBuilding } from './building-geom';
import { placeProps } from './props-placement';
import { CHUNK_SIZE } from './projection';
import type { BuiltChunk, ChunkData, GeomArrays } from './chunk-types';
import { COLLISION_CELL, WATER_RES, cellKey } from './chunk-types';
import {
  ROAD_WIDTH, ROAD_COLOR, LINE_WHITE, LINE_YELLOW,
  GREEN_COLOR, WATER_COLOR, RAIL_COLOR, SURF, type RGB,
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
  surf: number[] = [];
  idx: number[] = [];
  /** surface type for the vertices that follow (see SURF in palette.ts) */
  cur = 0;
  withNormals: boolean;
  constructor(withNormals: boolean) { this.withNormals = withNormals; }
  get vcount() { return this.pos.length / 3; }
  vert(x: number, y: number, z: number, c: RGB, nx = 0, ny = 1, nz = 0) {
    this.pos.push(x, y, z);
    if (this.withNormals) this.nor.push(nx, ny, nz);
    this.col.push(LIN[c[0] | 0], LIN[c[1] | 0], LIN[c[2] | 0]);
    this.surf.push(this.cur);
  }
  out(): GeomArrays {
    return {
      position: new Float32Array(this.pos),
      normal: this.withNormals ? new Float32Array(this.nor) : undefined,
      color: new Uint8Array(this.col),
      style: new Uint8Array(this.surf),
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


function ringArea(r: number[]) {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += (r[j * 2] - r[i * 2]) * (r[j * 2 + 1] + r[i * 2 + 1]);
  return a / 2; // > 0 when clockwise seen from above (x east, z south)
}

// ---------------- buildings ----------------
function buildBuildings(data: ChunkData, ox: number, oz: number, edges: number[], rings: number[][]) {
  const items = data.b.map((b) => {
    const ring = decode(b, 7, ox, oz);
    const area = Math.abs(ringArea(ring));
    if (b[2] < 20) rings.push(ring); // footprints that reach the ground (min height under 2 m)
    return { rec: b, ring, big: b[0] / 10 >= 18 || area > 900 };
  });
  // big buildings first, so the cheap distant version is just a shorter draw range
  items.sort((a, b) => Number(b.big) - Number(a.big));
  const B = new BuildingBuilder();
  let lodCount = -1;
  for (const it of items) {
    if (!it.big && lodCount < 0) lodCount = B.idx.length;
    addBuilding(B, it.rec, it.ring, edges);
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

const CROSSWALK: RGB = [196, 196, 190];

/** A flat rectangle: centre, unit axis (a), half-length along a, half-width across. */
function quad(B: Builder, x: number, z: number, ax: number, az: number, ha: number, hb: number, c: RGB) {
  const v0 = B.vcount, bx = -az, bz = ax;
  B.vert(x - ax * ha - bx * hb, 0, z - az * ha - bz * hb, c);
  B.vert(x + ax * ha - bx * hb, 0, z + az * ha - bz * hb, c);
  B.vert(x + ax * ha + bx * hb, 0, z + az * ha + bz * hb, c);
  B.vert(x - ax * ha + bx * hb, 0, z - az * ha + bz * hb, c);
  B.idx.push(v0, v0 + 2, v0 + 1, v0, v0 + 3, v0 + 2);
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
  B.cur = SURF.GRASS;
  for (const g of greens) polygon(B, g.slice(1) as number[][], 0, GREEN_COLOR[g[0] as number] ?? GREEN_COLOR[0], ox, oz);
  B.cur = SURF.WATER;
  for (const w of data.w) {
    polygon(B, w, 0, WATER_COLOR, ox, oz);
    waterPolys.push(...w.map((r) => decode(r, 0, ox, oz)));
  }
  const roads = data.r.map((r) => ({ c: r[0], p: decode(r, 1, ox, oz) }));
  B.cur = SURF.RAIL;
  for (const l of data.l) if (l[0] !== 2) ribbon(B, decode(l, 1, ox, oz), 4, 0, RAIL_COLOR[l[0]]);
  const order = [8, 6, 5, 7, 4, 3, 2, 1, 0];
  roads.sort((a, b) => order.indexOf(a.c) - order.indexOf(b.c));
  // sidewalks along city streets (wide downtown, narrower on side streets), then the asphalt on top
  B.cur = SURF.SIDEWALK;
  for (const r of roads) if (r.c >= 2 && r.c <= 5) ribbon(B, r.p, ROAD_WIDTH[r.c] + (r.c <= 3 ? 7 : 4.4), 0, [178, 174, 166]);
  B.cur = SURF.KERB;
  for (const r of roads) if (r.c <= 5) ribbon(B, r.p, ROAD_WIDTH[r.c] + 0.5, 0, [196, 192, 184]);
  for (const r of roads) {
    B.cur = r.c === 8 ? SURF.SIDEWALK : SURF.ASPHALT;
    ribbon(B, r.p, ROAD_WIDTH[r.c], 0, ROAD_COLOR[r.c]);
  }
  // streetcar tracks are set into the road: two steel rails per track
  B.cur = SURF.PAINT;
  for (const l of data.l) if (l[0] === 2) {
    const p = decode(l, 1, ox, oz);
    ribbon(B, p, 0.1, 0, [128, 126, 124], 0.72);
    ribbon(B, p, 0.1, 0, [128, 126, 124], -0.72);
  }
  const lodCount = B.idx.length;
  // junctions: points where three or more road ends meet (a road passing through counts twice).
  // Lane lines stop short of them, like real paint does.
  const nodeKey = (x: number, z: number) => Math.round(x * 2) * 1000003 + Math.round(z * 2);
  const nodes = new Map<number, { x: number; z: number; n: number; r: number }>();
  for (const r of roads) {
    if (r.c === 8) continue;
    const m = r.p.length / 2;
    for (let i = 0; i < m; i++) {
      const x = r.p[i * 2], z = r.p[i * 2 + 1], k = nodeKey(x, z);
      const e = nodes.get(k) ?? { x, z, n: 0, r: 0 };
      e.n += i === 0 || i === m - 1 ? 1 : 2;
      e.r = Math.max(e.r, ROAD_WIDTH[r.c] / 2 + 1.5);
      nodes.set(k, e);
    }
  }
  const junctions = [...nodes.values()].filter((e) => e.n >= 3);
  const clip = (pts: number[]) => {
    const near = junctions.filter((j) => {
      for (let i = 0; i < pts.length; i += 2) if ((pts[i] - j.x) ** 2 + (pts[i + 1] - j.z) ** 2 < (j.r + 60) ** 2) return true;
      return false;
    });
    if (!near.length) return [pts];
    const runs: number[][] = [];
    let cur: number[] = [];
    const inside = (x: number, z: number) => near.some((j) => (x - j.x) ** 2 + (z - j.z) ** 2 < j.r * j.r);
    let lx = 0, lz = 0, lastOut = false;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0)));
      for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
        const x = x0 + ((x1 - x0) * s) / steps, z = z0 + ((z1 - z0) * s) / steps;
        if (inside(x, z)) {
          // entering a junction: finish the run at the last point outside it
          if (lastOut && (cur.length < 2 || cur[cur.length - 2] !== lx || cur[cur.length - 1] !== lz)) cur.push(lx, lz);
          if (cur.length >= 4) runs.push(cur);
          cur = [];
          lastOut = false;
        } else {
          if (!cur.length || s === steps) cur.push(x, z); // run start, and every bend
          lx = x; lz = z; lastOut = true;
        }
      }
    }
    if (cur.length >= 4) runs.push(cur);
    return runs;
  };
  for (const r of roads) {
    const w = ROAD_WIDTH[r.c];
    for (const p of r.c <= 5 ? clip(r.p) : []) {
      if (r.c <= 1) {
        dashes(B, p, 0.25, 0, LINE_WHITE, 3, 9, w / 4);
        dashes(B, p, 0.25, 0, LINE_WHITE, 3, 9, -w / 4);
      } else if (r.c <= 4) {
        ribbon(B, p, 0.18, 0, LINE_YELLOW, 0.2);
        ribbon(B, p, 0.18, 0, LINE_YELLOW, -0.2);
        if (r.c <= 3) {
          dashes(B, p, 0.18, 0, LINE_WHITE, 3, 7, w / 4);
          dashes(B, p, 0.18, 0, LINE_WHITE, 3, 7, -w / 4);
        }
      } else if (r.c === 5) dashes(B, p, 0.15, 0, LINE_YELLOW, 2.5, 6);
    }
  }
  // crosswalks (ladder stripes) and stop lines on every approach to a signalled crossing
  const sig = data.s ?? [];
  const placed: number[] = [];
  // is (x, z) on the asphalt of any road other than `skip`?
  const onOther = (x: number, z: number, skip: { c: number; p: number[] }) => {
    for (const o of roads) {
      if (o === skip || o.c === 8) continue;
      const hw = ROAD_WIDTH[o.c] / 2 + 1;
      for (let k = 0; k + 3 < o.p.length; k += 2) {
        const ax = o.p[k], az = o.p[k + 1], dx = o.p[k + 2] - ax, dz = o.p[k + 3] - az;
        const l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        if ((ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2 < hw * hw) return true;
      }
    }
    return false;
  };
  for (let i = 0; i + 1 < sig.length; i += 2) {
    const sx = ox + sig[i] / 10, sz = oz + sig[i + 1] / 10;
    for (const r of roads) {
      if (r.c > 5) continue;
      let best = 16, ux = 0, uz = 0, qx = 0, qz = 0;
      for (let k = 0; k + 3 < r.p.length; k += 2) {
        const ax = r.p[k], az = r.p[k + 1], dx = r.p[k + 2] - ax, dz = r.p[k + 3] - az;
        const l2 = dx * dx + dz * dz;
        if (l2 < 1) continue;
        const t = Math.max(0, Math.min(1, ((sx - ax) * dx + (sz - az) * dz) / l2));
        const d = (ax + dx * t - sx) ** 2 + (az + dz * t - sz) ** 2;
        if (d < best) { best = d; const l = Math.sqrt(l2); ux = dx / l; uz = dz / l; qx = ax + dx * t; qz = az + dz * t; }
      }
      if (best >= 16) continue;
      const w = ROAD_WIDTH[r.c], nx = -uz, nz = ux;
      for (const side of [-1, 1]) {
        // step back from the junction until the crossing is clear of the other roads
        let cx = 0, cz = 0, ok = false;
        for (let back = 6; back <= 18; back += 1.5) {
          cx = qx + ux * back * side; cz = qz + uz * back * side;
          if (!onOther(cx, cz, r)) { ok = true; break; }
        }
        if (!ok) continue;
        let dup = false;
        for (let k = 0; k < placed.length; k += 2) if ((placed[k] - cx) ** 2 + (placed[k + 1] - cz) ** 2 < 64) { dup = true; break; }
        if (dup) continue;
        placed.push(cx, cz);
        for (let t = -w / 2 + 0.6; t <= w / 2 - 0.4; t += 1.15) quad(B, cx + nx * t, cz + nz * t, ux, uz, 1.5, 0.27, CROSSWALK);
        // stop line across the lanes coming towards the crossing (traffic keeps right)
        const dx = -ux * side, dz = -uz * side; // approach direction
        const rx = -dz, rz = dx;
        const lx = cx + ux * side * 2.6, lz = cz + uz * side * 2.6;
        quad(B, lx + rx * w / 4, lz + rz * w / 4, rx, rz, w / 4, 0.22, CROSSWALK);
      }
    }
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
    const rings: number[][] = [];
    const b = buildBuildings(data, ox, oz, edges, rings);
    const f = buildFlat(data, ox, oz);
    const grid = collisionGrid(edges);
    const water = waterMask(f.waterPolys, f.roads, ox, oz);
    const props = placeProps({
      ox, oz, buildings: rings, roads: f.roads, water,
      greens: data.g.map((g) => ({ kind: g[0] as number, rings: (g.slice(1) as number[][]).map((r) => decode(r, 0, ox, oz)) })),
      trees: data.t ?? [], lamps: data.k ?? [], signals: data.s ?? [],
    }, 4000);
    const roads = f.roads.filter((r) => r.c !== 8).map((r) => ({ c: r.c, p: new Float32Array(r.p) }));
    const trams = data.l.filter((l) => l[0] === 2).map((l) => new Float32Array(decode(l, 1, ox, oz)));
    const out: BuiltChunk = {
      key, ok: true, bytes: text.length,
      buildings: b.geom, buildingsLodCount: b.lodCount,
      flat: f.geom, flatLodCount: f.lodCount,
      cellKeys: grid.keys, cellStarts: grid.starts, cellEdges: grid.edges,
      water, roads, props, trams,
    };
    const transfer: Transferable[] = [
      out.buildings.position.buffer, out.buildings.normal!.buffer, out.buildings.color.buffer, out.buildings.index.buffer,
      out.buildings.uv!.buffer, out.buildings.style!.buffer,
      out.flat.position.buffer, out.flat.color.buffer, out.flat.index.buffer, out.flat.style!.buffer,
      props.trees.buffer, props.lamps.buffer, props.signals.buffer, props.furniture.buffer, props.parked.buffer,
      grid.keys.buffer, grid.starts.buffer, grid.edges.buffer, water.buffer, ...roads.map((r) => r.p.buffer), ...trams.map((t) => t.buffer),
    ];
    (self as unknown as Worker).postMessage(out, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({ key, ok: false, error: String(err) });
  }
};
