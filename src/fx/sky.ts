// Sky dome, sun/ambient light, fog and the day/night cycle.
import * as THREE from 'three';
import { buildingUniforms } from '../world/buildings';

const DAY_LENGTH_S = 8 * 60; // a full 24h cycle takes 8 real minutes

const KEYS: { t: number; top: string; hor: string; sun: string; sunI: number; amb: number }[] = [
  { t: 0, top: '#060a1c', hor: '#1a2140', sun: '#6a7cff', sunI: 0.15, amb: 0.32 },
  { t: 5, top: '#0b1230', hor: '#2a2a50', sun: '#6a7cff', sunI: 0.15, amb: 0.34 },
  { t: 6.3, top: '#3a4a86', hor: '#ff9a5c', sun: '#ffb070', sunI: 0.9, amb: 0.55 },
  { t: 8, top: '#4f8fd8', hor: '#ffd2a0', sun: '#ffe2b8', sunI: 2.6, amb: 0.7 },
  { t: 12, top: '#3f86e0', hor: '#bfe0ff', sun: '#fff4e0', sunI: 3.3, amb: 0.8 },
  { t: 17, top: '#4a84d0', hor: '#ffd9a8', sun: '#ffd8a0', sunI: 2.8, amb: 0.72 },
  { t: 19.2, top: '#5a4a8a', hor: '#ff7a48', sun: '#ff8a50', sunI: 1.0, amb: 0.6 },
  { t: 20.5, top: '#141a3c', hor: '#3a2a50', sun: '#6a7cff', sunI: 0.2, amb: 0.38 },
  { t: 24, top: '#060a1c', hor: '#1a2140', sun: '#6a7cff', sunI: 0.15, amb: 0.32 },
];

