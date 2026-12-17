// Builds public/map.json for the in-game map and GPS: every drivable street with its name, how the
// streets connect (shared junction nodes, one-way flags), plus parks and water with names, and landmarks.
// Usage: npm run bake:map   (reads data/raw, and public/index.json for the map bounds)
//
// Format (coordinates in whole metres, local projection: x = east, z = south):
//   names: string[]
//   nodes: [x0, z0, dx1, dz1, ...]                delta-encoded junction/shape points
//   ways:  [class, nameIdx, oneway, n0, d1, d2...] node indices, delta-encoded; nameIdx -1 = unnamed;
//          oneway 1 = only in drawing order, 0 = both ways
//   areas: [kind, nameIdx, x0, z0, dx, dz, ...]   kind 0 park/green, 1 water; ring delta-encoded
//   pois:  [name, x, z]                           landmarks
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { project } from '../src/world/projection.ts';
import { LANDMARKS } from '../src/world/landmark-sites.ts';

type P = [number, number];
const RAW = process.env.RAW_DIR ?? 'data/raw';
const index = JSON.parse(readFileSync('public/index.json', 'utf8'));
const [bx0, bz0, bx1, bz1] = index.bounds as number[];
const inBounds = (p: P) => p[0] > bx0 - 300 && p[0] < bx1 + 300 && p[1] > bz0 - 300 && p[1] < bz1 + 300;

const ROAD_CLASS: Record<string, number> = {
  motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4,
  residential: 5, unclassified: 5, living_street: 5, road: 5,
  service: 6, motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 7, tertiary_link: 7,
};

function simplify(pts: P[], tol: number): number[] {
  // returns indices to keep (Douglas–Peucker)
  if (pts.length < 3) return pts.map((_, i) => i);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, az] = pts[a], [bx, bz] = pts[b];
    const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz || 1e-9;
    let maxD = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - az) * dz) / len2));
      const ex = ax + t * dx - pts[i][0], ez = az + t * dz - pts[i][1];
      const d = ex * ex + ez * ez;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > t2) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out: number[] = [];
  keep.forEach((k, i) => k && out.push(i));
  return out;
}
function simplifyPts(pts: P[], tol: number): P[] { return simplify(pts, tol).map((i) => pts[i]); }

function assembleRings(lines: P[][]): P[][] {
  const key = (p: P) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const pool = lines.filter((l) => l.length > 1).map((l) => l.slice());
  const rings: P[][] = [];
  while (pool.length) {
    let cur = pool.pop()!;
    let guard = 0;
    while (key(cur[0]) !== key(cur[cur.length - 1]) && guard++ < 10000) {
      const end = key(cur[cur.length - 1]);
      const i = pool.findIndex((l) => key(l[0]) === end || key(l[l.length - 1]) === end);
      if (i < 0) break;
      const next = pool.splice(i, 1)[0];
      if (key(next[0]) !== end) next.reverse();
      cur = cur.concat(next.slice(1));
    }
    if (cur.length >= 4) rings.push(cur);
  }
  return rings;
}
const ringArea = (r: P[]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return Math.abs(a / 2);
};

// ---------- load ----------
const seen = new Set<string>();
const elements: any[] = [];
for (const f of readdirSync(RAW).filter((f) => f.startsWith('tile_'))) {
  for (const e of JSON.parse(readFileSync(`${RAW}/${f}`, 'utf8')).elements) {
    const k = e.type + e.id;
    if (seen.has(k)) continue;
    seen.add(k);
    elements.push(e);
  }
}
console.log(`Loaded ${elements.length} elements`);

const names: string[] = [];
const nameIdx = new Map<string, number>();
const nameOf = (n?: string) => {
  if (!n) return -1;
  let i = nameIdx.get(n);
  if (i === undefined) { i = names.length; names.push(n); nameIdx.set(n, i); }
  return i;
};

