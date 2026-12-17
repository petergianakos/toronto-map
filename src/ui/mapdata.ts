// Street map data for the radar, the full map and GPS: named streets, how they connect, parks and
// water, landmarks; street lookup, search and shortest-route finding (A*).

export interface Street {
  cls: number;           // 0 motorway, 1 trunk, 2 primary, 3 secondary, 4 tertiary, 5 residential, 6 service, 7 ramp
  name: number;          // index into names, -1 = unnamed
  oneway: boolean;
  nodes: Int32Array;     // graph node ids, in drawing order
  pts: Float32Array;     // x, z per node
  minX: number; minZ: number; maxX: number; maxZ: number;
}
export interface Area { kind: number; name: number; pts: Float32Array; minX: number; minZ: number; maxX: number; maxZ: number; cx: number; cz: number; size: number }
export interface Snap { street: number; seg: number; t: number; x: number; z: number; d: number }
export interface Chain { name: number; cls: number; pts: Float32Array; minX: number; minZ: number; maxX: number; maxZ: number }
export interface SearchHit { label: string; sub: string; x: number; z: number }

const CELL = 250;
// how much faster than a residential street each class is to drive (for route costs)
const SPEED = [2.2, 1.8, 1.45, 1.35, 1.25, 1, 0.6, 1.6];

interface RawMap { names: string[]; nodes: number[]; ways: number[][]; areas: number[][]; pois: [string, number, number][] }

export class MapData {
  readonly names: string[];
  readonly streets: Street[] = [];
  readonly areas: Area[] = [];
  /** Same-named streets joined end to end, for placing name labels along them. */
  readonly chains: Chain[] = [];
  readonly pois: [string, number, number][];
  readonly nodeX: Float32Array;
  readonly nodeZ: Float32Array;
  private grid = new Map<number, number[]>();
  private adjStart: Int32Array;
  private adjTo: Int32Array;
  private adjCost: Float32Array;
  private nameAt: { x: number; z: number; cls: number; len: number }[];

