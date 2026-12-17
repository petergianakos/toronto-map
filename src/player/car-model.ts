// The player's car: a rounded four-door hatch built from side profiles, glossy clear-coated paint,
// tinted glass, real wheels in proper arches (front ones steer, all of them spin), lights that glow.
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const L = 4.4; // length (−z is the front)

/** Side profile (z, y) of the body below the windows, with wheel-arch notches cut out of the bottom. */
function bodyProfile() {
  const s = new THREE.Shape();
  const arch = (cz: number) => {
    // notch for a wheel of radius 0.35 centred at (cz, 0.35), 0.42 opening
    s.lineTo(cz + 0.47, 0.3);
    s.absarc(cz, 0.36, 0.43, -0.12, Math.PI + 0.12, false);
    s.lineTo(cz - 0.47, 0.3);
  };
  s.moveTo(2.2, 0.3);           // rear bottom
  arch(1.38);                   // rear wheel
  arch(-1.35);                  // front wheel
  s.lineTo(-2.12, 0.3);
  s.quadraticCurveTo(-2.24, 0.3, -2.24, 0.48); // front bumper
  s.quadraticCurveTo(-2.24, 0.74, -2.05, 0.8);  // nose
  s.lineTo(-1.0, 0.95);         // hood
  s.lineTo(1.75, 0.98);         // beltline
  s.quadraticCurveTo(2.2, 0.98, 2.22, 0.75); // tail
  s.lineTo(2.25, 0.45);
  s.quadraticCurveTo(2.25, 0.3, 2.2, 0.3);
  return s;
}
/** The cabin (glass area) above the beltline. */
function cabinProfile(inset = 0) {
  const s = new THREE.Shape();
  s.moveTo(-0.98 + inset, 0.95);
  s.quadraticCurveTo(-0.45 + inset, 1.33 - inset, -0.15, 1.42 - inset);
  s.lineTo(1.0, 1.44 - inset);
  s.quadraticCurveTo(1.6 - inset, 1.42 - inset, 1.9 - inset, 1.0);
  s.lineTo(-0.98 + inset, 0.95);
  return s;
}
/** Extrude a (z, y) profile across the car's width, centred, with rounded edges. */
export function extrudeSide(shape: THREE.Shape, width: number, bevel: number, exact = false) {
  // exact: shrink the outline first so the rounded edge lands exactly on it (details placed on the outline stay visible)
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.9, bevelOffset: exact ? -bevel * 0.9 : 0, bevelSegments: 3, curveSegments: 10 });
  // turn it so shape x -> car z and the extrusion runs across the car (a rotation, so faces stay outward)
  g.rotateY(-Math.PI / 2);
  g.translate((width - bevel * 2) / 2, 0, 0);
  g.computeVertexNormals();
  return g;
}

/** Real cars aren't slabs: pinch the body in towards the nose and tail, and lean the sides in above the
 * beltline. For the glass house, lean the sides in strongly towards the roof (tumblehome). */
export function sculpt(g: THREE.BufferGeometry, cabin: boolean, belt = 0.95, hl = 2.2, lean = 0.2) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let f = 1;
    const az = Math.abs(z);
    f -= 0.1 * THREE.MathUtils.smoothstep(az, hl - 0.9, hl + 0.1);
    if (z < 0) f -= 0.04 * THREE.MathUtils.smoothstep(az, hl - 0.3, hl + 0.1);
    if (cabin) f -= lean * THREE.MathUtils.clamp((y - belt) / 0.5, 0, 1);
    else {
      f -= 0.05 * THREE.MathUtils.smoothstep(y, belt - 0.25, belt);
      f -= 0.03 * (1 - THREE.MathUtils.smoothstep(y, belt - 0.65, belt - 0.4)); // tuck in under the sills
    }
    p.setX(i, x * f);
  }
  // smooth shading across the panels, keeping sharp creases where surfaces meet at an angle
  return toCreasedNormals(g, Math.PI / 5);
}

