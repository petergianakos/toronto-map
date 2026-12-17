// Turns raw OSM (data/raw) into small per-chunk files the game streams.
// Usage: npm run bake -- [downtown|full]
// Output: public/tiles/{cx}_{cz}.json and public/index.json
//
// Chunk file format (all coordinates are integer decimetres relative to the chunk's
// north-west corner, and each ring/line is delta-encoded: x0,z0,dx1,dz1,...):
//   b: buildings  [heightDm, type, minHeightDm, roofShape, roofHeightDm, wallColour, roofColour, ...ring]
//                 (colours are 0xRRGGBB or -1; roof shapes: see ROOF_SHAPES)
//   t: trees      [x, z, x, z, ...]   k: street lamps   s: traffic signals (same layout, not delta-encoded)
//   r: roads      [class, ...line]
//   l: rails      [kind, ...line]
//   w: water      [[...outer], [...hole], ...]
//   g: green      [kind, [...outer], [...hole], ...]
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { AREAS, CHUNK_SIZE, project, chunkKey } from '../src/world/projection.ts';
import { LANDMARKS } from '../src/world/landmark-sites.ts';

type P = [number, number];
type Ring = P[];

const RAW = process.env.RAW_DIR ?? 'data/raw';
const area = (process.argv[2] ?? 'downtown') as keyof typeof AREAS;
if (!AREAS[area]) throw new Error(`Unknown area ${area}`);

// ---------- helpers ----------
const proj = (g: { lat: number; lon: number }): P => project(g.lat, g.lon);

function parseLength(v?: string): number | undefined {
  if (!v) return undefined;
  const m = v.replace(',', '.').match(/[\d.]+/);
  if (!m) return undefined;
  let n = parseFloat(m[0]);
  if (/ft|'/.test(v)) n *= 0.3048;
  return isFinite(n) && n > 0 && n < 700 ? n : undefined;
}

const BUILDING_TYPES: Record<string, number> = {
  house: 0, detached: 0, semidetached_house: 0, terrace: 0, residential: 0, apartments: 0, bungalow: 0, dormitory: 0,
  commercial: 1, office: 1, retail: 1, hotel: 1, supermarket: 1, kiosk: 1,
  industrial: 2, warehouse: 2, garage: 2, garages: 2, shed: 2, roof: 2, parking: 2, carport: 2, service: 2, hangar: 2,
  church: 3, school: 3, university: 3, college: 3, hospital: 3, civic: 3, public: 3, government: 3, train_station: 3,
  cathedral: 3, chapel: 3, mosque: 3, synagogue: 3, temple: 3, stadium: 3, museum: 3, fire_station: 3, transportation: 3,
};
const DEFAULT_HEIGHT: Record<string, number> = {
  house: 7, detached: 7, semidetached_house: 7, terrace: 8, bungalow: 5, residential: 9, apartments: 24, dormitory: 15,
  commercial: 11, office: 30, retail: 7, hotel: 40, supermarket: 7, kiosk: 3,
  industrial: 9, warehouse: 9, garage: 3, garages: 3, shed: 3, roof: 4, parking: 12, carport: 3, service: 4, hangar: 10,
  church: 16, cathedral: 25, school: 11, university: 18, college: 15, hospital: 30, civic: 14, public: 12,
  government: 16, train_station: 14, stadium: 25, museum: 18,
};

function buildingHeight(t: Record<string, string>): number {
  const h = parseLength(t.height);
  if (h) return h;
  const lv = parseFloat(t['building:levels']);
  if (isFinite(lv) && lv > 0 && lv < 200) return lv * 3.2 + (parseFloat(t['roof:levels']) || 0) * 2;
  return DEFAULT_HEIGHT[t.building] ?? DEFAULT_HEIGHT[t['building:part']] ?? 8;
}

// 0 flat, 1 gabled, 2 hipped, 3 pyramidal, 4 skillion, 5 dome
const ROOF_SHAPES: Record<string, number> = {
  flat: 0, gabled: 1, saltbox: 1, gambrel: 1, round: 1, hipped: 2, 'half-hipped': 2, side_hipped: 2, mansard: 2,
  'hipped-and-gabled': 2, quadruple_saltbox: 2, pyramidal: 3, cone: 3, skillion: 4, dome: 5, onion: 5,
};
const NAMED_COLOURS: Record<string, number> = {
  white: 0xf2f0ea, black: 0x2a2a2a, grey: 0x9a9a98, gray: 0x9a9a98, darkgrey: 0x5a5a5a, darkgray: 0x5a5a5a, lightgrey: 0xc8c8c4,
  lightgray: 0xc8c8c4, silver: 0xc0c0c0, red: 0xa8453a, darkred: 0x7a2e28, brown: 0x7a5a42, maroon: 0x6e2e2a, beige: 0xd8c8a8,
  tan: 0xc8a878, cream: 0xeee4c8, yellow: 0xd8c070, orange: 0xc87840, blue: 0x5a7ea8, lightblue: 0x9ab8d0, darkblue: 0x34486a,
  green: 0x6a8a5a, darkgreen: 0x3a5a3a, teal: 0x4a8a8a, pink: 0xd8a0a0, purple: 0x7a5a8a, gold: 0xc8a850, sandybrown: 0xd4a46a,
  brick: 0xa0523d, glass: 0x7f9fb4,
};
function parseColour(v?: string): number {
  if (!v) return -1;
  const s = v.trim().toLowerCase().replace(/[\s_-]/g, '');
  if (NAMED_COLOURS[s] !== undefined) return NAMED_COLOURS[s];
  const m = s.match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/);
  if (!m) return -1;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return parseInt(h, 16);
}
function minHeight(t: Record<string, string>): number {
  const h = parseLength(t.min_height);
  if (h) return h;
  const lv = parseFloat(t['building:min_level']);
  return isFinite(lv) && lv > 0 ? lv * 3.2 : 0;
}

