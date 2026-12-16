// Downloads raw OpenStreetMap data from Overpass, one ~2 km tile at a time.
// Usage: npm run fetch -- [downtown|full] [--force]
// Output: data/raw/tile_<row>_<col>.json and data/raw/extras.json (coastline + place names)
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { AREAS } from '../src/world/projection.ts';

const ENDPOINTS = ['https://overpass-api.de/api/interpreter'];
const TILE_DEG_LAT = 0.018; // ~2 km
const TILE_DEG_LON = 0.025; // ~2 km at Toronto's latitude
const PAUSE_MS = 6000;
const OUT = 'data/raw';

const area = (process.argv[2] ?? 'downtown') as keyof typeof AREAS;
const force = process.argv.includes('--force');
if (!AREAS[area]) throw new Error(`Unknown area ${area}`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function tileQuery(s: number, w: number, n: number, e: number) {
  const b = `${s},${w},${n},${e}`;
  return `[out:json][timeout:240][maxsize:1073741824];
(
  way["building"](${b});
  relation["building"](${b});
  way["highway"](${b});
  way["natural"="water"](${b});
  relation["natural"="water"]["name"!="Lake Ontario"](${b});
  way["leisure"~"^(park|golf_course|pitch|garden)$"](${b});
  relation["leisure"="park"](${b});
  way["railway"~"^(rail|subway|light_rail|tram)$"](${b});
  way["landuse"~"^(forest|grass|meadow|recreation_ground|cemetery)$"](${b});
  relation["landuse"="forest"](${b});
  way["natural"~"^(wood|scrub)$"](${b});
  relation["natural"="wood"](${b});
);
out geom qt;`;
}

function extrasQuery() {
  const [s, w, n, e] = AREAS.full;
  // Coastline is fetched wider so the lake can be closed off to the south.
  return `[out:json][timeout:240];
(
  way["natural"="coastline"](43.55,-79.65,43.70,-79.20);
  node["place"~"^(neighbourhood|suburb|quarter)$"](${s - 0.01},${w - 0.01},${n + 0.01},${e + 0.01});
);
out geom qt;`;
}

async function overpass(query: string): Promise<any> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'toronto-map-bake/0.1' },
        body: 'data=' + encodeURIComponent(query),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      const json = JSON.parse(text);
      if (json.remark && /timed out|runtime error|out of memory/i.test(json.remark)) throw new Error(json.remark);
      return json;
    } catch (err) {
      lastErr = err;
      const wait = 15000 * (attempt + 1);
      console.warn(`  attempt ${attempt + 1} failed (${(err as Error).message}); retrying in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

function isGood(file: string) {
  if (!existsSync(file)) return false;
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(j.elements) && j.elements.length > 0;
  } catch {
    return false;
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const [S, W, N, E] = AREAS[area];
  // Tiles are aligned to the full map grid so downtown tiles get reused by the full fetch.
  const [FS, FW] = AREAS.full;
  const r0 = Math.floor((S - FS) / TILE_DEG_LAT), r1 = Math.ceil((N - FS) / TILE_DEG_LAT);
  const c0 = Math.floor((W - FW) / TILE_DEG_LON), c1 = Math.ceil((E - FW) / TILE_DEG_LON);
  const jobs: [number, number][] = [];
  for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) jobs.push([r, c]);
  console.log(`Fetching ${jobs.length} tiles for "${area}"`);

  const extras = `${OUT}/extras.json`;
  if (force || !isGood(extras)) {
    console.log('extras (coastline + neighbourhood names)');
    writeFileSync(extras, JSON.stringify(await overpass(extrasQuery())));
    await sleep(PAUSE_MS);
  }

  let i = 0;
  for (const [r, c] of jobs) {
    i++;
    const file = `${OUT}/tile_${r}_${c}.json`;
    if (!force && isGood(file)) { console.log(`[${i}/${jobs.length}] ${file} (cached)`); continue; }
    const s = FS + r * TILE_DEG_LAT, w = FW + c * TILE_DEG_LON;
    const t0 = Date.now();
    const json = await overpass(tileQuery(s, w, s + TILE_DEG_LAT, w + TILE_DEG_LON));
    writeFileSync(file, JSON.stringify(json));
    console.log(`[${i}/${jobs.length}] ${file}: ${json.elements.length} elements in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    if (json.elements.length === 0) console.warn('  WARNING: empty tile (will be retried next run)');
    await sleep(PAUSE_MS);
  }
  console.log('Done.');
}

main().catch((e) => { console.error(e); process.exit(1); });
