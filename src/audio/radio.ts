// The car radio: four stations of original music composed on the fly (nothing recorded, nothing
// copyrighted), with made-up DJs and ads read by the browser's own voice between songs.
// Each station keeps "playing" while you listen to another, like a real radio.
import type { Sound } from './sound';
import { VOLUMES } from './sound';

type Style = 'synthwave' | 'lofi' | 'house' | 'jazz';
interface Station { name: string; freq: string; style: Style; dj: string; tag: string; pitch: number; rate: number }

export const STATIONS: Station[] = [
  { name: 'LAKESHORE FM', freq: '88.1', style: 'synthwave', dj: 'Nikki Nightdrive', tag: 'retro synths for the midnight cruise', pitch: 1.05, rate: 1.0 },
  { name: 'STREETCAR RADIO', freq: '94.7', style: 'lofi', dj: 'Milo', tag: 'slow beats for slow traffic', pitch: 0.9, rate: 0.9 },
  { name: 'CLUB DUNDAS', freq: '99.9', style: 'house', dj: 'DJ Peameal', tag: 'non-stop house, all night long', pitch: 1.1, rate: 1.1 },
  { name: 'HARBOUR JAZZ', freq: '106.5', style: 'jazz', dj: 'Theodore Wells', tag: 'smooth jazz by the water', pitch: 0.8, rate: 0.88 },
];

const RADIO_VOL: Record<string, number> = { off: 0, low: 0.22, medium: 0.4, high: 0.65 };

// ---------- music theory ----------
const SCALES = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10] };
type ScaleName = keyof typeof SCALES;
const PROGS: Record<Style, number[][]> = {
  synthwave: [[0, 5, 2, 6], [0, 6, 5, 6], [5, 6, 0, 0], [0, 3, 5, 6], [0, 5, 3, 4]],
  lofi: [[1, 4, 0, 0], [0, 5, 1, 4], [3, 2, 1, 0], [0, 3, 2, 5], [5, 1, 4, 0]],
  house: [[0, 0, 5, 6], [0, 3, 4, 3], [0, 6, 5, 6], [0, 5, 3, 4]],
  jazz: [[1, 4, 0, 5], [0, 5, 1, 4], [2, 5, 1, 4], [3, 4, 2, 5]],
};
const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const pick = <T,>(r: () => number, a: readonly T[]) => a[Math.floor(r() * a.length)];

const WORDS1 = ['Midnight', 'Neon', 'Lakeshore', 'Spadina', 'Queen Street', 'Harbour', 'Northern', 'Electric', 'Velvet', 'Last Streetcar', 'Gardiner', 'Island Ferry', 'Rooftop', 'Golden', 'Parkdale', 'Bluffs', 'Ossington', 'Distillery', 'Cherry Beach', 'Kensington'];
const WORDS2 = ['Lights', 'Drive', 'Dreams', 'Rain', 'Summer', 'Nights', 'Signal', 'Skyline', 'Avenue', 'Heat', 'Static', 'Blue', 'Sunrise', 'Fever', 'Groove', 'Echoes', 'Weekend', 'Glow', 'Hours', 'Waves'];
const ARTISTS: Record<Style, string[]> = {
  synthwave: ['Nova Bay', 'The Gardiner Kids', 'Laser Leaside', 'Chrome Harbour', 'VHS Islands'],
  lofi: ['Lo Parkdale', 'sleepy streetcar', 'Mapleshade', 'rainy junction', 'kettle & vinyl'],
  house: ['Cherry Beach Club', 'DJ Peameal', 'Sasha Leaside', 'Night Ferry', 'The Junction Five'],
  jazz: ['The Kensington Quartet', 'Ruth Ossington Trio', 'Harbourfront Players', 'Miles Lakeview', 'The Danforth Four'],
};

interface Note { step: number; deg: number; len: number }
interface Song {
  title: string; artist: string; style: Style; seed: number;
  bpm: number; swing: number; root: number; scale: ScaleName; prog: number[]; sections: string[];
  melody: Note[]; stabs: number[]; kickExtra: number[];
}