const ROAD_CLASS: Record<string, number> = {
  motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4,
  residential: 5, unclassified: 5, living_street: 5, road: 5,
  service: 6, motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 7, tertiary_link: 7, pedestrian: 8,
};

function signedArea(r: Ring) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
}

function simplify(pts: P[], tol: number): P[] {
  if (pts.length < 3) return pts;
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
  return pts.filter((_, i) => keep[i]);
}

function simplifyRing(r: Ring, tol: number): Ring {
  if (r.length < 4) return r;
  // split ring at its farthest point so DP keeps the shape
  let far = 0, best = -1;
  for (let i = 1; i < r.length; i++) {
    const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2;
    if (d > best) { best = d; far = i; }
  }
  const a = simplify(r.slice(0, far + 1), tol);
  const b = simplify([...r.slice(far), r[0]], tol);
  return [...a, ...b.slice(1, -1)];
}

function openRing(pts: P[]): Ring {
  const r = pts.slice();
  if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
  return r;
}

// Join way pieces into rings (for multipolygon relations).
function assembleRings(lines: P[][]): Ring[] {
  const key = (p: P) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const pool = lines.filter((l) => l.length > 1).map((l) => l.slice());
  const rings: Ring[] = [];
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
    if (cur.length >= 4) rings.push(openRing(cur));
  }
  return rings;
}

// Sutherland–Hodgman polygon clip to an axis-aligned rectangle.
function clipRing(ring: Ring, x0: number, z0: number, x1: number, z1: number): Ring {
  let out = ring;
  const edges: [(p: P) => boolean, (a: P, b: P) => P][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= z0, (a, b) => [a[0] + ((b[0] - a[0]) * (z0 - a[1])) / (b[1] - a[1]), z0]],
    [(p) => p[1] <= z1, (a, b) => [a[0] + ((b[0] - a[0]) * (z1 - a[1])) / (b[1] - a[1]), z1]],
  ];
  for (const [inside, cut] of edges) {
    if (!out.length) break;
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[(i + input.length - 1) % input.length], b = input[i];
      if (inside(b)) {
        if (!inside(a)) out.push(cut(a, b));
        out.push(b);
      } else if (inside(a)) out.push(cut(a, b));
    }
  }
  return out;
}

// Clip a polyline to a rectangle (Liang–Barsky per segment), returning pieces.
function clipLine(line: P[], x0: number, z0: number, x1: number, z1: number): P[][] {
  const pieces: P[][] = [];
  let cur: P[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i], [bx, bz] = line[i + 1];
    const dx = bx - ax, dz = bz - az;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dz, az - z0], [dz, z1 - az]] as const) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; }
      else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
    }
    if (!ok) { if (cur.length > 1) pieces.push(cur); cur = []; continue; }
    const A: P = [ax + dx * t0, az + dz * t0], B: P = [ax + dx * t1, az + dz * t1];
    if (!cur.length) cur.push(A);
    cur.push(B);
    if (t1 < 1) { if (cur.length > 1) pieces.push(cur); cur = []; }
  }
  if (cur.length > 1) pieces.push(cur);
  return pieces;
}

