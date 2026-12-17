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
export const M = { GLASS: 0, OFFICE: 1, BRICK: 2, STONE_WIN: 5, STONE_HALL: 245, LIT_CONCRETE: 247, CONCRETE: 248, STONE: 249, RED_BRICK: 250, COPPER: 251, MIRROR: 252, PLAIN: 253 } as const;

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
/** A prism from a flat (x, z) outline, from y to y + h. */
const prism = (pts: [number, number][], h: number, y: number, hex: string, style: number) => {
  const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  g.computeVertexNormals();
  return paint(g, hex, style);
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

// ---------- CN Tower: the real layout from OpenStreetMap (three legs, main pod, SkyPod, antenna) ----------
const CN_LEGS = [45, 165, 285]; // compass bearings of the three legs
const CN_C: Pt = [-2.5, -3.2]; // the shaft's centre, metres east/south of the site point
const cnDir = (b: number): Pt => { const r = THREE.MathUtils.degToRad(b); return [Math.sin(r), -Math.cos(r)]; };
/** Half-width across the flats of the hexagonal core at height y. */
const cnCore = (y: number) => (y < 335 ? 8.6 - 1.6 * (y / 335) : 7 - 1.4 * Math.min(1, (y - 335) / 105));
/** One leg's cross-section at height y (world frame, around the shaft's centre). */
function cnLeg(b: number, y: number): Pt[] {
  const t = Math.min(1, y / 335);
  const [dx, dz] = cnDir(b), nx = -dz, nz = dx;
  const R = cnCore(y) + 0.4 + 18.4 * (1 - t) ** 1.45; // the legs sweep in, flush with the core near the pod
  const w = 4.3 - 1.5 * t, c = Math.min(1.6, w * 0.5), r0 = 3;
  const at = (r: number, s: number): Pt => [dx * r + nx * s, dz * r + nz * s];
  return [at(r0, w), at(R - c, w), at(R, w * 0.45), at(R, -w * 0.45), at(R - c, -w), at(r0, -w)];
}
function cnHex(y: number): Pt[] {
  const r = cnCore(y) / Math.cos(Math.PI / 6);
  return [0, 1, 2, 3, 4, 5].map((i) => cnDir(15 + i * 60).map((v) => v * r) as Pt);
}
/** Walls joining a stack of outlines (same point count), with a lid on top. */
function loft(levels: { y: number; pts: Pt[] }[], hex: string, style: number, lid = true): Part {
  const pos: number[] = [];
  const pts0 = levels[0].pts, n = pts0.length;
  const ccw = pts0.reduce((a, [x, z], i) => a + (pts0[(i + 1) % n][0] - x) * (pts0[(i + 1) % n][1] + z), 0) > 0;
  for (let k = 0; k + 1 < levels.length; k++) {
    const lo = levels[k], hi = levels[k + 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const A0 = [lo.pts[i][0], lo.y, lo.pts[i][1]], B0 = [lo.pts[j][0], lo.y, lo.pts[j][1]];
      const A1 = [hi.pts[i][0], hi.y, hi.pts[i][1]], B1 = [hi.pts[j][0], hi.y, hi.pts[j][1]];
      const quad = [A0, B0, B1, A0, B1, A1];
      if (!ccw) [quad[1], quad[2]] = [quad[2], quad[1]], [quad[4], quad[5]] = [quad[5], quad[4]];
      for (const v of quad) pos.push(...v);
    }
  }
  if (lid) {
    const top = levels[levels.length - 1];
    for (const t of THREE.ShapeUtils.triangulateShape(top.pts.map(([x, z]) => new THREE.Vector2(x, z)), [])) {
      const vs = t.map((i) => [top.pts[i][0], top.y, top.pts[i][1]]);
      const up = (vs[1][0] - vs[0][0]) * (vs[2][2] - vs[0][2]) - (vs[1][2] - vs[0][2]) * (vs[2][0] - vs[0][0]) < 0;
      for (const v of up ? vs : [vs[0], vs[2], vs[1]]) pos.push(...v);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paint(g, hex, style);
}

function cnTower(): Part[] {
  const concrete = '#d8d2c6', white = '#eeece6', glass = '#2f3c46', metal = '#b9bdc1';
  const p: Part[] = [];
  const ys = [0, 12, 30, 55, 85, 120, 160, 205, 250, 295, 335];
  // the hexagonal core and its three tapering legs (the Y-shaped shaft), lit in colour at night
  p.push(loft([...ys, 380, 440].map((y) => ({ y, pts: cnHex(y) })), concrete, M.LIT_CONCRETE));
  for (const b of CN_LEGS) p.push(loft(ys.map((y) => ({ y, pts: cnLeg(b, y) })), concrete, M.LIT_CONCRETE));
  // the glass-fronted lift shaft running up one face of the core
  {
    const [dx, dz] = cnDir(105), nx = -dz, nz = dx;
    const strip = (y: number): Pt[] => {
      const a = cnCore(y) + 0.05, a2 = a + 0.45, w = 1.35;
      return [[dx * a + nx * w, dz * a + nz * w], [dx * a2 + nx * w, dz * a2 + nz * w], [dx * a2 - nx * w, dz * a2 - nz * w], [dx * a - nx * w, dz * a - nz * w]];
    };
    p.push(loft([4, 335].map((y) => ({ y, pts: strip(y) })), '#3f4e5a', M.MIRROR));
  }
  // ground floor: the entrance building wrapped around the base
  p.push(cyl(15, 15.5, 7, 6, 0, 0, 0, '#c9c3b8', M.CONCRETE).rotateY(THREE.MathUtils.degToRad(15)) as Part);
  p.push(cyl(16, 16, 0.8, 6, 0, 7, 0, '#e6e2da', M.CONCRETE).rotateY(THREE.MathUtils.degToRad(15)) as Part);
  // main pod, bottom to top: concrete bracket, the white "doughnut" ring, open-air deck,
  // the two glass observation floors (LookOut, 360 Restaurant), and the grey metal crown
  p.push(cyl(21, 8.6, 10, 32, 0, 320, 0, concrete, M.CONCRETE));
  const torus = new THREE.TorusGeometry(20.5, 4.4, 10, 40);
  torus.rotateX(Math.PI / 2); torus.scale(1, 0.95, 1); torus.translate(0, 334, 0);
  p.push(paint(torus, white, M.CONCRETE));
  p.push(cyl(19.6, 19.6, 3.2, 32, 0, 338, 0, '#6b6f72', M.CONCRETE));
  p.push(cyl(21.6, 21.6, 0.35, 32, 0, 340.6, 0, white, M.CONCRETE));
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2; // railing posts round the outdoor deck
    p.push(box(0.12, 1.2, 0.12, Math.cos(a) * 21.4, 338.6, Math.sin(a) * 21.4, '#3a3d40'));
  }
  p.push(cyl(23.6, 21.4, 6, 32, 0, 341, 0, glass, M.MIRROR));
  p.push(cyl(23.9, 23.6, 1.6, 32, 0, 347, 0, white, M.CONCRETE));
  p.push(cyl(22.2, 23.9, 7.4, 32, 0, 348.6, 0, glass, M.MIRROR));
  p.push(cyl(21.2, 22.4, 2.2, 32, 0, 356, 0, white, M.CONCRETE));
  p.push(cyl(17.6, 21.0, 10, 32, 0, 358.2, 0, metal, M.CONCRETE));
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2; // the crown's vertical ribs
    const rib = new THREE.BoxGeometry(0.5, 10.1, 0.7);
    rib.rotateX(-0.33); rib.rotateY(-a + Math.PI / 2); rib.translate(Math.cos(a) * 19.4, 363.2, Math.sin(a) * 19.4);
    p.push(paint(rib, '#a4a8ac'));
  }
  p.push(cyl(14.5, 17.6, 2.4, 32, 0, 368.2, 0, '#c9ccce', M.CONCRETE));
  // SkyPod: a small glass drum near the top of the shaft
  p.push(cyl(11.6, 6.2, 4, 24, 0, 437.5, 0, concrete, M.CONCRETE));
  p.push(cyl(12.2, 11.6, 4.6, 24, 0, 441.5, 0, glass, M.MIRROR));
  p.push(cyl(12.3, 12.2, 1.4, 24, 0, 446.1, 0, white, M.CONCRETE));
  p.push(cyl(11.2, 12.2, 3.6, 24, 0, 447.5, 0, glass, M.MIRROR));
  p.push(cyl(7.5, 11.4, 3.6, 24, 0, 451.1, 0, white, M.CONCRETE));
  p.push(cyl(3.8, 7.5, 1.8, 16, 0, 454.7, 0, '#d0ceca', M.CONCRETE));
  // the antenna: stacked sections of shrinking width, red and white at the tip
  const tiers: [number, number, number, number, string][] = [
    [456, 495, 3.4, 3.0, '#dcdddf'], [495, 515, 2.3, 2.0, '#d4d6d8'], [515, 535, 1.4, 1.15, '#cfd1d3'], [535, 547, 0.75, 0.6, '#d0d2d4'],
  ];
  for (const [y0, y1, rb, rt, c] of tiers) {
    p.push(cyl(rt, rb, y1 - y0, 12, 0, y0, 0, c));
    for (let y = y0 + 5; y < y1 - 1; y += 6) p.push(cyl(rb * 1.06, rb * 1.06, 0.5, 12, 0, y, 0, '#b6b9bc'));
  }
  for (let k = 0; k < 3; k++) p.push(cyl(0.55 - k * 0.07, 0.6 - k * 0.07, 2, 8, 0, 547 + k * 2, 0, k % 2 ? '#f2f2f0' : '#c0392b'));
  p.push(cyl(0.12, 0.35, 0.6, 6, 0, 553, 0, '#c0392b'));
  // every part is drawn round the shaft in the world's own frame: undo the grid turn place() applies
  return p.map((g) => g.translate(CN_C[0], 0, CN_C[1]).rotateY(-GRID) as Part);
}
function cnEdges(x: number, z: number): number[] {
  const e: number[] = [];
  for (const pts of [cnHex(0), ...CN_LEGS.map((b) => cnLeg(b, 0))]) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      e.push(x + CN_C[0] + a[0], z + CN_C[1] + a[1], x + CN_C[0] + b[0], z + CN_C[1] + b[1]);
    }
  }
  return e;
}