function makeSong(style: Style, seed: number): Song {
  const r = rng(seed * 7919 + 13);
  const bpm = { synthwave: 98 + r() * 16, lofi: 72 + r() * 14, house: 121 + r() * 5, jazz: 108 + r() * 30 }[style];
  const scale: ScaleName = style === 'jazz' || style === 'lofi' ? (r() < 0.7 ? 'major' : 'dorian') : r() < 0.75 ? 'minor' : 'dorian';
  const root = 40 + Math.floor(r() * 9); // E2..C3
  const prog = pick(r, PROGS[style]);
  // arrangement in bars
  const parts: [string, number][] = style === 'jazz'
    ? [['intro', 4], ['head', 8], ['solo', 16], ['head', 8], ['outro', 4]]
    : [['intro', 4], ['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['break', 4], ['chorus', 8], ['outro', 4]];
  const sections = parts.flatMap(([n, k]) => Array<string>(k).fill(n));
  // a two-bar hook: scale degrees in the singing range, snapped to the chords when it plays
  const melody: Note[] = [];
  const density = { synthwave: 0.45, lofi: 0.3, house: 0.4, jazz: 0.55 }[style];
  let deg = 7 + Math.floor(r() * 4);
  for (let s = 0; s < 32;) {
    const strong = s % 4 === 0;
    if (r() < (strong ? density + 0.25 : density * 0.6)) {
      const len = pick(r, s % 8 === 6 ? [2, 2, 4, 6] : [1, 2, 2, 3, 4]);
      deg = Math.max(5, Math.min(14, deg + pick(r, [-2, -1, -1, 0, 1, 1, 2, 3, -3])));
      melody.push({ step: s, deg, len });
      s += len;
    } else s += 1;
  }
  const stabs = pick(r, [[2, 6, 10, 14], [0, 3, 6, 10, 12], [2, 5, 8, 11, 14], [3, 6, 11, 14]]);
  const kickExtra = pick(r, [[], [10], [7, 10], [14]]);
  const title = r() < 0.5 ? `${pick(r, WORDS1)} ${pick(r, WORDS2)}` : `${pick(r, WORDS2)} on ${pick(r, WORDS1)}`;
  return {
    title, artist: pick(r, ARTISTS[style]), style, seed, bpm, scale, root, prog, sections, melody, stabs, kickExtra,
    swing: { synthwave: 0, lofi: 0.16 + r() * 0.08, house: 0.04, jazz: 0.62 }[style],
  };
}

// ---------- the sound of it: small synthesizers built from oscillators and noise ----------
class Synth {
  constructor(private ctx: AudioContext, private noise: AudioBuffer, readonly dest: AudioNode, readonly verb: AudioNode) {}

  voice(type: OscillatorType, f: number, t: number, dur: number, vol: number, o: { a?: number; r?: number; cut?: number; cutEnv?: number; q?: number; detune?: number; verb?: number; vib?: number } = {}) {
    const ctx = this.ctx, a = o.a ?? 0.005, r = o.r ?? 0.08;
    const osc = ctx.createOscillator();
    osc.type = type; osc.frequency.value = f; if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.setTargetAtTime(0, t + Math.max(a, dur), r);
    let node: AudioNode = osc;
    if (o.cut) {
      const flt = ctx.createBiquadFilter(); flt.type = 'lowpass'; flt.Q.value = o.q ?? 0.7;
      if (o.cutEnv) { flt.frequency.setValueAtTime(o.cut * o.cutEnv, t); flt.frequency.exponentialRampToValueAtTime(o.cut, t + Math.min(0.35, dur + 0.05)); } else flt.frequency.value = o.cut;
      node.connect(flt); node = flt;
    }
    if (o.vib) {
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 5.2; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(o.vib, t + Math.min(0.4, dur));
      lfo.connect(lg).connect(osc.detune); lfo.start(t); lfo.stop(t + dur + r * 6);
    }
    node.connect(g); g.connect(this.dest);
    if (o.verb) { const s = ctx.createGain(); s.gain.value = o.verb; g.connect(s).connect(this.verb); }
    osc.start(t); osc.stop(t + dur + r * 6 + 0.05);
  }
  hit(t: number, dur: number, vol: number, type: BiquadFilterType, f: number, q = 0.8, verb = 0) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.value = f; flt.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(flt).connect(g).connect(this.dest);
    if (verb) { const s = ctx.createGain(); s.gain.value = verb; g.connect(s).connect(this.verb); }
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.02);
  }
  kick(t: number, vol = 0.9, low = 45) {
    const ctx = this.ctx, osc = ctx.createOscillator(), g = ctx.createGain();
    osc.frequency.setValueAtTime(150, t); osc.frequency.exponentialRampToValueAtTime(low, t + 0.11);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    osc.connect(g).connect(this.dest); osc.start(t); osc.stop(t + 0.45);
    this.hit(t, 0.015, vol * 0.25, 'highpass', 3000);
  }
  snare(t: number, vol = 0.5, verb = 0.3) {
    this.hit(t, 0.2, vol, 'bandpass', 1900, 0.6, verb);
    this.voice('triangle', 190, t, 0.03, vol * 0.6, { r: 0.04 });
  }
  clap(t: number, vol = 0.45) {
    for (const d of [0, 0.011, 0.023]) this.hit(t + d, 0.05, vol * 0.7, 'bandpass', 1300, 1.2, 0.15);
    this.hit(t + 0.03, 0.18, vol * 0.6, 'bandpass', 1300, 1, 0.25);
  }
  hat(t: number, vol = 0.12, open = false) { this.hit(t, open ? 0.22 : 0.035, vol, 'highpass', 7800); }
  ride(t: number, vol = 0.09) { this.hit(t, 0.5, vol, 'bandpass', 5200, 1.6, 0.1); this.hit(t, 0.08, vol * 0.8, 'highpass', 9000); }
  brush(t: number, vol = 0.05) { this.hit(t, 0.14, vol, 'bandpass', 2600, 0.5); }

  /** Electric piano: a gentle FM bell-tone that fades over a couple of seconds. */
  epiano(midi: number, t: number, dur: number, vol: number, verb = 0.2) {
    const ctx = this.ctx, f = midiHz(midi);
    const car = ctx.createOscillator(), mod = ctx.createOscillator(), mg = ctx.createGain(), g = ctx.createGain();
    car.frequency.value = f; mod.frequency.value = f;
    mg.gain.setValueAtTime(f * 1.6, t); mg.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.7);
    mod.connect(mg).connect(car.frequency);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.setTargetAtTime(vol * 0.5, t + 0.01, 0.3); g.gain.setTargetAtTime(0, t + dur, 0.18);
    car.connect(g).connect(this.dest);
    if (verb) { const s = ctx.createGain(); s.gain.value = verb; g.connect(s).connect(this.verb); }
    const end = t + dur + 1.2;
    car.start(t); mod.start(t); car.stop(end); mod.stop(end);
  }
}