function bbox(pts: P[]) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, z] of pts) { if (x < a) a = x; if (z < b) b = z; if (x > c) c = x; if (z > d) d = z; }
  return [a, b, c, d];
}

function encode(pts: P[], ox: number, oz: number, scale = 10): number[] {
  const out: number[] = [];
  let px = 0, pz = 0;
  for (let i = 0; i < pts.length; i++) {
    const x = Math.round((pts[i][0] - ox) * scale), z = Math.round((pts[i][1] - oz) * scale);
    if (i > 0 && x === px && z === pz) continue;
    out.push(i === 0 ? x : x - px, i === 0 ? z : z - pz);
    px = x; pz = z;
  }
  return out;
}

// ---------- load raw ----------
if (!existsSync(RAW)) throw new Error('No raw data. Run `npm run fetch` first.');
const seen = new Set<string>();
const elements: any[] = [];
for (const f of readdirSync(RAW).filter((f) => f.startsWith('tile_'))) {
  const j = JSON.parse(readFileSync(`${RAW}/${f}`, 'utf8'));
  for (const e of j.elements) {
    const k = e.type + e.id;
    if (seen.has(k)) continue;
    seen.add(k);
    elements.push(e);
  }
}
console.log(`Loaded ${elements.length} unique elements`);

const [S, W, N, E] = AREAS[area];
const [minX, maxZ] = project(S, W);
const [maxX, minZ] = project(N, E);
const cx0 = Math.floor(minX / CHUNK_SIZE), cx1 = Math.floor(maxX / CHUNK_SIZE);
const cz0 = Math.floor(minZ / CHUNK_SIZE), cz1 = Math.floor(maxZ / CHUNK_SIZE);

type Chunk = { b: number[][]; r: number[][]; l: number[][]; w: number[][][]; g: any[]; t: number[]; k: number[]; s: number[] };
const chunks = new Map<string, Chunk>();
function chunk(cx: number, cz: number): Chunk | null {
  if (cx < cx0 || cx > cx1 || cz < cz0 || cz > cz1) return null;
  const k = chunkKey(cx, cz);
  let c = chunks.get(k);
  if (!c) chunks.set(k, (c = { b: [], r: [], l: [], w: [], g: [], t: [], k: [], s: [] }));
  return c;
}

function forChunks(pts: P[], fn: (cx: number, cz: number, x0: number, z0: number, x1: number, z1: number) => void) {
  const [a, b, c, d] = bbox(pts);
  for (let cx = Math.floor(a / CHUNK_SIZE); cx <= Math.floor(c / CHUNK_SIZE); cx++)
    for (let cz = Math.floor(b / CHUNK_SIZE); cz <= Math.floor(d / CHUNK_SIZE); cz++)
      fn(cx, cz, cx * CHUNK_SIZE, cz * CHUNK_SIZE, (cx + 1) * CHUNK_SIZE, (cz + 1) * CHUNK_SIZE);
}

function addPolygon(rings: Ring[], tol: number, put: (c: Chunk, enc: number[][], cx: number, cz: number) => void) {
  const simp = rings.map((r) => simplifyRing(r, tol)).filter((r) => r.length >= 3);
  if (!simp.length) return;
  forChunks(simp[0], (cx, cz, x0, z0, x1, z1) => {
    const c = chunk(cx, cz);
    if (!c) return;
    const clipped = simp.map((r) => clipRing(r, x0, z0, x1, z1));
    if (clipped[0].length < 3 || Math.abs(signedArea(clipped[0])) < 1) return;
    put(c, clipped.filter((r) => r.length >= 3).map((r) => encode(r, x0, z0)), cx, cz);
  });
}

function addLine(line: P[], tol: number, put: (c: Chunk, enc: number[]) => void) {
  const simp = simplify(line, tol);
  forChunks(simp, (cx, cz, x0, z0, x1, z1) => {
    const c = chunk(cx, cz);
    if (!c) return;
    for (const piece of clipLine(simp, x0, z0, x1, z1)) {
      const enc = encode(piece, x0, z0);
      if (enc.length >= 4) put(c, enc);
    }
  });
}

