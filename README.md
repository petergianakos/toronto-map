# Toronto Drive

A drivable, low-poly Toronto in your browser, built from OpenStreetMap data. It works on phones, tablets and laptops with nothing to install.

![CN Tower at sunset](docs/screenshots/cn-rogers.png)

The map covers downtown, midtown and North York, from the lake up to Steeles. You start at Yonge & Front, pointing up Yonge St.

## Controls
| | Keyboard | Touch |
|---|---|---|
| Drive | W / ↑ | GAS |
| Brake / reverse | S / ↓ | BRAKE |
| Steer | A D / ← → | joystick |
| Handbrake drift | Space | DRIFT |
| Camera view | C | CAM |
| Map (tap to teleport) | M | MAP |
| Fast-forward time | N | ☀︎ |
| Free-fly debug camera | F (drag to look, Q/E down/up, Shift fast) | – |

Add `?quality=low|medium|high` to the URL to force a graphics level and `?debug` to show the frame rate.

## Run it locally
```bash
npm install
npm run dev
```

## Rebuilding the map data
The baked chunks in `public/` are committed, so you only need this to refresh the data.

Option A: OpenStreetMap extract (reliable)
```bash
curl -o data/raw/pbf/Toronto.osm.pbf --create-dirs https://download.bbbike.org/osm/bbbike/Toronto/Toronto.osm.pbf
pip install osmium
python3 scripts/pbf-to-raw.py data/raw/pbf/Toronto.osm.pbf
```
Option B: Overpass API (`npm run fetch -- full`, slow, and the public servers are often busy)

Then:
```bash
NODE_OPTIONS=--max-old-space-size=8192 npm run bake -- full
```

## How it works
- `scripts/bake.ts` projects OSM data to metres (origin near Yonge & King), simplifies it, and writes one small JSON file per 500 m chunk plus `public/index.json` (chunk list, major roads, lake, place names).
- The game streams a 5×5 ring of chunks around the car (3×3 on phones). Chunk meshes are built in Web Workers and merged to about 2 draw calls per chunk.
- Collision uses a uniform grid of building wall edges. The car slides along walls, and the lake is off-limits.
- Graphics quality is picked per device and steps down automatically if the frame rate drops.

## Deploying
Pushing to `main` runs `.github/workflows/deploy.yml`, which builds and publishes to GitHub Pages. One-time setup: repo **Settings → Pages → Source: GitHub Actions**.

## Credits
Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the ODbL. Surface photo textures (brick, stone, concrete, asphalt, grass, roofs) are from [Poly Haven](https://polyhaven.com), released under CC0. All models, other art and code are original; billboard ads are invented.