/** A short reverb tail made from decaying noise. */
function impulse(ctx: AudioContext, secs: number, decay: number) {
  const n = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** decay; }
  return b;
}

// ---------- DJs and ads (all invented) ----------
const ADS = [
  'Thirsty? Lakeshore Cola. Ice cold, since nineteen fifty-something. Lakeshore Cola, the taste of the waterfront.',
  'Kessler Motors presents the K6 coupe. Six cylinders. Zero excuses. Visit your Kessler dealer on the Queensway today.',
  'Go electric with the Volta S. Silent, smooth, and faster than your neighbour. Volta. The future is quietly here.',
  'The Grizzly fifteen hundred pickup. Tows a boat, a cottage, and probably your uncle. Grizzly. Built for the north.',
  'Stuck on the Gardiner again? Streetcar Mutual Insurance. We cover the fender bender, you cover the coffee.',
  'Peameal and Company, home of the two-hand sandwich. Open late, right by the market. Peameal and Company. Bring napkins.',
  'Northern Lights Furniture. Couches so comfy, you will miss your exit. Northern Lights, now open in Scarborough.',
  'The Ironclad Hellion. Loud, proud, and completely unnecessary. You deserve it. Ironclad Motors.',
  'Feeling lucky? Play the Lake Ontario Lottery. You probably will not win, but the ferry ride is nice.',
];
const INTROS = [
  'You are locked in to {freq} {station}. {tag}. I am {dj}.',
  '{freq}, {station}. That was {last} by {lastArtist}. Here comes {next}.',
  'Traffic is moving on the Gardiner, mostly. This is {dj} on {station}. Up next, {nextArtist}.',
  'That was {lastArtist}. Keep it right here on {freq} {station}, {tag}.',
  'Good to have you with us, Toronto. {station}, {freq}. Next up, {next} by {nextArtist}.',
  'It is a beautiful night to drive around the city. {dj} here. {station}. Let us keep it rolling.',
];