// ---------- streets ----------
interface Way { cls: number; name: number; oneway: number; geo: { lat: number; lon: number }[] }
const ways: Way[] = [];
for (const e of elements) {
  const t = e.tags ?? {};
  if (e.type !== 'way' || !t.highway || !e.geometry) continue;
  const cls = ROAD_CLASS[t.highway];
  if (cls === undefined || t.area === 'yes' || t.tunnel === 'yes' || t.tunnel === 'building_passage' || t.covered === 'yes') continue;
  if (t.access === 'private' || t.access === 'no') continue;
  const label = t.name ?? (t.ref ? (cls === 0 ? `Highway ${t.ref.split(';')[0]}` : undefined) : undefined);
  if (cls === 6 && !label) continue; // unnamed driveways and parking aisles
  const geo = e.geometry.filter(Boolean);
  if (geo.length < 2 || !geo.some((g: any) => inBounds(project(g.lat, g.lon)))) continue;
  const ow = t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || t.junction === 'roundabout' || (cls === 0 && t.oneway !== 'no') ? 1 : t.oneway === '-1' ? -1 : 0;
  if (ow === -1) geo.reverse();
  ways.push({ cls, name: nameOf(label), oneway: ow ? 1 : 0, geo });
}
// shared points are junctions: keep them exactly, so the network stays connected
const gkey = (g: { lat: number; lon: number }) => `${g.lat},${g.lon}`;
const uses = new Map<string, number>();
for (const w of ways) w.geo.forEach((g, i) => uses.set(gkey(g), (uses.get(gkey(g)) ?? 0) + (i === 0 || i === w.geo.length - 1 ? 2 : 1)));

const nodeId = new Map<string, number>();
const nodes: number[] = [];
const outWays: number[][] = [];
let lastX = 0, lastZ = 0;
const node = (g: { lat: number; lon: number }, p: P) => {
  const k = gkey(g);
  let id = nodeId.get(k);
  if (id === undefined) {
    id = nodes.length / 2;
    nodeId.set(k, id);
    const x = Math.round(p[0]), z = Math.round(p[1]);
    nodes.push(x - lastX, z - lastZ);
    lastX = x; lastZ = z;
  }
  return id;
};
for (const w of ways) {
  const pts = w.geo.map((g) => project(g.lat, g.lon) as P);
  // split at junctions, simplify each piece, keep junctions
  const keep: number[] = [0];
  let start = 0;
  for (let i = 1; i < pts.length; i++) {
    if (i === pts.length - 1 || (uses.get(gkey(w.geo[i])) ?? 0) > 1) {
      const idx = simplify(pts.slice(start, i + 1), 2.5);
      for (const j of idx.slice(1)) keep.push(start + j);
      start = i;
    }
  }
  const ids = keep.map((i) => node(w.geo[i], pts[i]));
  const enc = [w.cls, w.name, w.oneway, ids[0]];
  for (let i = 1; i < ids.length; i++) enc.push(ids[i] - ids[i - 1]);
  outWays.push(enc);
}

// ---------- parks and water ----------
const areas: number[][] = [];
for (const e of elements) {
  const t = e.tags ?? {};
  const green = t.leisure === 'park' || t.leisure === 'garden' || t.leisure === 'golf_course' || t.landuse === 'recreation_ground'
    || t.landuse === 'forest' || t.natural === 'wood' || t.landuse === 'cemetery' || t.landuse === 'grass' || t.landuse === 'meadow';
  const water = t.natural === 'water' && t.tunnel !== 'yes';
  if (!green && !water) continue;
  let rings: P[][] = [];
  if (e.type === 'way' && e.geometry) rings = [e.geometry.filter(Boolean).map((g: any) => project(g.lat, g.lon) as P)];
  else if (e.type === 'relation') rings = assembleRings((e.members ?? []).filter((m: any) => m.type === 'way' && m.role !== 'inner' && m.geometry)
    .map((m: any) => m.geometry.filter(Boolean).map((g: any) => project(g.lat, g.lon) as P)));
  for (const r0 of rings) {
    if (r0.length < 4 || !r0.some(inBounds)) continue;
    const a = ringArea(r0);
    if (a < (t.name ? 1500 : 6000)) continue;
    const r = simplifyPts(r0, a > 200000 ? 6 : 3);
    if (r.length < 3) continue;
    const enc = [water ? 1 : 0, nameOf(a > 4000 ? t.name : undefined), Math.round(r[0][0]), Math.round(r[0][1])];
    for (let i = 1; i < r.length; i++) enc.push(Math.round(r[i][0]) - Math.round(r[i - 1][0]), Math.round(r[i][1]) - Math.round(r[i - 1][1]));
    areas.push(enc);
  }
}

const pois = LANDMARKS.map((l) => { const [x, z] = project(l.lat, l.lon); return [l.name, Math.round(x), Math.round(z)]; });
writeFileSync('public/map.json', JSON.stringify({ v: 1, names, nodes, ways: outWays, areas, pois }));
console.log(`Streets ${outWays.length}, nodes ${nodes.length / 2}, names ${names.length}, areas ${areas.length}; ${(statSync('public/map.json').size / 1e6).toFixed(2)} MB`);
