// Weather: clear, cloudy, rain, thunderstorms, snow and fog rolling in off the lake. In "auto" it changes on
// its own every few minutes, fading smoothly from one kind to the next. It greys the sky, thickens the
// haze, wets the streets (darker, with shiny puddles that ripple in the rain) or whitens them with snow,
// makes the roads slippery, and plays the rain.
import * as THREE from 'three';
import { buildingUniforms } from '../world/buildings';
import type { Sky } from './sky';
import type { Sound } from '../audio/sound';

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog';
export const WEATHER_CHOICES = ['auto', 'clear', 'rain', 'snow', 'fog'] as const;
export type WeatherChoice = (typeof WEATHER_CHOICES)[number];

/** What each kind of weather looks like once it has fully arrived. */
const LOOK: Record<WeatherKind, { cloud: number; rain: number; snow: number; wet: number; fog: number }> = {
  clear: { cloud: 0, rain: 0, snow: 0, wet: 0, fog: 1 },
  cloudy: { cloud: 0.6, rain: 0, snow: 0, wet: 0, fog: 0.85 },
  rain: { cloud: 0.85, rain: 0.75, snow: 0, wet: 1, fog: 0.55 },
  storm: { cloud: 1, rain: 1, snow: 0, wet: 1, fog: 0.42 },
  snow: { cloud: 0.8, rain: 0, snow: 1, wet: 0, fog: 0.38 },
  fog: { cloud: 0.55, rain: 0, snow: 0, wet: 0.35, fog: 0.16 },
};
const NAMES: Record<WeatherKind, string> = {
  clear: 'Clearing up ☀️', cloudy: 'Clouding over ☁️', rain: 'Rain moving in 🌧', storm: 'Thunderstorm ⛈', snow: 'Snow falling ❄️', fog: 'Fog rolling in off the lake 🌫',
};
// how often auto weather picks each kind (fair weather most of the time)
const ODDS: [WeatherKind, number][] = [['clear', 4], ['cloudy', 2.5], ['rain', 2], ['storm', 0.8], ['snow', 1.4], ['fog', 1.2]];

const BOX = 36; // rain and snow fall in a 72 m box that follows the camera
const TALL = 34;

