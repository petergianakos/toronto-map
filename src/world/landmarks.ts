// Hand-made low-poly landmarks. All merged into one mesh with vertex colours.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { project } from './projection';
import { LANDMARKS } from './landmark-sites';
import { addStaticEdges } from './collision';
import { buildingMaterial } from './buildings';

const GRID = THREE.MathUtils.degToRad(17); // Toronto's street grid is turned ~17°

type Part = THREE.BufferGeometry;

function paint(g: THREE.BufferGeometry, hex: string): Part {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Uint8Array(n * 3);
  // linear bytes, same as the chunk geometry
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r * 255; arr[i * 3 + 1] = c.g * 255; arr[i * 3 + 2] = c.b * 255; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3, true));
  geo.deleteAttribute('uv');
  geo.setAttribute('fuv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  geo.setAttribute('style', new THREE.BufferAttribute(new Uint8Array(n).fill(253), 1));
  return geo;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: string, ry = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.rotateY(ry);
  g.translate(x, y + h / 2, z);
  return paint(g, hex);
};
const cyl = (rt: number, rb: number, h: number, seg: number, x: number, y: number, z: number, hex: string) => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(x, y + h / 2, z);
  return paint(g, hex);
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
  const concrete = '#cfc9bd', dark = '#5b6470';
  const p: Part[] = [];
  p.push(cyl(3.5, 9, 335, 6, 0, 0, 0, concrete));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const leg = new THREE.CylinderGeometry(1.5, 6, 110, 4);
    leg.translate(Math.cos(a) * 10, 55, Math.sin(a) * 10);
    p.push(paint(leg, concrete));
  }
  p.push(cyl(9, 4, 8, 12, 0, 330, 0, concrete));
  p.push(cyl(19, 19, 14, 14, 0, 338, 0, dark)); // main pod (glass)
  p.push(cyl(14, 19, 6, 14, 0, 352, 0, concrete));
  p.push(cyl(3.2, 3.2, 100, 6, 0, 358, 0, concrete));
  p.push(cyl(6, 6, 7, 10, 0, 444, 0, dark)); // SkyPod
  p.push(cyl(0.6, 2.6, 100, 6, 0, 451, 0, '#e8e4dc'));
  return p;
}

function rogersCentre(): Part[] {
  const p: Part[] = [];
  p.push(cyl(102, 104, 32, 24, 0, 0, 0, '#d9d4c8'));
  const dome = new THREE.SphereGeometry(104, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(1, 0.34, 1);
  dome.translate(0, 31, 0);
  p.push(paint(dome, '#eef0f2'));
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    p.push(box(3, 30, 3, Math.cos(a) * 105, 0, Math.sin(a) * 105, '#a8a296'));
  }
  return p;
}

function unionStation(): Part[] {
  const stone = '#d8c8a4';
  const p: Part[] = [box(230, 24, 50, 0, 0, 0, stone), box(80, 30, 40, 0, 0, 0, '#cbb994')];
  for (let i = 0; i < 22; i++) p.push(box(2.4, 24, 2.4, -66 + i * 6.3, 0, -27, '#efe4c8'));
  p.push(box(140, 3, 6, 0, 24, -27, '#efe4c8'));
  p.push(box(240, 8, 110, 0, 0, 60, '#8a8478'));
  return p;
}

function scotiabankArena(): Part[] {
  const p: Part[] = [box(150, 26, 110, 0, 0, 0, '#b88a6a')];
  const roof = new THREE.CylinderGeometry(70, 70, 150, 12, 1, false, -Math.PI / 4, Math.PI / 2);
  roof.rotateZ(Math.PI / 2);
  roof.scale(1, 0.25, 1);
  roof.translate(0, 26 - 70 * 0.25 * Math.cos(Math.PI / 4), 0);
  p.push(paint(roof, '#c8ccd2'));
  p.push(box(60, 22, 6, 0, 0, -58, '#7aa6c8')); // glass atrium
  return p;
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
  'cn-tower': { parts: cnTower, edges: (x, z) => circleEdges(x, z, 14, 8) },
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
  for (const l of LANDMARKS) {
    const b = BUILDERS[l.id];
    if (!b) continue;
    const [x, z] = project(l.lat, l.lon);
    all.push(...place(b.parts(), x, z, GRID));
    addStaticEdges(b.edges(x, z));
  }
  const geo = mergeGeometries(all, false)!;
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, buildingMaterial);
  mesh.name = 'landmarks';
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}
