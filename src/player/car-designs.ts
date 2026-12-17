// The player's cars, built from side profiles like a car designer's drawing: the body's outline (with
// wheel arches cut out) and the glasshouse are extruded across the car, pinched at the ends, and then
// dressed with lights, grilles, wings and trim. All shapes are original, in the spirit of each kind of car.
import * as THREE from 'three';
import { extrudeSide, sculpt, type CarModel } from './car-model';

type P = [number, number] | [number, number, number, number]; // line to (z, y), or curve via (cz, cy) to (z, y)

interface Design {
  half: number; // half the length
  width: number;
  cabW: number;
  belt: number;
  lean?: number; // how much the windows lean in towards the roof
  sill: number;
  wheels: { zf: number; zr: number; rf: number; rr: number; w: number; style: 'spoke' | 'aero' | 'truck' | 'multi' | 'star' };
  top: P[]; // body outline from the front bottom corner, up over the bonnet and back down to the rear bottom
  cabin: P[]; // glasshouse outline, starting at the base of the windscreen
  roof?: { y: number; z0: number; z1: number; w: number }; // a painted roof over the glass (none = glass roof)
  head: [number, number, number, number, number][]; // x, y, z, width, height (mirrored left/right)
  tail: [number, number, number, number, number][];
  extras?: (k: Kit) => void;
}

interface Kit {
  body: THREE.Group;
  paint: THREE.Material; black: THREE.Material; chrome: THREE.Material; glass: THREE.Material; dark: THREE.Material;
  head: THREE.Material; tail: THREE.Material; amber: THREE.Material;
  box: (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, rx?: number, ry?: number) => THREE.Mesh;
  pair: (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, rx?: number) => void;
}

function outline(start: [number, number], pts: P[]) {
  const s = new THREE.Shape();
  s.moveTo(start[0], start[1]);
  for (const p of pts) if (p.length === 2) s.lineTo(p[0], p[1]); else s.quadraticCurveTo(p[0], p[1], p[2], p[3]);
  return s;
}

/** The body's side outline, with notches for the wheels. */
function sideShape(d: Design) {
  const s = new THREE.Shape();
  const rear = d.half, front = -d.half;
  s.moveTo(rear - 0.1, d.sill);
  const arch = (cz: number, r: number) => {
    const ra = r + 0.07, cy = r + 0.01;
    const a0 = Math.asin(THREE.MathUtils.clamp((d.sill - cy) / ra, -0.9, 0.9));
    s.lineTo(cz + ra * Math.cos(a0), d.sill);
    s.absarc(cz, cy, ra, a0, Math.PI - a0, false);
  };
  arch(d.wheels.zr, d.wheels.rr);
  arch(d.wheels.zf, d.wheels.rf);
  s.lineTo(front + 0.1, d.sill);
  for (const p of d.top) if (p.length === 2) s.lineTo(p[0], p[1]); else s.quadraticCurveTo(p[0], p[1], p[2], p[3]);
  return s;
}

function wheel(r: number, w: number, style: Design['wheels']['style'], tyreMat: THREE.Material, rimMat: THREE.Material, darkMat: THREE.Material) {
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 24), tyreMat);
  tyre.rotation.z = Math.PI / 2;
  const rr = r * (style === 'truck' ? 0.6 : 0.68);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, w + 0.01, 24), style === 'aero' ? darkMat : rimMat);
  rim.rotation.z = Math.PI / 2;
  g.add(tyre, rim);
  const n = style === 'multi' ? 10 : style === 'truck' ? 6 : style === 'star' ? 5 : style === 'aero' ? 0 : 5;
  for (let i = 0; i < n; i++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, rr * 1.9, style === 'multi' ? 0.035 : style === 'star' ? 0.09 : 0.06), rimMat);
    sp.position.x = w / 2 + 0.005;
    sp.rotation.x = (i / n) * Math.PI * 2;
    g.add(sp);
  }
  if (style === 'aero') {
    // flat aero cover with a few slots, like an electric car's wheels
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(rr * 0.97, rr * 0.97, 0.02, 24), rimMat);
    disc.rotation.z = Math.PI / 2; disc.position.x = w / 2 + 0.005;
    g.add(disc);
    for (let i = 0; i < 4; i++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.02, rr * 0.5, 0.05), darkMat);
      slot.position.set(w / 2 + 0.02, Math.cos((i / 4) * Math.PI * 2) * rr * 0.55, Math.sin((i / 4) * Math.PI * 2) * rr * 0.55);
      slot.rotation.x = (i / 4) * Math.PI * 2;
      g.add(slot);
    }
  }
  // hub
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(rr * 0.22, rr * 0.22, 0.02, 12), darkMat);
  hub.rotation.z = Math.PI / 2; hub.position.x = w / 2 + 0.015;
  g.add(hub);
  return g;
}

