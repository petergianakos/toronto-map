// Street furniture drawn with a handful of instanced meshes for the whole visible city:
// trees, street lamps (glowing at night) and traffic signals (cycling red/amber/green).
// Rebuilt from the loaded chunks when they change or the player moves on.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ChunkStreamer } from './streaming';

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

/** A broadleaf tree (maple/oak-ish) about 9 m tall: trunk, branches and a lumpy crown, darker inside and below. */
function treeGeometry(variant: number) {
  const parts: THREE.BufferGeometry[] = [];
  const bark = new THREE.Color(0.11, 0.08, 0.06);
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
  const blobs = variant === 2 ? 5 : 6;
  for (let i = 0; i < blobs; i++) {
    const r = 1.6 + hash(i + variant * 7) * 1.1;
    const s = new THREE.IcosahedronGeometry(r, 1);
    // lumpy, so it doesn't read as a ball
    const p = s.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const n = 0.82 + 0.3 * hash(Math.round(x * 3) * 13 + Math.round(y * 3) * 7 + Math.round(z * 3) + i);
      p.setXYZ(k, x * n, y * n * 0.85, z * n);
    }
    const a = (i / blobs) * Math.PI * 2 + variant;
    const d = i === 0 ? 0 : 1.5 + hash(i * 3 + variant) * 0.6;
    s.translate(Math.cos(a) * d, 6 + (i === 0 ? 1.2 : hash(i + 11) * 1.6 - 0.3), Math.sin(a) * d);
    s.computeVertexNormals();
    parts.push(paint(s, (y, x, z) => {
      // light from above, darker on the underside and inside of the crown
      const k = THREE.MathUtils.clamp((y - 4.2) / 4.5, 0, 1);
      const outer = Math.min(1, Math.hypot(x, z) / 3.2);
      return new THREE.Color(0.06, 0.12, 0.035).multiplyScalar(0.55 + 0.6 * k + 0.25 * outer);
    }));
  }
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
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
    const leaf = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.trees = [0, 1, 2].map((v) => {
      const m = new THREE.InstancedMesh(treeGeometry(v), leaf, LIMITS[2].trees / 2);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(m.count * 3), 3);
      return m;
    });
    const metal = new THREE.MeshLambertMaterial({ vertexColors: true });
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
    for (const m of [...this.trees, this.lamps, this.signals]) { m.castShadow = true; m.receiveShadow = true; }
    for (const m of [...this.trees, this.lamps, this.glows, this.signals, this.lights, this.pools]) {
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
    this.pools.visible = night > 0.02;
    if (this.streamer.version === this.version && Math.hypot(x - this.cx, z - this.cz) < 80) return;
    this.version = this.streamer.version;
    this.cx = x; this.cz = z;
    const lim = LIMITS[this.level];
    const r2 = lim.range * lim.range;
    const counts = [0, 0, 0];
    let nl = 0, ns = 0;
    const per = lim.trees / 3;
    for (const c of this.streamer.loaded.values()) {
      const { trees, lamps, signals } = c.props;
      for (let i = 0; i < trees.length; i += 4) {
        const tx = trees[i], tz = trees[i + 1];
        if ((tx - x) ** 2 + (tz - z) ** 2 > r2) continue;
        const v = trees[i + 3] | 0, m = this.trees[v];
        if (counts[v] >= per) continue;
        const s = trees[i + 2];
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
    for (const [m, n] of [[this.lamps, nl], [this.glows, nl], [this.pools, nl], [this.signals, ns], [this.lights, ns]] as const) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
    }
  }

  set visible(v: boolean) { this.group.visible = v; }
}
