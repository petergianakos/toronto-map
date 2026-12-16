# Packs the CC0 photo textures (Poly Haven, downloaded into data/tex-src) into two atlases + normal maps.
# Usage: python3 scripts/make-textures.py   (downloads are listed in README "Credits")
import json, os
from PIL import Image, ImageStat

SRC = 'data/tex-src'
OUT = 'public/tex'
CELL = 512
WALLS = ['red_brick_03', 'brick_4', 'factory_brick', 'sandstone_blocks_05', 'concrete_wall_008', 'beige_wall_001', 'grey_roof_tiles_02', 'concrete_floor_02']
GROUND = ['asphalt_02', 'concrete_pavement', 'leafy_grass', 'concrete_floor_02']

def atlas(names, cols, rows, kind):
    img = Image.new('RGB', (CELL * cols, CELL * rows))
    for i, n in enumerate(names):
        t = Image.open(f'{SRC}/{n}_{kind}.jpg').convert('RGB').resize((CELL, CELL), Image.LANCZOS)
        img.paste(t, ((i % cols) * CELL, (i // cols) * CELL))
    return img

means = {}
for name, cols, rows, names in [('walls', 4, 2, WALLS), ('ground', 2, 2, GROUND)]:
    atlas(names, cols, rows, 'Diffuse').save(f'{OUT}/{name}.jpg', quality=86)
    atlas(names, cols, rows, 'nor_gl').save(f'{OUT}/{name}_n.jpg', quality=90)
    # average colour of each texture (linear 0-1), so the shader can re-tint a photo to a building's colour
    lin = lambda c: (c / 255) / 12.92 if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4
    means[name] = [[round(lin(v), 4) for v in ImageStat.Stat(Image.open(f'{SRC}/{n}_Diffuse.jpg').convert('RGB').resize((64, 64))).mean] for n in names]
print(json.dumps(means))
for f in sorted(os.listdir(OUT)): print(f, os.path.getsize(f'{OUT}/{f}') // 1024, 'KB')
