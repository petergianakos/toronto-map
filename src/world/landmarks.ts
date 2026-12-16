// Hand-made low-poly landmarks. All merged into one mesh with vertex colours.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { project } from './projection';
import { LANDMARKS } from './landmark-sites';
import { addStaticEdges } from './collision';
import { buildingMaterial } from './buildings';

const GRID = THREE.MathUtils.degToRad(17); // Toronto's street grid is turned ~17°

type Part = THREE.BufferGeometry;

// Materials for landmark parts (see buildings.ts): facade styles with windows, or plain photo materials.
export const M = { GLASS: 0, OFFICE: 1, BRICK: 2, STONE_WIN: 5, LIT_CONCRETE: 247, CONCRETE: 248, STONE: 249, RED_BRICK: 250, COPPER: 251, MIRROR: 252, PLAIN: 253 } as const;

/** Colour a part and give it a material. Wall coordinates (metres along the wall, height) are worked
 * out per triangle so photo textures and window grids land at the right size. Call before placing. */
function paint(g: THREE.BufferGeometry, hex: string, style: number = M.PLAIN): Part {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Uint8Array(n * 3);
  // linear bytes, same as the chunk geometry
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r * 255; arr[i * 3 + 1] = c.g * 255; arr[i * 3 + 2] = c.b * 255; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3, true));
  geo.deleteAttribute('uv');
  const fuv = new Float32Array(n * 2);
  const p = geo.attributes.position;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), nrm = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i + 2 < n; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); d.fromBufferAttribute(p, i + 2);
    nrm.subVectors(b, a).cross(t.subVectors(d, a)).normalize();
    t.set(-nrm.z, 0, nrm.x);
    if (t.lengthSq() < 1e-4) t.set(1, 0, 0); else t.normalize();
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? a : k === 1 ? b : d;
      fuv[(i + k) * 2] = v.x * t.x + v.z * t.z;
      fuv[(i + k) * 2 + 1] = v.y;
    }
  }
  geo.setAttribute('fuv', new THREE.BufferAttribute(fuv, 2));
  // window/facade styles only make sense on walls: flat tops get a gravel roof
  const st = new Uint8Array(n).fill(style);
  if (style < 246) {
    for (let i = 0; i + 2 < n; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); d.fromBufferAttribute(p, i + 2);
      nrm.subVectors(b, a).cross(t.subVectors(d, a)).normalize();
      if (Math.abs(nrm.y) > 0.9) {
        st[i] = st[i + 1] = st[i + 2] = 254;
        arr.fill(70, i * 3, i * 3 + 9); // neutral grey gravel
      }
    }
  }
  geo.setAttribute('style', new THREE.BufferAttribute(st, 1));
  return geo;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: string, ry = 0, style: number = M.PLAIN) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.rotateY(ry);
  g.translate(x, y + h / 2, z);
  return paint(g, hex, style);
};
const cyl = (rt: number, rb: number, h: number, seg: number, x: number, y: number, z: number, hex: string, style: number = M.PLAIN) => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(x, y + h / 2, z);
  return paint(g, hex, style);
};
/** A steep pyramid / hipped roof on a w x d rectangle. */
const hipRoof = (w: number, d: number, h: number, x: number, y: number, z: number, hex: string, ridge = 0, style: number = M.COPPER) => {
  const g = new THREE.BufferGeometry();
  const r = Math.min(ridge, w * 0.9) / 2;
  const v = [
    [-w / 2, 0, -d / 2], [w / 2, 0, -d / 2], [w / 2, 0, d / 2], [-w / 2, 0, d / 2], [-r, h, 0], [r, h, 0],
  ];
  const tris = [[0, 4, 1], [1, 4, 5], [1, 5, 2], [2, 5, 3], [3, 5, 4], [3, 4, 0]];
  const pos: number[] = [];
  for (const t of tris) for (const i of t) pos.push(v[i][0] + x, v[i][1] + y, v[i][2] + z);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paint(g, hex, style);
};
/** A prism from a flat (x, z) outline, from y to y + h. */
const prism = (pts: [number, number][], h: number, y: number, hex: string, style: number) => {
  const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  g.computeVertexNormals();
  return paint(g, hex, style);
};
/** A curved slab: part of a ring (inner radius r0, outer r1) from angle a0 to a1, h tall. */
const arcSlab = (r0: number, r1: number, a0: number, a1: number, h: number, y: number, hex: string, style: number, seg = 16) => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= seg; i++) { const a = a0 + ((a1 - a0) * i) / seg; pts.push([Math.cos(a) * r1, Math.sin(a) * r1]); }
  for (let i = seg; i >= 0; i--) { const a = a0 + ((a1 - a0) * i) / seg; pts.push([Math.cos(a) * r0, Math.sin(a) * r0]); }
  return prism(pts, h, y, hex, style);
};