/** The CN Tower's lights: lit observation floors, lift cabs riding the shaft, and blinking red beacons. */
const towerGlow: { warm: THREE.MeshBasicMaterial; red: THREE.MeshBasicMaterial; cabs: THREE.Mesh[]; cx: number; cz: number } = {
  warm: new THREE.MeshBasicMaterial({ color: '#ffcf8f', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: true }),
  red: new THREE.MeshBasicMaterial({ color: '#ff2a1a', toneMapped: false, fog: true }),
  cabs: [], cx: 0, cz: 0,
};
function cnLights(x: number, z: number): THREE.Object3D {
  const grp = new THREE.Group();
  grp.position.set(x + CN_C[0], 0, z + CN_C[1]);
  towerGlow.cx = x + CN_C[0]; towerGlow.cz = z + CN_C[1];
  const band = (rt: number, rb: number, h: number, y: number) => {
    const g = new THREE.CylinderGeometry(rt + 0.12, rb + 0.12, h * 0.8, 32, 1, true);
    g.translate(0, y + h / 2, 0);
    const m = new THREE.Mesh(g, towerGlow.warm);
    m.renderOrder = 3;
    grp.add(m);
  };
  band(23.6, 21.4, 6, 341); band(22.2, 23.9, 7.4, 348.6); band(12.2, 11.6, 4.6, 441.5); band(11.2, 12.2, 3.6, 447.5);
  const bulb = new THREE.SphereGeometry(0.7, 6, 4);
  const beacon = (bx: number, by: number, bz: number) => { const m = new THREE.Mesh(bulb, towerGlow.red); m.position.set(bx, by, bz); grp.add(m); };
  beacon(0, 553.8, 0); beacon(0, 535.5, 0); beacon(0, 515.5, 0); beacon(0, 495.5, 0);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; beacon(Math.cos(a) * 15, 370.8, Math.sin(a) * 15); }
  // two glass lift cabs riding up and down the shaft
  const cabGeo = new THREE.BoxGeometry(2.6, 3.2, 0.5);
  const cabMat = new THREE.MeshBasicMaterial({ color: '#fff1d0', toneMapped: false, fog: true });
  const [dx, dz] = cnDir(105);
  for (let i = 0; i < 2; i++) {
    const cab = new THREE.Mesh(cabGeo, cabMat);
    cab.rotation.y = Math.atan2(dx, dz);
    grp.add(cab);
    towerGlow.cabs.push(cab);
  }
  grp.rotation.y = 0;
  return grp;
}
function updateTower(time: number, night: number) {
  towerGlow.warm.opacity = 0.05 + night * 0.75;
  // beacons: steady by day (dim), slow blink at night
  const on = Math.sin(time * Math.PI * 0.75) > 0.2 ? 1 : 0.15;
  towerGlow.red.color.setRGB(1, 0.16, 0.1).multiplyScalar(night > 0.3 ? on * 1.6 : 0.55);
  const [dx, dz] = cnDir(105);
  towerGlow.cabs.forEach((cab, i) => {
    // a 58-second ride (about the real one), pausing at the bottom and at the LookOut
    const t = ((time / 70 + i * 0.5) % 1) * 2;
    const k = THREE.MathUtils.smoothstep(t < 1 ? t : 2 - t, 0.08, 0.92);
    const y = 3 + k * 330;
    const a = cnCore(y) + 0.6;
    cab.position.set(dx * a + (i ? 0.95 : -0.95) * dz * -1, y, dz * a + (i ? 0.95 : -0.95) * dx);
    cab.visible = night > 0.15;
  });
}

/** Split a site into its main outline(s) and its 3D pieces. */
function split(d: Site): { main: Outline[]; pieces: [string, Outline][] } {
  return { main: Object.values(d).filter((f) => !f.part), pieces: Object.entries(d).filter(([, f]) => f.part) };
}
const only = (pieces: [string, Outline][], keep: (f: Outline, k: string) => boolean): Site => Object.fromEntries(pieces.filter(([k, f]) => keep(f, k)));

function rogersCentre(d: Site): Part[] {
  // the concrete bowl, the glass-fronted hotel and offices on Front St, and the white retractable roof
  const { pieces } = split(d);
  const domeKey = pieces.find(([, f]) => f.rs === 'dome')?.[0];
  const p = osmPieces(only(pieces, (_, k) => k !== domeKey), { wall: '#cfcac0', roof: '#b9bcbd', copper: '#b9bcbd', style: M.CONCRETE });
  if (!domeKey) return p;
  const f = d[domeKey], pts = ring(f.o);
  const wall = (f.h ?? 86) - (f.rh ?? 54);
  p.push(slab(pts, wall, 0, '#d6d1c6', M.CONCRETE));
  // ribbed concrete pilasters all the way round
  for (const e of faces(pts, 6)) {
    const n = Math.max(1, Math.round(e.len / 11));
    const tx = -e.nz, tz = e.nx;
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) / n - 0.5) * e.len;
      p.push(box(1.6, wall + 0.6, 1.4, e.x + tx * t + e.nx * 0.6, 0, e.z + tz * t + e.nz * 0.6, '#bdb7ab', Math.atan2(e.nx, e.nz), M.CONCRETE));
    }
  }
  p.push(slab(pts, 1.4, wall, '#e4e0d8', M.CONCRETE)); // the ring beam the roof rides on
  const rh = f.rh ?? 54, y = wall + 1.4;
  p.push(apexRoof(pts, y, rh - 1.4, '#e8eaea', M.CONCRETE, true, false, 10));
  // the four roof panels: seams across the dome, and steel trusses along each panel
  const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  const R = (Math.max(...xs) - Math.min(...xs)) / 2, H = rh - 1.4;
  for (const s of [-0.55, -0.12, 0.3]) {
    const zo = s * R, k = Math.sqrt(1 - s * s);
    const arc = new THREE.TorusGeometry(R * k, 0.5, 4, 32, Math.PI);
    arc.scale(1, (H * k) / (R * k), 1);
    arc.translate(cx, y + 0.2, cz + zo);
    p.push(paint(arc, '#9fa4a6'));
  }
  for (let i = -6; i <= 6; i++) {
    const xo = (i / 7) * R, k = Math.sqrt(1 - (xo / R) ** 2);
    const arc = new THREE.TorusGeometry(R * k, 0.22, 3, 32, Math.PI);
    arc.scale(1, (H * k) / (R * k), 1);
    arc.rotateY(Math.PI / 2);
    arc.translate(cx + xo, y + 0.15, cz);
    p.push(paint(arc, '#c3c7c8'));
  }
  return p;
}