  constructor(raw: RawMap, readonly places: [string, number, number, number][]) {
    this.names = raw.names;
    this.pois = raw.pois;
    const n = raw.nodes.length / 2;
    this.nodeX = new Float32Array(n);
    this.nodeZ = new Float32Array(n);
    let x = 0, z = 0;
    for (let i = 0; i < n; i++) { x += raw.nodes[i * 2]; z += raw.nodes[i * 2 + 1]; this.nodeX[i] = x; this.nodeZ[i] = z; }

    // streets, and the road graph as compressed adjacency lists
    const degree = new Int32Array(n + 1);
    this.nameAt = raw.names.map(() => ({ x: 0, z: 0, cls: 9, len: 0 }));
    for (const w of raw.ways) {
      const ids = new Int32Array(w.length - 3);
      let id = 0;
      for (let i = 3; i < w.length; i++) { id += w[i]; ids[i - 3] = id; }
      const pts = new Float32Array(ids.length * 2);
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity, len = 0;
      for (let i = 0; i < ids.length; i++) {
        const px = this.nodeX[ids[i]], pz = this.nodeZ[ids[i]];
        pts[i * 2] = px; pts[i * 2 + 1] = pz;
        if (px < minX) minX = px; if (px > maxX) maxX = px; if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
        if (i) len += Math.hypot(px - pts[i * 2 - 2], pz - pts[i * 2 - 1]);
      }
      const s: Street = { cls: w[0], name: w[1], oneway: w[2] === 1, nodes: ids, pts, minX, minZ, maxX, maxZ };
      const si = this.streets.push(s) - 1;
      for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++)
        for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++) {
          const k = cx * 100000 + cz;
          const list = this.grid.get(k);
          if (list) list.push(si); else this.grid.set(k, [si]);
        }
      if (s.cls !== 6) for (let i = 0; i + 1 < ids.length; i++) { degree[ids[i]]++; if (!s.oneway) degree[ids[i + 1]]++; }
      // where to show a street when it's searched for: the middle of its most important, longest piece
      if (s.name >= 0) {
        const na = this.nameAt[s.name];
        if (s.cls < na.cls || (s.cls === na.cls && len > na.len)) {
          const m = ids.length >> 1;
          na.x = ids.length === 2 ? (pts[0] + pts[2]) / 2 : pts[m * 2]; na.z = ids.length === 2 ? (pts[1] + pts[3]) / 2 : pts[m * 2 + 1];
          na.cls = s.cls; na.len = len;
        }
      }
    }
    this.adjStart = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) this.adjStart[i + 1] = this.adjStart[i] + degree[i];
    const fill = this.adjStart.slice(0, n);
    this.adjTo = new Int32Array(this.adjStart[n]);
    this.adjCost = new Float32Array(this.adjStart[n]);
    const link = (a: number, b: number, cost: number) => { const k = fill[a]++; this.adjTo[k] = b; this.adjCost[k] = cost; };
    for (const s of this.streets) {
      if (s.cls === 6) continue; // no routing through driveways and parking lots
      const f = SPEED[s.cls] ?? 1;
      for (let i = 0; i + 1 < s.nodes.length; i++) {
        const a = s.nodes[i], b = s.nodes[i + 1];
        const c = Math.hypot(this.nodeX[b] - this.nodeX[a], this.nodeZ[b] - this.nodeZ[a]) / f;
        link(a, b, c);
        if (!s.oneway) link(b, a, c);
      }
    }

    this.buildChains();
    for (const a of raw.areas) {
      const pts = new Float32Array(a.length - 2);
      let x = 0, z = 0, minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (let i = 2, j = 0; i + 1 < a.length; i += 2, j += 2) {
        x += a[i]; z += a[i + 1]; pts[j] = x; pts[j + 1] = z;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      this.areas.push({ kind: a[0], name: a[1], pts, minX, minZ, maxX, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, size: Math.min(maxX - minX, maxZ - minZ) });
    }
    this.areas.sort((a, b) => a.kind - b.kind); // water over parks
  }

  private buildChains() {
    const byName = new Map<number, number[]>();
    this.streets.forEach((s, i) => { if (s.name >= 0) { const l = byName.get(s.name); if (l) l.push(i); else byName.set(s.name, [i]); } });
    for (const [name, list] of byName) {
      const left = new Set(list);
      const ends = new Map<number, number[]>(); // end node -> streets
      for (const i of list) for (const n of [this.streets[i].nodes[0], this.streets[i].nodes[this.streets[i].nodes.length - 1]]) {
        const e = ends.get(n); if (e) e.push(i); else ends.set(n, [i]);
      }
      while (left.size) {
        const first = left.values().next().value as number;
        left.delete(first);
        let ids = Array.from(this.streets[first].nodes);
        let cls = this.streets[first].cls;
        for (const forward of [true, false]) {
          for (;;) {
            const end = forward ? ids[ids.length - 1] : ids[0];
            const next = (ends.get(end) ?? []).find((j) => left.has(j));
            if (next === undefined) break;
            left.delete(next);
            const sn = this.streets[next];
            cls = Math.min(cls, sn.cls);
            let add = Array.from(sn.nodes);
            if (forward) { if (add[0] !== end) add.reverse(); ids = ids.concat(add.slice(1)); }
            else { if (add[add.length - 1] !== end) add.reverse(); ids = add.slice(0, -1).concat(ids); }
          }
        }
        const pts = new Float32Array(ids.length * 2);
        let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
        ids.forEach((id, k) => {
          const x = this.nodeX[id], z = this.nodeZ[id];
          pts[k * 2] = x; pts[k * 2 + 1] = z;
          if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        });
        this.chains.push({ name, cls, pts, minX, minZ, maxX, maxZ });
      }
    }
    this.chains.sort((a, b) => a.cls - b.cls);
  }

  /** Streets whose bounds may touch the box. */
  query(minX: number, minZ: number, maxX: number, maxZ: number, out: Set<number> = new Set()): Set<number> {
    if ((maxX - minX) * (maxZ - minZ) > 4e8) { for (let i = 0; i < this.streets.length; i++) out.add(i); return out; }
    for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++)
      for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++) {
        const list = this.grid.get(cx * 100000 + cz);
        if (list) for (const s of list) out.add(s);
      }
    return out;
  }

  /** Nearest point on a street within maxD metres. */
  nearest(x: number, z: number, maxD: number, filter?: (s: Street) => boolean): Snap | null {
    let best: Snap | null = null, bd = maxD * maxD;
    for (const si of this.query(x - maxD, z - maxD, x + maxD, z + maxD)) {
      const s = this.streets[si];
      if (filter && !filter(s)) continue;
      const p = s.pts;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const ax = p[i], az = p[i + 1], dx = p[i + 2] - ax, dz = p[i + 3] - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const qx = ax + dx * t, qz = az + dz * t, d = (qx - x) ** 2 + (qz - z) ** 2;
        if (d < bd) { bd = d; best = { street: si, seg: i / 2, t, x: qx, z: qz, d: Math.sqrt(d) }; }
      }
    }
    return best;
  }

  /** Name of the street at a point (the nearest named one within 30 m). */
  streetName(x: number, z: number, maxD = 30): string {
    const s = this.nearest(x, z, maxD, (s) => s.name >= 0);
    return s ? this.names[this.streets[s.street].name] : '';
  }

  /** Neighbourhood name at a point. */
  placeName(x: number, z: number): string {
    let best = '', bd = 2200 ** 2, sub = '', sd = 6000 ** 2;
    for (const [name, px, pz, type] of this.places) {
      const d = (px - x) ** 2 + (pz - z) ** 2;
      if (type === 0 && d < bd) { bd = d; best = name; }
      if (type === 1 && d < sd) { sd = d; sub = name; }
    }
    return best || sub;
  }

  search(q: string, limit = 8): SearchHit[] {
    q = q.trim().toLowerCase();
    if (q.length < 2) return [];
    const hits: (SearchHit & { score: number })[] = [];
    const score = (name: string, base: number) => {
      const l = name.toLowerCase();
      const i = l.indexOf(q);
      if (i < 0) return -1;
      return base + (i === 0 ? 0 : l[i - 1] === ' ' ? 2 : 6) + l.length * 0.02;
    };
    for (const [name, x, z] of this.pois) { const s = score(name, 0); if (s >= 0) hits.push({ label: name, sub: 'Landmark', x, z, score: s }); }
    for (const [name, x, z, type] of this.places) { const s = score(name, 1); if (s >= 0) hits.push({ label: name, sub: type === 1 ? 'District' : 'Neighbourhood', x, z, score: s }); }
    this.names.forEach((name, i) => {
      const at = this.nameAt[i];
      if (at.cls === 9) return;
      const s = score(name, 1 + at.cls * 0.3);
      if (s >= 0) hits.push({ label: name, sub: this.placeName(at.x, at.z) || 'Street', x: at.x, z: at.z, score: s });
    });
    for (const a of this.areas) {
      if (a.name < 0) continue;
      const s = score(this.names[a.name], 2);
      if (s >= 0 && !hits.some((h) => h.label === this.names[a.name])) hits.push({ label: this.names[a.name], sub: a.kind ? 'Water' : 'Park', x: a.cx, z: a.cz, score: s });
    }
    hits.sort((a, b) => a.score - b.score);
    return hits.slice(0, limit);
  }

  /** Shortest drive from (x0,z0) to (x1,z1) along the streets, as a polyline, or null. */
  route(x0: number, z0: number, x1: number, z1: number): Float32Array | null {
    const drivable = (s: Street) => s.cls !== 6;
    const a = this.nearest(x0, z0, 150, drivable), b = this.nearest(x1, z1, 400, drivable);
    if (!a || !b) return null;
    const n = this.nodeX.length;
    const g = new Float32Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const goal = new Map<number, number>();
    const sa = this.streets[a.street], sb = this.streets[b.street];
    const fa = SPEED[sa.cls], fb = SPEED[sb.cls];
    const heap = new Heap(n);
    const h = (i: number) => Math.hypot(this.nodeX[i] - b.x, this.nodeZ[i] - b.z) / 2.2;
    const start = (i: number, cost: number) => { if (cost < g[i]) { g[i] = cost; prev[i] = -2; heap.push(i, cost + h(i)); } };
    const nA = sa.nodes[a.seg], nB = sa.nodes[a.seg + 1];
    start(nB, Math.hypot(this.nodeX[nB] - a.x, this.nodeZ[nB] - a.z) / fa);
    if (!sa.oneway) start(nA, Math.hypot(this.nodeX[nA] - a.x, this.nodeZ[nA] - a.z) / fa);
    const gA = sb.nodes[b.seg], gB = sb.nodes[b.seg + 1];
    goal.set(gA, Math.hypot(this.nodeX[gA] - b.x, this.nodeZ[gA] - b.z) / fb);
    if (!sb.oneway) goal.set(gB, Math.hypot(this.nodeX[gB] - b.x, this.nodeZ[gB] - b.z) / fb);
    let best = Infinity, bestNode = -1;
    while (heap.size) {
      const [u, f] = heap.pop();
      if (f >= best) break;
      if (f - h(u) > g[u] + 1e-3) continue; // stale entry
      const extra = goal.get(u);
      if (extra !== undefined && g[u] + extra < best) { best = g[u] + extra; bestNode = u; }
      for (let k = this.adjStart[u]; k < this.adjStart[u + 1]; k++) {
        const v = this.adjTo[k], c = g[u] + this.adjCost[k];
        if (c < g[v]) { g[v] = c; prev[v] = u; heap.push(v, c + h(v)); }
      }
    }
    if (bestNode < 0) return null;
    const path: number[] = [b.x, b.z];
    for (let u = bestNode; u >= 0; u = prev[u]) path.push(this.nodeX[u], this.nodeZ[u]);
    path.push(a.x, a.z);
    const out = new Float32Array(path.length);
    for (let i = 0; i < path.length; i += 2) { out[i] = path[path.length - 2 - i]; out[i + 1] = path[path.length - 1 - i]; }
    return out;
  }
}

