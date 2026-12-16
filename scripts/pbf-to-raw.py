"""Converts an OpenStreetMap .pbf extract into the same raw tiles `npm run fetch` makes.

Use this when the Overpass servers are busy or blocked:
  curl -o data/raw/pbf/Toronto.osm.pbf https://download.bbbike.org/osm/bbbike/Toronto/Toronto.osm.pbf
  pip install osmium
  python3 scripts/pbf-to-raw.py data/raw/pbf/Toronto.osm.pbf
Then run `npm run bake -- full` as usual.
"""
import json, re, sys, os, math
import osmium

FULL = (43.635, -79.55, 43.80, -79.30)  # south, west, north, east (same as src/world/projection.ts)
TILE_LAT, TILE_LON = 0.018, 0.025         # same grid as scripts/fetch-osm.ts
MARGIN = 0.01
COAST = (43.55, -79.65, 43.70, -79.20)
OUT = 'data/raw'

S, W, N, E = FULL
def inside(lat, lon, b=(S - MARGIN, W - MARGIN, N + MARGIN, E + MARGIN)):
    return b[0] <= lat <= b[2] and b[1] <= lon <= b[3]

GREEN_LEISURE = {'park', 'golf_course', 'pitch', 'garden'}
GREEN_LANDUSE = {'forest', 'grass', 'meadow', 'recreation_ground', 'cemetery'}
RAIL = {'rail', 'subway', 'light_rail', 'tram'}
PLACES = {'neighbourhood', 'suburb', 'quarter'}

def wanted_area(t):
    if t.get('building', 'no') != 'no' or t.get('building:part', 'no') != 'no':
        return True
    if t.get('natural') == 'water' and t.get('name') != 'Lake Ontario':
        return True
    if t.get('leisure') in GREEN_LEISURE or t.get('landuse') in GREEN_LANDUSE:
        return True
    return t.get('natural') in ('wood', 'scrub')

def pt(loc):
    return {'lat': round(loc.lat, 7), 'lon': round(loc.lon, 7)}

class LakeMembers(osmium.SimpleHandler):
    """Lake Ontario is one huge multipolygon. In a clipped extract it can't be assembled,
    so we keep its shoreline pieces (and island rings) and close the lake in the bake."""
    def __init__(self):
        super().__init__()
        self.roles = {}

    def relation(self, r):
        if r.tags.get('name') == 'Lake Ontario' and r.tags.get('natural') == 'water':
            for m in r.members:
                if m.type == 'w':
                    self.roles[m.ref] = m.role or 'outer'

class H(osmium.SimpleHandler):
    def __init__(self, lake_roles):
        super().__init__()
        self.lake_roles = lake_roles
        self.tiles = {}
        self.extras = []
        self.n = 0

    def put(self, lat, lon, el):
        r = math.floor((lat - S) / TILE_LAT)
        c = math.floor((lon - W) / TILE_LON)
        self.tiles.setdefault((r, c), []).append(el)
        self.n += 1

    def node(self, n):
        t = n.tags
        point = t.get('natural') == 'tree' or t.get('highway') in ('street_lamp', 'traffic_signals')
        if point and n.location.valid() and inside(n.location.lat, n.location.lon):
            keep = {k: t[k] for k in ('natural', 'highway', 'height', 'leaf_type') if k in t}
            self.put(n.location.lat, n.location.lon, {'type': 'node', 'id': n.id, 'lat': round(n.location.lat, 7), 'lon': round(n.location.lon, 7), 'tags': keep})
            return
        if t.get('place') in PLACES and 'name' in t and n.location.valid() and inside(n.location.lat, n.location.lon):
            self.extras.append({'type': 'node', 'id': n.id, 'lat': n.location.lat, 'lon': n.location.lon,
                                'tags': {'name': t['name'], 'place': t['place']}})

    def way(self, w):
        t = w.tags
        kind = None
        if 'highway' in t and t.get('area') != 'yes':
            kind = 'tile'
        elif t.get('railway') in RAIL or t.get('natural') == 'tree_row':
            kind = 'tile'
        elif t.get('natural') == 'coastline' or w.id in self.lake_roles:
            kind = 'coast'
        if not kind:
            return
        try:
            geom = [pt(n.location) for n in w.nodes if n.location.valid()]
        except osmium.InvalidLocationError:
            return
        if len(geom) < 2:
            return
        box = (S - MARGIN, W - MARGIN, N + MARGIN, E + MARGIN) if kind == 'tile' else COAST
        hit = next((g for g in geom if inside(g['lat'], g['lon'], box)), None)
        if not hit:
            return
        el = {'type': 'way', 'id': w.id, 'tags': dict(t), 'geometry': geom}
        if kind == 'coast':
            el['tags'] = {'natural': 'coastline', 'role': self.lake_roles.get(w.id, 'outer')}
            self.extras.append(el)
        else:
            self.put(hit['lat'], hit['lon'], el)

    def area(self, a):
        t = a.tags
        if not wanted_area(t):
            return
        members = []
        first = None
        try:
            for outer in a.outer_rings():
                g = [pt(n.location) for n in outer]
                members.append({'type': 'way', 'role': 'outer', 'geometry': g})
                first = first or g[0]
                for inner in a.inner_rings(outer):
                    members.append({'type': 'way', 'role': 'inner', 'geometry': [pt(n.location) for n in inner]})
        except osmium.InvalidLocationError:
            return
        if not first or not inside(first['lat'], first['lon']):
            return
        self.put(first['lat'], first['lon'], {'type': 'relation', 'id': f'area{a.id}', 'tags': dict(t), 'members': members})

def main():
    src = sys.argv[1] if len(sys.argv) > 1 else 'data/raw/pbf/Toronto.osm.pbf'
    os.makedirs(OUT, exist_ok=True)
    lake = LakeMembers()
    lake.apply_file(src)
    h = H(lake.roles)
    h.apply_file(src, locations=True)
    for f in os.listdir(OUT):
        if f.startswith('tile_') and f.endswith('.json'):
            os.remove(os.path.join(OUT, f))
    for (r, c), els in h.tiles.items():
        with open(f'{OUT}/tile_{r}_{c}.json', 'w') as fh:
            json.dump({'elements': els}, fh, separators=(',', ':'))
    with open(f'{OUT}/extras.json', 'w') as fh:
        json.dump({'elements': h.extras}, fh, separators=(',', ':'))
    print(f'{h.n} elements in {len(h.tiles)} tiles, {len(h.extras)} extras')

main()