const DESIGNS: Record<string, Design> = {
  // Italian-style supercar: a low wedge, cab pushed forward, engine behind the seats, wide hips, wing
  vespera: {
    half: 2.3, width: 2.0, cabW: 1.48, belt: 0.86, lean: 0.24, sill: 0.2,
    wheels: { zf: -1.45, zr: 1.38, rf: 0.34, rr: 0.37, w: 0.3, style: 'star' },
    top: [[-2.38, 0.24, -2.36, 0.36], [-1.7, 0.66], [-0.82, 0.84], [0.9, 0.9], [1.95, 0.94], [2.38, 0.94, 2.38, 0.66], [2.36, 0.3], [2.34, 0.2, 2.2, 0.2]],
    cabin: [[-0.3, 1.1, 0.12, 1.14], [0.55, 1.13], [1.7, 0.9], [-0.82, 0.84]],
    roof: { y: 1.135, z0: 0.0, z1: 0.6, w: 1.0 },
    head: [[0.68, 0.6, -2.0, 0.44, 0.05]],
    tail: [[0.66, 0.78, 2.37, 0.5, 0.05]],
    extras: (k) => {
      // side air intakes behind the doors, engine cover slats, rear wing, diffuser, exhausts
      for (const sx of [-1, 1]) {
        k.box(k.black, 0.06, 0.24, 0.7, sx * 0.92, 0.58, 0.8, 0, sx * -0.12);
        k.box(k.black, 0.04, 0.06, 1.2, sx * 0.98, 0.3, 0.0); // side skirt
      }
      for (let i = 0; i < 4; i++) k.box(k.black, 1.0, 0.012, 0.08, 0, 0.925 + i * 0.005, 1.35 + i * 0.16);
      for (const sx of [-1, 1]) k.box(k.black, 0.05, 0.16, 0.08, sx * 0.62, 1.0, 2.08);
      k.box(k.paint, 1.75, 0.04, 0.34, 0, 1.09, 2.12, -0.06);
      k.box(k.black, 1.5, 0.12, 0.3, 0, 0.27, 2.25, 0.4);
      for (const sx of [-0.12, 0.12]) { const e = k.box(k.chrome, 0.1, 0.1, 0.1, sx, 0.4, 2.37); e.scale.set(1, 1, 1); }
      k.box(k.black, 1.3, 0.1, 0.06, 0, 0.36, -2.33); // splitter intake
      k.pair(k.black, 0.4, 0.14, 0.05, 0.62, 0.36, -2.29);
    },
  },
  // Muscle car: long flat bonnet, blunt grille with round lamps, short roof, full-width tail lamp, stripes
  ironclad: {
    half: 2.5, width: 1.98, cabW: 1.58, belt: 1.02, lean: 0.18, sill: 0.27,
    wheels: { zf: -1.58, zr: 1.45, rf: 0.37, rr: 0.38, w: 0.3, style: 'spoke' },
    top: [[-2.52, 0.5], [-2.5, 0.9], [-2.4, 0.99], [-1.0, 1.02], [1.85, 1.04], [2.5, 1.04, 2.52, 0.86], [2.52, 0.36], [2.5, 0.27, 2.4, 0.27]],
    cabin: [[-0.22, 1.38], [0.75, 1.4], [1.38, 1.36, 1.78, 1.04], [-1.0, 1.02]],
    roof: { y: 1.385, z0: -0.15, z1: 0.85, w: 1.22 },
    head: [],
    tail: [[0.0, 0.86, 2.52, 1.6, 0.1]],
    extras: (k) => {
      k.box(k.black, 1.7, 0.36, 0.06, 0, 0.74, -2.5); // grille
      for (const sx of [-1, 1]) for (const ox of [0.58, 0.36]) {
        const l = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.04, 16), k.head);
        l.rotation.x = Math.PI / 2; l.position.set(sx * ox, 0.76, -2.53); k.body.add(l);
      }
      k.box(k.paint, 0.62, 0.08, 1.0, 0, 1.06, -1.6); // bonnet scoop
      k.box(k.black, 0.5, 0.05, 0.03, 0, 1.08, -2.08);
      for (const sx of [-0.18, 0.18]) {
        k.box(k.black, 0.16, 0.02, 1.45, sx, 1.035, -0.33); // stripes over the bonnet
        k.box(k.black, 0.16, 0.02, 0.95, sx, 1.412, 0.35); // and the roof
        k.box(k.black, 0.16, 0.02, 0.65, sx, 1.06, 2.12); // and the boot
      }
      k.box(k.paint, 1.5, 0.06, 0.1, 0, 1.08, 2.42); // ducktail lip
      k.box(k.chrome, 1.85, 0.12, 0.1, 0, 0.36, -2.52);
      k.box(k.black, 1.8, 0.14, 0.08, 0, 0.4, 2.54);
      for (const sx of [-0.55, 0.55]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 12), k.chrome); e.rotation.x = Math.PI / 2; e.position.set(sx, 0.3, 2.53); k.body.add(e); }
    },
  },
  // Full-size pickup: tall square nose, big chrome grille, crew cab, open bed, high ride
  grizzly: {
    half: 2.85, width: 2.05, cabW: 1.86, belt: 1.42, lean: 0.1, sill: 0.56,
    wheels: { zf: -1.85, zr: 1.75, rf: 0.44, rr: 0.44, w: 0.32, style: 'truck' },
    top: [[-2.9, 0.75], [-2.9, 1.32], [-2.75, 1.4], [-1.2, 1.44], [0.62, 1.44], [0.62, 1.06], [2.85, 1.06], [2.88, 0.62]],
    cabin: [[-0.78, 1.98], [0.5, 2.0], [0.6, 1.44], [-1.16, 1.44]],
    roof: { y: 1.995, z0: -0.6, z1: 0.3, w: 1.5 },
    head: [[0.72, 1.18, -2.9, 0.34, 0.16]],
    tail: [[0.98, 1.25, 2.86, 0.07, 0.36]],
    extras: (k) => {
      k.box(k.chrome, 1.25, 0.42, 0.08, 0, 1.08, -2.92); // grille
      for (let i = 0; i < 3; i++) k.box(k.black, 1.15, 0.05, 0.02, 0, 0.95 + i * 0.12, -2.965);
      k.box(k.chrome, 2.02, 0.24, 0.16, 0, 0.62, -2.92); // bumpers
      k.box(k.chrome, 2.02, 0.2, 0.16, 0, 0.66, 2.92);
      // the bed: side walls, front wall, tailgate, dark floor
      for (const sx of [-1, 1]) k.box(k.paint, 0.08, 0.4, 2.2, sx * 0.97, 1.26, 1.74);
      k.box(k.paint, 2.02, 0.4, 0.08, 0, 1.26, 0.66);
      k.box(k.paint, 2.02, 0.42, 0.08, 0, 1.25, 2.82);
      k.box(k.dark, 1.85, 0.02, 2.1, 0, 1.075, 1.74);
      for (const sx of [-1, 1]) k.box(k.chrome, 0.06, 0.03, 2.2, sx * 0.97, 1.47, 1.74);
      // running boards, roof marker lamps, big mirrors
      for (const sx of [-1, 1]) k.box(k.black, 0.22, 0.05, 1.9, sx * 1.05, 0.5, -0.25);
      for (let i = -1; i <= 1; i++) k.box(k.amber, 0.08, 0.03, 0.04, i * 0.22, 2.02, -0.73);
      k.pair(k.black, 0.12, 0.3, 0.22, 1.08, 1.62, -1.0);
      k.box(k.black, 1.5, 0.3, 0.1, 0, 0.42, 0.0); // frame between the wheels
    },
  },
  // Electric saloon: smooth rounded nose with no grille, glass roof, fastback, aero wheels
  volta: {
    half: 2.37, width: 1.95, cabW: 1.6, belt: 0.97, lean: 0.24, sill: 0.25,
    wheels: { zf: -1.42, zr: 1.45, rf: 0.36, rr: 0.36, w: 0.26, style: 'aero' },
    top: [[-2.44, 0.3, -2.42, 0.52], [-2.36, 0.78, -2.0, 0.83], [-1.0, 0.96], [1.6, 1.0], [2.36, 1.0, 2.38, 0.8], [2.38, 0.4], [2.37, 0.25, 2.27, 0.25]],
    cabin: [[-0.5, 1.36, 0.0, 1.43], [0.6, 1.44], [1.42, 1.39, 2.02, 1.0], [-1.0, 0.96]],
    head: [[0.66, 0.73, -2.18, 0.4, 0.05]],
    tail: [[0.0, 0.93, 2.36, 1.55, 0.04], [0.62, 0.86, 2.37, 0.36, 0.08]],
    extras: (k) => {
      k.box(k.black, 0.9, 0.1, 0.05, 0, 0.36, -2.4); // the small lower intake is all there is
      k.box(k.black, 1.7, 0.16, 0.06, 0, 0.36, 2.38);
      for (const sx of [-1, 1]) k.box(k.black, 0.03, 0.03, 0.2, sx * 0.93, 0.85, -0.3); // flush handles
      for (const sx of [-1, 1]) k.box(k.black, 0.03, 0.03, 0.2, sx * 0.93, 0.87, 0.75);
    },
  },
  // German sports coupe: crisp shoulder line, split grille, ringed headlamps, short boot with a lip
  kessler: {
    half: 2.35, width: 1.9, cabW: 1.56, belt: 0.98, lean: 0.22, sill: 0.27,
    wheels: { zf: -1.42, zr: 1.45, rf: 0.37, rr: 0.37, w: 0.28, style: 'multi' },
    top: [[-2.4, 0.5], [-2.4, 0.76, -2.2, 0.82], [-1.05, 0.97], [1.65, 1.0], [2.3, 1.0, 2.33, 0.8], [2.35, 0.4], [2.34, 0.27, 2.25, 0.27]],
    cabin: [[-0.55, 1.32, -0.15, 1.4], [0.8, 1.41], [1.35, 1.36, 1.76, 1.0], [-1.05, 0.97]],
    roof: { y: 1.405, z0: -0.05, z1: 0.8, w: 1.15 },
    head: [[0.6, 0.71, -2.27, 0.42, 0.09]],
    tail: [[0.62, 0.86, 2.32, 0.46, 0.08]],
    extras: (k) => {
      for (const sx of [-1, 1]) {
        k.box(k.chrome, 0.24, 0.2, 0.05, sx * 0.15, 0.66, -2.37); // split grille, framed
        k.box(k.black, 0.2, 0.16, 0.05, sx * 0.15, 0.66, -2.385);
        for (const ox of [0.47, 0.73]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.012, 6, 18), k.head);
          ring.position.set(sx * ox, 0.71, -2.3); ring.rotation.y = sx * 0.2; k.body.add(ring);
        }
        k.box(k.black, 0.03, 0.06, 0.3, sx * 0.93, 0.68, -1.0); // side vent
      }
      k.box(k.black, 1.5, 0.12, 0.06, 0, 0.36, -2.4);
      k.box(k.paint, 1.3, 0.03, 0.12, 0, 1.015, 2.26); // boot lip
      k.box(k.black, 1.6, 0.14, 0.06, 0, 0.38, 2.36);
      for (const sx of [-0.62, -0.46, 0.46, 0.62]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.1, 12), k.chrome); e.rotation.x = Math.PI / 2; e.position.set(sx, 0.3, 2.36); k.body.add(e); }
    },
  },
};