interface Live { song: Song; songNo: number; start: number; dj: boolean }

export class Radio {
  station = Number(localStorage.getItem('radio') ?? 0); // -1 = off
  level = localStorage.getItem('radioVol') ?? 'medium';
  onNowPlaying: (text: string, sub: string) => void = () => {};

  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private bus: { gain: GainNode; synth: Synth; crackle?: AudioBufferSourceNode } | null = null;
  private live: (Live | null)[] = STATIONS.map(() => null);
  private step = 0;
  private stepTime = 0;
  private talking = false;
  private talkUntil = 0;
  private lastSong: Song | null = null;

  constructor(private sound: Sound) {
    if (!(this.level in RADIO_VOL)) this.level = 'medium';
    if (!(this.station >= -1 && this.station < STATIONS.length)) this.station = 0;
    // iPhones only allow speech after a tap: say nothing, quietly, on the first one
    const unlock = () => {
      try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch { /* no speech */ }
      for (const ev of ['pointerup', 'touchend', 'keydown']) window.removeEventListener(ev, unlock);
    };
    for (const ev of ['pointerup', 'touchend', 'keydown']) window.addEventListener(ev, unlock);
    setInterval(() => { try { this.tick(); } catch (e) { console.warn('radio', e); } }, 90);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.hush(); });
  }

  get stationName() { return this.station < 0 ? 'Radio off' : `${STATIONS[this.station].freq} ${STATIONS[this.station].name}`; }

  setLevel(level: string) {
    this.level = level;
    localStorage.setItem('radioVol', level);
    if (this.ctx) this.out.gain.setTargetAtTime(RADIO_VOL[level], this.ctx.currentTime, 0.1);
    if (level === 'off') this.hush();
  }

  /** Next station (wrapping through "off"). */
  next(dir = 1) {
    const n = STATIONS.length + 1;
    this.station = ((this.station + 1 + dir + n) % n) - 1;
    localStorage.setItem('radio', String(this.station));
    this.hush();
    if (this.ctx) {
      this.closeBus();
      this.static();
      if (this.station >= 0) this.tuneIn();
    }
    // tuning in shows the song; before the first tap there is no sound yet, so show the station's slogan
    if (this.station < 0 || !this.ctx) this.onNowPlaying(this.stationName, STATIONS[this.station]?.tag ?? '');
  }

  private now() { return performance.now() / 1000; }
  private songLength(song: Song) { return (song.sections.length * 16 * 15) / song.bpm; }

  /** Where a station is right now, even if nobody was listening. */
  private liveState(i: number): Live {
    const t = this.now();
    let l = this.live[i];
    if (!l) {
      const no = Math.floor(Math.random() * 1000);
      const song = makeSong(STATIONS[i].style, i * 1000 + no);
      l = { song, songNo: no, start: t - Math.random() * this.songLength(song) * 0.6, dj: false };
    }
    while (t > l.start + this.songLength(l.song) + 8) {
      const start: number = l.start + this.songLength(l.song) + 8;
      l = { song: makeSong(STATIONS[i].style, i * 1000 + l.songNo + 1), songNo: l.songNo + 1, start, dj: false };
    }
    this.live[i] = l;
    return l;
  }

  private setup() {
    const a = this.sound.audio();
    if (!a) return false;
    this.ctx = a.ctx;
    this.out = a.ctx.createGain();
    this.out.gain.value = RADIO_VOL[this.level];
    // car speakers: no deep sub-bass, no sparkle
    const hp = a.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 55;
    const lp = a.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 11000;
    this.out.connect(hp).connect(lp).connect(a.out);
    this.noise = a.ctx.createBuffer(1, a.ctx.sampleRate * 2, a.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    if (this.station >= 0) this.tuneIn(true);
    return true;
  }

  private openBus(style: Style) {
    const ctx = this.ctx!;
    const gain = ctx.createGain(); gain.gain.value = 0;
    gain.gain.setTargetAtTime(1, ctx.currentTime, 0.15);
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass';
    tone.frequency.value = style === 'lofi' ? 3600 : style === 'jazz' ? 7000 : 12000;
    const verb = ctx.createConvolver(); verb.buffer = impulse(ctx, style === 'synthwave' ? 2.8 : 1.8, 3);
    verb.connect(tone);
    gain.connect(tone).connect(this.out);
    const synth = new Synth(ctx, this.noise, gain, verb);
    let crackle: AudioBufferSourceNode | undefined;
    if (style === 'lofi') {
      // vinyl crackle: sparse clicks and a soft hiss
      const b = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), c = b.getChannelData(0);
      for (let i = 0; i < c.length; i++) c[i] = (Math.random() * 2 - 1) * 0.012 + (Math.random() < 0.0004 ? (Math.random() * 2 - 1) * 0.5 : 0);
      crackle = ctx.createBufferSource(); crackle.buffer = b; crackle.loop = true;
      const cg = ctx.createGain(); cg.gain.value = 0.5;
      crackle.connect(cg).connect(gain); crackle.start();
    }
    this.bus = { gain, synth, crackle };
  }
  private closeBus() {
    if (!this.bus || !this.ctx) return;
    const b = this.bus, t = this.ctx.currentTime;
    b.gain.gain.cancelScheduledValues(t); b.gain.gain.setTargetAtTime(0, t, 0.06);
    setTimeout(() => { try { b.crackle?.stop(); b.gain.disconnect(); } catch { /* gone */ } }, 1500);
    this.bus = null;
  }
  private static() {
    if (!this.ctx || this.level === 'off') return;
    const s = new Synth(this.ctx, this.noise, this.out, this.out);
    s.hit(this.ctx.currentTime, 0.35, 0.35, 'bandpass', 1700, 0.5);
  }

  private tuneIn(first = false) {
    const st = STATIONS[this.station];
    const l = this.liveState(this.station);
    this.openBus(st.style);
    const t = this.now(), into = t - l.start, len = this.songLength(l.song);
    const stepDur = 15 / l.song.bpm;
    if (into >= len) {
      // between songs: the DJ is talking
      this.step = l.song.sections.length * 16;
      this.stepTime = this.ctx!.currentTime;
    } else {
      // join on the next bar line
      const bar = Math.ceil(into / (stepDur * 16));
      this.step = bar * 16;
      this.stepTime = this.ctx!.currentTime + (bar * 16 * stepDur - into);
    }
    if (!first) this.onNowPlaying(this.stationName, `${l.song.title} · ${l.song.artist}`);
  }

  private hush() {
    try { speechSynthesis.cancel(); } catch { /* no speech */ }
    this.talking = false;
  }

  private tick() {
    if (!this.ctx) { if (!this.setup()) return; }
    const ctx = this.ctx!;
    if (ctx.state !== 'running' || this.station < 0 || this.level === 'off' || !this.bus) return;
    const l = this.live[this.station] ?? this.liveState(this.station);
    const song = l.song, total = song.sections.length * 16, stepDur = 15 / song.bpm;
    if (this.talking) {
      if (this.now() < this.talkUntil) return;
      this.talking = false;
    }
    if (this.step >= total) {
      // the song is over: DJ chatter or an ad, then the next song
      if (song !== this.lastSong) { this.lastSong = song; this.talk(song); return; }
      const nl: Live = { song: makeSong(song.style, this.station * 1000 + l.songNo + 1), songNo: l.songNo + 1, start: this.now(), dj: false };
      this.live[this.station] = nl;
      this.step = 0; this.stepTime = ctx.currentTime + 0.1;
      this.onNowPlaying(this.stationName, `${nl.song.title} · ${nl.song.artist}`);
      return;
    }
    if (this.stepTime < ctx.currentTime - 0.6) this.stepTime = ctx.currentTime + 0.05; // after a pause
    while (this.stepTime < ctx.currentTime + 0.9 && this.step < total) {
      const sw = song.style === 'jazz' ? (this.step % 4 === 2 ? song.swing * stepDur : 0) : this.step % 2 === 1 ? song.swing * stepDur : 0;
      this.play(song, this.step, this.stepTime + sw, stepDur);
      this.step++;
      this.stepTime += stepDur;
    }
  }

  private talk(last: Song) {
    const st = STATIONS[this.station];
    const nl = makeSong(st.style, this.station * 1000 + (this.live[this.station]?.songNo ?? 0) + 1);
    const ad = Math.random() < 0.45;
    const fill = (s: string) => s.replace('{freq}', st.freq.replace('.', ' point ')).replace(/\{station\}/g, st.name.toLowerCase()).replace('{tag}', st.tag)
      .replace('{dj}', st.dj).replace('{last}', last.title).replace('{lastArtist}', last.artist).replace('{next}', nl.title).replace('{nextArtist}', nl.artist);
    const text = ad ? ADS[Math.floor(Math.random() * ADS.length)] : fill(INTROS[Math.floor(Math.random() * INTROS.length)]);
    this.talking = true;
    this.talkUntil = this.now() + 1.5 + text.split(' ').length * 0.42;
    const vol = (VOLUMES[this.sound.level] ?? 0.5) * RADIO_VOL[this.level] * 2.2;
    if (vol <= 0) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'));
      if (voices.length) u.voice = voices[(this.station * 3 + (ad ? 1 : 0)) % voices.length];
      u.pitch = ad ? 1.15 : st.pitch; u.rate = ad ? 1.12 : st.rate; u.volume = Math.min(1, vol);
      u.onend = () => { this.talkUntil = Math.min(this.talkUntil, this.now() + 0.6); };
      speechSynthesis.speak(u);
    } catch { /* no voice: just a short pause */ this.talkUntil = this.now() + 2; }
  }

  private play(song: Song, step: number, t: number, sd: number) { playStep(this.bus!.synth, song, step, t, sd); }
}

