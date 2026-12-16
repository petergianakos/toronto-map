// Street furniture drawn with a handful of instanced meshes for the whole visible city:
// trees, street lamps (glowing at night) and traffic signals (cycling red/amber/green).
// Rebuilt from the loaded chunks when they change or the player moves on.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ChunkStreamer } from './streaming';
import { trafficCarGeometry } from '../player/car-model';
import { PAINT } from './traffic';

const tmp = new THREE.Object3D();
const col = new THREE.Color();

function paint(g: THREE.BufferGeometry, c: THREE.Color | ((y: number, x: number, z: number) => THREE.Color)) {
  const p = g.attributes.position;
  const a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const cc = typeof c === 'function' ? c(p.getY(i), p.getX(i), p.getZ(i)) : c;
    a[i * 3] = cc.r; a[i * 3 + 1] = cc.g; a[i * 3 + 2] = cc.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const hash = (x: number) => { const s = Math.sin(x * 127.1) * 43758.5453; return s - Math.floor(s); };

/** Leaf clusters drawn on a canvas: many small leaves in varied greens with see-through gaps.
 * The bottom-left corner is solid bark colour, used by the trunk and branches. */
function leafTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 420; i++) {
    const x = 128 + (rnd() - 0.5) * 230 * Math.sqrt(rnd()) * 1.1, y = 128 + (rnd() - 0.5) * 230 * Math.sqrt(rnd()) * 1.1;
    if (Math.hypot(x - 128, y - 128) > 118) continue;
    const l = 22 + rnd() * 26, h = 85 + rnd() * 30, sat = 35 + rnd() * 30;
    g.fillStyle = `hsl(${h}, ${sat}%, ${l}%)`;
    g.save();
    g.translate(x, y);
    g.rotate(rnd() * Math.PI * 2);
    g.beginPath();
    g.ellipse(0, 0, 7 + rnd() * 5, 3.5 + rnd() * 2.5, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.fillStyle = '#3a2c22';
  g.fillRect(0, 248, 8, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A broadleaf tree (maple/oak-ish) about 9 m tall: trunk, branches and a lumpy crown, darker inside and below. */
function treeGeometry(variant: number) {
  const parts: THREE.BufferGeometry[] = [];
  const bark = new THREE.Color(0.75, 0.75, 0.75); // the bark colour comes from the texture corner
  const trunk = new THREE.CylinderGeometry(0.16, 0.26, 4.2, 7);
  trunk.translate(0, 2.1, 0);
  parts.push(paint(trunk, bark));
  for (let i = 0; i < 3; i++) {
    const b = new THREE.CylinderGeometry(0.06, 0.12, 2.4, 5);
    b.translate(0, 1.2, 0);
    b.rotateZ(0.7);
    b.rotateY((i / 3) * Math.PI * 2 + variant);
    b.translate(0, 3.6, 0);
    parts.push(paint(b, bark));
  }
  // the crown: dozens of crossed leaf cards (alpha-cut leaf texture) filling a lumpy volume.
  // Normals point out from the crown centre so it shades like a soft, leafy mass, not flat cards.
  const centre = new THREE.Vector3(0, 6.4, 0);
  const cards = variant === 2 ? 30 : 38;
  const rx = variant === 1 ? 2.6 : 3.1, ry = variant === 1 ? 2.9 : 2.4;
  for (let i = 0; i < cards; i++) {
    const u = hash(i * 1.7 + variant * 31), v = hash(i * 2.3 + variant * 17 + 5), w = hash(i * 3.1 + variant * 7 + 9);
    const th = u * Math.PI * 2, ph = Math.acos(1 - 2 * v), rr = Math.cbrt(w) * 0.85;
    const pos = new THREE.Vector3(Math.sin(ph) * Math.cos(th) * rx * rr, Math.cos(ph) * ry * rr, Math.sin(ph) * Math.sin(th) * rx * rr).add(centre);
    const size = 1.9 + hash(i + variant * 3) * 1.1;
    const q = new THREE.PlaneGeometry(size, size);
    q.rotateX(hash(i * 5.1) * Math.PI);
    q.rotateY(hash(i * 6.7) * Math.PI);
    q.rotateZ(hash(i * 8.3) * Math.PI);
    q.translate(pos.x, pos.y, pos.z);
    const qp = q.attributes.position, qn = q.attributes.normal;
    for (let k = 0; k < qp.count; k++) {
      const n = new THREE.Vector3(qp.getX(k), qp.getY(k), qp.getZ(k)).sub(centre);
      n.y += 1.2; // a bit more sky light on the whole crown
      n.normalize();
      qn.setXYZ(k, n.x, n.y, n.z);
    }
    parts.push(paint(q, (y, x, z) => {
      // darker inside and underneath the crown
      const k = THREE.MathUtils.clamp((y - 4.4) / 4.2, 0, 1);
      const outer = Math.min(1, Math.hypot(x, z) / rx);
      return new THREE.Color(0.5, 0.62, 0.42).multiplyScalar(0.45 + 0.45 * k + 0.3 * outer);
    }));
  }
  for (const g of parts.slice(0, 4)) g.attributes.uv && (g.attributes.uv as THREE.BufferAttribute).array.fill(0.01);
  for (const g of parts) if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
}

// ---- street furniture (local +z points towards the road) ----
const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
function boxAt(w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.Color) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.translate(x, y + h / 2, z);
  return paint(g, c);
}
function cylAt(r0: number, r1: number, h: number, x: number, y: number, z: number, c: THREE.Color, seg = 10) {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg).toNonIndexed();
  g.translate(x, y + h / 2, z);
  return paint(g, c);
}
function furnitureGeometry(kind: number) {
  const parts: THREE.BufferGeometry[] = [];
  if (kind === 0) {
    // fire hydrant: red barrel, silver cap and nozzles
    const red = C(0.42, 0.03, 0.02), steel = C(0.45, 0.45, 0.43);
    parts.push(cylAt(0.2, 0.22, 0.08, 0, 0, 0, red), cylAt(0.14, 0.15, 0.62, 0, 0.08, 0, red), cylAt(0.17, 0.17, 0.06, 0, 0.66, 0, red));
    const top = new THREE.SphereGeometry(0.15, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
    top.translate(0, 0.72, 0);
    parts.push(paint(top, steel), cylAt(0.03, 0.03, 0.06, 0, 0.86, 0, steel));
    for (const a of [0, Math.PI / 2, -Math.PI / 2]) {
      const n = new THREE.CylinderGeometry(0.06, 0.06, 0.16, 8).toNonIndexed();
      n.rotateX(Math.PI / 2); n.translate(0, 0.45, 0.16); n.rotateY(a);
      parts.push(paint(n, steel));
    }
  } else if (kind === 1) {
    // city litter/recycling bin: dark grey body, coloured openings
    const body = C(0.09, 0.1, 0.11);
    parts.push(boxAt(1.0, 1.1, 0.55, 0, 0, 0, body), boxAt(1.04, 0.06, 0.6, 0, 1.1, 0, C(0.14, 0.15, 0.16)));
    parts.push(boxAt(0.32, 0.16, 0.02, -0.24, 0.82, 0.28, C(0.02, 0.12, 0.35)), boxAt(0.32, 0.16, 0.02, 0.24, 0.82, 0.28, C(0.05, 0.05, 0.05)));
  } else if (kind === 2) {
    // bench: wooden slats on black steel legs, facing the road
    const wood = C(0.25, 0.14, 0.07), iron = C(0.03, 0.03, 0.03);
    for (let i = 0; i < 3; i++) parts.push(boxAt(1.8, 0.04, 0.12, 0, 0.44, -0.15 + i * 0.15, wood));
    for (let i = 0; i < 2; i++) {
      const b = boxAt(1.8, 0.11, 0.04, 0, 0.6 + i * 0.16, -0.27, wood);
      parts.push(b);
    }
    for (const x of [-0.75, 0.75]) parts.push(boxAt(0.06, 0.44, 0.45, x, 0, -0.03, iron), boxAt(0.06, 0.45, 0.05, x, 0.44, -0.27, iron));
  } else {
    // transit shelter: steel frame, roof, an ad panel at one end (the glass is separate)
    const frame = C(0.12, 0.13, 0.14);
    for (const [x, z] of [[-1.9, -0.7], [1.9, -0.7], [-1.9, 0.7], [1.9, 0.7]]) parts.push(boxAt(0.08, 2.4, 0.08, x, 0, z, frame));
    parts.push(boxAt(4.1, 0.12, 1.75, 0, 2.4, 0, frame));
    parts.push(boxAt(0.12, 2.0, 1.3, -1.95, 0.25, 0, C(0.2, 0.2, 0.22)));
    parts.push(boxAt(2.2, 0.05, 0.4, 0.6, 0.45, -0.55, C(0.3, 0.31, 0.32))); // seat
  }
  return mergeGeometries(parts)!;
}
function shelterGlassGeometry() {
  const back = new THREE.PlaneGeometry(3.7, 2.1);
  back.translate(0, 1.25, -0.7);
  const side = new THREE.PlaneGeometry(1.3, 2.1);
  side.rotateY(Math.PI / 2);
  side.translate(1.9, 1.25, 0);
  return mergeGeometries([back, side])!;
}
/** The lit advertising panel at the shelter's end (invented ads, glowing a little). */
function shelterAdGeometry() {
  const g = new THREE.PlaneGeometry(1.1, 1.7);
  g.rotateY(Math.PI / 2);
  g.translate(-1.88, 1.25, 0);
  const g2 = g.clone(); g2.rotateY(Math.PI); g2.translate(-3.76, 0, 0);
  return mergeGeometries([g, g2])!;
}

function shelterAdTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 200;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 200);
  grad.addColorStop(0, '#1d4f8a'); grad.addColorStop(1, '#0b1a33');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 200);
  g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(64, 70, 34, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff'; g.font = '900 22px Arial Black, Impact, sans-serif'; g.textAlign = 'center';
  g.fillText('LAKESHORE', 64, 140); g.fillText('COLA', 64, 165);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Toronto-style street light: tall grey pole with a curved arm and a cobra-head lamp. */
function lampGeometry() {
  const grey = new THREE.Color(0.32, 0.33, 0.33);
  const pole = new THREE.CylinderGeometry(0.09, 0.14, 8.5, 8);
  pole.translate(0, 4.25, 0);
  const arm = new THREE.CylinderGeometry(0.05, 0.06, 2.6, 6);
  arm.rotateX(Math.PI / 2 - 0.12);
  arm.translate(0, 8.6, 1.25);
  const base = new THREE.CylinderGeometry(0.22, 0.26, 0.6, 8);
  base.translate(0, 0.3, 0);
  const head = new THREE.BoxGeometry(0.42, 0.16, 0.85);
  head.translate(0, 8.72, 2.6);
  return mergeGeometries([pole, arm, base, head].map((g) => paint(g.toNonIndexed(), grey)))!;
}
function lampGlowGeometry() {
  const g = new THREE.PlaneGeometry(0.34, 0.7);
  g.rotateX(Math.PI / 2);
  g.translate(0, 8.63, 2.6);
  return g;
}

/** Signal pole with a mast arm reaching over the road and two signal heads. */
function signalGeometry() {
  const dark = new THREE.Color(0.06, 0.06, 0.065);
  const metal = new THREE.Color(0.3, 0.31, 0.31);
  const pole = new THREE.CylinderGeometry(0.13, 0.17, 6.4, 8);
  pole.translate(0, 3.2, 0);
  const arm = new THREE.CylinderGeometry(0.07, 0.1, 7, 6);
  arm.rotateX(Math.PI / 2);
  arm.translate(0, 6.1, 3.5);
  const parts = [paint(pole.toNonIndexed(), metal), paint(arm.toNonIndexed(), metal)];
  for (const z of [3.2, 6.4]) {
    const head = new THREE.BoxGeometry(0.36, 1.05, 0.3);
    head.translate(0, 5.4, z);
    const plate = new THREE.BoxGeometry(0.62, 1.3, 0.04);
    plate.translate(0, 5.4, z + 0.17);
    parts.push(paint(head.toNonIndexed(), dark), paint(plate.toNonIndexed(), new THREE.Color(0.55, 0.45, 0.05)));
  }
  return mergeGeometries(parts)!;
}
function signalLightsGeometry() {
  // three discs per head, facing the oncoming traffic (−x side of the head)
  const parts: THREE.BufferGeometry[] = [];
  for (const z of [3.2, 6.4]) for (let i = 0; i < 3; i++) {
    const d = new THREE.CircleGeometry(0.11, 10);
    d.rotateY(-Math.PI / 2);
    d.translate(-0.19, 5.75 - i * 0.33, z);
    const c = [new THREE.Color(1, 0.08, 0.05), new THREE.Color(1, 0.6, 0.05), new THREE.Color(0.1, 1, 0.45)][i];
    const a = new Float32Array(d.attributes.position.count * 4);
    for (let k = 0; k < d.attributes.position.count; k++) a.set([c.r, c.g, c.b, i], k * 4);
    d.setAttribute('lamp', new THREE.BufferAttribute(a, 4));
    parts.push(d.toNonIndexed());
  }
  return mergeGeometries(parts)!;
}

const LIMITS = [
  { trees: 3500, range: 260 },
  { trees: 9000, range: 380 },
  { trees: 16000, range: 520 },
];

export class Props {
  readonly group = new THREE.Group();
  private trees: THREE.InstancedMesh[];
  private lamps: THREE.InstancedMesh;
  private glows: THREE.InstancedMesh;
  private signals: THREE.InstancedMesh;
  private lights: THREE.InstancedMesh;
  private furniture: THREE.InstancedMesh[];
  private parked: THREE.InstancedMesh[];
  private shelterGlass: THREE.InstancedMesh;
  private shelterAds: THREE.InstancedMesh;
  private adMat = new THREE.MeshBasicMaterial({ color: 0xd8e8ff, toneMapped: false });
  private version = -1;
  private cx = Infinity;
  private cz = Infinity;
  private level = 1;
  private glowMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false });
  private pools: THREE.InstancedMesh;
  private poolMat: THREE.MeshBasicMaterial;
  private uPhase = { value: 0 };
  private uNightL = { value: 0 };

  constructor(scene: THREE.Scene, private streamer: ChunkStreamer) {
    const leaf = new THREE.MeshLambertMaterial({ vertexColors: true, map: leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide });
    this.trees = [0, 1, 2].map((v) => {
      const m = new THREE.InstancedMesh(treeGeometry(v), leaf, LIMITS[2].trees / 2);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(m.count * 3), 3);
      return m;
    });
    const metal = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.furniture = [0, 1, 2, 3].map((k) => new THREE.InstancedMesh(furnitureGeometry(k), metal, 3000));
    const carMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.3, envMapIntensity: 0.8 });
    this.parked = [0, 1, 2].map((k) => {
      const m = new THREE.InstancedMesh(trafficCarGeometry(k), carMat, 2500);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(2500 * 3), 3);
      return m;
    });
    this.shelterGlass = new THREE.InstancedMesh(shelterGlassGeometry(), new THREE.MeshStandardMaterial({ color: 0x9fb4c0, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }), 600);
    this.adMat.map = shelterAdTexture();
    this.shelterAds = new THREE.InstancedMesh(shelterAdGeometry(), this.adMat, 600);
    this.lamps = new THREE.InstancedMesh(lampGeometry(), metal, 6000);
    this.glows = new THREE.InstancedMesh(lampGlowGeometry(), this.glowMat, 6000);
    this.signals = new THREE.InstancedMesh(signalGeometry(), metal, 1500);
    const lightMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    lightMat.onBeforeCompile = (s) => {
      s.uniforms.uPhase = this.uPhase;
      s.uniforms.uNightL = this.uNightL;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 lamp;\nvarying vec3 vLampC;\nvarying float vOn;\nuniform float uPhase;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vLampC = lamp.rgb;
// each intersection runs its own cycle: 0 red, 1 amber, 2 green
float ph = fract(uPhase + instanceMatrix[3].x * 0.013 + instanceMatrix[3].z * 0.017);
// alternate the two directions of an intersection
if (abs(instanceMatrix[0].x) > 0.707) ph = fract(ph + 0.5);
float state = ph < 0.45 ? 2.0 : (ph < 0.5 ? 1.0 : 0.0);
vOn = abs(lamp.w - state) < 0.5 ? 1.0 : 0.0;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vLampC;\nvarying float vOn;\nuniform float uNightL;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4(mix(vLampC * 0.08, vLampC * (1.6 + uNightL * 1.4), vOn), opacity);');
    };
    this.lights = new THREE.InstancedMesh(signalLightsGeometry(), lightMat, 1500);
    // pools of warm light on the street under each lamp at night (additive, no real lights needed)
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const cx = cv.getContext('2d')!;
    const grad = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = grad;
    cx.fillRect(0, 0, 64, 64);
    this.poolMat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(cv), color: 0xffb46a, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const pg = new THREE.PlaneGeometry(1, 1);
    pg.rotateX(-Math.PI / 2);
    pg.scale(15, 1, 18);
    pg.translate(0, 0.06, 3.2);
    this.pools = new THREE.InstancedMesh(pg, this.poolMat, 6000);
    this.pools.renderOrder = 1.5;
    for (const m of [...this.trees, this.lamps, this.signals, ...this.furniture, ...this.parked]) { m.castShadow = true; m.receiveShadow = true; }
    for (const m of [...this.trees, this.lamps, this.glows, this.signals, this.lights, this.pools, ...this.furniture, this.shelterGlass, this.shelterAds, ...this.parked]) {
      m.count = 0;
      m.frustumCulled = false; // spread over the whole area; bounds are rebuilt rarely
      this.group.add(m);
    }
    scene.add(this.group);
  }

  setLevel(level: number) {
    this.level = level;
    this.version = -1;
    for (const t of this.trees) t.castShadow = level > 0;
  }

  update(x: number, z: number, night: number, time: number) {
    this.uPhase.value = (time / 40) % 1; // a full light cycle every 40 s
    this.uNightL.value = night;
    this.glowMat.color.setRGB(0.25 + night * 1.6, 0.22 + night * 1.25, 0.18 + night * 0.75);
    this.poolMat.opacity = night * 0.42;
    this.adMat.color.setRGB(0.75 + night * 0.5, 0.8 + night * 0.5, 0.85 + night * 0.5);
    this.pools.visible = night > 0.02;
    if (this.streamer.version === this.version && Math.hypot(x - this.cx, z - this.cz) < 80) return;
    this.version = this.streamer.version;
    this.cx = x; this.cz = z;
    const lim = LIMITS[this.level];
    const r2 = lim.range * lim.range;
    const counts = [0, 0, 0];
    let nl = 0, ns = 0, nsh = 0;
    const nf = [0, 0, 0, 0];
    const np = [0, 0, 0];
    const per = lim.trees / 3;
    this.solid.clear();
    for (const c of this.streamer.loaded.values()) {
      const { trees, lamps, signals, furniture, parked } = c.props;
      for (let i = 0; i < parked.length; i += 4) {
        const px = parked[i], pz = parked[i + 1], seed = parked[i + 3];
        if ((px - x) ** 2 + (pz - z) ** 2 > r2 * 0.6) continue;
        const k = seed % 10 < 6 ? 0 : seed % 10 < 9 ? 1 : 2;
        if (np[k] >= 2500) continue;
        const yaw = parked[i + 2];
        tmp.position.set(px, 0, pz);
        tmp.rotation.set(0, yaw, 0);
        tmp.scale.set(1, 1, 1);
        tmp.updateMatrix();
        this.parked[k].setMatrixAt(np[k], tmp.matrix);
        this.parked[k].setColorAt(np[k]++, PAINT[Math.floor(seed / 10) % PAINT.length]);
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        this.addSolid(px + fx * 1.25, pz + fz * 1.25, 0.95);
        this.addSolid(px - fx * 1.25, pz - fz * 1.25, 0.95);
      }
      for (let i = 0; i < furniture.length; i += 4) {
        const fx = furniture[i], fz = furniture[i + 1], k = furniture[i + 3] | 0;
        if ((fx - x) ** 2 + (fz - z) ** 2 > r2 * 0.5 || nf[k] >= 3000) continue;
        tmp.position.set(fx, 0, fz);
        tmp.rotation.set(0, furniture[i + 2], 0);
        tmp.scale.set(1, 1, 1);
        tmp.updateMatrix();
        this.furniture[k].setMatrixAt(nf[k]++, tmp.matrix);
        if (k === 3 && nsh < 600) {
          this.shelterGlass.setMatrixAt(nsh, tmp.matrix);
          this.shelterAds.setMatrixAt(nsh++, tmp.matrix);
          // the shelter's two ends
          const ca = Math.cos(furniture[i + 2]), sa = Math.sin(furniture[i + 2]);
          this.addSolid(fx + ca * 1.4, fz - sa * 1.4, 0.9);
          this.addSolid(fx - ca * 1.4, fz + sa * 1.4, 0.9);
        } else this.addSolid(fx, fz, k === 0 ? 0.2 : k === 1 ? 0.45 : 0.5);
      }
      for (let i = 0; i < trees.length; i += 4) {
        const tx = trees[i], tz = trees[i + 1];
        if ((tx - x) ** 2 + (tz - z) ** 2 > r2) continue;
        const v = trees[i + 3] | 0, m = this.trees[v];
        if (counts[v] >= per) continue;
        const s = trees[i + 2];
        this.addSolid(tx, tz, 0.25 * s);
        tmp.position.set(tx, 0, tz);
        tmp.rotation.set(0, hash(tx * 0.37 + tz) * 6.283, 0);
        tmp.scale.set(s, s * (0.9 + hash(tz) * 0.25), s);
        tmp.updateMatrix();
        m.setMatrixAt(counts[v], tmp.matrix);
        // seasonal-ish variety: deep greens, a few lighter and yellower ones
        const h = hash(tx + tz * 1.3);
        col.setRGB(0.85 + h * 0.35, 0.9 + h * 0.25, 0.8 + (1 - h) * 0.3);
        m.setColorAt(counts[v]++, col);
      }
      for (let i = 0; i < lamps.length && nl < 6000; i += 3) {
        if ((lamps[i] - x) ** 2 + (lamps[i + 1] - z) ** 2 > r2) continue;
        this.addSolid(lamps[i], lamps[i + 1], 0.18);
        tmp.position.set(lamps[i], 0, lamps[i + 1]);
        tmp.rotation.set(0, lamps[i + 2], 0);
        tmp.scale.set(1, 1, 1);
        tmp.updateMatrix();
        this.lamps.setMatrixAt(nl, tmp.matrix);
        this.glows.setMatrixAt(nl, tmp.matrix);
        this.pools.setMatrixAt(nl++, tmp.matrix);
      }
      for (let i = 0; i < signals.length && ns < 1500; i += 3) {
        if ((signals[i] - x) ** 2 + (signals[i + 1] - z) ** 2 > r2) continue;
        this.addSolid(signals[i], signals[i + 1], 0.22);
        tmp.position.set(signals[i], 0, signals[i + 1]);
        tmp.rotation.set(0, signals[i + 2], 0);
        tmp.scale.set(1, 1, 1);
        tmp.updateMatrix();
        this.signals.setMatrixAt(ns, tmp.matrix);
        this.lights.setMatrixAt(ns++, tmp.matrix);
      }
    }
    this.trees.forEach((m, v) => {
      m.count = counts[v];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
    for (const [m, n] of [[this.lamps, nl], [this.glows, nl], [this.pools, nl], [this.signals, ns], [this.lights, ns],
      [this.furniture[0], nf[0]], [this.furniture[1], nf[1]], [this.furniture[2], nf[2]], [this.furniture[3], nf[3]], [this.shelterGlass, nsh], [this.shelterAds, nsh], [this.parked[0], np[0]], [this.parked[1], np[1]], [this.parked[2], np[2]]] as const) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  set visible(v: boolean) { this.group.visible = v; }

  // ---- poles and trunks are solid: a coarse grid of [x, z, radius] for quick lookups ----
  private solid = new Map<number, number[]>();
  private addSolid(x: number, z: number, r: number) {
    const k = Math.floor(x / 8) * 65536 + Math.floor(z / 8);
    let a = this.solid.get(k);
    if (!a) this.solid.set(k, (a = []));
    a.push(x, z, r);
  }

  /** Push-out for a car-shaped box (centre, forward unit vector, half length/width) against nearby poles and trunks. */
  collideBox(x: number, z: number, fx: number, fz: number, hl: number, hw: number) {
    const gx = Math.floor(x / 8), gz = Math.floor(z / 8);
    let best: { nx: number; nz: number; depth: number } | null = null;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const a = this.solid.get((gx + dx) * 65536 + gz + dz);
      if (!a) continue;
      for (let i = 0; i < a.length; i += 3) {
        const px = a[i] - x, pz = a[i + 1] - z, r = a[i + 2];
        // pole in the car's own frame
        const lf = px * fx + pz * fz, ls = px * -fz + pz * fx;
        const cf = Math.max(-hl, Math.min(hl, lf)), cs = Math.max(-hw, Math.min(hw, ls));
        const ef = lf - cf, es = ls - cs, d = Math.hypot(ef, es);
        let nf: number, ns: number, depth: number;
        if (d > 1e-4) {
          if (d >= r) continue;
          nf = -ef / d; ns = -es / d; depth = r - d;
        } else {
          // centre inside the box: push out the shortest way
          const df = hl - Math.abs(lf), ds = hw - Math.abs(ls);
          if (df < ds) { nf = -Math.sign(lf) || -1; ns = 0; depth = df + r; } else { nf = 0; ns = -Math.sign(ls) || -1; depth = ds + r; }
        }
        if (!best || depth > best.depth) best = { nx: nf * fx + ns * -fz, nz: nf * fz + ns * fx, depth };
      }
    }
    return best;
  }
}
