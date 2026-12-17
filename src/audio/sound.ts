// All the game's sound, made on the fly with Web Audio (no recordings): engine, tyres, wind,
// horn, boost, crashes, other drivers' horns and a quiet city hum.
// Browsers only allow sound after the player has touched or pressed something, so start() waits for that.

export interface SoundState {
  speed: number; // m/s
  throttle: number; // -1..1
  slip: number; // sideways sliding speed, m/s
  handbrake: boolean;
  gear: number; // 0 reverse, 1..6
  boosting: boolean;
  horn: boolean;
  listener: { x: number; z: number; rx: number; rz: number }; // camera position and its right-hand direction
  paused: boolean; // map open etc.: engine idles, no tyre noise
}

const GEARS = [0, 7, 15, 24, 34, 45, 70]; // m/s where each gear tops out (same as the car)
const VOLUMES: Record<string, number> = { off: 0, low: 0.3, medium: 0.6, high: 1 };

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private eng!: { o: OscillatorNode[]; filter: BiquadFilterNode; gain: GainNode };
  private tyre!: { filter: BiquadFilterNode; gain: GainNode };
  private wind!: { filter: BiquadFilterNode; gain: GainNode };
  private hornNode!: { o: OscillatorNode[]; gain: GainNode };
  private turbo!: { o: OscillatorNode; gain: GainNode };
  private rpm = 900;
  private lastGear = 1;
  private wasBoosting = false;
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

    // two seconds of white noise, shared by everything noisy
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // engine: a saw at the firing frequency, a square an octave down for body, a detuned saw for grit,
    // soft-clipped and low-passed (the filter opens up with throttle)
    const eg = ctx.createGain(); eg.gain.value = 0;
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 600; filter.Q.value = 2;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = (i / 255) * 2 - 1; curve[i] = Math.tanh(x * 2.2); }
    shaper.curve = curve;
    const mix = ctx.createGain(); mix.gain.value = 0.5;
    const o = (['sawtooth', 'square', 'sawtooth'] as OscillatorType[]).map((type, i) => {
      const osc = ctx.createOscillator(); osc.type = type;
      const g = ctx.createGain(); g.gain.value = [0.6, 0.5, 0.25][i];
      osc.connect(g).connect(mix); osc.start();
      return osc;
    });
    mix.connect(shaper).connect(filter).connect(eg).connect(this.master);
    this.eng = { o, filter, gain: eg };

    // tyres: band-passed noise, loud when sliding
    this.tyre = this.loopNoise('bandpass', 1700, 4);
    // wind: low-passed noise that grows with speed
    this.wind = this.loopNoise('lowpass', 500, 0.7);
    // city hum: very quiet rumble, always there
    const hum = this.loopNoise('lowpass', 180, 0.5);
    hum.gain.gain.value = 0.05;

    // horn: two notes a major third apart, like a real car horn
    const hg = ctx.createGain(); hg.gain.value = 0;
    const hf = ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 2200;
    const ho = [415, 520].map((f) => { const osc = ctx.createOscillator(); osc.type = 'square'; osc.frequency.value = f; osc.connect(hf); osc.start(); return osc; });
    hf.connect(hg).connect(this.master);
    this.hornNode = { o: ho, gain: hg };

    // turbo whistle while boosting
    const tg = ctx.createGain(); tg.gain.value = 0;
    const to = ctx.createOscillator(); to.type = 'sine'; to.frequency.value = 2400;
    to.connect(tg).connect(this.master); to.start();
    this.turbo = { o: to, gain: tg };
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
    const v = Math.abs(s.speed);
    const thr = s.paused ? 0 : s.throttle;

    // engine revs: where we are within the current gear's speed band
    const g = Math.max(1, s.gear);
    const lo = GEARS[g - 1], hi = GEARS[g];
    let target = 850 + Math.max(0, (v - lo * 0.75) / (hi - lo * 0.75)) * 5800;
    if (v < 1.5) target = thr !== 0 ? 2600 : 850; // revving at a standstill
    if (s.gear === 0) target = 1200 + v * 260; // reverse
    if (s.boosting) target += 500;
    if (g !== this.lastGear) { if (g > this.lastGear) this.rpm *= 0.7; this.lastGear = g; } // the dip of an upshift
    target = Math.min(7400, target);
    this.rpm += (target - this.rpm) * Math.min(1, dt * (thr > 0 ? 7 : 4));
    const f = (this.rpm / 60) * 2; // four cylinders: two firings per turn
    this.eng.o[0].frequency.setTargetAtTime(f, t, 0.03);
    this.eng.o[1].frequency.setTargetAtTime(f / 2, t, 0.03);
    this.eng.o[2].frequency.setTargetAtTime(f * 1.5 + 3, t, 0.03);
    const load = thr > 0 ? 1 : 0.35;
    this.eng.filter.frequency.setTargetAtTime(350 + load * 1400 + this.rpm * 0.25 + (s.boosting ? 900 : 0), t, 0.05);
    this.eng.gain.gain.setTargetAtTime(0.1 + load * 0.12 + Math.min(0.08, v / 400), t, 0.05);

    // tyres squeal when sliding (drifts, hard corners, handbrake)
    const slide = s.paused ? 0 : Math.max(0, s.slip - 3.5) / 10 + (s.handbrake && v > 6 ? 0.25 : 0);
    this.tyre.gain.gain.setTargetAtTime(Math.min(0.32, slide * 0.32), t, 0.04);
    this.tyre.filter.frequency.setTargetAtTime(1500 + Math.random() * 500 + v * 6, t, 0.05);

    // wind and road roar
    this.wind.gain.gain.setTargetAtTime(Math.min(0.28, (v / 55) ** 2 * 0.28), t, 0.1);
    this.wind.filter.frequency.setTargetAtTime(300 + v * 14, t, 0.1);

    // horn
    this.hornNode.gain.gain.setTargetAtTime(s.horn ? 0.11 : 0, t, 0.015);

    // boost: a whoosh as it kicks in, then a turbo whistle
    if (s.boosting && !this.wasBoosting) this.whoosh();
    this.wasBoosting = s.boosting;
    this.turbo.gain.gain.setTargetAtTime(s.boosting ? 0.025 : 0, t, 0.1);
    this.turbo.o.frequency.setTargetAtTime(2000 + this.rpm * 0.25, t, 0.05);
  }

  private whoosh() {
    const ctx = this.ctx!, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.5;
    bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(3200, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.9);
  }

  /** Loudness and left/right balance for a sound at (x, z). */
  private place(x: number, z: number, l: SoundState['listener']) {
    const dx = x - l.x, dz = z - l.z, d = Math.hypot(dx, dz);
    const vol = 1 / (1 + d / 18);
    const pan = d > 0.5 ? Math.max(-1, Math.min(1, (dx * l.rx + dz * l.rz) / d)) * Math.min(1, d / 6) : 0;
    return { vol: d > 220 ? 0 : vol, pan };
  }

  private out(pan: number): AudioNode {
    const ctx = this.ctx!;
    if (!ctx.createStereoPanner) return this.master;
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    p.connect(this.master);
    return p;
  }

  /** A crash: a low thump, a burst of crunching noise and some metallic clangs. power ~ impact speed (m/s). */
  crash(power: number, x: number, z: number, l: SoundState['listener'], pitch = 1) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const { vol, pan } = this.place(x, z, l);
    const k = Math.min(1, power / 18) * vol;
    if (k < 0.02) return;
    const t = ctx.currentTime, out = this.out(pan);
    // thump
    const th = ctx.createOscillator(); th.type = 'sine';
    th.frequency.setValueAtTime(90 * pitch, t); th.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    const tg = ctx.createGain(); tg.gain.setValueAtTime(0.9 * k, t); tg.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    th.connect(tg).connect(out); th.start(t); th.stop(t + 0.4);
    // crunch
    const n = ctx.createBufferSource(); n.buffer = this.noise; n.playbackRate.value = 0.7 + Math.random() * 0.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + power * 120;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(0.7 * k, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + power * 0.015);
    n.connect(lp).connect(ng).connect(out); n.start(t, Math.random()); n.stop(t + 0.7);
    // metal clangs
    for (let i = 0; i < 3; i++) {
      const m = ctx.createOscillator(); m.type = 'square';
      m.frequency.value = (280 + Math.random() * 700) * pitch;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = m.frequency.value * 2; bp.Q.value = 8;
      const mg = ctx.createGain();
      const s0 = t + i * 0.025 + Math.random() * 0.03;
      mg.gain.setValueAtTime(0.0001, t); mg.gain.setValueAtTime(0.25 * k, s0); mg.gain.exponentialRampToValueAtTime(0.0005, s0 + 0.18 + Math.random() * 0.15);
      m.connect(bp).connect(mg).connect(out); m.start(t); m.stop(s0 + 0.4);
    }
    // a little glass tinkle on big hits
    if (power > 14) {
      const gl = ctx.createBufferSource(); gl.buffer = this.noise;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 5000;
      const gg = ctx.createGain(); gg.gain.setValueAtTime(0.0001, t); gg.gain.setValueAtTime(0.18 * k, t + 0.05); gg.gain.exponentialRampToValueAtTime(0.0005, t + 0.5);
      gl.connect(hp).connect(gg).connect(out); gl.start(t, Math.random()); gl.stop(t + 0.6);
    }
  }

  /** Another driver's horn at (x, z). */
  honk(x: number, z: number, l: SoundState['listener'], pitch = 1, power = 1) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const { vol, pan } = this.place(x, z, l);
    const k = vol * power;
    if (k < 0.02) return;
    const t = ctx.currentTime, out = this.out(pan);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
    const g = ctx.createGain();
    // sometimes one long blast, sometimes two short ones
    const dur = 0.3 + Math.random() * 0.4, two = Math.random() < 0.4;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.09 * k, t + 0.02);
    g.gain.setValueAtTime(0.09 * k, t + dur);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.04);
    if (two) {
      g.gain.setValueAtTime(0.0001, t + dur + 0.12);
      g.gain.linearRampToValueAtTime(0.09 * k, t + dur + 0.14);
      g.gain.setValueAtTime(0.09 * k, t + dur * 2 + 0.1);
      g.gain.linearRampToValueAtTime(0.0001, t + dur * 2 + 0.14);
    }
    const end = t + dur * 2 + 0.3;
    for (const f of [360, 450]) {
      const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f * pitch;
      o.connect(lp); o.start(t); o.stop(end);
    }
    lp.connect(g).connect(out);
  }
}