function scotiabankArena(d: Site): Part[] {
  // the bowl in dark metal under a curved silver roof, wrapped by the 1941 Postal Delivery Building's stone
  // walls on Bay St and the glass galleria facing Maple Leaf Square
  const { pieces } = split(d);
  const stone = only(pieces, (f) => f.bm === 'stone'), rest = only(pieces, (f) => f.bm !== 'stone');
  const p = osmPieces(rest, { wall: '#2d3236', roof: '#c4c9cd', copper: '#c4c9cd', style: M.PLAIN });
  p.push(...osmPieces(stone, { wall: '#d9ccb2', roof: '#9a9a96', copper: '#9a9a96', style: M.STONE_HALL, keepWall: true }));
  for (const f of Object.values(stone)) {
    // the post office's carved stone frieze along the top
    const pts = ring(f.o);
    p.push(slab(pts, 1.2, (f.h ?? 12) - 1.6, '#e6dcc8', M.STONE));
  }
  return p;
}

/** Blocky 3D letters (T, O, R, N) for the TORONTO sign: a list of [x0, y0, x1, y1] bars, letter 2 wide × 3 tall. */
const GLYPH: Record<string, number[][]> = {
  T: [[0, 2.55, 2, 3], [0.75, 0, 1.25, 2.55]],
  O: [[0, 0, 0.5, 3], [1.5, 0, 2, 3], [0.5, 0, 1.5, 0.45], [0.5, 2.55, 1.5, 3]],
  R: [[0, 0, 0.5, 3], [0.5, 2.55, 1.6, 3], [0.5, 1.3, 1.6, 1.75], [1.5, 1.6, 2, 2.75], [1.4, 0, 1.95, 1.3]],
  N: [[0, 0, 0.5, 3], [1.5, 0, 2, 3], [0.5, 2.1, 0.95, 2.6], [0.8, 1.3, 1.2, 2.2], [1.05, 0.4, 1.5, 1.3]],
};
function torontoSign(x: number, z: number): Part[] {
  const out: Part[] = [];
  const word = 'TORONTO', w = 2.6;
  word.split('').forEach((ch, i) => {
    const ox = x + (i - (word.length - 1) / 2) * w - 1;
    for (const [a, b, c, e] of GLYPH[ch]) out.push(box(c - a, e - b, 0.7, ox + (a + c) / 2, 0.4 + b, z, '#f2f0ea', 0, M.LIT_CONCRETE));
  });
  out.push(box(word.length * w + 1, 0.4, 1.4, x, 0, z, '#6d6a64', 0, M.CONCRETE));
  return out;
}

function newCityHall(d: Site): Part[] {
  // Viljo Revell's two curved towers (ribbed concrete backs, glass faces) cupping the council chamber "saucer",
  // on the podium, with Nathan Phillips Square, its pool and three Freedom Arches in front
  const { main, pieces } = split(d);
  const chamberKey = pieces.find(([, f]) => f.rs === 'dome')?.[0];
  const towers = only(pieces, (f, k) => k !== chamberKey && (f.h ?? 0) > 20);
  const small = only(pieces, (f, k) => k !== chamberKey && (f.h ?? 0) <= 20);
  const p: Part[] = [];
  // the square first, under everything: paving between the podium and Queen St
  p.push(slab([[-86, -2], [54, -2], [54, 176], [-86, 176]], 0.14, 0, '#bfbab0', M.CONCRETE));
  for (const f of main) {
    const pts = ring(f.o);
    p.push(slab(pts, (f.h ?? 8) - 1.2, 0, '#c9c4ba', M.CONCRETE), slab(pts, 1.2, (f.h ?? 8) - 1.2, '#e1ddd4', M.CONCRETE));
    p.push(slab(shrink(pts, 1.5), 0.5, f.h ?? 8, '#7d8a62', M.CONCRETE)); // the podium roof garden
  }
  p.push(...osmPieces(towers, { wall: '#d3cfc6', roof: '#8d8f8e', copper: '#8d8f8e', style: M.CONCRETE }));
  p.push(...osmPieces(small, { wall: '#c9c4ba', roof: '#8d8f8e', copper: '#8d8f8e', style: M.CONCRETE }));
  if (chamberKey) {
    // the saucer: a shallow bowl underneath, a white dome on top, on its single column
    const f = d[chamberKey], pts = ring(f.o);
    const r = roundness(pts).r, cx = centroidOf(pts, 0), cz = centroidOf(pts, 1);
    const lathe = new THREE.LatheGeometry([
      new THREE.Vector2(0.01, 13.2), new THREE.Vector2(r * 0.5, 13.6), new THREE.Vector2(r * 0.85, 15), new THREE.Vector2(r, 17.4),
      new THREE.Vector2(r * 0.97, 18.4), new THREE.Vector2(r * 0.8, 21), new THREE.Vector2(r * 0.5, 23.6), new THREE.Vector2(0.01, 25),
    ].reverse(), 40);
    lathe.translate(cx, 0, cz);
    p.push(paint(lathe, '#ebe8e1', M.CONCRETE));
  }
  // Nathan Phillips Square: the reflecting pool (a skating rink in winter), its three arches, the TORONTO sign
  p.push(slab([[-40, 95], [14, 95], [14, 126], [-40, 126]], 0.5, 0, '#d8d4cc', M.CONCRETE));
  p.push(slab([[-39, 96], [13, 96], [13, 125], [-39, 125]], 0.08, 0.45, '#3e6f86', M.MIRROR));
  for (const ax of [-29, -13, 3]) {
    // the three Freedom Arches stand in a row along the pool
    const arc = new THREE.TorusGeometry(7.6, 0.45, 6, 28, Math.PI);
    arc.scale(1, 1.25, 1);
    arc.translate(ax, 0.5, 110.5);
    p.push(paint(arc, '#eeece6', M.CONCRETE));
  }
  p.push(...torontoSign(-13, 131));
  return p;
}