function rectEdges(cx: number, cz: number, w: number, d: number, rot: number): number[] {
  const c = Math.cos(rot), s = Math.sin(rot);
  const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => [cx + x * c + z * s, cz - x * s + z * c]);
  const e: number[] = [];
  for (let i = 0; i < 4; i++) e.push(pts[i][0], pts[i][1], pts[(i + 1) % 4][0], pts[(i + 1) % 4][1]);
  return e;
}
function circleEdges(cx: number, cz: number, r: number, seg = 16): number[] {
  const e: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2, b = ((i + 1) / seg) * Math.PI * 2;
    e.push(cx + Math.cos(a) * r, cz + Math.sin(a) * r, cx + Math.cos(b) * r, cz + Math.sin(b) * r);
  }
  return e;
}

// a point offset (ox, oz) in a landmark's own frame, in world coordinates
function local(x: number, z: number, ox: number, oz: number): [number, number] {
  const c = Math.cos(GRID), s = Math.sin(GRID);
  return [x + ox * c + oz * s, z - ox * s + oz * c];
}

function place(parts: Part[], x: number, z: number, rot: number): Part[] {
  return parts.map((p) => { p.rotateY(rot); p.translate(x, 0, z); return p; });
}

function cnTower(): Part[] {
  const concrete = '#d6d0c4', glass = '#2c3640';
  const p: Part[] = [];
  // hexagonal core with three tapering wings (the Y-shaped shaft)
  p.push(cyl(4.2, 7.5, 335, 6, 0, 0, 0, concrete, M.LIT_CONCRETE));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
    const wing = new THREE.BoxGeometry(5, 330, 22, 1, 8, 1);
    const ps = wing.attributes.position;
    for (let k = 0; k < ps.count; k++) {
      // taper: wide at the base, flush with the core near the top
      const t = (ps.getY(k) + 165) / 330;
      const zz = ps.getZ(k);
      ps.setZ(k, zz > 0 ? 11 * (1 - t) + 2 * t : zz);
      ps.setX(k, ps.getX(k) * (1 - 0.4 * t));
    }
    wing.translate(0, 165, 9);
    wing.rotateY(a);
    p.push(paint(wing, concrete, M.LIT_CONCRETE));
  }
  // main pod: concrete ring, glass band of the observation decks, white top
  p.push(cyl(10, 5, 10, 16, 0, 322, 0, concrete, M.CONCRETE));
  p.push(cyl(19, 15, 7, 24, 0, 332, 0, '#efece6', M.CONCRETE));
  p.push(cyl(19.5, 19.5, 9, 24, 0, 339, 0, glass, M.MIRROR));
  p.push(cyl(17, 19.5, 5, 24, 0, 348, 0, '#efece6', M.CONCRETE));
  p.push(cyl(14, 17, 3, 24, 0, 353, 0, '#d0ccc4', M.CONCRETE));
  // upper shaft, SkyPod, antenna
  p.push(cyl(3.6, 3.8, 90, 6, 0, 356, 0, concrete, M.LIT_CONCRETE));
  p.push(cyl(6.5, 5.5, 8, 16, 0, 443, 0, glass, M.MIRROR));
  p.push(cyl(3.2, 6.5, 3, 16, 0, 451, 0, '#e8e4dc', M.CONCRETE));
  p.push(cyl(1.2, 2.4, 60, 8, 0, 454, 0, '#dcdad6'));
  p.push(cyl(0.4, 1.2, 40, 6, 0, 514, 0, '#c8c6c2'));
  return p;
}