function wheel(paint: THREE.Material, tyreMat: THREE.Material, rimMat: THREE.Material) {
  const w = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.24, 20), tyreMat);
  tyre.rotation.z = Math.PI / 2;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.25, 20), rimMat);
  rim.rotation.z = Math.PI / 2;
  w.add(tyre, rim);
  // five spokes so you can see it turning
  for (let i = 0; i < 5; i++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.4, 0.06), rimMat);
    sp.position.x = 0.13;
    sp.rotation.x = (i / 5) * Math.PI * 2;
    w.add(sp);
  }
  void paint;
  return w;
}

export interface CarModel {
  root: THREE.Group;
  body: THREE.Group;
  wheels: THREE.Group[];
  steer: THREE.Group[]; // front wheel pivots
  tail: THREE.MeshBasicMaterial;
  head: THREE.MeshBasicMaterial;
}

export function buildCarModel(color = 0x8c0d0d): CarModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.25, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.7 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x05080b, metalness: 0.2, roughness: 0.12, envMapIntensity: 0.45 });
  const black = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.7 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xbfc4c8, metalness: 1, roughness: 0.25 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.92 });

  const shell = new THREE.Mesh(sculpt(extrudeSide(bodyProfile(), 1.86, 0.12), false), paint);
  const cabin = new THREE.Mesh(sculpt(extrudeSide(cabinProfile(), 1.66, 0.1), true), glass);
  // roof panel in body colour over the glass
  const roof = new THREE.Mesh(sculpt(new THREE.BoxGeometry(1.3, 0.05, 1.15, 1, 1, 4).translate(0, 1.425, 0.42), true).translate(0, -1.425, -0.42), paint);
  roof.position.set(0, 1.425, 0.42);
  body.add(roof);
  // a dark underbody so you can't see through the wheel arches
  const under = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.36, 3.7), black);
  under.position.y = 0.48;
  // bumpers, grille, mirrors
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.2, 0.06), black);
  grille.position.set(0, 0.52, -2.36);
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.18, 0.08), black);
  rearBumper.position.set(0, 0.4, 2.38);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.13, 0.02), new THREE.MeshStandardMaterial({ color: 0xeef0f4, roughness: 0.6 }));
  plate.position.set(0, 0.62, 2.39);
  body.add(shell, cabin, under, grille, rearBumper, plate);
  // black window trim along the beltline, and dark lower sills
  for (const sx of [-1, 1]) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 2.75), black);
    trim.position.set(sx * 0.8, 0.97, 0.42);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 2.0), black);
    sill.position.set(sx * 0.86, 0.36, 0.02);
    body.add(trim, sill);
  }
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.16), paint);
    m.position.set(sx * 1.0, 1.04, -0.85);
    body.add(m);
  }
  // lights
  const head = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.55, 1.35), toneMapped: false });
  const tail = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 0.04, 0.03), toneMapped: false });
  for (const sx of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.08), head);
    h.position.set(sx * 0.6, 0.74, -2.27);
    h.rotation.x = -0.25;
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.05), tail);
    t.position.set(sx * 0.58, 0.84, 2.36);
    body.add(h, t);
  }
  const wheels: THREE.Group[] = [];
  const steer: THREE.Group[] = [];
  for (const [x, z] of [[-0.8, -1.35], [0.8, -1.35], [-0.8, 1.38], [0.8, 1.38]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.35, z);
    const w = wheel(paint, tyre, chrome);
    if (x < 0) w.rotation.y = Math.PI; // rims face outwards
    pivot.add(w);
    root.add(pivot);
    wheels.push(w);
    if (z < 0) steer.push(pivot);
  }
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } });
  void L;
  return { root, body, wheels, steer, tail, head };
}

/**
 * One merged geometry for traffic cars (drawn instanced). Body vertices are white so each instance's
 * colour paints them; glass, tyres and trim keep their own dark colours. kind: 0 sedan, 1 SUV, 2 van.
 */