function royalYork(d: Site): Part[] {
  // the 1929 château hotel: pale limestone stepping up in setbacks to a steep green copper roof and lantern
  const { main, pieces } = split(d);
  const look = { wall: '#d8cbb0', roof: '#7d817c', copper: '#4f8a72', style: M.STONE_HALL, keepWall: true };
  const p = osmPieces(only(pieces, () => true), look);
  for (const f of main) {
    const pts = ring(f.o), top = f.h ?? 67, bottom = f.mh ?? 25;
    p.push(slab(pts, top - bottom, bottom, look.wall, look.style));
    // a copper mansard and a stone cornice round the top of the main block
    p.push(slab(pts, 0.8, top - 0.8, '#e6dcc6', M.STONE));
    p.push(apexRoof(pts, top, 4.5, look.copper, M.COPPER));
  }
  for (const [, f] of pieces) {
    if ((f.mh ?? 0) >= 60 && f.rs !== 'hipped') {
      const pts = ring(f.o);
      p.push(slab(pts, 0.7, (f.h ?? 0) - 0.7, '#e6dcc6', M.STONE));
    }
    if (f.rs === 'flat' && (f.mh ?? 0) > 100) {
      // the lantern on the peak carries a short copper spire
      p.push(cyl(0.1, 0.9, 6, 6, centroidOf(ring(f.o), 0), f.h ?? 114, centroidOf(ring(f.o), 1), look.copper, M.COPPER));
    }
  }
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
  updateTower(time, night);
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

// ---------- landmarks built on real OpenStreetMap outlines (public/landmarks.json) ----------
type Outline = {
  name?: string; o: number[]; i: number[][]; h?: number; mh?: number; rh?: number; rd?: number;
  rs?: string; bc?: string; rc?: string; rm?: string; bm?: string; part?: number; bp?: string; ro?: string;
};
type Site = Record<string, Outline>;
type Pt = [number, number];

/** An outline's points turned into the landmark's own (grid-aligned) frame. */
function ring(flat: number[]): Pt[] {
  const c = Math.cos(GRID), s = Math.sin(GRID);
  const pts: Pt[] = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i] * c - flat[i + 1] * s, flat[i] * s + flat[i + 1] * c]);
  return pts;
}
/** World-space collision edges for an outline (offsets from the site's lat/lon). */
function outlineEdges(x: number, z: number, flat: number[]): number[] {
  const e: number[] = [];
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    e.push(x + flat[i * 2], z + flat[i * 2 + 1], x + flat[j * 2], z + flat[j * 2 + 1]);
  }
  return e;
}
/** Extrude an outline (with holes) from y to y + h. */
function slab(pts: Pt[], h: number, y: number, hex: string, style: number, holes: Pt[][] = []) {
  const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const hole of holes) sh.holes.push(new THREE.Path(hole.map(([x, z]) => new THREE.Vector2(x, -z))));
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  g.computeVertexNormals();
  return paint(g, hex, style);
}
/** An outline pulled in towards its middle by d metres (good enough for convex-ish shapes). */
function shrink(pts: Pt[], d: number): Pt[] {
  let cx = 0, cz = 0;
  for (const [x, z] of pts) { cx += x; cz += z; }
  cx /= pts.length; cz /= pts.length;
  return pts.map(([x, z]) => {
    const l = Math.hypot(x - cx, z - cz) || 1;
    const k = Math.max(0, l - d) / l;
    return [cx + (x - cx) * k, cz + (z - cz) * k];
  });
}
/** A glass barrel vault along x (or z): ribbed half-cylinder on a low glazed base. */
function barrel(x0: number, x1: number, z: number, w: number, y: number, alongZ = false): Part[] {
  const len = x1 - x0, r = w / 2, mid = (x0 + x1) / 2;
  const out: Part[] = [];
  const put = (g: THREE.BufferGeometry, hex: string, style: number) => {
    if (alongZ) g.rotateY(Math.PI / 2);
    g.translate(alongZ ? z : mid, 0, alongZ ? mid : z);
    out.push(paint(g, hex, style));
  };
  // low glazed base and the frame under it
  const base = new THREE.BoxGeometry(len, 1.6, w); base.translate(0, y + 0.8, 0); put(base, '#46606e', M.MIRROR);
  const curb = new THREE.BoxGeometry(len + 1, 0.6, w + 1); curb.translate(0, y + 0.3, 0); put(curb, '#e9e6df', M.CONCRETE);
  const vault = new THREE.CylinderGeometry(r, r, len, 14, 1, true, -Math.PI / 2, Math.PI);
  vault.rotateZ(Math.PI / 2); vault.scale(1, 0.62, 1); vault.translate(0, y + 1.6, 0);
  put(vault, '#5d7d8c', M.MIRROR);
  // white steel ribs every ~5 m
  const n = Math.max(2, Math.round(len / 5));
  for (let i = 0; i <= n; i++) {
    const rib = new THREE.TorusGeometry(r + 0.05, 0.16, 4, 14, Math.PI);
    rib.rotateY(Math.PI / 2); rib.scale(1, 0.62, 1);
    rib.translate(-len / 2 + (len * i) / n, y + 1.6, 0);
    put(rib, '#f4f2ee', M.PLAIN);
  }
  const spine = new THREE.BoxGeometry(len, 0.35, 0.5); spine.translate(0, y + 1.6 + r * 0.62, 0); put(spine, '#f4f2ee', M.PLAIN);
  return out;
}
/** A glass dome on a drum, for the court where two skylit malls cross. */
function glassDome(x: number, z: number, r: number, y: number): Part[] {
  const drum = cyl(r, r, 2.4, 20, x, y, z, '#46606e', M.MIRROR);
  const dome = new THREE.SphereGeometry(r, 20, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(1, 0.55, 1); dome.translate(x, y + 2.4, z);
  const p: Part[] = [drum, paint(dome, '#5d7d8c', M.MIRROR), cyl(r + 0.6, r + 0.6, 0.6, 20, x, y, z, '#e9e6df', M.CONCRETE)];
  for (let i = 0; i < 8; i++) {
    const rib = new THREE.TorusGeometry(r + 0.05, 0.16, 4, 12, Math.PI / 2);
    rib.scale(1, 0.55, 1); rib.rotateY((i / 8) * Math.PI * 2); rib.translate(x, y + 2.4, z);
    p.push(paint(rib, '#f4f2ee'));
  }
  p.push(cyl(0.9, 1.3, 1.2, 10, x, y + 2.4 + r * 0.55 - 0.2, z, '#f4f2ee'));
  return p;
}
/** A glass entrance pavilion with a canopy, pushed out from a wall (angle 0 = facing -z). */
function entrance(x: number, z: number, a: number, w = 14): Part[] {
  const p: Part[] = [
    box(w, 7, 6, 0, 0, -3, '#3e5866', 0, M.MIRROR),
    box(w + 1, 0.8, 7, 0, 7, -3, '#f2f0ea', 0, M.CONCRETE),
    box(w + 6, 0.5, 12, 0, 5.2, -9, '#e9e6df', 0, M.CONCRETE),
    box(w * 0.6, 1.6, 0.3, 0, 7.8, -6.6, '#2a2e33', 0, M.PLAIN), // name band
  ];
  for (const dx of [-(w + 4) / 2, (w + 4) / 2]) p.push(cyl(0.3, 0.3, 5.2, 8, dx, 0, -14, '#d8d6d0'));
  return p.map((g) => { g.rotateY(a); g.translate(x, 0, z); return g; });
}

// deterministic little random for rooftop clutter
function rng(seed: number) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }

function yorkdale(d: Site): Part[] {
  const p: Part[] = [];
  const mallO = d['relation/area39774918'];
  if (!mallO) return yorkdaleBoxes();
  const mall = ring(mallO.o);
  const white = '#ebe7df', band = '#c9c4ba';
  // the long, low mall: cream panels, a darker parapet band on top
  p.push(slab(mall, 10.5, 0, white, M.CONCRETE));
  p.push(slab(mall, 1.3, 10.5, band, M.CONCRETE));
  // department-store anchors: taller, solid, darker cladding
  const anchors: [number, number, number, number, number, string][] = [
    // x0, x1, z0, z1, height, colour
    [-285, -246, -28, 55, 19, '#d9cdb6'],
    [-240, -156, -160, -106, 18, '#cfc6b4'],
    [-186, -80, 62, 137, 17, '#d6d0c4'],
    [-36, 44, -131, -96, 16, '#d2c7b2'],
    [100, 210, -132, -94, 18, '#cbc3b5'],
    [-64, 40, 112, 150, 16, '#ddd5c6'],
  ];
  for (const [x0, x1, z0, z1, h, c] of anchors) {
    const w = x1 - x0, dd = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    p.push(box(w, h, dd, cx, 0, cz, c, 0, M.CONCRETE));
    p.push(box(w + 0.6, 1.4, dd + 0.6, cx, h, cz, '#b8b2a6', 0, M.CONCRETE));
    p.push(box(w - 4, 0.5, dd - 4, cx, h + 1.4, cz, '#8a8884', 0, M.CONCRETE));
  }
  // the skylit malls: a long east-west spine and three cross malls, domes where they meet
  const R = 11.8;
  p.push(...barrel(-238, 196, -2, 18, R));
  p.push(...barrel(-128, -24, -110, 14, R, true));
  p.push(...barrel(14, 128, -110, 14, R, true));
  p.push(...barrel(-118, -16, 60, 14, R, true));
  p.push(...barrel(12, 108, 60, 14, R, true));
  p.push(...barrel(-118, -14, 150, 14, R, true));
  p.push(...glassDome(-110, -2, 15, R), ...glassDome(60, -2, 15, R), ...glassDome(150, -2, 13, R));
  // rooftop plant: AC units and vents, kept off the skylights
  const rand = rng(7);
  for (let i = 0; i < 70; i++) {
    const x = -230 + rand() * 440, z = -120 + rand() * 250;
    if (Math.abs(z + 2) < 16 || Math.abs(x + 110) < 14 || Math.abs(x - 60) < 14 || Math.abs(x - 150) < 10) continue;
    if (anchors.some(([x0, x1, z0, z1]) => x > x0 - 3 && x < x1 + 3 && z > z0 - 3 && z < z1 + 3)) continue;
    const w = 3 + rand() * 5, dd = 2 + rand() * 3;
    p.push(box(w, 1.6 + rand() * 1.2, dd, x, 11.8, z, rand() > 0.5 ? '#b9bbbd' : '#a5a8aa', 0, M.CONCRETE));
  }
  // entrances, each with a glass pavilion and a canopy
  p.push(...entrance(-30, 152.5, Math.PI), ...entrance(110, 154, Math.PI), ...entrance(2, -133, 0), ...entrance(-200, -163, 0, 12));
  p.push(...entrance(-287.5, 0, Math.PI / 2, 16), ...entrance(140, -135, 0, 12));
  // Simons: crisp white box with a tall glass corner
  const sim = d['relation/area1357360056'];
  if (sim) {
    const r = ring(sim.o);
    p.push(slab(r, 19, 0, '#f3f2ee', M.CONCRETE), slab(r, 0.8, 19, '#d7d5cf', M.CONCRETE));
    p.push(box(3, 15, 60, 269.5, 2, 18, '#3e5866', 0, M.MIRROR));
  }
  // Parkade E: three open decks (concrete bands with dark gaps), a dark core behind them
  const pk = d['relation/area382010696'];
  if (pk) {
    const r = ring(pk.o);
    p.push(slab(shrink(r, 1.5), 12, 0, '#2c2d2f', M.PLAIN));
    for (const y of [0, 3.4, 6.8, 10.2]) p.push(slab(r, y === 0 ? 0.9 : 1.2, y, '#c4c0b8', M.CONCRETE));
    p.push(box(8, 15, 8, 239, 0, -36, '#b9b4aa', 0, M.CONCRETE)); // stair and lift tower
  }
  // Yorkdale Place: offices over a podium
  const off = d['relation/area382626162'];
  if (off) {
    const r = ring(off.o);
    p.push(slab(r, 4, 0, '#cfcac0', M.CONCRETE), slab(r, 19, 4, '#566a78', M.GLASS), slab(r, 1, 23, '#c4c0b8', M.CONCRETE));
  }
  // the subway station: a long arched glass tube in the middle of Allen Road
  const st = d['relation/area87623248'];
  if (st) {
    const r = ring(st.o);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const cx = (x0 + x1) / 2, w = Math.min(14, x1 - x0);
    p.push(box(w + 2, 4, z1 - z0, cx, 0, (z0 + z1) / 2, '#a9a49a', 0, M.CONCRETE));
    p.push(...barrel(z0, z1, cx, w, 4, true));
  }
  return p;
}

