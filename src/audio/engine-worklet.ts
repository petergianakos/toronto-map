// The engine sound, built the way a real engine makes it: every cylinder firing sends a pressure
// pulse down the exhaust, and the pipes and muffler ring at their own pitches (like a voice through a
// throat). Different engines = different cylinder counts, firing rhythms and pipe resonances,
// so each future car gets its own sound by just picking a preset below.
//
// This runs on the browser's audio thread (an AudioWorklet), so it's kept as plain JS in a string.

export interface EnginePreset {
  name: string;
  electric?: boolean;
  cylinders: number;
  /** loudness of each firing in order, around 1. Uneven values give a V8's lumpy burble. */
  firing: number[];
  /** exhaust resonances: [pitch Hz, sharpness, loudness] */
  pipes: [number, number, number][];
  idle: number; // rpm
  redline: number; // rpm
  muffler: number; // how open the exhaust sounds, Hz (higher = rawer)
  rough: number; // how uneven each firing is (0 smooth .. 0.3 rough)
  intake: number; // induction roar under load
  pops: number; // crackle on lifting off at high revs
}

export const ENGINES: Record<string, EnginePreset> = {
  // big American-style V8: cross-plane crank, so each exhaust bank hears uneven pulses
  v8: {
    name: 'V8', cylinders: 8, firing: [1, 0.62, 0.9, 0.7, 1.08, 0.58, 0.85, 0.74],
    pipes: [[92, 3.5, 1], [210, 4, 0.75], [470, 3, 0.4], [1150, 2.5, 0.18], [2600, 2, 0.06]],
    idle: 720, redline: 6600, muffler: 1700, rough: 0.16, intake: 0.18, pops: 1,
  },
  // small four-cylinder hatchback: even, buzzy, higher pitched
  i4: {
    name: 'Four', cylinders: 4, firing: [1, 0.95, 1.02, 0.97],
    pipes: [[160, 3, 1], [420, 4, 0.6], [980, 3, 0.35], [2300, 2, 0.15], [4200, 2, 0.05]],
    idle: 850, redline: 7200, muffler: 2400, rough: 0.07, intake: 0.3, pops: 0.3,
  },
  // smooth sporty six
  i6: {
    name: 'Six', cylinders: 6, firing: [1, 0.97, 1.01, 0.98, 1.02, 0.96],
    pipes: [[120, 3, 1], [330, 4, 0.7], [760, 3, 0.4], [1700, 2.5, 0.2], [3600, 2, 0.07]],
    idle: 780, redline: 7400, muffler: 2900, rough: 0.05, intake: 0.25, pops: 0.6,
  },
  // Italian-style V12: twelve even firings, high and smooth, screams to a very high redline
  v12: {
    name: 'V12', cylinders: 12, firing: [1, 0.97, 1.02, 0.98, 1.01, 0.96, 1, 0.98, 1.02, 0.97, 1.01, 0.99],
    pipes: [[175, 3, 1], [470, 4, 0.75], [1080, 3, 0.5], [2400, 2.5, 0.25], [4700, 2, 0.08]],
    idle: 1000, redline: 8800, muffler: 3600, rough: 0.04, intake: 0.35, pops: 0.8,
  },
  // big pickup V8: deep, lazy and lumpy, low redline
  truck: {
    name: 'Truck V8', cylinders: 8, firing: [1, 0.66, 0.92, 0.72, 1.06, 0.6, 0.88, 0.76],
    pipes: [[68, 3, 1], [165, 4, 0.7], [380, 3, 0.35], [880, 2.5, 0.12], [1900, 2, 0.04]],
    idle: 640, redline: 5600, muffler: 1150, rough: 0.2, intake: 0.12, pops: 0.15,
  },
  // electric: no firings, just motor and inverter whine
  ev: {
    name: 'Electric', electric: true, cylinders: 0, firing: [],
    pipes: [], idle: 0, redline: 12000, muffler: 0, rough: 0, intake: 0, pops: 0,
  },
};

