// Post-processing: ambient occlusion (soft contact shadows where things meet), bloom for lights,
// a film-like colour grade, and edge smoothing. Lower quality levels skip some or all of it.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { N8AOPass } from 'n8ao';

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uSat: { value: 1.04 }, uWarm: { value: 0.02 }, uNight: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uSat; uniform float uWarm; uniform float uNight; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, uSat);
      // filmic split-tone: slightly cool shadows, warm highlights (cooler overall at night)
      vec3 shadowTint = vec3(-0.012, 0.0, 0.018);
      vec3 highTint = vec3(uWarm, uWarm * 0.45, -uWarm * 0.7) * (1.0 - uNight * 0.7);
      c.rgb += mix(shadowTint, highTint, smoothstep(0.05, 0.6, l));
      // gentle lens vignette
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - dot(d, d) * 0.45;
      gl_FragColor = c;
    }`,
};

export class Post {
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly ao: InstanceType<typeof N8AOPass>;
  private grade: ShaderPass;
  private smaa: SMAAPass;
  enabled = true;
  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.Camera) {
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    // renders the scene and darkens creases, corners and contact points (radius in metres)
    this.ao = new N8AOPass(scene, camera, 512, 512);
    Object.assign(this.ao.configuration, {
      aoRadius: 2.5, distanceFalloff: 1.2, intensity: 2.6, aoSamples: 12, denoiseSamples: 6, denoiseRadius: 10,
      halfRes: true, depthAwareUpsampling: true, gammaCorrection: false, screenSpaceRadius: false,
      color: new THREE.Color(0, 0, 0),
    });
    this.composer.addPass(this.ao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.35, 0.9);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
    this.smaa = new SMAAPass();
    this.composer.addPass(this.smaa);
  }
  /** level: 0 nothing (plain render), 1 AO + grade + edge smoothing, 2 everything at better quality. */
  setLevel(level: number) {
    this.enabled = level > 0;
    this.bloom.enabled = level >= 2;
    this.ao.configuration.halfRes = level < 2;
    this.ao.configuration.aoSamples = level >= 2 ? 16 : 8;
  }
  setSize(w: number, h: number, dpr: number) {
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloom.resolution.set((w * dpr) / 2, (h * dpr) / 2);
  }
  render(night: number) {
    if (!this.enabled) { this.renderer.render(this.scene, this.camera); return; }
    this.bloom.strength = 0.18 + night * 0.32;
    this.bloom.threshold = 0.92 - night * 0.12;
    this.grade.uniforms.uNight.value = night;
    // at night the city is lit by many small lights: soften the occlusion
    this.ao.configuration.intensity = 2.6 - night * 1.2;
    this.composer.render();
  }
}