function yorkdaleBoxes(): Part[] {
  const wall = '#d8d0c0';
  return [box(420, 12, 60, 0, 0, 0, wall), box(60, 12, 260, -100, 0, 0, wall), box(60, 12, 200, 120, 0, 30, wall)];
}

/** A prism whose top is a plane sloping down towards `rd` (compass degrees), walls optionally leaning out. */
function slopedPrism(pts: Pt[], bottom: number, top: number, rh: number, rd: number, lean: number, hex: string, style: number): Part {
  const dir = THREE.MathUtils.degToRad(rd) + GRID;
  const dx = Math.sin(dir), dz = -Math.cos(dir); // downhill, in the landmark frame
  let lo = Infinity, hi = -Infinity;
  for (const [x, z] of pts) { const t = x * dx + z * dz; lo = Math.min(lo, t); hi = Math.max(hi, t); }
  const yAt = (x: number, z: number) => top - rh * ((x * dx + z * dz - lo) / Math.max(0.5, hi - lo));
  const topPt = (x: number, z: number): [number, number, number] => {
    const y = yAt(x, z), k = (y - bottom) * lean;
    return [x + dx * k, y, z + dz * k];
  };
  const pos: number[] = [];
  const n = pts.length;
  const ccw = pts.reduce((a, [x, z], i) => a + (pts[(i + 1) % n][0] - x) * (pts[(i + 1) % n][1] + z), 0) > 0;
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n];
    const ta = topPt(ax, az), tb = topPt(bx, bz);
    const quad = [[ax, bottom, az], [bx, bottom, bz], tb, [ax, bottom, az], tb, ta];
    if (!ccw) [quad[1], quad[2]] = [quad[2], quad[1]], [quad[4], quad[5]] = [quad[5], quad[4]];
    for (const v of quad) pos.push(...v);
  }
  const tris = THREE.ShapeUtils.triangulateShape(pts.map(([x, z]) => new THREE.Vector2(x, z)), []);
  for (const t of tris) {
    const vs = t.map((i) => topPt(pts[i][0], pts[i][1]));
    const up = (vs[1][0] - vs[0][0]) * (vs[2][2] - vs[0][2]) - (vs[1][2] - vs[0][2]) * (vs[2][0] - vs[0][0]) < 0;
    for (const v of up ? vs : [vs[0], vs[2], vs[1]]) pos.push(...v);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paint(g, hex, style);
}
/** A roof rising from every edge of an outline to one apex (pyramid, or a cone on a round tower). */
function apexRoof(pts: Pt[], y: number, h: number, hex: string, style: number, dome = false, barrel = false, nr = 4): Part {
  let cx = 0, cz = 0;
  for (const [x, z] of pts) { cx += x; cz += z; }
  cx /= pts.length; cz /= pts.length;
  // barrel: squeeze only across the long axis, so a long hall gets a vault instead of a point
  let ax = 1, az = 0;
  if (barrel) {
    let sxx = 0, szz = 0, sxz = 0;
    for (const [x, z] of pts) { sxx += (x - cx) ** 2; szz += (z - cz) ** 2; sxz += (x - cx) * (z - cz); }
    const a = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    ax = Math.cos(a); az = Math.sin(a);
  }
  const pull = (x: number, z: number, s: number): [number, number] => {
    if (!barrel) return [cx + (x - cx) * s, cz + (z - cz) * s];
    const along = (x - cx) * ax + (z - cz) * az, across = -(x - cx) * az + (z - cz) * ax;
    return [cx + along * ax - across * s * az, cz + along * az + across * s * ax];
  };
  const n = pts.length;
  const ccw = pts.reduce((a, [x, z], i) => a + (pts[(i + 1) % n][0] - x) * (pts[(i + 1) % n][1] + z), 0) > 0;
  const pos: number[] = [];
  const rings = dome ? nr : 1;
  for (let k = 0; k < rings; k++) {
    // dome: stacked rings pulled in along a quarter circle
    const a0 = (k / rings) * Math.PI / 2, a1 = ((k + 1) / rings) * Math.PI / 2;
    const s0 = dome ? Math.cos(a0) : 1, s1 = dome ? Math.cos(a1) : 0;
    const y0 = y + h * (dome ? Math.sin(a0) : 0), y1 = y + h * (dome ? Math.sin(a1) : 1);
    for (let i = 0; i < n; i++) {
      const [px, pz] = pts[i], [qx, qz] = pts[(i + 1) % n];
      const pa0 = pull(px, pz, s0), pb0 = pull(qx, qz, s0), pa1 = pull(px, pz, s1), pb1 = pull(qx, qz, s1);
      const A0 = [pa0[0], y0, pa0[1]], B0 = [pb0[0], y0, pb0[1]], A1 = [pa1[0], y1, pa1[1]], B1 = [pb1[0], y1, pb1[1]];
      const quad = [A0, B0, B1, A0, B1, A1];
      if (!ccw) [quad[1], quad[2]] = [quad[2], quad[1]], [quad[4], quad[5]] = [quad[5], quad[4]];
      for (const v of quad) pos.push(...v);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paint(g, hex, style);
}
/** How round an outline is (1 = circle): towers get conical caps. */
function roundness(pts: Pt[]): { round: number; r: number } {
  let cx = 0, cz = 0;
  for (const [x, z] of pts) { cx += x; cz += z; }
  cx /= pts.length; cz /= pts.length;
  const ds = pts.map(([x, z]) => Math.hypot(x - cx, z - cz));
  const r = ds.reduce((a, b) => a + b, 0) / ds.length;
  const dev = Math.max(...ds.map((d) => Math.abs(d - r)));
  return { round: pts.length >= 8 ? 1 - dev / Math.max(r, 0.1) : 0, r };
}

/** Build a landmark from its OpenStreetMap 3D pieces (building:part), each with its real roof shape. */
function osmPieces(d: Site, look: { wall: string; roof: string; copper: string; style: number; cones?: boolean; keepWall?: boolean; steps?: string }): Part[] {
  const p: Part[] = [];
  const all = Object.values(d);
  const pieces = all.some((f) => f.part) ? all.filter((f) => f.part) : all;
  for (const f of pieces) {
    const pts = ring(f.o);
    if (pts.length < 3) continue;
    const top = f.h ?? 12, bottom = Math.min(f.mh ?? 0, top - 0.2);
    if (top < 1.2) { p.push(slab(pts, Math.max(0.2, top - bottom), bottom, '#c9bfae', M.STONE)); continue; } // terraces, steps
    if (f.bp === 'column') { p.push(...column(pts, bottom, top, look.keepWall ? look.wall : f.bc?.startsWith('#') ? f.bc : look.wall)); continue; }
    if (f.bp === 'steps') {
      const sh = look.steps ?? '#b8ad99';
      p.push(f.rs === 'skillion' ? slopedPrism(pts, bottom, top, Math.min(f.rh ?? 1, top - bottom), f.rd ?? 0, 0, sh, M.STONE) : slab(pts, top - bottom, bottom, sh, M.STONE));
      continue;
    }
    const copper = f.rm === 'copper' || /green|#6|#5/.test(f.rc ?? '');
    const glass = f.bm === 'glass';
    const roofHex = f.rm === 'glass' ? '#7a9cab' : copper ? look.copper : look.roof;
    const roofStyle = f.rm === 'glass' ? M.MIRROR : M.COPPER;
    const wallHex = glass ? (f.bc && f.bc.startsWith('#') ? f.bc : '#3e5866') : f.bc && f.bc.startsWith('#') && !look.cones && !look.keepWall ? f.bc : look.wall;
    const wallStyle = glass ? (top > 25 ? M.GLASS : M.MIRROR) : look.style;
    const shape = f.rs ?? '';
    const { round, r } = roundness(pts);
    let rh = Math.min(f.rh ?? 0, top - bottom - 0.5);
    let wallTop = top;
    if (shape === 'skillion') {
      // stone walls up to the eaves, then the sloping roof face (pieces of hipped roofs and steep tower caps)
      const eaves = Math.max(bottom, top - Math.max(0.5, rh));
      if (eaves - bottom > 0.3) p.push(slab(pts, eaves - bottom, bottom, wallHex, wallStyle));
      p.push(slopedPrism(pts, eaves, top, top - eaves, f.rd ?? 0, 0, roofHex, roofStyle));
      continue;
    }
    if (shape === 'pyramidal' || shape === 'hipped' || shape === 'cone' || shape === 'dome' || shape === 'onion' || shape === 'round') {
      if (rh <= 0) rh = Math.min(r * 1.2, (top - bottom) * 0.4);
      wallTop = top - rh;
    } else if (look.cones && round > 0.75 && r < 9 && !shape) {
      // round castle turrets: a tall pointed cap on top of the drawn height
      rh = r * 2.2;
      wallTop = top;
    } else rh = 0;
    p.push(slab(pts, Math.max(0.3, wallTop - bottom), bottom, wallHex, wallStyle));
    if (rh > 0) {
      const dome = shape === 'dome' || shape === 'onion', round = shape === 'round';
      p.push(apexRoof(pts, wallTop, rh, dome && f.rm !== 'glass' ? look.copper : roofHex, roofStyle, dome || round, round));
      if (round && f.rm === 'glass') p.push(...vaultRibs(pts, wallTop, rh));
      if (!dome && rh > 4) p.push(cyl(0.05, 0.25, rh * 0.25, 5, centroidOf(pts, 0), wallTop + rh - 0.2, centroidOf(pts, 1), '#3c3f40'));
    }
  }
  return p;
}
/** White steel arches across a glass barrel roof, every 6 m along its length. */
function vaultRibs(pts: Pt[], y: number, rh: number): Part[] {
  let cx = 0, cz = 0;
  for (const [x, z] of pts) { cx += x; cz += z; }
  cx /= pts.length; cz /= pts.length;
  let sxx = 0, szz = 0, sxz = 0;
  for (const [x, z] of pts) { sxx += (x - cx) ** 2; szz += (z - cz) ** 2; sxz += (x - cx) * (z - cz); }
  const a = 0.5 * Math.atan2(2 * sxz, sxx - szz), ax = Math.cos(a), az = Math.sin(a);
  let lo = Infinity, hi = -Infinity, half = 0;
  for (const [x, z] of pts) {
    const t = (x - cx) * ax + (z - cz) * az;
    lo = Math.min(lo, t); hi = Math.max(hi, t);
    half = Math.max(half, Math.abs(-(x - cx) * az + (z - cz) * ax));
  }
  const out: Part[] = [];
  const n = pts.length;
  for (let t = lo + 3; t < hi - 2; t += 6) {
    // where this cross-line meets the outline: the hall's width right here
    const ox = cx + ax * t, oz = cz + az * t, ux = -az, uz = ax;
    let s0 = Infinity, s1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const [px, pz] = pts[i], [qx, qz] = pts[(i + 1) % n];
      const ex = qx - px, ez = qz - pz;
      const den = ux * ez - uz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const k = ((px - ox) * uz - (pz - oz) * ux) / den; // along the edge
      if (k < 0 || k > 1) continue;
      const sv = ((px - ox) * ez - (pz - oz) * ex) / den; // along the cross-line
      s0 = Math.min(s0, sv); s1 = Math.max(s1, sv);
    }
    if (!(s1 > s0)) continue;
    const half = (s1 - s0) / 2 - 0.2, mid = (s0 + s1) / 2;
    const rib = new THREE.TorusGeometry(half, 0.18, 4, 12, Math.PI);
    rib.scale(1, Math.min(rh, half) / half, 1);
    rib.rotateY(-a + Math.PI / 2);
    rib.translate(ox + ux * mid, y, oz + uz * mid);
    out.push(paint(rib, '#f1efea'));
  }
  return out;
}
function centroidOf(pts: Pt[], k: 0 | 1): number {
  return pts.reduce((a, q) => a + q[k], 0) / pts.length;
}

/** A classical column standing on an OSM column outline: plinth, slightly tapering shaft, capital. */
function column(pts: Pt[], bottom: number, top: number, hex: string): Part[] {
  const cx = centroidOf(pts, 0), cz = centroidOf(pts, 1);
  const r = Math.max(0.45, Math.min(1.1, roundness(pts).r * 0.92));
  const h = top - bottom;
  return [
    box(r * 2.5, 0.7, r * 2.5, cx, bottom, cz, shade(hex, -0.08), 0, M.STONE),
    cyl(r * 0.86, r, h - 1.6, 14, cx, bottom + 0.7, cz, hex, M.PLAIN),
    cyl(r * 1.25, r * 0.86, 0.5, 14, cx, top - 0.9, cz, hex, M.STONE),
    box(r * 2.6, 0.4, r * 2.6, cx, top - 0.4, cz, shade(hex, 0.04), 0, M.STONE),
  ];
}
/** Outline edges longer than `min`: midpoint, outward normal (landmark frame) and length. */
function faces(pts: Pt[], min: number): { x: number; z: number; nx: number; nz: number; len: number }[] {
  const n = pts.length;
  const ccw = pts.reduce((a, [x, z], i) => a + (pts[(i + 1) % n][0] - x) * (pts[(i + 1) % n][1] + z), 0) > 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < min) continue;
    let nx = (bz - az) / len, nz = -(bx - ax) / len;
    if (ccw) { nx = -nx; nz = -nz; }
    out.push({ x: (ax + bx) / 2, z: (az + bz) / 2, nx, nz, len });
  }
  return out;
}