function rogersCentre(): Part[] {
  const p: Part[] = [];
  p.push(cyl(102, 104, 32, 32, 0, 0, 0, '#d9d4c8', M.CONCRETE));
  const dome = new THREE.SphereGeometry(104, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(1, 0.34, 1);
  dome.translate(0, 31, 0);
  p.push(paint(dome, '#eef0f2'));
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    p.push(box(3, 30, 3, Math.cos(a) * 105, 0, Math.sin(a) * 105, '#a8a296', 0, M.CONCRETE));
  }
  return p;
}

function unionStation(): Part[] {
  // Beaux-Arts front on Front St: long stone wings, a taller central hall, 22 giant columns
  const stone = '#cdbf9f';
  const p: Part[] = [
    box(230, 21, 50, 0, 0, 0, stone, 0, M.STONE_WIN),
    box(86, 29, 42, 0, 0, 2, '#c4b594', 0, M.STONE_WIN),
    box(232, 2.2, 52, 0, 21, 0, '#ddd2b6', 0, M.STONE),       // cornice
    box(88, 2.4, 44, 0, 29, 2, '#ddd2b6', 0, M.STONE),
    box(140, 3.2, 7, 0, 17.5, -28.5, '#e2d8bc', 0, M.STONE),   // entablature over the columns
    box(140, 1.2, 9, 0, 0, -28.5, '#bfb293', 0, M.STONE),      // steps
  ];
  for (let i = 0; i < 22; i++) p.push(cyl(1.05, 1.2, 16.3, 12, -66 + i * 6.3, 1.2, -29, '#e6dcc2', M.STONE));
  p.push(box(240, 8, 110, 0, 0, 60, '#8a8478', 0, M.CONCRETE)); // train shed
  return p;
}

function scotiabankArena(): Part[] {
  const p: Part[] = [box(150, 26, 110, 0, 0, 0, '#b88a6a', 0, M.RED_BRICK)];
  const roof = new THREE.CylinderGeometry(70, 70, 150, 12, 1, false, -Math.PI / 4, Math.PI / 2);
  roof.rotateZ(Math.PI / 2);
  roof.scale(1, 0.25, 1);
  roof.translate(0, 26 - 70 * 0.25 * Math.cos(Math.PI / 4), 0);
  p.push(paint(roof, '#c8ccd2'));
  p.push(box(60, 22, 6, 0, 0, -58, '#7aa6c8', 0, M.MIRROR)); // glass atrium
  return p;
}

function oldCityHall(): Part[] {
  // Romanesque sandstone, steep roofs, the clock tower looking down Bay St
  const stone = '#9a7f69', roof = '#4d5a58', copper = '#6e9a88';
  const p: Part[] = [
    box(100, 22, 18, 0, 0, -32, stone, 0, M.STONE_WIN),   // Queen St front
    box(100, 22, 18, 0, 0, 32, stone, 0, M.STONE_WIN),
    box(18, 22, 82, 41, 0, 0, stone, 0, M.STONE_WIN),
    box(18, 22, 82, 41, 0, 0, stone, 0, M.STONE_WIN),
    hipRoof(100, 18, 9, 0, 22, -32, roof, 80, M.COPPER),
    hipRoof(100, 18, 9, 0, 22, 32, roof, 80, M.COPPER),
    hipRoof(18, 82, 9, 41, 22, 0, roof, 0, M.COPPER),
    hipRoof(18, 82, 9, 41, 22, 0, roof, 0, M.COPPER),
  ];
  // corner pavilions with tall pyramid roofs
  for (const [x, z] of [[-44, -35], [44, -35], [-44, 35], [44, 35]]) {
    p.push(box(16, 26, 16, x, 0, z, stone, 0, M.STONE_WIN), hipRoof(16, 16, 12, x, 26, z, roof));
  }
  // clock tower: square stone shaft, clock stage, copper spire
  p.push(box(12, 62, 12, 0, 0, 41, stone, 0, M.STONE_WIN));
  p.push(box(13.5, 8, 13.5, 0, 62, 41, '#a68b74', 0, M.STONE));
  for (const [dx, dz, ry] of [[0, -6.9, 0], [0, 6.9, 0], [-6.9, 0, Math.PI / 2], [6.9, 0, Math.PI / 2]]) {
    p.push(cyl(2.6, 2.6, 0.3, 20, 0, 0, 0, '#f2ecd8').rotateX(Math.PI / 2).rotateY(ry).translate(dx, 66, 41 + dz) as Part);
  }
  p.push(hipRoof(13.5, 13.5, 30, 0, 70, 41, copper));
  for (const [x, z] of [[-6, 47], [6, 47], [-6, 35], [6, 35]]) p.push(cyl(0.2, 1.4, 9, 6, x, 70, z, copper, M.COPPER));
  return p;
}

