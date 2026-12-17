// All the game's sound.
//  - The engine is built live from how real engines work (see engine-worklet.ts), with a preset per car.
//  - Crashes, tyre squeal, horns and the city's background noise are real recordings
//    (public/sfx, all CC0 from Freesound: see public/sfx/CREDITS.txt).
// Browsers only allow sound after the player has touched or pressed something, so start() waits for that.

import { ENGINES, ENGINE_WORKLET } from './engine-worklet';

export interface SoundState {
  speed: number; // m/s
  throttle: number; // -1..1
  slip: number; // sideways sliding speed, m/s
  handbrake: boolean;
  gear: number; // 0 reverse, 1..6
  top?: number; // the car's top speed, m/s (gears are spread over it)
  boosting: boolean;
  horn: boolean;
  listener: { x: number; z: number; rx: number; rz: number }; // camera position and its right-hand direction
  paused: boolean; // map open etc.: engine idles, no tyre noise
}

const GEARS = [0, 7, 15, 24, 34, 45, 70]; // m/s where each gear tops out (same as the car)
export const VOLUMES: Record<string, number> = { off: 0, low: 0.3, medium: 0.6, high: 1 };
// Loops are saved with 0.1 s of overlap on each end, so they repeat without a click.
const PAD = 0.1;
const LOOPS: Record<string, number> = { tyre: 3.2, tyre2: 0.9, city: 38, horn: 1.15 };
const SHOTS = ['crash-big1', 'crash-big2', 'crash-mid1', 'crash-mid2', 'crash-small1', 'crash-small2', 'honk1', 'honk2', 'honk3', 'honk4'];