function oldCityHall(d: Site): Part[] {
  // E. J. Lennox's Romanesque hall: Credit Valley sandstone, steep slate roofs, the clock tower down Bay St
  const p = osmPieces(d, { wall: '#a68873', roof: '#525c58', copper: '#6e9a88', style: M.STONE_HALL, keepWall: true, steps: '#a99482' });
  const stage = Object.values(d).find((f) => f.part && (f.mh ?? 0) > 60 && f.rs === 'pyramidal');
  if (stage) {
    const pts = ring(stage.o);
    const top = stage.h ?? 100, rh = stage.rh ?? 15, y = (stage.mh! + top - rh) / 2;
    for (const f of faces(pts, 4)) {
      // a clock face on each side of the tower, with hands at ten past ten
      const r = Math.min(3, f.len * 0.36);
      const dial = new THREE.CylinderGeometry(r, r, 0.3, 24);
      dial.rotateX(Math.PI / 2); dial.rotateY(Math.atan2(f.nx, f.nz)); dial.translate(f.x + f.nx * 0.2, y, f.z + f.nz * 0.2);
      p.push(paint(dial, '#efe8d2'));
      const ring2 = new THREE.TorusGeometry(r, 0.18, 4, 24);
      ring2.rotateY(Math.atan2(f.nx, f.nz)); ring2.translate(f.x + f.nx * 0.35, y, f.z + f.nz * 0.35);
      p.push(paint(ring2, '#7a6a4a'));
      for (const [len, ang] of [[r * 0.55, 1.05], [r * 0.82, -1.05]]) {
        const hand = new THREE.BoxGeometry(0.22, len, 0.1);
        hand.translate(0, len / 2, 0); hand.rotateZ(ang); hand.rotateY(Math.atan2(f.nx, f.nz));
        hand.translate(f.x + f.nx * 0.42, y, f.z + f.nz * 0.42);
        p.push(paint(hand, '#1e1e1c'));
      }
    }
    // green copper corner pinnacles round the foot of the spire
    for (const [x, z] of pts) p.push(cyl(0.08, 0.9, 7, 6, x, top - rh, z, '#6e9a88', M.COPPER));
  }
  return p;
}