function newCityHall(): Part[] {
  // two curved towers around the saucer-shaped council chamber, on a podium, with Nathan Phillips Square
  const concrete = '#cfcbc2';
  const p: Part[] = [];
  const cz = -20; // towers stand north of the square
  p.push(box(130, 9, 70, 0, 0, cz, '#bdb8ae', 0, M.CONCRETE)); // podium
  // west tower (20 floors) and east tower (27 floors): ribbed concrete backs, glass inner faces
  p.push(arcSlab(52, 58, Math.PI - 0.72, Math.PI + 0.72, 79, 0, concrete, M.CONCRETE).translate(0, 0, cz) as Part);
  p.push(arcSlab(44, 52, Math.PI - 0.72, Math.PI + 0.72, 79, 0, '#6f8796', M.GLASS).translate(0, 0, cz) as Part);
  p.push(arcSlab(52, 58, -0.8, 0.8, 99, 0, concrete, M.CONCRETE).translate(0, 0, cz) as Part);
  p.push(arcSlab(44, 52, -0.8, 0.8, 99, 0, '#6f8796', M.GLASS).translate(0, 0, cz) as Part);
  // the "saucer"
  const saucer = new THREE.SphereGeometry(24, 28, 10);
  saucer.scale(1, 0.3, 1);
  saucer.translate(0, 15, cz);
  p.push(paint(saucer, '#e4e0d8', M.CONCRETE), cyl(5, 6, 8, 12, 0, 9, cz, '#bdb8ae', M.CONCRETE));
  // Nathan Phillips Square: paving, reflecting pool, the three Freedom Arches
  p.push(box(140, 0.25, 95, 0, 0, 62, '#b9b4aa', 0, M.CONCRETE));
  p.push(box(64, 0.35, 26, 0, 0, 70, '#2f5c78'));
  for (const ax of [-22, 0, 22]) {
    const arc = new THREE.TorusGeometry(13, 0.9, 6, 24, Math.PI);
    arc.scale(0.85, 1, 1);
    arc.translate(ax, 0.3, 70);
    p.push(paint(arc, '#e6e3dc', M.CONCRETE));
  }
  return p;
}

function royalYork(): Part[] {
  // château-style hotel: stone wings stepping up to a central block with steep green roofs
  const stone = '#c4b08e', copper = '#5f8f7c';
  const p: Part[] = [
    box(110, 30, 60, 0, 0, 0, stone, 0, M.STONE_WIN),
    box(64, 62, 34, 0, 0, 6, stone, 0, M.STONE_WIN),
    box(22, 74, 38, -26, 0, 6, stone, 0, M.STONE_WIN),
    box(22, 74, 38, 26, 0, 6, stone, 0, M.STONE_WIN),
    box(28, 92, 30, 0, 0, 6, stone, 0, M.STONE_WIN),
    hipRoof(110, 60, 8, 0, 30, 0, '#58645f', 60),
    hipRoof(22, 38, 14, -26, 74, 6, copper),
    hipRoof(22, 38, 14, 26, 74, 6, copper),
    hipRoof(28, 30, 26, 0, 92, 6, copper, 8),
    box(5, 6, 5, 0, 115, 6, copper, 0, M.COPPER),
  ];
  return p;
}

function gooderham(): Part[] {
  // the "Flatiron": a red-brick wedge pointing west, copper-roofed with a round corner turret
  const brick = '#8c3d2c';
  const wedge: [number, number][] = [[-18, 0], [16, -10.5], [16, 10.5]];
  return [
    prism(wedge, 17, 0, brick, M.BRICK),
    prism([[-15.5, 0], [14.5, -9], [14.5, 9]], 4.5, 17, '#4f7c6c', M.COPPER),
    cyl(3.4, 3.4, 20, 16, -16.5, 0, 0, brick, M.BRICK),
    cyl(0.4, 3.6, 7, 16, -16.5, 20, 0, '#4f7c6c', M.COPPER),
  ];
}