type Loop = { src: AudioBufferSourceNode; gain: GainNode };

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private buf: Record<string, AudioBuffer> = {};
  private engine: AudioWorkletNode | null = null;
  private engGain!: GainNode;
  private oldEng: { o: OscillatorNode[]; filter: BiquadFilterNode } | null = null; // for very old browsers
  private tyre: Loop | null = null;
  private tyre2: Loop | null = null;
  private wind!: { filter: BiquadFilterNode; gain: GainNode };
  private road!: { filter: BiquadFilterNode; gain: GainNode };
  private hornLoop: Loop | null = null;
  private turbo!: { o: OscillatorNode; gain: GainNode };
  private rpm = 800;
  private lastGear = 1;
  private wasBoosting = false;
  private popTime = 0;
  private lastThr = 0;
  private preset = ENGINES.v8;
  level: string;

  constructor() {
    this.level = localStorage.getItem('sound') ?? 'medium';
    if (!(this.level in VOLUMES)) this.level = 'medium';
    const kick = () => { this.start(); };
    // iPhones only unlock sound on some kinds of tap, so listen for all of them
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'keydown']) window.addEventListener(ev, kick);
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend(); else this.ctx.resume();
    });
  }

  setLevel(level: string) {
    this.level = level;
    localStorage.setItem('sound', level);
    if (this.ctx) this.master.gain.setTargetAtTime(VOLUMES[level] * 0.8, this.ctx.currentTime, 0.05);
  }

  /** The audio graph for other sounds (the radio) to play into, once the first tap has made it. */
  audio(): { ctx: AudioContext; out: GainNode } | null {
    return this.ctx ? { ctx: this.ctx, out: this.master } : null;
  }

  /** Pick the engine sound (one preset per car): 'v8', 'i4', 'i6' or 'ev'. */
  setEngine(name: string) {
    this.preset = ENGINES[name] ?? ENGINES.v8;
    this.engine?.port.postMessage(this.preset);
  }

  /** Make the audio graph (on the first touch or key press). */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = VOLUMES[this.level] * 0.8;
    // a gentle limiter so pile-ups don't clip
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.ratio.value = 6;
    this.master.connect(comp).connect(ctx.destination);

    // two seconds of white noise for wind and the boost whoosh
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.engGain.connect(this.master);
    this.startEngine();

    // wind rushing past, and the low roar of tyres on the road
    this.wind = this.loopNoise('bandpass', 800, 0.6);
    this.road = this.loopNoise('lowpass', 160, 0.8);

    // turbo whistle while boosting
    const tg = ctx.createGain(); tg.gain.value = 0;
    const to = ctx.createOscillator(); to.type = 'sine'; to.frequency.value = 2400;
    to.connect(tg).connect(this.master); to.start();
    this.turbo = { o: to, gain: tg };

    this.loadSamples();
  }

  private async startEngine() {
    const ctx = this.ctx!;
    try {
      const url = URL.createObjectURL(new Blob([ENGINE_WORKLET], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, 'engine', { numberOfInputs: 0, outputChannelCount: [1] });
      node.port.postMessage(this.preset);
      node.connect(this.engGain);
      this.engine = node;
    } catch {
      // no AudioWorklet (old Safari): a simple buzzy stand-in
      const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 600; filter.Q.value = 2;
      const o = (['sawtooth', 'square'] as OscillatorType[]).map((type) => {
        const osc = ctx.createOscillator(); osc.type = type; osc.connect(filter); osc.start(); return osc;
      });
      filter.connect(this.engGain);
      this.oldEng = { o, filter };
    }
  }

  private async loadSamples() {
    const ctx = this.ctx!;
    const names = [...Object.keys(LOOPS), ...SHOTS];
    await Promise.all(names.map(async (n) => {
      try {
        const data = await (await fetch(`${import.meta.env.BASE_URL}sfx/${n}.mp3`)).arrayBuffer();
        // older Safari only has the callback form of decodeAudioData
        this.buf[n] = await new Promise<AudioBuffer>((ok, bad) => ctx.decodeAudioData(data, ok, bad));
      } catch { /* a missing sound just stays silent */ }
    }));
    this.tyre = this.loop('tyre');
    this.tyre2 = this.loop('tyre2');
    const city = this.loop('city');
    if (city) city.gain.gain.value = 0.16;
  }

  /** Start a recorded loop, silent until its gain is raised. */
  private loop(name: string, dest: AudioNode = this.master): Loop | null {
    const ctx = this.ctx!, b = this.buf[name];
    if (!b) return null;
    const src = ctx.createBufferSource(); src.buffer = b; src.loop = true;
    src.loopStart = PAD; src.loopEnd = PAD + LOOPS[name];
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(gain).connect(dest);
    src.start(0, PAD + Math.random() * LOOPS[name]);
    return { src, gain };
  }

  private loopNoise(type: BiquadFilterType, freq: number, q: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    return { filter, gain };
  }

  /** Called every frame with the car's state. */
  update(dt: number, s: SoundState) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const ok = (x: number) => (Number.isFinite(x) ? x : 0);
    const v = Math.abs(ok(s.speed));
    const thr = s.paused ? 0 : ok(s.throttle);
    s = { ...s, slip: ok(s.slip), gear: ok(s.gear) };
    dt = Math.min(0.1, Math.max(0, ok(dt)));
    const P = this.preset;
    if (!Number.isFinite(this.rpm)) this.rpm = P.idle || 800;

    // engine revs: where we are within the current gear's speed band
    let target: number;
    if (P.electric) {
      target = (v / ((s.top ?? 55) * 1.25)) * P.redline; // one gear, revs follow the wheels
    } else {
      const g = Math.max(1, s.gear);
      const gs = (s.top ?? 52) / 52, lo = GEARS[g - 1] * gs, hi = GEARS[g] * gs;
      const top = P.redline * 0.97;
      target = P.idle + Math.max(0, (v - lo * 0.75) / (hi - lo * 0.75)) * (top - P.idle);
      if (v < 1.5) target = thr !== 0 ? P.idle + (top - P.idle) * 0.4 : P.idle; // revving at a standstill
      if (s.gear === 0) target = P.idle * 1.4 + v * 260; // reverse
      if (s.boosting) target += 400;
      if (g !== this.lastGear) { if (g > this.lastGear) this.rpm *= 0.72; this.lastGear = g; } // the dip of an upshift
      target = Math.min(P.redline * 1.02, target);
    }
    this.rpm += (target - this.rpm) * Math.min(1, dt * (thr > 0 ? 7 : 4));
    // how hard the engine is working: throttle, boost, or coasting
    const load = s.boosting ? 1 : thr > 0 ? 0.35 + 0.65 * thr : thr < 0 && v > 2 ? 0.08 : 0.12;
    // lifting off the gas at high revs: a second or so of exhaust crackle
    if (this.lastThr > 0.5 && thr <= 0 && this.rpm > 3500) this.popTime = 1.3;
    this.lastThr = thr;
    this.popTime = Math.max(0, this.popTime - dt);
    if (this.engine) {
      const prm = this.engine.parameters;
      prm.get('rpm')!.setTargetAtTime(this.rpm, t, 0.02);
      prm.get('load')!.setTargetAtTime(load, t, 0.04);
      prm.get('pops')!.setTargetAtTime(this.popTime > 0 ? 1 : 0, t, 0.02);
    } else if (this.oldEng) {
      const f = (this.rpm / 60) * 2;
      this.oldEng.o[0].frequency.setTargetAtTime(f, t, 0.03);
      this.oldEng.o[1].frequency.setTargetAtTime(f / 2, t, 0.03);
      this.oldEng.filter.frequency.setTargetAtTime(400 + load * 1400 + this.rpm * 0.2, t, 0.05);
    }
    const engVol = P.electric ? 0.25 + load * 0.3 : 0.3 + load * 0.28;
    this.engGain.gain.setTargetAtTime(engVol * (this.engine ? 1 : 0.3), t, 0.05);

    // tyres squeal when sliding (drifts, hard corners, handbrake)
    const slide = s.paused ? 0 : Math.max(0, s.slip - 3.5) / 9 + (s.handbrake && v > 6 ? 0.3 : 0);
    if (this.tyre && this.tyre2) {
      const k = Math.min(1, slide);
      this.tyre.gain.gain.setTargetAtTime(k * 0.42, t, 0.05);
      this.tyre2.gain.gain.setTargetAtTime(Math.max(0, k - 0.5) * 0.4, t, 0.05); // harder slides add a shriek
      const rate = 0.88 + Math.min(0.25, v * 0.005);
      this.tyre.src.playbackRate.setTargetAtTime(rate, t, 0.1);
      this.tyre2.src.playbackRate.setTargetAtTime(rate, t, 0.1);
    }

    // wind rush and road roar grow with speed
    this.wind.gain.gain.setTargetAtTime(Math.min(0.22, (v / 60) ** 2 * 0.22), t, 0.1);
    this.wind.filter.frequency.setTargetAtTime(500 + v * 16, t, 0.1);
    this.road.gain.gain.setTargetAtTime(s.paused ? 0 : Math.min(0.3, v / 45 * 0.3), t, 0.1);
    this.road.filter.frequency.setTargetAtTime(110 + v * 3, t, 0.1);

    // the horn: a real horn recording, held as long as the button is
    if (s.horn && !this.hornLoop && this.buf.horn) {
      this.hornLoop = this.loop('horn');
      this.hornLoop?.gain.gain.setTargetAtTime(0.32, t, 0.008);
    } else if (!s.horn && this.hornLoop) {
      const h = this.hornLoop; this.hornLoop = null;
      h.gain.gain.setTargetAtTime(0, t, 0.025);
      h.src.stop(t + 0.2);
    }

    // boost: a whoosh as it kicks in, then a turbo whistle
    if (s.boosting && !this.wasBoosting) this.whoosh();
    this.wasBoosting = s.boosting;
    this.turbo.gain.gain.setTargetAtTime(s.boosting ? 0.02 : 0, t, 0.1);
    this.turbo.o.frequency.setTargetAtTime(2000 + this.rpm * 0.25, t, 0.05);
  }

  private whoosh() {
    const ctx = this.ctx!, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.5;
    bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(3200, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.9);
  }

  /** Loudness, left/right balance and distance for a sound at (x, z). */
  private place(x: number, z: number, l: SoundState['listener']) {
    const dx = x - l.x, dz = z - l.z, d = Math.hypot(dx, dz);
    const vol = 1 / (1 + d / 18);
    const pan = d > 0.5 ? Math.max(-1, Math.min(1, (dx * l.rx + dz * l.rz) / d)) * Math.min(1, d / 6) : 0;
    return { vol: d > 220 ? 0 : vol, pan, d };
  }

  /** Where a far-off sound goes: panned, and muffled with distance like real air does. */
  private out(pan: number, d: number): AudioNode {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.value = Math.max(1200, 16000 / (1 + d / 25));
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      lp.connect(p).connect(this.master);
    } else lp.connect(this.master);
    return lp;
  }

  private shot(name: string, out: AudioNode, gain: number, rate: number) {
    const ctx = this.ctx!, b = this.buf[name];
    if (!b) return false;
    const src = ctx.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(g).connect(out); src.start();
    return true;
  }

  /** A crash, from a real recording picked by how hard the hit was. power ~ impact speed (m/s). */
  crash(power: number, x: number, z: number, l: SoundState['listener'], pitch = 1) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const { vol, pan, d } = this.place(x, z, l);
    const k = Math.min(1, 0.25 + power / 20) * vol;
    if (k < 0.02) return;
    const out = this.out(pan, d), pick = (a: string, b: string) => (Math.random() < 0.5 ? a : b);
    const name = power > 13 ? pick('crash-big1', 'crash-big2') : power > 7 ? pick('crash-mid1', 'crash-mid2') : pick('crash-small1', 'crash-small2');
    const rate = pitch * (0.9 + Math.random() * 0.2);
    this.shot(name, out, k * 0.9, rate);
    // big hits get the weight of a low thump under the recording
    if (power > 10) {
      const t = ctx.currentTime;
      const th = ctx.createOscillator(); th.type = 'sine';
      th.frequency.setValueAtTime(80 * pitch, t); th.frequency.exponentialRampToValueAtTime(35, t + 0.25);
      const tg = ctx.createGain(); tg.gain.setValueAtTime(0.6 * k, t); tg.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      th.connect(tg).connect(out); th.start(t); th.stop(t + 0.35);
    }
  }

  /** Another driver's horn at (x, z). */
  honk(x: number, z: number, l: SoundState['listener'], pitch = 1, power = 1) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const { vol, pan, d } = this.place(x, z, l);
    const k = vol * power;
    if (k < 0.02) return;
    const name = `honk${1 + Math.floor(Math.random() * 4)}`;
    this.shot(name, this.out(pan, d), k * 0.4, pitch);
  }
}