/** Keep the part of an outline where a*x + b*z + c >= 0 (one convex cut). */
function clipHalf(pts: Pt[], a: number, b: number, c: number): Pt[] {
  const out: Pt[] = [];
  const f = (q: Pt) => a * q[0] + b * q[1] + c;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i], p1 = pts[(i + 1) % pts.length], f0 = f(p0), f1 = f(p1);
    if (f0 >= 0) out.push(p0);
    if ((f0 >= 0) !== (f1 >= 0)) { const t = f0 / (f0 - f1); out.push([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]); }
  }
  return out;
}

function unionStation(d: Site): Part[] {
  // the Beaux-Arts head house on Front St (the OSM pieces, with all 22 columns) and the long train shed behind
  const head: Site = {}, shed: Outline[] = [], atrium: Outline[] = [];
  for (const [k, f] of Object.entries(d)) {
    if (!f.part) continue;
    if (f.bp === 'roof' && (f.h ?? 0) > 2) (f.rm === 'glass' ? atrium : shed).push(f); else head[k] = f;
  }
  // the colonnade stands in front of a recessed wall: cut the main block back behind the columns
  const cols = Object.values(head).filter((f) => f.bp === 'column').map((f) => ring(f.o));
  const bodyKey = Object.keys(head).find((k) => head[k].h === 17 && !head[k].mh);
  const p: Part[] = [];
  const stone = '#d6c9ac';
  if (bodyKey && cols.length) {
    const body = head[bodyKey];
    delete head[bodyKey];
    const all = cols.flat();
    const x0 = Math.min(...all.map((q) => q[0])) - 1.2, x1 = Math.max(...all.map((q) => q[0])) + 1.2;
    const zc = Math.max(...all.map((q) => q[1])) + 1.8;
    const pts = ring(body.o);
    const pieces = [clipHalf(pts, -1, 0, x0), clipHalf(pts, 1, 0, -x1), clipHalf(clipHalf(clipHalf(pts, 1, 0, -x0), -1, 0, x1), 0, 1, -zc)];
    for (const q of pieces) if (q.length >= 3) p.push(slab(q, 17, 0, stone, M.STONE_HALL));
    // the colonnade's floor and its shadowed back wall
    p.push(slab(clipHalf(clipHalf(clipHalf(pts, 1, 0, -x0), -1, 0, x1), 0, -1, zc), 0.9, 0, '#c4b89c', M.STONE));
    p.push(slab(clipHalf(clipHalf(clipHalf(pts, 1, 0, -x0), -1, 0, x1), 0, -1, zc), 5, 12, stone, M.STONE));
  }
  p.push(...osmPieces(head, { wall: stone, roof: '#8f8f8c', copper: '#5f8f80', style: M.STONE_HALL, keepWall: true }));
  for (const f of shed) {
    // the train shed's roof over the tracks: roads run underneath, so only the canopy and its deep fascia
    const pts = ring(f.o);
    p.push(slab(pts, 0.8, 11.2, '#c9c7c2', M.CONCRETE));
    p.push(slab(shrink(pts, 0.4), 2.2, 9.0, '#77736c', M.CONCRETE));
  }
  for (const f of atrium) {
    // the glass atrium roof over the middle of the shed: a ribbed glass vault
    const pts = ring(f.o), y = f.mh ?? 10;
    p.push(slab(pts, 1, y, '#e3e1dc', M.CONCRETE), apexRoof(pts, y + 1, 4, '#8fb2c2', M.MIRROR, true, true), ...vaultRibs(pts, y + 1, 4));
  }
  return p;
}

