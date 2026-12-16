// Photo textures (CC0, Poly Haven) packed into two atlases by scripts/make-textures.py.
import * as THREE from 'three';

// order and real-world size (metres per repeat) must match scripts/make-textures.py
export const WALL_CELLS = { RED_BRICK: 0, BUFF_BRICK: 1, OLD_BRICK: 2, STONE: 3, CONCRETE: 4, STUCCO: 5, SLATE: 6, GRAVEL: 7 } as const;
export const WALL_SIZE = [1.5, 1.2, 1.5, 3.0, 2.7, 3.0, 2.0, 2.0];
export const WALL_MEAN = [[0.1451, 0.0878, 0.071], [0.3043, 0.1587, 0.0804], [0.2418, 0.1514, 0.0933], [0.4277, 0.3291, 0.2299], [0.2657, 0.2365, 0.1613], [0.3404, 0.2623, 0.1878], [0.1872, 0.1933, 0.1877], [0.1868, 0.1565, 0.104]];
export const GROUND_CELLS = { ASPHALT: 0, PAVEMENT: 1, GRASS: 2, CONCRETE: 3 } as const;
export const GROUND_SIZE = [7.0, 1.8, 2.5, 2.5];

const loader = new THREE.TextureLoader();
function load(name: string, color: boolean, aniso: number) {
  const t = loader.load(`${import.meta.env.BASE_URL}tex/${name}.jpg`);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export const textures = {
  walls: null as THREE.Texture | null,
  wallsN: null as THREE.Texture | null,
  ground: null as THREE.Texture | null,
  groundN: null as THREE.Texture | null,
};

export function loadTextures(renderer: THREE.WebGLRenderer) {
  const a = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  textures.walls = load('walls', true, a);
  textures.wallsN = load('walls_n', false, a);
  textures.ground = load('ground', true, a);
  textures.groundN = load('ground_n', false, a);
}

/** GLSL helper: sample one cell of an atlas (cols x rows) with seamless repeats and correct mip level. */
export const ATLAS_GLSL = `
vec4 atlasCell(sampler2D t, vec2 grid, float cell, vec2 uv) {
  // images load with flipY, so the atlas's top row is at v = 1
  vec2 o = vec2(mod(cell, grid.x), grid.y - 1.0 - floor(cell / grid.x)) / grid;
  vec2 sc = (1.0 / grid) * 0.97;
  vec2 f = fract(uv) * sc + 0.015 / grid;
  return textureGrad(t, o + f, dFdx(uv) * sc, dFdy(uv) * sc);
}
vec3 unpackN(vec4 t) { return normalize(t.xyz * 2.0 - 1.0); }
`;