const landmarkSites = LANDMARKS.map((l) => ({ ...l, p: project(l.lat, l.lon) }));
// the real outlines hand-made landmarks are built on (npm run bake:landmarks)
const landmarkRings: Ring[] = [];
if (existsSync('public/landmarks.json')) {
  const lm = JSON.parse(readFileSync('public/landmarks.json', 'utf8'));
  for (const l of landmarkSites) for (const f of Object.values<any>(lm[l.id] ?? {})) {
    const r: Ring = [];
    for (let i = 0; i < f.o.length; i += 2) r.push([f.o[i] + l.p[0], f.o[i + 1] + l.p[1]]);
    landmarkRings.push(r);
  }
}
const nearLandmark = (p: P) =>
  landmarkSites.some((l) => (p[0] - l.p[0]) ** 2 + (p[1] - l.p[1]) ** 2 < l.clear * l.clear) ||
  landmarkRings.some((r) => pointInRing(p, r));

const minimapRoads: number[][] = [];
let nBuild = 0, nRoad = 0, nSkip = 0;

function relationRings(e: any) {
  const outer: P[][] = [], inner: P[][] = [];
  for (const m of e.members ?? []) {
    if (m.type !== 'way' || !m.geometry) continue;
    const pts = m.geometry.filter(Boolean).map(proj) as P[];
    (m.role === 'inner' ? inner : outer).push(pts);
  }
  return { outer: assembleRings(outer), inner: assembleRings(inner) };
}