export function trafficCarGeometry(kind: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, c: THREE.Color) => {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.deleteAttribute('uv');
    const a = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < a.length; i += 3) a.set([c.r, c.g, c.b], i);
    geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
    parts.push(geo);
  };
  const white = new THREE.Color(1, 1, 1), glass = new THREE.Color(0.012, 0.016, 0.02), dark = new THREE.Color(0.02, 0.02, 0.022);
  const sy = kind === 0 ? 1 : kind === 1 ? 1.18 : 1.35;
  const shell = sculpt(extrudeSide(bodyProfile(), kind === 0 ? 1.8 : 1.9, 0.1), false);
  shell.scale(1, sy, 1);
  add(shell, white);
  const cab = sculpt(extrudeSide(cabinProfile(), kind === 0 ? 1.6 : 1.74, 0.08), true);
  if (kind > 0) {
    // boxier greenhouse for SUVs and vans: stretch it back and up
    cab.translate(0, -0.95, 0);
    cab.scale(1, kind === 1 ? 1.25 : 1.55, kind === 2 ? 1.2 : 1.05);
    cab.translate(0, 0.95 * sy, kind === 2 ? -0.25 : 0);
  }
  add(cab, glass);
  const roof = new THREE.BoxGeometry(kind === 0 ? 1.42 : 1.56, 0.05, kind === 0 ? 1.1 : 1.6);
  roof.translate(0, kind === 0 ? 1.43 : kind === 1 ? 1.68 : 1.92, kind === 0 ? 0.42 : 0.35);
  add(roof, white);
  const under = new THREE.BoxGeometry(1.48, 0.36, 3.6);
  under.translate(0, 0.48, 0);
  add(under, dark);
  for (const [x, z] of [[-0.8, -1.35], [0.8, -1.35], [-0.8, 1.38], [0.8, 1.38]]) {
    const w = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12);
    w.rotateZ(Math.PI / 2);
    w.translate(x, 0.34, z);
    add(w, dark);
  }
  for (const sx of [-1, 1]) {
    const h = new THREE.BoxGeometry(0.4, 0.1, 0.06);
    h.translate(sx * 0.6, 0.74 * sy, -2.3);
    add(h, new THREE.Color(1.2, 1.15, 1.0));
    const t = new THREE.BoxGeometry(0.42, 0.1, 0.05);
    t.translate(sx * 0.58, 0.84 * sy, 2.33);
    add(t, new THREE.Color(0.7, 0.03, 0.02));
  }
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}

/** A TTC-style low-floor streetcar section (one of three), 10 m long, red with a black window band. */
export function streetcarSectionGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, c: THREE.Color) => {
    const geo = g.toNonIndexed();
    geo.deleteAttribute('uv');
    const a = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < a.length; i += 3) a.set([c.r, c.g, c.b], i);
    geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
    parts.push(geo);
  };
  const red = new THREE.Color(0.55, 0.02, 0.02), black = new THREE.Color(0.015, 0.017, 0.02), grey = new THREE.Color(0.2, 0.2, 0.21), white = new THREE.Color(0.8, 0.8, 0.78);
  const lower = new THREE.BoxGeometry(2.54, 1.1, 9.8);
  lower.translate(0, 0.85, 0);
  add(lower, red);
  const band = new THREE.BoxGeometry(2.56, 1.25, 9.6);
  band.translate(0, 2.0, 0);
  add(band, black);
  const upper = new THREE.BoxGeometry(2.54, 0.45, 9.8);
  upper.translate(0, 2.85, 0);
  add(upper, red);
  const stripe = new THREE.BoxGeometry(2.58, 0.08, 9.7);
  stripe.translate(0, 1.42, 0);
  add(stripe, white);
  const roofBox = new THREE.BoxGeometry(1.6, 0.35, 4);
  roofBox.translate(0, 3.25, 0);
  add(roofBox, grey);
  const skirt = new THREE.BoxGeometry(2.4, 0.3, 9.4);
  skirt.translate(0, 0.2, 0);
  add(skirt, black);
  return mergeGeometries(parts)!;
}