export const ENGINE_WORKLET = /* js */ `
class Engine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 800, minValue: 0, maxValue: 20000, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0.2, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'pops', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }
  constructor() {
    super();
    this.phase = 0; this.idx = 0; this.rpm = 800; this.load = 0.2;
    this.pulses = []; // live firing pulses: {t, w, a}
    this.lp = 0; this.lp2 = 0; this.dc = 0; this.dcx = 0;
    this.inA = 0; this.inB = 0; this.mot = 0; this.mot2 = 0; this.inv = 0; this.seed = 12345;
    this.set({ cylinders: 4, firing: [1,1,1,1], pipes: [[150,3,1]], muffler: 2000, rough: 0.1, intake: 0.2, pops: 0, redline: 7000 });
    this.port.onmessage = (e) => this.set(e.data);
  }
  rand() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
  set(p) {
    this.p = p;
    const n = p.cylinders || 1;
    // firing points through one engine cycle (two turns of the crank)
    this.offs = []; for (let k = 0; k < n; k++) this.offs.push(k / n);
    // band-pass filters for the exhaust's resonances
    this.res = (p.pipes || []).map(([f, q, g]) => {
      const w = 2 * Math.PI * f / sampleRate, al = Math.sin(w) / (2 * q), a0 = 1 + al;
      return { b0: al / a0 * g * 4, a1: -2 * Math.cos(w) / a0, a2: (1 - al) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
    });
    this.idx = 0;
  }
  process(_in, outs, par) {
    const out = outs[0][0]; if (!out) return true;
    const p = this.p, N = out.length, sr = sampleRate;
    const r0 = this.rpm, r1 = par.rpm[0], l0 = this.load, l1 = par.load[0], pops = par.pops[0];
    this.rpm = r1; this.load = l1;
    if (p.electric) { this.electric(out, r0, r1, l0, l1); return true; }
    const n = p.cylinders, offs = this.offs, fir = p.firing, res = this.res;
    // the muffler's tone opens up with revs and throttle
    const cut = Math.min(0.99, 2 * Math.PI * (p.muffler * (0.45 + 0.55 * l1) + r1 * 0.35) / sr);
    for (let i = 0; i < N; i++) {
      const f = i / N, rpm = r0 + (r1 - r0) * f, load = l0 + (l1 - l0) * f;
      const prev = this.phase;
      this.phase += rpm / 120 / sr; // one cycle = two crank turns
      // fire each cylinder as the cycle passes its slot
      while (this.idx < n && this.phase >= offs[this.idx]) {
        const k = this.idx++;
        let a = fir[k] * (0.22 + 0.78 * load) * (1 + (this.rand() - 0.5) * 2 * p.rough);
        // rev limiter: cut some firings at the redline
        if (rpm > p.redline && this.rand() < 0.65) a = 0;
        // lifting off at high revs: occasional unburnt-fuel pops in the pipe
        if (load < 0.15 && pops > 0 && rpm > 2500 && this.rand() < 0.012 * pops * p.pops) a = 1.8 + this.rand();
        if (a > 0) {
          const gap = 120 / Math.max(rpm, 300) / n * sr; // samples between firings
          // real firings never land exactly on time: a little jitter smears the tone like a real engine
          this.pulses.push({ t: -this.rand() * gap * 0.06 * (1 + p.rough * 4), w: Math.min(0.0016 * sr, gap * 0.4), tail: gap * 0.6, a, pop: a > 1.5 });
        }
      }
      if (this.phase >= 1) { this.phase -= 1; this.idx = 0; }
      // the pressure pulses: a short rounded bump each, with a hiss of turbulence riding on it
      let e = 0;
      for (let j = this.pulses.length - 1; j >= 0; j--) {
        const q = this.pulses[j];
        q.t++;
        if (q.t < 0) continue;
        const x = q.t / q.w;
        if (q.t > q.w + q.tail * 4) { this.pulses.splice(j, 1); continue; }
        // the bump of the pressure pulse, then the rush of gas behind it
        const bump = x < 1 ? Math.sin(Math.PI * x) : 0;
        const rush = Math.exp(-q.t / q.tail) * (q.pop ? 1.2 : 0.45);
        e += q.a * (bump * 0.9 + (this.rand() - 0.5) * 2 * rush);
      }
      // exhaust pipe and muffler resonances
      let y = e * 0.35;
      for (let j = 0; j < res.length; j++) {
        const b = res[j];
        const o = b.b0 * (e - b.x2) - b.a1 * b.y1 - b.a2 * b.y2;
        b.x2 = b.x1; b.x1 = e; b.y2 = b.y1; b.y1 = o;
        y += o;
      }
      // intake roar: noise breathing with the cycle, stronger under throttle
      const nz = this.rand() - 0.5;
      this.inA += (nz - this.inA) * 0.25; this.inB += (this.inA - this.inB) * 0.25;
      y += (this.inA - this.inB) * p.intake * load * (0.5 + rpm / 7000) * 3;
      // two-pole muffler low-pass, then remove any DC
      this.lp += (y - this.lp) * cut; this.lp2 += (this.lp - this.lp2) * cut;
      const z = this.lp2 - this.dcx + 0.995 * this.dc; this.dcx = this.lp2; this.dc = z;
      out[i] = Math.tanh(z * 0.7) * 0.9;
    }
    for (let c = 1; c < outs[0].length; c++) outs[0][c].set(out);
    return true;
  }
  electric(out, r0, r1, l0, l1) {
    const N = out.length, sr = sampleRate;
    for (let i = 0; i < N; i++) {
      const f = i / N, rpm = r0 + (r1 - r0) * f, load = l0 + (l1 - l0) * f;
      const fm = rpm / 60 * 4; // motor whine (4 pole pairs)
      this.mot += fm / sr; this.mot2 += fm * 2.97 / sr; // and the reduction gear's whine
      this.inv += (5200 + rpm * 0.12) / sr; // inverter
      const amp = 0.18 + 0.5 * load;
      let y = Math.sin(2 * Math.PI * this.mot) * amp * 0.6
            + Math.sin(2 * Math.PI * this.mot * 2) * amp * 0.15
            + Math.sin(2 * Math.PI * this.mot2) * 0.12 * (0.3 + load)
            + Math.sin(2 * Math.PI * this.inv) * 0.03 * load * Math.max(0, 1 - rpm / 4000);
      this.mot %= 1; this.mot2 %= 1; this.inv %= 1;
      const nz = this.rand() - 0.5; this.inA += (nz - this.inA) * 0.05;
      y += this.inA * 0.4 * (0.2 + rpm / 12000);
      out[i] = y * 0.6;
    }
  }
}
registerProcessor('engine', Engine);
`;