export class Sky {
  hours = 17.5; // start in the golden hour
  speed = 1;
  readonly sun = new THREE.DirectionalLight(0xffffff, 2);
  readonly hemi = new THREE.HemisphereLight(0xbfd8ff, 0x8a7a66, 1);
  readonly dome: THREE.Mesh;
  readonly fog: THREE.Fog;
  private uniforms = {
    uTop: { value: new THREE.Color() },
    uHor: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3() },
    uSunCol: { value: new THREE.Color() },
    uNight: { value: 0 },
    uTime: { value: 0 },
    uCloud: { value: 0 },
    uMist: { value: 0 },
    uFogCol: { value: new THREE.Color() },
  };
  night = 0;
  /** 0 = clear sky, 1 = solid grey overcast (set by the weather) */
  overcast = 0;
  /** lightning: brief bright flashes */
  flash = 0;
  /** 0..1: how much fog hides the sky (set by the weather) */
  mist = 0;
  // a tiny copy of the sky (and a grey city below the horizon) for glossy reflections on the car
  private envScene = new THREE.Scene();
  private envMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true });
  private envSphere: THREE.Mesh;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private envTimer = 0;

  /** Sun shadows around the player: size = shadow map resolution (0 = off), range = half-width in metres. */
  setShadows(renderer: THREE.WebGLRenderer, size: number, range: number) {
    renderer.shadowMap.enabled = size > 0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = size > 0;
    if (!size) return;
    const s = this.sun.shadow;
    if (s.mapSize.x !== size) { s.mapSize.set(size, size); s.map?.dispose(); s.map = null; }
    const c = s.camera as THREE.OrthographicCamera;
    c.left = c.bottom = -range; c.right = c.top = range;
    c.near = 10; c.far = 1400;
    c.updateProjectionMatrix();
    s.bias = -0.0004;
    s.normalBias = 0.6;
    s.radius = 3;
  }

  constructor(private scene: THREE.Scene) {
    const sg = new THREE.SphereGeometry(10, 24, 12);
    sg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(sg.attributes.position.count * 3), 3));
    this.envSphere = new THREE.Mesh(sg, this.envMat);
    this.envScene.add(this.envSphere);
    this.fog = new THREE.Fog(0xbfe0ff, 350, 1000);
    scene.fog = this.fog;
    scene.add(this.sun, this.sun.target, this.hemi);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
      fragmentShader: `
        uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uNight; uniform float uTime; uniform float uCloud; uniform float uMist; uniform vec3 uFogCol;
        varying vec3 vDir;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
        void main(){
          vec3 d = normalize(vDir);
          float y = max(d.y, 0.0);
          vec3 col = mix(uHor, uTop, pow(y, 0.55));
          float s = max(dot(d, normalize(uSunDir)), 0.0);
          col += uSunCol * (pow(s, 600.0) * 4.0 + pow(s, 12.0) * 0.35);
          vec3 cell = floor(d * 260.0);
          float star = step(0.9975, h(cell)) * uNight * smoothstep(0.05, 0.3, d.y);
          col += vec3(star);
          // clouds on a flat layer high above, drifting with the wind; fade out towards the horizon
          if (d.y > 0.02) {
            vec2 cp = d.xz / (d.y + 0.08) * 1.6 + vec2(uTime * 0.012, uTime * 0.004);
            float n = fbm(cp);
            float cover = smoothstep(0.48 - 0.42 * uCloud, 0.78 - 0.3 * uCloud, n);
            float thick = smoothstep(0.5, 0.95, fbm(cp * 1.7 + 3.0));
            float lit = clamp(dot(normalize(uSunDir), vec3(0.0, 1.0, 0.0)) * 0.5 + 0.6, 0.0, 1.0);
            vec3 cBright = mix(uHor, vec3(1.0), 0.65) * mix(vec3(1.0), uSunCol, 0.35) * (0.55 + 0.6 * lit);
            vec3 cDark = mix(uTop, uHor, 0.5) * 0.75;
            vec3 cloud = mix(cBright, cDark, thick * (0.6 + 0.3 * uCloud));
            cloud += uSunCol * pow(s, 8.0) * 0.6 * cover; // silver lining near the sun
            cloud = mix(cloud, uTop * 0.35 + vec3(0.02), uNight * 0.85);
            col = mix(col, cloud, cover * smoothstep(0.02, 0.25, d.y) * 0.92);
          }
          if (d.y < 0.0) col = uHor * 0.9;
          // fog and heavy weather swallow the sky, most of all near the horizon
          col = mix(col, uFogCol, uMist * (1.0 - 0.45 * smoothstep(0.0, 0.7, d.y)));
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 12), mat);
    this.dome.renderOrder = -1;
    this.dome.frustumCulled = false;
    scene.add(this.dome);
  }

  private sample(h: number) {
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].t <= h) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = THREE.MathUtils.smoothstep(h, a.t, b.t);
    const mix = (x: string, y: string) => new THREE.Color(x).lerp(new THREE.Color(y), t);
    const k = { top: mix(a.top, b.top), hor: mix(a.hor, b.hor), sun: mix(a.sun, b.sun), sunI: a.sunI + (b.sunI - a.sunI) * t, amb: a.amb + (b.amb - a.amb) * t };
    // overcast: the sky turns grey, the sun hides behind the clouds, light goes soft and shadowless
    const oc = this.overcast;
    if (oc > 0) {
      for (const c of [k.top, k.hor]) {
        const l = c.r * 0.3 + c.g * 0.55 + c.b * 0.15;
        c.lerp(new THREE.Color(l * 0.82, l * 0.85, l * 0.9), oc * 0.85);
      }
      k.sunI *= 1 - 0.82 * oc;
      k.amb *= 1 + 0.1 * oc;
    }
    if (this.flash > 0) {
      const f = new THREE.Color(0.75, 0.8, 1).multiplyScalar(this.flash * 0.9);
      k.top.add(f); k.hor.add(f);
      k.amb += this.flash * 2.5;
    }
    return k;
  }

  update(dt: number, camera: THREE.Camera, focus: THREE.Vector3) {
    this.hours = (this.hours + (dt * this.speed * 24) / DAY_LENGTH_S) % 24;
    const k = this.sample(this.hours);
    // sun path: rises in the east, high in the south at noon
    const a = ((this.hours - 6) / 14) * Math.PI;
    const elev = Math.sin(a);
    const dir = new THREE.Vector3(Math.cos(a), Math.max(elev, 0.15) * 1.2, 0.5).normalize();
    if (elev < 0) dir.set(0.3, 0.8, 0.4).normalize(); // moonlight from overhead
    // the shadow box follows the player, snapped to whole shadow-map texels so edges don't crawl
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    const texel = (sc.right - sc.left) / this.sun.shadow.mapSize.x;
    const f = new THREE.Vector3(Math.round(focus.x / texel) * texel, focus.y, Math.round(focus.z / texel) * texel);
    this.sun.position.copy(f).addScaledVector(dir, 600);
    this.sun.target.position.copy(f);
    this.sun.color.copy(k.sun);
    this.sun.intensity = k.sunI;
    this.hemi.intensity = k.amb * 1.35;
    this.hemi.color.copy(k.top).lerp(new THREE.Color('#ffffff'), 0.35); // shadows take the sky's blue
    this.uniforms.uTop.value.copy(k.top);
    this.uniforms.uHor.value.copy(k.hor);
    this.uniforms.uSunCol.value.copy(k.sun).multiplyScalar(1 - 0.9 * this.overcast);
    this.uniforms.uCloud.value = this.overcast;
    this.uniforms.uSunDir.value.set(Math.cos(a), elev, 0.5);
    this.night = 1 - THREE.MathUtils.smoothstep(elev, -0.12, 0.12);
    this.uniforms.uNight.value = this.night;
    this.uniforms.uTime.value += dt * Math.max(1, this.speed);
    buildingUniforms.uNight.value = this.night;
    buildingUniforms.uSkyTop.value.copy(k.top);
    buildingUniforms.uSkyHor.value.copy(k.hor);
    buildingUniforms.uSunDir.value.set(Math.cos(a), elev, 0.5).normalize();
    buildingUniforms.uSunCol.value.copy(k.sun).multiplyScalar(1 - 0.85 * this.overcast);
    buildingUniforms.uTime.value = performance.now() / 1000;
    this.fog.color.copy(k.hor).lerp(k.top, 0.25);
    this.uniforms.uFogCol.value.copy(this.fog.color);
    this.uniforms.uMist.value = this.mist;
    this.dome.position.copy(camera.position);
    this.envTimer -= dt;
  }

  /** Re-render the reflection environment every few seconds (cheap: a 24x12 sphere into a small cube map). */
  updateEnv(renderer: THREE.WebGLRenderer) {
    if (this.envTimer > 0 && this.envTarget) return;
    this.envTimer = 3;
    const k = this.sample(this.hours);
    const top = k.top, hor = k.hor, ground = new THREE.Color(0.06, 0.06, 0.065).lerp(k.hor, 0.15);
    const p = this.envSphere.geometry.attributes.position, c = this.envSphere.geometry.attributes.color;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 10;
      const col = y >= 0 ? hor.clone().lerp(top, Math.pow(y, 0.55)) : hor.clone().lerp(ground, Math.min(1, -y * 6));
      c.setXYZ(i, col.r, col.g, col.b);
    }
    c.needsUpdate = true;
    this.pmrem ??= new THREE.PMREMGenerator(renderer);
    this.envTarget?.dispose();
    this.envTarget = this.pmrem.fromScene(this.envScene, 0.02);
    this.scene.environment = this.envTarget.texture;
  }

  get clock() {
    const h = Math.floor(this.hours), m = Math.floor((this.hours - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}
