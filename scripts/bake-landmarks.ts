// Copies the real OpenStreetMap outlines the hand-made landmarks are built on into public/landmarks.json.
// Usage: npm run bake:landmarks   (then `npm run bake -- full` so the city leaves those buildings out)
// Output: { [landmarkId]: { [osmKey]: { o: [x, z, ...] outer ring, i: [[...]] holes, h, mh, rh, rd } } }
// Coordinates are metres from the landmark's lat/lon (x east, z south), rounded to 0.1 m.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { project } from '../src/world/projection.ts';
import { LANDMARKS } from '../src/world/landmark-sites.ts';

type P = [number, number];
const RAW = process.env.RAW_DIR ?? 'data/raw';
const want = new Map<string, string>(); // osm key -> landmark id
for (const l of LANDMARKS) for (const k of l.osm ?? []) want.set(k, l.id);

const found = new Map<string, any>();
const allParts: any[] = []; // every building:part, for landmarks that take the 3D pieces inside their outline
for (const f of readdirSync(RAW).filter((f) => f.startsWith('tile_'))) {
  for (const e of JSON.parse(readFileSync(`${RAW}/${f}`, 'utf8')).elements) {
    const k = `${e.type}/${e.id}`;
    if (want.has(k) && !found.has(k)) found.set(k, e);
    const bp = e.tags?.['building:part'];
    if (bp && bp !== 'no' && !found.has(k)) { found.set(k, e); allParts.push(e); }
  }
}

const proj = (g: { lat: number; lon: number }): P => project(g.lat, g.lon);
const key = (p: P) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
function openRing(r: P[]) {
  return r.length > 1 && key(r[0]) === key(r[r.length - 1]) ? r.slice(0, -1) : r;
}
function assemble(lines: P[][]): P[][] {
  const pool = lines.filter((l) => l.length > 1).map((l) => l.slice());
  const rings: P[][] = [];
  while (pool.length) {
    let cur = pool.pop()!;
    for (let guard = 0; key(cur[0]) !== key(cur[cur.length - 1]) && guard < 10000; guard++) {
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
const area = (r: P[]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
};
const num = (v?: string) => {
  const n = parseFloat(v ?? '');
  return isFinite(n) ? n : undefined;
};

const inRing = (p: P, r: P[]) => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < ((r[j][0] - r[i][0]) * (p[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
  return inside;
};
function outerRings(e: any): P[][] {
  if (e.type === 'way') return [openRing(e.geometry.map(proj))];
  const ms = (e.members ?? []).filter((m: any) => m.type === 'way' && m.geometry && m.role !== 'inner');
  return assemble(ms.map((m: any) => m.geometry.filter(Boolean).map(proj)));
}
const centroid = (r: P[]): P => [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];

const out: Record<string, Record<string, any>> = {};
for (const l of LANDMARKS) {
  if (!l.osm) continue;
  const [cx, cz] = project(l.lat, l.lon);
  const rel = (r: P[]) => r.flatMap(([x, z]) => [Math.round((x - cx) * 10) / 10, Math.round((z - cz) * 10) / 10]);
  const site: Record<string, any> = (out[l.id] = {});
  const keys = [...l.osm];
  if (l.parts) {
    // the building's own 3D pieces: every building:part standing inside its outline
    const main = found.get(l.osm[0]);
    const mainRing = main ? outerRings(main)[0] : undefined;
    if (mainRing) for (const e of allParts) {
      const r = outerRings(e)[0];
      if (r && r.length >= 3 && inRing(centroid(r), mainRing)) keys.push(`${e.type}/${e.id}`);
    }
  }
  for (const k of keys) {
    const e = found.get(k);
    if (!e) { console.warn(`missing ${k} (${l.id})`); continue; }
    let outer: P[][], inner: P[][] = [];
    if (e.type === 'way') outer = [openRing(e.geometry.map(proj))];
    else {
      const ms = (e.members ?? []).filter((m: any) => m.type === 'way' && m.geometry);
      outer = assemble(ms.filter((m: any) => m.role !== 'inner').map((m: any) => m.geometry.filter(Boolean).map(proj)));
      inner = assemble(ms.filter((m: any) => m.role === 'inner').map((m: any) => m.geometry.filter(Boolean).map(proj)));
    }
    outer.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
    if (!outer.length) continue;
    const t = e.tags ?? {};
    site[k] = {
      name: t.name, o: rel(outer[0]), i: inner.map(rel),
      h: num(t.height) ?? (((num(t['building:levels']) ?? NaN) * 3.4) || undefined), mh: num(t.min_height) ?? (((num(t['building:min_level']) ?? 0) * 3.4) || undefined), rh: num(t['roof:height']), rd: num(t['roof:direction']),
      rs: t['roof:shape'], bp: ['yes', 'no', undefined].includes(t['building:part']) ? undefined : t['building:part'], ro: t['roof:orientation'], bc: t['building:colour'], rc: t['roof:colour'], rm: t['roof:material'], bm: t['building:material'],
      part: k !== l.osm[0] && !!t['building:part'] ? 1 : undefined,
    };
  }
  console.log(`${l.id}: ${Object.keys(site).length} outlines`);
}
writeFileSync('public/landmarks.json', JSON.stringify(out));