function particles(count: number, verticesPer: number) {
  const pos = new Float32Array(count * verticesPer * 3);
  const end = new Float32Array(count * verticesPer);
  for (let i = 0; i < count; i++) {
    const x = Math.random() * BOX * 2, y = Math.random() * TALL, z = Math.random() * BOX * 2;
    for (let v = 0; v < verticesPer; v++) {
      const k = i * verticesPer + v;
      pos.set([x, y, z], k * 3);
      end[k] = v;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('end', new THREE.BufferAttribute(end, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
  return g;
}

// keeps each drop inside the box around the camera, falling and wrapping round forever
const WRAP = /* glsl */ `
uniform float uTime; uniform vec3 uCam; uniform float uSpeed; uniform vec2 uWind;
vec3 wrapPos(vec3 p, float seed) {
  float fall = uTime * uSpeed * (0.85 + 0.3 * fract(seed * 7.13));
  vec3 q = p;
  q.y = mod(p.y - fall - uCam.y + 10.0, ${TALL.toFixed(1)}) + uCam.y - 10.0;
  vec2 drift = uWind * (uTime + p.y * 0.05);
  q.xz = mod(p.xz + drift - uCam.xz, ${(BOX * 2).toFixed(1)}) - ${BOX.toFixed(1)} + uCam.xz;
  return q;
}`;

export class Weather {
  choice: WeatherChoice;
  kind: WeatherKind = 'clear';
  /** current (blended) amounts, 0..1 */
  cloud = 0; rain = 0; snow = 0; wet = 0; fogMul = 1;
  snowCover = 0;
  onChange: (text: string) => void = () => {};
  private timer = 0;
  private flash = 0;
  private nextBolt = 8;
  private rainLines: THREE.LineSegments;
  private snowPoints: THREE.Points;
  private rainMat: THREE.ShaderMaterial;
  private snowMat: THREE.ShaderMaterial;
  private time = 0;
  private rainCount: number;
  private snowCount: number;
  private sfx: { rain: GainNode; heavy: GainNode; wind: GainNode } | null = null;

  constructor(scene: THREE.Scene, private sky: Sky, private sound: Sound) {
    this.choice = (localStorage.getItem('weather') as WeatherChoice) ?? 'auto';
    if (!WEATHER_CHOICES.includes(this.choice)) this.choice = 'auto';
    this.rainCount = 9000;
    this.snowCount = 11000;
    const common = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector2(1.2, 0.5) } };
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(common), uSpeed: { value: 15 }, uCol: { value: new THREE.Color() }, uAlpha: { value: 0.32 } },
      transparent: true, depthWrite: false, fog: false,
      vertexShader: /* glsl */ `
        attribute float end;
        ${WRAP}
        varying float vEnd;
        void main() {
          float seed = position.x * 0.37 + position.z * 1.91;
          vec3 p = wrapPos(position, seed);
          // each drop is a short streak along its fall (slanted a little by the wind)
          vec3 v = normalize(vec3(uWind.x, -uSpeed, uWind.y));
          p += v * end * (0.55 + 0.35 * fract(seed * 3.7));
          vEnd = end;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uCol; uniform float uAlpha;
        varying float vEnd;
        void main() { gl_FragColor = vec4(uCol, uAlpha * (0.35 + 0.65 * vEnd)); }`,
    });
    this.snowMat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(common), uSpeed: { value: 1.3 }, uCol: { value: new THREE.Color() }, uPx: { value: 1 } },
      transparent: true, depthWrite: false, fog: false,
      vertexShader: /* glsl */ `
        ${WRAP}
        uniform float uPx;
        varying float vA;
        void main() {
          float seed = position.x * 0.37 + position.z * 1.91;
          vec3 p = wrapPos(position, seed);
          // flakes flutter as they fall
          p.x += sin(uTime * 1.3 + seed * 5.0) * 0.45;
          p.z += cos(uTime * 1.1 + seed * 3.0) * 0.45;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = -mv.z;
          gl_PointSize = clamp(uPx * (0.1 + 0.07 * fract(seed * 9.1)) / max(d, 0.5), 1.5, 16.0);
          vA = smoothstep(${BOX.toFixed(1)}, ${(BOX * 0.55).toFixed(1)}, d);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uCol;
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(uCol, smoothstep(0.5, 0.15, r) * 0.9 * vA);
        }`,
    });
    this.rainLines = new THREE.LineSegments(particles(this.rainCount, 2), this.rainMat);
    this.snowPoints = new THREE.Points(particles(this.snowCount, 1), this.snowMat);
    for (const o of [this.rainLines, this.snowPoints]) {
      o.frustumCulled = false;
      o.renderOrder = 5;
      o.visible = false;
      scene.add(o);
    }
    this.pick(this.choice === 'auto' ? 'clear' : this.fixedKind(), true);
  }

  private fixedKind(): WeatherKind {
    return this.choice === 'auto' ? this.kind : this.choice;
  }

  /** Settings: auto, or one kind of weather all the time. */
  set(choice: WeatherChoice) {
    this.choice = choice;
    localStorage.setItem('weather', choice);
    if (choice !== 'auto') this.pick(choice, false);
    else this.timer = 60;
  }

  private pick(kind: WeatherKind, instant: boolean) {
    const changed = kind !== this.kind;
    this.kind = kind;
    this.timer = 150 + Math.random() * 210; // the next change in 2½–6 minutes
    if (instant) {
      const l = LOOK[kind];
      this.cloud = l.cloud; this.rain = l.rain; this.snow = l.snow; this.wet = l.wet; this.fogMul = l.fog;
      this.snowCover = l.snow;
    } else if (changed) this.onChange(NAMES[kind]);
  }

  /** Lake fog is thickest by the water and thins out going north, uphill from the lake. */
  private lakeFog(z: number, base: number) {
    if (this.kind !== 'fog') return base;
    const north = THREE.MathUtils.clamp((-z - 1200) / 3500, 0, 1);
    return base + (0.5 - base) * north * 0.7;
  }

  update(dt: number, camera: THREE.Camera, quality: number) {
    this.time += dt;
    if (this.choice === 'auto') {
      this.timer -= dt;
      if (this.timer <= 0) {
        // never straight from snow to rain or the other way: there's always a change of air in between
        let total = 0;
        const odds = ODDS.filter(([k]) => k !== this.kind && !((this.kind === 'snow' && (k === 'rain' || k === 'storm')) || ((this.kind === 'rain' || this.kind === 'storm') && k === 'snow')));
        for (const [, w] of odds) total += w;
        let r = Math.random() * total;
        let next: WeatherKind = 'clear';
        for (const [k, w] of odds) { if ((r -= w) <= 0) { next = k; break; } }
        this.pick(next, false);
      }
    }
    // ease towards the target look: clouds and fog take ~25 s, rain and snow ~12 s, streets dry in ~1 min
    const l = LOOK[this.kind];
    const ease = (v: number, t: number, s: number) => v + (t - v) * Math.min(1, dt / s);
    this.cloud = ease(this.cloud, l.cloud, 25);
    this.rain = ease(this.rain, this.cloud > l.cloud * 0.6 || l.rain === 0 ? l.rain : 0, 12);
    this.snow = ease(this.snow, this.cloud > l.cloud * 0.6 || l.snow === 0 ? l.snow : 0, 12);
    this.wet = ease(this.wet, Math.max(l.wet, this.rain > 0.05 ? 1 : 0), l.wet > this.wet ? 20 : 60);
    this.snowCover = ease(this.snowCover, l.snow > 0 ? 1 : 0, l.snow > 0 ? 40 : 70);
    this.fogMul = ease(this.fogMul, this.lakeFog(camera.position.z, l.fog), 25);

    // thunderstorms: a lightning flash now and then, and the thunder rolling in a moment later
    this.flash = Math.max(0, this.flash - dt * 5);
    if (this.kind === 'storm' && this.rain > 0.6) {
      this.nextBolt -= dt;
      if (this.nextBolt <= 0) {
        this.nextBolt = 10 + Math.random() * 25;
        this.flash = 1;
        const far = Math.random();
        setTimeout(() => this.thunder(far), 400 + far * 4000);
      }
    }

    this.sky.overcast = this.cloud;
    this.sky.mist = THREE.MathUtils.clamp((1 - this.fogMul) * 1.05, 0, 1);
    this.sky.flash = this.flash > 0 ? this.flash * (0.6 + 0.4 * Math.sin(this.time * 60)) : 0;
    buildingUniforms.uWet.value = this.wet;
    buildingUniforms.uRain.value = this.rain;
    buildingUniforms.uSnow.value = this.snowCover;

    // rain and snow particles: fewer on lower graphics settings, and fewer still in light rain
    const share = [0.3, 0.55, 1][quality] ?? 1;
    const cam = camera.position;
    const night = this.sky.night;
    for (const [o, m, n, amt] of [[this.rainLines, this.rainMat, this.rainCount, this.rain], [this.snowPoints, this.snowMat, this.snowCount, this.snow]] as const) {
      const count = Math.floor(n * share * Math.min(1, amt * 1.2));
      o.visible = count > 50;
      o.geometry.setDrawRange(0, count * (o === this.rainLines ? 2 : 1));
      m.uniforms.uTime.value = this.time;
      m.uniforms.uCam.value.copy(cam);
    }
    const lum = 0.75 - night * 0.45 + this.flash * 0.6;
    this.rainMat.uniforms.uCol.value.setRGB(0.72 * lum, 0.76 * lum, 0.82 * lum);
    this.rainMat.uniforms.uAlpha.value = 0.22 + 0.16 * this.rain;
    this.snowMat.uniforms.uCol.value.setRGB(0.95 * (1 - night * 0.5), 0.96 * (1 - night * 0.5), 1 - night * 0.45);
    this.snowMat.uniforms.uPx.value = (innerHeight * Math.min(devicePixelRatio || 1, 2)) * 0.5;
    this.updateSound();
  }

  /** Grip on the road: wet streets are a little slippery, snow a lot more. */
  get grip() {
    return 1 - 0.15 * this.wet - 0.3 * this.snowCover;
  }

  private updateSound() {
    const a = this.sound.audio();
    if (!a) return;
    const { ctx, out } = a;
    if (!this.sfx) {
      // rain: hiss of drops on the street, a heavier patter underneath; snow brings a soft wind
      const len = ctx.sampleRate * 3;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let b = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b = 0.97 * b + 0.03 * w;
        // crackle of individual drops on top of the hiss
        d[i] = w * 0.5 + b * 2 + (Math.random() < 0.0015 ? (Math.random() * 2 - 1) * 2.5 : 0);
      }
      const layer = (type: BiquadFilterType, f: number, q: number, rate: number) => {
        const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.playbackRate.value = rate;
        const filter = ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = f; filter.Q.value = q;
        const g = ctx.createGain(); g.gain.value = 0;
        src.connect(filter).connect(g).connect(out);
        src.start(0, Math.random() * 2);
        return g;
      };
      this.sfx = { rain: layer('highpass', 900, 0.4, 1), heavy: layer('bandpass', 380, 0.6, 0.73), wind: layer('lowpass', 320, 0.9, 0.5) };
    }
    const t = ctx.currentTime;
    this.sfx.rain.gain.setTargetAtTime(this.rain * 0.13, t, 0.4);
    this.sfx.heavy.gain.setTargetAtTime(Math.max(0, this.rain - 0.5) * 0.22, t, 0.4);
    // the wind gusts slowly in snow and storms
    const gust = 0.6 + 0.4 * Math.sin(this.time * 0.37) * Math.sin(this.time * 0.13 + 1);
    this.sfx.wind.gain.setTargetAtTime((this.snow * 0.16 + (this.kind === 'storm' ? this.rain * 0.1 : 0)) * gust, t, 0.6);
  }

  private thunder(far: number) {
    const a = this.sound.audio();
    if (!a) return;
    const { ctx, out } = a;
    // a deep rumble: low-passed noise that cracks first (when close), then rolls away
    const dur = 3.5 + far * 3;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) {
      b = 0.985 * b + 0.015 * (Math.random() * 2 - 1);
      const t = i / ctx.sampleRate;
      const env = Math.min(1, t * (far < 0.3 ? 30 : 3)) * Math.exp(-t / (dur * 0.35)) * (0.7 + 0.3 * Math.sin(t * 7 + Math.sin(t * 2.3) * 3));
      d[i] = b * 9 * env;
    }
    const src = ctx.createBufferSource(); src.buffer = buf;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = far < 0.3 ? 900 : 260;
    const g = ctx.createGain(); g.gain.value = 0.9 - far * 0.5;
    src.connect(lp).connect(g).connect(out);
    src.start();
  }
}