// ---------- one sixteenth-note step of a song ----------
function playStep(s: Synth, song: Song, step: number, t: number, sd: number) {
  {
    const bar = Math.floor(step / 16), i = step % 16, sec = song.sections[bar], nBars = song.sections.length;
    const sc = SCALES[song.scale];
    const deg2midi = (d: number, base = song.root) => base + sc[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
    const cdeg = song.prog[bar % song.prog.length];
    const chordDegs = [cdeg, cdeg + 2, cdeg + 4, cdeg + 6];
    const bassNote = deg2midi(cdeg) ;
    const r = rng(song.seed * 31 + step);
    const fadeOut = sec === 'outro' ? Math.max(0.15, 1 - (bar - (nBars - 4)) / 4) : 1;
    const v = (x: number) => x * fadeOut;
    const snap = (d: number) => { let best = d, bd = 99; for (const c of chordDegs.slice(0, 3)) for (let o = -14; o <= 14; o += 7) { const dd = Math.abs(c + o - d); if (dd < bd) { bd = dd; best = c + o; } } return best; };
    const melodyAt = (on: boolean, play: (midi: number, len: number) => void) => {
      if (!on) return;
      const local = (bar % 2) * 16 + i;
      for (const n of song.melody) if (n.step === local) play(deg2midi(n.step % 4 === 0 ? snap(n.deg) : n.deg, song.root + 24), n.len * sd);
    };

    if (song.style === 'synthwave') {
      const drums = sec !== 'intro' && sec !== 'break';
      if (drums) {
        if (i === 0 || i === 8 || (sec === 'chorus' && song.kickExtra.includes(i))) s.kick(t, v(0.85));
        if (i === 4 || i === 12) s.snare(t, v(0.42), 0.55);
        if (i % 2 === 0) s.hat(t, v(i % 4 === 2 ? 0.1 : 0.06));
      } else if (sec === 'intro' && bar >= 2 && i % 2 === 0) s.hat(t, v(0.05));
      if (sec !== 'intro' || bar >= 2) if (i % 2 === 0) s.voice('sawtooth', midiHz(bassNote + (i % 4 === 2 && sec === 'chorus' ? 12 : 0)), t, sd * 1.6, v(0.16), { cut: 420, cutEnv: 3, q: 4, r: 0.05 });
      if (i === 0) for (const d of chordDegs.slice(0, 3)) for (const dt of [-9, 9]) s.voice('sawtooth', midiHz(deg2midi(d, song.root + 12 + 12)), t, sd * 15, v(0.022), { a: 0.35, r: 0.5, cut: 1400, detune: dt, verb: 0.5 });
      if (sec !== 'intro' || bar >= 1) {
        const arp = [0, 1, 2, 1, 0, 2, 1, 2];
        const d = chordDegs[arp[i % 8]] + (i >= 8 ? 7 : 0);
        s.voice('sawtooth', midiHz(deg2midi(d, song.root + 24)), t, sd * 0.7, v(0.035), { cut: 900, cutEnv: 4, q: 3, r: 0.06, verb: 0.35 });
      }
      melodyAt(sec === 'chorus', (m, len) => { s.voice('square', midiHz(m), t, len * 0.9, v(0.045), { a: 0.02, r: 0.12, cut: 2600, vib: 12, verb: 0.45 }); s.voice('sawtooth', midiHz(m), t, len * 0.9, v(0.03), { a: 0.02, r: 0.12, cut: 2600, detune: 7, verb: 0.45 }); });
    } else if (song.style === 'lofi') {
      const drums = sec !== 'intro' || bar >= 2;
      if (drums && sec !== 'break') {
        if (i === 0 || song.kickExtra.concat([10]).includes(i)) s.kick(t, v(0.7), 50);
        if (i === 4 || i === 12) { s.snare(t, v(0.28), 0.25); s.hit(t, 0.03, v(0.08), 'bandpass', 900, 2); }
        if (i % 2 === 0) s.hat(t, v(0.035 + r() * 0.04));
      }
      if (sec !== 'intro') {
        if (i === 0) s.voice('sine', midiHz(bassNote), t, sd * 6, v(0.32), { a: 0.01, r: 0.15 });
        if (i === 7 || i === 10) s.voice('sine', midiHz(deg2midi(cdeg + 4)), t, sd * 2.5, v(0.22), { r: 0.1 });
      }
      if (i === 0 || (i === 10 && r() < 0.4)) for (const d of chordDegs) s.epiano(deg2midi(d, song.root + 24), t + r() * 0.02, sd * (i === 0 ? 9 : 5), v(0.06), 0.25);
      melodyAt(sec === 'chorus', (m, len) => { s.voice('sine', midiHz(m + 12), t, len * 0.5, v(0.05), { r: 0.35, verb: 0.4 }); s.voice('sine', midiHz(m + 31), t, 0.02, v(0.012), { r: 0.2 }); });
    } else if (song.style === 'house') {
      const kick = sec !== 'break' && (sec !== 'intro' || bar >= 1);
      if (kick && i % 4 === 0) s.kick(t, v(0.95), 42);
      if (sec !== 'intro' && sec !== 'break' && (i === 4 || i === 12)) s.clap(t, v(0.4));
      if (i % 4 === 2) s.hat(t, v(0.1), true);
      if (sec !== 'intro' && i % 2 === 1) s.hat(t, v(0.035));
      if (sec !== 'intro' && sec !== 'break' && i % 4 === 2) s.voice('square', midiHz(bassNote + (r() < 0.2 ? 12 : 0)), t, sd * 1.5, v(0.13), { cut: 520, cutEnv: 3.5, q: 5, r: 0.04 });
      if (sec !== 'intro' && song.stabs.includes(i)) for (const d of chordDegs) {
        s.voice('triangle', midiHz(deg2midi(d, song.root + 24)), t, sd * 1.2, v(0.04), { r: 0.12, verb: 0.3 });
        s.voice('square', midiHz(deg2midi(d, song.root + 36)), t, sd * 0.6, v(0.012), { r: 0.08, cut: 3000 });
      }
      if ((sec === 'break' || sec === 'intro') && i === 0) for (const d of chordDegs.slice(0, 3)) s.voice('sawtooth', midiHz(deg2midi(d, song.root + 24)), t, sd * 15, v(0.025), { a: 0.6, r: 0.6, cut: 1100, verb: 0.6 });
      melodyAt(sec === 'chorus', (m, len) => s.voice('sawtooth', midiHz(m), t, len * 0.8, v(0.035), { a: 0.01, r: 0.1, cut: 2200, cutEnv: 2, verb: 0.4 }));
    } else {
      // jazz: swung ride, walking bass, comping piano, a breathy lead on the head and a solo after it
      if (sec !== 'intro' || bar >= 1) {
        if (i === 0 || i === 4 || i === 8 || i === 12 || i === 6 || i === 14) s.ride(t, v(i % 4 === 0 ? 0.075 : 0.05));
        if (i === 4 || i === 12) s.hat(t, v(0.05));
        if (i % 4 === 0) s.brush(t, v(0.04));
        if (i === 0 && r() < 0.3) s.kick(t, v(0.25), 55);
      }
      if (i % 4 === 0) {
        // walking bass: root on beat 1, chord tones, then a step into the next chord
        const beat = i / 4;
        const nextRoot = deg2midi(song.prog[(bar + 1) % song.prog.length]);
        let m = beat === 0 ? bassNote : beat === 3 ? nextRoot + (r() < 0.5 ? -1 : 1) : deg2midi(pick(r, [cdeg + 2, cdeg + 4, cdeg + 1, cdeg + 5]));
        while (m > song.root + 14) m -= 12;
        s.voice('triangle', midiHz(m), t, sd * 3.4, v(0.3), { cut: 800, r: 0.12 });
      }
      if ((i === 2 || i === 6 || i === 10 || i === 14) && r() < 0.32) for (const d of chordDegs) s.epiano(deg2midi(d, song.root + 24), t, sd * 2, v(0.045), 0.15);
      const lead = (m: number, len: number) => s.voice('sawtooth', midiHz(m), t, len * 0.85, v(0.05), { a: 0.04, r: 0.1, cut: 1500, q: 2, vib: 14, verb: 0.3 });
      if (sec === 'head') melodyAt(true, lead);
      if (sec === 'solo' && i % 2 === 0 && r() < 0.45) lead(deg2midi(i % 4 === 0 ? pick(r, chordDegs) + 7 : 7 + Math.floor(r() * 8), song.root + 12), sd * pick(r, [1, 2, 2, 3]));
    }
  }
}

/** Render the start of a song offline (for previews and tests). */
export async function renderPreview(style: Style, seed: number, seconds: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.floor(44100 * seconds), 44100);
  const noise = ctx.createBuffer(1, 88200, 44100);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const out = ctx.createGain(); out.gain.value = RADIO_VOL.medium * 0.6 * 0.8;
  const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = style === 'lofi' ? 3600 : style === 'jazz' ? 7000 : 12000;
  const verb = ctx.createConvolver(); verb.buffer = impulse(ctx as unknown as AudioContext, style === 'synthwave' ? 2.8 : 1.8, 3);
  const bus = ctx.createGain(); bus.connect(tone); verb.connect(tone); tone.connect(out).connect(ctx.destination);
  const synth = new Synth(ctx as unknown as AudioContext, noise, bus, verb);
  const song = makeSong(style, seed), sd = 15 / song.bpm;
  for (let st = 0, t = 0.05; t < seconds - 1 && st < song.sections.length * 16; st++, t += sd) {
    const sw = style === 'jazz' ? (st % 4 === 2 ? song.swing * sd : 0) : st % 2 === 1 ? song.swing * sd : 0;
    playStep(synth, song, st, t + sw, sd);
  }
  return ctx.startRendering();
}