function royalBankPlaza(): Part[] {
  // two triangular towers of gold mirror glass (the glass really has gold in it) joined by a banking hall
  const gold = '#d8a640';
  const tri = (s: number): [number, number][] => {
    // a triangle with notched (saw-tooth) faces
    const pts: [number, number][] = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 - Math.PI / 2, b = ((i + 1) / 3) * Math.PI * 2 - Math.PI / 2;
      const ax = Math.cos(a) * s, az = Math.sin(a) * s, bx = Math.cos(b) * s, bz = Math.sin(b) * s;
      for (let k = 0; k < 4; k++) {
        const t0 = k / 4, t1 = (k + 0.5) / 4;
        pts.push([ax + (bx - ax) * t0, az + (bz - az) * t0]);
        const mx = ax + (bx - ax) * t1, mz = az + (bz - az) * t1, l = Math.hypot(mx, mz);
        pts.push([mx * (1 - 2.5 / l), mz * (1 - 2.5 / l)]);
      }
    }
    return pts;
  };
  return [
    prism(tri(34), 180, 0, gold, M.MIRROR).translate(-12, 0, 32) as Part,
    prism(tri(28), 112, 0, gold, M.MIRROR).translate(14, 0, -34) as Part,
    box(40, 30, 22, 0, 0, 0, gold, 0.4, M.MIRROR),
  ];
}

// Yonge-Dundas: screens and billboards on the buildings around the crossing, in the grid frame
// (x east along Dundas, z south along Yonge). [x, z, angle (0 faces south), width, height, bottom]
// Yonge-Dundas: screens on the buildings around the crossing, in the grid frame
// (x east along Dundas, z south along Yonge). [x, z, angle (0 faces south), width, height, bottom]
const BOARDS: [number, number, number, number, number, number][] = [
  // north-east corner: the big stacked screens facing Yonge and the square
  [12.2, -31, -Math.PI / 2, 22, 10, 9], [12.2, -31, -Math.PI / 2, 22, 10, 20.5], [12.2, -16, -Math.PI / 2, 5, 18, 6],
  [38, -12.2, 0, 20, 9, 12], [56, -12.2, 0, 8, 14, 8],
  // north-west corner
  [-12.2, -32, Math.PI / 2, 16, 8, 11], [-12.2, -16, Math.PI / 2, 5, 12, 7], [-34, -12.2, 0, 14, 7, 9],
  // south-west corner (the mall)
  [-12.2, 34, Math.PI / 2, 18, 8, 9], [-36, 12.2, Math.PI, 14, 7, 13],
  // around the square
  [56.2, 30, -Math.PI / 2, 24, 12, 7], [35, 47.2, Math.PI, 18, 9, 9],
];

function yongeDundas(): Part[] {
  const p: Part[] = [box(42, 0.3, 33, 35, 0, 30.5, '#a7a39c', 0, M.STONE)];
  // the buildings the screens hang on
  p.push(box(50, 34, 46, 38, 0, -36, '#3a4450', 0, M.GLASS)); // north-east
  p.push(box(14, 3, 46, 20, 34, -36, '#22262c', 0, M.PLAIN));
  p.push(box(42, 22, 38, -34, 0, -32, '#9a5a44', 0, M.BRICK)); // north-west
  p.push(box(58, 27, 70, -42, 0, 48, '#7f98a8', 0, M.GLASS)); // south-west (mall)
  p.push(box(22, 24, 40, 68, 0, 32, '#b8b0a2', 0, M.OFFICE)); // east of the square
  p.push(box(44, 20, 20, 35, 0, 57.5, '#8c8478', 0, M.OFFICE)); // south of the square
  // dark frames behind the screens
  for (const [x, z, a, w, h, y] of BOARDS) {
    const f = box(w + 0.8, h + 0.8, 0.7, 0, y - 0.4, -0.4, '#1d1f22', 0, M.PLAIN);
    f.rotateY(a); f.translate(x, 0, z); p.push(f);
  }
  return p;
}