function stLawrence(d: Site): Part[] {
  const p: Part[] = [];
  const hall = d['relation/area49253538'], sth = d['relation/area49253908'], mon = d['relation/area2582369814'];
  if (hall) {
    // St. Lawrence Market: brick walls, the long arched roof, and a glazed clerestory along its ridge
    const pts = ring(hall.o);
    p.push(slab(pts, 10, 0, '#8f4c38', M.BRICK));
    p.push(apexRoof(pts, 10, 9.6, '#7f6c58', M.COPPER, true, true));
    if (mon) {
      const m = ring(mon.o);
      p.push(slab(m, 3.4, 17.6, '#34404a', M.MIRROR), slab(m, 0.4, 21, '#e2ddd2', M.CONCRETE), apexRoof(m, 21.4, 1.8, '#7f6c58', M.COPPER, false, true));
    }
    // the 1845 front on Front St: brick wings, a stone centre with its pediment, the old council chamber's arch
    const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, z0 = Math.min(...zs), w = Math.max(...xs) - Math.min(...xs);
    p.push(box(w + 0.6, 15, 9, cx, 0, z0 + 4.2, '#9b5843', 0, M.BRICK));
    p.push(box(w + 1.2, 1, 9.6, cx, 15, z0 + 4.2, '#d9cfbd', 0, M.STONE));
    p.push(box(15, 19, 10, cx, 0, z0 + 4.6, '#c8b99c', 0, M.STONE_HALL));
    p.push(prism([[cx - 8, z0 - 0.6], [cx + 8, z0 - 0.6], [cx + 8, z0 + 9.6], [cx - 8, z0 + 9.6]], 0.8, 19, '#ddd3c0', M.STONE));
    const ped = new THREE.BufferGeometry();
    const pz = z0 - 0.5, hz = z0 + 9.5, py = 19.8;
    ped.setAttribute('position', new THREE.Float32BufferAttribute([
      cx - 8, py, pz, cx + 8, py, pz, cx, py + 4.2, pz, // front gable
      cx + 8, py, hz, cx - 8, py, hz, cx, py + 4.2, hz,
      cx - 8, py, pz, cx, py + 4.2, pz, cx, py + 4.2, hz, cx - 8, py, pz, cx, py + 4.2, hz, cx - 8, py, hz,
      cx + 8, py, pz, cx + 8, py, hz, cx, py + 4.2, hz, cx + 8, py, pz, cx, py + 4.2, hz, cx, py + 4.2, pz,
    ], 3));
    ped.computeVertexNormals();
    p.push(paint(ped, '#cfc4ae', M.STONE));
    const arch = new THREE.CylinderGeometry(3, 3, 0.4, 16, 1, false, 0, Math.PI);
    arch.rotateX(Math.PI / 2); arch.rotateZ(Math.PI / 2); arch.rotateY(Math.PI / 2); arch.translate(cx, 5.5, z0 - 0.45);
    p.push(paint(arch, '#3a3632'), box(6, 5.5, 0.4, cx, 0, z0 - 0.45, '#3a3632'));
  }
  if (sth) {
    // St. Lawrence Hall (1850): pale stone, slate roof and the copper-domed cupola with its clock
    const pts = ring(sth.o);
    p.push(slab(pts, 12, 0, '#cdbf9f', M.STONE_HALL), apexRoof(pts, 12, 3.2, '#4c5154', M.COPPER));
    const zs = pts.map((q) => q[1]);
    const cx = centroidOf(pts, 0), cz = Math.min(...zs) + 7;
    p.push(box(8, 3, 8, cx, 13.5, cz, '#d8ccb0', 0, M.STONE));
    p.push(cyl(3.2, 3.4, 5, 8, cx, 16.5, cz, '#e4dccb', M.STONE));
    const dome = new THREE.SphereGeometry(3.4, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.scale(1, 1.2, 1); dome.translate(cx, 21.5, cz);
    p.push(paint(dome, '#6e9a88', M.COPPER), cyl(0.5, 0.9, 2.4, 8, cx, 25.5, cz, '#6e9a88', M.COPPER), cyl(0.05, 0.2, 2.5, 5, cx, 27.9, cz, '#3c3f40'));
    for (const [dx, dz, ry] of [[0, -3.5, 0], [0, 3.5, 0], [-3.5, 0, Math.PI / 2], [3.5, 0, Math.PI / 2]] as const) {
      p.push(cyl(1.2, 1.2, 0.2, 16, 0, 0, 0, '#f1ead6').rotateX(Math.PI / 2).rotateY(ry).translate(cx + dx * 1.05, 15, cz + dz * 1.05) as Part);
    }
  }
  return p;
}

function casaLoma(d: Site): Part[] {
  return osmPieces(d, { wall: '#ab9c84', roof: '#4b5052', copper: '#5d8a78', style: M.STONE_HALL, cones: true });
}
function eatonCentre(d: Site): Part[] {
  // the mall under its long glass galleria, office towers of blue glass on top
  return osmPieces(d, { wall: '#d3cfc6', roof: '#8d8f91', copper: '#6e9a88', style: M.OFFICE });
}
function queensPark(d: Site): Part[] {
  // the Legislature: Romanesque pink-brown sandstone, slate roofs, copper domes
  return osmPieces(d, { wall: '#a8735e', roof: '#4a4f52', copper: '#6e9a88', style: M.STONE_HALL });
}

/** ROM's Crystal: leaning aluminium shards with sloped tops, cut by slit windows. */
function rom(d: Site): Part[] {
  const p: Part[] = [];
  for (const f of Object.values(d)) {
    const pts = ring(f.o);
    const top = f.h ?? 30, bottom = f.mh ?? 0;
    if (top <= 7) { p.push(slab(pts, top - bottom, bottom, '#3e5866', M.MIRROR)); continue; } // glazed lobby
    if (f.rd === undefined) { p.push(slab(pts, top - bottom, bottom, '#cdbf9f', M.STONE_HALL)); continue; } // old stone wing
    // roof slope: highest on the side away from roof:direction (OSM gives the downhill compass direction)
    const dir = THREE.MathUtils.degToRad(f.rd ?? 0) + GRID;
    const dx = Math.sin(dir), dz = -Math.cos(dir); // downhill, in the landmark frame
    let lo = Infinity, hi = -Infinity;
    for (const [x, z] of pts) { const t = x * dx + z * dz; lo = Math.min(lo, t); hi = Math.max(hi, t); }
    const rh = Math.min(f.rh ?? 6, top - bottom - 2);
    const yAt = (x: number, z: number) => top - rh * ((x * dx + z * dz - lo) / Math.max(1, hi - lo));
    const lean = 0.16; // the walls lean out, towards the downhill side
    const topPt = (x: number, z: number): [number, number, number] => {
      const y = yAt(x, z), k = (y - bottom) * lean;
      return [x + dx * k, y, z + dz * k];
    };
    const pos: number[] = [];
    const n = pts.length;
    const ccw = pts.reduce((a, [x, z], i) => a + (pts[(i + 1) % n][0] - x) * (pts[(i + 1) % n][1] + z), 0) > 0;
    for (let i = 0; i < n; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n];
      const ta = topPt(ax, az), tb = topPt(bx, bz);
      const quad = [[ax, bottom, az], [bx, bottom, bz], tb, [ax, bottom, az], tb, ta];
      if (!ccw) [quad[1], quad[2]] = [quad[2], quad[1]], [quad[4], quad[5]] = [quad[5], quad[4]];
      for (const v of quad) pos.push(...v);
    }
    const tris = THREE.ShapeUtils.triangulateShape(pts.map(([x, z]) => new THREE.Vector2(x, z)), []);
    for (const t of tris) {
      const vs = t.map((i) => topPt(pts[i][0], pts[i][1]));
      const up = (vs[1][0] - vs[0][0]) * (vs[2][2] - vs[0][2]) - (vs[1][2] - vs[0][2]) * (vs[2][0] - vs[0][0]) < 0;
      for (const v of up ? vs : [vs[0], vs[2], vs[1]]) pos.push(...v);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    p.push(paint(g, '#c3c7ca', M.CONCRETE));
    // the Crystal's slit windows: thin glass ribbons slashed across one face
    const [ax, az] = pts[0], [bx, bz] = pts[1];
    const ex = bx - ax, ez = bz - az, el = Math.hypot(ex, ez);
    const nx = ez / el * (ccw ? -1 : 1), nz = -ex / el * (ccw ? -1 : 1);
    for (let k = 0; k < 3; k++) {
      const t = 0.2 + k * 0.28, y = bottom + 6 + k * (top - bottom - 10) / 3;
      const s = topPt(ax + ex * t, az + ez * t);
      const kk = (y - bottom) / Math.max(1, s[1] - bottom);
      const sx = ax + ex * t + (s[0] - ax - ex * t) * kk + nx * 0.25, sz = az + ez * t + (s[2] - az - ez * t) * kk + nz * 0.25;
      const strip = new THREE.BoxGeometry(el * 0.45, 0.9, 0.2);
      strip.rotateZ(0.5 - k * 0.4);
      strip.rotateY(-Math.atan2(ez, ex));
      strip.translate(sx, y, sz);
      p.push(paint(strip, '#2b3a44', M.MIRROR));
    }
  }
  return p;
}

const BUILDERS: Record<string, { parts: (d: Site) => Part[]; edges: (x: number, z: number, d: Site) => number[] }> = {
  'cn-tower': { parts: cnTower, edges: cnEdges },
  'old-city-hall': { parts: oldCityHall, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
  'city-hall': { parts: newCityHall, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
  'royal-york': { parts: royalYork, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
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
  'rogers-centre': { parts: rogersCentre, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
  'union-station': {
    parts: unionStation,
    // the head house only: Bay and York Streets run under the train shed
    edges: (x, z, d) => (Object.values(d).some((f) => f.h === 17) ? Object.values(d).filter((f) => f.h === 17 && !f.mh).flatMap((f) => outlineEdges(x, z, f.o)) : rectEdges(x, z, 230, 50, GRID)),
  },
  'st-lawrence': { parts: stLawrence, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
  'scotiabank-arena': { parts: scotiabankArena, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
  nycc: { parts: melLastman, edges: (x, z) => rectEdges(...local(x, z, -55, -10), 70, 50, GRID) },
  yorkdale: {
    parts: yorkdale,
    edges: (x, z, d) => Object.values(d).flatMap((f) => outlineEdges(x, z, f.o)),
  },
  rom: { parts: rom, edges: (x, z, d) => Object.values(d).flatMap((f) => outlineEdges(x, z, f.o)) },
  'casa-loma': { parts: casaLoma, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
  'eaton-centre': { parts: eatonCentre, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
  'queens-park': { parts: queensPark, edges: (x, z, d) => Object.values(d).filter((f) => !f.part).flatMap((f) => outlineEdges(x, z, f.o)) },
};

/** Painted asphalt parking lot (rows of stalls), lying flat under the roads, in a landmark's frame. */
function parkingLot(x0: number, x1: number, z0: number, z1: number): THREE.Mesh {
  // one texture tile = one stall wide (2.7 m) by a double row of stalls and an aisle (18 m)
  const c = document.createElement('canvas');
  c.width = 64; c.height = 432;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5b5d60'; g.fillRect(0, 0, 64, 432);
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${Math.random() > 0.5 ? 255 : 0},${Math.random() > 0.5 ? 255 : 0},255,0.035)`; g.fillRect(Math.random() * 64, Math.random() * 432, 2, 2); }
  g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(20, 40, 24, 50); g.fillRect(20, 340, 24, 50); // oil stains in the stalls
  g.fillStyle = 'rgba(225,222,212,0.8)';
  g.fillRect(0, 0, 2, 132); g.fillRect(0, 300, 2, 132); // stall dividers (5.5 m long)
  g.fillRect(0, 130, 64, 2); g.fillRect(0, 300, 64, 2); // stall ends
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const w = x1 - x0, d = z1 - z0;
  tex.repeat.set(w / 2.7, d / 18);
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  geo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex, depthWrite: false }));
  mesh.renderOrder = 0.5; // over the ground, under roads and paths
  mesh.receiveShadow = true;
  return mesh;
}

export function createLandmarks(scene: THREE.Scene, data: Record<string, Site> = {}) {
  const all: Part[] = [];
  let boardSite: [number, number] | null = null;
  for (const l of LANDMARKS) {
    const b = BUILDERS[l.id];
    if (!b) continue;
    const [x, z] = project(l.lat, l.lon);
    const d = data[l.id] ?? {};
    all.push(...place(b.parts(d), x, z, GRID));
    addStaticEdges(b.edges(x, z, d));
    if (l.id === 'yonge-dundas') boardSite = [x, z];
    if (l.id === 'cn-tower') scene.add(cnLights(x, z));
    if (l.id === 'yorkdale' && d['relation/area39774918']) {
      // the sea of parking around the mall
      const lot = parkingLot(-345, 300, -235, 185);
      lot.rotation.y = GRID;
      lot.position.set(x, 0.01, z);
      scene.add(lot);
    }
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