export function buildDesign(id: string, color: number): CarModel {
  const d = DESIGNS[id] ?? DESIGNS.kessler;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.3, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.75 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x05080b, metalness: 0.2, roughness: 0.1, envMapIntensity: 0.5 });
  const black = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.8 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc4c8cc, metalness: 1, roughness: 0.22 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.92 });
  const head = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.55, 1.35), toneMapped: false });
  const tail = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 0.04, 0.03), toneMapped: false });
  const amber = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.6, 0.05), toneMapped: false });
  const box: Kit['box'] = (m, w, h, dd, x, y, z, rx = 0, ry = 0) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), m);
    b.position.set(x, y, z); b.rotation.set(rx, ry, 0);
    body.add(b);
    return b;
  };
  const pair: Kit['pair'] = (m, w, h, dd, x, y, z, rx = 0) => { box(m, w, h, dd, -x, y, z, rx); box(m, w, h, dd, x, y, z, rx); };

  const lean = d.lean ?? 0.2;
  body.add(new THREE.Mesh(sculpt(extrudeSide(sideShape(d), d.width, 0.12, true), false, d.belt, d.half), paint));
  const cab = outline([d.cabin[d.cabin.length - 1][0], d.cabin[d.cabin.length - 1][1]] as [number, number], d.cabin);
  body.add(new THREE.Mesh(sculpt(extrudeSide(cab, d.cabW, 0.1, true), true, d.belt, d.half, lean), glass));
  if (d.roof) {
    const r = d.roof, len = r.z1 - r.z0;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(r.w, 0.05, len + 0.3), paint);
    roof.position.set(0, r.y, (r.z0 + r.z1) / 2);
    body.add(roof);
  }
  // dark underbody so you can't see through the wheel arches
  box(black, d.width - 0.4, 0.34, d.half * 2 - 0.9, 0, d.sill + 0.2, 0);
  for (const [x, y, z, w, h] of d.head) pair(head, w, h, 0.06, x, y, z, -0.2);
  for (const [x, y, z, w, h] of d.tail) if (x === 0) box(tail, w, h, 0.05, 0, y, z); else pair(tail, w, h, 0.05, x, y, z);
  // mirrors
  const mz = d.cabin[d.cabin.length - 1][0] + 0.2;
  pair(paint, 0.2, 0.11, 0.15, d.cabW / 2 + 0.12, d.belt + 0.08, mz);
  d.extras?.({ body, paint, black, chrome, glass, dark, head, tail, amber, box, pair });

  const wheels: THREE.Group[] = [];
  const steer: THREE.Group[] = [];
  const W = d.wheels;
  const tx = d.width / 2 - W.w / 2 - 0.05;
  for (const [x, z, r] of [[-tx, W.zf, W.rf], [tx, W.zf, W.rf], [-tx, W.zr, W.rr], [tx, W.zr, W.rr]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, r, z);
    const w = wheel(r, W.w, W.style, tyre, chrome, dark);
    if (x < 0) w.rotation.y = Math.PI; // rims face outwards
    pivot.add(w);
    root.add(pivot);
    wheels.push(w);
    if (z < 0) steer.push(pivot);
  }
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return { root, body, wheels, steer, tail, head };
}