// Original, made-up ads (no real brands). Drawn once into a 2x4 atlas, each screen cycles through them.
const ADS: [string, string, string, string][] = [
  ['LAKESHORE COLA', 'ice cold since 1923', '#d81e2a', '#ffd23f'],
  ['SKYLINE AIRWAYS', 'fly the 6ix', '#0d3b8c', '#7fd3ff'],
  ['POUTINE PALACE', 'extra curds. always.', '#f2a516', '#5a2a0a'],
  ['NORTHERN LIGHTS', 'music festival  -  july', '#14082e', '#5cffb0'],
  ['416 FM', 'the sound of the city', '#111111', '#ff3d8b'],
  ['MAPLE MOBILE', 'unlimited data, eh', '#e8e8e8', '#c8102e'],
  ['STREETCAR', 'sneakers that go the distance', '#00a6a6', '#ffffff'],
  ['DON VALLEY', 'cinema  -  now showing', '#3a0d0d', '#ffcc66'],
];

function adAtlas(): THREE.CanvasTexture {
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W * 2; c.height = H * 4;
  const g = c.getContext('2d')!;
  ADS.forEach(([title, tag, bg, fg], i) => {
    const x0 = (i % 2) * W, y0 = Math.floor(i / 2) * H;
    const grad = g.createLinearGradient(x0, y0, x0 + W, y0 + H);
    grad.addColorStop(0, bg);
    grad.addColorStop(1, shade(bg, -0.35));
    g.fillStyle = grad;
    g.fillRect(x0, y0, W, H);
    // a simple graphic: a big soft circle and a stripe
    g.globalAlpha = 0.25;
    g.fillStyle = fg;
    g.beginPath(); g.arc(x0 + W * 0.82, y0 + H * 0.35, H * 0.42, 0, Math.PI * 2); g.fill();
    g.fillRect(x0, y0 + H * 0.78, W, H * 0.06);
    g.globalAlpha = 1;
    g.fillStyle = fg;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    let size = 74;
    g.font = `900 ${size}px Arial Black, Impact, sans-serif`;
    while (g.measureText(title).width > W - 60 && size > 30) { size -= 4; g.font = `900 ${size}px Arial Black, Impact, sans-serif`; }
    g.fillText(title, x0 + 30, y0 + H * 0.42);
    g.font = `italic 600 30px Arial, sans-serif`;
    g.fillText(tag, x0 + 32, y0 + H * 0.66);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function shade(hex: string, k: number) {
  const col = new THREE.Color(hex);
  return '#' + col.multiplyScalar(1 + k).getHexString();
}

const screens: { mat: THREE.MeshBasicMaterial; tex: THREE.Texture; ad: number; offset: number }[] = [];

function addBoards(parent: THREE.Object3D, cx: number, cz: number) {
  const atlas = adAtlas();
  const geo = new THREE.PlaneGeometry(1, 1);
  BOARDS.forEach(([x, z, a, w, h, y], i) => {
    const tex = atlas.clone();
    tex.repeat.set(0.5, 0.25);
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: true });
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(w, h, 1);
    const [wx, wz] = local(cx, cz, x, z);
    m.position.set(wx, y + h / 2, wz);
    m.rotation.y = a + GRID;
    parent.add(m);
    screens.push({ mat, tex, ad: -1, offset: i * 3 });
  });
}

/** Cycle the ads and brighten the screens at night. */
export function updateLandmarks(time: number, night: number) {
  const k = 0.85 + night * 0.55;
  for (const s of screens) {
    const ad = Math.floor((time + s.offset) / 7) % ADS.length;
    if (ad !== s.ad) {
      s.ad = ad;
      s.tex.offset.set((ad % 2) * 0.5, 1 - 0.25 - Math.floor(ad / 2) * 0.25);
    }
    s.mat.color.setScalar(k);
  }
}

function melLastman(): Part[] {
  const p: Part[] = [];
  // North York Civic Centre (west) - stepped
  p.push(box(70, 14, 50, -55, 0, -10, '#d4cfc4'), box(56, 8, 40, -55, 14, -10, '#c8c2b6'), box(36, 6, 28, -55, 22, -10, '#7fa4c0'));
  // the square with its pool
  p.push(box(90, 0.4, 70, 30, 0, 0, '#cfc3ae'));
  p.push(cyl(16, 16, 0.6, 20, 30, 0, 0, '#3f86c0'));
  p.push(box(4, 14, 4, 70, 0, -30, '#b0a898'));
  return p;
}

function yorkdale(): Part[] {
  const wall = '#d8d0c0', glass = '#8fc0dc';
  const p: Part[] = [];
  p.push(box(420, 12, 60, 0, 0, 0, wall), box(60, 12, 260, -100, 0, 0, wall), box(60, 12, 200, 120, 0, 30, wall));
  p.push(box(420, 4, 20, 0, 12, 0, glass), box(20, 4, 260, -100, 12, 0, glass), box(20, 4, 200, 120, 12, 30, glass));
  p.push(box(90, 18, 90, -200, 0, 0, '#c4b8a4'), box(90, 18, 90, 200, 0, 0, '#c4b8a4'), box(80, 16, 80, -100, 0, -150, '#b8b0a0'));
  return p;
}

const BUILDERS: Record<string, { parts: () => Part[]; edges: (x: number, z: number) => number[] }> = {
  'cn-tower': { parts: cnTower, edges: (x, z) => circleEdges(x, z, 16, 8) },
  'old-city-hall': { parts: oldCityHall, edges: (x, z) => rectEdges(x, z, 104, 86, GRID) },
  'city-hall': {
    parts: newCityHall,
    edges: (x, z) => [...rectEdges(...local(x, z, 0, -20), 130, 70, GRID), ...rectEdges(...local(x, z, -55, -20), 14, 80, GRID), ...rectEdges(...local(x, z, 55, -20), 14, 90, GRID)],
  },
  'royal-york': { parts: royalYork, edges: (x, z) => rectEdges(x, z, 110, 60, GRID) },
  gooderham: { parts: gooderham, edges: (x, z) => rectEdges(x, z, 34, 16, GRID) },
  'royal-bank-plaza': { parts: royalBankPlaza, edges: (x, z) => [...circleEdges(...local(x, z, -12, 32), 26, 6), ...circleEdges(...local(x, z, 14, -34), 22, 6)] },
  'yonge-dundas': {
    parts: yongeDundas,
    edges: (x, z) => [
      ...rectEdges(...local(x, z, 38, -36), 50, 46, GRID),
      ...rectEdges(...local(x, z, -34, -32), 42, 38, GRID),
      ...rectEdges(...local(x, z, -42, 48), 58, 70, GRID),
      ...rectEdges(...local(x, z, 68, 32), 22, 40, GRID),
      ...rectEdges(...local(x, z, 35, 57.5), 44, 20, GRID),
    ],
  },
  'rogers-centre': { parts: rogersCentre, edges: (x, z) => circleEdges(x, z, 106, 24) },
  'union-station': { parts: unionStation, edges: (x, z) => rectEdges(x, z, 230, 50, GRID) },
  'scotiabank-arena': { parts: scotiabankArena, edges: (x, z) => rectEdges(x, z, 150, 110, GRID) },
  nycc: { parts: melLastman, edges: (x, z) => rectEdges(...local(x, z, -55, -10), 70, 50, GRID) },
  yorkdale: {
    parts: yorkdale,
    edges: (x, z) => [
      ...rectEdges(...local(x, z, 0, 0), 420, 60, GRID),
      ...rectEdges(...local(x, z, -100, 0), 60, 260, GRID),
      ...rectEdges(...local(x, z, 120, 30), 60, 200, GRID),
      ...rectEdges(...local(x, z, -200, 0), 90, 90, GRID),
      ...rectEdges(...local(x, z, 200, 0), 90, 90, GRID),
    ],
  },
};

export function createLandmarks(scene: THREE.Scene) {
  const all: Part[] = [];
  let boardSite: [number, number] | null = null;
  for (const l of LANDMARKS) {
    const b = BUILDERS[l.id];
    if (!b) continue;
    const [x, z] = project(l.lat, l.lon);
    all.push(...place(b.parts(), x, z, GRID));
    addStaticEdges(b.edges(x, z));
    if (l.id === 'yonge-dundas') boardSite = [x, z];
  }
  const geo = mergeGeometries(all, false)!;
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, buildingMaterial);
  mesh.name = 'landmarks';
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  if (boardSite) addBoards(mesh, boardSite[0], boardSite[1]);
  scene.add(mesh);
  return mesh;
}
