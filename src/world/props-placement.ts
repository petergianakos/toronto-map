// Worker-side: decides where trees, street lamps and traffic lights go in a chunk.
import { CHUNK_SIZE } from './projection';
import { ROAD_WIDTH } from './palette';

const RES = 100; // 5 m occupancy cells
const CELL = CHUNK_SIZE / RES;
const hash = (x: number, z: number) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

function fillPolys(mask: Uint8Array, polys: number[][], ox: number, oz: number, value: number) {
  for (let row = 0; row < RES; row++) {
    const z = oz + (row + 0.5) * CELL;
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
      const c0 = Math.max(0, Math.ceil((xs[k] - ox) / CELL - 0.5)), c1 = Math.min(RES - 1, Math.floor((xs[k + 1] - ox) / CELL - 0.5));
      for (let c = c0; c <= c1; c++) mask[row * RES + c] = value;
    }
  }
}

function pointInPolys(x: number, z: number, polys: number[][]) {
  let inside = false;
  for (const r of polys) {
    const n = r.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = r[i * 2], zi = r[i * 2 + 1], xj = r[j * 2], zj = r[j * 2 + 1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
  }
  return inside;
}

export interface PropInput {
  ox: number; oz: number;
  buildings: number[][]; // footprint rings (world coords)
  roads: { c: number; p: number[] }[];
  greens: { kind: number; rings: number[][] }[];
  water: Uint8Array; // WATER_RES 100x100 mask
  trees: number[]; lamps: number[]; signals: number[]; // OSM points, dm relative to chunk
}

export function placeProps(inp: PropInput, maxTrees: number) {
  const { ox, oz } = inp;
  const occ = new Uint8Array(RES * RES); // 1 = building, 2 = road
  fillPolys(occ, inp.buildings, ox, oz, 1);
  for (const r of inp.roads) {
    if (r.c === 8) continue;
    const rad = ROAD_WIDTH[r.c] / 2 + 1;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const len = Math.hypot(r.p[i + 2] - r.p[i], r.p[i + 3] - r.p[i + 1]);
      const steps = Math.ceil(len / 2);
      for (let s = 0; s <= steps; s++) {
        const x = r.p[i] + ((r.p[i + 2] - r.p[i]) * s) / steps, z = r.p[i + 1] + ((r.p[i + 3] - r.p[i + 1]) * s) / steps;
        const rc = Math.ceil(rad / CELL);
        const cx = Math.floor((x - ox) / CELL), cz = Math.floor((z - oz) / CELL);
        for (let dz = -rc; dz <= rc; dz++) for (let dx = -rc; dx <= rc; dx++) {
          const gx = cx + dx, gz = cz + dz;
          if (gx < 0 || gz < 0 || gx >= RES || gz >= RES) continue;
          const px = ox + (gx + 0.5) * CELL - x, pz = oz + (gz + 0.5) * CELL - z;
          if (px * px + pz * pz <= rad * rad && occ[gz * RES + gx] === 0) occ[gz * RES + gx] = 2;
        }
      }
    }
  }
  const cellAt = (x: number, z: number) => {
    const gx = Math.floor((x - ox) / CELL), gz = Math.floor((z - oz) / CELL);
    if (gx < 0 || gz < 0 || gx >= RES || gz >= RES) return 255;
    return inp.water[gz * RES + gx] ? 3 : occ[gz * RES + gx];
  };

  // exact test against every road's drawn width (the grid above is only 5 m coarse): nothing may stand
  // on the asphalt, including where a side street meets a main road
  const segs: number[] = [];
  const segRoad: number[] = [];
  inp.roads.forEach((r, ri) => {
    if (r.c === 8) return;
    for (let i = 0; i + 3 < r.p.length; i += 2) { segs.push(r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], ROAD_WIDTH[r.c] / 2); segRoad.push(ri); }
  });
  const onRoad = (x: number, z: number, margin: number, except = -1) => {
    for (let i = 0; i < segs.length; i += 5) {
      if (segRoad[i / 5] === except) continue;
      const ax = segs[i], az = segs[i + 1], dx = segs[i + 2] - ax, dz = segs[i + 3] - az, hw = segs[i + 4] + margin;
      if (x < Math.min(ax, ax + dx) - hw || x > Math.max(ax, ax + dx) + hw || z < Math.min(az, az + dz) - hw || z > Math.max(az, az + dz) + hw) continue;
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      if ((ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2 < hw * hw) return true;
    }
    return false;
  };

  // ---- trees: [x, z, scale, variant] ----
  const trees: number[] = [];
  const addTree = (x: number, z: number, big = 1) => {
    if (trees.length / 4 >= maxTrees || onRoad(x, z, 1.2)) return;
    trees.push(x, z, (0.75 + hash(x, z) * 0.6) * big, Math.floor(hash(z, x) * 3));
  };
  for (let i = 0; i + 1 < inp.trees.length; i += 2) {
    const x = ox + inp.trees[i] / 10, z = oz + inp.trees[i + 1] / 10;
    const cl = cellAt(x, z);
    if (cl !== 1 && cl !== 3) addTree(x, z);
  }
  for (const g of inp.greens) {
    const spacing = g.kind === 1 ? 7 : g.kind === 3 ? 26 : g.kind === 0 ? 15 : g.kind === 2 ? 30 : 0;
    if (!spacing) continue;
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let i = 0; i < g.rings[0].length; i += 2) {
      a = Math.min(a, g.rings[0][i]); c = Math.max(c, g.rings[0][i]);
      b = Math.min(b, g.rings[0][i + 1]); d = Math.max(d, g.rings[0][i + 1]);
    }
    for (let z = Math.ceil(b / spacing) * spacing; z < d; z += spacing)
      for (let x = Math.ceil(a / spacing) * spacing; x < c; x += spacing) {
        const jx = x + (hash(x, z) - 0.5) * spacing * 0.9, jz = z + (hash(z, x) - 0.5) * spacing * 0.9;
        if (g.kind === 0 && hash(jx, jz) < 0.35) continue; // parks have open lawns
        if (cellAt(jx, jz) === 0 && pointInPolys(jx, jz, g.rings)) addTree(jx, jz, g.kind === 1 ? 1.15 : 1);
      }
  }
  // street trees on residential streets (Toronto's leafy side streets)
  for (const r of inp.roads) {
    if (r.c !== 5) continue;
    const off = ROAD_WIDTH[5] / 2 + 3.2;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const dx = r.p[i + 2] - r.p[i], dz = r.p[i + 3] - r.p[i + 1];
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const nx = -dz / len, nz = dx / len;
      for (let s = 5; s < len; s += 11) for (const side of [-1, 1]) {
        const x = r.p[i] + (dx * s) / len + nx * off * side, z = r.p[i + 1] + (dz * s) / len + nz * off * side;
        if (hash(x, z) < 0.3) continue;
        if (cellAt(x, z) === 0) addTree(x, z, 1.1);
      }
    }
  }

  // ---- street lamps & traffic lights: [x, z, angle] (angle: direction the arm points) ----
  const nearestRoad = (x: number, z: number) => {
    let best = Infinity, ang = 0, w = 8, px = x, pz = z;
    for (const r of inp.roads) {
      if (r.c >= 6 && r.c !== 7) continue;
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const ax = r.p[i], az = r.p[i + 1], dx = r.p[i + 2] - ax, dz = r.p[i + 3] - az;
        const l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        const qx = ax + dx * t, qz = az + dz * t, d = (qx - x) ** 2 + (qz - z) ** 2;
        if (d < best) { best = d; ang = Math.atan2(dx, dz); w = ROAD_WIDTH[r.c]; px = qx; pz = qz; }
      }
    }
    return { d: Math.sqrt(best), ang, w, px, pz };
  };
  const lamps: number[] = [];
  const taken = new Set<number>(); // 12 m grid: one lamp per cell
  const takeCell = (x: number, z: number) => {
    const k = Math.floor(x / 12) * 100003 + Math.floor(z / 12);
    if (taken.has(k)) return false;
    taken.add(k);
    return true;
  };
  for (let i = 0; i + 1 < inp.lamps.length; i += 2) {
    const x = ox + inp.lamps[i] / 10, z = oz + inp.lamps[i + 1] / 10;
    let n = nearestRoad(x, z);
    if (n.d > 25) continue;
    // mapped in the roadway (or right on its edge)? move it out onto the sidewalk
    let lx = x, lz = z;
    if (n.d < n.w / 2 + 0.6) {
      const ux = n.d > 0.01 ? (x - n.px) / n.d : Math.cos(n.ang), uz = n.d > 0.01 ? (z - n.pz) / n.d : -Math.sin(n.ang);
      lx = n.px + ux * (n.w / 2 + 0.9); lz = n.pz + uz * (n.w / 2 + 0.9);
      n = nearestRoad(lx, lz);
    }
    if (onRoad(lx, lz, 0.4) || cellAt(lx, lz) === 1 || !takeCell(lx, lz)) continue;
    lamps.push(lx, lz, Math.atan2(n.px - lx, n.pz - lz));
  }
  // Toronto streets are lit along both sides; OSM only maps some of the poles, so fill in the rest
  for (const r of inp.roads) {
    if (r.c > 5 || r.c === 0) continue;
    const off = ROAD_WIDTH[r.c] / 2 + 0.9;
    let side = 1;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const dx = r.p[i + 2] - r.p[i], dz = r.p[i + 3] - r.p[i + 1];
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const nx = -dz / len, nz = dx / len;
      for (let s = 10; s < len; s += r.c <= 3 ? 28 : 36) {
        side = -side;
        const x = r.p[i] + (dx * s) / len + nx * off * side, z = r.p[i + 1] + (dz * s) / len + nz * off * side;
        const cell = cellAt(x, z);
        if (cell === 1 || cell === 3 || cell === 255) continue;
        if (onRoad(x, z, 0.4) || !takeCell(x, z)) continue;
        lamps.push(x, z, Math.atan2(-nx * side, -nz * side));
      }
    }
  }
  // street trees on the sidewalks of main streets too (fewer than on residential streets)
  for (const r of inp.roads) {
    if (r.c < 2 || r.c > 4) continue;
    const off = ROAD_WIDTH[r.c] / 2 + 1.9;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const dx = r.p[i + 2] - r.p[i], dz = r.p[i + 3] - r.p[i + 1];
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const nx = -dz / len, nz = dx / len;
      for (let s = 7; s < len; s += 13) for (const side of [-1, 1]) {
        const x = r.p[i] + (dx * s) / len + nx * off * side, z = r.p[i + 1] + (dz * s) / len + nz * off * side;
        if (hash(x * 1.3, z) < 0.55) continue;
        if (cellAt(x, z) !== 1 && cellAt(x + nx * side * 2, z + nz * side * 2) !== 1) addTree(x, z, 0.85);
      }
    }
  }
  // ---- street furniture: [x, z, angle (towards the road), kind] ----
  // kinds: 0 fire hydrant, 1 litter bin, 2 bench, 3 transit shelter
  const furniture: number[] = [];
  const clear = (x: number, z: number, r: number) => {
    for (let i = 0; i < trees.length; i += 4) if ((trees[i] - x) ** 2 + (trees[i + 1] - z) ** 2 < r * r) return false;
    for (let i = 0; i < lamps.length; i += 3) if ((lamps[i] - x) ** 2 + (lamps[i + 1] - z) ** 2 < r * r) return false;
    for (let i = 0; i < furniture.length; i += 4) if ((furniture[i] - x) ** 2 + (furniture[i + 1] - z) ** 2 < (r + 1) * (r + 1)) return false;
    return true;
  };
  for (const r of inp.roads) {
    if (r.c < 1 || r.c > 5) continue;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const dx = r.p[i + 2] - r.p[i], dz = r.p[i + 3] - r.p[i + 1];
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const nx = -dz / len, nz = dx / len;
      for (let s = 17; s < len - 6; s += r.c === 5 ? 45 : 23) for (const side of [-1, 1]) {
        const h = hash(r.p[i] + s * 1.7 + side, r.p[i + 1] - s);
        let kind = -1;
        if (r.c === 5) kind = h < 0.18 ? 0 : -1;
        else if (h < 0.07 && r.c <= 3) kind = 3;
        else if (h < 0.3) kind = 1;
        else if (h < 0.45) kind = 0;
        else if (h < 0.55) kind = 2;
        if (kind < 0) continue;
        const off = ROAD_WIDTH[r.c] / 2 + (kind === 3 ? 3.0 : kind === 0 ? 0.9 : 2.7);
        const x = r.p[i] + (dx * s) / len + nx * off * side, z = r.p[i + 1] + (dz * s) / len + nz * off * side;
        const room = kind === 3 ? 2.2 : 0.9;
        if (onRoad(x, z, room * 0.6) || cellAt(x, z) !== 0 && cellAt(x, z) !== 2) continue;
        if (cellAt(x + nx * side * 2, z + nz * side * 2) === 1 && kind === 3) continue;
        if (!clear(x, z, room)) continue;
        furniture.push(x, z, Math.atan2(-nx * side, -nz * side), kind);
      }
    }
  }

  // ---- parked cars along side streets, against the kerb: [x, z, yaw, kind/colour seed] ----
  const parked: number[] = [];
  inp.roads.forEach((r, ri) => {
    if (r.c !== 4 && r.c !== 5) return;
    const off = ROAD_WIDTH[r.c] / 2 - 1.05;
    const sides = r.c === 5 ? [hash(r.p[0], r.p[1]) < 0.5 ? -1 : 1] : [-1, 1];
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const dx = r.p[i + 2] - r.p[i], dz = r.p[i + 3] - r.p[i + 1];
      const len = Math.hypot(dx, dz);
      if (len < 20) continue;
      const nx = -dz / len, nz = dx / len;
      for (let s = 9; s < len - 9; s += 6.3) for (const side of sides) {
        const x = r.p[i] + (dx * s) / len + nx * off * side, z = r.p[i + 1] + (dz * s) / len + nz * off * side;
        const h = hash(x * 0.7, z * 1.3);
        if (h < (r.c === 5 ? 0.35 : 0.55)) continue;
        // not in or near another street (junctions, driveways onto main roads)
        if (onRoad(x, z, 4, ri)) continue;
        const cl = cellAt(x, z);
        if (cl === 1 || cl === 3 || cl === 255) continue;
        const fx = (dx / len) * side, fz = (dz / len) * side;
        parked.push(x, z, Math.atan2(-fx, -fz), Math.floor(hash(z, x * 3.1) * 1000));
      }
    }
  });

  const signals: number[] = [];
  for (let i = 0; i + 1 < inp.signals.length; i += 2) {
    const x = ox + inp.signals[i] / 10, z = oz + inp.signals[i + 1] / 10;
    const n = nearestRoad(x, z);
    if (n.d > 30) continue;
    // a pole on the corner, arm reaching over the road
    const fx = Math.sin(n.ang), fz = Math.cos(n.ang);
    for (const s of [-1, 1]) {
      // step back from the crossing until the pole is clear of every road
      for (let back = 6; back <= 24; back += 3) {
        const sx = n.px + (-fz * (n.w / 2 + 1.5) - fx * back) * s, sz = n.pz + (fx * (n.w / 2 + 1.5) - fz * back) * s;
        if (onRoad(sx, sz, 0.5) || cellAt(sx, sz) === 1) continue;
        signals.push(sx, sz, Math.atan2(fz * s, -fx * s));
        break;
      }
    }
  }
  return { trees: new Float32Array(trees), lamps: new Float32Array(lamps), signals: new Float32Array(signals), furniture: new Float32Array(furniture), parked: new Float32Array(parked) };
}