// ---------- buildings & building parts ----------
// OSM 3D convention: when a building has building:part pieces, the pieces describe its
// real shape (towers on podiums etc.) and the outline itself isn't drawn.
interface Solid { ring: Ring; cen: P; area: number; t: Record<string, string>; part: boolean }
const solids: Solid[] = [];
for (const e of elements) {
  const t = e.tags ?? {};
  const isPart = !!t['building:part'] && t['building:part'] !== 'no';
  if (!isPart && !(t.building && t.building !== 'no')) continue;
  if (e.type === 'way' && !e.geometry) continue;
  if (t.location === 'underground' || (t.building === 'construction' && !t.height)) { nSkip++; continue; }
  const outers = e.type === 'way' ? [openRing(e.geometry.map(proj))] : relationRings(e).outer;
  for (const ring0 of outers) {
    if (ring0.length < 3) continue;
    const ring = simplifyRing(ring0, 0.3);
    const area = Math.abs(signedArea(ring));
    if (ring.length < 3 || area < (isPart ? 4 : 12)) { nSkip++; continue; }
    let sx = 0, sz = 0;
    for (const p of ring) { sx += p[0]; sz += p[1]; }
    solids.push({ ring, cen: [sx / ring.length, sz / ring.length], area, t, part: isPart });
  }
}
const pointInRing = (p: P, r: Ring) => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < ((r[j][0] - r[i][0]) * (p[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
  return inside;
};
const partGrid = new Map<string, Solid[]>();
for (const s of solids) if (s.part) {
  const k = `${Math.floor(s.cen[0] / 50)},${Math.floor(s.cen[1] / 50)}`;
  (partGrid.get(k) ?? partGrid.set(k, []).get(k)!).push(s);
}
function hasParts(b: Solid) {
  const [a, c, d, e] = bbox(b.ring);
  let covered = 0;
  for (let gx = Math.floor(a / 50); gx <= Math.floor(d / 50); gx++)
    for (let gz = Math.floor(c / 50); gz <= Math.floor(e / 50); gz++)
      for (const p of partGrid.get(`${gx},${gz}`) ?? []) if (pointInRing(p.cen, b.ring)) covered += p.area;
  return covered > b.area * 0.4;
}
const HOUSEY = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow']);
for (const s of solids) {
  const t = s.t;
  if (!s.part && hasParts(s)) continue;
  if (nearLandmark(s.cen)) { nSkip++; continue; }
  const h = buildingHeight(t);
  const minH = Math.min(minHeight(t), h - 1);
  const btype = t.building && t.building !== 'yes' ? t.building : t['building:part'];
  const type = BUILDING_TYPES[btype] ?? BUILDING_TYPES[t.building] ?? 4;
  let roof = ROOF_SHAPES[t['roof:shape']] ?? -1;
  // Toronto's houses have pitched roofs even when nobody tagged them
  if (roof < 0) roof = (HOUSEY.has(t.building) || (t.building === 'yes' && s.area < 160 && h <= 10)) && !s.part ? 1 : 0;
  const roofH = parseLength(t['roof:height']) ?? (parseFloat(t['roof:levels']) ? parseFloat(t['roof:levels']) * 2.5 : 0);
  const [cx, cz] = [Math.floor(s.cen[0] / CHUNK_SIZE), Math.floor(s.cen[1] / CHUNK_SIZE)];
  const c = chunk(cx, cz);
  if (!c) continue;
  c.b.push([
    Math.round(h * 10), type, Math.round(Math.max(0, minH) * 10), roof, Math.round(roofH * 10),
    parseColour(t['building:colour'] ?? t.colour), parseColour(t['roof:colour']),
    ...encode(s.ring, cx * CHUNK_SIZE, cz * CHUNK_SIZE),
  ]);
  nBuild++;
}

// ---------- point features: trees, street lamps, traffic signals ----------
function addPoint(p: P, key: 't' | 'k' | 's') {
  const cx = Math.floor(p[0] / CHUNK_SIZE), cz = Math.floor(p[1] / CHUNK_SIZE);
  const c = chunk(cx, cz);
  if (c) c[key].push(Math.round((p[0] - cx * CHUNK_SIZE) * 10), Math.round((p[1] - cz * CHUNK_SIZE) * 10));
}
for (const e of elements) {
  const t = e.tags ?? {};
  if (e.type === 'node') {
    const p = project(e.lat, e.lon);
    if (t.natural === 'tree') addPoint(p, 't');
    else if (t.highway === 'street_lamp') addPoint(p, 'k');
    else if (t.highway === 'traffic_signals') addPoint(p, 's');
  } else if (t.natural === 'tree_row' && e.geometry) {
    const line: P[] = e.geometry.map(proj);
    for (let i = 0; i + 1 < line.length; i++) {
      const len = Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
      for (let d = 0; d < len; d += 9) addPoint([line[i][0] + ((line[i + 1][0] - line[i][0]) * d) / len, line[i][1] + ((line[i + 1][1] - line[i][1]) * d) / len], 't');
    }
  }
}

for (const e of elements) {
  const t = e.tags ?? {};
  if (e.type === 'way' && !e.geometry) continue;
  if (e.type === 'node' || t['building:part'] || (t.building && t.building !== 'no') || t.natural === 'tree_row') continue;
  const pts: P[] = e.type === 'way' ? e.geometry.map(proj) : [];

  if (t.highway && e.type === 'way') {
    const cls = ROAD_CLASS[t.highway];
    if (cls === undefined || t.area === 'yes' || t.tunnel === 'yes' || t.tunnel === 'building_passage' || t.covered === 'yes') continue;
    addLine(pts, 0.8, (c, enc) => c.r.push([cls, ...enc]));
    nRoad++;
    if (cls <= 4 || cls === 7) {
      const s = simplify(pts, 4);
      minimapRoads.push([cls, ...encode(s, 0, 0, 1)]);
    }
    continue;
  }

  if (t.railway && e.type === 'way') {
    if (t.tunnel === 'yes' || t.service === 'yard' || t.service === 'siding') continue;
    const kind = t.railway === 'rail' ? 0 : t.railway === 'subway' ? 1 : 2;
    addLine(pts, 0.8, (c, enc) => c.l.push([kind, ...enc]));
    continue;
  }

  const isWater = t.natural === 'water' && t.tunnel !== 'yes';
  const greenKind =
    t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'recreation_ground' ? 0
    : t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub' ? 1
    : t.landuse === 'grass' || t.landuse === 'meadow' || t.landuse === 'cemetery' ? 2
    : t.leisure === 'golf_course' ? 3
    : t.leisure === 'pitch' ? 4
    : -1;
  if (!isWater && greenKind < 0) continue;

  let polys: Ring[][];
  if (e.type === 'way') {
    if (pts.length < 4) continue;
    polys = [[openRing(pts)]];
  } else {
    const { outer, inner } = relationRings(e);
    // Attach each hole to the outer ring whose bbox contains it.
    polys = outer.map((o) => {
      const [a, b, c, d] = bbox(o);
      return [o, ...inner.filter((h) => h[0][0] >= a && h[0][0] <= c && h[0][1] >= b && h[0][1] <= d)];
    });
  }
  for (const rings of polys) {
    if (isWater) addPolygon(rings, 1.5, (c, enc) => c.w.push(enc));
    else addPolygon(rings, 1.5, (c, enc) => c.g.push([greenKind, ...enc]));
  }
}

// ---------- lake from coastline ----------
const places: [string, number, number, number][] = [];
const lakeRings: Ring[] = [];
if (existsSync(`${RAW}/extras.json`)) {
  const ex = JSON.parse(readFileSync(`${RAW}/extras.json`, 'utf8'));
  const coast: P[][] = [];
  const islandPieces: P[][] = [];
  for (const e of ex.elements) {
    if (e.type === 'node' && e.tags?.name) {
      const [x, z] = project(e.lat, e.lon);
      places.push([e.tags.name, Math.round(x), Math.round(z), e.tags.place === 'suburb' ? 1 : 0]);
    } else if (e.type === 'way' && e.geometry) (e.tags?.role === 'inner' ? islandPieces : coast).push(e.geometry.map(proj));
  }
  // Chain the coastline pieces. OSM coastline has land on the left.
  const key = (p: P) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const pool = coast.slice();
  const chains: P[][] = [];
  while (pool.length) {
    let cur = pool.pop()!;
    for (let changed = true; changed; ) {
      changed = false;
      const end = key(cur[cur.length - 1]), start = key(cur[0]);
      if (end === start) break;
      const i = pool.findIndex((l) => key(l[0]) === end);
      if (i >= 0) { cur = cur.concat(pool.splice(i, 1)[0].slice(1)); changed = true; continue; }
      const j = pool.findIndex((l) => key(l[l.length - 1]) === start);
      if (j >= 0) { cur = pool.splice(j, 1)[0].concat(cur.slice(1)); changed = true; }
    }
    chains.push(cur);
  }
  const islands: Ring[] = assembleRings(islandPieces);
  let main: P[] | null = null;
  for (const c of chains) {
    if (key(c[0]) === key(c[c.length - 1])) islands.push(openRing(c));
    else if (!main || c.length > main.length) main = c;
  }
  if (main) {
    // Lake-relation pieces have no set direction; make the shore run east -> west.
    if (main[0][0] < main[main.length - 1][0]) main.reverse();
    // Mainland shore runs east -> west (land on the left = north). Close the lake far to the south.
    const farSouth = project(43.45, -79.4)[1];
    const ring: Ring = [...main, [main[main.length - 1][0], farSouth], [main[0][0], farSouth]];
    lakeRings.push(ring);
    console.log(`Lake: shoreline ${main.length} pts, ${islands.length} islands`);
    addPolygon([ring, ...islands], 2, (c, enc) => c.w.push(enc));
  } else console.warn('No coastline found: lake will be missing');
}

// ---------- write ----------
const OUTDIR = 'public/tiles';
rmSync(OUTDIR, { recursive: true, force: true });
mkdirSync(OUTDIR, { recursive: true });
const list: number[][] = [];
let total = 0;
for (const [k, c] of chunks) {
  if (!c.b.length && !c.r.length && !c.w.length && !c.g.length && !c.l.length && !c.t.length) continue;
  const json = JSON.stringify(c);
  writeFileSync(`${OUTDIR}/${k}.json`, json);
  const [cx, cz] = k.split('_').map(Number);
  list.push([cx, cz, json.length]);
  total += json.length;
}

const index = {
  v: 1,
  area,
  chunkSize: CHUNK_SIZE,
  bounds: [Math.round(minX), Math.round(minZ), Math.round(maxX), Math.round(maxZ)],
  chunks: list,
  roads: minimapRoads,
  lake: lakeRings.map((r) => encode(simplifyRing(r, 25), 0, 0, 1)),
  places,
  attribution: '© OpenStreetMap contributors',
};
writeFileSync('public/index.json', JSON.stringify(index));
console.log(`Buildings ${nBuild} (skipped ${nSkip}), roads ${nRoad}`);
console.log(`Wrote ${list.length} chunks, ${(total / 1e6).toFixed(1)} MB; index ${(statSync('public/index.json').size / 1e6).toFixed(2)} MB`);