/** Binary min-heap of (node, priority); duplicates allowed. */
class Heap {
  private ids: Int32Array;
  private pr: Float32Array;
  size = 0;
  constructor(cap: number) { this.ids = new Int32Array(cap * 2 + 16); this.pr = new Float32Array(cap * 2 + 16); }
  push(id: number, p: number) {
    if (this.size >= this.ids.length) {
      const ids = new Int32Array(this.ids.length * 2); ids.set(this.ids); this.ids = ids;
      const pr = new Float32Array(this.pr.length * 2); pr.set(this.pr); this.pr = pr;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.pr[parent] <= p) break;
      this.ids[i] = this.ids[parent]; this.pr[i] = this.pr[parent]; i = parent;
    }
    this.ids[i] = id; this.pr[i] = p;
  }
  pop(): [number, number] {
    const id = this.ids[0], p = this.pr[0];
    const lastId = this.ids[--this.size], lastP = this.pr[this.size];
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.pr[c + 1] < this.pr[c]) c++;
      if (this.pr[c] >= lastP) break;
      this.ids[i] = this.ids[c]; this.pr[i] = this.pr[c]; i = c;
    }
    this.ids[i] = lastId; this.pr[i] = lastP;
    return [id, p];
  }
}

/** Length of a polyline in metres. */
export function polyLength(p: Float32Array): number {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
}
